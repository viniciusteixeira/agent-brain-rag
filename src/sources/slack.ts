import { looksLikeSlack, parseChannels, parseUsers, slackThreads, displayName, type SlackUser } from "../parsers/slack.js";
import type { AdapterOptions, RawConversation, SourceAdapter, SourceFile } from "./types.js";

const META = new Set(["users.json", "channels.json", "groups.json", "mpims.json", "dms.json"]);

const parts = (name: string) => name.split("/");
const dirOf = (name: string) => parts(name).slice(0, -1).join("/");

function readJson(file: SourceFile): unknown {
  try {
    return JSON.parse(file.content);
  } catch {
    return null;
  }
}

/**
 * Quem é atendente no Slack, em ordem:
 * 1) --agent (nome, nome de exibição, usuário ou ID) e/ou membros do --internal-channel: o resto é cliente;
 * 2) sem esses sinais: convidados e usuários de outro workspace (Slack Connect) são clientes;
 *    os demais ficam em aberto e o ingest decide pela presença.
 */
export function slackAgentRule(users: Map<string, SlackUser>, hints: string[], internalMembers?: Set<string>) {
  const matchesHint = (id: string) => {
    const u = users.get(id);
    return [id, u?.name, u?.realName, u?.displayName].some((v) => v && hints.includes(v.toLowerCase()));
  };
  const hinted = [...users.keys()].some(matchesHint);
  const teams = new Map<string, number>();
  for (const u of users.values()) if (u.teamId && !u.isGuest && !u.isBot) teams.set(u.teamId, (teams.get(u.teamId) ?? 0) + 1);
  const homeTeam = [...teams.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];

  return (id: string): boolean | undefined => {
    if (matchesHint(id)) return true;
    if (internalMembers) return internalMembers.has(id);
    if (hinted) return false;
    const u = users.get(id);
    if (!u) return false; // não está no users.json: usuário externo
    if (u.isGuest) return false;
    if (homeTeam && u.teamId && u.teamId !== homeTeam) return false;
    return undefined;
  };
}

export const slackAdapter: SourceAdapter = {
  channel: "slack",
  label: "Slack",
  detect: (file) => file.name.toLowerCase().endsWith(".json") && looksLikeSlack(file.name, file.content),
  parse(files, opts: AdapterOptions): RawConversation[] {
    // um export = a pasta que tem os metadados (users.json etc.); os dias ficam em <raiz>/<canal>/<data>.json
    const roots = new Set(files.filter((f) => META.has(parts(f.name).at(-1)!.toLowerCase())).map((f) => dirOf(f.name)));
    const days = files.filter((f) => !META.has(parts(f.name).at(-1)!.toLowerCase()));
    for (const d of days) roots.add(dirOf(dirOf(d.name)));

    const hints = opts.agents.map((a) => a.toLowerCase());
    const out: RawConversation[] = [];

    for (const root of [...roots].sort()) {
      const meta = (n: string) => files.find((f) => f.name === (root ? `${root}/${n}` : n));
      const usersFile = meta("users.json");
      if (!usersFile) opts.warn(`Slack: users.json não encontrado em "${root || "."}"; menções ficam sem nome`);
      const users = parseUsers(usersFile ? readJson(usersFile) : []);
      const channels = ["channels.json", "groups.json", "mpims.json", "dms.json"].flatMap((n) => {
        const f = meta(n);
        return f ? parseChannels(readJson(f)) : [];
      });

      let internalMembers: Set<string> | undefined;
      if (opts.internalChannel) {
        const ch = channels.find((c) => c.name.toLowerCase() === opts.internalChannel!.toLowerCase());
        if (ch) internalMembers = new Set(ch.members);
        else opts.warn(`Slack: canal interno "#${opts.internalChannel}" não encontrado em "${root || "."}"`);
      }
      const isAgent = slackAgentRule(users, hints, internalMembers);

      const dayFiles = days
        .filter((d) => dirOf(dirOf(d.name)) === root)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((d) => ({ channel: parts(d.name).at(-2)!, json: readJson(d) }));

      for (const t of slackThreads(dayFiles, users)) {
        // todo nome de pessoa (autores e mencionados) sai do texto; nomes passados em --agent ficam
        const people = new Set<string>();
        for (const id of new Set([...t.messages.map((m) => m.userId), ...t.mentioned])) {
          const u = users.get(id);
          for (const n of [u?.realName, u?.displayName]) {
            // sem pontuação, para a anonimização pegar cada parte ("Paula (Boutique Flor)" → Paula, Boutique, Flor)
            if (n && !hints.includes(n.toLowerCase())) people.add(n.replace(/[^\p{L}\p{N}\s'-]+/gu, " ").replace(/\s+/g, " ").trim());
          }
        }
        out.push({
          channel: "slack",
          source: `${root || "slack"}#${t.channel}`,
          people: [...people],
          messages: t.messages.map((m) => ({ ts: m.ts, author: displayName(users, m.userId), text: m.text, isAgent: isAgent(m.userId) })),
        });
      }
    }
    return out;
  },
};
