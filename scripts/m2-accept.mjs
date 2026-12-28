#!/usr/bin/env node
// M2 验收：在 1 万篇笔记的库上，实测索引、搜索、双链、反向链接、标签与文件监听。
//
// 用法：先 `pnpm dev`（1420 端口），再 `node scripts/m2-accept.mjs`。
// 环境变量 KEEP_VAULT=1 保留生成的测试库，否则跑完删除。
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const vault = path.join(root, "samples", "m2-vault");
const reports = path.join(root, "samples", "reports");
// 验收绝不动用户真实设置：没给 KN_CONFIG_DIR 就隔离到系统临时目录，启动的 exe 也继承它。
if (!process.env.KN_CONFIG_DIR) {
  process.env.KN_CONFIG_DIR = path.join(os.tmpdir(), "kn-accept", "m2");
}
const settingsFile = path.join(process.env.KN_CONFIG_DIR, "settings.json");
const BULK = 10000;
const TOTAL = BULK + 4;
const keepVault = process.env.KEEP_VAULT === "1";

const results = [];
const metrics = {};

function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail: String(detail) });
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
}

const round = (value) => Math.round(value * 10) / 10;
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const flat = (text) => text.replace(/\s+/g, " ").trim();

/* ── 测试库 ─────────────────────────────────────────────── */

const HOME = `---
title: 首页
tags: [测试, 记忆]
---

# 首页

这里链接到 [[目标/被链接的笔记|被链接的笔记]]，还有一个不存在的 [[还没写的笔记]]。

正文里的标签： #复习 和 #记忆曲线。

## 第一节

第一节的内容。

## 第二节

第二节的内容。

## 附录

${Array.from(
  { length: 60 },
  (_, i) =>
    `附录第 ${i + 1} 段：这是一段用来把文档撑长的填充文字，本身没有意义，只为了让大纲的最后一项落在首屏之外。`,
).join("\n\n")}
`;

const TARGET = `# 被链接的笔记

这是目标笔记，里面有一个独特的词：紫貂七号。
`;

const REFERRER = `# 引用者

引用者提到了 [[首页]]，上下文里有独特的词：青鸾九号。
`;

const TAGGED = `---
tags:
  - 测试
  - 归档
---

# 带标签的笔记

正文里的标签 #复习。
`;

function bulkNote(n) {
  const id = String(n).padStart(5, "0");
  const group = String(Math.floor(n / 50)).padStart(3, "0");
  const lines = [];
  if (n % 5 === 0) {
    lines.push("---", `title: 批量笔记 ${id}`, `tags: [批量, 组-${group}]`, "---", "");
  }
  lines.push(`# 批量笔记 ${id}`, "");
  lines.push(`这一篇讲的是记忆曲线与间隔重复在知识库里的应用。标记词-${id}。`, "");
  if (n % 2000 === 0) lines.push("这一篇还带着一个稀有词五号。", "");
  if (n % 100 === 0) lines.push("相关的入口是 [[首页]]，可以先从那里读起。", "");
  lines.push(
    "## 要点",
    "",
    "- 第一次复习在一天之后",
    "- 第二次复习在一周之后",
    "- 第三次复习在一个月之后",
    "",
    "记忆曲线会随着复习次数逐渐变平，所以间隔要一次比一次长。",
    "",
  );
  return lines.join("\n");
}

async function buildVault() {
  await fsp.rm(vault, { recursive: true, force: true });
  const files = [
    ["首页.md", HOME],
    ["目标/被链接的笔记.md", TARGET],
    ["来源/引用者.md", REFERRER],
    ["标签/带标签的笔记.md", TAGGED],
  ];
  for (let n = 0; n < BULK; n++) {
    const id = String(n).padStart(5, "0");
    const group = String(Math.floor(n / 50)).padStart(3, "0");
    files.push([`批量/组-${group}/笔记-${id}.md`, bulkNote(n)]);
  }
  const dirs = new Set(files.map(([rel]) => path.dirname(path.join(vault, rel))));
  for (const dir of dirs) await fsp.mkdir(dir, { recursive: true });
  for (let i = 0; i < files.length; i += 250) {
    await Promise.all(
      files.slice(i, i + 250).map(([rel, content]) =>
        fsp.writeFile(path.join(vault, rel), content, "utf8"),
      ),
    );
  }
  return files.length;
}

/* ── 页面辅助 ───────────────────────────────────────────── */

const getState = (page) => page.evaluate(() => window.__kn.getState());
const getMarkdown = (page) => page.evaluate(() => window.__kn.getMarkdown());

async function searchTimed(page, query, runs = 1) {
  return page.evaluate(
    async ({ query, runs }) => {
      const walls = [];
      let response = null;
      for (let i = 0; i < runs; i++) {
        const t0 = performance.now();
        response = await window.__kn.search(query);
        walls.push(performance.now() - t0);
      }
      return { response, walls };
    },
    { query, runs },
  );
}

/** 用快速切换（Ctrl+O）打开一篇笔记，并等文档真正载入编辑器。 */
async function openBySwitch(page, query, suffix) {
  await page.keyboard.press("Control+O");
  await page.waitForSelector(".kn-palette-input input", { timeout: 5000 });
  await page.keyboard.type(query);
  // 等候选列表跟上输入：高亮的那一条必须是目标笔记，否则回车会打开旧列表里的第一项。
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
      return Boolean(state.active?.replace(/\\/g, "/").endsWith(s)) && window.__kn.loadedPath() === state.active && !window.__kn.isSwitching();
    },
    suffix,
    { timeout: 10000 },
  );
}

async function waitForCdp() {
  for (let i = 0; i < 60; i++) {
    try {
      const response = await fetch("http://127.0.0.1:9222/json/version");
      if (response.ok) return;
    } catch {
      // 还没起来
    }
    await sleep(500);
  }
  throw new Error("9222 端口一直没有调试接口");
}

/* ── 主流程 ─────────────────────────────────────────────── */

let app = null;
let browser = null;

try {
  try {
    await fetch("http://127.0.0.1:9222/json/version");
    throw new Error("9222 端口已被占用：先关掉上一个带调试端口的 kn.exe");
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("9222 端口已被占用")) throw err;
  }

  await fsp.mkdir(reports, { recursive: true });
  await fsp.mkdir(path.dirname(settingsFile), { recursive: true });
  await fsp.writeFile(settingsFile, JSON.stringify({ lastVault: null, recent: [] }), "utf8");

  const t0 = Date.now();
  const count = await buildVault();
  metrics.vault = { notes: count, buildMs: Date.now() - t0, path: vault };
  console.log(`测试库：${count} 篇，生成用时 ${metrics.vault.buildMs} ms`);
  // 只生成测试库就退出（调试用，配合 scripts/m2-debug-switch.mjs）。
  if (process.env.BUILD_ONLY === "1") process.exit(0);

  app = spawn(path.join(root, "src-tauri", "target", "debug", "kn.exe"), [], {
    cwd: path.join(root, "src-tauri"),
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=9222",
      WEBVIEW2_USER_DATA_FOLDER: path.join(os.tmpdir(), "kn-m2-webview"),
    },
    stdio: "ignore",
  });
  await waitForCdp();

  browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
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

  /* 索引 */
  const indexTiming = await page.evaluate(async (v) => {
    const start = performance.now();
    await window.__kn.openVaultAt(v);
    const opened = performance.now();
    while (performance.now() - start < 120000) {
      const state = window.__kn.getState();
      if (state.phase === "ready" && state.indexStatus?.ready) {
        return { openMs: opened - start, indexMs: performance.now() - start };
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return { openMs: opened - start, indexMs: -1 };
  }, vault);
  metrics.index = { openMs: round(indexTiming.openMs), readyMs: round(indexTiming.indexMs) };

  await page
    .waitForFunction((n) => window.__kn.getState().notes.length === n, TOTAL, { timeout: 15000 })
    .catch(() => {});
  const s0 = await getState(page);
  check("索引建立完成，1 万篇笔记全部入库", s0.notes.length === TOTAL, `notes=${s0.notes.length}`);
  check(
    "打开库到索引就绪的耗时",
    indexTiming.indexMs > 0 && indexTiming.indexMs < 20000,
    `打开 ${round(indexTiming.openMs)} ms，含建索引共 ${round(indexTiming.indexMs)} ms`,
  );
  const indexStatus = s0.indexStatus;
  check(
    "索引状态记录已索引的笔记数",
    Boolean(indexStatus) && indexStatus.total === TOTAL && indexStatus.ready === true,
    JSON.stringify(indexStatus),
  );

  /* 搜索 API */
  {
    const { response, walls } = await searchTimed(page, "记忆", 7);
    const med = median(walls);
    metrics.searchCommon = {
      query: "记忆",
      wallMedianMs: round(med),
      wallMaxMs: round(Math.max(...walls)),
      rustMs: response?.elapsedMs,
      total: response?.total,
      hits: response?.hits.length,
      truncated: response?.truncated,
    };
    check(
      "搜索「记忆」命中 1 万多篇并截断到前 50 条",
      response?.total === BULK + 1 && response.hits.length === 50 && response.truncated === true,
      `total=${response?.total} hits=${response?.hits.length} truncated=${response?.truncated}`,
    );
    check(
      "1 万篇库上搜索耗时 < 100 ms（7 次取中位数，含 IPC 往返）",
      med < 100,
      `中位数 ${round(med)} ms，最大 ${round(Math.max(...walls))} ms，Rust 侧 ${response?.elapsedMs} ms`,
    );
  }
  {
    const { response, walls } = await searchTimed(page, "紫貂七号", 5);
    const hit = response?.hits[0];
    const match = hit?.matches[0];
    metrics.searchRare = { wallMedianMs: round(median(walls)), rustMs: response?.elapsedMs };
    check(
      "搜索「紫貂七号」精确命中 1 篇",
      response?.hits.length === 1 && hit.rel === "目标/被链接的笔记.md",
      `命中 ${hit?.rel}，${round(median(walls))} ms`,
    );
    check(
      "命中预览的高亮偏移正确",
      Boolean(match) && match.text.slice(match.start, match.end) === "紫貂七号",
      match ? `第 ${match.line} 行：「${match.text}」[${match.start}, ${match.end})` : "没有预览",
    );
  }
  {
    const { response } = await searchTimed(page, "标记词-00417", 3);
    check(
      "搜索「标记词-00417」精确命中 1 篇",
      response?.hits.length === 1 && response.hits[0].rel === "批量/组-008/笔记-00417.md",
      `命中 ${response?.hits[0]?.rel}`,
    );
  }
  {
    const { response } = await searchTimed(page, "稀有词五号", 3);
    check("搜索「稀有词五号」命中 5 篇", response?.total === 5, `total=${response?.total}`);
  }
  {
    const { response } = await searchTimed(page, "tag:测试", 3);
    const rels = (response?.hits ?? []).map((hit) => hit.rel).sort();
    check(
      "tag:测试 命中 2 篇",
      response?.total === 2 && rels.join("|") === "标签/带标签的笔记.md|首页.md",
      `total=${response?.total}：${rels.join("、")}`,
    );
  }
  {
    const { response } = await searchTimed(page, "记忆 tag:组-007", 3);
    check("「记忆 tag:组-007」命中 10 篇", response?.total === 10, `total=${response?.total}`);
  }
  {
    const { response } = await searchTimed(page, "批量笔记 00417", 3);
    check(
      "标题搜索「批量笔记 00417」首条就是它",
      response?.hits[0]?.rel === "批量/组-008/笔记-00417.md",
      `首条 ${response?.hits[0]?.rel}`,
    );
  }

  /* 全文搜索面板 */
  await page.keyboard.press("Control+Shift+F");
  await page.waitForSelector(".kn-palette-input input", { timeout: 5000 });
  await page.keyboard.type("紫貂七号");
  await page.waitForSelector(".kn-palette-item", { timeout: 8000 });
  const itemText = flat(await page.locator(".kn-palette-item").first().innerText());
  const searchRowCount = await page.locator(".kn-palette-item").count();
  await page.screenshot({ path: path.join(reports, "m2-palette-search.png") });
  check(
    "统一命令面板的搜索结果只有 1 条：被链接的笔记 / 内容",
    itemText.includes("被链接的笔记") && itemText.includes("紫貂七号") && searchRowCount === 1,
    `${itemText} ｜ rows=${searchRowCount}`,
  );
  await page.keyboard.press("Enter");
  await page
    .waitForFunction(() => window.getSelection()?.toString() === "紫貂七号", null, {
      timeout: 8000,
    })
    .catch(() => {});
  const selected = await page.evaluate(() => window.getSelection()?.toString() ?? "");
  const afterHit = await getState(page);
  check(
    "回车打开命中笔记并选中关键词",
    afterHit.active?.replace(/\\/g, "/").endsWith("目标/被链接的笔记.md") === true && selected === "紫貂七号",
    `active=${afterHit.active}，选中「${selected}」`,
  );

  /* 快速切换 */
  await openBySwitch(page, "带标签", "标签/带标签的笔记.md");
  check("快速切换（Ctrl+O）打开「带标签的笔记」", true);

  /* 命令面板 */
  await page.keyboard.press("Control+P");
  await page.waitForSelector(".kn-palette-input input", { timeout: 5000 });
  await page.keyboard.type("侧栏");
  await page.waitForSelector(".kn-palette-item", { timeout: 5000 });
  const commandText = flat(await page.locator(".kn-palette-item").first().innerText());
  const sidebarBefore = (await getState(page)).sidebarOpen;
  await page.keyboard.press("Enter");
  await page
    .waitForFunction((b) => window.__kn.getState().sidebarOpen !== b, sidebarBefore, {
      timeout: 3000,
    })
    .catch(() => {});
  const sidebarAfter = (await getState(page)).sidebarOpen;
  // 还原侧栏状态：Ctrl+B 在正文里已经让给「加粗」了（见 PLAN.md 第 28 节），
  // 这里直接把焦点挪出编辑区再按，否则按不动。
  await page.evaluate(() => {
    document.querySelector("#kn-editor .ProseMirror")?.blur();
    document.body.focus();
  });
  await page.keyboard.press("Control+B");
  await page
    .waitForFunction((b) => window.__kn.getState().sidebarOpen === b, sidebarBefore, {
      timeout: 3000,
    })
    .catch(() => {});
  check(
    "命令面板执行「显示或隐藏侧栏」",
    commandText.includes("侧栏") && sidebarAfter !== sidebarBefore,
    `${commandText}：${sidebarBefore} → ${sidebarAfter}`,
  );

  /* Ctrl+B 的归属：正文里是加粗，正文外才开关侧栏（PLAN.md 第 28 节） */
  await openBySwitch(page, "首页", "首页.md");
  const boldBefore = await page.evaluate(() => window.__kn.getMarkdown());
  const sidebarForBold = (await getState(page)).sidebarOpen;
  // 用真实鼠标双击选中一个词，比三击整段稳：段落里可能只有图片或空行。
  const wordBox = await page.evaluate(() => {
    const el = document.querySelector("#kn-editor .ProseMirror p");
    if (!el) return null;
    const range = document.createRange();
    range.setStart(el, 0);
    range.setEnd(el, Math.min(1, el.childNodes.length));
    const rect = range.getBoundingClientRect();
    return rect.width > 0 ? { x: rect.x + 2, y: rect.y + rect.height / 2 } : null;
  });
  if (wordBox) await page.mouse.dblclick(wordBox.x, wordBox.y);
  await sleep(300);
  let picked = await page.evaluate(() => window.getSelection()?.toString() ?? "");
  // 双击没选中（比如段落开头是图片）就退回程序化选区。
  if (!picked) {
    await page.evaluate(() => {
      const el = document.querySelector("#kn-editor .ProseMirror p");
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    });
    await sleep(200);
    picked = await page.evaluate(() => window.getSelection()?.toString() ?? "");
  }
  await page.keyboard.press("Control+B");
  await sleep(600);
  const boldAfter = await page.evaluate(() => window.__kn.getMarkdown());
  const sidebarAfterBold = (await getState(page)).sidebarOpen;
  check(
    "正文里 Ctrl+B 是加粗，不开关侧栏",
    picked.length > 0 && boldAfter !== boldBefore && sidebarAfterBold === sidebarForBold,
    `选中「${picked}」，正文 ${boldBefore === boldAfter ? "没变" : "已加粗"}，侧栏 ${
      sidebarForBold === sidebarAfterBold ? "没动" : "被切换了"
    }`,
  );
  // 撤销这次加粗，后面的用例不该看到它
  await page.keyboard.press("Control+z");
  await sleep(500);
  const restored = await page.evaluate(() => window.__kn.getMarkdown());
  check("加粗撤销后回到原样", restored === boldBefore, `${restored.slice(0, 40)}`);

  /* 大纲 */
  await openBySwitch(page, "首页", "首页.md");
  await page.waitForSelector(".kn-outline-rail .kn-outline-item", { timeout: 5000 });
  const outlineCount = await page.locator(".kn-outline-item").count();
  const scrollBefore = await page.evaluate(() => {
    let el = document.querySelector("#kn-editor .ProseMirror");
    let top = 0;
    while (el) {
      top = Math.max(top, el.scrollTop);
      el = el.parentElement;
    }
    return top;
  });
  await page.locator(".kn-outline-item").nth(3).click();
  await page
    .waitForFunction(
      () => {
        const heading = [...document.querySelectorAll("#kn-editor h2")].find(
          (h) => h.textContent === "附录",
        );
        if (!heading) return false;
        const top = heading.getBoundingClientRect().top;
        return top > 0 && top < 300;
      },
      null,
      { timeout: 5000 },
    )
    .catch(() => {});
  const headingTop = await page.evaluate(() => {
    const heading = [...document.querySelectorAll("#kn-editor h2")].find(
      (h) => h.textContent === "附录",
    );
    return heading ? Math.round(heading.getBoundingClientRect().top) : -1;
  });
  const headingState = await getState(page);
  check(
    "左侧大纲列出 4 个标题，点击「附录」后滚到该标题",
    outlineCount === 4 &&
      headingTop > 0 &&
      headingTop < 300 &&
      (await page.locator(".kn-outline-rail").count()) === 1 &&
      (await page.locator(".kn-right").count()) === 0,
    `条目 ${outlineCount}，标题距视口顶部 ${headingTop}px，activeHeading=${headingState.activeHeading}`,
  );

  /* 双链跳转 */
  const jumpMs = await page.evaluate(async (target) => {
    const el = document.querySelector(`#kn-editor span[data-type="wikilink"][data-target="${target}"]`);
    if (!el) return -1;
    const start = performance.now();
    el.click();
    while (performance.now() - start < 8000) {
      const md = await window.__kn.getMarkdown();
      if (md.includes("紫貂七号")) break;
      await new Promise((resolve) => setTimeout(resolve, 4));
    }
    return performance.now() - start;
  }, "目标/被链接的笔记");
  const afterJump = await getState(page);
  metrics.wikilinkJumpMs = round(jumpMs);
  check(
    "点击双链跳到目标笔记",
    jumpMs >= 0 && jumpMs < 1000 && afterJump.active?.replace(/\\/g, "/").endsWith("目标/被链接的笔记.md") === true,
    `点击到内容出现 ${round(jumpMs)} ms`,
  );

  /* 缺失的链接 */
  await openBySwitch(page, "首页", "首页.md");
  // 缺失标记要等一次「解析链接」的 IPC 返回才打上，这里等到它出现（或超时）再数。
  await page
    .locator("#kn-editor .kn-wikilink.is-missing")
    .first()
    .waitFor({ timeout: 8000 })
    .catch(() => {});
  const missingCount = await page.locator("#kn-editor .kn-wikilink.is-missing").count();
  check("解析不到的链接标成缺失", missingCount === 1, `is-missing ${missingCount} 个`);
  await page.locator("#kn-editor .kn-wikilink.is-missing").click();
  const created = path.join(vault, "还没写的笔记.md");
  await page
    .waitForFunction(
      () => {
        const state = window.__kn.getState();
        return Boolean(state.active?.replace(/\\/g, "/").endsWith("还没写的笔记.md")) && window.__kn.loadedPath() === state.active && !window.__kn.isSwitching();
      },
      null,
      { timeout: 10000 },
    )
    .catch(() => {});
  await page
    .waitForFunction((n) => window.__kn.getState().notes.length === n, TOTAL + 1, {
      timeout: 15000,
    })
    .catch(() => {});
  const sCreated = await getState(page);
  check(
    "点击缺失的链接会创建并打开这篇笔记",
    fs.existsSync(created) && sCreated.active?.replace(/\\/g, "/").endsWith("还没写的笔记.md") === true,
    `文件存在=${fs.existsSync(created)}，索引 ${sCreated.notes.length} 篇`,
  );

  /* 反向链接 */
  await openBySwitch(page, "首页", "首页.md");
  if (!(await getState(page)).rightOpen) {
    await page.evaluate(() => window.__kn.toggleRight());
  }
  await page.waitForSelector(".kn-right .kn-backlink", { timeout: 10000 });
  // 反向链接多的笔记默认只列前 20 条，点「显示全部」才是全量。
  const backlinkPartial = await page.locator(".kn-backlink").count();
  const expandMore = page.locator(".kn-panel-more", { hasText: "显示全部" });
  if ((await expandMore.count()) > 0) await expandMore.first().click();
  await page
    .waitForFunction(() => document.querySelectorAll(".kn-backlink").length === 101, null, {
      timeout: 10000,
    })
    .catch(() => {});
  const backlinkCount = await page.locator(".kn-backlink").count();
  await page.screenshot({ path: path.join(reports, "m2-right-panel.png") });
  check(
    "首页的反向链接先列前 20 条，展开后共 101 条",
    backlinkPartial === 20 && backlinkCount === 101,
    `先 ${backlinkPartial} 条，展开后 ${backlinkCount} 条`,
  );
  await page.locator(".kn-backlink", { hasText: "引用者" }).first().click();
  await page
    .waitForFunction(
      () =>
        Boolean(window.__kn.getState().active?.replace(/\\/g, "/").endsWith("来源/引用者.md")) &&
        Boolean(document.querySelector("#kn-editor .kn-wikilink.ProseMirror-selectednode")),
      null,
      { timeout: 10000 },
    )
    .catch(() => {});
  const selectedLink = await page.evaluate(() =>
    Boolean(document.querySelector("#kn-editor .kn-wikilink.ProseMirror-selectednode")),
  );
  check("点击反向链接打开来源笔记并选中那条链接", selectedLink);

  /* 标签 */
  await openBySwitch(page, "首页", "首页.md");
  const chip = page.locator(".kn-tag-chip", { hasText: "测试" }).first();
  const chipText = flat(await chip.innerText());
  const chipName = flat(await chip.locator(".kn-tag-name").innerText());
  await chip.click();
  await page.waitForSelector(".kn-palette-input input", { timeout: 5000 });
  await page
    .waitForFunction(() => document.querySelectorAll(".kn-palette-item").length === 2, null, {
      timeout: 8000,
    })
    .catch(() => {});
  const tagTitles = (await page.locator(".kn-palette-item .kn-palette-title").allInnerTexts())
    .map(flat)
    .sort();
  const tagQuery = await page.locator(".kn-palette-input input").inputValue();
  check(
    "右栏标签 chip：显示标签名（不带 # 前缀）与篇数；点击标签「测试」列出这 2 篇笔记",
    chipName === "测试" && chipText.includes("2") && tagTitles.join("|") === "带标签的笔记|首页" && tagQuery === "tag:测试",
    `${chipText}（名称=${chipName}）→ 查询「${tagQuery}」：${tagTitles.join("、")}`,
  );
  await page.keyboard.press("Escape");

  /* 命令面板 # 开头按标签过滤（ArcMD links.go:226-256）：先候选标签，点选补全后列出文档 */
  await page.evaluate(() => window.__kn.openPalette("all"));
  await page.waitForSelector(".kn-palette-input input", { timeout: 5000 });
  await page.locator(".kn-palette-input input").fill("#测");
  await page
    .waitForFunction(
      () => {
        const item = document.querySelector(".kn-palette-item");
        return (
          Boolean(item) &&
          item.querySelector(".kn-palette-kind")?.textContent === "标签" &&
          item.querySelector(".kn-palette-title")?.textContent === "#测试"
        );
      },
      null,
      { timeout: 8000 },
    )
    .catch(() => {});
  const hashFirst = await page.evaluate(() => {
    const item = document.querySelector(".kn-palette-item");
    if (!item) return null;
    return {
      kind: item.querySelector(".kn-palette-kind")?.textContent ?? "",
      title: item.querySelector(".kn-palette-title")?.textContent ?? "",
      hint: item.querySelector(".kn-palette-hint")?.textContent ?? "",
    };
  });
  await page.screenshot({ path: path.join(reports, "m2-hashtag-candidates.png") });
  await page.locator(".kn-palette-item").first().click();
  await page
    .waitForFunction(
      () =>
        document.querySelector(".kn-palette-input input")?.value === "#测试" &&
        document.querySelectorAll(".kn-palette-item").length === 3,
      null,
      { timeout: 8000 },
    )
    .catch(() => {});
  const hashRows = await page.evaluate(() =>
    [...document.querySelectorAll(".kn-palette-item")].map((item) => ({
      kind: item.querySelector(".kn-palette-kind")?.textContent ?? "",
      title: item.querySelector(".kn-palette-title")?.textContent ?? "",
    })),
  );
  const hashTitles = hashRows.slice(1).map((row) => row.title).sort();
  const hashKinds = [...new Set(hashRows.slice(1).map((row) => row.kind))];
  const hashInput = await page.locator(".kn-palette-input input").inputValue();
  await page.screenshot({ path: path.join(reports, "m2-hashtag-docs.png") });
  check(
    "命令面板 #测：先出标签候选「#测试 · 2 篇文档」，点选补全成 #测试 后最上面是「重命名或合并标签 #测试…」命令 + 2 篇文档",
    hashFirst !== null &&
      hashFirst.kind === "标签" &&
      hashFirst.title === "#测试" &&
      hashFirst.hint === "2 篇文档" &&
      hashInput === "#测试" &&
      hashRows.length === 3 &&
      hashRows[0].kind === "命令" &&
      hashRows[0].title === "重命名或合并标签 #测试…" &&
      hashTitles.join("|") === "带标签的笔记|首页" &&
      hashKinds.join("|") === "标签",
    `${JSON.stringify(hashFirst)} → 查询「${hashInput}」：${hashRows.map((row) => `${row.kind}:${row.title}`).join("、")}`,
  );
  await page.locator(".kn-palette-item", { hasText: "带标签的笔记" }).first().click();
  await page
    .waitForFunction(
      (p) => window.__kn.getState().active === p,
      path.join(vault, "带标签的笔记.md"),
      { timeout: 8000 },
    )
    .catch(() => {});
  const hashActive = await page.evaluate(() => window.__kn.getState().active);
  check(
    "标签文档行回车/点击打开对应笔记",
    Boolean(hashActive) && hashActive.replace(/\\/g, "/").endsWith("带标签的笔记.md"),
    String(hashActive),
  );

  /* 重命名或合并标签（ArcMD tags.go:28-187）：
     · 命令面板 #标签 的首行命令「重命名或合并标签 #…」→ TagRenameDialog；
     · 非法名提示并禁用；合法名全库改名（frontmatter + 正文，子标签一起），toast 说改了几篇；
     · 新名字已有标签时提示合并；toast「已合并到」；
     · 只改正文里的 #标签（索引候选集来自 tag: 搜索）；
     · 标签 chip 右键两项菜单（查看使用此标签的文档 / 重命名或合并标签…）。 */
  await page.evaluate(() => window.__kn.openPalette("all"));
  await page.waitForSelector(".kn-palette-input input", { timeout: 5000 });
  await page.locator(".kn-palette-input input").fill("#测试");
  await page
    .waitForFunction(
      () => {
        const item = document.querySelector(".kn-palette-item");
        return (
          Boolean(item) &&
          item.querySelector(".kn-palette-kind")?.textContent === "命令" &&
          item.querySelector(".kn-palette-title")?.textContent === "重命名或合并标签 #测试…"
        );
      },
      null,
      { timeout: 8000 },
    )
    .catch(() => {});
  await page.locator(".kn-palette-item").first().click();
  await page.waitForSelector(".kn-tagrename", { timeout: 5000 }).catch(() => {});
  const tagDialog = await page.evaluate(() => {
    const el = document.querySelector(".kn-tagrename");
    return {
      title: el?.querySelector(".kn-tagrename-title")?.textContent ?? "",
      hint: el?.querySelector(".kn-tagrename-hint")?.textContent?.replace(/\s+/g, " ").trim() ?? "",
      label: el?.querySelector("input")?.getAttribute("aria-label") ?? "",
      placeholder: el?.querySelector("input")?.getAttribute("placeholder") ?? "",
      focused: document.activeElement === el?.querySelector("input"),
      buttons: [...(el?.querySelectorAll(".kn-dialog-actions button") ?? [])].map((b) => b.textContent ?? "").join("|"),
      disabled: el?.querySelector(".kn-dialog-actions .is-primary")?.disabled ?? null,
      paletteOpen: Boolean(document.querySelector(".kn-palette")),
    };
  });
  check(
    "命令面板 #测试 首行命令「重命名或合并标签 #测试…」→ 对话框：标题「重命名标签 #测试」、2 篇文档提示、聚焦的「新的标签名」、初始禁用、面板已关",
    tagDialog.title === "重命名标签 #测试" &&
      tagDialog.hint === "2 篇文档使用这个标签；其下的标签（#测试/…）一起改名。代码中的不变。" &&
      tagDialog.label === "新的标签名" &&
      tagDialog.placeholder === "新的标签名" &&
      tagDialog.focused === true &&
      tagDialog.buttons === "取消|重命名" &&
      tagDialog.disabled === true &&
      tagDialog.paletteOpen === false,
    JSON.stringify(tagDialog),
  );
  await page.locator(".kn-tagrename input").fill("a b");
  await page.waitForTimeout(150);
  const tagInvalid = await page.evaluate(() => {
    const el = document.querySelector(".kn-tagrename");
    return {
      warn: el?.querySelector(".kn-tagrename-warn")?.textContent ?? "",
      disabled: el?.querySelector(".kn-dialog-actions .is-primary")?.disabled ?? null,
    };
  });
  check(
    "标签名非法（a b）时给提示并禁用「重命名」",
    tagInvalid.warn === "标签只能包含文字、数字和 _ - /，且至少有一个文字。" && tagInvalid.disabled === true,
    JSON.stringify(tagInvalid),
  );
  await page.locator(".kn-tagrename input").fill("工作");
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(reports, "m2-tagrename.png") });
  await page.locator(".kn-tagrename .kn-dialog-actions .is-primary").click();
  await page.waitForSelector(".kn-tagrename", { state: "detached", timeout: 5000 }).catch(() => {});
  await page
    .waitForFunction(
      () => (document.querySelector(".kn-toast")?.textContent ?? "").includes("已重命名 #工作，共 2 篇文档"),
      null,
      { timeout: 8000 },
    )
    .catch(() => {});
  const tagToast = await page.evaluate(() => document.querySelector(".kn-toast")?.textContent ?? "");
  await page
    .waitForFunction(
      () =>
        Boolean(window.__kn.getState().tags?.some((tag) => tag.tag === "工作" && tag.count === 2)) &&
        !window.__kn.getState().tags?.some((tag) => tag.tag === "测试"),
      null,
      { timeout: 10000 },
    )
    .catch(() => {});
  const renameState = await page.evaluate(() => ({
    dialogOpen: Boolean(document.querySelector(".kn-tagrename")),
    tags: (window.__kn.getState().tags ?? []).map((t) => `${t.tag}:${t.count}`),
  }));
  const homeText = fs.readFileSync(path.join(vault, "首页.md"), "utf8");
  const taggedText = fs.readFileSync(path.join(vault, "标签", "带标签的笔记.md"), "utf8");
  check(
    "把 #测试 改名为 #工作：两篇文档的 frontmatter 一起改（首页 [工作, 记忆]、带标签的笔记列表 - 工作），正文不动，toast「已重命名 #工作，共 2 篇文档」",
    renameState.dialogOpen === false &&
      renameState.tags.includes("工作:2") &&
      !renameState.tags.some((t) => t.startsWith("测试:")) &&
      homeText.startsWith("---\ntitle: 首页\ntags: [工作, 记忆]\n---\n") &&
      taggedText.includes("tags:\n  - 工作\n  - 归档\n---\n") &&
      homeText.includes("正文里的标签： #复习 和 #记忆曲线。") &&
      tagToast.includes("已重命名 #工作，共 2 篇文档"),
    `${JSON.stringify(renameState)} / toast=${JSON.stringify(tagToast)} / home=${JSON.stringify(homeText.slice(0, 70))} / tagged=${JSON.stringify(taggedText.slice(0, 50))}`,
  );

  await page.evaluate(() => window.__kn.openPalette("all"));
  await page.waitForSelector(".kn-palette-input input", { timeout: 5000 });
  await page.locator(".kn-palette-input input").fill("#工作");
  await page
    .waitForFunction(
      () => {
        const item = document.querySelector(".kn-palette-item");
        return (
          Boolean(item) &&
          item.querySelector(".kn-palette-kind")?.textContent === "命令" &&
          item.querySelector(".kn-palette-title")?.textContent === "重命名或合并标签 #工作…"
        );
      },
      null,
      { timeout: 8000 },
    )
    .catch(() => {});
  await page.locator(".kn-palette-item").first().click();
  await page.waitForSelector(".kn-tagrename", { timeout: 5000 }).catch(() => {});
  await page.locator(".kn-tagrename input").fill("归档");
  await page.waitForTimeout(150);
  const mergeWarn = await page.locator(".kn-tagrename-warn").innerText().catch(() => "");
  const mergeEnabled = await page.locator(".kn-tagrename .kn-dialog-actions .is-primary").isEnabled().catch(() => false);
  check(
    "新的名字已是别的标签（#归档 1 篇）时提示「已有标签 #归档（1 篇），将合并为一个。」且可以点「重命名」",
    mergeWarn === "已有标签 #归档（1 篇），将合并为一个。" && mergeEnabled === true,
    JSON.stringify(mergeWarn),
  );
  await page.locator(".kn-tagrename .kn-dialog-actions .is-primary").click();
  await page.waitForSelector(".kn-tagrename", { state: "detached", timeout: 5000 }).catch(() => {});
  await page
    .waitForFunction(
      () => (document.querySelector(".kn-toast")?.textContent ?? "").includes("已合并到 #归档，共 2 篇文档"),
      null,
      { timeout: 8000 },
    )
    .catch(() => {});
  const mergeToast = await page.evaluate(() => document.querySelector(".kn-toast")?.textContent ?? "");
  const mergeUndoLabel = await page.locator(".kn-toast-action").innerText().catch(() => "");
  await page
    .waitForFunction(
      () =>
        Boolean(window.__kn.getState().tags?.some((tag) => tag.tag === "归档" && tag.count === 2)) &&
        !window.__kn.getState().tags?.some((tag) => tag.tag === "工作"),
      null,
      { timeout: 10000 },
    )
    .catch(() => {});
  const mergedTags = await page.evaluate(() => (window.__kn.getState().tags ?? []).map((t) => `${t.tag}:${t.count}`));
  const mergedHome = fs.readFileSync(path.join(vault, "首页.md"), "utf8");
  const mergedTagged = fs.readFileSync(path.join(vault, "标签", "带标签的笔记.md"), "utf8");
  check(
    "把 #工作 合并到已有的 #归档：首页变 [归档, 记忆]、列表里两行都成 - 归档，toast「已合并到 #归档，共 2 篇文档」",
    mergedTags.includes("归档:2") &&
      !mergedTags.some((t) => t.startsWith("工作:")) &&
      mergedHome.startsWith("---\ntitle: 首页\ntags: [归档, 记忆]\n---\n") &&
      mergedTagged.includes("tags:\n  - 归档\n  - 归档\n---\n") &&
      mergeToast.includes("已合并到 #归档，共 2 篇文档") &&
      mergeUndoLabel === "撤销",
    `tags=${mergedTags.filter((t) => !t.startsWith("组-") && !t.startsWith("批量")).join(",")} / toast=${JSON.stringify(mergeToast)}`,
  );

  const bodyRenamed = await page.evaluate(() => window.__kn.renameTagEverywhere("复习", "温习"));
  await page.waitForTimeout(400);
  const bodyToast = await page.evaluate(() => document.querySelector(".kn-toast")?.textContent ?? "");
  const bodyHome = fs.readFileSync(path.join(vault, "首页.md"), "utf8");
  const bodyTagged = fs.readFileSync(path.join(vault, "标签", "带标签的笔记.md"), "utf8");
  check(
    "正文里的 #复习 也改名（不只在 frontmatter）：两篇文档都变 #温习，toast「已重命名 #温习，共 2 篇文档」",
    bodyRenamed === 2 &&
      bodyHome.includes("正文里的标签： #温习 和 #记忆曲线。") &&
      bodyTagged.includes("正文里的标签 #温习。") &&
      bodyToast.includes("已重命名 #温习，共 2 篇文档"),
    `changed=${bodyRenamed} / toast=${JSON.stringify(bodyToast)}`,
  );

  const bodyUndoLabel = await page.locator(".kn-toast-action").innerText().catch(() => "");
  await page.locator(".kn-toast-action").click().catch(() => {});
  await page
    .waitForFunction(
      () => (document.querySelector(".kn-toast")?.textContent ?? "").includes("已撤销：2 篇文档恢复原样。"),
      null,
      { timeout: 8000 },
    )
    .catch(() => {});
  const bodyUndoToast = await page.evaluate(() => document.querySelector(".kn-toast")?.textContent ?? "");
  const bodyUndoHome = fs.readFileSync(path.join(vault, "首页.md"), "utf8");
  const bodyUndoTagged = fs.readFileSync(path.join(vault, "标签", "带标签的笔记.md"), "utf8");
  check(
    "toast 上的「撤销」把 #温习 改回 #复习：两篇文档恢复原文，toast「已撤销：2 篇文档恢复原样。」（ArcMD tags.go:166 offerUndo → replace.go:231 undoReplace）",
    bodyUndoLabel === "撤销" &&
      bodyUndoToast.includes("已撤销：2 篇文档恢复原样。") &&
      bodyUndoHome.includes("正文里的标签： #复习 和 #记忆曲线。") &&
      !bodyUndoHome.includes("#温习") &&
      bodyUndoTagged.includes("正文里的标签 #复习。") &&
      !bodyUndoTagged.includes("#温习"),
    `label=${JSON.stringify(bodyUndoLabel)} / toast=${JSON.stringify(bodyUndoToast)}`,
  );

  const missingRenamed = await page.evaluate(() => window.__kn.renameTagEverywhere("不存在", "x"));
  await page.waitForTimeout(150);
  const missingToast = await page.evaluate(() => document.querySelector(".kn-toast")?.textContent ?? "");
  const badRenamed = await page.evaluate(() => window.__kn.renameTagEverywhere("温习", "a b"));
  check(
    "没有文档使用这个标签时 toast「没有文档使用 #不存在。」且返回 0；非法新名字也返回 0",
    missingRenamed === 0 && missingToast.includes("没有文档使用 #不存在。") && badRenamed === 0,
    `missing=${missingRenamed} / toast=${JSON.stringify(missingToast)} / bad=${badRenamed}`,
  );

  const archiveChip = page.locator(".kn-tag-chip", { hasText: "归档" }).first();
  await archiveChip.click({ button: "right" });
  await page.waitForSelector(".kn-tag-menu", { timeout: 3000 }).catch(() => {});
  const tagMenuItems = (await page.locator(".kn-tag-menu .kn-menu-item").allInnerTexts()).map(flat);
  check(
    "标签 chip 右键弹出小菜单：查看使用此标签的文档 / 重命名或合并标签…",
    tagMenuItems.join("|") === "查看使用此标签的文档|重命名或合并标签…",
    tagMenuItems.join("、"),
  );
  await page.locator(".kn-tag-menu .kn-menu-item", { hasText: "重命名或合并标签…" }).click();
  await page.waitForSelector(".kn-tagrename", { timeout: 3000 }).catch(() => {});
  const chipDialogTitle = await page.locator(".kn-tagrename-title").innerText().catch(() => "");
  await page.keyboard.press("Escape");
  await page.waitForSelector(".kn-tagrename", { state: "detached", timeout: 3000 }).catch(() => {});
  const chipDialogClosed = (await page.locator(".kn-tagrename").count()) === 0;
  check(
    "chip 右键「重命名或合并标签…」开同一个对话框（标题「重命名标签 #归档」），Esc 关掉",
    chipDialogTitle === "重命名标签 #归档" && chipDialogClosed,
    chipDialogTitle,
  );

  /* [[ 补全 */
  await openBySwitch(page, "还没写的笔记", "还没写的笔记.md");
  await page.click("#kn-editor .ProseMirror");
  await page.keyboard.type("[[被链接");
  await page.waitForSelector(".kn-suggest", { timeout: 5000 });
  const suggestTitles = (await page.locator(".kn-suggest-item .kn-suggest-title").allInnerTexts()).map(
    flat,
  );
  await page.screenshot({ path: path.join(reports, "m2-suggest.png") });
  await page.keyboard.press("Enter");
  await page.waitForSelector("#kn-editor .kn-wikilink", { timeout: 5000 }).catch(() => {});
  await page.evaluate(() => window.__kn.flush());
  const saved = fs.existsSync(created) ? fs.readFileSync(created, "utf8") : "";
  check(
    "输入 [[ 弹出补全，回车插入双链并落盘",
    suggestTitles.includes("被链接的笔记") && saved.includes("[[目标/被链接的笔记]]"),
    `候选：${suggestTitles.join("、")}；文件：${JSON.stringify(saved)}`,
  );

  /* 防抖窗口里的输入：敲完字立刻切换文档，最后一笔不能丢 */
  await page.click("#kn-editor .ProseMirror");
  await page.keyboard.type("防抖窗口里的最后一笔");
  // 编辑器的「内容变了」通知有 200 ms 防抖，这里故意在通知到达前就切走。
  await page.evaluate((p) => window.__kn.openFile(p), path.join(vault, "首页.md"));
  await page
    .waitForFunction(
      () => window.__kn.loadedPath()?.endsWith("首页.md") === true && !window.__kn.isSwitching(),
      null,
      { timeout: 8000 },
    )
    .catch(() => {});
  const afterSwitch = fs.existsSync(created) ? fs.readFileSync(created, "utf8") : "";
  check(
    "敲完字立刻切换标签，最后一笔不丢",
    afterSwitch.includes("防抖窗口里的最后一笔") && afterSwitch.includes("[[目标/被链接的笔记]]"),
    JSON.stringify(afterSwitch),
  );
  await page.evaluate((p) => window.__kn.openFile(p), created);
  await page
    .waitForFunction(
      (p) => window.__kn.loadedPath() === p && !window.__kn.isSwitching(),
      created,
      { timeout: 8000 },
    )
    .catch(() => {});

  /* 外部改动 */
  const extra = path.join(vault, "批量", "外部新增.md");
  fs.writeFileSync(extra, "# 外部新增\n\n外部新增独有的词：白泽三号。\n", "utf8");
  await page
    .waitForFunction((n) => window.__kn.getState().notes.length === n, TOTAL + 2, {
      timeout: 15000,
    })
    .catch(() => {});
  const externalSearch = await searchTimed(page, "白泽三号", 1);
  check(
    "外部新增文件后索引与搜索都能看到",
    (await getState(page)).notes.length === TOTAL + 2 && externalSearch.response?.total === 1,
    `索引 ${(await getState(page)).notes.length} 篇，搜索命中 ${externalSearch.response?.total}`,
  );
  // 两栏默认收起，文件树要先用标题栏按钮固定展开。
  await page.evaluate(() => {
    if (!window.__kn.getState().sidebarOpen) window.__kn.toggleSidebar();
  });
  await page.waitForSelector(".kn-tree", { timeout: 5000 });
  await page.locator(".kn-tree-row.is-dir", { hasText: "批量" }).first().click();
  await page
    .waitForFunction(
      () =>
        [...document.querySelectorAll(".kn-tree-row")].some((row) =>
          row.textContent?.includes("外部新增"),
        ),
      null,
      { timeout: 8000 },
    )
    .catch(() => {});
  const inTree = await page.evaluate(() =>
    [...document.querySelectorAll(".kn-tree-row")].some((row) =>
      row.textContent?.includes("外部新增"),
    ),
  );
  check("外部新增的文件出现在文件树", inTree);

  fs.writeFileSync(created, "# 外部改写\n\n这一行是外部写入的：玄龟一号。\n", "utf8");
  await page
    .waitForFunction(() => (window.__kn.getMarkdown() ?? "").includes("玄龟一号"), null, {
      timeout: 15000,
    })
    .catch(() => {});
  const reloaded = await getMarkdown(page);
  check(
    "外部修改当前打开的笔记后编辑器自动刷新",
    reloaded.includes("玄龟一号") && reloaded.includes("外部改写"),
    JSON.stringify(reloaded),
  );

  fs.unlinkSync(extra);
  await page
    .waitForFunction((n) => window.__kn.getState().notes.length === n, TOTAL + 1, {
      timeout: 15000,
    })
    .catch(() => {});
  const gone = await searchTimed(page, "白泽三号", 1);
  check(
    "外部删除文件后索引与搜索都不再包含它",
    (await getState(page)).notes.length === TOTAL + 1 && gone.response?.total === 0,
    `索引 ${(await getState(page)).notes.length} 篇，搜索命中 ${gone.response?.total}`,
  );

  check("全程控制台没有错误", errors.length === 0, errors.slice(0, 5).join(" | "));

  const events = await page.evaluate(() => window.__kn.debugLog?.() ?? []).catch(() => []);
  await fsp
    .writeFile(
      path.join(reports, "m2-events.log"),
      events.map((e) => `${new Date(e.t).toISOString()} ${e.what} ${e.detail}`).join("\n"),
      "utf8",
    )
    .catch(() => {});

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
    path.join(reports, "m2-report.json"),
    JSON.stringify(report, null, 2),
    "utf8",
  );
  console.log(`\n${report.passed}/${results.length} 通过，报告：samples/reports/m2-report.json`);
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
