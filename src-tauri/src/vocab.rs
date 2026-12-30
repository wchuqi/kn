//! 摸鱼背单词（PLAN §113）：纯本地生词本 + FSRS-6 间隔重复。
//!
//! - 词库、进度都写在本机配置目录（`KN_CONFIG_DIR` 优先，否则系统配置目录）下的
//!   `vocab/state.json`；41 套预置词本（qwerty-learner 开源词库，GPLv3）由 `include_str!`
//!   编进程序，见 `third_party/qwerty-learner/NOTICE.md`，不请求远程资源。
//!   全程没有任何网络调用，也不写进笔记库、不进 Git、不上传。
//! - 调度算法复用 `memory.rs` 的 FSRS-6 权重与公式；状态机参考 Sip 的
//!   `ext/subcast-core/src/vocab.rs:195` `schedule_next`（Again 1 分钟、Hard 6 分钟、
//!   Good 10 分钟、Easy 直接进复习；Review 失败进 Relearning 5 分钟）。
//! - 新卡第一次评分时按 FSRS-6 的初始稳定度 / 难度公式赋值。
//! - 真人例句库（PLAN §118）：`assets/vocab/examples.json.gz` 用 `include_bytes!` 编进程序，
//!   第一次查例句时用 flate2 解压进内存缓存；来源是 Tatoeba（CC BY 2.0 FR）、
//!   WordNet 3.0 与 movie-quotes（MIT），许可见 `third_party/tatoeba/NOTICE.md`。
//! - 单词配图（PLAN §120）：本文件只保存配图设置（接口地址 / 模型 / 尺寸 / 是否自动配图），
//!   真正的生图请求与图片缓存都在 `vocab_image.rs`；学习、进度、例句仍然完全离线。

use std::io::Read;
use std::collections::HashSet;
use std::fs;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};

use flate2::read::GzDecoder;
use serde::{Deserialize, Serialize};

/// 预置词本：`(id, 显示名, 分组, 原始 JSON)`，顺序即界面里的展示顺序。
/// 词库来自 qwerty-learner（GPLv3）的开源词本，随程序内嵌、完全离线。
static PRESET_BOOKS: [(&str, &str, &str, &str); 41] = [
    ("Oxford3000", "牛津 3000 核心词", "核心词汇", include_str!("../assets/vocab/Oxford3000.json")),
    ("common5000", "COCA 高频 5000 词", "核心词汇", include_str!("../assets/vocab/common5000.json")),
    ("Longman_Communication_3000", "朗文交际 3000 词", "核心词汇", include_str!("../assets/vocab/Longman_Communication_3000.json")),
    ("2025KaoYanHongBaoShu", "考研 2025 红宝书", "考研", include_str!("../assets/vocab/2025KaoYanHongBaoShu.json")),
    ("kaoyanshanguo2025", "考研 2025 闪光词汇", "考研", include_str!("../assets/vocab/kaoyanshanguo2025.json")),
    ("DanCiDeMimi_1", "单词的秘密 · 考研", "考研", include_str!("../assets/vocab/DanCiDeMimi_1.json")),
    ("DanCiDeJianFa_4", "单词的减法 · 四级", "四六级", include_str!("../assets/vocab/DanCiDeJianFa_4.json")),
    ("DanCiDeJianFa_6", "单词的减法 · 六级", "四六级", include_str!("../assets/vocab/DanCiDeJianFa_6.json")),
    ("IELTSKingLu807", "王陆 807 雅思听力词汇（第 2 版）", "雅思", include_str!("../assets/vocab/IELTSKingLu807.json")),
    ("IELTSLiuHongbo538", "刘洪波 雅思阅读 538 考点词", "雅思", include_str!("../assets/vocab/IELTSLiuHongbo538.json")),
    ("IELTS_LeonWang", "雅思词汇圣经 · 22 章", "雅思", include_str!("../assets/vocab/IELTS_LeonWang.json")),
    ("IELTS_XDF_7000", "雅思 7000 词（100 句版）", "雅思", include_str!("../assets/vocab/IELTS_XDF_7000.json")),
    ("TOEFL_ZhangHongYan", "张红岩 托福词汇（主题分类）", "托福", include_str!("../assets/vocab/TOEFL_ZhangHongYan.json")),
    ("ZaiYaoNiMing_GRE3000", "GRE 3000（再要你命）", "GRE", include_str!("../assets/vocab/ZaiYaoNiMing_GRE3000.json")),
    ("gre-ciyileiji", "GRE 分类词集", "GRE", include_str!("../assets/vocab/gre-ciyileiji.json")),
    ("doctoral-words", "考博词汇", "考博 / 科研", include_str!("../assets/vocab/doctoral-words.json")),
    ("Geophysics1988", "地球物理专业词汇（1988）", "考博 / 科研", include_str!("../assets/vocab/Geophysics1988.json")),
    ("Word_Roots_Families", "词根词缀词族（25 个词根）", "词根词缀", include_str!("../assets/vocab/Word_Roots_Families.json")),
    ("Merriam_Webster_sVocabularyBuilder", "韦氏词根词缀", "词根词缀", include_str!("../assets/vocab/Merriam_Webster_sVocabularyBuilder.json")),
    ("nce-new-1", "新概念英语 1（新版）", "新概念英语", include_str!("../assets/vocab/nce-new-1.json")),
    ("nce-new-2", "新概念英语 2（新版）", "新概念英语", include_str!("../assets/vocab/nce-new-2.json")),
    ("nce-new-3", "新概念英语 3（新版）", "新概念英语", include_str!("../assets/vocab/nce-new-3.json")),
    ("nce-new-4", "新概念英语 4（新版）", "新概念英语", include_str!("../assets/vocab/nce-new-4.json")),
    ("Academic_Paper_Writing", "学术论文写作（474 词）", "学术论文", include_str!("../assets/vocab/Academic_Paper_Writing.json")),
    ("medical-english", "医学英语常用词", "医学英语", include_str!("../assets/vocab/medical-english.json")),
    ("itVocabulary", "计算机专业英语", "编程 / 技术", include_str!("../assets/vocab/itVocabulary.json")),
    ("linux-command", "Linux 命令", "编程 / 技术", include_str!("../assets/vocab/linux-command.json")),
    ("AI_LLM_Agent", "AI / 大模型与 Agent", "编程 / 技术", include_str!("../assets/vocab/AI_LLM_Agent.json")),
    ("ai_for_science", "AI for Science", "编程 / 技术", include_str!("../assets/vocab/ai_for_science.json")),
    ("ai_machine_learning", "机器学习英语", "编程 / 技术", include_str!("../assets/vocab/ai_machine_learning.json")),
    ("Modern_Fullstack_Cloud", "现代全栈与云原生", "编程 / 技术", include_str!("../assets/vocab/Modern_Fullstack_Cloud.json")),
    ("Tech_Standup_Meetings", "技术站会与工程会议", "职场英语", include_str!("../assets/vocab/Tech_Standup_Meetings.json")),
    ("Tech_Interview_System_Design", "技术面试与系统设计", "职场英语", include_str!("../assets/vocab/Tech_Interview_System_Design.json")),
    ("Code_Review_GitHub", "代码评审与 GitHub", "职场英语", include_str!("../assets/vocab/Code_Review_GitHub.json")),
    ("Workplace_Slack_Email", "外企 Slack / 邮件", "职场英语", include_str!("../assets/vocab/Workplace_Slack_Email.json")),
    ("Product_Design_Growth", "产品 / 设计 / 增长", "职场英语", include_str!("../assets/vocab/Product_Design_Growth.json")),
    ("Finance_Accounting_Core", "财务与会计", "职场英语", include_str!("../assets/vocab/Finance_Accounting_Core.json")),
    ("Legal_Contracts_Compliance", "法务与合规", "职场英语", include_str!("../assets/vocab/Legal_Contracts_Compliance.json")),
    ("Golden_Collocations", "英语搭配（动词 / 形容词）", "表达积累", include_str!("../assets/vocab/Golden_Collocations.json")),
    ("Phrasal_Verbs_Core", "常用动词短语", "表达积累", include_str!("../assets/vocab/Phrasal_Verbs_Core.json")),
    ("Confusable_Words_Pairs", "易混词对", "表达积累", include_str!("../assets/vocab/Confusable_Words_Pairs.json")),
];
/// 首次打开 / 旧状态里的 CET 词本失效后回落到这套默认词本。
pub const DEFAULT_BOOK: &str = "Oxford3000";
/// 例句库：`{小写词条: [[英文, 中文, source, scene, by, hit, sense], ...]}` 的 gzip JSON。
const EXAMPLES_GZ: &[u8] = include_bytes!("../assets/vocab/examples.json.gz");
/// 每个词最多带回的例句数：真人语料最多 4 条 + 词典义项例句最多 4 条。
const MAX_EXAMPLES: usize = 8;
/// 近重复例句的判定阈值：归一化后词序列的 LCS 相似度（`2*LCS/(lenA+lenB)`）。
const DUPLICATE_SIMILARITY: f32 = 0.86;
/// 归一化时把基数词与序数词视为数字，避免 "aged 4 and 1" 与 "aged five and seven" 形态不同。
const NUMBER_WORDS: &[&str] = &[
    "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
    "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen",
    "eighteen", "nineteen", "twenty", "thirty", "forty", "fifty", "sixty",
    "seventy", "eighty", "ninety", "hundred", "thousand", "million", "billion",
    "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth",
    "ninth", "tenth", "once", "twice",
];
/// 常见不规则词形 → 原形（只用于查重比较，不改展示的例句）。
const IRREGULAR_WORDS: &[(&str, &str)] = &[
    ("went", "go"), ("gone", "go"), ("children", "child"), ("men", "man"),
    ("women", "woman"), ("feet", "foot"), ("teeth", "tooth"), ("took", "take"),
    ("taken", "take"), ("made", "make"), ("said", "say"), ("had", "have"),
    ("has", "have"), ("was", "be"), ("were", "be"), ("is", "be"),
    ("are", "be"), ("am", "be"), ("did", "do"), ("done", "do"),
    ("got", "get"), ("gotten", "get"), ("came", "come"), ("saw", "see"),
    ("seen", "see"), ("knew", "know"), ("known", "know"), ("thought", "think"),
    ("gave", "give"), ("given", "give"), ("found", "find"), ("told", "tell"),
    ("became", "become"), ("left", "leave"), ("felt", "feel"), ("brought", "bring"),
    ("began", "begin"), ("begun", "begin"), ("kept", "keep"), ("held", "hold"),
    ("wrote", "write"), ("written", "write"), ("stood", "stand"), ("heard", "hear"),
    ("meant", "mean"), ("met", "meet"), ("ran", "run"), ("paid", "pay"),
    ("sat", "sit"), ("spoke", "speak"), ("spoken", "speak"), ("lay", "lie"),
    ("led", "lead"), ("accompanied", "accompany"),
];
const STATE_FILE: &str = "state.json";
const DAY_MS: i64 = 86_400_000;
const STEP_AGAIN_MS: i64 = 60_000;
const STEP_HARD_MS: i64 = 6 * 60_000;
const STEP_GOOD_MS: i64 = 10 * 60_000;
const STEP_RELEARN_MS: i64 = 5 * 60_000;
const MASTERED_DAYS: i64 = 21;
pub(crate) const MAX_IMPORT_WORDS: usize = 20_000;

pub(crate) static VOCAB_LOCK: Mutex<()> = Mutex::new(());

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Word {
    pub word: String,
    #[serde(default)]
    pub ipa: String,
    #[serde(default)]
    pub meaning: String,
}

/// 一条真人例句：英文原句、中文译文（可能为空）、来源、场景、出处（电影名 / 作者）、
/// 以及要在这句话里高亮的词形。
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Example {
    #[serde(default)]
    pub en: String,
    #[serde(default)]
    pub zh: String,
    /// `tatoeba` / `wordnet` / `movie` / `dict`
    #[serde(default)]
    pub source: String,
    /// 场景：日常 / 名言 / 影视台词 / 词典例句 …
    #[serde(default)]
    pub scene: String,
    /// 影视台词的作品名，或名言的作者；没有就是空串。
    #[serde(default)]
    pub by: String,
    /// 英文原句里要标出来的词形（可能是原词、变形或带连字符的写法）。
    #[serde(default)]
    pub hit: String,
    /// 词典义项标签（如 `v. 参加, 出席`）；真人语料为空串。
    #[serde(default)]
    pub sense: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BookMeta {
    pub id: String,
    pub name: String,
    /// 分组（核心词汇 / 考研 / 雅思 / 编程 / 技术 …）；自定义词本为「我的词本」。
    pub category: String,
    pub source: String,
    pub count: usize,
    pub preset: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Card {
    pub book: String,
    pub word: String,
    #[serde(default)]
    pub ipa: String,
    #[serde(default)]
    pub meaning: String,
    /// FSRS-6 稳定度（天）。0 = 新卡 / 没学过。
    pub stability: f64,
    pub difficulty: f64,
    pub due: i64,
    pub scheduled_days: i64,
    pub learning_steps: i64,
    pub reps: i64,
    pub lapses: i64,
    /// 0 = New, 1 = Learning, 2 = Review, 3 = Relearning
    pub state: u8,
    #[serde(default)]
    pub last_review: Option<i64>,
    /// 首次评分时间（新卡排序用：先学的排前面）。
    pub added: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CustomBook {
    pub id: String,
    pub name: String,
    pub words: Vec<Word>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct VocabState {
    pub cards: Vec<Card>,
    pub custom: Vec<CustomBook>,
    pub day: String,
    pub new_today: i64,
    pub active_book: String,
    pub settings: VocabSettings,
}

impl Default for VocabState {
    fn default() -> Self {
        Self {
            cards: Vec::new(),
            custom: Vec::new(),
            day: String::new(),
            new_today: 0,
            active_book: DEFAULT_BOOK.to_string(),
            settings: VocabSettings::default(),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct VocabSettings {
    /// 每日新词上限（参考 Sip `review_queue` 的 daily_new）。
    pub daily_new: i64,
    /// 目标保留率（FSRS request retention，默认 0.9）。
    pub target_retention: f64,
    /// 生图接口地址（OpenAI 兼容 `/images/generations`，默认 image2.5 flash）。
    pub image_base_url: String,
    /// 生图模型名（默认 `xiadeng-image-1`）。
    pub image_model: String,
    /// 生图尺寸（该接口用 `1*1` 这种写法）。
    pub image_size: String,
    /// 单词出现时是否自动生成配图。
    pub image_auto: bool,
    /// 同步生词到 Anki（PLAN §122）：AnkiConnect 地址与牌组名。
    pub anki_url: String,
    pub anki_deck: String,
    /// 单词发音口音（PLAN §136）：`us` 美式优先，`uk` 英式优先。
    pub speech_accent: String,
}

impl Default for VocabSettings {
    fn default() -> Self {
        Self {
            daily_new: 20,
            target_retention: 0.9,
            image_base_url: crate::vocab_image::default_image_base_url(),
            image_model: crate::vocab_image::default_image_model(),
            image_size: crate::vocab_image::default_image_size(),
            image_auto: true,
            anki_url: crate::vocab_anki::default_anki_url(),
            anki_deck: crate::vocab_anki::default_anki_deck(),
            speech_accent: "us".to_string(),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct VocabStats {
    pub total: usize,
    pub new: usize,
    pub learning: usize,
    pub review: usize,
    pub relearning: usize,
    pub due: usize,
    pub mastered: usize,
}

/// 离线查词结果（PLAN §123 划词翻译与离线词典）：先在预置 41 套词本与本机「我的生词本」里找，
/// 再落到真人例句库的首条译文；全程只读本机内存与 `vocab/state.json`，不发任何网络请求。
#[derive(Serialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct VocabLookup {
    pub word: String,
    pub ipa: String,
    pub meaning: String,
    /// `book`（词本命中）/ `example`（例句库首条译文）/ `vocab`（我的生词本）/ `none`
    pub source: String,
    /// 命中词本或词本分组名（界面显示「来自《牛津 3000 核心词》」）。
    pub book_name: String,
}

/// 「加入生词本」的结果：返回最新快照，并告知这次是否真的新增（已存在时不重复写入）。
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct VocabAddResult {
    pub snapshot: VocabSnapshot,
    pub added: bool,
}

/// KN 自带的生词本（用户划词时点「加入生词本」写入这里；与 qwerty 导入的自建词本一样存在 `state.custom`）。
pub(crate) const MY_VOCAB_ID: &str = "custom_myvocab";
pub(crate) const MY_VOCAB_NAME: &str = "我的生词本";

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct VocabSnapshot {
    pub books: Vec<BookMeta>,
    pub custom: Vec<BookMeta>,
    pub active_book: String,
    pub cards: Vec<Card>,
    pub stats: VocabStats,
    pub settings: VocabSettings,
    pub new_today: i64,
    pub now: i64,
}

/* ───────────────────────── FSRS-6（与 memory.rs 同一套权重） ───────────────────────── */

const W: [f64; 21] = [
    0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796,
    1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542,
];
const S_MIN: f64 = 0.1;
const S_MAX: f64 = 36500.0;
const D_MIN: f64 = 1.0;
const D_MAX: f64 = 10.0;

fn decay() -> f64 {
    -W[20]
}
fn factor() -> f64 {
    0.9f64.powf(1.0 / decay()) - 1.0
}
fn forgetting_curve(t_days: f64, stability: f64) -> f64 {
    let t = t_days.max(0.0);
    let s = stability.max(S_MIN);
    (1.0 + factor() * t / s).powf(decay())
}
fn next_interval(stability: f64, target: f64) -> f64 {
    let s = stability.max(S_MIN);
    let r = target.clamp(0.0001, 0.9999);
    (s / factor() * (r.powf(1.0 / decay()) - 1.0)).clamp(0.0, S_MAX)
}
fn init_stability(rating: i64) -> f64 {
    W[(rating.clamp(1, 4) - 1) as usize].clamp(S_MIN, S_MAX)
}
fn init_difficulty(rating: i64) -> f64 {
    W[4] - (W[5] * (rating.clamp(1, 4) - 1) as f64).exp() + 1.0
}
fn stability_after_success(s: f64, r: f64, d: f64, rating: i64) -> f64 {
    let hard_penalty = if rating == 2 { W[15] } else { 1.0 };
    let easy_bonus = if rating == 4 { W[16] } else { 1.0 };
    (s * (W[8].exp() * (11.0 - d) * s.powf(-W[9]) * (((1.0 - r) * W[10]).exp() - 1.0)
        * hard_penalty
        * easy_bonus
        + 1.0))
        .clamp(S_MIN, S_MAX)
}
fn stability_after_failure(s: f64, r: f64, d: f64) -> f64 {
    let new_s_min = s / (W[17] * W[18]).exp();
    let new_s = W[11] * d.powf(-W[12]) * ((s + 1.0).powf(W[13]) - 1.0) * ((1.0 - r) * W[14]).exp();
    new_s.min(new_s_min).clamp(S_MIN, S_MAX)
}
fn stability_short_term(s: f64, rating: i64) -> f64 {
    let sinc = (W[17] * (rating as f64 - 3.0 + W[18])).exp() * s.powf(-W[19]);
    let new_s = s * if rating >= 2 { sinc.max(1.0) } else { sinc };
    new_s.clamp(S_MIN, S_MAX)
}
fn next_difficulty(d: f64, rating: i64) -> f64 {
    let delta_d = -W[6] * (rating as f64 - 3.0);
    let new_d = d + ((10.0 - d) / 9.0) * delta_d;
    (W[7] * init_difficulty(4) + (1.0 - W[7]) * new_d).clamp(D_MIN, D_MAX)
}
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

/// 第一次评分：卡上的稳定度 / 难度为空时按「初次评分」公式给初值。
fn initial_card_sd(card: &Card, rating: i64) -> (f64, f64) {
    let g = rating.clamp(1, 4);
    let s = if card.stability > 0.0 { card.stability } else { init_stability(g) };
    let d = if card.difficulty > 0.0 { card.difficulty } else { init_difficulty(g) };
    (s, d)
}

/// 把卡片按评分（1=Again 2=Hard 3=Good 4=Easy）推进一次调度。
pub fn schedule_card(card: &Card, now_ms: i64, grade: i64, target: f64) -> Card {
    let g = grade.clamp(1, 4);
    let elapsed_days = card
        .last_review
        .map(|lr| (now_ms - lr).max(0) as f64 / DAY_MS as f64)
        .unwrap_or(0.0);
    let mut next = card.clone();
    if card.reps == 0 {
        // 首次评分时间（PLAN §131 TSV 的 Added 列按它导出本地日期）。
        next.added = now_ms;
    }
    next.reps += 1;
    next.last_review = Some(now_ms);
    match card.state {
        0 => {
            let (s, d) = initial_card_sd(card, g);
            next.stability = s;
            next.difficulty = d;
            match g {
                1 => {
                    next.state = 1;
                    next.learning_steps = 0;
                    next.scheduled_days = 0;
                    next.due = now_ms + STEP_AGAIN_MS;
                }
                2 => {
                    next.state = 1;
                    next.learning_steps = 1;
                    next.scheduled_days = 0;
                    next.due = now_ms + STEP_HARD_MS;
                }
                3 => {
                    next.state = 1;
                    next.learning_steps = 1;
                    next.scheduled_days = 0;
                    next.due = now_ms + STEP_GOOD_MS;
                }
                _ => {
                    let ivl = next_interval(s, target).round().max(1.0) as i64;
                    next.state = 2;
                    next.scheduled_days = ivl;
                    next.due = now_ms + ivl * DAY_MS;
                }
            }
        }
        1 | 3 => {
            let (s, d) = initial_card_sd(card, g);
            let (ns, nd) = next_state(s, d, elapsed_days, g);
            next.stability = ns;
            next.difficulty = nd;
            match g {
                1 => {
                    next.learning_steps = 0;
                    next.scheduled_days = 0;
                    next.due = now_ms + STEP_RELEARN_MS;
                }
                2 => {
                    next.learning_steps = card.learning_steps;
                    next.scheduled_days = 0;
                    next.due = now_ms + STEP_GOOD_MS;
                }
                _ => {
                    let ivl = next_interval(ns, target).round().max(1.0) as i64;
                    next.state = 2;
                    next.learning_steps = 0;
                    next.scheduled_days = ivl;
                    next.due = now_ms + ivl * DAY_MS;
                }
            }
        }
        _ => {
            let s = card.stability.max(S_MIN);
            let d = card.difficulty.clamp(D_MIN, D_MAX);
            let (ns, nd) = next_state(s, d, elapsed_days, g);
            next.stability = ns;
            next.difficulty = nd;
            if g == 1 {
                next.lapses += 1;
                next.state = 3;
                next.learning_steps = 0;
                next.scheduled_days = 0;
                next.due = now_ms + STEP_RELEARN_MS;
            } else {
                let ivl = next_interval(ns, target).round().max(1.0) as i64;
                next.state = 2;
                next.scheduled_days = ivl;
                next.due = now_ms + ivl * DAY_MS;
            }
        }
    }
    next
}

/// 此刻还记着的概率（FSRS-6 遗忘曲线，界面显示「记忆曲线 / 记忆强度」用）。
pub fn retention_now(card: &Card, now_ms: i64) -> f64 {
    if card.state == 0 || card.stability <= 0.0 {
        return 0.0;
    }
    let elapsed = card
        .last_review
        .map(|lr| (now_ms - lr).max(0) as f64 / DAY_MS as f64)
        .unwrap_or(0.0);
    forgetting_curve(elapsed, card.stability)
}

fn is_due(card: &Card, now_ms: i64) -> bool {
    card.state != 0 && card.due <= now_ms
}

fn is_mastered(card: &Card) -> bool {
    card.state == 2 && card.scheduled_days >= MASTERED_DAYS
}

/* ───────────────────────── 词本与文件 ───────────────────────── */

pub(crate) fn state_dir() -> Result<PathBuf, String> {
    let dir = match std::env::var_os("KN_CONFIG_DIR") {
        Some(dir) if !dir.is_empty() => PathBuf::from(dir),
        _ => {
            let base = std::env::var_os("APPDATA")
                .or_else(|| std::env::var_os("LOCALAPPDATA"))
                .map(PathBuf::from)
                .ok_or_else(|| "无法定位本机配置目录".to_string())?;
            base.join("dev.kn.app")
        }
    };
    let dir = dir.join("vocab");
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建词库目录 {}: {e}", dir.display()))?;
    Ok(dir)
}

pub(crate) fn read_state_raw() -> VocabState {
    match state_dir() {
        Ok(dir) => fs::read_to_string(dir.join(STATE_FILE))
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default(),
        Err(_) => VocabState::default(),
    }
}

pub(crate) fn write_state_raw(state: &VocabState) -> Result<(), String> {
    let dir = state_dir()?;
    let json = serde_json::to_string_pretty(state).map_err(|e| format!("无法编码词库状态：{e}"))?;
    fs::write(dir.join(STATE_FILE), json).map_err(|e| format!("写入词库状态失败：{e}"))
}

/// 保存 AnkiConnect 地址与牌组到本机词库设置（PLAN §122）。
pub(crate) fn save_anki_config(url: &str, deck: &str) -> Result<(), String> {
    let _guard = VOCAB_LOCK.lock().map_err(|_| "词库锁不可用".to_string())?;
    let mut state = read_state_raw();
    state.settings.anki_url = url.trim().to_string();
    state.settings.anki_deck = deck.trim().to_string();
    write_state_raw(&state)
}

pub(crate) fn today_str() -> String {
    chrono::Local::now().format("%Y-%m-%d").to_string()
}

/// qwerty-learner 的词本格式：`[{name, trans, usphone, ukphone}]`。
fn parse_qwerty_book(raw: &str) -> Result<Vec<Word>, String> {
    let value: serde_json::Value =
        serde_json::from_str(raw).map_err(|e| format!("词本 JSON 解析失败：{e}"))?;
    let array = value.as_array().ok_or_else(|| "词本必须是单词数组".to_string())?;
    let mut out = Vec::with_capacity(array.len());
    let mut seen = HashSet::new();
    for item in array {
        let word = item.get("name").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        if word.is_empty() {
            continue;
        }
        if !seen.insert(word.to_lowercase()) {
            continue;
        }
        let meaning = item
            .get("trans")
            .map(|v| match v {
                // 有的词本（如 IELTS_XDF_7000）trans 是单个字符串，不是数组。
                serde_json::Value::Array(parts) => parts
                    .iter()
                    .filter_map(|p| p.as_str())
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<_>>()
                    .join("；"),
                serde_json::Value::String(s) => s.trim().to_string(),
                _ => String::new(),
            })
            .unwrap_or_default();
        let ipa = item
            .get("ukphone")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .or_else(|| item.get("usphone").and_then(|v| v.as_str()))
            .unwrap_or("")
            .trim()
            .to_string();
        out.push(Word { word, ipa, meaning });
    }
    Ok(out)
}

/// 预置词本（41 套，内嵌，解析一次缓存住）。
fn preset_books() -> &'static [(BookMeta, Vec<Word>)] {
    static PRESET: OnceLock<Vec<(BookMeta, Vec<Word>)>> = OnceLock::new();
    PRESET.get_or_init(|| {
        let mut out = Vec::with_capacity(PRESET_BOOKS.len());
        for (id, name, category, raw) in PRESET_BOOKS {
            let words = parse_qwerty_book(raw).unwrap_or_default();
            let count = words.len();
            out.push((
                BookMeta {
                    id: id.to_string(),
                    name: name.to_string(),
                    category: category.to_string(),
                    source: "qwerty-learner 开源词库（GPLv3，本地离线内嵌）".to_string(),
                    count,
                    preset: true,
                },
                words,
            ));
        }
        out
    })
}

/// 查重用的归一化词序列：小写、去所有格、数字/数词 → `#`、常见不规则词 → 原形、
/// 复数还原（-ies / -es / -s）。不做代词归一，避免把主语不同的句子误判成重复。
fn example_tokens(sentence: &str) -> Vec<String> {
    let lower = sentence
        .to_lowercase()
        .replace(['\u{2019}', '\u{2018}'], "'");
    let mut out = Vec::new();
    for raw in lower.split(|c: char| !(c.is_ascii_alphanumeric() || c == '\'')) {
        let mut t = raw.trim_matches('\'').to_string();
        if let Some(stem) = t.strip_suffix("'s") {
            t = stem.to_string();
        }
        if t.is_empty() {
            continue;
        }
        if t.chars().all(|c| c.is_ascii_digit()) || NUMBER_WORDS.contains(&t.as_str()) {
            out.push("#".to_string());
            continue;
        }
        let mut t = IRREGULAR_WORDS
            .iter()
            .find(|(from, _)| *from == t)
            .map(|(_, to)| to.to_string())
            .unwrap_or(t);
        if t.len() > 3 && t.ends_with("ies") {
            t = format!("{}y", &t[..t.len() - 3]);
        } else if t.len() > 4
            && (t.ends_with("shes")
                || t.ends_with("ches")
                || t.ends_with("xes")
                || t.ends_with("zes")
                || t.ends_with("sses"))
        {
            t.truncate(t.len() - 2);
        } else if t.len() > 3
            && t.ends_with('s')
            && !t.ends_with("ss")
            && !t.ends_with("us")
            && !t.ends_with("is")
        {
            t.truncate(t.len() - 1);
        }
        out.push(t);
    }
    out
}

/// 两个词序列的最长公共子序列长度（动态规划，例句很短，够快）。
fn lcs_len(a: &[String], b: &[String]) -> usize {
    let mut prev = vec![0usize; b.len() + 1];
    for x in a {
        let mut cur = vec![0usize; b.len() + 1];
        for (j, y) in b.iter().enumerate() {
            cur[j + 1] = if x == y {
                prev[j] + 1
            } else {
                prev[j + 1].max(cur[j])
            };
        }
        prev = cur;
    }
    prev[b.len()]
}

/// 两条例句的归一化 LCS 相似度：`2*LCS/(lenA+lenB)`，0 表示没有共同词。
fn example_similarity(a: &str, b: &str) -> f32 {
    let (ta, tb) = (example_tokens(a), example_tokens(b));
    if ta.is_empty() || tb.is_empty() {
        return 0.0;
    }
    2.0 * lcs_len(&ta, &tb) as f32 / (ta.len() + tb.len()) as f32
}

/// 去掉近重复例句（例如 `He has two children, aged 4 and 1.` 与
/// `They have two children aged five and seven.`）。保留先出现的句子；
/// 保留句没有义项而被删句带词典义项时，把义项合并过去；两条都有义项且
/// 义项不同的都留下，宁多不误删。不改写例句原文，也不改预置配图库的索引。
fn dedupe_examples(list: Vec<Example>) -> Vec<Example> {
    let mut out: Vec<Example> = Vec::new();
    for ex in list {
        let hit = out.iter().position(|kept| {
            let both_senses = !kept.sense.is_empty()
                && !ex.sense.is_empty()
                && kept.sense != ex.sense;
            !both_senses && example_similarity(&kept.en, &ex.en) >= DUPLICATE_SIMILARITY
        });
        match hit {
            Some(idx) => {
                if out[idx].sense.is_empty() && !ex.sense.is_empty() {
                    out[idx].sense = ex.sense.clone();
                }
            }
            None => out.push(ex),
        }
    }
    out
}

/// 真人例句库（内嵌的 gzip JSON）：第一次查询时解压、解析、去重并缓存住；全程纯本地。
fn examples_db() -> &'static std::collections::HashMap<String, Vec<Example>> {
    static EXAMPLES: OnceLock<std::collections::HashMap<String, Vec<Example>>> = OnceLock::new();
    EXAMPLES.get_or_init(|| {
        let mut raw = String::new();
        let mut decoder = GzDecoder::new(EXAMPLES_GZ);
        if decoder.read_to_string(&mut raw).is_err() {
            return std::collections::HashMap::new();
        }
        let rows: std::collections::HashMap<String, Vec<Vec<String>>> =
            serde_json::from_str(&raw).unwrap_or_default();
        rows.into_iter()
            .map(|(word, list)| {
                let examples = list
                    .into_iter()
                    .filter_map(|parts| {
                        let mut it = parts.into_iter();
                        let en = it.next()?.trim().to_string();
                        if en.is_empty() {
                            return None;
                        }
                        Some(Example {
                            en,
                            zh: it.next().unwrap_or_default().trim().to_string(),
                            source: it.next().unwrap_or_default(),
                            scene: it.next().unwrap_or_default(),
                            by: it.next().unwrap_or_default(),
                            hit: it.next().unwrap_or_default(),
                            sense: it.next().unwrap_or_default(),
                        })
                    })
                    .collect::<Vec<_>>();
                let examples = dedupe_examples(examples)
                    .into_iter()
                    .take(MAX_EXAMPLES)
                    .collect();
                (word, examples)
            })
            .collect()
    })
}

/// 解析用户导入的词本：支持纯文本与 qwerty JSON（自动探测）。
/// 纯文本每行：`word`、`word 释义`、`word <tab/|/,/，/;/；> 释义`，`#`/`//` 开头为注释。
fn parse_import(text: &str, kind: &str) -> Result<Vec<Word>, String> {
    let trimmed = text.trim_start_matches('\u{feff}').trim();
    if trimmed.is_empty() {
        return Err("内容是空的".to_string());
    }
    let looks_json = kind == "json" || trimmed.starts_with('[') || trimmed.starts_with('{');
    if looks_json {
        return parse_qwerty_book(trimmed);
    }
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for line in trimmed.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with("//") {
            continue;
        }
        let (word, meaning) = split_import_line(line);
        let word = word.trim().to_string();
        if word.is_empty() {
            continue;
        }
        if !seen.insert(word.to_lowercase()) {
            continue;
        }
        out.push(Word { word, ipa: String::new(), meaning: meaning.trim().to_string() });
    }
    if out.is_empty() {
        return Err("没有识别到单词".to_string());
    }
    Ok(out)
}

fn split_import_line(line: &str) -> (String, String) {
    // 取最先出现的分隔符（制表符、| , ， ; ；或空白），不能按固定顺序找：
    // 否则「moyu 摸鱼，偷闲」会先被逗号切开，把「摸鱼」并进单词本身。
    let is_sep = |c: char| {
        c.is_whitespace() || matches!(c, '\t' | '|' | ',' | '，' | ';' | '；')
    };
    match line.find(is_sep) {
        Some(idx) => {
            let rhs = line[idx..].trim_start_matches(is_sep).trim();
            (line[..idx].trim().to_string(), rhs.to_string())
        }
        None => (line.to_string(), String::new()),
    }
}

pub(crate) fn safe_book_id(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| if c.is_alphanumeric() || c == '_' || c == '-' { c } else { '_' })
        .collect();
    format!("custom_{}", if cleaned.is_empty() { "book".to_string() } else { cleaned })
}

/// 离线查词（PLAN §123，规则参考 Sip `ext/subcast-core/src/vocab.rs:521` 的 `Dict` 与
/// `knowledge.rs:456 lookup_local_dict`）：按「我的生词本 → 41 套预置词本 → 其它自建词本 →
/// 真人例句库首条译文」的优先级找，全部只读本机内存与词库状态，不发任何网络请求。
pub(crate) fn lookup_in_state(state: &VocabState, term_raw: &str) -> VocabLookup {
    let term = term_raw.trim();
    if term.is_empty() {
        return VocabLookup { source: "none".to_string(), ..Default::default() };
    }
    let lower = term.to_lowercase();
    if let Some(book) = state.custom.iter().find(|b| b.id == MY_VOCAB_ID) {
        if let Some(w) = book.words.iter().find(|w| w.word.to_lowercase() == lower) {
            return VocabLookup {
                word: w.word.clone(),
                ipa: w.ipa.clone(),
                meaning: w.meaning.clone(),
                source: "vocab".to_string(),
                book_name: book.name.clone(),
            };
        }
    }
    for (meta, words) in preset_books() {
        if let Some(w) = words.iter().find(|w| w.word.to_lowercase() == lower) {
            return VocabLookup {
                word: w.word.clone(),
                ipa: w.ipa.clone(),
                meaning: w.meaning.clone(),
                source: "book".to_string(),
                book_name: meta.name.clone(),
            };
        }
    }
    for book in &state.custom {
        if let Some(w) = book.words.iter().find(|w| w.word.to_lowercase() == lower) {
            return VocabLookup {
                word: w.word.clone(),
                ipa: w.ipa.clone(),
                meaning: w.meaning.clone(),
                source: "book".to_string(),
                book_name: book.name.clone(),
            };
        }
    }
    if let Some(example) = examples_db().get(&lower).and_then(|list| list.iter().find(|e| !e.zh.trim().is_empty())) {
        return VocabLookup {
            word: term.to_string(),
            ipa: String::new(),
            meaning: example.zh.clone(),
            source: "example".to_string(),
            book_name: String::new(),
        };
    }
    VocabLookup { word: term.to_string(), source: "none".to_string(), ..Default::default() }
}

/// 把一个生词写进「我的生词本」（没有就创建；已存在于生词本或其它自建词本时不重复写入）。
/// 返回 true 表示这次真的新增了一张。纯数据操作，调用方负责锁与写盘。
pub(crate) fn add_word_in_state(
    state: &mut VocabState,
    word: &str,
    ipa: &str,
    meaning: &str,
) -> bool {
    let word = word.trim();
    if word.is_empty() {
        return false;
    }
    let lower = word.to_lowercase();
    let already = state
        .custom
        .iter()
        .any(|b| b.words.iter().any(|w| w.word.to_lowercase() == lower));
    if already {
        return false;
    }
    let entry = Word { word: word.to_string(), ipa: ipa.trim().to_string(), meaning: meaning.trim().to_string() };
    match state.custom.iter().position(|b| b.id == MY_VOCAB_ID) {
        Some(pos) => state.custom[pos].words.push(entry),
        None => state.custom.push(CustomBook {
            id: MY_VOCAB_ID.to_string(),
            name: MY_VOCAB_NAME.to_string(),
            words: vec![entry],
        }),
    }
    true
}

fn book_meta(state: &VocabState) -> (Vec<BookMeta>, Vec<BookMeta>) {
    let presets: Vec<BookMeta> = preset_books().iter().map(|(meta, _)| meta.clone()).collect();
    let custom: Vec<BookMeta> = state
        .custom
        .iter()
        .map(|b| BookMeta {
            id: b.id.clone(),
            name: b.name.clone(),
            category: "我的词本".to_string(),
            source: "本地导入 / 自建".to_string(),
            count: b.words.len(),
            preset: false,
        })
        .collect();
    (presets, custom)
}

fn active_book_id(state: &VocabState) -> String {
    if state.custom.iter().any(|b| b.id == state.active_book)
        || preset_books().iter().any(|(meta, _)| meta.id == state.active_book)
    {
        return state.active_book.clone();
    }
    DEFAULT_BOOK.to_string()
}

pub(crate) fn refresh_day(state: &mut VocabState, now_day: &str) -> bool {
    if state.day != now_day {
        state.day = now_day.to_string();
        state.new_today = 0;
        true
    } else {
        false
    }
}

fn new_card(book: &str, word: &Word, added: i64) -> Card {
    Card {
        book: book.to_string(),
        word: word.word.clone(),
        ipa: word.ipa.clone(),
        meaning: word.meaning.clone(),
        stability: 0.0,
        difficulty: 0.0,
        due: 0,
        scheduled_days: 0,
        learning_steps: 0,
        reps: 0,
        lapses: 0,
        state: 0,
        last_review: None,
        added,
    }
}

/// 某个词本的全部词卡：已有进度沿用，没学过的按新卡列出。
fn cards_for_book(state: &VocabState, book: &str) -> Vec<Card> {
    let mut out = Vec::new();
    if let Some(custom) = state.custom.iter().find(|b| b.id == book) {
        for (idx, w) in custom.words.iter().enumerate() {
            let existing = state.cards.iter().find(|c| c.book == book && c.word == w.word);
            out.push(existing.cloned().unwrap_or_else(|| new_card(book, w, idx as i64)));
        }
        return out;
    }
    for (meta, words) in preset_books() {
        if meta.id != book {
            continue;
        }
        for w in words {
            let existing = state.cards.iter().find(|c| c.book == book && c.word == w.word);
            out.push(existing.cloned().unwrap_or_else(|| new_card(book, w, 0)));
        }
    }
    out
}

fn stats_for(cards: &[Card], now_ms: i64) -> VocabStats {
    let mut stats = VocabStats { total: cards.len(), ..Default::default() };
    for c in cards {
        match c.state {
            0 => stats.new += 1,
            1 => stats.learning += 1,
            2 => stats.review += 1,
            _ => stats.relearning += 1,
        }
        if is_due(c, now_ms) {
            stats.due += 1;
        }
        if is_mastered(c) {
            stats.mastered += 1;
        }
    }
    stats
}

pub(crate) fn snapshot_raw(state: &VocabState, now_ms: i64) -> VocabSnapshot {
    let active_book = active_book_id(state);
    let cards = cards_for_book(state, &active_book);
    let (books, custom) = book_meta(state);
    let stats = stats_for(&cards, now_ms);
    VocabSnapshot {
        books,
        custom,
        active_book,
        cards,
        stats,
        settings: state.settings.clone(),
        new_today: state.new_today,
        now: now_ms,
    }
}

/* ───────────────────────── Tauri 命令 ───────────────────────── */

pub(crate) fn now_ms() -> i64 {
    chrono::Local::now().timestamp_millis()
}

#[tauri::command]
pub fn vocab_state(offset_ms: Option<i64>) -> Result<VocabSnapshot, String> {
    let _guard = VOCAB_LOCK.lock().map_err(|_| "词库锁不可用".to_string())?;
    let mut state = read_state_raw();
    if refresh_day(&mut state, &today_str()) {
        let _ = write_state_raw(&state);
    }
    Ok(snapshot_raw(&state, now_ms() + offset_ms.unwrap_or(0)))
}

/// 离线查词（PLAN §123）：按「我的生词本 → 预置词本 → 其它自建词本 → 真人例句库首条译文」找；
/// 不联网。找不到返回 `source: "none"` 的空结果（不是错误，界面仍可继续用模型翻译）。
#[tauri::command]
pub fn vocab_lookup(word: String) -> Result<VocabLookup, String> {
    let _guard = VOCAB_LOCK.lock().map_err(|_| "词库锁不可用".to_string())?;
    let state = read_state_raw();
    Ok(lookup_in_state(&state, &word))
}

/// 把划词结果加入「我的生词本」（PLAN §123）：已存在时不重复写入并返回 `added: false`；
/// 新增后写盘并返回最新快照。
#[tauri::command]
pub fn vocab_add_word(word: String, ipa: String, meaning: String) -> Result<VocabAddResult, String> {
    let _guard = VOCAB_LOCK.lock().map_err(|_| "词库锁不可用".to_string())?;
    let term = word.trim().to_string();
    if term.is_empty() {
        return Err("没有可加入生词本的单词".to_string());
    }
    let mut state = read_state_raw();
    refresh_day(&mut state, &today_str());
    let added = add_word_in_state(&mut state, &term, &ipa, &meaning);
    if added {
        write_state_raw(&state)?;
    }
    Ok(VocabAddResult { snapshot: snapshot_raw(&state, now_ms()), added })
}

/// 查一个词的真人例句（不含任何远程请求：例句库编在程序里，查询只读内存缓存）。
/// 查不到（比如新造词、词组写法不同）返回空数组，卡面显示「暂无真人例句」。
#[tauri::command]
pub fn vocab_examples(word: String) -> Vec<Example> {
    let key = word.trim().to_lowercase();
    if key.is_empty() {
        return Vec::new();
    }
    examples_db().get(&key).cloned().unwrap_or_default()
}

#[tauri::command]
pub fn vocab_select_book(active_book: String) -> Result<VocabSnapshot, String> {
    let _guard = VOCAB_LOCK.lock().map_err(|_| "词库锁不可用".to_string())?;
    let mut state = read_state_raw();
    refresh_day(&mut state, &today_str());
    let book = active_book.trim().to_string();
    if !(preset_books().iter().any(|(meta, _)| meta.id == book)
        || state.custom.iter().any(|b| b.id == book))
    {
        return Err(format!("没有这个词本：{book}"));
    }
    state.active_book = book;
    write_state_raw(&state)?;
    Ok(snapshot_raw(&state, now_ms()))
}

#[tauri::command]
pub fn vocab_rate(
    active_book: String,
    word: String,
    grade: i64,
    offset_ms: Option<i64>,
) -> Result<VocabSnapshot, String> {
    let _guard = VOCAB_LOCK.lock().map_err(|_| "词库锁不可用".to_string())?;
    let mut state = read_state_raw();
    refresh_day(&mut state, &today_str());
    let now = now_ms() + offset_ms.unwrap_or(0);
    let book = if active_book.trim().is_empty() { active_book_id(&state) } else { active_book.trim().to_string() };
    let cards = cards_for_book(&state, &book);
    let Some(card) = cards.iter().find(|c| c.word == word).cloned() else {
        return Err(format!("词本里没有：{word}"));
    };
    let was_new = card.state == 0;
    let scheduled = schedule_card(&card, now, grade, state.settings.target_retention);
    let pos = state.cards.iter().position(|c| c.book == book && c.word == word);
    match pos {
        Some(idx) => state.cards[idx] = scheduled,
        None => state.cards.push(scheduled),
    }
    if was_new {
        state.new_today += 1;
    }
    write_state_raw(&state)?;
    Ok(snapshot_raw(&state, now))
}

#[tauri::command]
pub fn vocab_import(
    name: String,
    content: String,
    kind: String,
    as_new: bool,
) -> Result<VocabSnapshot, String> {
    let _guard = VOCAB_LOCK.lock().map_err(|_| "词库锁不可用".to_string())?;
    let mut state = read_state_raw();
    refresh_day(&mut state, &today_str());
    let trimmed_name = name.trim().to_string();
    if trimmed_name.is_empty() {
        return Err("请输入词本名称".to_string());
    }
    let words = parse_import(&content, &kind)?;
    let mut seen = HashSet::new();
    let mut clean = Vec::new();
    let mut invalid = 0usize;
    for word in words {
        let key = word.word.trim().to_lowercase();
        if key.is_empty() {
            invalid += 1;
            continue;
        }
        if !seen.insert(key) || clean.len() >= MAX_IMPORT_WORDS {
            continue;
        }
        clean.push(Word {
            word: word.word.trim().to_string(),
            ipa: word.ipa.trim().to_string(),
            meaning: word.meaning.trim().to_string(),
        });
    }
    if clean.is_empty() {
        return Err("没有可导入的单词".to_string());
    }
    let base_id = safe_book_id(&trimmed_name);
    let mut id = base_id.clone();
    let mut n = 2;
    while state.custom.iter().any(|b| b.id == id) {
        id = format!("{base_id}_{n}");
        n += 1;
    }
    let count = clean.len();
    state.custom.push(CustomBook { id: id.clone(), name: trimmed_name, words: clean });
    if as_new {
        state.active_book = id;
    }
    write_state_raw(&state)?;
    let _ = (count, invalid);
    Ok(snapshot_raw(&state, now_ms()))
}

#[tauri::command]
pub fn vocab_set_settings(
    daily_new: Option<i64>,
    target_retention: Option<f64>,
    image_base_url: Option<String>,
    image_model: Option<String>,
    image_size: Option<String>,
    image_auto: Option<bool>,
    anki_url: Option<String>,
    anki_deck: Option<String>,
    speech_accent: Option<String>,
) -> Result<VocabSnapshot, String> {
    let _guard = VOCAB_LOCK.lock().map_err(|_| "词库锁不可用".to_string())?;
    let mut state = read_state_raw();
    refresh_day(&mut state, &today_str());
    if let Some(daily) = daily_new {
        state.settings.daily_new = daily.clamp(1, 500);
    }
    if let Some(target) = target_retention {
        state.settings.target_retention = target.clamp(0.7, 0.99);
    }
    if let Some(url) = image_base_url {
        state.settings.image_base_url = url.trim().to_string();
    }
    if let Some(model) = image_model {
        state.settings.image_model = model.trim().to_string();
    }
    if let Some(size) = image_size {
        state.settings.image_size = size.trim().to_string();
    }
    if let Some(auto) = image_auto {
        state.settings.image_auto = auto;
    }
    if let Some(url) = anki_url {
        state.settings.anki_url = url.trim().to_string();
    }
    if let Some(deck) = anki_deck {
        state.settings.anki_deck = deck.trim().to_string();
    }
    if let Some(accent) = speech_accent {
        state.settings.speech_accent = if accent.trim().eq_ignore_ascii_case("uk") {
            "uk".to_string()
        } else {
            "us".to_string()
        };
    }
    write_state_raw(&state)?;
    Ok(snapshot_raw(&state, now_ms()))
}

/// 打开「摸鱼背单词」小窗（独立 Webview 窗口，不进任务栏、始终置顶）。
/// 窗口已经开着就把它显示出来。
#[tauri::command]
pub async fn vocab_open_window(app: tauri::AppHandle) -> Result<(), String> {
    use tauri::Manager;
    if let Some(win) = app.get_webview_window("vocab") {
        let _ = win.show();
        let _ = win.set_focus();
        return Ok(());
    }
    let mut builder = tauri::WebviewWindowBuilder::new(
        &app,
        "vocab",
        tauri::WebviewUrl::App("index.html?vocab=1".into()),
    )
            .title("KN · 生词")
            .inner_size(380.0, 560.0)
            .min_inner_size(44.0, 44.0)
    .decorations(false)
    .transparent(true)
    .shadow(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(true);
    if let Ok(Some(monitor)) = app.primary_monitor() {
        let scale = monitor.scale_factor();
        let width = monitor.size().width as f64 / scale;
        let height = monitor.size().height as f64 / scale;
        builder = builder.position(
            (width - 380.0 - 28.0).max(0.0),
            (height - 560.0 - 90.0).max(0.0),
        );
    }
    builder
        .build()
        .map_err(|e| format!("无法打开生词本小窗：{e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn card() -> Card {
        Card {
            book: "Oxford3000".into(),
            word: "cancel".into(),
            ipa: String::new(),
            meaning: " vt. 取消".into(),
            stability: 0.0,
            difficulty: 0.0,
            due: 0,
            scheduled_days: 0,
            learning_steps: 0,
            reps: 0,
            lapses: 0,
            state: 0,
            last_review: None,
            added: 0,
        }
    }

    #[test]
    fn preset_books_parse() {
        let books = preset_books();
        assert_eq!(books.len(), 41);
        // 每套词本都解析出词、没有重复单词、没有空释义。
        let mut total = 0usize;
        for (meta, words) in books {
            assert!(words.len() > 300, "{} 词数太少：{}", meta.id, words.len());
            assert_eq!(meta.count, words.len(), "{} 计数与词数不一致", meta.id);
            let lower: HashSet<String> = words.iter().map(|w| w.word.to_lowercase()).collect();
            assert_eq!(lower.len(), words.len(), "{} 有重复单词", meta.id);
            assert!(words.iter().all(|w| !w.meaning.trim().is_empty()), "{} 有空释义", meta.id);
            total += words.len();
        }
        assert_eq!(total, 85_734);
        assert_eq!(books[0].0.id, "Oxford3000");
        assert_eq!(books[0].0.category, "核心词汇");
        // Oxford3000：释义是数组、ukphone 有音标。
        let cancel = books[0].1.iter().find(|w| w.word == "cancel").unwrap();
        assert!(cancel.meaning.contains("取消"));
        assert!(!cancel.ipa.is_empty());
        // IELTS_XDF_7000：trans 是单个字符串，也能解析出释义与音标。
        let xdf = books.iter().find(|(m, _)| m.id == "IELTS_XDF_7000").unwrap();
        let considerable = xdf.1.iter().find(|w| w.word == "considerable").unwrap();
        assert!(considerable.meaning.contains("相当大"));
        assert!(!considerable.ipa.is_empty());
        // 没有音标的词本也能正常读取（不 panic、ipa 为空串）。
        let tech = books.iter().find(|(m, _)| m.id == "linux-command").unwrap();
        assert!(tech.1.iter().any(|w| w.ipa.is_empty()));
    }

    #[test]
    fn new_card_learning_steps_follow_sip() {
        let c = card();
        let t0 = 1_700_000_000_000i64;
        let again = schedule_card(&c, t0, 1, 0.9);
        assert_eq!(again.state, 1);
        assert_eq!(again.due, t0 + 60_000);
        let hard = schedule_card(&c, t0, 2, 0.9);
        assert_eq!(hard.due, t0 + 6 * 60_000);
        let good = schedule_card(&c, t0, 3, 0.9);
        assert_eq!(good.due, t0 + 10 * 60_000);
        assert_eq!(good.reps, 1);
        assert_eq!(good.added, t0, "首次评分要把 Added 记成首次评分时间");
        assert_eq!(good.stability, W[2]);
        // 再次评分不改首次评分时间。
        let good_again = schedule_card(&good, t0 + 10 * 60_000, 3, 0.9);
        assert_eq!(good_again.added, t0);
        let easy = schedule_card(&c, t0, 4, 0.9);
        assert_eq!(easy.state, 2);
        assert!(easy.scheduled_days >= 1);
        assert_eq!(easy.due, t0 + easy.scheduled_days * DAY_MS);
    }

    #[test]
    fn learning_good_graduates_to_review() {
        let c = card();
        let t0 = 1_700_000_000_000i64;
        let learning = schedule_card(&c, t0, 3, 0.9);
        let review = schedule_card(&learning, t0 + 10 * 60_000, 3, 0.9);
        assert_eq!(review.state, 2);
        assert!(review.scheduled_days >= 1);
        assert!(review.stability > learning.stability);
    }

    #[test]
    fn review_again_enters_relearning_and_counts_lapse() {
        let t0 = 1_700_000_000_000i64;
        let mut review = card();
        review.state = 2;
        review.stability = 10.0;
        review.difficulty = 5.0;
        review.last_review = Some(t0);
        review.scheduled_days = 10;
        review.due = t0 + 10 * DAY_MS;
        let lapsed = schedule_card(&review, t0 + 10 * DAY_MS, 1, 0.9);
        assert_eq!(lapsed.state, 3);
        assert_eq!(lapsed.lapses, 1);
        assert_eq!(lapsed.due, t0 + 10 * DAY_MS + 5 * 60_000);
        assert!(lapsed.stability < review.stability);
        // 到期后才进复习队列。
        assert!(!is_due(&lapsed, lapsed.due - 1));
        assert!(is_due(&lapsed, lapsed.due));
    }

    #[test]
    fn import_parses_text_and_json() {
        let plain = parse_import("# 注释\napple 苹果\nbanana|香蕉\ncherry\t樱桃\ndate,枣\napple 重复\n", "txt").unwrap();
        let words: Vec<&str> = plain.iter().map(|w| w.word.as_str()).collect();
        assert_eq!(words, vec!["apple", "banana", "cherry", "date"]);
        assert_eq!(plain[0].meaning, "苹果");
        assert_eq!(plain[2].meaning, "樱桃");
        assert!(parse_import("   \n", "txt").is_err());
        let json = parse_qwerty_book(r#"[{"name":"alpha","trans":["n. 甲","adj. 第一"],"usphone":"a","ukphone":"b"}]"#).unwrap();
        assert_eq!(json[0].word, "alpha");
        assert_eq!(json[0].meaning, "n. 甲；adj. 第一");
        assert_eq!(json[0].ipa, "b");
        assert!(parse_import("[{\"name\":\"\"}]", "json").is_ok());
    }

    #[test]
    fn lookup_prefers_book_then_examples() {
        // 离线查词：预置词本命中 → book；生词本里的词优先于预置词本 → vocab；空输入 → none。
        // （适配：预置词本条目名 trim 后再比对，所以 IELTSLiuHongbo538 里带尾空格的「adapt to 」也能命中。）
        let state = VocabState::default();
        let cancel = lookup_in_state(&state, "cancel");
        assert_eq!(cancel.source, "book");
        assert!(cancel.meaning.contains("取消"));
        assert!(!cancel.ipa.is_empty());
        assert!(cancel.book_name.contains("牛津"));
        // 大小写与前后空白无关。
        let upper = lookup_in_state(&state, "  CANCEL ");
        assert_eq!(upper.word, "cancel");
        assert_eq!(upper.meaning, cancel.meaning);
        // 词组同样能在预置词本里查到（刘洪波 538 考点词里有「adapt to」）；都没有则回落 none。
        let phrase = lookup_in_state(&state, "adapt to");
        assert_eq!(phrase.source, "book");
        assert!(phrase.meaning.contains("适应"));
        assert!(phrase.book_name.contains("刘洪波"));
        let empty = lookup_in_state(&state, "   ");
        assert_eq!(empty.source, "none");
        let unknown = lookup_in_state(&state, "zzzzunknownword");
        assert_eq!(unknown.source, "none");
        // 生词本里查得到、且与预置词本重名时，生词本（vocab）优先。
        let mut state = VocabState::default();
        assert!(add_word_in_state(&mut state, "cancel", "", "自建词本的取消"));
        let mine = lookup_in_state(&state, "cancel");
        assert_eq!(mine.source, "vocab");
        assert_eq!(mine.meaning, "自建词本的取消");
        assert_eq!(mine.book_name, MY_VOCAB_NAME);
    }

    #[test]
    fn add_word_creates_my_vocab_and_dedupes() {
        let mut state = VocabState::default();
        assert!(add_word_in_state(&mut state, "serendipity", "ˌserənˈdipəti", "n. 意外发现珍奇事物的运气"));
        let book = state.custom.iter().find(|b| b.id == MY_VOCAB_ID).unwrap();
        assert_eq!(book.name, MY_VOCAB_NAME);
        assert_eq!(book.words.len(), 1);
        assert_eq!(book.words[0].word, "serendipity");
        // 同一词再次加入（大小写不同）不新增，也不新建第二本。
        assert!(!add_word_in_state(&mut state, "Serendipity", "", "另一条"));
        assert_eq!(state.custom.len(), 1);
        assert_eq!(state.custom[0].words.len(), 1);
        // 已经存在于其它自建词本里的词不重复写进生词本。
        state.custom.insert(
            0,
            CustomBook {
                id: "custom_other".into(),
                name: "我的词本".into(),
                words: vec![Word { word: "resilience".into(), ipa: String::new(), meaning: "n. 韧性".into() }],
            },
        );
        assert!(!add_word_in_state(&mut state, "resilience", "", "x"));
        assert_eq!(state.custom.iter().find(|b| b.id == MY_VOCAB_ID).unwrap().words.len(), 1);
        // 生词本里的词查得到，来源是 vocab。
        let hit = lookup_in_state(&state, "serendipity");
        assert_eq!(hit.source, "vocab");
        assert!(hit.meaning.contains("运气"));
    }

    #[test]
    fn lookup_matches_custom_imported_book() {
        let mut state = VocabState::default();
        state.custom.push(CustomBook {
            id: "custom_my_words".into(),
            name: "我的词本".into(),
            words: vec![Word { word: "moyu".into(), ipa: "mōyú".into(), meaning: "v. 摸鱼，偷闲".into() }],
        });
        let hit = lookup_in_state(&state, "MOYU");
        assert_eq!(hit.source, "book");
        assert_eq!(hit.book_name, "我的词本");
        assert_eq!(hit.ipa, "mōyú");
    }

    #[test]
    fn mastery_threshold() {
        let mut c = card();
        c.state = 2;
        c.scheduled_days = 20;
        assert!(!is_mastered(&c));
        c.scheduled_days = 21;
        assert!(is_mastered(&c));
    }

    #[test]
    fn examples_cover_real_sources() {
        let db = examples_db();
        assert!(db.len() > 20_000, "例句库词条太少：{}", db.len());
        let total: usize = db.values().map(|v| v.len()).sum();
        assert!(total > 50_000, "例句总数太少：{total}");
        let aged = db.get("aged").unwrap();
        assert_eq!(aged[0].en, "He has two children, aged 4 and 1.");
        assert_eq!(aged[0].scene, "日常");
        assert!(aged.iter().any(|e| e.en.contains("aged")));
        // 近重复例句只留一句（`They have two children aged five and seven.` 被合并），
        // 被合并那句的词典义项挂到保留句上，另一个义项（年老的）仍在。
        assert_eq!(aged.len(), 4, "aged 去重后应有 4 句：{aged:#?}");
        assert!(aged.iter().all(|e| !e.en.contains("five and seven")));
        assert!(aged[0].sense.contains("年龄为"), "合并后的义项：{}", aged[0].sense);
        assert!(aged.iter().any(|e| e.sense.contains("年老的")));
        for source in ["tatoeba", "movie", "wordnet"] {
            assert!(
                db.values().flatten().any(|e| e.source == source),
                "缺少来源 {source}"
            );
        }
        let beginning = db.get("beginning").unwrap();
        let movie = beginning
            .iter()
            .find(|e| e.source == "movie" && e.by.contains("Casablanca"))
            .expect("beginning 应有《Casablanca》的电影台词");
        assert!(movie.scene == "影视台词");
        assert!(movie.en.contains("beginning of a beautiful friendship"));
        let attend = db.get("attend").unwrap();
        assert!(attend.len() >= 5, "attend 应同时有真人例句与词典义项例句");
        let senses: Vec<&str> = attend
            .iter()
            .filter(|e| e.source == "dict")
            .map(|e| e.sense.as_str())
            .collect();
        assert!(senses.iter().any(|s| s.contains("参加")), "attend 义项：{senses:?}");
        assert!(senses.iter().any(|s| s.contains("照料")), "attend 义项：{senses:?}");
        assert!(attend.iter().all(|e| e.source != "dict" || !e.sense.is_empty()));
        assert!(db.values().all(|v| v.len() <= MAX_EXAMPLES));
        assert!(db.get("embedding").is_none() || db.get("embedding").unwrap().is_empty());
        assert!(db.get("kubernetes").is_none());
    }

    #[test]
    fn examples_query_is_local_and_case_insensitive() {
        let aged = vocab_examples("  AGED ".to_string());
        assert!(!aged.is_empty());
        assert_eq!(aged[0].source, "tatoeba");
        assert!(aged.len() <= MAX_EXAMPLES);
        assert!(vocab_examples("kubernetes".to_string()).is_empty());
        assert!(vocab_examples("   ".to_string()).is_empty());
    }

    #[test]
    fn dedupe_similarity_and_rules() {
        // 不同主语/数字写法，但讲同一件事 → 判重。
        assert!(
            example_similarity(
                "He has two children, aged 4 and 1.",
                "They have two children aged five and seven."
            ) >= DUPLICATE_SIMILARITY
        );
        // 只差时态/情态（will accompany vs accompanied）→ 判重。
        assert!(
            example_similarity(
                "She will accompany me on the piano.",
                "She accompanied me on the piano."
            ) >= DUPLICATE_SIMILARITY
        );
        // 主宾都换了人，是不同人在不同场合做的事 → 不硬判重。
        assert!(
            example_similarity(
                "She will accompany me on the piano.",
                "I accompanied her on the piano."
            ) < DUPLICATE_SIMILARITY
        );
        // 同一单词的不同义项 → 不能判重。
        assert!(
            example_similarity(
                "She looks after her aged parents.",
                "He has two children, aged 4 and 1."
            ) < DUPLICATE_SIMILARITY
        );
        let make = |en: &str, sense: &str| Example {
            en: en.to_string(),
            sense: sense.to_string(),
            ..Default::default()
        };
        // 保留句没有义项、被删句有义项：义项合并到保留句。
        let out = dedupe_examples(vec![
            make("Thanks for your generosity.", ""),
            make("Thank you for your generosity.", "n. 慷慨"),
            make("He showed great generosity.", "n. 慷慨"),
        ]);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].sense, "n. 慷慨");
        // 两条都有不同义项：都保留，不误删。
        let out = dedupe_examples(vec![
            make("Put the books on the shelf.", "n. 架子"),
            make("Put the book on the shelf.", "n. 书架"),
        ]);
        assert_eq!(out.len(), 2);
        // 空句子不参与判重。
        assert_eq!(example_similarity("", ""), 0.0);
    }
}
