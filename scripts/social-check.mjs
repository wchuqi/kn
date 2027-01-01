// 社交连接器（PLAN §150）自检：前端纯函数（平台规格 / 目标校验 / 条目元信息 / 时间 / 状态行 /
// 存笔记标题与 ReaderArticle / 提示）+ Rust 源码与前后端接线、文档断言。
// 用法：node scripts/social-check.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  SOCIAL_DEFAULT_LIMIT,
  SOCIAL_DEFAULT_PLATFORM,
  SOCIAL_MAX_LIMIT,
  SOCIAL_PLATFORMS,
  formatSocialTime,
  isSocialExternalUrl,
  isSocialPlatformId,
  socialFeedLine,
  socialItemDomain,
  socialItemMeta,
  socialNoteArticle,
  socialNoteTitle,
  socialPlatform,
  socialPlatformLabel,
  socialSavedMessage,
  socialTargetError,
} from "../src/lib/social.ts";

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

/* ── 平台规格 ── */

eq("五个公开连接器：Reddit / GitHub / Bluesky / V2EX / Mastodon", SOCIAL_PLATFORMS.map((p) => p.id), ["reddit", "github", "bluesky", "v2ex", "mastodon"]);
eq("默认平台 reddit、默认条数 20、上限 50", [SOCIAL_DEFAULT_PLATFORM, SOCIAL_DEFAULT_LIMIT, SOCIAL_MAX_LIMIT], ["reddit", 20, 50]);
check("每个平台都有标签 / 目标标签 / 占位 / 默认目标 / 说明", SOCIAL_PLATFORMS.every((p) => p.label && p.targetLabel && p.placeholder && p.defaultTarget && p.hint));
eq("isSocialPlatformId 只认五个平台", [isSocialPlatformId("reddit"), isSocialPlatformId("mastodon"), isSocialPlatformId("x"), isSocialPlatformId(null)], [true, true, false, false]);
eq("未知平台回退到第一个（Reddit）", socialPlatform("nope").id, "reddit");
eq("平台标签", [socialPlatformLabel("github"), socialPlatformLabel("v2ex")], ["GitHub", "V2EX"]);

/* ── 目标校验 ── */

eq("Reddit 合法目标：rust / r/rust / u/spez", [socialTargetError("reddit", "rust"), socialTargetError("reddit", "r/rust"), socialTargetError("reddit", "u/spez")], [null, null, null]);
check("Reddit 非法目标：空 / 多斜杠 / 空格", socialTargetError("reddit", "") !== null && socialTargetError("reddit", "a/b/c") !== null && socialTargetError("reddit", "a b") !== null);
eq("GitHub 任意非空条件合法", socialTargetError("github", "language:rust stars:>1000"), null);
check("GitHub 空条件报错", socialTargetError("github", "  ") !== null);
eq("Bluesky 合法：bsky.app / @jay.bsky.team", [socialTargetError("bluesky", "bsky.app"), socialTargetError("bluesky", "@jay.bsky.team")], [null, null]);
check("Bluesky 非法：空格 / 斜杠", socialTargetError("bluesky", "a b") !== null && socialTargetError("bluesky", "a/b") !== null);
eq("V2EX 合法：hot / tech", [socialTargetError("v2ex", "hot"), socialTargetError("v2ex", "tech")], [null, null]);
check("V2EX 非法：斜杠 / 空格", socialTargetError("v2ex", "a/b") !== null && socialTargetError("v2ex", "a b") !== null);
eq("Mastodon 合法：Gargron@mastodon.social / @alice@example.org", [socialTargetError("mastodon", "Gargron@mastodon.social"), socialTargetError("mastodon", "@alice@example.org")], [null, null]);
check("Mastodon 非法：没有 @ / 多 @ / 空格", socialTargetError("mastodon", "no-at") !== null && socialTargetError("mastodon", "a@b@c") !== null && socialTargetError("mastodon", "a b@c") !== null);
check("超长目标报错、控制字符报错", socialTargetError("github", "x".repeat(201)) !== null && socialTargetError("github", "a\u0001b") !== null);

/* ── 条目元信息 / 时间 / 状态行 ── */

const redditItem = { id: "t3_a", platform: "reddit", title: "Rust 1.90", author: "alice", authorHandle: "r/rust", url: "https://www.reddit.com/r/rust/comments/a/", score: 120, comments: 45, createdAt: "2023-11-14T22:13:20.000Z", excerpt: "Release notes", content: "Release notes", tags: ["reddit", "r/rust"] };
const githubItem = { id: "42", platform: "github", title: "rust-lang/rust", author: "rust-lang", authorHandle: "rust-lang", url: "https://github.com/rust-lang/rust", score: 100000, comments: 12000, createdAt: "2027-01-01T00:00:00Z", excerpt: "Empowering everyone", content: "Empowering everyone", tags: ["github", "Rust"] };
const mastodonItem = { id: "555", platform: "mastodon", title: "Hello Mastodon", author: "Alice", authorHandle: "alice", url: "https://mastodon.social/@alice/555", score: 9, comments: 2, createdAt: "2027-01-01T08:00:00.000Z", excerpt: "Hello Mastodon", content: "Hello Mastodon", tags: ["mastodon"] };
const blueskyItem = { id: "at://x", platform: "bluesky", title: "Hello Bluesky", author: "Bluesky", authorHandle: "bsky.app", url: "https://bsky.app/profile/bsky.app/post/3k2", score: 88, comments: 7, createdAt: "2027-01-01T10:00:00.000Z", excerpt: "Hello Bluesky", content: "Hello Bluesky", tags: ["bluesky"] };
const v2exItem = { id: "1001", platform: "v2ex", title: "V2EX 主题", author: "alice", authorHandle: "技术", url: "https://www.v2ex.com/t/1001", score: null, comments: 12, createdAt: "2023-11-14T22:13:20.000Z", excerpt: "Hello V2EX", content: "Hello V2EX", tags: ["v2ex", "技术"] };

check("Reddit 元信息：@作者 · 子版块 · 分 · 评论 · 时间", socialItemMeta(redditItem).includes("@alice") && socialItemMeta(redditItem).includes("r/rust") && socialItemMeta(redditItem).includes("分 120") && socialItemMeta(redditItem).includes("评论 45") && /\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(socialItemMeta(redditItem)), socialItemMeta(redditItem));
check("GitHub 元信息：@作者 · ★ · 开放 issue", socialItemMeta(githubItem).includes("@rust-lang") && socialItemMeta(githubItem).includes("★ 100000") && socialItemMeta(githubItem).includes("开放 issue 12000"), socialItemMeta(githubItem));
check("Mastodon 元信息：收藏 / 回复", socialItemMeta(mastodonItem).includes("收藏 9") && socialItemMeta(mastodonItem).includes("回复 2"), socialItemMeta(mastodonItem));
check("Bluesky 元信息：赞 / 评论", socialItemMeta(blueskyItem).includes("赞 88") && socialItemMeta(blueskyItem).includes("评论 7"), socialItemMeta(blueskyItem));
check("V2EX 元信息：没有分数时不显示分、有评论", !socialItemMeta(v2exItem).includes("分 ") && socialItemMeta(v2exItem).includes("评论 12"), socialItemMeta(v2exItem));
check("formatSocialTime：ISO → 本地 YYYY-MM-DD HH:mm；非法 / 空返回空串", /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(formatSocialTime("2027-01-01T08:00:00.000Z")) && formatSocialTime("") === "" && formatSocialTime("not a date") === "" && formatSocialTime(null) === "");
eq("socialFeedLine(null) 提示先抓取", socialFeedLine(null), "还没有抓取。选一个平台、填目标后点「抓取」。");
const feed = { platform: "reddit", target: "rust", label: "Reddit · rust", items: [redditItem, { ...redditItem, id: "t3_b" }], fetchedAt: "2027-01-01T12:30:00.000Z" };
check("socialFeedLine：标签 · 条数 · 抓取时间", socialFeedLine(feed).startsWith("Reddit · rust · 2 条 · 抓取于 "), socialFeedLine(feed));
eq("socialItemDomain / isSocialExternalUrl", [socialItemDomain("https://www.reddit.com/r/rust"), isSocialExternalUrl("https://x"), isSocialExternalUrl("javascript:alert(1)"), isSocialExternalUrl("")], ["www.reddit.com", true, false, false]);

/* ── 存笔记 ── */

eq("socialNoteTitle：社交：<平台> · <标题>", socialNoteTitle(redditItem), "社交：Reddit · Rust 1.90");
check("socialNoteTitle：清洗文件名非法字符、截断到 80 字", !/[<>:"/\\|?*]/.test(socialNoteTitle({ platform: "github", title: 'a/b:c*d?e"f<g>h|i' })) && [...socialNoteTitle({ platform: "github", title: "长".repeat(120) })].length <= 81, socialNoteTitle({ platform: "github", title: "长".repeat(120) }));
const article = socialNoteArticle(redditItem);
eq("socialNoteArticle：url / title / byline / siteName / publishedTime", [article.url, article.title, article.byline, article.siteName, article.publishedTime], ["https://www.reddit.com/r/rust/comments/a/", "社交：Reddit · Rust 1.90", "@alice", "Reddit", "2023-11-14T22:13:20.000Z"]);
check("socialNoteArticle：Markdown 含来源行、元信息、正文、标签、原帖链接", article.markdown.includes("> 来源：[Reddit · alice](https://www.reddit.com/r/rust/comments/a/)") && article.markdown.includes("> @alice") && article.markdown.includes("## 正文") && article.markdown.includes("Release notes") && article.markdown.includes("标签：#reddit #r/rust") && article.markdown.includes("原帖：https://www.reddit.com/r/rust/comments/a/"), article.markdown.slice(0, 160));
const noContent = socialNoteArticle({ ...githubItem, content: "", excerpt: "只有摘要" });
check("socialNoteArticle：没有正文时用摘要（## 摘要）", noContent.markdown.includes("## 摘要") && noContent.markdown.includes("只有摘要") && !noContent.markdown.includes("## 正文"));
const noUrl = socialNoteArticle({ ...v2exItem, url: "" });
check("socialNoteArticle：没有合法链接时 url 用 social:// 兜底、不写原帖行", noUrl.url === "social://v2ex/1001" && !noUrl.markdown.includes("原帖："), noUrl.url);
eq("socialSavedMessage", socialSavedMessage("社交：Reddit · Rust 1.90", 123), "已存为笔记：社交：Reddit · Rust 1.90（123 字）");

/* ── 前后端接线 ── */
const rust = read("src-tauri/src/social.rs");
const lib = read("src-tauri/src/lib.rs");
const bridge = read("src/lib/bridge.ts");
const controller = read("src/app/controller.ts");
const store = read("src/lib/store.ts");
const app = read("src/App.tsx");
const dialog = read("src/components/SocialDialog.tsx");
const titlebar = read("src/components/TitleBar.tsx");
const css = read("src/styles/social.css");
const readme = read("README.md");
const plan = read("PLAN.md");
const route = read("Sip-调研与移植.md");
const third = read("third_party/sip/README.md");

check("Rust 模块存在且注册（mod social + 3 个命令）", lib.includes("mod social;") && ["social_set_endpoints", "social_endpoints", "social_list"].every((n) => lib.includes(`social::${n}`)));
check("Rust 五个平台与默认端点", rust.includes('&["reddit", "github", "bluesky", "v2ex", "mastodon"]') && rust.includes("REDDIT_BASE_DEFAULT") && rust.includes("GITHUB_BASE_DEFAULT") && rust.includes("BLUESKY_BASE_DEFAULT") && rust.includes("V2EX_BASE_DEFAULT") && rust.includes("MASTODON_BASE_DEFAULT"));
check("Rust 端点覆盖：social_set_endpoints 校验 http(s) 且全空恢复默认", rust.includes("pub fn social_set_endpoints") && rust.includes("check_base") && rust.includes("all_empty"));
check("Rust 五个解析函数与去 HTML / 截断", ["parse_reddit", "parse_github", "parse_bluesky", "parse_v2ex", "parse_mastodon_statuses", "strip_html", "truncate_chars"].every((f) => rust.includes(`fn ${f}`)));
check("Rust URL 拼装：Reddit 子版块 / 用户、GitHub 搜索、Bluesky 作者动态、V2EX 热门 / 节点、Mastodon lookup + statuses", ["reddit_url", "github_url", "bluesky_url", "v2ex_url", "mastodon_target", "mastodon_base", "/api/v1/accounts/lookup", "/api/v1/accounts/{id}/statuses"].every((s) => rust.includes(s)));
check("Rust 只读公开接口：不登录、不读 Cookie、不写远端", !rust.includes(".header(\"Cookie\"") && !rust.includes("Authorization") && !rust.includes("set_cookie") && rust.includes("只读"));
check("Rust 单测覆盖：端点 / URL / 去 HTML / 五个解析器（8 个单测）", (rust.match(/#\[test\]/g) ?? []).length >= 8 && rust.includes("urls_for_each_platform") && rust.includes("parse_reddit_children") && rust.includes("parse_github_items") && rust.includes("parse_bluesky_feed") && rust.includes("parse_v2ex_topics") && rust.includes("parses_mastodon_statuses"));
check("bridge 暴露 socialSetEndpoints / socialEndpoints / socialList", ["social_set_endpoints", "social_endpoints", "social_list"].every((n) => bridge.includes(`"${n}"`)));
check("store 有 socialOpen / socialFeed / socialBusy", ["socialOpen", "socialFeed", "socialBusy"].every((k) => store.includes(k)));
check("控制器函数：打开 / 关闭 / 抓取 / 存笔记", ["export function openSocialDialog", "export function closeSocialDialog", "export async function loadSocialFeed", "export async function saveSocialNote"].every((fn) => controller.includes(fn)));
check("控制器存笔记复用 reader_save_clip 并带「社交」标签", controller.includes("bridge.readerSaveClip(vault, article, [\"社交\"])") && controller.includes("socialNoteArticle(item)"));
check("调试钩子暴露社交连接器（window.__kn.social + KnDebug）", controller.includes("  social: {") && controller.includes("open: openSocialDialog") && controller.includes("load: loadSocialFeed") && controller.includes("setEndpoints: bridge.socialSetEndpoints"));
check("App 挂载 SocialDialog 与样式", app.includes("import { SocialDialog }") && app.includes("<SocialDialog />") && app.includes('./styles/social.css'));
check("标题栏更多菜单入口「社交连接器…」", titlebar.includes("社交连接器…") && titlebar.includes("openSocialDialog"));
check("对话框控件与调用", ["aria-label=\"社交平台\"", "aria-label=\"社交目标\"", "kn-social-platform", "kn-social-load", "kn-social-status", "kn-social-item", "kn-social-detail", "kn-social-save", "kn-social-open", "kn-social-saved", "kn-social-open-saved", "存为笔记", "打开原帖", "打开笔记"].every((s) => dialog.includes(s)));
check("样式类存在", css.includes(".kn-dialog.kn-social") && css.includes(".kn-social-platform") && css.includes(".kn-social-item") && css.includes("min(760px"));
check("README 写入用户可见行为与脚本清单", readme.includes("社交连接器") && readme.includes("social-check.mjs") && readme.includes("social-accept.mjs"));
check("PLAN 记录 §150 并带来源 / 决策 / 验收", /^## 150\./m.test(plan) && plan.includes("social.rs") && plan.includes("social-accept"));
check("Sip 路线图更新（社交连接器已完成）", route.includes("社交连接器") && route.includes("PLAN §150"));
check("third_party/sip 记社交连接器来源", third.includes("social.rs") && third.includes("§150"));

console.log(`\nsocial-check：通过 ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);
