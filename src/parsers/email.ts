/**
 * Parser de e-mail: .mbox (Gmail Takeout, Thunderbird) e .eml avulsos.
 * MIME mínimo: cabeçalhos dobrados, encoded-words, multipart, quoted-printable e base64.
 * Prefere text/plain; se só houver HTML, tira as tags.
 */
export interface EmailAddress {
  name: string;
  address: string;
}

export interface EmailMessage {
  id: string;
  inReplyTo?: string;
  references: string[];
  subject: string;
  from: EmailAddress;
  to: EmailAddress[];
  date: string; // ISO local, sem fuso
  body: string; // já limpo (sem citação, assinatura e aviso legal)
}

// ---------------------------------------------------------------- mbox

/** Separa um .mbox em mensagens. Linhas "From " no início marcam cada uma (mboxrd: ">From " é desescapado). */
export function splitMbox(content: string): string[] {
  const out: string[] = [];
  let cur: string[] | null = null;
  for (const line of content.replace(/\r\n/g, "\n").split("\n")) {
    if (/^From \S+.*\d{4}\s*$/.test(line) || (line.startsWith("From ") && cur === null)) {
      if (cur) out.push(cur.join("\n"));
      cur = [];
      continue;
    }
    if (cur) cur.push(line.replace(/^>(>*From )/, "$1"));
  }
  if (cur) out.push(cur.join("\n"));
  return out.filter((m) => m.trim());
}

export function looksLikeEmail(content: string): boolean {
  const head = content.slice(0, 4000);
  return /^From:\s/im.test(head) && /^(Date|Subject|Message-ID):\s/im.test(head);
}

// ---------------------------------------------------------------- MIME

type Headers = Map<string, string>;

function splitHeaders(raw: string): { headers: Headers; body: string } {
  const text = raw.replace(/\r\n/g, "\n");
  const cut = text.search(/\n\n/);
  const head = cut === -1 ? text : text.slice(0, cut);
  const body = cut === -1 ? "" : text.slice(cut + 2);
  const headers: Headers = new Map();
  let last = "";
  for (const line of head.split("\n")) {
    if (/^[ \t]/.test(line) && last) {
      headers.set(last, headers.get(last) + " " + line.trim());
      continue;
    }
    const i = line.indexOf(":");
    if (i <= 0) continue;
    last = line.slice(0, i).trim().toLowerCase();
    if (!headers.has(last)) headers.set(last, line.slice(i + 1).trim());
  }
  return { headers, body };
}

function decodeBytes(bytes: Uint8Array, charset = "utf-8"): string {
  try {
    return new TextDecoder(charset.toLowerCase()).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

function qpBytes(s: string, header = false): Uint8Array {
  const src = (header ? s.replace(/_/g, " ") : s).replace(/=\r?\n/g, "");
  const bytes: number[] = [];
  for (let i = 0; i < src.length; i++) {
    const hex = src.slice(i + 1, i + 3);
    if (src[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(hex)) {
      bytes.push(parseInt(hex, 16));
      i += 2;
    } else {
      // caractere já em unicode (arquivo lido como utf8): reencoda
      bytes.push(...new TextEncoder().encode(src[i]));
    }
  }
  return Uint8Array.from(bytes);
}

/** =?UTF-8?Q?Pre=C3=A7o?= e =?UTF-8?B?...?= */
export function decodeWords(s: string): string {
  return s
    .replace(/(=\?[^?]+\?[QqBb]\?[^?]*\?=)\s+(?==\?)/g, "$1")
    .replace(/=\?([^?]+)\?([QqBb])\?([^?]*)\?=/g, (_, cs: string, enc: string, txt: string) =>
      decodeBytes(enc.toUpperCase() === "B" ? Buffer.from(txt, "base64") : qpBytes(txt, true), cs.replace(/\*.*$/, "")),
    );
}

function param(value: string, name: string): string | undefined {
  const m = value.match(new RegExp(`${name}\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))`, "i"));
  return m ? (m[1] ?? m[2]) : undefined;
}

function htmlToText(html: string): string {
  return html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, "")
    .replace(/<blockquote[\s\S]*?<\/blockquote>/gi, "") // citação em HTML
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, "&");
}

/** Extrai o texto de uma parte MIME (recursivo em multipart). */
function textOf(headers: Headers, body: string): string {
  const ctype = headers.get("content-type") ?? "text/plain";
  const type = ctype.split(";")[0].trim().toLowerCase();

  if (type.startsWith("multipart/")) {
    const boundary = param(ctype, "boundary");
    if (!boundary) return "";
    const parts = body
      .split(new RegExp(`^--${boundary.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:--)?\\s*$`, "m"))
      .slice(1)
      .map((p) => splitHeaders(p.replace(/^\n/, "")))
      .filter((p) => !/attachment/i.test(p.headers.get("content-disposition") ?? ""));
    const kind = (p: { headers: Headers }) => (p.headers.get("content-type") ?? "text/plain").split(";")[0].trim().toLowerCase();
    // alternative: prefere text/plain; mixed/related: primeira parte com texto
    const plain = parts.find((p) => kind(p) === "text/plain");
    if (plain) return textOf(plain.headers, plain.body);
    for (const p of parts) {
      const t = textOf(p.headers, p.body);
      if (t.trim()) return t;
    }
    return "";
  }
  if (!type.startsWith("text/")) return "";

  const enc = (headers.get("content-transfer-encoding") ?? "").toLowerCase();
  const charset = param(ctype, "charset") ?? "utf-8";
  let text = body;
  if (enc === "base64") text = decodeBytes(Buffer.from(body.replace(/\s+/g, ""), "base64"), charset);
  else if (enc === "quoted-printable") text = decodeBytes(qpBytes(body), charset);
  return type === "text/html" ? htmlToText(text) : text;
}

function parseAddress(v: string): EmailAddress {
  const s = decodeWords(v).trim();
  const m = s.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>/);
  if (m) return { name: m[1].trim(), address: m[2].trim().toLowerCase() };
  const addr = s.match(/[\w.+-]+@[\w-]+\.[\w.-]+/)?.[0] ?? s;
  const paren = s.match(/\(([^)]+)\)/)?.[1] ?? "";
  return { name: paren.trim(), address: addr.toLowerCase() };
}

function parseList(v = ""): EmailAddress[] {
  return (v.match(/(?:"[^"]*"|[^,])+/g) ?? []).map(parseAddress).filter((a) => a.address.includes("@"));
}

const ids = (v = "") => v.match(/<[^>]+>/g) ?? [];

export function toLocalIso(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** Lê um e-mail (RFC 822). Retorna null se não tiver remetente ou data. */
export function parseEml(raw: string): EmailMessage | null {
  const { headers, body } = splitHeaders(raw);
  const fromH = headers.get("from");
  const date = new Date(headers.get("date") ?? "");
  if (!fromH || isNaN(date.getTime())) return null;
  const from = parseAddress(fromH);
  const id = ids(headers.get("message-id"))[0] ?? `<sem-id-${from.address}-${date.getTime()}>`;
  return {
    id,
    inReplyTo: ids(headers.get("in-reply-to"))[0],
    references: ids(headers.get("references")),
    subject: decodeWords(headers.get("subject") ?? ""),
    from,
    to: [...parseList(headers.get("to")), ...parseList(headers.get("cc"))],
    date: toLocalIso(date),
    body: cleanBody(textOf(headers, body)),
  };
}

// ---------------------------------------------------------------- limpeza

/** Onde começa a citação da mensagem anterior. */
const QUOTE_START = [
  /^\s*(Em|On)\b.{0,300}\b(escreveu|wrote|a écrit|escribió)\s*:?\s*$/i,
  /^\s*-{2,}\s*(Mensagem original|Original Message|Mensagem encaminhada|Forwarded message)\s*-{2,}/i,
  /^\s*_{10,}\s*$/, // separador do Outlook
  /^\s*(De|From):\s.+/i, // bloco "De: / Enviado:" do Outlook (só no corpo)
];
/** Assinatura: delimitador padrão e "enviado do meu celular". */
const SIGNATURE_START = [/^--\s*$/, /^\s*(Enviado|Enviada) (do|de) meu /i, /^\s*Sent from my /i, /^\s*Get Outlook for /i];
/** Aviso legal / confidencialidade. */
const DISCLAIMER_START = [
  /^\s*(AVISO|NOTA)( LEGAL| DE CONFIDENCIALIDADE)?\s*:/i,
  /^\s*(Esta|Essa) (mensagem|comunica[çc][ãa]o|e-?mail)\b.{0,120}\b(confidencia|sigilos|privilegiad|destinatário)/i,
  /^\s*(This|The information in this) (message|e-?mail)\b.{0,120}\b(confidential|privileged|intended)/i,
  /^\s*(CONFIDENTIALITY|DISCLAIMER)\b/i,
  /^\s*Antes de imprimir,? pense/i,
];
/** Despedida numa linha sozinha: o que vem depois é assinatura. */
const SIGNOFF = /^\s*(att|att\.|atenciosamente|abra[çc]os?|abs|grat[oa]|cordialmente|at\.?te|sauda[çc][õo]es|sds|obrigad[oa]|um abra[çc]o|best regards|regards|thanks)[\s,.!]*$/i;

/**
 * Remove citações (linhas com ">", "Em ... escreveu:"), assinatura e aviso legal.
 * Mantém só o que a pessoa escreveu nesta mensagem.
 */
export function cleanBody(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").replace(/ /g, " ").split("\n");
  const kept: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // "Em seg., 3 de nov. de 2026 às 10:00, Fulano <x@y>\nescreveu:" pode quebrar em 2 linhas
    const joined = line + " " + (lines[i + 1] ?? "");
    if (/^\s*(Em|On)\b/i.test(line) && QUOTE_START[0].test(joined)) break;
    if (QUOTE_START.slice(0, 3).some((re) => re.test(line))) break;
    if (QUOTE_START[3].test(line) && /^\s*(Enviad[oa]|Sent|Data|Date|Para|To|Assunto|Subject)( em)?:/i.test(lines[i + 1] ?? "")) break;
    if (SIGNATURE_START.some((re) => re.test(line))) break;
    if (DISCLAIMER_START.some((re) => re.test(line))) break;
    if (/^\s*>/.test(line)) continue;
    kept.push(line);
  }

  // despedida perto do fim: corta dali em diante (nome, cargo, telefone)
  const nonEmpty = kept.map((l, i) => (l.trim() ? i : -1)).filter((i) => i >= 0);
  const tail = nonEmpty.slice(-6);
  const signoff = tail.find((i) => i !== nonEmpty[0] && SIGNOFF.test(kept[i]));
  const body = signoff === undefined ? kept : kept.slice(0, signoff);

  return body
    .join("\n")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ---------------------------------------------------------------- threads

const normSubject = (s: string) =>
  s
    .replace(/^\s*((re|res|fw|fwd|enc|tr|aw)\s*(\[\d+\])?\s*:\s*)+/i, "")
    .trim()
    .toLowerCase();

/**
 * Agrupa mensagens em threads: Message-ID / In-Reply-To / References.
 * Sem cabeçalhos de resposta, junta pelo assunto ("Re: X" com "X") quando há um participante em comum.
 */
export function threadEmails(msgs: EmailMessage[]): EmailMessage[][] {
  const unique = [...new Map(msgs.map((m) => [m.id, m])).values()]; // mesma mensagem em 2 arquivos
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    while (parent.has(x) && parent.get(x) !== x) x = parent.get(x)!;
    return x;
  };
  const union = (a: string, b: string) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };
  for (const m of unique) {
    if (!parent.has(m.id)) parent.set(m.id, m.id);
    for (const r of [m.inReplyTo, ...m.references]) if (r) {
      if (!parent.has(r)) parent.set(r, r);
      union(r, m.id);
    }
  }

  const people = (m: EmailMessage) => new Set([m.from.address, ...m.to.map((t) => t.address)]);
  const sorted = [...unique].sort((a, b) => a.date.localeCompare(b.date));
  for (const m of sorted) {
    if (m.inReplyTo || m.references.length || normSubject(m.subject) === m.subject.trim().toLowerCase()) continue;
    const pm = people(m);
    const earlier = sorted.find(
      (o) => o !== m && o.date <= m.date && normSubject(o.subject) === normSubject(m.subject) && [...people(o)].some((p) => pm.has(p)),
    );
    if (earlier) union(earlier.id, m.id);
  }

  const groups = new Map<string, EmailMessage[]>();
  for (const m of sorted) {
    const root = find(m.id);
    groups.set(root, [...(groups.get(root) ?? []), m]);
  }
  return [...groups.values()];
}
