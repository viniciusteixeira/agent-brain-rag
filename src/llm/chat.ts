/**
 * Conversa simples com um modelo (system + pergunta → resposta em texto).
 * Usada no teste lado a lado: o mesmo modelo responde com e sem a base do agent-brain-rag.
 */
import Anthropic from "@anthropic-ai/sdk";
import { CLOUD, GEMINI_URL, OPENAI_URL, call, friendly, getKey, type CloudEndpoints, type CloudKind } from "./cloud.js";

export interface ChatEngine {
  kind: "ollama" | CloudKind;
  model: string;
  /** Endereço do Ollama (só para kind = "ollama"). */
  host?: string;
  endpoints?: CloudEndpoints;
}

/** Modelos que "pensam em voz alta" (deepseek-r1, qwq...) devolvem <think>...</think>: fica só a resposta. */
export function stripThinking(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/^[\s\S]*<\/think>/i, "").trim();
}

export async function chat(engine: ChatEngine, system: string, user: string): Promise<string> {
  const { kind, model } = engine;

  if (kind === "ollama") {
    // streaming: modelos que pensam muito (deepseek-r1) passariam dos 5 min sem resposta do fetch
    const res = await fetch(`${engine.host ?? "http://localhost:11434"}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model,
        stream: true,
        options: { temperature: 0 },
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      }),
    });
    if (!res.ok || !res.body) throw new Error(`O Ollama respondeu ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    let out = "";
    const take = (line: string) => {
      if (!line.trim()) return;
      const ev = JSON.parse(line) as { message?: { content?: string }; error?: string };
      if (ev.error) throw new Error(`Ollama: ${ev.error}`);
      out += ev.message?.content ?? "";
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
    return stripThinking(out);
  }

  const key = getKey(kind);
  if (!key) throw new Error(`Falta a chave da ${CLOUD[kind].company}.`);

  if (kind === "claude") {
    const client = new Anthropic({ apiKey: key.key, ...(engine.endpoints?.claude ? { baseURL: engine.endpoints.claude } : {}) });
    const withFallback = /^claude-(opus-5|sonnet-5-5|fable)/.test(model);
    try {
      const res = await client.beta.messages.create({
        model,
        max_tokens: 4000,
        system,
        messages: [{ role: "user", content: user }],
        ...(withFallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      });
      if (res.stop_reason === "refusal") return "(o modelo recusou responder)";
      return res.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim();
    } catch (err) {
      if (err instanceof Anthropic.APIError && typeof err.status === "number") throw friendly("claude", err.status, err.message);
      throw err;
    }
  }

  if (kind === "openai") {
    const data = await call("openai", `${engine.endpoints?.openai ?? OPENAI_URL}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key.key}` },
      body: JSON.stringify({ model, messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
    });
    return String(data.choices?.[0]?.message?.content ?? "").trim();
  }

  const data = await call("gemini", `${engine.endpoints?.gemini ?? GEMINI_URL}/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": key.key },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts: [{ text: user }] }] }),
  });
  return (data.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("").trim();
}
