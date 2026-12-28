//! 离线预置配图库（PLAN §124）：预先生成的单词配图随程序内嵌在 SQLite（`assets/vocab/images.db`）里，
//! 装完就能用，不需要配置生图接口、不需要联网。一个词按义项/例句对应 N 张图（word → N）。
//!
//! 运行方式：把内嵌的 SQLite 字节写到本机配置目录 `vocab/preset/images.db`（只读打开），
//! 命中时把 JPEG 解到 `vocab/preset-cache/<id>.jpg` 供前端 `convertFileSrc` 显示。
//! 查询只读本机文件，不发任何网络请求。

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use rusqlite::{Connection, OpenFlags};
use serde::Serialize;

use crate::vocab;

const PRESET_DB: &[u8] = include_bytes!("../assets/vocab/images.db");
static PRESET_LOCK: Mutex<()> = Mutex::new(());

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PresetImage {
    pub id: i64,
    pub word: String,
    pub meaning: String,
    pub example_index: i64,
    pub example_en: String,
    pub example_zh: String,
    pub example_sense: String,
    pub scene: String,
    pub source: String,
    /// 这张图逐图设计的场景简述（PLAN §134）：v5-scene 起每张预置图都有自己的简述。
    pub scene_brief: String,
    pub width: i64,
    pub height: i64,
    pub bytes: i64,
    /// 解出来的本机 JPEG 路径，前端用 convertFileSrc 显示。
    pub path: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PresetStats {
    pub images: i64,
    pub words: i64,
    pub books: i64,
    pub prompt_version: String,
    pub model: String,
    pub db_bytes: usize,
}

fn preset_dir() -> Result<PathBuf, String> {
    let dir = vocab::state_dir()?.join("preset");
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建预置配图目录 {}: {e}", dir.display()))?;
    Ok(dir)
}

/// 把内嵌的预置库落到本机：长度与内容（FNV-1a 64）都一致才复用，避免程序升级换了图库还读到旧文件。
fn ensure_db_file(dir: &Path) -> Result<PathBuf, String> {
    let path = dir.join("images.db");
    let same = fs::read(&path)
        .map(|old| old.len() == PRESET_DB.len() && fnv1a64(&old) == fnv1a64(PRESET_DB))
        .unwrap_or(false);
    if !same {
        fs::write(&path, PRESET_DB).map_err(|e| format!("写入预置配图库失败：{e}"))?;
    }
    Ok(path)
}

fn fnv1a64(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for b in bytes {
        hash ^= u64::from(*b);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

fn open_preset() -> Result<(Connection, PathBuf), String> {
    let dir = preset_dir()?;
    let path = ensure_db_file(&dir)?;
    let conn = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| format!("打开预置配图库失败：{e}"))?;
    Ok((conn, dir))
}

fn cache_dir(dir: &Path) -> Result<PathBuf, String> {
    let cache = dir.join("cache");
    fs::create_dir_all(&cache).map_err(|e| format!("无法创建预置配图缓存目录 {}: {e}", cache.display()))?;
    Ok(cache)
}

fn word_key(word: &str) -> String {
    word.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

/// 取一个单词的全部预置配图（按例句顺序），图片已解到本机缓存目录。
/// 没有预置图的词返回空数组。
#[tauri::command]
pub fn vocab_preset_images(word: String) -> Result<Vec<PresetImage>, String> {
    let key = word_key(&word);
    if key.is_empty() {
        return Ok(Vec::new());
    }
    let _guard = PRESET_LOCK.lock().map_err(|_| "预置配图锁不可用".to_string())?;
    let (conn, dir) = open_preset()?;
    let cache = cache_dir(&dir)?;
    let mut stmt = conn
        .prepare(
            "SELECT id, word, meaning, example_index, example_en, example_zh, example_sense, scene, source, \
             scene_brief, \
             width, height, length(bytes), bytes FROM images WHERE word = ?1 ORDER BY example_index, id",
        )
        .map_err(|e| format!("查询预置配图失败：{e}"))?;
    let rows = stmt
        .query_map([&key], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, String>(5)?,
                row.get::<_, String>(6)?,
                row.get::<_, String>(7)?,
                row.get::<_, String>(8)?,
                row.get::<_, String>(9)?,
                row.get::<_, i64>(10)?,
                row.get::<_, i64>(11)?,
                row.get::<_, i64>(12)?,
                row.get::<_, Vec<u8>>(13)?,
            ))
        })
        .map_err(|e| format!("查询预置配图失败：{e}"))?;
    let mut out = Vec::new();
    for row in rows {
        let (id, word, meaning, index, en, zh, sense, scene, source, scene_brief, width, height, bytes, blob) =
            row.map_err(|e| format!("读取预置配图失败：{e}"))?;
        if blob.is_empty() {
            continue;
        }
        let file = cache.join(format!("{id}.jpg"));
        let needs_write = fs::metadata(&file)
            .map(|m| m.len() as usize != blob.len())
            .unwrap_or(true);
        if needs_write {
            fs::write(&file, &blob).map_err(|e| format!("解出预置配图失败：{e}"))?;
        }
        out.push(PresetImage {
            id,
            word,
            meaning,
            example_index: index,
            example_en: en,
            example_zh: zh,
            example_sense: sense,
            scene,
            source,
            scene_brief,
            width,
            height,
            bytes,
            path: file.to_string_lossy().into_owned(),
        });
    }
    Ok(out)
}

/// 预置配图库的概况：总张数、词数、词本数、提示词版本与库体积。
#[tauri::command]
pub fn vocab_preset_stats() -> Result<PresetStats, String> {
    let _guard = PRESET_LOCK.lock().map_err(|_| "预置配图锁不可用".to_string())?;
    let (conn, _) = open_preset()?;
    let images: i64 = conn
        .query_row("SELECT COUNT(*) FROM images", [], |r| r.get(0))
        .unwrap_or(0);
    let words: i64 = conn
        .query_row("SELECT COUNT(DISTINCT word) FROM images", [], |r| r.get(0))
        .unwrap_or(0);
    let books: i64 = conn
        .query_row("SELECT COUNT(DISTINCT book) FROM images", [], |r| r.get(0))
        .unwrap_or(0);
    let meta = |k: &str| -> String {
        conn.query_row("SELECT value FROM meta WHERE key = ?1", [k], |r| r.get::<_, String>(0))
            .unwrap_or_default()
    };
    Ok(PresetStats {
        images,
        words,
        books,
        prompt_version: meta("prompt_version"),
        model: meta("model"),
        db_bytes: PRESET_DB.len(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preset_db_is_embedded_and_queryable() {
        assert!(PRESET_DB.len() > 1000, "预置配图库太小：{}", PRESET_DB.len());
        // 把内嵌字节写到临时文件再以只读打开，验证表结构与数据（不依赖配置目录）。
        let dir = std::env::temp_dir().join(format!("kn-vocab-preset-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("images.db");
        fs::write(&path, PRESET_DB).unwrap();
        let conn = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
        let images: i64 = conn
            .query_row("SELECT COUNT(*) FROM images", [], |r| r.get(0))
            .unwrap();
        let words: i64 = conn
            .query_row("SELECT COUNT(DISTINCT word) FROM images", [], |r| r.get(0))
            .unwrap();
        assert!(images > 0 && words > 0, "预置库为空：{images} 张 / {words} 词");
        let version: String = conn
            .query_row("SELECT value FROM meta WHERE key = 'prompt_version'", [], |r| r.get(0))
            .unwrap_or_default();
        assert_eq!(version, "v5-scene");
        // v5-scene：每张预置图都有自己的场景简述，而且这份图的 prompt 里带的就是它（不是通用模板）。
        let missing: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM images WHERE trim(scene_brief) = '' OR instr(prompt, scene_brief) = 0",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(missing, 0, "还有 {missing} 张图没有逐图场景简述或 prompt 没带上它");
        let jpeg: Vec<u8> = conn
            .query_row("SELECT bytes FROM images ORDER BY id LIMIT 1", [], |r| r.get(0))
            .unwrap();
        assert!(jpeg.len() > 2 && jpeg[0] == 0xff && jpeg[1] == 0xd8, "预置图应为 JPEG");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn word_key_normalizes_case_and_spaces() {
        assert_eq!(word_key("  Attend  "), "attend");
        assert_eq!(word_key("Quantum   Mechanics"), "quantum mechanics");
    }

    #[test]
    fn ensure_db_file_refreshes_when_content_changes_with_same_length() {
        let dir = std::env::temp_dir().join(format!("kn-vocab-preset-refresh-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let stale = vec![b'x'; PRESET_DB.len()];
        fs::write(dir.join("images.db"), &stale).unwrap();
        let path = ensure_db_file(&dir).unwrap();
        let bytes = fs::read(&path).unwrap();
        assert_eq!(bytes.len(), PRESET_DB.len());
        assert_eq!(fnv1a64(&bytes), fnv1a64(PRESET_DB));
        // 第二次调用不再改写（复用同内容文件）。
        let again = ensure_db_file(&dir).unwrap();
        assert_eq!(fs::read(&again).unwrap(), bytes);
        let _ = fs::remove_dir_all(&dir);
    }
}
