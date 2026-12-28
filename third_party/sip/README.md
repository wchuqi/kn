# third_party/sip · Sip（细品）来源与许可

用户 2026-12-27 明确：KN 只自己用、不商业化、不对外分发，可以直接复制 / 改写 Sip 源码，不必净室重写
（说明见仓库根 `LICENSE.md`、`AGENTS.md` 红线、`Sip-调研与移植.md`）。

- 上游：Sip · 细品 v0.5.8（`https://sip.qiaomu.ai/`、`C:\Users\xywan\Downloads\sip-main.zip`，
  隔离只读解压副本 `C:\Users\xywan\AppData\Local\Temp\sip-inspect\sip-main`）。
- 许可：自有代码 **AGPL-3.0-only**（本目录 `LICENSE`）；第三方组件许可见 `NOTICE.md`。
- 个人本地自用不对外分发；若将来对外分发 KN，需要按 AGPL-3.0 履行对应源码 / 许可义务或替换相关代码。

## 已复制 / 改写的代码

| KN 文件 | 内容 | Sip 出处 |
| --- | --- | --- |
| `src-tauri/src/reader.rs` | `discover_feed_url_from_html`：网页 `<link rel="alternate" type="application/(rss+xml\|atom+xml\|feed+json)">` 自动发现 feed | `ext/sip-native/src/rss_api.rs:1049-1067` |
| `src-tauri/src/reader.rs` | `parse_json_feed` / `parse_feed_content`：JSON Feed 1.0 / 1.1 解析（版本校验、item 标题回落、authors、date_published / date_modified、content_html / content_text、summary） | `ext/sip-native/src/rss_api.rs:637-760` |
| `src-tauri/src/reader.rs` | `parse_opml` / `parse_plain_feed_list` / `import_opml_into_state` / `export_opml` / `write_opml_feed` / `emit_opml_group`：OPML 2.0 嵌套分组解析、纯文本订阅列表、按 URL 去重导入、导出只保留 http(s) 订阅 | `ext/sip-native/src/rss_api.rs:1278-1645`（Entry / Report 结构、`import_opml_detailed`、`export_opml_with_count`） |
| `src-tauri/src/reader.rs` | `clean_xml_noise`：容忍 BOM、控制字符与未转义 `&` 的 XML 清洗 | `ext/sip-native/src/rss_xml.rs:clean_feed_noise` 的精简版 |
| `src-tauri/src/reader.rs` | `image_remote` / `original_image` / `image_target` / `collect_image_targets` / `localize_markdown_images`：mdast 定位图片节点、链接图片优先原图、失败回退缩图、每篇最多 30 个不同地址、同地址只请求一次、失败保留原远程地址 | `ext/sip-native/src/web_clipper_images.rs:15-150`（`remote` / `original` / `image_target` / `localize_markdown_images`） |
| `src-tauri/src/reader.rs` | `download_clip_image`：Safari UA + Referer、12 秒超时、10 MB 上限、流式读 body、按魔数识别图片类型并拒绝 HTML / JSON | `ext/sip-native/src/web_clipper_images.rs:245-309`（`download_with_client`）、`ext/sip-native/src/readability.rs:1313`（`detect_image_mime`） |
| `src-tauri/src/reader.rs` | `normalize_clip_image_download_url` / `guess_image_ext`：GitHub `blob` → `raw`、去 fragment、按 URL / Content-Type / 魔数决定扩展名 | `ext/sip-native/src/web_clipper.rs:288-360`（`guess_image_ext` / `normalize_clip_image_download_url`） |
| `src-tauri/src/reader.rs` | `apply_image_replacements`：按 mdast 节点字节区间把图片改写为 `assets/<slug>/img-NN.<ext>`，保留外层链接 | `ext/sip-native/src/web_clipper_images.rs:152-243`（`download_markdown_image_replacements` 的替换思路） |
| `src-tauri/src/reader.rs` | `feed_icon_candidates` / `FAVICON_SKIP_HOSTS`：图标候选先试声明图标，再按站点 origin 猜 `/favicon.ico`，跳过本机 / 内网 / feedburner / 微信等主机 | `src/components/FeedGroups.tsx:41-67`（`FAVICON_SKIP_HOSTS` 与 favicon 策略） |
| `src-tauri/src/reader.rs` | `normalize_clip_tags`：剪藏标签按逗号 / 空白切分、去前导 `#`、只留 KN 标签合法字符、至少一个非数字、忽略大小写去重、最多 20 个、强制带「剪藏」 | `ext/sip-native/src/web_clipper.rs:872-890`（`collect_clip_tags`） |
| `src/lib/reader.ts` | `FEED_SWATCH_COUNT` / `feedSwatchIndex`：无图标订阅的首字母色块按订阅 id 稳定哈希取 6 组配色（KN 自取配色值） | `src/components/FeedGroups.tsx:36-39`（`swatches` 六组色块）、`:69` 起的 `SubscriptionMark` 取色思路 |
| `src/lib/reader.ts` | `CLIP_TOPIC_TAGS` / `stripMarkupFast` / `matchesClipKeyword` / `suggestClipTags`：剪藏自动标签建议（15 组双语主题词典原样、库内已有标签优先、主题词典只查标题兜底、前 1500 字正文片段、1–3 位英文数字词边界、忽略大小写去重、最多 3 个） | `src/utils/tagSuggestions.ts:17-33`（`CURATED_TOPICS`）、`:46`（`stripHtmlFast`）、`:54-66`（`matchesKeyword`）、`:70-122`（`suggestArticleTags`） |
| `src/lib/globalShortcuts.ts` | `GLOBAL_SHORTCUT_DEFS` / `isValidGlobalShortcut` / `keyEventToShortcut` / `resolveGlobalShortcuts` / `findGlobalShortcutConflict` / `globalShortcutStatus` / `classifyClipboardText`：全局快捷键定义、键位归一与合法性、录制结果、冲突与互换、状态徽章、剪贴板文本分类 | `src/utils/globalShortcuts.ts:26`（`GLOBAL_SHORTCUT_DEFS`）、`:92`（`KeyCaptureResult`）、`:133` 起的归一与冲突逻辑；`src/utils/globalClipper.ts:14`（`DEFAULT_GLOBAL_CLIP_SHORTCUT`）、`:59`（`initGlobalClipNotifications`） |
| `src-tauri/src/global_shortcuts.rs` | `global_shortcuts_sync` / `read_clipboard_text` / `global_toggle_main_window` / `global_toggle_vocab_window`：系统级热键注册与事件转发、剪贴板读取、主窗与小窗切换 | `src/utils/globalShortcuts.ts` 的 Tauri 注册 / 同步思路、`src/utils/globalClipper.ts` 的剪贴板剪藏流程 |
| `src/components/KeymapDialog.tsx` | 设置页「全局快捷键」卡片：总开关、恢复默认、5 行动作（启用勾选、键位录制、清除、状态徽章） | `src/components/SettingsShortcutsPanel.tsx:96`、`:316`（全局快捷键分组与状态徽章）、`src/components/ShortcutRecorderControl.tsx:98`（录制控件） |
| `src/lib/bilingual.ts` | `isNonChineseText` / `isPredominantlyForeignArticle` / `extractTranslatableBlocks` / `translateArticleBatches` / `composeBilingualMarkdown` / `parseTranslationResponse` / `buildBilingualMessages` / `bilingualCacheKey` / `loadBilingualCache` / `saveBilingualCache`：外文判定、段落切分（跳过代码块）、每批 48 段、提示词与 JSON 译文解析、双语 / 仅译文 Markdown 合成、本地缓存 | `src/utils/bilingual.ts`（段落切分 / 外文判定 / 批量调度 / 合成，`composeBilingualHtml` 在 :492-521、`ARTICLE_BATCH_SIZE` 在 :237）、`ext/sip-native/src/walk_translation.rs:270-283`（去 JSON 围栏）、`:285-317`（`parse_llm_translation_array`）、`:335-363`（`translate_paragraphs_with_llm` 提示词） |
| `src/components/ReaderDialog.tsx` / `src/app/controller.ts` | 阅读收件箱「原文 / 双语 / 仅译文」三态按钮、翻译进度与错误重试、取消与迟到译文丢弃、`aiTranslateParagraphs` 复用写作模型 | `src/utils/bilingual.ts` 的翻译调度思路、`walk_translation.rs` 的提示词与解析 |

KN 对双语对照的适配：Sip 在 HTML 预览里合成双语 HTML，KN 的阅读收件箱预览用 Milkdown 渲染 Markdown，所以 `composeBilingualMarkdown` 输出 Markdown（双语模式在原段后追加 `> 译文` 引用块，仅译文模式用译文替换原段）；翻译请求走 KN 现有「AI 设置」的写作模型（OpenAI 兼容 `/chat/completions`），不另设翻译接口；译文缓存在本机 `localStorage`（键 `kn.bilingual.v1:<url>::<长度>:<哈希>`），Sip 的划词翻译、离线词典与生词本未移植。

| `src-tauri/src/vocab_anki.rs` | `build_anki_notes` / `anki_model_definition` / `anki_request` / `parse_anki_response` / `filter_addable` / `resolve_anki_config` / `ensure_anki_model` / `vocab_anki_sync`：AnkiConnect 客户端（version 6）、笔记字段 Word / Meaning / Context、三字段模型与看词想义模板、`canAddNotes` 去重、测试连接只发 `version`、失败不覆盖已存配置 | `ext/sip-native/src/book_ai.rs:1308-1441`（`anki_invoke` / `ensure_anki_model` / `anki_sync` 的请求结构、字段与错误文案）、`src/components/SettingsAnkiCard.tsx`（地址 / 牌组 / 测试连接 / 同步全部生词） |
| `src-tauri/src/vocab.rs` / `src/lib/vocab.ts` / `src/components/VocabWindow.tsx` | `save_anki_config`、`VocabSettings.anki_url/anki_deck`、`vocabAnkiSync`、管理面板「同步生词到 Anki」区与状态行 | `src/components/SettingsAnkiCard.tsx` 的设置项保存与同步结果提示 |

KN 对 AnkiConnect 的适配：Sip 的 Anki 卡片由它自己的生词本导出，KN 从「摸鱼背单词」的词库卡片生成笔记（`Meaning` 为中文释义、有音标时换行附 `/<ipa>/`，`Context` 取 `vocab::vocab_examples(word)` 首条英文原句），并且只在用户点「测试连接」或「同步生词到 Anki」时才访问本机 AnkiConnect（默认 `http://127.0.0.1:8765`、牌组 `KN · 生词本`、模型 `KN Vocabulary`、标签 `kn-vocab`），仍是手动单向同步：不回写 FSRS 进度，也不移植 Sip 的 Anki → KN 反向导入（`.apkg` 导出已做，见下）。

| `src-tauri/src/vocab_apkg.rs` | `build_apkg_bytes` / `export_anki_apkg` / `normalize_apkg_path` / `vocab_anki_export`：schema 11 `collection.anki2`（rusqlite）+ 手写 ZIP（`collection.anki2` + `media`）、固定 `APKG_MODEL_ID = 1_731_900_000_101` / `APKG_DECK_ID = 1_731_900_000_202` / 标签 `kn-vocab`、`kn-vocab:<小写词>` GUID、三字段 Word / Meaning / Context 与单模板 Recognize、`strip_html` / `sha1` / `checksum` / `crc32` / `deflate` / `build_zip` | `ext/subcast-core/src/anki.rs`（schema 11 列结构 `:139` 起、`MODEL_ID = 1731900000101` / `DECK_ID = 1731900000202`、`write` 的 ZIP 与 SQLite 填充 `:70` 起、`strip_html` `:57` / `checksum` `:64` / `FRONT` / `BACK` / `CSS`） |
| `src/lib/vocab.ts` / `src/components/VocabWindow.tsx` / `src/app/controller.ts` | `AnkiExportResult` / `vocabAnkiExport` / 「导出 .apkg 牌组包」按钮与保存对话框、`#kn-vocab-anki-export-message` 状态行、`__kn.vocab.ankiExport` 与 `window.__knVocab.exportApkg` 验收钩子 | Sip 生词卡导出 Anki 牌组包的交互思路（地址 / 牌组设置与同步区并列） |

KN 对 `.apkg` 导出的适配：Sip 的 `anki.rs` 有 8 个字段（Word / IPA / Meaning / Context / Sentence / Translation / Source / Audio），KN 沿用 §122 的三字段 Word / Meaning / Context、Meaning 带 `/<ipa>/`、Context 取首条例句；Sip 的 note 类型按调用方传入的牌组 / 模型名，KN 固定 `KN Vocabulary` 与面板里的牌组设置（默认 `KN · 生词本`），ZIP 的 CRC32 / SHA-1 / ZIP 结构在文件内实现、SQLite 用 `rusqlite`、DEFLATE 用 `flate2`（无新增 Cargo 依赖）；Sip 的反向导入与 TSV 导出未移植。

KN 对自动标签的适配：文章正文用抽取后的 Markdown（`stripMarkupFast` 去 Markdown 标记，Sip 用 `contentHtml` 与 `stripHtmlFast`）；已填标签与强制「剪藏」由调用方独立传入（Sip 读文章自带 labels）；已有标签来自 KN 标签索引（会小写化，命中时沿用库里大小写）；`filterExistingTags` / `hasExactTagMatch` 未移植。

KN 对全局快捷键的适配：键位规范形沿用 KN `keymap.ts` 的 `Ctrl+Alt+O`（Sip 用 `alt+mod+o` 小写写法），Rust 侧由 `tauri-plugin-global-shortcut` 直接解析；5 个动作里只有「静默剪藏剪贴板」默认启用并绑定 `Ctrl+Alt+O`，其余默认留空；剪贴板链接走 KN 阅读收件箱的 `reader_fetch_article` / `reader_save_clip`（含图片本地化），纯文本存成 `剪藏/` 下的闪念笔记（`reader_save_snippet`，Sip 存 snippets）；主窗不在前台时用系统通知，前台用 toast；Sip 的悬浮通知窗与浏览器扩展未移植。

KN 的适配点：状态存 `.kn/reader.json`（而非 Sip 的 SQLite / `personal_feeds`）；导入不写 SQLite，
把 OPML 分组压成 `ReaderFeed.group_name`（`"父 / 子"` 路径），导出按 `" / "` 重新展开成嵌套 `<outline>`；
标题用 KN 的「KN · 阅读收件箱 RSS 订阅」而不是 Sip 品牌。

剪藏图片本地化的 KN 适配：落盘到 `<vault>/剪藏/assets/clip-<8位>/img-NN.<ext>`，slug 用 KN 已有的
FNV-1a 哈希前 8 位（Sip 用 sha256）；Sip 的 `download_markdown_image_replacements` 是后台渐进替换，
KN 在 `fetch_article` 里同步下载完再返回文章，并新增了 Sip 没有的进度事件
`reader-clip-progress` / `reader-article-progress`（带每次操作的唯一 token）。

| `src/lib/selectionTranslate.ts` | `selectionTarget` / `normalizeSelection` / `clampSelection` / `englishTerm` / `isSentenceSelection` / `wordCount` / `canQuickSaveToVocab` / `buildSelectionPrompt` / `parseSelectionTranslation` / `splitDictSenses` / `dictPreviewFromLookup` / `selectionErrorText`：选区归一与截断（600 字）、英文词条判定（≤ 80 字 / ≤ 6 词）、含汉字选区译英文否则译中文、四套提示词、译文解析、词典多义切分、错误与状态文案 | `src/components/SelectionTools.tsx:507-746`（选区工具与浮层交互）、`src/components/WordCard.tsx:33-47`（英文词条与多义判定）、`ext/sip-native/src/book_ai.rs:694-810`（`translate_selection` 的目标语言规则、提示词与空内容判定）、`ext/subcast-core/src/vocab.rs:521`（义项切分） |
| `src/components/ReaderDialog.tsx` / `src/app/controller.ts` / `src/styles/reader.css` | 只读预览选区浮层（`.kn-selection-pop`）、词典预览（音标 / 释义 / 来源词本）、写作模型译文、复制译文、加入生词本、`Esc` 先关浮层、点外与滚动收起、迟到译文丢弃、`aiTranslateSelection` | `src/components/SelectionTools.tsx` 的浮层按钮与错误重试、`ext/sip-native/src/book_ai.rs:694-810` 的翻译调用 |

KN 对划词翻译与离线词典的适配：Sip 用独立 `WordCard` 与 `SelectionTools` 组件并读它的 SQLite 词本；KN 把浮层直接做进阅读收件箱的只读预览，选区监听在 `ReaderDialog` 内完成；离线词典先查 KN 的预置词本、本机「我的生词本」（`vocab/state.json`）与真人例句库（`examples.json.gz`），不联网；只有翻译请求访问 KN「AI 设置」的写作模型；「加入生词本」写进 KN 自己的生词本而不是 Sip 词库；选区上限 600 字、上下文 400 字、词典预览 3 个义项，Sip 的悬浮球 / 浏览器扩展内划词与生词本同步未移植。

| `src-tauri/src/translate.rs` | 免费翻译引擎：`GOOGLE_DIRECT` / `GOOGLE2_URL` / `MICROSOFT_URL` / `YANDEX_FREE_URL` / `DEEPL_FREE_URL` / `BILIBILI_TRANSLATE_URL` / `BILIBILI_TRANSLATE_MODEL`（`Index-Translate-35B-A3B`）；`INDEX_TRANSLATE_OUTPUT_LIMIT = 4096`、`DIRECT_CHUNK = 3500`、`BATCH_ARRAY_MAX_ITEMS = 25`、`BATCH_ARRAY_MAX_CHARS = 3500`、`FAST_TIMEOUT = 5s`、`COOLDOWN_TTL = 300s`、`BILIBILI_BATCH_ITEMS = 10`、`BILIBILI_BATCH_CHARS = 700`、`BILIBILI_CONCURRENCY = 4`、Google2 内置密钥 `GOOGLE2_KEY_MASK = b"sip-wt-lib-v1"` 与 39 字节 `GOOGLE2_KEY_ENC`；`FreeTranslateResult { translations, engine }`、`free_translate(texts, target, engine)`、`engine_order` / `is_endpoint_cooled_down` / `mark_endpoint_failed` / `clear_endpoint_cooldown`；六个端点的请求体、响应解析、错误文案与 9 个单测 | `ext/subcast-core/src/translate.rs`（六端点常量、请求体、回退顺序、冷却、Google2 密钥、错误文案）、`ext/subcast-core/src/translate_bilibili.rs:16`（`INDEX_TRANSLATE_OUTPUT_LIMIT`）、`ext/subcast-core/src/translation_parts.rs`（长段落切分与空行锚点） |
| `src/lib/ai.ts` / `src/lib/bridge.ts` / `src/components/AiSettingsDialog.tsx` / `src/app/controller.ts` | 翻译引擎下拉八选一（写作模型默认，`auto` 与六个免费引擎）、`setTranslateEngine` 持久化到 `settings.json` 的 `translateEngine`、`bridge.freeTranslate` 桥接、双语对照与划词翻译按所选引擎改走免费端点、错误显示与重试 | `ext/subcast-core/src/translate.rs` 的引擎列表与 Sip 的翻译设置面板选项 |

KN 对免费翻译引擎的适配：删掉 Sip 的私有中转 `elon.qiaomu.ai` relay，Google 直连失败即换下一个引擎；每个端点常量仅作为默认值，验收 / 自动化可用 `KN_FREE_TRANSLATE_<BILIBILI|MICROSOFT|GOOGLE2|GOOGLE|YANDEX|DEEPL>_URL` 覆盖；冷却表为进程内 `Mutex<HashMap>` + `Instant`（300 秒），显式首选引擎即使冷却也会尝试、备选冷却时跳过；无新增 Cargo 依赖（复用 `reqwest` / `serde` / `futures_util`）；不调用 `ai.rs` 的写作模型，因此未配置写作模型时也能翻译；与 Sip 的「文章双语阅读器」不同，KN 的入口是阅读收件箱的双语对照与划词翻译（PLAN §126）。

| `src-tauri/src/vocab_apkg.rs` | 见 KN 对 Anki `.apkg` 导出的适配（PLAN §125）：固定模型 / 牌组 id、`kn-vocab:<小写词>` GUID、离线写本机 schema 11 包 | `ext/subcast-core/src/anki.rs` |

## KN 自有、非 Sip 来源

- **离线预置配图库**（PLAN §124）：`src-tauri/src/vocab_preset.rs`、`src-tauri/assets/vocab/images.db`（内嵌 SQLite，399 张 / 100 个单词，`v4-multisense` 提示词）与 `tools/gen-vocab-images.py` 是 KN 自有的数据、生成脚本与渲染逻辑，**没有复制或改写任何 Sip 代码**（Sip 的生词卡不内嵌离线预置配图库，配图走生图接口的只有 §120 的 `vocab_image.rs`）。
- `src-tauri/src/vocab_image.rs` 的 `build_prompt`（`v3-sense`）与 `tools/gen-vocab-images.py` 的同构模板（`v4-multisense`）同样是 KN 自有实现，生成脚本的提示词与它保持一致；它不来自 Sip。
