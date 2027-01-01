//! 社交连接器（PLAN §150，Sip 路线图 P5「今日简报与连接器」剩余项）。
//!
//! 五个**公开、无需登录**的社交源：Reddit（子版块热帖 / 用户投稿）、GitHub（仓库搜索，按星数）、
//! Bluesky（公开作者动态）、V2EX（热门 / 节点主题）、Mastodon（账号公开动态）。只读抓取公开
//! JSON 接口，不登录、不读 Cookie、不写任何远端；每条结果都能存成库内 `剪藏/社交：<标题>.md`
//! （复用 `reader_save_clip`，与 Hacker News 精读同一条存笔记通路）。
//!
//! 来源与边界：
//! - 连接器清单与「平台 → 目标」的交互形态参考 Sip `ext/sip-native/src/social.rs` 的
//!   `SocialTarget` / `list_platform_specs`（`social.rs:286-332`、`:940-1010`）与
//!   `src/components/SocialPlatformTab.tsx`；Sip 的 `social.rs` 有 402 KB、14+ 平台，其中
//!   X / 微博 / 即刻 / 知乎 / 小红书 / Threads / B 站 / YouTube 等依赖登录 Cookie 或第三方
//!   付费 API（`social_twitterapi_key` / `social_weibo_cookie` / `social_x_cookie` /
//!   `social_jike_cookie` / `social_zhihu_cookie` / `social_xhs_cookie` / `social_reddit_cookie`），
//!   KN 不搬这些登录态连接器，也不搬 Sip 的 `social_discover.rs` / `social_filter.rs` 与
//!   `SocialStreamView.tsx` 的流式视图；只做五个公开 JSON 接口的只读连接器。
//! - 抓取、解析、去 HTML、时间格式化、存笔记的 Markdown 拼装为 KN 自写（`social.rs` 与
//!   `src/lib/social.ts`）；端点可用 `social_set_endpoints` 覆盖（验收指向本机假服务，与
//!   `hn_set_endpoints` 同一做法）。
//! - 不新增依赖：复用 `reqwest`、`serde_json`、`percent-encoding`（已在 Cargo.toml）。
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const SOCIAL_PLATFORMS: &[&str] = &["reddit", "github", "bluesky", "v2ex", "mastodon"];
pub const SOCIAL_TIMEOUT_SECS: u64 = 12;
const MAX_FETCH_BYTES: usize = 4 * 1024 * 1024;
const MAX_ITEMS_DEFAULT: usize = 20;
const MAX_ITEMS: usize = 50;

pub const REDDIT_BASE_DEFAULT: &str = "https://www.reddit.com";
pub const GITHUB_BASE_DEFAULT: &str = "https://api.github.com";
pub const BLUESKY_BASE_DEFAULT: &str = "https://public.api.bsky.app";
pub const V2EX_BASE_DEFAULT: &str = "https://www.v2ex.com";
pub const MASTODON_BASE_DEFAULT: &str = "https://mastodon.social";

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SocialEndpoints {
    pub reddit: String,
    pub github: String,
    pub bluesky: String,
    pub v2ex: String,
    pub mastodon: String,
}

impl Default for SocialEndpoints {
    fn default() -> Self {
        Self {
            reddit: REDDIT_BASE_DEFAULT.into(),
            github: GITHUB_BASE_DEFAULT.into(),
            bluesky: BLUESKY_BASE_DEFAULT.into(),
            v2ex: V2EX_BASE_DEFAULT.into(),
            mastodon: MASTODON_BASE_DEFAULT.into(),
        }
    }
}

static SOCIAL_ENDPOINTS: Mutex<Option<SocialEndpoints>> = Mutex::new(None);

fn current_endpoints() -> SocialEndpoints {
    SOCIAL_ENDPOINTS
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
        .unwrap_or_default()
}

fn check_base(raw: &str, field: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err(format!("{field} 不能为空"));
    }
    let parsed = reqwest::Url::parse(trimmed).map_err(|_| format!("{field} 不是合法地址：{trimmed}"))?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err(format!("{field} 需以 http:// 或 https:// 开头"));
    }
    Ok(trimmed.to_string())
}

/// 调试 / 验收钩子：覆盖五个连接器的端点（传空则恢复默认值）。
#[tauri::command]
pub fn social_set_endpoints(
    reddit: Option<String>,
    github: Option<String>,
    bluesky: Option<String>,
    v2ex: Option<String>,
    mastodon: Option<String>,
) -> Result<SocialEndpoints, String> {
    let all_empty = [&reddit, &github, &bluesky, &v2ex, &mastodon]
        .iter()
        .all(|v| v.as_deref().map(str::trim).unwrap_or("").is_empty());
    if all_empty {
        *SOCIAL_ENDPOINTS.lock().unwrap_or_else(|e| e.into_inner()) = None;
        return Ok(current_endpoints());
    }
    let defaults = SocialEndpoints::default();
    let pick = |value: &Option<String>, fallback: &str, field: &str| -> Result<String, String> {
        match value.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            Some(v) => check_base(v, field),
            None => Ok(fallback.to_string()),
        }
    };
    let next = SocialEndpoints {
        reddit: pick(&reddit, &defaults.reddit, "reddit")?,
        github: pick(&github, &defaults.github, "github")?,
        bluesky: pick(&bluesky, &defaults.bluesky, "bluesky")?,
        v2ex: pick(&v2ex, &defaults.v2ex, "v2ex")?,
        mastodon: pick(&mastodon, &defaults.mastodon, "mastodon")?,
    };
    *SOCIAL_ENDPOINTS.lock().unwrap_or_else(|e| e.into_inner()) = Some(next.clone());
    Ok(next)
}

#[tauri::command]
pub fn social_endpoints() -> SocialEndpoints {
    current_endpoints()
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SocialItem {
    pub id: String,
    pub platform: String,
    pub title: String,
    pub author: String,
    pub author_handle: String,
    pub url: String,
    pub score: Option<i64>,
    pub comments: Option<i64>,
    pub created_at: Option<String>,
    pub excerpt: String,
    pub content: String,
    pub tags: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SocialFeed {
    pub platform: String,
    pub target: String,
    pub label: String,
    pub items: Vec<SocialItem>,
    pub fetched_at: String,
}

/* ── 纯函数：URL 拼装 / 文本清洗 / 解析 ─────────────────────── */

/// 查询参数编码：保留 RFC 3986 的非保留字符 `.` `-` `_` `~`，其余（含空格、`:`、`>`）百分号编码。
const QUERY_ENCODE_SET: &percent_encoding::AsciiSet = &percent_encoding::NON_ALPHANUMERIC
    .remove(b'.')
    .remove(b'-')
    .remove(b'_')
    .remove(b'~');

fn encode_query(raw: &str) -> String {
    percent_encoding::utf8_percent_encode(raw, QUERY_ENCODE_SET).to_string()
}

fn truncate_chars(raw: &str, max: usize) -> String {
    let chars: Vec<char> = raw.chars().collect();
    if chars.len() <= max {
        raw.to_string()
    } else {
        let mut out: String = chars.into_iter().take(max).collect();
        out.push('…');
        out
    }
}

/// 去 HTML 标签并解码常见实体（与 `hn.rs` 的 `strip_html` 同口径，供 Mastodon / V2EX 正文用）。
pub fn strip_html(html: &str) -> String {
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
            let decoded: Option<&str> = match entity.as_str() {
                "amp" => Some("&"),
                "lt" => Some("<"),
                "gt" => Some(">"),
                "quot" => Some("\""),
                "apos" | "#39" | "#x27" => Some("'"),
                "nbsp" => Some(" "),
                "mdash" => Some("—"),
                "ndash" => Some("–"),
                "hellip" => Some("…"),
                "rsquo" => Some("’"),
                "lsquo" => Some("‘"),
                "ldquo" => Some("“"),
                "rdquo" => Some("”"),
                _ => None,
            };
            if let Some(text) = decoded {
                out.push_str(text);
            } else if terminated {
                out.push('&');
                out.push_str(&entity);
                out.push(';');
            } else {
                out.push('&');
                out.push_str(&entity);
            }
            continue;
        }
        out.push(ch);
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn first_line(raw: &str, max: usize) -> String {
    let line = raw.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("");
    truncate_chars(line, max)
}

fn unix_to_iso(seconds: i64) -> Option<String> {
    if seconds <= 0 {
        return None;
    }
    chrono::DateTime::from_timestamp(seconds, 0).map(|dt| dt.to_rfc3339())
}

fn now_iso() -> String {
    chrono::Local::now().to_rfc3339()
}

/// Reddit 目标：`r/rust` 或 `rust` → 子版块热帖；`u/name` 或 `user/name` → 用户投稿。
pub fn reddit_url(base: &str, target: &str, limit: usize) -> Result<String, String> {
    let clean = target.trim().trim_matches('/');
    if clean.is_empty() {
        return Err("请填写 Reddit 子版块（如 rust）或用户（如 u/spez）".into());
    }
    let base = base.trim_end_matches('/');
    if let Some(user) = clean.strip_prefix("u/").or_else(|| clean.strip_prefix("user/")) {
        let user = user.trim();
        if user.is_empty() || user.contains('/') {
            return Err("Reddit 用户名格式不正确".into());
        }
        return Ok(format!("{base}/user/{}/submitted.json?limit={limit}&sort=new", encode_query(user)));
    }
    let sub = clean.strip_prefix("r/").unwrap_or(clean);
    if sub.is_empty() || sub.contains('/') {
        return Err("Reddit 子版块名格式不正确（如 rust 或 r/rust）".into());
    }
    Ok(format!("{base}/r/{}/hot.json?limit={limit}", encode_query(sub)))
}

pub fn github_url(base: &str, query: &str, limit: usize) -> Result<String, String> {
    let q = query.trim();
    if q.is_empty() {
        return Err("请填写 GitHub 搜索条件（如 language:rust stars:>1000）".into());
    }
    Ok(format!(
        "{}/search/repositories?q={}&sort=stars&order=desc&per_page={limit}",
        base.trim_end_matches('/'),
        encode_query(q)
    ))
}

pub fn bluesky_url(base: &str, handle: &str, limit: usize) -> Result<String, String> {
    let clean = handle.trim().trim_start_matches('@');
    if clean.is_empty() || clean.contains('/') || clean.contains(' ') {
        return Err("请填写 Bluesky 账号（如 bsky.app 或 jay.bsky.team）".into());
    }
    Ok(format!(
        "{}/xrpc/app.bsky.feed.getAuthorFeed?actor={}&limit={limit}",
        base.trim_end_matches('/'),
        encode_query(clean)
    ))
}

pub fn v2ex_url(base: &str, target: &str) -> Result<String, String> {
    let clean = target.trim().trim_matches('/');
    if clean.is_empty() || clean == "hot" {
        return Ok(format!("{}/api/topics/hot.json", base.trim_end_matches('/')));
    }
    if clean.contains('/') || clean.contains(' ') {
        return Err("V2EX 节点名格式不正确（如 tech 或 hot）".into());
    }
    Ok(format!(
        "{}/api/topics/show.json?node_name={}",
        base.trim_end_matches('/'),
        encode_query(clean)
    ))
}

/// Mastodon 目标 `user@instance` → (user, instance)。
pub fn mastodon_target(target: &str) -> Result<(String, String), String> {
    let clean = target.trim().trim_start_matches('@');
    let Some((user, instance)) = clean.split_once('@') else {
        return Err("Mastodon 账号格式是 user@instance（如 Gargron@mastodon.social）".into());
    };
    let user = user.trim();
    let instance = instance.trim().trim_end_matches('/');
    if user.is_empty() || instance.is_empty() || user.contains('/') || instance.contains('/') || instance.contains(' ') {
        return Err("Mastodon 账号格式是 user@instance（如 Gargron@mastodon.social）".into());
    }
    Ok((user.to_string(), instance.to_string()))
}

/// Mastodon 实例地址：端点被覆盖时用覆盖值（验收指向本机假服务），否则 `https://<instance>`。
pub fn mastodon_base(instance: &str, endpoints: &SocialEndpoints) -> String {
    if endpoints.mastodon != MASTODON_BASE_DEFAULT {
        endpoints.mastodon.trim_end_matches('/').to_string()
    } else {
        format!("https://{instance}")
    }
}

pub fn parse_reddit(json: &Value, limit: usize) -> Vec<SocialItem> {
    let mut out = Vec::new();
    let children = json
        .pointer("/data/children")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    for child in children {
        let data = child.get("data").cloned().unwrap_or(Value::Null);
        let title = data.get("title").and_then(Value::as_str).unwrap_or("").trim().to_string();
        if title.is_empty() {
            continue;
        }
        let permalink = data.get("permalink").and_then(Value::as_str).unwrap_or("");
        let url = if permalink.starts_with("http") {
            permalink.to_string()
        } else if permalink.starts_with('/') {
            format!("{REDDIT_BASE_DEFAULT}{permalink}")
        } else {
            data.get("url").and_then(Value::as_str).unwrap_or("").to_string()
        };
        let selftext = data.get("selftext").and_then(Value::as_str).unwrap_or("").trim().to_string();
        let external = data.get("url").and_then(Value::as_str).unwrap_or("");
        let content = if !selftext.is_empty() {
            selftext.clone()
        } else if external.starts_with("http") {
            format!("原文链接：{external}")
        } else {
            String::new()
        };
        let subreddit = data
            .get("subreddit_name_prefixed")
            .and_then(Value::as_str)
            .map(str::to_string)
            .unwrap_or_else(|| {
                data.get("subreddit")
                    .and_then(Value::as_str)
                    .map(|s| format!("r/{s}"))
                    .unwrap_or_default()
            });
        out.push(SocialItem {
            id: data.get("name").and_then(Value::as_str).unwrap_or("").to_string(),
            platform: "reddit".into(),
            title: title.clone(),
            author: data.get("author").and_then(Value::as_str).unwrap_or("").to_string(),
            author_handle: subreddit.clone(),
            url,
            score: data.get("score").and_then(Value::as_i64),
            comments: data.get("num_comments").and_then(Value::as_i64),
            created_at: data.get("created_utc").and_then(Value::as_i64).and_then(unix_to_iso),
            excerpt: truncate_chars(&if selftext.is_empty() { title.clone() } else { selftext.clone() }, 180),
            content,
            tags: if subreddit.is_empty() { vec!["reddit".into()] } else { vec!["reddit".into(), subreddit] },
        });
        if out.len() >= limit {
            break;
        }
    }
    out
}

pub fn parse_github(json: &Value, limit: usize) -> Vec<SocialItem> {
    let mut out = Vec::new();
    let items = json.get("items").and_then(Value::as_array).cloned().unwrap_or_default();
    for repo in items {
        let full_name = repo.get("full_name").and_then(Value::as_str).unwrap_or("").trim().to_string();
        if full_name.is_empty() {
            continue;
        }
        let description = repo.get("description").and_then(Value::as_str).unwrap_or("").trim().to_string();
        let owner = repo
            .pointer("/owner/login")
            .and_then(Value::as_str)
            .unwrap_or_else(|| full_name.split('/').next().unwrap_or(""));
        let language = repo.get("language").and_then(Value::as_str).unwrap_or("").to_string();
        let mut tags = vec!["github".to_string()];
        if !language.is_empty() {
            tags.push(language.clone());
        }
        let mut content = description.clone();
        if let Some(topics) = repo.get("topics").and_then(Value::as_array) {
            let list: Vec<&str> = topics.iter().filter_map(Value::as_str).collect();
            if !list.is_empty() {
                if !content.is_empty() {
                    content.push_str("\n\n");
                }
                content.push_str(&format!("Topics: {}", list.join(", ")));
            }
        }
        out.push(SocialItem {
            id: repo.get("id").and_then(Value::as_i64).map(|v| v.to_string()).unwrap_or_else(|| full_name.clone()),
            platform: "github".into(),
            title: full_name.clone(),
            author: owner.to_string(),
            author_handle: owner.to_string(),
            url: repo.get("html_url").and_then(Value::as_str).unwrap_or("").to_string(),
            score: repo.get("stargazers_count").and_then(Value::as_i64),
            comments: repo.get("open_issues_count").and_then(Value::as_i64),
            created_at: repo.get("updated_at").and_then(Value::as_str).map(str::to_string),
            excerpt: truncate_chars(&if description.is_empty() { full_name.clone() } else { description.clone() }, 180),
            content,
            tags,
        });
        if out.len() >= limit {
            break;
        }
    }
    out
}

pub fn parse_bluesky(json: &Value, limit: usize) -> Vec<SocialItem> {
    let mut out = Vec::new();
    let feed = json.get("feed").and_then(Value::as_array).cloned().unwrap_or_default();
    for entry in feed {
        let post = entry.get("post").cloned().unwrap_or(Value::Null);
        let record = post.get("record").cloned().unwrap_or(Value::Null);
        let text = record.get("text").and_then(Value::as_str).unwrap_or("").trim().to_string();
        if text.is_empty() {
            continue;
        }
        let handle = post
            .pointer("/author/handle")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let display = post
            .pointer("/author/displayName")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(&handle)
            .to_string();
        let uri = post.get("uri").and_then(Value::as_str).unwrap_or("");
        let rkey = uri.rsplit('/').next().unwrap_or("");
        let url = if handle.is_empty() || rkey.is_empty() {
            String::new()
        } else {
            format!("https://bsky.app/profile/{handle}/post/{rkey}")
        };
        out.push(SocialItem {
            id: uri.to_string(),
            platform: "bluesky".into(),
            title: first_line(&text, 80),
            author: display,
            author_handle: handle.clone(),
            url,
            score: post.get("likeCount").and_then(Value::as_i64),
            comments: post.get("replyCount").and_then(Value::as_i64),
            created_at: record.get("createdAt").and_then(Value::as_str).map(str::to_string),
            excerpt: truncate_chars(&text, 180),
            content: text,
            tags: vec!["bluesky".into()],
        });
        if out.len() >= limit {
            break;
        }
    }
    out
}

pub fn parse_v2ex(json: &Value, limit: usize) -> Vec<SocialItem> {
    let mut out = Vec::new();
    let topics = json.as_array().cloned().unwrap_or_default();
    for topic in topics {
        let title = topic.get("title").and_then(Value::as_str).unwrap_or("").trim().to_string();
        if title.is_empty() {
            continue;
        }
        let rendered = topic.get("content_rendered").and_then(Value::as_str).unwrap_or("");
        let plain = if rendered.trim().is_empty() {
            topic.get("content").and_then(Value::as_str).unwrap_or("").trim().to_string()
        } else {
            strip_html(rendered)
        };
        let node = topic
            .pointer("/node/title")
            .and_then(Value::as_str)
            .or_else(|| topic.pointer("/node/name").and_then(Value::as_str))
            .unwrap_or("")
            .to_string();
        let mut tags = vec!["v2ex".to_string()];
        if !node.is_empty() {
            tags.push(node.clone());
        }
        out.push(SocialItem {
            id: topic.get("id").and_then(Value::as_i64).map(|v| v.to_string()).unwrap_or_default(),
            platform: "v2ex".into(),
            title: title.clone(),
            author: topic.pointer("/member/username").and_then(Value::as_str).unwrap_or("").to_string(),
            author_handle: node,
            url: topic.get("url").and_then(Value::as_str).unwrap_or("").to_string(),
            score: None,
            comments: topic.get("replies").and_then(Value::as_i64),
            created_at: topic.get("created").and_then(Value::as_i64).and_then(unix_to_iso),
            excerpt: truncate_chars(&if plain.is_empty() { title.clone() } else { plain.clone() }, 180),
            content: plain,
            tags,
        });
        if out.len() >= limit {
            break;
        }
    }
    out
}

pub fn parse_mastodon_statuses(json: &Value, limit: usize) -> Vec<SocialItem> {
    let mut out = Vec::new();
    let statuses = json.as_array().cloned().unwrap_or_default();
    for status in statuses {
        let plain = strip_html(status.get("content").and_then(Value::as_str).unwrap_or(""));
        if plain.is_empty() {
            continue;
        }
        let acct = status
            .pointer("/account/acct")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let display = status
            .pointer("/account/display_name")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(&acct)
            .to_string();
        let url = status
            .get("url")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| {
                let id = status.get("id").and_then(Value::as_str).unwrap_or("");
                if acct.is_empty() || id.is_empty() {
                    String::new()
                } else {
                    format!("https://{acct}/@{id}")
                }
            });
        out.push(SocialItem {
            id: status.get("id").and_then(Value::as_str).unwrap_or("").to_string(),
            platform: "mastodon".into(),
            title: first_line(&plain, 80),
            author: display,
            author_handle: acct,
            url,
            score: status.get("favourites_count").and_then(Value::as_i64),
            comments: status.get("replies_count").and_then(Value::as_i64),
            created_at: status.get("created_at").and_then(Value::as_str).map(str::to_string),
            excerpt: truncate_chars(&plain, 180),
            content: plain,
            tags: vec!["mastodon".into()],
        });
        if out.len() >= limit {
            break;
        }
    }
    out
}

/* ── HTTP ───────────────────────────────────────────────────── */

fn fetch_error(err: reqwest::Error) -> String {
    if err.is_timeout() {
        "请求超时（网络慢或社交平台没有响应）".to_string()
    } else if err.is_connect() {
        "连接失败（检查网络后重试）".to_string()
    } else {
        format!("网络请求失败：{err}")
    }
}

fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(SOCIAL_TIMEOUT_SECS))
        .user_agent("KN/0.11 (+Tauri; social reader)")
        .build()
        .map_err(|e| format!("网络初始化失败：{e}"))
}

async fn fetch_json(client: &reqwest::Client, url: &str, accept: &str) -> Result<Value, String> {
    let parsed = reqwest::Url::parse(url).map_err(|_| "社交平台地址格式不正确".to_string())?;
    let response = client
        .get(parsed)
        .header("Accept", accept)
        .send()
        .await
        .map_err(fetch_error)?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!("抓取失败：HTTP {}", status.as_u16()));
    }
    if response.content_length().is_some_and(|len| len > MAX_FETCH_BYTES as u64) {
        return Err("社交平台响应过大（超过 4 MB）".to_string());
    }
    let text = response.text().await.map_err(fetch_error)?;
    if text.len() > MAX_FETCH_BYTES {
        return Err("社交平台响应过大（超过 4 MB）".to_string());
    }
    serde_json::from_str(&text).map_err(|e| format!("社交平台返回的不是合法 JSON：{e}"))
}

fn platform_label(platform: &str) -> &'static str {
    match platform {
        "reddit" => "Reddit",
        "github" => "GitHub",
        "bluesky" => "Bluesky",
        "v2ex" => "V2EX",
        "mastodon" => "Mastodon",
        _ => "社交",
    }
}

/// 抓取一个社交连接器的公开条目（只读、不登录）。
#[tauri::command]
pub async fn social_list(platform: String, target: String, limit: Option<usize>) -> Result<SocialFeed, String> {
    let platform = platform.trim().to_lowercase();
    if !SOCIAL_PLATFORMS.contains(&platform.as_str()) {
        return Err(format!("不支持的社交平台：{platform}（支持 reddit / github / bluesky / v2ex / mastodon）"));
    }
    let limit = limit.unwrap_or(MAX_ITEMS_DEFAULT).clamp(1, MAX_ITEMS);
    let endpoints = current_endpoints();
    let client = http_client()?;
    let (items, label) = match platform.as_str() {
        "reddit" => {
            let url = reddit_url(&endpoints.reddit, &target, limit)?;
            let json = fetch_json(&client, &url, "application/json").await?;
            (parse_reddit(&json, limit), format!("Reddit · {}", target.trim()))
        }
        "github" => {
            let url = github_url(&endpoints.github, &target, limit)?;
            let json = fetch_json(&client, &url, "application/vnd.github+json").await?;
            (parse_github(&json, limit), format!("GitHub · {}", target.trim()))
        }
        "bluesky" => {
            let url = bluesky_url(&endpoints.bluesky, &target, limit)?;
            let json = fetch_json(&client, &url, "application/json").await?;
            (parse_bluesky(&json, limit), format!("Bluesky · @{}", target.trim().trim_start_matches('@')))
        }
        "v2ex" => {
            let url = v2ex_url(&endpoints.v2ex, &target)?;
            let json = fetch_json(&client, &url, "application/json").await?;
            let label = if target.trim().is_empty() || target.trim() == "hot" {
                "V2EX · 热门".to_string()
            } else {
                format!("V2EX · {}", target.trim())
            };
            (parse_v2ex(&json, limit), label)
        }
        "mastodon" => {
            let (user, instance) = mastodon_target(&target)?;
            let base = mastodon_base(&instance, &endpoints);
            let lookup_url = format!("{base}/api/v1/accounts/lookup?acct={}", encode_query(&user));
            let account = fetch_json(&client, &lookup_url, "application/json").await?;
            let id = account
                .get("id")
                .and_then(Value::as_str)
                .ok_or_else(|| format!("Mastodon 找不到账号 {user}@{instance}"))?;
            let statuses_url = format!("{base}/api/v1/accounts/{id}/statuses?limit={limit}&exclude_replies=true");
            let statuses = fetch_json(&client, &statuses_url, "application/json").await?;
            (parse_mastodon_statuses(&statuses, limit), format!("Mastodon · @{user}@{instance}"))
        }
        _ => unreachable!(),
    };
    Ok(SocialFeed {
        platform,
        target: target.trim().to_string(),
        label,
        items,
        fetched_at: now_iso(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn endpoints_default_and_override_validation() {
        let defaults = SocialEndpoints::default();
        assert_eq!(defaults.reddit, REDDIT_BASE_DEFAULT);
        assert_eq!(defaults.github, GITHUB_BASE_DEFAULT);
        assert_eq!(defaults.bluesky, BLUESKY_BASE_DEFAULT);
        assert_eq!(defaults.v2ex, V2EX_BASE_DEFAULT);
        assert_eq!(defaults.mastodon, MASTODON_BASE_DEFAULT);
        assert!(check_base("ftp://x", "reddit").is_err());
        assert!(check_base("", "reddit").is_err());
        assert_eq!(check_base("http://127.0.0.1:9/", "reddit").unwrap(), "http://127.0.0.1:9");
    }

    #[test]
    fn urls_for_each_platform() {
        assert_eq!(reddit_url("https://www.reddit.com/", "rust", 20).unwrap(), "https://www.reddit.com/r/rust/hot.json?limit=20");
        assert_eq!(reddit_url("https://www.reddit.com", "r/rust", 5).unwrap(), "https://www.reddit.com/r/rust/hot.json?limit=5");
        assert_eq!(reddit_url("https://www.reddit.com", "u/spez", 5).unwrap(), "https://www.reddit.com/user/spez/submitted.json?limit=5&sort=new");
        assert!(reddit_url("https://www.reddit.com", "", 5).is_err());
        assert!(reddit_url("https://www.reddit.com", "a/b/c", 5).is_err());
        assert_eq!(github_url("https://api.github.com/", "language:rust stars:>1000", 10).unwrap(), "https://api.github.com/search/repositories?q=language%3Arust%20stars%3A%3E1000&sort=stars&order=desc&per_page=10");
        assert!(github_url("https://api.github.com", "  ", 10).is_err());
        assert_eq!(bluesky_url("https://public.api.bsky.app", "@bsky.app", 15).unwrap(), "https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=bsky.app&limit=15");
        assert!(bluesky_url("https://public.api.bsky.app", "a b", 15).is_err());
        assert_eq!(v2ex_url("https://www.v2ex.com", "hot").unwrap(), "https://www.v2ex.com/api/topics/hot.json");
        assert_eq!(v2ex_url("https://www.v2ex.com", "tech").unwrap(), "https://www.v2ex.com/api/topics/show.json?node_name=tech");
        assert!(v2ex_url("https://www.v2ex.com", "a/b").is_err());
        assert_eq!(mastodon_target("Gargron@mastodon.social").unwrap(), ("Gargron".into(), "mastodon.social".into()));
        assert_eq!(mastodon_target("@alice@example.org").unwrap(), ("alice".into(), "example.org".into()));
        assert!(mastodon_target("no-at-sign").is_err());
        assert_eq!(mastodon_base("example.org", &SocialEndpoints::default()), "https://example.org");
        let overridden = SocialEndpoints { mastodon: "http://127.0.0.1:9".into(), ..Default::default() };
        assert_eq!(mastodon_base("example.org", &overridden), "http://127.0.0.1:9");
    }

    #[test]
    fn strip_html_and_truncate() {
        assert_eq!(strip_html("<p>Hello <b>world</b> &amp; friends&nbsp;!</p>"), "Hello world & friends !");
        assert_eq!(strip_html("a &lt; b &gt; c"), "a < b > c");
        assert_eq!(strip_html("line1\nline2"), "line1 line2");
        assert_eq!(truncate_chars("abcdef", 3), "abc…");
        assert_eq!(truncate_chars("abc", 3), "abc");
        assert_eq!(first_line("\n  first line  \nsecond", 80), "first line");
    }

    #[test]
    fn parse_reddit_children() {
        let json = json!({
            "data": { "children": [
                { "data": { "name": "t3_a", "title": "Rust 1.90", "author": "alice", "score": 120, "num_comments": 45, "permalink": "/r/rust/comments/a/rust_190/", "created_utc": 1700000000, "selftext": "Release notes", "subreddit_name_prefixed": "r/rust", "url": "https://example.com/rust" } },
                { "data": { "name": "t3_b", "title": "Link post", "author": "bob", "score": 3, "num_comments": 1, "permalink": "/r/rust/comments/b/link/", "created_utc": 1700000100, "selftext": "", "subreddit": "rust", "url": "https://example.com/link" } },
                { "data": { "name": "t3_c", "title": "  ", "author": "x" } }
            ] }
        });
        let items = parse_reddit(&json, 10);
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].id, "t3_a");
        assert_eq!(items[0].title, "Rust 1.90");
        assert_eq!(items[0].author, "alice");
        assert_eq!(items[0].score, Some(120));
        assert_eq!(items[0].comments, Some(45));
        assert_eq!(items[0].url, "https://www.reddit.com/r/rust/comments/a/rust_190/");
        assert_eq!(items[0].content, "Release notes");
        assert_eq!(items[0].author_handle, "r/rust");
        assert!(items[0].created_at.as_deref().unwrap().starts_with("2023-11-14"));
        assert_eq!(items[1].author_handle, "r/rust");
        assert_eq!(items[1].content, "原文链接：https://example.com/link");
        assert_eq!(parse_reddit(&json, 1).len(), 1);
    }

    #[test]
    fn parse_github_items() {
        let json = json!({ "items": [
            { "id": 42, "full_name": "rust-lang/rust", "description": "Empowering everyone", "stargazers_count": 100000, "open_issues_count": 12000, "html_url": "https://github.com/rust-lang/rust", "language": "Rust", "updated_at": "2027-01-01T00:00:00Z", "owner": { "login": "rust-lang" }, "topics": ["compiler", "rust"] },
            { "id": 43, "full_name": "", "description": "skip" }
        ] });
        let items = parse_github(&json, 10);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].title, "rust-lang/rust");
        assert_eq!(items[0].author, "rust-lang");
        assert_eq!(items[0].score, Some(100000));
        assert_eq!(items[0].comments, Some(12000));
        assert_eq!(items[0].url, "https://github.com/rust-lang/rust");
        assert!(items[0].content.contains("Empowering everyone"));
        assert!(items[0].content.contains("Topics: compiler, rust"));
        assert_eq!(items[0].tags, vec!["github".to_string(), "Rust".to_string()]);
    }

    #[test]
    fn parse_bluesky_feed() {
        let json = json!({ "feed": [
            { "post": { "uri": "at://did:plc:abc/app.bsky.feed.post/3k2", "author": { "handle": "bsky.app", "displayName": "Bluesky" }, "record": { "text": "Hello Bluesky\nsecond line", "createdAt": "2027-01-01T10:00:00.000Z" }, "likeCount": 88, "replyCount": 7 } },
            { "post": { "uri": "at://did:plc:abc/app.bsky.feed.post/3k3", "author": { "handle": "x" }, "record": { "text": "   " } } }
        ] });
        let items = parse_bluesky(&json, 10);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].title, "Hello Bluesky");
        assert_eq!(items[0].author, "Bluesky");
        assert_eq!(items[0].author_handle, "bsky.app");
        assert_eq!(items[0].url, "https://bsky.app/profile/bsky.app/post/3k2");
        assert_eq!(items[0].score, Some(88));
        assert_eq!(items[0].comments, Some(7));
        assert_eq!(items[0].content, "Hello Bluesky\nsecond line");
        assert_eq!(items[0].created_at.as_deref(), Some("2027-01-01T10:00:00.000Z"));
    }

    #[test]
    fn parse_v2ex_topics() {
        let json = json!([
            { "id": 1001, "title": "V2EX 主题", "url": "https://www.v2ex.com/t/1001", "replies": 12, "content": "raw", "content_rendered": "<p>Hello <b>V2EX</b></p>", "created": 1700000000, "member": { "username": "alice" }, "node": { "title": "技术", "name": "tech" } },
            { "id": 1002, "title": "", "url": "" }
        ]);
        let items = parse_v2ex(&json, 10);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].id, "1001");
        assert_eq!(items[0].title, "V2EX 主题");
        assert_eq!(items[0].author, "alice");
        assert_eq!(items[0].author_handle, "技术");
        assert_eq!(items[0].comments, Some(12));
        assert_eq!(items[0].content, "Hello V2EX");
        assert_eq!(items[0].tags, vec!["v2ex".to_string(), "技术".to_string()]);
        assert!(items[0].created_at.is_some());
    }

    #[test]
    fn parses_mastodon_statuses() {
        let json = json!([
            { "id": "555", "url": "https://mastodon.social/@alice/555", "content": "<p>Hello <a href=\"x\">Mastodon</a> &amp; friends</p>", "created_at": "2027-01-01T08:00:00.000Z", "favourites_count": 9, "replies_count": 2, "account": { "acct": "alice", "display_name": "Alice" } },
            { "id": "556", "content": "<p></p>", "account": { "acct": "bob" } }
        ]);
        let items = parse_mastodon_statuses(&json, 10);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].id, "555");
        assert_eq!(items[0].title, "Hello Mastodon & friends");
        assert_eq!(items[0].author, "Alice");
        assert_eq!(items[0].author_handle, "alice");
        assert_eq!(items[0].url, "https://mastodon.social/@alice/555");
        assert_eq!(items[0].score, Some(9));
        assert_eq!(items[0].comments, Some(2));
        assert_eq!(items[0].content, "Hello Mastodon & friends");
    }
}
