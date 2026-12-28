// 正文高亮笔（荧光笔）自检：纯函数（颜色表 / 标签识别 / 序列化标签）+ 前后端接线。
// 用法：node scripts/highlight-check.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_HIGHLIGHT_COLOR,
  HIGHLIGHT_COLORS,
  HIGHLIGHT_LABELS,
  highlightClass,
  highlightCloseTag,
  highlightColor,
  highlightOpenTag,
  isHighlightCloseTag,
  isHighlightColor,
  parseHighlightOpenTag,
} from "../src/lib/highlight.ts";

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

/* ── 颜色表 ── */
eq("五种高亮颜色（黄 / 红 / 蓝 / 绿 / 紫）", [...HIGHLIGHT_COLORS], ["yellow", "red", "blue", "green", "purple"]);
eq("默认颜色是黄色", DEFAULT_HIGHLIGHT_COLOR, "yellow");
for (const color of HIGHLIGHT_COLORS) {
  check(`有中文标签：${color}`, typeof HIGHLIGHT_LABELS[color] === "string" && HIGHLIGHT_LABELS[color].includes("高亮"));
  check(`isHighlightColor 认识 ${color}`, isHighlightColor(color));
}
check("isHighlightColor 拒绝未知颜色", !isHighlightColor("orange") && !isHighlightColor("") && !isHighlightColor(null));
eq("highlightColor 未知值退回黄色", highlightColor("nope"), "yellow");
eq("highlightColor 保留合法值", highlightColor("purple"), "purple");
eq("class 前缀", highlightClass("red"), "kn-hl-red");
eq("开标签", highlightOpenTag("blue"), '<mark class="kn-hl-blue">');
eq("闭标签", highlightCloseTag(), "</mark>");

/* ── 解析开 / 闭标签 ── */
eq("解析双引号 class", parseHighlightOpenTag('<mark class="kn-hl-red">'), "red");
eq("解析单引号 class", parseHighlightOpenTag("<mark class='kn-hl-green'>"), "green");
eq("解析多个 class", parseHighlightOpenTag('<mark class="hl extra kn-hl-purple mark">'), "purple");
eq("裸 <mark> 当黄色", parseHighlightOpenTag("<mark>"), "yellow");
eq("<mark class=未知> 当黄色", parseHighlightOpenTag('<mark class="other">'), "yellow");
eq("前后空白也认", parseHighlightOpenTag('  <mark class="kn-hl-yellow">  '), "yellow");
check("闭标签不是开标签", parseHighlightOpenTag("</mark>") === null);
check("非 mark 标签不认", parseHighlightOpenTag('<span class="kn-hl-red">') === null && parseHighlightOpenTag("文字") === null);
check("非字符串不认", parseHighlightOpenTag(null) === null && parseHighlightOpenTag(undefined) === null);
check("闭标签认 </mark> 与 </mark >", isHighlightCloseTag("</mark>") && isHighlightCloseTag("</mark >"));
check("开标签不是闭标签", !isHighlightCloseTag('<mark class="kn-hl-red">'));

/* ── 前后端接线 ── */
const plugin = read("src/editor/plugins/highlight.ts");
check("mark schema 名 knHighlight", plugin.includes('$markSchema("knHighlight"'));
check("读入用 remark 折叠 html", plugin.includes("export function remarkHighlight") && plugin.includes("parseHighlightOpenTag"));
check("写出用 stringifyHighlight", plugin.includes("export function stringifyHighlight") && plugin.includes("highlightOpenTag(color)"));
check("工具条构造器有五种颜色", plugin.includes("export function buildHighlightToolbar") && plugin.includes("HIGHLIGHT_COLORS"));
check("点击逻辑：同色取消、异色换色", plugin.includes("removeMark(from, to, markType)") && plugin.includes("addMark(from, to, markType.create"));

const editor = read("src/editor/createEditor.ts");
check("写作视图注册 mark / remark / 序列化", editor.includes(".use(highlightMark)") && editor.includes("asRemarkPlugin(remarkHighlight)") && editor.includes("knHighlight: stringifyHighlight"));
check("选区工具条挂上高亮组", editor.includes("[CrepeFeature.Toolbar]") && editor.includes("buildHighlightToolbar(builder)"));
check("只读复习视图也注册", (() => {
  const doc = read("src/components/memory/ReadonlyDoc.tsx");
  return doc.includes(".use(highlightMark)") && doc.includes("asRemarkPlugin(remarkHighlight)") && doc.includes("knHighlight: stringifyHighlight");
})());

const css = read("src/App.css");
for (const color of HIGHLIGHT_COLORS) {
  check(`CSS 有 ${color} 规则`, css.includes(`mark.kn-hl.kn-hl-${color}`));
  check(`CSS 有浅色变量 --kn-hl-${color}`, css.includes(`--kn-hl-${color}:`));
  check(`CSS 有深色变量 --kn-hl-${color}`, css.split("html.dark").slice(1).join("html.dark").includes(`--kn-hl-${color}:`));
}
check("高亮块有圆角与跨行克隆", css.includes("box-decoration-break: clone") && css.includes("mark.kn-hl {"));

console.log(`\nhighlight-check：通过 ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);
