// 同步 FSRS 复习进度到 Anki（PLAN §149）真窗口验收：
// 主窗口打开摸鱼背单词小窗 → 学一张卡（aged）→ 打开词本管理 → 填本机假 AnkiConnect 地址 →
// 「同步生词到 Anki」把 aged 推成 Anki 笔记 → 点「同步复习进度到 Anki」：
//  - 假 AnkiConnect 依次收到 findCards（deck:"KN · 生词本" Word:"aged"）→ cardsInfo → addTags → setDueDate；
//  - 笔记标签写入 kn-fsrs / kn-fsrs-reps-1 / kn-fsrs-lapses-0 / kn-fsrs-state-* / kn-fsrs-due-YYYYMMDD /
//    kn-fsrs-stability-* / kn-fsrs-difficulty-*；卡片到期日设成 KN 的 FSRS 到期日（本地 YYYY-MM-DD）；
//  - 界面提示「已同步复习进度到 Anki 牌组「KN · 生词本」：更新 1 张，跳过 0 张（共 1 个已学词）」；
//  - 再学第二张卡但不同步生词：进度同步只更新 aged、跳过第二张（更新 1 张，跳过 1 张，共 2 个已学词）；
//  - 同步生词后再同步进度：两张都更新；aged 先 removeTags 旧的 kn-fsrs* 标签再 addTags 新标签；
//  - 连接失败（端口拒绝）显示「无法连接本机 AnkiConnect…」且不覆盖已保存的好配置；
//  - 全程 0 外部请求、0 控制台错误。
//
// 假 AnkiConnect 只监听 127.0.0.1 的随机端口，不访问外网。
//
// 用法：
//   node scripts/vocab-progress-accept.mjs
//   KN_EXE=1 KN_CDP_PORT=9250 node scripts/vocab-progress-accept.mjs   # 连已经启动的调试版
//
// 报告写到 samples/reports/vocab-progress-accept.json，截图 samples/reports/vocab-progress-accept.png。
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
const PORT = Number(process.env.KN_CDP_PORT ?? 9250);
const configDir = process.env.KN_CONFIG_DIR ?? path.join(os.tmpdir(), "kn-accept", "vocab-progress");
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
  requests: [],
  decks: [],
  models: ["Basic"],
  modelDefs: [],
  notes: [], // { id, deckName, modelName, fields, options, tags }
  nextId: 1,
};
function ankiReply(result, error = null) {
  return JSON.stringify({ result, error });
}
function unescapeQuery(raw) {
  return String(raw).replace(/\\(["\\])/g, "$1");
}
function parseSearchQuery(query) {
  const m = /deck:"((?:[^"\\]|\\.)*)"\s+Word:"((?:[^"\\]|\\.)*)"/.exec(String(query ?? ""));
  if (!m) return null;
  return { deck: unescapeQuery(m[1]), word: unescapeQuery(m[2]) };
}
function cardsForWord(deck, word) {
  return anki.notes
    .filter((n) => n.deckName === deck && String(n.fields?.Word ?? "").toLowerCase() === word.toLowerCase())
    .map((n) => n.id);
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
          anki.notes.push({ ...note, id, tags: Array.isArray(note.tags) ? [...note.tags] : [] });
          return id;
        });
        res.end(ankiReply(ids));
        return;
      }
      if (action === "findCards") {
        const parsedQuery = parseSearchQuery(params.query);
        const ids = parsedQuery ? cardsForWord(parsedQuery.deck, parsedQuery.word) : [];
        res.end(ankiReply(ids));
        return;
      }
      if (action === "cardsInfo") {
        const ids = Array.isArray(params.cards) ? params.cards : [];
        const info = ids
          .map((id) => anki.notes.find((n) => n.id === id))
          .filter(Boolean)
          .map((n) => ({
            cardId: n.id,
            note: n.id,
            deckName: n.deckName,
            due: n.due ?? null,
            reps: n.reps ?? 0,
            lapses: n.lapses ?? 0,
            tags: [...(n.tags ?? [])],
          }));
        res.end(ankiReply(info));
        return;
      }
      if (action === "removeTags") {
        const ids = Array.isArray(params.cards) ? params.cards : [];
        const remove = String(params.tags ?? "").split(/\s+/).filter(Boolean);
        for (const id of ids) {
          const note = anki.notes.find((n) => n.id === id);
          if (note) note.tags = (note.tags ?? []).filter((t) => !remove.includes(t));
        }
        res.end(ankiReply(null));
        return;
      }
      if (action === "addTags") {
        const ids = Array.isArray(params.cards) ? params.cards : [];
        const add = String(params.tags ?? "").split(/\s+/).filter(Boolean);
        for (const id of ids) {
          const note = anki.notes.find((n) => n.id === id);
          if (note) {
            note.tags = [...(note.tags ?? [])];
            for (const tag of add) if (!note.tags.includes(tag)) note.tags.push(tag);
          }
        }
        res.end(ankiReply(null));
        return;
      }
      if (action === "setDueDate") {
        const ids = Array.isArray(params.cards) ? params.cards : [];
        for (const id of ids) {
          const note = anki.notes.find((n) => n.id === id);
          if (note) note.due = params.days;
        }
        res.end(ankiReply(null));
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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
  if (b.contexts().length === 0) await waitFor(() => b.contexts()[0], 15000);
  return { browser: b, context: b.contexts()[0] };
}

async function launch() {
  if (!existsSync(EXE)) throw new Error(`找不到调试版 kn.exe：${EXE}`);
  const child = spawn(EXE, [], {
    cwd: path.join(root, "src-tauri"),
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}`,
      WEBVIEW2_USER_DATA_FOLDER: path.join(os.tmpdir(), `kn-vocab-progress-webview-${process.pid}`),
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
const localDate = (ms) => {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

async function main() {
  await startFakeAnkiServer();
  const fakeUrl = `http://127.0.0.1:${fakeAnkiPort}`;
  const conn = useExe ? await connect() : await launch();
  browser = conn.browser;
  const context = conn.context;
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

  // 学第一张卡（aged，良好）。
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

  // 打开词本管理：Anki 区可见，此刻不应有任何 AnkiConnect 请求。
  await vocabPage.click(".kn-vocab-head-actions .kn-vocab-icon:first-child");
  await vocabPage.waitForSelector(".kn-vocab-manager", { timeout: 5000 });
  const ankiSection = vocabPage.locator(".kn-vocab-section", { hasText: "同步生词到 Anki" });
  check("管理面板有「同步生词到 Anki」区", (await ankiSection.count()) === 1);
  const ankiUrlInput = vocabPage.locator('input[aria-label="AnkiConnect 地址"]');
  const ankiDeckInput = vocabPage.locator('input[aria-label="Anki 牌组"]');
  const progressBtn = ankiSection.locator("button.kn-vocab-anki-progress");
  check("Anki 区有「同步复习进度到 Anki」按钮（kn-vocab-anki-progress）", (await progressBtn.count()) === 1 && (await progressBtn.innerText()).includes("同步复习进度到 Anki"));
  await sleep(400);
  check("打开管理面板本身不访问 AnkiConnect（0 个请求）", anki.requests.length === 0, `${anki.requests.length} 个请求`);

  // 填假 AnkiConnect 地址，先同步生词把 aged 推成 Anki 笔记。
  await ankiUrlInput.fill(fakeUrl);
  await ankiSection.locator("button", { hasText: "同步生词到 Anki" }).click();
  const syncedOnce = await waitFor(async () => {
    const t = await innerText(vocabPage, ".kn-vocab-section .kn-vocab-message[role='status']");
    return t.includes("已同步到 Anki 牌组") ? t : null;
  }, 12000);
  check("先把 aged 同步成 Anki 笔记（新增 1 张）", Boolean(syncedOnce) && syncedOnce.includes("新增 1 张"), syncedOnce ?? "");
  const agedNote = anki.notes.find((n) => n.fields?.Word === "aged");
  check("假 AnkiConnect 里有 aged 笔记（标签 kn-vocab）", Boolean(agedNote) && agedNote.tags.includes("kn-vocab"), JSON.stringify(agedNote?.tags ?? null));

  // ① 同步复习进度：findCards → cardsInfo → addTags → setDueDate。
  const agedCard = (await snapshot(vocabPage)).cards.find((c) => c.word === "aged");
  const expectedDue = localDate(agedCard.due);
  let before = anki.requests.length;
  await progressBtn.click();
  const progressOnce = await waitFor(async () => {
    const t = await innerText(vocabPage, ".kn-vocab-section .kn-vocab-message[role='status']");
    return t.includes("已同步复习进度到 Anki 牌组") ? t : null;
  }, 12000);
  check(
    "首次同步进度提示「已同步复习进度到 Anki 牌组「KN · 生词本」：更新 1 张，跳过 0 张（共 1 个已学词）」",
    Boolean(progressOnce) && progressOnce.includes("「KN · 生词本」") && progressOnce.includes("更新 1 张") && progressOnce.includes("跳过 0 张") && progressOnce.includes("共 1 个已学词"),
    progressOnce ?? "",
  );
  const firstActions = ankiActions(before);
  check("首次同步进度依次调用 findCards / cardsInfo / addTags / setDueDate（没有旧标签所以不 removeTags）", JSON.stringify(firstActions) === JSON.stringify(["findCards", "cardsInfo", "addTags", "setDueDate"]), firstActions.join(" → "));
  const findReq = anki.requests.slice(before).find((r) => r.action === "findCards");
  check("findCards 查询是 deck:\"KN · 生词本\" Word:\"aged\"", findReq?.params?.query === 'deck:"KN · 生词本" Word:"aged"', findReq?.params?.query ?? "");
  check("所有请求都带 version: 6", anki.requests.slice(before).every((r) => r.version === 6));
  const agedAfter = anki.notes.find((n) => n.fields?.Word === "aged");
  const tags = agedAfter?.tags ?? [];
  check("aged 笔记写入 kn-fsrs 标记与 reps / lapses / state / due / stability / difficulty 标签", tags.includes("kn-fsrs") && tags.includes(`kn-fsrs-reps-${agedCard.reps}`) && tags.includes(`kn-fsrs-lapses-${agedCard.lapses}`) && tags.includes(`kn-fsrs-state-${agedCard.state}`) && tags.includes(`kn-fsrs-due-${expectedDue.replace(/-/g, "")}`) && tags.some((t) => t.startsWith("kn-fsrs-stability-")) && tags.some((t) => t.startsWith("kn-fsrs-difficulty-")), JSON.stringify(tags));
  check("原有 kn-vocab 标签保留", tags.includes("kn-vocab"));
  const dueReq = anki.requests.slice(before).find((r) => r.action === "setDueDate");
  check(`setDueDate 把 aged 的到期日设成 KN 的 FSRS 到期日 ${expectedDue}`, agedAfter?.due === expectedDue && dueReq?.params?.days === expectedDue, `${agedAfter?.due} · ${dueReq?.params?.days}`);
  check("同步进度不改变本地学习状态", (await snapshot(vocabPage)).newToday === 1 && anki.notes.length === 1);

  // ② 再学第二张卡但不同步生词：进度同步只更新 aged、跳过第二张。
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
  check("再学一张卡（第二张新词）", Boolean(learnedTwo) && learnedTwo.newToday === 2, `newToday=${learnedTwo?.newToday}`);
  await vocabPage.click(".kn-vocab-head-actions .kn-vocab-icon:first-child");
  await vocabPage.waitForSelector(".kn-vocab-manager", { timeout: 5000 });
  before = anki.requests.length;
  await progressBtn.click();
  const progressSkip = await waitFor(async () => {
    const t = await innerText(vocabPage, ".kn-vocab-section .kn-vocab-message[role='status']");
    return t.includes("跳过 1 张") ? t : null;
  }, 12000);
  check("第二张还没同步成 Anki 笔记：更新 1 张、跳过 1 张、共 2 个已学词", Boolean(progressSkip) && progressSkip.includes("更新 1 张") && progressSkip.includes("跳过 1 张") && progressSkip.includes("共 2 个已学词"), progressSkip ?? "");
  const secondActions = ankiActions(before);
  check("第二次同步进度：aged 先 removeTags 旧的 kn-fsrs* 标签再 addTags 新标签，第二张只 findCards 后跳过", JSON.stringify(secondActions) === JSON.stringify(["findCards", "cardsInfo", "removeTags", "addTags", "setDueDate", "findCards"]), secondActions.join(" → "));
  const removeReq = anki.requests.slice(before).find((r) => r.action === "removeTags");
  check("removeTags 只移除 kn-fsrs* 旧标签（保留 kn-vocab）", String(removeReq?.params?.tags ?? "").split(/\s+/).every((t) => t.startsWith("kn-fsrs")) && String(removeReq?.params?.tags ?? "").includes("kn-fsrs-reps-1"), removeReq?.params?.tags ?? "");
  const agedAfter2 = anki.notes.find((n) => n.fields?.Word === "aged");
  check("aged 的 kn-fsrs* 标签没有越积越多（仍只有一组）", (agedAfter2?.tags ?? []).filter((t) => t.startsWith("kn-fsrs")).length === 7, JSON.stringify(agedAfter2?.tags ?? []));
  check("第二张词没有在 Anki 里被新建笔记（只更新已存在的卡片）", anki.notes.length === 1 && !anki.notes.some((n) => n.fields?.Word === secondWord));

  // ③ 同步生词后再同步进度：两张都更新，第二张也拿到进度标签与到期日。
  await ankiSection.locator("button", { hasText: "同步生词到 Anki" }).click();
  const syncedAgain = await waitFor(async () => {
    const t = await innerText(vocabPage, ".kn-vocab-section .kn-vocab-message[role='status']");
    return t.includes("新增 1 张") && t.includes("跳过 1 张") ? t : null;
  }, 12000);
  check("同步生词：新增 1 张（第二张）、跳过 1 张（aged）", Boolean(syncedAgain), syncedAgain ?? "");
  const secondCard = (await snapshot(vocabPage)).cards.find((c) => c.word === secondWord);
  const expectedDue2 = localDate(secondCard.due);
  before = anki.requests.length;
  await progressBtn.click();
  const progressBoth = await waitFor(async () => {
    const t = await innerText(vocabPage, ".kn-vocab-section .kn-vocab-message[role='status']");
    return t.includes("更新 2 张") ? t : null;
  }, 12000);
  check("同步生词后再同步进度：更新 2 张、跳过 0 张、共 2 个已学词", Boolean(progressBoth) && progressBoth.includes("更新 2 张") && progressBoth.includes("跳过 0 张") && progressBoth.includes("共 2 个已学词"), progressBoth ?? "");
  const secondNote = anki.notes.find((n) => n.fields?.Word === secondWord);
  check("第二张笔记也写入 kn-fsrs 标签与到期日", (secondNote?.tags ?? []).includes("kn-fsrs") && (secondNote?.tags ?? []).includes(`kn-fsrs-due-${expectedDue2.replace(/-/g, "")}`) && secondNote?.due === expectedDue2, JSON.stringify({ tags: secondNote?.tags, due: secondNote?.due }));
  check("两张笔记的到期日都等于各自 KN 卡片的 FSRS 到期日", agedAfter2?.due === expectedDue && secondNote?.due === expectedDue2, `${agedAfter2?.due} · ${secondNote?.due}`);

  // ④ 错误路径：连接失败显示中文错误，不覆盖已保存的好配置。
  await ankiUrlInput.fill("http://127.0.0.1:1");
  await progressBtn.click();
  const refused = await waitFor(async () => {
    const t = await innerText(vocabPage, ".kn-vocab-error");
    return t.includes("无法连接本机 AnkiConnect") ? t : null;
  }, 10000);
  check("连接失败提示「无法连接本机 AnkiConnect（http://127.0.0.1:1）…插件 2055492159」", Boolean(refused) && refused.includes("http://127.0.0.1:1") && refused.includes("2055492159"), refused ?? "");
  check("失败的进度同步不覆盖已保存的地址 / 牌组", readState().settings?.ankiUrl === fakeUrl && readState().settings?.ankiDeck === "KN · 生词本", `${readState().settings?.ankiUrl} · ${readState().settings?.ankiDeck}`);

  await ankiSection.scrollIntoViewIfNeeded();
  await vocabPage.screenshot({ path: path.join(reports, "vocab-progress-accept.png") }).catch(() => undefined);

  check("全程没有任何外部网络请求（只访问本机假 AnkiConnect 与本地资源）", externalRequests.length === 0, externalRequests.join(" | "));
  check("没有控制台错误", consoleErrors.length === 0, consoleErrors.join(" | "));
  writeFileSync(
    path.join(reports, "vocab-progress-accept.json"),
    JSON.stringify(
      {
        when: new Date().toISOString(),
        port: PORT,
        fakeAnkiPort,
        results,
        agedTags: anki.notes.find((n) => n.fields?.Word === "aged")?.tags ?? [],
        secondTags: anki.notes.find((n) => n.fields?.Word === secondWord)?.tags ?? [],
        due: { aged: expectedDue, second: expectedDue2 },
        externalRequests,
        consoleErrors,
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
    path.join(reports, "vocab-progress-accept.json"),
    JSON.stringify({ when: new Date().toISOString(), results, error: String(err?.stack ?? err), externalRequests, consoleErrors }, null, 2),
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
  console.log(`\nvocab-progress-accept：通过 ${passed}/${results.length}`);
  process.exit(passed === results.length ? 0 : 1);
}
