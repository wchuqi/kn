/**
 * 双语对照阅读（PLAN §121）真窗口验收：
 * 本地起一个 HTTP 服务当远端文章 + OpenAI 兼容的写作模型 mock：
 * 剪藏英文文章 → 预览出现「原文 / 双语 / 仅译文」→ 双语追加译文引用块 → 仅译文替换原文 →
 * 重新翻译 → 失败提示与重试（部分缺译文只补缺的段落）→ 切回原文取消任务 → 缓存复用 →
 * 中文文章不出现双语栏 → 未配置写作模型给出中文错误。
 *
 * 用法：
 *   node scripts/bilingual-accept.mjs
 *   KN_EXE=1 node scripts/bilingual-accept.mjs   # 连已经启动的调试版，自己不再拉进程
 *
 * 报告写到 samples/reports/bilingual-accept.json，截图 samples/reports/bilingual-accept.png。
 */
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
const vault = path.join(os.tmpdir(), `kn-bilingual-accept-${process.pid}`);
const PORT = Number(process.env.KN_CDP_PORT ?? 9237);
const useExe = process.env.KN_EXE === "1";
if (!process.env.KN_CONFIG_DIR) {
  process.env.KN_CONFIG_DIR = path.join(os.tmpdir(), "kn-accept", "bilingual");
}
const settingsFile = path.join(process.env.KN_CONFIG_DIR, "settings.json");

const results = [];
let launched = null;
let browser = null;
let server = null;
const consoleErrors = [];

function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail: detail ?? null });
  console.log(`${ok ? "✅" : "❌"} ${name}${detail === undefined ? "" : ` — ${detail}`}`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const same = (a, b) => String(a ?? "").toLowerCase() === String(b ?? "").toLowerCase();

async function waitFor(fn, timeout = 12000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await Promise.resolve().then(fn).catch(() => null);
    if (value) return value;
    if (Date.now() >= deadline) return null;
    await sleep(150);
  }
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
      /* 端口还没起来 */
    }
    if (!b) await sleep(300);
  }
  if (!b) throw new Error(`连不上调试端口 ${PORT}`);
  const context = b.contexts()[0];
  const page = await waitFor(() => {
    const pages = context.pages();
    return (
      pages.find((p) => p.url().startsWith("http://localhost:1420") || p.url().includes("tauri.localhost")) ??
      null
    );
  }, 30000);
  if (!page) throw new Error("找不到应用页面");
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    consoleErrors.push(msg.text());
  });
  page.on("pageerror", (error) => consoleErrors.push(String(error)));
  await page.waitForFunction(() => Boolean(window.__kn), null, { timeout: 30000 });
  await page.evaluate(() => window.__kn.ready);
  return { browser: b, page };
}

async function launch() {
  const child = spawn(EXE, [], {
    cwd: path.join(root, "src-tauri"),
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}`,
      WEBVIEW2_USER_DATA_FOLDER: path.join(os.tmpdir(), `kn-bilingual-webview-${process.pid}`),
      KN_AUTOMATION: "1",
    },
    stdio: "ignore",
  });
  launched = child;
  return connect();
}

const state = (page) => page.evaluate(() => window.__kn.getState());
const previewText = (page) => page.locator(".kn-reader-preview").innerText().catch(() => "");
const bilingualBar = (page) => page.locator(".kn-reader-bilingual").count();
const errorText = (page) => page.locator(".kn-reader-bilingual-error").innerText().catch(() => "");
const statusText = (page) => page.locator(".kn-reader-bilingual-status").innerText().catch(() => "");
const pressed = (page, label) =>
  page.locator(`.kn-reader-bilingual-btn[aria-label="${label}"]`).getAttribute("aria-pressed").catch(() => null);

async function openReaderViaDebug(page) {
  await page.evaluate(() => window.__kn.openReaderDialog());
  await page.waitForSelector(".kn-dialog.kn-reader", { timeout: 8000 });
}

async function clipUrl(page, url, expectText) {
  await page.fill('input[aria-label="文章链接"]', url);
  await page.click(".kn-reader-clip-btn");
  const ready = await waitFor(async () => {
    const text = await previewText(page);
    return text.includes(expectText) ? text : null;
  }, 20000);
  return ready;
}

const dialogGone = (page) => waitFor(async () => (await page.locator(".kn-dialog.kn-reader").count()) === 0, 8000);

/* ── 本地测试服务器：英文 / 中文文章 + OpenAI 兼容 mock ── */
function startServer() {
  let mode = "ok";
  let callNo = 0;
  const chatRequests = [];
  server = http.createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    const send = (type, body) => {
      res.writeHead(200, { "content-type": type, "cache-control": "no-store" });
      res.end(body);
    };
    if (pathname === "/article.html") {
      send(
        "text/html; charset=utf-8",
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>How Language Models Change Reading</title>
<meta name="author" content="Jane Doe"></head>
<body><article>
<h1>How Language Models Change Reading</h1>
<p>Large language models are changing how knowledge workers read, write, and organize their notes every day.</p>
<p>Bilingual reading keeps the original paragraph and adds a translation right below it, so readers can compare both versions without leaving the page.</p>
<p>Offline dictionaries and vocabulary notebooks help learners remember the words they meet while reading foreign articles.</p>
<ul><li>A list item that is written in English for translation.</li></ul>
<blockquote>A quoted sentence in English for translation.</blockquote>
<pre><code>const english = "code blocks are never translated";</code></pre>
</article></body></html>`,
      );
      return;
    }
    if (pathname === "/article2.html") {
      send(
        "text/html; charset=utf-8",
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Second English Article</title></head>
<body><article>
<h1>Second English Article</h1>
<p>This second article exists so the retry flow starts without any cached translations at all.</p>
<p>It has two paragraphs of English text that are long enough to be extracted as the main content of the page.</p>
</article></body></html>`,
      );
      return;
    }
    if (pathname === "/zh.html") {
      send(
        "text/html; charset=utf-8",
        `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>中文文章</title></head>
<body><article>
<h1>中文文章</h1>
<p>这是一篇中文文章，用来确认中文正文不会出现双语对照的按钮，也不会调用写作模型。</p>
<p>第二段继续补充中文内容，确保正文长度足够被抽取算法识别为文章主体，而不是导航栏。</p>
</article></body></html>`,
      );
      return;
    }
    if (pathname === "/v1/chat/completions" && req.method === "POST") {
      let raw = "";
      req.on("data", (chunk) => {
        raw += chunk;
      });
      req.on("end", () => {
        let items = [];
        try {
          const body = JSON.parse(raw);
          const user = (body.messages ?? []).find((m) => m.role === "user")?.content ?? "";
          // 提示词开头有 {"translations": [...]} 占位符，真正的输入数组在最后一行。
          const start = user.lastIndexOf("\n[");
          if (start >= 0) items = JSON.parse(user.slice(start + 1));
        } catch {
          items = [];
        }
        callNo += 1;
        const currentCall = callNo;
        chatRequests.push({ call: currentCall, mode, items: items.map((it) => it.text) });
        const respond = () => {
          let content;
          if (mode === "bad") {
            content = "这不是 JSON，模型没有按条返回译文。";
          } else {
            const translations = items.map((it, index) => {
              if (mode === "partial" && index === 1) return "";
              return `【译#${currentCall}】${it.text}`;
            });
            content = JSON.stringify({ translations });
          }
          send("application/json; charset=utf-8", JSON.stringify({ choices: [{ message: { content } }] }));
        };
        if (mode === "slow") setTimeout(respond, 900);
        else respond();
      });
      return;
    }
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("not found");
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({
        base: `http://127.0.0.1:${server.address().port}`,
        setMode: (value) => {
          mode = value;
        },
        chatRequests,
      });
    });
  });
}

try {
  rmSync(vault, { recursive: true, force: true });
  rmSync(path.dirname(settingsFile), { recursive: true, force: true });
  mkdirSync(vault, { recursive: true });
  mkdirSync(path.dirname(settingsFile), { recursive: true });
  mkdirSync(reports, { recursive: true });
  writeFileSync(path.join(vault, "欢迎.md"), "# 欢迎\n\n双语对照验收用库。\n", "utf8");
  writeFileSync(settingsFile, JSON.stringify({ lastVault: null, recent: [] }), "utf8");

  const fixture = await startServer();
  const base = fixture.base;

  const session = useExe ? await connect() : await launch();
  browser = session.browser;
  const page = session.page;

  await page.evaluate((dir) => window.__kn.openVaultAt(dir), vault);
  await waitFor(async () => {
    const s = await state(page);
    return s.phase === "ready" && same(s.vault, vault) ? s : null;
  }, 20000);
  check("打开测试库", same((await state(page)).vault, vault));

  // 写作模型指向本地 mock：接口地址、模型、密钥都走「AI 设置」同一套配置。
  await page.evaluate(
    ({ baseUrl }) =>
      window.__kn.ai.settings(
        { text: { baseUrl, model: "mock-text" }, image: { baseUrl, model: "mock-image" } },
        { text: "test-key", image: "test-key" },
      ),
    { baseUrl: `${base}/v1` },
  );

  /* ── 英文文章：默认原文，出现双语栏 ── */
  await openReaderViaDebug(page);
  const firstPreview = await clipUrl(page, `${base}/article.html`, "Large language models are changing");
  check("剪藏英文文章并预览", Boolean(firstPreview), (firstPreview ?? "").slice(0, 60));
  check(
    "外文文章出现「原文 / 双语 / 仅译文」三态按钮",
    (await bilingualBar(page)) === 1 &&
      (await page.locator('.kn-reader-bilingual-btn[aria-label="原文"]').count()) === 1 &&
      (await page.locator('.kn-reader-bilingual-btn[aria-label="双语"]').count()) === 1 &&
      (await page.locator('.kn-reader-bilingual-btn[aria-label="仅译文"]').count()) === 1,
  );
  check(
    "默认停在原文模式，不调用写作模型",
    (await pressed(page, "原文")) === "true" &&
      (await pressed(page, "双语")) === "false" &&
      fixture.chatRequests.length === 0 &&
      !(await previewText(page)).includes("【译"),
  );

  /* ── 双语模式：追加译文引用块，保留原文 ── */
  fixture.setMode("ok");
  await page.click('.kn-reader-bilingual-btn[aria-label="双语"]');
  const bilingualReady = await waitFor(async () => {
    const text = await previewText(page);
    return text.includes("【译#1】") && text.includes("Large language models are changing") ? text : null;
  }, 20000);
  check("切到双语：原文保留并追加译文", Boolean(bilingualReady));
  check("双语模式按钮高亮", (await pressed(page, "双语")) === "true" && (await pressed(page, "原文")) === "false");
  const quotes = await page.locator(".kn-reader-preview-body blockquote").allInnerTexts().catch(() => []);
  check(
    "译文以引用块渲染在原文段落下方",
    quotes.some((text) => text.includes("【译#1】Large language models are changing")),
    JSON.stringify(quotes.slice(0, 3)),
  );
  check(
    "代码块不翻译、原样保留",
    (await previewText(page)).includes("code blocks are never translated") &&
      !(await previewText(page)).includes("【译#1】const english"),
  );
  check(
    "一次请求带齐可翻译段落，完成后状态与错误行消失",
    fixture.chatRequests.length === 1 &&
      fixture.chatRequests[0].items.length >= 4 &&
      fixture.chatRequests[0].items.every((text) => /[A-Za-z]{3}/.test(text)) &&
      (await page.locator(".kn-reader-bilingual-status").count()) === 0 &&
      (await page.locator(".kn-reader-bilingual-error").count()) === 0,
    JSON.stringify(fixture.chatRequests[0]?.items ?? []),
  );
  const cacheKeys = await page.evaluate(() =>
    Object.keys(localStorage).filter((key) => key.startsWith("kn.bilingual.v1:")),
  );
  check("译文写入本地缓存", cacheKeys.length === 1, JSON.stringify(cacheKeys));
  await page.screenshot({ path: path.join(reports, "bilingual-accept.png") });

  /* ── 仅译文：替换原文，保留不可翻译块 ── */
  await page.click('.kn-reader-bilingual-btn[aria-label="仅译文"]');
  const zhReady = await waitFor(async () => {
    const text = await previewText(page);
    const lines = text.split("\n").map((line) => line.trim());
    // mock 译文是「【译#N】+ 原文」，所以不能只查子串；要确认原文段落不再以独立一行出现。
    return text.includes("【译#1】Large language models are changing") &&
      text.includes("【译#1】Bilingual reading keeps the original paragraph") &&
      !lines.includes("Bilingual reading keeps the original paragraph and adds a translation right below it, so readers can compare both versions without leaving the page.")
      ? text
      : null;
  }, 8000);
  check("切到仅译文：可翻译段落替换为译文", Boolean(zhReady));
  check(
    "仅译文保留代码块与中文 / 不可翻译块",
    (await previewText(page)).includes("code blocks are never translated") &&
      (await pressed(page, "仅译文")) === "true",
  );
  check("仅译文不重复请求模型", fixture.chatRequests.length === 1);

  /* ── 重新翻译：强制重新请求并替换译文 ── */
  fixture.setMode("ok");
  await page.click('button[aria-label="重新翻译"]');
  const retranslated = await waitFor(async () => {
    const text = await previewText(page);
    return text.includes("【译#2】") && !text.includes("【译#1】") ? text : null;
  }, 20000);
  check("重新翻译重新请求并替换旧译文", Boolean(retranslated) && fixture.chatRequests.length === 2);

  /* ── 失败提示与重试 ── */
  fixture.setMode("bad");
  await page.click('button[aria-label="重新翻译"]');
  const badError = await waitFor(async () => {
    const text = await errorText(page);
    return text.includes("模型没有按条返回译文") ? text : null;
  }, 20000);
  check("模型返回非 JSON 时给出中文错误", Boolean(badError), badError ?? "");

  fixture.setMode("partial");
  await page.click('button[aria-label="重试翻译"]');
  const partialError = await waitFor(async () => {
    const text = await errorText(page);
    return text.includes("有 1 段未获得译文，请重试") ? text : null;
  }, 20000);
  check("部分段落缺译文时提示缺几段", Boolean(partialError), partialError ?? "");
  const partialRequest = fixture.chatRequests.at(-1);
  check(
    "重试请求带齐全部待译段落",
    partialRequest?.mode === "partial" && partialRequest.items.length >= 4,
    JSON.stringify(partialRequest?.items ?? []),
  );

  fixture.setMode("ok");
  await page.click('button[aria-label="重试翻译"]');
  const retried = await waitFor(async () => {
    const text = await previewText(page);
    return text.includes("【译#") && !text.includes("【译#1】") && (await page.locator(".kn-reader-bilingual-error").count()) === 0
      ? text
      : null;
  }, 20000);
  const retryRequest = fixture.chatRequests.at(-1);
  check(
    "重试只补缺译文的段落，完成后错误行消失",
    Boolean(retried) && retryRequest?.items.length === 1,
    JSON.stringify(retryRequest?.items ?? []),
  );

  /* ── 切回原文取消进行中的任务 ── */
  fixture.setMode("slow");
  await page.click('button[aria-label="重新翻译"]');
  const busyStatus = await waitFor(async () => {
    const text = await statusText(page);
    return text.includes("正在翻译双语对照") ? text : null;
  }, 8000);
  check("翻译进行中显示进度文案", Boolean(busyStatus), busyStatus ?? "");
  await page.click('.kn-reader-bilingual-btn[aria-label="原文"]');
  check(
    "切回原文立即取消并恢复原文",
    (await pressed(page, "原文")) === "true" &&
      (await page.locator(".kn-reader-bilingual-status").count()) === 0 &&
      !(await previewText(page)).includes("【译"),
  );
  await sleep(1300);
  check(
    "取消后迟到的译文不再写入界面",
    !(await previewText(page)).includes("【译") && (await page.locator(".kn-reader-bilingual-error").count()) === 0,
  );

  /* ── 缓存复用：关掉重开同一篇文章不再请求模型 ── */
  fixture.setMode("ok");
  await page.click('.kn-reader-bilingual-btn[aria-label="双语"]');
  await waitFor(async () => (await previewText(page)).includes("【译#"), 20000);
  const requestsBeforeReopen = fixture.chatRequests.length;
  await page.keyboard.press("Escape");
  check("按 Esc 关闭阅读收件箱", Boolean(await dialogGone(page)));
  await openReaderViaDebug(page);
  await clipUrl(page, `${base}/article.html`, "Large language models are changing");
  await page.click('.kn-reader-bilingual-btn[aria-label="双语"]');
  const cachedReady = await waitFor(async () => {
    const text = await previewText(page);
    return text.includes("【译#") && text.includes("Large language models are changing") ? text : null;
  }, 8000);
  check(
    "重开同一篇文章直接复用缓存译文，不再请求模型",
    Boolean(cachedReady) && fixture.chatRequests.length === requestsBeforeReopen,
    `${requestsBeforeReopen} → ${fixture.chatRequests.length}`,
  );

  /* ── 中文文章不出现双语栏 ── */
  await clipUrl(page, `${base}/zh.html`, "这是一篇中文文章");
  check(
    "中文文章不出现双语栏，也不调用模型",
    (await bilingualBar(page)) === 0 && fixture.chatRequests.length === requestsBeforeReopen,
  );

  /* ── 未配置写作模型：给出中文错误 ── */
  await page.evaluate(() =>
    window.__kn.ai.settings(
      { text: { baseUrl: "", model: "" }, image: { baseUrl: "", model: "" } },
      { text: "", image: "" },
    ),
  );
  await clipUrl(page, `${base}/article2.html`, "This second article exists");
  await page.click('.kn-reader-bilingual-btn[aria-label="双语"]');
  const noConfigError = await waitFor(async () => {
    const text = await errorText(page);
    return text.includes("先到「AI 设置」里填写作模型的接口地址") ? text : null;
  }, 8000);
  check("未配置写作模型时给出中文错误", Boolean(noConfigError), noConfigError ?? "");

  check("没有控制台错误", consoleErrors.length === 0, consoleErrors.join(" | "));
  writeFileSync(
    path.join(reports, "bilingual-accept.json"),
    JSON.stringify({ when: new Date().toISOString(), results, vault, chatRequests: fixture.chatRequests }, null, 2),
    "utf8",
  );
} catch (err) {
  check("验收过程没有抛错", false, String(err?.stack ?? err));
  writeFileSync(
    path.join(reports, "bilingual-accept.json"),
    JSON.stringify({ when: new Date().toISOString(), results, error: String(err?.stack ?? err) }, null, 2),
    "utf8",
  );
} finally {
  if (!useExe) {
    await browser?.close().catch(() => undefined);
    try {
      launched?.kill();
    } catch {
      /* ignore */
    }
    await sleep(600);
  }
  await new Promise((resolve) => {
    if (server) server.close(() => resolve());
    else resolve();
  });
  if (process.env.KEEP_VAULT !== "1") {
    for (let attempt = 0; attempt < 6; attempt += 1) {
      try {
        rmSync(vault, { recursive: true, force: true });
        break;
      } catch {
        await sleep(400);
      }
    }
  }
  const passed = results.filter((r) => r.ok).length;
  console.log(`\nbilingual-accept：通过 ${passed}/${results.length}`);
  process.exit(passed === results.length ? 0 : 1);
}
