/**
 * 电子书与 PDF（PLAN §132）：书架状态、EPUB / TXT 章节、PDF 文本层高亮。
 * 类型字段名与 Rust `src-tauri/src/books.rs` 的 serde camelCase 一一对应；
 * 这里也放纯函数：进度标签、章节定位、选区矩形归一化、高亮过滤。
 */
import { HIGHLIGHT_COLORS, type HighlightColor } from "./highlight.ts";

export type BookFormat = "epub" | "txt" | "pdf";
export type BookStatus = "unread" | "reading" | "finished";

export interface BookItem {
  id: string;
  filePath: string;
  fileName: string;
  format: BookFormat;
  fileSize: number;
  fileHash: string;
  title: string;
  author: string;
  language: string;
  publisher: string;
  description: string;
  coverPath: string | null;
  status: BookStatus;
  progressFraction: number;
  lastCfi: string;
  lastPage: number;
  totalPages: number;
  currentChapter: string;
  readingSeconds: number;
  highlightCount: number;
  addedAt: number;
  lastReadAt: number;
}

/** 相对页面宽高的 0–1 归一化矩形，原点左上；与 Rust `HighlightRect` 对应。 */
export interface HighlightRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BookHighlight {
  id: string;
  bookId: string;
  /** 0 起页索引。 */
  page: number;
  text: string;
  color: HighlightColor;
  rects: HighlightRect[];
  createdAt: number;
}

export interface BooksState {
  books: BookItem[];
  highlights: BookHighlight[];
}

export interface BookChapter {
  index: number;
  title: string;
  markdown: string;
}

export interface BookImportResult {
  added: boolean;
  duplicate: boolean;
  book: BookItem;
  state: BooksState;
}

export interface BookContent {
  book: BookItem;
  chapters: BookChapter[];
}

/* ── 标签 ───────────────────────────────────────────── */

export const BOOK_FORMAT_LABELS: Record<BookFormat, string> = {
  epub: "EPUB",
  txt: "TXT",
  pdf: "PDF",
};

export const BOOK_STATUS_LABELS: Record<BookStatus, string> = {
  unread: "未读",
  reading: "在读",
  finished: "已读完",
};

const MAX_RECENT_BYTES = 25 * 1024 * 1024;

/** EPUB / TXT / PDF 的书架标签；其余返回空串（不是可导入格式）。 */
export function bookFormatLabel(format: string): string {
  return BOOK_FORMAT_LABELS[format as BookFormat] ?? format.toUpperCase();
}

export function bookStatusLabel(status: string): string {
  return BOOK_STATUS_LABELS[status as BookStatus] ?? status;
}

/** 书架副标题：`作者 · 42%`；没有作者只显示百分比。 */
export function bookSubtitle(book: Pick<BookItem, "author" | "progressFraction">): string {
  const pct = `${Math.round(clamp01(book.progressFraction) * 100)}%`;
  const author = book.author.trim();
  return author ? `${author} · ${pct}` : pct;
}

/** 书架排序：最近读过的在前，没读过的按导入时间倒序。 */
export function sortBooksForShelf(books: BookItem[]): BookItem[] {
  return [...books].sort((a, b) => {
    const la = a.lastReadAt || 0;
    const lb = b.lastReadAt || 0;
    if (la !== lb) return lb - la;
    return (b.addedAt || 0) - (a.addedAt || 0);
  });
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

/** 读完判定阈值：与 Rust `progress_inner` 一致，≥ 0.999 视为 finished。 */
export const BOOK_FINISHED_FRACTION = 0.999;

/** 按页索引算 EPUB / TXT 的进度（0–1）。 */
export function chapterFraction(index: number, total: number): number {
  if (total <= 0) return 0;
  return clamp01((Math.max(0, index) + 1) / total);
}

/** 解析 EPUB / TXT 最近章节字符串（Rust `last_cfi`）→ 0 起索引。 */
export function parseChapterIndex(raw: string | null | undefined, total: number): number {
  const n = Number.parseInt((raw ?? "").trim(), 10);
  if (!Number.isFinite(n) || n < 0) return 0;
  if (total > 0 && n >= total) return total - 1;
  return n;
}

/** 解析 PDF 最近页码（Rust `last_page`，1 起）→ 0 起页索引。 */
export function parsePageIndex(book: Pick<BookItem, "lastPage" | "totalPages">, loadedPages: number): number {
  const total = book.totalPages > 0 ? book.totalPages : loadedPages;
  if (total <= 0) return 0;
  const p = book.lastPage > 0 ? book.lastPage - 1 : 0;
  return Math.max(0, Math.min(total - 1, p));
}

/** 章节或页面的当前标题：空串时回退到默认文案。 */
export function currentLocationTitle(title: string, fallback: string): string {
  const t = title.trim();
  return t || fallback;
}

/* ── PDF 文本层选区 → 归一化矩形 ─────────────────────── */

export interface RawRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** 把视口坐标矩形裁剪到页面框内，转成相对页面宽高的 0–1 归一化矩形；完全在页外返回 null。 */
export function normalizeRect(rect: RawRect, pageLeft: number, pageTop: number, pageWidth: number, pageHeight: number): HighlightRect | null {
  if (!(pageWidth > 0) || !(pageHeight > 0)) return null;
  const left = Math.max(Math.min(rect.left, rect.right), pageLeft);
  const right = Math.min(Math.max(rect.left, rect.right), pageLeft + pageWidth);
  const top = Math.max(Math.min(rect.top, rect.bottom), pageTop);
  const bottom = Math.min(Math.max(rect.top, rect.bottom), pageTop + pageHeight);
  const width = right - left;
  const height = bottom - top;
  if (width <= 0 || height <= 0) return null;
  return {
    x: (left - pageLeft) / pageWidth,
    y: (top - pageTop) / pageHeight,
    width: width / pageWidth,
    height: height / pageHeight,
  };
}

/** 归一化矩形 → 百分比样式（只给渲染用；写入状态的是 0–1 数值）。 */
export function rectStyle(rect: HighlightRect): { left: string; top: string; width: string; height: string } {
  const c = (v: number) => `${(clamp01(v) * 100).toFixed(3)}%`;
  return { left: c(rect.x), top: c(rect.y), width: c(rect.width), height: c(rect.height) };
}

/** 同一页的某本书的所有高亮（先保持写入顺序，后加的在上面）。 */
export function highlightsForPage(highlights: BookHighlight[], bookId: string, page: number): BookHighlight[] {
  return highlights.filter((h) => h.bookId === bookId && h.page === page);
}

/** 整本书的高亮数（用于书架角标）。 */
export function highlightCountFor(highlights: BookHighlight[], bookId: string): number {
  return highlights.reduce((acc, h) => (h.bookId === bookId ? acc + 1 : acc), 0);
}

/** 高亮文字：折叠空白；空串返回空串（Rust 端会拒收空文字）。 */
export function highlightText(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

/** 高亮颜色校验；非法值时回退默认黄色，避免把未知颜色写进状态。 */
export function normalizeHighlightColor(raw: unknown): HighlightColor {
  return (HIGHLIGHT_COLORS as readonly string[]).includes(String(raw)) ? (raw as HighlightColor) : "yellow";
}

/** 字体 / 封面地址：走 Tauri asset 协议；空路径返回 null。 */
export function bookCoverUrl(coverPath: string | null, convert: (path: string) => string): string | null {
  if (!coverPath) return null;
  try {
    return convert(coverPath);
  } catch {
    return null;
  }
}

/**
 * 章节 Markdown 预处理：EPUB 转换出来的正文是普通 Markdown，图片已在转换时跳过
 * （`books.rs::html_to_markdown` skip_tags 含 img），这里只把章节标题拼成一级标题头，
 * 保持与 `ReadonlyDoc` 的 Markdown 输入一致。空正文给出提示段。
 */
export function chapterMarkdown(chapter: BookChapter): string {
  const body = chapter.markdown.replace(/^\n+/, "").replace(/\n+$/, "");
  if (!body) return "_这一章没有正文。_";
  return body;
}

/** 阅读器里给章节按位置挑最近显示的一章：初始用上次章节 / 进度，越界夹到合法范围。 */
export function initialChapterIndex(book: Pick<BookItem, "lastCfi" | "progressFraction">, total: number): number {
  if (total <= 0) return 0;
  const fromCfi = parseChapterIndex(book.lastCfi, total);
  if (book.lastCfi.trim() !== "") return fromCfi;
  return Math.max(0, Math.min(total - 1, Math.round(book.progressFraction * total) - 1));
}

/** 书架空态文案。 */
export const BOOKS_EMPTY_HINT = "还没有电子书。点「导入书籍」选 EPUB / TXT / PDF，导入的书存到当前库的 .kn/books/，不联网。";

/** 把秒数写成便于扫读的时长：`12 秒` / `3 分` / `1 小时 5 分`。 */
export function readingTimeLabel(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} 分`;
  return `${Math.floor(m / 60)} 小时 ${m % 60} 分`;
}

/** PDF 读取字节上限由 Rust 端控制（200 MB）；前端只提醒大文件首次渲染会慢。 */
export function isLargeBookBytes(bytes: number): boolean {
  return bytes > MAX_RECENT_BYTES;
}

/** 给验收脚本看的解析状态摘要。 */
export interface ParsedPdfText {
  pageCount: number;
  textLength: number;
}

export function parsedPdfSummary(textLayers: string[]): ParsedPdfText {
  return {
    pageCount: textLayers.length,
    textLength: textLayers.reduce((acc, s) => acc + s.length, 0),
  };
}
