---
title: 踩坑-ACP桥disposed自愈
tags: [踩坑, Agent, DeepSeek Harness, ACP, 自愈]
updated: 2026-12-28
---

# 踩坑 · ACP 桥 disposed 后必须换进程，不能只重试原连接

## 现象

- 用户消息：`the  acp bridge  has been dispose`（大小写、空白和原文略有差异）；之后 KN 的 Agent 每次发送都失败。

## 根因（出处）

- `@deepseek-ai/dsh-acp`（安装版 `0.4.0-rc.1`，`lib_index.js:1062-1063` / `src_index.ts:113-114`）：`quiesce()` 先置 `closed = true`，随后任何请求在 `assertOpen()` 抛 `the ACP bridge has been disposed`。
- `lib_index.js:1303-1328`：连接关闭（含 stdin EOF）触发 `quiesce()`（`ctx.effect(() => quiesce, "acp.connection")`）。桥一旦 disposed，这条 JSON-RPC 连接与该会话永久失效；复用它只会持续报错，必须停掉旧进程、重新 `dsh --profile acp`、`initialize` + `session/new`。
- 前端如果只 toast 错误而不重启：Rust 侧 `inner.alive` 仍可能为 true（进程未被标死）或旧进程残留，下一条消息会复用死连接。

## 处理

- Rust `src-tauri/src/agent.rs`：`is_bridge_disposed(message)` 对空白归一、转小写后判断同时包含 `acp bridge` 与 `dispos` 前缀（兼容 `the  acp bridge  has been dispose` 与大小写差异）。
- `stop_process(app, state, announce, expected_run_id)` 增加 `Option<u64>`：只要 `inner.run_id != expected` 就跳过，避免 disposed 处理与另一条已拉起新进程的命令竞争。
- `agent_prompt` 在 `conn.request("session/prompt", …)` 返回 disposed 错误时：先把 `inner.busy = false`，再 `stop_process(&app, &state, false, Some(run_id))` 静默停掉旧进程（不发 `exit(stopped)` 事件，不把当前回答标成「已停止」），最后返回错误给前端。
- 前端 `src/lib/agent.ts`：`isAcpBridgeDisposedError`（`/acp\s+bridge\b.*\bdispos/i`）；`controller.ts` 的 `agentSend` 捕获后 toast「Agent 的 ACP 会话已失效，正在重启后重试」→ `ensureAgent(true)` 重开 → 用同一 prompt 再调 `bridge.agentPrompt(ask)` 一次。保持同一 replyId、不重复插入用户消息；旧 runId 的事件由既有的 runId 过滤丢弃。
- 验证：`scripts/agent-check.mjs` 43/43；`cargo test --lib agent` 6/6（**必须 `CARGO_BUILD_JOBS=1`**，并行构建会用内存过多让 rustc 0xc0000409）；假 ACP `scripts/agent-accept-fake.mjs` 首次 DISPOSED 写一次性 marker 并回 disposed 错误，新进程清 marker 回 PONG；`scripts/agent-accept.mjs` 加 2 项断言（退出后先自动重启一次，故 disposed 后 runId 至少 `oldRunId + 2` 且会话 id 变化；只新增 2 条消息、用户消息不重复、回答 PONG 且无 error）。

## 下次

- 看到 `the ACP bridge has been disposed` 先确认 Harness 侧连接是否关闭/退出，而不是重发原请求；应换进程重开 ACP 会话。
- 停旧进程时带 runId 条件，防止并发 `agent_start(fresh)` 时把新进程停掉。
- 构建在内存小（14 GB / 空闲 ~1.5 GB）的机器上并行 `cargo test` 可能让 rustc 崩 `STATUS_STACK_BUFFER_OVERRUN`；设 `CARGO_BUILD_JOBS=1` 重试。
