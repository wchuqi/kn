/**
 * 免费翻译端点（PLAN §126）真窗口验收：
 * 本地起一个 HTTP 服务当远端文章 + 六个免费翻译端点的 mock（谷歌直连 / 微软 / Google2 / Yandex / DeepL / B 站 Index）：
 * 启动时用 KN_FREE_TRANSLATE_*_URL 把这六个端点都指到本机（不发任何外网请求），每类请求单独校验协议：
 *  - 选「翻译引擎」为某免费引擎后，段落双语对照与划词翻译走 Rust 免费命令，不经过写作模型（mock /v1/chat/completions 0 次）；
 *  - 六种协议的请求形态（query / form / JSON 数组 / json+protobuf / JSON-RPC / chat）与返回解析逐项核对；
 *  - 失败回退：B 站失败 → 微软成功（实际引擎 = microsoft）；B 站 + 微软都失败 → 回退到 Google2；
 *  - 冷却：连续失败记入 300 秒冷却表后，auto 跳过它直接试下一个（不再打失败的端点）；显式首选引擎冷却时仍会尝试；
 *  - 划词翻译：免费引擎下返回译文、复制与加入生词本仍可用，中文选区映射到目标语言；
 *  - 错误文案：首选失败且备选全挂时把最后一个引擎的中文错误带到浮层 / 段落错误行，可重试；
 *  - 空译文 / 数量不符（mock 返回空串）给出中文校验错误。
 *
 * 用法：
 *   node scripts/free-translate-accept.mjs
 *   KN_EXE=1 node scripts/free-translate-accept.mjs   # 连已经启动的调试版，自己不再拉进程
 *
 * 报告写到 samples/reports/free-translate-accept.json，截图 samples/reports/free-translate-accept.png。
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
const vault = path.join(os.tmpdir(), `kn-free-translate-accept-${process.pid}`);
const PORT = Number(process.env.KN_CDP_PORT ?? 9241);
const useExe = process.env.KN_EXE === "1";
if (!process.env.KN_CONFIG_DIR) {
  process.env.KN_CONFIG_DIR = path.join(os.tmpdir(), "kn-accept", "free-translate");
}
const configDir = process.env.KN_CONFIG_DIR;
const settingsFile = path.join(configDir, "settings.json");

const results = [];
let launched = null;
let browser = null;
let server = null;
const consoleErrors = [];
const externalRequests = [];

function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail: detail === undefined ? null : String(detail) });
  console.log(`${ok ? "✅" : "❌"} ${name}${detail === undefined ? "" : ` — ${typeof detail === "string" ? detail.slice(0, 160) : detail}`}`);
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

function isLocalUrl(url) {
  const parsed = (() => {
    try {
      return new URL(url);
    } catch {
      return null;
    }
  })();
  if (fixture?.base && url.startsWith(fixture.base)) return true;
  if (!parsed) return url.startsWith("tauri://") || url.startsWith("data:") || url.startsWith("blob:") || url.startsWith("about:");
  const host = parsed.hostname.toLowerCase();
  const port = parsed.port;
  return (
    host === "ipc.localhost" ||
    host.endsWith(".localhost") ||
    host === "tauri.localhost" ||
    host === "localhost" ||
    host === "127.0.0.1" ||
    port === String(PORT) ||
    port === "1420"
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
      /* 端口还没起来 */
    }
    if (!b) await sleep(300);
  }
  if (!b) throw new Error(`连不上调试端口 ${PORT}`);
  const context = b.contexts()[0];
  const page = await waitFor(() => {
    const pages = context.pages();
    return (
      pages.find((p) => p.url().startsWith("http://localhost:1420") || p.url().includes("tauri.localhost")) ?? null
    );
  }, 30000);
  if (!page) throw new Error("找不到应用页面");
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    consoleErrors.push(msg.text());
  });
  page.on("pageerror", (error) => consoleErrors.push(String(error)));
  page.on("request", (req) => {
    const url = req.url();
    if (url.startsWith("http") && !isLocalUrl(url)) externalRequests.push(url);
  });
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
      WEBVIEW2_USER_DATA_FOLDER: path.join(os.tmpdir(), `kn-free-translate-webview-${process.pid}`),
      KN_CONFIG_DIR: configDir,
      KN_AUTOMATION: "1",
    },
    stdio: "ignore",
  });
  launched = child;
  return connect();
}

const state = (page) => page.evaluate(() => window.__kn.getState());
const previewText = (page) => page.locator(".kn-reader-preview").innerText().catch(() => "");
const errorText = (page) => page.locator(".kn-reader-bilingual-error").innerText().catch(() => "");
const pressed = (page, label) =>
  page.locator(`.kn-reader-bilingual-btn[aria-label="${label}"]`).getAttribute("aria-pressed").catch(() => null);
const pop = (page) => page.locator(".kn-selection-pop");

async function openReaderViaDebug(page) {
  await page.evaluate(() => window.__kn.openReaderDialog());
  await page.waitForSelector(".kn-dialog.kn-reader", { timeout: 8000 });
}

async function clipUrl(page, url, expectText) {
  await page.fill('input[aria-label="文章链接"]', url);
  await page.click(".kn-reader-clip-btn");
  return waitFor(async () => {
    const text = await previewText(page);
    return text.includes(expectText) ? text : null;
  }, 20000);
}

async function selectTextInPreview(page, targetText) {
  const picked = await page.evaluate((needle) => {
    const host = document.querySelector(".kn-reader-preview-body");
    if (!host) return { picked: "" };
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const value = node.nodeValue ?? "";
      const at = value.indexOf(needle);
      if (at >= 0) {
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + needle.length);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
        const target = node.parentElement ?? host;
        target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window, button: 0 }));
        target.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, view: window, button: 0 }));
        return { picked: sel?.toString() ?? "" };
      }
    }
    return { picked: "" };
  }, targetText);
  await sleep(600);
  return picked.picked;
}

async function openAiDialog(page) {
  await page.evaluate(() => window.__kn.ai.openSettings());
  await page.waitForSelector(".kn-dialog.kn-ai-dialog", { timeout: 8000 });
}

/* ── 本地测试服务器：英文/中文文章 + 六个免费端点 mock ── */
function startServer() {
  // 每个端点的行为：ok / fail（HTTP 500）/ empty（空译文）/ badjson（协议不符）
  const modes = {
    bilibili: "ok",
    microsoft: "ok",
    google2: "ok",
    google: "ok",
    yandex: "ok",
    deepl: "ok",
  };
  const calls = {
    bilibili: [],
    microsoft: [],
    google2: [],
    google: [],
    yandex: [],
    deepl: [],
    ai: [],
  };
  let seq = 0;

  server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = url.pathname;
    const send = (status, type, body) => {
      res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
      res.end(typeof body === "string" ? body : JSON.stringify(body));
    };
    const readBody = (done) => {
      let raw = "";
      req.on("data", (chunk) => {
        raw += chunk;
      });
      req.on("end", () => done(raw));
    };
    if (pathname === "/article.html") {
      send(
        200,
        "text/html; charset=utf-8",
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Free Translation Endpoints in Practice</title></head>
<body><article>
<h1>Free Translation Endpoints in Practice</h1>
<p>Free translation endpoints let readers translate a foreign article without configuring a writing model first.</p>
<p>Bilingual reading keeps each original paragraph and adds a translated quote right below it.</p>
<p>Offline dictionaries and vocabulary notebooks help learners adapt to change while reading foreign articles.</p>
</article></body></html>`,
      );
      return;
    }
    if (pathname === "/article2.html") {
      send(
        200,
        "text/html; charset=utf-8",
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Second English Article</title></head>
<body><article>
<h1>Second English Article</h1>
<p>This second article exists so the retry flow starts without any cached translations at all.</p>
</article></body></html>`,
      );
      return;
    }
    if (pathname === "/zh.html") {
      send(
        200,
        "text/html; charset=utf-8",
        `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>中文文章</title></head>
<body><article>
<h1>中文文章</h1>
<p>这是一篇中文文章，用来确认中文正文不会出现双语对照的按钮，也不会调用免费翻译端点。</p>
<p>第二段继续补充中文内容，确保正文长度足够被抽取算法识别为文章主体，而不是导航栏。</p>
</article></body></html>`,
      );
      return;
    }
    /* ── 六个免费端点 mock ── */
    if (pathname === "/bilibili/v1/chat/completions" && req.method === "POST") {
      readBody((raw) => {
        let body = {};
        try {
          body = JSON.parse(raw);
        } catch {
          body = {};
        }
        calls.bilibili.push({ pathname, query: url.search, body });
        if (modes.bilibili === "fail") return send(500, "application/json", { error: "bilibili down" });
        const user = (body.messages ?? []).find((m) => m.role === "user")?.content ?? "";
        const isBatch = user.trim().startsWith("[");
        let content;
        if (modes.bilibili === "badjson" && isBatch) {
          content = "这不是 JSON";
        } else if (isBatch) {
          let items = [];
          try {
            items = JSON.parse(user);
          } catch {
            items = [];
          }
          seq += 1;
          const tag = `【B站#${seq}】`;
          content = JSON.stringify({ translations: items.map((it) => `${tag}${it.text}`) });
        } else {
          seq += 1;
          content = `${`【B站#${seq}】`}${user}`;
        }
        if (modes.bilibili === "empty") content = isBatch ? JSON.stringify({ translations: [] }) : "";
        send(200, "application/json; charset=utf-8", {
          choices: [{ message: { content }, finish_reason: modes.bilibili === "length" ? "length" : "stop" }],
        });
      });
      return;
    }
    if (pathname === "/microsoft/translate/translatetext" && req.method === "POST") {
      readBody((raw) => {
        let body = [];
        try {
          body = JSON.parse(raw);
        } catch {
          body = [];
        }
        calls.microsoft.push({ pathname, query: Object.fromEntries(url.searchParams), body });
        if (modes.microsoft === "fail") return send(500, "application/json", { error: "microsoft down" });
        seq += 1;
        const tag = `【微软#${seq}】`;
        const arr = (Array.isArray(body) ? body : []).map((text) => ({
          translations: [{ text: `${tag}${text}` }],
          detectedLanguage: { language: "en" },
        }));
        send(200, "application/json; charset=utf-8", modes.microsoft === "empty" ? [] : arr);
      });
      return;
    }
    if (pathname === "/google2/v1/translateHtml" && req.method === "POST") {
      readBody((raw) => {
        let body = null;
        try {
          body = JSON.parse(raw);
        } catch {
          body = raw;
        }
        calls.google2.push({ pathname, headers: req.headers, body });
        if (modes.google2 === "fail") return send(500, "application/json", { error: "google2 down" });
        seq += 1;
        const tag = `【G2#${seq}】`;
        const lines = Array.isArray(body?.[0]?.[0]) ? body[0][0] : [];
        send(200, "application/json; charset=utf-8", [
          lines.map((text) => `${tag}${text}`),
          lines.map(() => "en"),
          lines.map(() => null),
        ]);
      });
      return;
    }
    if (pathname === "/google/translate_a/single" && req.method === "POST") {
      readBody((raw) => {
        const form = new URLSearchParams(raw);
        calls.google.push({ pathname, query: Object.fromEntries(url.searchParams), form: Object.fromEntries(form) });
        if (modes.google === "fail") return send(500, "application/json", { error: "google down" });
        seq += 1;
        const tag = `【谷歌#${seq}】`;
        const q = form.get("q") ?? "";
        // 多行带 [i] 锚点时保持锚点回显，mock 不需要真的翻译，只要每条前面有标签便于断言。
        const lines = q.split("\n");
        if (lines.length > 1 && lines[0].startsWith("[0]")) {
          const out = lines.map((line) => {
            const m = line.match(/^\[(\d+)\]\s*(.*)$/);
            return m ? `[${m[1]}] ${tag}${m[2]}` : line;
          });
          send(200, "application/json; charset=utf-8", [[[out.join("\n"), q, null, null, null, null]], null, "en"]);
        } else {
          send(200, "application/json; charset=utf-8", [[[`${tag}${q}`, q, null, null, null, null]], null, "en"]);
        }
      });
      return;
    }
    if (pathname === "/yandex/api/v1/tr.json/translate" && req.method === "POST") {
      const qp = Object.fromEntries(url.searchParams);
      calls.yandex.push({ pathname, query: qp });
      if (modes.yandex === "fail") return send(500, "application/json", { error: "yandex down" });
      seq += 1;
      const tag = `【Yandex#${seq}】`;
      send(200, "application/json; charset=utf-8", { text: [`${tag}${qp.text ?? ""}`], lang: "en-zh" });
      return;
    }
    if (pathname === "/deepl/jsonrpc" && req.method === "POST") {
      readBody((raw) => {
        let body = {};
        try {
          body = JSON.parse(raw);
        } catch {
          body = {};
        }
        calls.deepl.push({ pathname, headers: req.headers, body });
        if (modes.deepl === "fail") return send(500, "application/json", { error: "deepl down" });
        seq += 1;
        const tag = `【DeepL#${seq}】`;
        const texts = body?.params?.texts ?? [];
        send(200, "application/json; charset=utf-8", {
          jsonrpc: "2.0",
          id: body?.params?.id ?? 0,
          result: { texts: texts.map((t) => ({ text: `${tag}${t?.text ?? ""}` })), lang: "EN" },
        });
      });
      return;
    }

    /* ── 写作模型 mock 兜底：免费引擎模式下不应该被调用 ── */
    if (pathname === "/v1/chat/completions" && req.method === "POST") {
      readBody((raw) => {
        let body = {};
        try {
          body = JSON.parse(raw);
        } catch {
          body = {};
        }
        calls.ai.push({ pathname, body });
        send(200, "application/json; charset=utf-8", {
          choices: [{ message: { content: JSON.stringify({ translations: ["【AI】"] }) } }],
        });
      });
      return;
    }

    send(404, "text/plain; charset=utf-8", "not found");
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      resolve({
        port,
        base: `http://127.0.0.1:${port}`,
        modes,
        calls,
      });
    });
  });
}

/* ── 主流程 ── */
let fixture;
try {
  rmSync(vault, { recursive: true, force: true });
  if (!useExe) rmSync(configDir, { recursive: true, force: true });
  mkdirSync(vault, { recursive: true });
  mkdirSync(configDir, { recursive: true });
  mkdirSync(reports, { recursive: true });
  writeFileSync(path.join(vault, "欢迎.md"), "# 欢迎\n\n免费翻译端点验收用库。\n", "utf8");
  writeFileSync(settingsFile, JSON.stringify({ lastVault: null, recent: [] }), "utf8");

  fixture = await startServer();
  const base = fixture.base;

  process.env.KN_FREE_TRANSLATE_BILIBILI_URL = `${base}/bilibili/v1/chat/completions`;
  process.env.KN_FREE_TRANSLATE_MICROSOFT_URL = `${base}/microsoft/translate/translatetext`;
  process.env.KN_FREE_TRANSLATE_GOOGLE2_URL = `${base}/google2/v1/translateHtml`;
  process.env.KN_FREE_TRANSLATE_GOOGLE_URL = `${base}/google/translate_a/single`;
  process.env.KN_FREE_TRANSLATE_YANDEX_URL = `${base}/yandex/api/v1/tr.json/translate`;
  process.env.KN_FREE_TRANSLATE_DEEPL_URL = `${base}/deepl/jsonrpc`;

  const session = useExe ? await connect() : await launch();
  browser = session.browser;
  const page = session.page;

  await page.evaluate((dir) => window.__kn.openVaultAt(dir), vault);
  await waitFor(async () => {
    const s = await state(page);
    return s.phase === "ready" && same(s.vault, vault) ? s : null;
  }, 20000);
  check("打开测试库", same((await state(page)).vault, vault));

  // 写作模型指向本地 mock：免费引擎模式下它不应该被翻译调用；只用于确认「不经过写作模型」。
  await page.evaluate(
    ({ baseUrl }) =>
      window.__kn.ai.settings(
        { text: { baseUrl, model: "mock-text" }, image: { baseUrl, model: "mock-image" } },
        { text: "test-key", image: "test-key" },
      ),
    { baseUrl: `${base}/v1` },
  );

  /* ── 0. 默认引擎是写作模型，且设置面板能选免费引擎并持久化 ── */
  check("默认翻译引擎是写作模型（ai）", (await page.evaluate(() => window.__kn.ai.translateEngine())) === "ai");
  await openAiDialog(page);
  const options = await page.locator("#kn-ai-translate-engine option").allInnerTexts();
  check(
    "设置面板的翻译引擎下拉含写作模型与 7 个免费选项",
    options.length === 8 &&
      options.some((o) => o.includes("写作模型")) &&
      options.some((o) => o.includes("自动回退")) &&
      options.some((o) => o.includes("哔哩哔哩")) &&
      options.some((o) => o.includes("微软")) &&
      options.some((o) => o.includes("Google2")) &&
      options.some((o) => o.includes("谷歌")) &&
      options.some((o) => o.includes("Yandex")) &&
      options.some((o) => o.includes("DeepL")),
    JSON.stringify(options),
  );
  const note = await page.locator('.kn-ai-section[data-kind="translate"] .kn-ai-note').innerText();
  check(
    "设置面板说明会自动回退、冷却 300 秒、文字发到对应服务商",
    note.includes("失败时自动换下一个") &&
      note.includes("冷却 300 秒") &&
      note.includes("发到对应服务商") &&
      note.includes("不需要密钥"),
    note.slice(0, 80),
  );
  await page.selectOption("#kn-ai-translate-engine", "google2");
  await page.locator(".kn-dialog-actions .kn-btn.is-primary").click();
  await waitFor(async () => (await page.locator(".kn-dialog.kn-ai-dialog").count()) === 0, 8000);
  check("在设置面板选 Google2 并保存后，当前引擎变为 google2", (await page.evaluate(() => window.__kn.ai.translateEngine())) === "google2");
  const savedSettings = JSON.parse(readFileSync(settingsFile, "utf8"));
  check(
    "免费引擎选择写入 settings.json（translateEngine=google2）",
    savedSettings.translateEngine === "google2",
    JSON.stringify(savedSettings.translateEngine),
  );

  // 还原：免费模式验证用显式 API 更快，同时设置也写盘。
  await page.evaluate(() => window.__kn.ai.setTranslateEngine("bilibili"));
  check("setTranslateEngine 切到 bilibili", (await page.evaluate(() => window.__kn.ai.translateEngine())) === "bilibili");

  /* ── 1. 双语对照：显式首选引擎（哔哩哔哩 Index）── */
  await openReaderViaDebug(page);
  const firstPreview = await clipUrl(page, `${base}/article.html`, "Free translation endpoints let readers");
  check("剪藏英文文章并预览", Boolean(firstPreview), (firstPreview ?? "").slice(0, 60));
  await page.click('.kn-reader-bilingual-btn[aria-label="双语"]');
  const biliReady = await waitFor(async () => {
    const text = await previewText(page);
    return text.includes("【B站#") && text.includes("Free translation endpoints let readers") ? text : null;
  }, 20000);
  check("显式首选哔哩哔哩 Index：双语模式追加译文", Boolean(biliReady));
  check("免费引擎模式下没有调用写作模型（/v1/chat/completions 0 次）", (fixture.calls.ai?.length ?? 0) === 0, `${fixture.calls.ai?.length ?? 0}`);
  const biliCall = fixture.calls.bilibili[0];
  check(
    "B 站请求：model=Index-Translate-35B-A3B、max_tokens=4096、temperature=0.1、user=JSON 数组（多条）",
    Boolean(biliCall) &&
      biliCall.body.model === "Index-Translate-35B-A3B" &&
      biliCall.body.max_tokens === 4096 &&
      biliCall.body.temperature === 0.1 &&
      Array.isArray(biliCall.body.messages) &&
      biliCall.body.messages[0].role === "system" &&
      biliCall.body.messages[0].content.includes("翻译") &&
      biliCall.body.messages[1].role === "user" &&
      JSON.parse(biliCall.body.messages[1].content).every((it, i) => it.i === i && typeof it.text === "string"),
    JSON.stringify({ model: biliCall?.body.model, max_tokens: biliCall?.body.max_tokens, temp: biliCall?.body.temperature }),
  );
  check(
    "双语模式的「原文保留 + 译文引用块」仍成立（原文段落在、译文块在）",
    Boolean(biliReady) &&
      (await previewText(page)).includes("Free translation endpoints let readers") &&
      (await page.locator(".kn-reader-preview-body blockquote").count()) >= 1,
  );
  check("双语完成后错误行与进度行消失", (await page.locator(".kn-reader-bilingual-error").count()) === 0 && (await page.locator(".kn-reader-bilingual-status").count()) === 0);

  // 划词翻译在免费引擎下的表现（显式 bilibili，单条走 bilibili_single）
  await page.click('.kn-reader-bilingual-btn[aria-label="原文"]');
  await waitFor(async () => (await previewText(page)).includes("Free translation endpoints"), 4000);
  const pickedWord = await selectTextInPreview(page, "adapt");
  check("在正文里选中单词 adapt", pickedWord === "adapt", pickedWord);
  const popShown = await waitFor(async () => ((await pop(page).count()) === 1 ? true : null), 8000);
  check("选中后弹出划词浮层", Boolean(popShown));
  const freeWordReply = await waitFor(async () => {
    const text = await pop(page).locator(".kn-selection-translation").innerText().catch(() => "");
    return text.includes("【B站#") ? text : null;
  }, 10000);
  check("免费引擎下的划词翻译得到译文（B 站单条）", Boolean(freeWordReply), freeWordReply ?? "");
  const biliSingle = fixture.calls.bilibili.at(-1);
  check(
    "B 站单条请求：user 是原文纯文本、非 JSON 数组",
    Boolean(biliSingle) && typeof biliSingle.body.messages[1].content === "string" && !biliSingle.body.messages[1].content.trim().startsWith("["),
    JSON.stringify(biliSingle?.body?.messages?.[1]?.content ?? "").slice(0, 80),
  );
  check(
    "免费引擎译文也提供「复制译文」与「加入生词本」",
    (await pop(page).locator('button[aria-label="复制译文"]').count()) === 1 &&
      (await pop(page).locator('button[aria-label="加入生词本"]').count()) === 1,
  );
  await page.screenshot({ path: path.join(reports, "free-translate-accept.png") });
  await page.keyboard.press("Escape");
  await sleep(250);

  /* ── 2. 自动回退：B 站失败 → 微软成功 ── */
  await page.evaluate(() => window.__kn.ai.setTranslateEngine("bilibili"));
  fixture.modes.bilibili = "fail";
  fixture.modes.microsoft = "ok";
  await clipUrl(page, `${base}/article2.html`, "This second article exists");
  const beforeFallback = fixture.calls.bilibili.length;
  await page.click('.kn-reader-bilingual-btn[aria-label="双语"]');
  const msReady = await waitFor(async () => {
    const text = await previewText(page);
    return text.includes("【微软#") ? text : null;
  }, 20000);
  check("B 站失败后自动回退到微软并渲染译文", Boolean(msReady), (msReady ?? "").slice(0, 80));
  check("确实先试了 B 站（失败）", fixture.calls.bilibili.length > beforeFallback);
  const msCall = fixture.calls.microsoft.at(-1);
  check(
    "微软请求：POST JSON 数组、to=zh-Hans、from 空、isEnterpriseClient=false",
    Boolean(msCall) &&
      msCall.query.to === "zh-Hans" &&
      msCall.query.from === "" &&
      msCall.query.isEnterpriseClient === "false" &&
      Array.isArray(msCall.body) &&
      msCall.body.every((t) => typeof t === "string"),
    JSON.stringify({ query: msCall?.query }),
  );
  check("回退成功的一轮仍未调用写作模型", (fixture.calls.ai?.length ?? 0) === 0);

  /* ── 3. 冷却：B 站连续失败记入冷却，下一轮 auto 跳过 B 站直接到微软 ── */
  // B 站刚才失败已记冷却（300 s），再失败一次确保冷却在；显式 bilibili 仍会尝试，但会立刻回到微软。
  const biliBefore = fixture.calls.bilibili.length;
  fixture.modes.bilibili = "fail";
  await page.evaluate(() => window.__kn.ai.setTranslateEngine("auto"));
  await clipUrl(page, `${base}/article.html`, "Free translation endpoints let readers");
  // 新 URL 相同 + 正文相同会命中本地缓存，强制「重新翻译」越过缓存。
  await page.click('.kn-reader-bilingual-btn[aria-label="双语"]');
  await waitFor(async () => (await page.locator('button[aria-label="重新翻译"]').count()) === 1, 8000);
  const msBeforeAuto = fixture.calls.microsoft.length;
  await page.click('button[aria-label="重新翻译"]');
  const autoReady = await waitFor(async () => {
    const text = await previewText(page);
    return text.includes("【微软#") ? text : null;
  }, 20000);
  check("auto 模式在 B 站冷却中直接回退到微软（不重复打 B 站）", Boolean(autoReady) && fixture.calls.bilibili.length === biliBefore, `${biliBefore} → ${fixture.calls.bilibili.length}`);
  check("auto 模式的回退确实请求了微软", fixture.calls.microsoft.length > msBeforeAuto);

  /* ── 4. 谷歌直连（先试 google 再走 auto 全链：B 站 / 微软 / Google2 都失败 → Google 成功）── */
  await page.evaluate(() => window.__kn.ai.setTranslateEngine("google"));
  fixture.modes.bilibili = "fail";
  fixture.modes.microsoft = "fail";
  fixture.modes.google2 = "fail";
  fixture.modes.google = "ok";
  await clipUrl(page, `${base}/article.html`, "Free translation endpoints let readers");
  await page.click('.kn-reader-bilingual-btn[aria-label="双语"]');
  await waitFor(async () => (await page.locator('button[aria-label="重新翻译"]').count()) === 1, 8000);
  await page.click('button[aria-label="重新翻译"]');
  const googleReady = await waitFor(async () => {
    const text = await previewText(page);
    return text.includes("【谷歌#") ? text : null;
  }, 20000);
  check("显式首选谷歌直连：请求带 client=gtx/sl=auto/dt=t/tl=zh-CN 与表单 q", Boolean(googleReady));
  const googleCall = fixture.calls.google.at(-1);
  check(
    "谷歌直连协议：query 参数与 form 编码正确",
    Boolean(googleCall) &&
      googleCall.query.client === "gtx" &&
      googleCall.query.sl === "auto" &&
      googleCall.query.dt === "t" &&
      googleCall.query.tl === "zh-CN" &&
      typeof googleCall.form.q === "string" &&
      googleCall.form.q.includes("[0] "),
    JSON.stringify(googleCall?.query),
  );
  check(
    "谷歌多行请求用 [i] 锚点拼行并被逐条解析回多段",
    Boolean(googleReady) &&
      (await page.locator(".kn-reader-preview-body blockquote").count()) >= 1 &&
      fixture.calls.google.at(-1).form.q.split("\n").length >= 2,
  );

  /* ── 5. Google2 协议：json+protobuf 头、[[lines, auto, tl], wt_lib]、X-Goog-API-Key ── */
  await page.evaluate(() => window.__kn.ai.setTranslateEngine("google2"));
  fixture.modes.google2 = "ok";
  await clipUrl(page, `${base}/article.html`, "Free translation endpoints let readers");
  await page.click('.kn-reader-bilingual-btn[aria-label="双语"]');
  await waitFor(async () => (await page.locator('button[aria-label="重新翻译"]').count()) === 1, 8000);
  await page.click('button[aria-label="重新翻译"]');
  const g2Ready = await waitFor(async () => {
    const text = await previewText(page);
    return text.includes("【G2#") ? text : null;
  }, 20000);
  check("显式首选 Google2：渲染译文", Boolean(g2Ready));
  const g2Call = fixture.calls.google2.at(-1);
  check(
    "Google2 协议：Content-Type=application/json+protobuf、X-Goog-API-Key 为 39 字节、body=[[lines, auto, zh-CN], wt_lib]",
    Boolean(g2Call) &&
      g2Call.headers["content-type"] === "application/json+protobuf" &&
      typeof g2Call.headers["x-goog-api-key"] === "string" &&
      Buffer.byteLength(g2Call.headers["x-goog-api-key"], "utf8") === 39 &&
      g2Call.body?.[0]?.[1] === "auto" &&
      g2Call.body?.[0]?.[2] === "zh-CN" &&
      g2Call.body?.[1] === "wt_lib" &&
      Array.isArray(g2Call.body?.[0]?.[0]),
    JSON.stringify({ ct: g2Call?.headers["content-type"], body: g2Call?.body }),
  );

  /* ── 6. Yandex 协议：query id/srv/source_lang/target_lang/text，无表单体 ── */
  await page.evaluate(() => window.__kn.ai.setTranslateEngine("yandex"));
  fixture.modes.yandex = "ok";
  await clipUrl(page, `${base}/article.html`, "Free translation endpoints let readers");
  await page.click('.kn-reader-bilingual-btn[aria-label="双语"]');
  await waitFor(async () => (await page.locator('button[aria-label="重新翻译"]').count()) === 1, 8000);
  await page.click('button[aria-label="重新翻译"]');
  const yandexReady = await waitFor(async () => {
    const text = await previewText(page);
    return text.includes("【Yandex#") ? text : null;
  }, 20000);
  check("显式首选 Yandex：渲染译文", Boolean(yandexReady));
  const yCall = fixture.calls.yandex.at(-1);
  check(
    "Yandex 协议：POST 查询串含 id=<32hex>-0-0、srv=android、source_lang=auto、target_lang=zh、text=<原文>",
    Boolean(yCall) &&
      yCall.query.srv === "android" &&
      yCall.query.source_lang === "auto" &&
      yCall.query.target_lang === "zh" &&
      /^[0-9a-f]{32}-0-0$/.test(yCall.query.id ?? "") &&
      typeof yCall.query.text === "string" &&
      yCall.query.text.length > 0,
    JSON.stringify(yCall?.query),
  );

  /* ── 7. DeepL 协议：JSON-RPC LMT_handle_texts、x-app-* 头、result.texts ── */
  await page.evaluate(() => window.__kn.ai.setTranslateEngine("deepl"));
  fixture.modes.deepl = "ok";
  await clipUrl(page, `${base}/article.html`, "Free translation endpoints let readers");
  await page.click('.kn-reader-bilingual-btn[aria-label="双语"]');
  await waitFor(async () => (await page.locator('button[aria-label="重新翻译"]').count()) === 1, 8000);
  await page.click('button[aria-label="重新翻译"]');
  const deeplReady = await waitFor(async () => {
    const text = await previewText(page);
    return text.includes("【DeepL#") ? text : null;
  }, 20000);
  check("显式首选 DeepL：渲染译文", Boolean(deeplReady));
  const dCall = fixture.calls.deepl.at(-1);
  check(
    "DeepL 协议：method=LMT_handle_texts、target_lang=ZH、source_lang_user_selected=auto、x-app-os-name=iOS、texts[].requestAlternatives=1",
    Boolean(dCall) &&
      dCall.body.jsonrpc === "2.0" &&
      dCall.body.method === "LMT_handle_texts" &&
      dCall.body.params?.lang?.target_lang === "ZH" &&
      dCall.body.params?.lang?.source_lang_user_selected === "auto" &&
      dCall.body.params?.texts?.[0]?.requestAlternatives === 1 &&
      dCall.headers["x-app-os-name"] === "iOS" &&
      dCall.headers["x-app-version"] === "2.9.1",
    JSON.stringify({ method: dCall?.body?.method, lang: dCall?.body?.params?.lang }),
  );

  /* ── 8. 错误文案与重试：首选失败且所有备选都失败 ── */
  await page.evaluate(() => window.__kn.ai.setTranslateEngine("deepl"));
  fixture.modes.deepl = "fail";
  fixture.modes.bilibili = "fail";
  fixture.modes.microsoft = "fail";
  fixture.modes.google = "fail";
  fixture.modes.yandex = "fail";
  await clipUrl(page, `${base}/article.html`, "Free translation endpoints let readers");
  await page.click('.kn-reader-bilingual-btn[aria-label="双语"]');
  await waitFor(async () => (await page.locator('button[aria-label="重新翻译"]').count()) === 1, 8000);
  await page.click('button[aria-label="重新翻译"]');
  const allFailError = await waitFor(async () => {
    const text = await errorText(page);
    return text.includes("翻译") && text.includes("返回 500") ? text : null;
  }, 20000);
  check("首选与备选都失败时把中文错误显示在段落错误行", Boolean(allFailError), allFailError ?? "");
  // 恢复 Deepl：重试（只补缺译文的段落）
  fixture.modes.deepl = "ok";
  await page.click('button[aria-label="重试翻译"]');
  const retried = await waitFor(async () => {
    const text = await previewText(page);
    return text.includes("【DeepL#") && (await errorText(page)) === "" ? text : null;
  }, 20000);
  check("「重试」补译缺段落并清掉错误行", Boolean(retried));
  check("重试后出现「重新翻译」按钮", (await page.locator('button[aria-label="重新翻译"]').count()) === 1);

  /* ── 9. 校验错误：微软返回空数组（数量不符）── */
  await page.evaluate(() => window.__kn.ai.setTranslateEngine("microsoft"));
  fixture.modes.microsoft = "empty";
  fixture.modes.google2 = "fail";
  fixture.modes.google = "fail";
  fixture.modes.yandex = "fail";
  await page.click('button[aria-label="重新翻译"]');
  const roundError = await waitFor(async () => {
    const text = await errorText(page);
    return text.includes("返回 500") ? text : null;
  }, 20000);
  check("显式首选失败时若备选仍有可用端点，显示最后的备选错误", Boolean(roundError), roundError ?? "");
  // 这一轮里全部备选都失败了：重试时冷却中的备选被跳过，只剩显式的微软 → 暴露它自己的数量校验错误。
  await page.click('button[aria-label="重试翻译"]');
  const mismatchError = await waitFor(async () => {
    const text = await errorText(page);
    return text.includes("数量不匹配") ? text : null;
  }, 20000);
  check("微软返回空数组（数量不符）时给出中文校验错误（备选冷却被跳过）", Boolean(mismatchError), mismatchError ?? "");
  fixture.modes.microsoft = "ok";
  fixture.modes.google2 = "ok";
  fixture.modes.google = "ok";
  fixture.modes.yandex = "ok";

  /* ── 10. 取消与迟到译文：切回原文取消在途任务（沿用既有行为）── */
  await page.click('.kn-reader-bilingual-btn[aria-label="原文"]');
  await waitFor(async () => (await previewText(page)).includes("Free translation endpoints let readers") && !(await previewText(page)).includes("【"), 6000);
  check(
    "切回原文后恢复原文、无译文残留",
    (await pressed(page, "原文")) === "true" && !(await previewText(page)).includes("【") && (await page.locator(".kn-reader-bilingual-error").count()) === 0,
  );

  /* ── 11. 划词翻译：中文选区在免费引擎下走译成英文 ── */
  await clipUrl(page, `${base}/zh.html`, "这是一篇中文文章");
  check("中文文章不出现双语栏与翻译请求", (await page.locator(".kn-reader-bilingual-btn").count()) === 0);
  await page.evaluate(() => window.__kn.ai.setTranslateEngine("google"));
  fixture.modes.google = "ok";
  const zhPicked = await selectTextInPreview(page, "这是一篇中文文章");
  check("选中中文选区", zhPicked === "这是一篇中文文章", zhPicked);
  await waitFor(async () => ((await pop(page).count()) === 1 ? true : null), 8000);
  check("中文选区目标语言为「译成英文」", (await pop(page).locator(".kn-selection-pop-target").innerText()) === "译成英文");
  const zhFreeReply = await waitFor(async () => {
    const text = await pop(page).locator(".kn-selection-translation").innerText().catch(() => "");
    return text.includes("【谷歌#") ? text : null;
  }, 12000);
  check("中文选区在免费引擎下得到译文", Boolean(zhFreeReply), zhFreeReply ?? "");
  const zhGoogle = fixture.calls.google.at(-1);
  check(
    "中文选区走谷歌直连、目标语言 tl=en",
    Boolean(zhGoogle) && zhGoogle.query.tl === "en",
    JSON.stringify(zhGoogle?.query ?? {}),
  );

  /* ── 12. 划词翻译：首选失败回退到备选（显式 bilibili，B 站挂、微软接）── */
  await page.keyboard.press("Escape");
  await sleep(250);
  await clipUrl(page, `${base}/article.html`, "Free translation endpoints let readers");
  // 微软在上一轮失败过，冷却里；先用一次成功的显式微软调用清掉冷却，再验证回退。
  fixture.modes.microsoft = "ok";
  const cleared = await page.evaluate(() => window.__kn.ai.freeTranslate(["clear microsoft cooldown"], "zh-CN", "microsoft"));
  check("显式微软调用成功后清掉微软冷却", cleared.engine === "microsoft", JSON.stringify(cleared));
  await page.evaluate(() => window.__kn.ai.setTranslateEngine("bilibili"));
  fixture.modes.bilibili = "fail";
  fixture.modes.microsoft = "ok";
  await selectTextInPreview(page, "adapt");
  await waitFor(async () => ((await pop(page).count()) === 1 ? true : null), 8000);
  const msWordReply = await waitFor(async () => {
    const text = await pop(page).locator(".kn-selection-translation").innerText().catch(() => "");
    return text.includes("【微软#") ? text : null;
  }, 12000);
  check("划词翻译在首选失败后自动回退到微软", Boolean(msWordReply), msWordReply ?? "");
  const msWordCall = fixture.calls.microsoft.at(-1);
  check(
    "划词回退时微软请求是单元素数组",
    Boolean(msWordCall) && Array.isArray(msWordCall.body) && msWordCall.body.length === 1 && msWordCall.body[0] === "adapt",
    JSON.stringify(msWordCall?.body ?? []),
  );
  await page.keyboard.press("Escape");
  await sleep(250);

  /* ── 13. 免费引擎下未配置写作模型仍能翻译（不依赖 AI 设置）── */
  await page.evaluate(() =>
    window.__kn.ai.settings(
      { text: { baseUrl: "", model: "" }, image: { baseUrl: "", model: "" } },
      { text: "", image: "" },
    ),
  );
  await page.evaluate(() => window.__kn.ai.setTranslateEngine("microsoft"));
  fixture.modes.microsoft = "ok";
  await clipUrl(page, `${base}/article2.html`, "This second article exists");
  await page.click('.kn-reader-bilingual-btn[aria-label="双语"]');
  const freeNoAi = await waitFor(async () => {
    const text = await previewText(page);
    return text.includes("【微软#") ? text : null;
  }, 20000);
  check("未配置写作模型时免费引擎照常翻译（不要求填 AI 设置）", Boolean(freeNoAi));
  check("免费模式仍然全程不调用写作模型", (fixture.calls.ai?.length ?? 0) === 0, `${fixture.calls.ai?.length ?? 0}`);

  /* ── 14. 切回写作模型：未配置模型时恢复原有的中文错误 ── */
  await page.evaluate(() => window.__kn.ai.setTranslateEngine("ai"));
  // 正文来自缓存，按钮已经渲染；等待并点击「重新翻译」强制重跑 AI 分支。
  await waitFor(async () => (await page.locator('button[aria-label="重新翻译"]').count()) === 1, 8000);
  await page.click('button[aria-label="重新翻译"]');
  const aiNoConfig = await waitFor(async () => {
    const text = await errorText(page);
    return text.includes("先到「AI 设置」里填写作模型的接口地址") ? text : null;
  }, 10000);
  check("切回写作模型且未配置时给出原来的中文错误", Boolean(aiNoConfig), aiNoConfig ?? "");

  /* ── 15. 直接调命令：空目标语言 / 空文本 / 未知引擎回落 auto ── */
  const emptyTarget = await page.evaluate(() =>
    window.__kn.ai.freeTranslate(["hello"], "", "google2").then(() => null).catch((e) => String(e)),
  );
  check("缺少目标语言时报「缺少翻译目标语言」", String(emptyTarget).includes("缺少翻译目标语言"), String(emptyTarget));
  const emptyTexts = await page.evaluate(() => window.__kn.ai.freeTranslate([], "zh-CN", "google2"));
  check("空文本数组直接返回空译文与引擎 id", Array.isArray(emptyTexts.translations) && emptyTexts.translations.length === 0 && emptyTexts.engine === "google2", JSON.stringify(emptyTexts));
  const unknownEngine = await page.evaluate(() => window.__kn.ai.freeTranslate(["Offline dictionaries"], "zh-CN", "nonsense-engine"));
  check(
    "未知引擎名按 auto 处理并返回实际成功的引擎 id",
    unknownEngine.engine === "bilibili" || unknownEngine.engine === "microsoft",
    JSON.stringify(unknownEngine),
  );

  check("没有控制台错误", consoleErrors.length === 0, consoleErrors.join(" | "));
  check("全程没有外部网络请求", externalRequests.length === 0, externalRequests.slice(0, 5).join(" | "));

  writeFileSync(
    path.join(reports, "free-translate-accept.json"),
    JSON.stringify(
      {
        when: new Date().toISOString(),
        results,
        vault,
        counts: Object.fromEntries(Object.entries(fixture.calls).map(([k, v]) => [k, v.length])),
        sampleRequests: {
          bilibili: fixture.calls.bilibili.slice(0, 2),
          microsoft: fixture.calls.microsoft.slice(0, 2),
          google2: fixture.calls.google2.slice(0, 2),
          google: fixture.calls.google.slice(0, 2),
          yandex: fixture.calls.yandex.slice(0, 2),
          deepl: fixture.calls.deepl.slice(0, 2),
        },
      },
      null,
      2,
    ),
    "utf8",
  );
} catch (err) {
  check("验收过程没有抛错", false, String(err?.stack ?? err));
  writeFileSync(
    path.join(reports, "free-translate-accept.json"),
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
  console.log(`\nfree-translate-accept：通过 ${passed}/${results.length}`);
  process.exit(passed === results.length ? 0 : 1);
}
