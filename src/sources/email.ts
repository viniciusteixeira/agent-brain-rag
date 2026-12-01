import { looksLikeEmail, parseEml, splitMbox, threadEmails, type EmailMessage } from "../parsers/email.js";
import type { AdapterOptions, RawConversation, SourceAdapter } from "./types.js";

/** Domínios de e-mail pessoal nunca são "o domínio da empresa". */
export const FREE = /^(gmail|googlemail|hotmail|outlook|live|msn|yahoo|ymail|icloud|me|uol|bol|terra|ig|globo|globomail|protonmail|proton|aol)\.(com|com\.br|me)(\.br)?$/;

const domainOf = (addr: string) => addr.split("@")[1] ?? "";

/** Domínio que aparece em mais threads (fora os de e-mail pessoal). */
export function inferDomain(threads: EmailMessage[][]): string | undefined {
  const count = new Map<string, number>();
  for (const t of threads) for (const d of new Set(t.map((m) => domainOf(m.from.address)))) if (d && !FREE.test(d)) count.set(d, (count.get(d) ?? 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}

export function emailIsAgent(addr: string, domain: string | undefined, hints: string[]): boolean | undefined {
  if (hints.includes(addr)) return true;
  if (!domain) return undefined;
  const d = domainOf(addr);
  return d === domain || d.endsWith("." + domain);
}

export const emailAdapter: SourceAdapter = {
  channel: "email",
  label: "E-mail",
  detect(file) {
    const n = file.name.toLowerCase();
    if (n.endsWith(".eml") || n.endsWith(".mbox")) return true;
    return n.endsWith(".txt") && looksLikeEmail(file.content);
  },
  parse(files, opts: AdapterOptions): RawConversation[] {
    const fileOf = new Map<string, string>();
    const msgs: EmailMessage[] = [];
    for (const file of files) {
      const raws = file.name.toLowerCase().endsWith(".mbox") || file.content.startsWith("From ") ? splitMbox(file.content) : [file.content];
      for (const raw of raws) {
        const m = parseEml(raw);
        if (!m) continue;
        msgs.push(m);
        if (!fileOf.has(m.id)) fileOf.set(m.id, file.name);
      }
    }

    const threads = threadEmails(msgs);
    let domain = opts.domain;
    if (!domain) {
      domain = inferDomain(threads);
      if (domain) opts.warn(`E-mail: domínio da empresa inferido como "${domain}" (corrija com --domain)`);
    }
    const hints = opts.agents.map((a) => a.toLowerCase());

    return threads.map((thread) => {
      const isAgent = (m: EmailMessage) => emailIsAgent(m.from.address, domain, hints);
      // nomes dos clientes (remetente e destinatários fora da empresa) saem do texto
      const people = new Set<string>();
      for (const m of thread) {
        for (const a of [m.from, ...m.to]) if (a.name && emailIsAgent(a.address, domain, hints) !== true) people.add(a.name);
      }
      return {
        channel: "email",
        source: fileOf.get(thread[0].id) ?? "email",
        people: [...people],
        messages: thread
          .filter((m) => m.body)
          .map((m) => ({ ts: m.date, author: m.from.address, text: m.body, isAgent: isAgent(m) })),
      };
    });
  },
};
