//! 摸鱼背单词：TSV 词表导出与导入（PLAN §131）。
//!
//! 导出格式参考 Sip `ext/subcast-core/src/vocab.rs:476-506 to_csv` 的列头与引号规则
//! （`ext/sip-native/src/knowledge.rs:878-885 export_vocab_csv` 也直接复用 `to_csv`）：
//! 10 列 `Word,IPA,Meaning,Context,Sentence,Translation,Show,Episode,Time,Added`，
//! UTF-8 BOM、换行 \n、含分隔符 / 引号 / 换行时加引号并双写引号。
//! KN 这里用**制表符**分隔（Excel / 剪贴板更友好），列头与 Sip 一致；
//! KN 词库能填的列是 Word / IPA / Meaning / Context（首条例句英文）/ Sentence（同左）/
//! Translation（首条例句中文）/ Show（出处）/ Added（首次评分日期，本地 `YYYY-MM-DD`），
//! Episode、Time 留空。
//!
//! 导入解析比导出宽松：自动识别首行是制表符还是逗号表头（同时兼容本模块导出的 TSV
//! 与 Sip 的 CSV），支持引号内换行与 `""` 转义；没有表头时退回纯文本式逐行解析，
//! 每行第一列是单词、其余列用空格接成释义。去 HTML 后产出 `Word` 列表，交给调用方合并。

use chrono::{Local, TimeZone};

use crate::vocab::Word;
use crate::vocab_apkg::strip_html;

/// 与 Sip `to_csv` 相同的 10 列表头。
pub(crate) const TSV_HEADERS: [&str; 10] = [
    "Word",
    "IPA",
    "Meaning",
    "Context",
    "Sentence",
    "Translation",
    "Show",
    "Episode",
    "Time",
    "Added",
];

#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct TsvRow {
    pub word: String,
    pub ipa: String,
    pub meaning: String,
    pub context: String,
    pub sentence: String,
    pub translation: String,
    pub show: String,
    pub episode: String,
    pub time: String,
    pub added: String,
}

/// 含分隔符 / 引号 / 换行时加双引号并双写引号（沿用 Sip `to_csv` 的 `cell` 规则，
/// 只是把逗号换成制表符）。
fn tsv_cell(value: &str) -> String {
    if value.contains(['\t', ',', '"', '\n', '\r']) {
        format!("\"{}\"", value.replace('"', "\"\""))
    } else {
        value.to_string()
    }
}

/// 把一行按 TSV 规则转成字符串。
pub(crate) fn tsv_line(row: &TsvRow) -> String {
    [
        &row.word,
        &row.ipa,
        &row.meaning,
        &row.context,
        &row.sentence,
        &row.translation,
        &row.show,
        &row.episode,
        &row.time,
        &row.added,
    ]
    .into_iter()
    .map(|v| tsv_cell(v))
    .collect::<Vec<_>>()
    .join("\t")
}

/// 首次评分毫秒转本地 `YYYY-MM-DD`（与 Sip `day_of_ms` 的日期写法一致）。
pub(crate) fn day_of_ms(ms: i64) -> String {
    if ms <= 0 {
        return String::new();
    }
    Local
        .timestamp_millis_opt(ms)
        .single()
        .map(|d| d.format("%Y-%m-%d").to_string())
        .unwrap_or_default()
}

/// 生成 TSV 文本（带 BOM、\n 结尾；空列表也给出只有表头的文本）。
pub(crate) fn render_tsv(rows: &[TsvRow]) -> String {
    let mut out = vec![TSV_HEADERS.join("\t")];
    for row in rows {
        out.push(tsv_line(row));
    }
    format!("\u{feff}{}\n", out.join("\n"))
}

/// 把带引号的 CSV/TSV 文本切成记录（`\r\n` 与 `\n` 都认；引号内的换行保留）。
fn split_records(text: &str, sep: char) -> Vec<Vec<String>> {
    let mut records: Vec<Vec<String>> = Vec::new();
    let mut fields: Vec<String> = Vec::new();
    let mut field = String::new();
    let mut quoted = false;
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if quoted {
            if c == '"' {
                if chars.peek() == Some(&'"') {
                    chars.next();
                    field.push('"');
                } else {
                    quoted = false;
                }
            } else {
                field.push(c);
            }
            continue;
        }
        if c == '"' && field.is_empty() {
            quoted = true;
        } else if c == sep {
            fields.push(std::mem::take(&mut field));
        } else if c == '\n' {
            fields.push(std::mem::take(&mut field));
            records.push(std::mem::take(&mut fields));
        } else if c == '\r' {
            // 跳过 CR；紧跟的 LF 会在下一轮处理换行。
        } else {
            field.push(c);
        }
    }
    if !field.is_empty() || !fields.is_empty() {
        fields.push(field);
        records.push(fields);
    }
    records
        .into_iter()
        .filter(|r| r.iter().any(|f| !f.trim().is_empty()))
        .collect()
}

/// 去 HTML、压空白、去首尾空白。
fn clean_field(s: &str) -> String {
    let flat = strip_html(&s.replace("<br>", "\n").replace("<br/>", "\n").replace("<br />", "\n"));
    flat.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// 解析 TSV / CSV 词表为 `Word` 列表。
///
/// * 有表头（首行含 `word` 或 `ipa` / `meaning` / `translation` 之一）：按列名取
///   Word / IPA / Meaning（缺 Meaning 时由 Translation 兜底，也认 Sip CSV 的列）；
/// * 无表头：每行第一列是单词、其余列用空格接成释义（纯文本列表也能吃）。
///
/// 全程不识别网络地址、不发任何请求；去掉 UTF-8 BOM 与空白行，小写去重。
pub(crate) fn parse_tsv(text: &str) -> Result<Vec<Word>, String> {
    let trimmed = text.trim_start_matches('\u{feff}');
    if trimmed.trim().is_empty() {
        return Err("内容是空的".to_string());
    }
    let header_probe = trimmed.lines().next().unwrap_or("");
    let sep = if header_probe.contains('\t') { '\t' } else { ',' };
    // 既没有制表符也没有逗号：当作「每行 word 释义」的纯文本词表，按最先出现的分隔符拆。
    let plain_mode = !header_probe.contains('\t') && !header_probe.contains(',');
    if plain_mode {
        let mut seen = std::collections::HashSet::new();
        let mut out = Vec::new();
        for line in trimmed.lines() {
            let line = line.trim();
            if line.is_empty() || line.starts_with('#') || line.starts_with("//") {
                continue;
            }
            let is_sep = |c: char| c.is_whitespace() || matches!(c, '\t' | '|' | ',' | '，' | ';' | '；');
            let (word, meaning) = match line.find(is_sep) {
                Some(idx) => (
                    line[..idx].trim().to_string(),
                    line[idx..].trim_start_matches(is_sep).trim().to_string(),
                ),
                None => (line.to_string(), String::new()),
            };
            let word = clean_field(&word);
            if word.is_empty() || !seen.insert(word.to_lowercase()) {
                continue;
            }
            out.push(Word { word, ipa: String::new(), meaning: clean_field(&meaning) });
        }
        if out.is_empty() {
            return Err("没有识别到单词".to_string());
        }
        return Ok(out);
    }
    let records = split_records(trimmed, sep);
    if records.is_empty() {
        return Err("内容是空的".to_string());
    }
    let lower = |s: &str| s.trim().to_lowercase();
    let first = records[0].iter().map(|f| lower(f)).collect::<Vec<_>>();
    let has_header = first.iter().any(|h| h == "word")
        || (first.iter().any(|h| h == "meaning") && first.iter().any(|h| h == "ipa" || h == "translation"));
    let index_of = |name: &str| -> Option<usize> {
        first.iter().position(|h| h == name)
    };
    let mut word_idx = Some(0usize);
    let mut ipa_idx: Option<usize> = None;
    let mut meaning_idx: Option<usize> = None;
    let mut translation_idx: Option<usize> = None;
    if has_header {
        word_idx = index_of("word").or(Some(0));
        ipa_idx = index_of("ipa");
        meaning_idx = index_of("meaning");
        translation_idx = index_of("translation");
    }
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for record in &records[1..] {
        let word = word_idx
            .and_then(|i| record.get(i))
            .map(|s| clean_field(s))
            .unwrap_or_default();
        if word.is_empty() {
            continue;
        }
        let ipa = ipa_idx
            .and_then(|i| record.get(i))
            .map(|s| clean_field(s))
            .unwrap_or_default()
            .trim_matches('/')
            .to_string();
        let mut meaning = meaning_idx
            .and_then(|i| record.get(i))
            .map(|s| clean_field(s))
            .unwrap_or_default();
        let translation = translation_idx
            .and_then(|i| record.get(i))
            .map(|s| clean_field(s))
            .unwrap_or_default();
        if meaning.is_empty() && !translation.is_empty() {
            meaning = translation;
        }
        if !has_header {
            let rest = record
                .iter()
                .skip(word_idx.unwrap_or(0) + 1)
                .map(|s| clean_field(s))
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join(" ");
            if meaning.is_empty() {
                meaning = rest;
            }
        }
        let key = word.to_lowercase();
        if !seen.insert(key) {
            continue;
        }
        out.push(Word { word, ipa, meaning });
    }
    if out.is_empty() {
        return Err("没有识别到单词".to_string());
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(word: &str, ipa: &str, meaning: &str) -> TsvRow {
        TsvRow {
            word: word.into(),
            ipa: ipa.into(),
            meaning: meaning.into(),
            context: "He has two children.".into(),
            sentence: "He has two children.".into(),
            translation: "他有两个孩子。".into(),
            show: "Tatoeba".into(),
            episode: String::new(),
            time: String::new(),
            added: "2026-12-28".into(),
        }
    }

    #[test]
    fn render_has_bom_header_and_ten_columns() {
        let rows = vec![
            row("aged", "eɪdʒd", "年老的"),
            TsvRow {
                word: "moyu, \"fish\"".into(),
                ipa: String::new(),
                meaning: "摸鱼\n偷闲".into(),
                ..Default::default()
            },
        ];
        let text = render_tsv(&rows);
        assert!(text.starts_with('\u{feff}'));
        assert!(text.ends_with('\n'));
        let first = text.lines().next().unwrap();
        assert_eq!(
            first,
            "\u{feff}Word\tIPA\tMeaning\tContext\tSentence\tTranslation\tShow\tEpisode\tTime\tAdded"
        );
        let aged = text.lines().nth(1).unwrap();
        assert_eq!(aged.split('\t').count(), 10);
        assert!(aged.contains("aged\teɪdʒd\t年老的"));
        assert!(aged.contains("Tatoeba"));
        assert!(aged.contains("2026-12-28"));
        let quoted = text.lines().nth(2).unwrap();
        assert!(quoted.starts_with("\"moyu, \"\"fish\"\"\"\t"));
        assert!(text.contains("\"摸鱼\n偷闲\""));
    }

    #[test]
    fn parse_reads_header_tsv_and_commas_with_bom() {
        let text = "\u{feff}Word\tIPA\tMeaning\tContext\naged\teɪdʒd\t<b>年老的</b>\tHe has two children.\nmoyu\t\t摸鱼\n";
        let words = parse_tsv(text).unwrap();
        assert_eq!(words.len(), 2);
        assert_eq!(words[0].word, "aged");
        assert_eq!(words[0].ipa, "eɪdʒd");
        assert_eq!(words[0].meaning, "年老的");
        assert_eq!(words[1].meaning, "摸鱼");
        // Sip 的 CSV（逗号分隔表头、Meaning 带 "\n" 被压成空格）
        let csv = "\u{feff}Word,IPA,Meaning,Context,Sentence,Translation,Show,Episode,Time,Added\n\"aged\",\"eɪdʒd\",\"年老的 /eɪdʒd/\",\"ctx\",\"en\",\"zh\",\"\",\"\",\"\",\"2026-12-28\"\n";
        let words = parse_tsv(csv).unwrap();
        assert_eq!(words.len(), 1);
        assert_eq!(words[0].word, "aged");
        assert_eq!(words[0].ipa, "eɪdʒd");
        assert!(words[0].meaning.contains("年老的 /eɪdʒd/"));
    }

    #[test]
    fn parse_handles_quotes_newlines_and_plain_lines() {
        let quoted = "Word\tMeaning\n\"a \"\"quoted\"\" word\"\t\"第一行\n第二行\"\n";
        let words = parse_tsv(quoted).unwrap();
        assert_eq!(words.len(), 1);
        assert_eq!(words[0].word, "a \"quoted\" word");
        assert_eq!(words[0].meaning, "第一行 第二行");
        let plain = "aged 年老的\nmoyu 摸鱼\n";
        let words = parse_tsv(plain).unwrap();
        assert_eq!(words.len(), 2);
        assert_eq!(words[0].meaning, "年老的");
        assert!(parse_tsv("  ").unwrap_err().contains("内容是空的"));
        assert!(parse_tsv("Word\tMeaning\n\t空行\n").unwrap_err().contains("没有识别到单词"));
    }

    #[test]
    fn day_of_ms_formats_positive_only() {
        assert_eq!(day_of_ms(0), "");
        let ms = Local.with_ymd_and_hms(2026, 12, 28, 12, 0, 0).unwrap().timestamp_millis();
        assert_eq!(day_of_ms(ms), "2026-12-28");
    }
}
