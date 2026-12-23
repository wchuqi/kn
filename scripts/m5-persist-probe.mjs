// 探针：查「重启后专注/打字机/列宽」为什么对不上。
// 两个阶段都要在 tauri dev 已启动、9223 可连时跑：
//   node scripts/m5-persist-probe.mjs write   —— 打开库、切三个开关再切回来、读设置文件
//   node scripts/m5-persist-probe.mjs check   —— 重启后读设置文件和运行时状态
import { chromium } from "playwright-core";
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const phase = process.argv[2] ?? "write";
const vault = "D:\\kn\\samples\\m5-persist-vault";
const settingsPath = join(homedir(), "AppData", "Roaming", "dev.kn.app", "settings.json");

const disk = () => {
  try {
    return readFileSync(settingsPath, "utf8");
  } catch (err) {
    return `<读不到：${err.message}>`;
  }
};

const browser = await chromium.connectOverCDP("http://127.0.0.1:9223");
const page = browser.contexts()[0].pages().find((p) => p.url().startsWith("http://localhost:1420"))
  ?? browser.contexts()[0].pages()[0];
await page.waitForFunction(() => window.__kn, null, { timeout: 60000 });
await page.evaluate(() => window.__kn.ready);

if (phase === "write") {
  await page.evaluate((v) => window.__kn.openVaultAt(v), vault);
  await page.waitForFunction(() => window.__kn.getState().vault != null, null, { timeout: 30000 });
  console.log("打开库前磁盘：", disk());
  await page.evaluate(() => window.__kn.toggleFocusMode());
  await new Promise((r) => setTimeout(r, 200));
  console.log("开专注后磁盘：", disk());
  await page.evaluate(() => window.__kn.toggleTypewriter());
  await new Promise((r) => setTimeout(r, 200));
  console.log("开打字机后磁盘：", disk());
  await page.evaluate(() => window.__kn.setEditorWidth("wide"));
  await new Promise((r) => setTimeout(r, 200));
  console.log("切宽后磁盘：", disk());
  const snap = await page.evaluate(() => {
    const s = window.__kn.getState();
    return { focus: s.focusMode, typewriter: s.typewriter, width: s.editorWidth };
  });
  console.log("运行时：", JSON.stringify(snap));
  writeFileSync("samples/reports/m5-persist-expected.json", JSON.stringify(snap, null, 2));
} else {
  const settings = await page.evaluate(() => {
    const s = window.__kn.getState();
    return { focus: s.focusMode, typewriter: s.typewriter, width: s.editorWidth };
  });
  console.log("重启后磁盘：", disk());
  console.log("重启后运行时：", JSON.stringify(settings));
  const expected = JSON.parse(readFileSync("samples/reports/m5-persist-expected.json", "utf8"));
  const ok =
    settings.focus === expected.focus &&
    settings.typewriter === expected.typewriter &&
    settings.width === expected.width;
  console.log(ok ? "一致" : `不一致：期望 ${JSON.stringify(expected)}`);
}

await browser.close();
