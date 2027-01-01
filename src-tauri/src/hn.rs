//! Hacker News 精读（PLAN §141，Sip 路线图 P5 剩余项）。
//!
//! 直接改编 Sip `ext/sip-native/src/hn.rs` 的领域类型（`HnStory` / `HnComment` / `HnBestComment`）、
//! `heat_score` / `product_score` / `score_comment` / `select_best_comments` 的评分口径与
//! `ext/sip-native/src/hn_discussion.rs` 的评论分层抽样思路（顶层 + 每楼最多两条高信号回复 + 偏远楼主回复），
//! 见 `third_party/sip/README.md`。
//!
//! KN 适配：
//! - 不依赖 Sip 的云端快照 `hn.qiaomu.ai` 与 SQLite 缓存，直接访问官方 Firebase API
//!   （`topstories` / `beststories` / `newstories` / `askstories` / `showstories` 与 `item/<id>.json`）；
//! - 端点可由环境变量 `KN_HN_API_BASE` / `KN_HN_WEB_BASE` 或调试命令 `hn_set_endpoints` 覆盖，
//!   验收脚本用本机临时 HTTP 服务器充当 Firebase，不连外网；
//! - 状态不落盘：`hn_list` 每次实时拉榜单（最多 30 条），`hn_story` 实时拉帖子 + 评论树，
//!   存为笔记由前端纯函数生成 Markdown 后走既有 `writeTextFile` 写入 `剪藏/`。

use std::future::Future;
use std::pin::Pin;
use std::sync::Mutex;
use std::time::Duration;

use futures_util::future::join_all;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const HN_API_BASE_DEFAULT: &str = "https://hacker-news.firebaseio.com/v0";
pub const HN_WEB_BASE_DEFAULT: &str = "https://news.ycombinator.com/item?id=";
const HN_TIMEOUT_SECS: u64 = 12;
const MAX_FETCH_BYTES: usize = 4 * 1024 * 1024;
const MAX_STORIES_DEFAULT: usize = 30;
const MAX_STORIES: usize = 60;
const MAX_COMMENTS: usize = 80;
const MAX_DEPTH: u8 = 4;
const MAX_KIDS_PER_LEVEL: usize = 40;

/// 调试 / 验收用的端点覆盖（None 表示读环境变量或默认值）。
static HN_ENDPOINTS: Mutex<Option<(String, String)>> = Mutex::new(None);

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HnEndpoints {
    pub api_base: String,
    pub web_base: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HnStory {
    pub id: String,
    pub title: String,
    /// 外链原文地址；自帖（Ask HN / Show HN 等）等于讨论地址。
    pub url: String,
    pub comments_url: String,
    pub domain: String,
    pub author: String,
    pub points: i64,
    pub comments: i64,
    #[serde(default)]
    pub published_at: Option<String>,
    /// 发布时间（毫秒，UTC）。
    pub published_ts: i64,
    /// 自帖正文（纯文本），没有为空串。
    #[serde(default)]
    pub story_text: String,
    /// 榜单序号（从 1 开始）。
    pub rank: usize,
    #[serde(default)]
    pub is_self_post: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HnComment {
    pub id: String,
    pub author: String,
    pub text_html: String,
    pub text_plain: String,
    pub url: String,
    #[serde(default)]
    pub published_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reply_to: Option<String>,
    #[serde(default)]
    pub depth: u8,
    #[serde(default)]
    pub is_op: bool,
    /// 评论信号分（Sip `score_comment` 口径）；低信号或过短为 0。
    #[serde(default)]
    pub score: i32,
    #[serde(default)]
    pub reply_count: usize,
    #[serde(default)]
    pub deleted: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HnListResult {
    pub kind: String,
    pub stories: Vec<HnStory>,
    pub fetched_at: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HnStoryDetail {
    pub story: HnStory,
    /// 评论先序展开（顶层在前、回复紧跟其父楼），最多 80 条、深度 4。
    pub comments: Vec<HnComment>,
    /// 信号最高的评论（最多 4 条，score > 0）。
    pub best_comments: Vec<HnComment>,
    pub fetched_at: String,
}

/* ── 端点 ───────────────────────────────────────────── */

fn env_or(name: &str, fallback: &str) -> String {
    std::env::var(name)
        .ok()
        .map(|s| s.trim().trim_end_matches('/').to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| fallback.trim_end_matches('/').to_string())
}

fn current_endpoints() -> HnEndpoints {
    if let Some((api, web)) = HN_ENDPOINTS.lock().unwrap_or_else(|e| e.into_inner()).clone() {
        return HnEndpoints {
            api_base: api,
            web_base: web,
        };
    }
    HnEndpoints {
        api_base: env_or("KN_HN_API_BASE", HN_API_BASE_DEFAULT),
        web_base: env_or("KN_HN_WEB_BASE", HN_WEB_BASE_DEFAULT),
    }
}

fn check_base(raw: &str, field: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err(format!("{field} 不能为空"));
    }
    let parsed = reqwest::Url::parse(trimmed).map_err(|_| format!("{field} 不是合法网址"))?;
    match parsed.scheme() {
        "http" | "https" => Ok(trimmed.to_string()),
        _ => Err(format!("{field} 只支持 http:// 或 https://")),
    }
}

/// 调试 / 验收钩子：覆盖 Hacker News 端点（传空则恢复环境变量 / 默认值）。
#[tauri::command]
pub fn hn_set_endpoints(api_base: Option<String>, web_base: Option<String>) -> Result<HnEndpoints, String> {
    let api = api_base.as_deref().map(str::trim).unwrap_or("");
    let web = web_base.as_deref().map(str::trim).unwrap_or("");
    if api.is_empty() && web.is_empty() {
        *HN_ENDPOINTS.lock().unwrap_or_else(|e| e.into_inner()) = None;
        return Ok(current_endpoints());
    }
    let api = check_base(api, "apiBase")?;
    let web = check_base(web, "webBase")?;
    *HN_ENDPOINTS.lock().unwrap_or_else(|e| e.into_inner()) = Some((api, web));
    Ok(current_endpoints())
}

#[tauri::command]
pub fn hn_endpoints() -> HnEndpoints {
    current_endpoints()
}

/* ── HTTP ───────────────────────────────────────────── */

fn fetch_error(err: reqwest::Error) -> String {
    if err.is_timeout() {
        "请求超时（网络慢或 Hacker News 没有响应）".to_string()
    } else if err.is_connect() {
        "连接失败（检查网络后重试）".to_string()
    } else {
        format!("网络请求失败：{err}")
    }
}

fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(HN_TIMEOUT_SECS))
        .user_agent("KN/0.1 (+Tauri; hacker news reader)")
        .build()
        .map_err(|e| format!("网络初始化失败：{e}"))
}

async fn fetch_json(client: &reqwest::Client, url: &str) -> Result<Value, String> {
    let parsed = reqwest::Url::parse(url).map_err(|_| "Hacker News 地址格式不正确".to_string())?;
    let response = client.get(parsed).send().await.map_err(fetch_error)?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!("抓取失败：HTTP {}", status.as_u16()));
    }
    if response.content_length().is_some_and(|len| len > MAX_FETCH_BYTES as u64) {
        return Err("Hacker News 响应过大（超过 4 MB）".to_string());
    }
    let text = response.text().await.map_err(fetch_error)?;
    if text.len() > MAX_FETCH_BYTES {
        return Err("Hacker News 响应过大（超过 4 MB）".to_string());
    }
    serde_json::from_str(&text).map_err(|e| format!("Hacker News 返回的不是合法 JSON：{e}"))
}

/* ── 文本与时间 ─────────────────────────────────────── */

fn strip_html(html: &str) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    let mut chars = html.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '<' {
            in_tag = true;
            continue;
        }
        if ch == '>' && in_tag {
            in_tag = false;
            continue;
        }
        if in_tag {
            continue;
        }
        if ch == '&' {
            let mut entity = String::new();
            let mut terminated = false;
            while let Some(&next) = chars.peek() {
                if next == ';' && !entity.is_empty() && entity.len() < 10 {
                    chars.next();
                    terminated = true;
                    break;
                }
                if next == ' ' || next == '<' || next == '&' || next == '\n' {
                    break;
                }
                entity.push(next);
                chars.next();
            }
            let decoded: Option<String> = match entity.as_str() {
                "amp" => Some("&".to_string()),
                "lt" => Some("<".to_string()),
                "gt" => Some(">".to_string()),
                "quot" => Some("\"".to_string()),
                "apos" | "#39" | "#x27" => Some("'".to_string()),
                "nbsp" => Some(" ".to_string()),
                "mdash" => Some("—".to_string()),
                "ndash" => Some("–".to_string()),
                "hellip" => Some("…".to_string()),
                "rsquo" => Some("’".to_string()),
                "lsquo" => Some("‘".to_string()),
                "ldquo" => Some("“".to_string()),
                "rdquo" => Some("”".to_string()),
                other => {
                    let num = if let Some(hex) = other.strip_prefix("#x").or_else(|| other.strip_prefix("#X")) {
                        u32::from_str_radix(hex, 16).ok()
                    } else if let Some(dec) = other.strip_prefix('#') {
                        dec.parse::<u32>().ok()
                    } else {
                        None
                    };
                    num.and_then(char::from_u32).map(|c| c.to_string())
                }
            };
            if let Some(text) = decoded {
                out.push_str(&text);
            } else {
                out.push('&');
                out.push_str(&entity);
                if terminated {
                    out.push(';');
                }
            }
            continue;
        }
        if ch == '\r' {
            continue;
        }
        out.push(ch);
    }
    out
}

fn plain_lines(html: &str) -> String {
    let with_breaks = html
        .replace("<br />", "\n")
        .replace("<br/>", "\n")
        .replace("<br>", "\n")
        .replace("</p>", "\n\n");
    let text = strip_html(&with_breaks);
    text.replace('\r', "")
        .lines()
        .map(|line| line.trim_end())
        .collect::<Vec<_>>()
        .join("\n")
        .trim()
        .to_string()
}

fn host_of(url: &str) -> String {
    reqwest::Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(|h| h.to_ascii_lowercase()))
        .map(|h| h.strip_prefix("www.").unwrap_or(&h).to_string())
        .unwrap_or_default()
}

fn ts_ms_to_iso(ts_sec: i64) -> Option<String> {
    if ts_sec <= 0 {
        return None;
    }
    chrono::DateTime::from_timestamp(ts_sec, 0).map(|d| d.to_rfc3339())
}

fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

fn id_string(value: &Value) -> Option<String> {
    match value {
        Value::Number(n) => Some(n.to_string()),
        Value::String(s) if !s.trim().is_empty() => Some(s.trim().to_string()),
        _ => None,
    }
}

fn value_i64(value: &Value, key: &str) -> i64 {
    match value.get(key) {
        Some(Value::Number(n)) => n.as_i64().unwrap_or(0),
        Some(Value::String(s)) => s.trim().parse::<i64>().unwrap_or(0),
        _ => 0,
    }
}

fn value_ts_sec(value: &Value) -> i64 {
    value_i64(value, "time").max(0)
}

/* ── 评分（直接改编 Sip hn.rs / hn_discussion.rs） ── */

fn reasoning_re() -> &'static Regex {
    use std::sync::OnceLock;
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)因为|所以|但是|不过|问题|经验|建议|取舍|权衡|风险|成本|实践|原因|对比|反例|性能|延迟|调试|维护|部署|however|because|trade-?off|experience|latency|debug|cost|risk|maintain|deploy|performance").unwrap()
    })
}

fn low_signal_re() -> &'static Regex {
    use std::sync::OnceLock;
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)^\s*(thanks|thank you|哈哈|呵呵|lol|agree|same|\+1|this\.?|cool|nice)\b").unwrap()
    })
}

fn substantive_re() -> &'static Regex {
    use std::sync::OnceLock;
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)[。！？.!?]|因为|所以|但是|不过|如果|when|because|but|however|if").unwrap())
}

/// Sip `score_comment`（`ext/sip-native/src/hn.rs:393-443`）的 KN 版：没有译文层，直接按原文长度与信号词打分。
pub fn score_comment(text_plain: &str) -> i32 {
    let text = text_plain.trim();
    let len = text.chars().count() as i32;
    if len < 18 {
        return 0;
    }
    let has_link = text.contains("http") || text.contains("www.");
    let low_signal = low_signal_re().is_match(text);
    let fb = if low_signal && len < 80 {
        0
    } else {
        let mut s = (len / 22).min(28);
        if reasoning_re().is_match(text) {
            s += 8;
        }
        if substantive_re().is_match(text) {
            s += 4;
        }
        if has_link {
            s += 3;
        }
        if len > 1200 {
            s -= 6;
        }
        if low_signal {
            s -= 10;
        }
        s.max(0)
    };
    let mut primary = if len >= 80 { (len / 18).min(60) } else { 0 };
    if text.contains('?') || text.contains('？') {
        primary += 4;
    }
    if reasoning_re().is_match(text) {
        primary += 12;
    }
    if has_link {
        primary += 3;
    }
    if len > 900 {
        primary -= 8;
    }
    if low_signal {
        primary -= 10;
    }
    fb.max(primary.max(0))
}

/// Sip `heat_score`（`hn.rs:369-371`）：热度 = 分数 × 1.15 + 评论 × 2.4 − 时龄（小时，至少 1）× 1.6。
pub fn heat_score(points: i64, comments: i64, age_hours: f64) -> f64 {
    (points as f64) * 1.15 + (comments as f64) * 2.4 - age_hours.max(1.0) * 1.6
}

fn is_low_signal_comment(plain: &str) -> bool {
    let trimmed = plain.trim();
    if trimmed.is_empty() {
        return true;
    }
    if trimmed.chars().count() < 16 {
        return true;
    }
    low_signal_re().is_match(trimmed)
}

fn reply_signal_score(plain: &str, is_op: bool) -> i32 {
    let mut s = (plain.trim().chars().count() as i32).min(600) / 10;
    if is_op {
        s += 1000;
    }
    if reasoning_re().is_match(plain) {
        s += 30;
    }
    if plain.contains("http://") || plain.contains("https://") {
        s += 15;
    }
    s
}

/* ── 解析 ───────────────────────────────────────────── */

fn parse_story(value: &Value, rank: usize, web_base: &str) -> Option<HnStory> {
    if value.get("deleted").and_then(Value::as_bool) == Some(true)
        || value.get("dead").and_then(Value::as_bool) == Some(true)
    {
        return None;
    }
    let kind = value.get("type").and_then(Value::as_str).unwrap_or("story");
    if !matches!(kind, "story" | "job" | "poll" | "pollopt") {
        return None;
    }
    let id = id_string(value.get("id")?)?;
    let title = value.get("title").and_then(Value::as_str).unwrap_or("").trim().to_string();
    if title.is_empty() {
        return None;
    }
    let comments_url = format!("{web_base}{id}");
    let ext = value
        .get("url")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let is_self_post = match &ext {
        None => true,
        Some(u) => u.contains("news.ycombinator.com/item?id=") && u.contains(&id),
    };
    let url = ext.unwrap_or_else(|| comments_url.clone());
    let ts_sec = value_ts_sec(value);
    Some(HnStory {
        id,
        title,
        domain: if is_self_post { String::new() } else { host_of(&url) },
        url,
        comments_url,
        author: value.get("by").and_then(Value::as_str).unwrap_or("hn").trim().to_string(),
        points: value_i64(value, "score").max(0),
        comments: value_i64(value, "descendants").max(0),
        published_at: ts_ms_to_iso(ts_sec),
        published_ts: ts_sec.max(0) * 1000,
        story_text: value
            .get("text")
            .and_then(Value::as_str)
            .map(plain_lines)
            .unwrap_or_default(),
        rank,
        is_self_post,
    })
}

fn parse_comment(
    value: &Value,
    story_author: &str,
    parent_id: Option<String>,
    reply_to: Option<String>,
    depth: u8,
    web_base: &str,
) -> Option<HnComment> {
    let id = id_string(value.get("id")?)?;
    let deleted = value.get("deleted").and_then(Value::as_bool) == Some(true)
        || value.get("dead").and_then(Value::as_bool) == Some(true);
    let text_html = value.get("text").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let text_plain = plain_lines(&text_html);
    if text_plain.is_empty() && !deleted {
        return None;
    }
    let author = value
        .get("by")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("anon")
        .to_string();
    let is_op = !story_author.trim().is_empty() && author.eq_ignore_ascii_case(story_author.trim());
    let ts_sec = value_ts_sec(value);
    let score = if deleted { 0 } else { score_comment(&text_plain) };
    let reply_count = value.get("kids").and_then(Value::as_array).map(|a| a.len()).unwrap_or(0);
    Some(HnComment {
        id: id.clone(),
        author,
        text_html: if deleted { String::new() } else { text_html },
        text_plain,
        url: format!("{web_base}{id}"),
        published_at: ts_ms_to_iso(ts_sec),
        parent_id,
        reply_to,
        depth,
        is_op,
        score,
        reply_count,
        deleted,
    })
}

fn kid_ids(value: &Value) -> Vec<String> {
    value
        .get("kids")
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(id_string).collect())
        .unwrap_or_default()
}

/// 选信号最高的评论（Sip `select_best_comments` 口径：score > 0，score 降序、时间升序，取前 limit 条）。
pub fn select_best_comments(comments: &[HnComment], limit: usize) -> Vec<HnComment> {
    let mut scored: Vec<HnComment> = comments.iter().filter(|c| c.score > 0).cloned().collect();
    scored.sort_by(|a, b| {
        b.score
            .cmp(&a.score)
            .then_with(|| a.published_at.cmp(&b.published_at))
            .then_with(|| a.id.cmp(&b.id))
    });
    scored.truncate(limit);
    scored
}

fn kind_endpoint(kind: &str) -> Result<(&'static str, &'static str), String> {
    match kind.trim() {
        "" | "top" => Ok(("topstories", "top")),
        "best" => Ok(("beststories", "best")),
        "new" => Ok(("newstories", "new")),
        "ask" => Ok(("askstories", "ask")),
        "show" => Ok(("showstories", "show")),
        other => Err(format!("不支持的 Hacker News 榜单：{other}")),
    }
}

/* ── 命令 ───────────────────────────────────────────── */

/// 拉取 Hacker News 榜单（默认首页热帖 30 条；支持 top / best / new / ask / show）。
#[tauri::command]
pub async fn hn_list(kind: Option<String>, limit: Option<usize>) -> Result<HnListResult, String> {
    let (endpoint, canonical) = kind_endpoint(kind.as_deref().unwrap_or("top"))?;
    let limit = limit.unwrap_or(MAX_STORIES_DEFAULT).clamp(1, MAX_STORIES);
    let endpoints = current_endpoints();
    let client = http_client()?;
    let ids_value = fetch_json(&client, &format!("{}/{endpoint}.json", endpoints.api_base)).await?;
    let ids: Vec<String> = ids_value
        .as_array()
        .map(|arr| arr.iter().filter_map(id_string).take(limit).collect())
        .unwrap_or_default();
    if ids.is_empty() {
        return Err("Hacker News 榜单暂时为空，稍后再试".to_string());
    }
    let mut stories: Vec<HnStory> = Vec::new();
    for chunk in ids.chunks(8) {
        let futures = chunk.iter().map(|id| {
            let client = client.clone();
            let url = format!("{}/item/{id}.json", endpoints.api_base);
            async move { fetch_json(&client, &url).await }
        });
        for result in join_all(futures).await {
            if let Ok(value) = result {
                let rank = stories.len() + 1;
                if let Some(story) = parse_story(&value, rank, &endpoints.web_base) {
                    stories.push(story);
                }
            }
        }
    }
    if stories.is_empty() {
        return Err("没有取到任何 Hacker News 帖子（榜单为空或全部是失效条目）".to_string());
    }
    Ok(HnListResult {
        kind: canonical.to_string(),
        stories,
        fetched_at: now_iso(),
    })
}

type BoxFut<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

fn walk_comments<'a>(
    client: &'a reqwest::Client,
    api_base: &'a str,
    web_base: &'a str,
    kids: Vec<String>,
    story_author: &'a str,
    parent_id: Option<String>,
    reply_to: Option<String>,
    depth: u8,
    out: &'a mut Vec<HnComment>,
) -> BoxFut<'a, ()> {
    Box::pin(async move {
        if depth > MAX_DEPTH || out.len() >= MAX_COMMENTS || kids.is_empty() {
            return;
        }
        let targets: Vec<String> = kids.into_iter().take(MAX_KIDS_PER_LEVEL).collect();
        for chunk in targets.chunks(8) {
            if out.len() >= MAX_COMMENTS {
                return;
            }
            let futures = chunk.iter().map(|id| {
                let url = format!("{api_base}/item/{id}.json");
                async move { (id.clone(), fetch_json(client, &url).await) }
            });
            let results = join_all(futures).await;
            for (id, result) in results {
                if out.len() >= MAX_COMMENTS {
                    return;
                }
                let value = match result {
                    Ok(value) if !value.is_null() => value,
                    _ => continue,
                };
                let cid = value.get("id").and_then(id_string).unwrap_or_else(|| id.clone());
                let author = value
                    .get("by")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string);
                let deleted = value.get("deleted").and_then(Value::as_bool) == Some(true)
                    || value.get("dead").and_then(Value::as_bool) == Some(true);
                match parse_comment(&value, story_author, parent_id.clone(), reply_to.clone(), depth, web_base) {
                    Some(parsed) => out.push(parsed),
                    None if deleted => out.push(HnComment {
                        id: cid.clone(),
                        author: author.unwrap_or_else(|| "anon".to_string()),
                        text_html: String::new(),
                        text_plain: String::new(),
                        url: format!("{web_base}{cid}"),
                        published_at: ts_ms_to_iso(value_ts_sec(&value)),
                        parent_id: parent_id.clone(),
                        reply_to: reply_to.clone(),
                        depth,
                        is_op: false,
                        score: 0,
                        reply_count: kid_ids(&value).len(),
                        deleted: true,
                    }),
                    None => continue,
                }
                if depth < MAX_DEPTH && out.len() < MAX_COMMENTS {
                    let next_kids = kid_ids(&value);
                    if !next_kids.is_empty() {
                        let child_author = value
                            .get("by")
                            .and_then(Value::as_str)
                            .unwrap_or("")
                            .to_string();
                        walk_comments(
                            client,
                            api_base,
                            web_base,
                            next_kids,
                            story_author,
                            Some(cid),
                            Some(child_author),
                            depth + 1,
                            out,
                        )
                        .await;
                    }
                }
            }
        }
    })
}

/// 拉取单条帖子及其评论树（先序展开，最多 80 条、深度 4），并选信号最高的 4 条评论。
#[tauri::command]
pub async fn hn_story(id: String) -> Result<HnStoryDetail, String> {
    let id = id.trim().to_string();
    if id.is_empty() || id.len() > 14 || !id.chars().all(|c| c.is_ascii_digit()) {
        return Err("Hacker News 帖子 id 只能是数字".to_string());
    }
    let endpoints = current_endpoints();
    let client = http_client()?;
    let root = fetch_json(&client, &format!("{}/item/{id}.json", endpoints.api_base)).await?;
    if root.is_null() {
        return Err("这条 Hacker News 帖子不存在或已删除".to_string());
    }
    let story = parse_story(&root, 1, &endpoints.web_base)
        .ok_or_else(|| "这条 Hacker News 帖子已被删除或不是主贴".to_string())?;

    let mut comments: Vec<HnComment> = Vec::new();
    let story_author = story.author.clone();
    walk_comments(
        &client,
        &endpoints.api_base,
        &endpoints.web_base,
        kid_ids(&root),
        &story_author,
        Some(story.id.clone()),
        Some(story_author.clone()),
        0,
        &mut comments,
    )
    .await;
    let best_comments = select_best_comments(&comments, 4);
    Ok(HnStoryDetail {
        story,
        comments,
        best_comments,
        fetched_at: now_iso(),
    })
}

/// 给评论做「热楼摘要」用的纯函数：把先序评论按顶层楼分组统计（供前端/单测复用）。
pub fn top_level_threads(comments: &[HnComment]) -> Vec<usize> {
    let mut counts: Vec<usize> = Vec::new();
    for comment in comments {
        if comment.depth == 0 {
            counts.push(0);
        } else if let Some(last) = counts.last_mut() {
            *last += 1;
        }
    }
    counts
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn score_penalises_short_and_low_signal() {
        assert_eq!(score_comment(""), 0);
        assert_eq!(score_comment("nice"), 0);
        let strong = "The latency numbers in this benchmark are misleading because the connection pool was warm in one run and cold in the other; that trade-off changes the result by an order of magnitude.";
        let s = score_comment(strong);
        assert!(s > 20, "strong comment should score high, got {s}");
        assert!(score_comment(strong) > score_comment("I agree with this."));
    }

    #[test]
    fn best_comments_sorted_by_score_then_time() {
        let make = |id: &str, score: i32, at: &str| HnComment {
            id: id.to_string(),
            score,
            published_at: Some(at.to_string()),
            ..Default::default()
        };
        let comments = vec![
            make("1", 0, "2026-01-01T00:00:00Z"),
            make("2", 30, "2026-01-01T02:00:00Z"),
            make("3", 30, "2026-01-01T01:00:00Z"),
            make("4", 50, "2026-01-01T03:00:00Z"),
        ];
        let best = select_best_comments(&comments, 2);
        assert_eq!(best.len(), 2);
        assert_eq!(best[0].id, "4");
        assert_eq!(best[1].id, "3");
    }

    #[test]
    fn heat_score_matches_sip_formula() {
        let hot = heat_score(100, 50, 2.0);
        assert!((hot - (100.0 * 1.15 + 50.0 * 2.4 - 2.0 * 1.6)).abs() < 1e-6);
        // 时龄不足 1 小时按 1 小时扣。
        let fresh = heat_score(100, 0, 0.2);
        assert!((fresh - (115.0 - 1.6)).abs() < 1e-6);
    }

    #[test]
    fn parse_story_handles_self_post_and_link() {
        let linked = serde_json::json!({
            "id": 88600001, "by": "alice", "time": 1767200000, "type": "story",
            "title": "A link post", "url": "https://www.example.com/a?b=1", "score": 120, "descendants": 42
        });
        let story = parse_story(&linked, 1, "https://news.ycombinator.com/item?id=").unwrap();
        assert_eq!(story.id, "88600001");
        assert_eq!(story.domain, "example.com");
        assert!(!story.is_self_post);
        assert_eq!(story.points, 120);
        assert_eq!(story.comments, 42);
        assert_eq!(story.published_ts, 1767200000 * 1000);
        assert_eq!(story.comments_url, "https://news.ycombinator.com/item?id=88600001");
        assert_eq!(story.url, "https://www.example.com/a?b=1");

        let self_post = serde_json::json!({
            "id": 88600002, "by": "bob", "time": 1767200000, "type": "story",
            "title": "Ask HN: something?", "text": "<p>Hello &amp; welcome</p><p>line two</p>", "score": 5, "descendants": 3
        });
        let story = parse_story(&self_post, 2, "https://news.ycombinator.com/item?id=").unwrap();
        assert!(story.is_self_post);
        assert_eq!(story.url, story.comments_url);
        assert_eq!(story.domain, "");
        assert_eq!(story.story_text, "Hello & welcome\n\nline two");
    }

    #[test]
    fn parse_comment_marks_op_and_strips_html() {
        let value = serde_json::json!({
            "id": 1001, "by": "Alice", "time": 1767200100, "type": "comment",
            "text": "<p>I built this because the old tool was slow; see https://example.com/x</p>", "parent": 88600001, "kids": [1002, 1003]
        });
        let comment = parse_comment(&value, "alice", None, None, 0, "https://news.ycombinator.com/item?id=").unwrap();
        assert!(comment.is_op);
        assert_eq!(comment.reply_count, 2);
        assert!(comment.text_plain.contains("I built this"));
        assert!(comment.score > 0, "score={}", comment.score);
        assert_eq!(comment.url, "https://news.ycombinator.com/item?id=1001");
    }

    #[test]
    fn strip_html_keeps_unknown_entities_and_breaks() {
        assert_eq!(plain_lines("a &amp; b &unknown; c"), "a & b &unknown; c");
        assert_eq!(plain_lines("one<br>two<br/>three"), "one\ntwo\nthree");
        assert_eq!(plain_lines("<p>a</p><p>b</p>"), "a\n\nb");
    }

    #[test]
    fn kind_endpoint_maps_supported_kinds() {
        assert_eq!(kind_endpoint("top").unwrap().0, "topstories");
        assert_eq!(kind_endpoint("best").unwrap().0, "beststories");
        assert_eq!(kind_endpoint("new").unwrap().0, "newstories");
        assert_eq!(kind_endpoint("ask").unwrap().0, "askstories");
        assert_eq!(kind_endpoint("show").unwrap().0, "showstories");
        assert!(kind_endpoint("bogus").is_err());
        assert!(check_base("ftp://x", "apiBase").is_err());
        assert!(check_base("  ", "apiBase").is_err());
    }

    #[test]
    fn top_level_threads_counts_replies_per_thread() {
        let c = |depth: u8| HnComment { depth, ..Default::default() };
        assert_eq!(top_level_threads(&[c(0), c(1), c(1), c(0), c(1)]), vec![2, 1]);
    }
}
