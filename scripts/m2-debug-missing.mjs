#!/usr/bin/env node
// 调试用：复现「点击缺失链接新建笔记 → 等一会儿 → 输入 [[ 补全 → 回车」之后文件为空的问题，
// 并打印应用里的事件记录（提示、保存、外部改动、重新载入），用来判断是哪一步把内容丢了。
// 用法：node scripts/m2-debug-missing.mjs            默认等待 4500 ms（超过自写窗口 3 s）
//       WAIT=300 node scripts/m2-debug-missing.mjs    自定义等待
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const givenVault = process.env.VAULT ? path.resolve(process.env.VAULT) : null;
const vault = givenVault ?? path.join(root, "samples", "m2-debug-vault");
// 调试绝不动用户真实设置：没给 KN_CONFIG_DIR 就隔离到系统临时目录，启动的 exe 也继承它。
if (!process.env.KN_CONFIG_DIR) {
  process.env.KN_CONFIG_DIR = path.join(os.tmpdir(), "kn-accept", "m2-debug-missing");
}
const settingsFile = path.join(process.env.KN_CONFIG_DIR, "settings.json");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const WAIT = Number(process.env.WAIT ?? 4500);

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
      loaded: window.__kn.loadedPath(),
      switching: window.__kn.isSwitching(),
      toast: s.toast ?? null,
      suggest: s.suggest
        ? { query: s.suggest.query, active: s.suggest.active, items: s.suggest.items.length }
        : null,
      notes: s.notes.length,
    };
  });

async function dumpLog(page, label) {
  const log = await page.evaluate(() => window.__kn.debugLog());
  const t0 = log.length > 0 ? log[0].t : Date.now();
  console.log(`\n── 事件记录（${label}，共 ${log.length} 条，时间相对首条）──`);
  for (const entry of log) {
    console.log(`  +${String(entry.t - t0).padStart(6)} ms  ${entry.what}  ${entry.detail}`);
  }
}

async function waitLoaded(page, suffix) {
  await page.waitForFunction(
    (s) => {
      const st = window.__kn.getState();
      return (
        Boolean(st.active?.replace(/\\/g, "/").endsWith(s)) &&
        window.__kn.loadedPath() === st.active &&
        !window.__kn.isSwitching()
      );
    },
    suffix,
    { timeout: 10000 },
  );
}

async function openBySwitch(page, query, suffix) {
  await page.keyboard.press("Control+O");
  await page.waitForSelector(".kn-palette-input input", { timeout: 5000 });
  await page.keyboard.type(query);
  await page.waitForFunction(
    (name) => {
      const active = document.querySelector(".kn-palette-item.is-active");
      return Boolean(active && active.innerText.replace(/\s+/g, " ").includes(name));
    },
    query,
    { timeout: 8000 },
  );
  await page.keyboard.press("Enter");
  await waitLoaded(page, suffix);
}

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
  const page =
    context.pages().find((p) => p.url().includes("localhost:1420")) ?? context.pages()[0];
  page.on("console", (msg) => {
    if (msg.type() === "error" || msg.type() === "warning") {
      console.log(`[console.${msg.type()}]`, msg.text());
    }
  });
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

  await openBySwitch(page, "首页", "首页.md");
  await page
    .locator("#kn-editor .kn-wikilink.is-missing")
    .first()
    .waitFor({ timeout: 8000 });
  await page.locator("#kn-editor .kn-wikilink.is-missing").click();
  await waitLoaded(page, "还没写的笔记.md");
  console.log("新建后：", JSON.stringify(await state(page)));

  console.log(`等待 ${WAIT} ms（自写窗口是 3000 ms）`);
  await sleep(WAIT);

  await page.click("#kn-editor .ProseMirror");
  await page.keyboard.type("[[被链接");
  await page.waitForSelector(".kn-suggest", { timeout: 5000 });
  console.log("补全弹出：", JSON.stringify(await state(page)));

  await page.keyboard.press("Enter");
  await sleep(300);
  console.log("回车后：", JSON.stringify(await state(page)));
  console.log("编辑器内容：", JSON.stringify(await page.evaluate(() => window.__kn.getMarkdown())));

  await page.evaluate(() => window.__kn.flush());
  await sleep(300);
  const created = path.join(vault, "还没写的笔记.md");
  console.log(
    "文件：",
    JSON.stringify(fs.existsSync(created) ? fs.readFileSync(created, "utf8") : "<不存在>"),
  );

  await dumpLog(page, "全程");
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
