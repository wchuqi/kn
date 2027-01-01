/**
 * Hacker News 精读的纯函数与类型（PLAN §141）。
 *
 * Rust `src-tauri/src/hn.rs` 返回榜单 `HnListResult` 与帖子详情 `HnStoryDetail`；
 * 这里负责：榜单 / 帖子 / 评论的展示文案、评论树先序折叠、以及「存为笔记」时
 * 把帖子与评论整理成 `ReaderArticle`（复用阅读收件箱的 `reader_save_clip`，写入 `剪藏/`）。
 *
 * Sip 对照：`src/components/HnReaderPane.tsx` 的评论区与「讨论速读」在 KN 落成
 * 评论树 + 高信号评论（`bestComments`），不搬 Sip 的云端讨论摘要。
 */

export type HnKind = "top" | "best" | "new" | "ask" | "show";

export const HN_KINDS: { id: HnKind; label: string }[] = [
  { id: "top", label: "热帖" },
  { id: "best", label: "最高分" },
  { id: "new", label: "最新" },
  { id: "ask", label: "Ask HN" },
  { id: "show", label: "Show HN" },
];

export const HN_KIND_LABEL: Record<HnKind, string> = {
  top: "热帖",
  best: "最高分",
  new: "最新",
  ask: "Ask HN",
  show: "Show HN",
};

export const HN_KIND_VERB: Record<HnKind, string> = {
  top: "热帖",
  best: "最高分",
  new: "最新",
  ask: "Ask HN",
  show: "Show HN",
};

export interface HnEndpoints {
  apiBase: string;
  webBase: string;
}

export interface HnStory {
  id: string;
  title: string;
  url: string;
  commentsUrl: string;
  domain: string;
  author: string;
  points: number;
  comments: number;
  publishedAt: string | null;
  publishedTs: number;
  storyText: string;
  rank: number;
  isSelfPost: boolean;
}

export interface HnComment {
  id: string;
  author: string;
  textHtml: string;
  textPlain: string;
  url: string;
  publishedAt: string | null;
  parentId: string | null;
  replyTo: string | null;
  depth: number;
  isOp: boolean;
  score: number;
  replyCount: number;
  deleted: boolean;
}

export interface HnListResult {
  kind: string;
  stories: HnStory[];
  fetchedAt: string;
}

export interface HnStoryDetail {
  story: HnStory;
  comments: HnComment[];
  bestComments: HnComment[];
  fetchedAt: string;
}

/* ── 展示文案 ───────────────────────────────────────── */

export function hnKindLabel(kind: string): string {
  const canonical = kind.trim().toLowerCase();
  return HN_KIND_LABEL[canonical as HnKind] ?? HN_KIND_LABEL.top;
}

export function hnHost(url: string): string {
  if (!url) return "";
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
  return host.replace(/^www\./, "");
}

/** 作文本行：`1. 标题` 这类序号 + 标题 + 分数 / 评论 / 域名，供简报、笔记一类摘要复用。 */
export function hnStorySummary(story: Pick<HnStory, "rank" | "title" | "points" | "comments" | "domain">): string {
  const meta = [
    `${story.points} 分`,
    `${story.comments} 条评论`,
    story.domain,
  ].filter((part) => part && part.length > 0);
  return `${story.rank}. ${story.title.trim() || "（无标题）"} — ${meta.join(" · ")}`;
}

/** 帖子卡片上的元信息：作者 · 分数 · 评论 · 站点 · 时间。 */
export function hnStoryMeta(story: HnStory): string {
  const parts: string[] = [];
  if (story.author) parts.push(`@${story.author}`);
  parts.push(`${story.points} 分`);
  parts.push(`${story.comments} 条评论`);
  if (story.domain) parts.push(story.domain);
  else if (story.isSelfPost) parts.push("自帖");
  const when = formatHnTime(story.publishedTs || msFromIso(story.publishedAt));
  if (when) parts.push(when);
  return parts.join(" · ");
}

/** 与阅读收件箱的 `formatReaderDate` 同风格的本地时间：今天显示时分，今年显示月日，否则带年。 */
export function formatHnTime(ms: number | null | undefined): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return "";
  const date = new Date(ms);
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const hm = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  if (date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate()) {
    return `今天 ${hm}`;
  }
  if (date.getFullYear() === now.getFullYear()) {
    return `${date.getMonth() + 1} 月 ${date.getDate()} 日 ${hm}`;
  }
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${hm}`;
}

/** 从 `publishedAt`（RFC3339）或 `publishedTs`（毫秒）取毫秒时间戳；没有折返 0。 */
export function msFromIso(raw: string | null | undefined): number {
  if (!raw) return 0;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** 评论卡片上的元信息：`@author · OP · 回复 @replyTo · 信号 N · 时间`。 */
export function hnCommentMeta(comment: Pick<HnComment, "author" | "isOp" | "replyTo" | "score" | "deleted" | "publishedAt" | "parentId">): string {
  if (comment.deleted) return "[已删除]";
  const parts: string[] = [];
  parts.push(`@${comment.author || "anon"}`);
  if (comment.isOp) parts.push("OP");
  if (comment.replyTo && comment.replyTo !== comment.author) parts.push(`回复 @${comment.replyTo}`);
  if (comment.score > 0) parts.push(`信号 ${comment.score}`);
  const when = formatHnTime(msFromIso(comment.publishedAt));
  if (when) parts.push(when);
  return parts.join(" · ");
}

export function hnCommentExcerpt(comment: Pick<HnComment, "textPlain" | "deleted">, max = 160): string {
  if (comment.deleted) return "[已删除]";
  const text = comment.textPlain.replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max).trimEnd()}…`;
}

/* ── 评论树 ─────────────────────────────────────────── */

export interface HnThreadNode {
  comment: HnComment;
  children: HnThreadNode[];
}

/**
 * 评论先序列表 → 顶层楼分组：先按 `parentId` 挂到父评论下面，父评论不在列表里
 * （或 `parentId` 为空 / 自己）就按 `depth` 栈兜底；孤儿回复当成一楼，避免丢失。
 * 返回的顶层楼与子节点都保持传入的先序，不重排。
 */
export function hnCommentThreads(comments: HnComment[]): HnThreadNode[] {
  const threads: HnThreadNode[] = [];
  const byId = new Map<string, HnThreadNode>();
  const stack: HnThreadNode[] = [];
  for (const comment of comments) {
    const nodeDepth = (node: HnThreadNode) => {
      const value = node.comment.depth;
      return Number.isFinite(value) ? Math.max(0, value) : 0;
    };
    const depth = Number.isFinite(comment.depth) ? Math.max(0, comment.depth) : 0;
    const node: HnThreadNode = { comment, children: [] };
    const parentById = comment.parentId ? byId.get(comment.parentId) : undefined;
    if (parentById) {
      parentById.children.push(node);
    } else if (depth > 0 && stack.length > 0) {
      while (stack.length > 0 && nodeDepth(stack[stack.length - 1]) >= depth) stack.pop();
      const parent = stack[stack.length - 1];
      if (parent) parent.children.push(node);
      else threads.push(node);
    } else {
      threads.push(node);
    }
    stack.push(node);
    if (comment.id) byId.set(comment.id, node);
  }
  return threads;
}

/** 先序节点 → 列表（用于「全部展开」的折叠键推断）。 */
export function flattenHnThreads(nodes: HnThreadNode[]): HnComment[] {
  const out: HnComment[] = [];
  const walk = (list: HnThreadNode[]) => {
    for (const node of list) {
      out.push(node.comment);
      walk(node.children);
    }
  };
  walk(nodes);
  return out;
}

/** 默认折叠规则：楼层深度大于 1 的回复折叠起来，只留「展开 N 条回复」按钮（Sip 讨论区的收拢阅读）。 */
export function defaultCollapsedHnComments(threads: HnThreadNode[]): Set<string> {
  const collapsed = new Set<string>();
  const walk = (nodes: HnThreadNode[], depth: number) => {
    for (const node of nodes) {
      if (depth >= 1 && node.children.length > 0) {
        collapsed.add(node.comment.id);
      }
      walk(node.children, depth + 1);
    }
  };
  walk(threads, 0);
  return collapsed;
}

/** 统计节点及其后代数量（含自身）。 */
export function hnThreadCount(node: HnThreadNode): number {
  let count = 1;
  for (const child of node.children) count += hnThreadCount(child);
  return count;
}

/** 评论树里除顶层外有多少条回复（用于「共 N 条评论 · M 条回复」一类的状态行）。 */
export function hnCommentCounts(comments: HnComment[]): { total: number; topLevel: number; replies: number; deleted: number } {
  let deleted = 0;
  let topLevel = 0;
  for (const comment of comments) {
    if (comment.deleted) deleted += 1;
    if ((Number.isFinite(comment.depth) ? Math.max(0, comment.depth) : 0) === 0) topLevel += 1;
  }
  const total = comments.length;
  return { total, topLevel, replies: total - topLevel, deleted };
}

export function hnStoryDetailLine(detail: HnStoryDetail): string {
  const counts = hnCommentCounts(detail.comments);
  const parts = [`${detail.story.points} 分`, `${detail.story.comments} 条评论`];
  if (detail.story.domain) parts.push(detail.story.domain);
  return parts.join(" · ") + (counts.total !== detail.story.comments ? `（取到 ${counts.total} 条）` : "");
}

/* ── 存为笔记 ───────────────────────────────────────── */

function escapeMdLinkText(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\[/g, "\\[").replace(/\]/g, "\\]");
}

function escapeMdUrl(url: string): string {
  if (!/^https?:\/\//i.test(url)) return url;
  if (/[\s()<>]/.test(url)) return `<${url.replace(/</g, "%3C").replace(/>/g, "%3E").replace(/ /g, "%20")}>`;
  return url;
}

function mdLink(text: string, url: string): string {
  const label = escapeMdLinkText(text.trim() || "链接");
  const target = escapeMdUrl(url.trim());
  if (!/^https?:\/\//i.test(url.trim())) return `${label}（${url.trim()}）`;
  return `[${label}](${target})`;
}

function hnNoteTitle(story: Pick<HnStory, "title" | "id">): string {
  const base = story.title.replace(/\s+/g, " ").trim();
  return `HN：${base || story.id}`;
}

export interface HnArticleOptions {
  /** 是否把评论树并入笔记（默认只收高信号评论 + 顶层楼撮要）。 */
  includeComments?: boolean;
  /** 最多收多少条评论（默认 30，0 表示全收）。 */
  commentLimit?: number;
}

/**
 * 帖子详情 → `ReaderArticle`（喂给既有 `reader_save_clip`，落到 `剪藏/HN：标题.md`）。
 * 正文包含：来源行、分数 / 评论 / 站点 / 发布时间、自帖正文或外链摘记、
 * 高信号评论（最多 4 条）、评论树（先序，带 OP / 回复 / 信号 / 删除标记）。
 */
export function hnNoteArticle(detail: HnStoryDetail, options: HnArticleOptions = {}): {
  url: string;
  title: string;
  byline: string | null;
  siteName: string | null;
  excerpt: string | null;
  publishedTime: string | null;
  leadImage: string | null;
  markdown: string;
  imagesSaved: number;
  imagesFailed: number;
} {
  const { story, comments, bestComments } = detail;
  const includeComments = options.includeComments ?? true;
  const commentLimit = options.commentLimit ?? 30;

  const lines: string[] = [];
  lines.push(`> 来源：[Hacker News 讨论](${story.commentsUrl})${story.isSelfPost ? "" : ` · 原文：[${story.domain || "原文"}](${story.url})`}`);
  lines.push(`> ${story.points} 分 · ${story.comments} 条评论 · @${story.author || "hn"}${story.isSelfPost ? " · 自帖" : story.domain ? ` · ${story.domain}` : ""}${formatHnTime(story.publishedTs || msFromIso(story.publishedAt)) ? ` · ${formatHnTime(story.publishedTs || msFromIso(story.publishedAt))}` : ""}`);
  lines.push("");

  if (story.isSelfPost && story.storyText.trim()) {
    lines.push("## 帖子正文");
    lines.push("");
    lines.push(story.storyText.trim());
    lines.push("");
  } else if (!story.isSelfPost) {
    lines.push(`原文：${mdLink(story.title, story.url)}`);
    lines.push("");
  }

  if (bestComments.length > 0) {
    lines.push("## 高信号评论");
    lines.push("");
    for (const comment of bestComments) {
      lines.push(`- ${mdLink(`@${comment.author}`, comment.url)} · 信号 ${comment.score}${comment.isOp ? " · OP" : ""}${comment.replyTo ? ` · 回复 @${comment.replyTo}` : ""}`);
      for (const line of comment.textPlain.split(/\r?\n/)) {
        lines.push(`  ${line}`);
      }
    }
    lines.push("");
  }

  if (includeComments && comments.length > 0) {
    const shown = commentLimit > 0 ? comments.slice(0, commentLimit) : comments;
    lines.push("## 评论");
    lines.push("");
    for (const comment of shown) {
      const indent = "  ".repeat(Math.max(0, Math.min(4, comment.depth)));
      if (comment.deleted) {
        lines.push(`${indent}- _[已删除]_`);
        continue;
      }
      const badges = [
        comment.isOp ? "OP" : "",
        comment.replyTo && comment.replyTo !== comment.author ? `回复 @${comment.replyTo}` : "",
        comment.score > 0 ? `信号 ${comment.score}` : "",
      ].filter(Boolean);
      lines.push(`${indent}- ${mdLink(`@${comment.author}`, comment.url)}${badges.length ? ` · ${badges.join(" · ")}` : ""}`);
      for (const line of comment.textPlain.split(/\r?\n/)) {
        lines.push(`${indent}  ${line}`);
      }
    }
    if (commentLimit > 0 && comments.length > commentLimit) {
      lines.push("");
      lines.push(`_另有 ${comments.length - commentLimit} 条评论未写入，去 HN 讨论区查看。_`);
    }
    lines.push("");
  }

  if (story.storyText.trim() && !story.isSelfPost) {
    // 外链帖子没有抓正文；storyText 为空。
  }

  lines.push(`原讨论：${story.commentsUrl}`);
  lines.push("");

  const markdown = lines.join("\n");
  return {
    url: story.commentsUrl,
    title: hnNoteTitle(story),
    byline: story.author ? `@${story.author}` : null,
    siteName: "Hacker News",
    excerpt: story.title,
    publishedTime: story.publishedAt,
    leadImage: null,
    markdown,
    imagesSaved: 0,
    imagesFailed: 0,
  };
}

/** 「存为笔记」成功后给用户的提示。 */
export function hnSavedMessage(title: string, chars: number): string {
  return `已存为笔记：${title}（${chars} 字）`;
}

/** 榜单状态行：`热帖 · 30 条 · 拉取时间 12:00`。 */
export function hnListStatus(kind: string, count: number, fetchedAt: string | null | undefined): string {
  const when = formatHnTime(msFromIso(fetchedAt));
  return `${hnKindLabel(kind)} · ${count} 条${when ? ` · 拉取于 ${when}` : ""}`;
}

/** 校验外部 URL 是否可给「打开原文」用（只接受 http / https）。 */
export function isHnExternalUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}
