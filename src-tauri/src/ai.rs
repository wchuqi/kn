//! AI 写作助手：走 OpenAI 兼容接口（`/chat/completions`、`/images/generations`）。
//!
//! 请求放在 Rust 侧发，不是图省事：WebView 里 fetch 会被 CORS 挡住，密钥也更容易
//! 出现在页面里。这里只做转发和错误整理，模型、地址、密钥都由前端传进来。

use std::time::Duration;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const CHAT_TIMEOUT_SECS: u64 = 90;
const IMAGE_TIMEOUT_SECS: u64 = 180;
/// 拉模型列表只是问一句「你有哪些模型」，10 秒足够，卡住就别等了。
const MODELS_TIMEOUT_SECS: u64 = 10;
/// 下载回来的图片最大 20 MB，够用且不至于把内存吃光。
const IMAGE_MAX_BYTES: usize = 20 * 1024 * 1024;
/// 错误信息里带多少响应正文，够定位问题又不至于刷屏。
const ERROR_BODY_CHARS: usize = 240;
/// 用户点「停止」时给前端带回的固定文案，前端据此区分「主动停」和真出错。
pub const CANCELED: &str = "已停止";

/// 「停止生成」的开关：前端点停止 → `ai_cancel` 把标记置上；
/// 正在跑的请求在每个等待点醒来看一眼，置上了就收手，把半截结果留在页面上。
#[derive(Default)]
pub struct AiCancel {
    stopped: AtomicBool,
}

impl AiCancel {
    pub fn reset(&self) {
        self.stopped.store(false, Ordering::SeqCst);
    }

    pub fn stop(&self) {
        self.stopped.store(true, Ordering::SeqCst);
    }

    pub fn is_stopped(&self) -> bool {
        self.stopped.load(Ordering::SeqCst)
    }
}

/// 等到用户点停止为止（每 80ms 醒一次，够了，不必再引一个通知原语）。
async fn wait_stopped(cancel: &AiCancel) {
    while !cancel.is_stopped() {
        tokio::time::sleep(Duration::from_millis(80)).await;
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiConfig {
    pub(crate) base_url: String,
    /// 本地服务（Ollama 之类）允许空着。
    #[serde(default)]
    pub(crate) api_key: String,
}

#[derive(Deserialize, Serialize, Clone)]
pub struct AiMessage {
    role: String,
    content: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatRequest {
    config: AiConfig,
    model: String,
    messages: Vec<AiMessage>,
    #[serde(default)]
    temperature: Option<f64>,
    #[serde(default)]
    max_tokens: Option<u32>,
    /// 整轮对话的预算（个 token，粗略估算）。整篇模式动辄几万字，这里兜个底。
    #[serde(default)]
    context_tokens: Option<u32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageRequest {
    pub(crate) config: AiConfig,
    pub(crate) model: String,
    pub(crate) prompt: String,
    #[serde(default)]
    pub(crate) size: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageResult {
    /// base64（不含 `data:` 前缀）；服务只给 URL 时为空。
    pub(crate) b64: String,
    /// 有的服务（比如部分兼容实现）只返回图片地址。
    pub(crate) url: Option<String>,
}

/// 服务自己列的模型行。`display_name` 没给时回落成 id，前端好显示。
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ListedModel {
    id: String,
    display_name: String,
    /// 服务在列表里声明过的上下文容量；没声明就是 None，不猜。
    #[serde(skip_serializing_if = "Option::is_none")]
    context_window: Option<u64>,
}

/// `[choices][0][message][content]`，兼容字符串和「分段数组」两种写法。
fn chat_text(body: &Value) -> Result<String, String> {
    let content = body
        .pointer("/choices/0/message/content")
        .ok_or_else(|| "返回里没有正文".to_string())?;
    let text = match content {
        Value::String(text) => text.clone(),
        Value::Array(parts) => parts
            .iter()
            .filter_map(|part| {
                part.get("text")
                    .and_then(Value::as_str)
                    .or_else(|| part.as_str())
            })
            .collect::<Vec<_>>()
            .join(""),
        _ => return Err("返回的正文格式不认识".into()),
    };
    let text = text.trim().to_string();
    if text.is_empty() {
        return Err("模型返回了空内容".into());
    }
    Ok(text)
}

fn error_message(status: u16, body: &str) -> String {
    if let Ok(value) = serde_json::from_str::<Value>(body) {
        if let Some(message) = value.pointer("/error/message").and_then(Value::as_str) {
            return format!("{status}：{message}");
        }
    }
    let snippet: String = body.chars().take(ERROR_BODY_CHARS).collect();
    match status {
        401 | 403 => format!("{status}：密钥不对或没有权限（{snippet}）"),
        404 => format!("{status}：接口地址或模型名不对（{snippet}）"),
        429 => format!("{status}：请求太频繁或额度用完了（{snippet}）"),
        _ => format!("{status}：{snippet}"),
    }
}

fn client(secs: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(secs))
        .build()
        .map_err(|e| format!("网络初始化失败：{e}"))
}

/// 粗略估 token：中日韩字符大约一个字一个 token，其余按 4 字节 1 个。
fn estimate_tokens(text: &str) -> usize {
    let mut wide = 0usize;
    let mut narrow = 0usize;
    for ch in text.chars() {
        if ('\u{2e80}'..='\u{9fff}').contains(&ch) || ('\u{f900}'..='\u{faff}').contains(&ch) {
            wide += 1;
        } else {
            narrow += 1;
        }
    }
    wide + narrow.div_ceil(4)
}

/// 预算不够时从最长的消息里砍尾部，保留头尾——头是标记和开头，尾是「要求」那段。
fn clip(text: &str, budget_tokens: usize) -> String {
    const MARK: &str = "\n……（内容过长，中间省略）……\n";
    let mut start = 0usize;
    let mut end = text.len();
    loop {
        let candidate = &text[start..end];
        if estimate_tokens(candidate) <= budget_tokens || end.saturating_sub(start) <= 40 {
            return format!(
                "{}{}{}",
                if start > 0 { MARK } else { "" },
                candidate,
                if end < text.len() { MARK } else { "" }
            );
        }
        // 按超出量成比例地两头砍；用 char 边界保证不会切坏 UTF-8。
        let over = estimate_tokens(candidate).saturating_sub(budget_tokens);
        let cut = over.saturating_mul(4).max(16);
        let mut head_len = end.saturating_sub(start).saturating_sub(cut) / 2;
        while !text.is_char_boundary(start + head_len) {
            head_len -= 1;
        }
        start += head_len;
        let mut tail_len = end.saturating_sub(start) / 2;
        while !text.is_char_boundary(end - tail_len) {
            tail_len -= 1;
        }
        end -= tail_len;
    }
}

/// 按预算裁剪整轮对话：system 和最后一条（当前这轮的要求）原样保留，
/// 其余从最长的开始砍，直到总量进预算。多轮时历史太长，先砍的应该是旧对话。
fn fit_messages(messages: &mut [AiMessage], budget: usize) {
    fn total(messages: &[AiMessage]) -> usize {
        messages.iter().map(|m| estimate_tokens(&m.content)).sum()
    }
    let last = messages.len().saturating_sub(1);
    let mut guard = 0;
    while total(messages) > budget && guard < 64 {
        guard += 1;
        let Some(index) = messages
            .iter()
            .enumerate()
            .filter(|(index, m)| m.role != "system" && *index != last)
            .max_by_key(|(_, m)| m.content.len())
            .map(|(index, _)| index)
        else {
            break;
        };
        let over = total(messages).saturating_sub(budget);
        let target = budget / 8;
        let keep = estimate_tokens(&messages[index].content)
            .saturating_sub(over.max(target))
            .max(200);
        messages[index].content = clip(&messages[index].content, keep);
    }
}

/// 把「用户填的接口地址」拼成完整 URL；已经写了完整路径的就不重复拼。
fn endpoint(base: &str, path: &str) -> Result<String, String> {
    let base = base.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err("还没填接口地址".into());
    }
    if !(base.starts_with("http://") || base.starts_with("https://")) {
        return Err(format!("接口地址要以 http:// 或 https:// 开头：{base}"));
    }
    if base.ends_with(path) {
        return Ok(base.to_string());
    }
    Ok(format!("{base}{path}"))
}

/// 模型列表地址：用户常把完整的 `/chat/completions` 贴进「接口地址」，
/// 直接拼 `/models` 会拼出 `…/chat/completions/models`，所以先把生成类
/// 的路径尾巴剥掉，再拼 `/models`。
fn models_endpoint(base: &str) -> Result<String, String> {
    let base = base.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err("还没填接口地址".into());
    }
    if !(base.starts_with("http://") || base.starts_with("https://")) {
        return Err(format!("接口地址要以 http:// 或 https:// 开头：{base}"));
    }
    // 尾巴大小写不敏感地比一遍，切的时候仍按原字符串切，UTF-8 边界不动。
    const GENERATION: [&str; 4] = [
        "/chat/completions",
        "/completions",
        "/responses",
        "/messages",
    ];
    let lower = base.to_ascii_lowercase();
    let root = GENERATION
        .iter()
        .find_map(|suffix| lower.ends_with(suffix).then(|| &base[..base.len() - suffix.len()]))
        .unwrap_or(base)
        .trim_end_matches('/');
    if root.to_ascii_lowercase().ends_with("/models") {
        return Ok(root.to_string());
    }
    Ok(format!("{root}/models"))
}

/// 一行的模型 id：OpenAI/Anthropic 用 `id`，Google 用 `models/xxx` 形状的
/// `name`，个别网关（智谱 Responses）用 `slug`。统一去掉 `models/` 前缀，
/// 其余拼法原样保留。
fn listed_model_id(row: &Value) -> Option<String> {
    ["id", "slug", "name"].iter().find_map(|key| {
        let text = row.get(*key).and_then(Value::as_str)?.trim();
        let text = text.strip_prefix("models/").unwrap_or(text);
        (!text.is_empty()).then(|| text.to_string())
    })
}

/// 服务在模型列表里声明过的上下文容量：OpenAI/Anthropic 和 Google 的拼法
/// 各认一遍，只认正整数——缺省就是没声明，不替服务猜。
fn reported_context_window(row: &Value) -> Option<u64> {
    const KEYS: [&str; 4] = [
        "context_window",
        "context_length",
        "contextWindow",
        "inputTokenLimit",
    ];
    KEYS.iter()
        .find_map(|key| row.get(*key).and_then(Value::as_u64).filter(|n| *n > 0))
}

/// 把模型列表的返回体归一成一行行模型。认得三种形状：`{data:[…]}`
/// （OpenAI/Anthropic）、裸数组、`{models:[…]}`（Google、智谱 Responses）。
/// 按 id 去重并排序，最多留 500 个——再多对选模型也没用。纯函数。
fn normalize_models(body: &Value) -> Vec<ListedModel> {
    const MAX_MODELS: usize = 500;
    let rows: Vec<&Value> = match body {
        Value::Array(items) => items.iter().collect(),
        Value::Object(map) => ["data", "models"]
            .iter()
            .find_map(|key| map.get(*key).and_then(Value::as_array))
            .map(|items| items.iter().collect())
            .unwrap_or_default(),
        _ => Vec::new(),
    };
    let mut seen = std::collections::BTreeMap::new();
    for row in rows {
        let Some(id) = listed_model_id(row) else {
            continue;
        };
        if seen.contains_key(&id) {
            continue;
        }
        let display_name = ["display_name", "displayName"]
            .iter()
            .find_map(|key| row.get(*key).and_then(Value::as_str).map(str::trim))
            .filter(|name| !name.is_empty())
            .unwrap_or(id.as_str())
            .to_string();
        seen.insert(
            id.clone(),
            ListedModel {
                id,
                display_name,
                context_window: reported_context_window(row),
            },
        );
    }
    seen.into_values().take(MAX_MODELS).collect()
}

async fn fetch_models(config: &AiConfig) -> Result<Vec<ListedModel>, String> {
    let url = models_endpoint(&config.base_url)?;
    let mut request = client(MODELS_TIMEOUT_SECS)?.get(&url);
    if !config.api_key.trim().is_empty() {
        request = request.bearer_auth(config.api_key.trim());
    }
    let response = request.send().await.map_err(|e| {
        if e.is_timeout() {
            format!("拉取模型超时（{MODELS_TIMEOUT_SECS} 秒）：{url}")
        } else if e.is_connect() {
            format!("连不上 {url}：检查接口地址和网络")
        } else {
            format!("拉取模型失败：{e}")
        }
    })?;
    let status = response.status().as_u16();
    let text = response.text().await.unwrap_or_default();
    if !(200..300).contains(&status) {
        return Err(error_message(status, &text));
    }
    let value: Value = serde_json::from_str(&text).map_err(|e| {
        format!(
            "返回的不是 JSON（{e}）：{}",
            text.chars().take(160).collect::<String>()
        )
    })?;
    Ok(normalize_models(&value))
}

async fn post_json(
    url: &str,
    api_key: &str,
    body: &Value,
    secs: u64,
) -> Result<Value, String> {
    let mut request = client(secs)?.post(url).json(body);
    if !api_key.trim().is_empty() {
        request = request.bearer_auth(api_key.trim());
    }
    let response = request
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                format!("请求超时（{secs} 秒）：{url}")
            } else if e.is_connect() {
                format!("连不上 {url}：检查接口地址和网络")
            } else {
                format!("请求失败：{e}")
            }
        })?;
    let status = response.status().as_u16();
    let text = response.text().await.unwrap_or_default();
    if !(200..300).contains(&status) {
        return Err(error_message(status, &text));
    }
    serde_json::from_str::<Value>(&text)
        .map_err(|e| format!("返回的不是 JSON（{e}）：{}", text.chars().take(160).collect::<String>()))
}

/// 发一轮对话，返回模型写出来的正文（已去掉首尾空白）。
pub async fn chat(req: ChatRequest) -> Result<String, String> {
    if req.model.trim().is_empty() {
        return Err("还没填模型名".into());
    }
    let url = endpoint(&req.config.base_url, "/chat/completions")?;
    let mut messages = req.messages;
    // 给回复留出位置：预算里扣掉 max_tokens 和少量固定开销。
    if let Some(budget) = req.context_tokens {
        let reserve = req.max_tokens.unwrap_or(2048) as usize + 512;
        fit_messages(&mut messages, (budget as usize).saturating_sub(reserve).max(1024));
    }
    let mut body = json!({
        "model": req.model.trim(),
        "messages": messages,
    });
    if let Some(temperature) = req.temperature {
        body["temperature"] = json!(temperature.clamp(0.0, 2.0));
    }
    if let Some(max_tokens) = req.max_tokens {
        body["max_tokens"] = json!(max_tokens);
    }
    let value = post_json(&url, &req.config.api_key, &body, CHAT_TIMEOUT_SECS).await?;
    chat_text(&value)
}

/// 流式写一段。返回 `Ok(true)` 表示用户中途点了停止（已生成的部分仍留在页面上）。
pub async fn chat_stream(
    req: ChatRequest,
    app: tauri::AppHandle,
    cancel: &AiCancel,
) -> Result<bool, String> {
    if req.model.trim().is_empty() { return Err("还没填模型名".into()); }
    let url = endpoint(&req.config.base_url, "/chat/completions")?;
    let mut messages = req.messages;
    if let Some(budget) = req.context_tokens {
        let reserve = req.max_tokens.unwrap_or(2048) as usize + 512;
        fit_messages(&mut messages, (budget as usize).saturating_sub(reserve).max(1024));
    }
    let mut body = json!({ "model": req.model.trim(), "messages": messages, "stream": true });
    if let Some(temperature) = req.temperature { body["temperature"] = json!(temperature.clamp(0.0, 2.0)); }
    if let Some(max_tokens) = req.max_tokens { body["max_tokens"] = json!(max_tokens); }
    let mut request = client(CHAT_TIMEOUT_SECS)?.post(&url).json(&body);
    if !req.config.api_key.trim().is_empty() { request = request.bearer_auth(req.config.api_key.trim()); }
    // 等响应头的时候也要能停：模型半天不回，用户不该干等。
    let response = tokio::select! {
        result = request.send() => result.map_err(|e| if e.is_timeout() { format!("请求超时（{CHAT_TIMEOUT_SECS} 秒）：{url}") } else { format!("连接 AI 服务失败：{e}") })?,
        _ = wait_stopped(cancel) => return Ok(true),
    };
    let status = response.status().as_u16();
    if !(200..300).contains(&status) { return Err(error_message(status, &response.text().await.unwrap_or_default())); }
    use futures_util::StreamExt;
    let mut stream = response.bytes_stream();
    let mut buffer = String::new();
    let stopped = wait_stopped(cancel);
    tokio::pin!(stopped);
    loop {
        let next = tokio::select! {
            _ = &mut stopped => return Ok(true),
            next = stream.next() => next,
        };
        let Some(chunk) = next else { return Ok(false) };
        let chunk = chunk.map_err(|e| format!("读取 AI 流失败：{e}"))?;
        buffer.push_str(&String::from_utf8_lossy(&chunk));
        while let Some(end) = buffer.find('\n') {
            let line = buffer[..end].trim().to_string();
            buffer.drain(..=end);
            let Some(data) = line.strip_prefix("data:").map(str::trim) else { continue };
            if data == "[DONE]" { return Ok(false); }
            let value: Value = match serde_json::from_str(data) { Ok(value) => value, Err(_) => continue };
            if let Some(text) = value.pointer("/choices/0/delta/content").and_then(Value::as_str) {
                use tauri::Emitter;
                app.emit("ai-stream", text).map_err(|e| format!("无法显示 AI 输出：{e}"))?;
            }
            if value.pointer("/choices/0/finish_reason").and_then(Value::as_str).is_some() { return Ok(false); }
        }
    }
}

/// 生成一张图，返回 base64（或服务给的 URL）。用户点停止时返回 `Err(CANCELED)`。
pub async fn image(req: ImageRequest, cancel: &AiCancel) -> Result<ImageResult, String> {
    if req.model.trim().is_empty() {
        return Err("还没填图片模型名".into());
    }
    if req.prompt.trim().is_empty() {
        return Err("图片描述是空的".into());
    }
    let url = endpoint(&req.config.base_url, "/images/generations")?;
    let mut body = json!({
        "model": req.model.trim(),
        "prompt": req.prompt.trim(),
        "n": 1,
        "response_format": "b64_json",
    });
    if let Some(size) = req.size.filter(|s| !s.trim().is_empty()) {
        body["size"] = json!(size);
    }
    // 有的网关（New API 那类）不给 size 直接 500：「图片尺寸计费需要传 size」。
    // 先按标准请求发一遍，报错提到 size 就带上默认尺寸重试一次，省得用户自己猜。
    let stopped = wait_stopped(cancel);
    tokio::pin!(stopped);
    let value = match tokio::select! {
        result = post_json(&url, &req.config.api_key, &body, IMAGE_TIMEOUT_SECS) => result,
        _ = &mut stopped => return Err(CANCELED.into()),
    } {
        Ok(value) => value,
        Err(error) if error.to_lowercase().contains("size") => {
            body["size"] = json!("1024x1024");
            match tokio::select! {
                result = post_json(&url, &req.config.api_key, &body, IMAGE_TIMEOUT_SECS) => result,
                _ = &mut stopped => return Err(CANCELED.into()),
            } {
                Ok(value) => value,
                Err(error) => return Err(error),
            }
        }
        Err(error) => return Err(error),
    };
    let first = value
        .pointer("/data/0")
        .ok_or_else(|| "返回里没有图片".to_string())?;
    if let Some(b64) = first.get("b64_json").and_then(Value::as_str) {
        return Ok(ImageResult {
            b64: b64.to_string(),
            url: None,
        });
    }
    if let Some(url) = first.get("url").and_then(Value::as_str) {
        return Ok(ImageResult {
            b64: String::new(),
            url: Some(url.to_string()),
        });
    }
    Err("返回里没有 b64_json 或 url".into())
}

#[tauri::command]
pub async fn ai_chat(request: ChatRequest) -> Result<String, String> {
    chat(request).await
}

#[tauri::command]
pub async fn ai_chat_stream(
    app: tauri::AppHandle,
    state: tauri::State<'_, AiCancel>,
    request: ChatRequest,
) -> Result<bool, String> {
    state.reset();
    chat_stream(request, app, &state).await
}

/// 原文引用的 AI 伴读（PLAN §143）：把带 `[S#]` 原文段落的消息送进同一条流式通路。
///
/// 与 `ai_chat_stream` 共用 `AiCancel`，所以「停止」对伴读同样有效；
/// 单独成一个命令是为了验收时能分辨普通写作请求与伴读请求，
/// 也方便以后在 Rust 侧给伴读加独立的上下文预算策略而不影响写作面板。
#[tauri::command]
pub async fn companion_ask_stream(
    app: tauri::AppHandle,
    state: tauri::State<'_, AiCancel>,
    request: ChatRequest,
) -> Result<bool, String> {
    state.reset();
    chat_stream(request, app, &state).await
}

/// 服务只返回 URL 时，由 Rust 侧把图片下载下来。
#[tauri::command]
pub async fn ai_download(url: String) -> Result<Vec<u8>, String> {
    let url = url.trim();
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err(format!("图片地址不是 http(s)：{url}"));
    }
    let response = client(60)?
        .get(url)
        .send()
        .await
        .map_err(|e| format!("下载图片失败：{e}"))?;
    let status = response.status().as_u16();
    if !(200..300).contains(&status) {
        let body = response.text().await.unwrap_or_default();
        return Err(error_message(status, &body));
    }
    let bytes = response
        .bytes()
        .await
        .map_err(|e| format!("读取图片失败：{e}"))?;
    if bytes.len() > IMAGE_MAX_BYTES {
        return Err(format!(
            "图片太大（{:.1} MB），上限 20 MB",
            bytes.len() as f64 / 1_048_576.0
        ));
    }
    Ok(bytes.to_vec())
}

#[tauri::command]
pub async fn ai_image(
    state: tauri::State<'_, AiCancel>,
    request: ImageRequest,
) -> Result<ImageResult, String> {
    state.reset();
    image(request, &state).await
}

/// 前端点「停止」：把标记置上，正在跑的请求自己收手。
#[tauri::command]
pub fn ai_cancel(state: tauri::State<'_, AiCancel>) {
    state.stop();
}

/// 设置页的「测试连接」：发一条最短的请求，能通就行。
#[tauri::command]
pub async fn ai_test(config: AiConfig, model: String) -> Result<String, String> {
    let text = chat(ChatRequest {
        config,
        model,
        messages: vec![AiMessage {
            role: "user".into(),
            content: "回复「OK」两个字。".into(),
        }],
        temperature: Some(0.0),
        max_tokens: Some(16),
        context_tokens: None,
    })
    .await?;
    Ok(text)
}

/// 设置页的「拉取模型」：问服务它自己有哪些模型，省得手打 id。
///
/// 服务没实现 `/models`（有的网关只给生成接口）或返回了空列表不算错，
/// 由前端提示「手动填模型名」。
#[tauri::command]
pub async fn ai_list_models(config: AiConfig) -> Result<Vec<ListedModel>, String> {
    fetch_models(&config).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cancel_flag_resets_and_stops() {
        let cancel = AiCancel::default();
        assert!(!cancel.is_stopped());
        cancel.stop();
        assert!(cancel.is_stopped());
        // 下一次生成开始时会复位，用户还能接着用。
        cancel.reset();
        assert!(!cancel.is_stopped());
    }

    #[test]
    fn fit_messages_keeps_companion_question_and_system() {
        // 伴读的第一条消息里塞了整篇原文段落，超出预算时只能砍掉中间的旧上下文，
        // system 规则与最后一条提问必须完整保留，否则模型收不到「用 [S#] 标注」的约束。
        let sources = "字".repeat(30000);
        let mut messages = vec![
            msg("system", "你是 KN 的原文伴读助手。"),
            msg("user", &format!("<原文段落>\n[S1] {sources}\n</原文段落>")),
            msg("assistant", "好的，请提问。"),
            msg("user", "这篇讲了什么？"),
        ];
        fit_messages(&mut messages, 4000);
        assert_eq!(messages[0].content, "你是 KN 的原文伴读助手。");
        let last = messages.last().unwrap();
        assert_eq!(last.content, "这篇讲了什么？");
        assert!(messages.iter().all(|m| estimate_tokens(&m.content) < 4000));
    }

    #[test]
    fn endpoints_join_and_passthrough() {
        assert_eq!(
            endpoint("https://api.openai.com/v1", "/chat/completions").unwrap(),
            "https://api.openai.com/v1/chat/completions"
        );
        assert_eq!(
            endpoint("https://api.openai.com/v1/", "/chat/completions").unwrap(),
            "https://api.openai.com/v1/chat/completions"
        );
        // 用户直接把完整地址贴进来也认。
        assert_eq!(
            endpoint("http://127.0.0.1:1234/v1/chat/completions", "/chat/completions").unwrap(),
            "http://127.0.0.1:1234/v1/chat/completions"
        );
        assert!(endpoint("", "/chat/completions").is_err());
        assert!(endpoint("api.openai.com", "/chat/completions").is_err());
    }

    #[test]
    fn chat_text_handles_string_and_parts() {
        let plain = json!({ "choices": [{ "message": { "content": " 你好 " } }] });
        assert_eq!(chat_text(&plain).unwrap(), "你好");

        let parts = json!({
            "choices": [{
                "message": {
                    "content": [
                        { "type": "text", "text": "第一段" },
                        { "type": "text", "text": "第二段" }
                    ]
                }
            }]
        });
        assert_eq!(chat_text(&parts).unwrap(), "第一段第二段");

        let empty = json!({ "choices": [{ "message": { "content": "   " } }] });
        assert!(chat_text(&empty).is_err());
        let missing = json!({});
        assert!(chat_text(&missing).is_err());
    }

    #[test]
    fn error_message_prefers_api_message() {
        let body = r#"{"error":{"message":"Incorrect API key provided"}}"#;
        assert_eq!(error_message(401, body), "401：Incorrect API key provided");
        // 不是 JSON 时截断正文并给出人话提示。
        let text = error_message(429, "slow down");
        assert!(text.starts_with("429：请求太频繁"));
        assert!(text.contains("slow down"));
    }

    #[test]
    fn image_result_parses_b64_and_url() {
        let b64 = json!({ "data": [{ "b64_json": "AAA" }] });
        let first = b64.pointer("/data/0").unwrap();
        assert_eq!(
            first.get("b64_json").and_then(Value::as_str),
            Some("AAA")
        );
        let url = json!({ "data": [{ "url": "https://x/y.png" }] });
        assert_eq!(
            url.pointer("/data/0")
                .and_then(|v| v.get("url"))
                .and_then(Value::as_str),
            Some("https://x/y.png")
        );
    }

    #[test]
    fn models_endpoint_strips_generation_path() {
        assert_eq!(
            models_endpoint("https://api.openai.com/v1").unwrap(),
            "https://api.openai.com/v1/models"
        );
        assert_eq!(
            models_endpoint("https://api.openai.com/v1/").unwrap(),
            "https://api.openai.com/v1/models"
        );
        // 用户把完整地址贴进来是常事，别拼成 …/chat/completions/models。
        assert_eq!(
            models_endpoint("https://api.commandcode.ai/provider/v1/chat/completions").unwrap(),
            "https://api.commandcode.ai/provider/v1/models"
        );
        assert_eq!(
            models_endpoint("https://host/v1/models").unwrap(),
            "https://host/v1/models"
        );
        assert!(models_endpoint("").is_err());
        assert!(models_endpoint("api.openai.com/v1").is_err());
    }

    #[test]
    fn normalize_models_reads_three_shapes() {
        // OpenAI 形状：display_name / context_window 可能空或 null，回落成 id。
        let openai = json!({ "object": "list", "data": [
            { "id": "gpt-4o", "display_name": "", "context_window": null },
            { "id": "gpt-4o-mini", "display_name": "4o mini", "context_window": 128000 },
            { "id": "gpt-4o" }
        ]});
        let models = normalize_models(&openai);
        assert_eq!(models.len(), 2);
        assert_eq!(models[0].id, "gpt-4o");
        assert_eq!(models[0].display_name, "gpt-4o");
        assert_eq!(models[0].context_window, None);
        assert_eq!(models[1].display_name, "4o mini");
        assert_eq!(models[1].context_window, Some(128000));

        // 裸数组按 id 排序。
        let bare = json!([{ "id": "b" }, { "id": "a" }, { "id": "a" }]);
        let ids: Vec<_> = normalize_models(&bare).into_iter().map(|m| m.id).collect();
        assert_eq!(ids, ["a", "b"]);

        // Google 的 models/ 前缀和 inputTokenLimit。
        let google = json!({ "models": [{ "name": "models/gemini-pro", "inputTokenLimit": 1000000 }] });
        let models = normalize_models(&google);
        assert_eq!(models[0].id, "gemini-pro");
        assert_eq!(models[0].display_name, "gemini-pro");
        assert_eq!(models[0].context_window, Some(1000000));

        // 智谱 Responses 的 slug。
        let slug = json!({ "models": [{ "slug": "glm-4" }] });
        assert_eq!(normalize_models(&slug)[0].id, "glm-4");

        assert!(normalize_models(&json!({})).is_empty());
    }

    fn msg(role: &str, text: &str) -> AiMessage {
        AiMessage {
            role: role.into(),
            content: text.into(),
        }
    }

    #[test]
    fn fit_messages_keeps_system_and_last_turn() {
        let long = "字".repeat(5000);
        let mut messages = vec![
            msg("system", "你是写作助手。"),
            msg("user", &long),
            msg("assistant", &long),
            msg("user", "<要求>\n再说一遍。\n</要求>"),
        ];
        fit_messages(&mut messages, 3000);
        assert_eq!(messages[0].content, "你是写作助手。");
        // 当前这轮的要求一个字都不能少，否则模型不知道要干什么。
        assert_eq!(messages[3].content, "<要求>\n再说一遍。\n</要求>");
        // 预算超了就先砍旧对话。
        assert!(estimate_tokens(&messages[1].content) < 5000);
        let total: usize = messages.iter().map(|m| estimate_tokens(&m.content)).sum();
        assert!(total <= 3000);
    }
}
