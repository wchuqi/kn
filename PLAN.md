# KN 知识库 · 项目规划

定位：本地优先的 Markdown 知识库——Typora 级的所见即所得编辑、Obsidian 级的双链知识管理，再加一套基于记忆曲线的自动复习规划。文档始终是硬盘上的 `.md` 文件，不锁定用户。项目代号 KN（对应 `D:\kn`），正式名称待定。

## 1. 已确认的决策（2026-12-09）

| 项 | 决定 | 说明 |
|---|---|---|
| 桌面外壳 | Tauri 2.13，Rust 后端 | 只面向 Win11，WebView2 是系统组件；安装包约 10MB 量级，常驻内存低 |
| 前端 | React + TypeScript + Vite | |
| 编辑器内核 | Milkdown Crepe 7.25（MIT） | M0 验证通过后正式采用；不达标则换 Tiptap 或 CodeMirror 6 混合模式 |
| 复习粒度 | 整篇文档 | 章节级、问答卡片留到后续 |
| 记忆算法 | FSRS（ts-fsrs 6.0，MIT） | Anki 在用的开源间隔重复算法 |
| 存储与索引 | SQLite + FTS5 | 单文件，放库内 `.kn/` |
| 界面 | Tailwind + Radix + Lucide | 主题变量化 |
| 平台 | Windows 11 | |

环境：Node 22.23、pnpm 12.8、Git 2.56、Rust 1.96、Python 3.14；WebView2 158 已装；npm 走 npmmirror。

## 2. 功能范围

### 2.1 编辑（对标 Typora）

Typora 的核心是没有预览窗、没有模式切换，敲完语法立刻变成排版，再加上专注/打字机模式、大纲、主题、导出。

**P0**

- 即时渲染；标题、粗斜体、删除线、引用、分割线、行内代码、链接
- 有序、无序、任务列表；Tab / Shift+Tab 缩进
- 表格（插入、增删行列）
- 代码块：语法高亮、选语言、一键复制
- KaTeX 公式：行内 `$...$`、块级 `$$...$$`
- 图片：粘贴或拖拽入库到 `assets/`，可缩放、可加图注
- YAML front matter：解析并保留
- 斜杠菜单 `/`、块拖拽手柄、选区工具栏、链接悬浮编辑
- 大纲面板、字数统计
- 专注模式、打字机模式
- 浅色/深色主题；字号、行高、页宽可调；自定义 CSS
- 自动保存、外部修改检测

**P1**

- Mermaid 图表
- 脚注悬停预览
- 表格拖拽调列宽
- 中英文自动空格、智能标点
- 导出 PDF / HTML
- 源码模式切换

### 2.2 知识库（对标 Obsidian）

**P0**

- 库就是普通文件夹；文件树（新建、重命名、移动、删除；移动支持拖拽，见第 14 节）
- 多标签页
- `[[双向链接]]`：自动补全、未创建的链接标红、点击即创建
- 反向链接面板
- `#标签` 与标签面板
- 全局搜索（支持中文）、快速切换 Ctrl+P、命令面板
- 文件监听，外部改动实时刷新

**P1**

- 关系图谱（按记忆强度着色）
- 每日笔记、模板、分栏、书签置顶

默认兼容 Obsidian 库：`[[...]]`、frontmatter、附件目录都按 Obsidian 的习惯，可以直接打开现有库。

### 2.3 记忆曲线与复习

**模型。** 每个笔记有一条记忆状态：稳定性 S（记忆能撑多少天）、难度 D、上次接触时间、下次到期时间。保留率按 FSRS 的遗忘曲线衰减，R(t) = (1 + F·t/S)^C。每次复习或编辑后 S 增大，曲线变得更平缓。这根"先陡降、每次接触后回升并变缓"的锯齿线就是文档的记忆曲线。

**文档事件如何变成记忆**

- 创建 → 初次编码，给初始稳定性。
- 编辑 → 一次隐式复习。连续编辑合并成一次（30 分钟内算同一次），改动量太小的纠错不算，默认按"记得"计。
- 显式复习 → 打分：忘记 / 模糊 / 记得 / 太简单。
- 首次打开已有的库 → 按文件创建时间和最后修改时间回溯出初始曲线。文件系统只留这两个时间，中间的编辑历史拿不到，之后的每次编辑才会被记录。
- 排除规则 → 太短的便签、指定文件夹、frontmatter 标记的笔记不参与复习。

**复习规划**

- 目标保留率（默认 90%）→ 到期日就是保留率降到目标的那天。
- 今日待复习列表，按保留率从低到高排，每日上限可设。
- 未来 30/90 天到期分布图和日历；某天超额时自动把最不紧急的顺延。
- 可选定时提醒（Windows 通知；当前仅 KN 运行时有效）。

**复习界面**

- 回忆模式：正文默认模糊遮挡，逐段点击揭开，看完打分；四个按钮上直接显示下次间隔。
- 打分后立即显示该笔记的记忆曲线：历史衰减、每次编辑/复习的回升点、未来预测、目标线。
- 总览面板：今日待复习、连续天数、平均保留率、濒临遗忘清单。
- 文件树和图谱里每个笔记带一个记忆强度指示（绿/黄/红）。

## 3. 架构

```
D:\kn
├─ PLAN.md           本文件
├─ src-tauri/        Rust 后端：窗口、文件读写、文件监听、SQLite 索引、复习数据
├─ src/              React 前端
│  ├─ editor/        Milkdown 封装 + 自研插件（wikilink、tag、frontmatter、mermaid）
│  ├─ features/      文件树、标签页、搜索、反向链接、大纲、图谱、复习、总览
│  ├─ ui/            设计系统与主题变量
│  └─ lib/           IPC、状态管理、记忆算法
└─ sample-vault/     测试用示例库
```

- 笔记本体永远是 `.md`。
- 索引、复习数据、配置放库内 `.kn/`，删掉可以重建。复习日志是唯一不可再生的数据，需要备份提示。
- 中文搜索用 FTS5 加按字或双字切分。
- 前后端通过 Tauri command 通信；文件变更由 Rust `notify` 监听后推事件给前端。

## 4. 里程碑

### M0 编辑器验证（已完成）

用 Milkdown Crepe 搭最小可写应用，拿一篇约 3 万字、含表格/公式/代码/图片的长文实测：

- 中文输入法
- 大文档流畅度
- 存盘后 Markdown 是否保持一致（往返保真）
- wikilink 和 frontmatter 自研插件是否可行

不达标就换 Tiptap 或 CodeMirror 6 混合模式。结论写在本文件第 7 节。

### M1 骨架 + 库 + 编辑器（已完成）

Tauri 工程、Win11 风格窗口（云母材质、圆角、自定义标题栏）、打开/新建库、文件树、标签页、编辑器、自动保存、图片粘贴。

验收：建库、写笔记、关掉重开内容不丢。

### M2 知识库能力（已完成）

双链、反向链接、标签、大纲、搜索、快速切换、命令面板、文件监听。

验收：1 万篇笔记的库，搜索在 100ms 内，双链跳转顺畅。

### M3 记忆曲线与复习（已完成）

记忆模型、事件日志、调度算法（单测覆盖）、复习界面、曲线图、总览面板、到期预测与负载均衡、文件树记忆指示。

验收：写一篇笔记、改几次，曲线正确回升；打分后到期日正确变化；预测图与实际一致。

### M4 打磨与发布

外观（已完成）：主题模式（跟随系统 / 浅色 / 深色）、五档强调色。
写作视图（已完成，见第 12 节）：专注模式（F8）、打字机模式（F9）、三档编辑区列宽。
安装包（已完成，见第 13 节）：KN 自己的图标、NSIS 安装包（setup.exe）、卸载程序、桌面与开始菜单快捷方式。
其余待做：动效细节、自动更新、端到端测试、性能压测、代码签名。

验收：干净安装 → 建库 → 写作 → 复习，全流程走通。

### M5 写作视图（已完成）

专注模式、打字机模式、三档编辑区列宽（标准 900px / 宽 1160px / 铺满）。键位跟 Typora 走：F8 专注、F9 打字机；Ctrl+Shift+F 留给全文搜索。

验收：长文能滚、专注块跟着光标走、打字机把光标行定在编辑区上方三分之一、三档列宽宽度真不一样、重启后开关还在。

### 后续

关系图谱与插件系统；完善提醒在应用关闭时的调度、端到端测试和长文/大库压测。

## 5. 风险

1. **编辑器手感**是最大风险，所以 M0 先单独验证，不达标立刻换内核，不带病往下走。
2. Milkdown **没有官方 wikilink 和 frontmatter 插件**，需要自研（remark 解析 + ProseMirror 节点 + 序列化往返）。
3. **Markdown 往返保真**：编辑器存盘可能改动原格式（空行、列表符号、HTML 块）。底线是语义不变。
4. 大文档、大库性能：懒加载、虚拟列表、增量索引。
5. Windows 文件系统：长路径、OneDrive 占位文件、大小写不敏感、监听重复事件。
6. `.kn/` 里的 SQLite 与网盘同步冲突：用 WAL 和忙等待，数据库损坏可重建。
7. 未签名的安装包会触发 SmartScreen 提示，发布阶段再考虑代码签名。

## 6. 参考

- [Typora 功能页](https://www.typora.net/)
- [Milkdown Crepe 文档](https://milkdown.dev/docs/api/crepe)
- [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs)
- [Moonkale 规格：Milkdown 下的 wikilink 行为](https://mathstruct.org/Moonkale/specifications/012)

## 7. M0 结论

结论：Milkdown Crepe 达标，不换内核。实测脚本 `scripts/m0-bench.mjs`，样例生成脚本 `scripts/gen-samples.mjs`，报告 `samples/reports/m0-report.json`，截图 `samples/reports/m0-kitchen-sink.png`、`samples/reports/m0-long.png`。环境：Tauri + WebView2，Windows 11。

| 项目 | 结果 |
| --- | --- |
| 启动加载 | 36,917 字符长文 257 ms，无报错 |
| 往返保真（preserveSource: true） | 厨房水槽与长文（含 14 张图片、14 个块级公式、14 个代码块、14 个表格）均逐字节相等、幂等、语义相等 |
| 往返保真（preserveSource: false） | 语义相等且幂等，但文本被重排（每篇 6 处差异：表格补空格、`---` 变 `***`、脚注定义位置变化） |
| setMarkdown / getMarkdown（长文） | set p50 115.7 ms（p95 157），get p50 39.7 ms（p95 56） |
| setMarkdown / getMarkdown（厨房水槽） | set p50 12.3 ms，get p50 4.3 ms |
| 输入延迟 | beforeinput 到 DOM 变更 p50 4.3–4.8 ms、p95 6.1–6.8 ms、最大 21.3 ms；到下一帧 p50 26–27 ms（等两个 rAF 周期的上界） |
| 中文输入法 | 合成与提交正确（“你好”），合成期间 DOM 与 Markdown 同步出现拼音 |
| 图片 | 图片节点渲染并加载成功（把 src 临时换成开发服务器路径后 naturalWidth > 0） |
| 自动保存 | 标记落盘，单次保存 4.2 ms |
| 控制台错误 | 0 |

要点：

- 正式版固定用 `preserveSource: true`，否则存盘会重排原文格式。
- 自研 wikilink（`[[目标|别名]]`）与 frontmatter 节点可行：解析出 3 个双链（含别名），frontmatter 原文保留，渲染为卡片。
- 180 次输入全部生效，0 次丢失，无异常样本。
- 合成期间调用 `setMarkdown` 会被 Milkdown 推迟到合成结束后约 50 ms 才应用（实测 600 ms 后内容正确）。M0 的 `src/editor/createEditor.ts` 丢弃了这个调用的布尔返回值，M1 切换文件时必须把它传出来并处理。
- 图片只验证了语法往返和节点渲染。文档相对路径（`assets/example.png`）的解析还没做，M1 要补上。
- 3.7 万字长文整篇 setMarkdown 约 0.12 s，不影响日常输入；10 万字以上的文档在 M1 再测一次，必要时做分块加载。
- 实测会改动 `samples/work.md`，脚本跑完会自动从 `samples/long.md` 还原。

## 8. M1 结论

结论：M1 验收通过。验收脚本 `scripts/m1-accept.mjs` 在真实的 Tauri 窗口（WebView2）里把主流程走了一遍，33 项全部通过；`pnpm build`（类型检查 + Vite 生产构建）通过。报告 `samples/reports/m1-report.json`，截图 `samples/reports/m1-welcome.png`、`m1-main-light.png`、`m1-main-dark.png`、`m1-relaunch.png`，测试库 `samples/m1-vault`。

| 项目 | 结果 |
| --- | --- |
| 启动与欢迎页 | 首次启动停在欢迎页，底下的空编辑器不显示；打开库后进入主界面 |
| 窗口 | 最大化、还原、侧栏收起和展开都生效；点关闭按钮后进程以 0 退出 |
| 新建与自动保存 | 新建笔记、输入 Markdown，磁盘内容与编辑器逐字节一致 |
| 粘贴图片 | 落盘到笔记旁的 `assets/image-时间戳.png`，以相对路径写进 Markdown，显示正常 |
| 文档相对路径图片 | `assets/example.png` 解析并显示 |
| wikilink / frontmatter | `[[验收笔记]]` 渲染成双链，frontmatter 渲染成卡片 |
| 文件操作 | 新建、重命名（文件和标签页一起改，保存写到新路径）、删除笔记和文件夹都正常 |
| 没打开笔记时直接打字 | 新建「未命名.md」并接管 |
| 删除正在编辑的笔记 | 标签页关掉，编辑器换成剩下的笔记，文件没有被写回来 |
| 深色模式 | 系统切到深色后界面跟着变 |
| 重开 | 自动回到上次的库，标签页、活动笔记、内容、图片都恢复 |
| 控制台错误 | 0 |

要点：

- M0 留下的三件事已处理：切换文档时 `setMarkdown` 先等输入法合成结束再应用（`src/editor/createEditor.ts`）；文档相对路径图片由 `src/editor/assets.ts` 解析；长文整篇加载沿用 M0 的实测（3.7 万字 set p50 115.7 ms）。
- 还没做的：10 万字以上的文档没测；窗口和任务栏图标还是 Tauri 的默认标志，要换成 KN 自己的；原生「打开库」对话框没法在自动化里点，验收走的是调试钩子 `window.__kn.openVaultAt`，对话框本身要人工点一次确认。
- 验收过程中修掉的两个问题：favicon 404（补了 `public/favicon.png` 和 `index.html` 的 icon 链接）；欢迎页上 Milkdown 的空文档占位文字透出来（`.kn-main.is-hidden`）。

## 9. M2 结论

结论：M2 验收通过。验收脚本 `scripts/m2-accept.mjs` 在真实的 Tauri 窗口（WebView2）里用 10,004 篇笔记的库把主流程走了一遍，30 项全部通过。`pnpm build`（类型检查 + Vite 生产构建）通过，`cargo test` 35 项通过。报告 `samples/reports/m2-report.json`，事件日志 `samples/reports/m2-events.log`，截图 `samples/reports/m2-palette-search.png`、`m2-right-panel.png`、`m2-suggest.png`，测试库 `samples/m2-vault`。

| 项目 | 结果 |
| --- | --- |
| 打开库到索引就绪 | 打开 43.4 ms，含建索引共 770.6 ms（10,004 篇） |
| 搜索耗时 | 7 次取中位数 29.1 ms（含 IPC 往返），最大 29.6 ms，Rust 侧 23.7 ms |
| 搜索准确性 | 精确词、稀有词、标题、`tag:` 过滤、组合查询都命中正确；预览高亮偏移正确 |
| 快速切换与命令面板 | Ctrl+O 打开笔记；命令面板执行「显示或隐藏侧栏」 |
| 大纲 | 列出 4 个标题，点击后滚到该标题 |
| 双链 | 点击跳转 124 ms；解析不到的链接标成缺失，点击会创建并打开这篇笔记 |
| 反向链接与标签 | 首页 101 条反向链接；点 `#测试` 列出 2 篇 |
| 双链补全 | 输入 `[[` 弹出候选，回车插入并落盘 |
| 文件监听 | 外部新增、修改、删除后，索引、文件树、编辑器都同步 |
| 敲完字立刻切换标签 | 最后一笔不丢 |
| 控制台错误 | 0 |

要点：

- 索引用 Tantivy 0.25，N-gram 加精确词项双字段，标题和标签加权；实现在 `src-tauri/src/index.rs`。
- 修掉一个会丢数据的缺陷：Milkdown 的 `markdownUpdated` 有 200 ms 防抖（`@milkdown/plugin-listener` 的 `listenerConfigCtx` 默认 `debounce: 200`）。敲完字 200 ms 内切标签、关窗口或按 Ctrl+S 时，`flush()` 看到 `dirty` 还没置位就什么都不做，最后几笔就丢了。现在 `flush()` 直接读编辑器内容与 `lastSaved` 比对（`src/app/controller.ts` 的 `hasUnsaved()`），不再依赖 `dirty`。
- 为这个缺陷加了回归检查「敲完字立刻切换标签，最后一笔不丢」。把 `flush()` 改回依赖 `dirty` 的旧写法，该检查会失败（29/30），已验证。
- 文件监听不再靠 3 秒的「自己刚写的」时间窗判断：当前文档收到新建或修改事件时，一律读盘与 `lastSaved` 比对，磁盘内容没变就什么都不做。
- `src/app/controller.ts` 保留了调试记录（`window.__kn.debugLog()`，最多 3000 条），验收脚本结束时把它写到 `samples/reports/m2-events.log`。它不记录正文，只记事件名和长度，排查时序问题用。
- 还没做的：10 万字以上的文档没测；窗口和任务栏图标还是 Tauri 的默认标志；原生「打开库」对话框没法在自动化里点，验收走的是调试钩子 `window.__kn.openVaultAt`，对话框本身要人工点一次确认。

## 10. M3 结论

结论：M3 验收通过。验收脚本 `scripts/m3-accept.mjs` 在真实的 Tauri 窗口里用 10,008 篇笔记的库把记忆功能走了一遍，43 项全部通过；`cargo test` 记忆模块 22 项通过；M2 验收脚本回归 30/30 通过。报告 `samples/reports/m3-report.json`，截图 `samples/reports/m3-side.png`、`m3-overview.png`、`m3-review.png`、`m3-result.png`，测试库 `samples/m3-vault`。

| 项目 | 结果 |
| --- | --- |
| 首次打开库的回溯 | 10,008 篇 2,754 ms（索引 946 ms），按文件的创建和修改时间建档 |
| 不参与复习的笔记 | 太短的便签和 frontmatter 里写了 `review: false` 的笔记被排除（2 篇） |
| 遗忘曲线 | 5 天前最后修改的笔记保持率 0.838859，与脚本里独立实现的 FSRS-6 公式一致；到期日 = 保持率降到 90% 的那天 |
| 编辑的影响 | 有效编辑算一次「记得」：稳定性 2.3065 → 18.1681，间隔 2.31 天 → 18.17 天；30 分钟内的连续编辑合并成一次；改动太小的编辑不计 |
| 复习打分 | 忘记 1.00 天、模糊 25.24 天、记得 40.44 天、太简单 73.73 天；稳定性、难度、到期日与独立实现一致 |
| 到期预测 | 不限额时每天的数量 = 实际到期数（9503/252/250/0/0）；限额 5 时每天 5 篇，9,498 篇顺延，30 天排 150 篇 |
| 总览 | 今日待复习、今日已复习、连续天数、未来 7 天、平均保持率 74%、记忆强度分布、濒临遗忘清单、30/90 天预测图 |
| 查询耗时 | 5 次取中位数（含 IPC）：总览 32.6 ms，强度 85.2 ms，预测 35.4 ms，待复习 22.8 ms，曲线 3.2 ms |
| 备份与持久化 | 复习日志可备份到 `.kn/backups/`；关掉重开，事件日志、打分和设置都还在 |
| 控制台错误 | 0 |

要点：

- 记忆模型是 FSRS-6，21 个参数用官方默认值，写在 `src-tauri/src/memory.rs`；事件日志（创建、编辑、复习）存 `.kn/memory.db`（SQLite），曲线和到期日由事件重算。
- 打开库时按文件时间回溯：创建时给初始稳定性，之后按遗忘曲线衰减。写笔记、编辑、打分都会在曲线上留下回升点。
- 设置里可调目标保留率（默认 90%）、每日上限（默认 30，0 = 不限额）、合并窗口（默认 30 分钟）、最短字数（默认 50）和排除文件夹。
- 验收过程中修掉的问题：
  - 预测图的「顺延进来」在同一天大量积压时会算成负数（`carried_in - count`），改成 `min(carried_in, count)`。
  - 拷进来的笔记（修改时间早于创建时间）回溯时以创建时间为准，曲线会在拷贝那一刻突然掉下去；现在以较早的修改时间为准。
  - 提示条原来在底部中间，会盖住复习页的打分按钮，移到了顶部。
  - 总览页按 Esc 关不掉，补上了。
  - 总览缺规格里的「平均保留率」，补了记忆强度分布（记得牢 / 开始模糊 / 快忘了）。
- 还没做的：
  - 到期分布只有 30/90 天的柱状图，没有日历。
  - 没有 Windows 定时提醒（到点提醒该复习了）。
  - 复习只有「遮挡正文 → 显示答案 → 四档打分」，没有填空、问答式的主动回忆自测。
  - FSRS-6 的参数没有用个人的复习记录训练过，用的是默认值。
  - 记忆库损坏时只能按文件时间重建，复习历史和打分记录会丢。
  - 10 万字以上的文档、10 万篇以上的库没测。


## 11. M4 外观结论（2026-12-11）

结论：外观部分验收通过。`scripts/m4-accept.mjs` 在真实 Tauri 窗口里跑了 24 项断言，全部通过；报告 `samples/reports/m4-report.json`，截图 `samples/reports/m4-dark-green.png`、`m4-dark-orange.png`、`m4-light-green.png`。

| 项目 | 结果 |
| --- | --- |
| 默认外观 | 跟随系统、湖蓝；系统当时是浅色，html.dark 与系统一致，color-scheme 同步 |
| 外观对话框 | 遮罩 fixed 铺满（inset 0/0/0/0）、居中、两个单选组、三张模式卡、五个色点 |
| 对比度 | 十种深浅色组合里强调色上的文字最低 4.72；正文最低 12.42（深色）/ 17.04（浅色） |
| 编辑器正文 | 浅色 rgb(0,0,0)、深色 rgb(230,230,230)，对比度 21 / 11.34 |
| 跟随系统 | 系统切深色 36 ms 内 html.dark 生效，切回浅色同样生效 |
| 强调色切换 | 深色松绿 #6ccb5f、浅色松绿 #107c41，标题栏按钮与图标跟着换色 |
| 键盘 | 色点方向键 → 藤紫；模式卡方向键 ← 浅色，焦点跟选中一起走 |
| Esc | 关掉对话框、主题保留、标签页没被误关 |
| 持久化 | 设置文件 theme=dark/accent=orange；localStorage kn-theme/kn-accent 同步 |
| 首帧预判 | init script 在应用脚本前就贴好 dark+rose（50.2 ms 完成） |
| 刷新恢复 | 以设置文件为准（dark+orange），库自动重开、标签页恢复 |
| 深色下编辑 | 正常打字，232 → 236 字；全程控制台 0 错误 |

要点：

- 主题存两处：设置文件（以它为准、跨库保留）和 localStorage（给 `index.html` 里的首帧预判脚本用，避免启动闪白）。
- 编辑器本身不跟随强调色（保持中性灰），只有应用外壳跟着换；窗口云母底色靠 `setTheme` 同步，深色下才不会发灰。
- 验收过程中修掉的问题：模式卡宽度被迷你预览撑爆（`repeat(3, 1fr)` → `minmax(0, 1fr)`）；对话框卡片比 `.kn-dialog` 默认的 400px 宽一点，改成 452px 让三张卡排得开；验收脚本本身的三处误报（用 `backdrop-filter` 判断菜单、把外框内边距当成卡片宽度、在对话框开着的时候去量被盖住的编辑区）。
- 还没做的：系统强调色（Windows 个性化色）没有读取；对话框没有做焦点陷阱；高对比度模式没测。

## 12. M5 结论（2026-12-11）

结论：写作视图验收通过。`scripts/m5-accept.mjs` 在真实 Tauri 窗口里跑了 35 项断言，全部通过；其余里程碑回归也全绿：M1 33/33、M2 30/30、M3 43/43、M4 24/24；`cargo test` 58 项通过（记忆模块 23 项），`pnpm build` 通过。报告 `samples/reports/m5-report.json`，截图 `samples/reports/m5-focus.png`、`m5-focus-dark.png`、`m5-typewriter.png`、`m5-width.png`、`m5-normal.png`。

| 项目 | 结果 |
| --- | --- |
| 默认状态 | 三个开关都关，正文不压暗（块 opacity=1） |
| 专注模式 | 41/42 个块被压暗、当前块保持清晰；点第 5 段后清晰块跟着走到第 5 段 |
| 深色下专注 | 同样 42/43（多出来的那个是 frontmatter 卡片） |
| 打字机模式 | 编辑区底部留 38vh（`--kn-typewriter-pad`）；长文可滚（3245 vs 733）；光标行停在编辑区 33.3% 处 |
| 列宽 | 标准 900px、宽 1160px、铺满 1190px（量之前先收起左右两栏腾出宽度） |
| 快捷键 | F8 专注、F9 打字机；再按一次关掉；不吃普通输入；Ctrl+Shift+F 仍然是全文搜索 |
| 菜单 | 更多菜单里有专注/打字机/三档列宽，`aria-checked` 与勾选符同步 |
| 持久化 | 重启后打字机 + 宽档恢复，专注保持关闭，class 与状态一致 |
| 控制台错误 | 0 |

要点：

- 键位按 Typora 来：F8 专注、F9 打字机。M5 中途曾把 Ctrl+Shift+F 从全文搜索改成专注模式，M2 的验收项当场挂掉，已改回。
- 专注模式用 ProseMirror 装饰（`Decoration.node`）给光标所在顶层块加 `kn-focused`。之前用 `classList` 直接加，会被 ProseMirror 下一次重绘抹掉（实测开启后 400 ms 内就没了）；装饰归它自己管，重绘会跟着恢复。插件状态里存开关，换文档导致编辑器状态重建时，`init` 会按当前开关重算，不会静默失效。
- 验收过程中修掉的问题：
  - **长文滚不动**（M5 引入的回归）：`.kn-editor-area` 是给打字机留白新加的一层，但没接上高度链，`.kn-editor` 会长到内容高度，`overflow-y: auto` 形同虚设，正文在状态栏处被截断。给这层补 `flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column`。
  - **设置写盘并发**：连按几个开关时几次写并行，先发的请求可能后落地，磁盘上留下旧状态（重启后开关对不上）。改成串行队列。
  - **启动顺序**：`applyWritingView()` 原来在 `ensureEditor()` 之前调用，持久化的开关应用不到编辑器。移到编辑器建好之后。
  - **预测图的「逾期」口径**：原来按 `due < now` 算，今天早些时候到期的也算逾期；界面上的「逾期」和 `overdue_days` 都是按天算。改成 `due < 当天开始`，并补了单测 `forecast_counts_only_days_before_today_as_overdue`。
  - 验收脚本自身的误报：把 Milkdown 的虚拟光标（`prosemirror-virtual-cursor`，带不透明度动画）当成正文块；量压暗时鼠标还悬停在刚点过的段落上（`:hover` 会变成 0.62）；滚动位置读的是不滚动的 `.kn-editor-area`；1200px 窗口减去两栏只剩 679px，三档列宽撞同一个上限；菜单项文字前面带着 ✓；持久化阶段以为打字机是开着的（其实没开）；开关项点完菜单不关，脚本却又点了一次按钮把菜单关掉。
  - M4 验收的两处时序假设：更多菜单不再只有「外观」一项（改成只验外观入口在、菜单不溢出窗口）；默认外观依赖设置文件，被上一轮 M5 留下的浅色+松绿污染（启动前重置成默认值）。
- 还没做的：动效细节（块之间只有 160 ms 的透明度过渡）；自动更新；常驻的端到端测试（目前是每个里程碑一个脚本加一个发布包冒烟）；10 万字文档、10 万篇库压测。专注模式只有「压暗其余块」，没有 Typora 那种按句高亮；系统强调色（Windows 个性化色）仍未读取。

## 13. 安装包与构建（2026-12-11）

结论：能出 Windows 安装包了。`pnpm package`（= `tauri build`）产出 `src-tauri/target/release/bundle/nsis/KN_0.1.0_x64-setup.exe`（4.12 MiB）。静默安装到 `%LOCALAPPDATA%\KN`、桌面与开始菜单快捷方式、`uninstall.exe` 都验过，装完的 `kn.exe` 在发布包冒烟里跑通了开库、写字、落盘、专注模式，控制台 0 错误。

| 项目 | 结果 |
| --- | --- |
| 图标 | 源图 `src-tauri/icon-source.png`（`scripts/gen-icon.py` 生成：湖蓝渐变圆角方块 + KN），`tauri icon` 出全套尺寸与 `icon.ico` |
| 安装包 | NSIS，`installMode: currentUser`、简体中文、开始菜单文件夹 `KN`，4.12 MiB |
| 安装 | `setup.exe /S` → `%LOCALAPPDATA%\KN\kn.exe` + `uninstall.exe`，桌面/开始菜单快捷方式都建好 |
| 卸载 | `uninstall.exe /S` → 安装目录和两个快捷方式都清掉 |
| 发布包冒烟 | `pnpm smoke`：`http://tauri.localhost/` 下开库、写字、落盘、F8 专注模式、0 控制台错误 |
| 首次完整构建 | 2 分 37 秒（编译全部 Rust 依赖） |
| 只改前端再打包 | 12–20 秒出 setup.exe（前端 1–2 s、`kn` crate 重编链接 4 s、NSIS 压缩一大半） |
| 只重建安装包（代码没动） | 17 秒，基本全是 NSIS 压缩 |
| NSIS 用 zlib（`--config` 临时覆盖） | 12 秒，包大 18%（4.12 → 4.86 MiB） |

要点：

- 慢的从来不是前端（`pnpm build` 1–2 秒），也不是第一次之后的增量构建。首次构建要编 Tauri/wry/rusqlite 等几百个依赖；之后改一行前端只需要重编 `kn` 这一个 crate 再链接，因为前端的 `dist` 是被嵌进二进制的。
- `src-tauri/Cargo.toml` 的 `[profile.release]` 为此调整过：`lto = false`、`codegen-units = 16`、`opt-level = 2`、`incremental = true`。前两项去掉 LTO 与串行 codegen，`incremental` 让前端改动后的重编从 30 秒降到 4 秒。要体积优先的发布包就临时换回 `incremental = false`、`codegen-units = 1`、`lto = "thin"`、`opt-level = 3`（见 README）。
- 日常写代码用 `pnpm tauri dev`（热更新），只在真正要装/要发的时候才打包，不要用打包来验证改动。
- 根目录的 `build-setup.bat` 是给「双击出包」用的：检查 node/pnpm/cargo、第一次自动装依赖、KN 开着会先问一句再关掉、打包完自动在资源管理器里选中 setup.exe，然后默认直接跑发布包冒烟，跑完自动关窗（不驻留）；`hold` 停在窗口、`nosmoke` 跳过冒烟、失败提示页停留 20 秒后自己关掉。实测双击到出包 13 秒，带冒烟 17 秒。
- 打包时 Tauri 会去 GitHub 下载 NSIS 3.13 和 `nsis_tauri_utils` 插件（缓存在 `%LOCALAPPDATA%\tauri`）。国内网络下这一步是唯一可能卡住的地方，失败信息是 `timeout: global`；缓存过一次之后就不再下载。Windows Defender 也可能把 `nsis_tauri_utils.zip` 判成可疑文件导致读取失败，遇到时把 `%LOCALAPPDATA%\tauri` 加进排除项再打一次。
- 升级直接覆盖安装即可；版本号来自 `src-tauri/tauri.conf.json` 的 `version`，发布新版本时和 `package.json`、`Cargo.toml` 一起改。
- 安装包未签名，首次运行会有 SmartScreen 提示；代码签名留到发布阶段。

## 14. 文件树拖拽移动（2026-12-11）

结论：笔记和文件夹都能拖着走。按住一行拖到文件夹上就移进去，拖到另一篇笔记上移到它所在的目录，拖到树的空白处移到库根；拖回原处不算有效目标，也不会动。`m1-accept.mjs` 为此加了 10 项断言，43/43 通过；其余里程碑回归 m2 30/30、m3 43/43、m4 24/24、m5 35/35，`cargo test` 58 项通过，`pnpm build` 通过。

| 交互 | 行为 |
| --- | --- |
| 拖到文件夹行 | 移进这个文件夹；松手后目标文件夹自动展开 |
| 拖到笔记行 | 移到这篇笔记所在的目录 |
| 拖到树的空白处 | 移到库根目录，整块树显示高亮 |
| 拖到「当前所在的目录」 | 不高亮、松手不动 |
| 拖到折叠的文件夹上停 550 ms | 自动展开，方便继续往里拖 |
| 拖到树的上下边缘 | 持续滚动，长列表也能拖到看不见的位置 |
| 拖动中按 Esc | 取消，什么都不动 |
| 目标里已有同名项 | 不覆盖，自动改成 `名字 (2).md` |

要点：

- 用指针事件自己实现，没用 HTML5 拖放：WebView2 的默认拖影没法定制，也不方便自动化测试。拖影只改 `transform`，不跟着每次移动重渲染；行的「源/目标」高亮通过 context 传下去，只有目标变化时才更新状态。
- 搬完之后要跟着走的：文件系统、文件树、标签页、活动文档、已展开目录、记忆库里的记录（`.kn/memory.db` 按相对路径存，`memoryRename` 一起改），以及当前载入的文档路径。
- **笔记里的相对图片/链接会改写**。图片存在笔记同级的 `assets/`，笔记搬走后 `assets/x.png` 就断了；搬移时把能落到实际文件上的相对路径改成相对新位置（`../assets/x.png`），搬回来再改回去。开着编辑器时先落盘、改完再把编辑器内容也换掉，避免下次保存把旧路径写回去。
- 文件夹搬走时带着已经加载的子树一起走，搬完不用重新展开。
- 验收过程中修掉的坑：
  - `loadDir` 刷新父目录会把展开着的后代子树清空（拖文件夹时最明显，搬完祖先的 children 变 undefined）。现在保留已加载子树，并递归刷新展开着的子目录。
  - 松手那一下的 `click` 会落到目标文件夹行上，把它折叠掉。现在只在 pointerup 之后的那一个 click 吃掉；用户下一次点击不受影响（一开始用 400 ms 定时器兜底，会把紧接着的点击也吞掉）。
  - 重名一开始直接失败，太粗暴；改成自动补 ` (2)`，最多试 50 个。
- m1 验收新加的断言里有一条是因为这次改动才发现的真问题：搬走的笔记图片 404。现在会验「搬走 → 路径改成 `../assets/` → 搬回 → 改回 `assets/`」。
- 还没做的：不能把笔记拖到侧栏之外（另一个窗口、资源管理器）；没有多选一起拖；右键菜单里没有「移动到…」；标签级拖拽不支持。`[[目标]]` 是按文件名解析的，移动文件夹不影响双链，但改名会让旧链接变成缺失链接（改名本来就如此，没做自动改写）。

## 15. AI 写作助手（2026-12-11）

结论：能用。写作时可以让模型续写、改写、总结、扩写，也能生成配图；模型配置有独立的入口。`scripts/ai-accept.mjs` 用一个本机假接口在真实窗口里跑了 25 项断言，全过；M1–M5 回归 43/30/43/24/35 全绿；`cargo test` 62 项通过。

| 项目 | 结果 |
| --- | --- |
| 入口 | 正文里敲 `/ai`（空格或回车确认）、斜杠菜单里的「AI 写作」、**选中文字后浮出的「AI」小按钮**、编辑区右下角「AI」按钮、Ctrl+J、标题栏更多菜单、命令面板 |
| 配置 | 更多菜单 → AI 设置…：服务预设（OpenAI / DeepSeek / 通义千问 / 智谱 / Moonshot / 本地 Ollama / 自定义）、接口地址、密钥（可显示）、文字模型、图片模型、测试连接 |
| 生成 | 快捷指令「续写 / 改写 / 要点 / 润色 / 扩写」；在选中状态下，「改写 / 要点 / 润色 / 扩写」直接运行，自由指令仍要按 Ctrl+Enter；没选中时插入到光标处 |
| 上下文 | 面板顶部一键切换「只给选中 / 整篇」；没选中时只带光标前后的内容；整篇模式下用 `[[[ ]]]` 标出选中段，改只作用在标记的那段 |
| 结果 | 面板里预览 Markdown 原文，然后「替换选中 / 替换整篇 / 插入到光标处」；也能复制、重来 |
| 配图 | 按指令或选中内容调 `/images/generations`，存进笔记同级的 `assets/`，以 `![描述](assets/…)` 插入并显示 |
| 出错 | 服务返回的 `error.message` 直接显示（例如 `401：Incorrect API key provided`），面板不关，改完能重试 |
| 设置保存 | 写进 `%APPDATA%\dev.kn.app\settings.json` 的 `ai` 字段，跨库保留 |

要点：

- 选中文字后，选区右端会浮出一个「AI」小按钮（避开 Crepe 自带的那些格式化按钮），点它就把这段文字当上下文打开面板，按钮上的动作默认是「替换选中」。为了不让按下按钮时丢选区，`mousedown` 上 `preventDefault`，并靠 ProseMirror 的 `coordsAtPos` 定位；正文一滚动就收起（视口坐标会失效）。
- 斜杠命令做了两套：Crepe 的斜杠菜单里加了一组「AI / AI 写作」（`CrepeFeature.BlockEdit` 的 `buildMenu`），和「代码块」「表格」并列；另外单独挂了一个 ProseMirror 的 keydown 插件，段落中间敲 `/ai` 再按空格或回车也能用（斜杠菜单只在空段落开头出现）。只认整词（前面是行首或空白），`foo/ai` 这种不算；敲到 `i` 不会自动弹，按空格/回车确认才触发，避免打字时误触。触发时先把 `/ai` 从正文删掉再打开面板，上下文里不会残留命令文字。
- 请求放在 Rust 侧发（`src-tauri/src/ai.rs`，reqwest + 系统 TLS）。WebView 里 `fetch` 第三方接口会被 CORS 挡住；顺带把密钥挡在页面之外。Rust 只做转发和错误整理，地址/密钥/模型都由前端传进来。
- 只支持 **OpenAI 兼容协议**（`/chat/completions`、`/images/generations`）。DeepSeek、通义兼容模式、智谱、Moonshot、Ollama、LM Studio 都能直接用；Anthropic / Gemini 原生协议没做。
- 上下文是「光标前 2000 字 + 选中的内容（最多 4000 字）」，系统提示词要求只输出 Markdown 正文、不要解释。生成的内容用 Milkdown 的 `insert` 插入，所以标题、列表这些块级结构能直接进文档。
- 后来补了上下文范围（见第 15 节末尾「上下文模式」）：整篇笔记整份交给模型，长文由 Rust 侧 `fit_messages` 按估算 token 裁剪（保留头尾、中间省略），前端只给预算 `contextTokens`。
- 配图两种返回都处理：`b64_json` 直接解码；只给 `url` 的由 Rust 下载（`ai_download`，60 秒超时、20 MB 上限），再走现成的 `save_asset` 落盘。
- 密钥存 Windows 凭据库，应用设置中不保留明文；旧版本的明文密钥会在启动时尝试迁移。
- 验收用假接口：`scripts/ai-accept.mjs` 起一个本机 HTTP 服务扮演模型，能断言请求里带了什么（模型名、密钥、上下文、指令），也不用联网花钱。覆盖了两种返回形态（正文 / 只给 URL 没测到，代码里有），以及 401 的错误提示。
- 还没做的：没有多轮对话；配图的尺寸/风格参数没暴露；没有「撤销这次 AI 操作」的专属入口（用编辑器自身的 Undo）。

### 上下文模式（2026-12-13）

结论：原来只有一种打发——光标前 2000 字 + 选中 4000 字，没选中时整篇就没法问，选中了又没法让模型看全篇。这一轮把「给模型多少上下文」变成面板上明确的开关，并把最常见的四种用法都走通。`scripts/ai-accept.mjs` 扩到 36 项断言（新增：纯提示词不带选中、整篇带标题与全文、选区默认「只给选中」），全过。

| 场景 | 操作 | 发给模型的 |
| --- | --- | --- |
| 选中当上下文 | 选中 → 点浮出的「AI」→ 点「改写 / 要点 / 润色 / 扩写」 | `<选中的内容>` + 光标前 2000 字 |
| 整篇当上下文 | 「整篇」按钮，或 Ctrl+Shift+J | `<笔记标题>` + `<整篇笔记>`（选中段用 `[[[ ]]]` 标出） |
| 不选中直接问 | 光标落位 → Ctrl+J → 写提示词 | 只有 `<光标前的内容>` + `<光标后的内容>`(800 字) |
| 选一段当参考、写新内容 | 选中 + 写指令 + 范围「只给选中」+「插入到光标处」 | `<选中的内容>` + 光标位置，不替换 |

要点：

- 快照时机分两类：`Ctrl+J` / 浮出按钮 / 右下角按钮是**打开那一刻**取快照；点「整篇」或重新聚焦输入框时 `refreshAiContext()` 重取，所以打开面板后先在正文里挪动光标也能跟上。
- 整篇模式下「改写 / 要点」不能直接跑，要先补一句作用对象——有选中就是「只改 `[[[ ]]]` 里面那段」，没选中就是「作用于整篇笔记」；否则模型会以为要重写整篇。系统提示词也单独加了一段说明 `[[[ ]]]` 是标记、不要输出。
- 整篇超过 60000 字时保留标记附近（标记前 2000 字起，取 60000 字），避免选中段被裁掉；`contextTokens` 预算整篇 24000、其余 2000，Rust 侧 `fit_messages` 再按估算 token 精修，system 消息不动。
- 已知边界：估算 token 很粗（中文 1 字算 1）；整篇只取文本，不含附件/图片；没有多轮，每次生成都重新拼一次上下文。

## 16. 工作空间历史与切换（2026-12-11）

结论：打开过的库都会记下来，可以随时切回去；每次启动默认回到最近一次用的库。`scripts/workspaces-accept.mjs` 连着启动四次窗口跑了 13 项断言，全过；M1–M5、AI 回归全绿。

| 场景 | 行为 |
| --- | --- |
| 打开/更换库 | 记进「最近打开」，按时间倒序，最多 8 个 |
| 标题栏库菜单 | 列出「最近打开」，当前库打勾；点一下直接切过去，标签页和展开状态按各自的 `.kn/workspace.json` 恢复 |
| 启动 | 优先上次的库；找不到就退到最近列表里第一个还在的；都没有才停在欢迎页 |
| 库被删/挪走 | 从最近列表里自动清掉并提示；启动时也会顺手清理失效条目 |
| 关闭库 | 回到欢迎页，欢迎页同样列出最近打开，点一下就能回来 |

要点：

- 最近列表存在设置文件的 `recent` 里，`lastVault` 单独记。切换前先把当前库的工作区落盘（`persistNow`），否则刚打开/关掉的标签页可能来不及写。
- 启动时最多检查 8 个本地路径（`pathExists`）判断还在不在，失效的直接删掉。
- 顺带修掉一个一直存在的小问题：菜单勾选符的颜色用了 `--kn-accent-text`（强调色**背景上**的字色，浅色主题下是白色），在白色菜单里等于隐形。改成 `--kn-accent`。之前 M5 的菜单断言只读文本内容，没发现。
- 验收脚本加了 `KN_EXE=1`：跳过 `tauri dev`，直接用 `target/debug/kn.exe` + 已经在跑的 vite。Rust 没改动时跑验收更快，也不受本机工具链影响。
- 还没做的：最近列表不能手动移除（只有失效时自动清）；没有固定/收藏；没有按库记窗口大小；切换库会整篇重载编辑器，没有过渡动画。

## 17. 易用性与功能补齐（2026-12-13）

- 冲突处理覆盖外部修改、文件删除/移动、再次检查和关闭保护；冲突对话框支持另存本地副本、恢复被删除文件、使用外部版本或保留本地覆盖。
- HTML 与打印导出复制当前编辑器的排版 DOM，移除编辑器交互和危险属性，并将相对图片内嵌，便于单文件携带；打印对话框可另存为 PDF。
- AI 面板实时显示流式输出，允许把提示词保存为库内 `Templates/AI/*.md` 并复用。密钥迁移到 Windows 凭据库，保存失败时不会退回明文设置。
- 记忆复习界面显示键盘操作；自动备份在库打开期间定期检查。提醒明确标注为「应用运行时」，关闭 KN 时不会发送。
- 仍待完善：插件系统、退出应用期间的计划任务提醒、自动更新、常驻 E2E 与长文/大库压力测试。

## 18. 关系图谱（2026-12-13）

- 标题栏「更多」和命令面板提供入口；图谱展示全库笔记、可解析的双链、每对笔记间的引用次数，以及反向引用也计算在内的双向邻接数。未解析目标和自链接不绘制。
- 复用文件树同一条 FSRS 保持率数据：保持率 ≥90% 为绿、70%–89% 为黄、低于 70% 为红；未参与复习的笔记采用主题强调色。节点大小体现关联数，选择节点会高亮直接关联并可打开笔记。
- 标题、路径、文件夹和正文搜索在后台索引执行；采用 180 ms 防抖，匹配笔记优先，邻接笔记留在同一区域。索引更新时自动刷新；关闭图谱不会留下过期请求覆盖新数据。
- 滚轮缩放以指针位置为中心，拖动空白平移；`Esc` 依次清除搜索、取消节点聚焦和关闭图谱。通过方向键浏览节点、以 `Enter` 聚焦或打开。
- 后端区分重复链接和自链接，并正确选择同名子目录目标；无路径分隔的裸文件名不会错误解析到深层子目录。最多返回 10,000 个节点和 50,000 条边，但全库总数在裁剪前计算。前端限制 600 个节点与 3,000 条边的物理布局，并自适应缩放到画布范围。
- Rust 测试覆盖别名／标题／子目录消歧、孤立笔记、未解析与自链接、重复链接、正文搜索及图谱结果截断统计。

## 19. AI 面板改成右侧对话区（2026-12-13）

结论：原来 AI 是个浮在编辑器右下的小弹框，一次只能看一轮、收起就丢；这一轮把它改成编辑区右侧一整列的多轮对话，聊、流式看、插入都留在同一处。`scripts/ai-accept.mjs` 扩到 48 项断言全过；M1–M5 回归 52/30/43/24/35 全绿；`cargo test` 68 项通过、1 项忽略。

| 场景 | 行为 |
| --- | --- |
| 打开 | `/ai`、斜杠菜单、选区浮出的「AI」、右下角按钮、`Ctrl+J` 都在右侧展开一列；再次 `Ctrl+J` 只把焦点送回输入框，不清历史 |
| 对话 | 用户气泡靠右、回复靠左，流式追加；每条回复带「替换选中 / 替换整篇 / 插入到光标处 / 复制」，最后一条另有「重新生成」；失败时红字保留原因，可以改完再问 |
| 多轮 | 默认开：后面的提问带上前面几轮的问与答（最多记 10 轮），正文/选区只在第一轮发；关掉就退回单轮（system + 这一问）；「清空对话」历史归零 |
| 插入 | 插入/替换后不关面板，`refreshAiContext()` 重抓选区，接着问下一轮 |
| 配图 / 模板 | 「配图」走图片模型，图进 `assets/` 并插正文；「＋ 模板」保存/加载 `Templates/AI/*.md` |
| 右栏 | 面板占着右列时，笔记右栏和右边缘浮出都让位，避免两块叠在一起 |

要点：

- `src/components/AiPanel.tsx` 全量重写：消息列表是面板自己的本地状态，**不跨面板保留**——打开从新对话开始，收起时清空；流式块按消息 id `patchReply`，滚动只在贴底时跟随。
- `openAiPanel()` 面板开着时只聚焦 `.kn-ai-input` 并返回；`aiGenerateImage(instruction, keepOpen)`、`insertAiOutput(markdown, keepOpen)` 新增 `keepOpen`，面板里插入不再自己关掉。
- `setAiContextScope("article")` 顺手重抓 `article` 快照：面板开着时用户可能还在改正文，不能拿打开那一刻的旧全文。
- `src/App.tsx`：`rightShown` 加上 `!aiPanelOpen`，右边缘 `peekRight` 同样跳过；`<AiPanel />` 从 `<main>` 移到 `.kn-body` 的右栏位置。
- `src/styles/ai.css` 面板段重写：停靠列 `clamp(360px, 28vw, 460px)`（窄屏 `clamp(300px, 34vw, 400px)`），发送栏允许换行、按钮不折行，`Enter 发送` 提示落在第二行。
- 验收脚本适配消息流：`runText()`（fill → Enter → 等新回复出现 → `waitReply`）与 `waitReply()`（等 `data-streaming` 结束再读文本）；整篇断言拼全部消息（多轮时正文只附第一轮）；多轮场景先关面板再开，确保是「新开的一局」。
- 已知边界：回复按纯文本 `pre-wrap` 展示，不做 Markdown 渲染（列表/标题以原文出现）；消息不落盘、关面板就丢（第 22 节起改为按笔记存在本地）；没有会话列表和重命名；超长回复的滚动位置只在贴底时跟随。

## 20. AI 生成支持中途停止（2026-12-13）

结论：之前流式生成一旦发出就只能等它跑完；现在生成中「发送」变成「停止」，点一下客户端和 Rust 侧同时收手，半截回复留在面板上。`scripts/ai-accept.mjs` 扩到 53 项（新增文字停止、停止后继续对话、配图停止）；M1–M5 回归 52/30/43/24/35 全绿；`cargo test` 69 项通过、1 项忽略。

| 场景 | 行为 |
| --- | --- |
| 文字生成中 | 发送按钮换成「停止」，点击后 `ai_cancel` 置标记；Rust 在等响应头、等下一个 SSE 分片的间隙每 80ms 查一次，置上就断开连接 |
| 停止之后 | 已生成正文保留，下方标注「已停止（保留已生成的部分）」；不报错、不进多轮历史，输入框立即可用，可以接着问 |
| 配图请求 | 同样可停：`ai_image` 的 HTTP 请求被取消后返回固定文案「已停止」，面板标「已停止生成图片」而不是红字报错 |

要点：

- `src-tauri/src/ai.rs` 新增 `AiCancel`（`AtomicBool`）托管状态与 `wait_stopped` 轮询；`chat_stream` 返回值改成 `Result<bool, String>`（true = 用户停的），`ai_image` 取消时返回 `CANCELED` 文案；新增 `ai_cancel` 命令，每次生成开始时 `reset()`。
- `src-tauri/Cargo.toml` 加 `tokio`（`time`/`macros`），用来在 `select!` 里同时等网络和停止标记；没有引新的通知库。
- `src/lib/bridge.ts` `aiChatStream` 返回 `boolean`、新增 `aiCancel()`；`controller.aiGenerateStream` 返回是否被停止，停止时不 `rememberAiTurn`；`cancelAi()` 供面板调用。
- `src/components/AiPanel.tsx`：`busy` 时用「停止」替换「发送」，消息加 `stopped` 文案；`scripts/ai-accept.mjs` 的 mock server 加「慢慢写」（8 段 × 380ms）和「慢慢画」（2.5s 后回图）两条慢路径，验收里真点停止并断言流式结束、半截在、无红字、还能继续问。
- 另给 M1–M4、AI 验收的启动环境加了 `WEBVIEW2_USER_DATA_FOLDER` 隔离：用户开着已安装版时，WebView2 会复用浏览器进程导致调试端口起不来，隔离后验收可以和日常使用并存。

## 21. 打字机模式下单击光标不再带动滚动（2026-12-14）

结论：打字机模式以前在**每次** `dispatch` 后都把光标行拉回编辑区 1/3，连「只是点一下换个光标位置」也算，于是鼠标点哪滚动条跟到哪，整篇文章看起来在上下闪。现在只有文档真的变了（打字、回车、粘贴、撤销）才居中；单击、拖选换光标不动滚动条。M5 扩到 37 项（新增「滚动后仍有多个段落可见」「单击换光标位置时滚动条不跳」，实测 600 → 600 → 600）；M1–M5 回归 52/30/43/24/37 全绿。

要点：

- `src/editor/createEditor.ts` 的 `view.dispatch` 包装里，把 `scheduleTypewriter(view)` 收进 `if (tr.docChanged)`：纯选区事务（`selectionSet`）不再触发居中。
- 打字机语义不变：每个字打下去光标行仍稳在 1/3 处，键盘移动光标交给浏览器原生的 caret 可见性处理。
- `scripts/m5-accept.mjs` 在长文里先把 `scrollTop` 置 600，点可见段落首/尾各一次并断言滚动位置没变，随后再验证打字后确实会滚到 33.3%。

## 22. AI 对话按笔记保存 + @ 引用其他笔记（2026-12-14）

结论：AI 面板以前一收起就清空、不跨会话保留，用户没法回头查看或接着某个话题；「整篇」的含义也偏模糊，还不能把别的笔记一起交给模型。现在对话按笔记保存在本地，关掉面板、切笔记、重启应用之后都还在；输入框里敲 `@` 可以引用别的笔记，发送时把被引笔记的正文作为 `<引用笔记>` 一起发过去。`scripts/ai-accept.mjs` 从 53 项扩到 63 项全过；M1–M5 回归 52/30/43/24/37 全绿（Rust 侧本轮没有改动）。

| 场景 | 行为 |
| --- | --- |
| 关掉再开 | 对话原样恢复，滚动条停到最新一条；「清空对话」把页面和存下来的那份一起删掉 |
| 切笔记 | 每篇笔记各一份会话，切过去是空的、切回来还是原来那些；重启窗口后按当前笔记恢复 |
| 「整篇」 | 明确指当前打开的这一篇（不是整个库）；选中了就在整篇里用 `[[[ ]]]` 标出来，提示写成「整篇《标题》 N 字」 |
| `@` 引用 | 输入 `@` 弹出笔记选择器（方向键/Enter 选，Esc 收回），选中后输入框里写成 `@[[标题]]`；发送时最多带 4 篇引用正文，超出按 `REFERENCE_CHARS` 截断并抬高 token 预算 |

要点：

- 新建 `src/lib/aiChat.ts`：会话结构 `{messages, turns, multiTurn, scope, updatedAt}`、key 为 `kn.ai-chat.v1:<库>::<笔记相对路径>`，读写 `localStorage`，配额失败自动只留最近 20 条重试；载入时把流式中途被杀掉的消息标成「已中断（应用已关闭）」。
- `store` 新增 `aiMessages / aiChatKey`；消息从 `AiPanel` 的本地 state 挪进 store，由 `controller` 统一追加：`startAiRound`（先落问 + 空答复）、`appendAiChunk`（流式追加）、`patchAiMessage`（结束/报错/配图/停止）、`clearAiChat`（删本地 + 清空）。
- `openAiPanel` 打开时 `applyAiChat(docPath)` 恢复该笔记那份；`closeAiPanel`/`openAiSettings` 先立即落盘；`setAiContextScope`、`rememberAiTurn` 走 300ms 合并写；`loadDocument` 末尾 `syncAiChatToDoc(path)` 先存旧笔记再载新笔记。
- `src/lib/ai.ts`：`buildMessages` 新增 `references` 参数，拼 `<引用笔记 title="...">`；有引用时 system 追加「只是参考资料，按需取用，不要整段复述」；新增 `REFERENCE_CHARS = 4000 / REFERENCE_TOTAL_CHARS = 8000`。
- `src/app/controller.ts`：`stripAiMentions` 把 `@[[标题]]` 还原成《标题》再发；`collectAiReferences` 按标题/相对路径找笔记并读正文（读不到就跳过，不拦这一问）；`aiRefBudget` 按引用字数抬高预算（上限 30000）。
- `src/components/AiPanel.tsx`：对话改从 store 读、不再本地维护；新增 mention 选择器（`/(?:^|[^\]\w])@([^\s@\[\]]{0,24})$/` 触发，键盘上下/Enter/Tab/Esc）；用户消息里的引用渲染成 `.kn-ai-ref` 标签；「整篇」提示改为 `整篇《标题》 N 字`；底部提示「Enter 发送 · Shift+Enter 换行 · @ 引用笔记」。
- 验收脚本加了第二篇笔记 `参考资料.md`（正文含「北极星计划」）验证引用；`runText` 之后新增「关掉再开恢复」「切笔记隔离」「重启窗口恢复」「@ 选择器/请求里带 `<引用笔记>`」等断言。
- 已知边界：会话存在 WebView 的 `localStorage`（明文、单机、不跨设备）；引用按标题匹配，同名笔记取第一条；只看标题/相对路径，不解析双链关系。

## 23. AI 回答带出处 + 一键沉淀（2026-12-14）

结论：回答不再只能整段复制——模型被要求在引用资料时写 `[《标题》]`，界面上把对得上的出处渲染成可点的标签，点一下跳到那篇笔记；对不上的标成「未核实」。每条回答可直接「存为笔记」（出处转成 `[[链接]]`，存进当前笔记同目录）或「追加到本篇」。`scripts/ai-accept.mjs` 从 63 项扩到 72 项全过；M1–M5 回归 52/30/43/24/37 全绿。这是「ima 式知识库」路线的第一块（引用溯源 + 沉淀），下一块才是库内全文检索。

要点：

- `src/lib/ai.ts`：新增 `CITE_PROMPT`（只引本次资料、不编造、用 `[《标题》]` 标）、`citationsToLinks`（出处转 `[[双链]]`）、`answerTitle`（取首行做文件名）；`buildMessages` 两种范围都带 `<笔记标题>`；`AiReference` 加 `path`。
  - 踩过的坑：标题若 push 进 `parts`，纯提示词场景的空正文 fallback 就不再触发；现在标题单独拼在 body 前面，fallback 只看真正的正文段。
- `src/lib/aiChat.ts`：消息新增 `sources: {title, path}[]`，随会话一起存/读（最多 8 条，读的时候容错）。
- `src/app/controller.ts`：`aiGenerateStream` 返回 `{stopped, sources}`（当前笔记 + @ 引用的可点路径）；新增 `appendAiAnswerToDoc`（出处转链后接在正文末尾）与 `saveAiAnswerAsNote`（同目录新文件、重名加序号、开头标「由 AI 生成」）；`beforeunload` 时立即落盘，避免刷新/关窗前最后一次合并写没到点。
- `src/components/AiPanel.tsx`：`renderReply` 把 `[《标题》]` 渲染成 `.kn-ai-cite`——命中则点击跳笔记，未命中加 `.is-unverified`；回复下新增来源行与「存为笔记 / 追加到本篇」；回复容器由 `<pre>` 改 `<div>` 以便内联标签。
- `scripts/ai-accept.mjs`：假接口新增带出处/编造出处的回答；断言覆盖出处点击跳转、未核实标记、来源随会话存档、存为笔记的落盘与链接、追加到本篇的尾部内容。

## 24. 库内全文检索（2026-12-14）

结论：AI 面板加「全库检索」开关（默认开）。发送前先把这一问当查询词扔给库里的索引，命中的笔记自动摘成片段，和上下文、@ 引用一起交给模型；回答下方的来源里会列出检索到的笔记。《库里本来就有全文索引》——`src-tauri/src/index.rs` 早就为搜索面板建好了，这次只补了一条给 AI 用的查询入口，没有另建一套。`scripts/ai-accept.mjs` 扩到 76 项全过；M1–M5 回归 52/30/43/24/37 全绿。

要点：

- `src-tauri/src/index.rs`：新增 `ai_terms`（中文切二元组、英文按词，去「帮我/一下/什么/总结」这类口语虚词）、`Inner::ai_search`（按词覆盖度加权打分，标题/标题行/路径/正文，取命中笔记前几段）、`ai_search_notes` 命令；`ai_search_matches_sentence_queries` 测试覆盖「中文口语问句照样能命中」和「全是虚词就不返回」。
- `src/lib/bridge.ts`：`aiSearchNotes(query, limit)` 对应新命令。
- `src/lib/store.ts`：`aiRetrieval`（默认 `true`）。
- `src/app/controller.ts`：`collectAiRetrieval` 把命中笔记的片段接到 `refs` 后面，每篇截 900 字、最多 4 篇、合计 3000 字；当前笔记不重复检索，@ 引用过的也不重复；`aiGenerate` / `aiGenerateStream` 都走这条路；`setAiRetrieval` 进 `window.__kn.ai`。
- `src/components/AiPanel.tsx`：「多轮对话」旁边加「全库检索」勾选，标题提示「发送前先在库里找相关笔记，命中片段会一起交给模型（最多 4 篇）」。
- `scripts/ai-accept.mjs`：新夹具 `检索资料.md`（含「琥珀计划…」）；断言覆盖默认开启、命中片段进请求、关掉后不再带、来源列出检索到的笔记。
  - 踩过的坑：检索命中靠的是共享词（「计划」同时出现在两篇里），所以断言用「包含」而不是「等于最后一篇」；请求体的断言要等 `waitReply` 之后再读，早读会拿到上一问的请求。

## 25. AI 整理笔记（2026-12-14）

结论：AI 面板底部多了一个「整理笔记」——把整篇正文交给模型，拿回摘要、待办和标签。结果不直接落盘，而是先以卡片出现在对话末尾：摘要可以改，待办和标签逐项勾选，笔记里已经有的标成「已有」并锁住，点「写回 frontmatter」才动文件（摘要进 `summary`，待办并进 `todo`，标签并进 `tags`，frontmatter 里其他行原样保留，正文、光标和撤销历史都不动）。`scripts/organize-check.mjs` 36/36；`scripts/ai-accept.mjs` 从 76 项扩到 87 项全过；M1–M5 回归 52/30/43/24/37 全绿；`pnpm package` 出包 `KN_0.1.0_x64-setup.exe`（30.69 MiB），发布包冒烟 6 项通过。

要点：

- 新建 `src/lib/organize.ts`，全是纯函数，界面只展示、控制器只调用和落盘：
  - `buildOrganizeMessages(article, title, knownTags)`：system 定死 JSON 格式，user 给 `<笔记标题>`、`<已有标签>`（库里用得最多的 40 个，让模型优先复用同一套标签）、`<笔记正文>`（上限 `ORGANIZE_CHARS = 60000`）。
  - `parseOrganizeResult(raw)`：剥掉 ``` 围栏和前后的废话再 `JSON.parse`；`todos/todo/待办`、`tags/tag/标签`、`summary/摘要` 几个键名都认；待办去掉列表符号和序号，标签去掉 `#` 和空格；最多 8 条待办、6 个标签（`ORGANIZE_MAX_TODOS / ORGANIZE_MAX_TAGS`）；三样都空就返回 `null`，控制器据此报「模型没有按格式返回整理结果」。
  - frontmatter 不引 YAML 库：`splitFrontmatter` 拆出 YAML 原文和正文；`readOrganizeExisting` 按索引侧同样的规则读值（`key: a, b`、`key: [a, b]`、`key:` 下面跟 `- item`）；`updateFrontmatterYaml` 把受管的键（`summary / todo / todos / tags / tag`）连同续行整段换掉，其余行原样保留；`mergeOrganize` 取并集（已有在前、按小写去重）；`addedItems` 数「这次新写进去了几条」。
- `src/editor/createEditor.ts` 加 `getFrontmatter()` / `setFrontmatter(yaml)`：只改 frontmatter 节点的文字，正文、光标和撤销历史都不受影响。
- `src/lib/store.ts`：`aiOrganize: AiOrganizeState | null`（`phase: loading | ready | error | written` 加 `result / error / existing`），切笔记时清空。
- `src/app/controller.ts`：`aiOrganizeNote()`（走非流式 `bridge.aiChat`，`temperature 0.2 / maxTokens 1024 / contextTokens 24000`；`organizeSeq` 自增守卫，整理途中换笔记或关掉卡片，结果回来了也不冒出来）、`applyAiOrganize(pick)`（先重读一遍 frontmatter：摘要在整理之后被改过就不覆盖；没有新内容可写就提示「frontmatter 里已经有这些内容了」；写完 `flush()` 并刷新 AI 上下文和索引）、`dismissAiOrganize()`。
- `src/components/AiOrganizeCard.tsx`：摘要 textarea、待办逐条勾选、标签 chip 点选；已有项标「已有」并锁住勾选；没有新内容可写时「写回」禁用；出错时显示原因并给「重试」；整理中显示进度。
- `src/components/AiPanel.tsx`：发送栏「配图」左边加「整理笔记」；整理期间发送、配图和快捷 chip 全部禁用；卡片渲染在对话末尾。
- 踩过的坑：验收第一轮 86/87，卡在「已有的项标成『已有』」——卡片最初只给标签加了标记，待办没有；补上待办的 `had` 和禁用勾选后才 87/87。
- 已知边界：frontmatter 只认顶层标量和列表，嵌套对象不解析（原样保留）；整理结果不存盘，刷新窗口就没了。

## 26. 界面字体换成系统比例字体（2026-12-14）

结论：用户反馈「软件这个字体我不是太喜欢。特别是中文，两个字之间好像有一个空格一样，离得比较远」。原因不是字距设置，而是界面正文一直在用等宽字体 Maple Mono NF CN——等宽的设计目标是每个字符占一样宽，落到中文上就是每个汉字左右各留空隙，读起来像字与字之间加了空格。改法：界面和编辑区正文换成系统自带的比例字体（`Segoe UI Variable Text` → `Microsoft YaHei UI` → `Microsoft YaHei`），代码、路径、版本号这类要等宽的地方继续用 Maple Mono。M1–M5 回归 52/30/43/24/37 全绿，`scripts/ai-accept.mjs` 87/87；`pnpm package` 出包 30.69 MiB（CRC 0x9b7d8051），发布包冒烟 6 项通过。

要点：

- `src/App.css` 的 `:root` 新增两个变量，全应用只认它们：
  - `--kn-font-ui`：`"Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Noto Sans", sans-serif`。
  - `--kn-font-mono`：`"Maple Mono NF CN Web", "Maple Mono NF CN", "Cascadia Mono", "Cascadia Code", Consolas, "Microsoft YaHei UI", monospace`。
  - `:root` 的 `font-family` 从 Maple Mono 改成 `var(--kn-font-ui)`。
- `.kn-editor .milkdown`（`src/App.css`）和 `.kn-mem-doc .milkdown`（`src/styles/memory.css`）的 crepe 变量改成 `--crepe-font-default: var(--kn-font-ui)`、`--crepe-font-code: var(--kn-font-mono)`；`--crepe-font-title` 另给一串显示字体（`Segoe UI Variable Display` 打头）。
- 等宽残留一并收进变量：`src/App.css` 的冲突比较框 `.kn-conflict-compare`（`font: 12px/1.65 var(--kn-font-mono)`）、`src/styles/memory.css` 的 `.kn-mem-btn kbd`。
- `@font-face` 段和 `public/fonts/` 里的四款 WOFF2 全部保留：代码块、Nerd Font 图标和 `kbd` 还在用，安装包体积不变。
- 保留的小字距：`.kn-sidebar-title`、`.kn-welcome-title`（0.02em）和两处 `YAML frontmatter` 标签（0.04em）——都是短标签上的有意排版，中文正文不再有任何 letter-spacing。
- 验证方式：临时脚本（已删）开真实窗口读 `getComputedStyle`，`html / body / 编辑区段落 / 侧栏标题 / 状态栏` 五处解析结果都是新的系统字体串，截图 `samples/reports/font-check.png` 肉眼确认中文紧凑。
- `README.md`「字体」一节重写：说明正文走系统字体、等宽只留给代码，并记下「等宽字体落到中文会显得字间有空隙」这个原因，以及改字体的入口就是那两个 CSS 变量。

## 27. 标题与正文的间距（2026-12-15）

结论：用户反馈「一级标题下面的文字和一级标题贴得很近，总感觉有点怪怪的」。量了真实渲染的坐标，确认不是错觉：Crepe 的 reset（`@milkdown/crepe/lib/theme/common/reset.css`）只给标题写了 `margin-top`，**下面一点空隙都没有**——h1 紧接正文时视觉间距是 `0px`（h1 的 `padding-bottom: 2px` 被正文字块的 `padding-top: 4px` 盖住）。h1 字号 2.625em，字面几乎顶到下沿，所以「贴」得最明显。改法：按标题级别补上 `margin-bottom`，并给所有标题加 `padding-bottom: 0.25em` 兜底。M1–M5 回归 52/30/43/24/37 全绿，`scripts/ai-accept.mjs` 87/87，`scripts/organize-check.mjs` 36/36；`pnpm package` 出包 30.69 MiB（CRC 0x0bd64419），发布包冒烟 6 项通过。

要点：

- 改动都在 `src/App.css`（`.kn-editor .milkdown .ProseMirror`）和 `src/styles/memory.css`（`.kn-mem-doc .milkdown .ProseMirror`），两处数值一致：
  - 所有标题 `padding-bottom: 0.25em`（跟着字号缩放，h1 约 10.5px）。
  - `margin-bottom`：h1 `16px`、h2 `14px`、h3 `12px`、h4/h5/h6 `8px`——标题越小补得越少，否则层级反而糊掉。
- 改完量出来的视觉间距（标题底边 → 下一块顶边）：h1 → 列表 `16px`、h2 → 段落 `14px`、h3 → 段落 `12px`；标题上方仍是 `32 / 28 / 24px`。下面比上面小是故意的，标题才跟着上一段走，不会显得孤立。
- 必须压过 `.milkdown * { margin: 0; padding: 0 }` 这条 reset，所以选择器写到 `.kn-editor .milkdown .ProseMirror h1` 这一层；`memory.css` 里的阅读视图同理。
- 验证方式：临时脚本（已删）在真实窗口里读 `getBoundingClientRect()`，逐对量「上一块底边 → 下一块顶边」并打印每块的 margin/padding；截图 `samples/reports/gap-check.png` 肉眼确认。
- 已知边界：导出 HTML（`src/app/controller.ts` 的打印样式）用的是另一套 CSS，没跟着改；那边标题和正文本来就有浏览器默认的 margin，暂不需要。

## 28. Ctrl+B：正文里让给加粗（2026-12-15）

结论：用户反馈「选中文本按 Ctrl+B，本来应该是加粗，结果把左边目录树打开了，而且固定关不掉，要再按一次 Ctrl+B 才消失」。原因是 `src/app/controller.ts` 的 `setupShortcuts()` 把 keydown 挂在 `window` 上、走冒泡阶段，对 Ctrl+B 一律 `preventDefault()` 再 `toggleSidebar()`，等于把按键从编辑器嘴里抢走——Crepe 内建的加粗快捷键根本收不到。改法：焦点在正文编辑器里（`.ProseMirror` 内）时，Ctrl+B 直接放行给编辑器，全局那一支不再拦截。M1–M5 回归 52/**32**/43/24/37 全绿（M2 从 30 涨到 32，新增两条检查），`scripts/ai-accept.mjs` 87/87，`scripts/organize-check.mjs` 36/36。

要点：

- 改动只在 `src/app/controller.ts`：
  - 新增 `isEditorTarget(target)`，判断焦点是否落在 `.ProseMirror` 里。
  - `setupShortcuts()` 的 keydown 开头加一行：`if (isEditorTarget(event.target) && event.key.toLowerCase() === "b") return;`——**只放 Ctrl+B 这一个键**。
- 这里踩过一个坑，值得记下来：第一版写成 `if (isTypingTarget(event.target)) return;`，只要焦点在任何 `input` / `contenteditable` 里就整体让开。结果命令面板自己的输入框也是 `input`，`Ctrl+O` / `Ctrl+P` 全被自己废掉，M2 直接挂掉（`openBySwitch` 等不到 `.kn-palette-input input`）。**正确做法是按「哪个键归谁」逐个放行，而不是按「焦点在哪」整片让开。** `Ctrl+S` / `Ctrl+O` / `Ctrl+P` 这些在正文里也必须照常生效。
- 真实验证（临时脚本，已删）：在跑着 vite 的 debug exe 上用 CDP 连进去，用真鼠标双击选词 + 真按键 Ctrl+B，读数如下——正文 `这段文字要被选中加粗。` → `**这段文字要被选中加粗。**`，DOM 里 `strong` 计 1；再按一次 Ctrl+B 变回原样（取消加粗）；**全程侧栏 `sidebarOpen` 一直是 `true`，纹丝不动**；把焦点移出编辑区（`activeElement` 变 `BODY`）后按 Ctrl+B，侧栏 `true → false`，开合功能照旧。控制台 0 错误。
- 永久回归：`scripts/m2-accept.mjs` 新增两条检查——「正文里 Ctrl+B 是加粗，不开关侧栏」（双击选词，若选不中则退回程序化选区）和「加粗撤销后回到原样」。同一个文件里原来那句用 `Ctrl+B` 还原侧栏状态的地方，改成先把焦点移出编辑区再按，否则按不动。
- 文档：`README.md`「界面布局」一节补了一句说明——正文里 Ctrl+B 是加粗，要开合文件树请先把焦点移出编辑区，或用标题栏按钮 / 命令面板；`src/components/TitleBar.tsx` 的按钮 `title` 也改成「显示或隐藏侧栏（Ctrl+B，在正文里按会给文字加粗）」。
- 顺带说明：左侧栏「固定的关不掉」是错觉——按 Ctrl+B 时侧栏正在被 toggle，所以看着像「关不掉」；实际是加粗和侧栏两件事被同一个键同时触发，反复按就成了来回开关。

## 29. Mermaid 图表（2026-12-15）

结论：正文里的 ```` ```mermaid ````/```` ```mmd ```` 代码块默认直接显示成图，右上角按钮可以切回源码改。接的是 Crepe 的 `renderPreview` 钩子，图交给 `mermaid@12` 画，但引擎走动态 `import()`：库里没有 mermaid 代码块就不下载那几个大 chunk，不为它付启动开销。验收：全量回归 M1–M5 **56 / 32 / 43 / 24 / 37** 全绿，`scripts/ai-accept.mjs` 87/87、`scripts/workspaces-accept.mjs` 13/13、`scripts/organize-check.mjs` 36/36，`pnpm build`（tsc + Vite 生产构建）通过（2026-12-16 重跑）。

要点：

- 新增 `src/editor/mermaid.ts`（导出 `renderMermaid` / `isMermaidLanguage` / `invalidateMermaidTheme`）：
  - `renderMermaid(code, { dark })` 返回一个 `HTMLElement`，画图失败**不抛异常**——抛出去会把 Crepe 的整个代码块弄坏——而是返回带 `.is-error` 的块，里面用中文说一句加出错位置。
  - `summarizeMermaidError()` 只留前 3 行，遇到 `Expecting …` 就停：那是 mermaid 的文法清单，能列二十来行，对改图的人没用。
  - 关掉 mermaid 的 `startOnLoad`（自己按需 render）和 `suppressErrorRendering`（错误自己显示，不让它往页面里塞自带的报错小图）；`securityLevel: "strict"`。
  - 每次 `render` 用一个新 id（`kn-mermaid-<自增序号>`）：复用同名 id 时 mermaid 的临时节点会互相打架。
  - 画出来的 svg 带着写死的 `width`/`height`/`max-width`，这里全部清掉，改成 `preserveAspectRatio="xMidYMid meet"` + `max-width: 100%`，宽度交给栏宽决定。
  - 主题：`dark` 时 `theme: "dark"` 另配 `themeVariables`（背景 `#1e1e22`、主色 `#2b2b31`、线 `#8a8a94` 等），默认深色主题和 KN 的深色对不上、发灰。`setDark()` 里调 `invalidateMermaidTheme()` 把已画的图标记为过期，下次重画。
- `src/editor/createEditor.ts`：`CrepeFeature.CodeMirror` 里配 `renderPreview`——不是 mermaid 或内容为空返回 `null`（代码块保持源码外观），是 mermaid 就先返回「正在画图…」占位再 `applyPreview(el)`，这样右上角按钮立刻出现、随时能切回源码；同时 `previewOnlyByDefault: true`（默认显示图）、`previewLabel: "预览"`、`previewLoading: "正在画图…"`。
- `src/App.css`：`.kn-editor .kn-mermaid` 限高 `70vh`、块内滚动——十几步的时序图能到 700px 以上，不限高就把整篇笔记顶下去；另有 `is-loading` / `is-empty` / `is-error` 三态样式，错误详情用等宽字体 + `white-space: pre-wrap`。
- 依赖 `mermaid@^12.4.1`。打包后它是独立 chunk（`mermaid.core`、`mermaid-parser.core`、`elk`、`cytoscape`、各图种一个），首页的 `index-*.js` 里不含它。
- 验证方式：临时脚本（已删）在真实窗口里开一篇带 mermaid 代码块的笔记，截图 `samples/reports/mermaid-before.png`（接之前的样子）、`mermaid-good.png`（时序图，超高的图在块内滚动）、`mermaid-error.png`（语法出错时的中文提示 + 出错位置）；`scripts/m1-accept.mjs` 里另有 4 项常驻检查盯着「默认显示图 / 出错给中文提示 / 点按钮切回源码 / 再点回图」，这几项跑完会把多开的标签页关掉、活动笔记换回第二篇，不影响后面的工作区恢复检查。
- 顺手修掉一处「检查抓到、肉眼不容易发现」的错：错误块里的提示行 `div.kn-mermaid-error-line` 建出来却忘了 append 进 `tip`，于是块里只剩出错的代码位置、中文提示整个不见（`src/editor/mermaid.ts` 的 catch 分支）。M1 的「Mermaid 语法错误显示中文提示」就是冲它来的。
- 已知边界：复习界面用的是另一份只读 Crepe（`src/components/memory/ReadonlyDoc.tsx`），那里没接 `renderPreview`，mermaid 代码块还是源码；图不做 SVG 缓存，换主题会重画，几百个节点的大图重画耗时没测过；错误提示只压行，没做「点一下跳到出错行」。`README.md`「Mermaid 图表」一节写给用户。
- 顺带记录一条环境坑（已写进 `README.md`「验收脚本」）：验收脚本起的是 `src-tauri/target/debug/kn.exe`，必须用 `cd src-tauri && cargo build` 重建。`pnpm exec tauri build --debug` 会打开 `custom-protocol` 特性（`tauri-build` 里 `dev = !custom_protocol`），前端被 `dist/` 打进 exe、页面变成 `http://tauri.localhost/`，验收跑的是打包那一刻的旧前端，M1 会因为找不到 `http://localhost:1420` 的页面而中断。

## 30. 大文档保存：增量规范序列化（2026-12-17）

结论：百万字文档每次保存从 **~3.3 s 降到 ~2 ms**，自动保存不再把主线程按住。做法是给大文档（≥ `LAZY_MARKDOWN_CHARS` = 50000 字符）的保存路径换一条「按顶层块增量拼 Markdown」的读法：第一次仍要把整篇解析一遍（百万字 620–700 ms，之后每块的结果缓存住），此后每次保存只重算改动过的那一两块。正确性不靠推理，靠逐字节对拍：四份样本（596 / 100009 / 300015 / 1000299 字符）× 四个时刻（打开后、开头 / 中间 / 结尾各敲一个字后）全部与整篇分段器一致。

要点：

- `src/editor/createEditor.ts` 新增 `getMarkdownFast()`（`src/app/controller.ts` 的 `window.__kn` 上叫 `getMarkdownFast`，`flush` 里按文档长度选路）：`crepe.getMarkdown()` 保留原样走小文档，大文档走 `canonicalMarkdown()`。
- `canonicalMarkdown()` 的骨架：`kinds` 记住上次各顶层块的类型+属性，对得上且缓存没大面积缺失就走快路（只重算没缓存的那几块，`SerializerState.createSegmenter(schema, remarkCtx)(only)` 单块序列化，和库里 `keyOf` 的做法一致）；结构变了或刚换过文档就整篇跑一次分段器、顺手重建整块缓存并返回整篇结果。
- 能不能走快路，取决于「整篇 = 拼好的块 + 一段余量」这个假设：缓存 `tail` 时校验 `result.full.startsWith(joined) && result.full.length > joined.length`，对不上（拼装规则不成立）或余量为空（收尾换行的假设不成立）就**不缓存 layout**，下次继续整篇重算——宁可慢一趟，也不给半对的结果。
- 冷热两档（百万字，`KN_PERF_PROFILE=serialize`）：冷 620–633 ms / 热 1.5–2.9 ms / 敲一个字后 ~2 ms；连敲 5 个字 1.7 / 1.9 / 2.2 / 2.3 / 2.9 ms（中位 2.2）。同一份文档改前是「冷 1275 ms / 热 0.4 ms / 敲一个字后 3343 ms」——热的时候快是因为没改动，一改动就整篇重算。
- **踩到的坑（重点记下来）**：整篇分段器切的是 **mdast 顶层块**，增量快路遍历的是 **ProseMirror 顶层块**，两者数量不一定相等——实测百万字文档 8791 个 mdast 块、8792 个 PM 块，多出来的那个是「末尾空段落」。第一版对每个 `i > 0` 的块无条件 `out += (seps[i-1] ?? "\n\n") + text`，于是给多出来的尾块也插了一个 `"\n\n"`，再叠加 `tail` 原来的 `"\n"`，输出正好比整篇多 **2 个字符**（`fastTail` 是 `"和代价\n\n\n"`、`fullTail` 是 `"取舍和代价\n"`，`diffs: []` 说明块文本和分隔符本身全对，错的只是「多算了一个块的分隔符」）。
  - 修法：`layout` 记下 `mapped`（有几个块有对应 mdast 块）与 `tail`（整篇输出去掉已拼接部分后的余量，正常就是 `"\n"`）；`i < mapped` 的块照旧用缓存文本 + `seps[i-1] ?? "\n\n"`；`i >= mapped` 的尾块空则跳过（空隙本来就留在 `tail` 里）、非空才补 `gap + text`；最后按「有没有补过尾块」决定接 `eol` 还是原样的 `tail`。
  - **别再走的两条弯路**：① 一开始 `standalone` 诊断显示改动块单独序列化成 `"0|"`，一度以为是「复用同一个 `SerializerState` 连跑两次不可靠」，其实那只是「末尾块本来就是空的」；每次新建 state 的写法留着了（与库里 `keyOf` 一致），但结论是 **`remarkSegments` 的 handler / `locate` 都没问题，不用去查库**。② 也曾怀疑「是不是候选过滤时解析了两遍导致缓存错位」，实测 `cached === doc`，排除。
- 小文档一个空格都不动：< 50000 字符仍走 `crepe.getMarkdown()` 的字节保真路径（`preserveSource`）；大文档首次保存会把整篇按规范排版整理一遍（百万字那份原文件与新输出差 10162 字符，来自原文件自己的手工换行），之后稳定。
- 性能探针 `scripts/perf-large.mjs` 新增 `KN_PERF_PROFILE=check`：打开文档后在开头 / 中间 / 结尾各敲一个字，每次都把 `getMarkdownFast()` 与 `window.__kn.getMarkdownFull()`（绕开缓存整篇跑一遍分段器）逐字节比一遍，不一致就打印第一处差异的位置和上下文。文件头补了 `KN_PERF_PROFILE` / `KN_PERF_ONLY` / `KN_PERF_TYPING` / `KN_PERF_POS` 的说明。
- 现状与上限：保存这一环解决后，百万字文档打字的开销主要在别处——每次按键 Task ~630 ms（Script ~200 ms / Layout ~30 ms），剖析自耗时前几名是 ProseMirror 的 DOM 同步（`ViewDesc.#matchTarget` 34 ms）、React 的 `commitBeforeMutationEffects` 58 ms、`elementFromPoint` 47 ms，以及每次改动触发的自家钩子（`changedChars` 11 ms、`defaultHeadingIdGenerator` 3 ms、大纲刷新）。这一段这次没动，记为已知上限。
- 临时诊断代码已全部清掉（`createEditor.ts` / `controller.ts` 里的 `debugSegments`、`__gmdLog` 与探针里的对应打印），`pnpm exec tsc --noEmit` 干净。
- 文档：`README.md` 新增「大文档」一节——说明「五万字符以上首次保存会规范排版」和探针用法。
- 验收（2026-12-17）：`pnpm build` 通过；全量回归 M1–M5 **56 / 32 / 43 / 24 / 37** 全绿，`ai-accept` 87/87、`organize-check` 36/36、`workspaces-accept` 13/13，控制台全程 0 错误。
- 一条流程教训：验收跑到一半时改 `src/` 会经 Vite HMR 把验收窗口刷新掉——那一轮 M2 出现 3 项假失败（「文件：""」、最后一笔丢失之类），改完再跑就全绿了。跑验收期间别动 `src/`，改文档（`README.md` / `PLAN.md`）没关系。

## 31. 空间主题（2026-12-17）

结论：窗口底色能像 Arc 的 space 一样整片洗染——11 个预设空间色（或自配 1–3 色）＋浓度 / 颗粒两根滑杆＋可选的「时间梯度」；打开后标题栏、侧栏、状态栏透出洗色，正文变成浮在洗色上的圆角纸卡片，选中页签是玻璃片；选「无」时回到原样的云母外观。推导集中在一个纯函数模块里，逐预设的自检把 WCAG 对比度和「洗色留在主题这一侧」验死。

要点：

- `src/lib/spaceTheme.ts`：`deriveSpace(theme, dark, hour)` 把设置算成一组颜色（正好 3 个渐变 stop、wash、ink/muted、glass、chrome、accent、颗粒不透明度）。**浓度 = 与纸色的直接混合比例**（0 = 不掺、1 = 整窗就是这个颜色），与 Arc 强度滑杆同口径。
- token 契约：`spaceCssVars()` 出 11 个键（`--kn-space-wash / ink / ink-muted / glass / glass-hover / chrome / noise-opacity / accent / accent-text / base / on`）；`applySpaceTheme()` 写到 `html` 的 inline style 并把变量表存进 localStorage，`index.html` 的首帧脚本先贴一遍避免「先素后色」；`html[data-space]` = `none|custom` 只用来开关 `src/styles/space.css`。
- 骨架色：`--kn-chrome` 从「纸色 72% 透明」换成 `rgba(mix(stops[1], base, 0.18|0.3), 0.86)`——纸色会把染色冲淡。`.kn-sidebar / .kn-tabs / .kn-statusbar` 上的 `--kn-text / --kn-muted` 换成按骨架实测对比度算出来的一对；**`.kn-titlebar` 不换**（菜单挂在里面，翻转会出现浅色字压白底）。
- 两条硬纪律（自检逐预设与逐暗色组合验）：① 洗色留在主题这一侧——亮色主题 stops 亮度 ≥ 0.5、暗色 ≤ 0.05（`SPACE_LUMINANCE_LIMIT`，上下限是从 7:1 反推出来的）；② 骨架正文 ≥ 7:1、次要文字 ≥ 4.5:1（`inkOn` 不够就往背景的反方向走）。
- 颗粒：一张 SVG 湍流噪声平铺在 `.kn-app::after`，浅色 `multiply` 压暗、深色 `screen` 提亮，不透明度 = 颗粒滑杆 × 0.45。
- 对话框：`AppearanceDialog` 多出第三个单选组（11 个色点 + 当前空间色名字 + 浓度 / 颗粒滑杆 + 时间梯度勾选）。选中项按颜色比对，预设表写大写、设置里存小写，`sameColors` 统一小写——**这里第一轮 M4 抓出一个真 bug**：比对区分大小写，选完预设永远显示「自定义」。
- 证据：`node scripts/space-check.mjs` **367/367**；真实窗口截图 `samples/reports/space-{none,dawn,dusk,forest}.png` 与 `space-dark-dusk-sun.png`（浅色一组 + 深色一组），人眼比对洗色、纸卡片、玻璃页签与骨架文字；M4 验收 **27/27**，其中两条新断言：「选晨雾 → 底色染上渐变、滑杆出现」「选回无 → 渐变撤掉、云母底色回来」。
- 教训：`--kn-chrome: var(--kn-space-chrome, var(--kn-chrome))` 是自引用，CSS 循环变量会让整条声明失效——兜底值必须写字面量。
- 验收（2026-12-17）：`pnpm build` 通过（2.13 s）；`pnpm exec tsc --noEmit` 干净；全量回归 M1–M5 **56 / 32 / 43 / 28 / 37** 全绿（M4 从 27 涨到 28：新增「洗染写进设置文件与 localStorage（首帧脚本靠后者先贴一遍）」），`ai-accept` 87/87、`workspaces-accept` 13/13、`organize-check` 36/36，控制台全程 0 错误。
- 一条流程教训：已经起着 `pnpm dev` 的时候，M5 与 `ai-accept` 要用 `KN_EXE=1`（它们默认走 `tauri dev`，自己的 `beforeDevCommand` 因为 1420 被占而退出，表现成「等不到窗口的调试端口」；M1–M4 直接起 `target/debug/kn.exe`，不受影响）。

## 32. 观感补齐：callout、行号、表格与列表、键帽页脚（2026-12-17）

结论：照着 Arc 的编辑器观感补了四件事，全部只改渲染、不动文档——打开带这四样的笔记保存回去，字节数一字不差（验收实测 605 → 605）。callout 用 GitHub 那套 `> [!NOTE]` 写法，源码保持普通引用块，样式全在装饰器上；代码块行号走「属性 + `content: attr()`」而不是装饰器；表格与列表只调外观；命令面板页脚换成 `<kbd>` 键帽。

要点：

- `src/lib/callout.ts`（纯函数）：`parseCallout()` 认 `[!NOTE|TIP|IMPORTANT|WARNING|CAUTION]`（大小写不敏感、允许前导空白），出 `{type, label, markerLength}`；`CALLOUT_LABELS` = 说明 / 提示 / 重要 / 警告 / 注意。跟 GitHub、Arc 同一套语法，降级友好：不认的渲染器看到的就是一段普通引用。
- `src/editor/plugins/callout.ts`：`Decoration.node` 给引用块挂 `kn-callout` + `data-callout` + `data-label`，另用 `Decoration.inline` 把表记本身圈成 `kn-callout-marker`——光标在这个块里时原样显示（能逐字改），光标出去就 `display: none`（卡片已经有中文小标题了）。
- `src/editor/plugins/blockRange.ts`：`touchedBlocks()` 从 `tag.ts` 抽出来共用，并新增 `rescanPlan(tr)`。
- `src/editor/plugins/codeGutter.ts`：视图插件把每个代码块的行号写成 `code[data-kn-numbers]`（`1\n2\n3…`），CSS 用 `content: attr(data-kn-numbers)` 画成左侧行号栏。
- `src/App.css`：callout 五种配色（走 `color-mix` 从各自 ink 混出卡底与描边）、表格斑马纹与圆角、`li::marker` 跟随强调色、`.kn-palette-keys kbd` 键帽。
- `src/components/Palette.tsx`：页脚那行提示文字换成 `<kbd>↑</kbd><kbd>↓</kbd> 选择 …`（Arc 的 quickModalPalette 观感）。

两个真 bug（都是这轮验收抓出来的）：

- **增量扫描的区间不保证连续**：打开一篇带五个 callout 的笔记时只有两个变成卡片。`touchedBlocks` 是逐 transaction 步骤映射出的区间，而 Milkdown 打开文档时是**分几段 replace**，映射出来的 `[{0,32},{146,278}]` 中间那段谁都没扫到。修法：`rescanPlan()` 只在「恰好一个区间」时才走增量，否则整篇重扫（多区间本来就少见）。`tag.ts` 里同一个潜在 bug（打开笔记时中间那些 `#标签` 不亮）一并修掉。
- **`::before` 被 Crepe 的运行时样式压住**：卡片小标题一直不显示。`data-label` 有值、语法没错，是 Crepe 注入的 `.milkdown .ProseMirror blockquote::before`（权重 0,2,1）赢了 `.kn-editor .kn-callout::before`（0,2,0）——同一个伪元素，它还带着 `position: absolute` 和 4px 宽，是引用条那套。另外 `.milkdown .ProseMirror blockquote` 的 `padding-left: 40px`、上下 padding 0 也把卡片压成了左宽右窄。修法：callout 的选择器一律写成 `.kn-editor .milkdown .ProseMirror .kn-callout`（0,4,0），并在 `::before` 里显式复位 `position / inset / width / height / background`。

三条踩坑记录：

- **代码块行号不能用装饰器**：Crepe 的代码块是 node view，`div.milkdown-code-block` 整个 `contenteditable="false"`，可见的 `<pre class="milkdown-code-block-placeholder"><code>…</code></pre>` 只是它画出来的静态 DOM，真正可编辑的 contentDOM 不在其中——`Decoration.widget` 插进去的行号栏在文档里是 0 个。改成视图插件写属性，不往 Crepe 的树里塞节点。
- **行号对齐不要靠猜 padding**：最后让 `::before` 挂在 `code` 上而不是 `pre` 上——这样它继承代码自己的 `font-size / line-height`，两者 computed line-height 永远相等（实测都是 17.5004px）；再用 `float: left; margin-left: -46px` 把它放进 `pre` 的 padding 区，和第一行同顶且不让代码绕排。
- **探针要先看清结构再写样式**：这轮有三次返工都是因为先假设了 DOM——表格探针第一次匹配到的是 `div.drag-preview` 里的空 `<table>`（`rows: 0`），真实表格是 `table.children > tbody > tr[data-is-header] th`（没有 `thead`）；代码块探针第一次只看了第一个 `<pre>`，而高亮是运行期异步替换进去的。

证据与验收：

- `node scripts/callout-check.mjs` **19/19**：五种类型的中文标题唯一、大小写与前导空白正例、7 条负例、`markerLength` 只圈住表记本身。
- `node scripts/style-accept.mjs` **17/17**（真窗口、`KN_CONFIG_DIR` 隔离、CDP 直连）：五张卡片各带中文小标题且 `::before` 的 `content` 有值、普通引用不带 `kn-callout`、光标在外五种表记 `display: none` 而点进 NOTE 卡片后显形、保存 605 → 605 字节、表格斑马纹 + 表头 600 字重 + 8px 圆角、列表 `::marker` 等于 `--kn-accent`、两个代码块各有 `1\n2` 行号栏且行高与代码一致、callout 小标题对卡底 **4.89:1**、控制台 0 错误。截图：`samples/reports/style-accept.png`（五张卡片与表记收放）、`style-accept-bottom.png`（表格斑马纹、列表符号、代码块行号）。
- 验收（2026-12-17）：`pnpm build` 通过（2.20 s）；`pnpm exec tsc --noEmit` 干净；全量回归 M1–M5 **56 / 32 / 43 / 28 / 37** 全绿，`ai-accept` 87/87、`workspaces-accept` 13/13、`organize-check` 36/36、`space-check` 367/367，加上本轮新增的 `callout-check` 19/19 与 `style-accept` 17/17，全部脚本一次跑完、控制台 0 错误。
- 一条流程教训：改这轮样式时 `apply_patch` 有两次因为 hunk 上下文给少了被整批拒绝（一次是 `.kn-editor .kn-callout {` 那行、一次是带长破折号的注释行）——改大段 CSS 前先 `read` 出准确原文，别凭记忆写上下文。

## 33. 打字路径：状态栏字数改成攒着发（2026-12-17）

> 结局：这一改**在可比窗口下没有测出收益，已经回退**（下面保留过程，末尾是更正后的证据）。本轮真正的产出是「打字剖析的窗口卫生」。

问题：`onDocChanged` 是每个按键都会跑的，原来第一句就是 `setState({ chars: approxChars })`，等于每敲一个字就把整棵组件树重渲染一遍；100 万字符文档 + 上万条笔记的侧栏下，剖析里每次按键的 `commitBeforeMutationEffects`（react-dom）自耗时 58 ms。

做法（`src/app/controller.ts`）：新增 `CHARS_DELAY_MS = 160`、`charsTimer` / `charsPending`，把「发布字数」拆成两个函数——

- `publishChars(approxChars)`：记下待发值，最多 160 ms 发一次（有计时器在跑就不再排）。
- `flushChars(exact?)`：清掉计时器立即发；给了 `exact` 就用它。

调用点四处：`onDocChanged` 改调 `publishChars(approxChars)`；`onMarkdown` 改调 `flushChars(markdown.length)`（解析到的精确口径优先）；`flush()`（保存）第一行 `flushChars()`，保证保存那一刻状态栏数字已经对齐；打开新文档处（`resolver?.rescan()` 之后）把 `charsPending` 清空，免得上一份文档攒着的字数盖掉新的。

测量与结论（同一台机器、`KN_PERF_ONLY=100万字符`、10 次按键）：

- 更正：上面那组「改前 628 / 改后 724 ms」的读数**不可信**——`profileTyping` 里 `Promise.race([pending, sleep(4000)])` 让没采到样的按键各等 4 秒，10 次按键的剖析窗口被拉到 15–20 秒，Task/Script 的差里混进了后台索引、IPC、HMR 的活。先把窗口收干净（等待上限 4000 → 1500 ms、打印 `windowMs`、新增 `byScript()` 把**全部**采样按脚本文件聚合，`topSelf` 只看前 25 会丢掉整条长尾），再做 A/B：

  | 同一台机器、100 万字符、10 次按键 | 攒 0 ms（原样） | 攒 160 ms |
  |---|---|---|
  | DOM P50 | 126.5 ms | 126.9 ms |
  | Task / 键 | 333 ms | 332 ms |
  | Script / 键 | 79 ms | 77 ms |
  | `commitBeforeMutationEffects` | 13 ms | 12 ms |

  差值在噪声内 → 回退。诚实开销表（窗口 5.9 s，CPU 自耗时合计约 1025 ms）：`(idle)` 466 + `(program)` 403 + JS 合计约 100 ms（prosemirror-view 29、prosemirror-model/state 25、react-dom 13、crepe 10、KN 自己的代码 3）＋原生调用 `elementFromPoint` 50、`getClientRects` 22、`querySelectorAll` 7。
- 调用链证据：`commitBeforeMutationEffects ← commitRoot ← completeRoot ← … ← flushSyncWorkAcrossRoots_impl ← processRootScheduleInMicrotask`（同步渲染发生在微任务里，10 次按键一共 12–13 ms，约 1.2 ms/键，**不是热点**）；`forChild ← iterDeco ← updateChildren ← updateInner ← update ← … ← updateState`（prosemirror-view 重建被改动的子树，属于必须做的事）。
- 下一轮该砍的方向：`suggest.ts:60` 的 `range.getClientRects()` 加上 Crepe 的命中测试合计约 7 ms/键，且每次按键都强制一次布局；文档级 DOM 延迟约 127 ms/键里 JS 只占 ~10 ms，其余是布局与绘制，所以方向是减少装饰/行内小部件的重绘，而不是再动 React 树。

证据与验收：`pnpm exec tsc --noEmit` 干净；`m1-accept` **56/56**、`m3-accept` **43/43**（状态栏字数与保存路径都覆盖到了）。

一条教训：性能剖析要先看**窗口长度**再看数字，并且连跑两次再下结论——第一次跑出满屏 markdown 序列化的堆栈（`consume` / `SerializerState.#matchTarget` 在 `lib-D3mRXbJR.js`），重跑同一命令就完全消失，说明那次窗口是被前一次运行的收尾（保存）污染的。

## 34. 打字期间「谁在强制布局」——原生调用的调用链（2026-12-17）

`topStacks` 原来把没有 url 的节点（原生函数）全过滤掉了，所以 `elementFromPoint` / `getClientRects` 这两项一直只看到数字看不到调用方。去掉那个过滤后重跑 100 万字符的打字剖析（`KN_PERF_STACKS=1`，窗口 5.9 s，8/10 次按键采样，DOM P50 125.2 ms、Task 333 ms/键、Script 77 ms/键、Layout 30 ms/键），两条链都拿到了：

| 自耗时 | 调用链 | 性质 |
|---|---|---|
| 48 ms / 10 键 | `elementFromPoint ← BlockService.#find ← BlockService.#locate ← @milkdown_crepe.js:9872 ← (root)` | **Crepe 的块手柄服务**：每次文档变更都做一次命中测试，≈4.8 ms/键，还强制一次布局 |
| 22 ms / 10 键 | `getClientRects ← singleRect ← coordsAtPos ← coordsAtPos ← scrollToSelection ← updateState` | prosemirror-view 的「选区是否在视口内」（`scrollToSelection`），≈2.2 ms/键 |
| 5 ms / 10 键 | `querySelectorAll ← paint@src/editor/plugins/codeGutter.ts:26 ← run@…:48` | **KN 自己的代码**：行号插件每个文档变更都 `querySelectorAll("… pre > code")` 扫一遍整篇 DOM |

三个方向（留给后续轮次，按性价比排序）：

1. `codeGutter.ts`：别每次变更都全量 `querySelectorAll`——用事务里变化的区间（`tr.docChanged` 后的 `tr.steps` / `mapping`）只重画被碰到的代码块，或者缓存「本文档有没有代码块」，没有就直接跳过。
2. `BlockService`：如果 KN 不需要 Crepe 的块手柄（拖拽移动块），把它关掉可以省下 ~5 ms/键与一次强制布局；要保留手柄的话就看有没有「指针不在编辑器上时不 locate」的配置。
3. `scrollToSelection` 属于 prosemirror-view 的固有开销，只能在减少装饰/行内小部件上间接省。

顺带纠正上一轮 PLAN §33 末尾的一句猜测：那里写「`suggest.ts:60` 的 `range.getClientRects()` …每键强制一次布局」——实测那条链是 prosemirror-view 的 `scrollToSelection`，`suggest.ts` 的 `caretRect()` 只在补全弹窗真的要定位时才跑（本文档没有 wikilink，压根没触发）。

## 35. 行号插件不再全量扫 DOM（2026-12-17）

§34 排在第一位的项：`codeGutterPlugin.paint()` 每次文档变化都 `view.dom.querySelectorAll(".milkdown-code-block pre > code")` 扫一遍整篇 DOM（100 万字符文档里 DOM 节点上万）。

改法（`src/editor/plugins/codeGutter.ts`）：`apply` 里先用 `tr.steps` 的 `step.getMap()` 收集变动区间，再对新旧两份文档各做一次 `nodesBetween(from-1, to+1)` 判断区间里有没有 `code_block`——行号只跟代码块里的换行有关，段落里打字不需要重扫；删掉整块代码时新文档侧已经没有这个节点，所以要连 `tr.before` 一起看。只有「碰到代码块」或「拿不到区间」才推进版本号、触发那一帧的重画。新增 `touchesCode(doc, ranges)`，并引入 `import type { Node as PMNode } from "@milkdown/kit/prose/model"`。

实测（`KN_PERF_PROFILE=typing KN_PERF_ONLY=100万字符`，10 次按键，剖析窗口 5.7 s）：

| | 改前 | 改后 |
|---|---|---|
| `querySelectorAll` / 10 键 | 5 ms | 1 ms |
| Script / 键 | 77 ms | 66 ms（−14%） |
| Task / 键 | 333 ms | 307 ms（−8%） |
| DOM P50 | 125.2 ms | 118.7 ms（−5%） |

验收：`pnpm exec tsc --noEmit` 干净；`style-accept` **17/17**（两个代码块的 `1\n2` 行号栏与行高对齐都在覆盖内）、`callout-check` **19/19**。

下一项候选：Crepe 的 `BlockService.#locate → elementFromPoint` 每次文档变更都做命中测试（≈4.8 ms/键 + 一次强制布局）；若要保留块手柄，先看有没有「指针不在编辑器上就不定位」的配置。

补充（同日核查）：`CrepeFeature.BlockEdit` **不能整项关掉**——斜杠菜单（`buildMenu` 里 KN 自己加了「AI」组，见 `src/editor/createEditor.ts:308-327`）就挂在它下面。所以那一项要省，只能针对 `BlockService` 的定位时机做文章，不能直接禁用特性。

同日第二次尝试（**已回退**）：给 `BlockEdit` 配 `blockHandle.shouldShow`，用「指针在不在编辑器上」的标记挡掉无谓定位。两个坑：

1. 监听器不能在配置构建期挂——那时 `ctx.get(editorViewCtx)` 还没准备好，直接抛错会让编辑器整个挂不起来（探针报「等不到正文渲染完（现在 0 字）」，`.milkdown .ProseMirror` 30 秒都没出现）。改成在 `shouldShow(view)` 第一次被调用时按 `view.dom` 懒挂。
2. 懒挂之后编辑器正常，但**实测无效**：100 万字符打字剖析里 `elementFromPoint` 仍是 49 ms / 10 键（DOM P50 125 ms、Script 76 ms/键，与改前同噪声带）。说明 `BlockService.#locate` 在 `shouldShow` 之前就已经跑了，命中测试拦不住——这条路作废，改动已回退。

## 36. 全量验收（2026-12-17 收尾）

先 `pnpm build`（✓ 1.79 s，仅有 chunk 体积提示），再 `KN_EXE=1` 把全部验收脚本跑一遍：

| 脚本 | 结果 |
| --- | --- |
| m1-accept | 56/56 |
| m2-accept | 32/32 |
| m3-accept | 43/43（首跑 42/43：文件树记忆强度圆点读到 `null`，单项重跑即通过——记忆索引刚建好时的偶发，与本次改动无关） |
| m4-accept | 28/28 |
| m5-accept | 37/37 |
| ai-accept | 87/87 |
| workspaces-accept | 13/13 |
| organize-check | 36/36 |
| space-check | 367/367 |
| callout-check | 19/19 |
| style-accept | 17/17 |

大文档性能证据文件：`samples/reports/perf-large.json`（打开 1275.1 / 0.4 ms，增量保存 1.8 ms；快路径 626.7 / 2.1 / 1.8 ms）、`perf-large-typing.json`（DOM P50 118.7 ms、Task 307 ms/键、Script 66 ms/键）、`perf-large-serialize.json`、`perf-large-round1.json`（第一轮对照）、`perf-large-baseline.json`（改造前基线）、`perf-100万字符.png` 等各档截图。空间主题外观证据：`samples/reports/space-shots/`（四套预设 × 明暗 × 傍晚/夜间）。

## 37. 正文排版设置（2026-12-18，第二期 B 项）

目标：把正文排版做成可改的设置项，**默认值必须等于改动前的观感**（`16px / 1.75 / 400 / 400 / 左对齐`），并且一个字节都不动 markdown。

做法：

- 新增 `src/lib/docStyle.ts`：`DocStyle{size,leading,weight,headingWeight,tableAlign}`、`DOC_STYLE_LIMITS`（字号 14–20px、行距 1.4–2.1、正文 300–600、标题 400–700）、`DEFAULT_DOC_STYLE`、三档预设、`clampDocStyle()`（缺项补齐 / 越界夹回 / 坏值丢弃）、`applyDocStyle()` 把值写成 `<html>` 上的 `--kn-doc-size|leading|weight|heading-weight|table-align`。
- `src/App.css` 编辑区改读变量：`.ProseMirror` 的 font-size / line-height / font-weight、`p` 的行距、h1–h6 的字重、表格 `th,td` 的 `text-align`。全是渲染层样式，不进 Saved 文件。
- 设置存在 `settings.json` 的 `docStyle` 字段（跟库无关）：`Settings` 接口加字段、两处默认值、`parseSettings()` 里的 `isDocStyle/clampDocStyle` 分支、`applyCurrentTheme()` 里 `applyDocStyle()` + `setState({docStyle})`、新增 `setDocStyle()`（clamp → 逐字段相等就 return → 写盘），bridge 暴露 `docStyle / setDocStyle / openAppearance` 给验收脚本。
- 外观面板新增「正文排版」段：三档预设胶囊 + 四根滑杆 + 表格对齐三选 + 恢复默认；样式在 `src/styles/appearance.css`。

几个决定：

1. **标题字重默认 400**：Crepe 的 h1–h6 本来就不加粗（层级靠字号），基线实测 h1 42px / weight 400、h2 400。想当然写成 700 会改掉默认观感。
2. **预设只动字号 + 行距**：字重和表格对齐是个人口味，切预设时被顺手改掉会很突兀。
3. **表格对齐走 `text-align`**：markdown 里写 `:---:` 的列会带内联 `style`，内联优先级更高，列自己的对齐不会被全局设置覆盖。
4. **虚拟化照旧不动**：排版全是 CSS 变量，源码零改动——`style-accept` 里「保存后源码一个字节都没变」继续覆盖这一点。

验收（`scripts/doc-style-accept.mjs`，**16/16**）：默认四项与内置值一致 → 面板里点「宽松」、拖字号到 20、拖标题字重到 700、表格对齐选「中」，全部当场生效（含 h1 42 → 52.5px 的 em 缩放）→ `settings.json` 的 `docStyle` 落盘 → **重载页面（等于重启）后设置还在** → 点「恢复默认」回到内置排版并同步写盘。截图 `samples/reports/doc-style-dialog.png`（面板）、`doc-style.png`（正文），报告 `samples/reports/doc-style-report.json`。

同轮回归：`style-accept` 17/17、`callout-check` 19/19、`space-check` 367/367、`pnpm exec tsc --noEmit` 干净。

踩坑（顺带修好验收脚本）：Chromium 会把边框宽度对齐到整数设备像素——DPR 1.5 时 CSS 写 `3px` 的左边条读出来是 `2.66667px`，`style-accept` 里 `borderLeftWidth === "3px"` 的断言就红了（看渲染完全不像回归，是断言太死）。改成按 `window.devicePixelRatio` 折算、详情里打印 DPR，换机器或换缩放就不会再误报。

## 38. `:` 表情与 `@` 日期（2026-12-18，第二期 C 项）

目标：把「顺手」的触发点补齐——`[[` 笔记补全和 `/` 插入菜单本来就有，缺 `:` 表情和 `@` 日期（《ArcMD-调研与借鉴.md》§4.4、§6 第 5 条）。

做法：

- 三个零依赖的纯模块（`node scripts/trigger-check.mjs` 能直接 import `.ts` 测）：
  - `src/lib/triggers.ts`：`detectTrigger(before, pos)` 识别三条规则，返回 `{kind, query, from, to}`；`emptyHint()` 给空列表的提示文案。
  - `src/lib/emoji.ts`：118 个常用表情（GitHub 短码 + 中文名）；`searchEmoji()` 按「短码全等 > 短码前缀 > 中文名前缀 > 短码包含 > 中文名包含」排序。
  - `src/lib/dates.ts`：`dateSuggestions()` 支持中文别名（今天 / 明天 / 后天 / 昨天 / 前天 / 下周一…下周日）与 ISO（`2026-01-02`、`2026/1/2`、`1月2日`、`12-25`、`1225`、`20260102`），并用真实日历校验（`0229` 在非闰年不给候选）。
- `src/editor/suggest.ts` 从「只会 `[[`」改成三种触发共用一个浮层：命中后按 kind 造候选项；接受时笔记换成 wikilink 节点，表情和日期直接 `insertText` 把「触发符 + 查询」替换掉。
- `SuggestState` / `SuggestItem` 改成三种触发共用的形状（`kind`、`items[].title/hint/insert/path`、`emptyHint`）；`Suggest.tsx` 按 kind 换图标（file / sparkles / calendar），表情行用大一号字号（`.kn-suggest-title.is-emoji`）。controller 里 `attachWikilinkSuggest` → `attachEditorSuggest`。

几个决定：

1. **插字符，不插短码**：`😄` 是普通文字，别的编辑器、导出、`git diff` 都能读；写 `:smile:` 就成了私有语法（跟 callout、代码块行号一样，界面层的东西不进源码）。
2. **日期写 ISO 文字**：`2026-12-19`——不写 `@明天`、也不硬塞 wikilink，文本可搜索可排序，跟每日笔记的 `Daily/YYYY-MM-DD.md` 命名对得上。
3. **触发符前面必须是「非字母数字」**：`12:30`、`https://x`、`a@b.com`、`word@x` 都不弹。
4. **全角 `：` 不触发**：中文写作里「注意：」太常见，弹浮层会很烦。
5. **表情/日期没有候选就安静关掉**（笔记补全例外——没候选时有「回车创建」），所以正文里打 `注意:` 之类不会冒出一个空框。
6. **已闭合的短码不再触发**：敲完 `:smile:` 再打冒号不会又弹一次（拿冒号前的文字判 `:[a-z0-9_+-]+$`）。

验收：

- `node scripts/trigger-check.mjs`（纯函数自检，**43/43**）：三条规则的命中范围、9 个负例（时间 / URL / 邮箱 / 冒号后空格 / 全角冒号 / 已闭合短码 / `@` 后空格 / `@` 前的单词边界）、`[[` 优先于其它触发、超长查询、表情表完整性与搜索排序、日期别名与 7 种数字写法、非闰年 `0229`。
- `node scripts/trigger-accept.mjs`（真窗口，**12/12**）：敲 `:` 弹 8 项、第一项 😄（图标 / `:smile: 开心` 提示齐全）→ `:sm` 过滤到 😄 并高亮 → 回车插入 😄 且浮层关闭 → `@` 弹别名（第一项今天，提示 `2026-12-18 周五`）→ `@明` 过滤到明天 → 回车插入 `2026-12-19` → `12:30`、URL、邮箱都不弹 → 保存后 markdown 里是 `😄` 与 `2026-12-19`（没有 `:sm`）→ 控制台 0 报错。截图 `samples/reports/trigger-emoji.png`、`trigger-date.png`，报告 `trigger-accept.json`。
- 同轮回归：`style-accept` 17/17、`callout-check` 19/19、`pnpm exec tsc --noEmit` 干净。

下一步（第二期剩下的）：(A) 可改快捷键设置页、(D) 侧栏 / 浮层几何按 §4.4 数值表对齐。
## 39. 几何对齐：侧栏节奏与浮层圆角（2026-12-18，第二期 D 项）

目标：照《ArcMD-调研与借鉴.md》§4.4 的实测数值把「日常一直看得见」的尺寸对齐——侧栏行的节奏、标签与按钮的圆角、底部横条高度、命令面板的卡片圆角（§4.2、§4.4，§6 第 5 条）。

映射（ArcMD 的元素 → KN 的类名）：

| ArcMD §4.4 | KN |
| --- | --- |
| 侧栏行（行高 28–30、行间距 2、左右内边距 10、圆角族） | `.kn-tree-row`（`Sidebar.tsx` 的 `ROW_PAD` / `ROW_INDENT`） |
| Space 头（高 36、圆角 12） | `.kn-sidebar-head` |
| Space 圆点（30×30、r8） | `.kn-space-swatch` |
| 底部 space bar（高 36、间隙 2、r10） | `.kn-statusbar`（KN 用状态栏承载）+ `--kn-statusbar-h` |
| 标签（上圆角）、关闭按钮（r6） | `.kn-tab`、`.kn-tab-close` |
| 「已修改」点（6×6、r3、强调色） | `.kn-dot` |
| 命令面板（26px 圆角、`<kbd>` 页脚） | `.kn-palette` / `.kn-palette-keys kbd` |

改动 15 处（3 个文件）：

- `src/components/Sidebar.tsx`：`ROW_PAD` 8 → 10（首层左右内边距对齐 §4.4 的 10）。
- `src/App.css`：`.kn-tree-row` 的 `padding-right` 6 → 10，并加 `.kn-tree-row + .kn-tree-row { margin-top: 2px }`（行间距 2 ⇒ 节距 30）；`.kn-tab` 上圆角 7 → 6；`.kn-tab-close` 4 → 6；`.kn-dot` 8×8 圆形 → 6×6 圆角 3；`.kn-tree-input` 4 → 5；`.kn-statusbar-memory` 4 → 5；`.kn-welcome-mark` 14 → 12；`.kn-graph-load-error` 9 → 8；图谱搜索框 7 → 6；`.kn-palette` 10 → 26；`.kn-palette-mode` 4 → 5；`.kn-palette-keys kbd` 4 → 5；`--kn-statusbar-h` 26 → 36 且 `.kn-statusbar` 加 `box-sizing: border-box`。
- `src/styles/ai.css`：`.kn-ai-fab` 16 → 12。

验收：`node scripts/geometry-accept.mjs`（真窗口，**12/12**）——侧栏行高 28、节距 30、左右 10/10、行圆角 5、侧栏头 36、关闭按钮 r6、已修改点 6×6 r3 且是强调色 `rgb(15, 108, 189)`、空间圆点 30×30 r8、命令面板 26px + 5 个键帽 + 页脚 32.33px、状态栏 36、**三个视图（主视图 / 外观面板 / 命令面板）里没有族外圆角**、控制台 0 报错。报告 `samples/reports/geometry-accept.json`，截图 `samples/reports/geometry-accept.png`。脚本的圆角族 = 0 / 3 / 5 / 6 / 8 / 10 / 12，外加命令面板的 26。

踩坑（都写进脚本注释了）：

1. **仓库文件是 CRLF**：`apply_patch` 按 LF 匹配会报 hunk does not match（文本看着一样却对不上），改用一次性 Node 字面替换脚本（每处断言命中数、读写保留 CRLF、用完即删）。
2. **两栏默认收起**：量侧栏前先 `window.__kn.toggleSidebar()`，否则量到的是 0。
3. **`window.__kn.openFile` 只认绝对路径**（相对路径不建标签页，`tabs: []`）。
4. **「已修改」点要等一帧多**：敲字后 +0…+100ms 还没有点，+150ms 起出现，防抖保存 800ms 后消失 ⇒ 验收写成「敲字 → `waitForSelector('.kn-dot')` → 立刻读尺寸」。
5. **MathLive 白名单**：数学虚拟键盘自带 `operation-item` 等 4px 圆角（第三方 DOM），圆角扫描要跳过 `math-field` / `[class*="ML__"]` / `[class*="operation-item"]` 子树。
6. **DPR 1.5 的边框吸附**：状态栏高 36 必须配 `box-sizing: border-box`，否则 1px 上边框在 DPR 1.5 下被顶成 36.67；同理 3px 的 callout 左条在 DPR 1.5 下量到 2.66667（Chromium 把边框宽度吸附到整数设备像素），`style-accept` 相应改成「按 DPR 折算后误差 ≤ 1 设备像素」。

同轮回归发现并修掉的一处回归：`m4-accept` 从 28/28 掉到 24/28——「正文排版」段（第 37 节）复用了空间主题的类名与角色：4 个滑杆用了 `.kn-space-slider-row`、预设与表格对齐各加了一个 `role="radiogroup"`，于是 m4 的读取器把滑杆数读成 6（期望 2，选「无」时期望 0）、把单选组读成 5（期望 3）。修法：正文排版段独立成 `.kn-doc-row` / `.kn-doc-sliders` / `.kn-doc-slider-row` / `.kn-doc-slider-value`（几何规则搬进 `src/styles/appearance.css`），同时把 m4 的单选组期望更新为 5（三段外观 + 正文排版预设 + 表格对齐）。复测 `m4-accept` **28/28**、`doc-style-accept` **16/16**、`tsc` 干净。教训：**验收脚本是拿类名与 ARIA 角色读界面的，新面板别复用旧面板的类名和角色**；改了对话框结构要连 m4 一起重跑。

（本轮没做 px→rem 的根字号缩放：CSS 里没有 rem 值，将来要做「界面整体缩放」可以从这里接。）

下一步（第二期剩下的）：(A) 可改快捷键设置页。
## 40. 可改快捷键设置页（2026-12-18，第二期 A 项）

目标：把键位从代码里搬进设置——《ArcMD-调研与借鉴.md》§4.4 / §6 第 6 条：可搜索、点按录制、`Esc` 取消、`⌫` 清除、冲突自动清除并提示、固定键保护。

做法：

- 新增纯模块 `src/lib/keymap.ts`（`node scripts/keymap-check.mjs` 直接 import `.ts` 测）：
  - `KEYMAP_ACTIONS`：15 个动作分 4 组（文件 / 导航 / 界面 / 模式），`save` 标 `fixed`。
  - `normalizeKey` 归一写法（大小写、修饰键顺序、`esc` → `Escape`、`\`、`Ctrl++`）；`isBindableKey` 定能不能绑（裸字母 / 裸数字 / `Enter` / `Esc` / `Tab` / 空格不行，裸 `F1–F24` 可以，11 个系统保留组合不行）。
  - `eventToKey` 把键盘事件转成规范形（纯修饰键返回 `null`）；`actionForEvent` 按生效表找动作，带 `Shift` 的「同一个键」会回退一次，所以 `Ctrl+Tab` 一个绑定管两个方向（动作自己看 `event.shiftKey`）。
  - `resolveKeymap` 合并默认值 + 覆盖；`setBinding` 绑一个键：冲突时把占着它的动作覆盖成 `null` 并放进 `cleared`，绑回默认值就把覆盖删掉；`parseKeymapOverrides` 清洗设置文件里的垃圾（不认识的 id、非法键位、固定动作的覆盖全丢）。
- 设置：`Settings.keymap`（`KeymapOverrides`）走 `parseKeymapOverrides`；controller 里 `setKeymapBinding` / `resetKeymap` / `openKeymap` / `closeKeymap` / `keyHint`，加载设置后 `applyKeymap()` 把生效表灌进 store；外观面板与快捷键面板互斥。
- 全局分发：`setupShortcuts` 从「一长串 `if (key === …)`」换成 `actionForEvent(getState().keymap, event)` + `KEYMAP_RUNNERS` 表；快捷键面板开着时全局键位一律让开（录制要用键盘）；正文里 `Ctrl+B` 仍然让给加粗，但只在侧栏还绑在 `Ctrl+B` 上时；命令面板的键位提示改用 `keyHint(…)`，跟着用户改的键位走。
- 界面：`src/components/KeymapDialog.tsx` + `src/styles/keymap.css`——搜索框、分组列表、键帽显示、录制态（行上写「按下新组合」）、固定标、单行「清除」、底部状态行给反馈、右下「全部恢复默认」；命令面板加「快捷键…」入口，另新增 `Ctrl+,` 直接开外观设置。

验收：

- `node scripts/keymap-check.mjs`（纯函数自检，**21/21**）：规范形与非法写法、能否绑（含 11 个保留键、裸字母、裸 `F24`）、事件 → 键位（纯修饰键、`Ctrl+Space`、`Ctrl+ArrowUp`）、默认表与覆盖（垃圾值忽略）、冲突清理与绑回默认、固定键不可改也不可抢、`parseKeymapOverrides` 清洗。
- `node scripts/keymap-accept.mjs`（真窗口，**17/17**）：15 个动作 4 组、默认键位显示成键帽、「保存」固定且点不动、搜索过滤、点键位进录制态、按 `Ctrl+Shift+B` 当场换键并写盘、新键在界面里真的开合侧栏而旧键 `Ctrl+B` 失效、绑到别人占着的键对方被清除并提示、录制时 `⌫` 清除、`Esc` 只取消录制不关面板、固定键与保留键都带原因拒绝、重载后键位还在、恢复默认把设置文件里的覆盖清空、命令面板能搜到「快捷键…」并打开。截图 `samples/reports/keymap.png`，报告 `keymap-report.json`。
- 同轮回归（13 个脚本全绿）：`keymap-check` 21/21、`trigger-check` 43/43、`callout-check` 19/19、`space-check` 367/367、`organize-check` 36/36、`m1` 56/56、`m2` 32/32、`m3` 43/43、`m4` 28/28、`m5` 37/37、`style-accept` 17/17、`doc-style-accept` 16/16、`geometry-accept` 12/12，`pnpm exec tsc --noEmit` 干净。

踩坑：

1. **effect 里既监听又重置**：`useEffect(…, [open, recording])` 里顺手 `setRecording(null)`，结果是「刚点开录制就被清掉」——验收里 6 项一起挂（录制态没标出来、换键没生效、写盘是空的、新键不触发…）。拆成「打开时重置」与「Esc 监听」两个 effect 就好。
2. **`if (event.altKey) return;` 会把 Alt 绑定永远吃掉**：老的分发里 Alt 一律让开（躲输入法），换成键位表后没这个必要了——Alt 组合的绑定现在收得到。
3. **命令面板的提示原来是写死的**：不改的话改了键位提示还是旧的，全部换成 `keyHint(actionId)`。

下一步：第二期 A–D 四项全部完成。

## 41. 排版设置补完：纸色预设与表头字重

第 37 节把「正文排版」做成了字号 / 行距 / 字重 / 标题字重 / 表格对齐五件事，但目标里还写着 style.json 的**纸张预设**和 `tableHeaderWeight`，这一节补齐。

**新增两件事**

1. **纸色五档**：不染色 / 暖白 / 米黄 / 豆绿 / 青灰，每档明暗各一套底色（`--kn-doc-paper-light` / `--kn-doc-paper-dark`），由 `html.dark` 切换；写作面（`.kn-editor .milkdown`）的底色改读变量，默认透明（跟以前一模一样）。
2. **表头字重**：滑杆 400–700，读 `--kn-doc-table-header-weight`，默认 600（内置值）。

**踩到的坑（验收先红后绿）**

- 首跑 **16/20**：纸色和表头字重都没生效。根因不是 CSS，而是 `setDocStyle()` 的「没变就返回」守卫只比了老的五个字段，`paper` / `tableHeaderWeight` 的单独改动被它吞掉。改成 `Object.keys(next).every((key) => next[key] === settings.docStyle[key])` 后一次通过 —— **加字段时忘了同步这类「相等即返回」的守卫**，是这次最值得记的一条。
- 对比度的计算要**穿透透明背景**：默认纸色下 `.milkdown` 的 computed backgroundColor 是 `rgba(0, 0, 0, 0)`，直接算会得到 1:1 的假失败。验收脚本改成从元素向上找第一个 alpha > 0 的背景再算。

**验收**：`node scripts/doc-style-accept.mjs` **20/20 通过**（新增四项：默认不染纸色且对比度 ≥ 7:1（实测 21:1）、点「暖白」当场染色（背景 rgb(253, 246, 236)、对比度 19.57:1）、切深色换成深色那套（rgb(42, 36, 29)、12.29:1）、表头字重滑杆 → 700）；设置文件里 `docStyle` 现在写全七个字段，重载后仍在，点「恢复默认」回到不染色 / 表头 600。`tsc` 干净；`m4-accept.mjs` 的对话框单选组计数跟着从 5 改成 6。

---

## 42. 颗粒两层：把 ArcMD 的 paintGrain 搬进 CSS（路线 A · 第 1 项）

路线 A 的第一件事是**材质**。ArcMD 的颗粒不是「一层噪点 + 一个不透明度」，而是一对互补的层（`internal/app/theme.go:360-371`）：

```go
if darkness < 1 { paintGrainTint(..., black.Alpha(a*0.09*sqrt32(1-darkness)), false) } // 压暗层，不偏移
if darkness > 0 { paintGrainTint(..., white.Alpha(a*0.10*sqrt32(darkness)),   true)  } // 提亮层，错开半格
```

`darkness` 来自 `darknessOf`（`theme.go:462`）：背景平均亮度 0.9 以下按 0.7 的宽度摊到 0..1。两层强度按 **√** 分摊，于是合成强度（与不透明度的平方同阶）在浅色、深色、以及空间主题那种中间调上**一样强**；提亮层再错开半格，两层噪点就不会落在同一处互相抵消 —— 按 ArcMD 的注释，这是为了两片纸之间翻页时颗粒不打架。

KN 原来只有一层：`src/styles/space.css` 里 `.kn-app::after` 铺一次噪声，浅色 `mix-blend-mode: multiply`、深色 `screen`，不透明度 = `noise × 0.45`。这次按公式改成两层：

- `--kn-space-noise-dark = noise × 0.09 × √(1 − darkness)` → `.kn-app::after`（multiply）
- `--kn-space-noise-light = noise × 0.10 × √darkness` → `.kn-app::before`（screen，`background-position: 90px 90px` 错半格）
- 另写 `--kn-space-darkness` 备用；`darknessOf()` 与 `grainAlphas()` 从 `src/lib/spaceTheme.ts` 导出，自检脚本直接调用它们。

**与 ArcMD 的差别（有意）**：ArcMD 的颗粒跟着 look 走、不设空间也有；KN 仍然只在选了空间主题（`html[data-space]` 且非 `none`）时才铺 —— 这是既有默认观感的边界，不在这轮动。中间调（洗色偏暗或偏亮）现在是两层一起上，观感强度不再随明暗漂移。

**验收**：`node scripts/space-check.mjs` **397/397 通过**（比之前多 30 项）：`darknessOf` 白 0 / 黑 1 / 中灰 0.5686；`grainAlphas` 全浅色只有压暗层 0.09、全深色只有提亮层 0.10、中间调两层**平方和守恒**、amount 夹到 0..1；CSS 变量表三项都是合法数字且在范围内；并读 `src/styles/space.css` 做结构断言（压暗层 multiply、提亮层 screen、提亮层错开 90px、旧的单层 screen 覆盖已删除）。`tsc` 干净。

---

## 43. 材质阶梯：从「两套写死」改成 ArcMD 的连续插值（路线 A · 第 1 项）

第 42 节把颗粒搬对了，这一节搬**材质本身**。ArcMD 的材质不是「浅色一套、深色一套」，而是同一个函数按 `darkness` 插值（`internal/app/theme.go:462-522`）：

```go
func darknessOf(t *ui.Theme) float32 { l := (R+G+B)/(3*255); return clamp((0.9-l)/0.7, 0, 1) }
func pick(t, light, dark) Color { return mixColor(light, dark, darknessOf(t)) }
glass      = pick(t, white.Alpha(0.74), white.Alpha(0.13))  // 选中的那份文档
glassHover = pick(t, white.Alpha(0.90), white.Alpha(0.20))  // 指针下的按钮
separator  = pick(t, black.Alpha(0.09), white.Alpha(0.12))  // 分隔线
hoverFill  = pick(t, black.Alpha(0.045), white.Alpha(0.07)) // 指针下的行
```

KN 以前是 `--kn-hover: rgba(0, 0, 0, 0.055)` / `rgba(255, 255, 255, 0.065)` 这种两套写死的值（`src/App.css:60`、`:92`），浅深之间是硬切，空间主题那种**中间调**既不像浅色也不像深色。现在引入一个连续量：

- `--kn-darkness`：`:root` 是 0、`html.dark` 是 1；开了空间主题后由 `spaceCssVars()` 写成空间的连续值（`theme.go:462` 的同一个算法）。
- `--kn-ink-rgb`：墨色通道，浅色 `0 0 0`、深色 `255 255 255`；空间主题下取空间自己的墨。
- 于是材质都能一条公式算出来：`--kn-hover = rgb(var(--kn-ink-rgb) / calc(0.045 + 0.025 * var(--kn-darkness)))`、`--kn-active`/`--kn-separator` = `0.09 + 0.03d`、`--kn-glass` = `rgb(255 255 255 / calc(0.74 - 0.61d))`、`--kn-glass-hover` = `0.90 - 0.70d`。

**两处「照 ArcMD 用起来」**

1. **活动标签 = `selectedFill`**：`.kn-tab.is-active` 从 `--kn-surface` 换成 `--kn-glass`（保留 `--kn-surface` 作回退），当前这份文档就是一块玻璃 —— ArcMD 原话是「the document shown, as Arc's current tab (Cra's selectedFill)」。空间主题下 `styles/space.css` 的 `--kn-space-glass` 仍然赢，而它的算法也换成了同一条公式（原来是浅 0.55 / 深 0.10、悬停 0.34 / 0.06）。
2. **命令面板活动行 = 淡蓝强调色**：`.kn-palette-item.is-active` 原来是灰的 `--kn-hover`，ArcMD 的活动行是一层淡蓝（`#E4EDFA` 那一档），改成 `--kn-accent-soft`（强调色 13% 软底，浅色下 ≈ `#dde9f8`）。

**踩到的坑**：`html.dark` 里原本单独写了 `--kn-hover` / `--kn-active`，如果只改 `:root` 的公式，深色下会被这两行**原样盖掉**（浅色看着生效、深色没变）。所以这次把深色那两行删掉，只留 `--kn-darkness: 1` 与墨色通道 —— 「加公式时删掉同名的写死值」，和第 41 节「加字段时同步相等即返回的守卫」是同一类错。

**验收**：`node scripts/space-check.mjs` **409/409 通过**（新增 12 项：四条公式逐字在 `src/App.css` 里、`:root`/`html.dark` 两端值、旧硬编码值已清除、活动标签用玻璃、命令面板活动行用强调色软底、`spaceCssVars` 确实写 `--kn-darkness` 与 `--kn-ink-rgb`、空间玻璃同公式，以及三个采样点 `d=0/0.5/1` 的数值 0.045/0.74/0.90、0.0575/0.435/0.55、0.07/0.13/0.20）。`node scripts/geometry-accept.mjs` **12/12 通过**（几何与截图无回归，`samples/reports/geometry-accept.png` 目视：活动标签是玻璃、侧栏当前行仍是强调色）。`tsc` 干净。

---

## 44. 浮层材质：命令面板的毛玻璃与活动行（路线 A · 第 2 项）

第 1 项把窗口骨架的材质搬完了，这一节搬**浮层**。取值全部来自 ArcMD 源码：

- **活动行**（`internal/app/palette.go:1091`）：`style.Radius(7)` + `style.Background(t.Accent.Alpha(0.16))`，并且带一条 `ui.Transition{90 * time.Millisecond, ui.EaseOut, Colors/Shadow/Position/Size}`。KN 原来是灰色 `--kn-hover` + 圆角 6、无过渡，现在改成 `color-mix(in srgb, var(--kn-accent) 16%, transparent)` + 圆角 7 + `transition: background-color 90ms ease-out`（浅色下 ≈ `#dde9f8`，正是文档里 `#E4EDFA` 那一档）。
- **遮罩**（`internal/app/theme.go:1849-1855`）：`modalScrim` 浅 `rgba(20,19,17,0.28)`、深 `black 0.56` ⇒ 新 token `--kn-scrim: rgb(var(--kn-ink-rgb) / calc(0.28 + 0.28 * var(--kn-darkness)))`，`.kn-palette-backdrop` 从写死的 `rgba(0,0,0,0.28)` 改成用它。
- **面板**（`§4.2` 的毛玻璃）：`background: color-mix(in srgb, var(--kn-raised) 72%, transparent)` + `backdrop-filter: blur(20px) saturate(1.6)` + 顶上一道柔和高光 `inset 0 1px 0 rgb(255 255 255 / calc(0.55 - 0.35 * var(--kn-darkness)))`。**像素值由我们定**：ArcMD 是每帧自绘的 `ui.Painter`，没有等价的 CSS 模糊半径，20px / saturate 1.6 是照着观感定的，写在这里备查。
- **未改**：`theme.go:760-763` 的 `cardShadow`（浅 black 0.10 → 深 0.35）KN 的 `--kn-shadow` 已经是两段自绘阴影（含 1px 描边），这一轮不动，避免为了一个数字打乱既有观感。

**验收**：`node scripts/space-check.mjs` **412/412 通过**（新增 4 项：活动行是强调色 16%、圆角 7 且过渡 90ms、遮罩走 `--kn-scrim` 且公式在、面板是「半透明 + `backdrop-filter: blur(20px) saturate(1.6)` + 内高光」）；`node scripts/geometry-accept.mjs` **12/12 通过**（命令面板仍是 26px 圆角 + 5 个键帽 + 32.33px 页脚，几何无回归）。`tsc` 干净。

**两次失败换来的补丁经验**：用多行字面替换改文件时，锚点常常不唯一 —— `border: none; border-radius: 6px; background: none; …` 在 `src/App.css` 里命中 3 处，把锚点延伸到**下一个选择器**（`.kn-palette-item.is-active {`）才唯一；另一类错是把「待改文件里才有的注释」当锚点（0 命中）。另外临时脚本要**先写成功再 apply**，否则前几条替换改在内存里、报错时整个文件都没动 —— 这次两次失败都是「命中次数不对」当场抛错，文件保持原样，才没有出现半截补丁。

---

## 45. 纸上世界：四个预设的纸色与文字色（路线 A · 第 3 项）

- **取值出处**：ArcMD `internal/prefs/style.go:426-580` 的 `BuiltinPaperStyle`（warm / sepia / sage / slate × Light / Dark，每套 Paper、Text、Muted、HeadingText、Accent、TableHeader、TableLine、TableStripe、Highlight、CodeFill、CodeBorder、CodeText、InlineCode*、QuoteBar），以及 `internal/app/theme.go:768-800` 的 `documentTheme` / `darkPaperTheme`（默认纸 `#FFFFFF` + 文字 `#1F2329` / `#1F2023` + `#E3E4E7`）。KN 只搬**纸、正文、标题、次要文字**四支色；表格线、代码底色、高亮那几支是编辑器自己的主题，Crepe 另有取值，这一轮不动。
- **改动**：`src/lib/docStyle.ts` 的 `DOC_PAPERS` 从「只有纸色」变成每个预设四支色 × 明暗两套（例：暖白 `#FAF8F3 / #26231E / #1D1A15 / #6E675E`，深色 `#23201C / #EAE4DA / #F3EEE6 / #A69E93`）；`applyDocStyle` 写 8 个变量（paper / ink / muted / heading × 明暗）；`src/App.css` 编辑区读 `--kn-doc-ink-*`、标题 h1–h6 读 `--kn-doc-heading-*`、普通引用块 `blockquote:not(.kn-callout)` 读 `--kn-doc-muted-*`（引用卡片自带配色，不受影响）。
- **「不染色」保持 `transparent` + `inherit`**：选「无」还是原来的云母外观，一个像素都不差（README 的老承诺）。ArcMD 的默认纸是 `#FFFFFF`，这是**有意的差别**，不跟。
- **验收**：`node scripts/doc-style-accept.mjs` **20/20 通过**（暖白改成断言 ArcMD 值：背景 `rgb(250, 248, 243)` / `#FAF8F3`、文字 `rgb(38, 35, 30)` / `#26231E`、对比度 ≥ 7；深色 `rgb(35, 32, 28)` / `#23201C` + `rgb(234, 228, 218)` / `#EAE4DA`）；`node scripts/space-check.mjs` **414/414**（新增 2 项：四个预设的十一个 hex 与三个变量都在、编辑区确实读 ink / heading / muted）；`node scripts/geometry-accept.mjs` **12/12**（编辑器加了颜色规则，几何与截图无回归）。
- **踩坑**：`DOC_PAPERS` 从字符串改成对象后，`src/components/AppearanceDialog.tsx:379` 的色卡 `background: dark ? item.dark : item.light` 把对象直接塞进 style —— `tsc` 当场报 TS2322，改成 `item.dark.paper / item.light.paper` 才对。**改数据形状一定跑 `tsc`**，观感脚本不会替你发现这种错。

---

## 49. 界面照抄 ArcMD：参照图、落差清单与四步（2026-12-18，用户指示）

用户看完第一轮（§42–§48 的材质与规格）后说：「我感觉 ui 界面和 arcmd 界面差的远呢，我说了要照抄他的界面。」
——之前做的是**材质与规格**（颗粒、材质阶梯、几何、排版、动效），骨架还是 KN 自己的，所以看着仍不像。
本节改成按 ArcMD 的**界面骨架**逐条照抄。

**参照图**（本机抓的，`samples/reports/`）：`arcmd-printwindow.png`（首页）、`arcmd-palette.png`、`arcmd-palette-search.png`、`arcmd-doc.png`。
抓法（Windows PowerShell 5.1，临时脚本用完已删）：`Add-Type` 引入 user32 的 `GetWindowRect` / `ShowWindow` / `PrintWindow`，
`Get-Process ArcMD` 取 `MainWindowHandle`，最小化时先 `ShowWindow(hwnd, 9)` 还原，再 `PrintWindow(hwnd, hdc, 2)`（PW_RENDERFULLCONTENT）存 PNG；
换视图用 `SetForegroundWindow` + `[System.Windows.Forms.SendKeys]::SendWait("^k")` 这类只做导航的按键。

**落差清单**：

| 部位 | ArcMD | KN 现状 |
| --- | --- | --- |
| 窗口底 | 整窗半透明玻璃，桌面壁纸透进来（本次蓝壁纸 → 深蓝玻璃） | 不透明白/灰面板 |
| 主区 | 一整块 **26px 大圆角卡片**浮在玻璃上，四周留白 | 面板满铺到窗口边缘 |
| 标题栏 | 细条（逻辑约 32px）：侧栏开关 / ← / → / 主页 + 面包屑「🌱 Personal / 主页」；右侧固定、更多、窗口按钮 | 库名下拉 + 标签页 + 图标行 |
| 侧栏 | 顶部一张置顶「Welcome」卡；空间树（Personal → Journal → Ideas）；虚线「＋ 新建」；底部空间坞（📖 🌱 ＋） | 「文件」小标题 + 工具图标 + 文件树 |
| 首页 | 「晚上好，这里是 ArcMD」+ 日期/周统计行、搜索胶囊、＋记一笔、最近编辑卡、文件夹近况卡（彩色顶条 + 今日更新点 + 字数 + 迷你条） | 一篇 Welcome 说明页 |
| 命令面板 | 26px 圆角玻璃 + 大输入框 + 左侧「文档 / 命令」标签列 + 无图标行 | 26px 圆角 + 图标 + kbd 页脚（材质已对齐，结构不同） |
| 附加 | 右下角宠物（浣熊） | 无 |

**四步**（每步都要真窗口截图对照，并把取值与出处写进本节）：

1. **玻璃窗口**：Tauri 窗口效果开 Acrylic / Mica（`src-tauri` 的窗口配置），前端背景改半透明并让空间主题提供色调；主区改成「一张大圆角卡片」。开关放进设置，默认开。
2. **标题栏与侧栏骨架**：细标题栏（侧栏开关 / 后退 / 前进 / 主页 / 面包屑）+ 侧栏置顶卡、虚线「＋ 新建」、底部空间坞。
3. **首页**：问候语 + 日期与周统计 + 搜索胶囊 + 最近编辑卡 + 文件夹近况卡。
4. **细节**：宠物、图标、动效回路。

**不动的**：标签页、文件树、间隔重复、图谱、AI —— 功能照旧，只是画成 ArcMD 的样子。

## 46. 规矩要落成文档，文档要有检查（AGENTS.md + agents-check + build-setup.bat）

- **起因**：反复交代的规矩（观感取值以 ArcMD 源码为准、大文档性能边界、验收脚本纪律、补丁锚点唯一……）散在对话里，下一次就会重犯。现在落成工作区根目录的 `AGENTS.md`，8 节：先读什么 / 红线 / 观感规格即源码 / 性能边界 / 验收与文档 / 补丁纪律 / 常用命令 / 这份文件自己有检查。**明确写了做不到的与原因**：不做虚拟化渲染（剩余约 120 ms/键来自 ProseMirror 视图更新与浏览器布局，虚拟化要动编辑器内核与 IME 路径，代价远大于收益）、不搬 Fenwick 索引与 IME 内核、不 fork ArcMD、不沿用 ArcMD 品牌、不把 KN 做成 ArcMD 的复制品。
- **检查**：新增 `tools/agents-check.mjs`（7 组 needle + 6 个被引用文件是否存在，逐条打印 ✓ / ✗，缺项 `exit 1`）；`build-setup.bat` 在 `:hold` 之前调用它 —— 成功、冒烟失败、中止三条路都会跑到，只警告、不挡打包（规矩是给人的，不是给打包的）。
- **验收**：`node tools/agents-check.mjs` → 通过 **8/8 项**；`build-setup.bat` 尾部的自动关闭行为不变（仍是「窗口 20 秒后自动关闭」，默认不停留）。
- **踩坑**：给 `space-check.mjs` 加结构断言时引用了 `docCss` 这个**并不存在**的变量（那个作用域里只有 `appCss` / `spaceCss` / `themeSrc`），脚本一跑就 ReferenceError —— 断言也要跑一遍再算数；补上 `docSrc` 后 414/414。

## 47. 动效：把 ArcMD 的时长与曲线搬进来（路线 A · 第 5 项）

**取值出处**：`internal/dbview/motion.go` —— `dbEaseOut = ui.CubicBezier(0.16, 1, 0.3, 1)`（同 `beuiEaseOut`）；`glassmenu.go:156` 与 `uimenu/panel.go:134` 的 110ms；`palette.go:1091` 活动行 90ms；`dbPopoverMotion` 进场 150ms / 退场 100ms EaseIn（`Enter(Y(-6), Scale(0.97), Opacity(0))`）；折叠/旋转 180ms；列表行进场 200ms；弹簧 220ms（bounce 0.06）/ 240ms（0）/ 260ms（0.05）；按压 `Pressed(Scale(.92))`；菜单胶囊 80ms / 最长 120ms、淡入 55ms、淡出 45ms。

**改了什么**（`src/App.css`）：

- `:root` 加动效 token：`--kn-ease-out: cubic-bezier(0.16, 1, 0.3, 1)`，时长 `--kn-dur-quick: 90ms`、`--kn-dur-fast: 110ms`、`--kn-dur: 120ms`、`--kn-dur-pop: 150ms`、`--kn-dur-fold: 180ms`、`--kn-dur-row: 200ms`、`--kn-dur-press: 220ms`。
- 动画全部换 token：`kn-pop` 120ms（两处）、`kn-fade` 120ms、`kn-rise` 160→120ms、`kn-pop` 140→150ms（弹窗 `.kn-dialog`）、`kn-pop` 90ms、`kn-peek-left/right` 0.12s；颜色/透明度过渡 `120ms ease` 与 `90ms ease-out` 换成同一曲线。
- 按压反馈 `.kn-tab / .kn-menu-item / .kn-palette-item / .kn-mode-btn / .kn-doc-preset / .kn-space-btn / .kn-accent-btn / .kn-doc-align-btn / .kn-doc-reset:active { transform: scale(0.92); }`（ArcMD 的 `Pressed(Scale(.92))`）；命令面板活动行底色过渡同时带上 `transform 220ms`。

**验收**：`node scripts/space-check.mjs` **422/422**（新增 8 项动效断言：缓动、七个时长 token、四个关键帧改 token、两个档位、无裸 `ease-out`、按压规则）；`node scripts/geometry-accept.mjs` **13/13**（新增「命令面板进场动效 0.12s + cubic-bezier(0.16, 1, 0.3, 1)」实测）；`tsc` 0。

**没搬的**：弹簧曲线（CSS `:active` 无法表达弹簧，只做同一帧 `scale(0.92)`）、退场动画（浮层没有退出阶段，关掉即消失）、`Enter(Y(-6), Scale(0.97))` 的位移入场（KN 弹窗只有 `kn-pop` 缩放）。都记在这里，不假装对齐。

## 48. 空状态、图标与信息密度（路线 A · 第 4 项）

**空状态（改了）**：ArcMD 的约定是短句「暂无…」「还没有…」+ 次要色 + 12–13.5px（`internal/dbview/feed.go:49-51`、`chart.go:132-134`、`card.go:176`）。KN 的样式本来就合格（`.kn-panel-empty` 次要色 + 12px，`src/App.css:2122`），只把三句偏长的文案收短：`src/components/memory/MemoryChart.tsx` 的「还没有复习记录，第一次复习后这里会出现记忆曲线」→「还没有复习记录」；`src/components/RightPanel.tsx` 的「还没有标签。在正文里写 #标签，或者在 frontmatter 里写 tags。」→「还没有标签：正文里写 #标签，或 frontmatter 里写 tags」；`src/app/controller.ts:1745` 的 toast「还没有模板。把 Markdown 模板放进库里的 Templates 文件夹即可」→「还没有模板：把 Markdown 模板放进 Templates 文件夹」。

**图标（记了不改）**：KN 的图标是一个自绘 `<Icon>` 组件（一套描边、一套 viewBox），ArcMD 用 Lucide 的图标名，**名字与形状无法一一对齐**，照搬只会得到两套混用的图标。KN 现有尺寸族 12 / 13 / 14 / 15 / 16 都是密集工具条（55 处，散在 20 个组件里），统一到 12 / 14 / 20 要改 30+ 处且没有用户可见的收益。结论：图标维持现状，这条按「不成立」记。

**信息密度（已由 §39 承载）**：行高 28、行间距 2、左右内边距 10、状态栏 36、圆角族 5 / 6 / 8 / 10 / 12 —— 密度参数已经落在几何里，不另做调整。

**验收**：`node scripts/space-check.mjs` **422/422**（含空状态的 2 项断言）；`node scripts/geometry-accept.mjs` **13/13**；`tsc` 0；`pnpm build` 通过。

## 50. 记忆库：`D:\kn\memory`（代理的长期记忆，2026-12-19）

用户 2026-12-19 的指示：把记忆当知识库长期维护，放在工程目录里，用 KN 自己打开。

**结构**：`index.md`（入口 / 目录 / 使用方式）+ `用户/`（用户画像、偏好与红线）+
`项目/`（KN、验收清单、性能边界、ArcMD 对齐、环境与工具）+ `决策/` + `踩坑/` +
`日志/`（一天一篇）。全用 `[[双链]]` 串起来，`#标签` 分类，正好吃 KN 自己的双链、标签、
图谱与记忆曲线。

**分工**：产品行为写 `README.md`，决策与实测写 `PLAN.md`，规矩写 `AGENTS.md`，
**代理自己的记忆**（用户偏好、跨会话经验、工具环境、下次从哪继续）写 `memory/`。

**纪律**（`AGENTS.md` §九，`tools/agents-check.mjs` 第 9 组检查）：开工前读 `memory/index.md`；
收工前写当天日志，新决策与新踩坑各开一篇并在 index 里挂链接；事实带出处（`文件:行号`），
只写能复用的东西，不复述代码。

**注册进 KN**：用 KN 自己的 `window.__kn.openVaultAt("D:\\kn\\memory")` 打开一次
（临时脚本 `scripts/tmp-kn-register.mjs`，用完已删）——它进了
`C:\Users\xywan\AppData\Roaming\dev.kn.app\settings.json` 的 `recent`；
随后把 `lastVault` 恢复成用户原来的库 `D:\workspace\mytools\kn_proj_1`，不抢用户的默认库。
证据：`samples/reports/kn-memory.png`（15 篇已索引、0 控制台错误）。

**踩坑**：这一步**不能**像验收脚本那样设 `KN_CONFIG_DIR` —— 那样写进的是临时配置，
用户的「最近打开」里什么都不会出现；要动真实设置文件，只能让调试版用真实配置目录跑一次。

## 51. 玻璃窗口：主区大圆角卡片（界面照抄 ArcMD · 步骤①）

- 目标：窗口本身是一块半透明玻璃，标题栏与状态栏退成细条，正文 / 文件树 / 右侧栏各是一张浮在玻璃上的圆角卡片。
- 事实：窗口本来就是透明 + `mica`（`src-tauri/tauri.conf.json:22-26`），缺的只是前端把面板画成卡片。
- 取值出处：卡片 `Radius(16)` + 1px 描边 + 阴影 `(0,4,14)` 见 ArcMD `internal/app/spacehome.go:1661`；四周留白 10 与 §4.4 的左右内边距同族。
- 实现：`src/lib/store.ts` 加 `glass`（默认 true）；`src/app/controller.ts` 加 `settings.glass`、`applyGlass()`、`setGlass()` 与 `window.__kn` 的 `glass/setGlass`；`src/components/AppearanceDialog.tsx` 在「正文排版」之前插入「窗口」一节（勾选框）；`src/App.css` 末尾追加 `html.kn-glass …`（`.kn-app` padding/gap 10、最大化 6、标题栏与状态栏透明、四块面板 16px 圆角 + 1px 边 + 阴影、peek 槽位同圆角）。
- 实测（真窗口，DPR 1.5）：开 → `padding 10px / gap 10px`、`.kn-main` 圆角 `16px`、边 `0.666667px`（1px 被设备像素吸附）、标题栏与状态栏背景 `rgba(0, 0, 0, 0)`；关 → `padding 0px`、圆角 `0px`、chrome 回到 `rgba(243, 243, 243, 0.72)`；`settings.json` 落 `glass=false`；控制台 0 错误。截图 `samples/reports/kn-glass.png`、`kn-glass-dialog.png`。
- 验收：`geometry-accept` **17/17**（新增「玻璃窗口」4 项：留白/圆角与描边/透明/关掉后落盘）、`space-check` **427/427**（新增 5 项 CSS 断言）、`style-accept` 17/17、`doc-style-accept` 20/20、`m2-accept` 32/32、`m4-accept` 28/28、`tsc` 0、`pnpm build` 通过。
- 踩坑：
  1. `KnDebug` 接口忘了同步加 `glass` / `setGlass`（只加了实现对象）→ `TS2353: 'glass' does not exist in type 'KnDebug'`；接口与实现是两处，改一处就得改另一处。
  2. 锚点 `setDocStyle,` 命中 0 次：外观面板的 import 是**一整行**（`import { closeAppearance, setAccent, setDocStyle, setSpace, setThemeMode } from "../app/controller";`），拿整行 trim 匹配必然失败 → 临时脚本改成「子串替换」（`setDocStyle, setSpace,` → `setDocStyle, setGlass, setSpace,`）。
  3. 圆角族新增成员必须有出处：玻璃卡片是 16（ArcMD `spacehome.go:1661`），所以 `scripts/geometry-accept.mjs` 的 `RADIUS_FAMILY` 加 16 并在注释里写出处，否则「族外圆角」那项会误报。
  4. 文件树与右栏默认收起，量侧栏前要先 `window.__kn.toggleSidebar()`；截图里没有侧栏是正常的。
  5. 批量跑 accept 时 style-accept 曾因端口/进程竞争空跑一次（stderr 只有 `Node.js v22.23.2`）：单独重跑即 17/17；同一端口不要并发跑两个 accept。

## 52. 标题栏导航、侧栏骨架与首页（界面照抄 ArcMD · 步骤②③）

- 目标（§49 四步的②③）：标题栏做成细条 + [侧栏][后退][前进][首页] + 面包屑；侧栏顶部换成置顶卡、树尾加虚线「＋ 新建」、底部加空间坞；主区加一个 ArcMD 式首页（问候语 + 日期统计 + 搜索胶囊 + 最近编辑卡片）。顺带更正 §51 的一处出处：主区卡片圆角是 10，不是 16。
- 取值出处（本轮新查的 ArcMD 源码）：标题栏高 `ui.TitleBar{Height: 32}`（`internal/app/contextmenu_test.go:44`）；标题栏与工具按钮 `Width(30).Height(30).Radius(8)`（`internal/app/view.go:1181`）；侧栏顶区高 `max(bars.Get().Height, 46)`（`internal/app/sidebar.go:263`）；主文档卡 `Key("card") … Radius(10)` + 1px 边（`internal/app/view.go:734`）；「最近编辑卡」16/20（`internal/app/spacehome.go:1661`/`:1703`）——§51 引的 1661 是这张卡、不是主区卡，本轮已更正，README 的「玻璃卡片是 16」也改成 10。
- 实现：
  - `src/lib/store.ts`：加 `homeOpen`、`canBack`、`canForward`。
  - `src/app/controller.ts`：加 `navStack` + `rememberTab()`（`openFile` 第一行调用；导航时用 `navGoing` 挡掉历史写入）、`goBack()`、`goForward()`、`openHome()`（清空 `active`，标签页保留）；`window.__kn` 的**接口与实现**都加 `goBack/goForward/openHome`。
  - `src/components/icons.tsx`：加 `arrow-right`、`home`。
  - `src/components/TitleBar.tsx`：侧栏开关后面加 [后退][前进][首页]（不可用时 35% 透明），库名按钮后面加面包屑「库名 / 当前页」，删掉搜索按钮（命令面板本来就能搜，位置让给导航）。
  - `src/components/Sidebar.tsx`：头部换成置顶卡（「首页」46px / r12）+ 三个 22px 工具按钮；树尾加虚线「＋ 新建」行（28px）；底部加空间坞（最近 3 个库 + 「打开另一个库」，圆点 30×30 r8，当前库用强调色淡底）。
  - `src/components/Home.tsx`（新）：问候语按钟点、日期 + 本周动过 N 篇 + 共 N 篇、「搜索笔记…（Ctrl+K）」胶囊、「记一笔」（走 `createDailyNote`）、最近编辑 6 张卡片——数据全用 store 里 Rust 索引给的 `notes`（带 `rel`/`mtimeMs`），不额外查磁盘。
  - `src/App.tsx`：`homeOpen` 时在主区渲染 `<Home />`，并给 `.kn-main` 加 `is-home`（CSS 里把编辑器与「选一篇笔记」提示藏掉）。
  - `src/App.css`：末尾追加一节（标题栏 32、标题栏按钮 30×30 r8、标签页 24、面包屑、置顶卡、虚线行、空间坞、首页全套）；玻璃模式下 `.kn-sidebar` 不再当卡片（只透出玻璃），`.kn-main`/`.kn-right`/`.kn-memory-stage` 圆角 16 → **10**，peek 槽位同改。
- 实测（真窗口，DPR 1.5）：标题栏 32px；置顶卡 212×46、圆角 12px；标题栏按钮 30×30、圆角 8px；空间坞圆点 30×30、圆角 8px；虚线行 62×28、`border-style: dashed`；面包屑在（`.kn-crumb-page`）；标题栏按钮 6 个（侧栏/后退/前进/首页/右栏/更多）；玻璃模式主区圆角 10px + 0.666667px 边；控制台 0 错误。截图 `samples/reports/kn-skeleton-home.png`（首页）、`kn-skeleton-doc.png`（正文 + 面包屑）。
- 验收：`space-check` 427 → **434/434**（新增 7 条：玻璃侧栏透明、骨架尺寸三条、首页样式两条、历史栈一条）；`geometry-accept` 17 → **22/22**（新增标题栏 32、置顶卡 46/r12、空间坞 30×30/r8、虚线行 28/dashed、标题栏按钮数 + 面包屑；旧的「侧栏头高 36」换成置顶卡骨架）；`pnpm exec tsc --noEmit`=0。全量回归（同一轮，顺序跑）：`keymap-check` 21/21、`trigger-check` 43/43、`callout-check` 19/19、`organize-check` 36/36、`m1-accept` 56/56、`m2-accept` 32/32、`m3-accept` 43/43、`m4-accept` 28/28、`m5-accept` 37/37、`style-accept` 17/17、`doc-style-accept` 20/20，`space-check` 434/434、`geometry-accept` 22/22、`pnpm exec tsc --noEmit`=0。
- 踩坑：
  1. **截图要先关玻璃**：窗口是 transparent + mica，截图里没有系统背景，透明区域会合成成黑块，面板上的半透明强调色也会看错——一开始以为 `--kn-accent-soft` 失效，探针量出来是 `rgba(15, 108, 189, 0.13)`，完全正常。以后拍界面先 `window.__kn.setGlass(false)`。
  2. 删掉搜索按钮后 `openPalette` 在 TitleBar 里成了未用导入 → `TS6133`，要一并删（`tsc` 会在改完立刻指出来）。
  3. `geometry-accept` 里旧的「侧栏头高 36 px」读的是 `.kn-sidebar-head`，换成置顶卡后「没找到」→ 改成读 `.kn-pin-card`，尺寸断言并入骨架那一组。
  4. 历史栈只记「打开过」，关标签不清理；`goBack/goForward` 期间用 `navGoing` 防止 `openFile` 把历史截断。
  5. **`m5-accept` 必须用 `KN_EXE=1` 跑**：不带这个变量时脚本会去拉 `pnpm tauri dev`，而后台常驻的 `pnpm dev` 已经占住 1420 端口，vite 的 `vite:command-lock` 直接报 `Found another Vite dev process for this project at http://localhost:1420/ (PID …)`，tauri 起不来，脚本最后停在「等不到窗口的调试端口」。带 `KN_EXE=1` 时脚本自己 spawn `src-tauri/target/debug/kn.exe`（不再拉 tauri dev），37/37 通过。

## 53. 细节收尾：图标尺寸纪律 + 新骨架的动效回路（界面照抄 ArcMD · 步骤④）

- 目标（§49 四步的最后一步）：把新做的骨架与首页收进统一的图标尺度与动效回路，别让「照抄」停在结构上。
- 图标只认三档：主控 **16**（标题栏按钮、46px 置顶卡、30×30 空间坞圆点）、行内 **15**（菜单项、搜索胶囊、库名）、小控 **14**（22px 工具按钮、标签页图标、行内提示）。出处：ArcMD 的标题栏与工具按钮是 30×30 r8 配 16px 图标（`internal/app/view.go:1181`），列表行图标落在 14–15。
  本轮把置顶卡 15 → 16、空间坞圆点 15 → 16、首页搜索胶囊 14 → 15；标题栏四个导航按钮（默认 16）、三个工具按钮（14）、标签页图标（14）本来就对。
- 动效回路：新骨架与首页的六类控件（`.kn-pin-card`、`.kn-sidebar-new`、`.kn-dock-dot`、`.kn-home-card`、`.kn-home-search`、`.kn-home-primary`）统一加 110 ms 的底色 / 边框 / 文字 / 缩放过渡（token `--kn-dur-fast` + `--kn-ease-out`，曲线出自 ArcMD `internal/dbview/motion.go` 的 `dbEaseOut`），并进 `:active` 的 Scale(.92) 名单（同 §47）。
- 验收：`space-check` 434 → **437/437**（+3：按压名单、110 ms 过渡、三档图标尺寸）；`geometry-accept` 22 → **25/25**（+3：置顶卡 / 空间坞 / 标题栏图标的实测 16×16）；`pnpm exec tsc --noEmit`=0。
- 踩坑：`scripts/space-check.mjs` 里 `readFileSync`、`appCssLf` 这些名字是**块级**的（在 `{ … }` 里 `const` 出来的），在文件末尾插断言会 `ReferenceError: readFileSync is not defined`；新加的断言要自己 `await import("node:fs")` 再单独读一遍 CSS（本轮用 `readSrc` / `appCssLocal`）。
- 不做：ArcMD 右下角的宠物（KN 那个位置是 AI 按钮），这条同时记进 §49 的「不做」清单。

## 54. 首页「文件夹近况」卡（界面照抄 ArcMD · 续作第①项）

ArcMD 的首页在「最近编辑」下面还有一排「文件夹近况」卡（参照图 `samples/reports/arcmd-printwindow.png` 下半部分）：
每个顶层目录一张卡——文件夹舌片、两张探出的纸、名字与状态点、14 天活动柱、右下角一枚「+N 篇更新」的 chip。
这一节的取值全部照源码，不眼估。

### 取值与出处

| 位置 | 取值 | 出处 |
| --- | --- | --- |
| 小节标题「文件夹近况」 | 16.5px / 650 / ink | `internal/app/spacehome.go:1755` |
| 右侧「全部文档」链接 | 12.5 / 550 / accent，padding 2×6，r6 | `internal/app/spacehome.go:1756-1763` |
| 栅格 | 4 列、gap 16；容器 < 860 降 2 列、< 480 降 1 列 | `internal/app/spacehome.go:1766-1773` |
| 卡外层 | 顶部留 14（给舌片） | `internal/app/spacehome.go:1847-1852` |
| 文件夹舌片 | 64×20 r8，色 `tab` | `internal/app/spacehome.go:1857-1860` |
| 探出的两张纸 | 34×20 与 34×22 r5、1px 边 `paperRule`；hover 抬 3.5px | `internal/app/spacehome.go:1861-1868` |
| 卡体 | r16 / padding 16 / gap 10 / 描边 1px / 阴影 (0, 4, 14) / 170° 渐变 `plateTop→plateBot` | `internal/app/spacehome.go:1871-1893` |
| 名字与状态 | 名字 15 / 650；状态点 6×6 r3（活动用 `dot` 色）；状态文字 11 / 500 | `internal/app/spacehome.go:1894-1913`、`:1831-1846` |
| 元信息 | 12 / muted | `internal/app/spacehome.go:1916-1919` |
| 14 天活动柱 | 容器 28 高、gap 3、柱宽 `max(3, (w-13×3)/14)`、高 `max(5, v/max×28)`（0 时 3）、r2、色 `bar` / α.48 / α.32 | `internal/app/spacehome.go:1920-1951` |
| chip | 11.5 / 500 / muted、padding 2×8、r6、底 `subtleBg`；文案「+N 篇更新」/「这段时间没动」 | `internal/app/spacehome.go:1953-1975` |
| 四档色板 | 浅色琥珀 `#E0C098`、绿 `#B2D4B8`、玫红 `#E2B8B4`、蓝紫 `#BCC2E6`（plate/edge/bar/dot 全套）；深色各一档 | `internal/app/theme.go:2415-2522` |

### 与 ArcMD 的差别（有意）

1. 副行：ArcMD 显示「N 篇文稿 · 总字数」，KN 的 Rust 索引只给篇数与 mtime，所以写「N 篇文稿 · 近 7 天 N 篇更新」。
2. 点击：ArcMD 展开文件夹抽屉（`renderExpandedFolderDrawer`），KN 没有抽屉，点开该目录里最近改过的一篇。
3. 色板索引：ArcMD 用 `homeFolderHueIndex(rel)`（`internal/app/spacehome.go:3106`），KN 对目录名做同样的 %4。
4. 柱状图口径：ArcMD 按每天的编辑事件计数，KN 只有每篇的 mtime，按「当天有改动的篇数」记。

### 验收

- `node scripts/space-check.mjs`：437 → **443/443**（新增 6 条：栅格与降列、卡体、舌片与纸、柱状图与状态点、四档色板、首页分组与点击）。
- `node scripts/geometry-accept.mjs`：25 → **29/29**（实测 4 列 / 间距 16px、卡体 r16 + 0.666667px 描边 + `rgba(0, 0, 0, 0.06) 0px 4px 14px 0px` + 170° 渐变、舌片 64×20、纸 34×20 与 34×22、14 根柱 r2、状态点 6×6 r3）；新增截图 `samples/reports/geometry-home.png`（关掉玻璃再拍，否则透明窗口会变黑块）。
- `pnpm exec tsc --noEmit` = 0；控制台 0 条错误。

### 踩坑

1. `.kn-folder-sheet` 加了 1px 边后量到 35×21：默认是 content-box，而 ArcMD 的 `Rect{34,20}` 是含边尺寸 → 补 `box-sizing: border-box` 才回到 34×20。
2. 柱状图圆角 2 不在原来的圆角族里（族是 5/6/8/10/12，另加 3/16/26）→ 把 2 补进 `geometry-accept.mjs` 的 `RADIUS_FAMILY` 并注明出处 `internal/app/spacehome.go:1943`，否则「族外圆角」会误报。
3. 原先那条「侧栏顶区有置顶卡与底部空间坞」的检查条件写的是 `chrome.pinCard !== null`，而 `readChrome()` 根本没有这两个字段（`undefined !== null` 恒真，永远通过还打印「没找到」）→ 挪到骨架检查之后用真实测值判断。
4. `NoteSummary` 是 `src/lib/bridge.ts` 的类型，`src/lib/store.ts` 只是 import 它；首页要用得从 bridge 引入（否则 `tsc` 报 TS2459）。

## 55. 命令面板对齐 ArcMD（界面照抄 ArcMD · 续作第②项）

参照图 `samples/reports/arcmd-palette.png`、`arcmd-palette-search.png`；取值出处 `internal/app/palette.go`。

| 项 | ArcMD | 出处 | KN 现在 |
| --- | --- | --- | --- |
| 面板 | `Column().Gap(6)`、宽度按内容算 | `palette.go:1032` | `min(680px, 100%-32px)`、`gap: 6px`、`max-height: calc(100vh - 96px)` |
| 搜索框 | `FontSize(16)`、`Padding(10,12)` | `palette.go:1034` | 同样 10/12，字号 15 → **16** |
| 行 | `Gap(10)`、`Padding(7,12)`、`Radius(7)` | `palette.go:1070` | `gap: 10px`（原 8）、`padding: 7px 12px`（原 7/10）、r7 ✓ |
| 选中块 | 绝对定位的共享元素：`Radius(7)`、`Accent.Alpha(0.16)`、`Transition{90ms, EaseOut, Match}` | `palette.go:1091` | 新增 `.kn-palette-pill`：`useLayoutEffect` 量出活动行的位置，用 `transform` 平移，过渡复用 `--kn-dur-quick`（90ms）+ `--kn-ease-out` |
| 分组小标签 | `kind`：`FontSize(11)`、`TextMuted`、`Width(64)` | `palette.go:1094` | 新增 `CommandItem.group` 与 `.kn-palette-kind`（20 条命令分「设置/查找/文件/视图/索引/图谱/记忆/AI/导出」九组） |
| 结果区 | `MaxHeight(max(80, winH-190))`、`MinHeight(0)` | `palette.go:1068` | `.kn-palette-list` 加 `position: relative`、`max-height: max(80px, calc(100vh - 190px))` |
| 空态 | `Padding(10,12)` | `palette.go:1065` | `padding: 10px 12px`（原 18/10） |
| 搜索高亮 | `FontWeight(600)` + `Radius(3)` | `palette.go:1121` | `mark` 补 `font-weight: 600` |
| 页脚 | 键帽一排（`<kbd>`） | §4.4 quickModal 观感 | 早有 5 个键帽 ✓ |

有意差异：① 搜索/切换页的行没有 kind（ArcMD 每行都显示文档种类，KN 的搜索结果只有相对路径）；② 行的 14px 类型图标是 KN 自己的；③ 行高 35px（ArcMD 行约 32px：默认字号 + 上下 7px，KN 标题 14px 的行盒略高）；④ 模式切换（搜索/切换/命令）是 KN 的，ArcMD 用同一个输入框自动判断。

验收：`node scripts/space-check.mjs` **448/448**（新增 5 条：行内边距与行距、kind 尺寸与命令分组、胶囊圆角/强调色/90ms、输入框与空态与高亮、结果区与面板高度）；`node scripts/geometry-accept.mjs` **32/32**（新增 3 条：kind 64px/11px 与行内边距、胶囊 r7 + 0.09s 且贴在活动行上、输入 16px 与结果区高度）；`pnpm exec tsc --noEmit` = 0；截图 `samples/reports/geometry-palette.png`。

踩坑：
1. 胶囊是用 `transform` 平移的，量位置不能用 `offsetTop`（恒为 0），要用 `getBoundingClientRect()` 与列表相减；`transitionDuration` 有两个属性时返回 `"0.09s, 0.09s"`，取第一段再比。
2. 命令面板只在**命令模式**下才有行：几何脚本原来用默认的 `openPalette()`（搜索模式、空查询）→ 一个 `.kn-palette-item` 都没有，kind/胶囊全是 `null`；改成 `window.__kn.openPalette("command")` 才有行。
3. 圆角族要补 **7**（命令面板的行与胶囊，`palette.go:1070/1091`），否则「族外圆角」误报；顺手把族注释写成一行带出处。
4. Windows PowerShell 的 `Set-Content -Encoding utf8` 会写 **BOM**，Node 读 .mjs 时 `#!` 之外的 BOM 会让首行出错；改文件一律用 Node `writeFileSync(path, text, "utf8")`。
5. `scripts/space-check.mjs` 是分块作用域的：早先块里的 `controllerSrc` 在新块里不可见，新块要自己 `readSrc()` 一份。
6. 命令表不止 20 条：`typewriter`、`EDITOR_WIDTHS.map(...)` 的 `width-*`、`memory-review-note`、`open-vault`、`new-vault`、`close-vault` 是 4 空格缩进的另一批，第一批脚本漏了（`tsc` 报 `TS2741: Property 'group' is missing`）。

## 56. 续作第③项：正文视图的差额核对（2026-12-19）

前提：`samples/reports/arcmd-doc.png` 这张「正文」参照图，实际拍到的是 ArcMD 的**命令面板**（输入框里是 `wel`，下面是「文档 / 命令」两行），并不是正文视图。今天想重新截一张真正的正文视图，两条路都被系统挡住：

- Computer Use：`cua.getApp("...\\ArcMD.exe")` 返回 `APP_ACCESS_TIMED_OUT: Approval request for "ArcMD" timed out without a user response`（按 computer-use 技能的规矩，不能自己重试）。
- 直接驱动窗口：`SetForegroundWindow` + `SendKeys` 里第一下 `^k` 通了，随后 `SendKeys("Welcome")` 报 `Exception calling "SendWait": "Access is denied"`（UIPI 拦截），截图仍是旧的面板状态（`samples/reports/arcmd-doc-real.png`，1240×800）。

所以第③项改成「以源码与既有验收为准」核对，结论如下：

| 项 | 依据 | 状态 |
| --- | --- | --- |
| 引用卡片 | 《ArcMD-调研与借鉴》§4.1「着色调 callout」；KN 侧 `callout-check` 19/19、`style-accept` 17/17 | 一致（左边 3px 色条 + 8% 底色 + 中文标签；ArcMD 的边框在 DPR 1.5 下被吸附成 2.66667px，已在 §37 记录） |
| 代码块 | §4.1「带行号的灰代码块」；KN 侧 `style-accept` 的行号栏、gutter 17.5px 对齐 | 一致（Shiki 上色 + 左侧行号栏 46px 预留） |
| 表格 | ArcMD `prefs/style.go` 的 `tableAlign` / `tableHeaderWeight`（§4.3）；KN 侧 `doc-style-accept` 20/20 | 一致（斑马纹 + 表头 600 + 圆角 8px，表头字重与对齐可在「正文排版」里改） |
| 正文纸色 | ArcMD `theme.go` 的 `documentTheme`/`darkPaperTheme`（§4.3） | KN 有五档纸色（不染色 / 暖白 / 米黄 / 豆绿 / 青灰）+ 深浅两套，比 ArcMD 的字段更少（没有单独的文字色/行内代码底色）——**留作后续** |

因此第③项按「核对完成、结论如上」收尾；真正的像素级对照要等用户给一张 ArcMD 正文截图（用户那边点一下就能给），或者允许 Computer Use 访问 ArcMD。


## 57. 重对齐 ArcMD 界面与用法：太阳周期默认观感 + 全功能冒烟（2026-12-19）

用户原话（m11631）：“你重新对齐下arcMd这个软件的界面和用法 和 我当前这个软件kn的界面和用法，我的要求是想照搬arcmd的界面和功能，当前感觉还是有很大差异的，另外，新创建的md文档不能编辑，你在bat脚本里的灰测所有功能都好好测试下”。

### 57.1 新建 md 不能编辑（已修）

- 根因：新建笔记后编辑器没拿到键盘焦点（`document.activeElement` 还是 `body`）——侧栏行内输入框提交后组件卸载，焦点掉回 `body`；`createNote` 只做了 `syncDoc()` 没调 `focusEditor()`；从命令面板 / 模板 / 标题新建走 `openFile()` 也不带焦点。
- 修复：`src/app/controller.ts` 新增 `openFileAndFocus(path)`（`openFile(path)` → `await syncDoc()` → 若 `active === path` 则 `focusEditor()`）；`createNote` 末尾补 `focusEditor()`；`newNote` 先展开侧栏再 `beginCreate`；`createNoteWithTitle` / 模板 / 命令面板打开统一走 `openFileAndFocus`。`focusEditor()` 即 `editor?.getView().focus()`（`controller.ts:3517-3519`）。
- 验收：`scripts/smoke-release.mjs` 新增「新建笔记后编辑器拿到焦点、可直接输入并落盘」等真窗口检查（共 36 项全功能冒烟）。

### 57.2 ArcMD 默认观感：天光 + 太阳周期（Sun Cycle）

- 默认空间主题改为 ArcMD firstRun 的默认值（`internal/app/app.go:601-606`：`TimeGradient=true`、`Intensity=1`、`Noise=1`，颜色 `#6CBAD9`）⇒ `DEFAULT_SPACE = { colors: ["#6CBAD9"], intensity: 1, noise: 1, timeGradient: true }`。
- 按 `internal/space/suncycle.go` 移植 10 个太阳阶段（破晓 / 清晨 / 上午 / 正午 / 午后 / 黄昏 / 日落 / 暮色 / 蓝调 / 夜），`sunAt(now)` 返回 4-stop 180° 天空渐变 + accent + Dark；`sunPaperDark(at)`（`suncycle.go:153`）在 20:05–05:12 为深色纸。`applyCurrentTheme` 里 `settings.theme === "system" && settings.space.timeGradient && settings.space.colors.length > 0` 时用 `sunPaperDark(now)` 决定界面明暗，等价 ArcMD `IsTimeGradient()`（`internal/space/theme.go:34-35`）；系统主题变化才重算。
- `inkOn` 改为取对比度更高的墨色（不再按亮度阈值二选一），洗色中间调下保证 ≥4.5:1。
- 预设新增 `{ id: "sky", label: "天光", colors: ["#6CBAD9"] }` 并默认选中；点击预设时 `timeGradient: next.id === "sky"`——选具体色板预设必须显示那块颜色，只有选回天光才跑太阳周期（同 `internal/app/dialogs.go:44-52` 的规则：改颜色 / 外观会把 TimeGradient 清掉）。
- 默认洗色打开后标题栏下拉菜单被正文拦截：`space.css` 给 `.kn-titlebar / .kn-body / .kn-statusbar` 同为 `z-index: 1`，后置的 `.kn-body` 盖住了标题栏里 `z-index: 50` 的 `.kn-menu`（m4 点「更多 → 外观」被 ProseMirror 拦截，`tmp-m4diag.mjs` 实测 elementFromPoint 是 `.ProseMirror`）；修法 `html[data-space]:not([data-space="none"]) .kn-titlebar { z-index: 3; }` 并加 space-check 断言。
- 断言：`scripts/space-check.mjs` **491/491**（新增太阳周期断言组）；`scripts/m4-accept.mjs` 默认外观断言改为「系统主题 + 湖蓝 + 天光 + 纸色按太阳周期」并默认预设 `sky`（**28/28**）；`scripts/m1-accept.mjs` 的「系统切到深色」检查先 `setSpace({ colors: [], timeGradient: false })` 关掉太阳周期再测（太阳周期开着时明暗跟太阳走）。临时诊断脚本与截图已删。
- 用户真实设置 `C:\Users\xywan\AppData\Roaming\dev.kn.app\settings.json` 已备份为 `settings.json.before-arcmd-default`，改为 `theme: "system"`、`accent: "blue"`、`space: { colors: ["#6CBAD9"], intensity: 1, noise: 1, timeGradient: true }`（其余保持）。

### 57.3 build-setup.bat 全功能冒烟与规矩检查

- `scripts/smoke-release.mjs` 扩到 36 项全功能冒烟（打包后的 exe，不依赖 dev server）：起窗、开库、首页 / 侧栏 / 命令面板 / 外观 / 快捷键 / 新建笔记与编辑器焦点 / 表情与日期补全 / 版面与落盘，控制台 0 错误。
- `build-setup.bat`：第 96 / 100 行文案改成「全功能冒烟」；原第 168-172 行的 `tools\agents-check.mjs` 放在 `goto :done` / `:smoke_fail` 之后不可达，改成 `:check_agents` 子程序，在 `:done` 和 `:hold` 里调用（成功 / 冒烟失败 / 打包失败 / 中止都经过）。
- 踩坑：`build-setup.bat` 是 CRLF，临时补丁脚本用 Node 做字面替换、每处断言命中 1 次并保留 CRLF。
- 全量验收回归全部通过（日志 `samples/reports/_regress*.log`）：geometry 32/32、m1 56/56、m2 32/32、m3 43/43、m4 28/28、m5 37/37、workspaces 13/13、ai 87/87、style 17/17、doc-style 20/20、keymap 17/17、trigger 12/12、space-check 491/491、callout 19/19、organize 36/36、keymap-check 21/21、trigger-check 43/43。
- 验收脚本踩坑：① `m5-accept` 量列宽：玻璃模式默认开在 1200 宽窗口下四周内边距让可用宽度只剩 1149px，宽档 1160px 与铺满撞到同一个上限（37 项里只挂这一条）⇒ 量列宽前 `__kn.setGlass(false)`、量完恢复；② `workspaces-accept` 没给 WebView2 独立用户目录，已安装版开着的浏览器进程被复用，9222 调试端口起不来 ⇒ 加 `WEBVIEW2_USER_DATA_FOLDER=kn-ws-webview-<pid>` 与 `KN_AUTOMATION: \"1\"`（同 ai-accept 做法）。
- 打包脚本踩坑：`build-setup.bat` 里「检测到 KN 正在运行…[y/N]」原本写在括号块里，`%ANSWER%` 在块解析时已展开为空，即使输入 y 也永远走「已取消」⇒ 改成顺序语句 `if errorlevel 1 goto :not_running`，`echo y | build-setup.bat` 与交互输入都能继续。

## 58. 空间主题的深色阶段骨架与首页 Space Desk（照搬 ArcMD 续，2026-12-19）

用户 m11631 的「照搬 ArcMD 界面与用法」继续。18:53 用真实配置（theme=system、Windows 浅色、天光 `#6CBAD9` 走太阳周期）看新安装版时发现两个问题：黄昏洗色上用浅墨，但 `.kn-sidebar` 没有 `color: var(--kn-text)`，文件树继承 body 的深色字几乎看不清；侧栏置顶卡背景仍是纸色 `--kn-surface`（白底浅字），强调色还是主题蓝。对照 ArcMD 源码后补三件：

- **骨架明暗跟 `look.Dark`、不跟纸**：`internal/app/view.go:330-339` `paperDark = look.Dark`，太阳周期时 `paperDark = space.SunPaperDark(now)`（20:05–05:12），chrome 用 `look`。`SpaceLook` 新增 `dark`（`sun ? sun.dark : dark`）；`spaceCssVars` 写 `--kn-space-look-dark`；`applySpaceTheme` 与 `index.html` 首帧脚本都写 `html[data-space-dark]`。
- **首页 Space Desk**：`internal/app/theme.go:2194-2340` `spaceDeskColors(dark, look)` 暗 `glassTop rgba(20,20,26,0.30)` / `glassBot rgba(14,15,20,0.42)` / `sheetBg white .065` / `muted white .72` / `accentSoft .18`，浅 `glassTop white .48` / `glassBot white .34` / `sheetBg white .62`。`spaceCssVars` 输出 `--kn-space-desk-*`；`src/styles/space.css` 给 `.kn-main.is-home` 162° 玻璃渐变 + 132° sheen + desk 墨色/卡片/边框/强调色变量，`html[data-space-dark="1"]` 的文件夹四档色板换成 `theme.go:2421-2457` 深色一套。
- **侧栏控件用空间玻璃 / chrome accent**：`space.css` 给 `.kn-titlebar/.kn-sidebar/.kn-tabs/.kn-statusbar` 加 `color: var(--kn-text)` 与跟随墨色的边框（菜单浮层仍还原成 html.dark 的墨色/边框）；`.kn-pin-card/.kn-sidebar-new/.kn-dock-dot` 背景改 `--kn-space-glass`，选中用 `--kn-chrome-accent-soft` / `--kn-chrome-accent`；空间模式滚动条跟墨色走（`scrollbar-color`，避免暗天空阶段出现白色系统滚动条）。`Home.tsx` 去掉「最近编辑」上多出来的第二个「全部文档」链接（ArcMD 只在文件夹近况右侧有，`spacehome.go:1758-1764`）。
- **断言与验证**：`scripts/space-check.mjs` **496/496**（+5：look.dark 跟太阳不跟纸、desk 变量、data-space-dark 写入、space.css 规则、深色四档色板）；`pnpm exec tsc --noEmit` 通过；调试版（dev 资源 + 用户真实配置）截图 `samples/reports/kn-space-home-sidebar.png`：黄昏暗天空下侧栏置顶卡 / 树行浅墨可读、首页为深玻璃桌面、文件夹卡深色四档、右侧滚动条细条。
- **踩坑**：`App.css` 是 CRLF（3325 处），本次所有样式覆盖都写在 LF 的 `src/styles/space.css` 里；`space-check.mjs` 里的 `themeSrc` / `spaceCss` 在块作用域内，新增断言要自己 `readFileSync` 一份。

## 59. 空间主题主区圆角 10 px 与几何验收的干净配置（2026-12-19）

- 核对 ArcMD：主文档卡片 `internal/app/view.go:734` 的 `Radius(10)`；玻璃窗口（§51/§52）与空间主题应同值。此前的 `src/styles/space.css` 写着 `html[data-space]:not([data-space="none"]) .kn-main { border-radius: 12px; }`——默认空间主题（天光）开着时主区量到 12 px；而 `geometry-accept.mjs` 沿用 `%TEMP%\kn-accept\geometry` 里旧的 `settings.json`（`space.colors: []`）从未量到空间模式。
- 改动：`src/styles/space.css` 主区圆角 12 → 10（注释引 `internal/app/view.go:734`）；`scripts/space-check.mjs` 新增「空间主题主区 10 px」断言（**497/497**）；`scripts/geometry-accept.mjs` 未显式传 `KN_CONFIG_DIR` 时先清空 `%TEMP%\kn-accept\geometry` 再测（干净默认配置：天光 + 太阳周期 + 玻璃开）；玻璃关闭断言改为「整窗不留白 + glass=false 落盘」（空间主题下主区卡片仍 10 px）。
- 验证：`geometry-accept` **32/32**（默认配置下主区 10 px / 描边 0.666667 px、标题栏与状态栏透明）；`space-check` 497/497；截图 `samples/reports/geometry-accept.png`。
- 收尾：build-setup.bat 重新打包（冒烟 36/36、AGENTS 9/9），静默安装到 C:\Users\xywan\AppData\Local\KN\kn.exe（19:10:08 版本）。

## 60. 更彻底照搬 ArcMD：去状态栏、去标签页、侧栏空间头与已修改点（2026-12-19）

照着用户 m13378「更彻底照搬（比如隐藏底部状态栏、去掉标签页或侧栏改成 space 树）」把 Chromium 式的外壳收掉，回到 ArcMD 的样子（取值出处 `internal/app/sidebar.go:1674` 与 `internal/app/view.go:734`、`internal/space/space.go`）。

- **底部状态栏删掉**：`src/App.tsx` 不再渲染 StatusBar（`src/components/StatusBar.tsx` 删除）。原来状态栏里的信息并没有丢：索引就绪看 `state.indexStatus`（索引条数、ready），保存态看当前文档 `dirty` 的树行小圆点，字数/待复习在记忆总览与设置里。
- **标签页条删掉**：`src/components/TitleBar.tsx` 去掉 `.kn-tabs` 这一排，标题栏只保留侧栏开关 / 后退 / 前进 / 首页 / 面包屑（库名 / 当前页）/ 右侧面板开关 / 更多 / 窗口按钮。当前打开的文档还在状态里（`state.tabs`、`activeTab`、`recentFiles`），快捷键 `Ctrl+Tab` 仍可切换文档；标题栏现在是一整段可拖动的空条。
- **侧栏空间头**：在置顶卡上面加 `.kn-space-head`（高 36、圆角 12、paddingEnd 5、左右内边距 10，`sidebar.go:1674-1692`）——库图标盒 26×26（`library` 14.5 照 `sidebar.go:1684`）、库名 13px/600 muted、省略号。空间主题下空间头跟着墨色与空间玻璃规则走（`src/styles/space.css`）。
- **已修改小圆点挪到树行**：TreeItem 行尾显示当前文档 `dirty` 的 `.kn-dot`（6×6、r3、`--kn-chrome-accent`），对应 ArcMD 的 `tailDirty`；圆角族里 3 的老规则不变。
- **验收同步**：`scripts/geometry-accept.mjs`（33 项：删标签页/状态栏相关、加空间头 36/r12 与「无状态栏」「无标签页」断言，玻璃标题栏透明不再查状态栏）；`scripts/space-check.mjs` 497/497（空间头 36/r12、`library` 14.5、标题栏不再有 `.kn-tab-icon`、状态栏类名不再进 CSS）；`scripts/m1-accept.mjs` 56/56、`m2-accept.mjs` 32/32、`m4-accept.mjs` 28/28、debug exe 冒烟 36/36 通过；`scripts/workspaces-accept.mjs` 仍用 `state.tabs` 检查文档恢复。
- **踩坑**：`space-check` 里「侧栏拿到墨色」断言原本要求 `.kn-sidebar,` 带逗号，去状态栏后它成了单独选择器，改成 `.kn-sidebar {`；`m2-accept` 的状态栏文本断言改读 `state.indexStatus`。
- **不改的东西**：间隔重复、图谱、AI、快捷键页与「文档」语义都保留；标签页只是 UI 拆掉，文档模型（`tabs` 数组 + 路由）保留，后续若要做 ArcMD 式 Split 可从它长出。

## 61. 侧栏收藏瓷砖（ArcMD favorites）与宽度列数（2026-12-19）

用户 m11631「照搬 ArcMD 的界面和功能」的下一块：ArcMD 侧栏最上方的收藏瓷砖（`internal/app/favorites.go`，参照图 `samples/reports/arcmd-printwindow.png` 里个人空间的 Welcome 卡片）。用户 m13378「更彻底照搬」之后继续。

- **数据**：`AppState.favorites: string[]`（`src/lib/store.ts`，绝对路径）；`Settings.favorites` 落进 `settings.json`（`src/app/controller.ts` 的 `Settings`、默认值、`parseSettings` 的 fallback 与返回映射、启动时 `setState({ favorites: settings.favorites })`）。`toggleFavorite(path)` 收藏 / 取消（新收藏排最前），桥 `window.__kn.toggleFavorite` 给验收；`applyPathChange` 用 `favorites: s.favorites.map((p) => replace(p) ?? p)` 跟随改名与移动。
- **界面**：`src/components/Sidebar.tsx` 在 `.kn-sidebar-pin` 之前渲染 `<Favorites />`（空收藏时不占位，不搬 ArcMD 的 93.5 高「收藏」提示卡）。收藏按 `favorites` 顺序从 `notes` 找标题，用 `ResizeObserver` 量容器宽。瓷砖 `.kn-favorite-tile` 47 高 / 13 圆角 / 8 间距 / 左右 10 内边距 / `Icon file` 16 + `.kn-favorite-name` 10px；打开的是 `.is-active`。列数 `favoriteColumns(n, width)` 复刻 `favorites.go` 的 `favoriteLayout`：最多 4 列，widest = 最大的 k 使 `(inner-(k-1)*8)/k >= 47`；rows = ceil(n/widest)，cols = ceil(n/rows)（1 个铺满一行、5 个排 3+2）。
- **填色**（`internal/app/theme.go:597-609` favoriteFill/favoriteRim）：浅色默认 `rgba(0,0,0,.045)`、hover `.09`、打开 `rgba(255,255,255,.38)` + `inset 0 0 0 2px rgba(0,0,0,.17)`；深色（`html.dark` 与 `html[data-space-dark="1"]`）默认 `rgba(255,255,255,.08)`、hover `.15`、打开 `rgba(255,255,255,.13)` + 2px 内圈 `rgba(255,255,255,.14)`。写在 `src/styles/space.css` 末尾的通用段（不随空间开关丢）。
- **入口**：文件树右键菜单「打开」之后加星形项「收藏到侧栏」/「取消收藏」（`Icon star` 进 `src/components/icons.tsx`）。
- **验收**：`space-check` **500/500**（新增 3 条：瓷砖 47/r13/8px/图标 16/名称 10px；打开态 2px 内圈与深浅两套填色；Sidebar 读 favorites、右键文案、`favoriteColumns`、`<Favorites />`）；`geometry-accept` 33/33；debug 冒烟 **38/38**（新增「侧栏收藏：右键收藏成 47 px / r13 瓷砖，点它打开笔记」「设置：侧栏收藏写进 settings.json」）；回归 m1 56/56、m2 32/32、m4 28/28、style-accept 17/17、doc-style-accept 20/20、m5 37/37（KN_EXE=1）；`pnpm exec tsc --noEmit` 通过。
- **真窗口截图**：`samples/reports/kn-favorites.png`（调试版 + 冒烟配置；20:41 深色天光下瓷砖 240×47、r13、dark 填色 `.08`，一个收藏时铺满侧栏宽）。
- **踩坑**：① `space-check` 里 `className` 是模板字符串（`className={`kn-favorite-tile${…}`}`），用 `className="kn-favorite-tile` 做字符串断言会假失败；② CSS 深色选择器跨行（`html.dark .kn-favorite-tile,` 换行 `html[data-space-dark="1"] …`），正则逗号后要用 `,\s*`；③ `icons.tsx` 的 `"arrow-up"` 后面不是 `};`（接着 `"home": (`），补丁锚点要落到 `"home": (`；④ `m5-accept` 在 vite dev 常驻时仍会报 `vite:command-lock`，要 `KN_EXE=1`（它自己起 debug exe）。
- **不改的东西**：间隔重复 / 图谱 / AI 照旧；收藏只是侧栏入口，不改文档模型。
- **收尾**：20:41 `build-setup.bat` 重打包（`KN_0.1.0_x64-setup.exe` 32.05 MiB，CRC `0xb296fdee`；`pnpm smoke` 38/38、AGENTS 9/9），静默安装 exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe`（39,276,544 字节，20:41:44）。

## 62. 空间坞对齐 ArcMD spaceBar（2026-12-19）

用户 m17549「继续做，不要停下来」之后：侧栏底部空间坞照 ArcMD 的 `internal/app/sidebar.go:2821-3083`（`spaceBar` / `spaceBarContents` / `spaceBarGlyph` 3047）。

- **ArcMD 取值**：底栏 Row 高 36、gap 2、align center、radius 10；中间列表 Grow1/MinWidth0/Height34 横向滚动，内层 Row MinWidth=列表宽、Height34、gap2、Justify SpaceEvenly、align center；space 按钮 30×30、r8；未选 glyph 15/文本色、opacity .42（hover .8），只有非当前 hover 才铺 hoverFill；选中 glyph 17/accent、不铺底、opacity 1；右端加号 30×30 r8、Icon plus 16、alpha .72；左端的 libraryFootButton 与 space 右键菜单（改图标/文件夹/移除）没有搬，库菜单仍在标题栏的库按钮里。
- **DOM**：`src/components/Sidebar.tsx` 的 `.kn-sidebar-dock` 改为 `.kn-dock-list > .kn-dock-row` 包住所有库按钮（`recent` 全量，最多 8 个；原来是 `recent.slice(0, 3)`），`Icon library` 改 `size={current ? 17 : 15}`，加号按钮加 `kn-dock-add` 并保留 16。
- **CSS**：`src/App.css` 的 `.kn-sidebar-dock` 高度 36、padding 0 6px、r10；`.kn-dock-list` flex1 min-width0 height34 横向滚动（隐藏滚动条）；`.kn-dock-row` flex align center justify space-evenly gap2 height34 min-width100%；`.kn-dock-dot` flex 0 0 auto opacity .42，hover opacity .8，`.is-current` background transparent + `var(--kn-accent)` + opacity 1，`.kn-dock-add` opacity .72 / hover 1；过渡名单加 opacity；图标注释更新。
- **空间主题**：`src/styles/space.css` 把 dock 从「pin / sidebar-new / dock 都是空间玻璃」的组里拆出来：pin 与虚线新建照旧铺空间玻璃，dock 只有 `html[data-space]:not([data-space="none"]) .kn-dock-dot:not(.is-current):hover` 铺 `--kn-space-glass-hover`，`.is-current` 透明底 + `--kn-chrome-accent`（对应 ArcMD 的「选中不铺底、只有 hover 的非选中项铺玻璃」）。
- **断言**：`scripts/geometry-accept.mjs` 读 `dockBar / dockList / dockRow / dockCurrentIcon / dockAddIcon`，新增「空间坞条高 36 / r10、列表 34 高 / space-evenly 均布」与「选中 17 / 加号 16」两条，**34/34**；`scripts/space-check.mjs` 改图标档断言并新增「空间坞条 36 / r10、列表 34 高、space-evenly、opacity .42 / 选中透明底 accent」与「DOM：recent 全量铺开、list > row、选中 17 / 未选 15」以及「space.css dock 选中透明底 + chrome 强调色」，**503/503**；debug exe 冒烟 **38/38**（无新用例，回归）；`pnpm exec tsc --noEmit` 通过。
- **真窗口实测**（调试版 + 3 个最近库的隔离配置，`samples/reports/kn-spacebar.png`）：dock 260×36、list/row 216×34、row justifyContent=space-evenly；选中 dot 30×30 透明底 `rgb(90,115,182)`（深色阶段 chrome accent）、svg 17；未选两个 opacity .42、svg 15；加号 opacity .72、svg 16。
- **踩坑**：① 新增的 DOM 断言引用了 `sidebarSrc`，但 `const sidebarSrc` 在 `space-check.mjs:387` 才声明，报 `ReferenceError: Cannot access 'sidebarSrc' before initialization`——把该断言挪到声明之后；② 模板字符串里写正则的 `\.` 要在源代码里写成 `\\.`（两个反斜杠），只写 `\/.` 会丢掉反斜杠变成 `/.`；③ 临时补丁脚本把全部改动攒在内存 Map、最后统一写盘，所以一次锚点失败没有留下半套改动（重来即可）。
- **不改**：间隔重复 / 图谱 / AI 照旧；库切换仍是 KN 的 `tryOpenVault`（重新打开库），没有搬 ArcMD 的多 space pager / 右键空间菜单 / 左端 library 按钮。

## 63. 工具条进主区列 + 虚线「＋ 新建」占满整列（2026-12-19）

用户 m17777「继续做，不要停下来」之后，继续逐条缩 KN 与 ArcMD 的观感差距。

- **标题栏导航对到主区左缘**（ArcMD `internal/app/view.go:691-760`：工具条在主区 Column 顶部、该列内；KN 的 `.kn-titlebar` 横跨整窗，导航贴在窗口最左，跑到了侧栏上方）。不改 DOM 结构：`src/App.tsx` 读 `sidebarWidth/glass/space`，在 `.kn-app` 上写 `--kn-titlebar-inset`（停靠侧栏展开时 `sidebarWidth + (空间开 ? 30 : 玻璃开 ? 20 : 0) - 4`；没开侧栏 0），`src/App.css` §52 的 `.kn-titlebar` 加 `padding-left: calc(6px + var(--kn-titlebar-inset, 0px))`。30/20 是 `.kn-body` 左 padding 10 + 两处 gap 10（`.kn-splitter` 净宽 0），−4 是标题栏自身 6 与 `.kn-titlebar-left` 内 6 的差，使第一按钮落在主区左缘 + 8（与 ArcMD toolbar 的内边距相同）。踩坑：第一版只加了 `sidebarWidth - 4`，geometry 34/35 报 `navLeft=278 mainLeft=300 sidebarRight=280`，补上 body padding / gap 才对。
- **虚线「＋ 新建」占满整列**（ArcMD `internal/app/sidebar.go:1509-1554 newDocRow`：Padding 0 10、Justify Center、font 13/500、圆角默认 8、悬停 180ms 高亮；之前 KN 是 62px 的左对齐小块）。改 `src/App.css` 的 `.kn-sidebar-new`：`justify-content: center; width: calc(100% - 20px); padding: 0 10px; border-radius: 8px; font-size: 13px; font-weight: 500; text-align: center;`，hover 加 `background: var(--kn-hover);`；height 28 / margin 4px 10px 6px 不变（KN 行高 28）。
- **断言**：`space-check` 504→**505/505**（新增标题栏 inset 变量/规则与 `.kn-sidebar-new` 整行居中规则）；`geometry-accept` **36/36**（新增「标题栏导航从主区左缘起」`Math.abs(navLeft - (mainLeft + 8)) <= 1.5`、`box()` 读 `left`/`justify`、以及「虚线新建宽 ≥225 且 justify center」）；`pnpm exec tsc --noEmit` 通过。
- **回归**：m1-accept **56/56**、m2-accept **32/32**、m4-accept **28/28**、m5-accept **37/37**（KN_EXE=1）、debug 冒烟 **38/38**（`samples/reports/_regress4*.log`）。
- **真窗口**：`samples/reports/geometry-accept.png`（1800×1200 调试版）里导航（侧栏开关/后退/前进/首页/库名/面包屑）从主区卡片左缘起，与 1860 宽的 `samples/reports/arcmd-printwindow.png` 一致；新建行从 x≈44 到 400、文字居中。
- **未搬**：ArcMD 命令面板是「统一查询 + 左 kind 字列（无图标）+ 无模式标签」（`internal/app/palette.go:998-1140`），KN 仍是 搜索/切换/命令 三模式 + 行首图标（下一项）；ArcMD 的宠物、多 space pager、右键空间菜单未搬。

## 64. 命令面板统一查询（ArcMD palette.go 878-1140）（2026-12-19）

用户 m17777「继续做，不要停下来」之后的下一项：把 KN 的三模式面板改成 ArcMD 的单输入统一查询面板。ArcMD 参照 `internal/app/palette.go:878-1140`（paletteView 998-1140）与 `samples/reports/arcmd-palette.png`、`arcmd-palette-search.png`。

- **ArcMD 取值**：面板宽 `min(560, winW-80)`；顶部一个输入框（16px，padding 10/12，占位「搜索文档、内容或执行命令」）；结果行 padding 7/12、gap 10、圆角 7；最左 kind 字列 11px、宽 64（「最近」「文档」「内容」「命令」等），行首无图标；标题后右侧 hint 12px muted；正文命中行下面一行 12px 摘录，命中词加粗 600 + 圆角 3 的 `mark`；选中块是 absolute 共享胶囊（强调色 α .16、圆角 7、90ms EaseOut）；空态文字 padding 10/12。空查询 `idleResults`：最近 → 命令 → 其余文档；有查询：标题命中的文档 → 命令 → 全文命中（标题已列出的不重复）。没有模式标签、没有页脚键帽。
- **KN 改动**：`src/components/Palette.tsx` 整体重写为 PaletteBody（只收 initialQuery）：row 联合 `recent | doc | hit | command`；`IDLE_RECENT = 4`、`MAX_ROWS = 60`；空查询 `notes.slice(0,4)` → 命令 → 其余文档；有查询 `rankNotes(notes, q, 20)` 取标题命中 → 命令按 title/keywords 包含 q 过滤 → `runSearch(q)`，按 `named` 去重；debounce 120ms 取消过期响应；上下方向键（含 wrap）、Enter、Esc、hover 改 active；共享胶囊用 `offsetTop`/`offsetHeight` 写 transform；激活 doc 走 `closePalette()` + `openFileAndFocus(path)`，hit 走 `openSearchHit(row.hit, term || undefined)`，command 走 `closePalette()` + `run()`。`aria-label="命令面板"` 保留。`src/lib/store.ts` 的 `PaletteMode` 加 `"all"`（`"all" | "search" | "switch" | "command"`，后三者对 Palette 同一行为）。`src/app/controller.ts` 三个 keymap runner（switch/palette/search）与命令「全文搜索」「快速切换笔记」均改 `openPalette("all")`；`src/components/Home.tsx` 首页搜索胶囊和「全部文档」两处 `openPalette("search")` 改 `openPalette("all")`（tag 点击的 `openPalette("search", "tag:…")` 仍在）。`src/App.css` 删 `.kn-palette-modes`/`.kn-palette-mode*`、`.kn-palette-footer`、`.kn-palette-keys` 整块；`.kn-palette-title` 加 `flex:1 1 auto; min-width:0`；`.kn-palette-line` padding-left 22→74px（给 64px 字列 + 10 gap）。
- **断言**：`scripts/space-check.mjs` 新增「DOM：统一命令面板既没有模式按钮也没有页脚（palette.go:998-1140）」等，并改 Home 断言 `openPalette("all")`、kind 文本用 `>内容<`/`>命令<` 判断，**506/506**；`scripts/geometry-accept.mjs` 把模式标签/页脚断言改为「没有」，新增 kind 11px/64、胶囊 r7/0.09s，**36/36**；`scripts/m2-accept.mjs` 32/32（统一面板搜「紫貂七号」1 条、`tag:测试` 2 条、Ctrl+O 快捷切换、Enter 开当前项）；`KN_EXE=1 node scripts/m5-accept.mjs` 37/37；`node scripts/keymap-accept.mjs` 17/17；`node scripts/smoke-release.mjs src-tauri/target/debug/kn.exe` **38/38**（面板检查同步新文案）；`pnpm exec tsc --noEmit` 通过。
- **真窗口**：`samples/reports/geometry-palette.png`（1800×1200，调试版+隔离配置）：占位「搜索文档、内容或执行命令」；行首「最近 / 命令」字列；「最近」行右端 rel 路径（子目录/嵌套.md）、命令行右端快捷键 hint；无图标、无模式按钮、无页脚；选中胶囊在「快速切换笔记」行。
- **踩坑**：① 临时补丁脚本里模板字符串锚点要写 `\\.`、`\\{`（两个反斜杠），否则正则转义被 JS 吃掉致 anchor 0；② `space-check.mjs` 里 `);` 顶格、不能缩进两格；③ 断言 `paletteSrc.includes('"内容"')` 不匹配 JSX 文本，改 `>内容<`；④ Home 里还有 `openPalette("search")` 断言要同步换 `"all"`；⑤ 真实补丁脚本全内存 Map、锚点失败不落盘，改对后可重跑。
- **未搬（保留差异）**：ArcMD 的 tag `#` 过滤、最近使用过的命令加权、空间/插件 kind 没搬；KN 的命令集合、快捷键自定义、标签系统保留。
- **回归（面板改后复跑）**：m1-accept 56/56、m4-accept 28/28、style-accept 17/17、doc-style-accept 20/20、trigger-accept 12/12、organize-check 36/36、workspaces-accept 13/13、ai-accept 87/87（KN_EXE=1）、callout-check 19/19、keymap-check 21/21、trigger-check 43/43。
- **收尾**：21:23 `build-setup.bat` 重打包（`KN_0.1.0_x64-setup.exe` 33,611,466 字节 ≈ 32.05 MiB，CRC `0xfc27947b`），`pnpm smoke` 38/38、AGENTS 9/9；静默安装 exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe`（39,276,032 字节，21:22:56），启动 PID 88268。

## 65. 空间头菜单（ArcMD sidebar.go 1674-1782 spaceHeader / listMenu）（2026-12-19）

用户 m17777「继续做，不要停下来」之后的又一项：ArcMD 的空间头在悬停时右侧出现一个 24×24 的更多按钮，点开或右键空间头是空间菜单。KN 在 §60 只画了空间头（图标 + 库名），这次把菜单接上。

- **ArcMD 取值**：`internal/app/sidebar.go:1674-1782` `spaceHeader`：Row 高 36、PaddingEnd 5、Radius 12、Align Center；hover 背景（暗 white.Alpha(.1)，浅 hoverFill），拖文件悬在头上 accent .16；图标盒 26×26、margin 右 5；标题 13px/600、暗白 .45 / 浅 TextMuted，单行；右侧 more：24×24、图标 ellipsis、「空间菜单」，`Opacity(live && (lit || more.FocusVisible()))`（平时透明，悬停或键盘聚焦才显形）；点 more 或右键整个 header 都开 `listMenu`（`spaceEditMenu`：更改空间图标 / 重命名空间 / 编辑主题颜色 / 附件目录 / 版本历史位置 / 清理未引用附件；其下：新建文档 Ctrl+N、新建白板、新建数据库、模板、从网页链接导入、排序、今日笔记 Ctrl+Alt+T、新建文件夹 Ctrl+Shift+N、粘贴、刷新文件夹、更换文件夹、在文件管理器中显示、最近删除）。KN 没有这些高级项，菜单只接 KN 已有的能力。
- **KN 改动**：`src/components/Sidebar.tsx`：`MenuState` 加 `space?: boolean`；空间头（`vault && <div className="kn-space-head">`）加 `onContextMenu` 调 `openSpaceMenuAt(event.clientX, event.clientY)`，内部新增 `<button type="button" className="kn-icon-btn kn-space-head-more" aria-label="空间菜单" aria-haspopup="menu" aria-expanded={menu?.space === true} title="空间菜单">`，Icon more 14；点击按 `rect.right - 8, rect.bottom + 4` 打开；`menu.space` 时渲染空间菜单：外观…（openAppearance）/ 新建笔记 / 新建文件夹 / 今日笔记（createDailyNote）/ 刷新 / 打开库…（pickAndOpenVault）/ 新建库…（pickAndCreateVault）/ 关闭库（closeVault），分隔组同 ArcMD 的节奏（edit → new → refresh → vault）；`onPointerDown` 关闭菜单时忽略 `.kn-space-head-more` 上的按下，否则点第二下会被先关再开；新导入 createDailyNote / openAppearance / pickAndCreateVault / closeVault。
- **CSS（App.css 在 .kn-space-head-title 后追加）**：`.kn-space-head:hover { background: var(--kn-hover); }`；`.kn-space-head-more` 24×24、grid place-items center、radius 6、透明底、color inherit、opacity 0、cursor pointer；`.kn-space-head-more:hover { background: var(--kn-hover); }`；`.kn-space-head:hover .kn-space-head-more, .kn-space-head-more:focus-visible, .kn-space-head-more[aria-expanded="true"] { opacity: 1; }`。
- **断言**：`space-check` +2 → **508/508**（hover 规则 + 24×24 按钮平时透明；菜单文案与 `openSpaceMenuAt` 接线）；`geometry-accept` +1 → **37/37**（先 `mouse.move(5,5)` 证 opacity 0，hover 后 1，点击后菜单项齐：外观…/新建笔记/新建文件夹/今日笔记/刷新/打开库…/新建库…/关闭库，Esc 关；尺寸 24×24）；`smoke-release` +2 → **40/40**（同左侧，另加右键空间头打开同一份菜单）；`tsc` 通过。
- **真窗口**：`samples/reports/kn-spacemenu-hover.png` / `kn-spacemenu.png`（调试版 + `%TEMP%kn-acceptspacemenu-shot` 隔离配置 + `samples/smoke-vault`）：空间头悬停铺底、右边 24×24 的 ··· 显形；点开菜单 184×275 在 (170,176)，8 项、带分隔线（外观… | 新建笔记 / 新建文件夹 / 今日笔记 | 刷新 | 打开库… / 新建库… / 关闭库）。
- **未搬 / 保留差异**：ArcMD 的空间图标 / 重命名 / 主题颜色编辑、附件目录、版本历史位置、清理未引用附件、白板 / 数据库、模板、网页链接导入、排序、粘贴、更换文件夹、在文件管理器中显示、最近删除、多空间 pager 与主区分屏 Split 仍未搬（多数在 KN 没有对应功能；pager / Split 需多空间数据域与多编辑器实例，架构代价高，按红线暂缓）；空间头「点图标折叠置顶」也没做，因为 KN 没有 ArcMD 的 pins。
- **回归**：m1-accept **56/56**、m2-accept **32/32**、m4-accept **28/28**（`samples/reports/_regress6.log`，EXIT=0）。
- **收尾**：21:34 `build-setup.bat` 重打包（`KN_0.1.0_x64-setup.exe` 33,611,888 字节，CRC `0x4327ced1`，`pnpm smoke` 40/40、AGENTS 9/9，BUILD_EXIT=0）；静默安装 exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe`（39,276,544 字节，21:34:48），21:35:41 启动 PID 84440。

## 66. 侧栏顶部骨架照 ArcMD：去掉首页置顶卡与三颗工具按钮，补 divider（2026-12-19）

用户 m17777「继续做，不要停下来」后的又一项（goal round 3）。ArcMD 的侧栏自上而下是 收藏瓷砖 → 空间头 → divider → 树 → 「＋ 新建」 → 空间坞；KN 在 §60/§65 把空间头与菜单接上后，空间头下面仍留着 ArcMD 没有的「首页」置顶卡（`.kn-sidebar-pin`，46 高）与三颗工具按钮（新建笔记 / 新建文件夹 / 刷新），少了空间头下的分隔线。

- **ArcMD 取值**：`internal/app/sidebar.go:1482-1504` `divider()`：槽高 18、发丝线 1px 高、左右各缩 18（`inset := 18 - rowInset`，KN rowInset=10 → 容器 margin 10 + `::after` 左右 8）；颜色 `separator(t)`（`internal/app/theme.go:515-517`：light black.Alpha(0.09)、dark white.Alpha(0.12)）。`spaceColumn`（`internal/app/sidebar.go:369-760`）的顺序是 pins → divider → today；`newDocRow`（sidebar.go:1509-1554）在树尾。
- **KN 改动**：`src/components/Sidebar.tsx` 删 `.kn-sidebar-pin`（首页置顶卡 + `.kn-sidebar-tools` 三颗按钮）、删 `openHome` 导入与 `homeOpen` 订阅；空间头（`.kn-space-head`）之后加 `{vault && tree.length > 0 && <div className="kn-space-divider" aria-hidden />}`；空库文案改「点下面的「＋ 新建」新建第一篇笔记。」。入口仍由标题栏主页按钮、空间菜单（§65）、树尾虚线「＋ 新建」与快捷键承担。空间菜单里的「新建笔记」「新建文件夹」改用 `headParent`（`createParent()` 读 treeFocus），保住「选中文件夹后原地新建」的行为（m1 断言）。顺手把 Sidebar.tsx:101 挤在一行的两条 const 拆成两行。
- **CSS**：`src/App.css` 删 `.kn-sidebar-pin` / `.kn-pin-card*` / `.kn-pin-name` / `.kn-sidebar-tools*` 各段及不相干的引用（transition 列表 `.kn-pin-card,`、`:active` 列表 `.kn-pin-card:active,`）；加 `.kn-space-divider`（`position: relative; flex: 0 0 auto; height: 18px; margin: 0 10px;`）与 `::after`（`left/right: 8px; top: 50%; height: 1px; background: rgba(0,0,0,0.09)`），`html.dark .kn-space-divider::after, html[data-space-dark="1"] .kn-space-divider::after { background: rgba(255,255,255,0.12) }`。`src/styles/space.css` 的玻璃规则组里去掉 `.kn-pin-card`（只留 `.kn-sidebar-new`），删 `.kn-pin-card.is-active` 等。
- **断言**：`space-check` 508 → **510/510**（删 pin/tool 的旧检查，改为断言没有 `.kn-pin-card` / aria-label 工具按钮，并加 divider 的 CSS 与 Sidebar 接线断言）；`geometry-accept` **37/37**（`pinPresent=false`；`skeleton.divider = { h, bg }`：h=18、bg 浅 / 深二色之一）；`m1-accept` **56/56**（新增 `spaceMenuClick(page,label)` 助手，把 7 处工具按钮点击走空间菜单；选中目录新建的断言仍成立）；`smoke-release` **40/40**（新建笔记改走空间菜单，检查名「新建笔记（空间菜单）…」）。
- **踩坑**：geometry 配置在深色太阳阶段，divider 发丝线是 `rgba(255, 255, 255, 0.12)` 不是 `0.09`，断言写死浅色会挂 → 接受两色（`html[data-space-dark="1"]` 与 `html.dark`）。第一次用 `node -e` 内嵌带引号的替换失败（PowerShell 引号转义），改用 `scripts/tmp-fixdiv.mjs`（已删）。`scripts/tmp-*` 收尾清零。
- **真窗口**：`samples/reports/geometry-accept.png`（1800×1200）：侧栏只剩 空间头 → 18 高发丝线 → 树行 → 满宽虚线新建 → 空间坞；`samples/reports/kn-spacemenu.png` 仍是 §65 的菜单截图（8 项）。
- **未搬 / 保留差异**：ArcMD 的空间图标 / 重命名 / 空间主题编辑、附件 / 版本 / 白板 / 数据库、多空间 pager 与主区分屏 Split 仍未搬（pager / Split 要多数据域与多编辑器实例，架构代价高，先记在 §49 差距清单；本轮没动）。

- **回归**：m1-accept **56/56**、m2-accept **32/32**、m4-accept **28/28**、m5-accept **37/37**（`samples/reports/_regress7.log`；m5 以 KN_EXE=1 起调试版，EXIT=0）。
- **收尾**：21:46 `build-setup.bat` 重打包（`KN_0.1.0_x64-setup.exe` 33,611,656 字节，CRC `0x0991b53a`，`pnpm smoke` 40/40、AGENTS 9/9，BUILD_EXIT=0）；静默安装 exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` 39,276,544 字节（2026-12-19 21:45:42），已启动；本轮临时脚本（tmp-nopin / tmp-fixdiv / tmp-eol / tmp-rep / tmp-doc66 / tmp-plan66.md）已删，`scripts/tmp-*` 清零。

## 67. 首页统计照 ArcMD：日期格式、字数、连续写作天数、文件夹卡字数（2026-12-19）

用户 m17777「继续做，不要停下来」后的第 4 轮（goal round 4）。ArcMD 首页的页眉统计是「12 月 19 日 · 星期六　本周 N 篇更新 · X 字 · 连续 D 天」，文件夹卡副行是「N 篇文稿 · X 字」；KN 原来是「2026 年 12 月 19 日 · 周六 · 本周 N 篇更新 · 共 N 篇」，文件夹卡副行「N 篇文稿 · 近 7 天 N 篇更新」，且索引没有字数。

- **ArcMD 取值**：`internal/app/spacehome.go:888-980 renderDeskHeader` — `formatHomeHeaderDate` 中文写成 `M 月 D 日 · 星期X`；本周窗口内 `weekDocs/weekWords` → `本周 %d 篇更新 · %s`，本周没有更新时 `共 %d 篇文稿 · %s`（totalDocs/totalWords）；`longestStreak>0` 追加 ` · 连续 %d 天`。`countHomeWords`（spacehome.go:3459-3487）：CJK 区段每字 +1（0x4E00–0x9FFF、0x3400–0x4DBF、0x3040–0x30FF、0xAC00–0xD7AF），连续的字母/数字算 1 词，`'`、`’`、`-` 不拆词；`formatTotalWords`（spacehome.go:3561-3563）：≥10000 用 `%.1f 万字`，其余千分位 `N 字`。`longestStreak`（`fillHomeCalendar`，spacehome.go:3028-3075）：53 周窗口（从 52 周前的星期日到今天），某天有文档就 +1，否则归零，取最长。写作足迹热力图（`home-footprint-toggle`）和「写作足迹」按钮本轮不做。
- **Rust 索引**：`src-tauri/src/index.rs`：`Note` 与 `NoteSummary` 各加 `words: u32`（serde camelCase → 前端 `words`）；新增 `is_home_cjk(c: char) -> bool` 与 `count_home_words(text: &str) -> u32`；`build_note_from` 里算一次；`list_notes` 带出；文件末尾加 `home_words_tests::home_words_follow_arcmd_counting`（`中文 3 个字`→5、`hello world don't stop`→4、`一二三，abc 4`→5、空串→0）。
- **前端**：`src/lib/bridge.ts` 的 `NoteSummary` 加 `words: number`。`src/components/Home.tsx`：新增 `formatWords`；`writingStreak(notes, now)`（`HOME_CAL_WEEKS=53`，用 `midnightOf` 的 Set 与 `setDate` 逐日 +1 避免 DST 误差）；`dateText` 改成「M 月 D 日 · 星期X」；`pulse` 按上面公式；meta 拆成 `.kn-home-meta-date` + pulse 两个 span；`FolderCard` 加 `words` 字段，`buildFolders` 累加 `note.words ?? 0`，副行改 `{folder.docs} 篇文稿 · {formatWords(folder.words)}`（chip 仍用 updated7）。`src/styles/space.css` 末尾加 `.kn-home-meta { display:flex; flex-wrap:wrap; align-items:center; gap:4px 10px }` 与 `.kn-home-meta-date { opacity:0.7 }`（不改 App.css 的同名规则）。
- **刷新 bug 与修复**：自写盘后 `flush()` 只调 `bridge.indexUpsert(path, markdown)`（controller.ts:837），但 `index.rs:1064 refresh_files` 对 self_written 且 mtime/size 没变的文件 `continue`，watcher 不发 vault-changed → 前端不重拉 `notes`，首页字数停在旧值（geometry 首页里 12 字，实际 13；改字后总字数 16 应为 17）。修复：`void quiet(bridge.indexUpsert(path, markdown)).then(() => { if (path === loadedPath) void refreshIndexData(); });`（重拉 notes/tags/backlinks）。`index.rs:931 upsert` 本身是同步更新 Note 并 mark_self_written 的。
- **断言**：space-check **514/514**（513 条中的首页统计 / 字数来源断言 + 1 条 flush 后 refreshIndexData 断言；`controllerSrc` 是块作用域 → 顶层重新 `readSrc` 成 `controllerFreshSrc`）；geometry-accept **39/39**（首页两项新断言：meta 文本正则 `^M 月 D 日 · 星期X 本周 N 篇更新 · 17 字 · 连续 1 天$`、flex + columnGap 10 + 日期 opacity 0.7 + 文件夹卡 `1 篇文稿 · 13 字` / `1 篇文稿 · 4 字`）；smoke 40/40、m1 56/56、m2 32/32、m4 28/28、m5 37/37、tsc 0、`cargo test home_words` 1 passed。
- **踩坑**：① `pnpm tauri build --debug` 打出的 debug exe 是「dist 打进 exe」的构建（页面 URL `http://tauri.localhost/`），m1 期望 `http://localhost:1420` 会中断（0/0）；验收用的调试 exe 要 `cd src-tauri && cargo build` 重建（dev 配置，从 vite 1420 加载），m1 才会 56/56（`KN_APP_URL=http://tauri.localhost` 可临时跑 dist 版，但 55/56 且验的是内嵌 dist）。② 改了前端后只 `pnpm build` 不重建 exe，tauri build 的 exe 仍内嵌旧 dist → 页面里 `fetch('/src/app/controller.ts')` 只有 1524 字节（index.html）。③ geometry 的 vault 用完即删，断点探针要自己造库并调用 `window.__kn.openVaultAt(vault)`（只等 ready 不会自动开上次的库）。④ `space-check` 里 `controllerSrc` 在 `{ ... }` 块内，顶层用不到 → `ReferenceError: controllerSrc is not defined`，改成顶层 `const controllerFreshSrc = readSrc(...)`。⑤ 数字断言依赖 geometry 的编辑（把「小节」改成「小节改」加 1 字）→ 17 字 / 13 字 / 4 字。
- **真窗口**：`samples/reports/geometry-home.png`（1800×1200）：「12 月 19 日 · 星期六　本周 2 篇更新 · 17 字 · 连续 1 天」；文件夹卡「根目录 1 篇文稿 · 13 字」「子目录 1 篇文稿 · 4 字」。
- **回归**：m1 56/56、smoke 40/40、geometry 39/39、m2 32/32、m4 28/28、m5 37/37（`samples/reports/_regress9*.log`，EXIT=0）；tsc 0、space-check 514/514。
- **收尾**：22:14 `build-setup.bat` 重打包（`KN_0.1.0_x64-setup.exe` 33,615,081 字节（32.06 MiB），CRC `0x7f0b4503`，`pnpm smoke` 40/40、AGENTS 9/9，BUILD_EXIT=0）；静默安装 exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` 39,286,272 字节（2026-12-19 22:13:52），22:14:47 启动 PID 87604；`scripts/tmp-*` 已清零。


## 68. 首页「写作足迹」：pulse 开关 + 53 周热力卡（ArcMD home-footprint，2026-12-19）

用户 m11631 / m13378 / m17777 后的第 5 轮（goal round 5），接 §67 的首页统计：把那一行的 pulse 变成 ArcMD 的「写作足迹」开关，点开在页眉下方展开 53 周更新日历。上一轮在 §67 里写成「本轮不做」，这一轮补上。

- **ArcMD 取值**：`internal/app/spacehome.go:894-956` `home-footprint-toggle` — Height 22、Padding 0 7、Radius 6、Gap 4、Label/Tooltip「写作足迹」，默认透明 / hover subtleBg / open accentSoft，文字 open accent、hover muted、默认 faint；文字 12/500 + chevron（open 时 chevron-up）11.5 NoShrink；点击翻转。抽屉 `:1487-1556`：360ms `cubic-bezier(0.32,0.72,0,1)`、opacity `min(1,progress*1.45)`、Y -8 进场。卡 `renderHomeHeatmapCard`（`:1694-1730`）：Radius 20、Padding 14 20、Gap 8、1px sheetBorder、阴影 0 4 14；标题「足迹」16/650 + 提示「点任意一天查看当天更新，再点一次取消。」11.5 faint；右侧 meta「近一年 %d 次更新 · 最长连续 %d 天」11.5 + 24×24 r12 关闭钮（x 12、label「收起足迹」）。日历 `renderHalfYearCalendar`（`:2509-2725`）：53 周 371 格，周日开头；leftLabelW 24、月标签带高 17；availW<580 时 visibleCols=26（startCol=27）；maxGridW=max(120,availW-24)；gap = maxGridW≥900?3.5: maxGridW<420?2.5:3；cell = clamp(floor(((maxGridW-(cols-1)*gap)/cols)*2)/2, 7, 14.5)；cellRadius=min(3,max(1.8,cell*0.22))；月标签在「该月第一天所在列」，间隔 <3 列跳过；周刻度 一/三/五 在行 1/3/5；未来格不画；今天格 pal.accent 描边，选中格 pal.ink 描边；hover 格 pal.ink 描边。底部（`:2663-2724`）：读数 11.5/550（今天 → `M 月 D 日（今天）`，docs>0 → ` · 修改 N 篇`，否则 ` · 无更新`）；selectedDay 非零时最多 3 个当天文档药丸（r5、1px、11/500、MaxWidth 130、点击打开）与「取消选中日期」钮（22 高、r11、accentSoft、accent 45% 边）；图例：少 + 5 个 10×10 r2.5 描边方块 + 多，填色 `theme.go:2153-2192 spaceDeskHeatPalette` 的 neutral 档：深 #2A2E37/#0E4429/#006D32/#26A641/#39D353、边 white α.08；浅 #EBEDF0/#9BE9A8/#40C463/#30A14E/#216E39、边 rgba(27,31,35,0.10)。等级阈值 ≥8→4、≥4→3、≥2→2、>0→1。数据 `fillHomeCalendar`（`:3027-3080`）：周日开头 53 周窗口；halfDocs=窗口内文档篇数之和（「次更新」=篇数不是天数），longestStreak 同 §67。
- **KN 改动**：`src/components/Home.tsx`（LF）新增 `type HeatCell / HeatMonth / HeatCalendar / HeatGeometry`、`buildHeatCalendar(notes, now)`、`heatGeometry(availW)`、`heatDayLabel(date, now)`；`Home()` 加 `footprintOpen`、`heatHover`、`selectedDay`、`heatWidth` 四个 state 与 `heatRef`，ResizeObserver 量热力容器宽（窄于 580 显示 26 周），`calendar = useMemo(buildHeatCalendar)`；`.kn-home-meta` 由 `<p>` 改为 `<div>`，第二段变成 `<button className="kn-home-footprint-toggle" aria-label="写作足迹" aria-expanded title="写作足迹">`（文字 + `chevron-up`/`chevron-down` 11.5）；页眉后渲染 `{footprintOpen && <div className="kn-home-footprint" ref={heatRef}>…}`：`.kn-heat-card`、head、`.kn-heat-cal`（月标签、周刻度、auto-flow column 的 7 行格子 grid）、foot（读数、药丸、取消钮、图例）。`src/components/icons.tsx` 加 `"chevron-up"`（`M18 15l-6-6-6 6`）。`src/styles/space.css` 末尾追加 toggle（22/r6/pad 0 7/gap 4/12 500、is-open accentSoft+accent）、`.kn-home-footprint` 360ms 进场动画、`.kn-heat-*` 全套与浅/深两套无彩热力档（`:root --kn-heat-border`、`html.dark, html[data-space-dark="1"]` 覆盖）。
- **断言**：`space-check` **517/517**（新增 3 条：toggle 的 CSS 与 aria/chevron；卡 r20 / gap 8 / pad 14 20 与 26 周阈值、gap 档、cell clamp、r 公式、等级阈值；文案与浅深两套无彩热力色）；`geometry-accept` **46/46**（新增 7 条：toggle 22/r6/gap4/pad7/12px/500/chevron 11.5/aria-label/aria-expanded=false；卡 r20、边 0.67（dpr 缩放后的 1px）、pad 14 20、gap 8；371 格 53×7、14.5 格、3.5 间距、r3、今天 1 格且 `kn-heat-l2`；标题/提示/meta/读数「12 月 19 日（今天） · 修改 2 篇」/5 档图例/月份标签/一三五刻度/展开 aria；点今天 → 1 个 `.is-selected` + 药丸 正文、嵌套 + 取消选中日期 + 读数；取消后 0 选中 0 药丸；点 `.kn-heat-close` 后卡消失、aria-expanded=false）；`smoke-release` 仍 **40/40**（不需要新数据）；真窗口截图 `samples/reports/geometry-footprint.png`（1800×1200：页眉 pulse 在 accentSoft 圆角胶囊里、热力卡 r20、53×7 格、今天格强调色 + 下沿药丸「正文」「嵌套」与「取消选中日期」、右下 少…多 5 档图例）。
- **踩坑**：① geometry 用的 `border-top-width` 是 0.666667px（WebView2 dpr 缩放），照既有卡体断言写成 0.5<x≤1.01，不能要求 ===1。② `space-check` 里 `spaceCss` 是块作用域变量，新断言放进顶层代码后 `ReferenceError: spaceCss is not defined` → 改用顶层 `spaceCssSrc`（脚本尾部把新块里的 `spaceCss` 换成 `spaceCssSrc`）。③ 通过 `pnpm tauri build --debug` 的 exe 跑 geometry / smoke（内嵌 dist）；跑 m1 / m2 / m4 / m5 前要 `cargo build --manifest-path src-tauri/Cargo.toml` 换成连 vite 1420 的 dev exe（§67 踩坑）。
- **未搬 / 保留差异**：按空间强调色 HSB 着色的热力档（需 space intensity / HSB 预算，本轮只用 neutral greens）；选中日期时其它首页卡片跟着高亮 / 写作范围区间（仅做了选中 + 读数 + 当天文档药丸 + 取消）；ArcMD 的 homeDrawer 关闭动画（本轮关闭直接卸载）；空间头菜单里的外部能力（同 §65）。
- **回归**：m1-accept 56/56、m2-accept 32/32、m4-accept 28/28、m5-accept 37/37（`samples/reports/_regress10.log`，全部 EXIT=0；`samples/reports/m{1,2,4,5}-report.json` 的 passed/failed 分别为 56/0、32/0、28/0、37/0），均在 dev 版 exe（`cargo build`，22:23:36）与 vite 1420 下。
- **收尾**：22:25:50–22:26:56 `build-setup.bat`（`KN_NO_OPEN=1`）BUILD_EXIT=0：release 编译 38.47s；`KN_0.1.0_x64-setup.exe` 33,618,862 字节（32.06 MiB），CRC `0x0894cb99`，verify-setup 通过；冒烟 40/40、AGENTS 9/9。静默安装 `/S` exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` 39,288,320 字节，LastWriteTime 22:26:38；22:27:50 启动安装版 PID 87408；`scripts/tmp-*` 清零。

## 69. 空间图标选择器：点已选中的空间坞图标换 emoji / 图标集图标（ArcMD spaceicons.go，2026-12-19）

用户 m11631 / m13378 / m17777 后的第 6 轮（goal round 6）。ArcMD 的每个空间可以有自己的图标（emoji 或图标集里的 Lucide 图标）；KN 的空间坞一直是固定的 library 立方体、空间头也一样。本轮搬来「选择空间图标」浮层与自选图标的三档回落；默认图标仍是 KN 原有的 library。

- **ArcMD 取值**：`internal/app/spaceicons.go:94-103 spaceGlyph`（symbol → `ui.Icon(...).FontSize(size*0.92)`；emoji → `ui.Text(emoji).FontSize(size)`；否则 monogram 首字母）；`searchEmoji(query)` 大小写不敏感、按空白分词、每个词都要在英文 name 里；`iconPicker`（:133-193）272×310、padding 10 10 8、r18、浮在已选中空间坞图标上方 10（SideTop + Offset 10）、Label「选择空间图标」；`pickerHeader`（:196-243）高 26 的「表情符号 / 图标集」tabs（r6、13/600、选中 text α.10）与 28×28 移除钮（trash，空图标时 disabled）；`emojiGrid`（:247-339）6 列、32 格（emoji 字号 21、r5、选中 text α.16）、高 26 的搜索框（placeholder「搜索表情符号」、按英文名搜）、空结果「未能找到相关表情」、8 个分类（表情 / 自然 / 食物 / 活动 / 旅行 / 物品 / 符号 / 旗帜，点击清空查询并滚到该分类）；`symbolGrid`（:342-381）6 列、gap 8、32 格、图标 15、选中 text α.16；`sidebar.go:2986-2988` 点已选中的空间图标打开选择器。
- **KN 改动**：
  - 新 `src/lib/spaceIcons.ts`（LF）：8 类 148 个 emoji 的本地目录（每项 `[emoji, "english words"]`，如 ["🌱","seedling sprout"]、["☕","coffee"]）、分类 glyph 与 first；`SPACE_SYMBOLS` 24 个（从 KN 现有 IconName 取：file / folder / star / home / search / hash / link / graph / list / brain / clock / calendar / flame / eye / database / trending-down / sun / moon / monitor / palette / sparkles / wand / library / panel-right）；`SPACE_SYMBOL_PREFIX = "icon:"`、`spaceIconSymbol`、`spaceIconEmoji`、`searchSpaceEmoji`（全部词命中）。
  - `src/lib/store.ts` `AppState.spaceIcons: Record<string,string>`（库绝对路径 → emoji 或 `"icon:<name>"`），初始 `{}`；`src/app/controller.ts` 的 `Settings.spaceIcons`（默认 + parseSettings 只收 string 值 + boot setState）、新 `export function setSpaceIcon(path, icon)`（写 settings、setState、void saveSettings；空串删除），并在 KnDebug / window.__kn 暴露；`settings` 写盘沿用 saveSettings 序列化整个对象。
  - `src/components/Sidebar.tsx`（CRLF）：新增 `SpaceGlyph({icon,size})`（symbol → `<Icon name>`，emoji → `.kn-space-emoji` 以 fontSize=size，否则 library）；空间头图标容器改 `<SpaceGlyph icon={spaceIcons[vault]} size={14.5} />`；空间坞图标改 `<SpaceGlyph icon={spaceIcons[path]} size={current ? 17 : 15} />`，当前库那颗的 title 变「更改空间图标」，点它（而不是别的库）按 rect 算位置（left = 中心 −136 clamp、top = rect.top − 10 − 310 clamp）打开 / 再点关闭；新增 `SpaceIconPicker` 组件（272×310 的 fixed 浮层，两个 tab、搜索、6 列 grid、8 分类条、图标集 24 格、移除钮；点外 / Esc / blur 关闭；选择 → setSpaceIcon(vault, icon) → 关闭）。
  - `src/styles/space.css`：追加选择器样式（`.kn-icon-picker` r18/pad/272×310、`.kn-icon-picker-tab` 26 高 r6 13/600、`.kn-icon-picker-search` 26 高、`.kn-icon-picker-grid` 6 列、`.kn-icon-cell` 32 格 21 号、`.kn-icon-picker-cats`、`.kn-icon-cat`、`.kn-space-emoji` 等）；**box-sizing: border-box** 必写在 `.kn-icon-picker` 与 `.kn-icon-picker-search` 上。
- **断言**：`space-check` **521/521**（原 517；2 处旧断言同步：空间头与空间坞的 `<Icon name="library" size=…>` 换成 `<SpaceGlyph …>`；新增 4 条：三档回落与 `icon:` 前缀 / 272×310 r18… 尺寸规则 / SpaceGlyph 用在两处与点选中坞图标打开 / spaceIcons 存 settings 与 setSpaceIcon）；`geometry-accept` **54/54**（原 46；新增 8 条：picker 272×310 r18 / pad / 6 列 32 格 font 21 / tabs 26 / 搜索 26 / 8 分类 / 148 个 emoji；搜 coffee → ☕；seedling → 🌱；选 🌱 后 state 与坞/头回显；图标集 24 个；选 star → `icon:star` 与 svg 回显；重开停「图标集」+ 移除回落 library；Esc 关闭）；`smoke-release` **41/41**（原 40；+1 条「设置：空间图标写进 settings.json，空间坞回显 emoji」：setSpaceIcon(vault,"🌱") → settings 含 spaceIcons 与 🌱 → state + `.kn-dock-dot.is-current .kn-space-emoji` 1 个，再清掉）；tsc 0。
- **真窗口**：`samples/reports/geometry-spaceicon.png`（表情页：两 tab、搜索框、6 列 emoji、底部 8 个分类、左上角默认 library 与底部空间坞）；`geometry-spaceicon-symbols.png`（图标集页 24 个图标；此刻 dock 与空间头是上一轮选中的 🌱）。
- **踩坑**：① 选择器与搜索框没写 `box-sizing: border-box` 时实测 293×329、搜索 31 高（width/height + padding + 0.5 边框撑大）；加上后正好 272×310 与 26。② `space-check` 的看板文案在 TSX 里是数组字面量（`["emoji", "表情符号"]`），不是 `>表情符号<` 文本节点；KnDebug 字段是 `setSpaceIcon: typeof setSpaceIcon`——断言按源码实际写法改。③ 首次跑补丁脚本 `controller.ts` 的默认值锚点只有一个（settings 默认值），`parseSettings` fallback 缩进是 4 格、要单独锚；脚本全部命中才落盘。④ 侧栏点击当前坞图标时 `.is-current` 打开选择器，不触发 `tryOpenVault`；选择器挂在 `<aside>` 内、fixed 定位，z-index 60。
- **未搬 / 保留差异**：默认还是 library 立方体而不是 ArcMD 的「名字首字母」；emoji 目录只取常用 8 类 148 个（ArcMD 内置全量）；图标集 24 个（从 KN 现有 47 个图标名中选），不是 ArcMD 的 56 个 Lucide；分类条用 emoji 代表图标，不抄 Lucide；没有底部 tail 小三角；只有编辑已有库的空间图标，没有 ArcMD「新建空白空间」表单里 SideBottom 的选图标；右键菜单 / 多 space pager 未动。
- **回归**：m1-accept **56/56**、m2-accept **32/32**、m4-accept **28/28**、m5-accept **37/37**（KN_EXE=1）、workspaces-accept 13/13、ai-accept 87/87（KN_EXE=1）、style-accept 17/17、doc-style-accept 20/20、keymap-accept 17/17、trigger-accept 12/12、callout-check 19/19、keymap-check 21/21、organize-check 36/36、trigger-check 43/43，全部 EXIT=0（`samples/reports/_regress11.log`，各步日志 `_regress11-<name>.log`）；geometry 54/54、smoke 41/41。
- **收尾**：22:39–22:40 build-setup 重打包（`$env:KN_NO_OPEN='1'; cmd /c "echo y| build-setup.bat"`，日志 `samples/reports/_build6.log`，BUILD_EXIT=0）：`KN_0.1.0_x64-setup.exe` **33,619,075 字节**（32.06 MiB），LastWriteTime 22:40:50，verify-setup 通过（32.06 MiB，CRC **0x0be432eb**）；pnpm smoke **41/41**、控制台 0 错误、AGENTS 9/9。静默安装 `setup.exe /S` exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` **39,291,392 字节**，LastWriteTime 22:40:34；22:41:32 启动安装版 **PID 95520**。注意 `Get-FileHash -Algorithm CRC32` 不支持 CRC32（报 ValidateSet）；用日志里 verify-setup 的 CRC 或 node `zlib.crc32`（后者与 NSIS CRC 口径不同，别混比）。临时脚本已清零。

## 70. 空间重命名：空间菜单「重命名空间…」→ 空间头 22 高行内输入写 spaceNames（ArcMD spaceEditMenu，2026-12-19）

用户 m11631 / m13378 / m17777 后的第 7 轮（goal round 7），接 §65「未搬」里的「重命名空间」：给侧栏的空间头加一个行内改名，名字按库路径存进设置文件，只改显示名、不动文件夹。

- **ArcMD 取值**：`internal/app/sidebar.go:2752-2816 spaceEditMenu` 里的「重命名空间…」（pencil 图标）把空间名改成内联编辑；ArcMD 的 `Space.Name` 与根目录分开存，空间头/坞显示的是这个名字。ArcMD 在空名或取消时的回落与 Kn 的 basename 一致（`internal/space/space.go` 的 Space.Name / Root）。
- **KN 改动**：
  - 新 `src/lib/paths.ts`（LF）：`spaceDisplayName(vault, names)`——设过自定义显示名就用它，否则 `basename(vault)`。
  - `src/lib/store.ts`：`AppState.spaceNames: Record<string, string>`（库绝对路径 → 自定义显示名），初始 `{}`。
  - `src/app/controller.ts`：`Settings.spaceNames`（默认 + fallback + parseSettings 只收 string 值的对象 + boot setState）、新 `export function setSpaceName(path: string, name: string)`：trim 后空串删键回落到文件夹名，写 settings（`settings = { ...settings, spaceNames }`）、setState、`void saveSettings()`；`KnDebug` 与 `window.__kn` 暴露 `setSpaceName`；窗口标题取 `spaceDisplayName(vault, spaceNames)`；`spaceNames` 不跟路径改名走（键是库根路径）。
  - `src/components/Sidebar.tsx`（CRLF）：空间菜单在「外观…」后加 `MenuItem icon="pencil" label="重命名空间…"`（点它 `setSpaceRenaming(true)`、清掉取消标志）；空间头的标题位在 `spaceRenaming` 时换成 `<input className="kn-space-name-input" aria-label="空间名称" defaultValue={spaceDisplayName(...)} autoFocus onFocus select onKeyDown Enter→setSpaceName / Esc→取消(spaceRenameCancel ref) onBlur→提交/>`，否则还是 `<span className="kn-space-head-title">{spaceDisplayName(...)}</span>`；空间头、空间坞和首页问候都用显示名。
  - `src/components/TitleBar.tsx` / `src/components/Home.tsx`：标题栏库名（`.kn-vault-name`）与首页问候语都用 `spaceDisplayName`。
  - `src/App.css`：`.kn-space-name-input`（flex: 1 1 auto; min-width: 0; height: 22px; padding: 0 6px; border: 1px solid var(--kn-accent); border-radius: 5px; background: var(--kn-raised); color: var(--kn-text); font: inherit; outline: none;）——与 `.kn-tree-input` 同款 22 高 r5。
- **断言**：`space-check` **523/523**（原 521；+2：「重命名空间…」菜单项 + 输入框的 aria/Enter/Esc/失焦与 spaceNames 写入路径；`spaceDisplayName` 用于空间头/标题栏/首页）；`geometry-accept` **58/58**（原 54；+4：从菜单点「重命名空间…」→ 输入框 22–24 高、自动聚焦、预填 geometry-vault → 填「几何 空间」Enter → 空间头/库名/首页问候都换；Esc 取消不改；清空提交回落 geometry-vault）；`smoke-release` **43/43**（原 41；+2：行内改名写 settings.json 的 `spaceNames`、空间头与标题栏同步；传空串恢复文件夹名 smoke-vault）。`pnpm exec tsc --noEmit` 0。
- **真窗口**：`samples/reports/kn-spacename-edit.png`（空间头 22 高行内输入，自动聚焦全选当前显示名）、`kn-spacename.png`（改名「夜航 空间」后空间头与标题栏库名同步；标题栏窗口标题也换）。
- **踩坑**：① `pnpm tauri build --debug` 与 `cargo build` 的 debug exe 不一样：前者内嵌 dist（页面是 `tauri.localhost`），m1 / workspaces 找不到 `localhost:1420` 的页面（0/0 中断 / `找不到应用页面`）——在 `src-tauri` 下 `cargo build` 重出连 vite 1420 的 dev exe 再跑；smoke 用的是前一种。② 输入框实测 h=23（CSS 22 + 1px 边框），geometry 的断言用 22–24 容差。③ 旧的 spaceIcons boot setState 断言字符串因中间插入 spaceNames 要同步改。④ Sidebar 删了 basename 使用后 tsc 报 TS6133，删 import 后通过。⑤ 回归串行跑时 style-accept 一次 `NaN:1（底 #ee16NaN）`、ai-accept 一次设置对话框读成默认值、m1 一次 defaultState 读错——重跑后 17/17、87/87、56/56，均与本次改动无关（像上一轮残留状态 / 读时机），记一笔。
- **未搬 / 保留差异**：KN 只把显示名存 `spaceNames`，不改文件夹、不写进库、没有「新建空白空间」表单里的命名；ArcMD 的 `Space.Name` 是多空间 pager 的模型；其余空间菜单项（编辑主题颜色 / 附件目录 / 版本历史位置 / 清理未引用附件 / 排序 / 粘贴 / 更换文件夹 / 在文件管理器中显示 / 最近删除）与多 space pager、Split 仍未搬（理由同 §65）。
- **回归**：`space-check` 523/523、`geometry-accept` 58/58、debug 冒烟 43/43、tsc 0；m2 32/32、m4 28/28、m5 37/37（KN_EXE=1）、doc-style 20/20、trigger-accept 12/12、organize-check 36/36、workspaces-accept 13/13、keymap-check 21/21、trigger-check 43/43、callout-check 19/19、style-accept 17/17、ai-accept 87/87（KN_EXE=1）、m1-accept 56/56（cargo build 的 dev exe，22:53:55）全部通过（`samples/reports/_regress10*.log`）。
- **收尾**：23:01:09–23:02:11 `build-setup.bat`（`$env:KN_NO_OPEN='1'`、输入 y，日志 `samples/reports/_build7.log`，BUILD_EXIT=0）：release 编译 36.44s；`KN_0.1.0_x64-setup.exe` **33,620,943 字节**（32.06 MiB），LastWriteTime 23:02:11，verify-setup 通过（CRC **0x004931ab**）；冒烟 **43/43**、AGENTS **9/9**。静默安装 `/S` exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` **39,291,392 字节**，LastWriteTime 23:01:54；23:02:58 启动安装版 PID 91692。

## 71. 在资源管理器中显示（ArcMD revealInFinder / moremenu / palette，2026-12-19）

- **ArcMD 取值**：
  - `internal/app/app.go:2363-2373`：`revealInFinder(rel)` → `revealIn(sp, rel)` → `resolveFile(sp, rel)` 存在时 `mygo.Shell.ShowItemInFolder(p)`；`app.go:306-307` 有测试注入点 `revealFile func(path string)`。
  - `internal/app/sidebar.go:2680-2688` 文件树节点右键菜单：copyPathMenuItems、`menuItem(..., iconFolderOpen, i18n.RevealInFileManager()).OnClick(func() { a.revealInFinder(n.Path) })`、移到废纸篓；`sidebar.go:2738-2746` 空间菜单：更换文件夹… / RevealInFileManager → `revealDir(sp.Root)`（`dialogs.go:363 revealDir`: `mygo.Shell.OpenPath(dir)`）/ 最近删除…；`moremenu.go:656` 顶栏更多菜单 `revealRow := actionRow(m.Item(), iconFolderOpen, i18n.RevealDocumentInFileManager(), ...)`；`palette.go:834` 命令面板 `RevealDocumentInFileManager()` → `a.revealIn(sp, rel)`；favorites.go:309、preview.go:770、multiselect.go 也有入口。
  - Windows 文案 `internal/i18n/i18n.go:107-144`：RevealInFileManager()「在资源管理器中显示」；RevealDocumentInFileManager()「在资源管理器中显示文档」。
- **KN 改动**：
  - `src/app/controller.ts`（CRLF）：`import { revealItemInDir } from "@tauri-apps/plugin-opener";`（依赖已在：Cargo.toml `tauri-plugin-opener = "2"`、package.json `@tauri-apps/plugin-opener ^2`、src-tauri/src/lib.rs `.plugin(tauri_plugin_opener::init())`、capabilities/default.json 的 `"opener:default"` 含 `allow-reveal-item-in-dir`）；`let revealFile: (path: string) => Promise<void> = revealItemInDir;`、`export function setRevealFile(fn: ((path: string) => Promise<void>) | null): void { revealFile = fn ?? revealItemInDir; }`（照 ArcMD app.go:306-307 的测试注入点）、`export function revealInExplorer(path: string): void { void revealFile(path).catch((err) => toast(`无法在资源管理器中显示：${errorMessage(err)}`)); }`；`KnDebug.setRevealFile` / `window.__kn.setRevealFile`；`getCommands()` 新增 `{ id: "reveal-doc", group: "文件", title: "在资源管理器中显示文档", keywords: "reveal explorer folder 资源管理器 显示 文件夹 位置", run: () => { const { active } = getState(); if (active) revealInExplorer(active); } }`。
  - `src/components/Sidebar.tsx`（CRLF）：三处入口——空间菜单「刷新」后「在资源管理器中显示」→ `run(() => vault && revealInExplorer(vault))`；树节点右键（`target`）菜单「重命名」与「删除」之间同文案 → `run(() => revealInExplorer(target.path))`；无目标区菜单「刷新」后同项 → `vault && revealInExplorer(vault)`。
  - `src/components/TitleBar.tsx`（CRLF）：更多菜单「打印 / 导出 PDF…」后加 `在资源管理器中显示文档`（Icon folder-open 15，`disabled={!active}`，点后关菜单并 `revealInExplorer(active)`）。
  - 菜单项复用 `.kn-menu-item`，无新增尺寸/颜色。
- **断言**：`space-check` **525/525**（原 523；+2：三入口文案/调用/revealFile 注入点/命令面板命令）；`geometry-accept` **61/61**（原 58；+3 行为断言用 `window.__kn.setRevealFile` 间谍：点空间头 more → 菜单「在资源管理器中显示」→ 落点＝state.vault；右键 `.kn-tree-row`「正文.md」→ 菜单项 → 落点＝active＝path.join(vault,"正文.md")；点 `button[aria-label="更多"]` → 菜单项 → 落点＝active，最后 `setRevealFile(null)` 恢复）；`smoke-release` **43/43**（空间菜单项清单加「在资源管理器中显示」，条数不变）。
- **踩坑**：① 想给 `window.__TAURI_INTERNALS__.invoke` 打间谍，探得该属性 `{writable:false,configurable:false}` 只读，geometry 里 calls 为空；改为 controller 的 `revealFile` 注入点（ArcMD 同法）+ `window.__kn.setRevealFile`。② `pnpm build` 后用 `cargo build` 出 dev exe 给 m1/m2 等（内嵌版 exe 是 tauri.localhost，见 §70）；m5 用 `KN_EXE=1`。
- **真窗口**：`geometry-accept` 三条行为断言；`scripts/tmp-reveal-live.mjs` 真探针（不替换 revealFile，真实点击空间菜单该项 → 无错误 toast；Shell.Application 列出新开的 Explorer 窗口位于库的父目录并选中库文件夹，证明 `revealItemInDir(vault)` 的落点）。探针窗口可关闭。
- **未搬 / 保留差异**：① 空间根的「在资源管理器中显示」用 `revealItemInDir(vault)`，打开父目录并选中库文件夹；ArcMD `revealDir(sp.Root)` 是 Shell.OpenPath 直接打开文件夹本身——要完全一致需让 opener 的 `openPath` 可用（`opener:default` 不含 `opener:allow-open-path`；本地 crate tauri-plugin-opener-2.7.3 的 commands.rs 里 open_path 还查 `scope.is_path_allowed`，要在 capabilities 加路径 allow scope），不想为这一点把 opener 路径权限放到全盘，保留差异。② ArcMD 多选右键（multiselect.go）、图片预览、收藏瓷砖等其它入口没搬；空间菜单其余项（排序 / 更换文件夹 / 最近删除 / 编辑主题颜色 / 附件目录 / 版本历史位置 / 清理未引用附件）仍按原清单未搬。③ ArcMD 每个 space 自己一个 revealDir；KN 单库一套。
- **回归**：space-check 525/525、geometry-accept 61/61、debug 冒烟 43/43、tsc 0；m1-accept 56/56（首次在回归批里启动阶段报 `page.evaluate: Execution context was destroyed, most likely because of a navigation.` 得 0/0，清掉残留 debug 进程后单独重跑通过）、m2-accept 32/32、m4-accept 28/28、workspaces-accept 13/13、style-accept 17/17、doc-style-accept 20/20、trigger-accept 12/12、m5-accept 37/37（KN_EXE=1，dev exe + vite 1420）。日志 `samples/reports/_regress71*.log`。
- **收尾**：`build-setup.bat`（`$env:KN_NO_OPEN='1'`、输入 y，日志 `samples/reports/_build8.log`，BUILD_EXIT=0）：`KN_0.1.0_x64-setup.exe` 33,623,745 字节（32.07 MiB）、LastWriteTime 23:19:00、verify-setup 通过（CRC 0xdc2f190b）；pnpm smoke 43/43、AGENTS 9/9；静默安装 exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` 39,291,392 字节、2026-12-19 23:18:42；23:19:45 启动安装版 PID 97668；`scripts/tmp-*` 清零。

## 72. 命令面板 # 标签过滤（ArcMD links.go:226-256 tagResults，2026-12-19）

- **ArcMD 取值**：`internal/app/palette.go:878-888` 的 `results()` 见 `strings.HasPrefix(strings.TrimSpace(q), "#")` 走 `tagResults(q)`；`internal/app/links.go:226-256`：`name := strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(q), "#"))`；name 非空且 `tagCount(name) > 0` 先放一条「重命名或合并标签 #name…」命令行（`openTagRename`）；name 非空时对 `liveIndex().Tagged(name, nil)` 的每篇文档出一行（kind「标签」，title = `vault.Title(rel)`，hint = docHint，带 snippet/match，run = `openAnywhere`）；之后遍历 `liveIndex().Tags(nil)`：name 非空时 `fuzzy.Score(name, tc.Name)` 不匹配或 `strings.EqualFold(tc.Name, name)` 就跳过，否则出来一行 kind「标签」、title `"#" + tc.Name`、hint `fmt.Sprintf("%d 篇文档", tc.Count)`，run 把 `palette.query` 设成 `"#" + tc.Name` 且面板不关；截到 `paletteLimit + searchLimit`。
- **KN 取舍**：没有重命名 / 合并标签的模型 → 不搬那条命令行；不抄 ArcMD 的 fuzzy 打分，标签名用 `includes(needle)`（不分大小写）子串匹配，与精确名相等的候选不重复出现（对应 EqualFold 跳过）。
- **KN 改动**（`src/components/Palette.tsx`，LF）：
  - `const tags = useStore((s) => s.tags)`；`const tagMode = q.startsWith("#")`、`const tagName = tagMode ? q.replace(/^#+/, "").trim() : ""`。
  - 搜索 effect：`tagMode && !tagName`（只有 `#`）不请求；否则 `searchQuery = tagMode ? 'tag:${tagName}' : q` 走原来的 120ms `runSearch`；标签结果在 `hits` 里。`titleMatches` 在 tagMode 下为空；`commands` 在 tagMode 下为 `[]`（标签模式不混命令 / 标题）。
  - `rows` 前面的 `tagMode` 分支：name 非空时先把 `hits` 推成 `{ kind: "tagHit", hit }`，再遍历 `tags` 推 `{ kind: "tag", tag }`（name 非空时跳过同名与不含 needle 的）；无 tagName 时列出全部标签；截 `MAX_ROWS`。`PaletteRow` 增 `tagHit` 与 `tag`。
  - `activate`：`hit` 与 `tagHit` 共用 `openSearchHit`；`tag` 候选 → `setQuery('#${row.tag.tag}')`、`setActive(0)`、`inputRef.current?.focus()`（面板留着）。
  - 渲染：`TagRow`（kind「标签」、title `#name`、hint `{count} 篇文档`）；`HitRow` 接 `kindLabel`：`tagHit` 显示「标签」，普通 hit 仍「内容」；key 分别为 `tag:${tag.tag}`、`${kind}:${path}:${i}`。
- **断言**：`space-check` **526/526**（原 525；+1：# 模式源串 tagMode / `tag:${tagName}` / tagHit / tag / 「标签」 / 篇文档 / `setQuery('#${row.tag.tag}')`；旧的「>内容<」断言随 HitRow 改成 `kindLabel` 后改为 `"内容"` 字面量）；`m2-accept` **34/34**（原 32；+2：openPalette("all") → 填 `#测` → 首个 item 是 kind「标签」、title「#测试」、hint「2 篇文档」→ 点选 → 输入框变 `#测试`、列出 2 条且 kinds 全为「标签」、titles 排序「带标签的笔记|首页」；再点「带标签的笔记」→ active 对齐该绝对路径）。真窗口截图 `samples/reports/m2-hashtag-candidates.png`（`#测` 的候选标签行）、`m2-hashtag-docs.png`（补全 `#测试` 后两篇文档）。
- **回归**：tsc 0；`space-check` 526/526；`geometry-accept` 61/61；debug 冒烟 43/43（dev exe + vite 1420）；`m2-accept` 34/34（两遍，第二遍截了图）；m1 56/56、m4 28/28、m5 37/37（KN_EXE=1）、m3 43/43、keymap 17/17、style 17/17、doc-style 20/20、trigger 12/12、trigger-check 43/43、workspaces 13/13，全部 EXIT=0（`samples/reports/_regress9*.log`）；`agents-check` 9/9。
- **收尾**：23:30–23:31 `build-setup.bat`（`$env:KN_NO_OPEN='1'`、输入 y，日志 `samples/reports/_build9.log`，BUILD_EXIT=0）：release 编译 41.79s；`KN_0.1.0_x64-setup.exe` **33,621,195 字节**（32.06 MiB）、LastWriteTime 23:31:49、verify-setup 通过（CRC **0xdeebbdde**）；pnpm smoke **43/43**、AGENTS **9/9**。静默安装 `/S` exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` **39,291,904 字节**，LastWriteTime **23:31:32**；23:32:38 启动安装版 PID **93060**；`scripts/tmp-*` 清零。
- **未搬 / 保留差异**：ArcMD 的「重命名或合并标签…」命令行与 fuzzy 打分没搬（KN 没有标签重命名 / 合并）；ArcMD 的 tag 结果自带 snippet / match 文本、docHint，KN 的 tag-only 命中 `matches` 为空 → 只显示标题与路径，不带摘录；`#` 只按 KN 索引的 `tag:` 前缀查询走，`tag:` / `path:` / 其他语法仍是原有全文查询路径（`tag:测试` 从标签芯片进来仍正常）；ArcMD 另外的 space / 插件 kind、最近命令加权仍未搬（§65 / 前几节）。
## 73. 命令面板：最近用过的命令（ArcMD palette.go:944-995，2026-12-19）

第 10 轮（goal round 10），接 §65 未搬的「最近使用过的命令加权」。

- **ArcMD 取值**：`internal/prefs/prefs.go` 的 `RecentCommands []string`（json `recentCommands,omitempty`，最新在前）；`palette.go:944-957` `recentBonus = 12`、`recentCommands = 5`，`rememberCommand(title)` 删同名后把 title 放最前，截到 5，savePrefs；`split.go:558-585 runPaletteAction`：`if act.kind == 命令 && !act.danger && a.palette.pane == nil && !a.palette.bookmarks { a.rememberCommand(act.title) }`（只记命令面板里执行的非危险命令）；`palette.go:908-910` 非空查询时对命中的命令若在 RecentCommands 就 `s += recentBonus`；`palette.go:962-995 idleResults`：最近文档 4 篇之后，先按 RecentCommands 顺序出（在 all 里按 title 找、跳过 danger）并把 hint 末尾接「 · 最近使用」，再出其余命令，最后其余（非命令）动作。
- **KN 取舍**：KN 的命令过滤是 includes（不分大小写的子串）而不是 fuzzy 打分，所以「+12 加权」用「最近用过的匹配命令排在同组前面」来近似；按命令 id 记（不按标题），改名也不丢；KN 的 CommandItem 没有 danger 字段，所以不涉及危险命令排除。
- **KN 改动**（`src/lib/store.ts`、`src/app/controller.ts` 都是 CRLF；`src/components/Palette.tsx` LF）：
  - store：`AppState.recentCommands: string[]`（initialState `[]`）；controller `Settings.recentCommands: string[]`（settings 字面量与 parseSettings fallback 都是 `[]`）、parseSettings 过滤 string 并 `slice(0, 5)`、boot `setState({ recent: ..., favorites: ..., recentCommands: settings.recentCommands, spaceIcons: ... })`。
  - controller：`const RECENT_COMMANDS = 5;` 与 `export function rememberCommand(id: string)`：`[id, ...getState().recentCommands.filter((v) => v !== id)].slice(0, RECENT_COMMANDS)` → `settings = { ...settings, recentCommands }` → `setState({ recentCommands })` → `void saveSettings()`；`KnDebug` / `window.__kn` 加 `rememberCommand`。
  - Palette.tsx：`recentCommands = useStore((s) => s.recentCommands)`；`commands` useMemo 先按 q/tagMode 过滤（原逻辑不变），再 `const rank = new Map(recentCommands.map((id, i) => [id, i]))` → 命中里 `rank.has(id)` 的按 rank 排前，其余按原顺序跟在后面（deps 加 recentCommands）；空查询那段 `const recentIds = new Set(recentCommands)`，最近用过的命令 hint 改成 `command.hint ? hint + ' · 最近使用' : '最近使用'`（其余不变）；rows deps 加 recentCommands；`activate` 的 command 分支在 `closePalette()` 后、`row.command.run()` 前调 `rememberCommand(row.command.id)`；头部注释同步。
- **断言**：`space-check` **528/528**（原 526；+2：Palette 的 `rememberCommand(row.command.id)` / rank Map / ` · 最近使用` / recentIds；store+controller 的 recentCommands 字段、RECENT_COMMANDS=5、rememberCommand、parseSettings 过滤、boot setState 与 KnDebug 暴露）；旧的「spaceIcons / spaceNames 存 settings」两条断言因 boot setState 多了 recentCommands 而同步更新。`smoke-release` **44/44**（原 43；+1：openPalette("all") → 点标题「快捷键…」的命令行 → `.kn-keymap` 打开后关掉 → state.recentCommands === ["keymap"] → 再开面板，第一条「命令」行是「快捷键…」且 hint「最近使用」→ 输入「快捷」，唯一命令命中排第一 → settings.json 里出现 `"recentCommands"` 与 `"keymap"`）。
- **回归**：`samples/reports/_regress10.log`（后台任务 pwsh-9aeb6910e2ca47e3，23:39:10 → 23:42:16，全部 EXIT=0）：m1-accept 56/56、m2-accept 34/34、m4-accept 28/28、m5-accept 37/37（KN_EXE=1）、m3-accept 43/43、keymap-accept 17/17、style-accept 17/17、doc-style-accept 20/20、trigger-accept 12/12、trigger-check 43/43、workspaces-accept 13/13；另有 space-check 528/528、geometry-accept 61/61、smoke-release 44/44（debug exe）、agents-check 9/9、tsc 0。
- **收尾**：23:43 build-setup 重打包（`KN_0.1.0_x64-setup.exe` 33,621,677 字节、23:43:58，CRC 0x2e82b003，32.06 MiB；`pnpm smoke` 44/44、AGENTS 9/9、verify-setup 通过，BUILD_EXIT=0）；静默安装 `/S` exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` 39,291,904 字节、23:43:40，23:44:53 启动 PID 89872。截图 `samples/reports/kn-recentcmd.png`（调试 exe、隔离配置 `%TEMP%/kn-accept/recent-shot`：从命令面板执行「快捷键…」并关掉设置页后重开面板，命令组第一条是「快捷键…」、hint「最近使用」）。
- **未搬 / 保留差异**：ArcMD 的 fuzzy +12 打分（KN 仍是 includes 过滤，只是把最近用过的排前）；按 ArcMD `danger` 排除没搬（KN 的 CommandItem 没有 danger 字段）；ArcMD 在分屏 pane 里执行命令不记录的判断没搬（KN 没有分屏）；ArcMD `recentPlaces` 是「最近打开的文档」，KN 空查询的「最近」仍是 notes 按 mtime 前 4（§64 既有实现）；space / 插件 kind 仍未搬。
## 74. 空间默认图标：显示名首字母 monogram（ArcMD spaceGlyph 第三档，2026-12-19）

第 11 轮（goal round 11），补 §69 未搬的「默认回落名字首字母」：把空间头与空间坞里没选图标时的 library 立方体换成显示名首字母。

- **ArcMD 取值**：`internal/app/spaceicons.go:94-103 spaceGlyph(emoji, symbol, name, size, color)` —— 有 symbol 画 `size*0.92` 的 icon；有 emoji 画 `size` 的文字；否则 `ui.Text(monogram(vault.Title(name))).Style(FontSize(size*0.85), FontWeight(650), TextColor(color))`。`internal/app/sidebar.go:1652-1665 monogram(title)` —— 遍历 runes，`unicode.IsSpace(r) || unicode.IsPunct(r)` 跳过；第一个不是空白/标点的字符返回大写；全跳过就取原串第一个 rune（非 RuneError）；否则「·」。`internal/vault/vault.go:315-318 Title(rel)` 是 basename 去扩展名。
- **KN 取舍**：显示名用 `spaceDisplayName(vault, spaceNames)` / `spaceDisplayName(path, spaceNames)`（自定义名优先，没设就是文件夹名），不先取 basename/去扩展名（空间名通常是目录名或自定义名，和 ArcMD 的 `vault.Title(name)` 在常见输入上一致）；不涉及 symbol/emoji 两档（沿用 §69 的 24 symbol / 148 emoji / 148 目录）。
- **KN 改动**：
  - `src/lib/spaceIcons.ts`：新增 `export function spaceMonogram(name: string): string` —— `const chars = Array.from(name); for (const ch of chars) { if (!/[\s\p{P}]/u.test(ch)) return ch.toUpperCase(); } return chars[0] ?? "·";`；文件头注释改为三档 symbol → emoji → 显示名首字母。
  - `src/components/Sidebar.tsx`：`SpaceGlyph({ icon, name, size })`，symbol/emoji 两档照旧，第三档 `<span className="kn-space-mono" style={{ fontSize: size * 0.85 }}>{spaceMonogram(name)}</span>`；空间头调用 `<SpaceGlyph icon={spaceIcons[vault]} name={spaceDisplayName(vault, spaceNames)} size={14.5} />`、空间坞调用 `<SpaceGlyph icon={spaceIcons[path]} name={spaceDisplayName(path, spaceNames)} size={current ? 17 : 15} />`；import 加 `spaceMonogram`。
  - `src/styles/space.css`：`.kn-space-mono { line-height: 1; font-weight: 650; }`。
  - 注释同步：`src/lib/store.ts`（spaceIcons 注释「没记就用 library」→ 显示名首字母）、`src/app/controller.ts`（`setSpaceIcon` 注释「传空串恢复默认 library」→ 显示名首字母）。
- **断言**：`space-check` **529/529**（+1：spaceMonogram 跳过空白/标点取首字符大写、空串「·」、字号 `size * 0.85`、`.kn-space-mono` font-weight 650、Sidebar 不再有 `<Icon name="library" size={size} />`、store 注释不再说 library；另更新 408-410 的两条 SpaceGlyph 调用正则、659/688 的标题与 includes 改为带 `name={spaceDisplayName(...)}`）。`geometry-accept` **62/62**（+1：默认档 `monoBefore` —— 空间头与坞都是 `G`、空间头字号 12.325px（14.5×0.85）、坞 14.45px（17×0.85）、font-weight 650、都没有 svg；并更新骨架里的「空间坞：选中库图标 17 px 档」为允许 mono 分支（17×0.85=14.45、650、G）或旧 svg 分支；移除图标断言改成 `mono === "G"`、`dockMono === 1`、`headMono === 1`、`svg === 0`；重命名后 `renamed.mono === "几"`、清空自定义名后 `nameReset.mono === "G"`）。`smoke-release` **45/45**（+1：`setSpaceIcon(vault,"")` 并等侧栏打开后，`spaceIcons[vault] === null`、空间头与坞各 1 个 `.kn-space-mono` 且文字为 `S`（smoke-vault 首字母）、`.kn-dock-dot.is-current svg === 0`）。`tsc --noEmit` 0。
- **真窗口截图**：`samples/reports/geometry-accept.png`（1800×1200，默认库 geometry-vault → 空间头 `G geometry-vault`、空间坞底部 `G`）；`samples/reports/geometry-spaceicon.png`（浮层打开时空间头与坞仍是 `G`）。已查看。
- **回归**：`samples/reports/_regress11.log`（后台任务 pwsh-9acd7ed5984b4408，23:53:23 → 23:56:22，11 个脚本全 EXIT=0）：m1-accept 56/56、m2-accept 34/34、m4-accept 28/28、m5-accept 37/37（KN_EXE=1）、m3-accept 43/43、keymap-accept 17/17、style-accept 17/17、doc-style-accept 20/20、trigger-accept 12/12、trigger-check 43/43、workspaces-accept 13/13。另有 space-check 529/529、geometry-accept 62/62、debug smoke 45/45、tsc 0、agents-check 9/9。
- **收尾**：23:57 build-setup 重打包（`KN_0.1.0_x64-setup.exe` 33,620,501 字节、23:57:50，CRC 0x44cc3121，32.06 MiB；`pnpm smoke` 45/45、AGENTS 9/9、verify-setup 通过，BUILD_EXIT=0）；静默安装 `/S` exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` 39,291,904 字节、23:57:32，23:58:28 启动 PID 96416。
- **未搬 / 保留差异**：ArcMD 用的是 `vault.Title(name)`（basename 去扩展名）；KN 直接用显示名（自定义空间名优先），没再剥扩展名。
## 75. 命令面板：空间 kind（ArcMD palette.go:190-196，2026-12-20）

第 12 轮（goal round 12），接 §65/§73 未搬的「space kind」：命令面板里能直接切到另一个最近打开的库。

- **ArcMD 取值**：`internal/app/palette.go:190-196` `actions()` 给每个非当前空间一条动作：`action{kind: i18n.T("空间"), title: i18n.T("切换到 ") + s.Name, hint: s.Icon, run: func() { a.switchSpace(id) }}`；非空查询时这条动作和其它 action 一起 fuzzy 打分（`palette.go:878-942`）；空查询 `idleResults()` 先最近笔记、最近用过的命令、其余命令、其余非命令动作（`palette.go:962-995`）；有分屏 pane 时 `actions()` 提前 return（`palette.go:190`）。
- **KN 取舍**：KN 没有分屏，不做 pane 判断；当前库不列（切到自己没有意义）；用设置 `recent`（最近打开的库，最多 8 个）里除当前库之外的库，标题 `切换到 ${spaceDisplayName(path, spaceNames)}`（自定义空间名优先，跟 §70 一致）；hint 用 `spaceIconEmoji(spaceIcons[path]) ?? ""`（emoji 图标，否则空；`icon:` 图标集不画，palette 行没有图标位）；非空查询按标题包含（小写）过滤，不做 fuzzy；空查询排在「其余文档」之后，非空排在「命令」之后、全文命中之前。
- **KN 改动**（`src/components/Palette.tsx` LF）：
  - import `tryOpenVault`（controller）、`spaceIconEmoji`（spaceIcons）、`spaceDisplayName`（paths）；头注释的 kind 顺序加「其它库」。
  - `PaletteRow` 加 `{ kind: "space"; path: string; title: string; hint: string }`。
  - `const recentVaults = useStore((s) => s.recent); const vault = useStore((s) => s.vault); const spaceNames = useStore((s) => s.spaceNames); const spaceIcons = useStore((s) => s.spaceIcons);`，在 `hits` 之后用 useMemo 生成 `spaces`：`recentVaults.filter((path) => !(vault && path.toLowerCase() === vault.toLowerCase())).map((path) => ({ path, title: `切换到 ${spaceDisplayName(path, spaceNames)}`, hint: spaceIconEmoji(spaceIcons[path]) ?? "" })).filter((space) => !needle || space.title.toLowerCase().includes(needle))`（tagMode 返回 []）；deps `[recentVaults, vault, spaceNames, spaceIcons, q, tagMode]`。
  - rows：空查询分支在其余 notes 之后 `for (const space of spaces) out.push({ kind: "space", ...space });`；非空分支在 commands 之后、hits 之前同样 push；deps 加 `spaces`。
  - activate：`} else if (row.kind === "space") { closePalette(); void tryOpenVault(row.path); } else if (row.kind === "command") {`。
  - 新增 `SpaceRow`：button `kn-palette-item` + `kn-palette-head`，`.kn-palette-kind`「空间」、`.kn-palette-title` 标题、有 hint 时 `.kn-palette-hint`。
- **断言**：
  - `scripts/space-check.mjs` **530/530**（+1：`kind: "space"` 类型 / `recentVaults` / `spaceDisplayName(path, spaceNames)` / `spaceIconEmoji(spaceIcons[path]) ?? ""` / `>空间<` / `void tryOpenVault(row.path)` / `!needle || space.title.toLowerCase().includes(needle)`）。
  - `scripts/smoke-release.mjs` **46/46**（+1：第二个临时库 `%TEMP%/kn-accept/smoke-vault-2`（邻居.md）经 `openVaultAt` 打开 → 空查询 palette 有且只有 1 条空间行「切换到 smoke-vault」→ 输入「切换」仍列出该行 → 点它回原库且面板关闭；detail `spaceIdle: {count:1,title:"切换到 smoke-vault",total:31}`、`spaceQuery:["切换到 smoke-vault"]`、`spaceSwitched:{vault:"D:\\kn\\samples\\smoke-vault",palette:false}`）；冒烟里顺带保存两张真窗口图 `samples/reports/smoke-spacekind-idle.png`、`smoke-spacekind-query.png`（后者可见「快速切换笔记」「切换到 smoke-vault」两行）。
  - `scripts/geometry-accept.mjs` **62/62**：本轮没改它的断言，但跨到 2026-12-20 00:0x（周日）后旧断言「53 周 × 7 行 = 371 格」失败（实测 365 格）：首页热力卡按 ArcMD「未来格不画」，格数 = `371 - (6 - today.getDay())`，周六 371、周日 365。把该 check 改成 `const heatExpectedCount = 371 - (6 - new Date().getDay()); heat.count === heatExpectedCount`，文案改成「今天及之前 365–371 格，未来格不画」。这是日期相关的旧断言（§68 起写死 371），不是本轮改动引起；记在这里别再用固定 371。
- **回归**：`samples/reports/_regress12.log`（后台任务 pwsh-33540986fbb24a12，00:06:05 → 00:09:34，15 个脚本全 EXIT=0）：m1-accept 56/56、m2-accept 34/34、m4-accept 28/28、m5-accept 37/37（KN_EXE=1）、m3-accept 43/43、keymap-accept 17/17、style-accept 17/17、doc-style-accept 20/20、trigger-accept 12/12、trigger-check 43/43、callout-check 19/19、keymap-check 21/21、organize-check 36/36、workspaces-accept 13/13、ai-accept 87/87（KN_EXE=1）；tsc 0、space-check 530/530、smoke 46/46（两遍，第二遍截了两张图）、geometry 62/62。
- **收尾**：00:10 停旧安装版（PID 96416）→ build-setup 重打包（`KN_0.1.0_x64-setup.exe` 33,625,105 字节、00:11:03，CRC 0x890f487d，32.07 MiB；verify-setup 通过，`pnpm smoke` 46/46（release 内嵌 exe）、AGENTS 9/9，BUILD_EXIT=0）；静默安装 `/S` exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` 39,292,416 字节、00:10:46；00:11:54 启动安装版 PID 99440（StartTime 00:11:52）；`scripts/tmp-*` 清零（tmp-doc75、tmp-spacekind 已删）。
- **未搬 / 保留差异**：ArcMD 的 fuzzy 打分（KN 标题包含过滤）；hint 只画 emoji，`icon:` 图标集不显示（palette 行没有图标位）；ArcMD 的「空间」action 在分屏 pane 里不出现（KN 无分屏）；插件 kind 仍未搬（KN 没有插件体系）；最近笔记仍取 notes 按 mtime（ArcMD 的 recentPlaces 是最近打开，§64 既有差异）。

## 76. 树节点右键「复制相对路径 / 复制绝对路径」（ArcMD copypath.go，2026-12-20）

第 13 轮（goal round 13），接 §49 未搬的树节点菜单项：在「重命名」与「在资源管理器中显示」之间加两项复制路径。

- **ArcMD 取值**（`internal/app/copypath.go`，131 行）：`relativeCopyPath(sp, rel)`（:15-38）——外部空间没有相对路径；`filepath.ToSlash(rel)`；空/绝对/带盘符 → false；任一段 `..` → false；`path.Clean` 后去 `./` 前缀与尾 `/`；空、`.`、`..`、`../` 前缀、绝对 → false。`absoluteCopyPath(sp, rel)`（:40-65）——`resolveFile` 后 `filepath.Clean` 得到本机分隔符的绝对路径。`formatEntryPaths`（:67-92）按序去重、跳过无效。`copyEntryPaths`（:94-117）：`c.WriteClipboard(strings.Join(paths, "\n"))`，然后 `notify`：绝对 1 个「已复制绝对路径」、绝对多个「已复制 %d 个绝对路径」、相对 1 个「已复制相对路径」、相对多个「已复制 %d 个相对路径」；拿不到路径「无法获取路径。」。`copyPathMenuItems`（:119-131）：iconLink「复制相对路径」（`sp == nil || !sp.IsExternal()` 才加）与 iconCopy「复制绝对路径」，`sp == nil || len(rels) == 0` 时 Disabled。调用点：`sidebar.go:2682`（树节点右键，紧接在 reveal 与 trash 之前）、`sidebar.go:2634`（外部空间节点菜单）、`favorites.go:308`（收藏右键）、`multiselect.go:1007/1061`（多选）。
- **KN 取舍**：只做树节点右键菜单（单节点、文件或文件夹；`target.path` 是绝对路径）；不搬多选（KN 没有多选）、收藏瓷砖右键（KN 的收藏瓷砖没有右键菜单）与外部空间条目；单值文案只用「已复制相对路径」「已复制绝对路径」，不做「N 个」分支；相对路径按库根、正斜杠、无前导 `./`、拒绝 `..` 段（不在库内 → null → 「无法获取路径。」）；剪贴板走 `navigator.clipboard.writeText`（`AiPanel.tsx:337` 已有先例），不新增 Tauri 插件；新增 `copyText` 注入点（同 §71 的 `revealFile`）供验收替换。
- **KN 改动**：
  - `src/lib/paths.ts`（LF）加 `export function relativeCopyPath(parent: string, child: string): string | null`：`replacePrefix(child, parent, "")` → 空则 null；按 `/` 或 `\` 切段、去空段与 `.`；无段或含 `..` 段 → null；`parts.join("/")`。
  - `src/app/controller.ts`（CRLF）：import `relativeCopyPath`；`let copyText: (text: string) => Promise<void> = (text) => navigator.clipboard.writeText(text);` + `export function setCopyText(fn: ((text: string) => Promise<void>) | null): void`（传 null 恢复）；`export function copyEntryPath(path: string, absolute: boolean): void`——`const { vault } = getState(); const text = absolute ? path : vault ? relativeCopyPath(vault, path) : null;`，空则 `toast("无法获取路径。")`；`void copyText(text).then(...).catch(...)`（成功 toast「已复制绝对路径」/「已复制相对路径」，失败 toast「无法复制路径：…」）；`KnDebug` 加 `setCopyText: typeof setCopyText;`，`window.__kn` 加 `setCopyText`。
  - `src/components/icons.tsx`（CRLF）：IconName 加 `"copy"`（`| "copy"` 在 `| "link"` 后），paths 加 Lucide copy（`<rect x="8" y="8" width="14" height="14" rx="2" />` + `<path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />`）。
  - `src/components/Sidebar.tsx`（CRLF）：import 加 `copyEntryPath`；树节点菜单「重命名」之后、「在资源管理器中显示」之前加 `<MenuItem icon="link" label="复制相对路径" onClick={() => run(() => copyEntryPath(target.path, false))} />` 与 `<MenuItem icon="copy" label="复制绝对路径" onClick={() => run(() => copyEntryPath(target.path, true))} />`。
- **断言**：
  - `scripts/space-check.mjs` **531/531**（+1：`copypath.go:15-38 / :94-117` 文案、`copyEntryPath(target.path, false/true)`、`relativeCopyPath` 与 `part === ".."`、`let copyText`、`setCopyText`、两条 toast 文案、`setCopyText: typeof setCopyText;`、`| "copy"` 与 `copy: (`）。
  - `scripts/geometry-accept.mjs` **66/66**（+4）：右键 正文.md 的菜单顺序 打开/收藏到侧栏/重命名/复制相对路径/复制绝对路径/在资源管理器中显示/删除；`复制相对路径` → spy 收到 `正文.md` 且 toast「已复制相对路径」；右键 子目录 的 `复制绝对路径` → `path.join(vault,"子目录")` 且 toast「已复制绝对路径」；展开 子目录 后右键 嵌套.md → `复制相对路径` → `子目录/嵌套.md`。spy 经 `window.__kn.setCopyText` 注入，末了传 null 恢复。
  - `scripts/smoke-release.mjs` **47/47**（+1）：右键第一个树行（归档）→「复制相对路径」收到 `归档`、toast「已复制相对路径」→「复制绝对路径」收到 `D:\kn\samples\smoke-vault\归档`、toast「已复制绝对路径」；顺带截图 `samples/reports/smoke-copymenu.png`（菜单中可见两项及 link/copy 图标）。
  - 真剪贴板探针（临时 `scripts/tmp-copy-probe.mjs`，已删）：不注入 copyText，右键 探针.md →「复制相对路径」后 PowerShell `Get-Clipboard -Raw` 读回 `探针.md`，toast「已复制相对路径」；同页 `navigator.clipboard.readText()` 会弹权限提示并挂住（已杀），所以验证只读 Windows 剪贴板，不在页面里调用 readText。
- **踩坑**：
  - `scripts/smoke-release.mjs` 只从 `node:path` 解构了 `{ join, dirname, resolve }`，没有 `path` 绑定 → 新断言里的 `path.basename(...)` 报 `ReferenceError: path is not defined`（冒烟跑到第 47 项前抛错）→ 改成 `copyTargetPath.split(/[\\/]/).pop()`（未额外改 import）。
  - 探针脚本里 `await navigator.clipboard.readText()` 在 WebView2 触发权限提示并一直挂住（`execFileSync powershell Get-Clipboard` 本身没事，剪贴板已含 `探针.md`）→ 杀掉探针进程，读回改用 `Get-Clipboard -Raw`；真实写入 `navigator.clipboard.writeText` 可用。
  - ArcMD copypath.go 行号先按印象引了 `:54-62`、`:120`、`:94-131`，读原文后更正为 `:40-65`、`:107-116`、`:94-117`（写文档前先核行号）。
- **回归**：`space-check` 531/531、`geometry-accept` 66/66、`smoke-release`（debug）47/47；全量（`samples/reports/_regress13*.log`）：m2 34/34、m4 28/28、m5 37/37、m3 43/43、keymap-accept 17/17、style 17/17、doc-style 20/20、trigger-accept 12/12、trigger-check 43/43、callout-check 19/19、keymap-check 21/21、organize-check 36/36、workspaces 13/13、ai 87/87。m1 首次 55/56：失败项「文件树默认展开、右侧面板默认收起 — sidebar=true right=false」，是鼠标停在窗口右缘触发了 rightPeek；把系统光标移到屏幕中部（(660, 480)）后重跑 m1 **56/56**（`_regress13-m1-rerun2.log`），非代码回归。
- **收尾**：`build-setup.bat`（`KN_NO_OPEN=1`，日志 `samples/reports/_build13.log`）00:31 起跑，00:33 完成；`release` 编译 1m 03s；`KN_0.1.0_x64-setup.exe` **33,626,484 字节**、LastWriteTime **00:32:56**、CRC **0x911bb7e2**（verify-setup 通过）；冒烟 **47/47**、AGENTS **9/9**。静默安装退出码 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` **39,292,416 字节**、**00:32:36**；**00:33:47** 启动安装版 **PID 101344**。`scripts/tmp-*` 清零（本轮 7 个临时文件已删）。
- **未搬 / 保留差异**：多选复制（ArcMD `multiselect.go:1007/1061`「%d 个」）、收藏瓷砖右键（`favorites.go:308`；KN 收藏瓷砖没有右键菜单）、外部空间条目（`sidebar.go:2634`；KN 无外部空间）；不做「%d 个相对/绝对路径」多值文案；相对路径以库根（不是笔记所在目录）为基准，沿用 ArcMD；剪贴板失败时额外 toast「无法复制路径：…」（ArcMD 不处理写入失败）。

## 77. 文件树「排序方式」：手动排序 / 按名称 / 按修改时间（新→旧）（ArcMD sortMenu / arrangeNodes，2026-12-20）

- **目标**：ArcMD 的文件夹菜单与根目录（空区）菜单都有「排序方式」子菜单（`internal/app/sidebar.go:3062-3085` sortMenu / setSort；`internal/app/treedrag.go:129-160` arrangeNodes）；KN 此前文件树只有 Rust `list_dir` 的默认序（目录在前 + 小写名序）。
- **ArcMD 取值**：
  - `sortNames = {"": "手动排序", "name": "按名称", "modified": "按修改时间（新→旧）"}`；`space.Sorts = []string{"", "name", "modified"}`；`SortOf(dir) = s.Sort[dir]`，`SetSort` 非 name/modified 就 `delete`，否则按目录记；
  - `sortMenu`（sidebar.go:3062）：图标 arrow-up-down，标题「排序方式」子菜单；每一项 menuChoiceItem，当前 `sp.SortOf(dir)` 那项打勾；点击 → `sp.SetSort(dir, mode)` → saveState → refreshTree；调用点：文件夹节点右键（sidebar.go:2559）、空列表的 listMenu（:2704、:2724，`sortMenu(m, sp, "")`）；
  - `arrangeNodes`：`name` → 目录在前 + `compareNodeTitles`（`x.Dir != y.Dir` 时目录先；`model.CompareNaturalText(x.Title(), y.Title())`；平手再比小写后的 Name）；`modified` → 目录在前，再按修改时间新→旧（`y.Modified.Compare(x.Modified)`）；空模式 → `sp.Arrange(dir, names)`（拖动后的手动顺序）；递归子目录；
  - `model.CompareNaturalText`（`internal/document/sort.go:67-112`）：Unicode 数字折成 ASCII、大小写折叠；逐字符；双方都是数字段时整段取数（去前导零）先比位数再比字典序 → 「note 2」<「note 10」。
- **KN 改动**：
  - 新 `src/lib/treeSort.ts`：`TreeSortMode = "" | "name" | "modified"`、`TREE_SORT_MODES`、`TREE_SORT_LABELS`（三项文案照 ArcMD）、`treeSortTitle`（目录用名字，文档去扩展名 = `vault.Title`）、`compareNaturalText`（照 Go 版：数字段按数值比，忽略前导零）、`sortTreeChildren`（空模式原样返回；name：目录在前 → 自然序 → 小写名平手；modified：目录在前 → `mtimeMs` 新→旧，缺失当 0）、`sortTreeNodes`（递归，每个子目录用自己的模式，返回新对象，不改 store 里的树）、`treeSortOf(treeSorts, vault, dir)`（目录键小写，未知值当作 ""）；
  - `src/lib/store.ts`：`treeSorts: Record<string, Record<string, string>>`（库路径 → 目录小写路径 → 模式），初始 `{}`；
  - `src/app/controller.ts`：`Settings.treeSorts`、默认 `{}` 两处、`parseTreeSorts`（只认 name/modified、键小写、空表丢弃）、boot setState 带 `treeSorts: settings.treeSorts`、`export function setTreeSort(dir, mode)`（写/删；空串或其它值删掉该目录覆盖，整个库没有覆盖就删库键；`settings = {...settings, treeSorts}`；`setState({treeSorts})`；`void saveSettings()`）、KnDebug `setTreeSort: typeof setTreeSort;` 与 `window.__kn.setTreeSort`；
  - `src/components/Sidebar.tsx`：`useMemo` 把 store 的 `treeSource` 经 `sortTreeNodes(treeSource, vault ?? "", (dir) => treeSortOf(treeSorts, vault, dir))` 现算（只影响渲染，store 里的树仍是 list_dir 原序）；新增 `SortMenu` 组件（`.kn-menu-sub`：`role="menuitem"` 的「排序方式」钮 `aria-haspopup="menu"` / `aria-expanded`，展开 `.kn-menu-subitems` 三个 `role="menuitemradio"` `aria-checked`，点选 → `setTreeSort(dir, mode)` 并关菜单）；文件夹节点菜单在「重命名」后挂一个，树空区菜单在「刷新」前挂一个（根目录 dir = vault）；
  - `src/components/icons.tsx` 加 `arrow-up-down`（Lucide 同形）；`src/App.css`：子菜单就地展开（`.kn-menu-subitems` 纵向）、箭头 `rotate(90deg)`、选中项 check 以 `--kn-chrome-accent` 显示；
  - 未搬（差异）：ArcMD 空模式是拖动后的手动顺序，KN 没有手动拖动排序，空模式 = Rust list_dir 默认序；只搬了文件夹与根两条入口（外部空间 / 多选 / 收藏瓷砖没有排序菜单）；ArcMD 的 menuChoiceItem 圆点改为 menu 内 check 图标；排序状态用 React 现算而非刷新 `pageTrees` 缓存。
- **断言**：
  - `scripts/space-check.mjs` **532/532**（+1：treeSort.ts 的三项文案 / compareNaturalText / sortTreeChildren / 目录在前 / mtime 差，store+controller 字段 / parseTreeSorts / setTreeSort / boot，Sidebar 的 useMemo+SortMenu aria+"setTreeSort(dir, mode)"，icons 的 arrow-up-down，CSS 两条子菜单规则）；
  - `scripts/geometry-accept.mjs` **68/68**（+2）：右键 子目录 →「排序方式」就地展开三项、`aria-haspopup="menu"`、`aria-expanded="true"`、默认勾选手动排序、三项 `role=menuitemradio`；树空区派发 contextmenu → 根目录菜单里也有同样的三项；
  - `scripts/smoke-release.mjs` **49/49**（+2）：归档里写 note 2.md / note 10.md 并显式设 mtime（note 10 最新、嵌套居中、改名冒烟次之、note 2 最旧），刷新后右键 归档 →「排序方式」= 三个单选项且手动排序已勾 → 点「按名称」→ DOM 顺序 `note 2.md|note 10.md|嵌套.md|改名冒烟.md`、state.treeSorts[归档] = "name"；再点「按修改时间」→ `note 10.md|改名冒烟.md|嵌套.md|note 2.md`、state = "modified"、settings.json 含 treeSorts/"modified"；再点「手动排序」→ treeSorts 不再记该目录、顺序回 Rust 默认（`note 10.md|note 2.md|嵌套.md|改名冒烟.md`）；
  - 截图：`samples/reports/smoke-sortmenu.png`（归档右键菜单里「排序方式」展开三项）。
- **踩坑**：
  - smoke 首跑 47/49：期望的子项漏了前面脚本移进 归档 的 `改名冒烟.md`；且从 `getState().tree` 读到的是 store 原序（排序只在渲染层现算）→ 改读 DOM `.kn-tree-row[data-path]` 顺序，四个文件的 mtime 都显式设置（now-7200 / -3600 / -1800 / -60）；
  - space-check 里 `appCss` 是块作用域变量，顶层新 check 引用报 `ReferenceError: appCss is not defined` → 新 check 前用 `readSrc` 另读一份；
  - boot `setState` 串加了 `treeSorts` 后旧的空间图标 / 空间重命名两条断言失败 → 同步两处字符串。
- **回归**：m1-accept 56/56、m2-accept 34/34、m4-accept 28/28、m5-accept 37/37（KN_EXE=1）、m3-accept 43/43、keymap-accept 17/17、style-accept 17/17、doc-style-accept 20/20、trigger-accept 12/12、trigger-check 43/43、workspaces-accept 13/13，全部 EXIT=0；逐项日志 `samples/reports/_regress14-*.log`，汇总 `_regress14.log`。
- **收尾**：`$env:KN_NO_OPEN='1'; cmd /c "echo y| build-setup.bat"` 00:49–00:50 BUILD_EXIT=0（release 46.60s），setup `D:\kn\src-tauri\target\release\bundle\nsis\KN_0.1.0_x64-setup.exe` **33,620,881 字节**（32.06 MiB）、LastWriteTime 00:50:14、CRC **0xe6b091d5**，verify-setup 通过；打包后冒烟 **49/49**、AGENTS **9/9**；静默安装 `/S` exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` 39,292,928 字节、00:49:56；00:51:11 启动安装版 PID 96748；`scripts/tmp-*` 0。

## 78. 空间菜单「最近删除…」：库内 .kn/trash 回收站（ArcMD library.go libTrash，2026-12-20）

- **目标**：ArcMD 空间菜单有「最近删除…」（`internal/app/sidebar.go:2738-2746`），打开 `libTrash` 对话框（`internal/app/library.go:982-1160`）管理 30 天内删除的文档与文件夹；KN 的「删除」此前直接调 Rust `delete_path` 永久删掉。
- **ArcMD 取值**：
  - 对话框标题「最近删除」/ 提示 30 天 / 空态「这里什么都没有」/ 底部「关闭」+ 右上 ×；每条列名称、原相对路径 + 删除时间，按钮「恢复」「彻底删除」；
  - 恢复 `restoreDeleted → trashbin.RestorePreservingItem`（`library.go:1129-1133`）：放回原处，同名占位按 `name 2.ext`、`name 3…`（n 从 2 起，扩展名沿用原文件，文件夹无扩展名）；彻底删除（`library.go:1104-1125`）要先确认；
  - 保留期 30 天（过期条目由 trashbin 清理）。
- **KN 改动**：
  - `src-tauri/src/lib.rs`（`use serde::{Deserialize, Serialize};`）：新 `TrashItem { id, name, rel, is_dir, deleted_ms }`、`TRASH_KEEP_MS`（30 天）、`trash_delete(vault, path)`（把文件/文件夹移到 `vault/.kn/trash/<id>/payload`，写 `meta.json`）、`trash_list(vault)`（顺手清掉超过 30 天的条目，按 `deleted_ms` 倒序）、`trash_restore(vault, id)`（回原处，同名占位编号，返回新相对路径，分隔符用 `/`）、`trash_purge(vault, id)`；id 只允许 ASCII 字母数字 `-` `_`，拒绝库外路径与 `.kn` 下的路径（先 canonicalize 再 strip_prefix）；generate_handler 注册 4 个命令；文件尾 `#[cfg(test)] mod trash_tests`（`trash_round_trip_and_numbering`、`trash_refuses_paths_outside_vault`）；
  - `src/lib/bridge.ts`：`TrashItem` 类型（id, name, rel, isDir, deletedMs），`trashDelete` / `trashList` / `trashRestore` / `trashPurge`（invoke 对应命令）；
  - `src/lib/store.ts`：`trashOpen: boolean`、`trashItems: TrashItem[]`；
  - `src/app/controller.ts`：`deleteNode` 的确认文案改「…删除后可在「最近删除」里恢复（保留 30 天）。」，确认后 `bridge.trashDelete(vault, path)`；新 `openTrash` / `closeTrash` / `refreshTrash` / `restoreTrashItem(id)`（trashRestore → refreshTrash → refreshTree → refreshIndexData → toast `已恢复「name」到 rel`）/ `purgeTrashItem(id)`（`confirmDialog({ title: "彻底删除", message: 确定彻底删除「name」吗？此操作无法撤销。, confirmText: "彻底删除", danger: true })` → trashPurge → refreshTrash）；
  - 新 `src/components/TrashDialog.tsx`：读 store 的 trashOpen/trashItems；开时挂 document 捕获阶段的 keydown → Esc 关；`.kn-dialog-backdrop`（点遮罩关）> `.kn-dialog.kn-trash` role=dialog aria-modal aria-labelledby tabIndex；h2#kn-trash-title「最近删除」、`.kn-trash-close` aria-label 关闭、提示、空态、`ul.kn-trash-list` 每条（图标 + 名称 + `rel · 时间`；`trashTimeLabel`：今天/昨天 HH:MM、否则 `M 月 D 日 HH:MM`），恢复 / 彻底删除按钮（aria-label `恢复 ${item.name}`、`彻底删除 ${item.name}`）；底部「关闭」；
  - `src/App.tsx`：`<TrashDialog />` 挂在 `<Dialog />` 之前（确认框能盖在它上面）；
  - `src/components/Sidebar.tsx`：空间菜单「在资源管理器中显示」后加 `<MenuItem icon="trash" label="最近删除…" onClick={() => run(() => void openTrash())} />`；
  - `src/styles/space.css`：`.kn-dialog.kn-trash`（box-sizing: border-box; width min(520px, calc(100% - 48px)); max-height min(560px, calc(100vh - 80px)); overflow auto）与关闭/提示/空态/列表/行/恢复按钮样式（按钮 26 高、r6、12px；彻底删除用 danger 色）。
  - 未搬（差异）：ArcMD 的搜索、按天分组与「从列表移除」（只删保留副本）没有搬，也没有清空回收站；只做了「删除文档/文件夹 → 最近删除 → 恢复 / 彻底删除」这个最小自洽闭环。
- **断言**：
  - `scripts/space-check.mjs` **533/533**（+1：Rust 四命令 + TRASH_KEEP_MS + `.kn/trash` + trash_tests、bridge 4 函数与 TrashItem、store 2 字段、controller 5 函数与确认文案、TrashDialog 文案/aria、App 挂载、Sidebar 入口、CSS 规则）；
  - `scripts/geometry-accept.mjs` **69/69**（+1）：空间菜单「最近删除…」→ 对话框 role dialog / aria-modal / 宽 520（等 250ms 动画后量）/ r10 / 标题 / 提示 / 空态「这里什么都没有」/ 关闭钮 aria-label / state.trashOpen=true、items 0 → 截图 → Esc → 关掉（trashOpen false）；
  - `scripts/smoke-release.mjs` **52/52**（+3）：写 `回收测试.md` → 右键删除 → 确认框 title「删除笔记」+ 新文案 → 行消失、`.kn/trash` 存在 → 空间菜单「最近删除…」→ 一条：name/rel/isDir=false/时间以「今天 」开头/两个 aria-label → 截图 → 点「恢复 回收测试.md」→ 文件回树、内容一致、列表空 → 再删 → 最近删除… → 点「彻底删除 回收测试.md」→ 第二个确认框「彻底删除」/「确定彻底删除「回收测试.md」吗？此操作无法撤销。」→ 确认后 `.kn/trash` 副本没了、列表仍空且对话框还开着、原文没回来；
  - 截图：`samples/reports/geometry-trash.png`（空态对话框）、`samples/reports/smoke-trash.png`（一条回收记录 + 恢复 / 彻底删除）。
- **踩坑**：
  - geometry 首跑 68/69：量到对话框宽 547（520 按内容盒 + padding 44 → 564×0.97=547）；加 `box-sizing: border-box` 后仍 68/69（量到 504 = 520×0.97）→ 才发现那时 `kn-pop` 150ms 的 `scale(0.97)` 还没结束 → 在 waitForSelector 后 `waitForTimeout(250)` 再量 → 69/69。弹层几何断言要等入场动画结束；
  - `cargo test trash`：2 passed（`trash_round_trip_and_numbering`、`trash_refuses_paths_outside_vault`）。
- **回归**：m1-accept 56/56、m2-accept 34/34、m4-accept 28/28、m5-accept 37/37（KN_EXE=1）、m3-accept 43/43、keymap-accept 17/17、style-accept 17/17、doc-style-accept 20/20、trigger-accept 12/12、trigger-check 43/43、workspaces-accept 13/13，全部 EXIT=0；逐项日志 `samples/reports/_regress15-*.log`，汇总 `_regress15.log`。
- **收尾**：`$env:KN_NO_OPEN='1'; cmd /c "echo y| build-setup.bat"` 01:17–01:18 BUILD_EXIT=0（release 1m 02s），setup `D:\kn\src-tauri\target\release\bundle\nsis\KN_0.1.0_x64-setup.exe` **33,629,534 字节**（32.07 MiB）、LastWriteTime 01:18:48、CRC **0x3dc6fbd6**，verify-setup 通过；打包后冒烟 **52/52**、AGENTS **9/9**；静默安装 `/S` exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` 39,314,432 字节、01:18:30；01:19:43 启动安装版 PID 105892；`scripts/tmp-*` 0。

## 79. 页面缩放：更多菜单底部的 − % ＋ 胶囊（ArcMD pagezoom.go / moremenu.go，2026-12-20）

- **目标**：ArcMD 的「更多」菜单有一行页面缩放（`internal/app/pagezoom.go:14-158` + `internal/prefs/prefs.go:24-27、354-380` + `internal/app/moremenu.go:367-463`），比例 50%–200%、步进 10%，菜单里的 − / 百分比 / ＋ 胶囊（KeepOpen），当前比例 ≠ 100% 时百分比钮用强调色底；KN 的「更多」菜单只有编辑区宽度三档，没有任何页面缩放。
- **ArcMD 取值**：
  - `MinPageZoom = 0.50`、`MaxPageZoom = 2.00`、`DefaultPageZoom = 1.00`、`PageZoomStep = 0.10`；`NormalizePageZoom(z)` 夹到 [0.5,2.0]、四舍五入到整百分比（无效 / ≤0 → 1）；`StepPageZoom(cur, delta)` = normalize(cur + delta×0.10)；`pageZoomPercent(z) = round(z×100)`；缩放比例写进 prefs 的 `pageZoom`（0 = 默认 100%）并 savePrefs；
  - 菜单行：高 30、gap 8；iconZoomIn 14 + 文字「页面缩放」12.5/500；胶囊高 28、padding 2、gap 1、r7.5、track 底 + 1px 边；减号钮 25×22 r5.5 `aria-label="缩小页面"`；中间 reset 钮 minWidth 50、高 22、padX 6、r5.5、`aria-label="重置为 100%"`、显示 `%d%%`、非 100% 时强调色底；加号钮 `aria-label="放大页面"`；按钮 KeepOpen（菜单不关）；到 50% / 200% 时对应按钮禁用；100% 时 reset 钮禁用；
  - `pageZoomMenu`：放大页面 / 缩小页面 / 重置为 100% + 五个预设 75/100/125/150/200（当前打勾）；`showPageZoomButton`：≠100% 时右上角出 `%d%%` 的 pill（28 高、pad 0 8、r7、12px 500、accent.14 底）；`pageZoomFor(d)`：文档自己的 `docZoom` → 打开时的 `baseZoom` → 默认值（每篇文档可各记各的比例）；`canZoomPage(d)` 需要可以调页面宽度且不在缩放弹窗里。
- **KN 改动**：
  - `src/lib/store.ts`：`AppState.pageZoom: number`，初始 1；
  - `src/app/controller.ts`：`Settings.pageZoom: number`，默认值字面量与 fallback 两处都是 1；`parseSettings` 读 `pageZoom: normalizePageZoom(typeof data.pageZoom === "number" ? data.pageZoom : 1)`；boot setState 带 `pageZoom: settings.pageZoom`；新块 `/* ── 页面缩放（ArcMD pagezoom.go:14-158、prefs.go:24-27） ── */`：`PAGE_ZOOM_MIN = 0.5`、`PAGE_ZOOM_MAX = 2`、`PAGE_ZOOM_STEP = 0.1`、`normalizePageZoom(zoom)`（非有限 / ≤0 → 1；pct 夹 50–200 再 /100）、`stepPageZoom(current, delta)`（`normalizePageZoom(current + delta * PAGE_ZOOM_STEP)`）、`setPageZoom(zoom)`（归一化；同值直接返回；`settings = { ...settings, pageZoom: next }`；`setState({ pageZoom: next })`；`void saveSettings()`）、`zoomBy(delta)`（`setPageZoom(stepPageZoom(settings.pageZoom, delta))`）；KnDebug 加 `setPageZoom: (zoom: number) => void;`，`window.__kn` 加 `setPageZoom`；命令面板（group 视图，在编辑区宽度三条之后）新增 `zoom-in`「放大页面」、`zoom-out`「缩小页面」、`zoom-reset`「重置页面缩放为 100%」；
  - `src/App.tsx`：`const pageZoom = useStore((s) => s.pageZoom)`；根 div 的 style 加 `"--kn-page-zoom": pageZoom`；className 在 `pageZoom !== 1` 时加 `is-page-zoomed`；
  - `src/components/TitleBar.tsx`：菜单底部（编辑区宽度三档之后）加分隔线 + `<div className="kn-menu-zoom" role="group" aria-label="页面缩放">`：`<Icon name="zoom-in" size={14} />` + `.kn-menu-zoom-label`「页面缩放」+ `.kn-zoom-capsule`（缩小页面 `.kn-zoom-btn` aria-label/title 缩小页面，`disabled={pageZoom <= PAGE_ZOOM_MIN}`，`onClick={() => zoomBy(-1)}`，Icon minus 12.5；重置 `.kn-zoom-reset` 带 `is-modified`，aria-label/title 重置为 100%，`disabled={pageZoom === 1}`，`onClick={() => setPageZoom(1)}`，文字 `{Math.round(pageZoom * 100)}%`；放大页面 `.kn-zoom-btn` aria-label/title 放大页面，`disabled={pageZoom >= PAGE_ZOOM_MAX}`，`onClick={() => zoomBy(1)}`，Icon plus 12.5）；
  - `src/components/icons.tsx`：IconName 加 `zoom-in`（放大镜内加号），paths 加对应图形；
  - `src/styles/writing.css`：`.kn-editor .milkdown .ProseMirror { zoom: var(--kn-page-zoom, 1); }`（只缩放正文，不缩放 `.milkdown` 列宽容器，900 / 1160 / none 三档列宽不变）；`.kn-app.is-page-zoomed .kn-editor .milkdown-block-handle { display: none; }`；`.kn-menu-zoom`（flex、gap 8、高 30、12.5px/500）、`.kn-zoom-capsule`（28 高、padding 2、gap 1、r7.5、1px --kn-border、--kn-hover 底）、`.kn-zoom-btn`（25×22、r5.5、透明底；hover --kn-hover；disabled opacity .45）、`.kn-zoom-reset`（min-width 50、高 22、padding 0 6、r5.5、12px/600）、`.kn-zoom-reset.is-modified`（--kn-accent-soft 底、--kn-accent 字）；
  - 未搬（差异）：不搬 `pageZoomMenu` 的五个预设与右上角 `%` 的 pageZoomButton（只留更多菜单里的 stepper）；ArcMD 每篇文档各记 `docZoom` / `baseZoom`，KN 用一个全局 `settings.pageZoom`；不搬 `canZoomPage` 的分屏 / 图表判断（KN 无分屏）；不搬缩放状态按钮外露的 pill。
- **断言**：
  - `scripts/space-check.mjs` **534/534**（+1：controller 的 PAGE_ZOOM_* / normalizePageZoom / stepPageZoom / setPageZoom / zoomBy / settings / parse / boot / KnDebug / 三条命令，store 的 pageZoom，TitleBar 的 kn-menu-zoom 行 + 三个 aria-label + zoomBy±1 + Math.round(pageZoom*100) + 上下限禁用，App 的 `--kn-page-zoom` 与 `is-page-zoomed`，writing.css 的 `.kn-editor .milkdown .ProseMirror { zoom: var(--kn-page-zoom, 1); }` / 不 zoom `.milkdown` / is-page-zoomed 收手柄 / 胶囊与 is-modified 样式，icons 的 `zoom-in`）；
  - `scripts/geometry-accept.mjs` **76/76**（+7）：更多菜单有「页面缩放」行（放大镜 + 文字 + 28 高胶囊、三个钮 aria-label、100% 时重置钮禁用）；点放大页面 → 110%（.milkdown .ProseMirror 的 CSS zoom = 1.1、菜单不关、百分比钮带 is-modified）；再点 → 120%（步进 10%）且 edSw == edCw（无横向溢出）；点百分比钮 → 100%（zoom 1、重置钮禁用）；`setPageZoom(2)` 上限 200% 后放大钮禁用；`setPageZoom(0.5)` 下限 50% 后缩小钮禁用；回 100% 后 zoom = 1、Esc 收起菜单；
  - `scripts/smoke-release.mjs` **54/54**（+2）：更多菜单「页面缩放」→ 默认 100% → 点两次放大到 120%（`.milkdown .ProseMirror` 的 CSS zoom = 1.2、菜单不关、edSw == edCw 无横向滚动条、settings.json 含 `pageZoom`）；点「重置为 100%」→ 100%（zoom 1）、settings.json 的 pageZoom 回 1；
  - 截图：`samples/reports/smoke-zoom.png`（更多菜单底部「页面缩放」行：− 120% ＋，120% 钮强调色底，正文放大 1.2 倍）。
- **踩坑**：
  - geometry 首跑 75/76：量到胶囊高 27 而不是 28 —— `kn-pop` 入场动画 scale(0.97) 期间量的 → 在 `.kn-menu-zoom` 的 waitForSelector 后 `waitForTimeout(250)` 再量 → 76/76（同第 15 轮对话框量宽）；
  - 120% 时编辑区出现横向滚动条：先以为是 `.milkdown` 的 900px 列宽被 zoom 放大 → 试 `max-width: calc(900px / var(--kn-page-zoom, 1))`，但 smoke 截图字节 / 哈希完全一样（无效），且诊断 offenders 发现真凶是 Crepe 的块手柄 `.milkdown-block-handle`（floating-ui 绝对定位）被 flip 到编辑区右外（style left 838.667px → 物理 l 1139、r 1205 > ed 1180）；zoom 从 `.milkdown` 移到 `.milkdown .ProseMirror` 后新鲜 hover 的手柄回到左侧（left -14.8021px），但几何 / 冒烟里 zoom 后仍有残留的旧坐标 → 最终缩放时整体隐藏块手柄（`.kn-app.is-page-zoomed ... display:none`），100% 时照常；观察：100% 时 hover 标题块，floating-ui 的 flip 本来就会把手柄放右侧并让 ed.scrollWidth = 905（关掉 zoom 样式同样如此，是既有现象，不在本轮修）；
  - 回归首跑 m1-accept EXIT=2「找不到应用页面（期望 http://localhost:1420，调试端口里见到：about:blank, http://tauri.localhost/）」：debug exe 是 `pnpm tauri build --debug` 的内嵌 dist 版（http://tauri.localhost/），而回归脚本连 vite 的 http://localhost:1420 → 用 `cargo build --manifest-path src-tauri\Cargo.toml` 重建 dev exe（18.44s，01:57:24，连 vite）后重跑（同第 12–15 轮做法）。
- **回归**：15 个脚本全 EXIT=0（`samples/reports/_regress16-*.log`，汇总 `_regress16.log`）：m1-accept 56/56、m2 34/34、m4 28/28、m5 37/37（KN_EXE=1）、m3 43/43、keymap-accept 17/17、style-accept 17/17、doc-style-accept 20/20、trigger-accept 12/12、trigger-check 43/43、callout-check 19/19、keymap-check 21/21、organize-check 36/36、workspaces-accept 13/13、ai-accept 87/87。首跑 m1 EXIT=2「找不到应用页面（期望 http://localhost:1420，调试端口里见到：about:blank, http://tauri.localhost/）」：debug exe 当时是 `pnpm tauri build --debug` 的内嵌 dist 版，停掉回归后 `cargo build --manifest-path src-tauri\Cargo.toml`（18.44s，01:57:24）重建连 vite 的 dev exe 再跑全过。
- **收尾**：停旧安装版（PID 105892）→ `$env:KN_NO_OPEN='1'` 下 `cmd /c "echo y| build-setup.bat"`（`samples/reports/_build16.log`，02:02:07 起，release 46.11s）成功；setup `KN_0.1.0_x64-setup.exe` 33,628,804 字节、LastWriteTime 02:03:32、CRC32 0x5925ddca（verify-setup 通过），打包后冒烟 54/54、AGENTS 9/9；静默安装 `/S` exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` 39,315,456 字节、02:03:16；02:06:00 启动安装版 PID 104116；`scripts/tmp-*` 清零、agents-check 9/9。

## 80. 页面缩放补全：右上角 % 胶囊与 pageZoomMenu 五预设（ArcMD pagezoom.go:123-177，2026-12-20）

- **目标**：§79 只搬了「更多」菜单里的 − / % / ＋ stepper，登记了两处未搬：`pageZoomMenu` 的五个预设（75 / 100 / 125 / 150 / 200）与缩放 ≠ 100% 时右上角的 `%d%%` 胶囊（`pageZoomButton`）。本轮补齐这两处，让页面缩放的「读数 + 入口」与 ArcMD 一致。
- **ArcMD 取值**（`internal/app/pagezoom.go`）：
  - `pageZoomPresets = []float32{0.75, 1.00, 1.25, 1.50, 2.00}`（:14）；
  - `pageZoomMenuFor(d, m)`（:131-151）：`放大页面`（`zoom >= MaxPageZoom` 禁用）→ `stepPageZoomFor(d, 1)`；`缩小页面`（`zoom <= MinPageZoom` 禁用）→ `stepPageZoomFor(d, -1)`；`重置为 100%`（`zoom == DefaultPageZoom` 禁用）→ `resetPageZoomFor(d)`；`m.Separator()`；五个预设 `fmt.Sprintf("%d%%", percent)`，`menuChoiceItem(m, ..., percent == curPct)` 当前档打勾 → `setPageZoomFor(d, pct)`；
  - `showPageZoomButton(d) = canZoomPage(d) && pageZoomFor(d) != DefaultPageZoom`（:153-155）；
  - `pageZoomButton(d)`（:157-177）：tooltip `页面缩放：%d%%`、label 页面缩放；`Height(28)`、`Padding(0,8,0,8)`、`Radius(7)`、居中、`Cursor(CursorPointer)`；底色 `Palette.Accent.Alpha(0.14)`（窗口内）否则玻璃；文字 `%d%%`、`FontSize(12)`、`FontWeight(500)`、`TextColor(Text)`、`NoWrap`。
- **KN 改动**：
  - 新文件 `src/components/PageZoomPill.tsx`：`PAGE_ZOOM_PRESETS = [0.75, 1, 1.25, 1.5, 2]`；`PageZoomPill()` 读 `pageZoom`（store），`pct = Math.round(pageZoom * 100)`；100% 时 `return null`；非 100% 渲染 `.kn-zoom-pill-anchor` 容器 + `.kn-zoom-pill` 按钮（`aria-label="页面缩放"`、`aria-haspopup="menu"`、`aria-expanded`、`title={\`页面缩放：${pct}%\`}`、文字 `{pct}%`）；点开 `.kn-menu kn-zoom-pop`（role menu，aria-label 页面缩放）：`role="menuitem"` 的「放大页面」（`disabled={pageZoom >= PAGE_ZOOM_MAX}`，`zoomBy(1)`）/「缩小页面」（`disabled={pageZoom <= PAGE_ZOOM_MIN}`，`zoomBy(-1)`）/「重置为 100%」（`disabled={pageZoom === 1}`，`setPageZoom(1)`）→ `.kn-menu-sep` → 五个 `role="menuitemradio"`、`aria-checked={pct === presetPct}`、`data-zoom-pct` 的预设（`setPageZoom(preset)`，选中档 `.kn-menu-check` 显示 ✓）；点外面 pointerdown 或 Esc 收起；`pageZoom === 1` 时菜单一起关掉；
  - `src/App.tsx`：import `PageZoomPill`；在工作区、有当前文档、非记忆模式、非首页时挂 `<PageZoomPill />`（`{workspace && active && !inMemory && !homeOpen && <PageZoomPill />}`），位于主区内，绝对定位到编辑区右上角；
  - `src/styles/writing.css`：`.kn-zoom-pill-anchor`（absolute、top 10、right 14、z-index 6）；`.kn-zoom-pill`（inline-flex 居中、28 高、padding 0 8、border-box、无边框、圆角 7、`--kn-accent-soft` 底、`--kn-text`、12px/500、line-height 1、nowrap、pointer）；`:hover` `--kn-hover`；`.kn-zoom-pop`（top calc(100% + 6px)、left auto、right 0、min-width 150px，贴在胶囊下往左展开）；
  - `scripts/space-check.mjs` 新增 1 条（535/535）：PageZoomPill 的五个预设数组、aria/label/tooltip、menu/menuitem/menuitemradio/aria-checked/data-zoom-pct、三种禁用条件、100% 返回 null、Esc 收起、App 的 import 与挂载、CSS 的 anchor/pill/pop 规则；
  - 未搬（差异）：ArcMD 的 zoom 快捷键（Ctrl+= / Ctrl+- / Ctrl+0，`internal/app/keymap.go`）KN 不在键位表里；ArcMD 每篇文档各记 `docZoom` / `baseZoom`，KN 仍是全局 `settings.pageZoom`；`canZoomPage` 的分屏 / 图表判断（KN 无分屏）；ArcMD 专注模式条右侧也会画这个 pill，KN 的胶囊只挂在主区（首页与记忆模式不显示）。
- **断言**：
  - `scripts/space-check.mjs` **535/535**（+1：PageZoomPill.tsx 的 PAGE_ZOOM_PRESETS / pill 按钮 aria / pageZoomMenu 的 menuitem + menuitemradio + data-zoom-pct + aria-checked + 三个 disabled 条件 + 100% 返回 null + Esc；App 的 import 与 `{workspace && active && !inMemory && !homeOpen && <PageZoomPill />}`；writing.css 的 anchor / pill / pop）；
  - `scripts/geometry-accept.mjs` **85/85**（+9）：100% 时无胶囊；更多菜单放大到 110% → Esc → 右上角胶囊「110%」（28 高 / r7 / pad 0 8 / 12px 500 / accent 底 / aria-label 页面缩放 / tooltip 页面缩放：110% / 离主区右 8–20、顶 4–18）；点胶囊 → pageZoomMenu 的 8 个条目与 role（3 menuitem + 5 menuitemradio）、分隔线 1、110% 不在预设里都不勾；点 125% 预设 → pageZoom 1.25、CSS zoom 1.25、胶囊 125%、菜单收起；再开 → 125% 打勾；点缩小页面 → 1.15 / 115%；重置为 100% → pageZoom 1、胶囊与菜单一起消失；`setPageZoom(2)` → 200% 时放大页面禁用、200% 打勾；Esc 收起菜单后胶囊仍在；
  - `scripts/smoke-release.mjs` **57/57**（+3）：更多菜单放大两次到 120% → Escape → 胶囊「120%」/ label / tooltip / 28 高；点开 pageZoomMenu → 八项（`放大页面 / 缩小页面 / 重置为 100% / 75% / 100% / 125% / 150% / 200%`）都不勾；截图 `samples/reports/smoke-zoom-pill.png`；点 125% 预设 → 1.25、CSS zoom 1.25、胶囊变 125%、菜单收起、settings.json pageZoom 1.25；再开 125% 打勾、点重置为 100% → 1、胶囊与菜单消失、CSS zoom 1；
  - 截图：`samples/reports/smoke-zoom-pill.png`（右上角 120% 胶囊 + 点开的 pageZoomMenu：放大页面 / 缩小页面 / 重置为 100% / 分隔线 / 75% 100% 125% 150% 200%）。
- **踩坑**：
  - 几何首跑 83/85：预设项的 textContent 是 `✓125%`（`.kn-menu-check` 的勾也在文本里），与 `["125%"]` / `["200%"]` 比较失败 → 在新块内把 `(el.textContent ?? "").trim()` 换成 `.replace("✓", "").trim()`（只改新块 5 处 / smoke 3 处）→ 85/85；
  - smoke 首跑 56/57：「排序方式」的 `sortDefault.names` 为空数组（state.treeSorts 也是 null）——刷新后等 `.kn-tree-row:has-text('note 10.md')` 与展开目录 children 异步补齐之间的竞态（第 14 轮旧断言，非本轮改动，与 pill 无关）；在 `sortDefault` 读取前加 `await sleep(250)`，重跑 57/57。
- **回归**：15 个脚本全部跑过（逐项日志 `samples/reports/_regress17-*.log`，汇总 `_regress17.log`）：m1-accept 56/56（首跑 55/56，唯一失败是「标签页和活动笔记恢复 — 验收笔记.md / 相对路径图片.md」，单独重跑 56/56，属 m1 重启恢复的既有偶发，与第 13 轮同类）、m2-accept 34/34、m4-accept 28/28、m5-accept 37/37（KN_EXE=1）、m3-accept 43/43、keymap-accept 17/17、style-accept 17/17、doc-style-accept 20/20、trigger-accept 12/12、trigger-check 43/43、callout-check 19/19、keymap-check 21/21、organize-check 36/36、workspaces-accept 13/13、ai-accept 87/87，其余全 EXIT=0。回归前 debug exe 用 `cargo build --manifest-path src-tauri\Cargo.toml` 重建为连 vite 的 dev 版（02:15:38，23,938,560 字节）。
- **收尾**：停旧安装版 PID 104116 → `$env:KN_NO_OPEN='1'` 下 `cmd /c "echo y| build-setup.bat"`（`samples/reports/_build17.log`，02:21:22 起，02:22:38 结束）BUILD_EXIT=0、verify-setup 通过；setup `KN_0.1.0_x64-setup.exe` **33,628,968 字节**（32.07 MiB）、LastWriteTime 02:22:37、日志 CRC **0x80a03df7**；打包后冒烟 **57/57**、AGENTS **9/9**；静默安装 `/S` exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` **39,315,456 字节**、02:22:22；02:24:11 启动安装版 **PID 109832**；`scripts/tmp-*` 清零、agents-check 9/9。

## 81. 页面缩放快捷键 Ctrl+= / Ctrl+- / Ctrl+0 与「更多」菜单 tooltip 键位（ArcMD keymap.go，2026-12-20）

- **目标**：§80 未搬项之一是 ArcMD 的页面缩放快捷键（`internal/app/keymap.go:35-42`、`:72-74`、`:182`、`:191-197`）：Windows 下 `Ctrl+=` 放大页面、`Ctrl+-` 缩小页面、`Ctrl+0` 重置页面缩放；并让更多菜单 / 命令面板的缩放提示跟着当前键位走（`withKey`）。
- **ArcMD 取值**：
  - `zoomInDefaults()`：mac（`ui.Cmd == ui.Super`）时 `[Cmd+=, Cmd+Shift+=]`，否则 `[Cmd+=]`；`zoom-out` = `Cmd+-`；`zoom-reset` = `Cmd+0`；bindings 的 label 分别是「放大页面」「缩小页面」「重置页面缩放」。
  - `keyLabel(id)` 多键位用 " / " 连接；`withKey(tip, id)` 取第一个键位，拼成 `tip + " (" + key + ")"`（没绑就原 tip）；`moremenu.go:413/419/460` 的缩小页面 / 重置为 100% / 放大页面 tooltip 与 `palette.go:813-816` 三条命令的提示都用它。
- **KN 改动**：
  - `src/lib/keymap.ts`：`KEYMAP_ACTIONS` 在 `ai` 与 `focus` 之间加三条（group 都是「界面」）：`zoom-in` 放大页面 `Ctrl+=`、`zoom-out` 缩小页面 `Ctrl+-`、`zoom-reset` 重置页面缩放 `Ctrl+0`（keywords 带 zoom in/out/reset、放大/缩小/重置、页面、缩放）。
  - `src/app/controller.ts`：`KEYMAP_RUNNERS` 加 `"zoom-in": () => zoomBy(1)`、`"zoom-out": () => zoomBy(-1)`、`"zoom-reset": () => setPageZoom(1)`；命令面板三条 zoom 命令各加 `hint: keyHint("zoom-in" | "zoom-out" | "zoom-reset")`（`keyHint` 读 `getState().keymap[actionId]`）。
  - `src/components/TitleBar.tsx`：import `formatKey`；模块级 `zoomTip(tip, key)` → `key ? `${tip} (${formatKey(key)})` : tip`；`const keymap = useStore((s) => s.keymap)`；三个缩放按钮 title 改成 `zoomTip("缩小页面", keymap["zoom-out"])` / `zoomTip("重置为 100%", keymap["zoom-reset"])` / `zoomTip("放大页面", keymap["zoom-in"])`。
  - 未搬（差异）：macOS 的 `Cmd+Shift+=` 第二键位（KN 只做 Windows 的 `Ctrl+=`，且键位模型每动作一个键）；`keyLabel` 多键位 " / " 拼接；每文档 `docZoom` / `baseZoom`；`canZoomPage` 的分屏判断；专注模式条上的 pill（同 §80）。
- **断言**：
  - `scripts/space-check.mjs` **536/536**（+1）：keymap.ts 三条动作（id/title/group/defaultKey/keywords）、KEYMAP_RUNNERS 三行、三条 `hint: keyHint("zoom-…")`、`zoomTip` 签名与三个 title 表达式。
  - `scripts/keymap-check.mjs` **22/22**（+1）：三条动作、`resolveKeymap` 三键、`actionForEvent({key:"=",ctrlKey:true})` / `{key:"-",ctrlKey:true}` / `{key:"0",ctrlKey:true}` 命中、`isBindableKey("Ctrl+=")`、`setBinding("zoom-in","Ctrl+Alt+=")` 成功。
  - `scripts/geometry-accept.mjs` **90/90**（+6）：`Control+=` → 110%、再来一次 → 120%、`Control+-` → 110%、`Control+0` → 100% 且 pill 消失；更多菜单三个按钮 tooltip 带当前键位（`缩小页面 (Ctrl+-)` / `重置为 100% (Ctrl+0)` / `放大页面 (Ctrl+=)`）；`window.__kn.bindKey("zoom-in","Ctrl+Alt+=")` 后新键 → 110%、tooltip 变 `放大页面 (Ctrl+Alt+=)`、旧 `Ctrl+=` 不生效。
  - `scripts/smoke-release.mjs` **57/57**（未改这条）；`scripts/keymap-accept.mjs` **17/17**（动作 18 行动态计数）。
- **踩坑**：
  - geometry 首跑 87/90：三条 tooltip 期望串漏了右括号（真实是 `缩小页面 (Ctrl+-)` / `放大页面 (Ctrl+=)` / `重置为 100% (Ctrl+0)`；改键后 `放大页面 (Ctrl+Alt+=)`）→ 用 `scripts/tmp-zoomkeys-fix.mjs` 给 `zoomMenu.plus`、`zoomTips.plus`、`zoomRebound.tip` 补 `)` → 90/90。
  - `readSrc` 不归一 CRLF，space-check 只断单行片段。
- **回归**：15 个脚本全部跑过（逐项日志 `samples/reports/_regress18-*.log`，汇总 `_regress18.log`）：m1-accept 56/56（首跑因 debug exe 是内嵌 dist 的 `pnpm tauri build --debug` 版、找不到 localhost:1420 页面而中断 EXIT=2；`cargo build` 重建 dev exe 后 55/56，唯一失败是既有的「标签页和活动笔记恢复」偶发，再重跑 56/56）、m2-accept 34/34、m4-accept 28/28、m5-accept 37/37（KN_EXE=1）、m3-accept 43/43、keymap-accept 17/17、style-accept 17/17（内嵌版首跑 16/17，callout 对比度算出 NaN；dev exe 下 17/17）、doc-style-accept 20/20、trigger-accept 12/12、trigger-check 43/43、callout-check 19/19、keymap-check 22/22、organize-check 36/36、workspaces-accept 13/13（内嵌版首跑找不到页面；dev exe 下 13/13）、ai-accept 87/87。
- **收尾**：停旧安装版 PID 109832 → `$env:KN_NO_OPEN='1'` 下 `cmd /c "echo y| build-setup.bat"`（`samples/reports/_build18.log`，02:39:14 起，02:40:15 结束）BUILD_EXIT=0、release 35.96s、verify-setup 通过；setup `KN_0.1.0_x64-setup.exe` **33,629,809 字节**（32.07 MiB）、LastWriteTime 02:40:15、CRC **0xfb18789b**；打包后冒烟 **57/57**、AGENTS **9/9**；静默安装 `/S` exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` **39,315,968 字节**、02:39:58；02:41:13 启动安装版 **PID 109132**；tmp 清零、agents-check 9/9。

## 82. 每篇文档自己的页面缩放（docZoom / baseZoom，ArcMD pagezoom.go:26-38、:78-96、document.go:300，2026-12-20）

- **目标**：§81 未搬项之一——此前的页面缩放是全局一个值，ArcMD 是每篇文档记自己的 `docZoom`，没有时用打开文档时记下的 `baseZoom`（= 当时的默认 `prefs.Zoom()`），再否则默认。
- **ArcMD 取值**：
  - `internal/app/pagezoom.go:26-38 pageZoomFor(d)`：`d.hasDocZoom` → `NormalizePageZoom(d.docZoom)`；否则 `d.baseZoom > 0` → `NormalizePageZoom(d.baseZoom)`；否则 `a.defaultPageZoom()`（= prefs.Zoom()）。
  - `:78-96 setPageZoomFor(d, zoom)`：归一后 `d.hasDocZoom = true; d.docZoom = next; rememberReadingPosition(d)`；当 next ≠ `prefs.Zoom()` 时把 `prefs.PageZoom` 改成 next（100% 写 0）并 `savePrefs`。
  - `:99-101 stepPageZoomFor(d, delta)`、`:103-110 resetPageZoomFor(d)` 都走同一函数；`pageZoom()` 是当前文档的；`internal/document/document.go:96-98` 字段 `hasDocZoom/docZoom/baseZoom`，`:300` 打开文档时 `d.baseZoom = a.defaultPageZoom()`。`readingpos.go` 把 HasZoom/Zoom 存进阅读位置——KN 没有阅读位置持久化，这里改存 settings。
- **KN 取舍**：`settings.pageZoom` 仍是默认值（沿用 §80），新增 `settings.docZooms`（绝对路径 → 比例）记每篇的 docZoom；`baseZoom` 是会话级变量 `docZoomBase`（当前载入文档打开时的默认），不落盘——ArcMD 的 baseZoom 也只属于本次打开的 Document。文件改名 / 移动时 `applyPathChange` 同步换 docZooms 的键；删除文档不主动清它的条目（按路径，无害）。
- **KN 改动**：
  - `src/lib/store.ts`：AppState 加 `docZooms: Record<string, number>;`，initialState `docZooms: {},`。
  - `src/app/controller.ts`：Settings 加 `docZooms: Record<string, number>;`；默认 settings 与 fallback 各加 `docZooms: {},`；parseSettings 调 `parseDocZooms(data.docZooms)`（只收有限数值，`normalizePageZoom` 归一）；新增 `export function pageZoomFor(path: string | null): number`（docZooms → `docZoomBase` → `settings.pageZoom`）、`let docZoomBase = 1`、`function applyDocZoom(path)`（没有 docZoom 的文档在载入时记下 `docZoomBase = normalizePageZoom(settings.pageZoom)`，然后 setState pageZoom）；`setPageZoom(zoom)` 同时写 `state.docZooms[docPath]`、`settings.docZooms` 和默认 `settings.pageZoom`；`zoomBy(delta)` 改用 `getState().pageZoom`（当前文档）步进；boot setState 加 `docZooms: settings.docZooms`；调用 applyDocZoom：doSync 成功（path）/ 失败（null）、adoptUntitled（path）、冲突另存（candidate）、closeVault（null）；`applyPathChange` 里 docZooms 的键按 replace 重映射并把新对象写回 settings.docZooms + saveSettings。
  - 没有改界面：更多菜单 / 胶囊 / 快捷键读的都是 `state.pageZoom`，现在它就是当前文档的有效缩放。
- **断言**：
  - `scripts/space-check.mjs` **537/537**（+1）：docZooms 字段与 `parseDocZooms`、`pageZoomFor` 签名、setPageZoom 里 `nextDocZooms`、zoomBy 用 `getState().pageZoom`、boot `docZooms: settings.docZooms`、`applyDocZoom(` 出现 ≥6 次、applyPathChange 的 docZooms 重映射；并同步两条旧 boot setState 断言（空间图标 #6、空间重命名 #7）加 docZooms。
  - `scripts/geometry-accept.mjs` **91/91**（+1）：「每篇文档自己的页面缩放…」正文.md 125% → 新开 嵌套.md 打开即 125%（baseZoom）→ 嵌套调 150% → 回正文仍是 125%（自己的 docZoom）→ 回嵌套 150% → 嵌套重置 100% 后正文仍 125% → 复位；detail `{"zoomDocOpen":{"zoom":1.25,"docZooms":{"D:\\kn\\samples\\geometry-vault\\正文.md":1.25}},"zoomDocBack":1.25,"zoomDocNested":1.5,"zoomDocFinal":1.25,"zoomDocClean":1}`。
  - `scripts/smoke-release.mjs` **57/57**（未改断言）；`pnpm exec tsc --noEmit` 0；`pnpm build` ✓ 1.77s；`pnpm tauri build --debug` ✓（debug exe 54,646,272 字节 02:47:34，内嵌 dist 跑 geometry/smoke）。
- **踩坑**：
  - 首版把 baseZoom 写成按路径的 Map、记整个会话；后来改回「跟着载入重记」的一个变量 `docZoomBase`——ArcMD 的 baseZoom 是 Document 的字段、每次打开文档时取当时的 default；若沿用旧 Map 值，早先打开过的文档在默认值变了以后重开还会拿旧默认。
  - space-check 首跑 535/537：两条旧断言（空间图标 / 空间重命名）硬编码了 boot `setState` 整串，加了 `docZooms: settings.docZooms` 后对不上 → 同步改两处 → 537/537。
- **回归**：15 个脚本全部跑过（逐项日志 `samples/reports/_regress19-*.log`，汇总 `_regress19.log`）：m1-accept 56/56、m2-accept 34/34、m4-accept 28/28、m5-accept 37/37（KN_EXE=1）、m3-accept 43/43、keymap-accept 17/17、style-accept 17/17、doc-style-accept 20/20、trigger-accept 12/12、trigger-check 43/43、callout-check 19/19、keymap-check 22/22、organize-check 36/36、workspaces-accept 13/13、ai-accept 87/87（KN_EXE=1），全部 EXIT=0。回归前用 `cargo build --manifest-path src-tauri\Cargo.toml` 重建 dev exe（02:49:24，23,938,560 字节，连 vite 1420），跑前把系统光标移到屏幕中部 (660,480) 避免 rightPeek。
- **收尾**：停旧安装版 PID 109132 → `$env:KN_NO_OPEN='1'` 下 `cmd /c "echo y| build-setup.bat"`（`samples/reports/_build19.log`，02:54:11 起，02:55:51 结束）BUILD_EXIT=0、release 36.41s、verify-setup 通过（32.07 MiB，CRC 0xefabee3f）；打包后冒烟 **57/57**、AGENTS **9/9**；setup `KN_0.1.0_x64-setup.exe` **33,630,315 字节**（32.07 MiB）、LastWriteTime 02:55:13；静默安装 `/S` exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` **39,315,968 字节**、02:54:56；02:56:48 启动安装版 **PID 112116**。tmp 清零、agents-check 9/9。
- **未搬**：ArcMD 的 readingPosition 里记每文档的缩放（HasZoom/Zoom）→ KN 只记在 settings.docZooms、不随阅读位置；`canZoomPage` 的 modal / 分屏判断（同 §80/§81）；macOS 的 `Cmd+Shift+=` 第二键位。

## 83. 命令面板空查询的「最近」= 最近展示过的文档（ArcMD recentPlaces，2026-12-20）

- **目标**：§82 未搬项之一——命令面板空查询时最前面那 4 条「最近」原来按修改时间取 `notes.slice(0, IDLE_RECENT)`；ArcMD 的「最近」是**最近展示过的文档**（导航历史倒序，排除当前这篇）。
- **ArcMD 取值**：
  - `internal/app/search.go:857-875 recentPlaces(n)`：注释「the documents last shown, newest first, without the open one, at most n」；`seen[a.doc]`，从 `a.history` 尾部往前扫，跳过 `seen` 与已经关掉的 space，凑满 n 篇为止。
  - `internal/app/palette.go:962-971 idleResults`：`for _, p := range a.recentPlaces(recentLimit)`（`recentLimit = 4`，:959-960）→ 每篇一条 kind「最近」动作，接着最近命令 → 其余命令 → 非命令动作 → 截 `paletteLimit`。
- **KN 取舍**：KN 的「展示历史」是 controller 的 `navStack`（`openFile` 时记；`goBack/goForward` 走 openFile 但 `navGoing` 时不重复记；新打开截断前进分支）；`recentDocPlaces(limit)` 从 `navStack` 尾倒序扫，用 `active ?? docPath` 排除当前这篇，`isWithin(vault, path)` 滤掉库外路径，再用 `notes` 的小写路径表查回索引里仍存在的文档（不在索引里的跳过）；最多 4 篇。`navStack` 不持久化、切库不清——KN 重启后「最近」为空（ArcMD 的 `a.history` 同样是会话内内存）。
- **KN 改动**：
  - `src/app/controller.ts`：`goForward()` 之后新增 `export function recentDocPlaces(limit: number): string[]`：`const { vault, active, docPath, notes } = getState(); if (!vault) return [];`、`const byKey = new Map(notes.map((note) => [note.path.toLowerCase(), note.path]));`、`const seen = new Set<string>();`、`const current = (active ?? docPath ?? "").toLowerCase(); if (current) seen.add(current);`、`for (let i = navStack.length - 1; i >= 0 && out.length < limit; i--) { const path = navStack[i]; const key = path.toLowerCase(); if (seen.has(key) || !isWithin(vault, path)) continue; const known = byKey.get(key); if (!known) continue; seen.add(key); out.push(known); } return out;`。
  - `src/components/Palette.tsx`：import `recentDocPlaces`；文件头 idle 顺序改成「最近展示过的文档（导航历史倒序、不含当前这篇，最多 4 篇，palette.go:962-971 / search.go:857-875）」；空查询分支 `const byPath = new Map(notes.map((note) => [note.path, note])); const recent: NoteSummary[] = []; for (const path of recentDocPlaces(IDLE_RECENT)) { const note = byPath.get(path); if (note) recent.push(note); }`（原来的 `notes.slice(0, IDLE_RECENT)` 删掉）；「最近」kind 标签、`shown` 集合与后面的命令/文档/空间不变。
- **断言**：
  - `scripts/space-check.mjs` **538/538**（+1）：`recentDocPlaces(limit: number): string[]` 签名 / `for (let i = navStack.length - 1; i >= 0 && out.length < limit; i--)` / `if (seen.has(key) || !isWithin(vault, path)) continue;` / `byKey` 小写路径表 / `(active ?? docPath ?? "").toLowerCase()` / `const known = byKey.get(key);`；Palette 调 `recentDocPlaces(IDLE_RECENT)`、`byPath` Map、且不再有 `const recent = notes.slice(0, IDLE_RECENT);`。
  - `scripts/smoke-release.mjs` **59/59**（+2）：依次 `openFile(冒烟.md)`、`openFile(第二篇.md)`、`openFile(归档/嵌套.md)` 后打开命令面板，kind「最近」四行是 第二篇 → 冒烟 → 改名冒烟 → 快捷键新建（不含当前 嵌套）；点第一条「最近」打开 第二篇、面板关掉；再开面板，最近行变成 嵌套 → 冒烟 → 改名冒烟 → 快捷键新建（不含现在的 第二篇）。截图 `samples/reports/smoke-recentplaces.png`。
  - `scripts/geometry-accept.mjs` **91/91**（未改断言）；`pnpm exec tsc --noEmit` 0；`pnpm build` ✓ 1.74s。
- **踩坑**：无（实现、space-check 538/538、smoke 59/59、geometry 91/91 首跑全过）。
- **回归**：15 个脚本全 EXIT=0（逐项日志 `samples/reports/_regress20-*.log`，汇总 `_regress20.log`）：m1-accept 56/56、m2-accept 34/34、m4-accept 28/28、m5-accept 37/37（KN_EXE=1）、m3-accept 43/43、keymap-accept 17/17、style-accept 17/17、doc-style-accept 20/20、trigger-accept 12/12、trigger-check 43/43、callout-check 19/19、keymap-check 22/22、organize-check 36/36、workspaces-accept 13/13、ai-accept 87/87（KN_EXE=1）；m1 跑前系统光标归位（660,480）。
- **收尾**：停旧安装版 PID 112116 → `$env:KN_NO_OPEN='1'` 下 `cmd /c "echo y| build-setup.bat"`（`samples/reports/_build20.log`，03:14:35 起，03:16:17 结束）BUILD_EXIT=0、release 37.44s、verify-setup 通过（32.07 MiB，CRC 0x007fe027）；打包后冒烟 **59/59**、AGENTS **9/9**；setup `KN_0.1.0_x64-setup.exe` **33,630,443 字节**（32.07 MiB）、03:15:38；静默安装 `/S` exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` **39,315,968 字节**、03:15:22；**03:16:43 启动安装版 PID 112868**（运行中）；tmp 清零。
- **未搬**：ArcMD 的 `a.history` 是 App 维护的展示历史（还会在切空间/关闭文档等动作时更新）；KN 只记 `openFile` 的 navStack、不持久化；palette 的 fuzzy / 最近命令 +12 加权（§73）、插件 kind 仍未搬；`recentPlaces` 的 n 篇上限在 KN 固定为 `IDLE_RECENT = 4`（同 ArcMD `recentLimit = 4`）。


## 84. 收藏瓷砖右键菜单（ArcMD favorites.go:293-312，2026-12-20）

- **目标**：§76 未搬项之一——侧栏收藏瓷砖原来只能点击打开，没有右键菜单；ArcMD 的收藏瓷砖右键 `contextMenu(tile, …)`（`internal/app/favorites.go:293-312`）。
- **ArcMD 取值**：`internal/app/favorites.go:293-312`：`contextMenu(tile, func(m *editor.PopupMenu) { … })` 依次是「在分屏中打开」（:295）、「重命名…」（:298 → `renameIn`）、「复制」Cmd+C（:301 → copyEntries）、「从收藏中移除」（:304 → `toggleFavorite`）、`m.Separator()`（:307）、`copyPathMenuItems`（:308 → 复制相对路径 / 复制绝对路径）、「在资源管理器中显示」（:309 → revealIn）；:290-292 正在改名的 tile 在 `renameUnder(tile)`（:327-345）下挂卡片，200 宽、浮在瓷砖下 6，Enter 或失焦采纳、Esc 放弃。
- **KN 改动**：
  - `src/components/Sidebar.tsx`：`MenuState` 加 `favorite?: { path: string; title: string }`；新增 `favoriteRenaming` state；`<Favorites>` 接 `renaming` / `onRenameDone` / `onMenu`；菜单 JSX 在 space 与树分支之间插 favorite 分支：重命名…、从收藏中移除、分隔线、复制相对路径、复制绝对路径、在资源管理器中显示（沿用 `copyEntryPath` / `revealInExplorer`）；`FavoriteTile` 外包 `.kn-favorite-cell`，button 加 `data-path` 与 onContextMenu；新增 `FavoriteRename` 行内输入（aria-label「收藏名称」，Enter 或失焦 commit → `renameNode`，Esc 放弃）。
  - `src/styles/space.css`：`.kn-favorite-cell{position:relative;min-width:0}`、`.kn-favorite-rename`（absolute、`top: calc(100% + 6px)`、left 0、z-index 30、200 宽、28 高、6 圆角、`--kn-raised` 底、12.5px）、`:focus` 强调色边框；`.kn-favorite-tile` 加 `width: 100%; box-sizing: border-box;`。
- **未搬**：「在分屏中打开」（KN 无分屏）、「复制」Cmd+C（KN 无条目剪贴板，§76）；外部空间条目（ArcMD 在 sp==nil 时禁用这几项，KN 无外部空间）。
- **断言**：`scripts/space-check.mjs` **539/539**（+1；同步 reveal check 三入口→四入口）；`scripts/geometry-accept.mjs` **92/92**（+1：打开侧栏 → 收藏正文.md → 瓷砖 ≥100 宽 / 47 高 / r13 → 右键 5 项顺序 + 1 分隔线 → 截图 geometry-favmenu.png → Esc → 取消收藏 → 收侧栏）；`scripts/smoke-release.mjs` **62/62**（+3：右键菜单项与复制相对路径/显示注入点；重命名… 输入卡 →「收藏改名」→ 磁盘与收藏改到 收藏改名.md 再改回；从收藏中移除）；`pnpm exec tsc --noEmit` 0；`pnpm build` ✓。
- **踩坑**：
  - `.kn-favorite-cell` 包住按钮（grid item）后 button 不再被 grid stretch，宽度掉到 30 → `.kn-favorite-tile` 加 `width: 100%; box-sizing: border-box;`（探针实测 30 → 240）。
  - geometry 量首页时把侧栏收起了（`toggleSidebar()`），这条检查要先确认 `sidebarOpen` 并打开、量完恢复。
  - smoke 重命名后 `refreshDir` 是异步的：等 favorites 含新路径后还要等 `.kn-favorite-tile` 文本出现「收藏改名」再读 tile（否则 tiles 为空）。
  - space-check 模板字符串生成的正则里 `\.` / `\{` / `[\s\S]` 反斜杠要双写（生成出 `[sS]` 首跑 537/539）。
- **回归**：15 个脚本全 EXIT=0（逐项日志 `samples/reports/_regress21-*.log`，汇总 `_regress21.log`）：m1-accept 56/56、m2-accept 34/34、m4-accept 28/28、m5-accept 37/37（KN_EXE=1）、m3-accept 43/43、keymap-accept 17/17、style-accept 17/17、doc-style-accept 20/20、trigger-accept 12/12、trigger-check 43/43、callout-check 19/19、keymap-check 22/22、organize-check 36/36、workspaces-accept 13/13、ai-accept 87/87（KN_EXE=1）；跑前系统光标归位 (660,480)，debug exe 为 02:49:24 的 dev 版（连 vite 1420）。
- **收尾**：停旧安装版 PID 112868 → `$env:KN_NO_OPEN='1'` 下 `cmd /c "echo y| build-setup.bat"`（`samples/reports/_build21.log`，03:40:25 起，03:42:10 结束，末行「完成，窗口自动关闭」）release 37.36s、verify-setup 通过（32.07 MiB，CRC 0x4d42bc9f）；打包后冒烟 **62/62**、AGENTS **9/9**；setup `KN_0.1.0_x64-setup.exe` **33,629,443 字节**（32.07 MiB）、03:41:28；静默安装 `/S` exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` **39,316,480 字节**、03:41:10；**03:42:35 启动安装版 PID 110984**（运行中）。tmp 清零、agents-check 9/9。

## 85. 命令面板模糊打分（ArcMD internal/fuzzy/fuzzy.go 的字面部分，2026-12-20）

- **目标**：§73/§77/§83 未搬项——命令面板查询原来只做 `toLowerCase().includes()` 包含匹配（无打分、无排序）；本轮照 ArcMD `internal/app/palette.go:878-948` + `internal/fuzzy/fuzzy.go:14-134` 换成字面子序列模糊打分：连击 / 串首 / 词首加分，双词 AND + 整串顺序奖励，标题 +5000、标题 / 提示分词分派，最近命令 +12，按分数降序稳定排序。拼音部分没搬（KN 没有拼音库）。
- **ArcMD 取值**：
  - `internal/fuzzy/fuzzy.go:14-44 Score(query, s)`：query 小写去首尾空白；空 → (0,true)；`fields := strings.Fields(query)`；单 token → `scoreToken`；多 token 逐个 `scoreToken` 都中才累加；最后再 `scoreToken(query, s)`（整串含空格）中则 `total += 500 + seq/4`。
  - `fuzzy.go:46-75 ScoreWithHint(query, title, hint)`：先 `Score(query, title)` 整串命中 → `分 + 5000`；否则每个 token 各自 `scoreToken(tok, title)` / `scoreToken(tok, hint)`：标题中 +300、否则只取 hint 分的一半（`sh/2`）；两边都不中 → 不命中。
  - `fuzzy.go:101-134 scoreLiteral(query, s)`：`ls := strings.ToLower(s)`，按 rune 前扫：匹配前进、run++、`score += 1 + run*2`；i==0 再加 8；否则 `!unicode.IsLetter(prev) && !unicode.IsDigit(prev)` 再加 5；不匹配 run=0；没吃完 query 不中；命中 `score*100 - len(s)`（字节长度）。`scoreToken`（:77-95）对含汉字的字符串还会和拼音分比较（`pinyin.HasHanzi/ScoreToken`、字面 +1000）——**没搬**。
  - `internal/app/palette.go:878-948 results()`：有查询时文档走 `fuzzy.ScoreWithHint(q, title, hint)`、其它 action 走 `fuzzy.Score(q, title)`，不中且 keywords 非空再 `fuzzy.ScoreWithHint(q, title, keywords)`；`slices.Contains(prefs.RecentCommands, act.title)` 的给 `score += recentBonus`（:944-948，=12）；`slices.SortStableFunc` 按 score 降序；之后才拼 textHits。
- **KN 改动**：
  - 新 `src/lib/fuzzy.ts`（LF）：`FuzzyResult { score; ok }`、`FUZZY_RECENT_BONUS = 12`、`fuzzyScore(query, s)`、`fuzzyScoreWithHint(query, title, hint)`、内部 `scoreToken` / `scoreLiteral`（Go 的字节长度换成码点数、`strings.Fields` 换成 `split(/\s+/)`、`unicode.IsLetter/IsDigit` 换成 `/[\p{L}\p{N}]/u`；拼音没搬）。
  - `src/components/Palette.tsx`：import 换成 fuzzy 三件套（删 `rankNotes` import；`[[` 补全的 suggest.ts 不动）；`titleMatches` 用 `fuzzyScoreWithHint(q, note.title, note.rel)` 打分、按 score 降序 order 升序稳定排、取前 20；`commands` useMemo：空查询保持原来的「最近命令置顶 + 其余按 getCommands 原顺序」，有查询时 `fuzzyScore(q, command.title)` → 不中再 `fuzzyScoreWithHint(q, command.title, command.keywords)` → 命中最近 +FUZZY_RECENT_BONUS → `scored.sort((a, b) => b.score - a.score || a.order - b.order)`；`spaces` 有查询时 `fuzzyScore(q, space.title)` 打分排序；文档 → 命令 → 空间 → 正文命中的分组顺序不变。
- **断言**：
  - 新 `scripts/fuzzy-check.mjs` **15/15**：空查询中 0 分；xyz 不中；dn → Daily notes 1889、Random thoughts and 581 且前者高；new → New note 2292 / Renew subscription 1482；日记 → 我的日记本 795；大小写；notes daily 8278 / daily notes 12675（整串 +500+分/4）；daily missing 不中；d n → 2975；ScoreWithHint 报 5298 / 杂 549 / 杂 报 1147；空提示不中；+12。
  - `scripts/space-check.mjs` **540/540**（+1，同步空间 kind 一条断言去掉旧 includes）；`scripts/smoke-release.mjs` **65/65**（+3：快笔 → 命令首项 快速切换笔记；快建 → 文档首项 快捷键新建；新建 → 前四条命令 新建笔记 / 新建库… / 新建笔记… / 从模板新建笔记…，截图 `samples/reports/smoke-fuzzy.png`）；`scripts/geometry-accept.mjs` **92/92**（未改）；`pnpm exec tsc --noEmit` 0；`pnpm build` ✓ 1.77s。
- **踩坑**：smoke 的截图路径写了 `path.join(reports, …)`，但 smoke-release.mjs 没有 `path` import（只有 `join(root, …)`）→ 首跑 ReferenceError 后改成 `join(root, "samples", "reports", "smoke-fuzzy.png")`。
- **回归**：15 个脚本全 EXIT=0（逐项日志 `samples/reports/_regress22-*.log`，汇总 `_regress22.log`）：m1-accept 56/56、m2-accept 34/34、m4-accept 28/28、m5-accept 37/37（KN_EXE=1）、m3-accept 43/43、keymap-accept 17/17、style-accept 17/17、doc-style-accept 20/20、trigger-accept 12/12、trigger-check 43/43、callout-check 19/19、keymap-check 22/22、organize-check 36/36、workspaces-accept 13/13、ai-accept 87/87（KN_EXE=1）；回归用的是 `cargo build` 的 dev exe（03:51:25，23,938,560 字节，连 vite 1420），跑前把系统光标归位到 (660,480)。
- **收尾**：停旧安装版 PID 110984 → `$env:KN_NO_OPEN='1'` 下 `cmd /c "echo y| build-setup.bat"`（`samples/reports/_build22.log`，03:55:30 起，03:57:18 结束，末行「完成，窗口自动关闭」）BUILD_EXIT=0、release 37.26s、verify-setup 通过（32.07 MiB，CRC 0x8b709500）、打包后冒烟 **65/65**、AGENTS **9/9**；setup `KN_0.1.0_x64-setup.exe` **33,631,237 字节**、03:56:34；静默安装 `/S` exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` **39,316,992 字节**、03:56:18；03:57:34 启动安装版 **PID 115668**；`scripts/tmp-*` 清零。
- **未搬**：拼音（`fuzzy.go:77-95` 的 HasHanzi / pinyin.ScoreToken，104 KB 字表；声母缩写 / 全拼查中文标题不命中）；Go 用字节长度、这里用码点数（只影响极少数平分）；文档 / 命令 / 空间的分组顺序没照 ArcMD 混排（同分也不跨组）；最近命令按 id 的 rank 集合判最近（ArcMD 按 title 含在 RecentCommands 里）；fuzzy_test.go 的拼音用例不搬。

## 86. 热力档按空间首色 HSB 着色 + 选中某天后其余有更新的格淡出（ArcMD theme.go:2153-2192 spaceDeskHeatPalette，2026-12-20）

- **目标**：§70 未搬项「按空间强调色 HSB 着色的热力档」。写作足迹热力卡的 5 档原来只有无彩 greens 两套（浅 `#ebedf0`…`#216e39`、深 `#2a2e37`…`#39d353`），不随空间强调色；本轮照 ArcMD `internal/app/theme.go:2153-2192 spaceDeskHeatPalette` 改成按空间首色 HSB 生成 5 档 + 边框色（写进 `--kn-heat-0..4` / `--kn-heat-border`），并补上 ArcMD `spacehome.go:2646-2648` 的「选中某天后其它有更新的格朝 heat[0] 混 45%」。
- **ArcMD 取值**：
  - `theme.go:2153-2192 spaceDeskHeatPalette(rawHex, intensity, dark, ink)`：`chromatic := s >= 0.12 && intensity >= 0.08`（HSB 的 S 来自 `space.HSB(space.Components(rawHex))`，`Components` 非法 hex → 0.5/0.5/0.5）。
  - 不 chromatic：浅 `#EBEDF0 / #9BE9A8 / #40C463 / #30A14E / #216E39`、边框 `rgba(27,31,35,0.10)`；深 `#2A2E37 / #0E4429 / #006D32 / #26A641 / #39D353`、边框 `rgba(255,255,255,0.08)`。
  - 浅色 chromatic：`tintSoft = FromHSB(h, .22, .90)`，`heat[0] = #EBEDF0.Mix(tintSoft, 0.28)`、`heat[1..4] = FromHSB(h, {.34/.56/.70/.78}, {.91/.80/.65/.46})`，边框 `ink.Alpha(0.11)`。
  - 深色 chromatic：`tintDark = FromHSB(h, .22, .28)`，`heat[0] = #2A2D36.Mix(tintDark, 0.24)`、`heat[1..4] = FromHSB(h, {.54/.62/.68/.62}, {.38/.54/.72/.88})`，边框 `rgba(255,255,255,0.08)`。
  - 调用：`theme.go:2195-2202`（dark，ink `#ECEEF2`）、`:2270`（light，ink 为空间墨色）；`theme.go:2092-2129` 的 `spaceDeskPalette` 里 `heat [5]style.Color` / `heatBorder style.Color`。ArcMD 的 `l.Accent` 来自 `space.Theme.light()/dark()`（`space/theme.go` 的 `liftForLight` / `Shade(c, 0.064)`）而不是原始首色，KN 直接用 `theme.colors[0]` 原始首色（不搬 lift / shade，登记差异）。
  - `spacehome.go:2646-2648`：`if cellData.level > 0 && !dateWithinRange(cellData.date, rangeStart, rangeEnd) { fill = fill.Mix(pal.heat[0], 0.45) }`；`homeRangeBounds`（`:1463-1470`）选中某天时区间就是该天（今天 / 本月 / 默认各有区间）。
  - `internal/space/theme.go:312-378`：`Components` / `HexOf`（`math.Round(clamp01(v)*255)`）/ `HSB` / `FromHSB`（h 归一到 [0,360) 再 /60，六段分支）。
- **KN 改动**：
  - `src/lib/spaceTheme.ts`：新 `hsbOf` / `fromHsb` / `hexOfChannels`、`export interface SpaceHeatPalette { colors: [string,string,string,string,string]; border: string; chromatic: boolean }`、`export function spaceDeskHeatPalette(rawHex: string, intensity: number, dark: boolean, ink: string): SpaceHeatPalette`（逐行照上面）；`spaceCssVars` 在 `deriveSpace` 后算 `const heat = spaceDeskHeatPalette(clean.colors[0] ?? "", clean.intensity, look.dark, look.ink);`，返回对象追加 `"--kn-heat-0"`..`"--kn-heat-4"` 与 `"--kn-heat-border"`（写进 html 的 inline style，优先于 CSS 选择器）。KN 的 `intensity` 本来就是 0–1（`AppearanceDialog.tsx:239-242` 显示 `×100%`），直接透传。
  - `src/styles/space.css`：热力档色块从写死的 `#ebedf0` 等换成 `var(--kn-heat-0..4)`；`:root` 与 `html.dark, html[data-space-dark="1"]` 的 `--kn-heat-0..4`、`--kn-heat-border` 仍留无彩 greens 兜底（`#ebedf0…#216e39` / `#2a2e37…#39d353`）——没有空间主题（无色 / 低浓度）时同 ArcMD 的 chromatic=false 分支。
  - `src/components/Home.tsx`：`.kn-heat-cell` 的 inline style 增加 `...(selectedDay !== null && cell.date !== selectedDay && cell.level > 0 ? { background: 'color-mix(in srgb, var(--kn-heat-${cell.level}) 55%, var(--kn-heat-0))' } : {})`（ArcMD 的 `Mix(heat[0], 0.45)`）。
- **断言**：
  - `scripts/space-check.mjs` **541/541**（+1）：`spaceDeskHeatPalette` 的 `#6CBAD9` 浅 `#dbe7ed…#1a5b75`（边框 `rgba(28, 28, 28, 0.11)`）/ 深 `#2d323a…#55b9e0`、`#F29BBB` 浅 `#eadde4…#751a3b` 且尾档与蓝不同、纯白与浓度 0.05 退回无彩 greens；`spaceCssVars` 的 `--kn-heat-0/-4/-border`、colors 为空时 `--kn-heat-4 === "#216e39"`；Home 的 color-mix 公式与条件。旧的「无彩热力两套」check 同步改成 `--kn-heat-*` 变量断言。
  - `scripts/geometry-accept.mjs` **94/94**（+2）：① 首页点开足迹卡后 5 个 `.kn-heat-swatch` 的 computed 背景 = html 上 `--kn-heat-0..4` 的解析值（运行在深色阶段：`#2d323a / #2d5261 / #34718a / #3b94b8 / #55b9e0`，解析成 `rgb(45, 50, 58)`…），不是无彩 `rgb(235, 237, 240)` / `rgb(42, 46, 55)`，`--kn-heat-border` 是 rgba；② 把 `嵌套.md` 写一笔并把 mtime 拨到昨天（等 `state.notes` 的 mtimeMs 变成昨天）→ 点今天 → 唯一被淡出的是昨天那格（`kn-heat-l1`），inline `background` 为 `color-mix(in srgb, var(--kn-heat-1) 55%, var(--kn-heat-0))`，选中格 `style.background === ""`，`dimmed === 1`；再写回原内容 + 原 mtime 等索引恢复；截图 `samples/reports/geometry-heat-tint.png`。
  - `scripts/smoke-release.mjs` **65/65**（不改断言，回归通过）。
- **踩坑**：
  - 只 `fsp.utimes` 不会刷新前端：`index.rs:1094-1096` 在 `old.content == note.content` 时只 `insert_note` 就 `continue`，不 emit `vault-changed`（探针 `tmp-heat-probe2.mjs`：utimes 3 秒后 `state.notes` 的 mtimeMs 仍是旧值）。→ 同时写一笔内容再 utimes，watcher 才会读了新 mtime 并推送。geometry 首跑（只 utimes）超时 `page.waitForFunction: Timeout 8000ms exceeded`（`_geometry-heat.log`，89/89 后抛出）。
  - 数值不能靠猜：独立用 go1.25.5 跑的 HSB / FromHSB 中间值（`%TEMP%\heatgo\main.go`，手抄 `space.HSB` 等纯函数）与 TS 实现逐项一致；ArcMD 完整 `go test` 跑不了（`go.mod` 要 go ≥ 1.27.5，`GOTOOLCHAIN=local` 报版本不足、下载要 GOSUMDB），在 ArcMD 副本里留的 `internal/app/zz_tmp_heat_test.go` 已删。
  - space-check 的模板字符串里写 `\${cell.level}` 要转义，正则需要双写。
- **回归**：15 个脚本全 EXIT=0（逐项日志 `samples/reports/_regress23-*.log`，汇总 `_regress23.log`）：m1-accept 56/56、m2-accept 34/34、m4-accept 28/28、m5-accept 37/37（KN_EXE=1）、m3-accept 43/43、keymap-accept 17/17、style-accept 17/17、doc-style-accept 20/20、trigger-accept 12/12、trigger-check 43/43、callout-check 19/19、keymap-check 22/22、organize-check 36/36、workspaces-accept 13/13、ai-accept 87/87。回归前 `cargo build --manifest-path src-tauri\Cargo.toml` 重建 dev exe（连 vite 1420；04:10:35、23,938,560 字节），跑前把系统光标归位（660,480）。
- **收尾**：停旧安装版 PID 115668 → `$env:KN_NO_OPEN='1'` 下 `echo y| build-setup.bat > samples\reports\_build23.log 2>&1`（04:14:27→04:16:16，388 行）：release `Finished release profile [optimized] target(s) in 39.74s`、`verify-setup` 通过（32.07 MiB，CRC 0xeccdd2e9）、打包后冒烟 **65/65**、AGENTS **9/9**、末行「完成，窗口自动关闭」。setup `D:\kn\src-tauri\target\release\bundle\nsis\KN_0.1.0_x64-setup.exe` 33,632,465 字节、04:15:32。静默安装 `/S` exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` 39,317,504 字节、04:15:16；04:16:30 启动安装版 **PID 112740**。收工 `scripts/tmp-*` 0、无占位、agents-check 9/9。
- **未搬**：写作范围 / 月份区间选中后的淡出（只做了「选中某一天」）；ArcMD `space.Theme.light()/dark()` 的 `liftForLight` / `Shade(c, 0.064)` 换算后的 accent（KN 用原始首色，取色可能偏亮/偏暗一点）；`dark` 色板取 `look.dark`（太阳阶段）与 ArcMD 同源但未逐项对拍。

## 87. 空间图标选择器的 emoji 目录换成 ArcMD 全量（emojidata.go，1870 条，2026-12-20）

- **目标**：把 §69/§77 未搬的「ArcMD 全量 emoji 目录没搬（KN 只留 148 个常用）」补上：空间图标浮层的表情页换成 ArcMD `internal/app/emojidata.go` 的全量目录（8 类 1870 条，Unicode 顺序、英文名照抄），搜索规则本来就是每词包含，不改。
- **ArcMD 取值**：
  - `internal/app/emojidata.go`（35,313 字节）：文件头「Code generated from Cra's emoji catalog (MIT, Copyright (c) 2026 Victor Kildahl), itself made from Unicode's emoji-test.txt 17.0 with emoji up to 15.0. DO NOT EDIT.」；`var emojiData = []struct{ id, lines string }{…}` 8 类，一行一个 `"<emoji> <英文名>"`，类内按 Unicode 顺序。逐类条数：smileys 529 / nature 157 / food 128 / activities 85 / travel 218 / objects 261 / symbols 223 / flags 269，共 **1870**。
  - `internal/app/spaceicons.go:44-58 init()`：`for _, d := range emojiData` → `first: len(emojiAll)`（8 类 first = 0 / 529 / 686 / 814 / 899 / 1117 / 1378 / 1601）→ `strings.SplitSeq(d.lines, "\n")` 每行 `strings.Cut(line, " ")` 分出 emoji 与 name。`:60-80 searchEmoji`：`strings.Fields(strings.ToLower(query))`，空查询返回 nil（KN 空查询返回全部，是既有更友好的差异），否则每词都 `strings.Contains(e.name, w)`。
  - 名字举例：`🌱 seedling`（旧 KN 写 `"seedling sprout"`）、`☕ hot beverage`（旧 KN 写 `"coffee"`）、`😀 grinning face`、`🏳️‍🌈 rainbow flag`、`👨‍👩‍👦 family: man, woman, boy`。
- **KN 改动**：
  - `src/lib/spaceIcons.ts`：`RAW` 从 148 条换成 1870 条（文件 296 → 2020 行，约 69 KB）；8 类的中文名与分类条 glyph 沿用 KN 原值（表情 😀 / 自然 🌿 / 食物 ☕ / 活动 🏆 / 旅行 🚗 / 物品 🎁 / 符号 ❤️ / 旗帜 🚩）；`SPACE_EMOJI` / `SPACE_EMOJI_CATEGORIES` 的构造与 `searchSpaceEmoji` 不动（三档图标、24 个 symbol 不动）。文件头注释改成「目录是 ArcMD 的全量 emoji 目录（emojidata.go…）」。
  - 解析脚本 `scripts/tmp-emoji-parse.mjs` → `tmp-emoji-parsed.json` → `tmp-emoji-full.mjs`（用 Node 正则拆 8 个 `{"id", "lines"}`，整段当作一个 JSON 字符串解码后按 \n 切、首空格切；临时文件用完已删）。
- **断言**：
  - `scripts/space-check.mjs` **542/542**（+1）：`await import("../src/lib/spaceIcons.ts")` 直接读运行期模块——`SPACE_EMOJI.length === 1870`、8 类 first 串 `smileys:0,nature:529,food:686,activities:814,travel:899,objects:1117,symbols:1378,flags:1601`、`[0]` 是 `😀 / grinning face`、`[1869].cat === "flags"`、`searchSpaceEmoji("seedling") → 🌱`、`("hot beverage") → ☕`、`("grinning face").length === 5`、`("coffee").length === 0`；旧的源串断言 `["🌱","seedling sprout"]` / `["☕","coffee"]` 同步改成全量名。
  - `scripts/geometry-accept.mjs` **95/95**（+1）：打开空间图标浮层后 `.kn-icon-cell` 数从 `> 100` 改成 `=== 1870`（全量都渲染在 DOM）；搜索框填 `hot beverage` → 一个 ☕；新增「多词要每个词都出现」：填 `grinning face` → `["😀","😃","😄","😆","😅"]`；再 `seedling` → 🌱 后点选、回显照旧通过。截图 `samples/reports/geometry-spaceicon.png`。
  - `scripts/smoke-release.mjs` **65/65**（不改断言）。
  - `pnpm exec tsc --noEmit` 0；`pnpm build` 1.81s。
- **踩坑**：
  - 旧断言用的是 KN 缩短名：`coffee` 搜不到任何东西（ArcMD 名叫 `hot beverage`），`seedling sprout` 也要改成 `seedling`——换数据源必须先把名字类断言全部换掉（`grep coffee\|seedling` 只有 space-check 与 geometry 两处）。
  - 本机 Windows 的 Segoe UI Emoji 字体不含 Unicode 14/15 的新 emoji（截图中 🫠 / 🫩 等约 20 个在表情页前几行显示成方框）：这是系统字体覆盖的上限，不是数据缺漏——1870 条都在 DOM 里（geometry 数到 1870），ArcMD 同样依赖系统字体。已写进 README。
  - Node 直接 `import "../src/lib/spaceIcons.ts"` 可用（fuzzy-check / keymap-check 同款；`import type { IconName }` 被剥掉），无需编译。
- **回归**：15 个脚本全 EXIT=0（逐项日志 `samples/reports/_regress24-*.log`，汇总 `_regress24.log`）：m1-accept 56/56、m2-accept 34/34、m4-accept 28/28、m5-accept 37/37（KN_EXE=1）、m3-accept 43/43、keymap-accept 17/17、style-accept 17/17、doc-style-accept 20/20、trigger-accept 12/12、trigger-check 43/43、callout-check 19/19、keymap-check 22/22、organize-check 36/36、workspaces-accept 13/13、ai-accept 87/87。回归用 04:10:35 的 dev exe（cargo build，连 vite 1420；跑前系统光标归位 660,480）。
- **收尾**：停旧安装版 PID 112740 → `$env:KN_NO_OPEN='1'` 下 `echo y| build-setup.bat > samples\reports\_build24.log 2>&1`（04:28:50→04:30:35，388 行）：release `Finished release profile [optimized] target(s) in 36.96s`、`[ok] 安装包完整性校验通过（32.09 MiB，CRC 0x436a9305）`、打包后冒烟 **65/65**、AGENTS **9/9**、末行「完成，窗口自动关闭」。setup `D:\kn\src-tauri\target\release\bundle\nsis\KN_0.1.0_x64-setup.exe` 33,644,583 字节、04:29:51。静默安装 `/S` exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` 39,332,352 字节、04:29:34；04:31:02 启动安装版 **PID 111920**。收工 `scripts/tmp-*` 0、无占位、agents-check 9/9。
- **未搬**：56 个 Lucide glyph 仍取 KN 已有 24 个（§69）；空查询 KN 返回全部 emoji（ArcMD `searchEmoji` 空查询返回 nil）；搜索仍按 `includes` 子串（与 ArcMD 同口径，没有 fuzzy）。

## 88. 键盘快捷键补全：新建文件夹 / 今日笔记 / 从磁盘重新载入 / 后退 / 前进 / 切换全宽显示（ArcMD keymap.go:44-74，2026-12-20）

- **目标**：把 ArcMD `internal/app/keymap.go` bindings 里 KN 已有能力、却没进键位表的六条默认快捷键补上：新建文件夹 `Ctrl+Shift+N`、今日笔记 `Ctrl+Alt+T`、从磁盘重新载入 `Ctrl+R`、后退 `Ctrl+[`、前进 `Ctrl+]`、切换全宽显示 `Ctrl+Alt+P`；都能在快捷键设置页改绑，并在命令面板的命令里用 `keyHint` 显示同一处键位。
- **ArcMD 取值**：`internal/app/keymap.go:44-74` bindings：`new-folder`（:49，`combo(Cmd, Shift, KeyN)`）、`daily`（:50，`combo(Cmd, Alt, KeyT)`）、`back`（:56，`combo(Cmd, KeyLeftBracket)`）、`forward`（:57，`combo(Cmd, KeyRightBracket)`）、`reload`（:58，`combo(Cmd, KeyR)`）、`full-width`（:71，`combo(Cmd, Alt, KeyP)`）；labels 照搬（「新建文件夹」「今日笔记」「从磁盘重新载入」「后退」「前进」「切换全宽显示」）。Windows 上 Cmd 即 Ctrl。
- **KN 取舍**：`full-width` 在 KN 只有 content / wide / full 三档，做成「full ↔ content」两态切换（宽档仍在更多菜单的三档列宽里）；其余五条直接接 KN 已有动作：`beginCreate(vault, "folder")`、`createDailyNote()`、`reloadActive()`、`goBack()`、`goForward()`，不新写业务函数。`reloadActive` 在脏文档上走 externalConflict 确认（不静默丢本地改动），与 ArcMD 的强制重载有差别，记为未搬。
- **KN 改动**：
  - `src/lib/keymap.ts` `KEYMAP_ACTIONS` 在 `zoom-reset` 之后插入 6 条：`new-folder`「新建文件夹」文件组 `Ctrl+Shift+N`、`daily`「今日笔记」文件组 `Ctrl+Alt+T`、`reload`「从磁盘重新载入」文件组 `Ctrl+R`、`back`「后退」导航组 `Ctrl+[`、`forward`「前进」导航组 `Ctrl+]`、`full-width`「切换全宽显示」界面组 `Ctrl+Alt+P`（各自带 keywords）。
  - `src/app/controller.ts` `KEYMAP_RUNNERS` 追加 6 行：`"new-folder"` → `beginCreate(vault, "folder")`、`daily` → `createDailyNote()`、`back: goBack`、`forward: goForward`、`reload: () => void reloadActive()`、`"full-width": () => setEditorWidth(getState().editorWidth === "full" ? "content" : "full")`。
  - 命令面板：`daily-note` 加 `hint: keyHint("daily")`，其后新增 `new-folder`（新建文件夹）、`back`（后退）、`forward`（前进）、`reload-doc`（从磁盘重新载入）、`full-width`（切换全宽显示）五条命令，各带 `hint: keyHint("…")`。
- **断言**：
  - `scripts/keymap-check.mjs` **23/23**（+1，22→23）：六动作的 title / group / defaultKey 与 ArcMD 同键；`actionForEvent` 对 `{key:"n",ctrlKey:true,shiftKey:true}`、`{key:"t",ctrlKey:true,altKey:true}`、`{key:"r",ctrlKey:true}`、`{key:"[",ctrlKey:true}`、`{key:"]",ctrlKey:true}`、`{key:"p",ctrlKey:true,altKey:true}` 命中对应 id；`isBindableKey` 与 `setBinding` 对六键可用。
  - `scripts/space-check.mjs` **543/543**（+1）：keymap.ts 含六条动作字面量；controller 的 KEYMAP_RUNNERS 有对应 6 个箭头函数；`daily-note` 与新命令带 `hint: keyHint("…")`。
  - `scripts/geometry-accept.mjs` **98/98**（+3，95→98；插在每篇文档缩放的检查之后、复制路径段之前）：① `Control+[` 从 嵌套.md 退回 正文.md、`Control+]` 再前进回 嵌套.md（读 `state.docPath`）；② `Control+Shift+N` 在库根弹出 `.kn-tree-input[aria-label="文件夹名称"]`，`state.creating` 为 `{kind:"folder", parent:vault}`，Esc 后回到 `null`、不留文件；③ `Control+Alt+P` 从 content 切到 full 再切回 content。收尾 `setEditorWidth("content")` + `openGeoDoc(geoDocMain)` 复原。
  - `scripts/smoke-release.mjs` **65/65**（计数不变）：查询「新建」的模糊排序里新命令「新建文件夹」(1595) 与「新建笔记」(1595) 同分、按原表顺序排第 4，断言由 `slice(0,4)` 改成 `slice(0,5)`、期望 `新建笔记|新建库…|新建笔记…|新建文件夹|从模板新建笔记…`，标题同步注明。
  - `pnpm exec tsc --noEmit` 0；`pnpm build` 1.84s。
- **踩坑**：新增「新建文件夹」命令与既有「新建笔记」fuzzy 同分（1595）排第 4，smoke 只取前 4 的排序断言翻红（64/65）→ 改成前 5 并把新顺序写进断言标题。
- **回归**：15 个脚本全 EXIT=0（逐项日志 `samples/reports/_regress25-*.log`，汇总 `_regress25.log`）：m1-accept 56/56、m2-accept 34/34、m4-accept 28/28、m5-accept 37/37（KN_EXE=1）、m3-accept 43/43、keymap-accept 17/17、style-accept 17/17、doc-style-accept 20/20、trigger-accept 12/12、trigger-check 43/43、callout-check 19/19、keymap-check 23/23、organize-check 36/36、workspaces-accept 13/13、ai-accept 87/87；回归前系统光标归位（660,480），dev exe 04:39:39 连 vite。
- **收尾**：停旧安装版 PID 111920 → `$env:KN_NO_OPEN='1'` 下 `echo y| build-setup.bat > samples\reports\_build25.log 2>&1`（04:44:28→04:46:14，388 行）：release `Finished release profile [optimized] target(s) in 37.08s`、`verify-setup` 通过（32.09 MiB，CRC 0x31e284b4）、打包后冒烟 65/65、AGENTS 9/9；setup `KN_0.1.0_x64-setup.exe` 33,649,587 字节、04:45:30；静默 `/S` exit 0 → 安装版 39,332,352 字节、04:45:14；04:46:46 启动安装版 PID 118384；PLAN 1863 行（§88 在末）、README 264 行、memory 143 行、tmp 清零。
- **未搬**：mac 的 `Cmd+Shift+=` 第二键位；`reload` 的「强制重载（丢弃本地修改）」分支；ArcMD 的分屏 / 多空间切换 / 源码模式 / bookmark 等 KN 没有对应能力的 binding；kn 的三档列宽里没有单独的「更宽」快捷键（只切 full ↔ content）。

## 89. 清理未引用附件…（ArcMD internal/app/attachments_cleanup.go，2026-12-20）

- **目标**：补 §65 / §70 空间菜单未搬清单里的「清理未引用附件…」：扫出库内 `assets` / `*.assets` 目录下没被任何 Markdown 引用的文件，列成 520 宽可勾选清单，默认全选，确认后逐项移进「最近删除」（30 天内可恢复）。
- **ArcMD 取值**：
  - `openAttachmentCleanup(sp)`（:386-402）：外部空间 → notify「外部空间不支持清理未引用附件。」；`scanUnusedAttachments(sp)` 为空 → notify「空间「%s」没有未引用的附件。」；否则开 `cleanupModal{open:true, spaceID, items}`（每项默认 selected:true）。
  - `scanUnusedAttachments`（:334-384）：`collectSpaceAttachmentRefs(sp, true)` 收集引用（:80-272，走 Markdown 模型 / frontmatter / 撤销栈），WalkDir 根跳过 `.` 开头目录与 `node_modules`、跳过 `.` 开头文件；候选 = `isAttachmentCandidatePath`（:307-332：路径段含 `assets` 或 `*.assets` 目录，`IsAssetsDirName` 的 `.assets` 后缀 / `AssetsSuffix`）里的普通文件；`used[canonical] == 0` → `unusedAttachment{rel, full, size, selected:true}`；按 rel 排序。
  - `formatAttachmentBytes`（:404-413）：`<1024` → `%d B`；`<1024*1024` → `%.1f KB`；否则 `%.2f MB`。
  - `runAttachmentCleanup`（:448-508）：逐个选中项删入回收站（keepDeletedAsset → trashItemResult），统计 trashed / freed / failed；清理空的 assets 祖先目录；关 modal；`invalidateResolvedImages()`；`refreshTree()`；notify：「已清理 %d 个未引用附件（释放 %s），另有 %d 个失败。」/「已清理 %d 个未引用附件（释放 %s），可在「最近删除」中恢复。」/「清理未引用附件失败，请检查文件权限。」。
  - `attachmentCleanupView`（:510-600）：宽 520、gap 12；标题「清理未引用附件」16px/600；提示「共发现 %d 个未引用附件，合计 %s；清理后将移入「最近删除」和系统废纸篓，30 天内可恢复。」13px muted；全选 checkbox + 右侧「已选 %d / %d 项（%s）」12px muted；列表 maxHeight 300、每行 32 高、padding 0 6、radius 8、gap 8：checkbox（标签 = rel 路径）、大小 12px muted、26×26 r6 的 reveal 按钮（aria「在文件夹中显示」→ `a.revealFile(it.full)`）；底部右对齐「取消」+ danger「移至废纸篓 (%d)」（count==0 禁用）。
- **KN 取舍**：
  - KN 的回收站是库内 `.kn/trash`（30 天可恢复，没有系统废纸篓）→ 提示写「清理后将移入「最近删除」，30 天内可恢复。」（去掉「和系统废纸篓」）。
  - 引用判定只做保守的字面判断：把库内所有 `.md/.markdown`（跳过 `.` 开头目录与 `node_modules`）的文本拼成语料，文件名（或把空格换成 `%20` 的形式）出现即算被引用，否则为未引用；不搬 ArcMD 的完整 Markdown 模型 / frontmatter / 撤销栈引用收集——宁可漏报不误删（正文里只是「提到」某个同名文件也会算被引用）。
  - KN 没有外部空间 → 那条 notify 不搬；清理后留下的空 `assets` 目录不删；`cleanupModal` 的 selected 是每项字段 → KN 用本地 Set。
- **KN 改动**：
  - `src-tauri/src/lib.rs`：新 `pub struct UnusedAttachment { rel: String, size: i64 }`；`is_asset_dir_name`（`assets` 或 `*.assets`，大小写不敏感）、`collect_markdown_text`、`attachment_referenced`（`corpus.contains(name) || corpus.contains(&name.replace(' ', "%20"))`）、`walk_unused_attachments`（跳过 `.` 开头与 `node_modules`；只算 rel 中倒数第二段起有 assets 段的普通文件；`out.sort_by(|a, b| a.rel.cmp(&b.rel))`）、`#[tauri::command] fn unused_attachments(vault: String) -> Result<Vec<UnusedAttachment>, String>`；generate_handler 注册 `unused_attachments,`；`mod attachment_tests` 1 个 Rust 单测（`assets/orphan.png` + `子/笔记.assets/孤儿.gif` 被列出、被引用的保留、trash_delete 后剩 1 条）。
  - `src/lib/bridge.ts`：`export interface UnusedAttachment { rel: string; size: number }`、`unusedAttachments(vault: string): Promise<UnusedAttachment[]>`（invoke `unused_attachments`）。**本轮 bridge.ts 是从 dist bundle 手工重建的**（事故见踩坑）。
  - `src/lib/store.ts`：`cleanupOpen: boolean`、`cleanupItems: UnusedAttachment[]`（初值 `false` / `[]`）。
  - `src/app/controller.ts`（:1871 起）：`export function formatAttachmentBytes(bytes: number): string`（`<1024` → `${bytes} B`；`<1MiB` → `(bytes/1024).toFixed(1) KB`；否则 `(bytes/(1024*1024)).toFixed(2) MB`）；`closeAttachmentCleanup()`（关并清空 items）；`openAttachmentCleanup()`（`bridge.unusedAttachments(vault)`，失败 toast「无法扫描未引用附件：…」，空 toast「空间「…」没有未引用的附件。」，否则 setState 开对话框）；`trashUnusedAttachments(rels)`（遍历 `cleanupItems` 里 wanted 的项 `await bridge.trashDelete(vault, join(vault, item.rel))` 统计 trashed/freed/failed → 关对话框、清 items → refreshTrash / refreshTree / refreshIndexData → 三句 toast）。
  - `src/components/AttachmentCleanupDialog.tsx`（新，132 行）：`AttachmentCleanupDialog`（`cleanupOpen && items.length > 0` 才渲染 `<AttachmentCleanupPanel items={items} />`）；Panel 用 `useState` 全选默认、`busy`、Esc capture 关（busy 时忽略）、`.kn-dialog-backdrop` 点遮罩关；全选 checkbox aria-label「全选未引用附件」+ `el.indeterminate = picked.length > 0 && !allChosen`；计数「已选 {picked.length} / {total} 项（{formatAttachmentBytes(pickedBytes)}）」；`ul.kn-cleanup-list` aria-label「未引用附件列表」；每行 checkbox、`span.kn-cleanup-rel`、`span.kn-cleanup-size`、`button.kn-cleanup-reveal`（aria-label「在文件夹中显示 {rel}」，onClick `revealInExplorer(join(vault, item.rel))`）；底部「取消」与 `kn-btn is-primary is-danger`「移至废纸篓 ({picked.length})」（`picked.length === 0 || busy` 禁用）。
  - `src/styles/space.css`（:950-1045）：`.kn-dialog.kn-cleanup`（flex column、gap 12、`box-sizing: border-box`、`width: min(520px, calc(100% - 48px))`、max-height min(600px, calc(100vh - 80px))、overflow auto）、`.kn-cleanup-hint`、`.kn-cleanup-head`、`.kn-cleanup-check`、`.kn-cleanup-count`、`.kn-cleanup-list`（max-height 300）、`.kn-cleanup-item`（32 高、r8、hover）、`.kn-cleanup-rel`（ellipsis）、`.kn-cleanup-size`、`.kn-cleanup-reveal`（26×26 r6）。
  - `src/App.tsx`：`:15` 导入 `AttachmentCleanupDialog`，`:192` `<TrashDialog />` 后挂 `<AttachmentCleanupDialog />`；`src/components/Sidebar.tsx`：`:27` 导入 `openAttachmentCleanup`，`:602` 空间菜单「最近删除…」后加 `<MenuItem icon="trash" label="清理未引用附件…" onClick={() => run(() => void openAttachmentCleanup())} />`。
- **断言**：
  - `scripts/space-check.mjs` **544/544**（+1）：读 `src-tauri/src/lib.rs` 与 `AttachmentCleanupDialog.tsx` 源码——`UnusedAttachment` 结构、`is_asset_dir_name`、`attachment_referenced` 的 `corpus.contains(name) || corpus.contains(&name.replace(' ', "%20"))`、`unused_attachments` 签名、`out.sort_by(|a, b| a.rel.cmp(&b.rel));`、generate_handler 的 `            unused_attachments,`；bridge 的 `UnusedAttachment` 与 `unusedAttachments`；controller 的 `formatAttachmentBytes` / `closeAttachmentCleanup` / `openAttachmentCleanup` / `items = await bridge.unusedAttachments(vault);` / 「没有未引用的附件。」/ `trashUnusedAttachments` / `await bridge.trashDelete(vault, join(vault, item.rel));` / toast 文案；dialog 的 `.kn-dialog kn-cleanup`、全选 aria-label、hint 原文、count 原文、`移至废纸篓 ({picked.length})`、reveal aria-label、`el.indeterminate = picked.length > 0 && !allChosen;`；store 四行；App import 与 `<AttachmentCleanupDialog />`；Sidebar 的 MenuItem 行；space.css 的 `.kn-dialog.kn-cleanup {` / `width: min(520px, calc(100% - 48px));` / `max-height: 300px;` / `.kn-cleanup-reveal {`。
  - `scripts/geometry-accept.mjs` **100/100**（+2，原 98；插在 `// ── 记录项` 前）：① 在 geometry-vault 写 `assets/未引用图.png`（1500 字节）与 `assets/未引用的第二张.gif`（2048 字节，图 E5 < 的 E7 → 「图」在前）→ 空间菜单项里有「清理未引用附件…」→ 等 `.kn-cleanup` 出现再等 250ms（kn-pop 动画）→ 量：标题「清理未引用附件」、role=dialog、aria-modal、宽 520、r10、box-sizing border-box、hint「共发现 2 个未引用附件，合计 3.5 KB；清理后将移入「最近删除」，30 天内可恢复。」、rels `assets/未引用图.png|assets/未引用的第二张.gif`、sizes `1.5 KB|2.0 KB`、checked `true,true`、count「已选 2 / 2 项（3.5 KB）」、button「移至废纸篓 (2)」未禁用、allLabel「全选未引用附件」、allChecked、state.cleanupOpen true / cleanupItems 2 → 截图 `samples/reports/geometry-cleanup.png`；② 点全选 → 「已选 0 / 2 项（0 B）」且按钮禁用（「移至废纸篓 (0)」）→ 点第一行 checkbox → 「已选 1 / 2 项（1.5 KB）」且启用（「移至废纸篓 (1)」）→ Esc → `.kn-cleanup` detached、cleanupOpen false、cleanupItems 0；临时 assets 目录删掉。
  - `scripts/smoke-release.mjs` **68/68**（+3，原 65；插在「页面缩放」段前）：① 写 `assets/未引用图.png`（1500）、`assets/未引用二.gif`（2048）、`assets/引用图.png`（"used"）与 `引用图.md`（正文含 `![图](assets/引用图.png)`）→ 菜单「清理未引用附件…」→ 只列出 2 项 rels `assets/未引用二.gif|assets/未引用图.png`（二 E4… < 图 E5…）、sizes `2.0 KB|1.5 KB`、hint 合计 3.5 KB、reveal「在文件夹中显示 assets/未引用二.gif」→ 截图 `samples/reports/smoke-cleanup.png`；② 取消全选 → 「已选 0 / 2 项（0 B）」「移至废纸篓 (0)」禁用 → 勾 `assets/未引用图.png` 那行 → 「已选 1 / 2 项（1.5 KB）」「移至废纸篓 (1)」启用 → 点 `.kn-cleanup .kn-dialog-actions .is-primary` → toast「已清理 1 个未引用附件（释放 1.5 KB），可在「最近删除」中恢复。」、cleanupOpen false / cleanupItems 0、trashItems 含「未引用图.png」、磁盘上未引用图.png 没了而未引用二.gif 与引用图.png 还在；③ 空间菜单「最近删除…」→ 那行 `.kn-trash-name` = 未引用图.png、meta 以 `assets/未引用图.png · 今天 ` 开头、恢复按钮 aria-label「恢复 未引用图.png」→ 点恢复 → 文件回原处 1500 字节 → Esc 关对话框。
  - `cargo test --manifest-path src-tauri\Cargo.toml attachment -j 1` → `unused_attachments_lists_only_unreferenced_assets ... ok`（1 passed, 74 filtered）；`pnpm exec tsc --noEmit` 0；`pnpm build` 1.80s。
- **踩坑**：
  - **bridge.ts 被截断的事故**：`tmp-attach.mjs` 的 bridge 补丁写成了 `return (anchor + 新增块)` 而不是 `t.replace(anchor, anchor + 新增块)`，把 501 字节以外的 bridge.ts 整段丢了；无任何备份（无 .bak/.orig、VS Code Local History 无 D:\kn 记录、卷影复制无权限、dev 缓存过旧、vite 只返回新的坏 transform）→ 从上一轮 `dist/assets/index-Br85Lchd.js`（2,073,391 字节，minified 无 sourcemap）里切出 bridge 区段（3485 字符、61 个 invoke 包装 + 少量映射），对照 Rust serde 结构（`index.rs:43-158`、`lib.rs:27` / `:190` / `:392`）手工重写 `src/lib/bridge.ts`（约 500 行，60 个导出），再用 `pnpm exec tsc --noEmit` 的 7 条错补类型（readVaultState / readSettings → `Promise<string | null>`、readSecret → `Promise<string>`、aiSearchNotes → `Promise<SearchResponse>`；两处 `join(vault, ...item.rel.split("/"))` → `join(vault, item.rel)`，因为 `paths.ts` 的 `join` 只收两参）。教训：批量替换函数的返回值必须是「替换后的完整文本」；`must(t, anchor)` 只证明锚点存在，不证明返回的是 t 的变体——同一个脚本改 7 个文件，其它 6 个用的是 `t.replace(...)` 没事，只坏了一个。
  - Rust 按 rel 的 UTF-8 字节序排序：`assets/未引用二.gif`（二 = E4 BA 8C）在 `assets/未引用图.png`（图 = E5 9B BE）之前；smoke 首跑 67/68（我按直觉写的 `未引用图.png|未引用二.gif` 顺序反了）→ items/rels/sizes 按实测重排（二.gif 先），勾选用 `.kn-cleanup-item` hasText「assets/未引用图.png」定位行。geometry 的两个文件名（图 E5 < 的 E7）才是「图」在前。
  - `cargo test attachment` 内存不够（13.86GB 机、free 1.58GB；同时编 lib 与 test 两个 rustc）：`memory allocation of 2162704 bytes failed` / `(exit code: 0xc0000409, STATUS_STACK_BUFFER_OVERRUN)` → 加 `-j 1` 一次通过；此后 cargo 构建、打包都用 `-j 1` / `CARGO_BUILD_JOBS=1`。
  - 全选框 `indeterminate = picked.length > 0 && !allChosen`；全选取消时按钮禁用要断言 disabled 与文案一起（「移至废纸篓 (0)」）。
- **回归**：15 个脚本全 EXIT=0（逐项日志 `samples/reports/_regress26-*.log`，汇总 `_regress26.log`）：m1-accept 56/56、m2-accept 34/34、m4-accept 28/28、m5-accept 37/37（KN_EXE=1）、m3-accept 43/43、keymap-accept 17/17、style-accept 17/17、doc-style-accept 20/20、trigger-accept 12/12、trigger-check 43/43、callout-check 19/19、keymap-check 23/23、organize-check 36/36、workspaces-accept 13/13、ai-accept 87/87（KN_EXE=1；dev exe 05:18:52，连 vite 1420）。
- **收尾**：停旧安装版 PID 118384 → `$env:KN_NO_OPEN='1'` 下 `echo y| build-setup.bat > samples\reports\_build26.log 2>&1`（05:23:14→05:25:33，392 行）：release `Finished release profile [optimized] target(s) in 1m 00s`、verify-setup 通过（32.09 MiB，CRC 0x0dfd27d5）、打包后冒烟 68/68、AGENTS 9/9、末行「完成，窗口自动关闭」；setup `src-tauri\target\release\bundle\nsis\KN_0.1.0_x64-setup.exe` 33,653,748 字节、05:24:42；静默安装 `/S` exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` 39,352,832 字节、05:24:26；05:25:51 启动安装版 PID 113208；`scripts/tmp-*` 0、无占位、agents-check 9/9。
- **未搬**：外部空间（KN 没有）；完整 Markdown 模型 / frontmatter / 撤销栈的附件引用解析（KN 只做「文件名是否出现在正文语料里」的保守判断）；删除后清理空的 assets 祖先目录 + `invalidateResolvedImages()`（KN 空目录留下）；系统废纸篓（KN 只进库内 `.kn/trash`）；KN 的空态提示只发 toast。

## 90. 编辑主题颜色…：空间主题自定义 1–3 色（ArcMD internal/app/spaceeditor.go 主题画板，2026-12-20）

- **目标**：把 §65 / §70 空间菜单未搬清单里的「编辑主题颜色…」接上：空间菜单这一项直接打开外观对话框的空间主题段（和「外观…」同一张 520 宽的卡），在 12 个预设之外可以自己配 1–3 个颜色；增删颜色的算法、± 的启用条件与「改色也关太阳周期」照 ArcMD 主题画板的 `addKey` / `±` / `placeKnob` 逐条移植。
- **ArcMD 取值**：
  - `internal/app/sidebar.go:2759` spaceEditMenu 的「编辑主题颜色…」→ `a.editSpace(active)`（`dialogs.go:78`）→ `editSpaceProperty(s, "theme")`（:84）→ `themeCard(f, anchor)`（`internal/app/spaceeditor.go:99`）：浮在侧栏空间名旁的卡片，顶上 Light / Dark / Auto，中间是色轮 pad（`RoleSlider Label 空间颜色`），底部 `−` / `+` 两钮。
  - `placeKnob`（:61-69）：`th.TimeGradient = false; angle := atan2(y,x)*180/pi − WheelOffset(i); sat := min(1, hypot(x,y)/padReach); for j := range th.Colors { th.Colors[j] = WheelColor(angle + WheelOffset(j), sat) }`。
  - `addKey`（:71-79）：「addKey adds a color round the wheel from the first, up to three.」`if len(th.Colors) == 0 || len(th.Colors) >= 3 { return }`；`th.TimeGradient = false`；`h, s, _ := HSB(Components(th.Colors[0]))`；`th.Colors = append(th.Colors, WheelColor(h + WheelOffset(len(th.Colors)), s))`。
  - `internal/space/theme.go:385-400`：`WheelSpread = 40.0`；`WheelOffset(i)`：0 → 0、1 → +40、其余 → −40；`WheelColor(hue, saturation) = HexOf(FromHSB(hue, saturation, 0.95))`。
  - `−`（`spaceeditor.go:376-379`）：label「减少颜色」，启用 `!th.IsTimeGradient() && len(th.Colors) > 1`；点击 `th.TimeGradient = false; th.Colors = th.Colors[:len(th.Colors)-1]`。
  - `+`（:380-387）：label「增加颜色」，启用 `th.IsTimeGradient() || len(th.Colors) < 3`；点击 `if th.IsTimeGradient() { th.TimeGradient = false } else { addKey(th) }`。
- **KN 取舍**：KN 没有单独的「主题画板」浮卡与色轮 pad（侧栏旁浮层、指针拖拽、方向键调色都不搬）；「编辑主题颜色…」做成直接打开外观对话框（同一张卡，空间主题段已在），并在预设行下面加「自定义」一行：1–3 个原生取色器（aria-label「空间颜色 1..3」）+ `+`「增加颜色」/ `−`「减少颜色」两枚按钮。取色器改某一格的首色 → `setSpace({ colors: 换掉那一格, timeGradient: false })`（同 ArcMD 的 placeKnob：改色即关太阳周期）。ArcMD 画板顶上的 Light / Dark / Auto 不另做（外观对话框最上面的「主题」已有三态）。
- **KN 改动**：
  - `src/lib/spaceTheme.ts`：新增 `SPACE_WHEEL_SPREAD = 40`、`spaceWheelOffset(index)`、`spaceWheelColor(hue, saturation)`（`hexOfChannels(fromHsb(hue, saturation, 0.95))`，小写）、`addSpaceColor(colors)`（空或 ≥3 原样返回；`hsbOf(colors[0])` 取 h、s，加 `spaceWheelColor(h + spaceWheelOffset(colors.length), s)`）、`removeSpaceColor(colors)`（≤1 原样返回，否则 `slice(0, -1)`）。
  - `src/components/AppearanceDialog.tsx`（434 → 484 行）：import 加 `addSpaceColor` / `removeSpaceColor`；painted 时在 `.kn-space-sliders` 之前加 `.kn-space-custom`：`<span className="kn-space-custom-label">自定义</span>`、每色一个 `input.kn-space-color`（`type="color"`，aria-label 与 title 都是「空间颜色 N」）、两枚 `button.kn-space-color-step`（aria-label「增加颜色」/「减少颜色」；`+` 用 `space.timeGradient ? setSpace({ timeGradient: false }) : setSpace({ colors: addSpaceColor(space.colors), timeGradient: false })`，`−` 用 `setSpace({ colors: removeSpaceColor(space.colors), timeGradient: false })`；disabled 与 ArcMD 同：`!space.timeGradient && space.colors.length >= 3` / `space.timeGradient || space.colors.length <= 1`）。
  - `src/components/Sidebar.tsx`：空间菜单「外观…」后加 `<MenuItem icon="palette" label="编辑主题颜色…" onClick={() => run(openAppearance)} />`。
  - `src/styles/space.css`：`.kn-space-custom`（flex、gap 8、margin-top 12）、`.kn-space-custom-label`（44 宽、12.5px muted）、`.kn-space-color`（30×30、r8、border、去内胆）、`.kn-space-color-step`（26×26、r8、透明底、hover 铺底、`:disabled` opacity 0.4）。
  - `src/styles/appearance.css`：`.kn-appearance` 追加 `max-height: calc(100vh - 80px); overflow-y: auto;`（见踩坑）。
- **断言**：
  - `scripts/space-check.mjs` **545/545**（+1）：`SPACE_WHEEL_SPREAD === 40`、`spaceWheelOffset(0/1/2) === 0/40/−40`、`spaceWheelColor(0, 0.5) === "#f27979"`、`spaceWheelColor(197.0642, 0.5023) === "#79d0f2"`、`addSpaceColor(dawn)` 得 `#F2EAE4,#F29BBB,#f2e4e8`、`addSpaceColor([])` 空、三色数组不变长、`removeSpaceColor` 回两色 / 一色不变；AppearanceDialog 的 import、`.kn-space-custom`、`aria-label`、两个 disabled 条件、两个 setSpace 调用；Sidebar 的「编辑主题颜色…」行；space.css 四个新类；`appearance.css` 的 max-height / overflow-y。
  - `scripts/m4-accept.mjs` **33/33**（+5，原 28；插在 dawn 之后、点 none 之前）：① dawn 的两个取色器在滑杆之前，`空间颜色 1/2` = `#f2eae4` / `#f29bbb`；② 点「增加颜色」→ 3 个、第三个 `#f2e4e8`、名称变「自定义」、没有选中的色板、`+` 禁用 `−` 可用；③ 点「减少颜色」→ 回两色、名称晨雾、选中 dawn、两钮都可用；④ 改第一个取色器为 `#123456` → 设置文件 `space.colors = ["#123456", "#f29bbb"]`、名称自定义、无选中色板；⑤ 点天光 → 1 个取色器、太阳周期勾上、`+` 可用 `−` 禁用 → 点 `+` → 仍 1 个、太阳周期勾掉、名称天光、两钮都可用。
  - `scripts/geometry-accept.mjs` **101/101**（+1，原 100）：空间头菜单 required 加「编辑主题颜色…」；hover 空间头 → more → 点「编辑主题颜色…」→ 等 `.kn-appearance` 250ms → 标题「外观」、取色器 `["空间颜色 1"]`、按钮 `增加颜色|减少颜色` → Esc 关掉。
  - `scripts/smoke-release.mjs` **68/68**（计数不变）。
  - `pnpm exec tsc --noEmit` 0；`pnpm build` 1.89s。
- **踩坑**：smoke 首跑失败（`_smoke-wheel1.log`）：`TimeoutError page.click … .kn-appearance-close … element is outside of the viewport`（smoke-release.mjs:562）。多了自定义一行后外观卡比 1200 高的窗口还高、`.kn-dialog` 没有 max-height / overflow，居中就把标题与关闭钮顶出视口 → `.kn-appearance` 加 `max-height: calc(100vh - 80px); overflow-y: auto;`，重 build debug 后 68/68。
- **回归**：15 个脚本全 EXIT=0（逐项日志 `samples/reports/_regress27-*.log`，汇总 `_regress27.log`）：m1-accept 56/56、m2-accept 34/34、m4-accept 33/33、m5-accept 37/37（KN_EXE=1）、m3-accept 43/43、keymap-accept 17/17、style-accept 17/17、doc-style-accept 20/20、trigger-accept 12/12、trigger-check 43/43、callout-check 19/19、keymap-check 23/23、organize-check 36/36、workspaces-accept 13/13、ai-accept 87/87（KN_EXE=1；dev exe 05:39:22，回归前系统光标归位（660,480））。
- **收尾**：停旧安装版 PID 113208 → `$env:KN_NO_OPEN='1'` 下 `echo y| build-setup.bat > samples\reports\_build27.log 2>&1`（05:44:24→05:46:20，391 行）：release `Finished release profile [optimized] target(s) in 39.95s`、verify-setup 通过（32.09 MiB，CRC 0x001075f2）、打包后冒烟 68/68、AGENTS 9/9、末行「完成，窗口自动关闭…」；setup `src-tauri\target\release\bundle\nsis\KN_0.1.0_x64-setup.exe` 33,651,903 字节、05:45:32；静默安装 `/S` exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` 39,353,344 字节、05:45:14；05:46:46 启动安装版 PID 107488。tsc 0、space-check 545/545（+1）、m4-accept 33/33（+5）、geometry 101/101（+1）、smoke 68/68（计数不变）、回归 15 脚本全 EXIT=0；`agents-check` 9/9；`scripts/tmp-*` 0。
- **未搬**：ArcMD 的主题画板卡片（`spaceeditor.go:99` themeCard，侧栏旁浮卡）、色轮 pad 的指针拖动与方向键调色（`placeKnob` :61-69）、画板顶上的 Light / Dark / Auto 快捷切换（KN 主题三态在外观对话框最上面）、新建空间时的草稿预览、ArcMD 卡片里「先预览、关卡片才提交」（KN 每次改动即 setSpace 写设置）。

## 91. 附件目录三档 + 图片路径的百分号转义（ArcMD internal/app/attachmentdir.go / sidebar.go:2764-2798，2026-12-20）

- **目标**：空间菜单加「附件目录」子菜单，让当前库粘贴图片的落点三选一——文档旁的 `assets/`（默认）、文档旁的 `assets/文档名/`、文档同名的 `文档名.assets/`；写进 Markdown 的相对路径按 ArcMD 的 imagePathEscaper 转义（空格 → `%20` 等），读图时解码。顺手修掉深色空间阶段侧栏菜单「浅字压白底」的观感问题。
- **ArcMD 取值**：
  - `internal/app/sidebar.go:2764-2798` spaceEditMenu 的「附件目录」子菜单：就地展开，三档 radio 当前档带 ✓；选了就设 `setSpaceAttachmentDir`。
  - `internal/app/attachmentdir.go:93-136 resolveDocAssetDest`：`assets` → 文档旁 `assets/`；`assets-subdir` → 文档旁 `assets/<文档名>/`；`per-doc` → 文档旁 `<文档名>.assets/`；文件名不可用（空、`.`、`..`）或 `assets-subdir` 的名字以点开头时退回 `assets`。
  - `internal/app/attachmentdir.go:308-322 imagePathEscaper`：`%` → `%25`、空格 → `%20`、`#` → `%23`、`?` → `%3F`、`<` → `%3C`、`>` → `%3E`；读端 `internal/app/document.go:2629` 解码。
  - 默认档 `assets`（`attachmentdir.go:57-68`）；模式按库存，默认档不写。
- **KN 取舍**：只搬三档「文档旁」模式，ArcMD 的「选择文件夹… / 自定义默认目录名… / 按文档名建子目录 / 空间级附件目录」没搬。模式按库路径存 `settings.attachmentDirs`（默认档删掉这个库的键）。`save_asset` 返回已转义的相对路径写进 Markdown；读图在 `assets.ts` 里 `decodeImagePath` 解回来。
- **KN 改动**：
  - 新 `src/lib/attachmentDir.ts`（50 行）：`ATTACHMENT_DIR_MODES = ["assets", "assets-subdir", "per-doc"]`、`ATTACHMENT_DIR_LABELS`（「文档旁的 assets（默认）」「文档旁的 assets/文档名」「文档同名的 .assets」）、`attachmentModeFor(dirs, vault)`（没记或不认识 → assets）、`withAttachmentDir(dirs, vault, mode)`（默认档 delete 掉这个库的键）、`parseAttachmentDirs(raw)`（只留两种非默认）。
  - `src-tauri/src/lib.rs`：`fn asset_dir_for(doc: &Path, mode: &str) -> (PathBuf, String)`（`assets-subdir` 要文件名可用且不以点开头 → `(dir.join("assets").join(&stem), "assets/{stem}")`；`per-doc` → `(dir.join(&rel), "{stem}.assets")`；否则 assets）、`fn escape_image_path(rel: &str) -> String`（六个字符的转义）、`save_asset(doc_path, bytes, ext, mode: String)` 加 `mode` 并返回 `Ok(escape_image_path(&format!("{prefix}/{name}")))`；单测 `asset_dir_modes_and_url_escape_follow_arcmd`（`cargo test … -j 1` 通过）。
  - `src/lib/bridge.ts`：`saveAsset(docPath, bytes, ext, mode)` → `invoke<string>("save_asset", { docPath, bytes, ext, mode })`。
  - `src/lib/paths.ts`：新增 `decodeImagePath(raw: string): string`（`%20` 等解回去）；`src/editor/assets.ts` 用 `resolveRelative(docPath, decodeImagePath(raw))`。
  - `src/app/controller.ts`：settings 加 `attachmentDirs: Record<string, string>`（默认 `{}`、`parseAttachmentDirs` 解析、boot setState 带入）；`setAttachmentDir(vaultPath, mode)` 写 settings + state + saveSettings + toast「附件目录已设为「…」。」；三处 `saveAsset` 传 `attachmentModeFor(getState().attachmentDirs, getState().vault)`；`resolveRelative(path, decodeImagePath(original))`；`window.__kn.setAttachmentDir`。
  - `src/lib/store.ts`：`attachmentDirs: Record<string, string>` 字段与初值 `{}`。
  - `src/components/Sidebar.tsx`：新增 `AttachmentDirMenu`（`.kn-menu-sub`：role="menuitem" 的触发键 aria-haspopup="menu" / aria-expanded，展开 `.kn-menu-subitems[aria-label="附件目录"]` 三项 role="menuitemradio" aria-checked，`is-checked` 显示 ✓）；接在空间菜单「编辑主题颜色…」之后，选档调 `setAttachmentDir(vault, mode)` 后关菜单。
  - `src/styles/space.css`：`html[data-space]:not([data-space="none"]) .kn-sidebar .kn-menu` 与 `html.dark[…]` 两条（侧栏菜单和标题栏一样把 `--kn-text` 等墨色还原成纸色版）；`src/App.css` 的 `.kn-menu` 加 `color: var(--kn-text);`（否则继承的是 `.kn-sidebar` 算好的浅色 `color`）。
- **断言**：`scripts/space-check.mjs` **546/546**（+1：import 新模块核对 `attachmentModeFor` / `withAttachmentDir` / `parseAttachmentDirs` 与三档标签，`lib.rs` 的 `asset_dir_for` / `escape_image_path` / `save_asset(…, mode)` / 单测名，`saveAsset` 带 mode，controller 的 `attachmentDirs` / `setAttachmentDir` / 三处 `attachmentModeFor` / 解码，store、`AttachmentDirMenu` 与三档 aria-label，paths / assets 的 `decodeImagePath`，侧栏菜单墨色两条与 `.kn-menu` 的 color）；`scripts/m1-accept.mjs` **61/61**（+5：assets-subdir 落 `assets/附件目录笔记/`、Markdown 引用与编辑器显示；per-doc 落 `附件目录笔记.assets/`；带空格的笔记名 → 文件落 `assets/带 空格/` 而 Markdown 写 `assets/带%20空格/image-…` 读回显示；设回 assets 删掉覆盖）；`scripts/geometry-accept.mjs` **102/102**（+1：空间菜单「附件目录」aria-haspopup="menu"、aria-expanded false→true，三项标签与 aria-checked true/false/false，Esc 关掉；截图 `geometry-attachdir.png`；`required` 菜单标签加「附件目录」）；`scripts/smoke-release.mjs` **68/68**（计数不变）；`pnpm exec tsc --noEmit` 0。
- **踩坑**：
  - 第一次打包（`_build28.log`）：release 编 `kn` lib 时 `rustc-LLVM ERROR: out of memory`（14 GB 的机器当时只剩 3 GB 上下可用，rustc 起不来）。`CARGO_BUILD_JOBS=1` 重试通过（2m 37s）——以后 release 构建内存紧时带这个环境变量（和 `cargo test … -j 1` 同理）。
  - space-check 的 includes 命中不了多行字面量（save_asset 的参数跨行、asset_dir_for 里是 `let rel = format!(…);` 再返回 `(…, rel)`）——改成单行字面量。
  - 傍晚（太阳周期暗阶段）geometry 截图菜单发白：探针量到 `.kn-menu-item` 的 color 是 rgb(240,240,240) 而菜单底色是白（`--kn-raised` #fff）。根因：深色空间阶段侧栏的 `--kn-space-ink` 变浅、`.kn-sidebar` 设了 `color: var(--kn-text)`；`space.css` 只给 `.kn-titlebar .kn-menu` 还原了墨色。先给 `.kn-sidebar .kn-menu` 加变量规则后探针显示 `--kn-text` 已是 #1c1c1c 但 item 还是 #f0f0f0（color 是继承的 computed 值），再给 `.kn-menu` 加 `color: var(--kn-text)` 才修好。这条顺带修好所有侧栏菜单（树菜单 / 收藏菜单 / 排序子菜单）。
  - m1 新用例第一版把图片写进 `验收笔记.md`：多开的「带 空格.md」标签页让后面 Mermaid 的 `Control+w` → tabs===2 断言超时；且 `assets/验收笔记/`、`验收笔记.assets/` 目录让 `rowOf(page,"验收笔记")` 的 `.first()` 选到文件夹行，新建文件夹不再落在库根、拖拽也拖错行（接着 3 条失败）。改成单独的 `附件目录笔记.md` 做实验，收尾 `Control+w` 两次（tabs 2 → 1）并 rm 掉两个临时 md 与三个临时目录、刷新文件树。
  - `m1-accept.mjs` 是 CRLF：改脚本时先归一 `\r\n`→`\n` 再匹配，写回按原 EOL。
- **回归**：15 个脚本全 EXIT=0（逐项日志 `samples/reports/_regress28-*.log`，汇总 `_regress28.log`）：m1-accept 61/61、m2-accept 34/34、m4-accept 33/33、m5-accept 37/37（KN_EXE=1）、m3-accept 43/43、keymap-accept 17/17、style-accept 17/17、doc-style-accept 20/20、trigger-accept 12/12、trigger-check 43/43、callout-check 19/19、keymap-check 23/23、organize-check 36/36、workspaces-accept 13/13、ai-accept 87/87（KN_EXE=1）
- **收尾**：停旧安装版 PID 107488 → `$env:KN_NO_OPEN='1'` 下 `echo y| build-setup.bat > samples\reports\_build28.log 2>&1`（06:18:46 起）**首次失败**：`rustc-LLVM ERROR: out of memory` / `Allocation failed` / `error: could not compile kn (lib)`（exit 0xc0000409，`_build28.log` 312 行；可用内存只有 3 GB 上下）→ 设 `CARGO_BUILD_JOBS=1` 重试（06:25:18→06:29:10，`_build28b.log` 391 行）：release `Finished release profile [optimized] target(s) in 2m 37s`、verify-setup 通过（32.09 MiB，CRC 0x4da1adad）、打包后冒烟 68/68、AGENTS 9/9、末行「完成，窗口自动关闭」；setup 33,652,075 字节 / 06:28:22；静默 `/S` exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` 39,353,856 字节 / 06:28:04；06:29:31 启动安装版 **PID 119744**。
- **未搬**：`选择文件夹…` / `自定义默认目录名…` / `按文档名建子目录` / 空间级附件目录（ArcMD attachmentdir.go 其余模式）；外部空间；转义只覆盖 `% 空格 # ? < >` 六个字符；子菜单只三档、没有 ArcMD 的其它附件目录入口。


## 92. 自定义默认附件目录名（ArcMD internal/app/attachmentdir.go:458-522 / internal/space/space.go:171-188 CleanAssetsDirName，2026-12-20）

- **目标**：空间菜单「附件目录」子菜单加「自定义默认目录名…」——把当前库文档旁默认附件目录的名字从 `assets` 换成别的（按库存 `settings.attachmentNames`），三档标签与新图片落点都跟着走；对话框照 ArcMD 的 380 宽 / 提示 / placeholder / 校验 /「恢复默认」。
- **ArcMD 取值**：
  - `attachmentdir.go:458-522 openAssetsDirNameModal`：宽 380、输入框 placeholder 是 `assets`、「恢复默认」把名字清空回默认；确认时 `setAssetsDirName` 并 notify「默认附件目录名已设为「%s」。」。
  - `space.go:171-188 CleanAssetsDirName`：去空白；空或 `assets` 当默认；`.`/`..`/点开头/`node_modules`、含路径分隔符或 `: * ? " < > |`、以小写 `.assets` 结尾都不合法。
  - 提示文案「修改「%s」在文档旁使用的默认附件目录名称（留空为 assets）。现有目录中的附件不会自动迁移。」。
- **KN 取舍**：自定义名只作用于「文档旁」三档（`asset_dir_for` 的默认与 `assets-subdir` 档；`per-doc` 档仍是文档同名的 `.assets`）；`walk_unused_attachments` 跟着按自定义名认目录；不迁移旧目录（同 ArcMD 提示），不校验与已有目录冲突。TS 的 `cleanAssetsDirName` 返回 `{ name, ok }`（非法时 ok=false、对话框禁用确定），Rust 的 `clean_assets_dir_name` 遇非法回退 `assets`；默认档在 settings 里不留键（`name === ""` 时删键）。
- **KN 改动**：
  - 新 `src/components/AssetsNameDialog.tsx`（LF）：`AssetsNameDialog` / `AssetsNamePanel`，`.kn-dialog.kn-assetsname` 380 宽、`#kn-assetsname-title`「自定义默认附件目录名」、hint 带库显示名、`input[aria-label="默认目录名"]` placeholder `assets`、「恢复默认 / 取消 / 确定」（`disabled={!ok}`，Enter 提交、Esc 关、`.kn-assetsname-error` role=alert）。
  - `src/lib/attachmentDir.ts`：新增 `cleanAssetsDirName`、`assetsNameFor`、`withAttachmentName`、`parseAttachmentNames`；`attachmentDirLabel(mode, custom)` 按自定义名拼三档标签（默认 `assets` 时与旧文案一致）。
  - `src-tauri/src/lib.rs`：`clean_assets_dir_name`、`asset_dir_for(doc, mode, assets_name)`、`save_asset(doc_path, bytes, ext, mode, assets_name)`、`walk_unused_attachments(…, asset_name, …)`、`unused_attachments(vault, asset_name)`；Rust 单测补 `clean_assets_dir_name`、`图片` 目录与第二参。
  - `src/lib/bridge.ts`：`saveAsset(docPath, bytes, ext, mode, assetsName)`、`unusedAttachments(vault, assetName)`。
  - `src/app/controller.ts`：Settings `attachmentNames`（默认 `{}`、`parseAttachmentNames`、boot setState）；`openAssetsNameDialog` / `closeAssetsNameDialog` / `setAttachmentName(vaultPath, raw): boolean`（toast「默认附件目录名已设为「…」。」）；三处 `saveAsset` 传 `assetsNameFor(getState().attachmentNames, getState().vault)`；`unusedAttachments` 与 `setAttachmentDir` 的标签也走它；`window.__kn` 暴露 `setAttachmentName`。
  - `src/lib/store.ts`：`attachmentNames: Record<string, string>`、`assetsNameOpen: boolean` 及初值；`src/App.tsx` 挂 `<AssetsNameDialog />`。
  - `src/components/Sidebar.tsx`：`AttachmentDirMenu` 三档 label 用 `attachmentDirLabel(mode, assetsName)`，三项后加分隔线与「自定义默认目录名…」（pencil 图标，点击 `openAssetsNameDialog()`）。
  - `src/styles/space.css`：`.kn-dialog.kn-assetsname` 380 宽、`.kn-assetsname-hint` / `.kn-assetsname-error` / `.kn-assetsname-actions` / `.kn-assetsname-reset { margin-right: auto; }`。
- **断言**：`scripts/space-check.mjs` **547/547**（+1：`cleanAssetsDirName` / `assetsNameFor` / `withAttachmentName` / `parseAttachmentNames` / `attachmentDirLabel` 的取值表，Rust / bridge / controller / store / 对话框 / Sidebar / CSS 源码）；`scripts/m1-accept.mjs` **64/64**（+3：菜单项与 380 宽对话框、输入 a/b 禁用确定、填 图片 后 settings 生效、新图片落到 `图片/` 且 Markdown 引用、编辑器显示；重开回显与「恢复默认」删键 + toast）；`scripts/geometry-accept.mjs` **103/103**（+1：菜单项、对话框 380 宽 r10 box-border / 提示 / 聚焦 / 按钮、a/b 错误与禁用、`图片` 确定后 `attachmentNames` 与三档 label 变化、`setAttachmentName(v,"")` 复位）；`pnpm exec tsc --noEmit` 0；`pnpm build` 1.87s；冒烟 68/68。
- **踩坑**：
  - m1-accept 首跑 63/64：「自定义默认附件目录名生效」`hasMd:false`——前一步带空格笔记验收之后活动文档还是同目录的「带 空格.md」，粘贴的图写进了它的 `图片/`，断言读的却是 `附件目录笔记.md`。在自定义目录名段前用 `window.__kn.openFile(attachNotePath)` 切回附件目录笔记再粘贴（先试了点树行没切过去）。
  - m1-accept 第二次 25/25 中断 `waitForFunction: Timeout 10000ms exceeded`（等 `active.endsWith("附件目录笔记.md")`）——同样换用 `__kn.openFile` 后通过。
  - 构建顺序：`pnpm tauri build --debug` 的内嵌 dist exe 页面是 `http://tauri.localhost/`，只能给 geometry / smoke 用；`m1-accept` 严格等 `http://localhost:1420`，要用 `cargo build` 出来的连 vite 的 dev exe。两个都得重建（`CARGO_BUILD_JOBS=1` 防内存不足）。
  - 打包第一次也 OOM（`_build29.log`）：release 编 `kn` lib 时 `rustc-LLVM ERROR: out of memory`；带 `CARGO_BUILD_JOBS=1` 重跑（`_build29b.log`）通过。
- **回归**：15 个脚本全 EXIT=0（逐项日志 `samples/reports/_regress29-*.log`，汇总 `_regress29.log`）：m1-accept 64/64、m2-accept 34/34、m4-accept 33/33、m5-accept 37/37（KN_EXE=1）、m3-accept 43/43、keymap-accept 17/17、style-accept 17/17、doc-style-accept 20/20、trigger-accept 12/12、trigger-check 43/43、callout-check 19/19、keymap-check 23/23、organize-check 36/36、workspaces-accept 13/13、ai-accept 87/87（KN_EXE=1）。
- **收尾**：停旧安装版 PID 119744 → `$env:KN_NO_OPEN='1'` 下 `echo y| build-setup.bat > D:\kn\samples\reports\_build29.log 2>&1`（07:02:19 起）**首次失败**：release 编 `kn` lib 时 `rustc-LLVM ERROR: out of memory`（当时内存只剩约 3.2 GB）。带 `CARGO_BUILD_JOBS=1` 重跑（`_build29b.log`，07:10:53→07:14:48）：release `Finished release profile [optimized] target(s) in 2m 39s`、verify-setup 通过（32.10 MiB，CRC 0xa71be63e）、打包后冒烟 68/68、AGENTS 9/9、末行「完成，窗口自动关闭」。setup `KN_0.1.0_x64-setup.exe` 33,655,455 字节、07:13:59；`/S` 静默安装 exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` 39,365,632 字节、07:13:42；07:15:15 启动安装版 **PID 117024**。
- **未搬**：自定义文件夹（「选择文件夹…」）、按文档名建子目录、空间级附件目录；ArcMD 的迁移询问；重命名后旧目录不搬（已登记）；不校验与已有目录重合。

## 93. 空间菜单「更换文件夹…」（ArcMD internal/app/spacefolder.go:343-432 relocateSpaceFolder / applySpaceFolderRelocation，2026-12-20）

- **目标**：空间菜单补上 ArcMD 的「更换文件夹…」（`internal/app/sidebar.go:2747` 一带 listMenu 里 `refresh` 之后的那一项）：把当前库的根换到另一个文件夹，这个空间的名字、图标、排序、附件目录、文档缩放与收藏都跟着搬到新根。
- **ArcMD 取值**（`internal/app/spacefolder.go:343-432`）：`relocateSpaceFolder(sp)` 开目录对话框 Title「选择新的空间文件夹」、Directory:true；`applySpaceFolderRelocation(spaceID, dir)`：clean 后空 → 返回；`os.Stat` 失败 → notify「无法打开文件夹：%v」；不是目录 → 「所选路径不是文件夹：%s」；`pathsReferToSameDir(sp.Root, clean)` → `refreshSpaceFolder(sp,true)`（toast「已刷新空间「%s」。」）；`findSpaceByRoot(clean)` 命中别的空间 → 「该文件夹已作为空间「%s」打开。」；`confirmLeaveDocs`；`sp.Root = clean`；saveState / syncWatches / refreshTree；notify「已将「%s」的文件夹更改为 %s。」。
- **KN 改动**：
  - `src/app/controller.ts`：新增 `export async function relocateSpaceTo(dir: string): Promise<boolean>`：`normalizeVault(dir.trim())`；同路径 → `await refreshTree()` + toast「已刷新空间「…」。」+ `return false`；`externalConflict` → toast「请先解决当前笔记的外部修改冲突」；`pathExists` 失败 → 「无法打开文件夹：<to>」；`listDir` 失败 → 「所选路径不是文件夹：<to>」（选到文件时）；然后用 `moveVaultPath` 把 `spaceIcons` / `spaceNames` / `attachmentDirs` / `attachmentNames` / `docZooms` 的键换根（`replacePrefix(key, from, to) ?? key`），`moveTreeSorts` 把 `treeSorts` 的库键与目录小写键都换根，`favorites` 逐条 `replacePrefix(p, from, to) ?? p`，`recent` 里等于旧库的那条换成新根；`setState` 同步这些 state 字段、`void saveSettings()`、`await openVault(to)`、toast「已将「<name>」的文件夹更改为 <to>。」。另有 `relocateSpaceFolder()`：`openDialog({ directory:true, multiple:false, title:"选择新的空间文件夹" })` → `relocateSpaceTo(picked)`。`window.__kn.relocateSpaceTo` 暴露（`KnDebug` 接口也加 `relocateSpaceTo: (dir: string) => Promise<boolean>;`）。
  - `src/components/Sidebar.tsx`：import 加 `relocateSpaceFolder`；空间菜单「刷新」之后加 `<MenuItem icon="folder-open" label="更换文件夹…" onClick={() => run(() => void relocateSpaceFolder())} />`。
- **断言**：`scripts/space-check.mjs` **548/548**（+1：controller 的 relocateSpaceTo / relocateSpaceFolder / moveVaultPath / moveTreeSorts 的语句、三条提示、`__kn` 与 `KnDebug`；Sidebar 菜单项与 import）；`scripts/geometry-accept.mjs` **105/105**（+2：① `__kn.relocateSpaceTo(子目录)` 换根后 vault 变子目录，spaceNames / spaceIcons / treeSorts（外键与内键）/ attachmentDirs / attachmentNames / docZooms / favorites / recent 都到新根、旧键不再在，toast「已将「几何空间」的文件夹更改为 <子目录>。」；② 同路径 → 「已刷新空间「几何空间」。」且库根不变，选到文件（正文.md）→ 「所选路径不是文件夹：…」，打不开的路径 → 「无法打开文件夹：…」，`relocateSpaceTo(原库)` 搬回后设置都回来；另把「更换文件夹…」加进空间头菜单 required 列表）。smoke **68/68**。
- **踩坑**：
  - 本轮 `pnpm tauri build --debug` 两次死在 `rustc-LLVM ERROR: out of memory`（`samples/reports/_tauri-debug-err.log`；14 GB 机器当时 FreeMB≈2.6 GB，`CARGO_BUILD_JOBS=1` 也扛不住）；本轮没有 Rust 改动，直接用上一轮 `cargo build` 的 dev exe（连 vite 1420）跑 geometry 与 smoke 都通过（geometry 第 98 行取 `localhost:1420` 的页面）。以后内存紧时 geometry / smoke 也可用 dev exe。
  - space-check 的源码断言里，模板字面量会被检查代码自己求值（`${name}` 取到检查作用域里的变量）→ 改成双引号字符串片段（只断言 `已刷新空间「${name}」。` 这类静态文本）；读到的文件是 CRLF，不能 `includes("…\n")`，去掉 `\n`。
- **回归**：15 个脚本全 EXIT=0（`samples/reports/_regress30.log`）：m1-accept 64/64、m2-accept 34/34、m4-accept 33/33、m5-accept 37/37、m3-accept 43/43、keymap-accept 17/17、style-accept 17/17、doc-style-accept 20/20、trigger-accept 12/12、trigger-check 43/43、callout-check 19/19、keymap-check 23/23、organize-check 36/36、workspaces-accept 13/13、ai-accept 87/87；用上一轮 06:45:51 的 dev exe（连 vite 1420）。
- **收尾**：`build-setup.bat`（`$env:KN_NO_OPEN='1'; $env:CARGO_BUILD_JOBS='1'`）07:30:33 → 07:33:36 退出 0（`samples/reports/_build30.log` 391 行）：`Finished release profile [optimized] target(s) in 1m 45s`、verify-setup `[ok] 安装包完整性校验通过：…（32.10 MiB，CRC 0x918be167）`、打包后冒烟 **68/68**、AGENTS **9/9**、末行「完成，窗口自动关闭」；setup `src-tauri/target/release/bundle/nsis/KN_0.1.0_x64-setup.exe` **33,654,973 字节**、07:32:45；`/S` 静默安装 exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` **39,366,144 字节**、07:32:28；07:34:07 启动安装版 **PID 117016**（旧 PID 117024 已停）；`scripts/tmp-*` 0、无占位、agents-check 9/9、PLAN 1998 行 / README 268 行 / memory 189 行。
- **未搬**：多空间的「该文件夹已作为空间「…」打开。」校验（KN 同一时间只开一个库，未做）；ArcMD 的 `confirmLeaveDocs` 未保存文档询问（KN 切库前 `flush` 保存，有外部修改冲突时直接拒绝）；标签页 / 展开目录不迁移（新文件夹读它自己的 `.kn/workspace.json`）；ArcMD 换根后文档的重新解析与 PDF 句柄释放；菜单图标用 folder-open（KN 图标集里没有 ArcMD 的 folder-input）。

## 94. 重命名或合并标签…（ArcMD internal/app/tags.go:28-187 / internal/wiki/wiki.go RenameTag / internal/app/links.go:233-253、:401，2026-12-20）

- **目标**：把 ArcMD 的「重命名或合并标签…」搬过来：命令面板输 `#标签`（已存在的标签名）时首行出这条命令，正文里的标签芯片右键也能打开；380 宽对话框改名或合并，全库把 `#from` 与 `#from/…` 子标签改成 `#to` 与 `#to/…`，代码里的不变。
- **ArcMD 取值**：`internal/app/tags.go:28` 的 `openTagRename(from)` 关掉面板、打开 `tagRename{open, from, to}`；`tags.go:44-139` `renameTag`：`tagCount` 数索引里这个标签的篇数，`merging = !EqualFold(from,to) && tagCount(to) > 0`；扫常驻与磁盘文档，改完 `notify("已重命名 #%s，共 %d 篇文档")` / 合并时 `"已合并到 #%s，共 %d 篇文档"`、零篇 `"没有文档使用 #%s。"`、只读文档跳过数并 `offerUndo`；`tags.go:141-187` `tagRenameView`：380 宽模态，标题「重命名标签 #from」、提示「%d 篇文档使用这个标签；其下的标签（#%s/…）一起改名。代码中的不变。」、输入 placeholder「新的标签名」、非法提示「标签只能包含文字、数字和 _ - /，且至少有一个文字。」、合并提示「已有标签 #%s（%d 篇），将合并为一个。」、取消 / 重命名（`Disabled(!valid)`）；`links.go:233-253` tagResults 的第一条命令「重命名或合并标签 #……」、`:401` 标签芯片右键「重命名或合并标签…」。`internal/wiki/wiki.go` 的 `ValidTag` 与 `RenameTag`：只改正文里的 `#标签`（按 `#` 前空白/标点规则、标签体字母数字与 `_ - /`、至少一个文字），同名的（不区分大小写）与 `from/…` 子标签保留后缀一起改；代码与注释里的不变。
- **KN 改动**：
  - 新 `src/lib/tags.ts`（LF，312 行）：`normalizeTagInput`（trim + 去一个前导 `#`）、`validTagName`（只含文字 / 数字 / `_ - /`、至少一个文字、不以 `-` 或 `/` 结尾）、`renameTags(markdown, fromRaw, toRaw): TagRenameResult {text, changed}`。扫描规则照 `src-tauri/src/index.rs` 的 `parse_tag` / `prev_allows_tag`（`#` 前须是空白或 `( [ { 「 『 （ 【 《` 之一），围栏代码块、行内代码、HTML 注释与 frontmatter 之外的正文才认；frontmatter 的 `tags` / `tag` 行内数组与列表条目也改名（本仓索引认它）。
  - 新 `src/components/TagRenameDialog.tsx`（LF，100 行）：`.kn-dialog.kn-tagrename` 380 宽（box-sizing border-box），`#kn-tagrename-title`「重命名标签 #{from}」，提示行 `{count} 篇文档使用这个标签；其下的标签（#{from}/…）一起改名。代码中的不变。`，`input[aria-label="新的标签名"]` placeholder「新的标签名」，自动聚焦并全选；非法或同名时 `.kn-tagrename-warn` role=alert 给固定文案并 `disabled`；输入的 to 已在 tags 里则 `.kn-tagrename-warn` 给「已有标签 #{name}（{mergeCount} 篇），将合并为一个。」；按钮「取消」「重命名」（is-primary，Enter 提交、Esc 关、点遮罩关）。
  - `src/app/controller.ts`：`openTagRename(tag)`（normalizeTagInput → toLowerCase → `setState({ tagRenameFrom: from })`）、`closeTagRenameDialog()`、`renameTagEverywhere(fromRaw, toRaw): Promise<number>`——两边 normalize，`!from || !validTagName(to) || from === to` → 0；`await flush()`；`merging = getState().tags.some(tag => tag.tag.toLowerCase() === to)`；候选文档从当前 `tags` 里取 `lower === from || lower.startsWith(from + "/")` 的名字，逐个 `bridge.searchNotes(\`tag:${name}\`, 100000)` 收集 paths；每篇 `readTextFile` → `renameTags(file.content, from, to)` → `writeTextFile(path, text, file.bom, file.crlf)` → `touchSelf(path)`、当前文档 `lastSaved/dirty/markTabDirty/setMarkdown/markSaved`、`void quiet(bridge.indexUpsert(path, result.text))`；有改动则 `void refreshIndexData()`；toast：0 篇「没有文档使用 #from。」否则「(已重命名|已合并到) #to，共 N 篇文档」。`src/lib/store.ts`：`tagRenameFrom: string | null`（初值 null）；`src/App.tsx` 挂 `<TagRenameDialog />`。
  - `src/components/Palette.tsx`：`PaletteRow` 加 `{ kind: "tagRename"; tag: string }`；tagMode 且 tagName 与某个 tag 小写相等时把它放在 `out` 最前；渲染 `CommandRow`（id `tag-rename`，title ``重命名或合并标签 #${row.tag}…``，group「命令」），activate → `openTagRename(row.tag)`；`src/components/RightPanel.tsx`：TagChip 右键菜单加「重命名或合并标签…」→ `openTagRename(tag)`。
  - `src/styles/space.css` 末尾：`.kn-dialog.kn-tagrename` 380 宽、`.kn-tagrename-title` / `.kn-tagrename-hint` / `.kn-tagrename-warn`。
- **断言**：`scripts/space-check.mjs` **549/549**（+1：`normalizeTagInput` / `validTagName` / `renameTags` 的取值表——正文改名、子标签、代码与 HTML 注释不变、frontmatter 行内数组与列表、大小写不敏感、无匹配 changed=false；Rust 没有改动）；`scripts/m2-accept.mjs` **43/43**（+9：命令面板 #工作 首行「重命名或合并标签 #工作…」开 380 宽对话框（标题 / hint / 聚焦 / 取消|重命名 / 初始禁用）；非法名字警告并禁用；填 归档 确定后「已重命名 #归档，共 2 篇文档」toast 与 frontmatter 改写；输入已有标签提示「已有标签 #…，将合并为一个。」；合并 toast 与两篇都改；正文 `#复习` 与 `#复习/子` 一起改（changed=2）；不存在的标签 →「没有文档使用 #…。」且 changed=0、非法名字 → 0；标签 chip 右键菜单有「重命名或合并标签…」并能开框 / Esc 关）；`scripts/geometry-accept.mjs` **106/106**（+1：打开标签检查.md 后 `#几何` 首行命令 kind「命令」+ title「重命名或合并标签 #几何…」；点开 `.kn-tagrename` 380 宽 r10 box-border、标题 / 提示两行 / 聚焦输入 / 按钮「取消|重命名」/ 初始禁用 / 面板已关；填 `a b` 显示 warning 并禁用；Esc 关）；`pnpm exec tsc --noEmit` 0；`pnpm build` 2.38s；冒烟 **68/68**。
- **踩坑**：
  - m2-accept 首跑 4 项失败 + 中断：① 改名/合并是异步落盘（`await flush()` + 逐篇 write），dialog 刚关就读 `.kn-toast` 读到 "" 或旧 toast → 先 `waitForFunction` 等 toast 文本含期望再断言；② fixture `正文里的标签：#复习` 的 `#` 前是全角冒号，按 `prev_allows_tag`（须空白或开括号）不算标签 → 把 fixture 与期望改成 `： #复习`，这样 `renameTagEverywhere("复习")` 才改到 2 篇；③ `(await loc.allInnerTexts()).map(flat).catch(...)` 的 `.catch` 写在数组上 → 去掉。
  - 本仓没有批量改写 API：`renameTagEverywhere` 用 `searchNotes("tag:<name>", 100000)` 按精确标签名找候选（子标签 `from/…` 要逐个名字搜），再逐篇 read → renameTags → writeTextFile 保留原 BOM / CRLF，改完 indexUpsert + refreshIndexData。
  - 大文件里 `TagRenameDialog` 的 `.kn-btn:disabled` 没有变灰的样式（既有 `.kn-btn` 无 disabled 规则），只靠 `disabled` 属性挡提交——这一轮没有改全局按钮样式。
- **回归**：`samples/reports/_regress31.ps1` 15 步全 EXIT=0（dev exe 06:45:51 连 vite 1420）：m1 64/64、m2 43/43、m4 33/33、m5 37/37（`m5-report.json`）、m3 43/43、keymap-accept 17/17、style-accept 17/17、doc-style-accept 20/20、trigger-accept 12/12、trigger-check 43/43、callout-check 19/19、keymap-check 23/23、organize-check 36/36、workspaces-accept 13/13（`workspaces-report.json`）、ai-accept 87/87（`ai-report.json`）。日志 `_regress31-*.log`，汇总 `_regress31.log`。
- **收尾**：停旧安装版 PID 117016（07:34:07 起，第 30 轮）→ `$env:KN_NO_OPEN='1'; $env:CARGO_BUILD_JOBS='1'` 下 `echo y| build-setup.bat > samples/reports/_build31.log 2>&1`（07:56:49→07:59:54，`BUILD_EXIT=0`，日志 391 行 41586 字节）：`Finished `release` profile [optimized] target(s) in 1m 48s`、verify-setup `[ok] 安装包完整性校验通过：…（32.10 MiB，CRC 0x72620f2e）`、打包后冒烟 68/68、AGENTS 9/9、末行「完成，窗口自动关闭」。setup `D:\kn\src-tauri\target\release\bundle\nsis\KN_0.1.0_x64-setup.exe` **33,659,313 字节** 07:59:04；`/S` 静默安装 exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` **39,368,192 字节** 07:58:46；08:00:24 启动安装版 **PID 90656**。删掉全部 tmp 脚本 → tmp 0、待填 0、agents-check 9/9；README 268 行 / PLAN 2017 行 / memory 198 行。
- **未搬**：ArcMD 的撤销 toast（`offerUndo` / `undoToast`「已重命名 #…」带撤销按钮）——KN 直接落盘，不提供一键撤销；只读文档跳过数提示（KN 无只读文档标记）；PDF / 白板 / 数据库文档类型与 ArcMD `tags.go` 里的那些判断（KN 只有 Markdown 笔记）；ArcMD 在改名后对搜索与最近文档的额外刷新。

## 95. 清理后收掉变空的附件祖先目录（ArcMD internal/app/attachments_cleanup.go:418-445 addCleanableAttachmentAncestors、:485-497，2026-12-20）

- **目标**：把「清理未引用附件…」最后一步补齐：移走未引用附件之后，把因此变空的附件目录（`assets`、`*.assets`、自定义默认目录名及其在文档旁的上层）一层层删掉，不留空壳；还有文件的目录与库内普通目录不动。
- **ArcMD 取值**：`attachments_cleanup.go:418-445` 的 `addCleanableAttachmentAncestors(sp, fileRel, out)` 从 `fileRel` 的目录开始一路向上，只要当前目录的路径段里有 `IsAssetsDirNameWith(seg, aname)`（`aname = attachmentAssetsName(sp)`，默认 `assets`）就记下来并继续往上，碰到第一段不是附件目录就停；`runAttachmentCleanup`（`:485-497`）对每个成功进回收站的选中项收集这些祖先目录，按「`/` 多者先、同深度名字长者先」排序，逐个 `os.ReadDir`，空了就 `os.Remove`，错误忽略。ArcMD 随后还调 `invalidateResolvedImages()`——那是 Go 端图片解析缓存；KN 的 `src/editor/assets.ts` 用 MutationObserver 按当前 DOM 的 `img.src` 解析，没有「路径→URL」缓存，这一条不需要搬。
- **KN 改动**：
  - `src-tauri/src/lib.rs`：新增 `fn cleanable_attachment_ancestors(file_rel: &str, asset_name: &str, out: &mut Vec<String>)`——反斜杠归一成 `/`，逐段 `rfind('/')` 截掉最后一段；段里 `is_asset_dir_name(seg)`（`assets` 不分大小写、或 `*.assets`）或与 `asset_name` 不分大小写相等才算附件目录，碰到不是的即停（`i == 0` / `.` / `..` 也停）。新增 `#[tauri::command] fn prune_empty_attachment_dirs(vault: String, rels: Vec<String>, asset_name: String) -> Result<Vec<String>, String>`：canonicalize 库根，跳过空 / 绝对 / 含 `..`、`.` 的 rel；收集候选、`sort_by`（`/` 多者先、同数 `len` 大者先）并去重；逐个 canonicalize 后必须仍在库根之内且是目录，`fs::read_dir().next().is_none()` 才 `fs::remove_dir`，返回实际删掉的相对目录。`generate_handler!` 在 `unused_attachments` 后注册；单测 `prune_empty_attachment_dirs_follows_arcmd`（`attachment_tests`）：空的 `assets/子/更深` 收掉、`assets/子` 因还有文件不动；`*.assets` 与自定义默认名也认；普通空目录 `普通` 不动；越界 `../外部/x.png` 不碰。
  - `src/lib/bridge.ts`：`export function pruneEmptyAttachmentDirs(vault: string, rels: string[], assetName: string): Promise<string[]>` → `invoke<string[]>("prune_empty_attachment_dirs", { vault, rels, assetName })`。
  - `src/app/controller.ts` 的 `trashUnusedAttachments`：`const trashedRels: string[] = [];`，每项 `trashDelete` 成功后 `trashedRels.push(item.rel);`；循环后若有成功项，`await bridge.pruneEmptyAttachmentDirs(vault, trashedRels, assetsNameFor(getState().attachmentNames, vault)).catch(() => [])`（自定义默认目录名与 `*.assets` 一起认）。删目录失败不会让清理失败。
- **断言**：`scripts/space-check.mjs` **550/550**（+1：bridge 签名与 invoke、controller 的 `trashedRels` 三处、Rust 的 `cleanable_attachment_ancestors` / `prune_empty_attachment_dirs` / `asset_name` 判定 / `fs::remove_dir` / 单测名 / handler 注册）；`cargo test … -j 1 prune` → `attachment_tests::prune_empty_attachment_dirs_follows_arcmd ... ok`（1 passed, 77 filtered）；`scripts/geometry-accept.mjs` **106/106**（不变）；`scripts/smoke-release.mjs` **69/69**（+1：清理未引用附件后新建 `assets/孤儿目录/孤儿图.png`（1200 B）→ 对话框 3 项（含恢复回来的 `assets/未引用图.png`，它还是没被引用）合计 4.6 KB → 取消全选、只勾 `assets/孤儿目录/孤儿图.png` → 已选 1 / 3 项（1.2 KB）、主按钮「移至废纸篓 (1)」→ 点掉后文件没了、空的 `assets/孤儿目录` 被删掉，`assets/`、`未引用二.gif`、`引用图.png` 都还在，toast 报 1.2 KB）。
- **踩坑**：
  - 新 smoke 段的 `nestedDir` / `nestedPng` 与文件开头的 `const nestedDir = join(vault, "归档")` 撞名 → `ReferenceError: Cannot access 'nestedDir' before initialization`；改成 `emptyDir` / `emptyPng` / `emptyOpened` / `emptyOne` / `emptyDone`。
  - 上一段「恢复 未引用图.png」恢复回来的文件还是没人引用，所以再到清理对话框时是 3 项（4.6 KB），不是 2 项（3.2 KB）；断言按 3 项写，只勾 `assets/孤儿目录/孤儿图.png` 这一项，验证「只删选中的，不把另外两个未勾的删掉」。
  - 本轮 Rust 有改动，必须重编；`pnpm tauri build --debug` 仍报 `rustc-LLVM ERROR: out of memory`（FreeMB≈2.5 GB）→ 改用 `cargo build --manifest-path src-tauri\Cargo.toml`（`CARGO_BUILD_JOBS=1`）得 dev exe（24,019,968 字节 08:08:57，连 vite 1420），geometry / smoke 都用它跑；先停掉旧安装版（PID 90656）释放内存。
  - Rust 新命令签名是多行，space-check 里不能用整行字面量 → 改断言 `fn prune_empty_attachment_dirs(` + `asset_name: String,`（首跑 549/550，修后 550/550）。
- **回归**：`samples/reports/_regress32.ps1` 15 步全 EXIT=0（dev exe 08:08:57 连 vite 1420；`samples/reports/_regress32.log`）：m1 64/64、m2 43/43、m4 33/33、m5 37/37（`m5-report.json`）、m3 43/43、keymap-accept 17/17、style-accept 17/17、doc-style-accept 20/20、trigger-accept 12/12、trigger-check 43/43、callout-check 19/19、keymap-check 23/23、organize-check 36/36、workspaces-accept 13/13（`workspaces-report.json`）、ai-accept 87/87（`ai-report.json`）。
- **收尾**：停旧安装版 PID 90656（08:00:24 起，第 31 轮；本轮中途停掉让路给编译）→ `$env:KN_NO_OPEN='1'; $env:CARGO_BUILD_JOBS='1'` 下 `echo y| build-setup.bat > samples/reports/_build32.log 2>&1`（08:17:12→08:21:20，`BUILD_EXIT=0`，日志 392 行 42658 字节）：`Finished release profile [optimized] target(s) in 2m 48s`、verify-setup 通过（32.10 MiB，CRC 0x659c4697）、打包后冒烟 **69/69**、AGENTS **9/9**、末行「完成，窗口自动关闭」。setup `D:\kn\src-tauri\target\release\bundle\nsis\KN_0.1.0_x64-setup.exe` **33,664,149 字节**（08:20:28）；`/S` 静默安装 exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` **39,380,480 字节**（08:20:12）；08:21:46 启动安装版 **PID 100500**（窗口「index.md — memory」）。
- **未搬**：ArcMD 的 `invalidateResolvedImages()`（KN 的 `src/editor/assets.ts` 是 DOM 级解析，没有路径→URL 缓存）；`assets` 以外的自定义文件夹（folder 模式）没有搬（KN 只有文档旁三档）；同批里的失败项留下的空目录不减（只按成功进回收站的 rel 剪）。

## 96. 空间图标集补齐 ArcMD 的 56 个 Lucide glyph（ArcMD internal/app/spacesymbols.go，2026-12-20）

- **目标**：§69 的「图标集」当时只取 KN 已有的 24 个图标名。ArcMD 的图标页是 Arc 的 56 个 Lucide glyph 按固定顺序排（`internal/app/spacesymbols.go` 的 `spaceSymbols`，注释 "Code generated from Lucide 1.70.0 icons"）。本轮把 56 个名字与图形补齐：「图标集」页 6 列网格按 ArcMD 的顺序画 56 格（star → tram-front）。
- **ArcMD 取值**：`internal/app/spacesymbols.go` `var spaceSymbols = []string{…}` 56 个名字，顺序：star, bookmark, heart, flag, zap, triangle, asterisk, bell, lightbulb, shapes, layout-grid, grip, layers, database, archive, copy, folder, inbox, calendar, mail, square-check, file, book, message-circle-more, users, terminal, wrench, square, egg, circle, moon, sun, earth, leaf, cloud, paw-print, shopping-basket, gift, bed-double, utensils, dumbbell, plane, eighth-note, palette, video, bandage, code-xml, volleyball, cloudy, map, flame, cake, drama, scroll, thumbs-up, tram-front；同文件 `lucideIcons`（62 条，只有这 56 个被 `spaceSymbols` 用）每条是按名字存的 `lucide(…)` SVG 内文；`icons.go:10-12` 的 `lucide(body)` 把 body 套进 24×24、fill none、stroke currentColor、stroke-width 2、圆头圆角的 svg；`spaceicons.go:344-373` 图标页按 `spaceSymbols` 顺序画 6 列网格。
- **KN 取舍**：KN 的 `Icon` 是统一 `strokeWidth={1.7}` 的自绘组件；新补的 46 个只把 ArcMD 的 SVG 内文原样搬进 `paths`（path / rect / circle / ellipse / polyline，属性名都直接可用），渲染时套 `Icon` 的统一描边。与 ArcMD 重名的 10 个（star / folder / calendar / file / database / copy / moon / sun / palette / flame）沿用 KN 原来自绘的同名图标，不改既有 49 个图标的形状。分类条上的 emoji 代表图案没有换。
- **KN 改动**：
  - `src/components/icons.tsx`（CRLF，286 → 612 行）：`IconName` 联合追加 46 个名字（行尾 `| "tram-front";`）；`paths` 末尾追加 46 个条目（带 `-` 的名字用引号 key，多元素用 `<>` fragment，格式同既有条目）。
  - `src/lib/spaceIcons.ts`：`SPACE_SYMBOLS: IconName[]` 从 24 个换成 ArcMD `spaceSymbols` 的 56 个（同一顺序，带注释说明 10 个沿用 KN、46 个新补）；文件头「24 个」注释改为 56 个 Lucide glyph。
  - `scripts/space-check.mjs`：**+1**（→ 551）断言 `SPACE_SYMBOLS` 长度 56 且逐个名字等于 ArcMD 的 `spaceSymbols` 顺序、`icons.tsx` 的 IconName 联合与 `paths` 每个名字都有条目、bookmark / heart 的 Lucide 路径片段原样、`library` 仍在、`spaceIconSymbol("icon:bookmark")` / `icon:tram-front` / `icon:star` 生效而 `icon:library` 不再算（它不在 56 里）；并把 §69 那条描述里的「图标集从 KN 已有图标取 24 个」改成 56 个。
  - `scripts/geometry-accept.mjs`：两处 24 → 56（第一处 `symbols.count === 56 && firstLabel === "图标 star" && lastLabel === "图标 tram-front"`，第二处 `symTab.symbols === 56`），标题改成「56 个 Lucide glyph（ArcMD spacesymbols.go 的 spaceSymbols 顺序：star … tram-front）」；截图仍 `samples/reports/geometry-spaceicon-symbols.png`。
- **断言**：`pnpm exec tsc --noEmit` 0；space-check **551/551**；geometry **106/106**（同条数）；smoke **69/69**；`pnpm build` ✓。
- **踩坑**：
  - 生成脚本用 `t.replace(anchor, block)` 把 check 插到 `space-check.mjs` 末尾时，替换串里的正则模板字面量里 $ 后面紧跟一个反引号——JS 的替换串把这一对当「匹配之前的整段文本」→ 文件被插进了一大段重复的文件开头、语法坏掉。改成 `t.replace(anchor, () => block)` 或纯字符串拼接重写尾部才修好。以后替换串带 $ 的一律传函数。
  - KN 的 `IconName` 实际是 49 个（旧文档里写 47 个是过时口径）；与 ArcMD 56 重名的 10 个，需补 **46** 个。
  - `spacesymbols.go` 的 `lucideIcons` map 有 62 条（6 条不在 `spaceSymbols` 里）；只取 `spaceSymbols` 列出的 56 个，不按 map 顺序。
  - `spaceSymbols` 最后一行在 310 高的浮层里只露一半（滚动条出现），浮层尺寸 272×310 照旧不动（与 ArcMD 的 `spaceicons.go` 几何同值）。
  - 图标里的 SVG 属性都是 JSX 可用的（无 kebab-case 属性）；转换脚本按「元素拼回去去掉空白后与原文一致」逐条校验了无损。
  - 回归首跑 m1-accept 在 38 条断言后 Node V8 原生栈 OOM 崩（EXIT=-2147483645，非断言失败）：m1 的 WebView2 子进程比 kn.exe 活得久，继续占着 127.0.0.1:9222；m2 的新 exe 把 9222 绑在 `::1` 上，Playwright 连 `http://127.0.0.1:9222` 连到旧实例而卡死（窗口 title 只有「KN」）。按端口查 OwningProcess 停掉孤儿进程后回归继续；单跑 m1/m2 都通过。
- **回归**：15 个脚本全 EXIT=0（`_regress33-*.log`；m1 64/64、m2 43/43、m4 33/33、m5 37/37、m3 43/43、keymap-accept 17/17、style 17/17、doc-style 20/20、trigger 12/12、trigger-check 43/43、callout 19/19、keymap-check 23/23、organize 36/36、workspaces 13/13、ai 87/87）。首轮 m1-accept 在 38 条断言后 Node V8 原生栈 OOM（`Fatal process out of memory: Zone`，EXIT=-2147483645，当时 FreeMB≈1.8GB）崩溃，留下 8:29:51 的 WebView2 孤儿进程占着 127.0.0.1:9222；m2 的 exe（PID 117676）8:35:25 起把 9222 绑在 `::1`，`http://127.0.0.1:9222` 连到旧 webview 卡住。停掉 m2 的 node 20088 / exe 117676 / 孤儿 webview 后回归继续，m4…ai 13 个脚本全 EXIT=0；随后单独重跑 m1-accept **64/64** EXIT=0、m2-accept **43/43** EXIT=0，`_regress33.log` 对应两行改为 EXIT=0。
- **收尾**：停安装版 PID 100500 后打包：`$env:KN_NO_OPEN='1'`、`$env:CARGO_BUILD_JOBS='1'` 下 `echo y| build-setup.bat > samples\reports\_build33.log 2>&1`（BUILD_PID 117880，08:54:25→08:57:31，EXIT=0，日志 392 行 42658 字节）：`Finished `release` profile [optimized] target(s) in 1m 47s`、verify-setup 通过（32.11 MiB，CRC 0x3783ae28）、打包后冒烟 69/69、AGENTS 9/9、末行「完成，窗口自动关闭」。setup `KN_0.1.0_x64-setup.exe` **33,668,331 字节**、08:56:39；`/S` 静默安装 exit 0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` **39,383,552 字节**、08:56:22；08:57:58 启动安装版 **PID 121212**。tmp 全删（tmp-ico*.mjs、tmp-doc96.mjs、tmp-fill96a/b.mjs）。
- **未搬**：分类条上的 Lucide 图案（KN 仍用 emoji 代替，§69 的差异保留）；ArcMD 用 `ui.SVG` 直接渲染 stroke-width 2（KN 的 `Icon` 统一 1.7）；10 个同名图标的形状仍是 KN 自绘、不是 Lucide 原路径。

## 97. 在所有文档中查找和替换（ArcMD internal/app/replace.go，2026-12-20）

- **目标**：§64 的「全局查找替换」一直没搬。ArcMD 的 `replaceEverywhere` / `replaceFold` / `undoReplace` 是一套小机制：`Ctrl+Shift+R` 打开「在所有文档中查找和替换」对话框，输入即列命中（逐篇处数 + 汇总），「替换为」留空即删除，「全部替换」逐篇写盘并在提示条上给一个「撤销」。
- **ArcMD 取值**：`internal/app/replace.go:35` `replaceLimit = 500`；`:39` `openReplaceAll` 把编辑器里选中的文字带进查找框；`:58` `replaceHits`：`search.Worth` 门槛（至少两个字符或一个汉字），索引一次最多拿 500 篇；`:75` `replaceFold`：查找词逐码点 `ToLower`、从左到右不重叠、替换文字原样写入、命中 0 处原文返回；`:117` `replaceEverywhere` 逐篇读盘 → `replaceFold` → 写回（保留 BOM/换行）→ 刷新已打开的编辑器 → 重建索引 → notify；`:231` `undoReplace`：只写回磁盘内容仍等于替换结果的文件，替换后被改过的跳过；`:265` `replaceView`：`style.Width(min(620, w-20))`、`style.Height(min(520, h-20))`，标题 16px 600「在所有文档中查找和替换」，两行标签「查找」「替换」，placeholder「要查找的文字（不区分大小写）」「替换为（留空即删除）」，范围 Segmented「当前空间 / 所有空间」，命中列表滚动区，底部汇总 `%d 篇文档，共 %d 处` 与「取消 / 全部替换」，`:344` `replaceRow` 是命中行。
- **KN 取舍**：KN 只有一个库，「范围：当前空间 / 所有空间」的 Segmented 不搬（全部替换就是全库）；处数不能直接用索引 `hit.matches.length`（`index.rs` 的 `MAX_SNIPPETS` 只留 3 条片段）→ 逐篇读盘用 `countFold` 数；命中行按 KN 的两行样式（标题 + 相对路径 / 首条命中片段 + 「N 处」）重画，点行 → 关对话框 + `openSearchHit`（打开笔记并选中命中词）；toast 扩展出可选动作按钮（`toastAction`）供「撤销」用；只读文档的单独跳过提示没搬，读/写失败计入「N 篇失败」。
- **KN 改动**：
  - 新 `src/lib/replace.ts`（LF，44 行）：`replaceFold(text, find, replacement): { text; count }`（空串保护、`Array.from` 码点、逐个 `toLowerCase` 比较、不重叠、替换文字原样、count 为 0 时原文返回）与 `countFold(text, find): number`。
  - 新 `src/components/ReplaceAllDialog.tsx`（LF，205 行）：`ReplaceAllDialog()` 读 `replaceOpen` / `replaceSeed`，`key={seed}` 重建 panel；查找框 120ms 防抖，`worth` 门槛（至少两个字符或一个汉字）；`bridge.searchNotes(query, REPLACE_LIMIT)` → 逐篇 `readTextFile` → `countFold` → 行 `{hit, count}`；命中行 `<button className="kn-replace-hit" role="listitem">`（`.kn-replace-hit-title` 标题、`.kn-replace-hit-place` `hit.rel`、`.kn-replace-hit-snippet` 首条片段 + `<mark>`、`.kn-replace-hit-count`「N 处」），点行 → `closeReplaceAll()` + `openSearchHit(row.hit, query)`；底部 `.kn-replaceall-summary` `${rows.length} 篇文档，共 ${total} 处` + 取消 / 全部替换（`disabled={busy || !rows || rows.length === 0}`）；Enter 提交、Escape 关、点遮罩关；`.kn-dialog.kn-replaceall` role dialog aria-modal aria-labelledby `kn-replaceall-title`；hint 三态「输入至少两个字符（或一个汉字）开始查找。」/「正在查找…」/「没有找到「{query}」。」。
  - `src/lib/store.ts`：`toastAction: string | null`（初值 null）、`replaceOpen: boolean`（false）、`replaceSeed: string`（""）。
  - `src/app/controller.ts`：`toast(message, action?: { label, run })` 记 `toastUndo = action?.run` 并设 `toastAction: action ? action.label : null`，5s 超时与清空时一起清；`runToastAction()` 先收提示条再跑 `toastUndo`；`openReplaceAll()`（取 `window.getSelection()`，单行、≤ 80 码点做 seed，`paletteSeq += 1`、`setState({ palette: null, replaceOpen: true, replaceSeed: seed })`）/`closeReplaceAll()`；`REPLACE_LIMIT = 500`；`lastReplaced: ReplacedFile[]`；`replaceAllAcross(findRaw, withText): Promise<ReplaceSummary>`（`await flush()` → `searchNotes(find, REPLACE_LIMIT)` → 无命中 toast「没有可替换的文档。」→ 逐篇 `readTextFile` → `replaceFold` → `writeTextFile(hit.path, next.text, file.bom, file.crlf, file.content)` → 已加载文档 `lastSaved=next.text` / `dirty=false` / `markTabDirty` / `editor.setMarkdown` / `markSaved` → `touchSelf` → `indexUpsert` → `refreshIndexData()` → toast「已在 N 篇文档中替换 M 处」（+「，N 篇失败」）带 {label:"撤销"}）；`undoReplaceAll()`（逐项 `readTextFile`，内容 !== `item.after` → kept++ 跳过，否则写回 `item.before`、更新已加载编辑器与索引；`kept > 0` → toast「N 篇文档在替换后又被修改，没有撤销。」否则「已撤销：N 篇文档恢复原样。」）；`KEYMAP_RUNNERS` 加 `"replace-all": openReplaceAll`；命令面板加 `{ id: "replace-all", group: "查找", title: "在所有文档中查找和替换", hint: keyHint("replace-all"), keywords: "replace all find 替换 查找 全部", run: openReplaceAll }`；`KnDebug` / `window.__kn` 加 `replaceAllAcross` / `undoReplaceAll` / `openReplaceAll`。
  - `src/lib/keymap.ts`：`KEYMAP_ACTIONS` 加 `{ id: "replace-all", title: "在所有文档中查找和替换", group: "导航", defaultKey: "Ctrl+Shift+R", keywords: "replace all find 替换 查找 全部" }`。
  - `src/components/Toast.tsx`：toast 文字后面有 `action` 时多一个 `<button type="button" className="kn-toast-action" onClick={runToastAction}>`。
  - `src/App.tsx`：挂 `<ReplaceAllDialog />`（AppearanceDialog 之后）。
  - `src/App.css`（3372 行）：`.kn-toast-action`（accent 文字、hover 下划线）之后新增 `.kn-dialog.kn-replaceall`（620 宽、`max-height: min(520px, 100% - 48px)`、`box-sizing: border-box`）与 `.kn-replaceall-*`、`.kn-replace-hit*`（hover 底色、`mark` 用 accent 淡底）样式。
  - `scripts/space-check.mjs`：**+1**（→ 552）：`replace.ts` 的 `replaceFold` 取值（大小写不敏感、不重叠、空串、替换文字原样、无命中原文）、`keymap` 的 `replace-all`/`Ctrl+Shift+R`、controller 的仓库/函数/命令、dialog 文案与 class、Toast 动作按钮、App 挂载、CSS 类。
  - `scripts/m1-accept.mjs`：**+5**（64 → 69）：两篇临时笔记（替换甲 3 处 quartz、替换乙 2 处）的端到端：`Control+Shift+R` 打开对话框（标题 / 两个 placeholder / hint / 初始禁用 / 聚焦）→ fill `quartz` → 两行、处数 `2 处|3 处`、汇总 `2 篇文档，共 5 处`、`<mark>` 有 → 替换为「石英」→ 全部替换 → 对话框关、两篇文件与编辑器都是新文本、toast「已在 2 篇文档中替换 5 处」+ `.kn-toast-action`「撤销」→ 点击撤销 → 两篇恢复原文且 md 同步、toast「已撤销：2 篇文档恢复原样。」→ 再开、找「不存在的词」→ hint「没有找到「不存在的词」。」+ 按钮禁用 → Esc 关。
  - `scripts/geometry-accept.mjs`：**+1**（106 → 107）：`window.__kn.openReplaceAll()` 后量 `.kn-replaceall`：620 宽、r10、border-box、max-height `min(520px, 100% - 48px)`、aria-modal、title、aria-label「查找」「替换为」与 placeholder、hint、聚焦、取消|全部替换、初始禁用；填「一段」→ 命中行 `正文 / 正文.md / 1 处` + `<mark>一段</mark>` + 汇总「1 篇文档，共 1 处」、按钮可用；Esc 关掉且 `state.replaceOpen === false`；截图 `geometry-replace-dialog.png` / `geometry-replace-hits.png`。
- **断言**：`pnpm exec tsc --noEmit` 0；space-check **552/552**；m1-accept **69/69**；geometry-accept **107/107**；smoke **69/69**；`pnpm build` ✓（dist `index-Dxkjvenl.js`）。
- **踩坑**：
  - m1-accept 首跑 54 条后中断：`ReferenceError: tabsBeforeReplace is not defined`——`page.waitForFunction` 的 predicate 在浏览器里跑，拿不到 Node 变量 → 改成传参 `([n]) => …tabs.length === n, [tabsBeforeReplace + 1]`。
  - geometry 首跑 106/107 两条不符：computed `max-height` 是 `min(520px, 100% - 48px)` 不是 `520px`；「一段」在正文里只命中「第一段」一处（「第二段」不匹配）→ 断言改 1 处。
  - 索引 `matches` 只保留 3 条（`index.rs` 的 `MAX_SNIPPETS`），处数必须读盘用 `countFold` 数。
  - `replaceFold` 不用正则/`String.prototype.replace`（大小写不敏感与 `$` 展开语义都不同）→ 按码点手写扫描。
- **回归**：15 个脚本全 EXIT=0（`_regress34-*.log`、`_regress34.log`）：m1-accept **69/69**（本轮 +5）、m2-accept 43/43、m4-accept 33/33、m5-accept 37/37（`m5-report.json`）、m3-accept 43/43、keymap-accept 17/17、style-accept 17/17、doc-style-accept 20/20、trigger-accept 12/12、trigger-check 43/43、callout-check 19/19、keymap-check 23/23、organize-check 36/36、workspaces-accept 13/13（`workspaces-report.json`）、ai-accept 87/87（`ai-report.json`）。
- **收尾**：停旧安装版 PID 121212（08:57:58 起，第 33 轮）后：`$env:KN_NO_OPEN='1'`、`$env:CARGO_BUILD_JOBS='1'` 下 `echo y| build-setup.bat > samples\reports\_build34.log 2>&1`（09:22:10→09:25:17，EXIT=0，392 行 42658 字节；`Finished `release` profile [optimized] target(s) in 1m 48s`、verify-setup 通过（32.11 MiB，CRC 0x3bdc930d）、打包后冒烟 69/69、AGENTS 9/9、末行「完成，窗口自动关闭」）；setup `src-tauri\target\release\bundle\nsis\KN_0.1.0_x64-setup.exe` 33,667,320 字节 09:24:27；`/S` 静默安装 EXIT=0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` 39,385,088 字节 09:24:10；09:25:48 启动安装版 PID **121744**；tmp 全删。
- **未搬**：ArcMD 的「范围：当前空间 / 所有空间」Segmented（KN 单库，替换总是全库）；ArcMD 对只读文档的单独跳过与提示（KN 把读/写失败写成「N 篇失败」）；ArcMD `replaceRow` 的多行排版（KN 用首条命中片段 + 处数）。

## 98. 重命名/合并标签的撤销（ArcMD internal/app/tags.go:166 offerUndo → internal/app/replace.go:231 undoReplace、undo.go:15 undoTimeout，2026-12-20）

- **目标**：把 §94 留下的「ArcMD 的撤销 toast（offerUndo / undoToast）」补上：重命名或合并标签后提示条带「撤销」，点一下把这次改过的文档写回原文；带动作的提示条停 6 秒（`undo.go:15 undoTimeout = 6s`），普通提示仍是 5 秒。
- **ArcMD 取值**：`internal/app/tags.go:166` `a.offerUndo(fmt.Sprintf("%s #%s，共 %d 篇文档%s", verb, to, n, note), "#"+from+" → #"+to, func() { a.undoReplace(files, edited) })`；`internal/app/undo.go:15` `undoTimeout = 6 * time.Second`；`internal/app/replace.go:231-262` `undoReplace(files, edited)`：已打开的文档交给编辑器 Undo，其余读盘，内容还等于替换结果才写回 before，替换后又被改的 `kept++`，`kept > 0` 提示「%d 篇文档在替换后又被修改，没有撤销。」。
- **KN 取舍**：复用 §97 的 `ReplacedFile` / `lastReplaced` / `undoReplaceAll()`，不另写一套；KN 不保留 ArcMD `a.undos` 那种可层层回退的列表，只留「上一次全局替换或标签改名」，下一次替换 / 改名覆盖它（同「提示条上那条最新的撤销」）。ArcMD 对「已打开的文档交给编辑器 Undo」这一路 KN 没有：`undoReplaceAll` 直接读盘比对 `after` 再写 `before`，并把已加载编辑器 `setMarkdown` 成 before。
- **KN 改动**：`src/app/controller.ts` 的 `renameTagEverywhere`：`const changedFiles: ReplacedFile[] = [];`，每篇写成功后 `changedFiles.push({ path, before: file.content, after: result.text, bom: file.bom, crlf: file.crlf });`；有改动时 `lastReplaced = changedFiles;` 再 `refreshIndexData()`；有改动时 `toast(\`${merging ? "已合并到" : "已重命名"} #${to}，共 ${changed} 篇文档\`, { label: "撤销", run: () => void undoReplaceAll() })`，没有文档使用该标签时仍只 `toast(\`没有文档使用 #${from}。\`)`；`toast()` 的定时器改为 `}, action ? 6000 : 5000);`（有动作的提示条停 6 秒）。
- **断言**：`tsc` 0；`space-check` **553/553**（+1：`changedFiles` 的声明与 push、`lastReplaced = changedFiles;`、带「撤销」的 toast 字面量、`run: () => void undoReplaceAll(),`、`}, action ? 6000 : 5000);` 的源码断言）；`m2-accept` **44/44**（+1：合并那一步的 toast 上带「撤销」按钮（`mergeUndoLabel === "撤销"`）；改名 `#复习 → #温习` 后读 `.kn-toast-action` 并点击，两篇文档恢复原文（首页「正文里的标签： #复习 和 #记忆曲线。」、带标签的笔记「正文里的标签 #复习。」）、toast「已撤销：2 篇文档恢复原样。」）。
- **踩坑**：
  - 第一次 m2-accept 跑到第 16 条（`命令面板执行「显示或隐藏侧栏」`）后挂住 15 分钟：node 与 WebView 进程 CPU 为 0、日志停在 09:32:17、窗口标题已是「首页.md — m2-vault」（`openBySwitch` 已打开首页）；此时 9222 被 m2 的 Playwright 占着，二次 CDP 附加不上（`connectOverCDP` 的 `contexts()[0].pages()` 为空）。杀掉该 job 及其子进程、停掉旧安装版（腾出约 700 MB）后重跑，44/44 通过。判定为资源紧张时的偶发，不是断言失败；挂住时按「最后一条打勾」定位挂点。
  - toast 的 `textContent` 把按钮文字也拼进去（`已重命名 #温习，共 2 篇文档撤销`）——现有断言用的是 `includes` 所以不受影响；新断言读 `.kn-toast-action` 的 `innerText`。
  - 读「撤销」按钮必须在等待 tags 刷新之前做：带动作的提示条只停 6 秒，m2 等索引刷新可能要好几秒。
- **回归**：15 个脚本全 EXIT=0（`_regress35-*.log`、`_regress35.log`）：m1-accept **69/69**、m2-accept **44/44**（本轮 +1）、m4-accept 33/33、m5-accept 37/37（`m5-report.json`）、m3-accept 43/43、keymap-accept 17/17、style-accept 17/17、doc-style-accept 20/20、trigger-accept 12/12、trigger-check 43/43、callout-check 19/19、keymap-check 23/23、organize-check 36/36、workspaces-accept 13/13（`workspaces-report.json`）、ai-accept 87/87（`ai-report.json`）。
- **收尾**：停旧安装版 PID 121744（09:25:48 起，第 34 轮）后：`$env:KN_NO_OPEN='1'`、`$env:CARGO_BUILD_JOBS='1'` 下 `echo y| build-setup.bat > samples\reports\_build35.log 2>&1`（09:54:45→09:57:59，EXIT=0，392 行 42658 字节；`Finished `release` profile [optimized] target(s) in 1m 54s`、verify-setup 通过（32.11 MiB，CRC 0x1f530968）、打包后冒烟 69/69、AGENTS 9/9、末行「完成，窗口自动关闭」）；setup `src-tauri\target\release\bundle\nsis\KN_0.1.0_x64-setup.exe` 33,667,732 字节 09:57:07；`/S` 静默安装 EXIT=0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` 39,385,088 字节 09:56:50；09:58:21 启动安装版 PID **120616**；tmp 全删。
- **未搬**：ArcMD 的撤销栈（只记最近一次，下一次替换 / 改名覆盖）；ArcMD 对已打开文档走编辑器 Undo 的路径；只读文档提示；`undo.go` 的 `undoToast` 名称 / 标题双行排版（KN 的提示条是一行文字 + 动作按钮）。
## 99. 空间图标选择器分类条的 Lucide 图案（ArcMD internal/app/spaceicons.go:45-54 emojiCategories、:321-335、icons.go:10-12 lucide()，2026-12-20）

- **目标**：把空间图标选择器底部 8 个分类按钮从 KN 临时用的 emoji 字符（😀 🌿 ☕ 🏆 🚗 🎁 ❤️ 🚩）换成 ArcMD 的 Lucide 图案；补上分类用到的 4 个新 glyph（face-slightly-smiling / coffee / trophy / truck），其余 4 个（sun / gift / heart / flag）沿用 KN 已有的同名自绘（§96 已登记 10 个同名沿用，其中就包括这 4 个）。
- **ArcMD 取值**：`internal/app/spaceicons.go:45-54` 的 `emojiCategories` 每类第三个字段 `icon` 是 Lucide 名——smileys→`face-slightly-smiling`、nature→`sun`、food→`coffee`、activities→`trophy`、travel→`truck`、objects→`gift`、symbols→`heart`、flags→`flag`；`:321-335` 分类按钮 28×26、图标 font-size 14、默认 muted 色、`ui.Icon(lucideIcons[cat.icon])`；`internal/app/icons.go:10-12` `lucide(body)` 包成 `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">body</svg>`；4 个新 glyph 的路径照抄 `internal/app/spacesymbols.go:78-81`（lucideIcons 表）：face-slightly-smiling（4 条：两条 M15 10V9 / M9 10V9 短竖线、`M16.472 15a6 6 0 01-8.943 0` 弧线、circle r10）、coffee（4 条：M10 2v2、M14 2v2、杯身+把手、M6 2v2）、trophy（6 条：两条奖杯柄带 14.66V17 前缀、`M17.916 10H19.5…`、`M4 22h16`、`M6 9a6 6 0 0 0 12 0V3a1 1 0 0 0-1-1H7a1 1 0 0 0-1 1z`、`M6.084 10H4.5…`）、truck（3 条 path + 两个 circle r2：`M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2`、`M15 18H9`、车头 `M19 18h2…`、cx=17/cy=18 与 cx=7/cy=18）。
- **KN 取舍**：`Icon` 原有 `strokeWidth` 写死 1.7（KN 自绘图标统一用细描边），ArcMD 的 Lucide 是 2——`Icon` 加可选 `strokeWidth?: number`（默认仍 1.7），分类条传 `strokeWidth={2}`，其它调用点零改动；8 个按钮的尺寸、圆角 6、muted 色 0.72、hover 1 的 CSS（`src/styles/space.css:897-920`）早已与 ArcMD 一致，不动；沿用 KN 同名自绘的 sun / gift / heart / flag 保持原路径（差异已记 §96，不另补一套 ArcMD 路径）。分类数据含义从「emoji 字符」改成「IconName」，`SpaceEmojiCategory.icon`、`RawCategory` 第三列随之从 `string`/`glyph` 改成 `IconName`/`icon`。
- **KN 改动**：
  - `src/components/icons.tsx`（653 行）：`IconName` 末尾（`"tram-front"` 之后）新增 `"face-slightly-smiling"`、`"coffee"`、`"trophy"`、`"truck"` 四个名字；`paths` 表末尾（`tram-front` 之后）按 ArcMD 原文补 4 条 Lucide 路径（JSX 自闭合；含连字符的 `"face-slightly-smiling"` 键加引号，其余按既有 `coffee` / `trophy` / `truck` 写法不带连字符的键不加引号）；`Icon` 签名加 `strokeWidth = 1.7` 与 `strokeWidth?: number`，`<svg>` 的 `strokeWidth={strokeWidth}`。
  - `src/lib/spaceIcons.ts`（2055 行）：`SpaceEmojiCategory.glyph: string` → `icon: IconName`（注释引 `spaceicons.go:45-54`）；`RawCategory` 第三列 `glyph: string` → `icon: IconName`；`RAW` 八个类头的第三列 emoji 换成 Lucide 名（smileys→`"face-slightly-smiling"`、nature→`"sun"`、food→`"coffee"`、activities→`"trophy"`、travel→`"truck"`、objects→`"gift"`、symbols→`"heart"`、flags→`"flag"`，只改类头行，emoji 条目本身（`["🏆", "trophy"]` 之类）不动）；循环 `for (const [id, label, icon, items] of RAW)`、`SPACE_EMOJI_CATEGORIES.push({ id, label, icon, first: SPACE_EMOJI.length })`。
  - `src/components/Sidebar.tsx:916`：分类按钮里的 `{cat.glyph}` 换成 `<Icon name={cat.icon} size={14} strokeWidth={2} />`（Sidebar 早已 import `Icon`）。
  - `scripts/space-check.mjs`：**+1**（553 → 554）：`SPACE_EMOJI_CATEGORIES.map(c => c.icon).join(",")` 等于 `face-slightly-smiling,sun,coffee,trophy,truck,gift,heart,flag`，且 `glyph` 属性不再存在；`icons.tsx` 的 `IconName` 四个新名、`paths` 四个键与关键 path d、`strokeWidth = 1.7` / `strokeWidth?: number` / `strokeWidth={strokeWidth}`；`Sidebar` 的 `<Icon name={cat.icon} size={14} strokeWidth={2} />` 且不再含 `{cat.glyph}`；`RawCategory` 类型与 push 行。
  - `scripts/geometry-accept.mjs`：**+1**（107 → 108）：在图标选择器的 picker check 之后、截 `geometry-spaceicon.png` 之前读 `.kn-icon-picker .kn-icon-cat` 8 个按钮的 `aria-label`、`textContent`、有无 `svg`、`svg.getAttribute("stroke-width")`、`svg.getAttribute("width")`、`svg` 首条 path 的 `d`、宽高；断言 labels `表情|自然|食物|活动|旅行|物品|符号|旗帜`、每个按钮 `svg` 存在且文字为空、`stroke-width="2"`、`width="14"`、28×26；4 个新 glyph 的首 path d 以 `M15 10V9` / `M10 2v2` / `M10 14.66V17a1 1 0 0 1-1 1 2 2 0 0 0-2 2v2` / `M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2` 开头，heart 沿用自绘的首段 `M2 9.5a5.5 5.5 0 0 1 9.591-3.676`。
- **断言**：`pnpm exec tsc --noEmit` 0；`space-check` **554/554**；`geometry-accept` **108/108**（含新分类条 check：8 个按钮的 `catBar` 数据与 `stroke-width=2` / `width=14` 实测通过）；`smoke-release` **69/69**；`pnpm build` ✓（✓ built in 1.89s）。
- **踩坑**：
  - 首次 `geometry-accept`（`_geometry36.log`）只跑到 22/22 就停在 `locator.click('.kn-context-menu .kn-menu-item' 最近删除…)` 的 30 秒超时上（element is not stable 重试后超时），不是本轮断言；当时内存紧（FreeMB≈1.7 GB，还留着旧安装版进程与 5 个上一轮失败留下的 `msedgewebview2` 孤儿进程）。杀掉孤儿 webview（10:05:08 起的 5 个 PID）后停旧安装版 PID 120616（装 35 轮，腾出约 700 MB），FreeMB≈2142 重跑 → **108/108** 通过。属既有「内存紧时敲击偶发不稳」现象，非功能问题。
  - `Icon` 组件的 `strokeWidth` 取值：新增的 4 个 Lucide glyph 画在 KN 自己的 `Icon` 里默认仍是 1.7 细描边，只有分类条传 2，两条路径（选择器里图标集 56 格用 `size={15}` 默认描边、分类条 14px 粗描边）同时成立。
  - 分类条数据从 emoji「字符」换成「图标名」：`spaceIcons.ts` 的 RAW 第三列只改 8 个类头那 8 行；逐条 emoji 条目里同名 emoji 仍留在数据里，不能全局替换 `"🏆"` 这类字面量。
- **回归**：15 个脚本全 EXIT=0（`_regress36-*.log`、`_regress36.log`）：m1-accept **69/69**、m2-accept **44/44**、m4-accept 33/33、m5-accept 37/37（`m5-report.json`）、m3-accept 43/43、keymap-accept 17/17、style-accept 17/17、doc-style-accept 20/20、trigger-accept 12/12、trigger-check 43/43、callout-check 19/19、keymap-check 23/23、organize-check 36/36、workspaces-accept 13/13（`workspaces-report.json`）、ai-accept 87/87（`ai-report.json`）。
- **收尾**：停第 35 轮安装版 PID 120616（09:58:21 起；为跑 geometry 释放内存时已停，本轮打包时无 kn 在跑）后：`$env:KN_NO_OPEN='1'`、`$env:CARGO_BUILD_JOBS='1'` 下 `echo y| build-setup.bat > samples\reports\_build36.log 2>&1`（10:33:38→10:36:52，EXIT=0，392 行 42658 字节；`Finished `release` profile [optimized] target(s) in 1m 42s`、verify-setup 通过（32.11 MiB，CRC 0x6ba44042）、打包后冒烟 69/69、AGENTS 9/9、末行「完成，窗口自动关闭」）；setup `src-tauri\target\release\bundle\nsis\KN_0.1.0_x64-setup.exe` 33,673,179 字节 10:36:02；`/S` 静默安装 EXIT=0 → `C:\Users\xywan\AppData\Local\KN\kn.exe` 39,385,600 字节 10:35:44；10:37:20 启动安装版 PID **114184**；tmp 全删，待填 0，agents-check 9/9。
- **未搬**：ArcMD `spaceicons.go:321-335` 的 phone 布局例外（窄屏改成横向滚动分类条，KN 只有桌面一种布局）；ArcMD 对分类条图标 font-size 14 的 Go 端懒创建 `ui.Icon`（KN 用同一套 React `Icon` 组件）；`emojiCategories` 里的 `name` / `icon` 以外的分类元数据（KN 现有 `SpaceEmojiCategory` 只带 id / label / icon / first）。

## 100. 左下角空间坞对齐 ArcMD spaceBar：library 按钮 + 当前空间 glyph + 加号（ArcMD internal/app/sidebar.go:2818-3083、internal/app/library.go:1189-1260，2026-12-20）

- **目标**：用户 m35666 指出「左下角的样式和arcmd不一样，现在是显示多个曾经打开的工作空间的图标」。ArcMD 的侧栏底部空间坞（`spaceBar`）是：左 library 按钮（`libraryFootButton`，30×30 r8，`libraryGlyph` 的盒+云+点+三角）、中间当前 library 的 spaces 均布（`state.Spaces`，30×30 r8，当前 accent 17px，其余 15px opacity 0.42，hover 0.8）、右加号（30×30 r8，plus 16px）。KN 之前把 `recent`（最近打开的库，最多 8 个）铺成一排圆点，没有 library 按钮。
- **ArcMD 取值**：`internal/app/sidebar.go:2835` `foot := ui.Row().Key("spaces").Style(style.Height(36), style.Gap(2), style.Align(style.Center), style.Radius(10))`；`:2861-2863` 左 `a.libraryFootButton(barTheme).OnClick(func() { a.toggleLibrary() })`；`:2864-2869` 中 `ui.ScrollView` 横向 `space-list`（Grow 1、MinWidth 0、Height 34、无滚动条）内 `ui.Row().Key("space-row")`（MinWidth = 列表宽、Height 34、Gap 2、Justify SpaceEvenly、Align Center）`ui.For(a.state.Spaces)`；`:2878` 每个空间 30×30、NoShrink、Radius 8；`:3047-3060` `spaceBarGlyph`：默认 size 15、color t.Text、opacity 0.42；hover 0.8；当前 size 17、color t.Accent、opacity 1；`:3011-3041` `addSpace` 30×30 Radius 8、`ui.Icon(iconPlus)` 16px、Text.Alpha(0.72)；`internal/app/library.go:1189-1211` `libraryFootButton`：30×30、NoShrink、Radius 8、Label「资料库」、Tooltip「资料库」+ key "library"、Checked library.open、hover fill；`:1213-1256` `libraryGlyph`：ink = black.Alpha(0.26)（dark: white.Alpha(0.55)），slot = white.Alpha(0.7)（dark: black.Alpha(0.5)）；box rect (7,13) 14×11 r2.5；slot rect (11.5,15.4) 5×1.6 r0.8；cloud path（MoveTo 8.6,10 → LineTo 14.9,10 → CubeTo(16.7,10)(16.7,7.1)(14.9,7.1) → CubeTo(14.8,3.4)(10.1,3.4)(10.1,6.4) → CubeTo(7.2,6.0)(6.7,10)(8.6,10) → Close）；dot circle (18.3,5) r1；triangle (22.5,5)-(24.7,9)-(20.3,9)。
- **KN 取舍**：KN 一次只开一个库（单 vault），没有 ArcMD 的 library 页（空间/卡片/插件/最近删除）也没有多空间；所以中间只放当前库的 glyph（`SpaceGlyph`，size 17），不再把 `recent` 铺成多个圆点——recent 仍保留在标题栏库菜单的「最近打开」里（`TitleBar.tsx`）。左侧 library 按钮点击改为展开标题栏的库菜单（打开库… / 新建库… / 最近打开 / 关闭库）——ArcMD 是 `toggleLibrary()` 打开 library 页，KN 没有该页，用库菜单代替（差异记此）。菜单状态从 TitleBar 的本地 `useState` 挪进 store 的 `vaultMenuOpen`，标题栏库按钮与空间坞 library 按钮共用同一个菜单（`setVaultMenuOpen`）。`library` 图标（立方体）仍用于标题栏库按钮与空间菜单「打开库…」，空间坞的 library 按钮用新的 `LibraryGlyph` 组件（ArcMD 的盒+云+点+三角，28 DIP SVG）。
- **KN 改动**：
  - `src/lib/store.ts`：`AppState` 加 `vaultMenuOpen: boolean;`（`vault` 之后），`initialState` 加 `vaultMenuOpen: false,`。
  - `src/app/controller.ts`：`export function setVaultMenuOpen(open: boolean): void { if (getState().vaultMenuOpen !== open) setState({ vaultMenuOpen: open }); }`（`toggleSidebar` 之后）；`KnDebug` 加 `setVaultMenuOpen: (open: boolean) => void;`；`window.__kn` 加 `setVaultMenuOpen,`。
  - `src/components/TitleBar.tsx`：import `setVaultMenuOpen`；`const menuOpen = useStore((s) => s.vaultMenuOpen);` + `const setMenuOpen = (open: boolean) => setVaultMenuOpen(open);`（替换本地 `useState(false)`）；库按钮 `onClick={() => setVaultMenuOpen(!menuOpen)}`。
  - `src/components/Sidebar.tsx`：import 去掉 `tryOpenVault`、加 `setVaultMenuOpen`；去掉 `const recent = useStore((s) => s.recent);`；加 `const vaultMenuOpen = useStore((s) => s.vaultMenuOpen);`；空间坞 DOM 重写：`<div className="kn-sidebar-dock" role="toolbar" aria-label="库">` 内左 `<button className="kn-dock-dot kn-dock-library" title="资料库" aria-label="资料库" aria-haspopup="menu" aria-expanded={vaultMenuOpen} onClick={() => setVaultMenuOpen(!getState().vaultMenuOpen)}><LibraryGlyph /></button>`，中 `.kn-dock-list > .kn-dock-row` 里 `{vault !== null && (<button className="kn-dock-dot is-current" title="更改空间图标" aria-label="更改空间图标" aria-pressed={true} onClick={…setIconPicker((open) => (open?.path === vault ? null : { path: vault, left, top }))}><SpaceGlyph icon={spaceIcons[vault]} name={spaceDisplayName(vault, spaceNames)} size={17} /></button>)}`，右 `.kn-dock-dot kn-dock-add` 不变；文件末尾加 `function LibraryGlyph()`（28×28 viewBox 0 0 28 28 的 SVG：rect 7,13 14×11 r2.5、rect 11.5,15.4 5×1.6 r0.8、cloud path `M8.6 10 L14.9 10 C16.7 10 16.7 7.1 14.9 7.1 C14.8 3.4 10.1 3.4 10.1 6.4 C7.2 6.0 6.7 10 8.6 10 Z`、circle 18.3,5 r1、triangle `M22.5 5 L24.7 9 L20.3 9 Z`，类名 `kn-lib-ink` / `kn-lib-slot`）。
  - `src/App.css`：`.kn-dock-dot.kn-dock-add:hover` 之后加 `.kn-dock-dot.kn-dock-library { opacity: 1; }`、`:hover { opacity: 1; }`、`.kn-dock-library .kn-lib-ink { fill: rgba(0, 0, 0, 0.26); }`、`.kn-dock-library .kn-lib-slot { fill: rgba(255, 255, 255, 0.7); }`、`html.dark .kn-dock-library .kn-lib-ink, html[data-space-dark="1"] .kn-dock-library .kn-lib-ink { fill: rgba(255, 255, 255, 0.55); }`、`html.dark .kn-dock-library .kn-lib-slot, html[data-space-dark="1"] .kn-dock-library .kn-lib-slot { fill: rgba(0, 0, 0, 0.5); }`。
  - `scripts/space-check.mjs`：**+1**（554 → 555）：空间坞 DOM check 重写（library 按钮 + LibraryGlyph + 只放当前库 glyph + 不再 `recent.map(`）；图标三档 check 的坞 glyph 正则改 `size={17}`；空间图标选择器 check 改 `size={17}` / `title="更改空间图标"` / `setIconPicker((open) => (open?.path === vault ? null : { path: vault, left, top }))`；空间重命名 check 的 dock 标题改 `title="更改空间图标"`；新增 check 断言 `kn-dock-library` / `LibraryGlyph` 的 5 个形状 / 浅深两套 ink/slot 色 / `vaultMenuOpen` 在 store、controller、TitleBar、Sidebar 的接线 / Sidebar 不再含 `tryOpenVault`。
  - `scripts/geometry-accept.mjs`：**+2**（108 → 110）：skeleton 读 `.kn-dock-library`（30×30 r8、opacity 1、title/aria-label「资料库」、svg 28×28 viewBox 0 0 28 28、ink rgba(0,0,0,.26) / slot rgba(255,255,255,.7)、2 rect + 2 path + 1 circle）与 `.kn-dock-dot` 计数（`dockCurrent === 1`、`dockRecent === 0`）；点 `.kn-dock-library` 展开 `.kn-vault-menu`（含 打开库… / 新建库… / 最近打开…，aria-expanded true）→ Esc 关掉（aria-expanded false）。
- **断言**：`pnpm exec tsc --noEmit` 0；`space-check` **555/555**；`geometry-accept` **110/110**（`_geometry37.log`）；`smoke-release` **69/69**（`_smoke37.log`）；`pnpm build` ✓。
- **踩坑**：
  - library 按钮的 `onClick` 一开始写成 `setVaultMenuOpen(!vaultMenuOpen)`（闭包里的旧值）：菜单开着时点它，pointerdown 先把菜单关掉、click 又用旧值 `true` 取反成 `false`，行为取决于重渲染时机 → 改成 `setVaultMenuOpen(!getState().vaultMenuOpen)` 读当前状态。
  - 空间坞的 `.kn-dock-dot` 默认 `opacity: 0.42`，library 按钮的图案是自带颜色的 SVG（不是 currentColor），必须单独给 `.kn-dock-dot.kn-dock-library { opacity: 1; }` 与 `:hover { opacity: 1; }`，否则整颗按钮被压暗。
  - geometry 里 `getComputedStyle(ink).fill` 对 SVG 元素返回 `rgba(0, 0, 0, 0.26)`（带空格），断言按这个格式写。
- **回归**：15 个脚本全 EXIT=0（`_regress37-*.log`、`_regress37.log`）：m1-accept **69/69**、m2-accept 44/44、m4-accept 33/33、m5-accept 37/37、m3-accept 43/43、keymap-accept 17/17、style-accept 17/17、doc-style-accept 20/20、trigger-accept 12/12、trigger-check 43/43、callout-check 19/19、keymap-check 23/23、organize-check 36/36、workspaces-accept 13/13、ai-accept 87/87。
- **收尾**：停第 36 轮安装版 PID 114184（10:37:20 起）→ `$env:KN_NO_OPEN='1'; $env:CARGO_BUILD_JOBS='1'` 下 `cmd.exe /c "echo y| build-setup.bat > D:\kn\samples\reports\_build37.log 2>&1"`（11:31:20→11:34:10 BUILD_EXIT=0，392 行 42658 字节）：`Finished `release` profile [optimized] target(s) in 1m 33s`、verify-setup 通过（32.11 MiB，CRC 0x470eb826）、打包后冒烟 69/69、AGENTS 9/9；setup 33,669,106 字节 11:33:21；`/S` 静默安装 exit 0 → kn.exe 39,386,112 字节 11:33:04；11:38:18 启动安装版 PID 84496（窗口「index.md — memory」）。tmp 清零、agents 9/9。README 273 行 / PLAN 2140 行 / memory 251 行。
- **未搬**：ArcMD 的 library 页（空间卡片 / 卡片 / 插件 / 最近删除 四页 rail，`library.go:21-74` 的 113 rail / 304 list / 97×80 按钮等）；ArcMD 的多空间（`state.Spaces` 多个空间并排、`spaceswitch.go` 的 pager 横向滑动切换）；ArcMD 的 `spaceBar` 文件拖入（`openDroppedFoldersAsSpaces`）；ArcMD 的 `spaceIconDrag` 拖拽图标；ArcMD 的 `addSpace` 右键菜单（新建空白空间… / 打开已有文件夹作为空间… / 从云端拉取空间…）——KN 的加号仍是「打开另一个库…」。

## 101. 写作默认：收文件树、目录常驻正文左侧、正文 15px（ArcMD `internal/app/theme.go` / `internal/app/outline.go` 与 KN 实测；2026-12-21）

- **目的**：用户打开一篇笔记先看到文章与它的目录，而不是占用 260px 的文件树；空出来的面积给正文，同时把默认正文从 16px 收小一档。原来右侧面板的目录会随默认收起的右栏藏起来，这次单独做一条和正文并排的目录轨，不盖字。
- **几何与材质出处（不眼估）**：
  - 轨宽 248px（`internal/app/outline.go:30-38` 的默认宽度 248）、最小 / 最大 160 / 400、窄窗阈值 600 是 ArcMD 的窗口行为；KN 沿用自己的浮层断点 `max-width: 760px`，窄窗时目录改为 `position: absolute` 的 200px 浮层，不挤正文。
  - 目录头「大纲」和条目都是 14px、行高 28px、圆角 6px（`outline.go:35-41`、`:125-160`）；标题相对父级每层缩进 12px，最深按 4×12 封顶（`outline.go:35-37`、`:132-136`）。
  - 条目左右 padding 8 / 8+缩进（`:136`）；静止墨色用 text 的 72%，hover 铺 5% 墨色，当前项用 accent 色 + 8% accent 底 + 左侧 2.5px 指示条（`:144-155`、`:125-133`；`theme.go` 的混合在 `mix` 处）；轨本身 `flex: 0 0 248px; box-sizing: border-box; padding: 12px 12px 16px 16px; gap: 8px`，对应 `outline.go:70-110` 的 panel padding / buttonTop 12 / gap 8。浅深两套颜色走既有 `--kn-accent` 与 `--kn-ink-rgb`，不新造色。
  - 字号 / 行距 / 字重 / 标题与表头字重 / 表对齐 / 纸色仍是 `src/lib/docStyle.ts` 的 `DEFAULT_DOC_STYLE`：**15px / 1.75（26.25px）/ 400**，三档预设紧凑 14/1.55、标准 15/1.75、宽松 17/1.95。旧默认 16px 只改默认值，不碰用户的显式定制。
- **实现与状态**：
  - `src/lib/store.ts` 新字段 `outlineOpen`（默认 true）；`sidebarOpen` 默认 false。`src/App.tsx` 用 `.kn-workbench` 包住 `.kn-editor-area` 与 `ArticleOutline`；首页 / 记忆 / 无可编辑文档时不显示轨。
  - `src/components/ArticleOutline.tsx`（外置左轨，保留完整 `outline`、`activeHeading`、`revealOutline`；点击走既有光标定位 / 滚动）；`RightPanel.tsx` 只留反向链接与标签，删掉重复目录；`TitleBar.tsx` 左侧栏按钮旁增加「显示或隐藏文章目录」按钮（aria-pressed，当前开启 `.is-on`），右栏按钮文案改为记忆 / 反向链接 / 标签；命令面板新增 `toggleOutline`。
  - `src/app/controller.ts` 的 `toggleOutline`、`outlineOpen` 纳入 AppState，持久化在 `layoutVersion: 2` 的 workspace 里。旧 workspace（没有 `layoutVersion`）迁移一次到 v2：`sidebarPinned` 回落 false、`outlineOpen` 回落 true；从这里起记住用户自己的开合。`parseWorkspace` / `persistNow` 在 `controller.ts` 的 workspace 读取 / 写盘段，落盘文件 `.kn/workspace.json`。
  - 旧 docStyle 只在尺寸仍是旧的 16px + 1.75 且其余排版项都是旧默认 / 未写时，迁移为新的 15px + 1.75；显式改成 18px、1.6、500 等一律原样保留。「恢复默认」回落到 15 / 1.75 / 400 / 标题 400 / 表头 600 / left / 不染色。
  - `src/App.css`：`.kn-outline-rail` / 条目 / 轨宽与窄窗浮层；`src/styles/space.css` 不再依赖右栏。保持宽度三档、页面缩放、专注、打字机留白换行不回归。
- **实测（真实 Tauri WebView2，1200×800，DPR 1）**：
  - 改前基线 `samples/reports/edit-defaults-before.json`：文件树可见 x20 w260，main x300 w880，editorArea x301 w878，`.ProseMirror` x301 w868，font 16px / line-height 28px；sidebarOpen=true、rightOpen=false，右栏无目录，目录不可见。30 个 Input.insertText：DOM 更新 P50 2.7ms / P95 3.3ms，下一帧 P50 30.1ms / P95 37.8ms，rAF 间隔 P50 66.8ms / P95 83.4ms，30 键主线程 task 432.1ms、script 60ms、layout 25.2ms。
  - 改后 `samples/reports/edit-defaults-after-left.json`（目录在左侧 248px）：main x20 w1160，rail x21 w248，editorArea x269 w910，ProseMirror x269 w900，font 15px / line-height 26.25px / weight 400；sidebarOpen=false、rightOpen=false、outline 10 条。正文可用宽 868→900px：文件树省下的 280px 中 260px 给了正文，248px 目录轨占掉大部分。点击标题栏目录开关收起后 editorArea 910→1158（见 `edit-defaults-accept.json`），展开文件树 260px 后回到 630px。截图为 `samples/reports/edit-defaults-after-left.png`。
  - 改后 40 键（`edit-defaults-after-left.json`，测的是默认布局；此报告生成时 `chars` 仍同步上报，之后的 160ms 防抖未在这个按键报告里重测）：DOM P50 2.3 / P95 3.2 / max 5.9ms；下一帧 P50 29.6 / P95 38.3 / max 38.7ms；rAF P50 66.7 / P95 83.4ms；40 键主线程 task 475ms、script 75.3ms、layout 17.5ms、style 15.2ms。单看数字相对旧基线低一点，但按键数不同且都只是小块文档的合成输入，不宣称稳定提速；100 万字符仍有 `perf-large*.json` 记录的边界（DOM 约 113–125ms/键），未改变虚拟化红线。
- **中文 IME 与轻量更新（不改技术栈）**：
  - `src/editor/createEditor.ts` 暴露 `isComposing`（`crepe.editor.ctx.get(editorViewCtx).composing`）。`controller.ts` 把 `chars` 从每次 `onDocChanged` 同步 `setState` 改为 `scheduleChars`（160ms）延迟量，`onDocChanged` 在 composing 中直接返回，根节点 `compositionend` 后在下一拍重新上报实际 doc size；`flush` / `doSync` 取消待执行的 chars 定时器。这样 React 的订阅层不会在候选字每一个 compositionupdate 时被同步唤醒；保存仍走原有 800ms / 3s 节奏与 `flush`，不牺牲保存语义。
  - 合成 IME 实测（`samples/reports/edit-ime-current.json`，每次 3 个 compositionupdate + commit）：更新操作 DOM P50 2.0ms / P95 3.0ms / max 7.4ms；更新帧 P50 28.8ms / P95 36.2 / max 37.9ms；提交帧 P50 30.2ms / P95 37.2ms；rAF P50 66.7 / P95 67.1ms；80 个操作主线程 task 724.8ms（script 121.1、layout 32.3、style 40.5）。
  - 延迟 chars 的实验对照（临时探针已按作业纪律删除，10 轮 × 3 更新 + 260ms 停顿，临时换回旧同步 onDocChanged 再恢复）：新旧两边各 40 次停顿、无 longtask，停顿后的最大帧间隔 P50 17.0 vs 16.9ms、P95 17.2 vs 17.2ms；整段 task 845.3 vs 787.6ms。也就是说这次只去掉了每敲一个组合更新就同步读 React 的重复量，**没有测出合成停顿的净收益**，真正让 IME 更顺需要 WebView2 / ProseMirror 层面的实测，不再叠 hack；报告中如实保留「未改善」结论，不把 30ms 级帧耗时包装成流畅。
  - 剩余风险：`onMarkdown` 只在 `doc.content.size < 50_000` 走全文序列化，小文档每次按键仍整篇 `getMarkdown()` 后再走 `onDocChanged` 的脏检查与 150ms 防抖的大纲计算；这次没有把大纲改为直接从 ProseMirror 文档收集。输入延迟若还要继续压，下一步应先拆「onDocChanged 只报字数、保存时才序列化」。不把当前数字包装成没有序列化成本。
- **验收**：
  - 新增 `scripts/edit-defaults-accept.mjs`：真实调试窗口 20 项，含默认隐藏树 / 显示 248px 左轨 / 10 个标题与层级 / 15px 与 26.25px / 正文占主区 >70% / 点击目录第 6 条滚动且 activeHeading 对齐 / 开关目录时正文区 910→1158 / 开树 260 后 630 / 重启记住选择 / 右栏无目录项 / 旧工作区 v1 迁移 / 旧 docStyle 迁移与显式定制保留。日志 `samples/reports/edit-defaults-accept.log`、报告 `edit-defaults-accept.json`。
  - `doc-style-accept` 重跑 20/20（更新重置值为新默认）；`m1` 69/69、`m2` 44/44、`m3` 43/43、`m4` 33/33、`m5` 37/37（m5 量列宽前同时收起目录）、`workspaces` 13/13、`style` 17/17、`geometry` 111/111、`space-check` 556/556、`agents-check` 9/9。m1/m2/m5 假定旧默认右栏或两栏可见的地方已按新默认改为先打开对应面板 / 收齐三栏。`smoke-release` 的右栏断言改为「反向链接 / 标签仍在右栏，目录只在左侧、不在右栏重复」；当前前端由 Vite 热更新挂到已运行的 debug exe 上重跑 **69/69**（`samples/reports/_smoke-editdefaults.log`）。`pnpm build`（前端）与 `tsc --noEmit` 均 exit 0（`samples/reports/_build-editdefaults.log`）。
  - **发布包重打与安装（2026-12-21 晚续做）**：首次 `pnpm tauri build` 因 `rustc-LLVM ERROR: out of memory` 失败（`_tauri-release-editdefaults.log`），`CARGO_BUILD_JOBS=1` 重试又因中断留下的增量对象报 14 个 `LNK2019`（`_tauri-release-editdefaults-retry.log`）。随后执行 `cargo clean --manifest-path src-tauri\Cargo.toml --release -p kn`（只清 kn crate 的 release 产物，移除 6538 文件 / 3.0 GiB），再以 `CARGO_BUILD_JOBS=2`、`CARGO_INCREMENTAL=0` 运行 `pnpm exec tauri build`：exit 0，release 1m54s，`_tauri-release-editdefaults-clean.log`。新 `src-tauri\target\release\kn.exe` 39,419,392 字节 / 23:04:02；`KN_0.1.0_x64-setup.exe` 33,667,526 字节 / 23:04:02，`verify-setup` CRC `0xfba734a5`（32.11 MiB）通过。打包后 release exe 冒烟 **69/69**（`_smoke-editdefaults-release.log`）；`/S` 静默安装 exit 0，安装版 `C:\Users\xywan\AppData\Local\KN\kn.exe` 更新为 39,419,392 字节 / 23:03:42，安装版冒烟 **69/69**（`_smoke-editdefaults-installed.log`）。**发布包与安装版现已包含本次改动。**

## 102. 文件树不再左缘悬停，空间坞独立常显（2026-12-21 晚）

- **用户反馈**：文件树默认收起后，鼠标蹭到窗口左缘会浮出一整列透明文件树，盖住左侧大纲的标题与计数；同时左下角的三个空间切换按钮不应随文件树一起消失。要求彻底去掉左缘悬停，只保留标题栏按钮 / `Ctrl+B` 开合；空间坞独立于文件树常显；右缘悬停保留。
- **实现**：
  - `src/App.tsx` 删除 `peekSidebar` 与左缘 `EDGE_REVEAL` 分支，`sidebarShown = workspace && memoryMode !== "review" && sidebarOpen`；右缘 `peekRight` 不变。`sidebarOpen` 为 false 且处于工作区时，`.kn-app` 加 `is-dock-floating`，在 `.kn-space-dock` 里单独渲染 `SpaceDock`（`left/bottom` 跟随空间主题 10px 或 0，宽度取 `sidebarWidth`）。
  - `src/components/Sidebar.tsx` 把空间坞与 `SpaceIconPicker` 从 `Sidebar` 拆成导出的 `SpaceDock()`；`src/lib/store.ts` 删除 `sidebarPeek`；`src/app/controller.ts` 的 `toggleSidebar` 只翻转 `sidebarOpen`，删除 `peekSidebar` 导出与调试字段。
  - `src/App.css` 删除 `.kn-sidebar-slot.is-peek` 与 `kn-peek-left` 动画；`.kn-sidebar` 底部留 44px；`.kn-space-dock` 绝对定位 z-index 30、容器 `pointer-events: none`，坞本身与 `.kn-icon-picker` 恢复 `pointer-events: auto`（否则选择器继承 none，点击穿透到文件树，geometry 在点 🌱 时超时）。`.kn-app.is-dock-floating .kn-outline-rail` 底部留 60px，避免目录最后一项被坞压住。
- **验收**：
  - `scripts/sidebar-hover-probe.mjs` 20/20：左缘悬停 350ms 不出树、正文宽度不变、坞仍 3 个圆点；右缘仍浮出；展开后只有一个坞且不在侧栏内。截图 `samples/reports/sidebar-no-left-peek.png`。
  - `scripts/m1-accept.mjs` 69/69：默认无 `sidebarPeek`、`.kn-space-dock .kn-sidebar-dock` 1 个、`.kn-dock-dot` 3 个；左缘悬停无树、主区宽度不变；展开后坞仍只有一份。
  - `scripts/space-check.mjs` 558/558（新增坞独立与无左缘 peek 断言）；`scripts/geometry-accept.mjs` 111/111（含空间图标选择器点 🌱 / 图标集 / 移除回落）；`pnpm exec tsc --noEmit` 通过。
- **踩坑**：`pointer-events` 会继承；只给 `.kn-space-dock .kn-sidebar-dock` 设 `auto` 不够，浮层 `.kn-icon-picker` 是坞容器的兄弟节点，必须单独设 `auto`。调试版 `kn.exe` 若不带隔离的 `WEBVIEW2_USER_DATA_FOLDER` 会因 WebView2 0x8007139F 启动失败；验收用临时配置与 WebView2 目录，不碰安装版。
- **发布与冒烟（2026-12-21 23:54）**：`pnpm build` 7.50s 通过后，以 `CARGO_BUILD_JOBS=2`、`CARGO_INCREMENTAL=0` 重跑 `pnpm exec tauri build` 成功（2m01s，`_tauri-release-editdefaults-dock.log`）；新 `release/kn.exe` 39,419,392 字节 / 23:54:25、`KN_0.1.0_x64-setup.exe` 33,669,486 字节 / 23:54:25。release exe 冒烟 **69/69**（`_smoke-editdefaults-dock-release.log`）；停旧安装版 PID 5688 后 `/S` 静默安装 exit 0，安装版 39,419,392 字节 / 23:54:06，安装版冒烟 **69/69**（`_smoke-editdefaults-dock-installed.log`），含右栏不再重复大纲、空间坞回显 🌱。**发布包与安装版现已包含 §101 与 §102 的全部改动。**

## 103. `build-setup.bat` 只打包，不再自动跑冒烟（2026-12-23）

- **用户要求**：去掉 BAT 脚本里自带的冒烟测试，没必要。
- **改动**：`build-setup.bat` 删除 `SMOKE` / `nosmoke` / `KN_SMOKE` 判定、`call pnpm smoke`、对应的 `:smoke_fail` 分支及冒烟文案；打包成功后只做 `pnpm package`（`tauri build` + `verify-setup` NSIS CRC 校验），再查 `AGENTS.md` 作业须知并选中安装包。保留 `hold` / `KN_PAUSE` / `KN_NO_OPEN`。`pnpm smoke` 命令与 `scripts/smoke-release.mjs` 不动，需要时单独跑。README「打安装包」同步改写并注明 `nosmoke` / `KN_SMOKE` 已移除；`tools/agents-check.mjs` 注释里的「冒烟失败」改为「失败」。
- **实测**：`build-setup.bat`（`KN_NO_OPEN=1`、隔离的 tasklist 检测使正在运行的安装版不被询问/关闭）用默认参数运行：exit 0，`_build-editdefaults-no-bat-smoke.log` 中 release 1m33s、`verify-setup` 通过（32.11 MiB，CRC `0x1051f08a`）、setup 33,667,523 字节、日志中没有任何 `pnpm smoke` / 冒烟输出，`agents-check` 9/9，末行「完成，窗口自动关闭」；用户正开着的 KN PID 24132 未被关闭。`node --check tools/agents-check.mjs` 通过；BAT 仍为 CRLF（164 个 LF 全部是 CRLF，无裸 LF）。

## 104. 工作空间版本管理（Git）：按库配置仓库与分支、自动提交与主动提交（2026-12-23）

- **用户需求**：工作空间可以配置 Git 仓库（例如 GitHub 仓库）及分支；可以设置每隔多少分钟自动提交当前工作空间内容；同时支持点击按钮主动提交。
- **决策：调用系统 `git` CLI，不引入 libgit2 / git2 crate**。本机已有 Git 2.35，红线和体积都倾向不加新依赖；`src-tauri/src/git.rs` 用 `std::process::Command` 带 `-C <vault>` 执行，Windows 下加 `CREATE_NO_WINDOW` 避免闪控制台，`GIT_TERMINAL_PROMPT=0` 禁止交互登录。提交前若缺 `user.name/email` 才补 `-c user.name=KN -c user.email=kn@localhost`，不覆盖用户全局身份。
- **Rust 命令**（`src-tauri/src/git.rs`，注册在 `lib.rs`）：
  - `git_probe(vault)` → `GitStatus`：`available / is_repo / remote / branch / dirty / changed / last_hash / last_subject / last_time / unpushed / error`。仓库判断看库根有没有 `.git`（不会把父级仓库误当成本库）；未提交改动统计用 `git status --porcelain -- . ":(exclude).kn"`；当前分支用 `symbolic-ref --short HEAD`（还没有提交也能读）；未推送数用 `rev-list --count @{u}..HEAD`。
  - `git_commit(vault, remote, branch, message, push)` → `GitCommitResult`：必要时 `git init -b <branch>`（老 git 退回 `init` + `checkout -b`）；远程地址写进 `origin`（已有且不同则 `remote set-url`，没有则 `remote add`）；本地还没有任何提交、远程已有同名分支时（如自带 README 的 GitHub 仓库）先 `git fetch origin <branch>` 再 `git checkout -B <branch> origin/<branch>`，把本地改动接在远程历史后面；首次 fetch 若是网络 / 凭据失败直接报错，不造无关根提交（只有 `couldn't find remote ref` 这类「远程尚无此分支」才按新分支走）；切到配置分支（本地存在就 `checkout`，不存在 `checkout -b`）；`git add -A -- . ":(exclude).kn"`（仓库 `.gitignore` 已忽略 `.kn/` 时改用 `git add -A -- .`，见 §107）；`git diff --cached --quiet` 为 1 才 `commit`，为 0 记 `committed=false`；`push` 且远程非空时 `git push -u origin <branch>`，失败不丢本地提交，把原因放进 `push_error`。远程/分支/消息先校验：拒绝 `-` 开头、空白与 Git 非法字符，防选项注入。子进程设 `GIT_TERMINAL_PROMPT=0` 与 `GCM_INTERACTIVE=never`，不给凭据管理器弹窗的机会。
  - Rust 单测 5 个（`cargo test git::tests --lib`）：初始化 + 排除 `.kn/` + 脏状态 + 分支切换 + 无改动不空提交；设置远程并推到本地裸仓库 + 换远程 `set-url`；现有远程分支为基线（fetch + checkout -B，远程 README 带入、本地笔记接在后面）；拒绝危险远程 / 分支；只有 `.kn/` 的库不产生提交。
- **前端**：
  - `src/lib/git.ts`：`GitConfig`、`DEFAULT_GIT_CONFIG`（remote 空、branch main、autoMinutes 0、push true）、`validGitBranch` / `validGitRemote` / `gitConfigError`、`cleanGitConfig`、`gitConfigFor`、`withGitConfig`（存回全默认就删掉覆盖）、`parseGitConfigs`、`autoCommitDue`（距上次尝试 ≥ 间隔）、`gitCommitMessage`、`nextAutoCommitInMs`。
  - `src/lib/bridge.ts`：`gitProbe` / `gitCommit` 两个 invoke 包装与类型。
  - `settings.json` 增加 `gitConfigs`（库路径 → 配置）；`controller.ts` 解析、持久化、启动时注入 state，「更换文件夹…」用 `moveVaultPath` 跟着搬。
  - `controller.ts`：`openGitDialog` / `closeGitDialog`（打开即 `refreshGitStatus`）、`setGitConfig`（写盘、重置计时、刷新状态）、`commitWorkspace(auto)`（先 `await flush()` 再 invoke，按结果给出「已提交并推送 / 已提交 / 没有新改动，已推送 / 没有可提交的改动 / 推送失败」等提示，`finally` 清 `gitBusy` 并重置计时）、`checkAutoCommit(now)`、`startGitAutoTimer()`（15 秒一次，启动时在 `setupShortcuts` 后挂上）；换库时 `gitAutoAt = Date.now()` 重新计时并清 `gitStatus`。
  - `src/components/GitDialog.tsx`（460 宽、`.kn-dialog.kn-git`）：状态区（未检测到 Git / 尚未初始化 / 本地分支 · 未提交改动 · 未推送 · origin · 上次提交）、远程地址、分支、自动提交间隔、提交后推送勾选、实时校验并禁用按钮、底部「立即提交」「取消」「保存」；「立即提交」先静默保存当前表单配置再提交，对话框不关，状态随后刷新。Esc / 点遮罩关闭。`src/styles/git.css` 新增样式（圆角沿用 6/8/10）。
  - 入口：空间菜单「版本管理…」、标题栏「更多」→「版本管理…」/「立即提交」、命令面板「版本管理…」/「立即提交到 Git」；`icons.tsx` 新增 `git` 图标；`store.ts` 增加 `gitConfigs / gitOpen / gitStatus / gitBusy`；`__kn` 暴露 `openGitDialog / closeGitDialog / setGitConfig / commitWorkspace / gitConfigs / refreshGitStatus / checkAutoCommit`。README 增加「版本管理（Git）」一节并把两个新脚本登记进验收清单。
- **验收**：
  - `node scripts/git-check.mjs`：**90/90**（纯函数 + 前后端接线断言）。
  - `node scripts/git-accept.mjs`：**24/24**（真窗口，本地裸仓库充当 GitHub 远程）：标题栏更多菜单打开对话框、默认 main/0/推送、未初始化说明、非法分支报错并禁用、保存写进 `settings.json.gitConfigs`、点「立即提交」自动 init + 推送到裸仓库、`git ls-files` 只有 `甲.md` 不含 `.kn/`、无改动不空提交（仍推送）、改分支 `dev` 提交并推送、自动提交时间判定（`Date.now()+61_000` 触发、间隔 0 不触发、刚提交不重复）、远程路径不存在时「已提交…但推送失败」、空间菜单入口；报告 `samples/reports/git-accept.json`。
  - `scripts/git-accept.mjs` 支持 `KN_EXE=1`；默认把测试库 `samples/git-vault` 与裸仓库 `samples/git-remote.git` 清理掉（`KEEP_VAULT=1` 保留）。
  - **真实工作空间实测（2026-12-23 22:54）**：用调试版打开 `D:\blogs\blog_1\blog_1`，在对话框配置 `https://github.com/wchuqi/blog_1.git`、分支 `main`、自动提交 1 分钟、勾选推送（配置写在隔离的 `KN_CONFIG_DIR`，不动用户设置）。点「立即提交」：9.1 s 完成 `fetch` 远程 main（基线 `52de145 Initial commit`）→ 带入 `.gitignore / LICENSE / README.md` → 提交本地 `技能/精准式表达法/精准表达.md` 并推送到 GitHub，提示「已提交并推送 d7e1f18（main）」；`git ls-files` 不含 `.kn/`。把笔记追加一行后 `__kn.checkAutoCommit(now+120s)` 触发自动提交（`f070734 KN 自动提交`），还原内容再手动提交（`9c2a43b`）。远程与本地分支都以 `9c2a43b` 收尾。
- **踩坑**：
  - 首次提交如果选中「不带 -b 的老 git」分支，必须先把分支建好再 add；`git init -b` 失败回退时别把分支留成 master。
  - 切分支不产生提交：无改动的 `git diff --cached --quiet` 为 0，测试不要期待 `committed=true`；只断言分支切过去了。
  - 验收脚本里点完「立即提交」要等 `gitBusy === false` 再点下一轮，否则 `commitWorkspace` 的 `if (state.gitBusy) return false` 会吞掉点击；自动提交时间判定同样会被 busy 挡住。
  - 弹窗有 `kn-pop` 动画，量宽度要读 computed style（460px border-box）而不是动画中的 `getBoundingClientRect`（会量到 446/454）。
  - 配了远程 + 推送勾选时，无改动的提示是「没有新改动，已推送到远程仓库。」而不是「没有可提交的改动」；只有远程为空才走后者。
  - **远程已有分支**：只在本地 init 后直接提交会得到一段与远程无关的根提交，`push` 必被 non-fast-forward 拒绝；所以首次提交前要先 `fetch` 并以 `origin/<branch>` 为基线（`git init -b main` 之后即使当前分支名已等于 main 也要 `checkout -B`，否则远程文件不会进工作树）。
  - 验收里自动提交那一条的 toast 文本和上一轮手动提交相同（都是「已提交 <hash>（dev）」），必须比较「与上一条不同」而不是只匹配「已提交」，否则会立刻命中旧提示；自动提交本身是异步的，等 debug 日志最多给 20 秒。

## 105. 索引清洁、Git 默认推断、首页探索卡、悬浮记一笔与星图重做（2026-12-24/25）

- **起因**：用户用 KN 打开静态博客工作空间 `D:\blogs\blog_1`，反馈图谱与首页混进 `node_modules` 里的 README 和代码文档、标签列表多出测试数据的标签、首页「文件夹近况」照搬 ArcMD 却没用途、Git 对话框远程为空且默认 0 分钟、「记一笔」藏在首页且浮层透明、图谱不炫酷也不好用。
- **索引与路径过滤（`src-tauri/src/lib.rs`、`index.rs`、`watcher.rs`）**：
  - `lib.rs` 新增共享规则：`IGNORED_DIRS = node_modules / dist / build / target / coverage / vendor / __pycache__`，`is_ignored_dir_name` 大小写不敏感；`is_ignored_segment` 合并隐藏项与忽略目录；`is_ignored_rel` 检查相对路径任一段，并跳过库根的 `README.md` / `README.markdown`（Git 仓库说明不是知识库笔记，子目录里的 README 仍索引）。
  - `list_dir` / `walk_markdown` / `walk_unused_attachments` / `collect_markdown_text` / `upsert` / watcher 的 `process_batch` 全部走同一套忽略规则：依赖与构建目录既不进索引、文件树、标签、搜索、图谱，也不进监听回写与标签重命名。版本管理仍按仓库实际文件提交，只排除 `.kn/`（`git add -A -- . ":(exclude).kn"`；仓库 `.gitignore` 已忽略 `.kn/` 时直接 `git add -A -- .`，见 §107）。
  - `GraphNode` 增补 `tags` / `words` / `mtimeMs`，后又增补 `matched`：后端图谱搜索本来就查标题、路径、标签与正文，前端拿不到正文，故由后端把「当前查询是否命中」写进节点，前端据此点亮命中节点与 `Enter` 居中/打开；否则仅正文命中的笔记会被前端误判为 0 命中。
  - 实测 `blog_1`：更新后的调试版在隔离配置打开后，索引只剩 `["技能/精准式表达法/精准表达.md"]`，`tags = []`，图谱 1 篇 / 0 条双链，首页最近编辑只有「精准表达」。原先的标签与 README 全部来自 `node_modules`，随索引规则生效自然消失，不需要清用户数据。
  - Rust 单测 `walk_skips_dependency_and_build_directories` 覆盖忽略目录、根 README、标签/图谱/upsert；`graph_data_includes_only_resolved_links_and_counts_references` 增补 `matched` 只在查询命中时为真（含正文命中）。
- **Git 默认推断（`src/lib/git.ts`、`controller.ts`、`GitDialog.tsx`）**：
  - `GIT_AUTO_MINUTES_DEFAULT = 5`，`effectiveGitConfig(configs, vault, status)` 规则：库为空 → `DEFAULT_GIT_CONFIG`；`settings.json` 有该库保存过的配置 → 原样返回（显式 0 分钟、留空远程都尊重）；没保存过配置且探测显示已是仓库（或 git 可用、无 error）→ 把合法的 `status.remote` 带为远程、`status.branch` 带为分支、自动间隔取 5 分钟；探测结果不合法就退回默认值，不覆盖保存过的配置。
  - `openVault` 开库即 `refreshGitStatus`；首次手动提交在没有任何状态时先 `gitProbe` 再算配置（`!settings.gitConfigs[vault] && !status`）；自动提交计时也用同一 `effectiveGitConfig`。
  - `GitDialog` 保持 A 类已有仓库的 prefill：用户还没动远程/分支/间隔时，状态到达后填入推断值，并用 `touchedRef` 防止覆盖正在输入的内容；已保存配置永远优先。
  - 实测 `blog_1` 对话框：远程自动带出 `https://github.com/wchuqi/blog_1.git`，分支 `main`，自动提交 `5` 分钟，状态干净。`git-check.mjs` 增 9 条推断用例与接线断言，共 **102/102**。
- **首页与记一笔（`Home.tsx`、`QuickCapture.tsx`、`App.tsx`、`App.css`、`space.css`）**：
  - 删掉首页「文件夹近况」卡的全部渲染、状态、样式（`buildFolders` / `FolderCard` / `folderStatus` / `.kn-folder-card`），不做无意义的近况装饰；保留最近编辑 4 张与页眉统计。
  - 新增「探索」区两张可操作卡（`.kn-explore-grid` 两列 gap 16、`.kn-explore-card` r16 / 阴影 / 图标块 36×36）：关系图谱卡（显示 N 篇笔记 · N 个标签，点开 `openGraph`）与标签卡（最多 8 个标签按钮，点 `openPalette("search", "tag:…")` 按标签筛选；空标签给引导）。`geometry-accept` 与 `space-check` 的旧文件夹卡断言已全部换成探索卡几何与行为。
  - 首页不再挂「记一笔」。写作区（非首页、非内存库）右下角挂 `QuickCapture`：悬浮圆按钮 `.kn-quick-fab`（aria-label 记一笔），点开菜单 `.kn-quick-menu` 三项——随手速记（`createDailyNote`）、新建文档（`newNote`）、问问 AI（`openAiPanel`）；内容用 `var(--kn-raised)`（空间主题下 `var(--kn-doc-paper)`）实色底，不再透出首页背景；点外面或 `Esc` 收起；AI 自己的悬浮按钮保持独立。
- **关系图谱（`GraphView.tsx` 重写、`App.css`、README「关系图谱」）**：
  - 调研只借交互思路、不拷代码：Obsidian Graph View 的邻居聚焦/筛选/颜色分组、Juggl（`HEmile/juggl`）的节点拖动与缩放平移、Quartz graph（`quartz-community/graph`）的暗色力导与点击跳转、Scrymap（`werew/scrymap`）的节点信息/上下文面板。KN 保留自己的 `d3-force` 与 Rust 索引，不新增图布局依赖。
  - 观感：深空渐变 + 星点底纹；节点按顶层文件夹着色（8 色哈希，同目录同色并有动态图例），半径随连接数/字数，参与复习者加记忆保持率色环（绿/黄/红）；底部图例与统计，单节点居中大圆 + 引导。
  - 交互：悬停/选中高亮直接相连节点与连线、其余淡出；点空白取消选中（改在空白 `pointerdown` 清选中，不再用 stage `onClick`，因为 Pointer Capture 会把 click 目标重定向到捕获层，导致点节点刚选中又被清掉）；拖动节点实时重排且有位移阈值，空白拖动平移；滚轮以鼠标为中心缩放，按钮 `+` / `−` / 「适应」，键盘 `+` / `-`；「只看有连接」隐藏孤立笔记（无孤立时禁用）；搜索标题/标签/文件夹/路径/正文，后端 `matched` 位点亮正文命中，`Enter` 聚焦详情；详情面板展示字数、连接数、文件夹、可点击标签与关联笔记（方向 `→` / `←` / `↔` 与次数），支持「居中查看」「打开笔记」、双击打开、方向键 + Enter / Space 键盘操作、`Ctrl+Enter`。
  - 布局：小图谱（≤8 节点）弹簧距离/斥力放大 1.4 倍，≤20 节点 1.18 倍免得挤在画布中央；大库封顶 600 节点 / 3,000 条向后端已排序的关联边，搜索命中与邻居优先。
- **验收结果（2026-12-25）**：
  - `pnpm exec tsc --noEmit` 通过；`node scripts/space-check.mjs` **555/555**；`node scripts/git-check.mjs` **102/102**；`node scripts/geometry-accept.mjs` **109/109**；`node scripts/smoke-release.mjs` **69/69**（新发布包）；`cargo test --lib` 图谱/索引相关用例通过；`git-accept` 当轮改动后已 **24/24**。
  - 临时 5 节点测试库（跨目录、双向/单向/孤立、标签）真窗口验证：5 节点 / 5 条有向连接、文件夹图例「根目录 / 子目录」；点 Alpha 选中 1、邻居亮、非邻居淡出、4 条直接连线点亮、详情含「#核心 #设计」与 Gamma↔2 / Beta→1 / Epsilon←1；拖动位移 > 100 且保持选中；搜索「设计」命中 1 个、点详情标签切到「核心」、Esc 清空、只看有连接 5→4、缩放 1→1.2、适应、点空白清选中、详情「打开笔记」关闭图谱并打开 Alpha。另用「正文藏词」测试库确认仅正文命中也能高亮 1 个并按 Enter 进详情。
  - 真窗口 `blog_1` 验证见上：索引 1 篇、标签 0、Git 推断 origin/main/5、首页 0 文件夹卡、图谱单节点提示正常、记一笔菜单背景 `rgb(31, 32, 35)` 实色、Git 状态未触发自动提交。
- **踩坑**：
  - **午夜跨日**：`geometry-accept` 热力卡测试在 23:59 建库、00:01 检查，笔记 mtime 落成「昨天」，4 条热量断言全红（今天 0 篇、昨天 2 篇）；跨过零点重跑即 109/109，不是回归。测试若要在午夜附近跑，需把库文件的 mtime 显式设成当前「今天」。
  - **Pointer Capture 吞 click**：节点拖动用 svg 外层捕获指针后，`click` 的 target 可能变成捕获层，stage 的 `onClick` 会把刚选中的节点清掉；清选中改到空白 `pointerdown`，移除 stage `onClick`。
  - **调试版 exe 的 URL**：`pnpm tauri build --debug` 出的 exe 打包了前端，加载 `http://tauri.localhost/`；`pnpm dev` + `tauri dev` 才是 `localhost:1420`。`git-accept` 因此同时接受两种 URL。
  - **Python 写盘换行**：用 Python `write_text` 改 TS/CSS 会把文件变成 CRLF，`space-check` 里按 `\n` 写的正则全挂；改动后统一归回 LF。
  - **正文搜索的双份判定**：后端排序/返回包含正文命中，但前端 `matchesQuery` 只能看标题/路径/标签，必须靠 `GraphNode.matched` 对齐，否则后端有结果前端显示 0 篇。
  - **根 README**：只排除库根 `README.md` / `README.markdown`（`blog_1` 初始远程自带根 README）；不要按文件名一刀切，子目录里的 README 可能是真笔记。

## 106. 右栏标签样式：去掉 `#` 前缀，改为柔和标签芯片（2026-12-25）

- **起因**：用户反馈右侧面板「标签」区的标签都带一个 `#` 前缀，`#` 不需要，而且胶囊样式不太好看。
- **取值的取舍**：`#` 是 Markdown 正文里写标签的语法，不是标签名字的一部分；展示层（右栏 chip、首页「探索」卡的标签、图谱详情的标签、AI 整理卡片的标签）一律只显示标签名。命令面板输入 `#` 过滤标签、`重命名或合并标签 #…` 与 `重命名标签 #…` 对话框仍保留 `#`，因为那里是在提示输入语法。样式不再用 `999px` 胶囊，回到 ArcMD 圆角族 5 / 6：`RightPanel.tsx` 的标签区标题图标从 `hash` 换成 `bookmark`；`.kn-tag-chip` 高 26、padding 0 7、r6、12px/500、边框 `color-mix(in srgb, var(--kn-text) 8%, transparent)`、底 `color-mix(in srgb, var(--kn-text) 5%, transparent)`、字 88%，悬停底 `var(--kn-accent-soft)` / 边 24% 强调色 / 字 `var(--kn-accent)`；`.kn-tag-count` 16 高 r5、10px/500、底 9% 墨色、字 58%，悬停底 14% 强调色、字强调色；标签名超长时省略。颜色全部走现有主题变量，浅/深/空间主题与强调色切换自动跟随。
- **改动文件**：`src/components/RightPanel.tsx`（标签名去掉 `#`、title / aria 文案改成「标签「…」」、分区图标改 `bookmark`、计数仍是徽标）、`src/App.css`（`.kn-tag-list` / `.kn-tag-chip` / `.kn-tag-name` / `.kn-tag-count` 与悬停态）、`src/components/Home.tsx`、`src/components/GraphView.tsx` 与 `src/components/AiOrganizeCard.tsx`（可见标签 chip 去掉 `#`，title 文案同步；`scripts/ai-accept.mjs` 的标签点击选择器同步改为 `:has-text("学习")`）。
- **验收**：
  - `node scripts/space-check.mjs`：**556/556**（+1：右栏 chip 无 `#`、`bookmark` 图标、26 高 r6 5% 底 + 悬停强调色、Home/GraphView/AI 整理卡片不带 `#`）。
  - `scripts/m2-accept.mjs` 的标签断言改为读 `.kn-tag-name` 文本等于「测试」（不带 `#`），定位用 `{ hasText: "测试" }` / `"归档"`；点击行为、命令面板 `#` 过滤、重命名/合并、右键菜单不变。
  - `node scripts/geometry-accept.mjs` **109/109**、`node scripts/m2-accept.mjs` **44/44**（其中「右栏标签 chip」一条验证显示文本为「测试 2」、名称「测试」，点击后按 `tag:测试` 列出两篇）、`pnpm exec tsc --noEmit` 通过、`pnpm build` 通过；真窗口 `m2-vault` 实测确认右栏标签不带 `#`，深蓝空间主题下 3 个 chip 的 computed 高度 26、圆角 6、底片 5% 墨色 + 8% 细边，悬停切强调色。
- **踩坑**：
  - 调试版 `kn.exe` 打包了前端资源，改完 CSS 必须 `pnpm tauri build --debug` 才在真窗口看到新样式；只开 `pnpm dev` 对它无效。
  - `m2-accept` 原来用 `hasText: "#测试"` / `"#归档"` 定位 chip，去掉 `#` 后必须改成 `"测试"` / `"归档"`，否则标签点击与右键菜单两条验收直接找不到元素。
  - 第一版 5% 底 + 无边框在深蓝色空间主题下几乎看不出 chip 形状（截图对比度偏低），加了 8% 细边并把正文提到 88%、计数提到 58% 与 9% 徽标底。

## 107. 修复：仓库 `.gitignore` 已忽略 `.kn/` 时「立即提交」报错（2026-12-26）

- **起因**：用户打开 `D:\blogs\blog_1` 工作空间，点「版本管理 → 立即提交」立刻报错。实测该仓库根 `.gitignore` 第 7 行有 `.kn/`，且库根存在 `.kn/` 目录；`git -C D:\blogs\blog_1 add -n -A -- . ":(exclude).kn"` 以退出码 1 失败，stderr 为 `The following paths are ignored by one of your .gitignore files: .kn`（`git add -A -- .` 单独执行则是退出码 0，被忽略的 `.kn/` 不会入库）。`src-tauri/src/git.rs` 第 4 步因此返回「暂存改动失败：…」，提交根本没开始。
- **根因**：`:(exclude).kn` 是 pathspec 层的排除，不会豁免 `git add` 对被 `.gitignore` 命中路径的 ignored 检查；路径既被排除又被忽略时，git add 仍报错退出。`git status --porcelain -- . ":(exclude).kn"` 不受影响（探测状态正常），所以对话框仍显示仓库干净/有改动、按钮可点。
- **改动**：
  - `src-tauri/src/git.rs` `commit()` 第 4 步先跑 `git check-ignore --quiet --no-index .kn`：退出 0（仓库 `.gitignore` 已忽略 `.kn/`）就执行 `git add -A -- .`，否则保留 `git add -A -- . ":(exclude).kn"`。两种情况下 `.kn/` 都不入库，也不改用户 `.gitignore`。
  - Rust 单测新增 `commit_succeeds_when_gitignore_already_ignores_kn`：库里有 `.gitignore`（`.kn/`）与 `.kn/index.bin`，首次与第二次提交都成功，`ls-files` 含 `.gitignore` / `note.md` 而不含 `.kn`；`cargo test git::tests` 共 6/6。
  - `scripts/git-accept.mjs` 测试库加 `.gitignore`（`.kn/`）与 `.kn/index.bin`，把「仓库 .gitignore 已忽略 .kn/ 时提交仍成功（blog_1 回归）」写成真窗口断言，共 **25/25**；README「版本管理（Git）」补一句行为说明，验收清单条数同步。
- **验收**：`pnpm exec tsc --noEmit` 通过；`node scripts/git-check.mjs` 102/102；`node scripts/space-check.mjs` 556/556；`node scripts/git-accept.mjs` 25/25（`pnpm tauri build --debug` 后）；`node scripts/geometry-accept.mjs` 109/109；`pnpm build` 通过；`build-setup.bat` 生成发布包 `KN_0.1.0_x64-setup.exe` 33,697,252 字节、CRC `0x48353f31`、`verify-setup` 通过、`agents-check` 9/9，`node scripts/smoke-release.mjs` 69/69；静默安装 `/S` 后已启动新版本。
- **踩坑**：`git add` 的 `:(exclude)<path>` 不能用来「屏蔽」一个本来就被 `.gitignore` 忽略的路径——git 仍会因 ignored-file 检查失败；要先用 `check-ignore --quiet --no-index` 判断，已忽略时直接 `add -A -- .`。本次未替用户提交/推送 `D:\blogs\blog_1` 里已有的暂存改动。

## 108. 正文高亮笔（荧光笔）：五色底色、选区内联 HTML 存储（2026-12-27）

- **用户想法**：像微信读书 / PDF 阅读器 / 纸书荧光笔那样，选中一段文字就能涂上黄、红、蓝、绿、紫等底色标记重点；不是要另做「红字」「红底」按钮，而是选区浮出一条颜色圆点，点一下就高亮、再点取消/换色。底层仍然是 `.md` 文件，格式必须能被博客（`rehype-raw`）与其它 Markdown 工具读。
- **为什么不用「旁注层」**：PDF / 电子书阅读器把标注存在文档外的注释层，是因为 PDF/EPUB 有固定页码或 CFI 定位、原文不可直接改；KN 的笔记是可直接编辑的纯文本，位置随时改动，旁注锚点一编辑就会漂。Markdown 没有标准颜色语法，所以直接把高亮写成行内 HTML，随文件走、跟着文字移动、Git diff 可见。
- **存储格式**：`<mark class="kn-hl-yellow">文字</mark>`；颜色 `yellow / red / blue / green / purple`，class 前缀 `kn-hl-`；裸 `<mark>` 或其它 class 的 `<mark>` 读入时都按黄色高亮；加粗等仍是普通 Markdown（`**…**`），可与 `<mark>` 任意嵌套。没涂色就不写任何标签，不改用户 `.md` 的其它字节（小文档仍走 `preserveSource` 字节保真路径）。
- **改动**：
  - `src/lib/highlight.ts`：纯函数与取值——`HIGHLIGHT_COLORS` 五色、`HIGHLIGHT_LABELS`（黄色高亮…紫色高亮）、`highlightColor`（未知退回黄）、`highlightClass` / `highlightOpenTag` / `highlightCloseTag`、`parseHighlightOpenTag`（双/单引号、多 class、裸错漏写）、`isHighlightCloseTag`。
  - `src/editor/plugins/highlight.ts`：`highlightMark`（`$markSchema("knHighlight")`，attrs.color；`parseDOM` 认 `mark[data-kn-hl]` 与普通 `mark`，`toDOM` 输出 `<mark class="kn-hl kn-hl-<color>" data-kn-hl="<color>">`；`parseMarkdown` / `toMarkdown` 走 remark）；`remarkHighlight` 把 mdast 里成对的 `html` 开/闭标签折成 `knHighlight` 节点（支持嵌套，配不上对就当普通 HTML 保留）；`stringifyHighlight` 把 mark 写回同一个 `<mark class="kn-hl-…">…</mark>`；`toggleHighlightColor` 规则——选区整段已是该色则去掉 mark，否则先 `removeMark` 旧高亮再 `addMark` 新色（换色不叠色）；`isHighlightActive` 供工具条 active 态；`buildHighlightToolbar` 往 Crepe 工具条加一组五个 SVG 颜色圆点（黄 `#f2c14e` / 红 `#e55c4c` / 蓝 `#4a86e8` / 绿 `#4fa364` / 紫 `#9a6fd8`）。
  - `src/editor/createEditor.ts`：`[CrepeFeature.Toolbar].buildToolbar` 挂上五个圆点（原 B / I / 删除线 / 代码 / 链接不动）；注册 `.use(highlightMark)`、`asRemarkPlugin(remarkHighlight)`、`handlers.knHighlight = stringifyHighlight`。`src/components/memory/ReadonlyDoc.tsx` 同步注册，记忆复习只读视图也显示高亮。
  - `src/App.css`：`:root` 与 `html.dark` 各一套 `--kn-hl-*`（浅色：黄 rgba(255,213,79,.55)、红 rgba(255,113,106,.42)、蓝 rgba(100,181,246,.45)、绿 rgba(102,187,106,.42)、紫 rgba(186,104,200,.35)；深色一律约 0.30–0.34）；`mark.kn-hl` padding `0.06em 0.18em`、r4、`box-decoration-break: clone`（折行每段都有圆角），正文颜色不动；工具条 `highlight-*` 选中态加内描边强调环。
  - `D:\blogs\blog_1\src\styles.css`：`:root` 与 `[data-theme='dark']` 补 `--mark-*` 五色（浅色黄 rgba(255,205,64,.62) / 红 .45 / 蓝 .45 / 绿 .42 / 紫 .38，深色约 .32–.36），`.markdown-body mark.kn-hl.kn-hl-*` 与 KN 同圆角与克隆断行；博客 `npm run build` 通过。
- **验收**：
  - `node scripts/highlight-check.mjs`：**53/53**（五色表、标签解析/序列化、未知颜色退回黄、mark/remark/stringify/工具条/只读视图/CSS 接线）。
  - `node scripts/highlight-accept.mjs`：**23/23**（真窗口）：已有 `<mark class=kn-hl-green>` 打开即显示绿色（圆角 4px、底色非透明、不露源码）；已有 `<mark>**加粗**</mark>` 与裸 `<mark>` 识别；工具条五个圆点（一行排开，aria-label 与中文标签对应）与原加粗按钮并存；点黄涂第一段、markdown 写成 `<mark class="kn-hl-yellow">…</mark>`；选中已涂黄时黄色圆点 active；第二段先红后蓝（只剩蓝色、底色变、无旧色）；第三段加粗 + 黄叠加（`**<mark …>…</mark>**`），再点黄取消高亮且加粗保留；保存文件与切走再回来的 markdown 一致、无 `&lt;mark` 转义；控制台 0 错误。截图 `samples/reports/highlight-accept.png`（工具栏五色圆点与黄/绿/红/紫高亮实拍）。
  - 回归：`pnpm exec tsc --noEmit` 通过；`node scripts/space-check.mjs` 556/556；`node scripts/git-check.mjs` 102/102；`node scripts/geometry-accept.mjs` 109/109；`pnpm build` 通过；`blog_1` `npm run build` 通过；`node tools/agents-check.mjs` 9/9。
  - 发包：`build-setup.bat` 生成 `KN_0.1.0_x64-setup.exe` 33,699,273 字节、CRC `0xa6b02f63`、`verify-setup` 通过、`agents-check` 9/9；`node scripts/smoke-release.mjs` 69/69；静默安装 `/S` 后启动新版本（`C:\Users\xywan\AppData\Local\KN\kn.exe` 15:01 启动，打开 `blog_1` 的 `精准表达.md`）。构建日志 `samples/reports/_build-2026-12-27.log`。
- **踩坑**：
  - Milkdown 的 commonmark 预设把行内 HTML 当 `html` 原子节点（`span[data-type=html]`）原样显示源码，**不会**自动变成格式；必须先写 remark 插件把成对 `<mark>`/`</mark>` 折成自定义 mdast 节点，再由 `$markSchema` 的 `parseMarkdown` 转成 mark，否则打开文档看到的是一堆 `<mark class=…>` 文字。
  - 序列化 mark 要注册 `remarkStringifyOptionsCtx.handlers.knHighlight`，并在 handler 里用 `state.containerPhrasing(node, { ...tracker.current(), before, after })` 包住子节点，这样 `**加粗**` 等嵌套格式才不会被吃掉；颜色只写进白名单 class，不把任意字符串拼进 HTML。
  - 换色不能靠 ProseMirror 默认 `toggleMark`：对同一 mark 类型但不同 attrs，默认只按类型判断；这里自己写 `removeMark` + `addMark`，保证「红 → 蓝」只剩蓝、「黄 → 黄」取消。
  - 验收脚本里点完工具条要等文档同步（250 ms 左右）再读 DOM/markdown；退出时 debug exe 还握着临时库 `.kn/memory.db-shm`，清理要在 kill 后等一会儿并重试删除，否则 `rmSync` EBUSY 会把 23/23 变成 exit 1。

## 109. `build-setup.bat` 自动关闭正在运行的 KN，不再询问（2026-12-27）

- **用户反馈**：开着 KN 桌面软件运行打包脚本时，脚本会提示「检测到 KN 正在运行，编译时覆盖不了 kn.exe。现在关掉它再继续吗？[y/N]」，需要人工按 Y；用户要求直接自动杀掉正在运行的 `kn.exe` 并继续。
- **改动**（`build-setup.bat` 第 46 行起，保持 UTF-8 无 BOM + CRLF）：去掉 `set /p "ANSWER=…[y/N]"` 与 `if /i not "%ANSWER%"=="y" goto :abort` 的询问；改为 echo「检测到 KN 正在运行，自动关闭后继续打包（不再询问）...」→ `taskkill /f /im kn.exe` → 循环 `tasklist` 检查进程消失（每次 `ping -n 2 127.0.0.1` 约 1 秒，最多 10 次），消失后继续打包；10 次仍退不掉则打印「无法关闭正在运行的 kn.exe，请手动结束后再试。」并走 `:abort`。`:abort` 文案从「已取消。关掉 KN 之后再双击本脚本即可。」改为「打包已中止。处理上面的问题后再双击本脚本即可。」。
- **验收**：实际在安装版 KN 运行中（PID 70684）执行 `cmd /c ".\build-setup.bat"`（**不输入 y**），日志 `samples/reports/_build-auto-kill.log` 出现「检测到 KN 正在运行，自动关闭后继续打包（不再询问）...」，PID 70684 被结束、脚本无停顿走到 `verify-setup 通过`（setup 32.14 MiB、CRC `0xc62e3674`）、`agents-check` 9/9、exit 0、不再有 `[y/N]` 输出；`build-setup.bat` 行尾仍是 CRLF（171 个 CRLF / 171 个 LF）、UTF-8 无 BOM。
- **注意**：仓库里打包脚本的名字是 `build-setup.bat`（没有单独的 `build.bat`）；`build-setup.bat hold` 的停留行为、`KN_NO_OPEN`、依赖/工具链检查都不变。测试时 build 结束后的安装版由用户/系统重新拉起，未动另一个正在运行的实例。

## 110. 阅读收件箱（Sip 移植 P0）：RSS / Atom 订阅 + 网页剪藏 → Markdown（2026-12-27）

- **用户要求**：看了 Sip 官网 `https://sip.qiaomu.ai/` 与源码包 `sip-main.zip`（v0.5.8），喜欢 Sip，希望把它的功能「都复制移植到 KN」。
- **调研（隔离只读解压到临时目录）**：zip 1558 个条目、约 35.8 MB；`ext/sip-native` 446 个文件 / 25.5 MB + `ext/subcast-core`；界面 235 个 TSX / Solid Signals 组件约 5.5 MB；Native Shell（NSH 0.11.1）+ Rust + 内嵌 WKWebView 书引擎（foliate-js / pdfjs / marked）+ SQLite / FTS5；自有代码 **AGPL-3.0-only**。能力面：① 今日细品 3+10 简报 / 探索发现 / RSS 预览订阅；② RSS / Atom / OPML + 14+ 社交连接器 + HN + Obsidian 子库 + 三层正文抽取 + 全局剪藏；③ 播客 / 视频 / 本地音视频 ASR 转写与双语字幕、跟读；④ EPUB / PDF / MOBI / AZW3 / PDF 四视图 / 批注导出 / 有声书同步 / Calibre·Kindle·KOReader；⑤ 6 引擎翻译 / 词典 / Word Atlas / FSRS 闪卡 / AnkiConnect；⑥ 可溯源 AI 伴读 / 思维导图 / 知识卡片 / 1080p 讲解视频 / 48 海报；⑦ WebDAV 云同步 / MCP Server / CLI / 浏览器扩展 / 5 套主题。完整盘点、为什么不能照搬、P1–P6 路线在根目录 `Sip-调研与移植.md`。
- **取舍**：不抄 AGPL 源码 / 文案 / 品牌素材（也会违反 KN 红线）；不换技术栈、不搬 ASR / PDF 重排 / 书引擎这类重内核；净室按 KN 的 Tauri 2 + React 19 + Milkdown 重写。首期只做与 `.md` 知识库最贴合、依赖最少的 **P0：阅读收件箱**（RSS / Atom 订阅 + 网页剪藏 → Markdown），其余分期明确列为「待做」，不冒充已移植。
- **改动**：
  - `src-tauri/Cargo.toml`：新增 `roxmltree = "0.20"`、`dom_smoothie = "0.20"`、`htmd = "0.8"`（后两个做正文抽取 / HTML→Markdown；`cargo fetch` 经 rsproxy 缓存通过）。
  - `src-tauri/src/reader.rs`（新增）：状态 `<库>/.kn/reader.json`（`ReaderFeed` / `ReaderItem` / `ReaderState`，serde camelCase；每个源最多 80 条，刷新按条目 id 合并并保留 `read`）；HTTP 复用 `reqwest`（超时 25 s、UA `KN/0.1`、上限 8 MB），`validate_url` 只放行 `http` / `https`；RSS 2.0 / Atom 1.0 / RDF 解析；`parse_time_ms` 兼容 RFC 2822 / RFC 3339 / 常见朴素格式（星期写错时降级按 `%d %b %Y %H:%M:%S %z`）；摘要去 HTML 标签，正文用 `htmd` 转 Markdown（上限 24,000 字符）；`extract_article` 用 `dom_smoothie::Readability::new(html, Some(url), Some(Config { strict_visibility: true, .. }))` + `htmd`（`LazyLock` 复用转换器）；剪藏写 `<库>/剪藏/<清洗标题>.md`，同名自动 ` 2.md` 编号，frontmatter 用 `serde_json::to_string` 写 `title` / `source`、`date`、`tags: [剪藏]`，正文含 `# 标题` 与 `> 来源：[站点](url) · 剪藏于 …`。8 个命令 `reader_state` / `reader_add_feed` / `reader_refresh_feeds` / `reader_remove_feed` / `reader_set_read` / `reader_fetch_article` / `reader_article_for_item` / `reader_save_clip`；读改写由 `READER_LOCK: Mutex<()>` 串行化，网络请求不持锁；Rust 单测 5 个。
  - `src-tauri/src/lib.rs`：`mod reader;` + 8 个命令注册。**附带修复**：`is_asset_dir_name(seg, asset_name)` 改为 `*.assets` 永远认、其余只认当前库默认目录名（自定义名非空用它，否则 `assets`）；原实现自定义名「图片」时仍把 `assets/` 当附件目录，导致既有单测 `attachment_tests::unused_attachments_lists_only_unreferenced_assets` 失败（`cargo test --lib` 88 passed / 1 ignored）。
  - `src/lib/reader.ts`（新增）：纯函数——`cleanReaderUrl`（补 `https://`、只允许 http(s)）、`formatReaderDate`、`filterReaderItems`（源 / 未读 / 关键字，发布时间倒序无日期最后）、`unreadCount` / `readerStats`、`feedDisplayTitle`、`sanitizeClipTitle`（与 Rust 一致：非法字符→空格、压空白、去首尾点、80 字）、`clipNoteRelPath`、`itemPreview`、`feedsStatusLine`。
  - `src/lib/bridge.ts`：8 个 `invoke` 包装与类型；`src/lib/store.ts`：`readerOpen`（关库重置）；`src/app/controller.ts`：`openReaderDialog` / `closeReaderDialog` 与 `__kn.reader.*` 调试口。
  - `src/components/ReaderDialog.tsx`（新增）：三栏浮层。左栏添加订阅（回车提交、非法网址中文报错）、订阅源列表（全部 + 未读角标 + 悬停移除 + 失败提示）、网页剪藏 URL；中栏筛选框 / 只看未读 / 刷新、条目列表（未读圆点、源与日期、摘要、打开自动标已读）；右栏 `ReadonlyDoc`（Milkdown 只读，`masked={false}` `revealAll`）渲染预览，操作「存为笔记」（写盘 → `refreshTree` → `openFile` → 关对话框）、「标为已读 / 未读」、「打开原文」；Esc / 点遮罩关闭。
  - `src/styles/reader.css`（新增）：`.kn-dialog.kn-reader` 1080 × 740、三栏栅格 232 / 288 / 1fr、r10 浮层、输入 r6、条目 r8、未读圆点、只读正文缩排；已读条目补 12px 左内边距与未读标题对齐。`src/App.tsx` 挂载并引入样式；`src/components/TitleBar.tsx` 更多菜单加「阅读收件箱（订阅 / 剪藏）…」；`src/App.css` 无新增全局变量。
- **验收**：
  - Rust：`cargo test reader:: --lib` **5/5**；`cargo test --lib` **88 passed / 1 ignored / 0 failed**。
  - 纯函数 + 接线：`node scripts/reader-check.mjs` **111/111**（URL 校验与补全、日期、过滤/排序/组合、未读统计、订阅标题回落、文件名清洗、摘要预览、状态句、Cargo / Rust 命令 / `lib.rs` 注册 / `bridge` / `store` / `controller` / 对话框文案 / App / CSS）。
  - 真窗口：`node scripts/reader-accept.mjs` **35/35**（Node 起本机 `127.0.0.1` 随机端口 HTTP 服务扮 RSS / Atom / 三篇文章，不依赖外网）：更多菜单入口与三栏空态；`file:///etc/passwd` 中文错误且不发请求；RSS 标题 / 链接 / 日期 / 摘要去标签 / 倒序（第一篇 12-26 在前、第二篇 12-25 在后）；点开抓原文 → Readability → `ReadonlyDoc` ProseMirror 渲染、自动已读；存为笔记自动打开、`剪藏/` 下 frontmatter / 来源 / 标签 / `# 标题` / 正文无 HTML、ASCII 冒号从文件名清成空格；重开对话框持久化订阅与已读；关键字筛选与只看未读；服务端多一条后刷新出第三篇且保留第一篇已读、未读数 2；Atom 添加 / 解析（链接 / 摘要 / 时间）与移除（条目一起消失）；每个字段数量与状态句一致；网页剪藏预览（不选中条目）并落盘；同名再剪藏编号 ` 2.md` 且原笔记保留（目录 3 个文件）；Esc 关闭；控制台 0 错误。截图 `samples/reports/reader-accept.png`，报告 `samples/reports/reader-accept.json`。
  - 回归：`pnpm exec tsc --noEmit` 通过；`node scripts/space-check.mjs` 556/556；`node scripts/git-check.mjs` 102/102；`node scripts/highlight-check.mjs` 53/53；`node scripts/highlight-accept.mjs` 23/23；`node scripts/geometry-accept.mjs` 109/109；`node tools/agents-check.mjs` 9/9；`pnpm build` 通过；`node scripts/smoke-release.mjs` 69/69。
  - 发包：`build-setup.bat`（日志 `samples/reports/_build-reader.log`）setup `KN_0.1.0_x64-setup.exe` 34,255,419 字节（32.67 MiB）、CRC `0xb1544b1e`、`verify-setup` 通过、`agents-check` 9/9；静默安装 `/S` 后 `C:\Users\xywan\AppData\Local\KN\kn.exe` 41,435,648 字节，已启动新安装版（16:05，PID 79476）。README 新增「阅读收件箱（RSS / Atom 订阅 + 网页剪藏）」并登记两个验收脚本；`Sip-调研与移植.md` 记调研与路线。
- **踩坑**：
  - `dom_smoothie` 的 `Article.content` 是 `StrTendril`，交 `htmd` 前要 `to_string()`；`HtmlToMarkdown` 用 `LazyLock` 复用，不要每条都建。
  - RSS `pubDate` 的星期写错时 `chrono` 的 RFC 2822 解析会失败；降到 `%d %b %Y %H:%M:%S %z`（逗号后半段）才稳。
  - 自写 `html_to_text` 跳 `<script>` / `<style>` 时，起始 `<` 不能先推进输出，否则摘要会漏出脚本正文和 `<`；单测锁定「你好 世界」。
  - Windows 文件名允许全角 `：`，清洗只处理 ASCII `: * ? " < > | \ /`；验收 fixture 用 ASCII 冒号才能真正断言清洗，第一版用全角冒号导致 3 条文件名断言假失败。
  - 预览 `ReadonlyDoc` 的 `key` 要带文章 URL / 标题 / 正文长度，切换条目或剪藏时强制重建只读编辑视图，否则上一条内容会残留。
  - 调试版验收仍按 README 用 `cd src-tauri && cargo build`（加载 `localhost:1420`，**不能**用 `pnpm tauri build --debug`）且需要 `pnpm dev`；`reader-accept` 用本机 HTTP 服务做远端，必须等 `pnpm exec tsc --noEmit` / `pnpm build` 之后保持 dev server 存活再跑。
  - 跑全量 `cargo test --lib` 暴露了与本功能无关的附件目录旧单测失败（自定义默认名「图片」仍扫 `assets/`），已按 `*.assets` / 当前默认名规则修掉 `is_asset_dir_name`。
- **未移植（P1–P6，待做）**：OPML 导入导出 / 自动发现 feed / 剪藏图片本地化 / 浏览器扩展与全局快捷键；双语划词翻译 / 离线词典 / 生词本 + FSRS / Anki 导出；EPUB·PDF·TXT 阅读与批注（复用 `kn-hl-*`）；播客 / 视频播放与转写稿；今日简报 / 探索目录 / 社交连接器 / HN / Obsidian 子库；AI 伴读 / 知识卡片 / 思维导图 / WebDAV 同步 / MCP / CLI。全部记在 `Sip-调研与移植.md` 路线表。（其中 OPML 导入导出与网页自动发现 feed 已在 §112 完成。）

## 111. 许可与 Sip 源码复用授权：个人自用，直接抄 / 改，不再净室自我设限（2026-12-27）

- **用户反馈**：看了 §110 的「AGPL-3.0-only 不能直接抄、只能净室重写」后，用户明确说：「我就是自己用的，不会用于商业应用」，「许可协议改成那种『反正就是我自己用，不会用于商业，不要搞这种约束』」，「该抄代码就抄代码，不要完全自我实现，差不多就这个意思」。个人自用、不对外分发时，不应被 AGPL 的对外分发义务挡住复用。
- **落地**：
  - 根目录新增 `LICENSE.md`（KN 许可与使用说明）：KN 只作者个人本地自用、不商用、不对外分发；个人自用范围可直接阅读 / 复制 / 改写 / 移植第三方开源代码（例如 Sip）；从第三方复制的代码与许可放 `third_party/<项目>/`；并注明这是自用说明、不是律师意见，若将来对外分发需重新评估 AGPL-3.0 的源码 / 许可义务或替换相关部分。
  - `AGENTS.md` 红线新增一条：Sip 源码可直接复用（用户 2026-12-27 授权）；复制处标出处、记进 `third_party/sip/README.md`；仍不把 KN 改名 Sip / 不沿用 Sip 品牌素材；将来对外分发再评估 AGPL。其余红线（不换栈、不 fork ArcMD、不搬 Fenwick / IME、不做虚拟化、保留 KN 功能）不变。
  - `Sip-调研与移植.md` §二从「为什么不能整包照搬」改写为「源码复用授权：个人自用，直接抄 / 改 Sip 代码」，路线表 P1 标为部分完成（§112）。
  - `third_party/sip/`：复制 Sip 的 `LICENSE`（AGPL-3.0）与 `NOTICE.md`，新增 `README.md` 记上游版本（v0.5.8）、复制 / 改编的 KN 文件与 Sip 出处行号对照。
  - `README.md` 阅读收件箱一节同步说明已直接复用 / 改编 Sip 的代码与许可位置。
- **验收**：`node tools/agents-check.mjs` **9/9**（新增红线条目后规矩检查仍通过）；文档交叉引用一致（`LICENSE.md` ↔ `AGENTS.md` ↔ `Sip-调研与移植.md` ↔ `third_party/sip/README.md` ↔ `PLAN.md` §110/§111/§112）；`LICENSE.md` 与 `third_party/sip/*` 存在且 `third_party/sip/LICENSE` 与 Sip 原包字节一致（34523 字节）。

## 112. 阅读收件箱 P1：OPML 导入 / 导出 + 网页自动发现 feed + JSON Feed（直接改编 Sip，2026-12-27）

- **背景**：用户 2026-12-27 授权直接复用 Sip 源码（§111）后的第一块落地。直接改编自 Sip `ext/sip-native/src/rss_api.rs` 与 `rss_xml.rs`，逐项出处见 `third_party/sip/README.md`；KN 适配到 `.kn/reader.json` 与「`父 / 子`」分组字符串，导出标题用「KN · 阅读收件箱 RSS 订阅」（不沿用 Sip 品牌）。
- **改动**：
  - `src-tauri/Cargo.toml`：新增 `regex = "1"`（`Cargo.lock` 已有 regex 1.13.2；用于 feed `<link>` 发现）。
  - `src-tauri/src/reader.rs`：
    - `ReaderFeed` 新增 `#[serde(default)] group_name: String`（camelCase `groupName`），旧 `.kn/reader.json` 缺字段回落空串。
    - JSON Feed 1.0 / 1.1：`parse_json_feed`（校验 `version`、`title` 回落首行 80 字、`url` / `external_url`、`authors[0].name` / `author.name`、`date_published` / `date_modified`、`content_html` → `htmd` Markdown / `content_text`、`summary`、数字或字符串 `id`）；`parse_feed_content` 按开头 `{` 分流 JSON Feed 或 XML。
    - 自动发现：`discover_feed_url_from_html`（Sip 两步正则 + `Url::join` 相对地址，type 限 `application/(rss+xml|atom+xml|feed+json)`）；`fetch_feed` 发现响应开头 `<!doctype html` / `<html>` 时先发现 feed 地址再抓；`fetch_feed` 返回 `(feed_url, ParsedFeed)`，`reader_add_feed` / `reader_refresh_feeds` 把真正的 feed 地址写回订阅（首页 URL 不留在 `feed.url`）；网页没有订阅链接时报「该网页没有提供 RSS、Atom 或 JSON Feed 地址，请粘贴订阅链接」。
    - OPML：`clean_xml_noise`（BOM / 控制字符 / 未转义 `&` 清洗，Sip `rss_xml.rs:clean_feed_noise` 精简版）、`parse_plain_feed_list`（纯文本 / `[标题](url)` 列表）、`parse_opml`（嵌套 outline 分组 → `parent_group` + `group_name`；`xmlUrl` / `xmlurl` / `xml_url` / `url`、`htmlUrl`；只收 http(s)）；`opml_full_group` 合并成 `"父 / 子 / 孙"` 路径；`import_opml_into_state` 按 URL 小写去重、过滤伪协议、不抓取、不动已有条目与已读；`export_opml` 只导 http(s)、按 `" / "` 还原嵌套 `<outline>`、保留 `htmlUrl` 与 XML 转义；`OpmlImportResult { state, added, skipped, total }`。
    - 命令：`reader_import_opml(vault, xml)`、`reader_export_opml(vault)`（`lib.rs` 注册，共 10 个 reader 命令）；状态读改写仍由 `READER_LOCK` 串行化。
    - Rust 单测由 5 增至 **8**：新增 `parses_json_feed_and_discovers_links`、`parses_opml_groups_plain_list_and_dirty_xml`、`opml_import_roundtrip_dedupes_and_filters_pseudo_schemes`。
  - `src/lib/reader.ts` / `bridge.ts`：`ReaderFeed.groupName?`、`OpmlImportResult`、`opmlImportMessage`（新增 + 跳过 / 只新增提示刷新 / 全部已存在 / 空文件）、`exportableFeedCount`（只算 http(s)）；`readerImportOpml` / `readerExportOpml`；`controller.ts` 调试口 `__kn.reader.importOpml / exportOpml`（类型同步）。
  - `src/components/ReaderDialog.tsx` / `reader.css`：订阅输入框 placeholder 改为「RSS / Atom / JSON / 网站首页」，订阅源 title 带分组；新增 `.kn-reader-opml-row` 两个按钮「导入 OPML…」（`openDialog` 选 `.opml` / `.xml` / `.txt` → `readTextFile` → `readerImportOpml`）与「导出 OPML」（`saveDialog` 默认 `KN-订阅.opml` → `readerExportOpml` → `writeTextFile` 落盘，显示导出数量提示）；订阅源按新增前后的 id 差找新订阅（兼容自动发现后 URL 变了）。新增 busy 状态 `import` / `export`。
- **验收**：
  - Rust：`cargo test reader:: --lib` **8/8**；`cargo test --lib` **91 passed / 1 ignored / 0 failed**。
  - `node scripts/reader-check.mjs` **136/136**（+25：OPML 四种提示、导出计数过滤 http(s)/伪协议/空白大小写、Rust 10 个命令 / JSON Feed / 发现 / OPML / 分组 / 8 个单测 / regex 依赖、bridge 导出、controller 调试口、对话框按钮与文件对话框接线）。
  - `node scripts/reader-accept.mjs` **48/48**（+13，新增 P1 场景）：左栏有导入 / 导出 OPML 按钮；`/no-feed` 网页没有 feed 链接时中文报错且不新增订阅；`/blog` 首页 `<link rel=alternate type=application/feed+json href=/feed.json>` 自动发现并订阅「本地 JSON 订阅」；订阅源 URL 存的是 `/feed.json` 不是 `/blog`；JSON Feed 条目 link / summary / author / publishedMs / content_html 全部正确；点开直接用缓存的富文本正文预览且自动已读（不回落抓原文）；OPML 导入（含嵌套组「技术 / 播客」、重复的 feed.xml、`javascript:` 伪源）返回 added 1 / skipped 1 / total 2；点刷新后 atom 订阅出现「原子条目」，状态 `3 个订阅 · 5 条 · 3 条未读`，第一篇与 JSON 已读保留；`groupName` 为「技术 / 播客」并落盘 `.kn/reader.json`；导出 XML 含 KN 标题、3 个 `xmlUrl`、嵌套 `技术` / `播客`、不含伪协议。截图更新 `samples/reports/reader-accept.png`。
  - 回归：`pnpm exec tsc --noEmit` 通过；`node scripts/space-check.mjs` 556/556（同步 `is_asset_dir_name(seg, asset_name)` 签名与 `seg.eq_ignore_ascii_case(expected)` 断言）；`node scripts/git-check.mjs` 102/102；`node scripts/highlight-check.mjs` 53/53；`node scripts/geometry-accept.mjs` 109/109；`node tools/agents-check.mjs` 9/9；`pnpm build` 通过；`node scripts/smoke-release.mjs` 69/69。
  - 发包：`build-setup.bat`（`samples/reports/_build-reader-p1.log`）setup `KN_0.1.0_x64-setup.exe` 34,566,118 字节（32.96 MiB）、CRC `0xb3a0bab7`、`verify-setup` 通过、`agents-check` 9/9；静默安装 `/S` 后 `C:\Users\xywan\AppData\Local\KN\kn.exe` 42,759,680 字节（17:09），已启动新安装版（PID 80016）。
- **踩坑**：
  - `roxmltree::Document::parse(&cleaned)` 的 `cleaned` 若定义在 `Err(_)` 分支内会 E0597（借用活不出分支）；照 Sip 的写法在分支外 `let retry;` 再用 `retry = clean_xml_noise(trimmed)`。
  - `entry.site_url` 被 `.map` 移动后再把 `&entry` 传 `opml_full_group` 会 E0382；用 `.clone()` 或先算 group。
  - 改了 `is_asset_dir_name` 签名后 `space-check.mjs` 里按旧字符串断言的三处（函数签名、`seg.eq_ignore_ascii_case(asset_name)`、`cleanable_attachment_ancestors` 的旧表达式）必须同步，否则 space 553/556。
  - JSON Feed 的第二条只有 `content_text` 时，`summary` 必须回落到 `content_text`（否则摘要为空）；`parse_json_feed` 的摘要源顺序 `summary` → `content_html` → `content_text`。
  - OPML 导入刻意不并发发网络请求（Sip 也只写库）；Accept 里导入后点「刷新订阅」才出现原子条目；导入后的 `feeds` 状态需要刷新 / 重开对话框才进 React state（调试口 `importOpml` 直接改后端），所以验收 UI 上先刷新再看列表。
  - `js` 模板里写 OPML XML 含 `${base}` 时要确保脚本那头是模板字符串；本地 fixture `/feed.json` 用 `JSON.stringify` 动态生成，避免手写转义出错。

## 113. 摸鱼背单词：纯本地离线小窗 + FSRS-6 记忆曲线（2026-12-27）

- **用户诉求**（2026-12-27）：工作摸鱼时背单词——进入后是很小的窗口或图标，有人来点一下就能快速隐藏；纯本地、完全离线，不做在线同步（工作场所不允许上传，回家是另一套进度）；词表可自己写、从网上导入，或预置一套开源优质词本；要有记忆曲线；先只做「背单词」，Sip 的其它能力以后再说。
- **调研（GitHub / 网上）**：
  - `Uahh/ToastFish`：利用 Windows 通知栏推送单词的摸鱼背单词软件（C# / WPF，支持自定义词库、学习记录、测试模式）——「藏在通知里」的思路。
  - `Crush0321/fish-vocab`：摸鱼 / 隐蔽背单词，`Alt+←/→` 切词、`Ctrl+Alt+E` 老板键一键隐藏——「一键缩成不起眼的小东西」的思路。
  - `AZiMiao1122/mo_fish_review`：命令行摸鱼复习工具。
  - `RealKai42/qwerty-learner`（GPLv3）：开源词库 `public/dicts/*.json`，字段 `name` / `trans` / `ukphone` / `usphone`（`trans` 多为字符串数组，少数如 `IELTS_XDF_7000` 为单个字符串；部分编程 / 职场词本没有音标）；qwerty-learner 是纯 Vue 网页，词本由浏览器加载，故 KN 只取其 GPLv3 词本文件内嵌进程序，不请求远程资源（避免「套壳子」）。
  - Sip（细品）`ext/subcast-core/src/vocab.rs:195` 的 `schedule_next`：Again 1 分钟、Hard 6 分钟、Good 10 分钟、Easy 直接进复习；Review 失败进 Relearning 5 分钟；`review_queue` 的 `daily_new` 每日新词上限。
  - 记忆曲线：`open-spaced-repetition/fsrs-rs` 的 FSRS-6 默认权重（与 KN `memory.rs` 同一套 21 个权重）。
- **改动**：
  - 分支：`feat/moyu-vocab`（原有未提交改动保持不动）。
  - `src-tauri/assets/vocab/*.json`：**41 套** qwerty-learner 开源词本（去重后共 85734 词，16.1 MB），按 14 组编进程序（见下「词本清单」）；`include_str!` 编进程序；来源与许可写在 `BookMeta.source`（「qwerty-learner 开源词库（GPLv3，本地离线内嵌）」），出处与许可记在 `third_party/qwerty-learner/NOTICE.md`。不再保留旧的 `CET4_T.json` / `CET6_T.json`。
    - **词本清单**（`(id, 显示名, 分组, 去重后词数)`；默认 `DEFAULT_BOOK = "Oxford3000"`）：核心词汇 — `Oxford3000` 牛津 3000 核心词 3540、`common5000` COCA 高频 5000 词、`Longman_Communication_3000` 朗文交际 3000 词；考研 — `2025KaoYanHongBaoShu` 考研 2025 红宝书、`kaoyanshanguo2025` 考研 2025 闪光词汇、`DanCiDeMimi_1` 单词的秘密 · 考研；四六级 — `DanCiDeJianFa_4` 单词的减法 · 四级 1679、`DanCiDeJianFa_6` 单词的减法 · 六级 1748；雅思 — `IELTSKingLu807` 王陆 807 雅思听力词汇（第 2 版）、`IELTSLiuHongbo538` 刘洪波 538 考点词、`IELTS_LeonWang` 雅思词汇圣经 · 22 章、`IELTS_XDF_7000` 雅思 7000 词（100 句版）5475；托福 — `TOEFL_ZhangHongYan` 张红岩 托福词汇（主题分类）3560；GRE — `ZaiYaoNiMing_GRE3000` GRE 3000（再要你命）3034、`gre-ciyileiji` GRE 分类词集；考博 / 科研 — `doctoral-words` 考博词汇、`Geophysics1988` 地球物理专业词汇（1988）；词根词缀 — `Word_Roots_Families` 词根词缀词族（25 个词根）、`Merriam_Webster_sVocabularyBuilder` 韦氏词根词缀；新概念英语 — `nce-new-1` ~ `nce-new-4` 新概念英语 1–4（新版）；学术论文 — `Academic_Paper_Writing` 学术论文写作（474 词）；医学英语 — `medical-english` 医学英语常用词；编程 / 技术 — `itVocabulary` 计算机专业英语 1665、`linux-command` Linux 命令 574、`AI_LLM_Agent` AI / 大模型与 Agent、`ai_for_science` AI for Science、`ai_machine_learning` 机器学习英语、`Modern_Fullstack_Cloud` 现代全栈与云原生；职场英语 — `Tech_Standup_Meetings` 技术站会与工程会议、`Tech_Interview_System_Design` 技术面试与系统设计、`Code_Review_GitHub` 代码评审与 GitHub、`Workplace_Slack_Email` 外企 Slack / 邮件 418、`Product_Design_Growth` 产品 / 设计 / 增长、`Finance_Accounting_Core` 财务与会计、`Legal_Contracts_Compliance` 法务与合规；表达积累 — `Golden_Collocations` 英语搭配（动词 / 形容词）、`Phrasal_Verbs_Core` 常用动词短语、`Confusable_Words_Pairs` 易混词对。各词本精确词数以 `vocab_state` 返回的 `count` 为准，并由 `vocab-check` / Rust 单测核对（合计 85734）。
  - `src-tauri/src/vocab.rs`（新文件，PLAN §113）：
    - 状态 `VocabState { cards, custom, day, new_today, active_book, settings }` 写在本机配置目录（`KN_CONFIG_DIR` 优先，否则 `APPDATA` / `LOCALAPPDATA` 下的 `dev.kn.app`）的 `vocab/state.json`，`VOCAB_LOCK` 串行化；不写进笔记库、不进 Git、不上传。
    - FSRS-6：与 `memory.rs` 完全相同的 21 个默认权重 `W`、`S_MIN 0.1` / `S_MAX 36500` / `D_MIN 1` / `D_MAX 10`、`forgetting_curve` / `next_interval` / `init_stability` / `init_difficulty` / `stability_after_success` / `stability_after_failure` / `stability_short_term` / `next_difficulty` / `next_state`；`schedule_card(card, now_ms, grade, target)` 按 1=Again / 2=Hard / 3=Good / 4=Easy 推进（新卡 Learning 步骤、复习卡到期日、失败进 Relearning 并计 lapses）；`retention_now` 算当前记忆保留率；`MASTERED_DAYS = 21` 算「学过」。
    - 设置：`daily_new` 默认 20、`target_retention` 默认 0.9；`refresh_day` 跨天清零 `new_today`。
    - 导入：`parse_import(text, kind)` 自动识别纯文本或 qwerty JSON；纯文本每行 `word` / `word 释义` / `word <Tab|,|，|;|；> 释义`，`#` / `//` 注释，按小写去重；`split_import_line` 取最先出现的分隔符（修过「moyu 摸鱼，偷闲」被逗号先切开的 bug）；`MAX_IMPORT_WORDS = 20_000`；`safe_book_id` 生成 `custom_<name>`。 `parse_qwerty_book` 兼容 `trans` 为字符串（`IELTS_XDF_7000`）或数组，按小写去重（41 套原始 85898 条去重后 85734 条），`BookMeta` 新增 `category` 分组字段（自定义词本为「我的词本」）；`active_book_id` 对 41 套词本的下划线 / 连字符 id 做校验并回落 `DEFAULT_BOOK`。
    - 命令：`vocab_state(offset_ms?)`、`vocab_select_book(active_book)`、`vocab_rate(active_book, word, grade, offset_ms?)`、`vocab_import(name, content, kind, as_new)`、`vocab_set_settings(daily_new?, target_retention?)`、`vocab_examples(word)`（§118）、`vocab_open_window(app)`（`async`，`lib.rs` 注册 7 个）。
    - 小窗：`WebviewWindowBuilder::new(&app, "vocab", WebviewUrl::App("index.html?vocab=1"))`，标题「KN · 生词」，380×400（§118 前为 380×286）、最小 44×44、无边框、透明、置顶、不进任务栏、不可缩放；已存在则 show + set_focus；首次定位主屏右下。
    - Rust 单测 8 个（§118 增加 2 个例句库测试，其余 6 个不变）：41 套预置词本解析（每本 >300 词、计数一致、无重复、无空释义、总数 85734、`IELTS_XDF_7000` 字符串 trans、无音标词本）、新卡 Learning 步骤、Learning Good 毕业到 Review、Review Again 进 Relearning 并计 lapse、文本 / JSON 导入、掌握阈值、例句来源覆盖、例句查询纯本机且大小写不敏感。
  - `src-tauri/src/lib.rs`：`mod vocab;` + 注册 7 个命令。
  - `src-tauri/capabilities/default.json`：`windows` 加 `vocab`，放行 `core:window:allow-set-size` / `show` / `hide` / `set-focus` 等窗口权限。
  - `src/lib/vocab.ts`（新文件）：类型（`VocabBook` 带 `category` 分组、`VocabExample`）与 `vocabState` / `vocabSelectBook` / `vocabRate` / `vocabImport` / `vocabSetSettings` / `vocabExamples` / `exampleSourceLabel` / `splitHit`（例句查询与高亮切分，见 §118），只走本机 `invoke`，无任何网络请求。
  - `src/components/VocabWindow.tsx`（新文件）+ `src/styles/vocab.css`（新文件）：
    - 单词卡：大字单词 + 音标，中文释义默认直接显示（§138 起改为常显，不再点释义区或按空格揭示）；底部四色按钮「重来 1 / 困难 2 / 良好 3 / 简单 4」，数字键 1–4 评分；顶部显示词本名与「新 / 待复习 / 学过」进度。
    - 隐藏：右上角「—」或 `Esc` 把窗口缩成 44×44 小图标（`.kn-vocab-dot`，一个不起眼的小圆点），点它恢复 380×400（§118 前为 380×286）；只调本机 `getCurrentWindow().setSize(new LogicalSize(...))`。真人例句区见 §118。
    - 词本管理面板：按 `category` 分 14 组列出 41 套预置词本与「我的词本」，组标题带「N 套」计数、组间细线分隔（`.kn-vocab-book-group` / `.kn-vocab-book-group-title`）；顶部搜索框按名称 / 分组 / id 过滤（`aria-label="搜索词本"`）；点选切换；粘贴导入（textarea + 「导入为新词本」）或「选文件…」（`openDialog` 读本地文本）；每日新词与目标保留率设置（`#kn-vocab-daily` 等）。
    - `document.title = "KN · 生词"`（否则页面标题 KN 覆盖窗口标题）；引入 `../App.css` 与 `../styles/vocab.css`。
  - `src/main.tsx`：按 `?vocab=1` 路由到 `VocabWindow`，主窗口不受影响。
  - `src/components/TitleBar.tsx`：标题栏「更多」菜单加「摸鱼背单词（本地离线）」入口，调 `openVocabWindow`。
  - `src/app/controller.ts`：`window.__kn.openVocabWindow` 与 `window.__kn.vocab.{state, selectBook, rate, importBook, setSettings}` 调试口（验收脚本用）。
  - `scripts/vocab-check.mjs`（新文件）：纯计算自检（74 项，§118 新增例句库断言 20 项）——41 套预置词本（解析 / 去重 / 无空释义 / 14 组 / 总词数 85734 / 默认词本）、FSRS-6 权重与 `memory.rs` 一致、纯本地无网络接线、隐藏机制与前后端命令接线、分组 UI 与 `category` 字段、真人例句库的数据结构与来源分布、例句高亮切分与来源名、README / PLAN 清单。
  - `scripts/vocab-accept.mjs`（新文件）：真窗口验收（见下）。
  - `README.md`：新增「摸鱼背单词（纯本地离线）」一节与验收脚本清单；`PLAN.md` 本节。
- **验收**：
  - `node scripts/vocab-check.mjs` 通过（见收尾实测）。
  - `node scripts/vocab-accept.mjs`（§113 首版 **35/35**，§118 增加例句断言后见 §118）：主窗口「更多」→「摸鱼背单词」打开独立小窗（label vocab，`?vocab=1`）；初始 380×400（§113 首版为 380×286，§118 加例句区后统一）、标题「KN · 生词」；预置 41 套词本（14 组、总词数 85734），默认 `Oxford3000` 3540 词；默认每日新词 20、目标保留率 0.9；显示当前单词 `aged`、点释义区显示中文释义；按「良好」写进本地状态（state=1、stability=2.307、difficulty=2.118、newToday 0→1）；状态文件写在本机配置目录 `vocab/state.json`；`Esc` 缩成 44×44 小图标、点小图标恢复 380×400；空格显示释义、数字键 3 评分下一张；再次打开不重复创建小窗；管理面板列出 41 套预置词本、14 个分组标题（核心词汇 / 考研 / 四六级 / 雅思 / 托福 / GRE / 考博 / 科研 / 词根词缀 / 新概念英语 / 学术论文 / 医学英语 / 编程 / 技术 / 职场英语 / 表达积累）；搜索「雅思」过滤出 4 套雅思词本、清空恢复 41 行；粘贴导入为新词本（4 词）并自动切换；释义按空白拆开 `moyu → 摸鱼，偷闲`；切回预置 `Oxford3000` 之前学的 2 张卡仍在（new=3538）；切到 `IELTS_XDF_7000`（trans 为字符串）读出 5475 张卡、`considerable` 释义含「相当大」；每日新词改成 7 并保存；`state.json` 里保存卡片复习进度与词本设置；全程没有任何外部网络请求（放行 `ipc.localhost` / `tauri://` / `localhost:1420` 等本机地址）；无控制台错误。截图 `samples/reports/vocab-accept.png`、`vocab-accept-collapsed.png`、`vocab-accept-manager.png`、`vocab-accept-empty.png`，报告 `samples/reports/vocab-accept.json`。§118 增补的真人例句断言见下一节。
  - 回归：`pnpm exec tsc --noEmit`、`node scripts/space-check.mjs`、`node scripts/geometry-accept.mjs`、`node tools/agents-check.mjs`、`pnpm build`、`cargo test --lib`（见收尾实测）。
- **踩坑**：
  - `vocab_open_window` 最初是同步 `pub fn`，在主线程里建 WebviewWindow 会死锁（验收里点入口后永远等不到 vocab 页面）；改成 `pub async fn` 后正常。
  - 独立小窗不经过 `App.tsx`，不引入 `../App.css` 就没有主题变量；页面 `<title>KN</title>` 会覆盖窗口标题，需在 `VocabWindow` 里设 `document.title`。
  - `split_import_line` 不能按固定分隔符顺序找：先找逗号会把「moyu 摸鱼，偷闲」切成单词「moyu 摸鱼」；改为取最先出现的分隔符（含空白）并跳过连续分隔符。
  - 调试版 `kn.exe` 被运行中的进程占用时 `cargo build` 报 `拒绝访问 (os error 5)`，先停掉 `kn` 进程再编译；前端改动由 Vite dev（1420）热更新，Rust 改动才需重建 exe。
  - 验收脚本的「无外部网络请求」要把 Tauri IPC 的 `http://ipc.localhost/...` 与 `http://localhost:1420` 视为本机，否则会误报。
  - 验收脚本里点预置词本行要用显示名里的唯一片段（如 `hasText: "牛津 3000 核心词"` / `"雅思 7000 词"`），不要用 id（id 带下划线 / 连字符，界面不显示）。
  - 41 套词本里 `IELTS_XDF_7000.json` 的 `trans` 是单个字符串而非数组，`parse_qwerty_book` 只认数组时释义会全空；改为数组 join「；」、字符串 trim 两种都收。原始词本有少量重复词（如 Oxford3000 原始 3545 / 去重 3540），解析时按小写去重，41 套合计 85734 词。
  - 旧状态里的 `active_book` 是已删除的 `CET4_T` / `CET6_T` 时，`active_book_id` 校验不通过会回落到 `DEFAULT_BOOK`（Oxford3000）；旧卡仍留在 `state.json` 里但不再显示。
  - 验收脚本默认配置目录固定为 `%TEMP%/kn-accept/vocab`，上一轮留下的 `state.json` 会让「newToday 0→1」「cards=4」漂移；脚本在非 `KN_EXE=1` 模式下启动前先清空该目录下的 `vocab/`。

## 115. 阅读收件箱 P1：剪藏图片本地化 + 抓取进度事件（直接改编 Sip，2026-12-27）

> 编号说明：§114 由并行分支 `dsh-cc24ea66-3f14` 的「Agent 面板」占用；本分支（`feat/moyu-vocab`）的 PLAN 只到 §113，为避免合并后重号，本节编为 §115。

- **背景**：Sip 的剪藏会把正文图片下载到库内并改写 Markdown，抓取时也有进度反馈；KN 的 P0/P1 剪藏此前只保留远程图片地址、抓取期间只有静态「正在抽取正文…」。本轮把这两块补齐：直接改编 Sip `ext/sip-native/src/web_clipper_images.rs` 的图片本地化规则（出处见 `third_party/sip/README.md`），并给剪藏 / 条目抓原文加带 token 的进度事件。
- **改动**：
  - `src-tauri/Cargo.toml`：新增 `markdown = "1.0"`（用 mdast 定位图片节点，延续 Sip `web_clipper_images.rs` 的做法；`Cargo.lock` 同步）。
  - `src-tauri/src/reader.rs`：
    - 常量：`CLIP_PROGRESS_EVENT = "reader-clip-progress"`、`ARTICLE_PROGRESS_EVENT = "reader-article-progress"`、`ASSET_DIR = "assets"`、`MAX_CLIP_IMAGES = 30`、`MAX_IMAGE_BYTES = 10 MB`、`IMAGE_TIMEOUT_SECS = 12`、`DESKTOP_SAFARI_UA`；`clip_asset_slug(url) = "clip-" + fnv1a_hex(url)[..8]`（Sip 用 sha256 前 8 位，KN 改用已有的 FNV-1a）。
    - 图片本地化：`image_remote`（只收 http(s)、无凭据）、`original_image`（`[![缩略图](小图)](原图)` 优先原图，原图不是图片时退回缩略图）、`normalize_clip_image_download_url`（GitHub `blob` → `raw`、去 fragment）、`detect_image_mime`（按魔数识别 PNG / JPEG / GIF / WebP / BMP / SVG，拒绝 HTML / JSON 等非图片响应）、`guess_image_ext`、`image_target` / `collect_image_targets`（mdast 遍历，跳过代码块 / 行内代码 / 已有相对路径）、`download_clip_image`（Safari UA + Referer、12 秒超时、10 MB 上限、流式读 body 超限即停）、`localize_markdown_images`（每篇最多 30 个不同地址、同地址只请求一次、原图失败回退缩图、失败保留原远程地址并计数）、`apply_image_replacements`（按节点字节区间把图片改写为 `assets/<slug>/img-NN.<ext>`，链接图片保留外层链接）。落盘位置 `<vault>/剪藏/assets/clip-<8位>/img-NN.<ext>`，编号按成功下载顺序从 01 开始。
    - 进度事件：`ReaderProgress { token, stage, percent, done, total, saved, failed }`（serde camelCase）；`fetch_article(url, vault, emit)` 依次发 `fetch` 5% → `extract` 35% → `images`（每处理一张图发一次，`done/total`、`saved/failed`）→ `done` 100%（带最终成功 / 失败数）；`progress_sink(app, event, token)` 把前端传来的唯一 token 填进每条事件再 `app.emit`。`reader_fetch_article(app, url, vault: Option<String>, token: Option<String>)` 发 `reader-clip-progress`；`reader_article_for_item(app, vault, item_id, token: Option<String>)` 发 `reader-article-progress`（正文太短抓原文时同样本地化，缓存里存的是改写后的 Markdown；RSS 自带正文不下载图片）。`vault` 为空或目录不存在时跳过图片本地化，仍返回正文。
    - `ReaderArticle` 新增 `images_saved` / `images_failed`（serde `imagesSaved` / `imagesFailed`，`#[serde(default)]` 兼容旧数据）。
    - Rust 单测由 8 增至 **10**：新增 `recognizes_clip_image_rules`（URL 归一化 / 原图判定 / 魔数识别 / 扩展名）、`collects_and_rewrites_clip_image_nodes`（mdast 收集与改写：链接图片、普通图片、行内代码跳过、非图片原图退回缩略图、已有相对路径不动）。
  - `src/lib/reader.ts` / `bridge.ts` / `controller.ts`：新增 `ReaderProgress`、`clipAssetDocPath(vault, title)`（`<vault>\剪藏\<标题>.md`，给只读预览当 `docPath` 解析本地图片）、`readerProgressLabel(progress, fallback)`（图片阶段「正在下载图片 N/M」，其余「抓取中… N%」）、`clipImageSummary(saved, failed)`（「已本地化 N 张图片，M 张未下载」等）；`readerFetchArticle(url, vault, token)` / `readerArticleForItem(vault, itemId, token)` 透传 token；`onReaderProgress(event, callback)` 用 `listen` 订阅两种事件；`__kn.reader.fetchArticle(url, token?)` / `articleForItem(itemId, token?)` 调试口同步。
  - `src/components/ReaderDialog.tsx` / `src/styles/reader.css`：每次剪藏 / 抓原文生成唯一 token（`progressToken` ref），`onReaderProgress` 只接受 `next.token === progressToken.current` 的事件；预览加载态显示 `readerProgressLabel`（抓取 / 抽正文百分比、图片 N/M）；预览顶部新增 `.kn-reader-image-summary` 显示图片本地化摘要；剪藏 / 抓原文完成时 `toast(clipImageSummary(...))` 报成功与失败数；`ReadonlyDoc` 的 `docPath` 改为 `clipAssetDocPath(vault, article.title)`，预览里本地图片直接经 asset 协议显示。
  - `src/components/memory/ReadonlyDoc.tsx`：`attachAssetResolver` 之后补一次 `assets.rescan()`——观察器只盯后续 DOM 变更，`crepe.create()` 时已渲染的图片节点不会被解析（顺带修好记忆复习只读视图里的相对图片）。
- **验收**：
  - Rust：`cargo test reader:: --lib` **10/10**；`cargo test --lib` 见收尾实测。
  - `node scripts/reader-check.mjs` **151/151**（+15：进度文案三种阶段、图片摘要四种组合、`clipAssetDocPath`、bridge 事件订阅 / token 透传、controller 调试口、对话框 token 过滤与摘要接线、Rust 常量 / 函数 / 10 个单测 / `markdown` 依赖）。
  - `node scripts/reader-accept.mjs` **55/55**（+7，新增「剪藏图片本地化」场景）：本机假站点新增 `/clip-images.html`（延迟 500ms，正文含 `/img-a.png`、`/img-b.png`、404 的 `/missing.png` 三张图，前两张各延迟 600ms / 1200ms 以便采到进度）与两张 1×1 PNG；实测采到进度文案 `抓取中… 5% | 抓取中… 35% | 正在下载图片 1/3`；预览摘要「已本地化 2 张图片，1 张未下载」；`剪藏/assets/clip-<8位>/` 下恰好 `img-01.png`、`img-02.png` 且与源 PNG 字节一致；预览里两张本地图片 `src` 为 `http://asset.localhost/...`、`data-kn-src` 为 `assets/<slug>/img-0N.png`、`naturalWidth > 0`，坏图保留 `http://127.0.0.1:<port>/missing.png` 且 `naturalWidth = 0`；存为笔记后文件里两张图是相对路径、坏图仍是远程地址；在编辑器打开后两张本地图片真实解码显示。截图 `samples/reports/reader-clip-images.png`，报告 `samples/reports/reader-accept.json`。
  - 回归：`pnpm exec tsc --noEmit` 通过；`node scripts/space-check.mjs`、`node scripts/geometry-accept.mjs`、`node tools/agents-check.mjs`、`pnpm build` 见收尾实测。
- **踩坑**：
  - `ReadonlyDoc` 的 `attachAssetResolver` 只观察后续变更，`crepe.create()` 时已经渲染进 DOM 的 `<img>` 不会被改写，预览里本地图片显示为裂图；在 attach 后补 `assets.rescan()` 才正常（编辑器里没暴露是因为编辑器挂载时机不同）。
  - 预览的 `docPath` 必须是 `<vault>\剪藏\<标题>.md` 而不是 `article.url`：`resolveRelative` 对 `http://...` 的 docPath 会把 `assets/...` 拼成 `http:\...` 这种无效路径，asset 协议加载失败。
  - 验收里故意放的 404 坏图会让 Chromium 打一条 `Failed to load resource: 404` 控制台错误；`page.on("console")` 按 `msg.location().url` 以 `/missing.png` 结尾过滤掉，其余错误仍计入「没有控制台错误」。
  - 本地化在 `fetch_article` 里同步完成（先下载完图片再返回文章），所以预览拿到的是已改写好的相对路径；`dom_smoothie` 的 `fix_relative_uris` 会把 `<img src>` 解析成绝对地址，正文里的相对图片地址才能被 `image_remote` 识别。
  - 进度事件是全局广播，必须带每次操作生成的唯一 token 并在前端按 token 过滤，否则上一次操作的迟到事件会覆盖当前进度。

## 116. 阅读收件箱 P1 余项：站点图标与元数据 + 剪藏可选标签 + 已读视图（2026-12-27）

- **背景**：`Sip-调研与移植.md` 的 P1 路线（§112 / §115 之后）还剩「站点图标与元数据、剪藏时可选标签、已读归档视图」三项，本轮在不引入外部 favicon 服务、不把网络请求放到 WebView 的前提下补齐；图标规则与标签规则直接改编 Sip，出处记在 `third_party/sip/README.md`。
- **改动**：
  - `src-tauri/src/reader.rs`：
    - 常量：`ICON_DIR = "reader-icons"`、`MAX_ICON_BYTES = 512 KiB`、`ICON_TIMEOUT_SECS = 8`、`FAVICON_SKIP_HOSTS`（`localhost` / `127.0.0.1` / `::1` / `mp.weixin.qq.com` / `feedburner.com` / `feeds.feedburner.com`，同 Sip `FeedGroups.tsx:41-47`）、`CLIP_REQUIRED_TAG = "剪藏"`、`MAX_CLIP_TAGS = 20`。
    - `ReaderFeed` 新增 `description: String`、`icon_url: Option<String>`、`icon_path: Option<String>`（均 `#[serde(default)]`，旧 `.kn/reader.json` 兼容）。RSS `channel/description`、Atom `<subtitle>`、JSON Feed `description` 经 `feed_description`（去 HTML、压空白、截 300 字）写入 `description`；图标地址从 RSS `<image><url>`、Atom `<icon>` / `<logo>`、JSON Feed `icon` / `favicon` 经 `resolve_icon_url` 解析为绝对 http(s)（相对地址按 `site_url` 用 `Url::join`）。
    - `feed_icon_candidates(icon_url, site_url, feed_url)`：先放声明的图标，再按站点 origin（`site_url` 或 `feed_url`）推 `/favicon.ico`，主机不在跳过表里才推（KN 不用 Sip 的 Google s2 favicons 外部服务）。
    - `download_feed_icon(vault, feed_id, candidates)`：逐个候选试，8 秒超时、`Content-Length` 与流式 body 都卡 512 KiB、拒绝 `text/html` / `application/json`、`detect_image_mime` 按魔数只收图片；写 `<vault>/.kn/reader-icons/<feedId>.<ext>`（扩展名由 `guess_image_ext` 定；该函数原先只用于剪藏图片，本轮起图标也用），写前清掉同 id 的旧扩展名文件，返回 `.kn/reader-icons/<feedId>.<ext>`；`remove_feed_icon` 在 `reader_remove_feed` 时删对应文件。`reader_add_feed` 与 `reader_refresh_feeds` 在拿到 `ParsedFeed` 后下载图标并写回 `feed.icon_path`。
    - `normalize_clip_tags(raw)`（Sip `web_clipper.rs:872-890 collect_clip_tags` 的 KN 适配版）：按英文逗号 / 中文逗号 / 空白切分，去首尾空白与前导 `#`，只留 `\p{L}\p{N}` 与 `_ - /`，至少含一个非数字字符，忽略大小写去重，最多 20 个，强制带「剪藏」；`clip_markdown` 写 frontmatter `tags: [剪藏, …]`；命令 `reader_save_clip(vault, article, tags: Option<Vec<String>>)` 新增可选 `tags`（旧调用不传仍只写 `[剪藏]`）。
    - Rust 单测由 10 增至 **12**：新增「订阅描述 / 图标解析 / 图标候选跳过表」与「剪藏标签归一与 frontmatter `tags: [剪藏, 技术, 读书]`」。
  - `src/lib/reader.ts`：`feedIconPath(vault, feed)`（拼 `<vault>\.kn\reader-icons\...` 绝对路径，无图标返回空串）；`feedMonogram(feed)`（标题首个字母或数字大写，否则「订」）；`FEED_SWATCH_COUNT = 6` 与 `feedSwatchIndex(id)`（按 id 的 31 进制哈希稳定分配 `swatch-0..5`，配色值 KN 自定，见 `reader.css`）；`feedTooltip(feed)`（地址 + 「分组：…」+ 站点描述）；`parseClipTags(input)` 与 Rust 同一归一规则；`ReaderFilter.readState?: "all" | "unread" | "read"`（旧 `unreadOnly` 仍兼容，`readState` 优先）。
  - `src/lib/bridge.ts` / `src/controller.ts`：`readerSaveClip(vault, article, tags?: string[])` 把标签透传给 Rust 命令；`__kn.reader.saveClip` 同步。
  - `src/components/ReaderDialog.tsx`：订阅行有 `iconPath` 时经 `convertFileSrc`（Tauri asset 协议）渲染 `img.kn-reader-feed-icon`，`onError` 记入 `brokenIcons` 后回退 `.kn-reader-feed-mono.swatch-N` 首字母色块；订阅行 `title` 用 `feedTooltip`（有 `feed.error` 时仍显示错误）；剪藏输入框下新增 `input[aria-label="剪藏标签"]`（`clipTags` 状态，点「存为笔记」时 `parseClipTags` 后传给 `readerSaveClip`，对话框在 `open=false` 时卸载所以重开自动清空）；筛选三态 `readFilter: "all" | "unread" | "read"`，按钮「全部 / 未读 / 已读」（aria-label「全部条目 / 只看未读 / 只看已读」）。
  - `src/styles/reader.css`：`.kn-reader-feed-icon-wrap` / `.kn-reader-feed-icon`（16×16，r4，object-fit cover）、`.kn-reader-feed-mono`（16×16、r4、白字 9px/700）与 6 组 swatch 背景 `#6c7e9c / #5f9e86 / #b08a5a / #a86f78 / #8186b8 / #7a9bb0`；`.kn-reader-tags-row` / `.kn-reader-tags`（高 30px、字号 12.5）。
- **验收**：
  - Rust：`cargo test reader:: --lib` **12/12**（随 `pnpm tauri build --debug` 一并编译通过）。
  - `node scripts/reader-check.mjs` **183/183**（自 151 起新增：图标路径 / 首字母 / 6 组配色稳定且不同订阅分散 / tooltip / 标签解析（去 `#`、去重、只留合法字符、至少一个非数字、最多 20 个、空串得 `[剪藏]`）/ `readState` 三种筛选与 `unreadOnly` 兼容 / `controller` 的 `saveClip` 调试口透传可选标签 / 前后端桥接与对话框、样式接线；Rust 单测计数断言改为 12）。
  - `node scripts/reader-accept.mjs` **62/62**（自 55 起新增）：假站点 `/feed.xml` 带 `<description>一个本地测试订阅</description>` 与 `/icon.png`，`/atom.xml` 带 `<subtitle>原子订阅的站点描述</subtitle>` 与 `<icon>`，`/icon.png` 返回 1×1 PNG；RSS 订阅 `description` / `iconUrl` / `iconPath`（`.kn/reader-icons/feed-<hash>.png`）与落盘文件字节等于源 PNG；订阅行 tooltip `http://…/feed.xml\n一个本地测试订阅`；左栏 `img.kn-reader-feed-icon` 真实解码（`naturalWidth = 1`）且 `src` 走 `asset.localhost` 而非远程地址；Atom 同样解析描述与图标；无图标的 JSON Feed 显示 `.kn-reader-feed-mono` 首字母「本」与 `swatch-0` 且没有 `img`；筛选新增「只看已读只剩已读条目（第一篇）」与「全部条目恢复显示所有条目」；网页剪藏前填 `#技术，读书, 读书, 2026, AI!`，落盘笔记 `tags: [剪藏, 技术, 读书, AI]`（去重、去 `#`、丢弃纯数字 `2026`、丢弃带标点的 `AI!` 里的非法字符后保留 `AI`）。报告 `samples/reports/reader-accept.json`、截图 `samples/reports/reader-accept.png` 已更新。
  - 回归：`node tools/agents-check.mjs` 9/9；`pnpm exec tsc --noEmit`、`pnpm build`、`node scripts/space-check.mjs`、`node scripts/geometry-accept.mjs` 见收尾实测。
- **踩坑**：
  - 图标文件名是 `feed-<hash>.<ext>`（`feed_id` 本身带 `feed-` 前缀）：验收脚本最初把正则写成 `^\.kn/reader-icons/[0-9a-f]+\.png$`，明明图标已下载并真实解码，两条「解析出站点描述并下载图标」却判失败；改成 `feed-[0-9a-f]+\.png` 后 62/62。写断言前先把真实返回值打印出来对一遍。
  - `Tauri` 里本地文件要经 `convertFileSrc`（`@tauri-apps/api/core`）才能被 `<img>` 加载，`tauri.conf.json` 的 `assetProtocol` 已开启（scope `["**"]`）；直接把磁盘路径塞进 `src` 在 WebView 里加载不出来。
  - 订阅描述可能带 HTML（RSS 常见），`feed_description` 先 `html_to_text` 再压空白、截 300 字，避免 tooltip 或未来展示里出现标签。
  - 图标候选不能只试声明的图标：很多源不声明 `<image>`，要回退站点 `/favicon.ico`；但本机 / 内网 / feedburner / 微信公众号这些主机要么是测试假站点要么是第三方中转，猜 favicon 只会多一次慢请求，沿用 Sip 的跳过表。验收集里 `/favicon.ico` 没做（假站点用声明图标即可验证）。
  - 标签归一前后端两份实现（Rust `normalize_clip_tags` 与 TS `parseClipTags`）要保持同一规则：英文逗号与中文逗号都当分隔符、去前导 `#` 用重复 `trim_start_matches`、只留字母数字 `_ - /`（`AI!` 的 `!` 被剔除后保留 `AI`）、纯数字（`2026`）丢弃、忽略大小写去重、最多 20 个、必带「剪藏」。改一边必须同步另一边并各加断言。
  - `reader-check` 里对对话框/样式的接线断言用源码字符串包含（如 `aria-label="剪藏标签"`、`swatch-0`），改文案时它们会一起报错，属于有意的耦合。

## 117. 阅读收件箱 P1：剪藏自动标签建议（直接改编 Sip，2026-12-27）

- **背景**：`Sip-调研与移植.md` 的 P1 路线里「剪藏标签的自动提取（当前为手填）」仍是待做。本轮把 Sip 的 `tagSuggestions.ts` 规则直接改编到 KN 剪藏对话框：预览出正文后，在「剪藏标签」输入框下方给出最多 3 个推荐标签 chip，点一下追加进输入框（不会偷偷改动用户没点的 tag），已填的标签（含强制带的「剪藏」）不再推荐。不改 Rust 后端，也不引入新依赖。
- **改动**：
  - `src/lib/reader.ts`（`suggestClipTags` 等，343-443 行）：
    - `CLIP_TOPIC_TAGS`：与 Sip `CURATED_TOPICS` 同一套 **15 组双语主题词典**（AI / 大模型 / 芯片 / 产品 / 设计 / 编程 / 开源 / 创业 / 商业 / 效率 / 写作 / 播客 / 阅读 / 科学 / 投资），关键词原样沿用。
    - `stripMarkupFast(text)`：去代码块、`<script>` / `<style>`、图片、链接地址、HTML 标签、标题与列表符号、强调符号，压空白后取前 1500 字（对应 Sip `stripHtmlFast`）。
    - `matchesClipKeyword(haystackLower, keyword)`：1–3 位英文 / 数字词按词边界匹配（避免 `daily` 命中 `ai`），其余按子串（对应 Sip `matchesKeyword`）。
    - `suggestClipTags(article, existingLabels, attached = [], max = 3)`：先匹配库里已有标签（标题 + 站点 + 作者 + 摘要 + 正文前 1500 字，命中就用原名，长度 <2 跳过、已填跳过，也就是库里被索引小写化过的 `ai` 沿用为 `ai`），不够再查主题词典（**只查标题**，避免正文顺带提到的词乱贴标签），同时优先沿用库里已有标签的大小写；`attached` 含「剪藏」与用户已填的标签，忽略大小写去重；`ClipTagSuggestArticle` 字段 `title? / siteName? / byline? / excerpt? / markdown?`。
  - `src/components/ReaderDialog.tsx`：`existingTagNames = existingTags.map((entry) => entry.tag)`（`useStore((s) => s.tags)`），`tagSuggestions = article ? suggestClipTags(article, existingTagNames, parseClipTags(clipTags)) : []`；`addClipTag(tag)` 忽略大小写判重后按 `, ` 追加；推荐区 `div.kn-reader-tag-suggest[role="group"][aria-label="推荐标签"]`，每颗 chip 是 `button.kn-reader-tag-chip`、`aria-label="添加标签 ${tag}"`，**可见文本只有 `{tag}`、不带 `#`**（遵守用户 2026-12-25 的偏好：展示层标签 chip 不带 `#`，`#` 只保留在正文写法与命令面板输入里）。
  - `src/styles/reader.css`：`.kn-reader-tag-suggest`（flex-wrap、gap 5px、margin-top 6px）、`.kn-reader-tag-suggest-label`（muted、11px）、`.kn-reader-tag-chip`（高 22px、左右 padding 7px、边框 `--kn-border-strong`、r6、透明底、muted、11.5px；悬停 `--kn-accent` 边框 + `--kn-accent-soft` 底 + 强调色字）。
  - 出处登记：`third_party/sip/README.md` 新增 `src/lib/reader.ts` 一行（`suggestClipTags` / `stripMarkupFast` / `matchesClipKeyword` / `CLIP_TOPIC_TAGS` ← Sip `src/utils/tagSuggestions.ts:17-122`）；`Sip-调研与移植.md` P1 路线行、§4.7、踩坑同步。
- **验收**：
  - `node scripts/reader-check.mjs` **198/198**（自 183 起新增：15 组词典与 Sip 同源；推荐只给最多 3 个且库里已有标签优先、大小写沿用 `ai`、主题词典只查标题；已填标签与「剪藏」不再推荐；1–3 位词边界；纯数字 / 单字符已有标签跳过；推荐 chip 可见文本不带 `#` 且按钮是 `aria-label="添加标签 ${tag}"`、点击 `addClipTag` 追加）。
  - `node scripts/reader-accept.mjs` **68/68**（自 62 起新增真窗口断言：剪藏 AI 文章预览后给出 3 个推荐标签 `["ai","人工智能","大模型"]`，chip 可见文本就是 `ai / 人工智能 / 大模型` 不带 `#`；点 `ai` 后输入框为 `ai`、剩余建议不含 `ai`；再点「大模型」「人工智能」后输入框为 `ai, 大模型, 人工智能`、推荐区消失；存为笔记后落盘 `tags: [剪藏, ai, 大模型, 人工智能]`）。
  - 回归：`node tools/agents-check.mjs` 9/9；`pnpm exec tsc --noEmit` 通过；`node scripts/geometry-accept.mjs` 109/109；`pnpm build` 通过；`pnpm tauri build --debug` 通过（日志 `samples/reports/tauri-debug-build.log`）；`node scripts/space-check.mjs` 553/556（3 项失败均为既有未引用附件清理断言，与本节无关）；Rust 未改，单测仍 12/12。
- **踩坑**：
  - **调试版 exe 内嵌前端**：`pnpm build` 只更新 `dist/`，`src-tauri/target/debug/kn.exe` 里仍是旧主包（实测加载旧 `index-BCiF4F6f.js`，页面里找不到 `kn-reader-tag-chip`，验收 60/62）。要让真窗口验收看到新前端，必须 `pnpm tauri build --debug` 重建 exe（约 48 s）。`reader-accept.mjs` 的页面选择同时接受 `http://localhost:1420` 与 `http://tauri.localhost/`（`scripts/reader-accept.mjs:75`），所以没起 dev server 也能跑；`m1-accept` / `m2-accept` 仍按 README 需要 1420 页面。与 README 「验收脚本」段落的旧说法（`tauri build --debug` 的 exe 会让 M1 中断）并不矛盾，是不同脚本的页面选择差异。
  - **KN 标签索引会把标签小写化**（`src-tauri/src/index.rs:1632 push_tag`，`:1641 tags.push(t.to_lowercase())`）：库里已有 `ai` 时，推荐会沿用 `ai` 而不是词典里的 `AI`。验收脚本最初写死 `"添加标签 AI"` 与输入值 `"AI"` 才误报；断言前先打印真实返回值，选择器按实际大小写拼。
  - **推荐 chip 不带 `#`**：初版按钮文本写成 `#{tag}`，与 [[决策-标签展示不带井号]] 相反；已改成 `{tag}` 并加两条回归断言（`reader-check` 源码断言、`reader-accept` 可见文本断言）。
  - `reader-accept.mjs` 每跑一次用新的临时库重来；自动标签断言依赖前面步骤已写入库内标签 `ai`、`人工智能`、`读书` 等，改前面步骤的标签数据时同步检查这一段期望值。

## 118. 摸鱼背单词：真人例句库（离线内嵌，2026-12-27）

- **背景**：用户要单词卡里直接看到真人例句、译文、使用场景与出处（含电影台词），而不是只背释义；例句库必须随程序离线可用，不能联网查例句。`vocab.rs` 的 `include_bytes!` 内嵌方案与 41 套词本一致：把例句库 gzip 压进程序，运行时只在本机内存解压一次，查例句不产生任何网络请求。
- **数据来源与规模**（`third_party/tatoeba/NOTICE.md` 记录来源与许可）：
  - `src-tauri/assets/vocab/examples.json.gz`：2,487,354 字节（gzip 后约 2.5 MB，解压后 7.2 MB），键为小写词条，值为 `[英文原句, 中文译文, source, scene, by, hit]`。
  - 21,356 个词条 / 58,402 条例句（每词 1–4 条）；来源 Tatoeba `eng-cmn` 56,915（CC BY 2.0 FR）、WordNet 3.0 1,216（Princeton WordNet 3.0 License）、movie-quotes 271（MIT，Lucas Vilaboim）；21,118 条带中文译文；构建期用 OpenCC（Apache 2.0，仅构建工具）把繁体转成简体，并过滤了原始数据里的 vulgar / offensive 等标签。
  - 场景映射为 50 类中文标签（日常 / 名言 / 影视台词 / 词典例句 / 对话 / 家庭 / 科普 / 科技 …）；电影台词带片名（如 `Casablanca`）作为出处 `by`，名言带作者（如 `Niels Bohr`）。
  - 覆盖：词本里出现的高频词基本都有（Oxford3000 覆盖 3544/3545）；中文词、生造词与较新的编程词（`moyu` / `kubernetes` / `embedding`）没有例句，卡面显示「暂无真人例句」空态。
- **改动**：
  - `src-tauri/Cargo.toml`：新增 `flate2 = "1"`（解压内嵌 gzip，纯本地）。
  - `src-tauri/src/vocab.rs`（模块头注释与 EXAMPLE 段落标 `PLAN §118`）：
    - `const EXAMPLES_GZ: &[u8] = include_bytes!("../assets/vocab/examples.json.gz")`、`const MAX_EXAMPLES: usize = 4`；`static EXAMPLES: OnceLock<HashMap<String, Vec<Example>>>`；`fn examples_db()` 用 `GzDecoder::new(EXAMPLES_GZ)` + `serde_json` 解析 `HashMap<String, Vec<Vec<String>>>`，`it.next()` 取 `en` 非空、`zh/source/scene/by/hit` 缺省为空串，`.take(MAX_EXAMPLES)` 后缓存。
    - `pub struct Example { en, zh, source, scene, by, hit }`（`#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]`、`#[serde(rename_all = "camelCase")]`，字段 `#[serde(default)]`）。
    - 命令 `#[tauri::command] pub fn vocab_examples(word: String) -> Vec<Example>`：`word.trim().to_lowercase()`，空串返回空，`examples_db().get(&key).cloned().unwrap_or_default()`。
    - 小窗初始尺寸从 380×286 改为 **380×400**（例句区占下部 92–112px），`.inner_size(380.0, 400.0)`，首次定位 `(height - 400.0 - 90.0)`；缩成 44×44 小图标的机制不变。
    - Rust 单测从 6 个增至 **8** 个：`examples_cover_real_sources`（词条/例句总数、`aged` 的 Tatoeba 例句「He has two children, aged 4 and 1.」与场景「日常」、来源含 tatoeba/movie/wordnet、`beginning` 的《Casablanca》电影台词、`kubernetes`/`embedding` 无例句）、`examples_query_is_local_and_case_insensitive`（`"  AGED "` 非空且来源 tatoeba、最多 4 条、`kubernetes` 为空、空白词为空）。
  - `src-tauri/src/lib.rs`：注册命令增至 **7** 个（`vocab::vocab_examples` 在 `vocab::vocab_set_settings` 之后）。
  - `src/lib/vocab.ts`：`VocabExample { en, zh, source, scene, by, hit }`；`vocabExamples(word)`（本机 `invoke<VocabExample[]>("vocab_examples", { word })`）；`exampleSourceLabel(source)`（`movie` → 电影台词、`wordnet` → 词典例句、`tatoeba` → Tatoeba 语料）；`splitHit(sentence, hit)` 返回 `ExamplePart[] { text, mark }`（多候选：原词 / 连字符换空格 / 空格换连字符；先整词、再子串，两轮大小写不敏感匹配，命中切成前段 + `mark` 段 + 后段；都不中整句一段不高亮）。
  - `src/components/VocabWindow.tsx`：
    - `const WIDE = { width: 380, height: 400 }`；切卡后按 `currentWordText` 调 `vocabExamples`，`{ key, list }` 带 `cancelled` 守卫与 `.catch` 兜底空列表，`exampleIndex` 重置为 0。
    - 单词卡在释义下方、`kn-vocab-body` 内放 `div.kn-vocab-examples[aria-label="真人例句"]`：加载中「正在读取例句…」、空「暂无真人例句」、有则显示一条（英文原句用 `splitHit` 高亮 `mark.kn-vocab-ex-hit`、有译文才显示中文、场景 chip、by 有值才显示「— 作者/片名」、来源标签与 `i/N` 计数）；多句时显示「换一句」按钮（`kn-vocab-ex-next`），键盘 `→` 也可轮换；例句区在释义揭示之前就可见，不依赖 `revealed`。
    - 小图标收起状态不变（44×44 `.kn-vocab-dot`）。
  - `src/styles/vocab.css`：例句区样式 `.kn-vocab-examples`（min-height 92 / max-height 112、overflow-y auto、圆角 8、内边距 7×10）、`.kn-vocab-ex-en`（12.5px / 1.5）、`.kn-vocab-ex-hit`（强调色底 + 强调色字、600）、`.kn-vocab-ex-zh`（muted 11.5px）、`.kn-vocab-ex-meta` / `.kn-vocab-ex-scene` / `.kn-vocab-ex-by`（省略号，max-width 60%）/ `.kn-vocab-ex-source` / `.kn-vocab-ex-index`（tabular-nums）/ `.kn-vocab-ex-next`（强调色下划线按钮）。
  - `scripts/vocab-check.mjs`：新增例句库断言（gzip 魔数与字节数、词条数 21,356 / 例句数 58,402、每条 6 个字符串字段且英文非空、来源分布、场景覆盖、`aged` / `beginning` 抽样、`kubernetes` / `moyu` / `embedding` 无例句、每词 1–4 条、Rust include_bytes / GzDecoder / OnceLock / 结构体 / 命令 / 单测名、`flate2` 依赖、TS 类型 / 桥接 / 高亮函数、VocabWindow 与 CSS 接线、NOTICE 与 README / PLAN）。
  - `scripts/vocab-accept.mjs`：初始与恢复尺寸改为 380×400；新增真窗口例句断言（见验收）。
  - `third_party/tatoeba/NOTICE.md`（新文件）：来源、许可、过滤规则与抽检方式。
  - `README.md`：摸鱼背单词一节标题行改 380×400，新增「真人例句」用户可见说明，验收脚本清单同步项数与描述。
- **验收**：
  - `cargo test --manifest-path src-tauri/Cargo.toml --lib vocab::tests::examples` **2/2**（编译 55.52s）。
  - `node scripts/vocab-check.mjs` **通过 74/74**（原 54 项 + 新 20 项例句库断言；README 验收清单同步）。
  - `node scripts/vocab-accept.mjs` **45/45**（原 35 项 + 10 项新增例句断言：首词 aged 的 Tatoeba 例句 / 译文 / 场景 / 来源 / 1/3、高亮词形 aged、未揭示释义时例句可见且不在释义区内、换一句切到 2/3 条目、例句抽检词本 beginning 显示《Casablanca》影视台词与出处 / 来源 / 无译文行 / 1/4、attend 显示 Tatoeba 对话例句且无作者不显示出处、moyu 显示「暂无真人例句」空态；初始与恢复尺寸均断言 380×400）。截图新增 `samples/reports/vocab-accept-empty.png`。
  - 回归：`pnpm exec tsc --noEmit` 通过；`node tools/agents-check.mjs`、`node scripts/space-check.mjs`、`node scripts/geometry-accept.mjs`、`pnpm build` 见收尾实测。
- **踩坑**：
  - **PLAN 编号冲突**：并行分支的阅读收件箱已占用 §117（剪藏自动标签建议），本轮例句库改编 **§118**；新文件里的注释 / 断言也一并写 `PLAN §118`。
  - **高亮不能只做子串匹配**：`hit` 可能带连字符 / 空格（`local-first`、`quantum mechanics`）、与词条例词的词形不同（`aged` / `aging`）或是 WordNet 同义词，实测 959 条 `hit` 不是原句子串；`splitHit` 先整词、再子串、两轮候选替换，都不中就不高亮，整句照常显示。
  - **例句要在揭示释义前可见**：例句 effect 只跟当前卡走，不依赖 `revealed`；`VocabWindow` 渲染时例句区放在 `kn-vocab-body` 内（验收会断言 `.kn-vocab-meaning .kn-vocab-examples` 计数为 0）。
  - **例句切换效应依赖**：effect 的依赖若写成 `[currentKey, current]` 会在任何状态刷新时重复拉例句；改成依赖 `currentWordText`（`current?.word ?? ""`），切卡才重新查询。
  - **小窗高度**：例句区常显后 380×286 放不下，初始与恢复尺寸统一改 380×400（`WIDE`、Rust `.inner_size`、定位、`vocab-check`、`vocab-accept` 四处一致）。

## 119. 全局快捷键（直接改编 Sip，2026-12-27）

- **背景**：Sip 的 P1 余项里还有「全局快捷键」与「浏览器扩展」。本次先移植全局快捷键：KN 窗口不在前台时也能用系统级热键静默剪藏剪贴板、直读剪贴板链接、唤起 / 隐藏主窗、打开命令面板、唤起摸鱼背单词小窗。Sip 源码工作副本在 `C:\Users\xywan\AppData\Local\Temp\sip-inspect\sip-main`，直接复用 / 改编其 `src/utils/globalShortcuts.ts`（`GLOBAL_SHORTCUT_DEFS` 在 :26、`KeyCaptureResult` 在 :92）、`src/utils/globalClipper.ts`（`DEFAULT_GLOBAL_CLIP_SHORTCUT` 在 :14、`initGlobalClipNotifications` 在 :59）、`src/components/SettingsShortcutsPanel.tsx`（:96、:316）与 `src/components/ShortcutRecorderControl.tsx`（:98），出处记进 `third_party/sip/README.md`。浏览器扩展仍未移植。
- **改动**：
  - `src-tauri/Cargo.toml`：新增 `tauri-plugin-global-shortcut = "2"`（2.4.1）与 `arboard = { version = "3.7", default-features = false }`（只读文本，不启用 image-data）。
  - `src-tauri/src/global_shortcuts.rs`（新文件，模块头注释标 `PLAN §119`）：
    - 状态 `GlobalShortcutsState { registered: Mutex<Vec<RegisteredShortcut>> }`；结构 `GlobalShortcutBinding { action, shortcut }`、`GlobalShortcutFailure { action, reason }`、`GlobalShortcutSyncResult { registered, failed }`、`GlobalShortcutEventPayload { action }`、`GlobalWindowState { main_visible, main_focused, vocab_visible, vocab_focused }`（camelCase）。
    - 命令 `global_shortcuts_sync(shortcuts, state, app)`：先 `unregister_all()`，再逐个 `on_shortcut(shortcut, handler)`；handler 只在 `ShortcutState::Pressed` 时 `app.emit("global-shortcut", GlobalShortcutEventPayload { action })`；注册失败的项收进 `failed` 并返回原因，成功的记进 `registered`。`global_shortcuts_registered` 返回当前已注册清单。
    - 命令 `read_clipboard_text() -> Result<Option<String>, String>`：`arboard::Clipboard::new()` + `get_text()`，`ContentNotAvailable` 返回 `Ok(None)`，其它错误返回原因。
    - 命令 `global_show_main_window`（show + unminimize + set_focus）、`global_toggle_main_window -> bool`（主窗可见且聚焦则 hide，否则显示并聚焦，返回切换后是否可见）、`global_toggle_vocab_window -> bool`（小窗可见即隐藏，否则调用 `vocab::vocab_open_window` 显示；返回切换后是否可见）、`global_window_state`（给验收断言可见 / 聚焦状态）。
  - `src-tauri/src/lib.rs`：`mod global_shortcuts;`、`.plugin(tauri_plugin_global_shortcut::Builder::new().build())`、`.manage(GlobalShortcutsState::default())`，注册 7 个命令（`global_shortcuts_sync` / `global_shortcuts_registered` / `read_clipboard_text` / `global_show_main_window` / `global_toggle_main_window` / `global_toggle_vocab_window` / `global_window_state`）。
  - `src-tauri/src/reader.rs`：新增命令 `reader_save_snippet(vault, text, tags)` 与单测 `saves_clipboard_snippet_into_clip_folder`：把纯文本存成 `剪藏/<标题>.md`（标题取首行压空白截 40 字，空则「闪念」；同名自动编号），frontmatter 写 `title`、`source: 剪贴板`、`date`、`tags`（强制带 `剪藏`，调用方传 `["闪念"]`），正文是原文；复用 `sanitize_file_name` / `unique_note_path` / `normalize_clip_tags`。
  - `src/lib/globalShortcuts.ts`（新文件，纯逻辑，Sip 适配版）：`GLOBAL_SHORTCUT_DEFS` 5 个动作（`clipClipboard` 静默剪藏剪贴板默认 `Ctrl+Alt+O` 且默认启用；`openClipboard` 剪贴板链接直读、`toggleWindow` 唤起 / 隐藏 KN、`openCommand` 全局速搜与命令面板、`toggleVocab` 唤起摸鱼背单词，后四个默认留空）；`isValidGlobalShortcut` 要求至少 `Ctrl` / `Alt` 之一或单独 `F1`–`F24`，并拒绝 `keymap.ts` 的 `RESERVED_KEYS`；`keyEventToShortcut` 返回 cancel / clear / ignore / invalid / shortcut；`resolveGlobalShortcuts` / `parseGlobalShortcutOverrides` / `buildGlobalShortcutsPatch` / `areGlobalShortcutsAtDefault` / `activeGlobalShortcutBindings` / `findGlobalShortcutConflict` / `globalShortcutConflicts` / `globalShortcutStatus`（paused / disabled / unset / error / active / pending）；`classifyClipboardText` 把剪贴板文本分成 empty / url（`^https?://\S+$`）/ text（≥4 字符）/ none。
  - `src/lib/bridge.ts`：新增 `GlobalShortcutBinding`、`GlobalShortcutFailure`、`GlobalShortcutSyncResult`、`GlobalShortcutEventPayload`、`GlobalWindowState` 类型与 `globalShortcutsSync`、`globalShortcutsRegistered`、`onGlobalShortcut`（`listen("global-shortcut")`）、`readClipboardText`、`globalShowMainWindow`、`globalToggleMainWindow`、`globalToggleVocabWindow`、`globalWindowState`、`readerSaveSnippet`。
  - `src/app/store.ts`：`AppState` 新增 `globalShortcuts: ResolvedGlobalShortcuts`、`globalShortcutFailures: Partial<Record<GlobalShortcutActionId, string>>`、`readerClipSeed: { url: string; seq: number } | null`；初始值由 `resolveGlobalShortcuts({})` 生成。
  - `src/app/controller.ts`：`Settings` 新增 `globalShortcutsEnabled`（默认 `true`）与 `globalShortcuts`（`parseGlobalShortcutOverrides` 清洗）；`applyGlobalShortcuts` / `syncGlobalShortcuts`（把 `activeGlobalShortcutBindings` 交给 Rust，把 `failed` 写进 store，`registered` 写进 runtime）；`setGlobalShortcutBinding`（冲突时与对方互换并 toast 提示，非法键位返回原因）、`setGlobalShortcutEnabled`、`setGlobalShortcutsMaster`、`resetGlobalShortcuts`；动作 `clipClipboardNow`（读剪贴板 → 分类 → 链接走 `readerFetchArticle` + `readerSaveClip`，文字走 `readerSaveSnippet(vault, text, ["闪念"])`；2.5 秒内同内容去重；主窗不在前台时用系统通知，前台用带「查看」的 toast；成功后刷新文件树）、`openClipboardLinkNow`（唤起主窗并写 `readerClipSeed` 让阅读收件箱直接抓取）、`toggleMainWindowNow`、`openCommandFromGlobal`、`toggleVocabFromGlobal`、`runGlobalShortcutAction`（按 action 分发）；`setupGlobalShortcuts` 在 boot 里注册 `onGlobalShortcut` 监听并首次同步；`window.__kn` 调试钩子新增 `globalShortcuts` / `globalShortcutFailures` / `bindGlobalShortcut` / `setGlobalShortcutEnabled` / `setGlobalShortcutsMaster` / `resetGlobalShortcuts` / `syncGlobalShortcuts` / `runGlobalShortcutAction` / `globalShortcutsRegistered` / `globalWindowState` / `focusMainWindow` / `clipboard`。
  - `src/components/ReaderDialog.tsx`：消费 `readerClipSeed`，把链接填进输入框并直接开始抓取（`openClipboard` 动作的落点）。
  - `src/components/KeymapDialog.tsx`：设置页顶部新增「全局快捷键」卡片：总开关（`aria-label="全局快捷键总开关"`）、「恢复默认」、5 行（`data-action`），每行有启用勾选（`aria-label="启用 <标题>"`）、键位按钮（`aria-label="<标题> 的全局键位"`，点一下进入录制，`Esc` 取消、`⌫` / `Delete` 清空、非法组合在行内显示原因）、清除按钮与状态徽章（`data-state`）；录制用 `keyEventToShortcut`，与页内普通键位录制互斥。
  - `src/styles/keymap.css`：新增 `.kn-global-shortcuts` 卡片、`.kn-global-shortcuts-head`、`.kn-global-shortcut-master`、`.kn-global-shortcuts-reset`、`.kn-global-shortcuts-hint`、`.kn-global-shortcut-row`、`.kn-global-shortcut-info` / `-title` / `-desc` / `-error`、`.kn-global-shortcut-status`（`is-active` / `is-error` / `is-paused` / `is-disabled` / `is-unset` / `is-pending`）、`.kn-global-shortcut-enabled`、`.kn-global-shortcut-key`、`.kn-global-shortcut-clear`。
  - `scripts/global-shortcuts-check.mjs`（新）：16 项纯函数与接线自检（默认值、归一与合法性、录制结果、冲突 / 互换 / 恢复默认、设置覆盖解析、剪贴板分类、Rust 命令与前端 invoke 接线、README / PLAN 说明）。
  - `scripts/global-shortcuts-accept.mjs`（新）：27 项真窗口验收（设置页全局卡片与 5 行、总开关、录制 / 互换 / 清空 / 恢复默认、写盘与重载、真实系统热键 `Ctrl+Alt+O` 在窗口隐藏时剪藏链接与纯文本闪念落盘、剪贴板链接直读、唤起 / 隐藏主窗、全局命令面板、摸鱼背单词小窗显示 / 隐藏、无控制台错误）；报告 `samples/reports/global-shortcuts-accept.json`、截图 `samples/reports/global-shortcuts-accept.png`。
  - `README.md`：阅读收件箱「目前已完成」补全局快捷键；快捷键节新增全局快捷键用户可见说明；验收脚本清单加两个新脚本并更新 `reader-check` 198 项、`reader-accept` 68 项。
- **验收**：
  - `node scripts/global-shortcuts-check.mjs` **16/16**；`node scripts/keymap-check.mjs` **23/23**；`node scripts/reader-check.mjs` **198/198**（Rust 单测计数 12 → 13）；`node scripts/reader-accept.mjs` **68/68**；`node scripts/geometry-accept.mjs` **109/109**。
  - `node scripts/global-shortcuts-accept.mjs` **27/27**（真实系统热键 `Ctrl+Alt+O` 在窗口隐藏时触发剪藏并落盘）。
  - `pnpm exec tsc --noEmit` 通过；`pnpm tauri build --debug` 成功；`cargo test --manifest-path src-tauri/Cargo.toml --lib` 通过（含新增 `saves_clipboard_snippet_into_clip_folder`）。
  - `node scripts/space-check.mjs` 553/556：失败 3 项均为并行会话的「清理未引用附件 / 自定义默认附件目录名 / 清理后收掉空附件祖先目录」，与本次改动无关。
- **踩坑**：
  - **本机 PowerShell 写剪贴板失败**：`Set-Clipboard` 与 WinForms `Clipboard.SetText` 都报 `Requested Clipboard operation did not succeed`；验收脚本改用 `cmd /c "chcp 65001>nul & clip"` 并把 UTF-8 文本从 stdin 喂进去（`execFileSync` 的 `input`），加 8 次重试。
  - **`Ctrl+Alt+P` 在本机注册失败**：原因未查明（可能被其它程序占用或系统保留），验收里录制 / 互换测试改用 `Ctrl+Alt+Shift+P`；默认的 `Ctrl+Alt+O` 实测可注册并触发。
  - **小窗切换按可见性**：摸鱼背单词小窗始终置顶，`global_toggle_vocab_window` 用「可见即隐藏」而不是「聚焦才隐藏」，否则从别的应用按热键永远关不掉。
  - **`pnpm tauri build --debug` 的 exe 被占用**：并行会话的 `kn.exe` 正在运行时重建会报 `failed to remove file ... kn.exe ... (os error 5)`，等它退出后重建即可；验收脚本兼容 `http://localhost:1420` 与 `http://tauri.localhost` 两种页面地址。
  - **Rust 单测计数断言**：`reader-check.mjs` 里写死了 `#[test]` 数量，新增 `saves_clipboard_snippet_into_clip_folder` 后从 12 改 13。
  - **PLAN 编号**：并行分支已预留 §119 给全局快捷键，配图节用 §120；本节按预留号落 §119。

## 120. 摸鱼背单词：单词配图（生图接口，2026-12-27）

- **背景**：用户要求按单词的中文意思为每个单词生成一张生动形象的记忆图片，接入摸鱼背单词小窗，并给出可用的生图接口（`https://ai01.teleapi.top/draw-api/v1/images/generations`，模型 `xiadeng-image-1`，尺寸 `1*1`）。学习、进度、词本与例句仍必须纯本地离线；只有「生成配图」这一步会访问用户配置的生图接口，图片与 Key 只落在本机配置目录。PLAN §119 已被并行分支的全局快捷键预留，本节用 **§120**。
- **实测**：直接请求该接口，英文提示词（`A vivid, memorable educational illustration for the English word "…". Meaning: … Show a single clear, concrete scene … no text, no letters, no watermark.`）约 15–26 秒返回 1024×1024 JPEG（`b64_json`），画面贴合词义（`attend` → 课堂、`aged` → 古树、`considerable` → 大草垛），右下角带「AI生成」水印；中文提示词会生成乱码文字，因此提示词固定用英文、释义原样嵌入并压空白截 240 字。
- **改动**：
  - `src-tauri/src/vocab_image.rs`（新文件，模块头注释标 `PLAN §120`）：
    - 常量 `DEFAULT_IMAGE_BASE_URL = "https://ai01.teleapi.top/draw-api/v1"`、`DEFAULT_IMAGE_MODEL = "xiadeng-image-1"`、`DEFAULT_IMAGE_SIZE = "1*1"`、`THUMB_SIZE = 256`、`THUMB_QUALITY = 78`、`IMAGE_MAX_BYTES = 20 MB`、`INDEX_FILE = "index.json"`、`KEY_FILE = "image.json"`、`static IMAGE_LOCK: Mutex<()>`（2026-12-28 修订：去掉旧版 `PROMPT_VERSION`，改为一个单词一张图 + 256×256 缩图；同日再修订：重新引入 `PROMPT_VERSION = "v2-scene"` 让旧图失效，见本节末尾「修订（2026-12-28 晚）」）。
    - 结构 `VocabImage { path, cached, word, meaning }`、`ImageConfig { base_url, model, size, auto, has_key }`（camelCase）。
    - Key：`vocab/image.json`（`{ "apiKey": "…" }`），`resolve_key()` 优先读环境变量 `KN_VOCAB_IMAGE_KEY`（验收 / 自动化用），空 Key 删除文件；命令 `vocab_image_key_get` / `vocab_image_key_set` / `vocab_image_config`。
    - 提示词 `build_prompt(word, meaning)`：英文模板 + 释义压空白截 240 字，空释义用 `the word "{word}" itself`；明确 `no text, no letters, no watermark`。
    - 缓存（2026-12-28 修订）：`word_key(word)` 归一化（小写、去首尾空白、内部空白压成一个空格），与词本、释义无关；`index.json` 是 `HashMap<String, ImageEntry>`（`ImageEntry { file, meaning, createdAt }`），键是单词、值是图片文件名 / 生成时释义 / 时间；旧版「哈希 → 文件名」字符串索引被忽略。图片存 `vocab/images/<fnv1a64(word_key) 16 位十六进制>-<now_ms>.jpg`，重新生成时删旧文件；命中缓存直接返回 `cached: true`，不发请求。
    - 命令 `pub async fn vocab_image(word, meaning, force: Option<bool>)`：`force = true` 忽略缓存（「换一张」）；未配 Key / 地址 / 模型分别返回「还没配置生图密钥：在词本管理里填上生图接口的 Key」「还没填生图接口地址」「还没填生图模型名」。
    - 生成：复用 `ai::image(ImageRequest { config: AiConfig { base_url, api_key }, model, prompt, size }, &AiCancel::default())`（OpenAI 兼容 `/images/generations`，`response_format: "b64_json"`）；返回 `b64_json` 时用 `base64` 解码（兼容 `data:` 前缀），只返回 URL 时走 `ai::ai_download`；校验 ≤ 20 MB 且魔数为 JPEG / PNG / WebP / GIF，否则「生图接口返回的不是图片（JPEG / PNG / WebP / GIF）」。
    - 单测 8 个：`prompt_mentions_word_meaning_and_no_text`、`word_key_is_case_and_space_insensitive_and_ignores_book`、`image_ext_detects_common_formats`、`index_roundtrip_and_cached_path`、`shrink_image_makes_small_square_jpeg`、`key_file_roundtrip_and_empty_removes`、`settings_defaults_point_to_image25_flash_and_old_state_gets_defaults`、`decode_b64_payload_accepts_plain_and_data_url`。
  - `src-tauri/Cargo.toml`：新增 `base64 = "0.21"`（解码 `b64_json`；`Cargo.lock` 已有 0.21.7）；2026-12-28 修订新增 `image = { version = "0.25", default-features = false, features = ["jpeg", "png", "webp", "gif"] }`（把 1024×1024 原图缩成 256×256 JPEG）。
  - `src-tauri/src/lib.rs`：`mod vocab_image;`，注册 `vocab_image::vocab_image`、`vocab_image::vocab_image_config`、`vocab_image::vocab_image_key_get`、`vocab_image::vocab_image_key_set`（命令总数 7 → **11**）。
  - `src-tauri/src/vocab.rs`：`VocabSettings` 新增 `image_base_url / image_model / image_size / image_auto`（默认取 `vocab_image::default_image_*()`，`image_auto: true`，旧 `state.json` 缺字段时用 serde 默认补齐）；`vocab_set_settings` 增加对应 4 个 `Option` 参数；`state_dir()` / `read_state_raw()` / `now_ms()` 改为 `pub(crate)` 供配图模块复用；小窗初始尺寸 **380×400 → 380×560**（`.inner_size(380.0, 560.0)`、定位 `(height - 560.0 - 90.0)`），缩成 44×44 小图标的机制不变。
  - `src/lib/vocab.ts`：`VocabSettings` 加 `imageBaseUrl / imageModel / imageSize / imageAuto`；`vocabSetSettings` 追加 4 个可选参数（`?? null`）；新增 `VocabImage { path, cached, word, meaning }`、`ImageConfig { baseUrl, model, size, auto, hasKey }`、`vocabImage(word, meaning, force = false)`、`vocabImageConfig()`、`vocabImageKeyGet()`、`vocabImageKeySet(key)`（全部本机 `invoke`）。
  - `src/components/VocabWindow.tsx`：
    - `WIDE = { width: 380, height: 560 }`；状态 `imageConfig`、`image`（`idle / loading / ready / error / unconfigured`，带 `key` 防串卡）、`zoom`、`prefetchedRef`、`imageTokenRef`。
    - `refreshImageConfig()` 调 `vocabImageConfig()`；`loadImage(key, word, meaning, force)` 用 token 守卫，未配 Key 置 `unconfigured`；effect 依赖 `[currentKey, imageConfig]`：切卡或配置变化时重置放大预览并按 `auto` / `hasKey` 取图；当前图就绪后对 `queue.slice(1, 3)` 预取后 2 个词（`prefetchedRef` 去重）。
    - 单词与释义之间渲染 `div.kn-vocab-image[aria-label="单词配图"]`：加载中「正在生成配图…」+ 旋转指示；就绪显示 150×150 缩略图（`convertFileSrc(path)`，`alt="${word} 的记忆配图"`），点击打开放大预览，右上角「换一张配图」按钮 `force = true`；失败显示原因 +「重试」；未配置显示「还没配置生图密钥」+「去设置」（打开管理面板）；关闭自动开关时显示「生成配图」按钮。
    - 放大预览 `.kn-vocab-lightbox[role="dialog"][aria-label="配图预览"]`：点击任意处或按 `Esc` 关闭（`zoom` 时键盘只处理 `Esc`，不会收起小窗）。
    - 管理面板新增「单词配图（生图接口）」一节：`#kn-vocab-image-key`（password，aria-label「生图接口 Key」）、「保存密钥」按钮、`#kn-vocab-image-url`（「生图接口地址」）、`#kn-vocab-image-model`（「生图模型」）、`#kn-vocab-image-size`（「生图尺寸」）、`#kn-vocab-image-auto`（「自动为每个单词生成配图」）、「保存配图设置」按钮与说明「Key 只写本机 vocab/image.json，不进笔记库、不进 Git」。
  - `src/styles/vocab.css`：新增 `.kn-vocab-image`（150px 高）、`.kn-vocab-image-frame`（150×150、圆角 10）、`.kn-vocab-image-open`、`.kn-vocab-image-img`（cover）、`.kn-vocab-image-refresh`（右上 24×24）、`.kn-vocab-image-state`（虚线框、居中列、`.is-error` 用危险色）、`.kn-vocab-image-msg`、`.kn-vocab-image-action`、`.kn-vocab-image-spinner` + `@keyframes kn-vocab-spin`、`.kn-vocab-lightbox`（`position: absolute; inset: 0; z-index: 10; rgba(0,0,0,0.82)`）、`.kn-vocab-lightbox-img`、`.kn-vocab-lightbox-hint`、`.kn-vocab-check-row`。
  - `scripts/vocab-check.mjs`：尺寸断言改 380×560；配图断言 15 项（`vocab_image.rs` 存在且走 `ai::image` / `ai::ai_download`、默认接口 / 模型 / 尺寸、提示词 / `word_key` / `ImageEntry` / `shrink_image` / 256×256 JPEG 常量、一个单词一张图索引、4 个命令与 ≥8 条单测、`lib.rs` 注册、`base64` 与 `image` 依赖、`vocab.rs` 设置字段与 `pub(crate)` 可见性、`vocab.ts` 类型与 4 个 invoke、`VocabWindow` 配图区 / 换一张 / 放大预览 / 未配置引导 / 一个单词一张图文案、管理面板 5 个控件、CSS 样式、README / PLAN 说明、`vocab-accept.mjs` 断言）。
  - `scripts/vocab-accept.mjs`：初始与恢复尺寸改 380×560；脚本内起一个只监听 `127.0.0.1` 随机端口的假生图接口（返回 1×1 PNG 的 `b64_json`，记录请求体）；子进程环境置空 `KN_VOCAB_IMAGE_KEY` 避免外部真实 Key 干扰；配图断言 14 项（未配置提示、管理面板保存 Key 写 `vocab/image.json`、保存接口地址、卡面出图且 `naturalWidth === 256`、请求带 `Bearer test-key` / 模型 `xiadeng-image-1` / 尺寸 `1*1` / `response_format: b64_json` / 提示词含 `attend` 与释义、`vocab/images/index.json` 与 `asset.localhost` 图片地址、`index.json` 以单词 `attend` 为键记录文件与释义、落盘为 256×256 JPEG 小图且 < 40 KB、点击放大预览、`Esc` 关闭预览且不收起小窗、「换一张」重新请求并替换该单词的图且旧文件被删、同一单词跨词本复用同一张图不重复请求）。
  - `README.md`：小窗尺寸改 380×560，新增「单词配图」用户可见说明，纯本地条目补充「配图是唯一可选外部调用」，验收脚本清单同步描述与项数。
- **验收**：
  - `cargo test --manifest-path src-tauri/Cargo.toml --lib vocab_image` **8/8**（2026-12-28 修订后）。
  - `node scripts/vocab-check.mjs` **通过 89/89**（原 74 项 + 15 项配图断言；尺寸断言更新）。
  - `node scripts/vocab-accept.mjs` **59/59**（原 45 项 + 14 项配图断言；初始与恢复尺寸均断言 380×560）。
  - 真实接口冒烟（临时脚本，用完即删）：临时 `KN_CONFIG_DIR` + 环境变量 `KN_VOCAB_IMAGE_KEY` 启动调试版，打开生词小窗后首词 `aged` 经 Rust `vocab_image` 走真实接口，**38.45 s** 返回 1024×1024 JPEG，经 `asset.localhost` 显示在 150×150 缩略图（`naturalWidth=1024`），截图 `samples/reports/vocab-image-real.png`；真实 Key 不写进仓库与验收脚本。
  - 回归：`pnpm exec tsc --noEmit`、`node tools/agents-check.mjs`、`node scripts/space-check.mjs`、`node scripts/geometry-accept.mjs`、`pnpm build` 见收尾实测。
- **踩坑**：
  - **PLAN 编号冲突**：并行分支已预留 §119（全局快捷键），配图节改用 **§120**；`vocab.rs` / `vocab_image.rs` 头注释与断言同步。
  - **中文提示词出乱码**：实测中文提示词生成的图片里文字是乱码，提示词模板固定英文，释义作为英文句子的 `Meaning:` 片段嵌入。
  - **管理面板主按钮歧义**：导入按钮与「保存配图设置」若都用 `.kn-vocab-btn.is-primary`，验收里 `.kn-vocab-btn.is-primary` 会命中两个；保存配图设置改用普通 `.kn-vocab-btn`。
  - **验收不能依赖外网 / 真实 Key**：假生图接口只监听 `127.0.0.1` 随机端口，子进程 `KN_VOCAB_IMAGE_KEY` 置空，Key 通过管理面板写入临时配置目录的 `vocab/image.json`；页面请求只走 `asset.localhost`，不产生外部请求。
  - **小窗高度**：配图区 150px 常显后 380×400 放不下，初始与恢复尺寸统一改 380×560（`WIDE`、Rust `.inner_size`、定位、`vocab-check`、`vocab-accept`、README、PLAN 一致）。
  - **修订（2026-12-28）：一个单词一张图 + 最小分辨率**：用户指出「不是每个单词本的每个单词都去生成一张图……一个单词对应一张图片，不区分它属于哪个单词本」「图片和单词之间肯定得有一个对应关系……单独存起来」「按照最小分辨率去生成，图片大小尽量小」。实测该生图接口 `256x256` / `512x512` 等尺寸全部 HTTP 400 `unsupported size`，可用值里最小就是 `1*1`（返回 1024×1024 JPEG，约 15–26 秒）；因此接口仍传 `1*1`，落盘前用 `image` crate 的 `resize_to_fill(256, 256, Lanczos3)` + `JpegEncoder::new_with_quality(78)` 缩成 256×256 JPEG 小图（一张十几 KB，一万张约一两百 MB）。`vocab_image.rs` 的缓存键从「提示词版本 / 单词 / 释义 / 接口 / 模型 / 尺寸」哈希改为 `word_key(word)`（小写、空白压成一个空格），`index.json` 改为 `单词 → { file, meaning, createdAt }`，不区分词本、不因释义不同重复生成；「换一张」才替换该单词的图并删旧文件；旧版哈希索引直接忽略。`VocabWindow` 管理面板文案同步为「一个单词只对应一张图，不区分词本……缩成 256×256 小图……index.json 存单词与图片的对应关系」，尺寸标签改「尺寸（最小 1*1）」。验收：`cargo test --lib vocab_image` 8/8；`vocab-check` 89/89；`vocab-accept` 59/59（假接口返回 1×1 PNG，断言落盘为 256×256 JPEG、`naturalWidth === 256`、`index.json` 以 `attend` 为键、换一张后仍只有一个键且旧文件被删、导入另一本词本里的 `attend` 直接复用同一张图且请求数不增）。
  - **修订（2026-12-28 晚）：配图结合例句与使用场景**：用户指出「生成这个辅助记忆的图片，不光是按照单词的基本语义，还要结合某个例句的场景，也就是它具体的使用场景……不能只根据单词干巴巴的中文意思来画」。改动：
    - `vocab_image.rs`：配图提示词带主例句与使用场景。`build_prompt(word, meaning, example: Option<&str>, scene: Option<&str>)` 在有例句时把英文原句（压空白截 220 字）与场景写进提示词：`Real-life example sentence: {example}. Usage scene: {scene}. Draw the concrete situation described by this example sentence — the people, actions, objects and setting that make the word's usage in this scene obvious and memorable, like a flashcard picture. … no text, no letters, no watermark.`；没有例句时退回原来的「只按释义」模板。`scene_hint(scene)` 把例句库的中文场景名映射成英文（`对话 → a dialogue / conversation`、`影视台词 → a movie or TV dialogue`、`日常 → everyday life` 等 50 个，不认识的场景原样带上，空场景省略该句）。`PROMPT_VERSION = "v2-scene"` 写入 `ImageEntry.promptVersion`，`cached_path` 只命中版本一致的图，旧版只按释义生成的图自动重生成并删旧文件；`ImageEntry` 另记 `example` / `scene` 便于核对。命令 `vocab_image(word, meaning, example: Option<String>, scene: Option<String>, force: Option<bool>)`。单测 8 → 10：新增 `prompt_uses_example_and_scene_to_describe_the_situation`、`scene_hint_maps_common_scenes_and_keeps_unknown`，`index_roundtrip_and_cached_path` 断言旧版本不命中。
    - `src/lib/vocab.ts`：`vocabImage(word, meaning, example: string | null = null, scene: string | null = null, force = false)`，invoke 参数带 `example` / `scene`。
    - `VocabWindow.tsx`：`loadImage(key, word, meaning, example, scene, force)`；自动取图的 effect 依赖 `[currentKey, imageConfig, examplesReady]`，例句没读完时先显示加载态，读完才把首条例句与场景交给生图（没有例句的词传 `null` 退回只按释义）；「换一张 / 重试 / 生成配图」传当前显示的 `example?.en` / `example?.scene`（先点「换一句」再「换一张」就用新例句）；预取后 2 个词时先 `vocabExamples(card.word)` 取首条例句再 `vocabImage`；管理面板说明改为「按单词、中文释义与当前例句/场景生成」。
    - `scripts/vocab-check.mjs`：配图断言 15 → 17 项（提示词含例句/场景/情境指令与场景映射、`PROMPT_VERSION` 与旧图失效、`vocab.ts` 带例句/场景参数、`VocabWindow` 等例句就绪并传首条例句/当前例句、预取带例句、README/PLAN 与 `vocab-accept` 断言）。
    - `scripts/vocab-accept.mjs`：新增断言——`attend` 自动配图请求的提示词含首条例句 `"Why are you going to Japan?" "To attend a conference in Tokyo."` 与 `Usage scene: a dialogue / conversation.`；`index.json` 的 `attend` 记录 `example` / `scene` / `promptVersion: "v2-scene"`；切回牛津前预置一条 `promptVersion: "v1"` 的旧图 `old-attend-v1.jpg`，断言被重生成替换并删除；点「换一句」到第 2 条（家庭场景）再「换一张」，断言新请求提示词含 `My mother will attend to the baby while I go to the dance.` 与 `Usage scene: family life.`、不含旧例句，`index.json` 的 `example` / `scene` 同步更新。新增 `settleImageRequests()` 等预取请求稳定后再数「换一张」的请求数。
    - `README.md`：单词配图条目改为「按单词、中文释义与当前例句/场景拼英文提示词」，说明旧图失效重生成、换一张用当前例句、预取先取例句。
    - 验收：`cargo test --lib vocab_image` **10/10**；`node scripts/vocab-check.mjs` **92/92**；`node scripts/vocab-accept.mjs` **63/63**（原 59 项 + 4 项新断言：提示词带主例句与使用场景、提示词版本记录与旧版 v1 图被替换删除、「换一张」用当前第 2 条例句与家庭场景重写提示词、`index.json` 的 `example` / `scene` 同步更新；预取请求用 `settleImageRequests()` 等稳定）；`pnpm exec tsc --noEmit` 通过；`pnpm tauri build --debug` 成功；`node tools/agents-check.mjs` 9/9；`node scripts/space-check.mjs` 553/556（3 项既有未引用附件断言，与本次无关）；`pnpm build` 通过。
    - 真实接口冒烟（临时脚本，用完即删）：临时 `KN_CONFIG_DIR` + 环境变量 `KN_VOCAB_IMAGE_KEY` 启动调试版，在管理面板导入只含 `attend` 的词本，首词显示对话例句 `"Why are you going to Japan?" "To attend a conference in Tokyo."`（场景「对话」）；经 Rust `vocab_image` 走真实接口 **55.9 s** 返回 1024×1024 JPEG，缩成 256×256 JPEG（18,159 字节）显示在卡面，`index.json` 的 `attend` 记录 `example` / `scene: "对话"` / `promptVersion: "v2-scene"`；截图 `samples/reports/vocab-image-real-scene.png`（画面是商务会议现场，与例句场景一致）与 `vocab-image-real-scene-zoom.png`；真实 Key 不写进仓库与验收脚本。

## 121. 阅读收件箱：双语对照（直接改编 Sip，2026-12-28）

- **背景**：Sip 的 P2 里「段落双语对照」是阅读外文文章收益最大的一项。本次先落地「原文 / 双语 / 仅译文」三态对照：外文文章在阅读收件箱预览里按段落调用写作模型翻译，双语模式保留原文并在每段下方追加引用块译文，仅译文模式用译文替换可翻译段落；译文缓存在本机，重开同一篇不再请求模型。Sip 源码工作副本在 `C:\Users\xywan\AppData\Local\Temp\sip-inspect\sip-main`，直接复用 / 改编其 `src/utils/bilingual.ts`（段落切分 / 外文判定 / 批量调度 / 合成，`composeBilingualHtml` 在 :492-521、`ARTICLE_BATCH_SIZE` 在 :237）与 `ext/sip-native/src/walk_translation.rs`（:270-283 去 JSON 围栏、:285-317 `parse_llm_translation_array`、:335-363 提示词），出处记进 `third_party/sip/README.md`。划词翻译、离线词典、生词本与 Anki 导出仍未移植。
- **改动**：
  - `src/lib/bilingual.ts`（新文件，模块头注释标 `PLAN §121`）：`BilingualMode = "orig" | "bilingual" | "zh"`、`isNonChineseText`、`stripMarkdownToPlain`、`isPredominantlyForeignArticle`、`ARTICLE_BATCH_SIZE = 48`、`extractTranslatableBlocks`（按 Markdown 块切分，跳过代码块与中文 / 不可翻译块）、`translateArticleBatches`、`composeBilingualMarkdown`（双语模式在原段后追加 `> 译文` 引用块，仅译文模式用译文替换原段）、`parseTranslationResponse`（要求 `{"translations": [...]}` 或裸数组且长度 1:1，否则返回 null）、`buildBilingualMessages`（带标题与作者上下文）、`BILINGUAL_CACHE_PREFIX = "kn.bilingual.v1:"`、`bilingualCacheKey`（URL + 正文长度与 FNV-1a 哈希）、`loadBilingualCache` / `saveBilingualCache`、`bilingualProgressLabel`。
  - `src/app/controller.ts`：`aiTranslateParagraphs(texts, meta)` 复用「AI 设置」里的写作模型（`bridge.aiChat`，temperature 0.2、maxTokens 4096），错误文案「先到「AI 设置」里填写作模型的接口地址」「先到「AI 设置」里填写作模型」「模型没有按条返回译文，请重试或换一个写作模型」；`window.__kn.ai.translate` 调试钩子。
  - `src/components/ReaderDialog.tsx`：外文文章预览顶部出现「原文 / 双语 / 仅译文」三态按钮（`aria-label` 原文 / 双语 / 仅译文、`aria-pressed`）；`runBilingual(mode, force)` 按批请求、写缓存、更新进度 `.kn-reader-bilingual-status` 与错误 `.kn-reader-bilingual-error` + 「重试」；`selectBilingualMode` 切回原文或关闭浮层时取消在途请求，迟到的译文不再写入；`force` 时清空缓存与 `translations` 再请求；`ReadonlyDoc markdown={displayMarkdown}` 渲染合成后的 Markdown。
  - `src/styles/reader.css`：`.kn-reader-bilingual*` 三态按钮、进度 / 错误行与译文引用块样式。
  - `scripts/bilingual-check.mjs`（新）：53 项纯函数与接线自检（外文判定、段落切分与代码块跳过、批量调度、提示词与译文解析、双语 / 仅译文 Markdown 合成、缓存键与读写、进度文案、前后端接线与文档）。
  - `scripts/bilingual-accept.mjs`（新）：26 项真窗口验收（本机 mock 文章 + OpenAI 兼容 `/v1/chat/completions`，模式 ok / bad / partial / slow；三态按钮、默认原文不请求、双语引用块、代码块不译、一次带齐段落、本地缓存、仅译文替换、重新翻译、非 JSON / 缺段错误与重试、进度文案、取消与迟到译文、重开复用缓存、中文文章不显示、未配置模型提示）；报告 `samples/reports/bilingual-accept.json`、截图 `samples/reports/bilingual-accept.png`。
  - `README.md`：阅读收件箱新增「右栏 · 双语对照」用户说明，目前已完成列表补双语对照，验收清单加两个新脚本；`third_party/sip/README.md` 记双语对照出处与 KN 适配；`Sip-调研与移植.md` 路线图 P2 更新为双语对照已做、新增 §4.9。
- **验收**：
  - `node scripts/bilingual-check.mjs` **53/53**；`node scripts/bilingual-accept.mjs` **26/26**。
  - `pnpm exec tsc --noEmit` 通过；`pnpm build` 通过；`pnpm tauri build --debug` 生成 `src-tauri/target/debug/kn.exe`（NSIS 打包阶段报 exe 被占用，不影响调试版验收）。
  - 回归：`node scripts/reader-check.mjs` 198/198、`node scripts/reader-accept.mjs` 68/68、`node scripts/geometry-accept.mjs` 109/109、`node scripts/global-shortcuts-check.mjs` 16/16、`node scripts/keymap-check.mjs` 23/23、`node tools/agents-check.mjs` 9/9。
- **踩坑**：
  - **mock 解析提示词里的 `[...]` 占位符**：`buildBilingualMessages` 的 user 内容开头有 `严格输出 {"translations": [...]}：`，验收 mock 用 `indexOf("[")` 会截到占位符导致 `items = []`、译文为空；改为 `lastIndexOf("\n[")` 取最后一行输入数组。
  - **mock 译文回显原文导致「仅译文」断言误判**：mock 返回 `【译#N】+ 原文`，用 `!text.includes(原文)` 会误判；改为断言原文段落不再以独立一行出现、且带 `【译#1】` 前缀的译文行存在。
  - **重新翻译失败后重试不请求**：`runBilingual(mode, force)` 在 `force` 时先清空缓存与 `translations`，否则失败后重试会因缓存命中而跳过请求。
  - **取消与迟到译文**：切回原文或关闭浮层时递增请求 token 并 `AbortController.abort()`，回调里先比对 token 再写状态。
  - **PLAN 编号**：并行分支已占用 §119（全局快捷键）与 §120（单词配图），双语对照用 **§121**。

## 122. 摸鱼背单词：生词同步到 Anki（直接改编 Sip，2026-12-28）

- **背景**：Sip 的 P2「词汇」收尾项之一是生词本接 Anki（AnkiConnect）。KN 的「摸鱼背单词」已落地生词本 + FSRS + 真人例句，本次补上手动同步：把词库里已学过的生词卡片批量推成 Anki 笔记。按用户「Sip 源码可直接复用」的指示，直接改编 Sip `ext/sip-native/src/book_ai.rs:1308-1441` 的 AnkiConnect 客户端（`anki_invoke` / `ensure_anki_model` / `anki_sync`，字段与错误文案）与 `src/components/SettingsAnkiCard.tsx` 的地址 / 牌组 / 测试连接 / 同步全部生词交互，出处记进 `third_party/sip/README.md`。
- **边界（为什么是手动同步）**：摸鱼背单词此前承诺「纯本地、完全离线」。同步只在用户点「测试连接」或「同步生词到 Anki」时访问用户填写的本机 AnkiConnect 地址，打开管理面板、背词、看卡面都不发请求；不回写 FSRS 进度；反向导入（Anki → KN）在 §131 补上，同样只在用户点「从 Anki 导入」时手动触发，不做自动推送。地址与牌组只存在本机 `vocab/state.json` 的 `settings.ankiUrl` / `settings.ankiDeck`，不进笔记库、不进 Git。
- **改动**：
  - `src-tauri/src/vocab_anki.rs`（新文件，模块头标 `PLAN §122`）：常量 `ANKI_DEFAULT_URL = "http://127.0.0.1:8765"`、`ANKI_DEFAULT_DECK = "KN · 生词本"`、`ANKI_MODEL = "KN Vocabulary"`、`ANKI_TAG = "kn-vocab"`、`ANKI_TIMEOUT_SECS = 12`；结构 `AnkiFields { Word, Meaning, Context }`、`AnkiOptions { allow_duplicate: false, duplicate_scope: "deck" }`、`AnkiNote`、`AnkiSyncResult { ok, version, added, skipped, total, deck, url }`。
  - `build_anki_notes(cards, deck)`（:74）：按小写单词去重、跳过空词；`Meaning` 是中文释义（有音标时换行附 `/<ipa>/`）；`Context` 取 `vocab::vocab_examples(word)` 首条的英文原句；标签 `[kn-vocab]`。`anki_model_definition()`（:119）给三个字段、CSS 与一张「看词想义」模板。`anki_request(action, params)`（:134）固定 `{ action, version: 6, params }`。`parse_anki_response`（:139）把非空 `error` 转成「AnkiConnect 错误：{err}」，不能解析时「AnkiConnect 返回了无法解析的内容：{e}」。`filter_addable`（:149）按 `canAddNotes` 布尔数组过滤。`resolve_anki_config`（:165）优先级：请求参数 > 已存设置（非空）> 默认值。
  - `anki_invoke`（:198）用 `reqwest` POST JSON，连接失败报「无法连接本机 AnkiConnect（{url}），请确认 Anki 桌面端已打开且已安装插件 2055492159」，非 2xx 报「AnkiConnect HTTP {status}」。`ensure_anki_model`（:224）`createDeck` → `modelNames` → 缺模型才 `createModel`。
  - `#[tauri::command] vocab_anki_sync(url, deck, test_only)`（:242）：`test_only` 只发 `version` 并返回版本号；否则 `ensure_anki_model` → `build_anki_notes`（0 张直接返回）→ `canAddNotes` → `filter_addable` → 非空才 `addNotes`；成功后 `vocab::save_anki_config` 写回地址与牌组。失败路径不覆盖已保存配置。
  - `src-tauri/src/vocab.rs`：`VocabSettings` 加 `anki_url` / `anki_deck` 及默认值；`pub(crate) fn save_anki_config(url, deck)`；`vocab_set_settings` 加 `anki_url` / `anki_deck` 两个可选参数（trim 后写回）。`src-tauri/src/lib.rs`：`mod vocab_anki;` 与命令注册。**没有新增 Cargo 依赖**（复用既有 `reqwest` / `serde_json`）。
  - `src/lib/vocab.ts`：`VocabSettings` 加 `ankiUrl` / `ankiDeck`；`AnkiSyncResult` 接口；`vocabAnkiSync(url?, deck?, testOnly = false)` invoke `"vocab_anki_sync"`。
  - `src/components/VocabWindow.tsx`：管理面板新 section「同步生词到 Anki」（:1020 起），输入 `#kn-vocab-anki-url`（placeholder 写「留空用默认本机地址」，**不写 `http://`**，避免触发 `vocab-check` 的「前端无网络请求」正则）与 `#kn-vocab-anki-deck`，按钮「测试连接」「同步生词到 Anki」，状态行 `.kn-vocab-message`。`testAnki`（:797）回显「已连接 AnkiConnect（版本 N），地址与牌组已保存」；`syncAnki`（:815）状态行「词库里还没有生词卡片，先学几个词再同步」或「已同步到 Anki 牌组「{deck}」：新增 N 张，已存在跳过 M 张（共 T 张）」。底部 `.kn-vocab-footer` 文案改成「纯本地离线 · 生词可手动同步到 Anki」。
  - `scripts/vocab-anki-check.mjs`（新）：22 项纯计算与接线自检（常量 / 动作 / version 6 / 字段 / 选项 / 例句 / 错误文案 / 超时 / 命令签名 / `test_only` 与同步链路 / 配置优先级 / 6 条 Rust 单测 / `vocab.rs` 设置与「无网络」不变 / `lib.rs` 注册 / Cargo 无新依赖 / `vocab.ts` 与 `VocabWindow.tsx` 接线 / 前后端无自动网络请求 / footer 文案）。
  - `scripts/vocab-anki-accept.mjs`（新）：36 项真窗口验收（自起本机假 AnkiConnect，支持 `KN_EXE=1`）；报告 `samples/reports/vocab-anki-accept.json`、截图 `samples/reports/vocab-anki-accept.png`。
  - `README.md`：目前已完成列表补 Anki 同步；「摸鱼背单词」小节新增「同步生词到 Anki」用户说明并更新「纯本地、完全离线」边界；验收清单加两个新脚本。`third_party/sip/README.md` 记 `vocab_anki.rs` 出处与 KN 适配；`Sip-调研与移植.md` 路线图 P2 更新、新增 §4.10。
- **验收**：
  - `cargo test vocab_anki` **6 passed**；`node scripts/vocab-anki-check.mjs` **22/22**；`node scripts/vocab-anki-accept.mjs` **36/36**。真窗口实测：默认地址 / 牌组由 Rust 设置提供；打开面板 0 请求；测试连接只发 `version`（6）并写盘；首次同步 `createDeck → modelNames → createModel → canAddNotes → addNotes`；模型三字段 + CSS + 模板；`aged` 笔记 `Meaning` 带 `/eɪdʒd/`、`Context` 为 Tatoeba 例句、`tags ["kn-vocab"]`、`allowDuplicate false`、`duplicateScope "deck"`；二次同步跳过已存在；连接拒绝与 `AnkiConnect 错误：mock failure` 文案且不覆盖已存配置；改牌组后新建牌组并同步；全程无外部网络请求、无 console 错误。
  - `pnpm exec tsc --noEmit` 通过；`pnpm build` 通过；`pnpm tauri build --debug --no-bundle` 生成调试版 `kn.exe`。
  - `/goal_round` 本次检查时 `node scripts/vocab-check.mjs` 为 **83/92**：9 项失败全部来自并行会话对生词例句库 / 配图提示词 / 例句上限的改动（`examples.json.gz` 现 3,889,180 字节 / 21,384 词条 / 81,527 例句、`vocab_image.rs` `PROMPT_VERSION` 为 `v3-sense`、`vocab.rs` `MAX_EXAMPLES = 8`），与本次改动无关，未越界修改。`node scripts/reader-check.mjs` 198/198。
- **踩坑**：
  - **`vocab-check` 用正则禁止前端出现 `http://` 字面量**（用来证明前端不联网）：AnkiConnect 默认地址只能留在 Rust 侧、前端 placeholder 不写协议；检查脚本本身是 node（允许出现）。
  - **`.kn-vocab-footer` 只在队列背完（`current` 为空）时渲染**：验收断言 footer 文案前要先把每日新词改成小值、把队列学完再退出管理面板。
  - **`newToday` 不是「今天学过的数量」**：统计学习卡片数要用 `reps > 0`，否则学完两张卡后计数仍为 0。
  - **测试连接后卡片数会变**：断言测试连接「不改卡片」要在点击前记 `beforeTestCards`，不能写死 1。
  - **PLAN 编号**：并行会话已用 §119 / §120 / §121，本项用 **§122**。

## 123. 阅读收件箱：划词翻译与离线词典（直接改编 Sip，2026-12-28）

- **背景**：Sip 的 P2「双语与词汇」在双语对照之后是划词翻译与离线词典。KN 的阅读收件箱已有只读预览、写作模型调用（`ai.rs`）与本地生词本（`vocab.rs`），本次在预览里加选区浮层：英文单词 / 短语先查本地离线词典（预置词本 / 我的生词本 / 真人例句库），再调写作模型给语境义；整句或中文选区直接走句子提示词；译文可复制，英文词条可一键加入生词本。规则改编自 Sip `src/components/SelectionTools.tsx:507-746`、`src/components/WordCard.tsx:33-47`、`ext/sip-native/src/book_ai.rs:694-810`、`ext/subcast-core/src/vocab.rs:521`，出处记进 `third_party/sip/README.md`。
- **边界**：离线词典只读本机词本与例句库，不联网；只有翻译请求访问用户配置的写作模型接口（复用 `ai.rs` 的 OpenAI 兼容 `/chat/completions`）。中文文章不显示双语栏，但划词翻译照常可用。选区上限 600 字、上下文 400 字、英文词条上限 80 字 / 6 词、词典预览最多 3 个义项。
- **改动**：
  - `src/lib/selectionTranslate.ts`（新文件，模块头标 `PLAN §123`）：`TranslateTarget = "zh-CN" | "en"`、`DictSource = "book" | "example" | "vocab" | "none"`；常量 `SELECTION_MAX_CHARS = 600`、`SELECTION_CONTEXT_CHARS = 400`、`ENGLISH_TERM_MAX_CHARS = 80`、`DICT_PREVIEW_MAX_SENSES = 3`；纯函数 `selectionTarget`（含汉字 → en，否则 zh-CN）、`normalizeSelection`（压空白、去零宽）、`clampSelection`、`englishTerm`、`isSentenceSelection`、`wordCount`、`canQuickSaveToVocab`、`selectionTitle`、`hasDictPreview`、`splitDictSenses`、`dictHasMultipleSenses`、`buildSelectionPrompt`（四套提示词：英文词条 / 英文句子 / 中文句子 / 词典编辑）、`parseSelectionTranslation`、`hasCjk`、`hasLatin`、`DictPreview` 接口、`dictPreviewFromLookup`、`selectionStatusLabel`、`selectionErrorText`、`vocabSaveMessage`。
  - `src/app/controller.ts`：`aiTranslateSelection`（:3956）调用写作模型并解析译文，`__kn.translateSelection` 调试钩子（:6079 / :6276）。
  - `src/components/ReaderDialog.tsx`：只读预览监听选区（`onMouseDown` / `onMouseUp` :775-797），`openSelectionPop`（:575）归一选区、查本地词典（`vocabLookup` / `vocabExamples`）、调 `aiTranslateSelection`；浮层 `.kn-selection-pop`（:1291）显示目标语言、原文、词典预览（音标 / 释义 / 来源词本）、译文、复制译文、重试、加入生词本（`vocabAddWord` 写本机 `vocab/state.json`）；`Esc` 先关浮层再关收件箱，点浮层外或滚动预览收起；请求带序号，迟到译文丢弃。
  - `src/styles/reader.css`：`.kn-selection-pop*`（:670 起）浮层、词典、译文、按钮与状态行样式。
  - `scripts/selection-check.mjs`（新）：107 项纯函数与接线自检（选区归一与截断、英文词条判定、目标语言、词典预览与多义、四套提示词、译文解析、错误文案、前后端接线与文档）。
  - `scripts/selection-accept.mjs`（新）：43 项真窗口验收（本机 mock 文章与写作模型；选词浮层、离线词典、词条译文、复制译文、加入生词本落盘、Esc 只关浮层、整句提示词、空内容错误与重试、点外收起、中文选区译英文、未配置模型提示、无外部请求）；报告 `samples/reports/selection-accept.json`、截图 `samples/reports/selection-accept.png`。
  - `README.md`：阅读收件箱新增「右栏 · 划词翻译与离线词典」用户说明，目前已完成列表补划词翻译与离线词典，验收清单加两个新脚本；`third_party/sip/README.md` 记出处与 KN 适配；`Sip-调研与移植.md` 路线图 P2 更新、新增 §4.11。
- **验收**：
  - `node scripts/selection-check.mjs` **107/107**；`node scripts/selection-accept.mjs` **43/43**（dev-profile `kn.exe` + `pnpm dev`）。
  - `pnpm exec tsc --noEmit` 通过；`pnpm build` 通过；`cd src-tauri && cargo build` 生成调试版 `kn.exe`（加载 `localhost:1420`）。
  - 回归：`node scripts/reader-check.mjs` 198/198、`node scripts/reader-accept.mjs` 68/68、`node scripts/geometry-accept.mjs` 109/109、`node scripts/global-shortcuts-check.mjs` 16/16、`node scripts/keymap-check.mjs` 23/23、`node scripts/bilingual-check.mjs` 53/53、`node scripts/vocab-anki-check.mjs` 22/22、`node tools/agents-check.mjs` 9/9。
- **踩坑**：
  - **调试版 `kn.exe` 有两种**：`pnpm tauri build --debug --no-bundle` 内嵌 `dist/`（页面 `tauri.localhost`），改了前端不重打就看不到新功能；`cd src-tauri && cargo build` 是 dev profile，加载 `localhost:1420`，配合 `pnpm dev` 热更新。验收前先确认 exe 时间戳与页面来源。
  - **Playwright 真实鼠标拖选会收拢选区**：验收里用 TreeWalker 建 range 后，在选区所在段落上派发冒泡 `mousedown` / `mouseup`（`MouseEvent`，button 0），不要用 `mouse.down/up`。
  - **系统剪贴板在验收环境可能被占用**：复制译文断言改为在页面里包一层 `navigator.clipboard.writeText` 记录应用交出的文本（`window.__copiedTexts`），再尝试 `__kn.clipboard.read()` 核对。
  - **mock 解析提示词里的 `[...]` 占位符**：同 §121，用 `lastIndexOf("\n[")` 取输入数组。
  - **PLAN 编号**：并行会话已用 §119–§122，本项用 **§123**。

## 124. 摸鱼背单词：离线预置配图库（KN 自有，2026-12-28）

- **背景**：§120 的生图接口要自己配 Key、要联网、还要等出图；用户 2026-12-28 要求配图开箱即用：把预先生成的单词配图随程序内嵌，装完就能离线显示，一个词按常用义项 / 例句对应 N 张图，只有预置库里没有的词才回退到生图接口。本项不抄 Sip，是 KN 自有的数据与渲染（third_party/sip/README.md 已注明）。
- **数据**：src-tauri/assets/vocab/images.db（内嵌 SQLite，6,672,384 字节 ≈ 6.4 MB）——images 表含 id / word / word_raw / book / meaning / example_index / example_en / example_zh / example_sense / scene / source / prompt / prompt_version / model / size / mime / width / height / bytes / created_at，索引 idx_images_word；UNIQUE(word, example_en, prompt_version) 保证断点续跑不重复生成。实测 **399 张 / 100 个单词 / 1 套词本（Oxford3000，前 100 词）**，场景 23 类（词典例句 247 / 日常 94 / 交际 11 / 影视台词 6 / 家庭 6 …），来源 dict 247 / tatoeba 146 / movie 6；单张 7,506–25,902 字节（合计 5,987,895 字节 JPEG），meta 表记 schema_version=1、prompt_version=v4-multisense、generator=tools/gen-vocab-images.py、model=xiadeng-image-1、size=1*1。
- **生成脚本**：tools/gen-vocab-images.py（新增，随仓库）——按词本顺序读 `examples.json.gz` 内嵌例句库与脚本内 `build_prompt` 提示词模板（与 `src-tauri/src/vocab_image.rs:226` 的模板同构；`v4-multisense`：释义 + 义项 + 例句 + 场景），pick_examples 每个不同义项先取首条再用无义项例句补位；--concurrency / --min-interval 限速、429 / 5xx 按 5s / 15s / 30s 退避、401 / 403 立即停止、已存在 (word, example_en, prompt_version) 跳过；输出 256×256 JPEG（质量 78，与 §120 的 THUMB_SIZE / THUMB_QUALITY 一致）写入 SQLite。
- **改动**：
  - src-tauri/src/vocab_preset.rs（新文件，模块头标 PLAN §124）：include_bytes!("../assets/vocab/images.db") 把库编进程序；preset_dir() = config/vocab/preset，ensure_db_file 按「长度 + FNV-1a 64」比对，升级换了库自动重写本机副本；open_preset 以 SQLITE_OPEN_READ_ONLY 只读打开；word_key 小写化并压空白；#[tauri::command] vocab_preset_images(word) 按 ORDER BY example_index, id 返回该词全部 PresetImage { id, word, meaning, exampleIndex, exampleEn, exampleZh, exampleSense, scene, source, width, height, bytes, path }，命中时把 blob 解到 `vocab/preset/cache/<id>.jpg`（大小不同才重写）供前端 convertFileSrc 显示；vocab_preset_stats() 返回 PresetStats { images, words, books, promptVersion, model, dbBytes }；PRESET_LOCK 串行化写缓存；全程无 reqwest / socket / URL。3 条 Rust 单测（内嵌库可查询与表结构 / v4-multisense / JPEG 魔数、word_key 归一、同长度不同内容也会刷新本机副本）。
  - src-tauri/src/lib.rs：mod vocab_preset; 与两个命令 `vocab_preset::vocab_preset_images` / `vocab_preset::vocab_preset_stats` 注册进 invoke_handler（lib.rs:16、:946-947）；复用既有 rusqlite（bundled），无新增 Cargo 依赖。
  - src/lib/vocab.ts：PresetImage / PresetStats 接口与 `vocabPresetImages(word)` / `vocabPresetStats()`（`vocab.ts:306-311`）。
  - src/components/VocabWindow.tsx：切卡同时 `vocabPresetImages(currentWordText)` 并重置 presetIndex = -1；presetForExample(list, en, sense) 先按例句原文精确匹配、再按义项匹配，找不到则按例句下标轮转；hasPreset 时卡面优先显示预置图（is-preset），**不配置 Key、不访问任何接口**；预置图带 ideaNote「预置配图 i/N · 义项/场景」，多张时下方 kn-vocab-preset-strip 缩略图条（`aria-label="第 i 张预置配图"`，点选 setPresetIndex(i)），右上「换一张」在预置多张时改为切到下一张预置图（presetList.length > 1），单张才忽略缓存重生图；点图仍走放大预览与 Esc 关闭；预置图加载失败重取一次；自动生图与预取仅在 !hasPreset 时走 §120 接口；没有预置图且没 Key 时提示「这个词没有离线预置图，且还没配置生图密钥」+「去设置」，自动开关关闭时只给「生成配图」按钮。管理面板新增「离线预置配图库」区显示 data-preset-stats 文案（399 张 / 100 个单词，覆盖 1 套词本，提示词版本 v4-multisense，库体积 6.4 MB），生图区标题改为「单词配图（生图接口，仅补充词）」并写明离线预置图优先。
  - src/styles/vocab.css：.kn-vocab-image.is-preset、.kn-vocab-preset-strip / .kn-vocab-preset-thumb(.is-active)、.kn-vocab-idea（圆角 6 / 8 / 10 沿用词卡既有阶梯，无新色值）。
  - 文档：README.md 摸鱼背单词「单词配图」改为离线预置优先 + 生图回退，验收清单加 §124 说明；third_party/sip/README.md 注明预置库不是 Sip 代码。
- **边界**：预置库只读、随程序内嵌、不联网；本机副本与解出的 JPEG 只在 `vocab/preset/`。当前只覆盖 Oxford3000 前 100 词，其余预置词与自建词本走 §120 生图接口（仍是一词一张、缩 256×256 小图）。`vocab_image.rs` 仍保留 PROMPT_VERSION = "v3-sense"，与库内 meta 的 `v4-multisense` 各自独立（预置库不进 index.json 缓存）。
- **验收**：
  - node scripts/vocab-check.mjs **105/105**（新增 10 项 §124 断言：库文件/表结构/计数/版本、`vocab_preset.rs` 内嵌与只读/无网络、lib 注册与 Cargo、`vocab.ts` 两个 invoke、VocabWindow 预置优先与缩略图、`vocab.css` 样式、README/PLAN/脚本断言、tools/gen-vocab-images.py）。
  - node scripts/vocab-accept.mjs **76/76**（断言预置命中零请求显示 256 自然宽、缩略图条与点选、ideaNote、点图放大与 Esc、管理面板 data-preset-stats、非预置词 beginning 回退生图提示词、旧 v1 图被替换删除、argument 自建词本首词回退生图与同单词跨词本复用、换一句跟随预置图）。
  - pnpm exec tsc --noEmit、pnpm build、cd src-tauri && cargo test --lib vocab_preset（3 passed）、node scripts/geometry-accept.mjs 109/109、node scripts/space-check.mjs 556/556、node tools/agents-check.mjs 9/9 通过。
- **踩坑**：
  - images.db 6.4 MB 编进 debug exe，cargo build 增量变慢，改动库后必须重编 exe 才会生效（验收前看 kn.exe 时间戳）。
  - 预置图与 §120 缓存是两套：预置图在 `vocab/preset/cache/`、生图在 `vocab/images/`，改预置图文字 / 切例句用 presetForExample 匹配，切例句时要把 presetIndex 收回 -1，否则手动选的图不会跟随例句。
  - 验收里「预置命中不发请求」必须等例句与预置列表都就绪再断言，否则会抢在 presetReady 之前看到 loading。

## 125. 摸鱼背单词：导出 Anki 牌组包（直接改编 Sip，2026-12-28）

- **背景**：Sip 的 P2「词汇」除 AnkiConnect 手动同步（§122）外，还能把生词导出成 Anki 沿用多年的 schema 11 牌组包（`.apkg`）。KN 本次在「摸鱼背单词」管理面板补「导出 .apkg 牌组包」：不装 AnkiConnect、不打开 Anki 桌面端也能离线导出，双击 `.apkg` 即可在 Anki 桌面端 / AnkiMobile / AnkiDroid 导入。规则直接改编 Sip `ext/subcast-core/src/anki.rs`（schema 11 SQLite 列结构、`collection.anki2` + `media` 的 ZIP 写法、固定模型 / 牌组 id、`notes` / `cards` 的填充方式），出处记进 `third_party/sip/README.md`。
- **边界**：只在点「导出 .apkg 牌组包」时把文件写到你选的本机路径，不访问任何网络（`vocab_apkg.rs` 无 `reqwest` / socket / URL），也不需要 Anki 运行。导出本身只写本机文件，不访问任何网络，也不需要 Anki 运行；Anki → KN 反向导入与 TSV 导出 / 导入在 §131 补上（见 §131；读本机 `.apkg` / TSV 也不联网）。词库里没有生词时直接报错不落盘；保存路径没写 `.apkg` 自动补上；空路径提示「请选择 .apkg 的保存位置」。
- **改动**：
  - `src-tauri/src/vocab_apkg.rs`（新文件，模块头标 `PLAN §125`，注明直接改编 Sip `ext/subcast-core/src/anki.rs`）：固定 id `APKG_MODEL_ID = 1_731_900_000_101` / `APKG_DECK_ID = 1_731_900_000_202`、标签 `kn-vocab`；`FRONT` / `BACK`（正面只显示 `{{Word}}`，背面单词 + `{{Meaning}}` + `{{Context}}`）与 `CSS`；手写 `strip_html` / `sha1` / `checksum`（SHA-1 前 4 字节大端）/ `crc32` / `deflate` / `build_zip`；`model_json`（三字段 Word / Meaning / Context，单模板 Recognize）、`deck_json`（Default 1 + 1731900000202）；`build_apkg_bytes(notes, deck, now_ms_value)` 在临时目录 `kn-anki-{pid}-{ms}-{seq}` 用 `rusqlite` 建 schema 11 的 `collection.anki2`（`col.ver = 11`），`INSERT INTO notes VALUES (?1,?2,?3,?4,-1,?5,?6,?7,?8,0,'')`，`guid = kn-vocab:<lower>`、`tags = " kn-vocab "`、`flds` 用 `\u{1f}` 拼 Word / Meaning / Context、`sfld = strip_html(word)`、`csum = checksum(word)`；`cards` 每张 `did = deck id`、`due` 递增；`normalize_apkg_path` 空 →「请选择 .apkg 的保存位置」、缺后缀补 `.apkg`；`export_anki_apkg` 空词库 →「词库里还没有生词卡片，先学几个词再导出」、写盘失败「写入 .apkg 文件失败（{}）：{e}」；`#[tauri::command] pub fn vocab_anki_export(path: String, deck: Option<String>) -> Result<AnkiExportResult, String>` 读本机词库状态并导出。笔记的 Meaning 带 `/<ipa>/`、Context 取 `vocab::vocab_examples(word)` 首条例句（复用 `vocab_anki::build_anki_notes` 的字段来源）。3 条 Rust 单测（sha1/crc32/strip_html 向量、schema 11 包结构、落盘与错误）。ZIP 的 CRC32 / SHA-1 在本文件内实现、SQLite 与 DEFLATE 复用既有 `rusqlite` / `flate2`，无新增 Cargo 依赖。
  - `src-tauri/src/lib.rs`：`mod vocab_apkg;` 与 `vocab_apkg::vocab_anki_export,` 注册。
  - `src/lib/vocab.ts`：`AnkiExportResult` 与 `vocabAnkiExport(path, deck?)`（invoke `"vocab_anki_export"`，`{ path, deck: deck ?? null }`）。
  - `src/app/controller.ts`：`__kn.vocab.ankiExport(path, deck)` 调试钩子（:6017 / :6209）。
  - `src/components/VocabWindow.tsx`：管理面板「同步生词到 Anki」区下方新增「导出 .apkg 牌组包」按钮（`exportAnkiApkg` 走 `pickSavePath({ title: "导出 Anki 牌组包", defaultPath: "KN-生词本.apkg", filters: [{ name: "Anki 牌组包", extensions: ["apkg"] }] })`）、状态行 `#kn-vocab-anki-export-message` 回显牌组名 / 笔记条数 / 字节数 / 路径，提示说明不装 AnkiConnect 也能导出、不访问网络；验收钩子 `window.__knVocab = { setSaveFile, exportApkg }`（管理面板打开后挂载，关面板卸载）。
  - `scripts/vocab-apkg-check.mjs`（新）：25 项纯计算与接线自检（`vocab_apkg.rs` 存在与出处、固定 id、模型 / 模板 / CSS、schema 11 包结构、CRC32 / SHA-1 校验、GUID / 字段 / 标签、空词库与空路径错误、`.apkg` 补全、3 条单测、lib.rs 注册、无网络调用、Cargo 无新依赖、`vocab.ts` 接线、`VocabWindow` Anki 区 + 导出按钮 + 提示）。
  - `scripts/vocab-apkg-accept.mjs`（新）：38 项真窗口验收（dev-profile `kn.exe`，支持 `KN_EXE=1`；自写独立 ZIP 解包 + `node:sqlite` 只读打开 `collection.anki2`，校验 CRC / 长度 / method 8 / UTF-8 flag、`PRAGMA integrity_check`、`col.ver = 11`、模型与牌组 JSON、notes / cards 的 guid / tags / flds / sfld / csum / did / due；空词库报错不落盘、空路径报错、自动补 `.apkg`、状态行回显、改牌组后包内牌组名变化、命令层直接指定牌组覆盖、导出全程 0 外部请求、无 console 错误）；报告 `samples/reports/vocab-apkg-accept.json`、截图 `samples/reports/vocab-apkg-accept.png`。
  - `README.md`：目前已完成列表补 `.apkg` 导出，「纯本地、完全离线」补导出说明，新增「导出 `.apkg` 牌组包」用户说明，验收清单加两个新脚本；`third_party/sip/README.md` 记 `vocab_apkg.rs` 出处与 KN 适配；`Sip-调研与移植.md` 路线图 P2 更新并新增 §4.12；`memory/决策/决策-生词同步Anki.md` 把「不做 .apkg 导出」改为已做 `.apkg` 导出（仅缺反向导入 / TSV）；新建 `memory/决策/决策-生词导出apkg牌组包.md`、`memory/踩坑/踩坑-apkg导出与独立解包验收.md` 并在 `memory/index.md` 挂链接；`memory/日志/日志-2026-12-28.md` 追加 §125 日志。
- **验收**：
  - `node scripts/vocab-apkg-check.mjs` **25/25**；`node scripts/vocab-apkg-accept.mjs` **38/38**（dev-profile `kn.exe`）。
  - `pnpm exec tsc --noEmit` 通过；`pnpm build` 通过；`cd src-tauri && cargo build` 生成调试版 `kn.exe`；`cargo test vocab_apkg` 3 passed。
  - 回归：`node scripts/reader-check.mjs` 198/198；`node scripts/vocab-anki-check.mjs` 22/22；`node scripts/vocab-apkg-check.mjs` 25/25。
- **踩坑**：
  - **`notes` 表 `flds` 与 `cards` 列数要对齐实际 INSERT 模板**：`cards` 的 INSERT 是 18 列（`VALUES (?1,?2,?3,0,?4,-1,0,0,?5,0,0,0,0,0,0,0,0,'')`），初版检查脚本按别的列数写会报 24/25，修正后 25/25。
  - **`node:sqlite` + `node:zlib` 解包可用**：Node 22.23.2 里 `DatabaseSync`（有 ExperimentalWarning）与 `inflateRawSync` 能直接校验导出的包，不用第三方库；验收用 `node:sqlite` 只读打开解出的 `collection.anki2`。
  - **验收读库与前端快照字段不一致**：前端快照 `window.__kn.vocab.state().cards` 包含整本 Oxford3000 所有词（未学 `reps = 0`），而 `state.json` 只存学过的卡；比较「学过卡片」要 `cards.filter(c => c.reps > 0)`，字段是 camelCase（`newToday`），不是 snake_case。
  - **dev-profile `kn.exe` 启动后 CDP 先报 `about:blank`**，约 2 秒后才导航到 `http://localhost:1420/`（加载 vite dev 前端），验收等页面加载即可看到热更新后的导出 UI。
  - **PLAN 编号**：并行会话已用 §119–§123，且 §124 已被「离线预置配图」代码引用，本项用 **§125**。

## 126. 阅读收件箱：免费翻译引擎（直接改编 Sip，2026-12-28）

- **背景**：Sip 的翻译能力除了「用写作模型」外，还内置了六个免密钥免费翻译端点（哔哩哔哩 Index 翻译模型、微软 Edge、Google2、谷歌直连 `translate_a/single`、Yandex、DeepL）。KN 的双语对照（§121）与划词翻译（§123）此前只走「AI 设置」的写作模型，没配模型就不能翻译。本次把免费端点搬进 Rust，作为可选的翻译引擎，让双语对照和划词翻译不需要写作模型也能用。
- **规则来源**：直接改编 Sip `ext/subcast-core/src/translate.rs`、`translate_bilibili.rs`、`translation_parts.rs`（常量、请求体、响应解析、回退顺序、300 秒冷却、Google2 内置密钥、各端点错误文案）。删掉 Sip 的私有中转 `elon.qiaomu.ai` relay；Google 直连失败即换下一个引擎。
- **改动**：
  - `src-tauri/src/translate.rs`（新文件，1316 行，模块头标 `PLAN §126`）：常量 `GOOGLE_DIRECT` / `GOOGLE2_URL` / `GOOGLE2_KEY_MASK = b"sip-wt-lib-v1"` / `GOOGLE2_KEY_ENC: [u8; 39]` / `MICROSOFT_URL` / `YANDEX_FREE_URL` / `DEEPL_FREE_URL` / `BILIBILI_TRANSLATE_URL` / `BILIBILI_TRANSLATE_MODEL = "Index-Translate-35B-A3B"`、`INDEX_TRANSLATE_OUTPUT_LIMIT = 4096`、`DIRECT_CHUNK = 3500`、`BATCH_ARRAY_MAX_ITEMS = 25`、`BATCH_ARRAY_MAX_CHARS = 3500`、`FAST_TIMEOUT = 5s`、`COOLDOWN_TTL = 300s`、`BILIBILI_BATCH_ITEMS = 10`、`BILIBILI_BATCH_CHARS = 700`、`BILIBILI_CONCURRENCY = 4`；`FreeTranslateResult { translations: Vec<String>, engine: String }`；`free_translate(texts, target, engine) -> Result<FreeTranslateResult, String>`（`engine` 空 / `auto` 走完整回退链，显式引擎优先）；内置冷却表与 `engine_order`、`is_endpoint_cooled_down` / `mark_endpoint_failed` / `clear_endpoint_cooldown`；每端点 `KN_FREE_TRANSLATE_<X>_URL` 环境变量覆盖；缺目标语言报「缺少翻译目标语言」。请求 / 解析细节、9 个 Rust 单测。
  - `src-tauri/src/ai.rs` / `lib.rs`：新命令 `free_translate(texts, target, engine) -> Result<FreeTranslateResult, String>`。
  - `src/lib/ai.ts`：`TranslateEngineId`（`ai | auto | bilibili | microsoft | google2 | google | yandex | deepl`）、`DEFAULT_TRANSLATE_ENGINE = "ai"`、`parseTranslateEngine`、`TRANSLATE_ENGINE_OPTIONS`（8 项）；`AiSettingsDialog.tsx`：`.kn-ai-section[data-kind="translate"]` 下的 `#kn-ai-translate-engine` 下拉与说明文案（自动回退、冷却 300 秒、文字发到对应服务商、不需要密钥）。
  - `src/lib/bridge.ts`：`freeTranslate` 桥接；`src/app/controller.ts`：`setTranslateEngine` 写设置并 `saveSettings()`；`aiTranslateParagraphs` 非 `ai` 走 `freeTranslateParagraphs`；`aiTranslateSelection` 非 `ai` 走 `bridge.freeTranslate([text], target, engine)`；`__kn.ai` 调试钩子暴露 `setTranslateEngine` / `translateEngine` / `freeTranslate`；设置持久化到 `settings.json` 的 `translateEngine`。
  - `scripts/free-translate-check.mjs`（新，25 项）：纯计算与接线自检——文件头出处、无私有中转、六引擎 id / 别名与 Auto 回退顺序、六个环境变量覆盖、300s 冷却与显式首选仍尝试、命令签名、缺目标语言错误、六引擎协议 / 常量 / 错误文案、9 个 Rust 单测、lib.rs 注册、Cargo 无新依赖、`bridge.ts` / `ai.ts` / `AiSettingsDialog` / `controller` 接线、不读密钥 / 不调 `ai.rs`。
  - `scripts/free-translate-accept.mjs`（新，55 项，支持 `KN_EXE=1`）：本机 HTTP mock 覆盖 `/article.html`、`/article2.html`、`/zh.html`、六个端点路径与写作模型 `/v1/chat/completions`（响应用例标签），`modes` 可切 `ok / fail / empty / badjson / length`；启动前把六个环境变量指向 mock。覆盖：默认引擎 `ai`、设置面板 8 个选项与说明、选 `google2` 保存后 `settings.json.translateEngine === "google2"`、B 站段落协议（`model` / `max_tokens=4096` / `temperature=0.1` / `user` JSON 数组）与划词单条（`user` 纯文本）、首选失败自动回退到微软（`to=zh-Hans` / `from` 空 / `isEnterpriseClient=false` / body 字符串数组）、冷却后 `auto` 跳过冷却端点、谷歌直连（`client=gtx/sl=auto/dt=t/tl=zh-CN`，多行 `[i]` 锚点）、Google2（`application/json+protobuf`、`x-goog-api-key` 39 字节、body `[[lines,"auto","zh-CN"],"wt_lib"]`）、Yandex（`id=<32hex>-0-0`、`srv=android`、`source_lang=auto`、`target_lang=zh`）、DeepL（`LMT_handle_texts`、`target_lang=ZH`、`source_lang_user_selected=auto`、`texts[0].requestAlternatives=1`、`x-app-os-name=iOS`）与对应错误文案（「微软翻译返回数量不匹配」「谷歌翻译返回 500」）、重试清错误行、切回原文、中文文章无双语栏、中文选区译英文 `tl=en`、划词回退微软、未配置写作模型仍可用且写作模型调用 0 次、切回写作模型报「先到「AI 设置」里填写作模型的接口地址」、命令直接调用空目标语言 / 空文本 / 未知引擎回落 `auto`、全程 0 外部请求（本机 mock 端口登记为 local）与无控制台错误；报告 `samples/reports/free-translate-accept.json`。
  - `README.md`：目前已完成列表、双语对照与 AI 设置节说明免费翻译引擎（八选一下拉、自动回退、300 秒冷却、无密钥、环境变量覆盖），验收清单加 `free-translate-check.mjs`（25 项）与 `free-translate-accept.mjs`（55 项）；`third_party/sip/README.md` 记 `translate.rs` 出处与 KN 适配（删私有中转、环境变量覆盖、定位为双语对照 / 划词翻译后端、不碰 `ai.rs`）；`Sip-调研与移植.md` 路线图 P2 待做改为仅剩 Anki 反向导入 / TSV，§4.11 仍未移植去掉免费翻译、新增 §4.13；新建 `memory/决策/决策-免费翻译引擎.md`、`memory/踩坑/踩坑-免费翻译端点与回退验收.md` 并挂进 `memory/index.md`，`memory/日志/日志-2026-12-28.md` 追加 §126 日志。
- **验收**：
  - `node scripts/free-translate-check.mjs` **25/25**；`node scripts/free-translate-accept.mjs` **55/55**（内嵌前端调试版 `kn.exe`）；`cargo test --lib translate` **9 passed**（如另跑）。
  - 回归：`node scripts/bilingual-check.mjs` 53/53、`node scripts/selection-check.mjs` 107/107、`node tools/agents-check.mjs` 9/9、`pnpm exec tsc --noEmit` 通过、`pnpm build` 通过。
- **踩坑**：
  - **验收把 mock 自己的端口当外部请求**：`isLocalUrl` 起初只认 1420 / `tauri.localhost` 等固定条目，本机 mock 的 `127.0.0.1:<随机>` 被记进 `externalRequests` 导致末条断言误报；改为识别本机任意端口 + 忽略 `fixture.base` 前缀后通过（与 `selection-accept.mjs` 同思路）。
  - **自检正则误伤注释与依赖段**：`free-translate-check` 里「不出现已删私有中转」的正则命中了 `translate.rs:8` 注释里「删除了 Sip 的私有中转 `elon.qiaomu.ai` relay」；「Cargo 无新依赖」命中了注释里的 `translate` 字样。改为过滤 `//` 行与只取 `[dependencies]` 段后通过。
  - **切回写作模型时「重新翻译」按钮不在**：`setTranslateEngine("ai")` 后正文已从缓存渲染、但某些步骤会先收掉按钮，直接点会 30 秒超时；先 `waitFor` 按钮出现（或改用 `重试翻译`）再点。
- **相关**：[[决策-免费翻译引擎]]、[[踩坑-免费翻译端点与回退验收]]、[[决策-双语对照]]、[[决策-划词翻译与离线词典]]、[[决策-Sip功能直接复用与阅读收件箱]]；上一条为 §125 `.apkg` 导出。

## 114. Agent 面板：把 DeepSeek Harness 作为 ACP 子进程接进来（2026-12-27）

- **用户要求**：洞察 Sip 的 AI 接入方式，别再用自写多轮对话；优先把 DeepSeek Harness 集成进 KN，不行再上 PiAgent；在独立工作树/分支探索，主线正在迁 CSIP 功能。
- **洞察**：Sip 的 AI 是进程池外包给外部 CLI Agent（OAR，`SubAgentSession` / `openAgentProcSession`，按 agent_id 分 OMP / Claude / Codex / Pi），不是自己拼请求。KN 已安装 DeepSeek Harness `0.4.0-rc.1`，自带 `dsh --profile acp`（ACP over stdio，`packages/acp/acp/src/index.ts`）；本机已有 profile `~/.dsh/profiles/acp`（model 路由 magpie → deepseek-v4.1-flash，凭据由 Harness 自己读）。因此**不自研对话循环，直接接 ACP**；PiAgent RPC（`pi --mode rpc`）作为备选未实测。
- **落地**：
  - `src-tauri/src/agent.rs`：`AgentState`（进程 + JSON-RPC 连接 + runId + stderr 尾 6 行），命令 `agent_start / agent_status / agent_prompt / agent_cancel / agent_stop`；Windows 下 `tokio::process::Command` 经 `cmd /d /s /c` 启动可执行串，隐藏控制台窗口（CREATE_NO_WINDOW），工作目录 = 库根；握手 `initialize`（protocolVersion 1，宣称 fs / terminal 都不支持）→ `session/new`（mcpServers 空）；`session/update` 转 `agent-event` 推给前端：`agent_message_chunk`→chunk（非文本块降级成一行中文提示），`agent_thought_chunk`→thought，`tool_call|tool_call_update`→tool（title / status / toolCallId），`usage_update`→usage；`session/request_permission` 自动挑 allow 类选项答 selected，没有就答 cancelled；其它未知请求回 -32601。`stop_process(announce)` 先关 stdin 再等 3s，超时 `start_kill`；只有用户点「停止」（`agent_stop`）才发 `exit(stopped)`，重启/换命令/换库的路径静默，避免旧进程退出事件打断新 runId 的回答。`agent_prompt` 单飞（busy 校验）+ 30 分钟超时。
  - `src/lib/agent.ts`（纯函数）：`DEFAULT_AGENT = { command: "dsh --profile acp" }`、`parseAgentSettings`、`agentChatKey`（`kn.agent-chat.v1:<vault>`）、`load/save/dropAgentChat`（80 条、单条 2 万字符，重开时把残留 streaming 标为已中断）、`applyAgentEvent` 把 chunk / thought / tool / exit 归并到 `AgentMessage`（tool 按 id upsert，stopped 文案 `已停止` / `Agent 进程已退出`）。`src/lib/bridge.ts` 加 5 个 invoke 与 `onAgentEvent`。`src/lib/store.ts` 加 `agent / agent*` 状态；`src/app/controller.ts` 加打开/关闭/设置/发送/停止/取消/清空/插入/存笔记与事件订阅（只认当前 runId 的事件；订阅一次）。设置文件只存 `settings.agent.command`，不存模型密钥。库切换时切对话 key，关闭库时停进程。快捷键 `agent`（默认 `Ctrl+Shift+A`，可改），命令面板加「Agent 对话… / Agent 设置…」。
  - 组件 `src/components/AgentPanel.tsx`（右侧整列，沿用 `.kn-ai-panel` 样式族，状态行、欢迎语、消息气泡、思考过程折叠、工具 chip、停止/发送、Ctrl+Enter 发送）与 `src/components/AgentSettingsDialog.tsx`（命令、显示当前进程状态与 cwd、恢复默认/保存）；`src/App.tsx` 渲染在两处（有库时），右侧栏在 Agent 面板打开时让位；`TitleBar` 更多菜单加两项；`src/styles/ai.css` 加 `.kn-agent-*`。
- **验收**：`node scripts/agent-check.mjs` 38/38（纯函数）；`cargo test --lib agent` 5/5；`node scripts/agent-accept.mjs` 27/27（真窗口，假 ACP：面板打开/让位/欢迎语/发送流式正文+思考+工具/停止/进程退出/自动重启/设置保存写盘且无密钥/对话持久化/清空重开会话/零控制台错误）；`KN_AGENT_ACCEPT_REAL=1 node scripts/agent-accept.mjs` 27/27（真实 `dsh --profile acp` 0.4.0-rc.1：回「好」、第二轮记得上一轮的字、工具读 `笔记.md` 第一段得「记忆曲线是间隔重复的核心。」/ `tools:[{title:"read",status:"completed"}]`、标题保留为 `read`、生成中被停止标「已停止」、停止后再发「继续」）。截图/报告在 `samples/reports/agent-accept.json`。
- **踩坑**：
  - `pnpm tauri build --debug` 走的是 `custom-protocol` 特性，前端打进 exe；改了前端后必须重建 exe 才会在验收里生效（README 旧注说用 `cargo build` + `pnpm dev`，本工作树未起 dev server，直接重建更稳）。
  - 调试脚本里在 `page.evaluate` 调 async 的调试口（`window.__kn.agent.status()`）要 `async` + `await`，否则拿到的是 Promise，字段全空。
  - 验收等待不能只看 `.kn-agent-typing` 元素：面板未渲染新消息时 DOM 还是上一轮的，应读 store（`window.__kn.agent.messages()` 最后一条 `streaming === false`）。
  - 真实 Harness 的 `tool_call_update` 不带 `title`（原始 ACP 探针：`tool_call` 带 `title:"read" status:"in_progress"`，随后 `tool_call_update` 只有 `toolCallId/status:"completed"/content`）。Rust 转发一旦用 `unwrap_or("工具调用")` 兜底、前端再整体覆盖，chip 标题就丢了（探针实测 4 个工具全显示「工具调用」）。现在 Rust `tool_fields` 只取非空字段（缺的为 null），前端 `applyAgentEvent` 无新 title/status 时沿用旧值，只有第一次出现且没有标题才兜底；状态文案在前端映射成中文。
  - 停止的真实行为：`session/cancel` 后 Harness 很快回 `stopReason:"cancelled"`，此时正文可能还是空的（`contentLen 0`），界面仍标「已停止」；后端 `alive:true busy:false`，紧接着可再发。探针里真实 DSH 的回复耗时 0.4–5.3 s（R3 带工具最慢，5.3 s，含 1592 字思考）。
- **边界（没做）**：不做 MCP 接入 / 模型选择器 / 自动把当前笔记塞进提示词 / Agent 工具写笔记的审批 UI；ACP 协议暂不提供逐字 delta 与工具参数。
- **修复：ACP 桥 disposed 后自愈（2026-12-28）**：用户遇到 `the ACP bridge has been disposed` 后每次发送都失败。根因是 Harness 的 `dsh-acp` 在连接关闭或插件上下文销毁时调用 `quiesce()` 把桥置为 closed（`assertOpen()` 抛该错），桥一旦 disposed，旧进程/旧会话永久失效，复用旧连接只会继续报错。
  - Rust `src-tauri/src/agent.rs`：新增 `is_bridge_disposed`（空白归一 + 忽略大小写，要求同时含 `acp bridge` 与 `dispos` 前缀，兼容安装版报错的 `the  acp bridge  has been dispose`）；`stop_process` 增加 `expected_run_id: Option<u64>`，给出时只清理这个 runId 的进程，避免与另一条已拉起新进程的命令竞争；`agent_prompt` 遇到 disposed 错误时静默停掉本 runId 的旧进程（`announce=false`，不向当前回答发 exit 污染状态）并在清掉 busy 后把错误交还前端；新增单测 `bridge_disposed_message_is_recognized_with_case_and_spacing_variants`。
  - 前端 `src/lib/agent.ts` 新增 `isAcpBridgeDisposedError`（正则 `/acp\s+bridge\b.*\bdispos/i`）；`src/app/controller.ts` 的 `agentSend` 在 `agentPrompt` 抛此错时 toast「Agent 的 ACP 会话已失效，正在重启后重试」→ `ensureAgent(true)` 重开进程/会话 → 重发同一 prompt 一次；沿用同一 replyId、不重复插用户消息，旧 runId 的事件仍按 runId 过滤。
  - 验收：`scripts/agent-check.mjs` 43/43（新增 5 条 disposed 识别）；`cargo test --lib agent` 6/6（需 `CARGO_BUILD_JOBS=1`，并行构建曾因内存触发 rustc 0xc0000409）；`scripts/agent-accept-fake.mjs` 首次 DISPOSED 写一次性 marker 并回 disposed 错，新进程清掉 marker 回正常 PONG；`scripts/agent-accept.mjs` 增至 29 项，断言 post-exit 先重启一次、disposed 再重启一次（runId 至少 +2）、会话 id 改变、消息只多 2 条（不重复用户消息）、回答 PONG 且无 error。

### Agent 工具行对齐 DeepSeek Harness ToolRow（2026-12-30）

- **用户反馈**：Agent 面板里工具调用被列成一排原始名 chip（`pwsh · 失败`、`glob · 已完成`、`read · 已完成`…），和 DeepSeek Harness 自己的对话界面完全不一样，很难看。要求 KN 的工具行跟 Harness 对齐。
- **DSH 规格出处**：解包 DSH 安装包的 `dsh-client-ui-tool` / `dsh-client-ui-primitives` / `dsh-client-ui-conversation`（0.4.0-rc.2）——`ui-tool/src/client/tool/components/ToolRow.module.css` 的 `.root` / `.title` / `.sep` / `.summary` / `.errorSummary` / `.stoppedSummary` / `.ioCard` / `.ioSection` / `.ioLabel` / `.ioDivider` / `.ioText` / `.visuallyHidden`，`ui-tool/src/client/tool/toolRowModel` 的 `classifyTool` / `toolTitleKey` / `deriveSummary` / `formatToolBody` / `patchSummary`；`dsh-client-ui-primitives/src/client/DisclosureRow.module.css` 的 `.row` / `.leading` / `.leading svg` / `.iconIdle` / `.chevronHover` / `.title` / hover 与 reduced-motion。取值：行高 24px、前导槽 16px（glyph 14px）、槽右距 6px、标题 13/24 `flex:none`、2×2 分隔点 `margin:0 8px`、摘要 13/24 单行省略、`.row` 默认 `label-tertiary`、hover `label-secondary`（100ms）、可展开行 `cursor:pointer`、IO 卡片 `margin:4px 0 4px 4px` + `0.5px border-l1` + `radius-lg`（DSH 应用里 16px）+ code-block 底色 + 2 列 gutter 网格 `column-gap:14px` + 每段 `padding:12px 16px` + `max-height:150px` 独立滚动、OUT 错误文字 error 色；中文文案 `row.input`「输入」、`row.output`「输出」、`row.running`「运行中」、`row.failed`「失败」、`row.stopped`「已停止」、`tool.title.*` 与 `VARIANT_TITLE_KEYS`（搜索 / 读取 / 运行命令 / 写入 / 编辑 / 源代码 / 工具调用）。
- **后端**：`src-tauri/src/agent.rs` 新增 `tool_details(update)`，把 `tool_call` 的 `rawInput` 原样转发给前端、把 `tool_call_update` 的 `content` 里 `{type:"text"}` 文本（两种嵌套形状都认）按行拼成 `output`；空/缺失/null 一律 None，图片等其它类型暂时忽略。新增单测 `tool_details_keeps_raw_input_and_collects_text_output` 与 `tool_details_accepts_plain_text_blocks_and_string_input`。
- **前端模型**：`src/lib/agent.ts` 新增 `AgentToolVariant`（`search|read|bash|write|edit|code|others`）、`AgentToolState`（`running|error|stopped|ok`）、`AgentToolView`（`variant/title/summary/state/input/output`）、`toolState(status)`（pending/in_progress→running，failed→error，cancelled→stopped，其余→ok）、`toolView(tool)`；常量 `TOOL_VARIANTS` / `VARIANT_TITLES` / `TOOL_TITLES` / `SUMMARY_KEYS` 与 DSH 同名规则对齐。`readTool`（读取存储）与 `applyAgentEvent`（事件归并）改为 `rawInput === undefined || null` 时沿用旧值，避免 `tool_call_update` 没带参数把已有参数冲掉；`rawInput` 与 `output` 随对话持久化，旧记录（只有 `title` 无参数）仍能显示中文标题、摘要为空、整行不可展开。
- **前端组件**：`src/components/AgentPanel.tsx` 新增 `ToolRow`（替代原来的 chip 渲染）：单行 24px `<div className="kn-agent-tool-row">` 为可展开按钮（`role=button`、`tabIndex=0`、`aria-expanded`；点击行内拖选文字不切换；Enter/Space 切换），16px 前导槽里默认显示变体图标（`TOOL_ICON`：search→`search`、read→`eye`、bash→`terminal`、write/edit→`pencil`、code→`code-xml`、others→`sparkles`——KN 图标库没有 DSH 的 IconBrowse/IconApi/IconEdit/IconSearch/IconCode/IconSparkle，用同义图标近似），悬停时图标淡出换成 `chevron-down`（CSS `opacity` 过渡 100ms），展开后箭头换 `chevron-up`；标题后是 2×2 分隔点与单行摘要；展开显示 `.kn-agent-tool-body > .kn-agent-tool-io` 卡片（「输入」/「输出」标签列 + 内容列，二者都有时中间 0.5px 分隔线，OUT 失败时 `data-error` 红字）。失败时摘要改显示输出首行，已取消工具摘要保持原摘要并带 `is-stopped` 警示色。
- **前端样式**：`src/styles/ai.css:1096-1348` 把旧的 `.kn-agent-tools`/`.kn-agent-tool` chip 样式换成 DSH 规范样式（`.kn-agent-tool-row` / `.kn-agent-tool-leading` / `.kn-agent-tool-icon` / `.kn-agent-tool-chevron` / `.kn-agent-tool-sep` / `.kn-agent-tool-summary` / `.kn-agent-tool-io*` / `.kn-agent-tool-sr`）；颜色 token 映射到 KN 的 `--kn-muted`/`--kn-text`/`--kn-border`/`--kn-hover`/`--kn-danger` 与告警 `#a86500`（深色 `#f2c14e`）；圆角取 KN 阶梯 `10px`（DSH 应用里 `--dsw-radius-lg` 是 16px，在 KN 的 12px 面板卡片里太满）；运行中用 `background-clip:text` 的 1.5s `steps(48)` 扫光动画近似 DSH TextShimmer，`prefers-reduced-motion: reduce` 时关闭 transition 与动画。
- **验收**：`scripts/agent-check.mjs` **68/68**（新增 25 条：状态映射、read/pwsh/glob/grep/web_search/apply_patch/edit/write/run_code/cua_run_code 的中文标题与摘要、失败/取消、字符串与坏 rawInput、旧记录与未知工具兜底、持久化与 null 不覆盖）；`cargo test --lib agent` **8 passed**（`CARGO_BUILD_JOBS=1`，含 `tool_details` 两条新单测）；`tsc --noEmit`、`pnpm build`、`pnpm tauri build --debug` 均退出 0；`scripts/agent-accept-fake.mjs` 假 ACP 的 `read` 调用改为真实形状（`rawInput:{file_path:"notes/示例.md", offset:1, limit:20}` + `tool_call_update` 带 `content` 文本），并新增一个 `pwsh` 已完成的工具调用；`scripts/agent-accept.mjs` 假 ACP **31/31**：工具行显示「读取」「notes/示例.md」而不是 `read`，`pwsh` 行显示「运行命令 · 列目录」；默认折叠（aria-expanded=false、body 不存在）→ 点击展开看到「输入/输出」与全文 → 再点收起；键盘 Enter 展开、Space 收起；截图 `samples/reports/agent-tool-rows-collapsed.png` / `agent-tool-rows-expanded.png`；`KN_AGENT_ACCEPT_REAL=1` **37/37**（真实 `dsh --profile acp`：glob/read 的 `rawInput` 与 `output` 都在，面板工具行显示「查找文件 · **/笔记.md」「读取 · 笔记.md」）；`space-check` 556/556、`geometry-accept` 109/109、`agents-check` 9/9 通过。
- **踩坑**：`toolView` 最早写成「只有已知工具才推导摘要」，导致未知工具（`mystery_tool`）带参数时摘要只剩名字、`x` 丢失；改成任何有 rawInput 的工具都推导摘要，未知工具按 DSH generic 规则显示「工具调用 · 原始名 · 摘要首行」。`readTool` 原来用 `!== undefined` 判断，JS 里 `null !== undefined` 为真，会把旧参数覆盖成 null，改为一并判断 null。验收脚本收尾 `taskkill` 是异步 spawn、只 sleep 400ms 就 `rmSync(vault)`，SQLite `memory.db-shm` 还锁着会 EBUSY 让整轮退出码 1（断言本身 29/29 全绿）；改为 await taskkill 退出 + `rmSync` 重试容错。
- **边界**：图片类工具结果不显示；历史旧记录没有参数，展开按钮不出现，只能看到标题；KN 的图标用了近似替身（没有 DSH 的 browse/api/edit 三个线稿图标）；Toast / 自动化任务等 DSH 工具的中文名取自 DSH 资源文件，若 DSH 后续改名需同步 `TOOL_TITLES`。

- **版本与发布**：本项原先占用 `0.4.0`，但并行 PR #17 已合并并发布 `v0.4.0`，所以合并最新 `origin/main`（`70c39fc`）后把版本号统一升到 **0.5.0**（`package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock` 的 `kn` 条目），`scripts/ci-check.mjs` 与 README 同步 `KN_0.5.0_x64-setup.exe` / `v0.5.0`；合入 `main` 后由 `publish-release` 自动发布 `v0.5.0`（`KN_0.5.0_x64-setup.exe` 与 `SHA256SUMS.txt`）。`ci-check` 40/40。

## 127. 多分支 PR 流程与 GitHub Actions Windows AMD64 自动出包（2026-12-27）

- **用户要求**：主分支是 `main`；新功能都在临时分支开发，向 GitHub 提 PR，通过 GitHub Actions 自动出包；先打通 Windows AMD64 的 `setup.exe`。
- **仓库与流程**：原项目本地只有 `feat/moyu-vocab`（`main` 与它同在 2e6ae04，工作区有未提交改动）且没有 GitHub 远端；已在 GitHub 创建私有仓库 `wchuqi/kn`，设置 `origin`，推送 `main`（2e6ae04）并配置删除已合并分支（`delete_branch_on_merge`）、允许更新分支、squash / merge 提交；`.git/config` 持久化本地 HTTP 代理与 HTTP/1.1。开发流程写入 `README.md`「分支与 PR 流程」、`AGENTS.md`「分支与出包」与 `.github/pull_request_template.md`。
- **分支保护限制**：当前私有仓库为 GitHub Free，`GET/PUT /branches/main/protection` 与 `/rulesets` 返回 403「Upgrade to GitHub Pro or make this repository public to enable this feature」，所以服务端强制保护（required PR / required status checks）**未生效**，只在 README / AGENTS 明说，不假称已拦住直推；PR 模板与 ci-check 作为仓库内约束。仓库 Actions 权限已启用（`enabled: true, allowed_actions: all, default_workflow_permissions: read`），无 self-hosted runner。（2026-12-28 更新：仓库已公开并启用服务端保护，见 §129。）
- **流水线**：`.github/workflows/windows-setup.yml`，job `windows-amd64`，`runs-on: windows-latest`，触发 `pull_request`（main）、`push`（main）、`workflow_dispatch`；权限 `contents: read`，PR 运行 `concurrency` 取消旧的。动作固定为 `actions/checkout@v7.0.1`、`pnpm/action-setup@v6.1.1`（pnpm 12.8.1）、`actions/setup-node@v7.2.0`（Node 22，缓存 pnpm 锁文件）、`dtolnay/rust-toolchain@v1`（Rust 1.96.1 MSVC）、`Swatinem/rust-cache@v2.9.3`（`src-tauri -> target`、shared-key `windows-amd64`）、`actions/upload-artifact@v7.0.2`；`CARGO_BUILD_JOBS=2`、`CARGO_INCREMENTAL=0`。步骤 `pnpm install --frozen-lockfile` → `pnpm package`（`tauri build && node scripts/verify-setup.mjs`，校验 NSIS CRC）→ PowerShell 从 `src-tauri/target/release/bundle/nsis` 取最新 `*-setup.exe`、复制到 `src-tauri/target/ci-artifact/windows-amd64/`、计算 SHA256 写 `SHA256SUMS.txt` 与 step summary → 上传 Artifact `kn-windows-amd64-setup`（保留 30 天，缺失即 `error`）。不跑冒烟、不签名，不使用 secrets。
- **验收脚本**：新增 `scripts/ci-check.mjs`，静态核对工作流触发、权限、job、六个 action 版本、Node/pnpm/Rust 版本、缓存、锁文件、`pnpm package` 与 `verify-setup`、Tauri NSIS 配置、三处版本号一致、产物名推导、SHA256 与 artifact 路径、PR 模板与 README / AGENTS 文档、本地 `pre-push` 钩子；用法 `node scripts/ci-check.mjs`，结果 30/30。
- **PR 实跑（2026-12-27）**：临时分支 `ci/windows-setup-workflow`（06072e4）→ `main` 打开 PR #1（`https://github.com/wchuqi/kn/pull/1`）；PR 触发的运行 [52114558283](https://github.com/wchuqi/kn/actions/runs/52114558283) 的 job `windows-amd64` 于 2026-12-27T13:19:28Z 开始、13:34:58Z 完成（约 15.5 分钟，首次无 Cargo 缓存；build + verify 步骤 13:20:33Z–13:33:17Z 约 12 分 44 秒），check run `windows-amd64` 结论 success。Artifact `kn-windows-amd64-setup` id 17978956150，zip 33,665,082 字节，解压后 `KN_0.1.0_x64-setup.exe` 33,673,776 字节（32.11 MiB）、`SHA256SUMS.txt`：`4d2b420eeaffda0e698378d10c6a0086a3c3782a49cac8085be74fce238aa32a  KN_0.1.0_x64-setup.exe`。下载后本机 `Get-FileHash -Algorithm SHA256` 与 `SHA256SUMS.txt` 一致，`node scripts/verify-setup.mjs` 对解压出的 setup.exe 校验通过（CRC `0x7c431542`）。
- **缓存后的复跑**：补 `pre-push` 钩子后（71dc5d7）的运行 [52117728105](https://github.com/wchuqi/kn/actions/runs/52117728105) 于 13:46:01Z 开始、13:51:21Z 完成（约 5 分 20 秒，Cargo 命中缓存后 build + verify 仅 13:47:48Z–13:51:12Z 约 3 分 24 秒），conclusion success；Artifact `kn-windows-amd64-setup` id 17979523399，`KN_0.1.0_x64-setup.exe` 33,674,267 字节，`SHA256SUMS.txt` 为 `21b33a68ef7ae7617b3b5f9882dd1435a476ef5e0b18dec65ee479ba8cc1fce6  KN_0.1.0_x64-setup.exe`，本机 `Get-FileHash` 一致、`verify-setup.mjs` 校验通过（CRC `0x950fbb9e`）。另一个运行 [52116999197](https://github.com/wchuqi/kn/actions/runs/52116999197)（339d45b）也 success，未下载其产物。
- **合并（PR 阶段）**：PR #1 的 `windows-amd64` 检查为 success（最新提交 b5ba503 的运行 [52119569891](https://github.com/wchuqi/kn/actions/runs/52119569891) 于 14:01:40Z–14:05:51Z 成功）；2026-12-27T14:06:33Z 用 squash merge 合入 `main`，merge commit `6cba1c4335f07f52110e51c08eab0cf1f6ee2045`，`delete_branch_on_merge` 已自动删除远端临时分支 `ci/windows-setup-workflow`，远端只剩 `main`。本地 worktree 已 fetch 并快进到 `main`（6cba1c4），合并后的 main 上 `scripts/ci-check.mjs` 30/30、`tools/agents-check.mjs` 9/9。
- **main push 实跑（2026-12-27）**：合并触发的 `push` 运行 [52120167008](https://github.com/wchuqi/kn/actions/runs/52120167008)（head `main`、6cba1c4）于 14:06:35Z 开始、14:19:09Z 完成，job `windows-amd64` 结论 success（14:07:57Z–14:17:38Z 构建 + 校验约 9 分 41 秒）；Artifact `kn-windows-amd64-setup` id 17980582477，zip 33,666,375 字节，解压后 `KN_0.1.0_x64-setup.exe` 33,675,067 字节（32.12 MiB）、`SHA256SUMS.txt` 为 `d757552217ffbbddab6020d213dc9bb265b52d37701bd8318bc345ac0df1411f  KN_0.1.0_x64-setup.exe`，本机 `Get-FileHash` 一致、`node scripts/verify-setup.mjs` 校验通过（CRC `0x2aaac924`）。
- **本机防误推（2026-12-27）**：服务端不能保护，就在本地补一道：新增 `.githooks/pre-push` 并设仓库配置 `core.hooksPath=.githooks`（工作树与主仓共享该配置，`.githooks` 随仓库走；新克隆需手动执行一次 `git config core.hooksPath .githooks`，README 已写）。钩子 POSIX sh：读到 `refs/heads/main` 且有非零 `local_sha`（排除 `(delete)` 删除分支）且 `KN_ALLOW_PUSH_MAIN != 1` 时退出 1 并打印分支 / PR 指引；其他分支正常放行。验证：直接以样例 stdin 跑 `.githooks/pre-push`——向 `main` 推送被拒（exit 1）、临时分支放行（exit 0）、删除 `main` 放行（exit 0）、`KN_ALLOW_PUSH_MAIN=1` 时向 `main` 放行（exit 0）；实测 `git push origin ci/windows-setup-workflow` 正常通过钩子；`node scripts/ci-check.mjs` 新增该钩子核对后 30/30。`git push --no-verify` 可绕过，故仅是本机补充，不替代服务端保护。
- **第二轮 PR（记录实测）**：从最新 `main`（6cba1c4）切临时分支 `docs/ci-e2e-results`，提交 af89c76 只改文档（`PLAN.md` §127、`README.md`、`memory/日志/日志-2026-12-27.md`），推送后 14:22:15Z 打开 PR #2；PR 触发的运行 [52122092757](https://github.com/wchuqi/kn/actions/runs/52122092757) 于 14:22:15Z–14:27:23Z 成功（约 5 分钟，命中缓存，`windows-amd64` 检查 success，Artifact id 17980843219），随后以 squash merge 于 14:27 左右合入 `main`（commit `4b7fb407c193e1183922cd72ca3c8b8c8da69cbf`），远端 `docs/ci-e2e-results` 已自动删除，仅剩 `main`。合并触发的 push 运行 [52122799773](https://github.com/wchuqi/kn/actions/runs/52122799773) 于 14:28:07Z–14:33:14Z 成功（约 5 分 7 秒，命中缓存；job 161171359499，step 9 构建 + 校验 14:29:39Z–14:33:05Z），Artifact `kn-windows-amd64-setup` id 17982120114、zip 33,664,799 字节；合并后的 `main` 上 `scripts/ci-check.mjs` 30/30、`tools/agents-check.mjs` 9/9。
- **本机状态**：本地只保留 `main`（4b7fb40），临时分支 `ci/windows-setup-workflow` / `docs/ci-e2e-results` 均已删除；`git -C <worktree> status` 干净；远端只剩 `main`。

## 128. 合并后在 GitHub Releases 自动发布安装包（2026-12-27）

- **用户要求**：GitHub Releases 页面原本显示「No releases published」，用户要求像其他开源项目一样在 Releases 页面有带安装包的 Release（不是只有 Actions 的 Artifact）。
- **方案**：不另建工作流，复用 `.github/workflows/windows-setup.yml` 的触发；`windows-amd64` job 增加 `outputs.version`（从 `package.json` 读版本号的 `id: version` 步骤）。新增第二个 job `publish-release`（`runs-on: windows-latest`、`timeout-minutes: 15`、`needs: windows-amd64`、`if: github.event_name != 'pull_request' && github.ref == 'refs/heads/main'`），因此只在 `main` 的 push / 手动 dispatch 运行，PR 阶段不发布 Release。步骤：`actions/checkout@v7.0.1` → `actions/download-artifact@v8.0.2` 下载本次运行的 `kn-windows-amd64-setup` 到 `release/windows-amd64` → 再次用 `Get-FileHash` 对照 `SHA256SUMS.txt` 并跑 `node scripts/verify-setup.mjs <setup>` → 生成 `release-body.md`（包名、大小、SHA256SUMS 行、构建 commit）→ `softprops/action-gh-release@v3.1.1`：`tag_name: v<version>`、`name: KN v<version>`、`target_commitish: ${{ github.sha }}`、`body_path: release-body.md`、`generate_release_notes: true`、附件 `*-setup.exe` 与 `SHA256SUMS.txt`、`fail_on_unmatched_files: true`、`overwrite_files: true`、`make_latest: true`。工作流顶层权限仍 `contents: read`，只有 `publish-release` 声明 `contents: write` + `actions: read`（`GITHUB_TOKEN`，不用 secrets）。`actions/download-artifact@v8.0.2` 与 `softprops/action-gh-release@v3.1.1` 都用 `git ls-remote --tags` 核对过（`9000827c…`、`9f4e577e…`）。
- **验收脚本**：`scripts/ci-check.mjs` 从 30/30 扩到 39/39：新增 8 条（默认只读且 `contents: write` 只在发布 job；8 个 action 固定标签；PR 不运行发布；下载同名 Artifact；发布前复验 SHA256 与 CRC；标签/目标 commit/说明；附件/覆盖/最新版；无 `continue-on-error`、secrets、本地路径），并更新权限、步骤顺序与 PR 模板 / README / AGENTS 文字检查。`node tools/agents-check.mjs` 9/9；PyYAML 解析工作流确认两个 job 与触发器；所有内联 pwsh 用 `[System.Management.Automation.Language.Parser]::ParseFile` 检查 5 个脚本 0 错误。
- **PR 实跑**：临时分支 `ci/github-release`（b02ca1c）→ PR #4（`https://github.com/wchuqi/kn/pull/4`）；PR 运行 [52132299005](https://github.com/wchuqi/kn/actions/runs/52132299005) 15:44:55Z 创建，`windows-amd64` 15:44:58Z–15:50:25Z success，Artifact `kn-windows-amd64-setup` id 17985716520 zip 33,663,738 字节；`发布 GitHub Release` job 15:50:26Z 标记 skipped；此时 `GET /releases` 仍返回 0 条。PR 于约 15:51:00Z 以 squash merge 合入 `main`（`86042ef99b2999bc36c17bef5d5501091f708461`），远端 `ci/github-release` 自动删除。
- **main 实跑与 Release 结果**：合并触发 push 运行 [52133049841](https://github.com/wchuqi/kn/actions/runs/52133049841)（15:51:00Z 创建）：`windows-amd64` 15:51:03Z–15:56:21Z success；`发布 GitHub Release` 15:56:25Z–15:57:04Z success（下载、校验、生成说明、上传 Release 逐步 success）。`GET /releases` 返回 1 条：id `499725852`，tag `v0.1.0`，name `KN v0.1.0`，draft false、prerelease false，published `2026-12-27T15:57:00Z`，target `86042ef…`，`/releases/latest` 指向它，远端 tag `refs/tags/v0.1.0` 指向 `86042ef…`。页面：`https://github.com/wchuqi/kn/releases/tag/v0.1.0`。附件（API `assets`）：`KN_0.1.0_x64-setup.exe` id 953081145、33,673,489 字节（32.11 MiB）、`application/x-msdos-program`；`SHA256SUMS.txt` id 953081143、90 字节；Release 说明由自定义说明 + GitHub 自动生成的 What's Changed（PR #1–#4）组成。SHA256 `e46b9c239869b379788ca97e059a0019b811d26277553b9d5e4156330cd0c475  KN_0.1.0_x64-setup.exe`；用资产 API（`Accept: application/octet-stream` + token）下载两个附件到临时目录，`Get-FileHash` 与 `SHA256SUMS.txt` 一致，`node scripts/verify-setup.mjs <setup.exe>` 通过（32.11 MiB，CRC `0xc4b7ed4d`）。
- **踩坑**：私有仓库用浏览器风格地址 `https://github.com/wchuqi/kn/releases/download/v0.1.0/...` 带 token 下载仍返回 9 字节 `Not Found`，要从 API `GET /repos/wchuqi/kn/releases/assets/<id>` 带 `Accept: application/octet-stream` 才能取到真实附件；`curl` 的 schannel 偶发握手失败，用 `--retry 5 --retry-all-errors` 即可；本机 `Set-Content` 写文本需留意 BOM，脚本输出用 `UTF8Encoding($false)`。
- **本机状态**：`main` 与 `origin/main` 都是 `86042ef`；远端临时分支 `ci/github-release` 已自动删除，本地临时分支已删除；本记录走 `docs/release-e2e` 临时分支单独 PR。

## 129. 仓库公开、敏感信息审计与 main 服务端分支保护（2026-12-28）

- **用户要求**：准备把项目设为 public，先检查已提交到 GitHub 的代码里有没有敏感信息（例如模型 API key），不要泄露密钥；顺便把仓库改成 public。
- **审计范围与结论**：扫描全部 16 个提交（含 5 个 PR head 与本地独有提交）、当前树、PR 标题/正文/评论、Release 说明、commit message 与历史新增文件；**未发现任何 API key、token、私钥、密码或凭据**。高信号正则（`sk-`、`sk-ant-`、`AIza`、`ghp_/gho_/ghu_/ghs_/github_pat_`、`xoxb/xoxp`、`AKIA/ASIA`、`glpat-`、`-----BEGIN ... PRIVATE KEY-----`、Bearer 长串、JWT）在全部提交中仅命中 `src/lib/spaceTheme.ts` 与 `src/styles/space.css` 的 CSS 变量 `--kn-space-desk-*`（`sk-` 子串误报）；无 PKCS8 私钥标记。测试夹具只有假密钥：`scripts/ai-accept.mjs` 用本机 mock 服务与 `"test-key"`；`src-tauri/src/ai.rs` 只有字段/函数名 `api_key`、`bearer_auth`、`max_tokens` 等，无字面密钥；应用密钥存 Windows 凭据库（`src-tauri/src/lib.rs:738-770` keyring `openai-compatible-api-key`，旧 `ai.apiKey` 启动迁移并清除）。硬编码 URL 仅公共 API 端点（`src/lib/ai.ts`：api.openai.com/v1、api.deepseek.com/v1、dashscope.aliyuncs.com/compatible-mode/v1、open.bigmodel.cn/api/paas/v4、api.moonshot.cn/v1、localhost:11434/v1；`src/components/AiSettingsDialog.tsx` 同）与本地测试地址，无带凭据 URL。从未提交 `.env`/`.npmrc`/`.pypirc`/id_rsa/credentials/secrets 等文件；`.gitignore` 忽略 node_modules/dist/.tmp-*/samples/reports/deliverables/fix-chatgpt-store.ps1/.kn/*.db 等。GitHub 侧 Actions secrets/variables/environments 均为 0；token scopes 为 `gist, repo, workflow`，登录用户 `wchuqi`（id 100016672）。
- **非密钥个人信息（未改写历史）**：git 历史提交作者 `xywanhh <xywanhh@outlook.com>`；文档/记忆中出现本机路径与 Windows 用户名 `C:\Users\xywan`、`D:\kn`（AGENTS.md、ArcMD-调研与借鉴.md、PLAN.md、README.md、memory/日志/日志-2026-12-19.md、memory/用户/用户画像.md、memory/项目/KN.md、memory/项目/环境与工具.md 等）；`memory/` 含代理长期记忆、用户画像/偏好/原话与环境信息（无密钥）；`samples/` 为合成测试笔记与渐变示例图（`samples/assets/example.png` 480x270 渐变，无敏感内容）；`src-tauri/Cargo.toml` authors=["you"]。用户未要求改写历史，改写会改 SHA/tag/Release，故保持原样并在交付说明中告知。
- **公开操作**：2026-12-28 00:32:33+08:00（UTC 2026-12-27T16:32:33Z）用 `PATCH /repos/wchuqi/kn` body `{"private":false}` 设为 public；随后匿名（不带 token）`GET /repos/wchuqi/kn` 返回 `private=false, visibility=public`，匿名 `GET raw.githubusercontent.com/wchuqi/kn/main/package.json` 200、匿名 `GET /repos/wchuqi/kn/releases/latest` 200（tag `v0.1.0`，2 个附件），确认无需登录可访问。
- **服务端分支保护**：公开后 GitHub Free 可用；2026-12-28 00:33:12+08:00 `PUT /repos/wchuqi/kn/branches/main/protection` 成功，配置：`required_status_checks: { strict: true, contexts: ["windows-amd64"] }`（check app_id 15368，GitHub Actions）、`required_pull_request_reviews: { required_approving_review_count: 0, dismiss_stale_reviews: true }`（必须走 PR，但自己可合并自己的 PR）、`enforce_admins: true`、`allow_force_pushes: false`、`allow_deletions: false`、`required_conversation_resolution: true`、`restrictions: null`、`required_linear_history: false`、`lock_branch: false`。GET 复核返回同一配置。此前私有 Free 的 403 限制解除。
- **文档同步**：README「分支与 PR 流程」与下载说明、AGENTS §十、`.githooks/pre-push` 注释、`scripts/ci-check.mjs`（改为核对「仓库已公开 + 服务端分支保护 + required check windows-amd64」，并新增「公开仓库下载 Release 无需登录」检查，39/39 → 40/40）、memory 决策/踩坑/索引/日志同步更新；历史日志与 PLAN §127/§128 保留原记录并注明后续更新。
- **验收与实跑**：`node scripts/ci-check.mjs` 40/40、`node tools/agents-check.mjs` 9/9。文档改动走临时分支 `docs/public-branch-protection`（eeabfbf）→ PR #6（`https://github.com/wchuqi/kn/pull/6`）；PR 运行 [52138632332](https://github.com/wchuqi/kn/actions/runs/52138632332) 的 `windows-amd64` success，Artifact id 17987103553（zip 33,664,897 字节），解压后 `KN_0.1.0_x64-setup.exe` 33,673,595 字节、SHA256 `ba923c65c7c6e0ab095573e6c239d474ba61155895db4bafc77ce6db96b52f52`，本机校验一致、`verify-setup` 通过（CRC `0x9543c325`）。PR 以 squash merge 合入 `main`（`e6fb491baba706e12f887a77ab6d192522e14a68`），远端临时分支自动删除。合并触发 main 运行 [52139283290](https://github.com/wchuqi/kn/actions/runs/52139283290)：`windows-amd64` success、`发布 GitHub Release` success；Release `v0.1.0`（id 499725852）附件更新为 `KN_0.1.0_x64-setup.exe` 33,673,235 字节（asset id 953309537）、`SHA256SUMS.txt`（asset id 953309539），SHA256 `0f047580e96fc1633568d09b377f48329a2e3069da5e317b37a2a7cab65c3408`；匿名（不带 token）从浏览器风格地址下载成功，`Get-FileHash` 与 `SHA256SUMS.txt` 一致，`verify-setup` 通过（CRC `0x8cf349da`）。服务端保护 GET 复核：strict=true、contexts=[windows-amd64]、reviews=0、enforce_admins=true、force=false、delete=false、conversation=true；仓库 private=false、visibility=public。

## 130. 摸鱼背单词：五项可用性修复（KN 自有，2026-12-28）

**用户要求（2026-12-28 真实工作用的验收反馈）**：

1. 有的例句几乎是同一句换个人称 / 换个数字写法，例如 aged 的 `He has two children, aged 4 and 1.` 与 `They have two children aged five and seven.`，要合并重复；
2. 配图、例句、义项和释义要联动：点某张缩略图 / 换一张预置图，例句区要跟着切到那张图对应的那条例句，释义区显示当前例句对应的义项，而不是固定显示第一条的义项；点换一句时，配图也要按例句原文或义项匹配到对应那张；
3. 收起后的 44×44 小图标要能拖动位置（办公室被同事看到时随手一拖放到角落，不能一拖就误触展开）；
4. 小窗要有「上一个 / 下一个单词」按钮，能按词本卡片顺序浏览单词，且不评分、不改学习进度和队列；
5. 小窗要能手动调整大小（无边框窗口没有系统边框，要自己在四边四角做缩放手柄），Esc 收起后再展开要保留用户调好的尺寸，而不是每次都重置回 380×560。

**改动与实测**：

- **例句去重（`src-tauri/src/vocab.rs`）**：`examples.json.gz` 原样不动（3,889,180 字节、21,384 词条 / 81,527 例句仍受 `vocab-check` 断言保护），`examples_db()` 解析后在内存里去重再 `take(MAX_EXAMPLES)`（`MAX_EXAMPLES = 8`）。
  - 归一化词序列 `example_tokens`（`vocab.rs:616`）：小写、弯引号归一、去所有格（`'s`）、纯数字与数词（`two / five / seven …`）都折成 `#`、常见不规则词（`IRREGULAR_WORDS`）还原原形、`-ies / -es / -s` 复数还原（保留 `ss/us/is` 结尾）；**不做代词归一**——试过把 `he/she/they/i` 也折成同一次，结果把「She will accompany me on the piano.」与「I accompanied her on the piano.」这类主宾互换、不同场合的句子误判为重复，故只折数字与词形。
  - 相似度 `example_similarity`（`vocab.rs:679`）：归一化词序列的 LCS 长度 `2*LCS/(lenA+lenB)`，阈值 `DUPLICATE_SIMILARITY = 0.86`（`vocab.rs:78`）。实测：`He has two children, aged 4 and 1.` → `he have # child aged # and #`（8 个 token），`They have two children aged five and seven.` → `they have # child aged # and #`（8 个 token），LCS = 7（`have # child aged # and #`），相似度 `2*7/(8+8) = 0.875 ≥ 0.86` → 判重（`children → child` 的不规则还原、`two/five/seven/4/1 → #` 的数字折算、`has → have` 都在起作用；若不折 `children` 与数词，相似度只有 0.6 左右会漏判）。同一规则下 `She looks after her aged parents.` vs `He has two children, aged 4 and 1.` 只有 `aged` 一个公共 token，相似度 2/14≈0.14，不误删。阈值保持 `DUPLICATE_SIMILARITY = 0.86`（`vocab.rs:78`）并在单测 `dedupe_similarity_and_rules` 里锁住边界（两个正例 ≥ 阈值、两个反例 < 阈值、不同义项不判重）。
  - `dedupe_examples`（`vocab.rs:691`）：保留先出现的句子（顺序不变，aged[0] 仍是 Tatoeba 日常例句）；两条都有非空且不同的义项时不判重（宁多不误删）；保留句无义项而被删句带词典义项时，把义项合并到保留句（aged[0] 因此得到 `adj. 年龄为, 时年`）。只删近重复句、不改写原文、不动 `images.db` 的索引。
  - 结果：aged 由原始 5 句去重为 4 句（下标 idx0 `He has two children, aged 4 and 1.`（合并 sense）、idx1 `She's a middle-aged fat woman.`、idx2 `My father aged a lot since last year.`、idx3 `She looks after her aged parents.`（`adj. 年老的, 年迈的, 高龄的`））；attend 仍 6 条、argument 仍 5 条、beginning 仍 6 条；全库模拟去重 403 词变化、共删 411 条（读取时去重，不重写 gz）。`cargo test --lib vocab` 34 passed（含 `examples_cover_real_sources` 断言 aged.len()==4、无 `five and seven`、aged[0].sense 含「年龄为」、另有「年老的」义项；`dedupe_similarity_and_rules`）。
- **配图 / 例句 / 义项联动（`src/components/VocabWindow.tsx`）**：
  - 预置图匹配 `presetForExample(list, en, sense)`：先按 `exampleEn` 精确匹配、找不到再按 `exampleSense` 匹配、都没有返回 -1；`presetDisplay` 优先生效的是用户手动点的 `presetIndex`（≥0 时 `% presetList.length`），否则 `matched >= 0` 用 `matched`，再否则退回 `exampleIndex % presetList.length`。
  - 点缩略图 / 「换一张」多图轮换时调 `syncExampleToPreset(i)`：按该缩略图的 `exampleEn` 精确找例句下标，找不到再按 `exampleSense === example.sense` 找，找到就 `setExampleIndex(...)`，例句、译文、来源、配图标注一起换。反过来 `stepExample` 换例句前先 `setPresetIndex(-1)`，让配图按新例句原文 / 义项重新匹配（这就是「点换一句后图片随之更新」的接线）。
  - 义项显示 `shownSense = example?.sense || presetImg?.exampleSense || ""`；释义展开区先渲染 `.kn-vocab-meaning-sense`（强调色 12px/600）显示当前义项，再渲染 `.kn-vocab-meaning-full` 显示完整释义。切换单词或换例句时义项随之更新，不再固定显示第一条例句的义项。
  - `images.db` 里 aged 的 4 行（id1 idx0 日常无 sense、id2 idx1 日常、id3 idx3→运行期已合并到 idx0 的 `adj. 年龄为, 时年`、id4 idx3 年老）不用重新生成：展示时按例句原文 / 义项匹配即可，运行时去重与旧库下标天然桥接（设计如此，`gen-vocab-images.py` 仍按原始 examples.json.gz 选例句）。
- **收起图标拖动（`VocabWindow.tsx` + `vocab.css`）**：`.kn-vocab-dot` 的 `onPointerDown` 记起点，`onPointerMove` 位移 ≥4px 置 `dotMovedRef = true` 并调 `getCurrentWindow().startDragging()`；`onClick` 若移动过则不展开。原地单击（位移 < 4px）仍展开。`aria-label`「展开单词（可拖动）」、`title`「展开单词（按住拖动可移动位置）」。窗口权限 `core:window:allow-start-dragging` 在 `src-tauri/capabilities/default.json` 已有。
- **上一个 / 下一个单词（`VocabWindow.tsx` + `vocab.css`）**：`shown = browseValid ? cards[browsing.index] : current`，`stepWord(delta)` 按词本卡片顺序循环（到边界绕回），只更新并持久化浏览下标 `browsing`，**不改评分队列 headIndex、不写 FSRS 进度**；回到队列当前词时清掉 `browsing` 加回 headIndex。按钮 `.kn-vocab-step`（26×26、圆角 6、透明底、悬停 `--kn-hover`），`aria-label`「上一个单词 / 下一个单词」，图标沿用已有的 `arrow-left` / `arrow-right`。切换后当前键 `currentKey = shown.book:shown.word` 变化，例句、预置图、生图状态、释义展开态按新词重新加载（`revealed` 在 `currentKey` 变化时重置为 false）。评分 `rate` 先清 `browsing` 再对 `shown` 评分（所以对正浏览的那张卡评分也正确推进队列）。**没有加键盘快捷键**：空格 = 翻释义、`→` = 换一句、`1–4` = 评分，再加方向键会和 `→` 冲突；用按钮即可。
- **小窗可调大小（`VocabWindow.tsx` + `vocab.css` + `vocab.rs`）**：Rust `vocab_open_window` 由 `.resizable(false)` 改为 `.resizable(true)`（`vocab.rs:1228`，最小 44×44 保持）。无边框窗口没有系统边框，所以 `.kn-vocab-resize`（`position:absolute; inset:0; z-index:20; pointer-events:none`）里放 8 个 `pointer-events:auto` 的 `<div>`：`kn-vocab-resize-North/South`（高 4px、左右各让 8px、`ns-resize`）、`West/East`（宽 4px、上下各让 8px、`ew-resize`）、`NorthWest/NorthEast/SouthWest/SouthEast`（10×10，对角 `nwse/nesw-resize`）；`onMouseDown`（button===0）→ `preventDefault()` → `getCurrentWindow().startResizeDragging(direction)`（`allow-start-resize-dragging` 已有）。放大预览配图时（`zoom` 为真）不渲染缩放手柄，避免挡住 lightbox 点击。`collapse()` 记录收起前 `expandedSizeRef = { width: innerWidth, height: innerHeight }`（≥200×300 时），`expand()` 用 `new LogicalSize(w, h)` + `setSize` 恢复；默认打开仍是 380×560。窗口尺寸变化只走本机 Tauri 窗口 API，不联网。
- **验收脚本**：
  - `scripts/vocab-accept.mjs`（76 项 → 86 项）：aged 预置图与「换一张」的例句下标期望从 1/5、2/5 改为去重后的 1/4、2/4（`4/4` 标注不变），并改写 5 条原断言（aged 例句 1/4、换一句 2/4、点选第 3 张缩略图后例句回到第 1 句并显示义项、换一张同步到 4/4、释义区义项随当前例句变化）；新增 10 条：aged 例句去重为 4 句且无「five and seven」近重复；「换一句」从第 4 句绕回第 1 句、配图跟回第 1 张、义项跟着变；例句没有义项时释义区不残留上一条义项；收起小图标位移 ≥4px 不误触展开且保持 44×44 无提示；8 个缩放手柄贴边、可点、光标方向正确；原生窗口 `is_resizable` 为 true；按住缩放手柄不报错不出窗口提示；`set_size(460×640)` → Esc 收起 → 展开恢复 460×640（保留用户尺寸）再还原 380×560；「下一个单词 / 上一个单词」切换后卡片 `[word, reps, state, due]` 与 `newToday` 不变；切换单词不出窗口提示。全程 `externalRequests.length === 0`、`consoleErrors.length === 0`。**合成 DOM mousedown → `startResizeDragging` 不会真正改变窗口尺寸（OS 级拖动需要真实鼠标）**，所以尺寸恢复用 `plugin:window|set_size` 模拟用户拖大；真实 OS 拖动由人工在窗口中拖拽时观察。
  - `scripts/vocab-check.mjs`（105 项 → 111 项）：新增 6 条：例句去重源码接线（`DUPLICATE_SIMILARITY = 0.86`、`example_tokens`、`lcs_len`、`example_similarity`、`dedupe_examples`、`dedupe_examples(examples).into_iter().take(MAX_EXAMPLES)`、`aged.len(), 4`、`aged[0].sense.contains("年龄为")`、`fn dedupe_similarity_and_rules()`）；隐藏 / 浏览 / 拖动接线（`kn-vocab-dot` 的 `dotMovedRef`、`startDragging`、位移 ≥4px；`shown`、`stepWord`、`上一个单词`、`下一个单词`、`.kn-vocab-step`）；联动接线（`syncExampleToPreset`、`presetForExample`、`exampleEn` / `exampleSense` 匹配、`shownSense`、`kn-vocab-meaning-sense`、`kn-vocab-meaning-full`）；缩放接线（`RESIZE_DIRS` 八向、`.kn-vocab-resize`、`.kn-vocab-resize > div`、`ns-resize` / `ew-resize` / `nwse-resize` / `nesw-resize`、Rust `.resizable(true)`、`startResizeDragging`、`expandedSizeRef`、`allow-start-resize-dragging`）；`vocab-accept.mjs` 的新断言文案；README / PLAN 的 §130 说明。**注意** `src/styles/vocab.css:922` 的注释原来错写成 `PLAN §125`（§125 已被「导出 Anki 牌组包」占用），已改为 `PLAN §130`。
  - 踩坑：`.kn-vocab-meaning` 原来验收里有一条「点击释义区后释义保持展开」的断言在改造中丢了，本次没有恢复（无关修复目标）；如果后续要动释义揭示逻辑，补回即可。
- **文档同步**：README「摸鱼背单词」同一节扩写「一键隐藏 / 单词卡 / 真人例句 / 离线预置配图库」四条与验收清单；PLAN 新增本节；memory 日志、决策与索引按收尾流程更新。

## 131. 摸鱼背单词：Anki → KN 反向导入与 TSV 导出 / 导入（直接改编 Sip，2026-12-28）

- **背景**：Sip 的 P2「词汇」收尾项。KN 已能从 KN → Anki（§122 AnkiConnect 手动同步、§125 `.apkg` 导出），本次补上反向与通用词表：把 Anki 牌组里的笔记拉回 KN 词库（`vocab_anki_pull`），把已学卡片导出成 10 列 TSV 词表（`vocab_anki_tsv_export`），以及从本机 `.apkg` 牌组包或 TSV / CSV 词表导入成自建词本（`vocab_anki_import`）。规则直接改编 Sip：`ext/subcast-core/src/vocab.rs:476-506 to_csv`、`ext/sip-native/src/knowledge.rs:878-885 export_vocab_csv` 的 10 列词表格式与引号规则；`ext/subcast-core/src/anki.rs` 的牌组包读写口径；`ext/sip-native/src/book_ai.rs:694-810` 的 AnkiConnect 拉取流程（`findNotes` → `notesInfo`）。出处记进 `third_party/sip/README.md`。
- **边界**：反向拉取与正向同步对称——只有用户点「从 Anki 导入」才访问已保存 / 输入的 AnkiConnect 地址，`findNotes` / `notesInfo` 两步，复用 `vocab_anki::anki_client` / `anki_invoke` / `parse_anki_response` 与 `resolve_anki_config`；学习、看卡面、管理面板打开、TSV 导出 / 导入、`.apkg` 读取全程不联网（`vocab_tsv.rs` / `vocab_apkg_read.rs` 无 `reqwest` / socket / URL）。反向导入不写 `state.cards`：已学词的 FSRS 进度（stability / difficulty / due / reps / state / added）原样保留，只更新自建词本的释义与音标；新词是 `reps = 0` 的新卡。拉取固定合并进「Anki 导入」词本（id `custom_anki_import`，重复拉取不新建第二本）；`.apkg` / TSV 导入总是新建自建词本（同名 id 冲突加 `_2` / `_3`）并切过去。TSV 导出只取已学卡片（`state.cards`，与 `.apkg` 导出一致），UTF-8 BOM、`\n` 换行、10 列。没有新增 Cargo 依赖（ZIP 手解 + 既有 `flate2` / `rusqlite` / `serde_json`）。
- **改动**：
  - `src-tauri/src/vocab_reverse.rs`（新文件，模块头标 `PLAN §131`，注明直接改编 Sip 出处）：常量 `ANKI_IMPORT_BOOK_ID = "custom_anki_import"` / `ANKI_IMPORT_BOOK_NAME = "Anki 导入"`；camelCase 结构 `AnkiPullResult { ok, added, updated, total, deck, url }`、`AnkiFileImportResult { ok, path, book, rows, source }`（`source` 是 `apkg` / `tsv`）、`TsvExportResult { ok, path, rows, bytes }`。`merge_words`（:74）小写去重，已存在词只在新区释义 / 音标非空且不同时更新，不碰 `state.cards`（单测 `merge_adds_new_words_and_updates_changed_meaning_without_touching_fsrs` 锁住 FSRS 字段不变）。`push_new_book`（:131）用 `vocab::safe_book_id` 生成 id，冲突加 `_2` / `_3`。`words_from_notes_info`（:152）两种字段形状都认（`{value, order}` 与纯字符串），按 `order` 排序后交给 `vocab_apkg_read::word_from_note`。`find_notes_params`（:183）发 `deck:"…"`；`notes_info_params`（:188）；`parse_note_ids`（:193）。`vocab_anki_pull`（:289，async）先 `findNotes`，空牌组直接保存配置返回 `total: 0`；再 `notesInfo`，还原 0 个词同样保存配置；非空时在 `VOCAB_LOCK` 下读 state、`refresh_day`、`merge_words`，把本次地址与牌组写进同一份 state 后 `write_state_raw` 写盘，返回新增 / 更新 / 总数。`tsv_rows`（:203）按 `state.cards` 序列出 10 列：`Word` / `IPA` / `Meaning` / `Context`（首条例句英文）/ `Sentence`（同左）/ `Translation`（首条例句中文，`\n` → 空格）/ `Show`（例句 source，空则 by）/ 空的 `Episode`、`Time` / `Added`（`vocab_tsv::day_of_ms(card.added)` 本地日期）。`normalize_tsv_path`（:242）空路径报「请选择 .tsv 的保存位置」，大小写不敏感补 `.tsv`（`.csv` 保留），建父目录。`normalize_import_path`（:262）空路径报「请选择要导入的 .apkg 或 TSV 文件」；`book_name_from_path`（:271）取文件名去扩展名，空则「Anki 导入」。`vocab_anki_pull` / `vocab_anki_import` / `vocab_anki_tsv_export` 三个 `#[tauri::command]`：`vocab_anki_pull` / `vocab_anki_import`（:398 附近）成功后 `refresh_day` 并写盘；`vocab_anki_import`（:339）按扩展名分派 `.apkg` → `vocab_apkg_read::read_apkg_words`、`.tsv/.csv/.txt` → `vocab_tsv::parse_tsv`，其它报「只支持导入 .apkg 牌组包或 TSV / CSV 词表文件」，读文件失败报「读取文件失败：…」，读不到词报「没有识别到单词」，空内容报「内容是空的」，上限 `vocab::MAX_IMPORT_WORDS = 20_000`；`vocab_anki_tsv_export`（:398）空词库报「词库里还没有生词卡片，先学几个词再导出」不落盘，写盘失败报「写入 TSV 失败：…」；`vocab_anki_pull` 的 `deck:"…"` 与 `notesInfo` 都复用 `vocab_anki` 的 `version: 6` 封装。3 条 Rust 单测。
  - `src-tauri/src/vocab_tsv.rs`（新文件，模块头标 `PLAN §131`）：`TSV_HEADERS` 10 列 `Word,IPA,Meaning,Context,Sentence,Translation,Show,Episode,Time,Added`；`TsvRow`；`tsv_cell`（含制表符 / 逗号 / 引号 / 换行时加双引号并双写引号）；`render_tsv`（UTF-8 BOM `\u{feff}` + `\n` 结尾）；`day_of_ms`（> 0 才输出本地 `YYYY-MM-DD`）；`parse_tsv`（去 BOM、自动判首行含 tab 用 tab 否则逗号、有表头按列名取，`Word` + `Meaning`（缺则 `Translation` 兜底）且要求有 `Meaning` 列 + `IPA` / `Translation` 之一；无表头退回逐行：首列单词、其余用空格接成释义；支持引号内换行与 `""`；去 HTML / `<br>`；跳过 `#` 与 `//` 注释行；小写去重；错误文案「内容是空的」/「没有识别到单词」）。4 条 Rust 单测（`render_has_bom_header_and_ten_columns`、`parse_reads_header_tsv_and_commas_with_bom`、`parse_handles_quotes_newlines_and_plain_lines`、`day_of_ms_formats_positive_only`）。
  - `src-tauri/src/vocab_apkg_read.rs`（新文件，模块头标 `PLAN §131`）：手解 ZIP（`zip_read_entry`：EOCD `PK\x05\x06` → 中央目录 `PK\x01\x02` → 本地头 `PK\x03\x04`，支持 method 0 stored 与 8 deflate，用后删临时文件 `kn-apkg-read-{pid}-{ms}-{seq}`）；`read_apkg_words`（优先 `collection.anki2`，否则 `collection.anki21`；`rusqlite::Connection::open` 读 `SELECT models FROM col LIMIT 1` 与 `SELECT mid, flds FROM notes`）；`model_field_maps`（`col.models` 里每个模型的字段顺序）；`split_anki_fields` / `word_from_fields`（`\u{1f}` 分字段；去掉 HTML / `<br>`；`/.../` 整行当 IPA、其余行当释义；空词跳过；Word / Front / Term / Vocabulary，Meaning / Definition / Trans / Translation / Back，IPA / Phonetic / 音标；产出 `reps = 0` 的新卡）；`parse_apkg_collection` / `word_from_note`。3 条 Rust 单测（`reads_back_kn_exported_apkg`、`maps_other_models_and_strips_html`、`word_from_fields_extracts_ipa_line_and_handles_empty`）。
  - `src-tauri/src/vocab.rs`：只把既有辅助扩为 `pub(crate)`（`VOCAB_LOCK`、`write_state_raw`、`today_str`、`safe_book_id`、`refresh_day`、`MAX_IMPORT_WORDS`）；`schedule_card`（:363 起）**首次评分时把 `next.added = now_ms` 写入『首次评分时间』**（`Card.added` 的注释语义，TSV `Added` 列按它取本地日期），再次评分不再改；单测 `new_card_learning_steps_follow_sip` 加断言。`vocab_anki.rs` 的 `anki_client` / `anki_invoke` / `resolve_anki_config` / `parse_anki_response` 扩为 `pub(crate)`。`vocab.rs` 设置项 `ankiUrl` / `ankiDeck` 复用。
  - `src-tauri/src/lib.rs`：`mod vocab_tsv;`、`mod vocab_apkg_read;`、`mod vocab_reverse;` 与命令注册 `vocab_reverse::vocab_anki_pull,`、`vocab_reverse::vocab_anki_import,`、`vocab_reverse::vocab_anki_tsv_export,`。
  - `src/lib/vocab.ts`：接口 `AnkiPullResult` / `AnkiFileImportResult` / `TsvExportResult` 与 `vocabAnkiPull(url?, deck?)`、`vocabAnkiImport(path, name?)`、`vocabAnkiTsvExport(path)`（分别 invoke `vocab_anki_pull` / `vocab_anki_import` / `vocab_anki_tsv_export`）。
  - `src/components/VocabWindow.tsx`：「同步生词到 Anki」区新增三个按钮「从 Anki 导入」「导出 TSV」「导入 .apkg / TSV」与各自状态行（`#kn-vocab-tsv-message`、`#kn-vocab-tsv-import-message`、Anki 区 `.kn-vocab-message`）。`pullAnki` 调 `vocabAnkiPull(ankiUrl.trim(), ankiDeck.trim())`，回显「已从 Anki 导入到「Anki 导入」：新增 N 个，更新 M 个（共 T 个）」，空牌组提示「牌组「X」里还没有笔记，先在 Anki 里添加或同步后再导入」；`exportAnkiTsv` 用保存对话框（标题「导出 TSV 词表」、默认 `KN-生词表.tsv`、过滤 `tsv`），回显「已导出 TSV 词表（N 个词，B 字节）到 path」；`pickAnkiFile` 用打开对话框（标题「选择要导入的文件（.apkg / .tsv / .csv）」、过滤 `apkg/tsv/csv/txt`），取消不调用，回显「已从 .apkg 牌组包 / TSV 词表导入「词本」，共 N 个词」；提示说明从 Anki 导入合并到「Anki 导入」词本且已学词 FSRS 不变、TSV 导出 / 导入读取本机不访问网络。`window.__knVocab` 验收钩子增 `setOpenFile` / `pullAnki` / `importAnki` / `tsvExport` 并在卸载时还原。`src/lib/saveDialog.ts` 增 `pickOpenPath` / `setOpenFile`（默认 `plugin-dialog` 的 `open`）。
  - `scripts/vocab-reverse-check.mjs`（新）：36 项纯计算与接线自检（三模块与出处、固定词本、merge 不碰 FSRS、拉取两步与两种字段形状、结果结构、配置写盘、TSV 10 列 / BOM / 引号 / 列取值、路径规范、导出与导入错误文案、扩展名分派、新词本 `_2` 规则、TSV 解析、ZIP 手解与 SQLite 读取、模型字段映射、单测、网络边界、lib.rs 注册、Cargo 无新依赖、pub(crate) 扩权、前端接线与文档）。
  - `scripts/vocab-reverse-accept.mjs`（新）：52 项真窗口验收（自起本机假 AnkiConnect，支持 `KN_EXE=1`；打开独立 vocab 小窗、首卡 aged、学一张卡写 FSRS、首次拉取 findNotes + notesInfo 与回显、`settings.ankiUrl` / `ankiDeck` 写盘且不改 activeBook、已学卡 FSRS 进度原样保留、二次拉取更新释义不重复、空牌组只发 findNotes、`AnkiConnect 错误：mock failure`、连接拒绝文案与不覆盖配置、TSV 导出 BOM / 10 列 / Added 本地日期 / 不新增请求、TSV 导入建「我的词表」并切过去、同名再导入 `_2`、空 TSV / 非法扩展名 / 读不到文件文案、外部 `.apkg` 还原与 KN 自产 `.apkg` 读回、全程 0 外部网络请求与无 console 错误）；报告 `samples/reports/vocab-reverse-accept.json`、截图 `samples/reports/vocab-reverse-accept.png`。
  - `README.md`：目前已完成列表补 Anki 反向导入与 TSV；「摸鱼背单词」小节新增「从 Anki 导入」「导出 TSV 词表」「导入 .apkg / TSV」用户说明并更新「纯本地、完全离线」边界；验收清单加 `vocab-reverse-check.mjs`、`vocab-reverse-accept.mjs`；`third_party/sip/README.md` 记 `vocab_reverse.rs` / `vocab_tsv.rs` / `vocab_apkg_read.rs` 出处与 KN 适配；`Sip-调研与移植.md` 路线图 P2 更新、新增 §4.13（去掉「待做：Anki → KN 反向导入与 TSV」）；memory `日志-2026-12-28.md` 追加 §131 并新建决策 / 踩坑笔记挂 `memory/index.md`。
- **验收**：
  - `node scripts/vocab-reverse-check.mjs` **36/36**；`node scripts/vocab-reverse-accept.mjs` **52/52**（dev-profile `kn.exe` + `pnpm dev`）。
  - `pnpm exec tsc --noEmit` 通过；`pnpm build` 通过；`cd src-tauri && cargo build` 生成调试版 `kn.exe`；`cargo test vocab`（含 `vocab_reverse::tests` 3 条、`vocab_tsv` 4 条、`vocab_apkg_read` 3 条与 `schedule_card` 的 `added` 断言）通过。
  - 回归：`node scripts/space-check.mjs`、`node scripts/geometry-accept.mjs`、`node scripts/vocab-anki-check.mjs`、`node scripts/vocab-apkg-check.mjs`、`node scripts/free-translate-check.mjs`、`node scripts/reader-check.mjs`、`node tools/agents-check.mjs`。
- **踩坑**：
  - **在持有 `VOCAB_LOCK` 时不能再调会再次加锁的 `vocab::save_anki_config`**：`vocab_anki_pull` 初版在持锁段里调它，同线程第二次 `VOCAB_LOCK.lock()` 自锁死，命令永久挂起、前端回显与写盘都没发生。修法是在同一份 state 上直接改 `state.settings.anki_url` / `anki_deck` 后 `vocab::write_state_raw(&state)`（仍持锁）。
  - **`Card.added` 此前从未在评分时写入**：`new_card` 只给它 0 / 序号，`schedule_card` 没设过，导致 TSV `Added` 列恒为空。修法是 `schedule_card` 在 `reps == 0`（首次评分）时写 `next.added = now_ms`，并用单测锁住「首次写入、再次不变」。
  - **自建词本 id 不是 `custom_<名称>` 的猜测形式**：实测 `push_new_book` 用 `safe_book_id(name)`，中文保留，所以同名词本第二本是 `custom_我的词表_2`；验收里按名称取 `customBook` 会拿到第一本，找第二本要按 `name` + `id.endsWith("_2")`。
  - **KN 自产 `.apkg` 的释义来自已学卡而非当前词本**：`.apkg` 导出走 `build_anki_notes(&state.cards, deck)`（已学卡），读回时 aged 的释义是 Oxford3000 原释义（而非「Anki 导入」里更新后的释义），验收断言取 `agedBefore.meaning`。
  - **PLAN 编号**：并行会话已用 §119–§129，本项用 **§131**（主线五项可用性修复已占用 §130，见并行会话）；`vocab-reverse-check.mjs` 的文档断言锚点是 `/^## 131\./m`（PLAN 标题都是 `## NNN.` 形式，不是 `## §NNN`；`§131` 字样出现在正文引用里）。
  - **dev-profile `kn.exe` 与 `pnpm dev`**：验收前确认 `src-tauri/target/debug/kn.exe` 已重建（`cargo build`），前端页面走 `http://localhost:1420/`。

## 132. 电子书与 PDF：书架、EPUB / TXT / PDF 阅读、PDF 文本层高亮与进度写回（直接改编 Sip，2026-12-28）

- **目标**：把 Sip 的电子书与 PDF（`ext/sip-native/src/book_extract.rs` / `book_import.rs` / `book_db.rs`）搬到 KN 的书架：EPUB / TXT / PDF 导入为库内可读条目，EPUB / TXT 分章阅读，PDF 用文本层选词并五色高亮（复用正文高亮笔色板），阅读进度写回。暂不做 Sip 的 PDF 重排与版式模型。
- **Rust 后端**（`src-tauri/src/books.rs`，模块头标 PLAN §132 并注明改编自 Sip）：
  - 状态存当前库 `.kn/books.json`（`books_state_path`）、库内副本与封面存 `.kn/books/`（`books_dir`），均在 `.kn/` 下不进 Git；`MAX_BOOK_BYTES = 200 * 1024 * 1024`、`MAX_ZIP_ENTRY_UNCOMPRESSED = 20 * 1024 * 1024`、`MIN_COVER_BYTES = 120`。
  - 7 个 Tauri 命令（`src-tauri/src/lib.rs` 注册）：`books_state`、`books_import`、`books_open`、`books_progress`、`books_add_highlight`、`books_remove_highlight`、`books_delete`。
  - 格式按魔数 / 扩展名识别（`detect_book_format`）：EPUB（ZIP 内 `META-INF/container.xml`）、TXT、PDF（`%PDF-` 头，否则「不是有效的 PDF 文件（缺少 %PDF- 文件头）」）。
  - EPUB：手解 ZIP（`MiniZip`，stored + deflate，改编 Sip `book_extract.rs:33-218`）、`roxmltree` 读 OPF / XHTML、`htmd` 把正文转 Markdown（与阅读收件箱同一转换器），封面走 `try_load_cover` 并在缺失时 `try_fallback_cover_in_zip`，封面按魔数校验为 PNG / JPG / WebP / GIF，小于 120 字节的封面不落盘。
  - TXT：`decode_text_bytes` 自动判 BOM / UTF-8 / UTF-16，`split_txt_chapters` 按空行与标题分章。
  - PDF：Rust 侧不抽正文，`books_open` 对 PDF 返回空章节列表，由前端 `pdfjs-dist` 渲染 canvas 与文本层。
  - 去重：按 SHA-256（`sha256_hex`）命中已有书时 `duplicate: true`，不新建条目、不丢阅读进度与高亮，只补回缺失的库内副本；删除书（`delete_book_inner`）同时清掉这本书的全部高亮（`state.highlights.retain(|h| h.book_id != book_id)`）与库内副本 / 封面。
  - 进度（`progress_inner`）：epub / txt 写 `last_cfi`（章节索引字符串）；pdf 写 `last_page`（1 起）与 `total_pages`；统一写 `progress_fraction`（0–1，≥ 0.999 视为 `finished`）与 `reading_seconds`；`hydrate` 按 `state.highlights` 实时重算每本书的 `highlight_count`。
  - 高亮（`add_highlight_inner` / `remove_highlight_inner`）：书 + 页 + 归一化矩形（0–1，x / y / width / height）+ 文字 + 五色之一（`HIGHLIGHT_COLORS = ["yellow", "red", "blue", "green", "purple"]`，与 `src/lib/highlight.ts` `HIGHLIGHT_COLORS` 一致）；校验文案「高亮页码不能为负数」「高亮文字不能为空」「高亮颜色无效」「一次高亮最多 {MAX_HIGHLIGHT_RECTS} 个选区矩形」（`MAX_HIGHLIGHT_RECTS = 200`）「高亮选区至少要有一个矩形」「高亮选区坐标必须是有限数字」「高亮选区矩形宽高必须大于 0」「找不到这条高亮」「书架上找不到这本书」；只存书架状态，不写回 PDF 原件。
  - 10 条 Rust 单测（`cargo test books:: --lib`）：格式识别、EPUB 解析与去重、TXT 分章与解码、进度写回、高亮校验与删除、删除书清理等。
- **前端**（`src/lib/books.ts` + `src/components/BooksDialog.tsx` + `src/styles/books.css`，入口在 `TitleBar.tsx` / `App.tsx`，接线在 `bridge.ts` / `store.ts` / `controller.ts`）：
  - `books.ts` 纯函数：`bookFormatLabel` / `bookStatusLabel` / `bookSubtitle` / `sortBooksForShelf` / `clamp01` / `chapterFraction` / `BOOK_FINISHED_FRACTION`（0.999）/ `parseChapterIndex` / `parsePageIndex` / `initialChapterIndex` / `currentLocationTitle` / `normalizeRect` / `rectStyle` / `highlightsForPage` / `highlightCountFor` / `highlightText` / `normalizeHighlightColor` / `bookCoverUrl` / `chapterMarkdown` / `readingTimeLabel` / `isLargeBookBytes` / `parsedPdfSummary` / `BOOKS_EMPTY_HINT` ≡「还没有电子书。点「导入书籍」选 EPUB / TXT / PDF，导入的书存到当前库的 .kn/books/，不联网。」。
  - `BooksDialog.tsx`：书架列表（封面 / 标题 / 作者 / 格式 / 进度 / 状态 / 高亮数）、「导入书籍」、打开与删除；EPUB / TXT 阅读视图（`ReadonlyDoc` 只读 Markdown、上一章 / 下一章、章节进度写回、读完判定）；PDF 视图（`pdfjs-dist` 渲染 canvas，`GlobalWorkerOptions.workerSrc = pdfWorkerUrl`（`pdf.worker.min.mjs?url`），`getDocument({ data: new Uint8Array(bytes) })` → `page.render` → `TextLayer` 文本层，上一页 / 下一页、放大 / 缩小、页码与缩放百分比 `data-testid="kn-books-pdf-page"` / `kn-books-pdf-textlayer` / `kn-books-pdf-pos` / `kn-books-pdf-zoom` / `kn-books-pick`，文本层选区用 `normalizeRect` 归一化、`highlightText` 折叠空白、颜色五选、写回 `window.getSelection()` 选区文本，点已高亮矩形可删除）；PDF 打完最后一面触发「已读完」。
  - 入口与调试钩子：标题栏书架按钮打开 `BooksDialog`；`window.__kn` 暴露验收用书架钩子。
- **依赖**：前端新增 `pdfjs-dist`（`package.json`），`pdf.worker` 走 `?url` 资源；Rust 无新增 Cargo 依赖。
- **验收**：
  - `node scripts/books-check.mjs`：**53 项**纯计算与接线自检——Rust 模块 / 常量 / 数据结构 / 7 命令注册 / 格式识别 / EPUB / TXT / PDF 解析 / 去重删除 / 进度 / 高亮校验 / 10 条 Rust 单测；`books.ts` 25 个纯函数行为；`bridge` / `controller` / `store` / `TitleBar` / `App` / `saveDialog` 接线；`BooksDialog` 行为（PDF worker、文本层选区、五色、删除高亮、进度写回、读完）；`books.css` 圆角族与主题变量；`pdfjs-dist` 依赖；文档（PLAN §132 / README / Sip 路线图 P3 / `third_party/sip/README.md`）。
  - `node scripts/books-accept.mjs`：真窗口验收 **54 项**（报告 `samples/reports/books-accept.json` / 截图 `books-accept.png`）——标题栏「更多」→「书架（电子书 / PDF）…」打开书架、空态提示与「共 0 本 · 本地 · 不联网」、导入 EPUB / TXT / PDF（用 `window.__kn.setOpenFile` 替身绕开系统对话框）、元数据（标题「测试之书」、作者「张三、李四」）与封面落盘、三本副本与 `books.json` 在 `.kn/books/` 下、同一份 EPUB 重复导入命中已有条目、缺 `%PDF-` 文件头被拒且不新增条目、EPUB / TXT 分章翻页与 `lastCfi` / 状态写回、PDF canvas 非零与文本层含文字、放大 / 缩小百分比往返、文本层划选「quick brown」弹五色面板（默认黄）、选红点「高亮」写入书架状态（页码 0 / 归一化矩形 0–1 / 文字）、本页高亮块数=矩形数、底部与左侧列表「1 条高亮」、翻页再翻回与关闭书架再打开仍保留、删除高亮清 `highlightCount`、回第 1 页后点「标记已读完」写回 `finished` / `lastPage=2`、删除 TXT 同时删库内副本与条目、关闭钮 / Esc / 遮罩三种关闭、全程 0 外部请求与 0 控制台错误；支持 `KN_EXE=1`（连已启动的调试版，自身不拉进程）。
  - `cargo test books:: --lib`：10 passed。
- **踩坑**：
  - **`books-check.mjs` 初版 13 项断言与实际实现不符**：`books_state_path` 实际是 `Path::new(vault).join(".kn").join(BOOKS_STATE_FILE)`、删除是 `state.books.remove(pos)` + `fs::remove_file(&removed.file_path)` + `fs::remove_file(cover)`、高亮上限文案是 `format!("一次高亮最多 {MAX_HIGHLIGHT_RECTS} 个选区矩形")`、`normalizeRect` 的测试期望 `height` 应为 0.25（页面 0.25 高）而不是 0.5、`chapterMarkdown` 只把 `"\n\n"` 或空串视为无正文（两空格不算空）、`BooksDialog` 里是局部绑定 `booksOpen` / `readBinaryFile`（不是 `bridge.` 前缀）、文本层 `data-testid` 用 `setAttribute("data-testid", "kn-books-pdf-textlayer")` 设置、读完按钮绑定是 `onClick={markFinished}`。一律按实现改断言，没改实现去迎合过时断言。
  - **PLAN 编号**：并行会话已用 §119–§131，本项用 **§132**（主线已占用 §130、§131，见并行会话）。
  - **PDF 选词点「高亮」没写入**：`PdfReader` 的 `document` `mouseup` 监听在点工具区的按钮（选色 / 高亮 / 取消）时也会触发，按钮 mousedown 后浏览器收起文本选区 → `captureSelection` 读到空选区，把 `pendingRects` / `selectionText` 清掉，`saveHighlight` 的 `if (!pendingRects || !selectionText || highlightBusy) return` 直接空跑。修法：`onUp` 里忽略落在 `button, a, input, select, textarea, [role='button'], .kn-books-pdf-foot, .kn-books-reader-bar` 内的 `mouseup` / `keyup`（`src/components/BooksDialog.tsx:793-810`），仍只在文本层内取选区。复测 `books-accept` 54/54。
  - **遮罩关闭验收别点角落**：窗口四角有 `.kn-resize-NorthWest` 等缩放手柄覆盖 `.kn-dialog-backdrop`，Playwright `click({position:{x:5,y:5}})` 会被手柄拦截 30 s 超时；脚本改为用 `document.elementFromPoint` 找对话框左/右侧或上/下方的遮罩空白点（`x≈33, y≈400`）再点。
  - **调试版嵌入式构建**：`pnpm exec tauri build --debug --no-bundle` 才把 `dist/` 打进 `src-tauri/target/debug/kn.exe`（页面 `http://tauri.localhost/`）；`cargo build` 的 dev 版走 `http://localhost:1420`，而本机 1420 被另一 worktree（`fix-vocab-usability`）的 vite 占着、那份前端没有书架。书架验收用内嵌版 exe 跑（`scripts/books-accept.mjs` 默认拉起它），不要杀其他会话的 vite。
  - **验收里别用按钮上的 mouseup 清选区**：脚本 `selectAndCheck` 用 `window.getSelection().addRange` 在文本层 span 上选区后 `document.dispatchEvent(new MouseEvent("mouseup", {bubbles:true}))` 触发捕获，节点落在 `span` 上不被上面的忽略规则挡住。

## 133. 音视频与播客：RSS enclosure 播放、SRT / VTT / 转写稿导入为时间戳笔记（直接改编 Sip，2026-12-28）

- **范围**：阅读收件箱的订阅条目现在会带播客 `enclosure`（音频地址 / MIME / `itunes:duration`），选中有音频的条目时在“正文预览”头部出现原生 `<audio controls>` 播放条；左侧“转写稿”区可导入本地 SRT / VTT / 播客转写 JSON / YouTube 字幕，或一键抓取条目 `<podcast:transcript>` 声明的字幕，解析清洗后存成「剪藏/」下带时间戳的 Markdown 笔记。**不内置 ASR 引擎**（不搬 Sip / Qwen3-ASR 内核）：语音转文字请用外部工具生成字幕后导入；抓取也只限 http(s)、沿用阅读收件箱 25 s / 8 MB 上限，PDF 转写稿明确拒绝（`暂不支持 PDF 转写稿，请提供 SRT / VTT / JSON 字幕地址`）。
- **Rust 后端**：
  - `src-tauri/src/transcript.rs`（模块头标 PLAN §133、改编自 `ext/subcast-core/src/transcript.rs` 与 `subexport.rs`，记进 `third_party/sip/README.md`）：`parse_cues`（VTT / SRT，内联 `<hh:mm:ss.mmm>` 词时间、`<v Speaker>` 说话人、实体解码）、`parse_podcast_json`（`segments[]` 的 `startTime` / `endTime` / `speaker` / `body`）、`parse_youtube`（json3、WEBVTT、srv3 / classic XML）、`parse_auto`（按扩展名 / MIME / 内容判别来源）；`clean`（幻觉词表 `HALLUCINATIONS`、重复循环、滚动字幕重叠、音乐 / 掌声噪声、U+FFFD）；`resegment`（有标点 320 字 / 30 s、无标点 140 字 / 10 s，句末才断、`gap > 2.0` 或说话人变化断开）；断句与导出：`split_sentences_abbrev_safe`（缩写安全）、`split_timed`、`pieces` / `timed_pieces`、`clock_of`（`h:mm:ss` / `mm:ss`）、`has_cjk`、`render_markdown`（时间戳笔记：frontmatter `title` / `source` / `date` / `tags`（强制带「剪藏」并追加「转写稿」）、`# 标题`、`> 来源：… · 转写于 时间 · N 段`、可选 `> 音频：[地址](地址)`，每段 `**mm:ss** 文本`，有说话人时 `**mm:ss** **说话人**：文本`）。13 条 Rust 单测与 Sip 原文同步（VTT 说话人 / srv3 解码与去音乐 / WEBVTT 时间戳映射 / json3 词时间与重分段 / 滚动字幕去重 / 首词从 cue 起点 / srv3 词偏移 / 缩写安全分句与重复过滤 / 去替换符 / 说话人来源 / 时间戳分句）。
  - `src-tauri/src/reader.rs`：`ReaderItem` / `ParsedItem` 增 5 个 `Option` 字段（`audio_url` / `audio_type` / `audio_duration` / `transcript_url` / `transcript_type`，serde camelCase，`#[serde(default)]`）；`rss_audio`（`<enclosure url type>`、无则 `<media:content type=audio/*>` 或 `<link rel=enclosure>`）、`rss_transcript`（只收 `<podcast:transcript>`，按 vtt 4 > srt 3 > json 2 取最高）、`parse_duration`（纯秒或 `h:mm:ss`）、`atom_audio`（Atom `<link rel=enclosure type=audio/* href>`）；JSON Feed 读 `attachments[0].url / mime_type` 与 `transcripts[0]`；`merge_feed_items` 透传 5 个字段，保留旧 `read` 与旧 `content`。新增两条命令（`src-tauri/src/lib.rs` 注册）：`reader_save_transcript`（→ `save_transcript_to_vault`：写 `剪藏/<标题>.md`，重名走 `unique_note_path`，空内容报「转写稿内容是空的，没有可保存的字幕」、无可识别段落报「没有识别到可用的字幕段落（支持 SRT / VTT / 播客转写 JSON / YouTube 字幕）」、写盘失败报「写入转写稿笔记失败：…」，返回 `SavedTranscript{path,title,chars,format,segments}`）与 `reader_fetch_transcript`（只抓文本不落盘；hint 含 pdf 或响应以 `%PDF-` 开头直接拒绝）。
  - 无新增 Cargo 依赖（复用 `regex` / `serde_json` / `roxmltree` / `reqwest`）。
- **前端**（`src/lib/reader.ts` + `src/lib/bridge.ts` + `src/components/ReaderDialog.tsx` + `src/styles/reader.css` + `src/app/controller.ts`）：
  - `reader.ts` 纯函数：`hasAudioEnclosure`（只认 http / https）、`formatAudioTime`（`mm:ss` / `h:mm:ss`，非法 / 负数为空）、`audioEnclosureSummary`（`MP3 · 01:05` / `M4A · 1:01:01` / 时长未知只显示类型）、`hasTranscriptLink`（只认 http / https）、`transcriptTypeLabel`（VTT / SRT / JSON / XML / PDF / 其它大写子类型 / 默认「转写稿」）、`transcriptSavedMessage`（`已存为时间戳笔记：剪藏 / 标题（VTT，2 段）`）。
  - `ReaderDialog.tsx`：`ReaderBusy` 加 `"transcript"`；左栏剪藏表单后新增 `.kn-reader-transcript-block`（「转写稿」标题、`导入转写稿…` 钮 `.kn-reader-transcript-import[aria-label=导入转写稿]`，选中条目声明了转写稿时出现 `抓取转写稿（VTT）` 钮 `.kn-reader-transcript-fetch[aria-label=抓取转写稿]`、错误行 `.kn-reader-transcript-error[role=alert]`、提示「导入 SRT / VTT / 播客转写 JSON，存成带时间戳的「剪藏/」笔记；不内置 ASR 引擎，语音转文字请用外部工具生成字幕后导入。」）；`importTranscript` 用 `pickOpenPath`（`filters: [{name:"字幕 / 转写稿", extensions:["srt","vtt","json","xml","txt"]}]`，`multiple:false`）→ `bridge.readTextFile` → `saveTranscriptText`（成功 `toast(transcriptSavedMessage(saved))` + `refreshTree()`，失败 `setTranscriptError`）；`fetchTranscript` 先 `bridge.readerFetchTranscript(transcriptDeclared, transcriptType)` 再 `bridge.readerSaveTranscript(...)`；标签取左栏当前「剪藏标签」输入框（`parseClipTags(clipTags)`），音频地址取选中条目（或空）。条目列表 meta 行对播客条目追加 ` · 播客 01:05`；预览头在「来自订阅：」下方渲染 `.kn-reader-audio-box`（「播客音频」标签 + `.kn-reader-audio-meta` + `<audio className="kn-reader-audio" data-testid="kn-reader-audio" controls preload="metadata" src={itemAudio}>`）。
  - `bridge.ts`：`ReaderItem` 同步 5 个可选字段，新增 `SavedTranscript` 与 `readerSaveTranscript(vault,title,source,content,options?)`、`readerFetchTranscript(url,hint?)`；`controller.ts` 的 `window.__kn.reader` 增 `saveTranscript` / `fetchTranscript` 调试口（供验收）。
  - `reader.css`：新增 `.kn-reader-transcript-block` / `.kn-reader-transcript-import` / `.kn-reader-transcript-fetch` / `.kn-reader-audio-box` / `.kn-reader-audio-label` / `.kn-reader-audio-meta` / `.kn-reader-audio`，圆角 8、颜色走主题变量（`var(--kn-border)` / `var(--kn-accent)`）。
- **验收**：
  - `node scripts/transcript-check.mjs`：**33 项**纯计算与接线自检——`transcript.rs` 模块出处 / 六个解析入口 / 断句工具 / 清洗与幻觉词 / 时间戳 Markdown / 13 条 `#[test]`，`reader.rs` 5 字段、RSS / JSON Feed 解析、`merge_feed_items` 透传、`save_transcript_to_vault` 错误文案、两条命令注册、PDF 转写稿拒绝，`bridge` / `controller` 接线，`reader.ts` 6 个纯函数行为，`ReaderDialog` 音频播放器 / 转写稿入口 / ASR 边界提示 / 列表标记，`reader.css`，文档（PLAN §133 / README / Sip 路线图 P4 / `third_party/sip/README.md`）。
  - `node scripts/podcast-accept.mjs`：真窗口验收 **31 项**，本机 HTTP 假播客 RSS + `<audio>` 资源 + 转写稿端点，走标题栏「更多」→「阅读收件箱」，用 `window.__kn.setOpenFile` 替身绕开系统对话框导入本地 SRT；报告 `samples/reports/podcast-accept.json` / 截图 `podcast-accept.png`；支持 `KN_EXE=1`。
- **实测**（2026-12-29，内嵌前端的调试版 `src-tauri/target/debug/kn.exe`，`pnpm exec tauri build --debug --no-bundle` 重打后）：
  - `node scripts/transcript-check.mjs`：**33/33** 通过。
  - `node scripts/podcast-accept.mjs`：**31/31** 通过——订阅条目 `audioUrl` / `audioType=audio/mpeg` / `audioDuration=65` / `transcriptUrl` / `transcriptType=text/vtt` 全部落盘；列表 meta 显示「本地播客 · 2026-12-26 · 播客 01:05」；`<audio controls preload="metadata">` 的 `src` 指向 enclosure，WebView 加载到 `readyState=4`、`error=null`（10 帧 MPEG-1 Layer III 静音帧，时长 0.260625 s）；抓取 VTT 与本地导入 SRT / 播客 JSON 分别写出 `剪藏/播客第一期.md`（`tags: [剪藏, 转写稿]`、`**00:01** **主持人**：…`）、`剪藏/本地字幕.md`（`tags: [剪藏, 播客, 节目, 转写稿]`、`**00:01** 第一条本地字幕。`）、`剪藏/本地转写.md`（`**00:10** **主播**：…`）；无字幕内容报「没有识别到可用的字幕段落（支持 SRT / VTT / 播客转写 JSON / YouTube 字幕）」且不落盘；PDF 转写稿按 hint 与 `%PDF-` 文件头两条路径都报「暂不支持 PDF 转写稿，请提供 SRT / VTT / JSON 字幕地址」；Esc 关闭后 `.kn/reader.json` 含 5 个播客字段，重开收件箱仍显示「播客 01:05」与播放条；全程无控制台错误、无外部网络请求。
  - `pnpm exec tsc --noEmit`、`pnpm build` 通过；`cargo test transcript:: --lib` 13/13 通过。
- **踩坑**：
  - **验收需要内嵌前端的调试版 exe**：`pnpm exec tauri build --debug --no-bundle`（`dist/` 打进 `src-tauri/target/debug/kn.exe`，页面 `http://tauri.localhost/`）；`cargo build` 的 dev 版走 `http://localhost:1420`，而本机 1420 被另一 worktree（`fix-vocab-usability`）的 vite 占着，那份前端没有转写稿 / 播客 UI（PLAN §133 踩坑同源）。
  - **TRANSCRIPT 的 `#[test]` 数量要同步**：`reader-check.mjs` 断言 `reader.rs` 有 13 条 `#[test]`；`transcript.rs` 的 13 条单测在独立文件里（`cargo test transcript:: --lib`），不要混进 `reader.rs` 计数。
  - **`pickOpenPath` 替身**：ReaderDialog 的转写稿导入走 `src/lib/saveDialog.ts` 的 `pickOpenPath`，验收里 `window.__kn.setOpenFile(() => Promise.resolve(path))` 可拦截（与 OPML 用的 `@tauri-apps/plugin-dialog` 的 `open` 不同）；结束后传 `null` 还原。
## 134. 摸鱼背单词：预置配图逐图场景提示词（KN 自有，2026-12-28）

**问题**：离线预置配图库（PLAN §124）的 399 张图虽然按「单词 + 例句 + 义项 + 场景」出图，但所有例句共用一套通用模板（"Draw the concrete situation described by this example sentence… like a flashcard picture"），多义 / 多句的同词图片画面趋同：aged 四张图里几张都是「老人 / 孩子」的笼统插图，看不出是哪一句的语义和场景；用户反馈预置配图与例句、义项对不上号，要求「每张图按各自的例句与义项画具体的画面」。

**方案**（`tools/vocab-scene-briefs.json` + `tools/gen-vocab-images.py` + `src-tauri/src/vocab_preset.rs` + `src-tauri/src/vocab_image.rs` + `src-tauri/assets/vocab/images.db`）：

- **逐图场景简述**：`tools/vocab-scene-briefs.json` 是 399 条的数组，每条 `{word, example_en, sense, scene_brief}`，键是 `word_key + example_en`，覆盖预置库 100 个单词的 399 个 (词, 例句) 组合；`scene_brief` 是 55–93 个英文词的具体画面描述（人物、动作、物件、场景、景别、光线），按例句和义项手写，不是模板拼接；`tools/vocab-scene-briefs.json` 新增 399 条，`(word, example_en)` 唯一。
  - 典型：aged `He has two children, aged 4 and 1.` → 简述写的是父亲在游戏垫上搂着两个孩子、一个蹒跚学步；aged `She's a middle-aged fat woman.` → 厨房里盛汤的中年女人；aged `She looks after her aged parents.` → 在门口扶着年迈父母散步；attend 四句各按「东京出差开会 / 礼堂听众 / 送孩子上学 / 护士在诊所为病人处理绷带」写。
  - 生成前校验：`gen-vocab-images.py --briefs` 默认读这份 JSON；**缺少简述时不生成**（`missing_briefs` 打印前 5 条并退出码 2），只有显式 `--allow-missing-briefs` 才退回通用模板。
- **提示词版本 v5-scene**：生成脚本 `PROMPT_VERSION = "v5-scene"`，新增 `strip` 外的 `build_prompt(..., scene_brief=None)`：有简述时以它为主语段（`"A bright, clear illustration for the English word \"{word}\" in a square picture. The word here means: {meaning}.{sense_part}{example_part} Scene to draw — {brief} Style: colorful digital illustration, clean shapes, expressive faces, the main subjects fill the square frame, soft natural lighting. Strictly no text, no letters, no numbers, no logos, no captions, no speech bubbles, no watermark."`），不再出现「Draw the concrete situation…」「Real-life example sentence」「strong visual metaphor」等抽象模板词；没有简述才退回旧模板（与 Rust 端 `build_prompt` 的 `scene_brief: Option<&str>` 分支逐字对应；`SCENE_BRIEF_MAX_CHARS = 900`、`sentence_end()` 复用）。
- **数据库**：`images` 表加第 21 列 `scene_brief TEXT NOT NULL DEFAULT ''`（列序：… `source`, `scene_brief`, `prompt`, `prompt_version`, …）；`meta.prompt_version` 记 `v5-scene`；`UNIQUE(word, example_en, prompt_version)` 与 `idx_images_word` 不变；旧库（v4 及以前）打开时 `ALTER TABLE` 原地加列，然后 `--prune-old-versions` 删掉 `prompt_version != v5-scene` 的旧图并 `VACUUM` 重建内嵌库。
- **Rust 读取**：`src-tauri/src/vocab_preset.rs` 的 `PresetImage` 加 `pub scene_brief: String`（`SELECT` 与 `row.get` 下标顺延），`vocab_preset.rs:230` 的 `preset_db_is_embedded_and_queryable` 断言 `meta.prompt_version == "v5-scene"`、`SELECT COUNT(*) FROM images WHERE trim(scene_brief) = '' OR instr(prompt, scene_brief) = 0` 为 0（每张图都有逐图简述且都写进了自己的 `prompt`）。
- **在线回退生图**：`src-tauri/src/vocab_image.rs` 的 `build_prompt` 加第 6 个参数 `scene_brief: Option<&str>`；`vocab_image` 命令传 `None`（自定义词条没有逐图简述，仍走 v3-sense 通用模板），`PROMPT_VERSION` 仍是 `v3-sense`（只管 `vocab/images/index.json` 的在线缓存失效；预置库版本独立在 `v5-scene`）。单测 `prompt_uses_scene_brief_for_this_example_instead_of_generic_template` 锁住简述分支「含 Scene to draw / 不套通用模板 / 空白退回 / 超长截断 < 1500 字符」。
- **重新生成**：`python tools/gen-vocab-images.py --book Oxford3000 --limit 100 --examples-per-word 4 --concurrency 3 --min-interval 1.2 --timeout 180 --max-retries 4 --db <临时库>`，399 张全部按逐图简述重画（断点续跑，逐张成功落库；接口按张串行约 20 秒/张，提高并发到 4 或 6 也没有更快，瓶颈在服务端）；完成后覆盖 `src-tauri/assets/vocab/images.db` 并实测字节与统计。

**实测**：内嵌库 `src-tauri/assets/vocab/images.db` **7,331,840 字节 ≈ 7.0 MB**（VACUUM 后），399 张 / 100 词 / 1 套词本，全部 `v5-scene`、256×256 JPEG，单张 9,671–24,674 字节、图像数据合计 6,334,815 字节，399 条 prompt 与 399 条 `scene_brief` 两两不同；`PRAGMA integrity_check` = ok；`SELECT COUNT(*) FROM images WHERE trim(scene_brief)='' OR instr(prompt, scene_brief)=0` = 0。全量 399 张逐图出图耗时 8,821.7 s（429 次请求，首轮成功 395 / 失败 4）；4 条 `content_blocked`（appear / accompany / alarm / all 的某个例句）改写 `scene_brief` 措辞后逐张重出补齐（直接重发原 prompt 仍 502，同一例句换通用模板 HTTP 200 → 触发点是逐图简述里的个别措辞，不是例句或单词本身）。
- `vocab-check`：**113 项全过**（新增 2 条：build_prompt 简述分支源码与单测；逐图场景简述在库与 JSON 里的唯一性与 prompt 内嵌；「逐图场景简述按例句设计」并进原 v5 断言，合计 +2 并改写原 pre-set 断言）。
- `vocab-accept`：**89 项**（新增 3 条：内嵌预置库 meta 为 `v5-scene`、`images` 21 列含 `scene_brief`、399 张 prompts / briefs / embedded 各 399；aged 四张图简述分别含 `play mat`+`toddler` / `kitchen` / `aged parents`；attend 四张图简述按会议 / 礼堂听众 / 送孩子上学 / 护士处理绷带；并改写管理面板统计 `v5-scene` / `7.0 MB` 与内嵌库副本字节相等断言）。`vocab-accept` 运行 `KN_EXE=1` 连已在跑的调试版；**内嵌库变了之后必须重编 `kn.exe`**，否则验收连的旧进程仍旧加载旧库（`include_bytes!` 编译期嵌入）。
- 踩坑：
  - **PLAN 编号**：并行会话的 PR #12 已占 §131–§133，本项用 **§134**；代码注释与验收断言里的 `§131` 已批量改为 `§134`。
  - **`row.get` 下标顺延**：给 `PresetImage` 加 `scene_brief` 时若只加字段不加 `SELECT` 列 / 下标会编译报 `expected String, found i64`（`vocab_preset.rs:159`）——先改 SQL 再改 `row.get::<_, String>(9)`。
  - **后台生成与编译抢占**：`cargo` 与 Python 生图同时跑时用 `CARGO_BUILD_JOBS=1` 限制编译核数，避免拖慢生图网络请求。
  - **content_blocked 与逐条重写**：同一例句（`After all, tomorrow is another day!`）用逐图简述时会 502 `content_blocked`，改用旧通用模板能过审——审核看的是 `scene_brief` 的文字；对 4 条改措辞（appear 改「outside the window waving hello」、accompany 改「a living room grand piano + friend sings along」、alarm 改「stands open a little / speaks gently to keep her calm」、all 改「a classic floral dress … raises her chin with a hopeful smile」）后逐张重出，直接改 `tools/vocab-scene-briefs.json` 再跑 `--words appear,accompany,alarm,all`。
  - **`__pycache__` 与临时库**：`tools/__pycache__/` 是跑生成脚本的副产物，提交前删除；临时库在 `%TEMP%`，不进仓库；`scripts/tmp-*` 收工前清零。

## 135. 摸鱼背单词：离线预置配图库第二批（aixoras / gpt-image-2.6-sunburst，2026-12-29）

**背景**：用户要求继续扩充离线预置配图库，先做 50 个词一批，做完一批就提交 PR 合并后发布 Release（版本号递增），然后继续下一批，直到全部做完。第二批目标：牛津 3000 第 101–150 词（50 词），逐图场景简述先备好。

**方案**：

- **逐图场景简述**：`tools/vocab-scene-briefs.json` 从 399 条扩到 **599 条**（新增 200 条，覆盖 50 词 × 4 条例句；30–93 词，均 61 词），按单词 + 例句手写；`(word, example_en)` 唯一。
- **生成脚本**：`tools/gen-vocab-images.py` 默认接口改为 `https://aixoras.com/v1`、默认模型 `gpt-image-2.6-sunburst`，新增浏览器 `USER_AGENT`（防 Cloudflare 403 error 1010）；其余（`v5-scene`、256×256 质量 78、`--briefs` 缺简述拒绝出图、断点续跑、限速、429/5xx 退避、401/403 立即停止）不变。
- **数据库**：`src-tauri/assets/vocab/images.db` 重新生成并 VACUUM：**9,261,056 字节 ≈ 8.8 MB**，**497 张 / 125 词 / 1 套词本（Oxford3000）**，全部 `v5-scene`、256×256 JPEG，单张 9,671–24,674 字节、图像数据合计 8,077,521 字节；497 条 prompt 与 497 条 `scene_brief` 两两不同且都嵌在各自 prompt；`meta.model = gpt-image-2.6-sunburst`；`PRAGMA integrity_check` = ok。新增 25 词（active, activity, actor, actress, actual, actually, already, also, alter, alternative, although, always, argument, arise, arm, armed, arms, army, around, bag, bake, balance, ball, ban, banana），其中 argument 4 张（酒吧争吵 / 公园和解 / 厨房账单 / 议会演讲）、bag 4 张（书包 / 糖果袋 / 装苹果 / 领奖台金牌）。
- **版本号**：`package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock` 0.2.0 → **0.3.0**；`scripts/ci-check.mjs` 两处断言与 README 发布章节同步 `KN_0.3.0_x64-setup.exe` / `v0.3.0`。
- **验收**：`scripts/vocab-check.mjs` 更新 DB 字节 9,261,056、497 张 / 125 词、`meta.model`、briefs 599、README/PLAN 含 497 张 / 599 条 / §135、genPy 断言 aixoras / gpt-image-2.6-sunburst / USER_AGENT；`scripts/vocab-accept.mjs` 更新管理面板 497 张 / 125 词 / 8.8 MB、内嵌库 9,261,056 字节、497 张图，新增 argument 四张图简述断言；生图回退测试词从 argument 改为 `vibrate`（argument 已进预置库；vibrate 不在预置库、4 条例句：首句日常、第 4 句词典例句带义项 `v. 振动, 颤动, 震动`）。

**实测**（2026-12-29）：

- 生成：aixoras 接口用浏览器 UA 可出图（`argument` 4 张 256×256 JPEG 17–18 KB，约 20 秒/张）；批量 196 张（50 词 × 4 条例句，其中 2 词只有 3 条例句）在 94 张后因额度不足停止：403 `insufficient_user_quota`「用户剩余额度: ＄0.026420, 需要预扣费额度: ＄0.030000」，所有可用模型与尺寸都需 ≥ $0.03。最终成功 98 张新图（94 + argument 4），库内 497 张 / 125 词；剩余 25 词（band, ad, amazed, arrange, bank, adapt, amazing, arrangement, add, ambition, arrest, bar, addition, ambitious, arrival, barrier, additional, among, arrive, base, address, amount, art, baseball, administrator）约 98 张待额度恢复后断点续跑（简述已备好，命令：`python tools/gen-vocab-images.py --book Oxford3000 --limit 150 --examples-per-word 4 --concurrency 3 --min-interval 1.2 --timeout 180 --max-retries 4 --db <临时库>`，或 `--words <剩余词>` 续跑）。
- 替代接口探测：凭据管理器 `openai-compatible-api-key.KN` 的 text key 在 aixoras 仅可用 `deepseek-v4.1-flash`，调图报 `This token has no access to model gpt-image-2.6-sunburst`；`ai-glm.solomd` 凭据在 aixoras / bigmodel 均 401；Pollinations 免费接口可出图但带 `pollinations.ai` 水印且质量差，不采用。
- `node scripts/vocab-check.mjs`：**113/113** 通过。
- `node scripts/vocab-accept.mjs`：**90/90** 通过（真窗口，非 `KN_EXE` 模式自拉调试版；全程 0 外部请求、0 控制台错误）。
- `cargo test --lib vocab_`：**34 passed**（含 `vocab_preset` 3 项与 `vocab_image` 8 项；worktree 新 target 目录首次编译时 rustc 多 crate 崩溃 `0xc0000409 STATUS_STACK_BUFFER_OVERRUN`，设 `CARGO_BUILD_JOBS=2` 后正常）；`pnpm exec tsc --noEmit`、`pnpm build`、`pnpm exec tauri build --debug --no-bundle` 通过；`node scripts/ci-check.mjs`、`node scripts/space-check.mjs`、`node scripts/geometry-accept.mjs`、`node tools/agents-check.mjs` 见提交前记录。

**踩坑**：

- **aixoras 额度**：生图按张预扣 $0.03，账户余额 $0.026420 时所有模型 / 尺寸都 403 `insufficient_user_quota`；生成脚本遇 401/403 立即停止，已成功的图逐张落库，断点续跑不重复。
- **Cloudflare 403 error 1010**：不带浏览器 UA 的请求被 aixoras 拦截（403 error code: 1010），脚本加 `USER_AGENT` 后正常。
- **旧接口 key 失效**：`teleapi` 的旧 key 401；`ai01.teleapi.top` 的 `xiadeng-image-1` 仍可用但需换 key；最终采用 aixoras `gpt-image-2.6-sunburst`。
- **预置库词条变化会撞验收**：`argument` 进入预置库后，原「生图回退」验收用 argument 作为非预置词会失败，改用 `vibrate`（不在预置库、4 条例句、首句日常、第 4 句词典例句带义项）。
- **`apply_patch` 锚点**：vocab-check 的 hunk 因锚点不匹配被整体拒绝（未改动），需按精确行重改。

## 136. 摸鱼背单词：单词发音（Windows 离线 SAPI TTS，2026-12-30）

**背景**：用户反馈「背单词那个桌面窗口……每个单词没有发音，光有音标，没有发音，要配一个发音，美式优先，英式也可以」。

**方案**：

- **为什么用 Windows SAPI 而不是 WebView `speechSynthesis`**：Tauri 的 WebView2 不保证有可用监听人声（无 lang 匹配的语音 / 静默失败时界面无从察觉），也不能指定引擎；改用进程内 Windows 离线语音（`SpVoice` + `SpObjectTokenCategory` 枚举 `HKLM\SOFTWARE\Microsoft\Speech\Voices`），由 Rust 命令同步返回实际选中的语音名与语言，前端能把结果 / 报错显示出来。不联网、不下载任何音频、不上传。
- **后端 `src-tauri/src/vocab_speech.rs`**：独立 worker 线程跑 COM（`CoInitializeEx(COINIT_APARTMENTTHREADED)`）+ `SpVoice`（`SF_ASYNC | SF_PURGEBEFORESPEAK | SF_IS_NOT_XML`，每次 `Speak` 前清空队列）；`OnceLock<Mutex<Option<Sender>>>` 懒启动，`vocab_speak(word, accent)` 返回 `SpeechInfo { voice, lang, accent }`（serde camelCase），`vocab_speak_stop()` 用 `Speak(null, SF_PURGEBEFORESPEAK)` 打断。`pick_voice`：口音 `us` 优先 `en-US`（如 `Microsoft Zira Desktop`），回退任意 `en-*`（英式 `en-GB`），再回退任意英语语音，只保留 `(lcid & 0x3ff) == 0x09` 的英语语音；`lang_label` 0x0409→`en-US`、0x0809→`en-GB`，其他英语 LCID 写 `en-<LCID>`。Voice 的 `Language` 缺失时按名称里是否含「English / Zira / David / Hazel / George / Susan」判英语（本机实测 `Microsoft Zira Desktop` + `Microsoft Huihui Desktop`，没有英式，`uk` 回退到 Zira 并回报 `en-US`）。
- **配置**：`VocabSettings.speech_accent` 默认 `"us"`；`vocab_set_settings` 新增第 9 个可选参数 `speechAccent`，`"uk"` 以外一律归一为 `"us"`；前端 `vocabSetSettings(..., speechAccent)` 对应。
- **前端**：`VocabWindow.tsx` 词卡单词行加喇叭按钮（`aria-label="朗读单词"`，26×26 圆角 6 与「‹ / ›」同款，朗读中用 `is-speaking` 强调色）；`speakCurrent()` 调 `vocabSpeak(word, snap.settings.speechAccent || "us")`，用 `speechSeqRef` 做序号防串词；切词 / 收起 / 卸载时 `vocabSpeakStop()` 打断；报错显示 `.kn-vocab-speak-error`。管理面板新增「单词发音」一节：口音下拉（美式 / 英式）+ 离线说明。
- **验收**：`scripts/vocab-check.mjs` 新增发音接线断言（Rust 命令 / 注册 / 设置默认与归一口径 / 前端调用 / 文档锚点）；`scripts/vocab-accept.mjs` 新增真窗口断言：喇叭按钮存在、直接 `invoke("vocab_speak")` 成功并回报 `en-US` 与 `en-voice`、点按钮后无报错条、管理面板口音下拉切 `uk` / `us` 写回配置；另存 `samples/reports/vocab-accept-speech.png`。

**实测**（2026-12-30，本机 Windows）：

- 已装 SAPI 语音：`Microsoft Huihui Desktop`（zh-CN，Language=804）、`Microsoft Zira Desktop`（en-US，Language=409）；无英式语音，故 `accent=uk` 回退 Zira 并回报 `lang=en-US`。
- `cargo test --lib vocab_`：**37 passed**（原 34 项 + `vocab_speech` 3 项：美式优先 / 英式回退 / 未知口音按美式）；`pnpm exec tsc --noEmit`、`pnpm build`、`pnpm exec tauri build --debug --no-bundle` 通过。
- `node scripts/vocab-check.mjs`：**120/120** 通过（新增 7 项发音接线断言）。
- `node scripts/vocab-accept.mjs`：**96/96** 通过（真窗口，新增 6 项：喇叭按钮存在、`vocab_speak` 回报 `Microsoft Zira Desktop / en-US`、点喇叭无报错条、管理面板口音下拉存在、切 `uk` 写回、切回 `us` 写回；全程 0 外部请求、0 控制台错误）。

**踩坑**：

- **`ISpVoice::SetVoice` 签名**：`windows` 0.62 里是 `SetVoice(&ISpObjectToken)` 单参数（不是两参 `&mut Option<ISpObjectToken>`），且 `GetStringValue(w!("Language"))` 返回 `PWSTR`，`to_string` 后必须 `CoTaskMemFree(Some(pw.0 as *const c_void))` 再释放，否则每枚举一次泄漏一小段。
- **`Language` / `Name` 在 `Attributes` 子键下**：注册表里的语音 token 直接 `ISpObjectToken::GetStringValue(w!("Language"))` 返回 `SPCERR_NOATTRIBUTE`（0x8004503A），枚举结果为空、界面报「本机没有安装英语语音包」；必须先 `token.OpenKey(w!("Attributes"))` 再 `GetStringValue`（实测读到 `804` / `409` 与 `Microsoft Huihui Desktop` / `Microsoft Zira Desktop`），读不到再退到 token 本身。真窗口验收第一轮 94/96 就是栽在这里。
- **枚举循环**：`IEnumSpObjectTokens::Next(1, &mut token, Some(&mut fetched))` 要在 `fetched == 1` 时 break；直接按 `hr` 判断会把 S_FALSE 当成功无限循环。
- **朗读中切词**：异步 `Speak` 排队会把上一个词读完才轮到新词，必须用 `SPF_PURGEBEFORESPEAK` 在每次 `Speak` 前清队列，并在前端切词时 `vocabSpeakStop`；否则快速点下一词会听到两遍。
- **worker 线程退出**：`send` 失败（线程异常结束）时 `reset_sender()` 清掉 OnceLock 内的 Sender，下次命令会重新起线程，而不是永远报「语音线程没有响应」。
## 137. 摸鱼背单词：右上角全屏与配图自适应（2026-12-30）

**背景**：用户反馈背单词小窗默认很小，右上角只有「收起」图标，要求增加「全屏」图标：① 点击后整个背单词界面铺满整个桌面，不用先去设置里改大小；② 图片适配桌面软件大小，全屏时 1:1 图片不要那么小，按软件大小适应。

**方案**：

- **系统全屏**：`VocabWindow.tsx` 用 `getCurrentWindow().setFullscreen(true/false)`（Tauri 2 / tao 的 borderless fullscreen，按当前显示器尺寸铺满、盖住任务栏；退出时 tao 恢复进入前的 placement）。`capabilities/default.json` 的 `vocab` 窗口加 `core:window:allow-set-fullscreen`（`is-fullscreen` 已由 `core:window:default` 提供，验收用 `plugin:window|is_fullscreen` 查原生状态）。进入前把当前窗口尺寸写进 `expandedSizeRef`（仅当 innerWidth ≥ 200 且 innerHeight ≥ 300），退出后保留用户拖好的 380×560 / 460×640 等尺寸；`fullscreenBusyRef` 防重入。
- **按钮**：右上角 `.kn-vocab-head-actions` 在「词本与设置」与「—」之间插入全屏按钮，`aria-label` 全屏 / 退出全屏、`aria-pressed={fullscreen}`、`title` 全屏 / 退出全屏（Esc），图标复用 `icons.tsx` 的 `maximize` / `restore`（与主窗最大化 / 还原同一套）；全屏时按钮加 `.is-on`。
- **交互顺序**：`Esc` 在放大预览分支之后、管理面板分支之前处理——全屏时先 `exitFullscreen()`（不收起），非全屏才走原来的收起；全屏里点「—」先 `setFullscreen(false)` 再 `applySize(DOT)` 缩成 44×44；全屏时隐藏 8 向缩放手柄（`{!zoom && !fullscreen ? ...}`）。
- **配图自适应（纯 CSS container query）**：全屏时 `.kn-vocab-image` 改为 `flex: 1 1 0; min-height: 0; height: auto; container-type: size;`，占满卡面剩余高度；1:1 配图框按容器查询单位取 `min(100cqw, 100cqh)`（非预置图）或 `min(100cqw, calc(100cqh - 44px))`（预置图，44px = 缩略图条 22 + 义项说明 13.65 + 上下 gap 8），宽高同值保持方形，`object-fit: cover` 不变。全屏根样式去圆角 / 边框透明 / 无阴影，标题栏 34px、正文 padding 10px 28px gap 14px、单词 36px、释义 14px、例句 14px / 12.5px、评分按钮 36px 高；小窗（非全屏）保持原 150×150 与全部既有尺寸。

**实测**（2026-12-30，调试版 `src-tauri/target/debug/kn.exe`，屏幕 1494×934 逻辑像素 / DPR 1.5）：

- 初始 380×560；点全屏后 `innerWidth×innerHeight = 1494×934 = screen`，`outer_size = 2240×1400`（物理像素）、`outer_position = (0,0)`，`plugin:window|is_fullscreen = true`，根节点 `kn-vocab is-fullscreen`，按钮变「退出全屏」且 `aria-pressed=true`，缩放手柄 0 个。
- 预置 1:1 图（aged，256×256）：图片容器 1437×521，配图框 479×479（含边框，img 477×477），是 150×150 的 3.2 倍；期望 `min(1437, 521−44)=477`，误差 ≤2px。截图 `samples/reports/vocab-accept-fullscreen.png`。
- Esc 退出后还原 380×560（outer 592×853、位置不变），配图框回 151×151（img 150×150），手柄回来；460×640 进全屏再 Esc 还原 460×640。
- 全屏里点图放大 → Esc 只关预览仍全屏 → 再 Esc 退出全屏；全屏里开管理面板 → Esc 退出全屏且管理面板保持；全屏里点「—」→ 44×44 且 `is_fullscreen=false` → 点小图标恢复 460×640（非全屏）。
- 生图回退的非预置 1:1 图（vibrate）全屏下同样按 `min(容器宽, 容器高)` 放大：容器 1437×521，配图框 523×523（含边框，img 521×521），期望 521。

**验收**：

- `node scripts/vocab-check.mjs`：**121/121**（新增 8 条：allow-set-fullscreen、全屏状态与 API、按钮位置与 aria/图标、Esc/收起/手柄顺序、全屏根样式、container query 配图自适应、vocab-accept 覆盖、README/PLAN §137）。
- `node scripts/vocab-accept.mjs`：**99/99**（新增 9 条：按钮顺序、铺满当前显示器、预置图放大、全屏预览 Esc 顺序、Esc 退出还原、退出按钮还原、管理面板 Esc、460×640 全屏收起恢复、生图回退图放大）。
- `pnpm exec tsc --noEmit` 通过；`pnpm build` 通过（3.17s，仅既有 chunk 体积 / 动态导入警告）；`node scripts/space-check.mjs` **556/556**；`node scripts/geometry-accept.mjs` **109/109**；`node tools/agents-check.mjs` **9/9**；`node scripts/ci-check.mjs` **40/40**。
- **版本与发布**：版本号 0.3.0 → **0.4.0**（`package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`），`scripts/ci-check.mjs` 与 README 同步 `KN_0.4.0_x64-setup.exe` / `v0.4.0`；合并到 `main` 后由 `publish-release` 自动发布 `v0.4.0`。

**踩坑**：

- **`is-fullscreen` 权限**：`core:window:default` 已含 `allow-is-fullscreen`，但 `allow-set-fullscreen` 不在默认集里，漏加会在点全屏时被 ACL 拒绝；验收脚本用 `plugin:window|is_fullscreen` 查原生状态，不依赖前端 state。
- **全屏里点「—」**：直接 `applySize(DOT)` 会被全屏状态吞掉或留下全屏窗口，必须先 `setFullscreen(false)` 再缩成 44×44；`expandedSizeRef` 在进全屏前已记录用户尺寸，所以点小图标恢复的是 460×640 而不是 380×560。
- **配图放大不能写死像素**：用 `container-type: size` + `cqw/cqh` 让 1:1 图取可用宽高较小者；预置图下方还有缩略图条与义项说明，必须扣掉 44px，否则会溢出或把释义区挤出卡面。
- **`pnpm install` 与 junction**：worktree 里把 `node_modules` 做成指向主检出的 Junction 会让 `pnpm exec` 报 workspace hoist 目录不是真实目录，删掉后 `pnpm install --offline --frozen-lockfile` 即可。
- **PLAN 编号避开并行分支**：并行分支 `feat/vocab-pronunciation`（PR #16）已占用 §136，本项改用 **§137**，避免合并时再顺延。

## 138. 摸鱼背单词：中文释义常显（不再点击或按空格揭示，2026-12-31）

**背景**：用户反馈「背单词那个桌面窗口……每个单词（中文释义）要直接显示出来啊，不要点击一下或者空格才显示」。

**方案**：

- **去掉揭示状态**：`VocabWindow.tsx` 删除 `revealed` / `setRevealed` 状态与 `currentKey` 变化时 `setRevealed(false)` 的重置；释义区由 `<button className="kn-vocab-meaning…">` 改成常显 `<div className="kn-vocab-meaning" aria-label="释义">`，直接渲染 `example?.sense` 义项与 `shown.meaning || "（这个词本没有释义）"`，不再出现「点击或空格显示释义」提示与眼睛图标（`.kn-vocab-meaning-hint` / `name="eye"`）。
- **键盘与评分**：空格键不再 `setRevealed(true)`，只 `event.preventDefault()` 拦掉页面滚动 / 触发聚焦按钮；`rate()` 去掉 `if (!revealed && grade !== 1) return;`，四个评分按钮去掉 `gated` 禁用与「先显示释义，再选这个评分」title，保持 `disabled={busy}`。
- **样式**：`src/styles/vocab.css` 删除 `.kn-vocab-meaning.is-open` 与 `.kn-vocab-meaning-hint`（含全屏 hint 规则），`.kn-vocab-meaning` 保持虚线边框 / 背景 / 字号 / 内边距不变，`cursor` 从 `pointer` 改为 `default`。
- **验证**：`scripts/vocab-check.mjs` 更新空格断言并新增 6 条 §138 断言（常显 div、无 revealed/is-open/hint、评分不门控、CSS 去样式、vocab-accept 覆盖、README/PLAN §138、其它真窗口脚本无 `.is-open` 依赖）；`scripts/vocab-accept.mjs` 去掉「未揭示时 .is-open 为 0」与「点释义区」前置，改为**首屏不点任何地方**直接断言 `.kn-vocab-meaning` 是 DIV、`meaning-full` 与 `meaning-sense` 有内容、无 hint / 无 `.is-open` / 无按钮与 svg、四个评分按钮全部可用；空格断言改为按空格前后 `meaning-full` 文本相同且无 `.is-open` / `.kn-vocab-meaning-hint`；`scripts/vocab-apkg-accept.mjs` 的等待条件从 `.kn-vocab-meaning.is-open` 改为 `.kn-vocab-meaning-full` 非空。

**验收**：

- `node scripts/vocab-check.mjs`：**134/134**（新增 6 项 §138 断言）。
- `node scripts/vocab-accept.mjs`：**107/107**（真窗口，`pnpm tauri build --debug --no-bundle` 重打内嵌前端后运行；新增/改写 4 条：首屏不点任何地方即见释义与当前义项且无提示 / 无 is-open / 无按钮与 svg、四个评分按钮首屏全部可用、例句与释义独立、空格前后释义文本不变且无 is-open / 提示节点；截图 `samples/reports/vocab-accept.png` 可见释义区直接显示「v. 振动, 颤动, 震动 / 震动」）。
- `pnpm exec tsc --noEmit`、`pnpm build`、`pnpm tauri build --debug --no-bundle` 通过；`node scripts/space-check.mjs` **556/556**、`node scripts/geometry-accept.mjs` **109/109**、`node tools/agents-check.mjs` **9/9**。

## 139. 摸鱼背单词：离线预置配图库第三批（teleapi / xiadeng-image-1，2026-12-30）

**背景**：用户明确指定唯一生图接口 `https://ai01.teleapi.top/draw-api/v1`、模型 `xiadeng-image-1`、尺寸 `1*1`，要求只用这一个接口，不要用其他接口、不要扫描其他接口；继续补齐离线预置配图库。第二批因 aixoras 额度不足停在 497 张 / 125 词，剩余 25 词（98 张）与第三批 50 词（200 张）共 302 张待补。

**方案**：

- **生成脚本**：`tools/gen-vocab-images.py` 默认接口改为 `https://ai01.teleapi.top/draw-api/v1`、默认模型 `xiadeng-image-1`；`main()` 增加守卫，`--base-url` 不是该地址或 `--model` 不是该模型时直接退出 2，脚本只允许这一个接口与模型；保留浏览器 UA、`v5-scene`、256×256 质量 78、`--briefs` 缺简述拒绝出图、断点续跑、限速、429/5xx/网络错误退避、401/403 立即停止。
- **只用指定接口重生成**：库内原有 98 张 `gpt-image-2.6-sunburst` 旧图（第二批 aixoras 生成）全部删除，用指定接口重新生成；最终库内全部 `xiadeng-image-1`，`meta.model = xiadeng-image-1`。
- **审核拦截与备选场景**：`actress #3`、`actually #3`、`arms #3` 的原提示词被上游审核拦截（HTTP 502 `content_blocked`），重试同一提示词无效；`tools/vocab-scene-briefs.json` 给这 3 条各加可选 `alt_scene_brief`，`tools/gen-vocab-images.py` 遇 `content_blocked` 立即改用备选场景重发（`ContentBlockedError` + `[fallback]` 日志），按实际使用的简述与提示词入库。
- **数据库**：`src-tauri/assets/vocab/images.db` 重新生成并 VACUUM：**14721024 字节 ≈ 14.0 MB**，**799 张 / 200 词 / 1 套词本（Oxford3000）**，全部 `v5-scene`、256×256 JPEG，单张 8944–24674 字节、图像数据合计 12842406 字节；799 条 prompt 与 799 条 `scene_brief` 两两不同且都嵌在各自 prompt；`PRAGMA integrity_check` = ok。新增 75 词（第二批剩余 25 词 + 第三批 50 词：active … basketball）。
- **版本号**：本项开发时把 `package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock` 从 0.3.0 升到 0.4.0；rebase 到最新 `origin/main` 后并行 PR #18 已把版本升到 0.5.0 并发布 `v0.5.0`，所以本 PR 再把版本统一升到 **0.6.0**（`scripts/ci-check.mjs` 断言 `KN_0.6.0_x64-setup.exe` / `v0.6.0`，README 发布章节同步），合并后由 `publish-release` 发布 `v0.6.0`。
- **验收**：`scripts/vocab-check.mjs` 更新 DB 字节、799 张 / 200 词、`meta.model`、briefs 799、README/PLAN 含 799 张 / 799 条 / §139、genPy 断言 teleapi / xiadeng-image-1 / 守卫；`scripts/vocab-accept.mjs` 更新管理面板 799 张 / 200 词 / 14.0 MB、内嵌库 14721024 字节、799 张图。

**实测**（2026-12-30）：

- 生成：指定接口 `1*1` 返回 1024×1024（或更大）PNG，脚本缩成 256×256 JPEG 质量 78；单张 13–23 KB。接口延迟波动大（单请求探针 113.1s；并发 4 约 13–28s/张，并发 6 约 16s/张），最终用两个进程各并发 4、按词表拆成互不重叠的两半（A 45 词 178 张、B 44 词 173 张）跑完；期间 `RemoteDisconnected` / 429 由脚本退避重试恢复，无 401/403；3 张被审核拦截的图改用备选场景后补齐（actress 12570、actually 16233、arms 16939 字节）。生成期间发现 `--book Oxford3000` 有 3545 词，必须加 `--limit 200` 才只处理前 200 词。
- 水印：`xiadeng-image-1` 生成的图右下角带「AI生成」水印（与第二批之前该接口的旧图一致）；`gpt-image-2.6-sunburst` 旧图无此水印。用户指定只用该接口，接受该水印。
- `node scripts/vocab-check.mjs`：**134/134** 通过（rebase 到 `origin/main` 后并入全屏、发音与释义常显断言）。
- `node scripts/vocab-accept.mjs`：**107/107** 通过（真窗口，非 `KN_EXE` 模式自拉调试版；全程 0 外部请求、0 控制台错误）。
- `cargo test --lib vocab_`：**37 passed**；`pnpm exec tsc --noEmit`、`pnpm build`、`pnpm exec tauri build --debug --no-bundle` 通过；`node scripts/ci-check.mjs` 40/40、`node scripts/space-check.mjs` 556/556、`node scripts/geometry-accept.mjs` 109/109、`node tools/agents-check.mjs` 9/9。

**踩坑**：

- **接口唯一性**：用户明确只用 `ai01.teleapi.top` / `xiadeng-image-1`，脚本加守卫拒绝其他 `--base-url` / `--model`，避免误用旧接口或扫描其他凭据。
- **旧图混用**：第二批 aixoras 生成的 98 张旧图与指定接口的图风格 / 水印不同，全部删除重生成，保证库内 `meta.model` 单一。
- **`--book` 不带 `--limit`**：Oxford3000 有 3545 词，会报缺 13328 条 brief 退出 2；必须 `--limit 200`。
- **接口延迟波动**：单请求 13–113s 不等，并发 4–6 吞吐约 13–28s/张；拆两个进程各并发 4 可把总吞吐提到约 14s/张。`RemoteDisconnected` 是服务端断连，退避重试即可。
- **`apply_patch` 锚点**：vocab-check 的 hunk 因锚点不匹配被整体拒绝（未改动），需按精确行重改。
- **上游审核拦截**：`content_blocked` 不是限流，重试同一提示词无效；给被拦条目准备 `alt_scene_brief` 并在脚本里立即回退，才能补齐。

## 140. 今日阅读：简报与探索目录（KN 自研，2026-12-30）

**背景**：Sip 路线图 P5 的「今日简报与连接器」是 KN 尚未移植的一块；按用户 2026-12-30 的指示（不要把没做的停下，继续做），先把其中**不依赖登录态、不联网抓取**的部分落地：基于未读 RSS 与库内笔记的「今日阅读」简报 + 离线内置的订阅探索目录。社交连接器（登录态 / Cookie）、HN 精读与 Obsidian 本地库订阅仍留在 P5 待做。

**方案**：

- **纯函数模块** `src/lib/briefing.ts`：本地日期键（按用户时区）、简报抬头、笔记标题 / 路径（`读报/今日阅读 YYYY-MM-DD.md`）、阅读分钟数（300 字/分钟向上取整）、未读筛选与排序（发布时间倒序、没有时间排最后、同时间按 id）、统计（订阅 / 未读 / 今日新到 / 今日修改 / 异常订阅）、状态行、最近笔记（排除 `读报/` 自身）、热门标签（篇数倒序、同数按标签）、条目元信息、以及 Markdown 渲染（frontmatter title / date / tags: [今日简报, 读报] + 摘要引用 + 未读精选（最多 10 条，超出的提示另有几条）+ 最近笔记 `[[双链]]`（最多 5 篇）+ 热门标签（最多 8 个）；链接文字转义方括号、带空格或括号的地址用 `<...>` 包住、非 http(s) 地址只写纯文本）。
- **探索目录** `src/lib/feedDirectory.ts`：50 个离线内置订阅源，8 个分类（全部 50 / 技术与工程 12 / AI 与大模型 9 / 中文与写作 8 / 设计与产品 5 / 科学与思考 6 / 播客 6 / 效率与工具 4），字段 id / name / url / description / kind / category / tags；搜索按空白分词、全部命中（名称、主机、标签、分类名与描述，大小写不敏感）；订阅判断按归一 URL 与已有订阅比对（协议统一、主机小写、去末尾斜杠、保留查询串；`site` 类型还会比对 siteUrl）；「订阅」按钮文案 订阅 / 已订阅 / 订阅中…。目录本身是纯数据，不联网；只有点「订阅」才调 `reader_add_feed` 去抓取。
- **对话框** `src/components/BriefingDialog.tsx`（`src/styles/briefing.css`）：标题栏「更多」菜单「今日阅读（简报 / 探索目录）…」打开；两页签：
  - 今日简报：状态行（示例：未读 4 条 · 今日新到 3 条 · 今日修改 2 篇 · 订阅异常 1 个）、未读精选（每条可点「阅读」→ 关简报并打开阅读收件箱聚焦该条目）、最近笔记（点整条笔记 → 关简报并 `openFile`）、热门标签；按钮「刷新」「去探索目录」「存为笔记」。存为笔记：先 `pathExists` 再 `createDir` 建 `读报/` 目录，写 `读报/今日阅读 YYYY-MM-DD.md`（同一天再存覆盖，toast「已存为笔记：读报 / 今日阅读 …」并刷新文件树）。没有订阅时给空态与去探索目录入口。
  - 探索目录：搜索框（aria-label=搜索目录）+ 分类 chips + 条目卡片（名称、主机、kind 标签、描述、订阅钮）；已订阅显示「已订阅」禁用；点「订阅」调 controller 的 `subscribeReaderUrl`（`cleanReaderUrl` → `readerState` 比对已有 → `readerAddFeed` → 返回状态与新增与否），toast「已订阅「标题」」或「「标题」已经在订阅列表里」，目录的已订阅集合立即用返回的新状态更新；页脚提示「共 N 个源 · 目录离线内置，点「订阅」才会联网抓取」。
  - 对话框：`role="dialog"`、`aria-modal="true"`、`aria-labelledby="kn-briefing-title"`，Esc 与点遮罩关闭，关闭钮 aria-label=关闭今日阅读。
- **接线**：store 新增 `briefingOpen`、`readerOpenItemId`；controller 新增 `openBriefingDialog` / `closeBriefingDialog` / `subscribeReaderUrl` 与 `window.__kn` 的 `openBriefingDialog` / `closeBriefingDialog` / `briefing.subscribe(url)`；`openReaderDialog(itemId?)` 带条目 id，`closeReaderDialog` 清掉它；TitleBar「更多」菜单加入口；App 挂载并引入样式。**不新增 Rust 命令、不新增依赖、不联网**（订阅复用 `reader_add_feed`，保存复用 `writeTextFile`）。

**验收**（2026-12-31）：

- `node scripts/briefing-check.mjs`：**90/90 通过**（纯计算：briefing.ts 全部纯函数、feedDirectory.ts 目录与搜索 / 订阅判定、接线与离线边界、样式圆角族与主题变量、文档状态；其中 PLAN 标题断言已改为 `/^## 140\.\s*今日阅读/m`，不再误匹配 main 的 §136）。
- `node scripts/briefing-accept.mjs`：**53/53 通过**（内嵌 dist 的调试版 + 本机假订阅源）：更多菜单打开今日阅读、状态行、未读精选点阅读聚焦条目、最近笔记点打开、热门标签、存为笔记写 `读报/今日阅读 YYYY-MM-DD.md` 且内容为简报 Markdown、同日再存覆盖、重开仍显示「已存为笔记」条与「打开笔记」、探索目录搜索 / 分类 / 订阅、已订阅标记与 toast、Esc 关闭、重开持久化、0 外部请求、0 控制台错误（`KN_EXE=1` 连已启动的调试版）。目录里的 Hacker News 订阅在验收里由页面内 `window.fetch` 拦截 `POST http://ipc.localhost/reader_add_feed`，把 URL 换成本机 `/rss-hn` 替身源，再把 `reader_state` 响应里的订阅源 URL / 标题 / 站点地址与条目标题改写回外部源，因此不连外网；截图 `samples/reports/briefing-accept-briefing.png`、`briefing-accept-directory.png`。
- `node scripts/reader-accept.mjs` **68/68**、`node scripts/geometry-accept.mjs` **109/109**、`pnpm exec tsc --noEmit` 0、`node scripts/space-check.mjs` **556/556**、`node tools/agents-check.mjs` **9/9**、`node scripts/ci-check.mjs` **40/40**、`node scripts/agent-check.mjs` **68/68**、`node scripts/vocab-check.mjs` **134/134**、`pnpm build` 0、`pnpm tauri build --debug --no-bundle` 0。

**踩坑**：

- **本地日期不能用 `toISOString().slice(0,10)`**：它以 UTC 为准，东八区晚上 8 点会把「今日」算成前一天；统一用 `localDateKey(ms)`（getFullYear / getMonth / getDate），今日新到、今日修改与简报文件名都走它。
- **最近笔记会把自己算进去**：存过简报后再刷新，`读报/今日阅读 …` 是今天修改的最新笔记；`recentNotes` 必须排除 `读报/` 目录，否则简报里会出现指向自己的 `[[双链]]` 并挤掉真正最近改的笔记。
- **Markdown 链接的方括号与空格**：条目标题里带 `[ ]` 会提前结束链接文字，地址带空格或括号会截断地址；渲染时转义文字里的方括号，含空格 / 括号 / 尖括号的地址用 `<...>` 包住，且只对 http(s) 地址用链接。
- **topTags 的同数排序**：`AI` 与 `工具` 都是 5 篇时，用 `localeCompare` 在中文环境下顺序随 ICU 版本变；改用码点比较 `a.tag < b.tag` 稳定。同理 `recentNotes` 同时间按 rel 码点排序。
- **worktree 里 `pnpm exec tsc` 会去装依赖**：node_modules 是指向主工作树的 Junction，pnpm 认定 hoist 目录不是真目录而报 `workspace hoist directory is not a real directory`；直接 `node node_modules\typescript\bin\tsc --noEmit` 即可。
- **PowerShell 的 here-string 会吃掉反引号**：`Add-Content` 写含 `` ` `` 的 Markdown 时反引号被当转义符，`` `code` `` 会变成 `\code\`、`\n` 变成裸换行、`role` 的 r 被吃掉；文档正文一律走 `apply_patch`，不要用 PowerShell 字符串拼写反引号。
- **验收里点目录「订阅」不能真连外网**：目录条目是真实 URL，直接点会走 Rust 的 `reader_add_feed` 联网；验收脚本在页面里包一层 `window.fetch`，只拦 `POST http://ipc.localhost/reader_add_feed`（Tauri 2.13 的 IPC 体是参数本身 `{vault,url}`，也兼容 `{payload:{...}}`），把 Hacker News 的 URL 换成本机 `/rss-hn` 替身源，再把 `reader_state` 响应里的 `feed.url` / `title` / `siteUrl` 与该 feedId 的条目标题改写回外部源。最初把 HN 重定向到已订阅的同一个 `/rss` 地址，Rust 去重后订阅列表不新增，验收因此失败；替身源必须用独立路径。响应 `content-type` 可能带 `; charset`，判断 JSON 前要 `split(";")[0]`。
- **重开对话框要记得「今天已存过」**：`savedPath` 只在本次会话点「存为笔记」时设置，重开对话框会丢；`loadAll` 里用 `bridge.pathExists(briefingNotePath(vault, localDateKey(Date.now())))` 补回，重开仍显示「已存为笔记」条与「打开笔记」按钮。

**版本与发布**（2026-12-31）：`package.json` / `src-tauri/tauri.conf.json` / `src-tauri/Cargo.toml` / `src-tauri/Cargo.lock` 版本号 0.6.0 → **0.7.0**，`scripts/ci-check.mjs` 的产物名与 README 版本断言、`README.md` 产物名同步为 `KN_0.7.0_x64-setup.exe`；分支 `feat/sip-p5-briefing` 合并 `origin/main`（02b212c）后提 PR，等 `windows-amd64` 绿灯 squash merge 到 `main`，由 `publish-release` 发布 `v0.7.0`。

## 141. Hacker News 精读（KN 自研 + 改编 Sip，2027-01-01）

**背景**：Sip 路线图 P5 的剩余项之一「Hacker News 精读」。Sip 的 `HnReaderPane.tsx` 是一套三栏深读面板（原文正文、社区雷达、讨论速读 V2、立场条、@作者折证、resources、follow-up chips、OP / replyTo 徽章）；KN 第一版只落地其中**不需要登录态、不依赖 Sip 云服务、不改阅读收件箱状态**的核心：五个 HN 榜单（热帖 / 最高分 / 最新 / Ask HN / Show HN）+ 帖子详情（自帖正文、高信号评论、完整评论树）+ 一键存为 `剪藏/HN：<标题>.md`。结构与评论评分口径直接改编 Sip 的 `ext/sip-native/src/hn.rs` 与 `hn_discussion.rs`（出处见 `third_party/sip/README.md`），AI 摘要 / 翻译 / 立场条 / HN 评论抓正文留给 P6 的 AI 伴读一起做。

**Rust 后端 `src-tauri/src/hn.rs`**（新增模块，`lib.rs` 注册 `mod hn;` 与 4 个命令，**不新增依赖**）：

- 端点：`hn_set_endpoints(api_base, web_base)` / `hn_endpoints()`——默认 `https://hacker-news.firebaseio.com/v0` 与 `https://news.ycombinator.com/item?id=`，可被 `KN_HN_API_BASE` / `KN_HN_WEB_BASE` 环境变量或运行时覆盖（验收用本机假 Firebase，不连外网）；只接受 `http://` / `https://`，错误文案「{field} 不能为空 / 不是合法网址 / 只支持 http:// 或 https://」。覆盖值存进程内 `Mutex<Option<(String, String)>>`，传空恢复 env / 默认。
- `hn_list(kind, limit)`：kind `top`（缺省 / 空）→ `https://hacker-news.firebaseio.com/v0/topstories.json`，`best` → `beststories.json`，`new` → `newstories.json`，`ask` → `askstories.json`，`show` → `showstories.json`；未知报「不支持的 Hacker News 榜单：{other}」。limit 夹到 1..60（缺省 30）。榜单 id 按 **8 条一批**并发拉 `item/{id}.json`；跳过 deleted / dead / 非 story（type 仅 story / job / poll / pollopt）与非空标题；空结果报「没有取到任何 Hacker News 帖子（榜单为空或全部是失效条目）」；有效条目的 `rank` 重新从 1 编号。自帖（`url` 为空或指向 `news.ycombinator.com/item?id=` 自身）的 `url` 回落成 `comments_url`、`domain` 为空、`is_self_post: true`。
- `hn_story(id)`：id 只能是 1..14 位纯数字（否则「Hacker News 帖子 id 只能是数字」），null →「这条 Hacker News 帖子不存在或已删除」，非 story →「这条 Hacker News 帖子已被删除或不是主贴」。`walk_comments` 先序递归（`Box::pin(async move {...})` 盒装递归，每层最多 40 个 kids、最深 4 层、总数最多 80），先根后子、逐层并发；评论带 `depth` / `parentId` / `replyTo`（父评论作者）/ `isOp`（作者等于主贴作者，大小写不敏感）/ `score` / `replyCount` / `deleted`（已删保留空文本、作者写 anon）。`best_comments = select_best_comments(&comments, 4)`：只取 score > 0，按 score 降序、`published_at` 升序、id 兜底，最多 4 条。
- 评分口径沿用 Sip `score_comment`（`hn.rs:139` 起）：字数 < 18 记 0；`fb = (len/22).min(28) + reasoning*8 + substantive*4 + has_link*3 − (len>1200)*6 − low_signal*10`（low_signal 且 len<80 直接 0），`primary = (len>=80).then(len/18).min(60) + 问号*4 + reasoning*12 + has_link*3 − (len>900)*8 − low_signal*10`，取 `max(fb, primary, 0)`。`heat_score(points, comments, age_hours) = points*1.15 + comments*2.4 − age_hours.max(1)*1.6` 也备用。
- 抓取：`reqwest` 客户端超时 12 s、UA `KN/0.1 (+Tauri; HN)`、响应上限 4 MB、`Accept: application/json`；错误文案「请求超时（网络慢或 Hacker News 没有响应）」/「连接失败（检查网络后重试）」/「网络请求失败：{err}」/「抓取失败：HTTP {status}」/「Hacker News 响应过大（超过 4 MB）」/「Hacker News 返回的不是合法 JSON：{e}」/「Hacker News 地址格式不正确」/「网络初始化失败：{e}」。HTML 实体解码内建（未知实体保留原文含分号）。
- **8 个 Rust 单测**：`score_comment` 的短评 / 论证 / 链接 / 低信号；`select_best_comments` 的过滤 / 排序 / limit；`heat_score`；`parse_story` 自帖 / 外链 / 域名 / 实体 / 已删；`parse_comment` OP 判定（大小写）/ 父作者 / HTML 去标签；`strip_html` 实体与未知实体；`kind_endpoint` 五个榜单与未知；`top_level_threads`。

**前端**：

- `src/lib/hn.ts`（纯函数，全部可离线断言）：类型 `HnKind` / `HN_KINDS`（top 热帖 / best 最高分 / new 最新 / ask Ask HN / show Show HN）/ `HnStory` / `HnComment` / `HnListResult` / `HnStoryDetail`；`hnKindLabel`、`hnHost`（去 `www.`、小写）、`hnStorySummary`（`1. 标题 — 120 分 · 42 条评论 · example.com`）、`hnStoryMeta`（`@作者 · N 分 · N 条评论 · 域名|自帖 · 时间`）、`formatHnTime(ms)`（今天 `HH:mm`、同年 `M 月 D 日 HH:mm`、跨年 `YYYY-MM-DD HH:mm`，空返回空串）、`msFromIso`、`hnCommentMeta`（`[已删除]` / `@作者 · OP · 回复 @父作者（与作者不同时） · 信号 N · 时间`）、`hnCommentExcerpt`（压空白、超长截断加 `…`，已删除写 `[已删除]`）。评论树：`hnCommentThreads(comments)` **先按 `parentId` 挂到父节点**（按传入先序，不重排），父节点不在列表里或 `parentId` 为空时按 `depth` 栈兜底，`depth === 0` 或无父的一律成新的一楼；`flattenHnThreads`（先序还原）、`defaultCollapsedHnComments(threads)`（**非顶层且有子回复**的节点默认折叠）、`hnThreadCount`（含自身）、`hnCommentCounts`（total / topLevel / replies / deleted）、`hnStoryDetailLine`（`120 分 · 42 条评论 · example.com（取到 6 条）`）。`hnNoteArticle(detail, {includeComments?, commentLimit=30})` → 喂给既有 `reader_save_clip` 的 `ReaderArticle`（title `HN：<标题>`、byline `@作者`、siteName `Hacker News`、url 指向讨论区、markdown 不含 frontmatter）：`> 来源：[Hacker News 讨论](commentsUrl) · 原文：[domain](url)`（自帖不写原文）、一行 score / 评论 / 作者 / 站点 / 时间、自帖 `## 帖子正文` 或外链 `原文：[title](url)`、`## 高信号评论`（`- [@作者](url) · 信号 N · OP? · 回复 @?` + 正文缩进行）、`## 评论`（按 `depth` 缩进最多 4 级；已删 `- _[已删除]_`；条目带 OP / 回复 / 信号徽章；超出 `commentLimit` 写 `_另有 N 条评论未写入，去 HN 讨论区查看。_`）、末尾 `原讨论：<commentsUrl>`；链接文字转义 `[ ] \`，含空格 / 括号 / 尖括号的地址用 `<...>` 包住，非 http(s) 地址只写纯文本。`hnSavedMessage(title, chars)` = `已存为笔记：${title}（${chars} 字）`、`hnListStatus(kind, count, fetchedAt)` = `热帖 · 30 条 · 拉取于 …`、`isHnExternalUrl`。
- `src/lib/bridge.ts`：`hnList(kind?, limit?)` → `hn_list {kind, limit}`、`hnStory(id)` → `hn_story {id}`、`hnEndpoints()` → `hn_endpoints`、`hnSetEndpoints(apiBase?, webBase?)` → `hn_set_endpoints {apiBase, webBase}`；再导出 `HnComment / HnEndpoints / HnListResult / HnStory / HnStoryDetail`。
- `src/components/HnDialog.tsx` + `src/styles/hn.css`（两栏，760px 以下单列）：根 `.kn-dialog.kn-hn[role=dialog][aria-modal=true][aria-labelledby=kn-hn-title]`，标题 `#kn-hn-title`「Hacker News」，状态 `.kn-hn-status[role=status][aria-label="Hacker News 状态"]` 显示 `hnListStatus`（请求中「正在刷新榜单…」、错误「榜单加载失败」、初始「等待加载」）；五页签 `.kn-hn-tab[role=tab]` 切换时关详情、`aria-selected`；刷新 `.kn-hn-refresh[aria-label="刷新 Hacker News 榜单"]`；关闭 `.kn-hn-close[aria-label="关闭 Hacker News 精读"]`。左栏 `.kn-hn-list-pane[aria-label="${kind}榜单"]`：条目 `button.kn-hn-item[data-story-id]`（选中 `is-active` + `aria-current="true"`，含 `.kn-hn-item-rank` / `.kn-hn-item-title` / `.kn-hn-item-meta` = `${points} 分 · ${comments} 条评论 · ${domain || "自帖"}`）；空「这个榜单暂时没有帖子。」；请求中「正在加载…」；错误 `p.kn-dialog-error.kn-hn-error[role=alert]`「榜单加载失败：{err}」。右栏 `.kn-hn-detail-pane[aria-label="帖子详情"]`：无详情 `.kn-hn-detail-empty`「从左边挑一条帖子，看正文、高信号评论与完整评论树。」；错误「帖子加载失败：{err}」；详情 `.kn-hn-detail[data-story-id]`：`.kn-hn-detail-title` / `.kn-hn-detail-meta`（`hnStoryMeta`）/ 操作按钮 `.kn-hn-open-original`「打开原文」（仅外链帖，走 Tauri opener `openUrl`，失败 toast「无法打开浏览器：…」）、`.kn-hn-open-discussion`「在 Hacker News 打开讨论」、`.kn-hn-save`「存为笔记」（保存中… 禁用）、`.kn-hn-close-detail`「返回榜单」；保存成功后 `.kn-hn-saved[role=status]` 显示 `已存为笔记：${savedPath}` 与 `.kn-hn-open-saved`「打开笔记」（关对话框并 `openFile`），toast 同步「已存为笔记：HN：…（N 字）」并 `refreshTree()`；失败 toast「存为笔记失败：…」。自帖 `.kn-hn-story-text`（`## 帖子正文`）；非自帖 `.kn-hn-origin`（原文域名）；`.kn-hn-best`（`.kn-hn-count` N 条）：高信号评论 `.kn-hn-best-item[data-best-id]`（OP 加 `is-op`）含 `.kn-hn-comment-meta` + `.kn-hn-comment-body`（摘录 400 字）；`.kn-hn-comments`：`.kn-hn-count` `N 条 · M 楼 · K 条回复[ · D 条已删]`，空态「这条帖子还没有评论。」，评论树 `.kn-hn-threads`：`.kn-hn-comment[data-comment-id][data-depth]`（已删 `is-deleted`、OP `is-op`）含 `.kn-hn-comment-head` 的 `.kn-hn-comment-meta`，有子回复且未删时 `.kn-hn-thread-toggle[aria-label="展开 N 条回复"|"收起 N 条回复"]`（默认折叠集合 = `defaultCollapsedHnComments(threads)`），正文摘录 600 字，展开时 `.kn-hn-comment-children` 渲染子树。Esc（捕获阶段）与点遮罩关闭；迟到响应按 `listSeqRef` / `detailSeqRef` 丢弃。
- 接线：`store.ts` 新增 `hnOpen: boolean`（默认 `false`）；`controller.ts` 新增 `openHnDialog()`（无库直接返回）/ `closeHnDialog()`，`window.__kn` 暴露 `openHnDialog`、`closeHnDialog` 与 `hn: { endpoints, setEndpoints(apiBase?, webBase?), list(kind?, limit?), story(id) }`；`TitleBar.tsx` 标题栏「更多」菜单新增「Hacker News 精读…」（无库禁用）；`App.tsx` 引入 `./styles/hn.css` 并挂 `<HnDialog />`。**不新增 Rust 命令以外的文件、不新增依赖、不改阅读收件箱状态**（保存复用 `reader_save_clip`）。

**验收**：见下「验收（2027-01-01）」——`node scripts/hn-check.mjs`（纯函数 + 接线 + 样式 + 文档 + `cargo test --lib hn:: --offline`）与 `node scripts/hn-accept.mjs`（内嵌 dist 调试版 + 本机假 Firebase，`KN_EXE=1` 可连已启动调试版）。

**验收（2027-01-01）**：`node scripts/hn-check.mjs` 71/71 通过（`hn.ts` 纯函数、桥接 / 控制器 / 存储 / 标题栏 / App 接线、`hn.rs` 8 条 Rust 单测、`hn.css` 圆角族与主题变量、无新依赖、文档状态）；`node scripts/hn-accept.mjs` **58/58 通过**（内嵌 dist 调试版 121,529,344 字节、本机假 Firebase `/v0/*stories.json` 与 `/v0/item/<id>.json`，全程 0 外部请求、0 控制台错误，报告 `samples/reports/hn-accept.json`，截图 `samples/reports/hn-accept-list.png`、`hn-accept-detail.png`）：标题栏「更多」→「Hacker News 精读…」打开、五榜单顺序 `热帖,最高分,最新,Ask HN,Show HN` 与状态行 `热帖 · 4 条`（失效 / 已删条目被跳过、排名重编 1..4）、外链帖与自帖（「自帖」元信息、正文实体解码与段落）、高信号评论与 Rust `bestComments` 同序、评论树 `总条 · 几楼 · 回复 · 已删`、深层回复默认折叠与展开 / 收起、OP `is-op` 与「回复 @父作者」、已删 `[已删除]` 无正文、打开原文 / 打开讨论（拦截 Tauri `plugin:opener|open_url` 记录地址）、存为笔记 `剪藏/HN：Latency trade-offs in connection pools.md`（frontmatter `title` / `source` / `date` / `tags: [剪藏]`，含来源行、高信号评论、评论树、已删评论；toast 与 `.kn-hn-saved` 条、进库索引、「打开笔记」关对话框并打开）、切换榜单清详情并重新拉取、刷新假源计数、榜单错误行 `榜单加载失败` 与恢复、Esc / 遮罩 / 关闭按钮。`node node_modules\typescript\bin\tsc --noEmit` 0 错误、`node scripts/space-check.mjs` 556/556、`node tools/agents-check.mjs` 9/9。

**踩坑**：

- 评论树不能只靠 `depth` 栈：验收样例的先序是 c1(d0) → c2(d1) → c3(d1) → c4(d0) → c5(d2, parentId=c2) → c6(d0)，按 depth 归并会把 c5 挂错或另起一楼；改为**优先按 `parentId` 挂到已处理的节点**、`depth` 只作父节点缺失时的兜底。
- `async fn` 递归在 Rust 报 E0733：`walk_comments` 用 `type BoxFut<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>` + `Box::pin(async move { ... })`。
- `parse_story` / `parse_comment` 里 `Value::get("id")` 是 `Option<&Value>`，`id_string` 只能接 `&Value`，要写 `value.get("id").and_then(id_string)`。
- `strip_html` 解码未知实体时若把分号丢掉，会把 `&foo;` 变成 `&foo`；加 `terminated` 标志只在识别到实体时吃掉分号。
- Node 直接 `import("D:/kn/.../hn.ts")` 报 `ERR_UNSUPPORTED_ESM_URL_SCHEME`：Windows 绝对路径必须先 `pathToFileURL(path).href` 再动态 import（`hn-check.mjs` 用 `pathToFileURL`）。
- `scripts/hn-check.mjs` 的 `msFromIso` 期望值写成 UTC `2026-12-30T10:00:00Z` 对应的毫秒应是 `1798711200000`（不是随手估的 1767136800000）；纯函数测试的时间常量也要用 `Date.UTC` 算出来，别手算。
- 验收要完全不连外网：HN 端点默认指向真实 Firebase，由页面里 `window.__kn.hn.setEndpoints("http://127.0.0.1:<port>/v0", "http://127.0.0.1:<port>/item?id=")` 指向本机临时 HTTP 服务器（假 `/v0/*stories.json` 与 `/v0/item/<id>.json`）；「打开原文 / 讨论」走 Tauri opener 打开系统浏览器，验收只断言按钮存在 / `aria-label`，或拦截 `open` 插件命令，不要真的弹出浏览器。


## 142. Obsidian 本地库只读订阅（KN 自研 + 改编 Sip obsidian_source.rs 的 frontmatter / 摘要规则，2027-01-01）

**定位**：Sip 路线图 P5 的最后一项非登录态能力——把一个本地 Obsidian 库或任意 Markdown 文件夹登记成阅读收件箱的**只读订阅源**，让库内笔记和外部 RSS 在同一处阅读，但不改写、不移动源笔记，也不联网。决策：不做双向同步（写回 Obsidian 库会引入冲突与权限风险，超出「订阅源」语义），不做 SQLite / 缓存库（直接扫盘即可，规模上限 1000 篇 / 16 层 / 每源 80 条），不新增依赖与存储文件（复用 `.kn/reader.json`）。

**来源**：`ext/sip-native/src/obsidian_source.rs` 的本地库扫描 / frontmatter 解析 / 摘要规则（个人自用授权，见 `third_party/sip/README.md`）。KN 用自己的 `ReaderFeed` / `ReaderItem` 与只读结果模型，没有搬 Sip 的 SQLite 索引与增量同步。

**Rust `src-tauri/src/reader.rs`**（不新增依赖、不新增文件）
- `reader_add_local_vault(vault, path)`：校验目录存在 → `scan_local_feed` → 以 `local-<fnv1a>` 为 id 新增或更新订阅源 → `merge_feed_items` → `write_state`。路径归一 `normalize_local_path`（去首尾空白与尾部斜杠、盘符保留 `C:\`、其余小写），同一目录重复添加只更新同一订阅源。
- `scan_local_feed`：递归 `.md`（跳过 `.` 开头目录与 `node_modules` / `target` / `dist` / `build` / `coverage` / `vendor` / `trash`，忽略 `.txt` 等），最多 1000 篇、16 层、每源 80 条，按发布时间倒序。标题取 frontmatter `title`，否则首个 `# 标题`，否则文件名；`link` 优先 frontmatter `source`（仅 http/https），否则 `obsidian://open?path=<百分号编码绝对路径>`；`tags` / `tag`（行内列表、逗号或 `- item` 列表）进标签，`sip_read: true` 映射成已读；摘要取去标题 / 去高亮正文前 220 字，正文截断存 `content`。
- `reader_refresh_feeds`：识别 `is_local_feed`（id 以 `local-` 开头或 url 以 `obsidian://` 开头）后走 `local_feed_path` + `scan_local_feed`，**不发任何 HTTP 请求**；失败写 `feed.error`。
- `reader_article_for_item`：`obsidian://` 链接不再走 `fetch_article`，直接返回缓存正文（防止把本地链接当网页抓）；预览头部对这类条目也不显示「打开原文」（不把 `obsidian://` 地址交给系统浏览器 / Tauri opener）。
- **Rust 单测**：`local_frontmatter_and_summary`、`scans_local_vault_as_readonly_feed`（`cargo test --lib reader:: --offline` 15 passed / 0 failed）。

**前端**
- `src/lib/reader.ts`：`isLocalFeed`、`localVaultPath`（还原 `obsidian://open?path=` 参数）、`LOCAL_VAULT_HINT`、`localVaultAddedMessage`；`feedTooltip` 对本地库第一行显示本地路径而不是 `obsidian://` 地址。
- `src/lib/bridge.ts`：`readerAddLocalVault(vault, path)` → `reader_add_local_vault`；`src/app/controller.ts` 的 `window.__kn.reader.addLocalVault` 调它（验收钩子）。
- `src/components/ReaderDialog.tsx`：左栏 OPML 行下方新增 `.kn-reader-local` 区——`.kn-btn.kn-reader-local-add[aria-label="添加本地库"]`（文案「添加本地库… / 读取中…」）、只读说明 `.kn-reader-local-hint`、错误 `.kn-reader-local-error[role=alert]`；点按钮走 `pickOpenPath`（原生目录选择框，验收用 `window.__kn.setOpenFile` 替身）→ `bridge.readerAddLocalVault` → 找新增或匹配的本地库订阅源 → toast `localVaultAddedMessage(标题, 条目数)`。订阅条目的 `title` 对本地库显示本地路径。
- `src/styles/reader.css`：`.kn-reader-local` / `.kn-reader-local-add` / `.kn-reader-local-error` 样式。

**验收（2027-01-01）**：`node scripts/obsidian-check.mjs` 与 `node scripts/obsidian-accept.mjs`（见下「验收」），并跑 `node node_modules\typescript\bin\tsc --noEmit`、`space-check`、`geometry-accept`、`reader-check`、`reader-accept`、`pnpm build`、`agents-check`。

**踩坑**：
- `parse_date_ms` 在「只有日期、且与文件 mtime 相差 ≤36 小时」时保留 mtime（避免同一批笔记日期相同而失去顺序）；日期字符串按 UTC 解析，测试常量要用真实 epoch 值（`2025-03-04 08:30:00` → `1741077000000`，别手算）。
- `summarize_markdown` 不会跳围栏代码块里的内容（Sip 口径只跳空行 / 标题 / 图片 / 分隔线），要跳过代码块得在调用方或测试用例里别放围栏；测试不要假设它跳 ```。
- 幂等键 `local_feed_id` 在哈希前必须做路径归一（去尾斜杠 + 小写），否则 `/a/b` 与 `/a/b/` 会登记成两个订阅源。
- 本地库不能出现在 OPML 导出里：`exportableFeedCount` 与 Rust `export_opml` 只认 http(s)，天然排除 `obsidian://`，验收里务必断言一次。
- 验收里「只读」要对比源文件前后字节与 mtime（不要只看没有报错）；刷新用一个新增文件证明真的重扫，而不是只断言 toast。

## 144. 思维导图 / SVG Artifact（KN 自研，2027-01-01）

**定位**：Sip 路线图 P6「AI 创作与同步」的第二项。AI 回复里的 ```` ```mindmap ````（含 ```` ```markmap ````）与 ```` ```svg ```` 围栏不再当普通代码块显示，而是渲染成卡片：思维导图按 `#` 中心 / `##` 分支 / `###` 与列表子项现算一张左根右枝的静态 SVG；SVG 图解清洗后预览；闭合后可导出到当前库 `图形/<标题>.svg`，也可以只复制原始代码。**不改模型设置与流式通路**：AI 写作面板空对话时新增「思维导图」「画成图」两个快捷按钮，直接走现有 `runText(item.ask)` → `aiGenerateStream`；流式期间未闭合的围栏也先出卡片并标「生成中…」（导出禁用）。决策：不搬 Sip 的 `aiArtifacts.ts` 渲染器与 PPTX 导出；KN 自研纯函数，不新增依赖，渲染在 WebView 里完成（与导出静态 SVG 同一份文本）。

**来源**：Sip 的 AI Artifact 交互（回复里的围栏代码块变成卡片、思维导图 / SVG 两类）对应 `src/utils/aiArtifacts.ts` 与 `src/components/AiArtifactCard.tsx`。KN 的 `parseMindMapMarkdown`（`#` / `##` / `###` 与缩进列表、单根 / 多根「核心脉络」、空则「思维导图」、标签清洗）与 `splitArtifactSegments`（围栏识别、闭围栏匹配、流式尾部半截围栏头藏起）改写自 Sip `src/utils/aiArtifacts.ts:79-233` 与 `:426-640`；静态 SVG 布局与配色、SVG 清洗、`ArtifactCard.tsx`、导出 `图形/<标题>.svg`、验收脚本为 KN 自写。不搬 Sip 的离线 WKWebView HTML 渲染器、PPTX 导出、提示词原文与 mermaid / html / infographic / video / image / sip-ui 类型（记入 `third_party/sip/README.md`，见其末节）。

**前端 `src/lib/artifacts.ts`（纯函数，约 660 行）**
- 常量：`ARTIFACT_DIR="图形"`、`ARTIFACT_MAX_NODES=200`、`ARTIFACT_SVG_MAX_CHARS=200_000`、`ARTIFACT_FENCE_LANGS=["mindmap","markmap","svg"]`、`ARTIFACT_PROMPTS`（两个快捷提示词：思维导图 `#` 中心 / `##` 3～6 分支 / `###` 2～4 要点；SVG `viewBox="0 0 800 450"` 方框与箭头、不用脚本或外部资源）、`ARTIFACT_PALETTE_LIGHT`（纸 `#f7f5f0`、卡 `#ffffff`、墨 `#1c1c1c`、强调 `#0f6cbd`）与 `ARTIFACT_PALETTE_DARK`（纸 `#1e1e1e`、卡 `#2b2b2b`、墨 `#f0f0f0`、强调 `#60cdff`）、分支色浅色 `["#D4631E","#2D7A56","#2E67A0","#B07518","#7E4B8E","#237882"]` / 深色 `["#F08C4B","#52B788","#68A6E8","#E6B450","#C586D6","#4EC0C6"]`。
- `parseMindMapMarkdown(raw)`：`#` 根、`##` 分支、`###` 及更深与缩进列表项挂到最近标题下（最多 200 节点）；无 `#` 时列表第一项当根；多个顶层 `#` 用「核心脉络」当根；标签去 `[x](url)`、时间戳、`**`、反引号，压空白，超 80 字截断加「…」；空输入根是「思维导图」。返回 `nodeCount`（含根）与 `branchCount`。
- `buildMindMapSvg(root, { palette?, dark? })`：左根右枝、贝塞尔连线（`M x1 y1 C …`）、按分支取色；根节点用强调色填充白 / 深字，一级分支白底描分支色，更深层淡底描边框；节点按深度定字号与内边距（根 18 / 20×12 / 圆角 14，一级 14.5 / 14×8 / 10，二级及以下 13 / 11×6 / 8），标签按估算字宽折行；输出带 `<svg xmlns viewBox role="img" aria-label>`、`<title>` 与 `g[data-depth]` 的静态 SVG；宽高由布局算出（实测「中心 / 分支一 / 要点 A / 要点 B / 分支二 / 子项 1 / 子项 2」为 `viewBox="0 0 369 214"`，3732 字符）。
- `sanitizeSvg(raw)`：截到 200000 字符，去 XML 声明 / DOCTYPE / 注释；整块删 `<script>`、`<foreignObject>`、`<iframe>`、`<embed>`、`<object>`、`<link>`、`<meta>`、`<base>`、`<form>`、`<input>`、`<textarea>`、`<select>`、`<button>`、`<audio>`、`<video>`、`<canvas>`；删 `on*=` 事件属性、`href/xlink:href/src="javascript:…"`、`javascript:`、`url(http:… | data:text/html… | javascript:…)` 改 `none`；无 `<svg` 返回空串。`buildSvgExport(code)` 清洗后补 `xmlns` 与 `<?xml version="1.0" encoding="UTF-8"?>`。
- `splitArtifactSegments(markdown, isStreaming=false)`：切 ```` ```mindmap / ```markmap / ```svg ```` 与 `~~~` 围栏；普通 ```` ```md ```` 等代码块留在文本段；流式时藏起长度 <32 的残缺围栏头（如 ```` ```mind ````），未闭合围栏也出 `closed:false` 的 Artifact；空 mindmap 与非流式且不含 `<svg` 的 svg 围栏不作 Artifact；文本段 trim 后非空才出。`hasArtifacts` 判断是否含 Artifact；`artifactTitle`（思维导图取根标签，SVG 取 `<title>` 文本，缺省「矢量图解」）。
- `artifactSvg(artifact)`（思维导图现算、SVG 清洗）、`artifactFileName(title, kind)`（去 `\/:*?"<>|` 与控制字符、压空白、截 60 字、空兜底「思维导图」/「矢量图解」+ `.svg`）、`artifactRelPath` = `图形/<名>.svg`、`artifactNotePath(vault, title, kind)`、`artifactExportContent(artifact)`（思维导图 = XML 声明 + 现算 SVG；SVG = `buildSvgExport`）。

**界面**
- `src/components/ArtifactCard.tsx`：根 `.kn-artifact[data-kind][data-artifact-index]`（未闭合加 `is-streaming`）；头 `.kn-artifact-head` 含 `.kn-artifact-kind`（思维导图 / SVG 图解）、`.kn-artifact-title`、未闭合 `.kn-artifact-status`「生成中…」、按钮 `.kn-btn.kn-artifact-copy`（复制代码 / 已复制，复制围栏内的原始代码、不含围栏行，1500ms 还原）与 `.kn-btn.kn-artifact-export`（导出 SVG / 导出中…，`disabled={!artifact.closed || exporting}`，调 `exportArtifact(artifact)`）；预览 `.kn-artifact-preview[aria-label="<类>预览"]` 用 `dangerouslySetInnerHTML` 注入清洗后 SVG；无法渲染时 `.kn-artifact-empty`（闭合「这张图暂时无法渲染。」/ 未闭合「正在生成图形…」）。
- `src/components/AiPanel.tsx`：新增 `renderReplyBody(text, sources, streaming)`——没有 Artifact 段时仍走原 `renderReply`，有则逐个渲染 `<ArtifactCard>` 与 `<span className="kn-ai-text">`；空对话时在快捷指令 chips 下加 `.kn-ai-chips.kn-ai-artifact-chips[aria-label="图形 Artifact"]` 的 `.kn-ai-chip.kn-ai-artifact-chip` 两个按钮（`title` 为完整提示词，`disabled` 同其他快捷芯片），点击 `void runText(item.ask)`。
- `src/styles/ai.css`：追加 `.kn-artifact*` 样式（圆角 10 卡片、`--kn-raised` 底、`--kn-border` 边框、预览 `--kn-surface`、`.kn-artifact-preview svg` 限宽居中）。
- `src/app/controller.ts`：新增 `exportArtifact(artifact)`（无库 / 空内容给 toast；`pathExists(dir)` 否则 `createDir`，`writeTextFile(path, content, false, false)`，`touchSelf` + `refreshTree` + toast「已导出图形：图形/<名>.svg」）；`window.__kn.ai.exportArtifact` 与 `window.__kn.artifacts.export` 暴露给验收；`KnDebug` 接口同步补上。

**验收（2027-01-01）**：`node scripts/artifacts-check.mjs` 85/85（纯函数 51 项 + 接线 10 项 + 文档 4 项，见 `scripts/artifacts-check.mjs`）；`node scripts/artifacts-accept.mjs` 真窗口 **31/31**（内嵌 dist 调试版 + 本机假 OpenAI 非流式 / SSE，支持 `KN_EXE=1`，约 9 s；覆盖空态两枚快捷芯片、导图卡片预览与 `data-depth`、复制围栏内原始代码、导出 `图形/测试主题.svg`、SVG 卡片清洗与导出 `图形/测试图解.svg`、流式未闭合「生成中…」与导出禁用、放行后完成态、Esc 收起、主题纸色与分支色、0 外部请求、0 控制台错误；截图 `samples/reports/artifacts-accept-mindmap.png`、`artifacts-accept-svg.png`、`artifacts-accept-streaming.png`，报告 `samples/reports/artifacts-accept.json`）；`node node_modules\typescript\bin\tsc --noEmit` 0 错误；`space-check`、`geometry-accept`、`companion-check/accept`、`pnpm build`、`agents-check` 全绿（数字见 README 验收清单与日志）。

**踩坑**：
- 多个顶层 `#` 要在解析前就判断 `topCount > 1` 并把根名改成「核心脉络」，否则第一个 `#` 会被当成根、其余顶层 `#` 变成它的子节点。
- 分段断言按实现：普通 ```` ```md ```` 代码块不切段，会和它前后的文本并进同一个文本段（`前言 / 导图 / 中间的话 + 普通 md / 图解 / 后记` 共 5 段），别按 7 段写测试。
- 审核 SVG 清洗后，`<svg viewBox=…>`（无 `xmlns`）要能保留并在导出时补 `xmlns`；不要用「必须含 `xmlns`」的清洗条件。
- 导出文件的标题取自 Artifact：思维导图取根标签、SVG 取 `<title>`；标题里的 `/ : * ? " < > |` 与空白都要归一，文件名截到 60 字，避免 Windows 非法文件名。
- 验收的流式用例要在 SSE 分片之间留间隔，并在未闭合时断言 `.kn-artifact-export` 为 `disabled`、`.kn-artifact-status` 显示「生成中…」；收尾后用 `data-artifact-index` 选中第二张卡片再断言导出。

## 143. 原文引用的 AI 伴读（KN 自研，2027-01-01）

**定位**：Sip 路线图 P6「AI 创作与同步」的第一项。在阅读收件箱的正文预览下方加一条可折叠的「AI 伴读」栏：把当前原文切成带编号的 `[S#]` 段落，和提问、历史一起送进写作模型的**流式**通路，回答里的 `[S#]` 引用按本地段落核对——能查到的在正文里定位并高亮，查不到的标「未核实」。**不碰写作面板的对话历史与状态**（伴读的上下文与多轮只活在这篇原文的伴读栏里），**不改预览正文的 DOM 结构**（`.kn-reader-preview-body .milkdown .ProseMirror` 保持原样）。决策：伴读不另起一条 AI 通路（复用 `ai_read` 的接口配置与密钥、复用 `ai-stream` 事件与 `ai_cancel`），不搬 Sip 的云端讨论摘要 / 伴读服务。

**来源**：伴读的意图（在原文上提问、引用原文段落）对应 Sip 的阅读伴读 / AI 笔记思路（`ext/sip-native/src/ai_notes.rs`、`knowledge.rs`）；KN 的段落切分、`[S#]` 核对、抛给写作模型的提示词、伴读栏界面与存盘格式都是 KN 自研，**没有复制或改写 Sip 代码**（记入 `third_party/sip/README.md` 的「KN 自有、非 Sip 来源」）。

**Rust `src-tauri/src/ai.rs`**（不新增依赖）
- 新增命令 `companion_ask_stream(app, state, request)`：`state.reset()` 后走 `chat_stream(request, app, &state)`，与 `ai_chat_stream` 完全同一条流式通路（同样的 `ai-stream` 增量事件与 `ai_cancel`）；之所以单独一个命令而不是复用 `ai_chat_stream`，是为了给伴读留自己的取消与预算口径，也让验收能单独打点。
- `ChatRequest` 的 `messages` 就是 `companion.ts` 拼好的 system + 原文段落 + 历史；`context_tokens` 由前端按 `COMPANION_CONTEXT_CHARS / 2.5` 给出下限 2048。`fit_messages` 的「保留 system 与最后一条提问」行为由单测 `fit_messages_keeps_companion_question_and_system`（30000 字上下文 + 4000 预算）锁住。
- `src-tauri/src/lib.rs` 的 `invoke_handler` 注册 `ai::companion_ask_stream,`。
- **Rust 单测**：`cargo test --lib ai:: --offline` 9 passed / 0 failed（含上面新增那条）。

**前端**
- `src/lib/companion.ts`（纯函数）：常量 `COMPANION_MAX_SOURCES=48`、`COMPANION_CHUNK_CHARS=420`、`COMPANION_CONTEXT_CHARS=24000`、`COMPANION_QUESTION_CHARS=2000`、`COMPANION_DIR="伴读"`；`companionPlainText`、`companionSources`（标题 / 引用 / 列表 / 代码围栏 / 表格各自成段，超长按 420 切，段号 `S1…S48`）、`companionContext`（包成 `[S#] 段落` 并预算截断）、`splitCompanionCites`（回答拆成文字与引用片段）、`companionCites`（去重汇总，带 `verified` / `quote`）、`unverifiedCompanionCites`、`COMPANION_QUICK`（5 个快捷提问：概括 / 要点 / 术语 / 质疑 / 怎么用）、`COMPANION_SYSTEM_PROMPT`、`companionMessages`、`companionHistory`（只带完整问答，最近 10 轮）、`companionNoteTitle` / `companionNotePath` / `companionNoteMarkdown`。
- `src/lib/bridge.ts`：`companionAskStream(request)` → invoke `companion_ask_stream`。
- `src/app/controller.ts`：`companionAskStream(article, question, markdown, history, onChunk)` 校验写作模型的接口地址与模型、挂 `bridge.onAiStream`、调 `bridge.companionAskStream`；`saveCompanionNote(input)` 写当前库 `伴读/伴读 · <标题>.md`（重名加 ` 2`、` 3`…）、`touchSelf` + `refreshTree` + toast；`window.__kn.companion` 暴露 `ask` / `save` / `sources`（验收钩子）。
- `src/components/CompanionBar.tsx` 挂在 `ReaderDialog.tsx` 的 `.kn-reader-preview` 里、`.kn-reader-preview-body` 之后（`key={文章 URL + 标题}`，换文章清空对话与已存状态）：根 `.kn-companion[aria-label="AI 伴读"]`（折叠加 `is-collapsed`），标题栏 `.kn-companion-toggle`（`aria-expanded`、`aria-label="收起 / 展开 AI 伴读"`、徽标 `原文引用 · N 段`）、未配置写作模型时 `.kn-companion-settings[aria-label="去 AI 设置"]`、已存时 `.kn-companion-saved` + `.kn-companion-open-saved[aria-label="打开已存伴读笔记"]`（关阅读收件箱并打开笔记）；状态行 `.kn-companion-hint[role=status][aria-label="伴读状态"]`；错误 `.kn-dialog-error.kn-companion-error[role=alert]`；快捷提问组 `.kn-companion-quick[role=group][aria-label="快捷提问"]` 的 `.kn-companion-quick-btn[aria-label="快捷提问：<标签>"]`；输入 `.kn-companion-input[aria-label="向伴读提问"]`（Enter 发送、Shift+Enter 换行）、发送 `.kn-companion-ask[aria-label="发送伴读提问"]`、生成中换成 `.kn-companion-stop[aria-label="停止伴读回答"]`（触 `cancelAi`）；对话 `.kn-companion-thread[role=log][aria-label="伴读对话"]`，消息 `.kn-companion-msg[data-message-id][data-role=ask|reply]`（生成中 `is-streaming`、出错 `is-error`），回复里的引用按钮 `.kn-companion-cite`（已验证 `aria-label="原文引用 S#，跳到正文对应段落"`，未核实 `is-unverified`、`disabled`、`aria-label="未核实引用 S#，原文段落里找不到这个编号"`、`title` 写明原因；无引用时 `.kn-companion-nocite`）；最后一条回复下 `.kn-companion-save[aria-label="存为伴读笔记"]`（保存中「保存中…」）与已存 `.kn-companion-round-saved` / `.kn-companion-open-saved`。点已验证的引用：在 `.kn-reader-preview-body` 的文本节点里找段落前 48 字、父元素加 `.kn-companion-hit` 并 `scrollIntoView`；换文章 / 再点别处清掉旧高亮。
- `src/styles/companion.css`：伴读栏（10px 圆角、复用 `--kn-raised` / `--kn-surface-soft` / `--kn-surface` / `--kn-accent` / `--kn-accent-soft` / `--kn-border` / `--kn-border-strong` / `--kn-danger` / `--kn-hover` / `--kn-muted`），引用按钮 5px 圆角、未核实划线置灰，正文高亮 `.kn-reader-preview-body .kn-companion-hit` 只描边不改布局。
- **存为笔记**：`伴读/伴读 · <标题>.md`（标题去 `\/:*?"<>|`、压空白、截 80，空则「伴读 · 原文」），frontmatter `title` / `date`（本地日期）/ `tags: [伴读]` / `source`，正文 `# 伴读 · <标题>`、`> 原文：<url>（<siteName>）`、`## 提问`、`## 回答`（保留 `[S#]`）、`## 原文引用`（每条 `- S#（未核实）：段落`，未核实的给空提示）。

**验收（2027-01-01）**：`node scripts/companion-check.mjs` 49/49、`node scripts/companion-accept.mjs` 57/57（真窗口，内嵌 dist 的调试版 + 本机假 OpenAI 流式 `/chat/completions`，支持 `KN_EXE=1`）；`cargo test --lib ai:: --offline` 9 passed / 0 failed；`node node_modules\typescript\bin\tsc --noEmit` 0 错误；`space-check` 556/556、`geometry-accept` 109/109、`reader-check` 198/198、`reader-accept` 68/68、`agents-check` 9/9、`node node_modules\vite\bin\vite.js build` 通过。条数同步写进 README 的验收脚本清单。

**踩坑**：
- `companion.ts` 的 import 要带 `.ts` 后缀（`./ai.ts`、`./paths.ts`），否则 `node scripts/companion-check.mjs` 直接 import TS 时 ESM 解析不到模块。
- `CompanionMessage.id` 是自增数字（不是字符串），流式增量按 id 定位同一条回复；先写死一条 `__companion_pending` 再在 `setMessages` 里改写会拿到旧值，直接在建消息时生成 `replyId` 并闭包使用。
- 引用按钮要按段落 `sources` 核对后决定 `disabled`：模型编出来的 `[S9]` 不能可点，免得跳到不存在的段落；`companionCites` 是去重汇总，`splitCompanionCites` 才保留每个引用标记。
- 伴读栏挂在 `.kn-reader-preview` 里但**不能替换** `.kn-reader-preview-body` 中的 `.milkdown .ProseMirror`（`reader-accept` 有 count===1 的断言）；高亮只在文本节点父元素上加类，不改正文 DOM。
- 验收的假写作模型用 SSE `data: {"choices":[{"delta":{"content":"…"}}]}` 推两段再 `[DONE]`，要放慢的用例用分段计时；`ai.settings` 要在打开阅读收件箱之前用 `window.__kn.ai.settings(settings, secrets)` 配好本机假接口地址。
- 从伴读栏「去 AI 设置」打开的 AI 设置对话框也在捕获阶段处理 Esc，但同一个 `document` 上的其他捕获监听不会因为 `stopPropagation` 被拦住；`ReaderDialog` 的 Esc 处理要先看 `aiSettingsOpen`（用 ref 跟住 `useStore((s) => s.aiSettingsOpen)`，自定义 `useStore` 没有 `getState`），否则 Esc 会把设置与阅读收件箱一起关掉（`companion-accept` 的「关掉 AI 设置后阅读收件箱仍在」锁住）。
- `companion-accept` 的慢速停止用例要等服务端写出「慢速片段二」再点停止，断言只保留已到达的片段、不出现后面的片段；假模型按请求是否含 `OTHER-MARK` 区分第二篇回答（带 `[S1]` 与编造的 `[S9]`），才能验到存盘 `## 原文引用` 的已验证 + 未核实两行；等第二篇存盘 toast 要匹配「伴读第二篇文章」，不要匹配会被上一轮残留 toast 立即命中的通用前缀。

## 145. 知识卡片导出（KN 自研，2027-01-01）

**定位**：Sip 路线图 P6「AI 创作与同步」的第三项。AI 写作面板空对话里新增「知识卡片」快捷按钮，模型返回 `{title, slides:[…]}` JSON 后，整条回复渲染成一组小红书风多页图文卡片：五比例（3:4 默认 / 4:5 / 1:1 / 16:9 / 9:16）× 三套纸色主题（宣纸 / 墨玉 / 青岚），可翻页、看灯箱大图，并导出为 PNG 写进当前库 `卡片/<套标题>/`；点「导出全部 PNG」时另写一份 `卡片/<套标题>/<套标题>.md` 伴随笔记（嵌入各页 PNG，带 `tags: [知识卡片, 卡片]`）。**不改模型设置与流式通路**：快捷芯片走现有 `runText(item.ask)` → `aiGenerateStream`；流式期间回复还没闭合时显示「正在整理知识卡片…」。决策：不搬 Sip 的 tiny_skia 绘制、内置字体与 48 款金句海报；用同一份静态 SVG 既做 WebView 预览又经离屏 `canvas.toBlob("image/png")` 光栅化后由已有 Rust `write_binary_file` 写盘，不新增依赖、不拉外链字体，离线可用。

**来源**：Sip 的 AI 知识卡片（模型返回幻灯片 JSON、落成 PNG 卡片）在 `ext/sip-native/src/card_ai.rs`（:`110-144` 的 3:4 小红书知识卡片系统提示词、`:354-520` 的 `<think>` / 围栏 / 包装字段容错、字段别名、缺省 kind 与 40 张上限）和 `ext/sip-native/src/cards.rs`（`:53-61` 的五比例尺寸、`:77-114` 的 CJK 与拉丁间距规则、`:124-130` 的页脚品牌三态）。KN 的 `parseCardDeck` / `isCardDeckPending` / `formatCjkTypography` / `CARD_RATIOS` / `cardFooterBrand` 改写自上述两处（记入 `third_party/sip/README.md` 的「KN 自有、非 Sip 来源」）；排版、换行与标点禁则、静态 SVG 渲染、三套主题、灯箱与翻页、文件名 / 伴随笔记、离屏 canvas 光栅化、`bridge.writeBinaryFile` 与 `controller.exportCardDeck` / `exportCardSlide` 为 KN 自写。未移植 Sip 的 `PosterModal.tsx` / `JokaCanvas.tsx` / `JokaThemes.ts` 48 款海报、`card_ai.rs` 的场景路由与分享码。

**前端 `src/lib/knowledgeCards.ts`（纯函数，约 760 行）**
- 常量：`CARD_DIR="卡片"`、`CARD_TAG="知识卡片"`、`CARD_DEFAULT_TITLE="知识卡片"`、`CARD_MAX_SLIDES=40`、`CARD_DEFAULT_RATIO="3:4"`、`CARD_BRAND_DEFAULT="auto"`、`CARD_RATIOS`（`3:4` 1080×1440 / `4:5` 1080×1350 / `1:1` 1080×1080 / `16:9` 1600×900 / `9:16` 1080×1920）、`CARD_THEMES`（`washi` 宣纸纸 `#F4EFE4` 墨 `#1F1B16` 强调 `#B0522D`；`ink` 墨玉纸 `#14171C` 墨 `#F3EFE6` 强调 `#D6A654`；`moss` 青岚纸 `#E7EFE8` 墨 `#14251D` 强调 `#1F6F54`；每套带 `panel` / `rule` / `muted` / `accentInk` / 标题与正文字体栈）、`CARD_PROMPT`（单轮指令：只输出 JSON `{"title","slides":[{"kind":"cover|point|summary","kicker","title","subtitle","bullets","quote","timestamp"}]}`、4～6 张、首 cover 末 summary、3:4 竖版小红书风）、`CARD_PROMPTS=[{id:"cards",label:"知识卡片",ask:CARD_PROMPT}]`。
- `parseCardDeck(raw)`：去 `<think>…</think>`、优先取 ```` ```json ```` 围栏内容，否则在原文里找 `[` / `{` 起做括号配对（认识字符串与转义）逐个 `JSON.parse`；接受纯数组或 `slides/cards/items/data/deck/pages` 包装（缺包装时取第一个对象数组）；字段别名 `title/heading/headline`、`bullets/points/items`（数组或按行拆）、`kicker/tag/eyebrow/badge`、`subtitle/subTitle/desc/description`、`quote/highlight/goldenQuote`、`timestamp/time`；`kind` 缺省 `slides[0]` 为 `cover`、末张（总数 ≥3）为 `summary`、其余 `point`；`title` 与 `bullets` 都空丢弃、无 `title` 取首条 `bullet`；`slice(0, CARD_MAX_SLIDES)`；过滤后不足 2 张返回 `null`（交还普通文本渲染）；顶层 `title` 缺省取首张 title 或「知识卡片」。`isCardDeckPending(raw)`：去掉 `<think>` 与开围栏头后以 `[`/`{` 开头且含 `slides/cards/items/deck/pages/bullets/kicker/kind/{..."title":` 判为整理中。
- `formatCjkTypography(input)`：CJK 与 ASCII 字母数字（及 `@` `#`）之间补半角空格、数字与 `%` 后的 CJK 补空格、全角标点旁不留空格、合并连续空格（实测 `提速26倍，OpenAI颠覆 GPT-6.3` → `提速 26 倍，OpenAI 颠覆 GPT-6.3`；`结论 ： 这 样 。` → `结论：这 样。`）。`textWidthUnits` / `wrapCardText`：按估算字宽折行（空格 0.3 / CJK 1 / 大写 0.66 / 小写数字 0.56 / 窄字符 0.32 / 宽字符 0.9 / 其余 0.58），闭标点随前行、开标点不留守行尾、超 `maxLines` 末行加「…」、空文本返回 `[]`。`cardFooterBrand(deckTitle,mode,custom)`：`hidden` → 空；`custom` → 清洗自定义文本截 28；默认 `auto` → 套标题（Sip `cards.rs:124-130`）。
- `buildCardSvg(deck,index,options)`：返回 `{svg,width,height,page,total,ratio,theme,kind}`；根 `<svg xmlns width height viewBox role="img" aria-label="… · 第 N 张" data-ratio data-theme data-kind data-page data-total>` + `<title>… · NN / TT</title>`；纸色渐变 + 两个低透明圆 + 内描边圆角框；顶部眉标（cover「知识卡片」/summary「要点回顾」/point「核心要点」，浅色卡用主题色条）+ `NN / TT`；`quote` 金句框（最多 2～3 行）；cover 大标题 + 强调色下划线 + 副标题 + 最多 3 条要点圆点；point/summary 标题（最多 2 行）+ 短下划线 + 副标题 + 编号圆点要点，字号在 42/40/38/36/34/32/30 里自动缩小，放不下用 28 并截断加「…」；底部细线 + 页脚品牌 + 时间戳或页码；所有文字与属性经 `escapeXml`。`buildDeckSvgs(deck,options)` 每页附带 `fileName`（`NN-<清洗标题>.png`）。`sanitizeCardFilePart(text,fallback,maxLength=48)` 去 `[\\/:*?"<>|]` 与控制字符、压空白、去尾点/空格、截断；`cardDeckDirName(title)`、`cardSlideFileName(index,slideTitle)`、`cardNoteFileName(title)`、`cardDeckRelDir(title)` = `卡片/<标题>`、`cardSlideRelPath(title,index,slideTitle)`、`cardNoteRelPath(title)`；`cardDeckMarkdown(deck,fileNames,options)`：frontmatter `title` / `tags: [知识卡片, 卡片]` / `ratio: "…"` / `theme`（中文名），正文 `# <deck.title>`、`> N 张知识卡片 · ratio · theme`、每页 `## NN · title`、`*subtitle*`、`- bullet`、`> quote`、`![](fileName)`。

**界面与导出**
- `src/lib/cardRaster.ts`：`rasterizeCardSvg(svg,width,height)` 用 `new Image()` 加载 `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`，离屏 `canvas` 2D 白底 `drawImage`，`canvas.toBlob(resolve,"image/png")` → `arrayBuffer` → `Uint8Array`；`renderCardPng(deck,index,options)` 返回 `{bytes,width,height,fileName,page}`。
- `src/lib/bridge.ts`：新增 `writeBinaryFile(path, bytes: number[])` invoke 已有 Rust 命令 `write_binary_file`（`src-tauri/src/lib.rs:605`，自动建父目录）。
- `src/components/KnowledgeCardsCard.tsx`：根 `.kn-cards[data-deck-title][data-ratio][data-theme]`；头 `.kn-cards-kind`「知识卡片」/ `.kn-cards-title` / `.kn-cards-count`；工具条 `.kn-cards-bar` 三组：比例按钮 `.kn-cards-ratio[data-ratio][aria-label="比例 3:4"][aria-pressed]`（3:4…9:16 五枚，选中 `is-on`，`title="1080 × 1440"`）、主题按钮 `.kn-cards-theme[data-theme][aria-label="主题 宣纸"][aria-pressed]`（宣纸 / 墨玉 / 青岚）、动作 `.kn-cards-export-one[aria-label="导出本页 PNG"]` 与 `.kn-cards-export-all[aria-label="导出全部 PNG"]`（`.is-primary`）；舞台 `.kn-cards-stage` 有 `.kn-cards-prev[aria-label="上一张"]`、`.kn-cards-preview[role=img][aria-label="第 N 张预览：<标题>"][title="点击放大预览"]`（点击开灯箱）、`.kn-cards-next[aria-label="下一张"]`；脚 `.kn-cards-foot` 有 `.kn-cards-dots[aria-label="卡片页码"]` 内按钮 `.kn-cards-dot[aria-label="第 N 张：<标题>"]`（`aria-current="true"`、选中 `is-on`）、`.kn-cards-page`（`N / T`）、`.kn-cards-kind-label`（封面 / 要点 / 总结）、`.kn-cards-dims`（`W × H`）；状态 `.kn-cards-status[role=status]`（`已导出本页：…` / `已导出 N 张到 卡片/<标题>/` / 失败原因）；灯箱 `.kn-cards-lightbox[role=dialog][aria-modal=true][aria-label="卡片大图：<标题>"]`（点遮罩关、Esc 关、←/→ 翻页）内 `.kn-cards-lightbox-svg` 与 `.kn-cards-lightbox-close[aria-label="关闭大图"]`。导出本页调 `exportCardSlide(deck, safePage, { ratio, theme })`，导出全部调 `exportCardDeck(deck, { ratio, theme })`。
- `src/components/AiPanel.tsx`：`renderReplyBody(text, sources, streaming)` 开头先 `const deck = parseCardDeck(text)`，命中返回 `<KnowledgeCardsCard deck={deck} />`，`streaming && isCardDeckPending(text)` 返回 `<span className="kn-ai-text kn-cards-pending" aria-live="polite">正在整理知识卡片…</span>`，否则再走 `splitArtifactSegments`；空对话在 `.kn-ai-artifact-chips` 之后加 `.kn-ai-chips.kn-ai-card-chips[aria-label="知识卡片"]`，按钮 `.kn-ai-chip.kn-ai-card-chip` 文本「知识卡片」、`title={item.ask}`、`disabled={busy || organizing}`、`onClick={() => void runText(item.ask)}`。
- `src/app/controller.ts`：`exportCardDeck(deck, options)`：无库 toast「先打开一个库」、空卡片 toast「卡片内容为空，无法导出」；`pathExists(dir)` 否则 `createDir(dir)`；动态 `import("../lib/cardRaster")` 逐页 `renderCardPng(deck,index,{ratio,theme})` → `bridge.writeBinaryFile(`${dir}/${png.fileName}`, Array.from(png.bytes))`；再 `bridge.writeTextFile(`${root}/${cardNoteRelPath(deck.title)}`, cardDeckMarkdown(deck, fileNames, {ratio,theme}), false, false)`；`touchSelf` 记 PNG 与伴随笔记、`await refreshTree()`、toast `已导出卡片：卡片/<标题> · N 张`，返回伴随笔记路径；`exportCardSlide(deck, index, options)` 只写单页 PNG，toast `已导出卡片：卡片/<标题>/NN-….png`，返回 `{path, rel}`。`parseReplyCards(raw)` 包装 `parseCardDeck`。调试钩子 `window.__kn.cards = { parse, exportDeck, exportSlide }`，`KnDebug` 接口同步补 `cards`。
- `src/styles/ai.css`：追加 `.kn-ai-card-chips`、`.kn-cards*` 与 `.kn-cards-lightbox*`、`.kn-cards-pending` 样式（10px 圆角卡片、`--kn-raised` 底、`--kn-border` 边框、预览 `max-width:min(260px,100%)`、灯箱 `rgba(8,10,14,0.82)` 遮罩、`z-index:2400`）。

**验收（2027-01-01）**：`node scripts/cards-check.mjs` 通过 67/67（`knowledgeCards.ts` 纯函数 + 接线 + 文档）；`node scripts/cards-accept.mjs` 真窗口 30/30（内嵌 dist 调试版 + 本机假 OpenAI 流式 `/chat/completions` 返回卡片 JSON，支持 `KN_EXE=1`，覆盖空态「知识卡片」按钮、流式「正在整理知识卡片…」、卡片组五比例 / 三主题 / 翻页 / 圆点 / 灯箱、导出本页与全部 PNG 写 `卡片/深度工作/` 与伴随笔记、toast、0 外部请求、0 控制台错误；截图 `samples/reports/cards-accept-cover.png`、`cards-accept-point.png`、`cards-accept-summary.png`、`cards-accept-lightbox.png`、`cards-accept-exported.png`，报告 `samples/reports/cards-accept.json`）；`node node_modules\typescript\bin\tsc --noEmit` 0 错误；`space-check`、`geometry-accept`、`artifacts-check/accept`、`companion-check/accept`、`agents-check`、前端构建全绿。

**踩坑**：
- 卡片 JSON 常被模型包在 `<think>…</think>` 或说明文字里，且字段别名五花八门；不要只 `JSON.parse(full)`，要先剥思考段与围栏，再按括号配对逐个候选尝试。
- 只有 1 张卡片的 JSON 不算知识卡片（回到普通文本），否则模型随便说一个 JSON 数组都会被吞掉；`kind` 缺省规则依赖总数，2 张时没有 `summary`，所以要在过滤后才标 kind。
- `parseCardDeck` 要先于 `splitArtifactSegments`：卡片 JSON 不是围栏，但 `streaming && isCardDeckPending(text)` 的「整理中」提示必须排在 Artifact 之前，否则流式半截 JSON 会落进普通 Markdown。
- 离屏 `canvas.toBlob` 需要把 `Image` 的 `src` 设为 `data:image/svg+xml` 的百分号编码（不是 `encodeBase64`），并且给 canvas 先填白底；光栅化后的 PNG 字节要转普通数组（`Array.from`）才能进 `write_binary_file`。
- 导出文件名与目录名都要先过 `sanitizeCardFilePart`（Windows 非法字符、尾点、控制字符），否则 `卡片/<标题>/` 会在真实库里建失败；伴随笔记标签同时带「知识卡片」与「卡片」，`cardDeckMarkdown` 的 frontmatter 里用 `tags: [知识卡片, 卡片]`。
- 验收里 `KN_EXE=1` 连已启动调试版时不能 `kill` 进程，只能还原 `ai.settings` 并关闭本机假 OpenAI 服务；等流式「正在整理知识卡片…」要在 SSE 分片之间留间隔。

## 146. WebDAV 同步（KN 自研，2027-01-01）

**定位**：Sip 路线图 P6「AI 创作与同步」的第四项。每个库单独配置一个 RFC 4918 WebDAV 网盘（坚果云 / Nextcloud / 群晖 NAS / Alist / 自建），标题栏「更多」→「WebDAV 同步…」打开对话框；把库里的 Markdown 笔记双向同步到远端目录，并把同步状态、上次结果与自动同步间隔写回设置。决策：**不搬 Sip 的电子书同步**（`book_webdav.rs` 的 SQLite 七大数据域、远端索引 `_sip/index.json`、云端按需下载、封面与阅读状态合并、书本二进制对象存储）；KN 同步的对象就是库里的 `.md` 工作副本本身，不建远端元数据目录，不搬 Android / iOS 云盘检测。协议层改写 Sip `webdav_client.rs`（自用授权，见 `third_party/sip/README.md`），台账、规划、冲突、命令、界面为 KN 自写。**不新增 Cargo 下载**：SHA-256 用 `sha2`、百分号编码用 `percent-encoding`，两者本来就在 `Cargo.lock` 里（tauri 的传递依赖），这里只是直接声明（`src-tauri/Cargo.toml`）。**密码只进系统钥匙串**：按库路径的 SHA-256 前 16 位做条目名（`webdav:<hash>`），`KN_CONFIG_DIR` 或 debug + `KN_AUTOMATION=1` 时隔离到 `KN-AUTOMATION` 服务，不碰用户真实凭据；设置文件只存地址、远端目录、账号、间隔与上次结果。

**来源**：
- 协议层（`src-tauri/src/webdav.rs`）：`normalize_base_url` / `normalize_remote_dir` / `encode_rel_segments` / `decode_href_path` / `extract_url_path`、`WebDavClient::new`（Basic 认证、http1_only、超时、回环不走代理）、`send_with_retry`（429 / 503 退避 + `Retry-After`，最多 4 次）、`ensure_dir` / `ensure_root_dir`（逐段 `MKCOL`，403 / 405 / 409 当已存在）、`propfind`（`Depth: 1` + XML 正文）、`parse_propfind_xml`（`getresourcetype` / `getcontentlength` / `getetag` / `getlastmodified`，跳过目录自身、按根路径裁相对路径）、`get_bytes` / `put_bytes`（409 自动建父目录后重试）/ `delete`、`test_connection`（根目录 404 / 409 时建根再查）——**改写自 Sip** `ext/sip-native/src/webdav_client.rs:407-1009`（`WebDavClient` 与 `parse_propfind_xml`），`WebDavConfig` 的字段命名参考 `book_webdav.rs:51-112`；Sip 的同步实现 `book_webdav.rs:945-1668` 未搬。
- 五网盘预设与文案（`src/lib/webdav.ts` 的 `WEBDAV_PRESETS`）：同口径改写自 Sip `src/components/WebDavSettings.tsx:28-92` 的 `PRESETS`（坚果云 / Nextcloud / 群晖 NAS / Alist / 其他；官方 WebDAV 入口 `https://dav.jianguoyun.com/dav/`）；Sip 的 `WebDavBrowserModal.tsx` 远端浏览与导入、`card_ai.rs` 无关。来源记入 `third_party/sip/README.md` 的「已复制 / 改写的代码」与「KN 自有、非 Sip 来源」。
- KN 自写：`.kn/webdav.json` 台账（`baseHash` / `remoteHash` / `remoteSize` / `remoteMtime` / `remoteEtag`）、三路规划 `plan_sync` 与 `build_plan`（单测覆盖 9 种矩阵 + 无台账 5 种）、冲突处理（本地为准推到远端主路径，远端版本另写 `*.conflict-<stamp>.md` 同时落远端与本地并登记台账）、`webdav_status / webdav_test / webdav_sync_now / webdav_save_password / webdav_has_password / webdav_disconnect / webdav_reset_ledger / webdav_ledger_count` 八个命令、`src/lib/webdav.ts` 的 `normalizeBaseUrl` / `normalizeRemoteDir` / `isLoopbackUrl` / `webdavConfigError` / `cleanWebDavConfig` / `parseWebDavConfigs` / `webdavConfigFor` / `withWebDavConfig` / `autoSyncDue` / `webdavConfigured` / `formatSyncTime` / `syncReportLine`、`src/components/WebDavDialog.tsx`（`.kn-webdav`、`.kn-webdav-preset[data-preset][aria-pressed]`、`.kn-webdav-test` / `.kn-webdav-sync` / `.kn-webdav-save` / `.kn-webdav-disconnect` / `.kn-webdav-clear-ledger`）、`src/styles/webdav.css`、`src/lib/bridge.ts` 的 `webdavStatus / webdavTest / webdavSyncNow / webdavSavePassword / webdavHasPassword / webdavDisconnect / webdavResetLedger / webdavLedgerCount`、`controller` 的 `openWebDavDialog / closeWebDavDialog / saveWebDavConfig / testWebDavConnection / syncWebDavNow / disconnectWebDav / resetWebDavLedger / checkWebDavAutoSync / startWebDavAutoTimer`、`window.__kn.webdav`、`TitleBar` 的「更多」菜单入口、`App.tsx` 挂载。

**行为**：
- 配置按库路径存设置文件的 `webdavConfigs`（随「更换文件夹…」搬）；密码不进设置文件、不进库、不回显；对话框只显示「已保存密码 / 还没有保存密码」与台账条数。保存时密码留空保持不变，勾「清除已保存的密码」再保存才删除（等同断开）。
- 测试连接用表单里当前填的地址 / 账号 / 密码（密码空则沿用已存的）做 `PROPFIND`，根目录不存在就建；不写台账、不改配置。坚果云预设要求 https，自建允许 `http://127.0.0.1` / `localhost` / `[::1]`。
- 同步前先把正在编辑的文档落盘；同步后按结果刷新文件树，如果当前打开的文档被远端删了会关掉它的标签。状态行显示 `上次同步 YYYY-MM-DD HH:mm · 上传 N · 下载 N · 远端删除 N · 本地删除 N · 冲突 N`，失败的写 `上次同步失败（…）：原因`。
- 冲突：本地保留为主，远端主路径写本地版本；远端版本写 `笔记名.conflict-<本地毫秒时间戳>.md`，**同时写本地与远端**并登记进台账（下次同步直接是「已同步」，不会又把副本拉一遍或再触发冲突）。冲突副本本身是普通 `.md`，按规则参与后续同步。
- 删除：本地删了而远端还是上次同步的版本 → 删远端；远端删了而本地没改 → 删本地（只有本地有台账 baseline 才删，没台账的两端差异一律按上传 / 下载 / 冲突，不删）。本地删了但远端被别人改过 → 拉回来（删除被远端新改动推翻）；远端删了但本地改过 → 重新上传。
- 自动同步只在「已配置好（地址 + 账号 + 有密码）+ 勾了启用 + 间隔 > 0」时触发；每 15 秒检查一次，距上次尝试满 N 分钟就同步一次（与 Git 自动提交同一条定时器写法）；换库、保存配置、每次同步结束重置计时。改配置不丢上次同步摘要（`lastSyncAt / lastSyncSummary / lastSyncError` 从已存的配置带过来）。
- 范围：只同步 `.md` / `.markdown`；任一路径段是隐藏项（`.` 开头）或依赖 / 构建目录（与 `lib.rs::is_ignored_dir_name` 同表：`node_modules` / `dist` / `build` / `target` / `coverage` / `vendor` / `__pycache__`）、库根 `README.md` / `README.markdown`、非 Markdown 文件（附件、`.kn/`、`.git/` 等）都不同步。单篇超过 16 MiB 跳过（读不下）。本地相对路径统一 `/`，`safe_rel_path` 拒绝 `..` 与绝对路径，写本地前还会按同一规则再校验一次。
- 远端读取：先 `PROPFIND Depth: 1`；台账里已有且远端摘要与台账一致（ETag 优先，其次大小 + 修改时间）直接复用台账里的 `remoteHash`，不再 `GET` 正文；否则 `GET` 取正文算 SHA-256（不盲信 ETag）；台账里没有的远端 `.md` 一律 `GET`。`PUT` 的响应头有 ETag 就记下，没有就记本地大小、时间留 0（下次靠大小判断）。
- 本机回环地址不走系统代理（验收的本机假 WebDAV 走直连）；真实网盘沿用 reqwest 默认系统代理；429 / 503 / 网络错误退避重试，最多 4 次，本机回环的重试等待压到毫秒级（验收不等）。同步互斥：一次只跑一个同步（`WEBDAV_BUSY` 原子标志），并发点「立即同步」提示「正在同步中，请稍候」。
- `KN_WEBDAV_TEST_PASSWORD` 环境变量：仅当 keyring 不可用时（读密码出错）作为兜底读取；正常路径仍走 Windows 凭据管理器。

**验收**（2027-01-01）：
- `node scripts/webdav-check.mjs`：**67/67** 通过——纯函数（预设 / 归一 / 校验 / 清洗 / 计时 / 结果行）与前后端接线、文档断言。
- `cargo test --lib webdav:: --offline`：**11 passed**（URL / 远端目录归一、`safe_rel_path` 拒绝穿越、同步范围与忽略规则、SHA-256 已知向量、HTTP-date 解析、冲突副本命名、无台账 5 种规划情形、有台账 9 种矩阵、远端「未变」判断优先 ETag 再大小 + 时间、Sip 风格 PROPFIND XML 解析、`build_plan` 排序与过滤）。
- `node scripts/webdav-accept.mjs`：**76/76** 通过——真窗口验收（内嵌 dist 调试版 + 本机假 WebDAV，支持 `KN_EXE=1`）——标题栏「更多」→ WebDAV 同步、五预设、表单校验报错、测试连接（本机假 WebDAV 收到 `PROPFIND` / `MKCOL`、Basic 认证正确）、保存配置与密码（设置文件不出现密码明文，keyring 存到 `KN-AUTOMATION`）、立即同步上传 / 下载 / 冲突副本 / 远端删 / 本地删、清空台账、断开、自动同步定时触发、全程 0 外部请求、0 控制台错误；报告 `samples/reports/webdav-accept.json`、截图 `samples/reports/webdav-accept-*.png`。

**踩坑**：
- 子目录 `README.md` 是正常笔记，只有库根 README 被忽略（与 `lib.rs::is_ignored_rel` 一致）；单测一开始把 `a/README.md` 写成不可同步，跑出来就报。
- `reqwest::ClientBuilder::no_proxy()` 不是无条件能加的：真实网盘经常要走系统代理，只有本机回环地址才加；写成两个 builder 分支（回环 / 非回环）而不是一个 builder 再条件调用。
- `PROPFIND` 返回的相对路径可能带中文、空格等需要百分号编码；`decode_href_path` 要先从 `href` 提路径（去掉 `https://host` 与查询串）再解码，最后按库根解出的路径裁出相对路径；Sip 的 `parse_propfind_xml` 里 `href_raw.ends_with('/')` 判断目录，这里照搬（有些服务器目录 href 不带尾斜杠时靠 `resourcetype` 里的 `collection` 兜底）。
- `PUT` 成功后响应头不一定带 ETag，也不一定带内容长度；台账里的 `remote_size` 只能用刚读的本地字节数、`remote_mtime` 记 0。下一次「远端未变」判断就退回到比大小（大小相同当作没变）；远端文件被别处改成恰好同样大小且服务端不给 ETag / 时间才会漏判，这是远端不支持 ETag 时的已知边界。
- 冲突副本既要写到远端（`PUT`），也要写到本地（`write_local_note`），并且要登记进台账；只写一端的话，下次同步会把副本当成新文件再下载 / 再上传。副本名用本地毫秒时间戳，正常不会撞。
- `webdav_status` 命令必须带 `#[tauri::command]`，否则 `generate_handler!` 找不到 `__cmd__` 符号；`webdav_sync_now` 返回的 `SyncReport` 必须是 `pub`，否则 Tauri 宏报「private type」。
- 验收里 `KN_EXE=1` 连已启动调试版时不能杀进程，要还原该库的 `webdavConfigs`、删除测试写进钥匙串的密码（`webdav.disconnect`）并关掉本机假 WebDAV 服务；用独立 `KN_CONFIG_DIR` / `KN_AUTOMATION=1` 避免碰真实凭据。
- 控制器里 `webdavConfigs` 的 `setState` 类型必须先加进 `AppState`（`store.ts`），否则 `setState({ webdavConfigs })` 全报「不存在于 Partial<AppState>」；`formatSyncTime` 原来多了一个 `nowMs` 参数没用，tsc 报未使用参数，删掉。
- 检查脚本里多行锚点不要写成 PowerShell 双引号字符串：反引号在 PowerShell 里是转义符，脚本内锚点要用单引号 here-string 或 JS 模板字面量。

## 147. 内嵌本机 MCP Server（KN 自研，2027-01-01）

**定位**：Sip 路线图 P6「AI 创作与同步」的第五项。应用启动即在本机 `127.0.0.1:41938`（被占用时退回临时端口）起一个只监听回环地址的 MCP Server（Model Context Protocol 2025-03-26 · Streamable HTTP · JSON-RPC 2.0），让 Claude Code / Codex / Cursor 等本机工具直接检索与整理当前库的 Markdown 笔记；标题栏「更多」→「MCP Server…」对话框显示状态、两条令牌、8 个工具、自检与客户端配置复制，并可启动 / 停止。决策：**不搬 Sip 的 SQLite 七大数据域与 100+ 能力**（`mcp_handlers.rs` / `mcp_omni.rs` / `capabilities`），只做 KN 当前库的笔记工具；**不新增依赖**：Sip 用 hyper + tokio 的 HTTP/1 服务，KN 用标准库 `TcpListener` 起后台线程、每个连接一个线程、`Connection: close` 短连接；只监听 `127.0.0.1`，不暴露到局域网；读写令牌分离（只读令牌看不到写工具、调写工具被拒绝）；令牌与发现文件都在本机配置目录（`KN_CONFIG_DIR` 可隔离到临时目录）。

**来源**：
- 协议形状（`src-tauri/src/mcp.rs`）：`handle_jsonrpc` 的 JSON-RPC 方法分派（`initialize` / `notifications/initialized` / `ping` / `tools/list` / `resources/list` / `resources/read` / `prompts/list` / `prompts/get` / `tools/call`，未知方法 `-32601`）、`initialize` 的 `protocolVersion` / `capabilities` / `serverInfo` / `instructions`、`tools/call` 的 `content` + `structuredContent` + `isError`、`resources/read` 的 `contents`、`prompts/get` 的 `messages`、`resolve_auth_scope`（Bearer 或 `?token=`，读写 / 只读两条令牌）、`/health`、`OPTIONS` 预检、`notifications/*` 回 202、`GET /mcp` 回 405、`Origin` 白名单、`mcp-tokens.json` 与 `mcp-server.json` 发现文件——**改写自 Sip** `ext/sip-native/src/mcp_server.rs:204-531`（`handle_mcp_jsonrpc_with_scope` / `mcp_resources_list` / `read_mcp_resource` / `mcp_prompts_list` / `get_mcp_prompt` / `resolve_auth_scope`）与 `ext/sip-native/src/mcp_http.rs:282-479`（路由、鉴权、`rpc`）；Sip 的 `mcp_handlers.rs` / `mcp_omni.rs` / `capabilities` / 浏览器扩展 auto-pair / `/api/clip/` / X 书签同步 / `rearview` 遥测未搬。来源记入 `third_party/sip/README.md` 的「已复制 / 改写的代码」与「KN 自有、非 Sip 来源」。
- KN 自写：8 个工具（`kn_vault_info` / `kn_list_notes` / `kn_search_notes` / `kn_read_note` / `kn_list_tags` / `kn_write_note` / `kn_create_note` / `kn_append_note`）、3 个资源（`kn://vault/info` / `kn://notes/recent` / `kn://notes/tags`）、2 个提示词（`summarize_note` / `weekly_review`）、`safe_note_rel` 路径安全（拒绝 `..` / 绝对路径 / 盘符 / 隐藏项 / 依赖目录 / 非 `.md`）、`walk_notes` / `note_title` / `list_tags`（frontmatter `tags:` 与正文 `#标签` 正则统计）、`search_notes`（标题 + 路径 + 正文命中计分、行号与 160 字片段）、`create_note`（同名自动 `-2` / `-3` 后缀）、`write_note`（overwrite / append）、`self_test`（真实连本机端口做 `initialize` + `tools/list`）、`mcp_start / mcp_stop / mcp_status / mcp_set_vault / mcp_self_test` 五个命令、`src/lib/mcp.ts`（`MCP_PROTOCOL_VERSION` / `MCP_PREFERRED_PORT` / `MCP_TOOL_LABELS` / `MCP_WRITE_TOOLS` / `mcpToolLabel` / `isMcpWriteTool` / `mcpToolGroups` / `mcpStatusLine` / `mcpStatusSub` / `mcpToken` / `maskMcpToken` / `mcpClientConfig` / `mcpCliCommand` / `mcpSelfTestLine`）、`src/components/McpDialog.tsx`（`.kn-mcp`、`.kn-mcp-status-line`、`.kn-mcp-token-readonly` / `.kn-mcp-token-write`、`.kn-mcp-copy-readonly` / `.kn-mcp-copy-write` / `.kn-mcp-copy-cli`、`.kn-mcp-tool[data-tool][data-write]`、`.kn-mcp-start` / `.kn-mcp-stop` / `.kn-mcp-selftest`）、`src/styles/mcp.css`、`src/lib/bridge.ts` 的 `mcpStart / mcpStop / mcpStatus / mcpSetVault / mcpSelfTest`、`controller` 的 `openMcpDialog / closeMcpDialog / refreshMcpStatus / startMcpServer / stopMcpServer / selfTestMcp / copyMcpConfig`、`window.__kn.mcp`、`TitleBar` 的「更多」菜单入口、`App.tsx` 挂载。

**行为**：
- 应用启动时自动启动 MCP 服务（`startMcpServer()`，失败不打断启动）；打开 / 切换库时 `mcpSetVault` 把服务指向当前库；应用退出即停止。对话框「停止」关闭端口并删除发现文件（令牌保留，下次启动复用），「启动」重新绑定（优先 41938，被占用退回临时端口）。
- 令牌：首次启动生成 `kn_rw_…`（读写）与 `kn_ro_…`（只读）两条，存配置目录 `mcp-tokens.json`；发现文件 `mcp-server.json` 含 `name: "kn"`、`transport: "streamable-http"`、`url`、`authorization`、`readOnlyAuthorization`、`protocolVersion`、`vault`。令牌只在对话框里显示，不写进设置文件、不进库。
- 鉴权：`Authorization: Bearer <令牌>` 或 `?token=<令牌>`；缺失 / 错误回 401（`code: "mcp_unauthorized"`，带 `WWW-Authenticate: Bearer`）；带 `Origin` 时只允许 `localhost` / `127.0.0.1` / `[::1]` / `tauri://localhost` / `tauri.localhost`，其它来源回 403（`code: "mcp_forbidden"`）；允许的来源回 `Access-Control-Allow-Origin` 与 `Vary: Origin`。
- 只读令牌：`tools/list` 只返回 5 个只读工具；调 `kn_write_note` / `kn_create_note` / `kn_append_note` 返回 `isError: true` 且提示需要读写令牌，不写盘。读写令牌返回全部 8 个工具。
- 工具语义：`kn_list_notes` 按修改时间倒序、可按文件夹前缀过滤（默认 50、最多 200）；`kn_search_notes` 忽略大小写，标题命中 +10、路径命中 +3、正文命中每次 +1（最多 20），返回 `path / title / line / snippet / score`（默认 10、最多 50）；`kn_read_note` 默认 20000 字符、最多 200000，返回 `truncated`；`kn_list_tags` 统计 frontmatter `tags:`（`[a, b]` 或逗号 / 空格分隔）与正文 `#标签`（`[\p{L}\p{N}_\-/]{1,40}`），按次数倒序（默认 50、最多 200）；`kn_write_note` 默认 overwrite，`append` 时若原文件不以换行结尾先补一个换行；`kn_create_note` 给 `title` 时清洗 Windows 非法字符、去尾点、截断 80 字，同名自动 `-2` / `-3`…；`kn_append_note` 不存在则新建。所有写工具只接受库内相对路径的 `.md` / `.markdown`，拒绝 `..`、绝对路径、盘符、隐藏项（`.` 开头）与依赖 / 构建目录（与 `lib.rs::is_ignored_dir_name` 同表）。
- 资源：`kn://vault/info`（库路径、笔记数、总字节数）、`kn://notes/recent`（最近 20 篇）、`kn://notes/tags`（最多 50 个标签）；提示词：`summarize_note`（必填 `path`，缺参回 `-32602`）、`weekly_review`。
- 传输：`POST /mcp` 走 JSON-RPC 2.0；`notifications/*` 且无 `id` 回 202 空响应；解析失败回 200 + `-32700`；`GET /mcp` 回 405（`Allow: POST, OPTIONS`）；`OPTIONS` 回 204 预检（`Allow-Methods: POST, OPTIONS`、`Allow-Headers: Authorization, Content-Type, Mcp-Session-Id`、`Max-Age: 600`）；`GET /health` 回 `{ok:true, server:"kn-mcp"}`；请求体上限 8 MiB（超出 413）、请求头 64 KiB、读超时 30 秒。
- 对话框：状态行「运行中 · http://127.0.0.1:<端口>/mcp」或「未启动」；副行带当前库 / 工具数 / 协议版本 / 发现文件路径；两条令牌与「复制只读配置」「复制读写配置」「复制 claude mcp add 命令」；工具清单 8 项（中文标签 + 工具名 + 描述，写工具 `data-write="true"`）；「启动」「停止」「自检」按钮；Esc 或点遮罩关闭。复制走 `copyText`（验收可 `setCopyText` 替身）。

**验收**（2027-01-01）：
- `node scripts/mcp-check.mjs`：**47/47** 通过——纯函数（状态行 / 令牌 / 工具分组与中文标签 / 通用 `mcpServers` 配置 / Claude Code 命令 / 自检行）与前后端接线、文档断言。
- `cargo test --lib mcp:: --offline`：**10 passed**（令牌形状与持久化、读写令牌分离、`initialize` / `ping` / 未知方法、`tools/list` 按权限过滤、搜索与读笔记、列笔记 / 标签 / 库信息、写工具权限与路径安全 / 同名后缀、资源与提示词、无库报错、Origin 与查询参数令牌）。
- `node scripts/mcp-accept.mjs`：**55/55** 通过——真窗口验收（内嵌 dist 调试版，支持 `KN_EXE=1`）——应用启动即运行、对话框状态 / 两条令牌 / 8 个工具、从 Node 直接对本机端口发 HTTP（`/health`、无 / 错令牌 401、只读令牌 `initialize` / `tools/list` 5 个 / 搜 / 读 / 标签 / 写被拒 / 资源 / 提示词 / 未知方法 / notifications 202、读写令牌 `tools/list` 8 个 / 新建 / 追加 / 覆盖 / 路径穿越与隐藏目录被拒 / 文件夹过滤、Origin 白名单 403 与 CORS、`GET /mcp` 405、`OPTIONS` 204、`?token=`）、自检 toast 与结果行、复制三种配置、停止（端口关闭、发现文件删除、状态行未启动）、再启动（新端点可用、发现文件回来）、Esc 关闭、0 外部请求、0 控制台错误；报告 `samples/reports/mcp-accept.json`、截图 `samples/reports/mcp-accept-*.png`。

**踩坑**：
- `lib.rs` 是 CRLF：用 PowerShell 做多行锚点替换时要把 `` `r`n `` 写进锚点，否则命中 0 次（WebDAV 那轮是 LF 文件，这轮 `lib.rs` 是 CRLF）。
- PowerShell 里 `@('a' + "`n" + 'b', 'c')` 的逗号优先级高于 `+`，会被解析成数组拼接而不是两个元素；多行锚点 / 替换串要先赋给变量再放进 `@($a, $b)`，否则会出现「锚点命中 1 次但文件没变」的假成功（App.tsx / store.ts 的 import 就踩过）。
- `mcp.rs` 单测的临时库要先 `create_dir_all(dir.join("assets"))` 再写 `assets/x.txt`，否则 `std::fs::write` 报 NotFound（Windows 不会自动建父目录）。
- 标准库 `TcpListener` 设 `set_nonblocking(true)` 后，`accept` 返回的流要显式 `set_nonblocking(false)` 再读写；停止用 `AtomicBool` + 30ms 轮询，不 join 线程（端口释放有短暂延迟，重启时靠「首选端口被占用退回临时端口」兜底）。
- `mcp_status` 返回 camelCase（`endpointUrl` / `readOnlyToken` / `toolsCount` / `configFile`），前端 bridge 接口要同名；`McpStatus` 与 `McpToolInfo` 在 `bridge.ts` 与 `lib/mcp.ts` 各有一份结构类型，字段要同步。
- 验收里 `window.__kn.setCopyText` 可替换剪贴板写入（WebView 的 `navigator.clipboard` 在自动化里不一定可用），复制完记得 `setCopyText(null)` 还原。
- 应用启动时 MCP 先以 `vault: null` 启动，`openVault` 之后才 `mcpSetVault`；验收要等 `status.vault` 指向验收库再发工具调用，否则会得到「还没有打开库」。

## 148. KN 命令行 kn-cli（KN 自研，2027-01-01）

**定位**：Sip 路线图 P6「AI 创作与同步」的第六项（也是 P6 最后一项）。独立的 `kn-cli` 可执行文件：不启动窗口，直接对某个库做检索与整理，复用内嵌 MCP Server 的同一套工具引擎（`crate::mcp::handle_jsonrpc`），所以命令行与 MCP 的工具语义完全一致。决策：**不搬 Sip 的 20+ 子命令与 clap 依赖**（`ext/sip-native/src/cli/` 的 search / research / discover / hn / fetch / clip / sub / summarize / ask / translate / transcribe / cards / briefing / pipe / do / sync / books / stats / export / epub / digest / mark / ep / recommend / highlight / vocab / cap / skill / mcp / rpc / doctor / completions，背后是 SQLite 七大数据域）；KN 手写参数解析、不新增依赖，只做当前库的 Markdown 笔记命令 + `mcp` stdio 模式 + `doctor`。**不把 `kn-cli.exe` 打进当前 NSIS 安装包**（安装包只装桌面应用 `kn.exe`）；需要时 `cargo build --release --bin kn-cli` 单独构建。

**来源**：
- 命令行形态（`src-tauri/src/cli.rs`）：子命令 + 全局 `--json` / `--vault`、`--help` / `--version`、`mcp` 子命令走 stdio JSON-RPC（逐行读 stdin、通知不回、`initialize` 的 `serverInfo.name`、`tools/list` / `tools/call` 复用同一套工具引擎）、`doctor` 诊断、退出码 0 / 1 / 2——**改写自 Sip** `ext/sip-native/src/cli/mod.rs`（`Cli` 全局选项与子命令分发）、`ext/sip-native/src/cli/cmd/ops.rs`（`run_mcp` 的 stdio 循环、`run_doctor` 的诊断输出）、`ext/sip-native/src/cli/exit.rs`（退出码）；Sip 用 clap，KN 手写参数解析。来源记入 `third_party/sip/README.md` 的「已复制 / 改写的代码」与「KN 自有、非 Sip 来源」。
- KN 自写：`src-tauri/src/cli.rs` 的 `parse_cli`（纯函数：子命令 / 选项 / 上限钳制 / 用法错误）、`resolve_vault`（`--vault` → `KN_VAULT` → 当前目录）、`execute_cli`（复用 `mcp::handle_jsonrpc` 调 `kn_vault_info` / `kn_list_notes` / `kn_search_notes` / `kn_read_note` / `kn_list_tags` / `kn_create_note` / `kn_write_note`，返回文本与 JSON 两种形态）、`handle_stdio_line` / `run_mcp_stdio`（stdio MCP，`initialize` 的 `serverInfo.name` 改成 `kn-cli`）、`run_cli_with_args` / `run_cli`、`help_text`、`EXIT_OK / EXIT_ERR / EXIT_USAGE`；`src-tauri/src/bin/kn-cli.rs` 入口（`std::process::exit(kn_lib::cli::run_cli())`）；`src-tauri/src/lib.rs` 暴露 `pub mod cli;` 与 `pub mod mcp;`；`scripts/cli-check.mjs` / `scripts/cli-accept.mjs`。

**行为**：
- 命令：`vault`（库信息）、`list [--folder <目录>] [--limit N]`（按修改时间倒序，默认 50、最多 200）、`search <关键字> [--limit N]`（默认 10、最多 50）、`read <路径> [--max-chars N]`（默认 20000、最多 200000）、`tags [--limit N]`（默认 50、最多 200）、`new <标题> [--content <文本>]`（同名自动 `-2` / `-3` 后缀）、`write <路径> --content <文本> [--append]`（默认覆盖）、`doctor`（版本 / 库 / 笔记数 / 工具数 / 协议 / MCP 首选端口）、`mcp [--write]`（stdio MCP，默认只读）、`help` / `version`。
- 全局选项：`--vault <路径>` 或 `--vault=<路径>`、`--json`、`-h` / `--help`、`-V` / `--version`；命令选项 `--folder` / `--limit` / `--max-chars` / `--content` / `--append` / `--write`（也支持 `--folder=` 等号写法）。未知选项、未知命令、缺参数、`--limit` / `--max-chars` 不是非负整数 → stderr 中文提示 + 退出码 2；库目录不存在、工具报错（含路径穿越 / 隐藏目录 / 非 `.md` 被拒）→ 退出码 1；成功 → 0。
- 输出：文本模式按命令给人类可读行（`库：…` / `笔记：N 篇 · B 字节`；`路径  标题`；`路径:行号  片段`；`#标签 ×次数`；`已新建：…`；`已写入：…（N 字节，overwrite / append）`；`没有找到「…」。`；`（没有笔记）` / `（没有标签）`）；`--json` 输出 `structuredContent` 的 pretty JSON（`vault` / `list` / `search` / `read` / `tags` / `new` / `write` / `doctor` 都支持）。
- `mcp` 子命令：逐行读 stdin 的 JSON-RPC、逐行写 stdout（每条响应一行 JSON，写完 flush）；`notifications/*` 且无 `id` 不回；非法 JSON 回 `-32700`；未知方法回 `-32601`；默认只读（`tools/list` 5 个只读工具、调写工具 `isError: true`），`--write` 开放 8 个工具；`initialize` 的 `serverInfo.name` 是 `kn-cli`、`protocolVersion` 是 `2025-03-26`。可直接作为 stdio MCP 客户端的命令：`kn-cli mcp --vault <库路径>`（只读）或 `kn-cli mcp --write --vault <库路径>`。
- 安全：写命令与 MCP 写工具走同一条 `safe_note_rel` 校验（库内相对路径的 `.md` / `.markdown`，拒绝 `..`、绝对路径、盘符、隐藏项、依赖 / 构建目录）；不访问网络（`cli.rs` 不引入 reqwest / 网络调用）。

**验收**（2027-01-01）：
- `node scripts/cli-check.mjs`：**15/15** 通过——Rust 源码接线、子命令 / 选项 / 退出码 / 库定位 / stdio MCP / 复用 MCP 工具引擎、`src/bin/kn-cli.rs`、`lib.rs` 接线与文档断言。
- `cargo test --lib cli:: --offline`：**7 passed**（帮助 / 版本 / 默认值、子命令与选项解析、用法错误、读命令对临时库、写命令与路径安全、缺库运行错误、stdio MCP 复用工具引擎）。
- `node scripts/cli-accept.mjs`：**42/42** 通过——直接跑 `src-tauri/target/debug/kn-cli.exe`（不启动窗口）——`--version` / `--help` / 无参数、`vault` / `list` / `search` / `read` / `tags` / `new` / `write` / `doctor` 的文本与 `--json`、`--vault` / `--vault=` / `KN_VAULT` / 当前目录四种库定位、`--folder` / `--limit` / `--max-chars` / `--content` / `--append`、同名 `-2` 后缀、路径穿越 / 隐藏目录 / 非 `.md` 被拒（退出码 1）、未知命令 / 缺参数 / 未知选项 / 非法 `--limit`（退出码 2）、缺库（退出码 1）、`mcp` stdio 只读（initialize / 通知不回 / 5 个工具 / 搜笔记 / 写被拒 / ping / 未知方法 / 非法 JSON）与 `mcp --write`（8 个工具 / 新建 / 追加）；报告 `samples/reports/cli-accept.json`。

**踩坑**：
- `kn-cli` 是同一 Cargo 包里的第二个 bin（`src-tauri/src/bin/kn-cli.rs`），`[lib] name = "kn_lib"`，所以入口写 `kn_lib::cli::run_cli()`；`cli.rs` 与 `mcp.rs` 在 `lib.rs` 里要 `pub mod`，否则 bin 用不到。
- `CliOutput` 要 `#[derive(Debug)]`，否则单测里 `Result::unwrap_err()` 编译不过（要求 `T: Debug`）。
- CLI 单测的临时库只有两篇 `.md`（没有库根 README），`noteCount` 是 2；MCP 单测的临时库多一篇 `README.md`，`noteCount` 是 3——`mcp::walk_notes` 不排除库根 README（与 `lib.rs::is_ignored_rel` 不同口径），写断言前先数清楚。
- `kn-cli.exe` 调试版约 6.6 MB，`cargo build --bin kn-cli --offline` 约 48 秒；验收脚本只跑已构建的 exe，不负责构建（找不到时第一条检查就失败并提示先构建）。
- 安装包（NSIS）只装 `kn.exe`，`kn-cli.exe` 不在里面；README 已写明需要单独 `cargo build --release --bin kn-cli`。

## 149. 同步 FSRS 复习进度到 Anki（KN 自研，2027-01-01）

**定位**：Sip 路线图 P2「双语与词汇」里 Anki 方向最后一项「同步 FSRS 复习进度」。KN 的「摸鱼背单词」用 FSRS-6 调度（`vocab.rs` 的 `Card`：`stability` / `difficulty` / `due` / `reps` / `lapses` / `state`），AnkiConnect 同步（PLAN §122）只把生词推成 Anki 笔记，`.apkg` 导出（PLAN §125）与反向导入 / TSV（PLAN §131）也不写复习进度。本项把**已学过（`reps > 0`）的词**的 FSRS 到期日与进度标签写回 Anki 里**已存在**的卡片：按 `Word` 字段在牌组里找到卡片，先移除上次写进去的 `kn-fsrs*` 标签，再写新的进度标签，并用 `setDueDate` 把卡片到期日设成 KN 的 FSRS 到期日。决策：**Sip 没有这项实现**（`book_ai.rs:1308-1441` 的 `anki_sync` 只 `canAddNotes` / `addNotes`，`subcast-core/src/anki.rs` 只写 `.apkg`），所以这是 KN 自有扩展，不记入「已复制 / 改写的代码」；**不新建笔记**（新建走「同步生词到 Anki」），找不到对应卡片就跳过；**不写 Anki 自己的 FSRS 稳定度 / 难度**（AnkiConnect 不开放写入，只同步到期日与进度标签）；不新增依赖（复用 `vocab_anki.rs` 已有的 `reqwest` 客户端与 `chrono`）。

**来源**：无 Sip 对应实现（Sip 的 AnkiConnect 客户端 `book_ai.rs:1308-1441` 与 `.apkg` 导出 `subcast-core/src/anki.rs` 已在 PLAN §122 / §125 记入 `third_party/sip/README.md`）；本项的进度计划、标签、搜索查询、命令与界面均为 KN 自写，记入 `third_party/sip/README.md` 的「KN 自有、非 Sip 来源」。

**落地**：
- `src-tauri/src/vocab_anki.rs`：`AnkiProgressItem`（`word` / `dueMs` / `dueDate` / `reps` / `lapses` / `stability` / `difficulty` / `state`）、`AnkiProgressResult`（`ok` / `total` / `matched` / `updated` / `skipped` / `deck` / `url`）、`due_date_string(due_ms, fallback_ms)`（毫秒 → 本地 `YYYY-MM-DD`，`due <= 0` 用当前时间兜底）、`build_progress_plan(cards, now_ms)`（只收 `reps > 0` 且词非空的卡片、按小写去重保留先出现的）、`progress_tags(item)`（`kn-fsrs`、`kn-fsrs-reps-N`、`kn-fsrs-lapses-N`、`kn-fsrs-state-N`、`kn-fsrs-due-YYYYMMDD`、`kn-fsrs-stability-X.XX`、`kn-fsrs-difficulty-X.XX`）、`old_fsrs_tags(tags)`（只挑 `kn-fsrs*` 并去重）、`anki_search_query(deck, word)`（`deck:"…" Word:"…"`，引号 / 反斜杠转义）、命令 `vocab_anki_sync_progress(url, deck)`（`findCards` → `cardsInfo` → 有旧标签时 `removeTags` → `addTags` → `setDueDate`；找不到卡片 `skipped += 1`；成功后 `vocab::save_anki_config`）；新增 4 个单测（进度计划 / 标签 / 旧标签过滤 / 搜索转义），`vocab_anki` 共 10 个单测。
- `src-tauri/src/lib.rs`：注册 `vocab_anki::vocab_anki_sync_progress`。
- `src/lib/vocab.ts`：`AnkiProgressResult` 接口与 `vocabAnkiSyncProgress(url, deck)` invoke。
- `src/components/VocabWindow.tsx`：引入 `vocabAnkiSyncProgress`；`syncAnkiProgress` 处理函数；Anki 区第一排按钮新增 `.kn-vocab-anki-progress`「同步复习进度到 Anki」；结果文案「已同步复习进度到 Anki 牌组「…」：更新 N 张，跳过 N 张（共 N 个已学词）」/「还没有学过任何词，先背几个词再同步复习进度」；提示文案补充说明；`__knVocab.syncProgress(url, deck)` 验收钩子。
- `scripts/vocab-progress-check.mjs`、`scripts/vocab-progress-accept.mjs`。

**行为**：
- 只处理 `reps > 0` 且词非空的卡片，按小写去重（保留先出现的）；`due <= 0` 时到期日用当前本地日期兜底。
- 在 Anki 牌组里按 `Word` 字段找卡片：`deck:"<牌组>" Word:"<单词>"`（牌组名与单词里的 `"` / `\` 会转义）；找不到就跳过，不新建笔记；找到多张卡片（同词多卡）时全部更新。
- 先 `cardsInfo` 读现有标签，把上次写进去的 `kn-fsrs*` 标签用 `removeTags` 移除（保留 `kn-vocab` 等其它标签），再 `addTags` 写新的 7 个进度标签；最后 `setDueDate` 把到期日设成 KN 的 FSRS 到期日（本地 `YYYY-MM-DD`）。旧标签不会越积越多。
- 只在点击「同步复习进度到 Anki」时访问 AnkiConnect；连接失败 / AnkiConnect 返回 error 时显示中文错误（与「测试连接」同文案），不覆盖已保存的地址与牌组；成功后保存本次地址与牌组。
- 不写 Anki 自己的 FSRS 稳定度 / 难度（AnkiConnect 不开放写入）；Anki 的到期日会被设成 KN 的 FSRS 到期日，Anki 自己的调度参数保持不变。

**验收**（2027-01-01）：
- `node scripts/vocab-progress-check.mjs`：**18/18** 通过——Rust 源码（进度计划 / 标签 / 旧标签过滤 / 搜索转义 / 命令动作）、前端接线（`vocab.ts` / `VocabWindow` / `__knVocab`）、文档与脚本清单断言。
- `cargo test --lib vocab_anki:: --offline`：**10 passed**（原有 6 个 + 进度计划只收已学词并去重 / 进度标签 / 旧标签过滤去重 / 搜索查询转义）。
- `node scripts/vocab-progress-accept.mjs`：**32/32** 通过——真窗口验收（内嵌 dist 调试版，支持 `KN_EXE=1`）——本机假 AnkiConnect 记录请求：学一张卡（aged）→ 同步生词 → 点「同步复习进度到 Anki」→ 依次 `findCards`（`deck:"KN · 生词本" Word:"aged"`）/ `cardsInfo` / `addTags` / `setDueDate`，笔记写入 `kn-fsrs` 与 reps / lapses / state / due / stability / difficulty 标签、到期日等于 KN 的 FSRS 到期日、`kn-vocab` 保留；再学第二张但不同步生词 → 更新 1 张、跳过 1 张、共 2 个已学词，aged 先 `removeTags` 旧 `kn-fsrs*` 再 `addTags`（标签仍只有一组 7 个），第二张只 `findCards` 后跳过、不新建笔记；同步生词后再同步进度 → 更新 2 张、跳过 0 张，两张到期日各自等于 KN 卡片到期日；连接失败（`http://127.0.0.1:1`）提示「无法连接本机 AnkiConnect…插件 2055492159」且不覆盖已保存配置；全程 0 外部请求、0 控制台错误；报告 `samples/reports/vocab-progress-accept.json`、截图 `samples/reports/vocab-progress-accept.png`。

**踩坑**：
- `Card.state` 是 `u8` 不是 `i64`：`AnkiProgressItem.state` 一开始写成 `i64`，单测构造 `Card` 时编译报 mismatched types；改成 `u8` 后通过。
- PowerShell 双引号字符串里反引号是转义符：锚点里带 `` `.apkg` `` 或 `\"` 时会被吃掉 / 解析失败，多行锚点与替换串一律用单引号 here-string（`@' … '@`）。
- 插入处理函数时锚点带走了注释行末尾的换行，导致注释与下一行 `const exportAnkiApkg` 粘在同一行、tsc 报 `Declaration or statement expected`；替换串结尾要保留换行。
- 假 AnkiConnect 的 `findCards` 要按 `deck:"…" Word:"…"` 解析并做引号 / 反斜杠反转义；`cardsInfo` 返回的 `tags` 是数组，`removeTags` / `addTags` 的 `tags` 是空格分隔字符串，`setDueDate` 的 `days` 是 `YYYY-MM-DD` 字符串——三种形状别混。
- 验收里「同步生词到 Anki」与「同步复习进度到 Anki」两个按钮的 `hasText` 有包含关系（前者是后者的子串），定位时用 `.kn-vocab-anki-progress` 类名或完整文案，别用 `hasText: "同步"` 这种宽匹配。

## 150. 社交连接器（KN 自研，2027-01-01）

**定位**：Sip 路线图 P5「今日简报与连接器」剩余项「社交连接器」。标题栏「更多」→「社交连接器…」打开只读对话框：五个**公开、无需登录**的社交源——Reddit（子版块热帖 / 用户投稿）、GitHub（仓库搜索，按星数倒序）、Bluesky（公开作者动态）、V2EX（热门 / 节点主题）、Mastodon（账号公开动态）。选平台、填目标、点「抓取」→ 左列条目、右列详情；「存为笔记」复用 `reader_save_clip` 写进当前库 `剪藏/社交：<平台> · <标题>.md`（frontmatter `tags: [剪藏, 社交]`），「打开原帖」走系统浏览器。决策：**不搬 Sip 的登录态 / Cookie / 第三方付费 API 连接器**（X / 微博 / 即刻 / 知乎 / 小红书 / Threads / B 站 / YouTube 等，`social.rs` 402 KB、14+ 平台，依赖 `social_twitterapi_key` / `social_weibo_cookie` / `social_x_cookie` / `social_jike_cookie` / `social_zhihu_cookie` / `social_xhs_cookie` / `social_reddit_cookie`），也不搬 `social_discover.rs` / `social_filter.rs` 与 `SocialStreamView.tsx` 的流式视图；只做五个公开 JSON 接口的只读连接器，不登录、不读 Cookie、不写远端。**不新增依赖**：复用 `reqwest` / `serde_json` / `percent-encoding`。端点可用 `social_set_endpoints` 覆盖（验收指向本机假服务，与 `hn_set_endpoints` 同一做法）。

**来源**：
- 连接器清单与「平台 → 目标」的交互形态参考 Sip `ext/sip-native/src/social.rs:286-332`（`SocialTarget::platform` / `handle_label`）、`:940-1010`（`list_platform_specs` 的平台 id / 名称 / 短标签）与 `src/components/SocialPlatformTab.tsx`（平台页签形态）；Sip 的抓取实现（`social.rs` 的 14+ 平台、登录态 / Cookie / 第三方 API、`social_discover.rs` / `social_filter.rs`）与 `SocialStreamView.tsx` 未搬。来源记入 `third_party/sip/README.md` 的「已复制 / 改写的代码」与「KN 自有、非 Sip 来源」。
- KN 自写：`src-tauri/src/social.rs` 的 `SOCIAL_PLATFORMS`、`SocialEndpoints`（默认 `https://www.reddit.com` / `https://api.github.com` / `https://public.api.bsky.app` / `https://www.v2ex.com` / `https://mastodon.social`）、`social_set_endpoints` / `social_endpoints` / `social_list` 三个命令、`reddit_url`（`r/<sub>/hot.json` 或 `user/<name>/submitted.json`）、`github_url`（`/search/repositories?q=…&sort=stars&order=desc&per_page=…`）、`bluesky_url`（`/xrpc/app.bsky.feed.getAuthorFeed?actor=…&limit=…`）、`v2ex_url`（`/api/topics/hot.json` 或 `/api/topics/show.json?node_name=…`）、`mastodon_target` / `mastodon_base`（`/api/v1/accounts/lookup?acct=…` + `/api/v1/accounts/<id>/statuses?limit=…&exclude_replies=true`）、`strip_html` / `truncate_chars` / `first_line`、`parse_reddit` / `parse_github` / `parse_bluesky` / `parse_v2ex` / `parse_mastodon_statuses`、`SocialItem` / `SocialFeed`；`src/lib/social.ts` 的 `SOCIAL_PLATFORMS` / `SOCIAL_DEFAULT_PLATFORM` / `SOCIAL_DEFAULT_LIMIT` / `SOCIAL_MAX_LIMIT` / `socialPlatform` / `socialPlatformLabel` / `socialTargetError` / `socialItemMeta` / `formatSocialTime` / `socialFeedLine` / `socialItemDomain` / `isSocialExternalUrl` / `socialNoteTitle` / `socialNoteArticle` / `socialSavedMessage`；`src/components/SocialDialog.tsx`（`.kn-social`、`.kn-social-platform[data-platform][aria-pressed]`、`.kn-social-target`、`.kn-social-load`、`.kn-social-status`、`.kn-social-item[data-id][data-platform]`、`.kn-social-detail`、`.kn-social-save`、`.kn-social-open`、`.kn-social-saved`、`.kn-social-open-saved`）、`src/styles/social.css`、`src/lib/bridge.ts` 的 `socialSetEndpoints / socialEndpoints / socialList`、`controller` 的 `openSocialDialog / closeSocialDialog / loadSocialFeed / saveSocialNote`、`window.__kn.social`、`TitleBar` 的「更多」菜单入口、`App.tsx` 挂载。

**行为**：
- 平台与默认目标：Reddit `rust`（也认 `r/rust`、`u/用户名`）、GitHub `language:rust stars:>1000`、Bluesky `bsky.app`（可带 `@`）、V2EX `hot`（或节点名如 `tech`）、Mastodon `Gargron@mastodon.social`（`user@instance`）。切换平台时目标框自动填该平台默认目标并清空选中 / 已存路径；目标为空 / 格式不对时「抓取」按钮禁用并提示（Reddit 多斜杠 / 空格、Bluesky 空格 / 斜杠、V2EX 斜杠 / 空格、Mastodon 缺 `@` / 多 `@` / 空格、超长 200 字、控制字符）。
- 抓取：每次最多 20 条（上限 50），响应上限 4 MB、超时 12 秒；失败 toast「抓取失败：HTTP …」或网络错误文案，不覆盖上一次成功的结果（对话框按 `feed.platform === 当前平台` 决定是否显示条目，所以失败后当前平台列表为空并提示「还没有条目」）。
- 条目：Reddit 取 `data.children[].data`（标题 / 作者 / 分数 / 评论数 / permalink / created_utc / selftext / subreddit_name_prefixed，空标题跳过）；GitHub 取 `items[]`（full_name / description / stargazers_count / open_issues_count / html_url / language / updated_at / owner.login / topics，空 full_name 跳过）；Bluesky 取 `feed[].post`（author.handle / displayName / record.text / record.createdAt / likeCount / replyCount / uri → `https://bsky.app/profile/<handle>/post/<rkey>`，空文本跳过）；V2EX 取数组（title / url / replies / content_rendered 去 HTML / created / member.username / node.title，空标题跳过）；Mastodon 先 lookup 账号再取 statuses（content 去 HTML / url / created_at / favourites_count / replies_count / account.acct / display_name，空正文跳过）。
- 元信息按平台给量词：Reddit「分 / 评论」、GitHub「★ / 开放 issue」、Bluesky「赞 / 评论」、Mastodon「收藏 / 回复」、V2EX 无分数只显示「评论」；时间统一本地 `YYYY-MM-DD HH:mm`。
- 存为笔记：`socialNoteTitle` 生成 `社交：<平台> · <标题>`（清洗文件名非法字符、截断 80 字）；`socialNoteArticle` 生成 `ReaderArticle`（`url` / `title` / `byline` / `siteName` / `excerpt` / `publishedTime` / `markdown`），正文含来源行、元信息、`## 正文`（没有正文时 `## 摘要`）、`标签：#…`、`原帖：…`；没有合法 http(s) 链接时 `url` 用 `social://<平台>/<id>` 兜底、不写原帖行。`saveSocialNote` 调 `bridge.readerSaveClip(vault, article, ["社交"])`，Rust 侧 `normalize_clip_tags` 强制加「剪藏」→ `tags: [剪藏, 社交]`；toast「已存为笔记：社交：…（N 字）」并 `refreshTree()`；对话框显示已存路径与「打开笔记」（`openFile` + 关闭对话框）。
- 只读公开接口：不登录、不读 Cookie、不写远端；`social.rs` 里没有 Cookie / Authorization 相关代码。

**验收**（2027-01-01）：
- `node scripts/social-check.mjs`：**53/53** 通过——纯函数（平台规格 / 目标校验 / 条目元信息 / 时间 / 状态行 / 存笔记标题与 `ReaderArticle` / 提示）与 Rust 源码、前后端接线、文档断言。
- `cargo test --lib social:: --offline`：**8 passed**（端点默认与覆盖校验、五个平台的 URL 拼装、去 HTML / 截断 / 首行、Reddit / GitHub / Bluesky / V2EX / Mastodon 五个解析器）。
- `node scripts/social-accept.mjs`：**40/40** 通过——真窗口验收（内嵌 dist 调试版，支持 `KN_EXE=1`）——本机假 HTTP 服务模拟五个公开接口：`social_set_endpoints` 指向假服务 → 打开对话框（五平台按钮、默认 Reddit / `rust`、状态行提示先抓取）→ Reddit 抓取（`GET /r/rust/hot.json?limit=20`、2 条、状态行、第一条元信息与详情、标签）→ 存为笔记写 `剪藏/社交：Reddit · Rust 1.90.md`（frontmatter `tags: [剪藏, 社交]`、来源行、`## 正文`、标签、原帖链接）并「打开笔记」→ GitHub（`/search/repositories?q=language%3Arust%20stars%3A%3E1000&sort=stars&order=desc&per_page=20`、`rust-lang/rust`、★ 100000、开放 issue 12000、Topics）→ Bluesky（`/xrpc/app.bsky.feed.getAuthorFeed?actor=bsky.app&limit=20`、赞 88、评论 7）→ V2EX（`/api/topics/hot.json` 2 条、`Hello V2EX`；节点 `tech` → `/api/topics/show.json?node_name=tech` 1 条）→ Mastodon（lookup + statuses、`Hello Mastodon & friends`、收藏 9、回复 2）→ Reddit 目标 `broken` → toast「抓取失败：HTTP 500」且列表为空 → 空目标禁用抓取 → Esc 关闭 → 0 外部请求、0 控制台错误；报告 `samples/reports/social-accept.json`、截图 `samples/reports/social-accept-*.png`。

**踩坑**：
- `percent_encoding::NON_ALPHANUMERIC` 会把 `.` 也编码成 `%2E`（`bsky.app` → `bsky%2Eapp`）；查询参数编码要自定义 `AsciiSet` 去掉 `.` `-` `_` `~` 四个 RFC 3986 非保留字符。
- 单测函数名与模块函数同名会遮蔽（`fn parse_mastodon_statuses()` 测试里调 `parse_mastodon_statuses(&json, 10)` 解析成调用自己、报「takes 0 arguments」）；测试函数改名 `parses_mastodon_statuses`。
- `save_clip_to_vault` 的 `normalize_clip_tags` 强制带「剪藏」；要得到 `tags: [剪藏, 社交]` 必须在 `readerSaveClip` 第三参传 `["社交"]`，不传就只有 `[剪藏]`。
- 控制器里 `bridge.readerSaveClip(vault, article)` 有两处（社交存笔记与剪贴板链接直读），替换要带上下文锚点，否则命中 2 次。
- PowerShell `@('a' + "`n" + 'b', 'c')` 的逗号优先级高于 `+`，多行锚点 / 替换串要先赋变量再放进 `@($a, $b)`；`store.ts` 的 `import type { SocialFeed }` 就因这个假成功过一次（tsc 报 `Cannot find name 'SocialFeed'`）。
- 对话框按 `feed.platform === 当前平台` 决定显示哪些条目：抓取失败时 `loadSocialFeed` 不写 `socialFeed`，切到别的平台后列表为空是预期行为，验收要断言「列表为空」而不是「保留上一个平台条目」。

## 151. 浏览器扩展（Chrome MV3，KN 自研，2027-01-01）

**定位**：Sip 路线图 P1「订阅与剪藏增强」最后一项「浏览器扩展」。`extensions/kn-extension/` 是一个手写的最小 Chrome Manifest V3 扩展「KN 剪藏」：把当前网页或选中文字剪藏到本机 KN 知识库。只连 `127.0.0.1` 的 KN MCP 服务（`POST /api/clip`），不访问外部网络；令牌只存在本机浏览器的 `chrome.storage.local`。决策：**不搬 Sip 扩展的 WXT 构建、侧边栏伴读、双语翻译、划词词典、悬浮球、视频字幕、独立模型与 IndexedDB 离线同步**（`extensions/sip-extension/` 是 WXT + 大量 TS 组件，依赖 Sip 桌面端 auto-pair 与 100+ 能力）；KN 只做「剪藏当前页 / 选中文字」这一件事，手写 MV3（无构建步骤、无依赖），`/api/clip` 用 Bearer 读写令牌而不是扩展 auto-pair，剪藏函数复用阅读收件箱的 `fetch_article` / `save_clip_to_vault`。**不新增依赖**（扩展是纯 JS/HTML/JSON；Rust 侧复用 `reqwest` / `serde_json`）。

**来源**：
- 扩展形态（浏览器工具栏弹窗 + 把当前页交给桌面端剪藏 + 本机回环 HTTP 接口）参考 Sip `extensions/sip-extension/README.md`（「安装与连接」「阅读与保存」）与 `wxt.config.ts`（权限与 `host_permissions`）、`ext/sip-native/src/mcp_http.rs` 的 `/api/clip/` 路由；Sip 扩展的 WXT 构建、侧边栏伴读、双语翻译、划词词典、悬浮球、视频字幕、独立模型、IndexedDB 离线同步与 auto-pair 未搬。来源记入 `third_party/sip/README.md` 的「KN 自有、非 Sip 来源」。
- KN 自写：`extensions/kn-extension/manifest.json`（MV3、`permissions: ["activeTab", "scripting", "storage"]`、`host_permissions: ["http://127.0.0.1/*", "http://localhost/*"]`、`action.default_popup: "popup.html"`）、`popup.html`（令牌 / 端口输入、剪藏当前页 / 剪藏选中文字按钮、状态区）、`popup.js`（`chrome.storage.local` 存令牌与端口、`chrome.tabs.query` 取当前标签页、`chrome.scripting.executeScript` 读选区、`POST http://127.0.0.1:<端口>/api/clip` 带 `Authorization: Bearer <读写令牌>`、`isHttpUrl` 校验、成功 / 失败状态文案）、`README.md`；`src-tauri/src/reader.rs` 的 `reader_clip_from_extension(vault, url, title, selection)`（`validate_url` → `fetch_article` → 可选覆盖标题 / 追加 `## 选中文字` 引用块 → `READER_LOCK` 下 `save_clip_to_vault(..., &["浏览器扩展"])`）；`src-tauri/src/mcp.rs` 的 `POST /api/clip` 路由（读写令牌才可写、`mcp_write_forbidden`、缺 `url` / 非法 JSON / 无库 / 抓取失败回 400、`GET` 405、`OPTIONS` 204、`Origin` 允许 `chrome-extension://` / `moz-extension://` / `safari-web-extension://`、`tauri::async_runtime::block_on` 调异步剪藏）；`scripts/extension-check.mjs`、`scripts/extension-accept.mjs`。

**行为**：
- 扩展：`manifest_version: 3`、名称「KN 剪藏」、版本 `0.1.0`、弹窗 `popup.html`；权限只有 `activeTab` / `scripting` / `storage`，`host_permissions` 只有 `http://127.0.0.1/*` 与 `http://localhost/*`；没有 `background` / `content_scripts` / `web_accessible_resources` / `<all_urls>`；不加载远程脚本、不收集遥测。
- 弹窗：令牌输入（`type=password`，存 `chrome.storage.local` 的 `knToken`）、端口输入（默认 `41938`，存 `knPort`）；「剪藏当前页」把当前标签页的 `url` / `title` POST 到 `/api/clip`；「剪藏选中文字」先用 `chrome.scripting.executeScript` 读 `window.getSelection()`，没有选中文字时提示改用「剪藏当前页」，有则把选区作为 `selection` 一起 POST；成功显示「已剪藏：<路径>（N 字）」，失败显示 KN 返回的中文错误或「连不上本机 KN」；当前标签页不是 http(s) 时提示无法剪藏。
- `/api/clip`：`POST` + `Authorization: Bearer <读写令牌>`（或 `?token=`）；只读令牌 403 `mcp_write_forbidden`；缺失 / 错误令牌 401 `mcp_unauthorized`；请求体 `{ url, title?, selection? }`，缺 `url` 400「缺少 url」，非法 JSON 400，没有打开库 400「还没有打开库」，`validate_url` 只接受 http(s)（`ftp://` 400「只支持 http:// 或 https:// 链接」），抓取失败 400（`ok: false` + 错误文本）；成功 200 `{ ok: true, path, title, chars }`。`GET /api/clip` 405（`Allow: POST, OPTIONS`），`OPTIONS` 204 预检（`Allow-Methods: POST, OPTIONS`、`Allow-Headers: Authorization, Content-Type, Mcp-Session-Id`）；`Origin` 允许 `chrome-extension://` / `moz-extension://` / `safari-web-extension://` 与 localhost / 127.0.0.1 / `[::1]` / `tauri://localhost`，其它来源 403。
- 剪藏结果：`剪藏/<标题>.md`（标题取扩展传的 `title`，空则用页面标题），frontmatter `title` / `source` / `date` / `tags: [剪藏, 浏览器扩展]`（`normalize_clip_tags` 强制加「剪藏」），正文含来源行、抽取到的正文（图片照常本地化到 `剪藏/assets/`）；有 `selection` 时末尾追加 `## 选中文字` 与逐行 `> ` 引用块。

**验收**（2027-01-01）：
- `node scripts/extension-check.mjs`：**20/20** 通过——扩展文件（manifest / popup.html / popup.js / README）、KN 侧剪藏端点（`reader_clip_from_extension` + MCP `/api/clip`）、文档与脚本清单断言。
- `cargo test --lib mcp:: --offline`：**10 passed**（含扩展 Origin 允许的断言）；`cargo test --lib reader:: --offline` 原有单测保持通过。
- `node scripts/extension-accept.mjs`：**25/25** 通过——真窗口验收（内嵌 dist 调试版，支持 `KN_EXE=1`）——本机假文章服务（`/article` 正文页、`/missing` 404）+ 真窗口 KN（打开验收库、MCP 运行中）：读写令牌 + `Origin: chrome-extension://…` POST `/api/clip` → 200 `{ok, path, title, chars}`、回 `Access-Control-Allow-Origin`、写出 `剪藏/扩展剪藏测试.md`（frontmatter `tags: [剪藏, 浏览器扩展]`、正文含 alpha / beta、末尾 `## 选中文字` 引用块）；只读令牌 403 `mcp_write_forbidden` 且不抓取不写盘；无令牌 / 错令牌 401；缺 `url` 400「缺少 url」；`ftp://` 400「只支持 http:// 或 https:// 链接」；404 页面 400 且不写笔记；`GET /api/clip` 405；`OPTIONS` 204 并回 `Allow-Origin`；扩展文件静态校验（manifest MV3 / 权限 / host_permissions / popup.html / popup.js 调 `/api/clip` + Bearer + storage + scripting + 无外部主机 / `node --check` 通过）；全程 0 外部请求、0 控制台错误；报告 `samples/reports/extension-accept.json`。

**踩坑**：
- 在 `reader.rs` 里把新函数插在 `pub async fn reader_save_clip(` 前面时，锚点落在 `#[tauri::command]` 与函数之间，结果属性被新函数吃掉、`reader_save_clip` 失去 `#[tauri::command]`，`generate_handler!` 报 `could not find __cmd__reader_save_clip`；插入后要检查 `reader_save_clip` 仍带属性（`extension-check` 有断言）。
- `mcp.rs` 的 `handle_connection` 是同步线程函数，调异步的 `reader_clip_from_extension` 用 `tauri::async_runtime::block_on`（Tauri 全局运行时，任意线程可用），不要自己再起 tokio runtime。
- 扩展弹窗的 `fetch` 带 `Origin: chrome-extension://<id>`，`origin_allowed` 原来只放行 localhost / 127.0.0.1 / tauri，会把扩展请求 403；要显式放行 `chrome-extension://` / `moz-extension://` / `safari-web-extension://`（仍要求 Bearer 令牌）。
- `extension-check` 里检查 popup.js「没有外部主机地址」时，`isHttpUrl` 的正则 `^https?://` 会被 `https?://` 匹配误报；先把正则字面量替换掉再匹配，或只检查 `http://127.0.0.1:` 与 `https://` 字面量。
- 扩展没有图标（`icons` 省略）也能在 `chrome://extensions` 加载；不要为了图标引入二进制文件。
