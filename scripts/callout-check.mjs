// callout 解析自检：node scripts/callout-check.mjs
// 表记识别（大小写、前导空白、无空格写法）、非 callout 的负例、中文标题表、markerLength 边界。
import { CALLOUT_LABELS, parseCallout } from "../src/lib/callout.ts";

let passed = 0;
let failed = 0;

function check(name, ok, detail = "") {
  if (ok) {
    passed += 1;
    console.log(`✅ ${name}`);
  } else {
    failed += 1;
    console.log(`❌ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const TYPES = ["note", "tip", "important", "warning", "caution"];

check(
  "五种类型都有中文标题且互不相同",
  TYPES.every((type) => typeof CALLOUT_LABELS[type] === "string" && CALLOUT_LABELS[type].length > 0) &&
    new Set(TYPES.map((type) => CALLOUT_LABELS[type])).size === TYPES.length,
  JSON.stringify(CALLOUT_LABELS),
);

const positives = [
  ["[!NOTE]", "note", 7],
  ["[!note]", "note", 7],
  ["[!Note] 小写混用也行", "note", 7],
  // markerLength 含前导空白：装饰器要连空白一起画上徽标。
  ["  [!TIP] 前导空白", "tip", 8],
  ["[!IMPORTANT] 重要的标题", "important", 12],
  ["[!WARNING] 警告的标题", "warning", 10],
  ["[!CAUTION] 注意的标题", "caution", 10],
  ["[!NOTE]标题没空格", "note", 7],
];
for (const [text, type, length] of positives) {
  const info = parseCallout(text);
  check(
    `识别 ${JSON.stringify(text)}`,
    Boolean(info) && info.type === type && info.markerLength === length && info.label === CALLOUT_LABELS[type],
    info ? JSON.stringify(info) : "null",
  );
}

const negatives = [
  "",
  "这是一段普通引用。",
  "说明 [!NOTE] 表记不在行首",
  "[!UNKNOWN] 不认识",
  "[!]",
  "[NOTE] 少了感叹号",
  "> [!NOTE]",
];
for (const text of negatives) {
  const info = parseCallout(text);
  check(`不识别 ${JSON.stringify(text)}`, info === null, info ? JSON.stringify(info) : "");
}

// markerLength 必须只覆盖表记本身，且不超过整段文字。
const samples = [
  "[!NOTE] 说明",
  "  [!Important] 混排",
  "[!warning] 警告内容",
];
for (const text of samples) {
  const info = parseCallout(text);
  const head = info ? text.slice(0, info.markerLength) : "";
  check(
    `markerLength 只圈住表记：${JSON.stringify(text)}`,
    Boolean(info) && head.includes("!") && head.trim().startsWith("[!") && info.markerLength <= text.length,
    JSON.stringify(head),
  );
}

console.log(`\n通过 ${passed}/${passed + failed}`);
if (failed > 0) process.exitCode = 1;
