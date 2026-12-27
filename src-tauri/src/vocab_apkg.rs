//! 摸鱼背单词：把词库生词导出成 Anki 牌组包（`.apkg`，PLAN §125）。
//!
//! 直接改编 Sip `ext/subcast-core/src/anki.rs`：用 Anki 沿用多年的 schema 11
//! 生成 `collection.anki2`（SQLite）并手写成 ZIP（`collection.anki2` + `media`），
//! 双击 `.apkg` 即可被 Anki 桌面端 / AnkiMobile / AnkiDroid 导入。
//! 笔记的 GUID 由单词派生（`kn-vocab:<小写词>`），模型与牌组 id 固定，
//! 重复导入会更新已有笔记而不是产生重复卡片。
//!
//! 与 AnkiConnect 同步（PLAN §122）完全独立：本模块只写本机文件，不访问任何网络。
//! 为不新增 Cargo 依赖，ZIP 的 CRC32、SHA-1 与 ZIP 结构在本文件内实现，
//! SQLite 与 DEFLATE 复用既有 `rusqlite` / `flate2`。

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use chrono::{Datelike, Timelike};
use flate2::write::DeflateEncoder;
use flate2::Compression;
use serde::Serialize;
use serde_json::json;

use crate::vocab::{self, VocabState};
use crate::vocab_anki::{self, AnkiFields, AnkiNote, ANKI_MODEL};

/// 固定的模型 / 牌组 id：重复导入落在同一个笔记类型与牌组里（沿用 Sip 的做法）。
const APKG_MODEL_ID: i64 = 1_731_900_000_101;
const APKG_DECK_ID: i64 = 1_731_900_000_202;
const APKG_TAG: &str = "kn-vocab";

const FRONT: &str = r#"<div class="word">{{Word}}</div>"#;
const BACK: &str = r#"<div class="word">{{Word}}</div><hr id="answer">{{Meaning}}<div class="ctx">{{Context}}</div>"#;
const CSS: &str = ".card{font-family:-apple-system,system-ui,sans-serif;font-size:20px;line-height:1.55;text-align:left;}.word{font-size:28px;font-weight:600;}.ctx{margin-top:14px;font-size:16px;opacity:.68;}";

const SCHEMA: &str = "
CREATE TABLE col (id integer primary key, crt integer not null, mod integer not null, scm integer not null, ver integer not null, dty integer not null, usn integer not null, ls integer not null, conf text not null, models text not null, decks text not null, dconf text not null, tags text not null);
CREATE TABLE notes (id integer primary key, guid text not null, mid integer not null, mod integer not null, usn integer not null, tags text not null, flds text not null, sfld integer not null, csum integer not null, flags integer not null, data text not null);
CREATE TABLE cards (id integer primary key, nid integer not null, did integer not null, ord integer not null, mod integer not null, usn integer not null, type integer not null, queue integer not null, due integer not null, ivl integer not null, factor integer not null, reps integer not null, lapses integer not null, left integer not null, odue integer not null, odid integer not null, flags integer not null, data text not null);
CREATE TABLE revlog (id integer primary key, cid integer not null, usn integer not null, ease integer not null, ivl integer not null, lastIvl integer not null, factor integer not null, time integer not null, type integer not null);
CREATE TABLE graves (usn integer not null, oid integer not null, type integer not null);
CREATE INDEX ix_notes_usn on notes (usn);
CREATE INDEX ix_cards_usn on cards (usn);
CREATE INDEX ix_revlog_usn on revlog (usn);
CREATE INDEX ix_cards_nid on cards (nid);
CREATE INDEX ix_cards_sched on cards (did, queue, due);
CREATE INDEX ix_revlog_cid on revlog (cid);
CREATE INDEX ix_notes_csum on notes (csum);
";

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AnkiExportResult {
    pub ok: bool,
    pub path: String,
    pub deck: String,
    pub notes: usize,
    pub bytes: usize,
}

static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// 去掉 HTML 标签并还原常见实体（与 Sip `strip_html` 一致）。
pub fn strip_html(s: &str) -> String {
    let mut out = String::new();
    let mut tag = false;
    for c in s.chars() {
        match c {
            '<' => tag = true,
            '>' => tag = false,
            _ if !tag => out.push(c),
            _ => {}
        }
    }
    out.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
}

/// 标准 SHA-1（不新增依赖；Anki 的 csum 取哈希前 4 字节当大端整数）。
fn sha1(data: &[u8]) -> [u8; 20] {
    let mut h: [u32; 5] = [0x6745_2301, 0xEFCD_AB89, 0x98BA_DCFE, 0x1032_5476, 0xC3D2_E1F0];
    let bit_len = (data.len() as u64) * 8;
    let mut msg = data.to_vec();
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());
    for chunk in msg.chunks(64) {
        let mut w = [0u32; 80];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([chunk[4 * i], chunk[4 * i + 1], chunk[4 * i + 2], chunk[4 * i + 3]]);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }
        let (mut a, mut b, mut c, mut d, mut e) = (h[0], h[1], h[2], h[3], h[4]);
        for (i, item) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | ((!b) & d), 0x5A82_7999),
                20..=39 => (b ^ c ^ d, 0x6ED9_EBA1),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1B_BCDC),
                _ => (b ^ c ^ d, 0xCA62_C1D6),
            };
            let temp = a.rotate_left(5).wrapping_add(f).wrapping_add(e).wrapping_add(k).wrapping_add(*item);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = temp;
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
    }
    let mut out = [0u8; 20];
    for (i, v) in h.iter().enumerate() {
        out[4 * i..4 * i + 4].copy_from_slice(&v.to_be_bytes());
    }
    out
}

/// Anki 笔记首字段的校验值：SHA-1 前 4 字节的大端无符号整数。
pub fn checksum(first: &str) -> i64 {
    let h = sha1(strip_html(first).as_bytes());
    i64::from(u32::from_be_bytes([h[0], h[1], h[2], h[3]]))
}

fn crc32(data: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &b in data {
        crc ^= b as u32;
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xEDB8_8320 & mask);
        }
    }
    !crc
}

fn deflate(data: &[u8]) -> Result<Vec<u8>, String> {
    let mut enc = DeflateEncoder::new(Vec::new(), Compression::default());
    enc.write_all(data).map_err(|e| format!("压缩 Anki 牌组包失败：{e}"))?;
    enc.finish().map_err(|e| format!("压缩 Anki 牌组包失败：{e}"))
}

/// 极简 ZIP 写入器：DEFLATE 压缩 + 无数据描述符的 local header + central directory + EOCD。
fn build_zip(entries: &[(&str, &[u8])]) -> Result<Vec<u8>, String> {
    let now = chrono::Local::now();
    let dos_time = ((now.hour() as u16) << 11) | ((now.minute() as u16) << 5) | (now.second() as u16 / 2);
    let dos_date = (((now.year() - 1980) as u16).wrapping_shl(9))
        | ((now.month() as u16) << 5)
        | (now.day() as u16);
    let mut out: Vec<u8> = Vec::new();
    let mut central: Vec<u8> = Vec::new();
    let mut offset: u32 = 0;
    for (name, raw) in entries {
        let name_bytes = name.as_bytes();
        let compressed = deflate(raw)?;
        let crc = crc32(raw);
        let method: u16 = 8; // Deflate
        let flags: u16 = 0x0800; // UTF-8 文件名
        let local_offset = offset;
        out.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
        out.extend_from_slice(&20u16.to_le_bytes());
        out.extend_from_slice(&flags.to_le_bytes());
        out.extend_from_slice(&method.to_le_bytes());
        out.extend_from_slice(&dos_time.to_le_bytes());
        out.extend_from_slice(&dos_date.to_le_bytes());
        out.extend_from_slice(&crc.to_le_bytes());
        out.extend_from_slice(&(compressed.len() as u32).to_le_bytes());
        out.extend_from_slice(&(raw.len() as u32).to_le_bytes());
        out.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(name_bytes);
        out.extend_from_slice(&compressed);
        offset = out.len() as u32;

        central.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
        central.extend_from_slice(&0x031Eu16.to_le_bytes());
        central.extend_from_slice(&20u16.to_le_bytes());
        central.extend_from_slice(&flags.to_le_bytes());
        central.extend_from_slice(&method.to_le_bytes());
        central.extend_from_slice(&dos_time.to_le_bytes());
        central.extend_from_slice(&dos_date.to_le_bytes());
        central.extend_from_slice(&crc.to_le_bytes());
        central.extend_from_slice(&(compressed.len() as u32).to_le_bytes());
        central.extend_from_slice(&(raw.len() as u32).to_le_bytes());
        central.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u32.to_le_bytes());
        central.extend_from_slice(&local_offset.to_le_bytes());
        central.extend_from_slice(name_bytes);
    }
    let central_offset = out.len() as u32;
    let central_size = central.len() as u32;
    out.extend_from_slice(&central);
    out.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&(entries.len() as u16).to_le_bytes());
    out.extend_from_slice(&(entries.len() as u16).to_le_bytes());
    out.extend_from_slice(&central_size.to_le_bytes());
    out.extend_from_slice(&central_offset.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    Ok(out)
}

/// 模型定义（schema 11 的 models JSON）：字段 Word / Meaning / Context 与一张「看词想义」卡。
fn model_json(now: i64) -> serde_json::Value {
    let fields: Vec<_> = ["Word", "Meaning", "Context"]
        .iter()
        .enumerate()
        .map(|(i, name)| {
            json!({
                "name": name, "ord": i, "sticky": false, "rtl": false,
                "font": "Arial", "size": 20, "media": []
            })
        })
        .collect();
    json!({
        APKG_MODEL_ID.to_string(): {
            "id": APKG_MODEL_ID,
            "name": ANKI_MODEL,
            "type": 0,
            "mod": now,
            "usn": -1,
            "sortf": 0,
            "did": APKG_DECK_ID,
            "tmpls": [{
                "name": "Recognize", "ord": 0, "qfmt": FRONT, "afmt": BACK,
                "did": null, "bqfmt": "", "bafmt": ""
            }],
            "flds": fields,
            "css": CSS,
            "latexPre": "\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage[utf8]{inputenc}\n\\usepackage{amssymb,amsmath}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n",
            "latexPost": "\\end{document}",
            "latexsvg": false,
            "req": [[0, "any", [0]]],
            "tags": [],
            "vers": []
        }
    })
}

fn deck_json(id: i64, name: &str, now: i64) -> serde_json::Value {
    json!({
        "id": id,
        "name": name,
        "desc": "",
        "mod": now,
        "usn": -1,
        "collapsed": false,
        "browserCollapsed": false,
        "newToday": [0, 0],
        "revToday": [0, 0],
        "lrnToday": [0, 0],
        "timeToday": [0, 0],
        "dyn": 0,
        "extendNew": 10,
        "extendRev": 50,
        "conf": 1
    })
}

/// 生成 `.apkg` 的字节内容（不落盘）：schema 11 的 SQLite 集合 + ZIP 打包。
pub fn build_apkg_bytes(notes: &[AnkiNote], deck: &str, now_ms_value: i64) -> Result<Vec<u8>, String> {
    let now_ms_value = if now_ms_value > 0 { now_ms_value } else { now_ms() };
    let now = now_ms_value / 1000;
    let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let work: PathBuf = std::env::temp_dir().join(format!(
        "kn-anki-{}-{}-{}",
        std::process::id(),
        now_ms_value,
        seq
    ));
    fs::create_dir_all(&work).map_err(|e| format!("无法创建 Anki 临时目录：{e}"))?;
    let result = (|| -> Result<Vec<u8>, String> {
        let db_path = work.join("collection.anki2");
        let conn = rusqlite::Connection::open(&db_path).map_err(|e| format!("打开 Anki 集合失败：{e}"))?;
        conn.execute_batch(SCHEMA).map_err(|e| format!("创建 Anki 集合结构失败：{e}"))?;
        let models = model_json(now);
        let decks = json!({
            "1": deck_json(1, "Default", now),
            APKG_DECK_ID.to_string(): deck_json(APKG_DECK_ID, deck, now),
        });
        let dconf = json!({
            "1": {
                "id": 1, "name": "Default", "mod": 0, "usn": 0, "maxTaken": 60,
                "autoplay": true, "timer": 0, "replayq": true, "dyn": false,
                "new": {
                    "delays": [1, 10], "ints": [1, 4, 7], "initialFactor": 2500,
                    "separate": true, "order": 1, "perDay": 20, "bury": true
                },
                "lapse": {
                    "delays": [10], "mult": 0, "minInt": 1, "leechFails": 8, "leechAction": 0
                },
                "rev": {
                    "perDay": 200, "ease4": 1.3, "fuzz": 0.05, "minSpace": 1,
                    "ivlFct": 1, "maxIvl": 36500, "bury": true
                }
            }
        });
        let conf = json!({
            "activeDecks": [1],
            "curDeck": 1,
            "newSpread": 0,
            "collapseTime": 1200,
            "timeLim": 0,
            "estTimes": true,
            "dueCounts": true,
            "curModel": null,
            "nextPos": notes.len() + 1,
            "sortType": "noteFld",
            "sortBackwards": false,
            "addToCur": true
        });
        conn.execute(
            "INSERT INTO col VALUES (1,?1,?2,?2,11,0,0,0,?3,?4,?5,?6,'{}')",
            rusqlite::params![
                now - now % 86400,
                now_ms_value,
                conf.to_string(),
                models.to_string(),
                decks.to_string(),
                dconf.to_string()
            ],
        )
        .map_err(|e| format!("写入 Anki 集合设置失败：{e}"))?;

        for (i, note) in notes.iter().enumerate() {
            let AnkiFields { word, meaning, context } = &note.fields;
            let fields = [word, meaning, context]
                .iter()
                .map(|f| f.replace('\u{1f}', " "))
                .collect::<Vec<_>>()
                .join("\u{1f}");
            let nid = now_ms_value + i as i64;
            let guid = format!("kn-vocab:{}", word.trim().to_lowercase());
            conn.execute(
                "INSERT INTO notes VALUES (?1,?2,?3,?4,-1,?5,?6,?7,?8,0,'')",
                rusqlite::params![
                    nid,
                    guid,
                    APKG_MODEL_ID,
                    now,
                    format!(" {APKG_TAG} "),
                    fields,
                    strip_html(word),
                    checksum(word)
                ],
            )
            .map_err(|e| format!("写入 Anki 笔记失败：{e}"))?;
            conn.execute(
                "INSERT INTO cards VALUES (?1,?2,?3,0,?4,-1,0,0,?5,0,0,0,0,0,0,0,0,'')",
                rusqlite::params![nid, nid, APKG_DECK_ID, now, i as i64 + 1],
            )
            .map_err(|e| format!("写入 Anki 卡片失败：{e}"))?;
        }
        drop(conn);
        let db_bytes = fs::read(&db_path).map_err(|e| format!("读取 Anki 集合失败：{e}"))?;
        let media = b"{}".to_vec();
        build_zip(&[("collection.anki2", &db_bytes), ("media", &media)])
    })();
    let _ = fs::remove_dir_all(&work);
    result
}

/// 规范化导出路径：去首尾空白、空路径报错、缺 `.apkg` 后缀时补上。
pub fn normalize_apkg_path(path: &str) -> Result<String, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("请选择 .apkg 的保存位置".to_string());
    }
    let lower = trimmed.to_lowercase();
    if lower.ends_with(".apkg") {
        Ok(trimmed.to_string())
    } else {
        Ok(format!("{trimmed}.apkg"))
    }
}

/// 把词库里的全部生词卡片写成 `.apkg` 牌组包；返回实际写入路径与卡片数。
pub fn export_anki_apkg(
    path: &str,
    deck: Option<&str>,
    state: &VocabState,
) -> Result<AnkiExportResult, String> {
    let out_path = normalize_apkg_path(path)?;
    let (_, deck) = vocab_anki::resolve_anki_config(None, deck, state);
    let notes = vocab_anki::build_anki_notes(&state.cards, &deck);
    if notes.is_empty() {
        return Err("词库里还没有生词卡片，先学几个词再导出".to_string());
    }
    let bytes = build_apkg_bytes(&notes, &deck, 0)?;
    let out = Path::new(&out_path);
    if let Some(parent) = out.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("无法创建导出目录（{}）：{e}", parent.display()))?;
        }
    }
    fs::write(out, &bytes).map_err(|e| format!("写入 .apkg 文件失败（{}）：{e}", out.display()))?;
    Ok(AnkiExportResult {
        ok: true,
        path: out_path,
        deck,
        notes: notes.len(),
        bytes: bytes.len(),
    })
}

/// 导出 Anki 牌组包：不访问网络、不改词库状态；只读本机词库并写入用户选定的 `.apkg`。
#[tauri::command]
pub fn vocab_anki_export(path: String, deck: Option<String>) -> Result<AnkiExportResult, String> {
    let state = vocab::read_state_raw();
    export_anki_apkg(&path, deck.as_deref(), &state)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vocab::Card;
    use crate::vocab_anki::ANKI_DEFAULT_DECK;

    fn card(word: &str, ipa: &str, meaning: &str) -> Card {
        Card {
            book: "custom".to_string(),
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

    fn hex(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }

    fn zip_entries(data: &[u8]) -> Vec<(String, Vec<u8>)> {
        let mut out = Vec::new();
        let mut pos = 0usize;
        while pos + 30 <= data.len() && data[pos..pos + 4] == [0x50, 0x4b, 0x03, 0x04] {
            let method = u16::from_le_bytes([data[pos + 8], data[pos + 9]]);
            let csize = u32::from_le_bytes([data[pos + 18], data[pos + 19], data[pos + 20], data[pos + 21]]) as usize;
            let nlen = u16::from_le_bytes([data[pos + 26], data[pos + 27]]) as usize;
            let elen = u16::from_le_bytes([data[pos + 28], data[pos + 29]]) as usize;
            let name = String::from_utf8_lossy(&data[pos + 30..pos + 30 + nlen]).to_string();
            let start = pos + 30 + nlen + elen;
            let comp = &data[start..start + csize];
            let raw = if method == 8 {
                let mut d = flate2::read::DeflateDecoder::new(comp);
                let mut v = Vec::new();
                std::io::Read::read_to_end(&mut d, &mut v).unwrap();
                v
            } else {
                comp.to_vec()
            };
            out.push((name, raw));
            pos = start + csize;
        }
        out
    }

    #[test]
    fn sha1_crc32_and_strip_html_vectors() {
        assert_eq!(hex(&sha1(b"abc")), "a9993e364706816aba3e25717850c26c9cd0d89d");
        assert_eq!(hex(&sha1(b"")), "da39a3ee5e6b4b0d3255bfef95601890afd80709");
        assert_eq!(crc32(b"123456789"), 0xCBF4_3926);
        assert_eq!(strip_html("in the <b>x</b> &amp; y"), "in the x & y");
        assert_eq!(checksum("aged"), 0x3fd8_d44c);
    }

    #[test]
    fn package_is_schema_11_with_notes_cards_and_media() {
        let cards = vec![card("aged", "eɪdʒd", "年老的"), card("Aged", "", "重复"), card("moyu", "", "摸鱼")];
        let notes = vocab_anki::build_anki_notes(&cards, "KN · 生词本");
        let pkg = build_apkg_bytes(&notes, "KN · 生词本", 1_700_000_000_000).unwrap();
        assert_eq!(&pkg[..4], &[0x50, 0x4b, 0x03, 0x04]);
        let entries = zip_entries(&pkg);
        let names: Vec<_> = entries.iter().map(|(n, _)| n.as_str()).collect();
        assert_eq!(names, vec!["collection.anki2", "media"]);
        assert_eq!(entries[1].1, b"{}");

        let dir = std::env::temp_dir().join(format!("kn-anki-test-{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        let db_path = dir.join(format!("collection-{}.anki2", TEMP_SEQ.fetch_add(1, Ordering::Relaxed)));
        fs::write(&db_path, &entries[0].1).unwrap();
        let conn = rusqlite::Connection::open(&db_path).unwrap();
        let (ver, models, decks, dconf): (i64, String, String, String) = conn
            .query_row("SELECT ver, models, decks, dconf FROM col", [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
            .unwrap();
        assert_eq!(ver, 11);
        let models: serde_json::Value = serde_json::from_str(&models).unwrap();
        assert_eq!(models[APKG_MODEL_ID.to_string()]["name"], "KN Vocabulary");
        assert_eq!(
            models[APKG_MODEL_ID.to_string()]["flds"],
            json!([
                {"name": "Word", "ord": 0, "sticky": false, "rtl": false, "font": "Arial", "size": 20, "media": []},
                {"name": "Meaning", "ord": 1, "sticky": false, "rtl": false, "font": "Arial", "size": 20, "media": []},
                {"name": "Context", "ord": 2, "sticky": false, "rtl": false, "font": "Arial", "size": 20, "media": []}
            ])
        );
        assert_eq!(models[APKG_MODEL_ID.to_string()]["tmpls"][0]["qfmt"], FRONT);
        assert_eq!(models[APKG_MODEL_ID.to_string()]["tmpls"][0]["afmt"], BACK);
        assert_eq!(models[APKG_MODEL_ID.to_string()]["css"], CSS);
        let decks: serde_json::Value = serde_json::from_str(&decks).unwrap();
        assert_eq!(decks[APKG_DECK_ID.to_string()]["name"], "KN · 生词本");
        assert!(decks.get("1").is_some());
        assert!(dconf.contains("Default"));

        let (guid, mid, tags, flds, sfld, csum): (String, i64, String, String, String, i64) = conn
            .query_row(
                "SELECT guid, mid, tags, flds, sfld, csum FROM notes WHERE sfld = 'aged'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
            )
            .unwrap();
        assert_eq!(guid, "kn-vocab:aged");
        assert_eq!(mid, APKG_MODEL_ID);
        assert_eq!(tags, " kn-vocab ");
        assert_eq!(sfld, "aged");
        assert_eq!(csum, checksum("aged"));
        let parts: Vec<_> = flds.split('\u{1f}').collect();
        assert_eq!(parts.len(), 3);
        assert_eq!(parts[0], "aged");
        assert_eq!(parts[1], "年老的\n/eɪdʒd/");
        assert_eq!(parts[2], "He has two children, aged 4 and 1.");
        let note_count: i64 = conn.query_row("SELECT COUNT(*) FROM notes", [], |r| r.get(0)).unwrap();
        let card_rows: Vec<(i64, i64, i64, i64)> = conn
            .prepare("SELECT nid, did, due, type FROM cards ORDER BY due")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
            .unwrap()
            .collect::<rusqlite::Result<Vec<_>>>()
            .unwrap();
        assert_eq!(note_count, 2);
        assert_eq!(card_rows.len(), 2);
        assert_eq!(card_rows[0], (1_700_000_000_000, APKG_DECK_ID, 1, 0));
        assert_eq!(card_rows[1], (1_700_000_000_001, APKG_DECK_ID, 2, 0));
        drop(conn);
        let _ = fs::remove_file(&db_path);
        let _ = fs::remove_dir(&dir);
    }

    #[test]
    fn export_writes_file_appends_extension_and_rejects_empty_deck() {
        let mut state = VocabState::default();
        let dir = std::env::temp_dir().join(format!("kn-anki-export-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let target = dir.join("sub").join("KN-生词本");
        let res = export_anki_apkg(&target.to_string_lossy(), None, &state).unwrap_err();
        assert!(res.contains("词库里还没有生词卡片"), "{res}");
        state.cards.push(card("aged", "eɪdʒd", "年老的"));
        let res = export_anki_apkg(&target.to_string_lossy(), None, &state).unwrap();
        assert!(res.path.ends_with(".apkg"));
        assert_eq!(res.deck, ANKI_DEFAULT_DECK);
        assert_eq!(res.notes, 1);
        let bytes = fs::read(&res.path).unwrap();
        assert_eq!(bytes.len(), res.bytes);
        assert_eq!(&bytes[..4], &[0x50, 0x4b, 0x03, 0x04]);
        let entries = zip_entries(&bytes);
        let db = &entries.iter().find(|(n, _)| n == "collection.anki2").unwrap().1;
        let db_path = dir.join("check.anki2");
        fs::write(&db_path, db).unwrap();
        let conn = rusqlite::Connection::open(&db_path).unwrap();
        let decks: String = conn.query_row("SELECT decks FROM col", [], |r| r.get(0)).unwrap();
        assert!(decks.contains(ANKI_DEFAULT_DECK));
        drop(conn);
        // 指定牌组名时写入新牌组。
        let res = export_anki_apkg(
            &dir.join("custom.APKG").to_string_lossy(),
            Some("我的生词牌组"),
            &state,
        )
        .unwrap();
        assert_eq!(res.deck, "我的生词牌组");
        let entries = zip_entries(&fs::read(&res.path).unwrap());
        let db_path = dir.join("check2.anki2");
        fs::write(&db_path, &entries.iter().find(|(n, _)| n == "collection.anki2").unwrap().1).unwrap();
        let conn = rusqlite::Connection::open(&db_path).unwrap();
        let decks: String = conn.query_row("SELECT decks FROM col", [], |r| r.get(0)).unwrap();
        assert!(decks.contains("我的生词牌组"));
        drop(conn);
        let _ = fs::remove_dir_all(&dir);
    }
}
