/**
 * 书架（电子书与 PDF，PLAN §132）。
 *
 * 左侧是书架列表（导入、删除、继续阅读），右侧是阅读区：
 * - EPUB / TXT：`books_open` 拿章节 Markdown，用只读 Milkdown（`ReadonlyDoc`）渲染，
 *   上一章 / 下一章翻页并把进度、章节标题与阅读秒数写回 Rust；
 * - PDF：`readBinaryFile` 读副本字节后交给 pdfjs-dist 渲染到 canvas，上面盖一层
 *   `TextLayer` 文本层用于划词选区；选区矩形归一化后存进 Rust（`books_add_highlight`），
 *   不写进 PDF 原件；页导航、缩放与页码写回进度；右侧页宽决定初始缩放。
 *
 * 骨架照 `ReaderDialog`：非 portal 的 `.kn-dialog-backdrop` + `.kn-dialog.kn-books`，
 * 点遮罩或按 Esc 关闭；圆角只用 ArcMD 允许的族（外壳 10、按钮 / 输入 6、条目 8）。
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { getDocument, GlobalWorkerOptions, TextLayer, type PDFDocumentProxy, type RenderTask } from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { closeBooksDialog, pickOpenPath, toast } from "../app/controller";
import * as bridge from "../lib/bridge";
import {
  BOOKS_EMPTY_HINT,
  bookCoverUrl,
  bookFormatLabel,
  bookStatusLabel,
  bookSubtitle,
  chapterFraction,
  chapterMarkdown,
  clamp01,
  currentLocationTitle,
  highlightText,
  highlightsForPage,
  initialChapterIndex,
  normalizeRect,
  normalizeHighlightColor,
  parsePageIndex,
  readingTimeLabel,
  rectStyle,
  sortBooksForShelf,
  type BookChapter,
  type BookHighlight,
  type BookItem,
  type BooksState,
  type HighlightRect,
} from "../lib/books";
import { HIGHLIGHT_COLORS, HIGHLIGHT_LABELS, type HighlightColor } from "../lib/highlight";
import { useStore } from "../lib/store";
import { Icon } from "./icons";
import { ReadonlyDoc } from "./memory/ReadonlyDoc";

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

/** ReadonlyDoc 的 docPath 只决定相对资源怎么解析：给每章一个稳定的虚拟路径。 */
function docPathForBook(vault: string, bookId: string, chapterIndex: number): string {
  const base = vault.replace(/[\\/]+$/, "");
  return `${base}\\.kn\\books\\${bookId}-chapter-${chapterIndex}.md`;
}

function errText(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  return String(err);
}

export function BooksDialog() {
  const open = useStore((s) => s.booksOpen);
  const vault = useStore((s) => s.vault);
  if (!open || !vault) return null;
  return <BooksPanel key={vault} vault={vault} />;
}

function BooksPanel({ vault }: { vault: string }) {
  const [state, setState] = useState<BooksState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"import" | "delete" | "open" | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const next = await bridge.booksState(vault);
      setState(next);
      setLoadError(null);
    } catch (err) {
      setLoadError(errText(err));
    }
  }, [vault]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // 阅读器嵌套在对话框里：它先消费 Esc，交给它自己处理
      if (event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      closeBooksDialog();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, []);

  const books = useMemo(() => (state ? sortBooksForShelf(state.books) : []), [state]);
  const selected = books.find((b) => b.id === selectedId) ?? books[0] ?? null;

  const importBook = async () => {
    if (busy) return;
    setLoadError(null);
    setBusy("import");
    try {
      const picked = await pickOpenPath({
        title: "导入电子书（EPUB / TXT / PDF）",
        multiple: false,
        filters: [{ name: "电子书", extensions: ["epub", "txt", "pdf"] }],
      });
      const path = Array.isArray(picked) ? picked[0] : picked;
      if (!path) return;
      const result = await bridge.booksImport(vault, path);
      setState(result.state);
      setSelectedId(result.book.id);
      toast(
        result.duplicate
          ? `书架上已有这本书：${result.book.title}`
          : `已导入《${result.book.title}》`,
      );
    } catch (err) {
      const message = errText(err);
      setLoadError(message);
      toast(`导入失败：${message}`);
    } finally {
      setBusy(null);
    }
  };

  const deleteBook = async (book: BookItem) => {
    if (busy) return;
    setBusy("delete");
    setLoadError(null);
    try {
      const next = await bridge.booksDelete(vault, book.id);
      setState(next);
      if (selectedId === book.id) setSelectedId(null);
      toast(`已从书架删除《${book.title}》`);
    } catch (err) {
      const message = errText(err);
      setLoadError(message);
      toast(`删除失败：${message}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      className="kn-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeBooksDialog();
      }}
    >
      <div className="kn-dialog kn-books" role="dialog" aria-modal="true" aria-labelledby="kn-books-title">
        <div className="kn-books-head">
          <div className="kn-books-heading">
            <h2 id="kn-books-title" className="kn-dialog-title kn-books-title">
              <Icon name="book" size={16} />
              书架
            </h2>
            <span className="kn-books-status" role="status">
              {state ? `共 ${state.books.length} 本 · 本地 · 不联网` : "正在读取书架…"}
            </span>
          </div>
          <div className="kn-books-head-actions">
            <button
              type="button"
              className="kn-btn is-primary kn-books-import"
              disabled={busy !== null}
              onClick={() => void importBook()}
            >
              <Icon name="plus" size={14} />
              {busy === "import" ? "导入中…" : "导入书籍"}
            </button>
            <button
              type="button"
              className="kn-icon-btn kn-books-close"
              aria-label="关闭书架"
              title="关闭"
              onClick={closeBooksDialog}
            >
              <Icon name="x" size={14} />
            </button>
          </div>
        </div>

        <div className="kn-books-body">
          <aside className="kn-books-side" aria-label="书架列表">
            {loadError && (
              <p className="kn-dialog-error kn-books-error" role="alert">
                {loadError}
              </p>
            )}
            {state && books.length === 0 && <p className="kn-books-empty">{BOOKS_EMPTY_HINT}</p>}
            {books.length > 0 && (
              <div className="kn-books-list" role="listbox" aria-label="书架列表">
                {books.map((book) => (
                  <BookRow
                    key={book.id}
                    book={book}
                    active={selected?.id === book.id}
                    busy={busy !== null}
                    onSelect={() => setSelectedId(book.id)}
                    onDelete={() => void deleteBook(book)}
                  />
                ))}
              </div>
            )}
          </aside>

          <section className="kn-books-main" aria-label="阅读区">
            {selected ? (
              <BookReader key={`${selected.id}:${selected.format}`} vault={vault} book={selected} onState={setState} state={state} />
            ) : (
              <div className="kn-books-placeholder">
                <Icon name="book" size={28} />
                <p>{state ? "从左侧选一本书开始阅读，或点右上角「导入书籍」。" : "正在读取书架…"}</p>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function BookRow({
  book,
  active,
  busy,
  onSelect,
  onDelete,
}: {
  book: BookItem;
  active: boolean;
  busy: boolean;
  onSelect: () => void;
  onDelete: () => void;
}) {
  const [coverFailed, setCoverFailed] = useState(false);
  const cover = bookCoverUrl(book.coverPath, convertFileSrc);
  const pct = Math.round(clamp01(book.progressFraction) * 100);
  return (
    <div className={`kn-books-row${active ? " is-active" : ""}`}>
      <button
        type="button"
        className="kn-books-row-main"
        role="option"
        aria-selected={active}
        onClick={onSelect}
      >
        <span className="kn-books-cover" aria-hidden="true">
          {cover && !coverFailed ? (
            <img src={cover} alt="" onError={() => setCoverFailed(true)} />
          ) : (
            <span className="kn-books-cover-fallback">{bookFormatLabel(book.format)}</span>
          )}
        </span>
        <span className="kn-books-row-text">
          <span className="kn-books-row-title">{book.title}</span>
          <span className="kn-books-row-sub">{bookSubtitle(book)}</span>
          <span className="kn-books-row-meta">
            <span className="kn-books-format">{bookFormatLabel(book.format)}</span>
            <span className="kn-books-status-tag">{bookStatusLabel(book.status)}</span>
            {book.highlightCount > 0 && (
              <span className="kn-books-hl-count">{book.highlightCount} 条高亮</span>
            )}
          </span>
        </span>
      </button>
      <button
        type="button"
        className="kn-icon-btn kn-books-row-delete"
        aria-label={`从书架删除《${book.title}》`}
        title="从书架删除（同时删掉库内副本）"
        disabled={busy}
        onClick={onDelete}
      >
        <Icon name="trash" size={14} />
      </button>
      <span className="kn-books-progress-track" aria-hidden="true">
        <span className="kn-books-progress-fill" style={{ width: `${pct}%` }} />
      </span>
    </div>
  );
}

function BookReader({
  vault,
  book,
  state,
  onState,
}: {
  vault: string;
  book: BookItem;
  state: BooksState | null;
  onState: (next: BooksState) => void;
}) {
  if (book.format === "pdf") {
    return <PdfReader vault={vault} book={book} state={state} onState={onState} />;
  }
  return <TextReader vault={vault} book={book} state={state} onState={onState} />;
}

/* ── EPUB / TXT：章节 Markdown 阅读 ───────────────────── */

function TextReader({
  vault,
  book,
  state,
  onState,
}: {
  vault: string;
  book: BookItem;
  state: BooksState | null;
  onState: (next: BooksState) => void;
}) {
  const [chapters, setChapters] = useState<BookChapter[] | null>(null);
  const [index, setIndex] = useState(() => initialChapterIndex(book, 1));
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [writeError, setWriteError] = useState<string | null>(null);
  const chapterStartedAt = useRef<number>(Date.now());
  const chapterRef = useRef(index);
  chapterRef.current = index;
  /** 初始进度只写一次，否则写回后的新 book 对象会再次触发下面的 effect。 */
  const openedRef = useRef(false);

  // 换书时（同一组件复用的情况）重置只写一次的标记。
  useEffect(() => {
    openedRef.current = false;
  }, [book.id]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    bridge
      .booksOpen(vault, book.id)
      .then((content) => {
        if (cancelled) return;
        setChapters(content.chapters);
        setIndex(initialChapterIndex(content.book, content.chapters.length));
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(errText(err));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [vault, book.id]);

  const total = chapters?.length ?? 0;

  const writeProgress = useCallback(
    async (nextIndex: number, opts?: { chapter?: string | null }) => {
      const ch = opts?.chapter ?? chapters?.[nextIndex]?.title ?? null;
      const seconds = Math.max(0, Math.round((Date.now() - chapterStartedAt.current) / 1000));
      chapterStartedAt.current = Date.now();
      try {
        const next = await bridge.booksProgress(vault, book.id, chapterFraction(nextIndex, Math.max(1, total)), {
          location: String(nextIndex),
          chapter: ch,
          readingSecondsDelta: seconds > 0 ? seconds : null,
        });
        onState(next);
        setWriteError(null);
      } catch (err) {
        setWriteError(errText(err));
      }
    },
    [vault, book.id, chapters, total, onState],
  );

  // 首次打开：把初始章节、页码类信息写回一次，状态从「未读」变「在读」。
  useEffect(() => {
    if (!chapters || chapters.length === 0 || openedRef.current) return;
    openedRef.current = true;
    const first = initialChapterIndex(book, chapters.length);
    void bridge
      .booksProgress(vault, book.id, chapterFraction(first, chapters.length), {
        location: String(first),
        chapter: chapters[first]?.title ?? null,
      })
      .then(onState)
      .catch((err: unknown) => setWriteError(errText(err)));
  }, [chapters, vault, book.id, onState]);

  const go = async (nextIndex: number) => {
    if (!chapters || chapters.length === 0) return;
    const clamped = Math.max(0, Math.min(chapters.length - 1, nextIndex));
    if (clamped === index) return;
    await writeProgress(clamped);
    setIndex(clamped);
  };

  if (loading) {
    return (
      <div className="kn-books-placeholder">
        <p>正在打开《{book.title}》…</p>
      </div>
    );
  }
  if (error) {
    return (
      <div className="kn-books-placeholder">
        <p className="kn-dialog-error" role="alert">
          {error}
        </p>
        <button type="button" className="kn-btn" onClick={() => setError(null)}>
          重试
        </button>
      </div>
    );
  }
  if (!chapters || chapters.length === 0) {
    return (
      <div className="kn-books-placeholder">
        <p>这本书没有可显示的章节。</p>
      </div>
    );
  }
  const chapter = chapters[Math.min(index, chapters.length - 1)];
  const pct = Math.round(chapterFraction(index, chapters.length) * 100);

  return (
    <div className="kn-books-reader kn-books-reader-text">
      <div className="kn-books-reader-bar">
        <div className="kn-books-reader-title" title={book.title}>
          <span className="kn-books-reader-book">{book.title}</span>
          <span className="kn-books-reader-chapter">
            {currentLocationTitle(chapter.title, `第 ${index + 1} 章`)}
          </span>
        </div>
        <div className="kn-books-reader-nav">
          <button
            type="button"
            className="kn-icon-btn"
            aria-label="上一章"
            title="上一章"
            disabled={index <= 0}
            onClick={() => void go(index - 1)}
          >
            <Icon name="arrow-left" size={14} />
          </button>
          <span className="kn-books-reader-pos" role="status">
            {index + 1} / {chapters.length} · {pct}%
          </span>
          <button
            type="button"
            className="kn-icon-btn"
            aria-label="下一章"
            title="下一章"
            disabled={index >= chapters.length - 1}
            onClick={() => void go(index + 1)}
          >
            <Icon name="arrow-right" size={14} />
          </button>
        </div>
      </div>
      {writeError && (
        <p className="kn-dialog-error kn-books-error" role="alert">
          {writeError}
        </p>
      )}
      <div className="kn-books-reader-body kn-books-text-body">
        <ReadonlyDoc
          key={`${book.id}:${index}`}
          markdown={chapterMarkdown(chapter)}
          docPath={docPathForBook(vault, book.id, index)}
          masked={false}
          revealAll
        />
      </div>
      <div className="kn-books-reader-foot">
        <span>{bookSubtitle(book)}</span>
        <span>{bookStatusLabel(book.status)} · 已读 {readingTimeLabel(book.readingSeconds)}</span>
        {state && (
          <span className="kn-books-reader-highlights">
            {state.highlights.filter((h) => h.bookId === book.id).length} 条高亮
          </span>
        )}
      </div>
    </div>
  );
}

/* ── PDF：canvas 渲染 + TextLayer 选区 + 高亮 ─────────── */

function PdfReader({
  vault,
  book,
  state,
  onState,
}: {
  vault: string;
  book: BookItem;
  state: BooksState | null;
  onState: (next: BooksState) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const pageBoxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [pages, setPages] = useState(0);
  const [page, setPage] = useState(() => parsePageIndex(book, 0));
  const [scale, setScale] = useState(1);
  const [loading, setLoading] = useState(true);
  const [rendering, setRendering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [selectedColor, setSelectedColor] = useState<HighlightColor>("yellow");
  const [pendingRects, setPendingRects] = useState<HighlightRect[] | null>(null);
  const [selectionText, setSelectionText] = useState("");
  const [highlightBusy, setHighlightBusy] = useState(false);
  const pageStartedAt = useRef<number>(Date.now());
  /** 文档实际渲染尺寸（CSS 像素）：缩放改变它就是更新，不用等 canvas 的 style 读回。 */
  const [pageSize, setPageSize] = useState<{ width: number; height: number } | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const textLayerTaskRef = useRef<TextLayer | null>(null);
  const docRef = useRef<PDFDocumentProxy | null>(null);
  docRef.current = doc;
  /** 初始进度只写一次：否则写回后的新 book 对象会再次触发这个 effect。 */
  const openedRef = useRef(false);

  // 换书时（同一组件复用的情况）重置只写一次的标记。
  useEffect(() => {
    openedRef.current = false;
  }, [book.id]);

  /* 读 PDF 字节 → pdfjs 文档 */
  useEffect(() => {
    let cancelled = false;
    let loadingTask: ReturnType<typeof getDocument> | null = null;
    setLoading(true);
    setError(null);
    setDoc(null);
    setPages(0);
    bridge
      .readBinaryFile(book.filePath)
      .then((bytes) => {
        if (cancelled) return null;
        loadingTask = getDocument({ data: new Uint8Array(bytes) });
        return loadingTask.promise;
      })
      .then((loaded) => {
        if (!loaded || cancelled) {
          void loadingTask?.destroy();
          return;
        }
        setDoc(loaded);
        setPages(loaded.numPages);
        setPage(parsePageIndex(book, loaded.numPages));
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(errText(err));
        setLoading(false);
      });
    return () => {
      cancelled = true;
      renderTaskRef.current?.cancel();
      textLayerTaskRef.current?.cancel();
      void loadingTask?.destroy();
    };
  }, [vault, book.id, book.filePath]);

  // 初次拿到文档 / 页码后写回进度：让书架知道「在读」与 PDF 页数。
  useEffect(() => {
    if (!doc || pages <= 0 || openedRef.current) return;
    openedRef.current = true;
    const startPage = parsePageIndex(book, pages);
    void bridge
      .booksProgress(vault, book.id, clamp01((startPage + 1) / pages), {
        page: startPage + 1,
        totalPages: pages,
        location: String(startPage),
        chapter: `第 ${startPage + 1} 页`,
      })
      .then(onState)
      .catch((err: unknown) => setPageError(errText(err)));
  }, [doc, pages, vault, book.id, onState]);

  // 文本层与高亮层压在同一块页框上；页框尺寸跟随 canvas 的视口尺寸。
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const box = pageBoxRef.current;
    if (!canvas || !box) return;
    const sync = () => {
      const width = Number.parseFloat(canvas.style.width);
      const height = Number.parseFloat(canvas.style.height);
      if (width > 0 && height > 0) {
        box.style.width = `${width}px`;
        box.style.height = `${height}px`;
        setPageSize({ width, height });
      }
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(canvas, { attributes: true, attributeFilter: ["style"] });
    return () => observer.disconnect();
  }, [doc, page, scale]);

  /* 页内容渲染：canvas 绘制 + TextLayer 文本层 */
  useEffect(() => {
    if (!doc) return;
    let cancelled = false;
    const canvas = canvasRef.current;
    const textLayer = textLayerRef.current;
    if (!canvas || !textLayer) return;
    setRendering(true);
    setPageError(null);
    setPendingRects(null);
    setSelectionText("");

    const run = async () => {
      try {
        const pdfPage = await doc.getPage(page + 1);
        if (cancelled) return;
        const viewport = pdfPage.getViewport({ scale });
        const ratio = window.devicePixelRatio || 1;
        canvas.width = Math.max(1, Math.floor(viewport.width * ratio));
        canvas.height = Math.max(1, Math.floor(viewport.height * ratio));
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("浏览器不支持 Canvas 2D，无法显示 PDF");
        renderTaskRef.current?.cancel();
        const task = pdfPage.render({
          canvas,
          canvasContext: ctx,
          viewport,
          transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined,
        });
        renderTaskRef.current = task;
        await task.promise;
        renderTaskRef.current = null;
        if (cancelled) return;

        // 文本层：与 viewport 同尺寸，CSS 用 --total-scale-factor 与 --scale-round-x/y。
        textLayer.replaceChildren();
        textLayer.style.setProperty("--total-scale-factor", String(viewport.scale));
        textLayer.style.setProperty("--scale-round-x", "1px");
        textLayer.style.setProperty("--scale-round-y", "1px");
        textLayer.setAttribute("data-testid", "kn-books-pdf-textlayer");
        const textContent = await pdfPage.getTextContent();
        if (cancelled) return;
        textLayerTaskRef.current?.cancel();
        const layer = new TextLayer({ textContentSource: textContent, container: textLayer, viewport });
        textLayerTaskRef.current = layer;
        await layer.render();
        if (cancelled) return;
        setRendering(false);
        pdfPage.cleanup();
      } catch (err) {
        if (cancelled) return;
        // 取消是正常的（切换页 / 缩放），不算错误。
        if (err && (err as { name?: string }).name === "RenderingCancelledException") return;
        if (err instanceof Error && /cancelled/i.test(err.message)) return;
        setRendering(false);
        setPageError(errText(err));
      }
    };
    void run();
    return () => {
      cancelled = true;
      renderTaskRef.current?.cancel();
      textLayerTaskRef.current?.cancel();
    };
  }, [doc, page, scale]);

  /* 初始缩放：按右侧阅读区宽度 fit，首次拿到文档时定一次；用户之后可手动缩放。 */
  useEffect(() => {
    if (!doc || !hostRef.current) return;
    let cancelled = false;
    void doc.getPage(page + 1).then((pdfPage) => {
      if (cancelled) return;
      const viewport = pdfPage.getViewport({ scale: 1 });
      const host = hostRef.current;
      if (!host) return;
      const fit = Math.min(2.4, Math.max(0.45, (host.clientWidth - 24) / viewport.width));
      setScale((prev) => (prev === 1 ? fit : prev));
    }).catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // 只在拿到文档时定初始缩放；翻页不重算以免覆盖用户手动缩放。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc]);

  const highlights = useMemo(() => (state ? state.highlights.filter((h) => h.bookId === book.id) : []), [state, book.id]);
  const pageHighlights = useMemo(
    () => (state ? highlightsForPage(state.highlights, book.id, page) : []),
    [state, book.id, page],
  );
  const bookHighlights = highlights;

  const writeProgress = useCallback(
    async (nextPage: number, status?: string | null) => {
      if (pages <= 0) return;
      const seconds = Math.max(0, Math.round((Date.now() - pageStartedAt.current) / 1000));
      pageStartedAt.current = Date.now();
      try {
        const next = await bridge.booksProgress(
          vault,
          book.id,
          clamp01((nextPage + 1) / pages),
          {
            page: nextPage + 1,
            totalPages: pages,
            location: String(nextPage),
            chapter: `第 ${nextPage + 1} 页`,
            readingSecondsDelta: seconds > 0 ? seconds : null,
            status: status ?? null,
          },
        );
        onState(next);
      } catch (err) {
        setPageError(errText(err));
      }
    },
    [vault, book.id, pages, onState],
  );

  const goToPage = (nextPage: number) => {
    if (pages <= 0) return;
    const clamped = Math.max(0, Math.min(pages - 1, nextPage));
    if (clamped === page) return;
    void writeProgress(clamped);
    setPage(clamped);
  };

  const changeZoom = (delta: number) => {
    setScale((prev) => Math.max(0.4, Math.min(3.2, Math.round((prev + delta) * 100) / 100)));
  };

  /* 选区 → 归一化矩形。selectionchange 时抓，mouseup 时拿最终结果。 */
  const captureSelection = useCallback(() => {
    const box = pageBoxRef.current;
    const textLayer = textLayerRef.current;
    if (!box || !textLayer) return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
      setPendingRects(null);
      setSelectionText("");
      return;
    }
    const range = sel.getRangeAt(0);
    const anchor = range.commonAncestorContainer;
    if (!textLayer.contains(anchor) && !textLayer.contains(anchor.parentElement)) {
      setPendingRects(null);
      setSelectionText("");
      return;
    }
    const rects: HighlightRect[] = [];
    const boxRect = box.getBoundingClientRect();
    const raw = range.getClientRects();
    for (let i = 0; i < raw.length; i++) {
      const r = raw[i];
      if (r.width <= 0 || r.height <= 0) continue;
      const norm = normalizeRect(
        { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
        boxRect.left,
        boxRect.top,
        boxRect.width,
        boxRect.height,
      );
      if (norm) rects.push(norm);
    }
    const text = highlightText(sel.toString());
    if (!text || rects.length === 0) {
      setPendingRects(null);
      setSelectionText("");
      return;
    }
    setPendingRects(rects);
    setSelectionText(text);
  }, []);

  useEffect(() => {
    const onUp = (e: Event) => {
      // 点在工具区或按钮上（选颜色、保存、取消等）时不要重算选区：点击会让浏览器
      // 收起文本选区，若仍按 mouseup 去读，会把已记下的待保存选区清掉。
      const target = e.target;
      if (
        target instanceof Element &&
        target.closest("button, a, input, select, textarea, [role='button'], .kn-books-pdf-foot, .kn-books-reader-bar")
      ) {
        return;
      }
      // 等浏览器把选区合并完再读。
      window.setTimeout(captureSelection, 0);
    };
    document.addEventListener("mouseup", onUp);
    document.addEventListener("keyup", onUp);
    return () => {
      document.removeEventListener("mouseup", onUp);
      document.removeEventListener("keyup", onUp);
    };
  }, [captureSelection]);

  const saveHighlight = async () => {
    if (!pendingRects || !selectionText || highlightBusy) return;
    setHighlightBusy(true);
    try {
      const next = await bridge.booksAddHighlight(vault, book.id, page, selectionText, selectedColor, pendingRects);
      onState(next);
      setPendingRects(null);
      setSelectionText("");
      window.getSelection()?.removeAllRanges();
    } catch (err) {
      setPageError(errText(err));
    } finally {
      setHighlightBusy(false);
    }
  };

  const removeHighlight = async (highlight: BookHighlight) => {
    if (highlightBusy) return;
    setHighlightBusy(true);
    try {
      const next = await bridge.booksRemoveHighlight(vault, book.id, highlight.id);
      onState(next);
    } catch (err) {
      setPageError(errText(err));
    } finally {
      setHighlightBusy(false);
    }
  };

  const markFinished = () => {
    void writeProgress(Math.max(0, pages - 1), "finished");
  };

  if (loading) {
    return (
      <div className="kn-books-placeholder">
        <p>正在打开《{book.title}》…</p>
      </div>
    );
  }
  if (error) {
    return (
      <div className="kn-books-placeholder">
        <p className="kn-dialog-error" role="alert">
          {error}
        </p>
      </div>
    );
  }
  if (!doc || pages <= 0) {
    return (
      <div className="kn-books-placeholder">
        <p>这份 PDF 没有可显示的页面。</p>
      </div>
    );
  }
  const pct = Math.round(clamp01((page + 1) / pages) * 100);

  return (
    <div className="kn-books-reader kn-books-reader-pdf">
      <div className="kn-books-reader-bar">
        <div className="kn-books-reader-title" title={book.title}>
          <span className="kn-books-reader-book">{book.title}</span>
          <span className="kn-books-reader-chapter">
            {currentLocationTitle(book.currentChapter, `第 ${page + 1} 页`)}
          </span>
        </div>
        <div className="kn-books-reader-nav">
          <button
            type="button"
            className="kn-icon-btn"
            aria-label="上一页"
            title="上一页"
            disabled={page <= 0}
            onClick={() => goToPage(page - 1)}
          >
            <Icon name="arrow-left" size={14} />
          </button>
          <span className="kn-books-reader-pos" role="status" data-testid="kn-books-pdf-pos">
            {page + 1} / {pages} · {pct}%
          </span>
          <button
            type="button"
            className="kn-icon-btn"
            aria-label="下一页"
            title="下一页"
            disabled={page >= pages - 1}
            onClick={() => goToPage(page + 1)}
          >
            <Icon name="arrow-right" size={14} />
          </button>
          <span className="kn-books-zoom" role="group" aria-label="缩放">
            <button type="button" className="kn-icon-btn" aria-label="缩小" title="缩小" onClick={() => changeZoom(-0.15)}>
              <Icon name="minus" size={14} />
            </button>
            <span className="kn-books-zoom-label" data-testid="kn-books-pdf-zoom">
              {Math.round(scale * 100)}%
            </span>
            <button type="button" className="kn-icon-btn" aria-label="放大" title="放大" onClick={() => changeZoom(0.15)}>
              <Icon name="plus" size={14} />
            </button>
          </span>
        </div>
      </div>

      {pageError && (
        <p className="kn-dialog-error kn-books-error" role="alert">
          {pageError}
        </p>
      )}

      <div className="kn-books-reader-body kn-books-pdf-body" ref={hostRef}>
        <div
          className="kn-books-pdf-page"
          ref={pageBoxRef}
          data-testid="kn-books-pdf-page"
          data-page-width={pageSize ? Math.round(pageSize.width) : undefined}
        >
          <canvas ref={canvasRef} className="kn-books-pdf-canvas" />
          <div ref={textLayerRef} className="textLayer kn-books-pdf-textlayer" />
          {pageHighlights.map((h) => (
            <HighlightMarks key={h.id} highlight={h} />
          ))}
          {pendingRects && pendingRects.length > 0 && (
            <div className="kn-books-pending" aria-hidden="true">
              {pendingRects.map((r, i) => {
                const st = rectStyle(r);
                return (
                  <span
                    key={i}
                    className={`kn-books-hl kn-books-hl-${selectedColor} kn-books-hl-pending`}
                    style={{ left: st.left, top: st.top, width: st.width, height: st.height }}
                  />
                );
              })}
            </div>
          )}
          {rendering && (
            <div className="kn-books-pdf-loading" role="status">
              正在排版第 {page + 1} 页…
            </div>
          )}
        </div>
      </div>

      <div className="kn-books-pdf-foot">
        {pendingRects && selectionText ? (
          <div className="kn-books-pick" data-testid="kn-books-pick">
            <span className="kn-books-pick-text" title={selectionText}>
              「{selectionText.length > 28 ? `${selectionText.slice(0, 28)}…` : selectionText}」
            </span>
            <span className="kn-books-color-row" role="group" aria-label="高亮颜色">
              {HIGHLIGHT_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  className={`kn-books-color kn-books-color-${color}${selectedColor === color ? " is-active" : ""}`}
                  aria-label={HIGHLIGHT_LABELS[color]}
                  aria-pressed={selectedColor === color}
                  title={HIGHLIGHT_LABELS[color]}
                  onClick={() => setSelectedColor(color)}
                />
              ))}
            </span>
            <button
              type="button"
              className="kn-btn is-primary kn-books-hl-save"
              disabled={highlightBusy}
              onClick={() => void saveHighlight()}
            >
              {highlightBusy ? "保存中…" : "高亮"}
            </button>
            <button
              type="button"
              className="kn-btn"
              disabled={highlightBusy}
              onClick={() => {
                setPendingRects(null);
                setSelectionText("");
                window.getSelection()?.removeAllRanges();
              }}
            >
              取消
            </button>
          </div>
        ) : (
          <div className="kn-books-hl-bar">
            <span className="kn-books-hl-hint">划选页面文字后可选颜色并「高亮」</span>
            {bookHighlights.length > 0 && (
              <span className="kn-books-hl-summary">{bookHighlights.length} 条高亮</span>
            )}
            {book.status !== "finished" && (
              <button
                type="button"
                className="kn-btn kn-books-hl-finish"
                onClick={markFinished}
                title="标记为已读完（进度 100%）"
              >
                <Icon name="check" size={13} />
                标记已读完
              </button>
            )}
          </div>
        )}
        <HighlightsPanel highlights={bookHighlights} onJump={(h) => goToPage(h.page)} onRemove={(h) => void removeHighlight(h)} busy={highlightBusy} />
      </div>
    </div>
  );
}

function HighlightMarks({ highlight }: { highlight: BookHighlight }) {
  const color = normalizeHighlightColor(highlight.color);
  return (
    <>
      {highlight.rects.map((r, i) => {
        const st = rectStyle(r);
        return (
          <span
            key={i}
            className={`kn-books-hl kn-books-hl-${color}`}
            data-highlight-id={highlight.id}
            title={highlight.text}
            style={{ left: st.left, top: st.top, width: st.width, height: st.height }}
          />
        );
      })}
    </>
  );
}

function HighlightsPanel({
  highlights,
  onJump,
  onRemove,
  busy,
}: {
  highlights: BookHighlight[];
  onJump: (h: BookHighlight) => void;
  onRemove: (h: BookHighlight) => void;
  busy: boolean;
}) {
  if (highlights.length === 0) return null;
  return (
    <div className="kn-books-hl-panel" aria-label="本书高亮">
      <div className="kn-books-hl-panel-title">本书高亮</div>
      <ul className="kn-books-hl-list">
        {highlights.map((h) => (
          <li key={h.id} className="kn-books-hl-item">
            <button type="button" className="kn-books-hl-text" title={h.text} onClick={() => onJump(h)}>
              <span className={`kn-books-color-dot kn-books-color-dot-${normalizeHighlightColor(h.color)}`} aria-hidden="true" />
              <span className="kn-books-hl-item-text">{h.text}</span>
              <span className="kn-books-hl-page">p.{h.page + 1}</span>
            </button>
            <button
              type="button"
              className="kn-icon-btn kn-books-hl-remove"
              aria-label="删除高亮"
              title="删除这条高亮"
              disabled={busy}
              onClick={() => onRemove(h)}
            >
              <Icon name="x" size={12} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 给验收脚本看的导出：debug 接口直接暴露在 window.__kn 上（controller.ts）。 */
export type { BookHighlight };
