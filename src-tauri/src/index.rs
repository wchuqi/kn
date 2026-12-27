//! 库索引：内存里的笔记索引、全文搜索、双链解析与标签统计。
//!
//! - [`IndexState`] 是交给 Tauri 托管的状态（`Mutex<Inner>` + 监听器句柄）。
//! - [`Inner`] 存笔记本体和四张派生表（key→路径、stem→路径、链接 key→来源笔记、标签→计数），
//!   全部可以增量更新，所以保存一篇笔记只需要重算这一篇。
//! - 解析、搜索、链接解析都不依赖 Tauri，单元测试直接调用。

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::watcher::{self, WatcherHandle};
use crate::{is_ignored_dir_name, is_ignored_rel, is_ignored_segment, is_markdown, mtime_ms};

/// 超过这个大小的文件只按标题索引，不读内容。
const MAX_INDEX_BYTES: u64 = 16 * 1024 * 1024;
/// 预览最多取多少个字符。
const PREVIEW_MAX_CHARS: usize = 160;
/// 搜索片段最多取多少个字符（围绕命中处截取）。
const SNIPPET_MAX_CHARS: usize = 200;
/// 每个词在正文里最多计多少次命中。
const MAX_BODY_HITS: u32 = 50;
/// 每个文件最多返回几行片段。
const MAX_SNIPPETS: usize = 3;
/// 每个反向链接最多返回几行上下文。
const MAX_BACKLINK_CONTEXTS: usize = 3;
/// 前端自己写完文件后，监听器在这么多秒内忽略这个路径。
const SELF_WRITE_TTL: Duration = Duration::from_secs(5);

/// 监听器把一批变化告诉前端时用的事件名。
pub const VAULT_CHANGED_EVENT: &str = "vault-changed";

// ───────────────────────── 对外的 JSON 形状 ─────────────────────────

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct IndexStatus {
    pub vault: Option<String>,
    pub total: usize,
    pub indexed: usize,
    pub ready: bool,
    pub error: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct NoteSummary {
    pub path: String,
    pub rel: String,
    pub title: String,
    pub mtime_ms: u64,
    pub words: u32,
}

/// 一行片段。`start`/`end` 是 `text` 里的 UTF-16 码元下标（从 0 开始，右开），
/// 前端直接 `text.slice(start, end)` 就能拿到命中的词。
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SearchMatch {
    pub line: u32,
    pub text: String,
    pub start: usize,
    pub end: usize,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub path: String,
    pub rel: String,
    pub title: String,
    pub score: u32,
    pub preview: String,
    pub matches: Vec<SearchMatch>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SearchResponse {
    pub elapsed_ms: f64,
    pub ready: bool,
    pub total: usize,
    pub truncated: bool,
    pub hits: Vec<SearchHit>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Backlink {
    pub path: String,
    pub rel: String,
    pub title: String,
    pub contexts: Vec<SearchMatch>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedLink {
    pub target: String,
    pub path: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct GraphNode {
    pub path: String,
    pub rel: String,
    pub title: String,
    pub degree: usize,
    /// 笔记的标签：图谱详情与按标签搜索用。
    pub tags: Vec<String>,
    pub words: u32,
    pub mtime_ms: u64,
    /// 本次搜索命中（含正文命中，前端没有正文，靠后端这一位点亮）。
    pub matched: bool,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct GraphEdge {
    pub source: String,
    pub target: String,
    pub count: usize,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct GraphData {
    pub nodes: Vec<GraphNode>,
    pub edges: Vec<GraphEdge>,
    pub total_nodes: usize,
    pub total_edges: usize,
    pub truncated: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TagCount {
    pub tag: String,
    pub count: usize,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct VaultChange {
    pub path: String,
    pub rel: String,
    /// `"created" | "modified" | "removed"`
    pub kind: &'static str,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct VaultChanged {
    pub changes: Vec<VaultChange>,
    pub structural: bool,
}

// ───────────────────────── 笔记与派生表 ─────────────────────────

/// 一处 `[[...]]` 链接。`start`/`end` 是相对 `line_start` 的字节偏移，正好盖住 `[[...]]`。
#[derive(Clone, Debug)]
struct LinkRef {
    key: String,
    line: u32,
    line_start: u32,
    start: u32,
    end: u32,
}

struct Note {
    path: String,
    rel: String,
    rel_lower: String,
    key: String,
    stem: String,
    title: String,
    title_lower: String,
    mtime_ms: u64,
    size: u64,
    words: u32,
    content: String,
    lower: String,
    preview: String,
    links: Vec<LinkRef>,
    tags: Vec<String>,
    /// 原始大小写的标题文本；搜索用的是下面那份小写副本。
    #[allow(dead_code)]
    headings: Vec<String>,
    headings_lower: Vec<String>,
}

/// stem 表里的一项：按（目录层数, rel）排好，最短的路径在最前。
type StemEntry = (u32, String, String);

pub struct Inner {
    vault: Option<PathBuf>,
    total: usize,
    indexed: usize,
    ready: bool,
    error: Option<String>,
    /// 每次 `start_index` / `rebuild_index` / `stop_index` 加一，后台线程据此判断自己是否过期。
    pub(crate) generation: u64,
    /// 后台扫描进行中；这时监听器只记脏，不动索引。
    pub(crate) scanning: bool,
    pub(crate) watch_dirty: bool,
    notes: HashMap<String, Note>,
    by_key: HashMap<String, String>,
    by_stem: HashMap<String, Vec<StemEntry>>,
    by_link: HashMap<String, Vec<String>>,
    tags: HashMap<String, usize>,
    self_written: HashMap<String, Instant>,
}

impl Default for Inner {
    fn default() -> Self {
        Self {
            vault: None,
            total: 0,
            indexed: 0,
            ready: false,
            error: None,
            generation: 0,
            scanning: false,
            watch_dirty: false,
            notes: HashMap::new(),
            by_key: HashMap::new(),
            by_stem: HashMap::new(),
            by_link: HashMap::new(),
            tags: HashMap::new(),
            self_written: HashMap::new(),
        }
    }
}

impl Inner {
    /// 清空索引，换一个库（`None` 表示停止索引）。代数加一，过期线程自行退出。
    fn reset(&mut self, vault: Option<PathBuf>) {
        self.vault = vault;
        self.total = 0;
        self.indexed = 0;
        self.ready = false;
        self.error = None;
        self.scanning = true;
        self.watch_dirty = false;
        self.notes.clear();
        self.by_key.clear();
        self.by_stem.clear();
        self.by_link.clear();
        self.tags.clear();
        self.self_written.clear();
        self.generation += 1;
    }

    fn insert_note(&mut self, note: Note) {
        let pk = path_key(&note.path);
        if let Some(old) = self.notes.remove(&pk) {
            self.unindex(&pk, &old);
        }
        self.index(&pk, &note);
        self.notes.insert(pk, note);
    }

    fn remove_note(&mut self, pk: &str) -> Option<Note> {
        let note = self.notes.remove(pk)?;
        self.unindex(pk, &note);
        Some(note)
    }

    fn index(&mut self, pk: &str, note: &Note) {
        self.by_key.insert(note.key.clone(), pk.to_string());

        let depth = depth_of(&note.rel);
        let entry: StemEntry = (depth, note.rel.clone(), pk.to_string());
        let bucket = self.by_stem.entry(note.stem.clone()).or_default();
        let pos = bucket.partition_point(|e| (e.0, e.1.as_str()) <= (entry.0, entry.1.as_str()));
        bucket.insert(pos, entry);

        for link in &note.links {
            let sources = self.by_link.entry(link.key.clone()).or_default();
            if !sources.iter().any(|p| p == pk) {
                sources.push(pk.to_string());
            }
        }

        for tag in &note.tags {
            *self.tags.entry(tag.clone()).or_insert(0) += 1;
        }
    }

    fn unindex(&mut self, pk: &str, note: &Note) {
        if self.by_key.get(&note.key).is_some_and(|p| p == pk) {
            self.by_key.remove(&note.key);
        }
        if let Some(bucket) = self.by_stem.get_mut(&note.stem) {
            bucket.retain(|e| e.2 != pk);
            if bucket.is_empty() {
                self.by_stem.remove(&note.stem);
            }
        }
        for link in &note.links {
            if let Some(sources) = self.by_link.get_mut(&link.key) {
                sources.retain(|p| p != pk);
                if sources.is_empty() {
                    self.by_link.remove(&link.key);
                }
            }
        }
        for tag in &note.tags {
            if let Some(count) = self.tags.get_mut(tag) {
                *count = count.saturating_sub(1);
                if *count == 0 {
                    self.tags.remove(tag);
                }
            }
        }
    }

    fn mark_self_written(&mut self, pk: String) {
        let now = Instant::now();
        self.self_written
            .retain(|_, t| now.duration_since(*t) < SELF_WRITE_TTL);
        self.self_written.insert(pk, now);
    }

    fn is_self_written(&self, pk: &str, now: Instant) -> bool {
        self.self_written
            .get(pk)
            .is_some_and(|t| now.duration_since(*t) < SELF_WRITE_TTL)
    }

    /// Obsidian 式解析：精确 key → stem（最短路径）→ 后缀（最短路径）。
    fn resolve_key(&self, key: &str) -> Option<&str> {
        if key.is_empty() {
            return None;
        }
        if let Some(pk) = self.by_key.get(key) {
            if let Some(note) = self.notes.get(pk) {
                return Some(note.path.as_str());
            }
        }
        if let Some(bucket) = self.by_stem.get(key) {
            if let Some(entry) = bucket.first() {
                if let Some(note) = self.notes.get(&entry.2) {
                    return Some(note.path.as_str());
                }
            }
        }
        if !key.contains('/') {
            return None;
        }
        let needle = format!("/{key}");
        let mut best: Option<&Note> = None;
        for (k, pk) in &self.by_key {
            if k.len() <= key.len() || !k.ends_with(&needle) {
                continue;
            }
            let Some(note) = self.notes.get(pk) else {
                continue;
            };
            let better = match best {
                None => true,
                Some(b) => (depth_of(&note.rel), note.rel.as_str()) < (depth_of(&b.rel), b.rel.as_str()),
            };
            if better {
                best = Some(note);
            }
        }
        best.map(|n| n.path.as_str())
    }

    fn status(&self) -> IndexStatus {
        IndexStatus {
            vault: self
                .vault
                .as_ref()
                .map(|v| v.to_string_lossy().into_owned()),
            total: self.total,
            indexed: self.indexed,
            ready: self.ready,
            error: self.error.clone(),
        }
    }

    fn list_notes(&self) -> Vec<NoteSummary> {
        let mut notes: Vec<&Note> = self.notes.values().collect();
        notes.sort_by(|a, b| {
            a.rel_lower
                .cmp(&b.rel_lower)
                .then_with(|| a.rel.cmp(&b.rel))
        });
        notes
            .into_iter()
            .map(|n| NoteSummary {
                path: n.path.clone(),
                rel: n.rel.clone(),
                title: n.title.clone(),
                mtime_ms: n.mtime_ms,
                words: n.words,
            })
            .collect()
    }

    fn list_tags(&self) -> Vec<TagCount> {
        let mut out: Vec<TagCount> = self
            .tags
            .iter()
            .map(|(tag, count)| TagCount {
                tag: tag.clone(),
                count: *count,
            })
            .collect();
        out.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.tag.cmp(&b.tag)));
        out
    }

    fn resolve_links(&self, targets: &[String]) -> Vec<ResolvedLink> {
        targets
            .iter()
            .map(|target| ResolvedLink {
                target: target.clone(),
                path: self
                    .resolve_key(&normalize_key(target))
                    .map(|p| p.to_string()),
            })
            .collect()
    }

    fn backlinks(&self, path: &str) -> Vec<Backlink> {
        let pk = path_key(path);
        let Some(target) = self.notes.get(&pk) else {
            return Vec::new();
        };

        // 能解析到目标笔记的链接 key，只可能是目标 key 在 `/` 边界上的各个后缀。
        let mut candidates: Vec<&str> = vec![target.key.as_str()];
        for (i, b) in target.key.bytes().enumerate() {
            if b == b'/' {
                candidates.push(&target.key[i + 1..]);
            }
        }

        let mut grouped: HashMap<&str, Vec<&LinkRef>> = HashMap::new();
        for cand in candidates {
            let Some(sources) = self.by_link.get(cand) else {
                continue;
            };
            if self.resolve_key(cand) != Some(target.path.as_str()) {
                continue;
            }
            for source in sources {
                if source == &pk {
                    continue; // 自己链自己不算反向链接
                }
                let Some(note) = self.notes.get(source) else {
                    continue;
                };
                let entry = grouped.entry(source.as_str()).or_default();
                for link in &note.links {
                    if link.key == cand {
                        entry.push(link);
                    }
                }
            }
        }

        let mut out: Vec<Backlink> = grouped
            .into_iter()
            .filter_map(|(source, links)| {
                let note = self.notes.get(source)?;
                Some(Backlink {
                    path: note.path.clone(),
                    rel: note.rel.clone(),
                    title: note.title.clone(),
                    contexts: build_contexts(note, &links, MAX_BACKLINK_CONTEXTS),
                })
            })
            .collect();
        out.sort_by(|a, b| {
            a.rel.to_lowercase()
                .cmp(&b.rel.to_lowercase())
                .then_with(|| a.rel.cmp(&b.rel))
        });
        out
    }

    fn graph_data(&self, query: &str, node_limit: usize, edge_limit: usize) -> GraphData {
        let mut pairs: HashMap<(&str, &str), usize> = HashMap::new();
        let mut resolved = HashMap::<&str, Option<&str>>::new();
        for source in self.notes.values() {
            for link in &source.links {
                let target = *resolved
                    .entry(&link.key)
                    .or_insert_with(|| self.resolve_key(&link.key));
                let Some(target_path) = target else {
                    continue;
                };
                if target_path == source.path {
                    continue;
                }
                *pairs.entry((&source.path, target_path)).or_default() += 1;
            }
        }

        let total_edges = pairs.len();
        let mut degrees: HashMap<&str, usize> = HashMap::new();
        for &(source, target) in pairs.keys() {
            *degrees.entry(source).or_default() += 1;
            *degrees.entry(target).or_default() += 1;
        }

        let total_nodes = self.notes.len();
        let query = query.trim().to_lowercase();
        let matching = if query.is_empty() {
            HashSet::new()
        } else {
            self.notes
                .values()
                .filter(|note| {
                    note.title_lower.contains(&query)
                        || note.rel_lower.contains(&query)
                        || note.lower.contains(&query)
                        || note
                            .tags
                            .iter()
                            .any(|tag| tag.to_lowercase().contains(&query))
                })
                .map(|note| note.path.as_str())
                .collect::<HashSet<_>>()
        };
        let neighbors = if matching.is_empty() {
            HashSet::new()
        } else {
            pairs
                .keys()
                .filter_map(|&(source, target)| {
                    if matching.contains(source) {
                        Some(target)
                    } else if matching.contains(target) {
                        Some(source)
                    } else {
                        None
                    }
                })
                .collect::<HashSet<_>>()
        };
        let mut notes = self.notes.values().collect::<Vec<_>>();
        let degree = |note: &Note| degrees.get(note.path.as_str()).copied().unwrap_or(0);
        notes.sort_by(|left, right| {
            matching
                .contains(right.path.as_str())
                .cmp(&matching.contains(left.path.as_str()))
                .then_with(|| {
                    neighbors
                        .contains(right.path.as_str())
                        .cmp(&neighbors.contains(left.path.as_str()))
                })
                .then_with(|| degree(right).cmp(&degree(left)))
                .then_with(|| left.rel_lower.cmp(&right.rel_lower))
                .then_with(|| left.rel.cmp(&right.rel))
        });
        notes.truncate(node_limit);
        let selected = notes
            .iter()
            .map(|note| note.path.as_str())
            .collect::<HashSet<_>>();
        let nodes = notes
            .into_iter()
            .map(|note| GraphNode {
                path: note.path.clone(),
                rel: note.rel.clone(),
                title: note.title.clone(),
                degree: degree(note),
                tags: note.tags.clone(),
                words: note.words,
                mtime_ms: note.mtime_ms,
                matched: matching.contains(note.path.as_str()),
            })
            .collect::<Vec<_>>();

        let mut ranked = pairs
            .into_iter()
            .filter(|((source, target), _)| selected.contains(source) && selected.contains(target))
            .collect::<Vec<_>>();
        ranked.sort_unstable_by_key(|&(pair, count)| (std::cmp::Reverse(count), pair));
        let edges = ranked
            .into_iter()
            .take(edge_limit)
            .map(|((source, target), count)| GraphEdge {
                source: source.to_owned(),
                target: target.to_owned(),
                count,
            })
            .collect::<Vec<_>>();

        GraphData {
            truncated: nodes.len() < total_nodes || edges.len() < total_edges,
            nodes,
            edges,
            total_nodes,
            total_edges,
        }
    }

    fn search(&self, query: &str, limit: usize) -> SearchResponse {
        let started = Instant::now();

        let mut text_terms: Vec<String> = Vec::new();
        let mut tag_filters: Vec<String> = Vec::new();
        let mut path_filters: Vec<String> = Vec::new();
        for token in query.split_whitespace() {
            let lower = token.to_lowercase();
            if let Some(rest) = lower.strip_prefix("tag:") {
                let tag = rest.strip_prefix('#').unwrap_or(rest).trim();
                if !tag.is_empty() {
                    tag_filters.push(tag.to_string());
                }
            } else if let Some(rest) = lower.strip_prefix("path:") {
                let needle = rest.trim();
                if !needle.is_empty() {
                    path_filters.push(needle.to_string());
                }
            } else {
                text_terms.push(lower);
            }
        }

        let has_filters = !tag_filters.is_empty() || !path_filters.is_empty();
        let mut cands: Vec<Cand<'_>> = Vec::new();

        if !text_terms.is_empty() || has_filters {
            for note in self.notes.values() {
                if !tag_filters.is_empty()
                    && !tag_filters
                        .iter()
                        .all(|t| note.tags.iter().any(|nt| nt == t))
                {
                    continue;
                }
                if !path_filters.is_empty()
                    && !path_filters
                        .iter()
                        .all(|p| note.rel_lower.contains(p.as_str()))
                {
                    continue;
                }
                if text_terms.is_empty() {
                    cands.push(Cand {
                        note,
                        score: 1,
                        body_term: None,
                    });
                    continue;
                }

                let mut score: u32 = 0;
                let mut body_term: Option<usize> = None;
                let mut matched_all = true;
                for (ti, term) in text_terms.iter().enumerate() {
                    let term = term.as_str();
                    let mut term_score: u32 = 0;
                    let mut found = false;
                    if note.title_lower.contains(term) {
                        term_score += 100;
                        found = true;
                    }
                    if note.headings_lower.iter().any(|h| h.contains(term)) {
                        term_score += 30;
                        found = true;
                    }
                    if note.rel_lower.contains(term) {
                        term_score += 20;
                        found = true;
                    }
                    let body_hits = count_occurrences(&note.lower, term, MAX_BODY_HITS);
                    if body_hits > 0 {
                        term_score += body_hits;
                        found = true;
                        if body_term.is_none() {
                            body_term = Some(ti);
                        }
                    }
                    if !found {
                        matched_all = false;
                        break;
                    }
                    score += term_score;
                }
                if matched_all {
                    cands.push(Cand {
                        note,
                        score,
                        body_term,
                    });
                }
            }
        }

        let total = cands.len();
        let truncated = total > limit;
        let by_rank = |a: &Cand, b: &Cand| {
            b.score
                .cmp(&a.score)
                .then_with(|| a.note.rel_lower.cmp(&b.note.rel_lower))
                .then_with(|| a.note.rel.cmp(&b.note.rel))
        };
        // 只排前 `limit` 个：先线性时间选出头部，再对头部排序。
        if truncated && limit > 0 {
            cands.select_nth_unstable_by(limit - 1, by_rank);
            cands.truncate(limit);
        }
        cands.sort_by(by_rank);

        let mut hits: Vec<SearchHit> = Vec::new();
        for cand in cands.iter().take(limit) {
            let note = cand.note;
            let matches = match cand.body_term {
                Some(ti) => snippets(&note.content, &text_terms[ti], MAX_SNIPPETS),
                None => Vec::new(),
            };
            hits.push(SearchHit {
                path: note.path.clone(),
                rel: note.rel.clone(),
                title: note.title.clone(),
                score: cand.score,
                preview: note.preview.clone(),
                matches,
            });
        }

        let elapsed = started.elapsed();
        SearchResponse {
            elapsed_ms: (elapsed.as_secs_f64() * 1_000_000.0).round() / 1000.0,
            ready: self.ready,
            total,
            truncated,
            hits,
        }
    }

    /// AI 面板用的检索：拿一整句话去找相关笔记。
    ///
    /// 和搜索框的 `search` 不一样：`search` 要求每个词都命中，适合精确搜索；
    /// 这里只要命中一部分就进候选，再按「命中位置 + 词的稀有度」加权——
    /// 提问里“帮我”“总结”这类词到处都有，不该压过“琥珀计划”这种真正的关键词。
    fn ai_search(&self, query: &str, limit: usize) -> SearchResponse {
        let started = Instant::now();
        let terms = ai_terms(query);
        if terms.is_empty() {
            return SearchResponse {
                elapsed_ms: 0.0,
                ready: self.ready,
                total: 0,
                truncated: false,
                hits: Vec::new(),
            };
        }

        // 文档频率：同样命中一次，出现在很多篇里的词没有只出现在一两篇里的词值钱。
        let mut df = vec![0u32; terms.len()];
        for note in self.notes.values() {
            for (i, term) in terms.iter().enumerate() {
                if note.title_lower.contains(term.as_str())
                    || note.rel_lower.contains(term.as_str())
                    || note.headings_lower.iter().any(|h| h.contains(term.as_str()))
                    || note.lower.contains(term.as_str())
                {
                    df[i] += 1;
                }
            }
        }

        let mut cands: Vec<(u32, &Note, Vec<(u32, usize)>)> = Vec::new();
        for note in self.notes.values() {
            let mut score: u32 = 0;
            let mut matched: Vec<(u32, usize)> = Vec::new();
            for (i, term) in terms.iter().enumerate() {
                let term = term.as_str();
                let mut term_score: u32 = 0;
                if note.title_lower.contains(term) {
                    term_score += 80;
                }
                if note.headings_lower.iter().any(|h| h.contains(term)) {
                    term_score += 16;
                }
                if note.rel_lower.contains(term) {
                    term_score += 8;
                }
                term_score += count_occurrences(&note.lower, term, 8) * 4;
                if term_score == 0 {
                    continue;
                }
                let weight = (200 / (1 + df[i])).max(1);
                let weighted = term_score.saturating_mul(weight);
                score = score.saturating_add(weighted);
                matched.push((weighted, i));
            }
            if score > 0 {
                matched.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
                cands.push((score, note, matched));
            }
        }

        let total = cands.len();
        let truncated = total > limit;
        let by_rank = |a: &(u32, &Note, Vec<(u32, usize)>), b: &(u32, &Note, Vec<(u32, usize)>)| {
            b.0.cmp(&a.0)
                .then_with(|| a.1.rel_lower.cmp(&b.1.rel_lower))
                .then_with(|| a.1.rel.cmp(&b.1.rel))
        };
        if truncated && limit > 0 {
            cands.select_nth_unstable_by(limit - 1, by_rank);
            cands.truncate(limit);
        }
        cands.sort_by(by_rank);

        let mut hits: Vec<SearchHit> = Vec::new();
        for (score, note, matched) in cands.iter().take(limit) {
            let mut seen_lines: Vec<u32> = Vec::new();
            let mut matches: Vec<SearchMatch> = Vec::new();
            for (_, ti) in matched.iter().take(2) {
                for piece in snippets(&note.content, &terms[*ti], 2) {
                    if matches.len() >= MAX_SNIPPETS || seen_lines.contains(&piece.line) {
                        continue;
                    }
                    seen_lines.push(piece.line);
                    matches.push(piece);
                }
            }
            hits.push(SearchHit {
                path: note.path.clone(),
                rel: note.rel.clone(),
                title: note.title.clone(),
                score: *score,
                preview: note.preview.clone(),
                matches,
            });
        }

        let elapsed = started.elapsed();
        SearchResponse {
            elapsed_ms: (elapsed.as_secs_f64() * 1_000_000.0).round() / 1000.0,
            ready: self.ready,
            total,
            truncated,
            hits,
        }
    }
}

struct Cand<'a> {
    note: &'a Note,
    score: u32,
    /// 第一个在正文里出现的词（按查询顺序），片段就用它。
    body_term: Option<usize>,
}

// ───────────────────────── 托管状态 ─────────────────────────

pub struct IndexState {
    inner: Mutex<Inner>,
    watcher: Mutex<Option<WatcherHandle>>,
}

impl Default for IndexState {
    fn default() -> Self {
        Self::new()
    }
}

impl IndexState {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(Inner::default()),
            watcher: Mutex::new(None),
        }
    }

    /// 拿锁；即使锁被毒化也继续用，索引坏了可以重建，命令不该跟着崩。
    pub fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn status(&self) -> IndexStatus {
        self.lock().status()
    }

    pub fn stop_watcher(&self) {
        let handle = self
            .watcher
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take();
        if let Some(mut handle) = handle {
            handle.stop();
        }
    }

    /// 同步扫描一个库（测试和基准用；命令走后台线程）。
    #[allow(dead_code)]
    pub fn scan_now(&self, vault: &Path) -> Result<(), String> {
        let generation = {
            let mut inner = self.lock();
            inner.reset(Some(vault.to_path_buf()));
            inner.generation
        };
        scan_vault(self, vault, generation, None)
    }

    pub fn search(&self, query: &str, limit: usize) -> SearchResponse {
        self.lock().search(query, limit)
    }

    pub fn ai_search(&self, query: &str, limit: usize) -> SearchResponse {
        self.lock().ai_search(query, limit)
    }

    pub fn backlinks(&self, path: &str) -> Vec<Backlink> {
        self.lock().backlinks(path)
    }

    pub fn list_notes(&self) -> Vec<NoteSummary> {
        self.lock().list_notes()
    }

    pub fn list_tags(&self) -> Vec<TagCount> {
        self.lock().list_tags()
    }

    pub fn resolve_links(&self, targets: &[String]) -> Vec<ResolvedLink> {
        self.lock().resolve_links(targets)
    }

    pub fn graph_data(&self, query: &str) -> GraphData {
        self.lock().graph_data(query, 10_000, 50_000)
    }

    /// 用给定内容更新一篇笔记（不重读文件），并标记为“自己写的”。
    pub fn upsert(&self, path: &str, content: &str) -> bool {
        let mut inner = self.lock();
        let Some(vault) = inner.vault.clone() else {
            return false;
        };
        let p = PathBuf::from(path);
        let Some(rel) = rel_from(&vault, &p) else {
            return false;
        };
        if !is_markdown(&p) || is_ignored_rel(&rel) {
            return false;
        }
        let (mtime, size) = match fs::metadata(&p) {
            Ok(meta) => (mtime_ms(&meta).unwrap_or(0), meta.len()),
            Err(_) => (now_ms(), content.len() as u64),
        };
        let note = build_note_from(&p, &vault, &rel, mtime, size, content.to_string());
        let pk = path_key(path);
        inner.insert_note(note);
        inner.mark_self_written(pk);
        true
    }

    /// 从索引里去掉一个路径（测试和监听器用）。
    #[allow(dead_code)]
    pub fn remove(&self, path: &str) -> bool {
        let pk = path_key(path);
        let mut inner = self.lock();
        let removed = inner.remove_note(&pk).is_some();
        if removed {
            inner.indexed = inner.notes.len();
            inner.total = inner.notes.len();
        }
        removed
    }

    /// 全量同步：重新走一遍库，只重读 (mtime, size) 变了的文件。
    pub fn full_sync(&self, vault: &Path, app: Option<&AppHandle>) -> Vec<VaultChange> {
        let files = match walk_markdown(vault) {
            Ok(files) => files,
            Err(e) => {
                eprintln!("[kn] 全量同步失败：{e}");
                return Vec::new();
            }
        };
        let mut changes: Vec<VaultChange> = Vec::new();
        let mut structural = false;
        let mut seen: HashSet<String> = HashSet::with_capacity(files.len());

        for path in &files {
            let pstr = path.to_string_lossy().into_owned();
            let pk = path_key(&pstr);
            seen.insert(pk.clone());

            let known = self.lock().notes.get(&pk).map(|n| (n.mtime_ms, n.size));

            let unchanged = match (known, fs::metadata(path)) {
                (Some((mtime, size)), Ok(meta)) => {
                    mtime_ms(&meta).unwrap_or(0) == mtime && meta.len() == size
                }
                _ => false,
            };
            if unchanged {
                continue;
            }

            let Some(note) = build_note(path, vault) else {
                continue;
            };
            let (rel, note_path) = (note.rel.clone(), note.path.clone());
            let mut inner = self.lock();
            let changed = match inner.notes.get(&pk) {
                None => {
                    structural = true;
                    "created"
                }
                Some(old) => {
                    if old.content == note.content {
                        // 只是 mtime 变了，内容没变：更新元数据，不报告变化。
                        inner.insert_note(note);
                        continue;
                    }
                    "modified"
                }
            };
            inner.insert_note(note);
            drop(inner);
            changes.push(VaultChange {
                path: note_path,
                rel,
                kind: changed,
            });
        }

        let mut inner = self.lock();
        let gone: Vec<String> = inner
            .notes
            .keys()
            .filter(|pk| !seen.contains(*pk))
            .cloned()
            .collect();
        for pk in gone {
            if let Some(note) = inner.remove_note(&pk) {
                structural = true;
                changes.push(VaultChange {
                    path: note.path,
                    rel: note.rel,
                    kind: "removed",
                });
            }
        }
        inner.indexed = inner.notes.len();
        inner.total = inner.notes.len();
        drop(inner);

        emit_changes(app, changes.clone(), structural);
        changes
    }

    /// 只重读给定的几个文件。返回 `None` 表示有文件已经不存在，需要全量同步。
    pub fn refresh_files(
        &self,
        vault: &Path,
        paths: &[PathBuf],
        app: Option<&AppHandle>,
    ) -> Option<Vec<VaultChange>> {
        let now = Instant::now();
        let mut changes: Vec<VaultChange> = Vec::new();
        let mut structural = false;

        for path in paths {
            let pstr = path.to_string_lossy().into_owned();
            let pk = path_key(&pstr);
            if self.lock().is_self_written(&pk, now) {
                // 自己刚写过的文件：大小和修改时间都没变就跳过；变了说明别的程序
                // 在这期间又写过它，按外部改动处理（下面的内容比较会给出结论）。
                let untouched = {
                    let inner = self.lock();
                    match (inner.notes.get(&pk), fs::metadata(path)) {
                        (Some(old), Ok(meta)) => {
                            mtime_ms(&meta).unwrap_or(0) == old.mtime_ms && meta.len() == old.size
                        }
                        _ => false,
                    }
                };
                if untouched {
                    continue;
                }
            }
            if fs::metadata(path).is_err() {
                return None;
            }
            let Some(note) = build_note(path, vault) else {
                continue;
            };
            let (rel, note_path) = (note.rel.clone(), note.path.clone());
            let mut inner = self.lock();
            let kind = match inner.notes.get(&pk) {
                None => {
                    structural = true;
                    "created"
                }
                Some(old) => {
                    if old.content == note.content {
                        inner.insert_note(note);
                        continue;
                    }
                    "modified"
                }
            };
            inner.insert_note(note);
            inner.indexed = inner.notes.len();
            inner.total = inner.notes.len();
            drop(inner);
            changes.push(VaultChange {
                path: note_path,
                rel,
                kind,
            });
        }

        emit_changes(app, changes.clone(), structural);
        Some(changes)
    }
}

fn emit_changes(app: Option<&AppHandle>, changes: Vec<VaultChange>, structural: bool) {
    if changes.is_empty() {
        return;
    }
    if let Some(app) = app {
        if let Err(e) = app.emit(
            VAULT_CHANGED_EVENT,
            VaultChanged {
                changes,
                structural,
            },
        ) {
            eprintln!("[kn] 发送 {VAULT_CHANGED_EVENT} 失败：{e}");
        }
    }
}

// ───────────────────────── 扫描 ─────────────────────────

/// 走一遍库：先数出总数，再多线程读文件、解析、写回索引。
pub fn scan_vault(
    state: &IndexState,
    vault: &Path,
    generation: u64,
    app: Option<&AppHandle>,
) -> Result<(), String> {
    let files = match walk_markdown(vault) {
        Ok(files) => files,
        Err(e) => {
            let mut inner = state.lock();
            if inner.generation == generation {
                inner.error = Some(e.clone());
                inner.ready = false;
                inner.scanning = false;
            }
            return Err(e);
        }
    };

    {
        let mut inner = state.lock();
        if inner.generation != generation {
            return Ok(());
        }
        inner.total = files.len();
        inner.indexed = 0;
        inner.error = None;
    }

    let workers = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
        .clamp(1, 8)
        .min(files.len().max(1));
    let next = AtomicUsize::new(0);
    let files = &files;

    std::thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| {
                loop {
                    let i = next.fetch_add(1, Ordering::Relaxed);
                    if i >= files.len() {
                        break;
                    }
                    let note = build_note(&files[i], vault);
                    let mut inner = state.lock();
                    if inner.generation != generation {
                        return;
                    }
                    if let Some(note) = note {
                        inner.insert_note(note);
                    }
                    inner.indexed += 1;
                }
            });
        }
    });

    let dirty = {
        let mut inner = state.lock();
        if inner.generation != generation {
            return Ok(());
        }
        inner.scanning = false;
        inner.ready = true;
        inner.indexed = inner.notes.len();
        let dirty = inner.watch_dirty;
        inner.watch_dirty = false;
        dirty
    };

    // 扫描期间监听器记过脏：补一次全量同步，把扫描窗口里发生的改动追回来。
    if dirty {
        state.full_sync(vault, app);
    }
    Ok(())
}

/// 列出库里所有 Markdown 文件，跳过隐藏项、依赖 / 构建目录、符号链接和 junction。
pub fn walk_markdown(vault: &Path) -> Result<Vec<PathBuf>, String> {
    let mut out = Vec::new();
    let mut stack = vec![vault.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(e) if dir == vault => {
                // 根目录读不了：整个索引失败，命令会把错误报给前端。
                return Err(format!("无法读取目录 {}：{e}", dir.display()));
            }
            Err(e) => {
                // 子目录读不了（多半是权限）：跳过这一个，不影响其余笔记。
                eprintln!("[kn] 跳过无法读取的目录 {}：{e}", dir.display());
                continue;
            }
        };
        for entry in entries {
            let entry = match entry {
                Ok(entry) => entry,
                Err(e) => {
                    eprintln!("[kn] 跳过无法读取的目录项 {}：{e}", dir.display());
                    continue;
                }
            };
            let name = entry.file_name().to_string_lossy().into_owned();
            if is_ignored_segment(&name) {
                continue;
            }
            let Ok(file_type) = entry.file_type() else {
                continue;
            };
            if file_type.is_symlink() {
                continue;
            }
            let path = entry.path();
            if file_type.is_dir() {
                if is_ignored_dir_name(&name) || is_reparse_point(&path) {
                    continue;
                }
                stack.push(path);
            } else if is_markdown(&path) {
                if dir == vault && name.eq_ignore_ascii_case("README.md") {
                    continue;
                }
                out.push(path);
            }
        }
    }
    Ok(out)
}

#[cfg(windows)]
fn is_reparse_point(path: &Path) -> bool {
    use std::os::windows::fs::MetadataExt;
    fs::symlink_metadata(path)
        .map(|m| m.file_attributes() & 0x400 != 0) // FILE_ATTRIBUTE_REPARSE_POINT
        .unwrap_or(false)
}

#[cfg(not(windows))]
fn is_reparse_point(_path: &Path) -> bool {
    false
}

/// 读一个文件并建成索引项。读不了、非 UTF-8 或超过 16 MB 时只按标题索引。
fn build_note(path: &Path, vault: &Path) -> Option<Note> {
    let meta = fs::metadata(path).ok()?;
    let mtime = mtime_ms(&meta).unwrap_or(0);
    let size = meta.len();
    let rel = rel_from(vault, path)?;
    let content = if size > MAX_INDEX_BYTES {
        String::new()
    } else {
        match fs::read(path) {
            Ok(bytes) => match String::from_utf8(bytes) {
                Ok(text) => normalize_text(text),
                Err(_) => String::new(),
            },
            Err(_) => String::new(),
        }
    };
    Some(build_note_from(path, vault, &rel, mtime, size, content))
}

/// 首页字数口径（照 ArcMD internal/app/spacehome.go:3459 的 countHomeWords）：
/// 汉字 / 假名 / 谚文每个算 1 字；连续的字母数字算 1 个词；`'`、`’`、`-` 不拆词。
fn is_home_cjk(c: char) -> bool {
    matches!(c as u32, 0x4E00..=0x9FFF | 0x3400..=0x4DBF | 0x3040..=0x30FF | 0xAC00..=0xD7AF)
}

fn count_home_words(text: &str) -> u32 {
    let mut count = 0u32;
    let mut in_word = false;
    for c in text.chars() {
        if is_home_cjk(c) {
            count += 1;
            in_word = false;
        } else if c.is_alphanumeric() {
            if !in_word {
                count += 1;
                in_word = true;
            }
        } else if c != '\'' && c != '’' && c != '-' {
            in_word = false;
        }
    }
    count
}

fn build_note_from(
    path: &Path,
    _vault: &Path,
    rel: &str,
    mtime: u64,
    size: u64,
    content: String,
) -> Note {
    let file_name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().into_owned())
        .unwrap_or_default();
    let title = path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| file_name.clone());
    let key = if ext.is_empty() || rel.len() <= ext.len() + 1 {
        rel.to_lowercase()
    } else {
        rel[..rel.len() - ext.len() - 1].to_lowercase()
    };
    let parsed = parse_content(&content);
    let lower = content.to_lowercase();
    let title_lower = title.to_lowercase();
    let words = count_home_words(&content);
    Note {
        path: path.to_string_lossy().into_owned(),
        rel: rel.to_string(),
        rel_lower: rel.to_lowercase(),
        key,
        stem: title_lower.clone(),
        title,
        title_lower,
        mtime_ms: mtime,
        size,
        words,
        content,
        lower,
        preview: parsed.preview,
        links: parsed.links,
        tags: parsed.tags,
        headings_lower: parsed.headings.iter().map(|h| h.to_lowercase()).collect(),
        headings: parsed.headings,
    }
}

/// 去掉 BOM，CRLF 统一成 LF（和 `read_text_file` 一致）。
fn normalize_text(text: String) -> String {
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text).to_string();
    if text.contains("\r\n") {
        text.replace("\r\n", "\n")
    } else {
        text
    }
}

// ───────────────────────── 路径工具 ─────────────────────────

/// 索引里的键：Windows 上路径不区分大小写，也不区分 `/` 和 `\`。
fn path_key(path: &str) -> String {
    if cfg!(windows) {
        path.replace('/', "\\").to_lowercase()
    } else {
        path.to_string()
    }
}

/// 库内相对路径（正斜杠）。不在库里的路径返回 `None`。
pub fn rel_from(vault: &Path, path: &Path) -> Option<String> {
    let v = vault.to_string_lossy().replace('\\', "/");
    let v = v.trim_end_matches('/');
    let p = path.to_string_lossy().replace('\\', "/");
    if p.len() <= v.len() {
        return None;
    }
    if !p.as_bytes()[..v.len()].eq_ignore_ascii_case(v.as_bytes()) {
        return None;
    }
    if p.as_bytes()[v.len()] != b'/' {
        return None;
    }
    let rel = &p[v.len() + 1..];
    if rel.is_empty() {
        return None;
    }
    Some(rel.to_string())
}

fn depth_of(rel: &str) -> u32 {
    rel.matches('/').count() as u32
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

// ───────────────────────── 解析 ─────────────────────────

#[derive(Debug, Default)]
struct Parsed {
    links: Vec<LinkRef>,
    tags: Vec<String>,
    headings: Vec<String>,
    preview: String,
}

/// 解析一篇笔记的正文：链接、行内标签、标题和预览。
///
/// 跳过 frontmatter（编辑器把它当代码块渲染）、围栏代码块和行内代码。
fn parse_content(content: &str) -> Parsed {
    let mut parsed = Parsed::default();

    let (body_start, body_line_offset, fm_tags) = split_frontmatter(content);
    parsed.tags.extend(fm_tags);

    let mut in_fence = false;
    let mut fence_char = b'`';
    let mut fence_len = 0usize;
    let mut preview_done = false;

    for (line_start, line, no) in LineIter::new(&content[body_start..]) {
        let line_no = no + body_line_offset;
        let abs_start = body_start + line_start;

        if in_fence {
            if closes_fence(line, fence_char, fence_len) {
                in_fence = false;
            }
            continue;
        }
        if let Some((ch, len, _)) = fence_run(line) {
            in_fence = true;
            fence_char = ch;
            fence_len = len;
            continue;
        }

        let heading = parse_heading(line);
        if let Some(text) = heading {
            if !text.is_empty() {
                parsed.headings.push(text.to_string());
            }
        }

        if !preview_done && heading.is_none() && !line.trim().is_empty() {
            parsed.preview = truncate_chars(line.trim(), PREVIEW_MAX_CHARS);
            preview_done = true;
        }

        scan_line(line, abs_start, line_no, &mut parsed.links, &mut parsed.tags);
    }

    parsed.tags.sort();
    parsed.tags.dedup();
    parsed
}

/// 按行迭代：给出（行首字节偏移, 行内容, 行号从 1 开始）。
struct LineIter<'a> {
    rest: &'a str,
    pos: usize,
    no: u32,
}

impl<'a> LineIter<'a> {
    fn new(s: &'a str) -> Self {
        Self {
            rest: s,
            pos: 0,
            no: 0,
        }
    }
}

impl<'a> Iterator for LineIter<'a> {
    type Item = (usize, &'a str, u32);

    fn next(&mut self) -> Option<Self::Item> {
        if self.pos >= self.rest.len() {
            return None;
        }
        let start = self.pos;
        let end = self.rest[start..]
            .find('\n')
            .map(|i| start + i)
            .unwrap_or(self.rest.len());
        let line = &self.rest[start..end];
        self.pos = if end < self.rest.len() {
            end + 1
        } else {
            self.rest.len() + 1
        };
        self.no += 1;
        Some((start, line, self.no))
    }
}

/// 找出 frontmatter：返回（正文起点字节偏移, 正文第一行的行号, frontmatter 里的标签）。
/// 第一行不是 `---`，或者找不到结束的 `---`，都当作没有 frontmatter。
fn split_frontmatter(content: &str) -> (usize, u32, Vec<String>) {
    let mut lines = LineIter::new(content);
    let Some((_, first, _)) = lines.next() else {
        return (0, 0, Vec::new());
    };
    if !is_frontmatter_delim(first) {
        return (0, 0, Vec::new());
    }
    let mut pos = lines.pos;
    let mut no = 1u32;
    while pos < content.len() {
        let end = content[pos..]
            .find('\n')
            .map(|i| pos + i)
            .unwrap_or(content.len());
        let line = &content[pos..end];
        no += 1;
        if is_frontmatter_delim(line) {
            let block = &content[first_line_end(content)..pos];
            let mut tags = Vec::new();
            parse_frontmatter_tags(block, &mut tags);
            let body_start = if end < content.len() {
                end + 1
            } else {
                content.len()
            };
            return (body_start, no, tags);
        }
        if end >= content.len() {
            break;
        }
        pos = end + 1;
    }
    (0, 0, Vec::new())
}

fn first_line_end(content: &str) -> usize {
    content.find('\n').map(|i| i + 1).unwrap_or(content.len())
}

fn is_frontmatter_delim(line: &str) -> bool {
    !line.starts_with(' ') && !line.starts_with('\t') && line.trim_end() == "---"
}

/// frontmatter 里的 `tags:` / `tag:`：行内数组、逗号分隔，或下面跟着 `- item` 列表。
fn parse_frontmatter_tags(block: &str, tags: &mut Vec<String>) {
    let mut lines = block.lines().peekable();
    while let Some(line) = lines.next() {
        if line.starts_with(' ') || line.starts_with('\t') {
            continue; // 只认顶层的键
        }
        let Some((key, value)) = line.split_once(':') else {
            continue;
        };
        let key = key.trim();
        if !(key.eq_ignore_ascii_case("tags") || key.eq_ignore_ascii_case("tag")) {
            continue;
        }
        let value = value.trim();
        if value.is_empty() {
            while let Some(next) = lines.peek() {
                let trimmed = next.trim();
                let Some(item) = trimmed.strip_prefix('-') else {
                    break;
                };
                if !item.is_empty() && !item.starts_with(' ') && !item.starts_with('\t') {
                    break;
                }
                lines.next();
                push_tag(item, tags);
            }
        } else if let Some(inner) = value
            .strip_prefix('[')
            .and_then(|v| v.strip_suffix(']'))
        {
            for part in inner.split(',') {
                push_tag(part, tags);
            }
        } else {
            for part in value.split(',') {
                push_tag(part, tags);
            }
        }
    }
}

fn push_tag(raw: &str, tags: &mut Vec<String>) {
    let mut t = raw.trim();
    if t.len() >= 2
        && ((t.starts_with('"') && t.ends_with('"')) || (t.starts_with('\'') && t.ends_with('\'')))
    {
        t = t[1..t.len() - 1].trim();
    }
    let t = t.strip_prefix('#').unwrap_or(t).trim();
    if !t.is_empty() {
        tags.push(t.to_lowercase());
    }
}

/// 围栏：最多 3 个空格缩进，然后 3 个以上的 ``` 或 ~~~。
/// 返回（围栏字符, 长度, 围栏后面的内容）。
fn fence_run(line: &str) -> Option<(u8, usize, &str)> {
    let indent = line.len() - line.trim_start_matches(' ').len();
    if indent > 3 {
        return None;
    }
    let rest = &line[indent..];
    let bytes = rest.as_bytes();
    let ch = *bytes.first()?;
    if ch != b'`' && ch != b'~' {
        return None;
    }
    let run = bytes.iter().take_while(|b| **b == ch).count();
    if run < 3 {
        return None;
    }
    Some((ch, run, &rest[run..]))
}

fn closes_fence(line: &str, ch: u8, len: usize) -> bool {
    match fence_run(line) {
        Some((c, run, rest)) => c == ch && run >= len && rest.trim().is_empty(),
        None => false,
    }
}

/// ATX 标题：最多 3 个空格缩进，1–6 个 `#`，后面跟空格；去掉结尾的 `#`。
fn parse_heading(line: &str) -> Option<&str> {
    let indent = line.len() - line.trim_start_matches(' ').len();
    if indent > 3 {
        return None;
    }
    let rest = &line[indent..];
    let hashes = rest.bytes().take_while(|b| *b == b'#').count();
    if hashes == 0 || hashes > 6 {
        return None;
    }
    let after = &rest[hashes..];
    if !after.is_empty() && !after.starts_with(' ') && !after.starts_with('\t') {
        return None;
    }
    let text = after.trim();
    if text.is_empty() {
        return None;
    }
    // 结尾的 `#` 只有前面是空白才算收尾标记，`# C#` 的 `#` 是标题内容。
    let stripped = text.trim_end_matches('#');
    let text = if stripped.is_empty() {
        text // 整行都是 `#`：没有标题文字
    } else if stripped.len() != text.len()
        && stripped.chars().next_back().is_some_and(|c| c.is_whitespace())
    {
        stripped.trim_end()
    } else {
        text
    };
    Some(text)
}

fn truncate_chars(s: &str, max: usize) -> String {
    let mut out = String::new();
    for (i, ch) in s.chars().enumerate() {
        if i >= max {
            out.push('…');
            break;
        }
        out.push(ch);
    }
    out
}

/// 扫描一行：把行内代码摘出去，剩下的片段里找链接和标签。
fn scan_line(
    line: &str,
    line_start: usize,
    line_no: u32,
    links: &mut Vec<LinkRef>,
    tags: &mut Vec<String>,
) {
    let bytes = line.as_bytes();
    let mut i = 0usize;
    let mut seg_start = 0usize;
    let mut span: Option<usize> = None;
    while i < bytes.len() {
        if bytes[i] != b'`' {
            i += 1;
            continue;
        }
        let run_start = i;
        while i < bytes.len() && bytes[i] == b'`' {
            i += 1;
        }
        let run = i - run_start;
        match span {
            None => {
                scan_segment(
                    &line[seg_start..run_start],
                    seg_start,
                    line_start,
                    line_no,
                    seg_start == 0,
                    links,
                    tags,
                );
                span = Some(run);
            }
            Some(open) if open == run => {
                span = None;
                seg_start = i;
            }
            Some(_) => {}
        }
    }
    if span.is_none() {
        scan_segment(
            &line[seg_start..],
            seg_start,
            line_start,
            line_no,
            seg_start == 0,
            links,
            tags,
        );
    }
}

fn scan_segment(
    seg: &str,
    seg_base: usize,
    line_start: usize,
    line_no: u32,
    at_line_start: bool,
    links: &mut Vec<LinkRef>,
    tags: &mut Vec<String>,
) {
    let bytes = seg.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        match bytes[i] {
            b'[' => {
                if i + 1 < bytes.len()
                    && bytes[i + 1] == b'['
                    && let Some((end, target)) = parse_wikilink(seg, i)
                {
                    let key = normalize_key(target);
                    if !key.is_empty() {
                        links.push(LinkRef {
                            key,
                            line: line_no,
                            line_start: line_start as u32,
                            start: (seg_base + i) as u32,
                            end: (seg_base + end) as u32,
                        });
                    }
                    i = end;
                    continue;
                }
                i += 1;
            }
            b'#' => {
                let prev_ok = if i == 0 {
                    at_line_start
                } else {
                    prev_allows_tag(seg, i)
                };
                if prev_ok && let Some((end, tag)) = parse_tag(seg, i + 1) {
                    tags.push(tag);
                    i = end;
                    continue;
                }
                i += 1;
            }
            _ => i += 1,
        }
    }
}

/// `#` 前面必须是行首、空白，或 `([{「『（【《` 之一。
fn prev_allows_tag(seg: &str, i: usize) -> bool {
    match seg[..i].chars().next_back() {
        Some(c) => {
            c.is_whitespace()
                || matches!(c, '(' | '[' | '{' | '「' | '『' | '（' | '【' | '《')
        }
        None => false,
    }
}

/// `#` 后面的标签体：1 个以上的字母/数字/`_`/`-`/`/`，且至少有一个非数字字符。
fn parse_tag(seg: &str, start: usize) -> Option<(usize, String)> {
    let mut end = start;
    let mut has_non_digit = false;
    for (off, ch) in seg[start..].char_indices() {
        if !(ch.is_alphanumeric() || ch == '_' || ch == '-' || ch == '/') {
            break;
        }
        if !ch.is_numeric() {
            has_non_digit = true;
        }
        end = start + off + ch.len_utf8();
    }
    if end == start || !has_non_digit {
        return None;
    }
    Some((end, seg[start..end].to_lowercase()))
}

/// `[[target]]` 或 `[[target|alias]]`，等价于 JS 的
/// `/\[\[([^[\]\n|]+)(?:\|([^[\]\n]+))?\]\]/g`。返回（结束偏移, target）。
fn parse_wikilink(seg: &str, i: usize) -> Option<(usize, &str)> {
    let bytes = seg.as_bytes();
    let mut j = i + 2;
    while j < bytes.len() && !matches!(bytes[j], b'[' | b']' | b'|' | b'\n') {
        j += 1;
    }
    if j == i + 2 {
        return None;
    }
    if bytes[j..].starts_with(b"]]") {
        return Some((j + 2, &seg[i + 2..j]));
    }
    if bytes[j] == b'|' {
        let mut k = j + 1;
        while k < bytes.len() && !matches!(bytes[k], b'[' | b']' | b'\n') {
            k += 1;
        }
        if k == j + 1 {
            return None;
        }
        if bytes[k..].starts_with(b"]]") {
            return Some((k + 2, &seg[i + 2..j]));
        }
    }
    None
}

/// 链接目标的规范 key：`#` 之前的部分，去空白，反斜杠变 `/`，
/// 去掉开头的 `./` 和 `/`，去掉结尾的 `.md`/`.markdown`，转小写。
pub fn normalize_key(target: &str) -> String {
    let head = target.split('#').next().unwrap_or("").trim();
    let slashed = head.replace('\\', "/");
    let mut t = slashed.as_str();
    loop {
        if let Some(rest) = t.strip_prefix("./") {
            t = rest;
            continue;
        }
        if let Some(rest) = t.strip_prefix('/') {
            t = rest;
            continue;
        }
        break;
    }
    let lower = t.to_lowercase();
    let lower = lower
        .strip_suffix(".markdown")
        .or_else(|| lower.strip_suffix(".md"))
        .unwrap_or(&lower);
    lower.trim().to_string()
}

// ───────────────────────── 搜索片段 ─────────────────────────

fn count_occurrences(haystack: &str, needle: &str, cap: u32) -> u32 {
    if needle.is_empty() {
        return 0;
    }
    let mut count = 0u32;
    let mut start = 0usize;
    while count < cap {
        match haystack[start..].find(needle) {
            Some(i) => {
                count += 1;
                start += i + needle.len();
            }
            None => break,
        }
    }
    count
}

// ───────────────────────── AI 检索分词 ─────────────────────────

fn is_cjk(ch: char) -> bool {
    matches!(
        ch as u32,
        0x3040..=0x30FF       // 日文假名
        | 0x3400..=0x4DBF     // 中文扩展 A
        | 0x4E00..=0x9FFF     // 中文基本区
        | 0xAC00..=0xD7AF     // 韩文
        | 0xF900..=0xFAFF     // 兼容表意
    )
}

/// 提问里常见的词，命中它们不代表笔记相关，直接不参与打分。
const AI_STOP_TERMS: &[&str] = &[
    "帮我", "一下", "什么", "怎么", "怎样", "如何", "是否", "可以", "需要", "这个", "那个",
    "我们", "你们", "他们", "请问", "告诉", "总结", "归纳", "说明", "解释", "分析", "梳理",
    "整理", "提炼", "润色", "改写", "扩写", "续写", "翻译", "检查", "修改", "优化", "写一",
    "写段", "写篇", "一篇", "一段", "这句", "那段", "这段", "这篇", "那篇", "写这", "上面",
    "下面", "是有", "能不", "有没", "哪些", "有关", "关于", "以及", "还有", "是一",
    "我一", "你一", "他一",
];

fn push_ai_term(terms: &mut Vec<String>, term: String) {
    if term.chars().count() < 2 {
        return;
    }
    if AI_STOP_TERMS.contains(&term.as_str()) {
        return;
    }
    if terms.iter().any(|t| *t == term) {
        return;
    }
    terms.push(term);
}

fn flush_ai_cjk(terms: &mut Vec<String>, run: &mut Vec<char>) {
    if run.is_empty() {
        return;
    }
    if run.len() == 2 {
        push_ai_term(terms, run.iter().collect());
    } else if run.len() > 2 {
        // 中文不切词，用二元组：不管用户和笔记怎么断句，"琥珀计划"总能拆成 琥珀/珀计/计划。
        for pair in run.windows(2) {
            push_ai_term(terms, pair.iter().collect());
        }
    }
    run.clear();
}

fn flush_ai_ascii(terms: &mut Vec<String>, run: &mut String) {
    if !run.is_empty() {
        push_ai_term(terms, run.clone());
        run.clear();
    }
}

/// 把一句话拆成检索词：中文二元组 + 小写英文单词，去掉常见虚词。
fn ai_terms(query: &str) -> Vec<String> {
    let mut terms: Vec<String> = Vec::new();
    let mut ascii = String::new();
    let mut cjk: Vec<char> = Vec::new();
    for ch in query.chars() {
        if ch.is_ascii_alphanumeric() {
            ascii.push(ch.to_ascii_lowercase());
            flush_ai_cjk(&mut terms, &mut cjk);
        } else if is_cjk(ch) {
            flush_ai_ascii(&mut terms, &mut ascii);
            cjk.push(ch);
        } else {
            flush_ai_cjk(&mut terms, &mut cjk);
            flush_ai_ascii(&mut terms, &mut ascii);
        }
    }
    flush_ai_cjk(&mut terms, &mut cjk);
    flush_ai_ascii(&mut terms, &mut ascii);
    terms.truncate(24);
    terms
}

/// 在原文里找词的片段：最多 `max` 行，保留原文大小写。
fn snippets(content: &str, term_lower: &str, max: usize) -> Vec<SearchMatch> {
    let mut out = Vec::new();
    if term_lower.is_empty() {
        return out;
    }
    for (i, line) in content.lines().enumerate() {
        if out.len() >= max {
            break;
        }
        let Some((start, end)) = find_ci(line, term_lower) else {
            continue;
        };
        let (text, s16, e16) = make_snippet(line, start, end);
        out.push(SearchMatch {
            line: i as u32 + 1,
            text,
            start: s16,
            end: e16,
        });
    }
    out
}

/// 在一行里不区分大小写地找词，返回原文里的字节区间。
///
/// 逐字符小写并记录“小写串字节偏移 → 原文字节偏移”的对应表，
/// 这样土耳其语 İ、ß 这类小写后长度会变的字符也不会错位。
fn find_ci(haystack: &str, needle_lower: &str) -> Option<(usize, usize)> {
    if needle_lower.is_empty() {
        return None;
    }
    let mut lower = String::with_capacity(haystack.len());
    let mut map: Vec<(usize, usize)> = Vec::with_capacity(haystack.len() + 1);
    for (ob, ch) in haystack.char_indices() {
        map.push((lower.len(), ob));
        for lc in ch.to_lowercase() {
            lower.push(lc);
        }
    }
    map.push((lower.len(), haystack.len()));

    let lb = lower.find(needle_lower)?;
    let le = lb + needle_lower.len();
    let si = map.partition_point(|(l, _)| *l <= lb).saturating_sub(1);
    let ei = map.partition_point(|(l, _)| *l < le);
    Some((map[si].1, map[ei].1))
}

/// 把一行裁成最多 `SNIPPET_MAX_CHARS` 个字符的片段，围绕命中处截取，截断处补 `…`。
/// 返回（片段文本, 命中起点的 UTF-16 下标, 命中终点的 UTF-16 下标）。
fn make_snippet(line: &str, m_start: usize, m_end: usize) -> (String, usize, usize) {
    let lead = line.len() - line.trim_start().len();
    let trail = line.len() - line.trim_end().len();
    let body_end = line.len() - trail;
    let (line, ms, me) = if m_start >= lead && m_end <= body_end && m_start <= m_end {
        (&line[lead..body_end], m_start - lead, m_end - lead)
    } else {
        (line, m_start, m_end)
    };

    let n = line.chars().count();
    let mc_start = line[..ms].chars().count();
    let mc_end = mc_start + line[ms..me].chars().count();
    let (w_start, w_end) = if n <= SNIPPET_MAX_CHARS {
        (0, n)
    } else {
        let mlen = (mc_end - mc_start).min(SNIPPET_MAX_CHARS);
        let slack = SNIPPET_MAX_CHARS - mlen;
        let mut ws = mc_start.saturating_sub(slack / 2);
        let mut we = ws + SNIPPET_MAX_CHARS;
        if we > n {
            we = n;
            ws = n - SNIPPET_MAX_CHARS;
        }
        (ws, we)
    };

    let mut text = String::new();
    let mut u16off = 0usize;
    let mut start16 = 0usize;
    let mut end16 = 0usize;
    let mut end_set = false;
    if w_start > 0 {
        text.push('…');
        u16off = 1;
    }
    for (ci, ch) in line.chars().enumerate() {
        if ci < w_start {
            continue;
        }
        if ci >= w_end {
            break;
        }
        if ci == mc_start {
            start16 = u16off;
        }
        if ci == mc_end {
            end16 = u16off;
            end_set = true;
        }
        text.push(ch);
        u16off += ch.len_utf16();
    }
    if !end_set {
        end16 = u16off;
    }
    if w_end < n {
        text.push('…');
    }
    (text, start16, end16)
}

fn line_at(content: &str, line_start: usize) -> Option<&str> {
    if line_start > content.len() || !content.is_char_boundary(line_start) {
        return None;
    }
    let rest = &content[line_start..];
    let end = rest.find('\n').unwrap_or(rest.len());
    Some(rest[..end].trim_end_matches('\r'))
}

/// 把一篇笔记里命中的链接变成上下文片段（按行去重，按文档顺序）。
fn build_contexts(note: &Note, links: &[&LinkRef], max: usize) -> Vec<SearchMatch> {
    let mut sorted: Vec<&&LinkRef> = links.iter().collect();
    sorted.sort_by_key(|l| (l.line, l.start));

    let mut out: Vec<SearchMatch> = Vec::new();
    for link in sorted {
        if out.len() >= max {
            break;
        }
        if out.iter().any(|m| m.line == link.line) {
            continue;
        }
        let Some(line) = line_at(&note.content, link.line_start as usize) else {
            continue;
        };
        let (text, start, end) = make_snippet(line, link.start as usize, link.end as usize);
        out.push(SearchMatch {
            line: link.line,
            text,
            start,
            end,
        });
    }
    out
}

// ───────────────────────── 命令 ─────────────────────────

#[tauri::command]
pub fn start_index(app: AppHandle, state: State<'_, IndexState>, vault: String) -> IndexStatus {
    state.stop_watcher();
    let vault_path = PathBuf::from(&vault);
    let generation = {
        let mut inner = state.lock();
        inner.reset(Some(vault_path.clone()));
        inner.generation
    };

    match watcher::start(app.clone(), vault_path.clone(), generation) {
        Ok(handle) => {
            *state.watcher.lock().unwrap_or_else(|e| e.into_inner()) = Some(handle);
        }
        Err(e) => eprintln!("[kn] 文件监听启动失败：{e}"),
    }

    let app_for_scan = app.clone();
    let spawned = std::thread::Builder::new()
        .name("kn-index-scan".into())
        .spawn(move || {
            let state = app_for_scan.state::<IndexState>();
            if let Err(e) = scan_vault(&state, &vault_path, generation, Some(&app_for_scan)) {
                eprintln!("[kn] 索引失败：{e}");
            }
        });
    if let Err(e) = spawned {
        let mut inner = state.lock();
        inner.error = Some(format!("无法启动索引线程：{e}"));
        inner.scanning = false;
    }

    state.status()
}

#[tauri::command]
pub fn index_status(state: State<'_, IndexState>) -> IndexStatus {
    state.status()
}

#[tauri::command]
pub fn rebuild_index(app: AppHandle, state: State<'_, IndexState>) -> IndexStatus {
    let vault = {
        let mut inner = state.lock();
        let Some(vault) = inner.vault.clone() else {
            return IndexStatus {
                vault: None,
                total: 0,
                indexed: 0,
                ready: false,
                error: Some("尚未打开任何库".to_string()),
            };
        };
        inner.reset(Some(vault.clone()));
        (vault, inner.generation)
    };
    let (vault_path, generation) = vault;

    // 代数变了，旧监听器会把自己当成过期：停掉重开一个。
    state.stop_watcher();
    match watcher::start(app.clone(), vault_path.clone(), generation) {
        Ok(handle) => {
            *state.watcher.lock().unwrap_or_else(|e| e.into_inner()) = Some(handle);
        }
        Err(e) => eprintln!("[kn] 文件监听启动失败：{e}"),
    }

    let app_for_scan = app.clone();
    let spawned = std::thread::Builder::new()
        .name("kn-index-scan".into())
        .spawn(move || {
            let state = app_for_scan.state::<IndexState>();
            if let Err(e) = scan_vault(&state, &vault_path, generation, Some(&app_for_scan)) {
                eprintln!("[kn] 重建索引失败：{e}");
            }
        });
    if let Err(e) = spawned {
        let mut inner = state.lock();
        inner.error = Some(format!("无法启动索引线程：{e}"));
        inner.scanning = false;
    }

    state.status()
}

#[tauri::command]
pub fn stop_index(state: State<'_, IndexState>) {
    state.stop_watcher();
    let mut inner = state.lock();
    inner.reset(None);
    inner.scanning = false;
}

#[tauri::command]
pub fn index_upsert(state: State<'_, IndexState>, path: String, content: String) -> Result<(), String> {
    if !state.upsert(&path, &content) {
        eprintln!("[kn] index_upsert 跳过（未建索引、不是库内 Markdown 或路径隐藏）：{path}");
    }
    Ok(())
}

#[tauri::command]
pub fn list_notes(state: State<'_, IndexState>) -> Vec<NoteSummary> {
    state.list_notes()
}

#[tauri::command]
pub fn search_notes(state: State<'_, IndexState>, query: String, limit: usize) -> SearchResponse {
    state.search(&query, limit)
}

#[tauri::command]
pub fn ai_search_notes(
    state: State<'_, IndexState>,
    query: String,
    limit: usize,
) -> SearchResponse {
    state.ai_search(&query, limit)
}

#[tauri::command]
pub fn backlinks(state: State<'_, IndexState>, path: String) -> Vec<Backlink> {
    state.backlinks(&path)
}

#[tauri::command]
pub fn resolve_links(state: State<'_, IndexState>, targets: Vec<String>) -> Vec<ResolvedLink> {
    state.resolve_links(&targets)
}

#[tauri::command(async)]
pub fn graph_data(state: State<'_, IndexState>, query: String) -> GraphData {
    state.graph_data(&query)
}

#[tauri::command]
pub fn list_tags(state: State<'_, IndexState>) -> Vec<TagCount> {
    state.list_tags()
}

// ───────────────────────── 测试 ─────────────────────────

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::SystemTime;

    fn temp_dir(name: &str) -> PathBuf {
        let stamp = SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("kn-index-{name}-{}-{stamp}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn make_vault(name: &str, files: &[(&str, &str)]) -> PathBuf {
        let dir = temp_dir(name);
        for (rel, content) in files {
            let path = dir.join(rel);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, content).unwrap();
        }
        dir
    }

    fn index_of(dir: &Path) -> IndexState {
        let state = IndexState::new();
        state.scan_now(dir).unwrap();
        state
    }

    fn abs(dir: &Path, rel: &str) -> String {
        // 逐段 join：Windows 上 `dir.join("a/b.md")` 会留下一个 `/`，和索引里的路径对不上。
        let mut path = dir.to_path_buf();
        for part in rel.split('/') {
            path.push(part);
        }
        path.to_string_lossy().into_owned()
    }

    fn keys(parsed: &Parsed) -> Vec<&str> {
        parsed.links.iter().map(|l| l.key.as_str()).collect()
    }

    // ── 解析 ──

    #[test]
    fn links_alias_and_heading_targets() {
        let parsed = parse_content("见 [[目标]]、[[目标|别名]]、[[目录/子目录/笔记]]、[[笔记#某节]]。\n");
        assert_eq!(
            keys(&parsed),
            vec!["目标", "目标", "目录/子目录/笔记", "笔记"]
        );
    }

    #[test]
    fn links_reject_brackets_pipes_and_empty_targets() {
        let parsed = parse_content("[[a[b]] [[a]b]] [[a|]] [[#only-heading]] [[]]\n");
        assert!(parsed.links.is_empty(), "{:?}", keys(&parsed));
    }

    #[test]
    fn links_ignore_code_fences_and_inline_code() {
        let content = "```\n[[围栏里的链接]]\n```\n\n行内 `[[代码里的链接]]` 结束。\n\n~~~\n[[波浪围栏]]\n~~~\n\n[[真链接]]\n";
        let parsed = parse_content(content);
        assert_eq!(keys(&parsed), vec!["真链接"]);
    }

    #[test]
    fn links_inside_frontmatter_are_ignored() {
        let content = "---\ntitle: x\nlink: \"[[frontmatter 里的链接]]\"\n---\n\n[[正文链接]]\n";
        let parsed = parse_content(content);
        assert_eq!(keys(&parsed), vec!["正文链接"]);
    }

    #[test]
    fn normalize_key_strips_extension_hash_and_prefixes() {
        assert_eq!(normalize_key("目录\\笔记.MD"), "目录/笔记");
        assert_eq!(normalize_key("  ./子/笔记.markdown  "), "子/笔记");
        assert_eq!(normalize_key("/根/笔记#某节"), "根/笔记");
        assert_eq!(normalize_key("#只有小节"), "");
    }

    #[test]
    fn inline_tags_follow_the_rules() {
        let parsed = parse_content("#标签 行首 #tag1 中间(#tag2) [{#tag3}] 「#标签四」\n");
        assert_eq!(
            parsed.tags,
            vec!["tag1", "tag2", "tag3", "标签", "标签四"]
        );
    }

    #[test]
    fn hash_space_heading_and_url_fragments_are_not_tags() {
        let parsed =
            parse_content("# 标题\n## 二级标题\nhttp://x/#anchor\n#123\n# 空格后\n#{tag}\n");
        assert!(parsed.tags.is_empty(), "{:?}", parsed.tags);
    }

    #[test]
    fn tags_ignore_code() {
        let parsed = parse_content("```\n#围栏里的标签\n```\n\n行内 `#代码里的标签` 结束 #真的\n");
        assert_eq!(parsed.tags, vec!["真的"]);
    }

    #[test]
    fn frontmatter_tags_inline_and_list() {
        let parsed = parse_content("---\ntags: [Alpha, \"#Beta\", 'Gamma']\n---\n\n正文\n");
        assert_eq!(parsed.tags, vec!["alpha", "beta", "gamma"]);

        let parsed = parse_content("---\ntitle: t\ntag:\n  - 列表一\n  - \"#列表二\"\nother: 1\n---\n\n正文\n");
        assert_eq!(parsed.tags, vec!["列表一", "列表二"]);

        let parsed = parse_content("---\ntags: a, B, #c\n---\n\n正文\n");
        assert_eq!(parsed.tags, vec!["a", "b", "c"]);
    }

    #[test]
    fn frontmatter_needs_a_closing_delimiter() {
        let parsed = parse_content("---\ntags: [x]\n没有结束符\n");
        assert!(parsed.tags.is_empty());
        assert_eq!(parsed.headings, Vec::<String>::new());
    }

    #[test]
    fn headings_atx() {
        let parsed = parse_content("# 一级\n   ## 二级 ##\n###三级\n####### 七级\n正文\n");
        assert_eq!(parsed.headings, vec!["一级", "二级"]);
    }

    #[test]
    fn headings_ignore_code_fences() {
        let parsed = parse_content("```\n# 围栏里的标题\n```\n# 真标题\n");
        assert_eq!(parsed.headings, vec!["真标题"]);
    }

    #[test]
    fn preview_skips_frontmatter_and_headings() {
        let parsed = parse_content("---\ntitle: x\n---\n\n# 标题\n\n  第一段正文  \n第二行\n");
        assert_eq!(parsed.preview, "第一段正文");

        let long = "字".repeat(400);
        let parsed = parse_content(&format!("{long}\n"));
        assert_eq!(parsed.preview.chars().count(), PREVIEW_MAX_CHARS + 1);
        assert!(parsed.preview.ends_with('…'));
    }

    // ── 解析链接 ──

    #[test]
    fn resolve_exact_stem_suffix_and_missing() {
        let dir = make_vault(
            "resolve",
            &[
                ("a/b/target.md", "t"),
                ("c/target.md", "t"),
                ("root.md", "r"),
            ],
        );
        let state = index_of(&dir);

        // (1) 精确 key
        let got = state.resolve_links(&["a/b/target".to_string()]);
        assert_eq!(got[0].path.as_deref(), Some(abs(&dir, "a/b/target.md").as_str()));
        // (2) stem：同名时取最短路径（c/target.md 比 a/b/target.md 短）
        let got = state.resolve_links(&["target".to_string()]);
        assert_eq!(got[0].path.as_deref(), Some(abs(&dir, "c/target.md").as_str()));
        // (3) 后缀
        let got = state.resolve_links(&["b/target".to_string()]);
        assert_eq!(got[0].path.as_deref(), Some(abs(&dir, "a/b/target.md").as_str()));
        // (4) 找不到
        let got = state.resolve_links(&["不存在".to_string()]);
        assert_eq!(got[0].path, None);
        assert_eq!(got[0].target, "不存在");
    }

    #[test]
    fn resolve_prefers_exact_then_stem_then_suffix() {
        let dir = make_vault(
            "resolve-order",
            &[
                ("deep/x/note.md", "n"),
                ("x/note.md", "n"),
                ("note.md", "n"),
            ],
        );
        let state = index_of(&dir);
        let got = state.resolve_links(&["x/note".to_string()]);
        assert_eq!(got[0].path.as_deref(), Some(abs(&dir, "x/note.md").as_str()));
        let got = state.resolve_links(&["note".to_string()]);
        assert_eq!(got[0].path.as_deref(), Some(abs(&dir, "note.md").as_str()));
    }

    #[test]
    fn resolve_is_case_insensitive_and_strips_extension() {
        let dir = make_vault("resolve-case", &[("Folder/MiXeD.MD", "x")]);
        let state = index_of(&dir);
        for target in ["folder/mixed", "FOLDER/MIXED.md", "Mixed", "./Mixed"] {
            let got = state.resolve_links(&[target.to_string()]);
            assert_eq!(
                got[0].path.as_deref(),
                Some(abs(&dir, "Folder/MiXeD.MD").as_str()),
                "{target}"
            );
        }
    }

    // ── 搜索 ──

    #[test]
    fn search_requires_all_terms() {
        let dir = make_vault(
            "search-and",
            &[
                ("both.md", "苹果 和 香蕉\n"),
                ("only-a.md", "苹果\n"),
                ("only-b.md", "香蕉\n"),
            ],
        );
        let state = index_of(&dir);
        let res = state.search("苹果 香蕉", 10);
        assert_eq!(res.total, 1);
        assert_eq!(res.hits[0].rel, "both.md");
        assert!(res.ready);
        assert!(!res.truncated);
    }

    #[test]
    fn ai_search_matches_sentence_queries() {
        let dir = make_vault(
            "ai-search",
            &[
                ("琥珀计划.md", "琥珀计划用本地缓存做离线索引，每五分钟刷新一次。\n"),
                ("无关.md", "今天天气不错，随便写点东西。\n"),
            ],
        );
        let state = index_of(&dir);
        // 整句提问：不能因为“帮我/一下/的”这些词没命中就什么都找不到。
        let res = state.ai_search("帮我总结一下琥珀计划的进度", 5);
        assert!(!res.hits.is_empty(), "{:?}", res.hits);
        assert_eq!(res.hits[0].rel, "琥珀计划.md", "{:?}", res.hits);
        assert!(res.hits.iter().all(|h| h.rel != "无关.md"));
        assert!(!res.hits[0].matches.is_empty(), "应当返回命中片段");
        assert!(res.hits[0].score > 0);

        // 只有虚词时不检索，避免拿“一下”这种词去库里翻出一堆无关笔记。
        let res = state.ai_search("帮我一下", 5);
        assert!(res.hits.is_empty(), "{:?}", res.hits);
    }

    #[test]
    fn search_filters_by_tag_and_path() {
        let dir = make_vault(
            "search-filters",
            &[
                ("work/a.md", "---\ntags: [项目]\n---\n\n正文\n"),
                ("work/b.md", "正文 #项目\n"),
                ("life/c.md", "正文 #项目\n"),
                ("life/d.md", "正文\n"),
            ],
        );
        let state = index_of(&dir);

        let res = state.search("tag:#项目", 10);
        assert_eq!(res.total, 3);
        assert!(res.hits.iter().all(|h| h.score == 1));

        let res = state.search("path:work", 10);
        assert_eq!(res.total, 2);

        let res = state.search("tag:项目 path:life", 10);
        assert_eq!(res.total, 1);
        assert_eq!(res.hits[0].rel, "life/c.md");

        let res = state.search("正文 tag:项目", 10);
        assert_eq!(res.total, 3);
        // 过滤条件不加分；正文里出现一次就是 1 分
        assert!(res.hits.iter().all(|h| h.score == 1), "{:?}", res.hits);
    }

    #[test]
    fn search_ranks_title_over_heading_over_body() {
        let dir = make_vault(
            "search-rank",
            &[
                ("body.md", "这里提到 关键词 一次\n"),
                ("heading.md", "# 关于 关键词 的笔记\n\n正文\n"),
                ("title.md", "正文\n"),
                ("keyword.md", "正文\n"),
            ],
        );
        // 把标题命中放到文件名里
        fs::write(dir.join("关键词.md"), "正文\n").unwrap();
        let state = index_of(&dir);

        let res = state.search("关键词", 10);
        let rels: Vec<&str> = res.hits.iter().map(|h| h.rel.as_str()).collect();
        assert_eq!(rels, vec!["关键词.md", "heading.md", "body.md"]);
        // 文件名命中：标题 +100，rel 里也有这个词 +20
        assert_eq!(res.hits[0].score, 120);
        // 标题行 +30；正文计数按整篇内容算，所以标题行里的那次出现再加 1
        assert_eq!(res.hits[1].score, 31);
        assert_eq!(res.hits[2].score, 1);
        // 只在标题里出现：不返回片段
        assert!(res.hits[0].matches.is_empty());
    }

    #[test]
    fn search_offsets_are_character_offsets_on_chinese_text() {
        let dir = make_vault(
            "search-offsets",
            &[("note.md", "第一行没有命中。\n前面有中文，【知识库】三个字在中间，后面还有中文。\n")],
        );
        let state = index_of(&dir);
        let res = state.search("知识库", 10);
        assert_eq!(res.total, 1);
        let m = &res.hits[0].matches[0];
        assert_eq!(m.line, 2);
        assert_eq!(m.text, "前面有中文，【知识库】三个字在中间，后面还有中文。");

        // UTF-16 下标：前端 text.slice(start, end) 正好是命中的词
        let units: Vec<u16> = m.text.encode_utf16().collect();
        let hit = String::from_utf16(&units[m.start..m.end]).unwrap();
        assert_eq!(hit, "知识库");
        // 对中文来说，UTF-16 下标和字符下标相同
        let by_chars: String = m.text.chars().skip(m.start).take(m.end - m.start).collect();
        assert_eq!(by_chars, "知识库");
        // 字节下标会错，所以这里必须不是字节偏移
        assert_ne!(m.start, m.text.find("知识库").unwrap());
    }

    #[test]
    fn search_offsets_stay_correct_with_astral_characters() {
        let dir = make_vault(
            "search-astral",
            &[("note.md", "🎉🎉🎉 中文 关键词 结尾\n")],
        );
        let state = index_of(&dir);
        let res = state.search("关键词", 10);
        let m = &res.hits[0].matches[0];
        let units: Vec<u16> = m.text.encode_utf16().collect();
        let hit = String::from_utf16(&units[m.start..m.end]).unwrap();
        assert_eq!(hit, "关键词");
    }

    #[test]
    fn search_snippet_is_trimmed_around_the_match() {
        let filler = "甲".repeat(200);
        let content = format!("{filler} 命中词 {filler}\n");
        let dir = make_vault("search-snippet", &[("note.md", &content)]);
        let state = index_of(&dir);
        let res = state.search("命中词", 10);
        let m = &res.hits[0].matches[0];
        assert!(m.text.chars().count() <= SNIPPET_MAX_CHARS + 2);
        assert!(m.text.starts_with('…') && m.text.ends_with('…'));
        let units: Vec<u16> = m.text.encode_utf16().collect();
        assert_eq!(String::from_utf16(&units[m.start..m.end]).unwrap(), "命中词");
    }

    #[test]
    fn search_limit_and_truncation() {
        let dir = make_vault(
            "search-limit",
            &[("a.md", "词\n"), ("b.md", "词\n"), ("c.md", "词\n")],
        );
        let state = index_of(&dir);
        let res = state.search("词", 2);
        assert_eq!(res.total, 3);
        assert_eq!(res.hits.len(), 2);
        assert!(res.truncated);
        let res = state.search("词", 10);
        assert!(!res.truncated);
        // 空查询没有结果
        let res = state.search("   ", 10);
        assert_eq!(res.total, 0);
    }

    #[test]
    fn search_counts_body_occurrences_up_to_the_cap() {
        let body = "词 ".repeat(80);
        let dir = make_vault("search-cap", &[("note.md", &body)]);
        let state = index_of(&dir);
        let res = state.search("词", 10);
        assert_eq!(res.hits[0].score, MAX_BODY_HITS);
    }

    // ── 反向链接与增量更新 ──

    #[test]
    fn backlinks_include_alias_and_heading_links() {
        let dir = make_vault(
            "backlinks",
            &[
                ("target.md", "我是目标\n"),
                (
                    "source.md",
                    "一、参见 [[target|别名]]\n二、参见 [[target#某节]]\n三、参见 [[Target]]\n四、参见 [[target.md]]\n",
                ),
                ("other.md", "无关 [[不存在]]\n"),
            ],
        );
        let state = index_of(&dir);
        let links = state.backlinks(&abs(&dir, "target.md"));
        assert_eq!(links.len(), 1);
        assert_eq!(links[0].rel, "source.md");
        assert_eq!(links[0].contexts.len(), 3, "每行只算一次");
        assert_eq!(links[0].contexts[0].line, 1);
        let units: Vec<u16> = links[0].contexts[0].text.encode_utf16().collect();
        assert_eq!(
            String::from_utf16(&units[links[0].contexts[0].start..links[0].contexts[0].end]).unwrap(),
            "[[target|别名]]"
        );
    }

    #[test]
    fn graph_data_includes_only_resolved_links_and_counts_references() {
        let dir = make_vault(
            "graph-data",
            &[
                ("a.md", "[[b]] [[b|别名]] [[missing]] [[a]]\n"),
                ("b.md", "[[a]]\n"),
                ("isolated.md", "没有链接\n"),
            ],
        );
        let state = index_of(&dir);
        let graph = state.graph_data("");
        assert_eq!(graph.total_nodes, 3);
        assert_eq!(graph.total_edges, 2);
        let a = abs(&dir, "a.md");
        let b = abs(&dir, "b.md");
        let ab = graph
            .edges
            .iter()
            .find(|edge| edge.source == a && edge.target == b)
            .unwrap();
        assert_eq!(ab.count, 2);
        assert!(graph.edges.iter().any(|edge| edge.source == b && edge.target == a));
        assert_eq!(graph.nodes[0].degree, 2);
        assert_eq!(graph.nodes[2].rel, "isolated.md");
        assert_eq!(graph.nodes[2].degree, 0);
        assert!(!graph.truncated);
        assert!(graph.nodes.iter().all(|node| !node.matched));
        // 正文命中由后端标记，前端图谱没有正文也能点亮匹配项。
        let body_hit = state.graph_data("没有链接");
        assert!(body_hit.nodes.iter().find(|node| node.rel == "isolated.md").unwrap().matched);
        assert!(!body_hit.nodes.iter().find(|node| node.rel == "a.md").unwrap().matched);
    }

    #[test]
    fn graph_data_respects_path_resolution_and_preserves_totals_when_limited() {
        let dir = make_vault(
            "graph-limits",
            &[
                ("index.md", "[[topic]] [[sub/topic#标题]] [[sub/topic|别名]]"),
                ("topic.md", "[[index]]"),
                ("notes/sub/topic.md", ""),
            ],
        );
        let state = index_of(&dir);
        let inner = state.lock();
        let by_nodes = inner.graph_data("", 2, 10);
        assert!(by_nodes.truncated);
        assert_eq!((by_nodes.total_nodes, by_nodes.total_edges), (3, 3));
        assert_eq!(by_nodes.nodes.len(), 2);
        assert_eq!(by_nodes.nodes[0].degree, 3);
        assert_eq!(by_nodes.edges.len(), 2);
        assert!(by_nodes.edges.iter().all(|edge| edge.count == 1));

        let by_edges = inner.graph_data("", 10, 1);
        assert!(by_edges.truncated);
        assert_eq!(by_edges.total_edges, 3);
        assert_eq!(by_edges.edges.len(), 1);
        assert_eq!(by_edges.edges[0].target, abs(&dir, "notes/sub/topic.md"));
        assert_eq!(by_edges.edges[0].count, 2);

        let by_query = inner.graph_data("sub/topic", 2, 10);
        assert_eq!(by_query.nodes[0].rel, "notes/sub/topic.md");
        assert!(by_query
            .nodes
            .iter()
            .any(|node| node.rel == "index.md"));
        assert!(inner
            .graph_data("别名", 10, 10)
            .nodes
            .iter()
            .any(|node| node.rel == "index.md"));
    }

    #[test]
    fn backlinks_skip_self_links_and_respect_resolution() {
        let dir = make_vault(
            "backlinks-self",
            &[
                ("a/note.md", "我链我自己 [[note]] 和 [[a/note]]\n"),
                ("note.md", "根目录的 note\n"),
                ("b.md", "链 [[note]]\n"),
            ],
        );
        let state = index_of(&dir);
        // [[note]] 解析到根目录的 note.md，所以 a/note.md 自己的链接不算
        let links = state.backlinks(&abs(&dir, "a/note.md"));
        assert!(links.is_empty(), "{:?}", links);
        let links = state.backlinks(&abs(&dir, "note.md"));
        let rels: Vec<&str> = links.iter().map(|l| l.rel.as_str()).collect();
        assert_eq!(rels, vec!["a/note.md", "b.md"]);
    }

    #[test]
    fn upsert_and_removal_update_backlinks_and_tag_counts() {
        let dir = make_vault(
            "incremental",
            &[
                ("target.md", "目标\n"),
                ("a.md", "旧内容 [[target]] #旧标签\n"),
                ("b.md", "b #旧标签\n"),
            ],
        );
        let state = index_of(&dir);

        let links = state.backlinks(&abs(&dir, "target.md"));
        assert_eq!(links.len(), 1);
        assert_eq!(links[0].rel, "a.md");
        let tags = state.list_tags();
        assert_eq!(tags.len(), 1);
        assert_eq!(tags[0].tag, "旧标签");
        assert_eq!(tags[0].count, 2);

        // 改写 a.md：去掉旧标签和链接，加上新标签
        assert!(state.upsert(&abs(&dir, "a.md"), "新内容 #新标签\n"));
        let links = state.backlinks(&abs(&dir, "target.md"));
        assert!(links.is_empty(), "{:?}", links);
        let tags = state.list_tags();
        let pairs: Vec<(&str, usize)> = tags.iter().map(|t| (t.tag.as_str(), t.count)).collect();
        // 计数相同按标签的码点序：新(U+65B0) 在 旧(U+65E7) 前面
        assert_eq!(pairs, vec![("新标签", 1), ("旧标签", 1)]);

        // 删除 b.md
        assert!(state.remove(&abs(&dir, "b.md")));
        let tags = state.list_tags();
        assert_eq!(tags.len(), 1);
        assert_eq!(tags[0].tag, "新标签");

        // 新增一篇笔记
        assert!(state.upsert(&abs(&dir, "c.md"), "链 [[target]] #新标签\n"));
        let links = state.backlinks(&abs(&dir, "target.md"));
        assert_eq!(links.len(), 1);
        assert_eq!(links[0].rel, "c.md");
        assert_eq!(state.list_tags()[0].count, 2);
        assert_eq!(state.list_notes().len(), 3);
    }

    #[test]
    fn upsert_marks_the_path_as_self_written() {
        let dir = make_vault("self-written", &[("a.md", "旧\n")]);
        let state = index_of(&dir);
        let pk = path_key(&abs(&dir, "a.md"));
        assert!(!state.lock().is_self_written(&pk, Instant::now()));
        state.upsert(&abs(&dir, "a.md"), "新\n");
        assert!(state.lock().is_self_written(&pk, Instant::now()));
        assert!(!state.lock().is_self_written(&pk, Instant::now() + SELF_WRITE_TTL));
    }

    #[test]
    fn refresh_files_reports_an_external_change_right_after_our_own_upsert() {
        let dir = make_vault("self-written-external", &[("a.md", "旧内容"), ("b.md", "乙")]);
        let state = index_of(&dir);
        let a = abs(&dir, "a.md");
        let b = abs(&dir, "b.md");
        assert!(state.upsert(&a, "新内容"));
        assert!(state.upsert(&b, "乙改"));

        // 自己写完没再动过：不报告变化。
        let quiet = state
            .refresh_files(&dir, &[PathBuf::from(&a), PathBuf::from(&b)], None)
            .unwrap();
        assert!(quiet.is_empty());

        // 别的程序紧接着又改了 a.md：大小变了，必须按外部改动报告。
        fs::write(&a, "别的程序写的内容，长度不一样").unwrap();
        let changes = state
            .refresh_files(&dir, &[PathBuf::from(&a)], None)
            .unwrap();
        assert_eq!(changes.len(), 1);
        assert_eq!(changes[0].kind, "modified");
        assert_eq!(changes[0].path, a);
    }

    #[test]
    fn upsert_ignores_paths_outside_the_vault() {
        let dir = make_vault("upsert-outside", &[("a.md", "x\n")]);
        let state = index_of(&dir);
        assert!(!state.upsert(&abs(&dir, ".."), "x"));
        assert!(!state.upsert(&abs(&dir, "hidden/.x.md"), "x"));
        assert!(!state.upsert(&abs(&dir, "note.txt"), "x"));
        assert_eq!(state.list_notes().len(), 1);
    }

    #[test]
    fn full_sync_detects_created_modified_and_removed() {
        let dir = make_vault("sync", &[("a.md", "一\n"), ("b.md", "二\n")]);
        let state = index_of(&dir);

        fs::write(dir.join("c.md"), "三\n").unwrap();
        fs::write(dir.join("a.md"), "一改\n").unwrap();
        fs::remove_file(dir.join("b.md")).unwrap();

        let changes = state.full_sync(&dir, None);
        let mut kinds: Vec<(&str, &str)> = changes
            .iter()
            .map(|c| (c.rel.as_str(), c.kind))
            .collect();
        kinds.sort();
        assert_eq!(
            kinds,
            vec![("a.md", "modified"), ("b.md", "removed"), ("c.md", "created")]
        );
        assert_eq!(state.list_notes().len(), 2);

        // 没有变化时不报告任何东西
        let changes = state.full_sync(&dir, None);
        assert!(changes.is_empty(), "{:?}", changes);
    }

    #[test]
    fn list_notes_is_sorted_case_insensitively() {
        // 注意别用 `b/…` 和 `B/…`：Windows 上那是同一个目录，rel 里的 B 会被磁盘上的 b 顶掉。
        let dir = make_vault(
            "list-notes",
            &[
                ("notes/Z.md", "x"),
                ("notes/a.md", "x"),
                ("notes/B.md", "x"),
                ("b.md", "x"),
            ],
        );
        let state = index_of(&dir);
        let rels: Vec<String> = state.list_notes().into_iter().map(|n| n.rel).collect();
        // 按字节排会是 Z < a，这里必须按小写排
        assert_eq!(rels, vec!["b.md", "notes/a.md", "notes/B.md", "notes/Z.md"]);
    }

    #[test]
    fn walk_skips_hidden_files_and_directories() {
        let dir = make_vault(
            "walk-hidden",
            &[
                ("visible.md", "x"),
                (".hidden.md", "x"),
                (".git/inside.md", "x"),
                ("notes/ok.md", "x"),
                ("notes/.trash/x.md", "x"),
                ("notes/readme.txt", "x"),
            ],
        );
        let state = index_of(&dir);
        let rels: Vec<String> = state.list_notes().into_iter().map(|n| n.rel).collect();
        assert_eq!(rels, vec!["notes/ok.md", "visible.md"]);
    }

    #[test]
    fn walk_skips_dependency_and_build_directories() {
        let dir = make_vault(
            "walk-ignored-dirs",
            &[
                ("note.md", "x #真标签"),
                ("node_modules/pkg/README.md", "x #假标签\n[[note]]"),
                ("dist/readme.md", "x"),
                ("target/doc/readme.md", "x"),
                ("README.md", "项目说明 #假标签\n[[note]]"),
                ("notes/ok.md", "x"),
            ],
        );
        let state = index_of(&dir);
        let rels: Vec<String> = state.list_notes().into_iter().map(|n| n.rel).collect();
        assert_eq!(rels, vec!["note.md", "notes/ok.md"]);
        // 依赖目录里的 README 不应污染标签和双链图谱。
        assert_eq!(state.list_tags(), vec![crate::index::TagCount { tag: "真标签".into(), count: 1 }]);
        let graph = state.graph_data("");
        assert_eq!(graph.nodes.len(), 2);
        assert!(graph.edges.is_empty());
        // 自己写入的路径如果落在依赖目录，也不进索引。
        assert!(!state.upsert(&abs(&dir, "node_modules/pkg/README.md"), "x"));
        assert!(!state.upsert(&abs(&dir, "README.md"), "x"));
    }

    #[test]
    fn large_and_non_utf8_files_are_indexed_by_title_only() {
        let dir = make_vault("big", &[("big.md", "x")]);
        fs::write(dir.join("big.md"), vec![b'a'; 1024]).unwrap();
        fs::write(dir.join("bin.md"), [0xff, 0xfe, 0x00, 0x41]).unwrap();
        let state = index_of(&dir);
        let res = state.search("aaa", 10);
        assert_eq!(res.total, 1);
        assert_eq!(res.hits[0].rel, "big.md");
        // 非 UTF-8 的文件仍在索引里，只是没有内容
        assert!(state.list_notes().iter().any(|n| n.rel == "bin.md"));
    }

    #[test]
    fn status_reports_vault_and_progress() {
        let dir = make_vault("status", &[("a.md", "x"), ("b.md", "y")]);
        let state = IndexState::new();
        state.scan_now(&dir).unwrap();
        let status = state.status();
        assert_eq!(status.vault.as_deref(), Some(dir.to_string_lossy().as_ref()));
        assert_eq!(status.total, 2);
        assert_eq!(status.indexed, 2);
        assert!(status.ready);
        assert!(status.error.is_none());
    }

    // ── 基准 ──

    fn bench_note(i: usize) -> String {
        let mut s = String::new();
        s.push_str("---\n");
        s.push_str(&format!("tags: [bench, group{}]\n", i % 20));
        s.push_str("---\n\n");
        s.push_str(&format!("# 笔记 {i}：知识库与搜索\n\n"));
        for j in 0..6 {
            s.push_str(&format!(
                "第 {j} 段：这是一段用于基准测试的中文内容，包含关键词 知识库 与 markdown 字样。"
            ));
            s.push_str(&format!(
                "Paragraph {j}: lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. "
            ));
            s.push_str(&format!(
                "链接 [[note-{}]] 与标签 #idea/group{}\n\n",
                (i * 7 + j) % 10_000,
                j % 5
            ));
        }
        s
    }

    #[test]
    #[ignore = "基准测试：cargo test --release -- --ignored --nocapture"]
    fn benchmark_10k_notes() {
        let dir = temp_dir("bench");
        let count = 10_000usize;
        let create_started = Instant::now();
        for i in 0..count {
            let sub = dir.join(format!("folder{:03}", i % 100));
            fs::create_dir_all(&sub).unwrap();
            fs::write(sub.join(format!("note-{i:05}.md")), bench_note(i)).unwrap();
        }
        let create_elapsed = create_started.elapsed();

        let state = IndexState::new();
        let scan_started = Instant::now();
        state.scan_now(&dir).unwrap();
        let scan_elapsed = scan_started.elapsed();

        let total_bytes: usize = state
            .lock()
            .notes
            .values()
            .map(|n| n.content.len())
            .sum();

        println!("== 基准：{count} 篇笔记 ==");
        println!(
            "建库耗时 {:.0} ms，扫描耗时 {:.0} ms，索引内容 {:.1} MB",
            create_elapsed.as_secs_f64() * 1000.0,
            scan_elapsed.as_secs_f64() * 1000.0,
            total_bytes as f64 / 1_048_576.0
        );

        let queries = [
            ("单词（中文）", "知识库"),
            ("单词（英文）", "lorem"),
            ("两个词", "知识库 lorem"),
            ("标签过滤", "tag:bench"),
            ("标签+词", "tag:group7 知识库"),
            ("路径过滤", "path:folder007"),
        ];
        for (label, query) in queries {
            let mut best = f64::MAX;
            let mut total = 0usize;
            for _ in 0..5 {
                let started = Instant::now();
                let res = state.search(query, 50);
                let ms = started.elapsed().as_secs_f64() * 1000.0;
                if ms < best {
                    best = ms;
                }
                total = res.total;
            }
            println!("{label:<12} {query:<20} 命中 {total:>6} 篇，最快 {best:>7.2} ms");
        }

        let _ = fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod home_words_tests {
    use super::*;

    #[test]
    fn home_words_follow_arcmd_counting() {
        assert_eq!(count_home_words("中文 3 个字"), 5);
        assert_eq!(count_home_words("hello world don't stop"), 4);
        assert_eq!(count_home_words("一二三，abc 4"), 5);
        assert_eq!(count_home_words(""), 0);
    }
}
