#!/usr/bin/env node
// 触发式输入的验收：`:` 表情、`@` 日期（PLAN §38）。
//
// 用法：先 `pnpm dev`（1420 端口），再 `node scripts/trigger-accept.mjs`。
// 环境变量：KEEP_VAULT=1 保留测试库；KN_CDP_PORT 换调试端口（默认 9225）。
//
// 验收内容：`:sm` 弹表情 → 回车插入表情本身（不是短码）并落盘；`@明` 弹日期 →
// 回车插入 ISO 日期并落盘；`12:30` 这类正常打字不弹；两张截图；控制台无错误。
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const vault = path.join(root, "samples", "trigger-vault");
const reports = path.join(root, "samples", "reports");
const NOTE = "输入.md";
const notePath = path.join(vault, NOTE);
if (!process.env.KN_CONFIG_DIR) {
  process.env.KN_CONFIG_DIR = path.join(os.tmpdir(), "kn-accept", "trigger");
}
const EXE = path.join(root, "src-tauri", "target", "debug", "kn.exe");
const PORT = Number(process.env.KN_CDP_PORT ?? 9225);
const keepVault = process.env.KEEP_VAULT === "1";

const results = [];
const metrics = {};

function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail: String(detail) });
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const SOURCE = `# 输入触发验收

第一段，光标会停在这一段的末尾。

正文最后一段。
`;

const iso = (d) => {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
};
const today = new Date();
const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);

async function buildVault() {
  await fsp.rm(vault, { recursive: true, force: true });
  await fsp.mkdir(vault, { recursive: true });
  await fsp.writeFile(notePath, SOURCE, "utf8");
}

const portUrl = () => `http://127.0.0.1:${PORT}/json/version`;

async function waitForCdp() {
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(portUrl())).ok) return;
    } catch {
      /* 端口还没起来 */
    }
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
      WEBVIEW2_USER_DATA_FOLDER: path.join(os.tmpdir(), "kn-trigger-webview"),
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

/** 读浮层：store 里的状态 + DOM 里的行，两边都看。 */
const readSuggest = (page) =>
  page.evaluate(() => {
    const state = window.__kn.getState().suggest;
    const box = document.querySelector(".kn-suggest");
    const rows = [...document.querySelectorAll(".kn-suggest-item")].map((el) => ({
      title: el.querySelector(".kn-suggest-title")?.textContent ?? "",
      hint: el.querySelector(".kn-suggest-rel")?.textContent ?? "",
      active: el.classList.contains("is-active"),
      hasIcon: Boolean(el.querySelector("svg")),
    }));
    return {
      open: Boolean(box),
      kind: state?.kind ?? null,
      query: state?.query ?? null,
      active: state?.active ?? null,
      items: state?.items?.length ?? 0,
      rows,
      first: rows[0] ?? null,
      emptyHint: state?.emptyHint ?? null,
      empty: box?.querySelector(".kn-suggest-empty")?.textContent ?? null,
    };
  });

const editorText = (page) =>
  page.evaluate(() => document.querySelector(".kn-editor .ProseMirror")?.textContent ?? "");

const noSuggest = async (page) => {
  await sleep(400);
  return (await page.evaluate(() => document.querySelectorAll(".kn-suggest").length)) === 0;
};

async function main() {
  await buildVault();
  const before = await fsp.readFile(notePath, "utf8");
  const { app, browser, page, errors } = await launch();
  try {
    await openVault(page);
    await page.evaluate((p) => window.__kn.openFile(p), notePath);
    await page.waitForSelector(".kn-editor .ProseMirror p", { timeout: 15000 });
    await sleep(400);

    // 光标放到第二段末尾。
    await page.click(".kn-editor .ProseMirror p:nth-of-type(1)");
    await page.keyboard.press("End");
    await sleep(150);

    // ── 1) `:sm` 弹表情 ─────────────────────────────
    await page.keyboard.type(":", { delay: 40 });
    await page.waitForSelector(".kn-suggest", { timeout: 5000 });
    await sleep(200);
    const bare = await readSuggest(page);
    metrics.bareEmoji = bare;
    check(
      "敲 `:` 弹出表情列表（kind=emoji）",
      bare.open && bare.kind === "emoji" && bare.items === 8,
      `kind=${bare.kind} items=${bare.items} first=${JSON.stringify(bare.first)}`,
    );
    check(
      "列表第一项是常用表情（😄 / :smile:）",
      bare.first?.title === "😄" && bare.first?.hint.includes(":smile:"),
      JSON.stringify(bare.first),
    );
    check("表情行也带图标", bare.first?.hasIcon === true, String(bare.first?.hasIcon));

    await page.keyboard.type("sm", { delay: 40 });
    await sleep(250);
    const sm = await readSuggest(page);
    metrics.emojiSearch = sm;
    check(
      "`:sm` 过滤到 😄 且高亮第一项",
      sm.kind === "emoji" && sm.query === "sm" && sm.rows[0]?.title === "😄" && sm.rows[0]?.active,
      JSON.stringify({ query: sm.query, first: sm.rows[0], rows: sm.rows.length }),
    );
    await page.screenshot({ path: path.join(reports, "trigger-emoji.png") }).catch(() => {});

    await page.keyboard.press("Enter");
    await sleep(250);
    const afterEmoji = await readSuggest(page);
    check(
      "回车后浮层关掉、文档里是表情不是短码",
      !afterEmoji.open && (await editorText(page)).includes("😄"),
      `open=${afterEmoji.open}`,
    );

    // ── 2) `@明` 弹日期 ─────────────────────────────
    await page.keyboard.type(" @", { delay: 40 });
    await page.waitForSelector(".kn-suggest", { timeout: 5000 });
    await sleep(200);
    const bareDate = await readSuggest(page);
    metrics.bareDate = bareDate;
    check(
      "敲 `@` 弹出日期别名（第一项今天）",
      bareDate.kind === "date" && bareDate.rows[0]?.title === "今天" && bareDate.rows[0]?.hint.includes(iso(today)),
      JSON.stringify({ kind: bareDate.kind, first: bareDate.rows[0] }),
    );

    await page.keyboard.type("明", { delay: 40 });
    await sleep(250);
    const dateSearch = await readSuggest(page);
    metrics.dateSearch = dateSearch;
    check(
      "`@明` 过滤到明天，插入文本是 ISO 日期",
      dateSearch.kind === "date" && dateSearch.rows[0]?.title === "明天" && dateSearch.rows[0]?.hint.includes(iso(tomorrow)),
      JSON.stringify({ query: dateSearch.query, first: dateSearch.rows[0] }),
    );
    await page.screenshot({ path: path.join(reports, "trigger-date.png") }).catch(() => {});

    await page.keyboard.press("Enter");
    await sleep(250);
    const text = await editorText(page);
    check(
      "回车后文档里是明天的日期文字，触发符和查询都没了",
      text.includes(iso(tomorrow)) && !text.includes("@明"),
      JSON.stringify(text.slice(-40)),
    );

    // ── 3) 正常打字不该弹 ───────────────────────────
    await page.keyboard.press("Enter");
    await page.keyboard.type("12:30", { delay: 40 });
    check("`12:30` 不弹浮层", await noSuggest(page));
    await page.keyboard.type(" 见 https://example.com 和 a@b.com", { delay: 30 });
    check("URL 和邮箱不弹浮层", await noSuggest(page));

    // ── 4) 落盘：表情和日期都进了 markdown ──────────
    await page.evaluate(async () => {
      await window.__kn.flush();
      await new Promise((r) => setTimeout(r, 400));
    });
    const after = await fsp.readFile(notePath, "utf8");
    metrics.bytes = { before: before.length, after: after.length };
    check(
      "保存后 markdown 里有表情和日期（源码是普通文字）",
      after.includes("😄") && after.includes(iso(tomorrow)) && !after.includes(":sm") && after.includes("12:30"),
      JSON.stringify(after.slice(-120)),
    );

    check("控制台没有错误", errors.length === 0, `${errors.length} 条`);
  } finally {
    await browser.close().catch(() => {});
    app.kill();
    await sleep(600);
  }

  await fsp.mkdir(reports, { recursive: true });
  await fsp.writeFile(
    path.join(reports, "trigger-accept.json"),
    JSON.stringify({ results, metrics }, null, 2),
    "utf8",
  );
  if (!keepVault) await fsp.rm(vault, { recursive: true, force: true });

  const failed = results.filter((r) => !r.ok);
  console.log(`\n通过 ${results.length - failed.length}/${results.length}`);
  if (failed.length > 0) {
    console.log("失败项：");
    for (const item of failed) console.log(`  ❌ ${item.name} — ${item.detail}`);
    process.exitCode = 1;
  }
}

await main();
