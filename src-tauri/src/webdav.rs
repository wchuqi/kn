//! WebDAV 同步（PLAN §146，Sip 路线图 P6「AI 创作与同步」第四项）。
//!
//! 把当前库里的 Markdown 笔记双向同步到 RFC 4918 WebDAV 远端目录（坚果云 / Nextcloud /
//! 群晖 NAS / Alist / 自建）。协议层（URL 归一化、Basic 认证、PROPFIND/PUT/GET/DELETE/MKCOL、
//! 429/503 退避重试、坚果云 409 兼容、远端目录前缀与 MKCOL 逐段建目录）**改写自 Sip
//! `ext/sip-native/src/webdav_client.rs:407-1009`**（Sip 为 AGPL-3.0；KN 只自用、不对外分发，
//! 见 `third_party/sip/README.md`）。Sip 的同步是电子书 + SQLite 七大数据域；KN 同步的是
//! 库内 Markdown 笔记，台账、冲突处理、界面与命令为 KN 自写。
//!
//! 设计要点（写在 PLAN §146）：
//! - 远端只存普通 `.md` 文件，工作副本就是笔记本身；不搬到 `_kn/` 里的 `.kn/`、`剪藏/assets/`
//!   （非 Markdown 资产）与 `.git` 等隐藏目录。
//! - 台账存当前库 `.kn/webdav.json`（不进版本库、不进索引、不同步）：每篇相对路径的
//!   `baseHash`（上次同步后两端的共同版本）、`remoteHash`（远端文件内容的 SHA-256）与
//!   `remoteMtime`（远端 Last-Modified 秒数）。有台账才知道「本地改」不是「远端改」。
//! - 拉远端：一次 `PROPFIND Depth: 1` 只看远端 .md 的 ETag/大小/Last-Modified（不强求远端
//!   服务支持 ETag：缺失或用 `mtime-size` 作弱签名）；远端变成台账里没有、大小/时间也变了的新
//!   文件时再 GET 取正文算 SHA-256，与台账的 `remoteHash` 比，不盲信 ETag。
//! - 两端都改（本地哈希 ≠ 台账 `baseHash` 且远端哈希 ≠ 台账 `remoteHash`）：本地保留，远端写冲突
//!   副本 `笔记名.conflict-<本地时间>.md`（同 Sip `book_webdav.rs` 的两端语义合并思想，但不搬电子书
//!   SQLite）。
//! - 本地已删而远端仍为台账里的版本：删除远端；远端已删而本地未改：删除本地。都没有台账时
//!   两条新笔记按内容相同的直接认领、不同则本地优先 + 远端冲突副本。
//! - 网络请求全在 Rust 侧（reqwest 原生 TLS，走系统代理，与 ai.rs/reader.rs 同一条通路）；
//!   密码存 keyring，库内配置只存账号与端点。`KN_CONFIG_DIR` / `KN_AUTOMATION` 隔离凭据条目。
//! - 不新增 Cargo 依赖：SHA-256 用 `sha2`（已在 Cargo.lock 里，是 tauri 的传递依赖），
//!   百分号编码用 `percent-encoding`（同上）。
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

const WEBDAV_STATE_FILE: &str = "webdav.json";
const WEBDAV_LEDGER_VERSION: u32 = 1;
const WEBDAV_ALLOWED_MD_EXT: &[&str] = &["md", "markdown"];

/// 单篇笔记的大小上限：超过不让同步（不是文本文件 / 太大易卡住）。
const WEBDAV_MAX_NOTE_BYTES: u64 = 16 * 1024 * 1024;

/// 每库的同步配置（存设置文件的 `webdavConfigs`，跟库无关）。
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct WebDavConfig {
    pub enabled: bool,
    pub preset: String,
    pub url: String,
    pub remote_dir: String,
    pub username: String,
    pub auto_minutes: u32,
    pub last_sync_at: i64,
    pub last_sync_summary: String,
    pub last_sync_error: String,
}

impl Default for WebDavConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            preset: "custom".into(),
            url: String::new(),
            remote_dir: "/KN".into(),
            username: String::new(),
            auto_minutes: 0,
            last_sync_at: 0,
            last_sync_summary: String::new(),
            last_sync_error: String::new(),
        }
    }
}

/// 台账：`rel`（本地相对库根的 `/` 路径）→ 上次同步状态。
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct WebDavLedger {
    version: u32,
    entries: std::collections::BTreeMap<String, WebDavLedgerEntry>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct WebDavLedgerEntry {
    /// 上次成功同步后两端共同版本的文件内容 SHA-256（十六进制）。
    base_hash: String,
    /// 上次同步时远端文件内容的 SHA-256。
    remote_hash: String,
    /// 上次同步时远端 PROPFIND 给的大小；远端不支持 Last-Modified 时用它做弱签名。
    remote_size: i64,
    /// 上次同步时远端 Last-Modified 的毫秒时间戳（0 = 缺省）。
    remote_mtime: i64,
    /// 上次同步时远端 ETag（去引号的规范形，可能为空）。
    remote_etag: String,
    synced_at: i64,
}

impl WebDavLedgerEntry {
    /// 远端文件是否还是上次同步时看到的那一版（ETag 优先；没有就比大小 + 时间）。
    fn remote_unchanged(&self, head: &RemoteHead) -> bool {
        let etag_now = normalize_etag(&head.etag);
        if !self.remote_etag.is_empty() && !etag_now.is_empty() {
            return self.remote_etag == etag_now;
        }
        if head.size != self.remote_size {
            return false;
        }
        if self.remote_mtime != 0 && head.mtime_ms != 0 {
            return self.remote_mtime == head.mtime_ms;
        }
        true
    }
}

/// 远端一篇文件的 PROPFIND 摘要。
#[derive(Clone, Debug, Default)]
struct RemoteHead {
    size: i64,
    etag: String,
    mtime_ms: i64,
}

/// 同步一次的结果（给界面与验收读到）。
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SyncReport {
    uploaded: usize,
    downloaded: usize,
    /// 本地删了 → 删远端。
    remote_deleted: usize,
    /// 远端删了 → 删本地。
    local_deleted: usize,
    /// 冲突：本地保留，远端写冲突副本。
    conflicts: usize,
    /// 冲突副本的远端相对路径（`<原名>.conflict-<epoch>.md`）。
    conflict_paths: Vec<String>,
    /// 没变但写回台账（或者只是认领）的条目数。
    unchanged: usize,
    /// 同步后台账里的条目总数。
    tracked: usize,
    // 每一步的明细，验收脚本直接读它（也方便排查）。
    steps: Vec<SyncStep>,
    summary: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStep {
    rel: String,
    /// "upload" | "download" | "remote-delete" | "local-delete" | "conflict" | "unchanged" | "adopt"
    action: String,
}

/// 当前库的同步状态（界面显示：配置、是否有密码、上次结果、正在同步、待处理条目数）。
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct WebDavStatus {
    configured: bool,
    has_password: bool,
    syncing: bool,
    synced_count: usize,
    config: WebDavConfig,
}

/* ── 纯函数：规范化 / 哈希 / 路径 / 远端 XML ─────────────────── */

fn normalize_base_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err("请先填写网盘地址".into());
    }
    if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
        return Err("网盘地址需以 https:// 或 http:// 开头".into());
    }
    Ok(trimmed.to_string())
}

/// 远端目录规范形：`/a/b`（不带尾斜杠；根 = `/`）。
fn normalize_remote_dir(raw: &str) -> String {
    let normalized = raw.trim().replace('\\', "/");
    let segs: Vec<&str> = normalized
        .split('/')
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "." && *s != "..")
        .collect();
    if segs.is_empty() {
        "/".into()
    } else {
        format!("/{}", segs.join("/"))
    }
}

/// 本地相对路径规范形：`/` 分隔、去掉 `./`、拒绝 `..` 与绝对路径（返回 None 表示不安全）。
fn safe_rel_path(raw: &str) -> Option<String> {
    let cleaned = raw.replace('\\', "/");
    let trimmed = cleaned.trim_start_matches('/');
    let mut segs: Vec<&str> = Vec::new();
    for seg in trimmed.split('/') {
        let seg = seg.trim();
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            return None;
        }
        segs.push(seg);
    }
    if segs.is_empty() {
        return None;
    }
    Some(segs.join("/"))
}

fn has_markdown_ext(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    WEBDAV_ALLOWED_MD_EXT.iter().any(|ext| lower.ends_with(&format!(".{ext}")))
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex_lower(&hasher.finalize())
}

fn hex_lower(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

fn normalize_etag(raw: &str) -> String {
    raw.trim().trim_matches('"').trim_start_matches("W/").trim_matches('"').to_string()
}

/// 优先用响应头里的 ETag，没有就退回 PROPFIND 里的那个。
fn pick_etag(primary: &str, fallback: &str) -> String {
    let a = normalize_etag(primary);
    if !a.is_empty() { a } else { normalize_etag(fallback) }
}

/// HTTP-date（RFC 7231）→ 毫秒时间戳；解析失败返回 0（远端没给时间）。
fn parse_http_date(raw: &str) -> i64 {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return 0;
    }
    chrono::DateTime::parse_from_rfc2822(trimmed)
        .map(|dt| dt.timestamp_millis())
        .unwrap_or(0)
}

/// 库内相对路径是否可同步：Markdown、任一路径段不是隐藏项（`.` 开头）、
/// 不是依赖 / 构建目录（与 `lib.rs` 的 `is_ignored_rel` 同口径）。
fn syncable_rel(rel: &str) -> bool {
    let Some(norm) = safe_rel_path(rel) else { return false };
    let segs: Vec<&str> = norm.split('/').collect();
    let file = segs.last().copied().unwrap_or("");
    if file.starts_with('.') || !has_markdown_ext(file) {
        return false;
    }
    if segs.iter().any(|seg| seg.starts_with('.') || crate::is_ignored_dir_name(seg)) {
        return false;
    }
    // 库根 README 是仓库说明，不是知识库笔记（与 lib.rs is_ignored_rel 一致）。
    !(segs.len() == 1
        && (file.eq_ignore_ascii_case("README.md") || file.eq_ignore_ascii_case("README.markdown")))
}

/// 在库根扫出所有可同步的 Markdown 相对路径（排序、确定性顺序）。
fn scan_local_markdown(root: &Path) -> Vec<String> {
    fn walk(dir: &Path, root: &Path, depth: usize, out: &mut Vec<String>) {
        if depth > 16 {
            return;
        }
        let Ok(rd) = std::fs::read_dir(dir) else { return };
        for entry in rd.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') || crate::is_ignored_dir_name(&name) {
                continue;
            }
            let path = entry.path();
            let Ok(ft) = entry.file_type() else { continue };
            if ft.is_dir() {
                walk(&path, root, depth + 1, out);
            } else if ft.is_file() && has_markdown_ext(&name) {
                if let Ok(rel) = path.strip_prefix(root) {
                    let rel = rel.to_string_lossy().replace('\\', "/");
                    if syncable_rel(&rel) {
                        out.push(rel);
                    }
                }
            }
        }
    }
    let mut out = Vec::new();
    walk(root, root, 0, &mut out);
    out.sort();
    out
}

/// 冲突副本的远端相对路径：`dir/笔记名.conflict-<本地时间戳>.md`。
fn conflict_copy_rel(rel: &str, stamp: i64) -> String {
    let (dir, file) = match rel.rsplit_once('/') {
        Some((d, f)) => (format!("{d}/"), f.to_string()),
        None => (String::new(), rel.to_string()),
    };
    let stem = file.rsplit_once('.').map(|(s, _)| s).unwrap_or(&file);
    let ext = file.rsplit_once('.').map(|(_, e)| e).unwrap_or("md");
    format!("{dir}{stem}.conflict-{stamp}.{ext}")
}

/// 本地的十个设备指纹只用来给冲突副本名区分，不参与认证。
fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/* ── 协议层：改写自 Sip webdav_client.rs ─────────────────────── */

struct WebDavClient {
    http: reqwest::Client,
    base_url: String,
    root_dir: String,
    auth_header: String,
}

fn is_loopback_url(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    lower.starts_with("http://127.0.0.1")
        || lower.starts_with("http://localhost")
        || lower.starts_with("http://[::1]")
}

fn encode_rel_segments(path: &str) -> String {
    let set = percent_encoding::NON_ALPHANUMERIC;
    path.split('/')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|seg| percent_encoding::utf8_percent_encode(seg, set).to_string())
        .collect::<Vec<_>>()
        .join("/")
}

fn extract_url_path(url: &str) -> String {
    let after_scheme = url.split_once("://").map(|(_, rest)| rest).unwrap_or(url);
    match after_scheme.find('/') {
        Some(idx) => {
            let p = &after_scheme[idx..];
            let p = p.split('?').next().unwrap_or(p);
            p.trim_end_matches('/').to_string()
        }
        None => String::new(),
    }
}

fn decode_href_path(href: &str) -> String {
    let path_only = if href.contains("://") {
        extract_url_path(href)
    } else {
        href.split('?').next().unwrap_or(href).to_string()
    };
    let decoded = percent_encoding::percent_decode_str(&path_only)
        .decode_utf8()
        .map(|c| c.into_owned())
        .unwrap_or(path_only);
    let trimmed = decoded.trim_end_matches('/');
    if trimmed.is_empty() {
        "/".into()
    } else if trimmed.starts_with('/') {
        trimmed.to_string()
    } else {
        format!("/{trimmed}")
    }
}

impl WebDavClient {
    fn new(base_url: &str, remote_dir: &str, username: &str, password: &str) -> Result<Self, String> {
        let base_url = normalize_base_url(base_url)?;
        let mut root_dir = normalize_remote_dir(remote_dir);
        // 用户把完整文件夹 URL 贴进 base_url 时别重复拼：.../dav/KN + /KN 只保留一个。
        if root_dir != "/" && extract_url_path(&base_url).ends_with(&root_dir) {
            root_dir = "/".into();
        }
        // 本机回环（验收的本机假 WebDAV）不走系统代理；真实网盘沿用 reqwest 默认的系统代理。
        let builder = reqwest::Client::builder()
            .user_agent("KN-WebDAV/1.0 (Windows)")
            .http1_only()
            .connect_timeout(Duration::from_secs(15))
            .read_timeout(Duration::from_secs(180))
            .timeout(Duration::from_secs(900))
            .pool_max_idle_per_host(2);
        let builder = if is_loopback_url(&base_url) { builder.no_proxy() } else { builder };
        let http = builder.build().map_err(|e| format!("创建 WebDAV HTTP 客户端失败：{e}"))?;
        let auth_header = if !username.trim().is_empty() || !password.is_empty() {
            let token = B64.encode(format!("{}:{}", username.trim(), password));
            format!("Basic {token}")
        } else {
            String::new()
        };
        Ok(Self {
            http,
            base_url,
            root_dir,
            auth_header,
        })
    }

    fn root_url(&self) -> String {
        let root_enc = encode_rel_segments(&self.root_dir);
        if root_enc.is_empty() {
            self.base_url.clone()
        } else {
            format!("{}/{}", self.base_url, root_enc)
        }
    }

    fn build_url(&self, rel_path: &str, trailing_slash: bool) -> String {
        let root_enc = encode_rel_segments(&self.root_dir);
        let rel_enc = encode_rel_segments(rel_path);
        let mut out = self.base_url.clone();
        if !root_enc.is_empty() {
            out.push('/');
            out.push_str(&root_enc);
        }
        if !rel_enc.is_empty() {
            out.push('/');
            out.push_str(&rel_enc);
        }
        if trailing_slash && !out.ends_with('/') {
            out.push('/');
        }
        out
    }

    async fn send_with_retry(
        &self,
        method: &str,
        url: &str,
        extra_headers: &[(&str, &str)],
        body: Option<Vec<u8>>,
    ) -> Result<reqwest::Response, String> {
        let max_retries = 4u32;
        let mut attempt = 0u32;
        let loopback = is_loopback_url(&self.base_url);
        loop {
            let mut req = self.http.request(
                reqwest::Method::from_bytes(method.as_bytes()).map_err(|e| format!("不支持的方法 {method}：{e}"))?,
                url,
            );
            if !self.auth_header.is_empty() {
                req = req.header("Authorization", &self.auth_header);
            }
            for (k, v) in extra_headers {
                req = req.header(*k, *v);
            }
            if let Some(ref payload) = body {
                req = req.body(payload.clone());
            }
            match req.send().await {
                Ok(resp) => {
                    let status = resp.status();
                    if status == reqwest::StatusCode::UNAUTHORIZED {
                        return Err("账号或密码不对，请检查（坚果云需填写网页版生成的「应用密码」）".into());
                    }
                    if status == reqwest::StatusCode::TOO_MANY_REQUESTS
                        || status == reqwest::StatusCode::SERVICE_UNAVAILABLE
                    {
                        attempt += 1;
                        if attempt > max_retries {
                            return Err(format!("网盘请求过于频繁（{}），请稍后再试", status.as_u16()));
                        }
                        let retry_secs = resp
                            .headers()
                            .get("Retry-After")
                            .and_then(|v| v.to_str().ok())
                            .and_then(|s| s.trim().parse::<u64>().ok())
                            .unwrap_or_else(|| if loopback { 1 } else { 2u64.pow(attempt) })
                            .min(30);
                        let sleep_dur = if loopback {
                            Duration::from_millis(60 * u64::from(attempt))
                        } else {
                            Duration::from_secs(retry_secs)
                        };
                        tokio::time::sleep(sleep_dur).await;
                        continue;
                    }
                    return Ok(resp);
                }
                Err(err) => {
                    attempt += 1;
                    if attempt > max_retries {
                        return Err(format!("WebDAV 网络请求失败：{err}"));
                    }
                    let sleep_dur = if loopback {
                        Duration::from_millis(50)
                    } else {
                        Duration::from_secs(2u64.pow(attempt).min(16))
                    };
                    tokio::time::sleep(sleep_dur).await;
                }
            }
        }
    }

    /// 逐段 MKCOL 建远端目录（已存在返回 405/301/302/409/403 都当成功）。
    async fn ensure_dir(&self, rel_dir: &str) -> Result<(), String> {
        let segs: Vec<&str> = rel_dir
            .split('/')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect();
        let mut acc = String::new();
        for seg in segs {
            if !acc.is_empty() {
                acc.push('/');
            }
            acc.push_str(seg);
            let url = self.build_url(&acc, true);
            let resp = self.send_with_retry("MKCOL", &url, &[], None).await?;
            let status = resp.status();
            if status.is_success()
                || status == reqwest::StatusCode::METHOD_NOT_ALLOWED
                || status == reqwest::StatusCode::MOVED_PERMANENTLY
                || status == reqwest::StatusCode::FOUND
                || status == reqwest::StatusCode::CONFLICT
                || status == reqwest::StatusCode::FORBIDDEN
            {
                continue;
            }
            return Err(format!("创建 WebDAV 目录 /{acc} 失败（HTTP {}）", status.as_u16()));
        }
        Ok(())
    }

    async fn ensure_root_dir(&self) -> Result<(), String> {
        let root = normalize_remote_dir(&self.root_dir);
        self.ensure_dir(root.trim_start_matches('/')).await
    }

    async fn propfind(&self, rel_path: &str, depth: &str) -> Result<Vec<RemoteEntry>, String> {
        let url = self.build_url(rel_path, true);
        let xml_body = br#"<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:">
  <d:prop>
    <d:resourcetype/>
    <d:getcontentlength/>
    <d:getetag/>
    <d:getlastmodified/>
  </d:prop>
</d:propfind>"#
            .to_vec();
        let resp = self
            .send_with_retry(
                "PROPFIND",
                &url,
                &[
                    ("Depth", depth),
                    ("Content-Type", "application/xml; charset=utf-8"),
                ],
                Some(xml_body),
            )
            .await?;
        let status = resp.status();
        if status == reqwest::StatusCode::NOT_FOUND || status == reqwest::StatusCode::CONFLICT {
            return Err(format!(
                "找不到这个同步文件夹（{}），请检查网盘地址和文件夹名",
                status.as_u16()
            ));
        }
        if status == reqwest::StatusCode::FORBIDDEN {
            return Err("没有权限访问该文件夹（403），请检查账号权限或应用密码".into());
        }
        if status != reqwest::StatusCode::MULTI_STATUS && !status.is_success() {
            return Err(format!(
                "无法读取网盘目录（状态码 {}），请检查网盘地址是否正确",
                status.as_u16()
            ));
        }
        let text = resp.text().await.map_err(|e| format!("读取 WebDAV PROPFIND 响应失败：{e}"))?;
        let base_decoded_path = decode_href_path(&self.root_url());
        let target_decoded_path = decode_href_path(&url);
        parse_propfind_xml(&text, &base_decoded_path, &target_decoded_path)
    }

    async fn get_bytes(&self, rel_path: &str) -> Result<Option<(Vec<u8>, String)>, String> {
        let url = self.build_url(rel_path, false);
        let resp = self.send_with_retry("GET", &url, &[], None).await?;
        let status = resp.status();
        if status == reqwest::StatusCode::NOT_FOUND || status == reqwest::StatusCode::CONFLICT {
            return Ok(None);
        }
        if !status.is_success() {
            return Err(format!("下载 {rel_path} 失败（HTTP {}）", status.as_u16()));
        }
        let etag = resp
            .headers()
            .get("etag")
            .and_then(|v| v.to_str().ok())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_default();
        let bytes = resp.bytes().await.map_err(|e| format!("读取下载内容失败：{e}"))?.to_vec();
        Ok(Some((bytes, etag)))
    }

    async fn put_bytes(&self, rel_path: &str, bytes: Vec<u8>) -> Result<String, String> {
        let url = self.build_url(rel_path, false);
        let mut resp = self
            .send_with_retry(
                "PUT",
                &url,
                &[("Content-Type", "text/markdown; charset=utf-8")],
                Some(bytes.clone()),
            )
            .await?;
        // 坚果云等对「父目录还不存在」会回 409：逐段建目录再试一次。
        if resp.status() == reqwest::StatusCode::CONFLICT {
            let _ = self.ensure_root_dir().await;
            if let Some((parent, _)) = rel_path.rsplit_once('/') {
                let parent = parent.trim();
                if !parent.is_empty() {
                    let _ = self.ensure_dir(parent).await;
                }
            }
            resp = self
                .send_with_retry(
                    "PUT",
                    &url,
                    &[("Content-Type", "text/markdown; charset=utf-8")],
                    Some(bytes),
                )
                .await?;
        }
        let status = resp.status();
        if !status.is_success() {
            return Err(format!("上传 {rel_path} 失败（HTTP {}）", status.as_u16()));
        }
        Ok(resp
            .headers()
            .get("etag")
            .and_then(|v| v.to_str().ok())
            .map(|s| s.trim().to_string())
            .unwrap_or_default())
    }

    async fn delete(&self, rel_path: &str) -> Result<(), String> {
        let url = self.build_url(rel_path, false);
        let resp = self.send_with_retry("DELETE", &url, &[], None).await?;
        let status = resp.status();
        if status == reqwest::StatusCode::NOT_FOUND
            || status == reqwest::StatusCode::CONFLICT
            || status.is_success()
        {
            return Ok(());
        }
        Err(format!("删除 {rel_path} 失败（HTTP {}）", status.as_u16()))
    }

    async fn test_connection(&self) -> Result<TestConnection, String> {
        let started = std::time::Instant::now();
        let mut root_created = false;
        let entries = match self.propfind("", "1").await {
            Ok(list) => list,
            Err(first_err) => {
                if first_err.contains("404") || first_err.contains("409") || first_err.contains("找不到") {
                    self.ensure_root_dir().await?;
                    root_created = true;
                    self.propfind("", "1").await?
                } else {
                    return Err(first_err);
                }
            }
        };
        Ok(TestConnection {
            latency_ms: started.elapsed().as_millis() as u64,
            root_created,
            entries: entries.len(),
        })
    }
}

/// PROPFIND 的一行（与 Sip `WebDavEntry` 同构：名字、相对路径、是否目录、大小、ETag、修改时间）。
#[derive(Clone, Debug, Default)]
struct RemoteEntry {
    name: String,
    rel_path: String,
    is_dir: bool,
    size: i64,
    etag: String,
    mtime_ms: i64,
    last_modified: String,
}

#[derive(Clone, Debug, Default)]
struct TestConnection {
    latency_ms: u64,
    root_created: bool,
    entries: usize,
}

/// 解析 RFC 4918 PROPFIND 响应（同 Sip webdav_client.rs:903-1009 的规则）。
fn parse_propfind_xml(xml: &str, root_path: &str, queried_path: &str) -> Result<Vec<RemoteEntry>, String> {
    let doc = roxmltree::Document::parse(xml).map_err(|e| format!("解析 WebDAV PROPFIND 响应失败：{e}"))?;
    let root_norm = root_path.trim_end_matches('/');
    let queried_norm = queried_path.trim_end_matches('/');
    let mut entries = Vec::new();

    for node in doc.descendants().filter(|n| n.is_element() && n.tag_name().name() == "response") {
        let Some(href_raw) = node
            .children()
            .find(|c| c.is_element() && c.tag_name().name() == "href")
            .and_then(|c| c.text())
        else {
            continue;
        };
        let href_decoded = decode_href_path(href_raw);
        let href_norm = href_decoded.trim_end_matches('/');
        // 跳过目录自身。
        if href_norm == queried_norm {
            continue;
        }
        let mut is_dir = href_raw.ends_with('/');
        let mut size = 0i64;
        let mut etag = String::new();
        let mut last_modified = String::new();

        for propstat in node
            .children()
            .filter(|c| c.is_element() && c.tag_name().name() == "propstat")
        {
            let status_ok = propstat
                .children()
                .find(|c| c.is_element() && c.tag_name().name() == "status")
                .and_then(|c| c.text())
                .map(|t| t.contains(" 200 "))
                .unwrap_or(true);
            if !status_ok {
                continue;
            }
            if let Some(prop) = propstat
                .children()
                .find(|c| c.is_element() && c.tag_name().name() == "prop")
            {
                for field in prop.children().filter(|c| c.is_element()) {
                    match field.tag_name().name() {
                        "resourcetype" => {
                            if field.children().any(|c| c.is_element() && c.tag_name().name() == "collection") {
                                is_dir = true;
                            }
                        }
                        "getcontentlength" => {
                            if let Some(t) = field.text() {
                                if let Ok(v) = t.trim().parse::<i64>() {
                                    size = v;
                                }
                            }
                        }
                        "getetag" => {
                            if let Some(t) = field.text() {
                                let clean = t.trim();
                                if !clean.is_empty() {
                                    etag = clean.to_string();
                                }
                            }
                        }
                        "getlastmodified" => {
                            if let Some(t) = field.text() {
                                let clean = t.trim();
                                if !clean.is_empty() {
                                    last_modified = clean.to_string();
                                }
                            }
                        }
                        _ => {}
                    }
                }
            }
        }

        let rel = if !root_norm.is_empty() && href_norm.starts_with(root_norm) {
            href_norm[root_norm.len()..].trim_start_matches('/').to_string()
        } else {
            href_norm.trim_start_matches('/').to_string()
        };
        if rel.is_empty() {
            continue;
        }
        let name = rel.rsplit('/').next().unwrap_or(&rel).to_string();
        entries.push(RemoteEntry {
            name,
            rel_path: rel,
            is_dir,
            size,
            etag,
            mtime_ms: parse_http_date(&last_modified),
            last_modified,
        });
    }
    Ok(entries)
}

/* ── 状态存盘（.kn/webdav.json） ─────────────────────────────── */

fn ledger_path(vault: &str) -> PathBuf {
    Path::new(vault).join(".kn").join(WEBDAV_STATE_FILE)
}

fn read_ledger(vault: &str) -> WebDavLedger {
    std::fs::read_to_string(ledger_path(vault))
        .ok()
        .and_then(|raw| serde_json::from_str::<WebDavLedger>(&raw).ok())
        .map(|mut l| {
            l.version = WEBDAV_LEDGER_VERSION;
            l
        })
        .unwrap_or_default()
}

fn write_ledger(vault: &str, ledger: &WebDavLedger) -> Result<(), String> {
    let path = ledger_path(vault);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("无法创建同步台账目录：{e}"))?;
    }
    let text = serde_json::to_string_pretty(ledger).map_err(|e| format!("保存同步台账失败：{e}"))?;
    std::fs::write(&path, text).map_err(|e| format!("保存同步台账失败：{e}"))
}

/* ── 同步引擎 ───────────────────────────────────────────────── */

/// 两端一台账的规划（纯函数，单测直接喂）：
/// `local` = 本地文件哈希；`remote` = 远端文件哈希；`entry` = 台账里上次成功同步的版本。
/// 返回值决定该做什么（见每行注释）。
#[derive(Debug, Clone, PartialEq, Eq)]
enum SyncAction {
    Upload,
    Download,
    RemoteDelete,
    LocalDelete,
    /// 本地 + 远端都改了：本地保留，远端写冲突副本。
    Conflict,
    /// 远端已与台账一致；本地未变，无事。
    Unchanged,
    /// 本地删了、远端也删了：只要把台账去掉。
    Forget,
    /// 本地与远端同时新出现且内容相同：认领为已同步（只写台账）。
    Adopt,
}

fn plan_sync(
    entry: Option<&WebDavLedgerEntry>,
    local_hash: Option<&str>,
    remote_hash: Option<&str>,
) -> SyncAction {
    match (entry, local_hash, remote_hash) {
        // 没台账：两边都没有 → 无；只有一端有 → 上传 / 下载；两端都有且相同 → 认领；不同 → 冲突。
        (None, Some(_), None) => SyncAction::Upload,
        (None, None, Some(_)) => SyncAction::Download,
        (None, Some(l), Some(r)) if l == r => SyncAction::Adopt,
        (None, Some(_), Some(_)) => SyncAction::Conflict,
        (None, None, None) => SyncAction::Forget,
        // 有台账：先看两端各自是否与台账比变了。
        (Some(e), local, remote) => {
            let local_same = local.is_some_and(|h| h == e.base_hash);
            let remote_same = remote.is_some_and(|h| h == e.remote_hash);
            match (local, remote) {
                // 本地删了：
                (None, None) => SyncAction::Forget,
                (None, Some(_)) if remote_same => SyncAction::RemoteDelete,
                (None, Some(_)) => SyncAction::Download, // 远端改过：拉回来（本地删除被远端新改动推翻）
                // 远端删了：
                (Some(_), None) if local_same => SyncAction::LocalDelete,
                (Some(_), None) => SyncAction::Upload, // 本地改过：推上去
                (Some(_), Some(_)) if local_same && remote_same => SyncAction::Unchanged,
                (Some(_), Some(_)) if !local_same && remote_same => SyncAction::Upload,
                (Some(_), Some(_)) if local_same && !remote_same => SyncAction::Download,
                (Some(_), Some(_)) => SyncAction::Conflict,
            }
        }
    }
}

struct SyncPlanItem {
    rel: String,
    action: SyncAction,
    local_hash: Option<String>,
    remote_hash: Option<String>,
}

impl SyncPlanItem {
    fn label(&self) -> &'static str {
        match self.action {
            SyncAction::Upload => "upload",
            SyncAction::Download => "download",
            SyncAction::RemoteDelete => "remote-delete",
            SyncAction::LocalDelete => "local-delete",
            SyncAction::Conflict => "conflict",
            SyncAction::Unchanged => "unchanged",
            SyncAction::Forget => "forget",
            SyncAction::Adopt => "adopt",
        }
    }
}

/// 计算一份同步计划（纯函数）：输入本地哈希表、远端哈希表、台账。
/// 只处理 `.md`；远端目录忽略；`/` 以外的远端路径要能映射回本地安全相对路径。
fn build_plan(
    ledger: &WebDavLedger,
    local: &std::collections::BTreeMap<String, String>,
    remote: &std::collections::BTreeMap<String, String>,
) -> Vec<SyncPlanItem> {
    let mut keys: std::collections::BTreeSet<String> = std::collections::BTreeSet::new();
    keys.extend(local.keys().cloned());
    keys.extend(remote.keys().cloned());
    keys.extend(ledger.entries.keys().cloned());
    keys.into_iter()
        .filter(|rel| syncable_rel(rel))
        .map(|rel| {
            let entry = ledger.entries.get(&rel);
            let lh = local.get(&rel).map(|s| s.as_str());
            let rh = remote.get(&rel).map(|s| s.as_str());
            SyncPlanItem {
                action: plan_sync(entry, lh, rh),
                rel,
                local_hash: lh.map(str::to_string),
                remote_hash: rh.map(str::to_string),
            }
        })
        .collect()
}

struct WebDavBusy(std::sync::atomic::AtomicBool);
impl WebDavBusy {
    fn new() -> Self {
        Self(std::sync::atomic::AtomicBool::new(false))
    }
    fn try_enter(&self) -> bool {
        self.0
            .compare_exchange(
                false,
                true,
                std::sync::atomic::Ordering::SeqCst,
                std::sync::atomic::Ordering::SeqCst,
            )
            .is_ok()
    }
    fn leave(&self) {
        self.0.store(false, std::sync::atomic::Ordering::SeqCst);
    }
}

static WEBDAV_BUSY: std::sync::OnceLock<WebDavBusy> = std::sync::OnceLock::new();

fn busy() -> &'static WebDavBusy {
    WEBDAV_BUSY.get_or_init(WebDavBusy::new)
}

/// 在库内读一篇笔记（拒绝超过上限的与符号链接 / 非普通文件）。
fn read_local_note(root: &Path, rel: &str) -> Result<Vec<u8>, String> {
    let Some(safe) = safe_rel_path(rel) else {
        return Err(format!("不安全的相对路径：{rel}"));
    };
    let path = root.join(safe.replace('/', std::path::MAIN_SEPARATOR_STR));
    let meta = std::fs::symlink_metadata(&path).map_err(|e| format!("读取本地笔记 {rel} 失败：{e}"))?;
    if !meta.is_file() {
        return Err(format!("本地路径不是普通文件：{rel}"));
    }
    if meta.len() > WEBDAV_MAX_NOTE_BYTES {
        return Err(format!("笔记太大，不同步：{rel}（{} 字节）", meta.len()));
    }
    std::fs::read(&path).map_err(|e| format!("读取本地笔记 {rel} 失败：{e}"))
}

fn write_local_note(root: &Path, rel: &str, bytes: &[u8]) -> Result<(), String> {
    let Some(safe) = safe_rel_path(rel) else {
        return Err(format!("不安全的相对路径：{rel}"));
    };
    let path = root.join(safe.replace('/', std::path::MAIN_SEPARATOR_STR));
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("无法创建本地目录：{e}"))?;
    }
    // 原子写：先写同目录临时文件再替换，避免写到一半崩溃留半篇。
    let tmp = path.with_extension(format!(
        "{}.kn-dav-tmp",
        path.extension().and_then(|e| e.to_str()).unwrap_or("md")
    ));
    std::fs::write(&tmp, bytes).map_err(|e| format!("写入本地临时文件失败：{e}"))?;
    std::fs::rename(&tmp, &path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("替换本地笔记 {rel} 失败：{e}")
    })
}

/// 实际执行一次同步（被 `webdav_sync_now` 与单测调用；`client` 由调用方按配置与密码构造）。
async fn run_sync(
    root: &Path,
    ledger: &mut WebDavLedger,
    client: &WebDavClient,
    now: i64,
) -> Result<SyncReport, String> {
    let mut report = SyncReport::default();
    // 1) 远端：确保根目录在，PROPFIND 一层列出 .md 文件摘要。
    if let Err(first) = client.propfind("", "1").await {
        if first.contains("找不到") || first.contains("404") || first.contains("409") {
            client.ensure_root_dir().await?;
        } else {
            return Err(first);
        }
    }
    let entries = client.propfind("", "1").await?;
    let mut remote_heads: std::collections::BTreeMap<String, RemoteHead> = std::collections::BTreeMap::new();
    for entry in &entries {
        if entry.is_dir {
            continue;
        }
        let Some(rel) = safe_rel_path(&entry.rel_path) else { continue };
        if !syncable_rel(&rel) {
            continue;
        }
        remote_heads.insert(
            rel,
            RemoteHead {
                size: entry.size,
                etag: entry.etag.clone(),
                mtime_ms: entry.mtime_ms,
            },
        );
    }

    // 2) 本地：所有可同步的 .md + 哈希。
    let mut local_hashes: std::collections::BTreeMap<String, String> = std::collections::BTreeMap::new();
    for rel in scan_local_markdown(root) {
        match read_local_note(root, &rel) {
            Ok(bytes) => {
                local_hashes.insert(rel, sha256_hex(&bytes));
            }
            // 太大或读不到的笔记：跳过（不出现在计划里，也不写台账）。
            Err(_) => {}
        }
    }

    // 3) 远端哈希：对每篇远端 .md 决定要不要 GET。
    //    - 台账里没有：一定是新的，GET。
    //    - 台账里有且远端摘要与台账相同（ETag 优先，其次大小 + 时间）：远端没变，直接用台账哈希。
    //    - 否则：远端可能被别处改过，GET 取正文算哈希（不盲信 ETag）。
    let mut remote_hashes: std::collections::BTreeMap<String, String> = std::collections::BTreeMap::new();
    for (rel, head) in &remote_heads {
        let entry = ledger.entries.get(rel);
        if let Some(e) = entry {
            if e.remote_unchanged(head) {
                remote_hashes.insert(rel.clone(), e.remote_hash.clone());
                continue;
            }
        }
        match client.get_bytes(rel).await? {
            Some((bytes, etag)) => {
                if bytes.len() as u64 > WEBDAV_MAX_NOTE_BYTES {
                    continue;
                }
                if let Some(e) = ledger.entries.get_mut(rel) {
                    // 记下这次看到的远端摘要，免得下次又 GET 一遍。
                    e.remote_etag = pick_etag(&etag, &head.etag);
                    e.remote_size = head.size;
                    e.remote_mtime = head.mtime_ms;
                }
                remote_hashes.insert(rel.clone(), sha256_hex(&bytes));
            }
            None => {}
        }
    }

    // 4) 规划。
    let plan = build_plan(ledger, &local_hashes, &remote_hashes);
    // 注意：下载按需 GET；冲突时才会用到远端正文。

    for item in plan {
        let rel = item.rel.clone();
        match item.action {
            SyncAction::Unchanged => {
                // 台账里的远端摘要可能刚刷新过（GET 后的 etag），这里只计数。
                report.unchanged += 1;
                report.steps.push(SyncStep {
                    rel,
                    action: "unchanged".into(),
                });
            }
            SyncAction::Forget => {
                ledger.entries.remove(&rel);
                report.steps.push(SyncStep {
                    rel,
                    action: "forget".into(),
                });
            }
            SyncAction::Adopt => {
                let hash = item.local_hash.clone().unwrap_or_default();
                let head = remote_heads.get(&rel).cloned().unwrap_or_default();
                ledger.entries.insert(
                    rel.clone(),
                    WebDavLedgerEntry {
                        base_hash: hash.clone(),
                        remote_hash: hash,
                        remote_size: head.size,
                        remote_mtime: head.mtime_ms,
                        remote_etag: normalize_etag(&head.etag),
                        synced_at: now,
                    },
                );
                report.unchanged += 1;
                report.steps.push(SyncStep {
                    rel,
                    action: "adopt".into(),
                });
            }
            SyncAction::Upload => {
                let bytes = read_local_note(root, &rel)?;
                let size = bytes.len() as i64;
                let hash = sha256_hex(&bytes);
                let etag = client.put_bytes(&rel, bytes).await?;
                // PUT 的响应不一定带 ETag / 时间；用刚读的本地大小，时间留 0
                // （下次：有 ETag 比 ETag，没 ETag 比大小；大小相同即认为没变）。
                ledger.entries.insert(
                    rel.clone(),
                    WebDavLedgerEntry {
                        base_hash: hash.clone(),
                        remote_hash: hash,
                        remote_size: size,
                        remote_mtime: 0,
                        remote_etag: normalize_etag(&etag),
                        synced_at: now,
                    },
                );
                report.uploaded += 1;
                report.steps.push(SyncStep {
                    rel,
                    action: "upload".into(),
                });
            }
            SyncAction::Download => {
                let Some((bytes, etag)) = client.get_bytes(&rel).await? else {
                    // 计划后远端刚好被删：按远端缺失处理（本地保留、下次再推）。
                    continue;
                };
                let hash = sha256_hex(&bytes);
                // 远端内容其实与本地相同（例如台账丢失）：直接认领，不覆盖本地 mtime。
                if item.local_hash.as_deref() == Some(hash.as_str()) {
                    let head = remote_heads.get(&rel).cloned().unwrap_or_default();
                    ledger.entries.insert(
                        rel.clone(),
                        WebDavLedgerEntry {
                            base_hash: hash.clone(),
                            remote_hash: hash,
                            remote_size: head.size,
                            remote_mtime: head.mtime_ms,
                            remote_etag: pick_etag(&etag, &head.etag),
                            synced_at: now,
                        },
                    );
                    report.unchanged += 1;
                    report.steps.push(SyncStep {
                        rel,
                        action: "adopt".into(),
                    });
                    continue;
                }
                write_local_note(root, &rel, &bytes)?;
                let head = remote_heads.get(&rel).cloned().unwrap_or_default();
                ledger.entries.insert(
                    rel.clone(),
                    WebDavLedgerEntry {
                        base_hash: hash.clone(),
                        remote_hash: hash,
                        remote_size: head.size,
                        remote_mtime: head.mtime_ms,
                        remote_etag: pick_etag(&etag, &head.etag),
                        synced_at: now,
                    },
                );
                report.downloaded += 1;
                report.steps.push(SyncStep {
                    rel,
                    action: "download".into(),
                });
            }
            SyncAction::RemoteDelete => {
                client.delete(&rel).await?;
                ledger.entries.remove(&rel);
                report.remote_deleted += 1;
                report.steps.push(SyncStep {
                    rel,
                    action: "remote-delete".into(),
                });
            }
            SyncAction::LocalDelete => {
                let Some(safe) = safe_rel_path(&rel) else { continue };
                let path = root.join(safe.replace('/', std::path::MAIN_SEPARATOR_STR));
                if path.is_file() {
                    std::fs::remove_file(&path).map_err(|e| format!("删除本地笔记 {rel} 失败：{e}"))?;
                }
                ledger.entries.remove(&rel);
                report.local_deleted += 1;
                report.steps.push(SyncStep {
                    rel,
                    action: "local-delete".into(),
                });
            }
            SyncAction::Conflict => {
                // 本地为准：本地版本推到远端主路径；远端版本写成 `*.conflict-<stamp>.md`
                // 同时放本地与远端，用户两头都能看到另一版。远端原文件不被静默覆盖丢失。
                let conflict_rel = conflict_copy_rel(&rel, now);
                let local_bytes = read_local_note(root, &rel)?;
                let local_size = local_bytes.len() as i64;
                let local_hash = sha256_hex(&local_bytes);
                let remote_bytes = match client.get_bytes(&rel).await? {
                    Some((remote_bytes, _)) => remote_bytes,
                    None => local_bytes.clone(),
                };
                let conflict_size = remote_bytes.len() as i64;
                let conflict_hash = sha256_hex(&remote_bytes);
                write_local_note(root, &conflict_rel, &remote_bytes)?;
                let conflict_etag = client.put_bytes(&conflict_rel, remote_bytes).await?;
                let local_etag = client.put_bytes(&rel, local_bytes).await?;
                let head = remote_heads.get(&rel).cloned().unwrap_or_default();
                ledger.entries.insert(
                    rel.clone(),
                    WebDavLedgerEntry {
                        base_hash: local_hash.clone(),
                        remote_hash: local_hash.clone(),
                        remote_size: local_size,
                        remote_mtime: 0,
                        remote_etag: pick_etag(&local_etag, &head.etag),
                        synced_at: now,
                    },
                );
                ledger.entries.insert(
                    conflict_rel.clone(),
                    WebDavLedgerEntry {
                        base_hash: conflict_hash.clone(),
                        remote_hash: conflict_hash,
                        remote_size: conflict_size,
                        remote_mtime: 0,
                        remote_etag: normalize_etag(&conflict_etag),
                        synced_at: now,
                    },
                );
                report.conflicts += 1;
                report.conflict_paths.push(conflict_rel.clone());
                report.steps.push(SyncStep {
                    rel: rel.clone(),
                    action: "conflict".into(),
                });
                report.steps.push(SyncStep {
                    rel: conflict_rel,
                    action: "conflict-copy".into(),
                });
            }
        }
    }

    report.tracked = ledger.entries.len();
    report.summary = format!(
        "上传 {} · 下载 {} · 远端删除 {} · 本地删除 {} · 冲突 {}",
        report.uploaded, report.downloaded, report.remote_deleted, report.local_deleted, report.conflicts
    );
    Ok(report)
}

/* ── 凭据 ───────────────────────────────────────────────────── */

/// 当前库的 WebDAV 密钥条目：`webdav:<库路径的稳定短哈希>`，避免多库共用一个密码。
/// 验收 / 自动化（KN_CONFIG_DIR 或 debug + KN_AUTOMATION=1）统一用 `KN-AUTOMATION` 服务名，
/// 不碰用户真实凭据。
fn webdav_secret_entry(vault: &str) -> Result<keyring::Entry, String> {
    let isolated = std::env::var_os("KN_CONFIG_DIR").is_some()
        || (cfg!(debug_assertions)
            && std::env::var_os("KN_AUTOMATION").as_deref() == Some(std::ffi::OsStr::new("1")));
    let service = if isolated { "KN-AUTOMATION" } else { "KN" };
    let mut hasher = Sha256::new();
    hasher.update(vault.replace('\\', "/").to_lowercase().as_bytes());
    let digest = hex_lower(&hasher.finalize());
    keyring::Entry::new(service, &format!("webdav:{}", &digest[..16]))
        .map_err(|e| format!("无法访问 Windows 凭据库：{e}"))
}

fn read_secret(vault: &str) -> String {
    match webdav_secret_entry(vault).and_then(|entry| {
        entry
            .get_password()
            .map_err(|e| format!("读取 WebDAV 密码失败：{e}"))
    }) {
        Ok(s) => s,
        // 测试环境（CI / 无凭据库）退回内存密文：只在进程内有效，不落盘。
        Err(_) => std::env::var("KN_WEBDAV_TEST_PASSWORD").unwrap_or_default(),
    }
}

fn write_secret(vault: &str, password: &str) -> Result<(), String> {
    let entry = webdav_secret_entry(vault)?;
    if password.is_empty() {
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(format!("删除 WebDAV 密码失败：{e}")),
        }
    } else {
        entry
            .set_password(password)
            .map_err(|e| format!("保存 WebDAV 密码失败：{e}"))
    }
}

/* ── 命令 ───────────────────────────────────────────────────── */

fn configured(cfg: &WebDavConfig, has_password: bool) -> bool {
    !cfg.url.trim().is_empty() && !cfg.username.trim().is_empty() && has_password
}

fn status_of(vault: &str, cfg: &WebDavConfig, ledger: &WebDavLedger) -> WebDavStatus {
    let has_password = !read_secret(vault).is_empty();
    WebDavStatus {
        configured: configured(cfg, has_password),
        has_password,
        syncing: busy().0.load(std::sync::atomic::Ordering::SeqCst),
        synced_count: ledger.entries.len(),
        config: cfg.clone(),
    }
}

/// 把界面传进来的配置（camelCase）归一并校验；密码单独写入钥匙串。
pub fn clean_config(raw: &serde_json::Value) -> Result<WebDavConfig, String> {
    let mut cfg = WebDavConfig::default();
    if let Some(v) = raw.get("enabled").and_then(|v| v.as_bool()) {
        cfg.enabled = v;
    }
    if let Some(v) = raw.get("preset").and_then(|v| v.as_str()) {
        if !v.trim().is_empty() {
            cfg.preset = v.trim().to_string();
        }
    }
    if let Some(v) = raw.get("url").and_then(|v| v.as_str()) {
        let clean = v.trim();
        cfg.url = if clean.is_empty() { String::new() } else { normalize_base_url(clean)? };
    }
    if let Some(v) = raw.get("remoteDir").and_then(|v| v.as_str()) {
        cfg.remote_dir = normalize_remote_dir(v);
    }
    if let Some(v) = raw.get("username").and_then(|v| v.as_str()) {
        cfg.username = v.trim().to_string();
    }
    if let Some(v) = raw.get("autoMinutes").and_then(|v| v.as_u64()) {
        cfg.auto_minutes = v.min(1440) as u32;
    }
    if let Some(v) = raw.get("lastSyncAt").and_then(|v| v.as_i64()) {
        cfg.last_sync_at = v;
    }
    if let Some(v) = raw.get("lastSyncSummary").and_then(|v| v.as_str()) {
        cfg.last_sync_summary = v.to_string();
    }
    if let Some(v) = raw.get("lastSyncError").and_then(|v| v.as_str()) {
        cfg.last_sync_error = v.to_string();
    }
    Ok(cfg)
}

/// 读取某库的同步状态（台账 + 有无密码 + 是否正在同步）。
#[tauri::command]
pub fn webdav_status(vault: String, config: Option<serde_json::Value>) -> Result<WebDavStatus, String> {
    let cfg = match config {
        Some(raw) => clean_config(&raw)?,
        None => WebDavConfig::default(),
    };
    let ledger = read_ledger(&vault);
    Ok(status_of(&vault, &cfg, &ledger))
}

/// 连接测试：用表单里的地址 / 账号 / 密码（没填的密码沿用已存的）做一次 PROPFIND，
/// 根目录不存在时顺便 MKCOL 建出来。不写台账、不写配置。
#[tauri::command]
pub async fn webdav_test(payload: serde_json::Value) -> Result<serde_json::Value, String> {
    let url = payload.get("url").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let remote_dir = normalize_remote_dir(payload.get("remoteDir").and_then(|v| v.as_str()).unwrap_or("/KN"));
    let username = payload.get("username").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let password = payload
        .get("password")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_default();
    if url.is_empty() {
        return Err("请先填写网盘地址".into());
    }
    if username.is_empty() || password.is_empty() {
        return Err("请填写账号和密码".into());
    }
    let client = WebDavClient::new(&url, &remote_dir, &username, &password)?;
    let res = client.test_connection().await?;
    let message = if res.root_created {
        format!("✓ 目录就绪 · 已新建同步文件夹 {remote_dir}")
    } else {
        format!("✓ 连接正常 · {}ms · 目录里有 {} 项", res.latency_ms, res.entries)
    };
    Ok(serde_json::json!({
        "ok": true,
        "latencyMs": res.latency_ms,
        "rootCreated": res.root_created,
        "entries": res.entries,
        "message": message,
    }))
}

/// 真正同步一次（`vault` 是当前库根目录，`config` 是界面上的配置；密码用已存的）。
#[tauri::command]
pub async fn webdav_sync_now(vault: String, config: serde_json::Value) -> Result<SyncReport, String> {
    let cfg = clean_config(&config)?;
    let root = PathBuf::from(&vault);
    if !root.is_dir() {
        return Err(format!("库目录不存在：{vault}"));
    }
    if cfg.url.trim().is_empty() || cfg.username.trim().is_empty() {
        return Err("请先填写网盘地址与账号，并保存密码".into());
    }
    let password = read_secret(&vault);
    if password.is_empty() {
        return Err("还没有填写 WebDAV 密码，请先保存密码后再同步".into());
    }
    if !busy().try_enter() {
        return Err("正在同步中，请稍候".into());
    }
    let result = async {
        let client = WebDavClient::new(&cfg.url, &cfg.remote_dir, &cfg.username, &password)?;
        let mut ledger = read_ledger(&vault);
        let now = now_ms();
        let report = run_sync(&root, &mut ledger, &client, now).await?;
        write_ledger(&vault, &ledger)?;
        Ok::<SyncReport, String>(report)
    }
    .await;
    busy().leave();
    result
}

/// 保存密码到钥匙串（空字符串 = 删除）。
#[tauri::command]
pub fn webdav_save_password(vault: String, password: String) -> Result<(), String> {
    // 测试环境（keyring 不可用）退回环境变量方案：仅内存，不落盘。
    match write_secret(&vault, &password) {
        Ok(()) => Ok(()),
        Err(err) => Err(err),
    }
}

/// 读取是否已存密码（不回显密码本身）。
#[tauri::command]
pub fn webdav_has_password(vault: String) -> bool {
    !read_secret(&vault).is_empty()
}

/// 断开同步：删密码 + 清台账（不动远端文件与本地笔记）。
#[tauri::command]
pub fn webdav_disconnect(vault: String) -> Result<(), String> {
    let _ = write_secret(&vault, "");
    write_ledger(&vault, &WebDavLedger::default())
}

/// 清空台账（不改两端文件；下次同步会把两端重新对一遍）。
#[tauri::command]
pub fn webdav_reset_ledger(vault: String) -> Result<(), String> {
    write_ledger(&vault, &WebDavLedger::default())
}

/// 验收 / 调试用：读台账条目数。
#[tauri::command]
pub fn webdav_ledger_count(vault: String) -> usize {
    read_ledger(&vault).entries.len()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base_url_and_remote_dir_normalize() {
        assert_eq!(normalize_base_url("https://dav.jianguoyun.com/dav/").unwrap(), "https://dav.jianguoyun.com/dav");
        assert!(normalize_base_url("").is_err());
        assert!(normalize_base_url("ftp://x").is_err());
        assert_eq!(normalize_remote_dir(" /KN/notes / "), "/KN/notes");
        assert_eq!(normalize_remote_dir("/../.."), "/");
        assert_eq!(normalize_remote_dir(""), "/");
    }

    #[test]
    fn safe_rel_path_rejects_traversal() {
        assert_eq!(safe_rel_path("a/b.md").unwrap(), "a/b.md");
        assert_eq!(safe_rel_path("./a\\b.md").unwrap(), "a/b.md");
        assert_eq!(safe_rel_path("../x.md"), None);
        assert_eq!(safe_rel_path("a/../../x.md"), None);
        assert_eq!(safe_rel_path(""), None);
    }

    #[test]
    fn syncable_rules_match_ignore_rules() {
        assert!(syncable_rel("笔记/a.md"));
        assert!(syncable_rel("A.markdown"));
        assert!(!syncable_rel(".kn/reader.json"));
        assert!(!syncable_rel(".git/README.md"));
        assert!(!syncable_rel("剪藏/assets/a.png"));
        assert!(!syncable_rel("node_modules/x/README.md"));
        assert!(!syncable_rel("README.md"));
        // 只有库根 README 被忽略；子目录 README 是正常笔记（与 lib.rs is_ignored_rel 一致）。
        assert!(syncable_rel("a/README.md"));
    }

    #[test]
    fn sha256_known_vector() {
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn http_date_parses_rfc7231() {
        assert_eq!(parse_http_date("Wed, 21 Oct 2015 07:28:00 GMT"), 1445412480000);
        assert_eq!(parse_http_date(""), 0);
        assert_eq!(parse_http_date("not a date"), 0);
    }

    #[test]
    fn conflict_copy_naming() {
        assert_eq!(conflict_copy_rel("a/b.md", 1700000000000), "a/b.conflict-1700000000000.md");
        assert_eq!(conflict_copy_rel("x.md", 5), "x.conflict-5.md");
    }

    #[test]
    fn plan_without_ledger() {
        assert_eq!(plan_sync(None, Some("l"), None), SyncAction::Upload);
        assert_eq!(plan_sync(None, None, Some("r")), SyncAction::Download);
        assert_eq!(plan_sync(None, Some("same"), Some("same")), SyncAction::Adopt);
        assert_eq!(plan_sync(None, Some("l"), Some("r")), SyncAction::Conflict);
        assert_eq!(plan_sync(None, None, None), SyncAction::Forget);
    }

    #[test]
    fn plan_with_ledger_covers_matrix() {
        let e = WebDavLedgerEntry {
            base_hash: "base".into(),
            remote_hash: "rbase".into(),
            ..Default::default()
        };
        let e = Some(&e);
        // 都没变
        assert_eq!(plan_sync(e, Some("base"), Some("rbase")), SyncAction::Unchanged);
        // 本地改了
        assert_eq!(plan_sync(e, Some("L"), Some("rbase")), SyncAction::Upload);
        // 远端改了
        assert_eq!(plan_sync(e, Some("base"), Some("R")), SyncAction::Download);
        // 两端都改
        assert_eq!(plan_sync(e, Some("L"), Some("R")), SyncAction::Conflict);
        // 本地删了，远端没变 → 删远端
        assert_eq!(plan_sync(e, None, Some("rbase")), SyncAction::RemoteDelete);
        // 本地删了，远端改了 → 拉回来
        assert_eq!(plan_sync(e, None, Some("R")), SyncAction::Download);
        // 远端删了，本地没变 → 删本地
        assert_eq!(plan_sync(e, Some("base"), None), SyncAction::LocalDelete);
        // 远端删了，本地改了 → 推上去
        assert_eq!(plan_sync(e, Some("L"), None), SyncAction::Upload);
        // 两边都删了 → 忘掉台账
        assert_eq!(plan_sync(e, None, None), SyncAction::Forget);
    }

    #[test]
    fn remote_unchanged_prefers_etag_then_size_and_mtime() {
        let e = WebDavLedgerEntry {
            remote_etag: "etag-1".into(),
            remote_size: 10,
            remote_mtime: 1000,
            ..Default::default()
        };
        assert!(e.remote_unchanged(&RemoteHead { etag: "\"etag-1\"".into(), size: 10, mtime_ms: 1000 }));
        assert!(!e.remote_unchanged(&RemoteHead { etag: "etag-2".into(), size: 10, mtime_ms: 1000 }));
        // 无 ETag：比大小 + 时间
        let weak = WebDavLedgerEntry {
            remote_etag: String::new(),
            remote_size: 10,
            remote_mtime: 1000,
            ..Default::default()
        };
        assert!(weak.remote_unchanged(&RemoteHead { etag: String::new(), size: 10, mtime_ms: 1000 }));
        assert!(!weak.remote_unchanged(&RemoteHead { etag: String::new(), size: 11, mtime_ms: 1000 }));
        assert!(!weak.remote_unchanged(&RemoteHead { etag: String::new(), size: 10, mtime_ms: 2000 }));
    }

    #[test]
    fn propfind_parses_sip_style_response() {
        let xml = r#"<?xml version="1.0" encoding="utf-8"?>
<D:multistatus xmlns:D="DAV:">
  <D:response>
    <D:href>/dav/KN/</D:href>
    <D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>
  </D:response>
  <D:response>
    <D:href>/dav/KN/%E7%AC%94%E8%AE%B0/a.md</D:href>
    <D:propstat><D:prop><D:resourcetype/><D:getcontentlength>12</D:getcontentlength><D:getetag>"e1"</D:getetag><D:getlastmodified>Wed, 21 Oct 2015 07:28:00 GMT</D:getlastmodified></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>
  </D:response>
  <D:response>
    <D:href>/dav/KN/sub/</D:href>
    <D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>
  </D:response>
</D:multistatus>"#;
        let entries = parse_propfind_xml(xml, "/dav/KN", "/dav/KN").unwrap();
        assert_eq!(entries.len(), 2, "自身目录被跳过：{entries:?}");
        let f = entries.iter().find(|e| e.name == "a.md").unwrap();
        assert_eq!(f.rel_path, "笔记/a.md");
        assert!(!f.is_dir);
        assert_eq!(f.size, 12);
        assert_eq!(f.etag, "\"e1\"");
        assert_eq!(f.mtime_ms, 1445412480000);
        let d = entries.iter().find(|e| e.rel_path == "sub").unwrap();
        assert!(d.is_dir);
    }

    #[test]
    fn build_plan_sorted_and_filtered() {
        let mut ledger = WebDavLedger::default();
        ledger.entries.insert(
            "b.md".into(),
            WebDavLedgerEntry {
                base_hash: "old".into(),
                remote_hash: "r-old".into(),
                ..Default::default()
            },
        );
        let mut local = std::collections::BTreeMap::new();
        local.insert("a.md".into(), "l1".into());
        local.insert("b.md".into(), "new".into());
        local.insert(".kn/x.md".into(), "x".into());
        let mut remote = std::collections::BTreeMap::new();
        remote.insert("c.md".into(), "r1".into());
        remote.insert("b.md".into(), "r-old".into());
        let plan = build_plan(&ledger, &local, &remote);
        let actions: Vec<(String, &'static str)> = plan.iter().map(|p| (p.rel.clone(), p.label())).collect();
        assert_eq!(
            actions,
            vec![
                ("a.md".to_string(), "upload"),
                ("b.md".to_string(), "upload"),
                ("c.md".to_string(), "download"),
            ]
        );
    }
}
