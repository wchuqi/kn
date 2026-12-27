/**
 * 正文高亮笔（荧光笔）真窗口验收：
 * 选中文字 → 格式工具条浮出五个颜色圆点 → 涂色 / 换色 / 取消 / 与加粗叠加 /
 * 保存写入 `<mark class="kn-hl-*">` / 重开后仍显示为高亮（不是 HTML 源码）。
 *
 * 用法：
 *   node scripts/highlight-accept.mjs
 *   KN_EXE=1 node scripts/highlight-accept.mjs   # 连已经启动的调试版，自己不再拉进程
 *
 * 报告写到 samples/reports/highlight-accept.json。
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXE = path.join(root, "src-tauri", "target", "debug", "kn.exe");
const reports = path.join(root, "samples", "reports");
const vault = path.join(os.tmpdir(), `kn-highlight-accept-${process.pid}`);
const note = path.join(vault, "高亮.md");
const other = path.join(vault, "另一篇.md");
const PORT = Number(process.env.KN_CDP_PORT ?? 9236);
const useExe = process.env.KN_EXE === "1";
const LABELS = {
  yellow: "黄色高亮",
  red: "红色高亮",
  blue: "蓝色高亮",
  green: "绿色高亮",
  purple: "紫色高亮",
};

const results = [];
let launched = null;
let browser = null;
const consoleErrors = [];

function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail: detail ?? null });
  console.log(`${ok ? "✅" : "❌"} ${name}${detail === undefined ? "" : ` — ${detail}`}`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(fn, timeout = 12000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await Promise.resolve().then(fn).catch(() => null);
    if (value) return value;
    if (Date.now() >= deadline) return null;
    await sleep(150);
  }
}

async function connect() {
  let b = null;
  const deadline = Date.now() + 40000;
  while (!b && Date.now() < deadline) {
    try {
      if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) {
        b = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
      }
    } catch {
      /* 端口还没起来 */
    }
    if (!b) await sleep(300);
  }
  if (!b) throw new Error(`连不上调试端口 ${PORT}`);
  const context = b.contexts()[0];
  const page = await waitFor(() => {
    const pages = context.pages();
    return (
      pages.find((p) => p.url().startsWith("http://localhost:1420") || p.url().includes("tauri.localhost")) ??
      null
    );
  }, 30000);
  if (!page) throw new Error("找不到应用页面");
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (error) => consoleErrors.push(String(error)));
  await page.waitForFunction(() => Boolean(window.__kn), null, { timeout: 30000 });
  await page.evaluate(() => window.__kn.ready);
  return { browser: b, page };
}

async function launch() {
  const child = spawn(EXE, [], {
    cwd: path.join(root, "src-tauri"),
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}`,
      WEBVIEW2_USER_DATA_FOLDER: path.join(os.tmpdir(), `kn-highlight-webview-${process.pid}`),
      KN_AUTOMATION: "1",
    },
    stdio: "ignore",
  });
  launched = child;
  return connect();
}

const getMarkdown = (page) => page.evaluate(() => window.__kn.getMarkdown());

/** 打开某篇笔记并等编辑器稳定。 */
async function openNote(page, file) {
  await page.evaluate((p) => window.__kn.openFile(p), file);
  await waitFor(async () => {
    const s = await page.evaluate(() => window.__kn.getState());
    return s.active === file && !(await page.evaluate(() => window.__kn.isSwitching()));
  }, 20000);
  await page.waitForSelector("#kn-editor .milkdown .ProseMirror p", { timeout: 15000 });
  await sleep(250);
}

/** 点段落 → Home → Shift+End 选中整行，等格式工具条浮出。 */
async function selectParagraph(page, text) {
  await page.click(`#kn-editor .ProseMirror p:has-text("${text}")`);
  await page.keyboard.press("Home");
  await page.keyboard.down("Shift");
  await page.keyboard.press("End");
  await page.keyboard.up("Shift");
  await waitFor(async () => {
    const visible = await page.locator(".milkdown-toolbar").isVisible().catch(() => false);
    const count = await page.locator('.milkdown-toolbar .toolbar-item[data-toolbar-item^="highlight-"]').count();
    return visible && count === 5;
  }, 6000);
  return page.locator(".milkdown-toolbar").isVisible().catch(() => false);
}

async function clickToolbar(page, key) {
  const item = page.locator(`.milkdown-toolbar .toolbar-item[data-toolbar-item="${key}"]`);
  await item.waitFor({ state: "visible", timeout: 5000 });
  await item.click();
  await sleep(250);
}

/** 段落里当前高亮的情况：颜色列表、文本、样式。 */
function markInfo(page, paragraphText) {
  return page.evaluate((text) => {
    const p = [...document.querySelectorAll("#kn-editor .ProseMirror p")].find((el) =>
      (el.textContent ?? "").includes(text),
    );
    if (!p) return null;
    return {
      html: p.innerHTML,
      text: p.textContent ?? "",
      marks: [...p.querySelectorAll("mark")].map((mark) => ({
        cls: mark.className,
        color: mark.dataset.knHl ?? null,
        text: mark.textContent ?? "",
        bg: getComputedStyle(mark).backgroundColor,
        radius: getComputedStyle(mark).borderRadius,
      })),
    };
  }, paragraphText);
}

try {
  rmSync(vault, { recursive: true, force: true });
  mkdirSync(vault, { recursive: true });
  mkdirSync(reports, { recursive: true });
  if (!process.env.KN_CONFIG_DIR) {
    process.env.KN_CONFIG_DIR = path.join(os.tmpdir(), "kn-accept", "highlight");
  }
  rmSync(process.env.KN_CONFIG_DIR, { recursive: true, force: true });
  mkdirSync(process.env.KN_CONFIG_DIR, { recursive: true });
  writeFileSync(
    path.join(process.env.KN_CONFIG_DIR, "settings.json"),
    JSON.stringify({ lastVault: null, recent: [] }),
    "utf8",
  );
  writeFileSync(
    note,
    [
      "# 高亮测试",
      "",
      "第一段：把这一句涂成黄色。",
      "",
      "第二段：这一段先涂红色再换蓝色。",
      "",
      "第三段：这段先加粗再涂色，最后取消。",
      "",
      '已存在的高亮：<mark class="kn-hl-green">打开就有绿色</mark> 后面是普通文字。',
      "",
      '已存在的组合：<mark class="kn-hl-red">**红色里的加粗**</mark>',
      "",
      "裸标签：<mark>普通 mark 当黄色</mark>",
      "",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(other, ["# 另一篇", "", "用来来回切文档。", ""].join("\n"), "utf8");

  const session = useExe ? await connect() : await launch();
  browser = session.browser;
  const page = session.page;

  await page.evaluate((dir) => window.__kn.openVaultAt(dir), vault);
  await waitFor(async () => {
    const s = await page.evaluate(() => window.__kn.getState());
    return s.phase === "ready" && s.vault === vault;
  }, 20000);
  await openNote(page, note);
  check("打开测试库与笔记", (await page.evaluate(() => window.__kn.getState())).active === note);

  /* ── 读入：已有行内 HTML 高亮显示成样式，而不是源码 ── */
  const initialGreen = await markInfo(page, "打开就有绿色");
  check(
    "打开已有 <mark class=kn-hl-green> 显示为绿色高亮",
    initialGreen?.marks.length === 1 &&
      initialGreen.marks[0].color === "green" &&
      initialGreen.marks[0].cls.split(/\s+/).includes("kn-hl-green") &&
      initialGreen.marks[0].text.includes("打开就有绿色"),
    JSON.stringify(initialGreen?.marks),
  );
  check(
    "编辑区里没有露出 <mark 源码",
    !initialGreen?.text.includes("<mark") && !initialGreen?.text.includes("</mark>"),
    initialGreen?.text,
  );
  const initialCombo = await markInfo(page, "红色里的加粗");
  check(
    "已有组合 <mark> + **加粗** 同时保留（mark 与 strong 嵌套）",
    initialCombo?.marks.length === 1 &&
      initialCombo.marks[0].color === "red" &&
      Boolean(initialCombo.html.match(/<mark[^>]*>(?:(?!<\/mark>).)*<strong|(<strong[^>]*>(?:(?!<\/strong>).)*<mark)/s)),
    initialCombo?.html,
  );
  const initialBare = await markInfo(page, "普通 mark 当黄色");
  check(
    "裸 <mark> 当成黄色高亮",
    initialBare?.marks.length === 1 && initialBare.marks[0].color === "yellow",
    JSON.stringify(initialBare?.marks),
  );
  check(
    "高亮有圆角与底色",
    initialGreen?.marks[0].radius === "4px" && initialGreen?.marks[0].bg !== "rgba(0, 0, 0, 0)",
    JSON.stringify({ radius: initialGreen?.marks[0].radius, bg: initialGreen?.marks[0].bg }),
  );

  /* ── 工具条：五个颜色圆点 ── */
  const toolbarShown = await selectParagraph(page, "第一段");
  check("选中文字后格式工具条浮出", toolbarShown);
  const swatches = await page.evaluate(() =>
    [...document.querySelectorAll('.milkdown-toolbar .toolbar-item[data-toolbar-item^="highlight-"]')].map((el) => ({
      key: el.dataset.toolbarItem,
      label: el.getAttribute("aria-label"),
      svg: Boolean(el.querySelector("svg")),
    })),
  );
  check(
    "工具条有五个颜色圆点（黄 / 红 / 蓝 / 绿 / 紫）",
    swatches.length === 5 &&
      swatches.every((s) => s.svg && s.label === LABELS[s.key.replace("highlight-", "")]) &&
      swatches.map((s) => s.key).join(",") ===
        "highlight-yellow,highlight-red,highlight-blue,highlight-green,highlight-purple",
    JSON.stringify(swatches),
  );
  check(
    "工具条原有的加粗等按钮还在",
    (await page.locator('.milkdown-toolbar .toolbar-item[data-toolbar-item="bold"]').count()) === 1,
  );

  /* ── 涂黄色 ── */
  await clickToolbar(page, "highlight-yellow");
  let first = await markInfo(page, "第一段");
  check(
    "点黄色圆点把选中文字涂成黄色高亮",
    first?.marks.length === 1 && first.marks[0].color === "yellow" && first.marks[0].text.includes("第一段"),
    JSON.stringify(first?.marks),
  );
  await sleep(800);
  let md = await getMarkdown(page);
  check(
    "Markdown 写成 <mark class=kn-hl-yellow>…</mark>",
    md.includes('<mark class="kn-hl-yellow">第一段：把这一句涂成黄色。</mark>'),
    md.split("\n").find((line) => line.includes("第一段")) ?? "",
  );
  await page.screenshot({ path: path.join(reports, "highlight-accept.png") });

  // 再选中已涂黄的段落，黄色圆点应处于 active。
  await selectParagraph(page, "第一段");
  const yellowActive = await page.evaluate(
    () =>
      document
        .querySelector('.milkdown-toolbar .toolbar-item[data-toolbar-item="highlight-yellow"]')
        ?.classList.contains("active") ?? false,
  );
  check("选中已涂黄的文字时黄色圆点高亮为 active", yellowActive);
  await page.keyboard.press("ArrowRight"); // 收起选区，避免影响下一段

  /* ── 涂红色，再换成蓝色 ── */
  await selectParagraph(page, "第二段");
  await clickToolbar(page, "highlight-red");
  let second = await markInfo(page, "第二段");
  const redBg = second?.marks[0]?.bg ?? "";
  check(
    "第二段涂成红色高亮",
    second?.marks.length === 1 && second.marks[0].color === "red" && second.marks[0].text.includes("第二段"),
    JSON.stringify(second?.marks),
  );
  await selectParagraph(page, "第二段");
  await clickToolbar(page, "highlight-blue");
  second = await markInfo(page, "第二段");
  const blueBg = second?.marks[0]?.bg ?? "";
  check(
    "同一段换色成蓝色（只剩蓝色，不叠红色）",
    second?.marks.length === 1 && second.marks[0].color === "blue" && blueBg !== redBg && blueBg !== "rgba(0, 0, 0, 0)",
    JSON.stringify({ marks: second?.marks, redBg, blueBg }),
  );
  md = await getMarkdown(page);
  check(
    "换色后 Markdown 是 kn-hl-blue，不再有 kn-hl-red",
    md.includes('<mark class="kn-hl-blue">第二段：这一段先涂红色再换蓝色。</mark>') &&
      !md.includes("kn-hl-red\">第二段"),
    md.split("\n").find((line) => line.includes("第二段")) ?? "",
  );
  await page.keyboard.press("ArrowRight");

  /* ── 加粗 + 黄色，再取消 ── */
  await selectParagraph(page, "第三段");
  await clickToolbar(page, "bold");
  // 加粗后选区可能还在；重新选一次第三段再涂黄色。
  await selectParagraph(page, "第三段");
  await clickToolbar(page, "highlight-yellow");
  let third = await markInfo(page, "第三段");
  check(
    "加粗与高亮可以叠加（mark 内侧或外侧有 strong）",
    third?.marks.length === 1 &&
      third.marks[0].color === "yellow" &&
      Boolean(third.html.match(/<mark[^>]*>(?:(?!<\/mark>).)*<strong|(<strong[^>]*>(?:(?!<\/strong>).)*<mark)/s)),
    third?.html,
  );
  md = await getMarkdown(page);
  const thirdLine = md.split("\n").find((line) => line.includes("第三段")) ?? "";
  check(
    "Markdown 同时保留 **加粗** 与高亮标签",
    thirdLine.includes("**") && thirdLine.includes('<mark class="kn-hl-yellow">') && thirdLine.includes("</mark>"),
    thirdLine,
  );
  await selectParagraph(page, "第三段");
  await clickToolbar(page, "highlight-yellow");
  third = await markInfo(page, "第三段");
  md = await getMarkdown(page);
  check(
    "再点一次同色取消高亮，加粗保留",
    third?.marks.length === 0 && Boolean(third?.html.includes("<strong")),
    third?.html,
  );
  check(
    "取消高亮后 Markdown 只剩 **加粗**",
    !md.includes("kn-hl-yellow\">第三段") && md.includes("第三段"),
    md.split("\n").find((line) => line.includes("第三段")) ?? "",
  );

  /* ── 写盘与重新打开 ── */
  await page.evaluate(() => window.__kn.flush());
  await sleep(400);
  const saved = readFileSync(note, "utf8");
  check(
    "保存后的 .md 里是高亮标签与普通加粗",
    saved.includes('<mark class="kn-hl-green">打开就有绿色</mark>') &&
      saved.includes('<mark class="kn-hl-blue">第二段：这一段先涂红色再换蓝色。</mark>') &&
      saved.includes('<mark class="kn-hl-red">**红色里的加粗**</mark>') &&
      saved.includes("**") &&
      !saved.includes("&lt;mark"),
    saved.split("\n").filter((line) => line.includes("<mark")).join(" | ").slice(0, 220),
  );
  await openNote(page, other);
  await openNote(page, note);
  const reopenedGreen = await markInfo(page, "打开就有绿色");
  const reopenedBlue = await markInfo(page, "第二段");
  check(
    "切走再回来后高亮仍然显示为高亮",
    reopenedGreen?.marks.length === 1 &&
      reopenedGreen.marks[0].color === "green" &&
      reopenedBlue?.marks.length === 1 &&
      reopenedBlue.marks[0].color === "blue",
    JSON.stringify({ green: reopenedGreen?.marks, blue: reopenedBlue?.marks }),
  );
  const reopenedMd = await getMarkdown(page);
  check(
    "重开后 Markdown 与存盘一致（往返不丢、不重复转义）",
    reopenedMd.includes('<mark class="kn-hl-green">打开就有绿色</mark>') &&
      reopenedMd.includes('<mark class="kn-hl-blue">第二段：这一段先涂红色再换蓝色。</mark>') &&
      !reopenedMd.includes("&lt;mark"),
    reopenedMd.split("\n").filter((line) => line.includes("<mark")).join(" | ").slice(0, 220),
  );

  check("没有控制台错误", consoleErrors.length === 0, consoleErrors.join(" | "));
  writeFileSync(
    path.join(reports, "highlight-accept.json"),
    JSON.stringify({ when: new Date().toISOString(), results, vault, note }, null, 2),
    "utf8",
  );
} catch (err) {
  check("验收过程没有抛错", false, String(err?.stack ?? err));
  writeFileSync(
    path.join(reports, "highlight-accept.json"),
    JSON.stringify({ when: new Date().toISOString(), results, error: String(err?.stack ?? err) }, null, 2),
    "utf8",
  );
} finally {
  if (!useExe) {
    await browser?.close().catch(() => undefined);
    try {
      launched?.kill();
    } catch {
      /* ignore */
    }
    // 进程退出前还握着临时库里的 memory.db-shm，等它放手再删。
    await sleep(600);
  }
  if (process.env.KEEP_VAULT !== "1") {
    for (let attempt = 0; attempt < 6; attempt += 1) {
      try {
        rmSync(vault, { recursive: true, force: true });
        break;
      } catch {
        await sleep(400);
      }
    }
  }
  const passed = results.filter((r) => r.ok).length;
  console.log(`\nhighlight-accept：通过 ${passed}/${results.length}`);
  process.exit(passed === results.length ? 0 : 1);
}
