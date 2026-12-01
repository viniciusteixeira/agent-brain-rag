# agent-brain-rag

**English** · [Português](README.pt-BR.md)

[![CI](https://github.com/viniciusteixeira/agent-brain-rag/actions/workflows/ci.yml/badge.svg)](https://github.com/viniciusteixeira/agent-brain-rag/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/agent-brain-rag)](https://www.npmjs.com/package/agent-brain-rag)
[![license MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![runs on Node.js and Bun](https://img.shields.io/badge/runs%20on-Node.js%20%C2%B7%20Bun-black)](#bun)

[![agent-brain-rag: make your agent smarter with your company's data](docs/img/lp-en.png)](https://viniciusteixeira.github.io/agent-brain-rag/?lang=en)

**Your agent makes things up because it doesn't know your company.** agent-brain-rag turns your support history from WhatsApp, email and Slack into a reviewed knowledge base and a ready-to-use pack for your agent: a prompt for Lovable or v0, the knowledge base in Supabase and a search tool for the Vercel AI SDK. Free, open source and running on your own computer.

```bash
# Node.js (npm)
npx agent-brain-rag demo    # dashboard with a ready-made example: open the Test tab
npx agent-brain-rag         # start with your own conversations

# Bun
bunx agent-brain-rag demo
bunx agent-brain-rag
```

Works with **Node.js 20+** and **[Bun](https://bun.sh) 1.1+**. See [Bun](#bun) for running on the Bun runtime.

> **Built for Brazilian Portuguese.** It reads PT-BR WhatsApp exports, removes Brazilian personal data (CPF, CNPJ, CEP, under LGPD), searches with Postgres Portuguese full-text search, and the dashboard is in Portuguese. Email and Slack work in any language, but extraction and search are tuned for Portuguese.

## Real test

Same model, same prompt, 9 questions that customers of a scheduling app ask. Only the knowledge base changes:

![Real test score: 6 of 9 made up with the prompt only, 9 of 9 correct with the knowledge base](docs/img/teste-real-en.png)

- **Prompt only**: the model made up an iPhone app, prices, the refund window, an API, a Mercado Pago integration and invoice issuing.
- **With the knowledge base**: it answered what the team actually said and handed off to a human what nobody knew.
- Same score with llama3.2 (3B) and deepseek-r1 (14B), running locally, temperature 0. The test ran in Portuguese; full, unedited answers: [llama3.2](docs/teste-real-llama3.2-latest.md) and [deepseek-r1](docs/teste-real-deepseek-r1-14b.md).
- Fictional company and conversations (the [`examples/`](examples) folder). Try it yourself: `npx agent-brain-rag demo` and open the **Testar** (Test) tab.

## How it works

```mermaid
flowchart LR
  A[WhatsApp<br/>.txt / .zip] --> D
  B[Email<br/>.mbox / .eml] --> D
  C[Slack<br/>.zip export] --> D
  D[Source adapter] --> E[Anonymization<br/>tax IDs, phones, names...]
  E --> F[Support sessions]
  F --> G[Questions and answers]
  G --> H[Group similar ones<br/>contradictions and gaps]
  H --> I[Review in the dashboard]
  I --> J[knowledge-pack.zip]
```

1. **Reads** each source with its own adapter: WhatsApp exports (Android and iPhone), email with MIME parsing, threading and quote/signature cleanup, and the official Slack export.
2. **Anonymizes** CPF, CNPJ, phone numbers, emails, CEP, card numbers, Pix keys, addresses and names before any AI sees the text.
3. **Splits** support sessions (email thread, Slack thread, 8-hour gap on WhatsApp) and drops "hi", "thanks" and emojis.
4. **Extracts** question and answer pairs from each session: with a local model (Ollama), with Claude, GPT or Gemini using your own key, or in a quick mode with no AI.
5. **Groups** similar questions, even across sources, and flags where the team answered differently (7-day vs. 30-day refund) and what nobody answered.
6. You **review** in the dashboard, **test** side by side (the same model with and without the knowledge base) and **export**.

## What's in the pack

| File | What it's for |
|---|---|
| `knowledge/faq.jsonl` | The knowledge base: one official question and answer per line, with variations, sources and date |
| `knowledge/knowledge.md` | The same knowledge base as text, to read or paste into a prompt |
| `knowledge/gaps.json` | Questions nobody on the team could answer |
| `knowledge/conflicts_open.json` | Contradictions not resolved yet |
| `agent/system_prompt.md` | Agent rules: check the knowledge base, never make things up, hand off what it doesn't know |
| `agent/tone_examples.json` | Real answers from the team, so the agent matches their tone |
| `supabase/migration.sql` + `seed.sql` | Table, `match_knowledge()` search function and the data |
| `integrations/vercel-ai-sdk.ts` | Search tool ready for the Vercel AI SDK |
| `LOVABLE_PROMPT.md` / `VERCEL_V0_PROMPT.md` | Prompts to paste into Lovable (or Bolt, Cursor) and v0 |
| `eval/test_questions.jsonl` | Questions to test the agent before going live |

## How the agent finds the answer

When a customer asks something, the agent calls `match_knowledge(question)` in Supabase. The function runs **Postgres full-text search in Portuguese** (`to_tsvector('portuguese', ...)`, with stemming: "cancelar" ≈ "cancela") over question, variations and answer, and returns the 5 most relevant items. The model answers only from them. If nothing comes back, it says "let me check with the team" and logs the question for a human.

No embedding costs and no `pgvector` dependency.

**Known limitation:** search matches words, not meaning. In a test with 20 questions rephrased with different words ("aplicativo pra celular da Apple" instead of "app para iPhone"), it found 6. In the other cases search comes back empty: the agent hands off instead of making things up, but misses an answer the knowledge base had. Hybrid search (full-text + `pgvector`) is on the roadmap. For small knowledge bases, pasting the whole `knowledge.md` into the prompt also works.

## Privacy

- Everything runs on your computer. The dashboard only answers `localhost` and rejects requests from other websites.
- Personal data is removed before any AI. With Claude, GPT or Gemini, only already-anonymized text is sent to the cloud, and the API key is kept in memory only.
- Original files stay in `.agent-brain-rag/` in the folder where you ran the command.

## Bun

agent-brain-rag runs on Bun with no extra setup, and CI tests every commit on Bun as well as Node.js 20 and 22.

```bash
bunx agent-brain-rag demo          # uses Node.js if installed (the command's shebang)
bunx --bun agent-brain-rag demo    # forces the Bun runtime
bun add -g agent-brain-rag         # global install: then run `agent-brain-rag` or `agentbrain`
```

For development, Bun runs the TypeScript sources directly:

```bash
bun install
bun src/cli.ts demo --force        # dashboard with the example
bun run test                       # vitest
bun run typecheck
```

## From the terminal

```bash
npx agent-brain-rag ingest ./exports --business "My Shop" \
  [--agent "Support agent name"] [--domain myshop.com] [--internal-channel team]
npx agent-brain-rag build              # Ollama if it's running; otherwise quick mode
npx agent-brain-rag build --provider claude      # or openai / gemini (ANTHROPIC_API_KEY etc.)
npx agent-brain-rag testar "Vocês têm API?"      # same question, with and without the knowledge base
npx agent-brain-rag review             # dashboard at http://localhost:4321
npx agent-brain-rag export             # knowledge-pack.zip
```

## Development

```bash
git clone https://github.com/viniciusteixeira/agent-brain-rag.git
cd agent-brain-rag && npm install      # or: bun install (see Bun above)
npm run demo           # dashboard with the example
npm test               # vitest
npm run typecheck
npm run docs:teste -- --model llama3.2   # real test on the examples (Ollama or an API key)
npm run docs:imagens   # regenerates the images in docs/ (needs Chrome installed)
```

| Folder | What's inside |
|---|---|
| `src/sources/` | One adapter per source (`detect` + `parse`), registered in `index.ts` |
| `src/parsers/` | WhatsApp, email (MIME, threads, cleanup) and Slack |
| `src/redact/` | Anonymization (LGPD) |
| `src/pipeline/` | Ingest, segmentation, extraction, grouping, contradictions and gaps |
| `src/llm/` | Ollama, quick mode, Claude (official SDK), GPT and Gemini |
| `src/eval/` | Side-by-side test (knowledge base search + fair comparison) |
| `src/export/` | Pack generation |
| `src/server/` + `web/` | Local dashboard and landing page |
| `test/` | 93 tests, including the full flow on the examples and the dashboard protection |

## Roadmap

- Hybrid search (full-text + `pgvector`) and the whole knowledge base in the prompt for small bases
- Validate the SQL on a real Supabase project and the prompts on Lovable and v0
- PDFs and official documents as a higher-priority source
- `eval` command against the deployed agent
- n8n exporter
- English-language support (extraction, search and dashboard)

## License

MIT. Lovable, Vercel, Supabase and the other trademarks mentioned belong to their owners; this project is not affiliated with them.
