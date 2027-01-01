// 社交连接器（PLAN §150）真窗口验收：
// 本机假 HTTP 服务模拟五个公开接口（Reddit / GitHub / Bluesky / V2EX / Mastodon）→
// 打开验收库 → 用调试钩子把五个端点指向本机假服务 → 标题栏「更多」→「社交连接器…」对话框 →
// 默认 Reddit / 目标 rust → 抓取 → 2 条条目、状态行、详情、存为笔记写 `剪藏/社交：Reddit · Rust 1.90.md`
// （frontmatter tags: [剪藏, 社交]、来源行、正文、标签、原帖链接）→ 打开已存笔记 →
// 切 GitHub（搜索条件）/ Bluesky（账号）/ V2EX（hot 与节点 tech）/ Mastodon（user@instance）逐个抓取并核对
// 请求路径与条目 → 错误路径（Reddit 目标 broken → HTTP 500 toast）→ 空目标禁用抓取 → Esc 关闭 →
// 0 外部请求、0 控制台错误。
//
// 全程只连本机：127.0.0.1 的假社交接口、Tauri IPC 与 CDP 调试端口。
//
// 用法：
//   node scripts/social-accept.mjs
//   KN_EXE=1 KN_CDP_PORT=9251 node scripts/social-accept.mjs   # 连已经启动的调试版
//
// 报告写到 samples/reports/social-accept.json，截图 samples/reports/social-accept-*.png。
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
const PORT = Number(process.env.KN_CDP_PORT ?? 9251);
const useExe = process.env.KN_EXE === "1";
const configDir = process.env.KN_CONFIG_DIR ?? path.join(os.tmpdir(), "kn-accept", "social");
const webviewDir = path.join(os.tmpdir(), "kn-accept", "social-webview");
const vault = path.join(os.tmpdir(), `kn-social-vault-${process.pid}`);

let socialServer = null;
let SOCIAL_BASE = "";
let launched = null;
let browser = null;
const results = [];
const externalRequests = [];
const consoleErrors = [];
const httpLog = [];

function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail: String(detail ?? "") });
  console.log(`${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 10000, interval = 150) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value) return value;
    } catch {
      /* retry */
    }
    await sleep(interval);
  }
  return null;
}

/* ── 本机假社交接口 ─────────────────────────────────────────── */

const REDDIT_JSON = {
  data: {
    children: [
      { data: { name: "t3_a", title: "Rust 1.90", author: "alice", score: 120, num_comments: 45, permalink: "/r/rust/comments/a/rust_190/", created_utc: 1700000000, selftext: "Release notes for Rust 1.90.", subreddit_name_prefixed: "r/rust", url: "https://example.com/rust" } },
      { data: { name: "t3_b", title: "Link post", author: "bob", score: 3, num_comments: 1, permalink: "/r/rust/comments/b/link/", created_utc: 1700000100, selftext: "", subreddit: "rust", url: "https://example.com/link" } },
    ],
  },
};
const GITHUB_JSON = {
  items: [
    { id: 42, full_name: "rust-lang/rust", description: "Empowering everyone to build reliable and efficient software.", stargazers_count: 100000, open_issues_count: 12000, html_url: "https://github.com/rust-lang/rust", language: "Rust", updated_at: "2027-01-01T00:00:00Z", owner: { login: "rust-lang" }, topics: ["compiler", "rust"] },
    { id: 43, full_name: "tokio-rs/tokio", description: "A runtime for writing reliable asynchronous applications with Rust.", stargazers_count: 28000, open_issues_count: 300, html_url: "https://github.com/tokio-rs/tokio", language: "Rust", updated_at: "2027-01-01T01:00:00Z", owner: { login: "tokio-rs" }, topics: ["async"] },
  ],
};
const BLUESKY_JSON = {
  feed: [
    { post: { uri: "at://did:plc:abc/app.bsky.feed.post/3k2", author: { handle: "bsky.app", displayName: "Bluesky" }, record: { text: "Hello Bluesky\nsecond line", createdAt: "2027-01-01T10:00:00.000Z" }, likeCount: 88, replyCount: 7 } },
    { post: { uri: "at://did:plc:abc/app.bsky.feed.post/3k3", author: { handle: "jay.bsky.team", displayName: "Jay" }, record: { text: "Another post", createdAt: "2027-01-01T11:00:00.000Z" }, likeCount: 5, replyCount: 1 } },
  ],
};
const V2EX_HOT = [
  { id: 1001, title: "V2EX 主题", url: "https://www.v2ex.com/t/1001", replies: 12, content: "raw", content_rendered: "<p>Hello <b>V2EX</b></p>", created: 1700000000, member: { username: "alice" }, node: { title: "技术", name: "tech" } },
  { id: 1002, title: "第二个主题", url: "https://www.v2ex.com/t/1002", replies: 3, content: "raw2", content_rendered: "<p>Second</p>", created: 1700000200, member: { username: "bob" }, node: { title: "分享", name: "share" } },
];
const V2EX_TECH = [
  { id: 2001, title: "tech 节点主题", url: "https://www.v2ex.com/t/2001", replies: 5, content: "raw", content_rendered: "<p>Tech node</p>", created: 1700000300, member: { username: "carol" }, node: { title: "技术", name: "tech" } },
];
const MASTODON_LOOKUP = { id: "1", acct: "Gargron", display_name: "Eugen Rochko", username: "Gargron" };
const MASTODON_STATUSES = [
  { id: "555", url: "https://mastodon.social/@Gargron/555", content: "<p>Hello <a href=\"x\">Mastodon</a> &amp; friends</p>", created_at: "2027-01-01T08:00:00.000Z", favourites_count: 9, replies_count: 2, account: { acct: "Gargron", display_name: "Eugen Rochko" } },
  { id: "556", url: "https://mastodon.social/@Gargron/556", content: "<p>Second status</p>", created_at: "2027-01-01T09:00:00.000Z", favourites_count: 1, replies_count: 0, account: { acct: "Gargron", display_name: "Eugen Rochko" } },
];

async function startSocialServer() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const pathname = url.pathname;
      httpLog.push({ path: pathname, query: url.search });
      const send = (status, payload) => {
        res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify(payload));
      };
      if (pathname === "/r/rust/hot.json") return send(200, REDDIT_JSON);
      if (pathname === "/r/broken/hot.json") return send(500, { error: "boom" });
      if (pathname === "/user/spez/submitted.json") return send(200, { data: { children: [{ data: { name: "t3_u", title: "User post", author: "spez", score: 9, num_comments: 2, permalink: "/r/announcements/comments/u/", created_utc: 1700000000, selftext: "User post body", subreddit_name_prefixed: "r/announcements", url: "https://example.com/u" } }] } });
      if (pathname === "/search/repositories") return send(200, GITHUB_JSON);
      if (pathname === "/xrpc/app.bsky.feed.getAuthorFeed") return send(200, BLUESKY_JSON);
      if (pathname === "/api/topics/hot.json") return send(200, V2EX_HOT);
      if (pathname === "/api/topics/show.json") return send(200, V2EX_TECH);
      if (pathname === "/api/v1/accounts/lookup") return send(200, MASTODON_LOOKUP);
      if (pathname === "/api/v1/accounts/1/statuses") return send(200, MASTODON_STATUSES);
      send(404, { error: "not found" });
    });
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      socialServer = srv;
      SOCIAL_BASE = `http://127.0.0.1:${srv.address().port}`;
      resolve(SOCIAL_BASE);
    });
  });
}

function isLocalUrl(url) {
  if (url.startsWith(SOCIAL_BASE)) return true;
  if (url.startsWith(`http://127.0.0.1:${PORT}/`) || url.startsWith(`http://localhost:${PORT}/`)) return true;
  let host = "";
  try {
    host = new URL(url).host.toLowerCase();
  } catch {
    return false;
  }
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
      /* 调试端口还没起来 */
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
  if (!existsSync(EXE)) throw new Error(`找不到调试版 kn.exe：${EXE}`);
  rmSync(webviewDir, { recursive: true, force: true });
  const child = spawn(EXE, [], {
    cwd: path.join(root, "src-tauri"),
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}`,
      WEBVIEW2_USER_DATA_FOLDER: webviewDir,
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
    if (msg.type() !== "error") return;
    consoleErrors.push(msg.text());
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
const toastText = async (page) => (await appState(page)).toast ?? "";
const waitToast = (page, part, timeout = 12000) =>
  waitFor(async () => {
    const text = await toastText(page);
    return text.includes(part) ? text : null;
  }, timeout);

async function dialogState(page) {
  return page.evaluate(() => {
    const el = document.querySelector(".kn-social");
    if (!el) return null;
    return {
      title: el.querySelector(".kn-social-title")?.textContent ?? "",
      platforms: [...el.querySelectorAll(".kn-social-platform")].map((b) => ({
        id: b.getAttribute("data-platform"),
        label: b.textContent ?? "",
        pressed: b.getAttribute("aria-pressed") === "true",
      })),
      target: el.querySelector('input[aria-label="社交目标"]')?.value ?? "",
      loadDisabled: el.querySelector(".kn-social-load")?.disabled ?? null,
      status: el.querySelector(".kn-social-status")?.textContent ?? "",
      items: [...el.querySelectorAll(".kn-social-item")].map((b) => ({
        id: b.getAttribute("data-id"),
        platform: b.getAttribute("data-platform"),
        title: b.querySelector(".kn-social-item-title")?.textContent ?? "",
        meta: b.querySelector(".kn-social-item-meta")?.textContent ?? "",
        excerpt: b.querySelector(".kn-social-item-excerpt")?.textContent ?? "",
        active: b.classList.contains("is-active"),
      })),
      detailTitle: el.querySelector(".kn-social-detail-title")?.textContent ?? "",
      detailMeta: el.querySelector(".kn-social-detail-meta")?.textContent ?? "",
      detailContent: el.querySelector(".kn-social-detail-content")?.textContent ?? "",
      detailTags: [...el.querySelectorAll(".kn-social-tag")].map((t) => t.textContent ?? ""),
      saved: el.querySelector(".kn-social-saved")?.textContent ?? "",
      empty: el.querySelector(".kn-social-empty")?.textContent ?? "",
    };
  });
}

function writeVault(rel, text) {
  const p = path.join(vault, ...rel.split("/"));
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, text, "utf8");
  return p;
}

async function main() {
  await startSocialServer();
  mkdirSync(reports, { recursive: true });
  rmSync(vault, { recursive: true, force: true });
  writeVault("笔记/示例.md", "# 示例\n\n一篇笔记。\n");

  const session = useExe ? await connect() : await launch();
  browser = session.browser;
  const page = session.page;
  watch(browser);
  attach(page);
  page.on("dialog", (d) => d.dismiss().catch(() => undefined));

  await page.waitForFunction(() => Boolean(window.__kn), null, { timeout: 30000 });
  await page.evaluate(() => window.__kn.ready);
  await page.evaluate((dir) => window.__kn.openVaultAt(dir), vault);
  const opened = await waitFor(async () => {
    const s = await appState(page);
    return s.phase === "ready" && String(s.vault ?? "").replace(/\\/g, "/").toLowerCase() === vault.replace(/\\/g, "/").toLowerCase() ? s : null;
  }, 25000);
  check("打开验收库", Boolean(opened));

  // 把五个端点指向本机假服务。
  const endpoints = await page.evaluate((base) => window.__kn.social.setEndpoints({ reddit: base, github: base, bluesky: base, v2ex: base, mastodon: base }), SOCIAL_BASE);
  check("social_set_endpoints 把五个端点指向本机假服务", endpoints.reddit === SOCIAL_BASE && endpoints.github === SOCIAL_BASE && endpoints.bluesky === SOCIAL_BASE && endpoints.v2ex === SOCIAL_BASE && endpoints.mastodon === SOCIAL_BASE, JSON.stringify(endpoints));

  // ① 打开对话框。
  await page.evaluate(() => window.__kn.social.open());
  await page.waitForSelector(".kn-social", { timeout: 8000 });
  let st = await dialogState(page);
  check("打开「社交连接器」对话框（.kn-social，role=dialog）", Boolean(st) && st.title.includes("社交连接器"));
  check("五个平台按钮（Reddit / GitHub / Bluesky / V2EX / Mastodon），默认 Reddit", st.platforms.length === 5 && st.platforms.map((p) => p.label).join("|") === "Reddit|GitHub|Bluesky|V2EX|Mastodon" && st.platforms[0].pressed === true, JSON.stringify(st.platforms));
  check("默认目标 rust、状态行提示先抓取、列表为空", st.target === "rust" && st.status.includes("还没有抓取") && st.items.length === 0 && st.empty.includes("还没有条目"), JSON.stringify({ target: st.target, status: st.status, empty: st.empty }));

  // ② Reddit 抓取。
  const beforeReddit = httpLog.length;
  await page.locator(".kn-social-load").click();
  const redditLoaded = await waitFor(async () => {
    const s = await dialogState(page);
    return s && s.items.length === 2 ? s : null;
  }, 10000);
  check("Reddit 抓取 → 2 条条目", Boolean(redditLoaded), JSON.stringify(redditLoaded?.items?.map((i) => i.title) ?? []));
  const redditReqs = httpLog.slice(beforeReddit);
  check("请求 GET /r/rust/hot.json?limit=20", redditReqs.some((r) => r.path === "/r/rust/hot.json" && r.query.includes("limit=20")), JSON.stringify(redditReqs));
  st = await dialogState(page);
  check("状态行「Reddit · rust · 2 条 · 抓取于 HH:mm」", st.status.startsWith("Reddit · rust · 2 条 · 抓取于 "), st.status);
  check("第一条选中：标题 Rust 1.90、元信息 @alice · r/rust · 分 120 · 评论 45 · 时间", st.items[0].active === true && st.items[0].title === "Rust 1.90" && st.items[0].meta.includes("@alice") && st.items[0].meta.includes("r/rust") && st.items[0].meta.includes("分 120") && st.items[0].meta.includes("评论 45"), st.items[0].meta);
  check("详情：标题 / 元信息 / 正文 / 标签 #reddit #r/rust", st.detailTitle === "Rust 1.90" && st.detailMeta.includes("@alice") && st.detailContent.includes("Release notes for Rust 1.90.") && st.detailTags.join("|") === "#reddit|#r/rust", JSON.stringify({ title: st.detailTitle, tags: st.detailTags }));
  await page.screenshot({ path: path.join(reports, "social-accept-reddit.png") });

  // ③ 存为笔记。
  const saveToastPromise = waitToast(page, "已存为笔记：社交：Reddit · Rust 1.90", 10000);
  await page.locator(".kn-social-save").click();
  const saveToast = await saveToastPromise;
  check("点「存为笔记」→ toast「已存为笔记：社交：Reddit · Rust 1.90（N 字）」", Boolean(saveToast) && saveToast.includes("社交：Reddit · Rust 1.90"), saveToast ?? "");
  const savedFile = path.join(vault, "剪藏", "社交：Reddit · Rust 1.90.md");
  const savedReady = await waitFor(() => existsSync(savedFile), 8000);
  check("写出 剪藏/社交：Reddit · Rust 1.90.md", Boolean(savedReady), savedFile);
  const savedMd = existsSync(savedFile) ? readFileSync(savedFile, "utf8") : "";
  check("笔记 frontmatter：title / source / tags: [剪藏, 社交]", savedMd.includes('title: "社交：Reddit · Rust 1.90"') && savedMd.includes('source: "https://www.reddit.com/r/rust/comments/a/rust_190/"') && savedMd.includes("tags: [剪藏, 社交]"), savedMd.slice(0, 200));
  check("笔记正文：来源行、元信息、## 正文、Release notes、标签、原帖链接", savedMd.includes("> 来源：[Reddit](https://www.reddit.com/r/rust/comments/a/rust_190/)") && savedMd.includes("> @alice") && savedMd.includes("## 正文") && savedMd.includes("Release notes for Rust 1.90.") && savedMd.includes("标签：#reddit #r/rust") && savedMd.includes("原帖：https://www.reddit.com/r/rust/comments/a/rust_190/"), savedMd.slice(0, 400));
  st = await dialogState(page);
  check("对话框显示已存路径与「打开笔记」按钮", st.saved.includes("剪藏") && st.saved.includes("社交：Reddit · Rust 1.90.md"), st.saved);
  await page.locator(".kn-social-open-saved").click();
  const openedSaved = await waitFor(async () => {
    const s = await appState(page);
    return s.socialOpen === false && s.active && String(s.active).replace(/\\/g, "/").toLowerCase() === savedFile.replace(/\\/g, "/").toLowerCase() ? s : null;
  }, 8000);
  check("点「打开笔记」关闭对话框并打开已存笔记", Boolean(openedSaved), (await appState(page)).active ?? "");

  // ④ GitHub。
  await page.evaluate(() => window.__kn.social.open());
  await page.waitForSelector(".kn-social", { timeout: 8000 });
  await page.locator('.kn-social-platform[data-platform="github"]').click();
  st = await dialogState(page);
  check("切 GitHub：目标默认 language:rust stars:>1000", st.target === "language:rust stars:>1000" && st.platforms[1].pressed === true, st.target);
  const beforeGithub = httpLog.length;
  await page.locator(".kn-social-load").click();
  const githubLoaded = await waitFor(async () => {
    const s = await dialogState(page);
    return s && s.items.length === 2 ? s : null;
  }, 10000);
  check("GitHub 抓取 → 2 条仓库", Boolean(githubLoaded), JSON.stringify(githubLoaded?.items?.map((i) => i.title) ?? []));
  const githubReqs = httpLog.slice(beforeGithub);
  check("请求 /search/repositories?q=language%3Arust%20stars%3A%3E1000&sort=stars&order=desc&per_page=20", githubReqs.some((r) => r.path === "/search/repositories" && r.query.includes("q=language%3Arust%20stars%3A%3E1000") && r.query.includes("sort=stars") && r.query.includes("per_page=20")), JSON.stringify(githubReqs));
  st = await dialogState(page);
  check("GitHub 第一条：rust-lang/rust、★ 100000、开放 issue 12000、正文含 Topics", st.items[0].title === "rust-lang/rust" && st.items[0].meta.includes("★ 100000") && st.items[0].meta.includes("开放 issue 12000") && st.detailContent.includes("Topics: compiler, rust"), st.items[0].meta + " | " + st.detailContent.slice(0, 80));

  // ⑤ Bluesky。
  await page.locator('.kn-social-platform[data-platform="bluesky"]').click();
  st = await dialogState(page);
  check("切 Bluesky：目标默认 bsky.app", st.target === "bsky.app", st.target);
  const beforeBluesky = httpLog.length;
  await page.locator(".kn-social-load").click();
  const blueskyLoaded = await waitFor(async () => {
    const s = await dialogState(page);
    return s && s.items.length === 2 ? s : null;
  }, 10000);
  check("Bluesky 抓取 → 2 条动态", Boolean(blueskyLoaded), JSON.stringify(blueskyLoaded?.items?.map((i) => i.title) ?? []));
  const blueskyReqs = httpLog.slice(beforeBluesky);
  check("请求 /xrpc/app.bsky.feed.getAuthorFeed?actor=bsky.app&limit=20", blueskyReqs.some((r) => r.path === "/xrpc/app.bsky.feed.getAuthorFeed" && r.query.includes("actor=bsky.app") && r.query.includes("limit=20")), JSON.stringify(blueskyReqs));
  st = await dialogState(page);
  check("Bluesky 第一条：Hello Bluesky、赞 88、评论 7、正文含第二行", st.items[0].title === "Hello Bluesky" && st.items[0].meta.includes("赞 88") && st.items[0].meta.includes("评论 7") && st.detailContent.includes("second line"), st.items[0].meta);

  // ⑥ V2EX：hot 与节点 tech。
  await page.locator('.kn-social-platform[data-platform="v2ex"]').click();
  st = await dialogState(page);
  check("切 V2EX：目标默认 hot", st.target === "hot", st.target);
  const beforeV2ex = httpLog.length;
  await page.locator(".kn-social-load").click();
  const v2exLoaded = await waitFor(async () => {
    const s = await dialogState(page);
    return s && s.items.length === 2 ? s : null;
  }, 10000);
  check("V2EX hot 抓取 → 2 条主题", Boolean(v2exLoaded), JSON.stringify(v2exLoaded?.items?.map((i) => i.title) ?? []));
  check("请求 /api/topics/hot.json", httpLog.slice(beforeV2ex).some((r) => r.path === "/api/topics/hot.json"), JSON.stringify(httpLog.slice(beforeV2ex)));
  st = await dialogState(page);
  check("V2EX 第一条：V2EX 主题、评论 12、正文去 HTML 为 Hello V2EX", st.items[0].title === "V2EX 主题" && st.items[0].meta.includes("评论 12") && st.detailContent === "Hello V2EX", st.detailContent);
  await page.locator('input[aria-label="社交目标"]').fill("tech");
  const beforeTech = httpLog.length;
  await page.locator(".kn-social-load").click();
  const techLoaded = await waitFor(async () => {
    const s = await dialogState(page);
    return s && s.items.length === 1 && s.items[0].title === "tech 节点主题" ? s : null;
  }, 10000);
  check("V2EX 节点 tech 抓取 → 1 条主题", Boolean(techLoaded), JSON.stringify(techLoaded?.items?.map((i) => i.title) ?? []));
  check("请求 /api/topics/show.json?node_name=tech", httpLog.slice(beforeTech).some((r) => r.path === "/api/topics/show.json" && r.query.includes("node_name=tech")), JSON.stringify(httpLog.slice(beforeTech)));

  // ⑦ Mastodon。
  await page.locator('.kn-social-platform[data-platform="mastodon"]').click();
  st = await dialogState(page);
  check("切 Mastodon：目标默认 Gargron@mastodon.social", st.target === "Gargron@mastodon.social", st.target);
  const beforeMastodon = httpLog.length;
  await page.locator(".kn-social-load").click();
  const mastodonLoaded = await waitFor(async () => {
    const s = await dialogState(page);
    return s && s.items.length === 2 ? s : null;
  }, 10000);
  check("Mastodon 抓取 → 2 条动态", Boolean(mastodonLoaded), JSON.stringify(mastodonLoaded?.items?.map((i) => i.title) ?? []));
  const mastodonReqs = httpLog.slice(beforeMastodon);
  check("请求 lookup?acct=Gargron 与 /api/v1/accounts/1/statuses?limit=20&exclude_replies=true", mastodonReqs.some((r) => r.path === "/api/v1/accounts/lookup" && r.query.includes("acct=Gargron")) && mastodonReqs.some((r) => r.path === "/api/v1/accounts/1/statuses" && r.query.includes("limit=20") && r.query.includes("exclude_replies=true")), JSON.stringify(mastodonReqs));
  st = await dialogState(page);
  check("Mastodon 第一条：Hello Mastodon & friends、收藏 9、回复 2", st.items[0].title === "Hello Mastodon & friends" && st.items[0].meta.includes("收藏 9") && st.items[0].meta.includes("回复 2") && st.detailContent === "Hello Mastodon & friends", st.items[0].meta + " | " + st.detailContent);
  await page.screenshot({ path: path.join(reports, "social-accept-mastodon.png") });

  // ⑧ 错误路径：Reddit 目标 broken → HTTP 500。
  await page.locator('.kn-social-platform[data-platform="reddit"]').click();
  await page.locator('input[aria-label="社交目标"]').fill("broken");
  await page.locator(".kn-social-load").click();
  const errToast = await waitToast(page, "抓取失败：HTTP 500", 10000);
  check("Reddit 目标 broken → toast「抓取失败：HTTP 500」", Boolean(errToast), errToast ?? "");
  st = await dialogState(page);
  check("抓取失败后 Reddit 列表为空（不显示上一个平台的条目）", st.items.length === 0 && st.empty.includes("还没有条目"), JSON.stringify({ items: st.items.length, empty: st.empty }));

  // ⑨ 空目标：抓取按钮禁用。
  await page.locator('input[aria-label="社交目标"]').fill("");
  st = await dialogState(page);
  check("目标为空时「抓取」按钮禁用", st.loadDisabled === true, String(st.loadDisabled));

  // ⑩ Esc 关闭。
  await page.keyboard.press("Escape");
  const closed = await waitFor(async () => (await dialogState(page)) === null, 5000);
  check("Esc 关闭「社交连接器」对话框", Boolean(closed));

  check("全程没有向外部主机发请求（只连本机假社交接口、IPC / 调试端口）", externalRequests.length === 0, externalRequests.slice(0, 3).join(" ; "));
  const dirtyErrors = consoleErrors.filter((text) => !/favicon/.test(text));
  check("全程没有控制台错误", dirtyErrors.length === 0, dirtyErrors.slice(0, 5).join(" | "));

  writeFileSync(
    path.join(reports, "social-accept.json"),
    JSON.stringify(
      {
        when: new Date().toISOString(),
        results,
        httpRequests: httpLog.length,
        savedNote: savedMd.slice(0, 600),
        externalRequests,
        consoleErrors,
      },
      null,
      2,
    ),
    "utf8",
  );
}

main()
  .catch(async (err) => {
    check("验收过程没有抛错", false, String(err?.stack ?? err));
    console.log(String(err?.stack ?? err));
  })
  .finally(async () => {
    if (browser) {
      const pg = browser.contexts()[0]?.pages()[0];
      await pg?.evaluate(() => window.__kn.social.setEndpoints({})).catch(() => undefined);
    }
    if (socialServer) {
      await new Promise((resolve) => socialServer.close(() => resolve()));
    }
    if (!useExe) {
      await browser?.close().catch(() => undefined);
      try {
        launched?.kill();
      } catch {
        /* ignore */
      }
      await sleep(800);
      try {
        rmSync(webviewDir, { recursive: true, force: true });
      } catch {
        /* 进程还没完全退出时忽略 */
      }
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
      if (!useExe && path.resolve(configDir).startsWith(path.resolve(os.tmpdir()))) {
        rmSync(configDir, { recursive: true, force: true });
      }
    }
    const passed = results.filter((r) => r.ok).length;
    console.log(`\nsocial-accept：通过 ${passed}/${results.length}`);
    process.exit(passed === results.length ? 0 : 1);
  });
