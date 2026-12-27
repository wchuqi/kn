---
title: 决策-Git走系统CLI
tags: [决策, 版本管理]
updated: 2026-12-23
---

# 决策 · 版本管理走系统 `git` CLI

## 决定

工作空间的版本管理不引入 `git2` / libgit2，直接在 Rust 里 `std::process::Command::new("git")` 调系统 Git（`src-tauri/src/git.rs`）。

## 为什么

- 机器已有 Git 2.35，用户本来就要用系统 Git 的凭据管理器连 GitHub；libgit2 要自己接凭据、SSH 且给安装包增重。
- 用户偏好「简单粗暴地解决」；红线和仓库体量都不欢迎新依赖。
- `GIT_TERMINAL_PROMPT=0` + `GCM_INTERACTIVE=never` 保证不弹交互登录；Windows 下 `CREATE_NO_WINDOW` 不闪黑框。
- 缺 `user.name/email` 时才补 `-c user.name=KN -c user.email=kn@localhost`，不覆盖用户全局身份。

## 关键约定

- `.kn/` 用 `git add -A -- . ":(exclude).kn"` 排除，不改用户 `.gitignore`（外部 `git status` 仍会看到 `?? .kn/`，已知）。仓库自己的 `.gitignore` 已经忽略 `.kn/` 时（如 `blog_1/.gitignore:7`），这条 pathspec 会被 `git add` 的 ignored 检查拒绝（退出 1，`The following paths are ignored by one of your .gitignore files: .kn`）；先 `git check-ignore --quiet --no-index .kn`，退出 0 就改用 `git add -A -- .`，被忽略的 `.kn/` 照样不入库（`src-tauri/src/git.rs` §107）。
- 首次提交如果远程已有同名分支：`fetch` → `checkout -B <branch> origin/<branch>` → 再 add/commit/push；网络/凭据导致的 fetch 失败直接报错，不造无关根提交。只有「远程没有这个 ref」才当新分支。
- 自动提交：前端 15 秒检查一次、按 `settings.gitConfigs[vault].autoMinutes` 的分钟数判断距上次尝试；换库 / 保存配置后重新计时；只在应用运行且当前打开该库时生效。
- 配置按库路径存 `settings.gitConfigs`；「更换文件夹…」跟着 `moveVaultPath` 搬。

## 详见

`PLAN.md` §104、`README.md`「版本管理（Git）」、[[日志-2026-12-23]]。
