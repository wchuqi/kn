//! 电子书与 PDF：书架状态、EPUB / TXT / PDF 导入、阅读进度与 PDF 高亮（PLAN §132）。
//!
//! 按用户 2026-12-27 的自用授权，直接改编自 Sip `ext/sip-native/src/book_extract.rs`
//! （手解 ZIP + EPUB 元数据 / 五级封面回退）与 `book_import.rs` / `book_db.rs`
//! （格式识别、按内容 SHA-256 去重、`BookItem` 字段口径；见 `third_party/sip/README.md`、
//! `LICENSE.md`）。KN 的适配：
//! - 状态存 `<库>/.kn/books.json`（不进版本库、不进索引），不建 SQLite 表；
//! - 导入的副本存 `<库>/.kn/books/<id>.<ext>`、封面存 `<库>/.kn/books/<id>-cover.<ext>`，
//!   不保留外部链接、不转 docx / odt / rtf / mobi；
//! - EPUB 章节正文经 `htmd` 转 Markdown（与阅读收件箱同一转换器口径）；TXT 用
//!   `encoding_rs` 识别 BOM / UTF-8 / GB18030，章节标题按 Sip `book-engine.js` 的
//!   章节名正则（`jBe`）切分；PDF 原样保存，渲染与文本层选区在 WebView 用 `pdfjs-dist` 做；
//! - 高亮是「书 + 页 + 归一化矩形 + 文字 + 五色之一」，颜色沿用正文高亮笔的
//!   `kn-hl-<color>` 五色（yellow / red / blue / green / purple，见 `src/lib/highlight.ts`），
//!   与文档内 `<mark class="kn-hl-*">` 同一套配色变量；不写进 PDF 原件。

use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};

use encoding_rs::Encoding;
use regex::Regex;
use serde::{Deserialize, Serialize};

/// 电子书状态文件（相对 `<库>/.kn/`）；同 Sip `book_db.rs` 独立书库，换成 KN 的单文件 JSON。
const BOOKS_STATE_FILE: &str = "books.json";
/// 导入副本与封面的目录（相对 `<库>/.kn/`）。
const BOOKS_DIR: &str = "books";
/// 单个导入文件上限（与 KN 文本打开上限相近的保守值，避免一次读进超大文件）。
const MAX_BOOK_BYTES: u64 = 200 * 1024 * 1024;
/// ZIP 单条目解压上限，防止 EPUB 成为 zip bomb；同 Sip `book_extract.rs:17`
/// `MAX_ZIP_ENTRY_UNCOMPRESSED = 20 * 1024 * 1024`。
const MAX_ZIP_ENTRY_UNCOMPRESSED: usize = 20 * 1024 * 1024;
/// 封面至少这么多字节才认作栅格图片；同 Sip `book_extract.rs:18 MIN_COVER_BYTES = 120`。
const MIN_COVER_BYTES: usize = 120;
/// 高亮允许的五种颜色，与 `src/lib/highlight.ts` `HIGHLIGHT_COLORS` 一致。
const HIGHLIGHT_COLORS: [&str; 5] = ["yellow", "red", "blue", "green", "purple"];
/// 一次高亮的矩形上限（跨行选区一页几十行足够，防止异常输入撑爆状态文件）。
const MAX_HIGHLIGHT_RECTS: usize = 200;

/// 书架状态写操作串行化：两个命令同时读改写 `.kn/books.json` 时别互相覆盖。
static BOOKS_LOCK: Mutex<()> = Mutex::new(());
/// 高亮 id 的进程内序号（同毫秒多次添加时不撞 id）。
static HIGHLIGHT_SEQ: AtomicU64 = AtomicU64::new(0);

/* ── 数据结构（与前端 src/lib/books.ts 一一对应，serde camelCase） ── */

/// 书架里的一本书；字段口径对照 Sip `book_db.rs:51-94 BookItem` 的 KN 子集。
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BookItem {
    pub id: String,
    /// 库内副本的绝对路径（`.kn/books/<id>.<ext>`）。
    pub file_path: String,
    pub file_name: String,
    /// `epub` | `txt` | `pdf`
    pub format: String,
    pub file_size: i64,
    pub file_hash: String,
    pub title: String,
    pub author: String,
    pub language: String,
    pub publisher: String,
    pub description: String,
    /// 库内封面的绝对路径（PNG / JPG / WebP / GIF 魔数校验通过才保存）。
    #[serde(default)]
    pub cover_path: Option<String>,
    /// `unread` | `reading` | `finished`
    pub status: String,
    /// 0–1 的阅读进度。
    pub progress_fraction: f64,
    /// 最近阅读定位：PDF 为页码字符串、EPUB / TXT 为章节索引字符串。
    #[serde(default)]
    pub last_cfi: String,
    /// PDF 最近页码（1 起）。
    #[serde(default)]
    pub last_page: i64,
    /// PDF 总页数（首次打开后由前端回填）。
    #[serde(default)]
    pub total_pages: i64,
    /// EPUP / TXT 当前章节标题，或 PDF 的「第 n 页」。
    #[serde(default)]
    pub current_chapter: String,
    #[serde(default)]
    pub reading_seconds: i64,
    /// 本书高亮条数；由 `state.highlights` 实时统计，不单独落盘为准。
    #[serde(default)]
    pub highlight_count: i64,
    pub added_at: i64,
    #[serde(default)]
    pub last_read_at: i64,
}

/// PDF 文本层选区的一块矩形（相对页面宽高的 0–1 归一化坐标，原点左上）。
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HighlightRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// 一条 PDF 高亮：不写进 PDF 原件，存在书架状态里；颜色色值复用 `--kn-hl-*`。
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BookHighlight {
    pub id: String,
    pub book_id: String,
    /// 0 起的页索引（pdfjs 的 pageIndex）。
    pub page: i64,
    pub text: String,
    /// `yellow` | `red` | `blue` | `green` | `purple`
    pub color: String,
    #[serde(default)]
    pub rects: Vec<HighlightRect>,
    pub created_at: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BooksState {
    #[serde(default)]
    pub books: Vec<BookItem>,
    #[serde(default)]
    pub highlights: Vec<BookHighlight>,
}

/// EPUB / TXT 打开后的一个章节；`index` 为 0 起的章节序号，`markdown` 可直接交 ReadonlyDoc 渲染。
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BookChapter {
    pub index: usize,
    pub title: String,
    pub markdown: String,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BookImportResult {
    /// 本次是否新增了一本（同内容重复导入为 false）。
    pub added: bool,
    /// 是否按 SHA-256 命中已有书（重复导入不新建条目、不丢进度与高亮）。
    pub duplicate: bool,
    pub book: BookItem,
    pub state: BooksState,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BookContent {
    pub book: BookItem,
    /// PDF 没有章节（前端直接读 `book.filePath` 的字节交给 pdfjs）。
    pub chapters: Vec<BookChapter>,
}

/* ── 小工具 ─────────────────────────────────────────────── */

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn books_state_path(vault: &str) -> PathBuf {
    Path::new(vault).join(".kn").join(BOOKS_STATE_FILE)
}

fn books_dir(vault: &str) -> PathBuf {
    Path::new(vault).join(".kn").join(BOOKS_DIR)
}

fn read_state(vault: &str) -> BooksState {
    fs::read_to_string(books_state_path(vault))
        .ok()
        .and_then(|raw| serde_json::from_str::<BooksState>(&raw).ok())
        .unwrap_or_default()
}

fn write_state(vault: &str, state: &BooksState) -> Result<(), String> {
    let path = books_state_path(vault);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("无法创建书架数据目录：{e}"))?;
    }
    let text = serde_json::to_string_pretty(state).map_err(|e| format!("保存书架状态失败：{e}"))?;
    fs::write(&path, text).map_err(|e| format!("保存书架状态失败：{e}"))
}

/// 返回给前端前按 `state.highlights` 重新统计每本书的高亮数。
fn hydrate(mut state: BooksState) -> BooksState {
    let mut counts: HashMap<String, i64> = HashMap::new();
    for hl in &state.highlights {
        *counts.entry(hl.book_id.clone()).or_insert(0) += 1;
    }
    for book in &mut state.books {
        book.highlight_count = *counts.get(&book.id).unwrap_or(&0);
    }
    state
}

/// 纯 Rust 的 SHA-256：Sip `book_db.rs::sha256_bytes` 用 `sha2` + `hex`，KN 不新增这两个
/// Cargo 依赖，自己算十六进制摘要（与 `sha256sum` 一致）。
fn sha256_hex(data: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];
    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut msg = Vec::with_capacity(data.len() + 72);
    msg.extend_from_slice(data);
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());
    for chunk in msg.chunks_exact(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([chunk[i * 4], chunk[i * 4 + 1], chunk[i * 4 + 2], chunk[i * 4 + 3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);
            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(t1);
            d = c;
            c = b;
            b = a;
            a = t1.wrapping_add(t2);
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }
    let mut out = String::with_capacity(64);
    for v in h {
        out.push_str(&format!("{v:08x}"));
    }
    out
}

/// 文件主名（去扩展名）：TXT / PDF 标题回退、EPUB 标题回退都用它。
fn file_stem(path: &Path) -> String {
    path.file_stem()
        .and_then(|s| s.to_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("未命名书籍")
        .to_string()
}

fn extension_of(path: &Path) -> String {
    path.extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .trim_start_matches('.')
        .to_ascii_lowercase()
}

/* ── EPUB：手解 ZIP（Sip book_extract.rs:33-218 MiniZip 的 KN 改写） ── */

fn read_u16_le(buf: &[u8], off: usize) -> Option<u16> {
    let b = buf.get(off..off + 2)?;
    Some(u16::from_le_bytes([b[0], b[1]]))
}

fn read_u32_le(buf: &[u8], off: usize) -> Option<u32> {
    let b = buf.get(off..off + 4)?;
    Some(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}

#[derive(Clone, Debug)]
struct ZipEntryMeta {
    name: String,
    compression_method: u16,
    compressed_size: usize,
    uncompressed_size: usize,
    local_header_offset: usize,
}

struct MiniZip<'a> {
    data: &'a [u8],
    entries: Vec<ZipEntryMeta>,
    by_exact: HashMap<String, usize>,
    by_lower: HashMap<String, usize>,
}

fn hex_nibble(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// 百分号解码（替代 Sip 的 `urlencoding::decode`，不新增依赖；不把 `+` 当空格）。
fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (hex_nibble(bytes[i + 1]), hex_nibble(bytes[i + 2])) {
                out.push((h << 4) | l);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// 规范化 ZIP 内路径：去 `#` / `?` 后缀、百分号解码、反斜杠转 `/`、折叠 `.` 与 `..`。
/// 同 Sip `book_extract.rs:179-202 normalize_zip_path` 口径。
fn normalize_zip_path(raw: &str) -> String {
    let stripped = raw.split('#').next().unwrap_or(raw);
    let stripped = stripped.split('?').next().unwrap_or(stripped);
    let decoded = percent_decode(stripped);
    let replaced = decoded.replace('\\', "/");
    let mut parts: Vec<&str> = Vec::new();
    for seg in replaced.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            other => parts.push(other),
        }
    }
    parts.join("/")
}

/// 相对 EPUB 内文件解析 `href`；同 Sip `book_extract.rs:204-218 resolve_relative_zip_path`。
fn resolve_relative_zip_path(base_file: &str, href: &str) -> String {
    let trimmed = href.trim();
    if trimmed.starts_with('/') {
        return normalize_zip_path(trimmed);
    }
    let dir = match base_file.rfind('/') {
        Some(pos) => &base_file[..pos],
        None => "",
    };
    if dir.is_empty() {
        normalize_zip_path(trimmed)
    } else {
        normalize_zip_path(&format!("{dir}/{trimmed}"))
    }
}

impl<'a> MiniZip<'a> {
    fn parse(data: &'a [u8]) -> Result<Self, String> {
        if data.len() < 22 {
            return Err("不是有效的 EPUB 文件（文件太小，缺少 ZIP 目录尾）".to_string());
        }
        // 从尾部往前找 EOCD（0x06054b50）；注释最长 65535。
        let min_pos = data.len().saturating_sub(65535 + 22);
        let mut eocd_pos = None;
        let mut i = data.len() - 22;
        loop {
            if read_u32_le(data, i) == Some(0x0605_4b50) {
                if let Some(comment_len) = read_u16_le(data, i + 20) {
                    if i + 22 + comment_len as usize == data.len() {
                        eocd_pos = Some(i);
                        break;
                    }
                }
            }
            if i == min_pos {
                break;
            }
            i -= 1;
        }
        let eocd = eocd_pos.ok_or_else(|| "不是有效的 EPUB 文件（找不到 ZIP 目录尾）".to_string())?;
        let count = read_u16_le(data, eocd + 10).ok_or_else(|| "EPUB 的 ZIP 目录损坏".to_string())? as usize;
        let cd_size = read_u32_le(data, eocd + 12).ok_or_else(|| "EPUB 的 ZIP 目录损坏".to_string())? as usize;
        let cd_offset = read_u32_le(data, eocd + 16).ok_or_else(|| "EPUB 的 ZIP 目录损坏".to_string())? as usize;
        let cd_end = cd_offset
            .checked_add(cd_size)
            .filter(|end| *end <= data.len())
            .ok_or_else(|| "EPUB 的 ZIP 目录越界".to_string())?;

        let mut entries = Vec::new();
        let mut by_exact = HashMap::new();
        let mut by_lower = HashMap::new();
        let mut pos = cd_offset;
        for _ in 0..count {
            if pos + 46 > cd_end || read_u32_le(data, pos) != Some(0x0201_4b50) {
                return Err("不能读取 EPUB 的 ZIP 目录项".to_string());
            }
            let Some(compression_method) = read_u16_le(data, pos + 10) else {
                return Err("不能读取 EPUB 的 ZIP 目录项".to_string());
            };
            let compressed_size =
                read_u32_le(data, pos + 20).ok_or_else(|| "不能读取 EPUB 的 ZIP 目录项".to_string())? as usize;
            let uncompressed_size =
                read_u32_le(data, pos + 24).ok_or_else(|| "不能读取 EPUB 的 ZIP 目录项".to_string())? as usize;
            let name_len =
                read_u16_le(data, pos + 28).ok_or_else(|| "不能读取 EPUB 的 ZIP 目录项".to_string())? as usize;
            let extra_len =
                read_u16_le(data, pos + 30).ok_or_else(|| "不能读取 EPUB 的 ZIP 目录项".to_string())? as usize;
            let comment_len =
                read_u16_le(data, pos + 32).ok_or_else(|| "不能读取 EPUB 的 ZIP 目录项".to_string())? as usize;
            let local_header_offset =
                read_u32_le(data, pos + 42).ok_or_else(|| "不能读取 EPUB 的 ZIP 目录项".to_string())? as usize;
            let name_start = pos + 46;
            let name_end = name_start
                .checked_add(name_len)
                .filter(|end| *end <= cd_end)
                .ok_or_else(|| "EPUB 的 ZIP 文件名越界".to_string())?;
            let next_pos = name_end
                .checked_add(extra_len)
                .and_then(|v| v.checked_add(comment_len))
                .filter(|v| *v <= cd_end)
                .ok_or_else(|| "EPUB 的 ZIP 目录项越界".to_string())?;
            let raw_name = String::from_utf8_lossy(&data[name_start..name_end]);
            let norm_name = normalize_zip_path(&raw_name);
            let idx = entries.len();
            entries.push(ZipEntryMeta {
                name: norm_name.clone(),
                compression_method,
                compressed_size,
                uncompressed_size,
                local_header_offset,
            });
            by_lower.entry(norm_name.to_ascii_lowercase()).or_insert(idx);
            by_exact.entry(norm_name).or_insert(idx);
            pos = next_pos;
        }
        Ok(Self { data, entries, by_exact, by_lower })
    }

    fn read_index(&self, idx: usize) -> Option<Vec<u8>> {
        let entry = self.entries.get(idx)?;
        if entry.uncompressed_size > MAX_ZIP_ENTRY_UNCOMPRESSED
            || entry.compressed_size > MAX_ZIP_ENTRY_UNCOMPRESSED
        {
            return None;
        }
        let off = entry.local_header_offset;
        if read_u32_le(self.data, off) != Some(0x0403_4b50) {
            return None;
        }
        let name_len = read_u16_le(self.data, off + 26)? as usize;
        let extra_len = read_u16_le(self.data, off + 28)? as usize;
        let data_start = off.checked_add(30)?.checked_add(name_len)?.checked_add(extra_len)?;
        let data_end = data_start.checked_add(entry.compressed_size)?;
        let slice = self.data.get(data_start..data_end)?;
        match entry.compression_method {
            0 => Some(slice.to_vec()),
            8 => {
                let mut decoder = flate2::read::DeflateDecoder::new(slice);
                let mut out = Vec::with_capacity(entry.uncompressed_size.min(1024 * 1024));
                // 同 Sip：解压到上限 + 1 字节，超了就当坏条目，不给 zip bomb 机会。
                let mut limited = decoder.by_ref().take((MAX_ZIP_ENTRY_UNCOMPRESSED + 1) as u64);
                limited.read_to_end(&mut out).ok()?;
                if out.len() > MAX_ZIP_ENTRY_UNCOMPRESSED {
                    return None;
                }
                Some(out)
            }
            _ => None,
        }
    }

    fn read_entry(&self, path: &str) -> Option<Vec<u8>> {
        let norm = normalize_zip_path(path);
        if let Some(&idx) = self.by_exact.get(&norm) {
            return self.read_index(idx);
        }
        let idx = self.by_lower.get(&norm.to_ascii_lowercase())?;
        self.read_index(*idx)
    }
}

/* ── EPUB 元数据、封面与章节（改编 Sip book_extract.rs:222-608） ── */

#[derive(Debug, Default)]
struct EmbeddedBookMeta {
    title: Option<String>,
    author: Option<String>,
    language: Option<String>,
    publisher: Option<String>,
    description: Option<String>,
    cover_bytes: Option<Vec<u8>>,
    cover_ext: Option<&'static str>,
}

#[derive(Debug)]
struct ParsedEpub {
    meta: EmbeddedBookMeta,
    chapters: Vec<BookChapter>,
}

/// 魔数识别栅格图片；同 Sip `book_extract.rs:222-237 detect_raster_image_ext`。
fn detect_raster_image_ext(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() < MIN_COVER_BYTES {
        return None;
    }
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        Some("png")
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("jpg")
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("webp")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("gif")
    } else {
        None
    }
}

fn is_raster_image_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".jpg")
        || lower.ends_with(".jpeg")
        || lower.ends_with(".png")
        || lower.ends_with(".webp")
        || lower.ends_with(".gif")
}

fn is_raster_media_type(media_type: &str) -> bool {
    matches!(
        media_type.trim().to_ascii_lowercase().as_str(),
        "image/jpeg" | "image/jpg" | "image/png" | "image/webp" | "image/gif"
    )
}

fn is_xhtml_item(item: &OpfItem) -> bool {
    let mt = item.media_type.to_ascii_lowercase();
    if mt == "application/xhtml+xml" || mt == "text/html" {
        return true;
    }
    let href = item.href.to_ascii_lowercase();
    href.ends_with(".xhtml") || href.ends_with(".html") || href.ends_with(".htm")
}

/// 去简单 HTML 标签并折叠空白（同 Sip `book_extract.rs:256-279 strip_simple_html`）。
fn strip_simple_html(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut in_tag = false;
    for ch in raw.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => {
                in_tag = false;
                out.push(' ');
            }
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn contains_cjk(s: &str) -> bool {
    s.chars()
        .any(|c| ('\u{4e00}'..='\u{9fff}').contains(&c) || ('\u{3400}'..='\u{4dbf}').contains(&c))
}

/// 从封面 XHTML 里找第一张 `<img src>` / SVG `<image href>`；同 Sip `book_extract.rs:286-323`。
fn find_img_href_in_xhtml(xhtml: &str) -> Option<String> {
    if let Ok(doc) = roxmltree::Document::parse(xhtml) {
        for node in doc.descendants().filter(|n| n.is_element()) {
            let tag = node.tag_name().name();
            if tag.eq_ignore_ascii_case("img") {
                if let Some(src) = node.attribute("src").filter(|s| !s.trim().is_empty()) {
                    return Some(src.trim().to_string());
                }
            } else if tag.eq_ignore_ascii_case("image") {
                for attr in node.attributes() {
                    if attr.name().eq_ignore_ascii_case("href") && !attr.value().trim().is_empty() {
                        return Some(attr.value().trim().to_string());
                    }
                }
            }
        }
    }
    let lower = xhtml.to_ascii_lowercase();
    for needle in ["src=\"", "src='", "href=\"", "href='"] {
        let mut start = 0;
        while let Some(pos) = lower[start..].find(needle) {
            let quote = needle.as_bytes()[needle.len() - 1] as char;
            let val_start = start + pos + needle.len();
            if let Some(end_rel) = xhtml[val_start..].find(quote) {
                let candidate = xhtml[val_start..val_start + end_rel].trim();
                if is_raster_image_name(candidate) {
                    return Some(candidate.to_string());
                }
                start = val_start + end_rel + 1;
            } else {
                break;
            }
        }
    }
    None
}

#[derive(Clone, Debug)]
struct OpfItem {
    id: String,
    href: String,
    media_type: String,
    properties: String,
}

fn node_text_trimmed(node: roxmltree::Node<'_, '_>) -> String {
    let mut out = String::new();
    for d in node.descendants() {
        if d.is_text() {
            if let Some(text) = d.text() {
                out.push_str(text);
            }
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// 章节标题：XHTML 里第一个 h1 / h2 / h3 的文字（对应 Sip book-engine.js 取标题的做法）。
fn xhtml_heading(xhtml: &str) -> Option<String> {
    let doc = roxmltree::Document::parse(xhtml).ok()?;
    for node in doc.descendants().filter(|n| n.is_element()) {
        let tag = node.tag_name().name();
        if ["h1", "h2", "h3"].iter().any(|h| tag.eq_ignore_ascii_case(h)) {
            let text = node_text_trimmed(node);
            if !text.is_empty() {
                return Some(text);
            }
        }
    }
    None
}

/// EPUB XHTML / 任意 HTML 片段 → Markdown（`htmd`，与 reader.rs:352-357 同口径；
/// 跳过 script / style / noscript / svg / iframe / form / button / img）。
fn html_to_markdown(html: &str) -> String {
    static CONVERTER: LazyLock<htmd::HtmlToMarkdown> = LazyLock::new(|| {
        htmd::HtmlToMarkdown::builder()
            .options(htmd::options::Options::default())
            .skip_tags(vec!["script", "style", "noscript", "svg", "iframe", "form", "button", "img"])
            .build()
    });
    let markdown = CONVERTER.convert(html).unwrap_or_default();
    tidy_markdown(&markdown)
}

/// 连续 3 个以上换行压成 2 个，保留代码块内容；同 `reader.rs:362-385 tidy_markdown`。
fn tidy_markdown(markdown: &str) -> String {
    let mut out = String::new();
    let mut blank_run = 0usize;
    let mut in_fence = false;
    for line in markdown.replace("\r\n", "\n").replace('\r', "\n").lines() {
        let trimmed = line.trim_end();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            in_fence = !in_fence;
        }
        if !in_fence && trimmed.trim().is_empty() {
            blank_run += 1;
            if blank_run > 2 {
                continue;
            }
            out.push('\n');
            continue;
        }
        blank_run = 0;
        out.push_str(trimmed);
        out.push('\n');
    }
    out.trim().to_string()
}

fn try_load_cover(zip: &MiniZip<'_>, path: &str, meta: &mut EmbeddedBookMeta) -> bool {
    if let Some(bytes) = zip.read_entry(path) {
        if let Some(ext) = detect_raster_image_ext(&bytes) {
            meta.cover_bytes = Some(bytes);
            meta.cover_ext = Some(ext);
            return true;
        }
    }
    false
}

/// 兜底封面：存档里任意名字含 `cover` 的栅格图，按路径长度短的优先；同 Sip `book_extract.rs:589-608`。
fn try_fallback_cover_in_zip(zip: &MiniZip<'_>, meta: &mut EmbeddedBookMeta) {
    let mut matches: Vec<&str> = zip
        .entries
        .iter()
        .map(|e| e.name.as_str())
        .filter(|name| {
            let file_name = name.rsplit('/').next().unwrap_or(name).to_ascii_lowercase();
            !name.starts_with("__MACOSX/")
                && !file_name.starts_with('.')
                && is_raster_image_name(&file_name)
                && (file_name.starts_with("cover.") || file_name.contains("cover"))
        })
        .collect();
    matches.sort_by_key(|n| n.len());
    for path in matches {
        if try_load_cover(zip, path, meta) {
            return;
        }
    }
}

/// 解析 EPUB：元数据 + 五级封面回退（Sip `book_extract.rs:334-576`）+ spine 章节。
fn parse_epub(bytes: &[u8]) -> Result<ParsedEpub, String> {
    let zip = MiniZip::parse(bytes)?;
    let mut meta = EmbeddedBookMeta::default();
    let mut chapters: Vec<BookChapter> = Vec::new();

    // 1. 通过 META-INF/container.xml 找 OPF，找不到就退到第一个 *.opf。
    let opf_path = zip
        .read_entry("META-INF/container.xml")
        .and_then(|raw| String::from_utf8(raw).ok())
        .and_then(|xml| {
            let doc = roxmltree::Document::parse(&xml).ok()?;
            doc.descendants()
                .find(|n| n.is_element() && n.tag_name().name().eq_ignore_ascii_case("rootfile"))
                .and_then(|n| n.attribute("full-path"))
                .map(normalize_zip_path)
        })
        .or_else(|| {
            zip.entries
                .iter()
                .find(|e| e.name.to_ascii_lowercase().ends_with(".opf"))
                .map(|e| e.name.clone())
        });

    let opf_path = match opf_path {
        Some(p) => p,
        None => {
            try_fallback_cover_in_zip(&zip, &mut meta);
            return Ok(ParsedEpub { meta, chapters });
        }
    };
    let Some(opf_bytes) = zip.read_entry(&opf_path) else {
        try_fallback_cover_in_zip(&zip, &mut meta);
        return Ok(ParsedEpub { meta, chapters });
    };
    let opf_xml = String::from_utf8_lossy(&opf_bytes).into_owned();
    let Ok(doc) = roxmltree::Document::parse(&opf_xml) else {
        try_fallback_cover_in_zip(&zip, &mut meta);
        return Ok(ParsedEpub { meta, chapters });
    };

    // 2. <metadata>：title / creator / language / publisher / description / meta name=cover。
    let mut creators: Vec<String> = Vec::new();
    let mut meta_cover_id: Option<String> = None;
    if let Some(metadata_node) = doc
        .descendants()
        .find(|n| n.is_element() && n.tag_name().name().eq_ignore_ascii_case("metadata"))
    {
        for child in metadata_node.children().filter(|n| n.is_element()) {
            let name = child.tag_name().name();
            if name.eq_ignore_ascii_case("title") {
                if meta.title.is_none() {
                    let text = node_text_trimmed(child);
                    if !text.is_empty() {
                        meta.title = Some(text);
                    }
                }
            } else if name.eq_ignore_ascii_case("creator") {
                let text = node_text_trimmed(child);
                if !text.is_empty() && !creators.iter().any(|x| x == &text) {
                    creators.push(text);
                }
            } else if name.eq_ignore_ascii_case("language") {
                if meta.language.is_none() {
                    let text = node_text_trimmed(child);
                    if !text.is_empty() {
                        meta.language = Some(text);
                    }
                }
            } else if name.eq_ignore_ascii_case("publisher") {
                if meta.publisher.is_none() {
                    let text = node_text_trimmed(child);
                    if !text.is_empty() {
                        meta.publisher = Some(text);
                    }
                }
            } else if name.eq_ignore_ascii_case("description") {
                if meta.description.is_none() {
                    let text = strip_simple_html(&node_text_trimmed(child));
                    if !text.is_empty() {
                        meta.description = Some(text.chars().take(360).collect());
                    }
                }
            } else if name.eq_ignore_ascii_case("meta")
                && child
                    .attribute("name")
                    .is_some_and(|v| v.eq_ignore_ascii_case("cover"))
            {
                if let Some(content) = child.attribute("content").map(str::trim).filter(|s| !s.is_empty()) {
                    meta_cover_id = Some(content.to_string());
                }
            }
        }
    }
    if !creators.is_empty() {
        // 同 Sip book_extract.rs:428-435：创作者含 CJK 用顿号，否则用逗号空格。
        let sep = if creators.iter().any(|c| contains_cjk(c)) { "、" } else { ", " };
        meta.author = Some(creators.join(sep));
    }

    // 3. <manifest>
    let mut manifest: Vec<OpfItem> = Vec::new();
    if let Some(manifest_node) = doc
        .descendants()
        .find(|n| n.is_element() && n.tag_name().name().eq_ignore_ascii_case("manifest"))
    {
        for item in manifest_node
            .children()
            .filter(|n| n.is_element() && n.tag_name().name().eq_ignore_ascii_case("item"))
        {
            let id = item.attribute("id").unwrap_or("").trim().to_string();
            let href = item.attribute("href").unwrap_or("").trim().to_string();
            let media_type = item.attribute("media-type").unwrap_or("").trim().to_string();
            let properties = item.attribute("properties").unwrap_or("").trim().to_string();
            if !href.is_empty() {
                manifest.push(OpfItem { id, href, media_type, properties });
            }
        }
    }

    // 4. 封面五级回退（同 Sip book_extract.rs:462-574 的顺序）：
    //    EPUB 3 properties="cover-image" → meta name="cover" → id/href 含 cover →
    //    guide cover / spine 首项 cover|titlepage 的 XHTML 内 <img> → 任意 cover.* 图。
    let mut image_candidates: Vec<String> = Vec::new();
    let mut xhtml_candidates: Vec<String> = Vec::new();
    for item in &manifest {
        if item
            .properties
            .split_whitespace()
            .any(|p| p.eq_ignore_ascii_case("cover-image"))
        {
            image_candidates.push(resolve_relative_zip_path(&opf_path, &item.href));
        }
    }
    if let Some(cover_ref) = &meta_cover_id {
        if let Some(item) = manifest.iter().find(|i| i.id == *cover_ref || i.href == *cover_ref) {
            let resolved = resolve_relative_zip_path(&opf_path, &item.href);
            if is_raster_media_type(&item.media_type) || is_raster_image_name(&item.href) {
                image_candidates.push(resolved);
            } else {
                xhtml_candidates.push(resolved);
            }
        } else if is_raster_image_name(cover_ref) {
            image_candidates.push(resolve_relative_zip_path(&opf_path, cover_ref));
        }
    }
    for item in &manifest {
        let is_img = is_raster_media_type(&item.media_type) || is_raster_image_name(&item.href);
        if is_img
            && (item.id.to_ascii_lowercase().contains("cover")
                || item.href.to_ascii_lowercase().contains("cover"))
        {
            image_candidates.push(resolve_relative_zip_path(&opf_path, &item.href));
        }
    }
    if let Some(guide) = doc
        .descendants()
        .find(|n| n.is_element() && n.tag_name().name().eq_ignore_ascii_case("guide"))
    {
        for reference in guide
            .children()
            .filter(|n| n.is_element() && n.tag_name().name().eq_ignore_ascii_case("reference"))
        {
            if reference.attribute("type").is_some_and(|t| t.eq_ignore_ascii_case("cover")) {
                if let Some(href) = reference.attribute("href") {
                    let resolved = resolve_relative_zip_path(&opf_path, href);
                    if is_raster_image_name(&resolved) {
                        image_candidates.push(resolved);
                    } else {
                        xhtml_candidates.push(resolved);
                    }
                }
            }
        }
    }
    let spine_node = doc
        .descendants()
        .find(|n| n.is_element() && n.tag_name().name().eq_ignore_ascii_case("spine"));
    let mut spine_ids: Vec<String> = Vec::new();
    if let Some(spine) = spine_node {
        for itemref in spine
            .children()
            .filter(|n| n.is_element() && n.tag_name().name().eq_ignore_ascii_case("itemref"))
        {
            if let Some(idref) = itemref.attribute("idref") {
                spine_ids.push(idref.to_string());
            }
        }
    }
    if let Some(first_id) = spine_ids.first() {
        if let Some(item) = manifest.iter().find(|i| i.id == *first_id) {
            let lower_id = item.id.to_ascii_lowercase();
            let lower_href = item.href.to_ascii_lowercase();
            if lower_id.contains("cover")
                || lower_href.contains("cover")
                || lower_id.contains("titlepage")
                || lower_href.contains("titlepage")
            {
                xhtml_candidates.push(resolve_relative_zip_path(&opf_path, &item.href));
            }
        }
    }
    for path in image_candidates {
        if try_load_cover(&zip, &path, &mut meta) {
            break;
        }
    }
    if meta.cover_bytes.is_none() {
        for xhtml_path in xhtml_candidates {
            if let Some(raw) = zip.read_entry(&xhtml_path) {
                let text = String::from_utf8_lossy(&raw);
                if let Some(img_href) = find_img_href_in_xhtml(&text) {
                    let img_path = resolve_relative_zip_path(&xhtml_path, &img_href);
                    if try_load_cover(&zip, &img_path, &mut meta) {
                        break;
                    }
                }
            }
        }
    }
    if meta.cover_bytes.is_none() {
        try_fallback_cover_in_zip(&zip, &mut meta);
    }

    // 5. spine 顺序 → 章节；每个 XHTML 经 htmd 转 Markdown，空正文（封面页 / 导航页）跳过。
    let ordered: Vec<&OpfItem> = spine_ids
        .iter()
        .filter_map(|id| manifest.iter().find(|item| item.id == *id))
        .collect();
    let items: Vec<&OpfItem> = if ordered.is_empty() {
        manifest.iter().filter(|item| is_xhtml_item(item)).collect()
    } else {
        ordered
    };
    for item in items {
        if !is_xhtml_item(item) {
            continue;
        }
        let path = resolve_relative_zip_path(&opf_path, &item.href);
        let Some(raw) = zip.read_entry(&path) else {
            continue;
        };
        let xhtml = String::from_utf8_lossy(&raw).into_owned();
        let markdown = html_to_markdown(&xhtml);
        if markdown.trim().is_empty() {
            continue;
        }
        let title = xhtml_heading(&xhtml).unwrap_or_else(|| format!("第 {} 章", chapters.len() + 1));
        chapters.push(BookChapter { index: chapters.len(), title, markdown });
    }

    Ok(ParsedEpub { meta, chapters })
}

/* ── TXT：编码识别与章节切分 ──────────────────────────────── */

/// 解码 TXT：BOM（encoding_rs 的 for_bom）优先 → 合法 UTF-8 → GB18030（GBK 的超集）。
fn decode_text_bytes(bytes: &[u8]) -> String {
    if let Some((enc, bom_len)) = Encoding::for_bom(bytes) {
        let (text, _) = enc.decode_without_bom_handling(&bytes[bom_len..]);
        return text.into_owned();
    }
    if let Ok(text) = std::str::from_utf8(bytes) {
        return text.to_string();
    }
    let (text, _, _) = encoding_rs::GB18030.decode(bytes);
    text.into_owned()
}

/// TXT 章节名正则：直接照搬 Sip `assets/book-engine/book-engine.js` 的 `jBe`
/// （`第…章/回/卷/部/篇`、`chapter|part|book …`、`序章|序言|前言|楔子|尾声|后记`，
/// 以及「标题行不超过 48 个字符」的长度门槛）。
static TXT_CHAPTER_HEADING: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(?:第[零〇一二三四五六七八九十百千万两\d]+[章回卷部节篇](?:\s.*|[^\s]{0,35})|(?:chapter|part|book)\s+(?:\d+|[ivxlcdm]+)\b.*|序章|序言|前言|楔子|尾声|后记)$").expect("TXT 章节正则")
});

/// TXT 正文行 → Markdown：空行分段、段内换行保留为硬换行（`  \n`，对应 Sip 的 `<br/>`）。
fn txt_lines_to_markdown(lines: &[&str]) -> String {
    let mut blocks: Vec<Vec<&str>> = Vec::new();
    let mut cur: Vec<&str> = Vec::new();
    for line in lines {
        if line.trim().is_empty() {
            if !cur.is_empty() {
                blocks.push(std::mem::take(&mut cur));
            }
        } else {
            cur.push(line.trim_end());
        }
    }
    if !cur.is_empty() {
        blocks.push(cur);
    }
    blocks
        .into_iter()
        .map(|block| block.join("  \n"))
        .collect::<Vec<_>>()
        .join("\n\n")
        .trim()
        .to_string()
}

fn flush_txt_chapter(title: &str, body: &mut Vec<String>, chapters: &mut Vec<BookChapter>) {
    let refs: Vec<&str> = body.iter().map(String::as_str).collect();
    let markdown = txt_lines_to_markdown(&refs);
    if !markdown.is_empty() {
        chapters.push(BookChapter {
            index: chapters.len(),
            title: title.trim().to_string(),
            markdown,
        });
    }
    body.clear();
}

/// 切分 TXT 章节（Sip book-engine 的 `if (r==="txt")` 分支 Rust 版）：逐行扫标题，正文归当前章；
/// 第一个标题前的正文自成首章（标题用书名），没有标题则整本一章。
fn split_txt_chapters(text: &str, fallback_title: &str) -> Vec<BookChapter> {
    let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
    let mut chapters: Vec<BookChapter> = Vec::new();
    let mut current_title = fallback_title.to_string();
    let mut body: Vec<String> = Vec::new();
    for line in normalized.lines() {
        let trimmed = line.trim();
        if !trimmed.is_empty() && trimmed.chars().count() <= 48 && TXT_CHAPTER_HEADING.is_match(trimmed) {
            flush_txt_chapter(&current_title, &mut body, &mut chapters);
            current_title = trimmed.to_string();
        } else {
            body.push(line.to_string());
        }
    }
    flush_txt_chapter(&current_title, &mut body, &mut chapters);
    if chapters.is_empty() {
        chapters.push(BookChapter {
            index: 0,
            title: fallback_title.to_string(),
            markdown: String::new(),
        });
    }
    chapters
}

/* ── 格式识别（Sip book_import.rs:54-72 detect_book_format_from_bytes 与 :133-145） ── */

fn detect_book_format(path: &Path, bytes: &[u8]) -> Result<&'static str, String> {
    if bytes.len() >= 5 && bytes.starts_with(b"%PDF-") {
        return Ok("pdf");
    }
    let zip_magic = bytes.len() >= 4 && bytes.starts_with(b"PK\x03\x04");
    let ext = extension_of(path);
    if zip_magic {
        let head_len = bytes.len().min(4096);
        let head = &bytes[..head_len];
        let marker = head.windows(20).any(|w| w == b"application/epub+zip")
            || head.windows(22).any(|w| w == b"META-INF/container.xml");
        if ext == "epub" || marker {
            return Ok("epub");
        }
    }
    match ext.as_str() {
        "txt" => Ok("txt"),
        "pdf" => Err("不是有效的 PDF 文件（缺少 %PDF- 文件头）".to_string()),
        "epub" => Err("不是有效的 EPUB 文件（不是 ZIP 压缩包）".to_string()),
        "" => Err("不支持的文件类型：仅支持 EPUB / TXT / PDF".to_string()),
        other => Err(format!("不支持的文件类型 .{other}：仅支持 EPUB / TXT / PDF")),
    }
}

/* ── 导入与读写（命令实现，单测直接调这些同步函数） ────────── */

fn import_book(vault: &str, path: &str) -> Result<BookImportResult, String> {
    let source_path = Path::new(path);
    let meta = fs::metadata(source_path).map_err(|e| format!("读不到文件 {path}：{e}"))?;
    if !meta.is_file() {
        return Err("请选择一本电子书文件（EPUB / TXT / PDF）".to_string());
    }
    if meta.len() == 0 {
        return Err("文件为空，请确认文件完整".to_string());
    }
    if meta.len() > MAX_BOOK_BYTES {
        return Err(format!("文件太大（{} MB），单本电子书上限 200 MB", meta.len() / (1024 * 1024)));
    }
    let bytes = fs::read(source_path).map_err(|e| format!("读取文件失败：{e}"))?;
    let format = detect_book_format(source_path, &bytes)?;
    let raw_stem = file_stem(source_path);
    let file_name = source_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("未命名书籍")
        .to_string();
    let hash = sha256_hex(&bytes);
    let book_id = format!("book-{}", &hash[..16]);

    // EPUB 导入时解析元数据与封面；解析失败直接报错（不留下半成品条目）。
    let mut clean_title = raw_stem.clone();
    let mut clean_author = String::new();
    let mut language = String::new();
    let mut publisher = String::new();
    let mut description = String::new();
    let mut cover_bytes: Option<Vec<u8>> = None;
    let mut cover_ext: Option<&'static str> = None;
    if format == "epub" {
        let parsed = parse_epub(&bytes)?;
        if let Some(t) = parsed.meta.title.filter(|s| !s.trim().is_empty()) {
            clean_title = t.trim().to_string();
        }
        clean_author = parsed.meta.author.unwrap_or_default();
        language = parsed.meta.language.unwrap_or_default();
        publisher = parsed.meta.publisher.unwrap_or_default();
        description = parsed.meta.description.unwrap_or_default();
        cover_bytes = parsed.meta.cover_bytes;
        cover_ext = parsed.meta.cover_ext;
    } else if format == "txt" {
        // 先解码一遍：GB18030 等非 UTF-8 文本也能收；解码后全空则拒收。
        let text = decode_text_bytes(&bytes);
        if text.trim().is_empty() {
            return Err("TXT 文件没有可读文字（编码无法识别或内容为空）".to_string());
        }
    }

    let _guard = BOOKS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut state = read_state(vault);

    // 按内容 SHA-256 去重（同 Sip book_import.rs:459-470 persist）：同内容只留一条，
    // 重复导入不新建条目、不丢阅读进度与高亮；只补回缺失的库内副本。
    if let Some(pos) = state.books.iter().position(|b| b.file_hash == hash) {
        let dir = books_dir(vault);
        let expected_file = dir.join(format!("{book_id}.{format}"));
        let mut updated = false;
        if !Path::new(&state.books[pos].file_path).is_file() {
            fs::create_dir_all(&dir).map_err(|e| format!("无法创建书库目录：{e}"))?;
            fs::write(&expected_file, &bytes).map_err(|e| format!("保存电子书失败：{e}"))?;
            state.books[pos].file_path = expected_file.to_string_lossy().into_owned();
            updated = true;
        }
        if let Some(existing_cover) = state.books[pos].cover_path.clone() {
            if !Path::new(&existing_cover).is_file() {
                if let (Some(cb), Some(ext)) = (cover_bytes.as_deref(), cover_ext) {
                    fs::create_dir_all(&dir).map_err(|e| format!("无法创建书库目录：{e}"))?;
                    let cover_path = dir.join(format!("{book_id}-cover.{ext}"));
                    fs::write(&cover_path, cb).map_err(|e| format!("保存封面失败：{e}"))?;
                    state.books[pos].cover_path = Some(cover_path.to_string_lossy().into_owned());
                    updated = true;
                }
            }
        }
        if updated {
            write_state(vault, &state)?;
        }
        return Ok(BookImportResult {
            added: false,
            duplicate: true,
            book: state.books[pos].clone(),
            state: hydrate(state),
        });
    }

    let dir = books_dir(vault);
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建书库目录：{e}"))?;
    let stored_path = dir.join(format!("{book_id}.{format}"));
    fs::write(&stored_path, &bytes).map_err(|e| format!("保存电子书失败：{e}"))?;

    let mut cover_path: Option<String> = None;
    if let (Some(cb), Some(ext)) = (cover_bytes.as_deref(), cover_ext) {
        let cover_file = dir.join(format!("{book_id}-cover.{ext}"));
        match fs::write(&cover_file, cb) {
            Ok(()) => cover_path = Some(cover_file.to_string_lossy().into_owned()),
            Err(_) => {
                // 封面写失败不挡导入：书仍可读，只是没有封面。
                let _ = fs::remove_file(&cover_file);
            }
        }
    }

    let now = now_ms();
    let book = BookItem {
        id: book_id.clone(),
        file_path: stored_path.to_string_lossy().into_owned(),
        file_name,
        format: format.to_string(),
        file_size: bytes.len() as i64,
        file_hash: hash,
        title: clean_title,
        author: clean_author,
        language,
        publisher,
        description,
        cover_path,
        status: "unread".to_string(),
        progress_fraction: 0.0,
        last_cfi: String::new(),
        last_page: 1,
        total_pages: 0,
        current_chapter: String::new(),
        reading_seconds: 0,
        highlight_count: 0,
        added_at: now,
        last_read_at: 0,
    };
    state.books.push(book.clone());
    if let Err(e) = write_state(vault, &state) {
        let _ = fs::remove_file(&stored_path);
        if let Some(cover) = &book.cover_path {
            let _ = fs::remove_file(cover);
        }
        return Err(e);
    }
    Ok(BookImportResult { added: true, duplicate: false, book, state: hydrate(state) })
}

fn state_inner(vault: &str) -> BooksState {
    hydrate(read_state(vault))
}

fn open_book(vault: &str, book_id: &str) -> Result<BookContent, String> {
    let state = read_state(vault);
    let book = state
        .books
        .into_iter()
        .find(|b| b.id == book_id)
        .ok_or_else(|| "书架上找不到这本书".to_string())?;
    let bytes = fs::read(&book.file_path).map_err(|e| format!("读取电子书文件失败：{e}"))?;
    let chapters = match book.format.as_str() {
        "epub" => parse_epub(&bytes)?.chapters,
        "txt" => {
            let text = decode_text_bytes(&bytes);
            split_txt_chapters(&text, &file_stem(Path::new(&book.file_path)))
        }
        "pdf" => Vec::new(),
        other => return Err(format!("不支持的电子书格式：{other}")),
    };
    Ok(BookContent { book, chapters })
}

#[allow(clippy::too_many_arguments)]
fn progress_inner(
    vault: &str,
    book_id: &str,
    fraction: f64,
    location: Option<String>,
    chapter: Option<String>,
    status: Option<String>,
    page: Option<i64>,
    total_pages: Option<i64>,
    reading_seconds_delta: Option<i64>,
) -> Result<BooksState, String> {
    if !fraction.is_finite() {
        return Err("阅读进度必须是 0–1 之间的数字".to_string());
    }
    let fraction = fraction.clamp(0.0, 1.0);
    if let Some(s) = status.as_deref() {
        if !matches!(s, "unread" | "reading" | "finished") {
            return Err("阅读状态只能是 unread / reading / finished".to_string());
        }
    }
    let _guard = BOOKS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut state = read_state(vault);
    let book = state
        .books
        .iter_mut()
        .find(|b| b.id == book_id)
        .ok_or_else(|| "书架上找不到这本书".to_string())?;
    book.progress_fraction = fraction;
    book.last_read_at = now_ms();
    if let Some(loc) = location.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        book.last_cfi = loc;
    }
    if let Some(ch) = chapter.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        book.current_chapter = ch;
    }
    if let Some(p) = page.map(|p| p.max(0)) {
        book.last_page = p;
    }
    if let Some(tp) = total_pages.filter(|tp| *tp > 0) {
        book.total_pages = tp;
    }
    if let Some(delta) = reading_seconds_delta.filter(|d| *d > 0) {
        book.reading_seconds = book.reading_seconds.saturating_add(delta);
    }
    let next_status = match status.as_deref() {
        Some(s) => s.to_string(),
        None if fraction >= 0.999 => "finished".to_string(),
        None if fraction > 0.0 || book.status == "reading" || book.status == "finished" => "reading".to_string(),
        None => book.status.clone(),
    };
    book.status = next_status;
    write_state(vault, &state)?;
    Ok(hydrate(state))
}

fn add_highlight_inner(
    vault: &str,
    book_id: &str,
    page: i64,
    text: &str,
    color: &str,
    rects: &[HighlightRect],
) -> Result<BooksState, String> {
    if page < 0 {
        return Err("高亮页码不能为负数".to_string());
    }
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if text.is_empty() {
        return Err("高亮文字不能为空".to_string());
    }
    let color_norm = color.trim().to_ascii_lowercase();
    if !HIGHLIGHT_COLORS.contains(&color_norm.as_str()) {
        return Err(format!(
            "高亮颜色无效：{color}（可选 yellow / red / blue / green / purple）"
        ));
    }
    if rects.len() > MAX_HIGHLIGHT_RECTS {
        return Err(format!("一次高亮最多 {MAX_HIGHLIGHT_RECTS} 个选区矩形"));
    }
    if rects.is_empty() {
        return Err("高亮选区至少要有一个矩形".to_string());
    }
    let mut clean_rects: Vec<HighlightRect> = Vec::with_capacity(rects.len());
    for rect in rects {
        if ![rect.x, rect.y, rect.width, rect.height].iter().all(|v| v.is_finite()) {
            return Err("高亮选区坐标必须是有限数字".to_string());
        }
        let x = rect.x.clamp(0.0, 1.0);
        let y = rect.y.clamp(0.0, 1.0);
        let width = rect.width.clamp(0.0, 1.0);
        let height = rect.height.clamp(0.0, 1.0);
        if width <= 0.0 || height <= 0.0 {
            return Err("高亮选区矩形宽高必须大于 0".to_string());
        }
        clean_rects.push(HighlightRect { x, y, width, height });
    }
    let _guard = BOOKS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut state = read_state(vault);
    if !state.books.iter().any(|b| b.id == book_id) {
        return Err("书架上找不到这本书".to_string());
    }
    let seq = HIGHLIGHT_SEQ.fetch_add(1, Ordering::SeqCst);
    let now = now_ms();
    let highlight = BookHighlight {
        id: format!("hl-{now}-{seq}"),
        book_id: book_id.to_string(),
        page,
        text,
        color: color_norm,
        rects: clean_rects,
        created_at: now,
    };
    state.highlights.push(highlight);
    write_state(vault, &state)?;
    Ok(hydrate(state))
}

fn remove_highlight_inner(vault: &str, book_id: &str, highlight_id: &str) -> Result<BooksState, String> {
    let _guard = BOOKS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut state = read_state(vault);
    let before = state.highlights.len();
    state.highlights.retain(|h| !(h.book_id == book_id && h.id == highlight_id));
    if state.highlights.len() == before {
        return Err("找不到这条高亮".to_string());
    }
    write_state(vault, &state)?;
    Ok(hydrate(state))
}

fn delete_book_inner(vault: &str, book_id: &str) -> Result<BooksState, String> {
    let _guard = BOOKS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut state = read_state(vault);
    let pos = state
        .books
        .iter()
        .position(|b| b.id == book_id)
        .ok_or_else(|| "书架上找不到这本书".to_string())?;
    let removed = state.books.remove(pos);
    state.highlights.retain(|h| h.book_id != book_id);
    write_state(vault, &state)?;
    let _ = fs::remove_file(&removed.file_path);
    if let Some(cover) = &removed.cover_path {
        let _ = fs::remove_file(cover);
    }
    Ok(hydrate(state))
}

/* ── Tauri 命令（全部 async 包装同步实现，避免解析 EPUB 时堵住主线程） ── */

#[tauri::command]
pub async fn books_state(vault: String) -> Result<BooksState, String> {
    Ok(state_inner(&vault))
}

#[tauri::command]
pub async fn books_import(vault: String, path: String) -> Result<BookImportResult, String> {
    import_book(&vault, &path)
}

#[tauri::command]
pub async fn books_open(vault: String, book_id: String) -> Result<BookContent, String> {
    open_book(&vault, &book_id)
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn books_progress(
    vault: String,
    book_id: String,
    fraction: f64,
    location: Option<String>,
    chapter: Option<String>,
    status: Option<String>,
    page: Option<i64>,
    total_pages: Option<i64>,
    reading_seconds_delta: Option<i64>,
) -> Result<BooksState, String> {
    progress_inner(
        &vault,
        &book_id,
        fraction,
        location,
        chapter,
        status,
        page,
        total_pages,
        reading_seconds_delta,
    )
}

#[tauri::command]
pub async fn books_add_highlight(
    vault: String,
    book_id: String,
    page: i64,
    text: String,
    color: String,
    rects: Vec<HighlightRect>,
) -> Result<BooksState, String> {
    add_highlight_inner(&vault, &book_id, page, &text, &color, &rects)
}

#[tauri::command]
pub async fn books_remove_highlight(
    vault: String,
    book_id: String,
    highlight_id: String,
) -> Result<BooksState, String> {
    remove_highlight_inner(&vault, &book_id, &highlight_id)
}

#[tauri::command]
pub async fn books_delete(vault: String, book_id: String) -> Result<BooksState, String> {
    delete_book_inner(&vault, &book_id)
}

/* ── 单测 ─────────────────────────────────────────────── */

#[cfg(test)]
mod tests {
    use super::*;

    fn unique_temp_dir(tag: &str) -> PathBuf {
        let seq = HIGHLIGHT_SEQ.fetch_add(1, Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!(
            "kn-books-test-{}-{}-{}-{}",
            std::process::id(),
            now_ms(),
            tag,
            seq
        ));
        fs::create_dir_all(&dir).expect("建临时库目录");
        dir
    }

    fn push_u16(buf: &mut Vec<u8>, v: u16) {
        buf.extend_from_slice(&v.to_le_bytes());
    }

    fn push_u32(buf: &mut Vec<u8>, v: u32) {
        buf.extend_from_slice(&v.to_le_bytes());
    }

    /// 测试用 ZIP 构造器（stored 或 raw deflate；不写 CRC，read_index 不校 CRC）。
    fn build_zip(entries: &[(&str, &[u8], bool)]) -> Vec<u8> {
        let mut out: Vec<u8> = Vec::new();
        let mut central: Vec<u8> = Vec::new();
        for (name, data, deflate) in entries {
            let (method, payload): (u16, Vec<u8>) = if *deflate {
                use flate2::write::DeflateEncoder;
                use std::io::Write as _;
                let mut enc = DeflateEncoder::new(Vec::new(), flate2::Compression::default());
                enc.write_all(data).expect("压缩测试条目");
                (8, enc.finish().expect("结束压缩"))
            } else {
                (0, data.to_vec())
            };
            let name_bytes = name.as_bytes();
            let offset = out.len() as u32;
            out.extend_from_slice(b"PK\x03\x04");
            push_u16(&mut out, 20);
            push_u16(&mut out, 0);
            push_u16(&mut out, method);
            push_u16(&mut out, 0);
            push_u16(&mut out, 0);
            push_u32(&mut out, 0);
            push_u32(&mut out, payload.len() as u32);
            push_u32(&mut out, data.len() as u32);
            push_u16(&mut out, name_bytes.len() as u16);
            push_u16(&mut out, 0);
            out.extend_from_slice(name_bytes);
            out.extend_from_slice(&payload);

            central.extend_from_slice(b"PK\x01\x02");
            push_u16(&mut central, 20);
            push_u16(&mut central, 20);
            push_u16(&mut central, 0);
            push_u16(&mut central, method);
            push_u16(&mut central, 0);
            push_u16(&mut central, 0);
            push_u32(&mut central, 0);
            push_u32(&mut central, payload.len() as u32);
            push_u32(&mut central, data.len() as u32);
            push_u16(&mut central, name_bytes.len() as u16);
            push_u16(&mut central, 0);
            push_u16(&mut central, 0);
            push_u16(&mut central, 0);
            push_u16(&mut central, 0);
            push_u32(&mut central, 0);
            push_u32(&mut central, offset);
            central.extend_from_slice(name_bytes);
        }
        let cd_offset = out.len() as u32;
        let cd_size = central.len() as u32;
        out.extend_from_slice(&central);
        out.extend_from_slice(b"PK\x05\x06");
        push_u16(&mut out, 0);
        push_u16(&mut out, 0);
        push_u16(&mut out, entries.len() as u16);
        push_u16(&mut out, entries.len() as u16);
        push_u32(&mut out, cd_size);
        push_u32(&mut out, cd_offset);
        push_u16(&mut out, 0);
        out
    }

    const CONTAINER_XML: &str = r#"<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>"#;

    fn png_bytes() -> Vec<u8> {
        let mut b = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
        b.extend(std::iter::repeat_n(0u8, 200));
        b
    }

    fn sample_opf(cover_item: &str, meta_cover: &str) -> String {
        format!(
            r#"<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>测试之书</dc:title>
    <dc:creator>张三</dc:creator>
    <dc:creator>李四</dc:creator>
    <dc:language>zh-CN</dc:language>
    <dc:publisher>KN 出版社</dc:publisher>
    <dc:description>&lt;p&gt;一段&lt;b&gt;简介&lt;/b&gt;。&lt;/p&gt;</dc:description>
    {meta_cover}
  </metadata>
  <manifest>
    {cover_item}
    <item id="c1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="c1"/>
    <itemref idref="c2"/>
  </spine>
</package>"#
        )
    }

    const CH1_XHTML: &str = r#"<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>第一章</title></head><body><h2>第一章 读书</h2><p>第一段正文。</p><p>第二段正文。</p></body></html>"#;

    const CH2_XHTML: &str = r#"<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>第二章</title></head><body><h1>第二章 远方</h1><p>结尾段落。</p></body></html>"#;

    fn sample_epub(cover_item: &str, meta_cover: &str, cover_entries: &[(&str, &[u8])]) -> Vec<u8> {
        let opf = sample_opf(cover_item, meta_cover);
        let mut entries: Vec<(&str, &[u8], bool)> = vec![
            ("mimetype", b"application/epub+zip", false),
            ("META-INF/container.xml", CONTAINER_XML.as_bytes(), false),
            ("OEBPS/content.opf", opf.as_bytes(), false),
            ("OEBPS/text/ch1.xhtml", CH1_XHTML.as_bytes(), true),
            ("OEBPS/text/ch2.xhtml", CH2_XHTML.as_bytes(), false),
        ];
        for (name, data) in cover_entries {
            entries.push((name, data, false));
        }
        build_zip(&entries)
    }

    #[test]
    fn sha256_matches_known_vectors() {
        assert_eq!(
            sha256_hex(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        // 超过一个块（56 字节以上）的输入也要对：hello world ×4 =
        assert_eq!(
            sha256_hex(b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"),
            "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
        );
    }

    #[test]
    fn decode_txt_handles_bom_utf8_and_gbk() {
        let utf8 = "第一章 读书\n正文 A";
        assert_eq!(decode_text_bytes(utf8.as_bytes()), utf8);

        let mut utf8_bom = vec![0xEF, 0xBB, 0xBF];
        utf8_bom.extend_from_slice(utf8.as_bytes());
        assert_eq!(decode_text_bytes(&utf8_bom), utf8);

        // encoding_rs 没有 UTF-16 编码器（encode 对 UTF-16 退回 UTF-8），所以手工写 UTF-16LE。
        let mut utf16 = vec![0xFF, 0xFE];
        for unit in utf8.encode_utf16() {
            utf16.extend_from_slice(&unit.to_le_bytes());
        }
        assert_eq!(decode_text_bytes(&utf16), utf8);

        let gbk = [0xB5, 0xDA, 0xD2, 0xBB, 0xD5, 0xC2, b' ', 0xCA, 0xE9];
        let decoded = decode_text_bytes(&gbk);
        assert!(decoded.contains("第一章"), "GBK 解码结果：{decoded:?}");
    }

    #[test]
    fn split_txt_chapters_matches_sip_heading_rules() {
        let text = "序幕之前的一段。\n\n第一章 读书\n\n第一段。\n第二行。\n\n第二段。\n\n第二章 远方\n\n结尾。\n\nChapter 3 Return\n\n英文章。\n";
        let chapters = split_txt_chapters(text, "小书");
        let titles: Vec<&str> = chapters.iter().map(|c| c.title.as_str()).collect();
        assert_eq!(titles, vec!["小书", "第一章 读书", "第二章 远方", "Chapter 3 Return"]);
        assert_eq!(chapters[0].index, 0);
        assert!(chapters[1].markdown.contains("第一段。  \n第二行。\n\n第二段。"));
        assert_eq!(chapters[3].markdown, "英文章。");

        // 没有任何标题时整本一章、标题用书名。
        let single = split_txt_chapters("只有正文。\n", "无章小书");
        assert_eq!(single.len(), 1);
        assert_eq!(single[0].title, "无章小书");
        assert_eq!(single[0].markdown, "只有正文。");

        // 标题行过长（>48 字）不当作标题。
        let long_heading = format!("第一章 {}\n\n正文。", "很长".repeat(30));
        let long = split_txt_chapters(&long_heading, "长标题");
        assert_eq!(long.len(), 1);
        assert_eq!(long[0].title, "长标题");
    }

    #[test]
    fn minizip_reads_stored_and_deflated_entries() {
        let data = build_zip(&[
            ("stored.txt", b"hello", false),
            ("Dir/Deflated.txt", b"deflated payload deflated payload", true),
        ]);
        let zip = MiniZip::parse(&data).expect("解析测试 ZIP");
        assert_eq!(zip.read_entry("stored.txt").as_deref(), Some(&b"hello"[..]));
        assert_eq!(
            zip.read_entry("dir/DEFLATED.txt").as_deref(),
            Some(&b"deflated payload deflated payload"[..])
        );
        assert_eq!(zip.read_entry("nope.txt"), None);
        assert!(MiniZip::parse(b"tiny").is_err());
    }

    #[test]
    fn normalize_and_relative_zip_paths() {
        assert_eq!(normalize_zip_path("OEBPS/text/../images/%E5%B0%81%E9%9D%A2.png"), "OEBPS/images/封面.png");
        assert_eq!(normalize_zip_path("text\\a.xhtml?v=1#frag"), "text/a.xhtml");
        assert_eq!(resolve_relative_zip_path("OEBPS/content.opf", "text/ch1.xhtml"), "OEBPS/text/ch1.xhtml");
        assert_eq!(resolve_relative_zip_path("OEBPS/content.opf", "../cover.png"), "cover.png");
        assert_eq!(resolve_relative_zip_path("OEBPS/content.opf", "/cover.png"), "cover.png");
    }

    #[test]
    fn parse_epub_extracts_metadata_cover_and_chapters() {
        let png = png_bytes();
        let epub = sample_epub(
            r#"<item id="cover" href="cover.png" media-type="image/png" properties="cover-image"/>"#,
            "",
            &[("OEBPS/cover.png", &png)],
        );
        let parsed = parse_epub(&epub).expect("解析样例 EPUB");
        assert_eq!(parsed.meta.title.as_deref(), Some("测试之书"));
        assert_eq!(parsed.meta.author.as_deref(), Some("张三、李四"));
        assert_eq!(parsed.meta.language.as_deref(), Some("zh-CN"));
        assert_eq!(parsed.meta.publisher.as_deref(), Some("KN 出版社"));
        // 同 Sip strip_simple_html（book_extract.rs:256-279）：标签处换成空格，所以是「一段 简介 。」。
        assert_eq!(parsed.meta.description.as_deref(), Some("一段 简介 。"));
        assert_eq!(parsed.meta.cover_ext, Some("png"));
        assert_eq!(parsed.meta.cover_bytes.as_deref(), Some(png.as_slice()));
        assert_eq!(parsed.chapters.len(), 2);
        assert_eq!(parsed.chapters[0].title, "第一章 读书");
        assert!(parsed.chapters[0].markdown.contains("## 第一章 读书"));
        assert!(parsed.chapters[0].markdown.contains("第一段正文。"));
        assert_eq!(parsed.chapters[1].title, "第二章 远方");
        assert!(parsed.chapters[1].markdown.contains("结尾段落。"));
    }

    #[test]
    fn epub_cover_fallback_tiers_and_english_creators() {
        let png = png_bytes();

        // Tier 2：EPUB 2 的 <meta name="cover" content="cover-img"/>。
        let tier2 = sample_epub(
            r#"<item id="cover-img" href="images/cover.jpg" media-type="image/jpeg"/>"#,
            r#"<meta name="cover" content="cover-img"/>"#,
            &[("OEBPS/images/cover.jpg", &png)],
        );
        {
            let parsed = parse_epub(&tier2).expect("Tier2 EPUB");
            assert_eq!(parsed.meta.cover_ext, Some("png"), "魔数检测 png 优先于扩展名");
            assert!(parsed.meta.cover_bytes.is_some());
        }

        // Tier 3：manifest 里 id / href 含 cover。
        let tier3 = sample_epub(
            r#"<item id="myCover" href="pic/Cover.png" media-type="image/png"/>"#,
            "",
            &[("OEBPS/pic/Cover.png", &png)],
        );
        assert!(parse_epub(&tier3).expect("Tier3 EPUB").meta.cover_bytes.is_some());

        // Tier 5：兜底任意名字含 cover 的栅格图。
        let tier5 = sample_epub("", "", &[("misc/random-cover.png", &png)]);
        assert!(parse_epub(&tier5).expect("Tier5 EPUB").meta.cover_bytes.is_some());

        // 不含任何封面的 EPUB：无封面不挡解析。
        let no_cover = sample_epub("", "", &[]);
        let parsed = parse_epub(&no_cover).expect("无封面 EPUB");
        assert!(parsed.meta.cover_bytes.is_none());
        assert_eq!(parsed.chapters.len(), 2);

        // 英文创作者用逗号空格。
        let en_opf = sample_opf("", "").replace("张三", "Alice").replace("李四", "Bob");
        let en_epub = build_zip(&[
            ("META-INF/container.xml", CONTAINER_XML.as_bytes(), false),
            ("OEBPS/content.opf", en_opf.as_bytes(), false),
            ("OEBPS/text/ch1.xhtml", CH1_XHTML.as_bytes(), false),
            ("OEBPS/text/ch2.xhtml", CH2_XHTML.as_bytes(), false),
        ]);
        assert_eq!(parse_epub(&en_epub).expect("英文作者 EPUB").meta.author.as_deref(), Some("Alice, Bob"));
    }

    #[test]
    fn import_dedupes_by_hash_and_delete_removes_files() {
        let vault_dir = unique_temp_dir("import");
        let vault = vault_dir.to_string_lossy().into_owned();
        let source = vault_dir.join("样例书.epub");
        let png = png_bytes();
        let epub = sample_epub(
            r#"<item id="cover" href="cover.png" media-type="image/png" properties="cover-image"/>"#,
            "",
            &[("OEBPS/cover.png", &png)],
        );
        fs::write(&source, &epub).expect("写样例 EPUB");

        let first = import_book(&vault, source.to_string_lossy().as_ref()).expect("首次导入");
        assert!(first.added && !first.duplicate);
        assert_eq!(first.book.title, "测试之书");
        assert_eq!(first.book.format, "epub");
        assert_eq!(first.book.status, "unread");
        assert_eq!(first.book.file_hash, sha256_hex(&epub));
        assert_eq!(first.book.file_name, "样例书.epub");
        assert_eq!(first.state.books.len(), 1);
        assert!(Path::new(&first.book.file_path).is_file());
        assert!(first.book.file_path.replace('\\', "/").contains(".kn/books/book-"));
        let cover = first.book.cover_path.clone().expect("封面已保存");
        assert!(Path::new(&cover).is_file());

        // 同内容改名再导入：去重命中，不新增条目、不丢进度与高亮。
        let renamed = vault_dir.join("改名副本.epub");
        fs::write(&renamed, &epub).expect("写改名副本");
        let state = progress_inner(&vault, &first.book.id, 0.42, Some("1".into()), Some("第二章 远方".into()), None, None, None, Some(30))
            .expect("写进度");
        assert_eq!(state.books[0].status, "reading");
        let state = add_highlight_inner(
            &vault,
            &first.book.id,
            0,
            "第一段正文。",
            "yellow",
            &[HighlightRect { x: 0.1, y: 0.2, width: 0.3, height: 0.05 }],
        )
        .expect("加高亮");
        assert_eq!(state.books[0].highlight_count, 1);
        let dup = import_book(&vault, renamed.to_string_lossy().as_ref()).expect("重复导入");
        assert!(!dup.added && dup.duplicate);
        assert_eq!(dup.book.id, first.book.id);
        assert_eq!(dup.state.books.len(), 1);
        assert_eq!(dup.state.books[0].progress_fraction, 0.42);
        assert_eq!(dup.state.books[0].highlight_count, 1);
        assert_eq!(dup.state.highlights.len(), 1);
        assert_eq!(dup.book.file_name, "样例书.epub", "已有条目保留原文件名");
        assert_eq!(dup.book.author, "张三、李四");

        let content = open_book(&vault, &first.book.id).expect("打开 EPUB");
        assert_eq!(content.chapters.len(), 2);
        assert!(content.chapters[1].markdown.contains("第二章 远方"));

        // 删除：状态、书文件、封面一起清掉。
        let after_delete = delete_book_inner(&vault, &first.book.id).expect("删除书");
        assert!(after_delete.books.is_empty());
        assert!(after_delete.highlights.is_empty());
        assert!(!Path::new(&first.book.file_path).exists());
        assert!(!Path::new(&cover).exists());
        let _ = fs::remove_dir_all(&vault_dir);
    }

    #[test]
    fn import_txt_pdf_and_reject_bad_files() {
        let vault_dir = unique_temp_dir("formats");
        let vault = vault_dir.to_string_lossy().into_owned();

        let txt_path = vault_dir.join("我的小说.txt");
        let txt = "第一章 读书\n\n第一段。\n\n第二章 远方\n\n结尾。\n";
        fs::write(&txt_path, txt.as_bytes()).expect("写样例 TXT");
        let txt_import = import_book(&vault, txt_path.to_string_lossy().as_ref()).expect("导入 TXT");
        assert!(txt_import.added);
        assert_eq!(txt_import.book.format, "txt");
        assert_eq!(txt_import.book.title, "我的小说");
        assert!(txt_import.book.cover_path.is_none());
        let txt_content = open_book(&vault, &txt_import.book.id).expect("打开 TXT");
        assert_eq!(txt_content.chapters.len(), 2);
        assert_eq!(txt_content.chapters[1].title, "第二章 远方");
        assert!(txt_content.chapters[0].markdown.contains("第一段。"));

        // GBK 编码的 TXT 也能导入（无 BOM 非 UTF-8 → GB18030 兜底）。
        let gbk_bytes = encoding_rs::GBK.encode("第一章 故人\n\n旧友重逢。\n").0.into_owned();
        let gbk_path = vault_dir.join("旧编码.txt");
        fs::write(&gbk_path, &gbk_bytes).expect("写 GBK TXT");
        let gbk_import = import_book(&vault, gbk_path.to_string_lossy().as_ref()).expect("导入 GBK TXT");
        let gbk_content = open_book(&vault, &gbk_import.book.id).expect("打开 GBK TXT");
        assert_eq!(gbk_content.chapters[0].title, "第一章 故人");
        assert!(gbk_content.chapters[0].markdown.contains("旧友重逢。"));

        let pdf_bytes = b"%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n";
        let pdf_path = vault_dir.join("论文.pdf");
        fs::write(&pdf_path, pdf_bytes).expect("写样例 PDF");
        let pdf_import = import_book(&vault, pdf_path.to_string_lossy().as_ref()).expect("导入 PDF");
        assert!(pdf_import.added);
        assert_eq!(pdf_import.book.format, "pdf");
        assert_eq!(pdf_import.book.title, "论文");
        let pdf_content = open_book(&vault, &pdf_import.book.id).expect("打开 PDF");
        assert!(pdf_content.chapters.is_empty());
        assert_eq!(fs::read(&pdf_import.book.file_path).expect("原样保存"), pdf_bytes);
        // PDF 书名自动用文件名，不来自不存在的内置 DFT。
        let state = progress_inner(&vault, &pdf_import.book.id, 0.5, Some("2".into()), Some("第 2 页".into()), None, Some(2), Some(10), None)
            .expect("PDF 进度");
        assert_eq!(state.books.iter().find(|b| b.id == pdf_import.book.id).unwrap().total_pages, 10);
        assert_eq!(state.books.iter().find(|b| b.id == pdf_import.book.id).unwrap().last_page, 2);
        let done = progress_inner(&vault, &pdf_import.book.id, 1.0, Some("10".into()), None, None, Some(10), None, None)
            .expect("读完");
        assert_eq!(done.books.iter().find(|b| b.id == pdf_import.book.id).unwrap().status, "finished");

        // 空文件 / 不支持的扩展名 / 假 PDF / 假 EPUB 都拒收，且不留下书架条目。
        let empty = vault_dir.join("空.txt");
        fs::write(&empty, b"").expect("写空文件");
        assert!(import_book(&vault, empty.to_string_lossy().as_ref()).is_err());

        let docx = vault_dir.join("报告.docx");
        fs::write(&docx, b"PK\x03\x04not epub").expect("写假 docx");
        let err = import_book(&vault, docx.to_string_lossy().as_ref()).unwrap_err();
        assert!(err.contains("不支持的文件类型"), "错误文案：{err}");

        let fake_pdf = vault_dir.join("假.pdf");
        fs::write(&fake_pdf, b"not a pdf").expect("写假 PDF");
        let err = import_book(&vault, fake_pdf.to_string_lossy().as_ref()).unwrap_err();
        assert!(err.contains("不是有效的 PDF"), "错误文案：{err}");

        let fake_epub = vault_dir.join("假.epub");
        fs::write(&fake_epub, b"not a zip").expect("写假 EPUB");
        let err = import_book(&vault, fake_epub.to_string_lossy().as_ref()).unwrap_err();
        assert!(err.contains("不是有效的 EPUB"), "错误文案：{err}");

        let state = state_inner(&vault);
        assert_eq!(state.books.len(), 3, "three valid imports only");
        let _ = fs::remove_dir_all(&vault_dir);
    }

    #[test]
    fn highlights_validate_color_rects_and_remove() {
        let vault_dir = unique_temp_dir("highlight");
        let vault = vault_dir.to_string_lossy().into_owned();
        let pdf_path = vault_dir.join("高亮.pdf");
        fs::write(&pdf_path, b"%PDF-1.4\n% test\n").expect("写 PDF");
        let book = import_book(&vault, pdf_path.to_string_lossy().as_ref()).expect("导入 PDF").book;
        let rect = HighlightRect { x: 0.1, y: 0.2, width: 0.3, height: 0.05 };

        let state = add_highlight_inner(
            &vault,
            &book.id,
            2,
            "  first   highlighted   line ",
            "BLUE",
            &[rect.clone(), HighlightRect { x: -0.1, y: 1.4, width: 2.0, height: 0.2 }],
        )
        .expect("加蓝高亮");
        assert_eq!(state.books[0].highlight_count, 1);
        let hl = &state.highlights[0];
        assert_eq!(hl.color, "blue");
        assert_eq!(hl.text, "first highlighted line");
        assert_eq!(hl.page, 2);
        assert_eq!(hl.rects.len(), 2);
        assert_eq!(hl.rects[1], HighlightRect { x: 0.0, y: 1.0, width: 1.0, height: 0.2 });
        assert!(hl.id.starts_with("hl-"));
        assert_eq!(hl.book_id, book.id);

        // 非法颜色 / 空文字 / 负数页 / 零宽矩形 / NaN / 超出矩形数都被拒绝。
        for color in ["pink", "", "kn-hl-yellow"] {
            let err = add_highlight_inner(&vault, &book.id, 0, "文字", color, &[rect.clone()]).unwrap_err();
            assert!(err.contains("高亮颜色无效"), "color={color} err={err}");
        }
        assert!(add_highlight_inner(&vault, &book.id, 0, "   ", "yellow", &[rect.clone()]).is_err());
        assert!(add_highlight_inner(&vault, &book.id, -1, "文字", "yellow", &[rect.clone()]).is_err());
        assert!(add_highlight_inner(&vault, &book.id, 0, "文字", "yellow", &[]).is_err(), "没有矩形的高亮无效");
        assert!(add_highlight_inner(
            &vault,
            &book.id,
            0,
            "文字",
            "yellow",
            &[HighlightRect { x: f64::NAN, y: 0.0, width: 0.1, height: 0.1 }]
        )
        .is_err());
        let many: Vec<HighlightRect> = (0..201)
            .map(|_| HighlightRect { x: 0.0, y: 0.0, width: 0.1, height: 0.1 })
            .collect();
        assert!(add_highlight_inner(&vault, &book.id, 0, "文字", "yellow", &many).is_err());

        // 不存在的书；不存在的颜色正常收 yellow / red / green / purple。
        assert!(add_highlight_inner(&vault, "book-missing", 0, "文字", "yellow", &[rect.clone()]).is_err());
        for color in ["yellow", "red", "green", "purple"] {
            add_highlight_inner(&vault, &book.id, 0, "文字", color, &[rect.clone()]).expect("合法颜色");
        }
        let state = state_inner(&vault);
        assert_eq!(state.highlights.len(), 5);
        assert_eq!(state.books[0].highlight_count, 5);

        let removed = remove_highlight_inner(&vault, &book.id, &state.highlights[0].id).expect("删高亮");
        assert_eq!(removed.highlights.len(), 4);
        assert_eq!(removed.books[0].highlight_count, 4);
        // 别人的高亮删不掉；不存在的高亮报错。
        assert!(remove_highlight_inner(&vault, "book-missing", &removed.highlights[0].id).is_err());
        assert!(remove_highlight_inner(&vault, &book.id, "hl-nope").is_err());

        // 进度：显式状态优先、fraction 夹在 0–1、非有限数字被拒、阅读秒数累加。
        let state = progress_inner(&vault, &book.id, 1.7, None, None, Some("reading".into()), None, None, Some(15)).expect("进度");
        assert_eq!(state.books[0].progress_fraction, 1.0);
        assert_eq!(state.books[0].status, "reading");
        assert_eq!(state.books[0].reading_seconds, 15);
        let state = progress_inner(&vault, &book.id, -0.5, None, None, None, None, None, Some(5)).expect("进度");
        assert_eq!(state.books[0].progress_fraction, 0.0);
        assert_eq!(state.books[0].reading_seconds, 20);
        assert!(progress_inner(&vault, &book.id, f64::NAN, None, None, None, None, None, None).is_err());
        assert!(progress_inner(&vault, &book.id, 0.1, None, None, Some("paused".into()), None, None, None).is_err());
        assert!(progress_inner(&vault, "book-missing", 0.1, None, None, None, None, None, None).is_err());

        let _ = fs::remove_dir_all(&vault_dir);
    }
}
