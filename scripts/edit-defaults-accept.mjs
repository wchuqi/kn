// 写作默认值验收：新工作区默认收起文件树、左侧常显文章目录、正文 15px / 1.75；
// 标题栏按钮能收起/展开并记住选择；旧工作区升级时按新默认收起一次。
// 用法：node scripts/edit-defaults-accept.mjs
//       KN_EXE=1 KN_CDP_PORT=9222 node scripts/edit-defaults-accept.mjs（连已启动的调试版）
import { chromium } from "playwright-core";
import { spawn, spawnSync } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const exe = path.join(root, "src-tauri", "target", "debug", "kn.exe");
const reports = path.join(root, "samples", "reports");
const useExe = process.env.KN_EXE === "1";
const port = process.env.KN_ACCEPT_PORT ?? (useExe ? process.env.KN_CDP_PORT ?? "9222" : "9232");
const cdp = `http://127.0.0.1:${port}`;
const appUrl = "http://localhost:1420";
const work = path.join(os.tmpdir(), "kn-edit-defaults-accept");
const vault = path.join(work, "vault");
const config = path.join(work, "config");
const webview = path.join(work, "webview");
const notePath = path.join(vault, "编辑手感.md");
const workspacePath = path.join(vault, ".kn", "workspace.json");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const article = [
  "# 把一篇文章写完整",
  "",
  "写作不是把想法一次倒出来，而是把散落的念头慢慢排成一条路。光标在纸面上向前移动，句子跟着呼吸，思路才有机会停下来看清自己。",
  "",
  "## 先让页面安静下来",
  "",
  "打开一篇笔记时，最先进入视线的应该是正文。标题、段落和留白组成一张完整的纸，工具只在需要的时候出现，不必一直占据注意力。",
  "",
  "如果侧栏默认展开，正文就会被推到右边，能写字的宽度少了一截。更麻烦的是，视线每次都要重新适应新的起点，写着写着便觉得局促。",
  "",
  "### 留白也是内容",
  "",
  "合适的字号让眼睛在行与行之间轻松移动。字太大，一行放不下多少内容，翻页的次数变多；字太小，长时间阅读又会吃力。",
  "",
  "行距、段距和页边距一起决定阅读的节奏。它们不是装饰，而是让文字可以被持续读下去的基础。",
  "",
  "## 目录应该随时找得到",
  "",
  "长文章需要一张地图。目录告诉写作者现在站在哪里，前面还有哪些章节，后面哪些内容还没有写完。",
  "",
  "目录默认显示，不等于它要一直抢位置。它可以贴着正文的一侧安静站立，也可以在空间不够时收起来，只留下一个清楚的入口。",
  "",
  "### 层级要一眼看清",
  "",
  "一级标题、二级标题和三级标题通过缩进区分。当前所在的章节有柔和的底色，点击任意一行就能跳到对应的段落。",
  "",
  "目录只列标题，不重复文件树的工作。文件树回答的是有哪些文章，目录回答的是这篇文章里有什么。",
  "",
  "## 打字要跟得上思路",
  "",
  "输入的手感来自很多细小的地方。按下一个键以后，字符要尽快出现在光标前面，画面不能闪，滚动条不能跳，旁边的面板也不该跟着抖动。",
  "",
  "对于普通长度的文章，每一次输入都应该在一帧左右完成。如果每次敲字都要等上几十毫秒，思路就会被打断，写作者会下意识地放慢速度。",
  "",
  "### 少做无关的事",
  "",
  "光标移动时，不需要重新计算整篇文档的大纲；正文变化时，也不需要让整个界面重新渲染。把工作留给真正受影响的区域，手感才会稳定。",
  "",
  "性能不是靠一个神奇开关解决的。先量清楚时间花在哪里，再一处一处拿掉多余的工作，最后用同样的方法复测。",
  "",
  "## 默认状态要经得起日常使用",
  "",
  "第一次打开应用时的样子，决定了大多数人对它的第一印象。默认应该是一个可以直接开始写的页面，而不是需要先整理的工作台。",
  "",
  "文件树可以按需展开，右侧的辅助面板可以按需打开，但正文和文章目录应该在一开始就准备好。这样每次打开笔记，都能直接进入写作状态。",
  "",
  "### 设置要记得住",
  "",
  "用户主动调整过的字号、侧栏和目录状态，下次打开时应该保持原样。默认值只负责给出一个合理的起点，不应该覆盖用户自己的选择。",
  "",
  "## 最后检查一遍",
  "",
  "写完之后，从头读一遍。看看标题是否准确，段落是否太长，目录是否完整，页面是否还有不必要的遮挡。",
  "",
  "好的编辑体验往往感觉不到它的存在。光标稳稳地跟着手指，文字安静地留在纸上，剩下的注意力都可以交给内容本身。",
  "",
].join("\n");

const results = [];
let failed = 0;
function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failed += 1;
}

await rm(work, { recursive: true, force: true });
await mkdir(vault, { recursive: true });
await mkdir(config, { recursive: true });
await mkdir(reports, { recursive: true });
await writeFile(notePath, article, "utf8");
await writeFile(path.join(vault, "另一篇笔记.md"), "# 另一篇笔记\n\n用来确认文件树里不止一篇文章。\n", "utf8");

let child = null;
if (!useExe) {
  child = spawn(exe, [], {
    cwd: path.join(root, "src-tauri"),
    env: {
      ...process.env,
      KN_CONFIG_DIR: config,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
      WEBVIEW2_USER_DATA_FOLDER: webview,
    },
    stdio: "ignore",
  });
}

let browser;
try {
  if (useExe) {
    browser = await chromium.connectOverCDP(cdp);
  } else {
    const deadline = Date.now() + 40000;
    while (!browser && Date.now() < deadline) {
      try {
        const res = await fetch(`${cdp}/json/version`);
        if (res.ok) browser = await chromium.connectOverCDP(cdp);
      } catch {}
      if (!browser) await sleep(300);
    }
  }
  if (!browser) throw new Error("连不上 WebView2 调试端口");
  const context = browser.contexts()[0];
  let page;
  const pageDeadline = Date.now() + 30000;
  while (!page && Date.now() < pageDeadline) {
    for (const p of context.pages()) if (p.url().startsWith(appUrl)) page = p;
    if (!page) await sleep(200);
  }
  if (!page) throw new Error("找不到应用页面");
  const errors = [];
  page.on("pageerror", (err) => errors.push(String(err)));

  const waitReady = async () => {
    await page.waitForFunction(() => Boolean(window.__kn), null, { timeout: 30000 });
    await page.evaluate(() => window.__kn.ready);
  };
  const openNote = async () => {
    await page.evaluate((v) => window.__kn.openVaultAt(v), vault);
    await page.waitForFunction(() => window.__kn.getState().phase === "ready", null, { timeout: 30000 });
    await page.evaluate(() => window.__kn.syncDoc());
    await page.evaluate((p) => window.__kn.openFile(p), notePath);
    await page.waitForFunction(
      () => (document.querySelector(".milkdown .ProseMirror")?.textContent.length ?? 0) > 500,
      null,
      { timeout: 30000 },
    );
    await page.waitForFunction(
      () =>
        window.__kn.getState().outlineOpen === false ||
        document.querySelectorAll(".kn-outline-item").length === 10,
      null,
      { timeout: 30000 },
    );
    await sleep(500);
  };
  const reload = async () => {
    await page.reload();
    await waitReady();
    await openNote();
  };
  const layout = () =>
    page.evaluate(() => {
      const rect = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) };
      };
      const prose = document.querySelector(".milkdown .ProseMirror");
      const cs = prose ? getComputedStyle(prose) : null;
      const state = window.__kn.getState();
      const outlineButton = document.querySelector('[aria-label="显示或隐藏文章目录"]');
      return {
        state: {
          sidebarOpen: state.sidebarOpen,
          outlineOpen: state.outlineOpen,
          rightOpen: state.rightOpen,
          activeHeading: state.activeHeading,
          outlineLength: state.outline.length,
        },
        rects: {
          main: rect(".kn-main"),
          sidebar: rect(".kn-sidebar"),
          outline: rect(".kn-outline-rail"),
          editorArea: rect(".kn-editor-area"),
          prose: rect(".milkdown .ProseMirror"),
          right: rect(".kn-right"),
        },
        proseStyle: cs
          ? { fontSize: cs.fontSize, lineHeight: cs.lineHeight, fontWeight: cs.fontWeight }
          : null,
        items: [...document.querySelectorAll(".kn-outline-item")].map((el) => ({
          text: el.textContent?.trim() ?? "",
          level: el.dataset.level ?? null,
          visible: el.getBoundingClientRect().width > 0,
        })),
        outlinePressed: outlineButton?.getAttribute("aria-pressed") ?? null,
        rightOutlineItems: document.querySelectorAll(".kn-right .kn-outline-item").length,
        scrollTop: document.querySelector("#kn-editor")?.scrollTop ?? 0,
      };
    });

  await waitReady();
  await openNote();

  const base = await layout();
  check(
    "新工作区默认收起文件树",
    base.state.sidebarOpen === false && base.rects.sidebar === null,
    `sidebarOpen=${base.state.sidebarOpen} sidebar=${JSON.stringify(base.rects.sidebar)}`,
  );
  check(
    "新工作区默认显示左侧文章目录",
    base.state.outlineOpen === true && base.rects.outline !== null && base.outlinePressed === "true",
    `outlineOpen=${base.state.outlineOpen} pressed=${base.outlinePressed}`,
  );
  check(
    "目录在正文左侧，宽 248px，不压在正文上",
    base.rects.outline !== null &&
      base.rects.editorArea !== null &&
      Math.abs(base.rects.outline.w - 248) < 1 &&
      base.rects.outline.x < base.rects.editorArea.x &&
      Math.abs(base.rects.outline.x + base.rects.outline.w - base.rects.editorArea.x) < 1.5,
    `outline=${JSON.stringify(base.rects.outline)} editorArea=${JSON.stringify(base.rects.editorArea)}`,
  );
  check(
    "目录列出全部 10 个标题，层级与文字正确",
    base.items.length === 10 &&
      base.items.every((item) => item.visible) &&
      base.items[0].text === "把一篇文章写完整" &&
      base.items[0].level === "1" &&
      base.items[2].text === "留白也是内容" &&
      base.items[2].level === "3",
    `count=${base.items.length} first=${base.items[0]?.text}/${base.items[0]?.level} third=${base.items[2]?.text}/${base.items[2]?.level}`,
  );
  check(
    "默认正文 15px / 1.75（26.25px）/ 400",
    base.proseStyle?.fontSize === "15px" &&
      base.proseStyle?.lineHeight === "26.25px" &&
      base.proseStyle?.fontWeight === "400",
    JSON.stringify(base.proseStyle),
  );
  check(
    "正文拿到主区绝大部分宽度",
    base.rects.main !== null &&
      base.rects.editorArea !== null &&
      base.rects.editorArea.w >= base.rects.main.w - base.rects.outline.w - 4 &&
      base.rects.editorArea.w > base.rects.main.w * 0.7,
    `main=${base.rects.main?.w} outline=${base.rects.outline?.w} editorArea=${base.rects.editorArea?.w}`,
  );

  await page.click('[aria-label="显示或隐藏文章目录"]');
  await page.waitForFunction(() => window.__kn.getState().outlineOpen === false);
  await sleep(150);
  const outlineHidden = await layout();
  check(
    "点标题栏目录按钮可收起大纲，正文随之变宽",
    outlineHidden.state.outlineOpen === false &&
      outlineHidden.rects.outline === null &&
      outlineHidden.rects.editorArea.w > base.rects.editorArea.w + 200,
    `outline=${JSON.stringify(outlineHidden.rects.outline)} editorArea=${outlineHidden.rects.editorArea?.w}`,
  );
  await page.click('[aria-label="显示或隐藏文章目录"]');
  await page.waitForFunction(() => window.__kn.getState().outlineOpen === true);
  await sleep(150);
  const outlineShown = await layout();
  check(
    "再点一次目录按钮恢复大纲",
    outlineShown.state.outlineOpen === true &&
      outlineShown.rects.outline !== null &&
      Math.abs(outlineShown.rects.editorArea.w - base.rects.editorArea.w) < 1.5,
    `editorArea=${outlineShown.rects.editorArea?.w}`,
  );

  await page.click('[aria-label="显示或隐藏侧栏"]');
  await page.waitForFunction(() => window.__kn.getState().sidebarOpen === true);
  await sleep(250);
  const withSidebar = await layout();
  check(
    "点标题栏侧栏按钮可展开文件树，正文让出宽度",
    withSidebar.state.sidebarOpen === true &&
      withSidebar.rects.sidebar !== null &&
      Math.abs(withSidebar.rects.sidebar.w - 260) < 1 &&
      withSidebar.rects.editorArea.w < base.rects.editorArea.w - 200,
    `sidebar=${JSON.stringify(withSidebar.rects.sidebar)} editorArea=${withSidebar.rects.editorArea?.w}`,
  );
  await sleep(800);
  const savedWorkspace = JSON.parse(await readFile(workspacePath, "utf8"));
  check(
    "展开状态带着布局版本写进工作区",
    savedWorkspace.layoutVersion === 2 &&
      savedWorkspace.sidebarPinned === true &&
      savedWorkspace.outlineOpen === true,
    JSON.stringify(savedWorkspace),
  );

  await reload();
  const afterReload = await layout();
  check(
    "重载后文件树仍展开、大纲仍显示",
    afterReload.state.sidebarOpen === true &&
      afterReload.state.outlineOpen === true &&
      afterReload.rects.sidebar !== null &&
      afterReload.rects.outline !== null,
    `sidebarOpen=${afterReload.state.sidebarOpen} outlineOpen=${afterReload.state.outlineOpen}`,
  );

  await page.click('[aria-label="显示或隐藏文章目录"]');
  await page.waitForFunction(() => window.__kn.getState().outlineOpen === false);
  await sleep(800);
  const savedClosed = JSON.parse(await readFile(workspacePath, "utf8"));
  check("收起大纲也写进工作区", savedClosed.outlineOpen === false, JSON.stringify(savedClosed));
  await reload();
  const afterClosedReload = await layout();
  check(
    "重载后收起的大纲保持收起",
    afterClosedReload.state.outlineOpen === false && afterClosedReload.rects.outline === null,
    `outlineOpen=${afterClosedReload.state.outlineOpen} outline=${JSON.stringify(afterClosedReload.rects.outline)}`,
  );
  await page.click('[aria-label="显示或隐藏文章目录"]');
  await page.waitForFunction(() => window.__kn.getState().outlineOpen === true);
  await sleep(800);

  await page.click('[aria-label="显示或隐藏右侧面板"]');
  await page.waitForFunction(() => window.__kn.getState().rightOpen === true);
  await sleep(250);
  const withRight = await layout();
  check(
    "右侧面板不再重复列大纲",
    withRight.rects.right !== null && withRight.rightOutlineItems === 0,
    `right=${JSON.stringify(withRight.rects.right)} outlineItems=${withRight.rightOutlineItems}`,
  );
  await page.click('[aria-label="显示或隐藏右侧面板"]');
  await page.waitForFunction(() => window.__kn.getState().rightOpen === false);
  await sleep(200);

  await page.click(".kn-outline-item:nth-child(6)");
  await sleep(600);
  const jumped = await layout();
  check(
    "点目录中间的章节会跳到对应位置并高亮",
    jumped.scrollTop > 100 && jumped.state.activeHeading === 5,
    `scrollTop=${jumped.scrollTop} activeHeading=${jumped.state.activeHeading}`,
  );

  // 旧设置文件里没动过的旧默认 16px / 1.75 应升级到 15px；显式改过的字号保留。
  await sleep(700);
  let savedSettings = JSON.parse(await readFile(path.join(config, "settings.json"), "utf8"));
  savedSettings.docStyle = { size: 16, leading: 1.75, weight: 400, headingWeight: 400, tableAlign: "left", tableHeaderWeight: 600, paper: "none" };
  await writeFile(path.join(config, "settings.json"), JSON.stringify(savedSettings, null, 2), "utf8");
  await reload();
  const migratedFont = await layout();
  check(
    "旧设置里未改过的默认 16px 升级到 15px",
    migratedFont.proseStyle?.fontSize === "15px" && migratedFont.proseStyle?.lineHeight === "26.25px",
    JSON.stringify(migratedFont.proseStyle),
  );
  await sleep(700);
  savedSettings = JSON.parse(await readFile(path.join(config, "settings.json"), "utf8"));
  savedSettings.docStyle = { size: 18, leading: 1.6, weight: 500, headingWeight: 600, tableAlign: "left", tableHeaderWeight: 600, paper: "none" };
  await writeFile(path.join(config, "settings.json"), JSON.stringify(savedSettings, null, 2), "utf8");
  await reload();
  const keptFont = await layout();
  check(
    "旧设置里用户显式改过的 18px / 1.6 原样保留",
    keptFont.proseStyle?.fontSize === "18px" && keptFont.proseStyle?.lineHeight === "28.8px" && keptFont.proseStyle?.fontWeight === "500",
    JSON.stringify(keptFont.proseStyle),
  );

  // 旧工作区没有 layoutVersion：sidebarPinned=true 是旧默认，升级后应收起一次。
  await writeFile(
    workspacePath,
    JSON.stringify({
      tabs: [notePath],
      active: notePath,
      expanded: [],
      sidebarWidth: 260,
      sidebarPinned: true,
      rightPinned: false,
    }),
    "utf8",
  );
  await reload();
  const migrated = await layout();
  check(
    "旧工作区升级后按新默认收起文件树、显示大纲",
    migrated.state.sidebarOpen === false &&
      migrated.rects.sidebar === null &&
      migrated.state.outlineOpen === true &&
      migrated.rects.outline !== null,
    `sidebarOpen=${migrated.state.sidebarOpen} outlineOpen=${migrated.state.outlineOpen}`,
  );
  await page.click('[aria-label="显示或隐藏侧栏"]');
  await page.waitForFunction(() => window.__kn.getState().sidebarOpen === true);
  await sleep(800);
  const migratedSaved = JSON.parse(await readFile(workspacePath, "utf8"));
  check(
    "升级后用户再展开文件树会被 v2 记住",
    migratedSaved.layoutVersion === 2 && migratedSaved.sidebarPinned === true,
    JSON.stringify(migratedSaved),
  );

  check("控制台没有报错", errors.length === 0, errors.slice(0, 3).join(" | "));
} finally {
  try {
    await writeFile(
      path.join(reports, "edit-defaults-accept.json"),
      JSON.stringify({ at: new Date().toISOString(), results, failed }, null, 2),
      "utf8",
    );
  } catch {}
  try { await browser?.close(); } catch {}
  if (child) {
    try { child.kill(); } catch {}
    spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  }
}

console.log(`\n${results.length - failed}/${results.length} 通过，报告：samples/reports/edit-defaults-accept.json`);
if (failed > 0) process.exitCode = 1;
