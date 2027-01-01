// KN 命令行（PLAN §148）自检：Rust 源码接线、命令 / 选项 / 退出码、文档与脚本清单断言。
// 用法：node scripts/cli-check.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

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

const cli = read("src-tauri/src/cli.rs");
const bin = read("src-tauri/src/bin/kn-cli.rs");
const lib = read("src-tauri/src/lib.rs");
const mcp = read("src-tauri/src/mcp.rs");
const readme = read("README.md");
const plan = read("PLAN.md");
const route = read("Sip-调研与移植.md");
const third = read("third_party/sip/README.md");

check("Rust 模块：cli.rs 存在，lib.rs 暴露 pub mod cli / pub mod mcp", cli.includes("pub fn run_cli") && lib.includes("pub mod cli;") && lib.includes("pub mod mcp;"));
check("独立可执行文件 src-tauri/src/bin/kn-cli.rs 调 kn_lib::cli::run_cli()", bin.includes("kn_lib::cli::run_cli()") && bin.includes("std::process::exit"));
check("子命令齐全：vault / list / search / read / tags / new / write / doctor / mcp / help / version", ["\"vault\"", "\"list\"", "\"search\"", "\"read\"", "\"tags\"", "\"new\"", "\"write\"", "\"doctor\"", "\"mcp\"", "\"help\"", "\"version\""].every((s) => cli.includes(s)));
check("全局选项：--vault / --json / --help / --version；命令选项：--folder / --limit / --max-chars / --content / --append / --write", ["--vault", "--json", "--help", "--version", "--folder", "--limit", "--max-chars", "--content", "--append", "--write"].every((s) => cli.includes(`"${s}"`)));
check("退出码：0 成功 / 1 运行错误 / 2 用法错误", cli.includes("pub const EXIT_OK: i32 = 0;") && cli.includes("pub const EXIT_ERR: i32 = 1;") && cli.includes("pub const EXIT_USAGE: i32 = 2;"));
check("库的确定顺序：--vault → KN_VAULT → 当前工作目录", cli.includes("std::env::var(\"KN_VAULT\")") && cli.includes("std::env::current_dir()") && cli.includes("resolve_vault"));
check("复用 MCP 工具引擎（crate::mcp::handle_jsonrpc / mcp_tools_schema / MCP_PROTOCOL_VERSION / MCP_PREFERRED_PORT）", cli.includes("crate::mcp::handle_jsonrpc") && cli.includes("crate::mcp::mcp_tools_schema") && cli.includes("crate::mcp::MCP_PROTOCOL_VERSION") && cli.includes("crate::mcp::MCP_PREFERRED_PORT"));
check("stdio MCP：逐行读 stdin、通知不回、initialize 的 serverInfo.name=kn-cli、解析失败 -32700", cli.includes("pub fn handle_stdio_line") && cli.includes("pub fn run_mcp_stdio") && cli.includes("notifications/") && cli.includes("\"kn-cli\"") && cli.includes("-32700"));
check("doctor 输出：版本 / 库 / 笔记数 / 工具数 / 协议 / MCP 首选端口", cli.includes("\"toolsCount\"") && cli.includes("\"protocolVersion\"") && cli.includes("\"mcpPreferredPort\"") && cli.includes("kn-cli {version}"));
check("Rust 单测覆盖：解析 / 用法错误 / 读命令 / 写命令与路径安全 / 缺库 / stdio MCP", (cli.match(/#\[test\]/g) ?? []).length >= 7);
check("MCP 模块仍保留 10 个单测（共用引擎）", (mcp.match(/#\[test\]/g) ?? []).length >= 10);
check("README 写入 CLI 用法与脚本清单", readme.includes("kn-cli") && readme.includes("cli-check.mjs") && readme.includes("cli-accept.mjs"));
check("PLAN 记录 §148 并带来源 / 决策 / 验收", /^## 148\./m.test(plan) && plan.includes("cli/mod.rs") && plan.includes("cli-accept"));
check("Sip 路线图 P6 更新（CLI 已完成）", route.includes("kn-cli") && route.includes("PLAN §148"));
check("third_party/sip 记 CLI 来源", third.includes("cli/mod.rs") && third.includes("§148"));

console.log(`\ncli-check：通过 ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);
