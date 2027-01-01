//! KN 命令行（PLAN §148，Sip 路线图 P6「AI 创作与同步」第六项）。
//!
//! 独立的 `kn-cli` 可执行文件：不启动窗口，直接对某个库做检索与整理，复用内嵌 MCP Server
//! 的同一套工具引擎（`crate::mcp::handle_jsonrpc`），所以命令行与 MCP 的工具语义完全一致。
//!
//! 来源与边界：
//! - 命令行形态（子命令 + 全局 `--json` / `--vault`、`mcp` 子命令走 stdio JSON-RPC、
//!   `doctor` 诊断、退出码 0 / 1 / 2、`--help` / `--version`）**改写自 Sip** `ext/sip-native/src/cli/mod.rs`
//!   与 `cli/cmd/ops.rs`（`run_mcp` / `run_doctor`）的 KN 适配版（Sip 为 AGPL-3.0；KN 只自用、
//!   不对外分发，见 `third_party/sip/README.md`）。
//! - Sip 的 CLI 有 20+ 子命令（search / research / discover / hn / fetch / clip / sub / summarize /
//!   ask / translate / transcribe / cards / briefing / pipe / do / sync / books / stats / export /
//!   epub / digest / mark / ep / recommend / highlight / vocab / cap / skill / mcp / rpc / doctor /
//!   completions），背后是 SQLite 七大数据域与 clap；KN 不搬这些，也不新增 clap 依赖（手写参数解析）。
//!   KN 的 CLI 只面向当前库的 Markdown 笔记：`vault` / `list` / `search` / `read` / `tags` /
//!   `new` / `write` / `doctor` / `mcp`（stdio）。
//! - 库的确定顺序：`--vault <路径>` → 环境变量 `KN_VAULT` → 当前工作目录。
//! - 退出码：0 成功、1 运行错误（库不存在 / 工具报错）、2 用法错误（未知命令 / 缺参数 / 未知选项）。
use std::io::{BufRead, Write};
use std::path::{Path, PathBuf};

use serde_json::{json, Value};

pub const EXIT_OK: i32 = 0;
pub const EXIT_ERR: i32 = 1;
pub const EXIT_USAGE: i32 = 2;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CliCommand {
    Help,
    Version,
    Vault,
    List { folder: Option<String>, limit: usize },
    Search { query: String, limit: usize },
    Read { path: String, max_chars: usize },
    Tags { limit: usize },
    New { title: String, content: String },
    Write { path: String, content: String, append: bool },
    Doctor,
    Mcp { write: bool },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedCli {
    pub command: CliCommand,
    pub vault: Option<String>,
    pub json: bool,
}

#[derive(Debug)]
pub struct CliOutput {
    pub text: String,
    pub json: Value,
}

pub fn help_text() -> String {
    format!(
        "kn-cli {} — KN 命令行（不启动窗口，直接检索与整理库里的 Markdown 笔记）\n\n\
用法：\n  kn-cli <命令> [选项]\n\n\
命令：\n  vault                         当前库信息（路径、笔记数、总字节数）\n  list [--folder <目录>]        列出笔记（按修改时间倒序，默认 50 条）\n  search <关键字>               按关键字搜标题与正文（默认 10 条）\n  read <路径>                   读一篇笔记（--max-chars 限制字符数）\n  tags                          标签统计（frontmatter tags 与正文 #标签）\n  new <标题> [--content <文本>] 新建一篇笔记（同名自动加 -2 / -3 后缀）\n  write <路径> --content <文本> 写入笔记（默认覆盖；--append 追加）\n  doctor                        诊断信息（版本、库、工具数、协议）\n  mcp [--write]                 以 stdio 方式跑 MCP Server（默认只读；--write 开放写工具）\n  help / version                帮助 / 版本\n\n\
全局选项：\n  --vault <路径>                指定库目录（缺省读环境变量 KN_VAULT，再缺省用当前目录）\n  --json                        输出机器可读 JSON\n  -h, --help                    显示帮助\n  -V, --version                 显示版本\n\n\
退出码：0 成功 · 1 运行错误 · 2 用法错误\n",
        env!("CARGO_PKG_VERSION")
    )
}

fn parse_usize(raw: &str, flag: &str) -> Result<usize, String> {
    raw.trim()
        .parse::<usize>()
        .map_err(|_| format!("{flag} 需要一个非负整数，收到：{raw}"))
}

/// 把命令行参数解析成命令（纯函数，单测直接喂）。
pub fn parse_cli(args: &[String]) -> Result<ParsedCli, String> {
    let mut vault: Option<String> = None;
    let mut json = false;
    let mut help = false;
    let mut version = false;
    let mut write = false;
    let mut append = false;
    let mut limit: Option<usize> = None;
    let mut max_chars: Option<usize> = None;
    let mut folder: Option<String> = None;
    let mut content: Option<String> = None;
    let mut positionals: Vec<String> = Vec::new();
    let mut i = 0usize;
    while i < args.len() {
        let arg = args[i].as_str();
        match arg {
            "-h" | "--help" => help = true,
            "-V" | "--version" => version = true,
            "--json" => json = true,
            "--write" => write = true,
            "--append" => append = true,
            "--vault" => {
                i += 1;
                let v = args.get(i).ok_or_else(|| "--vault 需要一个路径".to_string())?;
                vault = Some(v.clone());
            }
            "--folder" => {
                i += 1;
                let v = args.get(i).ok_or_else(|| "--folder 需要一个目录".to_string())?;
                folder = Some(v.clone());
            }
            "--limit" => {
                i += 1;
                let v = args.get(i).ok_or_else(|| "--limit 需要一个数字".to_string())?;
                limit = Some(parse_usize(v, "--limit")?);
            }
            "--max-chars" => {
                i += 1;
                let v = args.get(i).ok_or_else(|| "--max-chars 需要一个数字".to_string())?;
                max_chars = Some(parse_usize(v, "--max-chars")?);
            }
            "--content" => {
                i += 1;
                let v = args.get(i).ok_or_else(|| "--content 需要一段文本".to_string())?;
                content = Some(v.clone());
            }
            other if other.starts_with("--vault=") => vault = Some(other["--vault=".len()..].to_string()),
            other if other.starts_with("--folder=") => folder = Some(other["--folder=".len()..].to_string()),
            other if other.starts_with("--limit=") => limit = Some(parse_usize(&other["--limit=".len()..], "--limit")?),
            other if other.starts_with("--max-chars=") => {
                max_chars = Some(parse_usize(&other["--max-chars=".len()..], "--max-chars")?)
            }
            other if other.starts_with("--content=") => content = Some(other["--content=".len()..].to_string()),
            other if other.starts_with('-') && other != "-" => return Err(format!("未知选项：{other}（kn-cli --help 看用法）")),
            other => positionals.push(other.to_string()),
        }
        i += 1;
    }
    if help {
        return Ok(ParsedCli {
            command: CliCommand::Help,
            vault,
            json,
        });
    }
    if version {
        return Ok(ParsedCli {
            command: CliCommand::Version,
            vault,
            json,
        });
    }
    let Some(cmd) = positionals.first().cloned() else {
        return Ok(ParsedCli {
            command: CliCommand::Help,
            vault,
            json,
        });
    };
    let rest = &positionals[1..];
    let command = match cmd.as_str() {
        "help" => CliCommand::Help,
        "version" => CliCommand::Version,
        "vault" | "info" => CliCommand::Vault,
        "list" | "ls" => CliCommand::List {
            folder,
            limit: limit.unwrap_or(50).min(200),
        },
        "search" | "find" => {
            let query = rest.join(" ");
            if query.trim().is_empty() {
                return Err("search 需要关键字：kn-cli search <关键字>".into());
            }
            CliCommand::Search {
                query,
                limit: limit.unwrap_or(10).min(50),
            }
        }
        "read" | "cat" => {
            let path = rest
                .first()
                .cloned()
                .ok_or_else(|| "read 需要笔记路径：kn-cli read <路径>".to_string())?;
            CliCommand::Read {
                path,
                max_chars: max_chars.unwrap_or(20_000).min(200_000),
            }
        }
        "tags" => CliCommand::Tags {
            limit: limit.unwrap_or(50).min(200),
        },
        "new" | "create" => {
            let title = rest.join(" ");
            if title.trim().is_empty() {
                return Err("new 需要标题：kn-cli new <标题> [--content <文本>]".into());
            }
            CliCommand::New {
                title,
                content: content.unwrap_or_default(),
            }
        }
        "write" => {
            let path = rest
                .first()
                .cloned()
                .ok_or_else(|| "write 需要笔记路径：kn-cli write <路径> --content <文本>".to_string())?;
            let content = content.ok_or_else(|| "write 需要 --content <文本>".to_string())?;
            CliCommand::Write { path, content, append }
        }
        "doctor" => CliCommand::Doctor,
        "mcp" => CliCommand::Mcp { write },
        other => return Err(format!("未知命令：{other}（kn-cli --help 看用法）")),
    };
    Ok(ParsedCli { command, vault, json })
}

/// 库目录：`--vault` → `KN_VAULT` → 当前工作目录。
pub fn resolve_vault(explicit: Option<&str>) -> Result<PathBuf, String> {
    let raw = match explicit.map(str::trim).filter(|s| !s.is_empty()) {
        Some(v) => v.to_string(),
        None => match std::env::var("KN_VAULT").ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
            Some(v) => v,
            None => std::env::current_dir()
                .map_err(|e| format!("无法确定当前目录：{e}"))?
                .to_string_lossy()
                .into_owned(),
        },
    };
    let path = PathBuf::from(&raw);
    if !path.is_dir() {
        return Err(format!("库目录不存在或不是文件夹：{raw}（用 --vault <路径> 指定库）"));
    }
    Ok(path)
}

/// 复用 MCP 工具引擎调一个工具，返回 `structuredContent`（出错返回工具的错误文本）。
fn call_tool(vault: &Path, name: &str, args: Value, allow_write: bool) -> Result<Value, String> {
    let vault_text = vault.to_string_lossy().to_string();
    let req = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": { "name": name, "arguments": args }
    });
    let resp = crate::mcp::handle_jsonrpc(Some(&vault_text), &req, allow_write);
    if let Some(err) = resp.get("error") {
        return Err(err.get("message").and_then(Value::as_str).unwrap_or("工具调用失败").to_string());
    }
    let result = resp.get("result").cloned().unwrap_or(Value::Null);
    if result.get("isError").and_then(Value::as_bool) == Some(true) {
        let text = result
            .pointer("/content/0/text")
            .and_then(Value::as_str)
            .unwrap_or("工具调用失败");
        return Err(text.trim_start_matches("Error: ").to_string());
    }
    Ok(result.get("structuredContent").cloned().unwrap_or(Value::Null))
}

fn format_list(data: &Value) -> String {
    let notes = data.get("notes").and_then(Value::as_array).cloned().unwrap_or_default();
    if notes.is_empty() {
        return "（没有笔记）".into();
    }
    notes
        .iter()
        .map(|n| {
            let path = n.get("path").and_then(Value::as_str).unwrap_or("");
            let title = n.get("title").and_then(Value::as_str).unwrap_or("");
            if title.is_empty() || title == path {
                path.to_string()
            } else {
                format!("{path}  {title}")
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn format_search(data: &Value) -> String {
    let hits = data.get("hits").and_then(Value::as_array).cloned().unwrap_or_default();
    if hits.is_empty() {
        let query = data.get("query").and_then(Value::as_str).unwrap_or("");
        return format!("没有找到「{query}」。");
    }
    hits.iter()
        .map(|h| {
            let path = h.get("path").and_then(Value::as_str).unwrap_or("");
            let line = h.get("line").and_then(Value::as_u64).unwrap_or(0);
            let snippet = h.get("snippet").and_then(Value::as_str).unwrap_or("");
            format!("{path}:{line}  {snippet}")
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn format_tags(data: &Value) -> String {
    let tags = data.get("tags").and_then(Value::as_array).cloned().unwrap_or_default();
    if tags.is_empty() {
        return "（没有标签）".into();
    }
    tags.iter()
        .map(|t| {
            let tag = t.get("tag").and_then(Value::as_str).unwrap_or("");
            let count = t.get("count").and_then(Value::as_u64).unwrap_or(0);
            format!("#{tag} ×{count}")
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// 执行一条命令（`mcp` 走 stdio，不在这里执行）。返回给 stdout 的文本与 JSON 两种形态。
pub fn execute_cli(parsed: &ParsedCli) -> Result<CliOutput, String> {
    let version = env!("CARGO_PKG_VERSION");
    match &parsed.command {
        CliCommand::Help => Ok(CliOutput {
            text: help_text(),
            json: json!({ "name": "kn-cli", "version": version, "help": help_text() }),
        }),
        CliCommand::Version => Ok(CliOutput {
            text: format!("kn-cli {version}"),
            json: json!({ "name": "kn-cli", "version": version }),
        }),
        CliCommand::Mcp { .. } => Err("mcp 子命令走 stdio，不在这里执行".into()),
        CliCommand::Vault => {
            let vault = resolve_vault(parsed.vault.as_deref())?;
            let data = call_tool(&vault, "kn_vault_info", json!({}), false)?;
            let note_count = data.get("noteCount").and_then(Value::as_u64).unwrap_or(0);
            let total_bytes = data.get("totalBytes").and_then(Value::as_u64).unwrap_or(0);
            let vault_text = data.get("vault").and_then(Value::as_str).unwrap_or("");
            Ok(CliOutput {
                text: format!("库：{vault_text}\n笔记：{note_count} 篇 · {total_bytes} 字节"),
                json: data,
            })
        }
        CliCommand::List { folder, limit } => {
            let vault = resolve_vault(parsed.vault.as_deref())?;
            let mut args = json!({ "limit": limit });
            if let Some(folder) = folder {
                args["folder"] = Value::String(folder.clone());
            }
            let data = call_tool(&vault, "kn_list_notes", args, false)?;
            Ok(CliOutput {
                text: format_list(&data),
                json: data,
            })
        }
        CliCommand::Search { query, limit } => {
            let vault = resolve_vault(parsed.vault.as_deref())?;
            let data = call_tool(&vault, "kn_search_notes", json!({ "query": query, "limit": limit }), false)?;
            Ok(CliOutput {
                text: format_search(&data),
                json: data,
            })
        }
        CliCommand::Read { path, max_chars } => {
            let vault = resolve_vault(parsed.vault.as_deref())?;
            let data = call_tool(&vault, "kn_read_note", json!({ "path": path, "maxChars": max_chars }), false)?;
            let content = data.get("content").and_then(Value::as_str).unwrap_or("").to_string();
            Ok(CliOutput {
                text: content,
                json: data,
            })
        }
        CliCommand::Tags { limit } => {
            let vault = resolve_vault(parsed.vault.as_deref())?;
            let data = call_tool(&vault, "kn_list_tags", json!({ "limit": limit }), false)?;
            Ok(CliOutput {
                text: format_tags(&data),
                json: data,
            })
        }
        CliCommand::New { title, content } => {
            let vault = resolve_vault(parsed.vault.as_deref())?;
            let data = call_tool(&vault, "kn_create_note", json!({ "title": title, "content": content }), true)?;
            let path = data.get("path").and_then(Value::as_str).unwrap_or("");
            let bytes = data.get("bytes").and_then(Value::as_u64).unwrap_or(0);
            Ok(CliOutput {
                text: format!("已新建：{path}（{bytes} 字节）"),
                json: data,
            })
        }
        CliCommand::Write { path, content, append } => {
            let vault = resolve_vault(parsed.vault.as_deref())?;
            let mode = if *append { "append" } else { "overwrite" };
            let data = call_tool(&vault, "kn_write_note", json!({ "path": path, "content": content, "mode": mode }), true)?;
            let written = data.get("path").and_then(Value::as_str).unwrap_or("");
            let bytes = data.get("bytes").and_then(Value::as_u64).unwrap_or(0);
            Ok(CliOutput {
                text: format!("已写入：{written}（{bytes} 字节，{mode}）"),
                json: data,
            })
        }
        CliCommand::Doctor => {
            let vault = resolve_vault(parsed.vault.as_deref())?;
            let info = call_tool(&vault, "kn_vault_info", json!({}), false)?;
            let note_count = info.get("noteCount").and_then(Value::as_u64).unwrap_or(0);
            let total_bytes = info.get("totalBytes").and_then(Value::as_u64).unwrap_or(0);
            let tools_count = crate::mcp::mcp_tools_schema(true).len();
            let vault_text = info.get("vault").and_then(Value::as_str).unwrap_or("");
            let payload = json!({
                "name": "kn-cli",
                "version": version,
                "vault": vault_text,
                "noteCount": note_count,
                "totalBytes": total_bytes,
                "toolsCount": tools_count,
                "protocolVersion": crate::mcp::MCP_PROTOCOL_VERSION,
                "mcpPreferredPort": crate::mcp::MCP_PREFERRED_PORT,
            });
            let text = format!(
                "kn-cli {version}\n  库          : {vault_text}\n  笔记        : {note_count} 篇 · {total_bytes} 字节\n  工具        : {tools_count} 个（MCP {protocol}）\n  MCP 首选端口: {port}\n",
                protocol = crate::mcp::MCP_PROTOCOL_VERSION,
                port = crate::mcp::MCP_PREFERRED_PORT
            );
            Ok(CliOutput { text, json: payload })
        }
    }
}

/// stdio MCP 的一行：解析 JSON-RPC，通知不回，其余交给 `mcp::handle_jsonrpc`（与 HTTP 同一套引擎）。
/// `initialize` 的 serverInfo.name 改成 `kn-cli`，方便客户端区分是命令行还是桌面应用。
pub fn handle_stdio_line(vault: &Path, line: &str, allow_write: bool) -> Option<String> {
    let req: Value = match serde_json::from_str(line) {
        Ok(v) => v,
        Err(e) => {
            return Some(
                json!({ "jsonrpc": "2.0", "id": null, "error": { "code": -32700, "message": format!("Parse error: {e}") } })
                    .to_string(),
            )
        }
    };
    let method = req.get("method").and_then(Value::as_str).unwrap_or("");
    if method.starts_with("notifications/") && req.get("id").is_none_or(Value::is_null) {
        return None;
    }
    let vault_text = vault.to_string_lossy().to_string();
    let mut resp = crate::mcp::handle_jsonrpc(Some(&vault_text), &req, allow_write);
    if method == "initialize" {
        if let Some(name) = resp.pointer_mut("/result/serverInfo/name") {
            *name = Value::String("kn-cli".into());
        }
    }
    Some(resp.to_string())
}

/// stdio MCP 循环：逐行读 stdin，逐行写 stdout（每条响应一行 JSON，写完 flush）。
pub fn run_mcp_stdio(vault: &Path, allow_write: bool) -> i32 {
    let stdin = std::io::stdin();
    let stdout = std::io::stdout();
    let mut out = std::io::BufWriter::new(stdout.lock());
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some(resp) = handle_stdio_line(vault, trimmed, allow_write) {
            if writeln!(out, "{resp}").is_err() {
                break;
            }
            let _ = out.flush();
        }
    }
    EXIT_OK
}

/// 入口：解析参数 → 执行 → 打印（`--json` 时打印 JSON）→ 返回退出码。
pub fn run_cli_with_args(args: &[String]) -> i32 {
    let parsed = match parse_cli(args) {
        Ok(p) => p,
        Err(err) => {
            eprintln!("kn-cli：{err}");
            return EXIT_USAGE;
        }
    };
    if let CliCommand::Mcp { write } = parsed.command {
        let vault = match resolve_vault(parsed.vault.as_deref()) {
            Ok(v) => v,
            Err(err) => {
                eprintln!("kn-cli：{err}");
                return EXIT_ERR;
            }
        };
        return run_mcp_stdio(&vault, write);
    }
    match execute_cli(&parsed) {
        Ok(out) => {
            if parsed.json {
                println!("{}", serde_json::to_string_pretty(&out.json).unwrap_or_else(|_| "{}".into()));
            } else {
                println!("{}", out.text);
            }
            EXIT_OK
        }
        Err(err) => {
            eprintln!("kn-cli：{err}");
            EXIT_ERR
        }
    }
}

/// 进程入口（`src/bin/kn-cli.rs` 调它）。
pub fn run_cli() -> i32 {
    let args: Vec<String> = std::env::args().skip(1).collect();
    run_cli_with_args(&args)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    fn temp_vault(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("kn-cli-test-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("笔记")).unwrap();
        std::fs::write(dir.join("会议纪要.md"), "# 会议纪要\n\n第一段：离线索引每五分钟刷新一次。\n\n第二段：增量同步只发送变更过的文件。\n").unwrap();
        std::fs::write(dir.join("笔记").join("读书.md"), "---\ntags: [读书, 方法]\n---\n\n# 读书\n\n深度工作的四步法 #专注 #方法\n").unwrap();
        dir
    }

    #[test]
    fn parse_help_version_and_defaults() {
        assert_eq!(parse_cli(&args(&[])).unwrap().command, CliCommand::Help);
        assert_eq!(parse_cli(&args(&["--help"])).unwrap().command, CliCommand::Help);
        assert_eq!(parse_cli(&args(&["-V"])).unwrap().command, CliCommand::Version);
        assert_eq!(parse_cli(&args(&["version"])).unwrap().command, CliCommand::Version);
        let p = parse_cli(&args(&["vault", "--vault", "D:\\v", "--json"])).unwrap();
        assert_eq!(p.command, CliCommand::Vault);
        assert_eq!(p.vault.as_deref(), Some("D:\\v"));
        assert!(p.json);
        let p = parse_cli(&args(&["--vault=D:\\v", "list"])).unwrap();
        assert_eq!(p.vault.as_deref(), Some("D:\\v"));
        assert_eq!(p.command, CliCommand::List { folder: None, limit: 50 });
    }

    #[test]
    fn parse_subcommands_and_flags() {
        assert_eq!(
            parse_cli(&args(&["search", "增量", "同步", "--limit", "5"])).unwrap().command,
            CliCommand::Search { query: "增量 同步".into(), limit: 5 }
        );
        assert_eq!(
            parse_cli(&args(&["list", "--folder", "笔记", "--limit=3"])).unwrap().command,
            CliCommand::List { folder: Some("笔记".into()), limit: 3 }
        );
        assert_eq!(
            parse_cli(&args(&["read", "笔记/读书.md", "--max-chars", "10"])).unwrap().command,
            CliCommand::Read { path: "笔记/读书.md".into(), max_chars: 10 }
        );
        assert_eq!(parse_cli(&args(&["tags"])).unwrap().command, CliCommand::Tags { limit: 50 });
        assert_eq!(
            parse_cli(&args(&["new", "MCP", "新建", "--content", "# 标题"])).unwrap().command,
            CliCommand::New { title: "MCP 新建".into(), content: "# 标题".into() }
        );
        assert_eq!(
            parse_cli(&args(&["write", "a.md", "--content", "x", "--append"])).unwrap().command,
            CliCommand::Write { path: "a.md".into(), content: "x".into(), append: true }
        );
        assert_eq!(parse_cli(&args(&["doctor"])).unwrap().command, CliCommand::Doctor);
        assert_eq!(parse_cli(&args(&["mcp"])).unwrap().command, CliCommand::Mcp { write: false });
        assert_eq!(parse_cli(&args(&["mcp", "--write"])).unwrap().command, CliCommand::Mcp { write: true });
        // 上限钳制
        assert_eq!(parse_cli(&args(&["search", "x", "--limit", "999"])).unwrap().command, CliCommand::Search { query: "x".into(), limit: 50 });
        assert_eq!(parse_cli(&args(&["list", "--limit", "999"])).unwrap().command, CliCommand::List { folder: None, limit: 200 });
    }

    #[test]
    fn parse_errors_are_usage_errors() {
        assert!(parse_cli(&args(&["nope"])).unwrap_err().contains("未知命令"));
        assert!(parse_cli(&args(&["search"])).unwrap_err().contains("需要关键字"));
        assert!(parse_cli(&args(&["read"])).unwrap_err().contains("需要笔记路径"));
        assert!(parse_cli(&args(&["write", "a.md"])).unwrap_err().contains("--content"));
        assert!(parse_cli(&args(&["new"])).unwrap_err().contains("需要标题"));
        assert!(parse_cli(&args(&["list", "--limit", "abc"])).unwrap_err().contains("非负整数"));
        assert!(parse_cli(&args(&["list", "--bogus"])).unwrap_err().contains("未知选项"));
        assert!(parse_cli(&args(&["list", "--vault"])).unwrap_err().contains("需要一个路径"));
        assert_eq!(run_cli_with_args(&args(&["nope"])), EXIT_USAGE);
    }

    #[test]
    fn execute_read_commands_against_vault() {
        let vault = temp_vault("read");
        let v = vault.to_string_lossy().to_string();
        let out = execute_cli(&parse_cli(&args(&["vault", "--vault", &v])).unwrap()).unwrap();
        assert!(out.text.contains("笔记：2 篇"), "{}", out.text);
        assert_eq!(out.json["noteCount"], 2);
        let out = execute_cli(&parse_cli(&args(&["list", "--vault", &v])).unwrap()).unwrap();
        assert!(out.text.contains("会议纪要.md"));
        assert!(out.text.contains("笔记/读书.md"));
        let out = execute_cli(&parse_cli(&args(&["list", "--vault", &v, "--folder", "笔记"])).unwrap()).unwrap();
        assert_eq!(out.json["notes"].as_array().unwrap().len(), 1);
        let out = execute_cli(&parse_cli(&args(&["search", "增量同步", "--vault", &v])).unwrap()).unwrap();
        assert!(out.text.contains("会议纪要.md:5"), "{}", out.text);
        assert_eq!(out.json["hits"][0]["path"], "会议纪要.md");
        let out = execute_cli(&parse_cli(&args(&["read", "笔记/读书.md", "--vault", &v])).unwrap()).unwrap();
        assert!(out.text.contains("深度工作的四步法"));
        assert_eq!(out.json["title"], "读书");
        let out = execute_cli(&parse_cli(&args(&["tags", "--vault", &v])).unwrap()).unwrap();
        assert!(out.text.contains("#读书 ×1"));
        assert!(out.text.contains("#专注 ×1"));
        let out = execute_cli(&parse_cli(&args(&["doctor", "--vault", &v])).unwrap()).unwrap();
        assert!(out.text.contains("kn-cli"));
        assert_eq!(out.json["toolsCount"], 8);
        assert_eq!(out.json["protocolVersion"], "2025-03-26");
        let _ = std::fs::remove_dir_all(&vault);
    }

    #[test]
    fn execute_write_commands_and_path_safety() {
        let vault = temp_vault("write");
        let v = vault.to_string_lossy().to_string();
        let out = execute_cli(&parse_cli(&args(&["new", "CLI 新建", "--content", "# CLI 新建\n\n第一行。", "--vault", &v])).unwrap()).unwrap();
        assert_eq!(out.json["path"], "CLI 新建.md");
        assert!(vault.join("CLI 新建.md").exists());
        let out = execute_cli(&parse_cli(&args(&["write", "CLI 新建.md", "--content", "第二行。", "--append", "--vault", &v])).unwrap()).unwrap();
        assert_eq!(out.json["mode"], "append");
        let text = std::fs::read_to_string(vault.join("CLI 新建.md")).unwrap();
        assert!(text.contains("第一行。") && text.contains("第二行。"));
        let out = execute_cli(&parse_cli(&args(&["write", "CLI 新建.md", "--content", "覆盖", "--vault", &v])).unwrap()).unwrap();
        assert_eq!(out.json["mode"], "overwrite");
        assert_eq!(std::fs::read_to_string(vault.join("CLI 新建.md")).unwrap(), "覆盖");
        // 路径穿越 / 隐藏目录被拒（运行错误）
        let err = execute_cli(&parse_cli(&args(&["write", "../escape.md", "--content", "x", "--vault", &v])).unwrap()).unwrap_err();
        assert!(err.contains(".."), "{err}");
        assert!(!vault.parent().unwrap().join("escape.md").exists());
        let err = execute_cli(&parse_cli(&args(&["write", ".kn/x.md", "--content", "x", "--vault", &v])).unwrap()).unwrap_err();
        assert!(err.contains("隐藏项"), "{err}");
        let _ = std::fs::remove_dir_all(&vault);
    }

    #[test]
    fn missing_vault_is_runtime_error() {
        let missing = std::env::temp_dir().join(format!("kn-cli-missing-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&missing);
        let err = execute_cli(&parse_cli(&args(&["vault", "--vault", &missing.to_string_lossy()])).unwrap()).unwrap_err();
        assert!(err.contains("库目录不存在"), "{err}");
        assert_eq!(run_cli_with_args(&args(&["vault", "--vault", &missing.to_string_lossy()])), EXIT_ERR);
    }

    #[test]
    fn stdio_mcp_reuses_tool_engine() {
        let vault = temp_vault("stdio");
        let init = handle_stdio_line(&vault, r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}"#, false).unwrap();
        let init_json: Value = serde_json::from_str(&init).unwrap();
        assert_eq!(init_json["result"]["serverInfo"]["name"], "kn-cli");
        assert_eq!(init_json["result"]["protocolVersion"], "2025-03-26");
        let list_read: Value = serde_json::from_str(&handle_stdio_line(&vault, r#"{"jsonrpc":"2.0","id":2,"method":"tools/list"}"#, false).unwrap()).unwrap();
        assert_eq!(list_read["result"]["tools"].as_array().unwrap().len(), 5);
        let list_write: Value = serde_json::from_str(&handle_stdio_line(&vault, r#"{"jsonrpc":"2.0","id":3,"method":"tools/list"}"#, true).unwrap()).unwrap();
        assert_eq!(list_write["result"]["tools"].as_array().unwrap().len(), 8);
        let call: Value = serde_json::from_str(&handle_stdio_line(&vault, r#"{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"kn_search_notes","arguments":{"query":"增量同步"}}}"#, false).unwrap()).unwrap();
        assert_eq!(call["result"]["structuredContent"]["hits"][0]["path"], "会议纪要.md");
        let denied: Value = serde_json::from_str(&handle_stdio_line(&vault, r#"{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"kn_write_note","arguments":{"path":"x.md","content":"x"}}}"#, false).unwrap()).unwrap();
        assert_eq!(denied["result"]["isError"], true);
        assert!(!vault.join("x.md").exists());
        // 通知不回；解析失败回 -32700
        assert!(handle_stdio_line(&vault, r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#, false).is_none());
        let bad: Value = serde_json::from_str(&handle_stdio_line(&vault, "not json", false).unwrap()).unwrap();
        assert_eq!(bad["error"]["code"], -32700);
        let _ = std::fs::remove_dir_all(&vault);
    }
}
