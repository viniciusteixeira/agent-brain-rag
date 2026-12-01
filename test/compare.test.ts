/** Teste lado a lado: a comparação precisa ser justa (só muda a base) e a busca precisa achar a resposta certa. */
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ingest } from "../src/pipeline/ingest.js";
import { segment } from "../src/pipeline/segment.js";
import { build } from "../src/pipeline/build.js";
import { heuristicProvider } from "../src/llm/provider.js";
import { compare, defaultPrompt, matchGaps, retrieve } from "../src/eval/compare.js";
import { stripThinking } from "../src/llm/chat.js";
import type { State } from "../src/types.js";

let state: State;
const calls: { system: string; user: string }[] = [];
let fake: Server;
let host = "";

beforeAll(async () => {
  state = ingest("examples", { agents: ["Encaixe Suporte"], domain: "encaixeapp.com.br", internalChannel: "suporte-interno", warn: () => {} });
  state.business = "Encaixe";
  segment(state);
  await build(state, heuristicProvider(), () => {});

  // Ollama falso: responde em pedaços (streaming), com um <think> no começo, como o deepseek-r1
  fake = createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const body = JSON.parse(raw);
    calls.push({ system: body.messages[0].content, user: body.messages[1].content });
    const answer = body.messages[0].content.includes("Resposta oficial") ? "Não temos app nativo." : "Sim, baixe na App Store!";
    res.write(JSON.stringify({ message: { content: "<think>pensando" } }) + "\n");
    res.write(JSON.stringify({ message: { content: "...</think>" } }) + "\n");
    res.end(JSON.stringify({ message: { content: answer }, done: true }) + "\n");
  });
  await new Promise<void>((r) => fake.listen(0, "127.0.0.1", () => r()));
  host = `http://127.0.0.1:${(fake.address() as { port: number }).port}`;
});
afterAll(() => new Promise<void>((r) => fake.close(() => r())));

describe("busca na base", () => {
  const top = (q: string) => retrieve(state, q)[0]?.question;
  it("acha a resposta mesmo com outras palavras", () => {
    expect(top("Vocês têm app para iPhone?")).toBe("Vocês têm app para iPhone?");
    expect(top("O Encaixe sincroniza com o Google Agenda?")).toBe("Integra com o Google Agenda?");
    expect(top("Se eu cancelar, tem multa?")).toBe("Tem fidelidade?");
    expect(top("Consigo cobrar sinal no pix?")).toMatch(/sinal no pix/);
  });
  it("não inventa correspondência para o que não está na base", () => {
    expect(retrieve(state, "Vocês emitem nota fiscal para os meus clientes?")).toEqual([]);
  });
  it("marca as perguntas que ninguém respondeu", () => {
    expect(matchGaps(state, "Vocês têm API?").map((g) => g.question)).toEqual(["Vocês têm API para integrar com meu site?"]);
    expect(matchGaps(state, "Integra com o Mercado Pago?")).toHaveLength(1);
  });
});

describe("comparação justa", () => {
  it("o lado 'só prompt' recebe só o prompt; o lado agent-brain-rag recebe o mesmo prompt + regras + base", async () => {
    calls.length = 0;
    const r = await compare(state, "Vocês têm app para iPhone?", { kind: "ollama", model: "fake", host });
    expect(calls).toHaveLength(2);
    expect(calls[0].system).toBe(defaultPrompt("Encaixe"));
    expect(calls[0].system).not.toContain("App Store");
    expect(calls[1].system.startsWith(defaultPrompt("Encaixe"))).toBe(true);
    expect(calls[1].system).toContain("Nunca invente");
    expect(calls[1].system).toContain("Ainda não temos app na App Store");
    expect(calls.every((c) => c.user === "Vocês têm app para iPhone?")).toBe(true);
    expect(r.naive.answer).toBe("Sim, baixe na App Store!");
    expect(r.withBase.answer).toBe("Não temos app nativo.");
    expect(r.withBase.used[0].question).toBe("Vocês têm app para iPhone?");
  });

  it("usa o prompt que a pessoa colou, nos dois lados", async () => {
    calls.length = 0;
    await compare(state, "Tem fidelidade?", { kind: "ollama", model: "fake", host }, "Você é a Bia, do Encaixe.");
    expect(calls[0].system).toBe("Você é a Bia, do Encaixe.");
    expect(calls[1].system.startsWith("Você é a Bia, do Encaixe.")).toBe(true);
  });

  it("tira o raciocínio <think> dos modelos que pensam em voz alta", () => {
    expect(stripThinking("<think>hmm</think>\nResposta.")).toBe("Resposta.");
    expect(stripThinking("raciocínio sem abrir</think> Resposta.")).toBe("Resposta.");
  });
});
