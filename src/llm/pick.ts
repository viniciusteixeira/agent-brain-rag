import { heuristicProvider, ollamaProvider, type Provider } from "./provider.js";
import type { CloudEndpoints } from "./cloud.js";

export interface AiOptions {
  host: string;
  model: string;
  embed: string;
  /** Só para testes: endereços falsos das APIs de nuvem. */
  cloud?: CloudEndpoints;
}

export const DEFAULT_AI: AiOptions = { host: "http://localhost:11434", model: "qwen2.5:7b", embed: "bge-m3" };

export interface AiStatus {
  running: boolean;
  /** Modelo recomendado (padrão do agent-brain-rag) e se ele está instalado. */
  model: string;
  embed: string;
  recommendedReady: boolean;
  embedReady: boolean;
  /** Modelos de conversa instalados no Ollama (sem os de embeddings), do melhor para o pior. */
  installed: string[];
  /** O que o agent-brain-rag vai usar: o recomendado se existir; senão, o melhor instalado. */
  chosen: string | null;
  /** Há algum modelo de conversa para usar (não precisa ser o recomendado). */
  modelReady: boolean;
}

/** "bge-m3" bate com "bge-m3:latest"; "qwen2.5:7b" só com ele mesmo. */
export function hasModel(installed: string[], wanted: string): boolean {
  const full = wanted.includes(":") ? wanted : `${wanted}:latest`;
  return installed.some((n) => n === wanted || n === full);
}

/** Famílias de modelo em ordem de preferência para extrair perguntas e respostas em português. */
const RANK = [/^qwen3/, /^qwen2\.5/, /^qwen/, /^gemma3/, /^llama3\.[13]/, /^mistral/, /^gemma/, /^deepseek-r1/, /^phi/, /^llama/];
const EMBED = /(embed|bge|minilm|e5-|nomic|mxbai|snowflake-arctic-embed)/i;

/** Ordena os modelos de conversa: família preferida primeiro; dentro da família, o maior. */
export function rankModels(models: { name: string; size?: number }[]): string[] {
  const rank = (n: string) => {
    const i = RANK.findIndex((re) => re.test(n));
    return i === -1 ? RANK.length : i;
  };
  return models
    .filter((m) => !EMBED.test(m.name))
    .sort((a, b) => rank(a.name) - rank(b.name) || (b.size ?? 0) - (a.size ?? 0))
    .map((m) => m.name);
}

export async function checkOllama(ai: AiOptions = DEFAULT_AI): Promise<AiStatus> {
  const base: AiStatus = { running: false, model: ai.model, embed: ai.embed, recommendedReady: false, embedReady: false, installed: [], chosen: null, modelReady: false };
  try {
    const res = await fetch(`${ai.host}/api/tags`, { signal: AbortSignal.timeout(2000) });
    if (!res.ok) return base;
    const models = ((await res.json()) as { models?: { name: string; size?: number }[] }).models ?? [];
    const names = models.map((m) => m.name);
    const installed = rankModels(models);
    const recommendedReady = hasModel(names, ai.model);
    const chosen = recommendedReady ? (names.find((n) => n === ai.model || n === `${ai.model}:latest`) ?? ai.model) : (installed[0] ?? null);
    return { ...base, running: true, recommendedReady, embedReady: hasModel(names, ai.embed), installed, chosen, modelReady: !!chosen };
  } catch {
    return base;
  }
}

/**
 * Escolhe a IA. "auto" (padrão): Ollama se estiver aberto e com QUALQUER modelo de conversa instalado
 * (o recomendado, se existir; senão o melhor que a pessoa já tem). Sem Ollama ou sem modelo: modo rápido,
 * com aviso em vez de erro. "ollama" explícito dá erro se faltar. `model` força um modelo instalado.
 */
export async function pickProvider(
  choice: "auto" | "ollama" | "heuristic" = "auto",
  ai: AiOptions = DEFAULT_AI,
  model?: string,
): Promise<{ provider: Provider; note?: string }> {
  if (choice === "heuristic") return { provider: heuristicProvider() };
  const st = await checkOllama(ai);
  const use = model && st.installed.includes(model) ? model : st.chosen;
  // sem o modelo de embeddings, o Ollama devolve erro no /api/embed e o agrupamento cai para palavras (Jaccard)
  if (st.running && use) return { provider: ollamaProvider({ model: use, embedModel: ai.embed, host: ai.host }) };

  const why = !st.running
    ? "A IA local (Ollama) não está aberta neste computador."
    : "A IA local está aberta, mas não tem nenhum modelo de conversa instalado.";
  if (choice === "ollama") throw new Error(`${why} Instale em https://ollama.com ou use --provider heuristic`);
  return { provider: heuristicProvider(), note: `${why} Usamos o modo rápido, sem IA.` };
}

export interface PullProgress {
  active: boolean;
  model: string;
  status: string;
  completed: number;
  total: number;
  error?: string;
}

/** Baixa os modelos que faltam pela API do Ollama (POST /api/pull), sem terminal. */
export async function pullModels(models: string[], ai: AiOptions, onProgress: (p: PullProgress) => void): Promise<void> {
  for (const model of models) {
    onProgress({ active: true, model, status: "começando", completed: 0, total: 0 });
    const res = await fetch(`${ai.host}/api/pull`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model, stream: true }),
    });
    if (!res.ok || !res.body) throw new Error(`Ollama respondeu ${res.status} ao baixar ${model}`);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    const take = (line: string) => {
      if (!line.trim()) return;
      const ev = JSON.parse(line) as { status?: string; completed?: number; total?: number; error?: string };
      if (ev.error) throw new Error(ev.error);
      onProgress({ active: true, model, status: ev.status ?? "", completed: ev.completed ?? 0, total: ev.total ?? 0 });
    };
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop()!;
      lines.forEach(take);
    }
    take(buf + dec.decode());
  }
  onProgress({ active: false, model: "", status: "pronto", completed: 0, total: 0 });
}
