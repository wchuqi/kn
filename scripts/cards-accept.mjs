// 知识卡片导出（PLAN §145）真窗口验收：
// AI 写作面板空对话 → 点「知识卡片」→ 本机假 OpenAI 先流出半截 JSON（带 <think> 草稿）→
// 回复先显示「正在整理知识卡片…」→ 放行剩余片段（```json 围栏 + 前后说明文字）→ 卡片组出现 →
// 五比例切换（3:4 → 16:9 尺寸变化）、三主题切换（宣纸 → 墨玉 → 宣纸）、上一张 / 下一张与页码圆点翻页、
// 灯箱打开 / ←→ 翻页 / Esc 只关灯箱、导出本页 PNG（1080×1440）与导出全部 PNG（16:9 1600×900，
// 写三张 PNG + 伴随笔记 `卡片/深度工作/深度工作.md`）→ 清空对话回到空态。
//
// 全程只连本机：本机假 OpenAI 服务（SSE 流式 /chat/completions）、Tauri IPC 与 CDP 调试端口。
// 不访问任何外部主机。
//
// 用法（前端改动不需要重编译 Rust，调试版内嵌 dist）：
//   node scripts/cards-accept.mjs
//   KN_EXE=1 KN_CDP_PORT=9247 node scripts/cards-accept.mjs   # 连已经启动的调试版
//
// 报告写到 samples/reports/cards-accept.json，截图 samples/reports/cards-accept-*.png。
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXE = path.join(root, "src-tauri", "target", "debug", "kn.exe");
const reports = path.join(root, "samples", "reports");
const PORT = Number(process.env.KN_CDP_PORT ?? 9247);
const useExe = process.env.KN_EXE === "1";
const configDir = process.env.KN_CONFIG_DIR ?? path.join(os.tmpdir(), "kn-accept", "cards");
const settingsFile = path.join(configDir, "settings.json");
const vault = path.join(os.tmpdir(), `kn-cards-accept-${process.pid}`);
const webviewDir = path.join(os.tmpdir(), `kn-cards-webview-${process.pid}`);

if (!useExe) {
  rmSync(vault, { recursive: true, force: true });
  if (path.resolve(configDir).startsWith(path.resolve(os.tmpdir()))) {
    rmSync(configDir, { recursive: true, force: true });
  }
}
mkdirSync(vault, { recursive: true });
mkdirSync(configDir, { recursive: true });
mkdirSync(reports, { recursive: true });
const previousSettings = existsSync(settingsFile) ? readFileSync(settingsFile, "utf8") : null;
writeFileSync(settingsFile, JSON.stringify({ lastVault: null, recent: [] }), "utf8");

const results = [];
let launched = null;
let browser = null;
let aiServer = null;
let AI_BASE = "";
let previousAi = null;
const consoleErrors = [];
const externalRequests = [];
const aiRequests = [];
let aiMode = "cards";
let releaseOpenStream = null;

function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail: detail ?? "" });
  console.log(`${ok ? "✓" : "✗"} ${name}${ok || detail === undefined ? "" : ` — ${detail}`}`);
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(fn, timeout = 12000) {
  const deadline = Date.now() + timeout;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(150);
  }
  if (lastError) throw lastError;
  return null;
}

// 假模型的各段脚本：先流半截 JSON（含 <think> 草稿），停在这里等验收断言「正在整理知识卡片…」。
const OPEN_FIRST =
  "先列个提纲。\n<think>先想标题再想分支</think>\n```json\n" +
  '{"title":"深度工作","slides":[{"kind":"cover","kicker":"深度拆解","title":"深度工作的四步法"';
const OPEN_REST =
  ',"subtitle":"把注意力当资源管理","bullets":["先定意图","再造环境"]},' +
  '{"kind":"point","kicker":"","title":"排除干扰","subtitle":"注意力是稀缺品","bullets":["关闭通知","批量处理邮件"],"quote":"专注是一种可以训练的能力","timestamp":"12:30"},' +
  '{"kind":"summary","kicker":"","title":"带走三点","subtitle":"","bullets":["固定时段","留白休息","记录复盘"],"quote":"慢即是快","timestamp":""}]}\n```\n\n卡片之后还有一些说明文字。';

async function startAiServer() {
  await new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      if (req.method === "POST" && pathname === "/v1/chat/completions") {
        let raw = "";
        req.on("data", (chunk) => {
          raw += chunk;
        });
        req.on("end", () => {
          let parsed = null;
          try {
            parsed = JSON.parse(raw);
          } catch {
            parsed = null;
          }
          const record = {
            url: pathname,
            model: parsed?.model ?? null,
            stream: parsed?.stream === true,
            temperatures: parsed?.temperature ?? null,
            maxTokens: parsed?.max_tokens ?? null,
            messages: Array.isArray(parsed?.messages) ? parsed.messages : [],
          };
          aiRequests.push(record);
          res.writeHead(200, {
            "content-type": "text/event-stream; charset=utf-8",
            "cache-control": "no-store",
            connection: "keep-alive",
          });
          const writePart = (text) => {
            res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text }, index: 0 }] })}\n\n`);
          };
          const finish = () => {
            res.write("data: [DONE]\n\n");
            res.end();
          };
          if (aiMode === "cards-open") {
            writePart(OPEN_FIRST);
            releaseOpenStream = () => {
              releaseOpenStream = null;
              writePart(OPEN_REST);
              setTimeout(finish, 150);
            };
            return;
          }
          writePart(OPEN_FIRST + OPEN_REST);
          finish();
        });
        return;
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "not found" } }));
    });
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      aiServer = srv;
      AI_BASE = `http://127.0.0.1:${srv.address().port}/v1`;
      resolve(AI_BASE);
    });
  });
}

/** 只允许本机地址（应用页面、Tauri IPC、资源协议、本机假 OpenAI 与 CDP 端口）。 */
function isLocalUrl(url) {
  if (Boolean(AI_BASE) && url.startsWith(`${AI_BASE}/`)) return true;
  if (url.startsWith(`http://127.0.0.1:${PORT}/`) || url.startsWith(`http://localhost:${PORT}/`)) return true;
  let host = "";
  try {
    host = new URL(url).host.toLowerCase();
  } catch {
    return false;
  }
  return (
    host === "ipc.localhost" ||
    host.endsWith(".localhost") ||
    url.startsWith("tauri://") ||
    url.startsWith("http://tauri.localhost") ||
    url.startsWith("https://tauri.localhost") ||
    url.startsWith("http://localhost:1420") ||
    url.startsWith("http://127.0.0.1:1420") ||
    url.startsWith("data:") ||
    url.startsWith("blob:") ||
    url.startsWith("about:")
  );
}

async function connect() {
  let b = null;
  const deadline = Date.now() + 40000;
  while (!b && Date.now() < deadline) {
    try {
      if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) {
        b = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
      }
    } catch {
      /* 调试端口还没起来 */
    }
    if (!b) await sleep(300);
  }
  if (!b) throw new Error(`连不上调试端口 ${PORT}`);
  if (b.contexts().length === 0) await waitFor(() => b.contexts()[0], 15000);
  const context = b.contexts()[0];
  const page = await waitFor(() => {
    const pages = context.pages();
    return (
      pages.find(
        (p) =>
          p.url().startsWith("http://localhost:1420") ||
          p.url().includes("tauri.localhost") ||
          p.url().startsWith("http://127.0.0.1:1420"),
      ) ?? null
    );
  }, 30000);
  if (!page) throw new Error("找不到应用页面");
  return { browser: b, context, page };
}

async function launch() {
  if (!existsSync(EXE)) throw new Error(`找不到调试版 kn.exe：${EXE}`);
  rmSync(webviewDir, { recursive: true, force: true });
  const child = spawn(EXE, [], {
    cwd: path.join(root, "src-tauri"),
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}`,
      WEBVIEW2_USER_DATA_FOLDER: webviewDir,
      KN_CONFIG_DIR: configDir,
      KN_AUTOMATION: "1",
    },
    stdio: "ignore",
  });
  launched = child;
  return connect();
}

const attached = new WeakSet();
function attach(page) {
  if (attached.has(page)) return;
  attached.add(page);
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    consoleErrors.push(msg.text());
  });
  page.on("pageerror", (error) => consoleErrors.push(String(error)));
  page.on("request", (req) => {
    const url = req.url();
    if (url.startsWith("http") && !isLocalUrl(url)) externalRequests.push(url);
  });
}
function watch(b) {
  for (const context of b.contexts()) {
    context.on("page", (p) => attach(p));
    for (const p of context.pages()) attach(p);
  }
}

const appState = (page) => page.evaluate(() => window.__kn.getState());
const toastText = async (page) => (await appState(page)).toast ?? "";
const waitToast = (page, part, timeout = 12000) =>
  waitFor(async () => {
    const text = await toastText(page);
    return text.includes(part) ? text : null;
  }, timeout);

/** 回复消息里的知识卡片状态（只看 AI 写作面板内的 DOM）。 */
async function replyCards(page) {
  return page.evaluate(() => {
    const replies = [...document.querySelectorAll(".kn-ai-panel .kn-ai-msg.is-reply")];
    const last = replies[replies.length - 1] ?? null;
    if (!last) return { replies: 0, streaming: false, pending: "", texts: [], deck: null, lightbox: null };
    const output = last.querySelector(".kn-ai-output");
    const root = output?.querySelector(".kn-cards") ?? null;
    const preview = root?.querySelector(".kn-cards-preview") ?? null;
    const svg = preview?.querySelector("svg") ?? null;
    const lb = root?.querySelector(".kn-cards-lightbox") ?? null;
    const lbsvg = lb?.querySelector(".kn-cards-lightbox-svg svg") ?? null;
    return {
      replies: replies.length,
      streaming: last.getAttribute("data-streaming") === "true",
      hasCursor: Boolean(last.querySelector(".kn-ai-cursor")),
      pending: output?.querySelector(".kn-cards-pending")?.textContent ?? "",
      texts: [...(output?.querySelectorAll(".kn-ai-text") ?? [])].map((el) => el.textContent ?? ""),
      deck: root
        ? {
            deckTitle: root.getAttribute("data-deck-title"),
            ratio: root.getAttribute("data-ratio"),
            theme: root.getAttribute("data-theme"),
            kindLabel: root.querySelector(".kn-cards-kind")?.textContent ?? "",
            title: root.querySelector(".kn-cards-title")?.textContent ?? "",
            count: root.querySelector(".kn-cards-count")?.textContent ?? "",
            page: root.querySelector(".kn-cards-page")?.textContent ?? "",
            slideKind: root.querySelector(".kn-cards-kind-label")?.textContent ?? "",
            dims: root.querySelector(".kn-cards-dims")?.textContent ?? "",
            status: root.querySelector(".kn-cards-status")?.textContent ?? "",
            ratios: [...root.querySelectorAll(".kn-cards-ratio")].map((b) => ({
              ratio: b.getAttribute("data-ratio"),
              label: b.getAttribute("aria-label"),
              pressed: b.getAttribute("aria-pressed") === "true",
              title: b.getAttribute("title"),
            })),
            themes: [...root.querySelectorAll(".kn-cards-theme")].map((b) => ({
              theme: b.getAttribute("data-theme"),
              label: b.getAttribute("aria-label"),
              pressed: b.getAttribute("aria-pressed") === "true",
              text: b.textContent ?? "",
            })),
            dots: [...root.querySelectorAll(".kn-cards-dot")].map((b) => ({
              label: b.getAttribute("aria-label"),
              current: b.getAttribute("aria-current") === "true",
              text: b.textContent ?? "",
            })),
            previewLabel: preview?.getAttribute("aria-label") ?? "",
            svgKind: svg?.getAttribute("data-kind") ?? "",
            svgPage: svg?.getAttribute("data-page") ?? "",
            svgTotal: svg?.getAttribute("data-total") ?? "",
            svgRatio: svg?.getAttribute("data-ratio") ?? "",
            svgTheme: svg?.getAttribute("data-theme") ?? "",
            svgWidth: svg?.getAttribute("width") ?? "",
            svgHeight: svg?.getAttribute("height") ?? "",
            svgViewBox: svg?.getAttribute("viewBox") ?? "",
            svgText: svg?.textContent ?? "",
            svgOuter: svg ? svg.outerHTML : "",
            exportOneLabel: root.querySelector(".kn-cards-export-one")?.textContent ?? "",
            exportAllLabel: root.querySelector(".kn-cards-export-all")?.textContent ?? "",
            prevDisabled: root.querySelector(".kn-cards-prev")?.disabled === true,
            nextDisabled: root.querySelector(".kn-cards-next")?.disabled === true,
          }
        : null,
      lightbox: lb
        ? {
            role: lb.getAttribute("role"),
            modal: lb.getAttribute("aria-modal"),
            label: lb.getAttribute("aria-label"),
            svgPage: lbsvg?.getAttribute("data-page") ?? "",
            hasSvg: Boolean(lbsvg),
            closeLabel: lb.querySelector(".kn-cards-lightbox-close")?.getAttribute("aria-label") ?? "",
          }
        : null,
    };
  });
}

async function waitReplyIdle(page, timeout = 20000) {
  return waitFor(async () => {
    const st = await replyCards(page);
    if (st.replies === 0 || st.streaming) return null;
    return st;
  }, timeout);
}

function pngInfo(file) {
  if (!existsSync(file)) return null;
  const buf = readFileSync(file);
  const signature = buf.subarray(0, 8).toString("hex");
  if (signature !== "89504e470d0a1a0a" || buf.length < 24) return { signature, bytes: buf.length, width: 0, height: 0 };
  return { signature, bytes: buf.length, width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

async function main() {
  await startAiServer();
  const session = useExe ? await connect() : await launch();
  browser = session.browser;
  const page = session.page;
  watch(browser);
  attach(page);
  page.on("dialog", (d) => d.dismiss().catch(() => undefined));

  await page.waitForFunction(() => Boolean(window.__kn), null, { timeout: 30000 });
  await page.evaluate(() => window.__kn.ready);
  await page.evaluate((dir) => window.__kn.openVaultAt(dir), vault);
  const opened = await waitFor(async () => {
    const s = await appState(page);
    return s.phase === "ready" && String(s.vault ?? "").replace(/\\/g, "/").toLowerCase() === vault.replace(/\\/g, "/").toLowerCase() ? s : null;
  }, 25000);
  check("打开验收库", Boolean(opened));

  // 记下原来的 AI 配置，结束时还原；指向本机假 OpenAI。
  previousAi = await page.evaluate(() => window.__kn.ai.state());
  await page.evaluate(
    ({ baseUrl, model }) =>
      window.__kn.ai.settings(
        {
          text: { baseUrl, model },
          image: { baseUrl: baseUrl.replace(/\/v1$/, "").replace(/\/+$/, "") + "/v1", model: "mock-image" },
          translateEngine: "ai",
        },
        { text: "test-key", image: "test-key" },
      ),
    { baseUrl: AI_BASE, model: "mock-cards" },
  );

  // 打开 AI 写作面板，空对话里应有「知识卡片」快捷按钮。
  await page.evaluate(() => window.__kn.ai.open());
  await page.waitForSelector(".kn-ai-panel", { timeout: 8000 });
  const chips = await page.locator(".kn-ai-card-chips .kn-ai-card-chip").allInnerTexts();
  const chipTitle = (await page.locator(".kn-ai-card-chip").first().getAttribute("title")) ?? "";
  check("空对话出现「知识卡片」快捷区与一枚按钮", chips.length === 1 && chips[0] === "知识卡片", JSON.stringify(chips));
  check("快捷按钮 title 为卡片提示词（含 JSON 字段与 3:4）", chipTitle.includes("slides") && chipTitle.includes("cover") && chipTitle.includes("summary") && chipTitle.includes("3:4"), chipTitle.slice(0, 80));

  // ① 点「知识卡片」：假模型先把半截 JSON 流出来，这时应该显示「正在整理知识卡片…」而不是普通文本。
  aiMode = "cards-open";
  await page.locator(".kn-ai-card-chip").click();
  const pending = await waitFor(async () => {
    const st = await replyCards(page);
    return st.replies >= 1 && st.streaming === true && st.pending.includes("正在整理知识卡片") && st.deck === null ? st : null;
  }, 10000);
  check("流式半截 JSON（带 <think> 草稿与围栏）时回复显示「正在整理知识卡片…」且尚未渲染卡片组", Boolean(pending) && (await page.locator(".kn-ai-panel .kn-cards").count()) === 0, JSON.stringify({ pending: pending?.pending, streaming: pending?.streaming }));
  const cardReq = aiRequests.at(-1);
  check("请求走流式且模型名是 mock-cards、最后一条 user 是卡片提示词", Boolean(cardReq) && cardReq.stream === true && cardReq.model === "mock-cards" && cardReq.messages.at(-1)?.content?.includes('"slides"') && cardReq.messages.at(-1)?.content?.includes("cover") && cardReq.messages.at(-1)?.content?.includes("3:4"), JSON.stringify({ model: cardReq?.model, stream: cardReq?.stream }));
  await page.screenshot({ path: path.join(reports, "cards-accept-pending.png") });

  // ② 放行剩余流（闭合 JSON + 围栏 + 前后说明文字）→ 卡片组出现。
  if (typeof releaseOpenStream !== "function") throw new Error("假模型没有挂起流式放行钩子");
  releaseOpenStream();
  const done = await waitReplyIdle(page, 20000);
  const deck = done?.deck;
  check("放行剩余流后回复完成，卡片组渲染成 .kn-cards（不再显示整理中提示）", done?.streaming === false && done?.pending === "" && deck !== null, JSON.stringify({ streaming: done?.streaming, pending: done?.pending }));
  check("卡片组：data-deck-title=深度工作、data-ratio=3:4、data-theme=washi、类标签「知识卡片」、标题与张数", deck?.deckTitle === "深度工作" && deck?.ratio === "3:4" && deck?.theme === "washi" && deck?.kindLabel === "知识卡片" && deck?.title === "深度工作" && deck?.count === "3 张", JSON.stringify(deck && { deckTitle: deck.deckTitle, ratio: deck.ratio, theme: deck.theme, title: deck.title, count: deck.count }));
  check("默认显示第 1 张封面：1 / 3、类标签「封面」、尺寸 1080 × 1440", deck?.page === "1 / 3" && deck?.slideKind === "封面" && deck?.dims === "1080 × 1440", JSON.stringify({ page: deck?.page, slideKind: deck?.slideKind, dims: deck?.dims }));
  check("预览是内联 SVG 封面（data-kind=cover、data-page=1、data-total=3、data-ratio=3:4、aria-label 带标题）", deck?.previewLabel === "第 1 张预览：深度工作的四步法" && deck?.svgKind === "cover" && deck?.svgPage === "1" && deck?.svgTotal === "3" && deck?.svgRatio === "3:4" && deck?.svgWidth === "1080" && deck?.svgHeight === "1440" && deck?.svgViewBox === "0 0 1080 1440", JSON.stringify({ previewLabel: deck?.previewLabel, svgKind: deck?.svgKind, svgPage: deck?.svgPage, svgWidth: deck?.svgWidth }));
  check("封面 SVG 文字包含眉标、标题、副标题、要点与页脚品牌", Boolean(deck?.svgText?.includes("深度拆解")) && Boolean(deck?.svgText?.includes("深度工作的四步法")) && Boolean(deck?.svgText?.includes("把注意力当资源管理")) && Boolean(deck?.svgText?.includes("先定意图")) && Boolean(deck?.svgText?.includes("再造环境")) && Boolean(deck?.svgText?.includes("深度工作")), (deck?.svgText ?? "").slice(0, 120));
  check("回退前普通文本段不把 JSON 当 Markdown（卡片 JSON 整条渲染成卡片组，无多余 .kn-ai-text）", Array.isArray(done?.texts) && done.texts.length === 0, JSON.stringify(done?.texts));
  check("比例按钮五枚（3:4 / 4:5 / 1:1 / 16:9 / 9:16），第一枚选中且 title 带尺寸", deck?.ratios?.length === 5 && deck.ratios[0].ratio === "3:4" && deck.ratios[0].pressed === true && deck.ratios[0].title === "1080 × 1440" && deck.ratios[4].ratio === "9:16" && deck.ratios[4].label === "比例 9:16", JSON.stringify(deck?.ratios));
  check("主题按钮三枚（宣纸 / 墨玉 / 青岚），第一枚选中", deck?.themes?.length === 3 && deck.themes.map((t) => t.text).join("/") === "宣纸/墨玉/青岚" && deck.themes[0].pressed === true, JSON.stringify(deck?.themes));
  check("页码圆点三枚，第一枚 aria-current 且文本 01/02/03", deck?.dots?.length === 3 && deck.dots[0].current === true && deck.dots.map((d) => d.text).join("/") === "01/02/03" && deck.dots[1].label === "第 2 张：排除干扰", JSON.stringify(deck?.dots));
  await page.screenshot({ path: path.join(reports, "cards-accept-cover.png") });

  // ③ 比例切换：16:9 → 1600×900；再切回 3:4。
  await page.locator('.kn-cards-ratio[aria-label="比例 16:9"]').click();
  const wide = await waitFor(async () => {
    const st = await replyCards(page);
    return st.deck?.ratio === "16:9" && st.deck?.svgWidth === "1600" && st.deck?.svgHeight === "900" ? st : null;
  }, 4000);
  check("切比例 16:9 → 卡片组 data-ratio=16:9、预览 SVG 1600×900、尺寸行 1600 × 900、按钮 aria-pressed", Boolean(wide) && wide?.deck?.dims === "1600 × 900" && wide?.deck?.svgRatio === "16:9" && wide?.deck?.ratios?.find((r) => r.ratio === "16:9")?.pressed === true && wide?.deck?.ratios?.find((r) => r.ratio === "3:4")?.pressed === false, JSON.stringify(wide?.deck && { ratio: wide.deck.ratio, dims: wide.deck.dims, svgWidth: wide.deck.svgWidth }));
  await page.locator('.kn-cards-ratio[aria-label="比例 3:4"]').click();
  const back34 = await waitFor(async () => {
    const st = await replyCards(page);
    return st.deck?.ratio === "3:4" && st.deck?.svgWidth === "1080" && st.deck?.svgHeight === "1440" ? st : null;
  }, 4000);
  check("切回比例 3:4 → 预览 SVG 恢复 1080×1440", Boolean(back34));

  // ④ 主题切换：墨玉 → data-theme=ink、SVG 用墨玉纸色；再切回宣纸。
  await page.locator('.kn-cards-theme[aria-label="主题 墨玉"]').click();
  const ink = await waitFor(async () => {
    const st = await replyCards(page);
    return st.deck?.theme === "ink" && st.deck?.svgTheme === "ink" && st.deck?.svgOuter?.includes("#14171C") ? st : null;
  }, 4000);
  check("切主题「墨玉」→ data-theme=ink、预览 SVG data-theme=ink 且含墨玉纸色 #14171C、按钮 aria-pressed", Boolean(ink) && ink?.deck?.themes?.find((t) => t.theme === "ink")?.pressed === true && ink?.deck?.themes?.find((t) => t.theme === "washi")?.pressed === false);
  await page.locator('.kn-cards-theme[aria-label="主题 宣纸"]').click();
  const washi = await waitFor(async () => {
    const st = await replyCards(page);
    return st.deck?.theme === "washi" && st.deck?.svgTheme === "washi" ? st : null;
  }, 4000);
  check("切回主题「宣纸」→ data-theme=washi", Boolean(washi));

  // ⑤ 翻页：下一张 → 第 2 张要点页（金句、时间戳、编号圆点）；点第 3 枚圆点 → 总结页。
  await page.locator(".kn-cards-next").click();
  const page2 = await waitFor(async () => {
    const st = await replyCards(page);
    const d = st.deck;
    return d?.page === "2 / 3" && d?.svgPage === "2" && d?.svgKind === "point" ? st : null;
  }, 4000);
  check("点「下一张」→ 第 2 张：2 / 3、data-kind=point、类标签「要点」、圆点 2 选中", Boolean(page2) && page2?.deck?.slideKind === "要点" && page2?.deck?.dots?.[1]?.current === true && page2?.deck?.dots?.[0]?.current === false && page2?.deck?.dots?.[2]?.current === false, JSON.stringify(page2?.deck && { page: page2.deck.page, dots: page2.deck.dots }));
  check("要点页 SVG 含标题「排除干扰」、副标题「注意力是稀缺品」、要点「关闭通知」「批量处理邮件」、金句与时间戳「12:30」", Boolean(page2?.deck?.svgText?.includes("排除干扰")) && Boolean(page2?.deck?.svgText?.includes("注意力是稀缺品")) && Boolean(page2?.deck?.svgText?.includes("关闭通知")) && Boolean(page2?.deck?.svgText?.includes("批量处理邮件")) && Boolean(page2?.deck?.svgText?.includes("专注是一种可以训练的能力")) && Boolean(page2?.deck?.svgText?.includes("12:30")), (page2?.deck?.svgText ?? "").slice(0, 120));
  check("非封面页眉标是「核心要点」而不是「知识卡片」", Boolean(page2?.deck?.svgText?.includes("核心要点")) && (page2?.deck?.svgOuter ?? "").includes('data-kind="point"'));
  await page.screenshot({ path: path.join(reports, "cards-accept-point.png") });
  await page.locator(".kn-cards-dot").nth(2).click();
  const page3 = await waitFor(async () => {
    const st = await replyCards(page);
    return st.deck?.page === "3 / 3" && st.deck?.svgPage === "3" && st.deck?.svgKind === "summary" ? st : null;
  }, 4000);
  check("点第 3 枚页码圆点 → 3 / 3、data-kind=summary、类标签「总结」、圆点 3 选中", Boolean(page3) && page3?.deck?.slideKind === "总结" && page3?.deck?.dots?.[2]?.current === true && page3?.deck?.svgText?.includes("带走三点") && page3?.deck?.svgText?.includes("固定时段") && page3?.deck?.svgText?.includes("记录复盘") && page3?.deck?.svgText?.includes("慢即是快"), JSON.stringify(page3?.deck && { page: page3.deck.page, svgKind: page3.deck.svgKind, slideKind: page3.deck.slideKind }));
  await page.screenshot({ path: path.join(reports, "cards-accept-summary.png") });
  // 上一张回到第 2 张，再翻回第 3 张，验证上一张按钮可用。
  await page.locator(".kn-cards-prev").click();
  const back2 = await waitFor(async () => {
    const st = await replyCards(page);
    return st.deck?.page === "2 / 3" ? st : null;
  }, 4000);
  check("点「上一张」从第 3 张回到第 2 张", Boolean(back2) && back2?.deck?.svgKind === "point");
  await page.locator(".kn-cards-next").click();
  await waitFor(async () => (await replyCards(page)).deck?.page === "3 / 3", 4000);

  // ⑥ 灯箱：点预览图打开 → role=dialog；← 翻上一张；Esc 只关灯箱、AI 写作面板仍开着。
  await page.locator(".kn-cards-preview").click();
  const lbOpen = await waitFor(async () => {
    const st = await replyCards(page);
    return st.lightbox?.hasSvg && st.lightbox?.role === "dialog" ? st : null;
  }, 4000);
  check("点预览图打开全屏灯箱（.kn-cards-lightbox，role=dialog、aria-modal=true、关闭按钮）", Boolean(lbOpen) && lbOpen?.lightbox?.modal === "true" && lbOpen?.lightbox?.closeLabel === "关闭大图" && lbOpen?.lightbox?.label === "卡片大图：带走三点" && lbOpen?.lightbox?.svgPage === "3", JSON.stringify(lbOpen?.lightbox));
  await page.screenshot({ path: path.join(reports, "cards-accept-lightbox.png") });
  await page.keyboard.press("ArrowLeft");
  const lbPrev = await waitFor(async () => {
    const st = await replyCards(page);
    return st.lightbox?.svgPage === "2" && st.deck?.page === "2 / 3" ? st : null;
  }, 4000);
  check("灯箱里按 ← 翻到第 2 张（大图与卡片页码同步）", Boolean(lbPrev) && lbPrev?.lightbox?.label === "卡片大图：排除干扰");
  await page.keyboard.press("Escape");
  const lbClosed = await waitFor(async () => {
    const st = await replyCards(page);
    const panelOpen = (await page.locator(".kn-ai-panel").count()) === 1 && (await page.locator(".kn-ai-panel").isVisible().catch(() => false));
    return st.lightbox === null && panelOpen ? st : null;
  }, 4000);
  check("按 Esc 只关灯箱，AI 写作面板与卡片组仍在（第 2 张）", Boolean(lbClosed) && (await page.locator(".kn-cards-lightbox").count()) === 0 && lbClosed?.deck?.page === "2 / 3");

  // ⑦ 导出本页 PNG：当前是第 2 张（3:4 宣纸 1080×1440）。
  const oneToastPromise = waitToast(page, "已导出卡片：卡片/深度工作/02-排除干扰.png", 15000);
  await page.locator(".kn-cards-export-one").click();
  const oneToast = await oneToastPromise;
  const slideFile = path.join(vault, "卡片", "深度工作", "02-排除干扰.png");
  const slideReady = await waitFor(() => existsSync(slideFile), 8000);
  const slidePng = slideReady ? pngInfo(slideFile) : null;
  const oneStatus = await waitFor(async () => {
    const st = await replyCards(page);
    return st.deck?.status?.includes("已导出本页：卡片/深度工作/02-排除干扰.png") ? st.deck.status : null;
  }, 4000);
  check("点「导出本页 PNG」→ toast「已导出卡片：卡片/深度工作/02-排除干扰.png」且状态行同步", Boolean(oneToast) && Boolean(oneStatus), `${oneToast ?? ""} | ${oneStatus ?? ""}`);
  check("导出的单页 PNG 写盘：PNG 魔数正确、尺寸 1080×1440、字节数合理", slidePng?.signature === "89504e470d0a1a0a" && slidePng?.width === 1080 && slidePng?.height === 1440 && slidePng?.bytes > 5000, JSON.stringify(slidePng));

  // ⑧ 切到 16:9 + 墨玉后导出全部 PNG：三张 1600×900 PNG + 伴随笔记。
  await page.locator('.kn-cards-ratio[aria-label="比例 16:9"]').click();
  await page.locator('.kn-cards-theme[aria-label="主题 墨玉"]').click();
  await waitFor(async () => {
    const st = await replyCards(page);
    return st.deck?.ratio === "16:9" && st.deck?.theme === "ink" ? st : null;
  }, 4000);
  const allToastPromise = waitToast(page, "已导出卡片：卡片/深度工作 · 3 张", 25000);
  await page.locator(".kn-cards-export-all").click();
  const allToast = await allToastPromise;
  const dirFiles = [
    "01-深度工作的四步法.png",
    "02-排除干扰.png",
    "03-带走三点.png",
  ];
  const allReady = await waitFor(() => dirFiles.every((f) => existsSync(path.join(vault, "卡片", "深度工作", f))), 15000);
  const pngs = dirFiles.map((f) => ({ file: f, ...pngInfo(path.join(vault, "卡片", "深度工作", f)) }));
  const noteFile = path.join(vault, "卡片", "深度工作", "深度工作.md");
  const noteReady = await waitFor(() => existsSync(noteFile), 15000);
  const noteMd = noteReady ? readFileSync(noteFile, "utf8") : "";
  const allStatus = await waitFor(async () => {
    const st = await replyCards(page);
    return st.deck?.status?.includes("已导出 3 张到 卡片/深度工作/") ? st.deck.status : null;
  }, 4000);
  check("点「导出全部 PNG」→ toast「已导出卡片：卡片/深度工作 · 3 张」且状态行同步", Boolean(allToast) && Boolean(allStatus), `${allToast ?? ""} | ${allStatus ?? ""}`);
  check("卡片目录写出三张 1600×900 的 PNG（01/02/03 带页序与标题）", allReady && pngs.length === 3 && pngs.every((p) => p.signature === "89504e470d0a1a0a" && p.bytes > 5000 && p.width === 1600 && p.height === 900), JSON.stringify(pngs));
  check("伴随笔记 卡片/深度工作/深度工作.md 带 frontmatter：title / tags: [知识卡片, 卡片] / ratio: \"16:9\" / theme: 墨玉", noteReady && noteMd.startsWith("---\ntitle: 深度工作\ntags: [知识卡片, 卡片]\nratio: \"16:9\"\ntheme: 墨玉\n---\n"), noteMd.slice(0, 140));
  check("伴随笔记逐页列标题、要点、金句并嵌入三张 PNG", noteMd.includes("## 01 · 深度工作的四步法") && noteMd.includes("## 02 · 排除干扰") && noteMd.includes("## 03 · 带走三点") && noteMd.includes("- 先定意图") && noteMd.includes("> 专注是一种可以训练的能力") && noteMd.includes("![](01-深度工作的四步法.png)") && noteMd.includes("![](02-排除干扰.png)") && noteMd.includes("![](03-带走三点.png)"));
  await page.screenshot({ path: path.join(reports, "cards-accept-exported.png") });

  // ⑨ 清空对话回到空态：知识卡片快捷按钮重新出现；Esc 关面板。
  await page.evaluate(() => window.__kn.ai.clearChat());
  const emptyAgain = await waitFor(async () => (await page.locator(".kn-ai-card-chip").count()) === 1 && (await page.locator(".kn-ai-empty").count()) === 1, 5000);
  check("清空对话后回到空态，「知识卡片」快捷按钮重新出现", Boolean(emptyAgain));
  await page.keyboard.press("Escape");
  const closed = await waitFor(async () => {
    const s = await appState(page);
    return s.aiPanelOpen === false && (await page.locator(".kn-ai-panel").count()) === 0 ? s : null;
  }, 6000);
  check("Esc 关闭 AI 写作面板", Boolean(closed) && closed.aiPanelOpen === false);

  check("全程没有向外部主机发请求（只连本机假 OpenAI 与 IPC / 调试端口）", externalRequests.length === 0, externalRequests.slice(0, 3).join(" ; "));
  const dirtyErrors = consoleErrors.filter((text) => !/favicon/.test(text));
  check("全程没有控制台错误", dirtyErrors.length === 0, dirtyErrors.slice(0, 5).join(" | "));

  writeFileSync(
    path.join(reports, "cards-accept.json"),
    JSON.stringify(
      {
        when: new Date().toISOString(),
        results,
        aiRequests: aiRequests.map((r) => ({
          url: r.url,
          model: r.model,
          stream: r.stream,
          temperatures: r.temperatures,
          maxTokens: r.maxTokens,
          roles: r.messages.map((m) => m.role),
          lastUser: r.messages.at(-1)?.content?.slice(0, 160) ?? "",
        })),
        exports: {
          "卡片/深度工作/02-排除干扰.png": pngInfo(slideFile),
          "卡片/深度工作": dirFiles.map((f) => ({ file: f, ...pngInfo(path.join(vault, "卡片", "深度工作", f)) })),
          "卡片/深度工作/深度工作.md": { exists: existsSync(noteFile), chars: noteMd.length },
        },
        externalRequests,
        consoleErrors,
      },
      null,
      2,
    ),
    "utf8",
  );
}

main()
  .catch(async (err) => {
    check("验收过程没有抛错", false, String(err?.stack ?? err));
    writeFileSync(
      path.join(reports, "cards-accept.json"),
      JSON.stringify({ when: new Date().toISOString(), results, error: String(err?.stack ?? err) }, null, 2),
      "utf8",
    );
  })
  .finally(async () => {
    if (browser) {
      if (previousAi) {
        await browser.contexts()[0]?.pages()[0]?.evaluate((state) => window.__kn.ai.settings(state.settings, state.secrets), previousAi).catch(() => undefined);
      }
    }
    if (aiServer) {
      await new Promise((resolve) => aiServer.close(() => resolve()));
    }
    if (!useExe) {
      await browser?.close().catch(() => undefined);
      try {
        launched?.kill();
      } catch {
        /* ignore */
      }
      await sleep(800);
      try {
        rmSync(webviewDir, { recursive: true, force: true });
      } catch {
        /* 进程还没完全退出时忽略 */
      }
    }
    if (previousSettings === null) {
      if (existsSync(settingsFile)) rmSync(settingsFile, { force: true });
    } else {
      mkdirSync(path.dirname(settingsFile), { recursive: true });
      writeFileSync(settingsFile, previousSettings, "utf8");
    }
    if (process.env.KEEP_VAULT !== "1") {
      for (let attempt = 0; attempt < 6; attempt += 1) {
        try {
          rmSync(vault, { recursive: true, force: true });
          break;
        } catch {
          await sleep(400);
        }
      }
      if (!useExe && path.resolve(configDir).startsWith(path.resolve(os.tmpdir()))) {
        rmSync(configDir, { recursive: true, force: true });
      }
    }
    const passed = results.filter((r) => r.ok).length;
    console.log(`\ncards-accept：通过 ${passed}/${results.length}`);
    process.exit(passed === results.length ? 0 : 1);
  });
