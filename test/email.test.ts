import { describe, expect, it } from "vitest";
import { cleanBody, decodeWords, parseEml, splitMbox, threadEmails } from "../src/parsers/email.js";
import { emailAdapter, inferDomain } from "../src/sources/email.js";

const eml = (h: Record<string, string>, body: string) =>
  Object.entries(h).map(([k, v]) => `${k}: ${v}`).join("\n") + "\n\n" + body;

const base = (over: Record<string, string> = {}) => ({
  From: '"Ana Souza" <ana@gmail.com>',
  To: "Loja Exemplo <contato@lojaexemplo.com.br>",
  Subject: "Frete",
  Date: "Mon, 03 Nov 2026 10:00:00 -0300",
  "Message-ID": "<1@gmail.com>",
  ...over,
});
const opts = (o: Partial<Parameters<typeof emailAdapter.parse>[1]> = {}) => ({ agents: [], warn: () => {}, ...o });

describe("parser de e-mail: MIME", () => {
  it("lê cabeçalhos, remetente e data", () => {
    const m = parseEml(eml(base(), "Qual o frete?"))!;
    expect(m.from).toEqual({ name: "Ana Souza", address: "ana@gmail.com" });
    expect(m.to[0].address).toBe("contato@lojaexemplo.com.br");
    expect(m.subject).toBe("Frete");
    expect(m.body).toBe("Qual o frete?");
    expect(m.date).toMatch(/^2026-11-03T\d{2}:00:00$/);
  });

  it("decodifica encoded-words (Q e B) no assunto e no nome", () => {
    expect(decodeWords("=?UTF-8?Q?Pre=C3=A7o_do_frete?=")).toBe("Preço do frete");
    expect(decodeWords("=?UTF-8?B?Sm/Do28=?=")).toBe("João");
    const m = parseEml(eml(base({ From: "=?UTF-8?Q?Jo=C3=A3o?= <joao@gmail.com>" }), "oi"))!;
    expect(m.from.name).toBe("João");
  });

  it("junta cabeçalhos dobrados em várias linhas", () => {
    const raw = eml(base({ Subject: "Dúvida sobre\n  parcelamento" }), "oi");
    expect(parseEml(raw)!.subject).toBe("Dúvida sobre parcelamento");
  });

  it("decodifica quoted-printable", () => {
    const raw = eml({ ...base(), "Content-Type": 'text/plain; charset="UTF-8"', "Content-Transfer-Encoding": "quoted-printable" }, "Voc=C3=AAs aceitam pix? Pergunto porque =\nprefiro pagar assim.");
    expect(parseEml(raw)!.body).toBe("Vocês aceitam pix? Pergunto porque prefiro pagar assim.");
  });

  it("decodifica base64 e charset latin1", () => {
    const b64 = Buffer.from("Preço à vista", "latin1").toString("base64");
    const raw = eml({ ...base(), "Content-Type": "text/plain; charset=ISO-8859-1", "Content-Transfer-Encoding": "base64" }, b64);
    expect(parseEml(raw)!.body).toBe("Preço à vista");
  });

  it("em multipart/alternative prefere text/plain e ignora anexos", () => {
    const body = [
      "--XYZ",
      'Content-Type: text/html; charset="UTF-8"',
      "",
      "<p>versão <b>html</b></p>",
      "--XYZ",
      'Content-Type: text/plain; charset="UTF-8"',
      "",
      "versão texto",
      "--XYZ",
      "Content-Type: application/pdf",
      'Content-Disposition: attachment; filename="nota.pdf"',
      "Content-Transfer-Encoding: base64",
      "",
      "JVBERi0=",
      "--XYZ--",
    ].join("\n");
    const raw = eml({ ...base(), "MIME-Version": "1.0", "Content-Type": 'multipart/alternative; boundary="XYZ"' }, body);
    expect(parseEml(raw)!.body).toBe("versão texto");
  });

  it("usa o HTML sem tags quando não há texto puro", () => {
    const raw = eml({ ...base(), "Content-Type": "text/html" }, "<div>Olá!<br>Aceitamos pix &amp; cartão.</div><blockquote>citação antiga</blockquote>");
    expect(parseEml(raw)!.body).toBe("Olá!\nAceitamos pix & cartão.");
  });

  it("ignora mensagem sem data ou remetente", () => {
    expect(parseEml("Subject: x\n\ncorpo")).toBeNull();
  });
});

describe("parser de e-mail: limpeza", () => {
  it("remove citação do Gmail ('Em ... escreveu:', inclusive quebrado em 2 linhas)", () => {
    expect(cleanBody("Custa R$ 18.\n\nEm seg., 3 de nov. de 2026 às 10:00, Ana <ana@gmail.com> escreveu:\n> Qual o frete?")).toBe("Custa R$ 18.");
    expect(cleanBody("Custa R$ 18.\n\nEm seg., 3 de nov. de 2026 às 10:00, Ana Souza <ana@gmail.com>\nescreveu:\n\n> Qual o frete?")).toBe("Custa R$ 18.");
    expect(cleanBody("Sure.\n\nOn Mon, Nov 3, 2026 at 10:00 AM Ana <ana@gmail.com> wrote:\n> hi")).toBe("Sure.");
  });

  it("remove linhas citadas com '>' mesmo no meio (resposta intercalada)", () => {
    expect(cleanBody("> Qual o frete?\nR$ 18.\n> E o prazo?\n2 dias.")).toBe("R$ 18.\n2 dias.");
  });

  it("remove bloco do Outlook (De:/Enviado:) e 'Mensagem original'", () => {
    expect(cleanBody("Sim.\n\nDe: Ana <ana@gmail.com>\nEnviado: segunda-feira\nAssunto: x\n\nPergunta")).toBe("Sim.");
    expect(cleanBody("Sim.\n-----Mensagem original-----\nPergunta")).toBe("Sim.");
    expect(cleanBody("Sim.\n________________________________\nDe: Ana")).toBe("Sim.");
  });

  it("não corta uma linha comum que começa com 'De:'", () => {
    expect(cleanBody("De: segunda a sexta, das 9h às 18h.")).toBe("De: segunda a sexta, das 9h às 18h.");
  });

  it("remove assinatura depois de '--' e da despedida", () => {
    expect(cleanBody("Aceitamos pix.\n\n-- \nMarina Costa\nAtendimento")).toBe("Aceitamos pix.");
    expect(cleanBody("Aceitamos pix.\n\nAtenciosamente,\nMarina Costa\nLoja Exemplo | (11) 3333-4444")).toBe("Aceitamos pix.");
    expect(cleanBody("Qual o prazo?\n\nObrigada,\nAna")).toBe("Qual o prazo?");
  });

  it("não confunde agradecimento no começo com despedida", () => {
    expect(cleanBody("Obrigada!\nE qual o prazo?")).toBe("Obrigada!\nE qual o prazo?");
  });

  it("remove 'Enviado do meu iPhone' e aviso legal", () => {
    expect(cleanBody("Qual o prazo?\n\nEnviado do meu iPhone")).toBe("Qual o prazo?");
    expect(cleanBody("Aceitamos pix.\n\nAVISO LEGAL: Esta mensagem é confidencial e destinada apenas ao destinatário.")).toBe("Aceitamos pix.");
    expect(cleanBody("Aceitamos pix.\n\nEsta mensagem pode conter informação confidencial ou privilegiada.")).toBe("Aceitamos pix.");
  });
});

describe("parser de e-mail: mbox e threads", () => {
  it("separa um .mbox em mensagens e desescapa '>From '", () => {
    const mbox = [
      "From 111@xxx Mon Nov 03 13:00:00 +0000 2026",
      eml(base(), "Primeira\n>From aqui"),
      "",
      "From 222@xxx Mon Nov 03 14:00:00 +0000 2026",
      eml(base({ "Message-ID": "<2@x>" }), "Segunda"),
    ].join("\n");
    const parts = splitMbox(mbox);
    expect(parts).toHaveLength(2);
    expect(parseEml(parts[0])!.body).toBe("Primeira\nFrom aqui");
  });

  it("junta a thread por In-Reply-To/References, mesmo em arquivos diferentes", () => {
    const a = parseEml(eml(base(), "Qual o frete?"))!;
    const b = parseEml(eml(base({ From: "contato@lojaexemplo.com.br", "Message-ID": "<2@l>", "In-Reply-To": "<1@gmail.com>", Date: "Mon, 03 Nov 2026 11:00:00 -0300" }), "R$ 18"))!;
    const c = parseEml(eml(base({ "Message-ID": "<3@gmail.com>", References: "<1@gmail.com> <2@l>", Date: "Mon, 03 Nov 2026 12:00:00 -0300" }), "E o prazo?"))!;
    const other = parseEml(eml(base({ "Message-ID": "<9@gmail.com>", Subject: "Outro assunto", Date: "Tue, 04 Nov 2026 09:00:00 -0300" }), "Oi"))!;
    const threads = threadEmails([c, other, b, a]);
    expect(threads.map((t) => t.map((m) => m.body))).toEqual([["Qual o frete?", "R$ 18", "E o prazo?"], ["Oi"]]);
  });

  it("sem cabeçalhos de resposta, junta 'Re: X' com 'X' quando há participante em comum", () => {
    const a = parseEml(eml(base({ Subject: "Troca" }), "Como troco?"))!;
    const b = parseEml(eml(base({ Subject: "RES: Troca", "Message-ID": "<2@l>", From: "contato@lojaexemplo.com.br", To: "ana@gmail.com", Date: "Tue, 04 Nov 2026 10:00:00 -0300" }), "Em até 30 dias."))!;
    const stranger = parseEml(eml(base({ Subject: "Re: Troca", "Message-ID": "<3@x>", From: "z@z.com", To: "y@y.com" }), "outro"))!;
    expect(threadEmails([a, b, stranger]).map((t) => t.length)).toEqual([2, 1]);
  });

  it("descarta a mesma mensagem repetida em dois arquivos", () => {
    const a = parseEml(eml(base(), "Qual o frete?"))!;
    expect(threadEmails([a, { ...a }])).toHaveLength(1);
  });
});

describe("adaptador de e-mail", () => {
  const files = [
    { name: "a.eml", content: eml(base(), "Qual o frete?\n\nObrigada,\nAna Souza") },
    { name: "b.eml", content: eml(base({ From: "Marina <marina@lojaexemplo.com.br>", To: "Ana Souza <ana@gmail.com>", "Message-ID": "<2@l>", "In-Reply-To": "<1@gmail.com>", Date: "Mon, 03 Nov 2026 11:00:00 -0300" }), "Olá, Ana! R$ 18.\n\nEm seg., 3 de nov. de 2026, Ana <ana@gmail.com> escreveu:\n> Qual o frete?") },
  ];

  it("detecta .eml e .mbox", () => {
    expect(emailAdapter.detect({ name: "x.eml", content: "" })).toBe(true);
    expect(emailAdapter.detect({ name: "Takeout/Mail/Todos.mbox", content: "" })).toBe(true);
    expect(emailAdapter.detect({ name: "x.json", content: "" })).toBe(false);
  });

  it("thread = 1 conversa; atendente = quem escreve do --domain", () => {
    const [conv] = emailAdapter.parse(files, opts({ domain: "lojaexemplo.com.br" }));
    expect(conv.channel).toBe("email");
    expect(conv.messages.map((m) => [m.isAgent, m.text])).toEqual([[false, "Qual o frete?"], [true, "Olá, Ana! R$ 18."]]);
    expect(conv.people).toEqual(["Ana Souza"]);
  });

  it("sem --domain, infere o domínio da empresa (ignora gmail, hotmail etc.)", () => {
    const warns: string[] = [];
    const [conv] = emailAdapter.parse(files, opts({ warn: (m) => warns.push(m) }));
    expect(conv.messages.map((m) => m.isAgent)).toEqual([false, true]);
    expect(warns[0]).toContain("lojaexemplo.com.br");
    expect(inferDomain([[parseEml(eml(base(), "x"))!]])).toBeUndefined();
  });
});
