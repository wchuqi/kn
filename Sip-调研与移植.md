# Sip（细品）调研与移植到 KN

用户 2026-12-27 给了官网 `https://sip.qiaomu.ai/` 与源码包 `sip-main.zip`（v0.5.8），希望把
Sip 的能力「都复制移植到 KN」。这份文档记录**看清了什么、能怎么搬、先搬了哪一块、剩下按什么顺序搬**。

## 一、先看清 Sip 是什么

源码包（`C:\Users\xywan\AppData\Local\Temp\sip-inspect\sip-main`，只读隔离解压）实测：

| 项 | 数字 / 事实 |
| --- | --- |
| 源码包 | 1558 个条目，约 35.8 MB（zip） |
| 原生壳 | Native Shell（NSH 0.11.1）+ Rust；`ext/sip-native` 446 个文件、25.5 MB，另有 `ext/subcast-core` |
| 界面 | 235 个 TSX / Solid Signals 组件，约 5.5 MB；`JokaThemes` 等单文件数百 KB |
| 阅读内核 | 内嵌 WKWebView 书引擎（foliate-js / pdfjs / marked），仅 macOS 有离屏 WKWebView 兜底抽取 |
| 数据 | SQLite + FTS5（`qiaomu_sources` / `personal_feeds` / `articles` / `read_state` / `bookmarks` / `highlights` / `known_words`…） |
| 许可 | 自有代码 AGPL-3.0-only；第三方许可见 `NOTICE.md` |

Sip 的能力面很宽（README 的「核心能力全景」）：

1. **今日细品与探索发现**：每日 3+10 简报、往期合订本、播客化早报、按主题/作者/节目预览后订阅 RSS。
2. **全模态订阅与剪藏**：RSS / Atom / OPML、14+ 社交连接器（X / 微博 / 即刻 / 知乎 / Bluesky / Reddit /
   GitHub / Substack / Mastodon / V2EX / Threads / B 站 / YouTube）、Hacker News 精读、Obsidian 本地库订阅、
   三层网页正文抽取、全局静默剪藏。
3. **播客与视频精听**：Apple Podcasts / YouTube / B 站 / TED / 本地音视频转写、离线 Qwen3-ASR / 云端转写、
   双语字幕点词、跟读评分、A4 PDF 导出。
4. **电子书与 PDF**：EPUB / PDF / MOBI / AZW3 / CBZ / TXT / MD，PDF 四视图与无损批注导出、
   EPUB 整章内联双语、有声书同步、Calibre / Kindle / KOReader 互通。
5. **双语与英语**：6 引擎翻译、8 级难词高亮、长难句剖析、Illustrated dictionary（Word Atlas）与真人发音、
   FSRS 闪卡 + 拼写 + AnkiConnect。
6. **AI 与产出**：可溯源 `[S1]` 伴读、思维导图 / SVG / HTML / 信息图 Artifact、对话生图、
   多比例知识卡片、1080p 讲解视频、48 款金句海报、9 大场景路由（可复用本机 CLI Agent）。
7. **底座与生态**：WebDAV / 云盘同步、内嵌本机 MCP Server、CLI、浏览器扩展（Chrome / Safari）、5 套主题。

## 二、源码复用授权：个人自用，直接抄 / 改 Sip 代码

用户 2026-12-27 明确：KN **只自己用，不用于商业、不对外分发**；不要因为第三方许可的对外义务而自我设限——该抄代码就抄代码，不必净室重写。KN 的许可与使用说明见 `LICENSE.md`，Sip 的许可文件随附在 `third_party/sip/`（`LICENSE`、`NOTICE.md`）。

- **许可边界**：Sip 自有代码是 AGPL-3.0-only，它的强制义务（提供对应源码等）在对外分发 / 网络交互时触发；纯个人本地自用不对外分发。本仓库按个人自用处理；以后如果把 KN 对外发布，需要重新评估 AGPL 义务（随附许可与对应源码）或替换相关部分。
- **怎么复用**：`ext/sip-native/src` 里的 Rust 模块（如 `rss_api.rs` 的 OPML / feed 自动发现 / JSON Feed、`rss_xml.rs` 的容错、`rss_db.rs`、`readability.rs` 等）**优先直接复制、改写**进 KN 后端，并在复制处标注出处；Sip 的 UI 是 Solid Signals / TSX（KN 是 React），组件按需对照移植思路与文案，不要求从零设计。新增的复制代码在 `third_party/sip/README.md` 记清单。
- **仍然保留的工程边界**（不是许可限制）：KN 仍是 Tauri 2 + React 19 + Milkdown；不把整个 NSH / WKWebView 壳与 ASR 模型等重内核原样塞进来（跑不起来 / 维护不了）；KN 名称、图标、品牌保持 KN 自己的，不改名 Sip、不沿用 Sip 品牌素材。每一项功能仍以 KN 的 `.md` 文件、Milkdown 编辑器、记忆曲线、AI 设置为第一等公民。

## 三、分期路线图（按「对 Markdown 知识库收益最大、依赖最少」排序）

| 期 | 内容 | 状态 |
| --- | --- | --- |
| **P0 阅读收件箱 v1** | RSS / Atom / RDF 订阅、条目列表、已读/未读、筛选、刷新、移除；网页 URL 正文抽取 → Markdown；只读预览；一键存到库内 `剪藏/` 目录（带 frontmatter 与来源）。 | **2026-12-27 已落地本版** |
| P1 订阅与剪藏增强 | **已做**：OPML 导入 / 导出（按 URL 去重、保留嵌套分组、纯文本订阅列表、过滤伪协议）；网页首页自动发现 feed（`<link rel="alternate">` 的 RSS / Atom / JSON Feed）；JSON Feed 1.0 / 1.1；剪藏图片本地化（正文图片下载到 `剪藏/assets/clip-<8位>/` 并改写相对路径，带抓取进度事件）；站点图标与元数据（订阅图标下载到 `.kn/reader-icons/` 并经 asset 协议显示，无图标显示首字母 6 色块，站点描述进悬停提示）；剪藏时可选标签（归一后写入 frontmatter `tags`）；已读归档视图（条目列表「全部 / 未读 / 已读」三态切换）；**剪藏自动标签建议**（预览后按库内已有标签 + 15 组双语主题词典推荐最多 3 个，点一下追加进输入框，直接改编 Sip `src/utils/tagSuggestions.ts:17-122`）；**全局快捷键**（静默剪藏剪贴板 `Ctrl+Alt+O`、剪贴板链接直读、唤起 / 隐藏主窗、全局命令面板、唤起摸鱼背单词小窗，直接改编 Sip `src/utils/globalShortcuts.ts` / `globalClipper.ts` 与设置页组件）。**浏览器扩展**（2027-01-01，见 PLAN §151，`extensions/kn-extension/`、`src-tauri/src/reader.rs` 的 `reader_clip_from_extension`、`src-tauri/src/mcp.rs` 的 `POST /api/clip`）：Chrome MV3 扩展「KN 剪藏」，把当前网页或选中文字剪藏到本机 KN 知识库（只连 127.0.0.1 的 MCP 服务，Bearer 读写令牌，写 `剪藏/<标题>.md`，tags: [剪藏, 浏览器扩展]）；不搬 Sip 扩展的侧边栏伴读 / 双语翻译 / 划词词典 / 悬浮球 / 视频字幕 / 独立模型 / IndexedDB 离线同步。自动提取目前只做「推荐」、不自动替你写入标签。 | **主体完成（2026-12-27），浏览器扩展（2027-01-01）已完成** |
| P2 双语与词汇 | **已做**：段落双语对照（阅读收件箱预览「原文 / 双语 / 仅译文」三态，复用写作模型按批翻译、本地缓存、错误重试与取消，直接改编 Sip `src/utils/bilingual.ts` 与 `walk_translation.rs`）；生词本 + FSRS（独立「摸鱼背单词」已落地：41 套词本、FSRS-6 调度、真人例句、单词配图，见 PLAN §113–§120）；生词手动同步到本机 AnkiConnect（管理面板「测试连接」「同步生词到 Anki」，三字段模型、`canAddNotes` 去重，直接改编 Sip `book_ai.rs:1308-1441`，见 PLAN §122）；**划词翻译与离线词典**（只读预览选区浮层：英文词条先查本地词本 / 我的生词本 / 真人例句库，再调写作模型给语境义；整句与中文选区直译；复制译文、一键加入生词本、`Esc` 只关浮层，直接改编 Sip `SelectionTools.tsx` / `WordCard.tsx` / `book_ai.rs:694-810`，见 PLAN §123）；**Anki 文件导出 `.apkg` 牌组包**（管理面板「导出 .apkg 牌组包」：固定模型 / 牌组 id、`kn-vocab:<小写词>` GUID，离线写本机 schema 11 包，不装 AnkiConnect 也能导出、不访问网络，直接改编 Sip `ext/subcast-core/src/anki.rs`，见 PLAN §125）；**免费翻译引擎**（哔哩哔哩 Index / 微软 / Google2 / 谷歌直连 / Yandex / DeepL 六个免密钥端点，失败自动回退与 300 秒冷却，双语对照与划词翻译可在 AI 设置里切换，直接改编 Sip `ext/subcast-core/src/translate*.rs`，见 PLAN §126）；**Anki → KN 反向导入与 TSV**（管理面板「从 Anki 导入」「导出 TSV」「导入 .apkg / TSV」：`findNotes → notesInfo` 拉回牌组笔记合并进「Anki 导入」且不改已学词 FSRS 进度、10 列 TSV 导出（BOM、Added 本地日期）、本机 `.apkg` / TSV 导入建自建词本，程序内手解 ZIP + `rusqlite`，读取不联网，直接改编 Sip `book_ai.rs:694-810` / `anki.rs` / `vocab.rs:476-506 to_csv` / `knowledge.rs:878-885 export_vocab_csv`，见 PLAN §131）。 | **主体完成（2026-12-28）** |
| P3 电子书与 PDF | **已做**：EPUB / TXT / PDF 导入为库内可读条目（状态存当前库 `.kn/books.json`，库内副本与封面存 `.kn/books/`，不进 Git）；EPUB 手解 ZIP + `htmd` 转 Markdown、TXT 自动解码分章、封面提取与回退；书架对话框与阅读器（目录翻章 / 翻页、缩放、返回位置、进度写回 `lastCfi`/`lastPage`/`progressFraction`）；PDF 文本层选择 + 五色高亮（复用 `kn-hl-*` 色板，仅存状态不写回 PDF 原件）；暂不做 Sip 的 PDF 重排与版式模型。 | **主体完成（2026-12-28）** |
| P4 音视频与播客 | **已做**：播客 RSS / Atom / JSON Feed 的 `enclosure` 播放（阅读收件箱条目显示「播客 时长」，预览头部原生 `<audio controls>` 播放条，`itunes:duration` 解析）；转写稿导入为时间戳笔记（左侧「转写稿」区导入本地 SRT / VTT / 播客转写 JSON / YouTube 字幕，或抓取条目 `<podcast:transcript>` 声明的字幕：解析清洗、去音乐 / 掌声 / 幻觉词、滚动字幕去重、缩写安全分句与重分段，写 `剪藏/<标题>.md`，frontmatter 带「剪藏」+「转写稿」标签、来源 / 音频行、每段 `**mm:ss**` 时间戳，直接改编 Sip `ext/subcast-core/src/transcript.rs` 与 `subexport.rs` 的解析 / 断句 / 导出口径，见 PLAN §133）；暂不做本地或云端 ASR 识别，不搬 Qwen3-ASR 内核（语音转文字请用外部工具生成字幕后导入）。 | **主体完成（2026-12-28）** |
| P5 今日简报与连接器 | **已做**：今日阅读简报与离线探索目录（`briefing.ts`、`feedDirectory.ts`、BriefingDialog.tsx，见 PLAN §140）：基于未读 RSS 与库内笔记的「今日阅读」简报（状态行、未读精选、最近笔记、热门标签，存为 读报/今日阅读 YYYY-MM-DD.md），50 个离线内置订阅源的探索目录（分类 / 搜索 / 一键订阅，点订阅才联网抓取），从简报点「阅读」直达收件箱条目。**Hacker News 精读**（2027-01-01，见 PLAN §141，`src-tauri/src/hn.rs`、`src/lib/hn.ts`、HnDialog.tsx，结构与评分口径改编自 Sip `ext/sip-native/src/hn.rs` / `hn_discussion.rs`）：五个公开榜单（热帖 / 最高分 / 最新 / Ask HN / Show HN）、帖子详情（自帖正文 / 原文链接 / 分数与作者）、高信号评论（最多 4 条，沿用 `score_comment` 口径）、完整评论树（OP / 回复 / 已删 / 信号，非顶层楼层默认折叠可展开）、存为 `剪藏/HN：<标题>.md`；不依赖登录态与 Sip 云服务，暂未移植 Sip 的 AI 总结 / 翻译 / 立场条 / 评论抓正文。**Obsidian 本地库只读订阅**（2027-01-01，见 PLAN §142，`reader.rs` 的 `reader_add_local_vault` / `scan_local_feed`、`ReaderDialog.tsx` 左栏「添加本地库…」、`scripts/obsidian-check.mjs` / `obsidian-accept.mjs`）：选任意 Markdown 文件夹或 Obsidian 库登记为只读订阅源（`obsidian://open?path=` 编码），扫 `.md` 与子目录、认 frontmatter 标题 / 标签 / `sip_read`、点开预览不抓链接、刷新只重扫本地不联网、不改写源笔记、导出 OPML 不含本地库。**社交连接器**（2027-01-01，见 PLAN §150，`src-tauri/src/social.rs`、`src/lib/social.ts`、`src/components/SocialDialog.tsx`）：标题栏「更多」→「社交连接器…」，五个公开、无需登录的社交源——Reddit（子版块热帖 / 用户投稿）、GitHub（仓库搜索按星数）、Bluesky（公开作者动态）、V2EX（热门 / 节点主题）、Mastodon（账号公开动态）；只读抓取公开 JSON，不登录、不读 Cookie、不写远端；左列条目、右列详情，「存为笔记」复用 `reader_save_clip` 写 `剪藏/社交：<平台> · <标题>.md`（tags: [剪藏, 社交]），「打开原帖」走系统浏览器；端点可用 `social_set_endpoints` 覆盖。Sip 的 X / 微博 / 即刻 / 知乎 / 小红书 / Threads / B 站 / YouTube 等需要登录态或第三方付费 API 的连接器不搬。 | **主体完成（2026-12-30），HN 精读、本地库只读订阅与社交连接器（2027-01-01）已完成** |
| P6 AI 创作与同步 | **已做**：**原文引用的 AI 伴读**（2027-01-01，见 PLAN §143，`src/lib/companion.ts`、`src/components/CompanionBar.tsx`、`src-tauri/src/ai.rs` 的 `companion_ask_stream`）：阅读收件箱正文预览下方可折叠的伴读栏，把原文切成 `[S#]` 段落连同提问与多轮历史交给写作模型流式回答；回答里的 `[S#]` 按本地段落核对——可查的滚动定位并高亮正文对应段落，查不到的标「未核实」；5 个快捷提问、停止、存为 `伴读/伴读 · <标题>.md`、打开已存笔记、未配写作模型提示；不碰写作面板的对话历史与正文 DOM。**思维导图 / SVG Artifact**（2027-01-01，见 PLAN §144，`src/lib/artifacts.ts`、`src/components/ArtifactCard.tsx`、`AiPanel.tsx`）：AI 回复里的 ```` ```mindmap ````（含 `markmap`）与 ```` ```svg ```` 围栏渲染成卡片——思维导图按 `#` 中心 / `##` 分支 / `###` 与列表子项现算左根右枝静态 SVG（深浅两套纸色与各 6 色分支色），SVG 图解先清洗（去脚本、`foreignObject`、事件属性、`javascript:` 链接与外部样式引用）；流式未闭合围栏也先出卡片并标「生成中…」，导出禁用；「复制代码」复制原始围栏，「导出 SVG」写入当前库 `图形/<标题>.svg` 并刷新文件树；AI 写作面板空对话新增「思维导图」「画成图」两个快捷按钮。解析与流式分段改写自 Sip `src/utils/aiArtifacts.ts`，布局、清洗与导出为 KN 自写。**知识卡片导出**（2027-01-01，见 PLAN §145，`src/lib/knowledgeCards.ts`、`src/lib/cardRaster.ts`、`src/components/KnowledgeCardsCard.tsx`、`AiPanel.tsx`）：AI 写作面板新增「知识卡片」快捷指令，模型返回 `{title, slides:[…]}` JSON（cover / point / summary，字段 `kicker` / `title` / `subtitle` / `bullets` / `quote` / `timestamp`）；容错解析（`<think>`、```json 围栏、前后说明文字、`cards` / `items` / `data` / `deck` / `pages` 包装与字段别名）改写自 Sip `ext/sip-native/src/card_ai.rs`，五比例尺寸（3:4 1080×1440 默认、4:5 1080×1350、1:1 1080×1080、16:9 1600×900、9:16 1080×1920）、CJK 与拉丁间距（盘古之白）与页脚品牌规则取自 `ext/sip-native/src/cards.rs`；排版与静态 SVG 渲染、三套纸色主题（宣纸 / 墨玉 / 青岚）、按字宽换行与标点禁则、要点区自动缩字、灯箱预览、五比例与主题切换、翻页为 KN 自写。导出走 WebView 离屏 canvas 光栅化 PNG + Rust `write_binary_file`，写进当前库 `卡片/<套标题>/NN-<卡片标题>.png`，全部导出时另写一份带 `tags: [知识卡片, 卡片]` 的伴随笔记并嵌入各页 PNG；不引新依赖、不拉外链字体。暂不做 Sip 的 48 款金句海报、AI 提炼引擎路由与跨设备分享码。**WebDAV 同步**（2027-01-01，见 PLAN §146，src-tauri/src/webdav.rs、src/lib/webdav.ts、src/components/WebDavDialog.tsx）：标题栏「更多」→「WebDAV 同步…」，每个库单独配置 RFC 4918 网盘（坚果云 / Nextcloud / 群晖 NAS / Alist / 自建预设）+ 远端目录 + 账号 + 钥匙串密码 + 自动同步间隔；同步只处理库里的 .md 笔记（.kn/、附件、隐藏目录、库根 README 不动），按 .kn/webdav.json 台账做上传 / 下载 / 远端删 / 本地删 / 冲突（本地保留 + 远端与本地各写 *.conflict-<时间戳>.md 冲突副本）；测试连接、立即同步、断开、清空台账与 15 秒定时自动同步。协议层改写自 Sip webdav_client.rs，台账、冲突与界面为 KN 自写。**MCP Server**（2027-01-01，见 PLAN §147，src-tauri/src/mcp.rs、src/lib/mcp.ts、src/components/McpDialog.tsx）：应用启动即在本机 127.0.0.1:41938（被占用退回临时端口）起 Streamable HTTP JSON-RPC 2.0 服务（MCP 2025-03-26），标题栏「更多」→「MCP Server…」看状态 / 两条令牌 / 8 个工具 / 自检 / 复制客户端配置 / 启动停止；只读令牌只看到 5 个只读工具、调写工具被拒，读写令牌可新建 / 追加 / 覆盖库内 .md 笔记（拒绝 ..、绝对路径、隐藏项与依赖目录）；资源 kn://vault/info / kn://notes/recent / kn://notes/tags，提示词 summarize_note / weekly_review；令牌存配置目录 mcp-tokens.json，发现文件 mcp-server.json；协议形状改写自 Sip mcp_server.rs / mcp_http.rs，工具与界面为 KN 自写。**CLI**（2027-01-01，见 PLAN §148，src-tauri/src/cli.rs、src-tauri/src/bin/kn-cli.rs）：独立 kn-cli 可执行文件（不启动窗口），复用 MCP 工具引擎：ault / list / search / ead / 	ags / 
ew / write / doctor / mcp（stdio JSON-RPC，默认只读、--write 开放写工具），全局 --vault / --json，库定位 --vault → KN_VAULT → 当前目录，退出码 0 / 1 / 2；命令行形态改写自 Sip cli/mod.rs 与 cli/cmd/ops.rs，Sip 的 20+ 子命令与 clap 未搬，手写参数解析、不新增依赖。 | **P6 六项（伴读、思维导图 / SVG Artifact、知识卡片、WebDAV 同步、MCP Server、CLI）均已完成（2027-01-01）** |

> 未完成就是未完成：P0 与 P1 的订阅 / 剪藏增强（OPML / 自动发现 / JSON Feed / 图片本地化 / 站点图标与描述 / 可选标签 / 自动标签建议 / 已读视图 / 全局快捷键）已完成；P2 已落地段落双语对照（`bilingual.ts`）、生词本 + FSRS（「摸鱼背单词」）、生词同步到本机 AnkiConnect（`vocab_anki.rs`）、划词翻译与离线词典（`selectionTranslate.ts`）、Anki 文件导出 `.apkg` 牌组包（`vocab_apkg.rs`）与 Anki → KN 反向导入 / TSV（`vocab_reverse.rs`、`vocab_tsv.rs`、`vocab_apkg_read.rs`）都已完成，免费翻译端点（`translate.rs`）也已完成，Anki 方向的「同步 FSRS 复习进度」也已完成（KN 自有实现，见 PLAN §149：`vocab_anki.rs` 的 `vocab_anki_sync_progress`，把已学词的 FSRS 到期日与 `kn-fsrs*` 进度标签写回 Anki 里已存在的卡片）；P3 电子书与 PDF（`books.rs`、`books.ts`、`BooksDialog.tsx`、`books.css`）也已完成导入、阅读、进度写回与 PDF 文本层高亮，暂不做 PDF 重排 / 版式模型；P4 音视频与播客已完成 enclosure 播放与转写稿 / 字幕导入为时间戳笔记（`transcript.rs`、`reader.rs`、`ReaderDialog.tsx`，见 PLAN §133），ASR 识别明确不做（不搬 Qwen3-ASR 内核）；P5 已落地今日阅读简报与离线探索目录（`briefing.ts`、`feedDirectory.ts`、BriefingDialog.tsx，见 PLAN §140）、Hacker News 精读（`hn.rs`、`hn.ts`、HnDialog.tsx，见 PLAN §141）与 Obsidian 本地库只读订阅（`reader.rs`、`ReaderDialog.tsx`，见 PLAN §142），社交连接器也已完成（五个公开连接器，见 PLAN §150）；P1 浏览器扩展也已完成（Chrome MV3 剪藏扩展，见 PLAN §151）；本地 / 云端 ASR 仍是待做（明确不做）（P6 六项：思维导图 / SVG Artifact 见 PLAN §144、知识卡片导出见 PLAN §145、WebDAV 同步见 PLAN §146、MCP Server 见 PLAN §147、CLI 见 PLAN §148，均已完成）。

## 四、本版已落地：阅读收件箱（P0）+ 订阅接入（P1 部分）

### 4.1 Rust 后端 `src-tauri/src/reader.rs`

- 状态：`<库>/.kn/reader.json`（隐藏目录，不进版本库、不进索引），结构 `ReaderFeed` / `ReaderItem` /
  `ReaderState`，serde camelCase 与前端一一对应。每个订阅最多保留 80 条，刷新时按条目 id 合并并**保留已读**。
- 抓取：复用 `reqwest`（超时 25 s、UA `KN/0.1`、上限 8 MB），只接受 `http` / `https`，
  拒绝 `file:` / `javascript:` 等非网页协议。
- 订阅解析：`roxmltree` 解析 RSS 2.0（`channel/item`）、Atom 1.0（`feed/entry`，`<link rel=alternate href>`）、
  RSS 1.0（RDF）；日期兼容 RFC 2822 / RFC 3339 / 常见朴素格式（星期写错时降级按日期时间解析）；
  摘要去 HTML 标签，正文用 `htmd` 转 Markdown（上限 24,000 字符）。
- 正文抽取：`dom_smoothie::Readability`（`strict_visibility: true`）+ `htmd` HTML→Markdown；
  标题为空退回域名；相对链接/首图按最终 URL 解析。
- 落盘：`<库>/剪藏/<清洗后的标题>.md`；同名自动编号 ` 2.md`、` 3.md`… 不覆盖；frontmatter 写
  `title`（JSON 字符串）、`source`、`date`、`tags: [剪藏]`，正文含 `# 标题`、`> 来源：[站点](url) · 剪藏于 …`
  与 Markdown 正文。
- 命令：`reader_state`、`reader_add_feed`、`reader_refresh_feeds`、`reader_remove_feed`、`reader_set_read`、
  `reader_fetch_article`、`reader_article_for_item`、`reader_save_clip`，全部在 `lib.rs` 注册；
  状态读改写由进程内 `Mutex` 串行化，网络请求不持锁。
- Rust 单测 5 个（`cargo test reader:: --lib` 5/5）：RSS/Atom 解析、非法格式/协议拒绝、正文抽取、
  剪藏落盘与状态合并保留已读、HTML 去标签与文件名清洗。

### 4.2 前端

- `src/lib/reader.ts`：纯函数（URL 清洗补全、日期、过滤/排序、未读数、订阅标题回落、文件名清洗、
  笔记相对路径、摘要预览、状态一句话）。
- `src/lib/bridge.ts`：8 个 `invoke` 包装与类型。
- `src/components/ReaderDialog.tsx`：三栏浮层——左栏添加/刷新/移除订阅与网页剪藏入口，中栏条目列表
  （搜索、只看未读、刷新、未读圆点、摘要），右栏用现有 `ReadonlyDoc`（Milkdown 只读视图）渲染正文；
  操作：存为笔记（写盘 → 刷新文件树 → 打开笔记 → 关对话框）、标为已读/未读、打开原文。
- `src/styles/reader.css`：沿用 `.kn-dialog` r10、输入框 r6、条目 r8；`APP` 挂载；标题栏「更多」菜单
  新增「阅读收件箱（订阅 / 剪藏）…」；`store.readerOpen`；`controller.openReaderDialog / closeReaderDialog`
  与 `__kn.reader.*` 调试口。

### 4.3 验收

- `node scripts/reader-check.mjs`：纯函数 + 前后端接线（111 项）。
- `node scripts/reader-accept.mjs`：真窗口 + 本机临时 HTTP 服务器充当远端（RSS / Atom / 三篇文章），
  覆盖添加订阅、非法 URL、条目排序、抽取正文、只读渲染、标已读、存为笔记、重开持久化、搜索 / 只看未读、
  刷新保留已读、添加 / 移除 Atom、网页剪藏、同名编号、Esc 关闭；截图 `samples/reports/reader-accept.png`，
  报告 `samples/reports/reader-accept.json`。

### 4.4 P1 订阅接入：直接复用 Sip 的 `rss_api.rs` / `rss_xml.rs`

用户 2026-12-27 授权直接复用后，以下三类功能从 Sip 源码**改编**进 `src-tauri/src/reader.rs`（逐项出处与 KN 适配差异见 `third_party/sip/README.md`，Sip 的 `LICENSE` / `NOTICE.md` 放在 `third_party/sip/`）：

- **网页自动发现 feed**：`discover_feed_url_from_html` 用正则匹配 `<link ... rel="alternate" ...>` 且 `type="application/(rss+xml|atom+xml|feed+json)"`，`href` 相对页面 URL 解析；`fetch_feed` 发现响应开头是 `<!doctype html` / `<html>` 时先发现 feed 地址再抓 feed，保存 / 刷新后订阅源地址是真正的 feed 地址。没有订阅链接时返回「该网页没有提供 RSS、Atom 或 JSON Feed 地址，请粘贴订阅链接」。
- **JSON Feed 1.0 / 1.1**：`parse_json_feed` 校验 `version`，支持 `url` / `external_url`、`title` 回落摘要 / 正文首行（80 字）、`authors[0].name`（及旧 `author.name`）、`date_published` / `date_modified`、`content_html` → Markdown / `content_text`、`summary`、数字或字符串 `id`；`parse_feed_content` 按开头 `{` 分流 JSON Feed 或 XML。
- **OPML 导入 / 导出**：`parse_opml` 把嵌套 outline 分组解析成 `parent_group` + `group_name`，合并成 `"父 / 子"` 路径；容忍 BOM、控制字符、未转义 `&`；带 `url=` 且没有子 outline 也认；也支持纯文本 / Markdown 链接列表。`import_opml_into_state` 按 URL 小写去重、过滤 `javascript:` / `wechat-mp://` 等伪协议、只添加订阅（不立即抓取，刷新才拉条目），不覆盖已有订阅的条目与已读。`export_opml` 只导出 http(s)，按 `" / "` 还原嵌套 `<outline>`，保留 `htmlUrl`，标题是「KN · 阅读收件箱 RSS 订阅」。`ReaderFeed` 新增 `group_name`（serde `groupName`）。
- **命令与界面**：`reader_import_opml`（返回 `{ state, added, skipped, total }`）、`reader_export_opml`（返回 XML 文本）；左栏新增「导入 OPML…」「导出 OPML」按钮（系统文件对话框，导出经 `writeTextFile` 落盘），订阅输入框支持粘贴网站首页（后端自动发现 feed）。`__kn.reader.importOpml / exportOpml` 供验收脚本用。
- **验收**：Rust 单测 8 个（新增 JSON Feed + feed 发现、OPML 分组 / 纯文本 / 脏 XML、OPML 往返 / 去重 / 伪协议过滤）；`reader-check` **136/136**；`reader-accept` **48/48**（本机假站点 `/blog` 的 `<link>` 发现 `/feed.json`、`/no-feed` 报错、JSON Feed 缓存正文预览、OPML 导入 1 新增 / 1 跳过 / 伪协议过滤、分组落盘、导出含 3 个 http(s) 订阅与嵌套分组、刷新后已读保留）。

### 4.5 P1 剪藏图片本地化 + 抓取进度事件

直接改编 Sip `web_clipper_images.rs` / `web_clipper.rs` / `readability.rs` 的图片本地化规则（逐项出处见 `third_party/sip/README.md`）：

- **图片本地化**：`localize_markdown_images` 用 mdast 定位正文里的图片节点，把远程图片下载到 `<库>/剪藏/assets/clip-<8位>/img-NN.<ext>`，并把 Markdown 改写为相对路径 `assets/clip-<8位>/img-NN.<ext>`；`[![缩略图](小图)](原图)` 优先下载原图、原图不是图片时退回缩略图；每篇最多 30 个不同地址、同地址只请求一次；单张 12 秒超时、10 MB 上限、只收图片响应（按魔数识别 PNG / JPEG / GIF / WebP / BMP / SVG，拒绝 HTML / JSON）；GitHub `blob` 图片地址自动换成 `raw`；失败的图片保留原远程地址并计数，不阻断其它图片。slug 用 KN 已有的 FNV-1a 哈希前 8 位（Sip 用 sha256）。
- **进度事件**：`reader_fetch_article` 发 `reader-clip-progress`，`reader_article_for_item` 发 `reader-article-progress`；事件 `{ token, stage, percent, done, total, saved, failed }`，`stage` 依次 `fetch`（5%）→ `extract`（35%）→ `images`（每张一次，`done/total`）→ `done`（100%）；前端每次操作生成唯一 token 并只认自己的事件，预览区显示「抓取中… N%」/「正在下载图片 N/M」，完成后 toast 与预览顶部摘要报「已本地化 N 张图片，M 张未下载」。
- **预览与落盘**：`ReadonlyDoc` 的 `docPath` 改为 `<库>\剪藏\<标题>.md`，预览里本地图片经 asset 协议直接显示；`ReadonlyDoc` 在 `attachAssetResolver` 后补 `assets.rescan()`，修好 `create()` 时已渲染图片不被解析的问题。存为笔记时正文里的图片已是相对路径，换库位置 / 换机器仍能找到。
- **验收**：Rust 单测 10 个（新增图片规则识别、mdast 收集与改写）；`reader-check` **151/151**；`reader-accept` **55/55**（本机假站点 `/clip-images.html` 带 2 张可下载图 + 1 张 404 坏图，实测进度文案、落盘字节、预览 asset 加载、存为笔记后的相对路径与编辑器解码显示）。截图 `samples/reports/reader-clip-images.png`。

### 4.6 P1 站点图标与元数据 + 剪藏可选标签 + 已读视图

- **元数据**：RSS `channel/description`、Atom `<subtitle>`、JSON Feed `description` 经 `feed_description` 去 HTML、压空白并截到 300 字后写入 `ReaderFeed.description`（前端 `feedTooltip` 把地址、分组、描述拼成订阅行悬停提示，出错时仍显示错误）。图标地址读自 RSS `<image><url>`、Atom `<icon>`、JSON Feed `icon`，相对地址按 `site_url` 用 `Url::join` 解析（`resolve_icon_url`）；`feed_icon_candidates` 先试声明的图标，再按站点 origin 猜 `/favicon.ico`，但跳过 `FAVICON_SKIP_HOSTS`（本机 / 内网 / feedburner / mp.weixin.qq.com 等，同 Sip `FeedGroups.tsx:41-47`）。
- **图标下载与显示**：`download_feed_icon` 8 秒超时、512 KB 上限、按魔数识别图片并拒绝 HTML / JSON，写到 `<库>/.kn/reader-icons/feed-<哈希>.<ext>`，换扩展名时先清旧文件（`remove_feed_icon` 在移除订阅时清掉图标）。前端 `feedIconPath` 拼绝对路径后走 `convertFileSrc`（Tauri asset 协议）显示真实解码的本地图片，`onError` 或没有图标时回退为 `feedMonogram` 首字母色块，`feedSwatchIndex` 按订阅 id 稳定分配到 `reader.css` 的 6 组 swatch 配色。
- **剪藏标签**：剪藏表单新增「剪藏标签」输入框，逗号 / 中文逗号 / 空白分隔；Rust `normalize_clip_tags` 与 TS `parseClipTags` 同一规则（去首尾空白与前导 `#`、只留字母数字 `_ - /`、至少含一个非数字字符、忽略大小写去重、最多 20 个、强制带「剪藏」），`clip_markdown` 把结果写进 frontmatter `tags: [剪藏, …]`，`readerSaveClip` 透传标签。参考 Sip `web_clipper.rs:872-890 collect_clip_tags`。
- **已读视图**：`ReaderFilter.readState` 支持 `"all" | "unread" | "read"`（旧字段 `unreadOnly` 仍兼容），中栏顶部三态按钮「全部 / 未读 / 已读」（aria-label「全部条目 / 只看未读 / 只看已读」），空态文案随之变化。
- **验收**：Rust 单测 12 个（新增订阅描述 / 图标 / 标签归一与 frontmatter 断言）；`reader-check` **183/183**；`reader-accept` **62/62**（假站点 `/feed.xml` 带描述与图标、`/atom.xml` 带 `<subtitle>` 与 `<icon>`、无图标的 JSON Feed 显示首字母色块「本」，订阅行 tooltip 含描述，左栏图标 `naturalWidth > 0` 且走 asset 协议，剪藏填 `#技术，读书, 2026, AI!` 落盘为 `tags: [剪藏, 技术, 读书, AI]`，新增「只看已读」「全部条目」两条筛选断言）。

### 4.7 P1 剪藏自动标签建议（直接改编 Sip `src/utils/tagSuggestions.ts`）

- **规则来源**：Sip 的 `CURATED_TOPICS`（`src/utils/tagSuggestions.ts:17-33`，15 组双语主题词典：AI / 大模型 / 芯片 / 产品 / 设计 / 编程 / 开源 / 创业 / 商业 / 效率 / 写作 / 播客 / 阅读 / 科学 / 投资）与 `suggestArticleTags(article, existingLabels, max = 3)`（`:70-122`）两段式：先复用库里已有标签，再用主题词典兜底；`stripHtmlFast`（`:46`）取前 1500 字正文片段；`matchesKeyword`（约 `:54-66`）对 1–3 位英文 / 数字词按词边界匹配。
- **KN 适配**（`src/lib/reader.ts:343-443`）：`CLIP_TOPIC_TAGS` 词典原样；`stripMarkupFast` 改去 Markdown 标记，取正文前 1500 字；`matchesClipKeyword` 同词边界策略；`suggestClipTags(article, existingLabels, attached = [], max = 3)` 的 `attached` 独立传入（已填标签 + 强制「剪藏」），`existingLabels` 来自 KN 标签索引（按使用频次排序，且索引会把标签小写化，所以库里已有 `ai` 时推荐沿用 `ai`）；Pass 1 查「标题 + 站点 + 作者 + 摘要 + 正文片段」，跳过长度 <2 的已有标签与已填标签；Pass 2 只查标题（避免正文顺带提到乱贴标签），同义词优先沿用库内大小写。
- **界面**（`src/components/ReaderDialog.tsx`）：剪藏表单的标签输入框下方，`tagSuggestions.length > 0` 时渲染 `.kn-reader-tag-suggest`（标题「推荐标签」+ 最多 3 颗 `button.kn-reader-tag-chip`）；chip **只显示标签名、不带 `#`**（aria-label 为 `添加标签 ${tag}`），点一下 `addClipTag` 按 `, ` 追加进输入框，忽略大小写判重；已填的（含 `ai` 与「剪藏」）不再出现。不自动改用户输入框，用户点谁才加谁。
- **样式**（`src/styles/reader.css`）：推荐区 gap 5px / margin-top 6px / 11px muted 标题；chip 高 22px、r6、1px `--kn-border-strong` 边框、透明底、muted、11.5px，悬停强调色边框 + `--kn-accent-soft` 底 + 强调色字。
- **验收**：`reader-check` **198/198**（新增 15 组词典同源、库内优先与大小写沿用、标题词典兜底、已填去重、词边界、长度 / 纯数字过滤、chip 不带 `#`、按钮接线）；`reader-accept` **68/68**（真窗口剪藏 AI 文章：推荐 `["ai","人工智能","大模型"]`，chip 文本无 `#`，逐颗点击按逗号追加、剩余建议递减到 0，落盘 `tags: [剪藏, ai, 大模型, 人工智能]`）。

### 4.8 P1 全局快捷键（直接改编 Sip `src/utils/globalShortcuts.ts` / `globalClipper.ts`）

- **规则来源**：Sip 的 `GLOBAL_SHORTCUT_DEFS`（`src/utils/globalShortcuts.ts:26`）与 `KeyCaptureResult`（`:92`）、`DEFAULT_GLOBAL_CLIP_SHORTCUT`（`src/utils/globalClipper.ts:14`）、`initGlobalClipNotifications`（`:59`）、设置页 `SettingsShortcutsPanel`（`src/components/SettingsShortcutsPanel.tsx:96`、`:316`）与 `ShortcutRecorderControl`（`src/components/ShortcutRecorderControl.tsx:98`）。
- **KN 适配**（`src/lib/globalShortcuts.ts`）：5 个动作 `clipClipboard`（静默剪藏剪贴板，默认 `Ctrl+Alt+O` 且默认启用）、`openClipboard`（剪贴板链接直读）、`toggleWindow`（唤起 / 隐藏 KN）、`openCommand`（全局速搜与命令面板）、`toggleVocab`（唤起摸鱼背单词），后四个默认留空；键位规范形沿用 `keymap.ts` 的 `Ctrl+Alt+O`，合法性要求至少 `Ctrl` / `Alt` 之一或单独 `F1`–`F24`，并拒绝 `RESERVED_KEYS`；冲突时两个动作互换；`classifyClipboardText` 把剪贴板文本分成空 / `http(s)` 链接 / ≥4 字符纯文本 / 太短不识别。
- **Rust 侧**（`src-tauri/src/global_shortcuts.rs`）：`tauri-plugin-global-shortcut` 2.4.1 注册系统热键，按下时 `emit("global-shortcut", { action })` 给前端；`arboard` 3.7 只读文本；`global_toggle_main_window` 按「可见且聚焦则隐藏」切换；`global_toggle_vocab_window` 按小窗可见性切换（小窗始终置顶，不要求聚焦）；`global_window_state` 供验收断言。纯文本闪念由 `reader_save_snippet` 存进 `剪藏/`，frontmatter 带 `剪藏`、`闪念` 标签。
- **界面**（`src/components/KeymapDialog.tsx` + `src/styles/keymap.css`）：快捷键设置页顶部「全局快捷键」卡片，总开关、恢复默认、5 行（启用勾选、键位录制按钮、清除、状态徽章）；录制 `Esc` 取消、`⌫` / `Delete` 清空、非法组合行内提示原因。
- **验收**：`global-shortcuts-check` **16/16**；`global-shortcuts-accept` **27/27**（含真实系统热键 `Ctrl+Alt+O` 在窗口隐藏时剪藏链接与纯文本闪念落盘、剪贴板链接直读、主窗唤起 / 隐藏、命令面板、摸鱼背单词小窗显示 / 隐藏）。

### 4.9 P2 段落双语对照（直接改编 Sip `src/utils/bilingual.ts` / `walk_translation.rs`）

- **规则来源**：Sip 的 `src/utils/bilingual.ts`（段落切分 / 外文判定 / 批量调度 / 合成，`composeBilingualHtml` 在 :492-521、`ARTICLE_BATCH_SIZE` 在 :237）与 `ext/sip-native/src/walk_translation.rs`（:270-283 去 JSON 围栏、:285-317 `parse_llm_translation_array`、:335-363 提示词）。
- **KN 适配**（`src/lib/bilingual.ts`）：`BilingualMode = "orig" | "bilingual" | "zh"`；`isNonChineseText` / `isPredominantlyForeignArticle` 判定外文文章；`extractTranslatableBlocks` 按 Markdown 块切分并跳过代码块、中文与不可翻译块；`translateArticleBatches` 每批最多 48 段；`buildBilingualMessages` 带标题与作者上下文；`parseTranslationResponse` 要求 `{"translations": [...]}` 或裸数组且长度 1:1；`composeBilingualMarkdown` 在双语模式保留原段并追加 `> 译文` 引用块、仅译文模式用译文替换原段；`bilingualCacheKey` 用 URL + 正文长度与 FNV-1a 哈希，缓存在本机 `localStorage`（前缀 `kn.bilingual.v1:`）。
- **前端**（`src/components/ReaderDialog.tsx` + `src/app/controller.ts`）：外文文章预览顶部「原文 / 双语 / 仅译文」三态按钮，默认原文不调用模型；`aiTranslateParagraphs` 复用「AI 设置」的写作模型（OpenAI 兼容 `/chat/completions`）；进度文案、错误行与「重试」（只补缺译文的段落）、「重新翻译」（强制清缓存重请求）、切回原文 / 关闭浮层取消在途请求并丢弃迟到译文；中文文章不显示双语栏、不调用模型；未配置写作模型时提示先到「AI 设置」填写。
- **验收**：`bilingual-check` **53/53**；`bilingual-accept` **26/26**（本机 mock 文章 + OpenAI 兼容写作模型，覆盖三态、引用块、代码块不译、缓存、仅译文替换、重新翻译、非 JSON / 缺段错误与重试、进度文案、取消与迟到译文、重开复用缓存、中文文章、未配置模型）。

### 4.10 P2 生词同步到 Anki（直接改编 Sip `ext/sip-native/src/book_ai.rs:1308-1441`）

- **规则来源**：Sip 的 AnkiConnect 客户端 `ext/sip-native/src/book_ai.rs:1308-1441`（`anki_invoke` / `ensure_anki_model` / `anki_sync` 的请求动作序列、笔记字段 `Word` / `Meaning` / `Context`、错误文案）与 `src/components/SettingsAnkiCard.tsx`（地址 / 牌组 / 测试连接 / 同步全部生词）。
- **KN 适配**（`src-tauri/src/vocab_anki.rs`）：默认地址 `http://127.0.0.1:8765`、牌组 `KN · 生词本`、模型 `KN Vocabulary`、标签 `kn-vocab`；`build_anki_notes` 按小写单词去重、`Meaning` 为中文释义加 `/<ipa>/`、`Context` 取 `vocab::vocab_examples(word)` 首条英文原句；`anki_request` 固定 `version: 6`；`vocab_anki_sync(url, deck, test_only)` 在 `test_only` 时只发 `version`，否则 `createDeck → modelNames →（缺模型才）createModel → canAddNotes → addNotes`，成功后把地址与牌组写回 `vocab/state.json`，失败不覆盖已存配置。没有新增 Cargo 依赖。
- **前端**（`src/lib/vocab.ts` + `src/components/VocabWindow.tsx`）：管理面板底部「同步生词到 Anki」区有地址与牌组输入、`测试连接`、`同步生词到 Anki` 按钮与状态行；打开面板 / 背词 / 看卡面都不发请求，只有点这两个按钮才访问本机 AnkiConnect。
- **验收**：`vocab-anki-check` **22/22**；`vocab-anki-accept` **36/36**（本机假 AnkiConnect 记录请求，覆盖默认配置、测试连接、首次同步动作序列与字段 / 模型、二次同步跳过已存在、连接拒绝与 AnkiConnect 错误文案、失败不覆盖配置、改牌组、无外部请求）；`cargo test vocab_anki` 6 passed。
- **已补做**：同步 FSRS 复习进度（KN 自有，见 PLAN §149：`vocab_anki_sync_progress` 把已学词的到期日与 `kn-fsrs*` 进度标签写回 Anki 已存在的卡片）；AnkiConnect 仍为手动触发（`.apkg` 导出见 §4.12，反向导入与 TSV 见 §4.14）。

### 4.11 P2 划词翻译与离线词典（直接改编 Sip `SelectionTools.tsx` / `WordCard.tsx` / `book_ai.rs:694-810`）

- **规则来源**：Sip 的 `src/components/SelectionTools.tsx:507-746`（选区浮层交互与错误重试）、`src/components/WordCard.tsx:33-47`（英文词条判定与多义）、`ext/sip-native/src/book_ai.rs:694-810`（`translate_selection` 的目标语言规则：含汉字选区译英文、否则译中文，提示词与空内容判定）、`ext/subcast-core/src/vocab.rs:521`（义项切分）。
- **KN 适配**（`src/lib/selectionTranslate.ts`）：`SELECTION_MAX_CHARS = 600`、`SELECTION_CONTEXT_CHARS = 400`、`ENGLISH_TERM_MAX_CHARS = 80`、`DICT_PREVIEW_MAX_SENSES = 3`；`selectionTarget` / `normalizeSelection` / `clampSelection` / `englishTerm`（≤ 80 字、≤ 6 词）/ `isSentenceSelection` / `buildSelectionPrompt`（英文词条 / 英文整句 / 中文整句 / 词典编辑四套提示词）/ `parseSelectionTranslation` / `splitDictSenses` / `dictPreviewFromLookup` / `selectionErrorText` / `vocabSaveMessage`。
- **前端**（`src/components/ReaderDialog.tsx` + `src/app/controller.ts` + `src/styles/reader.css`）：只读预览选词后弹 `.kn-selection-pop` 浮层，显示目标语言、原文、离线词典预览（音标 / 中文释义 / 来源词本）、写作模型译文、复制译文、重试，英文词条可一键「加入生词本」（写本机 `vocab/state.json`）；`aiTranslateSelection` 复用「AI 设置」写作模型；`Esc` 先关浮层再关收件箱，点浮层外或滚动预览收起，迟到译文按请求序号丢弃。
- **验收**：`selection-check` **107/107**；`selection-accept` **43/43**（本机 mock 文章与写作模型，覆盖选词浮层、离线词典、词条译文、复制译文、加入生词本落盘、`Esc` 只关浮层、整句提示词、空内容错误与重试、点外收起、中文选区译英文、未配置模型提示、无外部请求）。
- **已补做**：KN 的 Chrome MV3 剪藏扩展（PLAN §151，`extensions/kn-extension/`，剪藏当前页 / 选中文字到本机 KN）；Sip 扩展里的划词翻译与悬浮球未搬（免费翻译端点见 §4.13）。

### 4.12 P2 生词导出 Anki 牌组包 `.apkg`（直接改编 Sip `ext/subcast-core/src/anki.rs`）

- **规则来源**：Sip 的 `ext/subcast-core/src/anki.rs`（schema 11 SQLite 列结构 `:139` 起、`MODEL_ID = 1731900000101` / `DECK_ID = 1731900000202`、`collection.anki2` + `media` 的 ZIP 写法 `:70` 起、`strip_html` / `checksum`（SHA-1 前 4 字节大端）、模型 / 牌组 JSON 与 `notes` / `cards` 填充）。
- **KN 适配**（`src-tauri/src/vocab_apkg.rs`）：固定 `APKG_MODEL_ID = 1_731_900_000_101` / `APKG_DECK_ID = 1_731_900_000_202`、标签 `kn-vocab`、模型 `KN Vocabulary` 三字段 Word / Meaning / Context、单模板 Recognize（正面 `{{Word}}`，背面 `{{Meaning}}` 与 `{{Context}}`），GUID `kn-vocab:<小写词>`，`col.ver = 11`；`build_apkg_bytes` 在临时目录用 `rusqlite` 建库再手写 ZIP（CRC32 / SHA-1 在文件内实现，DEFLATE 用 `flate2`，无新增依赖）；`vocab_anki_export(path, deck)` 读词库生词导出、空词库报错不落盘、缺 `.apkg` 自动补后缀、空路径报错。Meaning 带 `/<ipa>/`、Context 取首条例句。
- **前端**（`src/lib/vocab.ts` + `src/components/VocabWindow.tsx` + `src/app/controller.ts`）：「同步生词到 Anki」区下方「导出 .apkg 牌组包」按钮，走保存对话框（默认 `KN-生词本.apkg`，过滤器 `apkg`），状态行 `#kn-vocab-anki-export-message`；`__kn.vocab.ankiExport` 与 `window.__knVocab.exportApkg` 验收钩子。全程不访问网络，不要求 Anki 运行。
- **验收**：`vocab-apkg-check` **25/25**；`vocab-apkg-accept` **38/38**（独立 ZIP 解包 + `node:sqlite` 只读校验 schema 11 / 完整性 / 模型与牌组 JSON / notes 与 cards、空词库与空路径、补后缀、改牌组、0 外部请求）；`cargo test vocab_apkg` 3 passed。
- **已补做**：同步 FSRS 复习进度（KN 自有，见 PLAN §149；反向导入与 TSV 见 §4.14）。

### 4.13 P2 免费翻译引擎（直接改编 Sip `ext/subcast-core/src/translate.rs` / `translate_bilibili.rs` / `translation_parts.rs`）

- **规则来源**：Sip 的 `ext/subcast-core/src/translate.rs`（六端点常量、请求体、回退顺序、300 秒冷却、Google2 内置密钥、错误文案）、`translate_bilibili.rs`（`Index-Translate-35B-A3B`、`max_tokens = 4096`、输出上限 `4096`、并发 4）与 `translation_parts.rs`（长段落切分、空行锚点还原）。删掉 Sip 的私有中转 `elon.qiaomu.ai` relay；Google 直连失败即换下一个引擎。
- **KN 适配**（`src-tauri/src/translate.rs`）：六端点（bilibili / microsoft / google2 / google / yandex / deepl）与 `auto` 回退链；`free_translate(texts, target, engine) -> Result<FreeTranslateResult, String>`；默认端点地址常量，另可用 `KN_FREE_TRANSLATE_<X>_URL` 环境变量覆盖（验收指向本机 mock）；冷却表进程内 `Mutex<HashMap>` + `Instant`，TTL 300 秒；缺目标语言报「缺少翻译目标语言」；无新增 Cargo 依赖（复用既有 `reqwest` / `serde` / `futures_util`）。
- **前端**（`src/lib/ai.ts` + `src/lib/bridge.ts` + `src/components/AiSettingsDialog.tsx` + `src/app/controller.ts`）：`AI 设置 → 翻译引擎` 下拉八选一（默认写作模型 `ai`，另有 `auto` 与六个免费引擎），`setTranslateEngine` 写入 `settings.json` 的 `translateEngine`；双语对照与划词翻译非 `ai` 时改走 `bridge.freeTranslate` / `freeTranslateParagraphs`，不调写作模型；全失败或数量不符时把中文错误显示在界面并可重试；未配置写作模型时切换免费引擎照常可用。
- **验收**：`free-translate-check` **25/25**；`free-translate-accept` **55/55**（本机 mock 六个端点与文章站点，覆盖设置持久化、六端点协议逐项校验、回退与冷却、划词回退、中文选区 `tl=en`、错误文案与重试、未配置写作模型仍可用、0 外部请求）；`cargo test --lib translate` 9 passed。

### 4.14 P2 Anki → KN 反向导入与 TSV 导出 / 导入（直接改编 Sip `book_ai.rs:694-810` / `anki.rs` / `vocab.rs:476-506 to_csv` / `knowledge.rs:878-885`）

- **规则来源**：Sip 的 AnkiConnect 拉取流程与笔记字段还原（`ext/sip-native/src/book_ai.rs:694-810`）、牌组包读写口径（`ext/subcast-core/src/anki.rs`）、10 列词表 `to_csv`（`ext/subcast-core/src/vocab.rs:476-506`）与 `export_vocab_csv`（`ext/sip-native/src/knowledge.rs:878-885`）。
- **KN 适配**（`src-tauri/src/vocab_reverse.rs` + `vocab_tsv.rs` + `vocab_apkg_read.rs`）：`vocab_anki_pull` 发 `findNotes(deck:"牌组")` → `notesInfo`，按模型字段名还原 `Word` / `IPA` / `Meaning` 合并进固定自建词本「Anki 导入」（id `custom_anki_import`），已学词只更新释义 / 音标、**不写 `state.cards`**，FSRS 进度原样保留，新词是 `reps = 0` 的新卡；空牌组与 0 个可还原词也保存地址 / 牌组并返回 0。`vocab_anki_tsv_export` 把已学卡写成 10 列 TSV（制表符分隔、UTF-8 BOM、`\n` 结尾、含分隔符 / 引号 / 换行时加引号并双写引号），`Context` / `Sentence` 取首条例句英文、`Translation` 取中文、`Show` 取出处、`Added` 取首次评分毫秒的本地日期，`Episode` / `Time` 留空；空词库报错不落盘。`vocab_anki_import` 按扩展名分派：`.apkg` 走手解 ZIP（stored / deflate）+ `rusqlite` 读 `collection.anki2` / `collection.anki21` 的 `col.models` / `notes`，识别 Word / Front / Term / Vocabulary、Meaning / Definition / Trans / Translation / Back、IPA / Phonetic / 音标，去 HTML / `<br>`、整行 `/.../` 当 IPA；`.tsv/.csv/.txt` 走 `parse_tsv`（自动判 tab 或逗号、带表头按列名取、缺 Meaning 用 Translation 兜底、无表头逐行、引号内换行、去 HTML、跳过注释行、小写去重）；导入总是新建自建词本（同名 `_2` / `_3`）并切过去；上限 `MAX_IMPORT_WORDS = 20_000`；全程只有 `vocab_anki_pull` 访问 AnkiConnect，TSV 与 `.apkg` 读取只碰本机文件；无新增 Cargo 依赖。
- **前端**（`src/lib/vocab.ts` + `src/components/VocabWindow.tsx` + `src/lib/saveDialog.ts`）：管理面板「同步生词到 Anki」区新增「从 Anki 导入」「导出 TSV」「导入 .apkg / TSV」三个按钮与状态行，保存 / 打开对话框走可替换的 `pickSavePath` / `pickOpenPath`；结果文案、空牌组提示、错误文案与「FSRS 不变」「读取本机不联网」的提示说明。
- **验收**：`vocab-reverse-check` **36/36**；`vocab-reverse-accept` **52/52**（本机假 AnkiConnect 记录请求，覆盖从 Anki 导入合并与 FSRS 不变、二次拉取更新、空牌组、错误文案与不覆盖配置、TSV 导出（BOM / 10 列 / Added 本地日期）、TSV 导入与同名 `_2`、外部 `.apkg` 还原与 KN 自产 `.apkg` 读回、0 外部请求）；`cargo test` 中 `vocab_reverse` 3 条、`vocab_tsv` 4 条、`vocab_apkg_read` 3 条通过。
- **踩坑**：持 `VOCAB_LOCK` 时不能再调会再次加锁的 `vocab::save_anki_config`（会自锁死），改为同一份 state 上直接写 `settings.anki_url` / `anki_deck` 后 `write_state_raw`；`Card.added` 此前评分时从未写入，导致 TSV `Added` 列为空，`schedule_card` 首次评分（`reps == 0`）时写入 `now_ms` 并用单测锁住。

### 4.15 P3 电子书与 PDF（直接改编 Sip `ext/sip-native/src/book_extract.rs` / `book_import.rs` / `book_db.rs`）

- **规则来源**：Sip 的 `book_extract.rs:33-218`（手解 ZIP 的 `MiniZip`、EPUB / TXT 章节抽取）、`book_import.rs`（格式识别与入库）与 `book_db.rs`（书架状态库形态），改写到 `src-tauri/src/books.rs`（`MiniZip`、`parse_epub`、`try_load_cover` / `try_fallback_cover_in_zip`、`detect_book_format`、`decode_text_bytes`、`split_txt_chapters`、`html_to_markdown`）。
- **KN 适配**：`src-tauri/src/books.rs` 状态存当前库 `.kn/books.json`、库内副本与封面存 `.kn/books/`（不进 Git）；导入按 SHA-256 去重（重复导入不新建条目、保留进度与高亮）；EPUB 走 `MiniZip` + `roxmltree` 解析 OPF / XHTML，正文经 `htmd` 转 Markdown（与阅读收件箱同一转换器）；TXT 自动判编码与 BOM 后按空行 / 标题分章；PDF 不抽取正文，前端用 `pdfjs-dist` 渲染 canvas 与文本层；高亮复用 `src/lib/highlight.ts` 的 `HIGHLIGHT_COLORS` 五色，只存书架状态不写回 PDF 原件，每页最多 200 个选区矩形；进度按格式写回 `lastCfi`（EPUB / TXT 章节索引）或 `lastPage`（PDF 页码）与 `progressFraction`、`readingSeconds`，≥ 0.999 视为读完；删除书会一并清掉其高亮与库内副本。不新增 Cargo 依赖（`htmd` / `roxmltree` / `sha2` 等均为既有依赖），PDF 前端依赖 `pdfjs-dist`。
- **前端**（`src/lib/books.ts` + `src/components/BooksDialog.tsx` + `src/styles/books.css`）：`books.ts` 纯函数（书架排序、格式 / 状态标签、章节与页码解析、0–1 归一化矩形与百分比样式、高亮过滤与计数、文字折叠、封面地址、章节 Markdown 预处理、阅读时长文案）；`BooksDialog.tsx` 书架列表、导入按钮、EPUB / TXT 阅读视图与目录翻章、PDF 翻页 / 缩放 / 文本层选词与五色高亮 / 删除高亮、返回上次位置、进度写回、读完提示；`bridge.ts` / `store.ts` / `controller.ts` / `TitleBar.tsx` / `App.tsx` 接线与 `window.__kn` 调试钩子。
- **验收**：`node scripts/books-check.mjs`（纯计算与接线自检）；`node scripts/books-check.mjs` 覆盖 Rust 模块与命令注册、格式识别、EPUB / TXT / PDF 解析、去重删除、进度、高亮校验、10 条 Rust 单测、`books.ts` 25 个纯函数行为、前端接线、圆角族、依赖与文档状态；`cargo test books:: --lib` 10 条单测通过；真窗口 `node scripts/books-accept.mjs`（EPUB / TXT / PDF 导入、阅读、文本层选词高亮与持久化、进度写回、删除、`KN_EXE=1`）。
- **踩坑**：`books-check.mjs` 初版对 Rust 的字面字符串断言有 13 项与实际实现不符（`books_state_path` 用 `Path::new(vault).join(".kn").join(BOOKS_STATE_FILE)`、删除用 `state.books.remove(pos)` + `fs::remove_file(&removed.file_path)`、高亮上限文案用了 `{MAX_HIGHLIGHT_RECTS}` 插值、`normalizeRect` 测试期望 height 写成 0.5 而非 0.25、`chapterMarkdown` 空正文需用 `"\n\n"` 或空串触发）；`BooksDialog` 内是局部绑定 `booksOpen` / `readBinaryFile` 而非 `bridge.` 前缀、文本层的 testid 用 `setAttribute` 设置。均已按实现修正断言，不改实现去迎合过时断言。

## 五、踩坑与约束

- 自动标签先读真实库内标签：KN 索引把标签小写化（`src-tauri/src/index.rs:1632 push_tag`），库里已有 `ai` 推荐就是 `ai`，不是词典里的 `AI`；验收写死大小写会误报。
- 展示层标签 chip 不带 `#`（用户 2026-12-25 的偏好，见 `memory/决策/决策-标签展示不带井号.md`）：推荐 chip 初版写成 `#{tag}` 已改回 `{tag}`。
- 全局快捷键验收写剪贴板：本机 PowerShell `Set-Clipboard` / WinForms `Clipboard.SetText` 都报 `Requested Clipboard operation did not succeed`，改用 `cmd /c "chcp 65001>nul & clip"` 从 stdin 喂 UTF-8 文本并重试；`Ctrl+Alt+P` 在本机注册失败，录制 / 互换测试改用 `Ctrl+Alt+Shift+P`，默认 `Ctrl+Alt+O` 实测可用。
- 调试版 `src-tauri/target/debug/kn.exe` 内嵌前端主包：改了前端只 `pnpm build` 不够，真窗口验收前要 `pnpm tauri build --debug` 重建；`reader-accept.mjs` 同时接受 `http://localhost:1420` 与 `http://tauri.localhost/`，没起 dev server 也能跑。
- 正文抽取用 `dom_smoothie` 的 `Readability::new(html, Some(url), Some(Config))`，其 `Article.content` 是
  `StrTendril`，交给 `htmd` 时先 `to_string()`；`htmd` 转换器可以做成 `LazyLock` 复用，避免每条都建。
- RSS 的 `pubDate` 星期写错时 `chrono` 的 RFC 2822 解析会失败，需要降级按 `%d %b %Y %H:%M:%S %z` 解析。
- 自写的 HTML 去标签要单独处理 `<script>` / `<style>` 的闭合标签，否则会把脚本正文和 `<` 留在摘要里。
- 剪藏笔记用 JSON 字符串写 YAML 的 `title` / `source`，引号、冒号、换行都不需要额外转义。
- 验收脚本的远端必须放本机临时 HTTP 服务器（`127.0.0.1` 随机端口），不能依赖外网 RSS；调试版
  `kn.exe` 仍按 README 用 `cargo build` 从 1420 dev server 加载前端。
- 复用的 `parse_opml` 里清洗后的 XML 必须存进分支外的 `let retry;`，否则 `roxmltree::Document` 借用
  `cleaned` 时报 E0597；`entry.site_url` 被 `.map` 移动后再借 `entry` 会 E0382，先 clone 或先算分组。
- Sip 的 `export_opml_with_count` 依赖它的 SQLite 文件夹表；KN 用 `ReaderFeed.group_name` 的
  `" / "` 路径字符串代替，导入时拼、导出时拆。
- OPML 导入只写订阅列表，不马上发 N 个网络请求；用户点「刷新」时按当前订阅抓取，原条目和已读不变。
- 网页 `<link rel=alternate type=...>` 的匹配沿用 Sip 的「找含 rel=alternate 的 link 标签再在其内找
  type / href」两步正则，属性顺序无关；相对 `href` 用 `Url::join` 解析。
