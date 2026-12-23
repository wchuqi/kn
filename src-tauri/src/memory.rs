//! 记忆曲线与复习：FSRS-6 模型、SQLite 存储、Tauri 命令。
//!
//! - 每篇笔记是一条记忆状态（稳定性 S、难度 D、上次接触时间、下次到期时间），
//!   存在 `<库>/.kn/memory.db`。
//! - 每次接触写一条事件（创建 / 编辑 / 显式复习），状态按 FSRS-6 的公式推进；
//!   到期日是保留率降到目标保留率的那一天。
//! - [`MemoryState`] 是交给 Tauri 托管的状态；模型和存储都不依赖 Tauri，单元测试直接调用。

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, UNIX_EPOCH};

use rusqlite::{params, Connection, ErrorCode, OptionalExtension};
use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, State};

use crate::index::{rel_from, walk_markdown};
use crate::{is_hidden, is_markdown, mtime_ms};

const DAY_MS: i64 = 86_400_000;
/// 数据变了就通知前端的事件名。
const MEMORY_CHANGED_EVENT: &str = "memory-changed";
const DB_FILE: &str = "memory.db";
const BACKUP_DIR: &str = "backups";
/// 还没打开任何库时命令的报错。
const NOT_OPEN: &str = "尚未打开记忆库";
/// 回溯时每批处理多少个文件（批内加锁，批间放锁）。
const BACKFILL_BATCH: usize = 500;
/// 回溯时超过这个大小的文件不读内容。
const MAX_BACKFILL_READ_BYTES: u64 = 1024 * 1024;
/// 超过合并窗口后，改动量不到这么多字符不算一次接触。
const MIN_EDIT_CHARS: i64 = 20;
/// 一条曲线最多多少个点。
const MAX_CURVE_POINTS: usize = 600;
/// 历史段每段 16–24 个采样点（预算够时）。
const CURVE_MIN_SAMPLES: usize = 16;
const CURVE_MAX_SAMPLES: usize = 24;
/// 段内对数间距的指数：越大，开头越密。
const CURVE_SPACING: f64 = 3.0;
/// 600 点不够分时，焦点窗口之外的段按这个权重变稀。
const CURVE_OLD_WEIGHT: f64 = 0.25;
/// 濒临遗忘清单最多列多少篇。
const AT_RISK_LIMIT: usize = 20;
/// 「开始模糊」比目标保留率低多少。
const STRENGTH_YELLOW_BAND: f64 = 0.15;
/// 浮点比较的容差：保留率恰好等于目标时不该因为舍入掉进下一档。
const COMPARE_EPS: f64 = 1e-9;
/// 预测视图最多画多少天。
const MAX_FORECAST_DAYS: i64 = 3660;

// ───────────────────────── FSRS-6 模型 ─────────────────────────
//
// 公式和默认权重抄自 open-spaced-repetition 的官方实现（2026-12-11 查阅）：
// - https://github.com/open-spaced-repetition/fsrs-rs/blob/main/src/inference_v6.rs
//   （`FSRS6_DEFAULT_PARAMETERS`）
// - https://github.com/open-spaced-repetition/fsrs-rs/blob/main/src/model_v6.rs
//   （`power_forgetting_curve_scalar` / `next_interval_scalar` / `next_state_scalar` 等）
// - https://github.com/open-spaced-repetition/awesome-fsrs/wiki/The-Algorithm
//   （FSRS-6 一节）
//
// 与官方实现的有意差别：
// 1. 经过天数不取整。官方把 delta_t 取整到整天（Anki 的间隔是整天），
//    这里按毫秒差换算成小数天，间隔和到期日才有小数天。
// 2. 稳定性的下界取 0.1 天（官方是 0.0001），上界同为 36500 天；难度夹在 [1, 10]。
//    delta_t == 0（同一次接触）时仍然走官方的当天复习公式。

/// FSRS-6 的 21 个默认权重。`W[20]` 是遗忘曲线的衰减。
const W: [f64; 21] = [
    0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796,
    1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542,
];
const S_MIN: f64 = 0.1;
const S_MAX: f64 = 36500.0;
const D_MIN: f64 = 1.0;
const D_MAX: f64 = 10.0;

/// 遗忘曲线的指数 C = −w[20]。
fn decay() -> f64 {
    -W[20]
}

/// 遗忘曲线的系数 F：使得 R(S, S) = 0.9。
fn factor() -> f64 {
    static FACTOR: OnceLock<f64> = OnceLock::new();
    *FACTOR.get_or_init(|| 0.9f64.powf(1.0 / decay()) - 1.0)
}

/// 保留率：R(t, S) = (1 + F·t/S)^C。`t_days` 是距上次接触的天数。
fn forgetting_curve(t_days: f64, stability: f64) -> f64 {
    let t = t_days.max(0.0);
    let s = stability.max(S_MIN);
    (1.0 + factor() * t / s).powf(decay())
}

/// 保留率降到 `target` 所需的天数：I = S/F · (target^(1/C) − 1)。
fn next_interval(stability: f64, target: f64) -> f64 {
    let s = stability.max(S_MIN);
    let r = target.clamp(0.0001, 0.9999);
    (s / factor() * (r.powf(1.0 / decay()) - 1.0)).clamp(0.0, S_MAX)
}

/// 到期用的间隔：至少 1 天（「忘记」也至少明天再复习，不做当天重排）。
fn due_interval(stability: f64, target: f64) -> f64 {
    next_interval(stability, target).max(1.0)
}

fn init_stability(rating: i64) -> f64 {
    W[(rating.clamp(1, 4) - 1) as usize].clamp(S_MIN, S_MAX)
}

fn init_difficulty(rating: i64) -> f64 {
    W[4] - (W[5] * (rating.clamp(1, 4) - 1) as f64).exp() + 1.0
}

/// 记得（评分 2 / 3 / 4）之后的稳定性。
fn stability_after_success(s: f64, r: f64, d: f64, rating: i64) -> f64 {
    let hard_penalty = if rating == 2 { W[15] } else { 1.0 };
    let easy_bonus = if rating == 4 { W[16] } else { 1.0 };
    (s * (W[8].exp() * (11.0 - d) * s.powf(-W[9]) * (((1.0 - r) * W[10]).exp() - 1.0)
        * hard_penalty
        * easy_bonus
        + 1.0))
        .clamp(S_MIN, S_MAX)
}

/// 忘记（评分 1）之后的稳定性。
fn stability_after_failure(s: f64, r: f64, d: f64) -> f64 {
    let new_s_min = s / (W[17] * W[18]).exp();
    let new_s =
        W[11] * d.powf(-W[12]) * ((s + 1.0).powf(W[13]) - 1.0) * ((1.0 - r) * W[14]).exp();
    new_s.min(new_s_min).clamp(S_MIN, S_MAX)
}

/// 同一次接触内（delta_t == 0）的稳定性。
fn stability_short_term(s: f64, rating: i64) -> f64 {
    let sinc = (W[17] * (rating as f64 - 3.0 + W[18])).exp() * s.powf(-W[19]);
    let new_s = s * if rating >= 2 { sinc.max(1.0) } else { sinc };
    new_s.clamp(S_MIN, S_MAX)
}

/// 难度更新：线性阻尼 + 向 D₀(4) 均值回归。
fn next_difficulty(d: f64, rating: i64) -> f64 {
    let delta_d = -W[6] * (rating as f64 - 3.0);
    let new_d = d + ((10.0 - d) / 9.0) * delta_d;
    (W[7] * init_difficulty(4) + (1.0 - W[7]) * new_d).clamp(D_MIN, D_MAX)
}

/// 一次接触之后的 (稳定性, 难度)。`elapsed_days` 是距上次接触的天数。
fn next_state(s: f64, d: f64, elapsed_days: f64, rating: i64) -> (f64, f64) {
    let rating = rating.clamp(1, 4);
    let delta_t = elapsed_days.max(0.0);
    let s = s.clamp(S_MIN, S_MAX);
    let d = d.clamp(D_MIN, D_MAX);
    let stability = if delta_t == 0.0 {
        stability_short_term(s, rating)
    } else {
        let r = forgetting_curve(delta_t, s);
        if rating == 1 {
            stability_after_failure(s, r, d)
        } else {
            stability_after_success(s, r, d, rating)
        }
    };
    (stability, next_difficulty(d, rating))
}

/// 初次编码（创建）用的状态：按评分 3（「记得」）。
fn initial_state() -> (f64, f64) {
    (
        init_stability(3),
        init_difficulty(3).clamp(D_MIN, D_MAX),
    )
}

fn elapsed_days(from_ms: i64, to_ms: i64) -> f64 {
    to_ms.saturating_sub(from_ms).max(0) as f64 / DAY_MS as f64
}

fn retention_at(stability: f64, last_contact_ms: i64, now_ms: i64) -> f64 {
    forgetting_curve(elapsed_days(last_contact_ms, now_ms), stability)
}

fn interval_ms(days: f64) -> i64 {
    (days * DAY_MS as f64).round() as i64
}

// ───────────────────────── 对外的 JSON 形状 ─────────────────────────

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Strength {
    Green,
    Yellow,
    Red,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum EventKind {
    Create,
    Edit,
    Review,
}

impl EventKind {
    fn as_str(self) -> &'static str {
        match self {
            EventKind::Create => "create",
            EventKind::Edit => "edit",
            EventKind::Review => "review",
        }
    }

    fn parse(text: &str) -> Self {
        match text {
            "create" => EventKind::Create,
            "edit" => EventKind::Edit,
            _ => EventKind::Review,
        }
    }
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    History,
    Forecast,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Mark {
    Sample,
    Event,
    Due,
    Now,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MemorySettings {
    pub target_retention: f64,
    pub daily_limit: i64,
    pub merge_minutes: i64,
    pub min_chars: i64,
    pub excluded_folders: Vec<String>,
}

impl Default for MemorySettings {
    fn default() -> Self {
        Self {
            target_retention: 0.9,
            daily_limit: 30,
            merge_minutes: 30,
            min_chars: 50,
            excluded_folders: Vec::new(),
        }
    }
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MemoryStatus {
    pub vault: Option<String>,
    pub tracked: i64,
    pub excluded: i64,
    pub missing: i64,
    pub backfilling: bool,
    pub corrupt_recovered: bool,
    pub db_bytes: u64,
    pub last_backup_ms: Option<i64>,
    pub settings: MemorySettings,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MemoryNote {
    pub rel: String,
    pub stability: f64,
    pub difficulty: f64,
    pub last_contact_ms: i64,
    pub due_ms: i64,
    pub created_ms: i64,
    pub content_len: i64,
    pub excluded: bool,
    pub missing: bool,
    pub reviews: i64,
    pub edits: i64,
    pub retention: f64,
    pub strength: Strength,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReviewOutcome {
    pub note: MemoryNote,
    pub interval_days: f64,
    pub stability_before: f64,
    pub stability_after: f64,
    pub difficulty_before: f64,
    pub difficulty_after: f64,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CurveEvent {
    pub at_ms: i64,
    pub kind: EventKind,
    pub rating: Option<i64>,
    pub stability_before: f64,
    pub stability_after: f64,
    pub difficulty_after: f64,
    pub interval_days: f64,
    pub changed_chars: Option<i64>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CurvePoint {
    pub t_ms: i64,
    pub r: f64,
    pub phase: Phase,
    pub mark: Mark,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MemoryCurve {
    pub rel: String,
    pub stability: f64,
    pub difficulty: f64,
    pub last_contact_ms: i64,
    pub due_ms: i64,
    pub created_ms: i64,
    pub target: f64,
    pub retention_now: f64,
    pub interval_days: f64,
    pub preview_intervals: Vec<f64>,
    pub events: Vec<CurveEvent>,
    pub points: Vec<CurvePoint>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DueItem {
    pub rel: String,
    pub stability: f64,
    pub difficulty: f64,
    pub retention: f64,
    pub due_ms: i64,
    pub last_contact_ms: i64,
    pub overdue_days: i64,
    pub is_new: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DueList {
    pub items: Vec<DueItem>,
    pub total: i64,
    pub limit: Option<i64>,
    pub deferred: i64,
    pub reviewed_today: i64,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ForecastDay {
    pub day: i64,
    pub day_start_ms: i64,
    pub count: i64,
    pub postponed_in: i64,
    pub postponed_out: i64,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Forecast {
    pub days: Vec<ForecastDay>,
    pub overdue: i64,
    pub overflow: i64,
    pub limit: Option<i64>,
    pub target: f64,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AtRiskItem {
    pub rel: String,
    pub retention: f64,
    pub due_ms: i64,
    pub last_contact_ms: i64,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StrengthCounts {
    pub green: i64,
    pub yellow: i64,
    pub red: i64,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MemoryOverview {
    pub tracked: i64,
    pub excluded: i64,
    pub missing: i64,
    pub due_today: i64,
    pub reviewed_today: i64,
    pub streak_days: i64,
    pub avg_retention: f64,
    pub at_risk: Vec<AtRiskItem>,
    pub reviews_total: i64,
    pub edits_total: i64,
    pub strength: StrengthCounts,
    pub db_bytes: u64,
    pub last_backup_ms: Option<i64>,
    pub backfilling: bool,
    pub corrupt_recovered: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MemoryBrief {
    pub rel: String,
    pub retention: f64,
    pub due_ms: i64,
    pub strength: Strength,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    pub path: String,
    pub bytes: u64,
    pub at_ms: i64,
}

#[derive(Serialize, Clone)]
struct MemoryChanged {
    reason: String,
}

fn emit(app: Option<&AppHandle>, reason: &str) {
    let Some(app) = app else { return };
    if let Err(e) = app.emit(
        MEMORY_CHANGED_EVENT,
        MemoryChanged {
            reason: reason.to_string(),
        },
    ) {
        eprintln!("[kn] 发送 {MEMORY_CHANGED_EVENT} 失败：{e}");
    }
}

// ───────────────────────── 路径与排除规则 ─────────────────────────

/// 大小写不敏感匹配用的键（Unicode 小写；SQLite 的 NOCASE 只管 ASCII）。
fn rel_key(rel: &str) -> String {
    rel.to_lowercase()
}

fn strip_extended_prefix(path: &str) -> &str {
    path.strip_prefix("//?/").unwrap_or(path)
}

/// 去掉库根前缀，返回库内相对路径；不在库里的路径返回 `None`。
fn strip_root(vault: &Path, path: &str) -> Option<String> {
    let v = vault.to_string_lossy().replace('\\', "/");
    let v = strip_extended_prefix(&v).trim_end_matches('/');
    let p = strip_extended_prefix(path);
    let v_chars = v.chars().count();
    let mut idx = 0;
    let mut count = 0;
    for (i, _) in p.char_indices() {
        if count == v_chars {
            idx = i;
            break;
        }
        count += 1;
    }
    if count < v_chars || !p[idx..].starts_with('/') {
        return None;
    }
    if p[..idx].to_lowercase() != v.to_lowercase() {
        return None;
    }
    Some(p[idx + 1..].to_string())
}

/// `path` 参数统一成库内相对路径（`/` 分隔、不带前导斜杠）。
/// 既接受绝对路径，也接受已经是 rel 的路径。
fn normalize_rel(vault: &Path, path: &str) -> Result<String, String> {
    let p = path.replace('\\', "/");
    let candidate = strip_root(vault, &p).unwrap_or(p);
    let looks_absolute = candidate.starts_with('/')
        || candidate
            .split('/')
            .next()
            .is_some_and(|first| first.len() == 2 && first.ends_with(':'));
    if looks_absolute {
        return Err(format!("路径不在库内：{path}"));
    }
    let mut segments = Vec::new();
    for segment in candidate.split('/') {
        match segment {
            "" | "." => continue,
            ".." => return Err(format!("路径不能包含 ..：{path}")),
            _ => segments.push(segment),
        }
    }
    if segments.is_empty() {
        return Err(format!("路径不在库内：{path}"));
    }
    Ok(segments.join("/"))
}

/// `rel` 是否以 `prefix`（文件夹）开头，按路径段、大小写不敏感。
fn strip_prefix_ci<'a>(rel: &'a str, prefix: &str) -> Option<&'a str> {
    let want = prefix.to_lowercase();
    let mut acc = String::new();
    for (i, c) in rel.char_indices() {
        if acc == want {
            return if rel[i..].starts_with('/') {
                Some(&rel[i + 1..])
            } else {
                None
            };
        }
        if !want.starts_with(acc.as_str()) {
            return None;
        }
        acc.extend(c.to_lowercase());
    }
    None
}

/// 排除原因用位记录：改设置时可以只重判其中两条，frontmatter 那条保留。
const EX_SHORT: i32 = 1;
const EX_FOLDER: i32 = 2;
const EX_FRONTMATTER: i32 = 4;

fn folder_keys(settings: &MemorySettings) -> Vec<String> {
    settings
        .excluded_folders
        .iter()
        .map(|f| f.to_lowercase())
        .collect()
}

fn in_excluded_folder(rel_key: &str, folders: &[String]) -> bool {
    folders.iter().any(|folder| {
        rel_key.starts_with(folder.as_str()) && rel_key.as_bytes().get(folder.len()) == Some(&b'/')
    })
}

fn exclusion_flags(
    key: &str,
    content_len: i64,
    review_off: bool,
    min_chars: i64,
    folders: &[String],
) -> i32 {
    let mut flags = 0;
    if content_len < min_chars {
        flags |= EX_SHORT;
    }
    if in_excluded_folder(key, folders) {
        flags |= EX_FOLDER;
    }
    if review_off {
        flags |= EX_FRONTMATTER;
    }
    flags
}

/// frontmatter 里写了 `review: false`（或 `no`）。
fn frontmatter_review_off(content: &str) -> bool {
    let text = content.strip_prefix('\u{feff}').unwrap_or(content);
    let mut lines = text.lines();
    if lines.next().map(str::trim) != Some("---") {
        return false;
    }
    // frontmatter 都很短；没有结束标记时最多看这么多行。
    for line in lines.take(64) {
        let line = line.trim_end();
        if line == "---" || line == "..." {
            break;
        }
        if let Some(value) = line.strip_prefix("review:") {
            let value = value.trim().trim_matches(['"', '\'']).to_ascii_lowercase();
            return value == "false" || value == "no";
        }
    }
    false
}

struct ContentInfo {
    /// 去空白后的字符数。
    len: i64,
    review_off: bool,
}

fn analyze_content(content: &str) -> ContentInfo {
    ContentInfo {
        len: content.chars().filter(|c| !c.is_whitespace()).count() as i64,
        review_off: frontmatter_review_off(content),
    }
}

fn strength_of(retention: f64, target: f64) -> Strength {
    if retention + COMPARE_EPS >= target {
        Strength::Green
    } else if retention + COMPARE_EPS >= target - STRENGTH_YELLOW_BAND {
        Strength::Yellow
    } else {
        Strength::Red
    }
}

fn system_now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

// ───────────────────────── 存储 ─────────────────────────

const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS note (
    rel               TEXT PRIMARY KEY COLLATE NOCASE,
    rel_key           TEXT NOT NULL UNIQUE,
    stability         REAL NOT NULL,
    difficulty        REAL NOT NULL,
    last_contact_ms   INTEGER NOT NULL,
    due_ms            INTEGER NOT NULL,
    created_ms        INTEGER NOT NULL,
    content_len       INTEGER NOT NULL,
    excluded          INTEGER NOT NULL DEFAULT 0,
    missing           INTEGER NOT NULL DEFAULT 0,
    reviews           INTEGER NOT NULL DEFAULT 0,
    edits             INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS event (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    rel               TEXT NOT NULL COLLATE NOCASE,
    rel_key           TEXT NOT NULL,
    at_ms             INTEGER NOT NULL,
    kind              TEXT NOT NULL,
    rating            INTEGER,
    stability_before  REAL NOT NULL,
    stability_after   REAL NOT NULL,
    difficulty_after  REAL NOT NULL,
    interval_days     REAL NOT NULL,
    changed_chars     INTEGER
);
CREATE INDEX IF NOT EXISTS event_rel_at ON event (rel_key, at_ms);
CREATE INDEX IF NOT EXISTS event_kind_at ON event (kind, at_ms);
CREATE TABLE IF NOT EXISTS meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
"#;

const NOTE_COLUMNS: &str = "rel, stability, difficulty, last_contact_ms, due_ms, created_ms, content_len, excluded, missing, reviews, edits";

#[derive(Clone, Debug)]
struct NoteRow {
    rel: String,
    stability: f64,
    difficulty: f64,
    last_contact_ms: i64,
    due_ms: i64,
    created_ms: i64,
    content_len: i64,
    /// 排除原因位（0 = 参与复习）。
    excluded: i32,
    missing: bool,
    reviews: i64,
    edits: i64,
}

/// 参与复习的笔记里，排序和展示要用的字段。
#[derive(Clone)]
struct Track {
    rel: String,
    stability: f64,
    difficulty: f64,
    last_contact_ms: i64,
    due_ms: i64,
    reviews: i64,
    retention: f64,
}

/// 保留率低的排前面（最紧急）；相同再按到期时间、路径。
fn by_urgency(a: &Track, b: &Track) -> std::cmp::Ordering {
    a.retention
        .total_cmp(&b.retention)
        .then(a.due_ms.cmp(&b.due_ms))
        .then(a.rel.cmp(&b.rel))
}

fn db_err(e: rusqlite::Error) -> String {
    format!("记忆库读写失败：{e}")
}

fn note_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<NoteRow> {
    Ok(NoteRow {
        rel: row.get(0)?,
        stability: row.get(1)?,
        difficulty: row.get(2)?,
        last_contact_ms: row.get(3)?,
        due_ms: row.get(4)?,
        created_ms: row.get(5)?,
        content_len: row.get(6)?,
        excluded: row.get(7)?,
        missing: row.get::<_, i64>(8)? != 0,
        reviews: row.get(9)?,
        edits: row.get(10)?,
    })
}

fn load_note(conn: &Connection, key: &str) -> Result<Option<NoteRow>, String> {
    let sql = format!("SELECT {NOTE_COLUMNS} FROM note WHERE rel_key = ?1");
    conn.query_row(&sql, [key], note_from_row)
        .optional()
        .map_err(db_err)
}

fn save_note(conn: &Connection, n: &NoteRow) -> Result<(), String> {
    conn.execute(
        "INSERT INTO note (rel, rel_key, stability, difficulty, last_contact_ms, due_ms, created_ms, content_len, excluded, missing, reviews, edits)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
         ON CONFLICT(rel_key) DO UPDATE SET
            rel = excluded.rel, stability = excluded.stability, difficulty = excluded.difficulty,
            last_contact_ms = excluded.last_contact_ms, due_ms = excluded.due_ms,
            created_ms = excluded.created_ms, content_len = excluded.content_len,
            excluded = excluded.excluded, missing = excluded.missing,
            reviews = excluded.reviews, edits = excluded.edits",
        params![
            n.rel,
            rel_key(&n.rel),
            n.stability,
            n.difficulty,
            n.last_contact_ms,
            n.due_ms,
            n.created_ms,
            n.content_len,
            n.excluded,
            n.missing,
            n.reviews,
            n.edits
        ],
    )
    .map_err(db_err)?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn insert_event(
    conn: &Connection,
    rel: &str,
    at_ms: i64,
    kind: EventKind,
    rating: Option<i64>,
    stability_before: f64,
    stability_after: f64,
    difficulty_after: f64,
    interval_days: f64,
    changed_chars: Option<i64>,
) -> Result<(), String> {
    conn.execute(
        "INSERT INTO event (rel, rel_key, at_ms, kind, rating, stability_before, stability_after, difficulty_after, interval_days, changed_chars)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        params![
            rel,
            rel_key(rel),
            at_ms,
            kind.as_str(),
            rating,
            stability_before,
            stability_after,
            difficulty_after,
            interval_days,
            changed_chars
        ],
    )
    .map_err(db_err)?;
    Ok(())
}

fn load_events(conn: &Connection, key: &str) -> Result<Vec<CurveEvent>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT at_ms, kind, rating, stability_before, stability_after, difficulty_after, interval_days, changed_chars
             FROM event WHERE rel_key = ?1 ORDER BY at_ms ASC, id ASC",
        )
        .map_err(db_err)?;
    let rows = stmt
        .query_map([key], |row| {
            Ok(CurveEvent {
                at_ms: row.get(0)?,
                kind: EventKind::parse(&row.get::<_, String>(1)?),
                rating: row.get(2)?,
                stability_before: row.get(3)?,
                stability_after: row.get(4)?,
                difficulty_after: row.get(5)?,
                interval_days: row.get(6)?,
                changed_chars: row.get(7)?,
            })
        })
        .map_err(db_err)?;
    rows.collect::<rusqlite::Result<Vec<_>>>().map_err(db_err)
}

fn set_meta(conn: &Connection, key: &str, value: &str) -> Result<(), String> {
    conn.execute(
        "INSERT INTO meta (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )
    .map_err(db_err)?;
    Ok(())
}

fn save_settings(conn: &Connection, s: &MemorySettings) -> Result<(), String> {
    let folders = serde_json::to_string(&s.excluded_folders)
        .map_err(|e| format!("无法保存排除文件夹：{e}"))?;
    set_meta(conn, "target_retention", &s.target_retention.to_string())?;
    set_meta(conn, "daily_limit", &s.daily_limit.to_string())?;
    set_meta(conn, "merge_minutes", &s.merge_minutes.to_string())?;
    set_meta(conn, "min_chars", &s.min_chars.to_string())?;
    set_meta(conn, "excluded_folders", &folders)?;
    Ok(())
}

/// 夹取到合法范围；排除文件夹去掉首尾斜杠和空串。
fn sanitize_settings(mut s: MemorySettings) -> MemorySettings {
    if s.target_retention.is_nan() {
        s.target_retention = MemorySettings::default().target_retention;
    }
    s.target_retention = s.target_retention.clamp(0.70, 0.98);
    s.daily_limit = s.daily_limit.clamp(0, 10_000);
    s.merge_minutes = s.merge_minutes.clamp(0, 1440);
    s.min_chars = s.min_chars.clamp(0, 100_000);

    let mut seen = HashSet::new();
    let mut folders = Vec::new();
    for raw in s.excluded_folders {
        let replaced = raw.replace('\\', "/");
        let cleaned: Vec<&str> = replaced
            .split('/')
            .map(str::trim)
            .filter(|part| !part.is_empty() && *part != ".")
            .collect();
        if cleaned.is_empty() {
            continue;
        }
        let folder = cleaned.join("/");
        if seen.insert(folder.to_lowercase()) {
            folders.push(folder);
        }
    }
    s.excluded_folders = folders;
    s
}

fn number_field(value: &Value, name: &str) -> Result<f64, String> {
    value
        .as_f64()
        .ok_or_else(|| format!("{name} 必须是数字"))
}

fn integer_field(value: &Value, name: &str) -> Result<i64, String> {
    let number = number_field(value, name)?;
    if !number.is_finite() {
        return Err(format!("{name} 必须是有限的数字"));
    }
    Ok(number.round() as i64)
}

/// 前端传来的设置：缺的字段保持原值，数值夹到合法范围。
fn parse_settings(value: &Value, current: &MemorySettings) -> Result<MemorySettings, String> {
    let obj = value
        .as_object()
        .ok_or_else(|| "设置必须是一个对象".to_string())?;
    let mut s = current.clone();
    if let Some(v) = obj.get("targetRetention") {
        s.target_retention = number_field(v, "targetRetention")?;
    }
    if let Some(v) = obj.get("dailyLimit") {
        s.daily_limit = integer_field(v, "dailyLimit")?;
    }
    if let Some(v) = obj.get("mergeMinutes") {
        s.merge_minutes = integer_field(v, "mergeMinutes")?;
    }
    if let Some(v) = obj.get("minChars") {
        s.min_chars = integer_field(v, "minChars")?;
    }
    if let Some(v) = obj.get("excludedFolders") {
        let items = v
            .as_array()
            .ok_or_else(|| "excludedFolders 必须是字符串数组".to_string())?;
        let mut folders = Vec::with_capacity(items.len());
        for item in items {
            let text = item
                .as_str()
                .ok_or_else(|| "excludedFolders 必须是字符串数组".to_string())?;
            folders.push(text.to_string());
        }
        s.excluded_folders = folders;
    }
    Ok(sanitize_settings(s))
}

fn is_corruption(e: &rusqlite::Error) -> bool {
    matches!(
        e,
        rusqlite::Error::SqliteFailure(err, _)
            if matches!(err.code, ErrorCode::NotADatabase | ErrorCode::DatabaseCorrupt)
    )
}

fn note_view(row: NoteRow, now: i64, target: f64) -> MemoryNote {
    let retention = retention_at(row.stability, row.last_contact_ms, now);
    MemoryNote {
        rel: row.rel,
        stability: row.stability,
        difficulty: row.difficulty,
        last_contact_ms: row.last_contact_ms,
        due_ms: row.due_ms,
        created_ms: row.created_ms,
        content_len: row.content_len,
        excluded: row.excluded != 0,
        missing: row.missing,
        reviews: row.reviews,
        edits: row.edits,
        retention,
        strength: strength_of(retention, target),
    }
}

/// 一次回溯扫描到一个文件的结果（读文件的活儿在锁外干完）。
struct Scanned {
    rel: String,
    created_ms: i64,
    modified_ms: i64,
    len: i64,
    review_off: bool,
    /// 文件太大没读内容。
    unread: bool,
}

fn scan_file(vault: &Path, path: &Path) -> Option<Scanned> {
    let rel = rel_from(vault, path)?;
    let meta = fs::metadata(path).ok()?;
    let modified = mtime_ms(&meta)
        .map(|v| v as i64)
        .unwrap_or_else(system_now_ms);
    let created = meta
        .created()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(modified);
    let size = meta.len();
    if size > MAX_BACKFILL_READ_BYTES {
        return Some(Scanned {
            rel,
            created_ms: created.min(modified),
            modified_ms: modified,
            len: size as i64,
            review_off: false,
            unread: true,
        });
    }
    let text = match fs::read(path) {
        Ok(bytes) => String::from_utf8_lossy(&bytes).into_owned(),
        Err(_) => String::new(),
    };
    let info = analyze_content(&text);
    Some(Scanned {
        rel,
        created_ms: created.min(modified),
        modified_ms: modified,
        len: info.len,
        review_off: info.review_off,
        unread: false,
    })
}

/// 一个打开着的记忆库。
struct Db {
    conn: Connection,
    vault: PathBuf,
    db_path: PathBuf,
    settings: MemorySettings,
    last_backup_ms: Option<i64>,
    corrupt_recovered: bool,
}

impl Db {
    fn open(vault: &Path) -> Result<Db, String> {
        let kn_dir = vault.join(".kn");
        fs::create_dir_all(&kn_dir)
            .map_err(|e| format!("无法创建目录 {}：{e}", kn_dir.display()))?;
        let db_path = kn_dir.join(DB_FILE);

        let (conn, corrupt_recovered) = match Db::connect(&db_path) {
            Ok(conn) => (conn, false),
            Err(e) if is_corruption(&e) => {
                eprintln!(
                    "[kn] 记忆库损坏，正在重建 {}：{e}",
                    db_path.display()
                );
                for suffix in ["-wal", "-shm"] {
                    let _ = fs::remove_file(db_path.with_file_name(format!("{DB_FILE}{suffix}")));
                }
                let _ = fs::remove_file(&db_path);
                let conn = Db::connect(&db_path)
                    .map_err(|e| format!("重建记忆库 {} 失败：{e}", db_path.display()))?;
                (conn, true)
            }
            Err(e) => {
                return Err(format!("无法打开记忆库 {}：{e}", db_path.display()));
            }
        };

        let mut db = Db {
            conn,
            vault: vault.to_path_buf(),
            db_path,
            settings: MemorySettings::default(),
            last_backup_ms: None,
            corrupt_recovered,
        };
        db.load_meta()?;
        Ok(db)
    }

    fn connect(path: &Path) -> rusqlite::Result<Connection> {
        let conn = Connection::open(path)?;
        conn.busy_timeout(Duration::from_millis(5000))?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        conn.execute_batch(SCHEMA)?;
        // 探针：表结构不对或文件不是数据库时在这里报错。
        conn.query_row("SELECT COUNT(*) FROM note", [], |r| r.get::<_, i64>(0))?;
        conn.query_row("SELECT COUNT(*) FROM event", [], |r| r.get::<_, i64>(0))?;
        conn.query_row("SELECT COUNT(*) FROM meta", [], |r| r.get::<_, i64>(0))?;
        conn.pragma_update(None, "user_version", 1)?;
        Ok(conn)
    }

    fn load_meta(&mut self) -> Result<(), String> {
        let mut settings = MemorySettings::default();
        let mut last_backup_ms = None;
        let mut stmt = self
            .conn
            .prepare("SELECT key, value FROM meta")
            .map_err(db_err)?;
        let rows = stmt
            .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))
            .map_err(db_err)?;
        for row in rows {
            let (key, value) = row.map_err(db_err)?;
            match key.as_str() {
                "target_retention" => {
                    if let Ok(v) = value.parse::<f64>() {
                        settings.target_retention = v;
                    }
                }
                "daily_limit" => {
                    if let Ok(v) = value.parse::<i64>() {
                        settings.daily_limit = v;
                    }
                }
                "merge_minutes" => {
                    if let Ok(v) = value.parse::<i64>() {
                        settings.merge_minutes = v;
                    }
                }
                "min_chars" => {
                    if let Ok(v) = value.parse::<i64>() {
                        settings.min_chars = v;
                    }
                }
                "excluded_folders" => {
                    if let Ok(v) = serde_json::from_str::<Vec<String>>(&value) {
                        settings.excluded_folders = v;
                    }
                }
                "last_backup_ms" => last_backup_ms = value.parse::<i64>().ok(),
                _ => {}
            }
        }
        self.settings = sanitize_settings(settings);
        self.last_backup_ms = last_backup_ms;
        Ok(())
    }

    /// 每日上限；0（或更小）表示不限。
    fn daily_limit(&self) -> Option<i64> {
        (self.settings.daily_limit > 0).then_some(self.settings.daily_limit)
    }

    /// (tracked, excluded, missing)：missing 优先，其余两类互斥。
    fn counts(&self) -> Result<(i64, i64, i64), String> {
        self.conn
            .query_row(
                "SELECT COALESCE(SUM(excluded = 0 AND missing = 0), 0),
                        COALESCE(SUM(excluded != 0 AND missing = 0), 0),
                        COALESCE(SUM(missing != 0), 0)
                 FROM note",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .map_err(db_err)
    }

    fn db_bytes(&self) -> u64 {
        let wal = self.db_path.with_file_name(format!("{DB_FILE}-wal"));
        fs::metadata(&self.db_path).map(|m| m.len()).unwrap_or(0)
            + fs::metadata(wal).map(|m| m.len()).unwrap_or(0)
    }

    fn count_reviews_since(&self, since: i64) -> Result<i64, String> {
        self.conn
            .query_row(
                "SELECT COUNT(*) FROM event WHERE kind = 'review' AND at_ms >= ?1",
                [since],
                |row| row.get(0),
            )
            .map_err(db_err)
    }

    /// 参与复习的笔记；`due_before` 给了就只取在那之前到期的。
    fn load_tracked(&self, now: i64, due_before: Option<i64>) -> Result<Vec<Track>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT rel, stability, difficulty, last_contact_ms, due_ms, reviews
                 FROM note WHERE excluded = 0 AND missing = 0 AND due_ms < ?1",
            )
            .map_err(db_err)?;
        let rows = stmt
            .query_map([due_before.unwrap_or(i64::MAX)], |row| {
                let stability: f64 = row.get(1)?;
                let last_contact_ms: i64 = row.get(3)?;
                Ok(Track {
                    rel: row.get(0)?,
                    stability,
                    difficulty: row.get(2)?,
                    last_contact_ms,
                    due_ms: row.get(4)?,
                    reviews: row.get(5)?,
                    retention: retention_at(stability, last_contact_ms, now),
                })
            })
            .map_err(db_err)?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(db_err)
    }

    fn status(&self, backfilling: bool) -> MemoryStatus {
        let (tracked, excluded, missing) = self.counts().unwrap_or((0, 0, 0));
        MemoryStatus {
            vault: Some(self.vault.to_string_lossy().into_owned()),
            tracked,
            excluded,
            missing,
            backfilling,
            corrupt_recovered: self.corrupt_recovered,
            db_bytes: self.db_bytes(),
            last_backup_ms: self.last_backup_ms,
            settings: self.settings.clone(),
        }
    }

    fn ensure_note_path(&self, rel: &str) -> Result<(), String> {
        if rel.split('/').any(is_hidden) || !is_markdown(Path::new(rel)) {
            return Err(format!("不是库内的 Markdown 笔记，不记录记忆：{rel}"));
        }
        Ok(())
    }

    /// 应用保存了一篇笔记。返回最新的状态，以及要不要通知前端。
    fn touch(
        &mut self,
        path: &str,
        content: &str,
        changed_chars: i64,
        now: i64,
    ) -> Result<(MemoryNote, bool), String> {
        let rel = normalize_rel(&self.vault, path)?;
        self.ensure_note_path(&rel)?;
        let key = rel_key(&rel);
        let info = analyze_content(content);
        let folders = folder_keys(&self.settings);
        let flags = exclusion_flags(
            &key,
            info.len,
            info.review_off,
            self.settings.min_chars,
            &folders,
        );
        let changed_chars = changed_chars.max(0);
        let merge_ms = self.settings.merge_minutes.saturating_mul(60_000);
        let target = self.settings.target_retention;

        let tx = self.conn.transaction().map_err(db_err)?;
        let mut notify = false;
        let row = match load_note(&tx, &key)? {
            // 1. 不在库里：建档。
            None => {
                let (s, d) = initial_state();
                let interval = due_interval(s, target);
                let row = NoteRow {
                    rel: rel.clone(),
                    stability: s,
                    difficulty: d,
                    last_contact_ms: now,
                    due_ms: now.saturating_add(interval_ms(interval)),
                    created_ms: now,
                    content_len: info.len,
                    excluded: flags,
                    missing: false,
                    reviews: 0,
                    edits: 0,
                };
                save_note(&tx, &row)?;
                if flags == 0 {
                    insert_event(
                        &tx, &rel, now, EventKind::Create, Some(3), s, s, d, interval, None,
                    )?;
                }
                notify = true;
                row
            }
            Some(mut row) => {
                let was_excluded = row.excluded != 0;
                let changed = row.content_len != info.len || row.excluded != flags || row.missing;
                row.content_len = info.len;
                row.excluded = flags;
                row.missing = false;
                if was_excluded && flags == 0 {
                    // 6. 从「被排除」变回「不排除」：按新笔记处理，只保留 created_ms。
                    let (s, d) = initial_state();
                    let interval = due_interval(s, target);
                    row.stability = s;
                    row.difficulty = d;
                    row.last_contact_ms = now;
                    row.due_ms = now.saturating_add(interval_ms(interval));
                    row.reviews = 0;
                    row.edits = 0;
                    save_note(&tx, &row)?;
                    insert_event(
                        &tx, &rel, now, EventKind::Create, Some(3), s, s, d, interval, None,
                    )?;
                    notify = true;
                } else if flags != 0 {
                    // 5. 被排除：保留记录，不产生事件。
                    if changed {
                        save_note(&tx, &row)?;
                        notify = true;
                    }
                } else if now.saturating_sub(row.last_contact_ms) < merge_ms {
                    // 2. 合并窗口内：不产生新事件。
                    if changed {
                        save_note(&tx, &row)?;
                    }
                } else if changed_chars < MIN_EDIT_CHARS {
                    // 3. 改动太小：不算一次接触。
                    if changed {
                        save_note(&tx, &row)?;
                    }
                } else {
                    // 4. 隐式复习：按「记得」推进。
                    let elapsed = elapsed_days(row.last_contact_ms, now);
                    let (s, d) = next_state(row.stability, row.difficulty, elapsed, 3);
                    let interval = due_interval(s, target);
                    insert_event(
                        &tx,
                        &rel,
                        now,
                        EventKind::Edit,
                        Some(3),
                        row.stability,
                        s,
                        d,
                        interval,
                        Some(changed_chars),
                    )?;
                    row.stability = s;
                    row.difficulty = d;
                    row.last_contact_ms = now;
                    row.due_ms = now.saturating_add(interval_ms(interval));
                    row.edits += 1;
                    save_note(&tx, &row)?;
                    notify = true;
                }
                row
            }
        };
        tx.commit().map_err(db_err)?;
        Ok((note_view(row, now, target), notify))
    }

    /// 显式复习并打分。
    fn review(&mut self, path: &str, rating: i64, now: i64) -> Result<ReviewOutcome, String> {
        if !(1..=4).contains(&rating) {
            return Err("评分必须是 1 到 4（1 忘记 / 2 模糊 / 3 记得 / 4 太简单）".to_string());
        }
        let rel = normalize_rel(&self.vault, path)?;
        let key = rel_key(&rel);
        let target = self.settings.target_retention;

        let tx = self.conn.transaction().map_err(db_err)?;
        let mut row = load_note(&tx, &key)?.ok_or_else(|| "这篇笔记还没有记忆记录".to_string())?;
        if row.excluded != 0 {
            return Err("这篇笔记已被排除，不参与复习".to_string());
        }
        if row.missing {
            return Err("这篇笔记的文件已不存在".to_string());
        }
        let elapsed = elapsed_days(row.last_contact_ms, now);
        let (s, d) = next_state(row.stability, row.difficulty, elapsed, rating);
        let interval = due_interval(s, target);
        insert_event(
            &tx,
            &rel,
            now,
            EventKind::Review,
            Some(rating),
            row.stability,
            s,
            d,
            interval,
            None,
        )?;
        let stability_before = row.stability;
        let difficulty_before = row.difficulty;
        row.stability = s;
        row.difficulty = d;
        row.last_contact_ms = now;
        row.due_ms = now.saturating_add(interval_ms(interval));
        row.reviews += 1;
        save_note(&tx, &row)?;
        tx.commit().map_err(db_err)?;

        Ok(ReviewOutcome {
            note: note_view(row, now, target),
            interval_days: interval,
            stability_before,
            stability_after: s,
            difficulty_before,
            difficulty_after: d,
        })
    }

    /// 删掉一篇笔记（或一个文件夹下所有笔记）的状态和事件。返回有没有删到东西。
    fn forget(&mut self, path: &str) -> Result<bool, String> {
        let rel = normalize_rel(&self.vault, path)?;
        let key = rel_key(&rel);
        let tx = self.conn.transaction().map_err(db_err)?;
        let removed = if load_note(&tx, &key)?.is_some() {
            let a = tx
                .execute("DELETE FROM note WHERE rel_key = ?1", [&key])
                .map_err(db_err)?;
            let b = tx
                .execute("DELETE FROM event WHERE rel_key = ?1", [&key])
                .map_err(db_err)?;
            a + b
        } else {
            // 没有这篇笔记：当作文件夹，连同后代一起删。
            let prefix = format!("{key}/");
            let upper = format!("{key}0");
            let a = tx
                .execute(
                    "DELETE FROM note WHERE rel_key >= ?1 AND rel_key < ?2",
                    params![prefix, upper],
                )
                .map_err(db_err)?;
            let b = tx
                .execute(
                    "DELETE FROM event WHERE rel_key >= ?1 AND rel_key < ?2",
                    params![prefix, upper],
                )
                .map_err(db_err)?;
            a + b
        };
        tx.commit().map_err(db_err)?;
        Ok(removed > 0)
    }

    /// 改名 / 移动：`old_path` 及其所有后代换成 `new_path`，事件一起搬。
    fn rename(&mut self, old_path: &str, new_path: &str) -> Result<bool, String> {
        let old_rel = normalize_rel(&self.vault, old_path)?;
        let new_rel = normalize_rel(&self.vault, new_path)?;
        let old_key = rel_key(&old_rel);
        let prefix = format!("{old_key}/");
        let upper = format!("{old_key}0");

        let tx = self.conn.transaction().map_err(db_err)?;
        let mut moves: Vec<(String, String)> = Vec::new();
        if let Some(row) = load_note(&tx, &old_key)? {
            moves.push((row.rel, new_rel.clone()));
        }
        {
            let mut stmt = tx
                .prepare("SELECT rel FROM note WHERE rel_key >= ?1 AND rel_key < ?2")
                .map_err(db_err)?;
            let rows = stmt
                .query_map(params![prefix, upper], |row| row.get::<_, String>(0))
                .map_err(db_err)?;
            for rel in rows {
                let rel = rel.map_err(db_err)?;
                if let Some(rest) = strip_prefix_ci(&rel, &old_rel) {
                    let moved = format!("{new_rel}/{rest}");
                    moves.push((rel, moved));
                }
            }
        }
        if moves.is_empty() {
            return Ok(false);
        }
        for (old, new) in &moves {
            let new_key = rel_key(new);
            let taken: i64 = tx
                .query_row(
                    "SELECT COUNT(*) FROM note WHERE rel_key = ?1",
                    [&new_key],
                    |row| row.get(0),
                )
                .map_err(db_err)?;
            if taken > 0 && new_key != rel_key(old) {
                return Err(format!("目标路径已存在记忆记录：{new}"));
            }
        }
        for (old, new) in &moves {
            tx.execute(
                "UPDATE note SET rel = ?2, rel_key = ?3 WHERE rel_key = ?1",
                params![rel_key(old), new, rel_key(new)],
            )
            .map_err(db_err)?;
            tx.execute(
                "UPDATE event SET rel = ?2, rel_key = ?3 WHERE rel_key = ?1",
                params![rel_key(old), new, rel_key(new)],
            )
            .map_err(db_err)?;
        }
        tx.commit().map_err(db_err)?;
        Ok(true)
    }

    /// 一篇笔记的记忆曲线。
    fn curve(&self, path: &str, now: i64, horizon_days: i64) -> Result<MemoryCurve, String> {
        let rel = normalize_rel(&self.vault, path)?;
        let key = rel_key(&rel);
        let row =
            load_note(&self.conn, &key)?.ok_or_else(|| "这篇笔记还没有记忆记录".to_string())?;
        let events = load_events(&self.conn, &key)?;
        let target = self.settings.target_retention;
        let retention_now = retention_at(row.stability, row.last_contact_ms, now);
        let elapsed = elapsed_days(row.last_contact_ms, now);
        let preview_intervals = (1..=4)
            .map(|rating| {
                let (s, _) = next_state(row.stability, row.difficulty, elapsed, rating);
                due_interval(s, target)
            })
            .collect();

        Ok(MemoryCurve {
            points: build_curve_points(&row, &events, now, horizon_days, target, retention_now),
            rel: row.rel,
            stability: row.stability,
            difficulty: row.difficulty,
            last_contact_ms: row.last_contact_ms,
            due_ms: row.due_ms,
            created_ms: row.created_ms,
            target,
            retention_now,
            interval_days: (row.due_ms - row.last_contact_ms) as f64 / DAY_MS as f64,
            preview_intervals,
            events,
        })
    }

    /// 今天到期（含逾期）的笔记，按保留率从低到高排。
    fn due(&self, now: i64, day_start: i64) -> Result<DueList, String> {
        let day_end = day_start.saturating_add(DAY_MS);
        let reviewed_today = self.count_reviews_since(day_start)?;
        let limit = self.daily_limit();
        // 今天还能复习多少篇：上限扣掉今天已经复习过的。
        let capacity = limit.map_or(i64::MAX, |l| (l - reviewed_today).max(0));

        let mut tracks = self.load_tracked(now, Some(day_end))?;
        tracks.sort_by(by_urgency);
        let total = tracks.len() as i64;
        let take = capacity.min(total);
        tracks.truncate(take as usize);
        let items = tracks
            .into_iter()
            .map(|t| DueItem {
                rel: t.rel,
                stability: t.stability,
                difficulty: t.difficulty,
                retention: t.retention,
                due_ms: t.due_ms,
                last_contact_ms: t.last_contact_ms,
                overdue_days: now.saturating_sub(t.due_ms) / DAY_MS,
                is_new: t.reviews == 0,
            })
            .collect();
        Ok(DueList {
            items,
            total,
            limit,
            deferred: total - take,
            reviewed_today,
        })
    }

    /// 未来 `days` 天的逐日安排（只是计划视图，不改库里的到期日）。
    fn forecast(&self, days: i64, now: i64, day_start: i64) -> Result<Forecast, String> {
        let days = days.clamp(0, MAX_FORECAST_DAYS) as usize;
        let limit = self.daily_limit();
        let reviewed_today = self.count_reviews_since(day_start)?;
        let today_capacity = limit.map_or(i64::MAX, |l| (l - reviewed_today).max(0));

        let mut buckets: Vec<Vec<Track>> = vec![Vec::new(); days];
        let mut overdue = 0;
        let mut due_today = 0;
        for track in self.load_tracked(now, None)? {
            // 「逆期」按天算：今天之前到期的才算，今天早些时候到期的还算今天。
            // 这样和 `overdue_days`（now - due 的整日数）以及界面上的说法一致。
            if track.due_ms < day_start {
                overdue += 1;
            }
            let index = track.due_ms.saturating_sub(day_start).div_euclid(DAY_MS).max(0);
            if index == 0 {
                due_today += 1;
            }
            if (index as usize) < days {
                buckets[index as usize].push(track);
            }
        }

        let mut plan = Vec::with_capacity(days);
        let mut carry: Vec<Track> = Vec::new();
        for (i, bucket) in buckets.iter_mut().enumerate() {
            let mut pool = std::mem::take(&mut carry);
            let carried_in = pool.len();
            pool.append(bucket);
            pool.sort_by(by_urgency);
            let capacity = if i == 0 {
                today_capacity
            } else {
                limit.unwrap_or(i64::MAX)
            };
            let count = (pool.len() as i64).min(capacity);
            // 排不下的里保留率最高的（最不紧急）顺延到下一天。
            carry = pool.split_off(count as usize);
            plan.push(ForecastDay {
                day: i as i64,
                day_start_ms: day_start.saturating_add(i as i64 * DAY_MS),
                count,
                postponed_in: carried_in.min(count as usize) as i64,
                postponed_out: carry.len() as i64,
            });
        }
        let overflow = if days == 0 {
            due_today as i64
        } else {
            carry.len() as i64
        };
        Ok(Forecast {
            days: plan,
            overdue,
            overflow,
            limit,
            target: self.settings.target_retention,
        })
    }

    fn overview(
        &self,
        now: i64,
        day_start: i64,
        tz_offset_ms: i64,
        backfilling: bool,
    ) -> Result<MemoryOverview, String> {
        let (tracked, excluded, missing) = self.counts()?;
        let day_end = day_start.saturating_add(DAY_MS);
        let target = self.settings.target_retention;
        let tracks = self.load_tracked(now, None)?;

        let mut due_today = 0;
        let mut retention_sum = 0.0;
        let mut strength = StrengthCounts::default();
        let mut at_risk: Vec<&Track> = Vec::new();
        for track in &tracks {
            if track.due_ms < day_end {
                due_today += 1;
            }
            retention_sum += track.retention;
            match strength_of(track.retention, target) {
                Strength::Green => strength.green += 1,
                Strength::Yellow => strength.yellow += 1,
                Strength::Red => strength.red += 1,
            }
            if track.retention < target - COMPARE_EPS {
                at_risk.push(track);
            }
        }
        at_risk.sort_by(|a, b| by_urgency(a, b));
        at_risk.truncate(AT_RISK_LIMIT);
        let at_risk = at_risk
            .into_iter()
            .map(|t| AtRiskItem {
                rel: t.rel.clone(),
                retention: t.retention,
                due_ms: t.due_ms,
                last_contact_ms: t.last_contact_ms,
            })
            .collect();

        let (reviews_total, edits_total): (i64, i64) = self
            .conn
            .query_row(
                "SELECT COALESCE(SUM(kind = 'review'), 0), COALESCE(SUM(kind = 'edit'), 0) FROM event",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(db_err)?;

        Ok(MemoryOverview {
            tracked,
            excluded,
            missing,
            due_today,
            reviewed_today: self.count_reviews_since(day_start)?,
            streak_days: self.streak_days(now, tz_offset_ms)?,
            avg_retention: if tracks.is_empty() {
                0.0
            } else {
                retention_sum / tracks.len() as f64
            },
            at_risk,
            reviews_total,
            edits_total,
            strength,
            db_bytes: self.db_bytes(),
            last_backup_ms: self.last_backup_ms,
            backfilling,
            corrupt_recovered: self.corrupt_recovered,
        })
    }

    /// 连续有复习的本地天数。今天还没复习但昨天复习过，就从昨天往前数。
    fn streak_days(&self, now: i64, tz_offset_ms: i64) -> Result<i64, String> {
        let today = now.saturating_add(tz_offset_ms).div_euclid(DAY_MS);
        let mut stmt = self
            .conn
            .prepare(
                "SELECT at_ms FROM event WHERE kind = 'review' AND at_ms <= ?1 ORDER BY at_ms DESC",
            )
            .map_err(db_err)?;
        let mut rows = stmt.query([now]).map_err(db_err)?;
        let mut streak = 0;
        let mut expected: Option<i64> = None;
        while let Some(row) = rows.next().map_err(db_err)? {
            let at_ms: i64 = row.get(0).map_err(db_err)?;
            let day = at_ms.saturating_add(tz_offset_ms).div_euclid(DAY_MS);
            match expected {
                None => {
                    if day == today || day == today - 1 {
                        streak = 1;
                        expected = Some(day - 1);
                    } else {
                        break;
                    }
                }
                Some(e) => {
                    if day == e {
                        streak += 1;
                        expected = Some(e - 1);
                    } else if day < e {
                        break;
                    }
                    // day > e：同一天里更早的那几次复习。
                }
            }
        }
        Ok(streak)
    }

    /// 所有 tracked 笔记的强度摘要。
    fn briefs(&self, now: i64) -> Result<Vec<MemoryBrief>, String> {
        let target = self.settings.target_retention;
        let mut stmt = self
            .conn
            .prepare(
                "SELECT rel, stability, last_contact_ms, due_ms
                 FROM note WHERE excluded = 0 AND missing = 0",
            )
            .map_err(db_err)?;
        let rows = stmt
            .query_map([], |row| {
                let stability: f64 = row.get(1)?;
                let last_contact_ms: i64 = row.get(2)?;
                let retention = retention_at(stability, last_contact_ms, now);
                Ok(MemoryBrief {
                    rel: row.get(0)?,
                    retention,
                    due_ms: row.get(3)?,
                    strength: strength_of(retention, target),
                })
            })
            .map_err(db_err)?;
        let mut briefs = rows
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(db_err)?;
        briefs.sort_by(|a, b| a.rel.cmp(&b.rel));
        Ok(briefs)
    }

    /// 改设置：夹取、存盘、重判排除、重算到期日。
    fn set_settings(&mut self, value: &Value, now: i64) -> Result<MemorySettings, String> {
        let current = self.settings.clone();
        let next = parse_settings(value, &current)?;
        if next == current {
            return Ok(current);
        }
        let target_changed = next.target_retention != current.target_retention;
        let exclusion_changed =
            next.min_chars != current.min_chars || next.excluded_folders != current.excluded_folders;

        let tx = self.conn.transaction().map_err(db_err)?;
        save_settings(&tx, &next)?;
        if exclusion_changed {
            let folders = folder_keys(&next);
            let sql = format!("SELECT {NOTE_COLUMNS} FROM note");
            let rows = {
                let mut stmt = tx.prepare(&sql).map_err(db_err)?;
                let rows = stmt
                    .query_map([], note_from_row)
                    .map_err(db_err)?
                    .collect::<rusqlite::Result<Vec<_>>>()
                    .map_err(db_err)?;
                rows
            };
            for mut row in rows {
                let mut flags = row.excluded & EX_FRONTMATTER;
                if row.content_len < next.min_chars {
                    flags |= EX_SHORT;
                }
                if in_excluded_folder(&rel_key(&row.rel), &folders) {
                    flags |= EX_FOLDER;
                }
                if flags == row.excluded {
                    continue;
                }
                let was_excluded = row.excluded != 0;
                row.excluded = flags;
                if was_excluded && flags == 0 {
                    // 变回参与复习：按新笔记处理，补一条 create 事件。
                    let (s, d) = initial_state();
                    let interval = due_interval(s, next.target_retention);
                    row.stability = s;
                    row.difficulty = d;
                    row.last_contact_ms = now;
                    row.due_ms = now.saturating_add(interval_ms(interval));
                    row.reviews = 0;
                    row.edits = 0;
                    insert_event(
                        &tx,
                        &row.rel,
                        now,
                        EventKind::Create,
                        Some(3),
                        s,
                        s,
                        d,
                        interval,
                        None,
                    )?;
                }
                save_note(&tx, &row)?;
            }
        }
        if target_changed {
            let target = next.target_retention;
            let updates: Vec<(i64, String)> = {
                let mut stmt = tx
                    .prepare(
                        "SELECT rel, stability, last_contact_ms FROM note WHERE excluded = 0 AND missing = 0",
                    )
                    .map_err(db_err)?;
                let rows = stmt
                    .query_map([], |row| {
                        let stability: f64 = row.get(1)?;
                        let last_contact_ms: i64 = row.get(2)?;
                        Ok((
                            last_contact_ms.saturating_add(interval_ms(due_interval(stability, target))),
                            row.get::<_, String>(0)?,
                        ))
                    })
                    .map_err(db_err)?;
                rows.collect::<rusqlite::Result<Vec<_>>>().map_err(db_err)?
            };
            let mut stmt = tx
                .prepare("UPDATE note SET due_ms = ?2 WHERE rel_key = ?1")
                .map_err(db_err)?;
            for (due_ms, rel) in updates {
                stmt.execute(params![rel_key(&rel), due_ms])
                    .map_err(db_err)?;
            }
        }
        tx.commit().map_err(db_err)?;
        self.settings = next.clone();
        Ok(next)
    }

    /// `VACUUM INTO` 一份备份到 `.kn/backups/`。
    fn backup(&mut self) -> Result<BackupInfo, String> {
        let dir = self.vault.join(".kn").join(BACKUP_DIR);
        fs::create_dir_all(&dir)
            .map_err(|e| format!("无法创建目录 {}：{e}", dir.display()))?;
        let now = system_now_ms();
        let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
        let mut name = format!("memory-{stamp}.db");
        let mut n = 1;
        while dir.join(&name).exists() {
            name = format!("memory-{stamp}-{n}.db");
            n += 1;
        }
        let path = dir.join(&name);
        let sql = format!(
            "VACUUM INTO '{}'",
            path.to_string_lossy().replace('\'', "''")
        );
        self.conn
            .execute_batch(&sql)
            .map_err(|e| format!("备份失败：{e}"))?;
        let bytes = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        set_meta(&self.conn, "last_backup_ms", &now.to_string())?;
        self.last_backup_ms = Some(now);
        let backups = fs::read_dir(&dir)
            .map_err(|e| format!("无法读取备份目录 {}：{e}", dir.display()))?
            .filter_map(Result::ok)
            .filter(|entry| entry.path().extension().is_some_and(|ext| ext == "db"))
            .filter_map(|entry| {
                entry.metadata().ok().and_then(|meta| {
                    meta.modified().ok().and_then(|modified| modified.duration_since(UNIX_EPOCH).ok())
                        .map(|modified| (entry.path(), modified, entry.path() == path))
                })
            })
            .collect::<Vec<_>>();
        let mut backups = backups;
        backups.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| b.2.cmp(&a.2)));
        for (old, _, _) in backups.into_iter().skip(10) {
            let _ = fs::remove_file(old);
        }
        Ok(BackupInfo {
            path: path.to_string_lossy().into_owned(),
            bytes,
            at_ms: now,
        })
    }

    /// 回溯的一批：未建档的建档，已建档但标记为 missing 的改回来。
    fn apply_backfill_batch(&mut self, items: &[Scanned]) -> Result<(), String> {
        let target = self.settings.target_retention;
        let merge_ms = self.settings.merge_minutes.saturating_mul(60_000);
        let folders = folder_keys(&self.settings);
        let tx = self.conn.transaction().map_err(db_err)?;
        for item in items {
            let key = rel_key(&item.rel);
            if let Some(mut row) = load_note(&tx, &key)? {
                if row.missing {
                    row.missing = false;
                    save_note(&tx, &row)?;
                }
                continue;
            }
            let flags = if item.unread {
                // 太大没读：按大小粗判不排除（只认文件夹规则）。
                if in_excluded_folder(&key, &folders) {
                    EX_FOLDER
                } else {
                    0
                }
            } else {
                exclusion_flags(&key, item.len, item.review_off, self.settings.min_chars, &folders)
            };
            let (s0, d0) = initial_state();
            let interval0 = due_interval(s0, target);
            // 最后修改时间早于创建时间（拷进来的笔记、从备份恢复的库）：创建时间不可信，
            // 只知道用户最后一次接触是修改那一刻，按它建档，曲线才有历史可画。
            let created_ms = item.created_ms.min(item.modified_ms);
            let mut row = NoteRow {
                rel: item.rel.clone(),
                stability: s0,
                difficulty: d0,
                last_contact_ms: item.modified_ms,
                due_ms: item.modified_ms.saturating_add(interval_ms(interval0)),
                created_ms,
                content_len: item.len,
                excluded: flags,
                missing: false,
                reviews: 0,
                edits: 0,
            };
            if flags == 0 {
                insert_event(
                    &tx,
                    &item.rel,
                    created_ms,
                    EventKind::Create,
                    Some(3),
                    s0,
                    s0,
                    d0,
                    interval0,
                    None,
                )?;
                if item.modified_ms.saturating_sub(created_ms) >= merge_ms {
                    // 创建之后隔了至少一个合并窗口才改过：补一条 edit 事件。
                    let elapsed = elapsed_days(item.created_ms, item.modified_ms);
                    let (s1, d1) = next_state(s0, d0, elapsed, 3);
                    let interval1 = due_interval(s1, target);
                    insert_event(
                        &tx,
                        &item.rel,
                        item.modified_ms,
                        EventKind::Edit,
                        Some(3),
                        s0,
                        s1,
                        d1,
                        interval1,
                        None,
                    )?;
                    row.stability = s1;
                    row.difficulty = d1;
                    row.due_ms = item.modified_ms.saturating_add(interval_ms(interval1));
                    row.edits = 1;
                }
            }
            save_note(&tx, &row)?;
        }
        tx.commit().map_err(db_err)?;
        Ok(())
    }

    /// 回溯结束：文件不在了的笔记标记 missing（不删），回来了的取消标记。
    fn reconcile_missing(&mut self, seen: &HashSet<String>) -> Result<(), String> {
        let rows: Vec<(String, String, bool)> = {
            let mut stmt = self
                .conn
                .prepare("SELECT rel, rel_key, missing FROM note")
                .map_err(db_err)?;
            let rows = stmt
                .query_map([], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, i64>(2)? != 0,
                    ))
                })
                .map_err(db_err)?;
            rows.collect::<rusqlite::Result<Vec<_>>>().map_err(db_err)?
        };
        let tx = self.conn.transaction().map_err(db_err)?;
        let mut stmt = tx
            .prepare("UPDATE note SET missing = ?2 WHERE rel_key = ?1")
            .map_err(db_err)?;
        for (rel, key, missing) in rows {
            // 扫描之后才新建或改名的文件不在 seen 里，回退到再查一次磁盘。
            let exists = seen.contains(&key) || self.vault.join(&rel).is_file();
            if exists == missing {
                stmt.execute(params![key, !exists]).map_err(db_err)?;
            }
        }
        drop(stmt);
        tx.commit().map_err(db_err)?;
        Ok(())
    }
}

// ───────────────────────── 曲线采样 ─────────────────────────

/// 一条记忆轨迹的起点：某次接触的时刻和那之后的稳定性。
#[derive(Clone, Copy)]
struct Trace {
    t0: i64,
    s: f64,
}

struct Segment {
    from: i64,
    to: i64,
    trace: Trace,
    /// 段尾是不是事件：事件段最后一个采样点落在事件时刻上（回升前的保留率）。
    tail: bool,
    end: CurvePoint,
}

fn curve_point(t_ms: i64, r: f64, phase: Phase, mark: Mark) -> CurvePoint {
    CurvePoint {
        t_ms,
        r,
        phase,
        mark,
    }
}

/// 历史段从 created_ms 画到 now（每个事件一个点），预测段从 now 画到 due_ms。
///
/// `horizon_days` 是焦点窗口：600 点不够分时，最近这么多天里的段保持每段 16–24 个点，
/// 更早的段按预算变稀。事件点永远不省（事件超过 298 个时只画最近的）。
fn build_curve_points(
    row: &NoteRow,
    events: &[CurveEvent],
    now: i64,
    horizon_days: i64,
    target: f64,
    retention_now: f64,
) -> Vec<CurvePoint> {
    // 起点、now、due 三个固定点；之后每个事件占两个点（事件点 + 它前面那个段尾采样）。
    const FIXED: usize = 3;
    let max_between = (MAX_CURVE_POINTS - FIXED) / 2;

    let past: Vec<&CurveEvent> = events.iter().filter(|e| e.at_ms <= now).collect();
    let kept: &[&CurveEvent] = if past.len() > max_between + 1 {
        &past[past.len() - (max_between + 1)..]
    } else {
        &past[..]
    };
    let thinned = kept.len() < past.len();
    let created = row.created_ms.min(now);

    let (start_t, start_is_event) = match kept.first() {
        Some(first) if thinned || first.at_ms < created => (first.at_ms, true),
        Some(first) if first.at_ms == created => (created, true),
        _ => (created, false),
    };
    let between: &[&CurveEvent] = if start_is_event {
        &kept[1..]
    } else {
        &kept[..]
    };

    let initial_s = init_stability(3);
    let start_point = if start_is_event {
        curve_point(start_t, 1.0, Phase::History, Mark::Event)
    } else {
        curve_point(
            start_t,
            forgetting_curve(elapsed_days(row.created_ms, start_t), initial_s),
            Phase::History,
            Mark::Sample,
        )
    };
    let mut trace = if start_is_event {
        Trace {
            t0: start_t,
            s: kept[0].stability_after,
        }
    } else {
        Trace {
            t0: row.created_ms,
            s: initial_s,
        }
    };

    let mut segments: Vec<Segment> = Vec::with_capacity(between.len() + 2);
    let mut prev = start_t;
    for event in between {
        segments.push(Segment {
            from: prev,
            to: event.at_ms,
            trace,
            tail: true,
            end: curve_point(event.at_ms, 1.0, Phase::History, Mark::Event),
        });
        prev = event.at_ms;
        trace = Trace {
            t0: event.at_ms,
            s: event.stability_after,
        };
    }
    // 当前这条轨迹：正常情况下就是最后一个事件的时刻和稳定性。
    let final_trace = if row.last_contact_ms >= prev && row.last_contact_ms <= now {
        Trace {
            t0: row.last_contact_ms,
            s: row.stability,
        }
    } else {
        trace
    };
    segments.push(Segment {
        from: prev,
        to: now,
        trace: final_trace,
        tail: false,
        end: curve_point(now, retention_now, Phase::History, Mark::Now),
    });
    if row.due_ms > now {
        segments.push(Segment {
            from: now,
            to: row.due_ms,
            trace: final_trace,
            tail: false,
            end: curve_point(row.due_ms, target, Phase::Forecast, Mark::Due),
        });
    }

    // 采样点数：预算够就每段 16–24（按时长分配）；不够时先保焦点窗口里的段。
    let budget = MAX_CURVE_POINTS - FIXED - between.len();
    let longest = segments
        .iter()
        .map(|seg| seg.to.saturating_sub(seg.from))
        .max()
        .unwrap_or(0);
    let horizon_start = now.saturating_sub(horizon_days.max(0).saturating_mul(DAY_MS));
    let desired: Vec<usize> = segments
        .iter()
        .map(|seg| {
            let span = seg.to.saturating_sub(seg.from);
            if span <= 0 {
                0
            } else {
                let extra = (CURVE_MAX_SAMPLES - CURVE_MIN_SAMPLES) as f64 * span as f64
                    / longest as f64;
                CURVE_MIN_SAMPLES + extra.round() as usize
            }
        })
        .collect();
    let base: Vec<usize> = segments
        .iter()
        .map(|seg| usize::from(seg.tail && seg.to > seg.from))
        .collect();
    let counts: Vec<usize> = if desired.iter().sum::<usize>() <= budget {
        desired.clone()
    } else {
        let extra = budget - base.iter().sum::<usize>();
        let weights: Vec<f64> = (0..segments.len())
            .map(|i| {
                let weight = if segments[i].to > horizon_start {
                    1.0
                } else {
                    CURVE_OLD_WEIGHT
                };
                weight * (desired[i] - base[i]) as f64
            })
            .collect();
        let weight_total: f64 = weights.iter().sum();
        (0..segments.len())
            .map(|i| {
                let share = if weight_total > 0.0 {
                    (weights[i] * extra as f64 / weight_total).floor() as usize
                } else {
                    0
                };
                base[i] + share
            })
            .collect()
    };

    let exp_m1 = CURVE_SPACING.exp_m1();
    let mut points = Vec::with_capacity(MAX_CURVE_POINTS.min(64 + between.len() * 2));
    points.push(start_point);
    for (i, seg) in segments.iter().enumerate() {
        let n = counts[i];
        let span = seg.to.saturating_sub(seg.from) as f64;
        let phase = if seg.to > now {
            Phase::Forecast
        } else {
            Phase::History
        };
        // 段尾是 now / due 时，最后一个采样点让给锚点本身。
        let steps = if seg.tail { n } else { n + 1 };
        let mut last_t = seg.from;
        for j in 1..=n {
            let x = (CURVE_SPACING * j as f64 / steps as f64).exp_m1() / exp_m1;
            let t = seg.from + (span * x).round() as i64;
            if t <= last_t || (!seg.tail && t >= seg.to) {
                continue;
            }
            last_t = t;
            points.push(curve_point(
                t,
                forgetting_curve(elapsed_days(seg.trace.t0, t), seg.trace.s),
                phase,
                Mark::Sample,
            ));
        }
        points.push(seg.end.clone());
    }

    if row.due_ms <= now {
        // 已逾期：due 点落在历史里（保留率穿过目标线的那一刻），没有向未来的预测段。
        points.retain(|p| !(p.mark == Mark::Sample && p.t_ms == row.due_ms));
        let at = points.partition_point(|p| p.t_ms <= row.due_ms);
        points.insert(
            at,
            curve_point(row.due_ms, target, Phase::Forecast, Mark::Due),
        );
    }
    points
}

// ───────────────────────── 回溯 ─────────────────────────

/// 把库里的 `.md` 文件扫一遍：未建档的按文件时间建档，文件没了的标记 missing。
fn backfill(state: &MemoryState, vault: &Path, generation: u64, app: Option<&AppHandle>) {
    let is_current = || state.shared.generation.load(Ordering::SeqCst) == generation;
    let finish = || {
        if is_current() {
            state.shared.backfilling.store(false, Ordering::SeqCst);
            emit(app, "backfill-done");
        }
    };

    let files = match walk_markdown(vault) {
        Ok(files) => files,
        Err(e) => {
            eprintln!("[kn] 记忆回溯失败：{e}");
            finish();
            return;
        }
    };

    let mut seen: HashSet<String> = HashSet::with_capacity(files.len());
    let mut processed = 0usize;
    for chunk in files.chunks(BACKFILL_BATCH) {
        if !is_current() {
            return;
        }
        // 读文件在锁外；写库才加锁，一批一个事务。
        let scanned: Vec<Scanned> = chunk
            .iter()
            .filter_map(|path| scan_file(vault, path))
            .collect();
        for item in &scanned {
            seen.insert(rel_key(&item.rel));
        }
        match state.with_generation(generation, |db| db.apply_backfill_batch(&scanned)) {
            Ok(Some(())) => {}
            Ok(None) => return,
            Err(e) => {
                eprintln!("[kn] 记忆回溯失败：{e}");
                finish();
                return;
            }
        }
        processed += chunk.len();
        if processed % BACKFILL_BATCH == 0 {
            emit(app, "backfill");
        }
    }

    if is_current() {
        if let Err(e) = state.with_generation(generation, |db| db.reconcile_missing(&seen)) {
            eprintln!("[kn] 记忆回溯失败：{e}");
        }
    }
    finish();
}

// ───────────────────────── 托管状态 ─────────────────────────

struct Shared {
    db: Mutex<Option<Db>>,
    backfilling: AtomicBool,
    /// 每次打开 / 关闭加一；回溯线程据此判断自己是否过期。
    generation: AtomicU64,
}

/// 交给 Tauri 托管的状态。克隆出来的副本共享同一个库。
#[derive(Clone)]
pub struct MemoryState {
    shared: Arc<Shared>,
}

const AUTO_BACKUP_KEY: &str = "auto_backup";

impl Default for MemoryState {
    fn default() -> Self {
        Self::new()
    }
}

impl MemoryState {
    pub fn new() -> Self {
        Self {
            shared: Arc::new(Shared {
                db: Mutex::new(None),
                backfilling: AtomicBool::new(false),
                generation: AtomicU64::new(0),
            }),
        }
    }

    pub fn auto_backup_enabled(&self) -> bool {
        self.lock()
            .as_ref()
            .and_then(|db| db.conn.query_row("SELECT value FROM meta WHERE key = ?1", [AUTO_BACKUP_KEY], |row| row.get::<_, String>(0)).ok())
            .map(|value| value != "0")
            .unwrap_or(true)
    }

    pub fn set_auto_backup(&self, enabled: bool) -> Result<(), String> {
        self.with_db(|db| set_meta(&db.conn, AUTO_BACKUP_KEY, if enabled { "1" } else { "0" }))
    }

    pub fn maybe_auto_backup(&self, app: Option<&AppHandle>) -> Result<Option<BackupInfo>, String> {
        let info = self.with_db(|db| {
            let enabled = db.conn.query_row("SELECT value FROM meta WHERE key = ?1", [AUTO_BACKUP_KEY], |row| row.get::<_, String>(0)).map(|value| value != "0").unwrap_or(true);
            if !enabled || db.last_backup_ms.is_some_and(|at| system_now_ms().saturating_sub(at) < DAY_MS) {
                return Ok(None);
            }
            db.backup().map(Some)
        })?;
        if info.is_some() { emit(app, "backup"); }
        Ok(info)
    }

    /// 拿锁；即使锁被毒化也继续用，命令不该跟着崩。
    fn lock(&self) -> MutexGuard<'_, Option<Db>> {
        self.shared.db.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn with_db<T>(&self, f: impl FnOnce(&mut Db) -> Result<T, String>) -> Result<T, String> {
        let mut guard = self.lock();
        let db = guard.as_mut().ok_or_else(|| NOT_OPEN.to_string())?;
        f(db)
    }

    /// 和 [`Self::with_db`] 一样，但库已经换过了就返回 `Ok(None)`。
    fn with_generation<T>(
        &self,
        generation: u64,
        f: impl FnOnce(&mut Db) -> Result<T, String>,
    ) -> Result<Option<T>, String> {
        let mut guard = self.lock();
        if self.shared.generation.load(Ordering::SeqCst) != generation {
            return Ok(None);
        }
        match guard.as_mut() {
            Some(db) => f(db).map(Some),
            None => Ok(None),
        }
    }

    /// 打开（必要时创建）`<vault>/.kn/memory.db`，并在后台回溯整个库。
    pub fn open(&self, vault: &Path, app: Option<&AppHandle>) -> Result<MemoryStatus, String> {
        self.close();
        let db = Db::open(vault)?;
        let recovered = db.corrupt_recovered;
        let generation = self.shared.generation.fetch_add(1, Ordering::SeqCst) + 1;
        let vault = vault.to_path_buf();
        *self.lock() = Some(db);
        self.shared.backfilling.store(true, Ordering::SeqCst);

        let state = self.clone();
        let handle = app.cloned();
        let spawned = std::thread::Builder::new()
            .name("kn-memory-backfill".into())
            .spawn(move || backfill(&state, &vault, generation, handle.as_ref()));
        if let Err(e) = spawned {
            eprintln!("[kn] 无法启动记忆回溯线程：{e}");
            self.shared.backfilling.store(false, Ordering::SeqCst);
        }
        if recovered {
            emit(app, "recovered");
        }
        Ok(self.status())
    }

    pub fn close(&self) {
        self.shared.generation.fetch_add(1, Ordering::SeqCst);
        self.shared.backfilling.store(false, Ordering::SeqCst);
        let db = self.lock().take();
        drop(db);
    }

    pub fn status(&self) -> MemoryStatus {
        let backfilling = self.shared.backfilling.load(Ordering::SeqCst);
        match self.lock().as_ref() {
            Some(db) => db.status(backfilling),
            None => MemoryStatus {
                vault: None,
                tracked: 0,
                excluded: 0,
                missing: 0,
                backfilling: false,
                corrupt_recovered: false,
                db_bytes: 0,
                last_backup_ms: None,
                settings: MemorySettings::default(),
            },
        }
    }

    /// 应用保存了一篇笔记。
    pub fn touch(
        &self,
        app: Option<&AppHandle>,
        path: &str,
        content: &str,
        changed_chars: i64,
        now: i64,
    ) -> Result<MemoryNote, String> {
        let (note, notify) =
            self.with_db(|db| db.touch(path, content, changed_chars, now))?;
        if notify {
            emit(app, "touch");
        }
        Ok(note)
    }

    /// 显式复习并打分（1 忘记 / 2 模糊 / 3 记得 / 4 太简单）。
    pub fn review(
        &self,
        app: Option<&AppHandle>,
        path: &str,
        rating: i64,
        now: i64,
    ) -> Result<ReviewOutcome, String> {
        let outcome = self.with_db(|db| db.review(path, rating, now))?;
        emit(app, "review");
        Ok(outcome)
    }

    /// 笔记（或文件夹）被删掉了：删掉它的状态和事件。
    pub fn forget(&self, app: Option<&AppHandle>, path: &str) -> Result<(), String> {
        let removed = self.with_db(|db| db.forget(path))?;
        if removed {
            emit(app, "forget");
        }
        Ok(())
    }

    /// 笔记或文件夹改名 / 移动。
    pub fn rename(
        &self,
        app: Option<&AppHandle>,
        old_path: &str,
        new_path: &str,
    ) -> Result<(), String> {
        let moved = self.with_db(|db| db.rename(old_path, new_path))?;
        if moved {
            emit(app, "rename");
        }
        Ok(())
    }

    pub fn curve(
        &self,
        path: &str,
        now: i64,
        horizon_days: i64,
    ) -> Result<MemoryCurve, String> {
        self.with_db(|db| db.curve(path, now, horizon_days))
    }

    pub fn due(&self, now: i64, day_start: i64) -> Result<DueList, String> {
        self.with_db(|db| db.due(now, day_start))
    }

    pub fn forecast(&self, days: i64, now: i64, day_start: i64) -> Result<Forecast, String> {
        self.with_db(|db| db.forecast(days, now, day_start))
    }

    pub fn overview(
        &self,
        now: i64,
        day_start: i64,
        tz_offset_ms: i64,
    ) -> Result<MemoryOverview, String> {
        let backfilling = self.shared.backfilling.load(Ordering::SeqCst);
        self.with_db(|db| db.overview(now, day_start, tz_offset_ms, backfilling))
    }

    pub fn briefs(&self, now: i64) -> Result<Vec<MemoryBrief>, String> {
        self.with_db(|db| db.briefs(now))
    }

    /// 还没打开库时返回默认设置。
    pub fn settings(&self) -> MemorySettings {
        self.lock()
            .as_ref()
            .map(|db| db.settings.clone())
            .unwrap_or_default()
    }

    pub fn set_settings(
        &self,
        app: Option<&AppHandle>,
        settings: &Value,
    ) -> Result<MemorySettings, String> {
        let applied = self.with_db(|db| db.set_settings(settings, system_now_ms()))?;
        emit(app, "settings");
        Ok(applied)
    }

    pub fn backup(&self, app: Option<&AppHandle>) -> Result<BackupInfo, String> {
        let info = self.with_db(|db| db.backup())?;
        emit(app, "backup");
        Ok(info)
    }

    /// 等回溯结束（测试用）。超时返回 `false`。
    #[cfg(test)]
    fn wait_backfill(&self, timeout: Duration) -> bool {
        let deadline = std::time::Instant::now() + timeout;
        while self.shared.backfilling.load(Ordering::SeqCst) {
            if std::time::Instant::now() >= deadline {
                return false;
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        true
    }
}

// ───────────────────────── 命令 ─────────────────────────

#[tauri::command]
pub fn memory_open(
    app: AppHandle,
    state: State<'_, MemoryState>,
    vault: String,
) -> Result<MemoryStatus, String> {
    state.open(Path::new(&vault), Some(&app))
}

#[tauri::command]
pub fn memory_close(state: State<'_, MemoryState>) {
    state.close();
}

#[tauri::command]
pub fn memory_status(state: State<'_, MemoryState>) -> MemoryStatus {
    state.status()
}

#[tauri::command]
pub fn memory_touch(
    app: AppHandle,
    state: State<'_, MemoryState>,
    path: String,
    content: String,
    changed_chars: f64,
    now_ms: Option<i64>,
) -> Result<MemoryNote, String> {
    let changed_chars = changed_chars.max(0.0).round() as i64;
    state.touch(
        Some(&app),
        &path,
        &content,
        changed_chars,
        now_ms.unwrap_or_else(system_now_ms),
    )
}

#[tauri::command]
pub fn memory_review(
    app: AppHandle,
    state: State<'_, MemoryState>,
    path: String,
    rating: i64,
    now_ms: Option<i64>,
) -> Result<ReviewOutcome, String> {
    state.review(Some(&app), &path, rating, now_ms.unwrap_or_else(system_now_ms))
}

#[tauri::command]
pub fn memory_forget(
    app: AppHandle,
    state: State<'_, MemoryState>,
    path: String,
) -> Result<(), String> {
    state.forget(Some(&app), &path)
}

#[tauri::command]
pub fn memory_rename(
    app: AppHandle,
    state: State<'_, MemoryState>,
    old_path: String,
    new_path: String,
) -> Result<(), String> {
    state.rename(Some(&app), &old_path, &new_path)
}

#[tauri::command]
pub fn memory_curve(
    state: State<'_, MemoryState>,
    path: String,
    now_ms: Option<i64>,
    horizon_days: Option<f64>,
) -> Result<MemoryCurve, String> {
    let horizon = horizon_days.map(|d| d.round() as i64).unwrap_or(30);
    state.curve(&path, now_ms.unwrap_or_else(system_now_ms), horizon)
}

#[tauri::command]
pub fn memory_due(
    state: State<'_, MemoryState>,
    now_ms: i64,
    day_start_ms: i64,
) -> Result<DueList, String> {
    state.due(now_ms, day_start_ms)
}

#[tauri::command]
pub fn memory_forecast(
    state: State<'_, MemoryState>,
    days: i64,
    now_ms: i64,
    day_start_ms: i64,
) -> Result<Forecast, String> {
    state.forecast(days, now_ms, day_start_ms)
}

#[tauri::command]
pub fn memory_overview(
    state: State<'_, MemoryState>,
    now_ms: i64,
    day_start_ms: i64,
    tz_offset_ms: i64,
) -> Result<MemoryOverview, String> {
    state.overview(now_ms, day_start_ms, tz_offset_ms)
}

#[tauri::command]
pub fn memory_briefs(state: State<'_, MemoryState>, now_ms: i64) -> Result<Vec<MemoryBrief>, String> {
    state.briefs(now_ms)
}

#[tauri::command]
pub fn memory_settings(state: State<'_, MemoryState>) -> MemorySettings {
    state.settings()
}

#[tauri::command]
pub fn memory_set_settings(
    app: AppHandle,
    state: State<'_, MemoryState>,
    settings: Value,
) -> Result<MemorySettings, String> {
    state.set_settings(Some(&app), &settings)
}

#[tauri::command]
pub fn memory_backup(
    app: AppHandle,
    state: State<'_, MemoryState>,
) -> Result<BackupInfo, String> {
    state.backup(Some(&app))
}

#[tauri::command]
pub fn memory_backup_settings(state: State<'_, MemoryState>) -> bool {
    state.auto_backup_enabled()
}

#[tauri::command]
pub fn memory_set_backup_settings(state: State<'_, MemoryState>, enabled: bool) -> Result<(), String> {
    state.set_auto_backup(enabled)
}

#[tauri::command]
pub fn memory_maybe_backup(app: AppHandle, state: State<'_, MemoryState>) -> Result<Option<BackupInfo>, String> {
    state.maybe_auto_backup(Some(&app))
}

// ───────────────────────── 测试 ─────────────────────────

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs::{self, File, FileTimes};
    use std::os::windows::fs::FileTimesExt;
    use std::sync::atomic::{AtomicU64, Ordering as AtomicOrdering};
    use std::time::SystemTime;

    const T0: i64 = 1_700_000_000_000;
    const LONG: &str = "这是一篇用来测试记忆模型的笔记，内容足够长，去掉空白之后仍然超过五十个字符，可以正常参与复习规划，不会被最短字数规则排除掉。";

    static COUNTER: AtomicU64 = AtomicU64::new(0);

    struct TempVault {
        dir: PathBuf,
    }

    impl TempVault {
        fn new(name: &str) -> Self {
            let nanos = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let n = COUNTER.fetch_add(1, AtomicOrdering::SeqCst);
            let dir = std::env::temp_dir().join(format!(
                "kn-memory-{name}-{}-{nanos}-{n}",
                std::process::id()
            ));
            fs::create_dir_all(&dir).unwrap();
            Self { dir }
        }

        fn path(&self) -> &Path {
            &self.dir
        }

        fn write(&self, rel: &str, content: &str) -> PathBuf {
            let path = self.dir.join(rel);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, content).unwrap();
            path
        }
    }

    impl Drop for TempVault {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.dir);
        }
    }

    fn open(vault: &TempVault) -> Db {
        Db::open(vault.path()).expect("打开记忆库")
    }

    fn approx(a: f64, b: f64, eps: f64) -> bool {
        (a - b).abs() <= eps
    }

    fn set_times(path: &Path, created_ms: i64, modified_ms: i64) {
        let file = File::options().write(true).open(path).unwrap();
        let created = UNIX_EPOCH + Duration::from_millis(created_ms as u64);
        let modified = UNIX_EPOCH + Duration::from_millis(modified_ms as u64);
        file.set_times(
            FileTimes::new()
                .set_created(created)
                .set_modified(modified),
        )
        .unwrap();
    }

    #[test]
    fn forgetting_curve_matches_fsrs6_reference_points() {
        for s in [0.5, 2.3065, 10.0, 100.0] {
            assert!(approx(forgetting_curve(0.0, s), 1.0, 1e-12));
            assert!(
                approx(forgetting_curve(s, s), 0.9, 1e-9),
                "R(S, S) 应该正好是 0.9"
            );
            assert!(approx(next_interval(s, 0.9), s, 1e-9));
        }
        let s = 2.3065;
        let mut last = 1.0;
        for step in 1..=200 {
            let r = forgetting_curve(s * step as f64 / 20.0, s);
            assert!(r < last, "保留率应该随时间单调下降");
            last = r;
        }
        for target in [0.7, 0.8, 0.9, 0.95, 0.98] {
            let t = next_interval(s, target);
            assert!(approx(forgetting_curve(t, s), target, 1e-9));
        }
        assert!(forgetting_curve(5.0, 20.0) > forgetting_curve(5.0, 5.0));
        assert_eq!(forgetting_curve(-3.0, s), 1.0);
        assert_eq!(due_interval(0.05, 0.9), 1.0);
    }

    #[test]
    fn initial_state_matches_fsrs6_formula() {
        let (s, d) = initial_state();
        assert!(approx(s, W[2], 1e-12));
        assert!(approx(d, W[4] - (W[5] * 2.0).exp() + 1.0, 1e-12));
        assert!(approx(d, 2.1189, 1e-3));
    }

    #[test]
    fn next_state_matches_reference_formulas() {
        let (s, d) = (2.3065, 2.1189);
        let elapsed = 10.0;
        let r = forgetting_curve(elapsed, s);
        let (s3, _) = next_state(s, d, elapsed, 3);
        let expected = s
            * ((W[8].exp() * (11.0 - d) * s.powf(-W[9]) * (((1.0 - r) * W[10]).exp() - 1.0))
                + 1.0);
        assert!(approx(s3, expected, 1e-9));

        let (s1, _) = next_state(s, d, elapsed, 1);
        assert!(s1 < s, "忘记之后稳定性下降");
        assert!(s1 <= s / (W[17] * W[18]).exp() + 1e-12);

        let stability: Vec<f64> = (1..=4).map(|g| next_state(s, d, elapsed, g).0).collect();
        for pair in stability.windows(2) {
            assert!(pair[0] < pair[1], "评分越高稳定性越大");
        }
        let difficulty: Vec<f64> = (1..=4).map(|g| next_state(s, d, elapsed, g).1).collect();
        for pair in difficulty.windows(2) {
            assert!(pair[0] > pair[1], "评分越高难度越低");
        }

        let (short, _) = next_state(s, d, 0.0, 1);
        assert!(short < s, "同一次接触里忘记，稳定性也要下降");
    }

    #[test]
    fn first_touch_creates_note_with_initial_state() {
        let vault = TempVault::new("create");
        let mut db = open(&vault);
        let (note, notify) = db.touch("a.md", LONG, 100, T0).unwrap();
        assert!(notify);
        let (s0, d0) = initial_state();
        assert!(approx(note.stability, s0, 1e-12));
        assert!(approx(note.difficulty, d0, 1e-12));
        assert_eq!(note.created_ms, T0);
        assert_eq!(note.last_contact_ms, T0);
        assert_eq!(note.due_ms, T0 + interval_ms(due_interval(s0, 0.9)));
        assert!(approx(note.retention, 1.0, 1e-12));
        assert_eq!((note.reviews, note.edits), (0, 0));
        assert!(!note.excluded && !note.missing);

        let curve = db.curve("a.md", T0, 30).unwrap();
        assert_eq!(curve.events.len(), 1);
        assert_eq!(curve.events[0].kind, EventKind::Create);
        assert!(approx(curve.stability, s0, 1e-12));
        assert!(approx(curve.retention_now, 1.0, 1e-12));
        assert!(approx(curve.interval_days, due_interval(s0, 0.9), 1e-9));
        assert_eq!(curve.preview_intervals.len(), 4);
    }

    #[test]
    fn edit_outside_merge_window_counts_as_a_review() {
        let vault = TempVault::new("edit");
        let mut db = open(&vault);
        let (first, _) = db.touch("a.md", LONG, 100, T0).unwrap();
        let at = T0 + 3 * DAY_MS;
        let (second, notify) = db.touch("a.md", LONG, 120, at).unwrap();
        assert!(notify);
        let (s1, d1) = next_state(first.stability, first.difficulty, 3.0, 3);
        assert!(approx(second.stability, s1, 1e-9));
        assert!(approx(second.difficulty, d1, 1e-9));
        assert!(second.stability > first.stability);
        assert_eq!(second.last_contact_ms, at);
        assert_eq!(second.due_ms, at + interval_ms(due_interval(s1, 0.9)));
        assert!(second.due_ms > first.due_ms);
        assert!(approx(second.retention, 1.0, 1e-12));
        assert_eq!(second.edits, 1);

        let curve = db.curve("a.md", at, 30).unwrap();
        assert_eq!(curve.events.len(), 2);
        assert_eq!(curve.events[1].kind, EventKind::Edit);
        assert_eq!(curve.events[1].changed_chars, Some(120));
        assert!(approx(curve.events[1].stability_before, first.stability, 1e-9));
        assert!(approx(curve.events[1].stability_after, s1, 1e-9));
    }

    #[test]
    fn edits_inside_merge_window_are_merged() {
        let vault = TempVault::new("merge");
        let mut db = open(&vault);
        db.touch("a.md", LONG, 100, T0).unwrap();
        let (merged, notify) = db.touch("a.md", LONG, 300, T0 + 10 * 60_000).unwrap();
        assert!(!notify);
        assert_eq!(merged.edits, 0);
        assert!(approx(merged.stability, initial_state().0, 1e-12));
        let (again, notify) = db.touch("a.md", LONG, 300, T0 + 29 * 60_000).unwrap();
        assert!(!notify);
        assert_eq!(again.edits, 0);

        // 窗口的边界：正好 30 分钟算新的一次接触。
        let (later, notify) = db.touch("a.md", LONG, 50, T0 + 30 * 60_000).unwrap();
        assert!(notify);
        assert_eq!(later.edits, 1);
        let curve = db.curve("a.md", T0 + 30 * 60_000, 30).unwrap();
        assert_eq!(curve.events.len(), 2);
        assert_eq!(curve.events[1].changed_chars, Some(50));
    }

    #[test]
    fn tiny_edit_does_not_count() {
        let vault = TempVault::new("tiny");
        let mut db = open(&vault);
        db.touch("a.md", LONG, 100, T0).unwrap();
        let (tiny, notify) = db.touch("a.md", LONG, 19, T0 + 2 * DAY_MS).unwrap();
        assert!(!notify);
        assert_eq!(tiny.edits, 0);
        assert_eq!(tiny.last_contact_ms, T0);
        let (enough, notify) = db.touch("a.md", LONG, 20, T0 + 2 * DAY_MS).unwrap();
        assert!(notify);
        assert_eq!(enough.edits, 1);
    }

    #[test]
    fn short_notes_are_excluded_until_they_grow() {
        let vault = TempVault::new("short");
        let mut db = open(&vault);
        let (short, _) = db.touch("s.md", "太短", 10, T0).unwrap();
        assert!(short.excluded);
        assert!(db.curve("s.md", T0, 30).unwrap().events.is_empty());
        assert!(db.review("s.md", 3, T0).is_err());
        assert!(db.briefs(T0).unwrap().is_empty());

        let (grown, notify) = db.touch("s.md", LONG, 60, T0 + DAY_MS).unwrap();
        assert!(!grown.excluded);
        assert!(notify);
        assert_eq!(db.curve("s.md", T0 + DAY_MS, 30).unwrap().events.len(), 1);
        assert_eq!(db.briefs(T0 + DAY_MS).unwrap().len(), 1);
        let status = db.status(false);
        assert_eq!((status.tracked, status.excluded), (1, 0));
    }

    #[test]
    fn review_ratings_order_intervals_and_keep_target() {
        let vault = TempVault::new("ratings");
        let mut db = open(&vault);
        let now = T0 + 10 * DAY_MS;
        let mut outcomes = Vec::new();
        for rating in 1..=4 {
            let rel = format!("r{rating}.md");
            let (note, _) = db.touch(&rel, LONG, 100, T0).unwrap();
            let outcome = db.review(&rel, rating, now).unwrap();
            assert!(approx(outcome.stability_before, note.stability, 1e-12));
            assert_eq!(
                outcome.note.due_ms,
                now + interval_ms(due_interval(outcome.stability_after, 0.9))
            );
            assert_eq!(outcome.note.reviews, 1);
            assert!(approx(outcome.note.retention, 1.0, 1e-12));
            if outcome.note.due_ms - now > DAY_MS {
                let days = (outcome.note.due_ms - now) as f64 / DAY_MS as f64;
                assert!(
                    approx(forgetting_curve(days, outcome.stability_after), 0.9, 1e-6),
                    "到期日的保留率应该正好是目标值"
                );
            } else {
                assert_eq!(outcome.note.due_ms - now, DAY_MS, "间隔至少一天");
            }
            outcomes.push(outcome);
        }
        for pair in outcomes.windows(2) {
            assert!(pair[0].stability_after < pair[1].stability_after);
            assert!(pair[0].note.due_ms < pair[1].note.due_ms, "评分越高间隔越长");
        }
        assert!(outcomes[0].stability_after < outcomes[0].stability_before);

        let curve = db.curve("r3.md", now, 30).unwrap();
        let last = curve.events.last().unwrap();
        assert_eq!(last.kind, EventKind::Review);
        assert_eq!(last.rating, Some(3));
        for pair in curve.preview_intervals.windows(2) {
            assert!(pair[0] <= pair[1]);
        }
        assert!(db.review("r3.md", 0, now).is_err());
        assert!(db.review("r3.md", 5, now).is_err());
        assert!(db.review("missing.md", 3, now).is_err());
    }

    #[test]
    fn lapse_on_the_same_day_reduces_stability() {
        let vault = TempVault::new("lapse");
        let mut db = open(&vault);
        db.touch("a.md", LONG, 100, T0).unwrap();
        let first = db.review("a.md", 3, T0 + 5 * DAY_MS).unwrap();
        let second = db.review("a.md", 1, T0 + 5 * DAY_MS).unwrap();
        assert!(second.stability_after < first.stability_after);
        let (expected, _) = next_state(first.stability_after, first.difficulty_after, 0.0, 1);
        assert!(approx(second.stability_after, expected, 1e-9));
    }

    #[test]
    fn due_list_is_urgent_first_and_respects_daily_limit() {
        let vault = TempVault::new("due");
        let mut db = open(&vault);
        let day_start = T0;
        let now = T0 + 3_600_000;
        db.touch("a.md", LONG, 100, T0 - 10 * DAY_MS).unwrap();
        db.touch("b.md", LONG, 100, T0 - 10 * DAY_MS).unwrap();
        db.touch("c.md", LONG, 100, T0 - 10 * DAY_MS).unwrap();
        db.touch("c.md", LONG, 100, T0 - 9 * DAY_MS).unwrap();

        db.set_settings(&json!({ "dailyLimit": 2 }), T0).unwrap();
        let due = db.due(now, day_start).unwrap();
        assert_eq!(due.total, 3);
        assert_eq!(due.limit, Some(2));
        assert_eq!(due.items.len(), 2);
        assert_eq!(due.deferred, 1);
        assert_eq!(due.reviewed_today, 0);
        assert_eq!(due.items[0].rel, "a.md");
        assert!(due.items[0].retention <= due.items[1].retention);
        assert!(due.items[0].overdue_days > 0);
        assert!(due.items[0].is_new);
        assert_eq!(due.items[1].rel, "b.md");

        // 今天复习一篇之后，容量少一个。
        db.review("a.md", 3, now).unwrap();
        let due = db.due(now + 1000, day_start).unwrap();
        assert_eq!(due.reviewed_today, 1);
        assert_eq!(due.total, 2);
        assert_eq!(due.items.len(), 1);
        assert_eq!(due.items[0].rel, "b.md");

        // 不限量。
        db.set_settings(&json!({ "dailyLimit": 0 }), T0).unwrap();
        let due = db.due(now + 1000, day_start).unwrap();
        assert_eq!(due.items.len(), 2);
        assert_eq!(due.limit, None);
        assert_eq!(due.deferred, 0);
        assert_eq!(due.items[1].rel, "c.md");
        assert!(
            due.items[1].stability > due.items[0].stability,
            "c.md 多了一次编辑，稳定性更高"
        );
    }

    #[test]
    fn forecast_counts_only_days_before_today_as_overdue() {
        let vault = TempVault::new("forecast-overdue");
        let mut db = open(&vault);
        let day_start = T0;
        let now = T0 + 8 * 3_600_000;
        db.touch("昨天.md", LONG, 100, T0 - DAY_MS).unwrap();
        db.touch("今天早上.md", LONG, 100, T0).unwrap();
        // 把到期日直接钉在当天的两个边界上：昨天 23:59:59 和今天 00:01。
        for (rel, due) in [("昨天.md", day_start - 1), ("今天早上.md", day_start + 60_000)] {
            db.conn
                .execute(
                    "UPDATE note SET due_ms = ?1 WHERE rel = ?2",
                    params![due, rel],
                )
                .unwrap();
        }

        let forecast = db.forecast(7, now, day_start).unwrap();
        assert_eq!(forecast.overdue, 1, "只有昨天到期的那篇算逆期");
        assert_eq!(forecast.days[0].count, 2, "两篇都排在今天");
        assert_eq!(forecast.days.iter().skip(1).map(|d| d.count).sum::<i64>(), 0);
    }

    #[test]
    fn forecast_matches_due_dates_and_balances_load() {
        let vault = TempVault::new("forecast");
        let mut db = open(&vault);
        let day_start = T0;
        let now = T0 + 3_600_000;
        for i in 0..6 {
            db.touch(&format!("n{i}.md"), LONG, 100, T0 - 10 * DAY_MS)
                .unwrap();
        }

        db.set_settings(&json!({ "dailyLimit": 0 }), now).unwrap();
        let forecast = db.forecast(30, now, day_start).unwrap();
        assert_eq!(forecast.days.len(), 30);
        assert_eq!(forecast.limit, None);
        assert_eq!(forecast.overdue, 6);
        assert_eq!(forecast.days[0].day_start_ms, day_start);
        assert_eq!(forecast.days[0].count, 6);
        assert_eq!(forecast.overflow, 0);
        assert!(forecast.days.iter().skip(1).all(|d| d.count == 0));

        // 限额 2：每天最多 2 篇，其余顺延。
        db.set_settings(&json!({ "dailyLimit": 2 }), now).unwrap();
        let forecast = db.forecast(30, now, day_start).unwrap();
        assert_eq!(forecast.limit, Some(2));
        assert_eq!(forecast.days[0].count, 2);
        assert_eq!(forecast.days[0].postponed_out, 4);
        assert_eq!(forecast.days[1].count, 2);
        assert_eq!(forecast.days[1].postponed_in, 2);
        assert_eq!(forecast.days[1].postponed_out, 2);
        assert_eq!(forecast.days[2].count, 2);
        assert_eq!(forecast.days[2].postponed_in, 2);
        assert_eq!(forecast.days[2].postponed_out, 0);
        assert_eq!(forecast.overflow, 0);
        assert!(forecast.days.iter().all(|d| d.count <= 2));
        // 预测不改动库里的到期日。
        let due = db.due(now, day_start).unwrap();
        assert_eq!(due.total, 6);
        assert_eq!(due.items.len(), 2);

        // 复习之后到期日推得很远：30 天的窗口里一篇都没有。
        for i in 0..6 {
            db.review(&format!("n{i}.md"), 4, now + i).unwrap();
        }
        let forecast = db.forecast(30, now, day_start).unwrap();
        assert_eq!(forecast.overdue, 0);
        assert_eq!(forecast.days.iter().map(|d| d.count).sum::<i64>(), 0);
        assert_eq!(forecast.overflow, 0);
        assert_eq!(db.due(now + 10, day_start).unwrap().total, 0);

        // 窗口装不下：61 篇同一天到期，限额 2，30 天只能排 60 篇。
        let overflow_vault = TempVault::new("overflow");
        let mut db = open(&overflow_vault);
        for i in 0..61 {
            db.touch(&format!("m{i}.md"), LONG, 100, T0 - 10 * DAY_MS)
                .unwrap();
        }
        db.set_settings(&json!({ "dailyLimit": 2 }), now).unwrap();
        let forecast = db.forecast(30, now, day_start).unwrap();
        let planned: i64 = forecast.days.iter().map(|d| d.count).sum();
        assert_eq!(planned, 60);
        assert_eq!(forecast.overflow, 1);
        assert!(forecast.days.iter().all(|d| d.count == 2));
        assert_eq!(forecast.days[0].postponed_in, 0);
        assert!(forecast.days.iter().skip(1).all(|d| d.postponed_in == 2));
        assert_eq!(forecast.days[29].postponed_out, 1);
    }

    #[test]
    fn overview_reports_strength_streak_and_at_risk() {
        let vault = TempVault::new("overview");
        let mut db = open(&vault);
        let day_start = T0;
        let now = T0 + 12 * 3_600_000;
        let s0 = initial_state().0;
        db.touch("fresh.md", LONG, 100, now - 3_600_000).unwrap();
        db.touch("fading.md", LONG, 100, now - 4 * DAY_MS - 3_600_000)
            .unwrap();
        db.touch("forgotten.md", LONG, 100, now - 30 * DAY_MS)
            .unwrap();

        let overview = db.overview(now, day_start, 0, false).unwrap();
        assert_eq!(overview.tracked, 3);
        assert_eq!(overview.due_today, 2);
        assert_eq!(overview.strength.green, 1);
        assert_eq!(overview.strength.yellow, 1);
        assert_eq!(overview.strength.red, 1);
        assert_eq!(overview.at_risk.len(), 2);
        assert_eq!(overview.at_risk[0].rel, "forgotten.md");
        let expected_avg = (forgetting_curve(1.0 / 24.0, s0)
            + forgetting_curve(4.0 + 1.0 / 24.0, s0)
            + forgetting_curve(30.0, s0))
            / 3.0;
        assert!(approx(overview.avg_retention, expected_avg, 1e-9));
        assert_eq!(overview.streak_days, 0);
        assert_eq!(overview.reviews_total, 0);
        assert_eq!(overview.edits_total, 0);

        // 今天复习一次：连续天数从今天起算。
        db.review("forgotten.md", 3, now).unwrap();
        let overview = db.overview(now, day_start, 0, false).unwrap();
        assert_eq!(overview.reviews_total, 1);
        assert_eq!(overview.reviewed_today, 1);
        assert_eq!(overview.streak_days, 1);
        assert_eq!(overview.due_today, 1);
    }

    #[test]
    fn rename_and_forget_follow_notes() {
        let vault = TempVault::new("rename");
        let mut db = open(&vault);
        db.touch("旧/笔记.md", LONG, 100, T0).unwrap();
        db.touch("旧/子/另一篇.md", LONG, 100, T0).unwrap();
        db.touch("别处.md", LONG, 100, T0).unwrap();

        assert!(db.rename("旧/笔记.md", "新/笔记.md").unwrap());
        let rels = |db: &Db| -> Vec<String> {
            db.briefs(T0).unwrap().into_iter().map(|b| b.rel).collect()
        };
        assert_eq!(rels(&db), vec!["别处.md", "新/笔记.md", "旧/子/另一篇.md"]);
        assert_eq!(db.curve("新/笔记.md", T0, 30).unwrap().events.len(), 1);

        // 文件夹改名：后代一起搬。
        assert!(db.rename("旧", "归档").unwrap());
        assert_eq!(rels(&db), vec!["别处.md", "归档/子/另一篇.md", "新/笔记.md"]);
        assert_eq!(db.curve("归档/子/另一篇.md", T0, 30).unwrap().events.len(), 1);

        // 忘记：笔记、文件夹各一次。
        assert!(db.forget("别处.md").unwrap());
        assert!(!db.forget("别处.md").unwrap());
        assert!(db.forget("归档").unwrap());
        assert_eq!(rels(&db), vec!["新/笔记.md"]);
        assert!(db.curve("归档/子/另一篇.md", T0, 30).is_err());
    }

    #[test]
    fn settings_recompute_due_dates_and_exclusions() {
        let vault = TempVault::new("settings");
        let mut db = open(&vault);
        db.touch("a.md", LONG, 100, T0).unwrap();
        db.touch("归档/x.md", LONG, 100, T0).unwrap();
        let before = db.curve("a.md", T0, 30).unwrap().due_ms;

        // 目标保留率调高：到期提前。
        let applied = db.set_settings(&json!({ "targetRetention": 0.95 }), T0).unwrap();
        assert!(approx(applied.target_retention, 0.95, 1e-12));
        let after = db.curve("a.md", T0, 30).unwrap().due_ms;
        assert!(after < before);
        assert_eq!(after, T0 + interval_ms(due_interval(initial_state().0, 0.95)));

        // 越界值被夹住，类型不对报错。
        let high = db.set_settings(&json!({ "targetRetention": 1.5 }), T0).unwrap();
        assert!(approx(high.target_retention, 0.98, 1e-12));
        let low = db.set_settings(&json!({ "targetRetention": 0.1 }), T0).unwrap();
        assert!(approx(low.target_retention, 0.7, 1e-12));
        assert!(db.set_settings(&json!({ "targetRetention": "高" }), T0).is_err());
        assert!(db.set_settings(&json!([1, 2]), T0).is_err());

        // 文件夹排除。
        db.set_settings(&json!({ "targetRetention": 0.9, "excludedFolders": ["归档"] }), T0)
            .unwrap();
        let status = db.status(false);
        assert_eq!((status.tracked, status.excluded), (1, 1));
        assert!(db.briefs(T0).unwrap().iter().all(|b| b.rel != "归档/x.md"));
        assert!(db.review("归档/x.md", 3, T0).is_err());

        // 取消排除：按新笔记重新建档，历史事件保留。
        db.set_settings(&json!({ "excludedFolders": [] }), T0).unwrap();
        let status = db.status(false);
        assert_eq!((status.tracked, status.excluded), (2, 0));
        let curve = db.curve("归档/x.md", T0, 30).unwrap();
        assert_eq!(curve.events.len(), 2);
        assert_eq!(curve.events[1].kind, EventKind::Create);
        assert!(approx(curve.stability, initial_state().0, 1e-12));
    }

    #[test]
    fn curve_shows_decay_and_rebound() {
        let vault = TempVault::new("curve");
        let mut db = open(&vault);
        db.touch("a.md", LONG, 100, T0).unwrap();
        db.touch("a.md", LONG, 100, T0 + 4 * DAY_MS).unwrap();
        db.review("a.md", 3, T0 + 9 * DAY_MS).unwrap();
        let now = T0 + 10 * DAY_MS;
        let curve = db.curve("a.md", now, 400).unwrap();

        assert_eq!(curve.events.len(), 3);
        assert!(curve.points.len() <= MAX_CURVE_POINTS);
        assert!(curve.points.len() >= 40);
        assert_eq!(curve.points[0].t_ms, T0);
        assert!(approx(curve.points[0].r, 1.0, 1e-9));
        assert_eq!(curve.points[0].phase, Phase::History);
        for pair in curve.points.windows(2) {
            assert!(pair[1].t_ms >= pair[0].t_ms, "采样点按时间排列");
        }
        // 每次接触的那一刻都有一个回到 1 的点。
        for event in &curve.events {
            assert!(
                curve
                    .points
                    .iter()
                    .any(|p| p.t_ms == event.at_ms && approx(p.r, 1.0, 1e-9)),
                "接触点应该回到 1"
            );
        }
        // 历史段：接触之间单调下降。
        let history: Vec<&CurvePoint> = curve
            .points
            .iter()
            .filter(|p| p.phase == Phase::History)
            .collect();
        for pair in history.windows(2) {
            if pair[0].t_ms == pair[1].t_ms {
                continue;
            }
            assert!(pair[1].r <= pair[0].r + 1e-12, "两次接触之间只降不升");
        }

        // 「现在」是历史和预测的分界。
        let now_point = curve
            .points
            .iter()
            .find(|p| p.mark == Mark::Now)
            .expect("现在的点");
        assert_eq!(now_point.t_ms, now);
        assert!(approx(now_point.r, curve.retention_now, 1e-9));

        // 未来段单调下降，到期点落在目标线上。
        let future: Vec<&CurvePoint> = curve
            .points
            .iter()
            .filter(|p| p.phase == Phase::Forecast)
            .collect();
        for pair in future.windows(2) {
            assert!(pair[1].r <= pair[0].r + 1e-12);
        }
        let due = curve
            .points
            .iter()
            .find(|p| p.mark == Mark::Due)
            .expect("到期点");
        assert_eq!(due.t_ms, curve.due_ms);
        assert!(approx(due.r, curve.target, 1e-6));
        assert!(future.last().unwrap().t_ms >= curve.due_ms);
    }

    #[test]
    fn backfill_uses_file_times_and_exclusion_rules() {
        let vault = TempVault::new("backfill");
        let now = system_now_ms();
        let old = vault.write("旧笔记.md", LONG);
        set_times(&old, now - 20 * DAY_MS, now - 5 * DAY_MS);
        let fresh = vault.write("新笔记.md", LONG);
        set_times(&fresh, now - 3_600_000, now - 3_600_000);
        vault.write("短便签.md", "太短");
        vault.write("不复习.md", "---\nreview: false\n---\n\n正文\n");
        vault.write("归档/旧账.md", LONG);
        vault.write(".kn/隐藏.md", LONG);
        vault.write("笔记.txt", LONG);

        let state = MemoryState::new();
        state.open(vault.path(), None).unwrap();
        assert!(state.wait_backfill(Duration::from_secs(30)));

        let status = state.status();
        assert!(!status.backfilling);
        assert_eq!(status.tracked, 3);
        assert_eq!(status.excluded, 2);
        assert_eq!(status.missing, 0);

        let curve = state.curve("旧笔记.md", now, 30).unwrap();
        assert!((curve.created_ms - (now - 20 * DAY_MS)).abs() < 2000);
        assert!((curve.last_contact_ms - (now - 5 * DAY_MS)).abs() < 2000);
        assert_eq!(curve.events.len(), 2);
        assert_eq!(curve.events[0].kind, EventKind::Create);
        assert_eq!(curve.events[1].kind, EventKind::Edit);
        assert!(curve.stability > initial_state().0);

        let curve = state.curve("新笔记.md", now, 30).unwrap();
        assert_eq!(curve.events.len(), 1);
        assert!(approx(curve.stability, initial_state().0, 1e-9));
        assert!(curve.retention_now < 1.0 && curve.retention_now > 0.9);

        assert!(state.curve("短便签.md", now, 30).unwrap().events.is_empty());
        assert!(state.review(None, "短便签.md", 3, now).is_err());
        assert_eq!(state.briefs(now).unwrap().len(), 3);
        state.close();

        // 文件被删：标记 missing，不再进入待复习。
        fs::remove_file(&old).unwrap();
        let state = MemoryState::new();
        state.open(vault.path(), None).unwrap();
        assert!(state.wait_backfill(Duration::from_secs(30)));
        assert_eq!(state.status().missing, 1);
        assert!(state.briefs(now).unwrap().iter().all(|b| b.rel != "旧笔记.md"));
        assert!(state.review(None, "旧笔记.md", 3, now).is_err());
    }

    #[test]
    fn backfill_anchors_on_modification_when_it_predates_creation() {
        // 拷进来的笔记：创建时间是拷贝那一刻，修改时间更早。
        let vault = TempVault::new("backfill-copy");
        let now = system_now_ms();
        let copied = vault.write("拷进来的笔记.md", LONG);
        set_times(&copied, now, now - 5 * DAY_MS);

        let state = MemoryState::new();
        state.open(vault.path(), None).unwrap();
        assert!(state.wait_backfill(Duration::from_secs(30)));

        let curve = state.curve("拷进来的笔记.md", now, 30).unwrap();
        assert!((curve.created_ms - (now - 5 * DAY_MS)).abs() < 2000);
        assert!((curve.last_contact_ms - (now - 5 * DAY_MS)).abs() < 2000);
        assert_eq!(curve.events.len(), 1);
        assert_eq!(curve.events[0].kind, EventKind::Create);
        assert!((curve.events[0].at_ms - (now - 5 * DAY_MS)).abs() < 2000);
        assert!(approx(curve.stability, initial_state().0, 1e-9));
        // 曲线从修改那一刻开始衰减，而不是在拷贝那一刻突然掉下去。
        assert!((curve.points[0].t_ms - curve.last_contact_ms).abs() < 2000);
        assert!(approx(curve.points[0].r, 1.0, 1e-9));
        let now_point = curve.points.iter().find(|p| p.mark == Mark::Now).expect("现在");
        assert!(approx(now_point.r, curve.retention_now, 1e-9));
        state.close();
    }

    #[test]
    fn corrupt_database_is_rebuilt() {
        let vault = TempVault::new("corrupt");
        {
            let mut db = open(&vault);
            db.touch("a.md", LONG, 100, T0).unwrap();
        }
        let dir = vault.path().join(".kn");
        fs::write(
            dir.join(DB_FILE),
            "这不是 SQLite 文件，只是一堆垃圾字节，用来测试损坏后的恢复。".repeat(40),
        )
        .unwrap();
        let _ = fs::remove_file(dir.join(format!("{DB_FILE}-wal")));
        let _ = fs::remove_file(dir.join(format!("{DB_FILE}-shm")));

        let db = open(&vault);
        assert!(db.corrupt_recovered);
        assert_eq!(db.status(false).tracked, 0);
        assert!(approx(db.settings.target_retention, 0.9, 1e-12));
    }

    #[test]
    fn state_and_settings_survive_reopen() {
        let vault = TempVault::new("persist");
        let (stability, due_ms, events) = {
            let mut db = open(&vault);
            db.touch("a.md", LONG, 100, T0).unwrap();
            db.touch("a.md", LONG, 100, T0 + 2 * DAY_MS).unwrap();
            db.review("a.md", 2, T0 + 5 * DAY_MS).unwrap();
            db.set_settings(
                &json!({
                    "targetRetention": 0.93,
                    "dailyLimit": 12,
                    "mergeMinutes": 45,
                    "minChars": 80,
                    "excludedFolders": ["归档", ".\\草稿"]
                }),
                T0,
            )
            .unwrap();
            let curve = db.curve("a.md", T0 + 6 * DAY_MS, 30).unwrap();
            (curve.stability, curve.due_ms, curve.events.len())
        };

        let db = open(&vault);
        assert!(!db.corrupt_recovered);
        assert!(approx(db.settings.target_retention, 0.93, 1e-12));
        assert_eq!(db.settings.daily_limit, 12);
        assert_eq!(db.settings.merge_minutes, 45);
        assert_eq!(db.settings.min_chars, 80);
        assert_eq!(
            db.settings.excluded_folders,
            vec!["归档".to_string(), "草稿".to_string()]
        );
        let curve = db.curve("a.md", T0 + 6 * DAY_MS, 30).unwrap();
        assert!(approx(curve.stability, stability, 1e-12));
        assert_eq!(curve.due_ms, due_ms);
        assert_eq!(curve.events.len(), events);
    }

    #[test]
    fn backup_writes_a_copy_and_records_the_time() {
        let vault = TempVault::new("backup");
        let mut db = open(&vault);
        db.touch("a.md", LONG, 100, T0).unwrap();
        let info = db.backup().unwrap();
        assert!(Path::new(&info.path).is_file());
        assert!(info.bytes > 0);
        assert!(info.at_ms > 0);
        assert_eq!(db.status(false).last_backup_ms, Some(info.at_ms));
        let bytes = fs::read(&info.path).unwrap();
        assert!(bytes.starts_with(b"SQLite format 3\0"));
    }

    #[test]
    fn backup_retention_keeps_the_ten_newest_files() {
        let vault = TempVault::new("backup-retention");
        let mut db = open(&vault);
        let dir = vault.path().join(".kn").join(BACKUP_DIR);
        fs::create_dir_all(&dir).unwrap();
        for index in 0..11 {
            let file = dir.join(format!("old-{index}.db"));
            fs::write(&file, b"old backup").unwrap();
            let modified = UNIX_EPOCH + Duration::from_secs(index + 1);
            File::options().write(true).open(file).unwrap()
                .set_times(FileTimes::new().set_modified(modified)).unwrap();
        }

        let newest = db.backup().unwrap();
        let backups = fs::read_dir(&dir).unwrap().filter_map(Result::ok)
            .filter(|entry| entry.path().extension().is_some_and(|extension| extension == "db"))
            .map(|entry| entry.path()).collect::<Vec<_>>();
        assert_eq!(backups.len(), 10);
        assert!(Path::new(&newest.path).exists());
        assert!(!dir.join("old-0.db").exists());
        assert!(!dir.join("old-1.db").exists());
        assert!(dir.join("old-2.db").exists());
    }

    #[test]
    fn touch_rejects_paths_outside_the_vault() {
        let vault = TempVault::new("paths");
        let mut db = open(&vault);
        assert!(db.touch(".kn/x.md", LONG, 100, T0).is_err());
        assert!(db.touch("a.txt", LONG, 100, T0).is_err());
        assert!(db.touch("../outside.md", LONG, 100, T0).is_err());
        // 绝对路径换算成库内相对路径。
        let abs = vault.path().join("子").join("b.md");
        let (note, _) = db.touch(abs.to_str().unwrap(), LONG, 100, T0).unwrap();
        assert_eq!(note.rel, "子/b.md");
    }
}
