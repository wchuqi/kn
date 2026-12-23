#!/usr/bin/env node
// 快捷键设置验收：点键位录制 → 换键 → 冲突顺手清掉对方 → 清除 → Esc 取消 →
// 写进设置文件 → 重载后还在 → 恢复默认（第二期 A 项，PLAN §40）。
//
// 用法：先 `pnpm dev`（1420 端口），再 `node scripts/keymap-accept.mjs`。
// 环境变量：KEEP_VAULT=1 保留测试库；KN_CDP_PORT 换调试端口。
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { KEYMAP_ACTIONS, KEYMAP_GROUPS } from "../src/lib/keymap.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const vault = path.join(root, "samples", "keymap-vault");
const reports = path.join(root, "samples", "reports");
if (!process.env.KN_CONFIG_DIR) {
  process.env.KN_CONFIG_DIR = path.join(os.tmpdir(), "kn-accept", "keymap");
}
const EXE = path.join(root, "src-tauri", "target", "debug", "kn.exe");
const PORT = Number(process.env.KN_CDP_PORT ?? 9228);
const keepVault = process.env.KEEP_VAULT === "1";

const results = [];
const metrics = {};

function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail: String(detail) });
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const readSettingsFile = async () =>
  JSON.parse(await fsp.readFile(path.join(process.env.KN_CONFIG_DIR, "settings.json"), "utf8"));

async function buildVault() {
  await fsp.rm(vault, { recursive: true, force: true });
  await fsp.mkdir(path.join(vault, "目标"), { recursive: true });
  await fsp.writeFile(path.join(vault, "正文.md"), "# 快捷键验收\n\n正文一段。\n", "utf8");
  await fsp.writeFile(path.join(vault, "另一篇.md"), "# 另一篇\n\n第二篇。\n", "utf8");
  await fsp.writeFile(path.join(vault, "目标", "被链接的笔记.md"), "# 目标\n\n被链接。\n", "utf8");
}

const portUrl = () => `http://127.0.0.1:${PORT}/json/version`;

async function portOpen() {
  try {
    return (await fetch(portUrl())).ok;
  } catch {
    return false;
  }
}

async function waitForCdp() {
  for (let i = 0; i < 80; i++) {
    if (await portOpen()) return;
    await sleep(500);
  }
  throw new Error(`${PORT} 端口一直没有调试接口`);
}

async function launch() {
  const app = spawn(EXE, [], {
    cwd: path.join(root, "src-tauri"),
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}`,
      WEBVIEW2_USER_DATA_FOLDER: path.join(os.tmpdir(), "kn-keymap-webview"),
    },
    stdio: "ignore",
  });
  await waitForCdp();
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  const context = browser.contexts()[0];
  const page =
    context.pages().find((p) => p.url().includes("localhost:1420")) ?? context.pages()[0];
  const errors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(String(err)));
  await waitForReady(page);
  return { app, browser, page, errors };
}

async function waitForReady(page) {
  await page.waitForFunction(() => Boolean(window.__kn), null, { timeout: 30000 });
  await page.evaluate(() => window.__kn.ready);
}

const openVault = (page) =>
  page.evaluate(async (v) => {
    await window.__kn.openVaultAt(v);
    const t0 = performance.now();
    while (performance.now() - t0 < 120000) {
      const s = window.__kn.getState();
      if (s.phase === "ready" && s.indexStatus?.ready) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    return true;
  }, vault);

/** 面板里所有动作行：id → 显示键位 / 是否禁用 / 是否有固定标。 */
const readRows = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".kn-keymap-row")].map((row) => {
      const key = row.querySelector(".kn-keymap-key");
      return {
        id: row.dataset.action ?? "",
        key: key?.dataset.key ?? null,
        kbd: key ? key.querySelectorAll("kbd").length : 0,
        locked: Boolean(row.querySelector(".kn-keymap-lock")),
        disabled: key instanceof HTMLButtonElement ? key.disabled : false,
      };
    }),
  );

const readNote = (page) =>
  page.evaluate(() => document.querySelector(".kn-keymap-note")?.textContent?.trim() ?? "");

/** 点某一行的键位按钮，进入录制。 */
const startRecording = (page, actionId) =>
  page.evaluate((id) => {
    const btn = document.querySelector(`.kn-keymap-row[data-action="${id}"] .kn-keymap-key`);
    if (!(btn instanceof HTMLElement)) throw new Error(`找不到 ${id} 的键位按钮`);
    btn.click();
  }, actionId);

async function main() {
  await buildVault();
  const { app, browser, page, errors } = await launch();
  try {
    await openVault(page);
    await page.screenshot({ path: path.join(reports, "keymap-before.png") });

    // ── 打开设置页 ────────────────────────────────────────
    await page.evaluate(() => window.__kn.openKeymap());
    await page.waitForSelector(".kn-keymap .kn-keymap-list", { timeout: 8000 });
    await sleep(250);
    await page.screenshot({ path: path.join(reports, "keymap.png") });

    const groups = await page.evaluate(
      () => document.querySelectorAll(".kn-keymap-group").length,
    );
    let rows = await readRows(page);
    check(
      "设置页列全部动作，分四组",
      rows.length === KEYMAP_ACTIONS.length && groups === KEYMAP_GROUPS.length,
      `动作 ${rows.length}/${KEYMAP_ACTIONS.length}，分组 ${groups}/${KEYMAP_GROUPS.length}`,
    );

    const paletteRow = rows.find((row) => row.id === "palette");
    const saveRow = rows.find((row) => row.id === "save");
    check(
      "默认键位按段显示成键帽",
      paletteRow?.key === "Ctrl+P" && paletteRow?.kbd === 2,
      `命令面板=${paletteRow?.key}（${paletteRow?.kbd} 个键帽）`,
    );
    check(
      "固定键位标出来且点不动",
      saveRow?.locked === true && saveRow?.disabled === true && saveRow?.key === "Ctrl+S",
      `保存：固定=${saveRow?.locked} 禁用=${saveRow?.disabled} 键位=${saveRow?.key}`,
    );

    // ── 搜索过滤 ─────────────────────────────────────────
    await page.fill(".kn-keymap-search", "搜索");
    await sleep(200);
    const filtered = await readRows(page);
    check(
      "搜索框按动作名过滤",
      filtered.length === 1 && filtered[0].id === "search",
      `筛出 ${filtered.length} 行：${filtered.map((row) => row.id).join("/")}`,
    );
    await page.fill(".kn-keymap-search", "");
    await sleep(200);

    // ── 录制换键 ─────────────────────────────────────────
    await startRecording(page, "sidebar");
    const asking = await page.evaluate(
      () =>
        document
          .querySelector('.kn-keymap-row[data-action="sidebar"] .kn-keymap-asking')
          ?.textContent?.trim() ?? "",
    );
    check("点键位进入录制态，行上标出「按下新组合」", asking.includes("按下新组合"), `行上=${asking}`);
    await page.keyboard.press("Control+Shift+B");
    await sleep(250);
    rows = await readRows(page);
    const sidebarRow = rows.find((row) => row.id === "sidebar");
    check(
      "点键位后按新组合，当场改成新键位",
      sidebarRow?.key === "Ctrl+Shift+B" && sidebarRow?.kbd === 3,
      `侧栏=${sidebarRow?.key}（${sidebarRow?.kbd} 个键帽），提示：${await readNote(page)}`,
    );
    let settings = await readSettingsFile();
    check(
      "改完立刻写进设置文件",
      settings.keymap?.sidebar === "Ctrl+Shift+B",
      JSON.stringify(settings.keymap ?? {}),
    );

    // ── 新键真的触发动作 ──────────────────────────────────
    const before = await page.evaluate(() => window.__kn.getState().sidebarOpen);
    await page.evaluate(() => window.__kn.closeKeymap());
    await sleep(200);
    await page.keyboard.press("Control+Shift+B");
    await sleep(300);
    const after = await page.evaluate(() => window.__kn.getState().sidebarOpen);
    check(
      "新键位在界面里真的触发动作",
      before !== after,
      `侧栏 ${before} → ${after}（Ctrl+Shift+B）`,
    );
    await page.keyboard.press("Control+B");
    await sleep(200);
    const stillSidebar = await page.evaluate(() => window.__kn.getState().sidebarOpen);
    check("旧键位 Ctrl+B 已经不管侧栏了", stillSidebar === after, `现在 ${stillSidebar}`);

    // ── 冲突：绑到别人占着的键，对方被清掉 ─────────────────
    await page.evaluate(() => window.__kn.openKeymap());
    await page.waitForSelector(".kn-keymap .kn-keymap-list", { timeout: 8000 });
    await startRecording(page, "palette");
    await page.keyboard.press("Control+Shift+B");
    await sleep(250);
    rows = await readRows(page);
    const paletteAfter = rows.find((row) => row.id === "palette");
    const sidebarAfter = rows.find((row) => row.id === "sidebar");
    const note = await readNote(page);
    check(
      "绑到别人占着的键：新键生效、对方被清除并提示",
      paletteAfter?.key === "Ctrl+Shift+B" &&
        sidebarAfter?.key === "" &&
        note.includes("已清除"),
      `命令面板=${paletteAfter?.key}，侧栏=${sidebarAfter?.key || "未绑定"}，提示：${note}`,
    );

    // ── ⌫ 清除绑定 ───────────────────────────────────────
    await startRecording(page, "palette");
    await page.keyboard.press("Backspace");
    await sleep(250);
    rows = await readRows(page);
    check(
      "录制时按 ⌫ 清除绑定",
      rows.find((row) => row.id === "palette")?.key === "",
      `命令面板=${rows.find((row) => row.id === "palette")?.key || "未绑定"}`,
    );

    // ── Esc 取消录制，不关面板 ───────────────────────────
    await startRecording(page, "search");
    await page.keyboard.press("Escape");
    await sleep(200);
    const stillOpen = await page.evaluate(() => Boolean(document.querySelector(".kn-keymap")));
    rows = await readRows(page);
    check(
      "录制时按 Esc 只取消这次录制，面板还开着、键位没变",
      stillOpen && rows.find((row) => row.id === "search")?.key === "Ctrl+Shift+F",
      `面板在=${stillOpen}，搜索=${rows.find((row) => row.id === "search")?.key}`,
    );

    // ── 固定键与保留键都拒绝 ─────────────────────────────
    const fixed = await page.evaluate(() => window.__kn.bindKey("save", "Ctrl+Shift+S"));
    const reserved = await page.evaluate(() => window.__kn.bindKey("palette", "Ctrl+C"));
    check(
      "固定键位改不动、系统保留键绑不上，都带原因",
      fixed.ok === false &&
        Boolean(fixed.reason) &&
        reserved.ok === false &&
        Boolean(reserved.reason),
      `固定=${fixed.reason}；保留=${reserved.reason}`,
    );

    // ── 重载后还在 ───────────────────────────────────────
    await page.evaluate(() => window.__kn.bindKey("sidebar", "Ctrl+Shift+B"));
    await sleep(250);
    await page.evaluate(() => window.__kn.closeKeymap());
    await page.reload();
    await waitForReady(page);
    await openVault(page);
    const afterReload = await page.evaluate(() => window.__kn.keymap());
    check(
      "重载（等于重启）后键位还是改过的",
      afterReload.sidebar === "Ctrl+Shift+B" && afterReload.save === "Ctrl+S",
      `侧栏=${afterReload.sidebar}，保存=${afterReload.save}`,
    );

    // ── 恢复默认 ─────────────────────────────────────────
    await page.evaluate(() => window.__kn.resetKeymap());
    await sleep(250);
    const reset = await page.evaluate(() => window.__kn.keymap());
    settings = await readSettingsFile();
    check(
      "恢复默认：界面回到内置键位，设置文件里的覆盖清空",
      reset.sidebar === "Ctrl+B" &&
        reset.palette === "Ctrl+P" &&
        Object.keys(settings.keymap ?? {}).length === 0,
      `侧栏=${reset.sidebar}，文件=${JSON.stringify(settings.keymap ?? {})}`,
    );

    // ── 命令面板入口 ─────────────────────────────────────
    await page.evaluate(() => window.__kn.openPalette("command", "快捷键"));
    await page.waitForSelector(".kn-palette-item", { timeout: 8000 });
    await sleep(300);
    const firstItem = await page.evaluate(
      () => document.querySelector(".kn-palette-item .kn-palette-title")?.textContent?.trim() ?? "",
    );
    const paletteShot = await page.evaluate(() => {
      const item = [...document.querySelectorAll(".kn-palette-item")].find((node) =>
        node.textContent?.includes("快捷键"),
      );
      if (item instanceof HTMLElement) item.click();
      return true;
    });
    await sleep(300);
    const openedFromPalette = await page.evaluate(() =>
      Boolean(document.querySelector(".kn-keymap")),
    );
    check(
      "命令面板里能搜到「快捷键…」并打开设置页",
      firstItem.includes("快捷键") && paletteShot && openedFromPalette,
      `首项=${firstItem}，打开=${openedFromPalette}`,
    );

    check("控制台没有错误", errors.length === 0, errors.slice(0, 3).join(" | "));

    metrics.rows = rows;
    metrics.settingsKeymap = settings.keymap ?? {};
  } finally {
    await fsp.writeFile(
      path.join(reports, "keymap-report.json"),
      JSON.stringify({ when: new Date().toISOString(), results, metrics }, null, 2),
      "utf8",
    );
    const passed = results.filter((r) => r.ok).length;
    console.log("");
    console.log(`${passed}/${results.length} 通过，报告：samples/reports/keymap-report.json`);
    await browser.close().catch(() => {});
    app.kill();
    if (!keepVault) await fsp.rm(vault, { recursive: true, force: true }).catch(() => {});
    process.exit(passed === results.length ? 0 : 1);
  }
}

await main();
