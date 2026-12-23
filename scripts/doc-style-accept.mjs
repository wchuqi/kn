#!/usr/bin/env node
// 排版验收：正文样式（字号 / 行距 / 字重 / 标题字重 / 表格对齐）与设置面板（PLAN §37）。
//
// 覆盖：默认值与内置值一致 → 面板里点/拖每一项都即时生效 → 写进设置文件 →
// 重载后还在（等于重启）→「恢复默认」回到内置排版并同步写盘。
//
// 用法：先 `pnpm dev`（1420 端口），再 `node scripts/doc-style-accept.mjs`。
// 环境变量：KEEP_VAULT=1 保留测试库；KN_CDP_PORT 换调试端口；ONLY_BASELINE=1 只打印基线。
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const vault = path.join(root, "samples", "doc-style-vault");
const reports = path.join(root, "samples", "reports");
const NOTE = "正文.md";
const notePath = path.join(vault, NOTE);
if (!process.env.KN_CONFIG_DIR) {
  process.env.KN_CONFIG_DIR = path.join(os.tmpdir(), "kn-accept", "doc-style");
}
const EXE = path.join(root, "src-tauri", "target", "debug", "kn.exe");
const PORT = Number(process.env.KN_CDP_PORT ?? 9226);
const keepVault = process.env.KEEP_VAULT === "1";
const onlyBaseline = process.env.ONLY_BASELINE === "1";

const results = [];
const metrics = {};

function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail: String(detail) });
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 按可见文字点一个组内的按钮（预设档、表格对齐都用它）。 */
async function clickByText(page, selector, text) {
  await page.evaluate(
    ({ selector, text }) => {
      const el = [...document.querySelectorAll(selector)].find(
        (n) => n.textContent?.trim() === text,
      );
      if (!el) throw new Error(`找不到 ${selector} 里的「${text}」`);
      el.click();
    },
    { selector, text },
  );
}

/** 拖一个滑杆：React 受控 input 必须走原生 setter，否则改的值会被 value tracker 吃掉。 */
async function setSlider(page, label, value) {
  await page.evaluate(
    ({ label, value }) => {
      const input = [...document.querySelectorAll(".kn-appearance input[type=range]")].find(
        (n) => n.getAttribute("aria-label") === label,
      );
      if (!input) throw new Error(`找不到滑杆「${label}」`);
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(input, String(value));
      input.dispatchEvent(new Event("input", { bubbles: true }));
    },
    { label, value },
  );
}

const readSettingsFile = async () =>
  JSON.parse(
    await fsp.readFile(path.join(process.env.KN_CONFIG_DIR, "settings.json"), "utf8"),
  );

const SOURCE = `# 排版验收

正文第一段，用来读正文字号、行距和字重。

## 二级标题

正文第二段。

| 列一 | 列二 |
| --- | --- |
| a | b |
| c | d |

- 第一项
- 第二项

\`\`\`js
const a = 1;
\`\`\`

正文最后一段。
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
      WEBVIEW2_USER_DATA_FOLDER: path.join(os.tmpdir(), "kn-doc-style-webview"),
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

/** 读编辑区里跟排版有关的计算值。 */
const readType = (page) =>
  page.evaluate(() => {
    const ed = document.querySelector(".kn-editor .milkdown .ProseMirror");
    if (!ed) return { missing: true };
    const cs = getComputedStyle(ed);
    const p = ed.querySelector("p");
    const h1 = ed.querySelector("h1");
    const h2 = ed.querySelector("h2");
    const th = ed.querySelector(".kn-editor table th");
    const td = ed.querySelector(".kn-editor table td");
    const root = getComputedStyle(document.documentElement);
    return {
      missing: false,
      font: cs.fontSize,
      leading: cs.lineHeight,
      weight: cs.fontWeight,
      pLeading: p ? getComputedStyle(p).lineHeight : null,
      pWeight: p ? getComputedStyle(p).fontWeight : null,
      h1Size: h1 ? getComputedStyle(h1).fontSize : null,
      h1Weight: h1 ? getComputedStyle(h1).fontWeight : null,
      h2Weight: h2 ? getComputedStyle(h2).fontWeight : null,
      thAlign: th ? getComputedStyle(th).textAlign : null,
      tdAlign: td ? getComputedStyle(td).textAlign : null,
      thWeight: th ? getComputedStyle(th).fontWeight : null,
      paper: getComputedStyle(document.querySelector(".kn-editor .milkdown")).backgroundColor,
      ink: getComputedStyle(document.querySelector(".kn-editor .milkdown")).color,
      ink: getComputedStyle(ed).color,
      inkContrast: (() => {
        const parse = (value) => (value.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
        const lum = ([r, g, b]) => {
          const f = (c) => {
            const v = c / 255;
            return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
          };
          return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
        };
        const effectiveBg = (el) => {
          let node = el;
          while (node) {
            const value = getComputedStyle(node).backgroundColor;
            const nums = value.match(/[\d.]+/g) ?? [];
            const alpha = nums.length > 3 ? Number(nums[3]) : 1;
            if (nums.length >= 3 && alpha > 0.001) return nums.slice(0, 3).map(Number);
            node = node.parentElement;
          }
          return [255, 255, 255];
        };
        const bg = effectiveBg(document.querySelector(".kn-editor .milkdown"));
        const fg = parse(getComputedStyle(ed).color);
        if (bg.length < 3 || fg.length < 3) return null;
        const a = lum(bg);
        const b = lum(fg);
        return Number((((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toFixed(2)));
      })(),
      vars: {
        size: root.getPropertyValue("--kn-doc-size").trim(),
        leading: root.getPropertyValue("--kn-doc-leading").trim(),
        weight: root.getPropertyValue("--kn-doc-weight").trim(),
        headingWeight: root.getPropertyValue("--kn-doc-heading-weight").trim(),
        tableAlign: root.getPropertyValue("--kn-doc-table-align").trim(),
        tableHeaderWeight: root.getPropertyValue("--kn-doc-table-header-weight").trim(),
        paperLight: root.getPropertyValue("--kn-doc-paper-light").trim(),
        paperDark: root.getPropertyValue("--kn-doc-paper-dark").trim(),
        inkLight: root.getPropertyValue("--kn-doc-ink-light").trim(),
        inkDark: root.getPropertyValue("--kn-doc-ink-dark").trim(),
      },
    };
  });

async function main() {
  await buildVault();
  const { app, browser, page, errors } = await launch();
  try {
    await openVault(page);
    await page.evaluate((p) => window.__kn.openFile(p), notePath);
    await page.waitForFunction(
      () => Boolean(document.querySelector(".kn-editor .milkdown .ProseMirror h1")),
      null,
      { timeout: 30000 },
    );
    await sleep(500);

    const base = await readType(page);
    metrics.baseline = base;
    console.log(`基线：${JSON.stringify(base, null, 2)}`);
    if (onlyBaseline) {
      check("基线读取成功", !base.missing, JSON.stringify(base));
    } else {
      const { DEFAULT_DOC_STYLE } = await import("../src/lib/docStyle.ts");
      check(
        "正文字号走变量，默认与内置值一致",
        base.font === `${DEFAULT_DOC_STYLE.size}px` && base.vars.size === `${DEFAULT_DOC_STYLE.size}px`,
        `computed=${base.font} var=${base.vars.size} default=${DEFAULT_DOC_STYLE.size}`,
      );
      check(
        "行距走变量并与正文字号相乘",
        base.vars.leading === String(DEFAULT_DOC_STYLE.leading) &&
          Math.abs(parseFloat(base.leading) - DEFAULT_DOC_STYLE.leading * DEFAULT_DOC_STYLE.size) < 1.5,
        `line-height=${base.leading} var=${base.vars.leading}`,
      );
      check(
        "正文与段落都用同一个行距",
        base.pLeading === base.leading,
        `p=${base.pLeading} root=${base.leading}`,
      );
      check(
        "正文字重走变量",
        base.weight === String(DEFAULT_DOC_STYLE.weight) &&
          base.pWeight === String(DEFAULT_DOC_STYLE.weight),
        `computed=${base.weight}/${base.pWeight} default=${DEFAULT_DOC_STYLE.weight}`,
      );
      check(
        "标题字重走变量（默认不改原来的观感）",
        base.vars.headingWeight === String(DEFAULT_DOC_STYLE.headingWeight) &&
          base.h1Weight === String(DEFAULT_DOC_STYLE.headingWeight) &&
          base.h2Weight === String(DEFAULT_DOC_STYLE.headingWeight),
        `h1=${base.h1Weight} h2=${base.h2Weight} var=${base.vars.headingWeight}`,
      );
      check(
        "表格对齐走变量",
        base.vars.tableAlign === DEFAULT_DOC_STYLE.tableAlign &&
          (base.thAlign === DEFAULT_DOC_STYLE.tableAlign || base.thAlign === "start") &&
          (base.tdAlign === DEFAULT_DOC_STYLE.tableAlign || base.tdAlign === "start"),
        `th=${base.thAlign} td=${base.tdAlign} var=${base.vars.tableAlign}`,
      );
    }

    check(
      "默认不染纸色，正文与底色对比度够",
      base.vars.paperLight === "transparent" && (base.inkContrast ?? 0) >= 7,
      `纸色=${base.vars.paperLight}，对比度=${base.inkContrast}:1`,
    );

    // ── 从界面改每一项，看它当场生效、写盘、并且重载后还在 ──────────
    await page.evaluate(() => window.__kn.openAppearance());
    await page.waitForSelector(".kn-appearance .kn-doc-preset", { timeout: 8000 });
    await page.evaluate(() => {
      document.querySelector(".kn-appearance .kn-doc-align-row")?.scrollIntoView({
        block: "center",
      });
    });
    await sleep(200);
    await page.screenshot({ path: path.join(reports, "doc-style-dialog.png") });

    const currentPreset = await page.evaluate(
      () =>
        [...document.querySelectorAll(".kn-doc-preset")].find(
          (n) => n.getAttribute("aria-checked") === "true",
        )?.textContent?.trim() ?? null,
    );
    check("面板里标出当前是「标准」档", currentPreset === "标准", `当前=${currentPreset}`);

    await clickByText(page, ".kn-doc-preset", "宽松");
    await sleep(150);
    const relaxed = await readType(page);
    check(
      "点「宽松」档，字号与行距一起变",
      relaxed.font === "17px" &&
        relaxed.vars.leading === "1.95" &&
        Math.abs(parseFloat(relaxed.leading) - 17 * 1.95) < 1.5,
      `font=${relaxed.font} line-height=${relaxed.leading} var=${relaxed.vars.leading}`,
    );

    await setSlider(page, "正文字号", 20);
    await sleep(150);
    const big = await readType(page);
    check(
      "拖字号滑杆，正文与标题一起缩放",
      big.font === "20px" && Math.abs(parseFloat(big.h1Size) - 20 * 2.625) < 1.5,
      `font=${big.font} h1=${big.h1Size}`,
    );

    await setSlider(page, "标题字重", 700);
    await sleep(150);
    const bold = await readType(page);
    check(
      "拖标题字重滑杆，h1 与 h2 一起加粗",
      bold.vars.headingWeight === "700" && bold.h1Weight === "700" && bold.h2Weight === "700",
      `h1=${bold.h1Weight} h2=${bold.h2Weight} var=${bold.vars.headingWeight}`,
    );

    await clickByText(page, ".kn-doc-align-btn", "中");
    await sleep(150);

    await clickByText(page, ".kn-doc-paper-btn", "暖白");
    await sleep(200);
    const warm = await readType(page);
    check(
      "点「暖白」纸色，写作面真的染上，且对比度还在 7:1 以上",
      warm.paper === "rgb(250, 248, 243)" && warm.vars.paperLight === "#FAF8F3" && warm.ink === "rgb(38, 35, 30)" && warm.vars.inkLight === "#26231E" && (warm.inkContrast ?? 0) >= 7,
      `背景=${warm.paper} 文字=${warm.ink} 变量=${warm.vars.paperLight}/${warm.vars.inkLight} 对比度=${warm.inkContrast}:1`,
    );

    await page.evaluate(() => window.__kn.setTheme("dark"));
    await sleep(400);
    const warmDark = await readType(page);
    check(
      "深色模式下纸色换成深色那一套，对比度仍然够",
      warmDark.paper === "rgb(35, 32, 28)" && warmDark.vars.paperDark === "#23201C" && warmDark.ink === "rgb(234, 228, 218)" && warmDark.vars.inkDark === "#EAE4DA" && (warmDark.inkContrast ?? 0) >= 7,
      `背景=${warmDark.paper} 变量=${warmDark.vars.paperDark} 对比度=${warmDark.inkContrast}:1`,
    );
    await page.evaluate(() => window.__kn.setTheme("light"));
    await sleep(300);

    await setSlider(page, "表头字重", 700);
    await sleep(200);
    const heavyHeader = await readType(page);
    check(
      "表头字重滑杆当场生效",
      heavyHeader.thWeight === "700" && heavyHeader.vars.tableHeaderWeight === "700",
      `th=${heavyHeader.thWeight} 变量=${heavyHeader.vars.tableHeaderWeight}`,
    );
    await sleep(150);
    const centered = await readType(page);
    check(
      "表格对齐选「中」，表头与单元格一起居中",
      centered.thAlign === "center" && centered.tdAlign === "center",
      `th=${centered.thAlign} td=${centered.tdAlign}`,
    );

    await sleep(800); // 等串行写盘落定
    const saved = await readSettingsFile();
    check(
      "改动写进了设置文件的 docStyle",
      saved.docStyle?.size === 20 &&
        saved.docStyle?.leading === 1.95 &&
        saved.docStyle?.headingWeight === 700 &&
        saved.docStyle?.tableAlign === "center",
      JSON.stringify(saved.docStyle),
    );

    await page.reload();
    await page.waitForFunction(() => Boolean(window.__kn), null, { timeout: 30000 });
    await page.evaluate(() => window.__kn.ready);
    await openVault(page);
    await page.evaluate((p) => window.__kn.openFile(p), notePath);
    await page.waitForFunction(
      () => Boolean(document.querySelector(".kn-editor .milkdown .ProseMirror h1")),
      null,
      { timeout: 30000 },
    );
    await sleep(400);
    const reloaded = await readType(page);
    check(
      "重载（等于重启）后排版设置还在",
      reloaded.font === "20px" &&
        reloaded.h1Weight === "700" &&
        reloaded.thAlign === "center" &&
        reloaded.vars.leading === "1.95",
      `font=${reloaded.font} h1=${reloaded.h1Weight} th=${reloaded.thAlign}`,
    );

    await page.evaluate(() => window.__kn.openAppearance());
    await page.waitForSelector(".kn-appearance .kn-doc-reset", { timeout: 8000 });
    await clickByText(page, ".kn-doc-reset", "恢复默认");
    await sleep(800);
    const restored = await readType(page);
    check(
      "点「恢复默认」回到内置排版",
      restored.font === "15px" &&
        restored.leading === "26.25px" &&
        restored.h1Weight === "400" &&
        (restored.thAlign === "left" || restored.thAlign === "start"),
      `font=${restored.font} line-height=${restored.leading} h1=${restored.h1Weight} th=${restored.thAlign}`,
    );
    const savedAfterReset = await readSettingsFile();
    check(
      "设置文件跟着回到默认",
      savedAfterReset.docStyle?.size === 15 &&
        savedAfterReset.docStyle?.leading === 1.75 &&
        savedAfterReset.docStyle?.headingWeight === 400 &&
        savedAfterReset.docStyle?.tableAlign === "left",
      JSON.stringify(savedAfterReset.docStyle),
    );

    check("控制台没有报错", errors.length === 0, errors.slice(0, 3).join(" | "));
  } finally {
    await page.screenshot({ path: path.join(reports, "doc-style.png") }).catch(() => {});
    await fsp
      .writeFile(
        path.join(reports, "doc-style-report.json"),
        JSON.stringify({ at: new Date().toISOString(), results, metrics }, null, 2),
        "utf8",
      )
      .catch(() => {});
    await browser.close().catch(() => {});
    app.kill();
    if (!keepVault) await fsp.rm(vault, { recursive: true, force: true }).catch(() => {});
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} 通过，报告：samples/reports/doc-style-report.json`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
