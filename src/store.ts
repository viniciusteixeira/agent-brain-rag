import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { State } from "./types.js";

/** Pasta de dados. Quem já usava o nome antigo (.kpack) continua com a análise que tinha. */
const LEGACY_WORKDIR = ".kpack";
export const WORKDIR = existsSync(LEGACY_WORKDIR) && !existsSync(".agent-brain-rag") ? LEGACY_WORKDIR : ".agent-brain-rag";
export const STATE_FILE = join(WORKDIR, "state.json");

export const hasState = () => existsSync(STATE_FILE);

export function emptyState(): State {
  return {
    version: 1,
    createdAt: new Date().toISOString(),
    business: "Minha Empresa",
    agentNames: [],
    provider: "",
    stats: { files: 0, conversations: 0, messages: 0, sessions: 0, socialDropped: 0, redactions: {} },
    conversations: [],
    sessions: [],
    items: [],
    conflicts: [],
    gaps: [],
    toneExamples: [],
  };
}

export function loadState(): State {
  if (!existsSync(STATE_FILE)) {
    throw new Error("Nenhum projeto encontrado. Rode primeiro: agent-brain-rag ingest <pasta-com-exports>");
  }
  return JSON.parse(readFileSync(STATE_FILE, "utf8")) as State;
}

export function saveState(state: State): void {
  mkdirSync(WORKDIR, { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}
