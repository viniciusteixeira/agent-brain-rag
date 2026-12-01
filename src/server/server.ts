import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { hasState, loadState, saveState } from "../store.js";
import { DEFAULT_AI, type AiOptions } from "../llm/pick.js";
import { aiStatus, connectCloud, filesSummary, getProgress, removeUpload, resetAll, runTest, saveUpload, startProcess, startPull, testSuggestions } from "./wizard.js";
import { defaultPrompt } from "../eval/compare.js";
import { readiness } from "../score.js";
import { writePack } from "../export/pack.js";
import type { Channel, QAItem, State } from "../types.js";

const WEB = fileURLToPath(new URL("../../web/", import.meta.url));

function json(res: ServerResponse, code: number, body: unknown) {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

const MAX_JSON = 1_000_000;

async function body(req: IncomingMessage): Promise<any> {
  let data = "";
  for await (const chunk of req) {
    data += chunk;
    if (data.length > MAX_JSON) throw new Error("Pedido grande demais.");
  }
  return data ? JSON.parse(data) : {};
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * O painel só atende o próprio computador, e só a ele mesmo:
 * - Host precisa ser localhost/127.0.0.1 (bloqueia DNS rebinding: um site que aponta o próprio domínio para 127.0.0.1);
 * - pedidos que mudam algo (POST) vindos do navegador precisam ter Origin do próprio painel
 *   (bloqueia um site qualquer de apagar a análise ou disparar a IA com a sua chave).
 * Sem Origin (curl, testes, o próprio CLI) é permitido.
 */
export function isAllowed(req: Pick<IncomingMessage, "method" | "headers">): boolean {
  const host = req.headers.host ?? "";
  const hostname = host.replace(/:\d+$/, "");
  if (!LOCAL_HOSTS.has(hostname)) return false;
  if (req.method !== "GET" && req.method !== "HEAD") {
    const origin = req.headers.origin;
    if (origin && origin !== "null") {
      try {
        if (new URL(origin).host !== host) return false;
      } catch {
        return false;
      }
    } else if (origin === "null") return false;
  }
  return true;
}

const STATUSES = new Set(["pending", "approved", "edited", "rejected"]);
const validStatus = (s: unknown): QAItem["status"] => {
  if (!STATUSES.has(s as string)) throw new Error("Status inválido.");
  return s as QAItem["status"];
};

/** Fonte de cada atendimento: sessão → conversa → canal. */
function channelOf(s: State): (sessionId: string) => Channel | undefined {
  const conv = new Map(s.conversations.map((c) => [c.id, c.channel]));
  const sess = new Map(s.sessions.map((x) => [x.id, conv.get(x.conversationId)]));
  return (id) => sess.get(id);
}

/** Quantas vezes cada fonte aparece numa lista de atendimentos. */
function countBy(ids: string[], ch: (id: string) => Channel | undefined) {
  const out: Partial<Record<Channel, number>> = {};
  for (const id of ids) {
    const c = ch(id);
    if (c) out[c] = (out[c] ?? 0) + 1;
  }
  return out;
}

/** Totais por fonte para a Visão geral. */
function bySource(s: State, ch: (id: string) => Channel | undefined) {
  const channels = [...new Set(s.conversations.map((c) => c.channel))];
  return channels.map((channel) => ({
    channel,
    files: s.stats.bySource?.[channel]?.files ?? 0,
    conversations: s.conversations.filter((c) => c.channel === channel).length,
    messages: s.conversations.filter((c) => c.channel === channel).reduce((n, c) => n + c.messages.length, 0),
    sessions: s.sessions.filter((x) => ch(x.id) === channel).length,
    items: s.items.filter((i) => i.status !== "rejected" && i.sources.some((id) => ch(id) === channel)).length,
    conflicts: s.conflicts.filter((c) => !c.resolved && c.answers.some((a) => ch(a.source) === channel)).length,
    gaps: s.gaps.filter((g) => g.sources.some((id) => ch(id) === channel)).length,
  }));
}

function snapshot() {
  const s = loadState();
  const ch = channelOf(s);
  return {
    business: s.business,
    provider: s.provider,
    ingestOptions: s.ingestOptions,
    stats: s.stats,
    readiness: readiness(s),
    bySource: bySource(s, ch),
    // só para exibir: a origem de cada resposta não é gravada no state
    items: s.items.map((i) => ({ ...i, channels: countBy(i.sources, ch) })),
    conflicts: s.conflicts.map((c) => ({ ...c, answers: c.answers.map((a) => ({ ...a, channel: ch(a.source) })) })),
    gaps: s.gaps.map((g) => ({ ...g, channels: countBy(g.sources, ch) })),
  };
}

export interface ServerHandle {
  url: string;
  port: number;
  close: () => Promise<void>;
}

/** port 0 = porta livre qualquer (testes). */
export function startServer(port: number, ai: AiOptions = DEFAULT_AI): Promise<ServerHandle> {
  let lastZip = "";

  const server = createServer(async (req, res) => {
    try {
      if (!isAllowed(req)) return json(res, 403, { error: "Acesso permitido só a partir deste computador, pelo próprio painel." });
      const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
      const parts = url.pathname.split("/").filter(Boolean);

      // "/" = página de apresentação (LP) com o botão para o onboarding; "/app" = painel
      if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/landing.html")) {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(readFileSync(WEB + "landing.html"));
      }
      if (req.method === "GET" && (url.pathname === "/app" || url.pathname === "/index.html")) {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(readFileSync(WEB + "index.html"));
      }
      if (req.method === "GET" && /^\/img\/[\w.-]+\.png$/.test(url.pathname)) {
        const file = WEB + url.pathname.slice(1);
        if (existsSync(file)) {
          res.writeHead(200, { "content-type": "image/png", "cache-control": "max-age=300" });
          return res.end(readFileSync(file));
        }
      }
      if (req.method === "GET" && url.pathname === "/api/state") return json(res, 200, hasState() ? snapshot() : { empty: true });

      // ---- assistente: arquivos, perguntas, análise e IA local
      if (req.method === "POST" && url.pathname === "/api/upload") {
        const name = await saveUpload(req, url.searchParams.get("name") ?? "");
        return json(res, 200, { name });
      }
      if (req.method === "GET" && url.pathname === "/api/files") return json(res, 200, filesSummary());
      if (req.method === "POST" && url.pathname === "/api/files/delete") {
        removeUpload((await body(req)).name ?? "");
        return json(res, 200, filesSummary());
      }
      if (req.method === "POST" && url.pathname === "/api/process") {
        startProcess(await body(req), ai);
        return json(res, 200, getProgress());
      }
      if (req.method === "GET" && url.pathname === "/api/progress") return json(res, 200, getProgress());
      if (req.method === "GET" && url.pathname === "/api/ai") return json(res, 200, await aiStatus(ai));
      if (req.method === "POST" && url.pathname === "/api/ai/pull") {
        await startPull(ai);
        return json(res, 200, await aiStatus(ai));
      }
      if (req.method === "POST" && url.pathname === "/api/ai/connect") {
        const { kind, key } = await body(req);
        return json(res, 200, await connectCloud(kind, key, ai));
      }
      // teste lado a lado: mesma pergunta, mesmo modelo, com e sem a base do agent-brain-rag
      if (req.method === "GET" && url.pathname === "/api/test") {
        const t = testSuggestions();
        return json(res, 200, { ...t, prompt: defaultPrompt(t.business) });
      }
      if (req.method === "POST" && url.pathname === "/api/test") return json(res, 200, await runTest(await body(req), ai));
      if (req.method === "POST" && url.pathname === "/api/reset") {
        resetAll();
        return json(res, 200, { empty: true });
      }

      if (req.method === "GET" && parts[0] === "api" && parts[1] === "session") {
        const s = loadState();
        const session = s.sessions.find((x) => x.id === parts[2]);
        const conv = s.conversations.find((c) => c.id === session?.conversationId);
        return session ? json(res, 200, { ...session, channel: conv?.channel, origin: conv?.source }) : json(res, 404, { error: "não encontrado" });
      }

      if (req.method === "POST" && parts[0] === "api" && parts[1] === "items" && parts[2] === "bulk") {
        const { ids, status } = await body(req);
        const st = validStatus(status);
        if (!Array.isArray(ids)) throw new Error("Lista de respostas inválida.");
        const s = loadState();
        s.items.forEach((i) => ids.includes(i.id) && (i.status = st));
        saveState(s);
        return json(res, 200, snapshot());
      }

      if (req.method === "POST" && parts[0] === "api" && parts[1] === "items") {
        const patch = await body(req);
        const s = loadState();
        const item = s.items.find((i) => i.id === parts[2]);
        if (!item) return json(res, 404, { error: "não encontrado" });
        if (patch.question !== undefined || patch.answer !== undefined) {
          item.question = patch.question ?? item.question;
          item.answer = patch.answer ?? item.answer;
          item.status = "edited";
        }
        if (patch.status) item.status = validStatus(patch.status);
        saveState(s);
        return json(res, 200, snapshot());
      }

      if (req.method === "POST" && parts[0] === "api" && parts[1] === "conflicts") {
        const { resolution } = await body(req);
        if (typeof resolution !== "string" || !resolution.trim()) throw new Error("Escreva a resposta correta.");
        const s = loadState();
        const c = s.conflicts.find((x) => x.id === parts[2]);
        if (!c) return json(res, 404, { error: "não encontrado" });
        c.resolved = true;
        c.resolution = resolution;
        const item = s.items.find((i) => i.id === c.itemId);
        if (item) { item.answer = resolution; item.status = "edited"; item.stale = false; }
        saveState(s);
        return json(res, 200, snapshot());
      }

      if (req.method === "POST" && url.pathname === "/api/export") {
        const { includePending } = await body(req);
        const s = loadState();
        const out = writePack(s, { business: s.business, includePending: !!includePending, outDir: process.cwd() });
        lastZip = out.zipPath;
        return json(res, 200, out);
      }

      if (req.method === "GET" && url.pathname === "/download" && lastZip && existsSync(lastZip)) {
        res.writeHead(200, { "content-type": "application/zip", "content-disposition": "attachment; filename=knowledge-pack.zip" });
        return res.end(readFileSync(lastZip));
      }

      json(res, 404, { error: "rota não encontrada" });
    } catch (err) {
      json(res, 400, { error: (err as Error).message });
    }
  });

  return new Promise((resolve, reject) => {
    server.once("error", (err: NodeJS.ErrnoException) =>
      reject(err.code === "EADDRINUSE" ? new Error(`A porta ${port} já está em uso. Feche o outro painel ou use --port 4322`) : err),
    );
    server.listen(port, "127.0.0.1", () => {
      const actual = (server.address() as { port: number }).port;
      resolve({ url: `http://localhost:${actual}`, port: actual, close: () => new Promise((r) => server.close(() => r())) });
    });
  });
}
