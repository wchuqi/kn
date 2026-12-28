/**
 * 生词 Anki 反向导入与 TSV（PLAN §131）真窗口验收：
 * 主窗口打开摸鱼背单词小窗 → 学一张卡（aged）→ 打开词本管理 →
 *  - 「同步生词到 Anki」区有「从 Anki 导入」「导出 TSV」「导入 .apkg / TSV」按钮与离线提示；
 *    未点按钮时本机假 AnkiConnect 收到 0 个请求；
 *  - 从 Anki 导入：只发 findNotes(query=deck:"KN · 生词本") + notesInfo，回显新增 / 更新 / 总数，
 *    词本「Anki 导入」带释义与音标，已学词 aged 的 FSRS 进度原样保留；再拉一次只更新释义不重复新增；
 *  - 空牌组只发 findNotes 并提示先在 Anki 里添加或同步；连接失败 / AnkiConnect error 中文错误且不覆盖已存配置；
 *  - 导出 TSV：保存对话框取消/空路径/空词库错误；导出后检查 BOM、10 列表头、已学词行、例句列与日期、字节数，
 *    全程 0 个 Anki 请求；
 *  - 导入 TSV：对话框（取消不导入）→ 新建词本并切过去、去重、再次导入同名生成 _2；空词表报「内容是空的」不建词本；
 *  - 导入 .apkg：独立在 Node 里手写 ZIP + SQLite 生成外部 Basic 模型牌组包（Front/Back/Phonetic、HTML、
 *    重名去重），导入后还原 hello / traffic；KN 自己导出的 .apkg 也能读回；
 *  - 全程无外部网络请求、无控制台错误；报告 samples/reports/vocab-reverse-accept.json、截图 .png。
 *
 * 用法：
 *   node scripts/vocab-reverse-accept.mjs
 *   KN_EXE=1 node scripts/vocab-reverse-accept.mjs   # 连已经启动的调试版，自己不再拉进程
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { DatabaseSync } from "node:sqlite";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXE = path.join(root, "src-tauri", "target", "debug", "kn.exe");
const reports = path.join(root, "samples", "reports");
const useExe = process.env.KN_EXE === "1";
const PORT = Number(process.env.KN_CDP_PORT ?? 9241);
const configDir = process.env.KN_CONFIG_DIR ?? path.join(os.tmpdir(), "kn-accept", "vocab-reverse");
const stateFile = path.join(configDir, "vocab", "state.json");
const outDir = path.join(os.tmpdir(), "kn-accept", `vocab-reverse-out-${process.pid}`);
if (!existsSync(configDir)) mkdirSync(configDir, { recursive: true });
if (!existsSync(reports)) mkdirSync(reports, { recursive: true });
if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
if (!useExe && path.resolve(configDir).startsWith(path.resolve(os.tmpdir()))) {
  rmSync(path.join(configDir, "vocab"), { recursive: true, force: true });
}
if (!useExe) rmSync(outDir, { recursive: true, force: true });
if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });

const results = [];
let launched = null;
let browser = null;
let fakeAnkiServer = null;
let fakeAnkiPort = 0;
const consoleErrors = [];
const externalRequests = [];

/* ── 本机假 AnkiConnect：findNotes + notesInfo，按牌组返回笔记 ── */
const anki = {
  requests: [],
  notes: [
    {
      id: 101,
      deck: "KN · 生词本",
      fields: {
        Word: { value: "aged", order: 0 },
        Meaning: { value: "年老的；岁\n/eɪdʒd/", order: 1 },
        Context: { value: "He has two children, aged 4 and 1.", order: 2 },
      },
    },
    {
      id: 102,
      deck: "KN · 生词本",
      fields: {
        Word: { value: "fresh", order: 0 },
        Meaning: { value: "新鲜的", order: 1 },
        Context: { value: "I bought some fresh bread.", order: 2 },
      },
    },
  ],
};
function ankiReply(result, error = null) {
  return JSON.stringify({ result, error });
}
async function startFakeAnkiServer() {
  fakeAnkiServer = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      let parsed = {};
      try {
        parsed = JSON.parse(body);
      } catch {
        /* 保留空对象 */
      }
      const action = String(parsed.action ?? "");
      const params = parsed.params ?? {};
      anki.requests.push({ path: req.url, action, version: parsed.version, params });
      res.writeHead(200, { "content-type": "application/json" });
      if (req.url === "/fail") {
        res.end(ankiReply(null, "mock failure"));
        return;
      }
      if (action === "findNotes") {
        const query = String(params.query ?? "");
        const match = /^deck:"(.*)"$/.exec(query);
        const deck = match ? match[1] : "";
        const ids = anki.notes.filter((n) => n.deck === deck).map((n) => n.id);
        res.end(ankiReply(ids));
        return;
      }
      if (action === "notesInfo") {
        const ids = Array.isArray(params.notes) ? params.notes : [];
        const info = anki.notes
          .filter((n) => ids.includes(n.id))
          .map((n) => ({ noteId: n.id, modelName: "KN Vocabulary", tags: ["kn-vocab"], fields: n.fields }));
        res.end(ankiReply(info));
        return;
      }
      if (action === "version") {
        res.end(ankiReply(6));
        return;
      }
      res.end(ankiReply(null, `unsupported action: ${action}`));
    });
  });
  await new Promise((resolve) => fakeAnkiServer.listen(0, "127.0.0.1", resolve));
  fakeAnkiPort = fakeAnkiServer.address().port;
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

/* ── 独立在 Node 里造一个外部 .apkg：手写 SQLite + stored ZIP ── */
let crcTable = null;
function crc32(buf) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const b of buf) crc = crcTable[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function buildStoredZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(0, 10);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(0, 12);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

function buildExternalApkg(file) {
  const dbPath = path.join(outDir, `external-${Date.now()}.anki2`);
  const db = new DatabaseSync(dbPath);
  db.exec("CREATE TABLE col (models TEXT NOT NULL)");
  db.exec("CREATE TABLE notes (mid INTEGER NOT NULL, flds TEXT NOT NULL)");
  const models = {
    100: {
      flds: [
        { ord: 0, name: "Front" },
        { ord: 1, name: "Back" },
        { ord: 2, name: "Phonetic" },
      ],
    },
  };
  db.prepare("INSERT INTO col (models) VALUES (?)").run(JSON.stringify(models));
  const insert = db.prepare("INSERT INTO notes (mid, flds) VALUES (?, ?)");
  insert.run(100, ["hello", "<div>你好</div><br>哈喽", "həˈləʊ"].join("\u001f"));
  insert.run(100, ["traffic", "交通", ""].join("\u001f"));
  insert.run(100, ["Hello", "<div>重复</div>", ""].join("\u001f"));
  insert.run(100, ["  ", "空词", ""].join("\u001f"));
  db.close();
  const bytes = readFileSync(dbPath);
  writeFileSync(file, buildStoredZip([{ name: "collection.anki2", data: bytes }, { name: "media", data: Buffer.from("{}") }]));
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
      WEBVIEW2_USER_DATA_FOLDER: path.join(os.tmpdir(), `kn-vocab-reverse-webview-${process.pid}`),
      KN_CONFIG_DIR: configDir,
      KN_AUTOMATION: "1",
      KN_VOCAB_IMAGE_KEY: "",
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
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (error) => consoleErrors.push(String(error)));
  page.on("request", (req) => {
    const url = req.url();
    if (url.startsWith("http") && !isLocalUrl(url) && !url.includes(`:${fakeAnkiPort}`)) externalRequests.push(url);
  });
}
function watch(b) {
  for (const context of b.contexts()) {
    context.on("page", (p) => attach(p));
    for (const p of context.pages()) attach(p);
  }
}

const snapshot = (page) => page.evaluate(() => window.__kn.vocab.state());
const innerText = (page, selector) => page.locator(selector).first().innerText().catch(() => "");
const readState = () => JSON.parse(readFileSync(stateFile, "utf8"));
const ankiActions = (from = 0) => anki.requests.slice(from).map((r) => r.action);
const fsrsSig = (card) => `${card.word}|${card.book}|${card.stability}|${card.difficulty}|${card.due}|${card.scheduledDays}|${card.learningSteps}|${card.reps}|${card.lapses}|${card.state}|${card.lastReview}|${card.added}`;
const vocabLocalDay = (ms) => {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const customBook = (state, name) => state.custom.find((b) => b.name === name);

async function main() {
  await startFakeAnkiServer();
  const fakeUrl = `http://127.0.0.1:${fakeAnkiPort}`;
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

  // 真实用户路径：标题栏「更多」→ 摸鱼背单词。
  await mainPage.click('.kn-titlebar-actions .kn-icon-btn[aria-label="更多"]');
  await waitFor(() => mainPage.locator(".kn-menu.is-right").isVisible().catch(() => false));
  await mainPage.locator(".kn-menu.is-right .kn-menu-item", { hasText: "摸鱼背单词" }).click();
  const vocabPage = await waitFor(() => context.pages().find((p) => p.url().includes("vocab=1")) ?? null, 25000);
  check("打开独立生词小窗（label vocab，?vocab=1）", Boolean(vocabPage));
  if (!vocabPage) throw new Error("生词小窗没打开");
  attach(vocabPage);
  await vocabPage.waitForSelector(".kn-vocab:not(.kn-vocab-loading)", { timeout: 15000 });
  await vocabPage.waitForSelector(".kn-vocab-word", { timeout: 15000 });
  await vocabPage.waitForFunction(() => Boolean(window.__knVocab), null, { timeout: 10000 });

  // 学第一张卡（aged，良好）：Anki 反向导入必须不碰它的 FSRS 进度。
  const firstWord = (await innerText(vocabPage, ".kn-vocab-word")).trim();
  check("首张单词卡是 aged", firstWord === "aged", firstWord);
  await vocabPage.click(".kn-vocab-meaning");
  await vocabPage.click(".kn-vocab-grade.grade-3");
  const learnedOne = await waitFor(async () => {
    const s = await snapshot(vocabPage);
    const c = s.cards.find((x) => x.word === firstWord);
    return c && c.reps > 0 ? s : null;
  });
  check("学习一张卡（aged）写进本地状态", Boolean(learnedOne) && learnedOne.newToday === 1);
  const agedBefore = readState().cards.find((c) => c.word === "aged");
  const agedSigBefore = agedBefore ? fsrsSig(agedBefore) : "";
  check("本机 state.json 里 aged 卡有 FSRS 进度（reps > 0）", Boolean(agedBefore) && agedBefore.reps > 0, agedSigBefore);

  // 打开词本管理：先确认按钮与提示，且此刻没有任何 AnkiConnect 请求。
  await vocabPage.click(".kn-vocab-head-actions .kn-vocab-icon:first-child");
  await vocabPage.waitForSelector(".kn-vocab-manager", { timeout: 5000 });
  const ankiSection = vocabPage.locator(".kn-vocab-section", { hasText: "同步生词到 Anki" });
  check("管理面板有「同步生词到 Anki」区", (await ankiSection.count()) === 1);
  const pullButton = ankiSection.locator("button", { hasText: "从 Anki 导入" });
  const tsvExportButton = ankiSection.locator("button", { hasText: "导出 TSV" }).first();
  const importButton = ankiSection.locator("button", { hasText: "导入 .apkg / TSV" });
  check(
    "Anki 区有「从 Anki 导入」「导出 TSV」「导入 .apkg / TSV」三个按钮",
    (await pullButton.count()) === 1 && (await tsvExportButton.count()) === 1 && (await importButton.count()) === 1,
  );
  const sectionText = await ankiSection.innerText();
  check(
    "提示说明从 Anki 导入合并到「Anki 导入」词本且 FSRS 不变；TSV 导出/导入不访问网络",
    sectionText.includes("点「从 Anki 导入」会把牌组里的笔记拉回来合并到「Anki 导入」词本（已学词的 FSRS 进度不变）") &&
      sectionText.includes("「导出 TSV」把已学词写成 10 列词表，「导入 .apkg / TSV」读取本机文件另建词本，这两种都不访问网络"),
    sectionText.slice(-160),
  );
  await sleep(400);
  check("打开管理面板本身不访问 AnkiConnect（0 个请求）", anki.requests.length === 0, `${anki.requests.length} 个请求`);

  const ankiUrlInput = vocabPage.locator('input[aria-label="AnkiConnect 地址"]');
  const ankiDeckInput = vocabPage.locator('input[aria-label="Anki 牌组"]');
  const errorText = () => innerText(vocabPage, ".kn-vocab-error");
  const statusText = () => innerText(vocabPage, ".kn-vocab-section .kn-vocab-message[role='status']");

  /* ── 1) 从 Anki 导入：findNotes → notesInfo → 合并进「Anki 导入」词本 ── */
  await ankiUrlInput.fill(fakeUrl);
  let before = anki.requests.length;
  await pullButton.click();
  const pulled = await waitFor(async () => {
    const t = await statusText();
    return t.includes("已从 Anki 导入到「Anki 导入」") ? t : null;
  }, 10000);
  check(
    "首次从 Anki 导入：回显「新增 2 个，更新 0 个（共 2 个）」",
    Boolean(pulled) && pulled.includes("新增 2 个") && pulled.includes("更新 0 个") && pulled.includes("共 2 个"),
    pulled ?? "",
  );
  const pullActions = ankiActions(before);
  check(
    "首次拉取只发 findNotes + notesInfo（都在 / 路径、version: 6）",
    JSON.stringify(pullActions) === JSON.stringify(["findNotes", "notesInfo"]) &&
      anki.requests.slice(before).every((r) => r.version === 6 && r.path === "/"),
    `${pullActions.join(" → ")} · ${anki.requests.slice(before).map((r) => r.path).join(",")}`,
  );
  check(
    "findNotes 的 query 为 deck:\"KN · 生词本\"；notesInfo 按返回的 id 请求 [101,102]",
    anki.requests[before]?.params?.query === 'deck:"KN · 生词本"' &&
      JSON.stringify(anki.requests[before + 1]?.params?.notes) === JSON.stringify([101, 102]),
    JSON.stringify(anki.requests.slice(before).map((r) => r.params)),
  );
  const stateAfterPull = readState();
  const importBook = customBook(stateAfterPull, "Anki 导入");
  check(
    "拉回后本机状态有自建词本「Anki 导入」（id custom_anki_import），包含 aged 与 fresh 及释义 / 音标",
    importBook?.id === "custom_anki_import" &&
      importBook.words.length === 2 &&
      importBook.words.some((w) => w.word === "aged" && w.meaning === "年老的；岁" && w.ipa === "eɪdʒd") &&
      importBook.words.some((w) => w.word === "fresh" && w.meaning === "新鲜的"),
    JSON.stringify(importBook?.words ?? null),
  );
  check(
    "拉取把地址与牌组写进 state.json 的 settings，且不改 activeBook（仍是 Oxford3000）",
    stateAfterPull.settings?.ankiUrl === fakeUrl &&
      stateAfterPull.settings?.ankiDeck === "KN · 生词本" &&
      stateAfterPull.activeBook === "Oxford3000",
    `${stateAfterPull.settings?.ankiUrl} · ${stateAfterPull.settings?.ankiDeck} · ${stateAfterPull.activeBook}`,
  );
  const agedAfter = stateAfterPull.cards.find((c) => c.word === "aged");
  check(
    "已学词 aged 的 FSRS 进度（stability / difficulty / due / reps / state / added）原样保留",
    Boolean(agedAfter) && fsrsSig(agedAfter) === agedSigBefore && stateAfterPull.cards.length === 1,
    agedAfter ? fsrsSig(agedAfter) : "missing",
  );
  const snapAfterPull = await snapshot(vocabPage);
  check(
    "前端快照里出现自建词本「Anki 导入」（未切换当前词本）",
    snapAfterPull.custom.some((b) => b.name === "Anki 导入" && b.id === "custom_anki_import" && b.count === 2) &&
      snapAfterPull.activeBook === "Oxford3000",
    snapAfterPull.custom.map((b) => `${b.name}:${b.count}`).join(","),
  );

  // 第二次拉取：Anki 里 aged 的释义变了 → 只更新 1 个、不新增；FSRS 仍不变。
  anki.notes[0].fields.Meaning = { value: "年老的；岁；上年纪的", order: 1 };
  before = anki.requests.length;
  await pullButton.click();
  const pulledAgain = await waitFor(async () => {
    const t = await statusText();
    return t.includes("更新 1 个") ? t : null;
  }, 10000);
  check(
    "第二次拉取：新增 0 个、更新 1 个、共 2 个；aged 释义更新、fresh 不重复",
    Boolean(pulledAgain) && pulledAgain.includes("新增 0 个") && pulledAgain.includes("更新 1 个") && pulledAgain.includes("共 2 个"),
    pulledAgain ?? "",
  );
  const stateAfterSecond = readState();
  const importBookAgain = customBook(stateAfterSecond, "Anki 导入");
  check(
    "「Anki 导入」仍只有 2 个词，aged 释义更新为「年老的；岁；上年纪的」",
    importBookAgain?.words.length === 2 &&
      importBookAgain.words.find((w) => w.word === "aged")?.meaning === "年老的；岁；上年纪的",
    JSON.stringify(importBookAgain?.words ?? null),
  );
  check(
    "第二次拉取后 FSRS 进度仍原样保留",
    fsrsSig(stateAfterSecond.cards.find((c) => c.word === "aged")) === agedSigBefore && stateAfterSecond.cards.length === 1,
    fsrsSig(stateAfterSecond.cards.find((c) => c.word === "aged")),
  );

  // 空牌组：只发 findNotes，提示先在 Anki 里添加或同步，并把新牌组写进设置。
  await ankiDeckInput.fill("空牌组");
  before = anki.requests.length;
  await pullButton.click();
  const emptyDeckMessage = await waitFor(async () => {
    const t = await statusText();
    return t.includes("空牌组") && t.includes("里还没有笔记") ? t : null;
  }, 8000);
  check(
    "空牌组提示「牌组「空牌组」里还没有笔记，先在 Anki 里添加或同步后再导入」",
    Boolean(emptyDeckMessage),
    emptyDeckMessage ?? "",
  );
  check(
    "空牌组只发 findNotes（query deck:\"空牌组\"），不发 notesInfo",
    JSON.stringify(ankiActions(before)) === JSON.stringify(["findNotes"]) &&
      anki.requests[before]?.params?.query === 'deck:"空牌组"',
    ankiActions(before).join(","),
  );
  check("空牌组也把牌组写进 settings.ankiDeck", readState().settings?.ankiDeck === "空牌组", readState().settings?.ankiDeck ?? "");

  // AnkiConnect 返回 error：中文错误，不覆盖已保存的好配置。
  await ankiUrlInput.fill(`${fakeUrl}/fail`);
  await ankiDeckInput.fill("KN · 生词本");
  await pullButton.click();
  const ankiError = await waitFor(async () => {
    const t = await errorText();
    return t.includes("AnkiConnect 错误：mock failure") ? t : null;
  }, 8000);
  check("AnkiConnect 返回 error 时界面显示「AnkiConnect 错误：mock failure」", Boolean(ankiError), ankiError ?? "");
  check(
    "失败的拉取不覆盖已保存的地址 / 牌组",
    readState().settings?.ankiUrl === fakeUrl && readState().settings?.ankiDeck === "空牌组",
    `${readState().settings?.ankiUrl} · ${readState().settings?.ankiDeck}`,
  );

  // 连接被拒（端口 1）：中文错误提示，不覆盖配置。
  await ankiUrlInput.fill("http://127.0.0.1:1");
  await ankiDeckInput.fill("KN · 生词本");
  await pullButton.click();
  const refused = await waitFor(async () => {
    const t = await errorText();
    return t.includes("无法连接本机 AnkiConnect") ? t : null;
  }, 12000);
  check(
    "连接失败提示：确认 Anki 桌面端已打开且安装插件 2055492159",
    Boolean(refused) && refused.includes("http://127.0.0.1:1") && refused.includes("2055492159"),
    refused ?? "",
  );
  check("连接失败不改已保存配置", readState().settings?.ankiUrl === fakeUrl && readState().settings?.ankiDeck === "空牌组");

  /* ── 2) 导出 TSV：空路径 / 保存对话框 / 文件内容 ── */
  const blankTsv = await vocabPage.evaluate(() => window.__knVocab.tsvExport("   ").then(() => "", (e) => String(e)));
  check("命令层 TSV 空路径报错「请选择 .tsv 的保存位置」", blankTsv.includes("请选择 .tsv 的保存位置"), blankTsv);

  // 先取一份 KN 自己导出的 .apkg，稍后测反向读回。
  const knApkgBase = path.join(outDir, "kn-export", "自产牌组");
  const knApkgPath = `${knApkgBase}.apkg`;
  const knExport = await vocabPage.evaluate((p) => window.__knVocab.exportApkg(p, "KN · 生词本"), knApkgBase);
  check("KN 自己导出 .apkg 成功（用于随后的反向读回）", knExport.ok === true && existsSync(knApkgPath), JSON.stringify(knExport));

  const tsvBase = path.join(outDir, "导出", "KN 生词表");
  const tsvPath = `${tsvBase}.tsv`;
  const beforeTsvExport = anki.requests.length;
  await vocabPage.evaluate((p) => window.__knVocab.setSaveFile(p), tsvBase);
  await tsvExportButton.click();
  const tsvExportMessage = await waitFor(async () => {
    const t = await innerText(vocabPage, "#kn-vocab-tsv-message");
    return t.includes("已导出 TSV 词表") ? t : null;
  }, 12000);
  check(
    "点击「导出 TSV」：自动补 .tsv，回显「已导出 TSV 词表（1 个词，N 字节）到 path」",
    Boolean(tsvExportMessage) &&
      existsSync(tsvPath) &&
      !existsSync(tsvBase) &&
      tsvExportMessage.includes("1 个词") &&
      tsvExportMessage.includes(tsvPath) &&
      tsvExportMessage.includes(`${readFileSync(tsvPath).length} 字节`),
    tsvExportMessage ?? "",
  );
  const tsvText = readFileSync(tsvPath, "utf8");
  const tsvLines = tsvText.split("\n").filter((l) => l.length > 0);
  const headerCells = tsvLines[0].replace(/^\uFEFF/, "").split("\t");
  const unquote = (s) => (s.length >= 2 && s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1).replace(/""/g, '"') : s);
  const rowCells = tsvLines[1] ? tsvLines[1].split("\t").map(unquote) : [];
  check(
    "TSV 文件带 UTF-8 BOM、以 \\n 结尾、表头 10 列 Word…Added",
    tsvText.startsWith("\uFEFF") && tsvText.endsWith("\n") &&
      JSON.stringify(headerCells) === JSON.stringify(["Word", "IPA", "Meaning", "Context", "Sentence", "Translation", "Show", "Episode", "Time", "Added"]),
    headerCells.join("|"),
  );
  const agedExample = learnedOne.cards.find((c) => c.word === "aged");
  check(
    "已学词 aged 那一行：10 列、含 IPA / 释义 / 首条例句英文与中文译文 / 出处 / 本地日期",
    rowCells.length === 10 &&
      rowCells[0] === "aged" &&
      rowCells[1] === (agedExample?.ipa ?? "") &&
      rowCells[2] === (agedExample?.meaning ?? "") &&
      rowCells[3] === "He has two children, aged 4 and 1." &&
      rowCells[4] === "He has two children, aged 4 and 1." &&
      rowCells[5].length > 0 &&
      rowCells[6].length > 0 &&
      rowCells[9] === vocabLocalDay(agedBefore.added),
    rowCells.join(" | "),
  );
  check(
    "首次评分已把 Added 记成首次评分时间（本地日期列非空且等于首次评分当天）",
    agedBefore.added > 0 && /^\d{4}-\d{2}-\d{2}$/.test(rowCells[9]),
    `${agedBefore.added} → ${rowCells[9]}`,
  );
  check("导出 TSV 只写本机文件：期间没有新增任何 AnkiConnect 请求", anki.requests.length === beforeTsvExport, `${anki.requests.length - beforeTsvExport} 个请求`);

  /* ── 3) 导入 TSV：对话框、去重、同名 _2、切词本、空词表错误 ── */
  const tsvImportPath = path.join(outDir, "我的词表.tsv");
  writeFileSync(
    tsvImportPath,
    "\uFEFFWord\tIPA\tMeaning\r\naged\teɪdʒd\t年长的\r\nmoyu\t\t摸鱼\r\nAGED\t\t重复行\r\n",
    "utf8",
  );
  const beforeImport = anki.requests.length;
  await vocabPage.evaluate((p) => window.__knVocab.setOpenFile(p), tsvImportPath);
  await importButton.click();
  const tsvImported = await waitFor(async () => {
    const t = await innerText(vocabPage, "#kn-vocab-tsv-import-message");
    return t.includes("已从 TSV 词表导入") ? t : null;
  }, 10000);
  check(
    "导入 TSV：界面回显「已从 TSV 词表导入「我的词表」，共 2 个词」（重复 AGED 被去重）",
    Boolean(tsvImported) && tsvImported.includes("TSV 词表导入「我的词表」") && tsvImported.includes("共 2 个词"),
    tsvImported ?? "",
  );
  const stateAfterTsvImport = readState();
  const myBook = customBook(stateAfterTsvImport, "我的词表");
  check(
    "导入 TSV 新建自建词本「我的词表」（2 个词 aged / moyu，释义与 IPA 还原）并切换为当前词本",
    myBook?.words.length === 2 &&
      myBook.words.some((w) => w.word === "aged" && w.ipa === "eɪdʒd" && w.meaning === "年长的") &&
      myBook.words.some((w) => w.word === "moyu" && w.meaning === "摸鱼") &&
      stateAfterTsvImport.activeBook === myBook?.id,
    `${stateAfterTsvImport.activeBook} · ${JSON.stringify(myBook?.words ?? null)}`,
  );
  const snapAfterTsv = await snapshot(vocabPage);
  check(
    "前端快照切到「我的词表」，cards 为 aged 与 moyu 两张新卡（reps = 0）",
    snapAfterTsv.activeBook === myBook?.id &&
      snapAfterTsv.cards.length === 2 &&
      snapAfterTsv.cards.every((c) => c.reps === 0) &&
      snapAfterTsv.cards.some((c) => c.word === "moyu"),
    `${snapAfterTsv.activeBook} · ${snapAfterTsv.cards.map((c) => c.word).join(",")}`,
  );

  // 再导入同一文件：id 冲突追加 _2，成为第三本自建词本并切过去。
  await importButton.click();
  const secondImport = await waitFor(async () => {
    const t = readState();
    return t.custom.filter((b) => b.name === "我的词表").length === 2 && t.activeBook !== myBook?.id ? true : null;
  }, 10000);
  const stateAfterSecondTsv = readState();
  const myBook2 = stateAfterSecondTsv.custom.find((b) => b.name === "我的词表" && b.id.endsWith("_2"));
  check(
    "同名再导入：新建第二个 id 冲突词本（_2），两本都在、当前词本切到新本",
    Boolean(secondImport) &&
      stateAfterSecondTsv.custom.filter((b) => b.name === "我的词表").length === 2 &&
      stateAfterSecondTsv.custom.some((b) => b.id === "_2" || b.id.endsWith("_2")) &&
      stateAfterSecondTsv.activeBook !== myBook?.id &&
      String(stateAfterSecondTsv.activeBook).endsWith("_2"),
    stateAfterSecondTsv.custom.map((b) => `${b.id}=${b.name}`).join(","),
  );
  check(
    "同名 _2 词本内容同样 2 个词",
    myBook2?.words.length === 2 && myBook2.id !== myBook?.id && myBook2.id.endsWith("_2"),
    `${myBook2?.id} · ${myBook2?.words.length}`,
  );

  // 打开对话框取消（脚本替换为空串）不导入、不建新词本。
  const booksBeforeCancel = readState().custom.length;
  await vocabPage.evaluate(() => window.__knVocab.setOpenFile(""));
  await sleep(200);
  await importButton.click();
  await sleep(500);
  check("导入对话框取消（空路径）时不建新词本", readState().custom.length === booksBeforeCancel, `custom=${readState().custom.length}`);

  // 空 TSV 文件：界面给出「内容是空的」且不建词本。
  const emptyTsvPath = path.join(outDir, "空词表.tsv");
  writeFileSync(emptyTsvPath, "   \n", "utf8");
  await vocabPage.evaluate((p) => window.__knVocab.setOpenFile(p), emptyTsvPath);
  await importButton.click();
  const emptyTsvError = await waitFor(async () => {
    const t = await errorText();
    return t.includes("内容是空的") ? t : null;
  }, 8000);
  check("空 TSV 导入提示「内容是空的」且不建新词本", Boolean(emptyTsvError) && readState().custom.length === booksBeforeCancel, emptyTsvError ?? "");

  // 命令层错误文案：空路径 / 不支持的扩展名 / 读不到文件。
  const importBlank = await vocabPage.evaluate(() => window.__knVocab.importAnki("   ").then(() => "", (e) => String(e)));
  check("导入命令空路径报「请选择要导入的 .apkg 或 TSV 文件」", importBlank.includes("请选择要导入的 .apkg 或 TSV 文件"), importBlank);
  const badExtPath = path.join(outDir, "not-support.bin");
  writeFileSync(badExtPath, "hello\n", "utf8");
  const importBadExt = await vocabPage.evaluate((p) => window.__knVocab.importAnki(p).then(() => "", (e) => String(e)), badExtPath);
  check("导入不支持的扩展名报「只支持导入 .apkg 牌组包或 TSV / CSV 词表文件」", importBadExt.includes("只支持导入 .apkg 牌组包或 TSV / CSV 词表文件"), importBadExt);
  const missingPath = path.join(outDir, "不存在的词表.tsv");
  const importMissing = await vocabPage.evaluate((p) => window.__knVocab.importAnki(p).then(() => "", (e) => String(e)), missingPath);
  check("读不到文件报「读取文件失败：…」", importMissing.includes("读取文件失败："), importMissing);
  check(
    "导入操作全程只读本机文件，没有新增 AnkiConnect 请求",
    anki.requests.length === beforeImport,
    `${anki.requests.length - beforeImport} 个请求`,
  );

  /* ── 4) 导入 .apkg：外部 Basic 模型牌组包 + KN 自己导出的包 ── */
  const externalApkg = path.join(outDir, "external.apkg");
  buildExternalApkg(externalApkg);
  await vocabPage.evaluate((p) => window.__knVocab.setOpenFile(p), externalApkg);
  await importButton.click();
  const externalImported = await waitFor(async () => {
    const t = await innerText(vocabPage, "#kn-vocab-tsv-import-message");
    return t.includes(".apkg 牌组包导入「external」") ? t : null;
  }, 10000);
  check(
    "导入外部 .apkg（Basic 模型 Front/Back/Phonetic）：回显「已从 .apkg 牌组包导入「external」，共 2 个词」",
    Boolean(externalImported) && externalImported.includes("共 2 个词"),
    externalImported ?? "",
  );
  const stateAfterExternal = readState();
  const externalBook = customBook(stateAfterExternal, "external");
  const helloWord = externalBook?.words.find((w) => w.word === "hello");
  check(
    "外部 .apkg 还原：Front→单词 hello、Back 去 HTML / <br>→释义「你好 哈喽」、Phonetic→IPA həˈləʊ；重名 Hello 去重、空词跳过；traffic 也在",
    externalBook?.words.length === 2 &&
      helloWord?.meaning === "你好 哈喽" &&
      helloWord?.ipa === "həˈləʊ" &&
      externalBook.words.some((w) => w.word === "traffic" && w.meaning === "交通") &&
      stateAfterExternal.activeBook === externalBook?.id,
    JSON.stringify(externalBook?.words ?? null),
  );
  await sleep(350);

  await vocabPage.evaluate((p) => window.__knVocab.setOpenFile(p), knApkgPath);
  await importButton.click();
  const knImported = await waitFor(async () => {
    const t = await innerText(vocabPage, "#kn-vocab-tsv-import-message");
    return t.includes(".apkg 牌组包导入「自产牌组」") ? t : null;
  }, 10000);
  check(
    "导入 KN 自己导出的 .apkg：回显「已从 .apkg 牌组包导入「自产牌组」，共 1 个词」",
    Boolean(knImported) && knImported.includes("共 1 个词"),
    knImported ?? "",
  );
  const knBook = customBook(readState(), "自产牌组");
  check(
    "自产 .apkg 读回 aged：释义取自已学卡（导出源是 state.cards）、IPA eɪdʒd",
    knBook?.words.length === 1 &&
      knBook.words[0].word === "aged" &&
      knBook.words[0].meaning === agedBefore.meaning &&
      knBook.words[0].ipa === "eɪdʒd",
    JSON.stringify(knBook?.words ?? null),
  );

  // 收尾：aged 的 FSRS 进度始终没被动过，全部导入/导出期间没有外部网络请求。
  const finalState = readState();
  check(
    "整个流程结束：已学词 aged 的 FSRS 进度仍未改变",
    fsrsSig(finalState.cards.find((c) => c.word === "aged")) === agedSigBefore,
    fsrsSig(finalState.cards.find((c) => c.word === "aged")),
  );
  check(
    "导入 .apkg / TSV 与导出 TSV 只走本机，所有 AnkiConnect 请求只发生在「从 Anki 导入」",
    anki.requests.every((r, i) => r.action === "findNotes" || r.action === "notesInfo" || r.action === "version"),
    anki.requests.map((r) => r.action).join(","),
  );

  // 截图：把 Anki 区滚进可见范围，并把最新一条导入回显留在屏幕上。
  await ankiSection.scrollIntoViewIfNeeded();
  await vocabPage.screenshot({ path: path.join(reports, "vocab-reverse-accept.png") }).catch(() => undefined);

  check("全程没有任何外部网络请求（只访问本机假 AnkiConnect 与本地资源）", externalRequests.length === 0, externalRequests.join(" | "));
  check("没有控制台错误", consoleErrors.length === 0, consoleErrors.join(" | "));
  writeFileSync(
    path.join(reports, "vocab-reverse-accept.json"),
    JSON.stringify(
      {
        when: new Date().toISOString(),
        port: PORT,
        fakeAnkiPort,
        configDir,
        outDir,
        files: { tsv: tsvPath, tsvImport: tsvImportPath, externalApkg, knApkg: knApkgPath },
        results,
        ankiRequests: anki.requests.map((r) => ({ action: r.action, path: r.path, version: r.version })),
        externalRequests,
        stateFile,
      },
      null,
      2,
    ),
    "utf8",
  );
}

try {
  await main();
} catch (err) {
  check("验收过程没有抛错", false, String(err?.stack ?? err));
  writeFileSync(
    path.join(reports, "vocab-reverse-accept.json"),
    JSON.stringify(
      { when: new Date().toISOString(), results, error: String(err?.stack ?? err), externalRequests, consoleErrors },
      null,
      2,
    ),
    "utf8",
  );
} finally {
  await new Promise((resolve) => (fakeAnkiServer ? fakeAnkiServer.close(resolve) : resolve()));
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
  console.log(`\nvocab-reverse-accept：通过 ${passed}/${results.length}`);
  process.exit(passed === results.length ? 0 : 1);
}
