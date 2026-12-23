---
title: 踩坑-高-DPI-边框吸附
tags: [踩坑, 观感]
updated: 2026-12-19
---

# 踩坑：150% 缩放下 1px / 3px 边框量出来是小数

## 症状

`style-accept` 里断言「引用卡片左边条 3px」（`src/App.css:1858` 写的就是 `border-left: 3px`），
真窗口量到 `borderLeftWidth === "2.66667px"` → 5 项检查红。

## 原因

Chromium 把边框宽度吸附到**整数设备像素**：DPI 150% 时 3px × 1.5 = 4.5 → 取 4 设备像素
= 2.66667 CSS px。**不是回归**，是渲染事实。

## 解法

- 断言写成设备像素域：`Math.abs(parseFloat(width) * dpr - 3 * dpr) <= 1`，并把 `dpr` 打进结果里。
- 高度类同理：`.kn-statusbar` 是 `height: 36px + border-top: 1px`，DPR 1.5 下量到 36.67px →
  给容器加 `box-sizing: border-box` 再断言 36。
- 诊断时先跑一个临时探针把 `devicePixelRatio`、`getComputedStyle` 的值、命中的 CSS 规则全打出来，
  别靠猜（当时的探针脚本 `scripts/tmp-callout-border.mjs` 用完已删）。
