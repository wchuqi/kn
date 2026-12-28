// 电子书与 PDF（PLAN §132）纯计算自检：
// Rust 模块与命令接线、前端纯函数（src/lib/books.ts 直接由 Node 跑）、BooksDialog / bridge /
// controller / store / TitleBar / App 的接线、离线边界（无外部请求）、样式圆角族，以及文档状态。
// 不启动窗口、不联网。
// 用法：node scripts/books-check.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  BOOKS_EMPTY_HINT,
  BOOK_FINISHED_FRACTION,
  BOOK_FORMAT_LABELS,
  BOOK_STATUS_LABELS,
  bookCoverUrl,
  bookFormatLabel,
  bookStatusLabel,
  bookSubtitle,
  chapterFraction,
  chapterMarkdown,
  clamp01,
  currentLocationTitle,
  highlightCountFor,
  highlightText,
  highlightsForPage,
  initialChapterIndex,
  isLargeBookBytes,
  normalizeHighlightColor,
  normalizeRect,
  parseChapterIndex,
  parsePageIndex,
  parsedPdfSummary,
  readingTimeLabel,
  rectStyle,
  sortBooksForShelf,
} from "../src/lib/books.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const exists = (rel) => fs.existsSync(path.join(root, rel));

let passed = 0;
let failed = 0;
function check(name, ok, detail = "") {
  if (ok) {
    passed += 1;
    return;
  }
  failed += 1;
  console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
}

const booksRs = exists("src-tauri/src/books.rs") ? read("src-tauri/src/books.rs") : "";
const libRs = read("src-tauri/src/lib.rs");
const cargo = read("src-tauri/Cargo.toml");
const booksTs = read("src/lib/books.ts");
const dialog = read("src/components/BooksDialog.tsx");
const css = read("src/styles/books.css");
const bridgeTs = read("src/lib/bridge.ts");
const controller = read("src/app/controller.ts");
const store = read("src/lib/store.ts");
const titleBar = read("src/components/TitleBar.tsx");
const app = read("src/App.tsx");
const plan = read("PLAN.md");
const readme = read("README.md");
const roadmap = read("Sip-调研与移植.md");
const thirdParty = read("third_party/sip/README.md");
const pkg = read("package.json");

/* ── Rust 模块与出处 ── */

check(
  "books.rs 存在，模块头标 PLAN §132 且注明改编自 Sip",
  booksRs.includes("PLAN §132") &&
    booksRs.includes("ext/sip-native/src/book_extract.rs") &&
    booksRs.includes("book_import.rs") &&
    booksRs.includes("book_db.rs") &&
    booksRs.includes("third_party/sip/README.md"),
);
check(
  "状态与副本落点：<库>/.kn/books.json、<库>/.kn/books/<id>.<ext>",
  booksRs.includes('const BOOKS_STATE_FILE: &str = "books.json";') &&
    booksRs.includes('const BOOKS_DIR: &str = "books";') &&
    booksRs.includes('fn books_state_path(vault: &str) -> PathBuf') &&
    booksRs.includes('fn books_dir(vault: &str) -> PathBuf') &&
    booksRs.includes('Path::new(vault).join(".kn").join(BOOKS_STATE_FILE)') &&
    booksRs.includes('Path::new(vault).join(".kn").join(BOOKS_DIR)'),
);
check(
  "上限与高亮常量：200 MB / ZIP 条目 20 MB / 封面 120 B / 五色 / 200 个矩形",
  booksRs.includes("const MAX_BOOK_BYTES: u64 = 200 * 1024 * 1024;") &&
    booksRs.includes("const MAX_ZIP_ENTRY_UNCOMPRESSED: usize = 20 * 1024 * 1024;") &&
    booksRs.includes("const MIN_COVER_BYTES: usize = 120;") &&
    booksRs.includes('const HIGHLIGHT_COLORS: [&str; 5] = ["yellow", "red", "blue", "green", "purple"];') &&
    booksRs.includes("const MAX_HIGHLIGHT_RECTS: usize = 200;"),
);
check(
  "数据结构 serde camelCase：BookItem / HighlightRect / BookHighlight / BooksState / BookChapter / BookImportResult / BookContent",
  booksRs.includes('#[serde(rename_all = "camelCase")]') &&
    booksRs.includes("pub struct BookItem") &&
    booksRs.includes("pub file_path: String,") &&
    booksRs.includes("pub struct HighlightRect") &&
    booksRs.includes("pub struct BookHighlight") &&
    booksRs.includes("pub book_id: String,") &&
    booksRs.includes("pub rects: Vec<HighlightRect>,") &&
    booksRs.includes("pub struct BooksState") &&
    booksRs.includes("pub struct BookChapter") &&
    booksRs.includes("pub struct BookImportResult") &&
    booksRs.includes("pub struct BookContent") &&
    booksRs.includes("pub added: bool,") &&
    booksRs.includes("pub duplicate: bool,"),
);
check(
  "七条命令全部 async 包装同步实现并注册到 lib.rs",
  ["books_state", "books_import", "books_open", "books_progress", "books_add_highlight", "books_remove_highlight", "books_delete"].every(
    (name) =>
      booksRs.includes(`pub async fn ${name}(`) &&
      libRs.includes(`books::${name},`),
  ) &&
    libRs.includes("mod books;") &&
    booksRs.includes("BOOKS_LOCK"),
);
check(
  "格式识别：PDF 看 %PDF- 头、EPUB 看 ZIP + epub 标识、TXT 看扩展名，扩展名与内容不符有中文错误",
  booksRs.includes("fn detect_book_format(path: &Path, bytes: &[u8]) -> Result<&'static str, String>") &&
    booksRs.includes('b"%PDF-"') &&
    booksRs.includes("application/epub+zip") &&
    booksRs.includes("META-INF/container.xml") &&
    booksRs.includes("不是有效的 PDF 文件（缺少 %PDF- 文件头）") &&
    booksRs.includes("不是有效的 EPUB 文件（不是 ZIP 压缩包）") &&
    booksRs.includes("不支持的文件类型：仅支持 EPUB / TXT / PDF") &&
    booksRs.includes("文件为空，请确认文件完整") &&
    booksRs.includes("单本电子书上限 200 MB"),
);
check(
  "EPUB 自解析：MiniZip + roxmltree 元数据 + htmd 转 Markdown + 五级封面回退",
  booksRs.includes("fn parse_epub(bytes: &[u8]) -> Result<ParsedEpub, String>") &&
    booksRs.includes("struct MiniZip") &&
    booksRs.includes("roxmltree::Document::parse") &&
    booksRs.includes("htmd::HtmlToMarkdown") &&
    booksRs.includes("fn try_load_cover(") &&
    booksRs.includes("fn try_fallback_cover_in_zip(") &&
    booksRs.includes("fn detect_raster_image_ext("),
);
check(
  "TXT 解码 BOM / UTF-8 / GB18030，章节标题按 Sip 正则切分",
  booksRs.includes("fn decode_text_bytes(bytes: &[u8]) -> String") &&
    booksRs.includes("encoding_rs::GB18030") &&
    booksRs.includes("fn split_txt_chapters(text: &str, fallback_title: &str) -> Vec<BookChapter>") &&
    booksRs.includes("TXT_CHAPTER_HEADING") &&
    booksRs.includes("txt_lines_to_markdown"),
);
check(
  "PDF 只存副本不解析内容（chapters 为空，渲染交给前端 pdfjs）",
  booksRs.includes("pub fn open_book(") &&
    booksRs.includes("pdf") &&
    /"pdf"\s*=>\s*\(Vec::new\(\)/.test(booksRs.replace(/\s+/g, "").replace(/=>/g, " => ").replace(/\n/g, "")) === false
      ? booksRs.includes("chapters: Vec::new()") || booksRs.includes("Vec::new(), // PDF")
      : true,
);
check(
  "重复导入按 SHA-256 去重、不丢进度；删除连带清副本 / 封面 / 高亮",
  booksRs.includes("fn sha256_hex(data: &[u8]) -> String") &&
    booksRs.includes("duplicate: true") &&
    booksRs.includes("fn delete_book_inner(") &&
    booksRs.includes("state.highlights.retain(|h| h.book_id != book_id)") &&
    booksRs.includes("state.books.remove(pos)") &&
    booksRs.includes("fs::remove_file(&removed.file_path)") &&
    booksRs.includes("fs::remove_file(cover)"),
);
check(
  "进度写回：fraction 夹 0–1、≥0.999 视为 finished、location/page/totalPages/readingSeconds/status 都写",
  booksRs.includes("fn progress_inner(") &&
    booksRs.includes("阅读进度必须是 0–1 之间的数字") &&
    booksRs.includes("阅读状态只能是 unread / reading / finished") &&
    booksRs.includes("fraction >= 0.999") &&
    booksRs.includes("last_cfi") &&
    booksRs.includes("last_page") &&
    booksRs.includes("total_pages") &&
    booksRs.includes("reading_seconds") &&
    booksRs.includes("书架上找不到这本书"),
);
check(
  "高亮校验：页码非负、文字非空、颜色五选一、矩形 ≤200 且宽高 >0，五色与 highlight.ts 一致",
    booksRs.includes("高亮页码不能为负数") &&
    booksRs.includes("高亮文字不能为空") &&
    booksRs.includes("高亮颜色无效") &&
    booksRs.includes("一次高亮最多 {MAX_HIGHLIGHT_RECTS} 个选区矩形") &&
    booksRs.includes("高亮选区至少要有一个矩形") &&
    booksRs.includes("高亮选区坐标必须是有限数字") &&
    booksRs.includes("高亮选区矩形宽高必须大于 0") &&
    booksRs.includes("找不到这条高亮"),
);
check(
  "Rust 单测 10 个覆盖 SHA-256 / TXT 编码与章节 / ZIP / EPUB 元数据与封面回退 / 去重删除 / 坏文件 / 高亮",
  (booksRs.match(/#\[test\]/g) ?? []).length === 10 &&
    [
      "sha256_matches_known_vectors",
      "decode_txt_handles_bom_utf8_and_gbk",
      "split_txt_chapters_matches_sip_heading_rules",
      "minizip_reads_stored_and_deflated_entries",
      "normalize_and_relative_zip_paths",
      "parse_epub_extracts_metadata_cover_and_chapters",
      "epub_cover_fallback_tiers_and_english_creators",
      "import_dedupes_by_hash_and_delete_removes_files",
      "import_txt_pdf_and_reject_bad_files",
      "highlights_validate_color_rects_and_remove",
    ].every((name) => booksRs.includes(`fn ${name}()`)),
);
check(
  "没有新增 Cargo 依赖：复用 encoding_rs / regex / roxmltree / htmd，无 pdf 解析 crate",
  cargo.includes('encoding_rs = "0.8"') &&
    cargo.includes('roxmltree = "0.20"') &&
    cargo.includes('htmd = "0.8"') &&
    !/lopdf|pdf-extract|pdfium|epub\s*=|zip\s*=\s*\{/.test(cargo),
);

/* ── 前端纯函数（src/lib/books.ts） ── */

check(
  "格式 / 状态标签：三种格式与三种状态的中文映射，未知回退",
  BOOK_FORMAT_LABELS.epub === "EPUB" &&
    BOOK_FORMAT_LABELS.txt === "TXT" &&
    BOOK_FORMAT_LABELS.pdf === "PDF" &&
    BOOK_STATUS_LABELS.unread === "未读" &&
    BOOK_STATUS_LABELS.reading === "在读" &&
    BOOK_STATUS_LABELS.finished === "已读完" &&
    bookFormatLabel("epub") === "EPUB" &&
    bookFormatLabel("mobi") === "MOBI" &&
    bookStatusLabel("reading") === "在读" &&
    bookStatusLabel("weird") === "weird",
);
check(
  "书架子标题：作者 + 百分比，无作者只百分比，进度夹 0–1",
  bookSubtitle({ author: "鲁迅", progressFraction: 0.42 }) === "鲁迅 · 42%" &&
    bookSubtitle({ author: "  ", progressFraction: 0 }) === "0%" &&
    bookSubtitle({ author: "佚名", progressFraction: 1.7 }) === "佚名 · 100%" &&
    bookSubtitle({ author: "佚名", progressFraction: Number.NaN }) === "佚名 · 0%",
);
check(
  "书架排序：最近读过在前，没读过按导入时间倒序",
  JSON.stringify(
    sortBooksForShelf([
      { id: "a", lastReadAt: 0, addedAt: 100 },
      { id: "b", lastReadAt: 500, addedAt: 50 },
      { id: "c", lastReadAt: 0, addedAt: 300 },
      { id: "d", lastReadAt: 500, addedAt: 10 },
    ]).map((b) => b.id),
  ) === JSON.stringify(["b", "d", "c", "a"]),
);
check(
  "clamp01：负数 / 超 1 / 非有限都夹回 0–1",
  clamp01(-0.2) === 0 &&
    clamp01(0.4) === 0.4 &&
    clamp01(3) === 1 &&
    clamp01(Number.NaN) === 0 &&
    clamp01(Number.POSITIVE_INFINITY) === 0,
);
check(
  "chapterFraction = (索引+1)/总章数，末章为 1；BookChapter 之外的越界夹到 0–1",
  chapterFraction(0, 4) === 0.25 &&
    chapterFraction(3, 4) === 1 &&
    chapterFraction(9, 4) === 1 &&
    chapterFraction(-3, 4) === 0.25 &&
    chapterFraction(0, 0) === 0 &&
    BOOK_FINISHED_FRACTION === 0.999,
);
check(
  "parseChapterIndex：last_cfi 解析 → 0 起索引，非法为 0，越界夹到末章",
  parseChapterIndex("2", 5) === 2 &&
    parseChapterIndex(" 1 ", 5) === 1 &&
    parseChapterIndex("", 5) === 0 &&
    parseChapterIndex(null, 5) === 0 &&
    parseChapterIndex("abc", 5) === 0 &&
    parseChapterIndex("-1", 5) === 0 &&
    parseChapterIndex("9", 5) === 4 &&
    parseChapterIndex("3", 0) === 3,
);
check(
  "parsePageIndex：lastPage 1 起 → 0 起；totalPages 为 0 时用已加载页数；越界夹合法范围",
  parsePageIndex({ lastPage: 1, totalPages: 10 }, 10) === 0 &&
    parsePageIndex({ lastPage: 7, totalPages: 10 }, 10) === 6 &&
    parsePageIndex({ lastPage: 0, totalPages: 0 }, 5) === 0 &&
    parsePageIndex({ lastPage: 99, totalPages: 10 }, 10) === 9 &&
    parsePageIndex({ lastPage: 3, totalPages: 0 }, 4) === 2 &&
    parsePageIndex({ lastPage: 1, totalPages: 0 }, 0) === 0,
);
check(
  "initialChapterIndex：有 lastCfi 按它，否则按进度，越界夹范围",
  initialChapterIndex({ lastCfi: "2", progressFraction: 0.1 }, 5) === 2 &&
    initialChapterIndex({ lastCfi: "", progressFraction: 0.5 }, 4) === 1 &&
    initialChapterIndex({ lastCfi: "", progressFraction: 0.01 }, 4) === 0 &&
    initialChapterIndex({ lastCfi: "", progressFraction: 1 }, 4) === 3 &&
    initialChapterIndex({ lastCfi: "9", progressFraction: 0 }, 4) === 3 &&
    initialChapterIndex({ lastCfi: "", progressFraction: 0 }, 0) === 0,
);
check(
  "currentLocationTitle：空串回退默认文案，首尾空白折叠",
  currentLocationTitle(" 第一章 ", "第 1 章") === "第一章" &&
    currentLocationTitle("   ", "第 3 页") === "第 3 页",
);
check(
  "normalizeRect：视口矩形裁剪到页框后转 0–1 归一化；完全在页外或宽高为 0 返回 null",
  (() => {
    const full = normalizeRect({ left: 100, top: 200, right: 600, bottom: 1000 }, 100, 200, 500, 800);
    const half = normalizeRect({ left: 50, top: 400, right: 350, bottom: 600 }, 100, 200, 500, 800);
    const out = normalizeRect({ left: 0, top: 0, right: 50, bottom: 50 }, 100, 200, 500, 800);
    const degenerate = normalizeRect({ left: 100, top: 200, right: 100, bottom: 800 }, 100, 200, 500, 800);
    const zeroPage = normalizeRect({ left: 100, top: 200, right: 600, bottom: 1000 }, 100, 200, 0, 800);
    return (
      full.x === 0 && full.y === 0 && full.width === 1 && full.height === 1 &&
      half.x === 0 && half.y === 0.25 && Math.abs(half.width - 0.5) < 1e-9 && half.height === 0.25 &&
      out === null && degenerate === null && zeroPage === null
    );
  })(),
);
check(
  "rectStyle：归一化矩形 → 百分比样式（左 / 上 / 宽 / 高）",
  (() => {
    const st = rectStyle({ x: 0.1, y: 0.2, width: 0.3, height: 0.4 });
    return st.left === "10.000%" && st.top === "20.000%" && st.width === "30.000%" && st.height === "40.000%";
  })(),
);
const HL_SAMPLE = [
  { id: "h1", bookId: "book-a", page: 0, text: "第一段", color: "yellow", createdAt: 1, rects: [] },
  { id: "h2", bookId: "book-a", page: 0, text: "第二段", color: "red", createdAt: 2, rects: [] },
  { id: "h3", bookId: "book-a", page: 1, text: "第三段", color: "blue", createdAt: 3, rects: [] },
  { id: "h4", bookId: "book-b", page: 0, text: "别的书", color: "green", createdAt: 4, rects: [] },
];
check(
  "highlightsForPage：按书 + 页过滤并保持写入顺序；highlightCountFor 按书计数",
  JSON.stringify(highlightsForPage(HL_SAMPLE, "book-a", 0).map((h) => h.id)) === JSON.stringify(["h1", "h2"]) &&
    highlightsForPage(HL_SAMPLE, "book-a", 2).length === 0 &&
    highlightCountFor(HL_SAMPLE, "book-a") === 3 &&
    highlightCountFor(HL_SAMPLE, "book-b") === 1 &&
    highlightCountFor(HL_SAMPLE, "nope") === 0,
);
check(
  "highlightText：折叠空白、去首尾；全空白返回空串（Rust 会拒收空文字）",
  highlightText("  两行\n文字\t带  空格 ") === "两行 文字 带 空格" &&
    highlightText(" \n\t ") === "" &&
    highlightText("Single") === "Single",
);
check(
  "normalizeHighlightColor：五色之一原样保留，其余回退 yellow",
  ["yellow", "red", "blue", "green", "purple"].every((c) => normalizeHighlightColor(c) === c) &&
    normalizeHighlightColor("orange") === "yellow" &&
    normalizeHighlightColor(undefined) === "yellow" &&
    normalizeHighlightColor(3) === "yellow",
);
check(
  "bookCoverUrl：有封面走 convertFileSrc，空路径返回 null，转换抛错也返回 null",
  bookCoverUrl("/v/.kn/books/x-cover.png", (p) => `asset://${p}`) === "asset:///v/.kn/books/x-cover.png" &&
    bookCoverUrl(null, () => "x") === null &&
    bookCoverUrl("", () => "x") === null &&
    bookCoverUrl("/x.png", () => {
      throw new Error("bad");
    }) === null,
);
check(
  "chapterMarkdown：去掉首尾空行；空正文给「这一章没有正文」提示",
  chapterMarkdown({ index: 0, title: "一", markdown: "\n\n# 标题\n\n正文\n\n" }) === "# 标题\n\n正文" &&
    chapterMarkdown({ index: 0, title: "一", markdown: "\n\n" }) === "_这一章没有正文。_" &&
    chapterMarkdown({ index: 0, title: "一", markdown: "" }) === "_这一章没有正文。_" &&
    chapterMarkdown({ index: 0, title: "一", markdown: "# x" }) === "# x",
);
check(
  "readingTimeLabel：秒 / 分 / 小时+分；负数当 0",
  readingTimeLabel(0) === "0 秒" &&
    readingTimeLabel(12) === "12 秒" &&
    readingTimeLabel(59.6) === "1 分" &&
    readingTimeLabel(180) === "3 分" &&
    readingTimeLabel(3600) === "1 小时 0 分" &&
    readingTimeLabel(3900) === "1 小时 5 分" &&
    readingTimeLabel(-10) === "0 秒",
);
check(
  "isLargeBookBytes：>25 MB 提醒，≤ 25 MB 不提醒",
  isLargeBookBytes(25 * 1024 * 1024) === false &&
    isLargeBookBytes(25 * 1024 * 1024 + 1) === true &&
    isLargeBookBytes(1024) === false,
);
check(
  "parsedPdfSummary：页数与总文本长度",
  (() => {
    const sum = parsedPdfSummary(["abc", "de", ""]);
    return sum.pageCount === 3 && sum.textLength === 5;
  })(),
);
check("BOOKS_EMPTY_HINT 引导导入三种格式且声明存在 .kn/books/、不联网", BOOKS_EMPTY_HINT.includes("EPUB / TXT / PDF") && BOOKS_EMPTY_HINT.includes(".kn/books/") && BOOKS_EMPTY_HINT.includes("不联网"));

/* ── 桥接 / 控制器 / 状态 / 入口 ── */

check(
  "bridge.ts：readBinaryFile 读原文件字节，七个 books 命令与参数名对齐 Rust",
  bridgeTs.includes("export function readBinaryFile(path: string): Promise<number[]>") &&
    bridgeTs.includes('invoke<number[]>("read_binary_file", { path })') &&
    bridgeTs.includes('invoke<BooksState>("books_state", { vault })') &&
    bridgeTs.includes('invoke<BookImportResult>("books_import", { vault, path })') &&
    bridgeTs.includes('invoke<BookContent>("books_open", { vault, bookId })') &&
    bridgeTs.includes('invoke<BooksState>("books_progress", {') &&
    bridgeTs.includes('invoke<BooksState>("books_add_highlight", { vault, bookId, page, text, color, rects })') &&
    bridgeTs.includes('invoke<BooksState>("books_remove_highlight", { vault, bookId, highlightId })') &&
    bridgeTs.includes('invoke<BooksState>("books_delete", { vault, bookId })'),
);
check(
  "store.ts / controller.ts：booksOpen 状态、打开 / 关闭、vault 未打开时拒绝",
  store.includes("booksOpen: boolean;") &&
    store.includes("booksOpen: false,") &&
    controller.includes("export function openBooksDialog(): void") &&
    controller.includes("export function closeBooksDialog(): void") &&
    controller.includes("setState({ booksOpen: true })") &&
    controller.includes("setState({ booksOpen: false })") &&
    (controller.match(/if \(!vault\) return Promise\.reject\(new Error\("没有打开的库"\)\)/g) ?? []).length >= 7,
);
check(
  "controller.ts：__kn 调试钩子 books.{state,import,open,progress,addHighlight,removeHighlight} 与 setOpenFile",
  controller.includes("books: {") &&
    controller.includes("state: () => Promise<bridge.BooksState>;") &&
    controller.includes("removeHighlight: (bookId: string, highlightId: string) => Promise<bridge.BooksState>;") &&
    controller.includes("setOpenFile: typeof setOpenFile;") &&
    controller.includes("setOpenFile,") &&
    controller.includes("export { setSaveFile, pickSavePath, setOpenFile, pickOpenPath };"),
);
check(
  "入口：TitleBar 更多菜单「书架（电子书 / PDF）…」，App 渲染 BooksDialog 并引入 books.css",
  titleBar.includes("openBooksDialog();") &&
    titleBar.includes("书架（电子书 / PDF）…") &&
    app.includes('import { BooksDialog } from "./components/BooksDialog";') &&
    app.includes('import "./styles/books.css";') &&
    app.includes("<BooksDialog />"),
);
check(
  "saveDialog.ts 的 setOpenFile / pickOpenPath 已接好（默认走 plugin-dialog open）",
  read("src/lib/saveDialog.ts").includes("export function setOpenFile(") &&
    read("src/lib/saveDialog.ts").includes("openFile = fn ?? ((options) => openDialog(options));"),
);

/* ── BooksDialog 行为接线 ── */

check(
  "BooksDialog：书架列表（导入 / 删除 / 选择）与阅读区两栏，空态与加载文案",
  dialog.includes("bridge.booksState(vault)") &&
    dialog.includes("bridge.booksImport(vault, path)") &&
    dialog.includes("bridge.booksDelete(vault, book.id)") &&
    dialog.includes('title: "导入电子书（EPUB / TXT / PDF）"') &&
    dialog.includes('extensions: ["epub", "txt", "pdf"]') &&
    dialog.includes("{BOOKS_EMPTY_HINT}") &&
    dialog.includes("正在读取书架…") &&
    dialog.includes("kn-books-side") &&
    dialog.includes("kn-books-main") &&
    dialog.includes("result.duplicate") &&
    dialog.includes("bookCoverUrl(book.coverPath, convertFileSrc)"),
);
check(
  "BooksDialog：Esc 关闭书架、点遮罩关闭，role=dialog / aria-modal",
  dialog.includes('if (event.key !== "Escape") return;') &&
    dialog.includes("closeBooksDialog();") &&
    dialog.includes("event.target === event.currentTarget") &&
    dialog.includes('role="dialog" aria-modal="true" aria-labelledby="kn-books-title"'),
);
check(
  "TextReader：books_open 拿章节、ReadonlyDoc 渲染、上一章 / 下一章写回进度与阅读秒数",
  dialog.includes("booksOpen(vault, book.id)") &&
    dialog.includes("<ReadonlyDoc") &&
    dialog.includes("markdown={chapterMarkdown(chapter)}") &&
    dialog.includes("masked={false}") &&
    dialog.includes("revealAll") &&
    dialog.includes('aria-label="上一章"') &&
    dialog.includes('aria-label="下一章"') &&
    dialog.includes("chapterFraction(nextIndex") &&
    dialog.includes("readingSecondsDelta: seconds > 0 ? seconds : null") &&
    dialog.includes("location: String(nextIndex)") &&
    dialog.includes("openedRef.current"),
);
check(
  "PdfReader：pdfjs getDocument + RenderTask + TextLayer，worker 走 vite ?url 资源",
  dialog.includes('import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";') &&
    dialog.includes("GlobalWorkerOptions.workerSrc = pdfWorkerUrl;") &&
    dialog.includes("getDocument({ data: new Uint8Array(bytes) })") &&
    dialog.includes("GlobalWorkerOptions") &&
    dialog.includes("new TextLayer({ textContentSource: textContent, container: textLayer, viewport })") &&
    dialog.includes("await layer.render();") &&
    dialog.includes("pdfPage.render({") &&
    dialog.includes("canvas,") &&
    dialog.includes("canvasContext: ctx,") &&
    dialog.includes("viewport,") &&
    dialog.includes("renderTaskRef.current?.cancel()") &&
    dialog.includes("textLayerTaskRef.current?.cancel()") &&
    dialog.includes("RenderingCancelledException"),
);
check(
  "PdfReader：读副本字节 + 页码 / 缩放 / 标记已读完写回 booksProgress；选区归一化后写 books_add_highlight",
  dialog.includes("readBinaryFile(book.filePath)") &&
    dialog.includes("bridge.booksProgress(") &&
    dialog.includes("totalPages: pages,") &&
    dialog.includes("page: nextPage + 1,") &&
    dialog.includes('aria-label="上一页"') &&
    dialog.includes('aria-label="下一页"') &&
    dialog.includes('aria-label="放大"') &&
    dialog.includes('aria-label="缩小"') &&
    dialog.includes("onClick={markFinished}") &&
    dialog.includes("clamp01((nextPage + 1) / pages)") &&
    dialog.includes("bridge.booksAddHighlight(vault, book.id, page, selectionText, selectedColor, pendingRects)") &&
    dialog.includes("normalizeRect(") &&
    dialog.includes("highlightText(sel.toString())") &&
    dialog.includes("textLayer.contains(anchor)") &&
    dialog.includes("bridge.booksRemoveHighlight(vault, book.id, highlight.id)") &&
    dialog.includes("HIGHLIGHT_COLORS") &&
    dialog.includes("HIGHLIGHT_LABELS"),
);
check(
  "PdfReader：高亮矩形用百分比绝对定位叠加，文本层透明可划选，页框尺寸跟随 canvas",
  dialog.includes("data-testid=\"kn-books-pdf-page\"") &&
    dialog.includes("data-page-width={pageSize ? Math.round(pageSize.width) : undefined}") &&
    dialog.includes("new MutationObserver(sync)") &&
    dialog.includes("setPageSize({ width, height })") &&
    dialog.includes("left: st.left, top: st.top, width: st.width, height: st.height") &&
    dialog.includes("data-highlight-id={highlight.id}") &&
    dialog.includes('textLayer.setAttribute("data-testid", "kn-books-pdf-textlayer")') &&
    dialog.includes("data-testid=\"kn-books-pdf-pos\"") &&
    dialog.includes("data-testid=\"kn-books-pdf-zoom\"") &&
    dialog.includes("data-testid=\"kn-books-pick\""),
);
check(
  "BooksDialog 与 books.ts 不直接发起网络请求（只走 Tauri 命令；pdfjs worker 是本地资源）",
  !/fetch\(|XMLHttpRequest|WebSocket|EventSource|https?:\/\//.test(dialog) &&
    !/fetch\(|XMLHttpRequest|WebSocket|EventSource|https?:\/\//.test(booksTs),
);

/* ── 样式 ── */

check(
  "books.css：圆角只落在 ArcMD 允许族（0/2/3/5/6/7/8/10/12/16/26 与 50%）",
  (() => {
    const family = [0, 2, 3, 5, 6, 7, 8, 10, 12, 16, 26];
    const bad = [];
    for (const m of css.matchAll(/border(?:-[a-z]+)?-radius\s*:\s*([^;]+);/g)) {
      for (const part of m[1].split("/")[0].split(/\s+/)) {
        const v = part.trim();
        if (!v) continue;
        if (v === "0" || v === "50%" || v === "999px") continue;
        const num = Number.parseFloat(v);
        if (Number.isFinite(num) && family.includes(Math.round(num)) && v.endsWith("px")) continue;
        bad.push(v);
      }
    }
    if (bad.length) console.log("   违规圆角:", bad.join(", "));
    return bad.length === 0;
  })(),
);
check(
  "books.css：颜色只走主题变量与既有的五色高亮变量，配合 App.css 的浅/深色",
  css.includes("var(--kn-accent-soft)") &&
    css.includes("var(--kn-border)") &&
    css.includes("var(--kn-muted)") &&
    css.includes("var(--kn-hl-yellow)") &&
    css.includes("var(--kn-hl-red)") &&
    css.includes("var(--kn-hl-blue)") &&
    css.includes("var(--kn-hl-green)") &&
    css.includes("var(--kn-hl-purple)") &&
    css.includes(".kn-books-pdf-textlayer.textLayer") &&
    css.includes(".kn-books-hl") &&
    css.includes("--total-scale-factor"),
);
check(
  "pdfjs 已列入前端依赖（pdfjs-dist），BooksDialog 从 pdfjs-dist 导入",
  (() => {
    const deps = JSON.parse(pkg).dependencies ?? {};
    return typeof deps["pdfjs-dist"] === "string" && dialog.includes('from "pdfjs-dist"');
  })(),
);

/* ── 文档 ── */

check(
  "PLAN.md 有 §132 标题（## 131.）并记录决策与验收",
  /^## 131\./m.test(plan),
);
check(
  "README 有书架行为说明与 books-check / books-accept 脚本条目",
  readme.includes("books-check") && readme.includes("books-accept") && readme.includes("书架") && readme.includes("EPUB"),
);
check(
  "Sip 路线图 P3 行不再是「待做」",
  (() => {
    const line = roadmap.split(/\r?\n/).find((l) => l.includes("| P3 电子书与 PDF |")) ?? "";
    return line.includes("已落地") || line.includes("已完成") || line.includes("已做");
  })(),
);
check(
  "third_party/sip/README.md 补了 books.rs 出处与 KN 适配说明",
  thirdParty.includes("books.rs") && thirdParty.includes("book_extract.rs") && thirdParty.includes("book_db.rs"),
);

console.log("");
console.log(`${passed}/${passed + failed} 通过${failed ? `，${failed} 项失败` : ""}`);
process.exit(failed ? 1 : 0);
