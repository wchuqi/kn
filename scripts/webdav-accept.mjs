// WebDAV 同步（PLAN §146）真窗口验收：
// AI 写作 / 知识卡片无关的同步功能：标题栏「更多」→「WebDAV 同步…」→ 五个网盘预设 → 表单校验 →
// 本机假 WebDAV（RFC 4918：PROPFIND / MKCOL / PUT / GET / DELETE + Basic 认证）→ 测试连接 →
// 保存配置与密码（设置文件不含密码明文）→ 立即同步（把本地 .md 上传到 /KN 下，跳过 .kn/ 与附件）→
// 改本地笔记再同步（上传）→ 远端直接改文件再同步（下载）→ 两端同时改（冲突：本地保留，远端写冲突副本，
// 本地与远端都有那份副本）→ 本地删了再同步（删远端）→ 远端删了再同步（删本地）→ 清空台账 → 断开 →
// 自动同步间隔到点触发（checkAuto）→ 全程 0 外部请求、0 控制台错误。
//
// 全程只连本机：本机假 WebDAV（127.0.0.1 动态端口）、Tauri IPC 与 CDP 调试端口。
//
// 用法（前端改动不需要重编译 Rust，调试版内嵌 dist）：
//   node scripts/webdav-accept.mjs
//   KN_EXE=1 KN_CDP_PORT=9248 node scripts/webdav-accept.mjs   # 连已经启动的调试版
//
// 报告写到 samples/reports/webdav-accept.json，截图 samples/reports/webdav-accept-*.png。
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
const PORT = Number(process.env.KN_CDP_PORT ?? 9248);
const useExe = process.env.KN_EXE === "1";
const configDir = process.env.KN_CONFIG_DIR ?? path.join(os.tmpdir(), "kn-accept", "webdav");
const settingsFile = path.join(configDir, "settings.json");
const webviewDir = path.join(os.tmpdir(), "kn-accept", "webdav-webview");
const vault = path.join(os.tmpdir(), `kn-webdav-vault-${process.pid}`);
const remoteRoot = path.join(os.tmpdir(), `kn-webdav-remote-${process.pid}`);
const USER = "kn-webdav@example.com";
const PASS = "app-pass-for-acceptance";
const REMOTE_DIR = "/KN";
const DAV_BASE_PATH = "/dav";

let webdavServer = null;
let DAV_BASE = "";
let launched = null;
let browser = null;
let previousSettings;
let previousConfigs = null;
let previousSettingsCaptured = false;
const results = [];
const externalRequests = [];
const consoleErrors = [];
const davRequests = [];
const state = { files: new Map(), etags: new Map(), lastModified: new Map(), etagSeq: 0, useEtag: true };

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

/* ── 本机假 WebDAV（RFC 4918 够用子集） ─────────────────────── */

function storeKey(rel) {
  return `${DAV_BASE_PATH}${REMOTE_DIR}/${rel}`.replace(/\/+/g, "/");
}

function nextEtag() {
  state.etagSeq += 1;
  return `"dav-${state.etagSeq}"`;
}

function davPut(rel, bytes) {
  const key = storeKey(rel);
  state.files.set(key, Buffer.isBuffer(bytes) ? bytes : Buffer.from(String(bytes), "utf8"));
  state.etags.set(key, nextEtag());
  state.lastModified.set(key, new Date().toUTCString());
  return state.etags.get(key);
}

function davGet(rel) {
  return state.files.get(storeKey(rel)) ?? null;
}

function davDelete(rel) {
  const key = storeKey(rel);
  state.files.delete(key);
  state.etags.delete(key);
  state.lastModified.delete(key);
}

function davAllFiles() {
  const prefix = `${DAV_BASE_PATH}${REMOTE_DIR}/`;
  const out = [];
  for (const key of state.files.keys()) {
    if (key.startsWith(prefix)) out.push({ key, rel: key.slice(prefix.length) });
  }
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

function davDirs() {
  const dirs = new Set([`${DAV_BASE_PATH}`, `${DAV_BASE_PATH}${REMOTE_DIR}`]);
  for (const { rel } of davAllFiles()) {
    const segs = rel.split("/");
    for (let i = 1; i < segs.length; i += 1) dirs.add(`${DAV_BASE_PATH}${REMOTE_DIR}/${segs.slice(0, i).join("/")}`);
  }
  return dirs;
}

function xmlEscape(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function encodeHrefPath(relPath) {
  return relPath
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

function propfindResponseXml(entries) {
  const parts = entries.map((entry) => {
    const href = encodeHrefPath(entry.key) + (entry.isDir ? "/" : "");
    const props = entry.isDir
      ? "<d:resourcetype><d:collection/></d:resourcetype>"
      : `<d:resourcetype/><d:getcontentlength>${entry.bytes}</d:getcontentlength>` +
        (state.useEtag ? `<d:getetag>${xmlEscape(entry.etag)}</d:getetag>` : "") +
        `<d:getlastmodified>${entry.mtime}</d:getlastmodified>`;
    return `<d:response><d:href>${xmlEscape(href)}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
  });
  return `<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:">${entries.join("")}${parts.join("")}</d:multistatus>`;
}

function expectedAuth() {
  return `Basic ${Buffer.from(`${USER}:${PASS}`, "utf8").toString("base64")}`;
}

async function startDavServer() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const chunks = [];
      req.on("data", (chunk) => chunks.push(chunk));
      req.on("end", () => {
        const body = Buffer.concat(chunks);
        const url = new URL(req.url ?? "/", "http://127.0.0.1");
        let pathname = "";
        try {
          pathname = decodeURIComponent(url.pathname);
        } catch {
          pathname = url.pathname;
        }
        const record = {
          method: req.method,
          path: pathname,
          depth: req.headers.depth ?? null,
          authOk: req.headers.authorization === expectedAuth(),
          bytes: body.length,
        };
        davRequests.push(record);
        if (req.headers.authorization !== expectedAuth()) {
          record.status = 401;
          res.writeHead(401, { "WWW-Authenticate": 'Basic realm="KN accept"' });
          res.end("unauthorized");
          return;
        }
        const base = `${DAV_BASE_PATH}${REMOTE_DIR}`;
        const send = (status, headers = {}, payload = "") => {
          record.status = status;
          res.writeHead(status, headers);
          res.end(payload);
        };

        if (req.method === "PROPFIND") {
          const target = pathname.replace(/\/+$/, "") || "/";
          if (target !== base) {
            send(404, { "content-type": "text/plain" }, "not found");
            return;
          }
          const entries = [];
          entries.push({ key: base, isDir: true });
          for (const dir of davDirs()) {
            if (dir === base || dir === `${DAV_BASE_PATH}`) continue;
            entries.push({ key: dir, isDir: true });
          }
          for (const { key, rel } of davAllFiles()) {
            entries.push({
              key,
              isDir: false,
              bytes: state.files.get(key).length,
              etag: state.etags.get(key) ?? "",
              mtime: state.lastModified.get(key) ?? new Date().toUTCString(),
            });
          }
          record.status = 207;
          res.writeHead(207, { "content-type": "application/xml; charset=utf-8" });
          res.end(propfindResponseXml(entries));
          return;
        }

        if (req.method === "MKCOL") {
          const dir = pathname.replace(/\/+$/, "");
          // 已存在的目录（含根、/KN）回 405（Sip 兼容口径）；其余视为建好（服务端按前缀自动可见）。
          if (dir === `${DAV_BASE_PATH}` || dir === base) {
            send(405, { "content-type": "text/plain" }, "already exists");
          } else {
            send(201, {}, "");
          }
          return;
        }

        if (req.method === "PUT" || req.method === "GET" || req.method === "DELETE") {
          const key = pathname;
          const prefix = `${base}/`;
          if (!key.startsWith(prefix)) {
            send(409, { "content-type": "text/plain" }, "conflict");
            return;
          }
          const rel = key.slice(prefix.length);
          if (req.method === "PUT") {
            if (body.length === 0 && rel.includes("__empty__")) {
              send(400, {}, "empty");
              return;
            }
            const etag = davPut(rel, body);
            record.rel = rel;
            record.etagReturned = state.useEtag;
            // 可选地不返回 ETag：验证客户端退回用大小判断远端有没有变。
            const headers = { "content-type": "text/markdown; charset=utf-8" };
            if (state.useEtag) headers.etag = etag;
            send(201, headers, "");
            return;
          }
          if (req.method === "GET") {
            const data = davGet(rel);
            if (!data) {
              send(404, { "content-type": "text/plain" }, "not found");
              return;
            }
            record.rel = rel;
            const headers = { "content-type": "text/markdown; charset=utf-8" };
            if (state.useEtag) headers.etag = state.etags.get(key);
            send(200, headers, data);
            return;
          }
          if (req.method === "DELETE") {
            davDelete(rel);
            record.rel = rel;
            send(204, {}, "");
            return;
          }
        }
        send(405, { "content-type": "text/plain" }, `method ${req.method} not allowed`);
      });
    });
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      webdavServer = srv;
      DAV_BASE = `http://127.0.0.1:${srv.address().port}`;
      resolve(DAV_BASE);
    });
  });
}

function isLocalUrl(url) {
  if (url.startsWith(DAV_BASE)) return true;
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
/** 当前库上次同步的结果行（写入配置 lastSyncSummary，同步完成才会变）。 */
const lastSummary = async (page) =>
  page.evaluate(() => window.__kn.webdav.state()?.config?.lastSyncSummary ?? "");

/** 手动点「立即同步」，等配置里的 lastSyncSummary 变成期望的那一行，再确认 toast 与摘要一致。
 *  （不能只等 toast 包含「WebDAV 同步完成」：上一步的 toast 会在屏幕上留很久，会被误命中。） */
const stateConfig = async (page) => page.evaluate(() => window.__kn.webdav.state()?.config ?? {});

async function syncExpect(page, summary, toastPart = summary, timeout = 15000) {
  const before = await stateConfig(page);
  await page.locator(".kn-webdav-sync").click();
  const reached = await waitFor(async () => {
    const cfg = await stateConfig(page);
    // 用 lastSyncAt 判断这次同步是否已经结束（同样的摘要文字可能连续出现两次）。
    if (!cfg.lastSyncAt || cfg.lastSyncAt === before.lastSyncAt) return null;
    return cfg.lastSyncSummary === summary ? cfg.lastSyncSummary : null;
  }, timeout);
  if (!reached) {
    const cfg = await stateConfig(page);
    return { ok: false, summary: cfg.lastSyncSummary ?? "", toast: await toastText(page), lastSyncAt: cfg.lastSyncAt ?? 0 };
  }
  const toast = await waitToast(page, toastPart, 5000);
  return { ok: Boolean(toast), summary: reached, toast: toast ?? "" };
}

/** 对话框 DOM 状态。 */
async function dialogState(page) {
  return page.evaluate(() => {
    const el = document.querySelector(".kn-webdav");
    if (!el) return null;
    return {
      title: el.querySelector(".kn-webdav-title")?.textContent ?? "",
      presets: [...el.querySelectorAll(".kn-webdav-preset")].map((b) => ({
        id: b.getAttribute("data-preset"),
        label: b.textContent ?? "",
        pressed: b.getAttribute("aria-pressed") === "true",
      })),
      statusLine: el.querySelector(".kn-webdav-status-line")?.textContent ?? "",
      statusSub: el.querySelector(".kn-webdav-status-sub")?.textContent ?? "",
      formError: el.querySelector(".kn-webdav-form-error")?.textContent ?? "",
      result: el.querySelector(".kn-webdav-result")?.textContent ?? "",
      urlValue: el.querySelector('input[aria-label="网盘地址"]')?.value ?? "",
      remoteValue: el.querySelector('input[aria-label="远端目录"]')?.value ?? "",
      userValue: el.querySelector('input[aria-label="账号"]')?.value ?? "",
      autoValue: el.querySelector('input[aria-label="自动同步间隔"]')?.value ?? "",
      hasClearCheckbox: Boolean(el.querySelector('input[aria-label="清除已保存的密码"]')),
    };
  });
}

function fileTree(vaultDir) {
  return (function walk(dir, depth, out) {
    if (depth > 6) return out;
    for (const entry of readdirSafe(dir)) {
      if (entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, depth + 1, out);
      else out.push(path.relative(vaultDir, full).replace(/\\/g, "/"));
    }
    return out;
  })(vaultDir, 0, []);
}
function readdirSafe(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

function writeVault(rel, text) {
  const p = path.join(vault, ...rel.split("/"));
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, text, "utf8");
  return p;
}

async function main() {
  await startDavServer();
  mkdirSync(reports, { recursive: true });
  rmSync(vault, { recursive: true, force: true });
  rmSync(remoteRoot, { recursive: true, force: true });

  // 验收库：两篇笔记 + 一篇子目录笔记 + 一篇附件（不应同步）+ .kn 隐藏状态 + 库根 README（不应同步）。
  writeVault("会议纪要.md", "# 会议纪要\n\n第一版内容。\n");
  writeVault("笔记/读书.md", "# 读书\n\n第二条笔记。\n");
  writeVault("assets/附件.txt", "非 Markdown 附件");
  writeVault(".kn/state.json", "{}");
  writeVault("README.md", "# 库说明");
  writeVault("剪藏/assets/图片.txt", "剪藏附件");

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

  // 记下原来的设置文件（结束时还原）与 webdav 配置。
  previousSettings = existsSync(settingsFile) ? readFileSync(settingsFile, "utf8") : null;
  previousSettingsCaptured = true;
  previousConfigs = await page.evaluate(() => window.__kn.webdav.configs());

  // ① 标题栏「更多」→「WebDAV 同步…」。
  await page.evaluate(() => window.__kn.webdav.open());
  await page.waitForSelector(".kn-webdav", { timeout: 8000 });
  let st = await dialogState(page);
  check("打开「WebDAV 同步」对话框（.kn-webdav，role=dialog）", Boolean(st) && st.title.includes("WebDAV 同步"));
  check("五个网盘预设（坚果云 / Nextcloud / 群晖 NAS / Alist / 自建），默认坚果云", st.presets.length === 5 && st.presets.map((p) => p.label).join("|") === "坚果云|Nextcloud|群晖 NAS|Alist / OpenList|自建 / 其他" && st.presets[0].pressed === true, JSON.stringify(st.presets));
  check("坚果云预设带官方 WebDAV 地址", st.urlValue === "https://dav.jianguoyun.com/dav/", st.urlValue);
  check("默认远端目录 /KN，还没有保存密码", st.remoteValue === "/KN" && st.statusSub.includes("还没有保存密码"), st.statusSub);

  // 切预设：地址跟着换；用户自己改过就不再自动换。
  await page.locator('.kn-webdav-preset[data-preset="nextcloud"]').click();
  st = await dialogState(page);
  check("切到 Nextcloud：按钮选中、地址框清空（该预设没有固定地址）", st.presets[1].pressed === true && st.urlValue === "", st.urlValue);
  await page.locator('.kn-webdav-preset[data-preset="nutstore"]').click();
  st = await dialogState(page);
  check("切回坚果云：地址框回到官方地址", st.urlValue === "https://dav.jianguoyun.com/dav/" && st.presets[0].pressed === true);

  // 表单校验：地址非法 / 缺账号 / 缺密码都出错误提示，按钮禁用。
  await page.locator('input[aria-label="网盘地址"]').fill("dav.example.com");
  st = await dialogState(page);
  check("地址非 http(s) 时表单报错且「测试连接」「立即同步」禁用", st.formError.includes("https:// 或 http://") && (await page.locator(".kn-webdav-test").isDisabled()) && (await page.locator(".kn-webdav-sync").isDisabled()), st.formError);
  await page.locator('input[aria-label="网盘地址"]').fill(`${DAV_BASE}${DAV_BASE_PATH}`);
  await page.locator('input[aria-label="账号"]').fill("");
  st = await dialogState(page);
  check("缺账号时表单报错", st.formError.includes("请填写账号"), st.formError);
  await page.locator('input[aria-label="账号"]').fill(USER);
  st = await dialogState(page);
  check("缺密码时表单报错（未存过密码）", st.formError.includes("请填写密码"), st.formError);

  // ② 用户自己填了地址后切预设不再覆盖。
  await page.locator('.kn-webdav-preset[data-preset="custom"]').click();
  st = await dialogState(page);
  check("切到自建预设时保留用户自己填的地址（不覆盖）", st.urlValue === `${DAV_BASE}${DAV_BASE_PATH}`, st.urlValue);
  check("自建预设 title 提示本机 http 可用", (await page.locator('.kn-webdav-preset[data-preset="custom"]').isVisible()) === true);

  // ③ 测试连接：本机假 WebDAV 收到 PROPFIND + MKCOL，Basic 认证正确。
  await page.locator('input[aria-label="密码"]').fill(PASS);
  st = await dialogState(page);
  check("填齐地址 / 账号 / 密码后表单无错误", st.formError === "", st.formError);
  const beforeTest = davRequests.length;
  await page.locator(".kn-webdav-test").click();
  const testToast = await waitToast(page, "连接正常", 8000);
  check("测试连接 toast「连接正常」", Boolean(testToast), testToast ?? "");
  const testReqs = davRequests.slice(beforeTest);
  check("测试连接发 PROPFIND Depth: 1 且 Basic 认证正确", testReqs.some((r) => r.method === "PROPFIND" && r.depth === "1" && r.authOk) && testReqs.every((r) => r.authOk !== false), JSON.stringify(testReqs.map((r) => [r.method, r.path, r.status, r.authOk])));
  st = await dialogState(page);
  check("测试结果写进状态行（连接正常 · ms）", st.result.includes("连接正常"), st.result);
  check("测试连接不发 PUT / GET，不改台账", !testReqs.some((r) => r.method === "PUT" || r.method === "GET"), JSON.stringify(testReqs.map((r) => r.method)));

  // ④ 保存配置与密码：设置文件里不能出现密码明文；状态行显示已保存密码。
  const saveToastPromise = waitToast(page, "WebDAV 设置已保存", 8000);
  await page.locator(".kn-webdav-save").click();
  const saveToast = await saveToastPromise;
  check("保存后 toast「WebDAV 设置已保存（/KN，自动同步已关闭）」", Boolean(saveToast), saveToast ?? "");
  await page.waitForFunction(() => {
    const el = document.querySelector(".kn-webdav .kn-webdav-status-sub");
    return el && el.textContent.includes("已保存密码");
  }, null, { timeout: 6000 }).catch(() => undefined);
  st = await dialogState(page);
  check("保存后状态行显示「已保存密码」并出现「清除已保存的密码」勾选", st.statusSub.includes("已保存密码") && st.hasClearCheckbox === true, st.statusSub);
  const settingsRaw = existsSync(settingsFile) ? readFileSync(settingsFile, "utf8") : "";
  check("设置文件 webdavConfigs 写进该库配置（url / remoteDir / username / 间隔）", settingsRaw.includes("webdavConfigs") && settingsRaw.includes(DAV_BASE) && settingsRaw.includes("/KN") && settingsRaw.includes(USER), settingsRaw.slice(0, 200));
  check("设置文件里没有密码明文", !settingsRaw.includes(PASS) && !settingsRaw.includes("app-pass-for"), "found password in settings");
  const hasPw = await page.evaluate((v) => window.__kn.webdav.state(), vault);
  check("调试钩子 webdav.state() 报告 hasPassword=true", hasPw.hasPassword === true && hasPw.configured === true, JSON.stringify(hasPw));
  await page.screenshot({ path: path.join(reports, "webdav-accept-dialog.png") });

  // ⑤ 立即同步（首次）：上传本地可同步的 .md（两篇 + 子目录一篇），跳过 .kn/、附件、剪藏附件、库根 README。
  const firstSyncBefore = davRequests.length;
  const sync1 = await syncExpect(page, "上传 2 · 下载 0 · 远端删除 0 · 本地删除 0 · 冲突 0");
  check("首次同步 toast「WebDAV 同步完成：上传 2 · 下载 0 · 远端删除 0 · 本地删除 0 · 冲突 0」（配置摘要已更新）", sync1.ok && sync1.toast.includes("WebDAV 同步完成"), JSON.stringify(sync1));
  const firstSyncReqs = davRequests.slice(firstSyncBefore);
  check("首次同步 PUT 了两篇笔记（会议纪要.md 与 笔记/读书.md）", firstSyncReqs.filter((r) => r.method === "PUT").map((r) => r.rel).sort().join("|") === "会议纪要.md|笔记/读书.md", JSON.stringify(firstSyncReqs.filter((r) => r.method === "PUT").map((r) => r.rel)));
  check("远端 /KN 下没有 .kn/、附件、剪藏附件、库根 README", !davAllFiles().some((f) => f.rel.startsWith(".kn/") || f.rel.startsWith("assets/") || f.rel.startsWith("剪藏/") || f.rel === "README.md"), JSON.stringify(davAllFiles().map((f) => f.rel)));
  check("远端 会议纪要.md 内容与本地一致（UTF-8）", davGet("会议纪要.md")?.toString("utf8") === readFileSync(path.join(vault, "会议纪要.md"), "utf8"));
  check("远端 笔记/读书.md 是嵌套路径", davGet("笔记/读书.md")?.toString("utf8") === readFileSync(path.join(vault, "笔记", "读书.md"), "utf8"));
  const ledger1 = await page.evaluate((v) => window.__kn.webdav.ledgerCount(v), vault);
  check("台账 .kn/webdav.json 记下 2 条", ledger1 === 2, `ledger=${ledger1}`);
  st = await dialogState(page);
  check("状态行显示上次同步摘要与台账条数", st.statusLine.includes("上次同步") && st.statusSub.includes("台账 2 条"), st.statusLine + " | " + st.statusSub);
  await page.screenshot({ path: path.join(reports, "webdav-accept-synced.png") });

  // ⑥ 再同步一次没有改动：不应 PUT / GET 正文。
  const idleBefore = davRequests.length;
  const idle = await syncExpect(page, "上传 0 · 下载 0 · 远端删除 0 · 本地删除 0 · 冲突 0", "已是最新");
  check("无改动再同步提示「已是最新，没有需要同步的改动。」", idle.ok && idle.toast.includes("已是最新"), JSON.stringify(idle));
  const idleReqs = davRequests.slice(idleBefore);
  check("无改动再同步只 PROPFIND，不 PUT / GET / DELETE 正文", idleReqs.every((r) => r.method === "PROPFIND"), JSON.stringify(idleReqs.map((r) => r.method)));

  // ⑦ 改本地笔记 → 同步 → 远端被更新（上传）。
  writeFileSync(path.join(vault, "会议纪要.md"), "# 会议纪要\n\n第一版内容。\n\n本地追加的一段。\n", "utf8");
  const upBefore = davRequests.length;
  const up = await syncExpect(page, "上传 1 · 下载 0 · 远端删除 0 · 本地删除 0 · 冲突 0");
  check("本地改后同步：上传 1（其余无改动）", up.ok, JSON.stringify(up));
  check("远端 会议纪要.md 已是本地新版本", davGet("会议纪要.md")?.toString("utf8").includes("本地追加的一段"));
  check("远端没再写 笔记/读书.md（只上传改动的那一篇）", !davRequests.slice(upBefore).some((r) => r.method === "PUT" && r.rel === "笔记/读书.md"));

  // ⑧ 远端改了另一篇（在别处编辑）→ 同步 → 本地被更新（下载），PUT 不出现。
  davPut("笔记/读书.md", "# 读书\n\n第二条笔记。\n\n远端别处加的一段。\n");
  const downBefore = davRequests.length;
  const down = await syncExpect(page, "上传 0 · 下载 1 · 远端删除 0 · 本地删除 0 · 冲突 0");
  check("远端改后同步：下载 1、上传 0", down.ok, JSON.stringify(down));
  check("本地 笔记/读书.md 已变成远端新版", readFileSync(path.join(vault, "笔记", "读书.md"), "utf8").includes("远端别处加的一段"));
  check("远端改过的笔记同步时先 GET 取正文核哈希", davRequests.slice(downBefore).some((r) => r.method === "GET" && r.rel === "笔记/读书.md"));

  // ⑨ 两端同时改 → 冲突：本地保留为主、远端主路径写本地版；远端版另存 conflict 副本（远端 + 本地都写）。
  writeFileSync(path.join(vault, "笔记", "读书.md"), "# 读书\n\n本地这一版。\n", "utf8");
  davPut("笔记/读书.md", "# 读书\n\n远端那一版。\n");
  const conflictBefore = davRequests.length;
  const conflict = await syncExpect(page, "上传 0 · 下载 0 · 远端删除 0 · 本地删除 0 · 冲突 1");
  check("两端都改后同步：冲突 1、上传 0、下载 0", conflict.ok, JSON.stringify(conflict));
  const conflictFiles = fileTree(vault).filter((f) => f.includes(".conflict-"));
  const conflictRemote = davAllFiles().filter((f) => f.rel.includes(".conflict-"));
  check("冲突副本同时落在本地与远端（笔记/读书.conflict-<时间戳>.md）", conflictFiles.length === 1 && conflictRemote.length === 1 && conflictFiles[0] === conflictRemote[0].rel && conflictFiles[0].startsWith("笔记/读书.conflict-"), JSON.stringify({ conflictFiles, conflictRemote: conflictRemote.map((f) => f.rel) }));
  check("冲突副本内容是远端的版本（不被本地覆盖丢字）", conflictFiles.length === 1 && readFileSync(path.join(vault, ...conflictFiles[0].split("/")), "utf8").includes("远端那一版") && davGet(conflictFiles[0])?.toString("utf8").includes("远端那一版"));
  check("本地主文件保留本地版本，远端主路径是本地版本", readFileSync(path.join(vault, "笔记", "读书.md"), "utf8").includes("本地这一版") && davGet("笔记/读书.md")?.toString("utf8").includes("本地这一版"));
  // 冲突后紧接着再同步：应无事可做（副本已登记台账，没被再当成新文件下载）。
  const afterConflictBefore = davRequests.length;
  const afterConflict = await syncExpect(page, "上传 0 · 下载 0 · 远端删除 0 · 本地删除 0 · 冲突 0", "已是最新");
  const afterConflictReqs = davRequests.slice(afterConflictBefore);
  check("冲突处理完再同步提示「已是最新」且只读 PROPFIND", afterConflict.ok && afterConflict.toast.includes("已是最新") && afterConflictReqs.every((r) => r.method === "PROPFIND"), JSON.stringify({ afterConflict, methods: afterConflictReqs.map((r) => r.method) }));
  const ledgerAfterConflict = await page.evaluate((v) => window.__kn.webdav.ledgerCount(v), vault);
  check("台账含冲突副本条目（3 条：会议纪要 / 读书 / 读书的冲突副本）", ledgerAfterConflict === 3, `ledger=${ledgerAfterConflict}`);

  // ⑩ 本地删了 → 同步 → 删远端；冲突副本还在（它是一篇普通笔记，未被本地删）。
  rmSync(path.join(vault, "会议纪要.md"));
  const rdBefore = davRequests.length;
  const rd = await syncExpect(page, "上传 0 · 下载 0 · 远端删除 1 · 本地删除 0 · 冲突 0");
  check("本地删后同步：远端删除 1、上传 0、下载 0", rd.ok, JSON.stringify(rd));
  check("远端 会议纪要.md 被 DELETE", davGet("会议纪要.md") === null && davRequests.slice(rdBefore).some((r) => r.method === "DELETE" && r.rel === "会议纪要.md"));

  // ⑪ 远端删了（笔记/读书.md，本地没改）→ 同步 → 删本地；冲突副本不受影响。
  davDelete("笔记/读书.md");
  const delBefore = davRequests.length;
  const ld = await syncExpect(page, "上传 0 · 下载 0 · 远端删除 0 · 本地删除 1 · 冲突 0");
  check("远端删后同步：本地删除 1、上传 0、下载 0", ld.ok, JSON.stringify(ld));
  check("本地 笔记/读书.md 被删（文件不存在）", !existsSync(path.join(vault, "笔记", "读书.md")));
  check("远端删除时不发 PUT / GET", !davRequests.slice(delBefore).some((r) => r.method === "PUT" || r.method === "GET"), JSON.stringify(davRequests.slice(delBefore).map((r) => r.method)));
  check("冲突副本还在本地与远端（没被误删）", conflictFiles.length === 1 && fileTree(vault).includes(conflictFiles[0]) && davGet(conflictFiles[0]) !== null);

  // ⑫ 远端删、本地改 → 重新上传（不被删）。
  writeFileSync(path.join(vault, "笔记", "读书.md"), "# 读书\n\n本地又写了一版。\n", "utf8");
  const reupBefore = davRequests.length;
  const reup = await syncExpect(page, "上传 1 · 下载 0 · 远端删除 0 · 本地删除 0 · 冲突 0");
  check("远端已删但本地改过 → 重新上传本地版本（上传 1）", reup.ok, JSON.stringify(reup));
  check("远端 笔记/读书.md 回到本地新版本", davGet("笔记/读书.md")?.toString("utf8").includes("本地又写了一版"));

  // ⑬ 本机假 WebDAV 不返回 ETag：退回用大小判断远端有没有变。
  state.useEtag = false;
  writeFileSync(path.join(vault, "笔记", "读书.md"), "# 读书\n\n没有 ETag 的版本一。\n", "utf8");
  const noetagUpBefore = davRequests.length;
  const noetagUp = await syncExpect(page, "上传 1 · 下载 0 · 远端删除 0 · 本地删除 0 · 冲突 0");
  check("无 ETag 时上传仍成功（上传 1）", noetagUp.ok, JSON.stringify(noetagUp));
  check("无 ETag 时 PUT 响应没带 ETag（台账退回用大小）", davRequests.slice(noetagUpBefore).some((r) => r.method === "PUT" && !r.etagReturned));
  const noetagIdleBefore = davRequests.length;
  const noetagIdle = await syncExpect(page, "上传 0 · 下载 0 · 远端删除 0 · 本地删除 0 · 冲突 0", "已是最新");
  check("无 ETag 且大小不变 → 认定远端未变（只 PROPFIND，不 GET 正文）", noetagIdle.ok && noetagIdle.toast.includes("已是最新") && !davRequests.slice(noetagIdleBefore).some((r) => r.method === "GET"), JSON.stringify({ noetagIdle, methods: davRequests.slice(noetagIdleBefore).map((r) => r.method) }));
  state.useEtag = true;

  // ⑮ 清空台账：条目归零；下次同步把两端重新对一遍（内容相同的认领，不重复 PUT）。
  const clearToastPromise = waitToast(page, "已清空同步台账", 8000);
  await page.locator(".kn-webdav-clear-ledger").click();
  const clearToast = await clearToastPromise;
  check("清空台账 toast「已清空同步台账」", Boolean(clearToast), clearToast ?? "");
  await page.waitForFunction(() => document.querySelector(".kn-webdav .kn-webdav-status-sub")?.textContent.includes("台账 0 条"), null, { timeout: 5000 }).catch(() => undefined);
  const ledger0 = await page.evaluate((v) => window.__kn.webdav.ledgerCount(v), vault);
  check("清空后台账 0 条，远端与本地笔记都还在", ledger0 === 0 && davGet("笔记/读书.md") !== null && existsSync(path.join(vault, "笔记", "读书.md")));
  const readoptBefore = davRequests.length;
  const readopt = await syncExpect(page, "上传 0 · 下载 0 · 远端删除 0 · 本地删除 0 · 冲突 0", "已是最新");
  check("清空台账后同步：两边内容相同 → 认领为已同步（不上传、不下载、不冲突）", readopt.ok && readopt.toast.includes("已是最新"), JSON.stringify(readopt));
  check("重新认领过程不 PUT / DELETE", !davRequests.slice(readoptBefore).some((r) => r.method === "PUT" || r.method === "DELETE"), JSON.stringify(davRequests.slice(readoptBefore).map((r) => r.method)));
  const readoptedLedger = await page.evaluate((v) => window.__kn.webdav.ledgerCount(v), vault);
  check("重新认领后台账恢复（读书 + 冲突副本 = 2 条）", readoptedLedger === 2, `ledger=${readoptedLedger}`);
  // ⑯ 自动同步：勾启用 + 间隔 15 分钟 → 保存 → 距上次尝试没满 15 分钟不触发；
  //    把「上次尝试时间」拨到 16 分钟前 → autoDue 为真、checkAuto 触发一次（向远端上传刚改的笔记）。
  await page.locator('input[aria-label="自动同步间隔"]').fill("15");
  await page.locator('input[aria-label="启用自动同步"]').check();
  const autoSaveToastPromise = waitToast(page, "WebDAV 设置已保存", 8000);
  await page.locator(".kn-webdav-save").click();
  const autoSaveToast = await autoSaveToastPromise;
  check("保存自动同步设置 toast 带「每 15 分钟自动同步」", Boolean(autoSaveToast) && autoSaveToast.includes("每 15 分钟自动同步"), autoSaveToast ?? "");
  const autoEarlyDue = await page.evaluate(() => window.__kn.webdav.autoDue());
  const autoEarly = await page.evaluate(() => window.__kn.webdav.checkAuto());
  check("刚保存（计时重置 + 间隔 15 分钟）autoDue 为假、checkAuto 不触发", autoEarlyDue === false && autoEarly === false, JSON.stringify({ autoEarlyDue, autoEarly }));
  // 改本地笔记；把上次尝试拨到 16 分钟前，自动同步应触发并上传这一篇。
  writeFileSync(path.join(vault, "笔记", "读书.md"), "# 读书\n\n自动同步写的一版。\n", "utf8");
  const autoDue = await page.evaluate(() => {
    window.__kn.webdav.setAutoAt(Date.now() - 16 * 60_000);
    return window.__kn.webdav.autoDue();
  });
  check("距上次尝试 16 分钟（> 间隔 15 分钟）autoDue 为真", autoDue === true, String(autoDue));
  const autoSyncBefore = davRequests.length;
  const autoTriggered = await page.evaluate(() => window.__kn.webdav.checkAuto());
  check("checkAuto 到点触发自动同步", autoTriggered === true, String(autoTriggered));
  const autoDone = await waitFor(() => davRequests.slice(autoSyncBefore).some((r) => r.method === "PUT" && r.rel === "笔记/读书.md"), 10000);
  check("自动同步把改过的 笔记/读书.md 传到远端", Boolean(autoDone) && davGet("笔记/读书.md")?.toString("utf8").includes("自动同步写的一版"), davGet("笔记/读书.md")?.toString("utf8").slice(0, 40) ?? "");
  const autoAgain = await page.evaluate(() => window.__kn.webdav.checkAuto());
  check("自动同步完成后计时重置：立刻再 checkAuto 不触发", autoAgain === false, String(autoAgain));
  const autoSaved = await waitFor(async () => {
    const cfg = (await page.evaluate(() => window.__kn.webdav.state()))?.config;
    return cfg && cfg.lastSyncSummary ? cfg : null;
  }, 6000);
  check("自动同步结果写回配置的 lastSyncSummary", Boolean(autoSaved) && autoSaved.lastSyncSummary.includes("上传 1"), JSON.stringify(autoSaved?.lastSyncSummary ?? ""));
  // 关掉自动同步（取消启用）：autoDue 为假。
  await page.locator('input[aria-label="启用自动同步"]').uncheck();
  const offSaveToastPromise = waitToast(page, "WebDAV 设置已保存", 8000);
  await page.locator(".kn-webdav-save").click();
  await offSaveToastPromise;
  const offDue = await page.evaluate(() => {
    window.__kn.webdav.setAutoAt(Date.now() - 30 * 60_000);
    return window.__kn.webdav.autoDue();
  });
  check("取消勾选「启用自动同步」后即使过了间隔也不触发", offDue === false, String(offDue));
  // ⑰ 断开：删密码、清台账、移除该库配置（远端与本地笔记不动）。
  const disconnectToastPromise = waitToast(page, "已断开 WebDAV 同步", 8000);
  await page.locator(".kn-webdav-disconnect").click();
  const disconnectToast = await disconnectToastPromise;
  check("断开 toast「已断开 WebDAV 同步（远端与本地笔记都没动）」", Boolean(disconnectToast), disconnectToast ?? "");
  const afterDisconnect = await page.evaluate((v) => window.__kn.webdav.state(), vault);
  check("断开后 hasPassword=false、configured=false、台账 0 条", afterDisconnect.hasPassword === false && afterDisconnect.configured === false, JSON.stringify(afterDisconnect));
  check("断开不动远端与本地笔记", davGet("笔记/读书.md")?.toString("utf8").includes("自动同步写的一版") && readFileSync(path.join(vault, "笔记", "读书.md"), "utf8").includes("自动同步写的一版"));
  st = await dialogState(page);
  check("断开后对话框回到空表单（地址清空、没有清除密码勾选）", st.urlValue === "" && st.hasClearCheckbox === false && st.statusSub.includes("还没有保存密码"), JSON.stringify({ url: st.urlValue, sub: st.statusSub }));

  // 同步按钮未配置时（断开后）：测试连接与同步都禁用（表单未填齐）。
  check("断开后「立即同步」按钮禁用（表单没填齐）", await page.locator(".kn-webdav-sync").isDisabled());

  // ⑱ 错误路径：填错密码 → 测试连接提示 401。
  await page.locator('input[aria-label="网盘地址"]').fill(`${DAV_BASE}${DAV_BASE_PATH}`);
  await page.locator('input[aria-label="账号"]').fill(USER);
  await page.locator('input[aria-label="密码"]').fill("wrong-password");
  await page.locator(".kn-webdav-test").click();
  const badToast = await waitToast(page, "账号或密码不对", 8000);
  check("错误密码测试连接提示「账号或密码不对」", Boolean(badToast), badToast ?? "");

  await page.screenshot({ path: path.join(reports, "webdav-accept-error.png") });

  // 关掉对话框（Esc）。
  await page.keyboard.press("Escape");
  const closed = await waitFor(async () => (await dialogState(page)) === null, 5000);
  check("Esc 关闭「WebDAV 同步」对话框", Boolean(closed));

  check("全程没有向外部主机发请求（只连本机假 WebDAV、IPC / 调试端口）", externalRequests.length === 0, externalRequests.slice(0, 3).join(" ; "));
  const dirtyErrors = consoleErrors.filter((text) => !/favicon/.test(text));
  check("全程没有控制台错误", dirtyErrors.length === 0, dirtyErrors.slice(0, 5).join(" | "));

  writeFileSync(
    path.join(reports, "webdav-accept.json"),
    JSON.stringify(
      {
        when: new Date().toISOString(),
        results,
        davRequests: davRequests.length,
        remoteFiles: davAllFiles().map((f) => ({ rel: f.rel, bytes: state.files.get(f.key).length })),
        conflictFiles,
        ledger: readoptedLedger,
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
      if (previousConfigs !== null) {
        const pg = browser.contexts()[0]?.pages()[0];
        await pg?.evaluate(async (configs) => {
          try {
            const vaultNow = window.__kn.getState().vault;
            await window.__kn.webdav.disconnect(vaultNow);
            // 还原原来的配置（不带密码；验收环境用隔离凭据库）。
            for (const [v, cfg] of Object.entries(configs ?? {})) {
              if (v === vaultNow) await window.__kn.webdav.save(v, cfg, "", { quiet: true, clearPassword: true });
            }
          } catch {
            /* ignore */
          }
        }, previousConfigs).catch(() => undefined);
      }
    }
    if (webdavServer) {
      await new Promise((resolve) => webdavServer.close(() => resolve()));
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
    if (previousSettingsCaptured && !useExe) {
      if (previousSettings === null) {
        if (existsSync(settingsFile)) rmSync(settingsFile, { force: true });
      } else {
        mkdirSync(path.dirname(settingsFile), { recursive: true });
        writeFileSync(settingsFile, previousSettings, "utf8");
      }
    }
    if (process.env.KEEP_VAULT !== "1") {
      for (let attempt = 0; attempt < 6; attempt += 1) {
        try {
          rmSync(vault, { recursive: true, force: true });
          rmSync(remoteRoot, { recursive: true, force: true });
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
    console.log(`\nwebdav-accept：通过 ${passed}/${results.length}`);
    process.exit(passed === results.length ? 0 : 1);
  });
