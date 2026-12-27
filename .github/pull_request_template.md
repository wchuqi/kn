## 改动说明

<!-- 做了什么、为什么；关联的 issue 或 PLAN 章节。 -->

## 本地验证

- [ ] 从最新 `origin/main` 切的临时分支（`feat/…`、`fix/…`、`ci/…`、`docs/…`），本 PR 目标分支是 `main`
- [ ] `node tools/agents-check.mjs` 通过
- [ ] 按 `AGENTS.md` 跑了受影响的检查：`pnpm exec tsc --noEmit`、`node scripts/space-check.mjs`、需要的 `*-check` / `*-accept`、`pnpm build`（纯文档 / CI 改动可注明不涉及）
- [ ] 新增 / 变更的行为已同步 `README.md`、`PLAN.md` 或 `AGENTS.md`（不需要的请说明）
- [ ] 改动过 `.github/` 或出包配置时，`node scripts/ci-check.mjs` 通过

## 自动出包验证

- [ ] 本 PR 的 `Windows AMD64 安装包` 工作流（job `windows-amd64`）为绿色：在 Actions 页面打开本次 `pull_request` 运行
- [ ] 已下载该运行的 Artifact `kn-windows-amd64-setup`，内含 `KN_<版本>_x64-setup.exe` 与 `SHA256SUMS.txt`
- [ ] 已核对 `SHA256SUMS.txt` 的校验值；`scripts/verify-setup.mjs` 已在 CI 内校验 NSIS CRC，若实际点过安装 / 升级请说明
- [ ] 已知悉：GitHub Releases 上的 Release 只在合并后由 `main` 的 push / 手动运行自动发布（job `publish-release`），PR 阶段只验证构建与 Artifact，不创建 Release

## 风险与备注

<!-- 已知限制、回滚方式、截图或日志路径。 -->
