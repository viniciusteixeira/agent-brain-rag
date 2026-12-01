import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { strToU8, zipSync } from "fflate";
import type { QAItem, State } from "../types.js";
import { readiness } from "../score.js";

const sql = (s: string) => `'${s.replace(/'/g, "''")}'`;
const day = (iso: string) => iso.slice(0, 10);

export interface ExportOptions {
  business: string;
  includePending: boolean;
  outDir: string;
}

export function selectItems(state: State, includePending: boolean): QAItem[] {
  return state.items.filter((i) => i.status === "approved" || i.status === "edited" || (includePending && i.status === "pending"));
}

/** Prompt do agente com as regras do agent-brain-rag (o mesmo do pack e do teste lado a lado no painel). */
export function agentSystemPrompt(state: State, business: string): string {
  const gapList = state.gaps.slice(0, 20).map((g) => `- ${g.question}`).join("\n") || "- (nenhuma identificada)";
  const tone = state.toneExamples.map((t) => `Cliente: ${t.question}\nVocê: ${t.answer}`).join("\n\n");
  return `Você é o assistente de atendimento de ${business}.

## Regras inegociáveis
1. Antes de responder qualquer dúvida sobre a empresa, consulte a base com a ferramenta \`match_knowledge\`.
2. Responda SOMENTE com o que está na base. Nunca invente preços, prazos, condições, regras ou orientações.
3. Se a base não trouxer resposta clara, diga: "Vou confirmar essa informação com a equipe e já te retorno." e encaminhe para um humano.
4. Se a resposta da base estiver marcada como antiga (stale), avise que vai confirmar antes de garantir.
5. Assuntos sensíveis (jurídico, saúde, financeiro, reclamações formais): dê a informação da base e ofereça falar com um humano. Não dê parecer próprio.
6. Nunca peça nem repita dados pessoais completos (CPF, cartão, senha).

## Assuntos que você NÃO deve responder sozinho (encaminhe)
${gapList}

## Tom de voz (exemplos reais da equipe)
${tone || "(sem exemplos)"}

Seja curto, cordial e direto, como nos exemplos acima.
`;
}

export function buildPack(state: State, opts: ExportOptions): Record<string, string> {
  const items = selectItems(state, opts.includePending);
  const r = readiness(state);
  const openConflicts = state.conflicts.filter((c) => !c.resolved);
  const files: Record<string, string> = {};

  // ---------- knowledge ----------
  files["knowledge/faq.jsonl"] = items
    .map((i) =>
      JSON.stringify({
        id: i.id, question: i.question, variations: i.variations, answer: i.answer, category: i.category,
        confidence: i.confidence, occurrences: i.occurrences, last_seen: day(i.lastSeen), stale: i.stale, sources: i.sources,
      }),
    )
    .join("\n");

  files["knowledge/gaps.json"] = JSON.stringify(
    state.gaps.map((g) => ({ question: g.question, variations: g.variations, occurrences: g.occurrences, last_seen: day(g.lastSeen) })),
    null, 2,
  );
  files["knowledge/conflicts_open.json"] = JSON.stringify(openConflicts, null, 2);

  const byCat = new Map<string, QAItem[]>();
  items.forEach((i) => byCat.set(i.category, [...(byCat.get(i.category) ?? []), i]));
  files["knowledge/knowledge.md"] =
    `# Base de conhecimento — ${opts.business}\n\n` +
    [...byCat.entries()]
      .map(([cat, list]) => `## ${cat}\n\n` + list.map((i) => `**${i.question}**\n${i.answer}${i.stale ? "\n> ⚠️ Informação antiga — confirme se ainda vale." : ""}\n`).join("\n"))
      .join("\n") +
    (state.gaps.length ? `\n## Sem resposta definida (o agente deve encaminhar)\n\n${state.gaps.map((g) => `- ${g.question} (${g.occurrences}x)`).join("\n")}\n` : "");

  // ---------- agent ----------
  files["agent/system_prompt.md"] = agentSystemPrompt(state, opts.business);
  files["agent/tone_examples.json"] = JSON.stringify(state.toneExamples, null, 2);

  // ---------- supabase (busca em português, sem custo de embeddings) ----------
  files["supabase/migration.sql"] = `-- Base de conhecimento com busca textual em português (grátis, sem API de embeddings)
create table if not exists knowledge (
  id text primary key,
  question text not null,
  variations_text text default '',
  answer text not null,
  category text,
  last_seen date,
  stale boolean default false,
  fts tsvector generated always as (
    to_tsvector('portuguese', question || ' ' || coalesce(variations_text, '') || ' ' || answer)
  ) stored
);
create index if not exists knowledge_fts_idx on knowledge using gin (fts);

-- Busca por relevância: qualquer palavra da pergunta conta (OR), ranqueado
create or replace function match_knowledge(query text, match_count int default 5)
returns table (id text, question text, answer text, category text, stale boolean, rank real)
language sql stable as $$
  select k.id, k.question, k.answer, k.category, k.stale,
         ts_rank(k.fts, q.tsq) as rank
  from knowledge k,
       (select to_tsquery('portuguese',
          coalesce(nullif(array_to_string(tsvector_to_array(to_tsvector('portuguese', query)), ' | '), ''), 'xxxxnadaxxxx')
        ) as tsq) q
  where k.fts @@ q.tsq
  order by rank desc
  limit match_count;
$$;
`;
  files["supabase/seed.sql"] =
    `-- Gerado pelo agent-brain-rag em ${new Date().toISOString().slice(0, 10)}\n` +
    items
      .map((i) => `insert into knowledge (id, question, variations_text, answer, category, last_seen, stale) values (${sql(i.id)}, ${sql(i.question)}, ${sql(i.variations.join(" | "))}, ${sql(i.answer)}, ${sql(i.category)}, ${sql(day(i.lastSeen))}, ${i.stale}) on conflict (id) do update set answer = excluded.answer, variations_text = excluded.variations_text, last_seen = excluded.last_seen, stale = excluded.stale;`)
      .join("\n") + "\n";

  // ---------- integrações ----------
  files["integrations/vercel-ai-sdk.ts"] = `// Exemplo para Vercel AI SDK (v5+). Ajuste à versão do seu projeto.
import { tool } from "ai";
import { z } from "zod";
import { createClient } from "@supabase/supabase-js";

const supabase = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!);

export const matchKnowledge = tool({
  description: "Busca a resposta oficial da empresa na base de conhecimento. Use SEMPRE antes de responder.",
  inputSchema: z.object({ query: z.string().describe("A dúvida do cliente") }),
  execute: async ({ query }) => {
    const { data, error } = await supabase.rpc("match_knowledge", { query, match_count: 5 });
    if (error || !data?.length) return { found: false, instruction: "Sem resposta na base. Diga que vai confirmar com a equipe e encaminhe." };
    return { found: true, results: data };
  },
});
`;

  files["VERCEL_V0_PROMPT.md"] = `Cole este prompt no v0 (Vercel). Para Lovable, Bolt ou Cursor, use o LOVABLE_PROMPT.md.

---

Quero um agente de atendimento para "${opts.business}" em Next.js (App Router), com o AI SDK da Vercel, que responde SOMENTE com base no conhecimento oficial da empresa.

1. Banco: no Supabase, rode \`supabase/migration.sql\` e depois \`supabase/seed.sql\` (estão neste pacote). Use as variáveis de ambiente SUPABASE_URL e SUPABASE_ANON_KEY.
2. Rota \`app/api/chat/route.ts\` com \`streamText\` do AI SDK:
   - system prompt = o conteúdo de \`agent/system_prompt.md\` (deste pacote);
   - uma ferramenta \`matchKnowledge\` igual à de \`integrations/vercel-ai-sdk.ts\`, que chama a função SQL \`match_knowledge(query, 5)\` no Supabase;
   - o modelo deve chamar \`matchKnowledge\` antes de responder qualquer dúvida sobre a empresa;
   - se a busca não trouxer nada, responder exatamente: "Vou confirmar essa informação com a equipe e já te retorno." e gravar a pergunta numa tabela \`handoffs\`.
3. Página de chat com \`useChat\`, simples e responsiva.
4. Página /admin listando a tabela \`handoffs\` (perguntas que o agente não soube responder), para a equipe responder e eu adicionar à base depois.
5. Pronto para deploy na Vercel: liste as variáveis de ambiente necessárias (Supabase e a chave do provedor de IA escolhido).

Não deixe o modelo responder de memória sobre preços, prazos, regras ou condições.
`;

  files["LOVABLE_PROMPT.md"] = `Cole este prompt no Lovable, Bolt ou Cursor. Para v0/Vercel, use o VERCEL_V0_PROMPT.md.

---

Quero um agente de atendimento para "${opts.business}" que responde SOMENTE com base no conhecimento oficial da empresa.

1. No Supabase do projeto, rode \`supabase/migration.sql\` e depois \`supabase/seed.sql\` (estão neste pacote).
2. Crie uma Edge Function \`chat\` que, a cada mensagem do cliente:
   a) chama a função SQL \`match_knowledge(query, 5)\` com a mensagem do cliente;
   b) envia ao modelo de IA o system prompt de \`agent/system_prompt.md\` + os resultados encontrados + a mensagem;
   c) se \`match_knowledge\` não retornar nada, responde exatamente: "Vou confirmar essa informação com a equipe e já te retorno." e grava a conversa numa tabela \`handoffs\` para um humano.
3. Crie uma tela de chat simples consumindo essa função.
4. Crie uma página /admin listando a tabela \`handoffs\` (perguntas que o agente não soube responder), para a equipe responder e eu adicionar à base depois.

Não deixe o modelo responder de memória sobre preços, prazos, regras ou condições.
`;

  // ---------- avaliação ----------
  const tests = [
    ...items.flatMap((i) => [i.question, ...i.variations.slice(0, 2)].map((q) => ({ question: q, expected: "answer", expected_answer: i.answer, faq_id: i.id }))),
    ...state.gaps.map((g) => ({ question: g.question, expected: "handoff", expected_answer: null, faq_id: null })),
  ];
  files["eval/test_questions.jsonl"] = tests.map((t) => JSON.stringify(t)).join("\n");

  // ---------- README ----------
  files["README.md"] = `# Pack de conhecimento — ${opts.business}

Gerado pelo **agent-brain-rag** em ${new Date().toLocaleDateString("pt-BR")}. Tudo processado localmente.

**Nota do agente: ${r.score}/100**
- ${items.length} respostas oficiais
- ${state.gaps.length} assuntos sem resposta (o agente vai encaminhar em vez de inventar)
- ${openConflicts.length} conflitos ainda abertos${openConflicts.length ? " — resolva antes de publicar" : ""}

## Como usar em 3 passos
1. Abra \`LOVABLE_PROMPT.md\` e cole no Lovable / Bolt / Cursor.
2. Rode os arquivos de \`supabase/\` no seu projeto.
3. Teste com as perguntas de \`eval/test_questions.jsonl\`.

## O que fizemos pelo seu agente (sem jargão)
| Técnica | Em português claro |
|---|---|
| **RAG (busca antes de responder)** | O agente consulta a base antes de falar. Em vez de "lembrar", ele lê a resposta oficial. |
| **Curadoria de conhecimento** | Tiramos de ${state.stats.messages} mensagens só o que é útil e reaproveitável. |
| **Variações de pergunta** | Guardamos os jeitos diferentes que seus clientes perguntam a mesma coisa, para a busca achar. |
| **Detecção de contradição** | Encontramos respostas diferentes para a mesma pergunta (ex: preço antigo vs novo). |
| **Guardrails** | Regras que proíbem o agente de inventar preço, prazo ou condição. |
| **Mapa de lacunas** | Lista do que ninguém sabe responder — o agente encaminha para humano em vez de chutar. |
| **Few-shot de tom** | Exemplos reais da sua equipe para o agente falar como vocês. |
| **Avaliação** | Um conjunto de perguntas reais para testar se o agente acerta. |
| **Privacidade (LGPD)** | CPF, telefone, e-mail, nomes e endereços foram removidos antes de tudo. |
`;

  return files;
}

export function writePack(state: State, opts: ExportOptions): { zipPath: string; fileCount: number } {
  const files = buildPack(state, opts);
  const folder = join(opts.outDir, "knowledge-pack");
  for (const [name, content] of Object.entries(files)) {
    const p = join(folder, name);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, content);
  }
  const zipPath = join(opts.outDir, "knowledge-pack.zip");
  const entries = Object.fromEntries(Object.entries(files).map(([n, c]) => [`knowledge-pack/${n}`, strToU8(c)]));
  writeFileSync(zipPath, zipSync(entries));
  return { zipPath, fileCount: Object.keys(files).length };
}
