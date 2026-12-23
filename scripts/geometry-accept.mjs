#!/usr/bin/env node
// 几何验收：侧栏节奏与浮层圆角按 ArcMD §4.4 的数值表（PLAN §39）。
//
// 用法：先 `pnpm dev`（1420 端口），再 `node scripts/geometry-accept.mjs`。
// 环境变量：KEEP_VAULT=1 保留测试库；KN_CDP_PORT 换调试端口；ONLY_PROBE=1 只打印实测值。
//
// 数值表（ArcMD-调研与借鉴.md §4.4）与 KN 的对应关系：
//   侧栏行高 28–30 px        → .kn-tree-row 高度
//   行间距 2 px              → 相邻两行的节距 = 行高 + 2
//   左右内边距 10 px         → .kn-tree-row 的 padding-left / padding-right（首层）
//   圆角族 5/6/8/10/12 px    → 全应用圆角只允许这一族（外加浮层 26、圆形 50%、胶囊 999）
//   Space 圆点 30×30 r8      → 外观面板里的 .kn-space-swatch
//   Space 头高 36 r12        → 侧栏 .kn-space-head（ArcMD internal/app/sidebar.go:1674）
//   "已修改"点 6×6 r3 强调色 → 文件树活动行上的 .kn-dot
//   命令面板 26px 圆角 → .kn-palette 卡片（统一查询、kind 字列、无页脚）
//   无标签页、无底部状态栏   → 与 ArcMD 骨架一致（ArcMD internal/app/view.go:950-1005）
//   玻璃窗口卡片             → html.kn-glass 下 .kn-main 的 10px 圆角 + 1px 边 + 阴影（PLAN §51）
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const vault = path.join(root, "samples", "geometry-vault");
const reports = path.join(root, "samples", "reports");
const explicitConfigDir = Boolean(process.env.KN_CONFIG_DIR);
if (!process.env.KN_CONFIG_DIR) {
  process.env.KN_CONFIG_DIR = path.join(os.tmpdir(), "kn-accept", "geometry");
}
const EXE = path.join(root, "src-tauri", "target", "debug", "kn.exe");
const PORT = Number(process.env.KN_CDP_PORT ?? 9227);
const keepVault = process.env.KEEP_VAULT === "1";
const probeOnly = process.env.ONLY_PROBE === "1";

/** §4.4 的圆角族；玻璃窗口的主区卡片也是 10（ArcMD internal/app/view.go:734，见 PLAN §51）；
 *  首页文件夹卡的 14 天柱状图是 2（internal/app/spacehome.go:1943，见 PLAN §54）。 */
// 圆角族：0 / 3 / 5 / 6 / 8 / 10 / 12（ArcMD-调研与借鉴 §4.4），2（文件夹卡的柱状图，
// internal/app/spacehome.go:1943）、7（命令面板的行与选中胶囊，internal/app/palette.go:1070/1091）、
// 16（玻璃卡片、文件夹卡）、26（浮层）。
const RADIUS_FAMILY = [0, 2, 3, 5, 6, 7, 8, 10, 12, 16, 26];
const RADIUS_KEYWORDS = new Set(["50%", "999px", "9999px"]);

const results = [];
const metrics = {};

function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail: String(detail) });
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function buildVault() {
  await fsp.rm(vault, { recursive: true, force: true });
  await fsp.mkdir(path.join(vault, "子目录"), { recursive: true });
  await fsp.writeFile(
    path.join(vault, "正文.md"),
    "# 几何验收\n\n第一段。\n\n## 小节\n\n第二段。\n",
    "utf8",
  );
  await fsp.writeFile(path.join(vault, "子目录", "嵌套.md"), "# 嵌套\n\n内容。\n", "utf8");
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
      WEBVIEW2_USER_DATA_FOLDER: path.join(os.tmpdir(), "kn-geometry-webview"),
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
  await page.waitForFunction(() => Boolean(window.__kn), null, { timeout: 30000 });
  await page.evaluate(() => window.__kn.ready);
  return { app, browser, page, errors };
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

/** 收集页面里所有族外圆角（排除隐藏元素与伪元素）。 */
const radiusSweep = (page) =>
  page.evaluate(({ family, keywords }) => {
    const offenders = [];
    const seen = new Set();
    for (const el of document.querySelectorAll("body *")) {
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") continue;
      // 数学虚拟键盘（MathLive）自带的控件不归我们管，跳过。
      if (el.closest('math-field, [class*="ML__"], [class*="operation-item"]')) continue;
      const raw = cs.borderRadius;
      if (!raw || raw === "0px") continue;
      for (const part of raw.split("/")[0].split(" ")) {
        const value = part.trim();
        if (!value || value === "0px" || keywords.includes(value)) continue;
        const num = Number.parseFloat(value);
        if (keywords.some((k) => k === value)) continue;
        if (Number.isFinite(num) && family.includes(Math.round(num)) && value.endsWith("px") && Math.abs(num - Math.round(num)) < 0.01) {
          continue;
        }
        const key = `${value}@${el.className || el.tagName}`;
        if (seen.has(key)) continue;
        seen.add(key);
        offenders.push({
          value,
          selector: `${el.tagName.toLowerCase()}${el.className ? `.${String(el.className).split(" ").join(".")}` : ""}`.slice(0, 120),
        });
      }
    }
    return offenders;
  }, { family: RADIUS_FAMILY, keywords: [...RADIUS_KEYWORDS] });

/** 侧栏与状态栏的实时几何。 */
const readChrome = (page) =>
  page.evaluate(() => {
    const num = (v) => Math.round(Number.parseFloat(v) * 100) / 100;
    const info = (el) => {
      if (!el) return null;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return {
        w: num(r.width),
        h: num(r.height),
        top: num(r.top),
        paddingLeft: num(cs.paddingLeft),
        paddingRight: num(cs.paddingRight),
        radius: cs.borderRadius,
        fontSize: num(cs.fontSize),
      };
    };
    const rows = [...document.querySelectorAll(".kn-tree-row")];
    const dots = [...document.querySelectorAll(".kn-dot")].map((el) => {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return {
        w: num(r.width),
        h: num(r.height),
        radius: cs.borderRadius,
        background: cs.backgroundColor,
      };
    });
    return {
      rowCount: rows.length,
      firstRow: info(rows[0]),
      secondRow: info(rows[1]),
      pinPresent: Boolean(document.querySelector(".kn-pin-card, .kn-sidebar-pin, .kn-sidebar-tools")),
      spaceHead: info(document.querySelector(".kn-space-head")),
      sidockDot: info(document.querySelector(".kn-dock-dot")),
      statusbarPresent: Boolean(document.querySelector(".kn-statusbar")),
      tabsPresent: Boolean(document.querySelector(".kn-tabs, .kn-tab")),
      dots,
      tabs: window.__kn.getState().tabs.map((t) => ({ title: t.title, dirty: t.dirty })),
      markdownTail: window.__kn.getMarkdown().slice(-16),
      dotCount: document.querySelectorAll(".kn-dot").length,
      editorOpen: Boolean(document.querySelector(".kn-editor .milkdown .ProseMirror")),
    };
  });

/** 外观面板里的空间圆点。 */
const readSwatch = (page) =>
  page.evaluate(() => {
    const el = document.querySelector(".kn-space-swatch");
    if (!el) return null;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return {
      w: Math.round(r.width * 100) / 100,
      h: Math.round(r.height * 100) / 100,
      radius: cs.borderRadius,
    };
  });

/** 命令面板卡片与页脚。 */
const readPalette = (page) =>
  page.evaluate(() => {
    const card =
      document.querySelector(".kn-palette") ??
      document.querySelector(".kn-palette-card") ??
      document.querySelector('[role="dialog"]');
    const footer = document.querySelector(".kn-palette-footer");
    const keys = document.querySelector(".kn-palette-keys");
    const cs = card ? getComputedStyle(card) : null;
    const fr = footer?.getBoundingClientRect();
    const kr = keys ? getComputedStyle(keys) : null;
    const pill = document.querySelector(".kn-palette-pill");
    const kind = document.querySelector(".kn-palette-kind");
    const row = document.querySelector(".kn-palette-item.is-active") ?? document.querySelector(".kn-palette-item");
    const input = document.querySelector(".kn-palette-input input");
    const list = document.querySelector(".kn-palette-list");
    return {
      cardClass: card?.className ?? null,
      radius: cs?.borderRadius ?? null,
      animationDuration: cs?.animationDuration ?? null,
      animationTiming: cs?.animationTimingFunction ?? null,
      width: card ? Math.round(card.getBoundingClientRect().width) : null,
      footer: Boolean(footer),
      modeTabs: document.querySelectorAll(".kn-palette-mode").length,
      keyCaps: document.querySelectorAll(".kn-palette-keys kbd").length,
      pill: pill
        ? {
            radius: getComputedStyle(pill).borderRadius,
            transition: getComputedStyle(pill).transitionDuration.split(",")[0].trim(),
            // 胶囊是用 transform 平移的，offsetTop 恒为 0，得按渲染位置量。
            top: list
              ? Math.round((pill.getBoundingClientRect().top - list.getBoundingClientRect().top) * 100) / 100
              : null,
            height: Math.round(pill.offsetHeight * 100) / 100,
          }
        : null,
      kind: kind ? { width: getComputedStyle(kind).width, fontSize: getComputedStyle(kind).fontSize } : null,
      activeRow: row
        ? {
            padding: getComputedStyle(row).padding,
            top: list
              ? Math.round((row.getBoundingClientRect().top - list.getBoundingClientRect().top) * 100) / 100
              : null,
            height: Math.round(row.offsetHeight * 100) / 100,
          }
        : null,
      input: input ? { fontSize: getComputedStyle(input).fontSize } : null,
      listMax: list ? getComputedStyle(list).maxHeight : null,
    };
  });

/** 玻璃窗口：应用留白、面板间距、主区圆角与描边、标题栏背景。 */
async function readGlass(page) {
  return page.evaluate(() => {
    const cs = (sel) => {
      const el = document.querySelector(sel);
      return el ? getComputedStyle(el) : null;
    };
    const app = cs(".kn-app");
    const main = cs(".kn-main");
    const title = cs(".kn-titlebar");
    return {
      on: document.documentElement.classList.contains("kn-glass"),
      padding: app ? Number.parseFloat(app.paddingLeft) : null,
      gap: app ? Number.parseFloat(app.rowGap) : null,
      radius: main ? main.borderTopLeftRadius : null,
      borderWidth: main ? main.borderTopWidth : null,
      titleBg: title ? title.backgroundColor : null,
      statusbarPresent: Boolean(document.querySelector(".kn-statusbar")),
    };
  });
}

async function main() {
  if (!explicitConfigDir) {
    // 每次从干净配置开始量默认态：否则上一轮留下的 settings.json（例如 space 无）
    // 会让「空间主题下主区 10 px」这类默认态检查测不到。
    await fsp.rm(process.env.KN_CONFIG_DIR, { recursive: true, force: true });
    await fsp.mkdir(process.env.KN_CONFIG_DIR, { recursive: true });
  }
  await buildVault();
  await fsp.mkdir(reports, { recursive: true });
  const { app, browser, page, errors } = await launch();
  try {
    await openVault(page);
    // 侧栏现在默认展开（ArcMD 常显），确保展开再量文件树。
    if (!(await page.evaluate(() => window.__kn.getState().sidebarOpen))) {
      await page.evaluate(() => window.__kn.toggleSidebar());
    }
    await page.waitForSelector(".kn-tree-row", { timeout: 10000 });
    await page.evaluate((p) => window.__kn.openFile(p), path.join(vault, "正文.md"));
    await page.waitForSelector(".kn-editor .milkdown .ProseMirror", { timeout: 20000 });
    await page.evaluate((p) => window.__kn.openFile(p), path.join(vault, "子目录", "嵌套.md"));
    await page.waitForTimeout(300);
    await page.evaluate((p) => window.__kn.openFile(p), path.join(vault, "正文.md"));
    await page.waitForTimeout(300);

    // 敲一下：标签页出现"已修改"点。注意编辑器把改动回调压了一帧多（实测 ~150ms 才到），
    // 而防抖保存要 800ms，所以点出现后立刻量还来得及。
    await page.click(".kn-editor .ProseMirror");
    await page.waitForTimeout(200);
    await page.keyboard.insertText("改");
    let dotSeen = true;
    try {
      await page.waitForSelector(".kn-dot", { timeout: 2500 });
    } catch {
      dotSeen = false;
      await page.keyboard.insertText("改");
      await page.waitForSelector(".kn-dot", { timeout: 2500 }).catch(() => {
        dotSeen = false;
      });
    }
    metrics.dotSeen = dotSeen;
    const chrome = await readChrome(page);
    metrics.chrome = chrome;

    await page.evaluate(() => window.__kn.openAppearance());
    await page.waitForSelector(".kn-space-swatch", { timeout: 5000 });
    await page.waitForTimeout(450);
    metrics.swatch = await readSwatch(page);
    metrics.appearanceOffenders = await radiusSweep(page);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);

    // 命令面板：卡片圆角 + kbd 页脚 + 命令行（分组小标签与选中胶囊只出现在命令模式）。
    await page.evaluate(() => window.__kn.openPalette("command"));
    await page.waitForSelector(".kn-palette-item", { timeout: 5000 });
    await page.waitForTimeout(450);
    metrics.palette = await readPalette(page);
    await page.screenshot({ path: path.join(reports, "geometry-palette.png") });
    metrics.paletteOffenders = await radiusSweep(page);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);

    metrics.offenders = await radiusSweep(page);
    metrics.glassOn = await readGlass(page);
    metrics.consoleErrors = errors;
    await page.screenshot({ path: path.join(reports, "geometry-accept.png") });

    if (probeOnly) {
      console.log(JSON.stringify(metrics, null, 2));
    } else {
      // ── 侧栏节奏 ─────────────────────────────────────
      const row = chrome.firstRow;
      check(
        "侧栏行高在 28–30 px 之间",
        row && row.h >= 28 && row.h <= 30,
        row ? `${row.h}px（${chrome.rowCount} 行）` : "没找到 .kn-tree-row",
      );
      check(
        "行间距 2 px（相邻两行节距 = 行高 + 2）",
        row && chrome.secondRow && Math.abs(chrome.secondRow.top - row.top - (row.h + 2)) < 0.6,
        row && chrome.secondRow
          ? `节距 ${Math.round((chrome.secondRow.top - row.top) * 100) / 100}px、行高 ${row.h}px`
          : "只有一行，量不到节距",
      );
      check(
        "首层左右内边距都是 10 px",
        row && row.paddingLeft === 10 && row.paddingRight === 10,
        row ? `左 ${row.paddingLeft}px / 右 ${row.paddingRight}px` : "没找到行",
      );
      check(
        "侧栏行圆角在族内",
        row && RADIUS_FAMILY.includes(Math.round(Number.parseFloat(row.radius))),
        row ? `${row.radius}` : "没找到行",
      );
      // ── 标签页（ArcMD 没有标签页，当前文档只在侧栏活动行与面包屑里体现）──
      check(
        "标题栏没有标签页，当前标签仍记录在状态里",
        chrome.tabsPresent === false && chrome.tabs.length >= 1,
        `界面上的标签页 ${chrome.tabsPresent ? "有" : "无"} / state.tabs ${chrome.tabs.length}`,
      );
      const dot = chrome.dots[0];
      check(
        "文件树活动行上的已修改点在 6×6、圆角 r3、用强调色",
        dot && dot.w === 6 && dot.h === 6 && Math.round(Number.parseFloat(dot.radius)) === 3 && /^rgb\(/.test(dot.background),
        dot ? `${dot.w}×${dot.h} ${dot.radius} ${dot.background}` : "没测到已修改点（保存前才显示）",
      );

      // ── 浮层 ─────────────────────────────────────────
      const swatch = metrics.swatch;
      check(
        "空间圆点 30×30 圆角 r8",
        swatch && swatch.w === 30 && swatch.h === 30 && Math.round(Number.parseFloat(swatch.radius)) === 8,
        swatch ? `${swatch.w}×${swatch.h} ${swatch.radius}` : "没找到 .kn-space-swatch",
      );
      const palette = metrics.palette;
      check(
        "命令面板卡片圆角 26 px、统一查询（无模式标签、无页脚键帽，ArcMD palette.go:998-1140）",
        palette && Math.round(Number.parseFloat(palette.radius ?? "0")) === 26 && palette.modeTabs === 0 && !palette.footer,
        palette ? `${palette.radius}、模式标签 ${palette.modeTabs} 个、页脚 ${palette.footer ? "还在" : "没有"}` : "没打开命令面板",
      );
      check(
        "命令面板进场动效是 ArcMD 的 120 ms + cubic-bezier(0.16, 1, 0.3, 1)",
        Boolean(palette) && palette.animationDuration === "0.12s" && String(palette.animationTiming ?? "").includes("cubic-bezier(0.16, 1, 0.3, 1)"),
        palette ? `${palette.animationDuration} ${palette.animationTiming}` : "没打开命令面板",
      );
      check(
        "命令面板：分组小标签 11px / 宽 64、行内边距 7px 12px（ArcMD palette.go:1070/1094）",
        Boolean(palette) &&
          palette.kind?.width === "64px" &&
          palette.kind?.fontSize === "11px" &&
          palette.activeRow?.padding === "7px 12px",
        palette
          ? `kind ${palette.kind?.width}/${palette.kind?.fontSize}、活动行内边距 ${palette.activeRow?.padding}`
          : "没打开命令面板",
      );
      check(
        "命令面板：选中胶囊 7px 圆角、90ms 过渡，且贴在活动行上（ArcMD palette.go:1091）",
        Boolean(palette) &&
          palette.pill !== null &&
          palette.pill.radius === "7px" &&
          palette.pill.transition === "0.09s" &&
          palette.activeRow !== null &&
          Math.abs(palette.pill.top - palette.activeRow.top) <= 1 &&
          Math.abs(palette.pill.height - palette.activeRow.height) <= 1,
        palette?.pill
          ? `胶囊 r${palette.pill.radius} ${palette.pill.transition}，top ${palette.pill.top} / 行 ${palette.activeRow?.top}，高 ${palette.pill.height}/${palette.activeRow?.height}`
          : "没有胶囊",
      );
      check(
        "命令面板：搜索框 16px、结果区最高 max(80px, 100vh-190px)（ArcMD palette.go:1034/1068）",
        Boolean(palette) &&
          palette.input?.fontSize === "16px" &&
          Number.parseFloat(String(palette.listMax ?? "0")) > 80,
        palette ? `输入 ${palette.input?.fontSize}、list max-height ${palette.listMax}` : "没打开命令面板",
      );

      // ── 圆角族 ───────────────────────────────────────
      const sweep = [...metrics.offenders, ...metrics.appearanceOffenders, ...metrics.paletteOffenders];
      const unique = [...new Map(sweep.map((o) => [`${o.value}|${o.selector}`, o])).values()];
      metrics.offenderCount = unique.length;
      check(
        "本次打开的三个视图（主视图 / 外观面板 / 命令面板）里没有族外圆角",
        unique.length === 0,
        unique.length === 0
          ? "没有族外圆角"
          : `${unique.length} 处：${unique.slice(0, 8).map((o) => `${o.selector} → ${o.value}`).join("、")}`,
      );

      // ── 玻璃窗口（PLAN §51）──────────────────────────
      const glassOn = metrics.glassOn;
      check(
        "玻璃窗口：应用四周留 10 px、面板之间 10 px 缝",
        glassOn && glassOn.padding === 10 && glassOn.gap === 10,
        glassOn ? `padding ${glassOn.padding}px / gap ${glassOn.gap}px` : "没量到 .kn-app",
      );
      check(
        "玻璃窗口：主区是 10 px 圆角卡片 + 1 px 描边",
        glassOn && Math.round(Number.parseFloat(glassOn.radius ?? "0")) === 10 && Number.parseFloat(glassOn.borderWidth ?? "0") > 0.5 && Number.parseFloat(glassOn.borderWidth ?? "0") <= 1.01,
        glassOn ? `${glassOn.radius} / ${glassOn.borderWidth}` : "没量到 .kn-main",
      );
      check(
        "玻璃窗口：标题栏在玻璃下透明，且没有底部状态栏",
        glassOn && glassOn.titleBg === "rgba(0, 0, 0, 0)" && glassOn.statusbarPresent === false,
        glassOn ? `标题栏 ${glassOn.titleBg} / 状态栏 ${glassOn.statusbarPresent ? "有" : "无"}` : "没量到",
      );
      await page.evaluate(() => window.__kn.setGlass(false));
      await page.waitForTimeout(600);
      const glassOff = await readGlass(page);
      metrics.glassOff = glassOff;
      let savedGlass = null;
      try {
        const rawSettings = await fsp.readFile(path.join(process.env.KN_CONFIG_DIR, "settings.json"), "utf8");
        savedGlass = JSON.parse(rawSettings).glass;
      } catch {
        savedGlass = null;
      }
      check(
        "玻璃窗口：关掉后整窗不留白，并把 glass=false 落盘",
        glassOff && glassOff.padding === 0 && savedGlass === false,
        glassOff ? `padding ${glassOff.padding}px / 圆角 ${glassOff.radius} / settings.json glass=${String(savedGlass)}` : "没量到",
      );
      await page.evaluate(() => window.__kn.setGlass(true));
      await page.waitForTimeout(400);

      // ── 骨架：标题栏 / 侧栏置顶卡 / 空间坞 / 首页（PLAN §52）────────
      await page.evaluate(() => {
        if (!document.querySelector(".kn-sidebar")) window.__kn.toggleSidebar?.();
      });
      await page.waitForTimeout(450);
      const skeleton = await page.evaluate(() => {
        const iconBox = (selector) => {
          const svg = document.querySelector(selector);
          if (!svg) return null;
          const rect = svg.getBoundingClientRect();
          return { w: Math.round(rect.width), h: Math.round(rect.height) };
        };
        const box = (selector) => {
          const el = document.querySelector(selector);
          if (!el) return null;
          const rect = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          return {
            w: Math.round(rect.width * 100) / 100,
            h: Math.round(rect.height * 100) / 100,
            left: Math.round(rect.left * 100) / 100,
            radius: style.borderTopLeftRadius,
            dashed: style.borderTopStyle,
            justify: style.justifyContent,
          };
        };
        return {
          titlebar: box(".kn-titlebar"),
          spaceHead: box(".kn-space-head"),
          dock: box(".kn-dock-dot"),
          newRow: box(".kn-sidebar-new"),
          navCount: document.querySelectorAll(".kn-titlebar .kn-icon-btn").length,
          crumb: Boolean(document.querySelector(".kn-crumbs .kn-crumb-page")),
          divider: (() => {
            const el = document.querySelector(".kn-space-divider");
            if (!el) return null;
            const cs = getComputedStyle(el, "::after");
            return {
              h: Math.round(el.getBoundingClientRect().height),
              left: Math.round(Number.parseFloat(cs.left) * 100) / 100,
              right: Math.round(Number.parseFloat(cs.right) * 100) / 100,
              bg: cs.backgroundColor,
            };
          })(),
          pinPresent: Boolean(document.querySelector(".kn-pin-card, .kn-sidebar-pin, .kn-sidebar-tools")),
          dockBar: box(".kn-sidebar-dock"),
          dockList: box(".kn-dock-list"),
          dockRow: (() => {
            const el = document.querySelector(".kn-dock-row");
            if (!el) return null;
            const cs = getComputedStyle(el);
            return { justify: cs.justifyContent, height: Math.round(el.getBoundingClientRect().height) };
          })(),
          dockCurrentIcon: iconBox(".kn-dock-dot.is-current svg"),
          dockAddIcon: iconBox(".kn-dock-add svg"),
          dockLibrary: (() => {
            const el = document.querySelector(".kn-dock-library");
            if (!el) return null;
            const rect = el.getBoundingClientRect();
            const cs = getComputedStyle(el);
            const svg = el.querySelector("svg");
            const sr = svg ? svg.getBoundingClientRect() : null;
            const ink = el.querySelector(".kn-lib-ink");
            const slot = el.querySelector(".kn-lib-slot");
            return {
              w: Math.round(rect.width),
              h: Math.round(rect.height),
              radius: cs.borderTopLeftRadius,
              opacity: cs.opacity,
              title: el.getAttribute("title"),
              label: el.getAttribute("aria-label"),
              svg: svg ? { w: Math.round(sr.width), h: Math.round(sr.height), viewBox: svg.getAttribute("viewBox") } : null,
              ink: ink ? getComputedStyle(ink).fill : null,
              slot: slot ? getComputedStyle(slot).fill : null,
              rects: el.querySelectorAll("rect").length,
              paths: el.querySelectorAll("path").length,
              circles: el.querySelectorAll("circle").length,
            };
          })(),
          dockDots: document.querySelectorAll(".kn-dock-dot").length,
          dockCurrent: document.querySelectorAll(".kn-dock-dot.is-current").length,
          dockRecent: document.querySelectorAll(".kn-dock-dot:not(.kn-dock-library):not(.kn-dock-add):not(.is-current)").length,
          dockCurrentGlyph: (() => {
            const svg = document.querySelector(".kn-dock-dot.is-current svg");
            if (svg) {
              const rect = svg.getBoundingClientRect();
              return { kind: "svg", w: Math.round(rect.width), h: Math.round(rect.height) };
            }
            const mono = document.querySelector(".kn-dock-dot.is-current .kn-space-mono");
            if (!mono) return null;
            const cs = getComputedStyle(mono);
            return {
              kind: "mono",
              fontSize: Number.parseFloat(cs.fontSize),
              weight: cs.fontWeight,
              text: (mono.textContent ?? "").trim(),
            };
          })(),
          navIcon: iconBox(".kn-titlebar .kn-icon-btn svg"),
          navLeft: (() => {
            const el = document.querySelector(".kn-titlebar-left .kn-icon-btn");
            return el ? Math.round(el.getBoundingClientRect().left * 100) / 100 : null;
          })(),
          mainLeft: (() => {
            const el = document.querySelector(".kn-main");
            return el ? Math.round(el.getBoundingClientRect().left * 100) / 100 : null;
          })(),
          titlebarLeft: box(".kn-titlebar-left"),
          sidebarRight: (() => {
            const el = document.querySelector(".kn-sidebar");
            return el ? Math.round(el.getBoundingClientRect().right * 100) / 100 : null;
          })(),
        };
      });
      metrics.skeleton = skeleton;
      check(
        "标题栏高 32 px（ArcMD ui.TitleBar Height: 32，internal/app/contextmenu_test.go:44）",
        skeleton.titlebar && Math.round(skeleton.titlebar.h) === 32,
        skeleton.titlebar ? `${skeleton.titlebar.h}px` : "没找到 .kn-titlebar",
      );
      check(
        "标题栏导航从主区左缘起（ArcMD 工具条在主区列内、侧栏整列独立，view.go:691-760）",
        skeleton.navLeft !== null &&
          skeleton.mainLeft !== null &&
          skeleton.sidebarRight !== null &&
          Math.abs(skeleton.navLeft - (skeleton.mainLeft + 8)) <= 1.5,
        `navLeft=${skeleton.navLeft} mainLeft=${skeleton.mainLeft} sidebarRight=${skeleton.sidebarRight}`,
      );
      check(
        "侧栏空间头高 36、圆角 12（ArcMD internal/app/sidebar.go:1674 spaceHeader）",
        skeleton.spaceHead && Math.round(skeleton.spaceHead.h) === 36 && Math.round(Number.parseFloat(skeleton.spaceHead.radius)) === 12,
        skeleton.spaceHead ? `${skeleton.spaceHead.h}px / ${skeleton.spaceHead.radius}` : "没找到 .kn-space-head",
      );
      // 空间头菜单（ArcMD sidebar.go:1674-1782）：24×24 的 more 平时透明，hover 才显形；点开是空间菜单。
      await page.mouse.move(5, 5);
      const spaceMore = await page.evaluate(() => {
        const el = document.querySelector(".kn-space-head-more");
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { w: Math.round(r.width * 100) / 100, h: Math.round(r.height * 100) / 100, opacity: getComputedStyle(el).opacity };
      });
      await page.locator(".kn-space-head").hover();
      await page.waitForTimeout(200);
      const spaceMoreHover = await page.evaluate(() => {
        const el = document.querySelector(".kn-space-head-more");
        return el ? getComputedStyle(el).opacity : null;
      });
      await page.locator(".kn-space-head-more").click();
      await page.waitForSelector(".kn-context-menu .kn-menu-item", { timeout: 5000 });
      const spaceMenu = await page.evaluate(() =>
        [...document.querySelectorAll(".kn-context-menu .kn-menu-item")].map((el) => el.textContent?.trim() ?? ""),
      );
      await page.keyboard.press("Escape");
      await page.waitForTimeout(150);
      await page.mouse.move(5, 5);
      check(
        "空间头菜单：more 24×24、平时透明 hover 显形；点开含 新建笔记/新建文件夹/今日笔记/外观…/编辑主题颜色…/打开库…/新建库…/关闭库/刷新/在资源管理器中显示/最近删除…（sidebar.go:1674-1782）",
        spaceMore !== null &&
          spaceMore.w === 24 &&
          spaceMore.h === 24 &&
          spaceMore.opacity === "0" &&
          spaceMoreHover === "1" &&
          ["新建笔记", "新建文件夹", "今日笔记", "外观…", "编辑主题颜色…", "附件目录", "打开库…", "新建库…", "关闭库", "刷新", "更换文件夹…", "在资源管理器中显示", "最近删除…"].every(
            (label) => spaceMenu.includes(label),
          ),
        JSON.stringify({ more: spaceMore, hover: spaceMoreHover, menu: spaceMenu }),
      );
      // ── 编辑主题颜色…（ArcMD sidebar.go:2749-2816 spaceEditMenu → editSpace → spaceeditor.go:99 themeCard）──
      await page.locator(".kn-space-head").hover();
      await page.locator(".kn-space-head-more").click();
      await page.waitForSelector(".kn-context-menu .kn-menu-item", { timeout: 5000 });
      await page.locator(".kn-context-menu .kn-menu-item", { hasText: "编辑主题颜色…" }).click();
      await page.waitForSelector(".kn-appearance", { timeout: 5000 });
      await page.waitForTimeout(250);
      const themeDialog = await page.evaluate(() => ({
        title: document.querySelector("#kn-appearance-title")?.textContent?.trim() ?? "",
        colors: [...document.querySelectorAll(".kn-space-color")].map((el) => el.getAttribute("aria-label")),
        steps: [...document.querySelectorAll(".kn-space-color-step")].map((el) => el.getAttribute("aria-label")),
      }));
      check(
        "空间菜单「编辑主题颜色…」打开外观对话框：空间主题下是自定义取色器（默认天光 1 个）与 增加颜色/减少颜色 两钮",
        themeDialog.title === "外观" &&
          themeDialog.colors.length === 1 &&
          themeDialog.colors[0] === "空间颜色 1" &&
          themeDialog.steps.join("|") === "增加颜色|减少颜色",
        JSON.stringify(themeDialog),
      );
      await page.keyboard.press("Escape");
      await page.waitForSelector(".kn-appearance", { state: "detached", timeout: 5000 });
      await page.waitForTimeout(150);
      // ── 最近删除…（ArcMD library.go:982-1160 libTrash ↔ KN 的库内 .kn/trash）──
      await page.locator(".kn-space-head").hover();
      await page.locator(".kn-space-head-more").click();
      await page.waitForSelector(".kn-context-menu .kn-menu-item", { timeout: 5000 });
      await page.locator(".kn-context-menu .kn-menu-item", { hasText: "最近删除…" }).click();
      await page.waitForSelector(".kn-trash", { timeout: 5000 });
      await page.waitForTimeout(250); // kn-pop 150ms 的 scale(0.97) 动画结束后再量宽
      const trashDialog = await page.evaluate(() => {
        const el = document.querySelector(".kn-trash");
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return {
          title: document.querySelector("#kn-trash-title")?.textContent?.trim() ?? "",
          role: el.getAttribute("role"),
          modal: el.getAttribute("aria-modal"),
          w: Math.round(rect.width),
          radius: style.borderRadius,
          hint: document.querySelector(".kn-trash-hint")?.textContent?.trim() ?? "",
          empty: document.querySelector(".kn-trash-empty")?.textContent?.trim() ?? "",
          close: document.querySelector(".kn-trash-close")?.getAttribute("aria-label") ?? "",
          open: window.__kn.getState().trashOpen,
          items: window.__kn.getState().trashItems.length,
        };
      });
      await page.screenshot({ path: path.join(reports, "geometry-trash.png") });
      await page.keyboard.press("Escape");
      await page.waitForSelector(".kn-trash", { state: "detached", timeout: 3000 });
      const trashClosed = await page.evaluate(() => window.__kn.getState().trashOpen);
      check(
        "空间菜单「最近删除…」→ 520 宽的最近删除对话框（ArcMD library.go:982-1160 libTrash）：标题「最近删除」、提示 30 天、空态「这里什么都没有」、关闭钮；Esc 关掉",
        trashDialog !== null &&
          trashDialog.title === "最近删除" &&
          trashDialog.role === "dialog" &&
          trashDialog.modal === "true" &&
          trashDialog.w >= 519 && trashDialog.w <= 521 &&
          trashDialog.radius === "10px" &&
          trashDialog.hint === "删除的文档和文件夹会在这里保留 30 天，可以放回原处。" &&
          trashDialog.empty === "这里什么都没有" &&
          trashDialog.close === "关闭" &&
          trashDialog.open === true &&
          trashDialog.items === 0 &&
          trashClosed === false,
        JSON.stringify({ trashDialog, trashClosed }),
      );
      // ── 在资源管理器中显示（ArcMD app.go:2363-2373 revealIn → Shell.ShowItemInFolder）──
      // 不真的拉起资源管理器：把 controller 的 revealFile 注入点换成记录器（ArcMD app.go:306-307
      // 的 revealFile 注入同法；Tauri 的 __TAURI_INTERNALS__.invoke 不可写），确认菜单点下去
      // 真的把库根 / 树节点 / 当前文档交了出去。
      await page.evaluate(() => {
        window.__knRevealCalls = [];
        window.__kn.setRevealFile((p) => {
          window.__knRevealCalls.push({ path: p });
          return Promise.resolve();
        });
      });
      await page.locator(".kn-space-head-more").click();
      await page.waitForSelector(".kn-context-menu .kn-menu-item", { timeout: 5000 });
      await page.locator(".kn-context-menu .kn-menu-item", { hasText: "在资源管理器中显示" }).first().click();
      await page.waitForTimeout(200);
      const revealSpace = await page.evaluate(() => ({ calls: window.__knRevealCalls ?? [], vault: window.__kn.getState().vault }));
      check(
        "空间菜单「在资源管理器中显示」→ revealFile(库根)（ArcMD sidebar.go:2741-2743 revealDir(sp.Root)）",
        revealSpace.calls.length === 1 && revealSpace.calls[0].path === revealSpace.vault,
        JSON.stringify(revealSpace),
      );
      await page.evaluate(() => { window.__knRevealCalls = []; });
      await page.locator(".kn-tree-row", { hasText: "正文.md" }).first().click({ button: "right" });
      await page.waitForSelector(".kn-context-menu .kn-menu-item", { timeout: 5000 });
      await page.locator(".kn-context-menu .kn-menu-item", { hasText: "在资源管理器中显示" }).first().click();
      await page.waitForTimeout(200);
      const revealTree = await page.evaluate(() => ({ calls: window.__knRevealCalls ?? [], active: window.__kn.getState().active }));
      check(
        "树节点右键「在资源管理器中显示」→ revealFile(节点绝对路径)（ArcMD sidebar.go:2683-2685 revealInFinder）",
        revealTree.calls.length === 1 &&
          revealTree.calls[0].path === revealTree.active &&
          revealTree.active === path.join(vault, "正文.md"),
        JSON.stringify(revealTree),
      );
      await page.evaluate(() => { window.__knRevealCalls = []; });
      await page.locator('button[aria-label="更多"]').click();
      await page.waitForSelector(".kn-menu-item", { timeout: 5000 });
      await page.locator(".kn-menu-item", { hasText: "在资源管理器中显示文档" }).first().click();
      await page.waitForTimeout(200);
      const revealDoc = await page.evaluate(() => {
        const c = window.__knRevealCalls ?? [];
        window.__kn.setRevealFile(null);
        return { calls: c, active: window.__kn.getState().active };
      });
      check(
        "顶栏「更多」→「在资源管理器中显示文档」→ revealFile(当前文档)（ArcMD moremenu.go:656 / palette.go:834）",
        revealDoc.calls.length === 1 && revealDoc.calls[0].path === revealDoc.active,
        JSON.stringify(revealDoc),
      );
      // ── 页面缩放（ArcMD pagezoom.go:14-158、prefs.go:24-27；moremenu.go:367-463 inline stepper）──
      await page.locator('button[aria-label="更多"]').click();
      await page.waitForSelector(".kn-menu-zoom", { timeout: 5000 });
      await page.waitForTimeout(250); // kn-pop 入场动画（scale 0.97→1）结束后再量胶囊高度
      const zoomMenu = await page.evaluate(() => {
        const label = document.querySelector(".kn-menu-zoom-label");
        const capsule = document.querySelector(".kn-zoom-capsule");
        const btn = (name) => document.querySelector(`.kn-menu-zoom [aria-label="${name}"]`);
        return {
          label: label?.textContent?.trim() ?? "",
          pct: document.querySelector(".kn-zoom-reset")?.textContent?.trim() ?? "",
          minus: btn("缩小页面")?.getAttribute("title") ?? "",
          plus: btn("放大页面")?.getAttribute("title") ?? "",
          reset: btn("重置为 100%")?.getAttribute("title") ?? "",
          minusDisabled: btn("缩小页面")?.disabled ?? null,
          plusDisabled: btn("放大页面")?.disabled ?? null,
          resetDisabled: btn("重置为 100%")?.disabled ?? null,
          h: Math.round(capsule?.getBoundingClientRect().height ?? 0),
          icon: document.querySelectorAll(".kn-menu-zoom > svg").length,
          fontSize: label ? getComputedStyle(label).fontSize : "",
        };
      });
      check(
        "更多菜单有「页面缩放」行（ArcMD moremenu.go:367-463）：放大镜图标 + 文字 + 28 高胶囊（缩小页面 / 重置为 100%（% 钮，100% 时禁用）/ 放大页面），默认 100%；tooltip 带当前键位（withKey → keymap.go:191-197）",
        zoomMenu.label === "页面缩放" &&
          zoomMenu.pct === "100%" &&
          zoomMenu.icon === 1 &&
          zoomMenu.h === 28 &&
          zoomMenu.minus === "缩小页面 (Ctrl+-)" &&
          zoomMenu.plus === "放大页面 (Ctrl+=)" &&
          zoomMenu.reset === "重置为 100% (Ctrl+0)" &&
          zoomMenu.minusDisabled === false &&
          zoomMenu.plusDisabled === false &&
          zoomMenu.resetDisabled === true,
        JSON.stringify(zoomMenu),
      );
      await page.locator('.kn-menu-zoom [aria-label="放大页面"]').click();
      await page.waitForTimeout(150);
      const zoom110 = await page.evaluate(() => {
        const m = document.querySelector(".kn-editor .milkdown .ProseMirror");
        return {
          pct: document.querySelector(".kn-zoom-reset")?.textContent?.trim() ?? "",
          state: window.__kn.getState().pageZoom,
          css: m ? getComputedStyle(m).zoom : "",
          menuOpen: Boolean(document.querySelector(".kn-menu-zoom")),
          modified: document.querySelector(".kn-zoom-reset")?.classList.contains("is-modified") ?? false,
        };
      });
      check(
        "页面缩放「放大页面」→ 110%：.milkdown 的 CSS zoom = 1.1，菜单不关（KeepOpen），百分比钮带 is-modified（ArcMD pagezoom.go:90-131、moremenu.go:437-463）",
        zoom110.pct === "110%" && zoom110.state === 1.1 && zoom110.css === "1.1" && zoom110.menuOpen && zoom110.modified,
        JSON.stringify(zoom110),
      );
      await page.locator('.kn-menu-zoom [aria-label="放大页面"]').click();
      await page.waitForTimeout(120);
      const zoom120 = await page.evaluate(() => {
        const ed = document.querySelector(".kn-editor");
        const er = ed.getBoundingClientRect();
        const off = [];
        for (const el of ed.querySelectorAll("*")) {
          const r = el.getBoundingClientRect();
          if (r.width > 0 && r.right > er.right + 1) {
            off.push(
              el.tagName + "." + String(el.className).slice(0, 40) + " w" + Math.round(r.width) + " r" + Math.round(r.right) + " " + getComputedStyle(el).position,
            );
          }
        }
        return {
          pct: document.querySelector(".kn-zoom-reset")?.textContent?.trim() ?? "",
          state: window.__kn.getState().pageZoom,
          css: getComputedStyle(document.querySelector(".kn-editor .milkdown .ProseMirror")).zoom,
          edSw: ed.scrollWidth,
          edCw: ed.clientWidth,
          off: off.slice(0, 12),
          vw: innerWidth,
          han: (() => {
            const h = document.querySelector(".milkdown-block-handle");
            if (!h) return null;
            const r = h.getBoundingClientRect();
            return { show: h.getAttribute("data-show"), style: h.getAttribute("style"), l: Math.round(r.left), t: Math.round(r.top), w: Math.round(r.width) };
          })(),
        };
      });
      check(
        "页面缩放：再点一次 → 120%（步进 10%，ArcMD prefs.go:370-380 StepPageZoom），编辑区无横向溢出（scrollWidth == clientWidth，zoom 只作用在 .ProseMirror 上）",
        zoom120.pct === "120%" && zoom120.state === 1.2 && zoom120.css === "1.2" && zoom120.edSw <= zoom120.edCw + 1,
        JSON.stringify(zoom120),
      );
      await page.locator(".kn-zoom-reset").click();
      await page.waitForTimeout(150);
      const zoomReset = await page.evaluate(() => {
        const m = document.querySelector(".kn-editor .milkdown .ProseMirror");
        return {
          pct: document.querySelector(".kn-zoom-reset")?.textContent?.trim() ?? "",
          state: window.__kn.getState().pageZoom,
          css: m ? getComputedStyle(m).zoom : "",
          resetDisabled: document.querySelector(".kn-zoom-reset")?.disabled ?? null,
        };
      });
      check(
        "页面缩放：点百分比钮（重置为 100%）→ 100%，.milkdown zoom 回 1，重置钮禁用（ArcMD pagezoom.go:82-84 resetPageZoomFor）",
        zoomReset.pct === "100%" && zoomReset.state === 1 && zoomReset.css === "1" && zoomReset.resetDisabled === true,
        JSON.stringify(zoomReset),
      );
      await page.evaluate(() => window.__kn.setPageZoom(2));
      await page.waitForTimeout(100);
      const zoomMax = await page.evaluate(() => ({
        state: window.__kn.getState().pageZoom,
        pct: document.querySelector(".kn-zoom-reset")?.textContent?.trim() ?? "",
        plusDisabled: document.querySelector('.kn-menu-zoom [aria-label="放大页面"]')?.disabled ?? null,
      }));
      check(
        "页面缩放：到 200% 上限（ArcMD prefs.go:25 MaxPageZoom=2.00）后「放大页面」禁用",
        zoomMax.state === 2 && zoomMax.pct === "200%" && zoomMax.plusDisabled === true,
        JSON.stringify(zoomMax),
      );
      await page.evaluate(() => window.__kn.setPageZoom(0.5));
      await page.waitForTimeout(100);
      const zoomMin = await page.evaluate(() => ({
        state: window.__kn.getState().pageZoom,
        pct: document.querySelector(".kn-zoom-reset")?.textContent?.trim() ?? "",
        minusDisabled: document.querySelector('.kn-menu-zoom [aria-label="缩小页面"]')?.disabled ?? null,
      }));
      check(
        "页面缩放：到 50% 下限（ArcMD prefs.go:24 MinPageZoom=0.50）后「缩小页面」禁用",
        zoomMin.state === 0.5 && zoomMin.pct === "50%" && zoomMin.minusDisabled === true,
        JSON.stringify(zoomMin),
      );
      await page.evaluate(() => window.__kn.setPageZoom(1));
      await page.waitForTimeout(100);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(150);
      const zoomBack = await page.evaluate(() => ({
        state: window.__kn.getState().pageZoom,
        menu: Boolean(document.querySelector(".kn-menu-zoom")),
        css: getComputedStyle(document.querySelector(".kn-editor .milkdown .ProseMirror")).zoom,
      }));
      check(
        "页面缩放：回到 100% 后 .milkdown zoom = 1，Esc 收起更多菜单",
        zoomBack.state === 1 && zoomBack.menu === false && zoomBack.css === "1",
        JSON.stringify(zoomBack),
      );
      // ── 页面缩放补全：右上角百分比胶囊 + pageZoomMenu（ArcMD pagezoom.go:123-177）──
      const zoomPillAt100 = await page.evaluate(() => document.querySelectorAll(".kn-zoom-pill").length);
      check(
        "页面缩放：100% 时右上角没有百分比胶囊（ArcMD pagezoom.go:153-155 showPageZoomButton 只在 zoom ≠ 100% 时显示）",
        zoomPillAt100 === 0,
        JSON.stringify({ zoomPillAt100 }),
      );
      await page.locator('button[aria-label="更多"]').click();
      await page.waitForSelector(".kn-menu-zoom", { timeout: 5000 });
      await page.locator('.kn-menu-zoom [aria-label="放大页面"]').click();
      await page.waitForTimeout(150);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(150);
      const zoomPill = await page.evaluate(() => {
        const pill = document.querySelector(".kn-zoom-pill");
        const main = document.querySelector(".kn-main");
        if (!pill || !main) return null;
        const r = pill.getBoundingClientRect();
        const mr = main.getBoundingClientRect();
        const cs = getComputedStyle(pill);
        return {
          text: pill.textContent?.trim() ?? "",
          label: pill.getAttribute("aria-label") ?? "",
          title: pill.getAttribute("title") ?? "",
          haspopup: pill.getAttribute("aria-haspopup") ?? "",
          h: Math.round(r.height),
          radius: cs.borderRadius,
          padL: cs.paddingLeft,
          padR: cs.paddingRight,
          fs: cs.fontSize,
          fw: cs.fontWeight,
          rightGap: Math.round(mr.right - r.right),
          topGap: Math.round(r.top - mr.top),
          bg: cs.backgroundColor,
        };
      });
      check(
        "页面缩放 110% 时右上角出现百分比胶囊「110%」（ArcMD pagezoom.go:153-177 pageZoomButton：28 高 / 圆角 7 / 左右 padding 8 / 12px 500、accent 底、label 页面缩放、tooltip 页面缩放：110%）",
        Boolean(zoomPill) &&
          zoomPill.text === "110%" &&
          zoomPill.label === "页面缩放" &&
          zoomPill.title === "页面缩放：110%" &&
          zoomPill.haspopup === "menu" &&
          zoomPill.h === 28 &&
          zoomPill.radius === "7px" &&
          zoomPill.padL === "8px" &&
          zoomPill.padR === "8px" &&
          zoomPill.fs === "12px" &&
          zoomPill.fw === "500" &&
          zoomPill.rightGap >= 8 && zoomPill.rightGap <= 20 &&
          zoomPill.topGap >= 4 && zoomPill.topGap <= 18 &&
          zoomPill.bg !== "rgba(0, 0, 0, 0)",
        JSON.stringify(zoomPill),
      );
      await page.locator(".kn-zoom-pill").click();
      await page.waitForSelector(".kn-zoom-pop", { timeout: 3000 });
      await page.waitForTimeout(250); // kn-pop 入场动画（scale 0.97→1）结束后再量
      const zoomPop = await page.evaluate(() => {
        const menu = document.querySelector(".kn-zoom-pop");
        if (!menu) return null;
        const items = Array.from(menu.querySelectorAll("[role^='menuitem']"));
        return {
          role: menu.getAttribute("role"),
          label: menu.getAttribute("aria-label"),
          labels: items.map((el) => (el.textContent ?? "").replace("✓", "").trim()),
          roles: items.map((el) => el.getAttribute("role")),
          checked: items.filter((el) => el.getAttribute("aria-checked") === "true").map((el) => (el.textContent ?? "").replace("✓", "").trim()),
          seps: menu.querySelectorAll(".kn-menu-sep").length,
        };
      });
      check(
        "页面缩放胶囊点开 pageZoomMenu（ArcMD pagezoom.go:123-151）：放大页面 / 缩小页面 / 重置为 100% / 分隔线 / 五个预设 75% 100% 125% 150% 200%（menuitemradio），110% 不在预设里所以都不勾",
        Boolean(zoomPop) &&
          zoomPop.role === "menu" &&
          zoomPop.label === "页面缩放" &&
          JSON.stringify(zoomPop.labels) === JSON.stringify(["放大页面", "缩小页面", "重置为 100%", "75%", "100%", "125%", "150%", "200%"]) &&
          JSON.stringify(zoomPop.roles) === JSON.stringify(["menuitem", "menuitem", "menuitem", "menuitemradio", "menuitemradio", "menuitemradio", "menuitemradio", "menuitemradio"]) &&
          zoomPop.checked.length === 0 &&
          zoomPop.seps === 1,
        JSON.stringify(zoomPop),
      );
      await page.locator('.kn-zoom-pop [data-zoom-pct="125"]').click();
      await page.waitForTimeout(200);
      const zoomPreset = await page.evaluate(() => ({
        state: window.__kn.getState().pageZoom,
        css: getComputedStyle(document.querySelector(".kn-editor .milkdown .ProseMirror")).zoom,
        pill: document.querySelector(".kn-zoom-pill")?.textContent?.trim() ?? "",
        pop: Boolean(document.querySelector(".kn-zoom-pop")),
      }));
      check(
        "页面缩放预设：点 125% → pageZoom = 1.25、正文 CSS zoom = 1.25、胶囊显示 125%、菜单收起（ArcMD pagezoom.go:144-150 预设项）",
        zoomPreset.state === 1.25 && zoomPreset.css === "1.25" && zoomPreset.pill === "125%" && zoomPreset.pop === false,
        JSON.stringify(zoomPreset),
      );
      await page.locator(".kn-zoom-pill").click();
      await page.waitForSelector(".kn-zoom-pop", { timeout: 3000 });
      await page.waitForTimeout(250);
      const zoomPop125 = await page.evaluate(() => {
        const items = Array.from(document.querySelectorAll(".kn-zoom-pop [role^='menuitem']"));
        return {
          checked: items.filter((el) => el.getAttribute("aria-checked") === "true").map((el) => (el.textContent ?? "").replace("✓", "").trim()),
        };
      });
      check(
        "页面缩放胶囊菜单在 125% 时给「125%」预设打勾（ArcMD pagezoom.go:147 menuChoiceItem curPct == pct）",
        JSON.stringify(zoomPop125.checked) === JSON.stringify(["125%"]),
        JSON.stringify(zoomPop125),
      );
      await page.locator('.kn-zoom-pop [role="menuitem"]', { hasText: "缩小页面" }).click();
      await page.waitForTimeout(200);
      const zoomStepDown = await page.evaluate(() => ({
        state: window.__kn.getState().pageZoom,
        pill: document.querySelector(".kn-zoom-pill")?.textContent?.trim() ?? "",
        pop: Boolean(document.querySelector(".kn-zoom-pop")),
      }));
      check(
        "页面缩放预设菜单里的「缩小页面」→ 125% 减一步 = 115%（ArcMD pagezoom.go:99-101 stepPageZoomFor），菜单收起",
        zoomStepDown.state === 1.15 && zoomStepDown.pill === "115%" && zoomStepDown.pop === false,
        JSON.stringify(zoomStepDown),
      );
      await page.locator(".kn-zoom-pill").click();
      await page.waitForSelector(".kn-zoom-pop", { timeout: 3000 });
      await page.locator('.kn-zoom-pop [role="menuitem"]', { hasText: "重置为 100%" }).click();
      await page.waitForTimeout(200);
      const zoomPillReset = await page.evaluate(() => ({
        state: window.__kn.getState().pageZoom,
        pill: document.querySelectorAll(".kn-zoom-pill").length,
        pop: document.querySelectorAll(".kn-zoom-pop").length,
      }));
      check(
        "页面缩放胶囊菜单「重置为 100%」→ 100%，胶囊与菜单一起消失（ArcMD pagezoom.go:139-141、:153-155）",
        zoomPillReset.state === 1 && zoomPillReset.pill === 0 && zoomPillReset.pop === 0,
        JSON.stringify(zoomPillReset),
      );
      await page.evaluate(() => window.__kn.setPageZoom(2));
      await page.waitForTimeout(150);
      await page.locator(".kn-zoom-pill").click();
      await page.waitForSelector(".kn-zoom-pop", { timeout: 3000 });
      await page.waitForTimeout(250);
      const zoomPopMax = await page.evaluate(() => {
        const items = Array.from(document.querySelectorAll(".kn-zoom-pop [role^='menuitem']"));
        const plus = items.find((el) => (el.textContent ?? "").replace("✓", "").trim() === "放大页面");
        return {
          pill: document.querySelector(".kn-zoom-pill")?.textContent?.trim() ?? "",
          plusDisabled: plus?.disabled ?? null,
          checked: items.filter((el) => el.getAttribute("aria-checked") === "true").map((el) => (el.textContent ?? "").replace("✓", "").trim()),
        };
      });
      check(
        "页面缩放胶囊菜单在 200% 上限时：「放大页面」禁用、「200%」预设打勾（ArcMD pagezoom.go:133、:147）",
        zoomPopMax.pill === "200%" && zoomPopMax.plusDisabled === true && JSON.stringify(zoomPopMax.checked) === JSON.stringify(["200%"]),
        JSON.stringify(zoomPopMax),
      );
      await page.keyboard.press("Escape");
      await page.waitForTimeout(120);
      const zoomPopEsc = await page.evaluate(() => ({
        pop: document.querySelectorAll(".kn-zoom-pop").length,
        pill: document.querySelectorAll(".kn-zoom-pill").length,
        state: window.__kn.getState().pageZoom,
      }));
      check(
        "页面缩放胶囊菜单按 Esc 收起，胶囊仍在（200% 非 100%）",
        zoomPopEsc.pop === 0 && zoomPopEsc.pill === 1 && zoomPopEsc.state === 2,
        JSON.stringify(zoomPopEsc),
      );
      await page.evaluate(() => window.__kn.setPageZoom(1));
      await page.waitForTimeout(150);

      // ── 页面缩放快捷键（ArcMD keymap.go:35-42 zoomInDefaults / :72-74；moremenu.go:413/419/460 withKey → :191-197）──
      await page.keyboard.press("Control+=");
      await page.waitForTimeout(200);
      const zoomKeyIn = await page.evaluate(() => {
        const m = document.querySelector(".kn-editor .milkdown .ProseMirror");
        return {
          state: window.__kn.getState().pageZoom,
          css: m ? getComputedStyle(m).zoom : "",
          pill: document.querySelector(".kn-zoom-pill")?.textContent?.trim() ?? "",
        };
      });
      check(
        "页面缩放快捷键：Ctrl+= 放大页面 → 110%（ArcMD keymap.go:35-42、:72）",
        zoomKeyIn.state === 1.1 && zoomKeyIn.css === "1.1" && zoomKeyIn.pill === "110%",
        JSON.stringify(zoomKeyIn),
      );
      await page.keyboard.press("Control+=");
      await page.waitForTimeout(200);
      const zoomKeyIn2 = await page.evaluate(() => window.__kn.getState().pageZoom);
      await page.keyboard.press("Control+-");
      await page.waitForTimeout(200);
      const zoomKeyOut = await page.evaluate(() => window.__kn.getState().pageZoom);
      check(
        "页面缩放快捷键：再按 Ctrl+= → 120%，Ctrl+- 缩小页面 → 110%（ArcMD keymap.go:73）",
        zoomKeyIn2 === 1.2 && zoomKeyOut === 1.1,
        "in2=" + zoomKeyIn2 + " out=" + zoomKeyOut,
      );
      await page.keyboard.press("Control+0");
      await page.waitForTimeout(200);
      const zoomKeyReset = await page.evaluate(() => ({
        state: window.__kn.getState().pageZoom,
        pill: document.querySelectorAll(".kn-zoom-pill").length,
      }));
      check(
        "页面缩放快捷键：Ctrl+0 重置页面缩放 → 100%，胶囊消失（ArcMD keymap.go:74）",
        zoomKeyReset.state === 1 && zoomKeyReset.pill === 0,
        JSON.stringify(zoomKeyReset),
      );
      await page.locator('button[aria-label="更多"]').click();
      await page.waitForSelector(".kn-menu-zoom", { timeout: 5000 });
      await page.waitForTimeout(250);
      const zoomTips = await page.evaluate(() => {
        const btn = (name) => document.querySelector('.kn-menu-zoom [aria-label="' + name + '"]')?.getAttribute("title") ?? "";
        return { minus: btn("缩小页面"), reset: btn("重置为 100%"), plus: btn("放大页面") };
      });
      check(
        "更多菜单页面缩放按钮的 tooltip 带当前键位（ArcMD moremenu.go:413/419/460 withKey）：缩小页面 (Ctrl+-) / 重置为 100% (Ctrl+0) / 放大页面 (Ctrl+=",
        zoomTips.minus === "缩小页面 (Ctrl+-)" &&
          zoomTips.reset === "重置为 100% (Ctrl+0)" &&
          zoomTips.plus === "放大页面 (Ctrl+=)",
        JSON.stringify(zoomTips),
      );
      const zoomBind = await page.evaluate(() => window.__kn.bindKey("zoom-in", "Ctrl+Alt+="));
      await page.waitForTimeout(150);
      await page.keyboard.press("Control+Alt+=");
      await page.waitForTimeout(200);
      const zoomRebound = await page.evaluate(() => ({
        state: window.__kn.getState().pageZoom,
        tip: document.querySelector('.kn-menu-zoom [aria-label="放大页面"]')?.getAttribute("title") ?? "",
      }));
      await page.keyboard.press("Control+=");
      await page.waitForTimeout(200);
      const zoomOldKey = await page.evaluate(() => window.__kn.getState().pageZoom);
      check(
        "改键跟着走：zoom-in 改绑 Ctrl+Alt+= 后 tooltip 变「放大页面 (Ctrl+Alt+=)」、新键放大到 110%，旧 Ctrl+= 不再放大（ArcMD keymap.go:191-197）",
        zoomBind.ok === true &&
          zoomRebound.state === 1.1 &&
          zoomRebound.tip === "放大页面 (Ctrl+Alt+=)" &&
          zoomOldKey === 1.1,
        JSON.stringify({ zoomBind, zoomRebound, zoomOldKey }),
      );
      await page.evaluate(() => {
        window.__kn.resetKeymap();
        window.__kn.setPageZoom(1);
      });
      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
      const zoomKeysClean = await page.evaluate(() => ({
        key: window.__kn.keymap()["zoom-in"] ?? null,
        state: window.__kn.getState().pageZoom,
        menu: document.querySelectorAll(".kn-menu-zoom").length,
      }));
      if (zoomKeysClean.key !== "Ctrl+=" || zoomKeysClean.state !== 1 || zoomKeysClean.menu !== 0) {
        throw new Error("zoom keys cleanup failed: " + JSON.stringify(zoomKeysClean));
      }
      // ── 每篇文档自己的页面缩放（ArcMD pagezoom.go:26-38 pageZoomFor / :78-96 setPageZoomFor）──
      const geoDocMain = path.join(vault, "正文.md");
      const geoDocNested = path.join(vault, "子目录", "嵌套.md");
      const openGeoDoc = async (docFile) => {
        await page.evaluate((p) => window.__kn.openFile(p), docFile);
        await page.waitForFunction((p) => window.__kn.getState().docPath === p, docFile, { timeout: 5000 });
        await page.waitForTimeout(150);
      };
      await openGeoDoc(geoDocMain);
      await page.evaluate(() => window.__kn.setPageZoom(1.25));
      await page.waitForTimeout(120);
      await openGeoDoc(geoDocNested);
      const zoomDocOpen = await page.evaluate(() => ({ zoom: window.__kn.getState().pageZoom, docZooms: window.__kn.getState().docZooms }));
      await page.evaluate(() => window.__kn.setPageZoom(1.5));
      await page.waitForTimeout(120);
      await openGeoDoc(geoDocMain);
      const zoomDocBack = await page.evaluate(() => window.__kn.getState().pageZoom);
      await openGeoDoc(geoDocNested);
      const zoomDocNested = await page.evaluate(() => window.__kn.getState().pageZoom);
      await page.evaluate(() => window.__kn.setPageZoom(1));
      await page.waitForTimeout(120);
      await openGeoDoc(geoDocMain);
      const zoomDocFinal = await page.evaluate(() => window.__kn.getState().pageZoom);
      await page.evaluate(() => window.__kn.setPageZoom(1));
      await page.waitForTimeout(150);
      const zoomDocClean = await page.evaluate(() => window.__kn.getState().pageZoom);
      check(
        "每篇文档自己的页面缩放（ArcMD pagezoom.go:26-38 pageZoomFor / :78-96 setPageZoomFor、document.go:300 baseZoom）：正文.md 调 125% 后新开的 嵌套.md 用打开时的默认 125%（baseZoom）、嵌套调 150% 后回 正文.md 仍是自己的 125%、切回 嵌套.md 是 150%、嵌套重置 100% 后 正文.md 仍保留 125%",
        zoomDocOpen.zoom === 1.25 &&
          zoomDocOpen.docZooms[geoDocMain] === 1.25 &&
          zoomDocBack === 1.25 &&
          zoomDocNested === 1.5 &&
          zoomDocFinal === 1.25 &&
          zoomDocClean === 1,
        JSON.stringify({ zoomDocOpen, zoomDocBack, zoomDocNested, zoomDocFinal, zoomDocClean }),
      );
      // ── 导航 / 文件 / 视图快捷键补全（ArcMD keymap.go:44-74 bindings）──
      await openGeoDoc(geoDocMain);
      await openGeoDoc(geoDocNested);
      await page.keyboard.press("Control+[");
      await page.waitForFunction((p) => window.__kn.getState().docPath === p, geoDocMain, { timeout: 5000 });
      await page.waitForTimeout(120);
      const navBack = await page.evaluate(() => window.__kn.getState().docPath);
      await page.keyboard.press("Control+]");
      await page.waitForFunction((p) => window.__kn.getState().docPath === p, geoDocNested, { timeout: 5000 });
      await page.waitForTimeout(120);
      const navForward = await page.evaluate(() => window.__kn.getState().docPath);
      check(
        "后退 / 前进快捷键（ArcMD keymap.go:56-57）：Ctrl+[ 回到 正文.md，Ctrl+] 再回到 嵌套.md",
        navBack === geoDocMain && navForward === geoDocNested,
        JSON.stringify({ navBack, navForward }),
      );
      await page.keyboard.press("Control+Shift+N");
      await page.waitForSelector('.kn-tree-input[aria-label="文件夹名称"]', { timeout: 3000 });
      const newFolderKey = await page.evaluate(() => ({
        creating: window.__kn.getState().creating?.kind ?? null,
        parent: window.__kn.getState().creating?.parent ?? "",
        input: document.querySelectorAll('.kn-tree-input[aria-label="文件夹名称"]').length,
      }));
      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
      const newFolderKeyOff = await page.evaluate(() => window.__kn.getState().creating);
      check(
        "新建文件夹快捷键（ArcMD keymap.go:49）：Ctrl+Shift+N 在库根弹出文件树的内联输入框（文件夹名称），Esc 取消",
        newFolderKey.creating === "folder" && newFolderKey.parent === vault && newFolderKey.input === 1 && newFolderKeyOff === null,
        JSON.stringify({ newFolderKey, newFolderKeyOff }),
      );
      const widthBefore = await page.evaluate(() => window.__kn.getState().editorWidth);
      await page.keyboard.press("Control+Alt+P");
      await page.waitForTimeout(200);
      const widthFull = await page.evaluate(() => window.__kn.getState().editorWidth);
      await page.keyboard.press("Control+Alt+P");
      await page.waitForTimeout(200);
      const widthBack = await page.evaluate(() => window.__kn.getState().editorWidth);
      check(
        "切换全宽显示快捷键（ArcMD keymap.go:71）：Ctrl+Alt+P 把编辑区切到「铺满」(full)，再按回到「标准」(content)",
        widthBefore === "content" && widthFull === "full" && widthBack === "content",
        JSON.stringify({ widthBefore, widthFull, widthBack }),
      );
      await page.evaluate(() => window.__kn.setEditorWidth("content"));
      await openGeoDoc(geoDocMain);
      await page.waitForTimeout(100);
      // ── 复制路径（ArcMD copypath.go:15-38 relativeCopyPath / :94-117 copyEntryPaths）──
      // 剪贴板写入用 controller 的 copyText 注入点换成记录器（与 revealFile 同法）。
      await page.evaluate(() => {
        window.__knCopyCalls = [];
        window.__kn.setCopyText((text) => {
          window.__knCopyCalls.push(text);
          return Promise.resolve();
        });
      });
      await page.locator(".kn-tree-row", { hasText: "正文.md" }).first().click({ button: "right" });
      await page.waitForSelector(".kn-context-menu .kn-menu-item", { timeout: 5000 });
      const copyMenu = await page.evaluate(() =>
        [...document.querySelectorAll(".kn-context-menu .kn-menu-item")].map((el) => el.textContent?.trim() ?? ""),
      );
      await page.locator(".kn-context-menu .kn-menu-item", { hasText: "复制相对路径" }).first().click();
      await page.waitForTimeout(250);
      const copyRel = await page.evaluate(() => ({
        calls: window.__knCopyCalls ?? [],
        toast: document.querySelector(".kn-toast")?.textContent?.trim() ?? "",
      }));
      check(
        "树节点右键有「复制相对路径」「复制绝对路径」（ArcMD sidebar.go:2682 copyPathMenuItems，在重命名与资源管理器之间）",
        copyMenu.indexOf("重命名") >= 0 &&
          copyMenu.indexOf("复制相对路径") === copyMenu.indexOf("重命名") + 1 &&
          copyMenu.indexOf("复制绝对路径") === copyMenu.indexOf("复制相对路径") + 1,
        JSON.stringify(copyMenu),
      );
      check(
        "复制相对路径：正文.md → 「正文.md」，toast「已复制相对路径」（ArcMD copypath.go:15-38、:107-116）",
        copyRel.calls.length === 1 && copyRel.calls[0] === "正文.md" && copyRel.toast.includes("已复制相对路径"),
        JSON.stringify(copyRel),
      );
      await page.evaluate(() => { window.__knCopyCalls = []; });
      await page.locator(".kn-tree-row", { hasText: "子目录" }).first().click({ button: "right" });
      await page.waitForSelector(".kn-context-menu .kn-menu-item", { timeout: 5000 });
      await page.locator(".kn-context-menu .kn-menu-item", { hasText: "复制绝对路径" }).first().click();
      await page.waitForTimeout(250);
      const copyAbs = await page.evaluate(() => ({
        calls: window.__knCopyCalls ?? [],
        toast: document.querySelector(".kn-toast")?.textContent?.trim() ?? "",
        vault: window.__kn.getState().vault,
      }));
      check(
        "复制绝对路径：文件夹「子目录」→ 节点绝对路径（系统分隔符），toast「已复制绝对路径」（ArcMD copypath.go:40-65、:107-116）",
        copyAbs.calls.length === 1 &&
          copyAbs.calls[0] === path.join(copyAbs.vault, "子目录") &&
          copyAbs.toast.includes("已复制绝对路径"),
        JSON.stringify(copyAbs),
      );
      const dirOpen = await page.evaluate(
        (p) => window.__kn.getState().expanded.some((e) => e.toLowerCase() === p.toLowerCase()),
        path.join(vault, "子目录"),
      );
      if (!dirOpen) await page.locator(".kn-tree-row", { hasText: "子目录" }).first().click();
      await page.waitForSelector(".kn-tree-row:has-text('嵌套.md')", { timeout: 5000 });
      await page.evaluate(() => { window.__knCopyCalls = []; });
      await page.locator(".kn-tree-row", { hasText: "嵌套.md" }).first().click({ button: "right" });
      await page.waitForSelector(".kn-context-menu .kn-menu-item", { timeout: 5000 });
      await page.locator(".kn-context-menu .kn-menu-item", { hasText: "复制相对路径" }).first().click();
      await page.waitForTimeout(250);
      const copyNested = await page.evaluate((p) => {
        const calls = window.__knCopyCalls ?? [];
        window.__kn.setCopyText(null);
        return { calls, expected: p };
      }, path.join(vault, "子目录", "嵌套.md"));
      check(
        "复制嵌套文件的相对路径：子目录/嵌套.md（正斜杠按库根，ArcMD copypath.go:20 ToSlash）",
        copyNested.calls.length === 1 && copyNested.calls[0] === "子目录/嵌套.md",
        JSON.stringify(copyNested),
      );
      // ── 排序方式（ArcMD sidebar.go:3062-3085 sortMenu）：文件夹与根目录右键菜单里都有三项单选 ──
      await page.locator(".kn-tree-row", { hasText: "子目录" }).first().click({ button: "right" });
      await page.waitForSelector(".kn-context-menu .kn-menu-sub-toggle", { timeout: 5000 });
      await page.locator(".kn-context-menu .kn-menu-sub-toggle").click();
      await page.waitForSelector(".kn-menu-subitems .kn-submenu-item", { timeout: 3000 });
      const sortMenuInfo = await page.evaluate(() => ({
        toggle: document.querySelector(".kn-context-menu .kn-menu-sub-toggle")?.textContent?.trim() ?? "",
        hasPopup: document.querySelector(".kn-context-menu .kn-menu-sub-toggle")?.getAttribute("aria-haspopup") ?? "",
        expanded: document.querySelector(".kn-context-menu .kn-menu-sub-toggle")?.getAttribute("aria-expanded") ?? "",
        choices: [...document.querySelectorAll(".kn-menu-subitems .kn-submenu-item")].map((el) => ({
          label: (el.textContent ?? "").trim(),
          checked: el.getAttribute("aria-checked"),
          role: el.getAttribute("role"),
        })),
      }));
      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
      check(
        "排序方式（ArcMD sidebar.go:3062-3085 sortMenu）：文件夹右键菜单里「排序方式」就地展开三项单选（手动排序 / 按名称 / 按修改时间（新→旧）），默认勾选手动排序",
        sortMenuInfo.toggle.endsWith("排序方式") &&
          sortMenuInfo.hasPopup === "menu" &&
          sortMenuInfo.expanded === "true" &&
          sortMenuInfo.choices.length === 3 &&
          sortMenuInfo.choices[0].label.endsWith("手动排序") &&
          sortMenuInfo.choices[0].checked === "true" &&
          sortMenuInfo.choices[1].label === "按名称" &&
          sortMenuInfo.choices[2].label === "按修改时间（新→旧）" &&
          sortMenuInfo.choices.every((c) => c.role === "menuitemradio"),
        JSON.stringify(sortMenuInfo),
      );
      await page.evaluate(() => {
        const tree = document.querySelector(".kn-tree");
        if (!tree) return;
        const r = tree.getBoundingClientRect();
        tree.dispatchEvent(
          new MouseEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
            clientX: r.left + 60,
            clientY: r.bottom + 20,
          }),
        );
      });
      await page.waitForSelector(".kn-context-menu .kn-menu-sub-toggle", { timeout: 5000 });
      await page.locator(".kn-context-menu .kn-menu-sub-toggle").click();
      await page.waitForSelector(".kn-menu-subitems .kn-submenu-item", { timeout: 3000 });
      const rootSortInfo = await page.evaluate(() => ({
        choices: [...document.querySelectorAll(".kn-menu-subitems .kn-submenu-item")].map((el) => (el.textContent ?? "").trim()),
        checked: document.querySelector(".kn-menu-subitems .kn-submenu-item")?.getAttribute("aria-checked") ?? "",
      }));
      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
      check(
        "排序方式：树空区右键（根目录）也有「排序方式」子菜单，仍然是三项（ArcMD sidebar.go:2724 listMenu 的 sortMenu(m, sp, \"\")）",
        rootSortInfo.choices.length === 3 &&
          rootSortInfo.choices[0].endsWith("手动排序") &&
          rootSortInfo.choices[1] === "按名称" &&
          rootSortInfo.choices[2] === "按修改时间（新→旧）" &&
          rootSortInfo.checked === "true",
        JSON.stringify(rootSortInfo),
      );
      check(
        "侧栏：ArcMD 没有的「首页」置顶卡与三颗工具按钮已去掉（顶部是收藏砖 + 空间头；入口在空间菜单/虚线新建/标题栏）",
        skeleton.pinPresent === false,
        `pinPresent=${String(skeleton.pinPresent)}`,
      );
      check(
        "侧栏 divider：18 高槽、发丝线左右各缩 8（容器外 10 → 距窗口 18）、light rgba(0,0,0,.09)（ArcMD sidebar.go:1482-1504）",
        skeleton.divider !== null && skeleton.divider.h === 18 && skeleton.divider.left === 8 && skeleton.divider.right === 8 &&
          ["rgba(0, 0, 0, 0.09)", "rgba(255, 255, 255, 0.12)"].includes(skeleton.divider.bg),
        skeleton.divider ? JSON.stringify(skeleton.divider) : "没找到 .kn-space-divider",
      );
      check(
        "空间坞：选中库图标 17 px 档（默认 monogram 17×0.85=14.45px、650、G）、加号 16 px（ArcMD sidebar.go:3047 spaceBarGlyph）",
        skeleton.dockCurrentGlyph &&
          (skeleton.dockCurrentGlyph.kind === "svg"
            ? skeleton.dockCurrentGlyph.w === 17 && skeleton.dockCurrentGlyph.h === 17
            : skeleton.dockCurrentGlyph.kind === "mono" &&
              Math.abs(skeleton.dockCurrentGlyph.fontSize - 14.45) < 0.02 &&
              skeleton.dockCurrentGlyph.weight === "650" &&
              skeleton.dockCurrentGlyph.text === "G") &&
          skeleton.dockAddIcon && skeleton.dockAddIcon.w === 16 && skeleton.dockAddIcon.h === 16,
        `选中 ${skeleton.dockCurrentGlyph ? JSON.stringify(skeleton.dockCurrentGlyph) : "没找到"} / 加号 ${skeleton.dockAddIcon ? `${skeleton.dockAddIcon.w}×${skeleton.dockAddIcon.h}` : "没找到"}`,
      );
      check(
        "图标：标题栏按钮图标 16 px（主控档）",
        skeleton.navIcon && skeleton.navIcon.w === 16 && skeleton.navIcon.h === 16,
        skeleton.navIcon ? `${skeleton.navIcon.w}×${skeleton.navIcon.h}` : "没找到标题栏按钮 svg",
      );
      check(
        "空间坞圆点 30×30、圆角 8（ArcMD internal/app/view.go:1181）",
        skeleton.dock && Math.round(skeleton.dock.w) === 30 && Math.round(skeleton.dock.h) === 30 && Math.round(Number.parseFloat(skeleton.dock.radius)) === 8,
        skeleton.dock ? `${skeleton.dock.w}×${skeleton.dock.h} / ${skeleton.dock.radius}` : "没找到 .kn-dock-dot",
      );
      check(
        "空间坞条高 36 / r10、列表 34 高 / space-evenly 均布（ArcMD internal/app/sidebar.go:2821-2837）",
        skeleton.dockBar && Math.round(skeleton.dockBar.h) === 36 && Math.round(Number.parseFloat(skeleton.dockBar.radius)) === 10 &&
          skeleton.dockList && Math.round(skeleton.dockList.h) === 34 &&
          skeleton.dockRow && skeleton.dockRow.justify === "space-evenly" && skeleton.dockRow.height === 34,
        skeleton.dockBar
          ? `条 ${skeleton.dockBar.h}px / ${skeleton.dockBar.radius}，列表 ${skeleton.dockList ? skeleton.dockList.h : "?"}px，行 ${skeleton.dockRow ? `${skeleton.dockRow.justify} / ${skeleton.dockRow.height}px` : "?"}`
          : "没找到 .kn-sidebar-dock",
      );
      check(
        "空间坞左侧 library 按钮（ArcMD internal/app/library.go:1189-1260 libraryFootButton / libraryGlyph）：30×30 r8、28×28 的盒+云+点+三角、浅色 ink rgba(0,0,0,.26) / slot rgba(255,255,255,.7) 或深色 ink rgba(255,255,255,.55) / slot rgba(0,0,0,.5)、title/aria-label「资料库」；坞里只有当前库一个 glyph（不再铺 recent）",
        skeleton.dockLibrary &&
          skeleton.dockLibrary.w === 30 && skeleton.dockLibrary.h === 30 && Math.round(Number.parseFloat(skeleton.dockLibrary.radius)) === 8 &&
          skeleton.dockLibrary.opacity === "1" &&
          skeleton.dockLibrary.title === "资料库" && skeleton.dockLibrary.label === "资料库" &&
          skeleton.dockLibrary.svg && skeleton.dockLibrary.svg.w === 28 && skeleton.dockLibrary.svg.h === 28 && skeleton.dockLibrary.svg.viewBox === "0 0 28 28" &&
          ((skeleton.dockLibrary.ink === "rgba(0, 0, 0, 0.26)" && skeleton.dockLibrary.slot === "rgba(255, 255, 255, 0.7)") ||
            (skeleton.dockLibrary.ink === "rgba(255, 255, 255, 0.55)" && skeleton.dockLibrary.slot === "rgba(0, 0, 0, 0.5)")) &&
          skeleton.dockLibrary.rects === 2 && skeleton.dockLibrary.paths === 2 && skeleton.dockLibrary.circles === 1 &&
          skeleton.dockCurrent === 1 && skeleton.dockRecent === 0,
        skeleton.dockLibrary ? JSON.stringify({ ...skeleton.dockLibrary, dockDots: skeleton.dockDots, dockCurrent: skeleton.dockCurrent, dockRecent: skeleton.dockRecent }) : "没找到 .kn-dock-library",
      );
      await page.locator(".kn-dock-library").click();
      await page.waitForSelector(".kn-vault-menu", { timeout: 3000 });
      const libraryMenu = await page.evaluate(() => ({
        open: Boolean(document.querySelector(".kn-vault-menu")),
        expanded: document.querySelector(".kn-dock-library")?.getAttribute("aria-expanded"),
        items: Array.from(document.querySelectorAll(".kn-vault-menu .kn-menu-item")).map((el) => (el.textContent ?? "").trim()),
      }));
      await page.keyboard.press("Escape");
      await page.waitForTimeout(150);
      const libraryMenuClosed = await page.evaluate(() => ({
        open: Boolean(document.querySelector(".kn-vault-menu")),
        expanded: document.querySelector(".kn-dock-library")?.getAttribute("aria-expanded"),
      }));
      check(
        "空间坞 library 按钮点开标题栏的库菜单（打开库… / 新建库… / 最近打开…），aria-expanded 跟着变，Esc 关掉",
        libraryMenu.open && libraryMenu.expanded === "true" && libraryMenu.items.some((t) => t.includes("打开库…")) && libraryMenu.items.some((t) => t.includes("新建库…")) &&
          !libraryMenuClosed.open && libraryMenuClosed.expanded === "false",
        JSON.stringify({ libraryMenu, libraryMenuClosed }),
      );
      check(
        "虚线「＋ 新建」行高 28、虚线边（ArcMD 侧栏末尾的虚线行）",
        skeleton.newRow && Math.round(skeleton.newRow.h) === 28 && skeleton.newRow.dashed === "dashed",
        skeleton.newRow ? `${skeleton.newRow.h}px / ${skeleton.newRow.dashed}` : "没找到 .kn-sidebar-new",
      );
      check(
        "虚线「＋ 新建」占满侧栏内容宽并居中（ArcMD newDocRow：Justify Center、宽整列，sidebar.go:1509-1554）",
        skeleton.newRow !== null && skeleton.newRow.w >= 225 && skeleton.newRow.justify === "center",
        skeleton.newRow ? `宽 ${skeleton.newRow.w}px / justify ${skeleton.newRow.justify}` : "没找到 .kn-sidebar-new",
      );
      check(
        "标题栏有侧栏 / 后退 / 前进 / 首页四个按钮，面包屑有当前页",
        skeleton.navCount >= 4 && skeleton.crumb,
        `标题栏按钮 ${skeleton.navCount} 个 / 面包屑 ${String(skeleton.crumb)}`,
      );
      check(
        "侧栏空间头与底部空间坞都在（ArcMD 没有的首页卡与工具按钮见上两条）",
        Boolean(skeleton.spaceHead && skeleton.dock),
        skeleton.spaceHead && skeleton.dock
          ? `空间头 ${skeleton.spaceHead.w}×${skeleton.spaceHead.h} / 圆点 ${skeleton.dock.w}×${skeleton.dock.h}`
          : "没找到 .kn-space-head 或 .kn-dock-dot",
      );

      // ── 空间图标选择器（ArcMD internal/app/spaceicons.go:94-103、133-381）──
      const monoBefore = await page.evaluate(() => {
        const head = document.querySelector(".kn-space-head-icon .kn-space-mono");
        const dock = document.querySelector(".kn-dock-dot.is-current .kn-space-mono");
        return {
          head: head ? (head.textContent ?? "").trim() : null,
          dock: dock ? (dock.textContent ?? "").trim() : null,
          headFont: head ? Number.parseFloat(getComputedStyle(head).fontSize) : 0,
          dockFont: dock ? Number.parseFloat(getComputedStyle(dock).fontSize) : 0,
          weight: head ? getComputedStyle(head).fontWeight : "",
          headSvg: document.querySelectorAll(".kn-space-head-icon svg").length,
          dockSvg: document.querySelectorAll(".kn-dock-dot.is-current svg").length,
        };
      });
      check(
        "空间图标：没选图标时回落显示名首字母 monogram（geometry-vault → G；空间头 14.5×0.85≈12.33px、坞 17×0.85=14.45px，font-weight 650，无 svg 立方体；ArcMD spaceicons.go:94-103、sidebar.go:1652-1665）",
        monoBefore.head === "G" && monoBefore.dock === "G" && Math.abs(monoBefore.headFont - 12.325) < 0.02 && Math.abs(monoBefore.dockFont - 14.45) < 0.02 && monoBefore.weight === "650" && monoBefore.headSvg === 0 && monoBefore.dockSvg === 0,
        JSON.stringify(monoBefore),
      );
      await page.locator(".kn-dock-dot.is-current").click();
      await page.waitForSelector(".kn-icon-picker", { timeout: 3000 });
      await page.waitForTimeout(250);
      const picker = await page.evaluate(() => {
        const el = document.querySelector(".kn-icon-picker");
        if (!el) return null;
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        const tabs = [...el.querySelectorAll(".kn-icon-picker-tab")].map((t) => ({
          text: (t.textContent ?? "").trim(),
          active: t.getAttribute("aria-selected") === "true",
          h: Math.round(t.getBoundingClientRect().height),
        }));
        const cells = [...el.querySelectorAll(".kn-icon-cell")];
        const first = cells[0] ?? null;
        const fr = first ? first.getBoundingClientRect() : null;
        const search = el.querySelector(".kn-icon-picker-search");
        const grid = el.querySelector(".kn-icon-picker-grid");
        return {
          w: Math.round(r.width),
          h: Math.round(r.height),
          radius: cs.borderTopLeftRadius,
          padT: cs.paddingTop,
          padL: cs.paddingLeft,
          tabs,
          emojiCells: cells.length,
          cellW: fr ? Math.round(fr.width) : 0,
          cellH: fr ? Math.round(fr.height) : 0,
          cellFont: first ? getComputedStyle(first).fontSize : "",
          searchH: search ? Math.round(search.getBoundingClientRect().height) : 0,
          searchPH: search ? search.getAttribute("placeholder") : "",
          cats: el.querySelectorAll(".kn-icon-cat").length,
          cols: grid ? getComputedStyle(grid).gridTemplateColumns.split(" ").length : 0,
        };
      });
      check(
        "空间图标选择器：272×310 r18 / pad 10 10 8 / 6 列 32 格 font 21 / tabs 26、搜索 26 / 8 分类 / 1870 个 emoji（ArcMD spaceicons.go:133-381 + emojidata.go 全量）",
        !!picker &&
          picker.w === 272 &&
          picker.h === 310 &&
          Math.round(Number.parseFloat(picker.radius)) === 18 &&
          picker.padT === "10px" &&
          picker.padL === "10px" &&
          picker.cols === 6 &&
          picker.cellW === 32 &&
          picker.cellH === 32 &&
          picker.cellFont === "21px" &&
          picker.searchH === 26 &&
          picker.searchPH === "搜索表情符号" &&
          picker.tabs.length === 2 &&
          picker.tabs[0].text === "表情符号" &&
          picker.tabs[0].active &&
          picker.tabs[0].h === 26 &&
          picker.tabs[1].text === "图标集" &&
          picker.cats === 8 &&
          picker.emojiCells === 1870,
        JSON.stringify(picker),
      );
      const catBar = await page.evaluate(() => {
        const buttons = [...document.querySelectorAll(".kn-icon-picker .kn-icon-cat")];
        return buttons.map((b) => {
          const svg = b.querySelector("svg");
          const r = b.getBoundingClientRect();
          return {
            label: b.getAttribute("aria-label") ?? "",
            text: (b.textContent ?? "").trim(),
            svg: !!svg,
            stroke: svg ? svg.getAttribute("stroke-width") ?? "" : "",
            width: svg ? svg.getAttribute("width") ?? "" : "",
            first: svg ? svg.querySelector("path")?.getAttribute("d") ?? "" : "",
            w: Math.round(r.width),
            h: Math.round(r.height),
          };
        });
      });
      check(
        "空间图标选择器的分类条：8 个按钮画 ArcMD 的 Lucide 图案（spaceicons.go:45-54 → face-slightly-smiling / sun / coffee / trophy / truck / gift / heart / flag），14px、stroke-width 2（icons.go:10-12 lucide()）；新增的 4 个路径照抄 spacesymbols.go:78-81，其余 4 个沿用 KN 同名自绘",
        catBar.length === 8 &&
          catBar.map((c) => c.label).join("|") === "表情|自然|食物|活动|旅行|物品|符号|旗帜" &&
          catBar.every((c) => c.svg && c.text === "" && c.stroke === "2" && c.width === "14" && c.w === 28 && c.h === 26) &&
          catBar[0].first === "M15 10V9" &&
          catBar[2].first === "M10 2v2" &&
          catBar[3].first === "M10 14.66V17a1 1 0 0 1-1 1 2 2 0 0 0-2 2v2" &&
          catBar[4].first === "M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2" &&
          catBar[6].first.startsWith("M2 9.5a5.5 5.5 0 0 1 9.591-3.676"),
        JSON.stringify(catBar),
      );
      await page.evaluate(() => window.__kn.setGlass(false));
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(reports, "geometry-spaceicon.png") });
      await page.evaluate(() => window.__kn.setGlass(true));
      await page.waitForTimeout(200);
      await page.locator(".kn-icon-picker-search").fill("hot beverage");
      await page.waitForTimeout(150);
      const hotBeverage = await page.evaluate(() => [...document.querySelectorAll(".kn-icon-picker-grid .kn-icon-cell")].map((c) => (c.textContent ?? "").trim()));
      check("空间图标选择器：按英文名搜索（hot beverage → ☕ 一个，ArcMD searchEmoji 全部词命中）", hotBeverage.length === 1 && hotBeverage[0] === "☕", JSON.stringify(hotBeverage));
      await page.locator(".kn-icon-picker-search").fill("grinning face");
      await page.waitForTimeout(150);
      const multiWord = await page.evaluate(() => [...document.querySelectorAll(".kn-icon-picker-grid .kn-icon-cell")].map((c) => (c.textContent ?? "").trim()));
      check("空间图标选择器：多词要每个词都出现（grinning face → 5 个，ArcMD searchEmoji）", multiWord.length === 5, JSON.stringify(multiWord));
      await page.locator(".kn-icon-picker-search").fill("seedling");
      await page.waitForTimeout(150);
      const seedling = await page.locator('.kn-icon-picker-grid button[aria-label^="🌱"]').count();
      check("空间图标选择器：seedling → 🌱", seedling === 1, "rows=" + seedling);
      await page.locator('.kn-icon-picker-grid button[aria-label^="🌱"]').click();
      await page.waitForFunction(() => !document.querySelector(".kn-icon-picker"), null, { timeout: 3000 });
      const pickedEmoji = await page.evaluate(() => {
        const s = window.__kn.getState();
        const dock = document.querySelector(".kn-dock-dot.is-current .kn-space-emoji");
        const head = document.querySelector(".kn-space-head-icon .kn-space-emoji");
        return { icon: s.spaceIcons?.[s.vault] ?? null, dock: dock ? (dock.textContent ?? "") : null, head: head ? (head.textContent ?? "") : null };
      });
      check(
        "空间图标：选 🌱 后写进状态，空间坞选中格（17px）与空间头（14.5px）都换成 emoji",
        pickedEmoji.icon === "🌱" && pickedEmoji.dock === "🌱" && pickedEmoji.head === "🌱",
        JSON.stringify(pickedEmoji),
      );
      await page.locator(".kn-dock-dot.is-current").click();
      await page.waitForSelector(".kn-icon-picker", { timeout: 3000 });
      await page.waitForTimeout(200);
      await page.locator(".kn-icon-picker-tab", { hasText: "图标集" }).click();
      await page.waitForTimeout(150);
      const symbols = await page.evaluate(() => {
        const cells = [...document.querySelectorAll(".kn-icon-cell.is-symbol")];
        return { count: cells.length, firstLabel: cells[0]?.getAttribute("aria-label") ?? "", lastLabel: cells[cells.length - 1]?.getAttribute("aria-label") ?? "" };
      });
      check(
        "空间图标选择器：图标集 tab 列 56 个 Lucide glyph（ArcMD spacesymbols.go 的 spaceSymbols 顺序：star … tram-front）",
        symbols.count === 56 && symbols.firstLabel === "图标 star" && symbols.lastLabel === "图标 tram-front",
        JSON.stringify(symbols),
      );
      await page.evaluate(() => window.__kn.setGlass(false));
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(reports, "geometry-spaceicon-symbols.png") });
      await page.evaluate(() => window.__kn.setGlass(true));
      await page.waitForTimeout(200);
      await page.locator('.kn-icon-cell.is-symbol[aria-label="图标 star"]').click();
      await page.waitForFunction(() => !document.querySelector(".kn-icon-picker"), null, { timeout: 3000 });
      const pickedSymbol = await page.evaluate(() => {
        const s = window.__kn.getState();
        return {
          icon: s.spaceIcons?.[s.vault] ?? null,
          dockEmoji: document.querySelectorAll(".kn-dock-dot.is-current .kn-space-emoji").length,
          dockSvg: document.querySelectorAll(".kn-dock-dot.is-current svg").length,
          headSvg: document.querySelectorAll(".kn-space-head-icon svg").length,
        };
      });
      check(
        '空间图标：图标集选 star → spaceIcons[vault] = "icon:star"，坞与空间头改用图标',
        pickedSymbol.icon === "icon:star" && pickedSymbol.dockEmoji === 0 && pickedSymbol.dockSvg === 1 && pickedSymbol.headSvg === 1,
        JSON.stringify(pickedSymbol),
      );
      await page.locator(".kn-dock-dot.is-current").click();
      await page.waitForSelector(".kn-icon-picker", { timeout: 3000 });
      await page.waitForTimeout(200);
      const symTab = await page.evaluate(() => ({
        activeTab:
          [...document.querySelectorAll(".kn-icon-picker-tab")].find((t) => t.getAttribute("aria-selected") === "true")?.textContent?.trim() ?? null,
        symbols: document.querySelectorAll(".kn-icon-cell.is-symbol").length,
      }));
      await page.locator(".kn-icon-picker-remove").click();
      await page.waitForFunction(() => !document.querySelector(".kn-icon-picker"), null, { timeout: 3000 });
      const removed = await page.evaluate(() => {
        const s = window.__kn.getState();
        return {
          key: s.vault in (s.spaceIcons ?? {}),
          mono: document.querySelector(".kn-space-head-icon .kn-space-mono")?.textContent?.trim() ?? "",
          dockMono: document.querySelectorAll(".kn-dock-dot.is-current .kn-space-mono").length,
          headMono: document.querySelectorAll(".kn-space-head-icon .kn-space-mono").length,
          svg: document.querySelectorAll(".kn-dock-dot.is-current svg").length + document.querySelectorAll(".kn-space-head-icon svg").length,
        };
      });
      check(
        "空间图标选择器：当前是 icon:star 重开停在「图标集」；移除图标后回落显示名首字母 monogram（坞与空间头各 1 个 G，无 svg）",
        symTab.activeTab === "图标集" && symTab.symbols === 56 && removed.key === false && removed.mono === "G" && removed.dockMono === 1 && removed.headMono === 1 && removed.svg === 0,
        JSON.stringify({ symTab, removed }),
      );
      await page.locator(".kn-dock-dot.is-current").click();
      await page.waitForSelector(".kn-icon-picker", { timeout: 3000 });
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.querySelector(".kn-icon-picker"), null, { timeout: 3000 });
      check("空间图标选择器：Esc 关闭", true);

      // ── 空间重命名（ArcMD sidebar.go:2756 spaceEditMenu 的「重命名空间…」）：显示名写 spaceNames，不动文件夹。
      const nameBefore = await page.evaluate(() => document.querySelector(".kn-space-head-title")?.textContent?.trim() ?? "");
      await page.locator(".kn-space-head-more").click();
      await page.locator(".kn-context-menu .kn-menu-item", { hasText: "重命名空间…" }).first().click();
      await page.waitForSelector(".kn-space-name-input", { timeout: 3000 });
      const renameInput = await page.evaluate(() => {
        const el = document.querySelector(".kn-space-name-input");
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { value: el.value, focused: document.activeElement === el, h: Math.round(r.height), aria: el.getAttribute("aria-label") };
      });
      await page.locator(".kn-space-name-input").fill("几何 空间");
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => !document.querySelector(".kn-space-name-input"), null, { timeout: 3000 });
      await page.waitForTimeout(150);
      const renamed = await page.evaluate(() => {
        const s = window.__kn.getState();
        return {
          name: s.spaceNames?.[s.vault] ?? null,
          title: document.querySelector(".kn-space-head-title")?.textContent?.trim() ?? "",
          vaultName: document.querySelector(".kn-vault-name")?.textContent?.trim() ?? "",
          mono: document.querySelector(".kn-space-head-icon .kn-space-mono")?.textContent?.trim() ?? "",
        };
      });
      check(
        "空间重命名：菜单「重命名空间…」→ 空间头 22 高行内输入（自动聚焦、预填当前显示名）→ Enter 写 spaceNames，空间头、标题栏与首字母 monogram 换名（几）",
        nameBefore === "geometry-vault" && renameInput !== null && renameInput.value === "geometry-vault" && renameInput.focused && renameInput.h >= 22 && renameInput.h <= 24 && renameInput.aria === "空间名称" && renamed.name === "几何 空间" && renamed.title === "几何 空间" && renamed.vaultName === "几何 空间" && renamed.mono === "几",
        JSON.stringify({ nameBefore, renameInput, renamed }),
      );
      await page.locator(".kn-space-head-more").click();
      await page.locator(".kn-context-menu .kn-menu-item", { hasText: "重命名空间…" }).first().click();
      await page.waitForSelector(".kn-space-name-input", { timeout: 3000 });
      await page.locator(".kn-space-name-input").fill("不保存");
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.querySelector(".kn-space-name-input"), null, { timeout: 3000 });
      await page.waitForTimeout(120);
      const nameAfterEsc = await page.evaluate(() => {
        const s = window.__kn.getState();
        return { name: s.spaceNames?.[s.vault] ?? null, title: document.querySelector(".kn-space-head-title")?.textContent?.trim() ?? "" };
      });
      check("空间重命名：Esc 取消不改名、不留自定义项", nameAfterEsc.name === "几何 空间" && nameAfterEsc.title === "几何 空间", JSON.stringify(nameAfterEsc));

      // ── 首页「文件夹近况」卡（PLAN §54，取值出处 internal/app/spacehome.go:1847-1951）──
      await page.evaluate(() => window.__kn.openHome());
      await page.waitForSelector(".kn-folder-card", { timeout: 10000 });
      const greetRenamed = await page.evaluate(() => document.querySelector(".kn-home-greet")?.textContent?.trim() ?? "");
      check("空间重命名：首页问候语也用自定义空间名（「…，这里是 几何 空间」）", greetRenamed.includes("这里是 几何 空间"), greetRenamed);
      await page.evaluate(() => window.__kn.setSpaceName(window.__kn.getState().vault, ""));
      await page.waitForTimeout(150);
      const nameReset = await page.evaluate(() => {
        const s = window.__kn.getState();
        return {
          key: s.vault in (s.spaceNames ?? {}),
          title: document.querySelector(".kn-space-head-title")?.textContent?.trim() ?? "",
          greet: document.querySelector(".kn-home-greet")?.textContent?.trim() ?? "",
          mono: document.querySelector(".kn-space-head-icon .kn-space-mono")?.textContent?.trim() ?? "",
        };
      });
      check("空间重命名：清空自定义名后回落到文件夹名 geometry-vault（状态、空间头与首字母 monogram、首页问候语）", nameReset.key === false && nameReset.title === "geometry-vault" && nameReset.greet.includes("这里是 geometry-vault") && nameReset.mono === "G", JSON.stringify(nameReset));
      await page.evaluate(() => window.__kn.toggleSidebar?.());
      await page.waitForTimeout(450);
      const folders = await page.evaluate(() => {
        const cards = [...document.querySelectorAll(".kn-folder-card")];
        const first = cards[0] ?? null;
        const size = (el) => {
          if (!el) return null;
          const rect = el.getBoundingClientRect();
          return { w: Math.round(rect.width), h: Math.round(rect.height) };
        };
        const grid = document.querySelector(".kn-folder-grid");
        const gridStyle = grid ? getComputedStyle(grid) : null;
        const body = first ? first.querySelector(".kn-folder-body") : null;
        const bodyStyle = body ? getComputedStyle(body) : null;
        const tab = first ? first.querySelector(".kn-folder-tab") : null;
        const sheet = first ? first.querySelector(".kn-folder-sheet") : null;
        const sheet2 = first ? first.querySelector(".kn-folder-sheet2") : null;
        const dot = first ? first.querySelector(".kn-folder-dot") : null;
        const dotStyle = dot ? getComputedStyle(dot) : null;
        const bars = first ? [...first.querySelectorAll(".kn-folder-bar")] : [];
        const meta = document.querySelector(".kn-home-meta");
        const metaDate = meta ? meta.querySelector(".kn-home-meta-date") : null;
        const metaStyle = meta ? getComputedStyle(meta) : null;
        const metaDateStyle = metaDate ? getComputedStyle(metaDate) : null;
        const folderMetas = [...document.querySelectorAll(".kn-folder-meta")].map((el) => el.textContent ?? "");
        return {
          metaText: meta ? (meta.innerText ?? "").replace(/\s+/g, " ").trim() : "",
          metaDisplay: metaStyle ? metaStyle.display : "",
          metaColumnGap: metaStyle ? metaStyle.columnGap : "",
          metaDateOpacity: metaDateStyle ? metaDateStyle.opacity : "",
          folderMetas,
          count: cards.length,
          tracks: gridStyle ? gridStyle.gridTemplateColumns.split(" ").length : 0,
          gap: gridStyle ? gridStyle.columnGap : "",
          bodyRadius: bodyStyle ? bodyStyle.borderTopLeftRadius : "",
          bodyBorder: bodyStyle ? bodyStyle.borderTopWidth : "",
          bodyShadow: bodyStyle ? bodyStyle.boxShadow : "",
          bodyBg: bodyStyle ? bodyStyle.backgroundImage : "",
          tabSize: size(tab),
          tabRadius: tab ? getComputedStyle(tab).borderTopLeftRadius : "",
          sheetSize: size(sheet),
          sheet2Size: size(sheet2),
          dotSize: size(dot),
          dotRadius: dotStyle ? dotStyle.borderTopLeftRadius : "",
          barCount: bars.length,
          barRadius: bars[0] ? getComputedStyle(bars[0]).borderTopLeftRadius : "",
          barHeights: bars.map((bar) => Math.round(Number.parseFloat(getComputedStyle(bar).height))),
        };
      });
      metrics.folders = folders;
      check(
        "文件夹卡：4 列栅格、列间距 16 px（ArcMD internal/app/spacehome.go:1766-1773）",
        folders.count > 0 && folders.tracks === 4 && Math.round(Number.parseFloat(folders.gap)) === 16,
        `卡片 ${folders.count} 张 / 栅格 ${folders.tracks} 列 / 间距 ${folders.gap}`,
      );
      check(
        "文件夹卡：卡体 r16 + 1 px 描边 + 0 4 14 阴影 + 170° 渐变（spacehome.go:1871-1893）",
        Math.round(Number.parseFloat(folders.bodyRadius)) === 16 &&
          Number.parseFloat(folders.bodyBorder) > 0.5 &&
          Number.parseFloat(folders.bodyBorder) <= 1.01 &&
          /^rgba?\(0, 0, 0[^)]*\) 0px 4px 14px/.test(folders.bodyShadow) &&
          folders.bodyBg.includes("170deg"),
        `${folders.bodyRadius} / ${folders.bodyBorder} / ${folders.bodyShadow}`,
      );
      check(
        "文件夹卡：舌片 64×20 r8、探出的两张纸 34×20 与 34×22 r5（spacehome.go:1857-1868）",
        folders.tabSize &&
          folders.tabSize.w === 64 &&
          folders.tabSize.h === 20 &&
          Math.round(Number.parseFloat(folders.tabRadius)) === 8 &&
          folders.sheetSize &&
          folders.sheetSize.w === 34 &&
          folders.sheetSize.h === 20 &&
          folders.sheet2Size &&
          folders.sheet2Size.w === 34 &&
          folders.sheet2Size.h === 22,
        `舌片 ${folders.tabSize?.w}×${folders.tabSize?.h} / 纸 ${folders.sheetSize?.w}×${folders.sheetSize?.h}、${folders.sheet2Size?.w}×${folders.sheet2Size?.h}`,
      );
      check(
        "文件夹卡：14 根柱 r2、高 3–28；状态点 6×6 r3（spacehome.go:1920-1951、1898-1909）",
        folders.barCount === 14 &&
          Math.round(Number.parseFloat(folders.barRadius)) === 2 &&
          folders.barHeights.every((h) => h >= 3 && h <= 28) &&
          folders.dotSize &&
          folders.dotSize.w === 6 &&
          folders.dotSize.h === 6 &&
          Math.round(Number.parseFloat(folders.dotRadius)) === 3,
        `${folders.barCount} 根 r${folders.barRadius}、高度 ${folders.barHeights.join("/")}；点 ${folders.dotSize?.w}×${folders.dotSize?.h}`,
      );
      check(
        "首页统计：日期「M 月 D 日 · 星期X」+「本周 N 篇更新 · X 字 · 连续 D 天」（ArcMD spacehome.go renderDeskHeader）",
        /^\d{1,2} 月 \d{1,2} 日 · 星期[日一二三四五六] 本周 \d+ 篇更新 · 17 字 · 连续 1 天$/.test(
          folders.metaText,
        ),
        folders.metaText,
      );
      check(
        "首页统计：日期淡、与 pulse 同一条 flex 行（gap 10）；文件夹卡「N 篇文稿 · X 字」",
        folders.metaDisplay === "flex" &&
          Math.round(Number.parseFloat(folders.metaColumnGap)) === 10 &&
          Math.abs(Number.parseFloat(folders.metaDateOpacity) - 0.7) < 0.02 &&
          folders.folderMetas.includes("1 篇文稿 · 4 字") &&
          folders.folderMetas.includes("1 篇文稿 · 13 字"),
        `${folders.metaDisplay} gap ${folders.metaColumnGap} / 日期 opacity ${folders.metaDateOpacity} / ${folders.folderMetas.join(" | ")}`,
      );
      // 截图：关掉玻璃再拍（透明 + mica 的窗口直接截图会变黑块），拍完恢复。
      await page.evaluate(() => window.__kn.setGlass(false));
      await page.waitForTimeout(400);

      // ── 首页「写作足迹」：ArcMD spacehome.go:894-956 开关、1694-1730 卡、2509-2725 日历 ──
      const toggle = await page.evaluate(() => {
        const el = document.querySelector(".kn-home-footprint-toggle");
        if (!el) return null;
        const s = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        const icon = el.querySelector("svg");
        const ir = icon ? icon.getBoundingClientRect() : null;
        return {
          h: Math.round(r.height * 100) / 100,
          radius: s.borderTopLeftRadius,
          gap: s.columnGap,
          padL: s.paddingLeft,
          padR: s.paddingRight,
          fontSize: s.fontSize,
          fontWeight: s.fontWeight,
          expanded: el.getAttribute("aria-expanded"),
          label: el.getAttribute("aria-label"),
          title: el.getAttribute("title"),
          text: (el.textContent ?? "").trim(),
          iconW: ir ? Math.round(ir.width * 100) / 100 : 0,
          iconH: ir ? Math.round(ir.height * 100) / 100 : 0,
        };
      });
      check(
        "写作足迹：pulse 是 22 高 r6 可点开关（pad 0 7 / gap 4 / 12px 500 / chevron 11.5 / aria-label 写作足迹）",
        !!toggle &&
          toggle.h === 22 &&
          Math.round(Number.parseFloat(toggle.radius)) === 6 &&
          Math.round(Number.parseFloat(toggle.gap)) === 4 &&
          toggle.padL === "7px" &&
          toggle.padR === "7px" &&
          toggle.fontSize === "12px" &&
          Number(toggle.fontWeight) === 500 &&
          toggle.label === "写作足迹" &&
          toggle.title === "写作足迹" &&
          toggle.expanded === "false" &&
          Math.abs(toggle.iconW - toggle.iconH) < 0.2 &&
          toggle.iconH >= 11 &&
          toggle.iconH <= 13 &&
          toggle.text.includes("本周 2 篇更新 · 17 字 · 连续 1 天"),
        JSON.stringify(toggle),
      );
      await page.locator(".kn-home-footprint-toggle").click();
      await page.waitForSelector(".kn-heat-card", { timeout: 5000 });
      await page.waitForTimeout(450);
      const heat = await page.evaluate(() => {
        const card = document.querySelector(".kn-heat-card");
        const cs = card ? getComputedStyle(card) : null;
        const cells = [...document.querySelectorAll(".kn-heat-cell")];
        const grid = document.querySelector(".kn-heat-grid");
        const gs = grid ? getComputedStyle(grid) : null;
        const today = document.querySelector(".kn-heat-cell.is-today");
        const first = cells[0] ?? null;
        const fr = first ? first.getBoundingClientRect() : null;
        const tr = today ? today.getBoundingClientRect() : null;
        const toggleEl = document.querySelector(".kn-home-footprint-toggle");
        const ts = toggleEl ? getComputedStyle(toggleEl) : null;
        return {
          cardRadius: cs ? cs.borderTopLeftRadius : "",
          cardPadT: cs ? cs.paddingTop : "",
          cardPadX: cs ? cs.paddingLeft : "",
          cardBorder: cs ? cs.borderTopWidth : "",
          cardGap: cs ? cs.rowGap : "",
          gridCols: gs ? gs.gridTemplateColumns.split(" ").length : 0,
          gridRows: gs ? gs.gridTemplateRows.split(" ").length : 0,
          gridGap: gs ? gs.columnGap : "",
          cellW: fr ? Math.round(fr.width * 100) / 100 : 0,
          cellH: fr ? Math.round(fr.height * 100) / 100 : 0,
          cellRadius: first ? getComputedStyle(first).borderTopLeftRadius : "",
          count: cells.length,
          todayCount: document.querySelectorAll(".kn-heat-cell.is-today").length,
          todayLevel: today ? [...today.classList].find((c) => c.startsWith("kn-heat-l")) ?? "" : "",
          todayW: tr ? tr.width : 0,
          title: (document.querySelector(".kn-heat-title")?.textContent ?? "").trim(),
          hint: (document.querySelector(".kn-heat-hint")?.textContent ?? "").trim(),
          meta: (document.querySelector(".kn-heat-meta")?.textContent ?? "").replace(/\s+/g, " ").trim(),
          readout: (document.querySelector(".kn-heat-readout")?.textContent ?? "").trim(),
          swatches: document.querySelectorAll(".kn-heat-swatch").length,
          months: [...document.querySelectorAll(".kn-heat-month")].map((el) => (el.textContent ?? "").trim()),
          weekdays: [...document.querySelectorAll(".kn-heat-weekdays span")].map((el) => (el.textContent ?? "").trim()),
          expanded: toggleEl ? toggleEl.getAttribute("aria-expanded") : null,
          toggleBg: ts ? ts.backgroundColor : "",
          toggleColor: ts ? ts.color : "",
          closeLabel: document.querySelector(".kn-heat-close")?.getAttribute("aria-label") ?? "",
        };
      });
      check(
        "写作足迹卡：r20 / 1px 边 / 内边距 14 20 / gap 8（ArcMD spacehome.go:1694-1706）",
        heat.cardRadius === "20px" &&
          Number.parseFloat(heat.cardBorder) > 0.5 &&
          Number.parseFloat(heat.cardBorder) <= 1.01 &&
          heat.cardPadT === "14px" &&
          heat.cardPadX === "20px" &&
          heat.cardGap === "8px",
        JSON.stringify({ r: heat.cardRadius, border: heat.cardBorder, padT: heat.cardPadT, padX: heat.cardPadX, gap: heat.cardGap }),
      );
      // 53 周 × 7 行是 371 个位置，但「今天之后」的未来格不画（ArcMD 同）：周六 371 格，周日只剩 365 格。
      const heatExpectedCount = 371 - (6 - new Date().getDay());
      check(
        "写作足迹：53 周 × 7 行（今天及之前 365–371 格，未来格不画），14.5 px 格 / 间距 3.5 / r3；今天一格带 accent 圈（spacehome.go:2509-2659）",
        heat.count === heatExpectedCount &&
          heat.gridCols === 53 &&
          heat.gridRows === 7 &&
          Math.abs(Number.parseFloat(heat.gridGap) - 3.5) < 0.01 &&
          Math.abs(heat.cellW - 14.5) < 0.01 &&
          Math.abs(heat.cellH - 14.5) < 0.01 &&
          Math.abs(Number.parseFloat(heat.cellRadius) - 3) < 0.05 &&
          heat.todayCount === 1 &&
          heat.todayLevel === "kn-heat-l2",
        `${heat.count} 格 ${heat.gridCols}×${heat.gridRows} / ${heat.cellW}×${heat.cellH} gap ${heat.gridGap} r${heat.cellRadius} / 今天 ${heat.todayCount} 格 ${heat.todayLevel}`,
      );
      check(
        "写作足迹：足迹标题 + 提示 + meta「近一年 N 次更新 · 最长连续 D 天」+ 读数 + 少…多 5 档 + 月/周一三五标签（spacehome.go:1707-1727、2663-2723）",
        heat.title === "足迹" &&
          heat.hint === "点任意一天查看当天更新，再点一次取消。" &&
          /^近一年 \d+ 次更新 · 最长连续 \d+ 天$/.test(heat.meta) &&
          /^\d{1,2} 月 \d{1,2} 日（今天） · 修改 2 篇$/.test(heat.readout) &&
          heat.swatches === 5 &&
          heat.months.length >= 2 &&
          heat.weekdays.join("") === "一三五" &&
          heat.expanded === "true" &&
          heat.toggleBg !== "rgba(0, 0, 0, 0)" &&
          heat.closeLabel === "收起足迹",
        JSON.stringify({ title: heat.title, meta: heat.meta, readout: heat.readout, swatches: heat.swatches, months: heat.months, weekdays: heat.weekdays, expanded: heat.expanded }),
      );
      await page.locator(".kn-heat-cell.is-today").click();
      await page.waitForSelector(".kn-heat-cell.is-selected", { timeout: 2000 });
      const picked = await page.evaluate(() => ({
        selected: document.querySelectorAll(".kn-heat-cell.is-selected").length,
        chip: (document.querySelector(".kn-heat-clear")?.textContent ?? "").trim(),
        docs: [...document.querySelectorAll(".kn-heat-doc")].map((el) => (el.textContent ?? "").trim()),
        readout: (document.querySelector(".kn-heat-readout")?.textContent ?? "").trim(),
      }));
      check(
        "写作足迹：点今天 → 格选中 / 当天文档药丸（正文、嵌套）/ 取消选中日期；读数仍是今天（spacehome.go:2543-2579、2688-2713）",
        picked.selected === 1 &&
          picked.chip.includes("取消选中日期") &&
          picked.docs.length === 2 &&
          picked.docs.includes("正文") &&
          picked.docs.includes("嵌套") &&
          /修改 2 篇$/.test(picked.readout),
        JSON.stringify(picked),
      );
      await page.screenshot({ path: path.join(reports, "geometry-footprint.png") });
      await page.locator(".kn-heat-clear").click();
      await page.waitForTimeout(150);
      const cleared = await page.evaluate(() => ({
        selected: document.querySelectorAll(".kn-heat-cell.is-selected").length,
        docs: document.querySelectorAll(".kn-heat-doc").length,
        chip: document.querySelectorAll(".kn-heat-clear").length,
      }));
      check(
        "写作足迹：取消选中日期后没有 is-selected 格与药丸",
        cleared.selected === 0 && cleared.docs === 0 && cleared.chip === 0,
        JSON.stringify(cleared),
      );
      // ── 热力档按空间首色 HSB 着色 + 选中日期后其余有更新的格淡出（ArcMD theme.go:2153-2192、spacehome.go:2646-2648）──
      const heatTint = await page.evaluate(() => {
        const resolve = (value) => {
          const probe = document.createElement("span");
          probe.style.position = "absolute";
          probe.style.visibility = "hidden";
          probe.style.color = value;
          document.body.appendChild(probe);
          const out = getComputedStyle(probe).color;
          probe.remove();
          return out;
        };
        const root = getComputedStyle(document.documentElement);
        const vars = [0, 1, 2, 3, 4].map((i) => root.getPropertyValue(`--kn-heat-${i}`).trim());
        const swatches = [...document.querySelectorAll(".kn-heat-swatch")].map((el) => getComputedStyle(el).backgroundColor);
        return { vars, swatches, resolved: vars.map(resolve), border: root.getPropertyValue("--kn-heat-border").trim() };
      });
      check(
        "热力档按空间首色 HSB 着色（ArcMD theme.go:2153-2192 spaceDeskHeatPalette）：5 个图例 swatch 的 computed 背景 = html 上的 --kn-heat-0..4，不是无彩 greens；边框变量 --kn-heat-border 是 rgba",
        heatTint.vars.length === 5 &&
          heatTint.vars.every((v) => /^#[0-9a-f]{6}$/.test(v)) &&
          heatTint.swatches.length === 5 &&
          heatTint.resolved.every((c, i) => c === heatTint.swatches[i]) &&
          heatTint.swatches[0] !== "rgb(235, 237, 240)" &&
          heatTint.swatches[0] !== "rgb(42, 46, 55)" &&
          heatTint.border.startsWith("rgba("),
        JSON.stringify(heatTint),
      );
      // 测试库两篇都写于今天：先把 嵌套.md 的 mtime 拨到昨天并等索引刷新，选中今天时昨天那格（level 1）应淡出，
      // 再把 mtime 拨回去、等索引刷新，后面「修改 2 篇」的读数才不受影响。
      // 只 utimes 不触发展示：refresh_files 在内容没变时只 insert_note 就 continue（index.rs:1094-1096）不 emit，
      // 所以同时写一笔内容让 watcher 推送 vault-changed。
      const nestedHeatPath = path.join(vault, "子目录", "嵌套.md");
      const nestedStat = await fsp.stat(nestedHeatPath);
      const nestedHeatSource = await fsp.readFile(nestedHeatPath, "utf8");
      const yesterdayMs = nestedStat.mtimeMs - 24 * 60 * 60 * 1000;
      const waitNoteMtime = (ms) =>
        page.waitForFunction(
          ({ p, target }) => {
            const note = window.__kn.getState().notes.find((n) => n.path.toLowerCase() === p.toLowerCase());
            return !!note && Math.abs(note.mtimeMs - target) < 5000;
          },
          { p: nestedHeatPath, target: ms },
          { timeout: 8000 },
        );
      await fsp.writeFile(nestedHeatPath, `${nestedHeatSource}\n<!-- heat dim probe -->\n`, "utf8");
      await fsp.utimes(nestedHeatPath, new Date(yesterdayMs), new Date(yesterdayMs));
      await waitNoteMtime(yesterdayMs);
      await page.locator(".kn-heat-cell.is-today").click();
      await page.waitForSelector(".kn-heat-cell.is-selected", { timeout: 2000 });
      await page.waitForTimeout(150);
      const heatDim = await page.evaluate(() => {
        const cells = [...document.querySelectorAll(".kn-heat-cell")];
        const dimmed = cells.filter((el) => el.style.background !== "");
        const sel = document.querySelector(".kn-heat-cell.is-selected");
        return {
          dimmed: dimmed.length,
          sample: dimmed[0] ? dimmed[0].style.background : "",
          classes: dimmed.slice(0, 3).map((el) => el.className),
          selInline: sel ? sel.style.background : null,
        };
      });
      await page.screenshot({ path: path.join(reports, "geometry-heat-tint.png") });
      await page.locator(".kn-heat-clear").click();
      await page.waitForTimeout(150);
      await fsp.writeFile(nestedHeatPath, nestedHeatSource, "utf8");
      await fsp.utimes(nestedHeatPath, new Date(nestedStat.mtimeMs), new Date(nestedStat.mtimeMs));
      await waitNoteMtime(nestedStat.mtimeMs);
      check(
        "热力档选中某天后其余有更新的格朝 heat[0] 混 45%（spacehome.go:2646-2648）：把 嵌套.md 的 mtime 拨到昨天后点今天，昨天那格 inline background 是 color-mix 55% / 45%，选中格不带 inline 背景",
        heatDim.dimmed === 1 &&
          heatDim.sample.includes("color-mix") &&
          heatDim.sample.includes("55%") &&
          heatDim.sample.includes("--kn-heat-1") &&
          heatDim.selInline === "",
        JSON.stringify(heatDim),
      );

      await page.locator(".kn-heat-close").click();
      await page.waitForTimeout(200);
      const closed = await page.evaluate(() => ({
        open: !!document.querySelector(".kn-heat-card"),
        expanded: document.querySelector(".kn-home-footprint-toggle")?.getAttribute("aria-expanded") ?? null,
      }));
      check(
        "写作足迹：✕（aria-label 收起足迹）收起后卡消失、aria-expanded 回 false",
        closed.open === false && closed.expanded === "false",
        JSON.stringify(closed),
      );
      // 拍首页（关掉玻璃后）。
      await page.screenshot({ path: path.join(reports, "geometry-home.png") });
      await page.evaluate(() => window.__kn.setGlass(true));
      await page.waitForTimeout(200);

      // ── 收藏瓷砖右键菜单（ArcMD favorites.go:293-312）──────────
      // 前面为了量首页宽度把侧栏收起来了，这里先打开才能右键瓷砖。
      if (!(await page.evaluate(() => window.__kn.getState().sidebarOpen))) {
        await page.evaluate(() => window.__kn.toggleSidebar());
        await page.waitForTimeout(350);
      }
      const favMenuPath = path.join(vault, "正文.md");
      await page.evaluate((p) => window.__kn.toggleFavorite(p), favMenuPath);
      await page.waitForSelector(".kn-favorite-tile", { timeout: 5000 });
      await page.waitForTimeout(150);
      const favTileBox = await page.evaluate(() => {
        const el = document.querySelector(".kn-favorite-tile");
        const r = el?.getBoundingClientRect();
        return el && r
          ? { w: Math.round(r.width), h: Math.round(r.height), radius: getComputedStyle(el).borderRadius }
          : null;
      });
      await page.locator(".kn-favorite-tile").first().click({ button: "right" });
      await page.waitForSelector(".kn-context-menu .kn-menu-item", { timeout: 5000 });
      const favMenuInfo = await page.evaluate(() => ({
        items: [...document.querySelectorAll(".kn-context-menu .kn-menu-item")].map((el) => (el.textContent ?? "").trim()),
        seps: document.querySelectorAll(".kn-context-menu .kn-menu-sep").length,
      }));
      await page.screenshot({ path: path.join(reports, "geometry-favmenu.png") });
      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
      await page.evaluate((p) => window.__kn.toggleFavorite(p), favMenuPath);
      await page.waitForTimeout(200);
      const favMenuCleared = await page.evaluate(() => ({
        tiles: document.querySelectorAll(".kn-favorite-tile").length,
        favorites: window.__kn.getState().favorites.length,
      }));
      await page.evaluate(() => window.__kn.toggleSidebar());
      await page.waitForTimeout(200);
      check(
        "收藏瓷砖右键菜单（ArcMD favorites.go:293-312）：重命名… / 从收藏中移除 / — / 复制相对路径 / 复制绝对路径 / 在资源管理器中显示；瓷砖仍占满列（≥100 宽）47 高 r13，分屏与「复制」未搬记 PLAN §84",
        favTileBox !== null &&
          favTileBox.w >= 100 &&
          favTileBox.h === 47 &&
          favTileBox.radius === "13px" &&
          favMenuInfo.items.length === 5 &&
          favMenuInfo.items[0] === "重命名…" &&
          favMenuInfo.items[1] === "从收藏中移除" &&
          favMenuInfo.items[2] === "复制相对路径" &&
          favMenuInfo.items[3] === "复制绝对路径" &&
          favMenuInfo.items[4] === "在资源管理器中显示" &&
          favMenuInfo.seps === 1 &&
          favMenuCleared.tiles === 0 &&
          favMenuCleared.favorites === 0,
        JSON.stringify({ favTileBox, favMenuInfo, favMenuCleared }),
      );

      // ── 清理未引用附件…（ArcMD attachments_cleanup.go:334-384 scanUnusedAttachments / :510-600 attachmentCleanupView）──
      const cleanupDir = path.join(vault, "assets");
      await fsp.mkdir(cleanupDir, { recursive: true });
      await fsp.writeFile(path.join(cleanupDir, "未引用图.png"), "u".repeat(1500));
      await fsp.writeFile(path.join(cleanupDir, "未引用的第二张.gif"), "g".repeat(2048));
      if (!(await page.evaluate(() => window.__kn.getState().sidebarOpen))) {
        await page.evaluate(() => window.__kn.toggleSidebar());
        await page.waitForTimeout(350);
      }
      await page.locator(".kn-space-head").hover();
      await page.locator(".kn-space-head-more").click();
      await page.waitForSelector(".kn-context-menu .kn-menu-item", { timeout: 5000 });
      const cleanupMenuItems = await page.evaluate(() =>
        [...document.querySelectorAll(".kn-context-menu .kn-menu-item")].map((el) => (el.textContent ?? "").trim()),
      );
      await page.locator(".kn-context-menu .kn-menu-item", { hasText: "清理未引用附件…" }).click();
      await page.waitForSelector(".kn-cleanup", { timeout: 5000 });
      await page.waitForTimeout(250); // kn-pop 150ms 的 scale(0.97) 走完再量宽
      const cleanupDialog = await page.evaluate(() => {
        const el = document.querySelector(".kn-cleanup");
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        const rows = [...document.querySelectorAll(".kn-cleanup-item")];
        const btn = document.querySelector(".kn-cleanup .kn-dialog-actions .is-primary");
        return {
          title: document.querySelector("#kn-cleanup-title")?.textContent?.trim() ?? "",
          role: el.getAttribute("role"),
          modal: el.getAttribute("aria-modal"),
          w: Math.round(rect.width),
          radius: style.borderRadius,
          boxSizing: style.boxSizing,
          hint: document.querySelector(".kn-cleanup-hint")?.textContent?.trim() ?? "",
          rels: rows.map((row) => row.querySelector(".kn-cleanup-rel")?.textContent?.trim() ?? ""),
          sizes: rows.map((row) => row.querySelector(".kn-cleanup-size")?.textContent?.trim() ?? ""),
          checked: [...document.querySelectorAll(".kn-cleanup-item input[type=checkbox]")].map((el) => el.checked),
          count: document.querySelector(".kn-cleanup-count")?.textContent?.trim() ?? "",
          button: btn?.textContent?.trim() ?? "",
          buttonDisabled: btn?.disabled ?? null,
          allLabel: document.querySelector(".kn-cleanup-head input[type=checkbox]")?.getAttribute("aria-label") ?? "",
          allChecked: document.querySelector(".kn-cleanup-head input[type=checkbox]")?.checked ?? null,
          stateOpen: window.__kn.getState().cleanupOpen,
          stateItems: window.__kn.getState().cleanupItems.length,
        };
      });
      await page.screenshot({ path: path.join(reports, "geometry-cleanup.png") });
      await page.locator(".kn-cleanup-head .kn-cleanup-check input").click();
      await page.waitForTimeout(120);
      const cleanupNone = await page.evaluate(() => {
        const btn = document.querySelector(".kn-cleanup .kn-dialog-actions .is-primary");
        return {
          count: document.querySelector(".kn-cleanup-count")?.textContent?.trim() ?? "",
          button: btn?.textContent?.trim() ?? "",
          buttonDisabled: btn?.disabled ?? null,
        };
      });
      await page.locator(".kn-cleanup-item input[type=checkbox]").first().click();
      await page.waitForTimeout(120);
      const cleanupOne = await page.evaluate(() => {
        const btn = document.querySelector(".kn-cleanup .kn-dialog-actions .is-primary");
        return {
          count: document.querySelector(".kn-cleanup-count")?.textContent?.trim() ?? "",
          button: btn?.textContent?.trim() ?? "",
          buttonDisabled: btn?.disabled ?? null,
        };
      });
      await page.keyboard.press("Escape");
      await page.waitForSelector(".kn-cleanup", { state: "detached", timeout: 3000 });
      const cleanupClosed = await page.evaluate(() => ({
        open: window.__kn.getState().cleanupOpen,
        items: window.__kn.getState().cleanupItems.length,
      }));
      await fsp.rm(cleanupDir, { recursive: true, force: true });
      check(
        "空间菜单「清理未引用附件…」（ArcMD attachments_cleanup.go:334-384 scanUnusedAttachments / :510-600 attachmentCleanupView）：520 宽 10 圆角 box-sizing border-box，标题「清理未引用附件」、提示列出 2 个/3.5 KB、两行 rel（assets/未引用图.png 1.5 KB、assets/未引用的第二张.gif 2.0 KB）、全选默认勾上（aria-label 全选未引用附件）、已选 2 / 2 项（3.5 KB）、主按钮「移至废纸篓 (2)」",
        cleanupMenuItems.includes("清理未引用附件…") &&
          cleanupDialog !== null &&
          cleanupDialog.title === "清理未引用附件" &&
          cleanupDialog.role === "dialog" &&
          cleanupDialog.modal === "true" &&
          cleanupDialog.w >= 519 && cleanupDialog.w <= 521 &&
          cleanupDialog.radius === "10px" &&
          cleanupDialog.boxSizing === "border-box" &&
          cleanupDialog.hint === "共发现 2 个未引用附件，合计 3.5 KB；清理后将移入「最近删除」，30 天内可恢复。" &&
          cleanupDialog.rels.join("|") === "assets/未引用图.png|assets/未引用的第二张.gif" &&
          cleanupDialog.sizes.join("|") === "1.5 KB|2.0 KB" &&
          cleanupDialog.checked.join(",") === "true,true" &&
          cleanupDialog.count === "已选 2 / 2 项（3.5 KB）" &&
          cleanupDialog.button === "移至废纸篓 (2)" &&
          cleanupDialog.buttonDisabled === false &&
          cleanupDialog.allLabel === "全选未引用附件" &&
          cleanupDialog.allChecked === true &&
          cleanupDialog.stateOpen === true &&
          cleanupDialog.stateItems === 2,
        JSON.stringify(cleanupDialog),
      );
      check(
        "清理未引用附件对话框：取消全选 → 已选 0 / 2 项（0 B）、按钮「移至废纸篓 (0)」禁用；勾回第一项 → 已选 1 / 2 项（1.5 KB）、「移至废纸篓 (1)」启用；Esc 关掉对话框、cleanupOpen=false 且 cleanupItems 清空",
        cleanupNone.count === "已选 0 / 2 项（0 B）" &&
          cleanupNone.button === "移至废纸篓 (0)" &&
          cleanupNone.buttonDisabled === true &&
          cleanupOne.count === "已选 1 / 2 项（1.5 KB）" &&
          cleanupOne.button === "移至废纸篓 (1)" &&
          cleanupOne.buttonDisabled === false &&
          cleanupClosed.open === false &&
          cleanupClosed.items === 0,
        JSON.stringify({ cleanupNone, cleanupOne, cleanupClosed }),
      );
      // ── 附件目录（ArcMD sidebar.go:2764-2798 子菜单 / attachmentdir.go:93-136 resolveDocAssetDest）──
      await page.locator(".kn-space-head").hover();
      await page.locator(".kn-space-head-more").click();
      await page.waitForSelector(".kn-context-menu .kn-menu-item", { timeout: 5000 });
      const attachToggle = page.locator(".kn-context-menu .kn-menu-item", { hasText: "附件目录" }).first();
      const attachBefore = await attachToggle.evaluate((el) => ({
        tag: el.tagName,
        haspopup: el.getAttribute("aria-haspopup"),
        expanded: el.getAttribute("aria-expanded"),
        subitems: document.querySelectorAll(".kn-menu-subitems").length,
      }));
      await attachToggle.click();
      await page.waitForSelector('.kn-menu-subitems[aria-label="附件目录"] [role="menuitemradio"]', { timeout: 3000 });
      const attachMenu = await page.evaluate(() => ({
        labels: [...document.querySelectorAll('.kn-menu-subitems[aria-label="附件目录"] [role="menuitemradio"]')].map((el) => el.textContent?.trim() ?? ""),
        checked: [...document.querySelectorAll('.kn-menu-subitems[aria-label="附件目录"] [role="menuitemradio"]')].map((el) => el.getAttribute("aria-checked")),
      }));
      await page.waitForTimeout(250); // kn-pop 弹出动画结束再截
      await page.screenshot({ path: path.join(reports, "geometry-attachdir.png") });
      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
      const attachClosed = await page.evaluate(() => document.querySelector(".kn-context-menu") === null);
      check(
        "空间菜单「附件目录」可展开：aria-haspopup=menu、aria-expanded 由 false 变 true；三档单选项依次 文档旁的 assets（默认）/ 文档旁的 assets/文档名 / 文档同名的 .assets，默认档 aria-checked=true；Esc 关掉菜单",
        attachBefore.tag === "BUTTON" &&
          attachBefore.haspopup === "menu" &&
          attachBefore.expanded === "false" &&
          attachBefore.subitems === 0 &&
          attachMenu.labels.join("|") === "文档旁的 assets（默认）|文档旁的 assets/文档名|文档同名的 .assets" &&
          attachMenu.checked.join(",") === "true,false,false" &&
          attachClosed === true,
        JSON.stringify({ attachBefore, attachMenu, attachClosed }),
      );
      // ── 附件目录子菜单的「自定义默认目录名…」（ArcMD attachmentdir.go:458-522 openAssetsDirNameModal / :476-522 assetsDirNameView）──
      await page.locator(".kn-space-head").hover();
      await page.locator(".kn-space-head-more").click();
      await page.waitForSelector(".kn-context-menu .kn-menu-item", { timeout: 5000 });
      await page.locator(".kn-context-menu .kn-menu-item", { hasText: "附件目录" }).first().click();
      await page.waitForSelector('.kn-menu-subitems[aria-label="附件目录"] [role="menuitem"]', { timeout: 3000 });
      const customDirItem = await page.evaluate(() =>
        [...document.querySelectorAll('.kn-menu-subitems[aria-label="附件目录"] [role="menuitem"]')].map((el) => el.textContent?.trim() ?? ""),
      );
      await page.locator('.kn-menu-subitems[aria-label="附件目录"] [role="menuitem"]', { hasText: "自定义默认目录名…" }).first().click();
      await page.waitForSelector(".kn-assetsname", { timeout: 3000 });
      await page.waitForTimeout(250);
      const nameDialog = await page.evaluate(() => {
        const el = document.querySelector(".kn-assetsname");
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        const input = el.querySelector('input[type="text"]');
        return {
          width: Math.round(rect.width),
          radius: getComputedStyle(el).borderRadius,
          boxSizing: getComputedStyle(el).boxSizing,
          title: document.querySelector("#kn-assetsname-title")?.textContent?.trim() ?? "",
          hint: el.querySelector(".kn-assetsname-hint")?.textContent?.replace(/\s+/g, " ").trim() ?? "",
          placeholder: input?.getAttribute("placeholder") ?? "",
          label: input?.getAttribute("aria-label") ?? "",
          value: input?.value ?? "",
          focused: document.activeElement === input,
          buttons: [...el.querySelectorAll(".kn-dialog-actions button")].map((b) => b.textContent?.trim() ?? ""),
        };
      });
      await page.screenshot({ path: path.join(reports, "geometry-assetsname.png") });
      await page.fill(".kn-assetsname input[type=text]", "a/b");
      await page.waitForTimeout(120);
      const nameInvalid = await page.evaluate(() => ({
        error: document.querySelector(".kn-assetsname-error")?.textContent?.trim() ?? "",
        disabled: document.querySelector(".kn-assetsname .kn-dialog-actions .is-primary")?.hasAttribute("disabled") ?? null,
      }));
      await page.fill(".kn-assetsname input[type=text]", "图片");
      await page.waitForTimeout(120);
      const nameValid = await page.evaluate(() => ({
        error: document.querySelector(".kn-assetsname-error") === null,
        disabled: document.querySelector(".kn-assetsname .kn-dialog-actions .is-primary")?.hasAttribute("disabled") ?? null,
      }));
      await page.click(".kn-assetsname .kn-dialog-actions .is-primary");
      await page.waitForFunction(() => document.querySelector(".kn-assetsname") === null, null, { timeout: 3000 });
      await page.waitForTimeout(250);
      const namedSaved = await page.evaluate((v) => window.__kn.getState().attachmentNames?.[v] ?? null, vault);
      await page.locator(".kn-space-head").hover();
      await page.locator(".kn-space-head-more").click();
      await page.waitForSelector(".kn-context-menu .kn-menu-item", { timeout: 5000 });
      await page.locator(".kn-context-menu .kn-menu-item", { hasText: "附件目录" }).first().click();
      await page.waitForSelector('.kn-menu-subitems[aria-label="附件目录"] [role="menuitemradio"]', { timeout: 3000 });
      const namedMenu = await page.evaluate(() => ({
        labels: [...document.querySelectorAll('.kn-menu-subitems[aria-label="附件目录"] [role="menuitemradio"]')].map((el) => el.textContent?.trim() ?? ""),
        checked: [...document.querySelectorAll('.kn-menu-subitems[aria-label="附件目录"] [role="menuitemradio"]')].map((el) => el.getAttribute("aria-checked")),
      }));
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(reports, "geometry-attachname.png") });
      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
      await page.evaluate((v) => window.__kn.setAttachmentName(v, ""), vault);
      await page.waitForTimeout(250);
      const namedReset = await page.evaluate((v) => !(v in (window.__kn.getState().attachmentNames ?? {})), vault);
      check(
        "空间菜单 附件目录 子菜单多一项「自定义默认目录名…」：点开 380 宽 r10 对话框（标题 自定义默认附件目录名、placeholder assets、默认目录名、聚焦）；输入 a/b 显示错误并禁用确定，填 图片 确定后 attachmentNames 变 图片、菜单三项 label 换成「文档旁的 图片（默认）/文档旁的 图片/文档名/文档同名的 .assets」；setAttachmentName(v,\"\") 删掉覆盖",
        customDirItem.includes("自定义默认目录名…") &&
          nameDialog !== null &&
          nameDialog.width >= 379 && nameDialog.width <= 381 &&
          nameDialog.radius === "10px" &&
          nameDialog.boxSizing === "border-box" &&
          nameDialog.title === "自定义默认附件目录名" &&
          nameDialog.hint === "修改「geometry-vault」在文档旁使用的默认附件目录名称（留空为 assets）。现有目录中的附件不会自动迁移。" &&
          nameDialog.placeholder === "assets" &&
          nameDialog.label === "默认目录名" &&
          nameDialog.value === "" &&
          nameDialog.focused === true &&
          nameDialog.buttons.join("|") === "恢复默认|取消|确定" &&
          nameInvalid.error === "目录名不能为空白符号或包含路径分隔符、特殊字符，也不能使用隐藏名、node_modules 或以 .assets 结尾。" &&
          nameInvalid.disabled === true &&
          nameValid.error === true &&
          nameValid.disabled === false &&
          namedSaved === "图片" &&
          namedMenu.labels.join("|") === "文档旁的 图片（默认）|文档旁的 图片/文档名|文档同名的 .assets" &&
          namedMenu.checked.join(",") === "true,false,false" &&
          namedReset === true,
        JSON.stringify({ customDirItem, nameDialog, nameInvalid, nameValid, namedSaved, namedMenu, namedReset }),
      );
      // ── 更换文件夹…（ArcMD internal/app/spacefolder.go:343-432 relocateSpaceFolder / applySpaceFolderRelocation）──
      const relocateTarget = path.join(vault, "子目录");
      const relocatedDoc = path.join(relocateTarget, "正文.md");
      await openGeoDoc(geoDocMain);
      await page.waitForTimeout(150);
      const favBefore = await page.evaluate(() => window.__kn.getState().favorites.slice());
      const favAdded = !favBefore.some((p) => p.toLowerCase() === geoDocMain.toLowerCase());
      await page.evaluate(
        ({ v, main }) => {
          window.__kn.setSpaceName(v, "几何空间");
          window.__kn.setSpaceIcon(v, "🌿");
          window.__kn.setTreeSort(v, "modified");
          window.__kn.setAttachmentDir(v, "assets-subdir");
          window.__kn.setAttachmentName(v, "图片");
          window.__kn.setPageZoom(1.25);
          const favs = window.__kn.getState().favorites;
          if (!favs.some((p) => p.toLowerCase() === main.toLowerCase())) window.__kn.toggleFavorite(main);
        },
        { v: vault, main: geoDocMain },
      );
      await page.waitForTimeout(200);
      const relocSetup = await page.evaluate((main) => {
        const s = window.__kn.getState();
        return {
          zoom: s.docZooms[main] ?? null,
          name: s.spaceNames[s.vault] ?? null,
          fav: s.favorites.some((p) => p.toLowerCase() === main.toLowerCase()),
        };
      }, geoDocMain);
      const relocateOk = await page.evaluate((t) => window.__kn.relocateSpaceTo(t), relocateTarget);
      await page.waitForTimeout(350);
      const relocated = await page.evaluate(
        ({ target, doc, old }) => {
          const s = window.__kn.getState();
          return {
            vault: s.vault,
            zoom: s.docZooms[doc] ?? null,
            name: s.spaceNames[target] ?? null,
            oldName: old in s.spaceNames,
            icon: s.spaceIcons[target] ?? null,
            treeSort: s.treeSorts[target]?.[target.toLowerCase()] ?? null,
            oldTree: old in s.treeSorts,
            attachDir: s.attachmentDirs[target] ?? null,
            attachName: s.attachmentNames[target] ?? null,
            fav: s.favorites.some((p) => p.toLowerCase() === doc.toLowerCase()),
            recent0: s.recent[0] ?? null,
            recentHasOld: s.recent.some((p) => p.toLowerCase() === old.toLowerCase()),
          };
        },
        { target: relocateTarget, doc: relocatedDoc, old: vault },
      );
      const relocateToast = await page.evaluate(() => document.querySelector(".kn-toast")?.textContent?.trim() ?? "");
      check(
        "空间菜单「更换文件夹…」：relocateSpaceTo(子目录) 把库根换到子目录，并把空间名、图标、树排序（目录键换根）、附件目录与默认名、文档缩放、收藏与最近列表一并搬到新根（ArcMD spacefolder.go:343-432）",
        relocSetup.zoom === 1.25 &&
          relocSetup.name === "几何空间" &&
          relocSetup.fav === true &&
          relocateOk === true &&
          relocated.vault === relocateTarget &&
          relocated.zoom === 1.25 &&
          relocated.name === "几何空间" &&
          relocated.oldName === false &&
          relocated.icon === "🌿" &&
          relocated.treeSort === "modified" &&
          relocated.oldTree === false &&
          relocated.attachDir === "assets-subdir" &&
          relocated.attachName === "图片" &&
          relocated.fav === true &&
          relocated.recent0 === relocateTarget &&
          relocated.recentHasOld === false &&
          relocateToast === `已将「几何空间」的文件夹更改为 ${relocateTarget}。`,
        JSON.stringify({ relocSetup, relocateOk, relocated, relocateToast }),
      );
      const refreshOk = await page.evaluate((t) => window.__kn.relocateSpaceTo(t), relocateTarget);
      await page.waitForTimeout(200);
      const refreshToast = await page.evaluate(() => document.querySelector(".kn-toast")?.textContent?.trim() ?? "");
      const refreshVault = await page.evaluate(() => window.__kn.getState().vault);
      const notFolderOk = await page.evaluate((f) => window.__kn.relocateSpaceTo(f), geoDocMain);
      await page.waitForTimeout(200);
      const notFolderToast = await page.evaluate(() => document.querySelector(".kn-toast")?.textContent?.trim() ?? "");
      const missingDir = path.join(vault, "不存在的文件夹");
      const missingOk = await page.evaluate((d) => window.__kn.relocateSpaceTo(d), missingDir);
      await page.waitForTimeout(200);
      const missingToast = await page.evaluate(() => document.querySelector(".kn-toast")?.textContent?.trim() ?? "");
      const backOk = await page.evaluate((v) => window.__kn.relocateSpaceTo(v), vault);
      await page.waitForTimeout(350);
      const back = await page.evaluate(
        ({ main, v }) => {
          const s = window.__kn.getState();
          return {
            vault: s.vault,
            zoom: s.docZooms[main] ?? null,
            name: s.spaceNames[v] ?? null,
            icon: s.spaceIcons[v] ?? null,
            treeSort: s.treeSorts[v]?.[v.toLowerCase()] ?? null,
            attachDir: s.attachmentDirs[v] ?? null,
            attachName: s.attachmentNames[v] ?? null,
            fav: s.favorites.some((p) => p.toLowerCase() === main.toLowerCase()),
            recent0: s.recent[0] ?? null,
          };
        },
        { main: geoDocMain, v: vault },
      );
      const backToast = await page.evaluate(() => document.querySelector(".kn-toast")?.textContent?.trim() ?? "");
      check(
        "更换文件夹的边界：同一条路径 → toast「已刷新空间「…」。」且库根不变；选到文件 → 所选路径不是文件夹：…；打不开的路径 → 无法打开文件夹：…；relocateSpaceTo(原库) 搬回原路径后设置都回来了",
        refreshOk === false &&
          refreshToast === "已刷新空间「几何空间」。" &&
          refreshVault === relocateTarget &&
          notFolderOk === false &&
          notFolderToast === `所选路径不是文件夹：${geoDocMain}` &&
          missingOk === false &&
          missingToast === `无法打开文件夹：${missingDir}` &&
          backOk === true &&
          back.vault === vault &&
          back.zoom === 1.25 &&
          back.name === "几何空间" &&
          back.icon === "🌿" &&
          back.treeSort === "modified" &&
          back.attachDir === "assets-subdir" &&
          back.attachName === "图片" &&
          back.fav === true &&
          back.recent0 === vault &&
          backToast === `已将「几何空间」的文件夹更改为 ${vault}。`,
        JSON.stringify({ refreshOk, refreshToast, refreshVault, notFolderOk, notFolderToast, missingOk, missingToast, backOk, back, backToast }),
      );
      await page.evaluate(
        ({ v, main, added }) => {
          window.__kn.setSpaceName(v, "");
          window.__kn.setSpaceIcon(v, "");
          window.__kn.setAttachmentDir(v, "assets");
          window.__kn.setAttachmentName(v, "");
          window.__kn.setTreeSort(v, "");
          window.__kn.setPageZoom(1);
          if (added) window.__kn.toggleFavorite(main);
        },
        { v: vault, main: geoDocMain, added: favAdded },
      );
      await page.waitForTimeout(200);
      // ── 重命名或合并标签…（ArcMD tags.go:141-187）──
      const tagGeoPath = path.join(vault, "标签检查.md");
      await fsp.writeFile(
        tagGeoPath,
        "---\ntags: [几何, 几何/子]\n---\n\n# 标签检查\n\n正文 #几何。\n",
        "utf8",
      );
      await page.evaluate((v) => window.__kn.openVaultAt(v), vault);
      await page
        .waitForFunction(() => Boolean(window.__kn.getState().tags?.some((t) => t.tag === "几何")), null, { timeout: 15000 })
        .catch(() => {});
      await page.evaluate(() => window.__kn.openPalette("all"));
      await page.waitForSelector(".kn-palette-input input", { timeout: 5000 });
      await page.fill(".kn-palette-input input", "#几何");
      await page
        .waitForFunction(() => document.querySelector(".kn-palette-item .kn-palette-title")?.textContent === "重命名或合并标签 #几何…", null, {
          timeout: 8000,
        })
        .catch(() => {});
      const hashFirstRow = await page.evaluate(() => {
        const item = document.querySelector(".kn-palette-item");
        return item
          ? `${item.querySelector(".kn-palette-kind")?.textContent?.trim() ?? ""}:${item.querySelector(".kn-palette-title")?.textContent ?? ""}`
          : "";
      });
      await page.locator(".kn-palette-item").first().click();
      await page.waitForSelector(".kn-tagrename", { timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(250);
      const tagDialog = await page.evaluate(() => {
        const el = document.querySelector(".kn-tagrename");
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        const input = el.querySelector("input");
        return {
          width: Math.round(rect.width),
          radius: getComputedStyle(el).borderRadius,
          boxSizing: getComputedStyle(el).boxSizing,
          title: el.querySelector(".kn-tagrename-title")?.textContent?.trim() ?? "",
          hint: el.querySelector(".kn-tagrename-hint")?.textContent?.replace(/\s+/g, " ").trim() ?? "",
          placeholder: input?.getAttribute("placeholder") ?? "",
          label: input?.getAttribute("aria-label") ?? "",
          value: input?.value ?? "",
          focused: document.activeElement === input,
          buttons: [...el.querySelectorAll(".kn-dialog-actions button")].map((b) => b.textContent?.trim() ?? ""),
          disabled: el.querySelector(".kn-dialog-actions .is-primary")?.hasAttribute("disabled") ?? null,
          paletteOpen: document.querySelector(".kn-palette") !== null,
        };
      });
      await page.screenshot({ path: path.join(reports, "geometry-tagrename.png") });
      await page.fill(".kn-tagrename input", "a b");
      await page.waitForTimeout(150);
      const tagInvalid = await page.evaluate(() => ({
        warn: document.querySelector(".kn-tagrename-warn")?.textContent?.trim() ?? "",
        disabled: document.querySelector(".kn-tagrename .kn-dialog-actions .is-primary")?.hasAttribute("disabled") ?? null,
      }));
      await page.keyboard.press("Escape");
      await page.waitForTimeout(150);
      const tagClosed = (await page.locator(".kn-tagrename").count()) === 0;
      check(
        "命令面板 #几何 首行命令开「重命名或合并标签」对话框（ArcMD tags.go:141-187）：380 宽 border-box r10，「重命名标签 #几何」标题、篇数提示、聚焦的「新的标签名」、取消/重命名、初始禁用；填 a b 给警告并禁用；Esc 关闭",
        hashFirstRow === "命令:重命名或合并标签 #几何…" &&
          tagDialog !== null &&
          tagDialog.width >= 379 &&
          tagDialog.width <= 381 &&
          tagDialog.radius === "10px" &&
          tagDialog.boxSizing === "border-box" &&
          tagDialog.title === "重命名标签 #几何" &&
          tagDialog.hint === "1 篇文档使用这个标签；其下的标签（#几何/…）一起改名。代码中的不变。" &&
          tagDialog.placeholder === "新的标签名" &&
          tagDialog.label === "新的标签名" &&
          tagDialog.value === "" &&
          tagDialog.focused === true &&
          tagDialog.buttons.join("|") === "取消|重命名" &&
          tagDialog.disabled === true &&
          tagDialog.paletteOpen === false &&
          tagInvalid.warn === "标签只能包含文字、数字和 _ - /，且至少有一个文字。" &&
          tagInvalid.disabled === true &&
          tagClosed,
        JSON.stringify({ hashFirstRow, tagDialog, tagInvalid, tagClosed }),
      );
      await fsp.rm(tagGeoPath, { force: true });
      // ── 在所有文档中查找和替换（ArcMD internal/app/replace.go replaceFold / replaceAllDialog）──
      await page
        .waitForFunction(() => (window.__kn.getState().notes?.length ?? 0) > 0, null, { timeout: 8000 })
        .catch(() => {});
      await page.evaluate(() => window.__kn.openReplaceAll());
      await page.waitForSelector(".kn-replaceall", { timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(250);
      const replaceDialog = await page.evaluate(() => {
        const el = document.querySelector(".kn-replaceall");
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        const find = el.querySelector(".kn-replaceall-find");
        const withInput = el.querySelector(".kn-replaceall-with");
        return {
          width: Math.round(rect.width),
          radius: getComputedStyle(el).borderRadius,
          boxSizing: getComputedStyle(el).boxSizing,
          maxHeight: getComputedStyle(el).maxHeight,
          role: el.getAttribute("role"),
          modal: el.getAttribute("aria-modal"),
          titleId: el.getAttribute("aria-labelledby"),
          title: el.querySelector(".kn-replaceall-title")?.textContent?.trim() ?? "",
          labels: [find?.getAttribute("aria-label"), withInput?.getAttribute("aria-label")].join("|"),
          placeholders: [find?.getAttribute("placeholder"), withInput?.getAttribute("placeholder")].join("|"),
          hint: el.querySelector(".kn-replaceall-hint")?.textContent?.trim() ?? "",
          focused: document.activeElement === find,
          buttons: [
            el.querySelector(".kn-replaceall-cancel")?.textContent?.trim(),
            el.querySelector(".kn-replaceall-go")?.textContent?.trim(),
          ].join("|"),
          disabled: el.querySelector(".kn-replaceall-go")?.hasAttribute("disabled") ?? null,
          summary: el.querySelector(".kn-replaceall-summary")?.textContent?.trim() ?? "",
        };
      });
      await page.screenshot({ path: path.join(reports, "geometry-replace-dialog.png") });
      await page.fill(".kn-replaceall-find", "一段");
      await page
        .waitForFunction(() => document.querySelectorAll(".kn-replace-hit").length >= 1, null, { timeout: 8000 })
        .catch(() => {});
      await page.waitForTimeout(200);
      const replaceFound = await page.evaluate(() => {
        const el = document.querySelector(".kn-replaceall");
        if (!el) return null;
        return {
          hits: [...el.querySelectorAll(".kn-replace-hit")].map((row) => ({
            title: row.querySelector(".kn-replace-hit-title")?.textContent?.trim() ?? "",
            count: row.querySelector(".kn-replace-hit-count")?.textContent?.trim() ?? "",
            mark: row.querySelector(".kn-replace-hit-snippet mark")?.textContent ?? "",
          })),
          summary: el.querySelector(".kn-replaceall-summary")?.textContent?.trim() ?? "",
          disabled: el.querySelector(".kn-replaceall-go")?.hasAttribute("disabled") ?? null,
        };
      });
      await page.screenshot({ path: path.join(reports, "geometry-replace-hits.png") });
      await page.keyboard.press("Escape");
      await page.waitForTimeout(150);
      const replaceClosed = await page.evaluate(
        () => document.querySelector(".kn-replaceall") === null && window.__kn.getState().replaceOpen === false,
      );
      const mainReplaceHit = replaceFound?.hits.find((row) => row.title === "正文") ?? null;
      check(
        "「在所有文档中查找和替换」对话框（ArcMD replace.go replaceAllDialog）：620 宽、border-box、r10、max-height 520px、role=dialog aria-modal、标题「在所有文档中查找和替换」、查找/替换为 两个输入框（aria-label 与 placeholder）、初始提示「输入至少两个字符（或一个汉字）开始查找。」并禁用「全部替换」、查找框聚焦、按钮 取消|全部替换；填「一段」后列出命中文档（标题 正文、1 处、命中词 mark 标出）与摘要「1 篇文档，共 1 处」，「全部替换」可用；Esc 关掉",
        replaceDialog !== null &&
          replaceDialog.width === 620 &&
          replaceDialog.radius === "10px" &&
          replaceDialog.boxSizing === "border-box" &&
          replaceDialog.maxHeight === "min(520px, 100% - 48px)" &&
          replaceDialog.role === "dialog" &&
          replaceDialog.modal === "true" &&
          replaceDialog.titleId === "kn-replaceall-title" &&
          replaceDialog.title === "在所有文档中查找和替换" &&
          replaceDialog.labels === "查找|替换为" &&
          replaceDialog.placeholders === "要查找的文字（不区分大小写）|替换为（留空即删除）" &&
          replaceDialog.hint === "输入至少两个字符（或一个汉字）开始查找。" &&
          replaceDialog.focused === true &&
          replaceDialog.buttons === "取消|全部替换" &&
          replaceDialog.disabled === true &&
          replaceDialog.summary === "" &&
          replaceFound !== null &&
          mainReplaceHit !== null &&
          mainReplaceHit.count === "1 处" &&
          mainReplaceHit.mark === "一段" &&
          replaceFound.summary === "1 篇文档，共 1 处" &&
          replaceFound.disabled === false &&
          replaceClosed === true,
        JSON.stringify({ replaceDialog, replaceFound, replaceClosed }),
      );
      // ── 第 38 轮：空间主题观感对齐 ArcMD（文件夹 glyph / 虚线新建 / 文档纸色 / 标题栏空间 glyph）──
      if (!(await page.evaluate(() => window.__kn.getState().sidebarOpen))) {
        await page.evaluate(() => window.__kn.toggleSidebar());
      }
      await page.evaluate(() => window.__kn.setSpace({ colors: ["#6CBAD9"], intensity: 1, noise: 1, timeGradient: false }));
      await page.waitForTimeout(300);
      const look38 = await page.evaluate(() => {
        const cs = (el) => (el ? getComputedStyle(el) : null);
        const newRow = document.querySelector(".kn-sidebar-new");
        const newRowCs = cs(newRow);
        const folder = document.querySelector(".kn-tree-folder svg.kn-folder-glyph");
        const paths = folder ? [...folder.querySelectorAll("path")] : [];
        const main = document.querySelector(".kn-main");
        const mainCs = cs(main);
        const vaultBtn = document.querySelector(".kn-vault-btn");
        const vaultGlyph = vaultBtn?.querySelector(".kn-space-emoji, .kn-space-mono, svg.kn-space-symbol") ?? null;
        return {
          newRowBg: newRowCs?.backgroundColor ?? "",
          newRowBorder: newRowCs?.borderTopColor ?? "",
          newRowStyle: newRowCs?.borderTopStyle ?? "",
          folderCount: document.querySelectorAll(".kn-tree-folder svg.kn-folder-glyph").length,
          folderW: folder ? Math.round(folder.getBoundingClientRect().width) : 0,
          folderH: folder ? Math.round(folder.getBoundingClientRect().height) : 0,
          folderViewBox: folder?.getAttribute("viewBox") ?? "",
          folderBackFill: paths[0] ? cs(paths[0]).fill : "",
          folderFrontFill: paths[2] ? cs(paths[2]).fill : "",
          folderStroke: paths[0] ? cs(paths[0]).stroke : "",
          mainBg: mainCs?.backgroundColor ?? "",
          vaultGlyph: vaultGlyph ? String(vaultGlyph.className?.baseVal ?? vaultGlyph.className ?? "") : "",
          vaultGlyphText: vaultGlyph?.textContent?.trim() ?? "",
          treeIcons: [...document.querySelectorAll(".kn-tree-icon")].map((el) => el.className),
        };
      });
      await page.screenshot({ path: path.join(reports, "geometry-look38.png") });
      check(
        "空间主题观感对齐 ArcMD：文件夹 glyph（16×20 双面板，back/front/outline 三档色）、「＋ 新建」虚线透明、文档纸色 #FFFFFF、标题栏空间 glyph",
        look38.newRowBg === "rgba(0, 0, 0, 0)" &&
          look38.newRowStyle === "dashed" &&
          (look38.newRowBorder === "color(srgb 0.109804 0.109804 0.109804 / 0.14)" || look38.newRowBorder === "rgba(28, 28, 28, 0.14)") &&
          look38.folderCount >= 1 &&
          look38.folderW === 16 &&
          look38.folderH === 20 &&
          look38.folderViewBox === "0 0 16 20" &&
          look38.folderBackFill === "rgb(0, 166, 222)" &&
          look38.folderFrontFill === "rgb(221, 243, 251)" &&
          look38.folderStroke === "rgb(8, 96, 127)" &&
          look38.mainBg === "rgb(255, 255, 255)" &&
          look38.vaultGlyph.includes("kn-space-mono") &&
          look38.vaultGlyphText === "G",
        JSON.stringify(look38),
      );
      // ── 记录项 ───────────────────────────────────────
      check(
        "没有底部状态栏（ArcMD 界面无状态栏，状态栏信息改由树行与对话框承载）",
        chrome.statusbarPresent === false,
        chrome.statusbarPresent ? "仍有 .kn-statusbar" : "无 .kn-statusbar",
      );
      check("控制台没有错误", errors.length === 0, `${errors.length} 条`);
      if (errors.length > 0) console.log(errors.slice(0, 5).join("\n"));
    }
  } finally {
    await browser.close().catch(() => {});
    app.kill();
    await sleep(500);
    if (!keepVault) await fsp.rm(vault, { recursive: true, force: true });
    await fsp.writeFile(
      path.join(reports, "geometry-accept.json"),
      JSON.stringify({ when: new Date().toISOString(), probeOnly, results, metrics }, null, 2),
      "utf8",
    );
    const passed = results.filter((r) => r.ok).length;
    if (!probeOnly) console.log(`\n${passed}/${results.length} 通过，报告：samples/reports/geometry-accept.json`);
    if (!probeOnly && passed !== results.length) process.exitCode = 1;
  }
}

await main();
