use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};
use tauri::Manager;

mod agent;
mod ai;
mod translate;
mod git;
mod reader;
mod transcript;
mod books;
mod hn;
mod vocab;
mod vocab_speech;
mod vocab_image;
mod vocab_preset;
mod vocab_anki;
mod vocab_apkg;
mod vocab_apkg_read;
mod vocab_tsv;
mod vocab_reverse;
mod global_shortcuts;
mod index;
mod memory;
mod watcher;
mod webdav;
pub mod mcp;
pub mod cli;
mod social;

/// 超过这个大小的文本文件不打开，避免把编辑器卡死。
const MAX_TEXT_BYTES: u64 = 64 * 1024 * 1024;

/// 读入的文本文件：内容统一为 LF；原文件是否带 BOM、是否用 CRLF 另行记录，写回时还原。
#[derive(Serialize)]
pub struct TextFile {
    content: String,
    bom: bool,
    crlf: bool,
}

/// 文件树里的一项。只收目录和 Markdown 文件，隐藏项（以 `.` 开头）一律跳过。
#[derive(Serialize)]
pub struct DirEntry {
    name: String,
    path: String,
    is_dir: bool,
    mtime_ms: Option<u64>,
    size: u64,
}

pub(crate) fn is_hidden(name: &str) -> bool {
    name.starts_with('.')
}

/// 依赖与构建产物目录：指向代码仓库时，这些目录里的 README / 文档不是知识库笔记。
const IGNORED_DIRS: &[&str] = &[
    "node_modules",
    "dist",
    "build",
    "target",
    "coverage",
    "vendor",
    "__pycache__",
];

/// 目录段名是否属于依赖 / 构建目录（大小写不敏感，PLAN §105）。
pub(crate) fn is_ignored_dir_name(name: &str) -> bool {
    IGNORED_DIRS
        .iter()
        .any(|ignored| name.eq_ignore_ascii_case(ignored))
}

/// 一个路径段是否应该跳过：隐藏项与依赖 / 构建目录共用这条规则。
pub(crate) fn is_ignored_segment(name: &str) -> bool {
    is_hidden(name) || is_ignored_dir_name(name)
}

/// 库内相对路径是否应该跳过：任一路径段是隐藏项或依赖 / 构建目录；
/// 以及库根自己的 README（Git 仓库的说明，不是知识库笔记；子目录里的 README 照常收）。
pub(crate) fn is_ignored_rel(rel: &str) -> bool {
    let rel = rel.replace('\\', "/");
    let rel = rel.trim_start_matches("./");
    if !rel.contains('/')
        && (rel.eq_ignore_ascii_case("README.md") || rel.eq_ignore_ascii_case("README.markdown"))
    {
        return true;
    }
    rel.split('/').any(is_ignored_segment)
}

pub(crate) fn is_markdown(path: &Path) -> bool {
    path.extension().is_some_and(|ext| {
        ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("markdown")
    })
}

pub(crate) fn mtime_ms(meta: &fs::Metadata) -> Option<u64> {
    let modified = meta.modified().ok()?;
    let dur = modified.duration_since(UNIX_EPOCH).ok()?;
    Some(dur.as_millis() as u64)
}

#[tauri::command]
fn read_text_file(path: String) -> Result<TextFile, String> {
    let meta = fs::metadata(&path).map_err(|e| format!("读取失败 {path}: {e}"))?;
    if meta.len() > MAX_TEXT_BYTES {
        return Err(format!(
            "文件过大（{:.1} MB），暂不支持打开：{path}",
            meta.len() as f64 / 1_048_576.0
        ));
    }
    let bytes = fs::read(&path).map_err(|e| format!("读取失败 {path}: {e}"))?;
    let bom = bytes.starts_with(&[0xEF, 0xBB, 0xBF]);
    let text = String::from_utf8(bytes).map_err(|_| format!("不是有效的 UTF-8 文本：{path}"))?;
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
    let crlf = text.contains("\r\n");
    Ok(TextFile {
        content: text.replace("\r\n", "\n"),
        bom,
        crlf,
    })
}

#[tauri::command]
fn write_text_file(
    path: String,
    content: String,
    bom: bool,
    crlf: bool,
    expected_content: Option<String>,
) -> Result<(), String> {
    if let Some(expected) = expected_content {
        let current = fs::read_to_string(&path)
            .map_err(|e| format!("读取失败 {path}: {e}"))?;
        let current = current.strip_prefix('\u{feff}').unwrap_or(&current).replace("\r\n", "\n");
        if current != expected {
            return Err(format!("CONFLICT:文件已在其他位置修改：{path}"));
        }
    }
    let normalized = content.replace("\r\n", "\n");
    let mut out = if crlf {
        normalized.replace('\n', "\r\n")
    } else {
        normalized
    };
    if bom {
        out.insert(0, '\u{feff}');
    }
    fs::write(&path, out).map_err(|e| format!("写入失败 {path}: {e}"))
}

/// 列出一个目录下的子目录和 Markdown 文件：目录在前，各自按名称不区分大小写排序。
///
/// 不跟随符号链接和 junction，文件树不会绕成环。
#[tauri::command]
fn list_dir(path: String) -> Result<Vec<DirEntry>, String> {
    let mut out = Vec::new();
    let entries = fs::read_dir(&path).map_err(|e| format!("无法读取目录 {path}: {e}"))?;
    for entry in entries {
        let entry = entry.map_err(|e| format!("无法读取目录项 {path}: {e}"))?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if is_ignored_segment(&name) {
            continue;
        }
        let file_type = entry
            .file_type()
            .map_err(|e| format!("无法读取目录项 {path}: {e}"))?;
        let is_dir = file_type.is_dir();
        let entry_path = entry.path();
        if !is_dir && !is_markdown(&entry_path) {
            continue;
        }
        let meta = entry.metadata().ok();
        out.push(DirEntry {
            name,
            path: entry_path.to_string_lossy().into_owned(),
            is_dir,
            mtime_ms: meta.as_ref().and_then(mtime_ms),
            size: meta
                .as_ref()
                .map(|m| if m.is_dir() { 0 } else { m.len() })
                .unwrap_or(0),
        });
    }
    out.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.name.cmp(&b.name))
    });
    Ok(out)
}

#[tauri::command]
fn path_exists(path: String) -> bool {
    Path::new(&path).exists()
}

/// 新建文件；同名文件已存在时报错，不会覆盖。
#[tauri::command]
fn create_file(path: String, content: String) -> Result<(), String> {
    if let Some(parent) = Path::new(&path).parent() {
        fs::create_dir_all(parent).map_err(|e| format!("无法创建目录 {}: {e}", parent.display()))?;
    }
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|e| format!("无法创建 {path}: {e}"))?;
    file.write_all(content.as_bytes())
        .map_err(|e| format!("写入失败 {path}: {e}"))
}

#[tauri::command]
fn create_dir(path: String) -> Result<(), String> {
    if Path::new(&path).exists() {
        return Err(format!("已存在：{path}"));
    }
    fs::create_dir_all(&path).map_err(|e| format!("无法创建目录 {path}: {e}"))
}

#[tauri::command]
fn rename_path(from: String, to: String) -> Result<(), String> {
    if Path::new(&to).exists() {
        return Err(format!("目标已存在：{to}"));
    }
    fs::rename(&from, &to).map_err(|e| format!("无法重命名 {from}: {e}"))
}

#[tauri::command]
fn delete_path(path: String) -> Result<(), String> {
    let meta = fs::symlink_metadata(&path).map_err(|e| format!("无法删除 {path}: {e}"))?;
    if meta.is_dir() {
        fs::remove_dir_all(&path).map_err(|e| format!("无法删除目录 {path}: {e}"))
    } else {
        fs::remove_file(&path).map_err(|e| format!("无法删除文件 {path}: {e}"))
    }
}

/// 最近删除里的一条记录（ArcMD library.go:982-1160 的「最近删除」页 → KN 的库内 .kn/trash）。
#[derive(Serialize, Deserialize, Clone)]
pub struct TrashItem {
    id: String,
    name: String,
    rel: String,
    is_dir: bool,
    deleted_ms: i64,
}

/// 最近删除保留 30 天；trash_list 会顺手清掉过期的。
const TRASH_KEEP_MS: i64 = 30 * 24 * 60 * 60 * 1000;

fn trash_now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn trash_root(vault: &str) -> PathBuf {
    Path::new(vault).join(".kn").join("trash")
}

fn trash_relative(root: &Path, target: &Path) -> String {
    target
        .strip_prefix(root)
        .map(|p| {
            p.components()
                .map(|c| c.as_os_str().to_string_lossy().into_owned())
                .collect::<Vec<_>>()
                .join("/")
        })
        .unwrap_or_default()
}

fn trash_read_meta(dir: &Path) -> Option<TrashItem> {
    let raw = fs::read_to_string(dir.join("meta.json")).ok()?;
    serde_json::from_str(&raw).ok()
}

/// 回收站里的 id 只允许字母、数字和 -_，防止拼出目录外的路径。
fn trash_item_dir(vault: &str, id: &str) -> Result<PathBuf, String> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err(format!("无效的最近删除项目：{id}"));
    }
    Ok(trash_root(vault).join(id))
}

/// 把库里的一个文件 / 文件夹移进 .kn/trash/<id>（ArcMD 的空间内回收站；KN 只留这一份副本）。
#[tauri::command]
fn trash_delete(vault: String, path: String) -> Result<TrashItem, String> {
    let root = fs::canonicalize(&vault).map_err(|e| format!("无法打开库目录 {vault}: {e}"))?;
    let target = fs::canonicalize(&path).map_err(|e| format!("无法删除 {path}: {e}"))?;
    let rel_path = target
        .strip_prefix(&root)
        .map_err(|_| format!("只能删除库里的项目：{path}"))?
        .to_path_buf();
    if rel_path.as_os_str().is_empty() {
        return Err("不能删除库目录本身".to_string());
    }
    if rel_path
        .components()
        .next()
        .is_some_and(|c| c.as_os_str() == std::ffi::OsStr::new(".kn"))
    {
        return Err("不能删除库的隐藏目录".to_string());
    }
    let meta = fs::symlink_metadata(&target).map_err(|e| format!("无法删除 {path}: {e}"))?;
    let is_dir = meta.is_dir();
    let name = target
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "未命名".to_string());
    let base = trash_now_ms();
    let mut seq = 1;
    let mut id = base.to_string();
    while trash_root(&vault).join(&id).exists() {
        seq += 1;
        id = format!("{base}-{seq}");
    }
    let item_dir = trash_root(&vault).join(&id);
    fs::create_dir_all(&item_dir).map_err(|e| format!("无法建立最近删除：{e}"))?;
    if let Err(err) = fs::rename(&target, item_dir.join("payload")) {
        let _ = fs::remove_dir_all(&item_dir);
        return Err(format!("无法移到最近删除：{err}"));
    }
    let item = TrashItem {
        id,
        name,
        rel: trash_relative(&root, &target),
        is_dir,
        deleted_ms: base,
    };
    let meta_text = serde_json::to_string(&item).map_err(|e| e.to_string())?;
    if let Err(err) = fs::write(item_dir.join("meta.json"), meta_text) {
        let _ = fs::rename(item_dir.join("payload"), &target);
        let _ = fs::remove_dir_all(&item_dir);
        return Err(format!("写入最近删除记录失败：{err}"));
    }
    Ok(item)
}

/// 列出最近删除：读 meta.json，顺手清掉超过 30 天的，按删除时间倒序。
#[tauri::command]
fn trash_list(vault: String) -> Result<Vec<TrashItem>, String> {
    let root = trash_root(&vault);
    let mut items = Vec::new();
    let Ok(entries) = fs::read_dir(&root) else {
        return Ok(items);
    };
    let now = trash_now_ms();
    for entry in entries.flatten() {
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let Some(item) = trash_read_meta(&dir) else {
            continue;
        };
        if now - item.deleted_ms > TRASH_KEEP_MS {
            let _ = fs::remove_dir_all(&dir);
            continue;
        }
        items.push(item);
    }
    items.sort_by(|a, b| b.deleted_ms.cmp(&a.deleted_ms));
    Ok(items)
}

/// 放回原处；同名已存在时编号成「笔记 2.md」，返回最终相对路径（/ 分隔）。
#[tauri::command]
fn trash_restore(vault: String, id: String) -> Result<String, String> {
    let dir = trash_item_dir(&vault, &id)?;
    let item = trash_read_meta(&dir).ok_or_else(|| format!("找不到最近删除项目：{id}"))?;
    let payload = dir.join("payload");
    if !payload.exists() {
        return Err(format!("最近删除里的副本不见了：{}", item.name));
    }
    let root = Path::new(&vault);
    let parts: Vec<&str> = item.rel.split('/').filter(|p| !p.is_empty()).collect();
    if parts.is_empty() || parts.iter().any(|p| *p == "." || *p == "..") || item.rel.starts_with('/') {
        return Err("最近删除记录里的路径无效".to_string());
    }
    let mut target = root.to_path_buf();
    for part in &parts {
        target.push(part);
    }
    if target.exists() {
        let parent = target
            .parent()
            .ok_or_else(|| "目标路径无效".to_string())?
            .to_path_buf();
        let stem = if item.is_dir {
            target
                .file_name()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_else(|| "未命名".to_string())
        } else {
            target
                .file_stem()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_else(|| "未命名".to_string())
        };
        let ext = if item.is_dir {
            String::new()
        } else {
            target
                .extension()
                .map(|s| format!(".{}", s.to_string_lossy()))
                .unwrap_or_default()
        };
        let mut n = 2;
        loop {
            let candidate = parent.join(format!("{stem} {n}{ext}"));
            if !candidate.exists() {
                target = candidate;
                break;
            }
            n += 1;
        }
    }
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("无法恢复 {path}: {e}", path = target.display()))?;
    }
    fs::rename(&payload, &target)
        .map_err(|e| format!("无法恢复 {path}: {e}", path = target.display()))?;
    let _ = fs::remove_dir_all(&dir);
    Ok(trash_relative(root, &target))
}

/// 彻底删除一条（回收站里的副本是唯一的一份）。
#[tauri::command]
fn trash_purge(vault: String, id: String) -> Result<(), String> {
    let dir = trash_item_dir(&vault, &id)?;
    if !dir.exists() {
        return Err(format!("找不到最近删除项目：{id}"));
    }
    fs::remove_dir_all(&dir).map_err(|e| format!("无法彻底删除：{e}"))
}

/// 一个没有笔记引用的附件（ArcMD attachments_cleanup.go:307-384 scanUnusedAttachments）。
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct UnusedAttachment {
    rel: String,
    size: i64,
}

/// 附件目录名：默认 assets（或自定义默认名）或 *.assets（ArcMD vault.go IsAssetsDirName / AssetsSuffix）。
fn is_asset_dir_name(seg: &str, asset_name: &str) -> bool {
    let expected = if asset_name.trim().is_empty() {
        "assets"
    } else {
        asset_name.trim()
    };
    if seg.eq_ignore_ascii_case(expected) {
        return true;
    }
    let lower = seg.to_ascii_lowercase();
    lower.len() > ".assets".len() && lower.ends_with(".assets")
}

/// 库里所有 .md / .markdown 的正文拼在一起（清理扫描判断「有没有被提到」用的语料）。
fn collect_markdown_text(dir: &Path, root: &Path, corpus: &mut String) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if is_ignored_segment(&name) {
            continue;
        }
        let Ok(ft) = entry.file_type() else { continue };
        if ft.is_dir() {
            collect_markdown_text(&entry.path(), root, corpus);
        } else if ft.is_file() && (name.ends_with(".md") || name.ends_with(".markdown")) {
            if dir == root
                && (name.eq_ignore_ascii_case("README.md")
                    || name.eq_ignore_ascii_case("README.markdown"))
            {
                continue;
            }
            if let Ok(text) = fs::read_to_string(entry.path()) {
                corpus.push_str(&text);
                corpus.push('\n');
            }
        }
    }
}

/// 文件名在笔记语料里出现过就算被引用；空格也可能是 URL 里的 %20。
/// （KN 没有搬 ArcMD 的完整引用解析 / 撤销栈引用计数，见 PLAN —— 宁可漏清，不乱删。）
fn attachment_referenced(name: &str, corpus: &str) -> bool {
    corpus.contains(name) || corpus.contains(&name.replace(' ', "%20"))
}

fn walk_unused_attachments(dir: &Path, root: &Path, corpus: &str, asset_name: &str, out: &mut Vec<UnusedAttachment>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if is_ignored_segment(&name) {
            continue;
        }
        let Ok(ft) = entry.file_type() else { continue };
        if ft.is_dir() {
            walk_unused_attachments(&entry.path(), root, corpus, asset_name, out);
            continue;
        }
        if !ft.is_file() {
            continue;
        }
        let path = entry.path();
        let rel = trash_relative(root, &path);
        // 只有 assets/ 或 *.assets/ 目录里的文件才是附件候选。
        if !rel.split('/').rev().skip(1).any(|seg| is_asset_dir_name(seg, asset_name)) {
            continue;
        }
        if attachment_referenced(&name, corpus) {
            continue;
        }
        let size = entry.metadata().map(|m| m.len() as i64).unwrap_or(0);
        out.push(UnusedAttachment { rel, size });
    }
}

/// 扫出库内 assets/ 与 *.assets/ 下没有任何 .md 提到的附件，按相对路径排序。
/// （ArcMD attachments_cleanup.go:334-384 scanUnusedAttachments 的 KN 版本。）
#[tauri::command]
fn unused_attachments(vault: String, asset_name: String) -> Result<Vec<UnusedAttachment>, String> {
    let root = Path::new(&vault);
    if !root.is_dir() {
        return Err(format!("无法打开库目录 {vault}"));
    }
    let mut corpus = String::new();
    collect_markdown_text(root, root, &mut corpus);
    let mut out = Vec::new();
    walk_unused_attachments(root, root, &corpus, &asset_name, &mut out);
    out.sort_by(|a, b| a.rel.cmp(&b.rel));
    Ok(out)
}


/// 附件被清掉之后，把因此变空的附件祖先目录一层层收掉（ArcMD
/// internal/app/attachments_cleanup.go:418-445 addCleanableAttachmentAncestors、:485-497）。
/// 只走到「路径里有附件目录名（assets / *.assets / 自定义默认目录名）」的那几层；笔记所在
/// 的普通目录（不是附件目录）哪怕空了也不动。只有空目录才删，非空就停在那。
fn cleanable_attachment_ancestors(file_rel: &str, asset_name: &str, out: &mut Vec<String>) {
    let mut cur = file_rel.replace('\\', "/");
    loop {
        let Some(i) = cur.rfind('/') else { break };
        if i == 0 { break; }
        cur.truncate(i);
        if cur == "." || cur == ".." {
            break;
        }
        let cleanable = cur.split('/').any(|seg| is_asset_dir_name(seg, asset_name));
        if !cleanable {
            break;
        }
        out.push(cur.clone());
    }
}

/// 逐项清完附件后收掉变空的附件目录：深的先收、同深度名字长的先收（ArcMD 的排序）。
/// 返回实际删掉的相对目录（给验收看）；越界 / 不存在的路径一律不碰。
#[tauri::command]
fn prune_empty_attachment_dirs(
    vault: String,
    rels: Vec<String>,
    asset_name: String,
) -> Result<Vec<String>, String> {
    let root = fs::canonicalize(&vault).map_err(|e| format!("无法打开库目录 {vault}: {e}"))?;
    let mut dirs: Vec<String> = Vec::new();
    for rel in &rels {
        if rel.is_empty() || rel.starts_with('/') || rel.split('/').any(|seg| seg == ".." || seg == ".") {
            continue;
        }
        cleanable_attachment_ancestors(rel, &asset_name, &mut dirs);
    }
    dirs.sort_by(|a, b| {
        let da = a.matches('/').count();
        let db = b.matches('/').count();
        db.cmp(&da).then(b.len().cmp(&a.len()))
    });
    dirs.dedup();
    let mut removed = Vec::new();
    for rel in dirs {
        let Ok(full) = fs::canonicalize(root.join(&rel)) else { continue };
        if !full.starts_with(&root) || !full.is_dir() {
            continue;
        }
        let empty = fs::read_dir(&full).map(|mut it| it.next().is_none()).unwrap_or(false);
        if empty && fs::remove_dir(&full).is_ok() {
            removed.push(rel);
        }
    }
    Ok(removed)
}


#[tauri::command]
fn read_binary_file(path: String) -> Result<Vec<u8>, String> {
    fs::read(&path).map_err(|e| format!("读取失败 {path}: {e}"))
}

#[tauri::command]
fn write_binary_file(path: String, bytes: Vec<u8>) -> Result<(), String> {
    if let Some(parent) = Path::new(&path).parent() {
        fs::create_dir_all(parent).map_err(|e| format!("无法创建目录 {}: {e}", parent.display()))?;
    }
    fs::write(&path, bytes).map_err(|e| format!("写入失败 {path}: {e}"))
}

/// 附件目录的三种「文档旁」模式（ArcMD internal/app/attachmentdir.go:93-136 resolveDocAssetDest）：
/// - `assets`（默认）：文档旁的 `assets/`
/// - `assets-subdir`：文档旁的 `assets/文档名/`
/// - `per-doc`：文档同名的 `文档名.assets/`
///
/// 返回（写入目录，相对笔记目录的 URL 前缀）。文档名不合规（空、`.`、`..`、以 `.` 开头）时退回 `assets/`。
fn clean_assets_dir_name(raw: &str) -> String {
    let name = raw.trim();
    if name.is_empty() || name == "assets" {
        return "assets".to_string();
    }
    if name == "." || name == ".." || name.starts_with('.') || name == "node_modules" {
        return "assets".to_string();
    }
    if name.chars().any(|c| {
        c == '/' || c == '\\' || c == ':' || c == '*' || c == '?' || c == '"' || c == '<' || c == '>'
            || c == '|' || c == '\0'
    }) {
        return "assets".to_string();
    }
    if name.to_ascii_lowercase().ends_with(".assets") {
        return "assets".to_string();
    }
    name.to_string()
}

/// 默认目录名归成「assets」或用户给的名字（ArcMD internal/space/space.go:171-188 CleanAssetsDirName）。
fn asset_dir_for(doc: &Path, mode: &str, assets_name: &str) -> (PathBuf, String) {
    let dir = doc.parent().unwrap_or_else(|| Path::new(""));
    let stem = doc
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let usable = !stem.is_empty() && stem != "." && stem != "..";
    let aname = clean_assets_dir_name(assets_name);
    match mode {
        "assets-subdir" if usable && !stem.starts_with('.') => {
            let rel = format!("{aname}/{stem}");
            (dir.join(&aname).join(&stem), rel)
        }
        "per-doc" if usable => {
            let rel = format!("{stem}.assets");
            (dir.join(&rel), rel)
        }
        _ => (dir.join(&aname), aname),
    }
}

/// 写进 Markdown 的图片相对路径按 ArcMD internal/app/attachmentdir.go:308-322 的 imagePathEscaper 转义：
/// `%`、空格、`#`、`?`、`<`、`>`。读取端在 paths.ts 的 decodeImagePath 里解码（ArcMD document.go:2629）。
fn escape_image_path(rel: &str) -> String {
    let mut out = String::with_capacity(rel.len());
    for ch in rel.chars() {
        match ch {
            '%' => out.push_str("%25"),
            ' ' => out.push_str("%20"),
            '#' => out.push_str("%23"),
            '?' => out.push_str("%3F"),
            '<' => out.push_str("%3C"),
            '>' => out.push_str("%3E"),
            other => out.push(other),
        }
    }
    out
}

/// 把粘贴或拖入的图片存到文档旁的附件目录，返回相对笔记的路径（如 `assets/xxx.png`）。
///
/// mode 是「文档旁」的三种模式（见 asset_dir_for）；文件名用时间戳，重名时追加序号，不会覆盖已有图片。
#[tauri::command]
fn save_asset(
    doc_path: String,
    bytes: Vec<u8>,
    ext: String,
    mode: String,
    assets_name: String,
) -> Result<String, String> {
    let doc = Path::new(&doc_path);
    if doc.parent().is_none() {
        return Err(format!("无法确定笔记所在目录：{doc_path}"));
    }
    let (assets, prefix) = asset_dir_for(doc, &mode, &assets_name);
    fs::create_dir_all(&assets)
        .map_err(|e| format!("无法创建目录 {}: {e}", assets.display()))?;

    let ext = ext.trim_start_matches('.').to_ascii_lowercase();
    let ext = if ext.is_empty() { "png".to_string() } else { ext };
    if !ext.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err(format!("不支持的图片扩展名：{ext}"));
    }

    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    let base = format!("image-{stamp}");
    let mut name = format!("{base}.{ext}");
    let mut n = 1;
    while assets.join(&name).exists() {
        name = format!("{base}-{n}.{ext}");
        n += 1;
    }
    let target = assets.join(&name);
    fs::write(&target, &bytes).map_err(|e| format!("写入失败 {}: {e}", target.display()))?;
    Ok(escape_image_path(&format!("{prefix}/{name}")))
}
/// 把一个普通文件夹标记为库：建好 `.kn/`，放一个版本标记文件。
#[tauri::command]
fn init_vault(vault: String) -> Result<(), String> {
    let dir = Path::new(&vault).join(".kn");
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建目录 {}: {e}", dir.display()))?;
    let marker = dir.join("vault.json");
    if !marker.exists() {
        fs::write(&marker, "{\"version\":1}\n")
            .map_err(|e| format!("写入失败 {}: {e}", marker.display()))?;
    }
    Ok(())
}

fn vault_state_path(vault: &str) -> PathBuf {
    Path::new(vault).join(".kn").join("workspace.json")
}

/// 库内的工作区状态（打开的标签页、展开的目录等），放在 `.kn/workspace.json`。
#[tauri::command]
fn read_vault_state(vault: String) -> Result<Option<String>, String> {
    let path = vault_state_path(&vault);
    if !path.exists() {
        return Ok(None);
    }
    fs::read_to_string(&path)
        .map(Some)
        .map_err(|e| format!("读取失败 {}: {e}", path.display()))
}

#[tauri::command]
fn write_vault_state(vault: String, json: String) -> Result<(), String> {
    let path = vault_state_path(&vault);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("无法创建目录 {}: {e}", parent.display()))?;
    }
    fs::write(&path, json).map_err(|e| format!("写入失败 {}: {e}", path.display()))
}

/// 设置文件放哪：默认是系统配置目录；`KN_CONFIG_DIR` 可以改成任意目录。
///
/// 验收脚本靠这个变量把配置隔离到临时目录——它们以前直接写真实
/// `settings.json`，跑一遍验收就把用户自己的设置冲掉了。
pub(crate) fn settings_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = match std::env::var_os("KN_CONFIG_DIR") {
        Some(dir) if !dir.is_empty() => PathBuf::from(dir),
        _ => app
            .path()
            .app_config_dir()
            .map_err(|e| format!("无法定位配置目录：{e}"))?,
    };
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建目录 {}: {e}", dir.display()))?;
    Ok(dir)
}

fn settings_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(settings_dir(app)?.join("settings.json"))
}

/// 应用级设置（最近打开的库等），放在用户配置目录，不污染库本身。
#[tauri::command]
fn read_settings(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let path = settings_path(&app)?;
    if !path.exists() {
        return Ok(None);
    }
    fs::read_to_string(&path)
        .map(Some)
        .map_err(|e| format!("读取失败 {}: {e}", path.display()))
}

#[tauri::command]
fn write_settings(app: tauri::AppHandle, json: String) -> Result<(), String> {
    let mut value: serde_json::Value = serde_json::from_str(&json).map_err(|e| format!("设置格式不正确：{e}"))?;
    if let Some(ai) = value.get_mut("ai").and_then(serde_json::Value::as_object_mut) {
        // 密钥现在走 `write_ai_secret`（两类模型各自一条记录）；旧版留在设置里的 apiKey 顺手清掉。
        ai.remove("apiKey");
    }
    fs::write(settings_path(&app)?, serde_json::to_vec_pretty(&value).map_err(|e| format!("无法编码设置：{e}"))?).map_err(|e| format!("写入设置失败：{e}"))
}

#[tauri::command]
fn read_ai_secret() -> Result<String, String> {
    let entry = ai_secret_entry()?;
    match entry.get_password() {
        Ok(secret) => Ok(secret),
        Err(keyring::Error::NoEntry) => Ok(String::new()),
        Err(error) => Err(format!("读取 AI 密钥失败：{error}")),
    }
}

#[tauri::command]
fn write_ai_secret(secret: String) -> Result<(), String> {
    let entry = ai_secret_entry()?;
    if secret.is_empty() {
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(format!("删除 AI 密钥失败：{error}")),
        }
    } else {
        entry.set_password(&secret).map_err(|e| format!("保存 AI 密钥失败：{e}"))
    }
}

fn ai_secret_entry() -> Result<keyring::Entry, String> {
    // 自动化/验收的密钥单独存一条：别覆盖用户自己的 "KN" 条目。
    let isolated = std::env::var_os("KN_CONFIG_DIR").is_some()
        || (cfg!(debug_assertions)
            && std::env::var_os("KN_AUTOMATION").as_deref() == Some(std::ffi::OsStr::new("1")));
    let service = if isolated {
        "KN-AUTOMATION"
    } else {
        "KN"
    };
    keyring::Entry::new(service, "openai-compatible-api-key")
        .map_err(|e| format!("无法访问 Windows 凭据库：{e}"))
}

/// 命令行里第一个 .md 文件：双击文件或 `kn note.md` 时打开它。
#[tauri::command]
fn startup_file() -> Option<String> {
    std::env::args_os()
        .skip(1)
        .map(PathBuf::from)
        .find(|p| p.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("md")))
        .map(|p| {
            std::path::absolute(&p)
                .unwrap_or(p)
                .to_string_lossy()
                .into_owned()
        })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(index::IndexState::new())
        .manage(memory::MemoryState::new())
        .manage(ai::AiCancel::default())
        .manage(global_shortcuts::GlobalShortcutsState::default())
        .manage(agent::AgentState::default())
        .manage(mcp::McpState::new())
        .invoke_handler(tauri::generate_handler![
            read_text_file,
            write_text_file,
            list_dir,
            path_exists,
            create_file,
            create_dir,
            rename_path,
            delete_path,
            trash_delete,
            trash_list,
            trash_restore,
            trash_purge,
            unused_attachments,
            prune_empty_attachment_dirs,
            read_binary_file,
            write_binary_file,
            save_asset,
            init_vault,
            read_vault_state,
            write_vault_state,
            read_settings,
            write_settings,
            read_ai_secret,
            write_ai_secret,
            startup_file,
            index::start_index,
            index::index_status,
            index::rebuild_index,
            index::stop_index,
            index::index_upsert,
            index::list_notes,
            index::search_notes,
            index::ai_search_notes,
            index::backlinks,
            index::resolve_links,
            index::graph_data,
            index::list_tags,
            memory::memory_open,
            memory::memory_close,
            memory::memory_status,
            memory::memory_touch,
            memory::memory_review,
            memory::memory_forget,
            memory::memory_rename,
            memory::memory_curve,
            memory::memory_due,
            memory::memory_forecast,
            memory::memory_overview,
            memory::memory_briefs,
            memory::memory_settings,
            memory::memory_set_settings,
            memory::memory_backup,
            memory::memory_backup_settings,
            memory::memory_set_backup_settings,
            memory::memory_maybe_backup,
            ai::ai_chat,
            ai::ai_chat_stream,
            ai::companion_ask_stream,
            ai::ai_cancel,
            ai::ai_image,
            ai::ai_download,
            ai::ai_test,
            ai::ai_list_models,
            translate::free_translate,
            git::git_probe,
            git::git_commit,
            reader::reader_state,
            reader::reader_add_feed,
            reader::reader_refresh_feeds,
            reader::reader_remove_feed,
            reader::reader_set_read,
            reader::reader_import_opml,
            reader::reader_export_opml,
            reader::reader_fetch_article,
            reader::reader_article_for_item,
            reader::reader_save_clip,
            reader::reader_save_snippet,
            reader::reader_save_transcript,
            reader::reader_fetch_transcript,
            reader::reader_add_local_vault,
            books::books_state,
            books::books_import,
            books::books_open,
            books::books_progress,
            books::books_add_highlight,
            books::books_remove_highlight,
            books::books_delete,
            hn::hn_set_endpoints,
            hn::hn_endpoints,
            hn::hn_list,
            hn::hn_story,
            vocab::vocab_state,
            vocab::vocab_select_book,
            vocab::vocab_rate,
            vocab::vocab_import,
            vocab::vocab_set_settings,
            vocab::vocab_examples,
            vocab::vocab_lookup,
            vocab::vocab_add_word,
            vocab::vocab_open_window,
            vocab_speech::vocab_speak,
            vocab_speech::vocab_speak_stop,
            vocab_image::vocab_image,
            vocab_image::vocab_image_config,
            vocab_image::vocab_image_key_get,
            vocab_image::vocab_image_key_set,
            vocab_preset::vocab_preset_images,
            vocab_preset::vocab_preset_stats,
            vocab_anki::vocab_anki_sync,
            vocab_anki::vocab_anki_sync_progress,
            vocab_apkg::vocab_anki_export,
            vocab_reverse::vocab_anki_pull,
            vocab_reverse::vocab_anki_import,
            vocab_reverse::vocab_anki_tsv_export,
            global_shortcuts::global_shortcuts_sync,
            global_shortcuts::global_shortcuts_registered,
            global_shortcuts::read_clipboard_text,
            global_shortcuts::global_show_main_window,
            global_shortcuts::global_toggle_main_window,
            global_shortcuts::global_toggle_vocab_window,
            global_shortcuts::global_window_state,
            agent::agent_start,
            agent::agent_status,
            agent::agent_prompt,
            agent::agent_cancel,
            agent::agent_stop,
            webdav::webdav_status,
            webdav::webdav_test,
            webdav::webdav_sync_now,
            webdav::webdav_save_password,
            webdav::webdav_has_password,
            webdav::webdav_disconnect,
            webdav::webdav_reset_ledger,
            webdav::webdav_ledger_count,
            mcp::mcp_start,
            mcp::mcp_stop,
            mcp::mcp_status,
            mcp::mcp_set_vault,
            mcp::mcp_self_test,
            social::social_set_endpoints,
            social::social_endpoints,
            social::social_list
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod trash_tests {
    use super::*;

    fn temp_vault(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("kn-trash-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn trash_round_trip_and_numbering() {
        let vault = temp_vault("round-trip");
        let vs = vault.to_string_lossy().into_owned();
        let note = vault.join("笔记.md");
        fs::write(&note, "第一版").unwrap();
        let item = trash_delete(vs.clone(), note.to_string_lossy().into_owned()).unwrap();
        assert_eq!(item.name, "笔记.md");
        assert_eq!(item.rel, "笔记.md");
        assert!(note.exists() == false);
        let listed = trash_list(vs.clone()).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, item.id);

        let rel = trash_restore(vs.clone(), item.id.clone()).unwrap();
        assert_eq!(rel, "笔记.md");
        assert_eq!(fs::read_to_string(&note).unwrap(), "第一版");
        assert!(trash_list(vs.clone()).unwrap().is_empty());

        // 同名占位时恢复要编号。
        trash_delete(vs.clone(), note.to_string_lossy().into_owned()).unwrap();
        fs::write(&note, "第二版").unwrap();
        let listed = trash_list(vs.clone()).unwrap();
        let rel = trash_restore(vs.clone(), listed[0].id.clone()).unwrap();
        assert_eq!(rel, "笔记 2.md");
        assert_eq!(fs::read_to_string(vault.join("笔记 2.md")).unwrap(), "第一版");
        assert_eq!(fs::read_to_string(&note).unwrap(), "第二版");

        // 文件夹整体进回收站，恢复后原样回来。
        let folder = vault.join("资料");
        fs::create_dir_all(folder.join("子")).unwrap();
        fs::write(folder.join("子").join("a.md"), "a").unwrap();
        let item = trash_delete(vs.clone(), folder.to_string_lossy().into_owned()).unwrap();
        assert!(item.is_dir);
        assert_eq!(item.rel, "资料");
        assert!(folder.exists() == false);
        let rel = trash_restore(vs.clone(), item.id).unwrap();
        assert_eq!(rel, "资料");
        assert_eq!(fs::read_to_string(vault.join("资料").join("子").join("a.md")).unwrap(), "a");

        // 彻底删除后副本没了，原文不回。
        let item = trash_delete(vs.clone(), note.to_string_lossy().into_owned()).unwrap();
        trash_purge(vs.clone(), item.id).unwrap();
        assert!(trash_list(vs.clone()).unwrap().is_empty());
        assert!(note.exists() == false);

        let _ = fs::remove_dir_all(&vault);
    }

    #[test]
    fn trash_refuses_paths_outside_vault() {
        let vault = temp_vault("refuse");
        let vs = vault.to_string_lossy().into_owned();
        let outside = std::env::temp_dir().join(format!("kn-trash-outside-{}.md", std::process::id()));
        fs::write(&outside, "外面的").unwrap();
        assert!(trash_delete(vs.clone(), outside.to_string_lossy().into_owned()).is_err());
        assert!(outside.exists());
        let _ = fs::remove_file(&outside);
        assert!(trash_delete(vs, vault.to_string_lossy().into_owned()).is_err());
        let _ = fs::remove_dir_all(&vault);
    }
}

#[cfg(test)]
mod attachment_tests {
    use super::*;

    #[test]
    fn unused_attachments_lists_only_unreferenced_assets() {
        let vault = std::env::temp_dir().join(format!("kn-attachments-{}", std::process::id()));
        let _ = fs::remove_dir_all(&vault);
        fs::create_dir_all(vault.join("assets")).unwrap();
        fs::create_dir_all(vault.join("子").join("笔记.assets")).unwrap();
        fs::write(
            vault.join("笔记.md"),
            "# 笔记\n\n![图](assets/used.png)\n\n![图二](子/笔记.assets/used%20two.png)\n",
        )
        .unwrap();
        fs::write(vault.join("assets").join("used.png"), b"u").unwrap();
        fs::write(vault.join("assets").join("orphan.png"), b"orphan").unwrap();
        fs::write(vault.join("子").join("笔记.assets").join("used two.png"), b"t").unwrap();
        fs::write(vault.join("子").join("笔记.assets").join("孤儿.gif"), b"gg").unwrap();
        fs::write(vault.join("子").join("普通.png"), b"not in assets").unwrap();
        let vs = vault.to_string_lossy().into_owned();
        let items = unused_attachments(vs.clone(), String::new()).unwrap();
        let rels: Vec<&str> = items.iter().map(|i| i.rel.as_str()).collect();
        assert_eq!(rels, vec!["assets/orphan.png", "子/笔记.assets/孤儿.gif"]);
        assert_eq!(items[0].size, 6);
        // 默认目录名只影响 assets（*.assets 仍按 ArcMD IsAssetsDirName 认）。
        let only_named = unused_attachments(vs.clone(), "图片".to_string()).unwrap();
        let named_rels: Vec<&str> = only_named.iter().map(|i| i.rel.as_str()).collect();
        assert_eq!(named_rels, vec!["子/笔记.assets/孤儿.gif"]);
        // 清理走 trash_delete：从 assets 移进 .kn/trash，最近删除里能找回。
        let target = vault.join("assets").join("orphan.png");
        let item = trash_delete(vs.clone(), target.to_string_lossy().into_owned()).unwrap();
        assert_eq!(item.rel, "assets/orphan.png");
        assert!(!target.exists());
        assert_eq!(trash_list(vs.clone()).unwrap().len(), 1);
        let after = unused_attachments(vs, "assets".to_string()).unwrap();
        assert_eq!(after.len(), 1);
        let _ = fs::remove_dir_all(&vault);
    }

    #[test]
    fn asset_dir_modes_and_url_escape_follow_arcmd() {
        let doc = Path::new("D:/vault/notes/Plan.md");
        assert_eq!(
            asset_dir_for(doc, "assets", ""),
            (PathBuf::from("D:/vault/notes/assets"), "assets".to_string())
        );
        assert_eq!(
            asset_dir_for(doc, "assets-subdir", "assets"),
            (
                PathBuf::from("D:/vault/notes/assets/Plan"),
                "assets/Plan".to_string()
            )
        );
        assert_eq!(
            asset_dir_for(doc, "per-doc", "assets"),
            (
                PathBuf::from("D:/vault/notes/Plan.assets"),
                "Plan.assets".to_string()
            )
        );
        // 文档名以点开头时 assets-subdir 退回默认（ArcMD vault.go DocAssetSubdirName）。
        let dot = Path::new("D:/vault/notes/.隐藏.md");
        assert_eq!(asset_dir_for(dot, "assets-subdir", "assets").1, "assets");
        // URL 转义照 imagePathEscaper：% 要先于其它字符编码。
        assert_eq!(
            escape_image_path("assets/我的 图#1?.png"),
            "assets/我的%20图%231%3F.png"
        );
        assert_eq!(escape_image_path("a%20b.png"), "a%2520b.png");
        assert_eq!(asset_dir_for(doc, "", "assets").1, "assets");
        // 自定义默认附件目录名（ArcMD CleanAssetsDirName / AssetsName）：非法的名字退回 assets。
        assert_eq!(clean_assets_dir_name(" 图片 "), "图片");
        assert_eq!(clean_assets_dir_name("assets"), "assets");
        assert_eq!(clean_assets_dir_name(".keep"), "assets");
        assert_eq!(clean_assets_dir_name("a/b"), "assets");
        assert_eq!(clean_assets_dir_name("pics.assets"), "assets");
        assert_eq!(
            asset_dir_for(doc, "assets", "图片"),
            (PathBuf::from("D:/vault/notes/图片"), "图片".to_string())
        );
        assert_eq!(
            asset_dir_for(doc, "assets-subdir", "图片"),
            (
                PathBuf::from("D:/vault/notes/图片/Plan"),
                "图片/Plan".to_string()
            )
        );
        // per-doc 不受默认名影响（ArcMD 里 per-doc 用文档名 .assets）。
        assert_eq!(asset_dir_for(doc, "per-doc", "图片").1, "Plan.assets");
    }

    #[test]
    fn prune_empty_attachment_dirs_follows_arcmd() {
        let vault = std::env::temp_dir().join(format!("kn-prune-{}", std::process::id()));
        let _ = fs::remove_dir_all(&vault);
        fs::create_dir_all(vault.join("assets").join("子").join("更深")).unwrap();
        fs::create_dir_all(vault.join("笔记.assets").join("子")).unwrap();
        fs::create_dir_all(vault.join("图片").join("深")).unwrap();
        fs::create_dir_all(vault.join("普通")).unwrap();
        fs::write(vault.join("assets").join("子").join("更深").join("空.png"), b"a").unwrap();
        fs::write(vault.join("assets").join("子").join("留.png"), b"b").unwrap();
        fs::write(vault.join("笔记.assets").join("子").join("孤.png"), b"c").unwrap();
        fs::write(vault.join("图片").join("深").join("图.png"), b"d").unwrap();
        fs::write(vault.join("普通").join("空.png"), b"e").unwrap();
        fs::remove_file(vault.join("assets").join("子").join("更深").join("空.png")).unwrap();
        fs::remove_file(vault.join("笔记.assets").join("子").join("孤.png")).unwrap();
        fs::remove_file(vault.join("图片").join("深").join("图.png")).unwrap();
        fs::remove_file(vault.join("普通").join("空.png")).unwrap();
        let vs = vault.to_string_lossy().into_owned();

        // 空的「更深」收掉；assets/子 还有 留.png，所以停在那里不动。
        let removed = prune_empty_attachment_dirs(
            vs.clone(),
            vec!["assets/子/更深/空.png".to_string()],
            "assets".to_string(),
        )
        .unwrap();
        assert_eq!(removed, vec!["assets/子/更深"]);
        assert!(!vault.join("assets").join("子").join("更深").exists());
        assert!(vault.join("assets").join("子").join("留.png").exists());

        // *.assets 与自定义默认目录名也认；普通目录（不是附件目录）哪怕空了也不动。
        let removed = prune_empty_attachment_dirs(
            vs.clone(),
            vec![
                "笔记.assets/子/孤.png".to_string(),
                "图片/深/图.png".to_string(),
                "普通/空.png".to_string(),
            ],
            "图片".to_string(),
        )
        .unwrap();
        assert_eq!(
            removed,
            vec![
                "笔记.assets/子".to_string(),
                "图片/深".to_string(),
                "笔记.assets".to_string(),
                "图片".to_string()
            ]
        );
        assert!(!vault.join("笔记.assets").exists());
        assert!(!vault.join("图片").exists());
        assert!(vault.join("普通").exists());

        // 越界的 rel 一律不碰。
        let removed = prune_empty_attachment_dirs(
            vs,
            vec!["../外部/x.png".to_string()],
            "assets".to_string(),
        )
        .unwrap();
        assert!(removed.is_empty());
        let _ = fs::remove_dir_all(&vault);
    }
}
