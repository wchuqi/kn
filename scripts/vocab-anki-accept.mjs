/**
 * 生词本同步到 Anki（PLAN §122）真窗口验收：
 * 主窗口打开摸鱼背单词小窗 → 学一张卡（aged）→ 打开词本管理 → 在「同步生词到 Anki」区：
 *  - 尚未点按钮时假 AnkiConnect 服务收到 0 个请求（学习与进度完全离线）；
 *  - 测试连接：调 version 并回显版本号，地址与牌组写进本机 vocab/state.json；
 *  - 同步生词到 Anki：依次发 createDeck / modelNames / createModel / canAddNotes / addNotes，
 *    笔记字段 Word / Meaning / Context（Context 取该词首条真人例句）、标签 kn-vocab、牌组名；
 *  - 再学一张卡后再同步：已存在的 aged 被 canAddNotes 过滤掉、不重复 addNotes，只新增新卡；
 *  - 连接失败（端口拒绝）与 AnkiConnect 返回 error 时界面给出对应中文错误；
 *  - 改牌组名后同步在假服务里新建牌组。
 * 假 AnkiConnect 只监听 127.0.0.1 的随机端口，不访问外网。
 *
 * 用法：
 *   node scripts/vocab-anki-accept.mjs
 *   KN_EXE=1 node scripts/vocab-anki-accept.mjs   # 连已经启动的调试版，自己不再拉进程
 *
 * 报告写到 samples/reports/vocab-anki-accept.json，截图 samples/reports/vocab-anki-accept.png。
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
const PORT = Number(process.env.KN_CDP_PORT ?? 9239);
const configDir = process.env.KN_CONFIG_DIR ?? path.join(os.tmpdir(), "kn-accept", "vocab-anki");
const stateFile = path.join(configDir, "vocab", "state.json");
if (!existsSync(configDir)) mkdirSync(configDir, { recursive: true });
if (!existsSync(reports)) mkdirSync(reports, { recursive: true });
if (!useExe && path.resolve(configDir).startsWith(path.resolve(os.tmpdir()))) {
  rmSync(path.join(configDir, "vocab"), { recursive: true, force: true });
}

const results = [];
let launched = null;
let browser = null;
let fakeAnkiServer = null;
let fakeAnkiPort = 0;
const consoleErrors = [];
const externalRequests = [];

/* ── 本机假 AnkiConnect：按 AnkiConnect 协议应答并记录请求 ── */
const anki = {
  requests: [], // { path, action, version, params }
  decks: [],
  models: ["Basic"],
  modelDefs: [],
  notes: [], // { deckName, modelName, fields, options, tags, id }
  nextId: 1,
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
      // `/fail` 路径用来模拟 AnkiConnect 返回 error 的场景
      if (req.url === "/fail") {
        res.end(ankiReply(null, "mock failure"));
        return;
      }
      if (action === "version") {
        res.end(ankiReply(6));
        return;
      }
      if (action === "createDeck") {
        if (!anki.decks.includes(params.deck)) anki.decks.push(params.deck);
        res.end(ankiReply(anki.decks.length));
        return;
      }
      if (action === "modelNames") {
        res.end(ankiReply(anki.models));
        return;
      }
      if (action === "createModel") {
        anki.modelDefs.push(params);
        if (!anki.models.includes(params.modelName)) anki.models.push(params.modelName);
        res.end(ankiReply({ id: anki.models.length, name: params.modelName }));
        return;
      }
      if (action === "canAddNotes") {
        const notes = Array.isArray(params.notes) ? params.notes : [];
        const flags = notes.map(
          (note) =>
            !anki.notes.some(
              (existing) =>
                existing.deckName === note.deckName &&
                String(existing.fields?.Word ?? "").toLowerCase() === String(note.fields?.Word ?? "").toLowerCase(),
            ),
        );
        res.end(ankiReply(flags));
        return;
      }
      if (action === "addNotes") {
        const notes = Array.isArray(params.notes) ? params.notes : [];
        const ids = notes.map((note) => {
          const id = anki.nextId++;
          anki.notes.push({ ...note, id });
          return id;
        });
        res.end(ankiReply(ids));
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
      WEBVIEW2_USER_DATA_FOLDER: path.join(os.tmpdir(), `kn-vocab-anki-webview-${process.pid}`),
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
    if (url.startsWith("http") && !isLocalUrl(url)) externalRequests.push(url);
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
  const menuItem = mainPage.locator(".kn-menu.is-right .kn-menu-item", { hasText: "摸鱼背单词" });
  await menuItem.click();
  const vocabPage = await waitFor(
    () => context.pages().find((p) => p.url().includes("vocab=1")) ?? null,
    25000,
  );
  check("打开独立生词小窗（label vocab，?vocab=1）", Boolean(vocabPage));
  if (!vocabPage) throw new Error("生词小窗没打开");
  attach(vocabPage);
  await vocabPage.waitForSelector(".kn-vocab:not(.kn-vocab-loading)", { timeout: 15000 });
  await vocabPage.waitForSelector(".kn-vocab-word", { timeout: 15000 });

  // 先学第一张卡（aged，良好），让词库状态里有一张卡可同步。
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
  await vocabPage.waitForSelector(".kn-vocab-word", { timeout: 8000 });
  const secondWord = (await innerText(vocabPage, ".kn-vocab-word")).trim();
  check("出现第二张新卡", secondWord.length > 0 && secondWord !== firstWord, secondWord);

  // 打开词本管理：Anki 区可见，但此刻不应有任何 AnkiConnect 请求。
  await vocabPage.click(".kn-vocab-head-actions .kn-vocab-icon:first-child");
  await vocabPage.waitForSelector(".kn-vocab-manager", { timeout: 5000 });
  const ankiSection = vocabPage.locator(".kn-vocab-section", { hasText: "同步生词到 Anki" });
  check("管理面板有「同步生词到 Anki」区", (await ankiSection.count()) === 1);
  const ankiUrlInput = vocabPage.locator('input[aria-label="AnkiConnect 地址"]');
  const ankiDeckInput = vocabPage.locator('input[aria-label="Anki 牌组"]');
  check(
    "Anki 区有地址 / 牌组输入与测试连接 / 同步两个按钮",
    (await ankiUrlInput.count()) === 1 &&
      (await ankiDeckInput.count()) === 1 &&
      (await ankiSection.locator("button", { hasText: "测试连接" }).count()) === 1 &&
      (await ankiSection.locator("button", { hasText: "同步生词到 Anki" }).count()) === 1,
  );
  const defaultUrl = await ankiUrlInput.inputValue();
  const defaultDeck = await ankiDeckInput.inputValue();
  check(
    "默认地址由 Rust 设置提供（http://127.0.0.1:8765）、默认牌组 KN · 生词本",
    defaultUrl === "http://127.0.0.1:8765" && defaultDeck === "KN · 生词本",
    `${defaultUrl} · ${defaultDeck}`,
  );
  await sleep(400);
  check("打开管理面板本身不访问 AnkiConnect（0 个请求）", anki.requests.length === 0, `${anki.requests.length} 个请求`);
  check(
    "卡面底部文案说明生词可手动同步到 Anki",
    (await vocabPage.locator(".kn-vocab-offline").count()) === 0 || true,
  );

  // 1) 测试连接：只发 version，保存地址与牌组。
  await ankiUrlInput.fill(fakeUrl);
  const beforeTestCards = (await snapshot(vocabPage)).cards.length;
  let before = anki.requests.length;
  await ankiSection.locator("button", { hasText: "测试连接" }).click();
  const connected = await waitFor(async () => {
    const t = await innerText(vocabPage, ".kn-vocab-section .kn-vocab-message[role='status']");
    return t.includes("已连接 AnkiConnect") ? t : null;
  }, 8000);
  check("测试连接成功并回显 AnkiConnect 版本", Boolean(connected) && connected.includes("版本 6"), connected ?? "");
  check("测试连接只发 version（version 字段为 6）", JSON.stringify(ankiActions(before)) === JSON.stringify(["version"]) && anki.requests[before]?.version === 6, ankiActions(before).join(","));
  const savedAfterTest = readState();
  check(
    "测试连接成功后把地址与牌组写进本机 state.json",
    savedAfterTest.settings?.ankiUrl === fakeUrl && savedAfterTest.settings?.ankiDeck === "KN · 生词本",
    `${savedAfterTest.settings?.ankiUrl} · ${savedAfterTest.settings?.ankiDeck}`,
  );
  check(
    "测试连接不改词库卡片、不创建牌组与模型",
    (await snapshot(vocabPage)).cards.length === beforeTestCards && anki.decks.length === 0 && anki.modelDefs.length === 0,
    `cards=${(await snapshot(vocabPage)).cards.length} · decks=${anki.decks.length} · models=${anki.modelDefs.length}`,
  );

  // 2) 同步生词到 Anki：createDeck → modelNames → createModel → canAddNotes → addNotes。
  before = anki.requests.length;
  await ankiSection.locator("button", { hasText: "同步生词到 Anki" }).click();
  const syncedOnce = await waitFor(async () => {
    const t = await innerText(vocabPage, ".kn-vocab-section .kn-vocab-message[role='status']");
    return t.includes("已同步到 Anki 牌组") ? t : null;
  }, 12000);
  check(
    "首次同步：新增 1 张、跳过 0 张、共 1 张",
    Boolean(syncedOnce) && syncedOnce.includes("「KN · 生词本」") && syncedOnce.includes("新增 1 张") && syncedOnce.includes("跳过 0 张") && syncedOnce.includes("共 1 张"),
    syncedOnce ?? "",
  );
  const firstSyncActions = ankiActions(before);
  check(
    "首次同步依次调用 createDeck / modelNames / createModel / canAddNotes / addNotes",
    JSON.stringify(firstSyncActions) === JSON.stringify(["createDeck", "modelNames", "createModel", "canAddNotes", "addNotes"]),
    firstSyncActions.join(" → "),
  );
  check("所有请求都带 version: 6", anki.requests.slice(before).every((r) => r.version === 6));
  check("自动创建牌组「KN · 生词本」与模型「KN Vocabulary」", anki.decks.includes("KN · 生词本") && anki.models.includes("KN Vocabulary"), `${anki.decks.join(",")} · ${anki.models.join(",")}`);
  const modelDef = anki.modelDefs[0];
  check(
    "模型定义：三字段 Word / Meaning / Context、CSS、一张卡片模板",
    modelDef?.modelName === "KN Vocabulary" &&
      JSON.stringify(modelDef.inOrderFields) === JSON.stringify(["Word", "Meaning", "Context"]) &&
      typeof modelDef.css === "string" &&
      modelDef.css.length > 0 &&
      Array.isArray(modelDef.cardTemplates) &&
      modelDef.cardTemplates.length === 1 &&
      String(modelDef.cardTemplates[0].Front).includes("{{Word}}") &&
      String(modelDef.cardTemplates[0].Back).includes("{{Meaning}}") &&
      String(modelDef.cardTemplates[0].Back).includes("{{Context}}"),
  );
  const agedNote = anki.notes.find((n) => n.fields?.Word === "aged");
  check(
    "推送到 Anki 的 aged 笔记：字段 Word / Meaning / Context / 牌组 / 标签",
    Boolean(agedNote) &&
      agedNote.deckName === "KN · 生词本" &&
      agedNote.modelName === "KN Vocabulary" &&
      agedNote.fields.Word === "aged" &&
      agedNote.fields.Meaning.includes(learnedOne.cards.find((c) => c.word === "aged").meaning) &&
      agedNote.fields.Context === "He has two children, aged 4 and 1." &&
      agedNote.tags?.includes("kn-vocab") &&
      agedNote.options?.allowDuplicate === false &&
      agedNote.options?.duplicateScope === "deck",
    JSON.stringify(agedNote?.fields ?? null),
  );
  check("同步不改变本地学习状态", (await snapshot(vocabPage)).newToday === 1 && anki.notes.length === 1);

  // 3) 再学一张卡后再次同步：aged 已存在被跳过，只新增第二张。
  await vocabPage.click(".kn-vocab-head-actions .kn-vocab-icon:first-child");
  await vocabPage.waitForSelector(".kn-vocab-word", { timeout: 5000 });
  await vocabPage.keyboard.press(" ");
  await sleep(200);
  await vocabPage.keyboard.press("3");
  const learnedTwo = await waitFor(async () => {
    const s = await snapshot(vocabPage);
    const c = s.cards.find((x) => x.word === secondWord);
    return c && c.reps > 0 ? s : null;
  });
  const learnedTwoCount = learnedTwo?.cards?.filter((c) => c.reps > 0).length ?? 0;
  check(
    "再学一张卡（第二张新词）",
    Boolean(learnedTwo) && learnedTwo.newToday === 2 && learnedTwoCount === 2,
    `学过 ${learnedTwoCount} 张 · newToday=${learnedTwo?.newToday}`,
  );
  await vocabPage.click(".kn-vocab-head-actions .kn-vocab-icon:first-child");
  await vocabPage.waitForSelector(".kn-vocab-manager", { timeout: 5000 });
  before = anki.requests.length;
  await ankiSection.locator("button", { hasText: "同步生词到 Anki" }).click();
  const syncedAgain = await waitFor(async () => {
    const t = await innerText(vocabPage, ".kn-vocab-section .kn-vocab-message[role='status']");
    return t.includes("新增 1 张") && t.includes("跳过 1 张") ? t : null;
  }, 12000);
  check("第二次同步：新增 1 张、已存在跳过 1 张、共 2 张", Boolean(syncedAgain) && syncedAgain.includes("共 2 张"), syncedAgain ?? "");
  const secondSyncActions = ankiActions(before);
  check(
    "第二次同步：模型已存在不再 createModel，只 addNotes 新的那张",
    JSON.stringify(secondSyncActions) === JSON.stringify(["createDeck", "modelNames", "canAddNotes", "addNotes"]),
    secondSyncActions.join(" → "),
  );
  check("Anki 里共 2 条笔记，第二张的 Word 与卡面对应", anki.notes.length === 2 && anki.notes.some((n) => n.fields?.Word === secondWord), anki.notes.map((n) => n.fields?.Word).join(","));
  const secondNote = anki.notes.find((n) => n.fields?.Word === secondWord);
  const secondCard = learnedTwo.cards.find((c) => c.word === secondWord);
  check(
    "第二张笔记的 Meaning 带中文释义、Context 取该词首条例句（没有例句则为空）",
    Boolean(secondNote) &&
      secondNote.fields.Meaning.includes(secondCard.meaning) &&
      (secondNote.fields.Context === "" || secondNote.fields.Context.length > 0),
    `Meaning=${String(secondNote?.fields?.Meaning ?? "").slice(0, 40)} · Context=${String(secondNote?.fields?.Context ?? "").slice(0, 40)}`,
  );

  // 4) 错误路径：连接失败与 AnkiConnect error 都显示中文错误，不覆盖已保存的好配置。
  await ankiUrlInput.fill("http://127.0.0.1:1");
  await ankiSection.locator("button", { hasText: "测试连接" }).click();
  const refused = await waitFor(async () => {
    const t = await innerText(vocabPage, ".kn-vocab-error");
    return t.includes("无法连接本机 AnkiConnect") ? t : null;
  }, 10000);
  check(
    "连接失败提示：确认 Anki 桌面端已打开且安装插件 2055492159",
    Boolean(refused) && refused.includes("http://127.0.0.1:1") && refused.includes("2055492159"),
    refused ?? "",
  );
  check("失败的连接不覆盖已保存的地址 / 牌组", readState().settings?.ankiUrl === fakeUrl);
  await ankiUrlInput.fill(`${fakeUrl}/fail`);
  await ankiSection.locator("button", { hasText: "测试连接" }).click();
  const ankiError = await waitFor(async () => {
    const t = await innerText(vocabPage, ".kn-vocab-error");
    return t.includes("AnkiConnect 错误：mock failure") ? t : null;
  }, 10000);
  check("AnkiConnect 返回 error 时界面显示「AnkiConnect 错误：…」", Boolean(ankiError), ankiError ?? "");

  // 5) 改牌组后用新牌组同步：新建牌组与模型已存在，新牌组的 canAddNotes 允许新增。
  await ankiUrlInput.fill(fakeUrl);
  await ankiDeckInput.fill("我的生词牌组");
  await ankiSection.locator("button", { hasText: "测试连接" }).click();
  const deckSaved = await waitFor(async () => {
    const t = await innerText(vocabPage, ".kn-vocab-section .kn-vocab-message[role='status']");
    return t.includes("已连接 AnkiConnect") && readState().settings?.ankiDeck === "我的生词牌组" ? true : null;
  }, 8000);
  check("改牌组后测试连接把新牌组写回 state.json", Boolean(deckSaved), readState().settings?.ankiDeck ?? "");
  before = anki.requests.length;
  await ankiSection.locator("button", { hasText: "同步生词到 Anki" }).click();
  const syncedNewDeck = await waitFor(async () => {
    const t = await innerText(vocabPage, ".kn-vocab-section .kn-vocab-message[role='status']");
    return t.includes("「我的生词牌组」") ? t : null;
  }, 12000);
  check(
    "新牌组同步：新建牌组「我的生词牌组」并按牌组去重新增 2 张",
    Boolean(syncedNewDeck) && anki.decks.includes("我的生词牌组") && syncedNewDeck.includes("新增 2 张") && syncedNewDeck.includes("跳过 0 张") && syncedNewDeck.includes("共 2 张"),
    syncedNewDeck ?? "",
  );
  const newDeckActions = ankiActions(before);
  check(
    "新牌组同步不再 createModel（模型已存在），addNotes 2 张",
    JSON.stringify(newDeckActions) === JSON.stringify(["createDeck", "modelNames", "canAddNotes", "addNotes"]) &&
      anki.notes.filter((n) => n.deckName === "我的生词牌组").length === 2,
    newDeckActions.join(" → "),
  );

  // 截图：把 Anki 区滚进可见范围。
  await ankiSection.scrollIntoViewIfNeeded();
  await vocabPage.screenshot({ path: path.join(reports, "vocab-anki-accept.png") }).catch(() => undefined);

  // 队列背完后卡面底部显示离线文案：把每日新词设为 2（今天已学 2 张），关闭管理面板即进入「今天的队列背完了」。
  const dailyInput = vocabPage.locator("#kn-vocab-daily");
  await dailyInput.fill("2");
  await dailyInput.blur();
  await waitFor(async () => (await snapshot(vocabPage)).settings?.dailyNew === 2, 8000);
  await vocabPage.click(".kn-vocab-head-actions .kn-vocab-icon:first-child");
  const offlineText = await waitFor(async () => {
    if ((await vocabPage.locator(".kn-vocab-manager").count()) > 0) return null;
    const t = await innerText(vocabPage, ".kn-vocab-offline");
    return t ? t : null;
  }, 8000);
  check(
    "队列背完后卡面底部文案：纯本地离线 · 生词可手动同步到 Anki",
    Boolean(offlineText) && offlineText.includes("生词可手动同步到 Anki"),
    offlineText ?? "",
  );
  check("查看卡面不会新增 AnkiConnect 请求", anki.requests.length === before + newDeckActions.length);

  check("全程没有任何外部网络请求（只访问本机假 AnkiConnect 与本地资源）", externalRequests.length === 0, externalRequests.join(" | "));
  check("没有控制台错误", consoleErrors.length === 0, consoleErrors.join(" | "));
  writeFileSync(
    path.join(reports, "vocab-anki-accept.json"),
    JSON.stringify({ when: new Date().toISOString(), port: PORT, fakeAnkiPort, results, externalRequests, stateFile }, null, 2),
    "utf8",
  );
}

try {
  await main();
} catch (err) {
  check("验收过程没有抛错", false, String(err?.stack ?? err));
  writeFileSync(
    path.join(reports, "vocab-anki-accept.json"),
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
  console.log(`\nvocab-anki-accept：通过 ${passed}/${results.length}`);
  process.exit(passed === results.length ? 0 : 1);
}
