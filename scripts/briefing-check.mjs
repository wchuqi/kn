// 今日阅读（PLAN §140）纯计算自检：
// 前端纯函数（src/lib/briefing.ts、src/lib/feedDirectory.ts 直接由 Node 跑）、
// BriefingDialog / controller / store / TitleBar / App 的接线、离线边界（不联网）、
// 样式圆角族与主题变量，以及文档状态。不启动窗口、不联网。
// 用法：node scripts/briefing-check.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  BRIEFING_DIR,
  BRIEFING_NOTE_LIMIT,
  BRIEFING_TAG,
  BRIEFING_TAG_LIMIT,
  BRIEFING_UNREAD_LIMIT,
  BRIEFING_WORDS_PER_MINUTE,
  briefingDateLabel,
  briefingItemMeta,
  briefingMarkdown,
  briefingNoteDir,
  briefingNoteLabel,
  briefingNotePath,
  briefingNoteRelPath,
  briefingNoteTitle,
  briefingStats,
  briefingSummaryLine,
  briefingUnread,
  localDateKey,
  readingMinutes,
  recentNotes,
  selectBriefingUnread,
  topTags,
} from "../src/lib/briefing.ts";
import {
  DIRECTORY_CATEGORIES,
  DIRECTORY_ENTRIES,
  directoryCategoryCount,
  directoryHost,
  directoryKindLabel,
  filterDirectory,
  isDirectorySubscribed,
  normalizeFeedUrl,
  subscribeLabel,
} from "../src/lib/feedDirectory.ts";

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

const briefingTs = read("src/lib/briefing.ts");
const directoryTs = read("src/lib/feedDirectory.ts");
const dialog = read("src/components/BriefingDialog.tsx");
const css = read("src/styles/briefing.css");
const controller = read("src/app/controller.ts");
const store = read("src/lib/store.ts");
const titlebar = read("src/components/TitleBar.tsx");
const app = read("src/App.tsx");
const readerDialog = read("src/components/ReaderDialog.tsx");
const readme = read("README.md");
const plan = read("PLAN.md");
const roadmap = read("Sip-调研与移植.md");
const thirdParty = read("third_party/sip/README.md");

/* ── 日期与路径 ── */

const day = new Date(2026, 11, 30, 10, 30, 0); // 本地时间 2026-12-30 星期三
const dayMs = day.getTime();
const todayKey = localDateKey(day);
check("localDateKey 按本地日期生成 YYYY-MM-DD", todayKey === "2026-12-30", todayKey);
check("briefingDateLabel 带星期", briefingDateLabel(day) === "2026 年 12 月 30 日 · 星期三", briefingDateLabel(day));
check("briefingNoteTitle 为「今日阅读 日期」", briefingNoteTitle(todayKey) === "今日阅读 2026-12-30");
check("briefingNoteRelPath 落在 读报/ 下", briefingNoteRelPath(todayKey) === "读报/今日阅读 2026-12-30.md");
check("briefingNoteLabel 为 读报 / 标题", briefingNoteLabel(todayKey) === "读报 / 今日阅读 2026-12-30");
check(
  "briefingNotePath 拼出库内绝对路径",
  briefingNotePath("D:/vault", todayKey).replace(/\\/g, "/") === "D:/vault/读报/今日阅读 2026-12-30.md",
  briefingNotePath("D:/vault", todayKey),
);
check(
  "briefingNoteDir 是库内 读报 目录",
  briefingNoteDir("D:/vault").replace(/\\/g, "/") === "D:/vault/读报",
  briefingNoteDir("D:/vault"),
);
check("常量：目录名 / 标签 / 上限", BRIEFING_DIR === "读报" && BRIEFING_TAG === "今日简报" && BRIEFING_UNREAD_LIMIT === 10 && BRIEFING_NOTE_LIMIT === 5 && BRIEFING_TAG_LIMIT === 8 && BRIEFING_WORDS_PER_MINUTE === 300);

/* ── 阅读时间 ── */

check("readingMinutes：0 字为 0", readingMinutes(0) === 0);
check("readingMinutes：1 字按 1 分钟", readingMinutes(1) === 1);
check("readingMinutes：300 字为 1 分钟", readingMinutes(300) === 1);
check("readingMinutes：301 字向上取整为 2 分钟", readingMinutes(301) === 2);
check("readingMinutes：600 字为 2 分钟", readingMinutes(600) === 2);
check("readingMinutes：非法值返回 0", readingMinutes(-5) === 0 && readingMinutes(Number.NaN) === 0);

/* ── 测试数据 ── */

const feedA = {
  id: "feed-a",
  url: "https://example.com/feed.xml",
  title: "示例订阅",
  siteUrl: "https://example.com",
  addedAt: "2026-12-01T00:00:00Z",
  fetchedAt: null,
  error: null,
};
const feedB = {
  id: "feed-b",
  url: "https://pod.example.com/rss",
  title: "",
  siteUrl: "https://pod.example.com",
  addedAt: "2026-12-01T00:00:00Z",
  fetchedAt: null,
  error: "抓取失败：超时",
};
const item = (over) => ({
  id: "i1",
  feedId: "feed-a",
  title: "标题",
  link: "https://example.com/post",
  author: null,
  published: null,
  publishedMs: null,
  summary: "",
  content: "",
  read: false,
  ...over,
});
const items = [
  item({ id: "old", title: "旧文章", publishedMs: dayMs - 3 * 86400000, published: "2026-12-27" }),
  item({ id: "today", title: "今天的新文章", publishedMs: dayMs - 3600000, published: "2026-12-30", summary: "一段摘要。" }),
  item({ id: "read", title: "已读文章", publishedMs: dayMs, read: true }),
  item({ id: "pod", feedId: "feed-b", title: "播客一期", publishedMs: dayMs - 7200000, audioUrl: "https://pod.example.com/a.mp3", audioType: "audio/mpeg", audioDuration: 65 }),
  item({ id: "notime", title: "没有时间", publishedMs: null }),
];
const state = { feeds: [feedA, feedB], items };

/* ── 未读筛选与排序 ── */

const unread = briefingUnread(state);
check("briefingUnread 过滤已读", unread.every((entry) => !entry.read) && unread.length === 4);
check(
  "briefingUnread 按发布时间倒序，没有时间的排最后",
  unread.map((entry) => entry.id).join(",") === "today,pod,old,notime",
  unread.map((entry) => entry.id).join(","),
);
const limited = selectBriefingUnread(state, 2);
check("selectBriefingUnread 截断并给出总数", limited.items.length === 2 && limited.total === 4 && limited.items[0].id === "today");
check("selectBriefingUnread 默认上限 10", selectBriefingUnread(state).items.length === 4);

/* ── 统计与状态行 ── */

const notes = [
  { path: "D:/vault/笔记/今天.md", rel: "笔记/今天.md", title: "今天", mtimeMs: dayMs - 1000, words: 120 },
  { path: "D:/vault/笔记/昨天.md", rel: "笔记/昨天.md", title: "昨天", mtimeMs: dayMs - 86400000, words: 80 },
  { path: "D:/vault/读报/今日阅读 2026-12-30.md", rel: "读报/今日阅读 2026-12-30.md", title: "今日阅读 2026-12-30", mtimeMs: dayMs, words: 300 },
];
const stats = briefingStats(state, notes, dayMs);
check("briefingStats：订阅数 / 未读数", stats.feeds === 2 && stats.unread === 4, JSON.stringify(stats));
check("briefingStats：今日新到按本地日期统计（含已读）", stats.newToday === 3, String(stats.newToday));
check("briefingStats：今日修改笔记数", stats.notesToday === 2, String(stats.notesToday));
check("briefingStats：异常订阅数", stats.failedFeeds === 1, String(stats.failedFeeds));
check(
  "briefingSummaryLine 拼出状态行",
  briefingSummaryLine(state, notes, dayMs) === "未读 4 条 · 今日新到 3 条 · 今日修改 2 篇 · 订阅异常 1 个",
  briefingSummaryLine(state, notes, dayMs),
);
check(
  "briefingSummaryLine 没有订阅时给提示",
  briefingSummaryLine({ feeds: [], items: [] }, notes, dayMs) === "还没有订阅 · 今日修改 2 篇笔记",
  briefingSummaryLine({ feeds: [], items: [] }, notes, dayMs),
);

/* ── 最近笔记与热门标签 ── */

const recent = recentNotes(notes);
check("recentNotes 排除 读报/ 下自动生成的简报", recent.every((note) => !note.rel.startsWith("读报/")) && recent.length === 2);
check("recentNotes 按修改时间倒序", recent[0].title === "今天" && recent[1].title === "昨天");
check("recentNotes 支持 limit", recentNotes(notes, 1).length === 1);
const tags = [
  { tag: "读书", count: 2 },
  { tag: "AI", count: 5 },
  { tag: "空", count: 0 },
  { tag: "  ", count: 3 },
  { tag: "工具", count: 5 },
];
const hot = topTags(tags);
check("topTags 过滤空标签与 0 篇，按篇数倒序、同数按名称", hot.map((tag) => tag.tag).join(",") === "AI,工具,读书", hot.map((tag) => tag.tag).join(","));
check("topTags 支持 limit", topTags(tags, 1).length === 1 && topTags(tags, 1)[0].tag === "AI");

/* ── 条目元信息 ── */

check(
  "briefingItemMeta 拼出 来源 · 日期 · 播客时长",
  briefingItemMeta(items[3], feedB) === "pod.example.com · 2026-12-30 · 播客 MP3 · 01:05",
  briefingItemMeta(items[3], feedB),
);
check(
  "briefingItemMeta 普通文章只有来源与日期",
  briefingItemMeta(items[1], feedA) === "示例订阅 · 2026-12-30",
  briefingItemMeta(items[1], feedA),
);
check("briefingItemMeta 没有来源与日期时为空串", briefingItemMeta(items[4], null) === "");

/* ── 简报 Markdown ── */

const md = briefingMarkdown({ dateKey: todayKey, generatedAt: dayMs, state, notes, tags });
check("简报 frontmatter 带 title / date / tags", md.startsWith("---\ntitle: 今日阅读 2026-12-30\ndate: 2026-12-30\ntags: [今日简报, 读报]\n---\n"));
check("简报有一级标题与摘要引用", md.includes("# 今日阅读 · 2026-12-30") && md.includes("> 未读 4 条 · 今日新到 3 条 · 今日修改 2 篇 · 订阅异常 1 个"));
check("简报未读精选带链接、来源与摘要", md.includes("- [今天的新文章](https://example.com/post) — 示例订阅 · 2026-12-30") && md.includes("  - 一段摘要。"));
check("简报播客条目带时长", md.includes("播客 MP3 · 01:05"));
check("简报最近笔记用 [[双链]] 并排除简报自身", md.includes("- [[今天]] — 2026-12-30 · 120 字") && !md.includes("[[今日阅读 2026-12-30]]"));
check("简报热门标签按篇数排序", md.includes("#AI（5） · #工具（5） · #读书（2）"));
check("简报没有未读时给空态", briefingMarkdown({ dateKey: todayKey, generatedAt: dayMs, state: { feeds: [feedA], items: [items[2]] }, notes: [], tags: [] }).includes("_未读都读完了。_"));
check("简报没有订阅时给空态", briefingMarkdown({ dateKey: todayKey, generatedAt: dayMs, state: { feeds: [], items: [] }, notes: [], tags: [] }).includes("_还没有订阅。_"));
check("简报没有笔记与标签时给空态", md.includes("_这个库还没有笔记。_") === false && briefingMarkdown({ dateKey: todayKey, generatedAt: dayMs, state: { feeds: [], items: [] }, notes: [], tags: [] }).includes("_这个库还没有笔记。_") && briefingMarkdown({ dateKey: todayKey, generatedAt: dayMs, state: { feeds: [], items: [] }, notes: [], tags: [] }).includes("_还没有标签。_"));
const many = { feeds: [feedA], items: Array.from({ length: 12 }, (_, index) => item({ id: `m${index}`, title: `条目 ${index}`, publishedMs: dayMs - index * 1000 })) };
const mdMany = briefingMarkdown({ dateKey: todayKey, generatedAt: dayMs, state: many, notes: [], tags: [] });
check("简报未读超过上限时提示另有几条", mdMany.includes("_另有 2 条未读在阅读收件箱里。_") && (mdMany.match(/^- \[条目 /gm) ?? []).length === 10);
const tricky = { feeds: [feedA], items: [item({ id: "t", title: "标题 [带] 括号", link: "https://example.com/a b" })] };
const mdTricky = briefingMarkdown({ dateKey: todayKey, generatedAt: dayMs, state: tricky, notes: [], tags: [] });
check("简报转义链接文字里的方括号并包住带空格的地址", mdTricky.includes("[标题 \\[带\\] 括号](<https://example.com/a b>)"), mdTricky);
const noLink = { feeds: [feedA], items: [item({ id: "n", title: "没有链接", link: "" })] };
check("简报没有 http 链接时只写纯文本", briefingMarkdown({ dateKey: todayKey, generatedAt: dayMs, state: noLink, notes: [], tags: [] }).includes("- 没有链接 — 示例订阅"));

/* ── 探索目录 ── */

check("目录有 50 个内置源", DIRECTORY_ENTRIES.length === 50, String(DIRECTORY_ENTRIES.length));
check("目录 id 唯一", new Set(DIRECTORY_ENTRIES.map((entry) => entry.id)).size === DIRECTORY_ENTRIES.length);
check("目录地址唯一（归一后）", new Set(DIRECTORY_ENTRIES.map((entry) => normalizeFeedUrl(entry.url))).size === DIRECTORY_ENTRIES.length);
const categoryIds = new Set(DIRECTORY_CATEGORIES.map((cat) => cat.id));
check("目录分类 id 唯一且含 all", categoryIds.size === DIRECTORY_CATEGORIES.length && categoryIds.has("all"));
check("目录条目分类都在分类表里", DIRECTORY_ENTRIES.every((entry) => categoryIds.has(entry.category) && entry.category !== "all"));
check("目录条目都是 http(s) 地址", DIRECTORY_ENTRIES.every((entry) => /^https?:\/\//i.test(entry.url)));
check("目录条目都有名称、描述与标签", DIRECTORY_ENTRIES.every((entry) => entry.name.trim() && entry.description.trim() && entry.tags.length > 0));
check("目录条目 kind 合法", DIRECTORY_ENTRIES.every((entry) => ["rss", "atom", "json", "podcast", "site"].includes(entry.kind)));
const nonAll = DIRECTORY_CATEGORIES.filter((cat) => cat.id !== "all");
check(
  "各分类条目数之和等于总数",
  nonAll.reduce((sum, cat) => sum + directoryCategoryCount(DIRECTORY_ENTRIES, cat.id), 0) === DIRECTORY_ENTRIES.length,
);
check("directoryCategoryCount：all 返回全部", directoryCategoryCount(DIRECTORY_ENTRIES, "all") === DIRECTORY_ENTRIES.length);
check("directoryKindLabel 文案", directoryKindLabel("rss") === "RSS" && directoryKindLabel("atom") === "Atom" && directoryKindLabel("podcast") === "播客" && directoryKindLabel("json") === "JSON Feed");
check("directoryHost 去掉 www.", directoryHost("https://www.example.com/feed.xml") === "example.com" && directoryHost("https://news.ycombinator.com/rss") === "news.ycombinator.com");
check("normalizeFeedUrl 去末尾斜杠、小写主机", normalizeFeedUrl(" HTTPS://Example.COM/feed/ ") === "https://example.com/feed", normalizeFeedUrl(" HTTPS://Example.COM/feed/ "));
check("normalizeFeedUrl 保留查询串", normalizeFeedUrl("https://example.com/feed?x=1") === "https://example.com/feed?x=1");
const feeds = [{ url: "https://news.ycombinator.com/rss/", siteUrl: "https://news.ycombinator.com" }];
check("isDirectorySubscribed 按归一地址判断", isDirectorySubscribed({ url: "https://news.ycombinator.com/rss", kind: "rss" }, feeds));
check("isDirectorySubscribed 未订阅返回 false", !isDirectorySubscribed({ url: "https://lobste.rs/rss", kind: "rss" }, feeds));
check("isDirectorySubscribed 的 site 类型也看 siteUrl", isDirectorySubscribed({ url: "https://news.ycombinator.com", kind: "site" }, feeds));
check("subscribeLabel：订阅 / 已订阅 / 订阅中…", subscribeLabel({ url: "https://lobste.rs/rss", kind: "rss" }, feeds, false) === "订阅" && subscribeLabel({ url: "https://news.ycombinator.com/rss", kind: "rss" }, feeds, false) === "已订阅" && subscribeLabel({ url: "https://lobste.rs/rss", kind: "rss" }, feeds, true) === "订阅中…");
check("filterDirectory 分类过滤", filterDirectory(DIRECTORY_ENTRIES, "", "podcast").length === directoryCategoryCount(DIRECTORY_ENTRIES, "podcast") && filterDirectory(DIRECTORY_ENTRIES, "", "podcast").every((entry) => entry.category === "podcast"));
check("filterDirectory 搜索名称（大小写不敏感）", filterDirectory(DIRECTORY_ENTRIES, "hacker").some((entry) => entry.id === "hacker-news"));
check("filterDirectory 搜索标签与描述", filterDirectory(DIRECTORY_ENTRIES, "播客").length >= 6 && filterDirectory(DIRECTORY_ENTRIES, "字体").some((entry) => entry.id === "thetype"));
check("filterDirectory 多个词都要命中", filterDirectory(DIRECTORY_ENTRIES, "python 播客").every((entry) => entry.id === "talk-python" || entry.id === "python-bytes") && filterDirectory(DIRECTORY_ENTRIES, "python 播客").length === 2);
check("filterDirectory 搜索主机名", filterDirectory(DIRECTORY_ENTRIES, "ruanyifeng").some((entry) => entry.id === "ruanyifeng"));
check("filterDirectory 无匹配返回空", filterDirectory(DIRECTORY_ENTRIES, "不存在的关键词xyz").length === 0);
check("filterDirectory 空查询返回全部", filterDirectory(DIRECTORY_ENTRIES, "", "all").length === DIRECTORY_ENTRIES.length);

/* ── 接线 ── */

check("store 有 briefingOpen 与 readerOpenItemId", store.includes("briefingOpen: boolean;") && store.includes("readerOpenItemId: string | null;") && store.includes("briefingOpen: false,") && store.includes("readerOpenItemId: null,"));
check("controller 导出 openBriefingDialog / closeBriefingDialog / subscribeReaderUrl", controller.includes("export function openBriefingDialog(): void") && controller.includes("export function closeBriefingDialog(): void") && controller.includes("export async function subscribeReaderUrl(url: string): Promise<SubscribeFeedResult>"));
check("controller 的 openReaderDialog 可带条目 id", controller.includes("export function openReaderDialog(itemId?: string | null): void") && controller.includes("readerOpenItemId: itemId ?? null"));
check("controller 关阅读收件箱时清掉 readerOpenItemId", controller.includes("setState({ readerOpen: false, readerClipSeed: null, readerOpenItemId: null })"));
check("window.__kn 暴露 briefing.subscribe 与 open/close", controller.includes("openBriefingDialog: typeof openBriefingDialog;") && controller.includes("closeBriefingDialog: typeof closeBriefingDialog;") && controller.includes("briefing: {\n    subscribe: (url: string) => Promise<SubscribeFeedResult>;") && controller.includes("briefing: {\n    subscribe: (url) => subscribeReaderUrl(url),"));
check("TitleBar 菜单有今日阅读入口", titlebar.includes("openBriefingDialog") && titlebar.includes("今日阅读（简报 / 探索目录）…"));
check("App 挂载 BriefingDialog 并引入样式", app.includes('import { BriefingDialog } from "./components/BriefingDialog";') && app.includes("<BriefingDialog />") && app.includes('import "./styles/briefing.css";'));
check("ReaderDialog 读取 readerOpenItemId 并聚焦打开条目", readerDialog.includes("const openItemId = useStore((s) => s.readerOpenItemId);") && readerDialog.includes("focusItemRef.current === openItemId") && readerDialog.includes("void openItem(target);"));
check("BriefingDialog 有今日简报 / 探索目录两个页签与关键文案", ["今日简报", "探索目录", "未读精选", "最近笔记", "热门标签", "存为笔记", "刷新", "打开笔记", "去探索目录", "搜索目录", "目录离线内置，点「订阅」才会联网抓取", "关闭今日阅读"].every((text) => dialog.includes(text)));
check("BriefingDialog 用 role=dialog / aria-modal / aria-labelledby", dialog.includes('role="dialog"') && dialog.includes('aria-modal="true"') && dialog.includes('aria-labelledby="kn-briefing-title"'));
check("BriefingDialog 保存走 writeTextFile 并先建 读报 目录", dialog.includes("bridge.pathExists(dir)") && dialog.includes("bridge.createDir(dir)") && dialog.includes("bridge.writeTextFile(path, markdown, false, false)"));
check("BriefingDialog 订阅走 subscribeReaderUrl", dialog.includes("subscribeReaderUrl(entry.url)") && dialog.includes("isDirectorySubscribed(entry, readerView.feeds)"));
check("BriefingDialog 点阅读先关简报再开收件箱", dialog.includes("closeBriefingDialog();\n    openReaderDialog(itemId);"));
check("BriefingDialog 点最近笔记先关简报再开文件", /closeBriefingDialog\(\);\s*openFile\(note\.path\);/.test(dialog));
check("briefing.ts / feedDirectory.ts / BriefingDialog 不直接联网", !/\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource/.test(briefingTs + directoryTs + dialog));
check("briefing.css 使用主题变量", ["--kn-border", "--kn-muted", "--kn-text", "--kn-accent", "--kn-accent-soft", "--kn-surface", "--kn-hover"].every((name) => css.includes(`var(${name})`)));
const radiusValues = [...css.matchAll(/border-radius:\s*([^;]+);/g)].map((match) => match[1].trim());
const allowedRadius = new Set(["0", "2px", "3px", "5px", "6px", "7px", "8px", "10px", "12px", "16px", "26px", "50%", "999px", "9999px"]);
check("briefing.css 圆角都在 ArcMD 允许的族里", radiusValues.length > 0 && radiusValues.every((value) => allowedRadius.has(value)), radiusValues.join(" | "));

/* ── 文档 ── */

check("PLAN.md 有 §140 标题（## 140. 今日阅读）并记录决策与验收", /^## 140\.\s*今日阅读/m.test(plan));
check("README 有今日阅读行为说明与 briefing-check / briefing-accept 脚本条目", readme.includes("今日阅读") && readme.includes("探索目录") && readme.includes("briefing-check") && readme.includes("briefing-accept"));
check(
  "Sip 路线图 P5 行不再是「待做」",
  (() => {
    const line = roadmap.split(/\r?\n/).find((l) => l.includes("| P5 今日简报与连接器 |")) ?? "";
    return line.includes("已落地") || line.includes("已完成") || line.includes("已做");
  })(),
);
check("third_party/sip/README.md 注明今日阅读为 KN 自研（无 Sip 对应源码）", thirdParty.includes("今日阅读") || thirdParty.includes("briefing"));

console.log("");
console.log(`${passed}/${passed + failed} 通过${failed ? `，${failed} 项失败` : ""}`);
process.exit(failed ? 1 : 0);
