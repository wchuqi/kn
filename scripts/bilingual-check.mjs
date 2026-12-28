// 双语对照阅读（PLAN §121）自检：纯函数（段落切分 / 外文判定 / 批量翻译 / 译文解析 / Markdown 合成 / 缓存）+ 前后端接线。
// 用法：node scripts/bilingual-check.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ARTICLE_BATCH_SIZE,
  BILINGUAL_CACHE_PREFIX,
  bilingualCacheKey,
  bilingualProgressLabel,
  buildBilingualMessages,
  composeBilingualMarkdown,
  extractTranslatableBlocks,
  isNonChineseText,
  isPredominantlyForeignArticle,
  loadBilingualCache,
  parseTranslationResponse,
  saveBilingualCache,
  stripMarkdownToPlain,
  translateArticleBatches,
} from "../src/lib/bilingual.ts";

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

const EN_PARA =
  "Large language models are changing how knowledge workers read, write, and organize their notes every day.";
const ZH_PARA = "大语言模型正在改变知识工作者每天阅读、写作和整理笔记的方式，这是一段中文正文。";

/* ── 外文判定 ── */
check("英文段落判定为需要翻译", isNonChineseText(EN_PARA));
check("中文段落不翻译", !isNonChineseText(ZH_PARA));
check("纯 URL 行不翻译", !isNonChineseText("https://example.com/a/very/long/path"));
check("纯数字与符号行不翻译", !isNonChineseText("12345 --- 67890"));
check("过短文本不翻译", !isNonChineseText("Hello"));
check("日文假名判定为需要翻译", isNonChineseText("これは日本語の文章です。"));
check("中英混排但中文为主不翻译", !isNonChineseText("这是一段中文说明，里面夹了一个 API 名字和几个 English words 而已。"));
check("英文长文整体判定为外文", isPredominantlyForeignArticle(`# Title\n\n${EN_PARA}\n\n${EN_PARA}`, "Title", "markdown"));
check("中文长文整体判定为中文", !isPredominantlyForeignArticle(`# 标题\n\n${ZH_PARA}\n\n${ZH_PARA}`, "标题", "markdown"));
check(
  "中文长文夹一句英文引用不误判为外文",
  !isPredominantlyForeignArticle(
    `# 中文周刊\n\n${ZH_PARA}\n\n${ZH_PARA}\n\n> ${EN_PARA}\n\n${ZH_PARA}`,
    "中文周刊",
    "markdown",
  ),
);

/* ── Markdown 纯文本 ── */
eq(
  "stripMarkdownToPlain 去掉标题 / 列表 / 引用 / 强调 / 链接 / 图片",
  stripMarkdownToPlain("## Hello **world**\n\n- [link](https://x.test) and ![img](a.png)\n\n> quoted `code`"),
  "Hello world\nlink and \nquoted code",
);

/* ── 段落切分 ── */
const MD = [
  "# A Heading For Translation",
  "",
  EN_PARA,
  "",
  "```js",
  "const english = 'code blocks are never translated';",
  "```",
  "",
  "| Col A | Col B |",
  "| --- | --- |",
  "| english cell | another cell |",
  "",
  "![cover](assets/cover.png)",
  "",
  "- A list item that is written in English",
  "",
  "> A quoted sentence in English for translation",
  "",
  "---",
  "",
  ZH_PARA,
].join("\n");
const extracted = extractTranslatableBlocks(MD, "markdown");
eq(
  "切分：标题 / 段落 / 列表 / 引用可翻译，代码 / 表格 / 图片 / 分隔线 / 中文跳过",
  extracted.translatableTexts,
  [
    "A Heading For Translation",
    EN_PARA,
    "A list item that is written in English",
    "A quoted sentence in English for translation",
  ],
);
check(
  "切分：blockToTextIdx 与 blocks 一一对应",
  extracted.blockToTextIdx.length === extracted.blocks.length &&
    extracted.blockToTextIdx.filter((idx) => idx !== null).length === extracted.translatableTexts.length,
);
check(
  "切分：代码块原文保留且标记不可翻译",
  extracted.blocks.some(
    (blk) => blk.kind === "code" && blk.rawHtml.includes("code blocks are never translated") && !blk.translatable,
  ),
);
check(
  "切分：表格与图片不可翻译",
  extracted.blocks.some((blk) => blk.rawHtml.includes("| Col A | Col B |") && !blk.translatable) &&
    extracted.blocks.some((blk) => blk.rawHtml.includes("![cover]") && !blk.translatable),
);
check("切分：空文本返回空结果", extractTranslatableBlocks("   ", "markdown").blocks.length === 0);

/* ── 批量翻译调度 ── */
check("批量大小与 Sip 一致为 48", ARTICLE_BATCH_SIZE === 48);
const many = Array.from({ length: 50 }, (_, i) => `English paragraph number ${i} with enough words.`);
const batches = [];
let applied = 0;
const count = await translateArticleBatches(
  many,
  async (batch) => {
    batches.push(batch.length);
    return { translations: batch.map((text) => `译文：${text}`) };
  },
  () => true,
  (next) => {
    applied += Object.keys(next).length;
  },
);
eq("50 段拆成 48 + 2 两批", batches, [48, 2]);
check("批量翻译累计 50 段并逐批交付", count === 50 && applied === 50);
let cancelledBatches = 0;
const cancelled = await translateArticleBatches(
  many,
  async (batch) => {
    cancelledBatches += 1;
    return { translations: batch.map(() => "译文") };
  },
  () => false,
  () => undefined,
);
check("isCurrent 为假时不再发起下一批", cancelled === 0 && cancelledBatches === 0);
let partialApplied = 0;
const partial = await translateArticleBatches(
  ["First English paragraph here.", "Second English paragraph here."],
  async () => ({ translations: ["第一段译文", null] }),
  () => true,
  (next) => {
    partialApplied += Object.keys(next).length;
  },
);
check("空译文跳过，只交付有效译文", partial === 1 && partialApplied === 1);

/* ── 译文 JSON 解析 ── */
eq("解析标准对象", parseTranslationResponse('{"translations": ["第一句。", "第二句。"]}', 2), ["第一句。", "第二句。"]);
eq(
  "解析 ```json 围栏",
  parseTranslationResponse('```json\n{"translations": ["甲", "乙"]}\n```', 2),
  ["甲", "乙"],
);
eq(
  "解析前后带说明文字的对象",
  parseTranslationResponse('好的，结果如下：\n{"translations": ["甲", "乙"]}\n希望有帮助。', 2),
  ["甲", "乙"],
);
eq("解析裸数组", parseTranslationResponse('["甲", "乙"]', 2), ["甲", "乙"]);
check("长度不一致返回 null", parseTranslationResponse('{"translations": ["只有一条"]}', 2) === null);
check("非 JSON 返回 null", parseTranslationResponse("not json at all", 2) === null);
eq("期望 0 条直接返回空数组", parseTranslationResponse("", 0), []);
eq("非字符串项归为空串", parseTranslationResponse('{"translations": ["甲", 2]}', 2), ["甲", ""]);

/* ── 提示词 ── */
const prompt = buildBilingualMessages("A Title", "Jane Doe", ["First English paragraph.", "Second one."]);
check(
  "提示词要求 1:1 JSON 对象且带上下文",
  prompt.system.includes('{"translations": ["中文1", "中文2", ...]}') &&
    prompt.system.includes("1:1") &&
    prompt.user.includes("上下文参考：作者 Jane Doe · 标题「A Title」") &&
    prompt.user.includes("请逐项翻译以下 2 条内容") &&
    prompt.user.includes('"i": 0') &&
    prompt.user.includes('"text": "First English paragraph."'),
);
const promptNoCtx = buildBilingualMessages("", "", ["Only one."]);
check("无作者标题时不带上下文行", !promptNoCtx.user.includes("上下文参考") && promptNoCtx.user.includes("1 条内容"));

/* ── Markdown 合成 ── */
const translations = {
  "A Heading For Translation": "需要翻译的标题",
  [EN_PARA]: "大语言模型正在改变知识工作者每天阅读、写作和整理笔记的方式。",
  "A list item that is written in English": "一条用英文写的列表项",
  "A quoted sentence in English for translation": "一句需要翻译的英文引用",
};
eq("原文模式原样返回", composeBilingualMarkdown(MD, translations, "orig"), MD);
const bilingual = composeBilingualMarkdown(MD, translations, "bilingual");
check(
  "双语模式保留原文并在段后追加引用块译文",
  bilingual.includes(EN_PARA) &&
    bilingual.includes("> 大语言模型正在改变知识工作者每天阅读、写作和整理笔记的方式。") &&
    bilingual.includes("> 需要翻译的标题") &&
    bilingual.includes("> 一条用英文写的列表项") &&
    bilingual.includes("> 一句需要翻译的英文引用"),
);
check(
  "双语模式保留代码块 / 表格 / 图片 / 中文段",
  bilingual.includes("code blocks are never translated") &&
    bilingual.includes("| Col A | Col B |") &&
    bilingual.includes("![cover](assets/cover.png)") &&
    bilingual.includes(ZH_PARA),
);
const zhOnly = composeBilingualMarkdown(MD, translations, "zh");
check(
  "仅译文模式用译文替换可翻译段并保留不可翻译块",
  zhOnly.includes("需要翻译的标题") &&
    zhOnly.includes("大语言模型正在改变知识工作者每天阅读、写作和整理笔记的方式。") &&
    !zhOnly.includes(EN_PARA) &&
    !zhOnly.includes("A list item that is written in English") &&
    zhOnly.includes("code blocks are never translated") &&
    zhOnly.includes("| Col A | Col B |") &&
    zhOnly.includes(ZH_PARA),
);
const partialZh = composeBilingualMarkdown(MD, { [EN_PARA]: "只有这一段有译文" }, "zh");
check(
  "仅译文模式缺译文的段落保留原文",
  partialZh.includes("只有这一段有译文") &&
    partialZh.includes("# A Heading For Translation") &&
    partialZh.includes("A list item that is written in English"),
);
const sameZh = composeBilingualMarkdown("A paragraph in English for echo test.", { "A paragraph in English for echo test.": "A paragraph in English for echo test." }, "bilingual");
check("译文与原文相同不重复追加引用块", sameZh === "A paragraph in English for echo test.");

/* ── 缓存 ── */
const keyA = bilingualCacheKey("https://example.com/a", MD);
const keyB = bilingualCacheKey("https://example.com/a", `${MD}\nmore`);
const keyC = bilingualCacheKey("https://example.com/b", MD);
check(
  "缓存键带前缀，随 URL 与正文变化",
  keyA.startsWith(BILINGUAL_CACHE_PREFIX) && keyA !== keyB && keyA !== keyC && keyA === bilingualCacheKey("https://example.com/a", MD),
);
const memoryStore = new Map();
globalThis.localStorage = {
  getItem: (key) => (memoryStore.has(key) ? memoryStore.get(key) : null),
  setItem: (key, value) => memoryStore.set(key, String(value)),
  removeItem: (key) => memoryStore.delete(key),
  clear: () => memoryStore.clear(),
  key: () => null,
  length: 0,
};
saveBilingualCache(keyA, { [EN_PARA]: "缓存译文" });
eq("缓存写入后可读回", loadBilingualCache(keyA), { [EN_PARA]: "缓存译文" });
check("不存在的缓存键返回空对象", JSON.stringify(loadBilingualCache("kn.bilingual.v1:missing")) === "{}");
memoryStore.set(keyA, "not json");
eq("损坏缓存返回空对象", loadBilingualCache(keyA), {});
delete globalThis.localStorage;
eq("无 localStorage 环境返回空对象", loadBilingualCache(keyA), {});
check("进度文案", bilingualProgressLabel(3, 10) === "正在翻译双语对照 3/10…");

/* ── 源码接线 ── */
const dialog = read("src/components/ReaderDialog.tsx");
const controller = read("src/app/controller.ts");
const css = read("src/styles/reader.css");
const lib = read("src/lib/bilingual.ts");
check(
  "对话框接入双语纯函数与段落翻译",
  dialog.includes("aiTranslateParagraphs") &&
    dialog.includes("composeBilingualMarkdown") &&
    dialog.includes("isPredominantlyForeignArticle") &&
    dialog.includes("translateArticleBatches") &&
    dialog.includes("bilingualCacheKey") &&
    dialog.includes("loadBilingualCache") &&
    dialog.includes("saveBilingualCache") &&
    dialog.includes("bilingualProgressLabel"),
);
check(
  "对话框有原文 / 双语 / 仅译文三态与重新翻译 / 重试",
  dialog.includes('aria-label="原文"') &&
    dialog.includes('aria-label="双语"') &&
    dialog.includes('aria-label="仅译文"') &&
    dialog.includes('aria-label="重新翻译"') &&
    dialog.includes('aria-label="重试翻译"') &&
    dialog.includes("aria-pressed={bilingualMode ==="),
);
check(
  "对话框只对外文文章显示双语栏，预览用合成后的 Markdown",
  dialog.includes("foreignArticle &&") &&
    dialog.includes("markdown={displayMarkdown}") &&
    dialog.includes("bilingualProgressLabel(bilingualProgress?.done ?? 0, bilingualProgress?.total ?? 0)"),
);
check(
  "控制器 aiTranslateParagraphs 复用写作模型并校验配置",
  controller.includes("export async function aiTranslateParagraphs") &&
    controller.includes("buildBilingualMessages") &&
    controller.includes("parseTranslationResponse") &&
    controller.includes("先到「AI 设置」里填写作模型的接口地址") &&
    controller.includes("先到「AI 设置」里填写作模型") &&
    controller.includes("模型没有按条返回译文，请重试或换一个写作模型") &&
    controller.includes("translate: aiTranslateParagraphs"),
);
check(
  "样式有双语栏、进度、错误与译文引用块",
  css.includes(".kn-reader-bilingual") &&
    css.includes(".kn-reader-bilingual-btn.is-active") &&
    css.includes(".kn-reader-bilingual-status") &&
    css.includes(".kn-reader-bilingual-error") &&
    css.includes(".kn-reader-preview-body .kn-mem-doc .milkdown .ProseMirror blockquote"),
);
check(
  "纯函数文件标注 Sip 出处",
  lib.includes("Sip `src/utils/bilingual.ts`") && lib.includes("walk_translation.rs"),
);
const sipDoc = read("third_party/sip/README.md");
check(
  "third_party/sip/README.md 记录双语移植出处",
  sipDoc.includes("src/lib/bilingual.ts") && sipDoc.includes("src/utils/bilingual.ts"),
);
const readme = read("README.md");
check("README 记录双语对照行为与验收脚本", readme.includes("双语对照") && readme.includes("bilingual-check.mjs") && readme.includes("bilingual-accept.mjs"));
const plan = read("PLAN.md");
check("PLAN 记录 §121 双语对照", plan.includes("§121") && plan.includes("双语对照"));
const roadmap = read("Sip-调研与移植.md");
check("Sip 调研文档更新双语对照状态", roadmap.includes("双语对照") && roadmap.includes("bilingual.ts"));

console.log(`\nbilingual-check：通过 ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);
