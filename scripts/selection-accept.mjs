/**
 * 划词翻译与离线词典（PLAN §123）真窗口验收：
 * 本地起一个 HTTP 服务当远端文章 + OpenAI 兼容的写作模型 mock：
 * 剪藏英文文章 → 在只读预览里选中单词（adapt）→ 浮层出现离线词典（音标 / 释义 / 来源）
 * 与 AI 译文 → 复制译文 → 加入生词本落盘 → Esc 只关浮层不关收件箱 →
 * 选中英文整句走句子提示词、不显示「加入生词本」→ 选中中文句子译为英文 →
 * 选词只查词典不影响 → 失败提示与重试 → 未配置写作模型给出中文错误 → 无外部网络请求。
 *
 * 用法：
 *   node scripts/selection-accept.mjs
 *   KN_EXE=1 node scripts/selection-accept.mjs   # 连已经启动的调试版，自己不再拉进程
 *
 * 报告写到 samples/reports/selection-accept.json，截图 samples/reports/selection-accept.png。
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
const vault = path.join(os.tmpdir(), `kn-selection-accept-${process.pid}`);
const PORT = Number(process.env.KN_CDP_PORT ?? 9240);
const useExe = process.env.KN_EXE === "1";
if (!process.env.KN_CONFIG_DIR) {
  process.env.KN_CONFIG_DIR = path.join(os.tmpdir(), "kn-accept", "selection");
}
const configDir = process.env.KN_CONFIG_DIR;
const settingsFile = path.join(configDir, "settings.json");
const vocabStateFile = path.join(configDir, "vocab", "state.json");

const results = [];
let launched = null;
let browser = null;
let server = null;
const consoleErrors = [];
const externalRequests = [];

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

function isLocalUrl(url) {
  const host = (() => {
    try {
      return new URL(url).host.toLowerCase();
    } catch {
      return "";
    }
  })();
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
      WEBVIEW2_USER_DATA_FOLDER: path.join(os.tmpdir(), `kn-selection-webview-${process.pid}`),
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
const pop = (page) => page.locator(".kn-selection-pop");
const dialogOpen = async (page) => (await page.locator(".kn-dialog.kn-reader").count()) > 0;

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

/**
 * 在只读预览正文里选中一段文字，然后触发一次 mouseup（与真实拖选的收尾动作一致），
 * 让阅读收件箱的划词浮层打开。返回被选中的文本。
 */
async function selectTextInPreview(page, targetText) {
  // 用真实选区 API 落下选区，再在所在的正文段落上派发一个冒泡 mouseup（与拖选松手的收尾一致），
  // 让预览的 mouseup 监听按当前选区打开浮层。真实 mouse.down/up 会把刚落下的选区收拢成光标，所以不模拟拖拽轨迹。
  const picked = await page.evaluate((needle) => {
    const host = document.querySelector(".kn-reader-preview-body");
    if (!host) return { picked: "", debug: "no host" };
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
        return {
          picked: sel?.toString() ?? "",
          debug: {
            targetTag: target.tagName,
            inBody: host.contains(target),
            collapsed: sel?.isCollapsed,
            rangeCount: sel?.rangeCount,
            rect: range.getBoundingClientRect().toJSON(),
            pops: document.querySelectorAll(".kn-selection-pop").length,
          },
        };
      }
    }
    return { picked: "", debug: "not found" };
  }, targetText);
  if (process.env.KN_DEBUG_SELECTION === "1") console.log("   select debug:", JSON.stringify(picked.debug));
  await sleep(600);
  if (process.env.KN_DEBUG_SELECTION === "1") console.log("   pops after wait:", await page.locator(".kn-selection-pop").count());
  return picked.picked;
}

/* ── 本地测试服务器：英文 / 中文文章 + OpenAI 兼容 mock ── */
async function startServer() {
  let mode = "ok";
  let replyNo = 0;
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
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>How Readers Meet New Words</title></head>
<body><article>
<h1>How Readers Meet New Words</h1>
<p>Offline dictionaries and vocabulary notebooks help learners adapt to change while reading foreign articles.</p>
<p>Bilingual reading keeps the original paragraph and adds a translation right below it, so readers can compare both versions without leaving the page.</p>
<p>Small selection tools make it easy to translate a sentence and save a useful word before it slips away.</p>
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
<p>这是一篇中文文章，用来确认中文选区会译为英文，而且中文文章不出双语文案，也不会影响划词翻译。</p>
<p>第二段继续补充中文内容，确保正文长度足够被抽取算法识别为文章主体，而不是导航栏与页脚。</p>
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
        let body = {};
        try {
          body = JSON.parse(raw);
        } catch {
          body = {};
        }
        const system = (body.messages ?? []).find((m) => m.role === "system")?.content ?? "";
        const user = (body.messages ?? []).find((m) => m.role === "user")?.content ?? "";
        replyNo += 1;
        const current = replyNo;
        chatRequests.push({ call: current, mode, system, user });
        const respond = () => {
          let content;
          if (mode === "bad") content = "";
          else if (mode === "raw") content = "【译#raw】纯文本、没有引号与围栏";
          else if (system.includes("词典编辑")) content = `【词#${current}】v. 适应；改编`;
          else if (system.includes("Output only the translation")) content = "【英文译文】";
          else content = `【译#${current}】【中文译文】`;
          send("application/json; charset=utf-8", JSON.stringify({ choices: [{ message: { content } }] }));
        };
        if (mode === "slow") setTimeout(respond, 800);
        else respond();
      });
      return;
    }
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("not found");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    base: `http://127.0.0.1:${server.address().port}`,
    setMode: (value) => {
      mode = value;
    },
    chatRequests,
  };
}

const readVocabState = () => {
  try {
    return JSON.parse(readFileSync(vocabStateFile, "utf8"));
  } catch {
    return {};
  }
};

try {
  rmSync(vault, { recursive: true, force: true });
  rmSync(configDir, { recursive: true, force: true });
  mkdirSync(vault, { recursive: true });
  mkdirSync(path.join(configDir, "vocab"), { recursive: true });
  mkdirSync(reports, { recursive: true });
  writeFileSync(path.join(vault, "欢迎.md"), "# 欢迎\n\n划词翻译验收用库。\n", "utf8");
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

  /* ── 英文文章剪藏并预览 ── */
  await openReaderViaDebug(page);
  const preview = await clipUrl(page, `${base}/article.html`, "Offline dictionaries and vocabulary notebooks help learners adapt to change");
  check("剪藏英文文章并预览", Boolean(preview), (preview ?? "").slice(0, 60));
  check(
    "外文文章此时浮层未打开，也没有请求写作模型",
    (await pop(page).count()) === 0 && fixture.chatRequests.length === 0,
    `${fixture.chatRequests.length} 个请求`,
  );

  /* ── 选中单词 adapt：离线词典 + 词条译文 ── */
  const pickedWord = await selectTextInPreview(page, "adapt");
  check("在正文里选中单词 adapt", pickedWord === "adapt", JSON.stringify(pickedWord));
  const popShown = await waitFor(async () => ((await pop(page).count()) === 1 ? true : null), 8000);
  check("选中后弹出划词浮层", Boolean(popShown));
  check("浮层标题为「划词查词」", (await pop(page).locator(".kn-selection-pop-title").innerText()) === "划词查词");
  check(
    "浮层标注目标语言「译成中文」",
    (await pop(page).locator(".kn-selection-pop-target").innerText()) === "译成中文",
  );
  check("浮层引用选区原文", (await pop(page).locator(".kn-selection-pop-quote").innerText()) === "adapt");
  const dictBox = pop(page).locator(".kn-selection-dict");
  const dictReady = await waitFor(async () => ((await dictBox.count()) === 1 ? true : null), 8000);
  check("选中词条后出现本地词典区", Boolean(dictReady));
  if (dictReady) {
    const dictText = await dictBox.innerText();
    check("本地词典含词条 adapt", dictText.includes("adapt"));
    check("本地词典含音标 /əˈdæpt/", dictText.includes("əˈdæpt"));
    check("本地词典含中文释义（适应 / 改编）", dictText.includes("适应") && dictText.includes("改编"));
    check("本地词典标注来源词本", dictText.includes("来自《"));
  }
  const wordReply = await waitFor(async () => {
    const text = await pop(page).locator(".kn-selection-translation").innerText().catch(() => "");
    return text.includes("【词#") ? text : null;
  }, 12000);
  check("选词后出现词条译文", Boolean(wordReply), wordReply ?? "");
  const wordRequest = fixture.chatRequests[0];
  check(
    "选词走词条提示词，附带所在段落与来源标题",
    Boolean(wordRequest) &&
      wordRequest.system.includes("词典编辑") &&
      wordRequest.user.includes("词条：adapt") &&
      wordRequest.user.includes("所在段落") &&
      wordRequest.user.includes("adapt to change") &&
      wordRequest.user.includes("来源：《How Readers Meet New Words》"),
    wordRequest?.user?.slice(0, 120),
  );
  check(
    "词条有译文后出现「复制译文」与「加入生词本」按钮",
    (await pop(page).locator('button[aria-label="复制译文"]').count()) === 1 &&
      (await pop(page).locator('button[aria-label="加入生词本"]').count()) === 1,
  );
  await page.screenshot({ path: path.join(reports, "selection-accept.png") });

  /* ── 复制译文 ── */
  // 系统剪贴板可能被环境里别的程序占用，所以同时记录应用交给 navigator.clipboard.writeText 的文本；
  // 能读回系统剪贴板时再核对一次内容一致。
  await page.evaluate(() => {
    window.__copiedTexts = [];
    const original = navigator.clipboard.writeText.bind(navigator.clipboard);
    navigator.clipboard.writeText = (text) => {
      window.__copiedTexts.push(text);
      return original(text);
    };
  });
  await pop(page).locator('button[aria-label="复制译文"]').click();
  const copied = await waitFor(async () => {
    const texts = await page.evaluate(() => window.__copiedTexts ?? []);
    return texts.find((text) => typeof text === "string" && text.includes("【词#")) ?? null;
  }, 8000);
  const copiedMessage = await pop(page).locator(".kn-selection-message").innerText().catch(() => "");
  const systemClip = await page.evaluate(() => window.__kn.clipboard.read().catch(() => null));
  check(
    "点「复制译文」把译文交给剪贴板并提示已复制",
    Boolean(copied) && copiedMessage.includes("已复制译文") && (systemClip === null || systemClip === copied),
    `${copied ?? ""} · ${copiedMessage} · 系统剪贴板=${JSON.stringify(systemClip)}`,
  );

  /* ── 加入生词本：写进本机 vocab/state.json ── */
  const beforeAdd = readVocabState();
  check("加入前词库状态里还没有自建生词本", !(beforeAdd.custom ?? []).some((b) => b.id === "custom_myvocab"), JSON.stringify(beforeAdd.custom ?? []));
  await pop(page).locator('button[aria-label="加入生词本"]').click();
  const addedMessage = await waitFor(async () => {
    const text = await pop(page).locator(".kn-selection-message").innerText().catch(() => "");
    return text.includes("已加入生词本") ? text : null;
  }, 8000);
  check("点「加入生词本」后浮层提示已加入", Boolean(addedMessage), addedMessage ?? "");
  check(
    "加入后按钮变为禁用态「已加入生词本」",
    (await pop(page).locator('button[aria-label="已加入生词本"]').count()) === 1 &&
      (await pop(page).locator('button[aria-label="已加入生词本"]').isDisabled()),
  );
  const afterAdd = readVocabState();
  const myVocab = (afterAdd.custom ?? []).find((b) => b.id === "custom_myvocab");
  const savedWord = myVocab?.words?.find((w) => String(w.word).toLowerCase() === "adapt");
  check(
    "生词本「我的生词本」里写入了 adapt，带音标与中文释义",
    Boolean(myVocab) &&
      myVocab.name === "我的生词本" &&
      Boolean(savedWord) &&
      savedWord.ipa === "əˈdæpt" &&
      savedWord.meaning.includes("【词#"),
    JSON.stringify(savedWord ?? null),
  );

  /* ── 再次选同一个词：加入按钮已存在（新增返回 added: false） ── */
  await page.keyboard.press("Escape");
  await sleep(200);
  check("按 Esc 先只关掉划词浮层，阅读收件箱仍然开着", (await pop(page).count()) === 0 && (await dialogOpen(page)));

  /* ── 选整句：译文走句子提示词，没有「加入生词本」 ── */
  const sentence = "Small selection tools make it easy to translate a sentence and save a useful word before it slips away.";
  const pickedSentence = await selectTextInPreview(page, sentence);
  check("在正文里选中整句", pickedSentence.startsWith("Small selection tools"), JSON.stringify(pickedSentence).slice(0, 80));
  await waitFor(async () => ((await pop(page).count()) === 1 ? true : null), 8000);
  check("整句浮层标题为「划词翻译」", (await pop(page).locator(".kn-selection-pop-title").innerText()) === "划词翻译");
  const sentenceReply = await waitFor(async () => {
    const text = await pop(page).locator(".kn-selection-translation").innerText().catch(() => "");
    return text.includes("【译#") ? text : null;
  }, 12000);
  check("整句出现译文", Boolean(sentenceReply), (sentenceReply ?? "").slice(0, 60));
  const sentenceRequest = fixture.chatRequests.at(-1);
  check(
    "整句走句子提示词（非词条），把原文交给模型",
    Boolean(sentenceRequest) &&
      !sentenceRequest.system.includes("词典编辑") &&
      sentenceRequest.system.includes("只输出译文") &&
      sentenceRequest.user.includes("原文：Small selection tools"),
    sentenceRequest?.system?.slice(0, 60),
  );
  check(
    "整句不显示离线词典区，也不显示「加入生词本」",
    (await pop(page).locator(".kn-selection-dict").count()) === 0 &&
      (await pop(page).locator('button[aria-label="加入生词本"]').count()) === 0,
  );

  /* ── 失败提示与重试 ── */
  await page.keyboard.press("Escape");
  await sleep(200);
  fixture.setMode("bad");
  const pickedAgain = await selectTextInPreview(page, "Offline dictionaries");
  check("再次选中短语触发请求", Boolean(pickedAgain));
  const badError = await waitFor(async () => {
    const text = await pop(page).locator(".kn-selection-error").innerText().catch(() => "");
    return /模型返回了空内容|模型没有返回译文/.test(text) ? text : null;
  }, 12000);
  check("模型返回空内容时给出中文错误", Boolean(badError), badError ?? "");
  fixture.setMode("ok");
  await pop(page).locator('button[aria-label="重试划词翻译"]').click();
  const retried = await waitFor(async () => {
    const text = await pop(page).locator(".kn-selection-translation").innerText().catch(() => "");
    return text.includes("【词#") || text.includes("【译#") ? text : null;
  }, 12000);
  check("点「重试」重新请求并显示译文，错误行消失", Boolean(retried) && (await pop(page).locator(".kn-selection-error").count()) === 0, retried ?? "");

  /* ── 点浮层外收起浮层 ── */
  // 点阅读收件箱的标题栏（在浮层外、不在遮罩上）：只该收起浮层，不该关掉整个收件箱。
  await page.locator(".kn-reader-title").click({ position: { x: 8, y: 8 } });
  const closedByOutside = await waitFor(async () => ((await pop(page).count()) === 0 ? true : null), 4000);
  check("点浮层外收起划词浮层", Boolean(closedByOutside));
  check("点浮层外只收起浮层，收件箱仍开着", (await page.locator(".kn-dialog.kn-reader").count()) === 1);

  /* ── 中文文章：默认原文不显示双语栏，选中中文译为英文 ── */
  await page.keyboard.press("Escape");
  const dialogClosed = await waitFor(async () => ((await page.locator(".kn-dialog.kn-reader").count()) === 0 ? true : null), 8000);
  check("没有划词浮层时按 Esc 关闭阅读收件箱", Boolean(dialogClosed));
  await openReaderViaDebug(page);
  const zhPreview = await clipUrl(page, `${base}/zh.html`, "这是一篇中文文章");
  check("剪藏中文文章并预览", Boolean(zhPreview));
  check("中文文章不出现双语栏", (await page.locator(".kn-reader-bilingual").count()) === 0);
  const zhPicked = await selectTextInPreview(page, "这是一篇中文文章");
  check("选中中文段落", zhPicked.includes("这是一篇中文文章"), zhPicked);
  const zhPop = await waitFor(async () => ((await pop(page).count()) === 1 ? true : null), 8000);
  check("中文选区弹出划词浮层", Boolean(zhPop));
  check("中文选区目标语言为「译成英文」", (await pop(page).locator(".kn-selection-pop-target").innerText()) === "译成英文");
  const zhReply = await waitFor(async () => {
    const text = await pop(page).locator(".kn-selection-translation").innerText().catch(() => "");
    return text.includes("【英文译文】") ? text : null;
  }, 12000);
  check("中文选区得到英文译文", Boolean(zhReply));
  const zhRequest = fixture.chatRequests.at(-1);
  check(
    "中文选区提示词要求只输出英文译文",
    Boolean(zhRequest) &&
      zhRequest.system.includes("Output only the translation") &&
      zhRequest.user.includes("Text: 这是一篇中文文章"),
    zhRequest?.user?.slice(0, 80),
  );

  /* ── 未配置写作模型：给出中文错误 ── */
  await page.keyboard.press("Escape");
  await sleep(200);
  await page.evaluate(() =>
    window.__kn.ai.settings(
      { text: { baseUrl: "", model: "" }, image: { baseUrl: "", model: "" } },
      { text: "", image: "" },
    ),
  );
  await selectTextInPreview(page, "第三段");
  await selectTextInPreview(page, "第二段继续补充中文内容");
  const noConfig = await waitFor(async () => {
    const text = await pop(page).locator(".kn-selection-error").innerText().catch(() => "");
    return text.includes("先到「AI 设置」里填写作模型的接口地址") ? text : null;
  }, 8000);
  check("未配置写作模型时给出中文错误", Boolean(noConfig), noConfig ?? "");

  check("没有控制台错误", consoleErrors.length === 0, consoleErrors.join(" | "));
  check("全程没有外部网络请求", externalRequests.length === 0, externalRequests.slice(0, 5).join(" | "));
  writeFileSync(
    path.join(reports, "selection-accept.json"),
    JSON.stringify({ when: new Date().toISOString(), results, vault, chatRequests: fixture.chatRequests }, null, 2),
    "utf8",
  );
} catch (err) {
  check("验收过程没有抛错", false, String(err?.stack ?? err));
  writeFileSync(
    path.join(reports, "selection-accept.json"),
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
  console.log(`\nselection-accept：通过 ${passed}/${results.length}`);
  process.exit(passed === results.length ? 0 : 1);
}
