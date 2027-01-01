// Hacker News 精读（PLAN §141）真窗口验收：
// 标题栏「更多」→「Hacker News 精读…」打开对话框（五个榜单、状态行、列表排名、选中帖子看详情、
// 外链 / 自帖差异、高信号评论与评论树折叠展开、OP / 回复 / 已删标记、切榜单关详情、刷新、
// 打开原文 / 打开讨论（拦截 Tauri opener 命令不真的弹浏览器）、存为笔记写 剪藏/HN：<标题>.md、
// 打开已存笔记、榜单错误与恢复、Esc / 遮罩 / 关闭按钮、0 外部请求、0 控制台错误。
//
// 全程只连本机：本地 HTTP 假 Firebase（/v0/*stories.json、/v0/item/<id>.json）。
// 通过 window.__kn.hn.setEndpoints 把前端指向本机假服务，不访问真实的 hacker-news.firebaseio.com。
//
// 用法：
//   node scripts/hn-accept.mjs
//   KN_EXE=1 KN_CDP_PORT=9245 node scripts/hn-accept.mjs   # 连已经启动的调试版
//
// 报告写到 samples/reports/hn-accept.json，截图 samples/reports/hn-accept-*.png。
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
const PORT = Number(process.env.KN_CDP_PORT ?? 9245);
const useExe = process.env.KN_EXE === "1";
const configDir = process.env.KN_CONFIG_DIR ?? path.join(os.tmpdir(), "kn-accept", "hn");
const settingsFile = path.join(configDir, "settings.json");
const vault = path.join(os.tmpdir(), `kn-hn-accept-${process.pid}`);
const webviewDir = path.join(os.tmpdir(), `kn-hn-webview-${process.pid}`);

if (!useExe) {
  rmSync(vault, { recursive: true, force: true });
  if (path.resolve(configDir).startsWith(path.resolve(os.tmpdir()))) {
    rmSync(configDir, { recursive: true, force: true });
  }
}
mkdirSync(vault, { recursive: true });
mkdirSync(configDir, { recursive: true });
mkdirSync(reports, { recursive: true });
writeFileSync(settingsFile, JSON.stringify({ lastVault: null, recent: [] }), "utf8");

const results = [];
let launched = null;
let browser = null;
let httpServer = null;
let HN_BASE = "";
const hits = [];
const consoleErrors = [];
const externalRequests = [];

function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail: detail ?? null });
  console.log(`${ok ? "✅" : "❌"} ${name}${detail === undefined ? "" : ` — ${detail}`}`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const same = (a, b) => String(a ?? "").replace(/\\/g, "/").toLowerCase() === String(b ?? "").replace(/\\/g, "/").toLowerCase();

async function waitFor(fn, timeout = 12000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await Promise.resolve().then(fn).catch(() => null);
    if (value) return value;
    if (Date.now() >= deadline) return null;
    await sleep(150);
  }
}

/* ── 本机假 Hacker News Firebase ─────────────────────────── */

function deepReasoning(extra) {
  return (
    `The latency numbers in this benchmark are misleading because the connection pool was warm in one run and cold in the other; ` +
    `that trade-off changes the result by an order of magnitude, and the risk is under-measuring tail latency in production. ` +
    `${extra}`
  );
}

function buildItems(nowSec) {
  const t = (offset) => nowSec - offset;
  return {
    // 99000001：外链热帖，评论树覆盖 OP / 回复 / 深层 / 低信号 / 已删
    "99000001": {
      id: 99000001,
      by: "alice",
      type: "story",
      time: t(3600),
      title: "Latency trade-offs in connection pools",
      url: "https://www.example.com/latency",
      score: 120,
      descendants: 5,
      kids: [99000101, 99000104],
    },
    "99000002": {
      id: 99000002,
      by: "bob",
      type: "story",
      time: t(7200),
      title: "Ask HN: what latency numbers do you trust?",
      text: "<p>I benchmarked &amp; found something odd in our pool.</p><p>Second paragraph.</p>",
      score: 45,
      descendants: 1,
      kids: [99000201],
    },
    "99000003": {
      id: 99000003,
      by: "carol",
      type: "story",
      time: t(1800),
      title: "A tiny parser in Rust",
      url: "https://blog.example.org/parser",
      score: 12,
      descendants: 0,
    },
    "99000004": {
      id: 99000004,
      by: "dave",
      type: "story",
      time: t(900),
      title: "Show HN: my latency profiler",
      url: "https://profiler.example.net/",
      score: 30,
      descendants: 0,
    },
    // 榜单里的失效条目：应被跳过、排名重新编号
    "99000005": { id: 99000005, type: "story", title: "Gone", deleted: true },
    "99000099": null,
    // 评论
    "99000101": {
      id: 99000101,
      by: "eve",
      type: "comment",
      time: t(3000),
      text: `<p>${deepReasoning("I have seen this before, and the debugging story is: test with a cold pool first.")}</p>`,
      kids: [99000102, 99000103],
    },
    "99000102": {
      id: 99000102,
      by: "alice",
      type: "comment",
      time: t(2500),
      text:
        "<p>Thanks for the deep dive — that is exactly the trade-off we measured in our own benchmark at " +
        "https://example.com/benchmark because the pool mattered.</p>",
      kids: [99000105],
    },
    "99000103": {
      id: 99000103,
      by: "frank",
      type: "comment",
      time: t(2000),
      text: "<p>I agree</p>",
    },
    "99000104": { id: 99000104, type: "comment", deleted: true },
    "99000105": {
      id: 99000105,
      by: "grace",
      type: "comment",
      time: t(1500),
      text: `<p>${deepReasoning("This reply is deep in the thread and should be collapsed by default.")}</p>`,
    },
    "99000201": {
      id: 99000201,
      by: "bob",
      type: "comment",
      time: t(6000),
      text: `<p>${deepReasoning("As the poster I can say the second paragraph is the crux of the question.")}</p>`,
    },
  };
}

const LIST_KINDS = {
  topstories: [99000001, 99000005, 99000099, 99000002, 99000003, 99000004],
  beststories: [99000002, 99000001],
  newstories: [99000003],
  askstories: [99000002],
  showstories: [99000004],
};

function startHnServer() {
  const nowSec = Math.floor(Date.now() / 1000);
  const items = buildItems(nowSec);
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      hits.push(pathname);
      const send = (status, body) => {
        res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
        res.end(body);
      };
      if (pathname === "/v0/topstories.json") return send(200, JSON.stringify(LIST_KINDS.topstories));
      if (pathname === "/v0/beststories.json") return send(200, JSON.stringify(LIST_KINDS.beststories));
      if (pathname === "/v0/newstories.json") return send(200, JSON.stringify(LIST_KINDS.newstories));
      if (pathname === "/v0/askstories.json") return send(200, JSON.stringify(LIST_KINDS.askstories));
      if (pathname === "/v0/showstories.json") return send(200, JSON.stringify(LIST_KINDS.showstories));
      const m = pathname.match(/^\/v0\/item\/(\d+)\.json$/);
      if (m) {
        if (!(m[1] in items)) return send(200, "null");
        return send(200, JSON.stringify(items[m[1]]));
      }
      return send(404, JSON.stringify({ error: "not found" }));
    });
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      httpServer = srv;
      HN_BASE = `http://127.0.0.1:${srv.address().port}`;
      resolve(HN_BASE);
    });
  });
}

/* ── CDP 连接与环境 ─────────────────────────────────────── */

function isLocalUrl(url) {
  if (Boolean(HN_BASE) && url.startsWith(`${HN_BASE}/`)) return true;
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
const dialogVisible = (page) => page.locator(".kn-dialog.kn-hn").isVisible().catch(() => false);
const dialogGone = (page) => waitFor(async () => (await page.locator(".kn-dialog.kn-hn").count()) === 0, 6000);
const statusText = (page) => page.locator(".kn-hn-status").innerText().catch(() => "");
const listTitles = (page) => page.locator(".kn-hn-item-title").allInnerTexts().catch(() => []);
const listMetas = (page) => page.locator(".kn-hn-item-meta").allInnerTexts().catch(() => []);
const listRanks = (page) => page.locator(".kn-hn-item-rank").allInnerTexts().catch(() => []);

async function openHnViaMore(page) {
  await page.click('.kn-titlebar-actions .kn-icon-btn[aria-label="更多"]');
  await waitFor(() => page.locator(".kn-menu.is-right").isVisible().catch(() => false));
  await page.locator(".kn-menu.is-right .kn-menu-item", { hasText: "Hacker News 精读" }).click();
  await page.waitForSelector(".kn-dialog.kn-hn", { timeout: 8000 });
}

async function waitListCount(page, count, timeout = 10000) {
  return waitFor(async () => {
    const items = await page.locator(".kn-hn-item").count();
    return items === count ? items : null;
  }, timeout);
}

async function clickTab(page, label) {
  await page.locator(".kn-hn-tab", { hasText: label }).first().click();
  await waitFor(async () => {
    const on = await page.locator(".kn-hn-tab.is-on").innerText().catch(() => "");
    return on.trim() === label ? true : null;
  }, 3000);
}

/** 覆盖页面里的 window.fetch：拦截 Tauri opener 命令，只记录地址不真的打开系统浏览器。 */
async function installOpenerSpy(page) {
  await page.evaluate(() => {
    const original = window.fetch.bind(window);
    window.__knOpenerCalls = [];
    window.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      let decoded = url;
      try {
        decoded = decodeURIComponent(url);
      } catch {
        /* 保持原样 */
      }
      const method = (init && init.method) || "GET";
      if (method === "POST" && decoded.includes("ipc.localhost") && decoded.includes("plugin:opener|open_url")) {
        try {
          const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
          const payload = body && typeof body === "object" ? (body.payload && typeof body.payload === "object" ? body.payload : body) : null;
          window.__knOpenerCalls.push(payload?.url ?? null);
        } catch {
          window.__knOpenerCalls.push(null);
        }
        const headers = new Headers({ "content-type": "application/json", "Tauri-Response": "ok" });
        return new Response("null", { status: 200, headers });
      }
      return original(input, init);
    };
  });
}

/* ── 验收主流程 ─────────────────────────────────────────── */

async function main() {
  await startHnServer();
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
    return s.phase === "ready" && same(s.vault, vault) ? s : null;
  }, 25000);
  check("打开验收库", Boolean(opened));

  // 指向本机假 Firebase。
  const endpoints = await page.evaluate((base) => window.__kn.hn.setEndpoints(`${base}/v0`, `${base}/item?id=`), HN_BASE);
  check(
    "setEndpoints 指到本机假 Firebase（apiBase / webBase）",
    endpoints.apiBase === `${HN_BASE}/v0` && endpoints.webBase === `${HN_BASE}/item?id=`,
    JSON.stringify(endpoints),
  );

  // 先直接调命令核对 Rust 返回与错误文案。
  const badKind = await page.evaluate(() => window.__kn.hn.list("bogus", 5).then(() => "ok", (e) => String(e)));
  check("未知榜单给中文错误", badKind.includes("不支持的 Hacker News 榜单：bogus"), badKind);
  const badId = await page.evaluate(() => window.__kn.hn.story("abc").then(() => "ok", (e) => String(e)));
  check("非法帖子 id 给中文错误", badId.includes("Hacker News 帖子 id 只能是数字"), badId);
  const missingId = await page.evaluate(() => window.__kn.hn.story("99000099").then(() => "ok", (e) => String(e)));
  check("不存在的帖子给中文错误", missingId.includes("这条 Hacker News 帖子不存在或已删除"), missingId);
  const directDetail = await page.evaluate(() => window.__kn.hn.story("99000001"));
  const bestIds = directDetail.bestComments.map((c) => c.id);
  check(
    "hn_story 返回先序评论、OP / 回复 / 已删标记与高信号评论",
    directDetail.comments.map((c) => c.id).join(",") === "99000101,99000102,99000105,99000103,99000104" &&
      directDetail.comments.find((c) => c.id === "99000102")?.isOp === true &&
      directDetail.comments.find((c) => c.id === "99000102")?.replyTo === "eve" &&
      directDetail.comments.find((c) => c.id === "99000105")?.depth === 2 &&
      directDetail.comments.find((c) => c.id === "99000104")?.deleted === true &&
      bestIds.length >= 1 &&
      bestIds.length <= 4 &&
      bestIds.includes("99000101"),
    JSON.stringify({ order: directDetail.comments.map((c) => c.id), bestIds, scores: directDetail.comments.map((c) => [c.id, c.score]) }),
  );

  // 标题栏「更多」入口。
  await openHnViaMore(page);
  const status = await waitFor(async () => {
    const text = await statusText(page);
    return text.startsWith("热帖 · 4 条") ? text : null;
  }, 10000);
  check("标题栏「更多」打开 Hacker News 精读，状态行显示热帖 4 条", Boolean(status), status ?? (await statusText(page)));
  const title = await page.locator("#kn-hn-title").innerText().catch(() => "");
  check("对话框标题为 Hacker News", title.includes("Hacker News") && (await page.locator(".kn-dialog.kn-hn[role=dialog][aria-modal=true]").count()) === 1, title);
  const tabLabels = await page.locator(".kn-hn-tab").allInnerTexts();
  check(
    "五个榜单页签齐全且当前选中热帖",
    tabLabels.join(",") === "热帖,最高分,最新,Ask HN,Show HN" && (await page.locator(".kn-hn-tab.is-on").innerText()) === "热帖",
    tabLabels.join(","),
  );

  // 列表：跳过失效条目、排名重编 1..4、元信息正确。
  await waitListCount(page, 4);
  const ranks = await listRanks(page);
  const titles = await listTitles(page);
  const metas = await listMetas(page);
  check("热帖列表 4 条（已删 / 空条目被跳过），排名重编 1..4", ranks.join(",") === "1,2,3,4" && titles.length === 4, `${ranks.join(",")} | ${titles.join(" | ")}`);
  check("热帖第一条是外链帖，标题与元信息带域名与分数", titles[0] === "Latency trade-offs in connection pools" && metas[0].includes("120 分 · 5 条评论 · example.com"), `${titles[0]} — ${metas[0]}`);
  check("热帖第二条是自帖（元信息写「自帖」且无域名）", titles[1] === "Ask HN: what latency numbers do you trust?" && metas[1].includes("45 分") && metas[1].includes("自帖") && !metas[1].includes(".com"), `${titles[1]} — ${metas[1]}`);
  check("已删 / 失效帖子不出现在列表里", !titles.some((t) => t.includes("Gone")));
  const emptyDetail = await page.locator(".kn-hn-detail-empty").innerText().catch(() => "");
  check("未选帖子时右栏给引导空态", emptyDetail.includes("从左边挑一条帖子"), emptyDetail);
  await page.screenshot({ path: path.join(reports, "hn-accept-list.png") });

  // 打开外链帖详情。
  await page.locator('.kn-hn-item[data-story-id="99000001"]').click();
  const detailReady = await waitFor(async () => (await page.locator('.kn-hn-detail[data-story-id="99000001"]').count()) === 1, 10000);
  check("点帖子打开详情（并标记当前条目）", Boolean(detailReady) && (await page.locator('.kn-hn-item[data-story-id="99000001"]').getAttribute("aria-current")) === "true" && (await page.locator('.kn-hn-item[data-story-id="99000001"]').getAttribute("class"))?.includes("is-active"));
  const detailTitle = await page.locator(".kn-hn-detail-title").innerText().catch(() => "");
  const detailMeta = await page.locator(".kn-hn-detail-meta").innerText().catch(() => "");
  check("详情标题与元信息（@作者 / 分数 / 评论 / 域名）", detailTitle === "Latency trade-offs in connection pools" && detailMeta.includes("@alice") && detailMeta.includes("120 分") && detailMeta.includes("5 条评论") && detailMeta.includes("example.com"), `${detailTitle} — ${detailMeta}`);
  check("外链帖显示原文域名与「打开原文」「打开讨论」「存为笔记」按钮",
    (await page.locator(".kn-hn-origin-domain").innerText().catch(() => "")) === "example.com" &&
      (await page.locator(".kn-hn-open-original").count()) === 1 &&
      (await page.locator(".kn-hn-open-discussion").count()) === 1 &&
      (await page.locator(".kn-hn-save").count()) === 1,
  );
  check("外链帖不显示自帖正文区", (await page.locator(".kn-hn-selftext").count()) === 0);

  // 高信号评论与 DOM 顺序和 Rust bestComments 一致。
  const domBestIds = await page.locator(".kn-hn-best-item").evaluateAll((els) => els.map((el) => el.getAttribute("data-best-id")));
  check("高信号评论按 Rust bestComments 顺序渲染（最多 4 条）", domBestIds.join(",") === bestIds.join(",") && domBestIds.length >= 1, `dom=${domBestIds.join(",")} rust=${bestIds.join(",")}`);
  const bestCount = await page.locator(".kn-hn-best .kn-hn-count").innerText().catch(() => "");
  check("高信号评论区标注条数", bestCount.trim() === `${bestIds.length} 条`, bestCount);

  // 评论计数与评论树。
  const commentCount = await page.locator(".kn-hn-comments .kn-hn-count").innerText().catch(() => "");
  check("评论区标注总条数 / 顶层楼 / 回复 / 已删", /^5 条 · 2 楼 · 3 条回复 · 1 条已删$/.test(commentCount.trim()), commentCount);
  const renderedIds = await page.locator(".kn-hn-comment").evaluateAll((els) => els.map((el) => el.getAttribute("data-comment-id") + "@d" + el.getAttribute("data-depth")));
  check("默认折叠深层回复：顶层与未折叠节点可见，深层 99000105 隐藏", renderedIds.join(",") === "99000101@d0,99000102@d1,99000103@d1,99000104@d0" && !renderedIds.some((id) => id.startsWith("99000105")), renderedIds.join(","));
  const meta101 = await page.locator('.kn-hn-comment[data-comment-id="99000101"] > .kn-hn-comment-head .kn-hn-comment-meta').innerText().catch(() => "");
  check("顶层评论元信息含作者与信号", meta101.includes("@eve") && /信号 \d+/.test(meta101), meta101);
  const node102 = page.locator('.kn-hn-comment[data-comment-id="99000102"]');
  check("OP 评论带 is-op 样式、OP 标记与「回复 @eve」", (await node102.getAttribute("class"))?.includes("is-op") && (await node102.locator(".kn-hn-comment-meta").first().innerText()).includes("OP") && (await node102.locator(".kn-hn-comment-meta").first().innerText()).includes("回复 @eve"), await node102.locator(".kn-hn-comment-meta").first().innerText().catch(() => ""));
  const toggle = node102.locator(".kn-hn-thread-toggle");
  check("带回复的节点有折叠按钮，显示「展开 1 条回复」", (await toggle.count()) === 1 && (await toggle.innerText()).includes("展开 1 条回复"), await toggle.innerText().catch(() => ""));
  const node104 = page.locator('.kn-hn-comment[data-comment-id="99000104"]');
  check("已删评论标 is-deleted、元信息 [已删除] 且无正文", (await node104.getAttribute("class"))?.includes("is-deleted") && (await node104.locator(".kn-hn-comment-meta").innerText()) === "[已删除]" && (await node104.locator(".kn-hn-comment-body").count()) === 0);

  await toggle.click();
  const expanded = await waitFor(async () => (await page.locator('.kn-hn-comment[data-comment-id="99000105"]').count()) === 1 && (await page.locator('.kn-hn-comment[data-comment-id="99000105"]').getAttribute("data-depth")) === "2", 4000);
  const meta105 = await page.locator('.kn-hn-comment[data-comment-id="99000105"] .kn-hn-comment-meta').first().innerText().catch(() => "");
  check("点开折叠后显示深层回复（depth 2），元信息含「回复 @alice」", Boolean(expanded) && meta105.includes("@grace") && meta105.includes("回复 @alice"), meta105);
  check("折叠按钮文案变为「收起 1 条回复」", (await page.locator('.kn-hn-comment[data-comment-id="99000102"] .kn-hn-thread-toggle').innerText()).includes("收起 1 条回复"));
  await page.locator('.kn-hn-comment[data-comment-id="99000102"] .kn-hn-thread-toggle').click();
  const collapsedAgain = await waitFor(async () => (await page.locator('.kn-hn-comment[data-comment-id="99000105"]').count()) === 0, 4000);
  check("再点收起深层回复重新隐藏", Boolean(collapsedAgain));
  await page.screenshot({ path: path.join(reports, "hn-accept-detail.png") });

  // 打开原文 / 打开讨论：拦截 Tauri opener 命令。
  await installOpenerSpy(page);
  await page.locator(".kn-hn-open-original").click();
  const openedOriginal = await waitFor(async () => {
    const calls = await page.evaluate(() => window.__knOpenerCalls);
    return calls.includes("https://www.example.com/latency") ? calls : null;
  }, 4000);
  check("「打开原文」调系统 opener 打开外链地址", Boolean(openedOriginal), JSON.stringify(openedOriginal ?? (await page.evaluate(() => window.__knOpenerCalls))));
  await page.locator(".kn-hn-open-discussion").click();
  const openedDiscussion = await waitFor(async () => {
    const calls = await page.evaluate(() => window.__knOpenerCalls);
    return calls.includes(`${HN_BASE}/item?id=99000001`) ? calls : null;
  }, 4000);
  check("「打开讨论」调系统 opener 打开讨论地址", Boolean(openedDiscussion), JSON.stringify(openedDiscussion ?? (await page.evaluate(() => window.__knOpenerCalls))));

  // 存为笔记：写 剪藏/HN：<标题>.md。
  const noteTitle = "HN：Latency trade-offs in connection pools";
  const savedFile = path.join(vault, "剪藏", `${noteTitle}.md`);
  const saveToastPromise = waitToast(page, "已存为笔记");
  await page.locator(".kn-hn-save").click();
  const saveToast = await saveToastPromise;
  check("点「存为笔记」给 toast：已存为笔记：HN：…（N 字）", Boolean(saveToast) && saveToast.includes(noteTitle) && /（\d+ 字）/.test(saveToast), saveToast ?? "");
  const savedReady = await waitFor(() => existsSync(savedFile), 8000);
  check("剪藏/HN：<标题>.md 已落盘", Boolean(savedReady), savedFile);
  const md = existsSync(savedFile) ? readFileSync(savedFile, "utf8") : "";
  check("笔记 frontmatter 带 title / source / tags（含 剪藏）", md.startsWith("---\n") && md.includes(`title: ${JSON.stringify(noteTitle)}`) && md.includes(`source: ${JSON.stringify(`${HN_BASE}/item?id=99000001`)}`) && /tags: \[[^\]]*剪藏/.test(md), md.slice(0, 220));
  check("笔记含标题、来源行与作者", md.includes(`# ${noteTitle}`) && md.includes(`> 来源：[Hacker News](${HN_BASE}/item?id=99000001)`) && md.includes("· 作者：@alice"));
  check("笔记含高信号评论、评论树与已删评论", md.includes("## 高信号评论") && md.includes("## 评论") && md.includes("- _[已删除]_") && md.includes("原讨论："));
  const savedBanner = await page.locator(".kn-hn-saved").innerText().catch(() => "");
  check("保存后给出「已存为笔记」条并带路径与「打开笔记」", savedBanner.includes(savedFile) && (await page.locator(".kn-hn-open-saved").count()) === 1, savedBanner);
  const indexed = await waitFor(async () => {
    const s = await appState(page);
    return Array.isArray(s.notes) && s.notes.some((n) => same(n.path, savedFile)) ? s : null;
  }, 8000);
  check("保存的 HN 笔记进入库索引", Boolean(indexed));

  // 「打开笔记」：关对话框并打开该笔记。
  await page.locator(".kn-hn-open-saved").click();
  const savedOpened = await waitFor(async () => {
    const s = await appState(page);
    return s.hnOpen === false && s.active && same(s.active, savedFile) ? s : null;
  }, 6000);
  check("点「打开笔记」关闭对话框并打开已存笔记", Boolean(savedOpened), (await appState(page)).active ?? "");

  // 重开：切到最高分、最新、Ask HN、Show HN。
  await openHnViaMore(page);
  await waitFor(async () => (await statusText(page)).startsWith("热帖 · 4 条"), 8000);
  await clickTab(page, "最高分");
  const bestStatus = await waitFor(async () => {
    const text = await statusText(page);
    return text.startsWith("最高分 · 2 条") ? text : null;
  }, 8000);
  check("切到最高分榜单：状态行「最高分 · 2 条」，列表 2 条", Boolean(bestStatus) && (await waitListCount(page, 2)) === 2, bestStatus ?? "");
  const bestTitles = await listTitles(page);
  check("最高分榜单按返回顺序显示 2 条", bestTitles[0] === "Ask HN: what latency numbers do you trust?" && bestTitles[1] === "Latency trade-offs in connection pools", bestTitles.join(" | "));
  check("切榜单后详情区清空", (await page.locator(".kn-hn-detail").count()) === 0 && (await page.locator(".kn-hn-detail-empty").count()) === 1);

  await clickTab(page, "最新");
  const newStatus = await waitFor(async () => {
    const text = await statusText(page);
    return text.startsWith("最新 · 1 条") ? text : null;
  }, 8000);
  check("切到最新榜单：状态行「最新 · 1 条」", Boolean(newStatus) && (await waitListCount(page, 1)) === 1, newStatus ?? "");

  await clickTab(page, "Ask HN");
  const askStatus = await waitFor(async () => {
    const text = await statusText(page);
    return text.startsWith("Ask HN · 1 条") ? text : null;
  }, 8000);
  check("切到 Ask HN 榜单：状态行「Ask HN · 1 条」", Boolean(askStatus) && (await waitListCount(page, 1)) === 1, askStatus ?? "");
  await page.locator(".kn-hn-item").first().click();
  const selfReady = await waitFor(async () => (await page.locator(".kn-hn-detail").count()) === 1, 8000);
  const selfText = await page.locator(".kn-hn-selftext .kn-hn-story-text").innerText().catch(() => "");
  check("自帖详情显示帖子正文（实体解码 + 段落保留）", Boolean(selfReady) && selfText.includes("I benchmarked & found something odd in our pool.") && selfText.includes("Second paragraph."), selfText);
  check("自帖不显示「打开原文」与原文域名", (await page.locator(".kn-hn-open-original").count()) === 0 && (await page.locator(".kn-hn-origin").count()) === 0);
  const askBest = await page.locator(".kn-hn-best-item").evaluateAll((els) => els.map((el) => el.getAttribute("data-best-id")));
  check("自帖的高信号评论含 OP 作者并带 is-op", askBest.includes("99000201") && (await page.locator('.kn-hn-best-item[data-best-id="99000201"]').getAttribute("class"))?.includes("is-op"), JSON.stringify(askBest));
  check("自帖详情元信息写「自帖」而非域名", (await page.locator(".kn-hn-detail-meta").innerText()).includes("自帖"), await page.locator(".kn-hn-detail-meta").innerText().catch(() => ""));

  await clickTab(page, "Show HN");
  const showStatus = await waitFor(async () => {
    const text = await statusText(page);
    return text.startsWith("Show HN · 1 条") ? text : null;
  }, 8000);
  const showTitles = await waitFor(async () => {
    const list = await listTitles(page);
    return list[0] === "Show HN: my latency profiler" ? list : null;
  }, 8000);
  check("切到 Show HN 榜单：状态行「Show HN · 1 条」与条目标题", Boolean(showStatus) && Boolean(showTitles), showStatus ?? "");

  // 刷新：重新拉当前榜单。
  const hitsBeforeRefresh = hits.filter((h) => h === "/v0/showstories.json").length;
  const refreshDone = waitFor(async () => {
    const busy = await page.locator(".kn-hn-refresh").isDisabled().catch(() => false);
    const ok = await statusText(page).then((t) => t.startsWith("Show HN · 1 条"));
    return !busy && ok && hits.filter((h) => h === "/v0/showstories.json").length > hitsBeforeRefresh;
  }, 8000);
  await page.locator(".kn-hn-refresh").click();
  const refreshed = await refreshDone;
  check("点刷新重新拉当前榜单（假源收到新的 showstories 请求）", Boolean(refreshed), `hits=${hits.filter((h) => h === "/v0/showstories.json").length}`);

  // 错误与恢复：把端点指向拒绝连接的端口，刷新应显示错误行；恢复端点后刷新应重新出列表。
  await page.evaluate(() => window.__kn.hn.setEndpoints("http://127.0.0.1:1/v0", "https://news.ycombinator.com/item?id="));
  await page.locator(".kn-hn-refresh").click();
  const errorRow = await waitFor(async () => {
    const visible = await page.locator(".kn-dialog-error.kn-hn-error").isVisible().catch(() => false);
    const text = await page.locator(".kn-dialog-error.kn-hn-error").innerText().catch(() => "");
    return visible && text.includes("榜单加载失败") ? text : null;
  }, 12000);
  check("榜单拉取失败时显示中文错误行并保持可用", Boolean(errorRow) && (await statusText(page)).includes("榜单加载失败"), errorRow ?? "");
  // 恢复假源（webBase 传空会触发 Rust 端校验「webBase 不能为空」，所以一并传回）。
  await page.evaluate((base) => window.__kn.hn.setEndpoints(`${base}/v0`, `${base}/item?id=`), HN_BASE);
  await page.locator(".kn-hn-refresh").click();
  const recovered = await waitFor(async () => {
    const errGone = (await page.locator(".kn-dialog-error.kn-hn-error").count()) === 0;
    const items = await page.locator(".kn-hn-item").count();
    return errGone && items === 1 ? items : null;
  }, 12000);
  check("端点恢复后点刷新，错误行消失并重新显示榜单", Boolean(recovered));

  // 关闭方式：Esc、遮罩、关闭按钮。
  await page.keyboard.press("Escape");
  await dialogGone(page);
  check("按 Esc 关闭 Hacker News 精读", (await appState(page)).hnOpen === false);
  await openHnViaMore(page);
  await waitFor(async () => (await page.locator(".kn-dialog.kn-hn").isVisible().catch(() => false)), 4000);
  // 遮罩四角被窗口 resize 手柄盖住（.kn-resize-NorthWest 等），直接派发一个 target 为遮罩本身的
  // mousedown，验证 React onMouseDown 里 event.target === event.currentTarget 的关闭分支。
  await page.evaluate(() => {
    const backdrop = document.querySelector(".kn-dialog-backdrop");
    backdrop.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  });
  await dialogGone(page);
  check("点遮罩关闭 Hacker News 精读", (await appState(page)).hnOpen === false);
  await openHnViaMore(page);
  await page.locator(".kn-hn-close").click();
  await dialogGone(page);
  check("点关闭按钮关闭 Hacker News 精读", (await appState(page)).hnOpen === false);

  // 网络与错误。
  const externalHn = externalRequests.filter((u) => /hacker-news|ycombinator|algolia/i.test(u));
  check("全程没有访问真实 Hacker News 主机（只连本机假 Firebase）", externalHn.length === 0, externalHn.slice(0, 3).join(" ; "));
  check("全程没有向外部主机发请求（只连本机假源与 IPC / 调试端口）", externalRequests.length === 0, externalRequests.slice(0, 3).join(" ; "));
  check("全程没有控制台错误", consoleErrors.length === 0, consoleErrors.slice(0, 5).join(" | "));

  writeFileSync(
    path.join(reports, "hn-accept.json"),
    JSON.stringify({ when: new Date().toISOString(), results, externalRequests, consoleErrors, hits: hits.slice(0, 200) }, null, 2),
    "utf8",
  );
}

main()
  .catch(async (err) => {
    check("验收过程没有抛错", false, String(err?.stack ?? err));
    writeFileSync(
      path.join(reports, "hn-accept.json"),
      JSON.stringify({ when: new Date().toISOString(), results, error: String(err?.stack ?? err) }, null, 2),
      "utf8",
    );
  })
  .finally(async () => {
    if (httpServer) {
      await new Promise((resolve) => httpServer.close(() => resolve()));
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
    console.log(`\nhn-accept：通过 ${passed}/${results.length}`);
    process.exit(passed === results.length ? 0 : 1);
  });
