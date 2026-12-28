---
title: 踩坑-生词反向导入与TSV验收
tags: [踩坑, Anki, apkg, TSV, 验收, Node]
updated: 2026-12-28
---

# 踩坑 · 生词反向导入与 TSV 导出 / 导入验收

## 怎么避免

- **在持有 `VOCAB_LOCK` 时不能再调会再次加锁的函数**：`vocab_anki_pull` 初版在持锁段里调 `vocab::save_anki_config`，同线程第二次 `VOCAB_LOCK.lock()` 自锁死，命令永久挂起、前端回显与写盘都没发生。修法是在同一份 state 上直接改 `state.settings.anki_url` / `state.settings.anki_deck` 后 `vocab::write_state_raw(&state)`（仍持锁，见 `src-tauri/src/vocab_reverse.rs:321-331`）。`vocab_anki_import` 同样只在 `VOCAB_LOCK` 保护下读改写 state（:375）。
- **`Card.added` 此前从未在评分时写入**：`new_card` 只给它 0 / 序号，`schedule_card` 没设过，导致 TSV `Added` 列恒为空。修法是 `schedule_card`（`src-tauri/src/vocab.rs:363`）在首次评分时写 `next.added = now_ms`（:372），单测锁住「首次写入、再次不变」（:1185）。
- **自建词本 id 不是 `custom_<名称>` 的猜测形式**：实测 `push_new_book` 用 `safe_book_id(name)`，中文保留，同名词本第二本是 `custom_我的词表_2`。验收里按 `customBook` 会拿到第一本，找第二本要按 `name` + `id.endsWith("_2")`。
- **KN 自产 `.apkg` 的释义来自已学卡而非当前词本**：`.apkg` 导出走 `build_anki_notes(&state.cards, deck)`，读回时 aged 的释义是 Oxford3000 原释义（不是「Anki 导入」里更新后的释义）；验收断言取 `agedBefore.meaning`。
- **PLAN 编号与标题形式**：并入最新 `origin/main` 后本项为 **§131**（主线占用的 §130 归五项可用性修复，见 [[踩坑-功能并入main的PLAN编号冲突]]）；PLAN 标题都是 `## NNN.` 形式（如 `## 131.`），不是 `## §NNN`；`§131` 字样只出现在正文引用里，`vocab-reverse-check.mjs:350-352` 的锚点要用 `/^## 131\./m`。
- **验收来源不同**：`vocab-reverse-accept.mjs` 自起本机假 AnkiConnect（随机端口、只监听 `127.0.0.1`，支持 `KN_EXE=1` 连已启动调试版）；外部网络请求计数看脚本末尾打印的 `vocab-reverse-accept：通过 52/52`。`pwsh 2>&1` 把 `node:sqlite` 的 ExperimentalWarning 当错误流、退出码看似 1，判定看脚本自己的通过数。
- **dev-profile `kn.exe` 与 `pnpm dev`**：验收前确认 `src-tauri/target/debug/kn.exe` 已重建（`cargo build`），前端页面走 `http://localhost:1420/`；别用 `pnpm tauri build --debug`（会内嵌 `dist/`）。

## 相关

[[决策-生词反向导入与TSV]]、[[踩坑-apkg导出与独立解包验收]]、[[踩坑-Anki同步与假服务验收]]、[[日志-2026-12-28]]
