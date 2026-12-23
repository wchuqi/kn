#!/usr/bin/env node
// M3 验收：记忆曲线与复习。
//
// 用法：先 `pnpm dev`（1420 端口），再 `node scripts/m3-accept.mjs`。
// 环境变量：KEEP_VAULT=1 保留生成的测试库；BULK=10000 批量笔记数（至少 400）。
//
// 脚本里带了一份独立的 FSRS-6 实现（纯 JS），用来和后端算出来的保留率、
// 稳定性、到期日逐项对照，而不是只看界面上的数字。
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const vault = path.join(root, "samples", "m3-vault");
const reports = path.join(root, "samples", "reports");
// 验收绝不动用户真实设置：没给 KN_CONFIG_DIR 就隔离到系统临时目录，启动的 exe 也继承它。
if (!process.env.KN_CONFIG_DIR) {
  process.env.KN_CONFIG_DIR = path.join(os.tmpdir(), "kn-accept", "m3");
}
const settingsFile = path.join(process.env.KN_CONFIG_DIR, "settings.json");
const BULK = Number(process.env.BULK ?? 10000);
const DAY = 86_400_000;
const keepVault = process.env.KEEP_VAULT === "1";
const NOTE_REL = "学习/记忆曲线.md";
const NOTE_ABS = path.join(vault, "学习", "记忆曲线.md");
const EXE = path.join(root, "src-tauri", "target", "debug", "kn.exe");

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
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const near = (a, b, eps) => Math.abs(a - b) <= eps;
const relNear = (a, b, rel) => Math.abs(a - b) <= rel * Math.max(Math.abs(a), Math.abs(b));

/* ── 独立的 FSRS-6 实现（对照用） ───────────────────────── */

const W = [
  0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796,
  1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542,
];
const DECAY = -W[20];
const FACTOR = Math.pow(0.9, 1 / DECAY) - 1;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const retention = (tDays, s) =>
  Math.pow(1 + (FACTOR * Math.max(0, tDays)) / Math.max(0.1, s), DECAY);
const nextInterval = (s, target) =>
  clamp((Math.max(0.1, s) / FACTOR) * (Math.pow(target, 1 / DECAY) - 1), 0, 36500);
const dueInterval = (s, target) => Math.max(1, nextInterval(s, target));
const initDifficulty = (r) => W[4] - Math.exp(W[5] * (r - 1)) + 1;
function nextDifficulty(d, r) {
  const delta = -W[6] * (r - 3);
  return clamp(W[7] * initDifficulty(4) + (1 - W[7]) * (d + ((10 - d) / 9) * delta), 1, 10);
}
function nextState(s, d, elapsedDays, rating) {
  s = clamp(s, 0.1, 36500);
  d = clamp(d, 1, 10);
  const t = Math.max(0, elapsedDays);
  let stability;
  if (t === 0) {
    const sinc = Math.exp(W[17] * (rating - 3 + W[18])) * Math.pow(s, -W[19]);
    stability = s * (rating >= 2 ? Math.max(sinc, 1) : sinc);
  } else {
    const r = retention(t, s);
    if (rating === 1) {
      const sMin = s / Math.exp(W[17] * W[18]);
      const fresh =
        W[11] * Math.pow(d, -W[12]) * (Math.pow(s + 1, W[13]) - 1) * Math.exp((1 - r) * W[14]);
      stability = Math.min(fresh, sMin);
    } else {
      const hard = rating === 2 ? W[15] : 1;
      const easy = rating === 4 ? W[16] : 1;
      stability =
        s *
        (Math.exp(W[8]) *
          (11 - d) *
          Math.pow(s, -W[9]) *
          (Math.exp((1 - r) * W[10]) - 1) *
          hard *
          easy +
          1);
    }
  }
  return { s: clamp(stability, 0.1, 36500), d: nextDifficulty(d, rating) };
}

/* ── 测试库 ─────────────────────────────────────────────── */

const filler = (seed, n = 6) =>
  Array.from(
    { length: n },
    (_, i) => `第 ${i + 1} 段（${seed}）：这一段是测试用的填充文字，用来把笔记撑到最小字数以上，本身没有别的含义。`,
  ).join("\n\n");

const STUDY = [
  ["学习/记忆曲线.md", 5, `# 记忆曲线\n\n${filler("记忆曲线")}\n`],
  ["学习/间隔重复.md", 1, `# 间隔重复\n\n${filler("间隔重复")}\n`],
  ["学习/主动回忆.md", 20, `# 主动回忆\n\n${filler("主动回忆")}\n`],
  ["学习/费曼技巧.md", 20, `# 费曼技巧\n\n${filler("费曼技巧")}\n`],
  ["学习/卡片盒.md", 1, `# 卡片盒\n\n${filler("卡片盒")}\n`],
];
const ARCHIVE = ["归档/旧笔记.md", 3, `# 旧笔记\n\n${filler("旧笔记")}\n`];
const SHORT = ["短便签.md", 0, "# 便签\n\n买牛奶。\n"];
const NO_REVIEW = [
  "不复习.md",
  2,
  `---\nreview: false\n---\n\n# 不复习\n\n${filler("不复习")}\n`,
];

function bulkNote(n) {
  const id = String(n).padStart(5, "0");
  return `# 批量笔记 ${id}\n\n这一篇讲的是记忆曲线与间隔重复在知识库里的应用。标记词-${id}。\n\n${filler(id, 2)}\n`;
}

async function buildVault() {
  await fsp.rm(vault, { recursive: true, force: true });
  const now = Date.now();
  const entries = [];
  for (const [rel, days, content] of [...STUDY, ARCHIVE, SHORT, NO_REVIEW]) {
    entries.push({ rel, content, mtime: now - days * DAY });
  }
  for (let n = 0; n < BULK; n++) {
    const id = String(n).padStart(5, "0");
    const group = String(Math.floor(n / 50)).padStart(3, "0");
    entries.push({
      rel: `批量/组-${group}/笔记-${id}.md`,
      content: bulkNote(n),
      mtime: now - (n % 40) * DAY - 3_600_000,
    });
  }
  const dirs = new Set(entries.map((e) => path.dirname(path.join(vault, e.rel))));
  for (const dir of dirs) await fsp.mkdir(dir, { recursive: true });
  for (let i = 0; i < entries.length; i += 250) {
    await Promise.all(
      entries.slice(i, i + 250).map(async (e) => {
        const file = path.join(vault, e.rel);
        await fsp.writeFile(file, e.content, "utf8");
        const when = new Date(e.mtime);
        await fsp.utimes(file, when, when);
      }),
    );
  }
  return entries.length;
}

/* ── 页面辅助 ───────────────────────────────────────────── */

const mem = (page, fn, ...args) =>
  page.evaluate(({ fn, args }) => window.__kn.memory[fn](...args), { fn, args });

async function timed(page, fn, ...args) {
  return page.evaluate(
    async ({ fn, args }) => {
      const t0 = performance.now();
      const result = await window.__kn.memory[fn](...args);
      return { result, ms: performance.now() - t0 };
    },
    { fn, args },
  );
}

async function timedRuns(page, fn, runs, ...args) {
  const walls = [];
  let result = null;
  for (let i = 0; i < runs; i++) {
    const r = await timed(page, fn, ...args);
    walls.push(r.ms);
    result = r.result;
  }
  return { result, median: median(walls), max: Math.max(...walls) };
}

/** 轮询直到条件成立，返回最后一次取到的曲线。 */
async function waitCurve(page, abs, predicate, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  let curve = await mem(page, "curve", abs);
  while (!predicate(curve) && Date.now() < deadline) {
    await sleep(150);
    curve = await mem(page, "curve", abs);
  }
  return curve;
}

/** 快速切换（Ctrl+O）打开一篇笔记，并等文档真正载入编辑器。 */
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
  await page.waitForFunction(
    (s) => {
      const state = window.__kn.getState();
      return Boolean(
        state.active?.replace(/\\/g, "/").endsWith(s) &&
          window.__kn.loadedPath() === state.active &&
          !window.__kn.isSwitching(),
      );
    },
    suffix,
    { timeout: 10000 },
  );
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
      WEBVIEW2_USER_DATA_FOLDER: path.join(os.tmpdir(), "kn-m3-webview"),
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

/** 打开库，等索引就绪、等记忆回溯结束。 */
async function openVault(page) {
  return page.evaluate(async (v) => {
    const t0 = performance.now();
    await window.__kn.openVaultAt(v);
    const openMs = performance.now() - t0;
    let indexMs = -1;
    let memoryMs = -1;
    let tracked = -1;
    while (performance.now() - t0 < 240000) {
      const s = window.__kn.getState();
      if (indexMs < 0 && s.phase === "ready" && s.indexStatus?.ready) {
        indexMs = performance.now() - t0;
      }
      if (indexMs > 0) {
        const status = await window.__kn.memory.status();
        if (!status.backfilling) {
          memoryMs = performance.now() - t0;
          tracked = status.tracked;
          break;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return { openMs, indexMs, memoryMs, tracked };
  }, vault);
}

const nowParts = (page) =>
  page.evaluate(() => {
    const now = Date.now();
    const d = new Date(now);
    return {
      nowMs: now,
      dayStartMs: new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(),
      tzOffsetMs: -d.getTimezoneOffset() * 60_000,
    };
  });

/** 在总览里改每日复习上限并保存。 */
async function setDailyLimit(page, value) {
  await page.locator(".kn-mem-ov-settings input[type=number]").first().fill(String(value));
  await page.locator(".kn-mem-form-foot button").click();
  await page.waitForFunction(
    (v) => window.__kn.getState().memorySettings?.dailyLimit === v,
    value,
    { timeout: 8000 },
  );
}

/** 按 briefs 统计实际到期分布：逾期、今天、未来各天。 */
function histogram(briefs, dayStartMs, days) {
  const counts = new Array(days).fill(0);
  const beyondRels = [];
  let overdue = 0;
  let beyond = 0;
  for (const b of briefs) {
    if (b.dueMs < dayStartMs) {
      overdue += 1;
      counts[0] += 1;
      continue;
    }
    const day = Math.floor((b.dueMs - dayStartMs) / 86_400_000);
    if (day < days) counts[day] += 1;
    else {
      beyond += 1;
      beyondRels.push(`${b.rel}@${new Date(b.dueMs).toISOString()}`);
    }
  }
  return { counts, overdue, beyond, beyondRels };
}

/* ── 主流程 ─────────────────────────────────────────────── */

let app = null;
let browser = null;

try {
  if (BULK < 400) throw new Error("BULK 至少 400");
  try {
    await fetch("http://localhost:1420/");
  } catch {
    throw new Error("1420 端口没有开发服务器：先运行 pnpm dev");
  }
  if (await portOpen()) {
    throw new Error("9222 端口已被占用：先关掉上一个带调试端口的 kn.exe");
  }

  await fsp.mkdir(reports, { recursive: true });
  await fsp.mkdir(path.dirname(settingsFile), { recursive: true });
  await fsp.writeFile(settingsFile, JSON.stringify({ lastVault: null, recent: [] }), "utf8");

  const tBuild = Date.now();
  const count = await buildVault();
  metrics.vault = { notes: count, buildMs: Date.now() - tBuild, path: vault };
  console.log(`测试库：${count} 篇，生成用时 ${metrics.vault.buildMs} ms`);

  let session = await launch();
  app = session.app;
  browser = session.browser;
  let page = session.page;
  let errors = session.errors;

  /* 回溯 */
  const opened = await openVault(page);
  metrics.open = {
    openMs: round(opened.openMs),
    indexReadyMs: round(opened.indexMs),
    memoryReadyMs: round(opened.memoryMs),
  };
  const status = await mem(page, "status");
  const expectedTracked = BULK + STUDY.length + 1;
  check(
    "首次打开库：按文件时间回溯出全部笔记的记忆状态",
    opened.memoryMs > 0 && status.tracked === expectedTracked,
    `tracked=${status.tracked}（应为 ${expectedTracked}），回溯完成于打开后 ${round(opened.memoryMs)} ms`,
  );
  check(
    "太短的便签和 frontmatter 标记 review: false 的笔记不参与复习",
    status.excluded === 2,
    `excluded=${status.excluded}`,
  );
  check(
    "回溯不拖慢打开：记忆数据在索引就绪后 20 秒内建好",
    opened.memoryMs > 0 && opened.memoryMs - opened.indexMs < 20000,
    `索引 ${round(opened.indexMs)} ms，记忆 ${round(opened.memoryMs)} ms`,
  );
  const settings = status.settings;
  check(
    "默认设置：目标保留率 90%、每日上限 30、合并窗口 30 分钟、最短 50 字",
    settings.targetRetention === 0.9 &&
      settings.dailyLimit === 30 &&
      settings.mergeMinutes === 30 &&
      settings.minChars === 50,
    JSON.stringify(settings),
  );

  /* 曲线本身 */
  {
    const t = await nowParts(page);
    const curve = await mem(page, "curve", NOTE_ABS);
    const elapsed = (t.nowMs - curve.lastContactMs) / DAY;
    const expectedR = retention(elapsed, curve.stability);
    const expectedI = dueInterval(curve.stability, curve.target);
    metrics.curve = {
      rel: curve.rel,
      stability: round(curve.stability, 4),
      retentionNow: round(curve.retentionNow, 4),
      intervalDays: round(curve.intervalDays, 4),
      points: curve.points.length,
      events: curve.events.length,
    };
    check(
      "保留率按 FSRS-6 遗忘曲线衰减（与独立实现一致）",
      near(curve.retentionNow, expectedR, 1e-6),
      `后端 ${curve.retentionNow.toFixed(6)}，对照 ${expectedR.toFixed(6)}（${round(elapsed, 2)} 天前最后修改）`,
    );
    check(
      "到期日 = 保留率降到目标的那一天",
      near(curve.intervalDays, expectedI, 1e-6) &&
        near(curve.dueMs, curve.lastContactMs + expectedI * DAY, 1000),
      `间隔 ${curve.intervalDays.toFixed(4)} 天，到期 ${new Date(curve.dueMs).toISOString()}`,
    );
    const points = curve.points;
    const sorted = points.every((p, i) => i === 0 || p.tMs >= points[i - 1].tMs);
    const inRange = points.every((p) => p.r > 0 && p.r <= 1 + 1e-9);
    const future = points.filter((p) => p.tMs >= t.nowMs);
    const futureFalling = future.every((p, i) => i === 0 || p.r <= future[i - 1].r + 1e-9);
    check(
      "曲线采样点按时间排列、保留率在 0–1 之间、未来段单调下降",
      sorted && inRange && futureFalling && points.length >= 16 && points.length <= 600,
      `共 ${points.length} 点，未来 ${future.length} 点`,
    );
    check(
      "回溯出的历史：创建时给了初始稳定性",
      curve.events.length >= 1 && curve.events[0].kind === "create",
      `事件 ${curve.events.map((e) => e.kind).join(" → ")}`,
    );
    check(
      "曲线从最后修改那一刻开始衰减",
      near(points[0].tMs, curve.lastContactMs, 2000) && near(points[0].r, 1, 1e-6),
      `起点 ${new Date(points[0].tMs).toISOString()}，保持率 ${round(points[0].r, 3)}`,
    );
  }

  /* 文件树记忆指示与右侧面板 */
  // 两栏默认收起，这一段要用右侧面板和文件树，先固定展开。
  await page.evaluate(() => {
    const s = window.__kn.getState();
    if (!s.sidebarOpen) window.__kn.toggleSidebar();
    if (!s.rightOpen) window.__kn.toggleRight();
  });
  await openBySwitch(page, "记忆曲线", NOTE_REL);
  await page.waitForSelector(".kn-mem-side .kn-mem-chart", { timeout: 8000 });
  {
    const sideText = await page.locator(".kn-mem-side").innerText();
    check(
      "右侧面板显示当前笔记的记忆曲线和保持率",
      /\d+%/.test(sideText) && (await page.locator(".kn-mem-side .kn-mem-chart-svg").count()) === 1,
      sideText.replace(/\s+/g, " ").slice(0, 60),
    );
    await page.locator(".kn-tree-row.is-dir", { hasText: "学习" }).first().click();
    await page.waitForFunction(
      () => [...document.querySelectorAll(".kn-tree-row")].some((r) => r.textContent?.includes("间隔重复")),
      null,
      { timeout: 5000 },
    );
    const dots = await page.evaluate(() => {
      const rows = [...document.querySelectorAll(".kn-tree-row")].filter((r) =>
        ["记忆曲线", "间隔重复", "主动回忆", "费曼技巧", "卡片盒"].some((n) => r.textContent?.includes(n)),
      );
      return rows.map((r) => {
        const dot = r.querySelector(".kn-tree-mem");
        return { name: r.textContent?.trim() ?? "", tone: dot?.className.replace("kn-tree-mem is-", "") ?? null };
      });
    });
    const tones = new Set(dots.map((d) => d.tone));
    check(
      "文件树里每篇笔记带记忆强度圆点（绿 / 黄 / 红三档都出现）",
      dots.length === STUDY.length && tones.has("green") && tones.has("yellow") && tones.has("red"),
      dots.map((d) => `${d.name}:${d.tone}`).join(" "),
    );
    await page.screenshot({ path: path.join(reports, "m3-side.png") });
  }

  /* 编辑 → 曲线回升 */
  {
    const before = await mem(page, "curve", NOTE_ABS);
    const t = await nowParts(page);
    const elapsed = (t.nowMs - before.lastContactMs) / DAY;
    const expected = nextState(before.stability, before.difficulty, elapsed, 3);
    await page.locator("#kn-editor .ProseMirror").click();
    await page.keyboard.press("Control+End");
    const ADDED = "这一段是验收时新写的内容，用来把文档再撑长一些，一共四十个汉字左右。";
    await page.keyboard.insertText(ADDED);
    await page.evaluate(() => window.__kn.flush());
    const after = await waitCurve(page, NOTE_ABS, (c) => c.events.length > before.events.length);
    const event = after.events[after.events.length - 1];
    check(
      "编辑一次：曲线多一个 edit 事件，保留率回升到 1",
      after.events.length === before.events.length + 1 &&
        event.kind === "edit" &&
        after.retentionNow > 0.999,
      `事件 ${before.events.length} → ${after.events.length}，保持率 ${round(before.retentionNow, 3)} → ${round(after.retentionNow, 3)}`,
    );
    check(
      "编辑按「记得」计：稳定性、难度与独立实现一致",
      relNear(after.stability, expected.s, 1e-3) && relNear(after.difficulty, expected.d, 1e-3),
      `稳定性 ${before.stability.toFixed(4)} → ${after.stability.toFixed(4)}（对照 ${expected.s.toFixed(4)}），难度 ${before.difficulty.toFixed(4)} → ${after.difficulty.toFixed(4)}`,
    );
    check(
      "编辑后到期日推后，间隔与独立实现一致",
      after.dueMs > before.dueMs &&
        near(after.intervalDays, dueInterval(after.stability, after.target), 1e-6),
      `间隔 ${round(before.intervalDays, 2)} 天 → ${round(after.intervalDays, 2)} 天`,
    );
    check(
      "改动量记录在事件里（≈ 新增的字数）",
      event.changedChars >= ADDED.length && event.changedChars <= ADDED.length * 2,
      `changedChars=${event.changedChars}，新增 ${ADDED.length} 字`,
    );
    metrics.edit = {
      stabilityBefore: round(before.stability, 4),
      stabilityAfter: round(after.stability, 4),
      intervalBefore: round(before.intervalDays, 3),
      intervalAfter: round(after.intervalDays, 3),
    };

    // 合并窗口内再改：不产生新事件。
    const mergedBefore = after;
    const MORE = "紧接着又补了三十个字左右的补充说明。";
    await page.keyboard.insertText(MORE);
    await page.evaluate(() => window.__kn.flush());
    await sleep(700);
    const merged = await mem(page, "curve", NOTE_ABS);
    const mergedEvent = merged.events[merged.events.length - 1];
    check(
      "合并窗口内的连续编辑算一次接触",
      merged.events.length === mergedBefore.events.length &&
        merged.stability === mergedBefore.stability &&
        merged.events[merged.events.length - 1].atMs === event.atMs,
      `事件数 ${merged.events.length}，稳定性 ${merged.stability.toFixed(4)} 不变`,
    );

    // 改动太小：不算接触。
    await page.keyboard.insertText("五个字的改动");
    await page.evaluate(() => window.__kn.flush());
    await sleep(700);
    const tiny = await mem(page, "curve", NOTE_ABS);
    check(
      "改动量太小的编辑不算一次接触",
      tiny.events.length === merged.events.length &&
        tiny.events[tiny.events.length - 1].changedChars === mergedEvent.changedChars,
      `事件数 ${tiny.events.length}，changedChars ${tiny.events[tiny.events.length - 1].changedChars}`,
    );
    await page.waitForSelector(".kn-mem-side .kn-mem-chart-event.is-edit", {
      state: "attached",
      timeout: 8000,
    });
    check(
      "右侧面板的曲线图上画出 edit 回升点",
      (await page.locator(".kn-mem-side .kn-mem-chart-event.is-edit").count()) >= 1,
      `edit 标记 ${await page.locator(".kn-mem-side .kn-mem-chart-event.is-edit").count()} 个`,
    );
  }

  /* 总览 */
  await page.keyboard.press("Control+Shift+M");
  await page.waitForSelector(".kn-mem-ov", { timeout: 8000 });
  {
    const t = await nowParts(page);
    const overview = await mem(page, "overview", t.nowMs, t.dayStartMs, t.tzOffsetMs);
    const due = await mem(page, "due", t.nowMs, t.dayStartMs);
    const cards = await page.locator(".kn-mem-statcard").allInnerTexts();
    check(
      "Ctrl+Shift+M 打开记忆总览：今日待复习、已复习、连续天数、未来 7 天",
      cards.length === 4 && cards[0].includes(String(due.total)),
      cards.map((c) => c.replace(/\s+/g, " ")).join(" | "),
    );
    check(
      "总览统计与后端一致",
      overview.tracked === expectedTracked && overview.dueToday === due.total,
      `tracked=${overview.tracked} dueToday=${overview.dueToday} 平均保持率 ${round(overview.avgRetention, 3)}`,
    );
    const rows = await page.locator(".kn-mem-atrisk-row .kn-mem-atrisk-pct").allInnerTexts();
    const pcts = rows.map((r) => Number(r.replace("%", "")));
    check(
      "濒临遗忘清单按保持率从低到高排列",
      pcts.length > 0 && pcts.length <= 20 && pcts.every((p, i) => i === 0 || p >= pcts[i - 1]),
      `${pcts.length} 篇：${pcts.slice(0, 6).join("% ")}% …`,
    );
    check(
      "预测图有 30 天的柱",
      (await page.locator(".kn-mem-ov-forecast svg").count()) >= 1,
      `svg ${await page.locator(".kn-mem-ov-forecast svg").count()} 个`,
    );
    const strengthHead = await page.locator(".kn-mem-ov-strength-head").innerText();
    const strengthLegend = await page.locator(".kn-mem-ov-strength-legend").innerText();
    const strengthTotal =
      overview.strength.green + overview.strength.yellow + overview.strength.red;
    check(
      "总览显示平均保持率和记忆强度分布",
      /平均保持率 \d+%/.test(strengthHead) &&
        strengthTotal === overview.tracked &&
        strengthLegend.includes(String(overview.strength.red)) &&
        strengthLegend.includes(String(overview.strength.green)),
      `${strengthHead.replace(/\s+/g, " ")}；${strengthLegend.replace(/\s+/g, " ")}`,
    );
    await page.screenshot({ path: path.join(reports, "m3-overview.png") });

    /* 预测图与实际一致（不限额时） */
    await setDailyLimit(page, 0);
    const t2 = await nowParts(page);
    const briefs = await mem(page, "briefs", t2.nowMs);
    const forecast = await mem(page, "forecast", 30, t2.nowMs, t2.dayStartMs);
    const actual = histogram(briefs, t2.dayStartMs, 30);
    const mismatch = forecast.days.findIndex((d, i) => d.count !== actual.counts[i]);
    const same = mismatch < 0;
    check(
      "不限额时，预测图每天的数量 = 实际到期的笔记数",
      same && forecast.limit === null && forecast.overdue === actual.overdue,
      `逾期 ${forecast.overdue}/${actual.overdue}（预测/实际）；limit=${JSON.stringify(forecast.limit)}；` +
        (same
          ? `前 5 天 ${forecast.days.slice(0, 5).map((d) => d.count).join("/")}`
          : `第 ${mismatch + 1} 天 ${forecast.days[mismatch]?.count} ≠ ${actual.counts[mismatch]}，` +
            `前 5 天 ${forecast.days.slice(0, 5).map((d) => d.count).join("/")}，实际 ${actual.counts.slice(0, 5).join("/")}`),
    );
    metrics.forecast = {
      overdue: forecast.overdue,
      first5: forecast.days.slice(0, 5).map((d) => d.count),
      beyond30: actual.beyond,
    };

    /* 每日上限：超额顺延 */
    await setDailyLimit(page, 5);
    const t3 = await nowParts(page);
    const due5 = await mem(page, "due", t3.nowMs, t3.dayStartMs);
    const forecast5 = await mem(page, "forecast", 30, t3.nowMs, t3.dayStartMs);
    const totalDue = actual.counts[0];
    check(
      "每日上限 5：今日待复习列表只给 5 篇，其余顺延",
      due5.items.length === 5 && due5.total === totalDue && due5.deferred === totalDue - 5,
      `total=${due5.total} items=${due5.items.length} deferred=${due5.deferred}`,
    );
    check(
      "待复习列表按保持率从低到高排序",
      due5.items.every((it, i) => i === 0 || it.retention >= due5.items[i - 1].retention),
      due5.items.map((it) => `${it.rel.split("/").pop()} ${round(it.retention, 3)}`).join("，"),
    );
    const planned = forecast5.days.reduce((sum, d) => sum + d.count, 0);
    const moved = forecast5.days.reduce((sum, d) => sum + d.postponedIn, 0);
    const inWindow = totalDue + actual.counts.slice(1).reduce((a, b) => a + b, 0);
    check(
      "预测图按上限重新排布：每天不超过 5 篇，顺延量对得上",
      forecast5.days.every((d) => d.count <= 5) &&
        forecast5.days[0].count === 5 &&
        forecast5.days[0].postponedOut === totalDue - 5 &&
        moved === planned - forecast5.days[0].count &&
        planned + forecast5.overflow === inWindow + actual.beyond,
      `第 1 天 ${forecast5.days[0].count} 篇、顺延 ${forecast5.days[0].postponedOut} 篇，30 天共排 ${planned} 篇，窗口外 ${forecast5.overflow} 篇（实际窗口外 ${actual.beyond}：${actual.beyondRels.join("，") || "无"}）`,
    );
  }

  /* 复习流程 */
  {
    const before = await nowParts(page);
    const dueBefore = await mem(page, "due", before.nowMs, before.dayStartMs);
    await page.locator(".kn-mem-ov-actions .kn-mem-btn.is-primary").click();
    await page.waitForSelector(".kn-mem-rv", { timeout: 8000 });
    await page.waitForSelector(".kn-mem-rv-doc:not(:has(.kn-mem-rv-skeleton))", { timeout: 8000 });
    const queue = await page.locator(".kn-mem-rv-list > li").count();
    const masked = (await page.locator(".kn-mem-rate").count()) === 0;
    const revealText = await page.locator(".kn-mem-rv-reveal").innerText();
    check(
      "开始复习：进入回忆模式，正文默认遮挡",
      queue === 5 && masked && (await page.locator(".kn-mem-rv-list > li.is-current").count()) === 1,
      `队列 ${queue} 篇，按钮「${revealText.replace(/\s+/g, " ")}」`,
    );
    const ratings = [3, 4, 2, 1, 3];
    const intervals = [];
    const buttons = [];
    for (let i = 0; i < ratings.length; i++) {
      await page.keyboard.press("Space");
      await page.waitForSelector(".kn-mem-rate.is-r4", { timeout: 5000 });
      if (i === 0) {
        const texts = await page.locator(".kn-mem-rate").allInnerTexts();
        buttons.push(...texts);
        await page.screenshot({ path: path.join(reports, "m3-review.png") });
      }
      const item = await page.evaluate((idx) => {
        const r = window.__kn.getState().review;
        return r.items[idx];
      }, i);
      await page.keyboard.press(String(ratings[i]));
      await page.waitForSelector(".kn-mem-rv-result", { timeout: 8000 });
      const outcome = await page.evaluate(() => {
        const r = window.__kn.getState().review;
        const last = r.outcomeCurve.events[r.outcomeCurve.events.length - 1];
        return { outcome: r.outcome, atMs: last.atMs, kind: last.kind, rating: last.rating };
      });
      const elapsed = (outcome.atMs - item.lastContactMs) / DAY;
      const expected = nextState(item.stability, item.difficulty, elapsed, ratings[i]);
      const expectedInterval = dueInterval(expected.s, 0.9);
      const o = outcome.outcome;
      intervals.push(o.intervalDays);
      const ok =
        outcome.kind === "review" &&
        outcome.rating === ratings[i] &&
        near(o.stabilityAfter, expected.s, 1e-6) &&
        near(o.difficultyAfter, expected.d, 1e-6) &&
        near(o.intervalDays, expectedInterval, 1e-6) &&
        near(o.note.dueMs, outcome.atMs + expectedInterval * DAY, 2000);
      check(
        `第 ${i + 1} 篇打分「${["忘记", "模糊", "记得", "太简单"][ratings[i] - 1]}」：稳定性、难度、间隔、到期日与独立实现一致`,
        ok,
        `稳定性 ${o.stabilityBefore.toFixed(3)} → ${o.stabilityAfter.toFixed(3)}，间隔 ${o.intervalDays.toFixed(3)} 天，难度 ${o.difficultyBefore.toFixed(3)} → ${o.difficultyAfter.toFixed(3)}`,
      );
      if (i === 0) {
        const chart = await page.locator(".kn-mem-rv-result-chart .kn-mem-chart").count();
        check("打分后立刻显示这篇笔记的记忆曲线", chart === 1, `结果区曲线 ${chart} 个`);
        await page.screenshot({ path: path.join(reports, "m3-result.png") });
      }
      await page.keyboard.press("Enter");
      if (i < ratings.length - 1) {
        await page.waitForFunction((idx) => window.__kn.getState().review?.index === idx, i + 1, {
          timeout: 8000,
        });
        await page.waitForSelector(".kn-mem-rv-doc:not(:has(.kn-mem-rv-skeleton))", { timeout: 8000 });
      }
    }
    await page.waitForSelector(".kn-mem-rv-done", { timeout: 8000 });
    const reviewed = await page.evaluate(() => window.__kn.getState().review.reviewed);
    check("5 篇复习完显示完成页", reviewed === 5, `reviewed=${reviewed}`);
    check(
      "四个打分按钮上直接显示下次间隔",
      buttons.length === 4 && buttons.every((b) => /\d/.test(b) && /天|小时|个月/.test(b)),
      buttons.map((b) => b.replace(/\s+/g, " ")).join(" | "),
    );
    check(
      "打分改变到期日：太简单 > 记得 > 模糊 > 忘记",
      intervals[1] > intervals[0] && intervals[0] > intervals[2] && intervals[2] > intervals[3],
      intervals.map((v, i) => `${["忘记", "模糊", "记得", "太简单"][ratings[i] - 1]} ${v.toFixed(2)} 天`).join("，"),
    );
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => window.__kn.getState().memoryMode === "none", null, {
      timeout: 5000,
    });

    const after = await nowParts(page);
    const overview = await mem(page, "overview", after.nowMs, after.dayStartMs, after.tzOffsetMs);
    check(
      "复习后：今日已复习 +5，连续天数 ≥ 1，待复习减少 5",
      overview.reviewedToday === 5 &&
        overview.streakDays >= 1 &&
        overview.dueToday === dueBefore.total - 5,
      `已复习 ${overview.reviewedToday}，连续 ${overview.streakDays} 天，待复习 ${dueBefore.total} → ${overview.dueToday}`,
    );
    metrics.review = { intervals: intervals.map((v) => round(v, 3)), reviewedToday: overview.reviewedToday };
  }

  /* 立即复习当前笔记 */
  {
    await openBySwitch(page, "记忆曲线", NOTE_REL);
    const before = await mem(page, "curve", NOTE_ABS);
    await page.locator(".kn-mem-side-actions button").first().click();
    await page.waitForSelector(".kn-mem-rv", { timeout: 8000 });
    await page.waitForSelector(".kn-mem-rv-doc:not(:has(.kn-mem-rv-skeleton))", { timeout: 8000 });
    await page.keyboard.press("Space");
    await page.waitForSelector(".kn-mem-rate.is-r4", { timeout: 5000 });
    await page.keyboard.press("3");
    await page.waitForSelector(".kn-mem-rv-result", { timeout: 8000 });
    const after = await mem(page, "curve", NOTE_ABS);
    const last = after.events[after.events.length - 1];
    check(
      "右侧面板「立即复习」：没到期也能复习，曲线多一个 review 事件",
      after.events.length === before.events.length + 1 &&
        last.kind === "review" &&
        last.rating === 3 &&
        after.stability > before.stability,
      `事件 ${before.events.length} → ${after.events.length}，稳定性 ${before.stability.toFixed(3)} → ${after.stability.toFixed(3)}`,
    );
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => window.__kn.getState().memoryMode === "none", null, {
      timeout: 5000,
    });
  }

  /* 备份 */
  {
    await page.keyboard.press("Control+Shift+M");
    await page.waitForSelector(".kn-mem-ov-data", { timeout: 8000 });
    await page.locator(".kn-mem-ov-data button").first().click();
    await page.waitForFunction(() => Boolean(window.__kn.getState().memoryBackup), null, {
      timeout: 10000,
    });
    const backup = await page.evaluate(() => window.__kn.getState().memoryBackup);
    const stat = fs.existsSync(backup.path) ? fs.statSync(backup.path) : null;
    check(
      "复习日志可以备份到库里",
      stat !== null && stat.size > 0 && backup.bytes === stat.size,
      `${backup.path}（${backup.bytes} 字节）`,
    );
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => window.__kn.getState().memoryMode === "none", null, {
      timeout: 5000,
    });
  }

  /* 性能 */
  {
    const t = await nowParts(page);
    const overview = await timedRuns(page, "overview", 5, t.nowMs, t.dayStartMs, t.tzOffsetMs);
    const briefs = await timedRuns(page, "briefs", 5, t.nowMs);
    const forecast = await timedRuns(page, "forecast", 5, 30, t.nowMs, t.dayStartMs);
    const due = await timedRuns(page, "due", 5, t.nowMs, t.dayStartMs);
    const curve = await timedRuns(page, "curve", 5, NOTE_ABS);
    metrics.perf = {
      overviewMs: round(overview.median),
      briefsMs: round(briefs.median),
      forecastMs: round(forecast.median),
      dueMs: round(due.median),
      curveMs: round(curve.median),
      tracked: overview.result.tracked,
    };
    check(
      `1 万篇库上记忆查询耗时（5 次取中位数，含 IPC）`,
      overview.median < 300 && briefs.median < 300 && forecast.median < 300 && due.median < 300 && curve.median < 100,
      `总览 ${round(overview.median)} ms，强度 ${round(briefs.median)} ms，预测 ${round(forecast.median)} ms，待复习 ${round(due.median)} ms，曲线 ${round(curve.median)} ms`,
    );
  }

  /* 重启后数据还在 */
  {
    const snapshot = await page.evaluate(async (abs) => {
      const state = window.__kn.getState();
      const curve = await window.__kn.memory.curve(abs);
      return {
        tracked: state.memoryStatus.tracked,
        dailyLimit: state.memorySettings.dailyLimit,
        events: curve.events.length,
        stability: curve.stability,
        dueMs: curve.dueMs,
        lastKind: curve.events[curve.events.length - 1].kind,
      };
    }, NOTE_ABS);
    await browser.close().catch(() => {});
    app.kill();
    await waitForPortClosed();
    session = await launch();
    app = session.app;
    browser = session.browser;
    page = session.page;
    errors = [...errors, ...session.errors];
    const reopened = await openVault(page);
    const again = await page.evaluate(async (abs) => {
      const state = window.__kn.getState();
      const curve = await window.__kn.memory.curve(abs);
      const d = new Date();
      const overview = await window.__kn.memory.overview(
        Date.now(),
        new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(),
        -d.getTimezoneOffset() * 60_000,
      );
      return {
        tracked: state.memoryStatus.tracked,
        dailyLimit: state.memorySettings.dailyLimit,
        events: curve.events.length,
        stability: curve.stability,
        dueMs: curve.dueMs,
        lastKind: curve.events[curve.events.length - 1].kind,
        reviewedToday: overview.reviewedToday,
        backfilling: overview.backfilling,
      };
    }, NOTE_ABS);
    check(
      "关掉重开：记忆状态、事件日志和设置都还在，没有被重新回溯覆盖",
      reopened.memoryMs > 0 &&
        again.tracked === snapshot.tracked &&
        again.dailyLimit === snapshot.dailyLimit &&
        again.events === snapshot.events &&
        again.stability === snapshot.stability &&
        again.dueMs === snapshot.dueMs &&
        again.lastKind === "review" &&
        again.reviewedToday === 6 &&
        again.backfilling === false,
      `事件 ${again.events} 条，稳定性 ${again.stability.toFixed(4)}，今日已复习 ${again.reviewedToday}`,
    );
    metrics.restart = { openMs: round(reopened.openMs), memoryReadyMs: round(reopened.memoryMs) };
  }

  check("全程控制台没有错误", errors.length === 0, errors.slice(0, 5).join(" | "));

  const failed = results.filter((r) => !r.ok);
  const report = {
    at: new Date().toISOString(),
    vault: metrics.vault,
    metrics,
    passed: results.length - failed.length,
    failed: failed.length,
    results,
  };
  await fsp.writeFile(
    path.join(reports, "m3-report.json"),
    JSON.stringify(report, null, 2),
    "utf8",
  );
  console.log(`\n${report.passed}/${results.length} 通过，报告：samples/reports/m3-report.json`);
  process.exitCode = failed.length === 0 ? 0 : 1;
} catch (err) {
  console.error("验收脚本出错：", err);
  process.exitCode = 2;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (app) app.kill();
  await fsp
    .writeFile(settingsFile, JSON.stringify({ lastVault: null, recent: [] }), "utf8")
    .catch(() => {});
  if (!keepVault) await fsp.rm(vault, { recursive: true, force: true }).catch(() => {});
}
