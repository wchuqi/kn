#!/usr/bin/env node
// M4 验收：外观（主题模式、强调色）。
//
// 用法：先 `pnpm dev`（1420 端口），再 `node scripts/m4-accept.mjs`。
// 环境变量：KEEP_VAULT=1 保留生成的测试库。
//
// 验收内容：默认外观、标题栏菜单、外观对话框、空间主题（预设 / 浓度 / 颗粒 / 时间梯度）、
// 深浅色切换、强调色切换、键盘操作、Esc 关闭、跟随系统、设置持久化、首帧预判、文字对比度。
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { SPACE_PRESETS, sunPaperDark } from "../src/lib/spaceTheme.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const vault = path.join(root, "samples", "m4-vault");
const reports = path.join(root, "samples", "reports");
// 验收绝不动用户真实设置：没给 KN_CONFIG_DIR 就隔离到系统临时目录，启动的 exe 也继承它。
if (!process.env.KN_CONFIG_DIR) {
  process.env.KN_CONFIG_DIR = path.join(os.tmpdir(), "kn-accept", "m4");
}
const settingsFile = path.join(process.env.KN_CONFIG_DIR, "settings.json");
const EXE = path.join(root, "src-tauri", "target", "debug", "kn.exe");
const keepVault = process.env.KEEP_VAULT === "1";
const ACCENTS = ["blue", "green", "violet", "orange", "rose"];

const results = [];
const metrics = {};

function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail: String(detail) });
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
}

const round = (value, digits = 1) => {
  const k = 10 ** digits;
  return Math.round(value * k) / k;
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function buildVault() {
  await fsp.rm(vault, { recursive: true, force: true });
  const filler = (label) =>
    Array.from(
      { length: 6 },
      (_, i) => `第 ${i + 1} 段（${label}）：这一段是测试用的填充文字，用来把笔记撑到最小字数以上。`,
    ).join("\n\n");
  const notes = {
    "欢迎.md": `# 欢迎\n\n${filler("欢迎")}\n`,
    "学习/记忆曲线.md": `# 记忆曲线\n\n${filler("记忆曲线")}\n`,
    "学习/卡片盒.md": `# 卡片盒\n\n${filler("卡片盒")}\n`,
    "归档/旧笔记.md": `# 旧笔记\n\n${filler("旧笔记")}\n`,
  };
  for (const [rel, text] of Object.entries(notes)) {
    const abs = path.join(vault, rel);
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    await fsp.writeFile(abs, text, "utf8");
  }
}

async function portOpen() {
  try {
    const response = await fetch("http://127.0.0.1:9222/json/version");
    return response.ok;
  } catch {
    return false;
  }
}

async function waitForCdp() {
  for (let i = 0; i < 80; i++) {
    if (await portOpen()) return;
    await sleep(500);
  }
  throw new Error("9222 端口一直没有调试接口");
}

async function waitForPortClosed() {
  for (let i = 0; i < 60; i++) {
    if (!(await portOpen())) return;
    await sleep(250);
  }
  throw new Error("上一个 kn.exe 没有退出，9222 端口还在占用");
}

async function launch() {
  const app = spawn(EXE, [], {
    cwd: path.join(root, "src-tauri"),
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=9222",
      WEBVIEW2_USER_DATA_FOLDER: path.join(os.tmpdir(), "kn-m4-webview"),
    },
    stdio: "ignore",
  });
  await waitForCdp();
  const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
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
    const t0 = performance.now();
    await window.__kn.openVaultAt(v);
    while (performance.now() - t0 < 120000) {
      const s = window.__kn.getState();
      if (s.phase === "ready" && s.indexStatus?.ready) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    return performance.now() - t0;
  }, vault);

/** 页面当前的主题状态。 */
const readTheme = (page) =>
  page.evaluate(() => {
    const rootEl = document.documentElement;
    const cs = getComputedStyle(rootEl);
    const state = window.__kn.getState();
    return {
      dark: rootEl.classList.contains("dark"),
      accentAttr: rootEl.dataset.accent ?? null,
      accent: cs.getPropertyValue("--kn-accent").trim(),
      accentText: cs.getPropertyValue("--kn-accent-text").trim(),
      text: cs.getPropertyValue("--kn-text").trim(),
      raised: cs.getPropertyValue("--kn-raised").trim(),
      colorScheme: cs.colorScheme,
      systemDark: window.matchMedia("(prefers-color-scheme: dark)").matches,
      stateDark: state.dark,
      spaceAttr: rootEl.dataset.space ?? null,
      themeMode: state.themeMode,
      stateAccent: state.accent,
    };
  });

/** 点一下并等两帧，返回耗时（毫秒）。 */
const clickTimed = (page, selector) =>
  page.evaluate(async (sel) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(`找不到元素：${sel}`);
    const t0 = performance.now();
    el.click();
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    return performance.now() - t0;
  }, selector);

const openAppearance = async (page) => {
  await page.click('button[aria-label="更多"]');
  await page.click('.kn-titlebar-actions .kn-menu.is-right .kn-menu-item:has-text("外观")');
  await page.waitForSelector(".kn-appearance", { state: "visible", timeout: 5000 });
  await page.waitForFunction(
    () => document.querySelectorAll(".kn-accent-swatch").length === 5,
    null,
    { timeout: 5000 },
  );
};

let app;
let browser;

try {
  await buildVault();
  await fsp.mkdir(reports, { recursive: true });
  await waitForPortClosed();
  // 外观默认值依赖设置文件；别的验收（M5 会写死浅色 + 松绿）跑完会留下状态，
  // 先恢复成默认值，「默认外观」这项才验的是应用默认而不是上一轮的残留。
  await fsp
    .writeFile(
      settingsFile,
      JSON.stringify({ lastVault: null, recent: [], theme: "system", accent: "blue" }),
      "utf8",
    )
    .catch(() => {});

  let session = await launch();
  app = session.app;
  browser = session.browser;
  const page = session.page;
  const errors = session.errors;

  const openMs = await openVault(page);
  metrics.openMs = round(openMs);
  check("启动并打开测试库", openMs > 0, `${metrics.openMs} ms`);

  // 两栏默认收起，文件树要先用标题栏按钮固定展开。
  await page.evaluate(() => {
    if (!window.__kn.getState().sidebarOpen) window.__kn.toggleSidebar();
  });
  await page.click('.kn-tree-row:has(.kn-tree-name:text-is("欢迎.md"))');
  await page.waitForSelector("#kn-editor .milkdown p", { state: "visible", timeout: 15000 });

  /* ── 默认外观 ─────────────────────────────────── */

  const initial = await readTheme(page);
  const expectSunDark = sunPaperDark(new Date());
  check(
    "默认外观：主题跟随太阳周期（ArcMD 默认天光）、强调色是湖蓝",
    initial.themeMode === "system" &&
      initial.stateAccent === "blue" &&
      initial.accentAttr === "blue" &&
      initial.spaceAttr === "custom" &&
      initial.dark === expectSunDark &&
      initial.stateDark === initial.dark &&
      initial.colorScheme === (initial.dark ? "dark" : "light"),
    `系统 ${initial.systemDark ? "深色" : "浅色"}，太阳纸深色=${expectSunDark}，html.dark=${initial.dark}，强调色 ${initial.accent}`,
  );
  check(
    "标题栏有「更多」按钮",
    (await page.locator('button[aria-label="更多"]').count()) === 1,
  );

  /* ── 标题栏菜单 ───────────────────────────────── */

  await page.click(".kn-vault-btn");
  await page.waitForSelector(".kn-titlebar .kn-menu", { state: "visible", timeout: 5000 });
  const vaultMenu = await page.evaluate(() => {
    const menu = document.querySelector(".kn-titlebar .kn-menu");
    const items = Array.from(menu.querySelectorAll(".kn-menu-item"));
    const box = menu.getBoundingClientRect();
    return {
      labels: items.map((el) => el.textContent.trim()),
      heights: items.map((el) => Math.round(el.getBoundingClientRect().height)),
      icons: items.map((el) => el.querySelectorAll("svg").length),
      // 菜单里还有「最近打开」的库（M6），它们不算固定项。
      recents: menu.querySelectorAll(".kn-vault-entry").length,
      inside: box.left >= 0 && box.right <= window.innerWidth && box.bottom <= window.innerHeight,
      padding: getComputedStyle(menu).padding,
    };
  });
  check(
    "库菜单：打开/新建/关闭都在，带图标，没有溢出窗口",
    ["打开库", "新建库", "关闭库"].every((label) =>
      vaultMenu.labels.some((text) => text.startsWith(label)),
    ) &&
      vaultMenu.icons.slice(0, 2).every((n) => n === 1) &&
      vaultMenu.heights.slice(0, 2).every((h) => h >= 28 && h <= 32) &&
      vaultMenu.inside,
    `高度 ${vaultMenu.heights.join("/")}px，最近 ${vaultMenu.recents} 项，内边距 ${vaultMenu.padding}`,
  );
  await page.keyboard.press("Escape");
  await page.waitForSelector(".kn-titlebar .kn-menu", { state: "detached", timeout: 3000 });
  check("Esc 关掉库菜单", (await page.locator(".kn-titlebar .kn-menu").count()) === 0);

  await page.click('button[aria-label="更多"]');
  const moreMenu = await page.evaluate(() => {
    const menu = document.querySelector(".kn-titlebar .kn-menu.is-right");
    if (!menu) return null;
    const box = menu.getBoundingClientRect();
    return {
      labels: Array.from(menu.querySelectorAll(".kn-menu-item")).map((el) => el.textContent.trim()),
      inside: box.left >= 0 && box.right <= window.innerWidth,
    };
  });
  // M5 往这个菜单里加了专注 / 打字机 / 列宽，这里只验外观入口在、且不溢出窗口。
  check(
    "「更多」菜单在窗口内，第一项是「外观」",
    moreMenu && moreMenu.inside && moreMenu.labels[0]?.startsWith("外观"),
    moreMenu ? moreMenu.labels.join(" / ") : "菜单没出现",
  );
  await page.click('.kn-titlebar-actions .kn-menu.is-right .kn-menu-item:has-text("外观")');
  await page.waitForSelector(".kn-appearance", { state: "visible", timeout: 5000 });
  const dialog = await page.evaluate(() => {
    const el = document.querySelector(".kn-appearance");
    const box = el.getBoundingClientRect();
    const active = document.activeElement;
    const backdrop = el.closest(".kn-dialog-backdrop");
    const backdropBox = backdrop.getBoundingClientRect();
    const cardBox = el.querySelector(".kn-mode-card").getBoundingClientRect();
    return {
      role: el.getAttribute("role"),
      // 内层卡片自己用 min(420px, 100% − 48px)，量它不会把外框的内边距算进来。
      width: Math.round(cardBox.width),
      centered:
        Math.abs(box.left + box.width / 2 - window.innerWidth / 2) < 2 &&
        Math.abs(box.top + box.height / 2 - window.innerHeight / 2) < 2,
      backdrop: {
        position: getComputedStyle(backdrop).position,
        inset: [
          backdropBox.left,
          backdropBox.top,
          window.innerWidth - backdropBox.right,
          window.innerHeight - backdropBox.bottom,
        ].map((n) => Math.round(n)),
      },
      groups: el.querySelectorAll('[role="radiogroup"]').length,
      modes: el.querySelectorAll(".kn-mode-card").length,
      swatches: el.querySelectorAll(".kn-accent-swatch").length,
      spaceSwatches: el.querySelectorAll(".kn-space-swatch").length,
      spaceChecked:
        el.querySelector('.kn-space-swatch[aria-checked="true"]')?.dataset.value ?? null,
      spaceName: el.querySelector(".kn-space-name")?.textContent ?? "",
      spaceSliders: el.querySelectorAll(".kn-space-slider-row input").length,
      spaceHint: Boolean(el.querySelector(".kn-space-empty")),
      checkedMode: el.querySelector('.kn-mode-card[aria-checked="true"]')?.dataset.value ?? null,
      checkedAccent: el.querySelector('.kn-accent-swatch[aria-checked="true"]')?.dataset.accent ?? null,
      focusChecked: Boolean(active && active.getAttribute("aria-checked") === "true"),
      accentName: el.querySelector(".kn-accent-name")?.textContent ?? "",
    };
  });
  const backdropOk =
    dialog.backdrop.position === "fixed" && dialog.backdrop.inset.every((n) => n === 0);
  check(
    "外观对话框：遮罩铺满窗口、居中、六个单选组（三段外观 + 正文排版预设 + 纸色 + 表格对齐）、三个模式、五个强调色",
    dialog.role === "dialog" &&
      backdropOk &&
      dialog.centered &&
      dialog.groups === 6 &&
      dialog.modes === 3 &&
      dialog.swatches === 5 &&
      dialog.width <= 420,
    `卡片宽 ${dialog.width}px，遮罩 ${dialog.backdrop.position} inset ${dialog.backdrop.inset.join("/")}`,
  );
  check(
    "对话框打开时选中的是当前设置，焦点落在选中项上",
    dialog.checkedMode === initial.themeMode &&
      dialog.checkedAccent === initial.accentAttr &&
      dialog.focusChecked,
    `模式 ${dialog.checkedMode}，强调色 ${dialog.checkedAccent}（${dialog.accentName}）`,
  );
  check(
    "外观对话框：空间主题一行列出全部预设，默认选中「天光」并显示滑杆与太阳周期",
    dialog.spaceSwatches === SPACE_PRESETS.length &&
      dialog.spaceChecked === "sky" &&
      dialog.spaceName === "天光" &&
      dialog.spaceSliders === 2 &&
      !dialog.spaceHint,
    `${dialog.spaceSwatches} 个预设，选中 ${dialog.spaceChecked}（${dialog.spaceName}）`,
  );

  /* ── 空间主题：选一个空间色，洗染开关与滑杆都要跟着动 ── */

  await page.click('.kn-space-swatch[data-value="dawn"]');
  await page.waitForFunction(
    () => document.documentElement.dataset.space === "custom",
    null,
    { timeout: 3000 },
  );
  const painted = await page.evaluate(() => {
    const root = document.documentElement;
    const app = document.querySelector(".kn-app");
    const body = document.querySelector(".kn-body");
    return {
      space: root.dataset.space,
      wash: getComputedStyle(root).getPropertyValue("--kn-space-wash").trim(),
      ink: getComputedStyle(root).getPropertyValue("--kn-space-ink").trim(),
      appBackground: getComputedStyle(app).backgroundImage,
      bodyPadding: getComputedStyle(body).paddingTop,
      sliders: document.querySelectorAll(".kn-space-slider-row input").length,
      timeGradient: Boolean(document.querySelector(".kn-space-check input:checked")),
      name: document.querySelector(".kn-space-name")?.textContent ?? "",
      checked: document.querySelector('.kn-space-swatch[aria-checked="true"]')?.dataset
        .value,
    };
  });
  check(
    "选「晨雾」：底色染上渐变、骨架给出洗过的文字色、滑杆出现",
    painted.space === "custom" &&
      painted.wash.startsWith("linear-gradient(") &&
      painted.appBackground.startsWith("linear-gradient(") &&
      /^#[0-9a-f]{6}$/.test(painted.ink) &&
      painted.sliders === 2 &&
      painted.name === "晨雾" &&
      painted.checked === "dawn",
    `space=${painted.space} name=${painted.name} 滑杆=${painted.sliders} 太阳周期=${painted.timeGradient}`,
  );

  // 洗染要活过重启：设置文件里得写下来，localStorage 里那份是首帧脚本要用的。
  let savedSpace = null;
  for (let attempt = 0; attempt < 20 && !savedSpace; attempt += 1) {
    savedSpace = await fsp
      .readFile(settingsFile, "utf8")
      .then((raw) => JSON.parse(raw).space ?? null)
      .catch(() => null);
    if (!savedSpace) await page.waitForTimeout(150);
  }
  const firstFrameOn = await page.evaluate(() => {
    const raw = localStorage.getItem("kn-space-vars");
    return raw ? JSON.parse(raw)["--kn-space-on"] ?? null : null;
  });
  check(
    "洗染写进设置文件与 localStorage（首帧脚本靠后者先贴一遍）",
    Boolean(savedSpace) &&
      JSON.stringify(savedSpace.colors) === JSON.stringify(["#f2eae4", "#f29bbb"]) &&
      firstFrameOn === "1",
    `settings.space=${JSON.stringify(savedSpace)}，首帧 on=${firstFrameOn}`,
  );


  /* ── 自定义颜色（ArcMD spaceeditor.go:99-390 的主题画板 → KN 的取色器一行） ── */

  const colorInputs = () =>
    page.evaluate(() =>
      [...document.querySelectorAll(".kn-space-color")].map((el) => ({
        label: el.getAttribute("aria-label"),
        value: el.value,
      })),
    );
  const customState = () =>
    page.evaluate(() => ({
      name: document.querySelector(".kn-space-name")?.textContent ?? "",
      checked: [...document.querySelectorAll(".kn-space-swatch")]
        .filter((el) => el.getAttribute("aria-checked") === "true")
        .map((el) => el.dataset.value),
      count: document.querySelectorAll(".kn-space-color").length,
      add: document.querySelector('[aria-label="增加颜色"]')?.disabled ?? null,
      sub: document.querySelector('[aria-label="减少颜色"]')?.disabled ?? null,
      time: document.querySelector(".kn-space-check input")?.checked ?? null,
    }));

  const dawnInputs = await colorInputs();
  check(
    "自定义颜色一行：晨雾的两个取色器在滑杆之前，空间颜色 1/2 = #f2eae4 / #f29bbb",
    dawnInputs.length === 2 &&
      dawnInputs[0].label === "空间颜色 1" &&
      dawnInputs[0].value === "#f2eae4" &&
      dawnInputs[1].label === "空间颜色 2" &&
      dawnInputs[1].value === "#f29bbb",
    JSON.stringify(dawnInputs),
  );

  await page.click('[aria-label="增加颜色"]');
  await page.waitForFunction(() => document.querySelectorAll(".kn-space-color").length === 3, null, {
    timeout: 3000,
  });
  const added = await colorInputs();
  const addedState = await customState();
  check(
    "「增加颜色」：第三个颜色绕色轮 −40° 加在第一个的色相上（晨雾 → #f2e4e8），名称变「自定义」、预设熄灭、满三色后「增加颜色」禁用",
    added.length === 3 &&
      added[2].label === "空间颜色 3" &&
      added[2].value === "#f2e4e8" &&
      addedState.name === "自定义" &&
      addedState.checked.length === 0 &&
      addedState.add === true &&
      addedState.sub === false,
    JSON.stringify({ added, addedState }),
  );

  await page.click('[aria-label="减少颜色"]');
  await page.waitForFunction(() => document.querySelectorAll(".kn-space-color").length === 2, null, {
    timeout: 3000,
  });
  const reduced = await customState();
  check(
    "「减少颜色」去掉第三个颜色，回到晨雾（预设重新亮起、两钮都可用）",
    reduced.count === 2 &&
      reduced.name === "晨雾" &&
      reduced.checked.join("|") === "dawn" &&
      reduced.add === false &&
      reduced.sub === false,
    JSON.stringify(reduced),
  );

  await page.evaluate(() => {
    const el = document.querySelector(".kn-space-color");
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    setter.call(el, "#123456");
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.waitForTimeout(350);
  let customSaved = null;
  for (let attempt = 0; attempt < 20 && !customSaved; attempt += 1) {
    customSaved = await fsp
      .readFile(settingsFile, "utf8")
      .then((raw) => {
        const colors = JSON.parse(raw).space?.colors;
        return Array.isArray(colors) && colors[0] === "#123456" ? colors : null;
      })
      .catch(() => null);
    if (!customSaved) await page.waitForTimeout(150);
  }
  const changed = await customState();
  check(
    "改第一个取色器：颜色写进设置文件（#123456 / #f29bbb），预设熄灭、名称变「自定义」",
    changed.count === 2 &&
      changed.name === "自定义" &&
      changed.checked.length === 0 &&
      JSON.stringify(customSaved) === JSON.stringify(["#123456", "#f29bbb"]),
    JSON.stringify({ changed, customSaved }),
  );

  await page.click('.kn-space-swatch[data-value="sky"]');
  await page.waitForFunction(() => document.querySelectorAll(".kn-space-color").length === 1, null, {
    timeout: 3000,
  });
  const skyState = await customState();
  await page.click('[aria-label="增加颜色"]');
  await page.waitForTimeout(250);
  const skyAfterAdd = await customState();
  check(
    "太阳周期：只剩一个颜色时「减少颜色」禁用；「增加颜色」开着时只关掉时间梯度、不加色（ArcMD spaceeditor.go:376-387）",
    skyState.count === 1 &&
      skyState.checked.join("|") === "sky" &&
      skyState.time === true &&
      skyState.add === false &&
      skyState.sub === true &&
      skyAfterAdd.count === 1 &&
      skyAfterAdd.time === false &&
      skyAfterAdd.name === "天光" &&
      skyAfterAdd.add === false &&
      skyAfterAdd.sub === true,
    JSON.stringify({ skyState, skyAfterAdd }),
  );

  await page.click('.kn-space-swatch[data-value="none"]');
  await page.waitForFunction(
    () => document.documentElement.dataset.space === "none",
    null,
    { timeout: 3000 },
  );
  const unpainted = await page.evaluate(() => {
    const app = document.querySelector(".kn-app");
    const style = getComputedStyle(app);
    return {
      space: document.documentElement.dataset.space,
      backgroundImage: style.backgroundImage,
      sliders: document.querySelectorAll(".kn-space-slider-row input").length,
      hint: Boolean(document.querySelector(".kn-space-empty")),
    };
  });
  check(
    "选回「无」：洗染立刻撤掉，云母底色回来，滑杆收起",
    unpainted.space === "none" &&
      unpainted.backgroundImage === "none" &&
      unpainted.sliders === 0 &&
      unpainted.hint,
    `space=${unpainted.space} background-image=${unpainted.backgroundImage}`,
  );


  /* ── 深色 / 浅色 / 强调色的对比度 ─────────────────── */

  const contrast = async () =>
    page.evaluate(() => {
      const parse = (value) => {
        const v = value.trim();
        if (v.startsWith("#")) {
          const n = v.length === 4 ? v.slice(1).split("").map((c) => c + c).join("") : v.slice(1);
          return [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16));
        }
        return v.match(/[\d.]+/g).slice(0, 3).map(Number);
      };
      const lum = (rgb) => {
        const [r, g, b] = rgb.map((c) => {
          const s = c / 255;
          return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const ratio = (a, b) => {
        const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
        return (hi + 0.05) / (lo + 0.05);
      };
      const cs = getComputedStyle(document.documentElement);
      const accent = parse(cs.getPropertyValue("--kn-accent"));
      const accentText = parse(cs.getPropertyValue("--kn-accent-text"));
      const text = parse(cs.getPropertyValue("--kn-text"));
      const raised = parse(cs.getPropertyValue("--kn-raised"));
      return {
        accent: cs.getPropertyValue("--kn-accent").trim(),
        onAccent: ratio(accent, accentText),
        body: ratio(text, raised),
      };
    });

  const table = [];
  for (const mode of ["light", "dark"]) {
    await clickTimed(page, `.kn-mode-card[data-value="${mode}"]`);
    for (const accent of ACCENTS) {
      await clickTimed(page, `.kn-accent-swatch[data-accent="${accent}"]`);
      const row = await contrast();
      table.push({ mode, accent, ...row });
    }
  }

  metrics.contrast = table.map((r) => ({
    mode: r.mode,
    accent: r.accent,
    onAccent: round(r.onAccent, 2),
    body: round(r.body, 2),
  }));
  const minOnAccent = Math.min(...table.map((r) => r.onAccent));
  const minBody = Math.min(...table.map((r) => r.body));
  check(
    "强调色的文字对比度都 ≥ 4.5：十种深浅色组合里最低的一组也达标",
    minOnAccent >= 4.5,
    `最低 ${round(minOnAccent, 2)}（${table.find((r) => r.onAccent === minOnAccent).mode}/${table.find((r) => r.onAccent === minOnAccent).accent}）`,
  );
  check(
    "正文文字在浅色和深色下对比度都 ≥ 4.5",
    minBody >= 4.5,
    `浅色 ${round(table.find((r) => r.mode === "light").body, 2)}，深色 ${round(table.find((r) => r.mode === "dark").body, 2)}`,
  );

  /* ── 深色 + 强调色 ─────────────────────────────── */

  await clickTimed(page, '.kn-mode-card[data-value="dark"]');
  await clickTimed(page, '.kn-accent-swatch[data-accent="green"]');
  const darkGreen = await readTheme(page);
  // 两栏默认收起，标题栏上看不到强调色；先展开文件树，让侧栏按钮亮成强调色再量。
  if (!(await page.evaluate(() => window.__kn.getState().sidebarOpen))) {
    await page.click('button[aria-label="显示或隐藏侧栏"]');
  }
  await page.waitForSelector(".kn-titlebar .kn-icon-btn.is-on", { timeout: 5000 }).catch(() => {});
  const used = await page.evaluate(() => {
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--kn-accent").trim();
    const toRgb = (hex) => {
      const n = hex.replace("#", "");
      return `rgb(${parseInt(n.slice(0, 2), 16)}, ${parseInt(n.slice(2, 4), 16)}, ${parseInt(n.slice(4, 6), 16)})`;
    };
    const target = toRgb(accent);
    const hits = [];
    for (const el of document.querySelectorAll(".kn-titlebar *")) {
      const cs = getComputedStyle(el);
      if (cs.borderBottomColor === target || cs.backgroundColor === target || cs.color === target) {
        hits.push(el.className ? `${el.tagName.toLowerCase()}.${el.className}` : el.tagName.toLowerCase());
      }
    }
    return { accent, target, hits: hits.slice(0, 6) };
  });
  check(
    "切到深色 + 松绿：html.dark、强调色变量、状态都跟着换",
    darkGreen.dark &&
      darkGreen.stateDark &&
      darkGreen.themeMode === "dark" &&
      darkGreen.stateAccent === "green" &&
      darkGreen.accentAttr === "green" &&
      darkGreen.colorScheme === "dark",
    `--kn-accent=${darkGreen.accent}`,
  );
  check(
    "标题栏里有可见元素用上了强调色",
    used.hits.length > 0,
    `${used.target}：${used.hits.join("、")}`,
  );
  await page.screenshot({ path: path.join(reports, "m4-dark-green.png") });

  /* ── 键盘操作 ─────────────────────────────────── */

  await page.focus('.kn-accent-swatch[aria-checked="true"]');
  await page.keyboard.press("ArrowRight");
  const afterArrow = await page.evaluate(() => ({
    checked: document.querySelector('.kn-accent-swatch[aria-checked="true"]')?.dataset.accent ?? null,
    focused: document.activeElement?.dataset?.accent ?? null,
    name: document.querySelector(".kn-accent-name")?.textContent ?? "",
  }));
  check(
    "方向键在色点之间移动并选中",
    afterArrow.checked === "violet" && afterArrow.focused === "violet",
    `→ ${afterArrow.checked}（${afterArrow.name}）`,
  );
  await page.focus('.kn-mode-card[aria-checked="true"]');
  await page.keyboard.press("ArrowLeft");
  const afterModeArrow = await page.evaluate(() => ({
    checked: document.querySelector('.kn-mode-card[aria-checked="true"]')?.dataset.value ?? null,
    focused: document.activeElement?.dataset?.value ?? null,
  }));
  check(
    "方向键在模式卡之间移动并选中",
    afterModeArrow.checked === "light" && afterModeArrow.focused === "light",
    `← ${afterModeArrow.checked}`,
  );

  /* ── Esc 关闭 ─────────────────────────────────── */

  await clickTimed(page, '.kn-mode-card[data-value="dark"]');
  await clickTimed(page, '.kn-accent-swatch[data-accent="green"]');
  const tabsBefore = await page.evaluate(() => window.__kn.getState().tabs.length);
  await page.keyboard.press("Escape");
  await page.waitForSelector(".kn-appearance", { state: "detached", timeout: 3000 });
  const afterEsc = await readTheme(page);
  check(
    "Esc 关闭对话框，主题不变，已打开的文档没被关掉",
    (await page.locator(".kn-appearance").count()) === 0 &&
      afterEsc.dark &&
      afterEsc.accentAttr === "green" &&
      (await page.evaluate(() => window.__kn.getState().tabs.length)) === tabsBefore,
    `html.dark=${afterEsc.dark}，强调色 ${afterEsc.accentAttr}，已打开文档 ${tabsBefore} 个`,
  );

  /* ── 跟随系统 ─────────────────────────────────── */

  await openAppearance(page);
  await clickTimed(page, '.kn-mode-card[data-value="system"]');
  const t0 = Date.now();
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForFunction(() => document.documentElement.classList.contains("dark"), null, {
    timeout: 5000,
  });
  const toDarkMs = Date.now() - t0;
  const sysDark = await readTheme(page);
  await page.emulateMedia({ colorScheme: "light" });
  await page.waitForFunction(() => !document.documentElement.classList.contains("dark"), null, {
    timeout: 5000,
  });
  const sysLight = await readTheme(page);
  check(
    "跟随系统：系统切深色就变深色，切浅色就变浅色",
    sysDark.dark && sysDark.stateDark && sysDark.themeMode === "system" && !sysLight.dark && !sysLight.stateDark,
    `系统变深色后 ${toDarkMs} ms 内生效`,
  );
  metrics.systemSwitchMs = toDarkMs;
  await page.emulateMedia({ colorScheme: null });

  /* ── 浅色截图 ─────────────────────────────────── */

  await clickTimed(page, '.kn-mode-card[data-value="light"]');
  await clickTimed(page, '.kn-accent-swatch[data-accent="green"]');
  await page.keyboard.press("Escape");
  await page.waitForSelector(".kn-appearance", { state: "detached", timeout: 3000 });
  await page.screenshot({ path: path.join(reports, "m4-light-green.png") });
  const lightGreen = await readTheme(page);
  check(
    "切回浅色：html.dark 去掉，强调色换成浅色版的松绿",
    !lightGreen.dark && !lightGreen.stateDark && lightGreen.accent !== darkGreen.accent,
    `深色 ${darkGreen.accent} → 浅色 ${lightGreen.accent}`,
  );

  /* ── 编辑器正文跟着主题换色 ─────────────────────── */
  // 对话框开着的时候编辑区被遮罩盖住、内容也可能还没渲染，所以放到这里量。
  const prose = async () => {
    await page.waitForSelector("#kn-editor .milkdown p", { state: "visible", timeout: 15000 });
    return page.evaluate(() => {
      const para = document.querySelector("#kn-editor .milkdown p");
      const cs = getComputedStyle(document.documentElement);
      const parse = (value) => {
        const v = value.trim();
        if (v.startsWith("#")) {
          const n = v.length === 4 ? v.slice(1).split("").map((c) => c + c).join("") : v.slice(1);
          return [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16));
        }
        return v.match(/[\d.]+/g).slice(0, 3).map(Number);
      };
      const lum = (rgb) => {
        const [r, g, b] = rgb.map((c) => {
          const s = c / 255;
          return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const ratio = (a, b) => {
        const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
        return (hi + 0.05) / (lo + 0.05);
      };
      const text = parse(getComputedStyle(para).color);
      const raised = parse(cs.getPropertyValue("--kn-raised"));
      return {
        dark: document.documentElement.classList.contains("dark"),
        color: getComputedStyle(para).color,
        lum: lum(text),
        on: ratio(text, raised),
      };
    });
  };

  await openAppearance(page);
  await clickTimed(page, '.kn-mode-card[data-value="light"]');
  await page.keyboard.press("Escape");
  await page.waitForSelector(".kn-appearance", { state: "detached", timeout: 3000 });
  const proseLight = await prose();
  await openAppearance(page);
  await clickTimed(page, '.kn-mode-card[data-value="dark"]');
  await page.keyboard.press("Escape");
  await page.waitForSelector(".kn-appearance", { state: "detached", timeout: 3000 });
  const proseDark = await prose();
  metrics.prose = { light: proseLight, dark: proseDark };
  check(
    "编辑器正文跟着主题换色，和底色对比度 ≥ 4.5",
    !proseLight.dark && proseDark.dark && proseLight.lum < 0.2 && proseDark.lum > 0.6 &&
      proseLight.on >= 4.5 && proseDark.on >= 4.5,
    `浅色 ${proseLight.color}（亮度 ${round(proseLight.lum, 3)}、对比度 ${round(proseLight.on, 2)}）；` +
      `深色 ${proseDark.color}（亮度 ${round(proseDark.lum, 3)}、对比度 ${round(proseDark.on, 2)}）`,
  );

  /* ── 持久化 ───────────────────────────────────── */

  await openAppearance(page);
  await clickTimed(page, '.kn-mode-card[data-value="dark"]');
  await clickTimed(page, '.kn-accent-swatch[data-accent="orange"]');
  await page.keyboard.press("Escape");
  let saved = null;
  for (let i = 0; i < 40; i++) {
    try {
      saved = JSON.parse(await fsp.readFile(settingsFile, "utf8"));
      if (saved.theme === "dark" && saved.accent === "orange") break;
    } catch {
      /* 文件可能还没写出来 */
    }
    await sleep(100);
  }
  const stored = await page.evaluate(() => ({
    theme: localStorage.getItem("kn-theme"),
    accent: localStorage.getItem("kn-accent"),
  }));
  check(
    "主题和强调色写进了设置文件（跨库、跨启动保留）",
    saved && saved.theme === "dark" && saved.accent === "orange" && saved.lastVault === vault,
    saved ? `theme=${saved.theme}，accent=${saved.accent}` : "设置文件里没有",
  );
  check(
    "主题和强调色也写进了 localStorage（给首帧预判用）",
    stored.theme === "dark" && stored.accent === "orange",
    `kn-theme=${stored.theme}，kn-accent=${stored.accent}`,
  );

  /* ── 首帧预判 ─────────────────────────────────── */

  await page.evaluate(() => {
    localStorage.setItem("kn-theme", "dark");
    localStorage.setItem("kn-accent", "rose");
  });
  // addInitScript 跑得比 documentElement 还早，此时 document 是空的；
  // 用 documentElement 上的同步观察者在脚本注入后再读。
  await page.addInitScript(() => {
    window.__firstTheme = null;
    const capture = () => {
      const rootEl = document.documentElement;
      if (!rootEl) return false;
      window.__firstTheme = {
        dark: rootEl.classList.contains("dark"),
        accent: rootEl.dataset.accent ?? null,
        at: performance.now(),
      };
      return true;
    };
    if (capture()) return;
    document.addEventListener("readystatechange", capture, { once: true });
  });
  await page.reload();
  await page.waitForFunction(() => Boolean(window.__kn), null, { timeout: 30000 });
  await page.evaluate(() => window.__kn.ready);
  const first = await page.evaluate(() => window.__firstTheme);
  const afterReload = await readTheme(page);
  const reopened = await page.evaluate(() => {
    const s = window.__kn.getState();
    return { phase: s.phase, tabs: s.tabs?.length ?? 0 };
  });
  check(
    "刷新后：首帧预判脚本在应用脚本之前就贴上了主题",
    first && first.dark && first.accent === "rose",
    first ? `预判 dark=${first.dark}、accent=${first.accent}（${round(first.at, 1)} ms）` : "没有记录到预判",
  );
  check(
    "刷新后：设置文件为准，库自动重开",
    afterReload.dark &&
      afterReload.themeMode === "dark" &&
      afterReload.accentAttr === "orange" &&
      reopened.phase === "ready" &&
      reopened.tabs >= 1,
    `主题 ${afterReload.themeMode}，强调色 ${afterReload.accentAttr}，标签页 ${reopened.tabs} 个`,
  );
  await page.waitForSelector("#kn-editor .milkdown p", { state: "visible", timeout: 15000 });

  /* ── 深色下还能正常编辑 ───────────────────────── */

  const before = await page.evaluate(
    () => document.querySelector("#kn-editor .milkdown").textContent.length,
  );
  await page.click("#kn-editor .milkdown p");
  await page.keyboard.type("主题验收");
  await page.waitForFunction(
    (n) => document.querySelector("#kn-editor .milkdown").textContent.length >= n + 4,
    before,
    { timeout: 5000 },
  );
  const typed = await page.evaluate(() =>
    document.querySelector("#kn-editor .milkdown").textContent.includes("主题验收"),
  );
  check("深色下能正常打字", typed, `正文 ${before} → ${before + 4} 字`);
  await page.screenshot({ path: path.join(reports, "m4-dark-orange.png") });

  check("全程控制台没有错误", errors.length === 0, errors.slice(0, 5).join(" | "));

  const failed = results.filter((r) => !r.ok);
  const report = {
    at: new Date().toISOString(),
    vault,
    metrics,
    passed: results.length - failed.length,
    failed: failed.length,
    results,
  };
  await fsp.writeFile(path.join(reports, "m4-report.json"), JSON.stringify(report, null, 2), "utf8");
  console.log(`\n${report.passed}/${results.length} 通过，报告：samples/reports/m4-report.json`);
  process.exitCode = failed.length === 0 ? 0 : 1;
} catch (err) {
  console.error("验收脚本出错：", err);
  process.exitCode = 2;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (app) app.kill();
  await fsp
    .writeFile(
      settingsFile,
      JSON.stringify({ lastVault: null, recent: [], theme: "system", accent: "blue" }),
      "utf8",
    )
    .catch(() => {});
  if (!keepVault) await fsp.rm(vault, { recursive: true, force: true }).catch(() => {});
}
