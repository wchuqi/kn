---
title: 决策-正文高亮笔与行内HTML存储
tags: [决策, 编辑器, 高亮笔]
updated: 2026-12-27
---

# 决策 · 正文高亮笔写成行内 HTML `<mark class="kn-hl-*">`

## 决定

- 正文高亮（荧光笔）存成行内 HTML：`<mark class="kn-hl-yellow">文字</mark>`，颜色白名单 `yellow / red / blue / green / purple`（对应 `src/lib/highlight.ts` 的 `HIGHLIGHT_COLORS`）。裸 `<mark>` 或其它 class 读入时按黄色处理。
- 编辑器里它是真正的 ProseMirror mark（`$markSchema("knHighlight")`，attrs.color），不是装饰器；选区工具条用 `CrepeFeature.Toolbar.buildToolbar` 加一组五个 SVG 颜色圆点。点同色取消、点异色换色（先 `removeMark` 再 `addMark`），不叠色；加粗等仍是 `**…**`，可与 `<mark>` 叠加。
- 不做「红字」「红底」两套按钮，只做荧光笔底色调色板（用户 2026-12-27 的要求：像微信读书/PDF 阅读器/纸书荧光笔）。

## 为什么

- 阅读软件的标注存在文档外的注释层，是因为 PDF/EPUB 有固定页码/CFI 而原文不可改；KN 的 `.md` 是可直接编辑的纯文本，旁注锚点一编辑就漂，必须随文字一起存。
- 行内 HTML 所有 Markdown 工具都能读，博客 `blog_1` 已装 `rehype-raw`，不用新增私有语法；`class` 只选颜色，样式由 KN（`--kn-hl-*`）与博客（`--mark-*`）各自主题 CSS 提供。
- 不自造 `==…==` 语法的原因：GitHub / 其它 Markdown 工具不认识，显示成字面符号。

## 关键约定

- 读入：`src/editor/plugins/highlight.ts` 的 `remarkHighlight` 把 mdast 中成对的 `html` 开/闭标签折成 `knHighlight` 节点，再由 `parseMarkdown` 转 mark；不能用 Milkdown 默认 `html` 节点，它会把标签当源码文字显示。
- 写出：`toMarkdown` 用 `state.withMark(mark, "knHighlight", undefined, { color })`，`stringifyHighlight` 用 `containerPhrasing` 包住子节点，写回 `<mark class="kn-hl-x">…</mark>`；注册在 `createEditor.ts` 与 `ReadonlyDoc.tsx` 的 `remarkStringifyOptionsCtx.handlers.knHighlight`。
- 只读复习视图（`ReadonlyDoc.tsx`）必须同样注册 mark / remark / handler，否则复习时看到源码标签。
- CSS 值：浅色 黄 rgba(255,213,79,.55)、红 rgba(255,113,106,.42)、蓝 rgba(100,181,246,.45)、绿 rgba(102,187,106,.42)、紫 rgba(186,104,200,.35)；深色约 .30–.34；`padding 0.06em 0.18em`、r4、`box-decoration-break: clone`（`src/App.css`）。

## 详见

`PLAN.md` §108、`README.md`「高亮笔（荧光笔）」、`scripts/highlight-check.mjs`、`scripts/highlight-accept.mjs`、[[日志-2026-12-27]]、[[踩坑-milkdown行内html高亮往返]]。
