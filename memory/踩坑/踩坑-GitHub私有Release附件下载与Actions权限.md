---
title: 踩坑-GitHub私有Release附件下载与Actions权限
tags: [踩坑, CI, GitHub]
updated: 2026-12-27
---

# 踩坑：GitHub 私有 Release 附件下载与 Actions 权限（2026-12-27）

## 现象

- 私有仓库 `wchuqi/kn` 的 Release 附件用浏览器风格地址 `https://github.com/wchuqi/kn/releases/download/v0.1.0/KN_0.1.0_x64-setup.exe` 带 `Authorization: Bearer <token>` 下载，得到 9 字节 `Not Found`。
- `softprops/action-gh-release` 需要 `contents: write`，若工作流顶层只读会 403。

## 原因与解法

- 资产真正可用的接口是 `GET https://api.github.com/repos/wchuqi/kn/releases/assets/<asset_id>`，带 `Authorization` + `Accept: application/octet-stream`（+ `X-GitHub-Api-Version: 2022-11-28`）即可下载；下载后核对大小、`SHA256SUMS.txt` 与 `verify-setup.mjs`。
- 权限最小化：顶层 `permissions: contents: read`；仅 `publish-release` job 声明 `contents: write` + `actions: read`（下载同一次运行的 Artifact 还需读 actions）。下载 Artifact 用 `actions/download-artifact@v8.0.2`，同一运行内 `name: kn-windows-amd64-setup` 直接解包到 `path`。
- 版本号从 `package.json` 读，通过 job `outputs` 传给 `needs.windows-amd64.outputs.version`；动作固定版本标签（`softprops/action-gh-release@v3.1.1`、`actions/download-artifact@v8.0.2`），布尔 input 用 YAML 布尔 `true`。
- `curl` 走本机代理常报 `schannel: failed to receive handshake`，加重试 `--retry 5 --retry-all-errors`；本机 `Set-Content` 写文本带 BOM，用 `UTF8Encoding($false)` 或文件工具写。
