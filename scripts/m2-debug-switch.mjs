#!/usr/bin/env node
// 调试用：在只有 4 篇笔记的小库上复现「快速切换（Ctrl+O）」，打印候选、状态与控制台输出。
// 用法：node scripts/m2-debug-switch.mjs            在自建的 4 篇小库上复现
//       VAULT=samples/m2-vault node scripts/m2-debug-switch.mjs   在已有的库上复现（先用 BUILD_ONLY=1 生成）
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const givenVault = process.env.VAULT ? path.resolve(process.env.VAULT) : null;
const vault = givenVault ?? path.join(root, "samples", "m2-debug-vault");
// 调试绝不动用户真实设置：没给 KN_CONFIG_DIR 就隔离到系统临时目录，启动的 exe 也继承它。
if (!process.env.KN_CONFIG_DIR) {
  process.env.KN_CONFIG_DIR = path.join(os.tmpdir(), "kn-accept", "m2-debug-switch");
}
const settingsFile = path.join(process.env.KN_CONFIG_DIR, "settings.json");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const flat = (text) => text.replace(/\s+/g, " ").trim();

const NOTES = {
  "首页.md":
    "---\ntitle: 首页\ntags: [测试, 记忆]\n---\n\n# 首页\n\n这里链接到 [[目标/被链接的笔记|被链接的笔记]]，还有一个不存在的 [[还没写的笔记]]。\n",
  "目标/被链接的笔记.md": "# 被链接的笔记\n\n这是目标笔记，里面有一个独特的词：紫貂七号。\n",
  "来源/引用者.md": "# 引用者\n\n引用者提到了 [[首页]]，上下文里有独特的词：青鸾九号。\n",
  "标签/带标签的笔记.md":
    "---\ntags:\n  - 测试\n  - 归档\n---\n\n# 带标签的笔记\n\n正文里的标签 #复习。\n",
};

async function buildVault() {
  await fsp.rm(vault, { recursive: true, force: true });
  for (const [rel, content] of Object.entries(NOTES)) {
    const file = path.join(vault, rel);
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, content, "utf8");
  }
}

const state = (page) =>
  page.evaluate(() => {
    const s = window.__kn.getState();
    return {
      active: s.active,
      loadedPath: s.loadedPath,
      phase: s.phase,
      palette: s.palette ?? null,
      tabs: (s.tabs ?? []).map((t) => t.path),
    };
  });

const paletteInfo = (page) =>
  page.evaluate(() => {
    const root = document.querySelector(".kn-palette");
    const input = document.querySelector(".kn-palette-input input");
    return {
      present: Boolean(root),
      classes: root ? root.className : null,
      inputValue: input ? input.value : null,
      focused: document.activeElement === input,
      items: Array.from(document.querySelectorAll(".kn-palette-item")).map((el) => ({
        text: el.innerText.replace(/\s+/g, " ").trim(),
        active: el.classList.contains("is-active"),
      })),
      footer: document.querySelector(".kn-palette-footer")?.innerText.replace(/\s+/g, " ").trim(),
    };
  });

let app = null;
let browser = null;
try {
  if (!givenVault) await buildVault();
  await fsp.mkdir(path.dirname(settingsFile), { recursive: true });
  await fsp.writeFile(settingsFile, JSON.stringify({ lastVault: null, recent: [] }), "utf8");

  app = spawn(path.join(root, "src-tauri", "target", "debug", "kn.exe"), [], {
    cwd: path.join(root, "src-tauri"),
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=9222" },
    stdio: "ignore",
  });
  for (let i = 0; i < 100; i += 1) {
    try {
      await fetch("http://127.0.0.1:9222/json/version");
      break;
    } catch {
      await sleep(100);
    }
  }
  browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
  const context = browser.contexts()[0];
  const page = context.pages().find((p) => p.url().includes("localhost:1420")) ?? context.pages()[0];
  page.on("console", (msg) => console.log(`[console.${msg.type()}]`, msg.text()));
  page.on("pageerror", (err) => console.log("[pageerror]", String(err)));

  await page.waitForFunction(() => Boolean(window.__kn), null, { timeout: 30000 });
  await page.evaluate(() => window.__kn.ready);
  await page.evaluate(async (v) => {
    await window.__kn.openVaultAt(v);
    for (let i = 0; i < 300; i += 1) {
      const s = window.__kn.getState();
      if (s.phase === "ready" && s.indexStatus?.ready) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }, vault);
  console.log("库已打开：", JSON.stringify(await state(page)));

  async function trySwitch(label, query) {
    console.log(`\n── ${label} ──`);
    await page.keyboard.press("Control+O");
    await page.waitForSelector(".kn-palette-input input", { timeout: 5000 });
    console.log("打开后：", JSON.stringify(await paletteInfo(page)));
    await page.keyboard.type(query);
    await sleep(800);
    console.log("输入后：", JSON.stringify(await paletteInfo(page)));
    await page.keyboard.press("Enter");
    await sleep(1500);
    console.log("回车后：", JSON.stringify(await paletteInfo(page)));
    console.log("状态：", JSON.stringify(await state(page)));
  }

  await trySwitch("A：直接快速切换", "带标签");

  await page.keyboard.press("Control+Shift+F");
  await page.waitForSelector(".kn-palette-input input", { timeout: 5000 });
  await page.keyboard.type("紫貂七号");
  await page.waitForSelector(".kn-palette-item", { timeout: 8000 });
  await page.keyboard.press("Enter");
  await sleep(1500);
  console.log("\n搜索命中打开后：", JSON.stringify(await state(page)));
  console.log("选中：", JSON.stringify(await page.evaluate(() => window.getSelection()?.toString() ?? "")));

  await trySwitch("B：搜索命中之后再快速切换", "带标签");
} catch (err) {
  console.log("调试脚本出错：", err);
} finally {
  try {
    await browser?.close();
  } catch {
    /* 忽略 */
  }
  app?.kill();
  if (!givenVault) await fsp.rm(vault, { recursive: true, force: true });
}
