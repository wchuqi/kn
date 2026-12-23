/**
 * 空间主题截图：把每个空间色在真实窗口里各截一张，深浅两套都留一份，
 * 归档到 `samples/reports/space-*.png`，人眼比对 + 当成这轮改动的证据。
 *
 * 用法：
 *   终端 A：pnpm dev（Vite，1420 端口）
 *   终端 B：node scripts/space-shots.mjs
 *
 * 环境变量：
 *   KN_SPACE_SHOTS=<id,id>   只截指定预设（预设 id 见 src/lib/spaceTheme.ts）
 *   KN_SPACE_DOC=<文件名>    截哪篇笔记（默认 混排.md，来自 samples/perf-work-vault）
 *   KN_SPACE_CDP_PORT        调试端口，默认 9225
 *   KN_SPACE_NO_DARK=1       不截深色那一组
 */
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { SPACE_PRESETS } from "../src/lib/spaceTheme.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const exe = path.join(root, "src-tauri", "target", "debug", "kn.exe");
const vault = path.join(root, "samples", "perf-work-vault");
const doc = process.env.KN_SPACE_DOC ?? "混排.md";
const reports = path.join(root, "samples", "reports");
const cdpPort = process.env.KN_SPACE_CDP_PORT ?? "9225";
const cdp = `http://127.0.0.1:${cdpPort}`;
const appUrl = process.env.KN_APP_URL ?? "http://localhost:1420";
if (!process.env.KN_CONFIG_DIR) {
  process.env.KN_CONFIG_DIR = path.join(os.tmpdir(), "kn-accept", "space");
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function launch() {
  const child = spawn(exe, [], {
    cwd: path.join(root, "src-tauri"),
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${cdpPort}`,
      WEBVIEW2_USER_DATA_FOLDER: path.join(os.tmpdir(), "kn-space-webview"),
    },
    stdio: "ignore",
  });

  let browser = null;
  const deadline = Date.now() + 40000;
  while (!browser && Date.now() < deadline) {
    try {
      const res = await fetch(`${cdp}/json/version`);
      if (res.ok) browser = await chromium.connectOverCDP(cdp);
    } catch {
      /* 调试端口还没起来 */
    }
    if (!browser) await sleep(300);
  }
  if (!browser) throw new Error("连不上 WebView2 的调试端口");

  const context = browser.contexts()[0];
  let page = null;
  const pageDeadline = Date.now() + 30000;
  while (!page && Date.now() < pageDeadline) {
    for (const p of context.pages()) {
      if (p.url().startsWith(appUrl)) page = p;
    }
    if (!page) await sleep(200);
  }
  if (!page) throw new Error(`找不到应用页面（期望 ${appUrl}）`);
  page.on("console", (msg) => {
    if (msg.type() === "error") console.log(`  [console.error] ${msg.text()}`);
  });
  page.on("pageerror", (err) => console.log(`  [pageerror] ${String(err)}`));
  await page.waitForFunction(() => Boolean(window.__kn), null, { timeout: 30000 });
  await page.evaluate(() => window.__kn.ready);
  return { child, browser, page };
}

/** 截一张并回报当前 html 上的洗染状态，方便对照截图与设置。 */
async function shot(page, name) {
  const file = path.join(reports, `${name}.png`);
  await page.screenshot({ path: file });
  const info = await page.evaluate(() => {
    const root = document.documentElement;
    return {
      space: root.dataset.space ?? "(无)",
      dark: root.classList.contains("dark"),
      theme: window.__kn.spaceTheme(),
      wash: getComputedStyle(root).getPropertyValue("--kn-space-wash").trim().slice(0, 46),
    };
  });
  console.log(
    `  ${path.relative(root, file)}  space=${info.space} dark=${info.dark} ` +
      `colors=${info.theme.colors.join("/") || "无"} 浓度=${info.theme.intensity} 颗粒=${info.theme.noise}`,
  );
  return info;
}

const { child, browser, page } = await launch();
try {
  await mkdir(reports, { recursive: true });
  await page.evaluate((target) => window.__kn.openVaultAt(target), vault);
  await sleep(800);
  await page.evaluate((name) => window.__kn.openFile(name), doc);
  await sleep(1800);
  await page.evaluate(() => {
    if (!window.__kn.getState().sidebarOpen) window.__kn.toggleSidebar();
  });
  await sleep(500);

  const wanted = process.env.KN_SPACE_SHOTS
    ? new Set(process.env.KN_SPACE_SHOTS.split(",").map((id) => id.trim()))
    : null;
  const presets = SPACE_PRESETS.filter((preset) => !wanted || wanted.has(preset.id));

  console.log(`浅色：`);
  await page.evaluate(() => window.__kn.setTheme("light"));
  await sleep(400);
  for (const preset of presets) {
    await page.evaluate(
      (colors) => window.__kn.setSpace({ colors, intensity: 0.45, noise: 0.18, timeGradient: false }),
      preset.colors,
    );
    await sleep(450);
    await shot(page, `space-${preset.id}`);
  }

  if (process.env.KN_SPACE_NO_DARK !== "1") {
    console.log(`深色：`);
    await page.evaluate(() => window.__kn.setTheme("dark"));
    // 深色下挑一个有洗色的预设 + 时间梯度，顺带把这两项也留在证据里。
    const sample = presets.find((preset) => preset.colors.length) ?? presets[0];
    await page.evaluate(
      (colors) => window.__kn.setSpace({ colors, timeGradient: true, intensity: 0.55, noise: 0.18 }),
      sample.colors,
    );
    await sleep(450);
    await shot(page, `space-dark-${sample.id}-sun`);
  }
} finally {
  await browser.close().catch(() => undefined);
  child.kill();
}
