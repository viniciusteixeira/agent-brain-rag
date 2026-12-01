/**
 * IAs em nuvem (Claude, GPT, Gemini) contra um servidor falso: nada sai para a internet nos testes.
 * Garante o principal: o que vai para a nuvem é só o texto anonimizado, e a chave nunca volta para o painel.
 */
import { createServer, type IncomingMessage, type Server } from "node:http";
import { mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cloudProvider, listModels, setKey } from "../src/llm/cloud.js";
import { startServer, type ServerHandle } from "../src/server/server.js";
import { stateWith } from "./helpers.js";

const KEY = "sk-test-123";
const ITEMS = { items: [{ question: "Qual o frete?", answer: "R$ 20,00.", category: "entrega", confidence: 0.9 }] };
const seen: { path: string; headers: IncomingMessage["headers"]; body: any }[] = [];
let refuse = false;
let fake: Server;
let base = "";

function reply(res: any, code: number, body: unknown) {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

beforeAll(async () => {
  fake = createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const path = (req.url ?? "").split("?")[0];
    seen.push({ path, headers: req.headers, body: raw ? JSON.parse(raw) : null });
    const auth = req.headers["x-api-key"] ?? req.headers["x-goog-api-key"] ?? String(req.headers.authorization ?? "").replace("Bearer ", "");
    if (auth !== KEY) return reply(res, 401, { error: { type: "authentication_error", message: "invalid x-api-key" } });

    if (path === "/claude/v1/models") {
      return reply(res, 200, { data: ["claude-opus-5-5", "claude-haiku-5-5"].map((id) => ({ id, type: "model", display_name: id, created_at: "2026-01-01T00:00:00Z" })), has_more: false, first_id: "claude-opus-5-5", last_id: "claude-haiku-5-5" });
    }
    if (path === "/claude/v1/messages") {
      const model = JSON.parse(raw).model;
      if (refuse) return reply(res, 200, { id: "msg_r", type: "message", role: "assistant", model, content: [], stop_reason: "refusal", stop_sequence: null, usage: { input_tokens: 5, output_tokens: 0 } });
      return reply(res, 200, { id: "msg_1", type: "message", role: "assistant", model, content: [{ type: "text", text: JSON.stringify(ITEMS) }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } });
    }
    if (path === "/openai/models") return reply(res, 200, { data: ["gpt-4o-audio-preview", "gpt-5.1-mini", "gpt-5", "gpt-5.1", "text-embedding-3-large", "o4-mini"].map((id) => ({ id })) });
    if (path === "/openai/chat/completions") return reply(res, 200, { choices: [{ message: { content: JSON.stringify(ITEMS) } }] });
    if (path === "/gemini/models") {
      return reply(res, 200, { models: ["gemini-2.5-flash", "gemini-3-pro", "gemini-3-pro-preview", "gemini-embedding-001", "gemini-3-flash"].map((n) => ({ name: `models/${n}`, supportedGenerationMethods: n.includes("embedding") ? ["embedContent"] : ["generateContent"] })) });
    }
    if (path.startsWith("/gemini/models/") && path.endsWith(":generateContent")) return reply(res, 200, { candidates: [{ content: { parts: [{ text: JSON.stringify(ITEMS) }] } }] });
    reply(res, 404, { error: "not found" });
  });
  await new Promise<void>((r) => fake.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(fake.address() as { port: number }).port}`;
});
afterAll(() => new Promise<void>((r) => fake.close(() => r())));

const endpoints = () => ({ claude: `${base}/claude`, openai: `${base}/openai`, gemini: `${base}/gemini` });
const session = () => stateWith([{ date: "2026-11-10", turns: [["c", "Qual o frete, [NOME]?"], ["a", "R$ 20,00."]] }]).sessions[0];

describe("provedores em nuvem", () => {
  it("Claude: saída estruturada + fallback do servidor no Opus 5.5", async () => {
    setKey("claude", KEY);
    seen.length = 0;
    const items = await cloudProvider("claude", "claude-opus-5-5", endpoints()).extract(session());
    expect(items).toEqual([expect.objectContaining({ question: "Qual o frete?", answer: "R$ 20,00.", category: "entrega", source: "conv_1_s1" })]);
    const call = seen.find((s) => s.path === "/claude/v1/messages")!;
    expect(call.body.model).toBe("claude-opus-5-5");
    expect(call.body.fallbacks).toBe("default");
    expect(String(call.headers["anthropic-beta"])).toContain("server-side-fallback-2026-07-01");
    expect(call.body.output_config.format.type).toBe("json_schema");
    expect(call.body.messages[0].content).toContain("[NOME]");
  });

  it("Claude: sem fallback onde ele não existe (Haiku 5.5)", async () => {
    seen.length = 0;
    await cloudProvider("claude", "claude-haiku-5-5", endpoints()).extract(session());
    expect(seen.find((s) => s.path === "/claude/v1/messages")!.body.fallbacks).toBeUndefined();
  });

  it("Claude: recusa vira erro do atendimento (o build segue com os outros)", async () => {
    refuse = true;
    await expect(cloudProvider("claude", "claude-opus-5-5", endpoints()).extract(session())).rejects.toThrow(/recusou/);
    refuse = false;
  });

  it("GPT e Gemini extraem com JSON", async () => {
    setKey("openai", KEY);
    setKey("gemini", KEY);
    expect(await cloudProvider("openai", "gpt-5.1", endpoints()).extract(session())).toHaveLength(1);
    expect(await cloudProvider("gemini", "gemini-3-pro", endpoints()).extract(session())).toHaveLength(1);
    const g = seen.find((s) => s.path === "/gemini/models/gemini-3-pro:generateContent")!;
    expect(g.headers["x-goog-api-key"]).toBe(KEY); // chave no cabeçalho, não na URL
  });

  it("lista só modelos de texto e sugere o principal mais novo", async () => {
    expect(await listModels("claude", KEY, endpoints())).toMatchObject({ suggested: "claude-opus-5-5" });
    const o = await listModels("openai", KEY, endpoints());
    expect(o.models).not.toContain("gpt-4o-audio-preview");
    expect(o.models).not.toContain("text-embedding-3-large");
    expect(o.suggested).toBe("gpt-5.1");
    const g = await listModels("gemini", KEY, endpoints());
    expect(g.models).not.toContain("gemini-embedding-001");
    expect(g.suggested).toBe("gemini-3-pro");
  });

  it("chave errada vira mensagem em português, sem repetir a chave", async () => {
    await expect(listModels("openai", "sk-errada", endpoints())).rejects.toThrow(/chave da OpenAI foi recusada/);
    await expect(listModels("claude", "sk-errada", endpoints())).rejects.toThrow(/chave da Anthropic foi recusada/);
  });
});

describe("painel com IA em nuvem", () => {
  let srv: ServerHandle;
  const EXAMPLES = resolve("examples");
  const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  const post = (p: string, b: unknown) => fetch(srv.url + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then(async (r) => ({ status: r.status, ...((await r.json()) as any) }));

  beforeAll(async () => {
    process.chdir(mkdtempSync(join(tmpdir(), "agent-brain-rag-cloud-")));
    srv = await startServer(0, { host: "http://127.0.0.1:9", model: "qwen2.5:7b", embed: "bge-m3", cloud: endpoints() });
    for (const p of walk(EXAMPLES)) {
      await fetch(`${srv.url}/api/upload?name=${encodeURIComponent(relative(EXAMPLES, p).split(sep).join("/"))}`, { method: "POST", body: readFileSync(p) });
    }
  });
  afterAll(() => srv.close());

  it("conecta a chave, analisa com Claude e só manda texto anonimizado", async () => {
    const c = await post("/api/ai/connect", { kind: "claude", key: KEY });
    expect(c.suggested).toBe("claude-opus-5-5");
    const status = await fetch(srv.url + "/api/ai").then((r) => r.text());
    expect(status).not.toContain(KEY);
    expect(JSON.parse(status).cloud.claude).toMatchObject({ configured: true, source: "painel" });

    seen.length = 0;
    const started = await post("/api/process", { business: "Encaixe", agents: ["Encaixe Suporte"], domain: "encaixeapp.com.br", internalChannel: "suporte-interno", engine: "claude", model: "claude-opus-5-5" });
    expect(started.status).toBe(200);
    let p: any = started;
    for (let i = 0; i < 200 && (p.phase === "reading" || p.phase === "extracting"); i++) {
      await new Promise((r) => setTimeout(r, 50));
      p = await fetch(srv.url + "/api/progress").then((r) => r.json());
    }
    expect(p).toMatchObject({ phase: "done", provider: "claude:claude-opus-5-5" });

    const sent = JSON.stringify(seen.filter((s) => s.path === "/claude/v1/messages").map((s) => s.body.messages));
    expect(seen.filter((s) => s.path === "/claude/v1/messages").length).toBeGreaterThan(5);
    expect(sent).toContain("[NOME]");
    expect(sent).not.toMatch(/carla|diego|fernanda|paulo|patr[ií]cia|marcos|juliana|renata|tiago|@gmail|@hotmail|99876/i);
  });

  it("recusa uma IA desconhecida", async () => {
    const bad = await post("/api/ai/connect", { kind: "chatgpt", key: KEY });
    expect(bad.status).toBe(400);
  });
});
