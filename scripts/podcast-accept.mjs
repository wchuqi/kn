/**
 * 音视频与播客（PLAN §133）真窗口验收：
 * 本地起一个 HTTP 服务当远端播客：订阅 RSS（带 enclosure + itunes:duration + podcast:transcript）→
 * 条目列表标出「播客 01:05」→ 点开条目预览头部出现原生 <audio controls> 播放条 →
 * 一键抓取 VTT 转写稿存成「剪藏/」时间戳笔记 → 本地导入 SRT / 播客转写 JSON →
 * 无字幕内容给出中文错误 → PDF 转写稿被明确拒绝 → 重开收件箱后播客字段仍在。
 *
 * 用法：
 *   node scripts/podcast-accept.mjs
 *   KN_EXE=1 node scripts/podcast-accept.mjs   # 连已经启动的调试版，自己不再拉进程
 *
 * 报告写到 samples/reports/podcast-accept.json，截图 samples/reports/podcast-accept.png。
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXE = path.join(root, "src-tauri", "target", "debug", "kn.exe");
const reports = path.join(root, "samples", "reports");
const vault = path.join(os.tmpdir(), `kn-podcast-accept-${process.pid}`);
const clipDir = path.join(vault, "剪藏");
const outDir = path.join(os.tmpdir(), `kn-podcast-accept-out-${process.pid}`);
const PORT = Number(process.env.KN_CDP_PORT ?? 9243);
const useExe = process.env.KN_EXE === "1";
const ownConfigDir = !process.env.KN_CONFIG_DIR;
if (ownConfigDir) {
  process.env.KN_CONFIG_DIR = path.join(os.tmpdir(), "kn-accept", "podcast");
}
const configDir = process.env.KN_CONFIG_DIR;
const settingsFile = path.join(configDir, "settings.json");

const results = [];
let launched = null;
let browser = null;
let server = null;
let serverBase = "";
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
    (serverBase && url.startsWith(serverBase)) ||
    url.startsWith("data:") ||
    url.startsWith("blob:") ||
    url.startsWith("about:")
  );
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
  attach(page);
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
      WEBVIEW2_USER_DATA_FOLDER: path.join(os.tmpdir(), `kn-podcast-webview-${process.pid}`),
      KN_CONFIG_DIR: configDir,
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

async function openReaderViaMore(page) {
  await page.click('.kn-titlebar-actions .kn-icon-btn[aria-label="更多"]');
  await waitFor(() => page.locator(".kn-menu.is-right").isVisible().catch(() => false));
  await page.locator(".kn-menu.is-right .kn-menu-item", { hasText: "阅读收件箱" }).click();
  await page.waitForSelector(".kn-dialog.kn-reader", { timeout: 8000 });
}

const dialogGone = (page) => waitFor(async () => (await page.locator(".kn-dialog.kn-reader").count()) === 0, 8000);

/* ── 测试素材 ── */
const VTT_TEXT = [
  "WEBVTT",
  "",
  "00:00:01.000 --> 00:00:04.000",
  "<v 主持人>欢迎收听第一期节目。",
  "",
  "00:00:05.000 --> 00:00:08.000",
  "<v 嘉宾>今天我们来聊一聊播客转写。",
  "",
].join("\n");

const SRT_TEXT = [
  "1",
  "00:00:01,000 --> 00:00:03,000",
  "第一条本地字幕。",
  "",
  "2",
  "00:00:04,000 --> 00:00:07,000",
  "第二条本地字幕。",
  "",
].join("\n");

const PODCAST_JSON_TEXT = JSON.stringify({
  segments: [{ startTime: 10, endTime: 13, speaker: "主播", body: "欢迎收听播客转写稿测试。" }],
});

const BAD_TEXT = "这不是字幕，只是一段普通文字。\n";

/** 10 帧 MPEG-1 Layer III（128 kbps / 44.1 kHz）静音帧：让 WebView 的 <audio> 能真正加载元数据。 */
function buildMp3() {
  const frame = Buffer.alloc(417);
  frame[0] = 0xff;
  frame[1] = 0xfb;
  frame[2] = 0x90;
  frame[3] = 0x00;
  return Buffer.concat(Array.from({ length: 10 }, () => frame));
}
const MP3_BUFFER = buildMp3();

function startServer() {
  server = http.createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    const base = `http://127.0.0.1:${server.address().port}`;
    const send = (type, body) => {
      res.writeHead(200, { "content-type": type, "cache-control": "no-store" });
      res.end(body);
    };
    if (pathname === "/podcast.xml") {
      send(
        "application/rss+xml; charset=utf-8",
        `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:podcast="https://podcastindex.org/namespace/1.0">
  <channel>
    <title>本地播客</title>
    <link>${base}/</link>
    <description>一个本地测试播客</description>
    <item>
      <title>播客第一期</title>
      <link>${base}/episode-1</link>
      <guid>podcast-ep-1</guid>
      <pubDate>Sat, 26 Dec 2026 10:00:00 +0000</pubDate>
      <description><![CDATA[<p>第一期播客的摘要文字。</p>]]></description>
      <enclosure url="${base}/audio.mp3" type="audio/mpeg" length="${MP3_BUFFER.length}" />
      <itunes:duration>1:05</itunes:duration>
      <podcast:transcript url="${base}/transcript.vtt" type="text/vtt" />
    </item>
  </channel>
</rss>`,
      );
      return;
    }
    if (pathname === "/episode-1") {
      send(
        "text/html; charset=utf-8",
        `<!doctype html>
<html lang="zh"><head><meta charset="utf-8"><title>播客第一期</title></head>
<body><article>
<h1>播客第一期</h1>
<p>这是第一期播客的节目说明，用来验证正文抽取确实拿到了文章主体，而不是导航栏或者页面外壳，长度也足够让抽取算法识别为正文。</p>
<p>第二段补充更多细节：阅读收件箱会把网页正文转成 Markdown，并用只读的编辑视图渲染出来，看到的排版和笔记里一致。</p>
<p>第三段继续补充内容，确保正文有足够的字符数，不会被判定为太短而抽取失败；同时确认段落之间保留空行。</p>
</article></body></html>`,
      );
      return;
    }
    if (pathname === "/audio.mp3") {
      const buf = MP3_BUFFER;
      const range = req.headers.range;
      if (range) {
        const m = /^bytes=(\d*)-(\d*)$/.exec(range);
        let start = m && m[1] ? Number(m[1]) : 0;
        let end = m && m[2] ? Number(m[2]) : buf.length - 1;
        if (!Number.isFinite(start) || start < 0) start = 0;
        if (!Number.isFinite(end) || end >= buf.length) end = buf.length - 1;
        if (start > end) {
          res.writeHead(416, { "content-range": `bytes */${buf.length}` });
          res.end();
          return;
        }
        res.writeHead(206, {
          "content-type": "audio/mpeg",
          "content-length": String(end - start + 1),
          "content-range": `bytes ${start}-${end}/${buf.length}`,
          "accept-ranges": "bytes",
          "cache-control": "no-store",
        });
        res.end(buf.subarray(start, end + 1));
        return;
      }
      res.writeHead(200, {
        "content-type": "audio/mpeg",
        "content-length": String(buf.length),
        "accept-ranges": "bytes",
        "cache-control": "no-store",
      });
      res.end(buf);
      return;
    }
    if (pathname === "/transcript.vtt") {
      send("text/vtt; charset=utf-8", VTT_TEXT);
      return;
    }
    if (pathname === "/transcript.pdf") {
      send("application/pdf", "%PDF-1.7\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");
      return;
    }
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("not found");
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      serverBase = `http://127.0.0.1:${server.address().port}`;
      resolve({ base: serverBase });
    });
  });
}

/* ── 主流程 ── */
try {
  rmSync(vault, { recursive: true, force: true });
  rmSync(outDir, { recursive: true, force: true });
  if (ownConfigDir) rmSync(configDir, { recursive: true, force: true });
  mkdirSync(vault, { recursive: true });
  mkdirSync(outDir, { recursive: true });
  mkdirSync(configDir, { recursive: true });
  mkdirSync(reports, { recursive: true });
  writeFileSync(path.join(vault, "欢迎.md"), "# 欢迎\n\n音视频与播客验收用库。\n", "utf8");
  writeFileSync(settingsFile, JSON.stringify({ lastVault: null, recent: [] }), "utf8");

  const srtPath = path.join(outDir, "本地字幕.srt");
  const jsonPath = path.join(outDir, "本地转写.json");
  const badPath = path.join(outDir, "垃圾内容.txt");
  writeFileSync(srtPath, SRT_TEXT, "utf8");
  writeFileSync(jsonPath, PODCAST_JSON_TEXT, "utf8");
  writeFileSync(badPath, BAD_TEXT, "utf8");

  const fixture = await startServer();
  const base = fixture.base;

  const session = useExe ? await connect() : await launch();
  browser = session.browser;
  const page = session.page;

  await page.evaluate((dir) => window.__kn.openVaultAt(dir), vault);
  await waitFor(async () => {
    const s = await state(page);
    return s.phase === "ready" && same(s.vault, vault) ? s : null;
  }, 20000);
  check("打开测试库", same((await state(page)).vault, vault));

  /* ── 入口 ── */
  await openReaderViaMore(page);
  check(
    "更多菜单打开阅读收件箱",
    (await page.locator(".kn-reader-title").innerText()).includes("阅读收件箱"),
  );

  /* ── 订阅播客 RSS ── */
  await page.fill('input[aria-label="订阅源地址"]', `${base}/podcast.xml`);
  const addToastPromise = waitToast(page, "已订阅");
  await page.press('input[aria-label="订阅源地址"]', "Enter");
  await page.waitForSelector('.kn-reader-item-title:has-text("播客第一期")', { timeout: 15000 });
  const addToast = await addToastPromise;
  check("添加播客 RSS 订阅后提示已订阅", Boolean(addToast) && addToast.includes("本地播客"), addToast ?? "");

  const st = await readerState(page);
  const item = st.items.find((entry) => entry.title === "播客第一期");
  check(
    "订阅条目带 enclosure 音频字段（地址 / MIME / 时长 65 秒）",
    Boolean(item) &&
      item.audioUrl === `${base}/audio.mp3` &&
      item.audioType === "audio/mpeg" &&
      item.audioDuration === 65,
    JSON.stringify({ audioUrl: item?.audioUrl, audioType: item?.audioType, audioDuration: item?.audioDuration }),
  );
  check(
    "订阅条目带 podcast:transcript 转写稿字段",
    Boolean(item) && item.transcriptUrl === `${base}/transcript.vtt` && item.transcriptType === "text/vtt",
    JSON.stringify({ transcriptUrl: item?.transcriptUrl, transcriptType: item?.transcriptType }),
  );

  const metaText = await page.locator(".kn-reader-item-meta").first().innerText();
  check("条目列表标出播客与时长（播客 01:05）", metaText.includes("播客 01:05"), metaText);

  /* ── 点开条目：预览头部出现原生 audio 播放条 ── */
  await page.locator(".kn-reader-item", { hasText: "播客第一期" }).click();
  await page.waitForSelector(".kn-reader-audio-box", { timeout: 15000 });
  const audioInfo = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="kn-reader-audio"]');
    if (!el) return null;
    return {
      tag: el.tagName,
      controls: el.controls,
      preload: el.preload,
      src: el.getAttribute("src"),
      resolved: el.src,
    };
  });
  check(
    "预览头部出现原生 audio controls 播放条，src 指向 enclosure",
    Boolean(audioInfo) &&
      audioInfo.tag === "AUDIO" &&
      audioInfo.controls === true &&
      audioInfo.preload === "metadata" &&
      audioInfo.src === `${base}/audio.mp3`,
    JSON.stringify(audioInfo),
  );
  const audioMeta = await page.locator(".kn-reader-audio-meta").innerText().catch(() => "");
  const audioLabel = await page.locator(".kn-reader-audio-label").innerText().catch(() => "");
  check(
    "播放条标签显示「播客音频」与「MP3 · 01:05」",
    audioLabel.includes("播客音频") && audioMeta === "MP3 · 01:05",
    JSON.stringify({ audioLabel, audioMeta }),
  );
  const audioReady = await waitFor(async () => {
    const info = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="kn-reader-audio"]');
      if (!el) return null;
      return { readyState: el.readyState, error: el.error ? el.error.code : null, duration: el.duration };
    });
    return info && (info.readyState >= 1 || info.error !== null) ? info : null;
  }, 8000);
  check(
    "音频资源可被 WebView 加载（readyState ≥ 1 且无解码错误）",
    Boolean(audioReady) && audioReady.error === null && audioReady.readyState >= 1,
    JSON.stringify(audioReady),
  );
  await page.screenshot({ path: path.join(reports, "podcast-accept.png") });

  /* ── 抓取 podcast:transcript 声明的 VTT 转写稿 ── */
  const fetchBtn = page.locator(".kn-reader-transcript-fetch");
  const fetchBtnText = await fetchBtn.innerText().catch(() => "");
  check(
    "选中播客条目后出现「抓取转写稿（VTT）」按钮",
    (await fetchBtn.count()) === 1 && fetchBtnText.includes("抓取转写稿（VTT）"),
    fetchBtnText,
  );
  const fetchToastPromise = waitToast(page, "播客第一期");
  await fetchBtn.click();
  const fetchToast = await fetchToastPromise;
  check(
    "抓取转写稿后提示已存为时间戳笔记（VTT，2 段）",
    Boolean(fetchToast) &&
      fetchToast.includes("已存为时间戳笔记") &&
      fetchToast.includes("播客第一期") &&
      fetchToast.includes("VTT") &&
      fetchToast.includes("2 段"),
    fetchToast ?? "",
  );
  const fetchedPath = path.join(clipDir, "播客第一期.md");
  const fetchedOk = await waitFor(() => existsSync(fetchedPath), 8000);
  const fetchedText = fetchedOk ? readFileSync(fetchedPath, "utf8") : "";
  check("转写稿笔记写入 剪藏/播客第一期.md", Boolean(fetchedOk), fetchedPath);
  check(
    "转写稿笔记 frontmatter 带 剪藏 + 转写稿 标签",
    fetchedText.includes("tags: [剪藏, 转写稿]"),
    (fetchedText.match(/^tags:.*$/m) ?? [""])[0],
  );
  check(
    "转写稿笔记带来源行、音频行与段数",
    fetchedText.includes(`> 来源：[${base}/transcript.vtt](${base}/transcript.vtt)`) &&
      fetchedText.includes(`> 音频：[${base}/audio.mp3](${base}/audio.mp3)`) &&
      fetchedText.includes("· 2 段"),
    (fetchedText.match(/^> .*$/gm) ?? []).join(" | "),
  );
  check(
    "转写稿笔记每段带时间戳与说话人",
    fetchedText.includes("**00:01** **主持人**：欢迎收听第一期节目。") &&
      fetchedText.includes("**00:05** **嘉宾**：今天我们来聊一聊播客转写。"),
    (fetchedText.match(/^\*\*.*$/gm) ?? []).join(" | "),
  );

  /* ── 本地导入 SRT（带剪藏标签） ── */
  await page.fill('input[aria-label="剪藏标签"]', "播客, 节目");
  await page.evaluate((p) => window.__kn.setOpenFile(() => Promise.resolve(p)), srtPath);
  const srtToastPromise = waitToast(page, "本地字幕");
  await page.click(".kn-reader-transcript-import");
  const srtToast = await srtToastPromise;
  check(
    "导入本地 SRT 后提示已存为时间戳笔记（SRT，2 段）",
    Boolean(srtToast) &&
      srtToast.includes("已存为时间戳笔记") &&
      srtToast.includes("本地字幕") &&
      srtToast.includes("SRT") &&
      srtToast.includes("2 段"),
    srtToast ?? "",
  );
  const srtNotePath = path.join(clipDir, "本地字幕.md");
  const srtOk = await waitFor(() => existsSync(srtNotePath), 8000);
  const srtText = srtOk ? readFileSync(srtNotePath, "utf8") : "";
  check("SRT 笔记写入 剪藏/本地字幕.md", Boolean(srtOk), srtNotePath);
  check(
    "SRT 笔记 frontmatter 含剪藏标签与转写稿",
    srtText.includes("tags: [剪藏, 播客, 节目, 转写稿]"),
    (srtText.match(/^tags:.*$/m) ?? [""])[0],
  );
  check(
    "SRT 笔记带时间戳段落、来源行与音频行",
    srtText.includes("**00:01** 第一条本地字幕。") &&
      srtText.includes("**00:04** 第二条本地字幕。") &&
      srtText.includes(`> 来源：[${srtPath}](${srtPath})`) &&
      srtText.includes(`> 音频：[${base}/audio.mp3](${base}/audio.mp3)`),
    (srtText.match(/^\*\*.*$/gm) ?? []).join(" | "),
  );

  /* ── 本地导入播客转写 JSON ── */
  await page.evaluate((p) => window.__kn.setOpenFile(() => Promise.resolve(p)), jsonPath);
  const jsonToastPromise = waitToast(page, "本地转写");
  await page.click(".kn-reader-transcript-import");
  const jsonToast = await jsonToastPromise;
  check(
    "导入播客转写 JSON 后提示已存为时间戳笔记（PODCAST-JSON，1 段）",
    Boolean(jsonToast) &&
      jsonToast.includes("已存为时间戳笔记") &&
      jsonToast.includes("本地转写") &&
      jsonToast.includes("PODCAST-JSON") &&
      jsonToast.includes("1 段"),
    jsonToast ?? "",
  );
  const jsonNotePath = path.join(clipDir, "本地转写.md");
  const jsonOk = await waitFor(() => existsSync(jsonNotePath), 8000);
  const jsonText = jsonOk ? readFileSync(jsonNotePath, "utf8") : "";
  check(
    "播客 JSON 笔记带说话人与时间戳",
    jsonOk && jsonText.includes("**00:10** **主播**：欢迎收听播客转写稿测试。"),
    (jsonText.match(/^\*\*.*$/gm) ?? []).join(" | "),
  );

  /* ── 无字幕内容的文件给出中文错误，不落盘 ── */
  await page.evaluate((p) => window.__kn.setOpenFile(() => Promise.resolve(p)), badPath);
  await page.click(".kn-reader-transcript-import");
  const badError = await waitFor(async () => {
    const text = await page.locator(".kn-reader-transcript-error").innerText().catch(() => "");
    return text.includes("没有识别到可用的字幕段落") ? text : null;
  }, 8000);
  check("导入无字幕内容的文件给出中文错误", Boolean(badError), badError ?? "");
  check("失败时不新增笔记", !existsSync(path.join(clipDir, "垃圾内容.md")));
  await page.evaluate(() => window.__kn.setOpenFile(null));

  /* ── PDF 转写稿被明确拒绝（hint 与 %PDF- 文件头两条路径） ── */
  const pdfErrHint = await page.evaluate(async (url) => {
    try {
      await window.__kn.reader.fetchTranscript(url, "application/pdf");
      return null;
    } catch (e) {
      return String(e);
    }
  }, `${base}/transcript.pdf`);
  check(
    "抓取 PDF 转写稿被明确拒绝（按类型 hint）",
    Boolean(pdfErrHint) && pdfErrHint.includes("暂不支持 PDF 转写稿"),
    pdfErrHint ?? "",
  );
  const pdfErrMagic = await page.evaluate(async (url) => {
    try {
      await window.__kn.reader.fetchTranscript(url, null);
      return null;
    } catch (e) {
      return String(e);
    }
  }, `${base}/transcript.pdf`);
  check(
    "抓取 PDF 转写稿被明确拒绝（按 %PDF- 文件头）",
    Boolean(pdfErrMagic) && pdfErrMagic.includes("暂不支持 PDF 转写稿"),
    pdfErrMagic ?? "",
  );

  /* ── 关闭重开：播客字段与播放条仍在 ── */
  await page.keyboard.press("Escape");
  check("按 Esc 关闭阅读收件箱", Boolean(await dialogGone(page)) && (await state(page)).readerOpen === false);
  const readerJsonPath = path.join(vault, ".kn", "reader.json");
  const readerJson = existsSync(readerJsonPath) ? readFileSync(readerJsonPath, "utf8") : "";
  check(
    "reader.json 持久化播客字段（audioUrl / audioDuration / transcriptUrl）",
    readerJson.includes("audioUrl") &&
      readerJson.includes("audioDuration") &&
      readerJson.includes("transcriptUrl") &&
      readerJson.includes("transcriptType"),
  );
  await openReaderViaMore(page);
  await page.waitForSelector('.kn-reader-item-title:has-text("播客第一期")', { timeout: 8000 });
  const metaAgain = await page.locator(".kn-reader-item-meta").first().innerText();
  check("重开收件箱后条目仍标出播客时长", metaAgain.includes("播客 01:05"), metaAgain);
  await page.locator(".kn-reader-item", { hasText: "播客第一期" }).click();
  await page.waitForSelector(".kn-reader-audio-box", { timeout: 15000 });
  check(
    "重开收件箱后仍能显示音频播放条",
    (await page.locator('[data-testid="kn-reader-audio"]').count()) === 1,
  );

  check("没有控制台错误", consoleErrors.length === 0, consoleErrors.join(" | "));
  check("全程无外部网络请求", externalRequests.length === 0, externalRequests.join(" | "));
  writeFileSync(
    path.join(reports, "podcast-accept.json"),
    JSON.stringify({ when: new Date().toISOString(), results, vault, clipDir, outDir }, null, 2),
    "utf8",
  );
} catch (err) {
  check("验收过程没有抛错", false, String(err?.stack ?? err));
  writeFileSync(
    path.join(reports, "podcast-accept.json"),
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
  await new Promise((resolve) => {
    if (server) server.close(() => resolve());
    else resolve();
  });
  if (process.env.KEEP_VAULT !== "1") {
    for (let attempt = 0; attempt < 6; attempt += 1) {
      try {
        rmSync(vault, { recursive: true, force: true });
        rmSync(outDir, { recursive: true, force: true });
        break;
      } catch {
        await sleep(400);
      }
    }
  }
  const passed = results.filter((r) => r.ok).length;
  console.log(`\npodcast-accept：通过 ${passed}/${results.length}`);
  process.exit(passed === results.length ? 0 : 1);
}
