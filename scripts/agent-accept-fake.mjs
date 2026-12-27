// 假的 ACP 服务（供 scripts/agent-accept.mjs 用）：JSON-RPC over stdio，行为和
// DeepSeek Harness 的 ACP profile 一致（initialize / session/new / session/prompt /
// session/cancel），回包带正文片段、思考、工具调用。
// 用法：node scripts/agent-accept-fake.mjs
import readline from "node:readline";

const send = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
const reply = (id, result) => send({ jsonrpc: "2.0", id, result });

let nextSession = 0;
let cancelled = new Set();
let promptInFlight = null;

const rl = readline.createInterface({ input: process.stdin, terminal: false });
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
          title: "读文件",
          status: "pending",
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
          title: "读文件",
          status: "completed",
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
