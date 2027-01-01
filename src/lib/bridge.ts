/**
 * 前端到 Rust 的 invoke / listen 包装（Tauri 命令）。
 * 这里只做参数名与返回结构的映射；业务逻辑在 src/app/controller.ts 与 src-tauri/src。
 */
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { ReaderProgress } from "./reader";
import type { HnEndpoints, HnListResult, HnStoryDetail } from "./hn";
import type {
  BookContent,
  BookImportResult,
  BooksState,
  HighlightRect,
} from "./books";

export type { BookContent, BookHighlight, BookImportResult, BooksState, HighlightRect } from "./books";
export type { HnComment, HnEndpoints, HnListResult, HnStory, HnStoryDetail } from "./hn";

/** 读一个文本文件：正文 + 原有 BOM / 换行风格，保存时原样写回。 */
export interface TextFile {
  content: string;
  bom: boolean;
  crlf: boolean;
}

export function readTextFile(path: string): Promise<TextFile> {
  return invoke<TextFile>("read_text_file", { path });
}

/** 写回文本文件；expectedContent 给了就作乐观并发校验（文件在外部被改过则拒绝覆盖）。 */
export function writeTextFile(
  path: string,
  content: string,
  bom: boolean,
  crlf: boolean,
  expectedContent?: string,
): Promise<void> {
  return invoke<void>("write_text_file", { path, content, bom, crlf, expectedContent });
}

/** 目录项（src-tauri/src/lib.rs:27 DirEntry），Rust 的 snake_case 在这里转成 camelCase。 */
export interface DirEntry {
  name: string;
  path: string;
  isDir: boolean;
  mtimeMs: number | null;
  size: number;
}

interface RawDirEntry {
  name: string;
  path: string;
  is_dir: boolean;
  mtime_ms: number | null;
  size: number;
}

export async function listDir(path: string): Promise<DirEntry[]> {
  const raw = await invoke<RawDirEntry[]>("list_dir", { path });
  return raw.map((entry) => ({
    name: entry.name,
    path: entry.path,
    isDir: entry.is_dir,
    mtimeMs: entry.mtime_ms,
    size: entry.size,
  }));
}

export function pathExists(path: string): Promise<boolean> {
  return invoke<boolean>("path_exists", { path });
}

export function createFile(path: string, content: string): Promise<void> {
  return invoke<void>("create_file", { path, content });
}

export function createDir(path: string): Promise<void> {
  return invoke<void>("create_dir", { path });
}

export function renamePath(from: string, to: string): Promise<void> {
  return invoke<void>("rename_path", { from, to });
}

/* ── 最近删除（ArcMD library.go libTrash；库内 .kn/trash，见 PLAN §78） ── */

export interface TrashItem {
  id: string;
  name: string;
  rel: string;
  isDir: boolean;
  deletedMs: number;
}

interface RawTrashItem {
  id: string;
  name: string;
  rel: string;
  is_dir: boolean;
  deleted_ms: number;
}

function toTrashItem(raw: RawTrashItem): TrashItem {
  return {
    id: raw.id,
    name: raw.name,
    rel: raw.rel,
    isDir: raw.is_dir,
    deletedMs: raw.deleted_ms,
  };
}

export function trashDelete(vault: string, path: string): Promise<TrashItem> {
  return invoke<RawTrashItem>("trash_delete", { vault, path }).then(toTrashItem);
}

export function trashList(vault: string): Promise<TrashItem[]> {
  return invoke<RawTrashItem[]>("trash_list", { vault }).then((items) => items.map(toTrashItem));
}

/** 放回原处；原处已有同名条目时返回新编号后的相对路径。 */
export function trashRestore(vault: string, id: string): Promise<string> {
  return invoke<string>("trash_restore", { vault, id });
}

export function trashPurge(vault: string, id: string): Promise<void> {
  return invoke<void>("trash_purge", { vault, id });
}

/** 清理未引用附件扫出来的一条（ArcMD attachments_cleanup.go:307-384）：库内相对路径（/ 分隔）与字节数。 */
export interface UnusedAttachment {
  rel: string;
  size: number;
}

export function unusedAttachments(vault: string, assetName: string): Promise<UnusedAttachment[]> {
  return invoke<UnusedAttachment[]>("unused_attachments", { vault, assetName });
}

/**
 * 清理完附件后收掉变空的附件祖先目录（ArcMD attachments_cleanup.go:418-445、:485-497）。
 * rels 是刚进回收站的那些附件的相对路径；返回实际删掉的目录。
 */
export function pruneEmptyAttachmentDirs(vault: string, rels: string[], assetName: string): Promise<string[]> {
  return invoke<string[]>("prune_empty_attachment_dirs", { vault, rels, assetName });
}

/* ── 二进制 / 附件 ── */

export function readBinaryFile(path: string): Promise<number[]> {
  return invoke<number[]>("read_binary_file", { path });
}

/** 写二进制文件（如知识卡片 PNG）；父目录不存在时由 Rust 侧自动创建。 */
export function writeBinaryFile(path: string, bytes: number[]): Promise<void> {
  return invoke<void>("write_binary_file", { path, bytes });
}

/**
 * 把粘贴的图片存到文档旁的附件目录，返回相对笔记的路径（assets/name、assets/文档名/name 或 文档名.assets/name；
 * 空格等按 ArcMD imagePathEscaper 转义）。mode 见 lib/attachmentDir.ts。
 */
export function saveAsset(docPath: string, bytes: number[], ext: string, mode: string, assetsName: string): Promise<string> {
  return invoke<string>("save_asset", { docPath, bytes, ext, mode, assetsName });
}

/* ── AI（设置、对话、模型列表、流式事件；ArcMD ai.go 的对应部分） ── */

export interface AiConfig {
  baseUrl: string;
  apiKey: string;
}

export interface AiMessage {
  role: string;
  content: string;
}

export interface AiChatRequest {
  config: AiConfig;
  model: string;
  messages: AiMessage[];
  temperature?: number;
  maxTokens?: number;
  contextTokens?: number;
}

export interface AiImageRequest {
  config: AiConfig;
  model: string;
  prompt: string;
}

export interface AiImageResult {
  b64?: string | null;
  url?: string | null;
}

export interface AiModel {
  id: string;
  displayName?: string;
  contextWindow?: number;
}

export function aiChat(request: AiChatRequest): Promise<string> {
  return invoke<string>("ai_chat", { request });
}

export function aiChatStream(request: AiChatRequest): Promise<boolean> {
  return invoke<boolean>("ai_chat_stream", { request });
}

/** 原文引用的 AI 伴读（PLAN §143）：复用流式回答与 `ai-stream` 事件，单独走一个命令。 */
export function companionAskStream(request: AiChatRequest): Promise<boolean> {
  return invoke<boolean>("companion_ask_stream", { request });
}

export function aiCancel(): Promise<void> {
  return invoke<void>("ai_cancel");
}

/** 流式回答的增量文本（ai-stream 事件，payload 是一段新文字）。 */
export function onAiStream(callback: (chunk: string) => void): Promise<UnlistenFn> {
  return listen<string>("ai-stream", (event) => callback(event.payload));
}

export function aiImage(request: AiImageRequest): Promise<AiImageResult> {
  return invoke<AiImageResult>("ai_image", { request });
}

export function aiDownload(url: string): Promise<number[]> {
  return invoke<number[]>("ai_download", { url });
}

export function aiTest(config: AiConfig, model: string): Promise<string> {
  return invoke<string>("ai_test", { config, model });
}

export function aiListModels(config: AiConfig): Promise<AiModel[]> {
  return invoke<AiModel[]>("ai_list_models", { config });
}

/* ── 免费翻译（PLAN §126，改编自 Sip `ext/subcast-core/src/translate.rs`） ── */

/** 免费翻译命令的入参：`texts` 原样逐条返回译文；`target` 与 `engine` 的取值见 `src/lib/ai.ts`。 */
export interface FreeTranslateResult {
  translations: string[];
  engine: string;
}

export function freeTranslate(
  texts: string[],
  target: string,
  engine?: string,
): Promise<FreeTranslateResult> {
  return invoke<FreeTranslateResult>("free_translate", { texts, target, engine: engine ?? null });
}

/* ── Agent（ACP 子进程，src-tauri/src/agent.rs） ── */

export interface AgentStartOptions {
  command?: string;
  cwd?: string;
  fresh?: boolean;
}

export function agentStart(options: AgentStartOptions): Promise<import("./agent").AgentStatus> {
  return invoke<import("./agent").AgentStatus>("agent_start", {
    command: options.command ?? null,
    cwd: options.cwd ?? null,
    fresh: options.fresh ?? null,
  });
}

export function agentStatus(): Promise<import("./agent").AgentStatus> {
  return invoke<import("./agent").AgentStatus>("agent_status");
}

export function agentPrompt(text: string): Promise<import("./agent").AgentPromptResult> {
  return invoke<import("./agent").AgentPromptResult>("agent_prompt", { text });
}

export function agentCancel(): Promise<void> {
  return invoke<void>("agent_cancel");
}

export function agentStop(): Promise<void> {
  return invoke<void>("agent_stop");
}

/** Agent 事件流（agent-event）：正文片段、思考、工具调用、退出…… */
export function onAgentEvent(callback: (event: import("./agent").AgentEvent) => void): Promise<UnlistenFn> {
  return listen<import("./agent").AgentEvent>("agent-event", (event) => callback(event.payload));
}

/* ── 库（vault）与设置 ── */

export function initVault(vault: string): Promise<void> {
  return invoke<void>("init_vault", { vault });
}

export function readVaultState(vault: string): Promise<string | null> {
  return invoke<string | null>("read_vault_state", { vault });
}

export function writeVaultState(vault: string, json: string): Promise<void> {
  return invoke<void>("write_vault_state", { vault, json });
}

export function readSettings(): Promise<string | null> {
  return invoke<string | null>("read_settings");
}

export function writeSettings(json: string): Promise<void> {
  return invoke<void>("write_settings", { json });
}

export function readSecret(): Promise<string> {
  return invoke<string>("read_ai_secret");
}

export function writeSecret(secret: string): Promise<void> {
  return invoke<void>("write_ai_secret", { secret });
}

export function startupFile(): Promise<string | null> {
  return invoke<string | null>("startup_file");
}

/* ── 工作空间版本管理（Git，src-tauri/src/git.rs） ── */

export interface GitStatus {
  available: boolean;
  is_repo: boolean;
  remote: string | null;
  branch: string | null;
  dirty: boolean;
  changed: number;
  last_hash: string | null;
  last_subject: string | null;
  last_time: string | null;
  unpushed: number | null;
  error: string | null;
}

export interface GitCommitResult {
  committed: boolean;
  hash: string | null;
  message: string;
  branch: string;
  remote: string;
  push_attempted: boolean;
  pushed: boolean;
  push_error: string | null;
}

/** 查一个库的 Git 状态（是否已初始化、远程、分支、未提交改动、上次提交）。 */
export function gitProbe(vault: string): Promise<GitStatus> {
  return invoke<GitStatus>("git_probe", { vault });
}

/** 提交一次：必要时初始化仓库 / 设置远程与分支，排除 .kn/，并按 push 决定是否推送。 */
export function gitCommit(
  vault: string,
  remote: string,
  branch: string,
  message: string,
  push: boolean,
): Promise<GitCommitResult> {
  return invoke<GitCommitResult>("git_commit", { vault, remote, branch, message, push });
}

/* ── WebDAV 同步（src-tauri/src/webdav.rs，PLAN §146） ── */

export interface WebDavStatus {
  configured: boolean;
  /** Rust 侧 `webdav_status` 返回 camelCase（与 SyncReport / TestResult 一致）。 */
  hasPassword: boolean;
  syncing: boolean;
  syncedCount: number;
  /** 回显配置（camelCase 的配置对象，由 controller 传入的那份）。 */
  config: Record<string, unknown>;
}

export interface WebDavTestResult {
  ok: boolean;
  latencyMs: number;
  rootCreated: boolean;
  entries: number;
  message: string;
}

export interface WebDavSyncStep {
  rel: string;
  action: string;
}

export interface WebDavSyncReport {
  uploaded: number;
  downloaded: number;
  remoteDeleted: number;
  localDeleted: number;
  conflicts: number;
  conflictPaths: string[];
  unchanged: number;
  tracked: number;
  steps: WebDavSyncStep[];
  summary: string;
}

/** 查当前库的 WebDAV 状态（台账条数、是否已存密码、是否正在同步）。 */
export function webdavStatus(vault: string, config?: Record<string, unknown>): Promise<WebDavStatus> {
  return invoke<WebDavStatus>("webdav_status", { vault, config: config ?? null });
}

/** 用表单里的地址 / 账号 / 密码做一次 PROPFIND 测试（根目录不存在会顺手创建）。 */
export function webdavTest(payload: {
  url: string;
  remoteDir: string;
  username: string;
  password: string;
}): Promise<WebDavTestResult> {
  return invoke<WebDavTestResult>("webdav_test", { payload });
}

/** 立即同步一次（读钥匙串里的密码）。 */
export function webdavSyncNow(vault: string, config: Record<string, unknown>): Promise<WebDavSyncReport> {
  return invoke<WebDavSyncReport>("webdav_sync_now", { vault, config });
}

/** 保存密码到系统凭据库（空串 = 删除）。不回显密码，也不写进设置文件。 */
export function webdavSavePassword(vault: string, password: string): Promise<void> {
  return invoke<void>("webdav_save_password", { vault, password });
}

export function webdavHasPassword(vault: string): Promise<boolean> {
  return invoke<boolean>("webdav_has_password", { vault });
}

/** 断开同步：删密码 + 清台账（不动远端与本地笔记）。 */
export function webdavDisconnect(vault: string): Promise<void> {
  return invoke<void>("webdav_disconnect", { vault });
}

/** 清空台账（不改两端文件；下次同步重新对一遍）。 */
export function webdavResetLedger(vault: string): Promise<void> {
  return invoke<void>("webdav_reset_ledger", { vault });
}

/** 台账条目数（验收 / 调试用）。 */
export function webdavLedgerCount(vault: string): Promise<number> {
  return invoke<number>("webdav_ledger_count", { vault });
}
/* ── 内嵌本机 MCP Server（src-tauri/src/mcp.rs，PLAN §147） ── */

export interface McpToolInfo {
  name: string;
  description: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpStatus {
  running: boolean;
  port: number;
  endpointUrl: string;
  token: string;
  readOnlyToken: string;
  vault: string | null;
  configFile: string;
  protocolVersion: string;
  tools: McpToolInfo[];
  toolsCount: number;
}

/** 启动本机 MCP 服务（已在运行则只更新当前库）；优先 41938，被占用时退回临时端口。 */
export function mcpStart(vault: string | null): Promise<McpStatus> {
  return invoke<McpStatus>("mcp_start", { vault });
}

/** 停止本机 MCP 服务并删除发现文件。 */
export function mcpStop(): Promise<McpStatus> {
  return invoke<McpStatus>("mcp_stop");
}

/** 读当前 MCP 状态（是否在跑、端口、令牌、工具清单）。 */
export function mcpStatus(): Promise<McpStatus> {
  return invoke<McpStatus>("mcp_status");
}

/** 换库时更新 MCP 服务指向的当前库。 */
export function mcpSetVault(vault: string): Promise<void> {
  return invoke<void>("mcp_set_vault", { vault });
}

/** 自检：真实连一次本机端口，initialize + tools/list。 */
export function mcpSelfTest(): Promise<{ ok: boolean; toolsCount: number }> {
  return invoke<{ ok: boolean; toolsCount: number }>("mcp_self_test");
}
/* ── 社交连接器（src-tauri/src/social.rs，PLAN §150） ── */

export interface SocialItem {
  id: string;
  platform: string;
  title: string;
  author: string;
  authorHandle: string;
  url: string;
  score: number | null;
  comments: number | null;
  createdAt: string | null;
  excerpt: string;
  content: string;
  tags: string[];
}

export interface SocialFeed {
  platform: string;
  target: string;
  label: string;
  items: SocialItem[];
  fetchedAt: string;
}

export interface SocialEndpoints {
  reddit: string;
  github: string;
  bluesky: string;
  v2ex: string;
  mastodon: string;
}

/** 调试 / 验收钩子：覆盖五个连接器的端点（传空则恢复默认值）。 */
export function socialSetEndpoints(endpoints: Partial<SocialEndpoints> = {}): Promise<SocialEndpoints> {
  return invoke<SocialEndpoints>("social_set_endpoints", {
    reddit: endpoints.reddit ?? null,
    github: endpoints.github ?? null,
    bluesky: endpoints.bluesky ?? null,
    v2ex: endpoints.v2ex ?? null,
    mastodon: endpoints.mastodon ?? null,
  });
}

export function socialEndpoints(): Promise<SocialEndpoints> {
  return invoke<SocialEndpoints>("social_endpoints");
}

/** 抓取一个社交连接器的公开条目（只读、不登录）。 */
export function socialList(platform: string, target: string, limit?: number): Promise<SocialFeed> {
  return invoke<SocialFeed>("social_list", { platform, target, limit: limit ?? null });
}

/* ── 索引与搜索（src-tauri/src/index.rs） ── */

export interface IndexStatus {
  vault: string | null;
  total: number;
  indexed: number;
  ready: boolean;
  error: string | null;
}

export interface NoteSummary {
  path: string;
  rel: string;
  title: string;
  mtimeMs: number;
  words: number;
}

export interface SearchMatch {
  line: number;
  text: string;
  start: number;
  end: number;
}

export interface SearchHit {
  path: string;
  rel: string;
  title: string;
  score: number;
  preview: string;
  matches: SearchMatch[];
}

export interface SearchResponse {
  elapsedMs: number;
  ready: boolean;
  total: number;
  truncated: boolean;
  hits: SearchHit[];
}

export interface Backlink {
  path: string;
  rel: string;
  title: string;
  contexts: SearchMatch[];
}

export interface ResolvedLink {
  target: string;
  path: string | null;
}

export interface GraphNode {
  path: string;
  rel: string;
  title: string;
  degree: number;
  tags: string[];
  words: number;
  mtimeMs: number;
  /** 当前图谱搜索是否命中（后端按正文也算，前端看不到正文）。 */
  matched?: boolean;
}

export interface GraphEdge {
  source: string;
  target: string;
  count: number;
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
  totalNodes: number;
  totalEdges: number;
  truncated: boolean;
}

export interface TagCount {
  tag: string;
  count: number;
}

export function startIndex(vault: string): Promise<IndexStatus> {
  return invoke<IndexStatus>("start_index", { vault });
}

export function indexStatus(): Promise<IndexStatus> {
  return invoke<IndexStatus>("index_status");
}

export function rebuildIndex(): Promise<IndexStatus> {
  return invoke<IndexStatus>("rebuild_index");
}

export function stopIndex(): Promise<void> {
  return invoke<void>("stop_index");
}

export function indexUpsert(path: string, content: string): Promise<void> {
  return invoke<void>("index_upsert", { path, content });
}

export function listNotes(): Promise<NoteSummary[]> {
  return invoke<NoteSummary[]>("list_notes");
}

export function searchNotes(query: string, limit: number): Promise<SearchResponse> {
  return invoke<SearchResponse>("search_notes", { query, limit });
}

export function aiSearchNotes(query: string, limit: number): Promise<SearchResponse> {
  return invoke<SearchResponse>("ai_search_notes", { query, limit });
}

export function backlinks(path: string): Promise<Backlink[]> {
  return invoke<Backlink[]>("backlinks", { path });
}

export function resolveLinks(targets: string[]): Promise<ResolvedLink[]> {
  return invoke<ResolvedLink[]>("resolve_links", { targets });
}

export function graphData(query = ""): Promise<GraphData> {
  return invoke<GraphData>("graph_data", { query });
}

export function listTags(): Promise<TagCount[]> {
  return invoke<TagCount[]>("list_tags");
}

/* ── 库变化事件（watcher → 前端刷新树 / 索引） ── */

export interface VaultChange {
  path: string;
  rel: string;
  kind: "created" | "modified" | "removed";
}

export interface VaultChangedPayload {
  changes: VaultChange[];
  structural: boolean;
}

export function onVaultChanged(callback: (payload: VaultChangedPayload) => void): Promise<UnlistenFn> {
  return listen<VaultChangedPayload>("vault-changed", (event) => callback(event.payload));
}

/* ── 阅读收件箱（RSS / Atom 订阅 + 网页剪藏，PLAN §110） ──
   状态存在库内 .kn/reader.json；正文抽取与落盘在 src-tauri/src/reader.rs。 */

export interface ReaderFeed {
  id: string;
  url: string;
  title: string;
  siteUrl: string | null;
  addedAt: string;
  fetchedAt: string | null;
  error: string | null;
  groupName: string;
}

export interface ReaderItem {
  id: string;
  feedId: string;
  title: string;
  link: string;
  author: string | null;
  published: string | null;
  publishedMs: number | null;
  summary: string;
  content: string;
  read: boolean;
  /** 播客 enclosure 音频地址（PLAN §133）；没有音频的普通文章为 null。 */
  audioUrl?: string | null;
  audioType?: string | null;
  /** 音频时长（秒），来自 itunes:duration / JSON Feed duration；未知为 null。 */
  audioDuration?: number | null;
  /** Podcasting 2.0 `<podcast:transcript>` 声明的转写稿地址与类型（vtt / srt / json）。 */
  transcriptUrl?: string | null;
  transcriptType?: string | null;
}

export interface ReaderState {
  feeds: ReaderFeed[];
  items: ReaderItem[];
}

export interface ReaderArticle {
  url: string;
  title: string;
  byline: string | null;
  siteName: string | null;
  excerpt: string | null;
  publishedTime: string | null;
  leadImage: string | null;
  markdown: string;
  /** 已下载到 `剪藏/assets/<slug>/` 的图片数（旧值缺省按 0）。 */
  imagesSaved?: number;
  /** 没下载下来的图片数（保留原远程地址）。 */
  imagesFailed?: number;
}

export interface SavedClip {
  path: string;
  title: string;
  chars: number;
}

/** 转写稿存成时间戳笔记的结果（PLAN §133，Rust `SavedTranscript`）。 */
export interface SavedTranscript {
  path: string;
  title: string;
  chars: number;
  /** 识别到的格式：`vtt` / `srt` / `podcast-json` / `youtube-json` / `youtube-xml`。 */
  format: string;
  /** 清理 / 断句之后的段数。 */
  segments: number;
}

export interface OpmlImportResult {
  state: ReaderState;
  added: number;
  skipped: number;
  total: number;
}

export function readerState(vault: string): Promise<ReaderState> {
  return invoke<ReaderState>("reader_state", { vault });
}

export function readerAddFeed(vault: string, url: string): Promise<ReaderState> {
  return invoke<ReaderState>("reader_add_feed", { vault, url });
}

/** 把本地 Markdown 库（Obsidian 库或普通文件夹）登记为只读订阅源并扫描一次（PLAN §142）。 */
export function readerAddLocalVault(vault: string, path: string): Promise<ReaderState> {
  return invoke<ReaderState>("reader_add_local_vault", { vault, path });
}

/** 不给 feedId 就刷新全部订阅。 */
export function readerRefreshFeeds(vault: string, feedId?: string | null): Promise<ReaderState> {
  return invoke<ReaderState>("reader_refresh_feeds", { vault, feedId: feedId ?? null });
}

export function readerRemoveFeed(vault: string, feedId: string): Promise<ReaderState> {
  return invoke<ReaderState>("reader_remove_feed", { vault, feedId });
}

export function readerSetRead(vault: string, itemId: string, read: boolean): Promise<ReaderState> {
  return invoke<ReaderState>("reader_set_read", { vault, itemId, read });
}

/** 导入 OPML / 订阅列表（不抓取，导入后由「刷新」拉条目）。 */
export function readerImportOpml(vault: string, xml: string): Promise<OpmlImportResult> {
  return invoke<OpmlImportResult>("reader_import_opml", { vault, xml });
}

/** 导出当前订阅为 OPML 2.0 XML 文本。 */
export function readerExportOpml(vault: string): Promise<string> {
  return invoke<string>("reader_export_opml", { vault });
}

/** 抓网页正文并（给了 vault 时）把正文里图片下载到 `剪藏/assets/<slug>/`。 */
export function readerFetchArticle(
  url: string,
  vault?: string | null,
  token?: string | null,
): Promise<ReaderArticle> {
  return invoke<ReaderArticle>("reader_fetch_article", {
    url,
    vault: vault ?? null,
    token: token ?? null,
  });
}

/** 从订阅缓存里的条目还原文章，同样（给了 vault 时）本地化图片。 */
export function readerArticleForItem(
  vault: string,
  itemId: string,
  token?: string | null,
): Promise<ReaderArticle> {
  return invoke<ReaderArticle>("reader_article_for_item", { vault, itemId, token: token ?? null });
}

/** 抓取 / 抽正文 / 图片本地化的进度流：`reader-clip-progress`（网页剪藏）或 `reader-article-progress`（订阅条目）。 */
export function onReaderProgress(
  event: "reader-clip-progress" | "reader-article-progress",
  callback: (progress: ReaderProgress) => void,
): Promise<UnlistenFn> {
  return listen<ReaderProgress>(event, (e) => callback(e.payload));
}

/** 保存剪藏；`tags` 为可选标签（Rust 侧强制带上「剪藏」并做归一）。 */
export function readerSaveClip(vault: string, article: ReaderArticle, tags?: string[]): Promise<SavedClip> {
  return invoke<SavedClip>("reader_save_clip", { vault, article, tags: tags ?? null });
}

/** 把字幕 / 转写稿（SRT / VTT / 播客转写 JSON / YouTube 字幕）解析后存成时间戳笔记（PLAN §133）。 */
export function readerSaveTranscript(
  vault: string,
  title: string,
  source: string,
  content: string,
  options?: { audioUrl?: string | null; tags?: string[]; hint?: string | null },
): Promise<SavedTranscript> {
  return invoke<SavedTranscript>("reader_save_transcript", {
    vault,
    title,
    source,
    audioUrl: options?.audioUrl ?? null,
    tags: options?.tags ?? null,
    content,
    hint: options?.hint ?? null,
  });
}

/** 抓取播客条目 `<podcast:transcript>` 声明的字幕文本（只抓文本，不落盘；PDF 转写稿会被拒绝）。 */
export function readerFetchTranscript(url: string, hint?: string | null): Promise<string> {
  return invoke<string>("reader_fetch_transcript", { url, hint: hint ?? null });
}

/** 摸鱼背单词：打开独立的本地小窗（label "vocab"，始终置顶）。 */
export function vocabOpenWindow(): Promise<void> {
  return invoke<void>("vocab_open_window");
}

/* ── 全局快捷键与剪贴板（PLAN §119） ─────────────────────── */

export interface GlobalShortcutBinding {
  action: string;
  shortcut: string;
}

export interface GlobalShortcutFailure {
  action: string;
  reason: string;
}

export interface GlobalShortcutSyncResult {
  registered: GlobalShortcutBinding[];
  failed: GlobalShortcutFailure[];
}

/** 热键按下时后端发来的事件（`global_shortcut.rs` 的 `GlobalShortcutEventPayload`）。 */
export interface GlobalShortcutEventPayload {
  action: string;
  shortcut: string;
}

/** 把前端算好的热键清单整体同步给 Rust 重新注册（总开关 / 录制暂停时传空数组）。 */
export function globalShortcutsSync(
  shortcuts: GlobalShortcutBinding[],
): Promise<GlobalShortcutSyncResult> {
  return invoke<GlobalShortcutSyncResult>("global_shortcuts_sync", { shortcuts });
}

/** Rust 侧当前实际注册成功的快捷键（验收脚本用）。 */
export function globalShortcutsRegistered(): Promise<GlobalShortcutBinding[]> {
  return invoke<GlobalShortcutBinding[]>("global_shortcuts_registered");
}

/** 订阅系统级热键按下事件。 */
export function onGlobalShortcut(
  callback: (payload: GlobalShortcutEventPayload) => void,
): Promise<UnlistenFn> {
  return listen<GlobalShortcutEventPayload>("global-shortcut", (event) => callback(event.payload));
}

/** 读系统剪贴板文本；剪贴板里是图片或空时返回 `null`。 */
export function readClipboardText(): Promise<string | null> {
  return invoke<string | null>("read_clipboard_text");
}

/** 显示并聚焦主窗口。 */
export function globalShowMainWindow(): Promise<void> {
  return invoke<void>("global_show_main_window");
}

/** 显示 / 隐藏主窗口；返回切换后是否可见。 */
export function globalToggleMainWindow(): Promise<boolean> {
  return invoke<boolean>("global_toggle_main_window");
}

/** 唤起 / 隐藏摸鱼背单词小窗；返回切换后是否可见。 */
export function globalToggleVocabWindow(): Promise<boolean> {
  return invoke<boolean>("global_toggle_vocab_window");
}

/** 主窗口与背单词小窗的可见 / 聚焦状态（验收脚本用）。 */
export interface GlobalWindowState {
  main_visible: boolean;
  main_focused: boolean;
  vocab_visible: boolean;
  vocab_focused: boolean;
}

export function globalWindowState(): Promise<GlobalWindowState> {
  return invoke<GlobalWindowState>("global_window_state");
}

/** 把剪贴板里的纯文本存成一篇闪念笔记（`剪藏/` 目录）。 */
export function readerSaveSnippet(vault: string, text: string, tags?: string[]): Promise<SavedClip> {
  return invoke<SavedClip>("reader_save_snippet", { vault, text, tags: tags ?? null });
}

/* ── 电子书与 PDF（PLAN §132，src-tauri/src/books.rs） ── */

/** 当前库的书架状态：书列表 + PDF 高亮。 */
export function booksState(vault: string): Promise<BooksState> {
  return invoke<BooksState>("books_state", { vault });
}

/** 导入一本 EPUB / TXT / PDF：Rust 按内容 SHA-256 去重，重复导入保留已有进度与高亮。 */
export function booksImport(vault: string, path: string): Promise<BookImportResult> {
  return invoke<BookImportResult>("books_import", { vault, path });
}

/** 打开一本 EPUB / TXT 取章节 Markdown；PDF 的 chapters 为空，前端直接读 filePath 的字节。 */
export function booksOpen(vault: string, bookId: string): Promise<BookContent> {
  return invoke<BookContent>("books_open", { vault, bookId });
}

/** 写回阅读进度：PDF 带页码，EPUB / TXT 带章节索引与标题；返回最新书架状态。 */
export function booksProgress(
  vault: string,
  bookId: string,
  fraction: number,
  options?: {
    location?: string | null;
    chapter?: string | null;
    status?: string | null;
    page?: number | null;
    totalPages?: number | null;
    readingSecondsDelta?: number | null;
  },
): Promise<BooksState> {
  return invoke<BooksState>("books_progress", {
    vault,
    bookId,
    fraction,
    location: options?.location ?? null,
    chapter: options?.chapter ?? null,
    status: options?.status ?? null,
    page: options?.page ?? null,
    totalPages: options?.totalPages ?? null,
    readingSecondsDelta: options?.readingSecondsDelta ?? null,
  });
}

/** 给 PDF 某页添一条高亮（归一化矩形 + 文字 + 五色之一）；不写进 PDF 原件。 */
export function booksAddHighlight(
  vault: string,
  bookId: string,
  page: number,
  text: string,
  color: string,
  rects: HighlightRect[],
): Promise<BooksState> {
  return invoke<BooksState>("books_add_highlight", { vault, bookId, page, text, color, rects });
}

/** 删除一条高亮。 */
export function booksRemoveHighlight(vault: string, bookId: string, highlightId: string): Promise<BooksState> {
  return invoke<BooksState>("books_remove_highlight", { vault, bookId, highlightId });
}

/** 从书架删除一本书：连带删掉库内副本、封面与它的高亮。 */
export function booksDelete(vault: string, bookId: string): Promise<BooksState> {
  return invoke<BooksState>("books_delete", { vault, bookId });
}

/* ── Hacker News 精读（PLAN §141） ───────────────────── */

/** 拉取 Hacker News 榜单（top / best / new / ask / show；不传按默认首页热帖 30 条）。 */
export function hnList(kind?: string | null, limit?: number | null): Promise<HnListResult> {
  return invoke<HnListResult>("hn_list", { kind: kind ?? null, limit: limit ?? null });
}

/** 拉取单条帖子及其评论树与高信号评论。 */
export function hnStory(id: string): Promise<HnStoryDetail> {
  return invoke<HnStoryDetail>("hn_story", { id });
}

/** 当前生效的 HN 端点（验收脚本与本机替身 Firebase 用）。 */
export function hnEndpoints(): Promise<HnEndpoints> {
  return invoke<HnEndpoints>("hn_endpoints");
}

/** 覆盖 HN 端点（传空恢复环境变量 / 默认值）；只在调试与验收时用。 */
export function hnSetEndpoints(apiBase?: string | null, webBase?: string | null): Promise<HnEndpoints> {
  return invoke<HnEndpoints>("hn_set_endpoints", { apiBase: apiBase ?? null, webBase: webBase ?? null });
}
