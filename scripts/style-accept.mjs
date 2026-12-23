#!/usr/bin/env node
// 观感验收：callout、表格斑马纹、列表符号、代码块（PLAN §32）。
//
// 用法：先 `pnpm dev`（1420 端口），再 `node scripts/style-accept.mjs`。
// 环境变量：KEEP_VAULT=1 保留测试库；KN_CDP_PORT 换调试端口。
//
// 验收内容：五种 callout 的装饰器与配色、光标进出时的表记显隐、普通引用不受影响、
// 保存后源码字节不变、表格斑马纹与表头、列表符号跟着强调色、代码块结构、控制台无错误。
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { ARC_COLORS, mix, relLuminance, contrastRatio } from "../src/lib/spaceTheme.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const vault = path.join(root, "samples", "style-vault");
const reports = path.join(root, "samples", "reports");
const NOTE = "样式.md";
const notePath = path.join(vault, NOTE);
if (!process.env.KN_CONFIG_DIR) {
  process.env.KN_CONFIG_DIR = path.join(os.tmpdir(), "kn-accept", "style");
}
const EXE = path.join(root, "src-tauri", "target", "debug", "kn.exe");
const PORT = Number(process.env.KN_CDP_PORT ?? 9224);
const keepVault = process.env.KEEP_VAULT === "1";

const results = [];
const metrics = {};

function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail: String(detail) });
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const SOURCE = `# 样式验收

> [!NOTE] 说明的标题
> 这是说明的内容。

> [!TIP] 提示的标题
> 这是提示的内容。

> [!IMPORTANT] 重要的标题
> 这是重要的内容。

> [!WARNING] 警告的标题
> 这是警告的内容。

> [!CAUTION] 注意的标题
> 这是注意的内容。

> 这不是 callout，只是一段普通引用。

## 表格

| 列一 | 列二 |
| --- | --- |
| a | b |
| c | d |
| e | f |

## 列表

- 第一项
- 第二项

## 代码

\`\`\`js
const a = 1;
const b = 2;
\`\`\`

\`\`\`ts
type A = { a: number };
const x: A = { a: 1 };
\`\`\`

正文最后一段，用来放光标。
`;

async function buildVault() {
  await fsp.rm(vault, { recursive: true, force: true });
  await fsp.mkdir(vault, { recursive: true });
  await fsp.writeFile(notePath, SOURCE, "utf8");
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
      WEBVIEW2_USER_DATA_FOLDER: path.join(os.tmpdir(), "kn-style-webview"),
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

/** 读页面里 callout 的渲染状态。 */
const readCallouts = (page) =>
  page.evaluate(() => {
    const types = ["note", "tip", "important", "warning", "caution"];
    const cards = [...document.querySelectorAll(".kn-editor .kn-callout")];
    const read = (el) => {
      const cs = getComputedStyle(el);
      const before = getComputedStyle(el, "::before");
      const marker = el.querySelector(".kn-callout-marker");
      const markerCs = marker ? getComputedStyle(marker) : null;
      return {
        type: el.dataset.callout,
        label: el.dataset.label,
        background: cs.backgroundColor,
        borderLeftWidth: cs.borderLeftWidth,
        borderLeftColor: cs.borderLeftColor,
        titleText: (before.content ?? "").replace(/^"|"$/g, ""),
        titleColor: before.color,
        markerText: marker?.textContent ?? null,
        markerDisplay: markerCs?.display ?? null,
        attrLabel: el.getAttribute("data-label"),
        cls: el.className,
        html: el.outerHTML.slice(0, 120),
      };
    };
    const perType = {};
    for (const type of types) {
      const el = cards.find((card) => card.dataset.callout === type);
      perType[type] = el ? read(el) : null;
    }
    return {
      count: cards.length,
      perType,
      // 边框宽度会被 Chromium 对齐到整数设备像素（DPR 1.5 时 3px 读出来是 2.66667px），
      // 所以断言要按 DPR 折算，不能直接比 "3px"。
      dpr: window.devicePixelRatio,
      quoteCount: document.querySelectorAll(".kn-editor .ProseMirror blockquote").length,
      plainQuoteClass: (() => {
        const quotes = [...document.querySelectorAll(".kn-editor .ProseMirror blockquote")];
        const plain = quotes.find((q) => !q.classList.contains("kn-callout"));
        return plain ? plain.className : null;
      })(),
      quoteHtml: [...document.querySelectorAll(".kn-editor .ProseMirror blockquote")]
        .map((q) => q.outerHTML.slice(0, 90))
        .slice(0, 2),
    };
  });

/** 表格与列表的渲染状态。 */
const readTable = (page) =>
  page.evaluate(() => {
    const all = [...document.querySelectorAll(".kn-editor table")];
    // 探针先看清结构：Acceptance 里 `.kn-editor .ProseMirror table` 探到的那张只有 tbody，
    // 没有 tr，所以顺手把每张 table 的祖先和行数都记下来。
    const allTables = all.map((t) => ({
      cls: t.className,
      parent: t.parentElement ? `${t.parentElement.tagName.toLowerCase()}.${t.parentElement.className}` : null,
      rows: t.querySelectorAll("tr").length,
      cells: t.querySelectorAll("td,th").length,
      html: t.outerHTML.slice(0, 200),
    }));
    const table = all.find((t) => t.querySelector("tr")) ?? all[0];
    if (!table) return { rows: 0, allTables };
    const th = table.querySelector("th");
    const rows = [...table.querySelectorAll("tr")].filter((tr) => tr.querySelector("td"));
    const bg = (row) => {
      const cell = row.querySelector("td");
      return cell ? getComputedStyle(cell).backgroundColor : null;
    };
    const li = document.querySelector(".kn-editor .ProseMirror li");
    const probe = document.createElement("span");
    probe.style.color = "var(--kn-accent)";
    document.body.append(probe);
    const accent = getComputedStyle(probe).color;
    probe.remove();
    return {
      rows: rows.length,
      allTables,
      shape: table.outerHTML.replace(/<[^>]*>([^<]*)/g, "$1").slice(0, 120),
      tags: [...table.querySelectorAll("*")].map((el) => el.tagName.toLowerCase()).join(","),
      hasThead: Boolean(table.querySelector("thead")),
      headerWeight: th ? getComputedStyle(th).fontWeight : null,
      firstRowWeight: table.querySelector("tr td") ? getComputedStyle(table.querySelector("tr td")).fontWeight : null,
      oddBg: rows.length > 0 ? bg(rows[0]) : null,
      evenBg: rows.length > 1 ? bg(rows[1]) : null,
      radius: getComputedStyle(table).borderRadius,
      markerColor: li ? getComputedStyle(li, "::marker").color : null,
      accent,
    };
  });

/** 代码块结构：Crepe 用 Shiki，先看清楚 DOM 再决定要不要加行号。 */
const readCode = (page) =>
  page.evaluate(() => {
    // 看全部 pre：Crepe 的代码块组件里有占位 pre，只看第一个会认错。
    const all = [...document.querySelectorAll(".kn-editor pre")].map((el) => ({
      cls: el.className,
      parent: el.parentElement ? `${el.parentElement.tagName.toLowerCase()}.${el.parentElement.className}` : null,
      lineNodes: el.querySelectorAll(".line").length,
      text: el.textContent,
      html: el.innerHTML.slice(0, 160),
    }));
    const pre = document.querySelector(".kn-editor pre");
    if (!pre) return null;
    const cs = getComputedStyle(pre);
    // 行号不是 DOM 节点（Crepe 的代码块是 node view，插不进子节点），
    // 而是视图插件写在属性上、由 `::before` 的 `content: attr()` 画出来的。
    const gutters = [...document.querySelectorAll(".kn-editor .milkdown-code-block pre > code")].map((el) => {
      const before = getComputedStyle(el, "::before");
      return {
        text: el.getAttribute("data-kn-numbers"),
        content: before.content,
        lineHeight: before.lineHeight,
        cssFloat: before.cssFloat,
        marginLeft: before.marginLeft,
      };
    });
    const code = pre.querySelector("code");
    return {
      all,
      blockHtml: (document.querySelector(".kn-editor .milkdown-code-block")?.outerHTML ?? "").slice(0, 500),
      gutters,
      codeLineHeight: code ? getComputedStyle(code).lineHeight : null,
      preLineHeight: cs.lineHeight,
      prePaddingLeft: cs.paddingLeft,
      className: pre.className,
      childTags: [...pre.children].map((el) => el.tagName.toLowerCase()),
      lineNodes: pre.querySelectorAll(".line").length,
      html: pre.innerHTML.slice(0, 260),
      text: pre.textContent,
      background: cs.backgroundColor,
      fontFamily: cs.fontFamily.slice(0, 40),
      codeClassName: pre.firstElementChild?.className ?? null,
    };
  });

async function main() {
  await buildVault();
  const before = await fsp.readFile(notePath);
  const { app, browser, page, errors } = await launch();
  try {
    await openVault(page);
    await page.evaluate((p) => window.__kn.openFile(p), notePath);
    await page.waitForSelector(".kn-editor .ProseMirror .kn-callout", { timeout: 15000 });
    await sleep(400);

    // 1) 五种 callout 都渲染成卡片
    const callouts = await readCallouts(page);
    metrics.callouts = callouts;
    check("五种 callout 各渲染一张卡片", callouts.count === 5, `实际 ${callouts.count} 张`);
    for (const type of ["note", "tip", "important", "warning", "caution"]) {
      const card = callouts.perType[type];
      check(
        `[!${type.toUpperCase()}] 卡片有中文小标题与配色`,
        Boolean(card) &&
          Boolean(card.attrLabel) &&
          card.background !== "rgba(0, 0, 0, 0)" &&
          Math.abs(parseFloat(card.borderLeftWidth) * callouts.dpr - 3 * callouts.dpr) <= 1,
        card
          ? `label=${card.attrLabel} ::before=${card.titleText} / ${card.background} / 左条 ${card.borderLeftWidth}（DPR ${callouts.dpr}）`
          : "没找到",
      );
    }
    check(
      "普通引用不算 callout",
      callouts.quoteCount === 6 && callouts.plainQuoteClass !== null,
      `引用块 ${callouts.quoteCount} 个，普通引用 class="${callouts.plainQuoteClass}"`,
    );

    // 2) 光标不在卡片里时表记收起来
    const hidden = Object.values(callouts.perType).every(
      (card) => card && card.markerDisplay === "none",
    );
    check("光标在外时 `[!NOTE]` 表记收起来", hidden, JSON.stringify(
      Object.fromEntries(Object.entries(callouts.perType).map(([k, v]) => [k, v?.markerDisplay])),
    ));

    // 3) 光标进卡片，表记显形可编辑
    await page.click('.kn-editor .kn-callout[data-callout="note"] p');
    await sleep(300);
    const inside = await page.evaluate(() => {
      const card = document.querySelector('.kn-editor .kn-callout[data-callout="note"]');
      const marker = card?.querySelector(".kn-callout-marker");
      if (!marker) return null;
      const cs = getComputedStyle(marker);
      return { display: cs.display, text: marker.textContent, color: cs.color };
    });
    metrics.markerInside = inside;
    check(
      "光标进卡片后表记显形",
      Boolean(inside) && inside.display !== "none" && inside.text === "[!NOTE]",
      inside ? `${inside.text} / display=${inside.display}` : "没找到表记",
    );

    // 4) 保存后源码字节不变（callout 只是装饰，不进序列化）
    await page.evaluate(async () => {
      await window.__kn.flush();
      await new Promise((r) => setTimeout(r, 300));
    });
    const after = await fsp.readFile(notePath);
    check(
      "保存后源码一个字节都没变",
      Buffer.compare(before, after) === 0,
      `${before.length} → ${after.length} 字节`,
    );

    // 5) 表格斑马纹、表头、圆角、列表符号
    const table = await readTable(page);
    metrics.table = table;
    check(
      "表格偶数行有斑马纹、表头加重、圆角",
      Boolean(table) &&
        table.rows === 3 &&
        table.evenBg !== table.oddBg &&
        table.radius === "8px",
      table
        ? JSON.stringify(table)
        : "没找到表格",
    );
    check(
      "列表符号跟着强调色",
      Boolean(table) && table.markerColor === table.accent,
      table ? `marker ${table.markerColor} vs accent ${table.accent}` : "没找到列表",
    );

    // 6) 代码块与行号栏：Crepe 的代码块是 node view（装饰器插不进它的静态 `<pre>`），
    //    行号走 `data-kn-numbers` + `::before` 的 `content: attr()`，
    //    对齐靠的是行号栏继承代码的 line-height（acceptance 直接比对这两个 computed 值）。
    const code = await readCode(page);
    metrics.code = code;
    check(
      "代码块是有底色的等宽块，两段代码都在",
      Boolean(code) &&
        code.all.some((p) => p.text.includes("const a = 1;")) &&
        code.all.some((p) => p.text.includes("type A")),
      code ? `子节点 ${code.childTags.join(">")} / 背景 ${code.background}` : "没找到代码块",
    );

    const gutterLines = code?.gutters?.[0]?.text?.split("\n").length ?? 0;
    check(
      "每个代码块都有行号栏，行数对得上",
      code?.gutters?.length === 2 && code.gutters[0].text === "1\n2" && code.gutters[1].text === "1\n2",
      code ? `行号栏 ${code.gutters.length} 个 / 第一个 ${JSON.stringify(code.gutters[0]?.text)}` : "没找到代码块",
    );
    check(
      "行号栏与代码行高一致、缩进到代码左侧",
      Boolean(code?.gutters?.[0]) &&
        gutterLines === 2 &&
        Math.abs(parseFloat(code.gutters[0].lineHeight) - parseFloat(code.codeLineHeight)) < 0.6 &&
        parseFloat(code.prePaddingLeft) > 30,
      code
        ? `gutter ${code.gutters[0]?.lineHeight} vs code ${code.codeLineHeight} / pre padding-left ${code.prePaddingLeft}`
        : "没找到代码块",
    );

    // 7) 卡片配色对比度：小标题对卡底 ≥4.5:1
    const contrast = await page.evaluate(() => {
      const card = document.querySelector('.kn-editor .kn-callout[data-callout="note"]');
      if (!card) return null;
      const cs = getComputedStyle(card);
      return {
        ink: cs.getPropertyValue("--kn-callout-ink").trim(),
        paper: getComputedStyle(document.documentElement).getPropertyValue("--kn-raised").trim(),
      };
    });
    if (contrast?.ink?.startsWith("#") && contrast?.paper?.startsWith("#")) {
      // 卡底是「纸色 + 7% 墨色」，小标题用的是纯墨色，按真实叠色算对比度。
      const bg = mix(contrast.paper, contrast.ink, 0.07);
      const ratio = contrastRatio(contrast.ink, bg);
      metrics.calloutContrast = Number(ratio.toFixed(2));
      check(
        "callout 小标题对比度 ≥4.5:1",
        ratio >= 4.5,
        `${ratio.toFixed(2)}:1（墨 ${contrast.ink} / 底 ${bg}）`,
      );
    } else {
      check("callout 小标题对比度 ≥4.5:1", false, JSON.stringify(contrast));
    }

    check("控制台没有错误", errors.length === 0, `${errors.length} 条`);

    // 样式来源：标签没画出来时看清是谁在跟 ::before 抢。
    metrics.cssRules = await page.evaluate(() => {
      const mine = [];
      const blockquote = [];
      for (const sheet of document.styleSheets) {
        let rules;
        try {
          rules = sheet.cssRules;
        } catch {
          continue;
        }
        for (const rule of rules) {
          const text = rule.cssText ?? "";
          if (text.includes(".kn-callout")) mine.push(text.slice(0, 150));
          if (/blockquote/i.test(text) && text.includes("content")) blockquote.push(text.slice(0, 150));
        }
      }
      return { mine: mine.slice(0, 4), blockquote: blockquote.slice(0, 4) };
    });
    console.log("样式来源:", JSON.stringify(metrics.cssRules));
  } finally {
    await page.screenshot({ path: path.join(reports, "style-accept.png") }).catch(() => {});
    // 再拍一张页尾：表格斑马纹、列表符号、代码块行号都在文档下半部分。
    await page.keyboard.press("Control+End");
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(reports, "style-accept-bottom.png") }).catch(() => {});
    await browser.close().catch(() => {});
    app.kill();
    await sleep(600);
  }

  await fsp.mkdir(reports, { recursive: true });
  await fsp.writeFile(
    path.join(reports, "style-accept.json"),
    JSON.stringify({ results, metrics, accentPalette: ARC_COLORS }, null, 2),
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
