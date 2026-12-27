/**
 * 前端到 Rust 的 invoke / listen 包装（Tauri 命令）。
 * 这里只做参数名与返回结构的映射；业务逻辑在 src/app/controller.ts 与 src-tauri/src。
 */
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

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
