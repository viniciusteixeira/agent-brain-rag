#!/usr/bin/env node
import { exec } from "node:child_process";
import { ingest } from "./pipeline/ingest.js";
import { segment } from "./pipeline/segment.js";
import { build } from "./pipeline/build.js";
import { DEFAULT_AI, pickProvider } from "./llm/pick.js";
import { CLOUD, cloudProvider, type CloudKind } from "./llm/cloud.js";
import { compare, suggestedQuestions } from "./eval/compare.js";
import { resolveEngine } from "./llm/engine.js";
import { hasState, loadState, saveState } from "./store.js";
import { fileURLToPath } from "node:url";
import { heuristicProvider } from "./llm/provider.js";
import { readiness } from "./score.js";
import { writePack } from "./export/pack.js";
import { startServer } from "./server/server.js";

const argv = process.argv.slice(2);
// "agent-brain-rag --port 4322" abre o painel: só é comando se não começar com "--" (exceto --help)
const cmd = argv[0] === "--help" || !argv[0]?.startsWith("--") ? argv[0] : undefined;
const rest = cmd === undefined ? argv : argv.slice(1);

function flag(name: string, fallback?: string): string | undefined {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : fallback;
}
const has = (name: string) => rest.includes(`--${name}`);
const ai = () => ({ host: flag("host", DEFAULT_AI.host)!, model: flag("model", DEFAULT_AI.model)!, embed: flag("embed", DEFAULT_AI.embed)! });
const positional = rest.filter((a, i) => !a.startsWith("--") && !rest[i - 1]?.startsWith("--"));

function openBrowser(url: string) {
  const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "start \"\"" : "xdg-open";
  exec(`${opener} "${url}"`);
}

const HELP = `
agent-brain-rag — seu agente ainda erra muito? Deixe ele mais inteligente sem pagar nada.

  agent-brain-rag
        Abre o painel no navegador. Tudo pelo painel: enviar os arquivos, responder
        2 ou 3 perguntas, revisar e exportar. Os comandos abaixo são para quem prefere o terminal.

  agent-brain-rag demo
        Abre o painel com um exemplo pronto (empresa fictícia) para ver a aba Testar em 2 minutos.

  agent-brain-rag ingest <pasta|arquivo.zip> [--business "Minha Loja"] [--agent "Nome do atendente,Outro"]
               [--domain empresa.com.br] [--internal-channel canal-da-equipe]
        Lê exports de WhatsApp (.txt/.zip), e-mail (.mbox/.eml) e Slack (export .zip ou pasta)
        e anonimiza CPF, telefone, e-mail, nomes e endereços.
          --domain            no e-mail, quem escreve deste domínio é atendente (sem a flag, é inferido)
          --internal-channel  no Slack, os membros deste canal são atendentes

  agent-brain-rag build [--provider auto|ollama|heuristic|claude|openai|gemini] [--model qwen2.5:7b] [--embed bge-m3] [--host http://localhost:11434]
        Separa atendimentos, extrai perguntas e respostas, junta repetidas,
        detecta contradições e lacunas.

  agent-brain-rag review [--port 4321]
        Abre o painel no navegador para revisar e aprovar.

  agent-brain-rag testar ["pergunta do cliente"] [--model X] [--provider claude|openai|gemini] [--prompt "seu prompt atual"]
        Faz a mesma pergunta ao mesmo modelo, só com o seu prompt e com a base do agent-brain-rag, e mostra lado a lado.

  agent-brain-rag export [--all] [--out .]
        Gera knowledge-pack.zip (Lovable, Supabase, Vercel AI SDK).
`;

async function main() {
  switch (cmd) {
    case "ingest": {
      const input = positional[0];
      if (!input) throw new Error("Informe a pasta ou o .zip do export. Ex: agent-brain-rag ingest ./exports");
      const agents = (flag("agent") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
      const state = ingest(input, { agents, domain: flag("domain"), internalChannel: flag("internal-channel") });
      state.business = flag("business", "Minha Empresa")!;
      segment(state);
      saveState(state);
      const red = Object.entries(state.stats.redactions).map(([k, v]) => `${v} ${k}`).join(", ") || "nada";
      console.log(`✓ ${state.stats.files} arquivo(s), ${state.stats.messages} mensagens, ${state.stats.sessions} atendimentos`);
      const LABEL: Record<string, string> = { whatsapp: "WhatsApp", email: "E-mail", slack: "Slack", doc: "Documentos" };
      for (const [ch, b] of Object.entries(state.stats.bySource ?? {})) {
        console.log(`    ${LABEL[ch] ?? ch}: ${b.files} arquivo(s), ${b.conversations} conversa(s), ${b.messages} mensagens`);
      }
      console.log(`✓ Atendente identificado: ${state.agentNames.join(", ")}  (corrija com --agent se estiver errado)`);
      console.log(`✓ Anonimizado: ${red}`);
      console.log(`✓ ${state.stats.socialDropped} mensagens sociais descartadas`);
      console.log(`\nPróximo passo: agent-brain-rag build`);
      break;
    }
    case "build": {
      const state = loadState();
      const choice = flag("provider", "auto")!;
      const cloud = ["claude", "openai", "gemini"].includes(choice) ? (choice as CloudKind) : null;
      const { provider, note } = cloud
        ? { provider: cloudProvider(cloud, flag("model", CLOUD[cloud].defaultModel)!), note: undefined }
        : await pickProvider(choice as "auto" | "ollama" | "heuristic", ai());
      if (cloud && !flag("model") && !CLOUD[cloud].defaultModel) throw new Error(`Informe o modelo com --model (veja os disponíveis no painel)`);
      if (cloud) console.log(`! Usando ${CLOUD[cloud].label} (${CLOUD[cloud].company}): os atendimentos JÁ ANONIMIZADOS são enviados para a nuvem e cobrados na sua conta.`);
      if (note) console.log(`! ${note} Para respostas melhores: instale o Ollama (ollama.com) e rode o build de novo.`);

      console.log(`Processando ${state.sessions.length} atendimentos com ${provider.name}...`);
      await build(state, provider, (d, t) => process.stdout.write(`\r  ${d}/${t} atendimentos`));
      saveState(state);
      const r = readiness(state);
      console.log(`\n\n✓ ${state.items.length} respostas oficiais`);
      console.log(`✓ ${state.conflicts.length} contradições encontradas`);
      console.log(`✓ ${state.gaps.length} lacunas (perguntas sem resposta)`);
      console.log(`\nNota do agente: ${r.score}/100\n\nPróximo passo: agent-brain-rag review`);
      break;
    }
    case "demo": {
      // exemplo pronto (o "Encaixe", que vem no pacote) para ver o painel e a aba Testar em 2 minutos
      if (hasState() && !has("force")) {
        throw new Error("Já existe uma análise nesta pasta. Rode o demo numa pasta vazia (ou use --force para substituir).");
      }
      const examples = fileURLToPath(new URL("../examples/", import.meta.url));
      const state = ingest(examples, { agents: ["Encaixe Suporte"], domain: "encaixeapp.com.br", internalChannel: "suporte-interno", warn: () => {} });
      state.business = "Encaixe";
      segment(state);
      await build(state, heuristicProvider(), () => {});
      saveState(state);
      console.log(`✓ Exemplo carregado: ${state.items.length} respostas, ${state.conflicts.length} contradição, ${state.gaps.length} lacunas (empresa e conversas fictícias)`);
      const { url } = await startServer(Number(flag("port", "4321")), ai());
      console.log(`Painel em ${url}/app  (veja a aba Testar · Ctrl+C para sair)`);
      if (!has("no-open")) openBrowser(`${url}/app#test`);
      break;
    }
    case undefined:
    case "app":
    case "review": {
      // abre sempre a apresentação (LP); o botão "Começar grátis" leva ao assistente
      const { url } = await startServer(Number(flag("port", "4321")), ai());
      console.log(`agent-brain-rag aberto em ${url}  (painel: ${url}/app · Ctrl+C para sair)`);
      if (!has("no-open")) openBrowser(url);
      break;
    }
    case "testar": {
      // a mesma pergunta para o mesmo modelo, com e sem a base do agent-brain-rag
      const state = loadState();
      const engine = await resolveEngine({ engine: flag("provider"), model: flag("model") }, ai());
      const questions = positional.length ? [positional.join(" ")] : suggestedQuestions(state);
      console.log(`Testando com ${engine.kind === "ollama" ? "IA local" : engine.kind}: ${engine.model}\n`);
      for (const q of questions) {
        const r = await compare(state, q, engine, flag("prompt"));
        console.log(`Cliente: ${q}`);
        console.log(`  Só com o prompt:  ${r.naive.answer.replace(/\s+/g, " ")}`);
        console.log(`  Com a base:       ${r.withBase.answer.replace(/\s+/g, " ")}`);
        console.log(`  (base usada: ${r.withBase.used.map((u) => u.question).join(" | ") || "nada"}${r.withBase.gaps.length ? " · lacuna: encaminhar" : ""})\n`);
      }
      break;
    }
    case "export": {
      const state = loadState();
      const out = writePack(state, { business: state.business, includePending: has("all"), outDir: flag("out", ".")! });
      console.log(`✓ ${out.fileCount} arquivos → ${out.zipPath}`);
      break;
    }
    default:
      console.log(HELP);
      if (cmd !== "help" && cmd !== "--help") process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`✗ ${err.message}`);
  process.exit(1);
});
