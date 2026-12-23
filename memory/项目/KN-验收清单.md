---
title: KN-验收清单
tags: [项目, 验收]
updated: 2026-12-19
---

# KN 验收清单（2026-12-19 的条数）

纯计算（`node scripts/*-check.mjs`，最快，先跑这些）：

| 脚本 | 条数 | 管什么 |
| --- | --- | --- |
| `space-check.mjs` | 422 | 空间主题：材质阶梯、颗粒、几何、动效、纸色变量 |
| `callout-check.mjs` | 19 | `> [!NOTE]` 引用卡片解析与降级 |
| `keymap-check.mjs` | 21 | 可改键位表：解析、冲突、固定键保护 |
| `trigger-check.mjs` | 43 | `[[` / `:` / `@` / `/` 触发与插入 |
| `organize-check.mjs` | 36 | 整理：重命名/移动/标签 |
| `tools/agents-check.mjs` | 8 | 上面这些规矩还在不在文档里 |

真窗口（Playwright 连调试版 `kn.exe`，`KN_EXE=1` 表示连已启动的实例、自己不再拉进程）：

| 脚本 | 条数 | 管什么 |
| --- | --- | --- |
| `m1-accept` … `m5-accept` | 56 / 32 / 43 / 28 / 37 | 五条主线功能 |
| `style-accept.mjs` | 17 | 引用卡片/表格/列表/代码行号的观感 |
| `doc-style-accept.mjs` | 20 | 正文排版：默认值、面板改值、写盘、重载后还在 |
| `geometry-accept.mjs` | 13 | 侧栏节奏、圆角族、浮层 26px、动效时长 |
| `space-accept` | — | 空间主题端到端 |

- 报告一律写 `samples/reports/`（JSON + PNG），截图是我给用户看的证据。
- 大文档性能证据：`samples/reports/perf-large*.json`。
- 新增脚本必须登记进 `README.md` 的「验收脚本」清单。
