//! 免费翻译端点（PLAN §126）：直接改编自 Sip `ext/subcast-core/src/translate.rs`、
//! `ext/subcast-core/src/translate_bilibili.rs` 与 `ext/subcast-core/src/translation_parts.rs`。
//!
//! [INPUT]: 待翻译文本、目标语言与引擎偏好（auto / bilibili / microsoft / google / google2 / yandex / deepl）。
//! [OUTPUT]: 与输入等长的译文数组，以及实际成功的引擎 id。
//! [POS]: 段落双语对照与划词翻译在选择免费引擎时的后端入口；不经过「AI 设置」的写作模型。
//! [PROTOCOL]: 每个端点各自有失败冷却表（300 s）；显式首选引擎即使冷却也会尝试，备选引擎冷却时跳过。
//! 删除了 Sip 的私有中转 `elon.qiaomu.ai` relay；Google 直连失败即换下一个引擎。
//! 为验收 / 自动化保留各端点环境变量覆盖：
//! `KN_FREE_TRANSLATE_BILIBILI_URL`、`KN_FREE_TRANSLATE_MICROSOFT_URL`、
//! `KN_FREE_TRANSLATE_GOOGLE_URL`、`KN_FREE_TRANSLATE_GOOGLE2_URL`、
//! `KN_FREE_TRANSLATE_YANDEX_URL`、`KN_FREE_TRANSLATE_DEEPL_URL`。

use futures_util::stream::{self, StreamExt};
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const GOOGLE_DIRECT: &str = "https://translate.googleapis.com/translate_a/single";
const GOOGLE2_URL: &str = "https://translate-pa.googleapis.com/v1/translateHtml";
// Sip `translate.rs:39-56` 的 Google2 内置密钥（XOR 还原后 39 字节，直接沿用）。
const GOOGLE2_KEY_MASK: &[u8] = b"sip-wt-lib-v1";
const GOOGLE2_KEY_ENC: [u8; 39] = [
    0x32, 0x20, 0x0a, 0x4c, 0x24, 0x0d, 0x6c, 0x38, 0x2b, 0x3a, 0x4c, 0x1c, 0x47, 0x09, 0x38, 0x3c,
    0x79, 0x33, 0x3c, 0x68, 0x3d, 0x0b, 0x01, 0x5d, 0x07, 0x01, 0x3a, 0x01, 0x15, 0x1d, 0x01, 0x23,
    0x69, 0x24, 0x04, 0x2d, 0x18, 0x44, 0x01,
];
const MICROSOFT_URL: &str = "https://edge.microsoft.com/translate/translatetext";
const YANDEX_FREE_URL: &str = "https://translate.yandex.net/api/v1/tr.json/translate";
const DEEPL_FREE_URL: &str = "https://www2.deepl.com/jsonrpc";
const BILIBILI_TRANSLATE_URL: &str = "https://index-translate.bilibili.com/v1/chat/completions";
const BILIBILI_TRANSLATE_MODEL: &str = "Index-Translate-35B-A3B";
const BILIBILI_TIMEOUT: Duration = Duration::from_secs(12);
// Sip `translate_bilibili.rs:16`：小模型按批请求的输出上限。
const INDEX_TRANSLATE_OUTPUT_LIMIT: u32 = 4096;

/// Sip `translate.rs:44`：Google 直连单次请求字符上限。
const DIRECT_CHUNK: usize = 3500;
const BATCH_ARRAY_MAX_ITEMS: usize = 25;
const BATCH_ARRAY_MAX_CHARS: usize = 3500;
const FAST_TIMEOUT: Duration = Duration::from_secs(5);
const COOLDOWN_TTL: Duration = Duration::from_secs(300);
// Sip `translate_bilibili.rs:21-22`：B 站 Index 翻译按批限制。
const BILIBILI_BATCH_ITEMS: usize = 10;
const BILIBILI_BATCH_CHARS: usize = 700;
const BILIBILI_CONCURRENCY: usize = 4;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FreeEngine {
    Auto,
    Bilibili,
    Microsoft,
    Google,
    Google2,
    Yandex,
    Deepl,
}

impl FreeEngine {
    pub fn parse(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "bilibili" | "bili" | "index-translate" => Self::Bilibili,
            "microsoft" | "bing" | "edge" => Self::Microsoft,
            "google" => Self::Google,
            "google2" => Self::Google2,
            "yandex" | "yandexfree" => Self::Yandex,
            "deepl" | "deeplfree" => Self::Deepl,
            _ => Self::Auto,
        }
    }

    pub fn id(self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::Bilibili => "bilibili",
            Self::Microsoft => "microsoft",
            Self::Google => "google",
            Self::Google2 => "google2",
            Self::Yandex => "yandex",
            Self::Deepl => "deepl",
        }
    }
}

fn endpoint_url(env_var: &str, default_url: &str) -> String {
    match std::env::var(env_var) {
        Ok(value) if !value.trim().is_empty() => value.trim().to_string(),
        _ => default_url.to_string(),
    }
}

static HTTP: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();

fn client() -> Result<reqwest::Client, String> {
    HTTP.get_or_init(|| {
        reqwest::Client::builder()
            .build()
            .map_err(|e| format!("网络初始化失败：{e}"))
    })
    .clone()
}

static COOLDOWNS: OnceLock<Mutex<HashMap<&'static str, Instant>>> = OnceLock::new();

fn cooldowns() -> &'static Mutex<HashMap<&'static str, Instant>> {
    COOLDOWNS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn is_endpoint_cooled_down(key: &'static str) -> bool {
    let mut map = cooldowns().lock().unwrap_or_else(|err| err.into_inner());
    if let Some(&until) = map.get(key) {
        if Instant::now() < until {
            return true;
        }
        map.remove(key);
    }
    false
}

fn mark_endpoint_failed(key: &'static str) {
    cooldowns()
        .lock()
        .unwrap_or_else(|err| err.into_inner())
        .insert(key, Instant::now() + COOLDOWN_TTL);
}

fn clear_endpoint_cooldown(key: &'static str) {
    cooldowns()
        .lock()
        .unwrap_or_else(|err| err.into_inner())
        .remove(key);
}

/* ── 分片与按批请求（Sip `translation_parts.rs`） ── */

/// 一条原文按字符上限拆出的片段；`ends` 记录每条原文占用到 `texts` 的哪个位置。
struct LineParts {
    texts: Vec<String>,
    ends: Vec<usize>,
}

// 优先在句末或词间切分；找不到分隔符时沿 UTF-8 字符边界切分。
fn boundary(text: &str, limit: usize) -> usize {
    let Some((end, _)) = text.char_indices().nth(limit) else {
        return text.len();
    };
    let mut space = None;
    for (offset, ch) in text[..end].char_indices().rev() {
        if offset < end / 2 {
            break;
        }
        let next = offset + ch.len_utf8();
        if matches!(ch, '。' | '！' | '？' | '\n')
            || matches!(ch, '.' | '?' | '!') && text[next..].starts_with(char::is_whitespace)
        {
            return next;
        }
        if space.is_none() && ch.is_whitespace() {
            space = Some(next);
        }
    }
    if let Some(offset) = space {
        return offset;
    }
    // 连续无空格的文本若只超出少数字符，则平分最后两段。
    let extra = text[end..].chars().take(limit / 4 + 1).count();
    if extra <= limit / 4 {
        return text
            .char_indices()
            .nth((limit + extra) / 2)
            .map_or(end, |(i, _)| i);
    }
    end
}

impl LineParts {
    fn new(lines: &[String], limit: usize) -> Self {
        assert!(limit > 0);
        let mut texts = Vec::with_capacity(lines.len());
        let mut ends = Vec::with_capacity(lines.len());
        for line in lines {
            let mut rest = line.trim();
            while !rest.is_empty() {
                let (head, tail) = rest.split_at(boundary(rest, limit));
                texts.push(head.trim_end().to_string());
                rest = tail.trim_start();
            }
            ends.push(texts.len());
        }
        Self { texts, ends }
    }

    fn restore(&self, parts: &[Option<String>], target: &str) -> Vec<Option<String>> {
        let joiner = if target.starts_with("zh") || target.starts_with("ja") {
            ""
        } else {
            " "
        };
        let mut start = 0;
        self.ends
            .iter()
            .map(|&end| {
                let range = start..end;
                start = end;
                if range.is_empty() {
                    return None;
                }
                let words: Option<Vec<_>> = parts
                    .get(range)?
                    .iter()
                    .map(|word| word.as_deref().map(str::trim).filter(|s| !s.is_empty()))
                    .collect();
                Some(words?.join(joiner))
            })
            .collect()
    }

    fn complete(&self, parts: Vec<String>, target: &str) -> Result<Vec<String>, String> {
        if parts.len() != self.texts.len() {
            return Err("翻译结果数量不匹配".to_string());
        }
        if parts.iter().any(|s| s.trim().is_empty()) {
            return Err("译文不完整".to_string());
        }
        let translated: Vec<_> = parts.into_iter().map(Some).collect();
        Ok(self
            .restore(&translated, target)
            .into_iter()
            .map(Option::unwrap_or_default)
            .collect())
    }
}

fn request_groups(lines: &[String], max_items: usize, max_chars: usize) -> Vec<&[String]> {
    let mut groups = Vec::new();
    let mut start = 0;
    let mut chars = 0;
    for (index, text) in lines.iter().enumerate() {
        let len = text.chars().count();
        if index > start && (index - start >= max_items || chars + len > max_chars) {
            groups.push(&lines[start..index]);
            start = index;
            chars = 0;
        }
        chars += len;
    }
    if start < lines.len() {
        groups.push(&lines[start..]);
    }
    groups
}

/* ── 各免费引擎端点（Sip `translate.rs:65-410`、`translate_bilibili.rs`） ── */

fn google2_key() -> String {
    let bytes: Vec<u8> = GOOGLE2_KEY_ENC
        .iter()
        .enumerate()
        .map(|(i, b)| b ^ GOOGLE2_KEY_MASK[i % GOOGLE2_KEY_MASK.len()])
        .collect();
    String::from_utf8(bytes).unwrap_or_default()
}

fn parse_google_gtx(v: &Value) -> Option<(String, String)> {
    let parts = v.get(0)?.as_array()?;
    let text: String = parts
        .iter()
        .filter_map(|p| p.get(0).and_then(Value::as_str))
        .collect();
    if text.is_empty() {
        return None;
    }
    let detected = v.get(2).and_then(Value::as_str).unwrap_or("").to_string();
    Some((text, detected))
}

async fn google_direct(text: &str, tl: &str) -> Result<(String, String), String> {
    let url = endpoint_url("KN_FREE_TRANSLATE_GOOGLE_URL", GOOGLE_DIRECT);
    let res = client()?
        .post(&url)
        .query(&[("client", "gtx"), ("sl", "auto"), ("dt", "t"), ("tl", tl)])
        .form(&[("q", text)])
        .timeout(FAST_TIMEOUT)
        .send()
        .await
        .map_err(|e| {
            mark_endpoint_failed("google_direct");
            format!("谷歌翻译连接失败：{e}")
        })?;
    if !res.status().is_success() {
        mark_endpoint_failed("google_direct");
        return Err(format!("谷歌翻译返回 {}", res.status().as_u16()));
    }
    let json: Value = res
        .json()
        .await
        .map_err(|e| format!("谷歌翻译返回格式异常：{e}"))?;
    clear_endpoint_cooldown("google_direct");
    parse_google_gtx(&json).ok_or_else(|| "谷歌翻译没有返回内容".to_string())
}

fn map_microsoft_lang(tl: &str) -> &str {
    match tl.trim() {
        "zh-CN" | "zh" | "zh-Hans" => "zh-Hans",
        "zh-TW" | "zh-Hant" => "zh-Hant",
        other => other,
    }
}

async fn microsoft_batch(lines: &[String], tl: &str) -> Result<Vec<(String, String)>, String> {
    let target = map_microsoft_lang(tl);
    let url = endpoint_url("KN_FREE_TRANSLATE_MICROSOFT_URL", MICROSOFT_URL);
    let res = client()?
        .post(&url)
        .query(&[("from", ""), ("to", target), ("isEnterpriseClient", "false")])
        .header("Content-Type", "application/json")
        .json(&lines)
        .timeout(FAST_TIMEOUT)
        .send()
        .await
        .map_err(|e| {
            mark_endpoint_failed("microsoft");
            format!("微软翻译连接失败：{e}")
        })?;
    if !res.status().is_success() {
        mark_endpoint_failed("microsoft");
        return Err(format!("微软翻译返回 {}", res.status().as_u16()));
    }
    let arr: Vec<Value> = res
        .json()
        .await
        .map_err(|e| format!("微软翻译返回格式异常：{e}"))?;
    if arr.len() != lines.len() {
        return Err("微软翻译返回数量不匹配".to_string());
    }
    clear_endpoint_cooldown("microsoft");
    let mut out = Vec::with_capacity(lines.len());
    for item in arr {
        let text = item["translations"]
            .as_array()
            .map(|ts| {
                ts.iter()
                    .filter_map(|t| t["text"].as_str())
                    .collect::<Vec<_>>()
                    .join(" ")
            })
            .unwrap_or_default();
        let detected = item["detectedLanguage"]["language"]
            .as_str()
            .unwrap_or("")
            .to_string();
        out.push((text.trim().to_string(), detected));
    }
    Ok(out)
}

async fn google2_batch(lines: &[String], tl: &str) -> Result<Vec<(String, String)>, String> {
    let body = json!([[lines, "auto", tl], "wt_lib"]);
    let url = endpoint_url("KN_FREE_TRANSLATE_GOOGLE2_URL", GOOGLE2_URL);
    let res = client()?
        .post(&url)
        .header("Content-Type", "application/json+protobuf")
        .header("X-Goog-API-Key", google2_key())
        .json(&body)
        .timeout(FAST_TIMEOUT)
        .send()
        .await
        .map_err(|e| {
            mark_endpoint_failed("google2");
            format!("Google2 翻译连接失败：{e}")
        })?;
    if !res.status().is_success() {
        mark_endpoint_failed("google2");
        return Err(format!("Google2 翻译返回 {}", res.status().as_u16()));
    }
    let data: Value = res
        .json()
        .await
        .map_err(|e| format!("Google2 翻译返回格式异常：{e}"))?;
    let translated = data
        .get(0)
        .and_then(Value::as_array)
        .ok_or_else(|| "Google2 翻译返回格式异常".to_string())?;
    if translated.len() != lines.len() {
        return Err("Google2 翻译返回数量不匹配".to_string());
    }
    clear_endpoint_cooldown("google2");
    let langs = data.get(1).and_then(Value::as_array);
    let mut out = Vec::with_capacity(lines.len());
    for (i, item) in translated.iter().enumerate() {
        let t = item.as_str().unwrap_or("").trim().to_string();
        let det = langs
            .and_then(|a| a.get(i))
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        out.push((t, det));
    }
    Ok(out)
}

fn map_yandex_lang(tl: &str) -> &str {
    let lower = tl.trim().to_ascii_lowercase();
    if lower.starts_with("zh") {
        "zh"
    } else if lower.starts_with("en") {
        "en"
    } else if lower.starts_with("ja") {
        "ja"
    } else {
        tl.trim()
    }
}

static YANDEX_SEQ: AtomicU64 = AtomicU64::new(1);

/// 代替 Sip 里 uuid crate 的请求 id：32 位十六进制、不新增依赖。
fn simple_uuid() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let seq = YANDEX_SEQ.fetch_add(1, Ordering::Relaxed);
    format!(
        "{:016x}{:08x}{:08x}",
        nanos as u64,
        (nanos >> 64) as u32,
        seq as u32
    )
}

async fn yandex_single(text: &str, tl: &str) -> Result<(String, String), String> {
    let id = format!("{}-0-0", simple_uuid());
    let target = map_yandex_lang(tl);
    let url = endpoint_url("KN_FREE_TRANSLATE_YANDEX_URL", YANDEX_FREE_URL);
    let res = client()?
        .post(&url)
        .query(&[
            ("id", id.as_str()),
            ("srv", "android"),
            ("source_lang", "auto"),
            ("target_lang", target),
            ("text", text),
        ])
        .timeout(FAST_TIMEOUT)
        .send()
        .await
        .map_err(|e| {
            mark_endpoint_failed("yandex");
            format!("Yandex 翻译连接失败：{e}")
        })?;
    if !res.status().is_success() {
        mark_endpoint_failed("yandex");
        return Err(format!("Yandex 翻译返回 {}", res.status().as_u16()));
    }
    let data: Value = res
        .json()
        .await
        .map_err(|e| format!("Yandex 翻译返回格式异常：{e}"))?;
    let translated = data["text"]
        .as_array()
        .and_then(|a| a.first())
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    if translated.is_empty() {
        return Err("Yandex 翻译没有返回内容".to_string());
    }
    clear_endpoint_cooldown("yandex");
    let detected = data["lang"]
        .as_str()
        .and_then(|s| s.split('-').next())
        .unwrap_or("")
        .to_string();
    Ok((translated, detected))
}

static DEEPL_ID: AtomicU64 = AtomicU64::new(4200000);

async fn deepl_single(text: &str, tl: &str) -> Result<(String, String), String> {
    let lower = tl.trim().to_ascii_lowercase();
    let target_lang = if lower.starts_with("zh") {
        "ZH"
    } else if lower.starts_with("ja") {
        "JA"
    } else {
        "EN"
    };
    let i_count = text.bytes().filter(|&b| b == b'i').count() as u64 + 1;
    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;
    let timestamp = now_ms + (i_count - (now_ms % i_count));
    let id = DEEPL_ID.fetch_add(1, Ordering::Relaxed);
    let mut common = json!({
        "wasSpoken": false,
        "transcribe_as": "",
    });
    if lower == "zh-cn" || lower == "zh" {
        common["regionalVariant"] = json!("zh-Hans");
    } else if lower == "zh-tw" {
        common["regionalVariant"] = json!("zh-Hant");
    }
    let body = json!({
        "jsonrpc": "2.0",
        "method": "LMT_handle_texts",
        "params": {
            "splitting": "newlines",
            "lang": {
                "target_lang": target_lang,
                "source_lang_user_selected": "auto"
            },
            "commonJobParams": common,
            "id": id,
            "timestamp": timestamp,
            "texts": [{ "text": text, "requestAlternatives": 1 }]
        }
    });
    let url = endpoint_url("KN_FREE_TRANSLATE_DEEPL_URL", DEEPL_FREE_URL);
    let res = client()?
        .post(&url)
        .header("Content-Type", "application/json")
        .header("Accept", "*/*")
        .header("x-app-os-name", "iOS")
        .header("x-app-os-version", "16.3.0")
        .header("Accept-Language", "en-US,en;q=0.9")
        .header("x-app-device", "iPhone13,2")
        .header("User-Agent", "DeepL-iOS/2.9.1 iOS 16.3.0 (iPhone13,2)")
        .header("x-app-build", "510265")
        .header("x-app-version", "2.9.1")
        .json(&body)
        .timeout(FAST_TIMEOUT)
        .send()
        .await
        .map_err(|e| {
            mark_endpoint_failed("deepl");
            format!("DeepL 免费翻译连接失败：{e}")
        })?;
    if !res.status().is_success() {
        mark_endpoint_failed("deepl");
        return Err(format!("DeepL 免费翻译返回 {}", res.status().as_u16()));
    }
    let data: Value = res
        .json()
        .await
        .map_err(|e| format!("DeepL 免费翻译返回格式异常：{e}"))?;
    let translated = data["result"]["texts"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x["text"].as_str())
                .collect::<Vec<_>>()
                .join(" ")
        })
        .unwrap_or_default()
        .trim()
        .to_string();
    if translated.is_empty() {
        return Err("DeepL 免费翻译没有返回内容".to_string());
    }
    clear_endpoint_cooldown("deepl");
    let detected = data["result"]["lang"].as_str().unwrap_or("").to_string();
    Ok((translated, detected))
}

/* ── 哔哩哔哩 Index 翻译（Sip `translate_bilibili.rs`） ── */

fn bilibili_target_label(tl: &str) -> &'static str {
    match tl.trim().to_ascii_lowercase().as_str() {
        "zh" | "zh-cn" | "zh-hans" => "简体中文",
        "zh-tw" | "zh-hk" | "zh-hant" => "繁体中文",
        "en" | "en-us" | "en-gb" => "英文",
        "ja" | "jp" => "日文",
        "ko" | "kr" => "韩文",
        "fr" => "法文",
        "de" => "德文",
        "es" => "西班牙文",
        _ => "简体中文",
    }
}

fn parse_bilibili_translations_json(raw: &str, expected: usize) -> Option<Vec<String>> {
    let trimmed = raw.trim();
    let unfenced = if trimmed.starts_with("```") {
        let body = trimmed.trim_start_matches("```");
        let body = body
            .strip_prefix("json")
            .or_else(|| body.strip_prefix("JSON"))
            .unwrap_or(body);
        body.trim().trim_end_matches("```").trim()
    } else {
        trimmed
    };
    let slice = match (unfenced.find('{'), unfenced.rfind('}')) {
        (Some(s), Some(e)) if e > s => &unfenced[s..=e],
        _ => unfenced,
    };
    let v: Value = serde_json::from_str(slice).ok()?;
    let arr = v.get("translations")?.as_array()?;
    if arr.len() != expected {
        return None;
    }
    let out: Vec<String> = arr
        .iter()
        .map(|item| item.as_str().unwrap_or("").trim().to_string())
        .collect();
    if out.iter().any(|s| s.is_empty()) {
        return None;
    }
    Some(out)
}

async fn bilibili_chat(messages: Value) -> Result<String, String> {
    let body = json!({
        "model": BILIBILI_TRANSLATE_MODEL,
        "messages": messages,
        "max_tokens": INDEX_TRANSLATE_OUTPUT_LIMIT,
        "temperature": 0.1
    });
    let url = endpoint_url("KN_FREE_TRANSLATE_BILIBILI_URL", BILIBILI_TRANSLATE_URL);
    let res = client()?
        .post(&url)
        .header("Content-Type", "application/json")
        .json(&body)
        .timeout(BILIBILI_TIMEOUT)
        .send()
        .await
        .map_err(|e| {
            mark_endpoint_failed("bilibili");
            format!("B 站免费翻译连接失败：{e}")
        })?;
    if !res.status().is_success() {
        mark_endpoint_failed("bilibili");
        return Err(format!("B 站免费翻译返回 {}", res.status().as_u16()));
    }
    let data: Value = res.json().await.map_err(|e| {
        mark_endpoint_failed("bilibili");
        format!("B 站免费翻译返回格式异常：{e}")
    })?;
    if matches!(
        data["choices"][0]["finish_reason"].as_str(),
        Some("length" | "max_tokens")
    ) {
        return Err("B 站翻译达到输出上限，译文不完整".to_string());
    }
    let content = data["choices"][0]["message"]["content"]
        .as_str()
        .unwrap_or("")
        .trim()
        .to_string();
    if content.is_empty() {
        mark_endpoint_failed("bilibili");
        return Err("B 站免费翻译没有返回内容".to_string());
    }
    clear_endpoint_cooldown("bilibili");
    Ok(content)
}

async fn bilibili_single(text: &str, tl: &str) -> Result<(String, String), String> {
    let target = bilibili_target_label(tl);
    let system_prompt = format!(
        "你是专业科技与人文双语翻译，请将用户输入准确自然地翻译为{target}。\
        保留行业公认的公司名、产品名、专有名词和常见缩写（如 LLMs、AI、a16z 等），不要把 LLMs 误译为法学硕士；\
        只输出译文正文，不要加引号、前缀或解释。"
    );
    let out = bilibili_chat(json!([
        { "role": "system", "content": system_prompt },
        { "role": "user", "content": text }
    ]))
    .await?;
    Ok((out, String::new()))
}

async fn bilibili_batch(lines: &[String], tl: &str) -> Result<Vec<String>, String> {
    if lines.is_empty() {
        return Ok(vec![]);
    }
    if lines.len() == 1 {
        let (t, _) = bilibili_single(&lines[0], tl).await?;
        return Ok(vec![t]);
    }
    let target = bilibili_target_label(tl);
    let system_prompt = format!(
        "你是资深科技与人文双语编辑，请将输入数组中的每一条文本翻译为自然、准确、简洁的{target}：\n\
        1. 保留行业公认或无通译的公司名、产品名、专有名词及缩写（如 LLMs、AI、a16z 等），严禁将 LLMs 误译为法学硕士；\n\
        2. 不要加多余引号或解释，严格保持输入数组逐项 1:1 对应，不得合并或遗漏；\n\
        3. 仅返回合法 JSON 对象：{{\"translations\": [\"译文1\", \"译文2\", ...]}}，长度与输入完全一致。"
    );
    let payload: Vec<Value> = lines
        .iter()
        .enumerate()
        .map(|(i, s)| json!({ "i": i, "text": s }))
        .collect();
    let user_prompt = serde_json::to_string(&payload).unwrap_or_default();
    let raw = bilibili_chat(json!([
        { "role": "system", "content": system_prompt },
        { "role": "user", "content": user_prompt }
    ]))
    .await?;
    parse_bilibili_translations_json(&raw, lines.len()).ok_or_else(|| {
        mark_endpoint_failed("bilibili");
        "B 站免费翻译批量 JSON 格式不匹配".to_string()
    })
}

async fn run_bilibili_lines(lines: &[String], tl: &str) -> Result<Vec<String>, String> {
    let parts = LineParts::new(lines, BILIBILI_BATCH_CHARS);
    let batches = request_groups(
        &parts.texts,
        BILIBILI_BATCH_ITEMS,
        BILIBILI_BATCH_CHARS,
    )
    .into_iter()
    .map(<[String]>::to_vec)
    .collect::<Vec<_>>();
    let tl_owned = tl.to_string();
    let res: Vec<Result<Vec<String>, String>> = stream::iter(batches)
        .map(|b| {
            let t = tl_owned.clone();
            async move { bilibili_batch(&b, &t).await }
        })
        .buffered(BILIBILI_CONCURRENCY)
        .collect()
        .await;
    let mut out = Vec::with_capacity(lines.len());
    for r in res {
        out.extend(r?);
    }
    parts.complete(out, tl)
}

/* ── 多行调度与 Google 锚点解析（Sip `translate.rs:416-700`） ── */

fn chunk_array(lines: &[String]) -> Vec<Vec<String>> {
    request_groups(lines, BATCH_ARRAY_MAX_ITEMS, BATCH_ARRAY_MAX_CHARS)
        .into_iter()
        .map(<[String]>::to_vec)
        .collect()
}

// 超长单行独占一组，按字符上限分组（Sip 原来还供 300 字符的 relay 用）。
fn chunks(lines: &[String], max: usize) -> Vec<Vec<String>> {
    let mut out: Vec<Vec<String>> = Vec::new();
    let mut cur: Vec<String> = Vec::new();
    let mut size = 0;
    for l in lines {
        let l = l.replace('\n', " ");
        let n = l.chars().count() + 1;
        if !cur.is_empty() && size + n > max {
            out.push(std::mem::take(&mut cur));
            size = 0;
        }
        size += n;
        cur.push(l);
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

fn parse_marker_at(bytes: &[u8], i: usize) -> Option<(usize, usize)> {
    if i >= bytes.len() {
        return None;
    }
    let (after_open, full_width) = if bytes[i] == b'[' {
        (i + 1, false)
    } else if bytes[i..].starts_with("【".as_bytes()) {
        (i + "【".len(), true)
    } else {
        return None;
    };
    let mut j = after_open;
    while j < bytes.len() && bytes[j] == b' ' {
        j += 1;
    }
    let d_start = j;
    while j < bytes.len() && bytes[j].is_ascii_digit() {
        j += 1;
    }
    if j == d_start {
        return None;
    }
    let idx: usize = std::str::from_utf8(&bytes[d_start..j]).ok()?.parse().ok()?;
    while j < bytes.len() && bytes[j] == b' ' {
        j += 1;
    }
    let end = if !full_width && bytes.get(j) == Some(&b']') {
        j + 1
    } else if full_width && bytes[j..].starts_with("】".as_bytes()) {
        j + "】".len()
    } else {
        return None;
    };
    Some((idx, end))
}

/// Parses `[0] ... [1] ...` anchored output even if the translator merged lines onto one line or wrapped them.
fn parse_anchored(text: &str, count: usize) -> Option<Vec<String>> {
    if count <= 1 {
        return None;
    }
    let bytes = text.as_bytes();
    let mut hits: Vec<(usize, usize, usize)> = Vec::new();
    let mut expected = 0usize;
    let mut i = 0usize;
    while i < bytes.len() && expected < count {
        if let Some((idx, end)) = parse_marker_at(bytes, i) {
            if idx == expected {
                hits.push((idx, i, end));
                expected += 1;
                i = end;
                continue;
            }
        }
        let ch_len = text[i..].chars().next().map_or(1, char::len_utf8);
        i += ch_len;
    }
    if hits.len() != count {
        return None;
    }
    let mut out = Vec::with_capacity(count);
    for k in 0..hits.len() {
        let content_start = hits[k].2;
        let content_end = if k + 1 < hits.len() {
            hits[k + 1].1
        } else {
            text.len()
        };
        let piece = text[content_start..content_end]
            .lines()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join(" ");
        out.push(piece);
    }
    Some(out)
}

async fn translate_group_google(lines: &[String], tl: &str) -> Result<Vec<String>, String> {
    if lines.len() == 1 {
        let parts = LineParts::new(lines, DIRECT_CHUNK);
        let mut out = Vec::with_capacity(parts.texts.len());
        for fragment in &parts.texts {
            let (text, _) = google_direct(fragment, tl).await?;
            out.push(text);
        }
        return parts.complete(out, tl);
    }
    let joined = lines
        .iter()
        .enumerate()
        .map(|(i, l)| format!("[{i}] {l}"))
        .collect::<Vec<_>>()
        .join("\n");
    let (text, _) = google_direct(&joined, tl).await?;
    if let Some(parsed) = parse_anchored(&text, lines.len()) {
        return Ok(parsed);
    }
    let parts: Vec<String> = text
        .split('\n')
        .map(|s| {
            let trimmed = s.trim();
            if let Some((_, end)) = (!trimmed.is_empty())
                .then(|| parse_marker_at(trimmed.as_bytes(), 0))
                .flatten()
            {
                trimmed[end..].trim().to_string()
            } else {
                trimmed.to_string()
            }
        })
        .collect();
    if parts.len() == lines.len() {
        return Ok(parts);
    }
    let single_tl = tl.to_string();
    let results: Vec<Result<String, String>> = stream::iter(lines.iter().cloned())
        .map(|l| {
            let tl = single_tl.clone();
            async move {
                let (t, _) = google_direct(&l, &tl).await?;
                Ok(t.trim().to_string())
            }
        })
        .buffered(8)
        .collect()
        .await;
    results.into_iter().collect()
}

async fn run_microsoft_lines(lines: &[String], tl: &str) -> Result<Vec<String>, String> {
    let batches = chunk_array(lines);
    let tl_owned = tl.to_string();
    let res: Vec<Result<Vec<String>, String>> = stream::iter(batches)
        .map(|b| {
            let t = tl_owned.clone();
            async move {
                let pairs = microsoft_batch(&b, &t).await?;
                Ok(pairs.into_iter().map(|(s, _)| s).collect())
            }
        })
        .buffered(8)
        .collect()
        .await;
    let mut out = Vec::with_capacity(lines.len());
    for r in res {
        out.extend(r?);
    }
    Ok(out)
}

async fn run_google2_lines(lines: &[String], tl: &str) -> Result<Vec<String>, String> {
    let batches = chunk_array(lines);
    let tl_owned = tl.to_string();
    let res: Vec<Result<Vec<String>, String>> = stream::iter(batches)
        .map(|b| {
            let t = tl_owned.clone();
            async move {
                let pairs = google2_batch(&b, &t).await?;
                Ok(pairs.into_iter().map(|(s, _)| s).collect())
            }
        })
        .buffered(8)
        .collect()
        .await;
    let mut out = Vec::with_capacity(lines.len());
    for r in res {
        out.extend(r?);
    }
    Ok(out)
}

async fn run_google_lines(lines: &[String], tl: &str) -> Result<Vec<String>, String> {
    let groups = chunks(lines, DIRECT_CHUNK);
    if groups.is_empty() {
        return Ok(vec![]);
    }
    let mut out = Vec::with_capacity(lines.len());
    // 谷歌直连是唯一入口；本次调用里它一旦连不上，后面的分片不再各等一遍超时。
    // 全局冷却由调用方对非显式引擎检查；显式首选谷歌时仍真的发请求重试。
    let failed_now = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let results: Vec<Result<Vec<String>, String>> = stream::iter(groups)
        .map(|group| {
            let failed_now = std::sync::Arc::clone(&failed_now);
            async move {
                if failed_now.load(std::sync::atomic::Ordering::Relaxed) {
                    return Err("谷歌翻译连接失败：已跳过后续分片".to_string());
                }
                let r = translate_group_google(&group, tl).await;
                if r.is_err() {
                    failed_now.store(true, std::sync::atomic::Ordering::Relaxed);
                }
                r
            }
        })
        .buffered(8)
        .collect()
        .await;
    for r in results {
        out.extend(r?);
    }
    Ok(out)
}

async fn run_yandex_lines(lines: &[String], tl: &str) -> Result<Vec<String>, String> {
    let tl_owned = tl.to_string();
    let res: Vec<Result<String, String>> = stream::iter(lines.iter().cloned())
        .map(|l| {
            let t = tl_owned.clone();
            async move { Ok(yandex_single(&l, &t).await?.0) }
        })
        .buffered(8)
        .collect()
        .await;
    res.into_iter().collect()
}

async fn run_deepl_lines(lines: &[String], tl: &str) -> Result<Vec<String>, String> {
    let tl_owned = tl.to_string();
    let res: Vec<Result<String, String>> = stream::iter(lines.iter().cloned())
        .map(|l| {
            let t = tl_owned.clone();
            async move { Ok(deepl_single(&l, &t).await?.0) }
        })
        .buffered(6)
        .collect()
        .await;
    res.into_iter().collect()
}

fn engine_order(engine: FreeEngine) -> &'static [FreeEngine] {
    match engine {
        FreeEngine::Auto => &[
            FreeEngine::Bilibili,
            FreeEngine::Microsoft,
            FreeEngine::Google2,
            FreeEngine::Google,
            FreeEngine::Yandex,
            FreeEngine::Deepl,
        ],
        FreeEngine::Bilibili => &[
            FreeEngine::Bilibili,
            FreeEngine::Microsoft,
            FreeEngine::Google2,
            FreeEngine::Google,
            FreeEngine::Yandex,
        ],
        FreeEngine::Microsoft => &[
            FreeEngine::Microsoft,
            FreeEngine::Bilibili,
            FreeEngine::Google2,
            FreeEngine::Google,
            FreeEngine::Yandex,
        ],
        FreeEngine::Google => &[
            FreeEngine::Google,
            FreeEngine::Bilibili,
            FreeEngine::Microsoft,
            FreeEngine::Google2,
            FreeEngine::Yandex,
        ],
        FreeEngine::Google2 => &[
            FreeEngine::Google2,
            FreeEngine::Bilibili,
            FreeEngine::Microsoft,
            FreeEngine::Google,
            FreeEngine::Yandex,
        ],
        FreeEngine::Yandex => &[
            FreeEngine::Yandex,
            FreeEngine::Bilibili,
            FreeEngine::Microsoft,
            FreeEngine::Google,
        ],
        FreeEngine::Deepl => &[
            FreeEngine::Deepl,
            FreeEngine::Bilibili,
            FreeEngine::Microsoft,
            FreeEngine::Google,
        ],
    }
}

fn cooldown_key(engine: FreeEngine) -> Option<&'static str> {
    match engine {
        FreeEngine::Bilibili => Some("bilibili"),
        FreeEngine::Microsoft => Some("microsoft"),
        FreeEngine::Google2 => Some("google2"),
        FreeEngine::Yandex => Some("yandex"),
        FreeEngine::Deepl => Some("deepl"),
        // 谷歌直连是唯一入口，连续失败后也冷却，避免每一片都再等一遍超时（Sip 原来靠私有中转兜底）。
        FreeEngine::Google | FreeEngine::Auto => Some("google_direct"),
    }
}

/// 返回实际成功的引擎，避免把备选服务的译文标成首选引擎（Sip `translate.rs:860-903`）。
async fn translate_lines_with_source(
    lines: &[String],
    tl: &str,
    engine: FreeEngine,
) -> Result<(Vec<String>, FreeEngine), String> {
    if lines.is_empty() {
        return Ok((vec![], engine));
    }
    let mut last_err: Option<String> = None;
    for (idx, &candidate) in engine_order(engine).iter().enumerate() {
        let explicit = idx == 0 && engine != FreeEngine::Auto;
        if !explicit {
            if let Some(key) = cooldown_key(candidate) {
                if is_endpoint_cooled_down(key) {
                    continue;
                }
            }
        }
        let res = match candidate {
            FreeEngine::Bilibili => run_bilibili_lines(lines, tl).await,
            FreeEngine::Microsoft => run_microsoft_lines(lines, tl).await,
            FreeEngine::Google2 => run_google2_lines(lines, tl).await,
            FreeEngine::Google | FreeEngine::Auto => run_google_lines(lines, tl).await,
            FreeEngine::Yandex => run_yandex_lines(lines, tl).await,
            FreeEngine::Deepl => run_deepl_lines(lines, tl).await,
        };
        match res {
            Ok(v) if v.len() == lines.len() && v.iter().all(|s| !s.trim().is_empty()) => {
                return Ok((v, candidate));
            }
            Ok(v) if v.len() == lines.len() => {
                last_err = Some("翻译返回为空".to_string());
            }
            Ok(_) => last_err = Some("翻译结果数量不匹配".to_string()),
            Err(e) => last_err = Some(e),
        }
    }
    Err(last_err.unwrap_or_else(|| "翻译失败，请检查网络或代理设置".to_string()))
}

/// 单条文本翻译：逐引擎走单个请求入口，保留各自更具体的空返回错误（Sip `translate_single_with_source`）。
async fn translate_single_with_source(
    text: &str,
    tl: &str,
    engine: FreeEngine,
) -> Result<(String, String, FreeEngine), String> {
    let mut last_err: Option<String> = None;
    for (idx, &candidate) in engine_order(engine).iter().enumerate() {
        let explicit = idx == 0 && engine != FreeEngine::Auto;
        if !explicit {
            if let Some(key) = cooldown_key(candidate) {
                if is_endpoint_cooled_down(key) {
                    continue;
                }
            }
        }
        let res = match candidate {
            FreeEngine::Bilibili => run_bilibili_lines(&[text.to_string()], tl)
                .await
                .and_then(|mut lines| {
                    lines
                        .pop()
                        .map(|t| (t, String::new()))
                        .ok_or_else(|| "B 站免费翻译没有返回内容".to_string())
                }),
            FreeEngine::Microsoft => microsoft_batch(&[text.to_string()], tl)
                .await
                .and_then(|mut v| v.pop().ok_or_else(|| "微软翻译空返回".to_string())),
            FreeEngine::Google2 => google2_batch(&[text.to_string()], tl)
                .await
                .and_then(|mut v| v.pop().ok_or_else(|| "Google2 空返回".to_string())),
            FreeEngine::Google | FreeEngine::Auto => google_direct(text, tl).await,
            FreeEngine::Yandex => yandex_single(text, tl).await,
            FreeEngine::Deepl => deepl_single(text, tl).await,
        };
        match res {
            Ok((t, det)) if !t.trim().is_empty() => {
                return Ok((t.trim().to_string(), det, candidate));
            }
            Ok(_) => last_err = Some("翻译返回为空".to_string()),
            Err(e) => last_err = Some(e),
        }
    }
    Err(last_err.unwrap_or_else(|| "翻译失败，请检查网络或代理设置".to_string()))
}

#[derive(Serialize)]
pub struct FreeTranslateResult {
    pub translations: Vec<String>,
    pub engine: String,
}

/// 免费翻译入口（PLAN §126）：`engine` 留空 / `auto` 走完整回退链；显式引擎优先。
/// 前端只在「AI 设置 → 翻译引擎」选了免费引擎时才调用本命令。
#[tauri::command]
pub async fn free_translate(
    texts: Vec<String>,
    target: String,
    engine: Option<String>,
) -> Result<FreeTranslateResult, String> {
    let wanted = FreeEngine::parse(engine.as_deref().unwrap_or("auto"));
    let target = target.trim();
    if target.is_empty() {
        return Err("缺少翻译目标语言".to_string());
    }
    if texts.is_empty() {
        return Ok(FreeTranslateResult {
            translations: vec![],
            engine: wanted.id().to_string(),
        });
    }
    let (translations, used) = if texts.len() == 1 {
        let (text, _detected, used) = translate_single_with_source(&texts[0], target, wanted).await?;
        (vec![text], used)
    } else {
        translate_lines_with_source(&texts, target, wanted).await?
    };
    Ok(FreeTranslateResult {
        translations,
        engine: used.id().to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn long_paragraphs_preserve_all_characters_and_fail_as_one_unit() {
        let source = ["前文".into(), "あ🪶文".repeat(2_003), "末段".into()];
        let split = LineParts::new(&source, 2_400);
        assert_eq!(split.texts.concat(), source.concat());
        assert!(split.texts.iter().all(|text| text.chars().count() <= 2_400));
        assert_eq!(
            split.complete(split.texts.clone(), "zh-CN").unwrap(),
            source
        );
        let mut out: Vec<_> = split.texts.iter().cloned().map(Some).collect();
        out[2] = None;
        assert_eq!(
            split.restore(&out, "zh-CN"),
            [Some("前文".into()), None, Some("末段".into())]
        );
    }

    #[test]
    fn breaks_between_sentences_and_restores_blank_subtitle_positions() {
        let src = [
            "".into(),
            "The river flows. We walk.".into(),
            "".into(),
            "End".into(),
        ];
        let split = LineParts::new(&src, 20);
        assert_eq!(split.texts, ["The river flows.", "We walk.", "End"]);
        assert_eq!(split.complete(split.texts.clone(), "en").unwrap(), src);
        assert!(split.complete(vec!["河流".into()], "zh").is_err());
    }

    #[test]
    fn balances_small_unbroken_tails_and_rejects_empty_translations() {
        let split = LineParts::new(&["海".repeat(701)], 700);
        assert_eq!(split.texts[0].chars().count(), 350);
        assert_eq!(split.texts[1].chars().count(), 351);
        assert!(split
            .complete(vec!["首段".into(), "  ".into()], "zh")
            .is_err());
    }

    #[test]
    fn dense_subtitle_batches_respect_both_limits_and_keep_order() {
        let lines = (0..120)
            .map(|i| format!("第{i}句{}", "海".repeat(i % 33)))
            .collect::<Vec<_>>();
        let groups = request_groups(&lines, 10, 180);
        assert!(groups.iter().all(|g| g.len() <= 10
            && g.iter().map(|s| s.chars().count()).sum::<usize>() <= 180));
        assert_eq!(groups.concat(), lines);
    }

    #[test]
    fn chunking() {
        let lines: Vec<String> = (0..10).map(|i| format!("line number {i}")).collect();
        let c = chunks(&lines, 40);
        assert!(c.len() > 1);
        assert_eq!(c.iter().map(Vec::len).sum::<usize>(), 10);
        let long = vec!["海".repeat(901), "尾段".into()];
        assert_eq!(chunks(&long, 300).concat(), long);
    }

    #[test]
    fn anchored_parsing_recovers_merged_and_cjk_brackets() {
        let merged = "[0] 第一句\n而且换行了 【 1 】 第二句 [2] 第三句";
        let got = parse_anchored(merged, 3).expect("should parse all 3 anchors");
        assert_eq!(got, vec!["第一句 而且换行了", "第二句", "第三句"]);
        assert!(parse_anchored("[0] only one", 2).is_none());
    }

    #[test]
    fn engine_parsing_supports_all_free_engines() {
        assert_eq!(FreeEngine::parse("bilibili"), FreeEngine::Bilibili);
        assert_eq!(FreeEngine::parse("bili"), FreeEngine::Bilibili);
        assert_eq!(FreeEngine::parse("index-translate"), FreeEngine::Bilibili);
        assert_eq!(FreeEngine::parse("microsoft"), FreeEngine::Microsoft);
        assert_eq!(FreeEngine::parse("bing"), FreeEngine::Microsoft);
        assert_eq!(FreeEngine::parse("google2"), FreeEngine::Google2);
        assert_eq!(FreeEngine::parse("google"), FreeEngine::Google);
        assert_eq!(FreeEngine::parse("yandex"), FreeEngine::Yandex);
        assert_eq!(FreeEngine::parse("deepl"), FreeEngine::Deepl);
        assert_eq!(FreeEngine::parse("auto"), FreeEngine::Auto);
        assert_eq!(FreeEngine::parse("unknown"), FreeEngine::Auto);
        assert_eq!(engine_order(FreeEngine::Auto)[0], FreeEngine::Bilibili);
        assert_eq!(engine_order(FreeEngine::Deepl), &[FreeEngine::Deepl, FreeEngine::Bilibili, FreeEngine::Microsoft, FreeEngine::Google]);
        let parsed = parse_bilibili_translations_json(
            "```json\n{\"translations\": [\"松鼠会做而大语言模型不会的事\"]}\n```",
            1,
        )
        .expect("should parse fenced json");
        assert_eq!(parsed, vec!["松鼠会做而大语言模型不会的事"]);
        assert!(parse_bilibili_translations_json("{\"translations\": [\"a\", \"\"]}", 2).is_none());
        let k = google2_key();
        assert_eq!(k.len(), 39);
        assert!(k.as_bytes().starts_with(&[0x41, 0x49, 0x7a, 0x61]));
    }

    #[test]
    fn cooldown_marks_skips_and_clears() {
        let key = "test_free_translate_cooldown";
        clear_endpoint_cooldown(key);
        assert!(!is_endpoint_cooled_down(key));
        mark_endpoint_failed(key);
        assert!(is_endpoint_cooled_down(key));
        clear_endpoint_cooldown(key);
        assert!(!is_endpoint_cooled_down(key));
        assert_eq!(cooldown_key(FreeEngine::Google), Some("google_direct"));
        assert_eq!(cooldown_key(FreeEngine::Bilibili), Some("bilibili"));
    }

    #[test]
    fn language_maps_match_sip() {
        assert_eq!(map_microsoft_lang("zh-CN"), "zh-Hans");
        assert_eq!(map_microsoft_lang("zh-TW"), "zh-Hant");
        assert_eq!(map_microsoft_lang("en"), "en");
        assert_eq!(map_yandex_lang("zh-CN"), "zh");
        assert_eq!(map_yandex_lang("en"), "en");
        assert_eq!(map_yandex_lang("ja"), "ja");
        assert_eq!(bilibili_target_label("zh-CN"), "简体中文");
        assert_eq!(bilibili_target_label("en"), "英文");
        assert_eq!(bilibili_target_label("ja"), "日文");
        assert_eq!(bilibili_target_label("ko"), "韩文");
        assert_eq!(bilibili_target_label("de"), "德文");
    }
}
