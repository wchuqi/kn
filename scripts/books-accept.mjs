/**
 * 书架（电子书与 PDF，PLAN §132）真窗口验收：
 * 标题栏「更多」→「书架（电子书 / PDF）…」打开书架对话框 → 空态提示「还没有电子书…」→
 * 导入 EPUB / TXT / PDF（通过 setOpenFile 替身绕开原生系统对话框）→
 *  - 同一份 EPUB 重复导入命中已有条目（duplicate 提示、条目数不变、进度与高亮不丢）；
 *  - 坏 PDF（缺 %PDF- 头）给出「不是有效的 PDF 文件（缺少 %PDF- 文件头）」且不新增条目；
 *  - EPUB 元数据（标题「测试之书」、作者「张三、李四」）与封面落盘（.kn/books/*-cover.png）；
 *  - EPUB 分章阅读：上一章 / 下一章禁用态、章节位置写回 lastCfi、进度条与状态变「在读」、读末章为「已读完」；
 *  - TXT 分章阅读（「第一章 读书」「第二章 远方」两个标题 → 2 章）与进度写回；
 *  - PDF 用 pdfjs-dist 渲染 canvas + 文本层（data-testid=kn-books-pdf-textlayer 有 span 文本）、
 *    上一页 / 下一页、放大 / 缩小、页码与缩放百分比；在文本层真实划选一段文字 → 五色面板（默认黄）→
 *    选红色 → 点「高亮」→ 写入书架状态（归一化矩形、页码、文字、颜色）并在本页画出高亮块；
 *    切页再切回、关闭书架再打开仍保留；删除高亮后高亮数与状态里的条目一起减；
 *    点「标记已读完」写回 finished；
 *  - 删除一本书清掉高亮与库内副本；关对话框 = 遮罩 / Esc / 关闭钮；
 *  - 全程无外部网络请求（书架全程离线）、无控制台错误；
 *  - 报告 samples/reports/books-accept.json、截图 samples/reports/books-accept.png。
 *
 * 前置：src-tauri/target/debug/kn.exe 需要已内嵌最新前端（pnpm exec tauri build --debug --no-bundle）。
 *
 * 用法：
 *   node scripts/books-accept.mjs
 *   KN_EXE=1 KN_CDP_PORT=9242 node scripts/books-accept.mjs   # 连已经启动的调试版，自己不再拉进程
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXE = path.join(root, "src-tauri", "target", "debug", "kn.exe");
const reports = path.join(root, "samples", "reports");
const PORT = Number(process.env.KN_CDP_PORT ?? 9242);
const useExe = process.env.KN_EXE === "1";
const configDir = process.env.KN_CONFIG_DIR ?? path.join(os.tmpdir(), "kn-accept", "books");
const settingsFile = path.join(configDir, "settings.json");
const vault = path.join(os.tmpdir(), `kn-books-accept-${process.pid}`);
const outDir = path.join(os.tmpdir(), `kn-books-accept-out-${process.pid}`);

if (!useExe) {
  rmSync(vault, { recursive: true, force: true });
  if (path.resolve(configDir).startsWith(path.resolve(os.tmpdir()))) {
    rmSync(configDir, { recursive: true, force: true });
  }
  rmSync(outDir, { recursive: true, force: true });
}
mkdirSync(vault, { recursive: true });
mkdirSync(configDir, { recursive: true });
mkdirSync(outDir, { recursive: true });
mkdirSync(reports, { recursive: true });
writeFileSync(settingsFile, JSON.stringify({ lastVault: null, recent: [] }), "utf8");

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

async function waitFor(fn, timeout = 15000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await Promise.resolve().then(fn).catch(() => null);
    if (value) return value;
    if (Date.now() >= deadline) return null;
    await sleep(150);
  }
}

/* ── 手写 ZIP（stored，CRC32 正确），给 EPUB 夹具体 ── */
let crcTable = null;
function crc32(buf) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const b of buf) crc = crcTable[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function buildStoredZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(0, 10);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt32LE(0, 12);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

/* ── EPUB 夹具：两章，第一人称元数据、无封面声明但有 cover.png 兜底 ── */
function buildEpub() {
  const container = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;
  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="book-id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="book-id">kn-accept-epub</dc:identifier>
    <dc:title>测试之书</dc:title>
    <dc:creator>张三</dc:creator>
    <dc:creator>李四</dc:creator>
    <dc:language>zh-CN</dc:language>
    <dc:publisher>KN 出版社</dc:publisher>
    <dc:description>一段 简介 。</dc:description>
  </metadata>
  <manifest>
    <item id="cover" href="cover.png" media-type="image/png"/>
    <item id="c1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="c1"/>
    <itemref idref="c2"/>
  </spine>
</package>`;
  const ch1 = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>第一章 读书</title></head>
<body><h2>第一章 读书</h2><p>第一段正文。</p><p>第二段正文。</p></body></html>`;
  const ch2 = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>第二章 远方</title></head>
<body><h1>第二章 远方</h1><p>结尾段落。</p></body></html>`;
  const png = Buffer.concat([
    Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f0000000049454e44ae426082", "hex"),
    Buffer.alloc(200),
  ]);
  const text = (value) => Buffer.from(value, "utf8");
  return buildStoredZip([
    { name: "mimetype", data: text("application/epub+zip") },
    { name: "META-INF/container.xml", data: text(container) },
    { name: "OEBPS/content.opf", data: text(opf) },
    { name: "OEBPS/cover.png", data: png },
    { name: "OEBPS/text/ch1.xhtml", data: text(ch1) },
    { name: "OEBPS/text/ch2.xhtml", data: text(ch2) },
  ]);
}

function buildTxt() {
  return Buffer.from(
    ["第一章 读书", "第一段正文。", "第二段正文。", "", "第二章 远方", "结尾段落。", ""].join("\n"),
    "utf8",
  );
}

/* 1 页未压缩文本 PDF（同 samples/reports/_pdfprobe.pdf 的内容，自造以免依赖外部文件） */
function buildBadPdf() {
  return Buffer.from("这不是 PDF，只是伪装成 .pdf 的纯文本。", "utf8");
}

const epubSource = path.join(outDir, "测试之书.epub");
const txtSource = path.join(outDir, "测试文本.txt");
const pdfSource = path.join(outDir, "books-probe.pdf");
writeFileSync(epubSource, buildEpub());
writeFileSync(txtSource, buildTxt());
writeFileSync(pdfSource, readFileSync(path.join(reports, "_books-probe.pdf")));
const badPdfSource = path.join(outDir, "坏文件.pdf");
writeFileSync(badPdfSource, buildBadPdf());

function isLocalUrl(url) {
  const host = (() => {
    try {
      return new URL(url).host.toLowerCase();
    } catch {
      return "";
    }
  })();
  return (
    host === "ipc.localhost" ||
    host.endsWith(".localhost") ||
    url.startsWith("tauri://") ||
    url.startsWith("http://tauri.localhost") ||
    url.startsWith("https://tauri.localhost") ||
    url.startsWith("http://localhost:1420") ||
    url.startsWith("http://127.0.0.1:1420") ||
    url.startsWith("data:") ||
    url.startsWith("blob:") ||
    url.startsWith("about:")
  );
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
  if (b.contexts().length === 0) await waitFor(() => b.contexts()[0], 15000);
  const context = b.contexts()[0];
  const page = await waitFor(() => {
    const pages = context.pages();
    return (
      pages.find(
        (p) =>
          p.url().startsWith("http://localhost:1420") ||
          p.url().includes("tauri.localhost") ||
          p.url().startsWith("http://127.0.0.1:1420"),
      ) ?? null
    );
  }, 30000);
  if (!page) throw new Error("找不到应用页面");
  return { browser: b, context, page };
}

async function launch() {
  if (!existsSync(EXE)) throw new Error(`找不到调试版 kn.exe：${EXE}，先 pnpm exec tauri build --debug --no-bundle`);
  const child = spawn(EXE, [], {
    cwd: path.join(root, "src-tauri"),
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}`,
      WEBVIEW2_USER_DATA_FOLDER: path.join(os.tmpdir(), `kn-books-webview-${process.pid}`),
      KN_CONFIG_DIR: configDir,
      KN_AUTOMATION: "1",
    },
    stdio: "ignore",
  });
  launched = child;
  return connect();
}

const attached = new WeakSet();
function attach(page) {
  if (attached.has(page)) return;
  attached.add(page);
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (error) => consoleErrors.push(String(error)));
  page.on("request", (req) => {
    const url = req.url();
    if (url.startsWith("http") && !isLocalUrl(url)) externalRequests.push(url);
  });
}
function watch(b) {
  for (const context of b.contexts()) {
    context.on("page", (p) => attach(p));
    for (const p of context.pages()) attach(p);
  }
}

const appState = (page) => page.evaluate(() => window.__kn.getState());
const booksState = (page) => page.evaluate(() => window.__kn.books.state());
const toastText = async (page) => (await appState(page)).toast ?? "";
const waitToast = (page, part, timeout = 12000) =>
  waitFor(async () => {
    const text = await toastText(page);
    return text.includes(part) ? text : null;
  }, timeout);
const dialogVisible = (page) => page.locator(".kn-dialog.kn-books").isVisible().catch(() => false);
const dialogCount = (page) => page.locator(".kn-dialog.kn-books").count();

async function openBooksViaMore(page) {
  await page.click('.kn-titlebar-actions .kn-icon-btn[aria-label="更多"]');
  await waitFor(() => page.locator(".kn-menu.is-right").isVisible().catch(() => false));
  await page.locator(".kn-menu.is-right .kn-menu-item", { hasText: "书架" }).click();
  await page.waitForSelector(".kn-dialog.kn-books", { timeout: 8000 });
}

async function stubOpenFile(page, filePath) {
  await page.evaluate((p) => {
    window.__kn.setOpenFile(() => Promise.resolve(p));
  }, filePath);
}

async function importBook(page, filePath) {
  await stubOpenFile(page, filePath);
  await page.locator(".kn-books-import").click();
}

async function booksViaOpenVault(page, dir) {
  await page.evaluate((v) => window.__kn.openVaultAt(v), dir);
  const ok = await waitFor(async () => {
    const s = await appState(page);
    return s.phase === "ready" && same(s.vault, dir) ? s : null;
  }, 25000);
  if (!ok) throw new Error("打开测试库失败");
  return ok;
}

async function selectBookRow(page, title) {
  await page.locator(".kn-books-list .kn-books-row-main", { hasText: title }).first().click();
  await waitFor(async () => {
    const t = await page.locator(".kn-books-reader-book").innerText().catch(() => "");
    return t.includes(title) ? true : null;
  }, 8000);
}

async function main() {
  const session = useExe ? await connect() : await launch();
  browser = session.browser;
  const page = session.page;
  watch(browser);

  await page.waitForFunction(() => Boolean(window.__kn), null, { timeout: 30000 });
  await page.evaluate(() => window.__kn.ready);
  await booksViaOpenVault(page, vault);
  check("打开测试库", same((await appState(page)).vault, vault), vault);

  /* ── 入口与空状态 ── */
  await openBooksViaMore(page);
  check("标题栏「更多」→「书架」打开书架对话框", Boolean(await waitFor(() => dialogVisible(page), 5000)));
  const emptyText = await page.locator(".kn-books-empty").innerText().catch(() => "");
  const emptyStatus = await page.locator(".kn-books-status").innerText().catch(() => "");
  check(
    "空态提示与「共 0 本 · 本地 · 不联网」",
    emptyText.includes("还没有电子书") && emptyText.includes("EPUB / TXT / PDF") && emptyStatus.includes("共 0 本 · 本地 · 不联网"),
    `${emptyText} | ${emptyStatus}`,
  );
  check("空态占位「从左侧选一本书开始阅读」", (await page.locator(".kn-books-placeholder").innerText().catch(() => "")).includes("从左侧选一本书"));

  /* ── 导入 EPUB / TXT / PDF ── */
  await importBook(page, epubSource);
  const epubToast = await waitToast(page, "已导入《测试之书》", 12000);
  check("导入 EPUB 提示「已导入《测试之书》」", Boolean(epubToast), epubToast ?? "");

  await importBook(page, txtSource);
  const txtToast = await waitToast(page, "已导入《测试文本》", 12000);
  check("导入 TXT 提示「已导入《测试文本》」", Boolean(txtToast), txtToast ?? "");

  await importBook(page, pdfSource);
  const pdfToast = await waitToast(page, "已导入《books-probe》", 12000);
  check("导入 PDF 提示「已导入《books-probe》」", Boolean(pdfToast), pdfToast ?? "");

  const stateAfterImport = await booksState(page);
  const epubBook = stateAfterImport.books.find((b) => b.format === "epub");
  const txtBook = stateAfterImport.books.find((b) => b.format === "txt");
  const pdfBook = stateAfterImport.books.find((b) => b.format === "pdf");
  check("书架共 3 本（EPUB / TXT / PDF）", stateAfterImport.books.length === 3 && epubBook && txtBook && pdfBook, `books=${stateAfterImport.books.length}`);
  check(
    "EPUB 元数据：标题「测试之书」、作者「张三、李四」",
    epubBook?.title === "测试之书" && epubBook?.author === "张三、李四",
    `title=${epubBook?.title} author=${epubBook?.author}`,
  );
  check(
    "EPUB 封面落盘（.kn/books/book-*-cover.png 存在且 ≥120 字节）",
    Boolean(epubBook?.coverPath) && existsSync(epubBook.coverPath) && readFileSync(epubBook.coverPath).length >= 120,
    epubBook?.coverPath ?? "",
  );
  check(
    "三本都在 .kn/books/ 下有库内副本，books.json 存在",
    [epubBook, txtBook, pdfBook].every((b) => b && existsSync(b.filePath) && b.filePath.startsWith(path.join(vault, ".kn", "books"))) &&
      existsSync(path.join(vault, ".kn", "books.json")),
  );
  const listStatus = await page.locator(".kn-books-status").innerText().catch(() => "");
  check("状态条更新为「共 3 本 · 本地 · 不联网」", listStatus.includes("共 3 本"), listStatus);
  const titles = await page.evaluate(() => Array.from(document.querySelectorAll(".kn-books-row-title")).map((el) => el.textContent.trim()));
  check("左侧列表列出三本", titles.length === 3 && titles.some((t) => t.includes("测试之书")), titles.join(" | "));

  /* ── 重复导入去重 + 坏文件错误 ── */
  await importBook(page, epubSource);
  const dupToast = await waitToast(page, "书架上已有这本书：测试之书");
  const stateAfterDup = await booksState(page);
  check(
    "同一份 EPUB 再次导入命中已有条目（不新建书）",
    Boolean(dupToast) && stateAfterDup.books.length === 3 && stateAfterDup.books.filter((b) => b.format === "epub").length === 1,
    `${dupToast} books=${stateAfterDup.books.length}`,
  );

  await importBook(page, badPdfSource);
  const badToast = await waitToast(page, "不是有效的 PDF 文件（缺少 %PDF- 文件头）", 6000);
  check("缺 %PDF- 头的 .pdf 被拒并提示缺少文件头", Boolean(badToast), badToast ?? "");
  check("坏 PDF 没有新增条目", (await booksState(page)).books.length === 3);

  /* ── EPUB 分章阅读 ── */
  await selectBookRow(page, "测试之书");
  await page.waitForSelector(".kn-books-reader-text", { timeout: 10000 });
  await waitFor(async () => {
    const pos = await page.locator(".kn-books-reader-pos").innerText().catch(() => "");
    return /1 \/ 2/.test(pos) ? true : null;
  }, 15000);
  const epubBar = await page.locator(".kn-books-reader-bar").innerText().catch(() => "");
  const epubBody = await page.locator(".kn-books-text-body").innerText().catch(() => "");
  check(
    "EPUB 阅读器显示第 1 / 2 章与章标题「第一章 读书」",
    /1 \/ 2/.test(epubBar) && epubBar.includes("第一章 读书"),
    epubBar.replace(/\s+/g, " ").trim(),
  );
  check("EPUB 正文渲染第一章内容", epubBody.includes("第一段正文") && epubBody.includes("第二段正文"), epubBody.slice(0, 80));
  const prevDisabled = await page.locator('button[aria-label="上一章"]').isDisabled();
  const nextEnabled = !(await page.locator('button[aria-label="下一章"]').isDisabled());
  check("第 1 章时「上一章」禁用、「下一章」可用", prevDisabled && nextEnabled);

  // 翻到第 2 章
  await page.click('button[aria-label="下一章"]');
  await waitFor(async () => {
    const pos = await page.locator(".kn-books-reader-pos").innerText().catch(() => "");
    return /2 \/ 2/.test(pos) ? true : null;
  }, 12000);
  const epubBar2 = await page.locator(".kn-books-reader-bar").innerText().catch(() => "");
  const epubBody2 = await page.locator(".kn-books-text-body").innerText().catch(() => "");
  check("EPUB 翻到第 2 / 2 章「第二章 远方」且显示末章正文", /2 \/ 2/.test(epubBar2) && epubBar2.includes("第二章 远方") && epubBody2.includes("结尾段落"), `${epubBar2.replace(/\s+/g, " ").trim()} | ${epubBody2.slice(0, 60)}`);
  check(
    "读到末章后书架状态为「已读完」（进度 ≥ 0.999）",
    await waitFor(async () => {
      const s = await booksState(page);
      const b = s.books.find((x) => x.format === "epub");
      return b && b.status === "finished" && b.progressFraction >= 0.999 ? b : null;
    }, 12000),
  );
  const epubAfterRead = (await booksState(page)).books.find((b) => b.format === "epub");
  check(
    "EPUB 进度写回：lastCfi=1、currentChapter=第二章 远方",
    epubAfterRead.lastCfi === "1" && epubAfterRead.currentChapter === "第二章 远方",
    `lastCfi=${epubAfterRead.lastCfi} currentChapter=${epubAfterRead.currentChapter}`,
  );

  /* ── TXT 分章阅读 ── */
  await selectBookRow(page, "测试文本");
  await page.waitForSelector(".kn-books-reader-text", { timeout: 10000 });
  await waitFor(async () => {
    const pos = await page.locator(".kn-books-reader-pos").innerText().catch(() => "");
    return /1 \/ 2/.test(pos) ? true : null;
  }, 12000);
  const txtBar = await page.locator(".kn-books-reader-bar").innerText().catch(() => "");
  const txtBody = await page.locator(".kn-books-text-body").innerText().catch(() => "");
  check("TXT 识别两个标题章节并显示 1 / 2 与第一章", /1 \/ 2/.test(txtBar) && txtBar.includes("第一章 读书"), txtBar.replace(/\s+/g, " ").trim());
  check("TXT 正文渲染第一段正文", txtBody.includes("第一段正文"), txtBody.slice(0, 80));
  await page.click('button[aria-label="下一章"]');
  await waitFor(async () => {
    const pos = await page.locator(".kn-books-reader-pos").innerText().catch(() => "");
    return /2 \/ 2/.test(pos) ? true : null;
  }, 12000);
  const txtBody2 = await page.locator(".kn-books-text-body").innerText().catch(() => "");
  check("TXT 翻到第 2 章显示结尾段落", txtBody2.includes("结尾段落"), txtBody2.slice(0, 60));
  const txtAfterRead = await waitFor(async () => {
    const s = await booksState(page);
    const b = s.books.find((x) => x.format === "txt");
    return b && b.lastCfi === "1" && b.currentChapter === "第二章 远方" ? b : null;
  }, 12000);
  check("TXT 进度写回 lastCfi=1、currentChapter=第二章 远方、状态已读完", Boolean(txtAfterRead) && txtAfterRead.status === "finished", `lastCfi=${txtAfterRead?.lastCfi} currentChapter=${txtAfterRead?.currentChapter} status=${txtAfterRead?.status}`);

  /* ── PDF 渲染、翻页、缩放、文本层 ── */
  await selectBookRow(page, "books-probe");
  await page.waitForSelector(".kn-books-reader-pdf", { timeout: 12000 });
  await waitFor(async () => {
    const pos = await page.locator('[data-testid="kn-books-pdf-pos"]').innerText().catch(() => "");
    return pos.includes("1 / 2") ? true : null;
  }, 20000);
  const pdfPos1 = await page.locator('[data-testid="kn-books-pdf-pos"]').innerText().catch(() => "");
  check("PDF 识别页数 2 并显示 1 / 2", pdfPos1.includes("1 / 2"), pdfPos1);
  const pdfState = (await booksState(page)).books.find((b) => b.format === "pdf");
  check("PDF 首次打开回填 totalPages=2、状态「在读」", pdfState.totalPages === 2 && pdfState.status === "reading", `totalPages=${pdfState.totalPages} status=${pdfState.status} lastPage=${pdfState.lastPage}`);

  const textLayerText = await waitFor(async () => {
    const text = await page.locator('[data-testid="kn-books-pdf-textlayer"]').innerText().catch(() => "");
    return text.includes("KN Books Acceptance") ? text : null;
  }, 20000);
  check("PDF 文本层包含第 1 页文字「KN Books Acceptance」", Boolean(textLayerText), textLayerText ? textLayerText.replace(/\s+/g, " ").slice(0, 80) : "空");
  const canvasOk = await page.evaluate(() => {
    const c = document.querySelector(".kn-books-pdf-canvas");
    return Boolean(c && c.width > 0 && c.height > 0);
  });
  check("PDF canvas 实际渲染出非零尺寸", canvasOk);

  // 放大 / 缩小
  const zoomBefore = await page.locator('[data-testid="kn-books-pdf-zoom"]').innerText();
  await page.click('button[aria-label="放大"]');
  await waitFor(async () => {
    const z = await page.locator('[data-testid="kn-books-pdf-zoom"]').innerText().catch(() => "");
    return z !== zoomBefore ? z : null;
  }, 8000);
  const zoomAfter = await page.locator('[data-testid="kn-books-pdf-zoom"]').innerText();
  check("PDF 放大后缩放百分比变化", zoomAfter !== zoomBefore, `${zoomBefore} → ${zoomAfter}`);
  await page.click('button[aria-label="缩小"]');
  await waitFor(async () => {
    const z = await page.locator('[data-testid="kn-books-pdf-zoom"]').innerText().catch(() => "");
    return z === zoomBefore ? z : null;
  }, 8000);
  const zoomRestored = await page.locator('[data-testid="kn-books-pdf-zoom"]').innerText();
  check("PDF 缩小后回到原缩放", zoomRestored === zoomBefore, `${zoomAfter} → ${zoomRestored}`);

  // 划选文本层里的 "quick brown" → 五色面板
  const selectAndCheck = async (needle) => {
    const ok = await page.evaluate((word) => {
      const layer = document.querySelector('[data-testid="kn-books-pdf-textlayer"]');
      if (!layer) return false;
      const spans = Array.from(layer.querySelectorAll("span"));
      const span = spans.find((s) => (s.textContent || "").includes(word));
      if (!span) return false;
      const range = document.createRange();
      const idx = (span.textContent || "").indexOf(word);
      range.setStart(span.firstChild, idx);
      range.setEnd(span.firstChild, idx + word.length);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      return true;
    }, needle);
    if (!ok) return { ok: false, reason: "文字层里找不到目标文字" };
    await page.evaluate(() => {
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    });
    const pickVisible = await waitFor(() => page.locator('[data-testid="kn-books-pick"]').isVisible().catch(() => false), 8000);
    const pickText = await page.locator('[data-testid="kn-books-pick"] .kn-books-pick-text').innerText().catch(() => "");
    const colors = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-testid="kn-books-pick"] .kn-books-color')).map((el) => el.getAttribute("aria-label")),
    );
    return { ok: pickVisible, pickText, colors };
  };
  const picked = await selectAndCheck("quick brown");
  check(
    "PDF 文本层划选「quick brown」后弹出五色选择面板（默认黄）",
    picked.ok &&
      picked.pickText.includes("quick brown") &&
      picked.colors.length === 5 &&
      ["黄色高亮", "红色高亮", "蓝色高亮", "绿色高亮", "紫色高亮"].every((c) => picked.colors.includes(c)),
    `${picked.pickText} | ${(picked.colors || []).join(",")}`,
  );
  if (picked.ok) {
    // 选红色，然后点「高亮」
    await page.locator('[data-testid="kn-books-pick"] .kn-books-color-red').click();
    await page.locator('[data-testid="kn-books-pick"] .kn-books-hl-save').click();
    const saved = await waitFor(async () => {
      const s = await booksState(page);
      const h = s.highlights.find((x) => x.bookId === pdfBook.id);
      return h ? h : null;
    }, 10000);
    check(
      "点「高亮」写入书架状态：页码 0、红色、文字含 quick brown",
      Boolean(saved) && saved.page === 0 && saved.color === "red" && saved.text.includes("quick brown"),
      saved ? `page=${saved.page} color=${saved.color} text=${saved.text.slice(0, 50)}` : "无高亮",
    );
    check(
      "高亮矩形归一化到 0–1 且非空",
      Boolean(saved) && saved.rects.length > 0 &&
        saved.rects.every((r) => r.x >= 0 && r.x <= 1 && r.y >= 0 && r.y <= 1 && r.width > 0 && r.width <= 1 && r.height > 0 && r.height <= 1),
      saved ? `rects=${saved.rects.length} first=${JSON.stringify(saved.rects[0])}` : "",
    );
    const hlMarks = await page.locator(`[data-highlight-id="${saved?.id}"]`).count().catch(() => 0);
    check("本页页框上画出对应数量的高亮块", Boolean(saved) && hlMarks === saved.rects.length, `marks=${hlMarks} rects=${saved?.rects.length}`);
    const hlSummary = await page.locator(".kn-books-hl-summary").innerText().catch(() => "");
    check("底部显示「1 条高亮」", hlSummary.includes("1 条高亮"), hlSummary);
    const rowHl = await page.locator(".kn-books-list .kn-books-hl-count").innerText().catch(() => "");
    check("左侧列表这本书显示「1 条高亮」", rowHl.includes("1 条高亮"), rowHl);

    // 切到第 2 页再切回：高亮保留
    await page.click('button[aria-label="下一页"]');
    await waitFor(async () => {
      const pos = await page.locator('[data-testid="kn-books-pdf-pos"]').innerText().catch(() => "");
      return pos.includes("2 / 2") ? true : null;
    }, 12000);
    const page2Text = await waitFor(async () => {
      const text = await page.locator('[data-testid="kn-books-pdf-textlayer"]').innerText().catch(() => "");
      return text.includes("Page two heading") ? text : null;
    }, 15000);
    check("PDF 翻到第 2 页并渲染「Page two heading」", Boolean(page2Text), page2Text ? page2Text.replace(/\s+/g, " ").slice(0, 60) : "");
    const pdfAfterPage2 = await waitFor(async () => {
      const s = await booksState(page);
      const b = s.books.find((x) => x.format === "pdf");
      return b && b.lastPage === 2 ? b : null;
    }, 12000);
    check("PDF 翻页写回 lastPage=2", Boolean(pdfAfterPage2) && pdfAfterPage2.progressFraction >= 0.999, `lastPage=${pdfAfterPage2?.lastPage} progress=${pdfAfterPage2?.progressFraction}`);
    check("PDF 读完末页后状态「已读完」", Boolean(pdfAfterPage2) && pdfAfterPage2.status === "finished", pdfAfterPage2?.status ?? "");
    await page.click('button[aria-label="上一页"]');
    await waitFor(async () => {
      const pos = await page.locator('[data-testid="kn-books-pdf-pos"]').innerText().catch(() => "");
      return pos.includes("1 / 2") ? true : null;
    }, 12000);
    const marksBack = await waitFor(() => page.locator(`[data-highlight-id="${saved.id}"]`).count().then((c) => (c > 0 ? c : null)), 8000);
    check("切回第 1 页后高亮块仍在", Boolean(marksBack), `marks=${marksBack ?? 0}`);

    // 关闭书架再打开：高亮还在
    await page.click(".kn-books-close");
    check("点关闭钮关闭书架", await waitFor(async () => (await dialogCount(page)) === 0, 8000));
    await openBooksViaMore(page);
    await selectBookRow(page, "测试之书"); // 先切到别的书再选回 PDF，确保高亮来自持久化状态
    await selectBookRow(page, "books-probe");
    await page.waitForSelector(".kn-books-reader-pdf", { timeout: 10000 });
    const hlPanel = await page.waitForSelector(".kn-books-hl-panel", { timeout: 15000 }).catch(() => null);
    const persistedText = await page.locator(".kn-books-hl-item-text").first().innerText().catch(() => "");
    check("关闭再打开书架：高亮仍在（持久化到 .kn/books.json）", Boolean(hlPanel) && persistedText.includes("quick brown"), persistedText.slice(0, 60));

    // 删除高亮
    await page.locator(".kn-books-hl-remove").first().click();
    const removed = await waitFor(async () => {
      const s = await booksState(page);
      return s.highlights.filter((h) => h.bookId === pdfBook.id).length === 0 ? true : null;
    }, 10000);
    const hlCountAfter = (await booksState(page)).books.find((b) => b.format === "pdf").highlightCount;
    check("点「删除高亮」清掉该书高亮且 highlightCount 回到 0", Boolean(removed) && hlCountAfter === 0, `highlightCount=${hlCountAfter}`);
  }

  // 回到第 1 页后状态变回「在读」，「标记已读完」应重新出现并写回 finished
  const finishVisible = await page.locator(".kn-books-hl-finish").isVisible().catch(() => false);
  check("PDF 回第 1 页后「标记已读完」按钮可见", finishVisible);
  if (finishVisible) {
    await page.locator(".kn-books-hl-finish").click();
    const finished = await waitFor(async () => {
      const s = await booksState(page);
      const b = s.books.find((x) => x.format === "pdf");
      return b && b.status === "finished" && b.lastPage === 2 && b.progressFraction >= 0.999 ? b : null;
    }, 10000);
    check("点「标记已读完」写回 finished / lastPage=2 / 进度 1", Boolean(finished), `status=${finished?.status} lastPage=${finished?.lastPage} progress=${finished?.progressFraction}`);
  }

  /* ── 删除一本书：清掉高亮与库内副本 ── */
  const beforeDel = await booksState(page);
  const target = beforeDel.books.find((b) => b.format === "txt");
  const targetPath = target.filePath;
  check("删除前 TXT 库内副本存在", existsSync(targetPath));
  await page.locator(`.kn-books-row-delete[aria-label="从书架删除《${target.title}》"]`).click();
  const delToast = await waitToast(page, `已从书架删除《${target.title}》`);
  const afterDel = await booksState(page);
  check(
    "删除 TXT：提示、条目数从 3 变 2、库内副本与条目一起消失",
    Boolean(delToast) && afterDel.books.length === 2 && !afterDel.books.some((b) => b.id === target.id) && !existsSync(targetPath),
    `${delToast} books=${afterDel.books.length}`,
  );

  /* ── 关闭方式：Esc / 遮罩 ── */
  if (await dialogVisible(page)) {
    await page.keyboard.press("Escape");
    check("Esc 关闭书架", await waitFor(async () => (await dialogCount(page)) === 0, 8000));
  }
  await page.evaluate(() => window.__kn.openBooksDialog());
  await page.waitForSelector(".kn-dialog.kn-books", { timeout: 8000 });
  // 点遮罩空白处（避开四角的窗口缩放手柄与居中的对话框）
  const backdropHit = await page.evaluate(() => {
    const backdrop = document.querySelector(".kn-dialog-backdrop");
    const dialog = document.querySelector(".kn-dialog.kn-books");
    if (!backdrop || !dialog) return null;
    const b = backdrop.getBoundingClientRect();
    const d = dialog.getBoundingClientRect();
    const candidates = [
      { x: d.left - 24, y: d.top + d.height / 2 },
      { x: d.right + 24, y: d.top + d.height / 2 },
      { x: b.left + b.width / 2, y: d.top - 24 },
      { x: b.left + b.width / 2, y: d.bottom + 24 },
    ];
    for (const p of candidates) {
      if (p.x < b.left + 20 || p.x > b.right - 20 || p.y < b.top + 20 || p.y > b.bottom - 20) continue;
      const el = document.elementFromPoint(p.x, p.y);
      if (el === backdrop) return p;
    }
    return null;
  });
  check("遮罩上有可点击的空白区域（不被对话框或缩放手柄挡住）", Boolean(backdropHit), JSON.stringify(backdropHit));
  if (backdropHit) {
    await page.mouse.click(backdropHit.x, backdropHit.y);
  }
  check("点遮罩关闭书架", await waitFor(async () => (await dialogCount(page)) === 0, 8000));

  await page.screenshot({ path: path.join(reports, "books-accept.png") }).catch(() => undefined);

  check("全程无外部网络请求", externalRequests.length === 0, externalRequests.join(" | "));
  check("没有控制台错误", consoleErrors.length === 0, consoleErrors.join(" | "));
  writeFileSync(
    path.join(reports, "books-accept.json"),
    JSON.stringify({ when: new Date().toISOString(), results, vault, outDir }, null, 2),
    "utf8",
  );
}

main()
  .catch(async (err) => {
    check("验收过程没有抛错", false, String(err?.stack ?? err));
    writeFileSync(
      path.join(reports, "books-accept.json"),
      JSON.stringify({ when: new Date().toISOString(), results, error: String(err?.stack ?? err) }, null, 2),
      "utf8",
    );
  })
  .finally(async () => {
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
      if (path.resolve(configDir).startsWith(path.resolve(os.tmpdir())) && !useExe) {
        rmSync(path.join(configDir, "books"), { recursive: true, force: true });
      }
    }
    const passed = results.filter((r) => r.ok).length;
    console.log(`\nbooks-accept：通过 ${passed}/${results.length}`);
    process.exit(passed === results.length ? 0 : 1);
  });
