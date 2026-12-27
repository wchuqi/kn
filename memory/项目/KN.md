---
title: KN
tags: [项目, KN]
updated: 2026-12-19
---

# KN（工作区「云母」）

本地优先的 Markdown 知识库：Tauri 2 + React 19，编辑器是 Milkdown / Crepe，Rust 侧管文件、索引、
记忆调度。文档始终是硬盘上的 `.md`。

## 事实

- 仓库：`D:\kn`（2026-12-23 起在这里 `git init` 了本地仓库，默认分支 `main`；2026-12-27 起
  远端为 `https://github.com/wchuqi/kn.git`，2026-12-28 已设为 public 并启用 `main` 服务端分支保护。
  运行时快照、报告、临时 vault 和 `deliverables/` 不进库；动手前仍先读文件）。
- 规矩与文档：`AGENTS.md`（规矩 + 红线）、`PLAN.md`（决策/实测/踩坑，已到 §49）、
  `README.md`（用户可见行为 + 验收脚本清单）、`ArcMD-调研与借鉴.md`（对齐规格）。
- ArcMD 源码工作副本：`C:\Users\xywan\AppData\Local\Temp\arcmd-inspect\ArcMD-main`
  （`internal/app/theme.go`、`palette.go`、`sidebar.go`、`spacehome.go`、`internal/space/theme.go`）。
- 常用命令：`pnpm dev`（vite 1420）、`pnpm exec tsc --noEmit`、`pnpm build`、
  `pnpm tauri build --debug`（出验收用的调试版 `kn.exe`）、`node tools/agents-check.mjs`。
- 结构：`src/`（前端：`app/controller.ts` 是总控，`lib/` 是纯逻辑，`components/` 是 UI，
  `editor/` 是 Milkdown 插件，`styles/` 是分主题 CSS，`App.css` 是主样式）、`src-tauri/`（Rust）。
- 主题链路：`src/lib/theme.ts`（强调色/明暗）→ `src/lib/spaceTheme.ts`（空间主题 + CSS 变量）
  → `src/styles/space.css`；文档排版走 `src/lib/docStyle.ts`（`--kn-doc-*` 变量）。

## 现状（2026-12-19）

- 已完成三批「ArcMD 借鉴」：材质与颗粒、材质阶梯与浮层、排版与触发点与快捷键、几何与圆角、
  动效与空状态；以及第二期的可改快捷键设置页、排版设置（纸色/表头字重）——见 [[ArcMD-对齐]]。
- **进行中**：`PLAN.md` §49 的四步「界面照抄」：① 玻璃窗口 + 主区大圆角卡片（进行中）
  ② 细标题栏 + 侧栏骨架 ③ 首页 ④ 细节（宠物/图标/动效回路）。
- 验收：14 个脚本（见 [[KN-验收清单]]），全绿是交付门槛；性能边界见 [[KN-性能边界]]。
