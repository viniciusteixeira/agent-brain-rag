import { describe, expect, it } from "vitest";
import { looksLikeWhatsApp, parseWhatsApp } from "../src/parsers/whatsapp.js";

describe("parser do WhatsApp", () => {
  it("lê o formato do Android", () => {
    const msgs = parseWhatsApp("10/03/2026 09:13 - Ana Souza: Qual o frete?\n10/03/2026 09:20 - Loja: R$ 15,00");
    expect(msgs).toEqual([
      { ts: "2026-03-10T09:13:00", author: "Ana Souza", text: "Qual o frete?" },
      { ts: "2026-03-10T09:20:00", author: "Loja", text: "R$ 15,00" },
    ]);
  });

  it("lê o formato do iPhone, com segundos e caracteres invisíveis", () => {
    const msgs = parseWhatsApp("‎[21/08/2026, 11:05:33] Carla M: Vocês aceitam pix?");
    expect(msgs).toEqual([{ ts: "2026-08-21T11:05:33", author: "Carla M", text: "Vocês aceitam pix?" }]);
  });

  it("aceita ano com 2 dígitos", () => {
    expect(parseWhatsApp("05/06/26 18:02 - Bruno: oi")[0].ts).toBe("2026-06-05T18:02:00");
  });

  it("junta mensagens multilinha", () => {
    const msgs = parseWhatsApp("10/03/2026 09:20 - Loja: Prazos:\nSP: 2 dias\nRJ: 4 dias\n10/03/2026 09:21 - Ana: ok");
    expect(msgs[0].text).toBe("Prazos:\nSP: 2 dias\nRJ: 4 dias");
    expect(msgs).toHaveLength(2);
  });

  it("descarta mensagens de sistema, mídia oculta e mensagens apagadas", () => {
    const txt = [
      "10/03/2026 09:12 - As mensagens e as ligações são protegidas com a criptografia de ponta a ponta.",
      "10/03/2026 09:13 - Ana: <Mídia oculta>",
      "10/03/2026 09:14 - Ana: Mensagem apagada",
      "10/03/2026 09:15 - Loja: Você apagou esta mensagem",
      "10/03/2026 09:16 - Ana: imagem ocultada",
      "10/03/2026 09:17 - Ana: Qual o prazo?",
    ].join("\n");
    expect(parseWhatsApp(txt).map((m) => m.text)).toEqual(["Qual o prazo?"]);
  });

  it("detecta se um texto é export de WhatsApp", () => {
    expect(looksLikeWhatsApp("10/03/2026 09:13 - A: oi\n10/03/2026 09:14 - B: oi")).toBe(true);
    expect(looksLikeWhatsApp("From: a@b.com\nSubject: oi\n\noi")).toBe(false);
  });
});
