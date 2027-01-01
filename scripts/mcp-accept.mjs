// 内嵌本机 MCP Server（PLAN §147）真窗口验收：
// 应用启动即在本机 127.0.0.1 起 MCP 服务 → 打开验收库 → 标题栏「更多」→「MCP Server…」对话框 →
// 状态行「运行中」、两条令牌、8 个工具（5 读 + 3 写）→ 从 Node 直接对本机端口发 HTTP：
// /health、无令牌 401、错令牌 401、只读令牌 initialize / tools/list（5 个，无写工具）/ 搜笔记 / 读笔记 /
// 标签统计 / 写工具被拒 / 资源与提示词 / 未知方法 / notifications 202 → 读写令牌 tools/list（8 个）/
// 新建 / 追加 / 覆盖笔记 / 路径穿越被拒 / 文件夹过滤 → Origin 白名单 403 与 CORS、GET /mcp 405、
// OPTIONS 204、?token= 查询参数 → 对话框「自检」toast 与结果行 → 复制读写 / 只读配置与 Claude Code 命令 →
// 停止（端口关闭、发现文件删除、状态行「未启动」）→ 再启动（端口恢复、发现文件回来）→ Esc 关闭 →
// 0 外部请求、0 控制台错误。
//
// 全程只连本机：127.0.0.1 的 MCP 端口、Tauri IPC 与 CDP 调试端口。
//
// 用法（前端改动不需要重编译 Rust，调试版内嵌 dist）：
//   node scripts/mcp-accept.mjs
//   KN_EXE=1 KN_CDP_PORT=9249 node scripts/mcp-accept.mjs   # 连已经启动的调试版
//
// 报告写到 samples/reports/mcp-accept.json，截图 samples/reports/mcp-accept-*.png。
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXE = path.join(root, "src-tauri", "target", "debug", "kn.exe");
const reports = path.join(root, "samples", "reports");
const PORT = Number(process.env.KN_CDP_PORT ?? 9249);
const useExe = process.env.KN_EXE === "1";
const configDir = process.env.KN_CONFIG_DIR ?? path.join(os.tmpdir(), "kn-accept", "mcp");
const webviewDir = path.join(os.tmpdir(), "kn-accept", "mcp-webview");
const vault = path.join(os.tmpdir(), `kn-mcp-vault-${process.pid}`);
const discoveryFile = path.join(configDir, "mcp-server.json");

let launched = null;
let browser = null;
let previousRunning = null;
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

function isLocalUrl(url) {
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
const toastText = async (page) => (await appState(page)).toast ?? "";
const waitToast = (page, part, timeout = 12000) =>
  waitFor(async () => {
    const text = await toastText(page);
    return text.includes(part) ? text : null;
  }, timeout);

/** 对话框 DOM 状态。 */
async function dialogState(page) {
  return page.evaluate(() => {
    const el = document.querySelector(".kn-mcp");
    if (!el) return null;
    return {
      title: el.querySelector(".kn-mcp-title")?.textContent ?? "",
      statusLine: el.querySelector(".kn-mcp-status-line")?.textContent ?? "",
      statusSub: el.querySelector(".kn-mcp-status-sub")?.textContent ?? "",
      result: el.querySelector(".kn-mcp-result")?.textContent ?? "",
      readToken: el.querySelector(".kn-mcp-token-readonly")?.textContent ?? "",
      writeToken: el.querySelector(".kn-mcp-token-write")?.textContent ?? "",
      tools: [...el.querySelectorAll(".kn-mcp-tool")].map((li) => ({
        name: li.getAttribute("data-tool"),
        write: li.getAttribute("data-write") === "true",
        label: li.querySelector(".kn-mcp-tool-label")?.textContent ?? "",
      })),
      startDisabled: el.querySelector(".kn-mcp-start")?.disabled ?? null,
      stopDisabled: el.querySelector(".kn-mcp-stop")?.disabled ?? null,
      selfTestDisabled: el.querySelector(".kn-mcp-selftest")?.disabled ?? null,
    };
  });
}

/** 发一条 JSON-RPC 到本机 MCP 端口。 */
async function rpc(endpoint, token, payload, extraHeaders = {}) {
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
  httpLog.push({ method: "POST", url: endpoint, status: res.status, method_rpc: payload?.method ?? "" });
  return { status: res.status, headers: res.headers, json, text };
}

function writeVault(rel, text) {
  const p = path.join(vault, ...rel.split("/"));
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, text, "utf8");
  return p;
}

async function main() {
  mkdirSync(reports, { recursive: true });
  rmSync(vault, { recursive: true, force: true });
  writeVault("会议纪要.md", "# 会议纪要\n\n第一段：离线索引每五分钟刷新一次。\n\n第二段：增量同步只发送变更过的文件。\n");
  writeVault("笔记/读书.md", "---\ntags: [读书, 方法]\n---\n\n# 读书\n\n深度工作的四步法 #专注 #方法\n");
  writeVault("assets/附件.txt", "非 Markdown 附件");
  writeVault(".kn/state.json", "{}");
  writeVault("README.md", "# 库说明");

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

  // 等 MCP 自动启动完成（启动时 vault 为 null，openVault 后 mcpSetVault 指向验收库）。
  let status = await waitFor(async () => {
    const s = await page.evaluate(() => window.__kn.mcp.refresh());
    return s && s.running && s.vault && String(s.vault).replace(/\\/g, "/").toLowerCase() === vault.replace(/\\/g, "/").toLowerCase() ? s : null;
  }, 10000);
  if (!status) {
    await page.evaluate((dir) => window.__kn.mcp.start(dir), vault);
    status = await page.evaluate(() => window.__kn.mcp.refresh());
  }
  previousRunning = Boolean(status?.running);
  check("应用启动后本机 MCP 服务已在运行（127.0.0.1 回环端口）", Boolean(status?.running) && /^http:\/\/127\.0\.0\.1:\d+\/mcp$/.test(status?.endpointUrl ?? ""), JSON.stringify({ running: status?.running, url: status?.endpointUrl }));
  check("状态带读写 / 只读两条令牌（kn_rw_ / kn_ro_ 前缀）", (status?.token ?? "").startsWith("kn_rw_") && (status?.readOnlyToken ?? "").startsWith("kn_ro_") && status.token !== status.readOnlyToken);
  check("状态带 8 个工具（5 读 + 3 写）与协议版本 2025-03-26", status?.toolsCount === 8 && status?.protocolVersion === "2025-03-26" && status?.tools?.filter((t) => ["kn_write_note", "kn_create_note", "kn_append_note"].includes(t.name)).length === 3, JSON.stringify({ count: status?.toolsCount, version: status?.protocolVersion }));
  check("MCP 服务指向当前打开的库", String(status?.vault ?? "").replace(/\\/g, "/").toLowerCase() === vault.replace(/\\/g, "/").toLowerCase(), status?.vault ?? "");
  check("发现文件 mcp-server.json 已写出（含 url 与两条 Authorization）", existsSync(discoveryFile) && (() => {
    const cfg = JSON.parse(readFileSync(discoveryFile, "utf8"));
    return cfg.name === "kn" && cfg.url === status.endpointUrl && cfg.authorization === `Bearer ${status.token}` && cfg.readOnlyAuthorization === `Bearer ${status.readOnlyToken}`;
  })(), existsSync(discoveryFile) ? readFileSync(discoveryFile, "utf8").slice(0, 120) : "missing");

  const endpoint = status.endpointUrl;
  const base = endpoint.replace(/\/mcp$/, "");
  const readToken = status.readOnlyToken;
  const writeToken = status.token;

  // ① 打开对话框。
  await page.evaluate(() => window.__kn.mcp.open());
  await page.waitForSelector(".kn-mcp", { timeout: 8000 });
  let st = await dialogState(page);
  check("打开「MCP Server」对话框（.kn-mcp，role=dialog）", Boolean(st) && st.title.includes("MCP Server"));
  check("状态行「运行中 · http://127.0.0.1:…/mcp」，副行带当前库 / 8 个工具 / 协议 / 发现文件", st.statusLine.includes("运行中") && st.statusLine.includes(endpoint) && st.statusSub.includes("8 个工具") && st.statusSub.includes("协议 2025-03-26") && st.statusSub.includes("mcp-server.json"), st.statusLine + " | " + st.statusSub);
  check("对话框显示只读 / 读写两条令牌", st.readToken === readToken && st.writeToken === writeToken);
  check("工具清单 8 项（5 读 + 3 写），写工具标 data-write=true", st.tools.length === 8 && st.tools.filter((t) => t.write).map((t) => t.name).sort().join("|") === "kn_append_note|kn_create_note|kn_write_note", JSON.stringify(st.tools.map((t) => [t.name, t.write])));
  check("运行中「启动」禁用、「停止」「自检」可用", st.startDisabled === true && st.stopDisabled === false && st.selfTestDisabled === false);
  await page.screenshot({ path: path.join(reports, "mcp-accept-dialog.png") });

  // ② HTTP：健康检查、鉴权。
  const health = await fetch(`${base}/health`);
  const healthJson = await health.json();
  check("GET /health → 200 {ok:true, server:'kn-mcp'}", health.status === 200 && healthJson.ok === true && healthJson.server === "kn-mcp", JSON.stringify(healthJson));
  const noAuth = await rpc(endpoint, null, { jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
  check("无令牌 POST /mcp → 401 mcp_unauthorized", noAuth.status === 401 && noAuth.json?.code === "mcp_unauthorized", JSON.stringify({ status: noAuth.status, body: noAuth.json }));
  const badAuth = await rpc(endpoint, "kn_rw_wrong", { jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
  check("错误令牌 POST /mcp → 401", badAuth.status === 401, String(badAuth.status));

  // ③ 只读令牌：initialize / tools/list / 搜 / 读 / 标签 / 写被拒 / 资源 / 提示词。
  const init = await rpc(endpoint, readToken, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "mcp-accept", version: "1" } } });
  check("只读令牌 initialize → protocolVersion 2025-03-26、serverInfo.name=kn-mcp、instructions 提到工具", init.status === 200 && init.json?.result?.protocolVersion === "2025-03-26" && init.json?.result?.serverInfo?.name === "kn-mcp" && init.json?.result?.instructions?.includes("kn_search_notes"), JSON.stringify(init.json?.result?.serverInfo ?? init.json));
  const listRead = await rpc(endpoint, readToken, { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
  const readNames = (listRead.json?.result?.tools ?? []).map((t) => t.name);
  check("只读令牌 tools/list → 5 个工具，不含写工具", readNames.length === 5 && !readNames.includes("kn_write_note") && !readNames.includes("kn_create_note") && !readNames.includes("kn_append_note") && readNames.includes("kn_search_notes"), JSON.stringify(readNames));
  const search = await rpc(endpoint, readToken, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "kn_search_notes", arguments: { query: "增量同步" } } });
  const hit = search.json?.result?.structuredContent?.hits?.[0];
  check("只读令牌 kn_search_notes('增量同步') → 命中 会议纪要.md 第 5 行、isError=false", search.json?.result?.isError === false && hit?.path === "会议纪要.md" && hit?.line === 5 && hit?.snippet?.includes("增量同步"), JSON.stringify(hit ?? search.json));
  const readNote = await rpc(endpoint, readToken, { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "kn_read_note", arguments: { path: "笔记/读书.md" } } });
  check("只读令牌 kn_read_note('笔记/读书.md') → 标题「读书」、正文含「深度工作的四步法」", readNote.json?.result?.isError === false && readNote.json?.result?.structuredContent?.title === "读书" && readNote.json?.result?.structuredContent?.content?.includes("深度工作的四步法"), JSON.stringify(readNote.json?.result?.structuredContent?.title ?? readNote.json));
  const tags = await rpc(endpoint, readToken, { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "kn_list_tags", arguments: {} } });
  const tagNames = (tags.json?.result?.structuredContent?.tags ?? []).map((t) => t.tag);
  check("只读令牌 kn_list_tags → 含 frontmatter 的 读书 / 方法 与正文的 专注", tagNames.includes("读书") && tagNames.includes("方法") && tagNames.includes("专注"), JSON.stringify(tagNames));
  const denied = await rpc(endpoint, readToken, { jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "kn_write_note", arguments: { path: "只读不该写.md", content: "x" } } });
  check("只读令牌调写工具 kn_write_note → isError=true 且提示需要读写令牌、文件未创建", denied.json?.result?.isError === true && denied.json?.result?.content?.[0]?.text?.includes("读写令牌") && !existsSync(path.join(vault, "只读不该写.md")), JSON.stringify(denied.json?.result?.content?.[0]?.text ?? denied.json));
  const resList = await rpc(endpoint, readToken, { jsonrpc: "2.0", id: 7, method: "resources/list", params: {} });
  check("resources/list → 3 个资源（vault/info、notes/recent、notes/tags）", (resList.json?.result?.resources ?? []).map((r) => r.uri).join("|") === "kn://vault/info|kn://notes/recent|kn://notes/tags", JSON.stringify(resList.json?.result?.resources?.map((r) => r.uri)));
  const resRead = await rpc(endpoint, readToken, { jsonrpc: "2.0", id: 8, method: "resources/read", params: { uri: "kn://vault/info" } });
  const info = JSON.parse(resRead.json?.result?.contents?.[0]?.text ?? "{}");
  check("resources/read kn://vault/info → noteCount=3（跳过 .kn / assets / 库根 README）", resRead.json?.result?.contents?.[0]?.mimeType === "application/json" && info.noteCount === 3, JSON.stringify(info));
  const prompts = await rpc(endpoint, readToken, { jsonrpc: "2.0", id: 9, method: "prompts/list", params: {} });
  check("prompts/list → 2 个提示词（summarize_note、weekly_review）", (prompts.json?.result?.prompts ?? []).map((p) => p.name).join("|") === "summarize_note|weekly_review", JSON.stringify(prompts.json?.result?.prompts?.map((p) => p.name)));
  const prompt = await rpc(endpoint, readToken, { jsonrpc: "2.0", id: 10, method: "prompts/get", params: { name: "summarize_note", arguments: { path: "会议纪要.md" } } });
  check("prompts/get summarize_note → 文本里带 kn_read_note(path=\"会议纪要.md\")", prompt.json?.result?.messages?.[0]?.content?.text?.includes('kn_read_note(path="会议纪要.md")'), JSON.stringify(prompt.json?.result?.messages?.[0]?.content?.text ?? prompt.json));
  const unknown = await rpc(endpoint, readToken, { jsonrpc: "2.0", id: 11, method: "nope/nope", params: {} });
  check("未知方法 → JSON-RPC error -32601", unknown.json?.error?.code === -32601, JSON.stringify(unknown.json));
  const notify = await rpc(endpoint, readToken, { jsonrpc: "2.0", method: "notifications/initialized" });
  check("notifications/initialized（无 id）→ 202 Accepted 空响应", notify.status === 202 && notify.text === "", JSON.stringify({ status: notify.status, text: notify.text }));

  // ④ 读写令牌：tools/list 8 个、新建 / 追加 / 覆盖、路径穿越被拒、文件夹过滤。
  const listWrite = await rpc(endpoint, writeToken, { jsonrpc: "2.0", id: 20, method: "tools/list", params: {} });
  const writeNames = (listWrite.json?.result?.tools ?? []).map((t) => t.name);
  check("读写令牌 tools/list → 8 个工具，含 kn_write_note / kn_create_note / kn_append_note", writeNames.length === 8 && writeNames.includes("kn_write_note") && writeNames.includes("kn_create_note") && writeNames.includes("kn_append_note"), JSON.stringify(writeNames));
  const created = await rpc(endpoint, writeToken, { jsonrpc: "2.0", id: 21, method: "tools/call", params: { name: "kn_create_note", arguments: { title: "MCP 验收", content: "# MCP 验收\n\n第一行。" } } });
  check("读写令牌 kn_create_note(title='MCP 验收') → 新建 MCP 验收.md 并写盘", created.json?.result?.isError === false && created.json?.result?.structuredContent?.path === "MCP 验收.md" && existsSync(path.join(vault, "MCP 验收.md")), JSON.stringify(created.json?.result?.structuredContent ?? created.json));
  const appended = await rpc(endpoint, writeToken, { jsonrpc: "2.0", id: 22, method: "tools/call", params: { name: "kn_append_note", arguments: { path: "MCP 验收.md", content: "第二行。" } } });
  const afterAppend = existsSync(path.join(vault, "MCP 验收.md")) ? readFileSync(path.join(vault, "MCP 验收.md"), "utf8") : "";
  check("kn_append_note → 追加到末尾（第一行与第二行都在）", appended.json?.result?.isError === false && afterAppend.includes("第一行。") && afterAppend.includes("第二行。"), afterAppend.slice(0, 80));
  const overwritten = await rpc(endpoint, writeToken, { jsonrpc: "2.0", id: 23, method: "tools/call", params: { name: "kn_write_note", arguments: { path: "MCP 验收.md", content: "覆盖后的内容" } } });
  check("kn_write_note(mode=overwrite) → 覆盖为「覆盖后的内容」", overwritten.json?.result?.isError === false && readFileSync(path.join(vault, "MCP 验收.md"), "utf8") === "覆盖后的内容", readFileSync(path.join(vault, "MCP 验收.md"), "utf8").slice(0, 40));
  const traversal = await rpc(endpoint, writeToken, { jsonrpc: "2.0", id: 24, method: "tools/call", params: { name: "kn_write_note", arguments: { path: "../escape.md", content: "x" } } });
  check("kn_write_note('../escape.md') → isError=true，库外没有写出文件", traversal.json?.result?.isError === true && !existsSync(path.join(path.dirname(vault), "escape.md")), JSON.stringify(traversal.json?.result?.content?.[0]?.text ?? traversal.json));
  const hidden = await rpc(endpoint, writeToken, { jsonrpc: "2.0", id: 25, method: "tools/call", params: { name: "kn_write_note", arguments: { path: ".kn/x.md", content: "x" } } });
  check("kn_write_note('.kn/x.md') → isError=true（隐藏目录不可写）", hidden.json?.result?.isError === true && !existsSync(path.join(vault, ".kn", "x.md")), JSON.stringify(hidden.json?.result?.content?.[0]?.text ?? hidden.json));
  const folder = await rpc(endpoint, writeToken, { jsonrpc: "2.0", id: 26, method: "tools/call", params: { name: "kn_list_notes", arguments: { folder: "笔记" } } });
  check("kn_list_notes(folder='笔记') → 只列 笔记/读书.md", (folder.json?.result?.structuredContent?.notes ?? []).map((n) => n.path).join("|") === "笔记/读书.md", JSON.stringify(folder.json?.result?.structuredContent?.notes?.map((n) => n.path)));
  // 新建的笔记应被文件监听刷新到文件树。
  const treeHasNew = await waitFor(async () => {
    const s = await appState(page);
    return s.tree.some((e) => e.name === "MCP 验收.md" && e.isDir === false);
  }, 8000);
  check("MCP 新建的笔记出现在 KN 文件树里（文件监听刷新）", Boolean(treeHasNew));

  // ⑤ 来源与传输细节：Origin 白名单、CORS、GET /mcp 405、OPTIONS 204、?token=。
  const evil = await rpc(endpoint, readToken, { jsonrpc: "2.0", id: 30, method: "ping" }, { origin: "https://evil.example" });
  check("Origin: https://evil.example → 403 mcp_forbidden", evil.status === 403 && evil.json?.code === "mcp_forbidden", JSON.stringify({ status: evil.status, body: evil.json }));
  const localOrigin = await rpc(endpoint, readToken, { jsonrpc: "2.0", id: 31, method: "ping" }, { origin: "http://localhost:1420" });
  check("Origin: http://localhost:1420 → 200 且回 Access-Control-Allow-Origin", localOrigin.status === 200 && localOrigin.headers.get("access-control-allow-origin") === "http://localhost:1420", JSON.stringify({ status: localOrigin.status, acao: localOrigin.headers.get("access-control-allow-origin") }));
  const getMcp = await fetch(endpoint, { method: "GET", headers: { authorization: `Bearer ${readToken}` } });
  check("GET /mcp → 405，Allow: POST, OPTIONS", getMcp.status === 405 && (getMcp.headers.get("allow") ?? "").includes("POST"), JSON.stringify({ status: getMcp.status, allow: getMcp.headers.get("allow") }));
  const options = await fetch(endpoint, { method: "OPTIONS", headers: { origin: "http://localhost:1420" } });
  check("OPTIONS /mcp → 204 预检（带 Allow-Methods / Allow-Headers）", options.status === 204 && (options.headers.get("access-control-allow-methods") ?? "").includes("POST"), JSON.stringify({ status: options.status, methods: options.headers.get("access-control-allow-methods") }));
  const query = await fetch(`${endpoint}?token=${encodeURIComponent(readToken)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 32, method: "ping" }) });
  const queryJson = await query.json();
  check("?token=<只读令牌> 查询参数也能鉴权（ping → result {}）", query.status === 200 && queryJson?.result && Object.keys(queryJson.result).length === 0, JSON.stringify(queryJson));

  // ⑥ 对话框：自检、复制配置。
  const selfToastPromise = waitToast(page, "自检通过", 8000);
  await page.locator(".kn-mcp-selftest").click();
  const selfToast = await selfToastPromise;
  check("点「自检」→ toast「✓ 自检通过 · 本机端口返回 8 个工具」", Boolean(selfToast) && selfToast.includes("8 个工具"), selfToast ?? "");
  st = await dialogState(page);
  check("自检结果写进状态框（.kn-mcp-result）", st.result.includes("自检通过") && st.result.includes("8 个工具"), st.result);

  await page.evaluate(() => {
    window.__copied = "";
    window.__kn.setCopyText((text) => {
      window.__copied = text;
      return Promise.resolve();
    });
  });
  const copyWriteToast = waitToast(page, "已复制 MCP 客户端配置（读写令牌）", 8000);
  await page.locator(".kn-mcp-copy-write").click();
  await copyWriteToast;
  const copiedWrite = await page.evaluate(() => window.__copied);
  check("「复制读写配置」→ 剪贴板是 mcpServers JSON（http + endpoint + Bearer 读写令牌）", (() => {
    try {
      const c = JSON.parse(copiedWrite);
      return c.mcpServers.kn.type === "http" && c.mcpServers.kn.url === endpoint && c.mcpServers.kn.headers.Authorization === `Bearer ${writeToken}`;
    } catch {
      return false;
    }
  })(), copiedWrite.slice(0, 120));
  const copyReadToast = waitToast(page, "已复制 MCP 客户端配置（只读令牌）", 8000);
  await page.locator(".kn-mcp-copy-readonly").click();
  await copyReadToast;
  const copiedRead = await page.evaluate(() => window.__copied);
  check("「复制只读配置」→ 剪贴板用只读令牌", copiedRead.includes(`Bearer ${readToken}`) && !copiedRead.includes(writeToken), copiedRead.slice(0, 120));
  const copyCliToast = waitToast(page, "已复制 Claude Code 命令", 8000);
  await page.locator(".kn-mcp-copy-cli").click();
  await copyCliToast;
  const copiedCli = await page.evaluate(() => window.__copied);
  check("「复制 claude mcp add 命令」→ 含 claude mcp add --transport http kn <url> --header", copiedCli === `claude mcp add --transport http kn ${endpoint} --header "Authorization: Bearer ${writeToken}"`, copiedCli.slice(0, 120));
  await page.evaluate(() => window.__kn.setCopyText(null));

  // ⑦ 停止：端口关闭、发现文件删除、状态行「未启动」。
  const stopToast = waitToast(page, "已停止", 8000);
  await page.locator(".kn-mcp-stop").click();
  const stopped = await waitFor(async () => {
    const s = await page.evaluate(() => window.__kn.mcp.status());
    return s && s.running === false ? s : null;
  }, 8000);
  check("点「停止」→ 状态 running=false", Boolean(stopped), JSON.stringify(stopped));
  const portClosed = await (async () => {
    try {
      await fetch(`${base}/health`);
      return false;
    } catch {
      return true;
    }
  })();
  check("停止后旧端口不再响应（连接失败）", portClosed);
  check("停止后发现文件 mcp-server.json 被删除", !existsSync(discoveryFile));
  st = await dialogState(page);
  check("停止后状态行「未启动」，「启动」可用、「停止」「自检」禁用", st.statusLine.includes("未启动") && st.startDisabled === false && st.stopDisabled === true && st.selfTestDisabled === true, JSON.stringify({ line: st.statusLine, start: st.startDisabled, stop: st.stopDisabled }));
  await page.screenshot({ path: path.join(reports, "mcp-accept-stopped.png") });

  // ⑧ 再启动：端口恢复、发现文件回来。
  const startToast = waitToast(page, "已启动", 8000);
  await page.locator(".kn-mcp-start").click();
  const restarted = await waitFor(async () => {
    const s = await page.evaluate(() => window.__kn.mcp.status());
    return s && s.running && s.endpointUrl ? s : null;
  }, 8000);
  check("点「启动」→ 重新运行（新端点）", Boolean(restarted) && /^http:\/\/127\.0\.0\.1:\d+\/mcp$/.test(restarted.endpointUrl), JSON.stringify({ url: restarted?.endpointUrl }));
  const restartedInit = await rpc(restarted.endpointUrl, restarted.token, { jsonrpc: "2.0", id: 40, method: "initialize", params: {} });
  check("重启后的端点 initialize → 200 result", restartedInit.status === 200 && Boolean(restartedInit.json?.result?.protocolVersion), JSON.stringify(restartedInit.json?.result?.serverInfo ?? restartedInit.json));
  check("重启后发现文件 mcp-server.json 回来且 url 指向新端点", existsSync(discoveryFile) && JSON.parse(readFileSync(discoveryFile, "utf8")).url === restarted.endpointUrl);
  st = await dialogState(page);
  check("重启后状态行回到「运行中」", st.statusLine.includes("运行中") && st.statusLine.includes(restarted.endpointUrl), st.statusLine);

  // ⑨ Esc 关闭对话框。
  await page.keyboard.press("Escape");
  const closed = await waitFor(async () => (await dialogState(page)) === null, 5000);
  check("Esc 关闭「MCP Server」对话框", Boolean(closed));

  check("全程没有向外部主机发请求（只连本机 MCP 端口、IPC / 调试端口）", externalRequests.length === 0, externalRequests.slice(0, 3).join(" ; "));
  const dirtyErrors = consoleErrors.filter((text) => !/favicon/.test(text));
  check("全程没有控制台错误", dirtyErrors.length === 0, dirtyErrors.slice(0, 5).join(" | "));

  writeFileSync(
    path.join(reports, "mcp-accept.json"),
    JSON.stringify(
      {
        when: new Date().toISOString(),
        results,
        endpoint,
        restartedEndpoint: restarted?.endpointUrl ?? "",
        toolsCount: status?.toolsCount ?? 0,
        httpRequests: httpLog.length,
        createdNote: existsSync(path.join(vault, "MCP 验收.md")) ? readFileSync(path.join(vault, "MCP 验收.md"), "utf8") : "",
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
      if (previousRunning === false) {
        await pg?.evaluate(() => window.__kn.mcp.stop()).catch(() => undefined);
      } else if (previousRunning === true) {
        await pg?.evaluate(() => window.__kn.mcp.refresh()).catch(() => undefined);
      }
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
    console.log(`\nmcp-accept：通过 ${passed}/${results.length}`);
    process.exit(passed === results.length ? 0 : 1);
  });
