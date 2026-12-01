/**
 * Teste lado a lado: a mesma pergunta, o mesmo modelo, o mesmo prompt.
 * Só muda uma coisa: a versão "com agent-brain-rag" recebe as regras do agent-brain-rag + o que a busca na base encontrou.
 * É o jeito honesto de mostrar o ganho: nada de respostas inventadas por nós.
 */
import type { Gap, QAItem, State } from "../types.js";
import { norm } from "../pipeline/build.js";
import { agentSystemPrompt } from "../export/pack.js";
import { chat, type ChatEngine } from "../llm/chat.js";

/** O prompt típico de quem monta o agente no Lovable/Bolt numa tarde. */
export function defaultPrompt(business: string): string {
  return `Você é o assistente de atendimento da ${business}. Responda as dúvidas dos clientes de forma simpática e direta.`;
}

/** Mesma raiz: igual, ou as 5 primeiras letras batem (cancelar ≈ cancela, sincroniza ≈ sincronização). */
const sameRoot = (a: string, b: string) => a === b || (a.length >= 5 && b.length >= 5 && a.slice(0, 5) === b.slice(0, 5));

/** Quanto da pergunta aparece no texto (0 a 1). Busca simples por palavras, parecida com o full-text em português do Supabase. */
function coverage(q: Set<string>, text: string): number {
  if (!q.size) return 0;
  const t = norm(text);
  return [...q].filter((w) => t.some((x) => sameRoot(w, x))).length / q.size;
}

const ITEM_MIN = 0.5;

/** As respostas da base que mais combinam com a pergunta (até k). */
export function retrieve(state: State, question: string, k = 3): QAItem[] {
  const q = new Set(norm(question));
  return state.items
    .filter((i) => i.status !== "rejected")
    // pergunta parecida conta inteiro; palavras espalhadas entre pergunta e resposta contam 80%
    .map((i) => ({ i, s: Math.max(...[i.question, ...i.variations].map((v) => coverage(q, v)), 0.8 * coverage(q, [i.question, ...i.variations, i.answer].join(" "))) }))
    .filter((x) => x.s >= ITEM_MIN)
    .sort((a, b) => b.s - a.s)
    .slice(0, k)
    .map((x) => x.i);
}

/** Perguntas que ninguém da equipe respondeu e combinam com esta (o agente deve encaminhar). */
export function matchGaps(state: State, question: string): Gap[] {
  const q = new Set(norm(question));
  return state.gaps.filter((g) => Math.max(...[g.question, ...g.variations].map((v) => coverage(q, v))) >= ITEM_MIN);
}

/** O que a busca na base devolveria ao agente para esta pergunta. */
export function knowledgeContext(state: State, question: string): { text: string; used: QAItem[]; gaps: Gap[] } {
  const used = retrieve(state, question);
  const gaps = matchGaps(state, question);
  const lines = used.map((i) => `- Pergunta: ${i.question}\n  Resposta oficial: ${i.answer}${i.stale ? "\n  (informação antiga: confirme antes de garantir)" : ""}`);
  const text = `## Resultado de match_knowledge para a mensagem do cliente
${lines.length ? lines.join("\n") : "(nenhuma resposta encontrada na base)"}${gaps.length ? `\n\nAtenção: a base marca este assunto como SEM resposta definida pela equipe (encaminhe): ${gaps.map((g) => g.question).join("; ")}` : ""}`;
  return { text, used, gaps };
}

export interface CompareResult {
  question: string;
  engine: string;
  prompt: string;
  naive: { answer: string; ms: number };
  withBase: { answer: string; ms: number; used: { question: string; answer: string }[]; gaps: string[] };
}

export async function compare(state: State, question: string, engine: ChatEngine, prompt?: string): Promise<CompareResult> {
  const base = (prompt?.trim() || defaultPrompt(state.business)).trim();
  const ctx = knowledgeContext(state, question);
  const systemWithBase = `${base}\n\n${agentSystemPrompt(state, state.business)}\n${ctx.text}`;

  const timed = async (system: string) => {
    const t = Date.now();
    const answer = await chat(engine, system, question);
    return { answer, ms: Date.now() - t };
  };
  // um de cada vez: no Ollama local, duas chamadas juntas só disputam a mesma máquina
  const naive = await timed(base);
  const withBase = await timed(systemWithBase);

  return {
    question,
    engine: `${engine.kind}:${engine.model}`,
    prompt: base,
    naive,
    withBase: { ...withBase, used: ctx.used.map((i) => ({ question: i.question, answer: i.answer })), gaps: ctx.gaps.map((g) => g.question) },
  };
}

/** Perguntas para testar: as da base (o agente deveria acertar) e as lacunas (deveria encaminhar). */
export function suggestedQuestions(state: State, n = 6): string[] {
  const fromItems = state.items.filter((i) => i.status !== "rejected").slice(0, Math.max(2, n - 2)).map((i) => i.question);
  const fromGaps = state.gaps.slice(0, 2).map((g) => g.question);
  return [...fromItems, ...fromGaps].slice(0, n);
}
