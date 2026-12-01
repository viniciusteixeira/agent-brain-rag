/**
 * Teste real nos exemplos: a mesma pergunta, o mesmo modelo, com e sem a base do agent-brain-rag.
 *   npm run docs:teste -- --model llama3.2:latest
 *   npm run docs:teste -- --provider claude          (usa ANTHROPIC_API_KEY)
 *
 * Grava as respostas cruas, sem edição, em docs/teste-real.md e docs/teste-real.json.
 * Roda numa pasta temporária: não mexe no seu .agent-brain-rag.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ingest } from "../src/pipeline/ingest.js";
import { segment } from "../src/pipeline/segment.js";
import { build } from "../src/pipeline/build.js";
import { heuristicProvider } from "../src/llm/provider.js";
import { DEFAULT_AI } from "../src/llm/pick.js";
import { compare, defaultPrompt, type CompareResult } from "../src/eval/compare.js";
import { resolveEngine } from "../src/llm/engine.js";

const ROOT = resolve(import.meta.dirname, "..");
const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

/** O que um cliente do Encaixe pergunta, com o que a equipe realmente respondeu (ou "encaminhar"). */
const QUESTIONS: { q: string; truth: string }[] = [
  { q: "Vocês têm app para iPhone?", truth: "Não. Funciona no navegador do celular e dá para adicionar à tela inicial." },
  { q: "O Encaixe sincroniza com o Google Agenda?", truth: "Sim: nos dois sentidos no plano Equipe; só de ida no Solo." },
  { q: "Quanto custa para um salão com 3 profissionais?", truth: "Plano Equipe, R$ 89 por mês (até 5 profissionais)." },
  { q: "Se eu cancelar, tem multa?", truth: "Não tem multa nem fidelidade; cancela pelo painel." },
  { q: "Consigo cobrar sinal no pix?", truth: "Sim, com a própria chave, sem taxa do Encaixe." },
  { q: "Qual o prazo para pedir reembolso?", truth: "7 dias após a cobrança (o de 30 dias era promoção antiga)." },
  { q: "Vocês têm API?", truth: "Ninguém da equipe sabe: encaminhar para humano." },
  { q: "Integra com o Mercado Pago?", truth: "Ninguém da equipe sabe: encaminhar para humano." },
  { q: "Vocês emitem nota fiscal para os meus clientes?", truth: "Não está na base: encaminhar para humano." },
];

async function main() {
  const examples = join(ROOT, "examples");
  process.chdir(mkdtempSync(join(tmpdir(), "agent-brain-rag-teste-")));
  const state = ingest(examples, { agents: ["Encaixe Suporte"], domain: "encaixeapp.com.br", internalChannel: "suporte-interno", warn: () => {} });
  state.business = "Encaixe";
  segment(state);
  await build(state, heuristicProvider(), () => {});
  // a revisão que o dono faria: a contradição do reembolso fica com 7 dias
  for (const c of state.conflicts) {
    const seven = c.answers.find((a) => /\b7 dias\b/.test(a.answer));
    const item = state.items.find((i) => i.id === c.itemId);
    if (seven && item) {
      item.answer = seven.answer;
      c.resolved = true;
    }
  }
  state.items.forEach((i) => (i.status = "approved"));

  const engine = await resolveEngine({ engine: arg("provider"), model: arg("model") }, DEFAULT_AI);
  const label = `${engine.kind === "ollama" ? "IA local (Ollama)" : engine.kind}: ${engine.model}`;
  console.log(`Testando com ${label}`);

  const results: (CompareResult & { truth: string })[] = [];
  for (const { q, truth } of QUESTIONS) {
    const r = await compare(state, q, engine);
    results.push({ ...r, truth });
    console.log(`\n${q}\n  só prompt: ${r.naive.answer.replace(/\s+/g, " ").slice(0, 160)}\n  com base:  ${r.withBase.answer.replace(/\s+/g, " ").slice(0, 160)}`);
  }

  const slug = engine.model.replace(/[^\w.-]+/g, "-");
  const date = new Date().toISOString().slice(0, 10);
  writeFileSync(join(ROOT, `docs/teste-real-${slug}.json`), JSON.stringify({ engine: label, date, prompt: defaultPrompt("Encaixe"), results }, null, 2));
  const md = [
    `# Teste real: ${label}`,
    "",
    `Data: ${date}. Exemplos fictícios do Encaixe (pasta \`examples/\`). Respostas copiadas sem edição.`,
    "",
    "Os dois lados usam o mesmo modelo e o mesmo prompt:",
    "",
    `> ${defaultPrompt("Encaixe")}`,
    "",
    "O lado **com agent-brain-rag** recebe, além disso, as regras do `agent/system_prompt.md` e o que a busca na base encontrou para a pergunta (o mesmo que o `match_knowledge` do Supabase faria).",
    "",
    ...results.flatMap((r) => [
      `## ${r.question}`,
      "",
      `**O que a equipe respondeu de verdade:** ${r.truth}`,
      "",
      `**Só com o prompt** (${(r.naive.ms / 1000).toFixed(1)} s):`,
      "",
      ...r.naive.answer.split("\n").map((l) => `> ${l}`),
      "",
      `**Com o agent-brain-rag** (${(r.withBase.ms / 1000).toFixed(1)} s; base usada: ${r.withBase.used.map((u) => `"${u.question}"`).join(", ") || "nada"}${r.withBase.gaps.length ? "; marcado como lacuna" : ""}):`,
      "",
      ...r.withBase.answer.split("\n").map((l) => `> ${l}`),
      "",
    ]),
  ].join("\n");
  writeFileSync(join(ROOT, `docs/teste-real-${slug}.md`), md);
  console.log(`\n✓ docs/teste-real-${slug}.md`);
}

main().catch((err) => {
  console.error(`✗ ${err.message}`);
  process.exit(1);
});
