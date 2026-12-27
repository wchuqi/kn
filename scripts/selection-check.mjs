// 划词翻译与离线词典（PLAN §123）自检：纯函数 + Rust 查词/加词接线 + 阅读收件箱浮层接线。
// 用法：node scripts/selection-check.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DICT_PREVIEW_MAX_SENSES,
  ENGLISH_TERM_MAX_CHARS,
  SELECTION_CONTEXT_CHARS,
  SELECTION_MAX_CHARS,
  buildSelectionPrompt,
  canQuickSaveToVocab,
  clampSelection,
  dictHasMultipleSenses,
  dictPreviewFromLookup,
  englishTerm,
  hasCjk,
  hasDictPreview,
  hasLatin,
  isSentenceSelection,
  normalizeSelection,
  parseSelectionTranslation,
  selectionErrorText,
  selectionStatusLabel,
  selectionTarget,
  selectionTitle,
  splitDictSenses,
  vocabSaveMessage,
  wordCount,
} from "../src/lib/selectionTranslate.ts";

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

const EN_SENT = "Large language models are changing how people read.";
const ZH_SENT = "大语言模型正在改变人们阅读的方式。";

/* ── 目标语言与选区归一 ── */
eq("含汉字的选区译为英文", selectionTarget(ZH_SENT), "en");
eq("纯英文选区译为中文", selectionTarget(EN_SENT), "zh-CN");
eq("空选区默认译为中文", selectionTarget("   "), "zh-CN");

eq("压掉换行与全角空格", normalizeSelection("  Hello\u3000\n\n  world.  "), "Hello world");
eq("去掉首尾标点与引号", normalizeSelection("“hello, world!”"), "hello, world");
eq("中间标点保留", normalizeSelection("a, b; c"), "a, b; c");
eq("空串归一为空串", normalizeSelection("  \n\t "), "");

const long = "a".repeat(SELECTION_MAX_CHARS + 10);
const clamped = clampSelection(long);
check("超长选区截断到上限并补省略号", clamped === `${"a".repeat(SELECTION_MAX_CHARS)}…`, `长度 ${Array.from(clamped).length}`);
eq("未超长原样返回", clampSelection("abc"), "abc");

/* ── 英文词条判定 ── */
eq("单英文词命中词条", englishTerm("adapt to"), "adapt to");
eq("带连字符与撇号的词命中", englishTerm("don't"), "don't");
eq("三个词的短语命中", englishTerm("take care of"), "take care of");
eq("六个词的短语仍命中", englishTerm("one two three four five six"), "one two three four five six");
eq("七个词不算词条", englishTerm("one two three four five six seven"), "");
eq("含数字不算词条", englishTerm("test 3"), "");
eq("含汉字不算词条", englishTerm("你好 world"), "");
eq("完整句子不算词条", englishTerm("Hello world. this"), "");
check("超过字符上限不算词条", englishTerm("a".repeat(ENGLISH_TERM_MAX_CHARS + 1)) === "");
eq("空选区不算词条", englishTerm("   "), "");

check("句末句号判为句子", isSentenceSelection("This is a sentence."));
check("句末问号判为句子", isSentenceSelection("Is this?"));
check("句末中文句号判为句子", isSentenceSelection("你好。"));
check("词条不是句子", !isSentenceSelection("adapt to"));

eq("词数按空白切", wordCount("take care of"), 3);
eq("空词条词数为 0", wordCount(""), 0);

/* ── 加入生词本的资格 ── */
check("英文词条拿到译文可加入生词本", canQuickSaveToVocab("adapt", true, "zh-CN"));
check("三词短语拿到译文可加入", canQuickSaveToVocab("take care of", true, "zh-CN"));
check("四词短语不可加入", !canQuickSaveToVocab("take care of it", true, "zh-CN"));
check("没有译文不可加入", !canQuickSaveToVocab("adapt", false, "zh-CN"));
check("整句即使有译文也不可加入", !canQuickSaveToVocab("Hello world.", true, "zh-CN"));
check("中文选区（目标英文）不可加入", !canQuickSaveToVocab("适应", true, "en"));
eq("词条标题为划词查词", selectionTitle("adapt"), "划词查词");
eq("句子标题为划词翻译", selectionTitle(EN_SENT), "划词翻译");
eq("中文标题为划词翻译", selectionTitle(ZH_SENT), "划词翻译");

/* ── 本地词典预览 ── */
check("有释义即可展示预览", hasDictPreview({ meaning: "适应" }));
check("只有音标也可展示预览", hasDictPreview({ phonetic: "əˈdæpt" }));
check("两者皆空不展示", !hasDictPreview({ phonetic: " ", meaning: " " }));
check("null 不展示", !hasDictPreview(null));

eq("单义项原样返回", splitDictSenses("适应；修改"), ["适应", "修改"]);
eq("三条及以下不合并", splitDictSenses("一；二；三"), ["一", "二", "三"]);
eq("超过三条时末条合并", splitDictSenses("一；二；三；四；五"), ["一", "二", "三；四；五"]);
eq("分号与换行都算分隔", splitDictSenses("a; b\nc"), ["a", "b", "c"]);
eq("空释义返回空数组", splitDictSenses("  "), []);
check("多义项时提示", dictHasMultipleSenses("v. 关；adj. 近的"));
check("单义项不提示", !dictHasMultipleSenses("适应"));
eq("预览义项上限常量为 3", DICT_PREVIEW_MAX_SENSES, 3);

const fromBook = dictPreviewFromLookup("adapt", { ipa: "/əˈdæpt/", meaning: "v. 适应", source: "book", bookName: "刘洪波 雅思阅读 538 考点词" });
eq("词本命中去掉音标斜杠并保留来源", fromBook, { source: "book", term: "adapt", phonetic: "əˈdæpt", meaning: "v. 适应", from: "刘洪波 雅思阅读 538 考点词" });
const fromExample = dictPreviewFromLookup("foo", { meaning: "例句译文", source: "example", bookName: "" });
eq("例句来源标为真人例句", fromExample?.from, "真人例句");
const fromVocab = dictPreviewFromLookup("bar", { meaning: "自建释义", source: "vocab", bookName: "我的生词本" });
eq("生词本来源带书名", fromVocab?.from, "我的生词本");
check("空命中返回 null", dictPreviewFromLookup("x", { ipa: "", meaning: "  ", source: "none" }) === null);
check("未知 source 归为 none", dictPreviewFromLookup("x", { meaning: "m", source: "whatever" })?.source === "none");

/* ── 提示词与译文解析 ── */
const wordZh = buildSelectionPrompt("adapt", { target: "zh-CN", context: "We must adapt to change.", title: "The Adaptation", englishWord: true });
check("词条中文提示词要求词性与义项", wordZh.system.includes("词性") && wordZh.system.includes("义项"));
check("词条用户消息含词条与来源", wordZh.user.includes("词条：adapt") && wordZh.user.includes("来源：《The Adaptation》"));
check("词条用户消息带所在段落", wordZh.user.includes("所在段落") && wordZh.user.includes("We must adapt to change."));
const wordEn = buildSelectionPrompt("适应", { target: "en", englishWord: true });
check("英文词条提示词要求英文释义", wordEn.system.toLowerCase().includes("english definition"));
const sentZh = buildSelectionPrompt(EN_SENT, { target: "zh-CN", context: EN_SENT });
check("句子中文提示词要求只输出译文", sentZh.system.includes("只输出译文"));
check("句子上下文与原文相同则不重复附带", !sentZh.user.includes("所在段落"));
const sentEn = buildSelectionPrompt(ZH_SENT, { target: "en" });
check("中文句子提示词要求只输出英文译文", sentEn.system.includes("Output only the translation"));
check("句子用户消息以原文开头", sentEn.user.startsWith("原文：") === false && sentEn.user.startsWith("Text: "));
const hugeContext = "word ".repeat(400);
const bounded = buildSelectionPrompt("adapt", { target: "zh-CN", context: hugeContext, englishWord: true });
check("上下文截断到上限", bounded.user.length < hugeContext.length && bounded.user.includes("所在段落"), `长度 ${bounded.user.length}`);

eq("纯文本译文原样返回", parseSelectionTranslation("适应；改编"), "适应；改编");
eq("去除代码块围栏", parseSelectionTranslation("```\n适应\n```"), "适应");
eq("去除带语言标签的围栏", parseSelectionTranslation("```text\n适应\n```"), "适应");
eq("去除整段外层引号", parseSelectionTranslation("\"adapt\""), "adapt");
eq("去除中文引号", parseSelectionTranslation("“适应”"), "适应");
eq("去除日文引号", parseSelectionTranslation("「适应」"), "适应");
check("空内容返回 null", parseSelectionTranslation("   ") === null);
check("只有围栏空内容返回 null", parseSelectionTranslation("```\n\n```") === null);
check("内部引号不被误删", parseSelectionTranslation("\"a\" and \"b\"") === "\"a\" and \"b\"");

check("含汉字判定", hasCjk(ZH_SENT) && !hasCjk(EN_SENT));
check("含拉丁字母判定", hasLatin(EN_SENT) && !hasLatin(ZH_SENT));

eq("翻译中显示进度文案", selectionStatusLabel(true, false), "正在翻译…");
eq("完成文案", selectionStatusLabel(false, true), "划词翻译完成");
eq("未得到译文提示可重试", selectionStatusLabel(false, false), "暂时无法翻译，可点击重试。");
eq("错误文本去掉 Error 前缀", selectionErrorText(new Error("Error: 先到「AI 设置」里填写作模型")), "先到「AI 设置」里填写作模型");
eq("空错误给默认文案", selectionErrorText(""), "划词翻译失败");
eq("成功提示", vocabSaveMessage("added"), "已加入生词本");
eq("已存在提示", vocabSaveMessage("exists"), "生词本里已有这个词");
eq("失败默认提示", vocabSaveMessage("error"), "未能加入生词本，请重试");
eq("失败带细节", vocabSaveMessage("error", "没有可加入生词本的单词"), "没有可加入生词本的单词");

/* ── 前后端接线 ── */
const lib = read("src/lib/selectionTranslate.ts");
check("纯函数库不发起网络请求", !/\bfetch\s*\(|XMLHttpRequest|WebSocket/.test(lib));
check("选区上限常量合理", SELECTION_MAX_CHARS >= 400 && SELECTION_MAX_CHARS <= 2000);
check("上下文上限不超过选区上限", SELECTION_CONTEXT_CHARS <= SELECTION_MAX_CHARS);

const vocabRs = read("src-tauri/src/vocab.rs");
check("Rust 有 lookup_in_state", /fn lookup_in_state\(/.test(vocabRs));
check("Rust 有 add_word_in_state", /fn add_word_in_state\(/.test(vocabRs));
check("Rust 暴露 vocab_lookup 命令", /#\[tauri::command\]\s*pub fn vocab_lookup\(/.test(vocabRs));
check("Rust 暴露 vocab_add_word 命令", /#\[tauri::command\]\s*pub fn vocab_add_word\(/.test(vocabRs));
check("Rust 查词顺序：我 → 预置 → 自建 → 例句", (() => {
  const body = vocabRs.slice(vocabRs.indexOf("fn lookup_in_state("));
  const vocabAt = body.indexOf('source: "vocab"');
  const book1 = body.indexOf('source: "book"');
  const book2 = body.indexOf('source: "book"', book1 + 1);
  const exampleAt = body.indexOf('source: "example"');
  const noneAt = body.lastIndexOf('source: "none"');
  return vocabAt >= 0 && book1 > vocabAt && book2 > book1 && exampleAt > book2 && noneAt > exampleAt;
})());
check("vocab.rs 无网络调用", !/reqwest|ureq|TcpStream|fetch\(/.test(vocabRs));
check("查词与加词命令已注册到 lib.rs", (() => {
  const libRs = read("src-tauri/src/lib.rs");
  return libRs.includes("vocab::vocab_lookup") && libRs.includes("vocab::vocab_add_word");
})());
const ankiRs = read("src-tauri/src/vocab_anki.rs");
check("Anki 模块仍独立持有网络调用", /fn anki_invoke|fn anki_client|reqwest|ureq/.test(ankiRs));

const vocabTs = read("src/lib/vocab.ts");
check("vocab.ts 暴露 vocabLookup", /export function vocabLookup|export const vocabLookup|vocabLookup\s*=/.test(vocabTs));
check("vocab.ts 暴露 vocabAddWord", /export function vocabAddWord|export const vocabAddWord|vocabAddWord\s*=/.test(vocabTs));

const controller = read("src/app/controller.ts");
check("controller 接入划词翻译纯函数", controller.includes('from "../lib/selectionTranslate"') || controller.includes("selectionTranslate"));
check("controller 有 aiTranslateSelection", /export async function aiTranslateSelection/.test(controller));
check("controller 的划词翻译复用 bridge.aiChat", (() => {
  const idx = controller.indexOf("export async function aiTranslateSelection");
  return idx >= 0 && controller.slice(idx, idx + 2200).includes("bridge.aiChat(");
})());
check("debug 钩子暴露 translateSelection 与 lookup/addWord", (() => {
  return (
    controller.includes("translateSelection: aiTranslateSelection") &&
    /lookup: \(word\) => vocab\.vocabLookup\(word\)/.test(controller) &&
    /addWord: \(word, ipa, meaning\) => vocab\.vocabAddWord\(word, ipa, meaning\)/.test(controller)
  );
})());

const dialog = read("src/components/ReaderDialog.tsx");
check("阅读收件箱挂载划词浮层", dialog.includes("kn-selection-pop") && dialog.includes("createPortal"));
check("浮层含本地词典区", dialog.includes("kn-selection-dict") && dialog.includes("本地词典"));
check("浮层含 AI 译文区", dialog.includes("kn-selection-ai") && dialog.includes('aria-label="译文"'));
check("浮层含重试、复制、加入生词本按钮", dialog.includes("重试划词翻译") && dialog.includes("复制译文") && dialog.includes("加入生词本"));
check("Esc 先关划词浮层再关阅读收件箱", (() => {
  const idx = dialog.indexOf('if (event.key !== "Escape") return;');
  const slice = dialog.slice(idx, idx + 700);
  return slice.includes("selectionPopRef.current") && slice.indexOf("closeSelectionPop()") < slice.indexOf("closeReaderDialog()");
})());
check("换文章时清空划词浮层", (() => {
  const idx = dialog.indexOf("bilingualSeq.current += 1;");
  return idx >= 0 && dialog.slice(idx, idx + 400).includes("setSelectionPop(null)");
})());
check("划词翻译走 aiTranslateSelection 且带目标语言", dialog.includes("aiTranslateSelection(") && dialog.includes("selectionTarget("));
check("加入生词本走 vocabAddWord 并在成功后提示", dialog.includes("vocabAddWord(") && dialog.includes("vocabSaveMessage("));
check("浮层未使用 window.alert 阻断交互", !/window\.(alert|confirm|prompt)\s*\(/.test(dialog));

const css = read("src/styles/reader.css");
check("浮层样式存在且层级高于收件箱", (() => {
  const idx = css.indexOf(".kn-selection-pop {");
  return idx >= 0 && /z-index:\s*1(1[0-9])/.test(css.slice(idx, idx + 260)) && /position:\s*fixed/.test(css.slice(idx, idx + 260));
})());

if (failed) {
  console.log(`\n划词翻译与离线词典自检：${passed} 通过，${failed} 失败`);
  process.exit(1);
}
console.log(`划词翻译与离线词典自检：${passed}/${passed} 通过`);
