/**
 * 发布包冒烟：直接跑打包后的 exe（不带 dev server），把界面与主要功能走一遍：
 * 启动 / 开库建索引 / 首页与记一笔 / 打开与保存 / 新建笔记立即能写（空间菜单 + Ctrl+N） /
 * 重命名与移动 / 侧栏收藏 / 标签页与关闭 / 搜索 / 快速切换 / 命令面板 / 快捷键设置 / 外观设置 /
 * 主题与空间主题 / 正文排版 / 玻璃窗口 / 专注与打字机 / 列宽 / 右侧面板 / 图谱 /
 * 记忆总览 / AI 面板与设置 / `[[` `:` `@` 触发输入 / 设置落盘 / 控制台 0 错误。
 *
 * 用法：
 *   node scripts/smoke-release.mjs                # 默认跑 src-tauri/target/release/kn.exe
 *   node scripts/smoke-release.mjs "C:\...\kn.exe"  # 也可以验安装后的 exe
 */
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, utimesSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const exe = resolve(process.argv[2] ?? join(root, "src-tauri", "target", "release", "kn.exe"));
const PORT = 9333;
const vault = join(root, "samples", "smoke-vault");
const note = join(vault, "冒烟.md");
const second = join(vault, "第二篇.md");
const nestedDir = join(vault, "归档");
const nestedNote = join(nestedDir, "嵌套.md");

// 冒烟也会让应用记住上次打开的库：隔离到临时配置目录，别动用户真实设置。
const ownConfig = !process.env.KN_CONFIG_DIR;
if (ownConfig) {
  process.env.KN_CONFIG_DIR = join(os.tmpdir(), "kn-accept", "smoke");
  rmSync(process.env.KN_CONFIG_DIR, { recursive: true, force: true });
}
const settingsFile = join(process.env.KN_CONFIG_DIR, "settings.json");

rmSync(vault, { recursive: true, force: true });
mkdirSync(nestedDir, { recursive: true });
writeFileSync(note, "# 冒烟\n\n这一段是发布包冒烟测试写入的。\n", "utf8");
writeFileSync(second, "# 第二篇\n\n另一篇笔记。\n", "utf8");
writeFileSync(nestedNote, "# 嵌套\n\n归档里的笔记。\n", "utf8");
const otherVault = join(os.tmpdir(), "kn-accept", "smoke-vault-2");
rmSync(otherVault, { recursive: true, force: true });
mkdirSync(otherVault, { recursive: true });
writeFileSync(join(otherVault, "邻居.md"), "# 邻居\n\n另一个库里的笔记。\n", "utf8");

const app = spawn(exe, [], {
  cwd: dirname(exe),
  env: {
    ...process.env,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}`,
    // 用户开着已安装版时，WebView2 会复用浏览器进程导致调试端口起不来；冒烟用独立配置。
    WEBVIEW2_USER_DATA_FOLDER: join(os.tmpdir(), `kn-smoke-webview-${process.pid}`),
  },
  stdio: "ignore",
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail: String(detail) });
  console.log(`${ok ? "ok" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) process.exitCode = 1;
}
const stateOf = (page) => page.evaluate(() => window.__kn.getState());

let browser;
try {
  let up = false;
  for (let i = 0; i < 80 && !up; i += 1) {
    up = await fetch(`http://127.0.0.1:${PORT}/json/version`).then(() => true, () => false);
    if (!up) await sleep(500);
  }
  if (!up) throw new Error("调试端口没起来");

  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  const context = browser.contexts()[0];
  const page =
    context.pages().find((p) => p.url().includes("localhost:1420")) ?? context.pages()[0];
  const errors = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(String(e)));

  // ── 启动 ──────────────────────────────────────────────
  await page.waitForFunction(() => Boolean(window.__kn), null, { timeout: 60000 });
  await page.evaluate(() => window.__kn.ready);
  check("启动：窗口起来，桥接就绪", true, page.url());

  // ── 开库 + 索引 ────────────────────────────────────────
  await page.evaluate((p) => window.__kn.openVaultAt(p), vault);
  await page.waitForFunction(
    () => {
      const s = window.__kn.getState();
      return s.phase === "ready" && s.vault && s.indexStatus?.ready;
    },
    null,
    { timeout: 60000 },
  );
  let s = await stateOf(page);
  check("打开库：状态就绪且索引建好", s.phase === "ready" && Boolean(s.indexStatus?.ready), s.vault ?? "");

  // ── 首页与探索入口 ────────────────────────────────────
  await page.evaluate(() => window.__kn.openHome());
  await page.waitForSelector(".kn-home", { timeout: 10000 });
  const home = await page.evaluate(() => ({
    greet: document.querySelector(".kn-home-greet")?.textContent ?? "",
    search: Boolean(document.querySelector(".kn-home-search")),
    record: Boolean(document.querySelector(".kn-home-primary, .kn-home-record")),
    quick: Boolean(document.querySelector(".kn-quick-capture")),
    cards: document.querySelectorAll(".kn-home-card").length,
    folders: document.querySelectorAll(".kn-folder-card").length,
    explore: document.querySelectorAll(".kn-explore-card").length,
    graph: Boolean(document.querySelector(".kn-explore-graph")),
    tags: Boolean(document.querySelector(".kn-explore-tags")),
  }));
  check(
    "首页：问候语 / 搜索胶囊 / 最近编辑卡 / 关系图谱与标签探索；不再塞记一笔与文件夹近况",
    home.greet.includes("这里是") &&
      home.search &&
      !home.record &&
      !home.quick &&
      home.cards >= 1 &&
      home.folders === 0 &&
      home.explore === 2 &&
      home.graph &&
      home.tags,
    JSON.stringify(home),
  );

  // ── 打开笔记 + 悬浮记一笔 + 写入保存 ──────────────────
  await page.evaluate((p) => window.__kn.openFile(p), note);
  await page.waitForFunction(
    (want) => {
      const st = window.__kn.getState();
      return st.active === want && !window.__kn.isSwitching() && !st.homeOpen;
    },
    note,
    { timeout: 15000 },
  );
  await page.waitForSelector("#kn-editor .milkdown p", { timeout: 15000 });
  check("打开笔记：编辑器渲染出正文", true, note);

  await page.waitForSelector(".kn-quick-fab", { timeout: 5000 });
  await page.click(".kn-quick-fab");
  await page.waitForSelector(".kn-quick-menu", { timeout: 5000 });
  const quickMenu = await page.evaluate(() => {
    const menu = document.querySelector(".kn-quick-menu");
    const style = menu ? getComputedStyle(menu) : null;
    return {
      items: [...document.querySelectorAll(".kn-quick-item")].map((el) => (el.textContent ?? "").replace(/\s+/g, " ").trim()),
      bg: style ? style.backgroundColor : "",
    };
  });
  check(
    "写作区悬浮记一笔：3 个入口齐全，菜单底色不透明",
    quickMenu.items.length === 3 &&
      quickMenu.items.some((t) => t.includes("随手速记")) &&
      quickMenu.items.some((t) => t.includes("新建文档")) &&
      quickMenu.items.some((t) => t.includes("问问 AI")) &&
      /^rgb\(\d+, \d+, \d+\)|^rgba\(\d+, \d+, \d+, 1\)$/.test(quickMenu.bg),
    `${quickMenu.items.join(" | ")} · bg=${quickMenu.bg}`,
  );
  await page.keyboard.press("Escape");
  await sleep(200);
  check("写作区悬浮记一笔：Esc 关闭菜单", (await page.locator(".kn-quick-menu").count()) === 0);

  await page.click("#kn-editor .milkdown p");
  await page.keyboard.press("End");
  await page.keyboard.type("补一句。");
  await page.evaluate(() => window.__kn.flush());
  await sleep(500);
  const saved = readFileSync(note, "utf8");
  check("编辑并落盘：打字后文件里出现新内容", saved.includes("补一句。"), JSON.stringify(saved.slice(-60)));

  // ── 新建笔记：空间菜单路径，建完立刻能打字 ────────────
  if (!(await page.evaluate(() => window.__kn.getState().sidebarOpen))) {
    await page.evaluate(() => window.__kn.toggleSidebar());
    await sleep(200);
  }
  await page.locator(".kn-space-head-more").click();
  await page.locator(".kn-context-menu .kn-menu-item", { hasText: "新建笔记" }).first().click();
  await page.waitForSelector(".kn-tree-input", { timeout: 5000 });
  await page.keyboard.type("新建笔记冒烟");
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    () => {
      const st = window.__kn.getState();
      return st.active && st.active.endsWith("新建笔记冒烟.md") && !window.__kn.isSwitching();
    },
    null,
    { timeout: 15000 },
  );
  await page.waitForSelector("#kn-editor .ProseMirror", { timeout: 15000 });
  await sleep(300);
  const focusAfterNew = await page.evaluate(() => {
    const ed = document.querySelector("#kn-editor .ProseMirror");
    const a = document.activeElement;
    return { tag: a?.tagName ?? "", inEditor: Boolean(ed && a && ed.contains(a)) };
  });
  await page.keyboard.type("新建后直接写字。");
  await page.evaluate(() => window.__kn.flush());
  await sleep(500);
  const newPath = (await stateOf(page)).active;
  const newContent = newPath && existsSync(newPath) ? readFileSync(newPath, "utf8") : "";
  check(
    "新建笔记（空间菜单）：建完焦点就在编辑器里，不点也能打字并落盘",
    focusAfterNew.inEditor && newContent.includes("新建后直接写字。"),
    `${newPath} · active=${focusAfterNew.tag}.${focusAfterNew.inEditor ? "in" : "out"}`,
  );

  // ── 新建笔记：Ctrl+N 路径（侧栏收起时自动展开）────────
  await page.evaluate(() => window.__kn.toggleSidebar());
  await page.waitForFunction(() => window.__kn.getState().sidebarOpen === false, null, { timeout: 5000 });
  await page.focus("#kn-editor .ProseMirror");
  await page.keyboard.press("Control+N");
  await page.waitForFunction(
    () => window.__kn.getState().sidebarOpen === true && window.__kn.getState().creating !== null,
    null,
    { timeout: 5000 },
  );
  await page.waitForSelector(".kn-tree-input", { timeout: 5000 });
  await page.keyboard.type("快捷键新建");
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    () => {
      const st = window.__kn.getState();
      return st.active && st.active.endsWith("快捷键新建.md") && !window.__kn.isSwitching();
    },
    null,
    { timeout: 15000 },
  );
  await page.waitForSelector("#kn-editor .ProseMirror", { timeout: 15000 });
  await sleep(300);
  const focusAfterCtrlN = await page.evaluate(() => {
    const ed = document.querySelector("#kn-editor .ProseMirror");
    const a = document.activeElement;
    return Boolean(ed && a && ed.contains(a));
  });
  await page.keyboard.type("快捷键新建后直接写字。");
  await page.evaluate(() => window.__kn.flush());
  await sleep(500);
  const ctrlNPath = (await stateOf(page)).active;
  const ctrlNContent = ctrlNPath && existsSync(ctrlNPath) ? readFileSync(ctrlNPath, "utf8") : "";
  check(
    "新建笔记（Ctrl+N）：侧栏收起会自动展开，焦点在编辑器，直接打字落盘",
    focusAfterCtrlN && ctrlNContent.includes("快捷键新建后直接写字。"),
    `${ctrlNPath} · inEditor=${focusAfterCtrlN}`,
  );

  // ── 重命名与移动 ──────────────────────────────────────
  const renamed = await page.evaluate(
    (p) => window.__kn.renameNode(p, "改名冒烟"),
    newPath,
  );
  const renamedPath = join(vault, "改名冒烟.md");
  await sleep(400);
  check(
    "文件树：重命名（改文件、树里有新名字）",
    Boolean(renamed) && existsSync(renamedPath) && !existsSync(newPath),
    renamedPath,
  );
  const moved = await page.evaluate(
    ([p, dir]) => window.__kn.moveNode(p, dir),
    [renamedPath, nestedDir],
  );
  const movedPath = join(nestedDir, "改名冒烟.md");
  await sleep(400);
  check(
    "文件树：移到另一个文件夹",
    Boolean(moved) && existsSync(movedPath) && !existsSync(renamedPath),
    movedPath,
  );
  await page.evaluate((p) => window.__kn.openFile(p), movedPath);
  await page.waitForFunction((want) => window.__kn.getState().active === want && !window.__kn.isSwitching(), movedPath, { timeout: 15000 });
  check("移动到归档的笔记能打开", true, movedPath);

  // ── 侧栏收藏（ArcMD favorites 瓷砖）────────────────────
  const favRow = page.locator(".kn-tree-row", { hasText: "第二篇" }).first();
  await favRow.click({ button: "right" });
  await page.waitForSelector(".kn-context-menu", { timeout: 5000 });
  await page.locator(".kn-context-menu .kn-menu-item", { hasText: "收藏到侧栏" }).click();
  await page.waitForSelector(".kn-favorite-tile", { timeout: 5000 });
  const fav = await page.evaluate((p) => {
    const s = window.__kn.getState();
    const tile = document.querySelector(".kn-favorite-tile");
    const box = tile?.getBoundingClientRect();
    return {
      state: s.favorites.some((f) => f.toLowerCase() === p.toLowerCase()),
      count: document.querySelectorAll(".kn-favorite-tile").length,
      h: box?.height ?? 0,
      r: tile ? getComputedStyle(tile).borderRadius : "",
      name: tile?.textContent?.trim() ?? "",
    };
  }, second);
  await page.locator(".kn-favorite-tile").click();
  await page.waitForFunction((want) => window.__kn.getState().active === want, second, { timeout: 8000 });
  check(
    "侧栏收藏：右键收藏成 47 px / r13 瓷砖，点它打开笔记",
    fav.state && fav.count === 1 && Math.round(fav.h) === 47 && fav.r === "13px" && fav.name.includes("第二篇"),
    JSON.stringify(fav),
  );

  // ── 收藏瓷砖右键菜单（ArcMD favorites.go:293-312）──────────
  await page.evaluate(() => {
    window.__kn.setCopyText((text) => {
      window.__knFavCopy = text;
      return Promise.resolve();
    });
    window.__kn.setRevealFile((p) => {
      window.__knFavReveal = p;
      return Promise.resolve();
    });
  });
  await page.locator(".kn-favorite-tile").first().click({ button: "right" });
  await page.waitForSelector(".kn-context-menu .kn-menu-item", { timeout: 5000 });
  const favMenu = await page.evaluate(() => ({
    items: [...document.querySelectorAll(".kn-context-menu .kn-menu-item")].map((el) => (el.textContent ?? "").trim()),
    seps: document.querySelectorAll(".kn-context-menu .kn-menu-sep").length,
  }));
  await page.locator(".kn-context-menu .kn-menu-item", { hasText: "复制相对路径" }).click();
  await sleep(250);
  const favCopy = await page.evaluate(() => ({
    text: window.__knFavCopy ?? null,
    toast: document.querySelector(".kn-toast")?.textContent?.trim() ?? "",
    menu: Boolean(document.querySelector(".kn-context-menu")),
  }));
  await page.locator(".kn-favorite-tile").first().click({ button: "right" });
  await page.waitForSelector(".kn-context-menu .kn-menu-item", { timeout: 5000 });
  await page.locator(".kn-context-menu .kn-menu-item", { hasText: "在资源管理器中显示" }).click();
  await sleep(250);
  const favReveal = await page.evaluate(() => window.__knFavReveal ?? null);
  check(
    "收藏瓷砖右键菜单（ArcMD favorites.go:293-312）：重命名… / 从收藏中移除 / — / 复制相对路径 / 复制绝对路径 / 在资源管理器中显示；复制与显示走同一套注入点",
    favMenu.items.length === 5 &&
      favMenu.items[0] === "重命名…" &&
      favMenu.items[1] === "从收藏中移除" &&
      favMenu.items[2] === "复制相对路径" &&
      favMenu.items[3] === "复制绝对路径" &&
      favMenu.items[4] === "在资源管理器中显示" &&
      favMenu.seps === 1 &&
      favCopy.text === "第二篇.md" &&
      favCopy.toast.includes("已复制相对路径") &&
      !favCopy.menu &&
      favReveal === second,
    JSON.stringify({ favMenu, favCopy, favReveal }),
  );
  await page.locator(".kn-favorite-tile").first().click({ button: "right" });
  await page.waitForSelector(".kn-context-menu .kn-menu-item", { timeout: 5000 });
  await page.locator(".kn-context-menu .kn-menu-item", { hasText: "重命名…" }).click();
  await page.waitForSelector(".kn-favorite-rename", { timeout: 5000 });
  const favRenameShown = await page.evaluate(() => {
    const el = document.querySelector(".kn-favorite-rename");
    return {
      label: el?.getAttribute("aria-label") ?? "",
      value: el?.value ?? "",
      focused: document.activeElement === el,
    };
  });
  await page.locator(".kn-favorite-rename").fill("收藏改名");
  await page.locator(".kn-favorite-rename").press("Enter");
  const favRenamedPath = join(vault, "收藏改名.md");
  await page.waitForFunction(
    (p) => window.__kn.getState().favorites.some((f) => f.toLowerCase() === p.toLowerCase()),
    favRenamedPath,
    { timeout: 8000 },
  );
  // renameNode 会异步 refreshDir；等索引里的新标题回到 favorites 瓷砖上再读。
  await page.waitForFunction(
    () => [...document.querySelectorAll(".kn-favorite-tile")].some((el) => (el.textContent ?? "").includes("收藏改名")),
    undefined,
    { timeout: 8000 },
  );
  await sleep(150);
  const favRenamed = await page.evaluate(() => ({
    favorites: window.__kn.getState().favorites.map((p) => p.split(/[\\/]/).pop()),
    tiles: [...document.querySelectorAll(".kn-favorite-tile")].map((el) => (el.textContent ?? "").trim()),
    input: Boolean(document.querySelector(".kn-favorite-rename")),
  }));
  check(
    "收藏瓷砖「重命名…」：200 宽的名字输入浮在瓷砖下（ArcMD favorites.go:327-345 renameUnder），Enter 提交 → renameNode 改文件、收藏路径跟着换",
    favRenameShown.label === "收藏名称" &&
      favRenameShown.value === "第二篇" &&
      favRenameShown.focused &&
      existsSync(favRenamedPath) &&
      !existsSync(second) &&
      favRenamed.favorites[0] === "收藏改名.md" &&
      favRenamed.tiles.some((t) => t.includes("收藏改名")) &&
      !favRenamed.input,
    JSON.stringify({ favRenameShown, favRenamedPath, favRenamed }),
  );
  await page.evaluate((p) => window.__kn.renameNode(p, "第二篇.md"), favRenamedPath);
  await sleep(400);
  await page.locator(".kn-favorite-tile").first().click({ button: "right" });
  await page.waitForSelector(".kn-context-menu .kn-menu-item", { timeout: 5000 });
  await page.locator(".kn-context-menu .kn-menu-item", { hasText: "从收藏中移除" }).click();
  await page.waitForFunction(() => window.__kn.getState().favorites.length === 0, undefined, { timeout: 5000 });
  await sleep(200);
  const favRemoved = await page.evaluate(() => ({
    tiles: document.querySelectorAll(".kn-favorite-tile").length,
    favorites: window.__kn.getState().favorites.length,
  }));
  await page.evaluate(() => {
    window.__kn.setCopyText(null);
    window.__kn.setRevealFile(null);
  });
  await page.evaluate((p) => window.__kn.toggleFavorite(p), second);
  await page.waitForSelector(".kn-favorite-tile", { timeout: 5000 });
  check(
    "收藏瓷砖「从收藏中移除」→ 瓷砖消失、favorites 清空（ArcMD favorites.go:304-306 toggleFavorite）；重命名后又改回 第二篇.md、重新收藏以还原后面的 settings 断言",
    favRemoved.tiles === 0 && favRemoved.favorites === 0 && existsSync(second) && !existsSync(favRenamedPath),
    JSON.stringify({ favRemoved, backToSecond: existsSync(second), renamedGone: !existsSync(favRenamedPath) }),
  );

  // ── 空间头菜单（ArcMD sidebar.go:1674-1782）───────────────
  await page.mouse.move(4, 4);
  const spaceMore0 = await page.evaluate(() => {
    const el = document.querySelector(".kn-space-head-more");
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height), opacity: getComputedStyle(el).opacity };
  });
  await page.locator(".kn-space-head").hover();
  await page.waitForTimeout(200);
  const spaceMore1 = await page.evaluate(() => {
    const el = document.querySelector(".kn-space-head-more");
    return el ? getComputedStyle(el).opacity : null;
  });
  await page.locator(".kn-space-head-more").click();
  await page.waitForSelector(".kn-context-menu .kn-menu-item", { timeout: 5000 });
  const spaceItems = await page.evaluate(() =>
    [...document.querySelectorAll(".kn-context-menu .kn-menu-item")].map((el) => el.textContent?.trim() ?? ""),
  );
  await page.keyboard.press("Escape");
  await sleep(150);
  const spaceClosed = await page.evaluate(() => !document.querySelector(".kn-context-menu"));
  check(
    "空间头菜单：more 24×24、平时透明 hover 显形；点开含 新建笔记/新建文件夹/今日笔记/外观…/打开库…/新建库…/关闭库/刷新/在资源管理器中显示，Esc 关闭",
    spaceMore0 !== null &&
      spaceMore0.w === 24 &&
      spaceMore0.h === 24 &&
      spaceMore0.opacity === "0" &&
      spaceMore1 === "1" &&
      spaceClosed &&
      ["新建笔记", "新建文件夹", "今日笔记", "外观…", "打开库…", "新建库…", "关闭库", "刷新", "在资源管理器中显示"].every(
        (label) => spaceItems.includes(label),
      ),
    JSON.stringify({ more: spaceMore0, hover: spaceMore1, closed: spaceClosed, items: spaceItems }),
  );
  await page.locator(".kn-space-head").click({ button: "right" });
  await page.waitForSelector(".kn-context-menu .kn-menu-item", { timeout: 5000 });
  const spaceRightCount = await page.evaluate(
    () => document.querySelectorAll(".kn-context-menu .kn-menu-item").length,
  );
  await page.keyboard.press("Escape");
  await sleep(150);
  check("空间头：右键也能打开同一份空间菜单", spaceRightCount === spaceItems.length, `${spaceRightCount}/${spaceItems.length}`);

  // ── 多开与 Ctrl+W 关闭当前文档 ────────────────────────
  await page.evaluate((p) => window.__kn.openFile(p), second);
  await page.waitForFunction((want) => window.__kn.getState().active === want && !window.__kn.isSwitching(), second, { timeout: 15000 });
  const tabs2 = (await stateOf(page)).tabs.length;
  await page.keyboard.press("Control+w");
  await sleep(400);
  const afterClose = await stateOf(page);
  check(
    "多开文档：Ctrl+W 能关掉当前文档",
    tabs2 >= 2 && afterClose.tabs.length === tabs2 - 1,
    `tabs ${tabs2} → ${afterClose.tabs.length}`,
  );

  // ── 搜索 / 快速切换 / 命令面板 ────────────────────────
  const hit = await page.evaluate(() => window.__kn.search("第二篇"));
  const hits = Array.isArray(hit?.hits) ? hit.hits : Array.isArray(hit?.results) ? hit.results : [];
  check("全文搜索：能检索到命中", hits.length >= 1, JSON.stringify(hits[0] ?? hit).slice(0, 120));
  await page.evaluate(() => window.__kn.openPalette("search", "第二篇"));
  await page.waitForSelector(".kn-palette-item", { timeout: 8000 }).catch(() => {});
  const searchRows = await page.locator(".kn-palette-item").count();
  await page.evaluate(() => window.__kn.closePalette());
  await sleep(200);
  check("搜索面板：显示命中的条目", searchRows >= 1, `rows=${searchRows}`);

  await page.evaluate(() => window.__kn.openPalette("switch"));
  await sleep(300);
  const switchInfo = await page.evaluate(() => ({
    rows: document.querySelectorAll(".kn-palette-item").length,
    firstKind: document.querySelector(".kn-palette-kind")?.textContent?.trim() ?? "",
    modes: document.querySelectorAll(".kn-palette-mode").length,
    footer: Boolean(document.querySelector(".kn-palette-footer")),
  }));
  await page.evaluate(() => window.__kn.closePalette());
  check(
    "统一面板空查询：最近 → 命令 → 文档，无模式标签/页脚",
    switchInfo.rows >= 5 && switchInfo.modes === 0 && !switchInfo.footer,
    JSON.stringify(switchInfo),
  );

  await page.evaluate(() => window.__kn.openPalette("command"));
  await page.waitForSelector(".kn-palette-item", { timeout: 8000 }).catch(() => {});
  const paletteInfo = await page.evaluate(() => ({
    rows: document.querySelectorAll(".kn-palette-item").length,
    kinds: document.querySelectorAll(".kn-palette-kind").length,
    pill: Boolean(document.querySelector(".kn-palette-pill")),
    modes: document.querySelectorAll(".kn-palette-mode").length,
    footer: Boolean(document.querySelector(".kn-palette-footer")),
    placeholder: document.querySelector(".kn-palette-input input")?.getAttribute("placeholder") ?? "",
  }));
  await page.evaluate(() => window.__kn.closePalette());
  await sleep(200);
  check(
    "统一命令面板：kind 字列、活动行胶囊、无模式标签/页脚、ArcMD 占位符",
    paletteInfo.rows >= 10 &&
      paletteInfo.kinds >= 10 &&
      paletteInfo.pill &&
      paletteInfo.modes === 0 &&
      !paletteInfo.footer &&
      paletteInfo.placeholder === "搜索文档、内容或执行命令",
    JSON.stringify(paletteInfo),
  );

  // ── 命令面板：最近用过的命令（ArcMD palette.go:944-995）────────
  await page.evaluate(() => window.__kn.openPalette("all"));
  await page.waitForSelector(".kn-palette-item", { timeout: 8000 });
  await page.evaluate(() => {
    const row = [...document.querySelectorAll(".kn-palette-item")].find(
      (el) => el.querySelector(".kn-palette-title")?.textContent?.trim() === "快捷键…",
    );
    row?.click();
  });
  await page.waitForSelector(".kn-keymap", { timeout: 5000 });
  await page.click(".kn-keymap-close");
  await sleep(250);
  const recentInfo = await page.evaluate(() => {
    const s = window.__kn.getState();
    return { recent: s.recentCommands ?? null, keymap: Boolean(document.querySelector(".kn-keymap")) };
  });
  await page.evaluate(() => window.__kn.openPalette("all"));
  await page.waitForSelector(".kn-palette-item", { timeout: 8000 });
  const recentRows = await page.evaluate(() => {
    const rows = [...document.querySelectorAll(".kn-palette-item")];
    const firstCmd = rows.find((row) => row.querySelector(".kn-palette-kind")?.textContent?.trim() === "命令");
    return {
      title: firstCmd?.querySelector(".kn-palette-title")?.textContent?.trim() ?? "",
      hint: firstCmd?.querySelector(".kn-palette-hint")?.textContent?.trim() ?? "",
    };
  });
  await page.locator(".kn-palette-input input").fill("快捷");
  await page.waitForTimeout(250);
  const recentQuery = await page.evaluate(() => {
    const rows = [...document.querySelectorAll(".kn-palette-item")];
    const cmds = rows.filter((row) => row.querySelector(".kn-palette-kind")?.textContent?.trim() === "命令");
    return { count: cmds.length, first: cmds[0]?.querySelector(".kn-palette-title")?.textContent?.trim() ?? "" };
  });
  await page.evaluate(() => window.__kn.closePalette());
  await sleep(200);
  const settingsRecent = readFileSync(settingsFile, "utf8");
  check(
    "命令面板：最近执行的命令排前且带「最近使用」，查询时也优先，并写进 settings.json（ArcMD palette.go:944-995）",
    Array.isArray(recentInfo.recent) &&
      recentInfo.recent[0] === "keymap" &&
      recentInfo.recent.length === 1 &&
      recentRows.title === "快捷键…" &&
      recentRows.hint === "最近使用" &&
      recentQuery.count >= 1 &&
      recentQuery.first === "快捷键…" &&
      settingsRecent.includes('"recentCommands"') &&
      settingsRecent.includes('"keymap"'),
    JSON.stringify({ recentInfo, recentRows, recentQuery }),
  );

  // ── 快捷键设置页 ──────────────────────────────────────
  await page.evaluate(() => window.__kn.openKeymap());
  await page.waitForSelector(".kn-keymap", { timeout: 5000 });
  const keymapRows = await page.locator(".kn-keymap-row").count();
  await page.click(".kn-keymap-close");
  await sleep(200);
  check(
    "快捷键设置页：能打开并列出全部动作、能关闭",
    keymapRows >= 15 && (await page.locator(".kn-keymap").count()) === 0,
    `rows=${keymapRows}`,
  );

  // ── 外观设置页 ────────────────────────────────────────
  await page.evaluate(() => window.__kn.openAppearance());
  await page.waitForSelector(".kn-appearance", { timeout: 5000 });
  const appearanceSections = await page.locator(".kn-appearance-section").count();
  await page.click(".kn-appearance-close");
  await sleep(200);
  check(
    "外观设置页：主题 / 强调色 / 空间 / 窗口 / 排版五段都在，能关闭",
    appearanceSections >= 5 && (await page.locator(".kn-appearance").count()) === 0,
    `sections=${appearanceSections}`,
  );

  // ── 主题 / 空间主题 / 排版 / 玻璃窗口 ─────────────────
  const look0 = await page.evaluate(() => ({
    theme: window.__kn.getState().themeMode,
    dark: window.__kn.getState().dark,
    space: window.__kn.spaceTheme(),
    doc: window.__kn.docStyle(),
    glass: window.__kn.glass(),
    width: window.__kn.getState().editorWidth,
    typewriter: window.__kn.getState().typewriter,
  }));

  await page.evaluate(() => window.__kn.setTheme("dark"));
  await sleep(200);
  const darkState = await page.evaluate(() => ({
    dark: window.__kn.getState().dark,
    cls: document.documentElement.classList.contains("dark"),
  }));
  await page.evaluate(() => window.__kn.setTheme("light"));
  await sleep(200);
  const lightState = await page.evaluate(() => ({
    dark: window.__kn.getState().dark,
    cls: document.documentElement.classList.contains("dark"),
  }));
  await page.evaluate((t) => window.__kn.setTheme(t), look0.theme);
  check(
    "主题：深色 / 浅色切换生效",
    darkState.dark && darkState.cls && !lightState.dark && !lightState.cls,
    JSON.stringify({ darkState, lightState, restored: look0.theme }),
  );

  await page.evaluate((base) => window.__kn.setSpace({ ...base, colors: ["#3b6ec8"], intensity: 0.3, noise: 0.1, timeGradient: false }), look0.space);
  await sleep(200);
  const spaceNow = await page.evaluate(() => window.__kn.getState().space);
  await page.evaluate((base) => window.__kn.setSpace(base), look0.space);
  check(
    "空间主题：改颜色 / 浓度 / 颗粒会进状态",
    spaceNow.colors?.[0] === "#3b6ec8" && spaceNow.intensity === 0.3 && spaceNow.noise === 0.1,
    JSON.stringify(spaceNow),
  );

  await page.evaluate((base) => window.__kn.setDocStyle({ ...base, size: 17, leading: 1.9, weight: 500, headingWeight: 600, tableAlign: "center", paper: "warm", tableHeaderWeight: 650 }), look0.doc);
  await sleep(250);
  const docMeasured = await page.evaluate(() => {
    const p = document.querySelector("#kn-editor .ProseMirror p");
    const cs = p ? getComputedStyle(p) : null;
    return {
      size: cs?.fontSize ?? "",
      leading: cs?.lineHeight ?? "",
      weight: cs?.fontWeight ?? "",
      state: window.__kn.docStyle(),
    };
  });
  await page.evaluate((base) => window.__kn.setDocStyle(base), look0.doc);
  await sleep(200);
  check(
    "排版：字号 / 行距 / 字重 / 纸色 / 表头字重改完生效",
    docMeasured.size === "17px" && docMeasured.weight === "500" && docMeasured.state.tableAlign === "center" && docMeasured.state.paper === "warm" && docMeasured.state.tableHeaderWeight === 650,
    JSON.stringify(docMeasured),
  );

  await page.evaluate((g) => window.__kn.setGlass(!g), look0.glass);
  await sleep(200);
  const glassNow = await page.evaluate(() => ({ glass: window.__kn.glass(), cls: document.documentElement.classList.contains("kn-glass") }));
  await page.evaluate((g) => window.__kn.setGlass(g), look0.glass);
  await sleep(200);
  const glassRestored = await page.evaluate(() => ({ glass: window.__kn.glass(), cls: document.documentElement.classList.contains("kn-glass") }));
  check(
    "玻璃窗口：开关切换（html.kn-glass 跟着变）并恢复",
    glassNow.glass === !look0.glass && glassNow.cls === !look0.glass && glassRestored.glass === look0.glass && glassRestored.cls === look0.glass,
    JSON.stringify({ look0: look0.glass, glassNow, glassRestored }),
  );

  // ── 专注 / 打字机 / 列宽 ──────────────────────────────
  await page.click("#kn-editor .ProseMirror");
  await page.keyboard.press("F8");
  await sleep(300);
  const focusOn = await page.evaluate(() => ({
    state: window.__kn.getState().focusMode,
    cls: document.querySelector(".kn-editor").className,
    focused: document.querySelectorAll(".kn-focused").length,
  }));
  await page.keyboard.press("F8");
  await sleep(200);
  check("专注模式：F8 打开（is-focus + 聚焦段落），再按关闭", focusOn.state && /is-focus/.test(focusOn.cls) && focusOn.focused === 1, JSON.stringify(focusOn));

  await page.keyboard.press("F9");
  await sleep(300);
  const typewriterOn = await page.evaluate(() => window.__kn.getState().typewriter);
  await page.keyboard.press("F9");
  await sleep(200);
  const typewriterOff = await page.evaluate(() => window.__kn.getState().typewriter);
  check("打字机模式：F9 开关", typewriterOn === !look0.typewriter && typewriterOff === look0.typewriter, `on=${typewriterOn} off=${typewriterOff}`);

  await page.evaluate(() => window.__kn.setEditorWidth("wide"));
  await sleep(200);
  const wide = await page.evaluate(() => window.__kn.getState().editorWidth);
  await page.evaluate((w) => window.__kn.setEditorWidth(w), look0.width);
  check("列宽：切到宽档生效并恢复", wide === "wide", `wide=${wide}`);

  // ── 右侧面板 ──────────────────────────────────────────
  await page.evaluate((p) => window.__kn.openFile(p), note);
  await page.waitForFunction((want) => window.__kn.getState().active === want && !window.__kn.isSwitching(), note, { timeout: 15000 });
  await page.waitForSelector("#kn-editor .milkdown p", { timeout: 15000 });
  const rightBefore = (await stateOf(page)).rightOpen;
  await page.evaluate(() => window.__kn.toggleRight());
  await sleep(400);
  const rightNow = await page.evaluate(() => {
    const s = window.__kn.getState();
    return {
      open: s.rightOpen,
      panel: Boolean(document.querySelector(".kn-right")),
      outline: s.outline.length,
      outlineInRight: document.querySelectorAll(".kn-right .kn-outline-item").length,
      outlineRail: document.querySelectorAll(".kn-outline-rail .kn-outline-item").length,
      outlineOpen: s.outlineOpen,
    };
  });
  await page.evaluate(() => window.__kn.toggleRight());
  await sleep(200);
  check(
    "右侧面板：反向链接 / 标签能打开；大纲留在正文左侧，不在右栏重复",
    rightNow.open === !rightBefore &&
      rightNow.panel &&
      rightNow.outline >= 1 &&
      rightNow.outlineInRight === 0 &&
      rightNow.outlineRail === rightNow.outline &&
      rightNow.outlineOpen === true,
    JSON.stringify(rightNow),
  );

  // ── 关系图谱 ──────────────────────────────────────────
  await page.evaluate(() => window.__kn.openGraph());
  await page.waitForSelector(".kn-graph", { timeout: 10000 });
  const graphNodes = await page.locator(".kn-graph-canvas").count();
  await page.evaluate(() => window.__kn.closeGraph());
  await sleep(300);
  check("关系图谱：能打开并显示画布", graphNodes >= 1, `canvas=${graphNodes}`);

  // ── 记忆总览 ──────────────────────────────────────────
  await page.waitForFunction(() => Boolean(window.__kn.getState().memoryStatus), null, { timeout: 15000 }).catch(() => {});
  const memStatus = await page.evaluate(() => window.__kn.memory.status());
  await page.evaluate(() => window.__kn.memory.openOverview());
  await page.waitForFunction(() => window.__kn.getState().memoryMode === "overview", null, { timeout: 10000 }).catch(() => {});
  const memOpen = await page.evaluate(() => ({ mode: window.__kn.getState().memoryMode, stage: Boolean(document.querySelector(".kn-memory-stage")) }));
  await page.evaluate(() => window.__kn.memory.closeView());
  await sleep(200);
  const memClosed = await page.evaluate(() => window.__kn.getState().memoryMode);
  check("记忆：状态能读、总览能开能关", Boolean(memStatus) && memOpen.mode === "overview" && memOpen.stage && memClosed === "none", JSON.stringify({ memOpen, memClosed }));

  // ── AI 面板与设置 ─────────────────────────────────────
  await page.click("#kn-editor .ProseMirror");
  await page.keyboard.press("Control+J");
  await page.waitForSelector(".kn-ai-panel", { timeout: 5000 });
  await page.keyboard.press("Escape");
  await sleep(250);
  const aiPanelClosed = (await page.locator(".kn-ai-panel").count()) === 0;
  await page.evaluate(() => window.__kn.ai.openSettings());
  await page.waitForSelector("[role=dialog]", { timeout: 5000 });
  await page.keyboard.press("Escape");
  await sleep(250);
  const aiSettingsClosed = (await page.locator("[role=dialog]").count()) === 0;
  check("AI：写作面板能开能关", aiPanelClosed);
  check("AI：设置对话框能开能关", aiSettingsClosed);

  // ── 触发输入 `[[` `:` `@` ──────────────────────────────
  await page.click("#kn-editor .milkdown p");
  await page.keyboard.press("End");
  await page.keyboard.type("[[");
  await page.waitForSelector(".kn-suggest", { timeout: 5000 }).catch(() => {});
  const wikiRows = await page.locator(".kn-suggest-item").count();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await sleep(150);
  await page.keyboard.type(":");
  await page.waitForSelector(".kn-suggest", { timeout: 5000 }).catch(() => {});
  const emojiRows = await page.locator(".kn-suggest-item").count();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Backspace");
  await sleep(150);
  await page.keyboard.type("@");
  await page.waitForSelector(".kn-suggest", { timeout: 5000 }).catch(() => {});
  const dateRows = await page.locator(".kn-suggest-item").count();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Backspace");
  await page.evaluate(() => window.__kn.flush());
  await sleep(400);
  check("触发输入：`[[` 弹出笔记补全", wikiRows >= 1, `rows=${wikiRows}`);
  check("触发输入：`:` 弹出表情", emojiRows >= 1, `rows=${emojiRows}`);
  check("触发输入：`@` 弹出日期", dateRows >= 1, `rows=${dateRows}`);

  // ── 设置落盘 ──────────────────────────────────────────
  await sleep(600);
  const settingsText = existsSync(settingsFile) ? readFileSync(settingsFile, "utf8") : "";
  const settingsOk = settingsText.includes(JSON.stringify(vault).slice(1, -1));
  check("设置：库路径写进 settings.json", Boolean(settingsOk), settingsFile);

  // ── 控制台 ────────────────────────────────────────────
  const dirty = errors.filter((e) => !e.includes("favicon"));
  const settingsNow = readFileSync(settingsFile, "utf8");
  check(
    "设置：侧栏收藏写进 settings.json",
    settingsNow.includes(JSON.stringify(second).slice(1, -1)),
    settingsFile,
  );
  await page.evaluate((p) => window.__kn.setSpaceIcon(p, "🌱"), vault);
  await sleep(500);
  const iconRows = await page.evaluate(() => {
    const s = window.__kn.getState();
    return {
      icon: s.spaceIcons?.[s.vault] ?? null,
      emoji: document.querySelectorAll(".kn-dock-dot.is-current .kn-space-emoji").length,
    };
  });
  const settingsWithIcon = readFileSync(settingsFile, "utf8");
  check(
    "设置：空间图标写进 settings.json，空间坞回显 emoji",
    settingsWithIcon.includes('"spaceIcons"') && settingsWithIcon.includes("🌱") && iconRows.icon === "🌱" && iconRows.emoji === 1,
    JSON.stringify(iconRows),
  );
  await page.evaluate((p) => window.__kn.setSpaceIcon(p, ""), vault);
  await sleep(300);

  // ── 空间重命名（ArcMD spaceEditMenu「重命名空间…」）：显示名写 spaceNames，空间头与标题栏跟着换。
  if (!(await page.evaluate(() => window.__kn.getState().sidebarOpen))) {
    await page.evaluate(() => window.__kn.toggleSidebar());
    await sleep(300);
  }

  const monoAfterClear = await page.evaluate(() => {
    const s = window.__kn.getState();
    const head = document.querySelector(".kn-space-head-icon .kn-space-mono");
    return {
      icon: s.spaceIcons?.[s.vault] ?? null,
      head: head ? (head.textContent ?? "").trim() : null,
      dock: document.querySelector(".kn-dock-dot.is-current .kn-space-mono")?.textContent?.trim() ?? null,
      svg: document.querySelectorAll(".kn-dock-dot.is-current svg").length,
    };
  });
  check(
    "设置：清空空间图标后回落显示名首字母 monogram（smoke-vault → S，不再有 library 立方体）",
    monoAfterClear.icon === null && monoAfterClear.head === "S" && monoAfterClear.dock === "S" && monoAfterClear.svg === 0,
    JSON.stringify(monoAfterClear),
  );
  await page.locator(".kn-space-head").hover();
  await page.locator(".kn-space-head-more").click();
  await page.locator(".kn-context-menu .kn-menu-item", { hasText: "重命名空间…" }).first().click();
  await page.waitForSelector(".kn-space-name-input", { timeout: 5000 });
  await page.locator(".kn-space-name-input").fill("冒烟空间");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => !document.querySelector(".kn-space-name-input"), null, { timeout: 3000 });
  await sleep(600);
  const nameRows = await page.evaluate(() => {
    const s = window.__kn.getState();
    return {
      name: s.spaceNames?.[s.vault] ?? null,
      title: document.querySelector(".kn-space-head-title")?.textContent?.trim() ?? "",
      vaultName: document.querySelector(".kn-vault-name")?.textContent?.trim() ?? "",
    };
  });
  const settingsWithName = readFileSync(settingsFile, "utf8");
  check(
    "空间重命名：空间菜单行内改名写进 settings.json（spaceNames），空间头与标题栏同步",
    settingsWithName.includes('"spaceNames"') && settingsWithName.includes("冒烟空间") && nameRows.name === "冒烟空间" && nameRows.title === "冒烟空间" && nameRows.vaultName === "冒烟空间",
    JSON.stringify(nameRows),
  );
  await page.evaluate(() => window.__kn.setSpaceName(window.__kn.getState().vault, ""));
  await sleep(300);
  const nameBack = await page.evaluate(() => ({
    title: document.querySelector(".kn-space-head-title")?.textContent?.trim() ?? "",
    vaultName: document.querySelector(".kn-vault-name")?.textContent?.trim() ?? "",
  }));
  check("空间重命名：传空串恢复文件夹名（冒烟空间 → smoke-vault）", nameBack.title === "smoke-vault" && nameBack.vaultName === "smoke-vault", JSON.stringify(nameBack));

  // ── 命令面板：空间 kind（ArcMD palette.go:190-196）────────────────
  await page.evaluate((p) => window.__kn.openVaultAt(p), otherVault);
  await page.waitForFunction(
    (p) => {
      const s = window.__kn.getState();
      return s.phase === "ready" && s.vault === p;
    },
    otherVault,
    { timeout: 15000 },
  );
  await sleep(600);
  await page.evaluate(() => window.__kn.openPalette("all"));
  await page.waitForSelector(".kn-palette-item", { timeout: 8000 });
  const spaceIdle = await page.evaluate(() => {
    const rows = [...document.querySelectorAll(".kn-palette-item")];
    const kinds = rows.map((r) => r.querySelector(".kn-palette-kind")?.textContent?.trim() ?? "");
    const sp = rows[kinds.indexOf("空间")];
    return {
      count: kinds.filter((k) => k === "空间").length,
      title: sp?.querySelector(".kn-palette-title")?.textContent?.trim() ?? "",
      total: rows.length,
    };
  });
  await page.screenshot({ path: join(root, "samples", "reports", "smoke-spacekind-idle.png") });
  await page.locator(".kn-palette-input input").fill("切换");
  await page.waitForTimeout(300);
  const spaceQuery = await page.evaluate(() => {
    const rows = [...document.querySelectorAll(".kn-palette-item")];
    return rows
      .filter((r) => r.querySelector(".kn-palette-kind")?.textContent?.trim() === "空间")
      .map((r) => r.querySelector(".kn-palette-title")?.textContent?.trim() ?? "");
  });
  await page.screenshot({ path: join(root, "samples", "reports", "smoke-spacekind-query.png") });
  await page.evaluate(() => {
    const row = [...document.querySelectorAll(".kn-palette-item")].find(
      (el) => el.querySelector(".kn-palette-kind")?.textContent?.trim() === "空间",
    );
    row?.click();
  });
  await page.waitForFunction(
    (p) => {
      const s = window.__kn.getState();
      return s.phase === "ready" && s.vault === p;
    },
    vault,
    { timeout: 15000 },
  );
  await sleep(600);
  const spaceSwitched = await page.evaluate(() => ({
    vault: window.__kn.getState().vault,
    palette: Boolean(document.querySelector(".kn-palette")),
  }));
  check(
    "命令面板：空间 kind —— 其它库列「切换到 smoke-vault」，查询「切换」仍列出，点选后切回该库并关面板（ArcMD palette.go:190-196）",
    spaceIdle.count === 1 &&
      spaceIdle.title === "切换到 smoke-vault" &&
      spaceQuery.length >= 1 &&
      spaceQuery[0] === "切换到 smoke-vault" &&
      spaceSwitched.vault === vault &&
      !spaceSwitched.palette,
    JSON.stringify({ spaceIdle, spaceQuery, spaceSwitched }),
  );

  // ── 复制路径（ArcMD copypath.go）：树节点右键 → 剪贴板写入（注入 spy）+ toast ──
  await page.evaluate(() => {
    window.__knCopy = [];
    window.__kn.setCopyText((text) => {
      window.__knCopy.push(text);
      return Promise.resolve();
    });
  });
  const copyRow = page.locator(".kn-tree-row").first();
  await copyRow.waitFor({ timeout: 5000 });
  const copyTargetPath = await copyRow.getAttribute("data-path");
  await copyRow.click({ button: "right" });
  await page.waitForSelector(".kn-context-menu .kn-menu-item", { timeout: 5000 });
  await page.screenshot({ path: join(root, "samples", "reports", "smoke-copymenu.png") });
  await page.locator(".kn-context-menu .kn-menu-item", { hasText: "复制相对路径" }).first().click();
  await sleep(250);
  const copyRelSmoke = await page.evaluate(() => ({
    calls: window.__knCopy ?? [],
    toast: document.querySelector(".kn-toast")?.textContent?.trim() ?? "",
  }));
  await page.evaluate(() => { window.__knCopy = []; });
  await copyRow.click({ button: "right" });
  await page.waitForSelector(".kn-context-menu .kn-menu-item", { timeout: 5000 });
  await page.locator(".kn-context-menu .kn-menu-item", { hasText: "复制绝对路径" }).first().click();
  await sleep(250);
  const copyAbsSmoke = await page.evaluate(() => {
    const calls = window.__knCopy ?? [];
    window.__kn.setCopyText(null);
    return { calls, toast: document.querySelector(".kn-toast")?.textContent?.trim() ?? "" };
  });
  check(
    "树节点右键「复制相对路径 / 复制绝对路径」→ 剪贴板收到相对与绝对路径，toast 用 ArcMD 文案（copypath.go:15-38、:94-117）",
    Boolean(copyTargetPath) &&
      copyRelSmoke.calls.length === 1 &&
      copyRelSmoke.calls[0] === copyTargetPath.split(/[\\/]/).pop() &&
      copyRelSmoke.toast.includes("已复制相对路径") &&
      copyAbsSmoke.calls.length === 1 &&
      copyAbsSmoke.calls[0] === copyTargetPath &&
      copyAbsSmoke.toast.includes("已复制绝对路径"),
    JSON.stringify({ copyTargetPath, copyRelSmoke, copyAbsSmoke }),
  );

  // ── 文件夹排序方式（ArcMD sidebar.go:3062-3085 sortMenu / treedrag.go:129-160 arrangeNodes）──
  // 归档里放两个带数字的文件：名称自然序（note 2 < note 10）与 Rust list_dir 默认序（note 10 < note 2）不同，
  // 修改时间另设（note 10 最新、嵌套居中、note 2 最旧），三种模式各对一种顺序。
  const sortDir = join(vault, "归档");
  const sortOld = join(sortDir, "note 2.md");
  const sortNew = join(sortDir, "note 10.md");
  writeFileSync(sortOld, "# note 2\n", "utf8");
  writeFileSync(sortNew, "# note 10\n", "utf8");
  const nowSec = Date.now() / 1000;
  utimesSync(sortOld, nowSec - 7200, nowSec - 7200);
  utimesSync(join(sortDir, "嵌套.md"), nowSec - 3600, nowSec - 3600);
  utimesSync(join(sortDir, "改名冒烟.md"), nowSec - 1800, nowSec - 1800);
  utimesSync(sortNew, nowSec - 60, nowSec - 60);
  if (!(await page.evaluate(() => window.__kn.getState().sidebarOpen))) {
    await page.evaluate(() => window.__kn.toggleSidebar());
    await sleep(300);
  }
  const sortRows = async (dir) =>
    page.evaluate((d) => {
      const s = window.__kn.getState();
      const prefix = d + "\\";
      const rows = [...document.querySelectorAll(".kn-tree-row")].map((el) => el.getAttribute("data-path") ?? "");
      return {
        names: rows.filter((p) => p.startsWith(prefix)).map((p) => p.slice(prefix.length)),
        sort: s.treeSorts?.[s.vault]?.[d.toLowerCase()] ?? null,
      };
    }, dir);
  const openSortMenu = async () => {
    await page.locator(".kn-tree-row", { hasText: "归档" }).first().click({ button: "right" });
    await page.waitForSelector(".kn-context-menu .kn-menu-item", { timeout: 5000 });
    await page.locator(".kn-context-menu .kn-menu-sub-toggle").click();
    await page.waitForSelector(".kn-menu-subitems .kn-submenu-item", { timeout: 3000 });
  };
  await page.locator(".kn-space-head").hover();
  await page.locator(".kn-space-head-more").click();
  await page.locator(".kn-context-menu .kn-menu-item", { hasText: "刷新" }).first().click();
  await page.waitForSelector(".kn-tree-row:has-text('note 10.md')", { timeout: 8000 });
  if (!(await page.evaluate((d) => window.__kn.getState().expanded.includes(d), sortDir))) {
    await page.locator(".kn-tree-row", { hasText: "归档" }).first().click();
    await page.waitForFunction((d) => window.__kn.getState().expanded.includes(d), sortDir, { timeout: 5000 });
    await sleep(300);
  }
  await sleep(250); // 刷新后展开目录的 children 是异步补齐的，等树行稳定再读默认序
  const sortDefault = await sortRows(sortDir);
  await openSortMenu();
  await page.screenshot({ path: join(root, "samples", "reports", "smoke-sortmenu.png") });
  const sortChoices = await page.evaluate(() =>
    [...document.querySelectorAll(".kn-menu-subitems .kn-submenu-item")].map((el) => ({
      label: (el.textContent ?? "").trim(),
      checked: el.getAttribute("aria-checked"),
    })),
  );
  await page.locator(".kn-menu-subitems .kn-submenu-item", { hasText: "按名称" }).first().click();
  await sleep(400);
  const sortByName = await sortRows(sortDir);
  await openSortMenu();
  await page.locator(".kn-menu-subitems .kn-submenu-item", { hasText: "按修改时间" }).first().click();
  await sleep(400);
  const sortByModified = await sortRows(sortDir);
  const settingsWithSort = readFileSync(settingsFile, "utf8");
  check(
    "树节点右键「排序方式」：三个单选项（手动排序 / 按名称 / 按修改时间（新→旧）），选中项记进 settings.treeSorts，子菜单就地展开（ArcMD sidebar.go:3062-3085）",
    sortChoices.length === 3 &&
      sortChoices[0].label.endsWith("手动排序") &&
      sortChoices[0].checked === "true" &&
      sortChoices[1].label === "按名称" &&
      sortChoices[2].label === "按修改时间（新→旧）" &&
      sortDefault.names.join("|") === "note 10.md|note 2.md|嵌套.md|改名冒烟.md" &&
      sortByName.sort === "name" &&
      sortByName.names.join("|") === "note 2.md|note 10.md|嵌套.md|改名冒烟.md" &&
      sortByModified.sort === "modified" &&
      sortByModified.names.join("|") === "note 10.md|改名冒烟.md|嵌套.md|note 2.md" &&
      settingsWithSort.includes('"treeSorts"') &&
      settingsWithSort.includes('"modified"'),
    JSON.stringify({ sortChoices, sortDefault, sortByName, sortByModified }),
  );
  await openSortMenu();
  await page.locator(".kn-menu-subitems .kn-submenu-item", { hasText: "手动排序" }).first().click();
  await sleep(400);
  const sortManual = await sortRows(sortDir);
  check(
    "「手动排序」删掉该目录的覆盖（treeSorts 不再记它），树回到 Rust list_dir 的默认序（ArcMD sortNames[\"\"]，KN 没有拖动排序：登记差异）",
    sortManual.sort === null && sortManual.names.join("|") === "note 10.md|note 2.md|嵌套.md|改名冒烟.md",
    JSON.stringify(sortManual),
  );

  // ── 最近删除…（ArcMD library.go:982-1160 libTrash → KN 的库内 .kn/trash）──
  // 写一篇临时笔记 → 右键删除（走确认框）→ 空间菜单「最近删除…」→ 恢复 → 再删 → 彻底删除（走确认框）。
  const trashNote = join(vault, "回收测试.md");
  const trashBody = "# 回收测试\n\n删除后应该进最近删除。\n";
  writeFileSync(trashNote, trashBody, "utf8");
  if (!(await page.evaluate(() => window.__kn.getState().sidebarOpen))) {
    await page.evaluate(() => window.__kn.toggleSidebar());
    await sleep(300);
  }
  const openSpaceMenuItem = async (label) => {
    await page.locator(".kn-space-head").hover();
    await page.locator(".kn-space-head-more").click();
    await page.waitForSelector(".kn-context-menu .kn-menu-item", { timeout: 5000 });
    await page.locator(".kn-context-menu .kn-menu-item", { hasText: label }).first().click();
  };
  await openSpaceMenuItem("刷新");
  await page.waitForSelector('.kn-tree-row:has-text("回收测试.md")', { timeout: 8000 });
  const trashDeleteViaUi = async () => {
    await page.locator(".kn-tree-row", { hasText: "回收测试.md" }).first().click({ button: "right" });
    await page.waitForSelector(".kn-context-menu .kn-menu-item", { timeout: 5000 });
    await page.locator(".kn-context-menu .kn-menu-item", { hasText: /^删除$/ }).first().click();
    await page.waitForSelector(".kn-dialog", { timeout: 5000 });
    const confirmText = await page.evaluate(() => ({
      title: document.querySelector(".kn-dialog .kn-dialog-title")?.textContent?.trim() ?? "",
      message: document.querySelector(".kn-dialog .kn-dialog-message")?.textContent ?? "",
    }));
    await page.locator(".kn-dialog .kn-btn.is-primary").click();
    await page.waitForSelector('.kn-tree-row:has-text("回收测试.md")', { state: "detached", timeout: 5000 });
    await sleep(300);
    return confirmText;
  };
  const deleteConfirm = await trashDeleteViaUi();
  await openSpaceMenuItem("最近删除…");
  await page.waitForSelector(".kn-trash-item", { timeout: 5000 });
  const trashOpened = await page.evaluate(() => {
    const s = window.__kn.getState();
    const row = document.querySelector(".kn-trash-item");
    return {
      open: s.trashOpen,
      title: document.querySelector("#kn-trash-title")?.textContent?.trim() ?? "",
      items: s.trashItems.map((item) => ({ name: item.name, rel: item.rel, isDir: item.isDir })),
      name: row?.querySelector(".kn-trash-name")?.textContent?.trim() ?? "",
      meta: row?.querySelector(".kn-trash-meta")?.textContent?.trim() ?? "",
      restore: row?.querySelector('[aria-label^="恢复 "]')?.getAttribute("aria-label") ?? "",
      purge: row?.querySelector(".kn-trash-act.is-danger")?.getAttribute("aria-label") ?? "",
    };
  });
  await page.screenshot({ path: join(root, "samples", "reports", "smoke-trash.png") });
  check(
    "删除 → 最近删除：右键「删除」的确认框改说「删除后可在「最近删除」里恢复（保留 30 天）」，确认后文件进库内 .kn/trash（不再直接删掉）；空间菜单「最近删除…」打开 520 宽对话框，行里有文件名、原相对路径·删除时间与 恢复 / 彻底删除（ArcMD library.go:982-1160 libTrash）",
    deleteConfirm.title === "删除笔记" &&
      deleteConfirm.message.includes("删除后可在「最近删除」里恢复（保留 30 天）") &&
      !existsSync(trashNote) &&
      existsSync(join(vault, ".kn", "trash")) &&
      trashOpened.open === true &&
      trashOpened.title === "最近删除" &&
      trashOpened.items.length === 1 &&
      trashOpened.items[0].name === "回收测试.md" &&
      trashOpened.items[0].rel === "回收测试.md" &&
      trashOpened.items[0].isDir === false &&
      trashOpened.name === "回收测试.md" &&
      trashOpened.meta.startsWith("回收测试.md · 今天 ") &&
      trashOpened.restore === "恢复 回收测试.md" &&
      trashOpened.purge === "彻底删除 回收测试.md",
    JSON.stringify({ deleteConfirm, trashOpened }),
  );
  await page.locator('[aria-label="恢复 回收测试.md"]').click();
  await page.waitForSelector(".kn-tree-row:has-text('回收测试.md')", { timeout: 6000 });
  await page.waitForSelector(".kn-trash-empty", { timeout: 6000 });
  const trashRestored = await page.evaluate(() => ({
    items: window.__kn.getState().trashItems.length,
    empty: document.querySelector(".kn-trash-empty")?.textContent?.trim() ?? "",
  }));
  trashRestored.file = existsSync(trashNote);
  trashRestored.body = existsSync(trashNote) ? readFileSync(trashNote, "utf8") : "";
  check(
    "最近删除「恢复」：放回原处（内容不变）、条目从列表消失、对话框显示「这里什么都没有」、树行回来（ArcMD library.go:1129-1133 restoreDeleted → trashbin.RestorePreservingItem）",
    trashRestored.file && trashRestored.body === trashBody && trashRestored.items === 0 && trashRestored.empty === "这里什么都没有",
    JSON.stringify(trashRestored),
  );
  await page.keyboard.press("Escape");
  await page.waitForSelector(".kn-trash", { state: "detached", timeout: 3000 });
  await trashDeleteViaUi();
  await openSpaceMenuItem("最近删除…");
  await page.waitForSelector(".kn-trash-item", { timeout: 5000 });
  await page.locator('[aria-label="彻底删除 回收测试.md"]').click();
  await page.waitForSelector(".kn-dialog:not(.kn-trash)", { timeout: 5000 });
  const purgeConfirm = await page.evaluate(() => ({
    title: document.querySelector(".kn-dialog:not(.kn-trash) .kn-dialog-title")?.textContent?.trim() ?? "",
    message: document.querySelector(".kn-dialog:not(.kn-trash) .kn-dialog-message")?.textContent ?? "",
  }));
  await page.locator(".kn-dialog:not(.kn-trash) .kn-btn.is-primary").click();
  await page.waitForSelector(".kn-trash-empty", { timeout: 5000 });
  const trashPurged = await page.evaluate(() => ({
    items: window.__kn.getState().trashItems.length,
    empty: document.querySelector(".kn-trash-empty")?.textContent?.trim() ?? "",
    stillOpen: window.__kn.getState().trashOpen,
  }));
  trashPurged.file = existsSync(trashNote);
  check(
    "最近删除「彻底删除」：先弹确认框（标题 彻底删除、消息 确定彻底删除「回收测试.md」吗？此操作无法撤销。），确认后 .kn/trash 里的副本没了、列表变空、对话框还开着，原文没有回来（ArcMD library.go:1104-1125 彻底删除的副本）",
    purgeConfirm.title === "彻底删除" &&
      purgeConfirm.message === "确定彻底删除「回收测试.md」吗？此操作无法撤销。" &&
      trashPurged.file === false &&
      trashPurged.items === 0 &&
      trashPurged.empty === "这里什么都没有" &&
      trashPurged.stillOpen === true,
    JSON.stringify({ purgeConfirm, trashPurged }),
  );
  await page.keyboard.press("Escape");
  await page.waitForSelector(".kn-trash", { state: "detached", timeout: 3000 });
  await sleep(200);

  // ── 清理未引用附件…（ArcMD attachments_cleanup.go:334-600）──
  const cleanupDir = join(vault, "assets");
  mkdirSync(cleanupDir, { recursive: true });
  const orphanPng = join(cleanupDir, "未引用图.png");
  const orphanGif = join(cleanupDir, "未引用二.gif");
  const usedPng = join(cleanupDir, "引用图.png");
  writeFileSync(orphanPng, "u".repeat(1500));
  writeFileSync(orphanGif, "g".repeat(2048));
  writeFileSync(usedPng, "used");
  writeFileSync(join(vault, "引用图.md"), "# 引用图\n\n![图](assets/引用图.png)\n", "utf8");
  await openSpaceMenuItem("清理未引用附件…");
  await page.waitForSelector(".kn-cleanup", { timeout: 5000 });
  await page.waitForTimeout(250);
  const cleanupOpened = await page.evaluate(() => {
    const el = document.querySelector(".kn-cleanup");
    const rows = [...document.querySelectorAll(".kn-cleanup-item")];
    const btn = document.querySelector(".kn-cleanup .kn-dialog-actions .is-primary");
    return {
      open: window.__kn.getState().cleanupOpen,
      items: window.__kn.getState().cleanupItems.map((item) => ({ rel: item.rel, size: item.size })),
      title: document.querySelector("#kn-cleanup-title")?.textContent?.trim() ?? "",
      hint: document.querySelector(".kn-cleanup-hint")?.textContent?.trim() ?? "",
      rels: rows.map((row) => row.querySelector(".kn-cleanup-rel")?.textContent?.trim() ?? ""),
      sizes: rows.map((row) => row.querySelector(".kn-cleanup-size")?.textContent?.trim() ?? ""),
      count: document.querySelector(".kn-cleanup-count")?.textContent?.trim() ?? "",
      button: btn?.textContent?.trim() ?? "",
      buttonDisabled: btn?.disabled ?? null,
      allChecked: document.querySelector(".kn-cleanup-head input[type=checkbox]")?.checked ?? null,
      w: el ? Math.round(el.getBoundingClientRect().width) : 0,
      reveal: rows[0]?.querySelector(".kn-cleanup-reveal")?.getAttribute("aria-label") ?? "",
    };
  });
  await page.screenshot({ path: join(root, "samples", "reports", "smoke-cleanup.png") });
  check(
    "清理未引用附件…（ArcMD attachments_cleanup.go:334-384 scanUnusedAttachments）：空间菜单打开 520 宽对话框，assets/ 下只有没被任何笔记提到的两个文件（引用图.png 写在 引用图.md 里，不算）；提示「共发现 2 个未引用附件，合计 3.5 KB」、默认全选、已选 2 / 2 项（3.5 KB）、主按钮「移至废纸篓 (2)」、行里带相对路径 / 大小 / 在文件夹中显示",
    cleanupOpened.open === true &&
      cleanupOpened.title === "清理未引用附件" &&
      cleanupOpened.w >= 519 && cleanupOpened.w <= 521 &&
      cleanupOpened.items.length === 2 &&
      cleanupOpened.items[0].rel === "assets/未引用二.gif" &&
      cleanupOpened.items[0].size === 2048 &&
      cleanupOpened.items[1].rel === "assets/未引用图.png" &&
      cleanupOpened.items[1].size === 1500 &&
      cleanupOpened.hint === "共发现 2 个未引用附件，合计 3.5 KB；清理后将移入「最近删除」，30 天内可恢复。" &&
      cleanupOpened.rels.join("|") === "assets/未引用二.gif|assets/未引用图.png" &&
      cleanupOpened.sizes.join("|") === "2.0 KB|1.5 KB" &&
      cleanupOpened.count === "已选 2 / 2 项（3.5 KB）" &&
      cleanupOpened.button === "移至废纸篓 (2)" &&
      cleanupOpened.buttonDisabled === false &&
      cleanupOpened.allChecked === true &&
      cleanupOpened.reveal === "在文件夹中显示 assets/未引用二.gif",
    JSON.stringify(cleanupOpened),
  );
  await page.locator(".kn-cleanup-head .kn-cleanup-check input").click();
  await sleep(120);
  const cleanupNone = await page.evaluate(() => {
    const btn = document.querySelector(".kn-cleanup .kn-dialog-actions .is-primary");
    return {
      count: document.querySelector(".kn-cleanup-count")?.textContent?.trim() ?? "",
      button: btn?.textContent?.trim() ?? "",
      buttonDisabled: btn?.disabled ?? null,
    };
  });
  // Rust 按 rel 的 UTF-8 序排：未引用二.gif 在 未引用图.png 前，这里点名勾 未引用图.png
  await page.locator(".kn-cleanup-item", { hasText: "assets/未引用图.png" }).locator("input[type=checkbox]").click();
  await sleep(120);
  const cleanupOne = await page.evaluate(() => {
    const btn = document.querySelector(".kn-cleanup .kn-dialog-actions .is-primary");
    return {
      count: document.querySelector(".kn-cleanup-count")?.textContent?.trim() ?? "",
      button: btn?.textContent?.trim() ?? "",
      buttonDisabled: btn?.disabled ?? null,
    };
  });
  await page.locator(".kn-cleanup .kn-dialog-actions .is-primary").click();
  await sleep(900);
  const cleanupDone = await page.evaluate(() => ({
    open: window.__kn.getState().cleanupOpen,
    items: window.__kn.getState().cleanupItems.length,
    trash: window.__kn.getState().trashItems.map((item) => item.name),
    toast: document.querySelector(".kn-toast")?.textContent?.trim() ?? "",
  }));
  cleanupDone.orphanGone = !existsSync(orphanPng);
  cleanupDone.orphanKept = existsSync(orphanGif);
  cleanupDone.usedKept = existsSync(usedPng);
  check(
    "清理未引用附件：取消全选 → 已选 0 / 2 项（0 B）、按钮禁用；勾回第一项 → 已选 1 / 2 项（1.5 KB）；点「移至废纸篓 (1)」走 trash_delete 只移走选中的 assets/未引用图.png（未选的 引用二.gif 与被引用 引用图.png 都还在），toast 报释放 1.5 KB、提示可在「最近删除」中恢复；cleanupOpen=false、cleanupItems 清空、trashItems 里多出一条",
    cleanupNone.count === "已选 0 / 2 项（0 B）" &&
      cleanupNone.button === "移至废纸篓 (0)" &&
      cleanupNone.buttonDisabled === true &&
      cleanupOne.count === "已选 1 / 2 项（1.5 KB）" &&
      cleanupOne.button === "移至废纸篓 (1)" &&
      cleanupOne.buttonDisabled === false &&
      cleanupDone.open === false &&
      cleanupDone.items === 0 &&
      cleanupDone.orphanGone === true &&
      cleanupDone.orphanKept === true &&
      cleanupDone.usedKept === true &&
      cleanupDone.trash.includes("未引用图.png") &&
      cleanupDone.toast === "已清理 1 个未引用附件（释放 1.5 KB），可在「最近删除」中恢复。",
    JSON.stringify({ cleanupNone, cleanupOne, cleanupDone }),
  );
  await openSpaceMenuItem("最近删除…");
  await page.waitForSelector(".kn-trash-item", { timeout: 5000 });
  const cleanupTrash = await page.evaluate(() => {
    const row = [...document.querySelectorAll(".kn-trash-item")].find(
      (el) => el.querySelector(".kn-trash-name")?.textContent?.trim() === "未引用图.png",
    );
    return {
      name: row?.querySelector(".kn-trash-name")?.textContent?.trim() ?? "",
      meta: row?.querySelector(".kn-trash-meta")?.textContent?.trim() ?? "",
      restore: row?.querySelector('[aria-label^="恢复 "]')?.getAttribute("aria-label") ?? "",
    };
  });
  await page.locator('[aria-label="恢复 未引用图.png"]').click();
  await sleep(700);
  cleanupTrash.back = existsSync(orphanPng) ? readFileSync(orphanPng, "utf8") : "";
  cleanupTrash.backLength = cleanupTrash.back.length;
  await page.keyboard.press("Escape");
  await page.waitForSelector(".kn-trash", { state: "detached", timeout: 3000 });
  await sleep(200);
  check(
    "清理走的附件进「最近删除」（assets/未引用图.png · 今天 HH:MM），点「恢复 未引用图.png」放回原处：文件回到 assets/ 且 1500 字节内容不变（ArcMD attachments_cleanup.go:448-508 移入最近删除 + library.go:1129-1133 恢复）",
    cleanupTrash.name === "未引用图.png" &&
      cleanupTrash.meta.startsWith("assets/未引用图.png · 今天 ") &&
      cleanupTrash.restore === "恢复 未引用图.png" &&
      cleanupTrash.backLength === 1500,
    JSON.stringify(cleanupTrash),
  );
  // ── 清理后收掉变空的附件目录（ArcMD attachments_cleanup.go:418-445 addCleanableAttachmentAncestors、:485-497）──
  const emptyDir = join(cleanupDir, "孤儿目录");
  const emptyPng = join(emptyDir, "孤儿图.png");
  mkdirSync(emptyDir, { recursive: true });
  writeFileSync(emptyPng, "n".repeat(1200));
  await openSpaceMenuItem("清理未引用附件…");
  await page.waitForSelector(".kn-cleanup", { timeout: 5000 });
  await sleep(200);
  const emptyOpened = await page.evaluate(() => ({
    open: window.__kn.getState().cleanupOpen,
    rels: [...document.querySelectorAll(".kn-cleanup-item .kn-cleanup-rel")].map((el) => el.textContent?.trim() ?? ""),
    hint: document.querySelector(".kn-cleanup-hint")?.textContent?.trim() ?? "",
    count: document.querySelector(".kn-cleanup-count")?.textContent?.trim() ?? "",
    button: document.querySelector(".kn-cleanup .kn-dialog-actions .is-primary")?.textContent?.trim() ?? "",
  }));
  await page.locator(".kn-cleanup-head .kn-cleanup-check input").click();
  await sleep(120);
  await page.locator(".kn-cleanup-item", { hasText: "assets/孤儿目录/孤儿图.png" }).locator("input[type=checkbox]").click();
  await sleep(120);
  const emptyOne = await page.evaluate(() => ({
    count: document.querySelector(".kn-cleanup-count")?.textContent?.trim() ?? "",
    button: document.querySelector(".kn-cleanup .kn-dialog-actions .is-primary")?.textContent?.trim() ?? "",
    buttonDisabled: document.querySelector(".kn-cleanup .kn-dialog-actions .is-primary")?.disabled ?? null,
  }));
  await page.locator(".kn-cleanup .kn-dialog-actions .is-primary").click();
  await sleep(900);
  const emptyDone = await page.evaluate(() => ({
    open: window.__kn.getState().cleanupOpen,
    items: window.__kn.getState().cleanupItems.length,
    toast: document.querySelector(".kn-toast")?.textContent?.trim() ?? "",
  }));
  emptyDone.fileGone = !existsSync(emptyPng);
  emptyDone.dirGone = !existsSync(emptyDir);
  emptyDone.assetsKept = existsSync(cleanupDir);
  emptyDone.orphanKept = existsSync(orphanGif);
  emptyDone.usedKept = existsSync(usedPng);
  check(
    "清理未引用附件后收掉变空的附件祖先目录（ArcMD attachments_cleanup.go:418-445 addCleanableAttachmentAncestors、:485-497）：assets/孤儿目录/孤儿图.png（1.2 KB）等三项（恢复回来的 未引用图.png 也没被引用），只勾前者清掉 → 孤儿图.png 进最近删除、空的 assets/孤儿目录 被删掉，assets/ 与 未引用二.gif、引用图.png 都还在，toast 报 1.2 KB",
    emptyOpened.open === true &&
      emptyOpened.rels.length === 3 &&
      emptyOpened.rels[0] === "assets/孤儿目录/孤儿图.png" &&
      emptyOpened.rels[1] === "assets/未引用二.gif" &&
      emptyOpened.rels[2] === "assets/未引用图.png" &&
      emptyOpened.hint === "共发现 3 个未引用附件，合计 4.6 KB；清理后将移入「最近删除」，30 天内可恢复。" &&
      emptyOpened.count === "已选 3 / 3 项（4.6 KB）" &&
      emptyOpened.button === "移至废纸篓 (3)" &&
      emptyOne.count === "已选 1 / 3 项（1.2 KB）" &&
      emptyOne.button === "移至废纸篓 (1)" &&
      emptyOne.buttonDisabled === false &&
      emptyDone.open === false &&
      emptyDone.items === 0 &&
      emptyDone.fileGone === true &&
      emptyDone.dirGone === true &&
      emptyDone.assetsKept === true &&
      emptyDone.orphanKept === true &&
      emptyDone.usedKept === true &&
      emptyDone.toast === "已清理 1 个未引用附件（释放 1.2 KB），可在「最近删除」中恢复。",
    JSON.stringify({ emptyOpened, emptyOne, emptyDone }),
  );
  // ── 页面缩放（ArcMD pagezoom.go:14-158 / prefs.go:24-27）──
  await page.locator('button[aria-label="更多"]').click();
  await page.waitForSelector(".kn-menu-zoom", { timeout: 5000 });
  const zoomBefore = await page.evaluate(() => ({
    pct: document.querySelector(".kn-zoom-reset")?.textContent?.trim() ?? "",
    state: window.__kn.getState().pageZoom,
  }));
  await page.locator('.kn-menu-zoom [aria-label="放大页面"]').click();
  await page.waitForTimeout(120);
  await page.locator('.kn-menu-zoom [aria-label="放大页面"]').click();
  await page.waitForTimeout(200);
  const zoomSmoke = await page.evaluate(() => {
    const ed = document.querySelector(".kn-editor");
    const pm = document.querySelector(".kn-editor .milkdown .ProseMirror");
    return {
      pct: document.querySelector(".kn-zoom-reset")?.textContent?.trim() ?? "",
      state: window.__kn.getState().pageZoom,
      css: getComputedStyle(pm).zoom,
      menuOpen: Boolean(document.querySelector(".kn-menu-zoom")),
      edSw: ed.scrollWidth,
      edCw: ed.clientWidth,
      pmW: Math.round(pm.getBoundingClientRect().width),
    };
  });
  await page.screenshot({ path: join(root, "samples", "reports", "smoke-zoom.png") });
  let zoomSettingsAfter = "";
  for (let i = 0; i < 25; i++) {
    zoomSettingsAfter = readFileSync(settingsFile, "utf8");
    if (zoomSettingsAfter.includes('"pageZoom"') && zoomSettingsAfter.includes("1.2")) break;
    await sleep(100);
  }
  check(
    "页面缩放：更多菜单「页面缩放」→ 点两次放大到 120%（.milkdown .ProseMirror 的 CSS zoom = 1.2，菜单不关，编辑区 scrollWidth == clientWidth 无横向滚动条），pageZoom 写进 settings.json（ArcMD pagezoom.go:14-158、prefs.go:24-27）",
    zoomBefore.pct === "100%" &&
      zoomBefore.state === 1 &&
      zoomSmoke.pct === "120%" &&
      zoomSmoke.state === 1.2 &&
      zoomSmoke.css === "1.2" &&
      zoomSmoke.menuOpen &&
      zoomSmoke.edSw <= zoomSmoke.edCw + 1 &&
      zoomSettingsAfter.includes('"pageZoom"') &&
      zoomSettingsAfter.includes("1.2"),
    JSON.stringify({ zoomBefore, zoomSmoke }),
  );
  await page.locator(".kn-zoom-reset").click();
  let zoomResetSettings = "";
  for (let i = 0; i < 25; i++) {
    zoomResetSettings = readFileSync(settingsFile, "utf8");
    if (zoomResetSettings.includes('"pageZoom": 1')) break;
    await sleep(100);
  }
  const zoomSmokeReset = await page.evaluate(() => ({
    pct: document.querySelector(".kn-zoom-reset")?.textContent?.trim() ?? "",
    state: window.__kn.getState().pageZoom,
    css: getComputedStyle(document.querySelector(".kn-editor .milkdown .ProseMirror")).zoom,
  }));
  check(
    "页面缩放：点「重置为 100%」→ 100%（.ProseMirror zoom = 1），settings.json 的 pageZoom 也回到 1",
    zoomSmokeReset.pct === "100%" &&
      zoomSmokeReset.state === 1 &&
      zoomSmokeReset.css === "1" &&
      zoomResetSettings.includes('"pageZoom": 1'),
    JSON.stringify(zoomSmokeReset),
  );
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);

  // ── 页面缩放补全：右上角百分比胶囊 + pageZoomMenu 五预设（ArcMD pagezoom.go:123-177）──
  await page.locator('button[aria-label="更多"]').click();
  await page.waitForSelector(".kn-menu-zoom", { timeout: 5000 });
  await page.locator('.kn-menu-zoom [aria-label="放大页面"]').click();
  await page.locator('.kn-menu-zoom [aria-label="放大页面"]').click();
  await page.waitForTimeout(200);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);
  const zoomPillBefore = await page.evaluate(() => {
    const pill = document.querySelector(".kn-zoom-pill");
    const r = pill?.getBoundingClientRect();
    return {
      text: pill?.textContent?.trim() ?? "",
      label: pill?.getAttribute("aria-label") ?? "",
      title: pill?.getAttribute("title") ?? "",
      h: Math.round(r?.height ?? 0),
    };
  });
  await page.locator(".kn-zoom-pill").click();
  await page.waitForSelector(".kn-zoom-pop", { timeout: 3000 });
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(root, "samples", "reports", "smoke-zoom-pill.png") });
  const zoomPopSmoke = await page.evaluate(() => {
    const menu = document.querySelector(".kn-zoom-pop");
    const items = Array.from(menu?.querySelectorAll("[role^='menuitem']") ?? []);
    return {
      labels: items.map((el) => (el.textContent ?? "").replace("✓", "").trim()),
      checked: items.filter((el) => el.getAttribute("aria-checked") === "true").map((el) => (el.textContent ?? "").replace("✓", "").trim()),
    };
  });
  check(
    "页面缩放胶囊：120% 时编辑区右上角出现「120%」胶囊（label 页面缩放、tooltip 页面缩放：120%、28 高）；点开 pageZoomMenu 有 放大页面 / 缩小页面 / 重置为 100% 与 75% 100% 125% 150% 200% 五个预设（ArcMD pagezoom.go:123-177）",
    zoomPillBefore.text === "120%" &&
      zoomPillBefore.label === "页面缩放" &&
      zoomPillBefore.title === "页面缩放：120%" &&
      zoomPillBefore.h === 28 &&
      JSON.stringify(zoomPopSmoke.labels) === JSON.stringify(["放大页面", "缩小页面", "重置为 100%", "75%", "100%", "125%", "150%", "200%"]) &&
      zoomPopSmoke.checked.length === 0,
    JSON.stringify({ zoomPillBefore, zoomPopSmoke }),
  );
  await page.locator('.kn-zoom-pop [data-zoom-pct="125"]').click();
  await page.waitForTimeout(200);
  let zoomPillSettings = "";
  for (let i = 0; i < 25; i++) {
    zoomPillSettings = readFileSync(settingsFile, "utf8");
    if (zoomPillSettings.includes('"pageZoom": 1.25')) break;
    await sleep(100);
  }
  const zoomPill125 = await page.evaluate(() => {
    const pill = document.querySelector(".kn-zoom-pill");
    return {
      pill: pill?.textContent?.trim() ?? "",
      state: window.__kn.getState().pageZoom,
      css: getComputedStyle(document.querySelector(".kn-editor .milkdown .ProseMirror")).zoom,
      pop: Boolean(document.querySelector(".kn-zoom-pop")),
    };
  });
  check(
    "页面缩放胶囊预设 125%：pageZoom = 1.25、正文 CSS zoom = 1.25、胶囊变「125%」、菜单收起，settings.json 写入 pageZoom 1.25（ArcMD pagezoom.go:144-150）",
    zoomPill125.pill === "125%" &&
      zoomPill125.state === 1.25 &&
      zoomPill125.css === "1.25" &&
      zoomPill125.pop === false &&
      zoomPillSettings.includes('"pageZoom": 1.25'),
    JSON.stringify({ zoomPill125, zoomPillSettingsHas125: zoomPillSettings.includes('"pageZoom": 1.25') }),
  );
  await page.locator(".kn-zoom-pill").click();
  await page.waitForSelector(".kn-zoom-pop", { timeout: 3000 });
  await page.waitForTimeout(250);
  const zoomPopChecked = await page.evaluate(() => {
    const items = Array.from(document.querySelectorAll(".kn-zoom-pop [role^='menuitem']"));
    return items.filter((el) => el.getAttribute("aria-checked") === "true").map((el) => (el.textContent ?? "").replace("✓", "").trim());
  });
  await page.locator('.kn-zoom-pop [role="menuitem"]', { hasText: "重置为 100%" }).click();
  await page.waitForTimeout(200);
  const zoomPillGone = await page.evaluate(() => ({
    state: window.__kn.getState().pageZoom,
    pill: document.querySelectorAll(".kn-zoom-pill").length,
    pop: document.querySelectorAll(".kn-zoom-pop").length,
    css: getComputedStyle(document.querySelector(".kn-editor .milkdown .ProseMirror")).zoom,
  }));
  check(
    "页面缩放胶囊：125% 时菜单给「125%」预设打勾；点「重置为 100%」→ 100%，胶囊与菜单一起消失，.ProseMirror zoom 回 1",
    JSON.stringify(zoomPopChecked) === JSON.stringify(["125%"]) &&
      zoomPillGone.state === 1 &&
      zoomPillGone.pill === 0 &&
      zoomPillGone.pop === 0 &&
      zoomPillGone.css === "1",
    JSON.stringify({ zoomPopChecked, zoomPillGone }),
  );

  // ── 命令面板空查询的「最近」= 最近展示过的文档（ArcMD search.go:857-875 recentPlaces / palette.go:962-971）──
  await page.evaluate(
    ([a, b, c]) => {
      window.__kn.openFile(a);
      window.__kn.openFile(b);
      window.__kn.openFile(c);
    },
    [note, second, nestedNote],
  );
  await sleep(300);
  await page.evaluate(() => window.__kn.openPalette("all"));
  await page.waitForSelector(".kn-palette-item", { timeout: 8000 });
  const recentPlacesIdle = await page.evaluate(() => {
    const rows = [...document.querySelectorAll(".kn-palette-item")];
    return {
      active: window.__kn.getState().active ?? "",
      count: rows.filter((r) => r.querySelector(".kn-palette-kind")?.textContent?.trim() === "最近").length,
      titles: rows
        .filter((r) => r.querySelector(".kn-palette-kind")?.textContent?.trim() === "最近")
        .map((r) => r.querySelector(".kn-palette-title")?.textContent?.trim() ?? ""),
    };
  });
  await page.screenshot({ path: join(root, "samples", "reports", "smoke-recentplaces.png") });
  check(
    "命令面板空查询的「最近」：最近展示过的文档（导航历史倒序、不含当前这篇、最多 4 篇），不是按修改时间排的笔记（ArcMD search.go:857-875 recentPlaces / palette.go:962-971）",
    recentPlacesIdle.active.replace(/\\/g, "/").endsWith("归档/嵌套.md") &&
      recentPlacesIdle.titles.slice(0, 2).join("|") === "第二篇|冒烟" &&
      recentPlacesIdle.count <= 4 &&
      !recentPlacesIdle.titles.includes("嵌套"),
    JSON.stringify(recentPlacesIdle),
  );
  await page.evaluate(() => {
    [...document.querySelectorAll(".kn-palette-item")]
      .find((r) => r.querySelector(".kn-palette-kind")?.textContent?.trim() === "最近")
      ?.click();
  });
  await sleep(400);
  const recentPlacesOpened = await page.evaluate(() => ({
    active: window.__kn.getState().active ?? "",
    palette: Boolean(document.querySelector(".kn-palette")),
  }));
  await page.evaluate(() => window.__kn.openPalette("all"));
  await page.waitForSelector(".kn-palette-item", { timeout: 8000 });
  const recentPlacesAfter = await page.evaluate(() => {
    const rows = [...document.querySelectorAll(".kn-palette-item")];
    return {
      active: window.__kn.getState().active ?? "",
      titles: rows
        .filter((r) => r.querySelector(".kn-palette-kind")?.textContent?.trim() === "最近")
        .map((r) => r.querySelector(".kn-palette-title")?.textContent?.trim() ?? ""),
    };
  });
  await page.evaluate(() => window.__kn.closePalette());
  await sleep(200);
  check(
    "命令面板「最近」行：点它打开那篇笔记并关掉面板；下一次打开时当前这篇被排除，列表随之换人（ArcMD recentPlaces：「without the open one」）",
    recentPlacesOpened.active === second &&
      recentPlacesOpened.palette === false &&
      recentPlacesAfter.active === second &&
      recentPlacesAfter.titles[0] === "嵌套" &&
      recentPlacesAfter.titles[1] === "冒烟" &&
      !recentPlacesAfter.titles.includes("第二篇"),
    JSON.stringify({ recentPlacesOpened, recentPlacesAfter, second }),
  );

  // ── 命令面板模糊打分（ArcMD internal/fuzzy/fuzzy.go:14-134 的字面部分 / palette.go:878-913）──
  const readPaletteRows = () =>
    page.evaluate(() => {
      const rows = [...document.querySelectorAll(".kn-palette-item")];
      const ofKind = (kind) =>
        rows
          .filter((row) => row.querySelector(".kn-palette-kind")?.textContent?.trim() === kind)
          .map((row) => row.querySelector(".kn-palette-title")?.textContent?.trim() ?? "");
      return { docs: ofKind("文档"), commands: ofKind("命令") };
    });
  await page.evaluate(() => window.__kn.openPalette("all"));
  await page.waitForSelector(".kn-palette-item", { timeout: 8000 });
  await page.locator(".kn-palette-input input").fill("快笔");
  await page.waitForTimeout(300);
  const fuzzySubsequence = await readPaletteRows();
  await page.locator(".kn-palette-input input").fill("快建");
  await page.waitForTimeout(300);
  const fuzzyDoc = await readPaletteRows();
  await page.locator(".kn-palette-input input").fill("新建");
  await page.waitForTimeout(300);
  const fuzzyRank = await readPaletteRows();
  await page.screenshot({ path: join(root, "samples", "reports", "smoke-fuzzy.png") });
  await page.evaluate(() => window.__kn.closePalette());
  await sleep(200);
  check(
    "命令面板模糊打分：查询「快笔」这样不连续的按键也能命中命令「快速切换笔记」（ArcMD fuzzy.go:101-134 scoreLiteral：连击 +1+连击×2、串首 +8、词首 +5）；旧 includes 查询是 0 行",
    fuzzySubsequence.commands.length >= 1 && fuzzySubsequence.commands[0] === "快速切换笔记",
    JSON.stringify(fuzzySubsequence),
  );
  check(
    "命令面板模糊打分：查询「快建」按有序子序列命中文档标题「快捷键新建」（kind 文档走 ScoreWithHint：标题整串命中 +5000，ArcMD fuzzy.go:46-75）",
    fuzzyDoc.docs.length >= 1 && fuzzyDoc.docs[0] === "快捷键新建",
    JSON.stringify(fuzzyDoc),
  );
  check(
    "命令面板模糊打分排序：查询「新建」时同分（16×100−4=1596）的「新建笔记」「新建库…」按原顺序并列，排在更长的「新建笔记…」（1595）、新命令「新建文件夹」（1595，同分按原顺序紧随其后）与「从模板新建笔记…」（792）前；旧 includes 顺序把「新建库…」排到最后（ArcMD palette.go:896-913）",
    fuzzyRank.commands.slice(0, 5).join("|") === "新建笔记|新建库…|新建笔记…|新建文件夹|从模板新建笔记…",
    JSON.stringify(fuzzyRank),
  );

  check("控制台 0 错误", dirty.length === 0, dirty.slice(0, 3).join(" | "));

  const failed = results.filter((r) => !r.ok);
  console.log(`\n冒烟 ${results.length - failed.length}/${results.length} 项通过${failed.length ? `，失败：${failed.map((r) => r.name).join("；")}` : ""}`);
} finally {
  if (browser) await browser.close().catch(() => {});
  spawn("taskkill", ["/pid", String(app.pid), "/T", "/F"], { shell: true, stdio: "ignore" });
}
