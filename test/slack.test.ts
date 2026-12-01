import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { looksLikeSlack, parseUsers, resolveText, slackThreads } from "../src/parsers/slack.js";
import { slackAdapter } from "../src/sources/slack.js";
import { ingest } from "../src/pipeline/ingest.js";

const USERS = [
  { id: "U01", name: "marina", real_name: "Marina Costa", team_id: "T1", profile: { display_name: "Marina", real_name: "Marina Costa" } },
  { id: "U02", name: "rafael", real_name: "Rafael Lima", team_id: "T1", profile: { display_name: "", real_name: "Rafael Lima" } },
  { id: "U03", name: "paula.lojista", real_name: "Paula Mendes", team_id: "T1", is_restricted: true, profile: { display_name: "Paula", real_name: "Paula Mendes" } },
  { id: "U04", name: "jorge", real_name: "Jorge Batista", team_id: "T9", profile: { display_name: "", real_name: "Jorge Batista" } },
  { id: "B01", name: "zapier", real_name: "Zapier", is_bot: true, team_id: "T1", profile: {} },
];
const users = parseUsers(USERS);
const ts = (iso: string, n = 0) => String(Date.parse(iso) / 1000 + n) + ".000100";

const DAY = [
  { type: "message", user: "U03", text: "Oi! Qual o pedido mínimo no atacado?", ts: ts("2026-10-20T10:00:00", 0), thread_ts: ts("2026-10-20T10:00:00", 0) },
  { type: "message", user: "U01", text: "Oi <@U03>! O pedido mínimo é de R$ 500,00.", ts: ts("2026-10-20T10:00:00", 60), thread_ts: ts("2026-10-20T10:00:00", 0) },
  { type: "message", subtype: "channel_join", user: "U04", text: "<@U04> entrou no canal", ts: ts("2026-10-20T09:00:00") },
  { type: "message", subtype: "bot_message", bot_id: "B01", text: "Novo pedido", ts: ts("2026-10-20T09:30:00") },
  { type: "message", user: "U04", text: "Vocês emitem nota para CNPJ?", ts: ts("2026-10-20T11:00:00") },
];

describe("parser do Slack", () => {
  it("lê users.json: nomes, convidados, bots", () => {
    expect(users.get("U01")).toMatchObject({ realName: "Marina Costa", displayName: "Marina", isGuest: false });
    expect(users.get("U03")!.isGuest).toBe(true);
    expect(users.get("B01")!.isBot).toBe(true);
  });

  it("resolve <@U123> para o nome (antes de anonimizar) e limpa a marcação", () => {
    const seen = new Set<string>();
    expect(resolveText("Oi <@U01>, fala com <@U02|rafael> em <#C1|vendas>. <!here> <https://loja.com|site> &amp; <https://x.com>", users, seen))
      .toBe("Oi Marina, fala com Rafael em #vendas. @here site & https://x.com");
    expect([...seen]).toEqual(["U01", "U02"]);
    expect(resolveText("<@U99>", users)).toBe("U99"); // usuário desconhecido fica com o ID
  });

  it("thread_ts = atendimento; mensagens soltas ficam num fluxo do canal; ignora entrada no canal e bots", () => {
    const threads = slackThreads([{ channel: "atacado", json: DAY }], users);
    expect(threads.map((t) => [t.threadTs !== "", t.messages.map((m) => m.text)])).toEqual([
      [true, ["Oi! Qual o pedido mínimo no atacado?", "Oi Paula! O pedido mínimo é de R$ 500,00."]],
      [false, ["Vocês emitem nota para CNPJ?"]],
    ]);
    expect(threads[0].mentioned).toEqual(["U03"]);
  });

  it("junta uma thread espalhada em dias diferentes", () => {
    const root = ts("2026-10-20T23:50:00");
    const threads = slackThreads([
      { channel: "c", json: [{ type: "message", user: "U03", text: "pergunta?", ts: root, thread_ts: root }] },
      { channel: "c", json: [{ type: "message", user: "U01", text: "resposta", ts: ts("2026-10-21T00:10:00"), thread_ts: root }] },
    ], users);
    expect(threads).toHaveLength(1);
    expect(threads[0].messages).toHaveLength(2);
  });

  it("detecta arquivos do export", () => {
    expect(looksLikeSlack("x/users.json", "[{}]")).toBe(true);
    expect(looksLikeSlack("x/geral/2026-10-20.json", JSON.stringify(DAY))).toBe(true);
    expect(looksLikeSlack("x/package.json", "{}")).toBe(false);
    expect(looksLikeSlack("x/2026-10-20.json", '[{"foo":1}]')).toBe(false);
  });
});

describe("adaptador do Slack", () => {
  const files = (prefix: string) => [
    { name: `${prefix}users.json`, content: JSON.stringify(USERS) },
    { name: `${prefix}channels.json`, content: JSON.stringify([{ id: "C1", name: "atacado", members: ["U01", "U03", "U04"] }, { id: "C2", name: "equipe", members: ["U01", "U02"] }]) },
    { name: `${prefix}atacado/2026-10-20.json`, content: JSON.stringify(DAY) },
  ];
  const opts = (o = {}) => ({ agents: [], warn: () => {}, ...o });

  it("--internal-channel: membros do canal interno são atendentes, o resto é cliente", () => {
    const convs = slackAdapter.parse(files("exp/"), opts({ internalChannel: "equipe" }));
    expect(convs[0].source).toBe("exp#atacado");
    expect(convs[0].messages.map((m) => [m.author, m.isAgent])).toEqual([["Paula", false], ["Marina", true]]);
    expect(convs[1].messages[0].isAgent).toBe(false);
  });

  it("--agent por nome: só quem bate é atendente", () => {
    const convs = slackAdapter.parse(files(""), opts({ agents: ["Marina Costa"] }));
    expect(convs[0].messages.map((m) => m.isAgent)).toEqual([false, true]);
  });

  it("sem sinais: convidado e usuário de outro workspace são clientes; os demais ficam em aberto", () => {
    const convs = slackAdapter.parse(files(""), opts());
    expect(convs[0].messages.map((m) => m.isAgent)).toEqual([false, undefined]);
    expect(convs[1].messages[0].isAgent).toBe(false); // Jorge, workspace T9
  });

  it("nome de exibição com pontuação não vaza ('Paula (Boutique Flor)')", () => {
    const withShop = USERS.map((u) => (u.id === "U03" ? { ...u, profile: { ...u.profile, display_name: "Paula (Boutique Flor)" } } : u));
    const day = [{ type: "message", user: "U01", text: "Até mais, Paula (Boutique Flor)!", ts: ts("2026-10-20T10:00:00") },
      { type: "message", user: "U03", text: "Qual o prazo?", ts: ts("2026-10-20T10:01:00") }];
    const people = slackAdapter.parse([
      { name: "users.json", content: JSON.stringify(withShop) },
      { name: "c/2026-10-20.json", content: JSON.stringify(day) },
    ], opts())[0].people!;
    expect(people).toEqual(expect.arrayContaining(["Paula Boutique Flor", "Marina Costa"]));
  });

  it("avisa quando o canal interno não existe", () => {
    const warns: string[] = [];
    slackAdapter.parse(files(""), opts({ internalChannel: "nao-existe", warn: (m: string) => warns.push(m) }));
    expect(warns[0]).toContain("nao-existe");
  });

  it("de ponta a ponta com .zip: menção vira nome e depois [NOME]", () => {
    const dir = mkdtempSync(join(tmpdir(), "agent-brain-rag-slack-"));
    const zip = zipSync(Object.fromEntries(files("").map((f) => [f.name, strToU8(f.content)])));
    writeFileSync(join(dir, "slack-export.zip"), zip);
    const state = ingest(dir, { internalChannel: "equipe", warn: () => {} });
    const conv = state.conversations[0];
    expect(conv.channel).toBe("slack");
    expect(conv.source).toBe("slack-export.zip#atacado");
    expect(conv.messages.map((m) => [m.role, m.text])).toEqual([
      ["customer", "Oi! Qual o pedido mínimo no atacado?"],
      ["agent", "Oi [NOME]! O pedido mínimo é de R$ 500,00."],
    ]);
    expect(JSON.stringify(state.conversations)).not.toMatch(/paula|marina|U03/i);
    expect(state.stats.bySource?.slack).toMatchObject({ conversations: 2 });
  });
});
