---
title: 踩坑-readability与rss解析
tags: [踩坑, 阅读收件箱, Sip, Rust]
updated: 2026-12-27
---

# 踩坑 · 阅读收件箱（Readability / RSS / 剪藏落盘）

- **`StrTendril` 进 `htmd`**：`dom_smoothie::Readability::parse()` 的 `Article.content` 是 `StrTendril`，先 `.to_string()` 再交 `htmd::HtmlToMarkdown`；转换器用 `LazyLock` 建一次复用。API 形如 `Readability::new(html, Some(url), Some(Config { strict_visibility: true, ..Default::default() }))`。
- **RSS 星期写错**：`chrono::DateTime::parse_from_rfc2822` 会校验星期几（`26 Dec 2026` 的星期写错就 `None`）；先 RFC 2822，失败后取逗号后半段按 `%d %b %Y %H:%M:%S %z` 解析；再退 RFC 3339 与朴素日期时间。
- **去标签脚本残留**：手写 `html_to_text` 跳过 `<script>` / `<style>` 时，处于 skip 状态遇到 `<` 不能先推入输出；要先把 `<` 当作标签起点，等 `</script>` 的 `>` 关闭 skip，否则摘要里出现 `x()<`。
- **Windows 全角冒号**：`剪藏测试：第一篇` 的 `：` 是 U+FF1A，Windows 文件名合法，`sanitize_file_name` 只清 ASCII `: * ? " < > | \ /`；验收 fixture 若用全角冒号断言「冒号变空格」会假失败，fixture 改 ASCII 冒号才测到清洗。
- **只读预览复用**：`ReadonlyDoc` 是按 `markdown` 重建 Crepe 的；`ReaderDialog` 的 `key` 必须带文章 URL / 标题 / 正文长度，切换条目或剪藏时强制重建，否则旧正文残留。
- **cargo test --lib 的附件旧失败**：`unused_attachments` 在自定义默认目录名「图片」时仍把 `assets/` 当附件目录（`is_asset_dir_name(seg) || seg.eq_ignore_ascii_case(asset_name)`）。改为 `*.assets` 永远认，其余只认当前默认名（空串回落 `assets`），同时修 `cleanable_attachment_ancestors`；`cargo test --lib` 88 passed / 1 ignored。
- **验收环境**：调试版 `target/debug/kn.exe` 必须用 `cd src-tauri && cargo build`（加载 `localhost:1420`），先 `pnpm dev` 再跑 `reader-accept.mjs`；本机 HTTP fixture 起在 `127.0.0.1` 随机端口，收尾 kill 进程后等 600ms 再重试删临时库（`.kn/memory.db-shm` 占用）。

## 详见

`PLAN.md` §110、`src-tauri/src/reader.rs` 的 5 个单测、`scripts/reader-accept.mjs`、[[决策-Sip功能直接复用与阅读收件箱]]、[[日志-2026-12-27]]。
