---
title: 踩坑 · 电子书与 PDF 验收
tags: [踩坑, 电子书, PDF, 验收]
updated: 2026-12-28
---

# 踩坑 · 电子书与 PDF 验收（PLAN §132）

1. **PDF 选词后点工具区按钮，选区被 self 清空**：`PdfReader` 的 `document` `mouseup`/`keyup` 监听（`src/components/BooksDialog.tsx:792-803`）原本对所有 mouseup 都跑 `captureSelection`；点色点 / 「高亮」/「取消」时浏览器会收起文本选区 → `pendingRects` / `selectionText` 被清掉 → `saveHighlight` 首行 `if (!pendingRects || !selectionText || highlightBusy) return` 静默空跑，书架状态里始终没有高亮，界面上也没有报错。**修法**：`onUp` 里若 `e.target` 落在 `button, a, input, select, textarea, [role='button'], .kn-books-pdf-foot, .kn-books-reader-bar` 内直接 return（`BooksDialog.tsx:793-801`）；文本层内的 mouseup 照旧抓选区。下次：任何「先选区、后按钮」的浮层都要考虑聚焦 / 点击把选区收起。
2. **验收别点窗口四角**：`.kn-dialog-backdrop` 上有 `.kn-resize` 的手柄子树（`.kn-resize-NorthWest` 等）覆盖四角；Playwright `click({position:{x:5,y:5}})` 被拦截 30 s 超时。**修法**：用 `document.elementFromPoint` 在对话框左/右侧或上/下方找一个 `elementFromPoint` 命中 backdrop 自身的空白点再 `page.mouse.click(x,y)`（本次命中 `x≈33, y≈400`），并先断言找到了空白点。
3. **1420 端口被别的 worktree 占着**：本机 1420 的 vite 是 `D:\kn\.agents\worktrees\fix-vocab-usability` 起的（前端没有书架），`cargo build` 出来的 dev 版 `kn.exe` 打开的是 `http://localhost:1420` 所以看不到书架 UI、`window.__kn.books` 也不存在。**修法**：用 `pnpm exec tauri build --debug --no-bundle`（会立刻把 `dist/` 内嵌进 `src-tauri/target/debug/kn.exe`，页面 `http://tauri.localhost/`）；不去杀其他会话的 vite。跑验收前确认 exe 时间晚于 `dist/` 与最后一次前端改动。
4. **验收脚本等导入 toast 的时机**：`waitFor` 在点按钮前就调用会在按钮还没消失前通过，之后紧跟的断言拿到旧 toast；导入后应等目标 toast 文案（`已导入《测试之书》` 等）再继续；`setOpenFile` 替身是 `window.__kn.setOpenFile(() => Promise.resolve(path))`（传函数，不是字符串）。
5. **TXT 书名取文件 stem**：`测试之书.txt` 的书名是 `测试之书` 会和 EPUB 重名，夹具改用 `测试文本.txt`；PDF 书名是文件名 stem `books-probe`（`_books-probe.pdf` 夹具的 stem 是 `books-probe`）。
6. **`cargo test books:: --lib 2>&1 | Select-Object`**：退出码受 stderr 警告影响看似非 0，判定看 `test result: ok` 与通过数（10 passed）。

**相关**：[[决策-Sip功能直接复用与阅读收件箱]]、[[踩坑-剪藏自动标签与调试版内嵌前端]]、[[踩坑-生词反向导入与TSV验收]]。
