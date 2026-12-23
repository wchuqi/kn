---
title: 踩坑-补丁锚点与-CRLF
tags: [踩坑, 流程]
updated: 2026-12-19
---

# 踩坑：补丁锚点与 CRLF

## 症状

`apply_patch` 报「hunk does not match」，但把文件读出来看，那几行一模一样。

## 原因

`src/App.css`、`src/app/controller.ts` 这些文件是 **CRLF** 换行，补丁按 LF 匹配 → 匹配失败。

## 解法

- 多行字面替换改用临时 Node 脚本（见 [[决策-临时脚本纪律]]）：读进来归一化成 LF 处理，
  写回时按原样还原 CRLF。
- 单行、独一无二的替换仍可用 `edit`（它按字符串匹配，不看换行）；`apply_patch` 留给**新文件**
  与 LF 文件。

## 相关

- 锚点唯一性：`border: none; border-radius: 6px; padding: 0 12px;` 在 `src/App.css` 命中 3 处，
  把范围延伸到下一个选择器 `.kn-palette-item.is-active {` 才唯一。
- 临时脚本里**只改一处就写盘**很危险：中途报错会留下半套改动 → 一律「全对才写」。
