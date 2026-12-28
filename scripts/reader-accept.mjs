/**
 * 阅读收件箱（RSS / Atom 订阅 + 网页剪藏）真窗口验收：
 * 本地起一个 HTTP 服务当远端：添加 RSS / Atom 订阅 → 列出条目 → 点开抽取正文预览 →
 * 存为「剪藏/」里的 Markdown 笔记 → 刷新保留已读 → 移除订阅 → 网页剪藏落盘 → 同名编号。
 *
 * 用法：
 *   pnpm dev（1420 端口，另开一个终端）
 *   node scripts/reader-accept.mjs
 *   KN_EXE=1 node scripts/reader-accept.mjs   # 连已经启动的调试版，自己不再拉进程
 *
 * 报告写到 samples/reports/reader-accept.json，截图 samples/reports/reader-accept.png。
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXE = path.join(root, "src-tauri", "target", "debug", "kn.exe");
const reports = path.join(root, "samples", "reports");
const vault = path.join(os.tmpdir(), `kn-reader-accept-${process.pid}`);
const clipDir = path.join(vault, "剪藏");
const PORT = Number(process.env.KN_CDP_PORT ?? 9237);
const useExe = process.env.KN_EXE === "1";
if (!process.env.KN_CONFIG_DIR) {
  process.env.KN_CONFIG_DIR = path.join(os.tmpdir(), "kn-accept", "reader");
}
const settingsFile = path.join(process.env.KN_CONFIG_DIR, "settings.json");

const results = [];
let launched = null;
let browser = null;
let server = null;
const consoleErrors = [];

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
    // 剪藏图片本地化用例故意放了一张 404 的坏图，浏览器报资源 404 是预期行为。
    if ((msg.location()?.url ?? "").endsWith("/missing.png")) return;
    consoleErrors.push(msg.text());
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
      WEBVIEW2_USER_DATA_FOLDER: path.join(os.tmpdir(), `kn-reader-webview-${process.pid}`),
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
const statusText = (page) => page.locator(".kn-reader-status").innerText().catch(() => "");
const itemTitles = (page) =>
  page.evaluate(() => Array.from(document.querySelectorAll(".kn-reader-item-title")).map((el) => el.textContent.trim()));
const previewText = (page) => page.locator(".kn-reader-preview").innerText().catch(() => "");

async function openReaderViaMore(page) {
  await page.click('.kn-titlebar-actions .kn-icon-btn[aria-label="更多"]');
  await waitFor(() => page.locator(".kn-menu.is-right").isVisible().catch(() => false));
  await page.locator(".kn-menu.is-right .kn-menu-item", { hasText: "阅读收件箱" }).click();
  await page.waitForSelector(".kn-dialog.kn-reader", { timeout: 8000 });
}

async function openReaderViaDebug(page) {
  await page.evaluate(() => window.__kn.openReaderDialog());
  await page.waitForSelector(".kn-dialog.kn-reader", { timeout: 8000 });
}

const dialogGone = (page) => waitFor(async () => (await page.locator(".kn-dialog.kn-reader").count()) === 0, 8000);

// 1×1 透明 PNG：给假站点的 /img-a.png、/img-b.png 当真实图片体（Rust 按魔数识别）。
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

/* ── 本地测试服务器：RSS / Atom / 三篇文章 ── */
function startServer() {
  let extraItem = false;
  server = http.createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    const base = `http://127.0.0.1:${server.address().port}`;
    const send = (type, body) => {
      res.writeHead(200, { "content-type": type, "cache-control": "no-store" });
      res.end(body);
    };
    const article = (title, unique) => `<!doctype html>
<html lang="zh"><head><meta charset="utf-8"><title>${title}</title></head>
<body><article>
<h1>${title}</h1>
<p>${unique}这段话用来验证正文抽取确实拿到了文章主体，而不是导航栏或者页面外壳，长度也足够让抽取算法识别为正文。</p>
<p>第二段补充更多细节：阅读收件箱会把网页正文转成 Markdown，并用只读的编辑视图渲染出来，看到的排版和笔记里一致。</p>
<p>第三段继续补充内容，确保正文有足够的字符数，不会被判定为太短而抽取失败；同时确认段落之间保留空行。</p>
</article></body></html>`;

    if (pathname === "/feed.xml") {
      const extra = extraItem
        ? `<item><title>本地订阅：第三篇</title><link>${base}/post-2</link><guid>local-third</guid>
             <pubDate>Thu, 24 Dec 2026 08:00:00 +0000</pubDate><description>刷新之后多出来的第三篇。</description></item>`
        : "";
      send(
        "application/rss+xml; charset=utf-8",
        `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <title>本地订阅</title>
    <link>${base}/</link>
    <description>一个本地测试订阅</description>
    <image><url>${base}/icon.png</url><title>本地订阅</title><link>${base}/</link></image>
    <item>
      <title>本地订阅：第一篇</title>
      <link>${base}/post-1</link>
      <guid>local-first</guid>
      <author>测试作者</author>
      <pubDate>Sat, 26 Dec 2026 10:00:00 +0000</pubDate>
      <description><![CDATA[<p>第一篇的摘要文字。</p>]]></description>
    </item>
    <item>
      <title>本地订阅：第二篇</title>
      <link>${base}/post-2</link>
      <guid>local-second</guid>
      <pubDate>Fri, 25 Dec 2026 08:00:00 +0000</pubDate>
      <description>第二篇摘要，包含 <strong>加粗</strong>。</description>
    </item>
    ${extra}
  </channel>
</rss>`,
      );
      return;
    }
    if (pathname === "/atom.xml") {
      send(
        "application/atom+xml; charset=utf-8",
        `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>本地原子订阅</title>
  <subtitle>原子订阅的站点描述</subtitle>
  <icon>${base}/icon.png</icon>
  <link href="${base}/"/>
  <entry>
    <title>原子条目</title>
    <link rel="alternate" href="${base}/post-2"/>
    <id>tag:local,2026:atom-1</id>
    <published>2026-12-27T09:00:00Z</published>
    <summary>原子订阅的摘要。</summary>
  </entry>
</feed>`,
      );
      return;
    }
    if (pathname === "/blog") {
      send(
        "text/html; charset=utf-8",
        `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>本地博客</title>
<link rel="stylesheet" href="/style.css">
<link rel="alternate" type="application/feed+json" title="本地 JSON 订阅" href="/feed.json">
</head><body><p>这是博客首页，订阅地址藏在 head 的 link 里。</p></body></html>`,
      );
      return;
    }
    if (pathname === "/no-feed") {
      send(
        "text/html; charset=utf-8",
        `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>没有订阅的网页</title></head><body><p>这里没有 RSS 链接。</p></body></html>`,
      );
      return;
    }
    if (pathname === "/feed.json") {
      send(
        "application/feed+json; charset=utf-8",
        JSON.stringify({
          version: "https://jsonfeed.org/version/1.1",
          title: "本地 JSON 订阅",
          home_page_url: `${base}/`,
          items: [
            {
              id: "json-1",
              url: `${base}/post-2`,
              title: "JSON 第一条",
              summary: "JSON 摘要",
              content_html:
                "<p>JSON 订阅独有的正文内容，用来验证 JSON Feed 的 content_html 会先转成 Markdown 并缓存进条目，点开条目时不需要再去抓原文链接。这里的字数要超过两百字，这样预览会直接使用缓存正文。再补充一些描述：阅读收件箱支持 RSS、Atom 和 JSON Feed，网页首页也能自动发现订阅地址；OPML 可以批量导入和导出订阅，分组路径会被保留下来，导出后的文件还能再次导入。继续凑够长度，确保这段富文本正文超过两百个字符，这样点击条目时就不会回退去抓取原文，而是直接用这里缓存好的 Markdown。</p>",
              date_published: "2026-12-22T08:00:00Z",
              authors: [{ name: "JSON 作者" }],
            },
          ],
        }),
      );
      return;
    }
    if (pathname === "/post-1") {
      send("text/html; charset=utf-8", article("剪藏测试:第一篇原文", "这是第一篇文章独有的正文段落，"));
      return;
    }
    if (pathname === "/post-2") {
      send("text/html; charset=utf-8", article("剪藏测试:第二篇原文", "这是第二篇文章独有的正文段落，"));
      return;
    }
    if (pathname === "/clip.html") {
      send("text/html; charset=utf-8", article("剪藏测试:网页文章", "网页剪藏独有的正文内容，"));
      return;
    }
    if (pathname === "/clip-ai.html") {
      send(
        "text/html; charset=utf-8",
        `<!doctype html>
<html lang="zh"><head><meta charset="utf-8"><title>AI 智能体与大模型实践</title>
<meta name="description" content="AI 智能体与大模型实践">
</head>
<body><article>
<h1>AI 智能体与大模型实践</h1>
<p>这篇文章讨论人工智能与推理模型的实际应用，正文里也提到人工智能这个已有标签。</p>
<p>第二段补充更多细节：智能体可以调用外部能力完成多步任务，大模型负责理解与生成，两者配合能处理复杂流程。</p>
<p>第三段继续补充内容，确保正文有足够的字符数，不会被判定为太短而抽取失败；同时确认段落之间保留空行。</p>
</article></body></html>`,
      );
      return;
    }
    if (pathname === "/clip-images.html") {
      // 故意延迟 500ms：让「抓取中… 5%」这段进度文案在真窗口里可观察。
      setTimeout(() => {
        send(
          "text/html; charset=utf-8",
          `<!doctype html>
<html lang="zh"><head><meta charset="utf-8"><title>剪藏测试:带图片的文章</title></head>
<body><article>
<h1>剪藏测试:带图片的文章</h1>
<p>第一段用来验证正文抽取，同时正文里带了三张图片，其中两张可以下载，一张是坏链接。</p>
<figure><img src="${base}/img-a.png" alt="配图一" width="1" height="1"></figure>
<p>第二段继续补充足够的文字，让抽取算法确认这是文章主体，并且这一段位于两张图片之间。</p>
<figure><img src="${base}/img-b.png" alt="配图二" width="1" height="1"></figure>
<p>第三段放在坏图片前面，检查下载失败的图片不会阻断其他图片的本地化。</p>
<p><img src="${base}/missing.png" alt="坏图" width="1" height="1"></p>
<p>第四段收尾，继续补充正文长度确保通过最短字符数判断；所有图片说明都要保留在 Markdown 中。</p>
</article></body></html>`,
        );
      }, 500);
      return;
    }
    if (pathname === "/img-a.png" || pathname === "/img-b.png") {
      // 故意延迟：/img-a.png 600ms 让「抓取中… 35%」可观察，/img-b.png 1200ms 让「正在下载图片 1/3」可观察。
      const delay = pathname === "/img-a.png" ? 600 : 1200;
      setTimeout(() => {
        res.writeHead(200, { "content-type": "image/png", "cache-control": "no-store" });
        res.end(TINY_PNG);
      }, delay);
      return;
    }
    if (pathname === "/icon.png") {
      send("image/png", TINY_PNG);
      return;
    }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({
        base: `http://127.0.0.1:${server.address().port}`,
        setExtra: (value) => {
          extraItem = value;
        },
      });
    });
  });
}

try {
  rmSync(vault, { recursive: true, force: true });
  rmSync(path.dirname(settingsFile), { recursive: true, force: true });
  mkdirSync(vault, { recursive: true });
  mkdirSync(path.dirname(settingsFile), { recursive: true });
  mkdirSync(reports, { recursive: true });
  writeFileSync(path.join(vault, "欢迎.md"), "# 欢迎\n\n阅读收件箱验收用库。\n", "utf8");
  writeFileSync(
    path.join(vault, "已有标签.md"),
    "---\ntags: [人工智能, 读书]\n---\n\n# 已有标签\n\n这个库已经用过的标签。\n",
    "utf8",
  );
  writeFileSync(settingsFile, JSON.stringify({ lastVault: null, recent: [] }), "utf8");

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
  await waitFor(async () => {
    const s = await state(page);
    return s.tags?.some((entry) => entry.tag === "人工智能") ? s : null;
  }, 15000);

  /* ── 入口与空状态 ── */
  await openReaderViaMore(page);
  const initialStatus = await waitFor(async () => {
    const text = await statusText(page);
    return text === "还没有订阅" ? text : null;
  });
  check("更多菜单打开阅读收件箱，初始状态为空", Boolean(initialStatus) && (await page.locator(".kn-reader-title").innerText()).includes("阅读收件箱"));
  check(
    "三栏都在，空列表给引导",
    (await page.locator(".kn-reader-side").count()) === 1 &&
      (await page.locator(".kn-reader-items").count()) === 1 &&
      (await page.locator(".kn-reader-preview").count()) === 1 &&
      (await page.locator(".kn-reader-empty").innerText()).includes("还没有订阅"),
  );

  /* ── 非法地址被拦下 ── */
  await page.fill('input[aria-label="订阅源地址"]', "file:///etc/passwd");
  await page.click(".kn-reader-add-btn");
  const badFeedError = await waitFor(async () => {
    const text = await page.locator(".kn-reader-add .kn-dialog-error").innerText().catch(() => "");
    return text.includes("只支持 http:// 或 https:// 链接") ? text : null;
  });
  check("非法订阅地址给出中文错误，不发请求", Boolean(badFeedError) && (await readerState(page)).feeds.length === 0, badFeedError ?? "");

  /* ── 添加 RSS 订阅 ── */
  await page.fill('input[aria-label="订阅源地址"]', `${base}/feed.xml`);
  const addToastPromise = waitToast(page, "已订阅");
  await page.press('input[aria-label="订阅源地址"]', "Enter");
  await page.waitForSelector('.kn-reader-item-title:has-text("本地订阅：第一篇")', { timeout: 15000 });
  const addToast = await addToastPromise;
  check("添加 RSS 订阅后提示已订阅", Boolean(addToast) && addToast.includes("本地订阅"), addToast ?? "");
  const afterAddStatus = await waitFor(async () => {
    const text = await statusText(page);
    return text === "1 个订阅 · 2 条 · 2 条未读" ? text : null;
  });
  check("订阅源与条目统计正确", Boolean(afterAddStatus), (await statusText(page)) || "");
  const titlesAfterAdd = await itemTitles(page);
  check(
    "条目按发布时间倒序排列",
    JSON.stringify(titlesAfterAdd) === JSON.stringify(["本地订阅：第一篇", "本地订阅：第二篇"]),
    JSON.stringify(titlesAfterAdd),
  );
  check(
    "左侧出现订阅源与未读角标",
    (await page.locator('button[aria-label="订阅 本地订阅"]').count()) === 1 &&
      (await page.locator('button[aria-label="订阅 本地订阅"] .kn-reader-badge').innerText()) === "2",
  );
  const afterAdd = await readerState(page);
  check(
    "RSS 摘要去掉了 HTML 标签",
    afterAdd.items.some((item) => item.title === "本地订阅：第二篇" && item.summary.includes("第二篇摘要，包含 加粗")) &&
      !afterAdd.items.some((item) => item.summary.includes("<strong>")),
    JSON.stringify(afterAdd.items.map((item) => item.summary)),
  );
  /* ── P2：订阅描述与站点图标 ── */
  const localFeed = afterAdd.feeds.find((feed) => feed.title === "本地订阅");
  const localIconAbs = localFeed?.iconPath ? path.join(vault, ...localFeed.iconPath.split("/")) : "";
  check(
    "RSS 订阅解析出站点描述并下载站点图标",
    localFeed?.description === "一个本地测试订阅" &&
      localFeed?.iconUrl === `${base}/icon.png` &&
      /^\.kn\/reader-icons\/feed-[0-9a-f]+\.png$/.test(localFeed?.iconPath ?? "") &&
      Boolean(localIconAbs) && existsSync(localIconAbs) &&
      Buffer.compare(readFileSync(localIconAbs), TINY_PNG) === 0,
    JSON.stringify({ description: localFeed?.description, iconUrl: localFeed?.iconUrl, iconPath: localFeed?.iconPath }),
  );
  const feedRowTitle = await page.locator('button[aria-label="订阅 本地订阅"]').getAttribute("title").catch(() => "");
  check(
    "订阅行提示含地址、分组与站点描述",
    feedRowTitle === `${base}/feed.xml\n一个本地测试订阅`,
    feedRowTitle ?? "",
  );
  const feedIconImg = await waitFor(
    async () =>
      page.evaluate(() => {
        const img = document.querySelector('button[aria-label="订阅 本地订阅"] img.kn-reader-feed-icon');
        return img && img.complete && img.naturalWidth > 0
          ? { src: img.getAttribute("src") ?? "", naturalWidth: img.naturalWidth }
          : null;
      }),
    12000,
  );
  check(
    "左栏订阅图标是真实解码的本地图片（走 asset 协议，不经过远程地址）",
    Boolean(feedIconImg) &&
      feedIconImg.naturalWidth > 0 &&
      feedIconImg.src.startsWith("http://asset.localhost/") &&
      !feedIconImg.src.includes(base) &&
      (await page.locator('button[aria-label="订阅 本地订阅"] .kn-reader-feed-mono').count()) === 0,
    JSON.stringify(feedIconImg ?? null),
  );

  /* ── 点开条目：抓原文 → 抽取 → 只读预览 ── */
  await page.locator(".kn-reader-item", { hasText: "本地订阅：第一篇" }).click();
  const previewReady = await waitFor(async () => {
    const text = await previewText(page);
    return text.includes("剪藏测试:第一篇原文") && text.includes("这是第一篇文章独有的正文段落") ? text : null;
  }, 20000);
  check("点开条目抽取原文并渲染 Markdown 预览", Boolean(previewReady), (previewReady ?? "").slice(0, 80));
  check(
    "预览是 Milkdown 只读渲染而不是纯文本",
    (await page.locator(".kn-reader-preview-body .milkdown .ProseMirror").count()) === 1 &&
      !(await page.locator(".kn-reader-preview-body .ProseMirror").innerText()).includes("<article"),
  );
  const readStatus = await waitFor(async () => {
    const text = await statusText(page);
    return text.includes("1 条未读") ? text : null;
  });
  check("打开条目自动标为已读", Boolean(readStatus) && (await page.locator(".kn-reader-item.is-read").count()) === 1, (await statusText(page)) || "");
  await waitFor(() => page.locator('button[aria-label="存为笔记"]').isEnabled().catch(() => false), 12000);
  check(
    "预览操作区有存为笔记 / 打开原文",
    (await page.locator('button[aria-label="存为笔记"]').isEnabled()) &&
      (await page.locator('button[aria-label="打开原文"]').count()) === 1,
  );

  /* ── 存为笔记 ── */
  const saveToastPromise = waitToast(page, "已存为笔记");
  await page.click('button[aria-label="存为笔记"]');
  const saveToast = await saveToastPromise;
  check("存为笔记后给出提示并关闭对话框", Boolean(saveToast) && Boolean(await dialogGone(page)), saveToast ?? "");
  const firstPath = await waitFor(async () => {
    const s = await state(page);
    return s.active && s.active.endsWith(".md") && s.active.includes("剪藏") ? s.active : null;
  }, 15000);
  check("存好的笔记自动在编辑器打开", Boolean(firstPath) && same(path.dirname(firstPath), clipDir), firstPath ?? "");
  const firstText = firstPath && existsSync(firstPath) ? readFileSync(firstPath, "utf8") : "";
  check(
    "剪藏笔记含 frontmatter / 来源 / 标签 / 标题",
    firstText.startsWith("---\n") &&
      firstText.includes('title: "剪藏测试:第一篇原文"') &&
      firstText.includes(`source: "${base}/post-1"`) &&
      firstText.includes("tags: [剪藏]") &&
      firstText.includes("# 剪藏测试:第一篇原文") &&
      /date: \d{4}-\d{2}-\d{2}/.test(firstText) &&
      firstText.includes("> 来源："),
  );
  check(
    "正文转成 Markdown 且没有残留 HTML",
    firstText.includes("这是第一篇文章独有的正文段落") &&
      firstText.includes("第二段补充更多细节") &&
      !firstText.includes("<article") &&
      !firstText.includes("<h1>"),
  );
  check(
    "文件名清掉了非法字符（冒号变空格）",
    Boolean(firstPath) && path.basename(firstPath) === "剪藏测试 第一篇原文.md",
    firstPath ? path.basename(firstPath) : "",
  );

  /* ── 状态持久化：重新打开后仍记得订阅与已读 ── */
  await openReaderViaDebug(page);
  await page.waitForSelector('.kn-reader-item-title:has-text("本地订阅：第一篇")', { timeout: 10000 });
  const reopenStatus = await waitFor(async () => {
    const text = await statusText(page);
    return text === "1 个订阅 · 2 条 · 1 条未读" ? text : null;
  });
  const persisted = await readerState(page);
  check(
    "重开对话框后订阅与已读状态都在",
    Boolean(reopenStatus) &&
      persisted.feeds.length === 1 &&
      persisted.items.length === 2 &&
      persisted.items.find((item) => item.title === "本地订阅：第一篇")?.read === true &&
      (await page.locator(".kn-reader-item.is-read").count()) === 1,
    JSON.stringify({ status: await statusText(page), feeds: persisted.feeds.length }),
  );

  /* ── 筛选：关键字 + 只看未读 ── */
  await page.fill('input[aria-label="筛选条目"]', "第二篇");
  const searched = await waitFor(async () => {
    const titles = await itemTitles(page);
    return titles.length === 1 && titles[0].includes("第二篇") ? titles : null;
  });
  check("关键字筛选只剩匹配条目", Boolean(searched), JSON.stringify(searched));
  await page.fill('input[aria-label="筛选条目"]', "");
  await waitFor(async () => (await itemTitles(page)).length === 2);
  await page.click('button[aria-label="只看未读"]');
  const unreadFiltered = await waitFor(async () => {
    const titles = await itemTitles(page);
    return titles.length === 1 && titles[0].includes("第二篇") ? titles : null;
  });
  check("只看未读隐藏已读条目", Boolean(unreadFiltered), JSON.stringify(unreadFiltered));
  await page.click('button[aria-label="只看未读"]');
  await waitFor(async () => (await itemTitles(page)).length === 2);
  await page.click('button[aria-label="只看已读"]');
  const readFiltered = await waitFor(async () => {
    const titles = await itemTitles(page);
    return titles.length === 1 && titles[0].includes("第一篇") ? titles : null;
  });
  check("只看已读只剩已读条目", Boolean(readFiltered), JSON.stringify(readFiltered));
  await page.click('button[aria-label="全部条目"]');
  const allFiltered = await waitFor(async () => (await itemTitles(page)).length === 2);
  check("全部条目恢复显示所有条目", Boolean(allFiltered), JSON.stringify(await itemTitles(page)));

  /* ── 刷新订阅：新增条目、保留已读 ── */
  fixture.setExtra(true);
  const refreshToastPromise = waitToast(page, "订阅已刷新");
  await page.click('button[aria-label="刷新订阅"]');
  const refreshToast = await refreshToastPromise;
  const threeTitles = await waitFor(async () => {
    const titles = await itemTitles(page);
    return titles.length === 3 ? titles : null;
  }, 15000);
  check("刷新订阅拉到新条目并提示", Boolean(refreshToast) && Boolean(threeTitles), JSON.stringify(threeTitles));
  check(
    "刷新后条目按时间倒序（新的在最前）",
    JSON.stringify(threeTitles) === JSON.stringify(["本地订阅：第一篇", "本地订阅：第二篇", "本地订阅：第三篇"]),
  );
  const refreshed = await readerState(page);
  check(
    "刷新保留已读状态、未读数正确",
    refreshed.items.length === 3 &&
      refreshed.items.find((item) => item.title === "本地订阅：第一篇")?.read === true &&
      refreshed.items.filter((item) => !item.read).length === 2 &&
      (await statusText(page)) === "1 个订阅 · 3 条 · 2 条未读",
    await statusText(page),
  );

  /* ── Atom 订阅：添加 / 列出 / 移除 ── */
  await page.fill('input[aria-label="订阅源地址"]', `${base}/atom.xml`);
  const atomToastPromise = waitToast(page, "已订阅");
  await page.click(".kn-reader-add-btn");
  await page.waitForSelector('.kn-reader-item-title:has-text("原子条目")', { timeout: 15000 });
  const atomToast = await atomToastPromise;
  const twoFeedsStatus = await waitFor(async () => {
    const text = await statusText(page);
    return text === "2 个订阅 · 4 条 · 3 条未读" ? text : null;
  });
  check("添加 Atom 订阅并解析条目", Boolean(atomToast) && Boolean(twoFeedsStatus), (await statusText(page)) || "");
  const twoFeeds = await readerState(page);
  const atomFeedInfo = twoFeeds.feeds.find((feed) => feed.title === "本地原子订阅");
  const atomIconAbs = atomFeedInfo?.iconPath ? path.join(vault, ...atomFeedInfo.iconPath.split("/")) : "";
  check(
    "Atom 订阅解析出站点描述并下载图标",
    atomFeedInfo?.description === "原子订阅的站点描述" &&
      /^\.kn\/reader-icons\/feed-[0-9a-f]+\.png$/.test(atomFeedInfo?.iconPath ?? "") &&
      Boolean(atomIconAbs) && existsSync(atomIconAbs),
    JSON.stringify({ description: atomFeedInfo?.description, iconPath: atomFeedInfo?.iconPath }),
  );
  check(
    "Atom 条目的链接 / 时间 / 摘要解析正确",
    twoFeeds.items.some(
      (item) =>
        item.title === "原子条目" &&
        item.link === `${base}/post-2` &&
        item.summary === "原子订阅的摘要。" &&
        item.publishedMs !== null,
    ),
  );
  const removeToastPromise = waitToast(page, "已移除订阅");
  await page.click('button[aria-label="移除订阅 本地原子订阅"]');
  const removeToast = await removeToastPromise;
  const afterRemove = await waitFor(async () => {
    const s = await readerState(page);
    return s.feeds.length === 1 && s.items.length === 3 && !(await itemTitles(page)).includes("原子条目") ? s : null;
  }, 12000);
  check("移除订阅后它和它的条目一起消失", Boolean(removeToast) && Boolean(afterRemove), removeToast ?? "");
  check("移除后状态回到 1 个订阅 · 3 条 · 2 条未读", (await statusText(page)) === "1 个订阅 · 3 条 · 2 条未读", await statusText(page));

  /* ── 网页剪藏：URL → 正文 → 预览 → 存为笔记 ── */
  await page.fill('input[aria-label="文章链接"]', `${base}/clip.html`);
  await page.fill('input[aria-label="剪藏标签"]', "#技术，读书, 读书, 2026, AI!");
  await page.click(".kn-reader-clip-btn");
  const clipReady = await waitFor(async () => {
    const text = await previewText(page);
    return text.includes("剪藏测试:网页文章") && text.includes("网页剪藏独有的正文内容") ? text : null;
  }, 20000);
  check("粘贴文章链接剪藏：抽正文并预览", Boolean(clipReady), (clipReady ?? "").slice(0, 60));
  check(
    "剪藏预览不选中任何订阅条目",
    (await page.locator(".kn-reader-item.is-active").count()) === 0 &&
      (await page.locator(".kn-reader-preview-body .milkdown .ProseMirror").count()) === 1,
  );
  await waitFor(() => page.locator('button[aria-label="存为笔记"]').isEnabled().catch(() => false), 12000);
  await page.screenshot({ path: path.join(reports, "reader-accept.png") });

  const clipToastPromise = waitToast(page, "已存为笔记");
  await page.click('button[aria-label="存为笔记"]');
  const clipToast = await clipToastPromise;
  check("剪藏存为笔记后提示并关闭对话框", Boolean(clipToast) && Boolean(await dialogGone(page)), clipToast ?? "");
  const secondPath = await waitFor(async () => {
    const s = await state(page);
    return s.active && s.active !== firstPath && s.active.includes("剪藏") && s.active.endsWith(".md") ? s.active : null;
  }, 15000);
  const secondText = secondPath && existsSync(secondPath) ? readFileSync(secondPath, "utf8") : "";
  check(
    "网页剪藏笔记写入 剪藏/ 且内容完整",
    Boolean(secondPath) &&
      same(path.dirname(secondPath), clipDir) &&
      path.basename(secondPath) === "剪藏测试 网页文章.md" &&
      secondText.startsWith("---\n") &&
      secondText.includes('title: "剪藏测试:网页文章"') &&
      secondText.includes(`source: "${base}/clip.html"`) &&
      secondText.includes("tags: [剪藏, 技术, 读书, AI]") &&
      secondText.includes("网页剪藏独有的正文内容") &&
      !secondText.includes("<article"),
    secondPath ?? "",
  );

  /* ── 同名剪藏不覆盖：自动编号 ── */
  await openReaderViaDebug(page);
  await waitFor(async () => (await itemTitles(page)).length === 3);
  await page.fill('input[aria-label="文章链接"]', `${base}/clip.html`);
  await page.click(".kn-reader-clip-btn");
  await waitFor(async () => (await previewText(page)).includes("网页剪藏独有的正文内容"), 20000);
  await waitFor(() => page.locator('button[aria-label="存为笔记"]').isEnabled().catch(() => false), 12000);
  const againToastPromise = waitToast(page, "已存为笔记");
  await page.click('button[aria-label="存为笔记"]');
  await againToastPromise;
  const thirdPath = await waitFor(async () => {
    const s = await state(page);
    return s.active && s.active !== firstPath && s.active !== secondPath && s.active.endsWith(".md") && s.active.includes("剪藏")
      ? s.active
      : null;
  }, 15000);
  const files = existsSync(clipDir) ? readdirSync(clipDir).sort() : [];
  check(
    "同名剪藏再存一份自动编号，不覆盖原笔记",
    Boolean(thirdPath) &&
      path.basename(thirdPath) === "剪藏测试 网页文章 2.md" &&
      files.includes("剪藏测试 第一篇原文.md") &&
      files.includes("剪藏测试 网页文章.md") &&
      files.includes("剪藏测试 网页文章 2.md") &&
      files.length === 3,
    JSON.stringify(files),
  );

  /* ── P1：网页自动发现 feed、JSON Feed、OPML 导入 / 导出 ── */
  await openReaderViaDebug(page);
  await waitFor(async () => (await itemTitles(page)).length === 3);
  check(
    "左栏有导入 / 导出 OPML 按钮",
    (await page.locator('button[aria-label="导入 OPML"]').count()) === 1 &&
      (await page.locator('button[aria-label="导出 OPML"]').isEnabled()),
  );

  await page.fill('input[aria-label="订阅源地址"]', `${base}/no-feed`);
  await page.click(".kn-reader-add-btn");
  const noFeedError = await waitFor(async () => {
    const text = await page.locator(".kn-reader-add .kn-dialog-error").innerText().catch(() => "");
    return text.includes("该网页没有提供 RSS、Atom 或 JSON Feed 地址") ? text : null;
  }, 15000);
  check(
    "网页首页没有 feed 链接时给出明确提示且不新增订阅",
    Boolean(noFeedError) && (await readerState(page)).feeds.length === 1,
    noFeedError ?? "",
  );

  await page.fill('input[aria-label="订阅源地址"]', `${base}/blog`);
  const jsonToastPromise = waitToast(page, "已订阅");
  await page.click(".kn-reader-add-btn");
  await page.waitForSelector('.kn-reader-item-title:has-text("JSON 第一条")', { timeout: 15000 });
  const jsonToast = await jsonToastPromise;
  const jsonStatus = await waitFor(async () => {
    const text = await statusText(page);
    return text === "2 个订阅 · 4 条 · 3 条未读" ? text : null;
  });
  check(
    "从网页首页自动发现 JSON Feed 并订阅",
    Boolean(jsonToast) && jsonToast.includes("本地 JSON 订阅") && Boolean(jsonStatus),
    `${jsonToast ?? ""} | ${(await statusText(page)) || ""}`,
  );
  const discoveredState = await readerState(page);
  const jsonFeed = discoveredState.feeds.find((feed) => feed.title === "本地 JSON 订阅");
  const jsonFeedMonogram = await page
    .locator('button[aria-label="订阅 本地 JSON 订阅"] .kn-reader-feed-mono')
    .innerText()
    .catch(() => "");
  const jsonFeedMonoClass = await page
    .locator('button[aria-label="订阅 本地 JSON 订阅"] .kn-reader-feed-mono')
    .getAttribute("class")
    .catch(() => "");
  check(
    "没有图标的订阅显示首字母色块（含 swatch 配色）",
    jsonFeed?.iconPath === null &&
      jsonFeedMonogram === "本" &&
      /\bswatch-[0-5]\b/.test(jsonFeedMonoClass ?? "") &&
      (await page.locator('button[aria-label="订阅 本地 JSON 订阅"] img.kn-reader-feed-icon').count()) === 0,
    JSON.stringify({ iconPath: jsonFeed?.iconPath, monogram: jsonFeedMonogram, monoClass: jsonFeedMonoClass }),
  );
  const jsonItem = discoveredState.items.find((item) => item.title === "JSON 第一条");
  check("发现的是 feed 地址而不是网页地址", jsonFeed?.url === `${base}/feed.json`, jsonFeed?.url ?? "");
  check(
    "JSON Feed 条目的链接 / 摘要 / 作者 / 时间 / 富文本解析正确",
    jsonItem?.link === `${base}/post-2` &&
      jsonItem?.summary === "JSON 摘要" &&
      jsonItem?.author === "JSON 作者" &&
      typeof jsonItem?.publishedMs === "number" &&
      jsonItem.content.includes("JSON 订阅独有的正文内容"),
    JSON.stringify({ link: jsonItem?.link, summary: jsonItem?.summary, author: jsonItem?.author }),
  );

  await page.locator(".kn-reader-item", { hasText: "JSON 第一条" }).click();
  const jsonPreview = await waitFor(async () => {
    const text = await previewText(page);
    return text.includes("JSON 第一条") && text.includes("JSON 订阅独有的正文内容") ? text : null;
  }, 15000);
  const jsonReadStatus = await waitFor(async () => {
    const text = await statusText(page);
    return text === "2 个订阅 · 4 条 · 2 条未读" ? text : null;
  });
  check(
    "JSON Feed 缓存正文直接预览且打开自动已读",
    Boolean(jsonPreview) && jsonPreview.includes("JSON 作者") && Boolean(jsonReadStatus),
    (jsonPreview ?? "").slice(0, 60),
  );

  const opmlXml = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head><title>验收订阅</title></head>
  <body>
    <outline text="技术">
      <outline type="rss" text="本地订阅（重复）" xmlUrl="${base}/feed.xml"/>
      <outline text="播客">
        <outline type="rss" text="本地原子订阅" xmlUrl="${base}/atom.xml"/>
      </outline>
    </outline>
    <outline text="坏源" xmlUrl="javascript:alert(1)"/>
  </body>
</opml>`;
  const importResult = await page.evaluate((xml) => window.__kn.reader.importOpml(xml), opmlXml);
  check(
    "OPML 导入：新增 1、跳过已存在 1、过滤伪协议（总数 2）",
    importResult.added === 1 && importResult.skipped === 1 && importResult.total === 2,
    JSON.stringify({ added: importResult.added, skipped: importResult.skipped, total: importResult.total }),
  );

  await page.click('button[aria-label="刷新订阅"]');
  await page.waitForSelector('.kn-reader-item-title:has-text("原子条目")', { timeout: 15000 });
  const p1Status = await waitFor(async () => {
    const text = await statusText(page);
    return text === "3 个订阅 · 5 条 · 3 条未读" ? text : null;
  }, 15000);
  check(
    "OPML 导入的订阅刷新后出现在列表并有条目",
    Boolean(p1Status) && (await page.locator('button[aria-label="订阅 本地原子订阅"]').count()) === 1,
    (await statusText(page)) || "",
  );
  const importedState = await readerState(page);
  const atomFeed = importedState.feeds.find((feed) => feed.title === "本地原子订阅");
  check("OPML 分组路径写进订阅", atomFeed?.groupName === "技术 / 播客", atomFeed?.groupName ?? "");
  check(
    "刷新后原有已读状态保留（第一篇与 JSON 第一条）",
    importedState.items.find((item) => item.title === "本地订阅：第一篇")?.read === true &&
      importedState.items.find((item) => item.title === "JSON 第一条")?.read === true &&
      importedState.items.find((item) => item.title === "原子条目")?.read === false,
  );
  const diskReader = JSON.parse(readFileSync(path.join(vault, ".kn", "reader.json"), "utf8"));
  check(
    "OPML 导入的分组落盘到 .kn/reader.json",
    diskReader.feeds.some((feed) => feed.title === "本地原子订阅" && feed.groupName === "技术 / 播客"),
  );

  const exportedXml = await page.evaluate(() => window.__kn.reader.exportOpml());
  check(
    "OPML 导出含 KN 标题 / 全部 http(s) 订阅 / 嵌套分组",
    exportedXml.includes("<?xml version=\"1.0\" encoding=\"UTF-8\"?>") &&
      exportedXml.includes("<title>KN · 阅读收件箱 RSS 订阅</title>") &&
      exportedXml.includes(`xmlUrl="${base}/feed.xml"`) &&
      exportedXml.includes(`xmlUrl="${base}/atom.xml"`) &&
      exportedXml.includes(`xmlUrl="${base}/feed.json"`) &&
      exportedXml.includes('<outline text="技术" title="技术">') &&
      exportedXml.includes('<outline text="播客" title="播客">'),
    exportedXml.slice(0, 120),
  );
  check("OPML 导出不包含伪协议订阅", !exportedXml.includes("javascript:") && !exportedXml.includes("wechat-mp://"));

  /* ── 剪藏图片本地化：进度文案 → 落盘 assets/<slug>/ → 预览显示本地图片 → 存为笔记改写相对路径 ── */
  await openReaderViaDebug(page);
  await waitFor(async () => (await itemTitles(page)).length === 5);
  await page.fill('input[aria-label="文章链接"]', `${base}/clip-images.html`);
  const progressSamples = new Set();
  await page.click(".kn-reader-clip-btn");
  const sampleDeadline = Date.now() + 15000;
  while (Date.now() < sampleDeadline) {
    const text = await previewText(page);
    for (const match of text.match(/抓取中… \d+%|正在下载图片 \d+\/\d+/g) ?? []) progressSamples.add(match);
    if ((await page.locator(".kn-reader-image-summary").count()) > 0) break;
    await sleep(50);
  }
  const sampledProgress = [...progressSamples];
  check(
    "剪藏进度文案先报抓取 / 抽正文百分比，再报图片 N/M",
    sampledProgress.some((text) => text.startsWith("抓取中…")) &&
      sampledProgress.some((text) => text.startsWith("正在下载图片 ")),
    sampledProgress.join(" | ") || "没有采到进度文案",
  );
  const imageSummaryText = await page.locator(".kn-reader-image-summary").innerText().catch(() => "");
  const clipImagesText = await waitFor(async () => {
    const text = await previewText(page);
    return text.includes("剪藏测试:带图片的文章") && text.includes("两张可以下载") ? text : null;
  }, 20000);
  check(
    "剪藏预览抽取带图片的文章并提示 2 张成功 / 1 张失败",
    Boolean(clipImagesText) && imageSummaryText === "已本地化 2 张图片，1 张未下载",
    imageSummaryText || "没有图片摘要",
  );

  const assetRoot = path.join(clipDir, "assets");
  const slugDirs = existsSync(assetRoot) ? readdirSync(assetRoot).filter((name) => /^clip-[0-9a-f]{8}$/.test(name)) : [];
  const clipSlug = slugDirs[0] ?? "";
  const savedImages = clipSlug ? readdirSync(path.join(assetRoot, clipSlug)).sort() : [];
  check(
    "两张可下载图片落盘到 剪藏/assets/clip-<8位>/img-01.png、img-02.png，坏图不阻断",
    slugDirs.length === 1 &&
      JSON.stringify(savedImages) === JSON.stringify(["img-01.png", "img-02.png"]) &&
      Buffer.compare(readFileSync(path.join(assetRoot, clipSlug, "img-01.png")), TINY_PNG) === 0 &&
      Buffer.compare(readFileSync(path.join(assetRoot, clipSlug, "img-02.png")), TINY_PNG) === 0,
    JSON.stringify({ slugDirs, savedImages }),
  );

  const previewImages = await waitFor(
    async () =>
      page.evaluate(() => {
        const imgs = Array.from(document.querySelectorAll(".kn-reader-preview-body img"));
        if (imgs.length < 3) return null;
        return imgs.map((img) => ({
          src: img.getAttribute("src") ?? "",
          raw: img.dataset.knSrc ?? "",
          naturalWidth: img.naturalWidth,
        }));
      }),
    12000,
  );
  const localPreview = (previewImages ?? []).filter((img) => img.raw.startsWith("assets/clip-" + clipSlug.slice(5) + "/"));
  const remotePreview = (previewImages ?? []).filter((img) => img.src.includes(`${base}/missing.png`));
  check(
    "预览里 2 张本地图片通过 asset 协议加载成功，坏图保留原远程地址",
    localPreview.length === 2 &&
      localPreview.every((img) => img.naturalWidth > 0 && img.src.startsWith("http://asset.localhost/") && !img.src.includes(base)) &&
      localPreview.map((img) => img.raw).sort().join("|") ===
        [`assets/${clipSlug}/img-01.png`, `assets/${clipSlug}/img-02.png`].join("|") &&
      remotePreview.length === 1 &&
      remotePreview[0].naturalWidth === 0,
    JSON.stringify({ localPreview, remotePreview }).slice(0, 400),
  );
  await page.screenshot({ path: path.join(reports, "reader-clip-images.png") });

  const imageClipToastPromise = waitToast(page, "已存为笔记");
  await page.click('button[aria-label="存为笔记"]');
  const imageClipToast = await imageClipToastPromise;
  check("带图片的剪藏存为笔记后提示并关闭对话框", Boolean(imageClipToast) && Boolean(await dialogGone(page)), imageClipToast ?? "");
  const imageNotePath = await waitFor(async () => {
    const s = await state(page);
    return s.active && s.active.endsWith("剪藏测试 带图片的文章.md") ? s.active : null;
  }, 15000);
  const imageNoteText = imageNotePath && existsSync(imageNotePath) ? readFileSync(imageNotePath, "utf8") : "";
  check(
    "存下的剪藏笔记把 2 张图片改写成本地相对路径，失败的那张保留远程地址",
    Boolean(imageNotePath) &&
      imageNoteText.includes(`![配图一](assets/${clipSlug}/img-01.png)`) &&
      imageNoteText.includes(`![配图二](assets/${clipSlug}/img-02.png)`) &&
      imageNoteText.includes(`![坏图](${base}/missing.png)`) &&
      !imageNoteText.includes(`${base}/img-a.png`) &&
      !imageNoteText.includes(`${base}/img-b.png`),
    (imageNoteText.match(/!\[[^\]]*\]\([^)]*\)/g) ?? []).join(" | ").slice(0, 300),
  );
  const editorImages = await waitFor(
    async () =>
      page.evaluate(() => {
        const imgs = Array.from(document.querySelectorAll("#kn-editor img"));
        const local = imgs.filter((img) => (img.dataset.knSrc ?? "").startsWith("assets/"));
        return local.length >= 2 && local.every((img) => img.complete && img.naturalWidth > 0)
          ? local.map((img) => ({ raw: img.dataset.knSrc, width: img.naturalWidth }))
          : null;
      }),
    15000,
  );
  check(
    "存好的剪藏笔记在编辑器里打开后，两张本地图片真实解码显示",
    Boolean(editorImages) && editorImages.every((img) => img.width > 0),
    JSON.stringify(editorImages ?? []).slice(0, 300),
  );

  /* ── 剪藏标签自动建议：库内已有标签优先 + 双语主题词典兜底，点击追加进输入框 ── */
  await openReaderViaDebug(page);
  await waitFor(async () => (await itemTitles(page)).length === 5);
  await page.fill('input[aria-label="文章链接"]', `${base}/clip-ai.html`);
  await page.click(".kn-reader-clip-btn");
  const aiPreview = await waitFor(async () => {
    const text = await previewText(page);
    return text.includes("AI 智能体与大模型实践") ? text : null;
  }, 20000);
  const desiredLabels = ["人工智能", "ai", "大模型"];
  const suggestionLabels = await waitFor(async () => {
    const labels = await page.evaluate(() =>
      Array.from(document.querySelectorAll(".kn-reader-tag-chip")).map((el) => el.getAttribute("aria-label") ?? ""),
    );
    return labels.length >= 3 ? labels : null;
  }, 8000);
  const suggestionTexts = (suggestionLabels ?? []).map((label) => label.replace(/^添加标签\s*/, ""));
  const suggestionVisible = await page.evaluate(() =>
    Array.from(document.querySelectorAll(".kn-reader-tag-chip")).map((el) => (el.textContent ?? "").trim()),
  );
  check(
    "推荐标签 chip 只显示标签名，不带 #",
    suggestionVisible.length > 0 && suggestionVisible.every((text) => !text.startsWith("#") && text.length > 0),
    JSON.stringify(suggestionVisible),
  );
  check(
    "剪藏预览后按库内标签与主题词典给出 3 个推荐标签",
    Boolean(aiPreview) &&
      suggestionTexts.length === 3 &&
      desiredLabels.every((want) => suggestionTexts.some((tag) => tag.toLowerCase() === want.toLowerCase())) &&
      suggestionTexts.filter((tag) => tag.toLowerCase() === "ai").length === 1,
    JSON.stringify(suggestionLabels),
  );
  const aiTag = suggestionTexts.find((tag) => tag.toLowerCase() === "ai") ?? "AI";
  await page.click(`button[aria-label="添加标签 ${aiTag}"]`);
  const tagsAfterClick = await page.inputValue('input[aria-label="剪藏标签"]');
  const remainingSuggestions = await page.evaluate(() =>
    Array.from(document.querySelectorAll(".kn-reader-tag-chip")).map((el) => el.getAttribute("aria-label") ?? ""),
  );
  const remainingTexts = remainingSuggestions.map((label) => label.replace(/^添加标签\s*/, ""));
  check(
    "点击推荐标签追加进输入框，已填标签不再推荐",
    tagsAfterClick === aiTag &&
      remainingTexts.length === 2 &&
      remainingTexts.includes("人工智能") &&
      remainingTexts.includes("大模型") &&
      !remainingTexts.some((tag) => tag.toLowerCase() === "ai"),
    JSON.stringify({ tagsAfterClick, remainingSuggestions }),
  );
  await page.click('button[aria-label="添加标签 大模型"]');
  await page.click('button[aria-label="添加标签 人工智能"]');
  const tagsAfterAll = await page.inputValue('input[aria-label="剪藏标签"]');
  const suggestionsAfterAll = await page.locator(".kn-reader-tag-chip").count();
  check(
    "继续点推荐标签按逗号追加，全部已填后不再显示建议",
    tagsAfterAll === `${aiTag}, 大模型, 人工智能` && suggestionsAfterAll === 0,
    JSON.stringify({ tagsAfterAll, suggestionsAfterAll }),
  );
  const aiClipToastPromise = waitToast(page, "已存为笔记");
  await page.click('button[aria-label="存为笔记"]');
  const aiClipToast = await aiClipToastPromise;
  check("带推荐标签的剪藏存为笔记后提示并关闭对话框", Boolean(aiClipToast) && Boolean(await dialogGone(page)), aiClipToast ?? "");
  const aiNotePath = await waitFor(async () => {
    const s = await state(page);
    return s.active && s.active.endsWith("AI 智能体与大模型实践.md") ? s.active : null;
  }, 15000);
  const aiNoteText = aiNotePath && existsSync(aiNotePath) ? readFileSync(aiNotePath, "utf8") : "";
  check(
    "存下的剪藏笔记 frontmatter 含推荐标签（剪藏 + 库内 ai + 大模型 + 人工智能）",
    Boolean(aiNotePath) && aiNoteText.includes(`tags: [剪藏, ${aiTag}, 大模型, 人工智能]`),
    (aiNoteText.match(/^tags:.*$/m) ?? [""])[0],
  );

  /* ── Esc 关闭 ── */
  await openReaderViaDebug(page);
  await waitFor(async () => (await itemTitles(page)).length === 5);
  await page.keyboard.press("Escape");
  check("按 Esc 关闭阅读收件箱", Boolean(await dialogGone(page)) && (await state(page)).readerOpen === false);

  check("没有控制台错误", consoleErrors.length === 0, consoleErrors.join(" | "));
  writeFileSync(
    path.join(reports, "reader-accept.json"),
    JSON.stringify({ when: new Date().toISOString(), results, vault, clipDir }, null, 2),
    "utf8",
  );
} catch (err) {
  check("验收过程没有抛错", false, String(err?.stack ?? err));
  writeFileSync(
    path.join(reports, "reader-accept.json"),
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
        break;
      } catch {
        await sleep(400);
      }
    }
  }
  const passed = results.filter((r) => r.ok).length;
  console.log(`\nreader-accept：通过 ${passed}/${results.length}`);
  process.exit(passed === results.length ? 0 : 1);
}
