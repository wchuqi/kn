//! 阅读收件箱：RSS / Atom 订阅 + 网页剪藏 → Markdown 笔记。
//!
//! 对应 Sip 的「全模态订阅与剪藏」（PLAN §110）。第一版只做最贴近 Markdown 知识库的两件事：
//! - 订阅：抓取 RSS 2.0 / Atom 1.0 / RDF，把条目列出来；点击条目抽取正文预览，可一键存成笔记；
//! - 剪藏：给一个文章 URL，抽取正文并转成 Markdown，写进库里的「剪藏/」目录。
//!
//! 状态按库存在 `.kn/reader.json`（不进版本库、不进索引）；网络请求放在 Rust 侧，
//! 与 `ai.rs` 同理——WebView 里 fetch 会被 CORS 挡住。
//!
//! P0 的 RSS/Atom 解析用 `roxmltree`、正文抽取用 `dom_smoothie`、HTML→Markdown 用 `htmd`；
//! P1（PLAN §112）的 OPML 解析/导出、网页 `<link rel="alternate">` 自动发现 feed、JSON Feed
//! 解析按用户 2026-12-27 的自用授权直接改编自 Sip `ext/sip-native/src/rss_api.rs` 与
//! `rss_xml.rs`（见 `third_party/sip/README.md`、`LICENSE.md`）。

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use regex::Regex;
use serde::{Deserialize, Serialize};
use tauri::Emitter;

use crate::transcript;

const READER_STATE_FILE: &str = "reader.json";
const CLIP_DIR: &str = "剪藏";
const MAX_ITEMS_PER_FEED: usize = 80;
const MAX_FETCH_BYTES: usize = 8 * 1024 * 1024;
const MAX_STORED_CONTENT_CHARS: usize = 24_000;
const FETCH_TIMEOUT_SECS: u64 = 25;
// 剪藏图片本地化，延续 Sip `web_clipper.rs:32-33` 与 `web_clipper_images.rs` 的规则（见 third_party/sip/README.md）。
const CLIP_PROGRESS_EVENT: &str = "reader-clip-progress";
const ARTICLE_PROGRESS_EVENT: &str = "reader-article-progress";
const ASSET_DIR: &str = "assets";
const MAX_CLIP_IMAGES: usize = 30;
const MAX_IMAGE_BYTES: usize = 10 * 1024 * 1024;
const IMAGE_TIMEOUT_SECS: u64 = 12;
const DESKTOP_SAFARI_UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15";
// 订阅源图标（Sip `FeedGroups.tsx:41-67` 的 KN 适配版）：存库内 `.kn/reader-icons/<feedId>.<ext>`，
// 不依赖外部 favicon 服务；只接受图片魔数，8 秒超时、512 KB 上限。
const ICON_DIR: &str = "reader-icons";
const MAX_ICON_BYTES: usize = 512 * 1024;
const ICON_TIMEOUT_SECS: u64 = 8;
/// 不猜 `/favicon.ico` 的主机（同 Sip `FeedGroups.tsx:41-47` FAVICON_SKIP_HOSTS）。
const FAVICON_SKIP_HOSTS: &[&str] = &[
    "localhost",
    "127.0.0.1",
    "::1",
    "mp.weixin.qq.com",
    "feedburner.com",
    "feeds.feedburner.com",
];
/// 剪藏笔记必带的标签（同 Sip `web_clipper.rs:872-890 collect_clip_tags` 的强制标签）。
const CLIP_REQUIRED_TAG: &str = "剪藏";
const MAX_CLIP_TAGS: usize = 20;

/// 阅读状态的写操作串行化：两个命令同时读改写 `.kn/reader.json` 时别互相覆盖。
static READER_LOCK: Mutex<()> = Mutex::new(());

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReaderFeed {
    pub id: String,
    pub url: String,
    pub title: String,
    pub site_url: Option<String>,
    pub added_at: String,
    pub fetched_at: Option<String>,
    pub error: Option<String>,
    /// OPML 导入的分组路径（如「技术」或「技术 / 播客」）；手加的订阅为空串。
    #[serde(default)]
    pub group_name: String,
    /// 订阅源自带的站点描述（RSS channel description / Atom subtitle / JSON Feed description）。
    #[serde(default)]
    pub description: String,
    /// 订阅源声明的站点图标地址（RSS image/url、Atom icon/logo、JSON Feed icon/favicon）。
    #[serde(default)]
    pub icon_url: Option<String>,
    /// 已下载到库内的图标，相对库根的路径（`.kn/reader-icons/<feedId>.<ext>`）；没有图标时为空。
    #[serde(default)]
    pub icon_path: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReaderItem {
    pub id: String,
    pub feed_id: String,
    pub title: String,
    pub link: String,
    #[serde(default)]
    pub author: Option<String>,
    #[serde(default)]
    pub published: Option<String>,
    #[serde(default)]
    pub published_ms: Option<i64>,
    #[serde(default)]
    pub summary: String,
    /// 订阅源自带的正文（如果有）；为空时点开预览再去抓原文。
    #[serde(default)]
    pub content: String,
    #[serde(default)]
    pub read: bool,
    /// 播客 enclosure 音频地址（PLAN §133）；没有音频的普通文章为空。
    #[serde(default)]
    pub audio_url: Option<String>,
    #[serde(default)]
    pub audio_type: Option<String>,
    /// 时长（秒），取自 itunes:duration 或 JSON Feed / 小宇宙的 duration；未知为空。
    #[serde(default)]
    pub audio_duration: Option<u32>,
    /// Podcasting 2.0 `<podcast:transcript>` 声明的转写稿地址与类型（vtt / srt / json）。
    #[serde(default)]
    pub transcript_url: Option<String>,
    #[serde(default)]
    pub transcript_type: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReaderState {
    #[serde(default)]
    pub feeds: Vec<ReaderFeed>,
    #[serde(default)]
    pub items: Vec<ReaderItem>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReaderArticle {
    pub url: String,
    pub title: String,
    #[serde(default)]
    pub byline: Option<String>,
    #[serde(default)]
    pub site_name: Option<String>,
    #[serde(default)]
    pub excerpt: Option<String>,
    #[serde(default)]
    pub published_time: Option<String>,
    #[serde(default)]
    pub lead_image: Option<String>,
    pub markdown: String,
    #[serde(default)]
    pub images_saved: usize,
    #[serde(default)]
    pub images_failed: usize,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SavedClip {
    pub path: String,
    pub title: String,
    pub chars: usize,
}

/// 转写稿存成时间戳笔记的结果（PLAN §133）：比 `SavedClip` 多报告解析到的字幕格式与段数。
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SavedTranscript {
    pub path: String,
    pub title: String,
    pub chars: usize,
    /// 识别到的格式：`vtt` / `srt` / `podcast-json` / `youtube-json` / `youtube-xml`。
    pub format: String,
    /// 清理 / 断句之后的段数。
    pub segments: usize,
}

/// 抓取 / 正文抽取 / 图片本地化的进度事件载荷（`reader-clip-progress` / `reader-article-progress`）。
/// `stage`：`fetch` 抓页面、`extract` 抽正文、`images` 下载图片、`done` 收尾；`token` 供前端按任务过滤。
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReaderProgress {
    pub token: String,
    pub stage: String,
    pub percent: u32,
    pub done: usize,
    pub total: usize,
    pub saved: usize,
    pub failed: usize,
}

#[derive(Clone, Debug, PartialEq)]
struct ParsedItem {
    id: String,
    title: String,
    link: String,
    author: Option<String>,
    published: Option<String>,
    published_ms: Option<i64>,
    summary: String,
    content: String,
    audio_url: Option<String>,
    audio_type: Option<String>,
    audio_duration: Option<u32>,
    transcript_url: Option<String>,
    transcript_type: Option<String>,
    /// 笔记 frontmatter 的 `sip_read`（本地库订阅）；普通订阅为 None，沿用已有已读状态。
    read: Option<bool>,
}

impl ParsedItem {
    fn with_enclosures(mut self, audio: Option<(String, Option<String>, Option<u32>)>, transcript: Option<(String, Option<String>)>) -> Self {
        if let Some((url, kind, duration)) = audio {
            self.audio_url = Some(url);
            self.audio_type = kind;
            self.audio_duration = duration;
        }
        if let Some((url, kind)) = transcript {
            self.transcript_url = Some(url);
            self.transcript_type = kind;
        }
        self
    }
}

#[derive(Clone, Debug, PartialEq)]
struct ParsedFeed {
    title: String,
    site_url: Option<String>,
    description: String,
    icon_url: Option<String>,
    items: Vec<ParsedItem>,
}

/* ── 状态文件 ───────────────────────────────────────────── */

fn state_path(vault: &str) -> PathBuf {
    Path::new(vault).join(".kn").join(READER_STATE_FILE)
}

pub fn read_state(vault: &str) -> ReaderState {
    fs::read_to_string(state_path(vault))
        .ok()
        .and_then(|raw| serde_json::from_str::<ReaderState>(&raw).ok())
        .unwrap_or_default()
}

fn write_state(vault: &str, state: &ReaderState) -> Result<(), String> {
    let path = state_path(vault);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("无法创建阅读数据目录：{e}"))?;
    }
    let text = serde_json::to_string_pretty(state).map_err(|e| format!("保存阅读状态失败：{e}"))?;
    fs::write(&path, text).map_err(|e| format!("保存阅读状态失败：{e}"))
}

/* ── 小工具 ─────────────────────────────────────────────── */

fn now_iso() -> String {
    chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string()
}

fn now_date() -> String {
    chrono::Local::now().format("%Y-%m-%d").to_string()
}

fn fnv1a_hex(input: &str) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in input.bytes() {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

/// 剪藏资源的目录名：`clip-` + fnv1a 前 8 位（对应 Sip `web_clipper.rs:1007-1008` 的 `format!("clip-{url_hash}")`）。
fn clip_asset_slug(url: &str) -> String {
    format!("clip-{}", &fnv1a_hex(url)[..8])
}

fn feed_id_for(url: &str) -> String {
    format!("feed-{}", fnv1a_hex(url))
}

/// 本地库订阅源（PLAN §142）：id 以 `local-` 开头、url 是 `obsidian://open?path=<库路径>`；
/// 刷新时重扫本地文件夹，不联网，也不写回源笔记。
/// 路径归一：去首尾空白与尾部斜杠、转小写后再比较，避免大小写或斜杠差异重复登记同一目录。
fn normalize_local_path(raw: &str) -> String {
    let trimmed = raw.trim().trim_end_matches(['\\', '/']);
    if trimmed.chars().count() == 2 && trimmed.as_bytes().get(1) == Some(&b':') {
        return format!("{trimmed}\\");
    }
    trimmed.to_lowercase()
}

fn local_feed_id(path: &str) -> String {
    format!("local-{}", fnv1a_hex(&normalize_local_path(path)))
}

fn local_feed_url(path: &str) -> String {
    format!("obsidian://open?path={}", percent_encode(path))
}

pub fn is_local_feed(feed: &ReaderFeed) -> bool {
    feed.id.starts_with("local-") || feed.url.starts_with("obsidian://")
}

/// 只接受 http / https；空串、相对地址、`file:` 之类都拒绝。
pub fn validate_url(raw: &str) -> Result<reqwest::Url, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("请输入网址".to_string());
    }
    let url = reqwest::Url::parse(trimmed).map_err(|_| "网址格式不正确，请填写完整的 http(s) 链接".to_string())?;
    match url.scheme() {
        "http" | "https" => Ok(url),
        _ => Err("只支持 http:// 或 https:// 链接".to_string()),
    }
}

/// 本地库订阅源地址里的路径参数：保留 `/`、`:` 与字母数字，其余按 UTF-8 字节转 %XX。
fn percent_encode(raw: &str) -> String {
    let mut out = String::new();
    for byte in raw.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'/' | b':' | b'-' | b'_' | b'.' | b'~') {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

fn fetch_error(err: reqwest::Error) -> String {
    if err.is_timeout() {
        "请求超时（网络慢或对方没有响应）".to_string()
    } else if err.is_connect() {
        "连接失败（检查网络或网址是否正确）".to_string()
    } else {
        format!("网络请求失败：{err}")
    }
}

/// 抓一个页面文本，返回（最终 URL, 正文）。最终 URL 用于相对链接的解析。
async fn fetch_text(url: &str) -> Result<(String, String), String> {
    let parsed = validate_url(url)?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(FETCH_TIMEOUT_SECS))
        .user_agent("KN/0.1 (+Tauri; reader inbox)")
        .build()
        .map_err(|e| format!("网络初始化失败：{e}"))?;
    let response = client.get(parsed).send().await.map_err(fetch_error)?;
    let status = response.status();
    let final_url = response.url().to_string();
    if !status.is_success() {
        return Err(format!("抓取失败：HTTP {}", status.as_u16()));
    }
    if response.content_length().is_some_and(|len| len > MAX_FETCH_BYTES as u64) {
        return Err("页面过大（超过 8 MB），暂不支持抓取".to_string());
    }
    let text = response.text().await.map_err(fetch_error)?;
    if text.len() > MAX_FETCH_BYTES {
        return Err("页面过大（超过 8 MB），暂不支持抓取".to_string());
    }
    Ok((final_url, text))
}

/// 简易 HTML → 纯文本（给订阅摘要用，够用即可，不引额外依赖）。
fn html_to_text(html: &str) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    let mut skip: Option<&'static str> = None;
    let mut tag = String::new();
    for ch in html.chars() {
        if let Some(end) = skip {
            if in_tag {
                tag.push(ch);
                if ch == '>' {
                    in_tag = false;
                    let lower = tag.to_ascii_lowercase();
                    if lower.starts_with("</") && lower.contains(end) {
                        skip = None;
                    }
                    tag.clear();
                }
            } else if ch == '<' {
                in_tag = true;
                tag.clear();
                tag.push(ch);
            }
            continue;
        }
        if in_tag {
            tag.push(ch);
            if ch == '>' {
                in_tag = false;
                let lower = tag.to_ascii_lowercase();
                if lower.starts_with("<script") {
                    skip = Some("script");
                    out.push(' ');
                } else if lower.starts_with("<style") {
                    skip = Some("style");
                    out.push(' ');
                } else {
                    out.push(' ');
                }
                tag.clear();
            }
        } else if ch == '<' {
            in_tag = true;
            tag.clear();
            tag.push(ch);
        } else {
            out.push(ch);
        }
    }
    let decoded = out
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .replace("&apos;", "'");
    decoded.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn truncate_chars(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_string();
    }
    let mut out: String = text.chars().take(max).collect();
    out.push('…');
    out
}

fn summary_for(html: &str) -> String {
    truncate_chars(&html_to_text(html), 280)
}

fn html_to_markdown(html: &str) -> String {
    static CONVERTER: std::sync::LazyLock<htmd::HtmlToMarkdown> = std::sync::LazyLock::new(|| {
        htmd::HtmlToMarkdown::builder()
            .options(htmd::options::Options::default())
            .skip_tags(vec!["script", "style", "noscript", "svg", "iframe", "form", "button"])
            .build()
    });
    let markdown = CONVERTER.convert(html).unwrap_or_else(|_| html_to_text(html));
    tidy_markdown(&markdown)
}

/// 本地库 Markdown 摘要：跳空行 / 标题 / 图片 / 代码围栏 / frontmatter / HTML 注释，
/// 去掉链接图片、行内图片、wiki 嵌入与强调符号，压成一行取前 max_chars 字符。
/// 直接移植 Sip `obsidian_source.rs:600-647 summarize_markdown`（自用授权，见 third_party/sip/README.md）。
fn summarize_markdown(md: &str, max_chars: usize) -> String {
    static RE_LINKED_IMG: std::sync::LazyLock<Regex> =
        std::sync::LazyLock::new(|| Regex::new(r"\[!\[[^\]]*\]\([^)]+\)\]\([^)]+\)").unwrap());
    static RE_INLINE_IMG: std::sync::LazyLock<Regex> =
        std::sync::LazyLock::new(|| Regex::new(r"!\[[^\]]*\]\([^)]+\)").unwrap());
    static RE_WIKI_EMBED: std::sync::LazyLock<Regex> =
        std::sync::LazyLock::new(|| Regex::new(r"!\[\[[^\]]+\]\]").unwrap());

    let mut out = String::new();
    for line in md.lines() {
        let t = line.trim();
        if t.is_empty()
            || t.starts_with('#')
            || t.starts_with("![")
            || t.starts_with("```")
            || t.starts_with("---")
            || t.starts_with("<!--")
        {
            continue;
        }
        let s1 = RE_LINKED_IMG.replace_all(t, "");
        let s2 = RE_INLINE_IMG.replace_all(&s1, "");
        let s3 = RE_WIKI_EMBED.replace_all(&s2, "");
        let stripped = s3.trim();
        if stripped.is_empty() {
            continue;
        }
        let clean = stripped
            .replace("==", "")
            .replace("**", "")
            .replace("__", "")
            .replace("[[", "")
            .replace("]]", "");
        let clean_trimmed = clean.trim_start_matches(['>', '-', '*', ' ']).trim();
        if clean_trimmed.is_empty() {
            continue;
        }
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(clean_trimmed);
        if out.chars().count() >= max_chars {
            break;
        }
    }
    let trimmed: String = out.chars().take(max_chars).collect();
    trimmed.trim().to_string()
}

/// 笔记 frontmatter 里 `date` / `created` 到毫秒：RFC3339、`YYYY-MM-DD HH:MM:SS`、
/// `YYYY-MM-DD HH:MM`、前 10 位 `YYYY-MM-DD`；只有日期且与原文件 mtime 差 ≤ 36 小时时
/// 保留 mtime（同一天剪藏的笔记按秒排），否则用当天 UTC 中午；解析失败回退 mtime。
/// 直接移植 Sip `obsidian_source.rs:649-674 parse_date_ts_secs`（自用授权，见 third_party/sip/README.md）。
fn parse_date_ms(raw: Option<&str>, fallback_ms: i64) -> i64 {
    let Some(text) = raw.map(str::trim).filter(|value| !value.is_empty()) else {
        return fallback_ms;
    };
    if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(text) {
        return dt.timestamp_millis();
    }
    for fmt in ["%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M"] {
        if let Ok(ndt) = chrono::NaiveDateTime::parse_from_str(text, fmt) {
            return ndt.and_utc().timestamp_millis();
        }
    }
    let day: String = text.chars().take(10).collect();
    if let Ok(nd) = chrono::NaiveDate::parse_from_str(&day, "%Y-%m-%d") {
        if let Some(noon) = nd.and_hms_opt(12, 0, 0) {
            let noon_ms = noon.and_utc().timestamp_millis();
            if (fallback_ms - noon_ms).abs() <= 36 * 3600 * 1000 {
                return fallback_ms;
            }
            return noon_ms;
        }
    }
    fallback_ms
}

/// 去掉多余空行（连续 3 个以上换行压成 2 个），保留代码块内容。
fn tidy_markdown(markdown: &str) -> String {
    let mut out = String::new();
    let mut blank_run = 0usize;
    let mut in_fence = false;
    for line in markdown.replace("\r\n", "\n").replace('\r', "\n").lines() {
        let trimmed = line.trim_end();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            in_fence = !in_fence;
        }
        if !in_fence && trimmed.trim().is_empty() {
            blank_run += 1;
            if blank_run > 2 {
                continue;
            }
            out.push('\n');
            continue;
        }
        blank_run = 0;
        out.push_str(trimmed);
        out.push('\n');
    }
    out.trim().to_string()
}

fn parse_time_ms(raw: &str) -> Option<i64> {
    let text = raw.trim();
    if text.is_empty() {
        return None;
    }
    if let Ok(dt) = chrono::DateTime::parse_from_rfc2822(text) {
        return Some(dt.timestamp_millis());
    }
    // 有些源把星期写错（rfc2822 会校验星期几）；退一步只按日期与时间解析。
    if let Some((_, rest)) = text.split_once(',') {
        if let Ok(dt) = chrono::DateTime::parse_from_str(rest.trim(), "%d %b %Y %H:%M:%S %z") {
            return Some(dt.timestamp_millis());
        }
    }
    if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(text) {
        return Some(dt.timestamp_millis());
    }
    for fmt in ["%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S", "%Y/%m/%d %H:%M:%S"] {
        if let Ok(ndt) = chrono::NaiveDateTime::parse_from_str(text, fmt) {
            return Some(ndt.and_utc().timestamp_millis());
        }
    }
    for fmt in ["%Y-%m-%d", "%Y/%m/%d"] {
        if let Ok(date) = chrono::NaiveDate::parse_from_str(text, fmt) {
            return Some(date.and_hms_opt(0, 0, 0)?.and_utc().timestamp_millis());
        }
    }
    None
}

/* ── RSS / Atom 解析 ────────────────────────────────────── */

fn node_text(node: roxmltree::Node<'_, '_>) -> String {
    let mut out = String::new();
    for descendant in node.descendants() {
        if descendant.is_text() {
            if let Some(text) = descendant.text() {
                out.push_str(text);
            }
        }
    }
    out.trim().to_string()
}

/// 按本地名（忽略命名空间前缀）找第一个子元素。
fn child<'a, 'input>(
    node: roxmltree::Node<'a, 'input>,
    names: &[&str],
) -> Option<roxmltree::Node<'a, 'input>> {
    node.children().find(|child| {
        child.is_element()
            && names
                .iter()
                .any(|name| child.tag_name().name().eq_ignore_ascii_case(name))
    })
}

fn child_text<'a, 'input>(node: roxmltree::Node<'a, 'input>, names: &[&str]) -> Option<String> {
    let found = child(node, names)?;
    let text = node_text(found);
    if text.is_empty() {
        None
    } else {
        Some(text)
    }
}

fn atom_link(node: roxmltree::Node<'_, '_>) -> Option<String> {
    let mut fallback = None;
    for link in node.children().filter(|c| {
        c.is_element() && c.tag_name().name().eq_ignore_ascii_case("link")
    }) {
        let href = link.attribute("href").map(str::trim).filter(|s| !s.is_empty());
        let Some(href) = href else { continue };
        let rel = link.attribute("rel").unwrap_or("").trim().to_ascii_lowercase();
        if rel.is_empty() || rel == "alternate" {
            return Some(href.to_string());
        }
        if fallback.is_none() {
            fallback = Some(href.to_string());
        }
    }
    fallback
}

/// itunes:duration：纯秒数或 `h:mm:ss` / `mm:ss`（Sip `feeds.rs parse_duration` 的 KN 适配）。
fn parse_duration(raw: &str) -> Option<u32> {
    let raw = raw.trim();
    if raw.is_empty() {
        return None;
    }
    if let Ok(secs) = raw.parse::<u32>() {
        return (secs > 0).then_some(secs);
    }
    let mut total: u32 = 0;
    let mut seen = 0usize;
    for part in raw.split(':') {
        let value: u32 = part.trim().parse().ok()?;
        total = total.saturating_mul(60).saturating_add(value);
        seen += 1;
    }
    (seen >= 2 && total > 0).then_some(total)
}

/// 从 RSS item 取音频 enclosure（`<enclosure url type length>` 或 `<media:content>`），
/// 以及 `itunes:duration`。直接改编自 Sip `ext/subcast-core/src/feeds.rs:470-720`。非音频 enclosure 忽略。
fn rss_audio(item: roxmltree::Node<'_, '_>) -> Option<(String, Option<String>, Option<u32>)> {
    let mut found: Option<(String, Option<String>)> = None;
    for node in item.children().filter(|c| {
        c.is_element() && c.tag_name().name().eq_ignore_ascii_case("enclosure")
    }) {
        let Some(url) = node.attribute("url").map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        let mime = node.attribute("type").map(str::trim).filter(|s| !s.is_empty()).map(String::from);
        found = Some((url.to_string(), mime));
        break;
    }
    if found.is_none() {
        for node in item.children().filter(|c| {
            c.is_element() && c.tag_name().name().eq_ignore_ascii_case("content")
        }) {
            let Some(url) = node.attribute("url").map(str::trim).filter(|s| !s.is_empty()) else {
                continue;
            };
            let mime = node
                .attribute("type")
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(String::from);
            let is_audio = mime.as_deref().map(|m| m.to_ascii_lowercase().starts_with("audio/")).unwrap_or(false);
            if is_audio {
                found = Some((url.to_string(), mime));
                break;
            }
        }
    }
    // 文章页里指向 mp3 / m4a 的 `<link rel="enclosure" href>`（Atom 常用）。
    if found.is_none() {
        for link in item.children().filter(|c| {
            c.is_element() && c.tag_name().name().eq_ignore_ascii_case("link")
        }) {
            let rel = link.attribute("rel").unwrap_or("").trim().to_ascii_lowercase();
            let mime = link.attribute("type").map(str::trim).filter(|s| !s.is_empty()).map(String::from);
            let is_audio = rel == "enclosure"
                && mime.as_deref().map(|m| m.to_ascii_lowercase().starts_with("audio/")).unwrap_or(rel == "enclosure");
            if is_audio {
                if let Some(href) = link.attribute("href").map(str::trim).filter(|s| !s.is_empty()) {
                    found = Some((href.to_string(), mime));
                    break;
                }
            }
        }
    }
    let (url, mime) = found?;
    let duration = child_text(item, &["duration"]).as_deref().and_then(parse_duration);
    Some((url, mime, duration))
}

/// Podcasting 2.0 `<podcast:transcript url type>`（Sip `feeds.rs transcript_rank`：vtt 4 > srt 3 > json 2）。
fn rss_transcript(item: roxmltree::Node<'_, '_>) -> Option<(String, Option<String>)> {
    let mut best: Option<(u8, String, Option<String>)> = None;
    for node in item.children().filter(|c| {
        c.is_element() && c.tag_name().name().eq_ignore_ascii_case("transcript")
    }) {
        let Some(url) = node.attribute("url").map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        let kind = node.attribute("type").map(str::trim).filter(|s| !s.is_empty()).map(String::from);
        let lower = kind.clone().unwrap_or_default().to_ascii_lowercase();
        let rank = if lower.contains("vtt") { 4 } else if lower.contains("srt") || lower.contains("subrip") { 3 } else if lower.contains("json") { 2 } else { 0 };
        if best.as_ref().is_none_or(|b| rank > b.0) {
            best = Some((rank, url.to_string(), kind));
        }
    }
    best.map(|(_, url, kind)| (url, kind))
}

/// Atom `<link rel="enclosure" type="audio/..." href>`（Sip `feeds.rs` 的 Atom entry 不解析 enclosure，KN 补上）。
fn atom_audio(entry: roxmltree::Node<'_, '_>) -> Option<(String, Option<String>, Option<u32>)> {
    for link in entry.children().filter(|c| {
        c.is_element() && c.tag_name().name().eq_ignore_ascii_case("link")
    }) {
        let rel = link.attribute("rel").unwrap_or("").trim().to_ascii_lowercase();
        let mime = link.attribute("type").map(str::trim).filter(|s| !s.is_empty()).map(String::from);
        let is_audio = mime.as_deref().map(|m| m.to_ascii_lowercase().starts_with("audio/")).unwrap_or(false);
        if rel == "enclosure" && is_audio {
            if let Some(href) = link.attribute("href").map(str::trim).filter(|s| !s.is_empty()) {
                return Some((href.to_string(), mime, None));
            }
        }
    }
    None
}

fn parse_feed_xml(xml: &str) -> Result<ParsedFeed, String> {
    let cleaned = xml.trim_start_matches('\u{feff}');
    let doc = roxmltree::Document::parse(cleaned)
        .map_err(|e| format!("订阅源不是有效的 RSS/Atom 文件：{e}"))?;
    let root = doc.root_element();
    let root_name = root.tag_name().name().to_ascii_lowercase();

    match root_name.as_str() {
        "rss" => {
            let channel = child(root, &["channel"]).ok_or_else(|| "RSS 里没有 channel".to_string())?;
            let title = child_text(channel, &["title"]).unwrap_or_else(|| "未命名订阅".to_string());
            let site_url = child_text(channel, &["link"]);
            let description = feed_description(child_text(channel, &["description"]).as_deref());
            let icon_url = resolve_icon_url(
                child(channel, &["image"]).and_then(|image| child_text(image, &["url"])),
                site_url.as_deref(),
            );
            let mut items = Vec::new();
            for item in channel.children().filter(|c| {
                c.is_element() && c.tag_name().name().eq_ignore_ascii_case("item")
            }) {
                let title = child_text(item, &["title"]).unwrap_or_else(|| "（无标题）".to_string());
                let mut link = child_text(item, &["link"]).unwrap_or_default();
                if link.is_empty() {
                    link = atom_link(item).unwrap_or_default();
                }
                let guid = child_text(item, &["guid", "id"]).unwrap_or_default();
                if link.is_empty() {
                    link = guid.clone();
                }
                let author = child_text(item, &["creator", "author"]);
                let published = child_text(item, &["pubDate", "date", "published", "updated"]);
                let published_ms = published.as_deref().and_then(parse_time_ms);
                let description = child_text(item, &["description", "summary"]).unwrap_or_default();
                let encoded = child_text(item, &["encoded", "content"]).unwrap_or_default();
                let summary_source = if description.is_empty() { &encoded } else { &description };
                let summary = summary_for(summary_source);
                let content = if encoded.trim().is_empty() {
                    String::new()
                } else {
                    truncate_chars(&html_to_markdown(&encoded), MAX_STORED_CONTENT_CHARS)
                };
                let seed = if !guid.is_empty() {
                    guid.clone()
                } else if !link.is_empty() {
                    link.clone()
                } else {
                    format!("{title}\n{published:?}")
                };
                let audio = rss_audio(item);
                let transcript = rss_transcript(item);
                items.push(
                    ParsedItem {
                        id: fnv1a_hex(&seed),
                        title,
                        link,
                        author,
                        published,
                        published_ms,
                        summary,
                        content,
                        audio_url: None,
                        audio_type: None,
                        audio_duration: None,
                        transcript_url: None,
                        transcript_type: None,
                        read: None,
                    }
                    .with_enclosures(audio, transcript),
                );
            }
            Ok(ParsedFeed { title, site_url, description, icon_url, items })
        }
        "feed" => {
            let title = child_text(root, &["title"]).unwrap_or_else(|| "未命名订阅".to_string());
            let site_url = atom_link(root).or_else(|| child_text(root, &["link"]));
            let description = feed_description(child_text(root, &["subtitle"]).as_deref());
            let icon_url = resolve_icon_url(
                child_text(root, &["icon"]).or_else(|| child_text(root, &["logo"])),
                site_url.as_deref(),
            );
            let mut items = Vec::new();
            for entry in root.children().filter(|c| {
                c.is_element() && c.tag_name().name().eq_ignore_ascii_case("entry")
            }) {
                let title = child_text(entry, &["title"]).unwrap_or_else(|| "（无标题）".to_string());
                let link = atom_link(entry).unwrap_or_default();
                let entry_id = child_text(entry, &["id"]).unwrap_or_default();
                let author = child(entry, &["author"])
                    .and_then(|node| child_text(node, &["name"]))
                    .or_else(|| child_text(entry, &["author"]));
                let published = child_text(entry, &["published", "updated"]);
                let published_ms = published.as_deref().and_then(parse_time_ms);
                let summary_source = child_text(entry, &["summary", "content"]).unwrap_or_default();
                let summary = summary_for(&summary_source);
                let raw_content = child_text(entry, &["content"]).unwrap_or_default();
                let content = if raw_content.trim().is_empty() {
                    String::new()
                } else {
                    truncate_chars(&html_to_markdown(&raw_content), MAX_STORED_CONTENT_CHARS)
                };
                let seed = if !entry_id.is_empty() {
                    entry_id.clone()
                } else if !link.is_empty() {
                    link.clone()
                } else {
                    title.clone()
                };
                let audio = atom_audio(entry);
                items.push(
                    ParsedItem {
                        id: fnv1a_hex(&seed),
                        title,
                        link,
                        author,
                        published,
                        published_ms,
                        summary,
                        content,
                        audio_url: None,
                        audio_type: None,
                        audio_duration: None,
                        transcript_url: None,
                        transcript_type: None,
                        read: None,
                    }
                    .with_enclosures(audio, None),
                );
            }
            Ok(ParsedFeed { title, site_url, description, icon_url, items })
        }
        "rdf" => {
            // RSS 1.0（RDF）：item 直接挂在根节点下。
            let channel = child(root, &["channel"]);
            let title = channel
                .and_then(|node| child_text(node, &["title"]))
                .or_else(|| child_text(root, &["title"]))
                .unwrap_or_else(|| "未命名订阅".to_string());
            let site_url = channel
                .and_then(|node| child_text(node, &["link"]))
                .or_else(|| child_text(root, &["link"]));
            let description = feed_description(
                channel
                    .and_then(|node| child_text(node, &["description"]))
                    .or_else(|| child_text(root, &["description"]))
                    .as_deref(),
            );
            let icon_url = resolve_icon_url(
                child(root, &["image"]).and_then(|image| child_text(image, &["url"])),
                site_url.as_deref(),
            );
            let mut items = Vec::new();
            for item in root.children().filter(|c| {
                c.is_element() && c.tag_name().name().eq_ignore_ascii_case("item")
            }) {
                let title = child_text(item, &["title"]).unwrap_or_else(|| "（无标题）".to_string());
                let link = child_text(item, &["link"]).unwrap_or_default();
                let guid = child_text(item, &["about"]).unwrap_or_default();
                let published = child_text(item, &["date"]);
                let published_ms = published.as_deref().and_then(parse_time_ms);
                let description = child_text(item, &["description"]).unwrap_or_default();
                let summary = summary_for(&description);
                let content = if description.trim().is_empty() {
                    String::new()
                } else {
                    truncate_chars(&html_to_markdown(&description), MAX_STORED_CONTENT_CHARS)
                };
                let seed = if !guid.is_empty() {
                    guid.clone()
                } else if !link.is_empty() {
                    link.clone()
                } else {
                    title.clone()
                };
                items.push(ParsedItem {
                    id: fnv1a_hex(&seed),
                    title,
                    link: if link.is_empty() { guid } else { link },
                    author: None,
                    published,
                    published_ms,
                    summary,
                    content,
                    audio_url: None,
                    audio_type: None,
                    audio_duration: None,
                    transcript_url: None,
                    transcript_type: None,
                    read: None,
                });
            }
            Ok(ParsedFeed { title, site_url, description, icon_url, items })
        }
        _ => Err(format!("不认识的订阅格式：<{root_name}>（需要 RSS 或 Atom）")),
    }
}

/// 订阅源描述：去 HTML 标签、压空白、最多 300 字。
fn feed_description(raw: Option<&str>) -> String {
    raw.map(|text| truncate_chars(&html_to_text(text), 300))
        .unwrap_or_default()
}

/// 把订阅源声明的图标地址解析成绝对 http(s) 地址；相对地址按站点地址解析。
fn resolve_icon_url(raw: Option<String>, base: Option<&str>) -> Option<String> {
    let raw = raw?;
    let raw = raw.trim();
    if raw.is_empty() {
        return None;
    }
    if raw.starts_with("http://") || raw.starts_with("https://") {
        return Some(raw.to_string());
    }
    let base = base?.trim();
    if base.is_empty() {
        return None;
    }
    let joined = reqwest::Url::parse(base).ok()?.join(raw).ok()?.to_string();
    if joined.starts_with("http://") || joined.starts_with("https://") {
        Some(joined)
    } else {
        None
    }
}

/// 站点图标的候选地址：订阅源声明的图标优先，其次站点 origin 的 `/favicon.ico`
/// （同 Sip `FeedGroups.tsx:41-67` 的跳过主机表；KN 不依赖外部 favicon 服务）。
fn feed_icon_candidates(icon_url: Option<&str>, site_url: Option<&str>, feed_url: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    if let Some(icon) = icon_url.map(str::trim).filter(|s| !s.is_empty()) {
        if icon.starts_with("http://") || icon.starts_with("https://") {
            out.push(icon.to_string());
        }
    }
    let base = site_url
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(feed_url);
    let parsed = reqwest::Url::parse(base)
        .ok()
        .or_else(|| validate_url(base).ok());
    if let Some(parsed) = parsed {
        let host = parsed.host_str().unwrap_or("").to_ascii_lowercase();
        if !host.is_empty() && !FAVICON_SKIP_HOSTS.contains(&host.as_str()) {
            let fallback = format!("{}/favicon.ico", parsed.origin().ascii_serialization());
            if !out.contains(&fallback) {
                out.push(fallback);
            }
        }
    }
    out
}

fn host_of(url: &str) -> String {
    reqwest::Url::parse(url)
        .ok()
        .and_then(|parsed| parsed.host_str().map(str::to_string))
        .unwrap_or_else(|| url.to_string())
}

/// JSON Feed 1.0 / 1.1（Sip `rss_api.rs:637 parse_json_feed` 的 KN 适配版）。
fn parse_json_feed(json_text: &str, fallback_title: &str) -> Result<ParsedFeed, String> {
    let val: serde_json::Value =
        serde_json::from_str(json_text).map_err(|e| format!("JSON Feed 解析失败：{e}"))?;
    let obj = val
        .as_object()
        .ok_or_else(|| "不是有效的 JSON Feed".to_string())?;
    let version = obj
        .get("version")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    if !version.starts_with("https://jsonfeed.org/version/")
        && !version.starts_with("http://jsonfeed.org/version/")
    {
        return Err("不是有效的 JSON Feed".to_string());
    }
    let text_non_empty = |value: &serde_json::Value, key: &str| -> Option<String> {
        value
            .get(key)
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from)
    };
    let feed_title = text_non_empty(&val, "title").unwrap_or_else(|| fallback_title.to_string());
    let site_url = text_non_empty(&val, "home_page_url");
    let description = text_non_empty(&val, "description")
        .map(|text| truncate_chars(&html_to_text(&text), 300))
        .unwrap_or_default();
    let icon_url = resolve_icon_url(
        text_non_empty(&val, "icon").or_else(|| text_non_empty(&val, "favicon")),
        site_url.as_deref(),
    );
    let mut items = Vec::new();
    if let Some(list) = obj.get("items").and_then(|v| v.as_array()) {
        for item in list.iter().take(MAX_ITEMS_PER_FEED) {
            let link = text_non_empty(item, "url")
                .or_else(|| text_non_empty(item, "external_url"))
                .unwrap_or_default();
            let content_html = text_non_empty(item, "content_html");
            let content_text = text_non_empty(item, "content_text");
            let summary_raw = text_non_empty(item, "summary");
            let title = text_non_empty(item, "title")
                .or_else(|| {
                    summary_raw
                        .as_deref()
                        .or(content_text.as_deref())
                        .and_then(|text| text.lines().map(str::trim).find(|line| !line.is_empty()))
                        .map(|line| line.chars().take(80).collect::<String>())
                })
                .unwrap_or_else(|| "（无标题）".to_string());
            let raw_guid = match item.get("id") {
                Some(serde_json::Value::String(s)) if !s.trim().is_empty() => s.trim().to_string(),
                Some(serde_json::Value::Number(n)) => n.to_string(),
                _ => {
                    if !link.is_empty() {
                        link.clone()
                    } else {
                        title.clone()
                    }
                }
            };
            let author = item
                .get("authors")
                .and_then(|v| v.as_array())
                .and_then(|list| list.first())
                .and_then(|a| text_non_empty(a, "name"))
                .or_else(|| item.get("author").and_then(|a| text_non_empty(a, "name")));
            let published = text_non_empty(item, "date_published")
                .or_else(|| text_non_empty(item, "date_modified"));
            let published_ms = published.as_deref().and_then(parse_time_ms);
            let summary_source = summary_raw
                .clone()
                .or_else(|| content_html.clone())
                .or_else(|| content_text.clone())
                .unwrap_or_default();
            let summary = summary_for(&summary_source);
            let content = if let Some(html) = content_html.as_deref() {
                html_to_markdown(html)
            } else {
                content_text.unwrap_or_default()
            };
            let audio_url = item
                .get("attachments")
                .and_then(|v| v.as_array())
                .and_then(|list| list.first())
                .and_then(|a| text_non_empty(a, "url"))
                .or_else(|| text_non_empty(item, "audio_url"));
            let audio_type = item
                .get("attachments")
                .and_then(|v| v.as_array())
                .and_then(|list| list.first())
                .and_then(|a| text_non_empty(a, "mime_type"));
            let audio_duration = item
                .get("duration")
                .and_then(|v| v.as_f64())
                .filter(|d| *d > 0.0)
                .map(|d| d.round() as u32);
            let transcript_url = item
                .get("transcripts")
                .and_then(|v| v.as_array())
                .and_then(|list| list.first())
                .and_then(|a| text_non_empty(a, "url"));
            let transcript_type = item
                .get("transcripts")
                .and_then(|v| v.as_array())
                .and_then(|list| list.first())
                .and_then(|a| text_non_empty(a, "type"))
                .or_else(|| {
                    item.get("transcripts")
                        .and_then(|v| v.as_array())
                        .and_then(|list| list.first())
                        .and_then(|a| text_non_empty(a, "mime_type"))
                });
            items.push(ParsedItem {
                id: fnv1a_hex(&raw_guid),
                title,
                link,
                author,
                published,
                published_ms,
                summary,
                content: truncate_chars(&content, MAX_STORED_CONTENT_CHARS),
                audio_url,
                audio_type,
                audio_duration,
                transcript_url,
                transcript_type,
                read: None,
            });
        }
    }
    Ok(ParsedFeed {
        title: feed_title,
        site_url,
        description,
        icon_url,
        items,
    })
}

fn parse_feed_content(text: &str, fallback_title: &str) -> Result<ParsedFeed, String> {
    let trimmed = text.trim_start_matches('\u{feff}').trim_start();
    if trimmed.starts_with('{') {
        parse_json_feed(trimmed, fallback_title)
    } else {
        parse_feed_xml(trimmed)
    }
}

/// 从网页里找 `<link rel="alternate" type="application/rss+xml|atom+xml|feed+json">`，
/// 相对地址按页面 URL 解析。直接改编自 Sip `ext/sip-native/src/rss_api.rs:1049`。
fn discover_feed_url_from_html(base_url: &str, html: &str) -> Option<String> {
    static LINK_RE: std::sync::LazyLock<Option<Regex>> = std::sync::LazyLock::new(|| {
        Regex::new(r#"(?is)<link\b[^>]*rel=["'][^"']*alternate[^"']*["'][^>]*>"#).ok()
    });
    static TYPE_RE: std::sync::LazyLock<Option<Regex>> = std::sync::LazyLock::new(|| {
        Regex::new(r#"(?i)type=["']application/(?:rss\+xml|atom\+xml|feed\+json)["']"#).ok()
    });
    static HREF_RE: std::sync::LazyLock<Option<Regex>> =
        std::sync::LazyLock::new(|| Regex::new(r#"(?i)href=["']([^"']+)["']"#).ok());
    let base = reqwest::Url::parse(base_url).ok()?;
    for found in LINK_RE.as_ref()?.find_iter(html) {
        let tag = found.as_str();
        if !TYPE_RE.as_ref()?.is_match(tag) {
            continue;
        }
        if let Some(cap) = HREF_RE.as_ref()?.captures(tag).and_then(|c| c.get(1)) {
            if let Ok(resolved) = base.join(cap.as_str().trim()) {
                let url = resolved.to_string();
                if url.starts_with("http://") || url.starts_with("https://") {
                    return Some(url);
                }
            }
        }
    }
    None
}

async fn fetch_feed(url: &str) -> Result<(String, ParsedFeed), String> {
    let (final_url, body) = fetch_text(url).await?;
    let head: String = body
        .trim_start_matches('\u{feff}')
        .trim_start()
        .chars()
        .take(64)
        .collect::<String>()
        .to_ascii_lowercase();
    let is_webpage = head.starts_with("<!doctype html") || head.starts_with("<html");
    let (feed_url, feed_body) = if is_webpage {
        let discovered = discover_feed_url_from_html(&final_url, &body)
            .filter(|found| {
                found != &final_url
                    && (found.starts_with("http://") || found.starts_with("https://"))
            })
            .ok_or_else(|| "该网页没有提供 RSS、Atom 或 JSON Feed 地址，请粘贴订阅链接".to_string())?;
        let (_feed_final, discovered_body) = fetch_text(&discovered).await?;
        (discovered, discovered_body)
    } else {
        (final_url, body)
    };
    let fallback = host_of(&feed_url);
    let parsed = parse_feed_content(&feed_body, &fallback)?;
    if parsed.items.is_empty() && parsed.title.trim().is_empty() {
        return Err("订阅源里没有找到任何内容".to_string());
    }
    Ok((feed_url, parsed))
}

/* ── OPML 导入 / 导出（Sip rss_api.rs:1349-1645 的 KN 适配版） ───────── */

#[derive(Clone, Debug, PartialEq)]
struct OpmlEntry {
    title: String,
    url: String,
    group_name: String,
    parent_group: Option<String>,
    site_url: Option<String>,
}

/// 容忍 BOM、控制字符与未转义 `&`（Sip rss_xml.rs:clean_feed_noise 的精简版）。
fn clean_xml_noise(xml: &str) -> String {
    let filtered: String = xml
        .trim_start_matches('\u{feff}')
        .trim_start()
        .chars()
        .filter(|ch| *ch == '\n' || *ch == '\r' || *ch == '\t' || *ch >= ' ')
        .collect();
    let bytes = filtered.as_bytes();
    let mut out = String::with_capacity(filtered.len() + 64);
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'&' {
            let rest = &filtered[i..];
            let name_len = rest.as_bytes()[1..]
                .iter()
                .take(33)
                .take_while(|b| b.is_ascii_alphanumeric() || **b == b'#')
                .count();
            if name_len == 0 || rest.as_bytes().get(1 + name_len) != Some(&b';') {
                out.push_str("&amp;");
                i += 1;
                continue;
            }
            let entity = &rest[..name_len + 2];
            if matches!(entity, "&amp;" | "&lt;" | "&gt;" | "&quot;" | "&apos;")
                || entity.starts_with("&#")
            {
                out.push_str(entity);
            } else {
                // 未知命名实体：转成字面文本，交给 XML 解析成普通字符。
                out.push_str("&amp;");
                out.push_str(&rest[1..name_len + 2]);
            }
            i += name_len + 2;
        } else {
            let ch = filtered[i..].chars().next().unwrap_or(' ');
            out.push(ch);
            i += ch.len_utf8();
        }
    }
    out
}

fn parse_plain_feed_list(text: &str) -> Vec<OpmlEntry> {
    static MD_RE: std::sync::LazyLock<Regex> =
        std::sync::LazyLock::new(|| Regex::new(r"\[([^\]]+)\]\((https?://[^\s)]+)\)").expect("md regex"));
    static URL_RE: std::sync::LazyLock<Regex> = std::sync::LazyLock::new(|| {
        Regex::new(r#"https?://[^\s<>'")\],;]+"#).expect("url regex")
    });
    let mut out = Vec::new();
    for raw_line in text.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with("//") {
            continue;
        }
        if let Some(cap) = MD_RE.captures(line) {
            let title = cap.get(1).map(|m| m.as_str().trim()).unwrap_or("");
            let url = cap
                .get(2)
                .map(|m| m.as_str().trim_end_matches([')', '>', ',', ';', '.']))
                .unwrap_or("");
            if !url.is_empty() {
                out.push(OpmlEntry {
                    title: if title.is_empty() { url.to_string() } else { title.to_string() },
                    url: url.to_string(),
                    group_name: String::new(),
                    parent_group: None,
                    site_url: None,
                });
                continue;
            }
        }
        let Some(found) = URL_RE.find(line) else { continue };
        let url = found.as_str().trim_end_matches([')', '>', ',', ';']);
        let before = line[..found.start()]
            .trim()
            .trim_end_matches(['|', '\t', ',', ':', '-', '—'])
            .trim();
        let after = line[found.end()..]
            .trim()
            .trim_start_matches(['|', '\t', ',', ':', '-', '—'])
            .trim();
        let title = if !before.is_empty() {
            before.to_string()
        } else if !after.is_empty() {
            after.to_string()
        } else {
            url.to_string()
        };
        out.push(OpmlEntry {
            title,
            url: url.to_string(),
            group_name: String::new(),
            parent_group: None,
            site_url: None,
        });
    }
    out
}

fn parse_opml(xml: &str) -> Result<Vec<OpmlEntry>, String> {
    let trimmed = xml.trim_start_matches('\u{feff}').trim_start();
    if trimmed.is_empty() {
        return Err("文件内容为空".to_string());
    }
    let retry;
    let parsed_doc = if trimmed.starts_with('<') {
        match roxmltree::Document::parse(trimmed) {
            Ok(doc) => Some(doc),
            Err(_) => {
                retry = clean_xml_noise(trimmed);
                roxmltree::Document::parse(&retry).ok()
            }
        }
    } else {
        None
    };
    if let Some(doc) = parsed_doc {
        let mut out = Vec::new();
        fn walk(node: roxmltree::Node<'_, '_>, group_path: &[String], out: &mut Vec<OpmlEntry>) {
            for child in node.children().filter(|c| c.is_element()) {
                if child.tag_name().name().eq_ignore_ascii_case("outline") {
                    let has_child_outlines = child
                        .children()
                        .any(|c| c.is_element() && c.tag_name().name().eq_ignore_ascii_case("outline"));
                    let feed_url = child
                        .attribute("xmlUrl")
                        .or_else(|| child.attribute("xmlurl"))
                        .or_else(|| child.attribute("xml_url"))
                        .or_else(|| if !has_child_outlines { child.attribute("url") } else { None })
                        .map(str::trim)
                        .filter(|s| s.starts_with("http://") || s.starts_with("https://"));
                    if let Some(url) = feed_url {
                        let title = child
                            .attribute("title")
                            .or_else(|| child.attribute("text"))
                            .unwrap_or(url)
                            .trim()
                            .to_string();
                        let site_url = child
                            .attribute("htmlUrl")
                            .or_else(|| child.attribute("htmlurl"))
                            .map(String::from);
                        let (parent_group, group_name) = if group_path.len() >= 2 {
                            (Some(group_path[0].clone()), group_path[1..].join(" / "))
                        } else if group_path.len() == 1 {
                            (None, group_path[0].clone())
                        } else {
                            (None, String::new())
                        };
                        out.push(OpmlEntry {
                            title,
                            url: url.to_string(),
                            group_name,
                            parent_group,
                            site_url,
                        });
                    } else {
                        let label = child
                            .attribute("title")
                            .or_else(|| child.attribute("text"))
                            .unwrap_or("")
                            .trim();
                        let mut next = group_path.to_vec();
                        if !label.is_empty() {
                            next.push(label.to_string());
                        }
                        walk(child, &next, out);
                    }
                } else {
                    walk(child, group_path, out);
                }
            }
        }
        walk(doc.root_element(), &[], &mut out);
        if !out.is_empty() || trimmed.to_ascii_lowercase().contains("<opml") {
            return Ok(out);
        }
        let plain = parse_plain_feed_list(trimmed);
        if !plain.is_empty() {
            return Ok(plain);
        }
        return Ok(out);
    }
    let plain = parse_plain_feed_list(trimmed);
    if !plain.is_empty() {
        return Ok(plain);
    }
    Err("OPML 或订阅列表解析失败，请确认文件内容有效".to_string())
}

fn opml_full_group(entry: &OpmlEntry) -> String {
    match entry
        .parent_group
        .as_deref()
        .map(str::trim)
        .filter(|parent| !parent.is_empty())
    {
        Some(parent) => {
            let child = entry.group_name.trim();
            if child.is_empty() {
                parent.to_string()
            } else {
                format!("{parent} / {child}")
            }
        }
        None => entry.group_name.trim().to_string(),
    }
}

/// 把 OPML 里的订阅合并进状态：按 URL 小写去重，不覆盖已有订阅的条目与已读。
fn import_opml_into_state(state: &mut ReaderState, xml: &str) -> Result<(usize, usize, usize), String> {
    let entries = parse_opml(xml)?;
    let total = entries.len();
    let mut existing: HashSet<String> = state
        .feeds
        .iter()
        .map(|feed| feed.url.trim().to_lowercase())
        .collect();
    let now = now_iso();
    let mut added = 0usize;
    let mut skipped = 0usize;
    for entry in entries {
        let url = entry.url.trim().to_string();
        let key = url.to_lowercase();
        if !existing.insert(key) {
            skipped += 1;
            continue;
        }
        let feed_id = feed_id_for(&url);
        if state.feeds.iter().any(|feed| feed.id == feed_id) {
            skipped += 1;
            continue;
        }
        state.feeds.push(ReaderFeed {
            id: feed_id,
            url,
            title: if entry.title.trim().is_empty() {
                "未命名订阅".to_string()
            } else {
                entry.title.trim().to_string()
            },
            site_url: entry
                .site_url
                .clone()
                .map(|site| site.trim().to_string())
                .filter(|site| !site.is_empty()),
            added_at: now.clone(),
            fetched_at: None,
            error: None,
            group_name: opml_full_group(&entry),
            description: String::new(),
            icon_url: None,
            icon_path: None,
        });
        added += 1;
    }
    Ok((added, skipped, total))
}

fn opml_escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn write_opml_feed(xml: &mut String, indent: &str, feed: &ReaderFeed) {
    let url = feed.url.trim();
    let title = if feed.title.trim().is_empty() { url } else { feed.title.trim() };
    let html_attr = feed
        .site_url
        .as_deref()
        .map(str::trim)
        .filter(|site| !site.is_empty())
        .map(|site| format!(" htmlUrl=\"{}\"", opml_escape(site)))
        .unwrap_or_default();
    xml.push_str(&format!(
        "{indent}<outline type=\"rss\" text=\"{}\" title=\"{}\" xmlUrl=\"{}\"{}/>\n",
        opml_escape(title),
        opml_escape(title),
        opml_escape(url),
        html_attr
    ));
}

#[derive(Default)]
struct OpmlGroupNode {
    feeds: Vec<ReaderFeed>,
    children: BTreeMap<String, OpmlGroupNode>,
}

fn insert_opml_feed(node: &mut OpmlGroupNode, path: &[String], feed: &ReaderFeed) {
    let Some((head, tail)) = path.split_first() else {
        node.feeds.push(feed.clone());
        return;
    };
    insert_opml_feed(node.children.entry(head.clone()).or_default(), tail, feed);
}

fn emit_opml_group(xml: &mut String, indent: &str, name: &str, node: &OpmlGroupNode) {
    xml.push_str(&format!(
        "{indent}<outline text=\"{}\" title=\"{}\">\n",
        opml_escape(name),
        opml_escape(name)
    ));
    let child_indent = format!("{indent}  ");
    for feed in &node.feeds {
        write_opml_feed(xml, &child_indent, feed);
    }
    for (child_name, child) in &node.children {
        emit_opml_group(xml, &child_indent, child_name, child);
    }
    xml.push_str(&format!("{indent}</outline>\n"));
}

fn export_opml(feeds: &[ReaderFeed]) -> String {
    let mut root = OpmlGroupNode::default();
    for feed in feeds {
        let url = feed.url.trim();
        if !(url.starts_with("http://") || url.starts_with("https://")) {
            continue;
        }
        let path: Vec<String> = feed
            .group_name
            .split(" / ")
            .map(str::trim)
            .filter(|part| !part.is_empty())
            .map(String::from)
            .collect();
        insert_opml_feed(&mut root, &path, feed);
    }
    let mut xml = String::from(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<opml version=\"2.0\">\n  <head><title>KN · 阅读收件箱 RSS 订阅</title></head>\n  <body>\n",
    );
    for feed in &root.feeds {
        write_opml_feed(&mut xml, "    ", feed);
    }
    for (name, child) in &root.children {
        emit_opml_group(&mut xml, "    ", name, child);
    }
    xml.push_str("  </body>\n</opml>\n");
    xml
}

/* ── 状态合并 ───────────────────────────────────────────── */

fn merge_feed_items(state: &mut ReaderState, feed_id: &str, items: Vec<ParsedItem>) {
    let mut next: Vec<ReaderItem> = Vec::new();
    for parsed in items {
        let id = format!("{feed_id}-{}", parsed.id);
        let existing = state.items.iter().find(|item| item.id == id).cloned();
        next.push(ReaderItem {
            id,
            feed_id: feed_id.to_string(),
            title: parsed.title,
            link: parsed.link,
            author: parsed.author,
            published: parsed.published,
            published_ms: parsed.published_ms,
            summary: parsed.summary,
            content: if parsed.content.is_empty() {
                existing.as_ref().map(|item| item.content.clone()).unwrap_or_default()
            } else {
                parsed.content
            },
            audio_url: parsed.audio_url,
            audio_type: parsed.audio_type,
            audio_duration: parsed.audio_duration,
            transcript_url: parsed.transcript_url,
            transcript_type: parsed.transcript_type,
            read: parsed.read.unwrap_or_else(|| existing.as_ref().map(|item| item.read).unwrap_or(false)),
        });
    }
    next.sort_by(|a, b| {
        b.published_ms
            .unwrap_or(i64::MIN)
            .cmp(&a.published_ms.unwrap_or(i64::MIN))
    });
    next.truncate(MAX_ITEMS_PER_FEED);
    state.items.retain(|item| item.feed_id != feed_id);
    state.items.extend(next);
    state.items.sort_by(|a, b| {
        b.published_ms
            .unwrap_or(i64::MIN)
            .cmp(&a.published_ms.unwrap_or(i64::MIN))
    });
}

/* ── 本地库订阅（Obsidian 库 / 任意 Markdown 文件夹，只读；PLAN §142） ───── */

/// 单个本地库订阅源最多收录的 Markdown 文件数；一个文件夹里文件太多时截断，避免一次读爆内存。
const MAX_LOCAL_FILES: usize = 1000;
/// 递归扫描的最大目录深度。
const MAX_LOCAL_DEPTH: usize = 16;
/// 本地库扫描跳过的目录名（隐藏目录另外按 `.` 开头跳过）。
const LOCAL_SKIP_DIRS: &[&str] = &["node_modules", "target", "dist", "build", "coverage", "vendor", "trash"];

#[derive(Default, Debug)]
struct LocalFrontmatter {
    title: Option<String>,
    author: Option<String>,
    source_url: Option<String>,
    published: Option<String>,
    sort_date: Option<String>,
    tags: Vec<String>,
    read: Option<bool>,
}

fn unquote_yaml(raw: &str) -> String {
    let text = raw.trim();
    let unquoted = if text.len() >= 2
        && ((text.starts_with('"') && text.ends_with('"'))
            || (text.starts_with('\'') && text.ends_with('\'')))
    {
        &text[1..text.len() - 1]
    } else {
        text
    };
    unquoted.replace("\\\"", "\"")
}

fn parse_yaml_list_inline(val: &str) -> Vec<String> {
    let text = val.trim();
    let inner = text
        .strip_prefix('[')
        .and_then(|rest| rest.strip_suffix(']'))
        .unwrap_or(text);
    inner
        .split(',')
        .map(|item| unquote_yaml(item).trim_start_matches('#').trim().to_string())
        .filter(|item| !item.is_empty())
        .collect()
}

/// 拆出笔记开头的 YAML frontmatter：返回 `(frontmatter 文本, 正文)`；没有闭合的 `---` 就整体当正文。
/// 对应 Sip `obsidian_source.rs:322-339 split_frontmatter`（自用授权，见 third_party/sip/README.md）。
fn split_local_frontmatter(raw: &str) -> (Option<String>, String) {
    let text = raw
        .strip_prefix('\u{feff}')
        .unwrap_or(raw)
        .replace("\r\n", "\n")
        .replace('\r', "\n");
    if !text.starts_with("---\n") {
        return (None, text);
    }
    let Some(rel_end) = text[4..].find("\n---") else {
        return (None, text);
    };
    let end = 4 + rel_end;
    let after = &text[end + 4..];
    let body = if let Some(rest) = after.strip_prefix('\n') {
        rest.to_string()
    } else if after.is_empty() {
        String::new()
    } else {
        return (None, text);
    };
    (Some(text[4..end].to_string()), body)
}

/// 解析 Obsidian 笔记常用的 frontmatter 字段：标题、作者、原文地址、日期、标签、已读标记。
/// 对应 Sip `obsidian_source.rs:370-483 parse_frontmatter` 的 KN 精简版（自用授权）。
fn parse_local_frontmatter(yaml: &str) -> LocalFrontmatter {
    let mut fm = LocalFrontmatter::default();
    let mut active_list: Option<&'static str> = None;
    for raw_line in yaml.lines() {
        let line = raw_line.trim_end();
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if (line.starts_with("  - ") || line.starts_with("- ") || line.starts_with("\t- "))
            && active_list.is_some()
        {
            let item = unquote_yaml(trimmed.trim_start_matches('-').trim())
                .trim_start_matches('#')
                .trim()
                .to_string();
            if !item.is_empty() && active_list == Some("tags") {
                fm.tags.push(item);
            }
            continue;
        }
        active_list = None;
        let Some((k, v)) = trimmed.split_once(':') else {
            continue;
        };
        let key = k.trim().to_ascii_lowercase();
        let val = v.trim();
        match key.as_str() {
            "title" => {
                let s = unquote_yaml(val);
                if !s.is_empty() {
                    fm.title = Some(s);
                }
            }
            "author" | "authors" | "creator" => {
                let s = unquote_yaml(val).replace("[[", "").replace("]]", "");
                if !s.is_empty() {
                    fm.author = Some(s);
                }
            }
            "source" | "url" | "source_url" | "link" | "site" => {
                let s = unquote_yaml(val);
                if (s.starts_with("http://") || s.starts_with("https://")) && fm.source_url.is_none() {
                    fm.source_url = Some(s);
                }
            }
            "created" | "saved_date" => {
                let s = unquote_yaml(val);
                if !s.is_empty() && fm.sort_date.is_none() {
                    fm.sort_date = Some(s);
                }
            }
            "published" | "date" => {
                let s = unquote_yaml(val);
                if !s.is_empty() && fm.published.is_none() {
                    fm.published = Some(s);
                }
            }
            "tags" | "tag" => {
                if val.is_empty() {
                    active_list = Some("tags");
                } else {
                    fm.tags.extend(parse_yaml_list_inline(val));
                }
            }
            "sip_read" => {
                let s = unquote_yaml(val).to_ascii_lowercase();
                if s == "true" || s == "1" {
                    fm.read = Some(true);
                } else if s == "false" || s == "0" {
                    fm.read = Some(false);
                }
            }
            _ => {}
        }
    }
    fm
}

fn strip_inline_highlights(body: &str) -> String {
    static RE_INLINE_HL: std::sync::LazyLock<Regex> = std::sync::LazyLock::new(|| {
        Regex::new(r"(?i)==([^\n=]{1,2000}?)==|<mark(?:\s[^>]*)?>([^<]{1,2000})</mark>").unwrap()
    });
    RE_INLINE_HL
        .replace_all(body, |caps: &regex::Captures| format!("{}{}", caps.get(1).map(|m| m.as_str()).unwrap_or(""), caps.get(2).map(|m| m.as_str()).unwrap_or("")))
        .into_owned()
}

fn collect_local_md_files(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    if depth > MAX_LOCAL_DEPTH || out.len() >= MAX_LOCAL_FILES {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut paths: Vec<PathBuf> = entries.filter_map(|entry| entry.ok().map(|e| e.path())).collect();
    paths.sort();
    for path in paths {
        if out.len() >= MAX_LOCAL_FILES {
            return;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name.starts_with('.') {
            continue;
        }
        let Ok(meta) = fs::metadata(&path) else {
            continue;
        };
        if meta.is_dir() {
            if LOCAL_SKIP_DIRS.iter().any(|skip| name.eq_ignore_ascii_case(skip)) {
                continue;
            }
            collect_local_md_files(&path, depth + 1, out);
        } else if meta.is_file()
            && path
                .extension()
                .and_then(|ext| ext.to_str())
                .is_some_and(|ext| ext.eq_ignore_ascii_case("md"))
        {
            out.push(path);
        }
    }
}

/// 一条本地笔记转成订阅条目：标题取 frontmatter 或首个 `# ` 标题或文件名；正文去掉与标题重复的首个标题行；
/// 没有 frontmatter 原文地址时用 `obsidian://open?path=<绝对路径>`；标签与 `sip_read` 从 frontmatter 读取。
fn local_item_from_file(root: &Path, path: &Path, mtime_ms: i64) -> Option<ParsedItem> {
    let raw = fs::read_to_string(path).ok()?;
    let (fm_text, body_raw) = split_local_frontmatter(&raw);
    let fm = fm_text.as_deref().map(parse_local_frontmatter).unwrap_or_default();
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("未命名笔记")
        .to_string();
    let heading = body_raw
        .lines()
        .find_map(|line| line.trim().strip_prefix("# ").map(|s| s.trim().to_string()))
        .filter(|s| !s.is_empty());
    let title = fm.title.clone().or(heading).unwrap_or_else(|| stem.clone());
    let abs = path.to_string_lossy().to_string();
    let link = fm
        .source_url
        .clone()
        .unwrap_or_else(|| format!("obsidian://open?path={}", percent_encode(&abs)));
    let rel = path
        .strip_prefix(root)
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_else(|_| abs.clone());
    let sort_date = fm.sort_date.as_deref().or(fm.published.as_deref());
    let published_ms = parse_date_ms(sort_date, mtime_ms);
    let summary = summarize_markdown(&strip_inline_highlights(&body_raw), 220);
    let clean_body = strip_inline_highlights(&body_raw);
    // 如果正文首个非空行就是 `# 标题`，去掉它（与 Sip `obsidian_source.rs:860-865` 一致）。
    let trimmed_start = clean_body.trim_start();
    let content = match trimmed_start.split_once('\n') {
        Some((line, rest))
            if line.trim().strip_prefix("# ").map(str::trim) == Some(title.as_str()) =>
        {
            rest.trim_start().to_string()
        }
        _ => trimmed_start.to_string(),
    };
    let rel_slash = rel.replace('\\', "/");
    let component_key = if clean_body.trim().is_empty() { format!("empty\n{rel_slash}") } else { rel_slash.clone() };
    Some(ParsedItem {
        id: fnv1a_hex(&component_key),
        title,
        link,
        author: fm.author,
        published: fm.published,
        published_ms: Some(published_ms),
        summary,
        content: truncate_chars(&content, MAX_STORED_CONTENT_CHARS),
        audio_url: None,
        audio_type: None,
        audio_duration: None,
        transcript_url: None,
        transcript_type: None,
        read: fm.read,
    })
}

/// 扫描一个本地 Markdown 目录（只读）：返回订阅源元信息与按时间倒序的条目。
fn scan_local_feed(path: &str) -> Result<ParsedFeed, String> {
    let root = Path::new(path);
    if !root.is_dir() {
        return Err(format!("本地库目录不存在或不是文件夹：{path}"));
    }
    let mut files = Vec::new();
    collect_local_md_files(root, 0, &mut files);
    let mut items = Vec::new();
    for file in files {
        let mtime_ms = fs::metadata(&file)
            .ok()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        if let Some(item) = local_item_from_file(root, &file, mtime_ms) {
            items.push(item);
        }
    }
    items.sort_by(|a, b| {
        b.published_ms
            .unwrap_or(i64::MIN)
            .cmp(&a.published_ms.unwrap_or(i64::MIN))
    });
    items.truncate(MAX_ITEMS_PER_FEED);
    let name = root
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|n| !n.is_empty())
        .unwrap_or("本地库")
        .to_string();
    Ok(ParsedFeed {
        title: name.clone(),
        site_url: None,
        description: format!("本地库「{name}」（只读，不写回源笔记）"),
        icon_url: None,
        items,
    })
}

/// 从本地库订阅源的 url（`obsidian://open?path=<编码路径>`）还原文件夹路径。
fn local_feed_path(feed_url: &str) -> Option<String> {
    let rest = feed_url.strip_prefix("obsidian://open?path=")?;
    let rest = rest.split('&').next().unwrap_or(rest);
    Some(percent_decode(rest))
}

fn percent_decode(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hi = (bytes[i + 1] as char).to_digit(16);
            let lo = (bytes[i + 2] as char).to_digit(16);
            if let (Some(hi), Some(lo)) = (hi, lo) {
                out.push((hi * 16 + lo) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/* ── 正文抽取 ───────────────────────────────────────────── */

fn readable_article(html: &str, url: &str) -> Result<ReaderArticle, String> {
    let config = dom_smoothie::Config {
        strict_visibility: true,
        ..Default::default()
    };
    let mut readability = dom_smoothie::Readability::new(html, Some(url), Some(config))
        .map_err(|e| format!("页面解析失败：{e}"))?;
    let article = readability.parse().map_err(|e| format!("未能提取正文：{e}"))?;
    let content_html = article.content.to_string();
    let markdown = html_to_markdown(&content_html);
    let text_len = article.text_content.trim().chars().count();
    if text_len < 20 && markdown.trim().chars().count() < 20 {
        return Err("没有从页面里提取到正文（可能需要登录，或正文由脚本渲染）".to_string());
    }
    let title = {
        let trimmed = article.title.trim();
        if trimmed.is_empty() {
            reqwest::Url::parse(url)
                .ok()
                .and_then(|u| u.host_str().map(str::to_string))
                .unwrap_or_else(|| url.to_string())
        } else {
            trimmed.to_string()
        }
    };
    let resolve = |raw: Option<String>| -> Option<String> {
        let raw = raw?;
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return None;
        }
        reqwest::Url::parse(url)
            .ok()
            .and_then(|base| base.join(trimmed).ok())
            .map(|joined| joined.to_string())
    };
    Ok(ReaderArticle {
        url: url.to_string(),
        title,
        byline: article.byline.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
        site_name: article.site_name.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
        excerpt: article.excerpt.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
        published_time: article
            .published_time
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()),
        lead_image: resolve(article.image),
        markdown,
        images_saved: 0,
        images_failed: 0,
    })
}

/// 给接收 Tauri 事件的进度回调：把任务 token 填进每个事件再发射。
fn progress_sink(
    app: &tauri::AppHandle,
    event: &'static str,
    token: &str,
) -> impl Fn(ReaderProgress) + Send + Sync + 'static {
    let app = app.clone();
    let token = token.to_string();
    move |mut p: ReaderProgress| {
        p.token = token.clone();
        let _ = app.emit(event, &p);
    }
}

fn progress_event(stage: &str, percent: u32, done: usize, total: usize, saved: usize, failed: usize) -> ReaderProgress {
    ReaderProgress {
        token: String::new(),
        stage: stage.to_string(),
        percent,
        done,
        total,
        saved,
        failed,
    }
}

/// 抓页面 → 抽正文 → 有库时把正文里的图片下载到 `<vault>/剪藏/assets/<slug>/` 并改写为相对路径。
async fn fetch_article(
    url: &str,
    vault: Option<&str>,
    emit: &(dyn Fn(ReaderProgress) + Send + Sync),
) -> Result<ReaderArticle, String> {
    emit(progress_event("fetch", 5, 0, 0, 0, 0));
    let (final_url, html) = fetch_text(url).await?;
    emit(progress_event("extract", 35, 0, 0, 0, 0));
    let mut article = readable_article(&html, &final_url)?;
    let vault_dir = vault.map(Path::new).filter(|dir| dir.is_dir());
    if let Some(vault_dir) = vault_dir {
        let slug = clip_asset_slug(&final_url);
        let client = reqwest::Client::builder()
            .user_agent("KN/0.1 (+Tauri; reader inbox)")
            .build()
            .map_err(|e| format!("网络初始化失败：{e}"))?;
        let clip_dir = vault_dir.join(CLIP_DIR);
        let (markdown, saved, failed) = localize_markdown_images(
            &client,
            &article.markdown,
            &final_url,
            &clip_dir,
            &slug,
            Some(emit),
        )
        .await;
        article.markdown = markdown;
        article.images_saved = saved;
        article.images_failed = failed;
    }
    emit(progress_event("done", 100, 0, 0, article.images_saved, article.images_failed));
    Ok(article)
}

/* ── 剪藏图片本地化（延续 Sip web_clipper_images.rs，见 third_party/sip/README.md） ── */

/// 只接受 http / https 且不带凭据的地址（同 Sip `web_clipper_images.rs:15-25`）。
fn image_remote(raw: &str) -> Option<reqwest::Url> {
    let mut url = reqwest::Url::parse(raw).ok()?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return None;
    }
    url.set_fragment(None);
    Some(url)
}

/// 外层链接若指向一张直链原图（扩展名是图片且不在追踪/广告名单里），优先下载原图；
/// 否则回退到缩图。规则与 Sip `web_clipper_images.rs:28-43` 一致。
fn original_image(link: &str, thumbnail: &str) -> Option<reqwest::Url> {
    static EXT: std::sync::LazyLock<Regex> = std::sync::LazyLock::new(|| {
        Regex::new(r"(?i)\.(?:png|jpe?g|webp|gif|avif|bmp)$").unwrap()
    });
    static SKIP: std::sync::LazyLock<Regex> = std::sync::LazyLock::new(|| {
        Regex::new(r"(?i)spacer|pixel|tracking|1x1|favicon|twemoji|emoji/|shields\.io|badgen\.net|\.svg(?:$|\?)")
            .unwrap()
    });
    static AD: std::sync::LazyLock<Regex> = std::sync::LazyLock::new(|| {
        Regex::new(r"(?i)(?:^|[./_-])(?:ads?|beacons?|trackers?|doubleclick|googlesyndication|adservice)(?:[./_-]|$)")
            .unwrap()
    });
    let url = image_remote(link)?;
    (EXT.is_match(url.path())
        && !SKIP.is_match(thumbnail)
        && !SKIP.is_match(url.as_str())
        && !AD.is_match(&format!("{}{}", url.host_str()?, url.path())))
    .then_some(url)
}

/// 归一图片下载地址（Sip `web_clipper.rs:326-339`）：GitHub blob 页改成 raw 直链。
fn normalize_clip_image_download_url(url: &str) -> String {
    let trimmed = url.trim();
    static GH_BLOB_RE: std::sync::LazyLock<Regex> = std::sync::LazyLock::new(|| {
        Regex::new(r"^https?://github\.com/([^/?#]+)/([^/?#]+)/blob/([^?#]+)(?:\?.*)?$").unwrap()
    });
    if let Some(caps) = GH_BLOB_RE.captures(trimmed) {
        let owner = caps.get(1).map(|m| m.as_str()).unwrap_or("");
        let repo = caps.get(2).map(|m| m.as_str()).unwrap_or("");
        let rest = caps.get(3).map(|m| m.as_str()).unwrap_or("");
        if !owner.is_empty() && !repo.is_empty() && !rest.is_empty() {
            return format!("https://raw.githubusercontent.com/{owner}/{repo}/{rest}");
        }
    }
    trimmed.to_string()
}

/// 按魔数 + Content-Type 判断图片格式（同 Sip `readability.rs:1313-1369` 的 detect_image_mime）。
fn detect_image_mime(content_type: Option<&str>, bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Some("image/jpeg");
    }
    if bytes.starts_with(&[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) {
        return Some("image/png");
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return Some("image/gif");
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    if bytes.starts_with(b"BM") && bytes.len() >= 14 {
        return Some("image/bmp");
    }
    if bytes.len() >= 12 && &bytes[4..8] == b"ftyp" {
        let brand = &bytes[8..12];
        if brand == b"avif" || brand == b"avis" {
            return Some("image/avif");
        }
        if brand == b"heic" || brand == b"heix" || brand == b"mif1" || brand == b"msf1" {
            return Some("image/heic");
        }
    }
    if let Some(ct) = content_type {
        let mime = ct.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
        if let Some(sub) = mime.strip_prefix("image/") {
            return match sub {
                "jpeg" | "jpg" => Some("image/jpeg"),
                "png" => Some("image/png"),
                "gif" => Some("image/gif"),
                "webp" => Some("image/webp"),
                "bmp" => Some("image/bmp"),
                "avif" => Some("image/avif"),
                "heic" | "heif" => Some("image/heic"),
                "svg+xml" => {
                    let head = std::str::from_utf8(&bytes[..bytes.len().min(256)])
                        .unwrap_or("")
                        .trim_start()
                        .to_ascii_lowercase();
                    if head.starts_with("<svg") || head.starts_with("<?xml") {
                        Some("image/svg+xml")
                    } else {
                        None
                    }
                }
                _ => Some("image/unknown"),
            };
        }
    }
    None
}

/// 图片扩展名（Sip `web_clipper.rs:288-324` 的 guess_image_ext）。
fn guess_image_ext(url: &str, content_type: Option<&str>, mime: Option<&str>) -> &'static str {
    if let Some(ct) = content_type.or(mime) {
        let low = ct.to_ascii_lowercase();
        if low.contains("png") {
            return "png";
        }
        if low.contains("webp") {
            return "webp";
        }
        if low.contains("gif") {
            return "gif";
        }
        if low.contains("avif") {
            return "avif";
        }
        if low.contains("svg") {
            return "svg";
        }
        if low.contains("jpeg") || low.contains("jpg") {
            return "jpg";
        }
    }
    let path = url.split('?').next().unwrap_or(url).to_ascii_lowercase();
    if path.ends_with(".png") || url.contains("wx_fmt=png") {
        "png"
    } else if path.ends_with(".webp") || url.contains("wx_fmt=webp") {
        "webp"
    } else if path.ends_with(".gif") || url.contains("wx_fmt=gif") {
        "gif"
    } else if path.ends_with(".avif") {
        "avif"
    } else if path.ends_with(".svg") {
        "svg"
    } else {
        "jpg"
    }
}

/// 正文里的一个图片节点：节点区间、alt、外层链接候选原图、缩图地址。
#[derive(Clone, Debug, PartialEq)]
struct ImageTarget {
    start: usize,
    end: usize,
    alt: String,
    original: Option<String>,
    thumbnail: String,
}

fn image_target(node: &markdown::mdast::Node) -> Option<(&markdown::mdast::Image, Option<String>)> {
    use markdown::mdast::Node;
    match node {
        Node::Image(image) => Some((image, None)),
        Node::Link(link) => {
            // 忽略单图外的排版空白和强调。含正文的链接只改内层图片（同 Sip `image_target`）。
            let mut children = &link.children;
            loop {
                let mut visible = children.iter().filter(|node| match node {
                    Node::Break(_) => false,
                    Node::Text(text) => !text
                        .value
                        .trim_matches(|c: char| c.is_whitespace() || matches!(c, '\u{200b}' | '\u{feff}'))
                        .is_empty(),
                    _ => true,
                });
                let child = visible.next()?;
                if visible.next().is_some() {
                    return None;
                }
                match child {
                    Node::Image(image) => {
                        return Some((image, Some(original_image(&link.url, &image.url)?.to_string())));
                    }
                    Node::Emphasis(_) | Node::Strong(_) => children = child.children()?,
                    _ => return None,
                }
            }
        }
        _ => None,
    }
}

/// 找出正文里可以尝试本地化的远程图片节点（按文档顺序）。不修改任何东西；代码块和普通外链自然被跳过。
fn collect_image_targets(markdown: &str) -> Vec<ImageTarget> {
    if !markdown.contains("![") {
        return Vec::new();
    }
    let Ok(tree) = markdown::to_mdast(markdown, &markdown::ParseOptions::gfm()) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let mut stack = vec![&tree];
    while let Some(node) = stack.pop() {
        let Some((image, original)) = image_target(node) else {
            if let Some(children) = node.children() {
                stack.extend(children.iter().rev());
            }
            continue;
        };
        let Some(position) = node.position() else {
            continue;
        };
        let Some(thumbnail) = image_remote(&image.url) else {
            continue;
        };
        out.push(ImageTarget {
            start: position.start.offset,
            end: position.end.offset,
            alt: image.alt.clone(),
            original,
            thumbnail: thumbnail.to_string(),
        });
    }
    out
}

/// 把正文中的图片节点改写成本地相对路径（`assets/<slug>/<name>`）；未写进 `replacements` 的保留原文。
fn apply_image_replacements(
    markdown: &str,
    targets: &[ImageTarget],
    slug: &str,
    replacements: &HashMap<String, String>,
) -> String {
    let mut output = String::with_capacity(markdown.len());
    let mut cursor = 0usize;
    for target in targets {
        let Some(name) = replacements.get(&target.thumbnail) else {
            continue;
        };
        if target.start < cursor || target.end > markdown.len() {
            continue;
        }
        output.push_str(&markdown[cursor..target.start]);
        let alt = target.alt.replace(']', "&#93;").replace('[', "&#91;");
        output.push_str(&format!("![{alt}](assets/{slug}/{name})"));
        cursor = target.end;
    }
    output.push_str(&markdown[cursor..]);
    output
}

/// 下载并落盘一张图片（同 Sip `download_with_client` 的规则：12 秒超时、10 MB 上限、
/// 拒绝 HTML / JSON、按魔数识别格式）。返回写进正文的文件名。
async fn download_clip_image(
    client: &reqwest::Client,
    url: &str,
    referer: &str,
    folder: &Path,
    index: usize,
) -> Option<String> {
    let mut response = client
        .get(url)
        .header("User-Agent", DESKTOP_SAFARI_UA)
        .header("Referer", referer)
        .timeout(Duration::from_secs(IMAGE_TIMEOUT_SECS))
        .send()
        .await
        .ok()?;
    if !response.status().is_success()
        || response.content_length().is_some_and(|n| n > MAX_IMAGE_BYTES as u64)
    {
        return None;
    }
    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(str::to_ascii_lowercase);
    if content_type
        .as_ref()
        .is_some_and(|s| s.contains("text/html") || s.contains("application/json"))
    {
        return None;
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if bytes.len() + chunk.len() > MAX_IMAGE_BYTES {
            return None;
        }
        bytes.extend_from_slice(&chunk);
    }
    if bytes.is_empty() {
        return None;
    }
    let mime = detect_image_mime(content_type.as_deref(), &bytes)?;
    let ext = if mime == "image/bmp" {
        "bmp"
    } else {
        guess_image_ext(url, content_type.as_deref(), Some(mime))
    };
    let name = format!("img-{index:02}.{ext}");
    fs::create_dir_all(folder).ok()?;
    fs::write(folder.join(&name), bytes).ok()?;
    Some(name)
}

/// 下载订阅源图标到 `<vault>/.kn/reader-icons/<feed_id>.<ext>`，返回相对库根的路径。
/// 规则同 Sip `FeedGroups.tsx:41-67` 的 KN 适配版：先试订阅源声明的图标，再试站点 `/favicon.ico`；
/// 只接受图片魔数（拒绝 HTML / JSON），8 秒超时、512 KB 上限。
async fn download_feed_icon(vault: &str, feed_id: &str, candidates: &[String]) -> Option<String> {
    if candidates.is_empty() {
        return None;
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(ICON_TIMEOUT_SECS))
        .user_agent("KN/0.1 (+Tauri; reader inbox)")
        .build()
        .ok()?;
    for candidate in candidates {
        let Ok(url) = validate_url(candidate) else {
            continue;
        };
        let Ok(mut response) = client.get(url.clone()).send().await else {
            continue;
        };
        if !response.status().is_success()
            || response.content_length().is_some_and(|n| n > MAX_ICON_BYTES as u64)
        {
            continue;
        }
        let content_type = response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .map(str::to_ascii_lowercase);
        if content_type
            .as_ref()
            .is_some_and(|s| s.contains("text/html") || s.contains("application/json"))
        {
            continue;
        }
        let mut bytes = Vec::new();
        let mut failed = false;
        loop {
            match response.chunk().await {
                Ok(Some(chunk)) => {
                    if bytes.len() + chunk.len() > MAX_ICON_BYTES {
                        failed = true;
                        break;
                    }
                    bytes.extend_from_slice(&chunk);
                }
                Ok(None) => break,
                Err(_) => {
                    failed = true;
                    break;
                }
            }
        }
        if failed || bytes.is_empty() {
            continue;
        }
        let Some(mime) = detect_image_mime(content_type.as_deref(), &bytes) else {
            continue;
        };
        let ext = if mime == "image/bmp" {
            "bmp"
        } else {
            guess_image_ext(url.as_str(), content_type.as_deref(), Some(mime))
        };
        let dir = Path::new(vault).join(".kn").join(ICON_DIR);
        if fs::create_dir_all(&dir).is_err() {
            return None;
        }
        // 清掉同一订阅旧扩展名的图标，避免残留。
        if let Ok(entries) = fs::read_dir(&dir) {
            let prefix = format!("{feed_id}.");
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().into_owned();
                if name.starts_with(&prefix) && name != format!("{feed_id}.{ext}") {
                    let _ = fs::remove_file(entry.path());
                }
            }
        }
        let file = dir.join(format!("{feed_id}.{ext}"));
        if fs::write(&file, bytes).is_err() {
            return None;
        }
        return Some(format!(".kn/{ICON_DIR}/{feed_id}.{ext}"));
    }
    None
}

/// 移除订阅时清掉它的图标文件。
fn remove_feed_icon(vault: &str, feed_id: &str) {
    let dir = Path::new(vault).join(".kn").join(ICON_DIR);
    let Ok(entries) = fs::read_dir(&dir) else {
        return;
    };
    let prefix = format!("{feed_id}.");
    for entry in entries.flatten() {
        if entry.file_name().to_string_lossy().starts_with(&prefix) {
            let _ = fs::remove_file(entry.path());
        }
    }
}

/// 进度事件的发射器；传给下载流程好让本地化也能报进度；`None` 时静默（给单测 / 纯函数用）。
type ProgressSink<'a> = Option<&'a (dyn Fn(ReaderProgress) + Send + Sync)>;

/// 下载正文里的远程图片到 `<clip_dir>/assets/<slug>/img-NN.<ext>`，并把 Markdown 改写成相对路径。
/// 规则延续 Sip `web_clipper_images.rs:89-148`：原图优先、失败回退缩图、每篇最多 30 个不同地址、
/// 同地址只请求一次；失败的图片保留原远程地址并计数。
async fn localize_markdown_images(
    client: &reqwest::Client,
    md: &str,
    referer_url: &str,
    clip_dir: &Path,
    slug: &str,
    sink: ProgressSink<'_>,
) -> (String, usize, usize) {
    let targets = collect_image_targets(md);
    if targets.is_empty() {
        return (md.to_string(), 0, 0);
    }
    let folder = clip_dir.join(ASSET_DIR).join(slug);
    let total = targets.len();
    let mut saved = 0usize;
    let mut failed = 0usize;
    let mut done = 0usize;
    // 每个归一后的下载地址只请求一次并记住结果；请求限额按不同地址计数（同 Sip）。
    let mut cache: HashMap<String, Option<String>> = HashMap::new();
    let mut replacements: HashMap<String, String> = HashMap::new();
    let mut requested = 0usize;
    for target in &targets {
        // 先试原图，再试缩图；两者都失败时保留原地址。
        let candidates: Vec<&str> = target
            .original
            .iter()
            .map(String::as_str)
            .chain(std::iter::once(target.thumbnail.as_str()))
            .collect();
        let mut local_name = None;
        for candidate in candidates {
            let url = normalize_clip_image_download_url(candidate);
            if !cache.contains_key(&url) && requested < MAX_CLIP_IMAGES {
                requested += 1;
                let local = download_clip_image(client, &url, referer_url, &folder, saved + 1).await;
                if local.is_some() {
                    saved += 1;
                }
                cache.insert(url.clone(), local);
            }
            if let Some(Some(name)) = cache.get(&url) {
                local_name = Some(name.clone());
                break;
            }
        }
        if let Some(name) = local_name {
            replacements.insert(target.thumbnail.clone(), name);
        } else {
            failed += 1;
        }
        done += 1;
        if let Some(emit) = sink {
            emit(ReaderProgress {
                token: String::new(),
                stage: "images".into(),
                percent: if total > 0 { (done * 100 / total) as u32 } else { 100 },
                done,
                total,
                saved,
                failed,
            });
        }
    }
    let output = apply_image_replacements(md, &targets, slug, &replacements);
    (output, saved, failed)
}

/* ── 剪藏落盘 ───────────────────────────────────────────── */

fn sanitize_file_name(title: &str) -> String {
    let mut out = String::new();
    for ch in title.chars() {
        if out.chars().count() >= 80 {
            break;
        }
        if ch.is_control() || matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') {
            out.push(' ');
        } else {
            out.push(ch);
        }
    }
    let cleaned = out.split_whitespace().collect::<Vec<_>>().join(" ");
    let cleaned = cleaned.trim_matches('.').trim().to_string();
    if cleaned.is_empty() {
        "剪藏".to_string()
    } else {
        cleaned
    }
}

fn unique_note_path(dir: &Path, title: &str) -> PathBuf {
    let base = sanitize_file_name(title);
    let candidate = dir.join(format!("{base}.md"));
    if !candidate.exists() {
        return candidate;
    }
    for n in 2..=9999u32 {
        let candidate = dir.join(format!("{base} {n}.md"));
        if !candidate.exists() {
            return candidate;
        }
    }
    dir.join(format!("{base} {}.md", chrono::Local::now().timestamp_millis()))
}

/// 归一剪藏标签（Sip `web_clipper.rs:872-890 collect_clip_tags` 的 KN 适配版）：
/// 按逗号 / 空白切分，去首尾空白与前导 `#`，只保留 KN 标签允许的字符（字母、数字、`_`、`-`、`/`），
/// 至少一个非数字字符；忽略大小写去重，最多 20 个，并强制带上「剪藏」。
fn normalize_clip_tags(raw: &[String]) -> Vec<String> {
    let mut out: Vec<String> = vec![CLIP_REQUIRED_TAG.to_string()];
    let mut seen: HashSet<String> = HashSet::new();
    seen.insert(CLIP_REQUIRED_TAG.to_lowercase());
    for item in raw {
        for piece in item.split(|ch: char| ch == ',' || ch == '，' || ch.is_whitespace()) {
            let cleaned: String = piece
                .trim()
                .trim_start_matches('#')
                .trim()
                .chars()
                .filter(|ch| ch.is_alphanumeric() || matches!(ch, '_' | '-' | '/'))
                .collect();
            if cleaned.is_empty() || !cleaned.chars().any(|ch| !ch.is_numeric()) {
                continue;
            }
            let key = cleaned.to_lowercase();
            if seen.contains(&key) {
                continue;
            }
            seen.insert(key);
            out.push(cleaned);
            if out.len() >= MAX_CLIP_TAGS {
                return out;
            }
        }
    }
    out
}

fn clip_markdown(article: &ReaderArticle, tags: &[String]) -> String {
    let title = if article.title.trim().is_empty() {
        "剪藏".to_string()
    } else {
        article.title.trim().to_string()
    };
    let quoted_title = serde_json::to_string(&title).unwrap_or_else(|_| "\"剪藏\"".to_string());
    let quoted_url = serde_json::to_string(&article.url).unwrap_or_else(|_| "\"\"".to_string());
    let date = now_date();
    let stamp = chrono::Local::now().format("%Y-%m-%d %H:%M").to_string();
    let tags = normalize_clip_tags(tags);

    let mut out = String::new();
    out.push_str("---\n");
    out.push_str(&format!("title: {quoted_title}\n"));
    out.push_str(&format!("source: {quoted_url}\n"));
    out.push_str(&format!("date: {date}\n"));
    out.push_str(&format!("tags: [{}]\n", tags.join(", ")));
    out.push_str("---\n\n");
    out.push_str(&format!("# {title}\n\n"));
    let source_label = article
        .site_name
        .clone()
        .or_else(|| {
            reqwest::Url::parse(&article.url)
                .ok()
                .and_then(|u| u.host_str().map(str::to_string))
        })
        .unwrap_or_else(|| article.url.clone());
    out.push_str(&format!("> 来源：[{source_label}]({}) · 剪藏于 {stamp}", article.url));
    if let Some(byline) = article.byline.as_deref().filter(|s| !s.is_empty()) {
        out.push_str(&format!(" · 作者：{byline}"));
    }
    if let Some(published) = article.published_time.as_deref().filter(|s| !s.is_empty()) {
        out.push_str(&format!(" · 发布：{published}"));
    }
    out.push_str("\n\n");
    let body = article.markdown.trim();
    if !body.is_empty() {
        out.push_str(body);
        out.push('\n');
    }
    out
}

fn save_clip_to_vault(vault: &str, article: &ReaderArticle, tags: &[String]) -> Result<SavedClip, String> {
    let root = Path::new(vault);
    if !root.is_dir() {
        return Err(format!("库目录不存在：{vault}"));
    }
    if article.markdown.trim().is_empty() {
        return Err("这篇剪藏没有正文，不能保存".to_string());
    }
    let dir = root.join(CLIP_DIR);
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建「{CLIP_DIR}」目录：{e}"))?;
    let title = if article.title.trim().is_empty() {
        "剪藏".to_string()
    } else {
        article.title.trim().to_string()
    };
    let path = unique_note_path(&dir, &title);
    let body = clip_markdown(article, tags);
    fs::write(&path, &body).map_err(|e| format!("写入剪藏笔记失败：{e}"))?;
    let path_text = path.to_string_lossy().into_owned();
    Ok(SavedClip {
        path: path_text,
        title,
        chars: body.chars().count(),
    })
}

/// 剪贴板纯文本闪念的标题：取第一行非空文字，最多 40 字（Sip `globalClipper.ts` 的 saveSnippet 适配）。
fn snippet_title(text: &str) -> String {
    let first = text
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .unwrap_or("");
    let cleaned: String = first.chars().take(40).collect();
    let cleaned = cleaned.trim();
    if cleaned.is_empty() {
        "闪念".to_string()
    } else {
        cleaned.to_string()
    }
}

fn snippet_markdown(text: &str, tags: &[String]) -> String {
    let title = snippet_title(text);
    let quoted_title = serde_json::to_string(&title).unwrap_or_else(|_| "\"闪念\"".to_string());
    let date = now_date();
    let stamp = chrono::Local::now().format("%Y-%m-%d %H:%M").to_string();
    let tags = normalize_clip_tags(tags);

    let mut out = String::new();
    out.push_str("---\n");
    out.push_str(&format!("title: {quoted_title}\n"));
    out.push_str("source: \"剪贴板\"\n");
    out.push_str(&format!("date: {date}\n"));
    out.push_str(&format!("tags: [{}]\n", tags.join(", ")));
    out.push_str("---\n\n");
    out.push_str(&format!("# {title}\n\n"));
    out.push_str(&format!("> 剪贴板闪念 · {stamp}\n\n"));
    out.push_str(text.trim());
    out.push('\n');
    out
}

/// 把剪贴板里的纯文本存成「剪藏/」下的一篇闪念笔记（PLAN §119）。
/// 与网页剪藏共用目录、标签归一（强制带「剪藏」）与同名编号，不覆盖已有笔记。
fn save_snippet_to_vault(vault: &str, text: &str, tags: &[String]) -> Result<SavedClip, String> {
    let root = Path::new(vault);
    if !root.is_dir() {
        return Err(format!("库目录不存在：{vault}"));
    }
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Err("剪贴板里没有可保存的文字".to_string());
    }
    let dir = root.join(CLIP_DIR);
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建「{CLIP_DIR}」目录：{e}"))?;
    let title = snippet_title(trimmed);
    let path = unique_note_path(&dir, &title);
    let body = snippet_markdown(trimmed, tags);
    fs::write(&path, &body).map_err(|e| format!("写入闪念笔记失败：{e}"))?;
    let path_text = path.to_string_lossy().into_owned();
    Ok(SavedClip {
        path: path_text,
        title,
        chars: body.chars().count(),
    })
}

/// 把一份字幕 / 转写稿（SRT / VTT / 播客 JSON / YouTube 字幕）解析成时间戳 Markdown 笔记
/// 存到 `剪藏/` 目录（PLAN §133）。解析规则直接改编自 Sip `ext/subcast-core/src/transcript.rs`
/// 与 `subexport.rs`（见 `src-tauri/src/transcript.rs`）。
fn save_transcript_to_vault(
    vault: &str,
    title: &str,
    source: &str,
    audio_url: Option<&str>,
    tags: &[String],
    content: &str,
    hint: Option<&str>,
) -> Result<SavedTranscript, String> {
    let root = Path::new(vault);
    if !root.is_dir() {
        return Err(format!("库目录不存在：{vault}"));
    }
    if content.trim().is_empty() {
        return Err("转写稿内容是空的，没有可保存的字幕".to_string());
    }
    let (segments, kind) = transcript::parse_auto(content, hint);
    if segments.is_empty() {
        return Err("没有识别到可用的字幕段落（支持 SRT / VTT / 播客转写 JSON / YouTube 字幕）".to_string());
    }
    let dir = root.join(CLIP_DIR);
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建「{CLIP_DIR}」目录：{e}"))?;
    let title_clean = title.trim();
    let title_clean = if title_clean.is_empty() { "转写稿" } else { title_clean };
    let path = unique_note_path(&dir, title_clean);
    let body = transcript::render_markdown(
        title_clean,
        source,
        audio_url,
        &now_date(),
        &chrono::Local::now().format("%Y-%m-%d %H:%M").to_string(),
        &normalize_clip_tags(tags),
        &segments,
    );
    fs::write(&path, &body).map_err(|e| format!("写入转写稿笔记失败：{e}"))?;
    Ok(SavedTranscript {
        path: path.to_string_lossy().into_owned(),
        title: title_clean.to_string(),
        chars: body.chars().count(),
        format: kind.to_string(),
        segments: segments.len(),
    })
}

/* ── Tauri 命令 ─────────────────────────────────────────── */

#[tauri::command]
pub async fn reader_state(vault: String) -> Result<ReaderState, String> {
    Ok(read_state(&vault))
}

/// 在库里登记一个本地 Markdown 库（Obsidian 库或普通文件夹）为只读订阅源并立即扫描一次。
/// 对应 Sip `obsidian_source.rs` 的本地库索引器（自用授权，见 third_party/sip/README.md）；
/// 不写回源笔记、不联网，刷新时由 `reader_refresh_feeds` 重扫。
#[tauri::command]
pub async fn reader_add_local_vault(vault: String, path: String) -> Result<ReaderState, String> {
    let cleaned = path.trim().trim_end_matches(['\\', '/']).to_string();
    if cleaned.is_empty() {
        return Err("请选择要添加的本地库文件夹".to_string());
    }
    if !Path::new(&cleaned).is_dir() {
        return Err(format!("本地库目录不存在或不是文件夹：{cleaned}"));
    }
    let parsed = scan_local_feed(&cleaned)?;
    let feed_id = local_feed_id(&cleaned);
    let feed_url = local_feed_url(&cleaned);
    let _guard = READER_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut state = read_state(&vault);
    let now = now_iso();
    if let Some(feed) = state.feeds.iter_mut().find(|feed| feed.id == feed_id) {
        feed.url = feed_url;
        feed.title = parsed.title.clone();
        feed.site_url = None;
        feed.description = parsed.description.clone();
        feed.icon_url = None;
        feed.fetched_at = Some(now);
        feed.error = None;
    } else {
        state.feeds.push(ReaderFeed {
            id: feed_id.clone(),
            url: feed_url,
            title: parsed.title.clone(),
            site_url: None,
            added_at: now.clone(),
            fetched_at: Some(now),
            error: None,
            group_name: String::new(),
            description: parsed.description.clone(),
            icon_url: None,
            icon_path: None,
        });
    }
    merge_feed_items(&mut state, &feed_id, parsed.items);
    write_state(&vault, &state)?;
    Ok(state)
}

#[tauri::command]
pub async fn reader_add_feed(vault: String, url: String) -> Result<ReaderState, String> {
    let normalized = validate_url(&url)?.to_string();
    let (feed_url, parsed) = fetch_feed(&normalized).await?;
    let feed_id = feed_id_for(&feed_url);
    let candidates = feed_icon_candidates(parsed.icon_url.as_deref(), parsed.site_url.as_deref(), &feed_url);
    let icon_path = download_feed_icon(&vault, &feed_id, &candidates).await;
    let _guard = READER_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut state = read_state(&vault);
    let now = now_iso();
    if let Some(feed) = state.feeds.iter_mut().find(|feed| feed.id == feed_id) {
        feed.url = feed_url;
        feed.title = parsed.title.clone();
        feed.site_url = parsed.site_url.clone();
        feed.description = parsed.description.clone();
        feed.icon_url = parsed.icon_url.clone();
        if icon_path.is_some() {
            feed.icon_path = icon_path.clone();
        }
        feed.fetched_at = Some(now);
        feed.error = None;
    } else {
        state.feeds.push(ReaderFeed {
            id: feed_id.clone(),
            url: feed_url,
            title: parsed.title.clone(),
            site_url: parsed.site_url.clone(),
            added_at: now.clone(),
            fetched_at: Some(now),
            error: None,
            group_name: String::new(),
            description: parsed.description.clone(),
            icon_url: parsed.icon_url.clone(),
            icon_path,
        });
    }
    merge_feed_items(&mut state, &feed_id, parsed.items);
    write_state(&vault, &state)?;
    Ok(state)
}

#[tauri::command]
pub async fn reader_refresh_feeds(
    vault: String,
    feed_id: Option<String>,
) -> Result<ReaderState, String> {
    let snapshot = {
        let _guard = READER_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        read_state(&vault)
    };
    let targets: Vec<ReaderFeed> = snapshot
        .feeds
        .iter()
        .filter(|feed| feed_id.as_deref().is_none_or(|id| id == feed.id))
        .cloned()
        .collect();
    if targets.is_empty() {
        return Ok(snapshot);
    }
    let mut results: Vec<(String, Result<(String, ParsedFeed, Option<String>), String>)> = Vec::new();
    // 本地库订阅源刷新：不联网，重扫本地文件夹；元信息只更新标题 / 描述 / 时间。
    let mut local_results: HashMap<String, Result<ParsedFeed, String>> = HashMap::new();
    for feed in &targets {
        if is_local_feed(feed) {
            let result = local_feed_path(&feed.url)
                .ok_or_else(|| "本地库订阅源地址无法解析".to_string())
                .and_then(|path| scan_local_feed(&path));
            local_results.insert(feed.id.clone(), result);
            continue;
        }
        let result = match fetch_feed(&feed.url).await {
            Ok((feed_url, parsed)) => {
                let candidates = feed_icon_candidates(parsed.icon_url.as_deref(), parsed.site_url.as_deref(), &feed_url);
                let icon_path = download_feed_icon(&vault, &feed.id, &candidates).await;
                Ok((feed_url, parsed, icon_path))
            }
            Err(err) => Err(err),
        };
        results.push((feed.id.clone(), result));
    }
    let _guard = READER_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut state = read_state(&vault);
    let now = now_iso();
    for (id, result) in local_results {
        match result {
            Ok(parsed) => {
                if let Some(found) = state.feeds.iter_mut().find(|f| f.id == id) {
                    found.title = parsed.title.clone();
                    found.site_url = None;
                    found.description = parsed.description.clone();
                    found.fetched_at = Some(now.clone());
                    found.error = None;
                }
                merge_feed_items(&mut state, &id, parsed.items);
            }
            Err(err) => {
                if let Some(found) = state.feeds.iter_mut().find(|f| f.id == id) {
                    found.error = Some(err);
                    found.fetched_at = Some(now.clone());
                }
            }
        }
    }
    for (id, result) in results {
        match result {
            Ok((feed_url, parsed, icon_path)) => {
                if let Some(feed) = state.feeds.iter_mut().find(|feed| feed.id == id) {
                    feed.url = feed_url;
                    feed.title = parsed.title.clone();
                    feed.site_url = parsed.site_url.clone();
                    feed.description = parsed.description.clone();
                    feed.icon_url = parsed.icon_url.clone();
                    if icon_path.is_some() {
                        feed.icon_path = icon_path;
                    }
                    feed.fetched_at = Some(now.clone());
                    feed.error = None;
                }
                merge_feed_items(&mut state, &id, parsed.items);
            }
            Err(err) => {
                if let Some(feed) = state.feeds.iter_mut().find(|feed| feed.id == id) {
                    feed.error = Some(err);
                }
            }
        }
    }
    write_state(&vault, &state)?;
    Ok(state)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpmlImportResult {
    pub state: ReaderState,
    pub added: usize,
    pub skipped: usize,
    pub total: usize,
}

#[tauri::command]
pub async fn reader_import_opml(vault: String, xml: String) -> Result<OpmlImportResult, String> {
    let _guard = READER_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut state = read_state(&vault);
    let (added, skipped, total) = import_opml_into_state(&mut state, &xml)?;
    write_state(&vault, &state)?;
    Ok(OpmlImportResult {
        state,
        added,
        skipped,
        total,
    })
}

#[tauri::command]
pub async fn reader_export_opml(vault: String) -> Result<String, String> {
    let _guard = READER_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let state = read_state(&vault);
    Ok(export_opml(&state.feeds))
}

#[tauri::command]
pub async fn reader_remove_feed(vault: String, feed_id: String) -> Result<ReaderState, String> {
    let _guard = READER_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut state = read_state(&vault);
    state.feeds.retain(|feed| feed.id != feed_id);
    state.items.retain(|item| item.feed_id != feed_id);
    write_state(&vault, &state)?;
    remove_feed_icon(&vault, &feed_id);
    Ok(state)
}

#[tauri::command]
pub async fn reader_set_read(
    vault: String,
    item_id: String,
    read: bool,
) -> Result<ReaderState, String> {
    let _guard = READER_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut state = read_state(&vault);
    if let Some(item) = state.items.iter_mut().find(|item| item.id == item_id) {
        item.read = read;
    }
    write_state(&vault, &state)?;
    Ok(state)
}

#[tauri::command]
pub async fn reader_fetch_article(
    app: tauri::AppHandle,
    url: String,
    vault: Option<String>,
    token: Option<String>,
) -> Result<ReaderArticle, String> {
    let emit = progress_sink(&app, CLIP_PROGRESS_EVENT, token.as_deref().unwrap_or(""));
    let vault = vault.as_deref().filter(|v| !v.trim().is_empty());
    fetch_article(&url, vault, &emit).await
}

#[tauri::command]
pub async fn reader_article_for_item(
    app: tauri::AppHandle,
    vault: String,
    item_id: String,
    token: Option<String>,
) -> Result<ReaderArticle, String> {
    let emit = progress_sink(&app, ARTICLE_PROGRESS_EVENT, token.as_deref().unwrap_or(""));
    let item = {
        let _guard = READER_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        read_state(&vault)
            .items
            .into_iter()
            .find(|item| item.id == item_id)
            .ok_or_else(|| "订阅条目不存在（可能已被移除）".to_string())?
    };
    let mut article = ReaderArticle {
        url: item.link.clone(),
        title: item.title.clone(),
        byline: item.author.clone(),
        site_name: None,
        excerpt: if item.summary.is_empty() { None } else { Some(item.summary.clone()) },
        published_time: item.published.clone(),
        lead_image: None,
        markdown: item.content.clone(),
        images_saved: 0,
        images_failed: 0,
    };
    if item.content.chars().count() < 200 {
        if item.link.starts_with("obsidian://") {
            return Ok(article);
        }
        if item.link.trim().is_empty() {
            return Err("这条订阅没有原文链接，也没有自带正文".to_string());
        }
        let fetched = fetch_article(&item.link, Some(&vault), &emit).await?;
        article = ReaderArticle {
            title: if fetched.title.trim().is_empty() { article.title } else { fetched.title },
            byline: fetched.byline.or(article.byline),
            site_name: fetched.site_name,
            excerpt: fetched.excerpt.or(article.excerpt),
            published_time: fetched.published_time.or(article.published_time),
            lead_image: fetched.lead_image,
            url: fetched.url,
            markdown: fetched.markdown.clone(),
            images_saved: fetched.images_saved,
            images_failed: fetched.images_failed,
        };
        // 缓存正文，下次点开不用再抓一遍。
        if !fetched.markdown.trim().is_empty() {
            let _guard = READER_LOCK.lock().unwrap_or_else(|e| e.into_inner());
            let mut state = read_state(&vault);
            if let Some(found) = state.items.iter_mut().find(|item| item.id == item_id) {
                found.content = truncate_chars(&fetched.markdown, MAX_STORED_CONTENT_CHARS);
                let _ = write_state(&vault, &state);
            }
        }
    }
    Ok(article)
}

/// 浏览器扩展剪藏（PLAN §151）：抓取 URL 正文 → 可选覆盖标题 / 追加选中文字 → 存成
/// `剪藏/<标题>.md`（tags: [剪藏, 浏览器扩展]）。由 MCP Server 的 `POST /api/clip` 调用。
pub async fn reader_clip_from_extension(
    vault: String,
    url: String,
    title: Option<String>,
    selection: Option<String>,
) -> Result<SavedClip, String> {
    let parsed = validate_url(&url)?;
    let root = Path::new(&vault);
    if !root.is_dir() {
        return Err(format!("库目录不存在：{vault}"));
    }
    let mut article = fetch_article(parsed.as_str(), Some(&vault), &|_| {}).await?;
    if let Some(title) = title.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        article.title = title.to_string();
    }
    if let Some(selection) = selection.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let quote: String = selection.lines().map(|l| format!("> {l}")).collect::<Vec<_>>().join("\n");
        if !article.markdown.trim().is_empty() {
            article.markdown.push_str("\n\n");
        }
        article.markdown.push_str("## 选中文字\n\n");
        article.markdown.push_str(&quote);
        article.markdown.push('\n');
    }
    let _guard = READER_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    save_clip_to_vault(&vault, &article, &["浏览器扩展".to_string()])
}

#[tauri::command]
pub async fn reader_save_clip(
    vault: String,
    article: ReaderArticle,
    tags: Option<Vec<String>>,
) -> Result<SavedClip, String> {
    let _guard = READER_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let tags = tags.unwrap_or_default();
    save_clip_to_vault(&vault, &article, &tags)
}

#[tauri::command]
pub async fn reader_save_snippet(
    vault: String,
    text: String,
    tags: Option<Vec<String>>,
) -> Result<SavedClip, String> {
    let _guard = READER_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let tags = tags.unwrap_or_default();
    save_snippet_to_vault(&vault, &text, &tags)
}

/// 把字幕 / 转写稿存成时间戳笔记（SRT / VTT / 播客转写 JSON / YouTube 字幕），返回保存结果。
#[tauri::command]
pub async fn reader_save_transcript(
    vault: String,
    title: String,
    source: String,
    audio_url: Option<String>,
    tags: Option<Vec<String>>,
    content: String,
    hint: Option<String>,
) -> Result<SavedTranscript, String> {
    let _guard = READER_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let tags = tags.unwrap_or_default();
    save_transcript_to_vault(
        &vault,
        &title,
        &source,
        audio_url.as_deref().filter(|s| !s.trim().is_empty()),
        &tags,
        &content,
        hint.as_deref(),
    )
}

/// 抓取播客条目 `<podcast:transcript>` 声明的字幕文本；只抓文本，不在这里落盘。
/// 只接受 http / https，沿用 `fetch_text` 的超时与 8 MB 上限；PDF 转写稿明确拒绝。
#[tauri::command]
pub async fn reader_fetch_transcript(url: String, hint: Option<String>) -> Result<String, String> {
    let hint_lower = hint.unwrap_or_default().to_ascii_lowercase();
    if hint_lower.contains("pdf") {
        return Err("暂不支持 PDF 转写稿，请提供 SRT / VTT / JSON 字幕地址".to_string());
    }
    let (_final_url, text) = fetch_text(url.trim())
        .await
        .map_err(|e| format!("转写稿抓取失败：{e}"))?;
    if text.trim_start().starts_with("%PDF-") {
        return Err("暂不支持 PDF 转写稿，请提供 SRT / VTT / JSON 字幕地址".to_string());
    }
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    const RSS_SAMPLE: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <title>示例博客</title>
    <link>https://example.com</link>
    <item>
      <title>第一篇</title>
      <link>https://example.com/a</link>
      <guid>https://example.com/a</guid>
      <pubDate>Mon, 26 Dec 2026 10:00:00 +0000</pubDate>
      <description><![CDATA[<p>第一段<strong>摘要</strong></p>]]></description>
      <content:encoded><![CDATA[<p>正文一</p><h2>小标题</h2><p>正文二</p>]]></content:encoded>
    </item>
    <item>
      <title><![CDATA[第二篇]]></title>
      <link>https://example.com/b</link>
      <description>纯文本摘要</description>
    </item>
  </channel>
</rss>"#;

    const ATOM_SAMPLE: &str = r#"<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>原子订阅</title>
  <link href="https://atom.example.com/"/>
  <entry>
    <title>原子文章</title>
    <link rel="alternate" href="https://atom.example.com/post/1"/>
    <id>tag:atom.example.com,2026:1</id>
    <published>2026-12-25T08:30:00Z</published>
    <summary>原子摘要</summary>
    <content type="html">&lt;p&gt;原子正文&lt;/p&gt;</content>
  </entry>
</feed>"#;

    const HTML_SAMPLE: &str = r#"<!doctype html><html><head><title>测试页面</title></head><body>
      <article>
        <h1>文章标题</h1>
        <p>这是一段足够长的正文，用来验证正文抽取与 Markdown 转换确实能读到内容，而不是只抓到页面壳。</p>
        <p>第二段里还有一个<a href="/rel">相对链接</a>和一张图片。</p>
      </article>
    </body></html>"#;

    #[test]
    fn parses_rss_and_atom() {
        let rss = parse_feed_xml(RSS_SAMPLE).unwrap();
        assert_eq!(rss.title, "示例博客");
        assert_eq!(rss.site_url.as_deref(), Some("https://example.com"));
        assert_eq!(rss.items.len(), 2);
        assert_eq!(rss.items[0].title, "第一篇");
        assert_eq!(rss.items[0].summary, "第一段 摘要");
        assert!(rss.items[0].content.contains("正文一") && rss.items[0].content.contains("## 小标题"));
        assert!(rss.items[0].published_ms.is_some());
        assert_eq!(rss.items[1].title, "第二篇");
        assert_eq!(rss.items[1].summary, "纯文本摘要");
        assert!(rss.items[1].content.is_empty());

        let atom = parse_feed_xml(ATOM_SAMPLE).unwrap();
        assert_eq!(atom.title, "原子订阅");
        assert_eq!(atom.site_url.as_deref(), Some("https://atom.example.com/"));
        assert_eq!(atom.items.len(), 1);
        assert_eq!(atom.items[0].link, "https://atom.example.com/post/1");
        assert_eq!(atom.items[0].summary, "原子摘要");
        assert!(atom.items[0].content.contains("原子正文"));
    }

    #[test]
    fn rejects_bad_feed_and_urls() {
        assert!(parse_feed_xml("<html><body>not a feed</body></html>").is_err());
        assert!(parse_feed_xml("not xml").is_err());
        assert!(validate_url("file:///etc/passwd").is_err());
        assert!(validate_url("javascript:alert(1)").is_err());
        assert!(validate_url("").is_err());
        assert!(validate_url("https://example.com/feed").is_ok());
    }

    #[test]
    fn extracts_article_to_markdown() {
        let article = readable_article(HTML_SAMPLE, "https://example.com/p/1").unwrap();
        assert!(article.markdown.contains("这是一段足够长的正文"));
        assert!(article.markdown.contains("第二段里还有一个"));
        assert!(!article.markdown.contains("<article>"));
        assert_eq!(article.url, "https://example.com/p/1");
        assert!(readable_article("<html><body><p>太少</p></body></html>", "https://example.com").is_err());
    }

    #[test]
    fn saves_clip_and_merges_state() {
        let dir = std::env::temp_dir().join(format!("kn-reader-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let vault = dir.to_string_lossy().into_owned();

        let mut state = ReaderState::default();
        let feed_id = feed_id_for("https://example.com/feed");
        state.feeds.push(ReaderFeed {
            id: feed_id.clone(),
            url: "https://example.com/feed".into(),
            title: "示例".into(),
            ..Default::default()
        });
        let parsed = parse_feed_xml(RSS_SAMPLE).unwrap();
        merge_feed_items(&mut state, &feed_id, parsed.items);
        assert_eq!(state.items.len(), 2);
        let first_id = state.items[0].id.clone();
        state.items[0].read = true;
        // 再次合并同一批条目时保留已读状态。
        let parsed_again = parse_feed_xml(RSS_SAMPLE).unwrap();
        merge_feed_items(&mut state, &feed_id, parsed_again.items);
        assert_eq!(state.items.len(), 2);
        assert!(state.items.iter().any(|item| item.id == first_id && item.read));
        write_state(&vault, &state).unwrap();
        let loaded = read_state(&vault);
        assert_eq!(loaded.items.len(), 2);

        let article = readable_article(HTML_SAMPLE, "https://example.com/p/1").unwrap();
        let clip = save_clip_to_vault(&vault, &article, &[]).unwrap();
        let text = fs::read_to_string(&clip.path).unwrap();
        assert!(text.starts_with("---\n"));
        assert!(text.contains("source: \"https://example.com/p/1\""));
        assert!(text.contains("# "));
        assert!(text.contains("这是一段足够长的正文"));
        assert!(clip.path.contains(CLIP_DIR));
        // 同名再存一次会编号，不覆盖上一份。
        let second = save_clip_to_vault(&vault, &article, &[]).unwrap();
        assert_ne!(clip.path, second.path);
        assert!(second.path.contains(" 2.md"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn html_text_and_filename_sanitize() {
        assert_eq!(html_to_text("<p>你好 <b>世界</b></p><script>x()</script>"), "你好 世界");
        assert_eq!(sanitize_file_name("a/b:c*d?e\"f<g>h|i\\j"), "a b c d e f g h i j");
        assert_eq!(sanitize_file_name("  ...  "), "剪藏");
        assert_eq!(sanitize_file_name("   "), "剪藏");
        assert_eq!(truncate_chars("一二三四五", 3), "一二三…");
    }

    #[test]
    fn parses_json_feed_and_discovers_links() {
        let base = "https://example.org/blog/";
        let html = r#"<html><head><link rel="stylesheet" href="/x.css"><link rel="alternate" type="application/feed+json" href="/feed.json"><link rel="alternate" type="application/rss+xml" href="rss.xml"></head></html>"#;
        assert_eq!(
            discover_feed_url_from_html(base, html).as_deref(),
            Some("https://example.org/feed.json")
        );
        let atom = r#"<link rel='alternate' type='application/atom+xml' href='/atom.xml'>"#;
        assert_eq!(
            discover_feed_url_from_html("https://example.org/", atom).as_deref(),
            Some("https://example.org/atom.xml")
        );
        assert_eq!(
            discover_feed_url_from_html(base, r#"<link rel="stylesheet" type="text/css" href="/x.css">"#),
            None
        );
        assert_eq!(discover_feed_url_from_html(base, "<html><head></head></html>"), None);

        let json = r#"{
            "version": "https://jsonfeed.org/version/1.1",
            "title": "JSON 示例",
            "home_page_url": "https://example.org",
            "items": [
                {
                    "id": "json-1",
                    "url": "https://example.org/p1",
                    "title": "JSON 第一篇",
                    "content_html": "<p>JSON 正文<strong>加粗</strong></p>",
                    "summary": "JSON 摘要",
                    "date_published": "2026-12-22T08:00:00Z",
                    "authors": [{"name": "甲"}]
                },
                {
                    "id": 42,
                    "external_url": "https://other.org/n",
                    "content_text": "第一行\n第二行",
                    "date_modified": "2026-12-23T09:30:00Z"
                }
            ]
        }"#;
        let feed = parse_feed_content(json, "fallback").unwrap();
        assert_eq!(feed.title, "JSON 示例");
        assert_eq!(feed.site_url.as_deref(), Some("https://example.org"));
        assert_eq!(feed.items.len(), 2);
        assert_eq!(feed.items[0].title, "JSON 第一篇");
        assert_eq!(feed.items[0].link, "https://example.org/p1");
        assert_eq!(feed.items[0].author.as_deref(), Some("甲"));
        assert_eq!(feed.items[0].summary, "JSON 摘要");
        assert!(feed.items[0].content.contains("JSON 正文") && feed.items[0].content.contains("加粗"));
        assert!(feed.items[0].published_ms.is_some());
        assert_eq!(feed.items[1].title, "第一行");
        assert_eq!(feed.items[1].link, "https://other.org/n");
        assert_eq!(feed.items[1].content, "第一行\n第二行");
        assert_eq!(feed.items[1].summary, "第一行 第二行");
        assert!(feed.items[1].published_ms.is_some());

        assert!(parse_json_feed(r#"{"hello":"world"}"#, "x").is_err());
        assert!(parse_feed_content(r#"{"version":"https://example.com/x","items":[]}"#, "x").is_err());
    }

    #[test]
    fn parses_opml_groups_plain_list_and_dirty_xml() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <body>
    <outline text="AI">
      <outline type="rss" text="Direct" xmlUrl="https://example.com/direct.xml"/>
      <outline text="播客">
        <outline type="rss" text="Pod" xmlUrl="https://example.com/pod.xml"/>
      </outline>
      <outline text="论文">
        <outline text="精读">
          <outline type="rss" text="Deep" xmlUrl="https://example.com/deep.xml"/>
        </outline>
      </outline>
    </outline>
    <outline type="rss" text="Top" xmlUrl="https://example.com/top.xml"/>
  </body>
</opml>"#;
        let entries = parse_opml(xml).unwrap();
        assert_eq!(entries.len(), 4);
        assert_eq!(entries[0].parent_group, None);
        assert_eq!(entries[0].group_name, "AI");
        assert_eq!(entries[0].title, "Direct");
        assert_eq!(entries[1].parent_group.as_deref(), Some("AI"));
        assert_eq!(entries[1].group_name, "播客");
        assert_eq!(entries[2].parent_group.as_deref(), Some("AI"));
        assert_eq!(entries[2].group_name, "论文 / 精读");
        assert_eq!(opml_full_group(&entries[2]), "AI / 论文 / 精读");
        assert_eq!(entries[3].parent_group, None);
        assert_eq!(entries[3].group_name, "");
        assert_eq!(entries[3].title, "Top");

        let dirty = "\u{feff}<?xml version=\"1.0\" encoding=\"UTF-8\"?>
<opml version=\"2.0\">
  <body>
    <outline text=\"News & Tech\">
      <outline text=\"Feed A\" xmlUrl=\"https://example.com/feed?a=1&b=2\"/>
      <outline text=\"Feed B\" url=\"https://example.org/feed.json\"/>
    </outline>
  </body>
</opml>";
        let dirty_entries = parse_opml(dirty).unwrap();
        assert_eq!(dirty_entries.len(), 2);
        assert_eq!(dirty_entries[0].group_name, "News & Tech");
        assert_eq!(dirty_entries[0].url, "https://example.com/feed?a=1&b=2");
        assert_eq!(dirty_entries[1].url, "https://example.org/feed.json");

        let plain = "# My feeds\nhttps://example.com/rss.xml\nBlog B | https://example.org/atom.xml\n[Feed C](https://example.net/feed.json)\n";
        let plain_entries = parse_opml(plain).unwrap();
        assert_eq!(plain_entries.len(), 3);
        assert_eq!(plain_entries[0].url, "https://example.com/rss.xml");
        assert_eq!(plain_entries[1].title, "Blog B");
        assert_eq!(plain_entries[1].url, "https://example.org/atom.xml");
        assert_eq!(plain_entries[2].title, "Feed C");
        assert_eq!(plain_entries[2].url, "https://example.net/feed.json");
        assert!(parse_opml("   ").is_err());
        assert!(parse_opml("<html>not opml</html>").is_ok_and(|entries| entries.is_empty()));
    }

    #[test]
    fn opml_import_roundtrip_dedupes_and_filters_pseudo_schemes() {
        let xml = r#"<opml version="2.0"><body>
            <outline text="技术">
              <outline text="Blog One" xmlUrl="https://example.com/one.xml"/>
              <outline text="Blog One Dup" xmlUrl="https://EXAMPLE.COM/one.xml"/>
              <outline text="播客">
                <outline text="Blog Two" xmlUrl="https://example.org/feed.json" htmlUrl="https://example.org/"/>
              </outline>
            </outline>
            <outline text="坏源" xmlUrl="javascript:alert(1)"/>
            <outline text="内部" xmlUrl="wechat-mp://gh_abc123"/>
        </body></opml>"#;
        let mut state = ReaderState::default();
        let (added, skipped, total) = import_opml_into_state(&mut state, xml).unwrap();
        assert_eq!((added, skipped, total), (2, 1, 3));
        assert_eq!(state.feeds.len(), 2);
        assert_eq!(state.feeds[0].group_name, "技术");
        assert_eq!(state.feeds[1].group_name, "技术 / 播客");
        assert_eq!(state.feeds[1].site_url.as_deref(), Some("https://example.org/"));

        let (added_again, skipped_again, total_again) =
            import_opml_into_state(&mut state, xml).unwrap();
        assert_eq!((added_again, skipped_again, total_again), (0, 3, 3));

        // 非 http(s) 的伪协议源不会出现在可移植的 OPML 里。
        state.feeds.push(ReaderFeed {
            id: "feed-pseudo".into(),
            url: "wechat-mp://gh_internal".into(),
            title: "内部公众号".into(),
            group_name: "公众号".into(),
            ..Default::default()
        });
        let exported = export_opml(&state.feeds);
        assert!(exported.contains("<?xml version=\"1.0\" encoding=\"UTF-8\"?>"));
        assert!(exported.contains("<title>KN · 阅读收件箱 RSS 订阅</title>"));
        assert!(exported.contains("xmlUrl=\"https://example.com/one.xml\""));
        assert!(exported.contains("xmlUrl=\"https://example.org/feed.json\""));
        assert!(exported.contains("htmlUrl=\"https://example.org/\""));
        assert!(exported.contains("<outline text=\"技术\" title=\"技术\">"));
        assert!(exported.contains("<outline text=\"播客\" title=\"播客\">"));
        assert!(!exported.contains("wechat-mp://"));
        assert!(!exported.contains("javascript:"));

        // 导出的 OPML 能再解析回同样的分组结构。
        let roundtrip = parse_opml(&exported).unwrap();
        assert_eq!(roundtrip.len(), 2);
        let groups: Vec<String> = roundtrip.iter().map(|entry| opml_full_group(entry)).collect();
        assert!(groups.contains(&"技术".to_string()));
        assert!(groups.contains(&"技术 / 播客".to_string()));
    }

    #[test]
    fn recognizes_clip_image_rules() {
        // 魔数识别（同 Sip detect_image_mime）。
        assert_eq!(detect_image_mime(None, &[0xFF, 0xD8, 0xFF, 0x00]), Some("image/jpeg"));
        assert_eq!(
            detect_image_mime(None, &[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00]),
            Some("image/png")
        );
        assert_eq!(detect_image_mime(None, b"GIF89a...."), Some("image/gif"));
        assert_eq!(detect_image_mime(None, b"RIFF\x00\x00\x00\x00WEBPVP"), Some("image/webp"));
        assert_eq!(detect_image_mime(Some("image/bmp"), b"BM\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00"), Some("image/bmp"));
        assert_eq!(detect_image_mime(Some("image/svg+xml"), b"  <svg xmlns='x'></svg>"), Some("image/svg+xml"));
        assert_eq!(detect_image_mime(Some("image/svg+xml"), b"<html></html>"), None);
        assert_eq!(detect_image_mime(Some("text/html"), b"<html></html>"), None);
        assert_eq!(detect_image_mime(Some("application/json"), b"{}"), None);
        assert_eq!(detect_image_mime(Some("image/png"), b"not png"), Some("image/png"));

        // 扩展名：Content-Type 优先，其次 URL。
        assert_eq!(guess_image_ext("https://a.test/x", Some("image/png"), Some("image/png")), "png");
        assert_eq!(guess_image_ext("https://a.test/photo.webp", None, Some("image/webp")), "webp");
        assert_eq!(guess_image_ext("https://a.test/x?wx_fmt=gif", None, None), "gif");
        assert_eq!(guess_image_ext("https://a.test/x.png?q=1", None, None), "png");
        assert_eq!(guess_image_ext("https://a.test/x", None, None), "jpg");

        // 只接受 http(s) 且不带凭据。
        assert!(image_remote("https://a.test/x.png#frag").is_some());
        assert_eq!(image_remote("https://a.test/x.png#frag").unwrap().as_str(), "https://a.test/x.png");
        assert!(image_remote("file:///tmp/x.png").is_none());
        assert!(image_remote("https://user:pass@a.test/x.png").is_none());

        // 原图优先的筛选规则。
        assert!(original_image("https://a.test/big.jpg", "https://a.test/small.png").is_some());
        assert!(original_image("https://a.test/ads/ad.jpg", "https://a.test/small.png").is_none());
        assert!(original_image("https://a.test/logo.svg", "https://a.test/small.png").is_none());
        assert!(original_image("https://a.test/article?image=large.jpg", "https://a.test/small.png").is_none());
        assert!(original_image("https://a.test/big.jpg", "https://a.test/emoji/icon.png").is_none());

        // GitHub blob 归一为 raw 直链。
        assert_eq!(
            normalize_clip_image_download_url("https://github.com/o/r/blob/main/a.png?raw=1"),
            "https://raw.githubusercontent.com/o/r/main/a.png"
        );
        assert_eq!(normalize_clip_image_download_url("https://a.test/x.png"), "https://a.test/x.png");

        // 资源目录名：clip- + fnv1a 前 8 位。
        assert_eq!(clip_asset_slug("https://example.com/p/1").len(), 13);
        assert!(clip_asset_slug("https://example.com/p/1").starts_with("clip-"));
        assert_ne!(clip_asset_slug("https://example.com/p/1"), clip_asset_slug("https://example.com/p/2"));
    }

    #[test]
    fn collects_and_rewrites_clip_image_nodes() {
        let md = "正文\n[![图一](https://a.test/small.png)](https://a.test/full.jpg)\n\n![普通](https://a.test/regular.png)\n\n例子 `![示例](https://a.test/code.png)`\n\n[![来源](https://a.test/small.png)](https://a.test/story?ref=.png)\n\n![不是远程](assets/old.png)\n";
        let targets = collect_image_targets(md);
        // 图一（带原图候选）、普通、来源的缩图；代码块里的不算，本地相对路径也不算。
        assert_eq!(targets.len(), 3);
        assert_eq!(targets[0].original.as_deref(), Some("https://a.test/full.jpg"));
        assert_eq!(targets[1].original, None);
        assert_eq!(targets[2].original, None);
        let mut replacements = HashMap::new();
        replacements.insert("https://a.test/small.png".to_string(), "img-01.png".to_string());
        replacements.insert("https://a.test/regular.png".to_string(), "img-02.png".to_string());
        let out = apply_image_replacements(md, &targets, "clip-abc12345", &replacements);
        assert!(out.contains("![图一](assets/clip-abc12345/img-01.png)"));
        assert!(out.contains("![普通](assets/clip-abc12345/img-02.png)"));
        assert!(out.contains("![来源](assets/clip-abc12345/img-01.png)](https://a.test/story?ref=.png)"));
        assert!(out.contains("`![示例](https://a.test/code.png)`"));
        assert!(out.contains("![不是远程](assets/old.png)"));
        // 未命中的图片保留远程原文。
        assert!(collect_image_targets("正文\n![未命中](https://a.test/x.png)\n").len() == 1);
        assert_eq!(apply_image_replacements("正文\n![未命中](https://a.test/x.png)\n", &targets, "s", &HashMap::new()), "正文\n![未命中](https://a.test/x.png)\n");
        assert_eq!(collect_image_targets("没有图片的正文"), Vec::<ImageTarget>::new());
    }

    #[test]
    fn parses_feed_metadata_and_icon_candidates() {
        let rss = r#"<rss version="2.0"><channel><title>带图标</title><link>https://blog.example/</link><description><![CDATA[<p>一个 <b>技术</b> 博客</p>]]></description><image><url>https://blog.example/logo.png</url><title>带图标</title><link>https://blog.example/</link></image><item><title>一</title><link>https://blog.example/1</link></item></channel></rss>"#;
        let parsed = parse_feed_xml(rss).unwrap();
        assert_eq!(parsed.description, "一个 技术 博客");
        assert_eq!(parsed.icon_url.as_deref(), Some("https://blog.example/logo.png"));
        assert_eq!(
            feed_icon_candidates(parsed.icon_url.as_deref(), parsed.site_url.as_deref(), "https://blog.example/feed.xml"),
            vec!["https://blog.example/logo.png", "https://blog.example/favicon.ico"]
        );

        let atom = r#"<feed xmlns="http://www.w3.org/2005/Atom"><title>原子</title><subtitle>原子副标题</subtitle><link href="https://atom.example/"/><icon>/icon.png</icon><entry><title>一</title><link href="https://atom.example/1"/><id>1</id></entry></feed>"#;
        let parsed = parse_feed_xml(atom).unwrap();
        assert_eq!(parsed.description, "原子副标题");
        assert_eq!(parsed.icon_url.as_deref(), Some("https://atom.example/icon.png"));
        assert_eq!(
            feed_icon_candidates(parsed.icon_url.as_deref(), parsed.site_url.as_deref(), "https://atom.example/feed.xml"),
            vec!["https://atom.example/icon.png", "https://atom.example/favicon.ico"]
        );

        let json = r#"{"version":"https://jsonfeed.org/version/1.1","title":"J","home_page_url":"https://j.example/","description":"JSON 描述","icon":"https://j.example/i.png","items":[]}"#;
        let parsed = parse_json_feed(json, "fallback").unwrap();
        assert_eq!(parsed.description, "JSON 描述");
        assert_eq!(parsed.icon_url.as_deref(), Some("https://j.example/i.png"));
        assert_eq!(
            feed_icon_candidates(parsed.icon_url.as_deref(), parsed.site_url.as_deref(), "https://j.example/feed.json"),
            vec!["https://j.example/i.png", "https://j.example/favicon.ico"]
        );

        // 没有声明图标时只猜站点 /favicon.ico；本地地址与跳过主机不猜。
        assert_eq!(
            feed_icon_candidates(None, Some("https://site.example/blog/"), "https://feed.example/rss"),
            vec!["https://site.example/favicon.ico"]
        );
        assert!(feed_icon_candidates(None, Some("http://127.0.0.1:8080/"), "http://127.0.0.1:8080/feed.xml").is_empty());
        assert!(feed_icon_candidates(None, Some("https://mp.weixin.qq.com/"), "https://mp.weixin.qq.com/feed").is_empty());
        // 没有站点地址时退回订阅地址的 origin。
        assert_eq!(
            feed_icon_candidates(None, None, "https://feed.example/rss.xml"),
            vec!["https://feed.example/favicon.ico"]
        );
    }

    #[test]
    fn normalizes_clip_tags_and_writes_frontmatter() {
        let tags = normalize_clip_tags(&[
            " #技术 ".into(),
            "读书".into(),
            "技术".into(),
            "123".into(),
            "a b,c".into(),
            "剪藏".into(),
            "".into(),
            "AI/工具".into(),
        ]);
        assert_eq!(tags, vec!["剪藏", "技术", "读书", "a", "b", "c", "AI/工具"]);

        // 最多 20 个（含强制的「剪藏」）。
        let many: Vec<String> = (0..30).map(|i| format!("标签{i}")).collect();
        let capped = normalize_clip_tags(&many);
        assert_eq!(capped.len(), MAX_CLIP_TAGS);
        assert_eq!(capped[0], "剪藏");

        let dir = std::env::temp_dir().join(format!("kn-reader-tags-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let vault = dir.to_string_lossy().into_owned();
        let article = readable_article(HTML_SAMPLE, "https://example.com/p/1").unwrap();
        let clip = save_clip_to_vault(&vault, &article, &["技术".into(), "#读书".into(), "技术".into()]).unwrap();
        let text = fs::read_to_string(&clip.path).unwrap();
        assert!(text.contains("tags: [剪藏, 技术, 读书]\n"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn saves_clipboard_snippet_into_clip_folder() {
        let dir = std::env::temp_dir().join(format!("kn-reader-snippet-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let vault = dir.to_string_lossy().into_owned();

        let snippet = save_snippet_to_vault(&vault, "  第一行闪念\n第二行正文  ", &["闪念".into()]).unwrap();
        assert_eq!(snippet.title, "第一行闪念");
        assert!(snippet.path.contains(CLIP_DIR));
        let text = fs::read_to_string(&snippet.path).unwrap();
        assert!(text.starts_with("---\n"));
        assert!(text.contains("title: \"第一行闪念\"\n"));
        assert!(text.contains("source: \"剪贴板\"\n"));
        assert!(text.contains("tags: [剪藏, 闪念]\n"));
        assert!(text.contains("# 第一行闪念\n"));
        assert!(text.contains("第一行闪念\n第二行正文\n"));

        // 同名再存一次会编号，不覆盖上一份。
        let second = save_snippet_to_vault(&vault, "第一行闪念", &[]).unwrap();
        assert_ne!(snippet.path, second.path);
        assert!(second.path.contains(" 2.md"));
        assert!(fs::read_to_string(&second.path).unwrap().contains("tags: [剪藏]\n"));

        // 空文本拒绝保存。
        assert!(save_snippet_to_vault(&vault, "   \n ", &[]).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn local_frontmatter_and_summary() {
        let (fm, body) = split_local_frontmatter("---\ntitle: 我的标题\ntags: [读书, 笔记]\npublished: 2025-03-04\nsip_read: true\n---\n# 正文标题\n\n第一段 **加粗** 文字。\n");
        assert!(fm.is_some());
        let parsed = parse_local_frontmatter(fm.as_deref().unwrap());
        assert_eq!(parsed.title.as_deref(), Some("我的标题"));
        assert_eq!(parsed.tags, vec!["读书".to_string(), "笔记".to_string()]);
        assert_eq!(parsed.read, Some(true));
        assert_eq!(parsed.published.as_deref(), Some("2025-03-04"));
        assert!(body.contains("第一段 **加粗** 文字。"));
        // 没有闭合的 `---` 时整体当正文。
        let (plain_fm, plain_body) = split_local_frontmatter("# 只是正文\n内容\n");
        assert!(plain_fm.is_none());
        assert!(plain_body.contains("# 只是正文"));
        // 摘要：跳标题 / 图片 / 围栏，去链接图片与 wiki 嵌入。
        let summary = summarize_markdown(
            "# 标题\n\n![图片](a.png)\n[![封面](c.png)](link)\n![[嵌入.png]]\n正文 **重点** [[双链]] 在这里。\n",
            64,
        );
        assert_eq!(summary, "正文 重点 双链 在这里。");
        // 日期：带时分秒按 UTC；只有日期且贴近 mtime 时保留 mtime。
        assert_eq!(parse_date_ms(Some("2025-03-04 08:30:00"), 0), 1_741_077_000_000);
        let mtime = 1_741_060_000_000;
        assert_eq!(parse_date_ms(Some("2025-03-04"), mtime), mtime);
    }

    #[test]
    fn scans_local_vault_as_readonly_feed() {
        let dir = std::env::temp_dir().join(format!("kn-reader-obsidian-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let vault = dir.join("vault");
        fs::create_dir_all(vault.join("子目录")).unwrap();
        fs::create_dir_all(vault.join(".obsidian")).unwrap();
        fs::write(
            vault.join("第一篇.md"),
            "---\ntitle: 第一篇标题\ntags: [读书]\n---\n# 第一篇标题\n\n这是本地库的第一篇正文，足够长以便作为摘要预览展示。\n",
        )
        .unwrap();
        fs::write(
            vault.join("子目录").join("第二篇.md"),
            "# 第二篇\n\n没有 frontmatter 的笔记，标题取首个标题行。\n",
        )
        .unwrap();
        fs::write(vault.join(".obsidian").join("app.json"), "{}").unwrap();
        fs::write(vault.join("忽略.txt"), "not markdown").unwrap();

        let feed = scan_local_feed(&vault.to_string_lossy()).unwrap();
        assert_eq!(feed.title, "vault");
        assert_eq!(feed.items.len(), 2);
        let first = feed.items.iter().find(|item| item.title == "第一篇标题").unwrap();
        assert!(first.summary.contains("这是本地库的第一篇正文"));
        assert!(!first.content.contains("# 第一篇标题"));
        assert!(first.link.starts_with("obsidian://open?path="));
        let encoded = local_feed_url(&vault.to_string_lossy());
        assert!(encoded.starts_with("obsidian://open?path="));
        let round = local_feed_path(&encoded).unwrap();
        assert_eq!(Path::new(&round), vault.as_path());
        assert_eq!(local_feed_id("/a/b"), local_feed_id("/a/b/"));
        assert!(scan_local_feed(&dir.join("不存在").to_string_lossy()).is_err());
        let _ = fs::remove_dir_all(&dir);
    }
}
