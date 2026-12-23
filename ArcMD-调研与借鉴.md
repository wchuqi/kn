# ArcMD 调研：它为什么好用，以及 KN 能借到什么

> 调研对象：<https://github.com/Ciao1019/ArcMD>（v0.9.3，MIT，"Copyright (c) 2026 ArcMD contributors"）
> 调研方式：源码全量下载后逐包阅读 + 文档精读。网络受限（`git clone` 被重置），改用
> `https://codeload.github.com/Ciao1019/ArcMD/zip/refs/heads/main` 下载，解压在
> `C:\Users\xywan\AppData\Local\Temp\arcmd-inspect\ArcMD-main`（无 .git 历史，工作副本，可随时重下）。
> 日期：2026-12-16 ~ 2026-12-17

---

## 一、一句话结论

**代码搬不过来，但"好看、丝滑、顺手"这三件事是可以整包搬过来的——因为它们是设计规格和交互规格，不是 Go 代码。**

- ArcMD 是**纯 Go + MyGo 原生自绘**（immediate mode，每帧从 Go 重建 UI），没有 web 层、没有前端可复用资产。
- KN 是 **Rust（memory/index/ai 三个大模块）+ Tauri 2 + React/TS + Milkdown**。两边不存在任何可以共享的代码单元。
- 所以"照搬 ArcMD 到 KN"这条路不成立；真正有杠杆的是把 ArcMD **照抄 Arc 的那套设计 token、材质规格、交互细节和数据格式约定**落到 KN 的 CSS/React 上。
- 反过来"把我现在做的搬到 ArcMD"也不成立：ArcMD 没有间隔重复（全仓库 grep 0 命中），而且它的插件机制**明确不允许插件画界面**，KN 的复习界面/记忆曲线/预测图无法作为插件存在。
- 因此建议：**KN 保持自己的技术栈，把 ArcMD 当成一本"Arc 复刻规格书"来读**；需要 ArcMD 的阅读/编辑体验时，让两个应用共用同一份 Markdown 库（都是就地编辑 `.md`，格式兼容），用 MCP/CLI 互通。

---

## 二、ArcMD 是什么

| 项 | 事实 |
| --- | --- |
| 卖点 | "Arc 风格的本地 Markdown 编辑器——纯 Go 原生构建，无 Electron / WebView" |
| 规模 | 1124 个文件 / 41.88 MB，其中 **925 个 `.go`**；最大的包 `internal/app` 341 个文件 5.3 MB，`internal/editor` 207 个文件 3.4 MB |
| 语言/框架 | Go 1.27.5 + **MyGo v1.0.0-beta.9**（`github.com/egoist/mygo`，窗口 + GPU 绘制 + 文本输入）；`go-text/typesetting`（排版）、`purego`、`wazero`（插件沙箱） |
| 渲染模型 | immediate mode：`App.View(c)` 每帧重建整棵 UI 树；`package ui` 负责绘制。**没有任何 HTML/CSS/JS 前端**（唯一的 JS 是浏览器剪藏扩展里的第三方 defuddle.js） |
| 架构 | `cmd/arcmd`（GUI）、`cmd/arcmd-cli`、`internal/{app,space,vault,document,editor,whiteboard,database,dbview,mindmap,pdf,tex,mermaid,agent,agentmcp,plugin,...}`；域包不 import MyGo，所以 GUI / CLI / MCP / 插件宿主共用同一套能力 |
| 许可 | MIT（可复制、可改、可商用），third_party 里另有 cra（MIT，Victor Kildahl 测的 Arc 主题模型）、kokonutui、quiet-md、textus、katex 等 |
| 平台 | macOS（.dmg，签名+公证）、**Windows amd64**（NSIS 安装包 + 便携 zip，未签名）、Linux（AppImage/deb/Arch/pkg）、Android ARM64 apk；windows/386 被 MyGo 后端挡掉 |
| 更新 | 内置签名自动更新 + 增量补丁；Homebrew tap：`brew install --cask ciao1019/tap/arcmd` |
| 性能（README，100 万字符 / 549 章节 / 500 表格 / 9912 单元格，100 次操作） | 正文输入 P50 **0.107 ms**、P95 0.159 ms、每次 0.030 MB；退格 0.060/0.106 ms；查找框输入 0.102/0.154 ms；输入法候选 0.117/0.156 ms；滚动 4000 DIP 0.340/**2.143** ms。测量环境 Apple M5 / 24 GiB / macOS 26.5.1 / CGO_ENABLED=0；120 Hz 单帧预算 8.3 ms |

### 关于 MyGo 与 WebView 的两个容易误读的点

- **MyGo 的源码不在这个仓库里**：`go.mod` 只锁 `github.com/egoist/mygo v1.0.0-beta.9`（无 vendor、无 replace），`third_party/mygo-native-ui/` 只有一个 LICENSE 和 7 行 README。所以"MyGo 内部怎么实现"无法从本仓库取证，本文所有关于绘制/窗口的结论都是从 ArcMD 的调用方式与文档反推的。
- **`mygo.json` 里的 `"linux": {"webview": false}` 是打包开关**，意思是"不声明依赖系统 WebView 运行时"（不去拉 WebKitGTK/WKWebView/WebView2），**不是禁用 WebView API**。ArcMD 确实调用了 `win.NewWebView`，但只用于 HTML/EPUB 阅读和网页剪藏，而且这些位置有原生渲染兜底；它自己的编辑器界面一行 WebView 都不用。

功能面（阅读时的直觉 "这也能有？"）：分屏（每空间最多 4 个 pane）、白板（19 种图形、Rough 手绘风、`.excalidrawlib` 形状库、Mermaid 转白板）、原生数据库视图（`.db.md`，9 种视图 + 公式 2.0）、思维导图、KaTeX 级公式（**纯 Go 渲染，不是 JS**）、PDF/EPUB/DOCX/HTML/MDZ 导入导出、浏览器剪藏、Space Q&A（⌘J）、插件市场、CLI（100+ 动作）、**stdio MCP 服务**。

---

## 三、为什么"照搬代码"不成立

| 维度 | ArcMD | KN | 能否搬运 |
| --- | --- | --- | --- |
| 语言 | Go 925 个文件 | Rust（`memory.rs` 125 KB、`index.rs` 101 KB、`ai.rs` 30 KB）+ TS/React | ❌ 零交集 |
| UI 渲染 | MyGo immediate mode，每帧重建，无 DOM | Tauri 2 + WebView2 + React/CSS | ❌ 不存在可复用的界面单元 |
| 编辑内核 | `internal/editor`（207 文件）：自绘文本、Fenwick 树索引、IME 临时模型、700 ms 原子保存 | Milkdown/Crepe（ProseMirror） | ❌ 只在"思想"层面可借 |
| 数据层 | space/vault + `.md` 就地编辑 + frontmatter | `.md` + `.kn/` + Rust 索引 | ⚠️ 文件格式可共存，代码不可共享 |
| 核心能力 | 卡片（`internal/cards`，Zettelkasten 式知识卡）、Q&A、插件 | **间隔重复（SRS）+ 关系图谱 + AI 写作** | ❌ ArcMD 完全没有 SRS / 图谱画布 |

- **SRS 在 ArcMD 里不存在**：全仓库 grep `间隔重复|spaced repetition|flashcard|Anki|遗忘曲线` → **0 命中**。`internal/cards` 虽然叫"卡片"，但它是"知识卡片"：存成 `卡片/` 目录下的标准 Markdown + YAML frontmatter（kinds: text/quote/image/mixed/link；sources: epub/pdf/html/doc），走全文搜索/Q&A/历史/云同步，**没有任何复习调度**。
- **图谱只有数据层，没有画布**：`space_graph`（tags/links/backlinks/unresolved/orphans/deadends/outline）、页脚"反向链接 · N"、白板右上角"关联文档"浮层——但整个仓库没有 Obsidian 式可交互关系图谱视图（`**/*graph*.go` 只有 mermaid 子图解析）。
- **插件不画界面**（docs/plugins.md 原话："Plugins don't draw"）：插件只能贡献**命令 / 侧栏面板 / 声明式设置**，面板内容由插件返回 **Markdown**、由 ArcMD 用自己的样式渲染；能拿到的返回只有 `edits`（UTF-16 半开区间字面替换，合成一步撤销）、`markdown`（抽屉）、`toast`、`status`。→ 就算给 ArcMD 写 SRS 插件，也只能是"Markdown 面板 + 命令"，做不出 KN 那种复习界面（空格/1–4/回车/Esc、记忆曲线、预测图、每日上限、通知）。
- **仓库里确实没有 web 前端**（实测计数）：925 个文件中 `*.html` / `*.css` / `*.ts` / `*.tsx` / `*.jsx` / `*.vue` / `*.svelte` / `*.wasm` **全部 0 个**；唯一的 `.js` 是 `internal/clipper/defuddle.js`——它被 `go:embed` 嵌进去、注入到**远程网页**里做正文提取，不在 ArcMD 自己的界面里运行。所有 `go:embed` 都是图片、字体、CHANGELOG 这类资源。所以"从前端代码里找点能抄的东西"这条路上没有东西可找，能被搬的只有规格（§4）和算法（§4.5、附录）。
- **代价对比**：走"fork ArcMD 再加 SRS"= 在 925 个 Go 文件 + beta 阶段的 MyGo 上，从零写一棵复习引擎和它的界面，同时丢掉 KN 已有的 memory.rs/index.rs（226 KB Rust）与 M1–M5 验收体系（279+ 项检查）。不划算。

---

## 四、"漂亮、丝滑、顺手"到底来自哪里（可搬运的部分）

### 4.1 设计 token：`internal/app/theme.go`（106 KB / 2857 行，全项目唯一命名颜色的地方）

文件头一句就是答案：*"Colors come from the window's theme and the active space's look; nothing else in the package names a color."* 值得整段翻译成 KN 的 CSS 变量的 token（已按主题分组）：

- **外观骨架**：`spaceLook`（从一个空间的 1–3 个颜色推导整窗调色板：渐变 stop + ink + accent）、`spaceTheme`、`spaceBarTheme`、`mixThemes`、`darknessOf`、`pick`、`materialGrey`（Arc 的材质灰 66、透过 52%）
- **材质**：`glass()`（Arc 当前标签的 selectedFill，也就是"被选中的文档"那层）、`glassHover`、`hoverFill`、`separator`、`modalScrim`、`cardShadow`、`pluginCardShadow`；`paintGrain`/`paintGrainTint`（**颗粒质感**：白噪点，浅色主题上压暗、深色上提亮；翻页时两片错开半格，让颗粒强度不被抵消）
- **强调色纪律**：`accentFill`（把空间强调色**压暗到白字满足 WCAG 4.5:1**）、`relLuminance`；`closedInk`（关闭的置顶项 alpha 0.55）、`closeMarkInk`
- **纸上世界的两套纸**：`documentTheme`（白纸/深纸，跟随系统，不跟随空间）、`darkPaperTheme`（飞书深色：近黑纸、柔白字、更亮的蓝）、`pageStyle`/`darkPageStyle`（飞书式页面：蓝色列表符号、带行号的灰代码块、着色调 callout、表格斑马纹）
- **浮层与卡片**：`quickModalPalette`（26px 圆角、柔和高光、淡蓝活动行 **#E4EDFA**、毛玻璃 + backdrop blur + 发光描边、`<kbd>` 页脚）、`previewLook`（悬停预览卡）、`dragCardLook`（拖拽浮起的卡片）、`dashedSlotColors`（插入槽）、`bannerLook`/`toastLook`/`tourLook`
- **各处专用配色**：`docPalette`/`docIconInk`（文档图标：低饱和色相环）、`favoriteFill`/`favoriteRim`、`qaCitationLook`（取自 Kokonut UI 的 ai-citations）、`qaCodePage`（ray.so 代码卡）、`gitDiffLook`（取自 fredrikalindh/ui 的 DiffViewer）、`mergeLook`（IntelliJ 式三方合并）、`settingsLook`（Skylight 的内嵌白纸 + Brainwave 2.0 的细线行）、`versionDiffHighlight`、`spaceDeskPalette`、`whiteboardSVGPalette`

### 4.2 空间主题模型：`internal/space/theme.go`（598 行）

```go
type Theme struct {
    Colors       []string // 1 个=纯色，2–3 个=从上到下的渐变，"#RRGGBB"
    Intensity    float64  // 颜色浓度 0–1
    Noise        float64  // 颗粒 0–1
    Appearance   string   // "auto" | "light" | "dark"
    TimeGradient bool     // 24 小时 Sun Cycle 天空渐变（随时间变化）
}
```

颜色目录直接抄 Arc 的四组各九色：`Brand`（#F2EAE4、#F29BBB、#A6729D、#F25E6B、#FF8558、#F8D558、#34E895、#6CBAD9、#666789）、`BrandPairs`（#EFF1E3、#EFB19B、#A6727F、#EAAF5A、#F0E941、#A4F454、#38E5E7、#7F7EDC、#7F6589）、`Drab`（#4E3A5A、#693558、#8F4042、#B16D40、#D7B35D、#CDCCA4、#7AA982、#226149、#26456B）、`Pastel`（#FEFBFA、#FFE9F3、#F1D1EC、#FFCBD1、#FFE0D3、#FFF9E5、#DEFDEB、#DCF3FC、#C5C6E5）、`Greyscale`（#FFFFFF … #000000 九级）。

> 这套模型本身来自 **cra**（MIT，Victor Kildahl）对 Arc 主题编辑器的测量——也就是说"Arc 的配色是怎么算出来的"这件事已经有开源实现可参照，ArcMD 又把它 Go 化了一遍。

### 4.3 文档样式可配置：`internal/prefs/style.go` + `style.json`

用户可以写一份 `style.json`（与 prefs.json 同目录）覆盖**纸上排版与配色**：`boldWeight`、`headingWeight`、`tableAlign`、`tableHeaderAlign`、`tableHeaderWeight`，以及 light/dark 两套 `StylePalette`（约 20 个字段：paper/text/muted/headingText/boldText/accent/tableHeader/tableHeaderText/tableLine/tableStripe/highlight/highlights{}/textColors{}/cellFills{}/codeFill/codeBorder/codeText/inlineCodeFill/inlineCodeText/inlineTexFill/texBlockFill/quoteBar）。另有纸色预设 `"" | warm | sepia | sage | slate`。

**这是"定制化"最直接的入口**：配置文件驱动、字段明确、可以照抄字段名做成 KN 的主题编辑器。

### 4.4 交互与快捷键规格

- 侧栏节奏（`internal/app/sidebar.go` 实测值）：行高 28–30 px，圆角 5/6/8/10/12 px，行间距 2/6 px，左右内边距 10 px；Space 圆点 30×30 r8；底部 space bar 高 36 gap 2 r10；Space 头高 36 r12；"已修改"小点 6×6 r3 用强调色；关闭按钮 r6。
- 触发式输入：`/` 插入菜单、`[[` 链接补全（模糊匹配所有空间文档名，最多 8 个，无完全匹配时末尾给"新建文档"）、`:` 表情、`@` 日期。
- 关键键位：`⌘K` 命令栏、`⌘J` 空间问答、`⌥⌘T` 今日笔记、`⌘D` 段落书签 + `⌃⌘↑/↓` 跳转、`⌥⌘G` 新建数据库、`⌥⌘P` 页宽、`⌘+/-/0` 缩放、`Esc` 选整块 + `⇧↑/↓` 扩选多块、`⌘` 点击 `[[…]]` 打开文档。
- **快捷键可以改**（`internal/app/keymap.go`）：设置页里可搜索、点一下再按新组合；Esc 取消、⌫ 清除；要求包含 ⌘/⌃/⌥（功能键除外），固定的几个键拒绝覆盖，冲突的旧键会被自动清除并提示。
- 分屏手感：独立圆角卡片、2 DIP 活动描边、10 DIP 卡间距、最小 200 DIP、六点等分配对吸附、分隔条可键盘操作。
- 窗口：隐藏标题栏，红绿灯压在侧栏上，侧栏用空间色"洗"过 vibrancy，正文装在一张圆角卡片里；Windows 用 `TitleBarHidden + HideWindowButtons` 保原生阴影/圆角/上边缘拖拽，最大化按钮打 `ui.Element.MaximizeButton` 拿 Win11 Snap Layouts。

### 4.5 编辑手感背后的算法（值得照着在现有编辑器上做优化）

- 布局按 `block ID + runs + metrics + width` 缓存，选区移动复用几何；
- 索引层用**两棵 Fenwick 树**同时维护 UTF-16 与 UTF-8 长度 → 改文本对数时间，绝对位置按需解析，只有需要整体值的消费者才物化扁平字符串；
- 连续纯文本修订只 reshape 受影响的最顶层块，高度变化平移后续几何（不变高就跳过）；只有列/结构变化才整体重排；
- **IME preedit 改的是临时模型**（候选走同一条局部文本+布局路径，不进历史、不推进已提交版本），composition 提交时合成一个事务；
- 自动保存等 700 ms（用帧时钟）+ 原子替换；
- minimap 每帧最多 600 根条，按文档/版本/宽高缓存，绝不重新 shape 文档；
- 查找用 Unicode-aware KMP；大文档（>800 叶 / >12 万字符）虚拟化离屏 shaping + LRU 缓存。
- 以上每一条都有 `文件:行号` 证据、基准数字和三档移植判断，见附录 §9。

### 4.6 数据格式约定（决定"两个应用能不能共用一份库"）

正文就是标准 `.md`，就地编辑；超出 CommonMark 的富属性全部用**降级友好**的写法：YAML frontmatter（图标/封面/字数目标/标题编号）、`<mark>`、`<span style="color:…;background-color:…">`、`<kbd>`、HTML 注释、`> [!NOTE]` callout、`<details>`、可调尺寸/对齐的图、富表格、多栏 `<div class="arcmd-columns">`；`internal/editor/markdown.go` **无损往返**，没改过的块用 `ImportSource` 保留作者原始字节。

对 KN 的意义：**同一份 `.md` 库可以被 KN 和 ArcMD 同时打开**（ArcMD 的 frontmatter 属性面板会原样显示 KN 的调度字段，KN 的 watcher 也能看到 ArcMD 的修改），这是"共存路线"的技术基础。

---

## 五、四条路线

| 路线 | 做法 | 成本 | 风险 |
| --- | --- | --- | --- |
| **A（推荐）借规格，不动技术栈** | 把 theme.go / space.Theme / style.json / 侧栏与浮层度量翻译成 KN 的 CSS 变量 + 交互；按 4.5 优化现有编辑器 | 中（纯前端，可分批） | 低；不引入新运行时 |
| **B 共存互通** | KN 管 SRS/图谱/AI，ArcMD 管阅读与编辑，共用一份 Markdown 库；需要联动时用 `arcmd mcp`（stdio MCP，含 space_graph/search/grep/read/outline/links 工具）或 CLI 100+ 动作 | 小（先手工共库，再考虑 MCP） | 两边都写文件 → 需要 KN 的 watcher 与冲突处理配合；ArcMD 的富属性对 KN 是未知语法 |
| **C 给 ArcMD 写 SRS 插件** | WASM（wazero/WASI）插件，权限 `space:read/space:write/secrets/ui:panel`，面板返回 Markdown、命令做打分 | 中 | **天花板很低**：插件不能画界面，复习只能是 Markdown 抽屉；调度状态要另存（`plugins-data/<id>/` 或 frontmatter） |
| **D fork ArcMD** | 在 925 个 Go 文件上重建 SRS + 图谱 + AI 写作 | 极高 | MyGo 仍是 beta；丢掉 KN 现有 226 KB Rust 核心与 279+ 项验收；两个项目从此只留一个 |

**建议顺序**：A 先做（收益/成本比最高，且可验证——做完就能和 ArcMD 截图逐项对比）→ B 作为补充（想要 ArcMD 的阅读体验时不必二选一）→ C 只在"确实想以 ArcMD 为主力编辑器"时才考虑 → D 不建议。

---

## 六、如果走 A，第一步可以做什么

1. **建 token 层**：把 `theme.go` 的分组翻成 KN 的 `--kn-*`（现有变量见下表），先做"空间/主题"这一层——KN 目前只有 light/dark 两套固定值，没有"一个主题色推导整窗调色板"的概念。
2. **补三件材质**：颗粒（噪点 + 深浅方向）、玻璃（当前标签 selectedFill）、悬停/hover 的透明度阶梯；再统一阴影为"柔和大阴影 + 1px 内描边"（ArcMD 的 `cardShadow` 写法，KN 现在已经是这个形状，只需对齐数值）。
3. **强调色纪律**：把 KN 的 `--kn-accent` 换成"从主题色推导 + 白字对比度 ≥ 4.5:1 的压暗版本"（ArcMD `accentFill` + `relLuminance` 可直接照抄公式）。
4. **文档样式文件**：照 `style.json` 的字段名给 KN 做一份 `style.json`（boldWeight/headingWeight/tableAlign/light+dark palette/paperPresets），这样"定制化"不用改代码。
5. **几何对齐**：侧栏行高/圆角/间距按 4.4 的数值表微调；补 `[[` 补全、`:` 表情、`@` 日期、`/` 菜单这几个"顺手"的触发点。
6. **快捷键可改**：照 `keymap.go` 的交互（可搜索、点按录制、Esc 取消/⌫ 清除、冲突提示、固定键保护）给 KN 做快捷键设置页。

KN 现有变量（改之前先看这张表）：

| 变量 | 亮色 | 暗色 |
| --- | --- | --- |
| `--kn-radius` | 8px | 8px |
| `--kn-chrome` | rgba(243,243,243,.72) | rgba(32,32,32,.72) |
| `--kn-surface` | rgba(255,255,255,.88) | rgba(28,28,28,.9) |
| `--kn-raised` | #ffffff | #2b2b2b |
| `--kn-border` / `-strong` | rgba(0,0,0,.09) / .18 | rgba(255,255,255,.09) / .2 |
| `--kn-text` / `--kn-muted` | #1c1c1c / #666666 | #f0f0f0 / #a8a8a8 |
| `--kn-hover` / `--kn-active` | rgba(0,0,0,.055) / .09 | rgba(255,255,255,.065) / .11 |
| `--kn-accent` / `--kn-accent-text` | #0f6cbd / #ffffff | #60cdff / #0b1418 |
| `--kn-accent-soft` | rgba(15,108,189,.13) | rgba(96,205,255,.16) |
| `--kn-danger` | #c42b1c | #ff99a4 |
| `--kn-shadow` | 0 10px 28px rgba(0,0,0,.2), 0 0 0 1px rgba(0,0,0,.08) | 0 10px 28px rgba(0,0,0,.5), 0 0 0 1px rgba(255,255,255,.1) |

---

## 七、法律与边界

- ArcMD 代码是 MIT：可以整段照抄进 KN，但要**保留版权与许可声明**（"Copyright (c) 2026 ArcMD contributors"，以及 third_party 里 cra / kokonutui 等各自的 MIT 声明）。
- **品牌不可沿用**：名字、图标、promo 图、UI 里的 logo 不在代码许可范围内；也不要对外宣称"KN 是 ArcMD/Arc"。
- ArcMD 自己也大量借鉴了 Arc（浏览器）的视觉与交互，并对 cra（MIT）做了署名——沿用同一套"署名 + MIT"的纪律即可。

## 八、证据索引（工作副本路径）

- 架构：`docs/architecture.md`（394 行，模块图、窗口/分屏/编辑器/字体/转写/插件宿主）
- 插件规范：`docs/plugins.md`（176 行，"Plugins don't draw"、WASM 宿主 ABI、权限、市场）
- 构建与平台：`docs/building.md`（197 行，各平台打包、签名更新、Homebrew）
- 设计 token：`internal/app/theme.go`、`internal/space/theme.go`、`internal/prefs/style.go`
- 交互：`internal/app/{sidebar.go,view.go,palette.go,keymap.go,links.go,settings.go}`
- 编辑器内核：`docs/architecture.md` 后半 + `internal/editor/*`（207 文件）
- 卡片（非 SRS）：`internal/cards/cards.go`
- PKM/图谱数据层：`internal/{wiki,search,agent,agentmcp,spacefs}`、`internal/app/agentctl_pkm.go`
- 性能：`docs/performance.md` 与 `docs/performance/<日期>/report.md`（如 `docs/performance/2026-11-13-algorithms/report.md`），基准工具 `tools/perf`、无头驱动 `internal/uitest`
- 本机副本：`C:\Users\xywan\AppData\Local\Temp\arcmd-inspect\ArcMD-main`

---

## 九、附录：编辑器内核解剖（子代理 arcmd-arch 回收，2026-12-17 00:30）

### 9.1 模块分工（行号即证据）

| 模块 | 职责 | 证据 |
| --- | --- | --- |
| `canvasinput` | 输入路由；**只有处理器真的消费了事件才 `Repaint()`** | `input.go:44-51` |
| `textlayout` | 文档级行布局 + 命中测试，**保留 UTF-16 坐标系**；字形 shaping 交给 MyGo 的 `ui.ShapeRichTextWith` | `layout.go:1-2`、`:41-46`、`:77-81` |
| `fontlib` | 字体校验 + 内容寻址副本；**全项目唯一使用 `go-text/typesetting` 的地方**（只用来解析/枚举已装字体） | `fontlib.go:19-23`、`system.go:7-8` |
| `document` | UTF-16/UTF-8 双 Fenwick 索引，`LeafAt` 是 O(log B) | `internal/document/index.go:5-8`、`:99-109` |
| `editor` | 块布局、虚拟化、缓存、滚动、IME 组合 | `virtualize.go`、`buffer.go`、`incremental.go`、`spatial.go`、`fenwick.go`、`layoutcache.go` |

窗口与循环：`ui.View(a.View)` 作为窗口 Content（`internal/app/view.go:34`）、建窗 `app.go:744-754`（`TitleBarHidden` / `TrafficLightPosition` / `Vibrancy`；Windows 走 `windowframe_windows.go:10-25` 的 `HideWindowButtons`）、`app.go:786` `mygo.App.Run()` 起循环；动画是 immediate mode 上的例外（`ui.Animate` / `ui.Transition` / `p.AnimationFrame()`）。

### 9.2 「手感好」的 7 个具体决定

1. **离屏高度提示零堆指针**：`runsStamp` 是 128 位无指针指纹——"so thousands of offscreen height hints retain zero heap pointers for GC"（`virtualize.go:29-34`）。
2. **高度变化 O(log N)，不是线性搬移**：`fenwick64` 后缀区间加，一次编辑同时更新后面的行、句柄、装饰、折叠区、缩放条（`fenwick.go:3-8`、`view.go:115-118`）。
3. **保序包围树做命中测试，并把 float32 矩形重贴合**：能同时处理并排栏与合并单元格，"preserves exact caret hit testing even after many fractional translations"（`spatial.go:9-19`）。
4. **一次编辑只重排一个块**：`relayoutText` 按稳定 ID 增量重排，表格整块重建、其余才回退全量（`incremental.go:12-13`）。
5. **有界 LRU 形状缓存 768 + 128 滞后**：`cachedShape{key, runs, width, layout, lastUsed}`（`view.go:790-796`、`virtualize.go:21`、`:1473-1488`）。
6. **只在消费输入时重绘**，没有逐帧无条件失效。
7. **后台编辑器挂起时释放绘制缓存但保留几何与高度提示**，切回来滚动位置不跳（`layoutcache.go:22-24`）。

### 9.3 IME 与大文档

- 组合输入（`buffer.go:195-253` `SetMarkedText`）先尝试 `CaptureLeaf` + `PreviewLeafReplace` 做**叶子级预编辑预览**，失败才退化成整文档快照；`UnmarkText:254-259` 提交、`cancelComposition:260-269` 回滚、`Undo:270-273` 先取消组合。候选窗本身是系统的，ArcMD 只绘制预编辑文本；macOS 上拼音候选浮窗会遮挡弹层，于是 `ime_darwin.go:26-70` 用 purego 调 `NSTextInputContext` 的 `discardMarkedText` / `deactivate` / `activate` 主动收掉它。
- 虚拟化阈值：**800 个 leaf 或 12 万字符**才启用（`virtualize.go:16-27`）；离屏块只留 `heightHint`，`materializeRows` 按可见范围惰性成形。
- 仓库自带基准：IME 候选连续更新 **91.048 → 0.264 ms**、分配 **273 → 0.059 MB/op**（`docs/performance/2026-11-13-algorithms/report.md:26-29`）；27 组前后截图里 **21 组像素级一致**，其余 6 组只差一个 3×52 的闪烁光标（`:58-59`）。

### 9.4 三档可移植性（与 §5 的路线结论一致）

- **可搬运（纯算法/数据，照着重写）**：双 Fenwick 文档索引与 leaf 寻址；行布局/命中测试契约（`caretGeometry{Caret, IndexAt, Previous, NextBoundary}`、`TextLine{Start, End, RTL}`、`SelectionRects` / `HighlightRects`）；虚拟化策略（阈值 + 指纹 + 768/128 缓存 + 增量块重排）；保序包围树与 float32 重贴合；Fenwick 后缀高度累加；IME「叶子级预览 + 提交/回滚」模型；字体校验/内容寻址（Rust 侧对应 `skrifa` / `ttf-parser`）。
- **需重写（有对等物，但 API/坐标/调度都不同）**：shaping 调用层（`ui.ShapeRichTextWith` → `parley` / `cosmic-text` / `rustybuzz`，并且要把贯穿全文的 UTF-16 偏移改成字节/字符索引）；immediate-mode 的每帧重建（→ React 声明式 + 显式状态，`ui.Transition` → CSS/Framer Motion）；`Repaint()` 失效模型（→ React 渲染调度，得自己实现视口虚拟化与测量缓存）；输入与 IME（DOM 的 `compositionstart/update/end` 与 marked text 语义并不等价）。
- **搬不动（本质依赖原生）**：MyGo 的 GPU 自绘与窗口壳（vibrancy、隐藏标题栏、红绿灯、Snap Layouts）、系统菜单与托盘、原生 IME 上下文控制、原生无障碍树桥接（`internal/editor/access.go:23` 反射注入 MyGo Access 节点）、系统原生输入传输，以及 `internal/uitest` 无头驱动 + `tools/perf` 的无窗口帧流水线（README 那张性能表的测量前提）。
- 一句代价：**Tauri 恰恰引入了 ArcMD 刻意避免的系统 WebView 依赖**。把这套算法搬到 KN 之后不会"变慢"，而是换成浏览器/WebView 的实现，并失去 ArcMD 现在的度量精度和"零 WebView 依赖"这条卖点。
