---
title: 决策-生词反向导入与TSV
tags: [决策, Sip, 摸鱼背单词, Anki, apkg, TSV]
updated: 2026-12-28
---

# 决策 · 摸鱼背单词的 Anki → KN 反向导入与 TSV 导出 / 导入（PLAN §131，Sip P2 词汇收尾）

## 决定

- 按 `Sip-调研与移植.md` 路线把 Sip P2「词汇」最后两项补齐：**Anki → KN 手动反向拉取**与**TSV 导出 / 导入**，并顺带补上从本机 `.apkg` 导入。直接改编 Sip `ext/subcast-core/src/vocab.rs:476-506 to_csv`、`ext/sip-native/src/knowledge.rs:878-885 export_vocab_csv` 的 10 列词表、`ext/subcast-core/src/anki.rs` 的牌组包读写口径、`ext/sip-native/src/book_ai.rs:694-810` 的 `findNotes → notesInfo` 拉取流程，不净室重写（`LICENSE.md`）。
- Rust 三个新模块（均标 `PLAN §131`）：
  - `src-tauri/src/vocab_reverse.rs`：`vocab_anki_pull(url, deck)`（固定合并进「Anki 导入」词本，`ANKI_IMPORT_BOOK_ID = "custom_anki_import"`，重复拉取不新建第二本）、`vocab_anki_import(path, name)`（`.apkg` → `vocab_apkg_read::read_apkg_words`，`.tsv/.csv/.txt` → `vocab_tsv::parse_tsv`，新建自建词本并切过去）、`vocab_anki_tsv_export(path)`（已学卡片写成 10 列 TSV）。命令在 `src-tauri/src/lib.rs:953-955` 注册。
  - `src-tauri/src/vocab_tsv.rs`：`TSV_HEADERS` 10 列 `Word,IPA,Meaning,Context,Sentence,Translation,Show,Episode,Time,Added`、UTF-8 BOM、`\n`、`tsv_cell` 引号加双写；`parse_tsv` 自动判首行 tab / 逗号表头、兼容 Sip CSV、支持引号内换行、无表头逐行、`#` / `//` 注释、去 HTML、小写去重。
  - `src-tauri/src/vocab_apkg_read.rs`：手解 ZIP（EOCD → 中央目录 → 本地头，method 0/8，`flate2` 既有），`rusqlite` 只读打开 `collection.anki2` / `collection.anki21`，从 `col.models` 取字段顺序，按 `\u{1f}` 拆 `notes.flds` 还原 Word / IPA / Meaning；不新增 Cargo 依赖。
- 边界：只有 `vocab_anki_pull` 走 `reqwest`（复用 `vocab_anki.rs` 的 `anki_client` / `anki_invoke` / `parse_anki_response` / `resolve_anki_config`）；TSV 导出 / 导入与 `.apkg` 读取只读写本机文件。**反向导入不写 `state.cards`**：已学词只更新释义 / 音标，FSRS 字段（stability / difficulty / due / reps / state / added）原样保留；新词 `reps = 0`。不做：同步 FSRS 复习进度（仍未移植）。
- 前端：`VocabWindow.tsx`「同步生词到 Anki」区新增「从 Anki 导入」「导出 TSV」「导入 .apkg / TSV」三个按钮与状态行（:1401 / :1424 / :1434、提示文案 :1458）；`src/lib/vocab.ts` 加 `vocabAnkiPull` / `vocabAnkiImport` / `vocabAnkiTsvExport`；`src/lib/saveDialog.ts:20-24` 加 `setOpenFile` / `pickOpenPath`（默认 `plugin-dialog` 的 `open`）；`window.__knVocab` 验收钩子加 `setOpenFile` / `pullAnki` / `importAnki` / `tsvExport`（`VocabWindow.tsx:154-183`）。

## 为什么

- Sip P2 词汇只剩反向导入与 TSV 没做（`Sip-调研与移植.md` 路线图）；补齐后 KN 与 Anki 之间两个方向都有出口：正向有 AnkiConnect 同步（§122）与 `.apkg`（§125），反向有拉取与 TSV / `.apkg` 导入。
- 继续守「摸鱼背单词」纯本地离线承诺：新增的导入 / 导出全部只走本机保存 / 打开对话框，只有用户点「从 Anki 导入」才访问 AnkiConnect，不把同步做成后台自动推送。
- TSV 用制表符而非 Sip 的逗号（Excel / 剪贴板更友好），但列头、10 列顺序、引号规则与 Sip 一致；`Added` 取首次评分时间，让导出的词表带学习日期。
- 自建词本 id 用 `vocab::safe_book_id`（中文保留），同名冲突加 `_2` / `_3`；`vocab-reverse-accept` 里按 `name` + `id.endsWith("_2")` 找第二本（不能取 `customBook`，那会拿到第一本）。

## 出处

- Rust：`src-tauri/src/vocab_reverse.rs`（模块头 `PLAN §131`、常量 :33-34、`merge_words` :74、`push_new_book` :131、`vocab_anki_pull` :289、`vocab_anki_import` :339、`vocab_anki_tsv_export` :398）、`src-tauri/src/vocab_tsv.rs`、`src-tauri/src/vocab_apkg_read.rs`；`vocab.rs:363` `schedule_card` 首次评分写 `next.added = now_ms`（:372）；`lib.rs:19-21` 模块与 :953-955 命令注册。
- 前端：`src/lib/vocab.ts:266-287`、`src/components/VocabWindow.tsx:154-183 / :856 起 / :1093-1160 / :1401-1458`、`src/lib/saveDialog.ts`。
- 文档：`PLAN.md` §131（:2820 起）、`README.md`「Anki → KN 反向导入与 TSV」（:81）、`third_party/sip/README.md`（:69-74 三行出处表与适配段）、`Sip-调研与移植.md` §4.14（:180）。
- 验收：`cargo test vocab`（`vocab_reverse` 3、`vocab_tsv` 4、`vocab_apkg_read` 3）、`node scripts/vocab-reverse-check.mjs` **36/36**、`node scripts/vocab-reverse-accept.mjs` **52/52**（报告 `samples/reports/vocab-reverse-accept.json`、截图 `samples/reports/vocab-reverse-accept.png`，支持 `KN_EXE=1`）。
- 踩坑见 [[踩坑-生词反向导入与TSV验收]]；相关决策 [[决策-生词同步Anki]]、[[决策-生词导出apkg牌组包]]、[[决策-离线预置配图库]]、[[决策-摸鱼背单词纯本地小窗与FSRS]]。
