/**
 * 临时探针：文件树默认收起且左边缘悬停不再浮出，空间坞独立常显；右边缘浮出仍在。
 *   终端 A：pnpm dev（1420 端口）
 *   终端 B：node scripts/sidebar-hover-probe.mjs
 * 验证完即删。
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const exe = path.join(root, "src-tauri", "target", "debug", "kn.exe");
const vault = path.join(root, "samples", "m1-vault");
const cdp = "http://127.0.0.1:9226";
// 探针绝不动用户真实设置：没给 KN_CONFIG_DIR 就隔离到系统临时目录，启动的 exe 也继承它。
if (!process.env.KN_CONFIG_DIR) {
  process.env.KN_CONFIG_DIR = path.join(os.tmpdir(), "kn-accept", "sidebar");
}
const settingsFile = path.join(process.env.KN_CONFIG_DIR, "settings.json");
const savedSettings = existsSync(settingsFile) ? readFileSync(settingsFile) : null;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
};

if (!existsSync(exe)) throw new Error("找不到 target/debug/kn.exe");
if (!(await fetch("http://127.0.0.1:1420/").then((r) => r.ok, () => false))) {
  throw new Error("先运行 pnpm dev");
}

const child = spawn(exe, [], {
  cwd: path.join(root, "src-tauri"),
  env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=9226" },
  stdio: "ignore",
});

let browser;
try {
  for (let i = 0; i < 100 && !browser; i += 1) {
    try {
      browser = await chromium.connectOverCDP(cdp);
    } catch {
      await sleep(300);
    }
  }
  if (!browser) throw new Error("调试端口没起来");
  const page =
    browser.contexts()[0].pages().find((p) => p.url().includes("localhost:1420")) ??
    browser.contexts()[0].pages()[0];
  const errors = [];
  page.on("console", (msg) => msg.type() === "error" && errors.push(msg.text()));
  page.on("pageerror", (err) => errors.push(String(err)));
  await page.waitForFunction(() => Boolean(window.__kn), null, { timeout: 60000 });
  await page.evaluate(() => window.__kn.ready);
  await page.setViewportSize({ width: 1400, height: 900 }).catch(() => {});

  const state = () => page.evaluate(() => window.__kn.getState());
  const mainWidth = () => page.evaluate(() => document.querySelector(".kn-main").getBoundingClientRect().width);
  const center = { x: 700, y: 450 };

  await page.evaluate((v) => window.__kn.openVaultAt(v).catch(() => {}), vault);
  await page.waitForFunction(
    () => {
      const s = window.__kn.getState();
      return s.phase === "ready" && s.vault;
    },
    null,
    { timeout: 15000 },
  );

  // 探针会改工作区，先回到「两栏都收起」再开始断言。
  if ((await state()).sidebarOpen) await page.click('button[aria-label="显示或隐藏侧栏"]');
  if ((await state()).rightOpen) await page.click('button[aria-label="显示或隐藏右侧面板"]');
  await sleep(300);

  /* 默认收起 */
  let s = await state();
  check("默认：文件树收起，不再有 sidebarPeek", s.sidebarOpen === false && !("sidebarPeek" in s));
  check("默认：右侧面板收起", s.rightOpen === false && s.rightPeek === false);
  check("默认：侧栏节点不渲染", (await page.locator(".kn-sidebar").count()) === 0);
  check("默认：右侧面板节点不渲染", (await page.locator(".kn-right").count()) === 0);
  check("默认：空间坞独立常显", (await page.locator(".kn-space-dock .kn-dock-dot").count()) === 3);
  const widthBefore = await mainWidth();

  /* 鼠标蹭左边缘：不再浮出文件树，空间坞仍在 */
  await page.mouse.move(0, 450);
  await sleep(350);
  s = await state();
  check("左边缘不再浮出文件树", s.sidebarOpen === false && (await page.locator(".kn-sidebar").count()) === 0);
  check("左边缘悬停时空间坞仍在", (await page.locator(".kn-space-dock .kn-dock-dot").count()) === 3);
  const widthAfterHover = await mainWidth();
  check("左边缘悬停时正文宽度不变", Math.abs(widthAfterHover - widthBefore) < 1, `${widthBefore} → ${widthAfterHover}`);
  await page.screenshot({ path: path.join(root, "samples", "reports", "sidebar-no-left-peek.png") });

  /* 鼠标移回正文 */
  await page.mouse.move(center.x, center.y, { steps: 10 });
  await sleep(200);
  check("移开后文件树仍收起", (await page.locator(".kn-sidebar").count()) === 0);

  /* 鼠标蹭右边缘 */
  const box = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
  await page.mouse.move(box.w - 1, 450);
  const rightPeeked = await page
    .waitForSelector(".kn-right-slot.is-peek", { timeout: 3000 })
    .then(() => true, () => false);
  check("右边缘浮出右侧面板", rightPeeked);
  s = await state();
  check("右侧浮出不落盘", s.rightPeek === true && s.rightOpen === false);
  check("浮出时正文宽度不变（右）", Math.abs((await mainWidth()) - widthBefore) < 1);
  await page.screenshot({ path: path.join(root, "samples", "reports", "sidebar-peek-right.png") });
  await page.mouse.move(center.x, center.y);
  await page
    .waitForFunction(() => window.__kn.getState().rightPeek === false, null, { timeout: 3000 })
    .catch(() => {});

  /* 标题栏按钮：固定展开 / 收起 */
  await page.click('button[aria-label="显示或隐藏侧栏"]');
  s = await state();
  check("按钮展开后侧栏固定显示", s.sidebarOpen === true);
  check("固定展开后不是浮层", (await page.locator(".kn-sidebar-slot.is-peek").count()) === 0);
  check("固定展开后分隔条在", (await page.locator(".kn-splitter").count()) > 0);
  check("展开后空间坞仍只有一份", (await page.locator(".kn-space-dock .kn-sidebar-dock").count()) === 1 && (await page.locator(".kn-sidebar .kn-sidebar-dock").count()) === 0);

  /* 重启后记住固定展开 */
  const before = (await state()).sidebarWidth;
  await page.evaluate(() => window.__kn.flush && window.__kn.flush());
  await sleep(400);

  await page.click('button[aria-label="显示或隐藏侧栏"]');
  s = await state();
  check("再点一次收起", s.sidebarOpen === false);

  await page.click('button[aria-label="显示或隐藏右侧面板"]');
  s = await state();
  check("右侧面板按钮固定展开", s.rightOpen === true);
  await page.click('button[aria-label="显示或隐藏右侧面板"]');
  s = await state();
  check("右侧面板再点收起", s.rightOpen === false);

  check("控制台无错误", errors.length === 0, errors.slice(0, 3).join(" | "));

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} 通过`);
  process.exitCode = failed.length === 0 ? 0 : 1;
} finally {
  await browser?.close().catch(() => {});
  child.kill();
  if (savedSettings) writeFileSync(settingsFile, savedSettings);
  else rmSync(settingsFile, { force: true });
}
