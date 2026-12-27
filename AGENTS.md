# KN · 给 AI 代理的作业须知

KN（工作区「云母」）是 Tauri 2 + React 19 的 Markdown 笔记应用，编辑器是 Milkdown / Crepe。
这份文件是**规矩**，不是介绍：动手前读完，改完要保证 `node tools/agents-check.mjs` 仍然通过
（`build-setup.bat` 每次运行都会调用它）。

## 一、先读什么

1. `PLAN.md` —— 决策、实测数字、每节末尾的踩坑。
2. `README.md` —— 用户看得见的行为，以及所有验收脚本的清单与条数。
3. `ArcMD-调研与借鉴.md` —— 对齐 ArcMD 的完整规格，以及「照搬不成立」的部分。
4. ArcMD 源码工作副本：`C:\Users\xywan\AppData\Local\Temp\arcmd-inspect\ArcMD-main`
   （`internal/app/theme.go`、`palette.go`、`sidebar.go`、`internal/space/theme.go`、`internal/prefs/style.go`）。

## 二、红线（不做，也不商量）

- 不换技术栈、不 fork ArcMD；ArcMD 的名字、图标、品牌一律不沿用。
- 不搬 ArcMD 的 Fenwick 索引与 IME 内核：KN 的 Rust 核心与 ProseMirror 已经够用，搬过来只有风险。
- **不做虚拟化渲染**。大文档打字的剩余延迟来自 ProseMirror 视图更新与浏览器布局
  （100 万字符约 120 ms/键），虚拟化要动编辑器内核与 IME 路径，代价远大于收益；
  现在的做法是快路径保存 + 增量序列化 + 拖拽手柄门控，边界值在 PLAN 的性能章有实测记录。
- 不把 KN 做成 ArcMD 的**功能**复制品：ArcMD 的清爽有一半来自功能更少，KN 的间隔重复、图谱、AI 都要留着。
- **Sip（细品）源码可以直接复用**（用户 2026-12-27 确认：KN 只自己用、不商用、不对外分发，不要因为 AGPL 的对外义务而净室重写；该抄就抄、该改就改）。Sip 的许可与来源保存在 `third_party/sip/`；复制 / 改写处标注出处，新增复制记进 `third_party/sip/README.md`。仍然不把 KN 改名成 Sip、不沿用 Sip 品牌素材；若将来对外分发，再重新评估所复制代码的 AGPL 义务。说明见 `LICENSE.md`。
- 但**界面骨架与观感照抄 ArcMD**（用户 2026-12-18 的指示）：玻璃窗口、主区大圆角卡片、细标题栏、
  侧栏置顶卡与底部空间坞、首页卡片，都按参照图 `samples/reports/arcmd-printwindow.png` 等与
  `internal/app` 源码逐条对齐；落差清单与四步计划见 `PLAN.md` §49，每步都要真窗口截图对照。

## 三、观感：规格即源码

- 材质、颗粒、几何、纸色、键位**一律以 ArcMD 源码与《ArcMD-调研与借鉴》§4 的取值为准**，
  每条都要写清出处（文件:行号），不许眼估。
  例：颗粒两层按 √ 分摊（`internal/app/theme.go:360-371`）、材质连续阶梯
  `pick(light, dark, darknessOf(bg))`（同文件 462-522）、侧栏行高 28 / 行间距 2 / 左右内边距 10、
  圆角只用 5 / 6 / 8 / 10 / 12（浮层是 26）。
- 改观感必须同时做三件事：改对应的 `*-check` / `*-accept` 断言、跑一遍、把取值与出处
  写进 `PLAN.md` 那一节和 `README.md` 的用户可见描述。

## 四、性能：边界是记录，不是硬扛

- 100 万字符：打开约 1.3 s（热约 0.4 ms）、保存走快路径（热约 2 ms）、打字约 120 ms/键。
- 数字变了就更新 `samples/reports/perf-large*.json` 与 PLAN 的表格；压不下去就写清边界与原因。

## 五、验收与文档

- 每个改动都要有可测量的验收：能算的写成 `scripts/*-check.mjs`，要真窗口的写成
  `scripts/*-accept.mjs`（Playwright 连调试版 `src-tauri/target/debug/kn.exe`）。
- 改完至少跑一遍：`pnpm exec tsc --noEmit`、`node scripts/space-check.mjs`、
  `node scripts/geometry-accept.mjs`、受影响的 accept、`pnpm build`。
- 新脚本要加进 README 的「验收脚本」清单；行为变化写进 README，决策与踩坑写进 PLAN。
- 真窗口的验收脚本要支持 `KN_EXE=1`：连已经启动的调试版，自己不再拉进程。

## 六、补丁纪律（这条已经吃过两次亏）

- 多行字面替换的锚点必须唯一：命中次数不等于期望就当场报错，别猜；锚点不唯一就把范围
  延伸到下一个选择器（`border: none; border-radius: 6px; …` 在 `src/App.css` 命中 3 处）。
- 不要把「只存在于另一个文件里的注释」当锚点。
- 临时脚本 `scripts/tmp-*.mjs` 要全部替换成功后才落盘，用完立刻删；收工前 `scripts/tmp-*` 必须清零。

## 七、常用命令

```
pnpm exec tsc --noEmit         # 类型检查
pnpm dev                       # vite dev（1420）+ 前端热更新
pnpm build                     # 前端构建（发布前必跑）
pnpm tauri build --debug       # 调试版 kn.exe（验收脚本连它）
node scripts/space-check.mjs   # 空间主题自检（纯计算，最快）
node scripts/geometry-accept.mjs
```

## 八、这份文件自己也要有检查

`node tools/agents-check.mjs` 逐条核对上面的规矩是否还在文档里；`build-setup.bat` 每次运行
（成功、冒烟失败、中止）都会调用它，警告不会挡住打包，但会显式打印出来。

## 九、记忆库（代理自己的长期记忆）

`D:\kn\memory` 是代理的记忆库，用 KN 自己打开（双链、标签、图谱、记忆曲线都吃得到）：

- **开工前**先读 `memory/index.md`，再按任务读一两篇（偏好红线 / 项目事实 / 相关决策）。
- **收工前**把结论写进 `memory/日志/日志-YYYY-MM-DD.md`；新的决策、踩坑各开一篇，
  并在 `memory/index.md` 的目录里挂上链接。
- 分工：产品行为写 `README.md`，决策与实测写 `PLAN.md`，规矩写这份文件，
  **我自己的记忆**（用户偏好、跨会话经验、工具环境、下次从哪继续）写 `memory/`。
- 事实带出处（`文件:行号`），只写能复用的东西，不复述代码。

## 十、分支与出包

- 主分支是 `main`。新开发的功能一律从最新 `origin/main` 切**临时分支**（`feat/…` / `fix/…` / `ci/…` / `docs/…）再向 `main` 提 PR，不直接向 `main` 推功能提交；PR 描述走 `.github/pull_request_template.md`。
- GitHub Actions 工作流 `.github/workflows/windows-setup.yml`（job `windows-amd64`）在 PR 到 `main`、push 到 `main`、手动触发时自动出 Windows AMD64 的 NSIS 安装包，产物 Artifact 名为 `kn-windows-amd64-setup`（含 `SHA256SUMS.txt`），先打通这一个平台。同一工作流的 `publish-release` job 只在 `main` 的 push / 手动运行且 `refs/heads/main` 时创建或更新 `v<package.json version>` 的 GitHub Release（附件为 `setup.exe` 与 `SHA256SUMS.txt`），PR 不发布 Release。
- **仓库已公开，`main` 已启用 GitHub 服务端分支保护**：必须走 PR 才能合并（必需批准数为 0，自己可合并自己的 PR）、`windows-amd64` 状态检查必须通过且分支需与 `main` 同步、禁止强推与删除、管理员同样受约束、要求解决会话。不要绕过保护直推 `main`。改动 `.github/`、`build-setup.bat`、`package.json` 或 `src-tauri/tauri.conf.json` 时跑 `node scripts/ci-check.mjs`，并确认 PR 的 `windows-amd64` 检查为绿、Artifact 可下载且校验值对得上。
- 仓库本地配置 `core.hooksPath .githooks`，`.githooks/pre-push` 拒绝直接向 `main` 推送提交（删除分支与 `KN_ALLOW_PUSH_MAIN=1` 当次显式绕过除外）；新克隆需执行一次 `git config core.hooksPath .githooks`。它只是本机防误推，不要绕过它直推 `main`，也不要把它说成服务端保护。
- 不要把任何密钥、令牌或本地路径写进工作流；工作流默认权限保持只读（`contents: read`），只有 `publish-release` job 声明 `contents: write` + `actions: read` 用于发布 Release；action 固定版本标签，出包用 `pnpm package`（`tauri build` + `scripts/verify-setup.mjs` 的 NSIS CRC 校验），发布前重新校验下载包的 SHA256 与 CRC，不让构建或校验失败继续。
