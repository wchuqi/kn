---
title: 决策-多分支PR与Actions出包
tags: [决策, 流程, CI]
updated: 2026-12-28
---

# 决策：多分支 PR 与 Actions 出包（2026-12-27）

- 主分支 `main`；新功能从最新 `origin/main` 切临时分支（`feat/` `fix/` `ci/` `docs/`），向 `main` 提 PR 并走 `.github/pull_request_template.md`；不直接向 `main` 推功能提交。合并后删除远端分支（`delete_branch_on_merge`）。
- 自动出包走 `.github/workflows/windows-setup.yml` 的 job `windows-amd64`（`windows-latest`），PR 到 `main`、push 到 `main`、`workflow_dispatch` 触发；先只打通 Windows AMD64 NSIS `setup.exe`，不出其他平台。
- 选择 `pnpm package`（`tauri build` + `scripts/verify-setup.mjs` NSIS CRC 校验）而非裸 `tauri build`，并把校验放进构建步骤，避免坏包被上传；安装包名不写死，从 `src-tauri/target/release/bundle/nsis/*-setup.exe` 取最新，再算 SHA256 写 `SHA256SUMS.txt`，上传 Artifact `kn-windows-amd64-setup`。
- 工具链固定 Node 22 / pnpm 12.8.1 / Rust 1.96.1，action 用核对过的版本标签，权限只读（`contents: read`），不用任何 secrets；沿用之前踩坑得出的 `CARGO_BUILD_JOBS=2`、`CARGO_INCREMENTAL=0`；PR 上设置 concurrency 取消旧运行。
- 已知限制（2026-12-27 私有期）：私有仓库在 GitHub Free 上不能开服务端分支保护 / rulesets（API 403，需升级 Pro 或公开仓库）；当时「必须 PR」是仓库内约定（README / AGENTS / PR 模板 / `scripts/ci-check.mjs`），不是 GitHub 强制拦截。
- 本机补充：`core.hooksPath=.githooks` + `.githooks/pre-push` 拒绝直接向 `main` 推提交（删除分支与 `KN_ALLOW_PUSH_MAIN=1` 显式绕过除外），新克隆需执行一次 `git config core.hooksPath .githooks`；`--no-verify` 可绕开，仅作本地防误推。
- 验收：`node scripts/ci-check.mjs` 纯静态核对工作流、PR 模板、工具链、产物名与文档；真实运行状态、产物大小 / SHA256 和下载校验见 PLAN §116 与日志。
- **2026-12-27 增补 GitHub Release 自动发布**：`windows-setup.yml` 第二个 job `publish-release`（仅 main push / 手动 dispatch 且 refs/heads/main，PR 不发布），下载同一次运行的 `kn-windows-amd64-setup`、复验 SHA256 与 NSIS CRC 后用 `softprops/action-gh-release@v3.1.1` 创建/更新 `v<package.json version>` 的 Release（当前 `v0.1.0`，附件 setup.exe + SHA256SUMS.txt，`make_latest`、自动生成 release notes）；选择 tag = package.json 版本而不是每次运行新 tag，同版本重复合并会更新同名 Release 并覆盖附件，等发版时改版本号自然得到新 tag。顶层权限保持 `contents: read`，只给发布 job `contents: write` + `actions: read`，不用 secrets。实跑见 PLAN §117。
- **2026-12-28 增补仓库公开与服务端保护**：先审计全部提交/refs/PR/Release 文本，未发现 API key、token、私钥或凭据（仅 `--kn-space-desk-*` 的 `sk-` 误报与测试夹具 `test-key`）；非密钥个人信息（提交作者 `xywanhh <xywanhh@outlook.com>`、本机路径 `C:\Users\xywan` / `D:\kn`、memory 用户画像）保留未改写历史。随后 `PATCH /repos/wchuqi/kn {"private":false}` 公开，匿名访问 raw 与 Release 均 200。公开后 GitHub Free 可设保护，`PUT /branches/main/protection` 启用：必须 PR（0 个必需批准，自己可合并自己的 PR）、required check `windows-amd64` 且 strict、禁止强推/删除、管理员同样受约束、要求解决会话。README/AGENTS/ci-check/pre-push 注释与 memory 同步；`ci-check` 40/40。见 PLAN §118。
