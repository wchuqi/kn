/**
 * 生词导出 Anki 牌组包（.apkg，PLAN §125）真窗口验收：
 * 主窗口打开摸鱼背单词小窗 → 空词库导出报错且不落盘 → 学两张卡 → 打开词本管理 →
 *  - 「同步生词到 Anki」区有「导出 .apkg 牌组包」按钮与离线提示，全程零网络请求（不需要假服务）；
 *  - 保存对话框取消 / 空路径：界面给出中文错误且不写文件；
 *  - 设定保存路径（故意不带扩展名）点导出：自动补 .apkg、界面回显牌组 / 条数 / 字节数 / 路径；
 *  - 在 Node 侧独立解 ZIP（校验 CRC32 与 DEFLATE），用 node:sqlite 打开 collection.anki2：
 *    schema 11、固定模型 / 牌组 id、三个字段与模板 / CSS、notes 的 guid / flds / sfld / csum（SHA-1 前 4 字节）、
 *    cards 的 did / ord / type / queue / due、media 为 "{}"、integrity_check 为 ok；
 *  - 改牌组名后导出到 .APKG 大写后缀：包内牌组名随之改变、两词仍然都在；
 *  - 导出不改本机 vocab/state.json 的学习状态、不产生任何外部网络请求、无控制台错误。
 *
 * 用法：
 *   node scripts/vocab-apkg-accept.mjs
 *   KN_EXE=1 node scripts/vocab-apkg-accept.mjs   # 连已经启动的调试版，自己不再拉进程
 *
 * 报告写到 samples/reports/vocab-apkg-accept.json，截图 samples/reports/vocab-apkg-accept.png。
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXE = path.join(root, "src-tauri", "target", "debug", "kn.exe");
const reports = path.join(root, "samples", "reports");
const useExe = process.env.KN_EXE === "1";
const PORT = Number(process.env.KN_CDP_PORT ?? 9240);
const configDir = process.env.KN_CONFIG_DIR ?? path.join(os.tmpdir(), "kn-accept", "vocab-apkg");
const stateFile = path.join(configDir, "vocab", "state.json");
const outDir = path.join(os.tmpdir(), "kn-accept", `vocab-apkg-out-${process.pid}`);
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
const consoleErrors = [];
const externalRequests = [];
const allRequests = [];

const MODEL_ID = 1_731_900_000_101;
const DECK_ID = 1_731_900_000_202;
const DEFAULT_DECK = "KN · 生词本";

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
      WEBVIEW2_USER_DATA_FOLDER: path.join(os.tmpdir(), `kn-vocab-apkg-webview-${process.pid}`),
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
    allRequests.push(url);
    if (url.startsWith("http") && !isLocalUrl(url)) externalRequests.push(url);
  });
}
function watch(b) {
  for (const context of b.contexts()) {
    context.on("page", (p) => attach(p));
    for (const p of context.pages()) attach(p);
  }
}

const innerText = (page, selector) => page.locator(selector).first().innerText().catch(() => "");
const readState = () => JSON.parse(readFileSync(stateFile, "utf8"));
const snapshot = (page) => page.evaluate(() => window.__kn.vocab.state());

/* ── 独立解 ZIP（不依赖 Rust 侧实现） ── */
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

function readZip(buf) {
  const entries = new Map();
  const meta = [];
  let pos = 0;
  while (pos + 30 <= buf.length && buf.readUInt32LE(pos) === 0x04034b50) {
    const flags = buf.readUInt16LE(pos + 6);
    const method = buf.readUInt16LE(pos + 8);
    const crc = buf.readUInt32LE(pos + 14);
    const csize = buf.readUInt32LE(pos + 18);
    const usize = buf.readUInt32LE(pos + 22);
    const nlen = buf.readUInt16LE(pos + 26);
    const elen = buf.readUInt16LE(pos + 28);
    const name = buf.subarray(pos + 30, pos + 30 + nlen).toString("utf8");
    const dataStart = pos + 30 + nlen + elen;
    const comp = buf.subarray(dataStart, dataStart + csize);
    const raw = method === 8 ? inflateRawSync(comp) : Buffer.from(comp);
    meta.push({ name, method, flags, crc, usize, computedCrc: crc32(raw), sizeOk: raw.length === usize });
    entries.set(name, raw);
    pos = dataStart + csize;
  }
  const eocdOk =
    buf.length >= 22 &&
    buf.readUInt32LE(buf.length - 22) === 0x06054b50 &&
    buf.readUInt16LE(buf.length - 12) === meta.length;
  return { entries, meta, eocdOk };
}

function sha1Checksum(first) {
  return createHash("sha1").update(first, "utf8").digest().readUInt32BE(0);
}

function inspectApkg(file) {
  const buf = readFileSync(file);
  const { entries, meta, eocdOk } = readZip(buf);
  const dbPath = path.join(outDir, `inspect-${Date.now()}-${Math.random().toString(16).slice(2)}.anki2`);
  writeFileSync(dbPath, entries.get("collection.anki2"));
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const col = db.prepare("SELECT ver, models, decks, dconf, conf FROM col").get();
  const models = JSON.parse(col.models);
  const decks = JSON.parse(col.decks);
  const notes = db
    .prepare("SELECT id, guid, mid, mod, usn, tags, flds, sfld, csum, flags, data FROM notes ORDER BY sfld")
    .all();
  const cards = db.prepare("SELECT id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, reps, lapses FROM cards ORDER BY due").all();
  const integrity = db.prepare("PRAGMA integrity_check").get();
  const media = entries.get("media")?.toString("utf8");
  const noteCount = db.prepare("SELECT COUNT(*) AS n FROM notes").get().n;
  const cardCount = db.prepare("SELECT COUNT(*) AS n FROM cards").get().n;
  db.close();
  return { buf, entries, meta, eocdOk, col, models, decks, notes, cards, media, integrity, noteCount, cardCount, dbPath };
}

async function main() {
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

  // 空词库：直接导出应给出中文错误且不产生文件（在学第一张卡之前）。
  const emptyTarget = path.join(outDir, "empty", "should-not-exist");
  const emptyError = await vocabPage.evaluate(
    (target) => window.__knVocab.exportApkg(target).then(() => "", (e) => String(e)),
    emptyTarget,
  );
  check(
    "空词库导出报错「词库里还没有生词卡片，先学几个词再导出」且不落盘",
    emptyError.includes("词库里还没有生词卡片") && !existsSync(`${emptyTarget}.apkg`) && !existsSync(emptyTarget),
    emptyError,
  );

  const firstWord = (await innerText(vocabPage, ".kn-vocab-word")).trim();
  check("首张单词卡是 aged", firstWord === "aged", firstWord);
  await vocabPage.click(".kn-vocab-meaning");
  await vocabPage.click(".kn-vocab-grade.grade-3");
  const learnedOne = await waitFor(async () => {
    const s = await snapshot(vocabPage);
    return s.cards.some((c) => c.word === "aged" && c.reps > 0) ? s : null;
  });
  check("学习第一张卡（aged）写进本地状态", Boolean(learnedOne) && learnedOne.newToday === 1);
  await waitFor(async () => {
    const w = (await innerText(vocabPage, ".kn-vocab-word")).trim();
    return w && w !== firstWord ? w : null;
  }, 8000);
  const secondWord = (await innerText(vocabPage, ".kn-vocab-word")).trim();
  check("出现第二张新卡", secondWord.length > 0 && secondWord !== firstWord, secondWord);
  await vocabPage.click(".kn-vocab-meaning");
  await waitFor(
    () => vocabPage.locator(".kn-vocab-meaning-full").first().innerText().then((t) => t.trim().length > 0).catch(() => false),
    5000,
  );
  await vocabPage.click(".kn-vocab-grade.grade-3");
  const learnedTwo = await waitFor(async () => {
    const s = await snapshot(vocabPage);
    return s.cards.some((c) => c.word === secondWord && c.reps > 0) ? s : null;
  });
  check("学习第二张卡写进本地状态（newToday = 2）", Boolean(learnedTwo) && learnedTwo.newToday === 2);

  // 打开词本管理：Anki 区可见，按钮与提示都在；此刻网络请求只有本地资源。
  await vocabPage.click(".kn-vocab-head-actions .kn-vocab-icon:first-child");
  await vocabPage.waitForSelector(".kn-vocab-manager", { timeout: 5000 });
  const ankiSection = vocabPage.locator(".kn-vocab-section", { hasText: "同步生词到 Anki" });
  check("管理面板有「同步生词到 Anki」区", (await ankiSection.count()) === 1);
  const exportButton = ankiSection.locator("button", { hasText: "导出 .apkg 牌组包" });
  check("Anki 区有「导出 .apkg 牌组包」按钮", (await exportButton.count()) === 1);
  const sectionText = await ankiSection.innerText();
  check(
    "提示说明导出 .apkg 不需要 Anki 桌面端在运行、也不访问网络",
    sectionText.includes("不需要 Anki 桌面端正在运行") && sectionText.includes("也不访问网络") && sectionText.includes("导入"),
  );
  check("管理面板打开后没有外部网络请求", externalRequests.length === 0, externalRequests.join(" | "));

  // 保存路径为空：界面显示中文错误且不写文件。
  await vocabPage.evaluate(() => window.__knVocab.setSaveFile("   "));
  await exportButton.click();
  const blankPathError = await waitFor(async () => {
    const t = await innerText(vocabPage, ".kn-vocab-error");
    return t.includes("请选择 .apkg 的保存位置") ? t : null;
  }, 8000);
  check("保存位置为空时界面提示「请选择 .apkg 的保存位置」", Boolean(blankPathError), blankPathError ?? "");
  check("空路径不会写任何 .apkg 文件", !existsSync(path.join(outDir, " .apkg")));

  // 1) 默认牌组导出到不带扩展名的路径：自动补 .apkg。
  const basePath = path.join(outDir, "导出", "KN 生词本");
  const expectedFile = `${basePath}.apkg`;
  await vocabPage.evaluate((p) => window.__knVocab.setSaveFile(p), basePath);
  const requestsBeforeExport = allRequests.length;
  await exportButton.click();
  const exportMessage = await waitFor(async () => {
    const t = await innerText(vocabPage, "#kn-vocab-anki-export-message");
    return t.includes("已导出 Anki 牌组包") ? t : null;
  }, 12000);
  check("点击导出后界面回显「已导出 Anki 牌组包」", Boolean(exportMessage), exportMessage ?? "");
  check(
    "导出到不带扩展名的路径时自动补 .apkg，界面回显牌组 / 条数 / 路径",
    existsSync(expectedFile) &&
      !existsSync(basePath) &&
      exportMessage.includes("牌组「KN · 生词本」") &&
      exportMessage.includes("2 条笔记") &&
      exportMessage.includes(expectedFile) &&
      exportMessage.includes(`${readFileSync(expectedFile).length} 字节`),
    exportMessage || path.basename(expectedFile),
  );

  const zip = readZip(readFileSync(expectedFile));
  const zipNames = zip.meta.map((m) => m.name);
  check("包是合法 ZIP：只有 collection.anki2 与 media 两个条目、EOCD 有效", zip.eocdOk && JSON.stringify(zipNames) === JSON.stringify(["collection.anki2", "media"]), zipNames.join(","));
  check(
    "ZIP 条目用 DEFLATE(8)、UTF-8 标志，CRC32 与解压后长度都对得上",
    zip.meta.every((m) => m.method === 8 && (m.flags & 0x0800) !== 0 && m.sizeOk && m.crc === m.computedCrc),
    zip.meta.map((m) => `${m.name}:${m.method}/${m.crc === m.computedCrc ? "crc-ok" : "crc-bad"}`).join(" "),
  );
  check("media 条目是 Anki 约定的空映射 {}", zip.entries.get("media")?.toString("utf8") === "{}");

  const pkg = inspectApkg(expectedFile);
  check("collection.anki2 的 PRAGMA integrity_check 为 ok", pkg.integrity?.integrity_check === "ok", JSON.stringify(pkg.integrity));
  check("col.ver = 11（schema 11）", pkg.col.ver === 11, String(pkg.col.ver));
  const model = pkg.models[String(MODEL_ID)];
  check(
    "模型 id 固定 1731900000101、名称 KN Vocabulary、字段 Word / Meaning / Context",
    model?.id === MODEL_ID &&
      model?.name === "KN Vocabulary" &&
      JSON.stringify(model?.flds?.map((f) => f.name)) === JSON.stringify(["Word", "Meaning", "Context"]),
    model ? `${model.name}:${model.flds?.map((f) => f.name).join("/")}` : "missing",
  );
  check(
    "模型有一张「看词想义」模板 Recognize，正面 {{Word}}、背面含 {{Meaning}} 与 {{Context}}、CSS 非空",
    model?.tmpls?.length === 1 &&
      model.tmpls[0].name === "Recognize" &&
      model.tmpls[0].qfmt.includes("{{Word}}") &&
      model.tmpls[0].afmt.includes("{{Meaning}}") &&
      model.tmpls[0].afmt.includes("{{Context}}") &&
      typeof model.css === "string" &&
      model.css.length > 0,
  );
  const deckEntry = pkg.decks[String(DECK_ID)];
  check(
    "牌组 id 固定 1731900000202、名称 KN · 生词本，同时保留 Default(1)",
    deckEntry?.id === DECK_ID && deckEntry?.name === DEFAULT_DECK && Boolean(pkg.decks["1"]),
    deckEntry ? `${deckEntry.id}:${deckEntry.name}` : "missing",
  );
  check("notes / cards 各 2 行（与两张已学生词一致）", pkg.noteCount === 2 && pkg.cardCount === 2, `notes=${pkg.noteCount}, cards=${pkg.cardCount}`);
  const agedNote = pkg.notes.find((n) => n.sfld === "aged");
  const agedCard = learnedTwo.cards.find((c) => c.word === "aged");
  const agedFields = agedNote ? String(agedNote.flds).split("\u001f") : [];
  check(
    "aged 笔记：guid kn-vocab:aged、mid、标签 kn-vocab、三个字段以 \\u001f 分隔",
    agedNote?.guid === "kn-vocab:aged" &&
      agedNote?.mid === MODEL_ID &&
      String(agedNote?.tags).trim() === "kn-vocab" &&
      agedFields.length === 3 &&
      agedFields[0] === "aged",
    agedNote ? `${agedNote.guid} | ${String(agedNote.flds).replaceAll("\u001f", "␟")}` : "missing",
  );
  check(
    "aged 的 Meaning 带释义与 /IPA/，Context 取首条真人例句",
    Boolean(agedFields[1]) &&
      agedFields[1].includes(agedCard.meaning.trim()) &&
      (agedCard.ipa ? agedFields[1].includes(`/${agedCard.ipa}/`) : true) &&
      agedFields[2] === "He has two children, aged 4 and 1.",
    `${agedFields[1]?.replaceAll("\n", " ")} | ${agedFields[2]}`,
  );
  check("aged 的 csum = SHA-1(\"aged\") 前 4 字节大端", agedNote?.csum === sha1Checksum("aged"), String(agedNote?.csum));
  const anywayCard = pkg.cards.find((c) => c.nid === agedNote?.id) ?? null;
  const cardRowsOk = pkg.cards.every((c, i) => c.did === DECK_ID && c.ord === 0 && c.type === 0 && c.queue === 0 && c.due === i + 1 && c.ivl === 0 && c.reps === 0);
  check(
    "cards 每张都挂在固定牌组上：did=1731900000202、ord/type/queue=0、due 从 1 递增、未学习 ivl/reps=0",
    Boolean(anywayCard) && cardRowsOk,
    pkg.cards.map((c) => `nid=${c.nid},due=${c.due}`).join(" "),
  );
  check(
    "笔记与卡片通过 nid 一一关联，sfld 与 guid 覆盖两个已学词",
    JSON.stringify(pkg.notes.map((n) => n.sfld).sort()) === JSON.stringify(["aged", secondWord].sort()) &&
      pkg.cards.every((c) => pkg.notes.some((n) => n.id === c.nid)),
    pkg.notes.map((n) => n.sfld).join(","),
  );
  const stateAfterFirst = readState();
  const cardSig = (c) => `${c.word}|${c.reps}|${c.state}|${c.due}`;
  // 快照里的 cards 是整个词本的词（未学过的 reps=0），状态文件只存学过的卡；
  // 比较「已经学过的卡」（reps > 0）以及 newToday。
  const snapLearnedSig = learnedTwo.cards.filter((c) => c.reps > 0).map(cardSig).sort().join(",");
  const fileLearnedSig = stateAfterFirst.cards.filter((c) => c.reps > 0).map(cardSig).sort().join(",");
  check(
    "首次导出没有改动词库状态（已学卡片词 / reps / state / due 与 newToday 不变）",
    snapLearnedSig === fileLearnedSig &&
      learnedTwo.cards.filter((c) => c.reps > 0).length === 2 &&
      stateAfterFirst.newToday === learnedTwo.newToday,
    `file=${fileLearnedSig}`,
  );
  const requestsDuringExport = allRequests.slice(requestsBeforeExport).filter((u) => /:\d+\/(?!json)/.test(u) && !u.includes("1420") && !u.includes(String(PORT)));
  check("导出过程只有本机 IPC 调用，没有访问任何 Anki 端口或外部地址", requestsDuringExport.length === 0, requestsDuringExport.join(" | "));

  // 2) 改牌组名 + 大写 .APKG 后缀：包内牌组名跟着变，扩展名保持用户所写。
  const deckInput = vocabPage.locator("#kn-vocab-anki-deck");
  await deckInput.fill("我的生词牌组");
  const customFile = path.join(outDir, "custom.APKG");
  await vocabPage.evaluate((p) => window.__knVocab.setSaveFile(p), customFile);
  await exportButton.click();
  const customMessage = await waitFor(async () => {
    const t = await innerText(vocabPage, "#kn-vocab-anki-export-message");
    return t.includes("牌组「我的生词牌组」") ? t : null;
  }, 12000);
  check(
    "改牌组名后导出：界面回显新牌组名，路径保持 custom.APKG",
    Boolean(customMessage) && existsSync(customFile) && customMessage.includes("牌组「我的生词牌组」") && customMessage.includes(customFile),
    customMessage ?? "",
  );
  const customPkg = inspectApkg(customFile);
  check(
    "新包内牌组 1731900000202 名称为「我的生词牌组」，两张笔记与卡片都在",
    customPkg.decks[String(DECK_ID)]?.name === "我的生词牌组" && customPkg.noteCount === 2 && customPkg.cardCount === 2 && customPkg.col.ver === 11,
    `${customPkg.decks[String(DECK_ID)]?.name} · notes=${customPkg.noteCount}`,
  );
  check("第二次导出同样不访问外部地址、不改词库学习状态", externalRequests.length === 0 && readState().newToday === 2);

  // 3) 直接调命令传空路径：错误文案；直接调导出传牌组覆盖：同样生效。
  const blankDirect = await vocabPage.evaluate(() => window.__knVocab.exportApkg("   ").then(() => "", (e) => String(e)));
  check("命令层空路径报错「请选择 .apkg 的保存位置」", blankDirect.includes("请选择 .apkg 的保存位置"), blankDirect);
  const directFile = path.join(outDir, "direct");
  const direct = await vocabPage.evaluate((p) => window.__knVocab.exportApkg(p, "直接指定牌组"), directFile);
  const directPkg = direct.ok && existsSync(`${directFile}.apkg`) ? inspectApkg(`${directFile}.apkg`) : null;
  check(
    "直接调 exportApkg(path, deck) 也补 .apkg 并按指定牌组命名，返回 ok/path/deck/notes/bytes",
    direct.ok === true && direct.path === `${directFile}.apkg` && direct.deck === "直接指定牌组" && direct.notes === 2 && direct.bytes > 0 && directPkg?.decks[String(DECK_ID)]?.name === "直接指定牌组",
    JSON.stringify(direct),
  );

  // 截图：把 Anki 区滚进可见范围。
  await ankiSection.scrollIntoViewIfNeeded();
  await vocabPage.screenshot({ path: path.join(reports, "vocab-apkg-accept.png") }).catch(() => undefined);

  check("全程没有任何外部网络请求", externalRequests.length === 0, externalRequests.join(" | "));
  check("没有控制台错误", consoleErrors.length === 0, consoleErrors.join(" | "));
  writeFileSync(
    path.join(reports, "vocab-apkg-accept.json"),
    JSON.stringify(
      {
        when: new Date().toISOString(),
        port: PORT,
        configDir,
        outDir,
        files: { default: expectedFile, custom: customFile, direct: `${directFile}.apkg` },
        results,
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
    path.join(reports, "vocab-apkg-accept.json"),
    JSON.stringify(
      { when: new Date().toISOString(), results, error: String(err?.stack ?? err), externalRequests, consoleErrors },
      null,
      2,
    ),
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
  const passed = results.filter((r) => r.ok).length;
  console.log(`\nvocab-apkg-accept：通过 ${passed}/${results.length}`);
  process.exit(passed === results.length ? 0 : 1);
}
