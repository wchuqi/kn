/**
 * 全局快捷键（PLAN §119）真窗口验收：
 * 默认键位与 Rust 实际注册 → 快捷键设置页的全局区块 → 录制 / 冲突互换 / 非法拒绝 / Esc 取消 / 恢复默认 →
 * 总开关与单项启停 → 静默剪藏链接 / 纯文本闪念 / 重复 / 太短 / 空剪贴板 →
 * 剪贴板链接直读 → 真实系统热键（keybd_event 发 Ctrl+Alt+O）→ 唤起 / 隐藏主窗口与背单词小窗。
 *
 * 用法：
 *   pnpm dev（1420 端口，另开一个终端）
 *   node scripts/global-shortcuts-accept.mjs
 *   KN_EXE=1 node scripts/global-shortcuts-accept.mjs   # 连已经启动的调试版，自己不再拉进程
 *
 * 报告写到 samples/reports/global-shortcuts-accept.json，截图 samples/reports/global-shortcuts-accept.png。
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXE = path.join(root, "src-tauri", "target", "debug", "kn.exe");
const reports = path.join(root, "samples", "reports");
const vault = path.join(os.tmpdir(), `kn-global-shortcuts-accept-${process.pid}`);
const clipDir = path.join(vault, "剪藏");
const PORT = Number(process.env.KN_CDP_PORT ?? 9238);
const useExe = process.env.KN_EXE === "1";
if (!process.env.KN_CONFIG_DIR) {
  process.env.KN_CONFIG_DIR = path.join(os.tmpdir(), "kn-accept", "global-shortcuts");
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
      WEBVIEW2_USER_DATA_FOLDER: path.join(os.tmpdir(), `kn-global-shortcuts-webview-${process.pid}`),
      KN_AUTOMATION: "1",
    },
    stdio: "ignore",
  });
  launched = child;
  return connect();
}

const state = (page) => page.evaluate(() => window.__kn.getState());
const toastText = async (page) => (await state(page)).toast ?? "";
const waitToast = (page, part, timeout = 12000) =>
  waitFor(async () => {
    const text = await toastText(page);
    return text.includes(part) ? text : null;
  }, timeout);
const globalState = (page) => page.evaluate(() => window.__kn.globalShortcuts());
const failures = (page) => page.evaluate(() => window.__kn.globalShortcutFailures());
const registered = (page) => page.evaluate(() => window.__kn.globalShortcutsRegistered());

/**
 * 写系统剪贴板：UTF-8 字节经 stdin 灌给 `clip`（先切 65001 代码页）。
 * 不用 PowerShell 的 Set-Clipboard —— 这台机器上它常报「Clipboard operation did not succeed」。
 */
async function setClipboard(text) {
  // 剪贴板偶尔被别的进程占着，clip 会非零退出；重试几次即可。
  let lastError = null;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      execFileSync("cmd", ["/c", "chcp 65001>nul & clip"], {
        input: Buffer.from(text, "utf8"),
        stdio: ["pipe", "ignore", "ignore"],
      });
      return;
    } catch (err) {
      lastError = err;
      await sleep(200);
    }
  }
  throw lastError;
}

/** 用 keybd_event 发一次真实的 Ctrl+Alt+O（系统级热键，不依赖窗口焦点）。 */
function sendGlobalClipHotkey() {
  const script = [
    'Add-Type @"',
    "using System;",
    "using System.Runtime.InteropServices;",
    "public class KnHotkey {",
    '  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);',
    "}",
    '"@',
    "[KnHotkey]::keybd_event(0x11,0,0,[UIntPtr]::Zero)",
    "[KnHotkey]::keybd_event(0x12,0,0,[UIntPtr]::Zero)",
    "[KnHotkey]::keybd_event(0x4F,0,0,[UIntPtr]::Zero)",
    "[KnHotkey]::keybd_event(0x4F,0,2,[UIntPtr]::Zero)",
    "[KnHotkey]::keybd_event(0x12,0,2,[UIntPtr]::Zero)",
    "[KnHotkey]::keybd_event(0x11,0,2,[UIntPtr]::Zero)",
  ].join("\n");
  execFileSync("powershell", ["-NoProfile", "-Command", script], { stdio: "ignore" });
}

const clipFiles = () => (existsSync(clipDir) ? readdirSync(clipDir).filter((name) => name.endsWith(".md")) : []);

/* ── 本地测试站点：一篇可抽取正文的文章 ── */
function startServer() {
  server = http.createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    if (pathname === "/article") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      res.end(`<!doctype html>
<html lang="zh"><head><meta charset="utf-8"><title>全局剪藏验收文章</title></head>
<body><article>
<h1>全局剪藏验收文章</h1>
<p>这篇文章用来验证全局快捷键静默剪藏：从系统剪贴板读到链接后抓取正文，并直接存进剪藏目录，不需要打开阅读收件箱。</p>
<p>第二段补充更多细节：正文会被转成 Markdown，标题、段落和来源链接都保留下来，方便之后在笔记里继续整理。</p>
<p>第三段继续补充内容，确保正文有足够的字符数，不会被判定为太短而抽取失败；同时确认段落之间保留空行。</p>
</article></body></html>`);
      return;
    }
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("not found");
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({ base: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

try {
  rmSync(vault, { recursive: true, force: true });
  rmSync(path.dirname(settingsFile), { recursive: true, force: true });
  mkdirSync(vault, { recursive: true });
  mkdirSync(path.dirname(settingsFile), { recursive: true });
  mkdirSync(reports, { recursive: true });
  writeFileSync(path.join(vault, "欢迎.md"), "# 欢迎\n\n全局快捷键验收用库。\n", "utf8");
  writeFileSync(settingsFile, JSON.stringify({ lastVault: null, recent: [] }), "utf8");

  const fixture = await startServer();
  const articleUrl = `${fixture.base}/article`;

  const session = useExe ? await connect() : await launch();
  browser = session.browser;
  const page = session.page;
  const context = browser.contexts()[0];

  await page.evaluate((dir) => window.__kn.openVaultAt(dir), vault);
  await waitFor(async () => {
    const s = await state(page);
    return s.phase === "ready" && same(s.vault, vault) ? s : null;
  }, 20000);
  check("打开测试库", same((await state(page)).vault, vault));

  /* ── 默认键位与 Rust 注册 ── */
  const initial = await globalState(page);
  const initialRegistered = await waitFor(async () => {
    const list = await registered(page);
    return list.some((item) => item.action === "clipClipboard" && item.shortcut === "Ctrl+Alt+O") ? list : null;
  }, 10000);
  check(
    "默认全局快捷键：总开关开、静默剪藏 Ctrl+Alt+O 启用、其余留空",
    initial.masterEnabled === true &&
      initial.bindings.clipClipboard.shortcut === "Ctrl+Alt+O" &&
      initial.bindings.clipClipboard.enabled === true &&
      ["openClipboard", "toggleWindow", "openCommand", "toggleVocab"].every(
        (id) => initial.bindings[id].shortcut === null && initial.bindings[id].enabled === true,
      ),
    JSON.stringify(initial),
  );
  check(
    "Rust 实际注册了 Ctrl+Alt+O（clipClipboard）",
    Boolean(initialRegistered) &&
      initialRegistered.length === 1 &&
      initialRegistered[0].action === "clipClipboard" &&
      initialRegistered[0].shortcut === "Ctrl+Alt+O",
    JSON.stringify(initialRegistered),
  );
  check("默认没有注册失败", Object.keys(await failures(page)).length === 0, JSON.stringify(await failures(page)));

  /* ── 快捷键设置页的全局区块 ── */
  await page.evaluate(() => window.__kn.openKeymap());
  await page.waitForSelector(".kn-dialog.kn-keymap", { timeout: 8000 });
  await page.waitForSelector(".kn-global-shortcuts", { timeout: 8000 });
  const globalRows = await page.locator(".kn-global-shortcut-row").count();
  const clipStatus = await page
    .locator('.kn-global-shortcut-row[data-action="clipClipboard"] .kn-global-shortcut-status')
    .innerText()
    .catch(() => "");
  const openStatus = await page
    .locator('.kn-global-shortcut-row[data-action="openClipboard"] .kn-global-shortcut-status')
    .innerText()
    .catch(() => "");
  check(
    "快捷键设置页显示 5 个全局动作，静默剪藏「已生效」、未设置的显示「未设置」",
    globalRows === 5 && clipStatus === "已生效" && openStatus === "未设置",
    JSON.stringify({ globalRows, clipStatus, openStatus }),
  );
  await page.screenshot({ path: path.join(reports, "global-shortcuts-accept.png") });

  /* ── 录制新键位：openClipboard → Ctrl+Alt+Shift+P ── */
  await page.click('.kn-global-shortcut-row[data-action="openClipboard"] .kn-global-shortcut-key');
  await page.keyboard.press("Control+Alt+Shift+P");
  const afterBind = await waitFor(async () => {
    const g = await globalState(page);
    return g.bindings.openClipboard.shortcut === "Ctrl+Alt+Shift+P" ? g : null;
  }, 6000);
  const afterBindRegistered = await waitFor(async () => {
    const list = await registered(page);
    return list.some((item) => item.action === "openClipboard" && item.shortcut === "Ctrl+Alt+Shift+P") ? list : null;
  }, 8000);
  const openStatusAfter = await page
    .locator('.kn-global-shortcut-row[data-action="openClipboard"] .kn-global-shortcut-status')
    .innerText()
    .catch(() => "");
  check(
    "录制 Ctrl+Alt+Shift+P 给「剪贴板链接直读」：生效表、Rust 注册、状态徽章都更新",
    Boolean(afterBind) &&
      Boolean(afterBindRegistered) &&
      afterBindRegistered.length === 2 &&
      openStatusAfter === "已生效",
    JSON.stringify({
      afterBind: afterBind?.bindings.openClipboard,
      afterBindRegistered,
      openStatusAfter,
      failures: await failures(page),
    }),
  );

  /* ── 冲突互换：toggleWindow 也录 Ctrl+Alt+Shift+P ── */
  await page.click('.kn-global-shortcut-row[data-action="toggleWindow"] .kn-global-shortcut-key');
  await page.keyboard.press("Control+Alt+Shift+P");
  const afterSwap = await waitFor(async () => {
    const g = await globalState(page);
    return g.bindings.toggleWindow.shortcut === "Ctrl+Alt+Shift+P" ? g : null;
  }, 6000);
  const swapRegistered = await waitFor(async () => {
    const list = await registered(page);
    return list.some((item) => item.action === "toggleWindow" && item.shortcut === "Ctrl+Alt+Shift+P") ? list : null;
  }, 8000);
  const swapNote = await page.locator(".kn-keymap-note").innerText().catch(() => "");
  check(
    "冲突时互换键位：toggleWindow 得到 Ctrl+Alt+Shift+P，openClipboard 回到未设置，提示写明交换",
    Boolean(afterSwap) &&
      Boolean(swapRegistered) &&
      afterSwap.bindings.openClipboard.shortcut === null &&
      swapNote.includes("交换") &&
      swapNote.includes("剪贴板链接直读"),
    JSON.stringify({
      toggleWindow: afterSwap?.bindings.toggleWindow,
      openClipboard: afterSwap?.bindings.openClipboard,
      swapNote,
      swapRegistered,
    }),
  );

  /* ── 非法组合与 Esc 取消 ── */
  await page.click('.kn-global-shortcut-row[data-action="openCommand"] .kn-global-shortcut-key');
  await page.keyboard.press("Shift+A");
  const invalidNote = await page.locator(".kn-keymap-note").innerText().catch(() => "");
  const afterInvalid = await globalState(page);
  check(
    "Shift+A 被拒绝（全局热键至少 Ctrl / Alt 之一），键位保持未设置",
    invalidNote.includes("Ctrl") && invalidNote.includes("Alt") && afterInvalid.bindings.openCommand.shortcut === null,
    JSON.stringify({ invalidNote, openCommand: afterInvalid.bindings.openCommand }),
  );
  await page.keyboard.press("Escape");
  const afterEsc = await globalState(page);
  const dialogStillOpen = (await page.locator(".kn-dialog.kn-keymap").count()) === 1;
  check(
    "录制中按 Esc 只取消录制，不关设置页",
    afterEsc.bindings.openCommand.shortcut === null && dialogStillOpen,
    JSON.stringify({ openCommand: afterEsc.bindings.openCommand, dialogStillOpen }),
  );

  /* ── 恢复默认 ── */
  await page.click(".kn-global-shortcuts-reset");
  const afterReset = await waitFor(async () => {
    const g = await globalState(page);
    return g.bindings.openClipboard.shortcut === null && g.bindings.toggleWindow.shortcut === null ? g : null;
  }, 6000);
  const resetRegistered = await waitFor(async () => {
    const list = await registered(page);
    return list.length === 1 && list[0].action === "clipClipboard" ? list : null;
  }, 8000);
  check(
    "恢复默认：openClipboard / toggleWindow 回到留空，Rust 只剩 Ctrl+Alt+O",
    Boolean(afterReset) && Boolean(resetRegistered),
    JSON.stringify({ resetRegistered }),
  );

  /* ── 总开关与单项启停 ── */
  await page.click(".kn-global-shortcut-master");
  const pausedRegistered = await waitFor(async () => {
    const list = await registered(page);
    return list.length === 0 ? [] : null;
  }, 8000);
  const pausedStatus = await page
    .locator('.kn-global-shortcut-row[data-action="clipClipboard"] .kn-global-shortcut-status')
    .innerText()
    .catch(() => "");
  check(
    "关闭总开关：Rust 注销全部热键，状态显示「全局暂停」",
    pausedRegistered !== null && pausedStatus === "全局暂停",
    JSON.stringify({ pausedRegistered, pausedStatus }),
  );
  await page.click(".kn-global-shortcut-master");
  const resumedRegistered = await waitFor(async () => {
    const list = await registered(page);
    return list.length === 1 && list[0].action === "clipClipboard" ? list : null;
  }, 8000);
  check("重新开启总开关：Ctrl+Alt+O 重新注册", Boolean(resumedRegistered), JSON.stringify(resumedRegistered));

  await page.click('.kn-global-shortcut-row[data-action="clipClipboard"] .kn-global-shortcut-enabled');
  const disabledRegistered = await waitFor(async () => {
    const list = await registered(page);
    return list.length === 0 ? [] : null;
  }, 8000);
  const disabledStatus = await page
    .locator('.kn-global-shortcut-row[data-action="clipClipboard"] .kn-global-shortcut-status')
    .innerText()
    .catch(() => "");
  check(
    "单项停用「静默剪藏剪贴板」：Rust 注销该热键，状态显示「已停用」",
    disabledRegistered !== null && disabledStatus === "已停用",
    JSON.stringify({ disabledRegistered, disabledStatus }),
  );
  await page.click('.kn-global-shortcut-row[data-action="clipClipboard"] .kn-global-shortcut-enabled');
  const reenabledRegistered = await waitFor(async () => {
    const list = await registered(page);
    return list.length === 1 && list[0].action === "clipClipboard" ? list : null;
  }, 8000);
  check("重新启用单项：Ctrl+Alt+O 重新注册", Boolean(reenabledRegistered), JSON.stringify(reenabledRegistered));

  await page.evaluate(() => window.__kn.closeKeymap());
  await waitFor(async () => (await page.locator(".kn-dialog.kn-keymap").count()) === 0, 5000);

  /* ── 静默剪藏：链接 ── */
  await setClipboard(articleUrl);
  const clipUrlResult = await page.evaluate(() => window.__kn.clipboard.clip());
  const clipUrlToast = await waitToast(page, "已剪藏");
  const clipUrlFile = await waitFor(() => {
    const name = clipFiles().find((entry) => entry.includes("全局剪藏验收文章"));
    return name ? path.join(clipDir, name) : null;
  }, 15000);
  const clipUrlText = clipUrlFile && existsSync(clipUrlFile) ? readFileSync(clipUrlFile, "utf8") : "";
  check(
    "静默剪藏链接：抓正文存进「剪藏/」，提示「已剪藏」，frontmatter 带「剪藏」标签",
    clipUrlResult === true &&
      Boolean(clipUrlToast) &&
      Boolean(clipUrlFile) &&
      clipUrlText.includes("tags: [剪藏]") &&
      clipUrlText.includes("全局剪藏验收文章") &&
      clipUrlText.includes("这篇文章用来验证全局快捷键静默剪藏"),
    JSON.stringify({ clipUrlResult, clipUrlToast, clipUrlFile }),
  );

  /* ── 2.5 秒内重复剪同一链接 ── */
  const repeatResult = await page.evaluate(() => window.__kn.clipboard.clip());
  const repeatToast = await waitToast(page, "刚刚已剪藏过此内容");
  check(
    "2.5 秒内重复剪同一链接：不重复落盘，提示「刚刚已剪藏过此内容」",
    repeatResult === false && Boolean(repeatToast) && clipFiles().length === 1,
    JSON.stringify({ repeatResult, repeatToast, files: clipFiles() }),
  );

  /* ── 静默剪藏：纯文本闪念 ── */
  const snippetText = "这是一条剪贴板闪念，用来验证纯文本会存成闪念笔记。";
  await setClipboard(snippetText);
  const clipTextResult = await page.evaluate(() => window.__kn.clipboard.clip());
  const clipTextToast = await waitToast(page, "已收进闪念");
  const clipTextFile = await waitFor(() => {
    const name = clipFiles().find((entry) => entry.includes("这是一条剪贴板闪念"));
    return name ? path.join(clipDir, name) : null;
  }, 15000);
  const clipTextContent = clipTextFile && existsSync(clipTextFile) ? readFileSync(clipTextFile, "utf8") : "";
  check(
    "静默剪藏纯文本：存成「剪藏/」里的闪念笔记，source 剪贴板、tags [剪藏, 闪念]、正文保留原文",
    clipTextResult === true &&
      Boolean(clipTextToast) &&
      Boolean(clipTextFile) &&
      clipTextContent.includes('source: "剪贴板"') &&
      clipTextContent.includes("tags: [剪藏, 闪念]") &&
      clipTextContent.includes(snippetText),
    JSON.stringify({ clipTextResult, clipTextToast, clipTextFile, clipTextContent }),
  );

  /* ── 太短与空剪贴板 ── */
  await setClipboard("ab");
  const shortResult = await page.evaluate(() => window.__kn.clipboard.clip());
  const shortToast = await waitToast(page, "未识别到可剪藏内容");
  check(
    "太短的剪贴板文本不剪藏，提示「未识别到可剪藏内容」",
    shortResult === false && Boolean(shortToast),
    JSON.stringify({ shortResult, shortToast }),
  );
  await setClipboard(" ");
  const emptyResult = await page.evaluate(() => window.__kn.clipboard.clip());
  const emptyToast = await waitToast(page, "剪贴板为空");
  check(
    "空剪贴板不剪藏，提示「剪贴板为空」",
    emptyResult === false && Boolean(emptyToast),
    JSON.stringify({ emptyResult, emptyToast }),
  );

  /* ── 剪贴板链接直读 ── */
  await setClipboard(articleUrl);
  const openResult = await page.evaluate(() => window.__kn.clipboard.open());
  const readerOpened = await waitFor(async () => {
    const s = await state(page);
    return s.readerOpen && s.readerClipSeed?.url === articleUrl ? s : null;
  }, 6000);
  const previewText = await waitFor(async () => {
    const text = await page.locator(".kn-reader-preview").innerText().catch(() => "");
    return text.includes("全局剪藏验收文章") && text.includes("这篇文章用来验证全局快捷键静默剪藏") ? text : null;
  }, 20000);
  check(
    "剪贴板链接直读：打开阅读收件箱并自动抓取正文预览",
    openResult === true && Boolean(readerOpened) && Boolean(previewText),
    JSON.stringify({ openResult, readerOpened: Boolean(readerOpened), preview: previewText?.slice(0, 60) }),
  );
  await page.evaluate(() => window.__kn.closeReaderDialog());
  await waitFor(async () => (await page.locator(".kn-dialog.kn-reader").count()) === 0, 6000);

  await setClipboard("不是链接的一段普通文字");
  const openNonUrl = await page.evaluate(() => window.__kn.clipboard.open());
  const openNonUrlToast = await waitToast(page, "剪贴板中未检测到链接");
  check(
    "剪贴板不是链接时直读不打开对话框，提示「剪贴板中未检测到链接」",
    openNonUrl === false && Boolean(openNonUrlToast) && (await state(page)).readerOpen === false,
    JSON.stringify({ openNonUrl, openNonUrlToast }),
  );

  /* ── 真实系统热键：隐藏主窗口后发 Ctrl+Alt+O ── */
  // toggleWindow 的语义是「可见且聚焦时隐藏，否则唤起」——先用 Rust 把主窗口带到前台。
  const windowState = (page) => page.evaluate(() => window.__kn.globalWindowState());
  await page.evaluate(() => window.__kn.focusMainWindow());
  const focused = await waitFor(async () => {
    const ws = await windowState(page);
    return ws.main_visible && ws.main_focused ? ws : null;
  }, 6000);
  const hidden = await page.evaluate(() => window.__kn.runGlobalShortcutAction("toggleWindow"));
  const hiddenState = await waitFor(async () => {
    const ws = await windowState(page);
    return ws.main_visible === false ? ws : null;
  }, 6000);
  check(
    "toggleWindow 动作隐藏主窗口",
    Boolean(focused) && hidden === false && Boolean(hiddenState),
    JSON.stringify({ focused, hidden, hiddenState }),
  );
  const hotkeyText = "真实系统热键触发的剪贴板闪念，验证 Ctrl+Alt+O 在窗口隐藏时也能工作。";
  await setClipboard(hotkeyText);
  const beforeHotkeyFiles = clipFiles().length;
  sendGlobalClipHotkey();
  const hotkeyFile = await waitFor(() => {
    const name = clipFiles().find((entry) => entry.includes("真实系统热键触发"));
    return name ? path.join(clipDir, name) : null;
  }, 15000);
  const hotkeyContent = hotkeyFile && existsSync(hotkeyFile) ? readFileSync(hotkeyFile, "utf8") : "";
  check(
    "真实系统热键 Ctrl+Alt+O：窗口隐藏时仍触发静默剪藏并落盘",
    Boolean(hotkeyFile) && hotkeyContent.includes(hotkeyText) && clipFiles().length === beforeHotkeyFiles + 1,
    JSON.stringify({ hotkeyFile, files: clipFiles() }),
  );
  const shown = await page.evaluate(() => window.__kn.runGlobalShortcutAction("toggleWindow"));
  const shownState = await waitFor(async () => {
    const ws = await windowState(page);
    return ws.main_visible && ws.main_focused ? ws : null;
  }, 6000);
  check(
    "再按 toggleWindow 动作恢复显示主窗口",
    shown === true && Boolean(shownState),
    JSON.stringify({ shown, shownState }),
  );

  /* ── 唤起 / 隐藏背单词小窗 ── */
  const vocabOpened = await page.evaluate(() => window.__kn.runGlobalShortcutAction("toggleVocab"));
  const vocabPage = await waitFor(
    () => context.pages().find((p) => p.url().includes("vocab=1")) ?? null,
    20000,
  );
  check(
    "toggleVocab 动作打开摸鱼背单词小窗",
    vocabOpened === true && Boolean(vocabPage),
    JSON.stringify({ vocabOpened, url: vocabPage?.url() ?? null }),
  );
  if (vocabPage) {
    const vocabHidden = await page.evaluate(() => window.__kn.runGlobalShortcutAction("toggleVocab"));
    const vocabHiddenState = await waitFor(async () => {
      const ws = await windowState(page);
      return ws.vocab_visible === false ? ws : null;
    }, 6000);
    check(
      "再按 toggleVocab 动作隐藏背单词小窗",
      vocabHidden === false && Boolean(vocabHiddenState),
      JSON.stringify({ vocabHidden, vocabHiddenState }),
    );
  }

  check("没有控制台错误", consoleErrors.length === 0, consoleErrors.join(" | "));
  writeFileSync(
    path.join(reports, "global-shortcuts-accept.json"),
    JSON.stringify({ when: new Date().toISOString(), results, vault, clipDir }, null, 2),
    "utf8",
  );
} catch (err) {
  check("验收过程没有抛错", false, String(err?.stack ?? err));
  writeFileSync(
    path.join(reports, "global-shortcuts-accept.json"),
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
  console.log(`\nglobal-shortcuts-accept：通过 ${passed}/${results.length}`);
  process.exit(passed === results.length ? 0 : 1);
}
