/** Assistente do painel: enviar arquivos → perguntas → analisar, tudo pela API, sem terminal. */
import { mkdtempSync, readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isAllowed, startServer, type ServerHandle } from "../src/server/server.js";
import { safeName } from "../src/server/wizard.js";
import { WORKDIR } from "../src/store.js";
import { checkOllama, hasModel, pickProvider, rankModels } from "../src/llm/pick.js";
import { createServer } from "node:http";

const EXAMPLES = resolve("examples");
// IA apontando para uma porta fechada: o teste nunca usa um Ollama que esteja aberto na máquina
const NO_AI = { host: "http://127.0.0.1:9", model: "qwen2.5:7b", embed: "bge-m3" };

let srv: ServerHandle;
const get = (p: string) => fetch(srv.url + p).then((r) => r.json() as Promise<any>);
const post = (p: string, body: unknown) =>
  fetch(srv.url + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, ...((await r.json()) as any) }));
const upload = (name: string, data: Buffer | string) =>
  fetch(`${srv.url}/api/upload?name=${encodeURIComponent(name)}`, { method: "POST", body: data }).then(async (r) => ({ status: r.status, ...((await r.json()) as any) }));

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]));
}

beforeAll(async () => {
  // o teste não pode depender de chaves de IA que existam nesta máquina
  for (const k of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY"]) delete process.env[k];
  process.chdir(mkdtempSync(join(tmpdir(), "agent-brain-rag-wizard-")));
  srv = await startServer(0, NO_AI);
});
afterAll(() => srv.close());

describe("assistente do painel", () => {
  it("/ abre a apresentação (LP) e /app abre o painel", async () => {
    const lp = await fetch(srv.url + "/").then((r) => r.text());
    const app = await fetch(srv.url + "/app").then((r) => r.text());
    expect(lp).toContain("Seu agente inventa porque não conhece sua empresa");
    expect(lp).toContain('href="#comecar"'); // o script troca para /app#start quando roda no agent-brain-rag
    expect(app).toContain("painel do seu agente");
  });

  it("sem análise, o painel começa vazio (abre o assistente)", async () => {
    expect(await get("/api/state")).toEqual({ empty: true });
  });

  it("recusa nomes perigosos e formatos que não servem", async () => {
    expect(safeName("../../etc/passwd.txt")).toBe("etc/passwd.txt");
    expect(safeName("/abs/x.txt")).toBe("abs/x.txt");
    expect(safeName(".git/config.json")).toBeNull();
    expect(safeName("__MACOSX/x.txt")).toBeNull();
    expect((await upload("foto.jpg", "x")).status).toBe(400);
    const r = await upload("../../fora.txt", "oi");
    expect(r.name).toBe("fora.txt");
    expect(existsSync(join(WORKDIR, "uploads/fora.txt"))).toBe(true);
    await post("/api/files/delete", { name: "fora.txt" });
  });

  it("recebe os exemplos, reconhece cada fonte e sugere as respostas das perguntas", async () => {
    for (const p of walk(EXAMPLES)) await upload(relative(EXAMPLES, p).split(sep).join("/"), readFileSync(p));
    const { files, scan } = await get("/api/files");
    expect(files.every((f: any) => f.channel)).toBe(true);
    expect(Object.keys(scan.sources).sort()).toEqual(["email", "slack", "whatsapp"]);
    expect(scan.whatsappAuthors[0]).toMatchObject({ name: "Encaixe Suporte", suggested: true });
    expect(scan.emailDomains[0]).toMatchObject({ domain: "encaixeapp.com.br", suggested: true });
    expect(scan.slackChannels.find((c: any) => c.suggested)?.name).toBe("suporte-interno");
  });

  it("analisa com as respostas escolhidas, no modo rápido quando não há IA local", async () => {
    const started = await post("/api/process", { business: "Encaixe", agents: ["Encaixe Suporte"], domain: "encaixeapp.com.br", internalChannel: "suporte-interno" });
    expect(started.status).toBe(200);
    let p = await get("/api/progress");
    for (let i = 0; i < 100 && (p.phase === "reading" || p.phase === "extracting"); i++) {
      await new Promise((r) => setTimeout(r, 50));
      p = await get("/api/progress");
    }
    expect(p).toMatchObject({ phase: "done", provider: "heuristic" });
    expect(p.note).toMatch(/modo rápido/);

    const s = await get("/api/state");
    expect(s.business).toBe("Encaixe");
    expect(s.ingestOptions).toMatchObject({ domain: "encaixeapp.com.br", internalChannel: "suporte-interno" });
    expect(s.conflicts.some((c: any) => /reembolso/i.test(c.question))).toBe(true);
    expect(s.bySource.map((b: any) => b.channel).sort()).toEqual(["email", "slack", "whatsapp"]);
  });

  it("começar de novo apaga os arquivos e a análise", async () => {
    await post("/api/reset", {});
    expect(await get("/api/state")).toEqual({ empty: true });
    expect((await get("/api/files")).files).toEqual([]);
  });

  it("análise com IA em nuvem sem chave é recusada antes de começar", async () => {
    await upload("chat.txt", "10/03/2026 09:13 - Ana: Qual o frete?\n10/03/2026 09:20 - Loja: R$ 20");
    const r = await post("/api/process", { engine: "claude" });
    expect(r.status).toBe(400);
    expect(r.error).toMatch(/Falta a chave da Anthropic/);
    await post("/api/reset", {});
  });

  it("não deixa analisar sem arquivos", async () => {
    const r = await post("/api/process", {});
    expect(r.status).toBe(400);
    expect(r.error).toMatch(/Envie/);
  });
});

describe("proteção do painel local", () => {
  const req = (headers: Record<string, string>, method = "POST") => ({ method, headers });
  it("aceita o próprio painel e pedidos sem Origin (terminal, testes)", () => {
    expect(isAllowed(req({ host: "localhost:4321", origin: "http://localhost:4321" }))).toBe(true);
    expect(isAllowed(req({ host: "127.0.0.1:4321", origin: "http://127.0.0.1:4321" }))).toBe(true);
    expect(isAllowed(req({ host: "localhost:4321" }))).toBe(true);
  });
  it("recusa comandos vindos de outro site", () => {
    expect(isAllowed(req({ host: "localhost:4321", origin: "https://site-malicioso.com" }))).toBe(false);
    expect(isAllowed(req({ host: "localhost:4321", origin: "null" }))).toBe(false);
  });
  it("recusa DNS rebinding (outro domínio apontando para 127.0.0.1), até em leitura", () => {
    expect(isAllowed(req({ host: "evil.example:4321" }, "GET"))).toBe(false);
  });
  it("o servidor responde 403 para outro site e aceita o próprio painel", async () => {
    const evil = await fetch(srv.url + "/api/reset", { method: "POST", headers: { origin: "https://site-malicioso.com" }, body: "{}" });
    expect(evil.status).toBe(403);
    const ok = await fetch(srv.url + "/api/state", { headers: { origin: srv.url } });
    expect(ok.status).toBe(200);
  });
  it("não aceita status inventado numa resposta", async () => {
    const r = await post("/api/items/bulk", { ids: [], status: "hackeado" });
    expect(r.status).toBe(400);
  });
});

describe("escolha da IA", () => {
  it("sem Ollama, cai no modo rápido com aviso em vez de erro", async () => {
    const { provider, note } = await pickProvider("auto", NO_AI);
    expect(provider.name).toBe("heuristic");
    expect(note).toMatch(/não está aberta/);
  });
  it("--provider ollama explícito continua dando erro se faltar", async () => {
    await expect(pickProvider("ollama", NO_AI)).rejects.toThrow(/ollama\.com/);
  });
  it("reconhece o modelo baixado com ou sem :latest", () => {
    expect(hasModel(["bge-m3:latest", "qwen2.5:7b"], "bge-m3")).toBe(true);
    expect(hasModel(["qwen2.5:7b"], "qwen2.5:7b")).toBe(true);
    expect(hasModel(["qwen2.5:14b"], "qwen2.5:7b")).toBe(false);
  });

  it("ordena os modelos instalados: família preferida primeiro, maior dentro da família, sem embeddings", () => {
    const mine = [
      { name: "llama3.2:3b", size: 2e9 },
      { name: "nomic-embed-text:latest", size: 3e8 },
      { name: "deepseek-r1:14b", size: 9e9 },
      { name: "deepseek-r1:8b", size: 5.2e9 },
      { name: "llama3.2:latest", size: 2e9 },
    ];
    expect(rankModels(mine)).toEqual(["deepseek-r1:14b", "deepseek-r1:8b", "llama3.2:3b", "llama3.2:latest"]);
    expect(rankModels(mine)[0]).toBe("deepseek-r1:14b");
    expect(rankModels(mine)).not.toContain("nomic-embed-text:latest");
    expect(rankModels([...mine, { name: "qwen2.5:7b", size: 4.7e9 }])[0]).toBe("qwen2.5:7b");
  });

  it("com Ollama aberto, usa um modelo que a pessoa já tem em vez de exigir o recomendado", async () => {
    let tags: { name: string; size: number }[] = [];
    const fake = createServer((_, res) => res.end(JSON.stringify({ models: tags })));
    await new Promise<void>((r) => fake.listen(0, "127.0.0.1", () => r()));
    const ai = { host: `http://127.0.0.1:${(fake.address() as { port: number }).port}`, model: "qwen2.5:7b", embed: "bge-m3" };
    try {
      tags = [{ name: "llama3.2:3b", size: 2e9 }, { name: "deepseek-r1:14b", size: 9e9 }, { name: "nomic-embed-text:latest", size: 3e8 }];
      const st = await checkOllama(ai);
      expect(st).toMatchObject({ running: true, modelReady: true, recommendedReady: false, chosen: "deepseek-r1:14b" });
      expect((await pickProvider("auto", ai)).provider.name).toBe("ollama:deepseek-r1:14b");
      expect((await pickProvider("auto", ai, "llama3.2:3b")).provider.name).toBe("ollama:llama3.2:3b");
      expect((await pickProvider("auto", ai, "nao-instalado")).provider.name).toBe("ollama:deepseek-r1:14b");

      tags = [{ name: "nomic-embed-text:latest", size: 3e8 }];
      const only = await pickProvider("auto", ai);
      expect(only.provider.name).toBe("heuristic");
      expect(only.note).toMatch(/nenhum modelo de conversa/);
    } finally {
      fake.close();
    }
  });
});

