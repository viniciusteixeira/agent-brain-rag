/**
 * Assistente do painel: enviar arquivos, responder as perguntas e processar, sem terminal.
 * Os arquivos originais ficam só em .agent-brain-rag/uploads (nesta máquina). O state guarda só o que foi anonimizado.
 */
import { createWriteStream, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import type { IncomingMessage } from "node:http";
import { WORKDIR, loadState, saveState, STATE_FILE } from "../store.js";
import { ingest } from "../pipeline/ingest.js";
import { segment } from "../pipeline/segment.js";
import { build } from "../pipeline/build.js";
import { scanSources, type ScanResult } from "../pipeline/scan.js";
import { checkOllama, pickProvider, pullModels, type AiOptions, type PullProgress } from "../llm/pick.js";
import { CLOUD, cloudProvider, getKey, listModels, setKey, type CloudKind } from "../llm/cloud.js";
import type { Provider } from "../llm/provider.js";
import { resolveEngine } from "../llm/engine.js";
import { compare, suggestedQuestions } from "../eval/compare.js";

export const UPLOADS = join(WORKDIR, "uploads");
export const ALLOWED = /\.(txt|json|eml|mbox|zip)$/i;

/** Caminho relativo seguro: sem "..", sem barra inicial, sem arquivos ocultos. */
export function safeName(name: string): string | null {
  const parts = name.replace(/\\/g, "/").split("/").filter((p) => p && p !== "." && p !== "..");
  if (!parts.length || parts.some((p) => p.startsWith(".") || p === "__MACOSX")) return null;
  return parts.join("/");
}

export async function saveUpload(req: IncomingMessage, rawName: string): Promise<string> {
  const name = safeName(rawName);
  if (!name || !ALLOWED.test(name)) throw new Error(`Arquivo não suportado: ${rawName}. Envie .zip, .txt, .mbox, .eml ou o export do Slack.`);
  const path = join(UPLOADS, name);
  mkdirSync(dirname(path), { recursive: true });
  await pipeline(req, createWriteStream(path));
  return name;
}

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

export function removeUpload(rawName: string): void {
  const name = safeName(rawName);
  if (name) rmSync(join(UPLOADS, name), { force: true, recursive: true });
}

/** Arquivos enviados + o que o agent-brain-rag reconheceu em cada um + sugestões para as perguntas. */
export function filesSummary(): { files: { name: string; size: number; channel: string | null }[]; scan: ScanResult | null } {
  const paths = walk(UPLOADS);
  if (!paths.length) return { files: [], scan: null };
  const scan = scanSources(UPLOADS);
  const files = paths.map((p) => {
    const name = relative(UPLOADS, p).split(sep).join("/");
    // dentro de um .zip, os arquivos aparecem como "x.zip/..."; a fonte do upload é a dos seus arquivos
    const hit = scan.files.find((f) => f.channel && (f.name === name || f.name.startsWith(name + "/")));
    return { name, size: statSync(p).size, channel: hit?.channel ?? null };
  });
  return { files, scan };
}

export interface Progress {
  phase: "idle" | "reading" | "extracting" | "done" | "error";
  done: number;
  total: number;
  provider?: string;
  note?: string;
  error?: string;
}
let progress: Progress = { phase: "idle", done: 0, total: 0 };
export const getProgress = () => progress;

export type Engine = "auto" | "local" | "rapido" | CloudKind;

export interface ProcessRequest {
  business?: string;
  agents?: string[];
  domain?: string;
  internalChannel?: string;
  /** Como analisar: IA local, modo rápido ou uma IA em nuvem com a chave da pessoa. Padrão: auto. */
  engine?: Engine;
  /** Modelo da IA em nuvem (lista vinda da própria API). */
  model?: string;
}

const isCloud = (e?: Engine): e is CloudKind => e === "claude" || e === "openai" || e === "gemini";

async function chooseProvider(req: ProcessRequest, ai: AiOptions): Promise<{ provider: Provider; note?: string }> {
  if (isCloud(req.engine)) return { provider: cloudProvider(req.engine, req.model || CLOUD[req.engine].defaultModel || "", ai.cloud) };
  if (req.engine === "rapido") return pickProvider("heuristic", ai);
  if (req.engine === "local") return pickProvider("ollama", ai, req.model);
  return pickProvider("auto", ai);
}

/** Roda ingest + segmentação + extração em segundo plano. O painel acompanha por getProgress(). */
export function startProcess(req: ProcessRequest, ai: AiOptions): void {
  if (progress.phase === "reading" || progress.phase === "extracting") throw new Error("Já estamos analisando. Aguarde terminar.");
  if (!walk(UPLOADS).length) throw new Error("Envie pelo menos um arquivo antes de analisar.");
  if (isCloud(req.engine)) {
    if (!getKey(req.engine)) throw new Error(`Falta a chave da ${CLOUD[req.engine].company}. Cole a chave e clique em Conectar.`);
    if (!req.model && !CLOUD[req.engine].defaultModel) throw new Error("Escolha o modelo.");
  }
  progress = { phase: "reading", done: 0, total: 0 };

  setImmediate(async () => {
    try {
      const opts = { agents: (req.agents ?? []).filter(Boolean), domain: req.domain || undefined, internalChannel: req.internalChannel || undefined };
      const state = ingest(UPLOADS, { ...opts, warn: () => {} });
      state.business = req.business?.trim() || "Minha Empresa";
      state.ingestOptions = opts;
      segment(state);
      const { provider, note } = await chooseProvider(req, ai);
      progress = { phase: "extracting", done: 0, total: state.sessions.length, provider: provider.name, note };
      await build(state, provider, (done, total) => {
        progress.done = done;
        progress.total = total;
      });
      saveState(state);
      progress = { ...progress, phase: "done" };
    } catch (err) {
      progress = { phase: "error", done: 0, total: 0, error: (err as Error).message };
    }
  });
}

let pull: PullProgress = { active: false, model: "", status: "", completed: 0, total: 0 };

/** IA local + quais nuvens têm chave (nunca devolve a chave). */
export async function aiStatus(ai: AiOptions) {
  const cloud = Object.fromEntries(
    (Object.keys(CLOUD) as CloudKind[]).map((k) => {
      const key = getKey(k);
      return [k, { ...CLOUD[k], configured: !!key, source: key?.source ?? null }];
    }),
  );
  return { ...(await checkOllama(ai)), pull, cloud };
}

const KINDS = Object.keys(CLOUD) as CloudKind[];
function kindOf(v: unknown): CloudKind {
  if (!KINDS.includes(v as CloudKind)) throw new Error("IA desconhecida. Use claude, openai ou gemini.");
  return v as CloudKind;
}

/** Valida a chave listando os modelos; só guarda (em memória) se a chave funcionar. */
export async function connectCloud(rawKind: unknown, key: unknown, ai: AiOptions) {
  const kind = kindOf(rawKind);
  const k = typeof key === "string" && key.trim() ? key.trim() : getKey(kind)?.key;
  if (!k) throw new Error(`Cole a chave da ${CLOUD[kind].company}.`);
  const list = await listModels(kind, k, ai.cloud);
  setKey(kind, k);
  return list;
}

/** Baixa o modelo de texto e o de embeddings que faltarem, em segundo plano. */
export async function startPull(ai: AiOptions): Promise<void> {
  if (pull.active) return;
  const st = await checkOllama(ai);
  if (!st.running) throw new Error("Abra o Ollama primeiro (baixe em ollama.com/download).");
  // baixa o recomendado para português (e o de embeddings), mesmo que já existam outros modelos
  const missing = [st.recommendedReady ? null : ai.model, st.embedReady ? null : ai.embed].filter(Boolean) as string[];
  if (!missing.length) return;
  pull = { active: true, model: missing[0], status: "começando", completed: 0, total: 0 };
  pullModels(missing, ai, (p) => (pull = p)).catch((err) => (pull = { ...pull, active: false, error: (err as Error).message }));
}

export async function runTest(body: { question?: string; prompt?: string; engine?: string; model?: string }, ai: AiOptions) {
  const question = String(body.question ?? "").trim();
  if (question.replace(/[^\p{L}]/gu, "").length < 3) throw new Error("Escreva a pergunta de um cliente.");
  const engine = await resolveEngine(body, ai);
  return compare(loadState(), question, engine, body.prompt);
}

export function testSuggestions() {
  const s = loadState();
  return { questions: suggestedQuestions(s), business: s.business };
}

/** Começar de novo: apaga os arquivos enviados e a análise (não mexe em packs já exportados). */
export function resetAll(): void {
  if (progress.phase === "reading" || progress.phase === "extracting") throw new Error("Espere a análise terminar para começar de novo.");
  rmSync(UPLOADS, { recursive: true, force: true });
  rmSync(STATE_FILE, { force: true });
  progress = { phase: "idle", done: 0, total: 0 };
}
