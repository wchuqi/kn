---
title: 踩坑-GitHub私有Free仓库无分支保护
tags: [踩坑, CI, GitHub]
updated: 2026-12-28
---

# 踩坑：GitHub 私有 Free 仓库不能设分支保护

## 症状

`GET /repos/wchuqi/kn/branches/main/protection` 与 `/rulesets` 返回 403：
`{"message":"Upgrade to GitHub Pro or make this repository public to enable this feature."}`。

## 原因

仓库是私有的 GitHub Free 计划，服务端分支保护 / rulesets 属于付费功能；`delete_branch_on_merge`、Actions 权限等一般设置不受影响。

## 解法与边界

- 不要假称「main 已被 GitHub 强制保护」。用仓库内约定替代：README「分支与 PR 流程」、AGENTS §十、`.github/pull_request_template.md`、`scripts/ci-check.mjs` 检查工作流与文档一致性。
- 升级到 Pro 或改为公开仓库后，再在 Settings → Branches / Rules 给 `main` 加：需要 PR、required status check `windows-amd64`、禁止强推、禁止删除。
- 私有仓库可启用 Actions（`enabled: true, allowed_actions: all, default_workflow_permissions: read`）；本仓库没有 self-hosted runner，工作流用 `windows-latest`。

## 2026-12-28 已解决

- 仓库已改为 public（`PATCH /repos/wchuqi/kn {"private":false}`），匿名访问 raw 与 Release 均 200。
- 公开后 GitHub Free 可用服务端保护：`PUT /repos/wchuqi/kn/branches/main/protection` 成功，配置为必须 PR（0 个必需批准，自己可合并自己的 PR）、required check `windows-amd64`（strict）、禁止强推与删除、管理员同样受约束、要求解决会话。此前 403 的「私有 Free 不能保护」限制解除；README/AGENTS/ci-check 已同步，见 PLAN §118。
