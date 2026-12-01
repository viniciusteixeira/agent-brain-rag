/**
 * Parser do export oficial do Slack (.zip ou pasta):
 *   users.json, channels.json (e groups.json / mpims.json / dms.json),
 *   <canal>/<aaaa-mm-dd>.json com as mensagens de cada dia.
 */
import { toLocalIso } from "./email.js";

export interface SlackUser {
  id: string;
  name: string; // nome de usuário
  realName: string;
  displayName: string;
  isBot: boolean;
  isGuest: boolean; // convidado (is_restricted / is_ultra_restricted): é de fora da empresa
  teamId?: string;
}

export interface SlackChannel {
  id?: string;
  name: string;
  members: string[];
}

export interface SlackMessage {
  ts: string; // ISO local
  userId: string;
  text: string; // menções já resolvidas
}

export interface SlackThread {
  channel: string;
  /** thread_ts, ou "" para as mensagens soltas do canal (fora de thread). */
  threadTs: string;
  messages: SlackMessage[];
  /** IDs mencionados com <@U123> nesta thread. */
  mentioned: string[];
}

/** Subtipos que não são conversa (entrou no canal, mudou o tópico, mensagem apagada...). */
const SKIP_SUBTYPES = new Set([
  "bot_message", "channel_join", "channel_leave", "channel_topic", "channel_purpose", "channel_name",
  "channel_archive", "channel_unarchive", "group_join", "group_leave", "group_topic", "group_purpose",
  "pinned_item", "unpinned_item", "tombstone", "reminder_add", "huddle_thread",
]);

export function parseUsers(json: unknown): Map<string, SlackUser> {
  const users = new Map<string, SlackUser>();
  for (const u of Array.isArray(json) ? json : []) {
    const p = u.profile ?? {};
    users.set(u.id, {
      id: u.id,
      name: u.name ?? "",
      realName: u.real_name ?? p.real_name ?? "",
      displayName: p.display_name ?? "",
      isBot: !!u.is_bot || u.id === "USLACKBOT",
      isGuest: !!u.is_restricted || !!u.is_ultra_restricted,
      teamId: u.team_id,
    });
  }
  return users;
}

export function parseChannels(json: unknown): SlackChannel[] {
  return (Array.isArray(json) ? json : []).map((c) => ({ id: c.id, name: c.name ?? c.id, members: c.members ?? [] }));
}

/** Nome para exibir: nome de exibição > nome real > usuário > ID. */
export function displayName(users: Map<string, SlackUser>, id: string): string {
  const u = users.get(id);
  return u?.displayName || u?.realName || u?.name || id;
}

/** Como a menção aparece no texto: primeiro nome real, como alguém diria ("fala com o Rafael"). */
export function mentionName(users: Map<string, SlackUser>, id: string): string {
  const u = users.get(id);
  return (u?.realName || u?.displayName || u?.name || id).trim().split(/\s+/)[0];
}

/**
 * Converte a marcação do Slack em texto: <@U123> vira o primeiro nome (antes da anonimização),
 * <#C1|canal> vira #canal, <url|rótulo> vira rótulo, <!here> vira @here.
 */
export function resolveText(text: string, users: Map<string, SlackUser>, mentioned?: Set<string>): string {
  return text
    .replace(/<@([UW][A-Z0-9]+)(?:\|[^>]*)?>/g, (_, id: string) => {
      mentioned?.add(id);
      return mentionName(users, id);
    })
    .replace(/<#[A-Z0-9]+\|([^>]*)>/g, "#$1")
    .replace(/<!(here|channel|everyone)(?:\|[^>]*)?>/g, "@$1")
    .replace(/<!subteam\^[A-Z0-9]+\|([^>]*)>/g, "$1")
    .replace(/<((?:https?|mailto):[^|>]+)\|([^>]+)>/g, "$2")
    .replace(/<((?:https?|mailto):[^>]+)>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

const slackTs = (ts: string) => toLocalIso(new Date(parseFloat(ts) * 1000));

/**
 * Agrupa as mensagens por thread (thread_ts = atendimento).
 * Mensagens fora de thread ficam num fluxo por canal; a segmentação por pausa de 8h separa depois.
 */
export function slackThreads(
  dayFiles: { channel: string; json: unknown }[],
  users: Map<string, SlackUser>,
): SlackThread[] {
  const threads = new Map<string, SlackThread & { raw: { ts: string; userId: string; text: string }[] }>();

  for (const { channel, json } of dayFiles) {
    for (const m of Array.isArray(json) ? json : []) {
      if (m?.type !== "message" || SKIP_SUBTYPES.has(m.subtype) || m.bot_id || !m.user || !m.ts) continue;
      if (users.get(m.user)?.isBot) continue;
      const text = String(m.text ?? "").trim();
      if (!text) continue; // só anexo
      const threadTs = m.thread_ts ?? "";
      const key = `${channel}|${threadTs}`;
      if (!threads.has(key)) threads.set(key, { channel, threadTs, messages: [], mentioned: [], raw: [] });
      threads.get(key)!.raw.push({ ts: m.ts, userId: m.user, text });
    }
  }

  return [...threads.values()]
    .map(({ raw, ...t }) => {
      const mentioned = new Set<string>();
      const messages = raw
        .sort((a, b) => parseFloat(a.ts) - parseFloat(b.ts))
        .map((r) => ({ ts: slackTs(r.ts), userId: r.userId, text: resolveText(r.text, users, mentioned) }));
      return { ...t, messages, mentioned: [...mentioned] };
    })
    .sort((a, b) => a.messages[0].ts.localeCompare(b.messages[0].ts));
}

/** É um arquivo de export do Slack? (metadados ou um dia de mensagens) */
export function looksLikeSlack(name: string, content: string): boolean {
  const base = name.split("/").pop()!.toLowerCase();
  if (["users.json", "channels.json", "groups.json", "mpims.json", "dms.json", "integration_logs.json", "canvases.json"].includes(base)) {
    return content.trimStart().startsWith("[");
  }
  if (!/^\d{4}-\d{2}-\d{2}\.json$/.test(base)) return false;
  const head = content.slice(0, 2000);
  return head.trimStart().startsWith("[") && /"ts"\s*:/.test(head) && /"type"\s*:\s*"message"/.test(head);
}
