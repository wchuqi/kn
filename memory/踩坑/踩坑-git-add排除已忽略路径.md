---
title: 踩坑-git-add排除已忽略路径
tags: [踩坑, 版本管理]
updated: 2026-12-26
---

# 踩坑 · `git add` 的 `:(exclude)` 排除不了已被 `.gitignore` 忽略的路径

## 现象

`D:\blogs\blog_1`（根 `.gitignore:7` 有 `.kn/`，库根也有 `.kn/` 目录）点「立即提交」立刻报错：
`提交失败：暂存改动失败：The following paths are ignored by one of your .gitignore files: .kn`。

## 原因

`git add -A -- . ":(exclude).kn"` 在 `.kn` 已被仓库 `.gitignore` 忽略时仍以退出码 1 失败：
`:(exclude)` 只在 pathspec 层排除，不豁免 git add 对路径的 ignored 检查。

决策矩阵（实测）：

| 命令 | `.kn/` 未被忽略 | `.kn/` 被 `.gitignore` 忽略 |
|---|---|---|
| `git add -A -- .` | 会加入 `.kn/` | 退出 0，`.kn/` 不入库 |
| `git add -A -- . ":(exclude).kn"` | 退出 0，`.kn/` 不入库 | **退出 1（报错）** |
| `git check-ignore --quiet --no-index .kn` | 退出 1 | 退出 0 |

`git status --porcelain -- . ":(exclude).kn"` 在两种情况下都正常（所以探测状态是对的）。

## 下次怎么避免

需要「暂存全部但排除某路径」时，先 `git check-ignore --quiet --no-index <path>` 判断是否已被仓库忽略；
已忽略就直接 `git add -A -- .`（git 本来就会跳过它）；未忽略才加 `:(exclude)<path>`。
`src-tauri/src/git.rs` 的 `commit()` 第 4 步已按此实现，单测 `commit_succeeds_when_gitignore_already_ignores_kn` + `git-accept.mjs` 回归断言守着。

## 详见

`PLAN.md` §107、[[决策-Git走系统CLI]]、[[日志-2026-12-26]]。
