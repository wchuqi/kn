# KN

本地优先的 Markdown 知识库：Typora 级的所见即所得编辑、Obsidian 级的双链与标签，加上按记忆曲线安排的自动复习。文档始终是硬盘上的 `.md` 文件。规划见 [PLAN.md](PLAN.md)。

## 开发

```bash
pnpm install
pnpm tauri dev          # 起窗口，前端热更新，改代码立刻生效
```

`pnpm tauri dev` 是日常写代码用的：编辑器、界面、样式改完保存就热更新，不用重新打包。

### 分支与 PR 流程

主分支是 `main`，后续新开发的功能都从最新 `origin/main` 切**临时分支**（`feat/…`、`fix/…`、`ci/…`、`docs/…`），提交后向 `main` 提交 Pull Request，由 GitHub Actions 自动出 Windows AMD64 安装包；不要直接向 `main` 推功能提交。

```bash
git fetch origin
git switch -c feat/你的功能 origin/main    # 从最新 main 切临时分支
# …开发、本地验收、提交…
git push -u origin feat/你的功能
# 在 GitHub 上向 main 提交 PR；等 windows-amd64 绿灯后合并（配置了 Delete branch on merge，合并后远端临时分支自动删除）
git switch main
git pull --ff-only origin main
```

PR 描述使用 `.github/pull_request_template.md` 的清单（本地验证 + 自动出包验证）。`main` 分支在仓库设置里已开启合并后删除分支；**仓库已公开，`main` 已启用 GitHub 服务端分支保护**：必须通过 PR 合并（必需批准数为 0，自己可合并自己的 PR）、`windows-amd64` 状态检查必须通过且分支需与 `main` 同步、禁止强推与删除、管理员同样受约束、要求解决会话。作为本机补充，仓库把 `core.hooksPath` 指到 `.githooks`，其中的 `.githooks/pre-push` 会拒绝向 `main` 推送提交（推送删除分支、以及当次显式 `KN_ALLOW_PUSH_MAIN=1 git push …` 仍放行）；新克隆后执行一次 `git config core.hooksPath .githooks` 即可生效（脚本钩子只在本地拦误推，不替代 GitHub 服务端保护；`git push --no-verify` 可绕开本地钩子，但服务端保护仍会拦截直推）。动作权限已设为只读（`contents: read`），工作流不需要也不应存放任何密钥。

`memory/` 是代理（AI 协作方）自己的长期记忆库，用 KN 打开即可：入口是 `memory/index.md`，
里面分用户、项目、决策、踩坑、日志几类，用双链串起来。它不参与打包，只是工作区里的一份普通笔记库。

## 工作空间

打开过的库会记进「最近打开」：标题栏左侧的库菜单里能直接切，每次启动默认回到最近一次用的库；库被删掉或挪走会自动从列表里清掉并提示。

## 界面布局

写作默认收起左边的文件树、让文章目录常显示在正文左侧，右侧的记忆 / 反向链接 / 标签默认收起，正文占满窗口专心写。目录贴着正文一列排开（不盖住正文），列标题「大纲」与条目都是 14px、行高 28px、圆角 6px，子标题按层级缩进 12px；当前章节用强调色文字、8% 强调底色和左侧 2.5px 指示条标出，点任意一条就把光标移过去并滚到对应标题。点标题栏上的目录按钮可以收起 / 展开大纲，选择会被记住（`toggleOutline` / 命令面板里的同名命令）；窗口太窄（≤760px）时大纲改成浮层，不把正文挤成一条缝。文件树收起后**不再**从窗口左缘悬停浮出，只由标题栏左侧按钮或 `Ctrl+B` 开合；左下角的三个空间切换按钮独立于文件树，收起时仍常显在窗口左下角，点开空间图标选择器也不会被文件树挡住。鼠标蹭到窗口右边缘时，右侧面板仍会临时浮出来，移开就收回，浮出时正文宽度不变、不会跳；想让它一直开着，点标题栏上的右面板按钮或按 `Ctrl+\`，再按一次收起。展开时拖中间的分隔条能调文件树宽度，双击分隔条恢复默认。旧工作区文件没有 `layoutVersion` 时升级按新默认收起一次文件树（`v2` 起用户的展开 / 收起选择会随工作区记住）。

注意 `Ctrl+B` 在**正文里**是 Markdown 的加粗（编辑器自己认领这个键），此时它不会去开合文件树——想开合文件树，把焦点移出编辑区再按，或者直接用鼠标点标题栏上的按钮、走 `Ctrl+P` 命令面板里的「显示或隐藏侧栏」。

界面骨架按 ArcMD 对齐：窗口是半透明玻璃，主区与右侧栏是浮在玻璃上的 10px 圆角卡片（ArcMD 的侧栏也不是卡片，所以文件树只透出玻璃）（这就是**玻璃窗口模式**，默认开着；外观面板的「窗口」一节可以关掉，关掉就回到原来整块面板的样子）、标题栏细条（侧栏开关 / 后退 / 前进 / 主页 / 面包屑；没有标签页，也没有底部状态栏；侧栏展开时导航从主区卡片的左缘起，照 ArcMD 工具条在主区列顶，`internal/app/view.go:691-760`）、
侧栏顶部是空间头（带库名，照 ArcMD 的 sidebar.go 空间头）：悬停铺底，右侧露出 24×24 的「空间菜单」更多按钮（平时透明，悬停 / 聚焦 / 展开才显形）；点它或右键空间头弹出同一份空间菜单——外观…、编辑主题颜色…、附件目录（子菜单）、重命名空间…、新建笔记、新建文件夹、今日笔记、刷新、打开库…、新建库…、关闭库（ArcMD `sidebar.go:1674-1782` 的 spaceHeader 与 listMenu，菜单只接 KN 已有的能力）。「重命名空间…」把空间头换成 22 高、圆角 5 的行内输入（自动聚焦并全选当前显示名；Enter 或失焦提交、Esc 取消），名字按库路径存进设置文件的 `spaceNames`，只改显示名、不动文件夹；空间头、标题栏库名、窗口标题与首页问候语同时换名，清空提交就回落到文件夹名（ArcMD spaceEditMenu 的「重命名空间…」，`internal/app/sidebar.go:2752-2816`）。空间菜单的「在资源管理器中显示」对库根调用 Tauri opener 的 `revealItemInDir`（Windows 打开父目录并选中库文件夹；ArcMD `sidebar.go:2741-2743` 的 `revealDir` → `Shell.OpenPath` 是直接打开文件夹本身，这一处语义差异记在 PLAN §71）。树节点的右键菜单在「重命名」和「删除」之间也有「在资源管理器中显示」（`revealInExplorer(target.path)`），顶栏「更多」有「在资源管理器中显示文档」，命令面板里还有同名的「文件」命令——都走 `revealInExplorer(path)` → `revealItemInDir`（ArcMD `sidebar.go:2683-2685`、`moremenu.go:656`、`palette.go:834`，`app.go:2363-2373 revealInFinder`），失败会提示「无法在资源管理器中显示：…」；无目标区的右键菜单也有同一项（显示库根）。空间菜单的「最近删除…」打开 520 宽的「最近删除」对话框（ArcMD `internal/app/library.go:982-1160` libTrash）：标题下写「删除的文档和文件夹会在这里保留 30 天，可以放回原处。」；每条列文件名、原相对路径与删除时间（今天 / 昨天 HH:MM，更早 M 月 D 日 HH:MM），带「恢复」「彻底删除」两枚按钮；空态是「这里什么都没有」，底部「关闭」、右上 ×、Esc 或点遮罩都关。树节点右键「删除」的确认框改说「删除后可在「最近删除」里恢复（保留 30 天）。」，确认后不直接删文件，而是挪进库内 `.kn/trash/<id>/{meta.json,payload}`（保留 30 天；Rust `trash_delete` / `trash_list` / `trash_restore` / `trash_purge`，`src-tauri/src/lib.rs`）；「恢复」放回原处，同名已存在时按 ArcMD 的占位规则编成「笔记 2.md」「资料 2」；「彻底删除」先再弹一次确认（标题「彻底删除」、消息「确定彻底删除「笔记.md」吗？此操作无法撤销。」），确认后只删保留的副本。ArcMD 对话框里的搜索、按天分组和「从列表移除」没有搬，记在 PLAN §78。空间菜单的「清理未引用附件…」打开 520 宽的「清理未引用附件」对话框（ArcMD `internal/app/attachments_cleanup.go:386-402 openAttachmentCleanup`、`:510-600 attachmentCleanupView`）：先扫库内 `assets` 与 `*.assets` 目录下的普通文件，文件名没在任何 Markdown 正文里出现（或把空格写成 `%20` 的形式）就算未引用；提示写「共发现 N 个未引用附件，合计 X；清理后将移入「最近删除」，30 天内可恢复。」，每行是相对路径（如 `assets/未引用图.png`）、大小（`B` / 一位小数的 `KB` / 两位小数的 `MB`，ArcMD `formatAttachmentBytes` :404-413）与一枚 26×26 的「在文件夹中显示」按钮（走 `revealFile`）；默认全选，可逐项勾选或取消全选（半选时全选框是 indeterminate），计数行写「已选 N / M 项（X）」，底部右侧「取消」与 danger 的「移至废纸篓 (N)」（一项没选时禁用）；确认后逐项挪进「最近删除」（30 天内可恢复）；每移走一项，就把因此变空的附件目录（`assets`、`*.assets` 或自定义默认目录名，一层层往上追到不再是附件目录为止）收掉，深的先收、同深度名字长的先收（ArcMD `internal/app/attachments_cleanup.go:418-445 addCleanableAttachmentAncestors`、`:485-497`）；完成后提示「已清理 N 个未引用附件（释放 X），可在「最近删除」中恢复。」，部分失败补「另有 N 个失败。」，全部失败提示「清理未引用附件失败，请检查文件权限。」；Esc 或点遮罩关掉。空间里没有未引用附件时提示「空间「…」没有未引用的附件。」。引用只按「文件名是否在正文语料里出现」保守判断，ArcMD 的完整 Markdown 模型 / 撤销栈引用解析、外部空间、系统废纸篓没有搬（PLAN §89）。树节点右键在「重命名」与「在资源管理器中显示」之间还有「复制相对路径」「复制绝对路径」（ArcMD `internal/app/copypath.go:15-65` 的 relativeCopyPath / absoluteCopyPath、`:94-117` copyEntryPaths、`:119-131` copyPathMenuItems、`sidebar.go:2682`）：相对路径以库根为起点、用正斜杠（`子目录/嵌套.md`），绝对路径是节点的系统路径；写进剪贴板后提示「已复制相对路径」/「已复制绝对路径」，拿不到路径时提示「无法获取路径。」。收藏瓷砖右键弹出与树节点同一份菜单（ArcMD `favorites.go:293-312`）：重命名…、从收藏中移除、分隔线、复制相对路径、复制绝对路径、在资源管理器中显示；「重命名…」按 ArcMD `favorites.go:327-345` 的 renameUnder 在瓷砖下方 6 px 浮出 200 宽的行内输入（aria-label「收藏名称」），Enter 或失焦采纳、Esc 放弃，改名走 `renameNode`（同步改磁盘文件名、路径、收藏与索引）。多选（ArcMD `multiselect.go:1007`）与外部空间条目（`sidebar.go:2634`）没有搬，记在 PLAN §84。文件夹右键和树空区（根目录）右键还有「排序方式」子菜单（ArcMD `internal/app/sidebar.go:3062-3085` sortMenu / setSort、`treedrag.go:129-160` arrangeNodes）：就地展开三项单选——手动排序（默认）、按名称（目录在前，自然数序，「note 2」在「note 10」前）、按修改时间（新→旧，目录同样在前）。选中项按「库路径 → 目录小写路径」记进设置文件的 `treeSorts`，没记的目录用默认排序；再次选「手动排序」就删掉该目录的覆盖。手动排序在 KN 沿用 Rust `list_dir` 的默认树序（ArcMD 是拖动后的手排顺序，KN 没有拖动排序，记在 PLAN §77）。侧栏没有 ArcMD 没有的「首页」置顶卡和三颗工具按钮：首页走标题栏的主页按钮 / 面包屑，新建笔记、新建文件夹（按当前选中的目录就近新建）、刷新走空间菜单，树尾还有虚线「＋ 新建」。空间头下面是 ArcMD 的 divider（`.kn-space-divider`：18px 高槽，`::after` 的 1px 发丝线左右各缩 8，浅色 black α0.09 / 深色 white α0.12，`internal/app/sidebar.go:1482-1504`、`internal/app/theme.go:515-517`）；树尾有整列宽、居中的虚线「＋ 新建」（ArcMD `newDocRow`，`internal/app/sidebar.go:1509-1554`）、底部是空间坞（资料库按钮 + 当前库 + 打开另一个库）。空间坞照 ArcMD 的 `spaceBar`（`internal/app/sidebar.go:2821-3083`）：条高 36、圆角 10，列表高 34；左边是资料库按钮（`internal/app/library.go:1189-1260` 的 `libraryFootButton` / `libraryGlyph`：30×30、圆角 8，盒+云+点+三角的 28×28 图案，浅色 ink rgba(0,0,0,.26) / slot rgba(255,255,255,.7)，深色 ink rgba(255,255,255,.55) / slot rgba(0,0,0,.5)），点它展开标题栏的库菜单（打开库… / 新建库… / 最近打开…，与标题栏库按钮共用同一份菜单状态）；中间只放当前库的图标（`SpaceGlyph` 17px 用强调色、不铺底，点它改空间图标）；末尾加号 16px 打开另一个库。最近打开的库不再铺成一排圆点，改在标题栏库菜单的「最近打开」里。点一下当前库那颗 30×30 的图标，会在它上方 10px 弹出「选择空间图标」浮层（272×310、圆角 18、padding 10 10 8，ArcMD `internal/app/spaceicons.go:133-381`）：上面是「表情符号 / 图标集」两页——表情页有高 26 的搜索框（占位「搜索表情符号」，按英文名搜索）、6 列 32 格（emoji 字号 21，选中一格铺底）、底部 8 个分类（表情 / 自然 / 食物 / 活动 / 旅行 / 物品 / 符号 / 旗帜，点一下清空搜索并滚到该分类；每个分类按钮 28×26，画 ArcMD `internal/app/spaceicons.go:45-54` 的 Lucide 图案 face-slightly-smiling / sun / coffee / trophy / truck / gift / heart / flag，14px、stroke-width 2 照 `icons.go:10-12` 的 `lucide()`——其中 4 个新补进 `icons.tsx`，另 4 个沿用 KN 同名自绘），**1870 个 emoji**——ArcMD `internal/app/emojidata.go` 的全量目录（Unicode 17.0、到 emoji 15.0，8 类 529 / 157 / 128 / 85 / 218 / 261 / 223 / 269 条，按 Unicode 顺序、英文名照抄；旧的 148 个常用一份换成全量），多词搜索要每个词都出现（ArcMD `spaceicons.go:61-80` `searchEmoji`）。旧系统的 emoji 字体缺字时，较新的 emoji 会显示成方框（数据仍齐全，只依赖系统字体）。图标集页是 6 列 56 个 Lucide 图标（ArcMD `internal/app/spacesymbols.go` 的 `spaceSymbols` 顺序：star … tram-front，46 个新补进 `icons.tsx`、10 个沿用 KN 同名自绘，选中铺底）。选中的 emoji 或图标会即时换成空间头（14.5px）与空间坞（选中 17 / 未选 15）的图标，写进设置文件 `spaceIcons`（按库路径存）；右上角垃圾桶「移除图标」恢复显示名首字母，Esc / 点外面关闭。没设图标时照 ArcMD `spaceGlyph` 的第三档显示空间名首字母（`spaceicons.go:94-103`、`sidebar.go:1652-1665` monogram：跳过空白与标点，取第一个字符转大写；`geometry-vault` → `G`，空间头字号 14.5×0.85、空间坞 17×0.85，字重 650；空间重命名或清空自定义名后跟着变）；默认不再画 library 立方体。收藏的笔记会变成侧栏最上方的瓷砖（ArcMD 的 favorites 瓷砖）：47 px 高、13 圆角、图标 16 + 名称 10px，最多 4 列，宽度不够就按 `favoriteLayout` 收列（1 个铺满一行，5 个排 3+2）；在文件树里右键一篇笔记选「收藏到侧栏」，再选「取消收藏」撤掉，打开的瓷砖带 2px 内圈；收藏写在设置文件里，改名、移动会跟着走。主区的首页显示问候语、日期与统计（日期写作「M 月 D 日 · 星期X」；本周有更新就说「本周 N 篇更新 · X 字」，本周没有更新就说「共 N 篇文稿 · X 字」，有连续写作时再追加「· 连续 D 天」；字数照 ArcMD `countHomeWords`：汉字按字、字母数字按词，满 1 万写成「X.X 万字」；照 `internal/app/spacehome.go:888-980、3459-3487、3561-3563` 取值）；这行统计本身就是「写作足迹」开关（ArcMD `home-footprint-toggle`，`spacehome.go:894-956`）：22 高、圆角 6、padding 0 7、gap 4、12px/500，右侧 chevron 11.5 随开合翻转。点开后在页眉下方展开足迹热力卡（`spacehome.go:1487-1556、1694-1730、2509-2725`）：r20 卡、标题「足迹」+ 提示、右侧「近一年 N 次更新 · 最长连续 D 天」和 24×24 的收起钮（aria-label 收起足迹）；53 周 × 7 行 371 格（格 14.5、间距 3.5、圆角 3；月标签与周一/三/五刻度；今天一格加强调色圈；可用宽窄于 580 只显示最近 26 周）；底部读数「12 月 19 日（今天） · 修改 2 篇」，选中某天时给出最多 3 个当天文档药丸和「取消选中日期」按钮，右下是「少 ▫▫▫▫▫ 多」5 档图例。点一天选中（`is-selected`），再点或按「取消选中日期」清空，hover 时读数跟着格子走。热力档按空间首色的 HSB 着色（无色或低饱和、低浓度时退回 ArcMD `theme.go:2153-2192` 的无彩 greens，见 §86），选中某天后其余有更新的格朝第 0 档混 45%；选中日期后其它卡片跟着高亮没有搬。一个「搜索笔记…」胶囊、「记一笔」和最近编辑的卡片，下面是「文件夹近况」的目录卡（文件夹舌片、14 天活动柱、「+N 篇更新」的 chip，点开去那个目录最近改过的一篇；副行是「N 篇文稿 · X 字」，不再是「近 7 天 N 篇更新」）：标题栏的「首页」按钮回到首页，后退 / 前进在打开过的文件之间走（面包屑显示「库名 / 当前页」）；命令面板照 `internal/app/palette.go:878-1140` 做成**统一查询**：输入框占位「搜索文档、内容或执行命令」，没有模式标签、没有页脚键帽、行首没有图标；空查询时先列「最近」：最近展示过的文档（导航历史倒序、排除当前这篇、不含库外与不在索引里的路径，最多 4 篇；ArcMD `search.go:857-875 recentPlaces` / `palette.go:962-971`——之前是按修改时间取笔记），再列最近用过的命令（最多 5 个，hint 末尾带「 · 最近使用」）→ 其余命令 → 其余文档 → 其它库（kind「空间」，标题「切换到 库名」，hint 是该库的 emoji 图标），输入后按 ArcMD `internal/fuzzy/fuzzy.go:14-134` 的字面打分排序（`palette.go:878-948`）：先列模糊命中的文档（标题 → 相对路径，子序列按连击 / 串首 / 词首加分，标题整串命中 +5000，同分保持索引顺序，最多 20 篇）→ 模糊命中的命令（标题不中再看 keywords；最近用过的命中分 +12 `recentBonus`，按分数降序、同分保持原顺序）→ 模糊命中的其它库（标题打分）→ 全文命中；点某条空间行会关面板并调 `tryOpenVault` 切到那个库（ArcMD `palette.go:190-196` 的「空间」动作：只列非当前空间、标题「切换到 空间名」、hint 是空间图标；KN 取设置 `recent` 里除当前库之外的库、自定义空间名优先、查询时按 `fuzzyScore(q, space.title)` 打分排序）；从命令面板执行一条命令会把它记进设置文件的 `recentCommands`（按命令 id、去重、最新在前，照 ArcMD `palette.go:944-995` 的 `RecentCommands / recentBonus / rememberCommand`；空查询把最近命令置顶，有查询时命中分 +12 `recentBonus` 再加权排序）；每行左边是 64px 宽的 kind 字列（最近 / 文档 / 内容 / 命令 / 标签 / 空间，11px），右边是文档路径或快捷键提示，全文命中行下面带 12px 的正文摘录；输入以 `#` 开头按标签过滤（ArcMD `internal/app/links.go:226-256` tagResults）：`#测` 先列名字匹配的标签候选（kind「标签」，右侧「2 篇文档」），点选或回车补全成 `#测试`，接着列出该标签下的文档（kind 仍是「标签」，按名字命中列出的不再重复出「内容」行）；单独的 `#` 列出全部标签；输 `#几何` 时，若 `几何` 是一个已存在的标签，命令面板最上面多一条命令行「重命名或合并标签 #几何…」（ArcMD `internal/app/links.go:233-253` tagResults 的第一条命令、`:401` 标签芯片的右键「重命名或合并标签…」），点它或右键正文里的标签芯片，打开 380 宽的「重命名标签 #几何」对话框：标题带标签名，一行「N 篇文档使用这个标签；其下的标签（#几何/…）一起改名。代码中的不变。」，聚焦的输入框（placeholder「新的标签名」，可带 `#`）。输入非法时显示「标签只能包含文字、数字和 _ - /，且至少有一个文字。」并禁用「重命名」；输入一个已有的标签名则提示「已有标签 #x（N 篇），将合并为一个。」。合法性照 ArcMD `wiki.ValidTag`；确定后全库把 `#from` 与 `#from/…` 子标签改成 `#to` 与 `#to/…`：只改正文里 `#` 前是空白或 `( [ { 「 『 （ 【 《` 之一的标签（围栏代码块、行内代码、HTML 注释里的不变），frontmatter 的 `tags` / `tag` 行内数组与列表条目也一并改（本仓索引认它）；改过的文档逐篇重进索引并 refreshIndexData，当前打开的文档同步编辑器内容。改完 toast「已重命名 #x，共 N 篇文档」或合并时「已合并到 #x，共 N 篇文档」，没有文档使用 →「没有文档使用 #x。」。ArcMD 的撤销 toast 没有搬——改名直接落盘；模糊打分的拼音部分没有搬（`internal/fuzzy/fuzzy.go:77-95` 的 `HasHanzi` / `pinyin.ScoreToken`，104 KB 字表），查询只按字面匹配——声母缩写与全拼搜不到中文标题（PLAN §85）。选中块还是那个强调色 16%、圆角 7 的滑动胶囊。参照图在 `samples/reports/arcmd-*.png`，落差清单与四步计划在 `PLAN.md` §49。

尺寸照《ArcMD-调研与借鉴.md》§4.4 的实测数值来：侧栏行高 28、相邻行间距 2、首层左右内边距 10，圆角只用 5 / 6 / 8 / 10 / 12 这一族（「已修改」的小圆点是 3、文件夹卡的活动柱是 2、命令面板是 26、玻璃卡片是 10），空间头高 36、圆角 12（ArcMD `internal/app/sidebar.go:1674`）、空间头下的 divider 槽高 18（`internal/app/sidebar.go:1482-1504`）；界面上没有底部状态栏也没有标签页（ArcMD 的样子），当前文档的已修改状态是树行尾的一枚小圆点。`node scripts/geometry-accept.mjs` 会把这些数值、玻璃窗口的开关连同三个视图里的族外圆角一起量一遍，`PLAN.md` 第 39 节有完整映射表。

动效照 ArcMD 的取值：缓动 `cubic-bezier(0.16, 1, 0.3, 1)`（`internal/dbview/motion.go` 的 `dbEaseOut`），时长 90 / 110 / 120 / 150 / 180 / 200 / 220 ms（命令面板 120、弹窗 150、活动行 90），按钮与列表行按下时缩到 0.92，新骨架与首页的控件（虚线「＋ 新建」、空间坞圆点、首页卡片 / 搜索胶囊 / 「记一笔」）也一样（110 ms 的底色与边框过渡）；图标只认三档：主控 16（标题栏按钮、收藏瓷砖、空间坞加号）、行内 15（菜单项、搜索胶囊、库名）、小控 14（菜单与提示图标，空间头里的库图标照 ArcMD 用 14.5）；空间坞选中的库图标照 `spaceBarGlyph` 用 17；空状态是一句「还没有…」加次要色 12px。弹簧式回弹与浮层退场动画没有搬，原因写在 `PLAN.md` 第 47、48 节。

标题栏「更多」菜单底部的「页面缩放」行（ArcMD `internal/app/pagezoom.go:14-158`、`moremenu.go:367-463`、`prefs.go:24-27`）：放大镜 + 文字 + 28 高胶囊（缩小页面 / 当前百分比（点击重置为 100%）/ 放大页面），每次 ±10%，范围 50%–200%，到上下限对应按钮禁用、100% 时百分比钮禁用；非 100% 时百分比钮用强调色底（`is-modified`），点按钮菜单不关。缩放比例写到 `.kn-app` 的 `--kn-page-zoom`，只作用于正文 `.milkdown .ProseMirror` 的 CSS `zoom`（列宽容器 `.milkdown` 不缩放，900 / 1160 / none 三档列宽不变），并存进设置文件的 `settings.pageZoom`（50%–200%，四舍五入到整百分比）；命令面板也有「放大页面」「缩小页面」「重置页面缩放为 100%」。缩放时根节点带 `is-page-zoomed`，先收起 Crepe 的块手柄（floating-ui 的 flip 在 CSS zoom 下会把手柄翻到编辑区右侧之外、撑出横向滚动条；100% 时手柄照常）。非 100% 时编辑区右上角还浮着 `N%` 百分比胶囊（ArcMD `pagezoom.go:153-177` `pageZoomButton`：28 高 / padding 0 8 / 圆角 7 / 12px 500 / 强调色底，`aria-label` 页面缩放、tooltip「页面缩放：N%」，100% 时不渲染），点开 `pageZoomMenu`（`pagezoom.go:123-151`）：放大页面 / 缩小页面 / 重置为 100% / 五个预设 75% 100% 125% 150% 200%（当前档打勾，越界项禁用）；点空白或 Esc 收起。缩放也有键盘快捷键：`Ctrl+=` 放大页面、`Ctrl+-` 缩小页面、`Ctrl+0` 重置页面缩放（ArcMD `internal/app/keymap.go:35-42`、`:72-74`，归快捷键设置页的「界面」组，可改）。「更多」菜单里三个缩放按钮的 tooltip 按当前绑定显示（`缩小页面 (Ctrl+-)` 等，ArcMD `keymap.go:191-197` `withKey`），命令面板三条缩放命令的 hint 也显示当前键位；改绑后 tooltip 与快捷键一起跟着走。每篇文档还各记自己的缩放（ArcMD `internal/app/pagezoom.go:26-38` `pageZoomFor`、`:78-96` `setPageZoomFor`、`document.go:300` `baseZoom`）：在 A 篇调到 125% 后，新打开一篇还没单独改过缩放的文档时，它用打开那一刻的默认值 125%（baseZoom）；给它调到 150% 后切回 A 篇仍是 125%，再把这篇重置为 100% 也不影响 A 篇。docZoom 存进设置文件的 `settings.docZooms`（绝对路径 → 比例），`settings.pageZoom` 仍是默认值。

## 快捷键

常用键位（都能在设置页里改）：

| 动作 | 默认键位 |
| --- | --- |
| 保存当前笔记 | `Ctrl+S`（固定） |
| 新建笔记 / 关闭当前文档 | `Ctrl+N` / `Ctrl+W` |
| 快速切换 / 命令面板 / 全文搜索 | `Ctrl+O` / `Ctrl+P` / `Ctrl+Shift+F` |
| 在所有文档中查找和替换 | `Ctrl+Shift+R` |
| 侧栏 / 右侧面板 | `Ctrl+B` / `Ctrl+\` |
| 外观设置 / 记忆总览 / AI 面板 | `Ctrl+,` / `Ctrl+Shift+M` / `Ctrl+J` |
| Agent 面板 | `Ctrl+Shift+A`（可改） |
| 专注模式 / 打字机模式 | `F8` / `F9` |
| 放大页面 / 缩小页面 / 重置页面缩放 | `Ctrl+=` / `Ctrl+-` / `Ctrl+0` |
| 下一个文档 | `Ctrl+Tab`（加 `Shift` 反向） |
| 新建文件夹 / 今日笔记 / 从磁盘重新载入 | `Ctrl+Shift+N` / `Ctrl+Alt+T` / `Ctrl+R` |
| 后退 / 前进 / 切换全宽显示 | `Ctrl+[` / `Ctrl+]` / `Ctrl+Alt+P` |

按 `Ctrl+P` 搜「快捷键」打开设置页：列表可搜索，点一下键位再按新的组合就换上了；`Esc` 取消这次录制，`⌫` / `Delete` 清掉绑定；绑到别人占着的组合会把对方清掉并在底部提示；`Ctrl+C` / `Ctrl+V` / `Ctrl+Z` 这类系统键和裸字母不给绑；「保存当前笔记」是固定键位，不能改。改完立刻写进设置文件，重启后还在。

**在所有文档中查找和替换**：按 `Ctrl+Shift+R`（或命令面板搜「在所有文档中查找和替换」）打开对话框（ArcMD `internal/app/replace.go` 的 `replaceEverywhere` / `replaceFold`）。在「查找」框里输入要找的文字，大小写不敏感，至少要两个字符或一个汉字；每篇命中的文档列一行：标题、相对路径、命中片段（命中词用 `<mark>` 标出）和「N 处」，底下汇总「N 篇文档，共 M 处」；点某一行就关掉对话框、打开那篇笔记并选中命中词。在编辑器里先选中一段单行文字（不超过 80 个码点），打开时它会自动填进查找框。「替换为」留空就是删除；点「全部替换」逐篇改磁盘上的 Markdown（BOM 与换行照原样），重新索引，当前打开的笔记立刻换成新内容，toast 写「已在 N 篇文档中替换 M 处」并带一个「撤销」：撤销只把磁盘上仍等于替换结果的文档写回原文，替换后又被改过的跳过并提示（ArcMD `replace.go:231-263`）；读盘或写入失败的篇数写成「，N 篇失败」。ArcMD 的「范围：当前空间 / 所有空间」切换、只读文档的单独跳过提示没有搬，记在 PLAN §97。

**重命名或合并标签…**：命令面板里输入 `#标签`（已存在的标签名）时首行出「重命名或合并标签 #标签…」这条命令；右侧栏的标签芯片右键也有「重命名或合并标签…」（ArcMD `internal/app/tags.go:28-187` 的 `openTagRename` / `renameTag`）。对话框标题是「重命名标签 #原名」，下面写几篇文档用它、「其下的标签（#原名/…）一起改名。代码中的不变。」；输入新名字按 `Enter`（或点「重命名」）后，全库把 `#原名` 和 `#原名/…` 子标签改成 `#新名` 与 `#新名/…`：frontmatter 的 tags 与正文里的标签都改，围栏代码块与行内代码里的不动，保留每篇原来的 BOM 与 CRLF。新名字已经是别的标签时提示「已有标签 #新名（N 篇），将合并为一个。」并直接合并；名字只含文字、数字和 `_ - /` 且至少有一个文字且不以 `-` / `/` 结尾，否则显示警告并禁用按钮。改完的提示条上带「撤销」：点它把这次改过的文档写回原文；替换或改名后又被修改的文档不撤销，提示「N 篇文档在替换后又被修改，没有撤销。」（ArcMD `tags.go:166` 的 `offerUndo` → `replace.go:231` 的 `undoReplace`，带动作的提示条停 6 秒，`undo.go:15` 的 `undoTimeout`）。只读文档跳过数提示、PDF/白板/数据库文档、改名后对搜索命中的刷新没搬，记在 PLAN §94 与 §98。

## 字体

界面和编辑区的正文用**系统自带的中文字体**（`Segoe UI Variable Text` → `Microsoft YaHei UI` → `Microsoft YaHei`），中文的字距按系统调好的来；代码、路径、版本号这类要等宽的地方用 **Maple Mono NF CN**（带中文和 Nerd Font 图标）。

两个字体都收在 `src/App.css` 的 `:root` 里：`--kn-font-ui` 管界面和正文，`--kn-font-mono` 管等宽。想整体换成别的，改这两个变量即可，其余样式全都引用它们。

> 早期版本界面正文也用 Maple Mono。等宽字体的设计目标是「每个字符占一样宽」，落到中文上就是每个汉字左右各留一段空隙，看起来像字与字之间加了空格——所以正文换回了比例字体。

Maple Mono 是 SIL Open Font License 1.1，四款字重（Regular / SemiBold / Bold / 斜体）以 WOFF2 打包在 `public/fonts/` 里随安装包分发，换台电脑不用另装字体；许可证在 `public/fonts/OFL.txt`，源文件来自 [maple-font v7.9](https://github.com/subframe7536/maple-font)。首屏只预加载 Regular，其余字重按需拉取。

全局是 `font-synthesis: none`，不存在的合成字重不会伪造——`***加粗斜体***` 这种 700 斜体组合会回退成 700 正体。

打包注意：四款字重共约 26MB，安装包因此从 4.6MB 涨到约 31MB；改字体文件后记得重新 `pnpm package`，只 `pnpm build` 只影响开发时的 `dist/`。

## 空间主题

默认空间主题是 ArcMD 的「天光」（`#6CBAD9`）：洗色沿 ArcMD 的太阳周期在一天里的 10 个阶段（破晓 → 清晨 → 上午 → 正午 → 午后 → 黄昏 → 日落 → 暮色 → 蓝调 → 夜）之间流转，20:05–05:12 换深色纸，界面明暗也跟着太阳走（和 ArcMD 的 Sun Paper Dark 一致）。标题栏「更多」→「外观」里有 12 个预设空间色，也可以自己配 1–3 色——空间主题段里的「自定义」一行：每个颜色一个取色器（aria-label「空间颜色 1..3」）与「增加颜色」/「减少颜色」两枚按钮（ArcMD `internal/app/spaceeditor.go:61-79、376-387` 的 placeKnob / addKey 与 ± 规则：第二色绕色轮 +40°、第三色 −40°、HSB 明度 0.95，`internal/space/theme.go:385-400` 的 `WheelSpread` / `WheelOffset` / `WheelColor`）；改色或按「减少颜色」都会关掉太阳周期，开着太阳周期时「增加颜色」只负责关掉它，满三色时它禁用、只剩一色时「减少颜色」禁用；空间菜单的「编辑主题颜色…」直接打开这张外观对话框（ArcMD `sidebar.go:2759` 的菜单项 → `dialogs.go:78 editSpace` 是浮在侧栏空间名旁的主题画板卡片 `spaceeditor.go:99`，KN 没有侧栏旁的浮卡与色轮 pad，登记在 PLAN §90）；「浓度」决定底色里掺多少（0 = 不掺，100 = 整窗就是这个颜色），「颗粒」是压在洗色上的噪声，按 ArcMD 的规矩分**压暗、提亮两层**（浅色靠压暗层、深色靠提亮层、中间调两层一起上，强度按 √ 分摊所以不随明暗漂移），提亮层错开半格；勾上「时间梯度」就按太阳周期走（选具体色板预设会自动关掉它，选回「天光」再打开）。选「无」就完全回到原来的云母外观，一个像素都不差。悬停、选中、玻璃这些材质也一样按 ArcMD 的连续阶梯算：浅色到深色的两端值是 hover 0.045→0.07、玻璃 0.74→0.13、玻璃悬停 0.90→0.20，空间主题的中间调不再是硬切；浮层也跟着走：命令面板是毛玻璃（`--kn-raised` 掺 72%、`backdrop-filter: blur(20px) saturate(1.6)`、顶上一道柔和高光），遮罩用 `--kn-scrim`（浅 0.28 → 深 0.56），活动行是强调色 16% 的淡蓝（浅色 ≈ `#dde9f8`，就是文档里 `#E4EDFA` 那一档）、圆角 7、底色切换 90ms ease-out。

打开洗染后，标题栏 / 侧栏变成半透明让洗色透上来，正文变成一张浮在洗色上的圆角纸卡片，侧栏的虚线新建用玻璃片。骨架上的文字色不是写死的：洗色浓的时候按骨架的实测对比度重算（正文 ≥ 7:1、次要文字 ≥ 4.5:1），并且洗色会被限制在「主题这一侧」——亮色主题下洗不出深色，深色主题下洗不出浅色。太阳周期走到日落 / 黄昏 / 蓝调这些暗阶段时，**界面骨架立刻换成深玻璃浅墨**（ArcMD 的 `look.Dark`），正文纸要到 20:05 才换深色（`SunPaperDark`）；侧栏的空间头 / 置顶卡 / 虚线新建 / 空间坞和右侧滚动条也跟着洗色的墨色走。空间主题下的首页是透出天空的 **Space Desk 玻璃桌面**（ArcMD `theme.go` 的 `spaceDeskColors`）：深色阶段整张桌面换深玻璃调色板，文件夹近况卡换成深色四档色板。

空间菜单的「附件目录」子菜单（ArcMD `internal/app/sidebar.go:2764-2798` 与 `internal/app/attachmentdir.go:93-136 resolveDocAssetDest`）给当前库选图片落盘的位置，三选一：文档旁的 `assets/`（默认）、文档旁的 `assets/文档名/`、文档同名的 `文档名.assets/`。就地展开的三项带 ✓ 勾当前档（`role="menuitemradio"`，aria-checked），选了就把这个库的模式记进设置文件的 `attachmentDirs`（默认档删掉覆盖）并提示「附件目录已设为「…」。」；粘贴的图片按档写进对应目录，Markdown 里写的是相对路径，按 ArcMD `attachmentdir.go:308-322` 的 imagePathEscaper 把 `%`、空格、`#`、`?`、`<`、`>` 转成百分号编码（`带 空格` → `带%20空格`），读图时 `decodeImagePath` 解回来。附件目录子菜单的最后一项是「自定义默认目录名…」（ArcMD `internal/app/attachmentdir.go:458-522 openAssetsDirNameModal`）：点开 380 宽对话框改这个库在文档旁用的默认目录名，按库存进设置文件的 `attachmentNames`（留空或 `assets` 就是默认档；`cleanAssetsDirName` 只管名字不碰目录，点「恢复默认」删掉这个库的覆盖并提示「默认附件目录名已设为「assets」。」）；校验不过时显示红字并禁用「确定」——不能为空、`.`、`..`、点开头、`node_modules`，不能含 `/ \ : * ? " < > |`，也不能以 `.assets` 结尾。改了名字之后三档标签跟着变成「文档旁的 图片（默认）」/「文档旁的 图片/文档名」/「文档同名的 .assets」，新粘贴的图片落到新名字的目录；已经存在的旧目录不迁移（提示里写明「现有目录中的附件不会自动迁移。」）。自定义文件夹、按文档名建子目录、空间级附件目录没有搬，记在 PLAN §92。

空间菜单的「更换文件夹…」（ArcMD `internal/app/spacefolder.go:343-432` 的 `relocateSpaceFolder` / `applySpaceFolderRelocation`）点开系统目录对话框（标题「选择新的空间文件夹」），选一个文件夹就把当前库的根换过去；这个库的身份跟着搬——空间名、图标、树排序（`treeSorts` 的库键与目录键都换根）、附件目录模式与默认目录名、每篇文档的页面缩放、收藏，以及「最近打开」里的那条路径，全部改记到新根，然后提示「已将「…」的文件夹更改为 …。」。选的是同一条路径就当刷新（提示「已刷新空间「…」。」）；路径不存在提示「无法打开文件夹：…」；选到的是一个文件提示「所选路径不是文件夹：…」；当前文档有外部修改冲突时先提示解决冲突、不动设置。ArcMD 对多空间的「该文件夹已作为空间「…」打开」校验在 KN 不适用（同一时间只开一个库），标签页和展开目录也不跟着搬——新文件夹读它自己的 `.kn/workspace.json`（这些差异记在 PLAN §93）。

推导全在 `src/lib/spaceTheme.ts` 的纯函数里（`deriveSpace` / `spaceCssVars` / `applySpaceTheme`），样式在 `src/styles/space.css`；变量表同时写进 localStorage，`index.html` 的首帧脚本先贴一遍，启动不会先素后色。

首页的写作足迹热力档也按空间首色的 HSB 着色（ArcMD `theme.go:2153-2192` 的 `spaceDeskHeatPalette`）：首色饱和度 ≥ 0.12 且浓度 ≥ 0.08 时，`spaceCssVars` 用首色的 H/S 生成 5 档 `--kn-heat-0..4`（浅色从 `#ebedf0` 掺 28% 淡色调、深色从 `#2a2d36` 掺 24%；天光蓝的浅色最高档 `#1a5b75`、深色最高档 `#55b9e0`）和边框 `--kn-heat-border`（浅色用空间墨色 11%），否则退回无彩 greens（浅 `#ebedf0…#216e39`、深 `#2a2e37…#39d353`）；选中某一天后，其它有更新的格朝第 0 档混 45%（`spacehome.go:2646-2648`）。

想核一遍数字、换一套预设或留档截图：

```bash
node scripts/space-check.mjs                          # 纯函数自检：对比度、浓度、太阳周期、变量表
node scripts/space-shots.mjs                          # 真实窗口截图 → samples/reports/space-*.png
KN_SPACE_SHOTS=forest,dusk node scripts/space-shots.mjs
```

## 大文档

五万字符以上的笔记，保存走「增量规范序列化」：只重算改动过的那一两块再拼起来，百万字文档一次保存 2 ms 上下，不再像以前那样每次自动保存卡三秒。代价是整篇会按规范排版整理一遍——第一次保存这类大文档时，原文件里的手工排版（多余空行、收尾换行之类）会被统一成标准写法。五万字符以下的笔记仍走原来的字节保真路径，一个空格都不动。

想自己量一下（先 `node scripts/gen-large-doc.mjs` 生成样本，再起 `pnpm dev`；探针会在真实的 Tauri 窗口里跑，报告写到 `samples/reports/`）：

```bash
node scripts/perf-large.mjs                                                 # 全部样本：打开、打字、滚动、序列化
KN_PERF_PROFILE=serialize KN_PERF_ONLY=100万 node scripts/perf-large.mjs   # 只看序列化耗时
KN_PERF_PROFILE=check node scripts/perf-large.mjs                           # 校验「增量结果 == 整篇结果」
```

## 关系图谱

标题栏「更多 → 关系图谱…」或命令面板中的「关系图谱」均可打开当前库的全局双链图谱。搜索支持笔记标题、文件夹、路径和正文；点击节点聚焦直接关联，双击或使用「打开笔记」按钮跳转。滚动鼠标滚轮缩放、拖动空白平移；`Esc` 清除搜索和焦点，再按一次关闭图谱。节点获焦时，按住 `Ctrl` / `⌘` 并敲 `Enter` 打开当前笔记。

节点颜色对应记忆模块的复习保持率：绿色至少 90%，黄色为 70%–89%，红色低于 70%；未参与复习的笔记显示主题强调色。大库最多显示 600 个节点和 3,000 条关系，优先布局搜索命中、连接密集及其相邻笔记；全库统计始终不受限制影响。

## Mermaid 图表

正文里写 ```` ```mermaid ````（或 ```` ```mmd ````）代码块，默认直接显示成图：流程图、时序图、状态图、类图、ER 图、甘特图这些 Mermaid 支持的图种都行。鼠标移到代码块上，点右上角按钮可以切回源码改，再点一次又变回图。图的配色跟着明暗主题走，宽度按栏宽自适应，超过 70vh 时在块内滚动，不会把整篇笔记顶下去。

渲染引擎 `mermaid` 是按需加载的（`src/editor/mermaid.ts` 里动态 `import()`）：笔记里没有 mermaid 代码块就不会去拉那几个大 chunk，不影响启动。语法写错时块里先用一句中文说明，再给前几行有用的报错（第几行、错在哪），不会把 Mermaid 那一长串文法全糊上来；空的代码块保持原样。

## 笔记模板与导出

## 引用卡片与排版

正文里引用一行 `[!NOTE]`（另四种是 `[!TIP]`、`[!IMPORTANT]`、`[!WARNING]`、`[!CAUTION]`）就渲染成带中文小标题的彩色卡片：

```markdown
> [!NOTE]
> 说明的标题
> 这是说明的内容。
```

表记是 GitHub / Arc 那一套写法，源码里就是普通引用块加一行 `[!NOTE]`——别的编辑器打开、导出、`git diff` 都还是普通引用，不会变成私有语法。光标停在卡片里时表记原样显示（可以逐字改），移出卡片就收起来，卡片本身用小标题说明类型。代码块左侧显示行号，表格带圆角、表头加重与斑马纹，列表符号跟随强调色（`src/App.css` 里都是渲染层样式，不进 Saved 文件）。

正文排版也能调：设置 → 外观 →「正文排版」里有字号、行距、正文字重、标题字重四根滑杆，三档预设（紧凑 14/1.55、标准 15/1.75、宽松 17/1.95），表格单元格的左 / 中 / 右对齐、表头字重，以及五档纸色（不染色 / 暖白 / 米黄 / 豆绿 / 青灰，明暗各一套底色，正文与底色的对比度都在 7:1 以上）和「恢复默认」。默认正文是 **15px / 1.75（26.25px）/ 400**，比旧默认的 16px 小一号，搭配默认收起文件树、左侧常显大纲把注意力留给正文；旧设置里没动过的 16px / 1.75 默认值升级到 15px，用户显式改过的字号 / 行距 / 字重原样保留，「恢复默认」回到 15px / 1.75。标题默认**不加粗**（跟编辑器原样一致，层级靠字号拉开），想要更粗可以拉到 600 / 700；字号指的是正文字号，标题按 em 倍数跟着一起缩放。这些值存在应用设置里，跟单个库无关，重开应用还在；markdown 里写了 `:---:` 的列仍按列自己的对齐，不会被这里的设置覆盖。

- 每日笔记保存在库内 `Daily/YYYY-MM-DD.md`；新建模板笔记时读取 `Templates/` 中的 Markdown 文件，支持 `{{title}}` 与 `{{date}}` 占位符。
- AI 面板顶部的「只给选中 / 整篇」决定模型看多少内容，不选中也能直接写提示词；「＋ 模板」把自定义提示词存进 `Templates/AI/` 复用。
- 导出 HTML 会复制当前排版后的内容，图片内嵌到 HTML 中；打印 / 导出 PDF 会打开打印预览，可从系统打印对话框选择「另存为 PDF」。
- 复习提醒在 KN 运行时检查并发送，退出应用期间不会触发；记忆数据每日自动备份，最多保留 10 份。

## 输入触发

正文里敲这四个触发符会弹出候选浮层，`↑` `↓` 选、回车或 Tab 接受、Esc 关掉：

- `[[` —— 全库笔记补全（按标题匹配，最多 8 条；没有匹配项时回车会直接建一个指向该名字的链接）。
- `:` —— 表情。敲 `:sm` 选 😄，`:笑` 用中文名也能搜；**插进文档的是表情本身，不是 `:smile:` 短码**，所以别的编辑器、导出、搜索都照常能读。
- `@` —— 日期。敲 `@` 列今天 / 明天 / 后天 / 昨天 / 前两天 / 下周一到下周日，也能直接写 `2026-01-02`、`1月2日`、`12-25`、`1225`；插进文档的是 `2026-12-19` 这样的普通文字，跟 `Daily/YYYY-MM-DD.md` 的命名对得上。
- `/` —— 块插入菜单（标题、列表、表格、代码块等，由编辑器本身提供）。

浮层只在「触发符前面不是字母或数字」时弹，所以 `12:30`、`https://x`、`a@b.com` 这些正常写法不会打扰你；全角冒号 `：`（中文标点）也不触发。

## AI 密钥安全

AI 密钥保存在 Windows 凭据库，应用设置仅保存每类模型的接口地址与模型名，写作和生图各存一套。旧版本的明文密钥和扁平配置会在启动时尝试迁移；若无法访问凭据库，设置保存会明确报错，不会把密钥退回明文保存。

## 打安装包

**最快的方式：双击根目录的 `build-setup.bat`。** 它会检查 node / pnpm / cargo、必要时装依赖、如果 KN 正开着会先问一句再关掉、然后编译并打出安装包（含 `pnpm package` 的 `tauri build` 与 NSIS 完整性校验），结束后自动在资源管理器里选中新的 setup.exe，同时核对 `AGENTS.md` 的作业须知，然后自动关闭窗口，不会停在那里。它**不再自动跑冒烟测试**；需要时单独执行 `node scripts/smoke-release.mjs` 或 `pnpm smoke`（真的开打包后的包，走一遍开库、新建与编辑、侧栏收藏、空间菜单、命令面板、外观、快捷键、空间图标、排序方式、最近删除、清理未引用附件、页面缩放、落盘，共 69 项）。想看打包输出就用 `build-setup.bat hold`（或先 `set KN_PAUSE=1`）；失败的提示页会停留 20 秒再自动关闭。

```bash
build-setup.bat            # 只打包，完事关窗（双击就是这条）
build-setup.bat hold       # 同上，最后停在窗口里
pnpm smoke                 # 单独跑发布包冒烟（node scripts/smoke-release.mjs）
```

也可以用环境变量：`KN_PAUSE=1` 结束时停留（`0` 强制不停留）、`KN_NO_OPEN=1` 不在资源管理器里选中安装包。`nosmoke` 参数与 `KN_SMOKE` 环境变量已随冒烟一起移除。

命令行等价：

```bash
pnpm package            # = tauri build + NSIS 完整性校验
```

产物：`src-tauri/target/release/bundle/nsis/KN_0.1.0_x64-setup.exe`

### GitHub Actions 自动出包（Windows AMD64）

工作流 `.github/workflows/windows-setup.yml` 的 job `windows-amd64` 在 `windows-latest`（x64）上运行，触发条件：

- 向 `main` 提 Pull Request（`pull_request`，PR 页面能看到检查）；
- 推送到 `main`（`push`，合并后验证主干）；
- 手动 `workflow_dispatch`。

步骤：检出 → `pnpm/action-setup@v6.1.1`（pnpm 12.8.1）→ `actions/setup-node@v7.2.0`（Node 22）→ `dtolnay/rust-toolchain@v1`（Rust 1.96.1 MSVC）→ `Swatinem/rust-cache@v2.9.3`（Cargo 缓存）→ `pnpm install --frozen-lockfile` → `pnpm package`（`tauri build` 出 NSIS + `scripts/verify-setup.mjs` 校验 CRC）→ 复制到 `src-tauri/target/ci-artifact/windows-amd64/`、生成 `SHA256SUMS.txt`、写运行摘要 → `actions/upload-artifact@v7.0.2` 上传 Artifact `kn-windows-amd64-setup`（保留 30 天，找不到安装包直接失败）。所有 action 固定在上面的版本标签，构建 job 权限只有 `contents: read`（发布 job 的权限见下），没有使用任何 secrets；`CARGO_BUILD_JOBS=2`、`CARGO_INCREMENTAL=0` 沿用本机踩坑后的编译参数。

**GitHub Release 自动发布**：第二个 job `publish-release`（`needs: windows-amd64`，仅在 `main` 的 `push` 或 `workflow_dispatch` 且 `refs/heads/main` 时运行，PR 不触发）下载本次运行的 `kn-windows-amd64-setup`，重新校验 `SHA256SUMS.txt` 与 `scripts/verify-setup.mjs` 的 NSIS CRC 后，用 `softprops/action-gh-release@v3.1.1` 创建或更新 tag `v<package.json version>`（当前 `v0.1.0`，名称为 `KN v<版本>`）的 Release，附件为 `KN_<版本>_x64-setup.exe` 与 `SHA256SUMS.txt`，标为最新版并自动生成变更说明（GitHub Releases 页面即可见）；同名版本重复合并会覆盖同名附件。工作流默认权限仍为只读，只有 `publish-release` 声明 `contents: write` 与 `actions: read`，使用 `GITHUB_TOKEN`，不使用 secrets、不写本地路径。

下载与校验：在 Actions 页面打开对应运行 → Artifacts → 下载 `kn-windows-amd64-setup`，内含 `KN_<版本>_x64-setup.exe` 与 `SHA256SUMS.txt`；也可以直接在 GitHub Releases 页面下载 `v<版本>` 的安装包与 `SHA256SUMS.txt`（合并到 `main` 后自动发布；仓库已公开，无需登录即可下载）。解压后在 PowerShell 里 `Get-FileHash .\KN_0.1.0_x64-setup.exe -Algorithm SHA256` 与 `SHA256SUMS.txt` 对照，再双击安装（安装包仍未签名，SmartScreen 提示同本机版）。CI 只做构建与完整性校验，不代替真机安装冒烟。

2026-12-27 首次实跑（PR #1 / PR #2 与两次合并后的 `main` push）：首次 PR 无 Cargo 缓存约 15.5 分钟，命中缓存后约 5 分钟，合并到 `main` 后的 push 运行均成功（无缓存约 12.5 分钟、缓存约 5 分钟）。下载的 `KN_0.1.0_x64-setup.exe` 与 `SHA256SUMS.txt` 一致，`scripts/verify-setup.mjs` 校验通过。实测记录（运行号、产物大小、SHA256、CRC）见 `PLAN.md` §116。

2026-12-27 GitHub Release 实跑（PLAN §117）：PR #4 合并为 `main` 的 `86042ef` 后，main 运行 [52133049841](https://github.com/wchuqi/kn/actions/runs/52133049841) 的 `publish-release` job 成功，GitHub Releases 出现 [KN v0.1.0](https://github.com/wchuqi/kn/releases/tag/v0.1.0)（id `499725852`、latest），附件 `KN_0.1.0_x64-setup.exe`（33,673,489 字节，SHA256 `e46b9c239869b379788ca97e059a0019b811d26277553b9d5e4156330cd0c475`）与 `SHA256SUMS.txt`；从资产 API 下载后本机 `Get-FileHash` 与 `SHA256SUMS.txt` 一致，`scripts/verify-setup.mjs` 校验通过（CRC `0xc4b7ed4d`）。PR #4 的运行 [52132299005](https://github.com/wchuqi/kn/actions/runs/52132299005) 只跑 `windows-amd64`（success），`publish-release` 为 skipped，确认 PR 阶段不发布 Release。

`.github/pull_request_template.md` 的「自动出包验证」要求 PR 作者确认 `windows-amd64` 绿灯、下载并核对校验值；`node scripts/ci-check.mjs` 检查工作流、PR 模板、工具链版本、产物名与文档是否仍一致。

- 首次构建要编译全部 Rust 依赖，约 2–3 分钟；之后只改前端或 `src/` 时约 10–15 秒（依赖都在缓存里，只重编 `kn` 这一个 crate 并重新打 NSIS）。
- 只改前端时，`pnpm build` 本身只要 1–2 秒；慢的是把 `dist` 嵌进二进制再链接，外加 NSIS 压缩。
- 每次打包结束都会校验 setup.exe 的 NSIS CRC；如果安装包被截断、并发打包或杀毒软件改动，命令会直接报错，不会留下看似正常但双击提示 `NSIS Error` 的坏包。
- 不要同时开两个 `build-setup.bat` / `pnpm package`：两个进程会写同一个 setup.exe，可能把头和压缩数据写串，出现 CRC 对不上的坏包。
- 安装包是**未签名**的，首次运行会有 SmartScreen 提示（「更多信息 → 仍要运行」）；发布阶段再考虑代码签名。
- Rust 走 MSVC 工具链，机器上需要有 Visual Studio 的「使用 C++ 的桌面开发」工作负载（提供 `link.exe`），否则 `cargo` 会报 `linker` 相关错误。只装「生成工具」本体没勾这个工作负载是一样会失败的——`build-setup.bat` 会提前检测并给出提示。补装：
  ```bat
  "%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vs_installer.exe" modify --installPath "%ProgramFiles(x86)%\Microsoft Visual Studio\2022\BuildTools" --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended
  ```
  （需要管理员权限；或者打开 Visual Studio Installer → 修改「生成工具」→ 勾「使用 C++ 的桌面开发」。）
- 升级：直接再跑一次 setup.exe 即可覆盖安装，Windows 的「应用和功能」里版本号来自 `src-tauri/tauri.conf.json` 的 `version`（同步改 `package.json` 和 `src-tauri/Cargo.toml`）。

想要更小的发布包（体积优先、不在乎构建时间），把 `src-tauri/Cargo.toml` 里的 `[profile.release]` 临时改成：

```toml
incremental = false
codegen-units = 1
lto = "thin"
opt-level = 3
```

## AI 写作

在正文里敲 `/ai` 再按空格或回车，或者 `/` 菜单里选「AI 写作」，就会在编辑区右侧展开 AI 面板。右下角的「AI」按钮、`Ctrl+J` 和 `Ctrl+Shift+J` 也一直可用。面板是右侧一整列多轮对话：顶部是**上下文范围**，四种用法都从这一行切换；中间的对话按「问—答」往下排；底部输入框按 `Enter` 发送、`Shift+Enter` 换行，`Esc` 收起。

| 场景 | 怎么用 | 模型看到什么 |
| --- | --- | --- |
| 选中文字当上下文 | **选中一段文字后，选区上方会浮出「AI」按钮**，点它直接打开面板，范围默认「只给选中」——「改写 / 要点 / 润色 / 扩写」点一下直接生成，再点「替换选中」。想拿选中那段作参考写新内容，就在输入框里写要求、点「插入到光标处」 | `<选中的内容>` + 光标前的一段 |
| 整篇文章当上下文 | 面板里点「整篇」，或直接按 `Ctrl+Shift+J`（选中状态下按是「改写整篇」）。选中那段会用 `[[[ ]]]` 标出来，「改写 / 要点」就只作用在标记的那段上，不再处理整篇 | `<笔记标题>` + `<整篇笔记>`（超长时保留标记附近、头尾兼顾；请求超预算由 Rust 侧按估算裁剪后再发） |
| 不选中、直接写提示词 | 光标放在要写的地方，`Ctrl+J` 或右下角「AI」打开面板，写一句话就行 | 没选中的纯提示词只带光标前面的内容（“接着往下写”靠它），不带整篇 |
| 选中里改一处、整篇里写一段 | 选中几个字 + 输入「把这句话改成反问句」+ 范围「只给选中」+「插入到光标处」——选区只是参考，不会被替换 | `<选中的内容>` + 光标位置，输出插在光标处 |

生成时在对话里流式预览，再决定「替换选中 / 插入到光标处」；插入不会关掉面板，可以接着问下一轮。默认开着**多轮对话**：后面的提问会带上前面几轮的问与答（最多记 10 轮），正文和选区只在第一轮发一次；关掉开关就退回单轮，每次只发 system + 这一问。

对话按笔记分开存在本地：关掉面板、切到别的笔记、重启应用之后再打开，还能接着看、接着问；「清空对话」会把这一局和存下来的那份一起删掉。输入框里敲 `@` 会弹出笔记列表，选中后写成 `@[[标题]]`；发送时被引用的笔记正文会作为 `<引用笔记>` 一起交给模型（最多 4 篇，总字数有上限），方便让 AI 参考别处的资料。默认还开着**「全库检索」**：发送前先把这一问当查询词，在库里的全文索引里找相关笔记，命中的片段自动一起交给模型（最多 4 篇），回答下方会列出检索到的笔记；不想让它自己翻，就把这个勾去掉。「配图」会调用图片模型，图片存进笔记同级的 `assets/` 并插入。面板里的「＋ 模板」能把常用提示词保存到当前库的 `Templates/AI/`，点模板可加载提示词再生成。

生成中「发送」会变成**「停止」**：点一下立刻收手，已经写出来的半截回复留在面板上（可以继续编辑、插入，但不进多轮历史）；「配图」请求同样能停。

回答里会带出处（`[《标题》]`）：对得上这次交给模型的笔记时显示成可点的小标签，点一下直接跳到那篇笔记；对不上的标成灰色「未核实」，提醒你多看一眼。每条回答下面还有「存为笔记」和「追加到本篇」——前者把这段（连同出处链接）存成当前笔记同目录的新笔记，开头注明由 AI 生成；后者接到当前笔记末尾。

面板底部的**「整理笔记」**把整篇笔记交给模型，让它给出摘要、待办和标签。结果先出现在面板的卡片里，逐项可以改、可以取消勾选，点「写回 frontmatter」才落盘：摘要写进 `summary`，待办并进 `todo`，标签并进 `tags`；笔记里已经有的待办和标签会标成「已有」，不会重复写，frontmatter 里的其他字段原样保留。整理途中换了笔记，这次结果就作废。

模型配置在 **更多菜单 → AI 设置…**，分两类：**写作模型**（对话、续写用）和**生图模型**（配图用），各自填接口地址（OpenAI 兼容）、密钥和模型名——写作和生图可以指向完全不同的服务。点「测试写作连接」确认能用；不想手打模型 id 就点各自那一栏的「拉取模型」，服务自己列的模型会进输入框的下拉列表。生图模型的模型名留空就是不配图。接口地址直接贴完整的 `/chat/completions` 也行，拉列表时会自己找到 `/models`。预设里有 OpenAI、DeepSeek、通义千问、智谱、Moonshot、本地 Ollama 和自定义（点预设会填写作模型；预设带生图模型时才动生图那一栏）。

- 任何 OpenAI 兼容接口都行；Anthropic / Gemini 的原生协议暂不支持。
- 密钥保存在 Windows 凭据库；应用设置文件仅保存两类模型各自的地址和模型名，不随库同步。
- 请求由 Rust 侧发出（`src-tauri/src/ai.rs`），WebView 里不会因为 CORS 失败。

## Agent（DeepSeek Harness ACP）

除了上面这套自带的写作对话，KN 右侧还有一列 **Agent 面板**（快捷键 `Ctrl+Shift+A`，标题栏「更多」→「Agent 对话」，命令面板搜「Agent」也能开）。它不自己实现对话循环，而是把 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 当子进程拉起来，通过 **Agent Client Protocol（ACP）** 的标准输入输出跟它说话：KN 负责界面、会话记录和把回答写进笔记，推理、工具、权限、模型路由都交给 Harness 自己的 profile 决定。默认命令是 `dsh --profile acp`，在 **更多菜单 → Agent 设置…** 里可以改成别的可执行程序与参数（进程以当前库根目录为工作目录启动）。

- 面板里每一轮按「问—答」排：回答正文流式拼出来，模型的思考过程收在可展开的「思考过程」里，工具调用列成一排状态 chip（标题取自 Agent 的工具名如 `read`，状态显示「进行中 / 已完成 / 失败」；后续更新只带状态、不带标题时沿用原名，不会被覆盖成兜底文案）；`Esc` 收起，`Control+Enter` 发送。回复下面可以直接「插入到光标处」或「存为笔记」。
- 生成中「发送」变成**停止**：点一下先发 `session/cancel`，不等就绪再直接收掉子进程，半截回答留在面板里标「已停止」；Agent 进程自己崩了就标「Agent 进程已退出」并回到「未连接」，下一条消息会自动重新拉起进程、开新会话。
- 对话按库存在本地（`kn.agent-chat.v1:` 前缀的 key，最多 80 条、单条 2 万字符），关掉面板、切库、重启应用后再打开还在；「清空对话」会删掉记录并重开会话。面板顶部状态行显示「已连接 · agentName agentVersion」或「未连接」。
- Agent 的模型、密钥、沙箱都沿用 Harness 的 profile（默认 `~/.dsh/profiles/acp`），**KN 的设置文件不存模型密钥**，只存启动命令 `agent.command`。权限请求由 KN 自动应答「允许一次」（profile 里没配到对应选项时答取消）。
- 协议细节：`initialize`（protocolVersion 1，声明不支持 fs / terminal）→ `session/new` → `session/prompt`，`session/update` 的 `agent_message_chunk` / `agent_thought_chunk` / `tool_call(_update)` / `usage_update` 转成前端事件；Rust 侧在 `src-tauri/src/agent.rs`，前端在 `src/lib/agent.ts` 与 `src/components/AgentPanel.tsx`。
- 能力边界（照 Harness ACP 的现状）：ACP 只推正文与思考、工具调用是「有没有 / 状态」，看不到逐字增量与工具参数；`session/prompt` 一次只允许一轮进行中；KN 不把当前笔记正文自动塞进提示词——要让 Agent 读笔记，就把它当工作目录里的文件（工具能访问）。旧的手写 AI 写作面板原样保留，互不干扰。

## 冒烟测试

```bash
pnpm smoke              # 跑打包后的 exe（不依赖 dev server）：69 项全功能冒烟（开库、新建与编辑、侧栏收藏、空间菜单、命令面板（含空间 kind、最近展示过的文档、模糊打分）、外观、快捷键、表情与日期补全、空间图标（含清空后回落首字母 monogram）、空间重命名、在资源管理器中显示、复制路径、排序方式、最近删除、清理未引用附件、页面缩放（含右上角 % 胶囊与五预设 pageZoomMenu）、落盘）
pnpm smoke <exe 路径>    # 也可以验安装后的 kn.exe
```

## 图标

`pnpm tauri icon src-tauri/icon-source.png`（源图由 `python scripts/gen-icon.py` 生成）。

## 验收脚本

每个里程碑一个，都跑在真实 Tauri 窗口里，报告写到 `samples/reports/`：

```bash
pnpm dev                # 先起 1420 端口的开发服务器（m0/m5 脚本会自己起）
node scripts/m1-accept.mjs
node scripts/m2-accept.mjs
node scripts/m3-accept.mjs
node scripts/m4-accept.mjs
node scripts/m5-accept.mjs
node scripts/ai-accept.mjs     # 起一个本机假接口扮模型，不用真的密钥
node scripts/agent-check.mjs   # Agent 事件的纯函数自检（消息归并、思考、工具、中断与退出标记、本地存储）
node scripts/agent-accept.mjs  # Agent 面板真窗口验收（假 ACP 起停 / 流式 / 工具 / 停止 / 退出重启 / 设置落盘 / 对话持久化，27 项；加 KN_AGENT_ACCEPT_REAL=1 再跑真实 dsh --profile acp：回「好」、多轮记忆、工具读工作目录里的笔记、标题保留、生成中停止后再发）
node scripts/organize-check.mjs   # 「整理笔记」的纯函数自检（解析、frontmatter 读写），不用起窗口
node scripts/workspaces-accept.mjs
node scripts/space-check.mjs      # 空间主题的纯函数自检（配色推导、对比度纪律、太阳周期、收藏瓷砖、空间坞几何、标题栏对齐、统一命令面板、# 标签过滤、最近用过的命令与空间 kind、空间头菜单、首页字数与连续统计、写作足迹开关与热力卡（热力档按空间首色 HSB 着色：spaceDeskHeatPalette 的 #6CBAD9 浅/深、#F29BBB、纯白与浓度 0.05 退回无彩 greens、spaceCssVars 的 --kn-heat-0..4 / --kn-heat-border，选中某天后其余有更新的格朝 heat[0] 混 45%）、空间图标选择器（目录换成 ArcMD emojidata.go 全量 8 类 1870 条，searchSpaceEmoji 每词包含；图标集 56 个 Lucide glyph 按 ArcMD `internal/app/spacesymbols.go` 的 `spaceSymbols` 顺序，`SPACE_SYMBOLS` 56 个名字、`icons.tsx` 的 `IconName` 与 `paths` 每个都有——46 个新补、10 个沿用 KN 同名自绘；分类条 8 个按钮画 ArcMD `internal/app/spaceicons.go:45-54` 的 Lucide 图案 face-slightly-smiling / sun / coffee / trophy / truck / gift / heart / flag（`SPACE_EMOJI_CATEGORIES[].icon`、`icons.tsx` 新增 4 个 glyph 与 `Icon` 可传的 `strokeWidth`（默认 1.7）、`Sidebar` 的 `<Icon name={cat.icon} size={14} strokeWidth={2} />`））与默认首字母 monogram、空间重命名行内输入与 spaceNames、在资源管理器中显示四入口（含收藏瓷砖右键）与 revealFile 注入点、复制路径与 copyText 注入点、文件树排序方式三项单选与 settings.treeSorts、最近删除对话框与 .kn/trash 回收（trash_delete / trash_list / trash_restore / trash_purge）、页面缩放（settings.pageZoom 50%–200%、--kn-page-zoom 作用在 .milkdown .ProseMirror 的 CSS zoom、缩放时 is-page-zoomed 收起块手柄、PageZoomPill 胶囊与 pageZoomMenu 五预设（75% 100% 125% 150% 200%）、页面缩放快捷键三条（zoom-in / zoom-out / zoom-reset 归「界面」组、KEYMAP_RUNNERS、命令 hint 与更多菜单 tooltip 键位）、每篇文档自己的页面缩放（settings.docZooms / store.docZooms、pageZoomFor 的 docZoom → baseZoom → 默认三层、setPageZoom 同时写 docZooms 与默认、applyDocZoom 在载入 / 关闭 / 新建 / 冲突另存处调用、applyPathChange 重映射 docZooms）、命令面板「最近」= 最近展示过的文档（recentDocPlaces 倒走导航历史、排除当前这篇）、收藏瓷砖右键菜单（MenuState.favorite、五项菜单、FavoriteRename aria-label 收藏名称、.kn-favorite-rename 200 宽）、命令面板模糊打分（fuzzy.ts 的 fuzzyScore / fuzzyScoreWithHint：连击 / 串首 / 词首加分、双词 AND 与整串 +500+分/4、标题 +5000、最近命令 +12、拼音未搬、导航 / 文件 / 视图快捷键补全（新建文件夹 Ctrl+Shift+N / 今日笔记 Ctrl+Alt+T / 从磁盘重新载入 Ctrl+R / 后退 Ctrl+[ / 前进 Ctrl+] / 切换全宽显示 Ctrl+Alt+P，KEYMAP_RUNNERS 与命令面板 keyHint）、清理未引用附件对话框（lib.rs 的 `UnusedAttachment` / `is_asset_dir_name` / `collect_markdown_text` / `attachment_referenced` / `walk_unused_attachments` / `unused_attachments` 注册与 Rust 单测；`unusedAttachments` invoke；`cleanupOpen` / `cleanupItems`；`formatAttachmentBytes`；全选 indeterminate、「已选 N / M 项（X）」、「移至废纸篓 (N)」；`trashUnusedAttachments` 三句 toast；`.kn-dialog.kn-cleanup` 520 宽 / `.kn-cleanup-list` max-height 300 / `.kn-cleanup-reveal` 26×26）、编辑主题颜色…的自定义 1–3 色（`addSpaceColor` / `removeSpaceColor` / `spaceWheelColor` / `spaceWheelOffset` 照 ArcMD 的 40° 规则，外观对话框的取色器与 ± 启用条件，`appearance.css` 的 `.kn-appearance` max-height / overflow-y）、附件目录三档（`attachmentDir.ts` 的 `attachmentModeFor` / `withAttachmentDir` / `parseAttachmentDirs`；`asset_dir_for` / `escape_image_path` / `save_asset(…, mode)` 与 Rust 单测；`saveAsset` 带 mode；settings `attachmentDirs` 与 `setAttachmentDir`；`decodeImagePath`；`AttachmentDirMenu` 三档 aria-label；侧栏菜单墨色还原与 `.kn-menu` 的 `color: var(--kn-text)`）、附件目录自定义默认目录名（`cleanAssetsDirName` / `assetsNameFor` / `withAttachmentName` / `parseAttachmentNames` / `attachmentDirLabel` 的取值表；`clean_assets_dir_name` / `asset_dir_for` 第三参 / `save_asset` 的 `assets_name` / `unused_attachments` 的 `asset_name` 与 `walk_unused_attachments` 按名字认目录；`AssetsNameDialog` 的 380 宽、校验与禁用、恢复默认、toast、`assetsNameOpen`；空间菜单「自定义默认目录名…」与三档标签随名字变化、更换文件夹：`relocateSpaceTo` / `relocateSpaceFolder` / `moveVaultPath` / `moveTreeSorts` 的键映射断言、Sidebar 的「更换文件夹…」菜单项与 import、`__kn.relocateSpaceTo` 暴露、重命名或合并标签：`normalizeTagInput` / `validTagName` / `renameTags` 的取值表（正文 `#标签` 与 `#标签/子标签`、代码块 / 行内代码 / HTML 注释不变、frontmatter 行内数组与列表、大小写不敏感）、`openTagRename` / `renameTagEverywhere` / `tagRenameFrom`、`TagRenameDialog` 的文案 / 禁用 / 合并提示、`Palette` 的 `tagRename` 行与 `CommandRow`、`RightPanel` 的 tag 右键菜单、`App` 挂载、CSS；清理后变空的附件祖先目录：`pruneEmptyAttachmentDirs` / `trashedRels` / `cleanable_attachment_ancestors` / `prune_empty_attachment_dirs` 与单测 `prune_empty_attachment_dirs_follows_arcmd`）、在所有文档中查找和替换（`replace.ts` 的 `replaceFold` / `countFold` 取值；`keymap` 的 `replace-all`/`Ctrl+Shift+R`；`controller` 的 `toastUndo` / `runToastAction` / `replaceAllAcross` / `undoReplaceAll` / `REPLACE_LIMIT` 与命令面板 `replace-all`；`ReplaceAllDialog` 的 620 宽 `.kn-replaceall` 与 `.kn-replace-hit*`；`Toast` 的 `.kn-toast-action`；`App` 挂载；`store` 的 `toastAction` / `replaceOpen` / `replaceSeed`、重命名 / 合并标签的撤销（`changedFiles` 记盘、`lastReplaced = changedFiles`、与替换共用的 `undoReplaceAll`、带动作的提示条 6 秒）、空间坞 library 按钮（`kn-dock-library` 30×30 r8、`LibraryGlyph` 的盒+云+点+三角、浅/深 ink/slot 色、`vaultMenuOpen` 挪进 store 两处共用、坞里只放当前库 glyph 不再铺 recent））
node scripts/callout-check.mjs    # callout 解析的纯函数自检
node scripts/keymap-check.mjs     # 键位模型的纯函数自检（规范形、能否绑、冲突清理、页面缩放三键与导航 / 文件 / 视图六个快捷键的默认绑定）
node scripts/fuzzy-check.mjs      # 命令面板模糊打分的纯函数自检（15 项：连击 / 串首 / 词首、双词 AND 与整串奖励、标题 +5000 / 提示分÷2、最近命令 +12）
node scripts/style-accept.mjs     # 观感验收：callout 卡片、表格斑马纹、列表符号、代码块行号
node scripts/doc-style-accept.mjs # 排版验收：默认值、面板改值、写盘、重载后还在（20 项）
node scripts/edit-defaults-accept.mjs # 写作默认验收：文件树隐藏、左侧大纲 248px / 14px / 28px、目录跳转、正文 15px / 26.25px、开关持久化、旧工作区与旧排版迁移（20 项，真窗口；自起调试版与临时库，不动日常设置）
node scripts/geometry-accept.mjs  # 几何验收：侧栏节奏、圆角族、玻璃窗口、骨架·图标·文件夹卡与命令面板（111 项；状态栏与标签页已按 ArcMD 去掉，改由空间头与树行已修改点断言，并量空间坞的 36/r10 条与 34 高均布列表、标题栏导航对到主区左缘、虚线新建整列居中、命令面板统一查询无模式标签与页脚、空间头 more 按钮 24×24 平时透明 hover 显形及菜单项、首页统计行的日期格式 / 字数 / 连续天数 / 文件夹卡字数、写作足迹开关 22 高 r6 与 53 周热力卡（今天及之前 365–371 格，未来格不画） / 格 14.5 r3 / 选中与取消 / 收起、热力档按空间首色 HSB 着色（5 个 swatch 的 computed 背景 = html 上的 --kn-heat-0..4（深色阶段 #2d323a…#55b9e0）、不是无彩 greens；把 嵌套.md 写一笔并把 mtime 拨到昨天后点今天，昨天那格 inline 背景为 color-mix 55% / 45%，选中格不带 inline 背景）、空间图标选择器的 272×310 r18 浮层 / 6 列 32 格 font 21 / 搜索与 8 分类 / 1870 个 emoji（emojidata.go 全量全在 DOM）/ hot beverage → ☕ 一个、grinning face → 五个（多词每词都命中）/ 选 🌱 与 icon:star 回显、图标集 56 格按 ArcMD 顺序（首 star、末 tram-front） / 移除回落显示名首字母 monogram（空间头 14.5×0.85、坞 17×0.85、字重 650）/ Esc 关闭，以及没选图标时默认就是首字母 G（重命名后在几何验收里断言换成「几」）、空间重命名菜单项与 22 高 r5 行内输入 / Enter 提交写 spaceNames / Esc 取消 / 清空回落文件夹名、在资源管理器中显示的三个入口：空间菜单调 revealFile(库根)、树节点右键调 revealFile(节点绝对路径)、顶栏「更多」调 revealFile(当前文档)，用 window.__kn.setRevealFile 记下落点、树节点右键「复制相对路径 / 复制绝对路径」→ 剪贴板写入 正文.md / 子目录/嵌套.md 与 子目录 的绝对路径（window.__kn.setCopyText 记录）与 toast 文案、排序方式子菜单（文件夹与根目录各三项单选，手动排序默认勾选）、空间菜单「最近删除…」的 520 宽最近删除对话框（等 kn-pop 动画结束后量：标题 / 提示 30 天 / 空态 / 关闭钮 / Esc 关掉）、页面缩放（更多菜单「页面缩放」行：放大镜 + 28 高胶囊、− / % / ＋ 三个按钮、100% 重置钮禁用、两次放大 → 110% → 120% 菜单不关且编辑区 scrollWidth == clientWidth、上下限 200% / 50% 按钮禁用、Esc 收起；右上角 % 胶囊（100% 时无、110% 时为 28 高 r7 / 12px 500 / accent 底）、点开 pageZoomMenu 八项（放大页面 / 缩小页面 / 重置为 100% / 五个预设）、125% 预设打勾、缩小到 115%、重置后胶囊与菜单消失、200% 时放大页面禁用、Esc 收起菜单胶囊仍在）、页面缩放快捷键（Ctrl+= → 110%、再来一次 → 120%、Ctrl+- → 110%、Ctrl+0 重置且胶囊消失；更多菜单三个按钮 tooltip 带当前键位 Ctrl+- / Ctrl+0 / Ctrl+=；改绑 zoom-in 到 Ctrl+Alt+= 后 tooltip 跟着变、新键放大到 110%、旧 Ctrl+= 不再生效）、每篇文档自己的页面缩放（正文.md 125% → 新开 嵌套.md 打开即 125% baseZoom → 嵌套 150% → 回正文 125% 自己的 docZoom → 回嵌套 150% → 嵌套重置 100% 后正文仍 125%）、收藏瓷砖右键菜单（正文.md 收藏成占满列 240×47 r13 瓷砖 → 右键 5 项 + 1 分隔线 → Esc → 取消收藏恢复）、快捷键补全（Ctrl+[ 从 嵌套.md 后退到 正文.md、Ctrl+] 再前进回 嵌套.md；Ctrl+Shift+N 在库根弹出文件树内联输入框「文件夹名称」、Esc 取消；Ctrl+Alt+P 在 full 与 content 之间切换）、清理未引用附件对话框（`assets/未引用图.png` 1.5 KB 与 `assets/未引用的第二张.gif` 2.0 KB 两行、默认全选、520 宽 r10：标题 / 「共发现 2 个未引用附件，合计 3.5 KB；清理后将移入「最近删除」，30 天内可恢复。」/ 全选 checkbox / 「已选 2 / 2 项（3.5 KB）」/ 红 danger「移至废纸篓 (2)」/ 「在文件夹中显示 assets/未引用图.png」；取消全选 → 已选 0 / 2 项（0 B）且按钮禁用 → 勾第一行 → 已选 1 / 2 项（1.5 KB）且启用 → Esc 关掉并清空 cleanupItems）、空间菜单「编辑主题颜色…」打开外观对话框（默认天光 1 个取色器「空间颜色 1」+「增加颜色」「减少颜色」两钮）、空间菜单「附件目录」展开三档子菜单（aria-haspopup=menu、aria-expanded false→true、三档标签与 aria-checked true/false/false、Esc 关掉）、空间菜单 附件目录 多一项「自定义默认目录名…」打开 380 宽 r10 对话框（标题 / 提示带库名 / placeholder assets / 聚焦；输入 a/b 显示错误并禁用确定、填 图片 后确定 → attachmentNames 变 图片、菜单三档标签变「文档旁的 图片（默认）」/「文档旁的 图片/文档名」/「文档同名的 .assets」；setAttachmentName(v,"") 删掉覆盖）、空间菜单「更换文件夹…」relocateSpaceTo(子目录) 把库根换到子目录（空间名 / 图标 / treeSort / 附件目录与默认名 / docZoom / 收藏 / 最近列表都跟到新根，toast「已将「几何空间」的文件夹更改为 …。」）、同路径 → 已刷新空间 / 选到文件 → 所选路径不是文件夹 / 不存在 → 无法打开文件夹，搬回原库后设置都回来、命令面板 `#几何` 首行出「重命名或合并标签 #几何…」（kind「命令」）并打开 `.kn-tagrename` 380 宽 r10 对话框（标题 / 篇数提示 / 聚焦「新的标签名」/ 取消|重命名 / 初始禁用；a b 给警告并禁用；Esc 关）、空间菜单外 `window.__kn.openReplaceAll()` 打开「在所有文档中查找和替换」对话框（620 宽 border-box r10、max-height `min(520px, 100% - 48px)`、role dialog aria-modal、标题 / aria-label「查找」「替换为」与 placeholder、初始 hint 与聚焦、取消|全部替换、初始禁用；填「一段」→ 命中行「正文 / 正文.md / 1 处」+ `<mark>一段</mark>` + 汇总「1 篇文档，共 1 处」、按钮可用；Esc 关掉且 `state.replaceOpen === false`）、空间图标选择器分类条 8 个按钮（`.kn-icon-cat` 28×26、`aria-label` 为 表情|自然|食物|活动|旅行|物品|符号|旗帜、每个按钮画一个 `svg` 且文字为空、svg 的 width 14 / stroke-width 2、新增的 4 个 glyph 首个 path 的 d：`M15 10V9` / `M10 2v2` / `M10 14.66V17a1 1 0 0 1-1 1 2 2 0 0 0-2 2v2` / `M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2`，沿用自绘的 heart 首段为 `M2 9.5a5.5 5.5 0 0 1 9.591-3.676`）、空间坞左侧 library 按钮（30×30 r8、28×28 的盒+云+点+三角、浅色 ink rgba(0,0,0,.26) / slot rgba(255,255,255,.7)、title/aria-label「资料库」、坞里只有当前库一个 glyph）与点它展开标题栏库菜单（打开库… / 新建库… / 最近打开…，aria-expanded 跟着变，Esc 关掉）））））
node tools/agents-check.mjs      # 作业须知：AGENTS.md 的规矩条目与它引用的文件（9 项）
node scripts/keymap-accept.mjs    # 快捷键验收：录制换键、冲突清理、写盘、重载后还在（17 项）
node scripts/trigger-check.mjs    # `[[` / `:` / `@` 的纯函数自检（识别边界、表情表、日期解析）
node scripts/trigger-accept.mjs   # 触发式输入验收：表情与日期的插入、不误触发、落盘（12 项）
node scripts/ci-check.mjs         # GitHub Actions Windows AMD64 出包工作流 / PR 模板 / 文档一致性自检（不需要起窗口）

# 改了前端、Rust 没动时，可以用现成的 debug exe 跑 m5，省一次编译：
KN_EXE=1 node scripts/m5-accept.mjs
```

验收脚本起的是 `src-tauri/target/debug/kn.exe`，它必须是从 dev server 加载前端的那个版本。改完
Rust 代码后用 `cd src-tauri && cargo build` 重建；**别用 `pnpm exec tauri build --debug`**，
那个会打开 `custom-protocol` 特性、把 `dist/` 打进 exe（页面变成 `http://tauri.localhost/`），
验收跑的就成了打包时的旧前端——M1 会因为找不到 `http://localhost:1420` 的页面而中断。
改了前端的话 Vite 热更新就够了，不用重建 exe。

验收和冒烟都**不会碰你自己的设置**：脚本会给 `KN_CONFIG_DIR` 指一个系统临时目录，应用读写的
`settings.json` 和凭据库条目都在那里（`%TEMP%\kn-accept\<脚本名>`），跑完删掉就行。
想留着看就跑之前自己 `set KN_CONFIG_DIR=D:\tmp\kn-config`；不设就自动隔离。
