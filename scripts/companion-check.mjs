// 原文引用的 AI 伴读自检（PLAN §143）：纯函数（原文段落切分 / 引用核对 / 消息拼装 / 历史 / 存笔记 Markdown）
// + 前后端接线。用法：node scripts/companion-check.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  COMPANION_CHUNK_CHARS,
  COMPANION_CITE_RE,
  COMPANION_CONTEXT_CHARS,
  COMPANION_DIR,
  COMPANION_MAX_SOURCES,
  COMPANION_QUESTION_CHARS,
  COMPANION_QUICK,
  COMPANION_SYSTEM_PROMPT,
  companionCites,
  companionContext,
  companionHistory,
  companionMessages,
  companionNoteMarkdown,
  companionNotePath,
  companionNoteTitle,
  companionPlainText,
  companionSources,
  splitCompanionCites,
  unverifiedCompanionCites,
} from "../src/lib/companion.ts";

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

/* ── 常量 ── */
check("引用编号正则吃 `[S12]` 与 `[S1]`", /\[S\d{1,2}\]/g instanceof RegExp && "ok [S1] [S12]".match(COMPANION_CITE_RE)?.length === 2);
check("快捷提问有 5 个且 id 唯一", COMPANION_QUICK.length === 5 && new Set(COMPANION_QUICK.map((q) => q.id)).size === 5);
check("快捷提问覆盖摘要/要点/术语/质疑/用法", ["summary", "points", "terms", "critique", "apply"].every((id) => COMPANION_QUICK.some((q) => q.id === id)));
check("系统提示要求只依据原文并用 [S#] 引用", COMPANION_SYSTEM_PROMPT.includes("[S") && COMPANION_SYSTEM_PROMPT.includes("原文") && COMPANION_SYSTEM_PROMPT.includes("中文"));
check("切块与上下文预算有上限", COMPANION_CHUNK_CHARS > 100 && COMPANION_MAX_SOURCES >= 40 && COMPANION_CONTEXT_CHARS > 10000 && COMPANION_QUESTION_CHARS >= 1000);

/* ── 纯文本与段落切分 ── */
eq(
  "纯文本去掉标题/强调/链接/图片标记",
  companionPlainText("## 标题\n\n**粗体** 与 [链接](https://example.com) 和 ![图](a.png)"),
  "标题 粗体 与 链接 和 图",
);
const article = [
  "# 原文标题",
  "",
  "第一行段落，讲慢阅读与注意力。这里还有第二句，用来凑够一段可引用的正文。",
  "",
  "> 引用块里的一句关键话。",
  "",
  "- 列表第一项要点",
  "- 列表第二项要点",
  "",
  "```js",
  "const secret = 1;",
  "```",
  "",
  "最后一段收尾，长度足够被切成一段。",
].join("\n");
const sources = companionSources(article);
check("标题/引用/列表项/段落各自成段", sources.length >= 5, `得到 ${sources.length}`);
eq("段号从 S1 连续递增", sources.map((s) => s.key), sources.map((_, i) => `S${i + 1}`));
check("段落 quote 去掉 Markdown 标记", sources.every((s) => !s.quote.includes("**") && !s.quote.includes("##")));
check("中文段落原文可查", sources.some((s) => s.quote.includes("慢阅读与注意力")));
check("长段落按块上限切并带分组/索引", (() => {
  const long = "字".repeat(COMPANION_CHUNK_CHARS * 2 + 10);
  const cut = companionSources(long, 100);
  return cut.length >= 3 && cut.every((s) => s.quote.length <= COMPANION_CHUNK_CHARS);
})());
eq("limit 生效", companionSources(article, 2).length, 2);
eq("空原文返回空数组", companionSources("   \n\n  "), []);
check("companionContext 包住段落并给预算截断", (() => {
  const ctx = companionContext(sources);
  return ctx.includes("[S1]") && ctx.includes("慢阅读与注意力") && ctx.length <= COMPANION_CONTEXT_CHARS + 500;
})());

/* ── 引用核对 ── */
const verified = splitCompanionCites("原文说 A [S1]，还说 B [S3]。", sources);
check("splitCompanionCites 交错出文字与已验证引用", verified.some((x) => x.kind === "cite" && x.key === "S1" && x.verified) && verified.some((x) => x.kind === "cite" && x.key === "S3" && x.verified));
const unverified = splitCompanionCites("原文说 A [S1]，还有编的 [S9]。", sources);
check("不存在的编号标成未核实", unverified.some((x) => x.kind === "cite" && x.key === "S9" && !x.verified));
eq("companionCites 去重列出引用并标 verified", companionCites("A [S1] B [S9]", sources), [
  { key: "S1", verified: true, quote: sources[0].quote },
  { key: "S9", verified: false, quote: null },
]);
eq("unverifiedCompanionCites 只列查不到的", unverifiedCompanionCites("A [S1] B [S9]", sources), ["S9"]);
eq("同一编号多次引用去重汇总成一条", companionCites("A [S1] B [S1]", sources).length, 1);
check("splitCompanionCites 同一编号的每个引用标记都保留", splitCompanionCites("A [S1] B [S1]", sources).filter((s) => s.kind === "cite").length === 2);

/* ── 消息拼装与多轮历史 ── */
const first = companionMessages({ title: "原文标题", url: "https://example.com/a", sources, question: "这篇讲了什么？" });
check("首轮消息 = system + 带段落与问题的 user", first.length === 2 && first[0].role === "system" && first[0].content === COMPANION_SYSTEM_PROMPT && first[1].role === "user" && first[1].content.includes("[S1]") && first[1].content.includes("这篇讲了什么？"));
const second = companionMessages({
  title: "原文标题",
  url: "https://example.com/a",
  sources,
  question: "再说详细点",
  history: [
    { role: "user", content: "这篇讲了什么？" },
    { role: "assistant", content: "讲了慢阅读 [S1]。" },
  ],
});
check("多轮消息 = system + 段落 user + 确认 assistant + 历史 + 新问题", second.length === 6 && second[1].role === "user" && second[2].role === "assistant" && second[3].content === "这篇讲了什么？" && second[5].content === "再说详细点");
const history = companionHistory([
  { id: 1, role: "ask", content: "问 1" },
  { id: 2, role: "reply", content: "答 1 [S1]" },
  { id: 3, role: "reply", content: "半截", streaming: true },
  { id: 4, role: "reply", content: "失败", error: "伴读失败：x" },
  { id: 5, role: "ask", content: "问 2" },
  { id: 6, role: "reply", content: "答 2" },
]);
eq("companionHistory 只保留完整问答并映射为 user/assistant", history, [
  { role: "user", content: "问 1" },
  { role: "assistant", content: "答 1 [S1]" },
  { role: "user", content: "问 2" },
  { role: "assistant", content: "答 2" },
]);
check("companionHistory 只带最近 10 轮（20 条）", (() => {
  const many = [];
  for (let i = 0; i < 15; i += 1) {
    many.push({ id: i * 2 + 1, role: "ask", content: `问${i}` });
    many.push({ id: i * 2 + 2, role: "reply", content: `答${i}` });
  }
  const h = companionHistory(many);
  return h.length === 20 && h[0].content === "问5" && h[19].content === "答14";
})());

/* ── 存为笔记 ── */
check("伴读目录名是 伴读", COMPANION_DIR === "伴读");
eq("标题去掉文件系统非法字符并加前缀", companionNoteTitle('a/b:c*d?"e<f>g|h'), "伴读 · a b c d e f g h");
eq("空标题兜底为 伴读 · 原文", companionNoteTitle("   "), "伴读 · 原文");
eq("长标题截到 80 字", companionNoteTitle("长".repeat(120)).length, "伴读 · ".length + 80);
check("重名时在伴读目录加 2、3 序号", await (async () => {
  const taken = new Set(["D:\\v\\伴读\\伴读 · 原文.md", "D:\\v\\伴读\\伴读 · 原文 2.md"]);
  const p = await companionNotePath("D:\\v", "原文", async (candidate) => taken.has(candidate));
  return p.replace(/\\/g, "/").endsWith("伴读/伴读 · 原文 3.md");
})());
const note = companionNoteMarkdown({
  title: "原文标题",
  url: "https://example.com/a",
  siteName: "Example",
  dateKey: "2027-01-01",
  question: "这篇讲了什么？",
  answer: "讲了慢阅读 [S1]，编的 [S9]。",
  sources,
});
check("笔记 frontmatter 带 title/date/tags/source", note.startsWith("---\ntitle: 伴读 · 原文标题\ndate: 2027-01-01\ntags: [伴读]\n") && note.includes("source: https://example.com/a"));
check("笔记含提问、回答与引用清单", note.includes("## 提问\n\n这篇讲了什么？") && note.includes("## 回答\n\n讲了慢阅读 [S1]，编的 [S9]。") && note.includes("## 原文引用") && note.includes("[S1]") && note.includes("（未核实）"));
check("笔记开头指向原文", note.includes("# 伴读 · 原文标题") && note.includes("> 原文：https://example.com/a（Example）"));

/* ── 前后端接线 ── */
const bridge = read("src/lib/bridge.ts");
check("bridge.ts 暴露 companionAskStream 调用 companion_ask_stream", bridge.includes('export function companionAskStream(request: AiChatRequest): Promise<boolean>') && bridge.includes('invoke<boolean>("companion_ask_stream", { request })'));
const controller = read("src/app/controller.ts");
check("controller 有 companionAskStream 与 saveCompanionNote", controller.includes("export async function companionAskStream(") && controller.includes("export async function saveCompanionNote(") && controller.includes("bridge.companionAskStream(") && controller.includes("companionNoteMarkdown("));
check("controller 给 window.__kn.companion 暴露 ask/save/sources", controller.includes("companion: {\n    ask: companionAskStream,") && controller.includes("save: saveCompanionNote,") && controller.includes("sources: (markdown, limit) => companionSources(markdown, limit),"));
const aiRs = read("src-tauri/src/ai.rs");
check("ai.rs 有 companion_ask_stream 命令与单测", aiRs.includes("pub async fn companion_ask_stream") && aiRs.includes("fn fit_messages_keeps_companion_question_and_system"));
const libRs = read("src-tauri/src/lib.rs");
check("lib.rs 注册 ai::companion_ask_stream", libRs.includes("ai::companion_ask_stream,"));
const bar = read("src/components/CompanionBar.tsx");
check("CompanionBar 有可折叠栏、快捷提问、输入、停止、流式回答", bar.includes('aria-label="AI 伴读"') && bar.includes("COMPANION_QUICK.map") && bar.includes('aria-label="向伴读提问"') && bar.includes('aria-label="停止伴读回答"') && bar.includes("streaming: true"));
check("CompanionBar 的引用按钮按核对结果禁用并给出 aria-label", bar.includes("原文引用 ${segment.key}，跳到正文对应段落") && bar.includes("未核实引用 ${segment.key}，原文段落里找不到这个编号") && bar.includes("disabled={!verified}"));
check("CompanionBar 未配写作模型时给去 AI 设置入口", bar.includes('aria-label="去 AI 设置"') && bar.includes("openAiSettings()") && bar.includes("还没配置写作模型"));
check("CompanionBar 有存为伴读笔记与打开笔记", bar.includes('aria-label="存为伴读笔记"') && bar.includes("saveCompanionNote(") && bar.includes('aria-label="打开已存伴读笔记"'));
const reader = read("src/components/ReaderDialog.tsx");
check("ReaderDialog 在正文预览下方挂 CompanionBar 且传入 previewBodyRef", reader.includes("import { CompanionBar } from \"./CompanionBar\";") && reader.includes("<CompanionBar") && reader.includes("previewBodyRef={previewBodyRef}") && reader.includes("onOpenNote={(path) => {"));
check("ReaderDialog 仍保留预览正文的 ReadonlyDoc（伴读不改正文 DOM）", reader.includes("<ReadonlyDoc") && reader.includes("kn-reader-preview-body\" ref={previewBodyRef}"));
check("App.tsx 引入 companion.css", read("src/App.tsx").includes('import "./styles/companion.css";'));
const css = read("src/styles/companion.css");
check("companion.css 有伴读栏/引用/未核实/正文高亮样式", css.includes(".kn-companion") && css.includes(".kn-companion-cite.is-unverified") && css.includes(".kn-companion-hit") && css.includes("--kn-accent"));
const readme = read("README.md");
check("README 记录原文引用的 AI 伴读与 companion 脚本", readme.includes("AI 伴读") && readme.includes("companion-check") && readme.includes("companion-accept"));
const plan = read("PLAN.md");
check("PLAN 有 §143 AI 伴读一节", /^## 143\./m.test(plan) && plan.includes("AI 伴读"));
const sip = read("third_party/sip/README.md");
check("third_party/sip/README.md 记录了伴读来源", sip.includes("伴读") || sip.includes("companion"));
const roadmap = read("Sip-调研与移植.md");
check("Sip 路线图 P6 行标记了伴读已做", /伴读/.test(roadmap) && /已做|已完成/.test(roadmap));

console.log(`\ncompanion-check：通过 ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);
