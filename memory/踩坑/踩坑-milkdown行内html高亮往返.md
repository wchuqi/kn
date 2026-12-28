---
title: 踩坑-milkdown行内html高亮往返
tags: [踩坑, 编辑器, 高亮笔]
updated: 2026-12-27
---

# 踩坑 · Milkdown 行内 HTML 高亮必须自己转 mark，序列化别用默认 toggleMark

## 现象 / 原因

1. **打开文档看到源码**：Milkdown commonmark 预设的 `html` 节点（`preset-commonmark/lib/node/html`）把行内 HTML 当原子节点，`toDOM` 只把 `node.attrs.value` 原样写进 `span[data-type="html"]`。直接写 `<mark class="kn-hl-yellow">字</mark>` 打开时显示为一串标签文字，不会变成格式。
   - 正确做法：写 remark 插件（`remarkHighlight`）把 mdast children 里成对的 `html` 节点折成一个 `knHighlight` 节点，mark schema 的 `parseMarkdown` 再 `openMark/closeMark`；配不上对的 `<mark>` 留原样。
2. **子节点格式被吃掉**：mark 的 `toMarkdown` 只调用 `state.withMark(mark, "knHighlight", undefined, { color })` 不够，还要在 `remarkStringifyOptionsCtx.handlers.knHighlight` 里返回带子节点内容的字符串——用 `state.containerPhrasing(node, { ...tracker.current(), before, after })`，否则 `<mark>` 里的 `**加粗**` 丢失或格式乱。
3. **换色叠成两层 / 同色不取消**：`toggleMark` 对同一 mark 类型只按类型看，不区分 attrs；这里要自己判断选区是否全是目标色：是则 `tr.removeMark(from, to, markType)`，否则先 `removeMark` 再 `addMark(markType.create({color}))`。
4. **只读视图没注册**：`ReadonlyDoc.tsx` 自己新建 Crepe 实例，忘了 `.use(highlightMark)` / `remarkHighlight` / handler 就会在复习页露出 `<mark>` 源码。
5. **验收清理 EBUSY**：`highlight-accept.mjs` 结束时 debug exe 还握着临时库 `.kn/memory.db-shm`，`rmSync` 立刻删会 EBUSY，脚本 exit 1；kill 后等 600 ms 再重试删除。

## 下次怎么避免

新增自定义 mark / node 时：先想清楚读入（remark 插件 → mdast 节点 → parseMarkdown）与写出（toMarkdown → handler）两条路，再检查所有 Crepe 实例（编辑 + 只读复习）是否都注册，最后用真窗口脚本走一遍「打开已有标记 → 涂色/换色/取消 → 保存 → 重开」。

## 详见

`PLAN.md` §108、[[决策-正文高亮笔与行内HTML存储]]、[[日志-2026-12-27]]。
