---
title: 决策-摸鱼背单词纯本地小窗与FSRS
tags: [决策, 背单词, 离线]
updated: 2026-12-27
---

# 决策 · 摸鱼背单词做成纯本地独立小窗 + FSRS-6

## 决定

- 背单词是 KN 的独立小窗（Tauri 第二 Webview 窗口 label `vocab`，`index.html?vocab=1`），不是主窗口里的一个页面：380×400（先 380×286，加例句区后改高）、无边框、透明、置顶、不进任务栏、不可缩放；`Esc` 或右上角「—」把窗口缩成 44×44 的小圆点，点它恢复。这样最小化 / 隐藏不会影响主窗口的笔记编辑。卡面在释义下方常显真人例句区（见 [[决策-摸鱼背单词真人例句库]]）。
- 词库与进度只写本机配置目录的 `vocab/state.json`（`KN_CONFIG_DIR` 优先，否则 `APPDATA` / `LOCALAPPDATA` 下的 `dev.kn.app`），不写进笔记库、不进 Git、不上传、没有任何在线同步或网络请求。换机器 / 换配置目录就是另一套进度。
- 预置词本直接内嵌 qwerty-learner（GPLv3）的 **41 套**开源词本（`src-tauri/assets/vocab/*.json`，去重共 85734 词，14 组：核心词汇 / 考研 / 四六级 / 雅思 / 托福 / GRE / 考博科研 / 词根词缀 / 新概念英语 / 学术论文 / 医学英语 / 编程技术 / 职场英语 / 表达积累；默认 `Oxford3000`），不请求远程资源（避免「套壳子」）；出处与许可记在 `third_party/qwerty-learner/NOTICE.md`。用户可粘贴纯文本 / 选本地文件导入，自动识别 qwerty JSON，导入上限 20000 词。
- 词本管理面板按 `BookMeta.category` 分组展示（组标题带「N 套」计数），顶部搜索框按名称 / 分组 / id 过滤；41 套词本在 380px 小窗里也能快速找到。
- 记忆曲线复用 KN 记忆库同一套 FSRS-6 权重与公式（`src-tauri/src/memory.rs` 的 21 个默认权重），状态机参考 Sip `ext/subcast-core/src/vocab.rs:195` 的 `schedule_next`（Again 1 分钟、Hard 6 分钟、Good 10 分钟、Easy 直接进复习；Review 失败进 Relearning 5 分钟）；每日新词默认 20、目标保留率默认 0.9。

## 为什么

- 用户 2026-12-27：工作摸鱼时背单词，有人来点一下就能快速隐藏；工作场所不允许把东西上传到网上，回家是另一套东西——所以必须纯本地、完全离线、不做在线同步。
- 参考的同类开源项目：`Uahh/ToastFish`（Windows 通知栏推单词）、`Crush0321/fish-vocab`（`Alt+←/→` 切词、`Ctrl+Alt+E` 老板键一键隐藏）、`AZiMiao1122/mo_fish_review`（命令行摸鱼复习）。KN 取「小窗 + 一键缩成不起眼的小图标」的思路，不照搬通知栏或命令行形态。
- 记忆曲线不另造算法：`memory.rs` 已有 FSRS-6，背单词与背文章的记忆调度本质相同，直接同一套权重与公式，避免两套曲线打架。

## 关键约定

- `vocab_open_window` 必须是 `async` 命令（同步命令在主线程建 WebviewWindow 会死锁）；已存在窗口则 show + set_focus，不重复创建。
- 小窗不经过 `App.tsx`，`VocabWindow.tsx` 必须自己引入 `../App.css` 与 `../styles/vocab.css`，并设 `document.title = "KN · 生词"`（否则页面标题 KN 覆盖窗口标题）。
- 小窗尺寸变化只调本机 `getCurrentWindow().setSize(new LogicalSize(...))`；`capabilities/default.json` 的 `windows` 要含 `vocab` 并放行 `core:window:allow-set-size/show/hide/set-focus`。
- 纯文本导入每行取**最先出现**的分隔符（空白 / Tab / `|` / `,` / `，` / `;` / `；`），不能按固定顺序先找逗号（否则「moyu 摸鱼，偷闲」会被切成单词「moyu 摸鱼」）。
- qwerty 词本 `trans` 可能是数组也可能是单个字符串（`IELTS_XDF_7000`），解析两种都收；原始词本有少量重复词，解析时按小写去重；部分编程 / 职场词本没有音标，`ipa` 留空。
- 旧状态里的 `active_book` 若已不存在（如旧的 `CET4_T` / `CET6_T`），`active_book_id` 回落到 `DEFAULT_BOOK`（Oxford3000），旧卡留在 `state.json` 但不再显示。
- 验收脚本的「无外部网络请求」要把 `http://ipc.localhost/...`、`tauri://`、`http://localhost:1420` 等本机地址视为本地，否则误报。
- 例句区进卡面后小窗初始 / 恢复尺寸 380×400，例句库 2.5 MB gzip 随程序内嵌、懒加载，无任何远程请求。
