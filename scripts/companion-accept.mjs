// 原文引用的 AI 伴读（PLAN §143）真窗口验收：
// 阅读收件箱里打开一篇本机假订阅源里的原文 → 正文与「AI 伴读」栏出现并切出带编号的原文段落 →
// 未配置写作模型时给提示与「去 AI 设置」入口 → 配好本机假 OpenAI 流式接口后：
// 快捷提问 / Enter 发送 / 流式回答逐段出现 → [S1] 已验证可点、[S9] 标未核实且禁用 →
// 点已验证引用在正文里定位并高亮 .kn-companion-hit → 多轮提问带历史 →
// 停止生成保留已写出的半截并标「已停止生成。」→ 存为伴读笔记写 伴读/伴读 · 标题.md 并 toast、
// 打开已存笔记（关收件箱并打开文件）→ 出错时显示 401 报错与错误气泡 → 换一篇文章清空对话 →
// 折叠 / 展开 → 全部还原 AI 设置、0 外部请求、0 控制台错误。
//
// 全程只连本机：本地 HTTP 假源（RSS + 文章页）与本机假 OpenAI 服务（SSE 流式 /chat/completions），
// 外加 CDP 调试端口。不访问任何外部主机。
//
// 用法（前端改动不需要重编译 Rust，调试版内嵌 dist）：
//   node scripts/companion-accept.mjs
//   KN_EXE=1 KN_CDP_PORT=9245 node scripts/companion-accept.mjs   # 连已经启动的调试版
//
// 报告写到 samples/reports/companion-accept.json，截图 samples/reports/companion-accept-*.png。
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
const configDir = process.env.KN_CONFIG_DIR ?? path.join(os.tmpdir(), "kn-accept", "companion");
const settingsFile = path.join(configDir, "settings.json");
const vault = path.join(os.tmpdir(), `kn-companion-accept-${process.pid}`);
const webviewDir = path.join(os.tmpdir(), `kn-companion-webview-${process.pid}`);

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
let httpServer = null;
let aiServer = null;
let HTTP_BASE = "";
let AI_BASE = "";
let previousAi = null;
const consoleErrors = [];
const externalRequests = [];
const aiRequests = [];
let aiMode = "ok";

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

/** 第一篇原文的两段正文（>200 字符，打开时直接用 RSS 缓存正文，不再抓原文页）。 */
function articleOneBody() {
  return [
    "<p>第一段：离线索引每五分钟刷新一次，这是第一段独有的正文，用来验证引用定位与正文高亮。ALPHA-MARK。继续补充细节让这一段足够长，确保阅读收件箱打开条目时直接使用缓存正文，而不是回到原文页重新抽取。再补一句收尾。</p>",
    "<p>第二段：增量同步只发送变更过的文件，这是第二段独有的正文，讨论缓存与增量同步。BETA-MARK。继续补充细节让段落长度更稳，段落之间保留空行，方便伴读切出独立的原文段落并编号。再补一句收尾。</p>",
    "<p>第三段：段落的编号上限是四十八段，讨论段落编号的上限与预算。GAMMA-MARK。继续补充细节让这一段也足够长，三段原文合计超过四百个字符。再补一句收尾。</p>",
  ].join("\n");
}
function articleTwoBody() {
  return [
    "<p>另一篇第一段：这篇讲的是导出与备份，这是这一篇独有的正文，用来验证换文章后伴读对话清空。OTHER-MARK。继续补充细节让这一段足够长，确保阅读收件箱打开条目时直接使用 RSS 缓存正文，而不是回到原文页重新抽取；再补一些说明，让这一段超过两百个字符。</p>",
    "<p>另一篇第二段：备份文件按日期分目录存放，导出的 Markdown 会保留 frontmatter 与双链，这是这一篇第二段独有的正文。再继续补充细节，让这一段也足够长，两段原文合计超过四百个字符，便于伴读切出独立编号段落并核对引用。THIS-IS-SECOND-MARK。</p>",
  ].join("\n");
}

function rssXml(base, midday) {
  const items = [
    ["伴读测试文章", `${base}/post-a`, 0, articleOneBody(), "第一段摘要：离线索引与增量同步。"],
    ["伴读第二篇文章", `${base}/post-b`, -60 * 60 * 1000, articleTwoBody(), "第二篇摘要：导出与备份。"],
  ];
  const body = items
    .map(
      ([title, link, offset, html, summary], index) =>
        `<item><title>${title}</title><link>${link}</link><guid isPermaLink="false">guid-${index + 1}</guid><pubDate>${new Date(midday + offset).toUTCString()}</pubDate><description>${summary}</description><content:encoded><![CDATA[${html}]]></content:encoded></item>`,
    )
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <title>伴读验收订阅</title>
    <link>${base}/</link>
    <description>伴读真窗口验收用本机假订阅源</description>
    ${body}
  </channel>
</rss>`;
}

function articleHtml(title, body) {
  return `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>${title}</title></head>
<body><article><h1>${title}</h1>${body}</article></body></html>`;
}

async function startHttpServer() {
  await new Promise((resolve, reject) => {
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
      if (pathname === "/post-a") {
        send("text/html; charset=utf-8", articleHtml("伴读测试文章原文", articleOneBody()));
        return;
      }
      if (pathname === "/post-b") {
        send("text/html; charset=utf-8", articleHtml("伴读第二篇文章原文", articleTwoBody()));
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

/** 本机假 OpenAI 流式服务：/v1/chat/completions，一次请求按测试轮次选脚本。 */
function companionReplyFor(turn) {
  if (aiMode === "401") return null;
  if (turn === 1) {
    return [
      "这篇原文的要点：",
      "第一段说离线索引每五分钟刷新一次 [S1]，",
      "第二段说增量同步只发送变更过的文件 [S2]，",
      "第三段说段落编号上限是四十八段 [S3]；",
      "另外还顺带提到一个编造的编号 [S9] 用来核对未核实提示。",
    ];
  }
  if (turn === 2) {
    return ["多轮追问的回答：上一轮已经问过要点，", "这一轮继续对照原文第一段 [S1] 作答。"];
  }
  if (aiMode === "slow-stop") {
    return [
      "慢速片段一：这段回答会慢慢写出来，[S1]。",
      "慢速片段二：写到一半会点停止，[S2]。",
      "慢速片段三：不应该被看到。",
      "慢速片段四：更不应该被看到。",
      "慢速片段五：仍然不应该出现。",
      "慢速片段六：最后一段。",
    ];
  }
  return ["这篇原文没有提到更多东西（不给引用）。"];
}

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
          if (aiMode === "401") {
            res.writeHead(401, { "content-type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ error: { message: "Incorrect API key provided" } }));
            return;
          }
          const turn = aiRequests.length;
          const secondArticle = record.messages.some((m) => typeof m?.content === "string" && m.content.includes("OTHER-MARK"));
          const parts = secondArticle && aiMode !== "slow-stop"
            ? [
                "第二篇要点：原文第一段讲导出与备份 [S1]，",
                "还编造了一个不存在的段落编号 [S9] 用来核对未核实提示。",
              ]
            : companionReplyFor(turn) ?? [];
          res.writeHead(200, {
            "content-type": "text/event-stream; charset=utf-8",
            "cache-control": "no-store",
            connection: "keep-alive",
          });
          const writePart = (text) => {
            res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text }, index: 0 }] })}\n\n`);
          };
          if (aiMode === "slow-stop") {
            let i = 0;
            const timer = setInterval(() => {
              if (res.destroyed) {
                clearInterval(timer);
                return;
              }
              if (i >= parts.length) {
                clearInterval(timer);
                res.write("data: [DONE]\n\n");
                res.end();
                return;
              }
              writePart(parts[i]);
              i += 1;
            }, 380);
            res.on("close", () => clearInterval(timer));
            return;
          }
          for (const part of parts) writePart(part);
          res.end("data: [DONE]\n\n");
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

/** 只允许本机地址（应用页面、Tauri IPC、资源协议、本机假源、假 OpenAI 与 CDP 端口）。 */
function isLocalUrl(url) {
  if (Boolean(HTTP_BASE) && url.startsWith(`${HTTP_BASE}/`)) return true;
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
const readerVisible = (page) => page.locator(".kn-dialog.kn-reader").isVisible().catch(() => false);
const readerGone = (page) => waitFor(async () => (await page.locator(".kn-dialog.kn-reader").count()) === 0, 6000);
const companionVisible = (page) => page.locator(".kn-companion").isVisible().catch(() => false);

async function openReaderViaMore(page) {
  await page.click('.kn-titlebar-actions .kn-icon-btn[aria-label="更多"]');
  await waitFor(() => page.locator(".kn-menu.is-right").isVisible().catch(() => false));
  await page.locator(".kn-menu.is-right .kn-menu-item", { hasText: "阅读收件箱" }).click();
  await page.waitForSelector(".kn-dialog.kn-reader", { timeout: 8000 });
}

const itemTitles = (page) => page.locator(".kn-reader-item-title").allInnerTexts().catch(() => []);

async function companionState(page) {
  return page.evaluate(() => {
    const root = document.querySelector(".kn-companion");
    if (!root) return null;
    const msgs = [...root.querySelectorAll(".kn-companion-msg")].map((m) => ({
      role: m.getAttribute("data-role"),
      streaming: m.classList.contains("is-streaming"),
      error: m.querySelector(".kn-companion-msg-error")?.textContent ?? null,
      text: m.querySelector(".kn-companion-answer")?.textContent ?? m.querySelector(".kn-companion-text")?.textContent ?? "",
      cites: [...m.querySelectorAll(".kn-companion-cite")].map((c) => ({
        key: c.textContent ?? "",
        unverified: c.classList.contains("is-unverified"),
        disabled: c.disabled === true,
        focused: c.classList.contains("is-focused"),
        label: c.getAttribute("aria-label"),
      })),
      saved: Boolean(m.querySelector(".kn-companion-round-saved")),
    }));
    return {
      collapsed: root.classList.contains("is-collapsed"),
      sourceKey: root.getAttribute("data-source-key"),
      badge: root.querySelector(".kn-companion-badge")?.textContent ?? "",
      hint: root.querySelector(".kn-companion-hint")?.textContent ?? "",
      askError: root.querySelector(".kn-dialog-error.kn-companion-error")?.textContent ?? "",
      msgs,
      savedBanner: root.querySelector(".kn-companion-saved")?.textContent ?? "",
      hasSettingsBtn: Boolean(root.querySelector(".kn-companion-settings")),
    };
  });
}

async function openFirstItem(page) {
  await page.locator(".kn-reader-item", { hasText: "伴读测试文章" }).first().click();
  await waitFor(async () => (await page.locator(".kn-reader-preview").innerText().catch(() => "")).includes("ALPHA-MARK"), 15000);
  await waitFor(async () => (await companionVisible(page)) && Boolean(await companionState(page)), 8000);
}

async function askViaInput(page, text) {
  await page.fill('.kn-companion-input[aria-label="向伴读提问"]', text);
  await page.press('.kn-companion-input[aria-label="向伴读提问"]', "Enter");
}

async function waitReplyIdle(page, timeout = 15000) {
  return waitFor(async () => {
    const st = await companionState(page);
    if (!st || st.msgs.length === 0) return null;
    const last = st.msgs[st.msgs.length - 1];
    return last.role === "reply" && !last.streaming ? st : null;
  }, timeout);
}

async function main() {
  await startHttpServer();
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
    return s.phase === "ready" && same(s.vault, vault) ? s : null;
  }, 25000);
  check("打开验收库", Boolean(opened));

  // 清空 AI 设置（模拟还没配置写作模型）：先记下原来的配置，结束还原。
  previousAi = await page.evaluate(() => window.__kn.ai.state());
  await page.evaluate(
    ({ baseUrl }) =>
      window.__kn.ai.settings(
        {
          text: { baseUrl: "", model: "" },
          image: { baseUrl: "", model: "" },
          translateEngine: "ai",
        },
        { text: "", image: "" },
      ),
    { baseUrl: "" },
  );
  await waitFor(async () => {
    const s = await appState(page);
    return !s.ai.text.baseUrl.trim() && !s.ai.text.model.trim();
  }, 4000);

  // 添加本机假订阅源（摘要短、content:encoded 长正文），两条都进收件箱。
  TODAY_MIDDAY = Date.now();
  const added = await page.evaluate((fc) => window.__kn.reader.addFeed(fc), `${HTTP_BASE}/rss`);
  check("添加本机假订阅源并抓到 2 条带正文的条目", Array.isArray(added.items) && added.items.length === 2 && added.items.every((item) => (item.content ?? "").length > 200), `items=${(added.items ?? []).length}`);
  const one = added.items.find((item) => item.title === "伴读测试文章");
  check("RSS 的 <content:encoded> 转成 Markdown 正文缓存（>200 字符）", Boolean(one) && one.content.includes("ALPHA-MARK") && one.content.includes("BETA-MARK") && one.content.includes("GAMMA-MARK"), (one?.content ?? "").slice(0, 80));
  await page.evaluate((feedId) => window.__kn.reader.refresh(feedId), added.feeds?.[0]?.id ?? null);

  // 打开阅读收件箱，点第一篇 → 正文预览与伴读栏出现。
  await openReaderViaMore(page);
  await waitFor(async () => (await itemTitles(page)).length === 2, 10000);
  check("阅读收件箱列出 2 条订阅条目", (await itemTitles(page)).includes("伴读测试文章") && (await itemTitles(page)).includes("伴读第二篇文章"));
  await openFirstItem(page);
  check("点条目后正文预览显示原文", (await page.locator(".kn-reader-preview").innerText().catch(() => "")).includes("ALPHA-MARK"));
  const comp0 = await companionState(page);
  check("正文下出现「AI 伴读」栏且默认为展开", Boolean(comp0) && !comp0.collapsed && (await page.locator('.kn-companion[aria-label="AI 伴读"]').count()) === 1);
  check("伴读徽标显示切出的原文段落数（原文引用 · N 段）", Boolean(comp0) && /^原文引用 · \d+ 段$/.test(comp0.badge.trim()) && Number(comp0.badge.match(/\d+/)?.[0] ?? 0) >= 3, comp0?.badge ?? "");
  check("未配置写作模型时状态行提示未配置", Boolean(comp0) && comp0.hint.includes("还没配置写作模型"), comp0?.hint ?? "");
  check("未配置写作模型时给「去 AI 设置」入口", Boolean(comp0) && comp0.hasSettingsBtn && (await page.locator('.kn-companion-settings[aria-label="去 AI 设置"]').count()) === 1);
  check("快捷提问组有 5 个按钮", (await page.locator(".kn-companion-quick-btn").count()) === 5, JSON.stringify(await page.locator(".kn-companion-quick-btn").allInnerTexts().catch(() => [])));
  check("提问输入框与发送按钮存在，空输入时禁点", (await page.locator('.kn-companion-input[aria-label="向伴读提问"]').count()) === 1 && (await page.locator('.kn-companion-ask[aria-label="发送伴读提问"]').isDisabled().catch(() => false)) === true);

  // 未配置时点快捷提问 → 错误提示，不发请求。
  const reqsBefore = aiRequests.length;
  await page.locator(".kn-companion-quick-btn").first().click();
  const unconfiguredErr = await waitFor(async () => {
    const st = await companionState(page);
    return st && st.askError.includes("还没配置写作模型") ? st.askError : null;
  }, 4000);
  check("未配置时点快捷提问提示还没配置写作模型且不发请求", Boolean(unconfiguredErr) && aiRequests.length === reqsBefore, unconfiguredErr ?? "");
  check("未配置时的提示不产生对话气泡", Boolean(await companionState(page)) && (await companionState(page)).msgs.length === 0);

  // 点「去 AI 设置」真的打开 AI 设置对话框；Esc 关闭后回到伴读栏。
  await page.locator('.kn-companion-settings[aria-label="去 AI 设置"]').click();
  const aiDialogOpened = await waitFor(async () => (await appState(page)).aiSettingsOpen === true, 5000);
  check("点「去 AI 设置」打开 AI 设置对话框", Boolean(aiDialogOpened) && (await page.locator(".kn-dialog.kn-ai-dialog").count()) === 1);
  await page.keyboard.press("Escape");
  await waitFor(async () => (await page.locator(".kn-dialog.kn-ai-dialog").count()) === 0, 5000);
  check("关掉 AI 设置后阅读收件箱仍在", await readerVisible(page));

  // 配好本机假 OpenAI 写作模型。
  await page.evaluate(
    ({ baseUrl }) =>
      window.__kn.ai.settings(
        {
          text: { baseUrl, model: "mock-companion" },
          image: { baseUrl, model: "mock-image" },
          translateEngine: "ai",
        },
        { text: "test-key", image: "test-key" },
      ),
    { baseUrl: AI_BASE },
  );
  const configured = await waitFor(async () => {
    const st = await companionState(page);
    return st && st.hint.includes("点编号跳到上方正文里的对应位置") ? st : null;
  }, 6000);
  check("配好写作模型后伴读状态行切换为已配置提示并隐藏「去 AI 设置」", Boolean(configured) && !configured.hasSettingsBtn, configured?.hint ?? "");

  // 第一轮：快捷提问「这篇讲了什么」→ 流式回答，[S1][S2][S3] 已验证，[S9] 未核实且禁用。
  const quickLabel = await page.locator(".kn-companion-quick-btn").first().innerText();
  await page.locator(".kn-companion-quick-btn").first().click();
  const st1 = await waitReplyIdle(page, 15000);
  check("点快捷提问「这篇讲了什么」发一轮流式提问（stream=true、模型 mock-companion）", aiRequests.length === reqsBefore + 1 && aiRequests[aiRequests.length - 1].stream === true && aiRequests[aiRequests.length - 1].model === "mock-companion", JSON.stringify({ reqs: aiRequests.length, last: aiRequests[aiRequests.length - 1]?.model, stream: aiRequests[aiRequests.length - 1]?.stream }));
  check("问的是快捷提问的完整提示词", Boolean(aiRequests.at(-1)?.messages?.length) && aiRequests.at(-1).messages.some((m) => m.role === "user" && m.content.includes("用三句话概括这篇原文讲了什么")), (aiRequests.at(-1)?.messages?.at(-1)?.content ?? "").slice(-70));
  check("第一轮消息里带 system 规则与带编号的原文段落", Array.isArray(aiRequests.at(-1)?.messages) && aiRequests.at(-1).messages[0].role === "system" && aiRequests.at(-1).messages[0].content.includes("[S1]") && aiRequests.at(-1).messages.some((m) => m.role === "user" && m.content.includes("<原文段落>") && m.content.includes("[S1]") && m.content.includes("[S3]") && m.content.includes("ALPHA-MARK") && m.content.includes("GAMMA-MARK")));
  const quickAsk = "用三句话概括这篇原文讲了什么，并给出最关键的原文段落引用。";
  check("流式回答结束后出现提问与回复两条消息", Boolean(st1) && st1.msgs.length === 2 && st1.msgs[0].role === "ask" && st1.msgs[0].text === quickAsk && st1.msgs[1].role === "reply", JSON.stringify((st1?.msgs ?? []).map((m) => [m.role, m.text.slice(0, 24)])));
  check("回答流式写完后 is-streaming 清除且文字完整", Boolean(st1) && !st1.msgs[1].streaming && st1.msgs[1].text.includes("离线索引每五分钟刷新一次") && st1.msgs[1].text.includes("增量同步只发送变更过的文件") && st1.msgs[1].text.includes("段落编号上限是四十八段"), st1?.msgs[1].text ?? "");
  check("回答里的 [S1][S2][S3] 渲染为已验证引用按钮", Boolean(st1) && st1.msgs[1].cites.filter((c) => !c.unverified).map((c) => c.key).join(",") === "S1,S2,S3", JSON.stringify(st1?.msgs[1].cites));
  check("编造的 [S9] 标未核实且按钮禁用", Boolean(st1) && st1.msgs[1].cites.some((c) => c.key === "S9" && c.unverified && c.disabled && (c.label ?? "").includes("未核实引用 S9")));
  check("第一轮后快捷提问按钮仍可用、输入框清空", Boolean(st1) && (await page.locator('.kn-companion-ask[aria-label="发送伴读提问"]').isDisabled().catch(() => false)) === true && (await page.locator(".kn-companion-quick-btn").first().isDisabled().catch(() => true)) === false);
  await page.screenshot({ path: path.join(reports, "companion-accept-answer.png") });

  // 点已验证引用 [S1] → 正文对应段落加 .kn-companion-hit 高亮，按钮 is-focused。
  await page.locator('.kn-companion-cite:not(.is-unverified)').first().click();
  const hilite = await waitFor(async () => {
    const info = await page.evaluate(() => {
      const els = [...document.querySelectorAll(".kn-reader-preview-body .kn-companion-hit")];
      return els.map((el) => el.textContent ?? "");
    });
    return info.some((text) => text.includes("ALPHA-MARK")) ? info : null;
  }, 5000);
  check("点已验证引用 [S1] 在正文里高亮包含 ALPHA-MARK 的原文段落", Boolean(hilite), JSON.stringify(hilite));
  const focused = await companionState(page);
  check("被点的引用按钮加 is-focused", Boolean(focused) && focused.msgs[1].cites.some((c) => c.key === "S1" && c.focused));
  await page.locator('.kn-companion-cite:not(.is-unverified)').nth(2).click();
  const hilite3 = await waitFor(async () => {
    const info = await page.evaluate(() => [...document.querySelectorAll(".kn-reader-preview-body .kn-companion-hit")].map((el) => el.textContent ?? ""));
    return info.some((text) => text.includes("GAMMA-MARK")) ? info : null;
  }, 5000);
  check("点 [S3] 后高亮切换到第三段并清掉旧高亮（只剩一处）", Boolean(hilite3) && hilite3.length === 1, JSON.stringify(hilite3));

  // 第二轮：输入框 Enter 发送自定义追问 → 请求带多轮历史与两段带编号原文。
  const customQuestion = "再对照第一段说一次。";
  await askViaInput(page, customQuestion);
  const st2 = await waitReplyIdle(page, 15000);
  const lastReq = aiRequests.at(-1);
  check("输入框按 Enter 发送自定义追问并拿到第二轮回答", aiRequests.length === reqsBefore + 2 && Boolean(st2) && st2.msgs.length === 4, `msgs=${(st2?.msgs ?? []).length}`);
  check("第二轮消息带原文段落 + 两轮问答历史（system, user, assistant, user, assistant, user）", Array.isArray(lastReq?.messages) && lastReq.messages.length === 6 && lastReq.messages[0].role === "system" && lastReq.messages[1].role === "user" && lastReq.messages[1].content.includes("<原文段落>") && lastReq.messages[2].role === "assistant" && lastReq.messages[3].role === "user" && lastReq.messages[3].content === st1.msgs[0].text && lastReq.messages[4].role === "assistant" && lastReq.messages[4].content.includes("离线索引每五分钟刷新一次") && lastReq.messages[5].role === "user" && lastReq.messages[5].content === customQuestion, JSON.stringify((lastReq?.messages ?? []).map((m) => [m.role, m.content.slice(0, 18)])));
  check("第二轮回答里的 [S1] 已验证", Boolean(st2) && st2.msgs[3].cites.some((c) => c.key === "S1" && !c.unverified) && st2.msgs[3].text.includes("上一轮已经问过要点"), st2?.msgs[3].text ?? "");
  check("提问内容显示为「我」的 ask 气泡", Boolean(st2) && st2.msgs[2].role === "ask" && st2.msgs[2].text === customQuestion, st2?.msgs[2].text ?? "");
  check("第二轮后快捷提问仍可点（asking 结束）", (await page.locator(".kn-companion-quick-btn").first().isDisabled().catch(() => true)) === false);

  // 第三轮：不出引用的回答 → 显示「（这条回答没有引用原文段落）」且不显示存为笔记按钮？其实会显示；先测无引用提示。
  aiMode = "nocite";
  await askViaInput(page, "还有别的吗？");
  const st3 = await waitReplyIdle(page, 15000);
  check("没有引用的回答显示「这条回答没有引用原文段落」提示", Boolean(st3) && st3.msgs.length === 6 && (await page.locator(".kn-companion-nocite").count()) === 1 && st3.msgs[5].text.includes("这篇原文没有提到更多东西"), st3?.msgs[5].text ?? "");
  check("每轮回复下只给最后一条「存为笔记」按钮（只出现在最后一条）", (await page.locator(".kn-companion-save").count()) === 1);
  aiMode = "ok";

  // 存为伴读笔记：点最后一条回复下的「存为笔记」→ 写 伴读/伴读 · 伴读测试文章.md，toast。
  const savedToastPromise = waitToast(page, "已存为伴读笔记", 10000);
  await page.locator('.kn-companion-save[aria-label="存为伴读笔记"]').click();
  const savedToast = await savedToastPromise;
  const savedFile = path.join(vault, "伴读", "伴读 · 伴读测试文章.md");
  const savedReady = await waitFor(() => existsSync(savedFile), 8000);
  check("点「存为笔记」写 伴读/伴读 · 伴读测试文章.md 并 toast 已存为伴读笔记", Boolean(savedReady) && Boolean(savedToast) && savedToast.includes("伴读 · 伴读测试文章"), savedToast ?? "");
  const noteMd = existsSync(savedFile) ? readFileSync(savedFile, "utf8") : "";
  check("存下的伴读笔记带 frontmatter title / date / tags / source", noteMd.startsWith("---\ntitle: 伴读 · 伴读测试文章\ndate: " + TODAY + "\ntags: [伴读]\nsource: " + `${HTTP_BASE}/post-a` + "\n---\n"), noteMd.slice(0, 160));
  check("伴读笔记含 # 标题、原文链接、提问与回答", noteMd.includes("# 伴读 · 伴读测试文章") && noteMd.includes(`> 原文：${HTTP_BASE}/post-a`) && noteMd.includes("## 提问\n\n还有别的吗？") && noteMd.includes("## 回答\n\n这篇原文没有提到更多东西（不给引用）。"));
  check("伴读笔记没有引用时不给「## 原文引用」节", !noteMd.includes("## 原文引用"), noteMd.slice(-80));
  const afterSave = await companionState(page);
  check("保存后回复下出现「已存为伴读笔记」与「打开笔记」按钮", Boolean(afterSave) && afterSave.savedBanner.includes("已存为伴读笔记") && (await page.locator('.kn-companion-open-saved[aria-label="打开已存伴读笔记"]').count()) >= 1, afterSave?.savedBanner ?? "");
  await page.screenshot({ path: path.join(reports, "companion-accept-saved.png") });

  // 打开已存笔记：关阅读收件箱并打开该文件。
  await page.locator('.kn-companion-open-saved[aria-label="打开已存伴读笔记"]').first().click();
  const noteOpened = await waitFor(async () => {
    const s = await appState(page);
    return s.readerOpen === false && s.active && same(s.active, savedFile) ? s : null;
  }, 8000);
  check("点「打开笔记」关闭阅读收件箱并打开已存伴读笔记", Boolean(noteOpened), (await appState(page)).active ?? "");

  // 再开收件箱：第一篇文章的正文还在，伴读栏重新出现（对话是组件内状态，已随关闭重置）。
  await openReaderViaMore(page);
  await waitFor(async () => (await itemTitles(page)).length === 2, 10000);
  await openFirstItem(page);
  check("重开阅读收件箱后伴读栏可用、对话为空", await companionVisible(page) && (await companionState(page))?.msgs.length === 0);

  // 401 报错：不出正文时显示错误气泡与顶部错误提示。
  aiMode = "401";
  const errReqs = aiRequests.length;
  await page.locator(".kn-companion-quick-btn").nth(1).click();
  const errState = await waitFor(async () => {
    const st = await companionState(page);
    if (!st || st.msgs.length < 2) return null;
    const last = st.msgs[st.msgs.length - 1];
    return !last.streaming && last.error ? st : null;
  }, 10000);
  check("服务返回 401 时出现「伴读失败：401：Incorrect API key provided」", Boolean(errState) && errState.msgs[1].error === "伴读失败：401：Incorrect API key provided" && errState.askError.includes("401：Incorrect API key provided"), JSON.stringify({ msgError: errState?.msgs[1].error, askError: errState?.askError }));
  check("出错的那条回复标了 is-error 且没有存为笔记按钮", Boolean(errState) && (await page.locator('.kn-companion-msg.is-error').count()) === 1 && (await page.locator(".kn-companion-save").count()) === 0);
  aiMode = "ok";

  // 停止生成：慢速流式，写出一段后点停止 → 保留半截，标「已停止生成。」，不再继续增长。
  aiMode = "slow-stop";
  await page.locator(".kn-companion-quick-btn").nth(2).click();
  const streamingSeen = await waitFor(async () => {
    const st = await companionState(page);
    if (!st || st.msgs.length === 0) return null;
    const last = st.msgs[st.msgs.length - 1];
    return last.streaming && last.text.includes("慢速片段二") ? st : null;
  }, 10000);
  check("慢速流式时回复标 is-streaming 且出现「停止」按钮", Boolean(streamingSeen) && (await page.locator('.kn-companion-stop[aria-label="停止伴读回答"]').count()) === 1);
  await page.locator('.kn-companion-stop[aria-label="停止伴读回答"]').click();
  const stoppedState = await waitFor(async () => {
    const st = await companionState(page);
    if (!st || st.msgs.length === 0) return null;
    const last = st.msgs[st.msgs.length - 1];
    return !last.streaming && last.error === "已停止生成。" ? st : null;
  }, 10000);
  const stoppedText = stoppedState?.msgs.at(-1)?.text ?? "";
  check("点「停止」后保留已写出的半截并标「已停止生成。」", Boolean(stoppedState) && stoppedText.includes("慢速片段一") && stoppedText.includes("慢速片段二") && !stoppedText.includes("慢速片段四") && !stoppedText.includes("慢速片段五") && !stoppedText.includes("慢速片段六"), stoppedText);
  await sleep(1200);
  const afterStop = await companionState(page);
  check("停止后不再继续写入（半截文字不变）", Boolean(afterStop) && afterStop.msgs.at(-1).text === stoppedText, `${afterStop?.msgs.at(-1)?.text?.length ?? 0} vs ${stoppedText.length}`);
  check("停止后「提问」按钮恢复", (await page.locator('.kn-companion-ask[aria-label="发送伴读提问"]').count()) === 1 && (await page.locator(".kn-companion-stop").count()) === 0);
  aiMode = "ok";

  // 折叠 / 展开。
  await page.locator(".kn-companion-toggle").click();
  await waitFor(async () => (await companionState(page))?.collapsed === true, 3000);
  check("点标题收起伴读栏（is-collapsed、aria-expanded=false、body 收起）", (await companionState(page)).collapsed === true && (await page.locator('.kn-companion-toggle[aria-expanded="false"]').count()) === 1 && (await page.locator(".kn-companion-body").count()) === 0);
  await page.locator(".kn-companion-toggle").click();
  await waitFor(async () => (await companionState(page))?.collapsed === false, 3000);
  check("再点标题展开伴读栏", (await companionState(page))?.collapsed === false && (await page.locator(".kn-companion-body").count()) === 1);

  // 换一篇文章：伴读栏按 sourceKey 重新挂载，对话与已存状态清空，切出的是这篇的段落。
  await page.locator(".kn-reader-item", { hasText: "伴读第二篇文章" }).first().click();
  const secondPreview = await waitFor(async () => {
    const text = await page.locator(".kn-reader-preview").innerText().catch(() => "");
    return text.includes("OTHER-MARK") ? text : null;
  }, 10000);
  check("切到第二篇文章 → 正文预览更新", Boolean(secondPreview));
  const stSecond = await waitFor(async () => {
    const st = await companionState(page);
    return st && st.sourceKey.includes("伴读第二篇文章") ? st : null;
  }, 8000);
  check("换文章后伴读栏重新挂载且对话清空、徽标换成新文章的段落数", Boolean(stSecond) && stSecond.msgs.length === 0 && stSecond.badge.startsWith("原文引用 · ") && (stSecond.savedBanner ?? "") === "", JSON.stringify({ key: stSecond?.sourceKey?.slice(0, 40), msgs: stSecond?.msgs?.length, badge: stSecond?.badge }));
  await page.locator(".kn-companion-quick-btn").first().click();
  const stSecondReply = await waitReplyIdle(page, 15000);
  const secondReq = aiRequests.at(-1);
  check("第二篇文章提问带的是第二篇的原文段落（OTHER-MARK）而不是第一篇", Boolean(stSecondReply) && Array.isArray(secondReq?.messages) && secondReq.messages.some((m) => m.content.includes("OTHER-MARK")) && !secondReq.messages.some((m) => m.content.includes("ALPHA-MARK")), (secondReq?.messages?.at(-1)?.content ?? "").slice(0, 80));

  // 第二篇存笔记：重名时自动加编号「 2」。
  aiMode = "ok";
  const savedToast2Promise = waitToast(page, "伴读第二篇文章", 10000);
  // 当前第二篇回答里没有引用 → 仍可保存；但要等确认没有引用提示？第二篇用的也是第一轮脚本（带 [S1][S9]）。
  await waitFor(async () => (await page.locator('.kn-companion-save[aria-label="存为伴读笔记"]').count()) === 1, 8000);
  await page.locator('.kn-companion-save[aria-label="存为伴读笔记"]').click();
  const savedToast2 = await savedToast2Promise;
  const savedFile2 = path.join(vault, "伴读", "伴读 · 伴读第二篇文章.md");
  const saved2Ready = await waitFor(() => existsSync(savedFile2), 8000);
  check("第二篇存为 伴读/伴读 · 伴读第二篇文章.md（与第一篇各自独立）", Boolean(saved2Ready) && Boolean(savedToast2), savedToast2 ?? "");
  const noteMd2 = existsSync(savedFile2) ? readFileSync(savedFile2, "utf8") : "";
  check("伴读笔记的回答保留 [S#] 引用并在「## 原文引用」列出（已验证 + 未核实）", noteMd2.includes("## 原文引用") && noteMd2.includes("- S1：") && noteMd2.includes("- S9（未核实）：原文段落里找不到这个编号"), (noteMd2.match(/## 原文引用[\s\S]*$/m) ?? [""])[0].slice(0, 240));

  // 新开一个已有同名伴读笔记时：再存一份同名（存第二篇 → 已有 → 下一个应有编号 2）。
  await waitFor(async () => (await page.locator('.kn-companion-open-saved[aria-label="打开已存伴读笔记"]').count()) >= 1, 5000);

  await page.keyboard.press("Escape");
  const readerClosed = await readerGone(page);
  check("Esc 关闭阅读收件箱", Boolean(readerClosed) && (await appState(page)).readerOpen === false);

  check("全程没有向外部主机发请求（只连本机假源、假 OpenAI 与 IPC / 调试端口）", externalRequests.length === 0, externalRequests.slice(0, 3).join(" ; "));
  const dirtyErrors = consoleErrors.filter((text) => !/favicon/.test(text));
  check("全程没有控制台错误", dirtyErrors.length === 0, dirtyErrors.slice(0, 5).join(" | "));

  writeFileSync(
    path.join(reports, "companion-accept.json"),
    JSON.stringify({ when: new Date().toISOString(), today: TODAY, results, aiRequests: aiRequests.map((r) => ({ url: r.url, model: r.model, stream: r.stream, temperatures: r.temperatures, maxTokens: r.maxTokens, roles: r.messages.map((m) => m.role) })), externalRequests, consoleErrors }, null, 2),
    "utf8",
  );
}

main()
  .catch(async (err) => {
    check("验收过程没有抛错", false, String(err?.stack ?? err));
    writeFileSync(
      path.join(reports, "companion-accept.json"),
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
    console.log(`\ncompanion-accept：通过 ${passed}/${results.length}`);
    process.exit(passed === results.length ? 0 : 1);
  });
