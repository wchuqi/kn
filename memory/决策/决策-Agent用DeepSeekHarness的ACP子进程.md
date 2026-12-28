---
title: 决策-Agent用DeepSeekHarness的ACP子进程
tags: [决策, Agent, DeepSeek Harness, ACP, Sip]
updated: 2026-12-28
---

# 决策 · KN 的 Agent 面板用 DeepSeek Harness 的 ACP 子进程，不自己写对话循环

## 决定

- 用户 2026-12-27 要求：KN 的 AI 不再用手写多轮对话，而应接入成熟 Agent；**优先 DeepSeek Harness**，不行再上 PiAgent；开独立工作树/分支探索，主线分支正迁 CSIP 功能（不碰主线）。
- 落地：KN 右侧新增「Agent 面板」，Rust 把 `dsh --profile acp` 作为子进程拉起，用 **Agent Client Protocol（ACP）** over stdio 通信（`src-tauri/src/agent.rs`）。模型、密钥、沙箱、工具都归 Harness 的 profile 决定；KN 只提供界面、会话记录与把回答写进笔记。
- 旧的手写 AI 写作面板（`ai.rs` + `AiPanel.tsx`）**原样保留**，两套互不干扰（打开其一自动关另一个）。

## 为什么

- Sip 的 AI 也是把活外包给外部 CLI Agent（OAR 进程池按 agent_id 分 OMP / Claude / Codex / Pi），不是自研请求循环——KN 照这条路走。
- 本机 DeepSeek Harness `0.4.0-rc.1` 自带 `dsh --profile acp`（`packages/acp/acp/src/index.ts`），且已有 profile `~/.dsh/profiles/acp`（magpie 网关 → `deepseek-v4.1-flash`）；探针 initialize → session/new → session/prompt 能回 PONG。零额外依赖就能接。
- PiAgent 虽扩展性更好，但 RPC（`pi --mode rpc`）需要自己管协议状态、且 Node 版本要求高（>= 22.19）；DSH ACP 已就绪，先接成熟的。
- 协议边界清楚：ACP 每会话一个 in-flight，`session/update` 只推 committed 正文（text/image），没有逐字 delta，也没有工具参数；KN 不为它自造协议。

## 关键约定

- 命令默认 `dsh --profile acp`，可在「Agent 设置…」改，存 `settings.agent.command`；**不存模型密钥**（模型密钥在 Harness profile / `.env`）。
- 子进程：Windows 经 `cmd /d /s /c` 启动、`CREATE_NO_WINDOW` 隐藏控制台，cwd = 当前库根。握手 `initialize`（protocolVersion 1，声明 fs / terminal 都不支持）→ `session/new`（mcpServers 空）。
- 事件映射：`agent_message_chunk`→chunk（非 text/image 类型降级成一行中文提示）、`agent_thought_chunk`→thought、`tool_call|tool_call_update`→tool（title/status/toolCallId）、`usage_update`→usage；`session/request_permission` 自动挑 allow 类选项答 selected，找不到就答 cancelled。**真实 Harness 的 `tool_call_update` 不带 title**：Rust `tool_fields` 只取非空字段（缺的给 null），前端 `applyAgentEvent` 没收到新 title/status 时沿用旧值，只有首次出现且无标题才兜底「工具调用」；状态 chip 映射为中文（进行中 / 已完成 / 失败…）。否则会像探针里那样 4 个工具全显示「工具调用」。
- 停止/重启：用户点「停止」发 `session/cancel` 并收掉进程，半截回答标「已停止」；进程自己退出标「Agent 进程已退出」，下条消息自动重新拉起开新会话。`stop_process(announce, expected_run_id)` 只有用户停止才发 `exit(stopped)`，换库/换命令/清空对话的重启路径静默，避免旧进程退出事件打断新 runId；`expected_run_id` 给出时只清理该 runId 的进程（防并发竞争）。
- ACP 桥 disposed 自愈（2026-12-28 修复）：Harness `dsh-acp` 的 `quiesce()` 把桥置为 closed 后 `assertOpen()` 抛 `the ACP bridge has been disposed`（安装版可能是 `the  acp bridge  has been dispose`），旧连接/旧会话永久失效。Rust `is_bridge_disposed`（空白归一 + 大小写不敏感，同时含 `acp bridge` 与 `dispos`）+ `agent_prompt` 遇此错误时静默停掉旧进程（`announce=false`，不污染当前回答状态）并返回错误；前端 `isAcpBridgeDisposedError` + `agentSend` 捕获后 toast、`ensureAgent(true)` 重新拉起并重试同一 prompt 一次，沿用同一 replyId、不重复插用户消息。见 [[踩坑-ACP桥disposed自愈]]。
- 对话按库存 `kn.agent-chat.v1:<vault>`（最多 80 条、单条 2 万字符，重开时把残留 `streaming` 标为已中断）；「清空对话」删记录并重开会话。
- 验收：`scripts/agent-check.mjs`（纯函数 43 项）、`scripts/agent-accept.mjs`（真窗口 29 项，假 ACP 23 项含 disposed 自愈 + `KN_AGENT_ACCEPT_REAL=1` 时真实 `dsh --profile acp 0.4.0-rc.1` 6 项：回「好」、第二轮记得上一轮的字、工具读 `笔记.md` 得「记忆曲线是间隔重复的核心。」/`tools:[{title:"read",status:"completed"}]`、标题保留为 `read`、生成中停止标「已停止」、停止后回「继续」）。Rust `cargo test --lib agent` 6/6（需 `CARGO_BUILD_JOBS=1`）。假 ACP 在 `scripts/agent-accept-fake.mjs`。

## 踩坑

- `pnpm tauri build --debug` 开了 `custom-protocol`，前端打进 exe；改了前端必须重建 exe 验收才生效（本工作树没起 1420 dev server）。
- 调试脚本里 `window.__kn.agent.status()` 是 async，`page.evaluate` 里要 `async` + `await`。
- 验收等回答结束要读 store 的 `messages()` 末条 `streaming === false`；只等 `.kn-agent-typing` 消失，新消息还没渲染时会误判。
- `openVault` 的 boot setState 若改形状，`space-check` 的精确断言会红——本轮只追加一行独立的 `setState({ agent: settings.agent })`。

## 下一步（没做）

- 模型选择器（`configOptions.model` 已随 status 带出，可做下拉）、MCP server 列表、Agent 工具写笔记的审批 UI、把当前笔记/选区作为上下文交给 Agent。
- 像 `/ai` 那样给 Agent 加斜杠命令入口。
- 合进主线时，与 CSIP 迁移改动一起排期即可；`samples/geometry-vault/` 是 geometry-accept 生成的临时库，考虑加进 `.gitignore`。
