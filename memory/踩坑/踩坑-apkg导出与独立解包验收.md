---
title: 踩坑-apkg导出与独立解包验收
tags: [踩坑, Anki, apkg, 验收, Node]
updated: 2026-12-28
---

# 踩坑 · `.apkg` 导出与真窗口独立解包验收

## 怎么避免

- **`cards` 的 INSERT 列数与自检字符串对齐**：`vocab_apkg.rs` 里 `cards` INSERT 是 18 列（`VALUES (?1,?2,?3,0,?4,-1,0,0,?5,0,0,0,0,0,0,0,0,'')`），`notes` 是 11 列；写 `vocab-apkg-check.mjs` 断言前先读源码对齐，否则 24/25 的假失败。
- **用标准库解包，不引第三方依赖**：Node 22.23.2 有 `node:zlib` 的 `inflateRawSync` 与 `node:sqlite` 的 `DatabaseSync`（会打一条 ExperimentalWarning），可以自写最小 ZIP 解包（读 EOCD、中央目录、本地文件头，校验 CRC32 / 压缩前后长度 / method 8 / UTF-8 flag 0x0800）后用 SQLite 只读打开 `collection.anki2` 做 `PRAGMA integrity_check`、查 `col.ver = 11`、模型 / 牌组 JSON、`notes` / `cards` 字段。`pwsh 2>&1` 会把 ExperimentalWarning 当错误流，退出码看起来是 1，判定通过看脚本自己打印的 38/38。
- **验收里「已学卡片」的来源不同**：前端快照 `window.__kn.vocab.state().cards` 包含整本词本所有词（未学 `reps = 0`），而本机 `state.json` 只存学过的卡；比较用 `cards.filter(c => c.reps > 0)`。前端快照字段是 camelCase（`newToday`），`state.json` 字段要按实际文件读。
- **dev-profile `kn.exe` 启动后 CDP 先报 `about:blank`**：约 2 秒后才导航到 `http://localhost:1420/`（加载 vite dev 前端），验收等页面加载完再找 `window.__knVocab`；别用 `pnpm tauri build --debug`（会内嵌 `dist/`）。
- **验收保存框**：用 `window.__knVocab.setSaveFile(path)` 注入假的保存路径，`setSaveFile(null)` 还原；空字符串 / 纯空格走错误分支，不带扩展名的路径用于断言自动补 `.apkg`，带大写扩展名用于断言保持大小写。
- **PLAN 编号**：并行会话已占 §119–§123，§124 被「离线预置配图」代码引用，`.apkg` 导出用 §125。

## 相关

[[决策-生词导出apkg牌组包]]、[[日志-2026-12-28]]
