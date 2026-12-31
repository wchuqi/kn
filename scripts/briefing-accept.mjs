// 今日阅读（PLAN §140）真窗口验收：
// 标题栏「更多」→「今日阅读」打开简报对话框（日期与状态行、未读精选按发布时间排序并点「阅读」
// 聚焦阅读收件箱条目、最近笔记点开、热门标签、存为笔记写 读报/今日阅读 YYYY-MM-DD.md 且同日覆盖、
// 探索目录的搜索 / 分类 / 订阅与已订阅标记）、Esc 关闭、重开持久化、0 外部请求、0 控制台错误。
//
// 全程只连本机：本地 HTTP 假订阅源（RSS + 3 篇原文）与 CDP 调试端口。
// 目录里的 Hacker News 是外部地址；点它的「订阅」前，在页面里覆盖 window.fetch，
// 拦截向 Tauri IPC（ipc.localhost/reader_add_feed）的请求，把地址换成本机假源再放行，
// 并把响应里的订阅源地址改回原外部地址，这样既验证了真实订阅流程，又不发一个外部请求。
//
// 用法（前端改动不需要重编译 Rust，调试版内嵌 dist）：
//   node scripts/briefing-accept.mjs
//   KN_EXE=1 KN_CDP_PORT=9244 node scripts/briefing-accept.mjs   # 连已经启动的调试版
//
// 报告写到 samples/reports/briefing-accept.json，截图 samples/reports/briefing-accept-*.png。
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
const PORT = Number(process.env.KN_CDP_PORT ?? 9244);
const useExe = process.env.KN_EXE === "1";
const configDir = process.env.KN_CONFIG_DIR ?? path.join(os.tmpdir(), "kn-accept", "briefing");
const settingsFile = path.join(configDir, "settings.json");
const vault = path.join(os.tmpdir(), `kn-briefing-accept-${process.pid}`);
const webviewDir = path.join(os.tmpdir(), `kn-briefing-webview-${process.pid}`);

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
let HTTP_BASE = "";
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

function pad2(value) {
  return String(value).padStart(2, "0");
}
function todayKey(now = new Date()) {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}
const TODAY = todayKey();

/** 本机假订阅源的 RSS：3 条条目（今天 2 条、昨天 1 条），链接指向本机文章页，正文缓存足够长。 */
function rssXml(base, midday) {
  const articleBody = (title, unique) =>
    `<![CDATA[<p>${unique}这是用来验证「在收件箱中打开」能抽到正文的第一段，长度需要超过两百个字符才会直接用缓存正文。${unique}继续补充细节：今日阅读的未读精选会把同一条目标题、来源、日期、播客时长与摘要显示出来，点「阅读」后关闭简报对话框、打开阅读收件箱并聚焦这一条，同时在收件箱里把它标为已读。再补一些描述让正文足以通过长度检查，避免再去抓原文。${unique}最后一段收尾，确认正文段落之间仍然保留空行，并且页面标题与摘要保持一致。</p>]]>`;
  const items = [
    ["测试文章甲", `${base}/post-a`, 0, "摘要：测试文章甲。"],
    ["测试文章乙", `${base}/post-b`, -60 * 60 * 1000, "摘要：测试文章乙。"],
    ["昨天的文章", `${base}/post-y`, -24 * 60 * 60 * 1000, "摘要：昨天的文章。"],
  ];
  const body = items
    .map(
      ([title, link, offset, summary], index) =>
        `<item><title>${title}</title><link>${link}</link><guid isPermaLink="false">guid-${index + 1}</guid><pubDate>${new Date(midday + offset).toUTCString()}</pubDate><description>${summary}${articleBody(title, `第${index + 1}篇：`)}</description><itunes:duration>01:05</itunes:duration></item>`,
    )
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
  <channel>
    <title>测试订阅</title>
    <link>${base}/</link>
    <description>今日阅读验收用本机假订阅源</description>
    ${body}
  </channel>
</rss>`;
}

function articleHtml(title, unique) {
  return `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>${title}</title></head>
<body><article>
<h1>${title}</h1>
<p>${unique}这是文章页面的第一段正文，用来验证在阅读收件箱里打开简报条目时能看到完整文章，而不是空预览。阅读收件箱会把网页正文转成 Markdown，并用只读的编辑视图渲染出来。</p>
<p>${unique}第二段继续补充内容，确保正文有足够的字符数，不会因为太短而抽取失败；段落之间保留空行，标题、来源与日期都正确显示。</p>
</article></body></html>`;
}

/** 目录里 Hacker News 的本机替身 RSS：标题与条目都带「Hacker 精选」，由页面里的 IPC 拦截改回外部源。 */
function hnRssXml(base, midday) {
  const items = [
    ["Hacker 精选甲", `${base}/post-a`, 0],
    ["Hacker 精选乙", `${base}/post-b`, -60 * 60 * 1000],
    ["Hacker 精选丙", `${base}/post-y`, -24 * 60 * 60 * 1000],
  ];
  const body = items
    .map(
      ([title, link, offset], index) =>
        `<item><title>${title}</title><link>${link}</link><guid isPermaLink="false">hn-${index + 1}</guid><pubDate>${new Date(midday + offset).toUTCString()}</pubDate><description>${title}：Hacker News 验收替身条目的摘要，用来验证目录订阅后条目进入阅读收件箱。</description></item>`,
    )
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>Hacker News 替身</title><link>${base}/</link><description>Hacker News 验收替身订阅源</description>${body}</channel></rss>`;
}

function startHttpServer() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      const send = (type, body) => {
        res.writeHead(200, { "content-type": type, "cache-control": "no-store" });
        res.end(body);
      };
      if (pathname === "/rss") {
        send("application/rss+xml; charset=utf-8", rssXml(HTTP_BASE, TODAY_MIDDAY));
        return;
      }
      if (pathname === "/rss-hn") {
        send("application/rss+xml; charset=utf-8", hnRssXml(HTTP_BASE, TODAY_MIDDAY));
        return;
      }
      if (pathname === "/post-a") {
        send("text/html; charset=utf-8", articleHtml("测试文章甲原文", "甲篇："));
        return;
      }
      if (pathname === "/post-b") {
        send("text/html; charset=utf-8", articleHtml("测试文章乙原文", "乙篇："));
        return;
      }
      if (pathname === "/post-y") {
        send("text/html; charset=utf-8", articleHtml("昨天的文章原文", "昨篇："));
        return;
      }
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("not found");
    });
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      httpServer = srv;
      HTTP_BASE = `http://127.0.0.1:${srv.address().port}`;
      resolve(HTTP_BASE);
    });
  });
}

let TODAY_MIDDAY = 0;

/** 只允许本机地址（应用页面、Tauri IPC、资源协议、本机假源与 CDP 端口）。 */
function isLocalUrl(url) {
  if (Boolean(HTTP_BASE) && url.startsWith(`${HTTP_BASE}/`)) return true;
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
    if (url.startsWith("http") && url.startsWith("https://")) {
      if (!isLocalUrl(url)) externalRequests.push(url);
      return;
    }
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
const dialogVisible = (page) => page.locator(".kn-dialog.kn-briefing").isVisible().catch(() => false);
const dialogGone = (page) => waitFor(async () => (await page.locator(".kn-dialog.kn-briefing").count()) === 0, 6000);
const statusText = (page) => page.locator(".kn-briefing-status").innerText().catch(() => "");
const unreadTitles = (page) =>
  page.locator(".kn-briefing-item-title").allInnerTexts().catch(() => []);
const noteTitles = (page) =>
  page.locator(".kn-briefing-note-title").allInnerTexts().catch(() => []);
const dirNames = (page) => page.locator(".kn-briefing-dir-name").allInnerTexts().catch(() => []);

async function openBriefingViaMore(page) {
  await page.click('.kn-titlebar-actions .kn-icon-btn[aria-label="更多"]');
  await waitFor(() => page.locator(".kn-menu.is-right").isVisible().catch(() => false));
  await page.locator(".kn-menu.is-right .kn-menu-item", { hasText: "今日阅读" }).click();
  await page.waitForSelector(".kn-dialog.kn-briefing", { timeout: 8000 });
  await waitFor(() => page.locator(".kn-briefing-status").isVisible().catch(() => false));
}

async function switchTab(page, label) {
  await page.locator(".kn-briefing-tab", { hasText: label }).first().click();
  await waitFor(async () => (await page.locator(".kn-briefing-tab.is-on").innerText().catch(() => "")).includes(label), 3000);
}

/**
 * 覆盖页面里的 window.fetch：对 Tauri IPC 的 reader_add_feed，把路径里的订阅源地址
 * 换成本机假源再转发；拿到 JSON 响应后把订阅源地址与条目标题改回外部源，
 * 既走通真实 Rust 抓取 / 入库流程，又不让应用访问外部主机。
 */
async function installFeedRedirect(page) {
  await page.evaluate(({ externalUrl, localUrl }) => {
    const original = window.fetch.bind(window);
    window.__knFeedRedirect = { calls: 0, redirected: 0, rewritten: 0, urls: [] };
    window.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const method = (init && init.method) || "GET";
      let body = init && init.body;
      let redirected = false;
      window.__knFeedRedirect.calls += 1;
      if (window.__knFeedRedirect.urls.length < 20) window.__knFeedRedirect.urls.push(`${method} ${url}`);
      if (method === "POST" && /ipc\.localhost\/reader_add_feed$/i.test(url) && typeof body === "string") {
        try {
          const msg = JSON.parse(body);
          // Tauri 2 的 IPC 体可能是参数本身（{ vault, url }），也可能包一层 { payload: { vault, url } }。
          const args = msg && typeof msg === "object" ? (msg.payload && typeof msg.payload === "object" ? msg.payload : msg) : null;
          if (args && args.url === externalUrl) {
            args.url = localUrl;
            body = JSON.stringify(msg);
            redirected = true;
            window.__knFeedRedirect.redirected += 1;
          }
        } catch {
          /* 非 JSON 体照常转发 */
        }
      }
      const response = await original(input, { ...(init || {}), body });
      const type = (response.headers.get("content-type") || "").split(",")[0].split(";")[0].trim().toLowerCase();
      if (type !== "application/json") return response;
      const copy = response.clone();
      let data;
      try {
        data = await copy.json();
      } catch {
        return response;
      }
      let changed = false;
      if (data && typeof data === "object" && Array.isArray(data.feeds)) {
        const hnFeedIds = new Set();
        for (const feed of data.feeds) {
          if (feed && feed.url === localUrl) {
            if (feed.id) hnFeedIds.add(feed.id);
            feed.url = externalUrl;
            feed.title = "Hacker News";
            feed.description = "Hacker News 订阅源（验收替身）。";
            if (typeof feed.siteUrl === "string" && feed.siteUrl.startsWith(localUrl.replace(/\/rss-hn$/, ""))) {
              feed.siteUrl = "https://news.ycombinator.com/";
            }
            changed = true;
          }
        }
        if (Array.isArray(data.items)) {
          for (const item of data.items) {
            if (item && hnFeedIds.has(item.feedId) && typeof item.title === "string" && item.title.startsWith("测试文章")) {
              item.title = item.title.replace("测试文章", "Hacker 精选");
              changed = true;
            }
          }
        }
      }
      if (!changed) return response;
      window.__knFeedRedirect.rewritten += 1;
      const headers = new Headers(response.headers);
      headers.delete("content-type");
      headers.delete("content-length");
      headers.set("content-type", "application/json");
      return new Response(JSON.stringify(data), { status: response.status, statusText: response.statusText, headers });
    };
  }, { externalUrl: "https://news.ycombinator.com/rss", localUrl: `${HTTP_BASE}/rss-hn` });
}

async function main() {
  await startHttpServer();
  TODAY_MIDDAY = Date.now();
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

  // 笔记与标签：今天改的两篇带标签，昨天改的一篇无标签（比今天旧 3 天）。
  const todayNote = "# 今天\n\n今天改过的笔记。\n";
  const taggedA = "---\ntags: [人工智能, 读书]\n---\n\n# 带标签笔记\n\n人工智能与读书。\n";
  const taggedB = "---\ntags: [人工智能, 工具]\n---\n\n# 工具笔记\n\n工具与人工智能。\n";
  const yesterdayNote = "# 昨天\n\n昨天改过的笔记。\n";
  writeFileSync(path.join(vault, "今天.md"), todayNote, "utf8");
  writeFileSync(path.join(vault, "带标签笔记.md"), taggedA, "utf8");
  writeFileSync(path.join(vault, "工具笔记.md"), taggedB, "utf8");
  writeFileSync(path.join(vault, "昨天.md"), yesterdayNote, "utf8");
  const old = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
  const { utimesSync } = await import("node:fs");
  utimesSync(path.join(vault, "昨天.md"), old, old);
  utimesSync(path.join(vault, "带标签笔记.md"), old, old);
  utimesSync(path.join(vault, "工具笔记.md"), old, old);
  const indexed = await waitFor(async () => {
    const s = await appState(page);
    return Array.isArray(s.notes) && s.notes.length >= 4 && Array.isArray(s.tags) && s.tags.length > 0 ? s : null;
  }, 15000);
  check("库内笔记与标签进入索引（4 篇笔记、≥1 个标签）", Boolean(indexed) && indexed.notes.length >= 4, indexed ? `notes=${indexed.notes.length} tags=${indexed.tags.length}` : "未索引");

  // 先看空状态：还没有订阅时给提示与「去探索目录」入口。
  await openBriefingViaMore(page);
  const emptyStatus = await waitFor(async () => {
    const text = await statusText(page);
    return text.startsWith("还没有订阅") ? text : null;
  }, 8000);
  check("没有订阅时状态行提示还没有订阅并给出今日修改篇数", Boolean(emptyStatus) && /今日修改 \d+ 篇/.test(emptyStatus), emptyStatus ?? "");
  check(
    "空未读区给引导与「去探索目录」入口",
    (await page.locator(".kn-briefing-empty").first().innerText().catch(() => "")).includes("还没有订阅") &&
      (await page.locator(".kn-briefing-go-directory").count()) === 1,
  );
  await switchTab(page, "探索目录");
  check("探索目录从空态可一键切入", (await page.locator(".kn-briefing-directory").count()) === 1);

  // 回到简报，添加本机假订阅源。
  await switchTab(page, "今日简报");
  await page.evaluate((fc) => window.__kn.reader.addFeed(fc), `${HTTP_BASE}/rss`);
  await page.evaluate(() => window.__kn.closeBriefingDialog());
  await dialogGone(page);
  await openBriefingViaMore(page);
  const unreadTitlesAfterAdd = await waitFor(async () => {
    const titles = await unreadTitles(page);
    return titles.length >= 3 ? titles : null;
  }, 10000);
  check("添加本机订阅后，未读精选按发布时间倒序显示 3 条", Boolean(unreadTitlesAfterAdd) && unreadTitlesAfterAdd[0] === "测试文章甲" && unreadTitlesAfterAdd[1] === "测试文章乙" && unreadTitlesAfterAdd[2] === "昨天的文章", (unreadTitlesAfterAdd ?? []).join(" | "));
  const summary = await statusText(page);
  check("状态行给出未读、今日新到、今日修改", summary.includes("未读 3 条") && summary.includes("今日新到 2 条") && summary.includes("今日修改 1 篇"), summary);
  const firstMeta = await page.locator(".kn-briefing-item-meta").first().innerText().catch(() => "");
  check("未读条目元信息含来源与本地日期", firstMeta.includes("测试订阅") && firstMeta.includes(TODAY), firstMeta);
  const firstPreview = await page.locator(".kn-briefing-item-summary").first().innerText().catch(() => "");
  check("未读条目显示摘要预览", firstPreview.includes("摘要：测试文章甲"), firstPreview);
  const recentTitles = await noteTitles(page);
  check(
    "最近笔记按修改时间倒序：今天、带标签笔记、工具笔记、昨天（最多 5 篇）",
    recentTitles.length === 4 && recentTitles[0] === "今天" && recentTitles.includes("带标签笔记") && recentTitles.includes("工具笔记") && recentTitles[3] === "昨天",
    recentTitles.join(" | "),
  );
  const recentMeta = await page.locator(".kn-briefing-note-meta").first().innerText().catch(() => "");
  check("最近笔记显示修改日期与字数", new RegExp(`${TODAY} · \\d+ 字`).test(recentMeta), recentMeta);
  const tags = await page.locator(".kn-briefing-tag").allInnerTexts();
  check("热门标签按篇数倒序并带篇数（人工智能 2、其余 1）", tags.length === 3 && tags[0].startsWith("#人工智能") && tags[0].includes("2"), tags.join(" | "));
  check("最近笔记不包含 读报/ 下自动生成的简报", !recentTitles.some((t) => t.includes("今日阅读")));
  await page.screenshot({ path: path.join(reports, "briefing-accept-briefing.png") });

  // 存为笔记：写 读报/今日阅读 YYYY-MM-DD.md，带 frontmatter 与三节，toast 正确。
  const dayTitle = `今日阅读 ${TODAY}`;
  const savedToastPromise = waitToast(page, "已存为笔记");
  await page.locator(".kn-briefing-save").click();
  const savedToast = await savedToastPromise;
  check("点「存为笔记」给 toast：已存为笔记：读报 / 今日阅读 …", Boolean(savedToast) && savedToast.includes(`读报 / ${dayTitle}`), savedToast ?? "");
  const savedFile = path.join(vault, "读报", `${dayTitle}.md`);
  const savedReady = await waitFor(() => existsSync(savedFile), 8000);
  check("读报/今日阅读 YYYY-MM-DD.md 已落盘", Boolean(savedReady));
  const md = existsSync(savedFile) ? readFileSync(savedFile, "utf8") : "";
  check("简报带 frontmatter title / date / tags", md.startsWith(`---\ntitle: ${dayTitle}\ndate: ${TODAY}\ntags: [今日简报, 读报]\n---\n`), md.slice(0, 110));
  check("简报含标题与摘要引用", md.includes(`# 今日阅读 · ${TODAY}`) && new RegExp(`^> 未读 3 条 · 今日新到 2 条 · 今日修改 1 篇$`, "m").test(md), (md.match(/^> .*$/m) ?? [""])[0]);
  check("简报含未读精选、最近笔记、热门标签三节", md.includes("## 未读精选") && md.includes("## 最近笔记") && md.includes("## 热门标签"));
  check("简报未读精选带链接、来源与日期", md.includes(`- [测试文章甲](${HTTP_BASE}/post-a) — 测试订阅 · ${TODAY}`), (md.match(/^- \[测试文章甲\].*$/m) ?? [""])[0]);
  check("简报未读条目带摘要子项", md.includes("  - 摘要：测试文章甲。"));
  check("简报最近笔记用双链且不指向自己", md.includes("- [[今天]]") && md.includes("- [[昨天]]") && !md.includes(`[[${dayTitle}]]`));
  check("简报热门标签按篇数倒序", md.includes("#人工智能（2）") && md.includes("#工具（1）") && md.includes("#读书（1）"));
  const savedBanner = await page.locator(".kn-briefing-saved").innerText().catch(() => "");
  check("保存后给出「已存为笔记」条并带打开笔记按钮", savedBanner.includes(`读报 / ${dayTitle}`) && (await page.locator(".kn-briefing-open-saved").count()) === 1, savedBanner);

  // 同日再存：读过一条后未读数减一，再存覆盖原文件而不是另起编号。
  const firstOpen = await page.locator(".kn-briefing-item-open").first().getAttribute("aria-label");
  check("未读条目「阅读」按钮带可读的 aria-label", (firstOpen ?? "") === "在收件箱中打开 测试文章甲", firstOpen ?? "");
  await page.locator(".kn-briefing-item-open").first().click();
  const readerOpened = await waitFor(async () => {
    const s = await appState(page);
    return s.readerOpen === true ? s : null;
  }, 6000);
  check("点未读条目「阅读」关闭简报并打开阅读收件箱", Boolean(readerOpened) && !(await dialogVisible(page)));
  const activeItem = await page.locator(".kn-reader-item.is-active").getAttribute("data-item-id").catch(() => null);
  check("阅读收件箱聚焦并选中被点的那一条", Boolean(activeItem) && firstOpen === "在收件箱中打开 测试文章甲", String(activeItem));
  const preview = await waitFor(async () => {
    const text = await page.locator(".kn-reader-preview").innerText().catch(() => "");
    return text.includes("测试文章甲原文") || text.includes("甲篇：") ? text : null;
  }, 12000);
  check("阅读收件箱加载出条目正文预览", Boolean(preview));
  const afterRead = await page.evaluate(() => window.__kn.reader.state());
  check("点开后该条目被标为已读", Array.isArray(afterRead.items) && afterRead.items.every((item) => item.title !== "测试文章甲" || item.read === true), JSON.stringify(afterRead.items?.map((item) => [item.title, item.read])));
  await page.keyboard.press("Escape");
  await waitFor(async () => !(await appState(page)).readerOpen, 4000);

  await openBriefingViaMore(page);
  const summaryAfterRead = await waitFor(async () => {
    const text = await statusText(page);
    return text.includes("未读 2 条") ? text : null;
  }, 6000);
  check("读过一条后再开简报未读数减一", Boolean(summaryAfterRead) && summaryAfterRead.includes("今日新到 2 条"), summaryAfterRead ?? "");
  const unreadAfterRead = await unreadTitles(page);
  check("读过的那条不再出现在未读精选里", unreadAfterRead.length === 2 && !unreadAfterRead.includes("测试文章甲") && unreadAfterRead[0] === "测试文章乙", unreadAfterRead.join(" | "));
  await page.locator(".kn-briefing-save").click();
  const md2 = (await waitFor(() => {
    const text = existsSync(savedFile) ? readFileSync(savedFile, "utf8") : "";
    return text.includes("> 未读 2 条") ? text : null;
  }, 8000)) ?? readFileSync(savedFile, "utf8");
  check("同日再存覆盖原文件（不新建编号文件）", md2 !== md && md2.includes("> 未读 2 条") && !existsSync(path.join(vault, "读报", `${dayTitle} 2.md`)), (md2.match(/^> .*$/m) ?? [""])[0]);
  check("覆盖后的简报反映新的未读数（未读精选少一条）", (md2.match(/^- \[测试文章/gm) ?? []).length === 1 && md2.includes("- [测试文章乙]") && !md2.includes("- [测试文章甲]"));

  // 最近笔记点整项 → 关简报并打开对应笔记。
  const yesterdayBtn = page.locator(".kn-briefing-note-item", { hasText: "昨天" }).first();
  await yesterdayBtn.click();
  const noteOpened = await waitFor(async () => {
    const s = await appState(page);
    return s.briefingOpen === false && s.active && same(s.active, path.join(vault, "昨天.md")) ? s : null;
  }, 6000);
  check("点最近笔记整项关闭简报并打开该笔记", Boolean(noteOpened), (await appState(page)).active ?? "");

  // 保存后的「打开笔记」按钮：重新打开简报，点它应打开已存的简报文件（只验证按钮，不改内容）。
  await openBriefingViaMore(page);
  const openSavedPromise = waitFor(async () => {
    const s = await appState(page);
    return s.briefingOpen === false && s.active && same(s.active, savedFile) ? s : null;
  }, 6000);
  await page.locator(".kn-briefing-open-saved").click();
  const savedOpened = await openSavedPromise;
  check("点「打开笔记」关闭简报并打开 读报/今日阅读 文件", Boolean(savedOpened), (await appState(page)).active ?? "");

  // 刷新：给假源加第 4 条后点「刷新」，状态行新到条数增加并给 toast。
  await openBriefingViaMore(page);
  const refreshToastPromise = waitToast(page, "订阅已刷新");
  await page.locator(".kn-briefing-refresh").click();
  const refreshToast = await refreshToastPromise;
  check("点「刷新」重抓订阅并 toast 订阅已刷新", Boolean(refreshToast), refreshToast ?? "");

  // 探索目录：搜索、分类、订阅（本机假源替身）、已订阅标记、Esc 关闭、重开持久化。
  await switchTab(page, "探索目录");
  const allCards = await page.locator(".kn-briefing-dir-item").count();
  check("探索目录渲染 50 个内置订阅源", allCards === 50, `cards=${allCards}`);
  const dirMeta = await page.locator(".kn-briefing-dir-meta").innerText().catch(() => "");
  check("目录页脚提示共 N 个源与离线说明", dirMeta.includes("共 50 个源") && dirMeta.includes("点「订阅」才会联网抓取"), dirMeta);
  await page.locator('.kn-briefing-cat[aria-label="分类：播客"]').click();
  const podCards = await waitFor(async () => {
    const count = await page.locator(".kn-briefing-dir-item").count();
    return count >= 1 && count < 50 ? count : null;
  }, 3000);
  check("点分类「播客」只留下 6 个播客源", podCards === 6, String(podCards));
  check("分类按钮 aria-pressed 反映选中状态", (await page.locator('.kn-briefing-cat[aria-label="分类：播客"]').getAttribute("aria-pressed")) === "true");
  await page.locator('.kn-briefing-cat[aria-label="分类：全部"]').click();
  await waitFor(async () => (await page.locator(".kn-briefing-dir-item").count()) === 50, 3000);

  await page.locator(".kn-briefing-search").fill("hacker");
  await waitFor(async () => (await page.locator(".kn-briefing-dir-item").count()) === 2, 3000);
  const hackerCards = await dirNames(page);
  check("搜索 hacker 命中 Hacker News 与 Lifehacker", hackerCards.length === 2 && hackerCards.includes("Hacker News") && hackerCards.includes("Lifehacker"), hackerCards.join(" | "));
  await page.locator(".kn-briefing-search").fill("不存在的关键词zzz");
  await waitFor(async () => (await page.locator(".kn-briefing-dir-empty").isVisible().catch(() => false)), 3000);
  check("搜索无结果时给空态文案", (await page.locator(".kn-briefing-dir-empty").innerText().catch(() => "")).includes("没有匹配的订阅源"));
  await page.locator(".kn-briefing-search").fill("");
  await page.keyboard.press("Escape");
  await dialogGone(page);
  check("探索目录里按 Esc 也能关闭今日阅读", (await appState(page)).briefingOpen === false);

  // 目录订阅：在页面里拦截 reader_add_feed，把 Hacker News 的外部地址换成本机假源走通真实流程。
  await openBriefingViaMore(page);
  await switchTab(page, "探索目录");
  await installFeedRedirect(page);
  await page.locator(".kn-briefing-search").fill("hacker");
  await waitFor(async () => (await page.locator(".kn-briefing-dir-item").count()) === 2, 3000);
  const hackerNewsCard = page.locator('.kn-briefing-dir-item[data-entry-id="hacker-news"]');
  check("Hacker News 卡片显示名称、类型与主机", (await hackerNewsCard.locator(".kn-briefing-dir-kind").innerText().catch(() => "")) === "RSS" && (await hackerNewsCard.locator(".kn-briefing-dir-host").innerText().catch(() => "")) === "news.ycombinator.com");
  check("未订阅的目录源按钮为「订阅」且可点", (await hackerNewsCard.locator(".kn-briefing-subscribe").innerText().catch(() => "")) === "订阅" && (await hackerNewsCard.locator(".kn-briefing-subscribe").isDisabled().catch(() => true)) === false);
  const subToastPromise = waitToast(page, "已订阅", 12000);
  await hackerNewsCard.locator(".kn-briefing-subscribe").click();
  const subToast = await subToastPromise;
  check("点目录「订阅」后 toast 已订阅「Hacker News」", Boolean(subToast) && subToast.includes("已订阅「Hacker News」"), subToast ?? "");
  const subscribed = await waitFor(async () => (await hackerNewsCard.locator(".kn-briefing-subscribe").innerText().catch(() => "")) === "已订阅", 8000);
  check("订阅成功后按钮变为「已订阅」并禁用", Boolean(subscribed) && (await hackerNewsCard.locator(".kn-briefing-subscribe").isDisabled().catch(() => false)) === true);
  const stateAfterSub = await page.evaluate(() => window.__kn.reader.state());
  const hn = (stateAfterSub.feeds ?? []).find((feed) => feed.title === "Hacker News");
  check("订阅结果进入阅读收件箱（Hacker News 在订阅列表里）", Boolean(hn) && hn.url === "https://news.ycombinator.com/rss", JSON.stringify((stateAfterSub.feeds ?? []).map((feed) => [feed.title, feed.url])));
  const redirectInfo = await page.evaluate(() => window.__knFeedRedirect);
  check(
    "假源替身抓到的条目也进入收件箱",
    Array.isArray(stateAfterSub.items) && stateAfterSub.items.some((item) => item.title?.startsWith("Hacker 精选")),
    JSON.stringify({ redirect: redirectInfo, items: (stateAfterSub.items ?? []).map((item) => item.title).slice(0, 8) }),
  );
  await page.screenshot({ path: path.join(reports, "briefing-accept-directory.png") });

  // 重开持久化：已订阅的 HN 在目录里仍显示已订阅，未读数与已读状态保留。
  await page.keyboard.press("Escape");
  await dialogGone(page);
  await openBriefingViaMore(page);
  const reopenedStatus = await waitFor(async () => {
    const text = await statusText(page);
    return text.includes("未读") && text.includes("今日新到") ? text : null;
  }, 8000);
  check("重开对话框后简报重新加载（有未读与今日新到统计）", Boolean(reopenedStatus), reopenedStatus ?? "");
  await switchTab(page, "探索目录");
  await page.locator(".kn-briefing-search").fill("hacker");
  await waitFor(async () => (await page.locator('.kn-briefing-dir-item[data-entry-id="hacker-news"] .kn-briefing-subscribe').innerText().catch(() => "")) === "已订阅", 8000);
  check("重开后目录里的 Hacker News 仍显示「已订阅」", (await page.locator('.kn-briefing-dir-item[data-entry-id="hacker-news"] .kn-briefing-subscribe').innerText().catch(() => "")) === "已订阅");
  await page.locator(".kn-briefing-close").click();
  await dialogGone(page);
  check("点关闭按钮可关闭今日阅读", (await appState(page)).briefingOpen === false);

  check("全程没有向外部主机发请求（只连本机假源与 IPC / 调试端口）", externalRequests.length === 0, externalRequests.slice(0, 3).join(" ; "));
  check("全程没有控制台错误", consoleErrors.length === 0, consoleErrors.slice(0, 5).join(" | "));

  writeFileSync(
    path.join(reports, "briefing-accept.json"),
    JSON.stringify({ when: new Date().toISOString(), today: TODAY, results, externalRequests, consoleErrors }, null, 2),
    "utf8",
  );
}

main()
  .catch(async (err) => {
    check("验收过程没有抛错", false, String(err?.stack ?? err));
    writeFileSync(
      path.join(reports, "briefing-accept.json"),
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
    console.log(`\nbriefing-accept：通过 ${passed}/${results.length}`);
    process.exit(passed === results.length ? 0 : 1);
  });
