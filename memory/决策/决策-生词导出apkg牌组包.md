---
title: 决策-生词导出apkg牌组包
tags: [决策, Sip, 摸鱼背单词, Anki, apkg]
updated: 2026-12-28
---

# 决策 · 摸鱼背单词导出生词为 Anki 牌组包（`.apkg`，Sip P2 词汇收尾）

## 决定

- 直接改编 Sip `ext/subcast-core/src/anki.rs`（schema 11 SQLite 列结构 `:139` 起、`MODEL_ID = 1731900000101` / `DECK_ID = 1731900000202`、`write` 的 `collection.anki2` + `media` ZIP 写法 `:70` 起、`strip_html` `:57` / `checksum` `:64`、`FRONT` / `BACK` / `CSS`），在 KN 新增 `src-tauri/src/vocab_apkg.rs` 与 `vocab_anki_export(path, deck)` 命令，前端在「摸鱼背单词」管理面板「同步生词到 Anki」区下方加「导出 .apkg 牌组包」按钮。
- 与 §122 AnkiConnect 同步完全独立：本模块只写本机文件，不访问任何网络、不要求 Anki 运行、不新增 Cargo 依赖（CRC32 / SHA-1 / ZIP 结构写在文件内，SQLite 用既有 `rusqlite`，DEFLATE 用既有 `flate2`）。
- 固定 `APKG_MODEL_ID = 1_731_900_000_101` / `APKG_DECK_ID = 1_731_900_000_202` / 标签 `kn-vocab`；模型 `KN Vocabulary` 三字段 Word / Meaning / Context、单模板 Recognize（正面 `{{Word}}`，背面 `{{Word}}` + `{{Meaning}}` + `{{Context}}`）；GUID `kn-vocab:<小写词>`，重复导入 Anki 按 GUID 更新已有笔记而不是产生重复卡片；牌组名取管理面板设置（默认 `KN · 生词本`）。
- `Meaning` 带 `/<ipa>/`、`Context` 取 `vocab_examples(word)` 首条例句（复用 `vocab_anki::build_anki_notes` 的字段来源），只导出小写去重后的已学卡片；空词库直接报错不落盘；保存路径缺 `.apkg` 自动补、空路径提示「请选择 .apkg 的保存位置」。
- 不做：同步 FSRS 进度（Anki → KN 反向导入与 TSV 导出 / 导入已在 PLAN §131 补做，见 [[决策-生词反向导入与TSV]]）。Sip 的 8 字段（含 IPA / Sentence / Translation / Source / Audio）不照搬，沿用 §122 的三字段。

## 为什么

- 用户要求按 `Sip-调研与移植.md` 路线继续 P2「词汇」；AnkiConnect 同步需要打开 Anki 并安装插件，而 `.apkg` 导出零配置、可离线、能直接拖进 Anki 桌面端 / AnkiMobile / AnkiDroid，是生词出口的另一半。
- 保持「摸鱼背单词」纯本地离线的承诺：导出只走本机保存对话框，写用户选的路径；没有任何后台请求。
- 复用 §122 的字段拼法避免两套笔记模型不一致；固定 id 与 GUID 让重复导出 / 重复导入幂等。

## 出处

- `src-tauri/src/vocab_apkg.rs`（模块头标 `PLAN §125`）、`src-tauri/src/lib.rs`（`mod vocab_apkg` 与 `vocab_apkg::vocab_anki_export` 注册）、`src-tauri/src/vocab_anki.rs`（复用 `build_anki_notes` 的字段来源）。
- `src/lib/vocab.ts`（`AnkiExportResult`、`vocabAnkiExport`）、`src/app/controller.ts`（`__kn.vocab.ankiExport`）、`src/components/VocabWindow.tsx`（`exportAnkiApkg`、按钮、`#kn-vocab-anki-export-message`、`window.__knVocab.exportApkg` 验收钩子）。
- 文档：`PLAN.md` §125、`README.md`「导出 `.apkg` 牌组包」、`third_party/sip/README.md`、`Sip-调研与移植.md` §4.12。
- 验收：`cargo test vocab_apkg` 3 passed、`scripts/vocab-apkg-check.mjs` 25/25、`scripts/vocab-apkg-accept.mjs` 38/38（报告 `samples/reports/vocab-apkg-accept.json`、截图 `samples/reports/vocab-apkg-accept.png`）。
