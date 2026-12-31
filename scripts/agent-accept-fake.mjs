// 假的 ACP 服务（供 scripts/agent-accept.mjs 用）：JSON-RPC over stdio，行为和
// DeepSeek Harness 的 ACP profile 一致（initialize / session/new / session/prompt /
// session/cancel），回包带正文片段、思考、工具调用。
// 用法：node scripts/agent-accept-fake.mjs
import readline from "node:readline";
import { existsSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

const send = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
const reply = (id, result) => send({ jsonrpc: "2.0", id, result });
// DISPOSED 只发生在第一次进程：旧连接 disposed 后必须换一个新进程重试才能成功。
const DISPOSED_ONCE_MARKER = path.join(process.cwd(), ".kn-fake-disposed-once");

let nextSession = 0;
let cancelled = new Set();
let promptInFlight = null;
let disposed = false;

const rl = readline.createInterface({ input: process.stdin, terminal: false });
// 真 DeepSeek Harness 在 stdin 收到 EOF 时会自行退出；这里也一样，避免测试里等满 3 秒超时。
rl.on("close", () => process.exit(0));
rl.on("line", (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  const { id, method, params } = msg ?? {};
  if (method === "initialize") {
    // 新进程/新桥：disposed 只作用于本进程，重启后恢复健康。
    disposed = false;
    reply(id, {
      protocolVersion: 1,
      agentInfo: { name: "kn-fake-acp", version: "0.1.0" },
      agentCapabilities: { promptCapabilities: { image: false } },
      authMethods: [],
    });
    return;
  }
  if (method === "session/new") {
    nextSession += 1;
    reply(id, {
      sessionId: `fake-session-${process.pid}-${nextSession}`,
      configOptions: [{ id: "model", name: "模型", currentValue: "fake-model" }],
    });
    return;
  }
  if (method === "session/prompt") {
    const sessionId = params?.sessionId ?? "fake";
    const text = params?.prompt?.[0]?.text ?? "";
    if (disposed) {
      // 同一进程/连接上的桥关闭后永久失效：只重发请求不会成功，必须重建进程。
      send({
        jsonrpc: "2.0",
        id,
        error: { code: -32603, message: "the ACP bridge has been disposed" },
      });
      return;
    }
    if (text.includes("DISPOSED")) {
      if (existsSync(DISPOSED_ONCE_MARKER)) {
        // 新进程里的一次性标记还在：清掉它，按正常流程回 PONG，
        // 以证明 KN 真的重启了新进程并重试成功。
        try {
          unlinkSync(DISPOSED_ONCE_MARKER);
        } catch {
          /* ignore */
        }
      } else {
        try {
          writeFileSync(DISPOSED_ONCE_MARKER, String(process.pid), "utf8");
        } catch {
          /* ignore */
        }
        // 模拟已建立的桥进入 disposed 状态：此连接上的 ACP 会话永久失效，
        // 后续任何请求都只回同一个 internal error。KN 应停掉本进程、重新拉起并重试。
        disposed = true;
        send({
          jsonrpc: "2.0",
          id,
          error: { code: -32603, message: "the ACP bridge has been disposed" },
        });
        return;
      }
    }
    if (text.includes("HANG")) {
      // 一直不回，直到收到 session/cancel（或进程被停掉）。
      promptInFlight = { id, sessionId, cancelled: false };
      cancelled.add(sessionId);
      return;
    }
    if (text.includes("EXIT")) {
      // 模拟子进程崩溃：不回包直接退出。
      process.exit(3);
    }
    // 转发：先思考，再工具调用，最后正文分两段。
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId,
        update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "先想一想" } },
      },
    });
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId,
        update: {
          sessionUpdate: "tool_call",
          toolCallId: "call-1",
          title: "read",
          status: "pending",
          rawInput: { file_path: "notes/示例.md", offset: 1, limit: 20 },
        },
      },
    });
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId,
        update: {
          sessionUpdate: "tool_call_update",
          toolCallId: "call-1",
          status: "completed",
          content: [{ type: "content", content: { type: "text", text: "第一行内容\n第二行内容" } }],
        },
      },
    });
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId,
        update: {
          sessionUpdate: "tool_call",
          toolCallId: "call-2",
          title: "pwsh",
          status: "completed",
          rawInput: { description: "列目录", command: "Get-ChildItem" },
          content: [{ type: "content", content: { type: "text", text: "a.md\nb.md" } }],
        },
      },
    });
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId,
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "PON" } },
      },
    });
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId,
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "G" } },
      },
    });
    reply(id, { stopReason: "end_turn" });
    return;
  }
  if (method === "session/cancel") {
    const sessionId = params?.sessionId;
    cancelled.add(sessionId);
    if (promptInFlight && promptInFlight.sessionId === sessionId && !promptInFlight.cancelled) {
      promptInFlight.cancelled = true;
      const { id: promptId, sessionId: sid } = promptInFlight;
      promptInFlight = null;
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: { sessionId: sid, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "半截" } } },
      });
      reply(promptId, { stopReason: "cancelled" });
    }
    return;
  }
  // 其它方法回 method not found
  if (id !== undefined) {
    send({ jsonrpc: "2.0", id, error: { code: -32601, message: `fake-acp: unknown method ${method}` } });
  }
});
