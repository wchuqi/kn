---
title: 踩坑-复用Sip的OPML与feed发现
tags: [踩坑, Sip, 阅读收件箱, Rust]
updated: 2026-12-27
---

# 踩坑 · 直接复用 Sip 的 OPML / JSON Feed / feed 发现

- **借用清单**：`rss_api.rs:1049` `discover_feed_url_from_html`、`rss_api.rs:637-760` `parse_json_feed`、`rss_api.rs:1278-1645` OPML 解析/导入/导出、`rss_xml.rs:clean_feed_noise`（精简版）。逐项记录在 `third_party/sip/README.md`，许可在 `third_party/sip/LICENSE`、`NOTICE.md`。
- **roxmltree 借用生命周期**：`Document::parse(&cleaned)` 的 `cleaned` 若在 `Err(_)` 分支里声明，文档借用活不过分支（E0597）；照 Sip 在分支外 `let retry;` 声明，再 `retry = clean_xml_noise(trimmed)`。`entry.site_url.map(...)` 部分移动后在 `opml_full_group(&entry)` 借用会 E0382，用 `.clone()` 或先算分组。
- **未转义 `&` 清洗**：只放行 `amp / lt / gt / quot / apos` 与 `&#...;`；裸 `&` 与未知实体变 `&amp;` 文本，别展开自定义实体。
- **JSON Feed 摘要回落**：条目只有 `content_text` 时摘要源要 `summary → content_html → content_text`，否则摘要为空；`version` 必须匹配 `https?://jsonfeed.org/version/`。
- **OPML 分组是字符串**：Sip 用 SQLite 文件夹表，KN 用 `ReaderFeed.group_name` 的 `" / "` 路径：导入拼 `parent / child`，导出按 `" / "` 拆回嵌套 `<outline>`；导入不抓取（用户点刷新才拉），只按 URL 小写去重、过滤伪协议。
- **网页发现 feed**：响应开头判断 `<!doctype html` / `<html>` 才去正则找 `<link rel="alternate" type="application/(rss+xml|atom+xml|feed+json)" href=...>`；`Url::join` 解析相对地址；`reader_add_feed` 必须用返回的 feed URL 算 feed id，否则首页 URL 会被存成订阅地址；前端按新增前后的 feed id 差找新订阅。
- **测试联动**：改 `is_asset_dir_name` 为 `(seg, asset_name)` 后 `space-check.mjs` 三处旧字符串断言要同步（553/556 → 556/556）；`reader-check` 里 Rust `#[test]` 计数改成 8。
- **验收**：调试版需 `cargo build` + `pnpm dev`，`reader-accept.mjs` 用本机 fixture `/blog`（link 指向 `/feed.json`）、`/no-feed`、`/feed.json`（`content_html` 超过 200 字才会直接用缓存预览，不回落抓原文）；OPML 导入走 `__kn.reader.importOpml`，UI 上再点刷新才更新列表。

## 详见

`PLAN.md` §111/§112、`third_party/sip/README.md`、`src-tauri/src/reader.rs` 的 8 个单测、[[决策-Sip功能直接复用与阅读收件箱]]、[[日志-2026-12-27]]。
