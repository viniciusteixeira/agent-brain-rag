/** "Regras aprendidas no teste" do CLAUDE.md. Não quebrar. */
import { describe, expect, it } from "vitest";
import { build, contradicts, norm, numbers } from "../src/pipeline/build.js";
import { clean, guessCategory, heuristicProvider } from "../src/llm/provider.js";
import { stateWith } from "./helpers.js";

const run = async (s: ReturnType<typeof stateWith>) => (await build(s, heuristicProvider(), () => {}), s);

describe("conflito só quando os números são incompatíveis", () => {
  it("R$ 15 vs R$ 20 é conflito", () => {
    expect(contradicts(numbers("R$ 15"), numbers("R$ 20"))).toBe(true);
  });
  it("5% pix vs 5% pix + 6x não é conflito (um contém o outro)", () => {
    expect(contradicts(numbers("5% no pix"), numbers("5% no pix e 6x sem juros"))).toBe(false);
  });
  it("respostas sem números nunca são conflito", () => {
    expect(contradicts(numbers("sim"), numbers("R$ 20"))).toBe(false);
  });
  it("de ponta a ponta: gera 1 conflito para R$ 15 x R$ 20 e nenhum para 5% x 5% + 6x", async () => {
    const s = await run(stateWith([
      { date: "2026-03-10", turns: [["c", "Qual o frete pra SP capital?"], ["a", "O frete para SP capital é R$ 15,00."]] },
      { date: "2026-06-10", turns: [["c", "Qual o frete para São Paulo capital?"], ["a", "O frete para São Paulo capital é R$ 20,00."]] },
      { date: "2026-03-11", turns: [["c", "Vocês aceitam pix?"], ["a", "Aceitamos pix com 5% de desconto."]] },
      { date: "2026-06-11", turns: [["c", "Aceitam pix?"], ["a", "Pix com 5% de desconto e cartão em até 6x."]] },
    ]));
    expect(s.conflicts).toHaveLength(1);
    expect(s.conflicts[0].answers.map((a) => a.answer)).toEqual(["O frete para São Paulo capital é R$ 20,00.", "O frete para SP capital é R$ 15,00."]);
  });
});

describe("sinônimos antes de comparar", () => {
  it("SP = São Paulo", () => expect(norm("frete SP")).toEqual(norm("frete São Paulo")));
  it("exterior = fora do Brasil = internacional", () => {
    expect(norm("entregam no exterior")).toEqual(norm("entregam internacional"));
    expect(norm("entregam fora do Brasil")).toEqual(norm("entregam internacional"));
  });
  it("parcela = vezes", () => expect(norm("em quantas parcelas")).toEqual(norm("em quantas vezes")));
});

describe("tirar cumprimentos das perguntas e respostas", () => {
  it("remove 'Oi, [NOME]!'", () => expect(clean("Oi, [NOME]! Aceitamos pix.")).toBe("Aceitamos pix."));
  it("remove 'Desculpe a demora'", () => expect(clean("Bom dia [NOME]! Desculpe a demora. Temos sim.")).toBe("Temos sim."));
  it("no build, pergunta e resposta saem sem cumprimento", async () => {
    const s = await run(stateWith([{ date: "2026-03-10", turns: [["c", "Olá, qual o horário?"], ["a", "Boa tarde, [NOME]! Das 9h às 18h."]] }]));
    expect(s.items[0]).toMatchObject({ question: "Qual o horário?", answer: "Das 9h às 18h." });
  });
});

describe("pergunta com menos de 4 letras não vira item", () => {
  it("'??' é ignorado", async () => {
    const s = await run(stateWith([{ date: "2026-03-10", turns: [["c", "??"], ["a", "Pode falar!"]] }]));
    expect(s.items).toHaveLength(0);
    expect(s.gaps).toHaveLength(0);
  });
});

describe("lacuna só se não foi respondida em nenhum outro atendimento", () => {
  it("pergunta respondida em outro atendimento não vira lacuna", async () => {
    const s = await run(stateWith([
      { date: "2026-03-10", turns: [["c", "Vocês entregam no exterior?"], ["a", "Vou verificar"]] },
      { date: "2026-04-10", turns: [["c", "Entregam fora do Brasil?"], ["a", "Sim, enviamos para fora do país pelos Correios."]] },
    ]));
    expect(s.gaps).toHaveLength(0);
    expect(s.items).toHaveLength(1);
  });
  it("pergunta nunca respondida vira lacuna", async () => {
    const s = await run(stateWith([{ date: "2026-03-10", turns: [["c", "Vocês têm loja física?"], ["a", "Vou verificar"]] }]));
    expect(s.gaps.map((g) => g.question)).toEqual(["Vocês têm loja física?"]);
  });
});

describe("categoria: troca antes de entrega", () => {
  it("'prazo de troca' é troca, não entrega", () => expect(guessCategory("Qual o prazo de troca?")).toBe("troca_devolucao"));
  it("'prazo de entrega' é entrega", () => expect(guessCategory("Qual o prazo de entrega?")).toBe("entrega"));
});

describe("'vou verificar', 'um momento' e 'não sei' contam como sem resposta", () => {
  for (const reply of ["Vou verificar e já te falo!", "Um momento que vou confirmar", "Ainda não sei, vou ver com a equipe"]) {
    it(reply, async () => {
      const s = await run(stateWith([{ date: "2026-03-10", turns: [["c", "Vocês têm loja física?"], ["a", reply]] }]));
      expect(s.items).toHaveLength(0);
      expect(s.gaps).toHaveLength(1);
    });
  }
});
