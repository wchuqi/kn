/**
 * M1 验收：在真实的 Tauri 窗口（WebView2）里把 M1 的主流程走一遍。
 *
 * 用法：
 *   终端 A：pnpm dev（Vite，1420 端口）
 *   终端 B：node scripts/m1-accept.mjs
 *
 * 说明：
 *   - 原生的「选择文件夹」对话框没法通过 CDP 点击，所以打开库这一步直接调
 *     window.__kn.openVaultAt；其余操作都是真实的鼠标键盘事件。
 *   - 应用由本脚本启动两次：第一次走完主流程后点关闭按钮，第二次验证重开后的状态。
 */
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const exe = path.join(root, "src-tauri", "target", "debug", "kn.exe");
const vault = path.join(root, "samples", "m1-vault");
const reports = path.join(root, "samples", "reports");
const sampleImage = path.join(root, "samples", "assets", "example.png");
// 验收绝不动用户真实设置：没给 KN_CONFIG_DIR 就隔离到系统临时目录，启动的 exe 也继承它。
if (!process.env.KN_CONFIG_DIR) {
  process.env.KN_CONFIG_DIR = path.join(os.tmpdir(), "kn-accept", "m1");
}
const settingsFile = path.join(process.env.KN_CONFIG_DIR, "settings.json");
const cdp = process.env.KN_CDP ?? "http://127.0.0.1:9222";
const appUrl = process.env.KN_APP_URL ?? "http://localhost:1420";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const same = (a, b) =>
  typeof a === "string" &&
  typeof b === "string" &&
  a.replace(/[\\/]+$/, "").toLowerCase() === b.replace(/[\\/]+$/, "").toLowerCase();

const results = [];
const consoleErrors = [];
const launched = [];

function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail: String(detail) });
  console.log(`${ok ? "✔" : "✘"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function waitFor(probe, timeout = 8000, step = 150) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await probe();
    if (value) return value;
    if (Date.now() >= deadline) return null;
    await sleep(step);
  }
}

const getState = (page) => page.evaluate(() => window.__kn.getState());

async function launch() {
  const child = spawn(exe, [], {
    cwd: path.join(root, "src-tauri"),
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=9222",
      WEBVIEW2_USER_DATA_FOLDER: path.join(os.tmpdir(), "kn-m1-webview"),
    },
    stdio: "ignore",
  });
  launched.push(child);
  const exited = new Promise((resolve) => child.once("exit", (code) => resolve(code)));

  let browser = null;
  const deadline = Date.now() + 40000;
  while (!browser && Date.now() < deadline) {
    try {
      const res = await fetch(`${cdp}/json/version`);
      if (res.ok) browser = await chromium.connectOverCDP(cdp);
    } catch {
      /* 调试端口还没起来 */
    }
    if (!browser) await sleep(300);
  }
  if (!browser) throw new Error("连不上 WebView2 的调试端口");

  const context = browser.contexts()[0];
  let page = null;
  const pageDeadline = Date.now() + 30000;
  const seen = new Set();
  while (!page && Date.now() < pageDeadline) {
    for (const p of context.pages()) {
      seen.add(p.url());
      if (p.url().startsWith(appUrl)) {
        page = p;
        break;
      }
    }
    if (!page) await sleep(200);
  }
  if (!page) {
    // 见到 http://tauri.localhost/ 就说明 exe 是 `tauri build` 打出来的（前端打包进 exe，
    // 不是从 dev server 加载），此时验的是 dist 里的旧代码。重建：cd src-tauri && cargo build
    throw new Error(
      `找不到应用页面（期望 ${appUrl}，调试端口里见到：${[...seen].join(", ") || "无"}）`,
    );
  }

  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (error) => consoleErrors.push(String(error)));
  // 控制台里的 "Failed to load resource" 不带地址，这里把出错的地址补上。
  page.on("response", (res) => {
    if (res.status() >= 400) consoleErrors.push(`${res.status()} ${res.url()}`);
  });

  await page.waitForFunction(() => Boolean(window.__kn), null, { timeout: 30000 });
  await page.evaluate(() => window.__kn.ready);
  return { child, exited, browser, page };
}

/** 等编辑器里第一张图片真正解码完成，返回它的原始路径和像素宽度。 */
async function readFirstImage(page) {
  return page.evaluate(async () => {
    const deadline = Date.now() + 8000;
    let img = null;
    while (Date.now() < deadline) {
      img = document.querySelector("#kn-editor img");
      if (img && img.complete && img.naturalWidth > 0) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return img
      ? { src: img.dataset.knSrc ?? "", naturalWidth: img.naturalWidth }
      : { src: "", naturalWidth: 0 };
  });
}

/** 右键点文件树里的一行。 */
const rowOf = (page, text) => page.locator(".kn-tree-row", { hasText: text }).first();

/** 侧栏工具按钮去掉后走空间菜单（ArcMD 的 space menu）：点 ··· 再点菜单项。 */
async function spaceMenuClick(page, label) {
  await page.locator(".kn-space-head-more").click();
  await page.locator(".kn-context-menu .kn-menu-item", { hasText: label }).first().click();
}

/** 右键 → 重命名 → 输入新名字 → 回车。返回新路径。 */
async function renameRow(page, rowText, newName) {
  await rowOf(page, rowText).click({ button: "right" });
  await page.click('.kn-context-menu .kn-menu-item:has-text("重命名")');
  await page.waitForSelector(".kn-tree-input");
  await page.fill(".kn-tree-input", newName);
  await page.keyboard.press("Enter");
}

/** 按住一行拖到另一行（或树的空白处）松手。返回拖动中的高亮状态。 */
/**
 * 等文件树落稳。上一段用例刚动过文件系统，树在重刷：行会短暂消失或整体挪位，
 * 这时候量出来的坐标按下去会落到空白处。签名连续两次一致才算稳。
 */
async function settleTree(page) {
  let last = null;
  for (let i = 0; i < 40; i += 1) {
    const sig = await page.evaluate(() =>
      [...document.querySelectorAll(".kn-tree-row")].map((n) => n.dataset.path).join("|"),
    );
    if (sig && sig === last) return;
    last = sig;
    await sleep(80);
  }
}

async function dragRow(page, fromText, toText, { escape = false } = {}) {
  // 树重刷是异步的：坐标量好到按下之间行可能已经挪走，所以整段最多试三轮。
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await settleTree(page);
    const from = await rowOf(page, fromText).boundingBox();
    if (!from) {
      await sleep(200);
      continue;
    }
    const start = { x: from.x + 60, y: from.y + from.height / 2 };
    // 按下之前确认坐标底下真的是这一行，不是被重刷后的空白。
    const under = await page.evaluate((pt) => {
      const el = document.elementFromPoint(pt.x, pt.y);
      return el?.closest(".kn-tree-row")?.dataset.path ?? null;
    }, start);
    if (!under) {
      await sleep(200);
      continue;
    }

    let end;
    if (toText === "root") {
      const tree = await page.locator(".kn-tree").boundingBox();
      end = { x: tree.x + 80, y: tree.y + tree.height - 24 };
    } else {
      const box = await rowOf(page, toText).first().boundingBox();
      end = { x: box.x + 60, y: box.y + box.height / 2 };
    }

    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 24, start.y + 8, { steps: 4 });
    await page.waitForTimeout(120);
    const lifted = await page.evaluate(() => ({
      ghost: document.querySelector(".kn-drag-ghost")?.textContent ?? null,
      source: document.querySelectorAll(".kn-tree-row.is-drag-source").length,
    }));
    if (lifted.source !== 1) {
      // 没抓起来：多半是按下那一刻又被重刷换了行，松开重来一轮。
      await page.mouse.up();
      await sleep(250);
      continue;
    }

    await page.mouse.move(end.x, end.y, { steps: 10 });
    await page.waitForTimeout(160);
    const over = await page.evaluate(() => ({
      target: document.querySelector(".kn-tree-row.is-drop-target")?.dataset.path ?? null,
      root: document.querySelector(".kn-tree.is-drop-root") !== null,
    }));

    if (escape) {
      await page.keyboard.press("Escape");
      await page.mouse.up();
      await page.waitForTimeout(400);
      return { lifted, over, cancelled: true };
    }
    await page.mouse.up();
    await page.waitForTimeout(800);
    return { lifted, over, cancelled: false };
  }
  throw new Error(`拖拽「${fromText}」没能开始（文件树一直在重刷）`);
}

/** 右键 → 删除 → 在确认对话框里点「删除」。 */
async function deleteRow(page, rowText) {
  await rowOf(page, rowText).click({ button: "right" });
  await page.click('.kn-context-menu .kn-menu-item:has-text("删除")');
  await page.waitForSelector(".kn-dialog");
  await page.click(".kn-dialog .kn-btn.is-primary");
}

async function main() {
  if (!existsSync(exe)) {
    throw new Error(`找不到 ${exe}，先跑一次 pnpm tauri dev -- --no-default-features`);
  }
  if (!existsSync(sampleImage)) throw new Error(`找不到 ${sampleImage}`);

  // 清场：删掉旧的测试库和上次记住的库，保证每次都从欢迎页开始。
  await rm(vault, { recursive: true, force: true });
  await mkdir(vault, { recursive: true });
  await mkdir(reports, { recursive: true });
  await mkdir(path.dirname(settingsFile), { recursive: true });
  await writeFile(settingsFile, JSON.stringify({ lastVault: null, recent: [] }), "utf8");

  /* ── 第一次启动：建库 → 写笔记 → 贴图 → 文件操作 → 切主题 → 关窗 ── */
  const first = await launch();
  const page = first.page;
  let state = await getState(page);
  check("首次启动停在欢迎页", state.phase === "welcome", state.phase);
  const welcomeVisibility = await page.evaluate(
    () => getComputedStyle(document.querySelector(".kn-main")).visibility,
  );
  check("欢迎页上看不到底下的空编辑器", welcomeVisibility === "hidden", welcomeVisibility);
  await page.screenshot({ path: path.join(reports, "m1-welcome.png") });

  await page.evaluate((v) => window.__kn.openVaultAt(v), vault);
  await page.waitForFunction(() => window.__kn.getState().phase === "ready", null, {
    timeout: 15000,
  });
  state = await getState(page);
  check("打开库后进入主界面", same(state.vault, vault) && state.tabs.length === 0, state.vault);

  // 自定义标题栏：最大化、还原。
  await page.click('button[aria-label="最大化"]');
  const maxed = await waitFor(async () => (await getState(page)).maximized === true, 5000);
  check("点最大化后窗口铺满屏幕", maxed !== null);
  await page.click('button[aria-label="向下还原"]');
  const restored = await waitFor(async () => (await getState(page)).maximized === false, 5000);
  check("再点一次还原窗口", restored !== null);

  // 写作默认：文件树收起、文章目录在正文左边常显、右侧面板收起；空间坞独立常显。
  state = await getState(page);
  const defaultState =
    state.sidebarOpen === false &&
    !("sidebarPeek" in state) &&
    state.rightOpen === false &&
    state.rightPeek === false &&
    state.outlineOpen === true &&
    (await page.locator(".kn-sidebar").count()) === 0 &&
    (await page.locator(".kn-outline-rail").count()) === 1 &&
    (await page.locator(".kn-right").count()) === 0 &&
    (await page.locator(".kn-space-dock .kn-sidebar-dock").count()) === 1 &&
    (await page.locator(".kn-space-dock .kn-dock-dot").count()) === 3;
  check(
    "文件树默认收起、左侧大纲默认显示、右侧面板默认收起、空间坞独立常显",
    defaultState,
    `sidebar=${state.sidebarOpen} outline=${state.outlineOpen} right=${state.rightOpen}`,
  );
  const viewport = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
  const mainWidth = () =>
    page.evaluate(() => document.querySelector(".kn-main").getBoundingClientRect().width);
  const widthBefore = await mainWidth();
  await page.mouse.move(0, viewport.h / 2);
  await page.waitForTimeout(350);
  const afterLeftHover = await getState(page);
  const widthAfterLeftHover = await mainWidth();
  const dockAfterLeftHover = await page.locator(".kn-space-dock .kn-dock-dot").count();
  check(
    "鼠标蹭左边缘不再浮出文件树，正文不跳、空间坞仍在",
    afterLeftHover.sidebarOpen === false &&
      !("sidebarPeek" in afterLeftHover) &&
      (await page.locator(".kn-sidebar").count()) === 0 &&
      Math.abs(widthAfterLeftHover - widthBefore) < 1 &&
      dockAfterLeftHover === 3,
    `${widthBefore} → ${widthAfterLeftHover}，dock=${dockAfterLeftHover}`,
  );
  await page.screenshot({ path: path.join(reports, "m1-no-left-peek.png") });
  await page.mouse.move(viewport.w / 2, viewport.h / 2, { steps: 10 });
  await page.waitForTimeout(200);
  const leftStillHidden =
    (await getState(page)).sidebarOpen === false &&
    (await page.locator(".kn-sidebar").count()) === 0 &&
    (await page.locator(".kn-space-dock .kn-dock-dot").count()) === 3;
  check("鼠标移开后文件树仍收起，空间坞不跟着消失", leftStillHidden);

  await page.mouse.move(viewport.w - 1, viewport.h / 2);
  const rightPeeked = await waitFor(
    async () => (await page.locator(".kn-right-slot.is-peek").count()) === 1,
    5000,
  );
  check("鼠标蹭右边缘浮出右侧面板", rightPeeked !== null);
  await page.screenshot({ path: path.join(reports, "m1-peek-right.png") });
  await page.mouse.move(viewport.w / 2, viewport.h / 2, { steps: 10 });
  await waitFor(async () => (await getState(page)).rightPeek === false, 5000);

  // 标题栏按钮才是「固定展开」，会记住；后面用文件树建笔记，所以最后留展开。
  await page.click('button[aria-label="显示或隐藏侧栏"]');
  const expanded = await waitFor(async () => (await getState(page)).sidebarOpen === true, 5000);
  const dockWithTree = await page.locator(".kn-sidebar .kn-sidebar-dock").count();
  check("点展开按钮后文件树固定显示，空间坞不重复", expanded !== null && dockWithTree === 0);
  await page.click('button[aria-label="显示或隐藏侧栏"]');
  const collapsed = await waitFor(async () => (await getState(page)).sidebarOpen === false, 5000);
  await page.click('button[aria-label="显示或隐藏侧栏"]');
  const expandedAgain = await waitFor(async () => (await getState(page)).sidebarOpen === true, 5000);
  check("文件树可以收起再展开", collapsed !== null && expandedAgain !== null);

  // 没打开笔记时直接打字：应该新建一篇「未命名」并接管它。
  await page.click("#kn-editor .ProseMirror");
  await page.keyboard.type("直接开写");
  await page.waitForFunction(() => window.__kn.getState().tabs.length === 1, null, {
    timeout: 8000,
  });
  const untitledPath = (await getState(page)).tabs[0].path;
  const untitledDisk = await waitFor(async () => {
    try {
      const text = await readFile(untitledPath, "utf8");
      return text.includes("直接开写") ? text : null;
    } catch {
      return null;
    }
  });
  check(
    "没打开笔记时直接打字会新建「未命名」",
    untitledPath.endsWith("未命名.md") && untitledDisk !== null,
    untitledPath,
  );
  await page.keyboard.press("Control+w");
  await page.waitForFunction(() => window.__kn.getState().tabs.length === 0, null, {
    timeout: 5000,
  });
  const afterClose = await page.evaluate(() => window.__kn.getMarkdown());
  check("关掉当前文档后编辑器清空", afterClose.trim() === "", JSON.stringify(afterClose));

  // 新建笔记并写字。
  await spaceMenuClick(page, "新建笔记");
  await page.waitForSelector(".kn-tree-input");
  await page.keyboard.type("验收笔记");
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    () => {
      const s = window.__kn.getState();
      return s.tabs.length === 1 && s.active !== null && s.docPath === s.active;
    },
    null,
    { timeout: 10000 },
  );
  state = await getState(page);
  const notePath = state.tabs[0].path;
  check("新建笔记后打开成当前文档", notePath.endsWith("验收笔记.md"), notePath);
  check("新笔记文件已创建", existsSync(notePath), notePath);

  await page.click("#kn-editor .ProseMirror");
  await page.keyboard.type("# 验收笔记\n");
  await page.keyboard.type("第一段，带 **加粗** 和 `代码`。\n");
  await page.keyboard.type("- 列表一\n列表二\n");
  await page.keyboard.press("Enter");
  await page.keyboard.type("结尾段落。");

  const onDisk = await waitFor(async () => {
    try {
      const text = await readFile(notePath, "utf8");
      return text.includes("结尾段落") ? text : null;
    } catch {
      return null;
    }
  });
  const md = await page.evaluate(() => window.__kn.getMarkdown());
  check(
    "自动保存：磁盘内容与编辑器一致",
    onDisk !== null && onDisk === md,
    onDisk === null ? "磁盘上没等到内容" : `${md.length} 字符`,
  );
  check(
    "输入的 Markdown 被正确渲染并序列化",
    /^# 验收笔记$/m.test(md) &&
      md.includes("**加粗**") &&
      md.includes("`代码`") &&
      /^- 列表一$/m.test(md) &&
      /^- 列表二$/m.test(md) &&
      md.includes("结尾段落。"),
    JSON.stringify(md),
  );

  // 粘贴图片：合成一个带 PNG 文件的 paste 事件，编辑器自己的粘贴处理会接手。
  const png = await readFile(sampleImage);
  await page.keyboard.press("End");
  await page.evaluate((b64) => {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const file = new File([bytes], "shot.png", { type: "image/png" });
    const dt = new DataTransfer();
    dt.items.add(file);
    document
      .querySelector("#kn-editor .ProseMirror")
      .dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
      );
  }, png.toString("base64"));

  const assetName = await waitFor(async () => {
    const dir = path.join(path.dirname(notePath), "assets");
    if (!existsSync(dir)) return null;
    const names = (await readdir(dir)).filter((n) => /^image-\d{8}-\d{6}(-\d+)?\.png$/.test(n));
    return names.length === 1 ? names[0] : null;
  });
  check("粘贴的图片落盘到笔记旁的 assets/", assetName !== null, assetName ?? "没找到 image-*.png");

  const pasted = await readFirstImage(page);
  check(
    "粘贴的图片显示出来",
    pasted.naturalWidth > 0 && pasted.src.startsWith("assets/"),
    `${pasted.src} ${pasted.naturalWidth}px`,
  );

  const afterPaste = await waitFor(async () => {
    try {
      const text = await readFile(notePath, "utf8");
      return text.includes("assets/image-") ? text : null;
    } catch {
      return null;
    }
  });
  check(
    "图片以相对路径写进 Markdown",
    afterPaste !== null,
    afterPaste ? JSON.stringify(afterPaste.slice(-90)) : "磁盘上没有图片引用",
  );

  // ── 附件目录三档 + 图片路径的百分号转义（ArcMD attachmentdir.go:93-136 resolveDocAssetDest / :308-322 imagePathEscaper）──
  // 用一篇单独的临时笔记试，别往 验收笔记.md 里塞多余的图片引用（后面拖拽改写相对路径的用例按它算）。
  const attachNotePath = path.join(vault, "附件目录笔记.md");
  await writeFile(attachNotePath, "# 附件目录笔记\n\n", "utf8");
  const pastePngAgain = async () => {
    await page.keyboard.press("End");
    await page.evaluate((b64) => {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const file = new File([bytes], "shot.png", { type: "image/png" });
      const dt = new DataTransfer();
      dt.items.add(file);
      document
        .querySelector("#kn-editor .ProseMirror")
        .dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    }, png.toString("base64"));
  };
  const readAttachmentSettings = async () => JSON.parse(await readFile(settingsFile, "utf8")).attachmentDirs ?? {};
  const imgsInEditor = () =>
    page.evaluate(() =>
      [...document.querySelectorAll("#kn-editor img")].map((img) => ({
        src: img.dataset.knSrc ?? "",
        w: img.naturalWidth,
      })),
    );

  await spaceMenuClick(page, "刷新");
  const attachRow = rowOf(page, "附件目录笔记");
  await attachRow.waitFor({ state: "visible", timeout: 8000 });
  await attachRow.click();
  await page.waitForFunction(
    () => {
      const s = window.__kn.getState();
      return Boolean(s.active?.endsWith("附件目录笔记.md")) && s.docPath === s.active;
    },
    null,
    { timeout: 10000 },
  );
  await sleep(250);

  await page.evaluate((v) => window.__kn.setAttachmentDir(v, "assets-subdir"), vault);
  await sleep(300);
  const subdirState = await page.evaluate((v) => window.__kn.getState().attachmentDirs?.[v] ?? null, vault);
  const subdirSaved = (await readAttachmentSettings())[vault] ?? null;
  check(
    "附件目录设为 assets-subdir：写进 settings.attachmentDirs，状态里也读得到",
    subdirState === "assets-subdir" && subdirSaved === "assets-subdir",
    JSON.stringify({ subdirState, subdirSaved }),
  );

  await pastePngAgain();
  const subdirName = await waitFor(async () => {
    const dir = path.join(path.dirname(attachNotePath), "assets", "附件目录笔记");
    if (!existsSync(dir)) return null;
    const names = (await readdir(dir)).filter((n) => /^image-\d{8}-\d{6}(-\d+)?\.png$/.test(n));
    return names.length === 1 ? names[0] : null;
  });
  const subdirMd = await waitFor(async () => {
    const text = await readFile(attachNotePath, "utf8");
    return text.includes("assets/附件目录笔记/image-") ? text : null;
  });
  const subdirImgs = await waitFor(async () => {
    const imgs = await imgsInEditor();
    return imgs.some((img) => img.src === `assets/附件目录笔记/${subdirName}` && img.w > 0) ? imgs : null;
  });
  check(
    "assets-subdir：新图片写到 assets/附件目录笔记/，Markdown 引用 assets/附件目录笔记/image-…，编辑器里的图也显示",
    subdirName !== null && subdirMd !== null && subdirImgs !== null,
    JSON.stringify({ subdirName, hasMd: subdirMd !== null, imgs: subdirImgs?.map((img) => img.src) ?? [] }),
  );

  await page.evaluate((v) => window.__kn.setAttachmentDir(v, "per-doc"), vault);
  await sleep(300);
  await pastePngAgain();
  const perDocName = await waitFor(async () => {
    const dir = path.join(path.dirname(attachNotePath), "附件目录笔记.assets");
    if (!existsSync(dir)) return null;
    const names = (await readdir(dir)).filter((n) => /^image-\d{8}-\d{6}(-\d+)?\.png$/.test(n));
    return names.length === 1 ? names[0] : null;
  });
  const perDocMd = await waitFor(async () => {
    const text = await readFile(attachNotePath, "utf8");
    return text.includes("附件目录笔记.assets/image-") ? text : null;
  });
  check(
    "per-doc：新图片写到同名的 附件目录笔记.assets/，Markdown 引用 附件目录笔记.assets/image-…",
    perDocName !== null && perDocMd !== null,
    JSON.stringify({ perDocName, hasMd: perDocMd !== null }),
  );

  // 带空格的笔记名：写进 Markdown 的相对路径把空格转成 %20，读回时 decodeImagePath 解回来。
  const spacedPath = path.join(vault, "带 空格.md");
  await writeFile(spacedPath, "# 带 空格\n\n", "utf8");
  await page.evaluate((v) => window.__kn.setAttachmentDir(v, "assets-subdir"), vault);
  await spaceMenuClick(page, "刷新");
  const spacedRow = rowOf(page, "带 空格");
  await spacedRow.waitFor({ state: "visible", timeout: 8000 });
  await spacedRow.click();
  await page.waitForFunction(
    () => {
      const s = window.__kn.getState();
      return Boolean(s.active?.endsWith("带 空格.md")) && s.docPath === s.active;
    },
    null,
    { timeout: 10000 },
  );
  await sleep(250);
  await pastePngAgain();
  const spacedName = await waitFor(async () => {
    const dir = path.join(vault, "assets", "带 空格");
    if (!existsSync(dir)) return null;
    const names = (await readdir(dir)).filter((n) => /^image-\d{8}-\d{6}(-\d+)?\.png$/.test(n));
    return names.length === 1 ? names[0] : null;
  });
  const spacedMd = await waitFor(async () => {
    const text = await readFile(spacedPath, "utf8");
    return text.includes("assets/带%20空格/image-") ? text : null;
  });
  const spacedImgs = await waitFor(async () => {
    const imgs = await imgsInEditor();
    return imgs.some((img) => img.src === `assets/带%20空格/${spacedName}` && img.w > 0) ? imgs : null;
  });
  check(
    "带空格的笔记名：图片落在 assets/带 空格/，Markdown 里转义成 assets/带%20空格/image-…，编辑器读回并显示",
    spacedName !== null && spacedMd !== null && spacedImgs !== null,
    JSON.stringify({ spacedName, hasMd: spacedMd !== null, imgs: spacedImgs?.map((img) => img.src) ?? [] }),
  );

  await page.evaluate((v) => window.__kn.setAttachmentDir(v, "assets"), vault);
  await sleep(300);
  const resetDirs = await page.evaluate(() => window.__kn.getState().attachmentDirs ?? {});
  const resetSaved = (await readAttachmentSettings())[vault] ?? null;
  check(
    "附件目录设回默认 assets：该库的覆盖删掉（不写进 settings、状态里也没有这个键）",
    !(vault in resetDirs) && resetSaved === null,
    JSON.stringify({ resetDirs, resetSaved }),
  );

  // 带空格的笔记验收完之后活动文档还是「带 空格.md」，先切回附件目录笔记，后面的粘贴才会写进它的同级 图片/。
  await page.evaluate((p) => window.__kn.openFile(p), attachNotePath);
  await page.waitForFunction(
    () => {
      const s = window.__kn.getState();
      return Boolean(s.active?.endsWith("附件目录笔记.md")) && s.docPath === s.active;
    },
    null,
    { timeout: 10000 },
  );
  await sleep(250);

  // ── 自定义默认附件目录名（ArcMD attachmentdir.go:458-522 openAssetsDirNameModal / space.go:171-188 CleanAssetsDirName）──
  await spaceMenuClick(page, "附件目录");
  await page.locator('.kn-menu-subitems[aria-label="附件目录"] .kn-menu-item', { hasText: "自定义默认目录名…" }).first().click();
  await page.waitForSelector(".kn-assetsname", { timeout: 3000 });
  await page.waitForTimeout(250);
  const assetsNameInitial = await page.evaluate(() => {
    const el = document.querySelector(".kn-assetsname");
    return el
      ? {
          title: document.querySelector("#kn-assetsname-title")?.textContent?.trim() ?? "",
          value: el.querySelector('input[type="text"]')?.value ?? "",
          placeholder: el.querySelector('input[type="text"]')?.getAttribute("placeholder") ?? "",
        }
      : null;
  });
  await page.fill(".kn-assetsname input[type=text]", "a/b");
  await page.waitForTimeout(120);
  const assetsNameInvalid = await page.evaluate(() => ({
    error: document.querySelector(".kn-assetsname-error")?.textContent?.trim() ?? "",
    disabled: document.querySelector(".kn-assetsname .kn-dialog-actions .is-primary")?.hasAttribute("disabled") ?? null,
  }));
  await page.fill(".kn-assetsname input[type=text]", "图片");
  await page.waitForTimeout(120);
  await page.click(".kn-assetsname .kn-dialog-actions .is-primary");
  await page.waitForFunction(() => document.querySelector(".kn-assetsname") === null, null, { timeout: 3000 });
  await sleep(250);
  const assetsNameState = await page.evaluate((v) => window.__kn.getState().attachmentNames?.[v] ?? null, vault);
  const assetsNameSaved = (JSON.parse(await readFile(settingsFile, "utf8")).attachmentNames ?? {})[vault] ?? null;
  check(
    "自定义默认附件目录名（ArcMD attachmentdir.go:458-522）：空间菜单 附件目录 → 自定义默认目录名… 打开对话框（初始值空、placeholder assets）；输入 a/b 显示校验错误并禁用确定；填 图片 确定后 state 与 settings.attachmentNames 都是 图片",
    assetsNameInitial?.title === "自定义默认附件目录名" &&
      assetsNameInitial.value === "" &&
      assetsNameInitial.placeholder === "assets" &&
      assetsNameInvalid.error !== "" &&
      assetsNameInvalid.disabled === true &&
      assetsNameState === "图片" &&
      assetsNameSaved === "图片",
    JSON.stringify({ assetsNameInitial, assetsNameInvalid, assetsNameState, assetsNameSaved }),
  );

  await pastePngAgain();
  const namedName = await waitFor(async () => {
    const dir = path.join(path.dirname(attachNotePath), "图片");
    if (!existsSync(dir)) return null;
    const names = (await readdir(dir)).filter((n) => /^image-\d{8}-\d{6}(-\d+)?\.png$/.test(n));
    return names.length === 1 ? names[0] : null;
  });
  const namedMd = await waitFor(async () => {
    const text = await readFile(attachNotePath, "utf8");
    return text.includes("图片/image-") ? text : null;
  });
  const namedImgs = await waitFor(async () => {
    const imgs = await imgsInEditor();
    return imgs.some((img) => img.src === `图片/${namedName}` && img.w > 0) ? imgs : null;
  });
  check(
    "自定义默认附件目录名生效：新图片写到文档旁的 图片/（不再写 assets/），Markdown 引用 图片/image-…，编辑器里也显示",
    namedName !== null && namedMd !== null && namedImgs !== null,
    JSON.stringify({ namedName, hasMd: namedMd !== null, imgs: namedImgs?.map((img) => img.src) ?? [] }),
  );

  await spaceMenuClick(page, "附件目录");
  await page.locator('.kn-menu-subitems[aria-label="附件目录"] .kn-menu-item', { hasText: "自定义默认目录名…" }).first().click();
  await page.waitForSelector(".kn-assetsname", { timeout: 3000 });
  await page.waitForTimeout(250);
  const assetsNameReopen = await page.evaluate(() => document.querySelector(".kn-assetsname input[type=text]")?.value ?? null);
  await page.locator(".kn-assetsname .kn-assetsname-reset").click();
  await page.waitForFunction(() => document.querySelector(".kn-assetsname") === null, null, { timeout: 3000 });
  await sleep(250);
  const assetsNameReset = await page.evaluate((v) => ({
    hasKey: Boolean(window.__kn.getState().attachmentNames?.[v]),
    toast: document.querySelector(".kn-toast")?.textContent?.trim() ?? "",
  }), vault);
  const assetsNameResetSaved = (JSON.parse(await readFile(settingsFile, "utf8")).attachmentNames ?? {})[vault] ?? null;
  check(
    "自定义默认附件目录名：重开对话框回显 图片；点「恢复默认」后该库在 settings.attachmentNames 里的键删掉（回 assets），toast 提示「默认附件目录名已设为「assets」。」",
    assetsNameReopen === "图片" &&
      assetsNameReset.hasKey === false &&
      assetsNameResetSaved === null &&
      assetsNameReset.toast.includes("默认附件目录名已设为「assets」。"),
    JSON.stringify({ assetsNameReopen, assetsNameReset, assetsNameResetSaved }),
  );

  // 收尾：关掉两篇临时笔记的标签页，删掉这几步造出来、会跟后面按文字找行撞名的目录，再刷新文件树。
  await page.keyboard.press("Control+w");
  await page.waitForFunction(() => window.__kn.getState().tabs.length === 2, null, { timeout: 8000 });
  await page.keyboard.press("Control+w");
  await page.waitForFunction(() => window.__kn.getState().tabs.length === 1, null, { timeout: 8000 });
  await rm(path.join(vault, "assets", "附件目录笔记"), { recursive: true, force: true });
  await rm(path.join(vault, "附件目录笔记.assets"), { recursive: true, force: true });
  await rm(path.join(vault, "assets", "带 空格"), { recursive: true, force: true });
  await rm(path.join(vault, "图片"), { recursive: true, force: true });
  await rm(attachNotePath, { force: true });
  await rm(spacedPath, { force: true });
  await spaceMenuClick(page, "刷新");
  await sleep(200);

  // 第二篇笔记直接写在磁盘上：验证刷新、相对路径图片、wikilink 和 frontmatter。
  const relNote = path.join(vault, "相对路径图片.md");
  await mkdir(path.join(vault, "assets"), { recursive: true });
  await copyFile(sampleImage, path.join(vault, "assets", "example.png"));
  await writeFile(
    relNote,
    "---\ntitle: 相对路径图片\ntags: [验收]\n---\n\n# 相对路径图片\n\n![例图](assets/example.png)\n\n链接到 [[验收笔记]]。\n",
    "utf8",
  );

  await spaceMenuClick(page, "刷新");
  const row = rowOf(page, "相对路径图片");
  await row.waitFor({ state: "visible", timeout: 8000 });
  await row.click();
  await page.waitForFunction(
    () => {
      const s = window.__kn.getState();
      return Boolean(s.active?.endsWith("相对路径图片.md")) && s.docPath === s.active;
    },
    null,
    { timeout: 10000 },
  );

  const view = await page.evaluate(() => ({
    link: document.querySelector("#kn-editor .kn-wikilink")?.textContent ?? null,
    frontmatter: document.querySelector("#kn-editor .kn-frontmatter")?.textContent ?? null,
  }));
  const relImage = await readFirstImage(page);
  check(
    "文档相对路径的图片能显示",
    relImage.naturalWidth > 0 && relImage.src === "assets/example.png",
    `${relImage.src} ${relImage.naturalWidth}px`,
  );
  check("[[wikilink]] 渲染成双链", view.link === "验收笔记", String(view.link));
  check("frontmatter 被识别", Boolean(view.frontmatter?.includes("title")), String(view.frontmatter));

  // Mermaid：默认显示图（不是源码）、按钮能切回源码、语法错误给人话而不是 mermaid 那串文法。
  // 引擎是动态 import 的，所以第一张图要等 chunk 下载完，超时给得宽一点。
  const mermaidNote = path.join(vault, "Mermaid 图表.md");
  await writeFile(
    mermaidNote,
    [
      "# Mermaid 图表",
      "",
      "```mermaid",
      "graph TD",
      "  A[写作] --> B{要画图吗}",
      "  B -- 是 --> C[画流程图]",
      "```",
      "",
      "```mermaid",
      "graph TD",
      "  A[括号没写完 --> B[结束]",
      "```",
      "",
    ].join("\n"),
    "utf8",
  );

  await spaceMenuClick(page, "刷新");
  const mermaidRow = rowOf(page, "Mermaid 图表");
  await mermaidRow.waitFor({ state: "visible", timeout: 8000 });
  await mermaidRow.click();
  await page.waitForFunction(
    () => {
      const s = window.__kn.getState();
      return Boolean(s.active?.endsWith("Mermaid 图表.md")) && s.docPath === s.active;
    },
    null,
    { timeout: 10000 },
  );

  const mermaidSvg = await waitFor(
    () =>
      page.evaluate(() => {
        const svg = document.querySelector("#kn-editor .kn-mermaid svg");
        if (!svg) return null;
        const box = svg.getBoundingClientRect();
        return box.width > 0 && box.height > 0
          ? `${Math.round(box.width)}×${Math.round(box.height)}px`
          : null;
      }),
    20000,
  );
  check("Mermaid 代码块默认直接显示图", mermaidSvg !== null, mermaidSvg ?? "没等到 .kn-mermaid svg");
  await page.screenshot({ path: path.join(reports, "m1-mermaid.png") });

  const mermaidError = await waitFor(
    () =>
      page.evaluate(() => {
        const box = document.querySelector("#kn-editor .kn-mermaid.is-error");
        return box ? box.textContent.trim() : null;
      }),
    8000,
  );
  check(
    "Mermaid 语法错误显示中文提示",
    Boolean(mermaidError?.includes("Mermaid 语法有问题")) && !mermaidError.includes("Expecting"),
    mermaidError ? mermaidError.replace(/\s+/g, " ").slice(0, 70) : "没有 .kn-mermaid.is-error",
  );

  // 切回源码：按钮把「只看图」关掉之后，codemirror-host 就不再带 hidden。
  await page.locator("#kn-editor .milkdown-code-block").first().hover();
  await page.locator("#kn-editor .preview-toggle-button").first().click();
  const mermaidSource = await waitFor(
    () =>
      page.evaluate(() => {
        const host = document.querySelector("#kn-editor .codemirror-host");
        if (!host || host.classList.contains("hidden")) return null;
        const text = host.textContent.trim().replace(/\s+/g, " ");
        return text.includes("graph TD") ? text.slice(0, 40) : null;
      }),
    8000,
  );
  check("点代码块按钮能切回 Mermaid 源码", mermaidSource !== null, mermaidSource ?? "源码没出现");
  await page.locator("#kn-editor .preview-toggle-button").first().click();
  const mermaidBack = await waitFor(
    () =>
      page.evaluate(
        () =>
          document.querySelector("#kn-editor .codemirror-host")?.classList.contains("hidden") ?? null,
      ),
    8000,
  );
  check("再点一次回到图", mermaidBack === true, String(mermaidBack));

  // 收尾：这次检查多开了一篇笔记，把它的标签页关掉、活动笔记换回第二篇，
  // 后面「工作区状态」「删除正在编辑的笔记」几步的前提才是原来那样。
  await page.keyboard.press("Control+w");
  await page.waitForFunction(() => window.__kn.getState().tabs.length === 2, null, {
    timeout: 8000,
  });
  await page.evaluate((p) => window.__kn.openFile(p), path.join(vault, "相对路径图片.md"));
  await page.waitForFunction(
    () => {
      const s = window.__kn.getState();
      return Boolean(s.active?.endsWith("相对路径图片.md")) && s.docPath === s.active;
    },
    null,
    { timeout: 8000 },
  );

  // 新建文件夹。
  await spaceMenuClick(page, "新建文件夹");
  await page.waitForSelector(".kn-tree-input");
  await page.keyboard.type("归档");
  await page.keyboard.press("Enter");
  const folderPath = path.join(vault, "归档");
  const folderCreated = await waitFor(() => existsSync(folderPath));
  check("新建文件夹", folderCreated !== null, folderPath);

  // 先点选文件夹，再点空间菜单的「新建笔记」：新笔记要建在这个文件夹里，而不是库根。
  await rowOf(page, "归档").click();
  await sleep(200);
  await spaceMenuClick(page, "新建笔记");
  await page.waitForSelector(".kn-tree-input");
  await page.keyboard.type("归档里的笔记");
  await page.keyboard.press("Enter");
  const inFolderPath = path.join(folderPath, "归档里的笔记.md");
  const inFolderCreated = await waitFor(() => existsSync(inFolderPath));
  check(
    "选中文件夹后点新建笔记，笔记建在选中的文件夹里",
    inFolderCreated !== null && !existsSync(path.join(vault, "归档里的笔记.md")),
    inFolderPath,
  );
  // 选中文件夹里的一篇笔记再点新建：建在它旁边（同一个文件夹），不是库根。
  // 上一步刚点选了文件夹，这里接着点它里面的笔记 —— 正好测「选中项换了按钮跟着变」。
  await rowOf(page, "归档里的笔记").click();
  await sleep(200);
  await spaceMenuClick(page, "新建文件夹");
  await page.waitForSelector(".kn-tree-input");
  await page.keyboard.type("旁边");
  await page.keyboard.press("Enter");
  const besidePath = path.join(folderPath, "旁边");
  const besideCreated = await waitFor(() => existsSync(besidePath));
  // 新建是异步的：库根那边给它一点时间，确认没有多出一份。
  const strayAtRoot = await waitFor(() => existsSync(path.join(vault, "旁边")), 800);
  check(
    "选中的笔记在文件夹里时，新建文件夹建在它旁边",
    besideCreated !== null && strayAtRoot === null,
    besidePath,
  );
  await deleteRow(page, "旁边");
  await waitFor(() => !existsSync(besidePath));
  // 收尾：把这一轮临时建的笔记也删掉，后面的拖拽用例仍以「验收笔记」为准。
  await deleteRow(page, "归档里的笔记");
  await waitFor(() => !existsSync(inFolderPath));
  // 根目录的笔记：选它之后新建，落在库根（和它同一层）。
  await rowOf(page, "验收笔记").click();
  await sleep(200);
  await spaceMenuClick(page, "新建文件夹");
  await page.waitForSelector(".kn-tree-input");
  await page.keyboard.type("根边");
  await page.keyboard.press("Enter");
  const rootBeside = path.join(vault, "根边");
  check(
    "选中的笔记在库根时，新建文件夹落在库根",
    (await waitFor(() => existsSync(rootBeside))) !== null,
    rootBeside,
  );
  await deleteRow(page, "根边");
  await waitFor(() => !existsSync(rootBeside));

  /* ── 拖拽移动 ── */

  // 笔记拖进文件夹：文件、标签页、活动文档都要跟着走。
  const movedIn = await dragRow(page, "验收笔记", "归档");
  const movedPath = path.join(folderPath, "验收笔记.md");
  const inFolder = await waitFor(() => existsSync(movedPath) && !existsSync(notePath));
  // 文件系统先动、store 后跟，别在两者之间取样。
  await page
    .waitForFunction(
      (want) => window.__kn.getState().tabs.some((t) => t.path === want),
      movedPath,
      { timeout: 5000 },
    )
    .catch(() => undefined);
  state = await getState(page);
  check(
    "拖拽把笔记移进文件夹：文件搬家，标签页跟着换路径",
    inFolder !== null &&
      state.tabs.some((t) => same(t.path, movedPath)) &&
      !state.tabs.some((t) => same(t.path, notePath)),
    `${state.active} / ${state.tabs.map((t) => t.path).join(" / ")}`,
  );
  check(
    "拖动时有拖影和源行标记，悬停的文件夹高亮",
    movedIn.lifted.ghost?.includes("验收笔记") === true &&
      movedIn.lifted.source === 1 &&
      same(movedIn.over.target ?? "", folderPath),
    `拖影=${movedIn.lifted.ghost} 源=${movedIn.lifted.source} 目标=${movedIn.over.target}`,
  );

  // 正文里的相对图片路径改成指向原位置，否则搬走后图片会裂。
  const relocated = await waitFor(async () => {
    try {
      const text = await readFile(movedPath, "utf8");
      return text.includes("../assets/") ? text : null;
    } catch {
      return null;
    }
  });
  check(
    "搬走的笔记把相对图片路径改成 ../assets/",
    relocated !== null,
    relocated?.match(/!\[[^\]]*\]\(([^)]+)\)/)?.[1] ?? "没找到改过的路径",
  );

  // 切到搬走的笔记继续打字：自动保存要写到新路径。
  await page.evaluate((p) => window.__kn.openFile(p), movedPath);
  await page.waitForFunction(
    (want) => window.__kn.getState().docPath === want,
    movedPath,
    { timeout: 10000 },
  );
  await page.focus("#kn-editor .ProseMirror");
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" 移动后补充");
  const savedAfterMove = await waitFor(async () => {
    try {
      const text = await readFile(movedPath, "utf8");
      return text.includes("移动后补充") ? text : null;
    } catch {
      return null;
    }
  });
  check(
    "移动后的自动保存写到新路径，旧路径没有复活",
    savedAfterMove !== null && !existsSync(notePath),
    movedPath,
  );

  // 拖到另一篇笔记上 = 移到它所在的目录（这里是库根），树显示库根高亮。
  const movedBack = await dragRow(page, "验收笔记", "相对路径图片");
  const backHome = await waitFor(() => existsSync(notePath) && !existsSync(movedPath));
  await page
    .waitForFunction(
      (want) => window.__kn.getState().tabs.some((t) => t.path === want),
      notePath,
      { timeout: 5000 },
    )
    .catch(() => undefined);
  state = await getState(page);
  check(
    "拖到笔记行 = 移到它所在的目录",
    backHome !== null &&
      state.tabs.some((t) => same(t.path, notePath)) &&
      !state.tabs.some((t) => same(t.path, movedPath)),
    state.tabs.map((t) => t.path).join(" / "),
  );
  check("拖到库根的笔记上时，树显示库根高亮", movedBack.over.root === true);

  const homeLinks = await waitFor(async () => {
    try {
      const text = await readFile(notePath, "utf8");
      return text.includes("(assets/") ? text : null;
    } catch {
      return null;
    }
  });
  check("搬回来之后图片路径也改回 assets/", homeLinks !== null);

  // 拖回原处（同一个目录）不算有效目标：不高亮、也不移动。
  const noop = await dragRow(page, "验收笔记", "相对路径图片");
  check(
    "拖到当前所在的目录不算有效目标",
    noop.over.target === null && noop.over.root === false && existsSync(notePath),
    `目标=${noop.over.target} 根=${noop.over.root}`,
  );

  // 拖动中按 Esc：取消，什么都不动。
  await dragRow(page, "验收笔记", "归档", { escape: true });
  check(
    "拖动中按 Esc 取消，不会移动",
    existsSync(notePath) && !existsSync(movedPath),
    notePath,
  );

  // 文件夹放进它自己里面：直接走 API，界面本来就不会高亮这种目标。
  const selfMove = await page.evaluate((p) => window.__kn.moveNode(p, p), folderPath);
  check(
    "不能把文件夹移到它自己里面",
    selfMove === false && existsSync(folderPath),
    String(selfMove),
  );

  // 重命名正在编辑的笔记：文件、标签页都要跟着改名，之后的保存要写到新路径。
  await page.evaluate((p) => window.__kn.openFile(p), notePath);
  await page.waitForFunction(
    () => {
      const s = window.__kn.getState();
      return Boolean(s.active?.endsWith("验收笔记.md")) && s.docPath === s.active;
    },
    null,
    { timeout: 10000 },
  );
  const renamedPath = path.join(vault, "改名笔记.md");
  await renameRow(page, "验收笔记", "改名笔记");
  const renamed = await waitFor(() => existsSync(renamedPath) && !existsSync(notePath));
  await page
    .waitForFunction((want) => window.__kn.getState().active === want, renamedPath, {
      timeout: 5000,
    })
    .catch(() => undefined);
  state = await getState(page);
  check(
    "重命名正在编辑的笔记：文件和标签页一起改名",
    renamed !== null &&
      same(state.active, renamedPath) &&
      state.tabs.some((t) => same(t.path, renamedPath)),
    `${state.active} / ${state.tabs.map((t) => t.title).join(" / ")} / renamed=${renamed !== null} old=${existsSync(notePath)} new=${existsSync(renamedPath)}`,
  );
  await page.waitForFunction(() => {
    const s = window.__kn.getState();
    return s.docPath === s.active;
  });
  await page.focus("#kn-editor .ProseMirror");
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" 改名后补充");
  const savedToNew = await waitFor(async () => {
    try {
      const text = await readFile(renamedPath, "utf8");
      return text.includes("改名后补充") ? text : null;
    } catch {
      return null;
    }
  });
  check(
    "改名后的自动保存写到新路径，旧文件没有复活",
    savedToNew !== null && !existsSync(notePath),
    renamedPath,
  );
  await renameRow(page, "改名笔记", "验收笔记");
  const renamedBack = await waitFor(() => existsSync(notePath) && !existsSync(renamedPath));
  check("再改回原名", renamedBack !== null, notePath);

  // 删除没打开的笔记和刚建的文件夹。
  await deleteRow(page, "未命名");
  const untitledGone = await waitFor(() => !existsSync(untitledPath));
  check("删除没打开的笔记", untitledGone !== null, untitledPath);
  await deleteRow(page, "归档");
  const folderGone = await waitFor(() => !existsSync(folderPath));
  check("删除文件夹", folderGone !== null, folderPath);

  // ── 在所有文档中查找和替换（ArcMD internal/app/replace.go replaceFold / replaceAllDialog）──
  // 用两篇单独的临时笔记试：不污染已有笔记，后面「重开后内容与磁盘一致」也不受影响。
  const replaceA = path.join(vault, "替换甲.md");
  const replaceB = path.join(vault, "替换乙.md");
  const replaceAStart = "# 替换甲\n\n这里的 QUARTZ 是石英。还有 quartz 小写，以及 Quartz 首字母大写。\n";
  const replaceBStart = "# 替换乙\n\n替换乙里也有 quartz。只剩一处 Quartz。\n";
  await writeFile(replaceA, replaceAStart, "utf8");
  await writeFile(replaceB, replaceBStart, "utf8");
  await spaceMenuClick(page, "刷新");
  await sleep(400);
  const tabsBeforeReplace = (await getState(page)).tabs.length;
  await page.evaluate((p) => window.__kn.openFile(p), replaceA);
  await page.waitForFunction(
    ([n]) =>
      Boolean(window.__kn.getState().active?.endsWith("替换甲.md")) &&
      window.__kn.getState().tabs.length === n,
    [tabsBeforeReplace + 1],
    { timeout: 10000 },
  );
  await page.waitForFunction(
    () => (window.__kn.getMarkdown() ?? "").includes("QUARTZ"),
    null,
    { timeout: 8000 },
  );
  // 等索引收录这两篇（搜索走索引，不然刚写到磁盘的笔记查不到）。
  await page
    .waitForFunction(
      () =>
        ["替换甲.md", "替换乙.md"].every((name) =>
          window.__kn.getState().notes.some((n) => n.path.endsWith(name)),
        ),
      null,
      { timeout: 8000 },
    )
    .catch(() => {});

  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await page.keyboard.press("Control+Shift+R");
  await page.waitForSelector(".kn-replaceall", { timeout: 5000 }).catch(() => {});
  const replaceOpen = await page.evaluate(() => {
    const el = document.querySelector(".kn-replaceall");
    if (!el) return null;
    return {
      title: el.querySelector(".kn-replaceall-title")?.textContent?.trim() ?? "",
      placeholder: el.querySelector(".kn-replaceall-find")?.getAttribute("placeholder") ?? "",
      withPlaceholder: el.querySelector(".kn-replaceall-with")?.getAttribute("placeholder") ?? "",
      hint: el.querySelector(".kn-replaceall-hint")?.textContent?.trim() ?? "",
      disabled: Boolean(el.querySelector(".kn-replaceall-go")?.disabled),
      focused: document.activeElement === el.querySelector(".kn-replaceall-find"),
    };
  });
  check(
    "Ctrl+Shift+R 打开「在所有文档中查找和替换」：标题、两个输入框的提示语，空查询时给出提示并禁用「全部替换」",
    replaceOpen !== null &&
      replaceOpen.title === "在所有文档中查找和替换" &&
      replaceOpen.placeholder === "要查找的文字（不区分大小写）" &&
      replaceOpen.withPlaceholder === "替换为（留空即删除）" &&
      replaceOpen.hint === "输入至少两个字符（或一个汉字）开始查找。" &&
      replaceOpen.disabled === true &&
      replaceOpen.focused === true,
    JSON.stringify(replaceOpen),
  );

  await page.fill(".kn-replaceall-find", "quartz");
  await page
    .waitForFunction(() => document.querySelectorAll(".kn-replace-hit").length === 2, null, {
      timeout: 6000,
    })
    .catch(() => {});
  const replaceHits = await page.evaluate(() => {
    const el = document.querySelector(".kn-replaceall");
    if (!el) return null;
    return {
      hits: [...el.querySelectorAll(".kn-replace-hit")].map((row) => ({
        title: row.querySelector(".kn-replace-hit-title")?.textContent?.trim() ?? "",
        count: row.querySelector(".kn-replace-hit-count")?.textContent?.trim() ?? "",
        snippet: row.querySelector(".kn-replace-hit-snippet")?.textContent?.trim() ?? "",
      })),
      summary: el.querySelector(".kn-replaceall-summary")?.textContent?.trim() ?? "",
      disabled: Boolean(el.querySelector(".kn-replaceall-go")?.disabled),
      marks: el.querySelectorAll(".kn-replace-hit-snippet mark").length,
    };
  });
  check(
    "查找 quartz（不区分大小写）：列出两篇文档，共 5 处（替换甲 3 处、替换乙 2 处），摘要「2 篇文档，共 5 处」，「全部替换」可用",
    replaceHits !== null &&
      replaceHits.hits.length === 2 &&
      replaceHits.hits.map((row) => row.count).sort().join("|") === "2 处|3 处" &&
      replaceHits.summary === "2 篇文档，共 5 处" &&
      replaceHits.disabled === false &&
      replaceHits.marks >= 2,
    JSON.stringify(replaceHits),
  );

  await page.fill(".kn-replaceall-with", "石英");
  await page.locator(".kn-replaceall .kn-replaceall-go").click();
  await page.waitForFunction(() => document.querySelector(".kn-replaceall") === null, null, {
    timeout: 8000,
  });
  await sleep(400);
  const replaceAfterA = await readFile(replaceA, "utf8");
  const replaceAfterB = await readFile(replaceB, "utf8");
  const replaceAfterMd = await page.evaluate(() => window.__kn.getMarkdown() ?? "");
  const replaceAfterToast = await page.evaluate(() => ({
    text: document.querySelector(".kn-toast")?.textContent?.trim() ?? "",
    action: document.querySelector(".kn-toast-action")?.textContent?.trim() ?? "",
  }));
  check(
    "全部替换：两篇磁盘正文里的 quartz（不分大小写）都换成「石英」；当前打开的编辑器同步更新；toast「已在 2 篇文档中替换 5 处」带「撤销」",
    replaceAfterA.includes("这里的 石英 是石英。还有 石英 小写，以及 石英 首字母大写。") &&
      !replaceAfterA.toLowerCase().includes("quartz") &&
      replaceAfterB.includes("替换乙里也有 石英。只剩一处 石英。") &&
      replaceAfterMd.trim() === replaceAfterA.trim() &&
      replaceAfterToast.text.includes("已在 2 篇文档中替换 5 处") &&
      replaceAfterToast.action === "撤销",
    JSON.stringify({ replaceAfterToast, a: replaceAfterA }),
  );

  await page.locator(".kn-toast-action").click();
  await page
    .waitForFunction(
      () => (document.querySelector(".kn-toast")?.textContent ?? "").includes("已撤销"),
      null,
      { timeout: 8000 },
    )
    .catch(() => {});
  await sleep(400);
  const undoReplaceA = await readFile(replaceA, "utf8");
  const undoReplaceB = await readFile(replaceB, "utf8");
  const undoReplaceMd = await page.evaluate(() => window.__kn.getMarkdown() ?? "");
  const undoReplaceToast = await page.evaluate(
    () => document.querySelector(".kn-toast")?.textContent?.trim() ?? "",
  );
  check(
    "toast 的「撤销」把两篇文档恢复原样（大小写也回来），编辑器同步，再提示「已撤销：2 篇文档恢复原样。」",
    undoReplaceA.trim() === replaceAStart.trim() &&
      undoReplaceB.trim() === replaceBStart.trim() &&
      undoReplaceMd.trim() === replaceAStart.trim() &&
      undoReplaceToast.includes("已撤销：2 篇文档恢复原样。"),
    JSON.stringify({ undoReplaceToast, a: undoReplaceA }),
  );

  // 查不到：给一句人话，按钮禁用；Esc 能关掉。
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await page.keyboard.press("Control+Shift+R");
  await page.waitForSelector(".kn-replaceall", { timeout: 5000 });
  await page.fill(".kn-replaceall-find", "不存在的词");
  await page.waitForFunction(
    () =>
      (document.querySelector(".kn-replaceall-hint")?.textContent ?? "").includes("没有找到"),
    null,
    { timeout: 6000 },
  ).catch(() => {});
  const replaceMiss = await page.evaluate(() => {
    const el = document.querySelector(".kn-replaceall");
    if (!el) return null;
    return {
      hint: el.querySelector(".kn-replaceall-hint")?.textContent?.trim() ?? "",
      disabled: Boolean(el.querySelector(".kn-replaceall-go")?.disabled),
    };
  });
  await page.keyboard.press("Escape");
  const replaceClosed = await page
    .waitForFunction(() => document.querySelector(".kn-replaceall") === null, null, { timeout: 3000 })
    .then(() => true)
    .catch(() => false);
  check(
    "查不到时提示「没有找到「不存在的词」。」、全部替换禁用；Esc 关掉对话框",
    replaceMiss !== null &&
      replaceMiss.hint === "没有找到「不存在的词」。" &&
      replaceMiss.disabled === true &&
      replaceClosed,
    JSON.stringify({ replaceMiss, replaceClosed }),
  );

  // 收尾：关掉临时标签页，删掉这两篇临时笔记，刷新文件树。
  await page.keyboard.press("Control+w");
  await page.waitForFunction((n) => window.__kn.getState().tabs.length === n, tabsBeforeReplace, {
    timeout: 8000,
  });
  await rm(replaceA, { force: true });
  await rm(replaceB, { force: true });
  await spaceMenuClick(page, "刷新");
  await sleep(250);

  // 回到第二篇笔记，截浅色和深色两张图。
  await page.evaluate((p) => window.__kn.openFile(p), path.join(vault, "相对路径图片.md"));
  await page.waitForFunction(
    () => {
      const s = window.__kn.getState();
      return Boolean(s.active?.endsWith("相对路径图片.md")) && s.docPath === s.active;
    },
    null,
    { timeout: 10000 },
  );
  await page.screenshot({ path: path.join(reports, "m1-main-light.png") });
  // 默认空间主题「天光」开着太阳周期，界面明暗按太阳走（ArcMD 的 Sun Paper）；
  // 要验「跟随系统」得先把太阳周期关掉。
  await page.evaluate(() => window.__kn.setSpace({ colors: [], timeGradient: false }));
  await sleep(200);
  await page.emulateMedia({ colorScheme: "dark" });
  await sleep(400);
  state = await getState(page);
  check("关掉太阳周期后，系统切到深色界面跟着变", state.dark === true, `dark=${state.dark}`);
  await page.screenshot({ path: path.join(reports, "m1-main-dark.png") });
  await page.emulateMedia({ colorScheme: "light" });

  await page.evaluate(() => window.__kn.flush());
  const ws = await waitFor(async () => {
    try {
      const data = JSON.parse(await readFile(path.join(vault, ".kn", "workspace.json"), "utf8"));
      return Array.isArray(data.tabs) && data.tabs.length === 2 ? data : null;
    } catch {
      return null;
    }
  });
  check(
    "工作区状态写进 .kn/workspace.json",
    ws !== null && same(ws.active, relNote),
    ws ? JSON.stringify(ws.tabs) : "没读到",
  );

  await page.click(".kn-win-btn.is-close");
  const code = await Promise.race([first.exited, sleep(10000).then(() => "timeout")]);
  check("点关闭按钮后进程退出", code !== "timeout", `退出码 ${code}`);

  /* ── 第二次启动：验证重开后什么都不丢 ── */
  const second = await launch();
  const page2 = second.page;
  state = await getState(page2);
  check("重开后自动回到上次的库", state.phase === "ready" && same(state.vault, vault), state.vault);
  check("重开后文件树保持固定展开", state.sidebarOpen === true, `sidebar=${state.sidebarOpen}`);
  check(
    "标签页和活动笔记恢复",
    state.tabs.length === 2 && same(state.active, relNote) && state.docPath === state.active,
    state.tabs.map((t) => t.title).join(" / "),
  );
  const disk2 = await readFile(relNote, "utf8");
  const md2 = await page2.evaluate(() => window.__kn.getMarkdown());
  check("重开后编辑器内容与磁盘一致", md2 === disk2, `${md2.length} 字符`);
  const image2 = await readFirstImage(page2);
  check("重开后图片仍然显示", image2.naturalWidth > 0, `${image2.src} ${image2.naturalWidth}px`);
  await page2.screenshot({ path: path.join(reports, "m1-relaunch.png") });

  // 删除正在编辑的笔记：标签页要关掉，编辑器要换成剩下的那篇，文件不能再被写回来。
  await deleteRow(page2, "相对路径图片");
  const switched = await waitFor(async () => {
    if (existsSync(relNote)) return null;
    const s = await getState(page2);
    return s.tabs.length === 1 && same(s.active, notePath) && s.docPath === s.active ? s : null;
  });
  const remaining = await page2.evaluate(() => window.__kn.getMarkdown());
  const remainingDisk = await readFile(notePath, "utf8");
  await sleep(1500);
  state = await getState(page2);
  check(
    "删除正在编辑的笔记：标签页关掉、换成剩下的笔记、文件没有复活",
    switched !== null &&
      remaining === remainingDisk &&
      state.tabs.length === 1 &&
      !existsSync(relNote),
    `tabs=${state.tabs.length} md=${remaining.length} 字符`,
  );

  await page2.click(".kn-win-btn.is-close");
  await Promise.race([second.exited, sleep(10000)]);

  check("全程控制台没有报错", consoleErrors.length === 0, consoleErrors.slice(0, 3).join(" | "));
}

let failure = null;
try {
  await main();
} catch (error) {
  failure = error instanceof Error ? error.message : String(error);
  console.error(`✘ 脚本中断：${failure}`);
} finally {
  for (const child of launched) {
    if (child.exitCode === null) child.kill();
  }
  const failed = results.filter((r) => !r.ok);
  await mkdir(reports, { recursive: true });
  await writeFile(
    path.join(reports, "m1-report.json"),
    JSON.stringify(
      {
        when: new Date().toISOString(),
        vault,
        passed: results.length - failed.length,
        failed: failed.length,
        aborted: failure,
        results,
        consoleErrors,
      },
      null,
      2,
    ),
    "utf8",
  );
  console.log(
    `\n${results.length - failed.length}/${results.length} 项通过${failure !== null ? "（脚本中断，后面没跑）" : ""}，报告：samples/reports/m1-report.json`,
  );
  process.exit(failure !== null ? 2 : failed.length === 0 ? 0 : 1);
}
