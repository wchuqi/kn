---
title: 决策-代码仓库工作空间的索引与Git默认
tags: [决策, 索引, 版本管理, 图谱]
updated: 2026-12-25
---

# 决策 · 代码仓库当工作空间时的索引与 Git 默认

## 决定

- KN 的知识索引只收「真正的笔记」：跳过隐藏项、`node_modules` / `dist` / `build` / `target` / `coverage` / `vendor` / `__pycache__` 及子目录内容，库根的 `README.md` / `README.markdown` 不进索引；子目录里的 README 仍可作为笔记。
- 版本管理对**没保存过配置**且已是 Git 仓库的工作空间自动推断：远程取 `origin`、分支取当前分支、自动提交间隔默认 **5 分钟**。`settings.json.gitConfigs[vault]` 一旦保存过就原样优先，包括显式选的 0 分钟与留空远程。

## 为什么

- 用户把 KN 工作空间指向静态博客/代码仓库（`D:\blogs\blog_1`）时，`node_modules` 里的 README、源码文档与构建产物会污染图谱、首页最近编辑、标签和搜索；这些不是用户写的笔记。根 README 是仓库说明而非知识笔记（GitHub 初始仓库常自带）。
- 已有仓库的 origin/分支是客观事实，没必要让用户再填一遍；默认 5 分钟让自动提交开箱即用，新目录仍默认 0（不擅自 `git init`）。
- 判断用「保存过配置优先」而不是每次覆盖，避免用户主动关掉自动提交（0）又被推断回 5。

## 关键约定

- `src-tauri/src/lib.rs` 的 `is_ignored_rel` / `is_ignored_segment` / `is_ignored_dir_name` 是唯一规则源；`index.rs` 的 `walk_markdown`、`upsert`、`watcher.rs`、`list_dir`、附件清理都调用它。新增忽略目录只改一处。
- `GraphNode.matched` 是后端对当前搜索词的命中标记（含正文），前端 `matchesQuery` 必须尊重该位；否则仅正文命中的笔记看不清。
- 首次提交前若 `settings.gitConfigs[vault]` 不存在且 `gitStatus` 为空，要先 `gitProbe` 再 `effectiveGitConfig`；`GitDialog` 的状态回填用 `touchedRef` 防止覆盖用户输入。

## 详见

`PLAN.md` §105、`README.md`「笔记索引与首页清洁」「版本管理（Git）」「关系图谱」、[[日志-2026-12-25]]。
