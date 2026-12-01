/**
 * IAs em nuvem (opcional): Claude, GPT e Gemini, com a chave da própria pessoa.
 *
 * O que sai do computador: só a transcrição de cada atendimento JÁ ANONIMIZADA ([NOME], [CPF], [TELEFONE]...),
 * a mesma que iria para o Ollama. Os arquivos originais e o state nunca são enviados.
 * As chaves ficam só na memória do processo (ou nas variáveis de ambiente); nunca vão para disco.
 */
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { CATEGORIES, EXTRACT_PROMPT, parseItems, transcript, type Provider } from "./provider.js";

export type CloudKind = "claude" | "openai" | "gemini";

export const CLOUD: Record<CloudKind, { label: string; company: string; env: string[]; keyUrl: string; defaultModel?: string }> = {
  claude: { label: "Claude", company: "Anthropic", env: ["ANTHROPIC_API_KEY"], keyUrl: "https://console.anthropic.com/settings/keys", defaultModel: "claude-opus-5-5" },
  openai: { label: "GPT", company: "OpenAI", env: ["OPENAI_API_KEY"], keyUrl: "https://platform.openai.com/api-keys" },
  gemini: { label: "Gemini", company: "Google", env: ["GEMINI_API_KEY", "GOOGLE_API_KEY"], keyUrl: "https://aistudio.google.com/apikey" },
};

/** Endereços das APIs (os testes apontam para um servidor falso). */
export interface CloudEndpoints {
  claude?: string;
  openai?: string;
  gemini?: string;
}
export const OPENAI_URL = "https://api.openai.com/v1";
export const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta";

// ---------------------------------------------------------------- chaves (só em memória)

const keys = new Map<CloudKind, string>();

export function setKey(kind: CloudKind, key: string): void {
  keys.set(kind, key.trim());
}

export function getKey(kind: CloudKind): { key: string; source: "painel" | "ambiente" } | null {
  const k = keys.get(kind);
  if (k) return { key: k, source: "painel" };
  for (const name of CLOUD[kind].env) if (process.env[name]) return { key: process.env[name]!, source: "ambiente" };
  return null;
}

// ---------------------------------------------------------------- extração

const ItemsSchema = z.object({
  items: z.array(
    z.object({
      question: z.string(),
      answer: z.string().nullable(),
      category: z.enum(CATEGORIES as [string, ...string[]]),
      confidence: z.number(),
    }),
  ),
});

/** Erros da nuvem em português, sem repetir a chave. */
export function friendly(kind: CloudKind, status: number, detail = ""): Error {
  const who = CLOUD[kind].company;
  if (status === 401 || status === 403) return new Error(`A chave da ${who} foi recusada. Confira se copiou a chave inteira.`);
  if (status === 429) return new Error(`A ${who} pediu para ir mais devagar (limite de uso ou créditos). Tente de novo em alguns minutos.`);
  if (status === 404) return new Error(`A ${who} não encontrou esse modelo. Escolha outro na lista.`);
  return new Error(`A ${who} respondeu ${status}${detail ? `: ${detail.slice(0, 200)}` : ""}`);
}

/** fetch com 3 tentativas para limite de uso (429) e instabilidade (5xx). */
export async function call(kind: CloudKind, url: string, init: RequestInit): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { signal: AbortSignal.timeout(180_000), ...init });
    if (res.ok) return res.json();
    const retry = res.status === 429 || res.status >= 500;
    if (!retry || attempt === 2) throw friendly(kind, res.status, await res.text().catch(() => ""));
    await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt));
  }
}

function claudeProvider(key: string, model: string, baseURL?: string): Provider {
  const client = new Anthropic({ apiKey: key, ...(baseURL ? { baseURL } : {}) });
  // Server-side fallback para recusas: disponível nos modelos Opus 5.x, Sonnet 5.5 e Fable.
  const withFallback = /^claude-(opus-5|sonnet-5-5|fable)/.test(model);
  return {
    name: `claude:${model}`,
    async extract(session) {
      try {
        const res = await client.beta.messages.parse({
          model,
          max_tokens: 16000,
          system: EXTRACT_PROMPT,
          messages: [{ role: "user", content: transcript(session) }],
          output_config: { format: betaZodOutputFormat(ItemsSchema) },
          ...(withFallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
        });
        if (res.stop_reason === "refusal") throw new Error("o Claude recusou este atendimento");
        if (!res.parsed_output) return [];
        return parseItems(JSON.stringify(res.parsed_output), session);
      } catch (err) {
        if (err instanceof Anthropic.APIError && typeof err.status === "number") throw friendly("claude", err.status, err.message);
        throw err;
      }
    },
    async embed() {
      return null; // sem embeddings na nuvem: agrupamento por palavras (Jaccard), como no modo rápido
    },
  };
}

function openaiProvider(key: string, model: string, base = OPENAI_URL): Provider {
  return {
    name: `openai:${model}`,
    async extract(session) {
      const data = await call("openai", `${base}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: EXTRACT_PROMPT },
            { role: "user", content: transcript(session) },
          ],
        }),
      });
      return parseItems(data.choices?.[0]?.message?.content ?? "", session);
    },
    async embed() {
      return null;
    },
  };
}

function geminiProvider(key: string, model: string, base = GEMINI_URL): Provider {
  return {
    name: `gemini:${model}`,
    async extract(session) {
      const data = await call("gemini", `${base}/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: EXTRACT_PROMPT }] },
          contents: [{ role: "user", parts: [{ text: transcript(session) }] }],
          generationConfig: { responseMimeType: "application/json" },
        }),
      });
      const text = (data.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("");
      return parseItems(text, session);
    },
    async embed() {
      return null;
    },
  };
}

export function cloudProvider(kind: CloudKind, model: string, endpoints: CloudEndpoints = {}): Provider {
  const k = getKey(kind);
  if (!k) throw new Error(`Falta a chave da ${CLOUD[kind].company}. Cole a chave no painel ou defina ${CLOUD[kind].env[0]}.`);
  if (kind === "claude") return claudeProvider(k.key, model, endpoints.claude);
  if (kind === "openai") return openaiProvider(k.key, model, endpoints.openai);
  return geminiProvider(k.key, model, endpoints.gemini);
}

// ---------------------------------------------------------------- modelos disponíveis

/** Só modelos de texto (tira áudio, imagem, embeddings etc.). */
const OPENAI_SKIP = /(audio|realtime|transcribe|tts|image|dall-e|whisper|embedding|moderation|search|instruct|codex|computer)/;

const versionDesc = (a: string, b: string) => b.localeCompare(a, "en", { numeric: true });

/** Lista os modelos que a chave pode usar. Também serve para validar a chave. */
export async function listModels(kind: CloudKind, key: string, endpoints: CloudEndpoints = {}): Promise<{ models: string[]; suggested: string }> {
  let models: string[];
  if (kind === "claude") {
    const client = new Anthropic({ apiKey: key, ...(endpoints.claude ? { baseURL: endpoints.claude } : {}) });
    try {
      models = [];
      for await (const m of client.models.list()) models.push(m.id);
    } catch (err) {
      if (err instanceof Anthropic.APIError && typeof err.status === "number") throw friendly("claude", err.status, err.message);
      throw err;
    }
  } else if (kind === "openai") {
    const data = await call("openai", `${endpoints.openai ?? OPENAI_URL}/models`, { headers: { authorization: `Bearer ${key}` } });
    models = (data.data ?? []).map((m: { id: string }) => m.id).filter((id: string) => /^(gpt-|o\d)/.test(id) && !OPENAI_SKIP.test(id)).sort(versionDesc);
  } else {
    const data = await call("gemini", `${endpoints.gemini ?? GEMINI_URL}/models?pageSize=200`, { headers: { "x-goog-api-key": key } });
    models = (data.models ?? [])
      .filter((m: { name: string; supportedGenerationMethods?: string[] }) => m.name.includes("gemini") && (m.supportedGenerationMethods ?? []).includes("generateContent"))
      .map((m: { name: string }) => m.name.replace(/^models\//, ""))
      .filter((id: string) => !/(image|tts|audio|live|embedding|vision)/.test(id))
      .sort(versionDesc);
  }
  if (!models.length) throw new Error(`Essa chave da ${CLOUD[kind].company} não tem nenhum modelo de texto disponível.`);
  return { models, suggested: suggest(kind, models) };
}

/** Sugestão: o padrão do Claude; para GPT e Gemini, o principal mais novo da lista (sem mini/flash-lite/preview). */
function suggest(kind: CloudKind, models: string[]): string {
  const preferred = CLOUD[kind].defaultModel;
  if (preferred && models.includes(preferred)) return preferred;
  // partes inteiras do nome: "gemini" contém "mini", mas não é um modelo mini
  const stable = models.filter((m) => !/(^|-)(mini|nano|lite|preview|exp|latest)(-|$)|\d{4}-\d{2}-\d{2}|-\d{3}$/.test(m));
  if (kind === "openai") return stable.find((m) => /^gpt-\d/.test(m)) ?? models[0];
  if (kind === "gemini") return stable.find((m) => /-pro$/.test(m)) ?? stable[0] ?? models[0];
  return models[0];
}
