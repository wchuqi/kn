/**
 * 阅读收件箱（RSS / Atom 订阅 + 网页剪藏）的纯函数与小工具。
 * 数据结构与 src-tauri/src/reader.rs 一一对应（serde camelCase）。
 * 这里不放网络调用：抓取 / 解析 / 落盘都在 Rust 侧，前端只走 bridge.ts。
 */

export interface ReaderFeed {
  id: string;
  url: string;
  title: string;
  siteUrl: string | null;
  addedAt: string;
  fetchedAt: string | null;
  error: string | null;
  /** OPML 导入的分组路径（如「技术」「技术 / 播客」）；手加的订阅为空串。 */
  groupName?: string;
  /** 订阅源自带的站点描述（Rust `description`）。 */
  description?: string;
  /** 订阅源声明的图标地址（Rust `iconUrl`）。 */
  iconUrl?: string | null;
  /** 已下载到库内的图标，相对库根的路径（`.kn/reader-icons/<feedId>.<ext>`，Rust `iconPath`）。 */
  iconPath?: string | null;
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
  /** enclosure 的 MIME 类型（如 audio/mpeg）。 */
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
  /** 已下载到 `剪藏/assets/<slug>/` 的图片数（Rust `images_saved`，旧值缺省按 0）。 */
  imagesSaved?: number;
  /** 没下载下来的图片数（Rust `images_failed`，这些图片保留原远程地址）。 */
  imagesFailed?: number;
}

export interface SavedClip {
  path: string;
  title: string;
  chars: number;
}

export interface OpmlImportResult {
  state: ReaderState;
  added: number;
  skipped: number;
  total: number;
}

export interface CleanUrlResult {
  url: string;
  error: string | null;
}

/** Rust 抓取 / 抽取 / 图片本地化的进度事件载荷（`reader-clip-progress` / `reader-article-progress`）。 */
export interface ReaderProgress {
  /** 任务 token：前端每次抓取生成一个，用来过滤旧任务的迟到事件。 */
  token: string;
  /** `fetch` 抓页面、`extract` 抽正文、`images` 下载图片、`done` 收尾。 */
  stage: string;
  /** 整条流程的百分比（0–100）。 */
  percent: number;
  /** 图片阶段已处理 / 总数的张数。 */
  done: number;
  total: number;
  saved: number;
  failed: number;
}

/**
 * 清掉首尾空白并补全协议（没写协议按 https:// 处理），只接受 http / https。
 * 与 Rust `reader::validate_url` 的规则一致。
 */
export function cleanReaderUrl(input: string): CleanUrlResult {
  const trimmed = (input ?? "").trim();
  if (!trimmed) {
    return { url: "", error: "请输入网址" };
  }
  let candidate = trimmed;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { url: "", error: "只支持 http:// 或 https:// 链接" };
    }
    return { url: parsed.toString(), error: null };
  } catch {
    return { url: "", error: "网址格式不正确，请填写完整的 http(s) 链接" };
  }
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** 条目日期：优先用毫秒时间戳（本地时区 YYYY-MM-DD），否则截原文前 10 位。 */
export function formatReaderDate(ms: number | null | undefined, raw?: string | null): string {
  if (typeof ms === "number" && Number.isFinite(ms)) {
    const date = new Date(ms);
    if (!Number.isNaN(date.getTime())) {
      return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
    }
  }
  const text = (raw ?? "").trim();
  return text ? text.slice(0, 10) : "";
}

function sortByPublished(items: ReaderItem[]): ReaderItem[] {
  return items.slice().sort((a, b) => {
    const aMs = a.publishedMs;
    const bMs = b.publishedMs;
    if (aMs === null && bMs === null) return 0;
    if (aMs === null) return 1;
    if (bMs === null) return -1;
    return bMs - aMs;
  });
}

export interface ReaderFilter {
  /** `"all"` 或空表示全部订阅；否则只看某个订阅源。 */
  feedId?: string | null;
  /** 已读筛选：全部 / 只看未读 / 只看已读；缺省时退回 `unreadOnly`。 */
  readState?: "all" | "unread" | "read";
  /** 旧字段（只看未读）；`readState` 存在时被忽略。 */
  unreadOnly?: boolean;
  query?: string;
}

/** 当前视图要显示的条目：按订阅源、未读、关键字过滤，按发布时间倒序。 */
export function filterReaderItems(state: ReaderState, filter: ReaderFilter = {}): ReaderItem[] {
  const feedId = filter.feedId && filter.feedId !== "all" ? filter.feedId : null;
  const query = (filter.query ?? "").trim().toLowerCase();
  const readState = filter.readState ?? (filter.unreadOnly ? "unread" : "all");
  const matched = state.items.filter((item) => {
    if (feedId !== null && item.feedId !== feedId) return false;
    if (readState === "unread" && item.read) return false;
    if (readState === "read" && !item.read) return false;
    if (query) {
      const haystack = `${item.title}\n${item.summary}\n${item.author ?? ""}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
  return sortByPublished(matched);
}

/** 未读条数：给全部或某个订阅源数。 */
export function unreadCount(items: ReaderItem[], feedId?: string | null): number {
  const scope = feedId && feedId !== "all" ? feedId : null;
  return items.filter((item) => !item.read && (scope === null || item.feedId === scope)).length;
}

export function readerStats(state: ReaderState): { feeds: number; items: number; unread: number } {
  return {
    feeds: state.feeds.length,
    items: state.items.length,
    unread: unreadCount(state.items),
  };
}

/** 订阅源显示名：标题为空时退回域名，再不行用地址。 */
export function feedDisplayTitle(feed: Pick<ReaderFeed, "title" | "siteUrl" | "url">): string {
  const title = feed.title.trim();
  if (title) return title;
  for (const candidate of [feed.siteUrl, feed.url]) {
    if (!candidate) continue;
    try {
      const host = new URL(candidate).host;
      if (host) return host;
    } catch {
      // 忽略，继续试下一个
    }
  }
  return "未命名订阅";
}

/* ── 本地库只读订阅（Obsidian 库 / 任意 Markdown 文件夹；PLAN §142） ── */

/** 本地库订阅源：id 以 `local-` 开头，url 是 `obsidian://open?path=<库路径>`，刷新时只重扫本地文件夹。 */
export function isLocalFeed(feed: Pick<ReaderFeed, "id" | "url">): boolean {
  return (feed.id ?? "").startsWith("local-") || (feed.url ?? "").startsWith("obsidian://");
}

/** 还原本地库订阅源指向的文件夹路径（`obsidian://open?path=` 的百分号编码参数）。 */
export function localVaultPath(feed: Pick<ReaderFeed, "id" | "url">): string {
  const url = feed.url ?? "";
  if (!url.startsWith("obsidian://open?path=")) return "";
  const raw = url.slice("obsidian://open?path=".length).split("&")[0] ?? "";
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** 侧栏本地库区的固定说明：只读、不改写源笔记。 */
export const LOCAL_VAULT_HINT = "本地库只读：只读取 Markdown 笔记，不改写源文件；刷新时重新扫描。";

/** 添加本地库后的提示：`已添加本地库「书架」，扫描到 N 篇笔记（只读）`。 */
export function localVaultAddedMessage(title: string, count: number): string {
  return `已添加本地库「${title}」，扫描到 ${count} 篇笔记（只读）`;
}

/** 与 Rust `sanitize_file_name` 一致：去掉 Windows 非法字符、压空白、截 80 字。 */
export function sanitizeClipTitle(title: string): string {
  const raw = (title ?? "").trim();
  let out = "";
  const limit = 80;
  for (const ch of raw) {
    if ([...out].length >= limit) break;
    const code = ch.codePointAt(0) ?? 0;
    if (code < 32 || '<>:"/\\|?*'.includes(ch)) out += " ";
    else out += ch;
  }
  const cleaned = out
    .split(/\s+/)
    .filter(Boolean)
    .join(" ")
    .replace(/^\.+|\.+$/g, "")
    .trim();
  return cleaned || "剪藏";
}

/** 存为笔记后在库里的相对路径（给界面提示用）：`剪藏/<标题>.md`。 */
export function clipNoteRelPath(title: string): string {
  return `剪藏/${sanitizeClipTitle(title)}.md`;
}

/** 存为笔记后的完整绝对路径：`<vault>/剪藏/<标题>.md`；也给只读预览当 `docPath` 解析本地图片。 */
export function clipAssetDocPath(vault: string, title: string): string {
  const base = vault.replace(/[\\/]+$/, "");
  return `${base}\\${clipNoteRelPath(title).replace(/\//g, "\\")}`;
}

/** 抓取进度的一句话文案：图片阶段报 `done/total`，其余报百分比；没有进度时用 fallback。 */
export function readerProgressLabel(progress: ReaderProgress | null | undefined, fallback: string): string {
  if (!progress) return fallback;
  if (progress.stage === "images") return `正在下载图片 ${progress.done}/${progress.total}`;
  return `抓取中… ${progress.percent}%`;
}

/** 剪藏保存后的图片本地化摘要：成功 / 失败都报，都没有时给空串（界面不显示）。 */
export function clipImageSummary(saved: number | null | undefined, failed: number | null | undefined): string {
  const ok = Math.max(0, Math.floor(saved ?? 0));
  const bad = Math.max(0, Math.floor(failed ?? 0));
  if (ok > 0 && bad > 0) return `已本地化 ${ok} 张图片，${bad} 张未下载`;
  if (ok > 0) return `已本地化 ${ok} 张图片`;
  if (bad > 0) return `${bad} 张图片未下载，保留原地址`;
  return "";
}

/** 条目摘要预览：空白时给占位文案；过长截断。 */
export function itemPreview(item: Pick<ReaderItem, "summary">, max = 120): string {
  const text = (item.summary ?? "").replace(/\s+/g, " ").trim();
  if (!text) return "（这条订阅没有摘要，点开可抓取原文）";
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** 当前订阅源刷新结果的一句话状态：给侧栏顶部显示。 */
export function feedsStatusLine(state: ReaderState): string {
  const failed = state.feeds.filter((feed) => feed.error);
  const stats = readerStats(state);
  if (stats.feeds === 0) return "还没有订阅";
  if (failed.length > 0) return `${stats.feeds} 个订阅 · ${failed.length} 个刷新失败`;
  return `${stats.feeds} 个订阅 · ${stats.items} 条 · ${stats.unread} 条未读`;
}

/** OPML 导入后提示条：新增 / 跳过 / 全是旧订阅 / 空文件。 */
export function opmlImportMessage(added: number, skipped: number): string {
  if (added > 0 && skipped > 0) return `已导入 ${added} 个订阅，跳过 ${skipped} 个已存在的`;
  if (added > 0) return `已导入 ${added} 个订阅，点「刷新」抓取条目`;
  if (skipped > 0) return `这 ${skipped} 个订阅都已经在列表里了`;
  return "OPML 里没有新的订阅";
}

/** 导出 OPML 时统计会被写出的订阅（只算 http / https，与 Rust `export_opml` 一致）。 */
export function exportableFeedCount(feeds: Pick<ReaderFeed, "url">[]): number {
  return feeds.filter((feed) => /^https?:\/\//i.test(feed.url.trim())).length;
}

/** 订阅图标在磁盘上的绝对路径：`<vault>/.kn/reader-icons/<feedId>.<ext>`；没有图标时为空串。 */
export function feedIconPath(vault: string, feed: Pick<ReaderFeed, "iconPath">): string {
  const rel = (feed.iconPath ?? "").trim();
  if (!rel) return "";
  const base = vault.replace(/[\\/]+$/, "");
  return `${base}\\${rel.replace(/\//g, "\\")}`;
}

/** 订阅没有图标时的首字母标记：标题里第一个字母或数字，转大写；都没有时用「订」。 */
export function feedMonogram(feed: Pick<ReaderFeed, "title" | "siteUrl" | "url">): string {
  const title = feedDisplayTitle(feed);
  for (const ch of title) {
    if (/[\p{L}\p{N}]/u.test(ch)) return ch.toUpperCase();
  }
  return "订";
}

/** 订阅首字母色块的配色组数（同 Sip `SubscriptionMark` 的 6 组 swatch，KN 自己取值）。 */
export const FEED_SWATCH_COUNT = 6;

/** 按订阅 id 稳定地取一组配色（0..5），与 Sip `SubscriptionMark` 的哈希取色同思路。 */
export function feedSwatchIndex(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return hash % FEED_SWATCH_COUNT;
}

/** 订阅源标题属性：地址 + 分组（如果有）+ 站点描述（如果有）。 */
export function feedTooltip(
  feed: Pick<ReaderFeed, "id" | "url" | "groupName" | "description">,
): string {
  const lines = [isLocalFeed(feed) ? localVaultPath(feed) || feed.url : feed.url];
  const group = (feed.groupName ?? "").trim();
  if (group) lines.push(`分组：${group}`);
  const description = (feed.description ?? "").trim();
  if (description) lines.push(description);
  return lines.join("\n");
}

/**
 * 剪藏标签输入解析，与 Rust `reader::normalize_clip_tags` 规则一致：
 * 按逗号 / 空白切分，去首尾空白与前导 `#`，只留字母、数字、`_`、`-`、`/`，
 * 至少一个非数字字符；忽略大小写去重，最多 20 个，并强制带上「剪藏」。
 */
export function parseClipTags(input: string): string[] {
  const out: string[] = ["剪藏"];
  const seen = new Set<string>(["剪藏"]);
  for (const piece of (input ?? "").split(/[,\uff0c\s]+/)) {
    const cleaned = piece
      .trim()
      .replace(/^#+/, "")
      .trim()
      .replace(/[^\p{L}\p{N}_\-/]/gu, "");
    if (!cleaned) continue;
    if (/^\p{N}+$/u.test(cleaned)) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= 20) break;
  }
  return out;
}

/* ── 剪藏标签建议（改编自 Sip `src/utils/tagSuggestions.ts` 的 `suggestArticleTags`） ── */

export interface ClipTagSuggestArticle {
  title?: string;
  siteName?: string | null;
  byline?: string | null;
  excerpt?: string | null;
  markdown?: string;
}

/** 双语主题词典：与 Sip `CURATED_TOPICS` 同一套 15 组（出处见 third_party/sip/README.md）。 */
const CLIP_TOPIC_TAGS: ReadonlyArray<{ tag: string; keywords: readonly string[] }> = [
  { tag: "AI", keywords: ["openai", "anthropic", "claude", "gemini", "gpt", "llm", "agent", "人工智能", "智能体", "ai"] },
  { tag: "大模型", keywords: ["llm", "foundation model", "大模型", "语言模型", "kimi", "deepseek", "qwen", "llama", "推理模型"] },
  { tag: "芯片", keywords: ["chip", "gpu", "cuda", "kernel", "算子", "芯片", "英伟达", "nvidia", "etched", "tpu", "roofline", "算力"] },
  { tag: "产品", keywords: ["product", "roadmap", "pmf", "retention", "产品经理", "产品设计", "留存", "增长", "商业化"] },
  { tag: "设计", keywords: ["design", "ux", "ui", "typography", "interface", "设计", "交互", "排版", "体验", "审美"] },
  { tag: "编程", keywords: ["code", "coding", "rust", "typescript", "python", "compiler", "编程", "代码", "架构", "开发", "工程"] },
  { tag: "开源", keywords: ["open source", "open-source", "github", "mit license", "apache", "开源"] },
  { tag: "创业", keywords: ["startup", "founder", "seed", "yc", "创业", "创始人", "独立开发", "出海"] },
  { tag: "商业", keywords: ["revenue", "pricing", "market", "business", "商业", "盈利", "定价", "竞争", "市场"] },
  { tag: "效率", keywords: ["productivity", "workflow", "automation", "habit", "效率", "工作流", "自动化", "工具"] },
  { tag: "写作", keywords: ["writing", "essay", "newsletter", "blog", "写作", "表达", "文章", "博客"] },
  { tag: "播客", keywords: ["podcast", "episode", "interview", "播客", "访谈", "对话"] },
  { tag: "阅读", keywords: ["reading", "book", "highlight", "阅读", "读书", "笔记", "书单"] },
  { tag: "科学", keywords: ["paper", "research", "study", "science", "physics", "论文", "研究", "实验", "科学"] },
  { tag: "投资", keywords: ["invest", "valuation", "capital", "fund", "投资", "估值", "融资", "资本"] },
];

/** 去掉 Markdown / HTML 标记并压空白，取前 1500 字当正文片段（对应 Sip `stripHtmlFast`）。 */
function stripMarkupFast(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/^\s{0,3}(?:#{1,6}|>|[-*+]|\d+\.)\s+/gm, " ")
    .replace(/[*_`~]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** 关键词匹配：1–3 位英文 / 数字词按词边界匹配（避免 daily 命中 ai），其余按子串。 */
function matchesClipKeyword(haystackLower: string, keyword: string): boolean {
  const kw = keyword.toLowerCase();
  if (!kw) return false;
  if (/^[a-z0-9_-]{1,3}$/i.test(kw)) {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, "i").test(haystackLower);
  }
  return haystackLower.includes(kw);
}

/**
 * 给一篇剪藏文章推荐最多 `max` 个标签（改编自 Sip `suggestArticleTags`）：
 * 1. 先拿库里已有标签（调用方按使用频次排好序）匹配标题 + 正文片段，命中就优先复用；
 * 2. 不够再查双语主题词典，只匹配标题（避免正文里顺带提到的词乱贴标签）；
 * 3. 已经填进输入框的标签（attached，含「剪藏」）不再重复推荐。
 */
export function suggestClipTags(
  article: ClipTagSuggestArticle,
  existingLabels: string[],
  attached: string[] = [],
  max = 3,
): string[] {
  const limit = Math.max(0, Math.floor(max));
  if (limit === 0) return [];
  const attachedSet = new Set(
    attached.map((tag) => tag.trim().replace(/^#+/, "").toLowerCase()).filter(Boolean),
  );
  const titleHay = `${article.title ?? ""} ${article.siteName ?? ""} ${article.byline ?? ""} ${article.excerpt ?? ""}`.toLowerCase();
  const bodySnippet = article.markdown ? stripMarkupFast(article.markdown).slice(0, 1500).toLowerCase() : "";
  const fullHay = `${titleHay} ${bodySnippet}`;

  const picked: string[] = [];
  const pickedLower = new Set<string>();
  const pushUnique = (raw: string): boolean => {
    const clean = raw.trim().replace(/^#+/, "");
    const low = clean.toLowerCase();
    if (!clean || attachedSet.has(low) || pickedLower.has(low)) return false;
    picked.push(clean);
    pickedLower.add(low);
    return true;
  };

  // Pass 1：库里已有标签优先（调用方按使用频次排好序）
  for (const label of existingLabels) {
    if (picked.length >= limit) break;
    const clean = label.trim().replace(/^#+/, "");
    if (!clean || clean.length < 2) continue;
    if (matchesClipKeyword(fullHay, clean)) pushUnique(clean);
  }

  // Pass 2：双语主题词典兜底，优先沿用库里已有标签的大小写
  if (picked.length < limit) {
    const existingByLower = new Map<string, string>();
    for (const label of existingLabels) {
      const clean = label.trim().replace(/^#+/, "");
      if (clean && !existingByLower.has(clean.toLowerCase())) existingByLower.set(clean.toLowerCase(), clean);
    }
    for (const entry of CLIP_TOPIC_TAGS) {
      if (picked.length >= limit) break;
      if (entry.keywords.some((kw) => matchesClipKeyword(titleHay, kw))) {
        pushUnique(existingByLower.get(entry.tag.toLowerCase()) ?? entry.tag);
      }
    }
  }

  return picked;
}

/* ── 播客音频 enclosure 与转写稿（PLAN §133） ───────────────── */

/** 是否是可播放的音频地址（http / https 才放给 `<audio>`，其余一律当作没有音频）。 */
export function hasAudioEnclosure(item: Pick<ReaderItem, "audioUrl"> | null | undefined): boolean {
  const url = (item?.audioUrl ?? "").trim();
  return /^https?:\/\//i.test(url);
}

/** 秒数转 `mm:ss` / `h:mm:ss`（不显示小数；无效或负数返回空串）。 */
export function formatAudioTime(totalSeconds: number | null | undefined): string {
  if (totalSeconds === null || totalSeconds === undefined || !Number.isFinite(totalSeconds) || totalSeconds < 0) {
    return "";
  }
  const whole = Math.floor(totalSeconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const seconds = whole % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** 条目详情里的音频摘要：`MP3 · 01:05` 或只有时长 / 只有类型；没有音频返回空串。 */
export function audioEnclosureSummary(item: Pick<ReaderItem, "audioUrl" | "audioType" | "audioDuration">): string {
  if (!hasAudioEnclosure(item)) return "";
  const mime = (item.audioType ?? "").trim().toLowerCase();
  const parts: string[] = [];
  if (mime) {
    const short = mime === "audio/mpeg" || mime === "audio/mp3"
      ? "MP3"
      : mime === "audio/mp4" || mime === "audio/x-m4a" || mime === "audio/m4a"
        ? "M4A"
        : mime === "audio/ogg"
          ? "OGG"
          : mime === "audio/wav" || mime === "audio/x-wav"
            ? "WAV"
            : mime.replace(/^audio\//, "").toUpperCase();
    parts.push(short);
  }
  const duration = formatAudioTime(item.audioDuration);
  if (duration) parts.push(duration);
  return parts.join(" · ");
}

/** 条目是否声明了转写稿地址（http / https 才算）。 */
export function hasTranscriptLink(item: Pick<ReaderItem, "transcriptUrl"> | null | undefined): boolean {
  const url = (item?.transcriptUrl ?? "").trim();
  return /^https?:\/\//i.test(url);
}

/** 转写稿链接的类型标签：`VTT` / `SRT` / `JSON`，未知时用 `type` 原样或「转写稿」。 */
export function transcriptTypeLabel(type: string | null | undefined): string {
  const raw = (type ?? "").trim().toLowerCase();
  if (!raw) return "转写稿";
  if (raw.includes("vtt")) return "VTT";
  if (raw.includes("srt") || raw.includes("subrip")) return "SRT";
  if (raw.includes("json")) return "JSON";
  if (raw.includes("xml")) return "XML";
  if (raw.includes("pdf")) return "PDF";
  return raw.split(";")[0]?.split("/").pop()?.toUpperCase() || "转写稿";
}

/** 保存转写稿后的回显：`已存为时间戳笔记：剪藏 / 标题（VTT，2 段）`。 */
export function transcriptSavedMessage(saved: Pick<SavedClip, "title"> & { format?: string; segments?: number }): string {
  const format = (saved.format ?? "").trim().toUpperCase();
  const extra = format && saved.segments !== undefined ? `（${format}，${saved.segments} 段）` : "";
  return `已存为时间戳笔记：剪藏 / ${saved.title}${extra}`;
}
