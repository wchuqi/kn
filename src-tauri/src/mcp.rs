//! 内嵌本机 MCP Server（PLAN §147，Sip 路线图 P6「AI 创作与同步」第五项）。
//!
//! 在 `127.0.0.1:41938`（被占用时退回临时端口）起一个只监听回环的 HTTP 服务，实现
//! MCP 2025-03-26 的 Streamable HTTP JSON-RPC 2.0 子集：`initialize` / `ping` /
//! `tools/list` / `tools/call` / `resources/list` / `resources/read` / `prompts/list` /
//! `prompts/get`，让 Claude Code / Codex / Cursor 等本机工具直接检索与整理 KN 当前库的笔记。
//!
//! 来源与边界：
//! - 协议形状（JSON-RPC 方法分派、`initialize` 的 capabilities / serverInfo / instructions、
//!   `tools/call` 的 `content` + `structuredContent` + `isError`、`resources/read` 的
//!   `contents`、`prompts/get` 的 `messages`、读写令牌分离、`/health`、`OPTIONS` 预检、
//!   `notifications/*` 回 202、`GET /mcp` 回 405）**改写自 Sip** `ext/sip-native/src/mcp_server.rs:204-531`
//!   与 `mcp_http.rs:282-479`（Sip 为 AGPL-3.0；KN 只自用、不对外分发，见 `third_party/sip/README.md`）。
//! - Sip 的 MCP 背后是 SQLite 七大数据域与 100+ 能力（`mcp_handlers.rs` / `mcp_omni.rs` /
//!   `capabilities`），KN 不搬这些；KN 的工具只面向当前库的 Markdown 笔记：列笔记、搜笔记、
//!   读笔记、列标签、写 / 新建 / 追加笔记，外加 3 个资源与 2 个提示词。
//! - Sip 用 hyper + tokio 的 HTTP/1 服务；KN 不新增依赖，用标准库 `TcpListener` 起后台线程，
//!   每个连接一个线程，`Connection: close` 短连接。只监听 `127.0.0.1`，不暴露到局域网。
//! - 令牌：`mcp-tokens.json` 存在配置目录（`KN_CONFIG_DIR` 或应用配置目录），首次启动生成
//!   `kn_rw_…`（读写）与 `kn_ro_…`（只读）两条；只读令牌调写工具会被拒绝（`isError: true`）。
//!   同时写 `mcp-server.json` 发现文件（url + 两条 Authorization），停止时删除。
//! - 不搬 Sip 的浏览器扩展 auto-pair、网页剪藏 `/api/clip/`、X 书签同步与 `rearview` 遥测。
use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::State;

pub const MCP_PREFERRED_PORT: u16 = 41938;
pub const MCP_PROTOCOL_VERSION: &str = "2025-03-26";
const MCP_MAX_BODY: usize = 8 * 1024 * 1024;
const MCP_MAX_HEADER: usize = 64 * 1024;
const MCP_READ_TIMEOUT: Duration = Duration::from_secs(30);
const MCP_MAX_NOTE_BYTES: u64 = 2 * 1024 * 1024;
const WRITE_TOOLS: &[&str] = &["kn_write_note", "kn_create_note", "kn_append_note"];

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PersistedTokens {
    write_token: String,
    read_token: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum AuthScope {
    ReadOnly,
    ReadWrite,
}

/// 给界面与验收读的状态（camelCase 与前端 bridge 一致）。
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpStatus {
    pub running: bool,
    pub port: u16,
    pub endpoint_url: String,
    pub token: String,
    pub read_only_token: String,
    pub vault: Option<String>,
    pub config_file: String,
    pub protocol_version: String,
    pub tools: Vec<Value>,
    pub tools_count: usize,
}

struct Running {
    port: u16,
    endpoint_url: String,
    write_token: String,
    read_token: String,
    vault: Arc<Mutex<Option<String>>>,
    stop: Arc<AtomicBool>,
    config_file: String,
}

/// Tauri 管理的 MCP 状态：同一时刻只跑一个服务。
pub struct McpState {
    running: Mutex<Option<Running>>,
}

impl McpState {
    pub fn new() -> Self {
        Self {
            running: Mutex::new(None),
        }
    }
}

impl Default for McpState {
    fn default() -> Self {
        Self::new()
    }
}

/* ── 令牌与发现文件 ─────────────────────────────────────────── */

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    let mut out = String::with_capacity(digest.len() * 2);
    for b in digest {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

fn generate_token(prefix: &str, salt: &str) -> String {
    let mut seed = Vec::with_capacity(96);
    seed.extend_from_slice(prefix.as_bytes());
    seed.extend_from_slice(salt.as_bytes());
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(1);
    seed.extend_from_slice(&nanos.to_le_bytes());
    seed.extend_from_slice(&std::process::id().to_le_bytes());
    let stack_addr = (&seed as *const Vec<u8>) as usize;
    seed.extend_from_slice(&stack_addr.to_le_bytes());
    let hex = sha256_hex(&seed);
    format!("{prefix}_{}", &hex[..40])
}

fn load_or_create_tokens(dir: &Path) -> PersistedTokens {
    let path = dir.join("mcp-tokens.json");
    if let Ok(raw) = std::fs::read_to_string(&path) {
        if let Ok(parsed) = serde_json::from_str::<PersistedTokens>(&raw) {
            if !parsed.write_token.trim().is_empty() && !parsed.read_token.trim().is_empty() {
                return parsed;
            }
        }
    }
    let tokens = PersistedTokens {
        write_token: generate_token("kn_rw", "write"),
        read_token: generate_token("kn_ro", "read"),
    };
    if let Ok(raw) = serde_json::to_string_pretty(&tokens) {
        let _ = std::fs::write(&path, raw);
    }
    tokens
}

fn discovery_path(dir: &Path) -> PathBuf {
    dir.join("mcp-server.json")
}

fn write_discovery(dir: &Path, port: u16, tokens: &PersistedTokens, vault: Option<&str>) {
    let cfg = json!({
        "name": "kn",
        "transport": "streamable-http",
        "url": format!("http://127.0.0.1:{port}/mcp"),
        "authorization": format!("Bearer {}", tokens.write_token),
        "readOnlyAuthorization": format!("Bearer {}", tokens.read_token),
        "protocolVersion": MCP_PROTOCOL_VERSION,
        "vault": vault,
    });
    if let Ok(raw) = serde_json::to_string_pretty(&cfg) {
        let _ = std::fs::write(discovery_path(dir), raw);
    }
}

/* ── 工具 / 资源 / 提示词定义 ───────────────────────────────── */

fn is_write_tool(name: &str) -> bool {
    WRITE_TOOLS.contains(&name)
}

fn tool_defs() -> Vec<Value> {
    vec![
        json!({
            "name": "kn_vault_info",
            "description": "查看当前打开的 KN 库：路径、可同步的 Markdown 笔记数、总字节数。",
            "inputSchema": { "type": "object", "properties": {}, "required": [] }
        }),
        json!({
            "name": "kn_list_notes",
            "description": "列出当前库里的 Markdown 笔记（按修改时间倒序），可按文件夹前缀过滤。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "folder": { "type": "string", "description": "可选：只列这个文件夹（相对库根的路径）下的笔记" },
                    "limit": { "type": "integer", "description": "最多返回多少条（默认 50，最多 200）" }
                },
                "required": []
            }
        }),
        json!({
            "name": "kn_search_notes",
            "description": "在当前库里按关键字搜索笔记（标题与正文，忽略大小写），返回命中的路径、行号、片段与得分。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string", "description": "要搜索的关键字" },
                    "limit": { "type": "integer", "description": "最多返回多少条（默认 10，最多 50）" }
                },
                "required": ["query"]
            }
        }),
        json!({
            "name": "kn_read_note",
            "description": "读取当前库里一篇笔记的 Markdown 正文（可限制返回的字符数）。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "相对库根的笔记路径，例如 笔记/读书.md" },
                    "maxChars": { "type": "integer", "description": "最多返回多少字符（默认 20000，最多 200000）" }
                },
                "required": ["path"]
            }
        }),
        json!({
            "name": "kn_list_tags",
            "description": "统计当前库里的标签：frontmatter 的 tags 与正文里的 #标签，按出现次数倒序。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "limit": { "type": "integer", "description": "最多返回多少个标签（默认 50，最多 200）" }
                },
                "required": []
            }
        }),
        json!({
            "name": "kn_write_note",
            "description": "写入当前库里的一篇 Markdown 笔记（覆盖或追加）。需要读写令牌。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "相对库根的 .md 路径" },
                    "content": { "type": "string", "description": "要写入的 Markdown 内容" },
                    "mode": { "type": "string", "enum": ["overwrite", "append"], "description": "overwrite（默认）或 append" }
                },
                "required": ["path", "content"]
            }
        }),
        json!({
            "name": "kn_create_note",
            "description": "在当前库根新建一篇 Markdown 笔记（同名已存在时自动加 -2 / -3 后缀）。需要读写令牌。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "title": { "type": "string", "description": "笔记标题（用作文件名；也可直接给 path）" },
                    "path": { "type": "string", "description": "可选：相对库根的 .md 路径" },
                    "content": { "type": "string", "description": "初始内容（可选）" }
                },
                "required": []
            }
        }),
        json!({
            "name": "kn_append_note",
            "description": "在一篇笔记末尾追加内容（不存在则新建）。需要读写令牌。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "相对库根的 .md 路径" },
                    "content": { "type": "string", "description": "要追加的 Markdown 内容" }
                },
                "required": ["path", "content"]
            }
        }),
    ]
}

/// 按令牌权限过滤后的工具清单（只读令牌看不到写工具）。
pub fn mcp_tools_schema(allow_write: bool) -> Vec<Value> {
    tool_defs()
        .into_iter()
        .filter(|tool| {
            let name = tool.get("name").and_then(Value::as_str).unwrap_or("");
            allow_write || !is_write_tool(name)
        })
        .collect()
}

fn resources_list() -> Value {
    json!([
        {
            "uri": "kn://vault/info",
            "name": "KN 当前库信息",
            "description": "当前打开的库路径、笔记数量与总字节数",
            "mimeType": "application/json"
        },
        {
            "uri": "kn://notes/recent",
            "name": "最近修改的笔记",
            "description": "当前库里最近修改的 20 篇 Markdown 笔记",
            "mimeType": "application/json"
        },
        {
            "uri": "kn://notes/tags",
            "name": "标签统计",
            "description": "当前库里的标签及出现次数（最多 50 个）",
            "mimeType": "application/json"
        }
    ])
}

fn prompts_list() -> Value {
    json!([
        {
            "name": "summarize_note",
            "description": "读取一篇笔记并输出中文摘要、要点与追问",
            "arguments": [
                { "name": "path", "description": "相对库根的笔记路径", "required": true }
            ]
        },
        {
            "name": "weekly_review",
            "description": "浏览最近的笔记并生成一份本周知识复盘",
            "arguments": []
        }
    ])
}

fn get_prompt(name: &str, args: &Value) -> Result<Value, String> {
    let text = match name.trim() {
        "summarize_note" => {
            let path = args.get("path").and_then(Value::as_str).unwrap_or("").trim();
            if path.is_empty() {
                return Err("缺少参数 path".into());
            }
            format!(
                "请调用 kn_read_note(path=\"{path}\") 读取这篇笔记，然后用中文给出：一句话主旨、3–5 条要点、值得继续追问的 2 个问题。"
            )
        }
        "weekly_review" => "请先调用 kn_list_notes(limit=20) 看看最近的笔记，再挑 3–5 篇用 kn_read_note 读一遍，输出一份本周知识复盘：主题聚类、关键结论、下一步行动。".to_string(),
        other => return Err(format!("Unknown prompt: {other}")),
    };
    Ok(json!({
        "description": name,
        "messages": [{
            "role": "user",
            "content": { "type": "text", "text": text }
        }]
    }))
}

/* ── 笔记工具实现 ───────────────────────────────────────────── */

fn arg_str<'a>(args: &'a Value, key: &str) -> Option<&'a str> {
    args.get(key).and_then(Value::as_str)
}

fn arg_usize(args: &Value, key: &str, default: usize, max: usize) -> usize {
    args.get(key)
        .and_then(Value::as_u64)
        .map(|v| (v as usize).min(max))
        .unwrap_or(default)
}

fn has_markdown_ext(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".md") || lower.ends_with(".markdown")
}

/// 相对库根的笔记路径：`/` 分隔、拒绝 `..` / 绝对路径 / 盘符 / 隐藏项 / 依赖目录，只收 `.md` / `.markdown`。
fn safe_note_rel(raw: &str) -> Result<String, String> {
    let cleaned = raw.trim().replace('\\', "/");
    if cleaned.is_empty() {
        return Err("路径不能为空".into());
    }
    if cleaned.starts_with('/') || cleaned.contains(':') {
        return Err(format!("路径必须是相对库根的路径：{raw}"));
    }
    let mut segs: Vec<&str> = Vec::new();
    for seg in cleaned.split('/') {
        let seg = seg.trim();
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            return Err(format!("路径不能包含 ..：{raw}"));
        }
        if seg.starts_with('.') || crate::is_ignored_dir_name(seg) {
            return Err(format!("不能访问隐藏项或依赖目录：{raw}"));
        }
        if seg.chars().any(|c| c.is_control()) {
            return Err(format!("路径包含控制字符：{raw}"));
        }
        segs.push(seg);
    }
    let Some(last) = segs.last().copied() else {
        return Err("路径不能为空".into());
    };
    if !has_markdown_ext(last) {
        return Err(format!("只支持 .md / .markdown 笔记：{raw}"));
    }
    Ok(segs.join("/"))
}

fn note_path(root: &Path, rel: &str) -> PathBuf {
    root.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR))
}

fn walk_notes(root: &Path) -> Vec<PathBuf> {
    fn walk(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
        if depth > 16 {
            return;
        }
        let Ok(rd) = std::fs::read_dir(dir) else { return };
        for entry in rd.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') || crate::is_ignored_dir_name(&name) {
                continue;
            }
            let path = entry.path();
            let Ok(ft) = entry.file_type() else { continue };
            if ft.is_dir() {
                walk(&path, depth + 1, out);
            } else if ft.is_file() && has_markdown_ext(&name) {
                out.push(path);
            }
        }
    }
    let mut out = Vec::new();
    walk(root, 0, &mut out);
    out.sort();
    out
}

fn rel_of(root: &Path, path: &Path) -> String {
    path.strip_prefix(root)
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_else(|_| path.to_string_lossy().replace('\\', "/"))
}

fn note_title(path: &Path, content: &str) -> String {
    for line in content.lines().take(40) {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("# ") {
            let title = rest.trim();
            if !title.is_empty() {
                return title.to_string();
            }
        }
    }
    path.file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "未命名笔记".into())
}

fn mtime_ms(meta: &std::fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn require_vault(vault: Option<&str>) -> Result<PathBuf, String> {
    let Some(vault) = vault else {
        return Err("还没有打开库：请先在 KN 里打开一个库".into());
    };
    let root = PathBuf::from(vault);
    if !root.is_dir() {
        return Err(format!("库目录不存在：{vault}"));
    }
    Ok(root)
}

fn vault_info(root: &Path) -> Value {
    let mut count = 0usize;
    let mut bytes = 0u64;
    for path in walk_notes(root) {
        if let Ok(meta) = std::fs::metadata(&path) {
            count += 1;
            bytes += meta.len();
        }
    }
    json!({
        "vault": root.to_string_lossy(),
        "noteCount": count,
        "totalBytes": bytes,
    })
}

fn list_notes(root: &Path, folder: Option<&str>, limit: usize) -> Value {
    let prefix = folder
        .map(|f| f.trim().trim_matches('/').replace('\\', "/"))
        .filter(|f| !f.is_empty());
    let mut rows: Vec<(i64, String, String, u64)> = Vec::new();
    for path in walk_notes(root) {
        let rel = rel_of(root, &path);
        if let Some(prefix) = &prefix {
            if rel != *prefix && !rel.starts_with(&format!("{prefix}/")) {
                continue;
            }
        }
        let Ok(meta) = std::fs::metadata(&path) else { continue };
        let title = std::fs::read_to_string(&path)
            .map(|content| note_title(&path, &content))
            .unwrap_or_else(|_| {
                path.file_stem()
                    .map(|s| s.to_string_lossy().into_owned())
                    .unwrap_or_default()
            });
        rows.push((mtime_ms(&meta), rel, title, meta.len()));
    }
    rows.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    let total = rows.len();
    let notes: Vec<Value> = rows
        .into_iter()
        .take(limit)
        .map(|(mtime, path, title, size)| {
            json!({ "path": path, "title": title, "mtimeMs": mtime, "size": size })
        })
        .collect();
    json!({ "vault": root.to_string_lossy(), "total": total, "count": notes.len(), "notes": notes })
}

fn search_notes(root: &Path, query: &str, limit: usize) -> Value {
    let needle = query.trim().to_lowercase();
    if needle.is_empty() {
        return json!({ "query": query, "count": 0, "hits": [] });
    }
    let mut hits: Vec<(i64, String, String, usize, String)> = Vec::new();
    for path in walk_notes(root) {
        let Ok(meta) = std::fs::metadata(&path) else { continue };
        if meta.len() > MCP_MAX_NOTE_BYTES {
            continue;
        }
        let Ok(content) = std::fs::read_to_string(&path) else { continue };
        let rel = rel_of(root, &path);
        let title = note_title(&path, &content);
        let title_match = title.to_lowercase().contains(&needle);
        let mut content_matches = 0usize;
        let mut first_line = 0usize;
        let mut first_snippet = String::new();
        for (idx, line) in content.lines().enumerate() {
            let lower = line.to_lowercase();
            let mut from = 0usize;
            while let Some(pos) = lower[from..].find(&needle) {
                content_matches += 1;
                if first_line == 0 {
                    first_line = idx + 1;
                    let trimmed = line.trim();
                    let chars: Vec<char> = trimmed.chars().collect();
                    let snippet: String = chars.iter().take(160).collect();
                    first_snippet = if chars.len() > 160 { format!("{snippet}…") } else { snippet };
                }
                from += pos + needle.len().max(1);
                if from >= lower.len() {
                    break;
                }
            }
        }
        if !title_match && content_matches == 0 {
            continue;
        }
        let path_match = rel.to_lowercase().contains(&needle);
        let score = (if title_match { 10 } else { 0 })
            + (if path_match { 3 } else { 0 })
            + content_matches.min(20) as i64;
        hits.push((score, rel, title, first_line, first_snippet));
    }
    hits.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    let total = hits.len();
    let rows: Vec<Value> = hits
        .into_iter()
        .take(limit)
        .map(|(score, path, title, line, snippet)| {
            json!({ "path": path, "title": title, "line": line, "snippet": snippet, "score": score })
        })
        .collect();
    json!({ "query": query, "total": total, "count": rows.len(), "hits": rows })
}

fn read_note(root: &Path, rel_raw: &str, max_chars: usize) -> Result<Value, String> {
    let rel = safe_note_rel(rel_raw)?;
    let path = note_path(root, &rel);
    let meta = std::fs::symlink_metadata(&path).map_err(|e| format!("读取笔记失败 {rel}：{e}"))?;
    if !meta.is_file() {
        return Err(format!("不是普通文件：{rel}"));
    }
    let content = std::fs::read_to_string(&path).map_err(|e| format!("读取笔记失败 {rel}：{e}"))?;
    let title = note_title(&path, &content);
    let chars: Vec<char> = content.chars().collect();
    let truncated = chars.len() > max_chars;
    let body: String = chars.into_iter().take(max_chars).collect();
    Ok(json!({
        "path": rel,
        "title": title,
        "content": body,
        "truncated": truncated,
        "size": meta.len(),
    }))
}

fn list_tags(root: &Path, limit: usize) -> Value {
    let mut counts: BTreeMap<String, usize> = BTreeMap::new();
    let inline = regex::Regex::new(r"(?:^|[\s(（])#([\p{L}\p{N}_\-/]{1,40})").ok();
    let mut scanned = 0usize;
    for path in walk_notes(root) {
        if scanned >= 1000 {
            break;
        }
        let Ok(meta) = std::fs::metadata(&path) else { continue };
        if meta.len() > MCP_MAX_NOTE_BYTES {
            continue;
        }
        let Ok(content) = std::fs::read_to_string(&path) else { continue };
        scanned += 1;
        // frontmatter 的 tags: [a, b] / tags: a, b
        let mut lines = content.lines();
        if lines.next().map(|l| l.trim()) == Some("---") {
            for line in lines {
                let trimmed = line.trim();
                if trimmed == "---" {
                    break;
                }
                if let Some(rest) = trimmed.strip_prefix("tags:") {
                    let rest = rest.trim().trim_start_matches('[').trim_end_matches(']');
                    for tag in rest.split([',', ' ']) {
                        let tag = tag.trim().trim_start_matches('#').trim_matches('"').trim_matches('\'');
                        if !tag.is_empty() {
                            *counts.entry(tag.to_string()).or_insert(0) += 1;
                        }
                    }
                }
            }
        }
        if let Some(re) = &inline {
            for cap in re.captures_iter(&content) {
                if let Some(tag) = cap.get(1) {
                    *counts.entry(tag.as_str().to_string()).or_insert(0) += 1;
                }
            }
        }
    }
    let mut rows: Vec<(String, usize)> = counts.into_iter().collect();
    rows.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    let total = rows.len();
    let tags: Vec<Value> = rows
        .into_iter()
        .take(limit)
        .map(|(tag, count)| json!({ "tag": tag, "count": count }))
        .collect();
    json!({ "total": total, "count": tags.len(), "tags": tags })
}

fn write_note(root: &Path, rel_raw: &str, content: &str, mode: &str) -> Result<Value, String> {
    let rel = safe_note_rel(rel_raw)?;
    let path = note_path(root, &rel);
    let existed = path.exists();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("无法创建目录：{e}"))?;
    }
    let final_content = if mode == "append" && existed {
        let mut existing = std::fs::read_to_string(&path).map_err(|e| format!("读取笔记失败 {rel}：{e}"))?;
        if !existing.is_empty() && !existing.ends_with('\n') {
            existing.push('\n');
        }
        existing.push_str(content);
        existing
    } else {
        content.to_string()
    };
    std::fs::write(&path, final_content.as_bytes()).map_err(|e| format!("写入笔记失败 {rel}：{e}"))?;
    Ok(json!({
        "path": rel,
        "bytes": final_content.len(),
        "mode": if mode == "append" { "append" } else { "overwrite" },
        "created": !existed,
    }))
}

fn sanitize_title(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .map(|c| if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || c.is_control() { '-' } else { c })
        .collect();
    let cleaned = cleaned.trim().trim_matches('.').trim();
    if cleaned.is_empty() {
        "未命名笔记".into()
    } else {
        cleaned.chars().take(80).collect()
    }
}

fn create_note(root: &Path, args: &Value) -> Result<Value, String> {
    let content = arg_str(args, "content").unwrap_or("");
    let rel = if let Some(raw) = arg_str(args, "path").filter(|s| !s.trim().is_empty()) {
        safe_note_rel(raw)?
    } else {
        let title = arg_str(args, "title").unwrap_or("");
        let base = sanitize_title(title);
        let base = if has_markdown_ext(&base) { base } else { format!("{base}.md") };
        let mut candidate = base.clone();
        let mut n = 2;
        while note_path(root, &candidate).exists() && n < 1000 {
            let stem = base.rsplit_once('.').map(|(s, _)| s).unwrap_or(&base);
            let ext = base.rsplit_once('.').map(|(_, e)| e).unwrap_or("md");
            candidate = format!("{stem}-{n}.{ext}");
            n += 1;
        }
        safe_note_rel(&candidate)?
    };
    let path = note_path(root, &rel);
    if path.exists() {
        return Err(format!("笔记已存在：{rel}"));
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("无法创建目录：{e}"))?;
    }
    std::fs::write(&path, content.as_bytes()).map_err(|e| format!("新建笔记失败 {rel}：{e}"))?;
    Ok(json!({ "path": rel, "bytes": content.len(), "created": true }))
}

fn execute_tool(vault: Option<&str>, name: &str, args: &Value, allow_write: bool) -> Result<Value, String> {
    if is_write_tool(name) && !allow_write {
        return Err(format!("需要读写令牌（read-write token）才能调用 {name}"));
    }
    let root = require_vault(vault)?;
    match name {
        "kn_vault_info" => Ok(vault_info(&root)),
        "kn_list_notes" => Ok(list_notes(
            &root,
            arg_str(args, "folder"),
            arg_usize(args, "limit", 50, 200),
        )),
        "kn_search_notes" => {
            let query = arg_str(args, "query").unwrap_or("");
            if query.trim().is_empty() {
                return Err("缺少参数 query".into());
            }
            Ok(search_notes(&root, query, arg_usize(args, "limit", 10, 50)))
        }
        "kn_read_note" => {
            let path = arg_str(args, "path").unwrap_or("");
            if path.trim().is_empty() {
                return Err("缺少参数 path".into());
            }
            read_note(&root, path, arg_usize(args, "maxChars", 20_000, 200_000))
        }
        "kn_list_tags" => Ok(list_tags(&root, arg_usize(args, "limit", 50, 200))),
        "kn_write_note" => {
            let path = arg_str(args, "path").unwrap_or("");
            let content = arg_str(args, "content").unwrap_or("");
            let mode = arg_str(args, "mode").unwrap_or("overwrite");
            write_note(&root, path, content, mode)
        }
        "kn_create_note" => create_note(&root, args),
        "kn_append_note" => {
            let path = arg_str(args, "path").unwrap_or("");
            let content = arg_str(args, "content").unwrap_or("");
            write_note(&root, path, content, "append")
        }
        other => Err(format!("Unknown tool: {other}")),
    }
}

fn read_resource(vault: Option<&str>, uri: &str) -> Result<(&'static str, String), String> {
    let root = require_vault(vault)?;
    match uri.trim() {
        "kn://vault/info" => Ok(("application/json", serde_json::to_string_pretty(&vault_info(&root)).unwrap_or_default())),
        "kn://notes/recent" => Ok(("application/json", serde_json::to_string_pretty(&list_notes(&root, None, 20)).unwrap_or_default())),
        "kn://notes/tags" => Ok(("application/json", serde_json::to_string_pretty(&list_tags(&root, 50)).unwrap_or_default())),
        other => Err(format!("Unknown resource URI: {other}")),
    }
}

/* ── JSON-RPC 分派（改写自 Sip mcp_server.rs:212-314） ───────── */

fn instructions() -> String {
    "KN 是本地优先的 Markdown 知识库。可用工具：kn_vault_info 看当前库；kn_list_notes 列笔记；kn_search_notes 按关键字搜标题与正文；kn_read_note 读一篇笔记；kn_list_tags 看标签统计；kn_write_note / kn_create_note / kn_append_note 写笔记（需要读写令牌）。资源：kn://vault/info、kn://notes/recent、kn://notes/tags。提示词：summarize_note、weekly_review。".to_string()
}

/// 处理一条 JSON-RPC 请求（纯函数，单测直接喂）。
pub fn handle_jsonrpc(vault: Option<&str>, req: &Value, allow_write: bool) -> Value {
    let id = req.get("id").cloned().unwrap_or(Value::Null);
    let method = req.get("method").and_then(Value::as_str).unwrap_or("");
    let params = req.get("params").cloned().unwrap_or_else(|| json!({}));
    match method {
        "initialize" => json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": {
                "protocolVersion": MCP_PROTOCOL_VERSION,
                "capabilities": {
                    "tools": { "listChanged": false },
                    "resources": { "subscribe": false, "listChanged": false },
                    "prompts": { "listChanged": false }
                },
                "serverInfo": { "name": "kn-mcp", "version": env!("CARGO_PKG_VERSION") },
                "instructions": instructions()
            }
        }),
        "notifications/initialized" => json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
        "ping" => json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
        "tools/list" => json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": { "tools": mcp_tools_schema(allow_write) }
        }),
        "resources/list" => json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": { "resources": resources_list() }
        }),
        "resources/read" => {
            let uri = params.get("uri").and_then(Value::as_str).unwrap_or("");
            match read_resource(vault, uri) {
                Ok((mime, text)) => json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": { "contents": [{ "uri": uri, "mimeType": mime, "text": text }] }
                }),
                Err(e) => json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "error": { "code": -32002, "message": format!("Resource error: {e}") }
                }),
            }
        }
        "prompts/list" => json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": { "prompts": prompts_list() }
        }),
        "prompts/get" => {
            let name = params.get("name").and_then(Value::as_str).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            match get_prompt(name, &args) {
                Ok(res) => json!({ "jsonrpc": "2.0", "id": id, "result": res }),
                Err(e) => json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "error": { "code": -32602, "message": format!("{e}") }
                }),
            }
        }
        "tools/call" => {
            let name = params.get("name").and_then(Value::as_str).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            match execute_tool(vault, name, &args, allow_write) {
                Ok(data) => {
                    let text = serde_json::to_string_pretty(&data).unwrap_or_else(|_| "{}".into());
                    json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": {
                            "content": [{ "type": "text", "text": text }],
                            "structuredContent": data,
                            "isError": false
                        }
                    })
                }
                Err(e) => json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": {
                        "content": [{ "type": "text", "text": format!("Error: {e}") }],
                        "isError": true
                    }
                }),
            }
        }
        _ => json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": { "code": -32601, "message": format!("Method not found: {method}") }
        }),
    }
}

/* ── HTTP 传输（标准库 TcpListener，改写自 Sip mcp_http.rs 的路由与鉴权） ── */

fn resolve_auth_scope(auth_header: &str, query_token: &str, write_token: &str, read_token: &str) -> Option<AuthScope> {
    let bearer = auth_header.strip_prefix("Bearer ").map(str::trim).unwrap_or("");
    let candidate = if !bearer.is_empty() { bearer } else { query_token };
    if candidate.is_empty() {
        return None;
    }
    if candidate == write_token {
        Some(AuthScope::ReadWrite)
    } else if candidate == read_token {
        Some(AuthScope::ReadOnly)
    } else {
        None
    }
}

fn query_param(target: &str, key: &str) -> String {
    let prefix = format!("{key}=");
    target
        .split_once('?')
        .and_then(|(_, q)| q.split('&').find_map(|p| p.strip_prefix(&prefix)))
        .map(|v| {
            percent_encoding::percent_decode_str(v)
                .decode_utf8()
                .map(|s| s.into_owned())
                .unwrap_or_else(|_| v.to_string())
        })
        .unwrap_or_default()
}

fn origin_allowed(origin: &str) -> bool {
    let clean = origin.trim().to_ascii_lowercase();
    if clean.is_empty() {
        return true;
    }
    clean.starts_with("http://localhost")
        || clean.starts_with("http://127.0.0.1")
        || clean.starts_with("http://[::1]")
        || clean.starts_with("chrome-extension://")
        || clean.starts_with("moz-extension://")
        || clean.starts_with("safari-web-extension://")
        || clean == "tauri://localhost"
        || clean == "http://tauri.localhost"
        || clean == "https://tauri.localhost"
}

fn reason_phrase(status: u16) -> &'static str {
    match status {
        200 => "OK",
        202 => "Accepted",
        204 => "No Content",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        413 => "Payload Too Large",
        500 => "Internal Server Error",
        _ => "OK",
    }
}

fn respond(stream: &mut TcpStream, status: u16, headers: &[(&str, String)], body: &[u8]) {
    let mut head = format!("HTTP/1.1 {status} {}\r\n", reason_phrase(status));
    for (k, v) in headers {
        head.push_str(&format!("{k}: {v}\r\n"));
    }
    head.push_str(&format!("Content-Length: {}\r\nConnection: close\r\n\r\n", body.len()));
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(body);
    let _ = stream.flush();
}

fn json_reply(stream: &mut TcpStream, status: u16, payload: &Value, origin: Option<&str>) {
    let mut headers: Vec<(&str, String)> = vec![("Content-Type", "application/json; charset=utf-8".into())];
    if let Some(origin) = origin.filter(|o| origin_allowed(o) && !o.trim().is_empty()) {
        headers.push(("Access-Control-Allow-Origin", origin.to_string()));
        headers.push(("Vary", "Origin".into()));
    }
    let body = serde_json::to_vec(payload).unwrap_or_else(|_| b"{}".to_vec());
    respond(stream, status, &headers, &body);
}

fn empty_reply(stream: &mut TcpStream, status: u16, origin: Option<&str>) {
    let mut headers: Vec<(&str, String)> = Vec::new();
    if let Some(origin) = origin.filter(|o| origin_allowed(o) && !o.trim().is_empty()) {
        headers.push(("Access-Control-Allow-Origin", origin.to_string()));
        headers.push(("Vary", "Origin".into()));
    }
    respond(stream, status, &headers, b"");
}

struct HttpRequest {
    method: String,
    target: String,
    headers: BTreeMap<String, String>,
    body: Vec<u8>,
}

fn read_request(stream: &mut TcpStream) -> Result<HttpRequest, u16> {
    let mut buf: Vec<u8> = Vec::new();
    let mut tmp = [0u8; 4096];
    let header_end = loop {
        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break pos + 4;
        }
        if buf.len() > MCP_MAX_HEADER {
            return Err(413);
        }
        match stream.read(&mut tmp) {
            Ok(0) => return Err(400),
            Ok(n) => buf.extend_from_slice(&tmp[..n]),
            Err(_) => return Err(400),
        }
    };
    let head = String::from_utf8_lossy(&buf[..header_end]).to_string();
    let mut lines = head.split("\r\n");
    let request_line = lines.next().unwrap_or("");
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let target = parts.next().unwrap_or("/").to_string();
    let mut headers = BTreeMap::new();
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }
    let content_length: usize = headers
        .get("content-length")
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(0);
    if content_length > MCP_MAX_BODY {
        return Err(413);
    }
    let mut body: Vec<u8> = buf[header_end..].to_vec();
    while body.len() < content_length {
        match stream.read(&mut tmp) {
            Ok(0) => break,
            Ok(n) => body.extend_from_slice(&tmp[..n]),
            Err(_) => return Err(400),
        }
    }
    body.truncate(content_length);
    Ok(HttpRequest {
        method,
        target,
        headers,
        body,
    })
}

fn handle_connection(
    mut stream: TcpStream,
    vault: Arc<Mutex<Option<String>>>,
    write_token: String,
    read_token: String,
) {
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_read_timeout(Some(MCP_READ_TIMEOUT));
    let _ = stream.set_write_timeout(Some(MCP_READ_TIMEOUT));
    let request = match read_request(&mut stream) {
        Ok(r) => r,
        Err(status) => {
            respond(&mut stream, status, &[], b"");
            return;
        }
    };
    let origin = request.headers.get("origin").map(String::as_str);
    if let Some(origin) = origin {
        if !origin_allowed(origin) {
            json_reply(
                &mut stream,
                403,
                &json!({ "ok": false, "code": "mcp_forbidden", "error": "Forbidden: origin not allowed" }),
                None,
            );
            return;
        }
    }
    let path = request.target.split('?').next().unwrap_or("/").to_string();
    if request.method == "OPTIONS" {
        let mut headers: Vec<(&str, String)> = vec![
            ("Allow", "POST, OPTIONS".into()),
            ("Access-Control-Allow-Methods", "POST, OPTIONS".into()),
            ("Access-Control-Allow-Headers", "Authorization, Content-Type, Mcp-Session-Id".into()),
            ("Access-Control-Max-Age", "600".into()),
        ];
        if let Some(origin) = origin.filter(|o| !o.trim().is_empty()) {
            headers.push(("Access-Control-Allow-Origin", origin.to_string()));
            headers.push(("Vary", "Origin".into()));
        }
        respond(&mut stream, 204, &headers, b"");
        return;
    }
    if path == "/health" && request.method == "GET" {
        json_reply(&mut stream, 200, &json!({ "ok": true, "server": "kn-mcp" }), origin);
        return;
    }
    let auth_header = request.headers.get("authorization").map(String::as_str).unwrap_or("");
    let query_token = query_param(&request.target, "token");
    let Some(scope) = resolve_auth_scope(auth_header, &query_token, &write_token, &read_token) else {
        let mut headers: Vec<(&str, String)> = vec![
            ("Content-Type", "application/json; charset=utf-8".into()),
            ("WWW-Authenticate", "Bearer realm=\"kn-mcp\"".into()),
        ];
        if let Some(origin) = origin.filter(|o| origin_allowed(o) && !o.trim().is_empty()) {
            headers.push(("Access-Control-Allow-Origin", origin.to_string()));
        }
        let body = serde_json::to_vec(&json!({
            "code": "mcp_unauthorized",
            "error": "Unauthorized: missing or invalid Bearer token"
        }))
        .unwrap_or_default();
        respond(&mut stream, 401, &headers, &body);
        return;
    };
    // 浏览器扩展剪藏（PLAN §151）：POST /api/clip，Bearer 读写令牌；抓正文存 `剪藏/<标题>.md`。
    if path == "/api/clip" {
        if request.method != "POST" {
            let mut headers: Vec<(&str, String)> = vec![("Allow", "POST, OPTIONS".into())];
            if let Some(origin) = origin.filter(|o| origin_allowed(o) && !o.trim().is_empty()) {
                headers.push(("Access-Control-Allow-Origin", origin.to_string()));
            }
            respond(&mut stream, 405, &headers, b"");
            return;
        }
        if scope != AuthScope::ReadWrite {
            json_reply(
                &mut stream,
                403,
                &json!({ "ok": false, "code": "mcp_write_forbidden", "error": "Forbidden: write-enabled MCP token required" }),
                origin,
            );
            return;
        }
        let parsed: Value = match serde_json::from_slice(&request.body) {
            Ok(v) => v,
            Err(e) => {
                json_reply(&mut stream, 400, &json!({ "ok": false, "error": format!("请求不是合法 JSON：{e}") }), origin);
                return;
            }
        };
        let url = parsed.get("url").and_then(Value::as_str).unwrap_or("").trim().to_string();
        if url.is_empty() {
            json_reply(&mut stream, 400, &json!({ "ok": false, "error": "缺少 url" }), origin);
            return;
        }
        let title = parsed.get("title").and_then(Value::as_str).map(str::to_string);
        let selection = parsed.get("selection").and_then(Value::as_str).map(str::to_string);
        let vault_now = vault.lock().ok().and_then(|g| g.clone());
        let Some(vault_now) = vault_now else {
            json_reply(&mut stream, 400, &json!({ "ok": false, "error": "还没有打开库" }), origin);
            return;
        };
        match tauri::async_runtime::block_on(crate::reader::reader_clip_from_extension(vault_now, url, title, selection)) {
            Ok(saved) => json_reply(
                &mut stream,
                200,
                &json!({ "ok": true, "path": saved.path, "title": saved.title, "chars": saved.chars }),
                origin,
            ),
            Err(e) => json_reply(&mut stream, 400, &json!({ "ok": false, "error": e }), origin),
        }
        return;
    }
    if path != "/mcp" {
        json_reply(&mut stream, 404, &json!({ "ok": false, "error": "Not found" }), origin);
        return;
    }
    if request.method != "POST" {
        let mut headers: Vec<(&str, String)> = vec![("Allow", "POST, OPTIONS".into())];
        if let Some(origin) = origin.filter(|o| origin_allowed(o) && !o.trim().is_empty()) {
            headers.push(("Access-Control-Allow-Origin", origin.to_string()));
        }
        respond(&mut stream, 405, &headers, b"");
        return;
    }
    let parsed: Value = match serde_json::from_slice(&request.body) {
        Ok(v) => v,
        Err(e) => {
            json_reply(
                &mut stream,
                200,
                &json!({ "jsonrpc": "2.0", "id": null, "error": { "code": -32700, "message": format!("Parse error: {e}") } }),
                origin,
            );
            return;
        }
    };
    let method = parsed.get("method").and_then(Value::as_str).unwrap_or("");
    if method.starts_with("notifications/") && parsed.get("id").is_none_or(Value::is_null) {
        empty_reply(&mut stream, 202, origin);
        return;
    }
    let vault_now = vault.lock().ok().and_then(|g| g.clone());
    let allow_write = scope == AuthScope::ReadWrite;
    let reply = handle_jsonrpc(vault_now.as_deref(), &parsed, allow_write);
    json_reply(&mut stream, 200, &reply, origin);
}

/* ── 自检（真实走一遍本机端口） ─────────────────────────────── */

fn http_post_json(port: u16, token: &str, payload: &Value) -> Result<Value, String> {
    let body = serde_json::to_vec(payload).map_err(|e| format!("编码请求失败：{e}"))?;
    let mut stream = TcpStream::connect(("127.0.0.1", port)).map_err(|e| format!("连接本机 MCP 端口失败：{e}"))?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(10)));
    let head = format!(
        "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    stream.write_all(head.as_bytes()).map_err(|e| format!("发送请求失败：{e}"))?;
    stream.write_all(&body).map_err(|e| format!("发送请求失败：{e}"))?;
    let mut raw = Vec::new();
    stream.read_to_end(&mut raw).map_err(|e| format!("读取响应失败：{e}"))?;
    let text = String::from_utf8_lossy(&raw);
    let (head, body) = text.split_once("\r\n\r\n").ok_or_else(|| "响应格式不正确".to_string())?;
    let status = head.split_whitespace().nth(1).unwrap_or("").to_string();
    if status != "200" {
        return Err(format!("本机 MCP 返回 HTTP {status}"));
    }
    serde_json::from_str::<Value>(body).map_err(|e| format!("解析响应失败：{e}"))
}

fn self_test(port: u16, write_token: &str) -> Result<usize, String> {
    let init = http_post_json(
        port,
        write_token,
        &json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": MCP_PROTOCOL_VERSION, "capabilities": {}, "clientInfo": { "name": "kn-self-test", "version": "1" } } }),
    )?;
    if init.get("result").is_none() {
        return Err("initialize 没有返回 result".into());
    }
    let list = http_post_json(port, write_token, &json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {} }))?;
    let count = list
        .pointer("/result/tools")
        .and_then(Value::as_array)
        .map(|a| a.len())
        .unwrap_or(0);
    if count == 0 {
        return Err("tools/list 没有返回工具".into());
    }
    Ok(count)
}

/* ── Tauri 命令 ─────────────────────────────────────────────── */

fn status_payload(state: &McpState, config_file: String) -> McpStatus {
    let guard = state.running.lock().unwrap_or_else(|e| e.into_inner());
    match guard.as_ref() {
        Some(running) => McpStatus {
            running: true,
            port: running.port,
            endpoint_url: running.endpoint_url.clone(),
            token: running.write_token.clone(),
            read_only_token: running.read_token.clone(),
            vault: running.vault.lock().ok().and_then(|g| g.clone()),
            config_file: running.config_file.clone(),
            protocol_version: MCP_PROTOCOL_VERSION.into(),
            tools: mcp_tools_schema(true),
            tools_count: mcp_tools_schema(true).len(),
        },
        None => McpStatus {
            running: false,
            port: 0,
            endpoint_url: String::new(),
            token: String::new(),
            read_only_token: String::new(),
            vault: None,
            config_file,
            protocol_version: MCP_PROTOCOL_VERSION.into(),
            tools: mcp_tools_schema(true),
            tools_count: mcp_tools_schema(true).len(),
        },
    }
}

/// 启动本机 MCP 服务（已在运行则只更新当前库）；优先 41938，被占用时退回临时端口。
#[tauri::command]
pub fn mcp_start(app: tauri::AppHandle, state: State<'_, McpState>, vault: Option<String>) -> Result<McpStatus, String> {
    let dir = crate::settings_dir(&app)?;
    let config_file = discovery_path(&dir).to_string_lossy().into_owned();
    {
        let mut guard = state.running.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(running) = guard.as_mut() {
            if let Ok(mut g) = running.vault.lock() {
                *g = vault.clone();
            }
            write_discovery(&dir, running.port, &PersistedTokens { write_token: running.write_token.clone(), read_token: running.read_token.clone() }, vault.as_deref());
            drop(guard);
            return Ok(status_payload(&state, config_file));
        }
    }
    let tokens = load_or_create_tokens(&dir);
    let listener = TcpListener::bind(("127.0.0.1", MCP_PREFERRED_PORT))
        .or_else(|_| TcpListener::bind(("127.0.0.1", 0)))
        .map_err(|e| format!("无法绑定本机 MCP 端口：{e}"))?;
    let port = listener.local_addr().map_err(|e| format!("无法读取本机 MCP 端口：{e}"))?.port();
    listener.set_nonblocking(true).map_err(|e| format!("无法设置本机 MCP 监听：{e}"))?;
    let vault_arc = Arc::new(Mutex::new(vault.clone()));
    let stop = Arc::new(AtomicBool::new(false));
    let endpoint_url = format!("http://127.0.0.1:{port}/mcp");
    {
        let vault_arc = Arc::clone(&vault_arc);
        let stop = Arc::clone(&stop);
        let write_token = tokens.write_token.clone();
        let read_token = tokens.read_token.clone();
        std::thread::spawn(move || {
            while !stop.load(Ordering::SeqCst) {
                match listener.accept() {
                    Ok((stream, _)) => {
                        let vault = Arc::clone(&vault_arc);
                        let write_token = write_token.clone();
                        let read_token = read_token.clone();
                        std::thread::spawn(move || handle_connection(stream, vault, write_token, read_token));
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(30));
                    }
                    Err(_) => std::thread::sleep(Duration::from_millis(50)),
                }
            }
        });
    }
    write_discovery(&dir, port, &tokens, vault.as_deref());
    let mut guard = state.running.lock().unwrap_or_else(|e| e.into_inner());
    *guard = Some(Running {
        port,
        endpoint_url,
        write_token: tokens.write_token.clone(),
        read_token: tokens.read_token.clone(),
        vault: vault_arc,
        stop,
        config_file: config_file.clone(),
    });
    drop(guard);
    Ok(status_payload(&state, config_file))
}

/// 停止本机 MCP 服务并删除发现文件（令牌保留，下次启动复用）。
#[tauri::command]
pub fn mcp_stop(app: tauri::AppHandle, state: State<'_, McpState>) -> Result<McpStatus, String> {
    let dir = crate::settings_dir(&app)?;
    let config_file = discovery_path(&dir).to_string_lossy().into_owned();
    let taken = {
        let mut guard = state.running.lock().unwrap_or_else(|e| e.into_inner());
        guard.take()
    };
    if let Some(running) = taken {
        running.stop.store(true, Ordering::SeqCst);
    }
    let _ = std::fs::remove_file(discovery_path(&dir));
    Ok(status_payload(&state, config_file))
}

/// 读当前状态（是否在跑、端口、令牌、工具清单）。
#[tauri::command]
pub fn mcp_status(app: tauri::AppHandle, state: State<'_, McpState>) -> Result<McpStatus, String> {
    let dir = crate::settings_dir(&app)?;
    Ok(status_payload(&state, discovery_path(&dir).to_string_lossy().into_owned()))
}

/// 换库时更新 MCP 服务指向的当前库（没启动时忽略）。
#[tauri::command]
pub fn mcp_set_vault(app: tauri::AppHandle, state: State<'_, McpState>, vault: String) -> Result<(), String> {
    let dir = crate::settings_dir(&app)?;
    let guard = state.running.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(running) = guard.as_ref() {
        if let Ok(mut g) = running.vault.lock() {
            *g = Some(vault.clone());
        }
        write_discovery(&dir, running.port, &PersistedTokens { write_token: running.write_token.clone(), read_token: running.read_token.clone() }, Some(&vault));
    }
    Ok(())
}

/// 自检：真实连一次本机端口，initialize + tools/list，返回工具数。
#[tauri::command]
pub fn mcp_self_test(state: State<'_, McpState>) -> Result<Value, String> {
    let (port, token) = {
        let guard = state.running.lock().unwrap_or_else(|e| e.into_inner());
        match guard.as_ref() {
            Some(running) => (running.port, running.write_token.clone()),
            None => return Err("本机 MCP 服务尚未启动".into()),
        }
    };
    let count = self_test(port, &token)?;
    Ok(json!({ "ok": true, "toolsCount": count }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_vault(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("kn-mcp-test-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("笔记")).unwrap();
        std::fs::create_dir_all(dir.join("assets")).unwrap();
        std::fs::write(dir.join("会议纪要.md"), "# 会议纪要\n\n第一段：离线索引每五分钟刷新一次。\n\n第二段：增量同步只发送变更过的文件。\n").unwrap();
        std::fs::write(dir.join("笔记").join("读书.md"), "---\ntags: [读书, 方法]\n---\n\n# 读书\n\n深度工作的四步法 #专注 #方法\n").unwrap();
        std::fs::write(dir.join("assets").join("x.txt"), "not markdown").unwrap();
        std::fs::write(dir.join("README.md"), "# 库说明").unwrap();
        dir
    }

    #[test]
    fn token_shape_and_persistence() {
        let dir = std::env::temp_dir().join(format!("kn-mcp-tokens-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let first = load_or_create_tokens(&dir);
        assert!(first.write_token.starts_with("kn_rw_"));
        assert!(first.read_token.starts_with("kn_ro_"));
        assert_eq!(first.write_token.len(), 6 + 40);
        assert_ne!(first.write_token, first.read_token);
        let second = load_or_create_tokens(&dir);
        assert_eq!(first.write_token, second.write_token);
        assert_eq!(first.read_token, second.read_token);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn auth_scope_separates_read_and_write_tokens() {
        assert_eq!(resolve_auth_scope("Bearer kn_rw_x", "", "kn_rw_x", "kn_ro_x"), Some(AuthScope::ReadWrite));
        assert_eq!(resolve_auth_scope("Bearer kn_ro_x", "", "kn_rw_x", "kn_ro_x"), Some(AuthScope::ReadOnly));
        assert_eq!(resolve_auth_scope("", "kn_ro_x", "kn_rw_x", "kn_ro_x"), Some(AuthScope::ReadOnly));
        assert_eq!(resolve_auth_scope("Bearer wrong", "", "kn_rw_x", "kn_ro_x"), None);
        assert_eq!(resolve_auth_scope("", "", "kn_rw_x", "kn_ro_x"), None);
        assert_eq!(resolve_auth_scope("Basic abc", "", "kn_rw_x", "kn_ro_x"), None);
    }

    #[test]
    fn initialize_and_ping() {
        let init = handle_jsonrpc(None, &json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {} }), true);
        assert_eq!(init["result"]["protocolVersion"], MCP_PROTOCOL_VERSION);
        assert_eq!(init["result"]["serverInfo"]["name"], "kn-mcp");
        assert_eq!(init["result"]["capabilities"]["tools"]["listChanged"], false);
        assert!(init["result"]["instructions"].as_str().unwrap().contains("kn_search_notes"));
        let ping = handle_jsonrpc(None, &json!({ "jsonrpc": "2.0", "id": 2, "method": "ping" }), true);
        assert_eq!(ping["result"], json!({}));
        let unknown = handle_jsonrpc(None, &json!({ "jsonrpc": "2.0", "id": 3, "method": "nope" }), true);
        assert_eq!(unknown["error"]["code"], -32601);
    }

    #[test]
    fn tools_list_filters_write_tools_for_read_only() {
        let write = handle_jsonrpc(None, &json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }), true);
        let names: Vec<String> = write["result"]["tools"].as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap().to_string()).collect();
        assert!(names.contains(&"kn_write_note".to_string()));
        assert!(names.contains(&"kn_search_notes".to_string()));
        assert_eq!(names.len(), 8);
        let read = handle_jsonrpc(None, &json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }), false);
        let read_names: Vec<String> = read["result"]["tools"].as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap().to_string()).collect();
        assert!(!read_names.contains(&"kn_write_note".to_string()));
        assert!(!read_names.contains(&"kn_create_note".to_string()));
        assert!(!read_names.contains(&"kn_append_note".to_string()));
        assert_eq!(read_names.len(), 5);
    }

    #[test]
    fn search_and_read_notes() {
        let vault = temp_vault("search");
        let root = vault.to_string_lossy().to_string();
        let res = handle_jsonrpc(Some(&root), &json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "kn_search_notes", "arguments": { "query": "增量同步" } } }), false);
        assert_eq!(res["result"]["isError"], false);
        let hits = res["result"]["structuredContent"]["hits"].as_array().unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0]["path"], "会议纪要.md");
        assert_eq!(hits[0]["line"], 5);
        assert!(hits[0]["snippet"].as_str().unwrap().contains("增量同步"));
        let read = handle_jsonrpc(Some(&root), &json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": { "name": "kn_read_note", "arguments": { "path": "笔记/读书.md", "maxChars": 10 } } }), false);
        assert_eq!(read["result"]["isError"], false);
        assert_eq!(read["result"]["structuredContent"]["title"], "读书");
        assert_eq!(read["result"]["structuredContent"]["truncated"], true);
        assert_eq!(read["result"]["structuredContent"]["content"].as_str().unwrap().chars().count(), 10);
        let _ = std::fs::remove_dir_all(&vault);
    }

    #[test]
    fn list_notes_and_tags_and_vault_info() {
        let vault = temp_vault("list");
        let root = vault.to_string_lossy().to_string();
        let list = handle_jsonrpc(Some(&root), &json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "kn_list_notes", "arguments": { "folder": "笔记" } } }), false);
        let notes = list["result"]["structuredContent"]["notes"].as_array().unwrap();
        assert_eq!(notes.len(), 1);
        assert_eq!(notes[0]["path"], "笔记/读书.md");
        let tags = handle_jsonrpc(Some(&root), &json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": { "name": "kn_list_tags", "arguments": {} } }), false);
        let tag_rows = tags["result"]["structuredContent"]["tags"].as_array().unwrap();
        let names: Vec<&str> = tag_rows.iter().map(|t| t["tag"].as_str().unwrap()).collect();
        assert!(names.contains(&"读书"));
        assert!(names.contains(&"方法"));
        assert!(names.contains(&"专注"));
        let info = handle_jsonrpc(Some(&root), &json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": { "name": "kn_vault_info", "arguments": {} } }), false);
        assert_eq!(info["result"]["structuredContent"]["noteCount"], 3);
        let _ = std::fs::remove_dir_all(&vault);
    }

    #[test]
    fn write_tools_require_write_scope_and_stay_in_vault() {
        let vault = temp_vault("write");
        let root = vault.to_string_lossy().to_string();
        let denied = handle_jsonrpc(Some(&root), &json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "kn_write_note", "arguments": { "path": "新笔记.md", "content": "x" } } }), false);
        assert_eq!(denied["result"]["isError"], true);
        assert!(denied["result"]["content"][0]["text"].as_str().unwrap().contains("读写令牌"));
        assert!(!vault.join("新笔记.md").exists());
        let created = handle_jsonrpc(Some(&root), &json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": { "name": "kn_create_note", "arguments": { "title": "MCP 新建", "content": "# MCP 新建\n\n第一行。" } } }), true);
        assert_eq!(created["result"]["isError"], false);
        assert_eq!(created["result"]["structuredContent"]["path"], "MCP 新建.md");
        assert!(vault.join("MCP 新建.md").exists());
        let appended = handle_jsonrpc(Some(&root), &json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": { "name": "kn_append_note", "arguments": { "path": "MCP 新建.md", "content": "第二行。" } } }), true);
        assert_eq!(appended["result"]["isError"], false);
        let text = std::fs::read_to_string(vault.join("MCP 新建.md")).unwrap();
        assert!(text.contains("第一行。") && text.contains("第二行。"));
        let overwritten = handle_jsonrpc(Some(&root), &json!({ "jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": { "name": "kn_write_note", "arguments": { "path": "MCP 新建.md", "content": "覆盖" } } }), true);
        assert_eq!(overwritten["result"]["isError"], false);
        assert_eq!(std::fs::read_to_string(vault.join("MCP 新建.md")).unwrap(), "覆盖");
        // 路径穿越 / 隐藏目录 / 非 md 都被拒绝
        for bad in ["../escape.md", ".kn/x.md", "assets/x.txt", "/abs.md", "C:/x.md"] {
            let res = handle_jsonrpc(Some(&root), &json!({ "jsonrpc": "2.0", "id": 5, "method": "tools/call", "params": { "name": "kn_write_note", "arguments": { "path": bad, "content": "x" } } }), true);
            assert_eq!(res["result"]["isError"], true, "应拒绝 {bad}");
        }
        assert!(!vault.parent().unwrap().join("escape.md").exists());
        // 同名新建自动加后缀
        let again = handle_jsonrpc(Some(&root), &json!({ "jsonrpc": "2.0", "id": 6, "method": "tools/call", "params": { "name": "kn_create_note", "arguments": { "title": "MCP 新建" } } }), true);
        assert_eq!(again["result"]["structuredContent"]["path"], "MCP 新建-2.md");
        let _ = std::fs::remove_dir_all(&vault);
    }

    #[test]
    fn resources_and_prompts() {
        let vault = temp_vault("res");
        let root = vault.to_string_lossy().to_string();
        let list = handle_jsonrpc(Some(&root), &json!({ "jsonrpc": "2.0", "id": 1, "method": "resources/list" }), false);
        assert_eq!(list["result"]["resources"].as_array().unwrap().len(), 3);
        let read = handle_jsonrpc(Some(&root), &json!({ "jsonrpc": "2.0", "id": 2, "method": "resources/read", "params": { "uri": "kn://notes/recent" } }), false);
        assert_eq!(read["result"]["contents"][0]["mimeType"], "application/json");
        assert!(read["result"]["contents"][0]["text"].as_str().unwrap().contains("会议纪要.md"));
        let bad = handle_jsonrpc(Some(&root), &json!({ "jsonrpc": "2.0", "id": 3, "method": "resources/read", "params": { "uri": "kn://nope" } }), false);
        assert_eq!(bad["error"]["code"], -32002);
        let prompts = handle_jsonrpc(Some(&root), &json!({ "jsonrpc": "2.0", "id": 4, "method": "prompts/list" }), false);
        assert_eq!(prompts["result"]["prompts"].as_array().unwrap().len(), 2);
        let prompt = handle_jsonrpc(Some(&root), &json!({ "jsonrpc": "2.0", "id": 5, "method": "prompts/get", "params": { "name": "summarize_note", "arguments": { "path": "会议纪要.md" } } }), false);
        assert!(prompt["result"]["messages"][0]["content"]["text"].as_str().unwrap().contains("kn_read_note(path=\"会议纪要.md\")"));
        let missing = handle_jsonrpc(Some(&root), &json!({ "jsonrpc": "2.0", "id": 6, "method": "prompts/get", "params": { "name": "summarize_note", "arguments": {} } }), false);
        assert_eq!(missing["error"]["code"], -32602);
        let _ = std::fs::remove_dir_all(&vault);
    }

    #[test]
    fn no_vault_reports_error() {
        let res = handle_jsonrpc(None, &json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "kn_list_notes", "arguments": {} } }), false);
        assert_eq!(res["result"]["isError"], true);
        assert!(res["result"]["content"][0]["text"].as_str().unwrap().contains("还没有打开库"));
    }

    #[test]
    fn origin_and_query_token_rules() {
        assert!(origin_allowed(""));
        assert!(origin_allowed("http://localhost:1420"));
        assert!(origin_allowed("http://127.0.0.1:5538"));
        assert!(origin_allowed("tauri://localhost"));
        assert!(origin_allowed("chrome-extension://abcdefghijklmnop"));
        assert!(origin_allowed("moz-extension://abc"));
        assert!(origin_allowed("safari-web-extension://abc"));
        assert!(!origin_allowed("https://evil.example"));
        assert_eq!(query_param("/mcp?token=kn_ro_x&x=1", "token"), "kn_ro_x");
        assert_eq!(query_param("/mcp", "token"), "");
    }
}
