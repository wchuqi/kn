/**
 * 摸鱼背单词（PLAN §113）真窗口验收：
 * 主窗口「更多 → 摸鱼背单词」打开独立小窗 → 单词卡 / 中文释义默认直接显示 / 评分写进本地状态 →
 * 一键缩成 44×44 小图标、点图标恢复 → 词本管理：41 套预置词本分 14 组、搜索过滤、
 * 切预置词本（牛津 3000 / 雅思 7000）、粘贴导入自建词本、改每日新词 →
 * 检查全程没有外部网络请求、状态只落在本机配置目录。
 * 真人例句库（PLAN §118）：首词 aged 显示 Tatoeba 真人例句与高亮、换一句、
 * 导入 beginning / kubernetes 抽检《Casablanca》电影台词与「暂无真人例句」空态。
 * 可用性修复（PLAN §130）：真人例句按相似度去重（aged 4 句，近重复的
 * 「They have two children aged five and seven.」被合并、义项并入保留句）；
 * 点缩略图 / 「换一张」切预置图时例句与义项跟着图走（配图、例句、义项 / 释义联动）；
 * 上一个 / 下一个单词按词本顺序浏览、不改学习队列与进度；
 * 小窗可调大小（Rust 窗口 resizable(true)、卡面 8 向缩放手柄、收起再展开保留用户尺寸）；
 * 收起态的 44×44 图标按住拖动（位移 ≥4px）不会误触展开。
 * 离线预置配图库（PLAN §124）：不配生图 Key 时，预置库里的词（aged / attend）直接显示
 * 256×256 离线预置图，带 4 张缩略图条、预置配图 i/N 标注，点缩略图 / 「换一张」离线切换，
 * 点图放大、Esc 关闭；管理面板显示 799 张 / 200 词 / v5-scene / 14.0 MB 并把内嵌库
 * 落到本机 vocab/preset/。预置库里没有的词（beginning、kubernetes）才回退：未配 Key 时提示
 * 「这个词没有离线预置图，且还没配置生图密钥」，配了 Key 后走本机假生图接口。
 * 单词配图（PLAN §120 生图回退）：请求只发往用户配置的接口，图片只缓存在本机
 * vocab/images/；一个单词对应一张图（不区分词本）：index.json 以归一化单词为键，接口
 * 返回的 1×1 PNG 落盘前缩成 256×256 JPEG 小图；同一单词在另一本词本里直接复用。
 * 逐图场景简述（PLAN §134）：预置库 v5-scene 的 799 张图每张各有自己的 scene_brief 并写进
 * 各自的 prompt（同一单词的几张图 prompt 互不相同），库内 799 条 prompt 两两不同。
 * 生图提示词带当前主例句、场景与词典义项（v3-sense）：旧版只按释义生成的 v1 图不再命中
 * 缓存、自动重生成并删旧文件；「换一句」到词典例句后「换一张」用新例句 + 义项重写提示词。
 * 全屏与配图自适应（PLAN §137）：右上角「全屏」让系统窗口铺满当前显示器（inner = screen），
 * 1:1 预置图与生图回退图都按剩余空间等比放大（方形、远大于 150）；Esc 先关预览再退出全屏，
 * 退出后还原 380×560 / 用户尺寸 460×640；全屏里点「—」先退出全屏再缩成 44×44 小图标。
 * 单词发音（PLAN §136）：词卡单词行带喇叭按钮（aria-label=朗读单词），点击调用本机 Windows
 * 离线 SAPI 语音（vocab_speak，美式 en-US 优先、英式可回退），管理面板「单词发音」口音下拉
 * 切 uk / us 写回配置；只断言接线与语音回报，不依赖扬声器是否出声。
 *
 * 用法：
 *   node scripts/vocab-accept.mjs
 *   KN_EXE=1 node scripts/vocab-accept.mjs   # 连已经启动的调试版，自己不再拉进程（需先打开一个库）
 *
 * 报告写到 samples/reports/vocab-accept.json，截图 samples/reports/vocab-accept.png /
 * vocab-accept-collapsed.png / vocab-accept-manager.png / vocab-accept-fullscreen.png /
 * vocab-accept-speech.png / vocab-accept-speech-settings.png。
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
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
const presetDir = path.join(configDir, "vocab", "preset");
const presetDbFile = path.join(presetDir, "images.db");
const embeddedPresetDb = path.join(root, "src-tauri", "assets", "vocab", "images.db");
const presetCacheDir = path.join(presetDir, "cache");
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

// 等本机配图索引不再变化：请求数 + index.json 键集合都静下来，避免和 Rust 落盘抢写。
async function settleImageWrites(quietMs = 900, timeout = 15000) {
  const deadline = Date.now() + timeout;
  let last = "";
  let stableSince = Date.now();
  while (Date.now() < deadline) {
    const sig = `${imageRequests.length}|${Object.keys(readImageIndex()).sort().join(",")}`;
    if (sig !== last) {
      last = sig;
      stableSince = Date.now();
    } else if (Date.now() - stableSince >= quietMs) {
      return last;
    }
    await sleep(150);
  }
  return last;
}

// 卡面配图就绪：可见且自然宽度 > 0；预置图与生图缩略图都应是 256。
async function waitCardImage(page, expected = 256, timeout = 12000) {
  return waitFor(async () => {
    const img = page.locator(".kn-vocab-image-img").first();
    const visible = await img.isVisible().catch(() => false);
    const natural = await img.evaluate((el) => el.naturalWidth).catch(() => 0);
    return visible && natural > 0 && (expected == null || natural === expected) ? { natural } : null;
  }, timeout);
}

async function waitPresetCard(page, timeout = 10000) {
  return waitFor(async () => {
    if ((await page.locator(".kn-vocab-image.is-preset").count()) !== 1) return null;
    const img = await waitCardImage(page, 256, 4000);
    if (!img) return null;
    const thumbs = await page.locator(".kn-vocab-preset-thumb").count();
    const note = await innerText(page, ".kn-vocab-idea");
    return { natural: img.natural, thumbs, note };
  }, timeout);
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

// 全屏验收（PLAN §137）：原生窗口是否全屏、内尺寸与屏幕尺寸、右上角按钮、配图框与容器尺寸。
const fullscreenState = (page) =>
  page.evaluate(async () => {
    const rect = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height) };
    };
    let native = null;
    try {
      native = await window.__TAURI_INTERNALS__.invoke("plugin:window|is_fullscreen", { label: "vocab" });
    } catch (e) {
      native = String(e);
    }
    const img = document.querySelector(".kn-vocab-image-img");
    const ib = img?.getBoundingClientRect();
    return {
      inner: { w: window.innerWidth, h: window.innerHeight },
      screen: { w: window.screen.width, h: window.screen.height },
      native,
      cls: document.querySelector(".kn-vocab")?.className ?? "",
      buttons: [...document.querySelectorAll(".kn-vocab-head-actions .kn-vocab-icon")].map((b) => ({
        label: b.getAttribute("aria-label"),
        pressed: b.getAttribute("aria-pressed"),
      })),
      resizeHandles: document.querySelectorAll(".kn-vocab-resize").length,
      image: rect(".kn-vocab-image"),
      frame: rect(".kn-vocab-image-frame"),
      img: ib
        ? { w: Math.round(ib.width), h: Math.round(ib.height), natural: img.naturalWidth, fit: getComputedStyle(img).objectFit }
        : null,
      preset: Boolean(document.querySelector(".kn-vocab-image.is-preset")),
      notice: document.querySelector(".kn-vocab-window-notice")?.textContent ?? "",
    };
  });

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

  // 第一张卡：释义常显、评分「良好」→ 进学习队列、newToday +1。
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
    "首词 aged 显示 Tatoeba 真人例句与中文译文（去重后 4 句，计数 1/4）",
    firstWord === "aged" &&
      exEn1 === "He has two children, aged 4 and 1." &&
      exZh1.includes("他有") &&
      exScene1 === "日常" &&
      exSource1 === "Tatoeba 语料" &&
      exIndex1 === "1/4",
    `${firstWord} · ${exEn1} · ${exZh1} · ${exScene1} · ${exSource1} · ${exIndex1}`,
  );
  check("例句里标出高亮词形", exHit1.toLowerCase() === "aged", exHit1);

  // 例句去重（PLAN §130）：真人库读取时按归一化 LCS 相似度去掉近重复句，
  // aged 只剩 4 句；Tatoeba 的「They have two children aged five and seven.」被合并，
  // 它的词典义项挂到保留句上（保留句仍是先出现的那句原文）。
  const agedExamplesRaw = await vocabPage.evaluate(async () => {
    try {
      return await window.__TAURI_INTERNALS__.invoke("vocab_examples", { word: "aged" });
    } catch {
      return null;
    }
  });
  check(
    "aged 的真人例句按相似度去重：4 句、无「five and seven」近重复、义项并入保留句",
    Array.isArray(agedExamplesRaw) &&
      agedExamplesRaw.length === 4 &&
      agedExamplesRaw[0].en === "He has two children, aged 4 and 1." &&
      agedExamplesRaw[0].sense.includes("年龄为") &&
      agedExamplesRaw.every((e) => !String(e.en).includes("five and seven")) &&
      agedExamplesRaw[1].en === "She's a middle-aged fat woman." &&
      agedExamplesRaw[2].en === "My father aged a lot since last year." &&
      agedExamplesRaw[3].en === "She looks after her aged parents.",
    Array.isArray(agedExamplesRaw) ? `${agedExamplesRaw.length} 句：${agedExamplesRaw.map((e) => e.en).join(" | ")}` : "读不到例句",
  );

  // 离线预置配图库（PLAN §124）：还没配置任何生图 Key，aged 直接显示库里的 4 张离线图。
  const agedPreset = await waitPresetCard(vocabPage);
  check(
    "未配生图 Key 时首词 aged 直接显示 256×256 离线预置图（不经生图接口）",
    Boolean(agedPreset) && agedPreset.natural === 256 && imageRequests.length === 0,
    `${agedPreset ? `${agedPreset.natural}px` : "没出预置图"} · 请求 ${imageRequests.length}`,
  );
  check(
    "预置配图有 4 张缩略图并标注「预置配图 1/4 · 日常」",
    Boolean(agedPreset) && agedPreset.thumbs === 4 && agedPreset.note.startsWith("预置配图 1/4 · 日常"),
    agedPreset ? `${agedPreset.thumbs} 张 · ${agedPreset.note}` : "没有缩略图条",
  );
  // 释义常显真窗口首屏（PLAN §138）：不点击 — 不按空格，释义区已经直接显示中文释义与当前例句的义项，
  // 没有「点击或空格显示释义」提示 / 眼睛图标 / is-open 状态，也不是可点击折叠的按钮。
  const firstMeaning = await innerText(vocabPage, ".kn-vocab-meaning-full");
  const firstSense = await innerText(vocabPage, ".kn-vocab-meaning-sense");
  const firstHintCount = await vocabPage.locator(".kn-vocab-meaning-hint").count();
  check(
    "首屏不点任何地方，释义区已经直接显示中文释义与当前义项，没有「点击或空格显示释义」提示",
    (await vocabPage.locator(".kn-vocab-meaning").count()) === 1 &&
      firstMeaning.length > 0 &&
      firstSense.length > 0 &&
      firstHintCount === 0 &&
      (await vocabPage.locator(".kn-vocab-meaning.is-open").count()) === 0 &&
      (await vocabPage.locator(".kn-vocab-meaning button").count()) === 0 &&
      (await vocabPage.locator(".kn-vocab-meaning svg").count()) === 0,
    `${firstSense} · ${firstMeaning.slice(0, 30)}`,
  );
  const gradesDisabledFirst = await vocabPage.locator(".kn-vocab-grade:disabled").count();
  check(
    "释义常显后评分不被揭示状态门控：首屏四个评分按钮全部可用",
    (await vocabPage.locator(".kn-vocab-grade").count()) === 4 && gradesDisabledFirst === 0,
    `disabled=${gradesDisabledFirst}`,
  );
  check(
    "例句与释义独立：未做任何揭示操作时例句已经可见，且例句区不被释义区包含",
    (await vocabPage.locator(".kn-vocab-meaning .kn-vocab-examples").count()) === 0 &&
      (await vocabPage.locator(".kn-vocab-body > .kn-vocab-examples").count()) === 1 &&
      (await vocabPage.locator(".kn-vocab-body > .kn-vocab-meaning").count()) === 1,
  );

  // 「换一句」先切到第 2 句（middle-aged，2/4），配图按例句跟着切到第 2 张。
  await vocabPage.click(".kn-vocab-ex-next");
  const agedEx2 = await waitFor(async () => {
    const t = await innerText(vocabPage, ".kn-vocab-ex-en");
    const note = await innerText(vocabPage, ".kn-vocab-idea");
    return t === "She's a middle-aged fat woman." ? { t, note } : null;
  }, 4000);
  check(
    "「换一句」切到该词下一条例句（2/4）并让预置图跟随例句切到第 2 张",
    Boolean(agedEx2) &&
      (await innerText(vocabPage, ".kn-vocab-ex-index")) === "2/4" &&
      agedEx2.note.includes("预置配图 2/4 · 日常"),
    agedEx2 ? `${agedEx2.t} · ${agedEx2.note}` : "没换到第 2 句",
  );

  // 配图 / 例句 / 义项 / 释义联动（PLAN §130）：当前例句是第 2 句时，
  // 点第 3 张缩略图（原词典例句已被去重合并，按义项「adj. 年龄为, 时年」反查）→
  // 例句跟着回到第 1 句（1/4）、图注是第 3 张的义项。
  await vocabPage.locator(".kn-vocab-preset-thumb").nth(2).click();
  const afterThumb = await waitFor(async () => {
    const note = await innerText(vocabPage, ".kn-vocab-idea");
    const active = await vocabPage
      .locator(".kn-vocab-preset-thumb.is-active")
      .getAttribute("aria-label")
      .catch(() => "");
    const ex = await innerText(vocabPage, ".kn-vocab-ex-en");
    const index = await innerText(vocabPage, ".kn-vocab-ex-index");
    const sense = await innerText(vocabPage, ".kn-vocab-ex-sense");
    return note.includes("预置配图 3/4") && active.includes("第 3 张") ? { note, active, ex, index, sense } : null;
  }, 5000);
  check(
    "点选第 3 张预置缩略图：配图切到第 3 张、例句跟着回到第 1 句（1/4）并显示该义项",
    Boolean(afterThumb) &&
      afterThumb.note.includes("adj. 年龄为, 时年") &&
      afterThumb.ex === "He has two children, aged 4 and 1." &&
      afterThumb.index === "1/4" &&
      afterThumb.sense === "adj. 年龄为, 时年" &&
      imageRequests.length === 0,
    afterThumb ? `${afterThumb.note} · ${afterThumb.active} · ${afterThumb.ex} (${afterThumb.index}) · ${afterThumb.sense}` : "没切到第 3 张",
  );

  // 「换一张」离线轮换到第 4 张（例句「She looks after her aged parents.」），
  // 例句跟着切到 4/4、义项标签是「年老的」；不请求生图接口。
  await vocabPage.click(".kn-vocab-image-refresh");
  const afterRotate = await waitFor(async () => {
    const note = await innerText(vocabPage, ".kn-vocab-idea");
    if (!note.includes("预置配图 4/4")) return null;
    const ex = await innerText(vocabPage, ".kn-vocab-ex-en");
    const index = await innerText(vocabPage, ".kn-vocab-ex-index");
    const sense = await innerText(vocabPage, ".kn-vocab-ex-sense");
    return ex === "She looks after her aged parents." ? { note, ex, index, sense } : null;
  }, 5000);
  const rotateTitle = await vocabPage.locator(".kn-vocab-image-refresh").getAttribute("title").catch(() => "");
  check(
    "多张预置图时「换一张」离线切到下一张：例句同步到 4/4，标注「预置配图 4/4 · adj. 年老的, 年迈的, 高龄的」（不请求生图接口）",
    Boolean(afterRotate) &&
      afterRotate.note.includes("adj. 年老的, 年迈的, 高龄的") &&
      afterRotate.index === "4/4" &&
      afterRotate.sense === "adj. 年老的, 年迈的, 高龄的" &&
      String(rotateTitle).includes("离线预置 4 张") &&
      imageRequests.length === 0,
    afterRotate ? `${afterRotate.note} · ${afterRotate.ex} (${afterRotate.index}) · ${rotateTitle}` : "没切到第 4 张",
  );
  await vocabPage.click(".kn-vocab-image-open");
  await vocabPage.waitForSelector(".kn-vocab-lightbox", { timeout: 5000 });
  const agedLightbox = await waitFor(async () => {
    const img = vocabPage.locator(".kn-vocab-lightbox-img").first();
    const visible = await img.isVisible().catch(() => false);
    const natural = await img.evaluate((el) => el.naturalWidth).catch(() => 0);
    return visible && natural > 0 ? { natural } : null;
  }, 5000);
  check("点击预置配图放大预览（256×256）", Boolean(agedLightbox) && agedLightbox.natural === 256, agedLightbox ? `${agedLightbox.natural}px` : "没有预览图");
  await vocabPage.keyboard.press("Escape");
  await waitFor(async () => (await vocabPage.locator(".kn-vocab-lightbox").count()) === 0, 5000);
  check("Esc 关闭配图预览（不收起小窗）", (await vocabPage.locator(".kn-vocab-lightbox").count()) === 0 && (await vocabPage.locator(".kn-vocab.is-collapsed").count()) === 0);

  // 全屏与配图自适应（PLAN §137）：右上角「全屏」让系统窗口铺满当前显示器，
  // 1:1 配图按剩余空间等比放大；Esc 先关预览、再退出全屏；退出后还原 380×560。
  const fsButtons = await vocabPage.evaluate(() =>
    [...document.querySelectorAll(".kn-vocab-head-actions .kn-vocab-icon")].map((b) => ({
      label: b.getAttribute("aria-label"),
      pressed: b.getAttribute("aria-pressed"),
    })),
  );
  check(
    "右上角新增「全屏」按钮：顺序为 词本与设置 → 全屏 → 收起，初始 aria-pressed=false",
    fsButtons.length === 3 &&
      fsButtons[0].label === "词本与设置" &&
      fsButtons[1].label === "全屏" &&
      fsButtons[1].pressed === "false" &&
      fsButtons[2].label === "隐藏成小图标",
    fsButtons.map((b) => `${b.label}${b.pressed === null ? "" : `(${b.pressed})`}`).join(" → "),
  );
  await vocabPage.click('.kn-vocab-head-actions .kn-vocab-icon[aria-label="全屏"]');
  const fsEntered = await waitFor(async () => {
    const s = await fullscreenState(vocabPage);
    return s.native === true &&
      s.cls.includes("is-fullscreen") &&
      Math.abs(s.inner.w - s.screen.w) <= 2 &&
      Math.abs(s.inner.h - s.screen.h) <= 2
      ? s
      : null;
  }, 8000);
  check(
    "点「全屏」：系统窗口铺满当前显示器（inner = screen、原生 is_fullscreen=true、按钮变「退出全屏」、缩放手柄隐藏）",
    Boolean(fsEntered) &&
      fsEntered.buttons[1]?.label === "退出全屏" &&
      fsEntered.buttons[1]?.pressed === "true" &&
      fsEntered.resizeHandles === 0 &&
      fsEntered.notice === "",
    fsEntered
      ? `${fsEntered.inner.w}×${fsEntered.inner.h} / screen ${fsEntered.screen.w}×${fsEntered.screen.h} · native=${fsEntered.native} · 按钮 ${fsEntered.buttons.map((b) => b.label).join("/")} · 手柄 ${fsEntered.resizeHandles}`
      : "没有进入全屏",
  );
  const fsExpectedSide =
    fsEntered?.image && fsEntered?.frame
      ? Math.min(fsEntered.image.w, fsEntered.image.h - (fsEntered.preset ? 44 : 0))
      : 0;
  check(
    "全屏配图自适应：1:1 预置图按剩余空间等比放大（方形、远大于 150、≈min(容器宽, 容器高−44)、object-fit: cover）",
    Boolean(fsEntered?.frame && fsEntered?.img) &&
      Math.abs(fsEntered.frame.w - fsEntered.frame.h) <= 2 &&
      fsEntered.frame.w > 150 &&
      Math.abs(fsEntered.frame.w - fsExpectedSide) <= 4 &&
      fsEntered.img.w > 150 &&
      fsEntered.img.w === fsEntered.img.h &&
      fsEntered.img.fit === "cover",
    fsEntered?.frame
      ? `frame ${fsEntered.frame.w}×${fsEntered.frame.h} · img ${fsEntered.img?.w}×${fsEntered.img?.h} · 容器 ${fsEntered.image?.w}×${fsEntered.image?.h} · 期望 ${fsExpectedSide}`
      : "没有配图框",
  );
  await vocabPage.screenshot({ path: path.join(reports, "vocab-accept-fullscreen.png") }).catch(() => undefined);
  // 全屏里点图放大：Esc 先关预览（仍全屏），再按 Esc 退出全屏并还原 380×560。
  await vocabPage.click(".kn-vocab-image-open");
  await vocabPage.waitForSelector(".kn-vocab-lightbox", { timeout: 5000 });
  await vocabPage.keyboard.press("Escape");
  await waitFor(async () => (await vocabPage.locator(".kn-vocab-lightbox").count()) === 0, 5000);
  const fsAfterLightboxEsc = await fullscreenState(vocabPage);
  check(
    "全屏里点图放大：Esc 只关预览、仍保持全屏",
    fsAfterLightboxEsc.native === true &&
      fsAfterLightboxEsc.cls.includes("is-fullscreen") &&
      (await vocabPage.locator(".kn-vocab-lightbox").count()) === 0,
    `native=${fsAfterLightboxEsc.native} · lightbox=${await vocabPage.locator(".kn-vocab-lightbox").count()}`,
  );
  await vocabPage.keyboard.press("Escape");
  const fsExited = await waitFor(async () => {
    const s = await fullscreenState(vocabPage);
    return s.native === false &&
      !s.cls.includes("is-fullscreen") &&
      Math.abs(s.inner.w - 380) <= 2 &&
      Math.abs(s.inner.h - 560) <= 2
      ? s
      : null;
  }, 8000);
  check(
    "再按 Esc 退出全屏：还原 380×560、按钮回「全屏」、缩放手柄与 150×150 配图回来",
    Boolean(fsExited) &&
      fsExited.buttons[1]?.label === "全屏" &&
      fsExited.buttons[1]?.pressed === "false" &&
      fsExited.resizeHandles === 1 &&
      Boolean(fsExited.frame) &&
      Math.abs(fsExited.frame.w - 150) <= 2 &&
      Math.abs(fsExited.frame.h - 150) <= 2 &&
      fsExited.img?.w === 150 &&
      fsExited.img?.h === 150,
    fsExited
      ? `${fsExited.inner.w}×${fsExited.inner.h} · frame ${fsExited.frame?.w}×${fsExited.frame?.h} · img ${fsExited.img?.w}×${fsExited.img?.h} · 手柄 ${fsExited.resizeHandles}`
      : "没有退出全屏",
  );
  // 再进一次，用右上角「退出全屏」按钮退出。
  await vocabPage.click('.kn-vocab-head-actions .kn-vocab-icon[aria-label="全屏"]');
  await waitFor(async () => {
    const s = await fullscreenState(vocabPage);
    return s.native === true && s.cls.includes("is-fullscreen") ? s : null;
  }, 8000);
  await vocabPage.click('.kn-vocab-head-actions .kn-vocab-icon[aria-label="退出全屏"]');
  const fsExitedByButton = await waitFor(async () => {
    const s = await fullscreenState(vocabPage);
    return s.native === false &&
      !s.cls.includes("is-fullscreen") &&
      Math.abs(s.inner.w - 380) <= 2 &&
      Math.abs(s.inner.h - 560) <= 2
      ? s
      : null;
  }, 8000);
  check(
    "再进全屏后点右上角「退出全屏」按钮：同样还原 380×560",
    Boolean(fsExitedByButton) && fsExitedByButton.buttons[1]?.label === "全屏",
    fsExitedByButton ? `${fsExitedByButton.inner.w}×${fsExitedByButton.inner.h}` : "没有还原",
  );
  // 全屏里打开管理面板：Esc 先退出全屏，管理面板保持打开。
  await vocabPage.click('.kn-vocab-head-actions .kn-vocab-icon[aria-label="全屏"]');
  await waitFor(async () => {
    const s = await fullscreenState(vocabPage);
    return s.native === true && s.cls.includes("is-fullscreen") ? s : null;
  }, 8000);
  await vocabPage.click(".kn-vocab-head-actions .kn-vocab-icon:first-child");
  await vocabPage.waitForSelector(".kn-vocab-manager", { timeout: 5000 });
  await vocabPage.keyboard.press("Escape");
  const fsManagerEsc = await waitFor(async () => {
    const s = await fullscreenState(vocabPage);
    return s.native === false &&
      !s.cls.includes("is-fullscreen") &&
      Math.abs(s.inner.w - 380) <= 2 &&
      Math.abs(s.inner.h - 560) <= 2
      ? s
      : null;
  }, 8000);
  const managerStillOpen = (await vocabPage.locator(".kn-vocab-manager").count()) === 1;
  check(
    "全屏里打开管理面板按 Esc：退出全屏并还原 380×560，管理面板保持打开",
    Boolean(fsManagerEsc) && managerStillOpen,
    fsManagerEsc ? `${fsManagerEsc.inner.w}×${fsManagerEsc.inner.h} · manager=${managerStillOpen}` : "没有退出全屏",
  );
  await vocabPage.click(".kn-vocab-head-actions .kn-vocab-icon:first-child");
  await vocabPage.waitForSelector(".kn-vocab-word", { timeout: 5000 });

  // 释义区常显当前例句的义项（配图、例句、义项 / 释义联动）：当前是第 4 句「年老的」，
  // 不点击也直接显示该义项，再显示完整中文释义；释义区本身是常显 div，不是可点击折叠的按钮。
  const meaningCount = await vocabPage.locator(".kn-vocab-meaning").count();
  const meaningTagName = await vocabPage.locator(".kn-vocab-meaning").evaluate((el) => el.tagName);
  const meaningSense = await innerText(vocabPage, ".kn-vocab-meaning-sense");
  const meaningFull = await innerText(vocabPage, ".kn-vocab-meaning-full");
  check(
    "词卡释义区是常显 div（不是可点击折叠的按钮），当前例句义项“adj. 年老的, 年迈的, 高龄的”直接可见",
    meaningCount === 1 &&
      meaningTagName === "DIV" &&
      meaningSense === "adj. 年老的, 年迈的, 高龄的" &&
      meaningFull.includes("年老的"),
    `${meaningTagName} · ${meaningSense || "（没显示义项）"} · ${meaningFull.slice(0, 40)}`,
  );

  // 「换一句」回到第 1 句（1/4）：图跟随回第 1 张（日常），义项区跟着变成合并后的义项。
  await vocabPage.click(".kn-vocab-ex-next");
  const agedBackTo1 = await waitFor(async () => {
    const ex = await innerText(vocabPage, ".kn-vocab-ex-en");
    return ex === "He has two children, aged 4 and 1." ? ex : null;
  }, 4000);
  const backTo1Index = await innerText(vocabPage, ".kn-vocab-ex-index");
  const backTo1Note = await innerText(vocabPage, ".kn-vocab-idea");
  const backTo1Sense = await innerText(vocabPage, ".kn-vocab-meaning-sense");
  check(
    "「换一句」从第 4 句绕回第 1 句：例句 1/4、配图跟回第 1 张（日常）、释义区义项跟着变",
    Boolean(agedBackTo1) &&
      backTo1Index === "1/4" &&
      backTo1Note.includes("预置配图 1/4 · 日常") &&
      backTo1Sense === "adj. 年龄为, 时年",
    `${backTo1Index} · ${backTo1Note} · ${backTo1Sense}`,
  );
  // 第 2 句（middle-aged）没有义项：释义区仍然常显，义项区不再显示上一条的义项。
  await vocabPage.click(".kn-vocab-ex-next");
  await waitFor(async () => (await innerText(vocabPage, ".kn-vocab-ex-en")) === "She's a middle-aged fat woman.", 4000);
  check(
    "例句没有义项时释义区不残留上一条的义项（.kn-vocab-meaning-sense 消失）",
    (await vocabPage.locator(".kn-vocab-meaning").count()) === 1 &&
      (await vocabPage.locator(".kn-vocab-meaning-sense").count()) === 0 &&
      (await innerText(vocabPage, ".kn-vocab-ex-index")) === "2/4",
    `义项节点 ${await vocabPage.locator(".kn-vocab-meaning-sense").count()} 个`,
  );

  const beforeRate = await snapshot(vocabPage);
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

  // 可选性修复⑤（PLAN §130）：收起态小图标按住拖动 4px 就进入窗口拖动、不误触展开。
  // 用 DOM 指针事件验证：拖动后仍收起，再单击才展开。（真实窗口拖动依赖 OS 鼠标）
  const dotBox = await vocabPage.locator(".kn-vocab-dot").boundingBox();
  if (dotBox) {
    await vocabPage.mouse.move(dotBox.x + dotBox.width / 2, dotBox.y + dotBox.height / 2);
    await vocabPage.mouse.down();
    await vocabPage.mouse.move(dotBox.x + dotBox.width / 2 + 10, dotBox.y + dotBox.height / 2 + 8, { steps: 4 });
    await sleep(150);
    await vocabPage.mouse.up();
    await sleep(250);
  }
  const afterDrag = await vocabPage.evaluate(() => ({
    collapsed: Boolean(document.querySelector(".kn-vocab.is-collapsed")),
    notice: document.querySelector(".kn-vocab-window-notice")?.textContent ?? "",
    w: window.innerWidth,
    h: window.innerHeight,
  }));
  check(
    "收起小图标可按住拖动位置：位移 ≥4px 不误触展开，窗口保持 44×44 无提示",
    Boolean(dotBox) && afterDrag.collapsed && afterDrag.w <= 46 && afterDrag.h <= 46 && afterDrag.notice === "",
    dotBox ? `${afterDrag.w}×${afterDrag.h} collapsed=${afterDrag.collapsed} notice=${afterDrag.notice || "无"}` : "没有小图标",
  );

  await vocabPage.click(".kn-vocab-dot");
  await vocabPage.waitForSelector(".kn-vocab-word", { timeout: 8000 });
  const expandedSize = await waitFor(async () => {
    const s = await innerSize(vocabPage);
    return Math.abs(s.w - 380) <= 2 && Math.abs(s.h - 560) <= 2 ? s : null;
  }, 5000);
  check("点小图标恢复 380×560 单词卡", Boolean(expandedSize), expandedSize ? `${expandedSize.w}×${expandedSize.h}` : "没恢复");

  // 可选性修复④（PLAN §130）：小窗可以手动调整大小。
  // 先核对 8 个方向的缩放手柄都在、位置贴着窗口四边/四角；原生窗口可缩放；拖角后尺寸保住。
  const resizeHandles = await vocabPage.evaluate(() => {
    const dirs = ["North", "East", "South", "West", "NorthEast", "SouthEast", "SouthWest", "NorthWest"];
    return dirs.map((d) => {
      const el = document.querySelector(`.kn-vocab-resize-${d}`);
      if (!el) return { d, found: false };
      const r = el.getBoundingClientRect();
      return {
        d,
        found: true,
        w: Math.round(r.width),
        h: Math.round(r.height),
        x: Math.round(r.x),
        y: Math.round(r.y),
        cursor: getComputedStyle(el).cursor,
        pe: getComputedStyle(el).pointerEvents,
      };
    });
  });
  const handlesOk =
    resizeHandles.every((h) => h.found && h.w >= 4 && h.h >= 4 && h.pe !== "none") &&
    resizeHandles.find((h) => h.d === "North").y <= 2 &&
    resizeHandles.find((h) => h.d === "South").y + resizeHandles.find((h) => h.d === "South").h >= 556 &&
    resizeHandles.find((h) => h.d === "West").x <= 2 &&
    resizeHandles.find((h) => h.d === "East").x + resizeHandles.find((h) => h.d === "East").w >= 376 &&
    resizeHandles.find((h) => h.d === "North").cursor.includes("ns-resize") &&
    resizeHandles.find((h) => h.d === "East").cursor.includes("ew-resize") &&
    resizeHandles.find((h) => h.d === "NorthWest").cursor.includes("nwse-resize") &&
    resizeHandles.find((h) => h.d === "NorthEast").cursor.includes("nesw-resize");
  check(
    "小窗四边与四角共 8 个缩放手柄：贴边、可点、光标方向正确（N/S 为 ns-resize、E/W 为 ew-resize、对角为 nwse/nesw）",
    handlesOk,
    resizeHandles.map((h) => `${h.d}:${h.found ? `${h.w}×${h.h}@${h.x},${h.y} ${h.cursor}` : "缺"}`).join(" | "),
  );
  const resizable = await vocabPage.evaluate(async () => {
    try {
      return await window.__TAURI_INTERNALS__.invoke("plugin:window|is_resizable", { label: "vocab" });
    } catch {
      return null;
    }
  });
  check("原生小窗是 resizable（Rust 侧 .resizable(true)）", resizable === true, String(resizable));

  // 合成 DOM mousedown 调 startResizeDragging：不报错、不出窗口提示；合成事件不会改变尺寸。
  const eastHandle = await vocabPage.locator(".kn-vocab-resize-East").boundingBox();
  if (eastHandle) {
    await vocabPage.mouse.move(eastHandle.x + eastHandle.width / 2, eastHandle.y + eastHandle.height / 2);
    await vocabPage.mouse.down();
    await sleep(120);
    await vocabPage.mouse.up();
  }
  const afterHandleDown = await vocabPage.evaluate(() => ({
    notice: document.querySelector(".kn-vocab-window-notice")?.textContent ?? "",
    w: window.innerWidth,
    h: window.innerHeight,
  }));
  check("按住缩放手柄拖动不报错（startResizeDragging 正常调用、无窗口提示）", afterHandleDown.notice === "", afterHandleDown.notice || "无提示");

  // 用户把窗口拉成 460×640：Esc 收起成 44×44 后再点小图标，恢复的是 460×640（不是默认 380×560）。
  const userResize = await vocabPage.evaluate(async () => {
    try {
      await window.__TAURI_INTERNALS__.invoke("plugin:window|set_size", {
        label: "vocab",
        value: { Logical: { width: 460, height: 640 } },
      });
      await new Promise((r) => setTimeout(r, 300));
      return { ok: true, w: window.innerWidth, h: window.innerHeight };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  });
  await vocabPage.keyboard.press("Escape");
  await vocabPage.waitForSelector(".kn-vocab.is-collapsed", { timeout: 5000 });
  const collapsedAgain = await waitFor(async () => {
    const s = await innerSize(vocabPage);
    return s.w <= 46 && s.h <= 46 ? s : null;
  }, 5000);
  await vocabPage.click(".kn-vocab-dot");
  await vocabPage.waitForSelector(".kn-vocab-word", { timeout: 8000 });
  const restoredUser = await waitFor(async () => {
    const s = await innerSize(vocabPage);
    return Math.abs(s.w - 460) <= 2 && Math.abs(s.h - 640) <= 2 ? s : null;
  }, 5000);
  check(
    "拖大后的窗口（460×640）：Esc 收起 44×44 → 再点小图标恢复 460×640（保留用户尺寸，不是 380×560）",
    userResize.ok && Boolean(collapsedAgain) && Boolean(restoredUser),
    userResize.ok
      ? `收起 ${collapsedAgain ? `${collapsedAgain.w}×${collapsedAgain.h}` : "未收起"} → 恢复 ${restoredUser ? `${restoredUser.w}×${restoredUser.h}` : "不是 460×640"}`
      : `set_size 失败：${userResize.error}`,
  );
  // 还原到默认 380×560，后面的验收步骤按默认尺寸布局。
  await vocabPage.evaluate(async () => {
    await window.__TAURI_INTERNALS__.invoke("plugin:window|set_size", {
      label: "vocab",
      value: { Logical: { width: 380, height: 560 } },
    });
  });
  await waitFor(async () => {
    const s = await innerSize(vocabPage);
    return Math.abs(s.w - 380) <= 2 && Math.abs(s.h - 560) <= 2 ? s : null;
  }, 5000);

  // 全屏与用户尺寸（PLAN §137）：460×640 进全屏 → 点「—」收起 44×44（先退出全屏）→ 点小图标恢复 460×640（不是全屏）。
  await vocabPage.evaluate(async () => {
    await window.__TAURI_INTERNALS__.invoke("plugin:window|set_size", {
      label: "vocab",
      value: { Logical: { width: 460, height: 640 } },
    });
  });
  await waitFor(async () => {
    const s = await innerSize(vocabPage);
    return Math.abs(s.w - 460) <= 2 && Math.abs(s.h - 640) <= 2 ? s : null;
  }, 5000);
  await vocabPage.click('.kn-vocab-head-actions .kn-vocab-icon[aria-label="全屏"]');
  const fsFrom460 = await waitFor(async () => {
    const s = await fullscreenState(vocabPage);
    return s.native === true &&
      s.cls.includes("is-fullscreen") &&
      Math.abs(s.inner.w - s.screen.w) <= 2 &&
      Math.abs(s.inner.h - s.screen.h) <= 2
      ? s
      : null;
  }, 8000);
  await vocabPage.click('.kn-vocab-head-actions .kn-vocab-icon[aria-label="隐藏成小图标"]');
  await vocabPage.waitForSelector(".kn-vocab.is-collapsed", { timeout: 5000 });
  const fsCollapsed = await waitFor(async () => {
    const s = await fullscreenState(vocabPage);
    return s.native === false && !s.cls.includes("is-fullscreen") && s.inner.w <= 46 && s.inner.h <= 46 ? s : null;
  }, 8000);
  await vocabPage.click(".kn-vocab-dot");
  await vocabPage.waitForSelector(".kn-vocab-word", { timeout: 8000 });
  const fsDotRestored = await waitFor(async () => {
    const s = await fullscreenState(vocabPage);
    return s.native === false &&
      !s.cls.includes("is-fullscreen") &&
      Math.abs(s.inner.w - 460) <= 2 &&
      Math.abs(s.inner.h - 640) <= 2
      ? s
      : null;
  }, 8000);
  check(
    "460×640 进全屏后点「—」：先退出全屏再缩成 44×44 小图标；点小图标恢复 460×640（不是全屏）",
    Boolean(fsFrom460) && Boolean(fsCollapsed) && Boolean(fsDotRestored),
    fsFrom460
      ? `全屏 ${fsFrom460.inner.w}×${fsFrom460.inner.h} → 收起 ${fsCollapsed ? `${fsCollapsed.inner.w}×${fsCollapsed.inner.h}` : "未收起"} → 恢复 ${fsDotRestored ? `${fsDotRestored.inner.w}×${fsDotRestored.inner.h}` : "不是 460×640"}`
      : "没有进入全屏",
  );
  // 还原到默认 380×560，后面的验收步骤按默认尺寸布局。
  await vocabPage.evaluate(async () => {
    await window.__TAURI_INTERNALS__.invoke("plugin:window|set_size", {
      label: "vocab",
      value: { Logical: { width: 380, height: 560 } },
    });
  });
  await waitFor(async () => {
    const s = await innerSize(vocabPage);
    return Math.abs(s.w - 380) <= 2 && Math.abs(s.h - 560) <= 2 ? s : null;
  }, 5000);

  // 键盘背词：释义常显（空格不再揭示、也不再改变释义显示），数字 3 评分下一张。
  const secondWord = (await currentWord(vocabPage)).trim();
  const meaningBeforeSpace = await innerText(vocabPage, ".kn-vocab-meaning-full");
  await vocabPage.keyboard.press(" ");
  await sleep(200);
  const meaningAfterSpace = await innerText(vocabPage, ".kn-vocab-meaning-full");
  const spaceIsOpen = await vocabPage.locator(".kn-vocab-meaning.is-open").count();
  const spaceHint = await vocabPage.locator(".kn-vocab-meaning-hint").count();
  check(
    "空格不再揭示释义（释义区没有 is-open / 提示节点，释义仍然显示）",
    Boolean(secondWord) &&
      spaceIsOpen === 0 &&
      spaceHint === 0 &&
      meaningBeforeSpace.length > 0 &&
      meaningAfterSpace === meaningBeforeSpace,
    `${secondWord} · ${meaningBeforeSpace.slice(0, 30)}`,
  );
  await vocabPage.keyboard.press("3");
  const afterKey = await waitFor(async () => {
    const s = await snapshot(vocabPage);
    const c = s.cards.find((x) => x.word === secondWord);
    return c && c.reps > 0 ? s : null;
  });
  check("数字键 3 评分下一张", Boolean(afterKey) && afterKey?.newToday === 2, `newToday=${afterKey?.newToday}`);

  // 可选性修复③（PLAN §130）：上一个 / 下一个单词按词本卡片顺序浏览，不改学习进度与队列。
  const browseBefore = await snapshot(vocabPage);
  const browseStartWord = (await currentWord(vocabPage)).trim();
  await vocabPage.click('.kn-vocab-step[aria-label="下一个单词"]');
  const steppedNext = await waitFor(async () => {
    const w = (await currentWord(vocabPage)).trim();
    return w && w !== browseStartWord ? w : null;
  }, 4000);
  const snapAfterNext = await snapshot(vocabPage);
  await vocabPage.click('.kn-vocab-step[aria-label="上一个单词"]');
  const steppedBack = await waitFor(async () => {
    const w = (await currentWord(vocabPage)).trim();
    return w === browseStartWord ? w : null;
  }, 4000);
  const snapAfterBack = await snapshot(vocabPage);
  const intact = (a, b) =>
    JSON.stringify(a.cards.map((c) => [c.word, c.reps, c.state, c.due])) ===
    JSON.stringify(b.cards.map((c) => [c.word, c.reps, c.state, c.due]));
  check(
    "「下一个单词」切到本词本的下一个词，「上一个单词」回到原词（不评分、不改状态）",
    Boolean(steppedNext) && Boolean(steppedBack) && intact(browseBefore, snapAfterNext) && intact(browseBefore, snapAfterBack) &&
      browseBefore.newToday === snapAfterNext.newToday && snapAfterNext.newToday === snapAfterBack.newToday,
    `${browseStartWord} → ${steppedNext ?? "没切"} → ${steppedBack ?? "没回来"}`,
  );
  const noticeAfterBrowse = await vocabPage.locator(".kn-vocab-window-notice").count();
  check("切换单词不出窗口提示", noticeAfterBrowse === 0, `${noticeAfterBrowse} 条提示`);

  // 更多 → 摸鱼背单词 再次触发不重复开窗，只把已有小窗显示出来。
  await mainPage.evaluate(() => window.__kn.openVocabWindow());
  await sleep(500);
  const vocabPages = context.pages().filter((p) => p.url().includes("vocab=1"));
  check("再次打开不重复创建小窗", vocabPages.length === 1, `共 ${vocabPages.length} 个 vocab 页面`);

  // 词本管理：切词本、导入自建词本、设置每日新词；此时仍未配生图 Key。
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

  const presetStatsText = await waitFor(async () => {
    const t = await innerText(vocabPage, "[data-preset-stats]");
    return t.includes("799 张 / 200 个单词") ? t : null;
  }, 5000);
  const managerText = await innerText(vocabPage, ".kn-vocab-manager");
  check(
    "管理面板「离线预置配图库」显示 799 张 / 200 词 / 1 套词本 / v5-scene / 14.0 MB（生图区仅补充词）",
    Boolean(presetStatsText) &&
      presetStatsText.includes("覆盖 1 套词本") &&
      presetStatsText.includes("提示词版本 v5-scene") &&
      presetStatsText.includes("库体积 14.0 MB") &&
      managerText.includes("单词配图（生图接口，仅补充词）") &&
      managerText.includes("离线预置图优先"),
    presetStatsText ?? "没读出来",
  );
  const cacheFiles = existsSync(presetCacheDir) ? readdirSync(presetCacheDir).filter((f) => f.endsWith(".jpg")) : [];
  check(
    "内嵌预置库落到本机 vocab/preset/images.db（与仓库内嵌库同为 14721024 字节）并解出 JPEG 缓存",
    existsSync(presetDbFile) &&
      statSync(presetDbFile).size === statSync(embeddedPresetDb).size &&
      statSync(presetDbFile).size === 14721024 &&
      cacheFiles.length >= 2 &&
      existsSync(path.join(presetCacheDir, "1.jpg")),
    `${existsSync(presetDbFile) ? statSync(presetDbFile).size : 0} 字节 · ${cacheFiles.length} 张缓存`,
  );
  // 逐图场景简述（PLAN §134）：内嵌库的 799 张图每张各有自己的 scene_brief 且写进各自的 prompt，
  // 同一单词的不同用例 prompt 互不相同（不再一套通用模板、不再几张图共用同一句）。
  const presetDb = new DatabaseSync(embeddedPresetDb, { readOnly: true });
  const presetPromptVersion = presetDb.prepare("SELECT value AS v FROM meta WHERE key = 'prompt_version'").get()?.v;
  const presetCols = presetDb.prepare("SELECT name FROM pragma_table_info('images')").all().map((r) => r.name);
  const presetImgStats = presetDb
    .prepare("SELECT COUNT(*) AS images, COUNT(DISTINCT prompt) AS prompts, COUNT(DISTINCT scene_brief) AS briefs, SUM(CASE WHEN trim(scene_brief) <> '' AND instr(prompt, scene_brief) > 0 THEN 1 ELSE 0 END) AS embedded FROM images")
    .get();
  const agedRows = presetDb
    .prepare("SELECT example_index, example_en, scene_brief, prompt FROM images WHERE word = 'aged' ORDER BY example_index, id")
    .all();
  const attendRows = presetDb
    .prepare("SELECT example_index, example_en, scene_brief, prompt FROM images WHERE word = 'attend' ORDER BY example_index, id")
    .all();
  const argumentRows = presetDb
    .prepare("SELECT example_index, example_en, scene_brief, prompt FROM images WHERE word = 'argument' ORDER BY example_index, id")
    .all();
  presetDb.close();
  check(
    "内嵌预置库 meta 记 prompt_version=v5-scene，images 表 21 列含 scene_brief；799 张图的 scene_brief 各不相同且都嵌在自己的 prompt 里",
    presetPromptVersion === "v5-scene" &&
      presetCols.length === 21 &&
      presetCols.includes("scene_brief") &&
      presetImgStats.images === 799 &&
      presetImgStats.prompts === 799 &&
      presetImgStats.briefs === 799 &&
      presetImgStats.embedded === 799,
    `meta ${presetPromptVersion} · ${presetCols.length} 列 · ${JSON.stringify(presetImgStats)}`,
  );
  const agedBriefOk =
    agedRows.length === 4 &&
    agedRows.every((r) => r.prompt.includes(r.scene_brief) && r.scene_brief.length > 120) &&
    agedRows.some((r) => r.example_en === "He has two children, aged 4 and 1." && r.scene_brief.startsWith("A smiling father kneels on a play mat") && r.scene_brief.includes("toddler")) &&
    agedRows.some((r) => r.example_en === "She's a middle-aged fat woman." && r.scene_brief.includes("kitchen")) &&
    agedRows.some((r) => r.example_en === "She looks after her aged parents." && r.scene_brief.includes("aged parents"));
  check(
    "逐图简述按例句设计：aged 四张图分别写「游戏垫上的父亲和两个孩子」「厨房里盛汤的中年女人」「门口的一对夫妻与学龄孩子」「扶着年迈父母散步」",
    agedBriefOk,
    agedRows.map((r) => `${r.example_index}: ${r.scene_brief.slice(0, 42)}…`).join(" | "),
  );
  const attendBriefOk =
    attendRows.length === 4 &&
    attendRows.some((r) => /conference|Tokyo|suitcase|lan yard|lanyard/i.test(r.scene_brief)) &&
    attendRows.some((r) => /auditorium|meeting|hundred/i.test(r.scene_brief)) &&
    attendRows.some((r) => /school|children|father/i.test(r.scene_brief)) &&
    attendRows.some((r) => /nurse|clinic|bandag/i.test(r.scene_brief));
  check(
    "attend 的四张图也各按自己的义项写简述（会议 / 礼堂听众 / 送孩子上学 / 护士照料）",
    attendBriefOk,
    attendRows.map((r) => `${r.example_index}: ${r.scene_brief.slice(0, 42)}…`).join(" | "),
  );
  const argumentBriefOk =
    argumentRows.length === 4 &&
    argumentRows.every((r) => r.prompt.includes(r.scene_brief) && r.scene_brief.length > 120) &&
    argumentRows.some((r) => r.example_en === "The argument ended in a fight." && /pub|bar|fight|pointing/i.test(r.scene_brief)) &&
    argumentRows.some((r) => r.example_en === "Let's patch up our argument." && /park bench|quarrel|handshake|smiling/i.test(r.scene_brief)) &&
    argumentRows.some((r) => r.example_en === "They had an argument about money." && /kitchen|bills|coins|calculator/i.test(r.scene_brief)) &&
    argumentRows.some((r) => r.example_en === "There is a strong argument for lowering taxes." && /podium|parliament|chart|report/i.test(r.scene_brief));
  check(
    "第二批新增词 argument 的四张图也各按自己的例句写简述（酒吧争吵 / 公园和解 / 厨房账单 / 议会演讲）",
    argumentBriefOk,
    argumentRows.map((r) => `${r.example_index}: ${r.scene_brief.slice(0, 42)}…`).join(" | "),
  );

  // 搜索框过滤：输入「雅思」只剩雅思组，清空恢复 41 行。
  await vocabPage.fill('input[aria-label="搜索词本"]', "雅思");
  await waitFor(async () => (await vocabPage.locator(".kn-vocab-book-row").count()) === 4);
  const filteredRows = await vocabPage.locator(".kn-vocab-book-row").count();
  const filteredGroups = await vocabPage.locator(".kn-vocab-book-group-title span:first-child").allInnerTexts();
  check("搜索「雅思」过滤出 4 套雅思词本", filteredRows === 4 && filteredGroups.length === 1 && filteredGroups[0] === "雅思", `${filteredRows} 行 / ${filteredGroups.join(",")}`);
  await vocabPage.fill('input[aria-label="搜索词本"]', "");
  await waitFor(async () => (await vocabPage.locator(".kn-vocab-book-row").count()) === 41);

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
  await vocabPage.waitForSelector(".kn-vocab-word", { timeout: 5000 });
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
  check(
    "电影台词没有中文时不显示空行、计数为 1/6 且有换一句",
    (await innerText(vocabPage, ".kn-vocab-ex-index")) === "1/6" && (await vocabPage.locator(".kn-vocab-ex-next").count()) === 1,
  );

  // 非预置词 + 未配 Key：卡面明确提示「没有离线预置图且还没配置生图密钥」，不请求任何接口。
  const unconfiguredText = await waitFor(async () => {
    const t = await innerText(vocabPage, ".kn-vocab-image-state.is-unconfigured");
    return t.includes("这个词没有离线预置图") && t.includes("还没配置生图密钥") ? t : null;
  }, 8000);
  check(
    "未配置 Key 的非预置词（beginning）卡面提示「这个词没有离线预置图，且还没配置生图密钥」（无缩略图、0 请求）",
    Boolean(unconfiguredText) &&
      (await vocabPage.locator(".kn-vocab-image.is-preset").count()) === 0 &&
      (await vocabPage.locator(".kn-vocab-preset-strip").count()) === 0 &&
      (await vocabPage.locator(".kn-vocab-image-img").count()) === 0 &&
      imageRequests.length === 0,
    `${unconfiguredText ?? "没提示"} · 请求 ${imageRequests.length}`,
  );
  check(
    "未配置提示带「去设置」按钮",
    Boolean(unconfiguredText) &&
      (await vocabPage.locator(".kn-vocab-image-state.is-unconfigured .kn-vocab-image-action").count()) === 1,
  );
  await vocabPage.click(".kn-vocab-image-state.is-unconfigured .kn-vocab-image-action");
  await vocabPage.waitForSelector(".kn-vocab-manager", { timeout: 5000 });
  check("点「去设置」打开词本管理面板", (await vocabPage.locator(".kn-vocab-manager").count()) === 1);

  // 先保存生图接口地址（本机假接口），再保存 Key：Key 一保存，非预置词 beginning 就会用假接口出图。
  await vocabPage.fill("#kn-vocab-image-url", `http://127.0.0.1:${fakeImagePort}/draw-api/v1`);
  await vocabPage.locator("button", { hasText: "保存配图设置" }).click();
  const imageSettingsSaved = await waitFor(async () => {
    const t = await innerText(vocabPage, ".kn-vocab-message");
    return t.includes("配图设置已保存") ? t : null;
  }, 5000);
  const fakeUrl = `http://127.0.0.1:${fakeImagePort}/draw-api/v1`;
  const settingsSaved = await waitFor(async () => {
    const s = await snapshot(vocabPage);
    return s.settings.imageBaseUrl === fakeUrl ? s : null;
  }, 5000);
  check("管理面板保存生图接口地址", Boolean(imageSettingsSaved) && Boolean(settingsSaved), imageSettingsSaved ?? "");
  check("保存 Key 之前还没有本机 image.json", existsSync(path.join(configDir, "vocab", "image.json")) === false);
  await vocabPage.fill("#kn-vocab-image-key", "test-key");
  await vocabPage.locator("button", { hasText: "保存密钥" }).click();
  const keySaved = await waitFor(async () => {
    const t = await innerText(vocabPage, ".kn-vocab-message");
    return t.includes("生图密钥已保存") ? t : null;
  }, 5000);
  check(
    "管理面板保存生图 Key（只写本机 image.json）",
    Boolean(keySaved) && existsSync(path.join(configDir, "vocab", "image.json")),
    keySaved ?? "",
  );
  // Key 保存后当前词 beginning（无预置图）自动走假接口生成；预取队列里的 kubernetes 也会生成。等它们静下来。
  await settleImageRequests();
  await settleImageWrites();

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

  // 旧版提示词（只按释义）生成的图不再命中缓存：预置一条 v1 的 vibrate 旧图，
  // 导入含 vibrate 的自建词本后应自动按「释义 + 义项 + 例句 + 场景」重生成，并删掉旧文件。
  await settleImageRequests();
  await settleImageWrites();
  mkdirSync(imagesDir, { recursive: true });
  const oldVibrateFile = "old-vibrate-v1.jpg";
  writeFileSync(path.join(imagesDir, oldVibrateFile), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  const seededIndex = readImageIndex();
  seededIndex.vibrate = {
    file: oldVibrateFile,
    meaning: "旧版只按释义生成的图",
    promptVersion: "v1",
    createdAt: 1,
  };
  writeFileSync(indexFile, JSON.stringify(seededIndex), "utf8");

  // 切回牛津 3000 回到卡面：下一张新词 attend 有预置图（不请求生图），先看它。
  await vocabPage.fill('input[aria-label="搜索词本"]', "牛津");
  await waitFor(async () => (await vocabPage.locator(".kn-vocab-book-row").count()) === 1);
  await vocabPage.locator(".kn-vocab-book-row", { hasText: "牛津 3000 核心词" }).first().click();
  const oxfordAgain = await waitFor(async () => {
    const s = await snapshot(vocabPage);
    return s.activeBook === "Oxford3000" ? s : null;
  });
  check("再次切回 Oxford3000 仍保留 2 张学过的卡", Boolean(oxfordAgain) && oxfordAgain.stats.new === 3538, `new=${oxfordAgain?.stats.new}`);
  await vocabPage.fill('input[aria-label="搜索词本"]', "");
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
      (await innerText(vocabPage, ".kn-vocab-ex-index")) === "1/6",
    `${finalWord} · ${finalEn} · ${finalScene} · ${await innerText(vocabPage, ".kn-vocab-ex-index")}`,
  );
  const attendPreset = await waitPresetCard(vocabPage);
  check(
    "配了生图 Key 后 attend 仍优先显示离线预置图（4 张缩略图、从未请求生图接口）",
    Boolean(attendPreset) &&
      attendPreset.thumbs === 4 &&
      attendPreset.note.startsWith("预置配图 1/4 · 对话") &&
      ![...imageRequests].some((r) => String(r.body?.prompt ?? "").includes('"attend"')),
    attendPreset ? `${attendPreset.note} · 缩略图 ${attendPreset.thumbs} · 请求 ${imageRequests.length}` : "没显示预置图",
  );
  await vocabPage.screenshot({ path: path.join(reports, "vocab-accept.png") }).catch(() => undefined);

  // 生图回退：预置库里没有的 vibrate 导入自建词本后走假生图接口，旧 v1 图被替换并删除。
  await vocabPage.click(".kn-vocab-head-actions .kn-vocab-icon:first-child");
  await vocabPage.waitForSelector(".kn-vocab-manager", { timeout: 5000 });
  await vocabPage.fill('input[aria-label="新词本名称"]', "配图回退");
  await vocabPage.fill(".kn-vocab-textarea", "vibrate 震动");
  await vocabPage.click(".kn-vocab-btn.is-primary");
  const fallbackImported = await waitFor(async () => {
    const s = await snapshot(vocabPage);
    return s.custom.length === 3 ? s : null;
  });
  check("再导入「配图回退」（1 词，vibrate 无离线预置图）", Boolean(fallbackImported) && fallbackImported.custom[2].count === 1, fallbackImported?.custom?.[2]?.name);
  await settleImageRequests();
  await settleImageWrites();
  const vibrateMeaning = fallbackImported?.cards?.find((c) => c.word === "vibrate")?.meaning ?? "";
  const vibrateExample1 = "Passengers became nervous when the plane began to vibrate.";
  const vibrateRequest = [...imageRequests].reverse().find((r) => String(r.body?.prompt ?? "").includes('"vibrate"'));
  check(
    "配图回退请求发往配置的接口：带 Key、模型、尺寸与英文提示词",
    Boolean(vibrateRequest) &&
      vibrateRequest.auth === "Bearer test-key" &&
      vibrateRequest.body.model === "xiadeng-image-1" &&
      vibrateRequest.body.size === "1*1" &&
      vibrateRequest.body.response_format === "b64_json" &&
      String(vibrateRequest.body.prompt).includes('"vibrate"') &&
      String(vibrateRequest.body.prompt).includes(vibrateMeaning.slice(0, 8)),
    vibrateRequest ? `${vibrateRequest.body.model} · ${vibrateRequest.body.size} · ${String(vibrateRequest.body.prompt).slice(0, 60)}` : "没有请求",
  );
  check(
    "配图提示词带主例句与使用场景（不只是释义）",
    Boolean(vibrateRequest) &&
      String(vibrateRequest.body.prompt).includes(vibrateExample1) &&
      String(vibrateRequest.body.prompt).includes("Usage scene: everyday life.") &&
      String(vibrateRequest.body.prompt).includes("Draw the concrete situation described by this example sentence"),
    vibrateRequest ? String(vibrateRequest.body.prompt).slice(0, 140) : "没有请求",
  );
  await vocabPage.click(".kn-vocab-head-actions .kn-vocab-icon:first-child");
  await vocabPage.waitForSelector(".kn-vocab-word", { timeout: 5000 });
  await vocabPage.waitForSelector(".kn-vocab-ex-en", { timeout: 8000 });
  const vibrateWord = (await currentWord(vocabPage)).trim();
  const vibrateEx = await innerText(vocabPage, ".kn-vocab-ex-en");
  const vibrateImg = await waitCardImage(vocabPage, 256, 12000);
  check(
    "非预置词 vibrate 自动回退生图并在卡面显示（256×256，首条例句）",
    vibrateWord === "vibrate" && vibrateEx === vibrateExample1 && Boolean(vibrateImg),
    `${vibrateWord} · ${vibrateEx} · ${vibrateImg ? `${vibrateImg.natural}px` : "没出图"}`,
  );
  // 生图回退的非预置 1:1 图在全屏下同样按剩余空间放大（PLAN §137）。
  await vocabPage.click('.kn-vocab-head-actions .kn-vocab-icon[aria-label="全屏"]');
  const fsVibrate = await waitFor(async () => {
    const s = await fullscreenState(vocabPage);
    return s.native === true &&
      s.cls.includes("is-fullscreen") &&
      Math.abs(s.inner.w - s.screen.w) <= 2 &&
      Math.abs(s.inner.h - s.screen.h) <= 2
      ? s
      : null;
  }, 8000);
  const vibrateExpected = fsVibrate?.image && fsVibrate?.frame ? Math.min(fsVibrate.image.w, fsVibrate.image.h) : 0;
  check(
    "全屏配图自适应（生图回退的非预置 1:1 图）：方形、远大于 150、≈min(容器宽, 容器高)、object-fit: cover",
    Boolean(fsVibrate?.frame && fsVibrate?.img) &&
      Math.abs(fsVibrate.frame.w - fsVibrate.frame.h) <= 2 &&
      fsVibrate.frame.w > 150 &&
      Math.abs(fsVibrate.frame.w - vibrateExpected) <= 4 &&
      fsVibrate.img.w > 150 &&
      fsVibrate.img.w === fsVibrate.img.h &&
      fsVibrate.img.fit === "cover",
    fsVibrate?.frame
      ? `frame ${fsVibrate.frame.w}×${fsVibrate.frame.h} · img ${fsVibrate.img?.w}×${fsVibrate.img?.h} · 容器 ${fsVibrate.image?.w}×${fsVibrate.image?.h} · 期望 ${vibrateExpected}`
      : "没有配图框",
  );
  await vocabPage.click('.kn-vocab-head-actions .kn-vocab-icon[aria-label="退出全屏"]');
  await waitFor(async () => {
    const s = await fullscreenState(vocabPage);
    return s.native === false &&
      !s.cls.includes("is-fullscreen") &&
      Math.abs(s.inner.w - 380) <= 2 &&
      Math.abs(s.inner.h - 560) <= 2
      ? s
      : null;
  }, 8000);
  const vibrateEntry = readImageIndex().vibrate;
  const vibrateFile = vibrateEntry ? path.join(imagesDir, vibrateEntry.file) : "";
  const vibrateBytes = vibrateFile && existsSync(vibrateFile) ? readFileSync(vibrateFile) : Buffer.alloc(0);
  const vibrateJpeg = jpegSize(vibrateBytes);
  check(
    "配图只缓存在本机 vocab/images/（index.json + 图片文件）",
    existsSync(indexFile) &&
      (await vocabPage.evaluate(() => document.querySelector(".kn-vocab-image-img")?.getAttribute("src") ?? "")).includes("asset.localhost"),
  );
  check(
    "一个单词一张图：index.json 以单词 vibrate 为键，记录文件与释义（不是哈希）",
    Boolean(vibrateEntry) &&
      typeof vibrateEntry.file === "string" &&
      vibrateEntry.file.endsWith(".jpg") &&
      vibrateEntry.meaning === vibrateMeaning &&
      typeof vibrateEntry.createdAt === "number" &&
      !Object.keys(readImageIndex()).some((k) => /^[0-9a-f]{16}$/.test(k)),
    vibrateEntry ? `${vibrateEntry.file} · ${vibrateEntry.meaning}` : "没有 vibrate 条目",
  );
  check(
    "index.json 记录生成时的例句、场景与提示词版本，旧版 v1 图被替换并删除",
    Boolean(vibrateEntry) &&
      vibrateEntry.example === vibrateExample1 &&
      vibrateEntry.scene === "日常" &&
      vibrateEntry.promptVersion === "v3-sense" &&
      !existsSync(path.join(imagesDir, oldVibrateFile)),
    vibrateEntry ? `${vibrateEntry.scene} · ${vibrateEntry.promptVersion} · ${vibrateEntry.example}` : "没有 vibrate 条目",
  );
  check(
    "接口返回的 1×1 PNG 落盘前缩成 256×256 JPEG 小图（< 40 KB）",
    vibrateBytes.length > 0 &&
      vibrateBytes[0] === 0xff &&
      vibrateBytes[1] === 0xd8 &&
      vibrateJpeg?.width === 256 &&
      vibrateJpeg?.height === 256 &&
      vibrateBytes.length < 40_000,
    `${vibrateBytes.length} 字节 · ${vibrateJpeg ? `${vibrateJpeg.width}×${vibrateJpeg.height}` : "不是 JPEG"}`,
  );
  await vocabPage.click(".kn-vocab-image-open");
  await vocabPage.waitForSelector(".kn-vocab-lightbox", { timeout: 5000 });
  check("点击配图放大预览", (await vocabPage.locator(".kn-vocab-lightbox-img").count()) === 1);
  await vocabPage.keyboard.press("Escape");
  await waitFor(async () => (await vocabPage.locator(".kn-vocab-lightbox").count()) === 0, 5000);
  check("Esc 关闭配图预览（不收起小窗）", (await vocabPage.locator(".kn-vocab-lightbox").count()) === 0 && (await vocabPage.locator(".kn-vocab.is-collapsed").count()) === 0);

  // 换一句到第 4 条例句（词典例句，带义项 v. 振动, 颤动, 震动），再「换一张」：提示词改用当前显示的例句 + 义项。
  const vibrateExample4 = "My phone vibrated in my pocket.";
  for (const expected of ["2/4", "3/4", "4/4"]) {
    await vocabPage.click(".kn-vocab-ex-next");
    await waitFor(async () => (await innerText(vocabPage, ".kn-vocab-ex-index")) === expected, 4000);
  }
  const exFourth = await waitFor(async () => {
    const t = await innerText(vocabPage, ".kn-vocab-ex-en");
    return t === vibrateExample4 ? t : null;
  }, 4000);
  const exSense = await innerText(vocabPage, ".kn-vocab-ex-sense");
  check(
    "连点「换一句」到词典例句（4/4，带义项 v. 振动, 颤动, 震动）",
    Boolean(exFourth) && (await innerText(vocabPage, ".kn-vocab-ex-index")) === "4/4" && exSense.includes("v. 振动, 颤动, 震动"),
    `${exFourth ?? "没换到"} · ${exSense}`,
  );
  await settleImageRequests();
  await settleImageWrites();
  const beforeRefresh = imageRequests.length;
  const keysBeforeRefresh = Object.keys(readImageIndex()).length;
  await vocabPage.click(".kn-vocab-image-refresh");
  const refreshed = await waitFor(async () => {
    if (imageRequests.length <= beforeRefresh) return null;
    const img = await waitCardImage(vocabPage, 256, 4000);
    return img ? true : null;
  }, 15000);
  check("「换一张」重新请求生图接口并刷新图片", Boolean(refreshed), `请求 ${beforeRefresh} → ${imageRequests.length}`);
  const refreshRequest = [...imageRequests]
    .slice(beforeRefresh)
    .reverse()
    .find((r) => String(r.body?.prompt ?? "").includes('"vibrate"'));
  check(
    "「换一张」用当前显示的词典例句与义项重写提示词",
    Boolean(refreshRequest) &&
      String(refreshRequest.body.prompt).includes(vibrateExample4) &&
      String(refreshRequest.body.prompt).includes("Usage scene: a dictionary example.") &&
      String(refreshRequest.body.prompt).includes("Sense: v. 振动, 颤动, 震动.") &&
      !String(refreshRequest.body.prompt).includes(vibrateExample1),
    refreshRequest ? String(refreshRequest.body.prompt).slice(0, 160) : "没有请求",
  );
  const refreshedEntry = readImageIndex().vibrate;
  check(
    "「换一张」替换该单词的图：index.json 键数不变、vibrate 指向新文件且旧文件被删",
    Boolean(refreshedEntry) &&
      refreshedEntry.file !== vibrateEntry?.file &&
      refreshedEntry.example === vibrateExample4 &&
      refreshedEntry.scene === "词典例句" &&
      refreshedEntry.sense === "v. 振动, 颤动, 震动" &&
      refreshedEntry.promptVersion === "v3-sense" &&
      Object.keys(readImageIndex()).length === keysBeforeRefresh &&
      existsSync(path.join(imagesDir, refreshedEntry.file)) &&
      !existsSync(vibrateFile),
    `${vibrateEntry?.file} → ${refreshedEntry?.file} · 键数 ${keysBeforeRefresh}`,
  );
  await vocabPage.screenshot({ path: path.join(reports, "vocab-accept.png") }).catch(() => undefined);
  await settleImageRequests();
  await settleImageWrites();

  // 一个单词一张图（不区分词本）：另一本词本里的 vibrate（释义不同）直接复用同一张图，不再请求接口。
  await vocabPage.click(".kn-vocab-head-actions .kn-vocab-icon:first-child");
  await vocabPage.waitForSelector(".kn-vocab-manager", { timeout: 5000 });
  await vocabPage.fill('input[aria-label="新词本名称"]', "配图复用");
  await vocabPage.fill(".kn-vocab-textarea", "vibrate 振动（另一本词本）");
  await vocabPage.click(".kn-vocab-btn.is-primary");
  const reuseImported = await waitFor(async () => {
    const s = await snapshot(vocabPage);
    return s.custom.length === 4 ? s : null;
  });
  check("再导入「配图复用」（1 词，vibrate 释义不同）", Boolean(reuseImported) && reuseImported.custom[3].count === 1, reuseImported?.custom?.[3]?.name);
  await vocabPage.click(".kn-vocab-head-actions .kn-vocab-icon:first-child");
  await vocabPage.waitForSelector(".kn-vocab-word", { timeout: 5000 });
  const reuseWord = (await currentWord(vocabPage)).trim();
  const reuseMeaning = reuseImported?.cards?.find((c) => c.word === "vibrate")?.meaning ?? "";
  const reuseImage = await waitCardImage(vocabPage, 256, 8000);
  await settleImageRequests();
  await settleImageWrites();
  check(
    "同一单词跨词本复用同一张图：不重复请求接口、index.json 键数与 vibrate 文件都不变",
    reuseWord === "vibrate" &&
      reuseMeaning.includes("另一本词本") &&
      Boolean(reuseImage) &&
      imageRequests.length === beforeRefresh + 1 &&
      Object.keys(readImageIndex()).length === keysBeforeRefresh &&
      readImageIndex().vibrate?.file === refreshedEntry?.file,
    `${reuseWord} · ${reuseMeaning} · 请求总数 ${imageRequests.length}`,
  );

  // 切到自建词本「我的自定义词」：moyu 没有例句，卡面显示空态而不是空白或报错。
  await vocabPage.click(".kn-vocab-head-actions .kn-vocab-icon:first-child");
  await vocabPage.waitForSelector(".kn-vocab-manager", { timeout: 5000 });
  await vocabPage.fill('input[aria-label="搜索词本"]', "");
  await vocabPage.locator(".kn-vocab-book-row", { hasText: "我的自定义词" }).first().click();
  await waitFor(async () => (await snapshot(vocabPage)).activeBook.startsWith("custom") || (await snapshot(vocabPage)).activeBook.startsWith("我的"));
  await vocabPage.click(".kn-vocab-head-actions .kn-vocab-icon:first-child");
  await vocabPage.waitForSelector(".kn-vocab-examples .is-empty", { timeout: 8000 });
  const emptyText = await innerText(vocabPage, ".kn-vocab-examples .is-empty");
  check(
    "没有例句的词（moyu）显示「暂无真人例句」空态",
    (await currentWord(vocabPage)).trim() === "moyu" && emptyText === "暂无真人例句",
    `${(await currentWord(vocabPage)).trim()} · ${emptyText}`,
  );
  await vocabPage.screenshot({ path: path.join(reports, "vocab-accept-empty.png") }).catch(() => undefined);

  // 单词发音（PLAN §136）：词卡带喇叭按钮（aria-label=朗读单词）、点击调用本机 Windows 离线语音并回报
  // 语音名与语言（美式 en-US 优先）；界面有「单词发音」口音设置，管理面板可切英式并写回配置。
  // 只断言接线、真实语音与配置持久化，不依赖扬声器是否出声（CI 无音频设备也能过）。
  const speakBtn = vocabPage.locator('button[aria-label="朗读单词"]');
  check("词卡带朗读单词的喇叭按钮", (await speakBtn.count()) === 1, `按钮数 ${await speakBtn.count()}`);
  const speech = await vocabPage.evaluate(async () => {
    try {
      const us = await window.__TAURI_INTERNALS__.invoke("vocab_speak", { word: "moyu", accent: "us" });
      const uk = await window.__TAURI_INTERNALS__.invoke("vocab_speak", { word: "moyu", accent: "uk" });
      await window.__TAURI_INTERNALS__.invoke("vocab_speak_stop");
      return { ok: true, us, uk };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  });
  check(
    "本机 Windows 离线语音可朗读（美式 en-US 优先、英式可回退）",
    speech.ok === true && speech.us && speech.uk && typeof speech.us.voice === "string" && speech.us.voice.length > 2 && speech.us.lang === "en-US" && /^en-/.test(speech.uk.lang),
    JSON.stringify(speech),
  );
  // 点喇叭按钮：状态从 speaking → 失败或成功（成功时 info 是语音名）；这里只断按钮点击不抛错。
  await speakBtn.click();
  await sleep(220);
  await vocabPage.evaluate(() => window.__TAURI_INTERNALS__.invoke("vocab_speak_stop")).catch(() => undefined);
  const speechErrorVisible = await vocabPage.locator(".kn-vocab-speak-error").count();
  check("点喇叭按钮后没有报错条", speechErrorVisible === 0, `报错条 ${speechErrorVisible}`);
  await vocabPage.click(".kn-vocab-head-actions .kn-vocab-icon:first-child");
  await vocabPage.waitForSelector(".kn-vocab-manager", { timeout: 5000 });
  const accentSelect = vocabPage.locator('select[aria-label="单词发音口音"]');
  check("管理面板有单词发音口音设置", (await accentSelect.count()) === 1, `select 数 ${await accentSelect.count()}`);
  await vocabPage.waitForSelector("#kn-vocab-speech-accent", { timeout: 5000 });
  await vocabPage.locator("#kn-vocab-speech-accent").scrollIntoViewIfNeeded();
  await sleep(150);
  await vocabPage.screenshot({ path: path.join(reports, "vocab-accept-speech-settings.png") }).catch(() => undefined);
  const beforeAccent = (await snapshot(vocabPage)).settings.speechAccent;
  await vocabPage.selectOption("#kn-vocab-speech-accent", "uk");
  const accentSaved = await waitFor(async () => {
    const s = await snapshot(vocabPage);
    return s.settings.speechAccent === "uk" ? s : null;
  });
  check(
    "切英式发音写回配置（speechAccent=uk）",
    accentSaved?.settings.speechAccent === "uk" && beforeAccent !== "uk",
    `前 ${beforeAccent} → 后 ${accentSaved?.settings.speechAccent}`,
  );
  await vocabPage.selectOption("#kn-vocab-speech-accent", "us");
  await waitFor(async () => (await snapshot(vocabPage)).settings.speechAccent === "us");
  check("切回美式发音写回配置（speechAccent=us）", (await snapshot(vocabPage)).settings.speechAccent === "us");
  await vocabPage.click(".kn-vocab-head-actions .kn-vocab-icon:first-child");
  await vocabPage.waitForSelector(".kn-vocab-word", { timeout: 8000 });
  await vocabPage.screenshot({ path: path.join(reports, "vocab-accept-speech.png") }).catch(() => undefined);

  await settleImageRequests();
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
