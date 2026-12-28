---
title: 决策-Sip功能直接复用与阅读收件箱
tags: [决策, Sip, 阅读收件箱, 剪藏, 许可]
updated: 2026-12-27
---

# 决策 · Sip 功能直接复用代码并分期移植，首期做阅读收件箱

## 决定

- 用户 2026-12-27 给了 Sip 官网与 `sip-main.zip`，希望把 Sip 的功能都移植进 KN。最初按净室重做 P0；同日用户明确纠正：**KN 只自己用、不用于商业、不对外分发**，不要因为 AGPL 的对外义务自我设限——「该抄代码就抄代码，不要完全自我实现」。
- 策略改为：**个人自用范围内可直接复制、改写、移植 Sip 源码**（Rust 模块优先直接改编；Solid/TSX 界面按 React 对照移植），保留 Sip 的 `LICENSE` / `NOTICE.md` 于 `third_party/sip/`，并在 `third_party/sip/README.md` 记录复制 / 改编的 KN 文件与 Sip 出处行号。仓库根 `LICENSE.md` 写明个人自用说明；`AGENTS.md` 红线新增 Sip 源码可复用条目。
- 工程边界仍保留（不是许可限制）：KN 仍是 Tauri 2 + React 19 + Milkdown；不把整个 NSH / WKWebView 壳、ASR 模型等重内核塞进来；不改名 Sip、不用 Sip 品牌图标。若将来对外分发，需重新评估 AGPL 义务或替换相关部分。
- 分期路线不变：P0 阅读收件箱（本版已完成）→ P1 订阅接入（OPML 导入/导出、网页自动发现 feed、JSON Feed、剪藏图片本地化、站点图标与元数据、剪藏可选标签、已读视图已完成；剩余全局快捷键 / 浏览器扩展 / 自动提取标签；语言部分见 P2）→ P2 双语/词典/FSRS → P3 电子书/PDF → P4 音视频/播客 → P5 今日简报/连接器 → P6 AI 创作/同步/MCP。路线写在根 `Sip-调研与移植.md`，PLAN §110/§112/§115/§116。
- 数据仍放 `<库>/.kn/reader.json`；剪藏写到 `<库>/剪藏/<标题>.md`（frontmatter `title` / `source` / `date` / `tags: [剪藏, …用户标签]`，同名自动编号）；OPML 分组存 `ReaderFeed.group_name`（`"父 / 子"`），导出还原嵌套 outline、只导 http(s)。

## 为什么

- 个人本地自用不对外分发，不必承担 AGPL 的对外提供源码义务；从零重写 Sip 的大模块既慢又丢细节，直接改编更划算。
- Sip 体量大（446 个 Rust 文件 / 25.5 MB 原生层、235 个组件、ASR/PDF 重排/书引擎、SQLite/FTS5），全盘搬壳不现实也无法在 KN 维护；先把 RSS/Atom/JSON Feed 订阅、OPML、网页发现与剪藏 → Markdown 打通（对 `.md` 知识库最实用）。
- KN 仍以 `.md` 文件、Milkdown、记忆曲线、AI 设置为第一等公民。

## 关键约定

- 抓取只在 Rust 侧（避免 WebView CORS），只接受 http/https，超时 25 s、8 MB 上限；发现网页里的 feed 时存真正的 feed 地址；网页无 link 时给中文错误。
- 每个订阅最多 80 条；刷新按条目 id 合并并保留已读和正文缓存；条目按 `publishedMs` 倒序、无日期最后。
- OPML 导入只写订阅列表不网络抓取；按 URL 小写去重；过滤 `javascript:` / `wechat-mp://` 等伪协议；不覆盖已有条目与已读。
- 文件名清洗只处理 ASCII 非法字符；Windows 全角冒号合法不替换。
- 剪藏图片本地化（PLAN §115）：正文远程图片下载到 `<库>/剪藏/assets/clip-<8位>/img-NN.<ext>`，Markdown 改写为相对路径 `assets/clip-<8位>/img-NN.<ext>`；slug 用 KN 已有 FNV-1a 前 8 位（Sip 用 sha256）；原图优先、失败回退缩图、每篇最多 30 个不同地址、同地址只请求一次、单张 12 秒超时 / 10 MB 上限、只收图片响应、失败保留原远程地址并计数。进度事件 `reader-clip-progress` / `reader-article-progress` 带每次操作的唯一 token，是 KN 自加（Sip 没有）；预览 `ReadonlyDoc` 的 `docPath` 用 `clipAssetDocPath(vault, title)` 才能解析本地图片。
- 调试版验收用 `cd src-tauri && cargo build` + `pnpm dev`；`reader-accept.mjs` 用本机随机端口 HTTP 服务扮远端，不依赖外网。
- 站点图标不依赖外部 favicon 服务：订阅源声明的图标（RSS `<image><url>` / Atom `<icon>` / JSON Feed `icon`）优先，其次站点 origin 的 `/favicon.ico`，跳过 `FAVICON_SKIP_HOSTS`（同 Sip）；下载到 `<库>/.kn/reader-icons/feed-<hash>.<ext>`，前端用 `convertFileSrc` 走 Tauri asset 协议显示，失败或无图标回退首字母 6 色块（`feedSwatchIndex` 按 id 稳定分配，配色 KN 自定）。
- 剪藏标签：前端输入框 + `parseClipTags`（TS）与 `normalize_clip_tags`（Rust）同一规则（逗号 / 中文逗号 / 空白分隔、去 `#`、只留字母数字 `_ - /`、至少一个非数字、忽略大小写去重、最多 20 个、强制带「剪藏」），`reader_save_clip` 新增 `tags: Option<Vec<String>>`；`controller.saveClip` 透传标签供验收 / 调试用。
- 条目列表三态 `readState: "all" | "unread" | "read"`（旧 `unreadOnly` 仍兼容、`readState` 优先）。

## 详见

`PLAN.md` §110/§111/§112/§115/§116、`LICENSE.md`、`AGENTS.md`、`Sip-调研与移植.md`、`third_party/sip/README.md`、`scripts/reader-check.mjs`、`scripts/reader-accept.mjs`、[[日志-2026-12-27]]、[[踩坑-readability与rss解析]]、[[踩坑-复用Sip的OPML与feed发现]]、[[踩坑-剪藏图片本地化与只读视图图片解析]]、[[踩坑-订阅图标与剪藏标签]]。
