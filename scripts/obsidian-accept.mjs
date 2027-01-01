/**
 * Obsidian 本地库只读订阅真窗口验收（PLAN §142）：
 * 左侧「添加本地库…」（用 setOpenFile 替身绕开原生系统目录选择框）→ 登记本地 Markdown 库 →
 * 侧栏出现本地订阅源与只读说明 → 点「刷新」重扫（不联网）→ 订阅后选中只显示该库条目 →
 * 点开条目预览正文（不抓取 obsidian:// 链接）→ 源文件内容与 mtime 不被改写 →
 * 移除订阅 → 导出 OPML 不包含本地库 → 再添加一次可重复登记同一目录不重复。
 *
 * 用法：
 *   pnpm dev（1420 端口，另开一个终端）
 *   node scripts/obsidian-accept.mjs
 *   KN_EXE=1 node scripts/obsidian-accept.mjs   # 连已经启动的调试版，自己不再拉进程
 *
 * 报告写到 samples/reports/obsidian-accept.json，截图 samples/reports/obsidian-accept.png。
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXE = path.join(root, "src-tauri", "target", "debug", "kn.exe");
const reports = path.join(root, "samples", "reports");
const vault = path.join(os.tmpdir(), `kn-obsidian-accept-${process.pid}`);
const localFolder = path.join(vault, "外部书架");
const PORT = Number(process.env.KN_CDP_PORT ?? 9246);
const useExe = process.env.KN_EXE === "1";
if (!process.env.KN_CONFIG_DIR) {
  process.env.KN_CONFIG_DIR = path.join(os.tmpdir(), "kn-accept", "obsidian");
}
const settingsFile = path.join(process.env.KN_CONFIG_DIR, "settings.json");

const results = [];
let launched = null;
let browser = null;
const consoleErrors = [];
const externalRequests = [];

function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail: detail ?? null });
  console.log(`${ok ? "✅" : "❌"} ${name}${detail === undefined ? "" : ` — ${detail}`}`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const same = (a, b) => String(a ?? "").toLowerCase() === String(b ?? "").toLowerCase();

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
    if (msg.type() !== "error") return;
    consoleErrors.push(msg.text());
  });
  page.on("pageerror", (error) => consoleErrors.push(String(error)));
  page.on("request", (req) => {
    const url = req.url();
    if (/^https?:\/\//i.test(url) && !/^https?:\/\/(127\.0\.0\.1|localhost|ipc\.localhost|tauri\.localhost)/i.test(url)) {
      externalRequests.push(url);
    }
  });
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
      WEBVIEW2_USER_DATA_FOLDER: path.join(os.tmpdir(), `kn-obsidian-webview-${process.pid}`),
      KN_AUTOMATION: "1",
    },
    stdio: "ignore",
  });
  launched = child;
  return connect();
}

const state = (page) => page.evaluate(() => window.__kn.getState());
const readerState = (page) => page.evaluate(() => window.__kn.reader.state());
const toastText = async (page) => (await state(page)).toast ?? "";
const waitToast = (page, part, timeout = 12000) =>
  waitFor(async () => {
    const text = await toastText(page);
    return text.includes(part) ? text : null;
  }, timeout);
const itemTitles = (page) =>
  page.evaluate(() => Array.from(document.querySelectorAll(".kn-reader-item-title")).map((el) => el.textContent.trim()));
const previewText = (page) => page.locator(".kn-reader-preview").innerText().catch(() => "");
const feedLabels = (page) =>
  page.evaluate(() => Array.from(document.querySelectorAll(".kn-reader-feed")).map((el) => el.getAttribute("aria-label") ?? ""));

async function openReaderViaDebug(page) {
  await page.evaluate(() => window.__kn.openReaderDialog());
  await page.waitForSelector(".kn-dialog.kn-reader", { timeout: 8000 });
}

const dialogGone = (page) => waitFor(async () => (await page.locator(".kn-dialog.kn-reader").count()) === 0, 8000);

/* ── 准备一个本地 Obsidian 风格库（只含 Markdown 与 .obsidian 配置） ── */
function seedLocalVault() {
  rmSync(localFolder, { recursive: true, force: true });
  mkdirSync(path.join(localFolder, "子目录"), { recursive: true });
  mkdirSync(path.join(localFolder, ".obsidian"), { recursive: true });
  writeFileSync(
    path.join(localFolder, "第一篇.md"),
    "---\ntitle: 第一篇标题\ntags: [读书, 笔记]\nsip_read: true\n---\n# 第一篇标题\n\n这是本地库的第一篇正文，写在源文件里不应被改写；它足够长，作为摘要预览也能完整显示。\n",
    "utf8",
  );
  writeFileSync(
    path.join(localFolder, "子目录", "第二篇.md"),
    "# 第二篇\n\n没有 frontmatter 的笔记，标题取首个标题行，正文是普通段落。\n",
    "utf8",
  );
  writeFileSync(path.join(localFolder, ".obsidian", "app.json"), "{}", "utf8");
  writeFileSync(path.join(localFolder, "忽略.txt"), "not markdown", "utf8");
  // 让第一篇明显更旧一些，排序稳定。
  const old = new Date(Date.now() - 48 * 3600 * 1000);
  utimesSync(path.join(localFolder, "第一篇.md"), old, old);
}

function snapshotBytes(files) {
  return files.map((file) => ({ file, bytes: readFileSync(file, "utf8"), mtime: statSync(file).mtimeMs }));
}

try {
  rmSync(vault, { recursive: true, force: true });
  rmSync(path.dirname(settingsFile), { recursive: true, force: true });
  mkdirSync(vault, { recursive: true });
  mkdirSync(path.dirname(settingsFile), { recursive: true });
  mkdirSync(reports, { recursive: true });
  writeFileSync(settingsFile, JSON.stringify({ lastVault: null, recent: [] }), "utf8");
  writeFileSync(path.join(vault, "欢迎.md"), "# 欢迎\n\n本地库只读订阅验收用库。\n", "utf8");
  seedLocalVault();
  const watched = [path.join(localFolder, "第一篇.md"), path.join(localFolder, "子目录", "第二篇.md")];
  const beforeBytes = snapshotBytes(watched);

  const session = useExe ? await connect() : await launch();
  browser = session.browser;
  const page = session.page;

  await page.evaluate((dir) => window.__kn.openVaultAt(dir), vault);
  await waitFor(async () => {
    const s = await state(page);
    return s.phase === "ready" && same(s.vault, vault) ? s : null;
  }, 20000);
  check("打开测试库", same((await state(page)).vault, vault));

  await openReaderViaDebug(page);
  await page.waitForSelector(".kn-reader-local-add", { timeout: 6000 });
  check(
    "阅读收件箱里有「添加本地库…」按钮与只读说明",
    (await page.locator(".kn-reader-local-add").innerText()).includes("添加本地库") &&
      (await page.locator(".kn-reader-local-hint").innerText()).includes("只读") &&
      (await page.locator(".kn-reader-local-hint").innerText()).includes("不改写"),
  );

  /* ── setOpenFile 替身：返回本地库文件夹 ── */
  await page.evaluate((dir) => {
    window.__kn.setOpenFile(() => Promise.resolve(dir));
  }, localFolder);

  const addToastPromise = waitToast(page, "已添加本地库");
  await page.click(".kn-reader-local-add");
  const addToast = await addToastPromise;
  check(
    "添加本地库后提示扫描篇数（只读）",
    Boolean(addToast) && addToast.includes("已添加本地库「外部书架」") && addToast.includes("篇笔记（只读）"),
    addToast ?? "",
  );

  const feeds = await waitFor(async () => {
    const s = await readerState(page);
    const local = s.feeds.find((feed) => feed.id.startsWith("local-"));
    return local ? s : null;
  }, 10000);
  check("状态里登记了本地库订阅源", Boolean(feeds), JSON.stringify((await readerState(page)).feeds.map((f) => f.id)));
  const localFeed = feeds?.feeds.find((feed) => feed.id.startsWith("local-"));
  check(
    "本地库订阅源地址是 obsidian://open?path= 编码路径，标题是文件夹名",
    Boolean(localFeed) &&
      localFeed.url.startsWith("obsidian://open?path=") &&
      localFeed.title === "外部书架" &&
      (localFeed.description ?? "").includes("只读"),
    JSON.stringify({ url: localFeed?.url, title: localFeed?.title, description: localFeed?.description }),
  );
  const localItems = feeds?.items.filter((item) => item.feedId === localFeed?.id) ?? [];
  check(
    "扫描只收 Markdown：两篇笔记（忽略 .obsidian 与 .txt）",
    localItems.length === 2 && localItems.some((item) => item.title === "第一篇标题"),
    JSON.stringify(localItems.map((item) => ({ title: item.title, link: item.link }))),
  );
  const firstItem = localItems.find((item) => item.title === "第一篇标题");
  check(
    "frontmatter 标题 / sip_read 已读 / 标签行都能识别",
    Boolean(firstItem) && firstItem.read === true && firstItem.content.includes("这是本地库的第一篇正文"),
    JSON.stringify({ read: firstItem?.read, title: firstItem?.title, link: firstItem?.link }),
  );
  check(
    "本地库条目链接是 obsidian://open?path= 指向源文件",
    Boolean(firstItem) && firstItem.link.startsWith("obsidian://open?path="),
    firstItem?.link ?? "",
  );
  const secondItem = localItems.find((item) => item.title === "第二篇");
  check("无 frontmatter 的笔记标题取首个标题行", Boolean(secondItem) && secondItem.link.startsWith("obsidian://open?path="));

  await waitFor(async () => (await feedLabels(page)).some((label) => label.includes("外部书架")), 8000);
  const labelsAfterAdd = await feedLabels(page);
  check("侧栏出现本地库订阅源条目", labelsAfterAdd.some((label) => label.includes("外部书架")), JSON.stringify(labelsAfterAdd));
  const localTip = await page.evaluate(() => {
    const el = Array.from(document.querySelectorAll(".kn-reader-feed")).find((node) =>
      (node.getAttribute("aria-label") ?? "").includes("外部书架"),
    );
    return el?.getAttribute("title") ?? "";
  });
  check(
    "本地库条目的悬浮提示第一行是本地路径而非 obsidian://",
    localTip.split("\n")[0].toLowerCase() === localFolder.toLowerCase() && !localTip.includes("obsidian://"),
    localTip,
  );

  /* ── 选中本地库只显示该库条目，点开预览不抓外网 ── */
  await page.click('.kn-reader-feed[aria-label="订阅 外部书架"]');
  await waitFor(async () => (await itemTitles(page)).length === 2, 6000);
  const localTitles = await itemTitles(page);
  check(
    "选中本地库后中栏只列它的两篇笔记",
    localTitles.length === 2 && localTitles.includes("第一篇标题") && localTitles.includes("第二篇"),
    JSON.stringify(localTitles),
  );
  await page.locator(".kn-reader-item", { hasText: "第一篇标题" }).click();
  const preview = await waitFor(async () => {
    const text = await previewText(page);
    return text.includes("第一篇标题") && text.includes("这是本地库的第一篇正文") ? text : null;
  }, 12000);
  check("点开本地文章预览显示正文（不抓取 obsidian:// 链接）", Boolean(preview), preview ?? "");
  check(
    "预览后状态里本地库条目变成已读",
    Boolean((await readerState(page)).items.find((item) => item.title === "第一篇标题" && item.read === true)),
  );
  check(
    "本地库条目预览不显示「打开原文」（不把 obsidian:// 链接交给系统浏览器）",
    (await page.locator('.kn-reader-preview button[aria-label="打开原文"]').count()) === 0,
  );
  const shorts = await page.locator(".kn-reader-preview").innerText();
  check("预览区没有报错文案", !shorts.includes("抓取失败") && !shorts.includes("无法访问"), shorts);

  /* ── 刷新：重扫本地库，不联网，新增文件出现 ── */
  writeFileSync(path.join(localFolder, "第三篇.md"), "# 第三篇\n\n刷新后应被扫描到的笔记。\n", "utf8");
  const refreshToast = waitToast(page, "订阅已刷新");
  await page.click('.kn-reader-refresh[aria-label="刷新订阅"]');
  const refreshed = await refreshToast;
  check("点刷新后提示订阅已刷新", Boolean(refreshed), refreshed ?? "");
  const titlesAfterRefresh = await waitFor(async () => {
    const current = await itemTitles(page);
    return current.length === 3 && current.includes("第三篇") ? current : null;
  }, 10000);
  check("刷新重扫本地库：新增的第三篇出现", Boolean(titlesAfterRefresh), JSON.stringify(await itemTitles(page)));

  /* ── 源文件只读：内容与 mtime 不变 ── */
  const afterBytes = snapshotBytes(watched);
  check(
    "只读：源 Markdown 内容与修改时间都未被改写",
    afterBytes.every((entry, index) => entry.bytes === beforeBytes[index].bytes && entry.mtime === beforeBytes[index].mtime),
    JSON.stringify(afterBytes.map((e) => ({ file: path.basename(e.file), mtime: e.mtime }))),
  );
  check("没有任何外部 HTTP 请求（刷新本地库不联网）", externalRequests.length === 0, JSON.stringify(externalRequests));

  /* ── 导出 OPML 不包含本地库；移除本地库订阅 ── */
  const opmlDisabled = await page.locator(".kn-reader-opml-export").isDisabled();
  const opml = await page.evaluate(() => window.__kn.reader.exportOpml());
  check(
    "导出 OPML 不含本地库订阅源",
    !opml.includes("obsidian://") && !opml.includes("外部书架") && (opml.includes("<outline") || opmlDisabled),
    JSON.stringify({ opmlDisabled, opml: opml.slice(0, 120) }),
  );
  await page.screenshot({ path: path.join(reports, "obsidian-accept.png") });

  await page.click('.kn-reader-feed-remove[aria-label="移除订阅 外部书架"]');
  const removeToast = await waitToast(page, "已移除订阅");
  const removed = await waitFor(async () => {
    const s = await readerState(page);
    return s.feeds.every((feed) => !feed.id.startsWith("local-")) ? s : null;
  }, 10000);
  check(
    "移除本地库订阅后状态里不再有本地库，且提示已移除",
    Boolean(removed) && Boolean(removeToast) && removeToast.includes("外部书架"),
    removeToast ?? "",
  );

  /* ── 重复添加同一目录不会产生两个订阅源 ── */
  await page.evaluate((dir) => {
    window.__kn.setOpenFile(() => Promise.resolve(dir));
  }, localFolder);
  const addAgain = waitToast(page, "已添加本地库");
  await page.click(".kn-reader-local-add");
  await addAgain;
  const reAdded = await readerState(page);
  check(
    "再次添加同一目录仍只保留一个本地库订阅源",
    reAdded.feeds.filter((feed) => feed.id.startsWith("local-")).length === 1 &&
      reAdded.feeds.length === 1,
    JSON.stringify(reAdded.feeds.map((f) => f.id)),
  );

  /* ── 选一个普通文件夹也能添加（非 Obsidian 库） ── */
  rmSync(localFolder, { recursive: true, force: true });
  mkdirSync(localFolder, { recursive: true });
  writeFileSync(path.join(localFolder, "普通笔记.md"), "# 普通笔记\n\n任意 Markdown 文件夹也可以当只读本地库。\n", "utf8");
  const addPlainToast = waitToast(page, "扫描到 1 篇笔记");
  await page.click(".kn-reader-local-add");
  const plainToast = await addPlainToast;
  const plainState = await readerState(page);
  check(
    "任意 Markdown 文件夹也能当只读本地库（重扫后只剩普通笔记一篇）",
    Boolean(plainToast) &&
      plainToast.includes("已添加本地库「外部书架」") &&
      plainState.items.length === 1 &&
      plainState.items[0].title === "普通笔记",
    JSON.stringify({ plainToast, titles: plainState.items.map((i) => i.title) }),
  );
  await page.click(".kn-reader-feed-remove[aria-label=\"移除订阅 外部书架\"]");
  await waitFor(async () => (await readerState(page)).feeds.length === 0, 10000);

  await page.keyboard.press("Escape");
  check("Esc 关闭阅读收件箱", Boolean(await dialogGone(page)));

  check("没有控制台错误", consoleErrors.length === 0, consoleErrors.join(" | "));
  writeFileSync(
    path.join(reports, "obsidian-accept.json"),
    JSON.stringify({ when: new Date().toISOString(), results, vault, localFolder, externalRequests }, null, 2),
    "utf8",
  );
} catch (err) {
  check("验收过程没有抛错", false, String(err?.stack ?? err));
  writeFileSync(
    path.join(reports, "obsidian-accept.json"),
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
  console.log(`\nobsidian-accept：通过 ${passed}/${results.length}`);
  process.exit(passed === results.length ? 0 : 1);
}
