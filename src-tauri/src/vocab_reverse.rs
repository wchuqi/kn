//! 摸鱼背单词：Anki → KN 反向导入与 TSV 导出/导入（PLAN §131）。
//!
//! 到目前为止只有 KN → Anki（PLAN §122 的 AnkiConnect 同步、PLAN §125 的 `.apkg` 导出），
//! 本模块补上反向：把 Anki 牌组里的笔记拉回 KN 词库，也把生词导成 TSV 或从 TSV / `.apkg`
//! 导入自建词本。
//!
//! * **AnkiConnect → KN**（`vocab_anki_pull`）：`findNotes` 找牌组内的笔记，再 `notesInfo`
//!   取字段，按模型字段名还原 Word / IPA / Meaning，写进固定自建词本「Anki 导入」。
//!   已经存在的词只更新释义与音标，**不碰 FSRS 进度**（`state.cards` 一律不改），
//!   新增的词是 `reps = 0` 的新卡；函数返回新增数 / 更新数 / 总数，界面回显。
//!   与正向同步对称：只有用户点「从 Anki 导入」才会访问 AnkiConnect 地址。
//! * **`.apkg` / TSV → KN**（`vocab_anki_import`）：读取本机文件（不发网络请求），解析成
//!   一组 `Word`，新建一个自建词本并切过去；`.apkg` 读取由 `vocab_apkg_read.rs` 负责，
//!   TSV 解析由 `vocab_tsv.rs` 负责（同时兼容 Sip 的 CSV 列头）。
//! * **TSV 导出**（`vocab_anki_tsv_export`）：把已学卡片导出成 10 列 TSV（列头与 Sip
//!   `to_csv` 一致，带 UTF-8 BOM），只写本机文件。
//!
//! 全程只有 `vocab_anki_pull` 一个命令会访问 AnkiConnect 地址（复用 `vocab_anki.rs`
//! 的 `anki_client` / `anki_invoke` 与 `parse_anki_response`），其它两个命令只读写本机文件。

use std::fs;
use std::path::Path;

use serde::Serialize;
use serde_json::{json, Value};

use crate::vocab::{self, Card, CustomBook, VocabState, Word};
use crate::vocab_anki;
use crate::vocab_apkg_read;
use crate::vocab_tsv;

/// 从 Anki 拉回来的生词固定写进这套自建词本（重复拉取只合并，不新建第二本）。
pub(crate) const ANKI_IMPORT_BOOK_ID: &str = "custom_anki_import";
pub(crate) const ANKI_IMPORT_BOOK_NAME: &str = "Anki 导入";

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AnkiPullResult {
    pub ok: bool,
    pub added: usize,
    pub updated: usize,
    pub total: usize,
    pub deck: String,
    pub url: String,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AnkiFileImportResult {
    pub ok: bool,
    pub path: String,
    pub book: String,
    pub rows: usize,
    /// `apkg` 或 `tsv`
    pub source: String,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TsvExportResult {
    pub ok: bool,
    pub path: String,
    pub rows: usize,
    pub bytes: usize,
}

/// 合并规则：把 Anki 笔记写进词本。
///
/// * 新增：词库里没有 → push 一条 `Word`，返回新增数；学习进度不改，新词自然是新卡。
/// * 已存在：只有新释义 / 新音标非空且与旧的不同时才更新（空白的新值不会抹掉旧值）；
///   **不改 `state.cards`**，所以已经学过的词保留 FSRS 进度（stability / due / reps…）。
///
/// `words` 已经去重（保留首次出现），这里按小写词形匹配。
pub(crate) fn merge_words(
    state: &mut VocabState,
    book_id: &str,
    book_name: &str,
    words: &[Word],
) -> (usize, usize) {
    let mut added = 0usize;
    let mut updated = 0usize;
    let mut seen = std::collections::HashSet::new();
    let clean: Vec<&Word> = words
        .iter()
        .filter(|w| {
            let key = w.word.trim().to_lowercase();
            !key.is_empty() && seen.insert(key)
        })
        .collect();
    let existing_pos = state.custom.iter().position(|b| b.id == book_id);
    let mut existing = existing_pos
        .map(|pos| state.custom.remove(pos))
        .unwrap_or_else(|| CustomBook { id: book_id.to_string(), name: book_name.to_string(), words: Vec::new() });
    existing.name = if existing.name.trim().is_empty() { book_name.to_string() } else { existing.name };
    for word in clean {
        let lower = word.word.trim().to_lowercase();
        if let Some(old) = existing.words.iter_mut().find(|w| w.word.trim().to_lowercase() == lower) {
            let mut changed = false;
            let new_meaning = word.meaning.trim();
            if !new_meaning.is_empty() && new_meaning != old.meaning.trim() {
                old.meaning = new_meaning.to_string();
                changed = true;
            }
            let new_ipa = word.ipa.trim();
            if !new_ipa.is_empty() && new_ipa != old.ipa.trim() {
                old.ipa = new_ipa.to_string();
                changed = true;
            }
            if changed {
                updated += 1;
            }
        } else {
            let entry = Word {
                word: word.word.trim().to_string(),
                ipa: word.ipa.trim().to_string(),
                meaning: word.meaning.trim().to_string(),
            };
            existing.words.push(entry);
            added += 1;
        }
    }
    // 放回词本列表：原有位置就地放回，没有就追加在末尾（自建词本先来后到）。
    match existing_pos {
        Some(pos) if pos <= state.custom.len() => state.custom.insert(pos, existing),
        _ => state.custom.push(existing),
    }
    (added, updated)
}

/// 把一个新词本加进状态，id 与已有词本冲突时追加 `_2`、`_3`…；返回最终 id。
fn push_new_book(state: &mut VocabState, name: &str, words: &[Word]) -> String {
    let base_id = vocab::safe_book_id(name);
    let mut id = base_id.clone();
    let mut n = 2;
    while state.custom.iter().any(|b| b.id == id) {
        id = format!("{base_id}_{n}");
        n += 1;
    }
    state.custom.push(CustomBook {
        id: id.clone(),
        name: name.trim().to_string(),
        words: words.to_vec(),
    });
    id
}

/// 从 AnkiConnect 响应里提取笔记列表并还原成 `Word`。
///
/// `notesInfo` 的每条记录通常长这样：
/// `{"noteId": 1, "modelName": "KN Vocabulary", "fields": {"Word": {"value": "...", "order": 0}, ...}}`；
/// `fields` 偶尔是简单字符串映射，这里两种都认。没有 `Word` 字段时按 `order` 取第一个非空字段。
pub(crate) fn words_from_notes_info(result: &Value) -> Vec<Word> {
    let Some(arr) = result.as_array() else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for note in arr {
        let fields = note.get("fields").and_then(Value::as_object);
        let Some(fields) = fields else { continue };
        let mut ordered: Vec<(i64, String, String)> = Vec::new();
        for (name, value) in fields {
            let (text, order) = match value {
                Value::Object(o) => (
                    o.get("value").and_then(Value::as_str).unwrap_or("").to_string(),
                    o.get("order").and_then(Value::as_i64).unwrap_or(0),
                ),
                Value::String(s) => (s.clone(), 0),
                _ => (String::new(), 0),
            };
            ordered.push((order, name.clone(), text));
        }
        ordered.sort_by_key(|(order, _, _)| *order);
        let model_fields: Vec<String> = ordered.iter().map(|(_, name, _)| name.clone()).collect();
        let raw_flds = ordered.iter().map(|(_, _, text)| text.clone()).collect::<Vec<_>>().join("\u{1f}");
        if let Some(word) = vocab_apkg_read::word_from_note(&raw_flds, &model_fields) {
            out.push(word);
        }
    }
    out
}

/// 第一步：`findNotes` 用 `deck:"<牌组>"` 找牌组里的全部笔记 id。
pub(crate) fn find_notes_params(deck: &str) -> Value {
    json!({ "query": format!("deck:\"{deck}\"") })
}

/// 第二步：`notesInfo` 按 id 列表取字段。
pub(crate) fn notes_info_params(ids: &[i64]) -> Value {
    json!({ "notes": ids })
}

/// 把 `findNotes` 的结果（可能是整数数组、字符串数组或空）统一成 i64 列表。
pub(crate) fn parse_note_ids(result: &Value) -> Vec<i64> {
    result
        .as_array()
        .map(|arr| arr.iter().filter_map(|v| v.as_i64()).collect())
        .unwrap_or_default()
}

/// 生成 TSV 行：只用已学卡片（与 `.apkg` 导出同一口径：`state.cards` 里已经学过或正在学的），
/// 按小写词形去重、保持原有顺序；`Context` / `Sentence` 取首条例句英文、`Translation` 取
/// 首条例句的中文译文（没有就空），`Show` 取首条例句出处、`Added` 取首次评分毫秒的本地日期。
pub(crate) fn tsv_rows(cards: &[Card]) -> Vec<vocab_tsv::TsvRow> {
    let mut seen = std::collections::HashSet::new();
    let mut rows = Vec::new();
    for card in cards {
        let word = card.word.trim();
        if word.is_empty() {
            continue;
        }
        if !seen.insert(word.to_lowercase()) {
            continue;
        }
        let example = vocab::vocab_examples(word.to_string()).into_iter().next();
        let context = example.as_ref().map(|e| e.en.clone()).unwrap_or_default();
        let translation = example
            .as_ref()
            .map(|e| e.zh.clone())
            .unwrap_or_default()
            .replace('\n', " ");
        let show = example
            .as_ref()
            .map(|e| if !e.source.is_empty() { e.source.clone() } else { e.by.clone() })
            .unwrap_or_default();
        rows.push(vocab_tsv::TsvRow {
            word: word.to_string(),
            ipa: card.ipa.trim().to_string(),
            meaning: card.meaning.replace('\n', " "),
            context,
            sentence: example.map(|e| e.en).unwrap_or_default(),
            translation,
            show,
            episode: String::new(),
            time: String::new(),
            added: vocab_tsv::day_of_ms(card.added),
        });
    }
    rows
}

/// 规范 TSV 保存路径：空路径报错；大小写不敏感补 `.tsv` 后缀；建父目录。
pub(crate) fn normalize_tsv_path(path: &str) -> Result<String, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("请选择 .tsv 的保存位置".to_string());
    }
    let lower = trimmed.to_lowercase();
    let target = if lower.ends_with(".tsv") || lower.ends_with(".csv") {
        trimmed.to_string()
    } else {
        format!("{trimmed}.tsv")
    };
    if let Some(parent) = Path::new(&target).parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| format!("无法创建保存目录 {}：{e}", parent.display()))?;
        }
    }
    Ok(target)
}

/// 规范导入文件路径：空路径报错；返回原路径（读文件由调用方完成）。
pub(crate) fn normalize_import_path(path: &str) -> Result<String, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("请选择要导入的 .apkg 或 TSV 文件".to_string());
    }
    Ok(trimmed.to_string())
}

/// 默认词本名取文件名（去目录与扩展名），空则退回「Anki 导入」。
pub(crate) fn book_name_from_path(path: &str) -> String {
    let stem = Path::new(path)
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let stem = stem.trim();
    if stem.is_empty() {
        "Anki 导入".to_string()
    } else {
        stem.to_string()
    }
}

/// 从 AnkiConnect 拉取一个牌组的笔记并合并进「Anki 导入」词本（PLAN §131）。
///
/// 只有点「从 Anki 导入」时才访问 AnkiConnect 地址；学习、例句和其它命令仍完全离线。
/// 成功后把本次使用的地址与牌组写回设置，与正向同步保持一致。
#[tauri::command]
pub async fn vocab_anki_pull(
    url: Option<String>,
    deck: Option<String>,
) -> Result<AnkiPullResult, String> {
    let state = vocab::read_state_raw();
    let (url, deck) = vocab_anki::resolve_anki_config(url.as_deref(), deck.as_deref(), &state);
    let client = vocab_anki::anki_client()?;
    let found = vocab_anki::anki_invoke(
        &client,
        &url,
        "findNotes",
        find_notes_params(&deck),
    )
    .await?;
    let ids = parse_note_ids(&found);
    if ids.is_empty() {
        vocab::save_anki_config(&url, &deck)?;
        return Ok(AnkiPullResult { ok: true, added: 0, updated: 0, total: 0, deck, url });
    }
    let info = vocab_anki::anki_invoke(
        &client,
        &url,
        "notesInfo",
        notes_info_params(&ids),
    )
    .await?;
    let words = words_from_notes_info(&info);
    let total = words.len();
    if total == 0 {
        vocab::save_anki_config(&url, &deck)?;
        return Ok(AnkiPullResult { ok: true, added: 0, updated: 0, total: 0, deck, url });
    }
    let _guard = vocab::VOCAB_LOCK.lock().map_err(|_| "词库锁不可用".to_string())?;
    let mut state = vocab::read_state_raw();
    vocab::refresh_day(&mut state, &vocab::today_str());
    let (added, updated) =
        merge_words(&mut state, ANKI_IMPORT_BOOK_ID, ANKI_IMPORT_BOOK_NAME, &words);
    // 仍在 VOCAB_LOCK 保护下：直接把本次地址与牌组写进同一份 state，
    // 不再调用会第二次加锁的 save_anki_config（会自锁死）。
    state.settings.anki_url = url.trim().to_string();
    state.settings.anki_deck = deck.trim().to_string();
    vocab::write_state_raw(&state)?;
    Ok(AnkiPullResult { ok: true, added, updated, total, deck, url })
}

/// 从本机 `.apkg` 或 TSV / CSV 文件导入成一个新自建词本（PLAN §131；不发任何网络请求）。
///
/// 路径为空、文件读不到、内容为空、识别不到单词都会返回中文错误；导入成功后切到新词本。
/// `name` 为空时取文件名（去扩展名）。
#[tauri::command]
pub fn vocab_anki_import(path: String, name: Option<String>) -> Result<AnkiFileImportResult, String> {
    let target = normalize_import_path(&path)?;
    let bytes = fs::read(&target).map_err(|e| format!("读取文件失败：{e}"))?;
    let lower = target.to_lowercase();
    let is_apkg = lower.ends_with(".apkg");
    let is_tsv = lower.ends_with(".tsv") || lower.ends_with(".csv") || lower.ends_with(".txt");
    if !is_apkg && !is_tsv {
        return Err("只支持导入 .apkg 牌组包或 TSV / CSV 词表文件".to_string());
    }
    let words = if is_apkg {
        vocab_apkg_read::read_apkg_words(&bytes)?
    } else {
        let text = String::from_utf8_lossy(&bytes).to_string();
        vocab_tsv::parse_tsv(&text)?
    };
    let mut seen = std::collections::HashSet::new();
    let mut clean = Vec::new();
    for word in words {
        let key = word.word.trim().to_lowercase();
        if key.is_empty() || !seen.insert(key) || clean.len() >= vocab::MAX_IMPORT_WORDS {
            continue;
        }
        clean.push(Word {
            word: word.word.trim().to_string(),
            ipa: word.ipa.trim().to_string(),
            meaning: word.meaning.trim().to_string(),
        });
    }
    if clean.is_empty() {
        return Err("没有识别到单词".to_string());
    }
    let rows = clean.len();
    let book_name = name
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| book_name_from_path(&target));
    let _guard = vocab::VOCAB_LOCK.lock().map_err(|_| "词库锁不可用".to_string())?;
    let mut state = vocab::read_state_raw();
    vocab::refresh_day(&mut state, &vocab::today_str());
    let id = push_new_book(&mut state, &book_name, &clean);
    state.active_book = id;
    vocab::write_state_raw(&state)?;
    let display_book = state
        .custom
        .iter()
        .find(|b| b.id == state.active_book)
        .map(|b| b.name.clone())
        .unwrap_or(book_name);
    Ok(AnkiFileImportResult {
        ok: true,
        path: target,
        book: display_book,
        rows,
        source: if is_apkg { "apkg".to_string() } else { "tsv".to_string() },
    })
}

/// 把本机已学卡片导出成 TSV 词表（PLAN §131；只写本机文件，不发网络请求）。
#[tauri::command]
pub fn vocab_anki_tsv_export(path: String) -> Result<TsvExportResult, String> {
    let target = normalize_tsv_path(&path)?;
    let state = vocab::read_state_raw();
    let rows = tsv_rows(&state.cards);
    if rows.is_empty() {
        return Err("词库里还没有生词卡片，先学几个词再导出".to_string());
    }
    let text = vocab_tsv::render_tsv(&rows);
    let bytes = text.as_bytes().len();
    fs::write(&target, text.as_bytes()).map_err(|e| format!("写入 TSV 失败：{e}"))?;
    Ok(TsvExportResult { ok: true, path: target, rows: rows.len(), bytes })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn word(w: &str, ipa: &str, m: &str) -> Word {
        Word { word: w.into(), ipa: ipa.into(), meaning: m.into() }
    }

    #[test]
    fn merge_adds_new_words_and_updates_changed_meaning_without_touching_fsrs() {
        let mut state = VocabState::default();
        let (added, updated) = merge_words(
            &mut state,
            ANKI_IMPORT_BOOK_ID,
            ANKI_IMPORT_BOOK_NAME,
            &[word("aged", "eɪdʒd", "年老的"), word("moyu", "", "摸鱼")],
        );
        assert_eq!((added, updated), (2, 0));
        let book = state.custom.iter().find(|b| b.id == ANKI_IMPORT_BOOK_ID).unwrap();
        assert_eq!(book.name, ANKI_IMPORT_BOOK_NAME);
        assert_eq!(book.words.len(), 2);
        // 第二张卡先学一次，写入 FSRS 进度；随后 Anki 改了释义。
        state.cards.push(Card {
            book: ANKI_IMPORT_BOOK_ID.into(),
            word: "aged".into(),
            ipa: "eɪdʒd".into(),
            meaning: "年老的".into(),
            stability: 4.2,
            difficulty: 5.1,
            due: 123_456,
            scheduled_days: 3,
            learning_steps: 0,
            reps: 3,
            lapses: 1,
            state: 2,
            last_review: Some(1_000),
            added: 500,
        });
        let (added, updated) = merge_words(
            &mut state,
            ANKI_IMPORT_BOOK_ID,
            ANKI_IMPORT_BOOK_NAME,
            &[word("aged", "eɪdʒd", "年老的；岁"), word("fresh", "", "新鲜的")],
        );
        assert_eq!((added, updated), (1, 1));
        let book = state.custom.iter().find(|b| b.id == ANKI_IMPORT_BOOK_ID).unwrap();
        assert_eq!(book.words[0].meaning, "年老的；岁");
        assert_eq!(book.words.len(), 3);
        // FSRS 进度原样保留。
        let c = state.cards.iter().find(|c| c.word == "aged").unwrap();
        assert_eq!((c.stability, c.reps, c.state, c.due), (4.2, 3, 2, 123_456));
        // 空白的新值不会抹掉旧释义 / 旧音标。
        let (_, updated) = merge_words(
            &mut state,
            ANKI_IMPORT_BOOK_ID,
            ANKI_IMPORT_BOOK_NAME,
            &[word("aged", "", "   ")],
        );
        assert_eq!(updated, 0);
        let book = state.custom.iter().find(|b| b.id == ANKI_IMPORT_BOOK_ID).unwrap();
        assert_eq!(book.words[0].meaning, "年老的；岁");
        assert_eq!(book.words[0].ipa, "eɪdʒd");
    }

    #[test]
    fn parses_notes_info_both_shapes_and_dedupe() {
        let info = json!([
            {
                "noteId": 1,
                "modelName": "KN Vocabulary",
                "fields": {
                    "Word": { "value": "<b>aged</b>", "order": 0 },
                    "Meaning": { "value": "年老的<br>/eɪdʒd/", "order": 1 },
                    "Context": { "value": "He has two children.", "order": 2 }
                }
            },
            {
                "noteId": 2,
                "modelName": "Basic",
                "fields": {
                    "Front": { "value": "moyu", "order": 0 },
                    "Back": { "value": "摸鱼", "order": 1 }
                }
            },
            { "noteId": 3, "fields": { "Word": "aged", "Meaning": "重复" } },
            { "noteId": 4, "fields": { "Word": "  ", "Meaning": "空词" } }
        ]);
        let found = words_from_notes_info(&info);
        let mut state = VocabState::default();
        let (added, updated) = merge_words(&mut state, ANKI_IMPORT_BOOK_ID, ANKI_IMPORT_BOOK_NAME, &found);
        assert_eq!((added, updated), (2, 0));
        let book = state.custom.iter().find(|b| b.id == ANKI_IMPORT_BOOK_ID).unwrap();
        assert_eq!(book.words[0].word, "aged");
        assert_eq!(book.words[0].ipa, "eɪdʒd");
        assert_eq!(book.words[0].meaning, "年老的");
        assert_eq!(book.words[1].word, "moyu");
        assert_eq!(book.words[1].meaning, "摸鱼");
        // 重复词已经被去重成第一次出现的内容。
        assert_eq!(book.words.iter().filter(|w| w.word == "aged").count(), 1);
        assert_eq!(parse_note_ids(&json!([11, 22, "x"])), vec![11, 22]);
    }

    #[test]
    fn tsv_rows_use_learned_cards_with_examples_and_paths_normalize() {
        let cards = vec![
            Card {
                book: "custom".into(),
                word: "aged".into(),
                ipa: "eɪdʒd".into(),
                meaning: "年老的".into(),
                stability: 1.0,
                difficulty: 1.0,
                due: 0,
                scheduled_days: 0,
                learning_steps: 0,
                reps: 1,
                lapses: 0,
                state: 1,
                last_review: None,
                added: 1_785_000_000_000,
            },
            Card {
                book: "custom".into(),
                word: "AGED".into(),
                ipa: "".into(),
                meaning: "重复".into(),
                stability: 1.0,
                difficulty: 1.0,
                due: 0,
                scheduled_days: 0,
                learning_steps: 0,
                reps: 1,
                lapses: 0,
                state: 1,
                last_review: None,
                added: 1,
            },
        ];
        let rows = tsv_rows(&cards);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].word, "aged");
        assert_eq!(rows[0].ipa, "eɪdʒd");
        assert_eq!(rows[0].context, "He has two children, aged 4 and 1.");
        assert_eq!(rows[0].sentence, "He has two children, aged 4 and 1.");
        assert_eq!(rows[0].translation, "他有2个孩子，一个4岁，另一个1岁。");
        assert_eq!(rows[0].added, vocab_tsv::day_of_ms(1_785_000_000_000));
        assert_eq!(normalize_tsv_path("  ").unwrap_err(), "请选择 .tsv 的保存位置");
        assert_eq!(normalize_tsv_path("a/b/c.txt").unwrap(), "a/b/c.txt.tsv");
        assert_eq!(normalize_tsv_path("a/b/c.TSV").unwrap(), "a/b/c.TSV");
        assert_eq!(normalize_import_path("   ").unwrap_err(), "请选择要导入的 .apkg 或 TSV 文件");
        assert_eq!(book_name_from_path("D:/词表/我的生词.apkg"), "我的生词");
    }
}
