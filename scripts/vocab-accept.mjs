/**
 * 摸鱼背单词（PLAN §113）真窗口验收：
 * 主窗口「更多 → 摸鱼背单词」打开独立小窗 → 单词卡 / 显示释义 / 评分写进本地状态 →
 * 一键缩成 44×44 小图标、点图标恢复 → 词本管理：41 套预置词本分 14 组、搜索过滤、
 * 切预置词本（牛津 3000 / 雅思 7000）、粘贴导入自建词本、改每日新词 →
 * 检查全程没有外部网络请求、状态只落在本机配置目录。
 * 真人例句库（PLAN §118）：首词 aged 显示 Tatoeba 真人例句与高亮、换一句、
 * 导入 beginning / kubernetes 抽检《Casablanca》电影台词与「暂无真人例句」空态。
 * 单词配图（PLAN §120）：未配置 Key 时卡面提示「还没配置生图密钥」；在词本管理里填 Key 与
 * 本机假生图接口地址后，卡面显示配图、可放大预览（Esc 关闭）、可「换一张」重新生成，
 * 请求只发往用户配置的接口，图片只缓存在本机 vocab/images/。一个单词对应一张图（不区分
 * 词本）：index.json 以归一化单词为键，接口返回的 1×1 PNG 落盘前缩成 256×256 JPEG 小图；
 * 同一单词在另一本词本里直接复用，不再请求接口。
 * 配图结合例句场景（PLAN §120 修订）：提示词带当前主例句与使用场景；旧版只按释义生成的
 * v1 图不再命中缓存、自动重生成并删旧文件；「换一句」后「换一张」用新例句重写提示词。
 *
 * 用法：
 *   node scripts/vocab-accept.mjs
 *   KN_EXE=1 node scripts/vocab-accept.mjs   # 连已经启动的调试版，自己不再拉进程（需先打开一个库）
 *
 * 报告写到 samples/reports/vocab-accept.json，截图 samples/reports/vocab-accept.png /
 * vocab-accept-collapsed.png / vocab-accept-manager.png。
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
const useExe = process.env.KN_EXE === "1";
const PORT = Number(process.env.KN_CDP_PORT ?? 9238);
const configDir = process.env.KN_CONFIG_DIR ?? path.join(os.tmpdir(), "kn-accept", "vocab");
const stateFile = path.join(configDir, "vocab", "state.json");
const imagesDir = path.join(configDir, "vocab", "images");
const indexFile = path.join(imagesDir, "index.json");
const readImageIndex = () => {
  try {
    return JSON.parse(readFileSync(indexFile, "utf8"));
  } catch {
    return {};
  }
};
if (!existsSync(configDir)) mkdirSync(configDir, { recursive: true });
if (!existsSync(reports)) mkdirSync(reports, { recursive: true });
// 默认的验收配置目录是固定的临时目录：连 exe 模式不归本脚本管，其余每次从空状态开始
// （否则上一轮学过的卡 / 导入的自定义词本会让「newToday 0→1」「cards=4」这类断言漂移）。
if (!useExe && path.resolve(configDir).startsWith(path.resolve(os.tmpdir()))) {
  rmSync(path.join(configDir, "vocab"), { recursive: true, force: true });
}

const results = [];
let launched = null;
let browser = null;
let fakeImageServer = null;
let fakeImagePort = 0;
const imageRequests = [];
const consoleErrors = [];
const externalRequests = [];

// 本机假生图接口：只监听 127.0.0.1 的随机端口，返回一张 1×1 PNG 的 b64_json，
// 并记录请求体（提示词 / 模型 / 尺寸 / Authorization），用来断言配图链路而不依赖外网。
const FAKE_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
// 读 JPEG 的 SOF 段拿宽高（落盘缩略图应为 256×256）。
function jpegSize(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = buf[i + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    const len = buf.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xc3) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    i += 2 + len;
  }
  return null;
}
async function startFakeImageServer() {
  fakeImageServer = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      if (req.method === "POST" && req.url === "/draw-api/v1/images/generations") {
        let parsed = {};
        try {
          parsed = JSON.parse(body);
        } catch {
          /* 保留空对象，断言会失败 */
        }
        imageRequests.push({ auth: req.headers.authorization ?? "", body: parsed });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ data: [{ b64_json: FAKE_PNG.toString("base64") }] }));
        return;
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "not found" } }));
    });
  });
  await new Promise((resolve) => fakeImageServer.listen(0, "127.0.0.1", resolve));
  fakeImagePort = fakeImageServer.address().port;
}

function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail: detail ?? null });
  console.log(`${ok ? "✅" : "❌"} ${name}${detail === undefined ? "" : ` — ${detail}`}`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(fn, timeout = 15000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await Promise.resolve().then(fn).catch(() => null);
    if (value) return value;
    if (Date.now() >= deadline) return null;
    await sleep(150);
  }
}

// 等假生图接口的请求数稳定下来：预取是异步的（先读例句再请求），避免把预取请求算进「换一张」。
async function settleImageRequests(quietMs = 600, timeout = 8000) {
  const deadline = Date.now() + timeout;
  let last = -1;
  let stableSince = Date.now();
  while (Date.now() < deadline) {
    if (imageRequests.length !== last) {
      last = imageRequests.length;
      stableSince = Date.now();
    } else if (Date.now() - stableSince >= quietMs) {
      return last;
    }
    await sleep(100);
  }
  return imageRequests.length;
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
  if (b.contexts().length === 0) {
    await waitFor(() => b.contexts()[0], 15000);
  }
  return { browser: b, context: b.contexts()[0] };
}

async function launch() {
  const child = spawn(EXE, [], {
    cwd: path.join(root, "src-tauri"),
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}`,
      WEBVIEW2_USER_DATA_FOLDER: path.join(os.tmpdir(), `kn-vocab-webview-${process.pid}`),
      KN_CONFIG_DIR: configDir,
      KN_AUTOMATION: "1",
      // 不让外部环境里的真实 Key 干扰验收：Key 只通过管理面板写入本机 image.json。
      KN_VOCAB_IMAGE_KEY: "",
    },
    stdio: "ignore",
  });
  launched = child;
  return connect();
}

function watch(browser) {
  for (const context of browser.contexts()) {
    context.on("page", (p) => attach(p));
    for (const p of context.pages()) attach(p);
  }
}

const attached = new WeakSet();
function attach(page) {
  if (attached.has(page)) return;
  attached.add(page);
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (error) => consoleErrors.push(String(error)));
  page.on("request", (req) => {
    const url = req.url();
    if (url.startsWith("http") && !isLocalUrl(url)) externalRequests.push(url);
  });
}

const snapshot = (page) => page.evaluate(() => window.__kn.vocab.state());
const currentWord = (page) => page.locator(".kn-vocab-word").innerText().catch(() => "");
const innerText = (page, selector) => page.locator(selector).first().innerText().catch(() => "");
const innerSize = (page) =>
  page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));

async function findVocabPage(context) {
  return waitFor(() => context.pages().find((p) => p.url().includes("vocab=1")) ?? null, 25000);
}

async function main() {
  await startFakeImageServer();
  let context;
  if (useExe) {
    const conn = await connect();
    browser = conn.browser;
    context = conn.context;
  } else {
    const conn = await launch();
    browser = conn.browser;
    context = conn.context;
  }
  watch(browser);

  const mainPage = await waitFor(async () => {
    const page = context
      .pages()
      .find((p) => p.url().startsWith("http://localhost:1420") || p.url().includes("tauri.localhost"));
    return page ?? null;
  }, 30000);
  check("主窗口已就绪", Boolean(mainPage));
  if (!mainPage) throw new Error("找不到应用页面");
  await mainPage.waitForFunction(() => Boolean(window.__kn), null, { timeout: 30000 });
  await mainPage.evaluate(() => window.__kn.ready);

  // 打开方式一：标题栏「更多」菜单里的入口（真实用户路径）。
  await mainPage.click('.kn-titlebar-actions .kn-icon-btn[aria-label="更多"]');
  await waitFor(() => mainPage.locator(".kn-menu.is-right").isVisible().catch(() => false));
  const menuItem = mainPage.locator(".kn-menu.is-right .kn-menu-item", { hasText: "摸鱼背单词" });
  check("「更多」菜单里有摸鱼背单词入口", (await menuItem.count()) === 1);
  await menuItem.click();

  let vocabPage = await findVocabPage(context);
  check("打开独立小窗（label vocab，?vocab=1）", Boolean(vocabPage));
  if (!vocabPage) throw new Error("生词小窗没打开");
  attach(vocabPage);
  await vocabPage.waitForSelector(".kn-vocab:not(.kn-vocab-loading)", { timeout: 15000 });
  await vocabPage.waitForSelector(".kn-vocab-word", { timeout: 15000 });

  const initialSize = await innerSize(vocabPage);
  check(
    "初始小窗 380×560（逻辑像素）",
    Math.abs(initialSize.w - 380) <= 2 && Math.abs(initialSize.h - 560) <= 2,
    `${initialSize.w}×${initialSize.h}`,
  );
  const title = await vocabPage.title();
  check("小窗标题是「KN · 生词」", title === "KN · 生词", title);

  // 预置词本与离线状态：只读、无网络卡片。
  const snap0 = await snapshot(vocabPage);
  check("预置 41 套词本，随程序内嵌", snap0.books.length === 41, `${snap0.books.length} 套`);
  check(
    "牛津 3000 是默认词本（3540 词）",
    snap0.activeBook === "Oxford3000" && snap0.books.some((b) => b.id === "Oxford3000" && b.count === 3540),
    `activeBook=${snap0.activeBook}`,
  );
  check(
    "41 套词本分 14 组、总词数 85734",
    new Set(snap0.books.map((b) => b.category)).size === 14 &&
      snap0.books.reduce((sum, b) => sum + b.count, 0) === 85734,
    `${new Set(snap0.books.map((b) => b.category)).size} 组 / ${snap0.books.reduce((sum, b) => sum + b.count, 0)} 词`,
  );
  check(
    "词本覆盖核心 / 考试 / 学术 / 编程 / 职场",
    ["IELTS_XDF_7000", "TOEFL_ZhangHongYan", "ZaiYaoNiMing_GRE3000", "Academic_Paper_Writing", "itVocabulary", "Workplace_Slack_Email"].every((id) =>
      snap0.books.some((b) => b.id === id),
    ),
  );
  check("默认每日新词 20、目标保留率 0.9", snap0.settings.dailyNew === 20 && snap0.settings.targetRetention === 0.9);

  // 第一张卡：显示释义、评分「良好」→ 进学习队列、newToday +1。
  const firstWord = (await currentWord(vocabPage)).trim();
  check("显示当前单词", firstWord.length > 0, firstWord);
  // 真人例句库（PLAN §118）：首词 aged 的例句来自本机内嵌 gzip，卡面直接显示并与释义独立。
  await vocabPage.waitForSelector(".kn-vocab-ex-en", { timeout: 8000 });
  const exEn1 = await innerText(vocabPage, ".kn-vocab-ex-en");
  const exHit1 = await innerText(vocabPage, ".kn-vocab-ex-hit");
  const exZh1 = await innerText(vocabPage, ".kn-vocab-ex-zh");
  const exScene1 = await innerText(vocabPage, ".kn-vocab-ex-scene");
  const exSource1 = await innerText(vocabPage, ".kn-vocab-ex-source");
  const exIndex1 = await innerText(vocabPage, ".kn-vocab-ex-index");
  check(
    "首词 aged 显示 Tatoeba 真人例句与中文译文",
    firstWord === "aged" &&
      exEn1 === "He has two children, aged 4 and 1." &&
      exZh1.includes("他有") &&
      exScene1 === "日常" &&
      exSource1 === "Tatoeba 语料" &&
      exIndex1 === "1/3",
    `${firstWord} · ${exEn1} · ${exZh1} · ${exScene1} · ${exSource1} · ${exIndex1}`,
  );
  check("例句里标出高亮词形", exHit1.toLowerCase() === "aged", exHit1);
  // 单词配图（PLAN §120）：还没配置 Key 时卡面给出明确引导，而不是空白或报错。
  const unconfiguredText = await waitFor(async () => {
    const t = await innerText(vocabPage, ".kn-vocab-image-state.is-unconfigured");
    return t.includes("还没配置生图密钥") ? t : null;
  }, 8000);
  check("未配置生图 Key 时卡面提示「还没配置生图密钥」", Boolean(unconfiguredText), unconfiguredText ?? "");
  check(
    "未揭示释义时例句已经可见，且例句区不被释义区包含",
    (await vocabPage.locator(".kn-vocab-meaning.is-open").count()) === 0 &&
      (await vocabPage.locator(".kn-vocab-meaning .kn-vocab-examples").count()) === 0 &&
      (await vocabPage.locator(".kn-vocab-body > .kn-vocab-examples").count()) === 1,
  );
  await vocabPage.click(".kn-vocab-ex-next");
  const exEn2 = await waitFor(async () => {
    const t = await innerText(vocabPage, ".kn-vocab-ex-en");
    return t === "She's a middle-aged fat woman." ? t : null;
  }, 4000);
  check("「换一句」切到该词下一条例句", Boolean(exEn2) && (await innerText(vocabPage, ".kn-vocab-ex-index")) === "2/3", exEn2 ?? "");
  await vocabPage.click(".kn-vocab-meaning");
  const meaningOpen = await vocabPage.locator(".kn-vocab-meaning.is-open").count();
  check("点击释义区显示中文释义", meaningOpen === 1, await vocabPage.locator(".kn-vocab-meaning").innerText());
  const beforeRate = await snapshot(vocabPage);
  const cardBefore = beforeRate.cards.find((c) => c.word === firstWord);
  await vocabPage.click(".kn-vocab-grade.grade-3");
  const afterRate = await waitFor(async () => {
    const s = await snapshot(vocabPage);
    const c = s.cards.find((x) => x.word === firstWord);
    return c && c.reps > 0 ? s : null;
  });
  check("按「良好」评分写进本地状态", Boolean(afterRate));
  const cardAfter = afterRate?.cards.find((c) => c.word === firstWord);
  check(
    "学习卡进入 Learning 状态、稳定度与难度已赋值",
    cardAfter?.state === 1 && cardAfter.stability > 0 && cardAfter.difficulty > 0,
    `state=${cardAfter?.state} stability=${cardAfter?.stability?.toFixed?.(3)} difficulty=${cardAfter?.difficulty?.toFixed?.(3)}`,
  );
  check("今日新词从 0 变 1", beforeRate.newToday === 0 && afterRate?.newToday === 1);
  check("状态文件写在本机配置目录", existsSync(stateFile), stateFile);

  // 键盘：空格显示、数字评分、Esc 一键收起成小图标。
  await vocabPage.keyboard.press("Escape");
  await vocabPage.waitForSelector(".kn-vocab.is-collapsed", { timeout: 5000 });
  const collapsedSize = await waitFor(async () => {
    const s = await innerSize(vocabPage);
    return s.w <= 46 && s.h <= 46 ? s : null;
  }, 5000);
  check(
    "Esc 一键缩成 44×44 小图标",
    Boolean(collapsedSize) && (await vocabPage.locator(".kn-vocab-dot").count()) === 1,
    collapsedSize ? `${collapsedSize.w}×${collapsedSize.h}` : "还很大",
  );
  await vocabPage.screenshot({ path: path.join(reports, "vocab-accept-collapsed.png") }).catch(() => undefined);

  await vocabPage.click(".kn-vocab-dot");
  await vocabPage.waitForSelector(".kn-vocab-word", { timeout: 8000 });
  const expandedSize = await waitFor(async () => {
    const s = await innerSize(vocabPage);
    return Math.abs(s.w - 380) <= 2 && Math.abs(s.h - 560) <= 2 ? s : null;
  }, 5000);
  check("点小图标恢复 380×560 单词卡", Boolean(expandedSize), expandedSize ? `${expandedSize.w}×${expandedSize.h}` : "没恢复");

  // 键盘背词：空格翻释义，数字 3 评分下一张。
  const secondWord = (await currentWord(vocabPage)).trim();
  await vocabPage.keyboard.press(" ");
  await sleep(200);
  const revealedBySpace = await vocabPage.locator(".kn-vocab-meaning.is-open").count();
  check("空格键显示释义", revealedBySpace === 1 && Boolean(secondWord), secondWord);
  await vocabPage.keyboard.press("3");
  const afterKey = await waitFor(async () => {
    const s = await snapshot(vocabPage);
    const c = s.cards.find((x) => x.word === secondWord);
    return c && c.reps > 0 ? s : null;
  });
  check("数字键 3 评分下一张", Boolean(afterKey) && afterKey?.newToday === 2, `newToday=${afterKey?.newToday}`);

  // 更多 → 摸鱼背单词 再次触发不重复开窗，只把已有小窗显示出来。
  await mainPage.evaluate(() => window.__kn.openVocabWindow());
  await sleep(500);
  const vocabPages = context.pages().filter((p) => p.url().includes("vocab=1"));
  check("再次打开不重复创建小窗", vocabPages.length === 1, `共 ${vocabPages.length} 个 vocab 页面`);

  // 词本管理：切词本、导入自建词本、设置每日新词。
  await vocabPage.click(".kn-vocab-head-actions .kn-vocab-icon:first-child");
  await vocabPage.waitForSelector(".kn-vocab-manager", { timeout: 5000 });
  const bookRows = await vocabPage.locator(".kn-vocab-book-row").count();
  const groupBlocks = await vocabPage.locator(".kn-vocab-book-group").count();
  const groupTitles = await vocabPage.locator(".kn-vocab-book-group-title span:first-child").allInnerTexts();
  check("管理面板列出 41 套预置词本", bookRows === 41, `${bookRows} 行`);
  check(
    "词本按 14 个分组展示",
    groupBlocks === 14 && groupTitles.length === 14 && groupTitles[0] === "核心词汇",
    `${groupBlocks} 组：${groupTitles.join(" / ")}`,
  );
  await vocabPage.screenshot({ path: path.join(reports, "vocab-accept-manager.png") }).catch(() => undefined);
  // 搜索框过滤：输入「雅思」只剩雅思组，清空恢复 41 行。
  await vocabPage.fill('input[aria-label="搜索词本"]', "雅思");
  await waitFor(async () => (await vocabPage.locator(".kn-vocab-book-row").count()) === 4);
  const filteredRows = await vocabPage.locator(".kn-vocab-book-row").count();
  const filteredGroups = await vocabPage.locator(".kn-vocab-book-group-title span:first-child").allInnerTexts();
  check("搜索「雅思」过滤出 4 套雅思词本", filteredRows === 4 && filteredGroups.length === 1 && filteredGroups[0] === "雅思", `${filteredRows} 行 / ${filteredGroups.join(",")}`);
  await vocabPage.fill('input[aria-label="搜索词本"]', "");
  await waitFor(async () => (await vocabPage.locator(".kn-vocab-book-row").count()) === 41);

  // 单词配图（PLAN §120）：在管理面板里填本机假生图接口的 Key 与地址，保存后卡面自动出图。
  await vocabPage.fill("#kn-vocab-image-key", "test-key");
  await vocabPage.locator("button", { hasText: "保存密钥" }).click();
  const keySaved = await waitFor(async () => {
    const t = await innerText(vocabPage, ".kn-vocab-message");
    return t.includes("生图密钥已保存") ? t : null;
  }, 5000);
  check("管理面板保存生图 Key（只写本机 image.json）", Boolean(keySaved) && existsSync(path.join(configDir, "vocab", "image.json")), keySaved ?? "");
  await vocabPage.fill("#kn-vocab-image-url", `http://127.0.0.1:${fakeImagePort}/draw-api/v1`);
  await vocabPage.locator("button", { hasText: "保存配图设置" }).click();
  const imageSettingsSaved = await waitFor(async () => {
    const t = await innerText(vocabPage, ".kn-vocab-message");
    return t.includes("配图设置已保存") ? t : null;
  }, 5000);
  check("管理面板保存生图接口地址", Boolean(imageSettingsSaved), imageSettingsSaved ?? "");

  // 导入：粘贴纯文本词表（word 释义 每行一词）。
  await vocabPage.fill('input[aria-label="新词本名称"]', "我的自定义词");
  await vocabPage.fill(
    ".kn-vocab-textarea",
    "moyu 摸鱼，偷闲\nresilient 有韧性的\noffline 离线的\nlocal-first 本地优先的",
  );
  await vocabPage.click(".kn-vocab-btn.is-primary");
  const imported = await waitFor(async () => {
    const s = await snapshot(vocabPage);
    return s.custom.length === 1 ? s : null;
  });
  check("粘贴导入为新词本（4 词）", Boolean(imported) && imported.custom[0].count === 4, imported?.custom?.[0]?.name);
  check("导入后自动切换到新词本", imported?.activeBook === imported?.custom?.[0]?.id, imported?.activeBook);
  check("新词本下 cards=4、全是新卡", imported?.cards.length === 4 && imported.stats.new === 4);
  const importedWord = imported?.cards.find((c) => c.word === "moyu");
  check("释义按空白拆开：moyu → 摸鱼，偷闲", importedWord?.meaning === "摸鱼，偷闲", importedWord?.meaning);

  // 真人例句库（PLAN §118）抽检二：导入含电影台词与无例句新词的词本，回卡面看例句来源 / 出处 / 空态。
  await vocabPage.fill('input[aria-label="新词本名称"]', "例句抽检");
  await vocabPage.fill(".kn-vocab-textarea", "beginning 开始\nkubernetes 容器编排");
  await vocabPage.click(".kn-vocab-btn.is-primary");
  const importCheck = await waitFor(async () => {
    const s = await snapshot(vocabPage);
    return s.custom.length === 2 ? s : null;
  });
  check("再导入「例句抽检」（2 词）", Boolean(importCheck) && importCheck.custom[1].count === 2, importCheck?.custom?.[1]?.name);
  await vocabPage.click(".kn-vocab-head-actions .kn-vocab-icon:first-child");
  await vocabPage.waitForSelector(".kn-vocab-ex-en", { timeout: 8000 });
  const movieEn = await innerText(vocabPage, ".kn-vocab-ex-en");
  const movieScene = await innerText(vocabPage, ".kn-vocab-ex-scene");
  const movieBy = await innerText(vocabPage, ".kn-vocab-ex-by");
  const movieSource = await innerText(vocabPage, ".kn-vocab-ex-source");
  const beginningWord = (await currentWord(vocabPage)).trim();
  check(
    "beginning 显示《Casablanca》电影台词（场景 / 出处 / 来源）",
    beginningWord === "beginning" &&
      movieEn === "Louis, I think this is the beginning of a beautiful friendship." &&
      movieScene === "影视台词" &&
      movieBy.includes("Casablanca") &&
      movieSource === "电影台词" &&
      (await vocabPage.locator(".kn-vocab-ex-zh").count()) === 0,
    `${beginningWord} · ${movieEn} · ${movieScene} · ${movieBy} · ${movieSource}`,
  );
  check("电影台词没有中文时不显示空行、计数为 1/4 且有换一句", (await innerText(vocabPage, ".kn-vocab-ex-index")) === "1/4" && (await vocabPage.locator(".kn-vocab-ex-next").count()) === 1);
  await vocabPage.click(".kn-vocab-head-actions .kn-vocab-icon:first-child");
  await vocabPage.waitForSelector(".kn-vocab-manager", { timeout: 5000 });

  // 回到默认的预置词本再切回来：进度保留。
  await vocabPage.fill('input[aria-label="搜索词本"]', "牛津");
  await waitFor(async () => (await vocabPage.locator(".kn-vocab-book-row").count()) === 1);
  await vocabPage.locator(".kn-vocab-book-row", { hasText: "牛津 3000 核心词" }).first().click();
  const backToPreset = await waitFor(async () => {
    const s = await snapshot(vocabPage);
    return s.activeBook === "Oxford3000" ? s : null;
  });
  check("切回预置 Oxford3000，之前学的 2 张卡仍在", Boolean(backToPreset) && backToPreset.stats.new === 3538, `new=${backToPreset?.stats.new}`);
  await vocabPage.fill('input[aria-label="搜索词本"]', "");

  // 设置每日新词上限为 7，再切到另一套预置词本（雅思 7000）确认切换正常，最后切回自定义词本。
  await vocabPage.locator(".kn-vocab-book-row", { hasText: "雅思 7000 词" }).first().click();
  const switchedToIelts = await waitFor(async () => {
    const s = await snapshot(vocabPage);
    return s.activeBook === "IELTS_XDF_7000" ? s : null;
  });
  const xdfFirst = switchedToIelts?.cards.find((c) => c.word === "considerable");
  check(
    "切到 IELTS_XDF_7000（trans 为字符串）能读出释义与音标",
    Boolean(switchedToIelts) && switchedToIelts.cards.length === 5475 && Boolean(xdfFirst?.meaning?.includes("相当大")),
    `cards=${switchedToIelts?.cards.length} considerable=${xdfFirst?.meaning?.slice(0, 24)}`,
  );
  await vocabPage.locator(".kn-vocab-book-row", { hasText: "我的自定义词" }).first().click();
  await waitFor(async () => (await snapshot(vocabPage)).activeBook.startsWith("custom") || (await snapshot(vocabPage)).activeBook.startsWith("我的"));
  const dailyInput = vocabPage.locator("#kn-vocab-daily");
  await dailyInput.fill("7");
  await dailyInput.blur();
  const changed = await waitFor(async () => {
    const s = await snapshot(vocabPage);
    return s.settings.dailyNew === 7 ? s : null;
  });
  check("每日新词改成 7 并保存", Boolean(changed), `dailyNew=${changed?.settings.dailyNew}`);

  // 重启后仍能读到刚学的进度（状态在磁盘上，不在内存里）。
  const onDisk = JSON.parse(readFileSync(stateFile, "utf8"));
  check(
    "state.json 里保存了卡片的复习进度",
    Array.isArray(onDisk.cards) && onDisk.cards.filter((c) => c.reps > 0).length === 2,
    `${onDisk.cards?.filter?.((c) => c.reps > 0)?.length ?? "?"} 张学过`,
  );
  check("state.json 里的词本设置也落盘", onDisk.settings?.dailyNew === 7);

  // 旧版提示词（只按释义）生成的图不再命中缓存：预置一条 v1 的 attend 旧图，
  // 切回牛津后应自动按「释义 + 例句 + 场景」重生成，并删掉旧文件。
  await settleImageRequests();
  mkdirSync(imagesDir, { recursive: true });
  const oldAttendFile = "old-attend-v1.jpg";
  writeFileSync(path.join(imagesDir, oldAttendFile), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  const seededIndex = readImageIndex();
  seededIndex.attend = {
    file: oldAttendFile,
    meaning: "旧版只按释义生成的图",
    promptVersion: "v1",
    createdAt: 1,
  };
  writeFileSync(indexFile, JSON.stringify(seededIndex), "utf8");

  // 切回牛津 3000 回到卡面：下一张新词 attend 有例句，截图。
  await vocabPage.fill('input[aria-label="搜索词本"]', "牛津");
  await waitFor(async () => (await vocabPage.locator(".kn-vocab-book-row").count()) === 1);
  await vocabPage.locator(".kn-vocab-book-row", { hasText: "牛津 3000 核心词" }).first().click();
  const oxfordAgain = await waitFor(async () => {
    const s = await snapshot(vocabPage);
    return s.activeBook === "Oxford3000" ? s : null;
  });
  check("再次切回 Oxford3000 仍保留 2 张学过的卡", Boolean(oxfordAgain) && oxfordAgain.stats.new === 3538, `new=${oxfordAgain?.stats.new}`);
  await vocabPage.click(".kn-vocab-head-actions .kn-vocab-icon:first-child");
  await vocabPage.waitForSelector(".kn-vocab-word", { timeout: 5000 });
  await vocabPage.waitForSelector(".kn-vocab-ex-en", { timeout: 8000 });
  const finalWord = (await currentWord(vocabPage)).trim();
  const finalEn = await innerText(vocabPage, ".kn-vocab-ex-en");
  const finalScene = await innerText(vocabPage, ".kn-vocab-ex-scene");
  const finalByCount = await vocabPage.locator(".kn-vocab-ex-by").count();
  check(
    "牛津下一张新词 attend 显示 Tatoeba 对话例句（没有作者就不显示出处）",
    finalWord === "attend" &&
      finalEn === '"Why are you going to Japan?" "To attend a conference in Tokyo."' &&
      finalScene === "对话" &&
      finalByCount === 0 &&
      (await innerText(vocabPage, ".kn-vocab-ex-index")) === "1/3",
    `${finalWord} · ${finalEn} · ${finalScene}`,
  );
  // 单词配图（PLAN §120）：attend 的配图由本机假生图接口生成并显示，可放大、可换一张。
  const imageReady = await waitFor(async () => {
    const img = vocabPage.locator(".kn-vocab-image-img").first();
    const visible = await img.isVisible().catch(() => false);
    const natural = await img.evaluate((el) => el.naturalWidth).catch(() => 0);
    return visible && natural > 0 ? { natural } : null;
  }, 15000);
  check("卡面显示单词配图（256×256 缩略图已加载）", Boolean(imageReady) && imageReady.natural === 256, imageReady ? `naturalWidth=${imageReady.natural}` : "没出图");
  const attendMeaning = oxfordAgain?.cards.find((c) => c.word === "attend")?.meaning ?? "";
  const attendRequest = [...imageRequests].reverse().find((r) => String(r.body?.prompt ?? "").includes('"attend"'));
  const attendExample1 = '"Why are you going to Japan?" "To attend a conference in Tokyo."';
  check(
    "配图请求发往配置的接口：带 Key、模型、尺寸与英文提示词",
    Boolean(attendRequest) &&
      attendRequest.auth === "Bearer test-key" &&
      attendRequest.body.model === "xiadeng-image-1" &&
      attendRequest.body.size === "1*1" &&
      attendRequest.body.response_format === "b64_json" &&
      String(attendRequest.body.prompt).includes(attendMeaning.slice(0, 8)),
    attendRequest ? `${attendRequest.body.model} · ${attendRequest.body.size} · ${String(attendRequest.body.prompt).slice(0, 60)}` : "没有请求",
  );
  check(
    "配图提示词带主例句与使用场景（不只是释义）",
    Boolean(attendRequest) &&
      String(attendRequest.body.prompt).includes(attendExample1) &&
      String(attendRequest.body.prompt).includes("Usage scene: a dialogue / conversation.") &&
      String(attendRequest.body.prompt).includes("Draw the concrete situation described by this example sentence"),
    attendRequest ? String(attendRequest.body.prompt).slice(0, 140) : "没有请求",
  );
  const attendEntry = readImageIndex().attend;
  const attendFile = attendEntry ? path.join(imagesDir, attendEntry.file) : "";
  const attendBytes = attendFile && existsSync(attendFile) ? readFileSync(attendFile) : Buffer.alloc(0);
  const attendJpeg = jpegSize(attendBytes);
  check(
    "配图只缓存在本机 vocab/images/（index.json + 图片文件）",
    existsSync(indexFile) &&
      (await vocabPage.evaluate(() => document.querySelector(".kn-vocab-image-img")?.getAttribute("src") ?? "")).includes("asset.localhost"),
  );
  check(
    "一个单词一张图：index.json 以单词 attend 为键，记录文件与释义（不是哈希）",
    Boolean(attendEntry) &&
      typeof attendEntry.file === "string" &&
      attendEntry.file.endsWith(".jpg") &&
      attendEntry.meaning === attendMeaning &&
      typeof attendEntry.createdAt === "number" &&
      !Object.keys(readImageIndex()).some((k) => /^[0-9a-f]{16}$/.test(k)),
    attendEntry ? `${attendEntry.file} · ${attendEntry.meaning}` : "没有 attend 条目",
  );
  check(
    "index.json 记录生成时的例句、场景与提示词版本，旧版 v1 图被替换并删除",
    Boolean(attendEntry) &&
      attendEntry.example === attendExample1 &&
      attendEntry.scene === "对话" &&
      attendEntry.promptVersion === "v2-scene" &&
      !existsSync(path.join(imagesDir, oldAttendFile)),
    attendEntry ? `${attendEntry.scene} · ${attendEntry.promptVersion} · ${attendEntry.example}` : "没有 attend 条目",
  );
  check(
    "接口返回的 1×1 PNG 落盘前缩成 256×256 JPEG 小图（< 40 KB）",
    attendBytes.length > 0 &&
      attendBytes[0] === 0xff &&
      attendBytes[1] === 0xd8 &&
      attendJpeg?.width === 256 &&
      attendJpeg?.height === 256 &&
      attendBytes.length < 40_000,
    `${attendBytes.length} 字节 · ${attendJpeg ? `${attendJpeg.width}×${attendJpeg.height}` : "不是 JPEG"}`,
  );
  await vocabPage.click(".kn-vocab-image-open");
  await vocabPage.waitForSelector(".kn-vocab-lightbox", { timeout: 5000 });
  check("点击配图放大预览", (await vocabPage.locator(".kn-vocab-lightbox-img").count()) === 1);
  await vocabPage.keyboard.press("Escape");
  await waitFor(async () => (await vocabPage.locator(".kn-vocab-lightbox").count()) === 0, 5000);
  check("Esc 关闭配图预览（不收起小窗）", (await vocabPage.locator(".kn-vocab-lightbox").count()) === 0 && (await vocabPage.locator(".kn-vocab.is-collapsed").count()) === 0);
  // 换一句到第 2 条例句（家庭场景），再「换一张」：提示词应改用当前显示的例句与场景。
  await vocabPage.click(".kn-vocab-ex-next");
  const attendExample2 = "My mother will attend to the baby while I go to the dance.";
  const exSecond = await waitFor(async () => {
    const t = await innerText(vocabPage, ".kn-vocab-ex-en");
    return t === attendExample2 ? t : null;
  }, 4000);
  check("换一句到第 2 条例句（家庭场景）", Boolean(exSecond) && (await innerText(vocabPage, ".kn-vocab-ex-index")) === "2/3", exSecond ?? "");
  await settleImageRequests();
  const beforeRefresh = imageRequests.length;
  const keysBeforeRefresh = Object.keys(readImageIndex()).length;
  await vocabPage.click(".kn-vocab-image-refresh");
  const refreshed = await waitFor(async () => {
    if (imageRequests.length <= beforeRefresh) return null;
    const img = vocabPage.locator(".kn-vocab-image-img").first();
    const visible = await img.isVisible().catch(() => false);
    const natural = await img.evaluate((el) => el.naturalWidth).catch(() => 0);
    return visible && natural > 0 ? true : null;
  }, 15000);
  check("「换一张」重新请求生图接口并刷新图片", Boolean(refreshed), `请求 ${beforeRefresh} → ${imageRequests.length}`);
  const refreshRequest = [...imageRequests]
    .slice(beforeRefresh)
    .reverse()
    .find((r) => String(r.body?.prompt ?? "").includes('"attend"'));
  check(
    "「换一张」用当前显示的第 2 条例句与家庭场景重写提示词",
    Boolean(refreshRequest) &&
      String(refreshRequest.body.prompt).includes(attendExample2) &&
      String(refreshRequest.body.prompt).includes("Usage scene: family life.") &&
      !String(refreshRequest.body.prompt).includes("To attend a conference in Tokyo."),
    refreshRequest ? String(refreshRequest.body.prompt).slice(0, 140) : "没有请求",
  );
  const refreshedEntry = readImageIndex().attend;
  check(
    "「换一张」替换该单词的图：index.json 键数不变、attend 指向新文件且旧文件被删",
    Boolean(refreshedEntry) &&
      refreshedEntry.file !== attendEntry?.file &&
      refreshedEntry.example === attendExample2 &&
      refreshedEntry.scene === "家庭" &&
      refreshedEntry.promptVersion === "v2-scene" &&
      Object.keys(readImageIndex()).length === keysBeforeRefresh &&
      existsSync(path.join(imagesDir, refreshedEntry.file)) &&
      !existsSync(attendFile),
    `${attendEntry?.file} → ${refreshedEntry?.file} · 键数 ${keysBeforeRefresh}`,
  );
  await vocabPage.screenshot({ path: path.join(reports, "vocab-accept.png") }).catch(() => undefined);

  // 一个单词一张图（不区分词本）：另一本词本里的 attend（释义不同）直接复用同一张图，不再请求接口。
  await vocabPage.click(".kn-vocab-head-actions .kn-vocab-icon:first-child");
  await vocabPage.waitForSelector(".kn-vocab-manager", { timeout: 5000 });
  await vocabPage.fill('input[aria-label="新词本名称"]', "配图复用");
  await vocabPage.fill(".kn-vocab-textarea", "attend 出席（另一本词本）");
  await vocabPage.click(".kn-vocab-btn.is-primary");
  const reuseImported = await waitFor(async () => {
    const s = await snapshot(vocabPage);
    return s.custom.length === 3 ? s : null;
  });
  check("再导入「配图复用」（1 词，attend 释义不同）", Boolean(reuseImported) && reuseImported.custom[2].count === 1, reuseImported?.custom?.[2]?.name);
  await vocabPage.click(".kn-vocab-head-actions .kn-vocab-icon:first-child");
  await vocabPage.waitForSelector(".kn-vocab-word", { timeout: 5000 });
  const reuseWord = (await currentWord(vocabPage)).trim();
  const reuseMeaning = reuseImported?.cards?.find((c) => c.word === "attend")?.meaning ?? "";
  const reuseImage = await waitFor(async () => {
    const img = vocabPage.locator(".kn-vocab-image-img").first();
    const visible = await img.isVisible().catch(() => false);
    const natural = await img.evaluate((el) => el.naturalWidth).catch(() => 0);
    return visible && natural === 256 ? { natural } : null;
  }, 8000);
  check(
    "同一单词跨词本复用同一张图：不重复请求接口、index.json 键数与 attend 文件都不变",
    reuseWord === "attend" &&
      reuseMeaning.includes("另一本词本") &&
      Boolean(reuseImage) &&
      imageRequests.length === beforeRefresh + 1 &&
      Object.keys(readImageIndex()).length === keysBeforeRefresh &&
      readImageIndex().attend?.file === refreshedEntry?.file,
    `${reuseWord} · ${reuseMeaning} · 请求总数 ${imageRequests.length}`,
  );

  // 切到自建词本「我的自定义词」：moyu 没有例句，卡面显示空态而不是空白或报错。
  await vocabPage.click(".kn-vocab-head-actions .kn-vocab-icon:first-child");
  await vocabPage.waitForSelector(".kn-vocab-manager", { timeout: 5000 });
  await vocabPage.fill('input[aria-label="搜索词本"]', "");
  await vocabPage.locator(".kn-vocab-book-row", { hasText: "我的自定义词" }).first().click();
  await waitFor(async () => (await snapshot(vocabPage)).activeBook.startsWith("custom"));
  await vocabPage.click(".kn-vocab-head-actions .kn-vocab-icon:first-child");
  await vocabPage.waitForSelector(".kn-vocab-examples .is-empty", { timeout: 8000 });
  const emptyText = await innerText(vocabPage, ".kn-vocab-examples .is-empty");
  check(
    "没有例句的词（moyu）显示「暂无真人例句」空态",
    (await currentWord(vocabPage)).trim() === "moyu" && emptyText === "暂无真人例句",
    `${(await currentWord(vocabPage)).trim()} · ${emptyText}`,
  );
  await vocabPage.screenshot({ path: path.join(reports, "vocab-accept-empty.png") }).catch(() => undefined);

  check("全程没有任何外部网络请求", externalRequests.length === 0, externalRequests.join(" | "));
  check("没有控制台错误", consoleErrors.length === 0, consoleErrors.join(" | "));
  writeFileSync(
    path.join(reports, "vocab-accept.json"),
    JSON.stringify({ when: new Date().toISOString(), port: PORT, results, externalRequests, stateFile }, null, 2),
    "utf8",
  );
}

try {
  await main();
} catch (err) {
  check("验收过程没有抛错", false, String(err?.stack ?? err));
  writeFileSync(
    path.join(reports, "vocab-accept.json"),
    JSON.stringify(
      { when: new Date().toISOString(), results, error: String(err?.stack ?? err), externalRequests, consoleErrors },
      null,
      2,
    ),
    "utf8",
  );
} finally {
  await new Promise((resolve) => (fakeImageServer ? fakeImageServer.close(resolve) : resolve()));
  if (!useExe) {
    await browser?.close().catch(() => undefined);
    try {
      launched?.kill();
    } catch {
      /* ignore */
    }
    await sleep(600);
  }
  const passed = results.filter((r) => r.ok).length;
  console.log(`\nvocab-accept：通过 ${passed}/${results.length}`);
  process.exit(passed === results.length ? 0 : 1);
}
