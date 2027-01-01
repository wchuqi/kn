//! 摸鱼背单词的生词同步到 Anki（PLAN §122）。
//!
//! - 直接改编 Sip `ext/sip-native/src/book_ai.rs:1308-1441` 的 AnkiConnect 客户端：
//!   通过本机 AnkiConnect（默认 `http://127.0.0.1:8765`，Anki 插件 2055492159）的
//!   `version` / `createDeck` / `modelNames` / `createModel` / `canAddNotes` / `addNotes`
//!   把 KN 词库里的生词卡片批量推送成 Anki 笔记（字段 Word / Meaning / Context）。
//! - 只有用户点「测试连接」或「同步生词到 Anki」时才会访问用户填写的 AnkiConnect 地址；
//!   学习、进度、例句仍然完全离线。AnkiConnect 地址与牌组保存在本机 `vocab/state.json`
//!   的 `settings.ankiUrl` / `settings.ankiDeck`。

use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};

use crate::vocab::{self, Card, VocabState};

pub(crate) const ANKI_DEFAULT_URL: &str = "http://127.0.0.1:8765";
pub(crate) const ANKI_DEFAULT_DECK: &str = "KN · 生词本";
pub(crate) const ANKI_MODEL: &str = "KN Vocabulary";
const ANKI_TAG: &str = "kn-vocab";
const ANKI_TIMEOUT_SECS: u64 = 12;

pub fn default_anki_url() -> String {
    ANKI_DEFAULT_URL.to_string()
}

pub fn default_anki_deck() -> String {
    ANKI_DEFAULT_DECK.to_string()
}

/// Anki 笔记字段：Word / Meaning / Context（与 Sip 的 Anki 模型一致）。
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct AnkiFields {
    #[serde(rename = "Word")]
    pub word: String,
    #[serde(rename = "Meaning")]
    pub meaning: String,
    #[serde(rename = "Context")]
    pub context: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AnkiOptions {
    pub allow_duplicate: bool,
    pub duplicate_scope: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AnkiNote {
    pub deck_name: String,
    pub model_name: String,
    pub fields: AnkiFields,
    pub options: AnkiOptions,
    pub tags: Vec<String>,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AnkiSyncResult {
    pub ok: bool,
    pub version: Option<i64>,
    pub added: usize,
    pub skipped: usize,
    pub total: usize,
    pub deck: String,
    pub url: String,
}

/// 把词库卡片转成 Anki 笔记：按归一化单词去重（保留先出现的），跳过空词；
/// Meaning 是中文释义（有音标时附在下一行），Context 取该词第一条真人例句的英文原句。
pub fn build_anki_notes(cards: &[Card], deck: &str) -> Vec<AnkiNote> {
    let mut seen = std::collections::HashSet::new();
    let mut notes = Vec::new();
    for card in cards {
        let word = card.word.trim();
        if word.is_empty() {
            continue;
        }
        if !seen.insert(word.to_lowercase()) {
            continue;
        }
        let mut meaning = card.meaning.trim().to_string();
        let ipa = card.ipa.trim();
        if !ipa.is_empty() {
            if !meaning.is_empty() {
                meaning.push('\n');
            }
            meaning.push('/');
            meaning.push_str(ipa);
            meaning.push('/');
        }
        let context = vocab::vocab_examples(word.to_string())
            .into_iter()
            .next()
            .map(|e| e.en)
            .unwrap_or_default();
        notes.push(AnkiNote {
            deck_name: deck.to_string(),
            model_name: ANKI_MODEL.to_string(),
            fields: AnkiFields {
                word: word.to_string(),
                meaning,
                context,
            },
            options: AnkiOptions {
                allow_duplicate: false,
                duplicate_scope: "deck".to_string(),
            },
            tags: vec![ANKI_TAG.to_string()],
        });
    }
    notes
}

/// Anki 笔记模型定义（三个字段 + 一张「看词想义」卡片模板）。
pub fn anki_model_definition() -> Value {
    let css = ".card{font-family:-apple-system,system-ui,sans-serif;font-size:20px;line-height:1.55;text-align:left;}.word{font-size:28px;font-weight:600;}.ctx{margin-top:14px;font-size:16px;opacity:.68;}";
    json!({
        "modelName": ANKI_MODEL,
        "inOrderFields": ["Word", "Meaning", "Context"],
        "css": css,
        "cardTemplates": [{
            "Name": "Recognize",
            "Front": "<div class=\"word\">{{Word}}</div>",
            "Back": "<div class=\"word\">{{Word}}</div><hr id=\"answer\">{{Meaning}}<div class=\"ctx\">{{Context}}</div>"
        }]
    })
}

/// AnkiConnect 请求体：`{ action, version: 6, params }`。
pub fn anki_request(action: &str, params: Value) -> Value {
    json!({ "action": action, "version": 6, "params": params })
}

/// 解析 AnkiConnect 响应：`error` 非空时返回中文错误，否则取 `result`。
pub fn parse_anki_response(body: &str) -> Result<Value, String> {
    let parsed: Value = serde_json::from_str(body)
        .map_err(|e| format!("AnkiConnect 返回了无法解析的内容：{e}"))?;
    if let Some(err) = parsed.get("error").and_then(Value::as_str) {
        return Err(format!("AnkiConnect 错误：{err}"));
    }
    Ok(parsed.get("result").cloned().unwrap_or(Value::Null))
}

/// 按 `canAddNotes` 返回的布尔数组过滤出可以新增的笔记。
pub fn filter_addable(notes: &[AnkiNote], allowed: &Value) -> Vec<AnkiNote> {
    let flags = allowed.as_array();
    notes
        .iter()
        .enumerate()
        .filter(|(i, _)| {
            flags
                .and_then(|a| a.get(*i))
                .and_then(Value::as_bool)
                .unwrap_or(false)
        })
        .map(|(_, n)| n.clone())
        .collect()
}

/// 解析本次同步用的 AnkiConnect 地址与牌组：请求参数优先，其次本机设置，最后默认值。
pub fn resolve_anki_config(
    url: Option<&str>,
    deck: Option<&str>,
    state: &VocabState,
) -> (String, String) {
    let url = url
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| {
            let s = state.settings.anki_url.trim();
            (!s.is_empty()).then(|| s.to_string())
        })
        .unwrap_or_else(|| ANKI_DEFAULT_URL.to_string());
    let deck = deck
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| {
            let s = state.settings.anki_deck.trim();
            (!s.is_empty()).then(|| s.to_string())
        })
        .unwrap_or_else(|| ANKI_DEFAULT_DECK.to_string());
    (url, deck)
}

pub(crate) fn anki_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(ANKI_TIMEOUT_SECS))
        .build()
        .map_err(|e| format!("无法创建 AnkiConnect 客户端：{e}"))
}

pub(crate) async fn anki_invoke(
    client: &reqwest::Client,
    url: &str,
    action: &str,
    params: Value,
) -> Result<Value, String> {
    let resp = client
        .post(url)
        .json(&anki_request(action, params))
        .send()
        .await
        .map_err(|_| {
            format!(
                "无法连接本机 AnkiConnect（{url}），请确认 Anki 桌面端已打开且已安装插件 2055492159"
            )
        })?;
    if !resp.status().is_success() {
        return Err(format!("AnkiConnect HTTP {}", resp.status()));
    }
    let body = resp
        .text()
        .await
        .map_err(|e| format!("读取 AnkiConnect 响应失败：{e}"))?;
    parse_anki_response(&body)
}

async fn ensure_anki_model(
    client: &reqwest::Client,
    url: &str,
    deck: &str,
) -> Result<(), String> {
    let _ = anki_invoke(client, url, "createDeck", json!({ "deck": deck })).await?;
    let models = anki_invoke(client, url, "modelNames", json!({})).await?;
    let exists = models
        .as_array()
        .is_some_and(|arr| arr.iter().any(|v| v.as_str() == Some(ANKI_MODEL)));
    if !exists {
        let _ = anki_invoke(client, url, "createModel", anki_model_definition()).await?;
    }
    Ok(())
}

/// 测试 AnkiConnect 连接（`test_only = true`）或把词库里的全部生词卡片同步到 Anki。
/// 成功后把本次使用的地址与牌组写回本机 `vocab/state.json`。
#[tauri::command]
pub async fn vocab_anki_sync(
    url: Option<String>,
    deck: Option<String>,
    test_only: Option<bool>,
) -> Result<AnkiSyncResult, String> {
    let state = vocab::read_state_raw();
    let (url, deck) = resolve_anki_config(url.as_deref(), deck.as_deref(), &state);
    let client = anki_client()?;
    if test_only.unwrap_or(false) {
        let ver = anki_invoke(&client, &url, "version", json!({})).await?;
        let version = ver.as_i64();
        vocab::save_anki_config(&url, &deck)?;
        return Ok(AnkiSyncResult {
            ok: true,
            version,
            added: 0,
            skipped: 0,
            total: 0,
            deck,
            url,
        });
    }
    ensure_anki_model(&client, &url, &deck).await?;
    let notes = build_anki_notes(&state.cards, &deck);
    let total = notes.len();
    if total == 0 {
        vocab::save_anki_config(&url, &deck)?;
        return Ok(AnkiSyncResult {
            ok: true,
            version: None,
            added: 0,
            skipped: 0,
            total: 0,
            deck,
            url,
        });
    }
    let allowed = anki_invoke(&client, &url, "canAddNotes", json!({ "notes": &notes })).await?;
    let fresh = filter_addable(&notes, &allowed);
    let added = fresh.len();
    let skipped = total - added;
    if !fresh.is_empty() {
        let _ = anki_invoke(&client, &url, "addNotes", json!({ "notes": &fresh })).await?;
    }
    vocab::save_anki_config(&url, &deck)?;
    Ok(AnkiSyncResult {
        ok: true,
        version: None,
        added,
        skipped,
        total,
        deck,
        url,
    })
}

/// 一条要同步到 Anki 的 FSRS 复习进度（只含已学过的词：`reps > 0`）。
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AnkiProgressItem {
    pub word: String,
    pub due_ms: i64,
    /// 本地日期 `YYYY-MM-DD`（AnkiConnect `setDueDate` 的 `days` 参数）。
    pub due_date: String,
    pub reps: i64,
    pub lapses: i64,
    pub stability: f64,
    pub difficulty: f64,
    pub state: u8,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AnkiProgressResult {
    pub ok: bool,
    /// 已学过的词数（去重后）。
    pub total: usize,
    /// 在 Anki 牌组里找到对应卡片的词数。
    pub matched: usize,
    /// 实际更新了到期日与进度标签的词数。
    pub updated: usize,
    /// 牌组里找不到对应卡片的词数。
    pub skipped: usize,
    pub deck: String,
    pub url: String,
}

/// 把毫秒时间戳写成 AnkiConnect `setDueDate` 要的本地日期 `YYYY-MM-DD`。
pub fn due_date_string(due_ms: i64, fallback_ms: i64) -> String {
    let ms = if due_ms > 0 { due_ms } else { fallback_ms };
    let dt: chrono::DateTime<chrono::Local> = (std::time::UNIX_EPOCH + Duration::from_millis(ms.max(0) as u64)).into();
    dt.format("%Y-%m-%d").to_string()
}

/// 从词库卡片里挑出已学过的词（`reps > 0` 且词非空），按小写去重（保留先出现的），
/// 生成要同步到 Anki 的 FSRS 进度计划。
pub fn build_progress_plan(cards: &[Card], now_ms: i64) -> Vec<AnkiProgressItem> {
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for card in cards {
        let word = card.word.trim();
        if word.is_empty() || card.reps <= 0 {
            continue;
        }
        if !seen.insert(word.to_lowercase()) {
            continue;
        }
        out.push(AnkiProgressItem {
            word: word.to_string(),
            due_ms: card.due,
            due_date: due_date_string(card.due, now_ms),
            reps: card.reps,
            lapses: card.lapses,
            stability: card.stability,
            difficulty: card.difficulty,
            state: card.state,
        });
    }
    out
}

/// 写进 Anki 笔记的进度标签：一个 `kn-fsrs` 标记 + 到期日 / 复习次数 / 遗忘次数 / 状态 /
/// 稳定度 / 难度。下次同步会先移除旧的 `kn-fsrs*` 标签再写新的，不会越积越多。
pub fn progress_tags(item: &AnkiProgressItem) -> Vec<String> {
    vec![
        "kn-fsrs".to_string(),
        format!("kn-fsrs-reps-{}", item.reps),
        format!("kn-fsrs-lapses-{}", item.lapses),
        format!("kn-fsrs-state-{}", item.state),
        format!("kn-fsrs-due-{}", item.due_date.replace('-', "")),
        format!("kn-fsrs-stability-{:.2}", item.stability),
        format!("kn-fsrs-difficulty-{:.2}", item.difficulty),
    ]
}

/// 从 Anki 卡片现有的标签里挑出上次同步写进去的 `kn-fsrs*` 标签（用于先移除再写新值）。
pub fn old_fsrs_tags(tags: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for tag in tags {
        let clean = tag.trim();
        if clean.starts_with("kn-fsrs") && !out.iter().any(|t| t == clean) {
            out.push(clean.to_string());
        }
    }
    out
}

/// Anki 搜索语法里的引号 / 反斜杠转义。
fn escape_anki_query(raw: &str) -> String {
    raw.replace('\\', "\\\\").replace('"', "\\\"")
}

/// 在指定牌组里按 Word 字段找 Anki 卡片：`deck:"<牌组>" Word:"<单词>"`。
pub fn anki_search_query(deck: &str, word: &str) -> String {
    format!("deck:\"{}\" Word:\"{}\"", escape_anki_query(deck.trim()), escape_anki_query(word.trim()))
}

/// 把词库里已学过的词的 FSRS 复习进度同步到 Anki：按 Word 找到牌组里的卡片，
/// 先移除旧的 `kn-fsrs*` 标签，再写新的进度标签，并把到期日设成 KN 的 FSRS 到期日。
/// 只更新 Anki 里已经存在的卡片（不新建笔记；新建走「同步生词到 Anki」）。
#[tauri::command]
pub async fn vocab_anki_sync_progress(
    url: Option<String>,
    deck: Option<String>,
) -> Result<AnkiProgressResult, String> {
    let state = vocab::read_state_raw();
    let (url, deck) = resolve_anki_config(url.as_deref(), deck.as_deref(), &state);
    let client = anki_client()?;
    let now = chrono::Local::now().timestamp_millis();
    let plan = build_progress_plan(&state.cards, now);
    let total = plan.len();
    if total == 0 {
        vocab::save_anki_config(&url, &deck)?;
        return Ok(AnkiProgressResult {
            ok: true,
            total: 0,
            matched: 0,
            updated: 0,
            skipped: 0,
            deck,
            url,
        });
    }
    let mut matched = 0usize;
    let mut updated = 0usize;
    let mut skipped = 0usize;
    for item in &plan {
        let query = anki_search_query(&deck, &item.word);
        let cards = anki_invoke(&client, &url, "findCards", json!({ "query": query })).await?;
        let ids: Vec<i64> = cards
            .as_array()
            .map(|arr| arr.iter().filter_map(Value::as_i64).collect())
            .unwrap_or_default();
        if ids.is_empty() {
            skipped += 1;
            continue;
        }
        matched += 1;
        let info = anki_invoke(&client, &url, "cardsInfo", json!({ "cards": &ids })).await?;
        let mut existing_tags: Vec<String> = Vec::new();
        if let Some(arr) = info.as_array() {
            for card in arr {
                if let Some(tags) = card.get("tags").and_then(Value::as_array) {
                    for tag in tags {
                        if let Some(text) = tag.as_str() {
                            existing_tags.push(text.to_string());
                        }
                    }
                }
            }
        }
        let old = old_fsrs_tags(&existing_tags);
        if !old.is_empty() {
            let _ = anki_invoke(&client, &url, "removeTags", json!({ "cards": &ids, "tags": old.join(" ") })).await?;
        }
        let new_tags = progress_tags(item);
        let _ = anki_invoke(&client, &url, "addTags", json!({ "cards": &ids, "tags": new_tags.join(" ") })).await?;
        let _ = anki_invoke(&client, &url, "setDueDate", json!({ "cards": &ids, "days": item.due_date })).await?;
        updated += 1;
    }
    vocab::save_anki_config(&url, &deck)?;
    Ok(AnkiProgressResult {
        ok: true,
        total,
        matched,
        updated,
        skipped,
        deck,
        url,
    })
}
#[cfg(test)]
mod tests {
    use super::*;

    fn card(book: &str, word: &str, ipa: &str, meaning: &str) -> Card {
        Card {
            book: book.to_string(),
            word: word.to_string(),
            ipa: ipa.to_string(),
            meaning: meaning.to_string(),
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
    fn builds_notes_with_meaning_ipa_and_first_example() {
        let cards = vec![
            card("Oxford3000", "aged", "eɪdʒd", "年老的"),
            card("custom", "Aged", "", "重复词"),
            card("custom", "moyu", "", "摸鱼"),
            card("custom", "  ", "", "空词"),
        ];
        let notes = build_anki_notes(&cards, "KN · 生词本");
        assert_eq!(notes.len(), 2);
        assert_eq!(notes[0].deck_name, "KN · 生词本");
        assert_eq!(notes[0].model_name, ANKI_MODEL);
        assert_eq!(notes[0].fields.word, "aged");
        assert_eq!(notes[0].fields.meaning, "年老的\n/eɪdʒd/");
        assert_eq!(notes[0].fields.context, "He has two children, aged 4 and 1.");
        assert_eq!(notes[0].options.allow_duplicate, false);
        assert_eq!(notes[0].options.duplicate_scope, "deck");
        assert_eq!(notes[0].tags, vec!["kn-vocab".to_string()]);
        assert_eq!(notes[1].fields.word, "moyu");
        assert_eq!(notes[1].fields.meaning, "摸鱼");
        assert_eq!(notes[1].fields.context, "");
    }

    #[test]
    fn model_definition_has_three_fields_and_template() {
        let model = anki_model_definition();
        assert_eq!(model["modelName"], ANKI_MODEL);
        assert_eq!(model["inOrderFields"], json!(["Word", "Meaning", "Context"]));
        let front = model["cardTemplates"][0]["Front"].as_str().unwrap();
        let back = model["cardTemplates"][0]["Back"].as_str().unwrap();
        assert!(front.contains("{{Word}}"));
        assert!(back.contains("{{Meaning}}") && back.contains("{{Context}}"));
    }

    #[test]
    fn parses_anki_response_and_surfaces_error() {
        assert_eq!(
            parse_anki_response(r#"{"result": 6, "error": null}"#).unwrap(),
            json!(6)
        );
        let err = parse_anki_response(r#"{"result": null, "error": "deck not found"}"#).unwrap_err();
        assert!(err.contains("AnkiConnect 错误：deck not found"), "{err}");
        assert!(parse_anki_response("not json").is_err());
    }

    #[test]
    fn filters_addable_notes_by_allowed_flags() {
        let cards = vec![
            card("b", "one", "", "一"),
            card("b", "two", "", "二"),
            card("b", "three", "", "三"),
        ];
        let notes = build_anki_notes(&cards, "deck");
        let fresh = filter_addable(&notes, &json!([true, false, true]));
        assert_eq!(fresh.len(), 2);
        assert_eq!(fresh[0].fields.word, "one");
        assert_eq!(fresh[1].fields.word, "three");
        assert!(filter_addable(&notes, &json!([])).is_empty());
    }

    #[test]
    fn resolves_config_with_payload_then_state_then_default() {
        let mut state = VocabState::default();
        let (url, deck) = resolve_anki_config(None, None, &state);
        assert_eq!(url, ANKI_DEFAULT_URL);
        assert_eq!(deck, ANKI_DEFAULT_DECK);
        state.settings.anki_url = "http://127.0.0.1:9999".to_string();
        state.settings.anki_deck = "我的牌组".to_string();
        let (url, deck) = resolve_anki_config(None, None, &state);
        assert_eq!(url, "http://127.0.0.1:9999");
        assert_eq!(deck, "我的牌组");
        let (url, deck) = resolve_anki_config(Some(" http://127.0.0.1:8765 "), Some(" 临时 "), &state);
        assert_eq!(url, "http://127.0.0.1:8765");
        assert_eq!(deck, "临时");
    }

    #[test]
    fn request_uses_version_6_and_action() {
        let req = anki_request("version", json!({}));
        assert_eq!(req["action"], "version");
        assert_eq!(req["version"], 6);
        assert_eq!(req["params"], json!({}));
    }

    fn studied_card(word: &str, reps: i64, lapses: i64, due: i64, stability: f64, difficulty: f64, state: u8) -> Card {
        let mut c = card("custom", word, "", "释义");
        c.reps = reps;
        c.lapses = lapses;
        c.due = due;
        c.stability = stability;
        c.difficulty = difficulty;
        c.state = state;
        c
    }

    #[test]
    fn progress_plan_only_includes_studied_words_deduped() {
        let now = 1_800_000_000_000i64;
        let cards = vec![
            studied_card("aged", 3, 1, 1_800_000_000_000, 4.25, 5.5, 2),
            studied_card("Aged", 9, 9, 1_800_000_000_000, 9.0, 9.0, 2),
            studied_card("fresh", 0, 0, now, 0.0, 0.0, 0),
            studied_card("  ", 2, 0, now, 1.0, 1.0, 1),
            studied_card("moyu", 1, 0, 0, 1.5, 3.0, 1),
        ];
        let plan = build_progress_plan(&cards, now);
        assert_eq!(plan.len(), 2);
        assert_eq!(plan[0].word, "aged");
        assert_eq!(plan[0].reps, 3);
        assert_eq!(plan[0].lapses, 1);
        assert_eq!(plan[0].stability, 4.25);
        assert_eq!(plan[0].difficulty, 5.5);
        assert_eq!(plan[0].state, 2);
        assert_eq!(plan[0].due_date, due_date_string(1_800_000_000_000, now));
        assert_eq!(plan[1].word, "moyu");
        // due = 0 时用当前时间兜底
        assert_eq!(plan[1].due_date, due_date_string(0, now));
        assert_eq!(due_date_string(0, now), due_date_string(now, now));
    }

    #[test]
    fn progress_tags_cover_marker_and_fsrs_fields() {
        let item = AnkiProgressItem {
            word: "aged".into(),
            due_ms: 1_800_000_000_000,
            due_date: "2027-01-05".into(),
            reps: 3,
            lapses: 1,
            stability: 4.25,
            difficulty: 5.5,
            state: 2,
        };
        let tags = progress_tags(&item);
        assert_eq!(
            tags,
            vec![
                "kn-fsrs".to_string(),
                "kn-fsrs-reps-3".to_string(),
                "kn-fsrs-lapses-1".to_string(),
                "kn-fsrs-state-2".to_string(),
                "kn-fsrs-due-20270105".to_string(),
                "kn-fsrs-stability-4.25".to_string(),
                "kn-fsrs-difficulty-5.50".to_string(),
            ]
        );
        assert!(tags.iter().all(|t| !t.contains(' ')));
    }

    #[test]
    fn old_fsrs_tags_filters_and_dedupes() {
        let tags = vec![
            "kn-vocab".to_string(),
            "kn-fsrs".to_string(),
            "kn-fsrs-reps-2".to_string(),
            "kn-fsrs-reps-2".to_string(),
            "other".to_string(),
            " kn-fsrs-due-20270101 ".to_string(),
        ];
        assert_eq!(
            old_fsrs_tags(&tags),
            vec!["kn-fsrs".to_string(), "kn-fsrs-reps-2".to_string(), "kn-fsrs-due-20270101".to_string()]
        );
        assert!(old_fsrs_tags(&["kn-vocab".to_string()]).is_empty());
    }

    #[test]
    fn search_query_escapes_quotes_and_backslashes() {
        assert_eq!(anki_search_query("KN · 生词本", "aged"), "deck:\"KN · 生词本\" Word:\"aged\"");
        assert_eq!(anki_search_query("deck \"x\"", "a\\b\"c"), "deck:\"deck \\\"x\\\"\" Word:\"a\\\\b\\\"c\"");
        assert_eq!(anki_search_query("  d  ", "  w  "), "deck:\"d\" Word:\"w\"");
    }
}
