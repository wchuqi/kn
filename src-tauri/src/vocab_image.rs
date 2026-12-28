//! 摸鱼背单词的单词配图（PLAN §120）。
//!
//! - 按单词、中文释义与当前例句/使用场景拼一段英文提示词（预置库的每个例句另带一份人工/离线设计的
//!   场景简述 `scene_brief`，见 PLAN §134），调用 OpenAI 兼容的 `/images/generations`
//!   （默认 image2.5 flash：`xiadeng-image-1`，接口最小尺寸 `1*1`），把返回的图片缩成
//!   256×256 JPEG 小图只缓存在本机 `vocab/images/`。
//! - **一个单词对应一张图**：`vocab/images/index.json` 单独存「归一化单词 → 图片文件」的
//!   对应关系，不区分词本、也不因释义不同重复生成；「换一张」才会替换该单词的图。
//! - 提示词带版本号（`PROMPT_VERSION`）：旧版只按释义生成的图不再命中缓存，会自动按
//!   「释义 + 例句 + 场景」重生成。
//! - 生图 Key 单独存在 `vocab/image.json`（不进 `state.json`、不进笔记库、不进 Git）；
//!   也支持环境变量 `KN_VOCAB_IMAGE_KEY` 覆盖（验收/自动化用）。
//! - 只有「生成配图」这一步会访问用户配置的生图接口；学习、进度、例句仍然完全离线。

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use base64::Engine as _;
use serde::{Deserialize, Serialize};

use crate::ai::{self, AiCancel, AiConfig, ImageRequest};
use crate::vocab;

/// 默认生图接口（image2.5 flash）。可在词本管理里改。
pub const DEFAULT_IMAGE_BASE_URL: &str = "https://ai01.teleapi.top/draw-api/v1";
pub const DEFAULT_IMAGE_MODEL: &str = "xiadeng-image-1";
/// 接口支持的最小尺寸（`1*1` → 1024×1024）；落盘前再缩成 256×256 JPEG。
pub const DEFAULT_IMAGE_SIZE: &str = "1*1";

/// 落盘缩略图边长与 JPEG 质量：卡面只显示 150×150，256×256 足够清晰，一张十几 KB。
const THUMB_SIZE: u32 = 256;
const THUMB_QUALITY: u8 = 78;
const IMAGE_MAX_BYTES: usize = 20 * 1024 * 1024;
const INDEX_FILE: &str = "index.json";
const KEY_FILE: &str = "image.json";
/// 提示词版本：旧版只按释义 / 只按例句生成的图不再命中缓存，会自动重生成。
/// v3-sense：释义 + 义项（sense）+ 例句 + 场景（在线回退生图没有逐图场景简述，仍用通用模板，
/// 所以版本保持 v3-sense；预置配图库的 v5-scene 版本号在 `tools/gen-vocab-images.py` 与
/// `vocab_preset.rs` 里各自独立）。
const PROMPT_VERSION: &str = "v3-sense";
static IMAGE_LOCK: Mutex<()> = Mutex::new(());

/// `index.json` 的值：一个单词对应一张图，记录文件名、生成时的释义、例句、场景、
/// 提示词版本与时间。
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
struct ImageEntry {
    file: String,
    #[serde(default)]
    meaning: String,
    #[serde(default)]
    example: String,
    #[serde(default)]
    scene: String,
    #[serde(default)]
    sense: String,
    #[serde(default)]
    prompt_version: String,
    #[serde(default)]
    created_at: i64,
}

pub fn default_image_base_url() -> String {
    DEFAULT_IMAGE_BASE_URL.to_string()
}

pub fn default_image_model() -> String {
    DEFAULT_IMAGE_MODEL.to_string()
}

pub fn default_image_size() -> String {
    DEFAULT_IMAGE_SIZE.to_string()
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct VocabImage {
    /// 本机图片绝对路径（前端用 convertFileSrc 显示）。
    pub path: String,
    /// 是否直接命中本地缓存（没有发请求）。
    pub cached: bool,
    pub word: String,
    pub meaning: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ImageConfig {
    pub base_url: String,
    pub model: String,
    pub size: String,
    pub auto: bool,
    pub has_key: bool,
}

/* ───────────────────────── Key 文件（只在本机配置目录） ───────────────────────── */

fn key_path() -> Result<PathBuf, String> {
    Ok(vocab::state_dir()?.join(KEY_FILE))
}

fn read_key_from(path: &Path) -> String {
    let Ok(raw) = fs::read_to_string(path) else {
        return String::new();
    };
    if let Ok(value) = serde_json::from_str::<serde_json::Value>(&raw) {
        if let Some(key) = value.get("apiKey").and_then(|v| v.as_str()) {
            return key.trim().to_string();
        }
    }
    raw.trim().to_string()
}

fn write_key_to(path: &Path, key: &str) -> Result<(), String> {
    let key = key.trim();
    if key.is_empty() {
        return match fs::remove_file(path) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(format!("删除生图密钥失败：{error}")),
        };
    }
    let json = serde_json::to_string_pretty(&serde_json::json!({ "apiKey": key }))
        .map_err(|e| format!("无法编码生图密钥：{e}"))?;
    fs::write(path, json).map_err(|e| format!("保存生图密钥失败：{e}"))
}

fn resolve_key() -> Result<String, String> {
    if let Ok(key) = std::env::var("KN_VOCAB_IMAGE_KEY") {
        let key = key.trim().to_string();
        if !key.is_empty() {
            return Ok(key);
        }
    }
    Ok(read_key_from(&key_path()?))
}

#[tauri::command]
pub fn vocab_image_key_get() -> Result<String, String> {
    Ok(read_key_from(&key_path()?))
}

#[tauri::command]
pub fn vocab_image_key_set(key: String) -> Result<(), String> {
    write_key_to(&key_path()?, &key)
}

#[tauri::command]
pub fn vocab_image_config() -> Result<ImageConfig, String> {
    let settings = vocab::read_state_raw().settings;
    let has_key = !resolve_key().unwrap_or_default().trim().is_empty();
    Ok(ImageConfig {
        base_url: settings.image_base_url,
        model: settings.image_model,
        size: settings.image_size,
        auto: settings.image_auto,
        has_key,
    })
}

/* ───────────────────────── 提示词与缓存 ───────────────────────── */

/// 把例句库里的中文场景名换成英文提示，帮生图模型抓住使用语境；不认识的场景原样带上。
fn scene_hint(scene: &str) -> String {
    let scene = scene.trim();
    if scene.is_empty() {
        return String::new();
    }
    let mapped = match scene {
        "日常" => "everyday life",
        "名言" => "a famous quotation",
        "词典例句" => "a dictionary example",
        "新闻" => "news",
        "交际" => "social communication",
        "习语" => "an idiom",
        "数量" => "quantity",
        "天气" => "weather",
        "体育" => "sports",
        "谚语" => "a proverb",
        "家庭" => "family life",
        "科普" => "popular science",
        "科学" => "science",
        "影视台词" => "a movie or TV dialogue",
        "对话" => "a dialogue / conversation",
        "科技" => "technology",
        "饮食" => "food and drink",
        "健康" => "health",
        "时间" => "time",
        "爱情" => "romance",
        "音乐" => "music",
        "校园" => "campus / school life",
        "旅行" => "travel",
        "口语" => "spoken English",
        "交通" => "transport",
        "幽默" => "humor",
        "节日" => "a festival",
        "购物" => "shopping",
        "工作" => "work",
        "动物" => "animals",
        "问路" => "asking for directions",
        "宗教" => "religion",
        "年龄" => "age",
        "金钱" => "money",
        "艺术" => "art",
        "政治" => "politics",
        "电话" => "a phone call",
        "自然" => "nature",
        "战争" => "war",
        "教育" => "education",
        "影视" => "film and television",
        "俚语" => "slang",
        "正式" => "a formal setting",
        "法律" => "law",
        "商务" => "business",
        "颜色" => "colors",
        "历史" => "history",
        "文学" => "literature",
        "书籍" => "books",
        "环境" => "the environment",
        other => other,
    };
    mapped.to_string()
}

/// 场景简述的最大长度：一条简述 50–95 个英文词（约 300–650 字符），900 足够且防止提示词无限膨胀。
const SCENE_BRIEF_MAX_CHARS: usize = 900;

/// 句末补不补句点：已经有句末标点（含引号）就不再追加。
fn sentence_end(sentence: &str) -> &'static str {
    if sentence.ends_with('.') || sentence.ends_with('!') || sentence.ends_with('?') || sentence.ends_with('"') {
        ""
    } else {
        "."
    }
}

/// 按单词、中文释义、义项与当前例句/场景拼提示词：要具体、生动、像闪卡配图，
/// 并明确不要文字/水印。没有例句时退回只按释义/义项生成。
///
/// `scene_brief` 是每个例句单独设计的场景简述（预置配图库的每张图各有一份）：有简述时以它作为
/// 画面主体，单词/释义/义项/例句只作补充，不再套「Draw the concrete situation described by this
/// example sentence…」那套通用模板；没有简述（自定义词条的在线生图回退）时才走通用模板。
pub fn build_prompt(
    word: &str,
    meaning: &str,
    example: Option<&str>,
    scene: Option<&str>,
    sense: Option<&str>,
    scene_brief: Option<&str>,
) -> String {
    let word = word.trim();
    let meaning: String = meaning.split_whitespace().collect::<Vec<_>>().join(" ");
    let meaning: String = meaning.chars().take(240).collect();
    let meaning = if meaning.is_empty() {
        format!("the word \"{word}\" itself")
    } else {
        meaning
    };
    let example: String = example
        .unwrap_or("")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let example: String = example.chars().take(220).collect();
    let sense: String = sense
        .unwrap_or("")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let sense: String = sense.chars().take(120).collect();
    let scene = scene_hint(scene.unwrap_or(""));
    let scene: String = scene.chars().take(60).collect();
    let sense_part = if sense.is_empty() {
        String::new()
    } else {
        format!(" Sense: {sense}.")
    };
    let brief: String = scene_brief
        .unwrap_or("")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let brief: String = brief.chars().take(SCENE_BRIEF_MAX_CHARS).collect();
    if !brief.is_empty() {
        // 每个例句单独设计的画面：直述要画什么，不用「比喻 / 闪卡 / 教育插图」这类抽象模板词。
        let example_part = if example.is_empty() {
            String::new()
        } else {
            format!(" Example sentence: {example}{}", sentence_end(&example))
        };
        return format!(
            "A bright, clear illustration for the English word \"{word}\" in a square picture. The word here means: {meaning}.{sense_part}{example_part} Scene to draw — {brief} Style: colorful digital illustration, clean shapes, expressive faces, the main subjects fill the square frame, soft natural lighting. Strictly no text, no letters, no numbers, no logos, no captions, no speech bubbles, no watermark."
        );
    }
    if example.is_empty() {
        return format!(
            "A vivid, memorable educational illustration for the English word \"{word}\". Meaning: {meaning}.{sense_part} Show a single clear, concrete scene that directly depicts this meaning in an obvious and memorable way, like a flashcard picture. Bright colors, simple composition, strong visual metaphor, no text, no letters, no watermark."
        );
    }
    let scene_part = if scene.is_empty() {
        String::new()
    } else {
        format!(" Usage scene: {scene}.")
    };
    let example_end = sentence_end(&example);
    format!(
        "A vivid, memorable educational illustration for the English word \"{word}\". Meaning: {meaning}.{sense_part} Real-life example sentence: {example}{example_end}{scene_part} Draw the concrete situation described by this example sentence — the people, actions, objects and setting that make the word's usage in this scene obvious and memorable, like a flashcard picture. Bright colors, simple composition, strong visual metaphor, no text, no letters, no watermark."
    )
}

fn fnv1a64(parts: &[&str]) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for part in parts {
        for byte in part.as_bytes() {
            hash ^= u64::from(*byte);
            hash = hash.wrapping_mul(0x100000001b3);
        }
        hash ^= 0xff;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

/// 单词的归一化键：小写、去首尾空白、内部空白压成一个空格；与词本、释义无关。
fn word_key(word: &str) -> String {
    word.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

fn images_dir() -> Result<PathBuf, String> {
    let dir = vocab::state_dir()?.join("images");
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建配图目录 {}: {e}", dir.display()))?;
    Ok(dir)
}

fn read_index(dir: &Path) -> HashMap<String, ImageEntry> {
    let Ok(raw) = fs::read_to_string(dir.join(INDEX_FILE)) else {
        return HashMap::new();
    };
    let Ok(value) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return HashMap::new();
    };
    let mut index = HashMap::new();
    if let Some(map) = value.as_object() {
        for (key, val) in map {
            // 旧版索引是「哈希 → 文件名」的字符串，没有单词对应关系，直接忽略。
            if let Ok(entry) = serde_json::from_value::<ImageEntry>(val.clone()) {
                if !entry.file.is_empty() {
                    index.insert(key.clone(), entry);
                }
            }
        }
    }
    index
}

fn write_index(dir: &Path, index: &HashMap<String, ImageEntry>) -> Result<(), String> {
    let json = serde_json::to_string(index).map_err(|e| format!("无法编码配图索引：{e}"))?;
    fs::write(dir.join(INDEX_FILE), json).map_err(|e| format!("写入配图索引失败：{e}"))
}

fn cached_path(dir: &Path, key: &str) -> Option<PathBuf> {
    let index = read_index(dir);
    let entry = index.get(key)?;
    // 旧版提示词（只按释义）生成的图不再命中，自动按新提示词重生成。
    if entry.prompt_version != PROMPT_VERSION {
        return None;
    }
    let path = dir.join(&entry.file);
    if path.is_file() {
        Some(path)
    } else {
        None
    }
}

/// 把接口返回的原图（最小 `1*1` 也是 1024×1024）缩成 256×256 的 JPEG 小图：
/// 卡面只显示 150×150，一张十几 KB，一万张也就一两百 MB。
fn shrink_image(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let img = image::load_from_memory(bytes)
        .map_err(|e| format!("生图接口返回的图片无法解码：{e}"))?;
    let thumb = img.resize_to_fill(THUMB_SIZE, THUMB_SIZE, image::imageops::FilterType::Lanczos3);
    let mut out = Vec::new();
    let mut cursor = std::io::Cursor::new(&mut out);
    let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut cursor, THUMB_QUALITY);
    encoder
        .encode_image(&thumb)
        .map_err(|e| format!("压缩配图失败：{e}"))?;
    Ok(out)
}

fn image_ext(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() >= 3 && bytes[0] == 0xff && bytes[1] == 0xd8 && bytes[2] == 0xff {
        Some("jpg")
    } else if bytes.len() >= 8 && &bytes[..8] == b"\x89PNG\r\n\x1a\n" {
        Some("png")
    } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("webp")
    } else if bytes.len() >= 6 && (&bytes[..6] == b"GIF87a" || &bytes[..6] == b"GIF89a") {
        Some("gif")
    } else {
        None
    }
}

fn decode_b64_payload(raw: &str) -> Result<Vec<u8>, String> {
    let raw = raw.trim();
    let raw = raw
        .strip_prefix("data:")
        .and_then(|rest| rest.split_once(',').map(|(_, b)| b))
        .unwrap_or(raw);
    base64::engine::general_purpose::STANDARD
        .decode(raw)
        .map_err(|e| format!("生图接口返回的图片编码无法解析：{e}"))
}

async fn generate_image(
    word: &str,
    meaning: &str,
    example: Option<&str>,
    scene: Option<&str>,
    sense: Option<&str>,
    scene_brief: Option<&str>,
    settings: &vocab::VocabSettings,
    key: &str,
) -> Result<Vec<u8>, String> {
    let request = ImageRequest {
        config: AiConfig {
            base_url: settings.image_base_url.clone(),
            api_key: key.to_string(),
        },
        model: settings.image_model.clone(),
        prompt: build_prompt(word, meaning, example, scene, sense, scene_brief),
        size: Some(settings.image_size.clone()),
    };
    let result = ai::image(request, &AiCancel::default()).await?;
    let bytes = if !result.b64.trim().is_empty() {
        decode_b64_payload(&result.b64)?
    } else if let Some(url) = result.url.as_deref() {
        ai::ai_download(url.to_string()).await?
    } else {
        return Err("生图接口没有返回图片".into());
    };
    if bytes.len() > IMAGE_MAX_BYTES {
        return Err(format!(
            "图片太大（{:.1} MB），上限 20 MB",
            bytes.len() as f64 / 1_048_576.0
        ));
    }
    if image_ext(&bytes).is_none() {
        return Err("生图接口返回的不是图片（JPEG / PNG / WebP / GIF）".into());
    }
    Ok(bytes)
}

/// 取一个单词的记忆配图：命中本机缓存直接返回；否则按当前设置调用生图接口并落盘。
/// `force = true` 时忽略缓存，重新生成一张（「换一张」）。
#[tauri::command]
pub async fn vocab_image(
    word: String,
    meaning: String,
    example: Option<String>,
    scene: Option<String>,
    sense: Option<String>,
    force: Option<bool>,
) -> Result<VocabImage, String> {
    let force = force.unwrap_or(false);
    let settings = vocab::read_state_raw().settings;
    let key = word_key(&word);
    let dir = images_dir()?;
    if !force {
        if let Some(path) = cached_path(&dir, &key) {
            return Ok(VocabImage {
                path: path.to_string_lossy().into_owned(),
                cached: true,
                word,
                meaning,
            });
        }
    }
    let api_key = resolve_key()?;
    if api_key.trim().is_empty() {
        return Err("还没配置生图密钥：在词本管理里填上生图接口的 Key".into());
    }
    if settings.image_base_url.trim().is_empty() {
        return Err("还没填生图接口地址".into());
    }
    if settings.image_model.trim().is_empty() {
        return Err("还没填生图模型名".into());
    }
    let example_text = example.as_deref().unwrap_or("").trim().to_string();
    let scene_text = scene.as_deref().unwrap_or("").trim().to_string();
    let sense_text = sense.as_deref().unwrap_or("").trim().to_string();
    let scene_brief = None;
    let raw = generate_image(
        &word,
        &meaning,
        example.as_deref(),
        scene.as_deref(),
        sense.as_deref(),
        scene_brief,
        &settings,
        &api_key,
    )
    .await?;
    let bytes = shrink_image(&raw)?;
    let path = {
        let _guard = IMAGE_LOCK.lock().map_err(|_| "配图锁不可用".to_string())?;
        let dir = images_dir()?;
        let mut index = read_index(&dir);
        let now = vocab::now_ms();
        let file_name = format!("{:016x}-{now}.jpg", fnv1a64(&[&key]));
        let path = dir.join(&file_name);
        fs::write(&path, &bytes).map_err(|e| format!("保存配图失败：{e}"))?;
        let entry = ImageEntry {
            file: file_name,
            meaning: meaning.trim().to_string(),
            example: example_text,
            scene: scene_text,
            sense: sense_text,
            prompt_version: PROMPT_VERSION.to_string(),
            created_at: now,
        };
        if let Some(old) = index.insert(key.clone(), entry) {
            let _ = fs::remove_file(dir.join(old.file));
        }
        write_index(&dir, &index)?;
        path
    };
    Ok(VocabImage {
        path: path.to_string_lossy().into_owned(),
        cached: false,
        word,
        meaning,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("kn-vocab-image-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn prompt_mentions_word_meaning_and_no_text() {
        let prompt = build_prompt("attend", "出席；参加；到场", None, None, None, None);
        assert!(prompt.contains("\"attend\""));
        assert!(prompt.contains("出席；参加；到场"));
        assert!(prompt.contains("no text"));
        assert!(prompt.contains("no watermark"));
        assert!(!prompt.contains("Real-life example sentence"));
        // 释义太长时截断，避免提示词无限膨胀。
        let long = "很长的释义".repeat(100);
        let prompt = build_prompt("word", &long, None, None, None, None);
        assert!(prompt.chars().count() < 700);
        assert!(prompt.matches("很长的释义").count() <= 48);
    }

    #[test]
    fn prompt_uses_example_and_scene_to_describe_the_situation() {
        let example = "\"Why are you going to Japan?\" \"To attend a conference in Tokyo.\"";
        let prompt = build_prompt("attend", "出席；参加；到场", Some(example), Some("对话"), Some("v. 参加, 出席"), None);
        assert!(prompt.contains("\"attend\""));
        assert!(prompt.contains("出席；参加；到场"));
        assert!(prompt.contains("To attend a conference in Tokyo."));
        assert!(prompt.contains("Usage scene: a dialogue / conversation."));
        assert!(prompt.contains("Sense: v. 参加, 出席."));
        assert!(prompt.contains("Draw the concrete situation described by this example sentence"));
        assert!(prompt.contains("no text"));
        assert!(prompt.contains("no watermark"));
        // 电影台词场景与作者/作品名由例句本身带出。
        let movie = "Louis, I think this is the beginning of a beautiful friendship.";
        let prompt = build_prompt("beginning", "开始", Some(movie), Some("影视台词"), None, None);
        assert!(prompt.contains("a movie or TV dialogue"));
        assert!(prompt.contains("beautiful friendship"));
        // 例句太长时截断，避免提示词无限膨胀。
        let long = "word ".repeat(200);
        let prompt = build_prompt("word", "释义", Some(&long), Some("日常"), None, None);
        assert!(prompt.chars().count() < 900);
        assert!(prompt.matches("word ").count() <= 46);
    }

    #[test]
    fn prompt_uses_scene_brief_for_this_example_instead_of_generic_template() {
        let example = "It was raining, but we went out anyway.";
        let brief = "Two friends walk down a rain-soaked street, sharing one small red umbrella. The woman on the left wears a bright yellow raincoat and steps firmly forward with a determined smile, while her companion shrugs with an open palm; puddles splash under their boots and a grey sky hangs over the storefronts. Medium shot, warm light from a café window.";
        let prompt = build_prompt("anyway", "adv. 无论如何，至少", Some(example), Some("词典例句"), Some("adv. 无论如何, 不管怎样"), Some(brief));
        assert!(prompt.contains("\"anyway\""));
        assert!(prompt.contains("Scene to draw — Two friends walk down a rain-soaked street"));
        assert!(prompt.contains("It was raining, but we went out anyway."));
        assert!(prompt.contains("Sense: adv. 无论如何, 不管怎样."));
        assert!(prompt.contains("no text"));
        assert!(prompt.contains("no watermark"));
        // 有场景简述时不再套通用模板。
        assert!(!prompt.contains("Draw the concrete situation described by this example sentence"));
        assert!(!prompt.contains("Real-life example sentence"));
        assert!(!prompt.contains("strong visual metaphor"));
        // 空白简述视同没有：退回通用模板。
        let fallback = build_prompt("anyway", "adv. 无论如何，至少", Some(example), Some("词典例句"), Some("adv. 无论如何, 不管怎样"), Some("   "));
        assert!(fallback.contains("Draw the concrete situation described by this example sentence"));
        // 超长简述截断，提示词保持有界。
        let huge = "rainy street ".repeat(200);
        let prompt = build_prompt("anyway", "释义", Some(example), Some("日常"), None, Some(&huge));
        assert!(prompt.chars().count() < 1500);
    }

    #[test]
    fn scene_hint_maps_common_scenes_and_keeps_unknown() {
        assert_eq!(scene_hint("对话"), "a dialogue / conversation");
        assert_eq!(scene_hint("影视台词"), "a movie or TV dialogue");
        assert_eq!(scene_hint("日常"), "everyday life");
        assert_eq!(scene_hint("自定义场景"), "自定义场景");
        assert_eq!(scene_hint("  "), "");
    }

    #[test]
    fn word_key_is_case_and_space_insensitive_and_ignores_book() {
        assert_eq!(word_key("Attend"), "attend");
        assert_eq!(word_key("  attend  "), "attend");
        assert_eq!(word_key("Quantum   Mechanics"), "quantum mechanics");
        // 同一个单词不管来自哪本词本、释义是什么，键都一样：一个单词只对应一张图。
        assert_eq!(word_key("attend"), word_key("ATTEND"));
    }

    #[test]
    fn image_ext_detects_common_formats() {
        assert_eq!(image_ext(&[0xff, 0xd8, 0xff, 0xe0]), Some("jpg"));
        assert_eq!(image_ext(b"\x89PNG\r\n\x1a\nrest"), Some("png"));
        assert_eq!(image_ext(b"RIFF1234WEBP"), Some("webp"));
        assert_eq!(image_ext(b"GIF89a"), Some("gif"));
        assert_eq!(image_ext(b"not an image"), None);
    }

    #[test]
    fn index_roundtrip_and_cached_path() {
        let dir = temp_dir("index");
        let mut index = HashMap::new();
        index.insert(
            "attend".to_string(),
            ImageEntry {
                file: "abc-1.jpg".to_string(),
                meaning: "出席".to_string(),
                example: "To attend a conference.".to_string(),
                scene: "对话".to_string(),
                sense: "v. 参加, 出席".to_string(),
                prompt_version: PROMPT_VERSION.to_string(),
                created_at: 1,
            },
        );
        write_index(&dir, &index).unwrap();
        assert!(cached_path(&dir, "attend").is_none(), "文件还没写，不算命中");
        fs::write(dir.join("abc-1.jpg"), b"x").unwrap();
        assert_eq!(cached_path(&dir, "attend"), Some(dir.join("abc-1.jpg")));
        assert_eq!(cached_path(&dir, "missing"), None);
        // 预置配图库 v5-scene 生成的图不进这个索引；这里的 PROMPT_VERSION 只管在线回退生图。
        assert_eq!(PROMPT_VERSION, "v3-sense");
        // 旧版只按释义生成的图（没有当前提示词版本）不再命中，会自动重生成。
        let mut old = index.clone();
        old.get_mut("attend").unwrap().prompt_version = "v1".to_string();
        write_index(&dir, &old).unwrap();
        assert_eq!(cached_path(&dir, "attend"), None);
        write_index(&dir, &index).unwrap();
        // 旧版字符串索引被忽略，不会误当成单词映射。
        fs::write(dir.join(INDEX_FILE), r#"{"deadbeef":"deadbeef-1.jpg"}"#).unwrap();
        assert_eq!(cached_path(&dir, "deadbeef"), None);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn shrink_image_makes_small_square_jpeg() {
        let mut big = image::RgbImage::new(1024, 1024);
        for (x, y, px) in big.enumerate_pixels_mut() {
            *px = image::Rgb([(x % 256) as u8, (y % 256) as u8, 120]);
        }
        let mut raw = Vec::new();
        image::DynamicImage::ImageRgb8(big)
            .write_to(&mut std::io::Cursor::new(&mut raw), image::ImageFormat::Png)
            .unwrap();
        let small = shrink_image(&raw).unwrap();
        assert_eq!(image_ext(&small), Some("jpg"));
        let decoded = image::load_from_memory(&small).unwrap();
        assert_eq!((decoded.width(), decoded.height()), (THUMB_SIZE, THUMB_SIZE));
        assert!(small.len() < 40_000, "缩略图应只有十几 KB，实际 {} 字节", small.len());
    }

    #[test]
    fn key_file_roundtrip_and_empty_removes() {
        let dir = temp_dir("key");
        let path = dir.join(KEY_FILE);
        assert_eq!(read_key_from(&path), "");
        write_key_to(&path, "  sk-test-123  ").unwrap();
        assert_eq!(read_key_from(&path), "sk-test-123");
        write_key_to(&path, "").unwrap();
        assert!(!path.exists());
        assert_eq!(read_key_from(&path), "");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn settings_defaults_point_to_image25_flash_and_old_state_gets_defaults() {
        let settings = vocab::VocabSettings::default();
        assert_eq!(settings.image_base_url, DEFAULT_IMAGE_BASE_URL);
        assert_eq!(settings.image_model, DEFAULT_IMAGE_MODEL);
        assert_eq!(settings.image_size, DEFAULT_IMAGE_SIZE);
        assert!(settings.image_auto);
        // 旧版 state.json 没有配图字段时，反序列化仍拿到默认值。
        let old: vocab::VocabSettings =
            serde_json::from_str(r#"{"dailyNew":5,"targetRetention":0.85}"#).unwrap();
        assert_eq!(old.daily_new, 5);
        assert_eq!(old.image_base_url, DEFAULT_IMAGE_BASE_URL);
        assert_eq!(old.image_model, DEFAULT_IMAGE_MODEL);
        assert_eq!(old.image_size, DEFAULT_IMAGE_SIZE);
        assert!(old.image_auto);
    }

    #[test]
    fn decode_b64_payload_accepts_plain_and_data_url() {
        let bytes = decode_b64_payload("aGVsbG8=").unwrap();
        assert_eq!(bytes, b"hello");
        let bytes = decode_b64_payload("data:image/png;base64,aGVsbG8=").unwrap();
        assert_eq!(bytes, b"hello");
        assert!(decode_b64_payload("!!!").is_err());
    }
}
