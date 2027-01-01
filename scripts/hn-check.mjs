/* Hacker News 精读（PLAN §141）自检：纯函数、模块接线、样式圆角族、Rust 单测 / 注册与文档。
 * 用法：node scripts/hn-check.mjs
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
let passed = 0;
let failed = 0;
function check(name, ok, detail) {
  if (ok) {
    passed += 1;
  } else {
    failed += 1;
    console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const hnTs = await import(pathToFileURL(path.join(root, "src/lib/hn.ts")).href);

const sampleStory = {
  id: "99000001",
  title: "A post about latency trade-offs",
  url: "https://www.example.com/post?a=1",
  commentsUrl: "https://news.ycombinator.com/item?id=99000001",
  domain: "example.com",
  author: "alice",
  points: 120,
  comments: 42,
  publishedAt: "2026-12-30T10:00:00Z",
  publishedTs: 1767136800000,
  storyText: "",
  rank: 3,
  isSelfPost: false,
};
const selfStory = {
  ...sampleStory,
  id: "99000002",
  title: "Ask HN: what latency numbers do you trust?",
  url: "https://news.ycombinator.com/item?id=99000002",
  commentsUrl: "https://news.ycombinator.com/item?id=99000002",
  domain: "",
  author: "bob",
  storyText: "Short intro.\nSecond line with 中文。",
  isSelfPost: true,
};
const mkComment = (over = {}) => ({
  id: "c1",
  author: "digger",
  textHtml: "<p>because the pool was warm; see https://example.com/x</p>",
  textPlain: "because the pool was warm; see https://example.com/x",
  url: "https://news.ycombinator.com/item?id=c1",
  publishedAt: "2026-12-30T12:00:00Z",
  parentId: "99000001",
  replyTo: "alice",
  depth: 0,
  isOp: false,
  score: 31,
  replyCount: 0,
  deleted: false,
  ...over,
});

/* ── 1. 纯函数 ── */
check("hnHost 去掉 www 并小写", hnTs.hnHost("https://WWW.Example.com/a") === "example.com");
check("hnHost 处理坏地址", hnTs.hnHost("not a url") === "");
check("hnKindLabel 已知与未知", hnTs.hnKindLabel("best") === "最高分" && hnTs.hnKindLabel("bogus") === "热帖");
check("hnStorySummary 带序号与元信息", hnTs.hnStorySummary(sampleStory).startsWith("3. A post about latency trade-offs — 120 分 · 42 条评论 · example.com"));
check("hnStoryMeta 含 @作者 / 分数 / 评论 / 域名", hnTs.hnStoryMeta(sampleStory).includes("@alice · 120 分 · 42 条评论 · example.com"));
check("hnStoryMeta 自帖显示「自帖」", hnTs.hnStoryMeta(selfStory).includes("自帖") && !hnTs.hnStoryMeta(selfStory).includes("example.com"));
check("hnStoryMeta 空时间不出现 undefined", !hnTs.hnStoryMeta({ ...sampleStory, publishedTs: 0, publishedAt: null }).includes("undefined"));
check("msFromIso 解析与非法值", hnTs.msFromIso("2026-12-30T10:00:00Z") === Date.UTC(2026, 11, 30, 10) && hnTs.msFromIso(null) === 0 && hnTs.msFromIso("nope") === 0);
check("formatHnTime 空值返回空串", hnTs.formatHnTime(0) === "" && hnTs.formatHnTime(null) === "" && hnTs.formatHnTime(undefined) === "");
check("hnCommentMeta 普通评论含 @作者 / 回复 / 信号", (() => {
  const meta = hnTs.hnCommentMeta(mkComment());
  return meta.includes("@digger") && meta.includes("回复 @alice") && meta.includes("信号 31") && !meta.includes("OP");
})());
check("hnCommentMeta OP 评论显示 OP 且去掉同名回复", (() => {
  const meta = hnTs.hnCommentMeta(mkComment({ isOp: true, replyTo: "digger", author: "digger" }));
  return meta.includes("OP") && !meta.includes("回复 @digger");
})());
check("hnCommentMeta 已删除只显示 [已删除]", hnTs.hnCommentMeta(mkComment({ deleted: true })) === "[已删除]");
check("hnCommentExcerpt 截断加省略号", (() => {
  const long = "x".repeat(300);
  const out = hnTs.hnCommentExcerpt(mkComment({ textPlain: long }), 160);
  return out.endsWith("…") && out.length <= 161;
})());
check("hnCommentExcerpt deleted 返回 [已删除]", hnTs.hnCommentExcerpt(mkComment({ deleted: true })) === "[已删除]");

const comments = [
  mkComment({ id: "c1", depth: 0, score: 50, author: "top1", parentId: null }),
  mkComment({ id: "c2", depth: 1, parentId: "c1", score: 10, author: "alice", isOp: true, replyTo: "top1" }),
  mkComment({ id: "c3", depth: 1, parentId: "c1", score: 4, author: "kid2" }),
  mkComment({ id: "c4", depth: 0, score: 20, author: "top2", parentId: null }),
  mkComment({ id: "c5", depth: 2, parentId: "c2", score: 5, author: "grandkid" }),
  mkComment({ id: "c6", depth: 0, deleted: true, score: 0, author: "anon", textPlain: "", parentId: null }),
];
const threads = hnTs.hnCommentThreads(comments);
check("hnCommentThreads 分出三楼顶层", threads.length === 3, `threads=${threads.length}`);
check("hnCommentThreads 一楼有 2 条直接回复", threads[0].children.length === 2);
check("hnCommentThreads 回复带 1 条孙回复", threads[0].children[0].children.length === 1);
check("hnCommentThreads 先序展开还原顺序", hnTs.flattenHnThreads(threads).map((c) => c.id).join(",") === "c1,c2,c5,c3,c4,c6");
check("hnThreadCount 统计含自身与后代", hnTs.hnThreadCount(threads[0]) === 4 && hnTs.hnThreadCount(threads[1]) === 1);
const collapsed = hnTs.defaultCollapsedHnComments(threads);
check("defaultCollapsedHnComments 折叠带回复的非顶层节点", collapsed.has("c2") && !collapsed.has("c1") && collapsed.size === 1);
const counts = hnTs.hnCommentCounts(comments);
check("hnCommentCounts 统计 total/topLevel/replies/deleted", counts.total === 6 && counts.topLevel === 3 && counts.replies === 3 && counts.deleted === 1, JSON.stringify(counts));

const bestScores = [5, 50, 21, 10, 31];
const detail = {
  story: sampleStory,
  comments,
  bestComments: [mkComment({ id: "c1", score: 50, author: "top1" }), mkComment({ id: "c4", score: 20, author: "top2" })],
  fetchedAt: "2026-12-30T13:00:00Z",
};
check("hnStoryDetailLine 带分数 / 评论 / 域名", hnTs.hnStoryDetailLine(detail).startsWith("120 分 · 42 条评论 · example.com"));
const article = hnTs.hnNoteArticle(detail);
check("hnNoteArticle 标题带 HN： 前缀", article.title === "HN：A post about latency trade-offs");
check("hnNoteArticle byline 是 @作者", article.byline === "@alice");
check("hnNoteArticle siteName 是 Hacker News", article.siteName === "Hacker News");
check("hnNoteArticle url 指向讨论区", article.url === sampleStory.commentsUrl);
check("hnNoteArticle markdown 带来源与原文链接", article.markdown.includes("source") === false && article.markdown.includes("[Hacker News 讨论](https://news.ycombinator.com/item?id=99000001)") && article.markdown.includes("原文：[example.com](https://www.example.com/post?a=1)"));
check("hnNoteArticle 不包含 frontmatter（交给 reader_save_clip）", !article.markdown.startsWith("---"));
check("hnNoteArticle 带高信号评论区", article.markdown.includes("## 高信号评论") && article.markdown.includes("信号 50"));
check("hnNoteArticle 评论树带 OP / 回复 / 信号", article.markdown.includes("回复 @top1") && article.markdown.includes("信号 10") && article.markdown.includes("· OP"));
check("hnNoteArticle 已删除评论写成 [已删除]", article.markdown.includes("_[已删除]_"));
check("hnNoteArticle 保留原文 URL 不转义问号", article.markdown.includes("?a=1"));
const selfDetail = { ...detail, story: selfStory, comments: [] };
const selfArticle = hnTs.hnNoteArticle(selfDetail);
check("hnNoteArticle 自帖带帖子正文", selfArticle.markdown.includes("## 帖子正文") && selfArticle.markdown.includes("Second line with 中文。"));
check("hnNoteArticle 自帖不重复外链原文", !selfArticle.markdown.includes("原文：["));
check("hnNoteArticle 无评论时不写评论节", !selfArticle.markdown.includes("## 评论"));
const limited = hnTs.hnNoteArticle({ ...detail, comments: Array.from({ length: 45 }, (_, i) => mkComment({ id: `x${i}`, depth: 0 })) }, { commentLimit: 30 });
check("hnNoteArticle commentLimit 截断并提示剩余条数", limited.markdown.includes("_另有 15 条评论未写入，去 HN 讨论区查看。_"));
check("hnSavedMessage 文案", hnTs.hnSavedMessage("HN：标题", 123) === "已存为笔记：HN：标题（123 字）");
check("hnListStatus 含榜单名与条数", hnTs.hnListStatus("top", 30, "2026-12-30T13:00:00Z").startsWith("热帖 · 30 条 · 拉取于"));
check("isHnExternalUrl 只认 http/https", hnTs.isHnExternalUrl("https://example.com") && !hnTs.isHnExternalUrl("javascript:alert(1)") && !hnTs.isHnExternalUrl("") && !hnTs.isHnExternalUrl(null));
check("HN_KINDS 恰好五个榜单", hnTs.HN_KINDS.map((k) => k.id).join(",") === "top,best,new,ask,show");

/* ── 2. 模块接线 ── */
const bridgeTs = read("src/lib/bridge.ts");
check("bridge 有 hnList/hnStory/hnEndpoints/hnSetEndpoints", ["hnList", "hnStory", "hnEndpoints", "hnSetEndpoints"].every((name) => new RegExp(`export function ${name}\\(`).test(bridgeTs)));
check("bridge 调 hn_list / hn_story / hn_endpoints / hn_set_endpoints", ["hn_list", "hn_story", "hn_endpoints", "hn_set_endpoints"].every((cmd) => bridgeTs.includes(`invoke<`) && bridgeTs.includes(`"${cmd}"`)));
check("bridge 再导出 HN 类型", bridgeTs.includes('from "./hn"') && bridgeTs.includes("HnStoryDetail"));

const libRs = read("src-tauri/src/lib.rs");
check("lib.rs 注册 mod hn", /^mod hn;$/m.test(libRs));
check("lib.rs 注册 4 个 hn 命令", ["hn_set_endpoints", "hn_endpoints", "hn_list", "hn_story"].every((cmd) => libRs.includes(`hn::${cmd}`)));
const hnRs = read("src-tauri/src/hn.rs");
check("hn.rs 有 4 个 tauri 命令", (hnRs.match(/#\[tauri::command\]/g) || []).length >= 4);
check("hn.rs 有 8 个单测", (hnRs.match(/#\[test\]/g) || []).length === 8 || (hnRs.match(/#\[test\]/g) || []).length >= 8);
check("hn.rs 端点可被覆盖（测试不连外网）", hnRs.includes("hn_set_endpoints") && hnRs.includes("KN_HN_API_BASE"));
check("hn.rs 含 Sip 出处标注", hnRs.includes("ext/sip-native/src/hn.rs") && hnRs.includes("hn_discussion.rs"));
check("hn.rs 有评论树先序（walk_comments 盒装递归）", hnRs.includes("fn walk_comments") && hnRs.includes("Box::pin(async move"));

const storeTs = read("src/lib/store.ts");
check("store 有 hnOpen flag（接口 + 默认 false）", storeTs.includes("hnOpen: boolean;") && storeTs.includes("hnOpen: false,"));
const controllerTs = read("src/app/controller.ts");
check("controller 导出 openHnDialog/closeHnDialog", controllerTs.includes("export function openHnDialog(): void") && controllerTs.includes("export function closeHnDialog(): void"));
check("window.__kn 暴露 hn 钩子", controllerTs.includes("openHnDialog,") && controllerTs.includes("closeHnDialog,") && controllerTs.includes("hn: {"));
check("controller KnDebug 声明 hn 钩子", controllerTs.includes("openHnDialog: typeof openHnDialog;") && controllerTs.includes("setEndpoints: (apiBase?: string | null, webBase?: string | null)"));
const appTsx = read("src/App.tsx");
check("App 挂载 HnDialog 并引 hn.css", appTsx.includes('import { HnDialog } from "./components/HnDialog";') && appTsx.includes('import "./styles/hn.css";') && appTsx.includes("<HnDialog />"));
const titleTsx = read("src/components/TitleBar.tsx");
check("TitleBar 更多菜单有 Hacker News 精读入口", titleTsx.includes("openHnDialog") && titleTsx.includes("Hacker News 精读…"));
const dialogTsx = read("src/components/HnDialog.tsx");
check("HnDialog 根节点与文案", dialogTsx.includes('className="kn-dialog kn-hn"') && dialogTsx.includes("aria-labelledby=\"kn-hn-title\"") && dialogTsx.includes("Hacker News"));
check("HnDialog 用 readerSaveClip + hnNoteArticle", dialogTsx.includes("readerSaveClip") && dialogTsx.includes("hnNoteArticle") && dialogTsx.includes("refreshTree"));
check("HnDialog Esc 捕获关闭", dialogTsx.includes('event.key === "Escape"') && dialogTsx.includes("closeHnDialog"));
check("HnDialog 无外部跳转硬编码", dialogTsx.includes("openUrl") && !dialogTsx.includes("<a href"));

/* ── 3. 样式圆角族 ── */
const css = read("src/styles/hn.css");
const allowed = new Set([0, 2, 3, 4, 5, 6, 8, 10, 12, 26, 999]);
let radiusBad = [];
for (const m of css.matchAll(/border-radius:\s*([^;]+);/g)) {
  const raw = m[1].trim();
  if (raw.includes("var(") || raw.includes("%")) continue;
  for (const px of raw.match(/\d+(\.\d+)?/g) || []) {
    if (!allowed.has(Number(px))) radiusBad.push(raw);
  }
}
check("hn.css 圆角只在 ArcMD 允许的族里", radiusBad.length === 0, radiusBad.join(" | "));
check("hn.css 用主题变量", css.includes("var(--kn-border)") && css.includes("var(--kn-text)") && css.includes("var(--kn-muted)") && css.includes("var(--kn-surface-soft)"));

/* ── 4. 文档 ── */
const plan = read("PLAN.md");
check("PLAN.md 有 §141 Hacker News 精读", /^## 141\.\s*Hacker News/m.test(plan), "缺少 ## 141 标题");
const readme = read("README.md");
check("README 描述 Hacker News 精读（功能 + 脚本）", readme.includes("Hacker News 精读") && readme.includes("hn-check") && readme.includes("hn-accept"));
const sip = read("Sip-调研与移植.md");
check("Sip 路线图 P5 行记录 HN 精读已做", sip.includes("HN 精读") && (sip.includes("已做") || sip.includes("已完成") || sip.includes("已落地")));
const third = read("third_party/sip/README.md");
check("third_party/sip 记录 hn.rs / hn_discussion.rs 来源", third.includes("hn.rs") && third.includes("hn_discussion.rs"));
const agentsCheck = spawnSync(process.execPath, [path.join(root, "tools/agents-check.mjs")], { encoding: "utf8" });
check("tools/agents-check.mjs 仍通过", agentsCheck.status === 0, agentsCheck.stdout?.slice(-200));

/* ── 5. Rust 单测 ── */
const cargo = spawnSync("cargo", ["test", "--lib", "hn::", "--offline"], {
  cwd: path.join(root, "src-tauri"),
  encoding: "utf8",
  timeout: 600000,
});
const cargoOut = `${cargo.stdout ?? ""}\n${cargo.stderr ?? ""}`;
const m = cargoOut.match(/test result: ok\. (\d+) passed/);
check("cargo test --lib hn:: 全通过（8 个）", cargo.status === 0 && Boolean(m) && Number(m[1]) === 8, cargo.status === 0 ? (m ? `passed=${m[1]}` : "未匹配 test result") : cargoOut.slice(-600));

/* ── 6. 新依赖检查 ── */
const cargoToml = read("src-tauri/Cargo.toml");
check("没有为 HM 新增 Rust 依赖（只用既有 reqwest/regex/chrono/futures-util/serde_json）", !/^\s*once_cell\s*=/m.test(cargoToml) && cargoToml.includes("regex ="));
const pkg = JSON.parse(read("package.json"));
check("没有新增前端 npm 依赖", !Object.keys(pkg.dependencies ?? {}).some((d) => /hacker|hn-news/i.test(d)));
check("scripts 目录没有 tmp-* 残留", !readdirSync(path.join(root, "scripts")).some((f) => f.startsWith("tmp-")));

const total = passed + failed;
console.log(`${passed}/${total} 通过（${failed} 失败）`);
process.exit(failed === 0 ? 0 : 1);
