/**
 * 工作空间版本管理（Git）真窗口验收：
 * 空间配置远程仓库与分支（本地裸仓库充当 GitHub 远程）、立即提交按钮、定时自动提交、.kn/ 不入库。
 *
 * 用法：
 *   终端 A：pnpm dev（1420 端口）
 *   终端 B：node scripts/git-accept.mjs
 *   KN_EXE=1 node scripts/git-accept.mjs   # 连已经启动的调试版，自己不再拉进程
 *
 * 报告写到 samples/reports/git-accept.json。
 */
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXE = path.join(root, "src-tauri", "target", "debug", "kn.exe");
const samples = path.join(root, "samples");
const vault = path.join(samples, "git-vault");
const bare = path.join(samples, "git-remote.git");
const note = path.join(vault, "甲.md");
const reports = path.join(samples, "reports");
if (!process.env.KN_CONFIG_DIR) {
  process.env.KN_CONFIG_DIR = path.join(os.tmpdir(), "kn-accept", "git");
}
const settingsFile = path.join(process.env.KN_CONFIG_DIR, "settings.json");
const PORT = Number(process.env.KN_CDP_PORT ?? 9231);
const useExe = process.env.KN_EXE === "1";

const results = [];
let launched = null;
let browser = null;
const consoleErrors = [];

function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail: detail ?? null });
  console.log(`${ok ? "✅" : "❌"} ${name}${detail === undefined ? "" : ` — ${detail}`}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => String(a ?? "").toLowerCase() === String(b ?? "").toLowerCase();

async function waitFor(fn, timeout = 12000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() >= deadline) return null;
    await sleep(150);
  }
}

function git(dir, args) {
  return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }).trim();
}

function readSettings() {
  try {
    return JSON.parse(readFileSync(settingsFile, "utf8"));
  } catch {
    return null;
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
      pages.find(
        (p) =>
          p.url().startsWith("http://localhost:1420") ||
          p.url().includes("tauri.localhost"),
      ) ?? null
    );
  }, 30000);
  if (!page) throw new Error("找不到应用页面");
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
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
      WEBVIEW2_USER_DATA_FOLDER: path.join(os.tmpdir(), `kn-git-webview-${process.pid}`),
      KN_AUTOMATION: "1",
    },
    stdio: "ignore",
  });
  launched = child;
  return connect();
}

const state = (page) => page.evaluate(() => window.__kn.getState());
const debugLog = (page) => page.evaluate(() => window.__kn.debugLog());
const toastText = async (page) => (await state(page)).toast ?? "";
const waitToast = (page, part, timeout = 12000) =>
  waitFor(async () => {
    const text = await toastText(page);
    return text.includes(part) ? text : null;
  }, timeout);
const waitIdle = (page, timeout = 20000) =>
  waitFor(async () => !(await state(page)).gitBusy, timeout);

async function openDialogViaMore(page) {
  await page.click('.kn-titlebar-actions .kn-icon-btn[aria-label="更多"]');
  await waitFor(() => page.locator(".kn-menu.is-right").isVisible().catch(() => false));
  await page.locator(".kn-menu.is-right .kn-menu-item", { hasText: "版本管理…" }).click();
  await page.waitForSelector(".kn-dialog.kn-git", { timeout: 8000 });
}

async function closeDialog(page) {
  await page.keyboard.press("Escape");
  await waitFor(async () => !(await page.locator(".kn-dialog.kn-git").count()));
}

async function fillForm(page, { remote, branch, minutes, push }) {
  if (remote !== undefined) await page.fill('input[aria-label="远程仓库地址"]', remote);
  if (branch !== undefined) await page.fill('input[aria-label="分支"]', branch);
  if (minutes !== undefined) await page.fill('input[aria-label="自动提交间隔"]', String(minutes));
  if (push !== undefined) {
    const box = page.locator('input[aria-label="提交后推送"]');
    if ((await box.isChecked()) !== push) await box.click();
  }
}

try {
  rmSync(vault, { recursive: true, force: true });
  rmSync(bare, { recursive: true, force: true });
  rmSync(path.dirname(settingsFile), { recursive: true, force: true });
  mkdirSync(vault, { recursive: true });
  mkdirSync(path.dirname(settingsFile), { recursive: true });
  mkdirSync(reports, { recursive: true });
  writeFileSync(note, "# 版本管理验收\n\n第一版。\n", "utf8");
  // 贴近真实 blog_1 工作空间：仓库自己的 `.gitignore` 已经忽略 `.kn/`。
  writeFileSync(path.join(vault, ".gitignore"), ".kn/\n", "utf8");
  mkdirSync(path.join(vault, ".kn"), { recursive: true });
  writeFileSync(path.join(vault, ".kn", "index.bin"), "secret", "utf8");
  mkdirSync(bare, { recursive: true });
  git(bare, ["init", "--bare"]);
  writeFileSync(settingsFile, JSON.stringify({ lastVault: null, recent: [] }), "utf8");

  const session = useExe ? await connect() : await launch();
  browser = session.browser;
  const page = session.page;

  await page.evaluate((dir) => window.__kn.openVaultAt(dir), vault);
  await waitFor(async () => {
    const s = await state(page);
    return s.phase === "ready" && same(s.vault, vault) ? s : null;
  }, 20000);
  check("打开测试库", same((await state(page)).vault, vault));

  /* ── 对话框入口与初始状态 ── */
  await openDialogViaMore(page);
  const initial = await page.evaluate(() => ({
    title: document.querySelector(".kn-git-title")?.textContent?.trim() ?? "",
    status: document.querySelector(".kn-git-status-line")?.textContent ?? "",
    remoteLabel: document.querySelector('input[aria-label="远程仓库地址"]')?.getAttribute("placeholder") ?? "",
    branch: document.querySelector('input[aria-label="分支"]')?.value ?? "",
    minutes: document.querySelector('input[aria-label="自动提交间隔"]')?.value ?? "",
    push: document.querySelector('input[aria-label="提交后推送"]')?.checked ?? false,
    width: Math.round(document.querySelector(".kn-dialog.kn-git")?.getBoundingClientRect().width ?? 0),
    style: (() => {
      const el = document.querySelector(".kn-dialog.kn-git");
      const cs = el ? getComputedStyle(el) : null;
      return cs ? { box: cs.boxSizing, cssWidth: cs.width, padding: cs.padding, scrollbar: el.offsetWidth - el.clientWidth } : null;
    })(),
  }));
  check(
    "标题栏更多菜单打开版本管理对话框（460 宽）",
    initial.title.includes("版本管理") && initial.style?.cssWidth === "460px" && initial.style?.box === "border-box",
    JSON.stringify({ title: initial.title, ...initial.style }),
  );
  check("默认分支 main、间隔 0、默认推送", initial.branch === "main" && initial.minutes === "0" && initial.push === true);
  const statusReady = await waitFor(async () => {
    const text = await page.locator(".kn-git-status-line").textContent();
    return text && !text.includes("正在读取") ? text : null;
  }, 10000);
  check("未初始化时给出说明", String(statusReady).includes("尚未初始化"), String(statusReady));

  /* ── 表单校验 ── */
  await fillForm(page, { branch: "a b" });
  check("非法分支显示错误并禁用保存 / 立即提交", await waitFor(async () => {
    const err = await page.locator(".kn-git-error").textContent().catch(() => "");
    const saveDisabled = await page.locator(".kn-git-actions .is-primary").isDisabled();
    const commitDisabled = await page.locator(".kn-git-commit").isDisabled();
    return Boolean(err?.includes("分支名")) && saveDisabled && commitDisabled;
  }, 3000));
  await fillForm(page, { branch: "main" });

  /* ── 保存配置 ── */
  await fillForm(page, { remote: bare, branch: "main", minutes: 0, push: true });
  await page.click(".kn-git-actions .is-primary");
  await waitFor(async () => !(await page.locator(".kn-dialog.kn-git").count()));
  const savedToast = await waitToast(page, "版本管理设置已保存");
  check("保存配置后提示", Boolean(savedToast), savedToast);
  await sleep(400);
  const saved = readSettings()?.gitConfigs?.[vault];
  check("配置写进 settings.json 的 gitConfigs", saved && saved.remote === bare && saved.branch === "main" && saved.autoMinutes === 0 && saved.push === true, JSON.stringify(saved));

  /* ── 主动提交（立即提交按钮） ── */
  await openDialogViaMore(page);
  await waitFor(async () => !(await page.locator(".kn-git-commit").isDisabled()));
  await page.click(".kn-git-commit");
  const firstToast = await waitToast(page, "已提交并推送");
  await waitIdle(page);
  check("点「立即提交」完成首次提交并推送", Boolean(firstToast), firstToast);
  check("首次提交自动初始化仓库并建 main 分支", existsSync(path.join(vault, ".git")) && git(vault, ["symbolic-ref", "--short", "HEAD"]) === "main");
  const tracked = git(vault, ["ls-files"]);
  check("只提交笔记，不包含 .kn/", tracked.includes("甲.md") && !tracked.includes(".kn"), tracked.replace(/\n/g, ","));
  check("仓库 .gitignore 已忽略 .kn/ 时提交仍成功（blog_1 回归）", tracked.includes(".gitignore") && !tracked.includes(".kn"), tracked.replace(/\n/g, ","));
  const bareLog = git(bare, ["log", "--all", "--format=%s"]);
  check("远程裸仓库收到提交", bareLog.includes("KN 手动提交"), bareLog);
  const afterFirst = await waitFor(async () => {
    const text = await page.locator(".kn-git-status-line").textContent();
    return text?.includes("工作区干净") ? text : null;
  }, 10000);
  check("对话框状态显示分支 main、工作区干净", Boolean(afterFirst) && afterFirst.includes("main"), afterFirst ?? "");

  /* ── 没有改动时不产生空提交 ── */
  await waitFor(async () => !(await page.locator(".kn-git-commit").isDisabled()));
  await page.click(".kn-git-commit");
  const emptyToast = await waitToast(page, "没有新改动");
  await waitIdle(page);
  check("无改动提交给出提示（配了远程仍会推送）", Boolean(emptyToast), emptyToast);
  check("提交数仍是 1", git(vault, ["rev-list", "--count", "HEAD"]) === "1");

  /* ── 切分支并提交新改动 ── */
  writeFileSync(note, "# 版本管理验收\n\n第一版。\n\n改了第二版。\n", "utf8");
  await fillForm(page, { branch: "dev" });
  await page.click(".kn-git-commit");
  const devToast = await waitToast(page, "（dev）");
  await waitIdle(page);
  check("在配置的分支 dev 上提交", Boolean(devToast) && git(vault, ["symbolic-ref", "--short", "HEAD"]) === "dev", devToast);
  check("远程收到 dev 分支", git(bare, ["branch", "--list", "dev"]).includes("dev"));
  await closeDialog(page);

  /* ── 自动提交：间隔到了由定时检查触发 ── */
  await page.evaluate(() => window.__kn.setGitConfig(window.__kn.getState().vault, { remote: "", branch: "dev", autoMinutes: 1, push: false }));
  writeFileSync(note, "# 版本管理验收\n\n第一版。\n\n改了第二版。\n\n自动提交这一版。\n", "utf8");
  const early = await page.evaluate(() => window.__kn.checkAutoCommit(Date.now() + 10_000));
  const dueNow = await page.evaluate(() => window.__kn.checkAutoCommit(Date.now() + 61_000));
  check("未到 1 分钟不触发，满 1 分钟触发", early === false && dueNow === true, `early=${early} due=${dueNow}`);
  // 等提示变成新的一条（上一轮 dev 提交的「已提交」还挂在屏幕上），并等自动提交真正落库。
  const autoToast = await waitFor(async () => {
    const text = await toastText(page);
    return text && text.includes("已提交") && text !== devToast ? text : null;
  }, 12000);
  const autoLog = await waitFor(async () => {
    const entries = await debugLog(page);
    return entries.find((e) => e.what === "git-commit" && e.detail.includes('"auto":true')) ?? null;
  }, 20000);
  await waitIdle(page);
  check("自动提交写出提交并提示", Boolean(autoToast) && Boolean(autoLog), autoToast ?? "");
  const subjects = git(vault, ["log", "--format=%s"]).split("\n");
  check("仓库里是 KN 自动提交说明", subjects[0]?.startsWith("KN 自动提交 · "), subjects[0] ?? "");
  const again = await page.evaluate(() => window.__kn.checkAutoCommit(Date.now() + 10_000));
  check("刚提交过不重复触发", again === false);

  /* ── 关闭自动提交后永不触发 ── */
  await page.evaluate(() => window.__kn.setGitConfig(window.__kn.getState().vault, { remote: "", branch: "dev", autoMinutes: 0, push: false }));
  const off = await page.evaluate(() => window.__kn.checkAutoCommit(Date.now() + 10_000_000));
  check("间隔 0 时定时检查不触发", off === false);

  /* ── 推送失败：提交成功但要说明失败 ── */
  await openDialogViaMore(page);
  const missingRemote = path.join(samples, "git-remote-missing.git");
  rmSync(missingRemote, { recursive: true, force: true });
  await fillForm(page, { remote: missingRemote, branch: "dev", minutes: 0, push: true });
  writeFileSync(note, "# 版本管理验收\n\n推送失败这一版。\n", "utf8");
  await page.click(".kn-git-commit");
  const failToast = await waitToast(page, "但推送失败", 20000);
  await waitIdle(page);
  check("推送失败时提交保留并提示失败原因", Boolean(failToast), failToast ?? "");
  await closeDialog(page);

  /* ── 默认折叠的对话框入口也存在：空间菜单 ── */
  await page.evaluate(() => window.__kn.toggleSidebar());
  await page.waitForSelector(".kn-space-head-more", { timeout: 5000 });
  await page.click(".kn-space-head-more");
  await page.waitForSelector(".kn-menu.kn-context-menu", { timeout: 5000 });
  const hasGit = await page.locator(".kn-menu.kn-context-menu .kn-menu-item", { hasText: "版本管理…" }).count();
  check("空间菜单也有「版本管理…」入口", hasGit > 0);
  await page.keyboard.press("Escape");

  check("没有控制台错误", consoleErrors.length === 0, consoleErrors.join(" | "));
  writeFileSync(
    path.join(reports, "git-accept.json"),
    JSON.stringify({ when: new Date().toISOString(), results, vault, bare }, null, 2),
    "utf8",
  );
} catch (err) {
  check("验收过程没有抛错", false, String(err?.stack ?? err));
  writeFileSync(
    path.join(reports, "git-accept.json"),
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
  }
  if (process.env.KEEP_VAULT !== "1") {
    rmSync(vault, { recursive: true, force: true });
    rmSync(bare, { recursive: true, force: true });
  }
  const passed = results.filter((r) => r.ok).length;
  console.log(`\ngit-accept：通过 ${passed}/${results.length}`);
  process.exit(passed === results.length ? 0 : 1);
}
