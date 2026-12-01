/** Ponta a ponta nos exemplos fictícios de examples/ (WhatsApp + e-mail + Slack, provider heuristic). */
import { describe, expect, it } from "vitest";
import { ingest } from "../src/pipeline/ingest.js";
import { segment } from "../src/pipeline/segment.js";
import { build } from "../src/pipeline/build.js";
import { heuristicProvider } from "../src/llm/provider.js";

async function demo() {
  const state = ingest("examples", { agents: ["Encaixe Suporte"], domain: "encaixeapp.com.br", internalChannel: "suporte-interno", warn: () => {} });
  segment(state);
  await build(state, heuristicProvider(), () => {});
  const conv = new Map(state.conversations.map((c) => [c.id, c.channel]));
  const ch = new Map(state.sessions.map((s) => [s.id, conv.get(s.conversationId)]));
  return { state, channels: (ids: string[]) => [...new Set(ids.map((id) => ch.get(id)))].sort() };
}

describe("exemplos com as 3 fontes", () => {
  it("lê WhatsApp, e-mail e Slack", async () => {
    const { state } = await demo();
    expect(Object.keys(state.stats.bySource ?? {}).sort()).toEqual(["email", "slack", "whatsapp"]);
  });

  it("acha a contradição entre fontes: reembolso em 7 dias no e-mail x 30 dias no WhatsApp", async () => {
    const { state, channels } = await demo();
    const reembolso = state.conflicts.find((c) => /reembolso/i.test(c.question))!;
    expect(channels(reembolso.answers.map((a) => a.source))).toEqual(["email", "whatsapp"]);
    expect(reembolso.answers.map((a) => a.answer).join(" ")).toMatch(/7 dias.*30 dias/s);
  });

  it("acha as lacunas: API (sem resposta no WhatsApp nem no Slack) e Mercado Pago (e-mail)", async () => {
    const { state, channels } = await demo();
    const api = state.gaps.find((g) => /api/i.test(g.question))!;
    expect(channels(api.sources)).toEqual(["slack", "whatsapp"]);
    expect(state.gaps.some((g) => /mercado pago/i.test(g.question))).toBe(true);
  });

  it("nenhum dado pessoal dos exemplos chega ao state", async () => {
    const { state } = await demo();
    const dump = JSON.stringify({ c: state.conversations, i: state.items, g: state.gaps, k: state.conflicts });
    expect(dump).not.toMatch(/carla|diego|fernanda|paulo|patr[ií]cia|marcos|juliana|renata|tiago|99876|@gmail|@hotmail|barbeariadomarcos/i);
  });
});
