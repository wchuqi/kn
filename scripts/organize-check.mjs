// organize.ts 纯函数自检：node scripts/organize-check.mjs
// 解析模型回复、拆分 frontmatter、读已有内容、合并并生成新的 YAML。
import {
  buildOrganizeMessages,
  parseOrganizeResult,
  splitFrontmatter,
  readOrganizeExisting,
  mergeOrganize,
  updateFrontmatterYaml,
  addedItems,
} from "../src/lib/organize.ts";

let passed = 0;
let failed = 0;

function check(name, ok, detail = "") {
  if (ok) {
    passed += 1;
    return;
  }
  failed += 1;
  console.error(`✗ ${name}${detail ? ` — ${detail}` : ""}`);
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* ── 解析 ── */
const plain = parseOrganizeResult(
  '  {"summary":"讲了测试笔记的写法","todos":["- [ ] 买牛奶","1. 订机票"],"tags":["#写作","间隔 重复","写作"]}  ',
);
check("解析普通 JSON", plain && plain.summary === "讲了测试笔记的写法");
check("待办去掉列表符号", same(plain?.todos, ["买牛奶", "订机票"]), JSON.stringify(plain?.todos));
check("标签去掉 # 和空格并去重", same(plain?.tags, ["写作", "间隔-重复"]), JSON.stringify(plain?.tags));

const fenced = parseOrganizeResult('```json\n{"summary":"A","todos":[],"tags":["x"]}\n```');
check("带围栏也能解析", fenced && fenced.summary === "A" && same(fenced.tags, ["x"]));

const prose = parseOrganizeResult('好的，整理如下：\n{"summary":"B","todos":["写周报"],"tags":["工作"]}\n希望有帮助。');
check("前后有废话也能解析", prose && prose.summary === "B" && same(prose.todos, ["写周报"]));

const alias = parseOrganizeResult('{"摘要":"C","待办":"买牛奶\\n订机票","标签":"生活, 家务"}');
check("中文键名和字符串列表", alias && alias.summary === "C" && same(alias.todos, ["买牛奶", "订机票"]) && same(alias.tags, ["生活", "家务"]), JSON.stringify(alias));

check("纯废话返回 null", parseOrganizeResult("我不太清楚这篇笔记讲了什么。") === null);
check("空对象返回 null", parseOrganizeResult("{}") === null);
check("坏 JSON 返回 null", parseOrganizeResult('{"summary": "A",}') === null);

const capped = parseOrganizeResult(
  JSON.stringify({ summary: "", todos: Array.from({ length: 12 }, (_, i) => `todo ${i}`), tags: Array.from({ length: 9 }, (_, i) => `tag${i}`) }),
);
check("条数封顶", capped && capped.todos.length === 8 && capped.tags.length === 6);

/* ── 提示词 ── */
const messages = buildOrganizeMessages("正文内容", "测试笔记", ["写作", "记忆"]);
check("提示词两条消息", messages.length === 2 && messages[0].role === "system" && messages[1].role === "user");
check("system 以整理助手开头", messages[0].content.startsWith("你是笔记整理助手"));
check("user 带标题、已有标签和正文", messages[1].content.includes("<笔记标题>测试笔记</笔记标题>") && messages[1].content.includes("<已有标签>写作、记忆</已有标签>") && messages[1].content.includes("正文内容"));

/* ── 拆分 ── */
check("没有 frontmatter", same(splitFrontmatter("# 标题\n\n正文"), { yaml: null, body: "# 标题\n\n正文" }));
check("有 frontmatter", same(splitFrontmatter("---\ntitle: A\ntags: [x]\n---\n\n# 标题\n"), { yaml: "title: A\ntags: [x]", body: "\n# 标题\n" }));
check("空 frontmatter", same(splitFrontmatter("---\n---\n正文"), { yaml: "", body: "正文" }));
check("没闭合就不算", same(splitFrontmatter("---\ntitle: A\n\n正文"), { yaml: null, body: "---\ntitle: A\n\n正文" }));
check("CRLF 也认", splitFrontmatter("---\r\ntitle: A\r\n---\r\n正文").yaml === "title: A");

/* ── 读已有内容 ── */
const existing = readOrganizeExisting('title: A\nsummary: "旧的摘要"\ntags:\n  - "#写作"\n  - 记忆\ntodo:\n  - 买牛奶\nother: keep');
check("读摘要", existing.summary === "旧的摘要", String(existing.summary));
check("读块状标签并去 #", same(existing.tags, ["写作", "记忆"]), JSON.stringify(existing.tags));
check("读块状待办", same(existing.todos, ["买牛奶"]), JSON.stringify(existing.todos));
check("没有 frontmatter 时为空", same(readOrganizeExisting(null), { summary: null, todos: [], tags: [] }));
check("行内数组和逗号分隔", same(readOrganizeExisting("tags: [a, \"b\"]\nTag: c, d").tags, ["a", "b", "c", "d"]));

/* ── 合并与生成 ── */
const merged = mergeOrganize(existing, { summary: "新的摘要", todos: ["买牛奶", "订机票"], tags: ["写作", "间隔重复"] });
check("合并：摘要取新的", merged.summary === "新的摘要");
check("合并：待办并集", same(merged.todos, ["买牛奶", "订机票"]), JSON.stringify(merged.todos));
check("合并：标签并集且不分大小写", same(merged.tags, ["写作", "记忆", "间隔重复"]), JSON.stringify(merged.tags));
check("合并：不写摘要就保留旧的", mergeOrganize(existing, { summary: null, todos: [], tags: [] }).summary === "旧的摘要");

// 和控制器一样：先合并已有内容，再生成新的 YAML。
const yaml = updateFrontmatterYaml(
  "title: A\nsummary: 旧的摘要\ntags:\n  - 写作\n  - 记忆\nother: keep",
  mergeOrganize(existing, { summary: '新的"摘要"', todos: ["买牛奶", "订机票"], tags: ["写作", "间隔重复"] }),
);
check("其他键原样保留", yaml.includes("title: A") && yaml.includes("other: keep"));
check("旧摘要被替换", !yaml.includes("旧的摘要") && yaml.includes('summary: "新的\\"摘要\\""'), yaml);
check("旧块状列表被整段替换", !yaml.includes("  - 记忆") && yaml.includes('tags: ["写作", "记忆", "间隔重复"]'), yaml);
check("待办写成行内数组", yaml.includes('todo: ["买牛奶", "订机票"]'), yaml);
check("写回后能再读出来", same(readOrganizeExisting(yaml).tags, ["写作", "记忆", "间隔重复"]));

const fresh = updateFrontmatterYaml(null, { summary: "S", todos: [], tags: ["t"] });
check("没有 frontmatter 时生成新的", fresh === 'summary: "S"\ntags: ["t"]', fresh);
check("空 frontmatter 生成新的", updateFrontmatterYaml("", { summary: null, todos: ["a"], tags: [] }) === 'todo: ["a"]');

const kept = updateFrontmatterYaml(
  "title: A\nsummary: 用户改过的摘要\ntags: [x]",
  { summary: "模型给的", todos: [], tags: ["x", "y"] },
  true,
);
check("保留用户改过的摘要", kept === 'title: A\nsummary: 用户改过的摘要\ntags: ["x", "y"]', kept);

check("数新增条目", same(addedItems(["写作"], ["写作", "间隔重复"]), ["间隔重复"]));

console.log(`organize 自检：通过 ${passed}/${passed + failed}`);
process.exit(failed ? 1 : 0);
