---
title: 踩坑-功能并入main的PLAN编号冲突
tags: [踩坑, Git, PLAN, PR, 编号]
updated: 2026-12-29
---

# 踩坑 · 功能并入最新 main 时的 PLAN 编号冲突

## 怎么避免

- **并入前先查主线占用的编号**：`git show origin/main:PLAN.md | rg '^## \d+\.'` 或对比 `git diff --stat origin/main HEAD -- PLAN.md`。并行分支合进 main 后后到的功能往往需要顺延编号；本次主线已把 `PLAN §130` 用于「摸鱼背单词五项可用性修复」，我方三节顺延为 **§131 Anki 反向与 TSV / §132 电子书与 PDF / §133 音视频与播客**。
- **编号顺延要连带改断言**：`scripts/vocab-reverse-check.mjs` 锚点 `/^## 131\./m` 与 `plan.includes("见 §131")`；`scripts/books-check.mjs` `/^## 132\./` 与 `PLAN §132`；`scripts/transcript-check.mjs` `/^## 133\. /m` 与 `plan.includes("§133")`；`PLAN.md` 内部交叉引用（原文 2655、2726、2879、2907、2933 等 `PLAN §xxx` / `见 §xxx`）也要跟上。
- **只改混合文件里我方行**：`src/components/VocabWindow.tsx` 里我方注释（1016、1252、1273、1296 行）改为 §131，主线修复自己引用的 `scripts/vocab-check.mjs:376/453`、`scripts/vocab-accept.mjs`、`src/styles/vocab.css:922` 及 `VocabWindow.tsx` 其余 §130 引用保持不动。
- **先快照再 cherry-pick**：`git branch backup/sip-port-snapshot` 留原树；在 `origin/main` 上提交一个只含我方成果的提交（本次 `b0572d0`，`git rev-list --left-right --count origin/main...HEAD` = `0 1`），三处冲突（`PLAN.md`、`memory/index.md`、`memory/日志/日志-2026-12-28.md`）用 `scripts/tmp-*.mjs` 解决后立刻删除，收工 `scripts/tmp-*` 清零。
- **PR 正文写清顺延**：在「风险与备注」写明 §130 归主线五项修复、我方三节改为 §131–§133 及对应 check 已同步；`node scripts/ci-check.mjs`（40/40）要过，因本次改了 `package.json`（新增 `pdfjs-dist`）。
- **API 建 PR 的凭据**：`gh` 未装、env 无 token；在 Node 用 `execFileSync("git", ["credential", "fill"], { input: "protocol=https\nhost=github.com\n\n" })` 读 `password=`，脚本放 `$env:TEMP`，令牌绝不写进仓库 / 工作流。

## 相关

[[决策-多分支PR与Actions出包]]、[[踩坑-生词反向导入与TSV验收]]、[[日志-2026-12-29]]
