// agent.ts 纯函数自检：node scripts/agent-check.mjs
// 设置解析、对话记录存取、事件归并（正文/思考/工具/停止/退出）。
import {
  AGENT_CHAT_KEY_PREFIX,
  DEFAULT_AGENT,
  agentChatKey,
  applyAgentEvent,
  dropAgentChat,
  isAcpBridgeDisposedError,
  loadAgentChat,
  parseAgentSettings,
  saveAgentChat,
} from "../src/lib/agent.ts";

let passed = 0;
let failed = 0;

function check(name, ok, detail = "") {
  if (ok) {
    passed += 1;
    return;
  }
  failed += 1;
  console.error(`✗ ${name}${detail ? ` — ${detail}` : ""}`);
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function storage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    dump: () => Object.fromEntries(map),
  };
}

/* ── 设置 ── */
check("默认命令是 DeepSeek Harness 的 ACP 模式", DEFAULT_AGENT.command === "dsh --profile acp");
check("解析空值退回默认", same(parseAgentSettings(undefined), DEFAULT_AGENT) && same(parseAgentSettings(null), DEFAULT_AGENT));
check("解析时去掉首尾空白", same(parseAgentSettings({ command: "  pi --mode rpc  " }), { command: "pi --mode rpc" }));
check("空白命令退回默认", same(parseAgentSettings({ command: "   " }), DEFAULT_AGENT));
check("非字符串命令退回默认", same(parseAgentSettings({ command: 42 }), DEFAULT_AGENT));

/* ── ACP 桥 disposed 错误识别 ── */
check("识别标准 disposed 错误", isAcpBridgeDisposedError(new Error("the ACP bridge has been disposed")));
check(
  "识别安装版报错里的多余空白与大小写（the  acp bridge  has been dispose）",
  isAcpBridgeDisposedError(new Error("the  acp bridge  has been dispose")),
);
check("识别大小写变体", isAcpBridgeDisposedError("ACP bridge disposed"));
check("普通错误不算 disposed", !isAcpBridgeDisposedError(new Error("Agent 进程已退出")));
check("空错误不算 disposed", !isAcpBridgeDisposedError("") && !isAcpBridgeDisposedError(null));

/* ── 存储 key ── */
const vault = "D:\\kn\\vault";
check(
  "按库分 key，前缀固定",
  agentChatKey(vault) === `${AGENT_CHAT_KEY_PREFIX}${vault}` &&
    agentChatKey(vault) === `kn.agent-chat.v1:${vault}`,
);
check("没有库时没有 key", agentChatKey(null) === "kn.agent-chat.v1:" && loadAgentChat(null, storage()) === null);

/* ── 存取 ── */
const store = storage();
const session = {
  messages: [
    { id: 1, role: "user", content: "总结一下这篇笔记" },
    {
      id: 2,
      role: "assistant",
      content: "## 摘要\n\n- 要点一",
      thought: "先读笔记",
      tools: [{ id: "call-1", title: "读文件", status: "completed" }],
    },
  ],
  updatedAt: 1234,
};
saveAgentChat(agentChatKey(vault), session, store);
const loaded = loadAgentChat(agentChatKey(vault), store);
check(
  "存进去能原样读出来（消息、思考、工具、时间）",
  same(loaded, session),
  JSON.stringify(loaded),
);

check("没有存过时读出来是空", loadAgentChat("kn.agent-chat.v1:none", store) === null);
store.setItem("kn.agent-chat.v1:bad", "{not json");
check("坏 JSON 当没有会话处理", loadAgentChat("kn.agent-chat.v1:bad", store) === null);
check(
  "结构不对当没有会话处理",
  loadAgentChat("kn.agent-chat.v1:shape", storage({ "kn.agent-chat.v1:shape": JSON.stringify({ messages: "no" }) })) === null,
);

// 上次跑到一半退出留下的 streaming 标记，读出来要按已结束处理
const interrupted = {
  messages: [
    { id: 1, role: "user", content: "继续" },
    { id: 2, role: "assistant", content: "写到一半", streaming: true },
    { id: 3, role: "assistant", content: "", streaming: true },
    { id: 4, role: "assistant", content: "有内容", streaming: true, error: "坏了" },
  ],
  updatedAt: 1,
};
const store2 = storage();
store2.setItem("kn.agent-chat.v1:interrupted", JSON.stringify(interrupted));
const read = loadAgentChat("kn.agent-chat.v1:interrupted", store2);
check(
  "streaming 标记按已结束处理，不一直转圈",
  read && read.messages.every((m) => !m.streaming),
);
check(
  "有半截正文的中断回答只去掉转圈、保留原文",
  read?.messages[1].content === "写到一半" && !read?.messages[1].stopped,
);
check("空内容的中断回答补上中断说明", read?.messages[2].content === "" && read?.messages[2].stopped === "已中断（应用已关闭）");
check("已有错误的不再叠加中断说明", read?.messages[3].error === "坏了" && !read?.messages[3].stopped);

// 超过 80 条只留最后 80 条；单条超过 20000 字截断
const many = {
  messages: Array.from({ length: 90 }, (_, index) => ({ id: index + 1, role: index % 2 ? "assistant" : "user", content: `第${index + 1}条` })),
  updatedAt: 5,
};
const store3 = storage();
saveAgentChat("kn.agent-chat.v1:many", many, store3);
const trimmed = loadAgentChat("kn.agent-chat.v1:many", store3);
check("只留最近 80 条，且是末尾的 80 条", trimmed?.messages.length === 80 && trimmed.messages[0].id === 11 && trimmed.messages[79].id === 90);
check(
  "单条内容截到 20000 字",
  loadAgentChat("kn.agent-chat.v1:long", (() => {
    const s = storage();
    saveAgentChat("kn.agent-chat.v1:long", { messages: [{ id: 1, role: "user", content: "字".repeat(30000) }], updatedAt: 1 }, s);
    return s;
  })())?.messages[0].content.length === 20000,
);

// 删掉
const store4 = storage({ "kn.agent-chat.v1:x": "{}", other: "keep" });
dropAgentChat("kn.agent-chat.v1:x", store4);
check("清空对话会删掉这个库的记录、不动别的", !("kn.agent-chat.v1:x" in store4.dump()) && store4.getItem("other") === "keep");

// 存储抛异常不影响流程
const broken = {
  getItem() { throw new Error("quota"); },
  setItem() { throw new Error("quota"); },
  removeItem() { throw new Error("quota"); },
};
check("存储抛异常时读是空、写和删不抛", loadAgentChat("k", broken) === null && (saveAgentChat("k", session, broken), dropAgentChat("k", broken), true));

/* ── 事件归并 ── */
const base = [
  { id: 1, role: "user", content: "问题" },
  { id: 2, role: "assistant", content: "", streaming: true },
];

{
  const next = applyAgentEvent(base, { kind: "chunk", runId: 1, text: "你" });
  const next2 = applyAgentEvent(next, { kind: "chunk", runId: 1, text: "好" });
  check("正文片段拼到最后一条回答，标为生成中", next2[1].content === "你好" && next2[1].streaming === true && next[1].content === "你");
  check("归并不原地改原数组", base[1].content === "" && base.length === 2);
}
{
  const next = applyAgentEvent(base, { kind: "thought", runId: 1, text: "想" });
  const next2 = applyAgentEvent(next, { kind: "thought", runId: 1, text: "一下" });
  const next3 = applyAgentEvent(next2, { kind: "chunk", runId: 1, text: "答" });
  check("思考拼进 thought，不混进正文", next3[1].thought === "想一下" && next3[1].content === "答");
}
{
  const next = applyAgentEvent(base, { kind: "tool", runId: 1, title: "读文件", status: "pending", toolCallId: "c1" });
  const next2 = applyAgentEvent(next, { kind: "tool", runId: 1, title: "读文件", status: "completed", toolCallId: "c1" });
  check(
    "同一工具调用按 id 更新，不重复添加",
    next2[1].tools?.length === 1 && next2[1].tools[0].status === "completed" && next2[1].tools[0].title === "读文件",
  );
  const next3 = applyAgentEvent(next2, { kind: "tool", runId: 1, title: "写文件", status: "pending", toolCallId: "c2" });
  check("新工具调用追加进去", next3[1].tools?.length === 2 && next3[1].tools[1].title === "写文件");
  const next4 = applyAgentEvent(base, { kind: "tool", runId: 1, title: "", status: "", toolCallId: { id: "obj-1" } });
  check("toolCallId 是对象也能当 key，空标题有兜底", next4[1].tools?.[0].id === "obj-1" && next4[1].tools[0].title === "工具调用");
  const next5 = applyAgentEvent(base, { kind: "tool", runId: 1, title: "无 id 工具", status: "pending" });
  check("没有 toolCallId 用序号兜底", next5[1].tools?.[0].id === "tool-1");
  const next6 = applyAgentEvent(next, { kind: "tool", runId: 1, title: null, status: "completed", toolCallId: "c1" });
  check(
    "更新事件没带标题时沿用原标题（真实 DSH 的 tool_call_update）",
    next6[1].tools?.length === 1 && next6[1].tools[0].title === "读文件" && next6[1].tools[0].status === "completed",
  );
  const next7 = applyAgentEvent(next, { kind: "tool", runId: 1, status: null, toolCallId: "c1" });
  check("更新事件没带状态时沿用原状态", next7[1].tools?.[0].status === "pending" && next7[1].tools?.[0].title === "读文件");
}
{
  const withText = applyAgentEvent(base, { kind: "chunk", runId: 1, text: "写到一半" });
  const stopped = applyAgentEvent(withText, { kind: "exit", runId: 1, reason: "stopped" });
  check("stopped 退出：半截正文留下并标已停止", stopped[1].content === "写到一半" && stopped[1].stopped === "已停止" && !stopped[1].streaming);
  const eof = applyAgentEvent(withText, { kind: "exit", runId: 1, reason: "eof" });
  check("eof 退出：半截正文留下并标进程已退出", eof[1].content === "写到一半" && eof[1].stopped === "Agent 进程已退出" && !eof[1].streaming);
  const emptyEof = applyAgentEvent(base, { kind: "exit", runId: 1, reason: "crash" });
  check("没有内容时 eof 退出给明确说明", emptyEof[1].stopped === "Agent 进程已退出，没有返回内容");
  const done = { id: 2, role: "assistant", content: "完成", streaming: false };
  check("已结束的回答收到 exit 不再改", same(applyAgentEvent([base[0], done], { kind: "exit", runId: 1, reason: "stopped" }), [base[0], done]));
}
{
  check("stderr 事件不进消息", applyAgentEvent(base, { kind: "stderr", runId: 1, line: "warn" }) === base);
  check("usage 事件不进消息", applyAgentEvent(base, { kind: "usage", runId: 1, used: 1, size: 2 }) === base);
  check("permission 事件不进消息", applyAgentEvent(base, { kind: "permission", runId: 1, optionId: "allow-once" }) === base);
  const onlyUser = [base[0]];
  const ignored = applyAgentEvent(onlyUser, { kind: "chunk", runId: 1, text: "x" });
  check("最后一条不是 assistant 时事件丢弃（原样返回）", ignored === onlyUser && ignored[0].content === "问题");
  check("空消息列表时事件丢弃", same(applyAgentEvent([], { kind: "chunk", runId: 1, text: "x" }), []));
}
{
  let messages = base;
  for (let i = 0; i < 300; i += 1) messages = applyAgentEvent(messages, { kind: "chunk", runId: 1, text: "字".repeat(100) });
  check("正文超长会截到 20000 字", messages[1].content.length === 20000);
}

if (failed > 0) {
  console.error(`agent 自检：失败 ${failed}/${passed + failed}`);
  process.exitCode = 1;
} else {
  console.log(`agent 自检：通过 ${passed}/${passed}`);
}
