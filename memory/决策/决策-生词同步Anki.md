---
title: 决策-生词同步Anki
tags: [决策, Sip, 摸鱼背单词, Anki, 生词]
updated: 2026-12-28
---

# 决策 · 摸鱼背单词生词同步到 Anki（Sip P2 词汇收尾的一步）

## 决定

- 直接改编 Sip `ext/sip-native/src/book_ai.rs:1308-1441` 的 AnkiConnect 客户端（`anki_invoke` / `ensure_anki_model` / `anki_sync`）与 `src/components/SettingsAnkiCard.tsx` 的交互，在 KN「摸鱼背单词」管理面板落地**手动**同步：`src-tauri/src/vocab_anki.rs` + `VocabManager` 的「同步生词到 Anki」区。
- 只做单向、手动的 AnkiConnect 推送：默认 `http://127.0.0.1:8765`、牌组 `KN · 生词本`、模型 `KN Vocabulary`、标签 `kn-vocab`；笔记字段 `Word` / `Meaning`（中文释义，有音标时换行附 `/<ipa>/`）/ `Context`（`vocab::vocab_examples(word)` 首条英文原句）；`allowDuplicate: false`、`duplicateScope: "deck"`；`anki_request` 固定 `version: 6`。
- 同步链路：`test_only` 只发 `version`（测试连接）；否则 `createDeck → modelNames →（缺模型才）createModel → canAddNotes → addNotes`，成功后把地址 / 牌组写回 `vocab/state.json`，失败路径不覆盖已存配置。没有新增 Cargo 依赖（复用 `reqwest` / `serde_json`）。
- 前端只有点「测试连接」「同步生词到 Anki」才 invoke；打开管理面板、背词、看卡面不发请求。`#kn-vocab-anki-url` 的 placeholder 不写 `http://`（前端不能出现协议字面量，`vocab-check` 用正则守着「前端无网络请求」）。
- 不做：FSRS 复习进度回写、自动定时推送（`.apkg` 牌组包离线导出已在 PLAN §125 补做，见 [[决策-生词导出apkg牌组包]]；Anki → KN 反向导入与 TSV 导出 / 导入已在 PLAN §131 补做，见 [[决策-生词反向导入与TSV]]）。用 Anki 桌面端而非移动端同步；需要用户装 AnkiConnect 插件 2055492159。

## 为什么

- 用户要求按 `Sip-调研与移植.md` 路线继续移植 Sip 功能；P2「词汇」里生词本 + FSRS 已由「摸鱼背单词」落地，AnkiConnect 是 Sip 生词工作流的出口，且只需一个本机 HTTP 插件、无需云服务或账号。
- 保持「摸鱼背单词」此前对用户的承诺——纯本地离线：同步做成显式按钮而不是后台自动推送，开面板与学习流程零网络；地址与牌组只进 `vocab/state.json`，不进笔记库、不进 Git。
- KN 生词卡片本身就是 `word / meaning / ipa` 加例句库，直接映射成 Sip 同名字段与 `canAddNotes` 去重，避免重复造模型、也避免重复笔记。

## 出处

- `src-tauri/src/vocab_anki.rs`（模块头标 `PLAN §122`）、`src-tauri/src/vocab.rs`（`anki_url` / `anki_deck` / `save_anki_config`）、`src-tauri/src/lib.rs`（`mod vocab_anki` 与命令注册）。
- `src/lib/vocab.ts`（`AnkiSyncResult`、`vocabAnkiSync`）、`src/components/VocabWindow.tsx`（:634 起 `testAnki` / `syncAnki`，:1020 起面板区，footer 文案「纯本地离线 · 生词可手动同步到 Anki」）。
- 文档：`PLAN.md` §122、`README.md`「同步生词到 Anki」、`third_party/sip/README.md`、`Sip-调研与移植.md` §4.10。
- 验收：`cargo test vocab_anki` 6 passed、`scripts/vocab-anki-check.mjs` 22/22、`scripts/vocab-anki-accept.mjs` 36/36。
