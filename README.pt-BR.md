# agent-brain-rag

[English](README.md) · **Português**

[![CI](https://github.com/viniciusteixeira/agent-brain-rag/actions/workflows/ci.yml/badge.svg)](https://github.com/viniciusteixeira/agent-brain-rag/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/agent-brain-rag)](https://www.npmjs.com/package/agent-brain-rag)
[![licença MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-blue)](LICENSE)
[![roda em Node.js e Bun](https://img.shields.io/badge/roda%20em-Node.js%20%C2%B7%20Bun-black)](#bun)

[![agent-brain-rag: deixe seu agente mais inteligente com os dados da sua empresa](docs/img/lp.png)](https://viniciusteixeira.github.io/agent-brain-rag/)

**Seu agente inventa porque não conhece sua empresa.** O agent-brain-rag transforma o histórico de WhatsApp, e-mail e Slack do suporte numa base de conhecimento revisada e num pack pronto para o agente: prompt para o Lovable ou o v0, base no Supabase e busca pronta para o Vercel AI SDK. Grátis, open source e rodando no seu computador.

```bash
# Node.js (npm)
npx agent-brain-rag demo    # painel com um exemplo pronto: veja a aba Testar
npx agent-brain-rag         # comece com as suas conversas

# Bun
bunx agent-brain-rag demo
bunx agent-brain-rag
```

Funciona com **Node.js 20+** e com o **[Bun](https://bun.sh) 1.1+**. Veja a seção [Bun](#bun) para rodar no runtime do Bun.

## Teste real

Mesmo modelo, mesmo prompt, 9 perguntas que clientes de um app de agenda fazem. Só muda a base:

![Placar do teste real: 6 de 9 inventadas só com o prompt, 9 de 9 certas com a base](docs/img/teste-real.png)

- **Só com o prompt**, o modelo inventou app para iPhone, preço, prazo de reembolso, API, integração com Mercado Pago e emissão de nota fiscal.
- **Com a base**, respondeu o que a equipe disse e encaminhou para humano o que ninguém sabia.
- Mesmo placar com o llama3.2 (3B) e o deepseek-r1 (14B), rodando local, temperatura 0. Respostas completas e sem edição: [llama3.2](docs/teste-real-llama3.2-latest.md) e [deepseek-r1](docs/teste-real-deepseek-r1-14b.md).
- Empresa e conversas fictícias (pasta [`examples/`](examples)). Rode você mesmo: `npx agent-brain-rag demo` e abra a aba **Testar**.

## Como funciona

```mermaid
flowchart LR
  A[WhatsApp<br/>.txt / .zip] --> D
  B[E-mail<br/>.mbox / .eml] --> D
  C[Slack<br/>export .zip] --> D
  D[Adaptador por fonte] --> E[Anonimização<br/>CPF, telefone, nomes...]
  E --> F[Atendimentos]
  F --> G[Perguntas e respostas]
  G --> H[Agrupa parecidas<br/>contradições e lacunas]
  H --> I[Revisão no painel]
  I --> J[knowledge-pack.zip]
```

1. **Lê** cada fonte com um adaptador próprio: export do WhatsApp (Android e iPhone), e-mail com MIME, threads e limpeza de citação e assinatura, e o export oficial do Slack.
2. **Anonimiza** CPF, CNPJ, telefone, e-mail, CEP, cartão, chave pix, endereço e nomes antes de qualquer IA.
3. **Separa** os atendimentos (thread de e-mail, thread do Slack, pausa de 8 h no WhatsApp) e tira "oi", "obrigado" e emojis.
4. **Extrai** pergunta e resposta de cada atendimento: com IA local (Ollama), com Claude, GPT ou Gemini usando a sua chave, ou num modo rápido sem IA.
5. **Junta** perguntas parecidas, mesmo vindas de fontes diferentes, e aponta onde a equipe respondeu diferente (reembolso em 7 × 30 dias) e o que ninguém respondeu.
6. Você **revisa** no painel, **testa** lado a lado (o mesmo modelo com e sem a base) e **exporta**.

## O que vai no pack

| Arquivo | Para que serve |
|---|---|
| `knowledge/faq.jsonl` | A base: uma pergunta e resposta oficial por linha, com variações, fontes e data |
| `knowledge/knowledge.md` | A mesma base em texto, para ler ou colar inteira num prompt |
| `knowledge/gaps.json` | Perguntas que ninguém da equipe soube responder |
| `knowledge/conflicts_open.json` | Contradições ainda não resolvidas |
| `agent/system_prompt.md` | Regras do agente: consultar a base, nunca inventar, encaminhar o que não sabe |
| `agent/tone_examples.json` | Respostas reais da equipe, para o agente imitar o tom |
| `supabase/migration.sql` + `seed.sql` | Tabela, busca `match_knowledge()` e os dados |
| `integrations/vercel-ai-sdk.ts` | Ferramenta de busca pronta para o Vercel AI SDK |
| `LOVABLE_PROMPT.md` / `VERCEL_V0_PROMPT.md` | Prompt para colar no Lovable (ou Bolt, Cursor) e no v0 |
| `eval/test_questions.jsonl` | Perguntas para testar o agente antes de ir ao ar |

## Como o agente acha a resposta

Quando o cliente pergunta, o agente chama `match_knowledge(pergunta)` no Supabase. A função faz **busca de texto em português do próprio Postgres** (`to_tsvector('portuguese', ...)`, com radicais: "cancelar" ≈ "cancela") sobre pergunta, variações e resposta, e devolve os 5 itens mais relevantes. O modelo responde só com eles. Se não houver nada, responde "vou confirmar com a equipe" e registra a pergunta para um humano.

Não há custo de embeddings nem dependência de `pgvector`.

**Limite conhecido:** a busca é por palavras, não por significado. Numa medição com 20 perguntas reescritas com outras palavras ("aplicativo pra celular da Apple" em vez de "app para iPhone"), ela achou 6. Nos outros casos a busca volta vazia: o agente encaminha em vez de inventar, mas deixa de responder algo que a base sabia. Busca híbrida (palavras + `pgvector`) está no roadmap. Para bases pequenas, colar o `knowledge.md` inteiro no prompt também resolve.

## Privacidade

- Tudo roda no seu computador. O painel só atende `localhost` e recusa pedidos de outros sites.
- Dados pessoais saem antes de qualquer IA. Com Claude, GPT ou Gemini, só vai para a nuvem o texto já anonimizado, e a chave fica só na memória.
- Os arquivos originais ficam em `.agent-brain-rag/` na pasta onde você rodou o comando.

## Bun

O agent-brain-rag roda no Bun sem nenhuma configuração extra, e o CI testa cada commit no Bun, além do Node.js 20 e 22.

```bash
bunx agent-brain-rag demo          # usa o Node.js se estiver instalado (o shebang do comando)
bunx --bun agent-brain-rag demo    # força o runtime do Bun
bun add -g agent-brain-rag         # instalação global: depois rode `agent-brain-rag` ou `agentbrain`
```

Para desenvolver, o Bun roda o TypeScript direto do código:

```bash
bun install
bun src/cli.ts demo --force        # painel com o exemplo
bun run test                       # vitest
bun run typecheck
```

## Pelo terminal

```bash
npx agent-brain-rag ingest ./exports --business "Minha Loja" \
  [--agent "Nome do atendente"] [--domain minhaloja.com.br] [--internal-channel equipe]
npx agent-brain-rag build              # Ollama se estiver aberto; senão, modo rápido
npx agent-brain-rag build --provider claude      # ou openai / gemini (ANTHROPIC_API_KEY etc.)
npx agent-brain-rag testar "Vocês têm API?"      # mesma pergunta, com e sem a base
npx agent-brain-rag review             # painel em http://localhost:4321
npx agent-brain-rag export             # knowledge-pack.zip
```

## Desenvolvimento

```bash
git clone https://github.com/viniciusteixeira/agent-brain-rag.git
cd agent-brain-rag && npm install      # ou: bun install (veja a seção Bun)
npm run demo           # painel com o exemplo
npm test               # vitest
npm run typecheck
npm run docs:teste -- --model llama3.2   # teste real nos exemplos (Ollama ou chave)
npm run docs:imagens   # regenera as imagens de docs/ (Chrome instalado)
```

| Pasta | O que tem |
|---|---|
| `src/sources/` | Um adaptador por fonte (`detect` + `parse`), registrados em `index.ts` |
| `src/parsers/` | WhatsApp, e-mail (MIME, threads, limpeza) e Slack |
| `src/redact/` | Anonimização (LGPD) |
| `src/pipeline/` | Ingest, segmentação, extração, agrupamento, contradições e lacunas |
| `src/llm/` | Ollama, modo rápido, Claude (SDK oficial), GPT e Gemini |
| `src/eval/` | Teste lado a lado (busca na base + comparação justa) |
| `src/export/` | Geração do pack |
| `src/server/` + `web/` | Painel local e página de apresentação |
| `test/` | 93 testes, incluindo o fluxo completo nos exemplos e a proteção do painel |

## Roadmap

- Busca híbrida (palavras + `pgvector`) e base inteira no prompt para bases pequenas
- Validar o SQL num Supabase real e os prompts no Lovable e no v0
- PDF e documentos oficiais como fonte com prioridade
- Comando `eval` contra o agente publicado
- Exportador para n8n

## Licença

MIT. Lovable, Vercel, Supabase e as demais marcas citadas pertencem aos seus donos; este projeto não é afiliado a elas.
