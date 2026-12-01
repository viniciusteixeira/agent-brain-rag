/**
 * Parser de export do WhatsApp (PT-BR), Android e iPhone.
 *
 * Android: 12/03/2026 14:32 - Maria: Oi, tudo bem?
 * iPhone:  [12/03/2026, 14:32:10] Maria: Oi, tudo bem?
 */
export interface RawMessage {
  ts: string;
  author: string;
  text: string;
}

const ANDROID = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4}),? (\d{1,2}):(\d{2})(?::(\d{2}))? - (.*)$/;
const IOS = /^\[(\d{1,2})\/(\d{1,2})\/(\d{2,4}),? (\d{1,2}):(\d{2})(?::(\d{2}))?\] (.*)$/;

const SKIP = [
  /<m[ií]dia oculta>/i,
  /<arquivo de m[ií]dia oculto>/i,
  /\b(imagem|v[ií]deo|[aá]udio|figurinha|documento) (ocultad[oa]|omitid[oa])\b/i,
  /^(esta )?mensagem (foi )?apagada/i,
  /^voc[eê] apagou esta mensagem/i,
  /^<esta mensagem foi editada>$/i,
  /^null$/,
];

function toIso(d: string, m: string, y: string, hh: string, mm: string, ss?: string): string {
  const year = y.length === 2 ? `20${y}` : y;
  const pad = (v: string) => v.padStart(2, "0");
  return `${year}-${pad(m)}-${pad(d)}T${pad(hh)}:${mm}:${ss ?? "00"}`;
}

export function parseWhatsApp(content: string): RawMessage[] {
  const out: RawMessage[] = [];
  const lines = content.replace(/\r/g, "").split("\n");

  for (const rawLine of lines) {
    const line = rawLine.replace(/[‎‏‪-‮]/g, "");
    const m = line.match(ANDROID) ?? line.match(IOS);

    if (!m) {
      // continuação de mensagem multilinha
      if (out.length && line.trim()) out[out.length - 1].text += "\n" + line;
      continue;
    }

    const [, d, mo, y, hh, mm, ss, rest] = m;
    const sep = rest.indexOf(": ");
    if (sep === -1) continue; // mensagem de sistema (criptografia, entrou no grupo etc.)

    const author = rest.slice(0, sep).trim();
    const text = rest.slice(sep + 2).trim();
    out.push({ ts: toIso(d, mo, y, hh, mm, ss), author, text });
  }

  return out.filter((msg) => msg.text && !SKIP.some((re) => re.test(msg.text.trim())));
}

/** Detecta se um texto parece export de WhatsApp. */
export function looksLikeWhatsApp(content: string): boolean {
  const head = content.slice(0, 3000).replace(/[‎‏]/g, "").split("\n");
  return head.filter((l) => ANDROID.test(l) || IOS.test(l)).length >= 2;
}
