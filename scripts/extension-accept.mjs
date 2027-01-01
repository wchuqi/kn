// 浏览器扩展（PLAN §151）验收：
// 本机假文章服务（/article 正文页、/missing 404）+ 真窗口 KN（打开验收库、MCP Server 运行中）→
// 用读写令牌 POST 本机 MCP 的 /api/clip（带 Origin: chrome-extension://…）→ 200 {ok, path, title, chars}，
// 写出 `剪藏/扩展剪藏测试.md`（frontmatter tags: [剪藏, 浏览器扩展]、正文含 alpha / beta、`## 选中文字` 引用块）→
// 只读令牌 403 mcp_write_forbidden、无令牌 401、缺 url 400、ftp:// 400、404 页面 400、GET 405、OPTIONS 204 →
// 扩展文件静态校验（manifest MV3 / 权限 / host_permissions / popup.html / popup.js 语法与 /api/clip / 无外部主机）→
// 0 外部请求、0 控制台错误。
//
// 全程只连本机：127.0.0.1 的假文章服务与 MCP 端口、Tauri IPC 与 CDP 调试端口。
//
// 用法：
//   node scripts/extension-accept.mjs
//   KN_EXE=1 KN_CDP_PORT=9252 node scripts/extension-accept.mjs   # 连已经启动的调试版
//
// 报告写到 samples/reports/extension-accept.json。
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXE = path.join(root, "src-tauri", "target", "debug", "kn.exe");
const reports = path.join(root, "samples", "reports");
const PORT = Number(process.env.KN_CDP_PORT ?? 9252);
const useExe = process.env.KN_EXE === "1";
const configDir = process.env.KN_CONFIG_DIR ?? path.join(os.tmpdir(), "kn-accept", "extension");
const webviewDir = path.join(os.tmpdir(), "kn-accept", "extension-webview");
const vault = path.join(os.tmpdir(), `kn-extension-vault-${process.pid}`);

let articleServer = null;
let ARTICLE_BASE = "";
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

/* ── 本机假文章服务 ─────────────────────────────────────────── */

const ARTICLE_HTML = `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>扩展剪藏测试</title></head>
<body>
<article>
  <h1>扩展剪藏测试</h1>
  <p>第一段正文，包含关键词 alpha，用来验证正文抽取。</p>
  <p>第二段正文，包含关键词 beta，用来验证段落保留。</p>
  <p>第三段正文，补充一些内容，让正文抽取更稳定。</p>
</article>
</body>
</html>`;

async function startArticleServer() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      httpLog.push({ path: url.pathname });
      if (url.pathname === "/article") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(ARTICLE_HTML);
        return;
      }
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("not found");
    });
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      articleServer = srv;
      ARTICLE_BASE = `http://127.0.0.1:${srv.address().port}`;
      resolve(ARTICLE_BASE);
    });
  });
}

function isLocalUrl(url) {
  if (url.startsWith(ARTICLE_BASE)) return true;
  if (url.startsWith("http://127.0.0.1:") || url.startsWith("http://localhost:")) return true;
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

async function clip(endpoint, token, payload, extraHeaders = {}) {
  const headers = { "content-type": "application/json", ...extraHeaders };
  if (token !== null) headers.authorization = `Bearer ${token}`;
  const res = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify(payload) });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, json, text };
}

function writeVault(rel, text) {
  const p = path.join(vault, ...rel.split("/"));
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, text, "utf8");
  return p;
}

async function main() {
  await startArticleServer();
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

  // 等 MCP 服务运行并指向验收库。
  const status = await waitFor(async () => {
    const s = await page.evaluate(() => window.__kn.mcp.refresh());
    return s && s.running && s.vault && String(s.vault).replace(/\\/g, "/").toLowerCase() === vault.replace(/\\/g, "/").toLowerCase() ? s : null;
  }, 10000);
  check("本机 MCP 服务运行中并指向验收库", Boolean(status?.running) && Boolean(status?.endpointUrl), JSON.stringify({ running: status?.running, url: status?.endpointUrl }));
  if (!status?.running) throw new Error("MCP 服务没有运行，无法测试 /api/clip");
  const base = status.endpointUrl.replace(/\/mcp$/, "");
  const clipUrl = `${base}/api/clip`;
  const writeToken = status.token;
  const readToken = status.readOnlyToken;

  // ① 读写令牌 + 扩展 Origin：剪藏成功。
  const articleUrl = `${ARTICLE_BASE}/article`;
  const ok = await clip(clipUrl, writeToken, { url: articleUrl, title: "扩展剪藏测试", selection: "选中的一句话" }, { origin: "chrome-extension://abcdefghijklmnop" });
  check("POST /api/clip（读写令牌 + chrome-extension Origin）→ 200 ok:true", ok.status === 200 && ok.json?.ok === true && ok.json?.title === "扩展剪藏测试" && ok.json?.chars > 0, JSON.stringify({ status: ok.status, body: ok.json }));
  check("响应回 Access-Control-Allow-Origin: chrome-extension://…", ok.headers.get("access-control-allow-origin") === "chrome-extension://abcdefghijklmnop", String(ok.headers.get("access-control-allow-origin")));
  const savedPath = ok.json?.path ?? "";
  check("返回的 path 指向库内 剪藏/扩展剪藏测试.md", savedPath.replace(/\\/g, "/").endsWith("剪藏/扩展剪藏测试.md") && existsSync(savedPath), savedPath);
  const savedMd = existsSync(savedPath) ? readFileSync(savedPath, "utf8") : "";
  check("笔记 frontmatter：title / source / tags: [剪藏, 浏览器扩展]", savedMd.includes('title: "扩展剪藏测试"') && savedMd.includes(`source: "${articleUrl}"`) && savedMd.includes("tags: [剪藏, 浏览器扩展]"), savedMd.slice(0, 220));
  check("笔记正文含抽取到的正文（alpha / beta）与标题", savedMd.includes("# 扩展剪藏测试") && savedMd.includes("alpha") && savedMd.includes("beta"), savedMd.slice(0, 500));
  check("选中文字以「## 选中文字」引用块追加在末尾", savedMd.includes("## 选中文字") && savedMd.includes("> 选中的一句话"), savedMd.slice(-160));
  check("假文章服务收到 GET /article", httpLog.some((r) => r.path === "/article"), JSON.stringify(httpLog));

  // ② 只读令牌：403 mcp_write_forbidden，不写盘。
  const beforeRead = httpLog.length;
  const denied = await clip(clipUrl, readToken, { url: articleUrl, title: "只读不该写" });
  check("只读令牌 POST /api/clip → 403 mcp_write_forbidden", denied.status === 403 && denied.json?.code === "mcp_write_forbidden", JSON.stringify({ status: denied.status, body: denied.json }));
  check("只读令牌被拒后没有抓取文章、没有写出新笔记", httpLog.length === beforeRead && !existsSync(path.join(vault, "剪藏", "只读不该写.md")));

  // ③ 无令牌 / 错令牌：401。
  const noAuth = await clip(clipUrl, null, { url: articleUrl });
  check("无令牌 POST /api/clip → 401 mcp_unauthorized", noAuth.status === 401 && noAuth.json?.code === "mcp_unauthorized", JSON.stringify({ status: noAuth.status, body: noAuth.json }));
  const badAuth = await clip(clipUrl, "kn_rw_wrong", { url: articleUrl });
  check("错误令牌 POST /api/clip → 401", badAuth.status === 401, String(badAuth.status));

  // ④ 参数与抓取错误：400。
  const noUrl = await clip(clipUrl, writeToken, { title: "没有网址" });
  check("缺 url → 400「缺少 url」", noUrl.status === 400 && noUrl.json?.error === "缺少 url", JSON.stringify({ status: noUrl.status, body: noUrl.json }));
  const badScheme = await clip(clipUrl, writeToken, { url: "ftp://example.com/x" });
  check("ftp:// 网址 → 400「只支持 http:// 或 https:// 链接」", badScheme.status === 400 && String(badScheme.json?.error ?? "").includes("只支持 http:// 或 https:// 链接"), JSON.stringify({ status: badScheme.status, body: badScheme.json }));
  const missing = await clip(clipUrl, writeToken, { url: `${ARTICLE_BASE}/missing` });
  check("404 页面 → 400 抓取失败（不写笔记）", missing.status === 400 && missing.json?.ok === false && String(missing.json?.error ?? "").length > 0 && !existsSync(path.join(vault, "剪藏", "missing.md")), JSON.stringify({ status: missing.status, body: missing.json }));

  // ⑤ 方法 / 预检。
  const getClip = await fetch(clipUrl, { method: "GET", headers: { authorization: `Bearer ${writeToken}` } });
  check("GET /api/clip → 405，Allow: POST, OPTIONS", getClip.status === 405 && (getClip.headers.get("allow") ?? "").includes("POST"), JSON.stringify({ status: getClip.status, allow: getClip.headers.get("allow") }));
  const options = await fetch(clipUrl, { method: "OPTIONS", headers: { origin: "chrome-extension://abcdefghijklmnop" } });
  check("OPTIONS /api/clip（扩展 Origin）→ 204 预检并回 Allow-Origin", options.status === 204 && options.headers.get("access-control-allow-origin") === "chrome-extension://abcdefghijklmnop" && (options.headers.get("access-control-allow-methods") ?? "").includes("POST"), JSON.stringify({ status: options.status, acao: options.headers.get("access-control-allow-origin"), methods: options.headers.get("access-control-allow-methods") }));

  // ⑥ 扩展文件静态校验。
  const extDir = path.join(root, "extensions", "kn-extension");
  const manifest = JSON.parse(readFileSync(path.join(extDir, "manifest.json"), "utf8"));
  const html = readFileSync(path.join(extDir, "popup.html"), "utf8");
  const js = readFileSync(path.join(extDir, "popup.js"), "utf8");
  check("扩展 manifest：MV3、名称 KN 剪藏、弹窗 popup.html", manifest.manifest_version === 3 && manifest.name === "KN 剪藏" && manifest.action?.default_popup === "popup.html");
  check("扩展权限：activeTab / scripting / storage，host_permissions 只有 127.0.0.1 与 localhost", JSON.stringify(manifest.permissions) === JSON.stringify(["activeTab", "scripting", "storage"]) && JSON.stringify(manifest.host_permissions) === JSON.stringify(["http://127.0.0.1/*", "http://localhost/*"]), JSON.stringify({ permissions: manifest.permissions, hosts: manifest.host_permissions }));
  check("popup.html 引用 popup.js 且有令牌 / 端口 / 两个剪藏按钮 / 状态区", html.includes('<script src="popup.js"></script>') && html.includes('id="token"') && html.includes('id="port"') && html.includes('id="clip-page"') && html.includes('id="clip-selection"') && html.includes('id="status"'));
  check("popup.js 调 /api/clip + Bearer 令牌 + chrome.storage.local + scripting.executeScript，且没有外部主机地址", js.includes("/api/clip") && js.includes("Authorization") && js.includes("Bearer ${token}") && js.includes("chrome.storage.local") && js.includes("chrome.scripting.executeScript") && !/https?:\/\/(?!127\.0\.0\.1)/.test(js.replace(/\^https\?:\\\/\\\//g, "")), (js.match(/https?:\/\/[^\s"'`]+/g) ?? []).join(" | "));
  const syntax = spawnSync(process.execPath, ["--check", path.join(extDir, "popup.js")], { encoding: "utf8" });
  check("popup.js 语法检查（node --check）通过", syntax.status === 0, syntax.stderr ?? "");

  check("全程没有向外部主机发请求（只连本机假文章服务、MCP 端口、IPC / 调试端口）", externalRequests.length === 0, externalRequests.slice(0, 3).join(" ; "));
  const dirtyErrors = consoleErrors.filter((text) => !/favicon/.test(text));
  check("全程没有控制台错误", dirtyErrors.length === 0, dirtyErrors.slice(0, 5).join(" | "));

  writeFileSync(
    path.join(reports, "extension-accept.json"),
    JSON.stringify(
      {
        when: new Date().toISOString(),
        results,
        clipUrl,
        savedPath,
        savedNote: savedMd.slice(0, 800),
        httpRequests: httpLog.length,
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
    if (articleServer) {
      await new Promise((resolve) => articleServer.close(() => resolve()));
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
    console.log(`\nextension-accept：通过 ${passed}/${results.length}`);
    process.exit(passed === results.length ? 0 : 1);
  });
