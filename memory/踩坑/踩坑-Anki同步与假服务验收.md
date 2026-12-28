---
title: 踩坑-Anki同步与假服务验收
tags: [踩坑, 验收, Sip, 摸鱼背单词, Anki]
updated: 2026-12-28
---

# 踩坑 · 生词同步 Anki 的假服务验收

- **前端不能出现 `http://`**：`vocab-check.mjs` 用正则扫 `VocabWindow.tsx` 等前端文件确认「前端无网络请求」。AnkiConnect 默认地址只留在 Rust 常量 `ANKI_DEFAULT_URL`，前端输入框 placeholder 写「留空用默认本机地址」；测试用的假地址只在验收脚本（node）里出现。
- **`.kn-vocab-footer` 只在队列背完（`current` 为空）才渲染**：要断言 footer 文案，先把每日新词 `#kn-vocab-daily` 改成 2 并 blur、学完队列再退出管理面板。
- **「今天学过多少」不是 `newToday`**：用 `reps > 0` 统计已学卡片，`newToday` 含义不同。
- **测试连接后再断言「卡片没变」**：点击前先记 `beforeTestCards`，别把卡片数写死成 1。
- **假 AnkiConnect 服务**：`scripts/vocab-anki-accept.mjs` 自起只监听 `127.0.0.1` 的 HTTP 服务，记录 `{path, action, version, params}`，维护 decks / models / modelDefs / notes；`/fail` 路径返回 `{result: null, error: "mock failure"}` 验证错误文案；连接拒绝用 `http://127.0.0.1:1`。验收报告写 `samples/reports/vocab-anki-accept.json`、截图 `vocab-anki-accept.png`。
- **并行会话改 vocab 旧断言**：本次跑 `vocab-check` 得 83/92，9 项失败是并行会话把例句库改成 21,384 词条 / 81,527 例句（3,889,180 字节）、`vocab_image.rs` 升到 `v3-sense`（`build_prompt` 多 `sense` 参数）、`vocab.rs` `MAX_EXAMPLES = 8`；判断方法是对 `vocab-check.mjs` / `vocab_image.rs` / `examples.json.gz` 看修改时间（晚于本会话），不越界改别人的文件。
- **AnkiConnect 验收注意 `canAddNotes` 与 `addNotes` 顺序**：首次同步是 `createDeck → modelNames → createModel → canAddNotes → addNotes`，二次同步模型已存在，是 `createDeck → modelNames → canAddNotes → addNotes`；断言动作序列要分开。
