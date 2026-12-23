/**
 * 生成大文档性能样本：samples/perf-vault/
 *
 *   ../../samples/perf-vault/10万字符.md    ≈ 10 万字符
 *   ../samples/perf-vault/30万字符.md    ≈ 30 万字符
 *   ../samples/perf-vault/100万字符.md   ≈ 100 万字符
 *   ../samples/perf-vault/混排.md        一份小的“全语法”样本（代码块 / 表格 / 提示块 / mermaid）
 *
 * 用法：node scripts/gen-large-doc.mjs
 *
 * 生成是确定性的（固定种子），所以每次跑出来的文件完全一样，性能数字才能横向比较。
 * 内容刻意做成“真实长文”的样子：标题、段落、加粗、行内代码、标签、双链、列表，
 * 每 5 节插一个代码块、每 7 节插一个表格、每 11 节插一个提示块。
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "samples", "perf-vault");
await mkdir(outDir, { recursive: true });

/** 确定性伪随机（和 gen-samples.mjs 同一套）。 */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = [
  "笔记", "知识", "结构", "关系", "索引", "检索", "片段", "归档", "复盘", "推演",
  "假设", "证据", "结论", "边界", "代价", "取舍", "节奏", "手感", "延迟", "吞吐",
  "渲染", "布局", "虚拟化", "缓存", "增量", "提交", "回滚", "折叠", "选区", "光标",
];
const CONNECT = ["所以", "但是", "而且", "因此", "不过", "另外", "总之", "比如", "也就是说", "换句话说"];
const TAGS = ["性能", "编辑器", "验证", "设计", "权衡", "笔记法"];

function pick(rand, list) {
  return list[Math.floor(rand() * list.length) % list.length];
}

/** 一段 120~260 字的中文，夹一点行内标记。 */
function paragraph(rand, index) {
  const sentences = 3 + Math.floor(rand() * 3);
  const parts = [];
  for (let s = 0; s < sentences; s += 1) {
    const words = 6 + Math.floor(rand() * 8);
    const body = Array.from({ length: words }, () => pick(rand, WORDS)).join("");
    parts.push(`${pick(rand, CONNECT)}${body}，这一段用来把长度堆到真实长文的样子。`);
  }
  let text = parts.join("");
  if (index % 3 === 0) text = text.replace("这一段", "**这一段**");
  if (index % 4 === 0) text += ` 行内代码 \`const n = ${index}\` 也在这行里。`;
  if (index % 5 === 0) text += ` 顺便挂个 ${pick(rand, TAGS)} 标签：#${pick(rand, TAGS)}。`;
  if (index % 9 === 0) text += " 相关笔记：[[索引与增量]]。";
  return text;
}

function codeBlock(rand, index) {
  const lines = [
    "```ts",
    `// 第 ${index} 节的示例：把一次编辑变成一次增量提交`,
    "export function apply(view: EditorView, from: number, insert: string) {",
    "  const tr = view.state.tr;",
    `  tr.insertText(insert, from + ${index % 17});`,
    "  tr.setMeta('addToHistory', true);",
    "  view.dispatch(tr);",
    "  return tr.steps.length;",
    "}",
    "```",
  ];
  if (index % 2 === 0) {
    lines.push("", "```bash", `pnpm test -- --filter=perf-${index}`, "```");
  }
  return lines.join("\n");
}

function table(index) {
  const rows = ["| 指标 | P50 | P95 | 说明 |", "| --- | --- | --- | --- |"];
  for (let i = 0; i < 4; i += 1) {
    rows.push(`| 指标 ${i + 1} | ${(index + i) / 100} ms | ${(index + i) / 50} ms | 第 ${index} 节采样 |`);
  }
  return rows.join("\n");
}

function callout(index) {
  return `> [!NOTE]\n> 第 ${index} 节的提示块：这一节的主要结论写在上面那段里，这里只是补充。`;
}

function section(rand, index) {
  const blocks = [`## 第 ${index} 节 · ${pick(rand, WORDS)}与${pick(rand, WORDS)}`];
  blocks.push(paragraph(rand, index));
  blocks.push(paragraph(rand, index + 1));
  blocks.push(
    ["- 列表项一：先记下观察到的事实", "- 列表项二：再写下与之矛盾的证据", "- 列表项三：最后给出取舍和代价"].join("\n"),
  );
  if (index % 5 === 0) blocks.push(codeBlock(rand, index));
  if (index % 7 === 0) blocks.push(table(index));
  if (index % 11 === 0) blocks.push(callout(index));
  if (index % 13 === 0) {
    blocks.push(["1. 第一步：定位热路径", "2. 第二步：量出基线", "3. 第三步：只改一处再量"].join("\n"));
  }
  return `${blocks.join("\n\n")}\n\n`;
}

/** 生成到 targetChars（按 JS 的 .length 算，即 UTF-16 码元，和界面上显示的字符数一致）。 */
function makeDoc(targetChars, seed) {
  const rand = mulberry32(seed);
  let out = `# 大文档性能样本（约 ${Math.round(targetChars / 10000)} 万字）\n\n`;
  let index = 1;
  while (out.length < targetChars) {
    out += section(rand, index);
    index += 1;
  }
  return { text: out, sections: index - 1 };
}

const MIXED = `# 混排样本

用来量“全语法”文档：代码块高亮、表格、提示块、mermaid 图、双链、标签都在里面。

## 代码块

\`\`\`ts
export function tick(state: State, now: number) {
  const due = state.cards.filter((card) => card.due <= now);
  return due.length;
}
\`\`\`

\`\`\`python
def interval_days(reps: int) -> float:
    return 1.0 * (2.5 ** reps)
\`\`\`

## 表格

| 里程碑 | 范围 | 状态 |
| --- | --- | --- |
| M1 | 编辑器主流程 | 已完成 |
| M2 | 侧栏与关系 | 已完成 |

## 提示块

> [!TIP]
> 提示块也要参与排版，样式别忘了一起量。

## mermaid

\`\`\`mermaid
graph TD
  A[打开文档] --> B{超过 10 万字?}
  B -- 是 --> C[只渲染视口内的块]
  B -- 否 --> D[整篇渲染]
\`\`\`

## 行内元素

这里有 **加粗**、*倾斜*、\`行内代码\`、\$E = mc^2\$、#性能 标签和 [[索引与增量]] 双链。
`;

const targets = [
  ["10万字符.md", 100_000],
  ["30万字符.md", 300_000],
  ["100万字符.md", 1_000_000],
];

const rows = [];
for (const [name, target] of targets) {
  const { text, sections } = makeDoc(target, 20261217);
  await writeFile(path.join(outDir, name), text, "utf8");
  rows.push({ name, chars: text.length, bytes: Buffer.byteLength(text), sections });
}
await writeFile(path.join(outDir, "混排.md"), MIXED, "utf8");
rows.push({ name: "混排.md", chars: MIXED.length, bytes: Buffer.byteLength(MIXED), sections: 4 });

console.log(`生成到 ${outDir}`);
for (const row of rows) {
  console.log(
    `  ${row.name.padEnd(14)} ${String(row.chars).padStart(9)} 字符  ${String(row.bytes).padStart(9)} 字节  ${row.sections} 节`,
  );
}
