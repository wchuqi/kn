// 生成 M0 实测用的 Markdown 样本：
//   samples/long.md           约 3 万汉字的长文（性能与输入法测试）
//   samples/kitchen-sink.md   覆盖常见语法的“厨房水槽”（往返保真测试）
//   samples/work.md           long.md 的副本，供应用打开并自动保存
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { deflateSync } from "node:zlib";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "samples");
await mkdir(outDir, { recursive: true });

// 样例里引用的本地图片：samples/assets/example.png（480×270 渐变图，不依赖任何库）
function crc32(buf) {
  let c;
  let crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function makePng(w, h) {
  const stride = w * 3 + 1;
  const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const row = y * stride;
    raw[row] = 0;
    for (let x = 0; x < w; x++) {
      const p = row + 1 + x * 3;
      raw[p] = Math.round((x / (w - 1)) * 90 + 120);
      raw[p + 1] = Math.round((y / (h - 1)) * 120 + 100);
      raw[p + 2] = 230;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// 确定性伪随机，保证每次生成的样本完全一致
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20251209);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const int = (min, max) => min + Math.floor(rand() * (max - min + 1));

const SUBJECTS = [
  "记忆曲线", "间隔重复", "知识管理", "卡片盒笔记", "双链笔记", "费曼技巧",
  "主动回忆", "遗忘曲线", "认知负荷", "心智模型", "主题阅读", "渐进式总结",
  "常青笔记", "知识图谱", "元认知", "深度工作", "学习迁移", "刻意练习",
  "笔记工作流", "信息降噪",
];
const VERBS = [
  "需要", "可以", "往往", "并不", "总是", "逐渐", "反复", "清晰地", "系统地",
  "有意识地",
];
const OBJECTS = [
  "把新概念和已有经验连接起来", "在遗忘临界点之前安排一次回顾",
  "用自己的话重述关键结论", "把零散想法整理成可检索的笔记",
  "区分来源事实与个人理解", "在实践中验证模型的边界",
  "保留思考的过程而不只是结论", "让笔记在几个月后仍然可读",
  "用提问驱动阅读而不是被动划线", "把复杂问题拆成可以逐个击破的小问题",
];
const TAILS = [
  "这一点在长期学习里尤其重要。", "否则很容易产生“收藏即掌握”的错觉。",
  "这正是间隔重复能起作用的原因。", "很多人在这一步半途而废。",
  "关键在于持续而不是强度。", "它决定了知识能否被真正调用。",
  "实践中往往需要多次迭代。", "这也是卡片盒方法的核心主张。",
];
const sentence = () =>
  `${pick(SUBJECTS)}${pick(VERBS)}${pick(OBJECTS)}，${pick(TAILS)}`;
const paragraph = () => {
  const parts = [];
  for (let i = int(3, 6); i > 0; i--) parts.push(sentence());
  return parts.join("");
};

const NOTE_NAMES = [
  "记忆曲线", "间隔重复", "卡片盒笔记", "费曼技巧", "主动回忆", "心智模型",
  "渐进式总结", "知识图谱", "刻意练习", "深度工作",
];

const lines = [
  "---",
  "title: 记忆曲线与知识管理长文",
  "tags: [记忆, 复习, 知识库]",
  "created: 2026-12-09",
  "---",
  "",
  "# 记忆曲线与知识管理",
  "",
  "这是一篇用于 M0 实测的长文，结构与真实笔记接近：标题、段落、列表、代码块、表格、引用和双链。",
  "",
];

const countCjk = (s) => (s.match(/[\u4e00-\u9fff]/g) ?? []).length;
let cjk = countCjk(lines.join("\n"));
let section = 0;

while (cjk < 30000) {
  section += 1;
  const title = `${section}. ${pick(SUBJECTS)}与${pick(SUBJECTS)}`;
  const block = [`## ${title}`, ""];
  block.push(paragraph(), "");
  block.push(paragraph(), "");

  const variant = section % 6;
  if (variant === 1) {
    block.push(`> ${sentence()}`, "");
  } else if (variant === 2) {
    for (let i = 0; i < 4; i++) block.push(`- ${sentence()}`);
    block.push("");
  } else if (variant === 3) {
    block.push("```js", `const s${section} = ${int(1, 30)};`, `console.log(${pick(NOTE_NAMES)}.length, s${section});`, "```", "");
  } else if (variant === 4) {
    block.push("| 概念 | 稳定性 | 下次复习 |", "| :--- | :---: | ---: |");
    for (let i = 0; i < 3; i++) {
      block.push(`| ${pick(SUBJECTS)} | ${int(1, 90)} 天 | ${int(1, 30)} 天后 |`);
    }
    block.push("");
  } else if (variant === 5) {
    block.push(`1. ${sentence()}`, `2. ${sentence()}`, `   1. ${sentence()}`, "");
  } else {
    block.push(`参见 [[${pick(NOTE_NAMES)}]] 与 [[${pick(NOTE_NAMES)}|${pick(SUBJECTS)}]]，以及**${pick(SUBJECTS)}**和\`${pick(NOTE_NAMES)}\`。`, "");
  }

  // 让长文也覆盖图片与块级公式（厨房水槽只覆盖少量语法）
  if (variant === 0) {
    block.push(`![${pick(SUBJECTS)}示意图](assets/example.png "示意图")`, "");
  } else if (variant === 3) {
    block.push("$$", "R(t) = e^{-t/S}", "$$", "");
  }

  const text = block.join("\n");
  cjk += countCjk(text);
  lines.push(text);
}

const long = lines.join("\n");
await writeFile(path.join(outDir, "long.md"), long, "utf8");

const kitchen = [
  "---",
  "title: 厨房水槽测试",
  "tags: [测试, Markdown, 往返保真]",
  "created: 2026-12-09",
  "review: true",
  "---",
  "",
  "# 一级标题：厨房水槽",
  "",
  "这是一段普通中文文字，包含**粗体**、*斜体*、~~删除线~~、`行内代码`，以及一个 [[双链笔记]] 和带别名的 [[卡片盒笔记|卡片盒]]。链接：[Milkdown](https://milkdown.dev) 与裸链接 <https://commonmark.org>。",
  "",
  "## 二级标题：列表",
  "",
  "- 无序项 A",
  "- 无序项 B",
  "  - 嵌套项 B1",
  "  - 嵌套项 B2",
  "    - 三层嵌套 B2a",
  "- 无序项 C",
  "",
  "1. 有序项一",
  "2. 有序项二",
  "   1. 嵌套有序 2.1",
  "   2. 嵌套有序 2.2",
  "",
  "- [ ] 待办：整理复习计划",
  "- [x] 已办：写完 M0 测试",
  "",
  "## 三级标题：引用与代码",
  "",
  "> 引用第一段。",
  ">",
  "> > 嵌套引用。",
  ">",
  "> 引用里的 **粗体** 与 [[引用中的双链]]。",
  "",
  "```js",
  "function stability(elapsedDays, s) {",
  "  return Math.exp(-elapsedDays / s);",
  "}",
  "```",
  "",
  "```python",
  "def retention(t, s):",
  "    return math.exp(-t / s)",
  "```",
  "",
  "```",
  "没有语言标注的代码块",
  "第二行",
  "```",
  "",
  "## 四级标题：表格",
  "",
  "| 左对齐 | 居中 | 右对齐 |",
  "| :--- | :---: | ---: |",
  "| 记忆曲线 | FSRS | 90% |",
  "| 间隔 | 1 天 | 3 天 |",
  "| 中文单元格 | 混排 English | 12345 |",
  "",
  "## 五级标题：分隔线与图片",
  "",
  "---",
  "",
  "![示例图片](assets/example.png)",
  "",
  '![带标题的图片](assets/example.png "图片标题")',
  "",
  "## 六级标题：数学与脚注",
  "",
  "行内公式 $R(t) = e^{-t/S}$，块级公式：",
  "",
  "$$",
  "S' = S \\cdot \\left(1 + e^{w_1} \\cdot (11 - D) \\cdot S^{-w_2} \\cdot (e^{w_3 (1 - R)} - 1)\\right)",
  "$$",
  "",
  "脚注引用[^1]，以及另一个[^note]。",
  "",
  "[^1]: 第一个脚注的内容。",
  "[^note]: 第二个脚注的内容。",
  "",
  "## 其他",
  "",
  "- 转义字符：\\*不是斜体\\*，\\[不是链接\\]，1\\. 不是列表",
  "- 硬换行（反斜杠）\\",
  "  下一行",
  "- Emoji：🧠 📚 ✅",
  "- 中英混排：Markdown 编辑器 WYSIWYG 体验 2026 年",
  "- 特殊符号：<、>、&、\"、'、——、……",
  "",
].join("\n");
await writeFile(path.join(outDir, "kitchen-sink.md"), kitchen, "utf8");
await mkdir(path.join(outDir, "assets"), { recursive: true });
await writeFile(path.join(outDir, "assets", "example.png"), makePng(480, 270));
await copyFile(path.join(outDir, "long.md"), path.join(outDir, "work.md"));

console.log(
  JSON.stringify(
    {
      long: { chars: long.length, cjk, sections: section, bytes: Buffer.byteLength(long) },
      kitchenSink: { chars: kitchen.length, bytes: Buffer.byteLength(kitchen) },
    },
    null,
    2,
  ),
);
