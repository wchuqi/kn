// 阅读收件箱（RSS / Atom 订阅 + 网页剪藏）自检：纯函数（URL 校验 / 过滤排序 / 未读统计 / 命名）+ 前后端接线。
// 用法：node scripts/reader-check.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  clipAssetDocPath,
  clipImageSummary,
  cleanReaderUrl,
  clipNoteRelPath,
  exportableFeedCount,
  feedIconPath,
  feedDisplayTitle,
  feedMonogram,
  FEED_SWATCH_COUNT,
  feedSwatchIndex,
  feedTooltip,
  feedsStatusLine,
  filterReaderItems,
  formatReaderDate,
  itemPreview,
  opmlImportMessage,
  parseClipTags,
  readerProgressLabel,
  readerStats,
  sanitizeClipTitle,
  suggestClipTags,
  unreadCount,
} from "../src/lib/reader.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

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
function eq(name, actual, expected) {
  check(name, JSON.stringify(actual) === JSON.stringify(expected), `得到 ${JSON.stringify(actual)}`);
}

/* ── URL 校验 ── */
eq("空串报错", cleanReaderUrl("").error, "请输入网址");
eq("空白报错", cleanReaderUrl("   ").error, "请输入网址");
eq("https 原样保留", cleanReaderUrl("https://example.com/feed"), { url: "https://example.com/feed", error: null });
eq("http 保留（本地测试 / 自建源）", cleanReaderUrl(" http://127.0.0.1:8080/feed.xml "), {
  url: "http://127.0.0.1:8080/feed.xml",
  error: null,
});
eq("没写协议补 https://", cleanReaderUrl("example.com/feed"), { url: "https://example.com/feed", error: null });
for (const bad of ["file:///etc/passwd", "javascript:alert(1)", "ftp://example.com/feed", "data:text/html,x"]) {
  check(`拒绝非 http(s)：${bad}`, cleanReaderUrl(bad).error === "只支持 http:// 或 https:// 链接");
}
check("格式错误给提示", cleanReaderUrl("http://").error !== null);
check("格式错误不返回 URL", cleanReaderUrl("http://").url === "");
check("中文域名或路径不崩溃", typeof cleanReaderUrl("https://example.com/文章").url === "string");

/* ── 剪藏图片本地化（进度文案 / 本地路径 / 摘要） ── */
eq("进度为空给 fallback", readerProgressLabel(null, "正在抽取正文…"), "正在抽取正文…");
eq("进度非图片阶段报百分比", readerProgressLabel({ token: "t", stage: "fetch", percent: 5, done: 0, total: 0, saved: 0, failed: 0 }, "正在抽取正文…"), "抓取中… 5%");
eq(
  "图片阶段报 done/total",
  readerProgressLabel({ token: "t", stage: "images", percent: 50, done: 2, total: 4, saved: 2, failed: 0 }, "正在抽取正文…"),
  "正在下载图片 2/4",
);
eq(
  "剪藏文档路径落在 <vault>/剪藏/<标题>.md",
  clipAssetDocPath("D:\\vault", "剪藏测试:网页文章"),
  "D:\\vault\\剪藏\\剪藏测试 网页文章.md",
);
eq("图片全部成功", clipImageSummary(3, 0), "已本地化 3 张图片");
eq("图片全部失败", clipImageSummary(0, 2), "2 张图片未下载，保留原地址");
eq("图片有成功也有失败", clipImageSummary(2, 1), "已本地化 2 张图片，1 张未下载");
eq("旧文章没有图片计数时摘要为空", clipImageSummary(undefined, undefined), "");
eq("图片数为 0 时摘要为空", clipImageSummary(0, 0), "");

/* ── 日期 ── */
const localMs = new Date(2026, 11, 26, 10, 30).getTime();
eq("毫秒时间戳按本地时区出日期", formatReaderDate(localMs, null), "2026-12-26");
eq("没有时间戳时截原文日期", formatReaderDate(null, "2026-12-25T08:30:00Z"), "2026-12-25");
eq("两者都没有给空串", formatReaderDate(null, null), "");
eq("非法时间戳退回原文", formatReaderDate(Number.NaN, "2026-01-02"), "2026-01-02");
eq("空白原文给空串", formatReaderDate(undefined, "   "), "");

/* ── 过滤 / 排序 / 统计 ── */
const state = {
  feeds: [
    { id: "f1", url: "https://a.example/rss", title: "甲博客", siteUrl: "https://a.example", addedAt: "", fetchedAt: null, error: null },
    { id: "f2", url: "https://b.example/atom", title: "", siteUrl: "https://b.example", addedAt: "", fetchedAt: null, error: null },
  ],
  items: [
    { id: "i1", feedId: "f1", title: "旧文章", link: "https://a.example/1", author: "张三", published: "Mon", publishedMs: 1000, summary: "猫和狗", content: "", read: true },
    { id: "i2", feedId: "f1", title: "新文章", link: "https://a.example/2", author: null, published: null, publishedMs: 3000, summary: "讲 Rust 的", content: "", read: false },
    { id: "i3", feedId: "f2", title: "无日期", link: "https://b.example/3", author: "李四", published: null, publishedMs: null, summary: "", content: "", read: false },
    { id: "i4", feedId: "f2", title: "中间文章", link: "https://b.example/4", author: null, published: null, publishedMs: 2000, summary: "读书笔记", content: "", read: false },
  ],
};

eq(
  "全部条目按时间倒序，无日期排最后",
  filterReaderItems(state).map((item) => item.id),
  ["i2", "i4", "i1", "i3"],
);
eq(
  "按订阅源过滤",
  filterReaderItems(state, { feedId: "f1" }).map((item) => item.id),
  ["i2", "i1"],
);
eq(
  "feedId 为 all 等同全部",
  filterReaderItems(state, { feedId: "all" }).map((item) => item.id),
  ["i2", "i4", "i1", "i3"],
);
eq(
  "只看未读",
  filterReaderItems(state, { unreadOnly: true }).map((item) => item.id),
  ["i2", "i4", "i3"],
);
eq("只看未读（readState）", filterReaderItems(state, { readState: "unread" }).map((item) => item.id), ["i2", "i4", "i3"]);
eq("只看已读", filterReaderItems(state, { readState: "read" }).map((item) => item.id), ["i1"]);
eq("全部（readState）", filterReaderItems(state, { readState: "all" }).map((item) => item.id), ["i2", "i4", "i1", "i3"]);
eq("readState 优先于旧 unreadOnly", filterReaderItems(state, { readState: "read", unreadOnly: true }).map((item) => item.id), ["i1"]);
eq("关键字匹配标题（忽略大小写）", filterReaderItems(state, { query: "rust" }).map((item) => item.id), ["i2"]);
eq("关键字匹配摘要", filterReaderItems(state, { query: "读书" }).map((item) => item.id), ["i4"]);
eq("关键字匹配作者", filterReaderItems(state, { query: "张三" }).map((item) => item.id), ["i1"]);
eq("条件叠加：feed + 未读 + 关键字", filterReaderItems(state, { feedId: "f1", unreadOnly: true, query: "rust" }).map((item) => item.id), ["i2"]);
eq("空白关键字不过滤", filterReaderItems(state, { query: "   " }).length, 4);
check(
  "过滤不修改原数组顺序",
  (() => {
    const before = state.items.map((item) => item.id);
    filterReaderItems(state);
    return JSON.stringify(state.items.map((item) => item.id)) === JSON.stringify(before);
  })(),
);

eq("全部未读", unreadCount(state.items), 3);
eq("单个订阅未读", unreadCount(state.items, "f1"), 1);
eq("空订阅未读为 0", unreadCount(state.items, "nope"), 0);
eq("未读统计（all 等同全部）", unreadCount(state.items, "all"), 3);
eq("汇总统计", readerStats(state), { feeds: 2, items: 4, unread: 3 });

/* ── 订阅与剪藏的小工具 ── */
eq("订阅标题优先", feedDisplayTitle(state.feeds[0]), "甲博客");
eq("空标题退回 domain", feedDisplayTitle(state.feeds[1]), "b.example");
eq("没有 siteUrl 用 url 的域名", feedDisplayTitle({ title: " ", siteUrl: null, url: "https://c.example/feed" }), "c.example");
eq("都拿不到给占位", feedDisplayTitle({ title: "", siteUrl: null, url: "not a url" }), "未命名订阅");

eq("文件名去掉非法字符", sanitizeClipTitle("a/b:c*d?e\"f<g>h|i\\j"), "a b c d e f g h i j");
eq("压空白", sanitizeClipTitle("  标题   带   空格 "), "标题 带 空格");
eq("去首尾点", sanitizeClipTitle("...标题..."), "标题");
eq("空标题退回剪藏", sanitizeClipTitle("   "), "剪藏");
eq("80 字截断", [...sanitizeClipTitle("字".repeat(120))].length, 80);
eq("笔记相对路径", clipNoteRelPath("我的标题"), "剪藏/我的标题.md");

eq("空摘要占位", itemPreview({ summary: "  " }), "（这条订阅没有摘要，点开可抓取原文）");
eq("摘要压空白并截断", itemPreview({ summary: "a\n\nb   c" }, 4), "a b …");
eq("短摘要原样", itemPreview({ summary: " 一句话 " }), "一句话");

eq("空库状态", feedsStatusLine({ feeds: [], items: [] }), "还没有订阅");
eq(
  "正常状态",
  feedsStatusLine(state),
  "2 个订阅 · 4 条 · 3 条未读",
);
eq(
  "有失败订阅",
  feedsStatusLine({
    feeds: [{ ...state.feeds[0], error: "超时" }, state.feeds[1]],
    items: state.items,
  }),
  "2 个订阅 · 1 个刷新失败",
);

/* ── P1：OPML 消息与导出计数 ── */
eq("OPML 新增 + 跳过", opmlImportMessage(2, 1), "已导入 2 个订阅，跳过 1 个已存在的");
eq("OPML 只新增", opmlImportMessage(1, 0), "已导入 1 个订阅，点「刷新」抓取条目");
eq("OPML 全是旧的", opmlImportMessage(0, 3), "这 3 个订阅都已经在列表里了");
eq("OPML 没有订阅", opmlImportMessage(0, 0), "OPML 里没有新的订阅");
eq(
  "导出只算 http(s)",
  exportableFeedCount([
    { url: "https://a.example/rss" },
    { url: "http://b.example/atom" },
    { url: "HTTPS://C.EXAMPLE/feed" },
    { url: "wechat-mp://gh_internal" },
    { url: "javascript:alert(1)" },
    { url: "  https://d.example/feed  " },
  ]),
  4,
);
eq("空列表导出计数 0", exportableFeedCount([]), 0);

/* ── P2：订阅图标 / 首字母色块 / 描述提示 / 剪藏标签 ── */
eq(
  "图标绝对路径落在 <vault>/.kn/reader-icons/",
  feedIconPath("D:\\vault", { iconPath: ".kn/reader-icons/feed-ab.png" }),
  "D:\\vault\\.kn\\reader-icons\\feed-ab.png",
);
eq("没有图标给空串", feedIconPath("D:\\vault", { iconPath: null }), "");
eq("首字母取标题首个字母或数字并大写", feedMonogram({ title: "  rust 博客", siteUrl: null, url: "https://r.example" }), "R");
eq("首字母跳过标点与符号", feedMonogram({ title: "《读书》", siteUrl: null, url: "https://d.example" }), "读");
eq("空标题退回域名首字母", feedMonogram({ title: "", siteUrl: "https://b.example", url: "https://b.example/rss" }), "B");
eq("占位标题给「未」", feedMonogram({ title: "", siteUrl: null, url: "not a url" }), "未");
check("配色共有 6 组", FEED_SWATCH_COUNT === 6);
check(
  "配色按 id 稳定取 0..5",
  ["feed-a", "feed-b", "https://example.com/rss", "x"].every((id) => {
    const idx = feedSwatchIndex(id);
    return idx === feedSwatchIndex(id) && Number.isInteger(idx) && idx >= 0 && idx < 6;
  }),
);
check(
  "配色不全挤在同一组",
  new Set(["feed-a", "feed-b", "feed-c", "feed-d", "feed-e", "feed-f", "feed-g", "feed-h"] .map(feedSwatchIndex)).size >= 2,
);
eq("订阅提示含地址与分组", feedTooltip({ url: "https://a.example/rss", groupName: "技术 / 播客" }), "https://a.example/rss\n分组：技术 / 播客");
eq(
  "订阅提示含站点描述",
  feedTooltip({ url: "https://a.example/rss", groupName: "", description: "一个技术博客" }),
  "https://a.example/rss\n一个技术博客",
);
eq("只有地址时提示只有地址", feedTooltip({ url: "https://a.example/rss" }), "https://a.example/rss");
eq("无标签时强制带「剪藏」", parseClipTags(""), ["剪藏"]);
eq("标签去空白、去 #、去重（忽略大小写）、强制剪藏", parseClipTags(" #技术 ，读书, 技术, JI剪藏 "), ["剪藏", "技术", "读书", "JI剪藏"]);
eq("标签只留合法字符", parseClipTags("123, 2026, a b/c, AI!"), ["剪藏", "a", "b/c", "AI"]);
eq("标签最多 20 个（含剪藏）", parseClipTags(Array.from({ length: 30 }, (_, i) => `标签${i}`).join(",")).length, 20);
eq("中文逗号与空白都会切分", parseClipTags("甲,乙，丙\t丁"), ["剪藏", "甲", "乙", "丙", "丁"]);

/* ── 剪藏标签建议（Sip suggestArticleTags 改编） ── */
const aiArticle = {
  title: "AI 智能体与大模型实践",
  siteName: "测试站点",
  byline: null,
  excerpt: null,
  markdown: "正文讨论人工智能与推理模型在阅读工作流里的应用。",
};
eq("标题命中双语主题词典：AI、大模型", suggestClipTags(aiArticle, []), ["AI", "大模型"]);
eq(
  "库里已有标签优先复用（正文命中也算）",
  suggestClipTags(aiArticle, ["人工智能", "读书"]),
  ["人工智能", "AI", "大模型"],
);
eq("已有标签大小写优先沿用", suggestClipTags(aiArticle, ["ai"]), ["ai", "大模型"]);
eq("已填标签不重复推荐", suggestClipTags(aiArticle, [], ["AI", "剪藏"]), ["大模型"]);
eq("max 限制建议数量", suggestClipTags(aiArticle, [], [], 1), ["AI"]);
eq("max 为 0 不给建议", suggestClipTags(aiArticle, [], [], 0), []);
eq("空文章不给建议", suggestClipTags({}, []), []);
eq("短英文关键词按词边界匹配（daily 不命中 ai）", suggestClipTags({ title: "Daily 新闻" }, []), []);
eq(
  "主题词典只匹配标题，正文顺带提到不贴标签",
  suggestClipTags({ title: "普通标题", markdown: "正文提到人工智能和芯片。" }, []),
  [],
);
eq(
  "已有标签可命中 Markdown 正文（去标记后）",
  suggestClipTags({ title: "普通标题", markdown: "<p>正文提到**人工智能**。</p>" }, ["人工智能"]),
  ["人工智能"],
);
eq(
  "正文片段只取前 1500 字",
  suggestClipTags({ title: "普通标题", markdown: `${"铺垫".repeat(800)}人工智能` }, ["人工智能"]),
  [],
);
eq(
  "英文主题词按词边界命中标题",
  suggestClipTags({ title: "Rust compiler notes" }, []),
  ["编程"],
);

/* ── 前后端接线 ── */
const cargo = read("src-tauri/Cargo.toml");
for (const dep of ["roxmltree", "dom_smoothie", "htmd"]) {
  check(`Cargo.toml 有依赖 ${dep}`, cargo.includes(`${dep} =`));
}
const rs = read("src-tauri/src/reader.rs");
for (const fn of [
  "pub async fn reader_state",
  "pub async fn reader_add_feed",
  "pub async fn reader_refresh_feeds",
  "pub async fn reader_remove_feed",
  "pub async fn reader_set_read",
  "pub async fn reader_import_opml",
  "pub async fn reader_export_opml",
  "pub async fn reader_fetch_article",
  "pub async fn reader_article_for_item",
  "pub async fn reader_save_clip",
]) {
  check(`Rust 命令 ${fn}`, rs.includes(fn));
}
check("Rust 状态文件 .kn/reader.json", rs.includes('READER_STATE_FILE: &str = "reader.json"'));
check("Rust 剪藏目录 剪藏/", rs.includes('CLIP_DIR: &str = "剪藏"'));
check("Rust 解析 RSS / Atom / RDF", rs.includes('"rss"') && rs.includes('"feed"') && rs.includes('"rdf"'));
check(
  "Rust 解析 JSON Feed（Sip rss_api.rs 改编）",
  rs.includes("fn parse_json_feed") && rs.includes("jsonfeed.org/version/") && rs.includes("parse_feed_content"),
);
check(
  "Rust 网页自动发现 feed（Sip discover_feed_url_from_html）",
  rs.includes("fn discover_feed_url_from_html") &&
    rs.includes("application/(?:rss\\+xml|atom\\+xml|feed\\+json)") &&
    rs.includes("该网页没有提供 RSS、Atom 或 JSON Feed 地址"),
);
check(
  "Rust OPML 解析 / 导入 / 导出（Sip rss_api.rs 改编）",
  rs.includes("fn parse_opml") &&
    rs.includes("fn parse_plain_feed_list") &&
    rs.includes("fn clean_xml_noise") &&
    rs.includes("fn import_opml_into_state") &&
    rs.includes("fn export_opml") &&
    rs.includes("<opml version=\\\"2.0\\\">") &&
    rs.includes("KN · 阅读收件箱 RSS 订阅"),
);
check("Rust feed 状态有 OPML 分组", rs.includes("pub group_name: String") && rs.includes("fn opml_full_group"));
check("Rust 只允许 http(s)", rs.includes('"http" | "https" => Ok(url)') && rs.includes("只支持 http:// 或 https:// 链接"));
check("Rust 有正文抽取与 HTML→Markdown", rs.includes("dom_smoothie::Readability::new") && rs.includes("htmd::HtmlToMarkdown"));
check("Rust 合并刷新时保留已读", rs.includes("read: parsed.read.unwrap_or_else(|| existing.as_ref().map(|item| item.read).unwrap_or(false))"));
check("Rust 同名剪藏编号不覆盖", rs.includes("format!(\"{base} {n}.md\")"));
check("Rust 单测 15 个", (rs.match(/#\[test\]/g) ?? []).length === 15);
check(
  "Rust 解析订阅描述与图标地址（RSS / Atom / JSON Feed）",
  rs.includes("pub description: String") &&
    rs.includes("pub icon_url: Option<String>") &&
    rs.includes("pub icon_path: Option<String>") &&
    rs.includes("fn feed_description(") &&
    rs.includes("fn resolve_icon_url(") &&
    rs.includes("fn feed_icon_candidates(") &&
    rs.includes("FAVICON_SKIP_HOSTS") &&
    rs.includes("fn download_feed_icon(") &&
    rs.includes("fn remove_feed_icon(") &&
    rs.includes("ICON_DIR: &str = \"reader-icons\"") &&
    rs.includes("MAX_ICON_BYTES: usize = 512 * 1024") &&
    rs.includes("ICON_TIMEOUT_SECS: u64 = 8"),
);
check(
  "Rust 剪藏标签归一（Sip collect_clip_tags 改编）并写进 frontmatter",
  rs.includes("fn normalize_clip_tags(") &&
    rs.includes("const CLIP_REQUIRED_TAG: &str = \"剪藏\"") &&
    rs.includes("const MAX_CLIP_TAGS: usize = 20") &&
    rs.includes("fn clip_markdown(article: &ReaderArticle, tags: &[String])") &&
    rs.includes("tags: [{}]") &&
    rs.includes("pub async fn reader_save_clip(\n    vault: String,\n    article: ReaderArticle,\n    tags: Option<Vec<String>>,\n)"),
);
check("Cargo.toml 有 regex（feed 发现）", cargo.includes('regex = "1"'));
check(
  "Rust 剪藏图片本地化（Sip web_clipper_images / web_clipper 改编）",
  rs.includes("fn localize_markdown_images") &&
    rs.includes("fn original_image") &&
    rs.includes("fn normalize_clip_image_download_url") &&
    rs.includes("fn detect_image_mime") &&
    rs.includes("fn guess_image_ext") &&
    rs.includes("const MAX_CLIP_IMAGES: usize = 30") &&
    rs.includes("fn clip_asset_slug"),
);
check(
  "Rust 进度事件 reader-clip-progress / reader-article-progress",
  rs.includes('"reader-clip-progress"') &&
    rs.includes('"reader-article-progress"') &&
    rs.includes('progress_event("fetch", 5') &&
    rs.includes('progress_event("extract", 35') &&
    rs.includes('progress_event("done", 100') &&
    rs.includes('emit(ReaderProgress {'),
);

const lib = read("src-tauri/src/lib.rs");
check("lib.rs 声明 mod reader", lib.includes("mod reader;"));
for (const cmd of [
  "reader::reader_state",
  "reader::reader_add_feed",
  "reader::reader_refresh_feeds",
  "reader::reader_remove_feed",
  "reader::reader_set_read",
  "reader::reader_import_opml",
  "reader::reader_export_opml",
  "reader::reader_fetch_article",
  "reader::reader_article_for_item",
  "reader::reader_save_clip",
]) {
  check(`lib.rs 注册 ${cmd}`, lib.includes(cmd));
}

const bridge = read("src/lib/bridge.ts");
for (const cmd of [
  "reader_state",
  "reader_add_feed",
  "reader_refresh_feeds",
  "reader_remove_feed",
  "reader_set_read",
  "reader_import_opml",
  "reader_export_opml",
  "reader_fetch_article",
  "reader_article_for_item",
  "reader_save_clip",
]) {
  check(`bridge.ts 调 ${cmd}`, bridge.includes(`"${cmd}"`));
}
for (const fn of [
  "readerState",
  "readerAddFeed",
  "readerRefreshFeeds",
  "readerRemoveFeed",
  "readerSetRead",
  "readerImportOpml",
  "readerExportOpml",
  "readerFetchArticle",
  "readerArticleForItem",
  "readerSaveClip",
]) {
  check(`bridge.ts 导出 ${fn}`, bridge.includes(`export function ${fn}(`));
}
check("bridge ReaderFeed 带 groupName", bridge.includes("groupName: string") && bridge.includes("interface OpmlImportResult"));
check(
  "reader.ts ReaderFeed 带 description / iconUrl / iconPath，导出图标与标签工具",
  read("src/lib/reader.ts").includes("description?: string") &&
    read("src/lib/reader.ts").includes("iconPath?: string | null") &&
    read("src/lib/reader.ts").includes("export function feedIconPath(") &&
    read("src/lib/reader.ts").includes("export function feedMonogram(") &&
    read("src/lib/reader.ts").includes("export function feedSwatchIndex(") &&
    read("src/lib/reader.ts").includes("export function parseClipTags(") &&
    read("src/lib/reader.ts").includes("export function suggestClipTags("),
);
check(
  "bridge readerSaveClip 透传可选标签",
  bridge.includes("export function readerSaveClip(vault: string, article: ReaderArticle, tags?: string[])") &&
    bridge.includes('invoke<SavedClip>("reader_save_clip", { vault, article, tags: tags ?? null })'),
);
check(
  "bridge 抓正文透传 vault / token 并监听进度事件",
  bridge.includes("readerFetchArticle(\n  url: string,\n  vault?: string | null,\n  token?: string | null,") &&
    bridge.includes("readerArticleForItem(\n  vault: string,\n  itemId: string,\n  token?: string | null,") &&
    bridge.includes("export function onReaderProgress(") &&
    bridge.includes('"reader-clip-progress" | "reader-article-progress"'),
);

const store = read("src/lib/store.ts");
check("store 有 readerOpen", store.includes("readerOpen: boolean") && store.includes("readerOpen: false"));
const ctrl = read("src/app/controller.ts");
check("controller 有打开 / 关闭", ctrl.includes("export function openReaderDialog") && ctrl.includes("export function closeReaderDialog"));
check("controller 关库时重置 readerOpen", ctrl.includes("readerOpen: false"));
check("controller 调试口暴露 reader", ctrl.includes("openReaderDialog,") && ctrl.includes("reader: {"));
check(
  "controller 调试口暴露 OPML 导入 / 导出",
  ctrl.includes("importOpml: (xml)") && ctrl.includes("exportOpml: ()") && ctrl.includes("readerImportOpml") && ctrl.includes("readerExportOpml"),
);
check(
  "controller 调试口 saveClip 透传可选标签",
  ctrl.includes("saveClip: (article, tags) => {") && ctrl.includes("bridge.readerSaveClip(vault, article, tags)"),
);

const dialog = read("src/components/ReaderDialog.tsx");
for (const label of ["订阅源地址", "文章链接", "剪藏标签", "存为笔记", "打开原文", "刷新订阅", "只看未读", "只看已读", "全部条目", "筛选条目", "关闭阅读收件箱", "导入 OPML", "导出 OPML", "RSS / Atom / JSON / 网站首页"]) {
  check(`对话框有「${label}」`, dialog.includes(label));
}
check(
  "对话框左栏渲染订阅图标或首字母色块",
  dialog.includes("convertFileSrc(iconPath)") &&
    dialog.includes("kn-reader-feed-icon") &&
    dialog.includes("kn-reader-feed-mono") &&
    dialog.includes("feedMonogram(feed)") &&
    dialog.includes("feedSwatchIndex(feed.id)") &&
    dialog.includes("setBrokenIcons") &&
    dialog.includes("feedTooltip(feed)"),
);
check(
  "对话框传剪藏标签、按已读状态筛选",
  dialog.includes("parseClipTags(clipTags)") &&
    dialog.includes("bridge.readerSaveClip(vault, article, parseClipTags(clipTags))") &&
    dialog.includes("readState: readFilter") &&
    dialog.includes("setReadFilter(option.value)") &&
    !dialog.includes("unreadOnly"),
);
check("对话框调 bridge 全套", dialog.includes("bridge.readerAddFeed") && dialog.includes("bridge.readerRefreshFeeds") && dialog.includes("bridge.readerFetchArticle") && dialog.includes("bridge.readerArticleForItem") && dialog.includes("bridge.readerSaveClip") && dialog.includes("bridge.readerSetRead") && dialog.includes("bridge.readerRemoveFeed") && dialog.includes("bridge.readerImportOpml") && dialog.includes("bridge.readerExportOpml"));
check(
  "OPML 按钮走系统文件对话框并写回",
  dialog.includes('from "@tauri-apps/plugin-dialog"') &&
    dialog.includes("openDialog(") &&
    dialog.includes("saveDialog(") &&
    dialog.includes("writeTextFile(picked, xml, false, false)") &&
    dialog.includes("opmlImportMessage(result.added, result.skipped)"),
);
check("存为笔记后刷新文件树并打开", dialog.includes("await refreshTree()") && dialog.includes("openFile(saved.path)") && dialog.includes("closeReaderDialog()"));
check("预览用只读 Milkdown 渲染", dialog.includes("ReadonlyDoc") && dialog.includes("masked={false}"));
check(
  "预览用剪藏落盘路径解析本地图片（不把远程 URL 当 docPath）",
  dialog.includes("docPath={clipAssetDocPath(vault, article.title)}") && !dialog.includes("docPath={article.url}"),
);
check(
  "对话框显示进度并监听两个进度事件、透传 token",
  dialog.includes("readerProgressLabel(progress, \"正在抽取正文…\")") &&
    dialog.includes("onReaderProgress(event") &&
    dialog.includes('following("reader-clip-progress")') &&
    dialog.includes('following("reader-article-progress")') &&
    dialog.includes("setProgress(next)") &&
    dialog.includes("bridge.readerFetchArticle(cleaned.url, vault, token)") &&
    dialog.includes("bridge.readerArticleForItem(vault, item.id, token)"),
);
check(
  "对话框显示图片本地化摘要",
  dialog.includes("clipImageSummary(article.imagesSaved, article.imagesFailed)") &&
    dialog.includes("kn-reader-image-summary") &&
    read("src/styles/reader.css").includes(".kn-reader-image-summary"),
);
const readerLib = read("src/lib/reader.ts");
check(
  "剪藏自动标签词典与 Sip 同源（15 组双语主题词）",
  readerLib.includes("CURATED_TOPICS") &&
    readerLib.includes("stripMarkupFast") &&
    readerLib.includes("suggestClipTags") &&
    readerLib.includes("matchesClipKeyword"),
);
check(
  "对话框按库内标签与当前文章给出推荐标签，点击追加进输入框",
  dialog.includes("suggestClipTags(article, existingTagNames, parseClipTags(clipTags))") &&
    dialog.includes("useStore((s) => s.tags)") &&
    dialog.includes("kn-reader-tag-suggest") &&
    dialog.includes("kn-reader-tag-chip") &&
    dialog.includes("aria-label={`添加标签 ${tag}`}") &&
    dialog.includes("setClipTags(raw ? `${raw}, ${tag}` : tag)") &&
    read("src/styles/reader.css").includes(".kn-reader-tag-chip"),
);
check(
  "推荐标签 chip 只显示标签名，不带 #（展示层不带井号）",
  !dialog.includes("#{tag}") &&
    dialog.includes("aria-label={`添加标签 ${tag}`}") &&
    /onClick=\{\(\) => addClipTag\(tag\)\}\s*>\s*\{tag\}\s*<\/button>/.test(dialog),
);

const titlebar = read("src/components/TitleBar.tsx");
check("标题栏菜单有入口", titlebar.includes("openReaderDialog") && titlebar.includes("阅读收件箱"));
const app = read("src/App.tsx");
check("App 挂载 ReaderDialog 与样式", app.includes("<ReaderDialog />") && app.includes('import "./styles/reader.css"'));
const css = read("src/styles/reader.css");
check("样式有三栏布局", css.includes("grid-template-columns: 232px") && css.includes(".kn-dialog.kn-reader"));
check("样式有未读点与条目截断", css.includes(".kn-reader-unread-dot") && css.includes("-webkit-line-clamp: 2"));
check("样式有订阅图标与标签输入", css.includes(".kn-reader-feed-icon") && css.includes(".kn-reader-feed-mono") && css.includes(".kn-reader-tags"));

console.log(`\nreader-check：通过 ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);
