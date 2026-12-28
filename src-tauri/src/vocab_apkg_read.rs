//! 摸鱼背单词：读取外部 Anki 牌组包 `.apkg` 与还原笔记（PLAN §131）。
//!
//! 导出（PLAN §125，`vocab_apkg.rs`）是 KN 写 schema 11 的 SQLite + ZIP；
//! 这里做反向：读取 Anki 桌面端导出的 `.apkg`，解开 ZIP 得到 `collection.anki2`
//! （或新版 `collection.anki21`）这个 SQLite 集合，从 `col.models` 读出每个笔记模型的
//! 字段顺序，再按 `notes.flds` 的 `\u{1f}` 分隔把 Word / Meaning / Context（或其它模型的
//! 首三字段）还原成 `Word`。
//!
//! 不新增 Cargo 依赖：ZIP 结构在本文件手解（EOCD → 中央目录 → 本地头），
//! DEFLATE 用既有 `flate2`，SQLite 用既有 `rusqlite`。

use std::fs;
use std::io::Read;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};

use flate2::read::DeflateDecoder;
use serde_json::Value;

use crate::vocab::Word;
use crate::vocab_apkg::strip_html;

static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

fn u16_le(buf: &[u8], at: usize) -> u16 {
    u16::from_le_bytes([buf[at], buf[at + 1]])
}

fn u32_le(buf: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([buf[at], buf[at + 1], buf[at + 2], buf[at + 3]])
}

/// 从 ZIP 字节里取出指定名字的条目（支持 stored 与 deflate；目录名容忍大小写）。
pub(crate) fn zip_read_entry(data: &[u8], name: &str) -> Result<Option<Vec<u8>>, String> {
    if data.len() < 22 {
        return Err("不是有效的 Anki 牌组包（文件太小）".to_string());
    }
    // 找 EOCD（从尾部往前扫，注释最多 65535 字节）。
    let mut eocd = None;
    let start = data.len().saturating_sub(65557);
    let mut i = data.len().saturating_sub(22);
    loop {
        if &data[i..i + 4] == b"PK\x05\x06" {
            eocd = Some(i);
            break;
        }
        if i == start {
            break;
        }
        i -= 1;
    }
    let eocd = eocd.ok_or_else(|| "不是有效的 Anki 牌组包（找不到 ZIP 目录尾）".to_string())?;
    let count = u16_le(data, eocd + 10) as usize;
    let cd_size = u32_le(data, eocd + 12) as usize;
    let cd_offset = u32_le(data, eocd + 16) as usize;
    if cd_offset + cd_size > data.len() {
        return Err("不是有效的 Anki 牌组包（目录越界）".to_string());
    }
    let mut pos = cd_offset;
    for _ in 0..count {
        if pos + 46 > data.len() || &data[pos..pos + 4] != b"PK\x01\x02" {
            return Err("不是有效的 Anki 牌组包（目录项损坏）".to_string());
        }
        let method = u16_le(data, pos + 10);
        let comp_size = u32_le(data, pos + 20) as usize;
        let name_len = u16_le(data, pos + 28) as usize;
        let extra_len = u16_le(data, pos + 30) as usize;
        let comment_len = u16_le(data, pos + 32) as usize;
        let local_offset = u32_le(data, pos + 42) as usize;
        let entry_name = String::from_utf8_lossy(&data[pos + 46..pos + 46 + name_len]).to_string();
        pos += 46 + name_len + extra_len + comment_len;
        if !entry_name.eq_ignore_ascii_case(name) {
            continue;
        }
        if local_offset + 30 > data.len() || &data[local_offset..local_offset + 4] != b"PK\x03\x04" {
            return Err("不是有效的 Anki 牌组包（本地头损坏）".to_string());
        }
        let local_name_len = u16_le(data, local_offset + 26) as usize;
        let local_extra_len = u16_le(data, local_offset + 28) as usize;
        let data_start = local_offset + 30 + local_name_len + local_extra_len;
        if data_start + comp_size > data.len() {
            return Err("不是有效的 Anki 牌组包（条目越界）".to_string());
        }
        let raw = &data[data_start..data_start + comp_size];
        return match method {
            0 => Ok(Some(raw.to_vec())),
            8 => {
                let mut out = Vec::new();
                DeflateDecoder::new(raw)
                    .read_to_end(&mut out)
                    .map_err(|e| format!("解压 Anki 牌组包失败：{e}"))?;
                Ok(Some(out))
            }
            other => Err(format!("不支持的 ZIP 压缩方式：{other}")),
        };
    }
    Ok(None)
}

/// `notes.flds` 的字段以 `\u{1f}` 分隔。
pub(crate) fn split_anki_fields(raw: &str) -> Vec<String> {
    raw.split('\u{1f}').map(|s| s.to_string()).collect()
}

/// 把一段签名词（Word / Meaning / Context）还原成 `Word`：
/// * `meaning` 按换行拆，`/.../` 形式的行当作 IPA（去掉斜杠），其余行用空格接成释义；
/// * 词首尾去空白、跳过空词；
/// * 传入的 `fields` 是已经按模型字段名排好序的（word, meaning, context）。
pub(crate) fn word_from_fields(
    word: &str,
    meaning: &str,
    ipa: &str,
) -> Option<Word> {
    let clean_word = strip_html(&word.replace("<br>", " ").replace("<br/>", " ").replace("<br />", " "))
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if clean_word.is_empty() {
        return None;
    }
    let flat_for_ipa = strip_html(&meaning.replace("<br>", "\n").replace("<br/>", "\n").replace("<br />", "\n"));
    let mut ipa_out = ipa.trim().trim_matches('/').to_string();
    let mut meaning_lines: Vec<String> = Vec::new();
    for raw_line in flat_for_ipa.lines() {
        let line = raw_line.split_whitespace().collect::<Vec<_>>().join(" ");
        if line.is_empty() {
            continue;
        }
        let trimmed = line.trim();
        if ipa_out.is_empty() && trimmed.len() >= 2 && trimmed.starts_with('/') && trimmed.ends_with('/') {
            let inner = trimmed.trim_matches('/').trim();
            if !inner.is_empty() && !inner.contains("  ") {
                ipa_out = inner.to_string();
                continue;
            }
        }
        meaning_lines.push(line);
    }
    let meaning_out = meaning_lines.join(" ");
    let ipa_out = strip_html(&ipa_out);
    Some(Word { word: clean_word, ipa: ipa_out.trim().to_string(), meaning: meaning_out.trim().to_string() })
}

/// 从 `col.models` 的 JSON 里找出模型 id → 字段名列表（按字段 order 排好）。
fn model_field_maps(models_json: &str) -> Vec<(i64, Vec<String>)> {
    let Ok(value) = serde_json::from_str::<Value>(models_json) else {
        return Vec::new();
    };
    let Some(obj) = value.as_object() else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for (id, model) in obj {
        let Ok(mid) = id.parse::<i64>() else { continue };
        let mut fields: Vec<(i64, String)> = model
            .get("flds")
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .filter_map(|f| {
                        let order = f.get("ord").and_then(Value::as_i64).unwrap_or(0);
                        let name = f.get("name").and_then(Value::as_str).unwrap_or("").to_string();
                        Some((order, name))
                    })
                    .collect()
            })
            .unwrap_or_default();
        fields.sort_by_key(|(ord, _)| *ord);
        out.push((mid, fields.into_iter().map(|(_, name)| name).collect()));
    }
    out
}

/// 按模型字段名把一条笔记的字段映射成 `(word, meaning, ipa)`（然后还原 `Word`）。
///
/// 规则的优先级：
/// 1. 有 `Word` / `Meaning` 字段名（KN 模型与 Sip 模型）→ 直接用；
/// 2. 否则取第一个非空字段当单词；释义取其余字段里有 `Meaning` / `Definition` / `Trans`
///    之类名字的，都没有就取第二个字段；
/// 3. IPA 字段名含 `IPA` / `Phonetic` 的优先，否则从释义行里的 `/.../` 提取。
pub(crate) fn word_from_note(raw_flds: &str, model_fields: &[String]) -> Option<Word> {
    let fields = split_anki_fields(raw_flds);
    let find = |names: &[&str]| -> Option<String> {
        model_fields.iter().zip(fields.iter()).find_map(|(f, v)| {
            let lower = f.trim().to_lowercase();
            names.contains(&lower.as_str()).then(|| v.clone())
        })
    };
    let word = find(&["word", "front", "term", "vocabulary"]).or_else(|| {
        fields.iter().map(|f| strip_html(f)).find(|f| !f.trim().is_empty())
    })?;
    let meaning = find(&[
        "meaning",
        "definition",
        "trans",
        "translation",
        "back",
        "释义",
    ])
    .or_else(|| {
        model_fields.iter().zip(fields.iter()).enumerate().find_map(|(i, (f, v))| {
            let lower = f.trim().to_lowercase();
            if lower == "word" || lower == "ipa" || lower == "phonetic" {
                return None;
            }
            let v = strip_html(v);
            if v.trim().is_empty() {
                return None;
            }
            // 第一个非空非单词字段：如果它恰好是单词字段本身（index 0）就跳过。
            (i > 0 || fields.len() > 1).then_some(v)
        })
    })
    .unwrap_or_default();
    let ipa = find(&["ipa", "phonetic", "音标"]).unwrap_or_default();
    word_from_fields(&word, &meaning, &ipa)
}

/// 已经解析好的笔记（带它属于哪个模型的字段名表）。
pub(crate) fn parse_apkg_collection(models_json: &str, notes: &[(i64, String)]) -> Vec<Word> {
    let maps = model_field_maps(models_json);
    let mut out = Vec::new();
    for (mid, raw_flds) in notes {
        let model_fields = maps
            .iter()
            .find(|(id, _)| id == mid)
            .map(|(_, f)| f.as_slice())
            .unwrap_or(&[]);
        if let Some(word) = word_from_note(raw_flds, model_fields) {
            out.push(word);
        }
    }
    out
}

/// 读取一个外部 `.apkg` 的字节并取出其中的单词（不访问网络）。
pub(crate) fn read_apkg_words(bytes: &[u8]) -> Result<Vec<Word>, String> {
    let collection = match zip_read_entry(bytes, "collection.anki2")? {
        Some(c) => c,
        None => match zip_read_entry(bytes, "collection.anki21")? {
            Some(c) => c,
            None => {
                return Err(
                    "这个 .apkg 里找不到可读取的 collection.anki2，可能是更新的 Anki 导出格式".to_string(),
                )
            }
        },
    };
    let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp: PathBuf = std::env::temp_dir().join(format!(
        "kn-apkg-read-{}-{}-{}",
        std::process::id(),
        crate::vocab::now_ms(),
        seq
    ));
    fs::write(&tmp, &collection).map_err(|e| format!("无法写 Anki 集合临时文件：{e}"))?;
    let result = (|| -> Result<Vec<Word>, String> {
        let conn = rusqlite::Connection::open(&tmp).map_err(|e| format!("打开 Anki 集合失败：{e}"))?;
        let models: String = conn
            .query_row("SELECT models FROM col LIMIT 1", [], |r| r.get(0))
            .map_err(|e| format!("读取 Anki 笔记模型失败：{e}"))?;
        let mut stmt = conn
            .prepare("SELECT mid, flds FROM notes")
            .map_err(|e| format!("读取 Anki 笔记失败：{e}"))?;
        let rows = stmt
            .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))
            .map_err(|e| format!("读取 Anki 笔记失败：{e}"))?;
        let mut notes = Vec::new();
        for row in rows {
            notes.push(row.map_err(|e| format!("读取 Anki 笔记失败：{e}"))?);
        }
        Ok(parse_apkg_collection(&models, &notes))
    })();
    let _ = fs::remove_file(&tmp);
    let words = result?;
    if words.is_empty() {
        return Err("Anki 牌组包里的笔记没有可导入的单词".to_string());
    }
    Ok(words)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vocab_anki::{AnkiFields, AnkiNote, AnkiOptions, ANKI_MODEL};
    use crate::vocab_apkg::build_apkg_bytes;

    fn note(word: &str, meaning: &str, context: &str) -> AnkiNote {
        AnkiNote {
            deck_name: "测试牌组".into(),
            model_name: ANKI_MODEL.into(),
            fields: AnkiFields { word: word.into(), meaning: meaning.into(), context: context.into() },
            options: AnkiOptions { allow_duplicate: false, duplicate_scope: "deck".into() },
            tags: vec!["kn-vocab".into()],
        }
    }

    #[test]
    fn reads_back_kn_exported_apkg() {
        let notes = vec![note("aged", "年老的\n/eɪdʒd/", "He has two children."), note("moyu", "摸鱼", "")];
        let bytes = build_apkg_bytes(&notes, "KN · 生词本", crate::vocab::now_ms()).unwrap();
        let words = read_apkg_words(&bytes).unwrap();
        assert_eq!(words.len(), 2);
        assert_eq!(words[0].word, "aged");
        assert_eq!(words[0].ipa, "eɪdʒd");
        assert_eq!(words[0].meaning, "年老的");
        assert_eq!(words[1].word, "moyu");
        assert_eq!(words[1].meaning, "摸鱼");
    }

    #[test]
    fn maps_other_models_and_strips_html() {
        let models = r#"{
            "100": {"flds": [
                {"ord": 0, "name": "Front"},
                {"ord": 1, "name": "Back"},
                {"ord": 2, "name": "Phonetic"}
            ]}
        }"#;
        let notes = vec![
            (100, "hello\u{1f}<div>你好</div><br>哈喽\u{1f}həˈləʊ".to_string()),
            (100, "\u{1f}空词\u{1f}\u{1f}".to_string()),
        ];
        let words = parse_apkg_collection(models, &notes);
        assert_eq!(words.len(), 1);
        assert_eq!(words[0].word, "hello");
        assert_eq!(words[0].meaning, "你好 哈喽");
        assert_eq!(words[0].ipa, "həˈləʊ");
    }

    #[test]
    fn word_from_fields_extracts_ipa_line_and_handles_empty() {
        let w = word_from_fields(" <b>Aged</b> ", "年老的<br>/eɪdʒd/", "").unwrap();
        assert_eq!(w.word, "Aged");
        assert_eq!(w.meaning, "年老的");
        assert_eq!(w.ipa, "eɪdʒd");
        assert!(word_from_fields("   ", "x", "").is_none());
        assert_eq!(split_anki_fields("a\u{1f}b"), vec!["a".to_string(), "b".to_string()]);
    }
}
