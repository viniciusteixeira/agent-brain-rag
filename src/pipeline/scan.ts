import { collectFiles, parseSources } from "./ingest.js";
import { FREE } from "../sources/email.js";
import type { Channel } from "../types.js";

export interface ScanResult {
  /** Fonte reconhecida de cada arquivo (null = não reconhecido). */
  files: { name: string; channel: Channel | null }[];
  sources: Partial<Record<Channel, { files: number; conversations: number; messages: number }>>;
  /** Candidatos a atendente no WhatsApp: autores presentes em mais conversas primeiro. */
  whatsappAuthors: { name: string; conversations: number; suggested: boolean }[];
  /** Domínios de e-mail que não são de e-mail pessoal (gmail, hotmail...). */
  emailDomains: { domain: string; threads: number; suggested: boolean }[];
  /** Canais do Slack. Sugere o que parece canal interno da equipe. */
  slackChannels: { name: string; messages: number; suggested: boolean }[];
}

const INTERNAL = /(intern|equipe|time\b|staff|team|suporte-interno|atendentes)/i;

/**
 * Olha os arquivos sem anonimizar nem gravar nada: diz de qual fonte é cada um
 * e prepara as perguntas do assistente do painel ("quem atende?", "qual o e-mail da empresa?").
 * Os nomes ficam só na tela local; o ingest anonimiza tudo depois.
 */
export function scanSources(path: string): ScanResult {
  const files = collectFiles(path);
  const { conversations, assigned } = parseSources(files, { agents: [], warn: () => {} });

  const sources: ScanResult["sources"] = {};
  for (const a of assigned) if (a.channel) (sources[a.channel] ??= { files: 0, conversations: 0, messages: 0 }).files++;
  for (const c of conversations) {
    const s = (sources[c.channel] ??= { files: 0, conversations: 0, messages: 0 });
    s.conversations++;
    s.messages += c.messages.length;
  }

  const presence = new Map<string, number>();
  for (const c of conversations.filter((c) => c.channel === "whatsapp")) {
    for (const a of new Set(c.messages.map((m) => m.author))) presence.set(a, (presence.get(a) ?? 0) + 1);
  }
  const whatsappAuthors = [...presence.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([name, n], i) => ({ name, conversations: n, suggested: i === 0 && n > 1 }));

  const domains = new Map<string, number>();
  for (const c of conversations.filter((c) => c.channel === "email")) {
    for (const d of new Set(c.messages.map((m) => m.author.split("@")[1] ?? ""))) if (d && !FREE.test(d)) domains.set(d, (domains.get(d) ?? 0) + 1);
  }
  const emailDomains = [...domains.entries()].sort((a, b) => b[1] - a[1]).map(([domain, n], i) => ({ domain, threads: n, suggested: i === 0 }));

  const channels = new Map<string, number>();
  for (const c of conversations.filter((c) => c.channel === "slack")) {
    const name = c.source.split("#").pop()!;
    channels.set(name, (channels.get(name) ?? 0) + c.messages.length);
  }
  const slackChannels = [...channels.entries()].map(([name, n]) => ({ name, messages: n, suggested: INTERNAL.test(name) }));

  return { files: assigned, sources, whatsappAuthors, emailDomains, slackChannels };
}
