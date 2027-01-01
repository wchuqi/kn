// Obsidian 本地库只读订阅自检（PLAN §142）：纯函数（本地订阅源判定 / 路径还原 / 提示文案 / 工具提示）+ 前后端接线。
// 用法：node scripts/obsidian-check.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  exportableFeedCount,
  feedTooltip,
  isLocalFeed,
  LOCAL_VAULT_HINT,
  localVaultAddedMessage,
  localVaultPath,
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

/* ── 本地订阅源判定 ── */
const localFeed = { id: "local-123", url: "obsidian://open?path=D%3A%5Ckn%5C%E4%B9%A6%E6%9E%B6" };
check("local- 前缀的订阅源是本地库", isLocalFeed(localFeed));
check("obsidian:// 协议的订阅源也是本地库", isLocalFeed({ id: "anything", url: "obsidian://open?path=/a" }));
check("普通 RSS 订阅源不是本地库", !isLocalFeed({ id: "feed-1", url: "https://example.com/rss" }));
check("普通 URL 订阅源不是本地库", !isLocalFeed({ id: "feed-2", url: "http://127.0.0.1:9/rss" }));

/* ── 路径还原 ── */
eq(
  "恢复百分号编码路径（反斜杠 Windows 路径）",
  localVaultPath(localFeed),
  "D:\\kn\\书架",
);
eq(
  "恢复带空格的路径并截掉额外查询参数",
  localVaultPath({ id: "local-x", url: "obsidian://open?path=C%3A%5CMy%20Notes&sub=a" }),
  "C:\\My Notes",
);
eq("非本地库地址还原出空串", localVaultPath({ id: "feed-1", url: "https://example.com/rss" }), "");
eq("损坏的百分号编码原样返回不抛错", localVaultPath({ id: "local-x", url: "obsidian://open?path=%E0%A4%A" }), "%E0%A4%A");

/* ── 文案 ── */
check("只读说明提到只读与不改写源文件", LOCAL_VAULT_HINT.includes("只读") && LOCAL_VAULT_HINT.includes("不改写"));
eq("添加提示带书名号标题与笔记数", localVaultAddedMessage("书架", 3), "已添加本地库「书架」，扫描到 3 篇笔记（只读）");
eq("零篇也能给提示", localVaultAddedMessage("空库", 0), "已添加本地库「空库」，扫描到 0 篇笔记（只读）");

/* ── 工具提示 ── */
check(
  "本地库工具提示第一行是本地路径而非 obsidian:// 地址",
  feedTooltip({ ...localFeed, groupName: "", description: "本地库「书架」（只读，不写回源笔记）" }).startsWith("D:\\kn\\书架\n"),
  feedTooltip({ ...localFeed, groupName: "", description: "本地库「书架」（只读，不写回源笔记）" }),
);
check(
  "本地库工具提示保留分组与描述行",
  (() => {
    const tip = feedTooltip({ ...localFeed, groupName: "研究", description: "说明" });
    return tip === "D:\\kn\\书架\n分组：研究\n说明";
  })(),
);
check(
  "普通订阅源工具提示第一行仍是 URL",
  feedTooltip({ id: "feed-1", url: "https://example.com/rss", groupName: "", description: "" }) === "https://example.com/rss",
);

/* ── 导出 OPML 不包含本地库 ── */
eq(
  "本地库不计入可导出 OPML 订阅数",
  exportableFeedCount([localFeed, { id: "feed-1", url: "https://example.com/rss", groupName: "", description: "", title: "", siteUrl: null }]),
  1,
);

/* ── 前后端接线 ── */
const bridge = read("src/lib/bridge.ts");
check(
  "bridge.ts 暴露 readerAddLocalVault 调用 reader_add_local_vault",
  bridge.includes("export function readerAddLocalVault(vault: string, path: string): Promise<ReaderState>") &&
    bridge.includes('invoke<ReaderState>("reader_add_local_vault", { vault, path })'),
);
const controller = read("src/app/controller.ts");
check(
  "controller.ts 给 window.__kn.reader 加 addLocalVault",
  controller.includes("addLocalVault: (path: string) => Promise<bridge.ReaderState>") &&
    controller.includes("return bridge.readerAddLocalVault(vault, path);"),
);
const rust = read("src-tauri/src/reader.rs");
check(
  "reader.rs 有本地库扫描与命令",
  rust.includes("pub async fn reader_add_local_vault") &&
    rust.includes("fn scan_local_feed") &&
    rust.includes("fn local_feed_url") &&
    rust.includes("fn local_feed_path") &&
    rust.includes("struct LocalFrontmatter") &&
    rust.includes("fn summarize_markdown") &&
    rust.includes("local_results"),
);
check(
  "reader.rs 刷新本地库不联网走 scan_local_feed",
  /if is_local_feed\(feed\)\s*\{[\s\S]{0,300}scan_local_feed/.test(rust) &&
    rust.includes("if item.link.starts_with(\"obsidian://\")"),
);
check(
  "reader.rs 有本地库元数据读取（frontmatter sip_read 映射已读）",
  rust.includes("read: parsed.read") && rust.includes("sip_read") && rust.includes("merge_feed_items"),
);
const libRs = read("src-tauri/src/lib.rs");
check("lib.rs 注册 reader_add_local_vault 命令", libRs.includes("reader::reader_add_local_vault,"));

const dialog = read("src/components/ReaderDialog.tsx");
check(
  "ReaderDialog 有添加本地库按钮、只读说明与错误提示",
  dialog.includes('aria-label="添加本地库"') &&
    dialog.includes("LOCAL_VAULT_HINT") &&
    dialog.includes("kn-reader-local-error") &&
    dialog.includes("readerAddLocalVault") &&
    dialog.includes("localVaultAddedMessage") &&
    dialog.includes('setBusy("local")'),
);
check(
  "ReaderDialog 订阅条目的 title 对本地库显示本地路径",
  dialog.includes("isLocalFeed(feed) ? localVaultPath(feed) || feed.url : feed.url") && dialog.includes("feedTooltip(feed)"),
);
check(
  "本地库条目预览不显示「打开原文」按钮",
  dialog.includes('article.url && !article.url.startsWith("obsidian://")'),
);
const css = read("src/styles/reader.css");
check(
  "reader.css 有本地库样式",
  css.includes(".kn-reader-local") && css.includes(".kn-reader-local-add") && css.includes(".kn-reader-local-error"),
);
const titlebar = read("src/components/TitleBar.tsx");
check("阅读收件箱入口仍在标题栏菜单", titlebar.includes("openReaderDialog") && titlebar.includes("阅读收件箱"));
const readme = read("README.md");
check("README 记录了本地库只读订阅与 obsidian 脚本", readme.includes("Obsidian") && readme.includes("obsidian-check") && readme.includes("obsidian-accept"));
const plan = read("PLAN.md");
check("PLAN 有 §142 本地库只读订阅一节", /^## 142\./m.test(plan) && plan.includes("本地库只读订阅"));
const sip = read("third_party/sip/README.md");
check("third_party/sip/README.md 记录了 Obsidian 本地库来源", sip.includes("obsidian_source") || sip.includes("Obsidian"));
const roadmap = read("Sip-调研与移植.md");
check("Sip 路线图 P5 行标记了本地库订阅已做", /Obsidian/.test(roadmap) && /已做|已完成/.test(roadmap));

console.log(`\nobsidian-check：通过 ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);
