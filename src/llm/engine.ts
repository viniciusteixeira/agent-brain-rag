/**
 * Qual modelo usar para conversar (teste lado a lado): o pedido (nuvem com chave, ou um modelo do Ollama);
 * senão o Ollama local; senão a primeira nuvem com chave conectada.
 */
import { checkOllama, type AiOptions } from "./pick.js";
import { CLOUD, getKey, type CloudKind } from "./cloud.js";
import type { ChatEngine } from "./chat.js";

const isCloud = (e?: string): e is CloudKind => e === "claude" || e === "openai" || e === "gemini";

export async function resolveEngine(req: { engine?: string; model?: string }, ai: AiOptions): Promise<ChatEngine> {
  if (isCloud(req.engine)) {
    const kind = req.engine;
    if (!getKey(kind)) throw new Error(`Falta a chave da ${CLOUD[kind].company}. Conecte em Arquivos → Analisar.`);
    return { kind, model: req.model || CLOUD[kind].defaultModel || "", endpoints: ai.cloud };
  }
  const st = await checkOllama(ai);
  if (st.running && st.chosen) {
    const model = req.model && st.installed.includes(req.model) ? req.model : st.chosen;
    return { kind: "ollama", model, host: ai.host };
  }
  const kind = (Object.keys(CLOUD) as CloudKind[]).find((k) => getKey(k));
  if (kind && CLOUD[kind].defaultModel) return { kind, model: CLOUD[kind].defaultModel!, endpoints: ai.cloud };
  throw new Error("Para testar, o agent-brain-rag precisa de uma IA: abra o Ollama (grátis, local) ou conecte a chave do Claude, GPT ou Gemini em Arquivos → Analisar.");
}
