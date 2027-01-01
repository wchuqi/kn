// 思维导图 / SVG Artifact 自检（PLAN §144）：纯函数（思维导图解析与布局、SVG 清洗与导出、回复分段）
// + 前后端接线 + 文档。用法：node scripts/artifacts-check.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ARTIFACT_BRANCH_COLORS_DARK,
  ARTIFACT_BRANCH_COLORS_LIGHT,
  ARTIFACT_DIR,
  ARTIFACT_FENCE_LANGS,
  ARTIFACT_MAX_NODES,
  ARTIFACT_PALETTE_DARK,
  ARTIFACT_PALETTE_LIGHT,
  ARTIFACT_PROMPTS,
  ARTIFACT_SVG_MAX_CHARS,
  artifactExportContent,
  artifactFileName,
  artifactKindLabel,
  artifactNotePath,
  artifactRelPath,
  artifactSvg,
  artifactTitle,
  buildMindMapSvg,
  buildMindMapSvgFromMarkdown,
  buildSvgExport,
  hasArtifacts,
  parseMindMapMarkdown,
  sanitizeSvg,
  splitArtifactSegments,
} from "../src/lib/artifacts.ts";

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
  const ok = actual === expected;
  check(name, ok, ok ? "" : `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
}

const FENCE = "```";

/* ── 常量 ── */
check("图形目录是 图形", ARTIFACT_DIR === "图形");
eq("节点上限 200", ARTIFACT_MAX_NODES, 200);
eq("SVG 字符上限 200000", ARTIFACT_SVG_MAX_CHARS, 200_000);
eq("围栏语言 mindmap / markmap / svg", ARTIFACT_FENCE_LANGS.join(","), "mindmap,markmap,svg");
check("快捷提示有 思维导图 与 画成图 两个", ARTIFACT_PROMPTS.length === 2 && ARTIFACT_PROMPTS[0].label === "思维导图" && ARTIFACT_PROMPTS[1].label === "画成图" && ARTIFACT_PROMPTS[0].ask.includes("```mindmap") && ARTIFACT_PROMPTS[1].ask.includes("```svg"));
eq("图形标签", artifactKindLabel("mindmap"), "思维导图");
eq("图形标签 SVG", artifactKindLabel("svg"), "SVG 图解");
eq("浅色纸色", ARTIFACT_PALETTE_LIGHT.paper, "#f7f5f0");
eq("深色纸色", ARTIFACT_PALETTE_DARK.paper, "#1e1e1e");
check("分支色浅/深各 6 色", ARTIFACT_BRANCH_COLORS_LIGHT.length === 6 && ARTIFACT_BRANCH_COLORS_DARK.length === 6);

/* ── 思维导图解析 ── */
const tree = parseMindMapMarkdown("# 中心\n## 分支一\n### 要点 A\n### 要点 B\n## 分支二\n- 子项 1\n- 子项 2");
eq("解析单根：根标签", tree.label, "中心");
eq("解析单根：分支数", tree.branchCount, 2);
eq("解析单根：节点总数含根", tree.nodeCount, 7);
eq("解析单根：第一分支子节点", tree.children[0].children.map((n) => n.label).join("/"), "要点 A/要点 B");
eq("解析单根：第二分支的列表子项", tree.children[1].children.map((n) => n.label).join("/"), "子项 1/子项 2");
check("解析结果 children 都是数组", tree.children.every((n) => Array.isArray(n.children)));

const listOnly = parseMindMapMarkdown("- 根\n  - 子一\n    - 孙一\n  - 子二");
eq("无 # 时列表首项当根", listOnly.label, "根");
eq("无 # 缩进列表按层级挂", JSON.stringify(listOnly.children.map((n) => [n.label, n.children.map((c) => c.label)])), JSON.stringify([["子一", ["孙一"]], ["子二", []]]));

const twoRoots = parseMindMapMarkdown("# 甲\n## 甲一\n# 乙\n## 乙一");
eq("多顶层 # 用 核心脉络 当根", twoRoots.label, "核心脉络");
eq("多顶层 # 各成一支", twoRoots.branchCount, 2);

const empty = parseMindMapMarkdown("   \n\n");
eq("空输入根是 思维导图", empty.label, "思维导图");
eq("空输入节点数 1", empty.nodeCount, 1);

const cleaned = parseMindMapMarkdown("# **粗体** [链接](https://example.com) `代码` [00:12]");
check("标签去掉粗体 / 链接 / 行内代码 / 时间戳", cleaned.label.includes("粗体") && cleaned.label.includes("链接") && !cleaned.label.includes("**") && !cleaned.label.includes("https://") && !cleaned.label.includes("`") && !cleaned.label.includes("[00:12]"), cleaned.label);

const many = parseMindMapMarkdown("# 根\n" + Array.from({ length: 260 }, (_, i) => `## 支${i}`).join("\n"));
check("节点数截到上限 200", many.nodeCount === ARTIFACT_MAX_NODES, `nodeCount=${many.nodeCount}`);

/* ── 思维导图 SVG 布局 ── */
const svg = buildMindMapSvg(tree);
check("SVG 有 xmlns 与 viewBox", svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ') && svg.includes('role="img"') && svg.includes('aria-label="中心"'));
check("SVG 有 <title>中心</title>", svg.includes("<title>中心</title>"));
check("SVG 有贝塞尔连线 path", svg.includes("<path d=\"M ") && svg.includes(" C "));
check("SVG 有所有节点文字", ["中心", "分支一", "要点 A", "要点 B", "分支二", "子项 1", "子项 2"].every((t) => svg.includes(`>${t}</tspan>`)));
check("SVG 按分支上色（浅色第一支 #D4631E）", svg.includes('stroke="#D4631E"') && svg.includes('stroke="#2D7A56"'));
check("SVG 节点深度标记", svg.includes('data-depth="0"') && svg.includes('data-depth="2"'));
check("SVG 根节点是强调色填充", svg.includes('fill="#0f6cbd"') && svg.includes('fill="#ffffff"'));
const svgDark = buildMindMapSvg(tree, { dark: true });
check("深色 SVG 用深色纸色与深色分支色", svgDark.includes('fill="#1e1e1e"') && svgDark.includes('stroke="#F08C4B"'));
check("SVG 宽度/高度是整数且正", /width="\d+" height="\d+"/.test(svg) && Number(svg.match(/width="(\d+)"/)[1]) > 100 && Number(svg.match(/height="(\d+)"/)[1]) > 50);
const longLabel = "# " + "很长的标签".repeat(20);
const longSvg = buildMindMapSvg(parseMindMapMarkdown(longLabel));
check("超长标签折行后仍能排进 SVG", longSvg.includes("<tspan") && longSvg.split("<tspan").length > 2);
check("buildMindMapSvgFromMarkdown 等于解析后布局", buildMindMapSvgFromMarkdown("# 中心\n## 分支一") === buildMindMapSvg(parseMindMapMarkdown("# 中心\n## 分支一")));
const esc = buildMindMapSvg(parseMindMapMarkdown("# A & B <script>alert(1)</script>"));
check("思维导图标签做 XML 转义（不含裸 <script>）", esc.includes("&amp;") && esc.includes("&lt;script&gt;") && !esc.includes("<script>"));

/* ── SVG 清洗 ── */
const dirty = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><script>alert(1)</script><foreignObject><div>x</div></foreignObject><rect onclick="evil()" width="10" height="10"/><a href="javascript:alert(2)">x</a><image href="data:image/png;base64,AAA"/></svg>';
const clean = sanitizeSvg(dirty);
check("清洗去掉 <script> 与 <foreignObject>", !clean.includes("<script") && !clean.includes("foreignObject") && !clean.includes("alert(1)"));
check("清洗去掉 on* 事件属性与 javascript: 链接", !/onclick/i.test(clean) && !/javascript:/i.test(clean));
check("清洗保留合法图形与 data:image", clean.includes("<rect") && clean.includes('width="10"') && clean.includes("<image"));
eq("非 SVG 内容清洗后为空", sanitizeSvg("<div>not svg</div>"), "");
eq("空串清洗后为空", sanitizeSvg(""), "");
const huge = `<svg xmlns="http://www.w3.org/2000/svg">${"<rect/>".repeat(60_000)}</svg>`;
check("超长 SVG 截到上限", sanitizeSvg(huge).length <= ARTIFACT_SVG_MAX_CHARS + 10, `len=${sanitizeSvg(huge).length}`);
check("清洗去掉 url(http:...) 外部样式引用", !sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg"><rect style="fill:url(http://evil.example/x)" width="1" height="1"/></svg>').includes("http://evil"));
const exported = buildSvgExport('<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>');
check("导出补 xmlns 与 XML 声明", exported.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">'));
eq("空 SVG 导出为空串", buildSvgExport("<div/>"), "");

/* ── 回复分段 ── */
const md = `前言\n\n${FENCE}mindmap\n# 中心\n## 分支一\n### 要点 A\n${FENCE}\n\n中间的话\n\n${FENCE}md\n# 普通标题\n${FENCE}\n\n${FENCE}svg\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><title>测试图</title><rect width="100" height="50"/></svg>\n${FENCE}\n\n后记`;
const segs = splitArtifactSegments(md, false);
// 普通 md 代码块没有夹在两个 Artifact 之间，所以它并入「中间的话」那段文本；
// 结构是 文本(前言) / 导图 / 文本(中间的话 + 普通 md 代码块) / 图解 / 文本(后记) 共 5 段。
eq("分段数：文本 / 导图 / 文本(含普通 md 代码块) / 图解 / 文本 共 5", segs.length, 5);
check("第一段是文本", segs[0].kind === "text" && segs[0].content === "前言");
check("导图段 kind/title/closed/index", segs[1].kind === "artifact" && segs[1].artifact.kind === "mindmap" && segs[1].artifact.title === "中心" && segs[1].artifact.closed === true && segs[1].artifact.index === 0);
check("普通 md 代码块留在文本里且不编号", segs[2].kind === "text" && segs[2].content.includes(`${FENCE}md`) && segs[2].content.includes("# 普通标题") && segs[2].content.includes("中间的话"));
check("SVG 段 title 取 <title> 并编号 1", segs[3].kind === "artifact" && segs[3].artifact.kind === "svg" && segs[3].artifact.title === "测试图" && segs[3].artifact.index === 1);
check("最后一段是文本", segs[4].kind === "text" && segs[4].content === "后记");
check("hasArtifacts 对含围栏的文本为真", hasArtifacts(md) && !hasArtifacts("普通回复，没有图。"));
eq("空回复分段为空", splitArtifactSegments("", false).length, 0);
eq("纯文本回复只有一段", splitArtifactSegments("只有文字。", false).length, 1);

const streaming = splitArtifactSegments(`前言\n\n${FENCE}mindmap\n# 中心\n## 分支一\n### 要点 A`, true);
check("流式未闭合的围栏也出 Artifact 且 closed=false", streaming.length === 2 && streaming[1].kind === "artifact" && streaming[1].artifact.closed === false && streaming[1].artifact.title === "中心");
const streamingHead = splitArtifactSegments("前言\n\n```mind", true);
check("流式时半截围栏头被藏起来（不显示残缺代码块）", streamingHead.length === 1 && streamingHead[0].kind === "text" && streamingHead[0].content === "前言", JSON.stringify(streamingHead));
const tilde = splitArtifactSegments(`~~~svg\n<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>\n~~~`, false);
check("~~~ 围栏也识别为 SVG Artifact", tilde.length === 1 && tilde[0].kind === "artifact" && tilde[0].artifact.kind === "svg" && tilde[0].artifact.title === "矢量图解");
const plainMarkmap = splitArtifactSegments(`${FENCE}markmap\n# 导图\n## 支\n${FENCE}`, false);
check("```markmap 也识别为思维导图", plainMarkmap.length === 1 && plainMarkmap[0].artifact.kind === "mindmap" && plainMarkmap[0].artifact.title === "导图");
const noSvg = splitArtifactSegments(`${FENCE}svg\n<p>不是 svg</p>\n${FENCE}`, false);
check("非流式且无 <svg 的 svg 代码块不作 Artifact", noSvg.length === 1 && noSvg[0].kind === "text");
const emptyMap = splitArtifactSegments(`${FENCE}mindmap\n   \n${FENCE}`, false);
check("空的 mindmap 围栏不作 Artifact", !emptyMap.some((s) => s.kind === "artifact"));

/* ── 标题、文件名与导出 ── */
eq("artifactTitle：思维导图取根标签", artifactTitle("mindmap", "# 主题\n## 支"), "主题");
eq("artifactTitle：无 <title> 的 SVG 叫 矢量图解", artifactTitle("svg", "<svg><rect/></svg>"), "矢量图解");
eq("artifactTitle：SVG 取 <title> 并去标签", artifactTitle("svg", "<svg><title>图解 <b>一</b></title></svg>"), "图解 一");
eq("文件名去掉非法字符加 .svg", artifactFileName('a/b:c*d?"e<f>g|h', "mindmap"), "a_b_c_d__e_f_g_h.svg");
eq("空标题兜底：思维导图", artifactFileName("   ", "mindmap"), "思维导图.svg");
eq("空标题兜底：矢量图解", artifactFileName("   ", "svg"), "矢量图解.svg");
eq("长标题截到 60 字加 .svg", artifactFileName("长".repeat(90), "mindmap").length, 64);
eq("相对路径在 图形/ 下", artifactRelPath("主题", "mindmap"), "图形/主题.svg");
eq("库内路径拼在 vault 后", artifactNotePath("D:\\v", "主题", "mindmap").replace(/\\/g, "/"), "D:/v/图形/主题.svg");
check("artifactSvg：思维导图返回现算 SVG", artifactSvg({ kind: "mindmap", code: "# 根\n## 支", title: "根", closed: true, index: 0 }).startsWith("<svg "));
check("artifactSvg：SVG 先清洗", !artifactSvg({ kind: "svg", code: "<svg><script>bad()</script><rect/></svg>", title: "图", closed: true, index: 0 }).includes("script"));
const mapExport = artifactExportContent({ kind: "mindmap", code: "# 根\n## 支", title: "根", closed: true, index: 0 });
check("思维导图导出是带 XML 声明的 SVG", mapExport.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg"') && mapExport.includes("<title>根</title>"));
const svgExport = artifactExportContent({ kind: "svg", code: '<svg viewBox="0 0 10 10"><rect/></svg>', title: "图", closed: true, index: 0 });
check("SVG 导出补 xmlns 与 XML 声明", svgExport.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg"'));

/* ── 前后端接线 ── */
const controller = read("src/app/controller.ts");
check("controller 有 exportArtifact 并写 图形/ 目录", controller.includes("export async function exportArtifact(") && controller.includes("bridge.writeTextFile(path, content, false, false)") && controller.includes("artifactExportContent(") && controller.includes("artifactNotePath(") && controller.includes("await refreshTree()") && controller.includes("已导出图形："));
check("window.__kn.ai.exportArtifact 与 window.__kn.artifacts.export 都挂了", controller.includes("exportArtifact,") && controller.includes("artifacts: {\n    export: exportArtifact,\n  },"));
const panel = read("src/components/AiPanel.tsx");
check("AiPanel 把回复切成文本与 Artifact 卡片", panel.includes("splitArtifactSegments(") && panel.includes("<ArtifactCard") && panel.includes("renderReplyBody("));
check("AiPanel 空态给 思维导图 / 画成图 快捷芯片并直接发对应提示词", panel.includes("ARTIFACT_PROMPTS.map") && panel.includes("kn-ai-artifact-chips") && panel.includes("runText(item.ask)"));
check("AiPanel 普通回复仍走原 renderReply（没图形时不变）", panel.includes("if (!segments.some((segment) => segment.kind === \"artifact\")) return renderReply(text, sources);"));
const card = read("src/components/ArtifactCard.tsx");
check("ArtifactCard 有预览、复制代码、导出 SVG（未闭合时禁用导出）", card.includes("kn-artifact-preview") && card.includes("kn-artifact-copy") && card.includes("kn-artifact-export") && card.includes("disabled={!artifact.closed || exporting}") && card.includes("exportArtifact(artifact)") && card.includes("artifactSvg(artifact)"));
check("ArtifactCard 预览用 dangerouslySetInnerHTML 注入清洗后的 SVG", card.includes("dangerouslySetInnerHTML={{ __html: svg }}"));
const css = read("src/styles/ai.css");
check("ai.css 有图形卡片样式", css.includes(".kn-artifact {") && css.includes(".kn-artifact-preview svg") && css.includes(".kn-artifact-actions .kn-btn") && css.includes(".kn-artifact-preview") && css.includes("var(--kn-raised)"));

/* ── 文档 ── */
const readme = read("README.md");
check("README 记录思维导图 / SVG Artifact 与 图形/ 导出", readme.includes("思维导图") && readme.includes("SVG Artifact") && readme.includes("图形/") && readme.includes("artifacts-check") && readme.includes("artifacts-accept"));
const plan = read("PLAN.md");
check("PLAN 有 §144 图形 Artifact 一节", /^## 144\./m.test(plan) && plan.includes("思维导图") && plan.includes("artifacts-check"));
const sip = read("third_party/sip/README.md");
check("third_party/sip/README.md 记录了图形 Artifact 来源", sip.includes("Artifact") || sip.includes("artifacts"));
const roadmap = read("Sip-调研与移植.md");
check("Sip 路线图 P6 行标记了 思维导图 / SVG Artifact 已做", roadmap.includes("思维导图") && /已做|已完成/.test(roadmap));

console.log(`\nartifacts-check：通过 ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);
