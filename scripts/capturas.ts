/**
 * Gera as imagens de docs/ (README e LinkedIn) a partir dos exemplos:
 *   npm run docs:imagens
 *
 * 1. Roda ingest + build (heuristic) dos exemplos numa pasta temporária (não mexe no seu .agent-brain-rag).
 * 2. Abre o painel e fotografa o "antes" (sem revisão).
 * 3. Revisa pela API (resolve as 2 contradições e aprova tudo) e fotografa o "depois".
 * 4. Copia as telas para web/img (LP local) e a LP para docs/index.html (GitHub Pages).
 * 5. Fotografa a LP (capa e prévia do link no LinkedIn), o placar do teste real (README) e os slides do carrossel.
 *
 * Usa o Chrome instalado (puppeteer-core). Outro navegador: CHROME_PATH=/caminho/do/chrome npm run docs:imagens
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import puppeteer, { type Page } from "puppeteer-core";
import { ingest } from "../src/pipeline/ingest.js";
import { segment } from "../src/pipeline/segment.js";
import { build } from "../src/pipeline/build.js";
import { heuristicProvider } from "../src/llm/provider.js";
import { saveState } from "../src/store.js";
import { startServer } from "../src/server/server.js";

const ROOT = resolve(import.meta.dirname, "..");
// globais do painel (web/index.html), usados dentro de page.evaluate
declare const T: any;
declare function render(): void;
const IMG = join(ROOT, "docs/img");
const LI = join(ROOT, "docs/linkedin");
const PORT = 4411;

function chromePath(): string {
  const candidates = [
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  ];
  const found = candidates.find((p) => p && existsSync(p));
  if (!found) throw new Error("Chrome não encontrado. Use CHROME_PATH=/caminho/do/chrome");
  return found;
}

async function post(path: string, body: unknown) {
  const res = await fetch(`http://localhost:${PORT}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return res.json() as Promise<any>;
}

/** Fotografa uma aba do painel: só o conteúdo (main), sem o fundo vazio. */
async function panel(page: Page, tab: string, file: string) {
  // query nova a cada vez: só mudar o #hash não recarrega o painel
  await page.goto(`http://localhost:${PORT}/app?captura=1&t=${Date.now()}#${tab}`, { waitUntil: "networkidle0" });
  await page.waitForSelector("main#view > *");
  // todas na mesma proporção (12:7), para ficarem alinhadas lado a lado no README e na página
  await page.screenshot({ path: join(IMG, file), clip: { x: 0, y: 0, width: 1280, height: 747 } });
  console.log(`  docs/img/${file}`);
}

async function main() {
  // 1) projeto temporário com os exemplos
  const work = mkdtempSync(join(tmpdir(), "agent-brain-rag-docs-"));
  const examples = join(ROOT, "examples");
  process.chdir(work);
  const state = ingest(examples, { agents: ["Encaixe Suporte"], domain: "encaixeapp.com.br", internalChannel: "suporte-interno", warn: () => {} });
  state.business = "Encaixe";
  segment(state);
  await build(state, heuristicProvider(), () => {});
  saveState(state);
  // IA local apontando para uma porta fechada: as imagens públicas não mostram os modelos desta máquina
  const server = await startServer(PORT, { host: "http://127.0.0.1:9", model: "qwen2.5:7b", embed: "bge-m3" });

  const browser = await puppeteer.launch({ executablePath: chromePath(), headless: true, args: ["--hide-scrollbars"] });
  const page = await browser.newPage();
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 2 });

  // 2) antes da revisão
  console.log("Painel antes da revisão:");
  await panel(page, "overview", "antes-visao.png");
  await panel(page, "conflicts", "antes-contradicoes.png");
  await panel(page, "gaps", "lacunas.png");
  await panel(page, "review", "revisao.png");

  // 3) revisão: o dono escolhe as respostas certas e aprova
  const s = (await fetch(`http://localhost:${PORT}/api/state`).then((r) => r.json())) as any;
  // a escolha do dono: o reembolso é 7 dias (o de 30 era da promoção de lançamento)
  const reembolso = s.conflicts.find((c: any) => /reembolso/i.test(c.question));
  await post(`/api/conflicts/${reembolso.id}`, { resolution: "Você pode pedir reembolso em até 7 dias após a cobrança, pelo e-mail do financeiro." });
  const after = await post("/api/items/bulk", { ids: s.items.map((i: any) => i.id), status: "approved" });
  console.log(`Nota do agente: ${s.readiness.score} → ${after.readiness.score}`);

  console.log("Painel depois da revisão:");
  await panel(page, "overview", "depois-visao.png");
  await panel(page, "conflicts", "depois-contradicoes.png");

  // aba Testar com o resultado REAL salvo por `npm run docs:teste` (nada digitado à mão)
  const realFile = join(ROOT, "docs/teste-real-llama3.2-latest.json");
  if (existsSync(realFile)) {
    const real = JSON.parse(readFileSync(realFile, "utf8"));
    await page.goto(`http://localhost:${PORT}/app?captura=1&t=${Date.now()}#test`, { waitUntil: "networkidle0" });
    await page.evaluate((r: any) => {
      // T e render() são globais do painel (declarados com const/function no script da página)
      T.loaded = true;
      T.label = r.engine.replace("IA local (Ollama): ", "") + " (IA local, grátis)";
      T.results = r.results.filter((x: any) => /iPhone|API\?/.test(x.question)).reverse();
      T.questions = r.results.slice(0, 5).map((x: any) => x.question);
      render();
    }, real);
    await page.screenshot({ path: join(IMG, "testar.png"), clip: { x: 0, y: 0, width: 1280, height: 747 } });
    console.log("  docs/img/testar.png (resultado real)");
  } else console.log("  (sem docs/teste-real-llama3.2-latest.json: rode npm run docs:teste para a imagem da aba Testar)");

  // 4) a LP usa as telas reais: web/img (servida pelo painel local) e docs/index.html (GitHub Pages)
  mkdirSync(join(ROOT, "web/img"), { recursive: true });
  // só as telas que a LP usa (o pacote do npm leva web/; as demais ficam em docs/img para o README)
  for (const f of ["antes-contradicoes.png", "revisao.png", "testar.png"]) {
    if (existsSync(join(IMG, f))) copyFileSync(join(IMG, f), join(ROOT, "web/img", f));
  }
  // LinkedIn e outras redes só leem a imagem de prévia com endereço completo (og:image)
  const site = process.env.SITE_URL?.replace(/\/$/, "");
  const lp = readFileSync(join(ROOT, "web/landing.html"), "utf8");
  writeFileSync(join(ROOT, "docs/index.html"), site ? lp.replace('content="img/lp.png"', `content="${site}/img/lp.png"`) : lp);
  if (!site) console.log("  (defina SITE_URL=https://usuario.github.io/agent-brain-rag para a prévia do link no LinkedIn)");
  console.log("  web/img/*.png e docs/index.html (LP)");

  // 5) páginas estáticas de docs/ (abertas como arquivo: a LP fica no modo "site", com instruções de instalação)
  console.log("Páginas:");
  // proporção de prévia de link (1,91:1); largura maior para caber título, botões e o chat
  await page.setViewport({ width: 1600, height: 838, deviceScaleFactor: 1.5 });
  await page.goto(pathToFileURL(join(ROOT, "docs/index.html")).href, { waitUntil: "networkidle0" });
  await page.screenshot({ path: join(IMG, "lp.png") });
  // versão em inglês (?lang=en): capa do README em inglês
  await page.goto(pathToFileURL(join(ROOT, "docs/index.html")).href + "?lang=en", { waitUntil: "networkidle0" });
  await page.screenshot({ path: join(IMG, "lp-en.png") });
  console.log("  docs/img/lp-en.png (capa em inglês)");
  console.log("  docs/img/lp.png (capa e prévia do link, 2400×1257)");
  await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
  // placar do teste real (seção #teste da LP): imagem do README
  await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 2 });
  await page.goto(pathToFileURL(join(ROOT, "docs/index.html")).href, { waitUntil: "networkidle0" });
  await (await page.$("#teste"))!.screenshot({ path: join(IMG, "teste-real.png") });
  console.log("  docs/img/teste-real.png (placar do teste real)");
  await page.goto(pathToFileURL(join(ROOT, "docs/index.html")).href + "?lang=en", { waitUntil: "networkidle0" });
  await (await page.$("#teste"))!.screenshot({ path: join(IMG, "teste-real-en.png") });
  console.log("  docs/img/teste-real-en.png (placar em inglês)");

  await page.setViewport({ width: 1080, height: 1350, deviceScaleFactor: 1 });
  await page.goto(pathToFileURL(join(LI, "carrossel.html")).href, { waitUntil: "networkidle0" });
  const slides = await page.$$(".slide");
  for (const [i, slide] of slides.entries()) {
    const file = `slide-${String(i + 1).padStart(2, "0")}.png`;
    await slide.screenshot({ path: join(LI, file) });
    console.log(`  docs/linkedin/${file}`);
  }
  await page.pdf({ path: join(LI, "carrossel.pdf"), width: "1080px", height: "1350px", printBackground: true, preferCSSPageSize: true });
  console.log("  docs/linkedin/carrossel.pdf");

  await browser.close();
  await server.close();
  process.exit(0);
}

main().catch((err) => {
  console.error(`✗ ${err.message}`);
  process.exit(1);
});
