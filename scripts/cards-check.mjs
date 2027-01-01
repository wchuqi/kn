#!/usr/bin/env node
/**
 * 纯函数与接线自检：知识卡片（PLAN §145）。
 *
 * 直接 import src/lib/knowledgeCards.ts：
 * - 幻灯片 JSON 容错解析（Sip card_ai.rs:354-520 的规则）：纯数组 / {slides,cards,items,data,deck,pages} / 代码围栏 /
 *   <think> 思考段 / 字段别名 / 缺省 kind / 不足 2 张不算卡片 / 超过 40 张截断。
 * - 五比例尺寸与 Sip cards.rs:53-61 一致；CJK 与拉丁间距（cards.rs:77-114）；页脚品牌规则（cards.rs:124-130）。
 * - 静态 SVG：viewBox / data-ratio / data-theme / data-kind / data-page 属性、文字转义、换行与省略、
 *   页脚品牌、五种比例都能渲染、整套逐页文件。
 * - 文件名清洗与相对路径、伴随笔记 Markdown（frontmatter tags: [知识卡片, 卡片]）。
 * - 接线：AiPanel 识别卡片并挂 KnowledgeCardsCard 与「知识卡片」快捷按钮；bridge 有 writeBinaryFile；
 *   controller 暴露 exportCardDeck / exportCardSlide / parseReplyCards 与 window.__kn.cards；
 *   ai.css 有 kn-cards 样式；README / PLAN §145 / Sip 路线图 / third_party 记忆。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CARD_BRAND_DEFAULT,
  CARD_DIR,
  CARD_DEFAULT_RATIO,
  CARD_DEFAULT_TITLE,
  CARD_MAX_SLIDES,
  CARD_PROMPT,
  CARD_PROMPTS,
  CARD_RATIOS,
  CARD_THEMES,
  CARD_TAG,
  buildCardSvg,
  buildDeckSvgs,
  cardDeckDirName,
  cardDeckMarkdown,
  cardDeckRelDir,
  cardDimensions,
  cardFooterBrand,
  cardNoteRelPath,
  cardRatioInfo,
  cardSlideFileName,
  cardSlideRelPath,
  cardTheme,
  formatCjkTypography,
  isCardDeckPending,
  normalizedCardRatio,
  parseCardDeck,
  sanitizeCardFilePart,
  textWidthUnits,
  wrapCardText,
} from "../src/lib/knowledgeCards.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

let passed = 0;
let failed = 0;
function check(name, ok, detail = "") {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
}

const DECK_JSON = {
  title: "深度工作",
  slides: [
    { kind: "cover", kicker: "深度拆解", title: "深度工作的四步法", subtitle: "把注意力当资源管理", bullets: ["先定意图", "再造环境"] },
    { heading: "排除干扰", subtitle: "注意力是稀缺品", bullets: ["关闭通知", "批量处理邮件"], quote: "专注是一种可以训练的能力", timestamp: "12:30" },
    { title: "带走三点", bullets: ["固定时段", "留白休息", "记录复盘"], quote: "慢即是快" },
  ],
};

/* ── 1. 解析 ── */
{
  const deck = parseCardDeck(`<think>想一想</think>好的，卡片如下：\n\`\`\`json\n${JSON.stringify(DECK_JSON)}\n\`\`\`\n祝你顺利`);
  check("解析：容忍 <think>、```json 围栏与前后说明文字", Boolean(deck) && deck.title === "深度工作" && deck.slides.length === 3);
  check("解析：kind 缺省——第 1 张 cover、中间 point、末张（≥3）summary", deck?.slides[0].kind === "cover" && deck?.slides[1].kind === "point" && deck?.slides[2].kind === "summary", JSON.stringify(deck?.slides.map((s) => s.kind)));
  check("解析：heading 别名当 title、subTitle/desc 当 subtitle", deck?.slides[1].title === "排除干扰" && deck?.slides[1].subtitle === "注意力是稀缺品");
  check("解析：覆盖 kind=cover 显式字段，保留 kicker/bullets/quote/timestamp", deck?.slides[0].kicker === "深度拆解" && deck?.slides[0].bullets.length === 2 && deck?.slides[1].quote === "专注是一种可以训练的能力" && deck?.slides[1].timestamp === "12:30");

  const wrapped = parseCardDeck(JSON.stringify({ cards: [{ title: "A", points: "- 一\n- 二" }, { title: "B", items: ["三", "四"] }] }));
  check("解析：{cards:[…]} 包装与字符串 / 字符串数组要点都支持", Boolean(wrapped) && wrapped.slides.length === 2 && wrapped.slides[0].bullets.length === 2 && wrapped.slides[1].bullets.length === 2 && wrapped.title === "A", JSON.stringify(wrapped?.slides[0].bullets));

  const bare = parseCardDeck(`前言 ${JSON.stringify([{ title: "第一张" }, { title: "第二张" }, { title: "第三张" }])} 后记`);
  check("解析：纯 JSON 数组夹在说明文字中也能取到；无顶层 title 时套标题取首张标题", Boolean(bare) && bare.title === "第一张" && bare.slides.length === 3 && bare.slides[1].kind === "point" && bare.slides[2].kind === "summary");

  const single = parseCardDeck(JSON.stringify({ title: "只有一张", slides: [{ title: "唯一" }] }));
  check("解析：少于 2 张卡片不算卡片（返回 null，交还普通文本渲染）", single === null);
  check("解析：普通 Markdown 文本与代码不是卡片", parseCardDeck("# 标题\n\n一段话。") === null && parseCardDeck("```js\nconst a = {}\n```") === null && parseCardDeck("") === null);
  check("解析：坏 JSON 跳过、继续找下一段候选", parseCardDeck(`先 {坏的} 再 ${JSON.stringify([{ title: "甲" }, { title: "乙" }])}`)?.slides.length === 2);

  const many = parseCardDeck(JSON.stringify({ title: "太多了", slides: Array.from({ length: 50 }, (_, i) => ({ title: `第${i + 1}张`, bullets: [`要点${i + 1}`] })) }));
  check("解析：超过 40 张截断到 CARD_MAX_SLIDES=40", many?.slides.length === CARD_MAX_SLIDES, `${many?.slides.length}`);
  check("解析：空对象/无 title 无 bullets 的条目被丢弃", parseCardDeck(JSON.stringify({ title: "x", slides: [{ title: "甲" }, {}, { bullets: ["只有要点"] }] }))?.slides.length === 2);

  const fencedNoJson = parseCardDeck("```\n" + JSON.stringify([{ title: "甲" }, { title: "乙" }]) + "\n```");
  check("解析：无语言标记的 ``` 围栏同样能取到数组", Boolean(fencedNoJson) && fencedNoJson.slides.length === 2);

  check("流式：半截 JSON 判定为「整理中」", isCardDeckPending('{"title":"x","slides":[{"kicker":"a","title":"半') === true && isCardDeckPending('```json\n[{"title":"a"') === true);
  check("流式：普通回答或完整围栏不误判为整理中", isCardDeckPending("正常的文字回答。") === false && isCardDeckPending("") === false && isCardDeckPending("```mindmap\n# 中心") === false);
  check("提示词：CARD_PROMPT 要求 JSON 对象 + title/slides、cover/summary、3:4，并挂在 CARD_PROMPTS 上", CARD_PROMPTS.length === 1 && CARD_PROMPTS[0].label === "知识卡片" && CARD_PROMPT.includes("\"slides\"") && CARD_PROMPT.includes("3:4") && CARD_PROMPT.includes("cover") && CARD_PROMPT.includes("summary"));
}

/* ── 2. 比例、主题、排版 ── */
{
  const dims = CARD_RATIOS.map((r) => `${r.id}:${r.width}x${r.height}`);
  check("五比例尺寸与 Sip cards.rs:53-61 一致", dims.join(" ") === "3:4:1080x1440 4:5:1080x1350 1:1:1080x1080 16:9:1600x900 9:16:1080x1920", dims.join(" "));
  check("未知或缺省比例落回 3:4", normalizedCardRatio(undefined) === "3:4" && normalizedCardRatio("2:1") === "3:4" && normalizedCardRatio(" 16:9 ") === "16:9" && CARD_DEFAULT_RATIO === "3:4");
  check("cardRatioInfo / cardDimensions / cardTheme 兜底", cardRatioInfo("9:16").height === 1920 && cardDimensions("1:1").width === 1080 && cardTheme("nope").id === CARD_THEMES[0].id && CARD_THEMES.length === 3);
  check("主题：三套纸色（宣纸 / 墨玉 / 青岚）且浅深各有一套", CARD_THEMES.map((t) => t.label).join("/") === "宣纸/墨玉/青岚" && CARD_THEMES.find((t) => t.id === "ink")?.paper === "#14171C");

  check("CJK 与拉丁间距：提速26倍 → 提速 26 倍、OpenAI颠覆 → OpenAI 颠覆、保留 GPT-6.3", formatCjkTypography("提速26倍，OpenAI颠覆 GPT-6.3") === "提速 26 倍，OpenAI 颠覆 GPT-6.3", formatCjkTypography("提速26倍，OpenAI颠覆 GPT-6.3"));
  check("CJK 与拉丁间距：全角标点旁不留空格、连续空格合并", formatCjkTypography("结论 ： 这 样 。") === "结论：这 样。" && formatCjkTypography("a   b") === "a b", formatCjkTypography("结论 ： 这 样 。"));
  check("CJK 与拉丁间距：空串与纯空白返回空串", formatCjkTypography("") === "" && formatCjkTypography("   ") === "");

  check("页脚品牌：hidden → 空；custom → 自定义；auto → 套标题（Sip resolve_footer_brand 规则）", cardFooterBrand("深度工作", "hidden", "") === "" && cardFooterBrand("深度工作", "custom", "KN 知识") === "KN 知识" && cardFooterBrand("深度工作", "auto", "") === "深度工作" && cardFooterBrand("深度工作", CARD_BRAND_DEFAULT, "") === "深度工作");
  check("页脚品牌：custom 为空时回退为空串，超长截 28 字", cardFooterBrand("深度工作", "custom", "") === "" && [...cardFooterBrand("深度工作", "auto", "")].length <= 28);

  check("textWidthUnits：CJK 全角 1、空格 0.3、拉丁按半宽", Math.abs(textWidthUnits("中") - 1) < 1e-9 && Math.abs(textWidthUnits(" ") - 0.3) < 1e-9 && textWidthUnits("ab") > 0 && textWidthUnits("ab") < 1.4);
  const wrapped = wrapCardText("这是一段很长的中文文本用于检验换行与省略号的逻辑是否正确，并且包含 English words and numbers 123456。", 12, 2);
  check("wrapCardText：多行、每行不超宽、超出 maxLines 时末行加「…」", wrapped.length === 2 && wrapped.every((l) => textWidthUnits(l) <= 12.5) && wrapped[1].endsWith("…"), JSON.stringify(wrapped));
  const punct = wrapCardText("结论是「好」，对吧。", 4, 9);
  check("wrapCardText：行首不留闭标点（「，」「。」随上一行）", punct.every((l) => !/^[，。！？；：、）」』》】]/.test(l)) && punct.some((l) => l.includes("，")), JSON.stringify(punct));
  check("wrapCardText：空文本返回空数组", wrapCardText("   ", 10).length === 0);
}

/* ── 3. SVG ── */
{
  const deck = parseCardDeck(JSON.stringify(DECK_JSON));
  const cover = buildCardSvg(deck, 0, { ratio: "3:4", theme: "washi" });
  check("SVG 封面：1080×1440、viewBox、data-kind=cover、data-page=1/total=3、data-ratio/theme", cover.width === 1080 && cover.height === 1440 && cover.svg.includes('viewBox="0 0 1080 1440"') && cover.svg.includes('data-kind="cover"') && cover.svg.includes('data-page="1"') && cover.svg.includes('data-total="3"') && cover.svg.includes('data-ratio="3:4"') && cover.svg.includes('data-theme="washi"'));
  check("SVG：角色 img + aria-label + <title> 带页码", cover.svg.includes('role="img"') && cover.svg.includes("第 1 张") && cover.svg.includes("<title>深度工作的四步法 · 01 / 03</title>"));
  check("SVG：卡片文字都在（眉标、标题、副标题、要点、页脚品牌、页码）", cover.svg.includes("深度拆解") && cover.svg.includes("深度工作的四步法") && cover.svg.includes("把注意力当资源管理") && cover.svg.includes("先定意图") && cover.svg.includes("深度工作") && cover.svg.includes("01"));
  const mid = buildCardSvg(deck, 1, { ratio: "16:9", theme: "ink" });
  check("SVG 要点页（16:9 / 墨玉）：1600×900、金句、时间戳、编号圆点", mid.width === 1600 && mid.height === 900 && mid.svg.includes('data-kind="point"') && mid.svg.includes("专注是一种可以训练的能力") && mid.svg.includes("12:30") && mid.svg.includes(">1<") && mid.svg.includes('data-theme="ink"') && mid.svg.includes("#14171C"));
  const last = buildCardSvg(deck, 2, { ratio: "9:16", theme: "moss" });
  check("SVG 总结页（9:16 / 青岚）：1080×1920、data-kind=summary、三条要点", last.width === 1080 && last.height === 1920 && last.svg.includes('data-kind="summary"') && last.svg.includes("固定时段") && last.svg.includes("记录复盘") && last.height === 1920);
  const square = buildCardSvg(deck, 0, { ratio: "1:1" });
  const vertical = buildCardSvg(deck, 0, { ratio: "4:5" });
  check("SVG 1:1 与 4:5 尺寸正确", square.width === 1080 && square.height === 1080 && vertical.width === 1080 && vertical.height === 1350 && square.svg.includes('width="1080" height="1080"'));

  const page = buildCardSvg(deck, 99, {});
  check("SVG：越界页码钳制到最后一页", page.page === 2 && page.svg.includes('data-page="3"'));
  const escaped = buildCardSvg({ title: "标题<&>\"'", slides: [{ kind: "cover", kicker: "k", title: `A & B <tag> "引" '单'`, subtitle: "", bullets: ["1 < 2"], quote: "", timestamp: "" }, { kind: "summary", kicker: "", title: "第二", subtitle: "", bullets: [], quote: "", timestamp: "" }] }, 0);
  check("SVG：文字与属性都做 XML 转义（&amp; &lt; &gt; &quot; &apos;）", escaped.svg.includes("A &amp; B &lt;tag&gt; &quot;引&quot; &apos;单&apos;") && escaped.svg.includes("1 &lt; 2") && !escaped.svg.includes("<tag>"));

  const long = buildCardSvg(deck, 1, { ratio: "1:1", theme: "ink", brandMode: "hidden" });
  check("SVG：brandMode=hidden 时页脚不画套标题品牌", !long.svg.includes(">深度工作<"));
  const custom = buildCardSvg(deck, 1, { ratio: "1:1", brandMode: "custom", brandText: "KN 制作" });
  check("SVG：brandMode=custom 时页脚画自定义品牌", custom.svg.includes(">KN 制作<") && !custom.svg.includes(">深度工作<"));

  const svgs = buildDeckSvgs(deck, { ratio: "16:9", theme: "washi" });
  check("buildDeckSvgs：整套三页，文件名 01-…png 含页序与标题", svgs.length === 3 && svgs.map((s) => s.fileName).join("|") === "01-深度工作的四步法.png|02-排除干扰.png|03-带走三点.png", svgs.map((s) => s.fileName).join("|"));
  check("SVG 不引用外部资源（无 http(s) 链接、<script>、foreignObject、<image>）", !/href\s*=\s*"https?:/i.test(cover.svg) && !/<script/i.test(cover.svg) && !/foreignObject/i.test(cover.svg) && !/<image/i.test(cover.svg) && !/url\(http/i.test(cover.svg));

  const shape = parseCardDeck(JSON.stringify({ title: "形状", slides: [{ title: "无要点无副标题无金句" }, { title: "第二", subtitle: "只有副标题" }, { title: "第三", bullets: Array.from({ length: 9 }, (_, i) => `这是一条非常非常长的要点文本用来把要点区域撑满以便验证自动缩小字号以及截断省略号的逻辑 ${i + 1}`) }] }));
  const blocked = buildDeckSvgs(shape, { ratio: "3:4" });
  check("极端内容（无要点 / 超长九条要点）仍能出三张合法 SVG", blocked.length === 3 && blocked.every((s) => s.svg.startsWith("<svg") && s.svg.endsWith("</svg>")));
  const tooLong = parseCardDeck(JSON.stringify({ title: "极端", slides: [{ title: "这是一段特别特别长的标题文本用于检验标题最多两行且不会溢出画布边界的情况，继续加长加长加长加长加长", bullets: ["要点一"] }, { title: "第二", bullets: ["要点二"] }] }));
  const tight = buildCardSvg(tooLong, 0, { ratio: "4:5" });
  check("超长标题被换行或截断（不出现单行 60+ 字的标题行）", !tight.svg.includes(">这是一段特别特别长的标题文本用于检验标题最多两行且不会溢出画布边界的情况，继续加长加长加长加长加长<"));
}

/* ── 4. 文件名、路径、伴随笔记 ── */
{
  check("sanitizeCardFilePart：去掉 Windows 非法字符与控制字符、合并空白、去尾点", sanitizeCardFilePart('a/b\\c:d*e?f"g<h>i|j\u0001k') === "a b c d e f g h i j k" && sanitizeCardFilePart("  ...  ") === CARD_DEFAULT_TITLE);
  check("sanitizeCardFilePart：截断到 maxLength 且去尾点/空格", [...sanitizeCardFilePart("长".repeat(60), "x", 10)].length === 10 && sanitizeCardFilePart("名称...", "x", 20) === "名称");
  check("cardDeckDirName / 相对目录 / 伴随笔记名", cardDeckDirName("深度工作") === "深度工作" && cardDeckRelDir("深度工作") === `${CARD_DIR}/深度工作` && cardNoteRelPath("深度工作") === `${CARD_DIR}/深度工作/深度工作.md` && `x/${cardDeckRelDir("a/b")}`.includes(`${CARD_DIR}/a b`));
  check("cardSlideFileName：页序补零 + 清洗标题 + .png", cardSlideFileName(0, "深度工作的四步法") === "01-深度工作的四步法.png" && cardSlideFileName(9, "a/b") === "10-a b.png" && cardSlideRelPath("深度工作", 1, "排除干扰") === `${CARD_DIR}/深度工作/02-排除干扰.png`);

  const deck = parseCardDeck(JSON.stringify(DECK_JSON));
  const files = ["01-深度工作的四步法.png", "02-排除干扰.png", "03-带走三点.png"];
  const md = cardDeckMarkdown(deck, files, { ratio: "16:9", theme: "washi" });
  check("伴随笔记：frontmatter 带 title / tags: [知识卡片, 卡片] / ratio / theme", md.startsWith("---\ntitle: 深度工作\ntags: [知识卡片, 卡片]\nratio: \"16:9\"\ntheme: 宣纸\n---\n") && md.includes(CARD_TAG));
  check("伴随笔记：每页一个二级标题、要点为列表、金句为引用、嵌入对应 PNG", md.includes("## 01 · 深度工作的四步法") && md.includes("- 先定意图") && md.includes("> 专注是一种可以训练的能力") && md.includes("![](02-排除干扰.png)") && md.includes("![](03-带走三点.png)"));
}

/* ── 5. 接线与文档 ── */
{
  const panel = read("src/components/AiPanel.tsx");
  check("AiPanel：引入 parseCardDeck / isCardDeckPending / CARD_PROMPTS 与 KnowledgeCardsCard", panel.includes('from "../lib/knowledgeCards"') && panel.includes('import { KnowledgeCardsCard } from "./KnowledgeCardsCard"'));
  check("AiPanel：renderReplyBody 先识别卡片组，再做图形 Artifact 分段", panel.indexOf("const deck = parseCardDeck(text)") >= 0 && panel.indexOf("const deck = parseCardDeck(text)") < panel.indexOf("splitArtifactSegments(text, streaming)"));
  check("AiPanel：流式未闭合时显示「正在整理知识卡片…」", panel.includes("正在整理知识卡片") && panel.includes("isCardDeckPending(text)"));
  check("AiPanel：空对话有「知识卡片」快捷区，按钮点 runText(item.ask)", panel.includes('aria-label="知识卡片"') && panel.includes("CARD_PROMPTS.map") && panel.includes("kn-ai-card-chip") && panel.includes("runText(item.ask)"));
  check("AiPanel：卡片组渲染在 <KnowledgeCardsCard deck={deck} />", panel.includes("<KnowledgeCardsCard deck={deck} />"));

  const card = read("src/components/KnowledgeCardsCard.tsx");
  check("卡片组件：五比例按钮、三主题按钮、上一张/下一张、导出本页/全部", card.includes("CARD_RATIOS.map") && card.includes("CARD_THEMES.map") && card.includes('aria-label="上一张"') && card.includes('aria-label="下一张"') && card.includes('aria-label="导出本页 PNG"') && card.includes('aria-label="导出全部 PNG"'));
  check("卡片组件：灯箱预览（点击放大、Esc 关闭、左右键翻页）", card.includes("kn-cards-lightbox") && card.includes('aria-label="关闭大图"') && card.includes('event.key === "Escape"') && card.includes('event.key === "ArrowLeft"'));
  check("卡片组件：导出走 controller 的 exportCardDeck / exportCardSlide 并带比例与主题", card.includes("exportCardDeck(deck, { ratio, theme })") && card.includes("exportCardSlide(deck, safePage, { ratio, theme })"));

  const raster = read("src/lib/cardRaster.ts");
  check("光栅化：离屏 canvas + toBlob image/png，输出 PNG 字节", raster.includes("document.createElement(\"canvas\")") && raster.includes("canvas.toBlob(resolve, \"image/png\")") && raster.includes("renderCardPng") && raster.includes("data:image/svg+xml;charset=utf-8"));

  const bridge = read("src/lib/bridge.ts");
  check("bridge：writeBinaryFile 调 Rust write_binary_file", bridge.includes("export function writeBinaryFile") && bridge.includes('invoke<void>("write_binary_file", { path, bytes })'));

  const ctrl = read("src/app/controller.ts");
  check("controller：exportCardDeck 写 PNG 到 卡片/<标题>/ 并写伴随笔记、刷新文件树、toast", ctrl.includes("export async function exportCardDeck") && ctrl.includes("renderCardPng") && ctrl.includes("bridge.writeBinaryFile") && ctrl.includes("cardDeckMarkdown(deck, fileNames, base)") && ctrl.includes("已导出卡片：") && ctrl.includes("await refreshTree()"));
  check("controller：exportCardSlide 导出单页 PNG", ctrl.includes("export async function exportCardSlide") && ctrl.includes("cardSlideRelPath(deck.title"));
  check("controller：window.__kn.cards 暴露 parse / exportDeck / exportSlide，且 KnDebug 有 cards", ctrl.includes("parse: parseReplyCards") && ctrl.includes("exportDeck: exportCardDeck") && ctrl.includes("exportSlide: exportCardSlide") && ctrl.includes("cards: {\n      parse: typeof parseReplyCards;"));
  check("controller：CARD_DIR 用于建目录（卡片/）", ctrl.includes("CARD_DIR") && ctrl.includes("const dir = `${root}/${CARD_DIR}/${dirName}`"));

  const css = read("src/styles/ai.css");
  check("ai.css：有 kn-cards / kn-cards-preview / kn-cards-lightbox / kn-ai-card-chips 样式", css.includes(".kn-cards {") && css.includes(".kn-cards-preview") && css.includes(".kn-cards-lightbox") && css.includes(".kn-ai-card-chips"));

  const sip = read("third_party/sip/README.md");
  check("third_party/sip/README.md 记知识卡片来源（card_ai.rs / cards.rs）", sip.includes("card_ai.rs") && sip.includes("cards.rs") && sip.includes("知识卡片"));
  const route = read("Sip-调研与移植.md");
  check("Sip-调研与移植.md：P6「知识卡片导出」改为已做并指向 PLAN §145", /知识卡片导出[^\n]*已做|已做[^\n]*知识卡片导出/.test(route) && route.includes("§145"));
  const readme = read("README.md");
  check("README：AI 写作节有知识卡片用法与脚本清单", readme.includes("知识卡片") && readme.includes("cards-check") && readme.includes("cards-accept") && readme.includes("卡片/"));
  const plan = read("PLAN.md");
  check("PLAN：新增 §145 节并记录来源、决策与验收", /^## 145\./m.test(plan) && plan.includes("knowledgeCards.ts") && plan.includes("card_ai.rs") && plan.includes("cards-accept"));
}

console.log(`\ncards-check：通过 ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);
