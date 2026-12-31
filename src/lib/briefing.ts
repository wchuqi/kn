/**
 * 今日阅读简报（PLAN §140）：把阅读收件箱的未读条目与库内笔记、标签汇总成
 * 一份「今日阅读」视图，并渲染成可存进库里的 Markdown 笔记。
 *
 * 纯函数、不联网：数据全部来自 readerState / listNotes / listTags。
 * 简报笔记固定写到库内 `读报/今日阅读 YYYY-MM-DD.md`，同一天再存会覆盖
 * （它是自动生成的派生笔记，要改内容请另存）。
 */
import { join } from "./paths.ts";
import {
  audioEnclosureSummary,
  feedDisplayTitle,
  formatReaderDate,
  hasAudioEnclosure,
  itemPreview,
  type ReaderFeed,
  type ReaderItem,
  type ReaderState,
} from "./reader.ts";

export const BRIEFING_DIR = "读报";
export const BRIEFING_TAG = "今日简报";
export const BRIEFING_UNREAD_LIMIT = 10;
export const BRIEFING_NOTE_LIMIT = 5;
export const BRIEFING_TAG_LIMIT = 8;
export const BRIEFING_WORDS_PER_MINUTE = 300;

export interface NoteSummaryLike {
  path: string;
  rel: string;
  title: string;
  mtimeMs: number;
  words: number;
}

export interface TagCountLike {
  tag: string;
  count: number;
}

const WEEKDAYS = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"] as const;

export function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** 本地日期键 YYYY-MM-DD（按用户所在时区，不用 UTC）。 */
export function localDateKey(ms: number | Date): string {
  const date = ms instanceof Date ? ms : new Date(ms);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** 简报抬头：`2026 年 12 月 30 日 · 星期三`。 */
export function briefingDateLabel(ms: number | Date): string {
  const date = ms instanceof Date ? ms : new Date(ms);
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日 · ${WEEKDAYS[date.getDay()]}`;
}

export function briefingNoteTitle(dateKey: string): string {
  return `今日阅读 ${dateKey}`;
}

export function briefingNoteRelPath(dateKey: string): string {
  return `${BRIEFING_DIR}/${briefingNoteTitle(dateKey)}.md`;
}

export function briefingNoteDir(vault: string): string {
  return join(vault, BRIEFING_DIR);
}

export function briefingNotePath(vault: string, dateKey: string): string {
  return join(briefingNoteDir(vault), `${briefingNoteTitle(dateKey)}.md`);
}

/** 给 toast / 状态行用的库内显示名：`读报 / 今日阅读 2026-12-30`。 */
export function briefingNoteLabel(dateKey: string): string {
  return `${BRIEFING_DIR} / ${briefingNoteTitle(dateKey)}`;
}

/** 按 300 字/分钟估算阅读时间（分钟，向上取整；0 字返回 0）。 */
export function readingMinutes(words: number): number {
  if (!Number.isFinite(words) || words <= 0) return 0;
  return Math.max(1, Math.ceil(words / BRIEFING_WORDS_PER_MINUTE));
}

/** 未读条目，按发布时间倒序（没有时间的排后面），同一时间按 id 稳定排序。 */
export function briefingUnread(state: Pick<ReaderState, "items">): ReaderItem[] {
  return state.items
    .filter((item) => !item.read)
    .slice()
    .sort((a, b) => (b.publishedMs || 0) - (a.publishedMs || 0) || a.id.localeCompare(b.id));
}

/** 简报里展示的未读精选：最多 limit 条，同时给出未读总数。 */
export function selectBriefingUnread(
  state: Pick<ReaderState, "items">,
  limit = BRIEFING_UNREAD_LIMIT,
): { items: ReaderItem[]; total: number } {
  const unread = briefingUnread(state);
  return { items: unread.slice(0, Math.max(0, limit)), total: unread.length };
}

export interface BriefingStats {
  feeds: number;
  unread: number;
  newToday: number;
  notesToday: number;
  failedFeeds: number;
}

export function briefingStats(
  state: Pick<ReaderState, "feeds" | "items">,
  notes: NoteSummaryLike[],
  nowMs: number,
): BriefingStats {
  const today = localDateKey(nowMs);
  const unread = briefingUnread(state).length;
  const newToday = state.items.filter(
    (item) =>
      typeof item.publishedMs === "number" &&
      item.publishedMs > 0 &&
      localDateKey(item.publishedMs) === today,
  ).length;
  const notesToday = notes.filter((note) => localDateKey(note.mtimeMs) === today).length;
  const failedFeeds = state.feeds.filter((feed) => Boolean(feed.error && feed.error.trim())).length;
  return { feeds: state.feeds.length, unread, newToday, notesToday, failedFeeds };
}

/** 状态行：`未读 3 条 · 今日新到 2 条 · 今日修改 1 篇`；没有订阅时换成提示。 */
export function briefingSummaryLine(
  state: Pick<ReaderState, "feeds" | "items">,
  notes: NoteSummaryLike[],
  nowMs: number,
): string {
  const stats = briefingStats(state, notes, nowMs);
  if (stats.feeds === 0) return `还没有订阅 · 今日修改 ${stats.notesToday} 篇笔记`;
  const parts = [
    `未读 ${stats.unread} 条`,
    `今日新到 ${stats.newToday} 条`,
    `今日修改 ${stats.notesToday} 篇`,
  ];
  if (stats.failedFeeds > 0) parts.push(`订阅异常 ${stats.failedFeeds} 个`);
  return parts.join(" · ");
}

/** 最近修改的笔记（排除 `读报/` 下自动生成的简报本身），按修改时间倒序。 */
export function recentNotes(notes: NoteSummaryLike[], limit = BRIEFING_NOTE_LIMIT): NoteSummaryLike[] {
  const prefix = `${BRIEFING_DIR}/`.toLowerCase();
  return notes
    .filter((note) => !note.rel.replace(/\\/g, "/").toLowerCase().startsWith(prefix))
    .slice()
    .sort((a, b) => b.mtimeMs - a.mtimeMs || (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))
    .slice(0, Math.max(0, limit));
}

/** 热门标签：按篇数倒序，同数按名称排序。 */
export function topTags(tags: TagCountLike[], limit = BRIEFING_TAG_LIMIT): TagCountLike[] {
  return tags
    .filter((tag) => tag.tag.trim().length > 0 && tag.count > 0)
    .slice()
    .sort((a, b) => b.count - a.count || (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0))
    .slice(0, Math.max(0, limit));
}

/** 条目元信息：来源 · 日期 · 播客时长（有音频时）。 */
export function briefingItemMeta(
  item: Pick<ReaderItem, "publishedMs" | "published" | "audioUrl" | "audioType" | "audioDuration">,
  feed?: Pick<ReaderFeed, "title" | "siteUrl" | "url"> | null,
): string {
  const parts: string[] = [];
  if (feed) parts.push(feedDisplayTitle(feed));
  const date = formatReaderDate(item.publishedMs, item.published);
  if (date) parts.push(date);
  if (hasAudioEnclosure(item)) {
    const audio = audioEnclosureSummary(item);
    if (audio) parts.push(`播客 ${audio}`);
  }
  return parts.join(" · ");
}

function escapeLinkText(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/([\\[\]])/g, "\\$1");
}

function markdownUrl(url: string): string {
  const clean = url.trim();
  return /[\s()<>]/.test(clean)
    ? `<${clean.replace(/</g, "%3C").replace(/>/g, "%3E")}>`
    : clean;
}

function httpLink(title: string, url: string): string {
  const clean = (url ?? "").trim();
  if (!/^https?:\/\//i.test(clean)) return escapeLinkText(title);
  return `[${escapeLinkText(title)}](${markdownUrl(clean)})`;
}

function wikiTitle(title: string, fallback: string): string {
  const clean = title.trim().replace(/[\[\]|]/g, " ").replace(/\s+/g, " ").trim();
  return clean || fallback;
}

export interface BriefingMarkdownInput {
  dateKey: string;
  generatedAt: number;
  state: Pick<ReaderState, "feeds" | "items">;
  notes: NoteSummaryLike[];
  tags: TagCountLike[];
  unreadLimit?: number;
  noteLimit?: number;
  tagLimit?: number;
}

/**
 * 渲染「今日阅读」Markdown 笔记：
 * frontmatter（title / date / tags: [今日简报, 读报]）+ 摘要引用 + 未读精选 + 最近笔记（[[双链]]）+ 热门标签。
 */
export function briefingMarkdown(input: BriefingMarkdownInput): string {
  const { dateKey, state, notes, tags } = input;
  const unread = selectBriefingUnread(state, input.unreadLimit ?? BRIEFING_UNREAD_LIMIT);
  const feedsById = new Map(state.feeds.map((feed) => [feed.id, feed]));
  const recent = recentNotes(notes, input.noteLimit ?? BRIEFING_NOTE_LIMIT);
  const hot = topTags(tags, input.tagLimit ?? BRIEFING_TAG_LIMIT);
  const lines: string[] = [];

  lines.push("---");
  lines.push(`title: ${briefingNoteTitle(dateKey)}`);
  lines.push(`date: ${dateKey}`);
  lines.push(`tags: [${BRIEFING_TAG}, ${BRIEFING_DIR}]`);
  lines.push("---");
  lines.push("");
  lines.push(`# 今日阅读 · ${dateKey}`);
  lines.push("");
  lines.push(`> ${briefingSummaryLine(state, notes, input.generatedAt)}`);
  lines.push("");
  lines.push("## 未读精选");
  lines.push("");
  if (unread.items.length === 0) {
    lines.push(state.feeds.length === 0 ? "_还没有订阅。_" : "_未读都读完了。_");
  } else {
    for (const item of unread.items) {
      const feed = feedsById.get(item.feedId);
      const meta = briefingItemMeta(item, feed);
      const title = item.title.trim() || "（无标题）";
      lines.push(`- ${httpLink(title, item.link)}${meta ? ` — ${meta}` : ""}`);
      if (item.summary.trim()) lines.push(`  - ${itemPreview(item, 140)}`);
    }
    if (unread.total > unread.items.length) {
      lines.push("");
      lines.push(`_另有 ${unread.total - unread.items.length} 条未读在阅读收件箱里。_`);
    }
  }
  lines.push("");
  lines.push("## 最近笔记");
  lines.push("");
  if (recent.length === 0) {
    lines.push("_这个库还没有笔记。_");
  } else {
    for (const note of recent) {
      const title = wikiTitle(note.title, note.rel);
      lines.push(`- [[${title}]] — ${formatReaderDate(note.mtimeMs)} · ${note.words} 字`);
    }
  }
  lines.push("");
  lines.push("## 热门标签");
  lines.push("");
  if (hot.length === 0) {
    lines.push("_还没有标签。_");
  } else {
    lines.push(hot.map((tag) => `#${tag.tag}（${tag.count}）`).join(" · "));
  }
  lines.push("");
  return lines.join("\n");
}
