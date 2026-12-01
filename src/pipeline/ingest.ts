import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join, relative, sep } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { redactText } from "../redact/br.js";
import type { Channel, Conversation, State } from "../types.js";
import { emptyState } from "../store.js";
import { ADAPTERS } from "../sources/index.js";
import type { AdapterOptions, RawConversation, SourceFile } from "../sources/types.js";

/** Só lemos arquivos de texto que alguma fonte entende. Mídia e anexos ficam de fora. */
const TEXT_EXT = new Set([".txt", ".json", ".eml", ".mbox"]);

function fromZip(data: Uint8Array, prefix: string): SourceFile[] {
  const entries = unzipSync(data);
  return Object.entries(entries).flatMap(([n, bytes]) => {
    if (n.endsWith("/") || n.startsWith("__MACOSX/")) return [];
    const ext = extname(n).toLowerCase();
    if (ext === ".zip") return fromZip(bytes, `${prefix}/${n}`);
    return TEXT_EXT.has(ext) ? [{ name: `${prefix}/${n}`, content: strFromU8(bytes) }] : [];
  });
}

export function collectFiles(path: string, root = path): SourceFile[] {
  const st = statSync(path);
  if (st.isDirectory()) return readdirSync(path).sort().flatMap((f) => collectFiles(join(path, f), root));

  const ext = extname(path).toLowerCase();
  const name = (path === root ? basename(path) : relative(root, path)).split(sep).join("/");
  if (ext === ".zip") return fromZip(readFileSync(path), name);
  if (TEXT_EXT.has(ext)) return [{ name, content: readFileSync(path, "utf8") }];
  return [];
}

export interface IngestOptions {
  agents?: string[];
  domain?: string;
  internalChannel?: string;
  warn?: (msg: string) => void;
}

/** Despacha cada arquivo para a primeira fonte que o reconhece. */
export function parseSources(files: SourceFile[], opts: AdapterOptions) {
  const buckets = new Map(ADAPTERS.map((a) => [a, [] as SourceFile[]]));
  const assigned: { name: string; channel: Channel | null }[] = [];
  for (const file of files) {
    const adapter = ADAPTERS.find((a) => a.detect(file));
    if (adapter) buckets.get(adapter)!.push(file);
    assigned.push({ name: file.name, channel: adapter?.channel ?? null });
  }
  const fileCount: Partial<Record<Channel, number>> = {};
  const conversations: RawConversation[] = [];
  for (const [adapter, fs] of buckets) {
    if (!fs.length) continue;
    fileCount[adapter.channel] = fs.length;
    conversations.push(...adapter.parse(fs, opts));
  }
  return { conversations, fileCount, assigned };
}

/**
 * Lê os exports de todas as fontes, identifica quem é o atendente e anonimiza tudo.
 * Daqui para frente o processamento é igual para WhatsApp, e-mail e Slack.
 */
export function ingest(inputPath: string, options: IngestOptions | string[] = {}): State {
  const opts: IngestOptions = Array.isArray(options) ? { agents: options } : options;
  const adapterOpts: AdapterOptions = {
    agents: opts.agents ?? [],
    domain: opts.domain?.toLowerCase().replace(/^@/, ""),
    internalChannel: opts.internalChannel?.replace(/^#/, ""),
    warn: opts.warn ?? ((m) => console.warn(`! ${m}`)),
  };

  const files = collectFiles(inputPath);
  const parsed = parseSources(files, adapterOpts);
  const raw = parsed.conversations.filter((c) => c.messages.length);
  if (!raw.length) throw new Error(`Nenhum export de WhatsApp, e-mail ou Slack encontrado em ${inputPath}`);

  const state = emptyState();
  const hints = adapterOpts.agents.map((n) => n.toLowerCase());
  const agentNames = new Set<string>();

  // Atendente por fonte: quando a fonte não sabe (isAgent indefinido), usa --agent;
  // se --agent não bate com ninguém daquela fonte, o autor presente em mais conversas.
  for (const channel of new Set(raw.map((c) => c.channel))) {
    const convs = raw.filter((c) => c.channel === channel);
    const unknown = convs.map((c) => c.messages.filter((m) => m.isAgent === undefined).map((m) => m.author));
    const authors = new Set(unknown.flat());
    if (!authors.size) continue;
    const matched = [...authors].filter((a) => hints.includes(a.toLowerCase()));
    if (matched.length) {
      matched.forEach((a) => agentNames.add(a.toLowerCase()));
      continue;
    }
    const presence = new Map<string, number>();
    for (const list of unknown) for (const a of new Set(list)) presence.set(a, (presence.get(a) ?? 0) + 1);
    const top = [...presence.entries()].sort((a, b) => b[1] - a[1])[0];
    if (top) agentNames.add(top[0].toLowerCase());
  }
  const isAgent = (m: RawConversation["messages"][number]) => m.isAgent ?? agentNames.has(m.author.toLowerCase());

  const counter = state.stats.redactions;
  const bySource: NonNullable<State["stats"]["bySource"]> = {};
  raw.forEach((rc, i) => {
    const people = rc.people ?? [...new Set(rc.messages.filter((m) => !isAgent(m)).map((m) => m.author))];
    const conv: Conversation = {
      id: `conv_${String(i + 1).padStart(4, "0")}`,
      source: redactText(rc.source, {}, people),
      channel: rc.channel,
      messages: rc.messages.map((m) => ({
        ts: m.ts,
        role: isAgent(m) ? "agent" : "customer",
        text: redactText(m.text, counter, people),
      })),
    };
    state.conversations.push(conv);
    state.stats.messages += conv.messages.length;
    const b = (bySource[rc.channel] ??= { files: 0, conversations: 0, messages: 0 });
    b.conversations++;
    b.messages += conv.messages.length;
  });

  for (const [channel, n] of Object.entries(parsed.fileCount) as [Channel, number][]) {
    if (bySource[channel]) bySource[channel]!.files = n;
  }

  // para exibir: inclui quem a própria fonte marcou como atendente
  for (const rc of raw) for (const m of rc.messages) if (m.isAgent) agentNames.add(m.author.toLowerCase());
  state.agentNames = [...agentNames];
  state.stats.files = Object.values(bySource).reduce((s, b) => s + b.files, 0);
  state.stats.conversations = state.conversations.length;
  state.stats.bySource = bySource;
  return state;
}
