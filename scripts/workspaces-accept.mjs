/**
 * 工作空间（库）切换验收：记录最近打开、默认打开最近一次、库菜单里能切。
 *
 * 用法：
 *   终端 A：pnpm dev（1420 端口）
 *   终端 B：node scripts/workspaces-accept.mjs
 *
 * 会先后启动四次窗口：正常切换、正常重开、上次的库不见了、关闭库之后重开。
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXE = path.join(root, "src-tauri", "target", "debug", "kn.exe");
const samples = path.join(root, "samples");
const vaultA = path.join(samples, "ws-vault-a");
const vaultB = path.join(samples, "ws-vault-b");
const goneVault = path.join(samples, "ws-vault-gone");
const noteA = path.join(vaultA, "甲.md");
const noteB = path.join(vaultB, "乙.md");
const reports = path.join(samples, "reports");
// 验收绝不动用户真实设置：没给 KN_CONFIG_DIR 就隔离到系统临时目录，启动的 exe 也继承它。
if (!process.env.KN_CONFIG_DIR) {
  process.env.KN_CONFIG_DIR = path.join(os.tmpdir(), "kn-accept", "workspaces");
}
const settingsFile = path.join(process.env.KN_CONFIG_DIR, "settings.json");
const CDP_PORT = 9222;

const results = [];
const launched = [];
const consoleErrors = [];

function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail: detail ?? null });
  console.log(`${ok ? "✅" : "❌"} ${name}${detail === undefined ? "" : ` — ${detail}`}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => String(a ?? "").toLowerCase() === String(b ?? "").toLowerCase();

async function waitFor(fn, timeout = 8000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() >= deadline) return null;
    await sleep(120);
  }
}

function readSettings() {
  try {
    return JSON.parse(readFileSync(settingsFile, "utf8"));
  } catch {
    return null;
  }
}

function writeSettings(patch) {
  const current = readSettings() ?? {};
  writeFileSync(settingsFile, JSON.stringify({ ...current, ...patch }), "utf8");
}

async function launch() {
  const child = spawn(EXE, [], {
    cwd: path.join(root, "src-tauri"),
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP_PORT}`,
      // 与已安装版/其它验收分开 WebView2 配置，否则浏览器进程被复用，调试端口起不来。
      WEBVIEW2_USER_DATA_FOLDER: path.join(os.tmpdir(), `kn-ws-webview-${process.pid}`),
      KN_AUTOMATION: "1",
    },
    stdio: "ignore",
  });
  launched.push(child);
  const exited = new Promise((resolve) => child.once("exit", (code) => resolve(code)));

  let browser = null;
  const deadline = Date.now() + 40000;
  while (!browser && Date.now() < deadline) {
    try {
      if ((await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).ok) {
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`);
      }
    } catch {
      /* 端口还没起来 */
    }
    if (!browser) await sleep(300);
  }
  if (!browser) throw new Error("连不上调试端口");

  const context = browser.contexts()[0];
  const page = await waitFor(
    () => context.pages().find((p) => p.url().startsWith("http://localhost:1420")) ?? null,
    20000,
  );
  if (!page) throw new Error("找不到应用页面");
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (error) => consoleErrors.push(String(error)));

  await page.waitForFunction(() => Boolean(window.__kn), null, { timeout: 30000 });
  await page.evaluate(() => window.__kn.ready);
  return { child, exited, browser, page };
}

async function closeApp(session) {
  await session.page.click(".kn-win-btn.is-close").catch(() => undefined);
  await Promise.race([session.exited, sleep(8000)]);
  await session.browser.close().catch(() => undefined);
  await sleep(600);
}

const state = (page) => page.evaluate(() => window.__kn.getState());

async function openVaultAt(page, dir) {
  await page.evaluate((v) => window.__kn.openVaultAt(v), dir);
  return waitFor(async () => {
    const s = await state(page);
    return s.phase === "ready" && same(s.vault, dir) ? s : null;
  }, 20000);
}

/** 打开标题栏的库菜单，读出「最近打开」里的条目。 */
async function readVaultMenu(page) {
  await page.click(".kn-vault-btn");
  await page.waitForSelector(".kn-vault-menu", { timeout: 5000 });
  const items = await page.evaluate(() =>
    [...document.querySelectorAll(".kn-vault-menu .kn-vault-entry")].map((el) => ({
      name: el.querySelector(".kn-vault-entry-name")?.textContent ?? "",
      path: el.getAttribute("title") ?? "",
      current: el.getAttribute("aria-checked") === "true",
      hasCheck: (el.querySelector(".kn-menu-check")?.textContent ?? "").includes("✓"),
    })),
  );
  return items;
}

try {
  rmSync(vaultA, { recursive: true, force: true });
  rmSync(vaultB, { recursive: true, force: true });
  rmSync(goneVault, { recursive: true, force: true });
  mkdirSync(vaultA, { recursive: true });
  mkdirSync(vaultB, { recursive: true });
  mkdirSync(reports, { recursive: true });
  writeFileSync(noteA, "# 甲库的笔记\n\n这是 A 库的内容。\n", "utf8");
  writeFileSync(noteB, "# 乙库的笔记\n\n这是 B 库的内容。\n", "utf8");
  mkdirSync(path.dirname(settingsFile), { recursive: true });
  writeFileSync(settingsFile, JSON.stringify({ lastVault: null, recent: [] }), "utf8");

  /* ── 第一次启动：没有记录，停在欢迎页；依次打开两个库 ── */
  const first = await launch();
  let s = await state(first.page);
  check("没有记录时停在欢迎页", s.phase === "welcome", s.phase);

  await openVaultAt(first.page, vaultA);
  await first.page.evaluate((p) => window.__kn.openFile(p), noteA);
  await first.page.waitForFunction(
    (want) => window.__kn.getState().docPath === want,
    noteA,
    { timeout: 15000 },
  );
  let saved = await waitFor(() => {
    const data = readSettings();
    return data?.lastVault && same(data.lastVault, vaultA) ? data : null;
  });
  check(
    "打开库之后写进 lastVault 和最近列表",
    saved !== null && saved.recent.some((p) => same(p, vaultA)),
    JSON.stringify({ lastVault: saved?.lastVault, recent: saved?.recent }),
  );

  await openVaultAt(first.page, vaultB);
  await first.page.evaluate((p) => window.__kn.openFile(p), noteB);
  await first.page.waitForFunction(
    (want) => window.__kn.getState().docPath === want,
    noteB,
    { timeout: 15000 },
  );
  await waitFor(async () => {
    const data = readSettings();
    return data?.recent?.[0] && same(data.recent[0], vaultB) ? data : null;
  });
  const order = readSettings()?.recent ?? [];
  check(
    "换库之后最近列表按时间倒序",
    order.length === 2 && same(order[0], vaultB) && same(order[1], vaultA),
    order.join(" | "),
  );

  const menu = await readVaultMenu(first.page);
  check(
    "库菜单里有「最近打开」，列出两个库，当前库打勾",
    menu.length === 2 &&
      menu.some((item) => item.current && same(item.path, vaultB) && item.hasCheck) &&
      menu.some((item) => !item.current && same(item.path, vaultA)),
    menu.map((item) => `${item.name}${item.current ? "✓" : ""}`).join(" / "),
  );

  // 点菜单里的另一个库：切过去，并且恢复它自己的工作区。
  await first.page.evaluate((want) => {
    const items = [...document.querySelectorAll(".kn-vault-menu .kn-vault-entry")];
    items.find((el) => el.getAttribute("title") === want)?.click();
  }, vaultA);
  const switched = await waitFor(async () => {
    const cur = await state(first.page);
    return cur.phase === "ready" && same(cur.vault, vaultA) && same(cur.docPath, noteA) ? cur : null;
  }, 20000);
  check(
    "点菜单里的库就能切过去，标签页恢复",
    switched !== null && switched.tabs.some((t) => same(t.path, noteA)),
    switched ? `${switched.vault} / ${switched.tabs.map((t) => t.title).join(",")}` : "没切过去",
  );

  const menuAgain = await readVaultMenu(first.page);
  check(
    "切换之后菜单里的勾选跟着走",
    menuAgain.some((item) => item.current && same(item.path, vaultA)),
    menuAgain.map((item) => `${item.name}${item.current ? "✓" : ""}`).join(" / "),
  );
  await first.page.screenshot({ path: path.join(reports, "ws-menu.png") });
  await first.page.keyboard.press("Escape");
  await closeApp(first);

  /* ── 第二次启动：直接回到上次的库 ── */
  const second = await launch();
  s = await state(second.page);
  check(
    "重开默认打开上次的库（不停欢迎页）",
    s.phase === "ready" && same(s.vault, vaultA),
    `${s.phase} ${s.vault}`,
  );
  await closeApp(second);

  /* ── 第三次启动：上次的库被删了，自动退到最近还在的那个 ── */
  rmSync(vaultB, { recursive: true, force: true });
  writeSettings({ lastVault: vaultB, recent: [vaultB, vaultA] });
  const third = await launch();
  s = await state(third.page);
  check(
    "上次的库不见了：自动打开最近还在的那个",
    s.phase === "ready" && same(s.vault, vaultA),
    `${s.phase} ${s.vault}`,
  );
  const pruned = await waitFor(() => {
    const data = readSettings();
    return data && data.recent.length === 1 ? data : null;
  });
  check(
    "失效的库从最近列表里清掉了",
    pruned !== null && same(pruned.recent[0], vaultA),
    JSON.stringify(pruned?.recent ?? readSettings()?.recent),
  );
  await closeApp(third);

  /* ── 第四次启动：关闭库之后重开，仍然回到最近的库 ── */
  writeSettings({ lastVault: null, recent: [vaultA] });
  const fourth = await launch();
  s = await state(fourth.page);
  check(
    "lastVault 为空时用最近的库兜底",
    s.phase === "ready" && same(s.vault, vaultA),
    `${s.phase} ${s.vault}`,
  );

  // 欢迎页的最近列表：关掉库之后应该看得到，点一下能回来。
  await fourth.page.evaluate(() => window.__kn.closeVault?.());
  const closed = await waitFor(async () => {
    const cur = await state(fourth.page);
    return cur.phase === "welcome" ? cur : null;
  });
  check("关闭库回到欢迎页", closed !== null);
  const welcomeRecent = await fourth.page.$$eval(".kn-welcome-recent li", (els) =>
    els.map((el) => el.textContent.trim()),
  );
  check(
    "欢迎页列出最近打开",
    welcomeRecent.length >= 1 && welcomeRecent.some((text) => text.includes(path.basename(vaultA))),
    welcomeRecent.join(" | "),
  );
  await fourth.page.screenshot({ path: path.join(reports, "ws-welcome.png") });
  await closeApp(fourth);

  check("全程控制台没有报错", consoleErrors.length === 0, consoleErrors.slice(0, 2).join(" | ") || "0 条");
} finally {
  for (const child of launched) {
    if (child.exitCode === null) {
      spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { shell: true, stdio: "ignore" });
    }
  }
}

const failed = results.filter((r) => !r.ok);
const report = {
  milestone: "workspaces",
  ranAt: new Date().toISOString(),
  total: results.length,
  passed: results.length - failed.length,
  failed: failed.length,
  results,
};
writeFileSync(path.join(reports, "workspaces-report.json"), JSON.stringify(report, null, 2), "utf8");
console.log(`\n${report.passed}/${report.total} 通过`);
if (failed.length) {
  console.log("失败项：");
  for (const item of failed) console.log(`  - ${item.name}  ${item.detail ?? ""}`);
}
console.log(`报告：${path.join(reports, "workspaces-report.json")}`);
process.exit(failed.length ? 1 : 0);
