//! Agent 后端：把 DeepSeek Harness（`dsh --profile acp`）当作 ACP（Agent Client
//! Protocol）子进程接进 KN。
//!
//! 之前 KN 的「AI 写作」是 Rust 侧手写的单轮/多轮 OpenAI 兼容请求；这里不再自研
//! 对话循环，而是让成熟的 Agent 进程通过 JSON-RPC over stdio 跑多轮、思考和工具
//! 调用，KN 只负责启动进程、转发事件、渲染回答。PiAgent RPC 留作备选。

use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout, ChildStderr};
use tokio::sync::oneshot;

/// 推给前端的唯一事件名；事件体是 JSON 对象（kind / runId / …）。
pub const AGENT_EVENT: &str = "agent-event";
/// 默认命令：DeepSeek Harness 安装版（0.4.0-rc.1 起）自带 ACP 模式。
pub const DEFAULT_COMMAND: &str = "dsh --profile acp";

const INIT_TIMEOUT: Duration = Duration::from_secs(45);
/// 一条指令可能包含多次工具调用，给足 30 分钟；停止走 `agent_cancel`。
const PROMPT_TIMEOUT: Duration = Duration::from_secs(30 * 60);
/// 停止时先关 stdin 让 ACP 进程自行退出，等不到再强杀。
const STOP_GRACE: Duration = Duration::from_secs(3);
const STDERR_TAIL_MAX: usize = 6;

enum RpcReply {
    Ok(Value),
    Err(String),
}

struct Conn {
    /// `Option` 是为了停止时 `take()` 掉写端：关掉 stdin 后 ACP 进程会自行收尾。
    stdin: tokio::sync::Mutex<Option<ChildStdin>>,
    pending: Mutex<HashMap<i64, oneshot::Sender<RpcReply>>>,
    next_id: AtomicI64,
}

impl Conn {
    async fn write_line(&self, line: &str) -> Result<(), String> {
        let mut guard = self.stdin.lock().await;
        let stdin = guard.as_mut().ok_or_else(|| "Agent 进程未运行".to_string())?;
        stdin
            .write_all(line.as_bytes())
            .await
            .map_err(|e| format!("写入 Agent 失败：{e}"))?;
        stdin
            .write_all(b"\n")
            .await
            .map_err(|e| format!("写入 Agent 失败：{e}"))?;
        stdin.flush().await.map_err(|e| format!("写入 Agent 失败：{e}"))?;
        Ok(())
    }

    async fn request(&self, method: &str, params: Value, timeout: Duration) -> Result<Value, String> {
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = oneshot::channel();
        self.pending.lock().unwrap().insert(id, tx);
        let line = json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}).to_string();
        if let Err(err) = self.write_line(&line).await {
            self.pending.lock().unwrap().remove(&id);
            return Err(err);
        }
        match tokio::time::timeout(timeout, rx).await {
            Err(_) => {
                self.pending.lock().unwrap().remove(&id);
                Err(format!("等待 Agent 响应超时（{method}）"))
            }
            Ok(Err(_)) => Err("Agent 的等待通道已关闭".to_string()),
            Ok(Ok(RpcReply::Ok(value))) => Ok(value),
            Ok(Ok(RpcReply::Err(err))) => Err(err),
        }
    }

    async fn notify(&self, method: &str, params: Value) -> Result<(), String> {
        let line = json!({"jsonrpc": "2.0", "method": method, "params": params}).to_string();
        self.write_line(&line).await
    }
}

struct AgentInner {
    run_id: u64,
    alive: bool,
    busy: bool,
    session_id: Option<String>,
    conn: Option<Arc<Conn>>,
    child: Option<Child>,
    command: String,
    cwd: String,
    agent_name: String,
    agent_version: String,
    config_options: Value,
    stderr_tail: VecDeque<String>,
}

impl Default for AgentInner {
    fn default() -> Self {
        Self {
            run_id: 0,
            alive: false,
            busy: false,
            session_id: None,
            conn: None,
            child: None,
            command: String::new(),
            cwd: String::new(),
            agent_name: String::new(),
            agent_version: String::new(),
            config_options: json!([]),
            stderr_tail: VecDeque::new(),
        }
    }
}

/// Tauri 托管的 Agent 状态：进程、会话与一次进行中的 prompt。
#[derive(Default)]
pub struct AgentState {
    inner: Mutex<AgentInner>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentStatus {
    run_id: u64,
    alive: bool,
    busy: bool,
    session_id: Option<String>,
    command: String,
    cwd: String,
    agent_name: String,
    agent_version: String,
    config_options: Value,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentPromptResult {
    run_id: u64,
    stop_reason: String,
}

fn status_of(inner: &AgentInner) -> AgentStatus {
    AgentStatus {
        run_id: inner.run_id,
        alive: inner.alive,
        busy: inner.busy,
        session_id: inner.session_id.clone(),
        command: inner.command.clone(),
        cwd: inner.cwd.clone(),
        agent_name: inner.agent_name.clone(),
        agent_version: inner.agent_version.clone(),
        config_options: inner.config_options.clone(),
    }
}

fn emit_event(app: &AppHandle, value: Value) {
    let _ = app.emit(AGENT_EVENT, value);
}

fn record_stderr(app: &AppHandle, run_id: u64, line: String) {
    {
        let state = app.state::<AgentState>();
        let mut inner = state.inner.lock().unwrap();
        if inner.run_id == run_id {
            // 只存最近的几行，出错时拼进错误文案。
            inner.stderr_tail.push_back(line.clone());
            while inner.stderr_tail.len() > STDERR_TAIL_MAX {
                inner.stderr_tail.pop_front();
            }
        }
    }
    emit_event(app, json!({"kind": "stderr", "runId": run_id, "line": line}));
}

/// ACP 的 `session/request_permission` 选项里挑一个允许项。
/// 优先官方样例的 `allow-once` / `allow_once` / `allow-always` / `allow_always`，
/// 再按 `kind` 以 `allow` 开头挑；一个允许项都没有就回 cancelled，不误点拒绝后
/// 又挑成允许。
fn pick_allow_option(params: &Value) -> Option<String> {
    let options = params.get("options")?.as_array()?;
    let id_of = |option: &Value| option.get("optionId").and_then(Value::as_str).map(str::to_string);
    for preferred in ["allow-once", "allow_once", "allow-always", "allow_always"] {
        if let Some(id) = options
            .iter()
            .filter(|option| option.get("optionId").and_then(Value::as_str) == Some(preferred))
            .find_map(id_of)
        {
            return Some(id);
        }
    }
    options
        .iter()
        .filter(|option| {
            option
                .get("kind")
                .and_then(Value::as_str)
                .is_some_and(|kind| kind.starts_with("allow"))
        })
        .find_map(id_of)
}

/// 识别 ACP 桥已经关闭的错误（DeepSeek Harness `dsh-acp` 的 `assertOpen()` 在
/// `quiesce()` 之后抛出 `the ACP bridge has been disposed`）。桥一旦 disposed，这条
/// JSON-RPC 连接与 ACP 会话就永久失效；进程不能复用，必须停掉重新拉起。
fn is_bridge_disposed(message: &str) -> bool {
    let normalized = message
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_ascii_lowercase();
    normalized.contains("acp bridge") && normalized.contains("dispos")
}

fn forward_update(app: &AppHandle, run_id: u64, params: Value) {
    let session = params.get("sessionId").cloned().unwrap_or(Value::Null);
    let Some(update) = params.get("update") else {
        return;
    };
    let kind = update.get("sessionUpdate").and_then(Value::as_str).unwrap_or("");
    match kind {
        "agent_message_chunk" => {
            let Some(content) = update.get("content") else {
                return;
            };
            let ctype = content.get("type").and_then(Value::as_str).unwrap_or("");
            if ctype == "text" {
                if let Some(text) = content.get("text").and_then(Value::as_str) {
                    emit_event(
                        app,
                        json!({"kind": "chunk", "runId": run_id, "sessionId": session, "text": text}),
                    );
                }
            } else if !ctype.is_empty() && ctype != "image" && ctype != "audio" {
                // image 素材暂无展示通道，不打断文本流；其它类型做一行提示。
                emit_event(
                    app,
                    json!({"kind": "chunk", "runId": run_id, "sessionId": session,
                           "text": format!("\n\n[Agent 返回了 {ctype} 内容，KN 暂不支持展示]\n\n")}),
                );
            }
        }
        "agent_thought_chunk" => {
            if let Some(text) = update
                .get("content")
                .and_then(|content| content.get("text"))
                .and_then(Value::as_str)
            {
                emit_event(
                    app,
                    json!({"kind": "thought", "runId": run_id, "sessionId": session, "text": text}),
                );
            }
        }
        "usage_update" => {
            emit_event(
                app,
                json!({"kind": "usage", "runId": run_id, "sessionId": session,
                       "used": update.get("used").cloned().unwrap_or(Value::Null),
                       "size": update.get("size").cloned().unwrap_or(Value::Null)}),
            );
        }
        "tool_call" | "tool_call_update" => {
            let (title, status) = tool_fields(update);
            let (raw_input, output) = tool_details(update);
            emit_event(
                app,
                json!({"kind": "tool", "runId": run_id, "sessionId": session,
                       "title": title,
                       "status": status,
                       "rawInput": raw_input,
                       "output": output,
                       "toolCallId": update.get("toolCallId").cloned().unwrap_or(Value::Null)}),
            );
        }
        _ => {}
    }
}

/// 工具调用更新里可能不带 `title`（真实 DeepSeek Harness 的 `tool_call_update`
/// 只带 `status` 与 `content`）。这里只取确实存在的字段，缺的留空交给前端沿用旧值，
/// 别用「工具调用」把 `tool_call` 里的 `read` / `write` 标题覆盖掉。
fn tool_fields(update: &Value) -> (Option<String>, Option<String>) {
    let field = |name: &str| {
        update
            .get(name)
            .and_then(Value::as_str)
            .filter(|value| !value.is_empty())
            .map(str::to_string)
    };
    (field("title"), field("status"))
}

/// 工具调用的参数与返回文本：真实 DeepSeek Harness 的 `tool_call` 带 `rawInput`
/// （解析后的参数对象；解析失败时是原样字符串），`tool_call_update` 带
/// `content`（ACP 的 `{type:"content", content:{type:"text", text}}`，图片等类型
/// KN 暂不展示）。`rawInput` 原样转给前端，`content` 只取文本片段按行拼起来。
fn tool_details(update: &Value) -> (Option<Value>, Option<String>) {
    let raw_input = update
        .get("rawInput")
        .filter(|value| !value.is_null())
        .cloned();
    let mut parts: Vec<String> = Vec::new();
    if let Some(items) = update.get("content").and_then(Value::as_array) {
        for item in items {
            let inner = item.get("content").unwrap_or(item);
            if inner.get("type").and_then(Value::as_str) == Some("text") {
                if let Some(text) = inner.get("text").and_then(Value::as_str) {
                    if !text.is_empty() {
                        parts.push(text.to_string());
                    }
                }
            }
        }
    }
    let output = if parts.is_empty() { None } else { Some(parts.join("\n")) };
    (raw_input, output)
}

async fn handle_line(app: &AppHandle, conn: &Conn, line: &str, run_id: u64) {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return;
    }
    let msg: Value = match serde_json::from_str(trimmed) {
        Ok(value) => value,
        Err(_) => {
            record_stderr(app, run_id, format!("Agent 输出不是 JSON：{}", trimmed.chars().take(160).collect::<String>()));
            return;
        }
    };
    let has_id = msg.get("id").is_some();
    if let Some(method) = msg.get("method").and_then(Value::as_str) {
        if has_id {
            // Agent → KN 的请求。
            let id = msg.get("id").cloned().unwrap_or(Value::Null);
            let params = msg.get("params").cloned().unwrap_or(Value::Null);
            match method {
                "session/request_permission" => {
                    let option_id = pick_allow_option(&params);
                    emit_event(
                        app,
                        json!({"kind": "permission", "runId": run_id,
                               "toolCall": params.get("toolCall").cloned().unwrap_or(Value::Null),
                               "optionId": option_id}),
                    );
                    let result = match &option_id {
                        Some(option) => json!({"outcome": {"outcome": "selected", "optionId": option}}),
                        None => json!({"outcome": {"outcome": "cancelled"}}),
                    };
                    let reply = json!({"jsonrpc": "2.0", "id": id, "result": result}).to_string();
                    if let Err(err) = conn.write_line(&reply).await {
                        record_stderr(app, run_id, err);
                    }
                }
                other => {
                    let reply = json!({
                        "jsonrpc": "2.0", "id": id,
                        "error": {"code": -32601, "message": format!("KN 未实现 {other}")}
                    })
                    .to_string();
                    if let Err(err) = conn.write_line(&reply).await {
                        record_stderr(app, run_id, err);
                    }
                }
            }
        } else if method == "session/update" {
            forward_update(app, run_id, msg.get("params").cloned().unwrap_or(Value::Null));
        }
        return;
    }

    let id = msg.get("id").and_then(Value::as_i64);
    if let Some(id) = id {
        let waiter = conn.pending.lock().unwrap().remove(&id);
        if let Some(tx) = waiter {
            let reply = if let Some(error) = msg.get("error") {
                let message = error
                    .get("message")
                    .and_then(Value::as_str)
                    .unwrap_or("Agent 调用返回错误")
                    .to_string();
                RpcReply::Err(message)
            } else {
                RpcReply::Ok(msg.get("result").cloned().unwrap_or(Value::Null))
            };
            let _ = tx.send(reply);
        }
    }
}

fn spawn_stdout_reader(app: AppHandle, conn: Arc<Conn>, stdout: ChildStdout, run_id: u64) {
    tauri::async_runtime::spawn(async move {
        let mut lines = BufReader::new(stdout).lines();
        loop {
            match lines.next_line().await {
                Ok(Some(line)) => handle_line(&app, &conn, &line, run_id).await,
                Ok(None) => break,
                Err(err) => {
                    record_stderr(&app, run_id, format!("读取 Agent 输出失败：{err}"));
                    break;
                }
            }
        }
        // 进程退出：把还在等回包的命令全部叫醒。
        {
            let mut pending = conn.pending.lock().unwrap();
            for (_, tx) in pending.drain() {
                let _ = tx.send(RpcReply::Err("Agent 进程已退出".to_string()));
            }
        }
        let state = app.state::<AgentState>();
        let current = {
            let mut inner = state.inner.lock().unwrap();
            if inner.run_id == run_id && inner.alive {
                inner.alive = false;
                inner.busy = false;
                inner.conn = None;
                // session_id 留着：前端据此识别「重启后会话换了」，清掉旧上下文。
                true
            } else {
                false
            }
        };
        if current {
            emit_event(&app, json!({"kind": "exit", "runId": run_id, "reason": "eof"}));
        }
    });
}

fn spawn_stderr_reader(app: AppHandle, stderr: ChildStderr, run_id: u64) {
    tauri::async_runtime::spawn(async move {
        let mut lines = BufReader::new(stderr).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            record_stderr(&app, run_id, line);
        }
    });
}

fn spawn_process(command: &str, cwd: &str) -> Result<(Child, ChildStdin, ChildStdout, ChildStderr), String> {
    let mut cmd = if cfg!(windows) {
        let mut c = tokio::process::Command::new("cmd");
        c.arg("/d").arg("/s").arg("/c");
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            // 整条命令按原样交给 cmd（保留引号），不经过 Rust 的 MSVC 转义。
            c.as_std_mut().raw_arg(command);
            // 不弹出黑色控制台窗口。
            c.as_std_mut().creation_flags(0x0800_0000);
        }
        #[cfg(not(windows))]
        {
            c.arg(command);
        }
        c
    } else {
        let mut c = tokio::process::Command::new("sh");
        c.arg("-c").arg(command);
        c
    };
    cmd.current_dir(cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("无法启动 Agent（{command}）：{e}"))?;
    let stdin = child.stdin.take().ok_or_else(|| "无法取得 Agent 的输入管道".to_string())?;
    let stdout = child.stdout.take().ok_or_else(|| "无法取得 Agent 的输出管道".to_string())?;
    let stderr = child.stderr.take().ok_or_else(|| "无法取得 Agent 的错误输出管道".to_string())?;
    Ok((child, stdin, stdout, stderr))
}

/// 停掉当前进程：先关 stdin（ACP 进程看到通道关闭会自行取消进行中的 prompt 并退出），
/// 最多等 3 秒，还活着就强杀。返回是否确实有过活着的/残留的进程。
///
/// `expected_run_id` 给出时只清理这个 runId 的进程：ACP 桥 disposed 的处理期间，
/// 另一条命令可能已经拉起新进程，不能把新会话误停掉。
async fn stop_process(
    app: &AppHandle,
    state: &AgentState,
    announce: bool,
    expected_run_id: Option<u64>,
) -> bool {
    let (conn, child, run_id, existed) = {
        let mut inner = state.inner.lock().unwrap();
        if expected_run_id.is_some_and(|expected| inner.run_id != expected) {
            return false;
        }
        let existed = inner.alive || inner.conn.is_some() || inner.child.is_some();
        let conn = inner.conn.take();
        let child = inner.child.take();
        let run_id = inner.run_id;
        inner.alive = false;
        inner.busy = false;
        inner.session_id = None;
        inner.stderr_tail.clear();
        (conn, child, run_id, existed)
    };
    if let Some(conn) = conn {
        {
            let mut guard = conn.stdin.lock().await;
            let stdin = guard.take();
            drop(guard);
            drop(stdin);
        }
        let mut pending = conn.pending.lock().unwrap();
        for (_, tx) in pending.drain() {
            let _ = tx.send(RpcReply::Err("Agent 已停止".to_string()));
        }
    }
    if let Some(mut child) = child {
        match tokio::time::timeout(STOP_GRACE, child.wait()).await {
            Ok(_) => {}
            Err(_) => {
                let _ = child.start_kill();
                let _ = tokio::time::timeout(Duration::from_secs(1), child.wait()).await;
            }
        }
    }
    // 重启路径（announce=false）不向界面发 exit：那一轮还没换到新 runId，
    // 前端会把旧进程的退出误当成「当前这条回答被停止了」。
    if existed && announce {
        emit_event(
            app,
            json!({"kind": "exit", "runId": run_id, "reason": "stopped"}),
        );
    }
    existed
}

fn stderr_hint(app: &AppHandle) -> String {
    let tail = app
        .state::<AgentState>()
        .inner
        .lock()
        .map(|inner| inner.stderr_tail.iter().cloned().collect::<Vec<_>>().join(" | "))
        .unwrap_or_default();
    if tail.trim().is_empty() {
        String::new()
    } else {
        format!("（Agent 错误输出：{tail}）")
    }
}

/// 启动（或复用）Agent 进程并建立 ACP 会话。
///
/// - `command` 为空用 `dsh --profile acp`；建议由前端传入设置里的值。
/// - `cwd` 为空或未传则报错：ACP 要求绝对路径，前端取当前打开的库。
/// - 已经在跑且命令、目录都相同时直接返回现状；不同则先停旧进程再起新的。
/// - `fresh` 为真时强制重启（前端「清空对话」用它拿到干净会话）。
#[tauri::command]
pub async fn agent_start(
    app: AppHandle,
    state: State<'_, AgentState>,
    command: Option<String>,
    cwd: Option<String>,
    fresh: Option<bool>,
) -> Result<AgentStatus, String> {
    let fresh = fresh.unwrap_or(false);
    let command = command
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| DEFAULT_COMMAND.to_string());
    let cwd = cwd.map(|value| value.trim().to_string()).unwrap_or_default();
    if cwd.is_empty() {
        return Err("Agent 需要工作目录：请先打开一个库".to_string());
    }
    let cwd_path = PathBuf::from(&cwd);
    if !cwd_path.is_absolute() {
        return Err(format!("Agent 工作目录必须是绝对路径：{cwd}"));
    }
    if !cwd_path.is_dir() {
        return Err(format!("Agent 工作目录不存在：{cwd}"));
    }
    let cwd = cwd_path.to_string_lossy().to_string();

    {
        let inner = state.inner.lock().unwrap();
        if !fresh && inner.alive && inner.command == command && inner.cwd == cwd {
            return Ok(status_of(&inner));
        }
    }

    stop_process(&app, &state, false, None).await;

    let (child, stdin, stdout, stderr) = spawn_process(&command, &cwd)?;
    let run_id = {
        let mut inner = state.inner.lock().unwrap();
        inner.run_id += 1;
        inner.alive = true;
        inner.busy = false;
        inner.session_id = None;
        inner.command = command.clone();
        inner.cwd = cwd.clone();
        inner.agent_name.clear();
        inner.agent_version.clear();
        inner.config_options = json!([]);
        inner.stderr_tail.clear();
        inner.run_id
    };
    let conn = Arc::new(Conn {
        stdin: tokio::sync::Mutex::new(Some(stdin)),
        pending: Mutex::new(HashMap::new()),
        next_id: AtomicI64::new(1),
    });
    {
        let mut inner = state.inner.lock().unwrap();
        inner.conn = Some(Arc::clone(&conn));
        inner.child = Some(child);
    }
    spawn_stdout_reader(app.clone(), Arc::clone(&conn), stdout, run_id);
    spawn_stderr_reader(app.clone(), stderr, run_id);

    // 1) initialize
    let init = conn
        .request(
            "initialize",
            json!({
                "protocolVersion": 1,
                "clientInfo": {"name": "KN", "version": env!("CARGO_PKG_VERSION")},
                "clientCapabilities": {
                    "fs": {"readTextFile": false, "writeTextFile": false},
                    "terminal": false
                }
            }),
            INIT_TIMEOUT,
        )
        .await;
    let init = match init {
        Ok(value) => value,
        Err(err) => {
            let hint = stderr_hint(&app);
            stop_process(&app, &state, false, None).await;
            return Err(format!("{err}{hint}"));
        }
    };
    let agent_name = init
        .get("agentInfo")
        .and_then(|info| info.get("name"))
        .and_then(Value::as_str)
        .unwrap_or("ACP Agent")
        .to_string();
    let agent_version = init
        .get("agentInfo")
        .and_then(|info| info.get("version"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();

    // 2) session/new
    let created = conn
        .request(
            "session/new",
            json!({"cwd": cwd, "mcpServers": []}),
            INIT_TIMEOUT,
        )
        .await;
    let created = match created {
        Ok(value) => value,
        Err(err) => {
            let hint = stderr_hint(&app);
            stop_process(&app, &state, false, None).await;
            return Err(format!("{err}{hint}"));
        }
    };
    let session = created
        .get("sessionId")
        .and_then(Value::as_str)
        .ok_or_else(|| "Agent 没有返回会话 id".to_string())?
        .to_string();

    let ready = {
        let mut inner = state.inner.lock().unwrap();
        if inner.run_id != run_id || !inner.alive {
            None
        } else {
            inner.session_id = Some(session);
            inner.agent_name = agent_name;
            inner.agent_version = agent_version;
            inner.config_options = created.get("configOptions").cloned().unwrap_or_else(|| json!([]));
            Some(status_of(&inner))
        }
    };
    let Some(status) = ready else {
        stop_process(&app, &state, false, None).await;
        return Err("Agent 在建立会话期间退出了".to_string());
    };
    Ok(status)
}

#[tauri::command]
pub fn agent_status(state: State<'_, AgentState>) -> AgentStatus {
    status_of(&state.inner.lock().unwrap())
}

/// 发一条 prompt。流式正文/思考走 `agent-event` 推送，本命令等到 Agent 给出
/// `stopReason` 才返回；期间用户点「停止」会调 `agent_cancel`。
#[tauri::command]
pub async fn agent_prompt(
    app: AppHandle,
    state: State<'_, AgentState>,
    text: String,
) -> Result<AgentPromptResult, String> {
    if text.trim().is_empty() {
        return Err("指令不能为空".to_string());
    }
    let (conn, session, run_id) = {
        let mut inner = state.inner.lock().unwrap();
        if !inner.alive {
            return Err("Agent 尚未就绪".to_string());
        }
        if inner.busy {
            return Err("上一条指令还在进行中".to_string());
        }
        let conn = inner.conn.clone().ok_or_else(|| "Agent 尚未就绪".to_string())?;
        let session = inner.session_id.clone().ok_or_else(|| "Agent 会话尚未建立".to_string())?;
        inner.busy = true;
        (conn, session, inner.run_id)
    };
    let result = conn
        .request(
            "session/prompt",
            json!({"sessionId": session, "prompt": [{"type": "text", "text": text}]}),
            PROMPT_TIMEOUT,
        )
        .await;
    {
        let mut inner = state.inner.lock().unwrap();
        if inner.run_id == run_id {
            inner.busy = false;
        }
    }
    let result = match result {
        Ok(value) => value,
        Err(err) if is_bridge_disposed(&err) => {
            // ACP 桥已 disposed：旧进程/旧会话永久失效，留着只会让后续每次发送都复用死进程。
            // 先停掉残留进程（announce=false，避免给当前这一轮发 exit 把界面标成「已停止」），
            // 再把错误交还前端；前端据此重启并重试一次。若停进程期间已经换了新 runId，
            // 就不要误清掉新会话。
            stop_process(&app, &state, false, Some(run_id)).await;
            return Err(err);
        }
        Err(err) => return Err(err),
    };
    let stop_reason = result
        .get("stopReason")
        .and_then(Value::as_str)
        .unwrap_or("end_turn")
        .to_string();
    Ok(AgentPromptResult { run_id, stop_reason })
}

/// 取消进行中的 prompt：ACP 的 `session/cancel` 是通知（没有 id，不等回包）。
#[tauri::command]
pub async fn agent_cancel(state: State<'_, AgentState>) -> Result<(), String> {
    let (conn, session) = {
        let inner = state.inner.lock().unwrap();
        let conn = inner.conn.clone().ok_or_else(|| "Agent 尚未就绪".to_string())?;
        let session = inner.session_id.clone().ok_or_else(|| "Agent 会话尚未建立".to_string())?;
        (conn, session)
    };
    conn.notify("session/cancel", json!({"sessionId": session})).await
}

#[tauri::command]
pub async fn agent_stop(app: AppHandle, state: State<'_, AgentState>) -> Result<(), String> {
    stop_process(&app, &state, true, None).await;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn permission_picks_allow_once_over_reject() {
        let params = json!({
            "sessionId": "s1",
            "toolCall": {"toolCallId": "call-1"},
            "options": [
                {"optionId": "reject-once", "name": "Reject", "kind": "reject_once"},
                {"optionId": "allow-once", "name": "Allow once", "kind": "allow_once"}
            ]
        });
        assert_eq!(pick_allow_option(&params), Some("allow-once".to_string()));
    }

    #[test]
    fn permission_picks_allow_once_before_always_and_falls_back_to_kind() {
        let prefer = json!({
            "options": [
                {"optionId": "allow_always", "kind": "allow_always"},
                {"optionId": "custom-permit", "kind": "allow_session"},
                {"optionId": "allow_once", "kind": "allow_once"}
            ]
        });
        assert_eq!(pick_allow_option(&prefer), Some("allow_once".to_string()));
        let by_kind = json!({
            "options": [
                {"optionId": "reject-1", "kind": "reject_once"},
                {"optionId": "custom-permit", "kind": "allow_once"}
            ]
        });
        assert_eq!(pick_allow_option(&by_kind), Some("custom-permit".to_string()));
    }

    #[test]
    fn permission_without_allow_option_is_cancelled() {
        let params = json!({
            "options": [
                {"optionId": "reject-once", "name": "Reject", "kind": "reject_once"}
            ]
        });
        assert_eq!(pick_allow_option(&params), None);
        assert_eq!(pick_allow_option(&json!({})), None);
    }

    #[test]
    fn status_serializes_camel_case() {
        let status = status_of(&AgentInner::default());
        let value = serde_json::to_value(status).unwrap();
        assert!(value.get("runId").is_some());
        assert!(value.get("configOptions").is_some());
        assert!(value.get("sessionId").is_some());
    }

    #[test]
    fn tool_update_without_title_leaves_it_empty_for_frontend_to_keep() {
        let update = json!({"sessionUpdate": "tool_call_update", "toolCallId": "call-1", "status": "completed"});
        assert_eq!(tool_fields(&update), (None, Some("completed".to_string())));
        let created = json!({"sessionUpdate": "tool_call", "toolCallId": "call-1", "title": "read", "status": "in_progress"});
        assert_eq!(tool_fields(&created), (Some("read".to_string()), Some("in_progress".to_string())));
        let empty = json!({"title": "", "status": ""});
        assert_eq!(tool_fields(&empty), (None, None));
    }

    #[test]
    fn tool_details_keeps_raw_input_and_collects_text_output() {
        let call = json!({
            "sessionUpdate": "tool_call", "toolCallId": "call-1", "title": "read",
            "kind": "other", "status": "in_progress",
            "rawInput": {"file_path": "D:\\kn\\README.md"}
        });
        let (input, output) = tool_details(&call);
        assert_eq!(input, Some(json!({"file_path": "D:\\kn\\README.md"})));
        assert_eq!(output, None);

        let done = json!({
            "sessionUpdate": "tool_call_update", "toolCallId": "call-1", "status": "completed",
            "content": [
                {"type": "content", "content": {"type": "text", "text": "第一段"}},
                {"type": "content", "content": {"type": "image", "data": "…"}}
            ]
        });
        let (input, output) = tool_details(&done);
        assert_eq!(input, None);
        assert_eq!(output.as_deref(), Some("第一段"));
    }

    #[test]
    fn tool_details_accepts_plain_text_blocks_and_string_input() {
        let update = json!({
            "rawInput": "{\"description\":\"看看 README\"}",
            "content": [{"type": "text", "text": "a"}, {"type": "text", "text": "b"}]
        });
        let (input, output) = tool_details(&update);
        assert_eq!(input, Some(json!("{\"description\":\"看看 README\"}")));
        assert_eq!(output.as_deref(), Some("a\nb"));
        let empty = json!({"content": [], "rawInput": null});
        assert_eq!(tool_details(&empty), (None, None));
    }

    #[test]
    fn bridge_disposed_message_is_recognized_with_case_and_spacing_variants() {
        assert!(is_bridge_disposed("the ACP bridge has been disposed"));
        assert!(is_bridge_disposed("Error: the  acp bridge  has been dispose"));
        assert!(is_bridge_disposed("the  acp   bridge  has been disposed"));
        assert!(is_bridge_disposed("ACP bridge disposed"));
        assert!(!is_bridge_disposed("Agent 进程已退出"));
        assert!(!is_bridge_disposed(""));
    }
}
