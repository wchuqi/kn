#!/usr/bin/env node
// 调试用：带远程调试端口启动 kn.exe，打印页面加载情况与控制台输出。
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const app = spawn(path.join(root, "src-tauri", "target", "debug", "kn.exe"), [], {
  cwd: path.join(root, "src-tauri"),
  env: {
    ...process.env,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=9222",
  },
  stdio: "ignore",
});

let browser;
try {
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
  console.log("pages:", context.pages().map((p) => p.url()));
  const page = context.pages()[0];
  page.on("console", (msg) => console.log(`[console.${msg.type()}]`, msg.text()));
  page.on("pageerror", (err) => console.log("[pageerror]", String(err)));
  page.on("requestfailed", (req) =>
    console.log("[requestfailed]", req.url(), req.failure()?.errorText),
  );
  for (let i = 0; i < 15; i += 1) {
    await sleep(1000);
    const info = await page
      .evaluate(() => ({
        url: location.href,
        kn: typeof window.__kn,
        ready: window.__kn?.ready ?? null,
        phase: window.__kn?.getState?.().phase ?? null,
        title: document.title,
        body: document.body.innerText.slice(0, 120),
      }))
      .catch((err) => ({ error: String(err) }));
    console.log(i + 1, JSON.stringify(info));
    if (info.ready === true) break;
  }
} finally {
  try {
    await browser?.close();
  } catch {
    /* 忽略 */
  }
  app.kill();
}
