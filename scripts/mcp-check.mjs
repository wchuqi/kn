// 内嵌本机 MCP Server（PLAN §147）自检：前端纯函数（状态行 / 令牌 / 工具分组 / 客户端配置 / 自检行）
// + 前后端接线与文档断言。
// 用法：node scripts/mcp-check.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  MCP_PREFERRED_PORT,
  MCP_PROTOCOL_VERSION,
  MCP_TOOL_LABELS,
  MCP_WRITE_TOOLS,
  isMcpWriteTool,
  maskMcpToken,
  mcpCliCommand,
  mcpClientConfig,
  mcpSelfTestLine,
  mcpStatusLine,
  mcpStatusSub,
  mcpToken,
  mcpToolGroups,
  mcpToolLabel,
} from "../src/lib/mcp.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

let passed = 0;
let failed = 0;
function check(name, ok, detail = "") {
  if (ok) {
    passed += 1;
    return;
  }
  failed += 1;
  console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
}
function eq(name, actual, expected) {
  check(name, JSON.stringify(actual) === JSON.stringify(expected), `得到 ${JSON.stringify(actual)}`);
}

/* ── 常量与工具标签 ── */

eq("协议版本 2025-03-26、首选端口 41938（与 Rust 一致）", [MCP_PROTOCOL_VERSION, MCP_PREFERRED_PORT], ["2025-03-26", 41938]);
eq("八个工具的中文标签", Object.keys(MCP_TOOL_LABELS).length, 8);
eq("已知工具标签", [mcpToolLabel("kn_search_notes"), mcpToolLabel("kn_write_note")], ["搜笔记", "写笔记"]);
eq("未知工具回退原名", mcpToolLabel("kn_unknown"), "kn_unknown");
eq("写工具三个：write / create / append", [...MCP_WRITE_TOOLS], ["kn_write_note", "kn_create_note", "kn_append_note"]);
check("isMcpWriteTool：写工具为真，读工具为假", isMcpWriteTool("kn_write_note") && isMcpWriteTool("kn_create_note") && isMcpWriteTool("kn_append_note") && !isMcpWriteTool("kn_search_notes") && !isMcpWriteTool("kn_read_note") && !isMcpWriteTool("kn_list_notes"));

const tools = [
  { name: "kn_vault_info", description: "a" },
  { name: "kn_list_notes", description: "b" },
  { name: "kn_search_notes", description: "c" },
  { name: "kn_read_note", description: "d" },
  { name: "kn_list_tags", description: "e" },
  { name: "kn_write_note", description: "f" },
  { name: "kn_create_note", description: "g" },
  { name: "kn_append_note", description: "h" },
];
const groups = mcpToolGroups(tools);
eq("mcpToolGroups：只读 5 个、写 3 个", [groups.read.length, groups.write.length], [5, 3]);
check("mcpToolGroups：写组只含写工具", groups.write.every((t) => isMcpWriteTool(t.name)) && groups.read.every((t) => !isMcpWriteTool(t.name)));
eq("空工具列表分组为空", mcpToolGroups([]), { read: [], write: [] });

/* ── 状态行 / 令牌 / 配置 ── */

const running = {
  running: true,
  port: 41938,
  endpointUrl: "http://127.0.0.1:41938/mcp",
  token: "kn_rw_0123456789abcdef0123456789abcdef01234567",
  readOnlyToken: "kn_ro_abcdef0123456789abcdef0123456789abcdef01",
  vault: "D:\\vault",
  configFile: "C:\\cfg\\mcp-server.json",
  protocolVersion: "2025-03-26",
  tools,
  toolsCount: 8,
};
const stopped = { ...running, running: false, port: 0, endpointUrl: "", token: "", readOnlyToken: "", vault: null };
eq("mcpStatusLine：null 读状态中", mcpStatusLine(null), "正在读取 MCP 状态…");
check("mcpStatusLine：未启动提示点启动", mcpStatusLine(stopped).includes("未启动") && mcpStatusLine(stopped).includes("127.0.0.1"));
check("mcpStatusLine：运行中显示端点", mcpStatusLine(running) === "运行中 · http://127.0.0.1:41938/mcp", mcpStatusLine(running));
check("mcpStatusSub：当前库 / 工具数 / 协议 / 发现文件", mcpStatusSub(running).includes("当前库 D:\\vault") && mcpStatusSub(running).includes("8 个工具") && mcpStatusSub(running).includes("协议 2025-03-26") && mcpStatusSub(running).includes("mcp-server.json"), mcpStatusSub(running));
check("mcpStatusSub：没打开库时提示", mcpStatusSub(stopped).includes("还没有打开库"));
eq("mcpStatusSub(null) 为空串", mcpStatusSub(null), "");
eq("mcpToken：read 取只读令牌、write 取读写令牌", [mcpToken(running, "read"), mcpToken(running, "write")], [running.readOnlyToken, running.token]);
eq("mcpToken(null) 为空串", [mcpToken(null, "read"), mcpToken(null, "write")], ["", ""]);
check("maskMcpToken：保留前缀与末 4 位、中间打码", maskMcpToken(running.token).startsWith("kn_rw_0123") && maskMcpToken(running.token).endsWith("4567") && maskMcpToken(running.token).includes("…") && !maskMcpToken(running.token).includes("abcdef0123"));
eq("maskMcpToken：空串 / 短串", [maskMcpToken(""), maskMcpToken("short")], ["", "…"]);

const cfgWrite = JSON.parse(mcpClientConfig(running, "write"));
eq("mcpClientConfig：mcpServers.kn 是 http + url + Bearer 读写令牌", [cfgWrite.mcpServers.kn.type, cfgWrite.mcpServers.kn.url, cfgWrite.mcpServers.kn.headers.Authorization], ["http", running.endpointUrl, `Bearer ${running.token}`]);
const cfgRead = JSON.parse(mcpClientConfig(running, "read"));
eq("mcpClientConfig：只读配置用只读令牌", cfgRead.mcpServers.kn.headers.Authorization, `Bearer ${running.readOnlyToken}`);
check("mcpClientConfig：未启动时 url 为空、令牌为空", (() => {
  const c = JSON.parse(mcpClientConfig(stopped, "write"));
  return c.mcpServers.kn.url === "" && c.mcpServers.kn.headers.Authorization === "Bearer ";
})());
eq("mcpCliCommand：claude mcp add --transport http kn <url> --header Bearer", mcpCliCommand(running, "write"), `claude mcp add --transport http kn ${running.endpointUrl} --header "Authorization: Bearer ${running.token}"`);
eq("mcpSelfTestLine：通过 / 失败 / 空", [mcpSelfTestLine({ ok: true, toolsCount: 8 }), mcpSelfTestLine({ ok: false }), mcpSelfTestLine(null)], ["✓ 自检通过 · 本机端口返回 8 个工具", "自检失败", ""]);

/* ── 前后端接线 ── */
const rust = read("src-tauri/src/mcp.rs");
const lib = read("src-tauri/src/lib.rs");
const bridge = read("src/lib/bridge.ts");
const controller = read("src/app/controller.ts");
const store = read("src/lib/store.ts");
const app = read("src/App.tsx");
const dialog = read("src/components/McpDialog.tsx");
const titlebar = read("src/components/TitleBar.tsx");
const css = read("src/styles/mcp.css");
const readme = read("README.md");
const plan = read("PLAN.md");
const route = read("Sip-调研与移植.md");
const third = read("third_party/sip/README.md");

check("Rust 模块存在且注册（mod mcp + 5 个命令 + manage McpState）", lib.includes("mod mcp;") && ["mcp_start", "mcp_stop", "mcp_status", "mcp_set_vault", "mcp_self_test"].every((n) => lib.includes(`mcp::${n}`)) && lib.includes("mcp::McpState::new()"));
check("Rust 只监听回环 127.0.0.1，首选端口 41938、被占用退回临时端口", rust.includes('TcpListener::bind(("127.0.0.1", MCP_PREFERRED_PORT))') && rust.includes('TcpListener::bind(("127.0.0.1", 0))') && rust.includes("pub const MCP_PREFERRED_PORT: u16 = 41938"));
check("Rust 协议方法：initialize / ping / tools/list / tools/call / resources/list / resources/read / prompts/list / prompts/get", ["\"initialize\"", "\"ping\"", "\"tools/list\"", "\"tools/call\"", "\"resources/list\"", "\"resources/read\"", "\"prompts/list\"", "\"prompts/get\""].every((m) => rust.includes(m)));
check("Rust 八个工具名与三个写工具", ["kn_vault_info", "kn_list_notes", "kn_search_notes", "kn_read_note", "kn_list_tags", "kn_write_note", "kn_create_note", "kn_append_note"].every((n) => rust.includes(`\"${n}\"`)) && rust.includes('WRITE_TOOLS: &[&str] = &["kn_write_note", "kn_create_note", "kn_append_note"]'));
check("Rust 读写令牌分离：只读令牌看不到写工具、调写工具被拒", rust.includes("fn resolve_auth_scope") && rust.includes("AuthScope::ReadOnly") && rust.includes("AuthScope::ReadWrite") && rust.includes("需要读写令牌") && rust.includes("allow_write || !is_write_tool(name)"));
check("Rust 令牌持久化 mcp-tokens.json + 发现文件 mcp-server.json（停止时删除）", rust.includes("mcp-tokens.json") && rust.includes("mcp-server.json") && rust.includes("kn_rw") && rust.includes("kn_ro") && rust.includes("remove_file(discovery_path"));
check("Rust 鉴权与来源：Bearer / ?token=、401、Origin 白名单 403、GET /mcp 405、OPTIONS 204、/health", rust.includes("Bearer ") && rust.includes("query_param") && rust.includes("mcp_unauthorized") && rust.includes("origin_allowed") && rust.includes("405") && rust.includes("204") && rust.includes("\"/health\""));
check("Rust 路径安全：拒绝 .. / 绝对路径 / 盘符 / 隐藏项 / 依赖目录 / 非 md", rust.includes("fn safe_note_rel") && rust.includes("路径不能包含 ..") && rust.includes("不能访问隐藏项或依赖目录") && rust.includes("只支持 .md / .markdown 笔记"));
check("Rust 自检真实走本机端口（initialize + tools/list）", rust.includes("fn self_test") && rust.includes("fn http_post_json") && rust.includes("kn-self-test") && rust.includes("toolsCount"));
check("Rust 单测覆盖：令牌 / 鉴权 / initialize / 工具过滤 / 搜索读 / 写权限与路径 / 资源提示词 / 无库 / Origin", (rust.match(/#\[test\]/g) ?? []).length >= 10);

check("bridge 暴露 mcpStart / mcpStop / mcpStatus / mcpSetVault / mcpSelfTest", ["mcp_start", "mcp_stop", "mcp_status", "mcp_set_vault", "mcp_self_test"].every((n) => bridge.includes(`"${n}"`)));
check("store 有 mcpOpen / mcpStatus / mcpBusy", ["mcpOpen", "mcpStatus", "mcpBusy"].every((k) => store.includes(k)));
check("控制器函数：打开 / 关闭 / 刷新 / 启动 / 停止 / 自检 / 复制配置", ["export function openMcpDialog", "export function closeMcpDialog", "export async function refreshMcpStatus", "export async function startMcpServer", "export async function stopMcpServer", "export async function selfTestMcp", "export async function copyMcpConfig"].every((fn) => controller.includes(fn)));
check("控制器：启动时自动启动 MCP、换库时 mcpSetVault", controller.includes("void startMcpServer();") && controller.includes("bridge.mcpSetVault(vault)"));
check("调试钩子暴露 MCP（window.__kn.mcp + KnDebug）", controller.includes("  mcp: {") && controller.includes("open: openMcpDialog") && controller.includes("selfTest: selfTestMcp") && controller.includes("copyConfig: copyMcpConfig"));
check("App 挂载 McpDialog 与样式", app.includes("import { McpDialog }") && app.includes("<McpDialog />") && app.includes('./styles/mcp.css'));
check("标题栏更多菜单入口 MCP Server…", titlebar.includes("MCP Server…") && titlebar.includes("openMcpDialog"));
check("对话框控件与调用", ["aria-label=\"MCP 状态\"", "kn-mcp-status-line", "kn-mcp-token-readonly", "kn-mcp-token-write", "kn-mcp-copy-readonly", "kn-mcp-copy-write", "kn-mcp-copy-cli", "kn-mcp-tool", "kn-mcp-start", "kn-mcp-stop", "kn-mcp-selftest", "kn-mcp-close-btn", "自检", "启动", "停止"].every((s) => dialog.includes(s)));
check("样式类存在", css.includes(".kn-dialog.kn-mcp") && css.includes(".kn-mcp-token") && css.includes(".kn-mcp-tool") && css.includes("min(620px"));
check("README 写入用户可见行为与脚本清单", readme.includes("MCP Server") && readme.includes("mcp-check.mjs") && readme.includes("mcp-accept.mjs"));
check("PLAN 记录 §147 并带来源 / 决策 / 验收", /^## 147\./m.test(plan) && plan.includes("mcp_server.rs") && plan.includes("mcp-accept"));
check("Sip 路线图 P6 更新（MCP Server 已完成）", route.includes("MCP Server") && route.includes("PLAN §147"));
check("third_party/sip 记 MCP 来源", third.includes("mcp_server.rs") && third.includes("§147"));

console.log(`\nmcp-check：通过 ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);
