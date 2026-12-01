import type { Conflict, Gap, QAItem, RawItem, State } from "../types.js";
import type { Provider } from "../llm/provider.js";

const STALE_DAYS = 180;
const STOP = new Set("a o as os de da do das dos e é em um uma para por com no na nos nas que se eu vc voce voces vocês me meu minha tem ter qual quais como quanto quando onde pra pro ao à ou mais muito isso esse essa ola oi".split(" "));

const SYNONYMS: [RegExp, string][] = [
  [/\bsp\b/g, "sao paulo"], [/\brj\b/g, "rio de janeiro"], [/\bpix\b/g, "pix"],
  [/\b(exterior|fora do brasil|internacional)\b/g, "internacional"],
  [/\b(cartao|credito)\b/g, "cartao"], [/\b(parcela\w*|vezes)\b/g, "parcelamento"],
];

export function norm(t: string): string[] {
  let s = t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  for (const [re, rep] of SYNONYMS) s = s.replace(re, rep);
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP.has(w));
}

export function jaccard(a: string[], b: string[]): number {
  const A = new Set(a);
  const B = new Set(b);
  const inter = [...A].filter((x) => B.has(x)).length;
  return inter / (A.size + B.size - inter || 1);
}

function cosine(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] ** 2; nb += b[i] ** 2; }
  return dot / (Math.sqrt(na * nb) || 1);
}

/** Números relevantes de uma resposta (preço, prazo, parcelas). Base para detectar conflito. */
export function numbers(t: string): Set<string> {
  return new Set((t.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => String(parseFloat(n.replace(",", ".")))));
}
/** Conflito real: nenhuma das duas respostas contém todos os números da outra (ex: R$15 vs R$20). */
export function contradicts(a: Set<string>, b: Set<string>): boolean {
  if (!a.size || !b.size) return false;
  const aInB = [...a].every((n) => b.has(n));
  const bInA = [...b].every((n) => a.has(n));
  return !aInB && !bInA;
}

/** Agrupamento guloso: cada pergunta entra no primeiro grupo parecido o suficiente. */
async function cluster(items: RawItem[], provider: Provider): Promise<RawItem[][]> {
  const vectors = items.length ? await provider.embed(items.map((i) => i.question)) : null;
  const tokens = items.map((i) => norm(i.question));
  const sim = (x: number, y: number) => (vectors ? cosine(vectors[x], vectors[y]) : jaccard(tokens[x], tokens[y]));
  const threshold = vectors ? 0.82 : 0.4;

  const groups: number[][] = [];
  items.forEach((_, i) => {
    const g = groups.find((grp) => sim(grp[0], i) >= threshold);
    g ? g.push(i) : groups.push([i]);
  });
  return groups.map((g) => g.map((i) => items[i]));
}

export async function build(state: State, provider: Provider, onProgress: (done: number, total: number) => void): Promise<void> {
  // 1) Extração por atendimento
  const raw: RawItem[] = [];
  let done = 0;
  for (const session of state.sessions) {
    try {
      raw.push(...(await provider.extract(session)));
    } catch (err) {
      console.error(`\n  ! falha no atendimento ${session.id}: ${(err as Error).message}`);
    }
    onProgress(++done, state.sessions.length);
  }

  const answered = raw.filter((r) => r.answer && r.confidence >= 0.3);
  const unanswered = raw.filter((r) => !r.answer || r.confidence < 0.3);
  const newest = Math.max(...raw.map((r) => Date.parse(r.date)), 0);

  // 2) Consolidação das respostas + 3) conflitos
  const items: QAItem[] = [];
  const conflicts: Conflict[] = [];
  const groups = await cluster(answered, provider);

  groups.forEach((grp, gi) => {
    const byDate = [...grp].sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
    const best = [...grp].sort((a, b) => b.confidence - a.confidence)[0];
    const latest = byDate[0];
    const id = `faq_${String(gi + 1).padStart(3, "0")}`;
    const variations = [...new Set(grp.map((g) => g.question))].filter((q) => q !== best.question).slice(0, 8);

    items.push({
      id,
      question: best.question,
      variations,
      answer: latest.answer!,
      category: best.category,
      confidence: Number((grp.reduce((s, g) => s + g.confidence, 0) / grp.length).toFixed(2)),
      occurrences: grp.length,
      firstSeen: byDate[byDate.length - 1].date,
      lastSeen: latest.date,
      sources: [...new Set(grp.map((g) => g.source))],
      stale: newest - Date.parse(latest.date) > STALE_DAYS * 864e5,
      status: "pending",
    });

    // Conflito: respostas com números incompatíveis para a mesma pergunta (mais recente primeiro)
    const distinct: RawItem[] = [];
    for (const r of byDate) {
      const n = numbers(r.answer!);
      if (n.size && distinct.every((d) => contradicts(numbers(d.answer!), n))) distinct.push(r);
    }
    if (distinct.length > 1) {
      conflicts.push({
        id: `conf_${String(conflicts.length + 1).padStart(3, "0")}`,
        itemId: id,
        question: best.question,
        answers: distinct.map((r) => ({ answer: r.answer!, date: r.date, source: r.source })),
        resolved: false,
      });
    }
  });

  // 4) Lacunas: perguntas sem resposta que também não foram respondidas em outro atendimento
  const answeredTokens = items.flatMap((it) => [it.question, ...it.variations]).map(norm);
  const trueGaps = unanswered.filter((u) => !answeredTokens.some((t) => jaccard(t, norm(u.question)) >= 0.4));
  const gapGroups = await cluster(trueGaps, provider);
  const gaps: Gap[] = gapGroups
    .map((grp, gi) => ({
      id: `gap_${String(gi + 1).padStart(3, "0")}`,
      question: grp[0].question,
      variations: [...new Set(grp.slice(1).map((g) => g.question))].slice(0, 5),
      occurrences: grp.length,
      lastSeen: grp.map((g) => g.date).sort().at(-1)!,
      sources: [...new Set(grp.map((g) => g.source))],
    }))
    .sort((a, b) => b.occurrences - a.occurrences);

  state.items = items.sort((a, b) => b.occurrences - a.occurrences);
  state.conflicts = conflicts;
  state.gaps = gaps;
  state.toneExamples = [...items]
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 5)
    .map((i) => ({ question: i.question, answer: i.answer }));
  state.provider = provider.name;
}
