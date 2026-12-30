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
  toolState,
  toolView,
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

/* ── 工具行模型：对齐 DeepSeek Harness ui-tool 的 ToolRow ──
   规则出处：`ui-tool/lib/client.js` 的 `toolRowModel` / `deriveSummary` /
   `formatToolBody`，以及中文资源 `row.input`「输入」、`row.output`「输出」、
   `tool.title.read`「读取」、`tool.title.bash`「运行命令」等。 */
{
  check(
    "状态映射：pending/in_progress 运行中，failed 错误，cancelled 已停止，其余常态",
    toolState("pending") === "running" &&
      toolState("in_progress") === "running" &&
      toolState("failed") === "error" &&
      toolState("cancelled") === "stopped" &&
      toolState("completed") === "ok" &&
      toolState("") === "ok",
  );

  // read：中文标题「读取」、摘要取 path（一行）、IN 是格式化 JSON
  const readView = toolView({
    id: "t1",
    title: "read",
    status: "completed",
    rawInput: { file_path: "src/lib/agent.ts", offset: 1, limit: 40 },
    output: "line1\nline2",
  });
  check(
    "read：标题/摘要/状态/IN/OUT（对齐 DSH 的中文文案与单行摘要）",
    readView.variant === "read" &&
      readView.title === "读取" &&
      readView.summary === "src/lib/agent.ts" &&
      readView.state === "ok" &&
      readView.input === JSON.stringify({ file_path: "src/lib/agent.ts", offset: 1, limit: 40 }, null, 2) &&
      readView.output === "line1\nline2",
    JSON.stringify(readView),
  );

  // read 运行中：pending / in_progress 都显示流光态
  check(
    "in_progress 的 read 显示运行中",
    toolView({ id: "t2", title: "read", status: "in_progress", rawInput: { file_path: "a" } }).state === "running",
  );

  // pwsh：bash 变体，摘要优先 description；无 description 退回 command 首行
  const pwshView = toolView({
    id: "t3",
    title: "pwsh",
    status: "completed",
    rawInput: { description: "列出文件", command: "Get-ChildItem\nWrite-Host 1" },
    output: "a.ts\nb.ts",
  });
  check(
    "pwsh：标题「运行命令」，摘要取 description",
    pwshView.variant === "bash" && pwshView.title === "运行命令" && pwshView.summary === "列出文件",
  );
  const pwshCommand = toolView({ id: "t4", title: "pwsh", status: "pending", rawInput: { command: "echo 1\necho 2" } });
  check("pwsh 无 description 时摘要取 command 第一行", pwshCommand.summary === "echo 1");

  // glob / grep / web_search：search 变体，queries 数组拼接、pattern 摘要
  const globView = toolView({ id: "t5", title: "glob", status: "completed", rawInput: { pattern: "src/**/*.ts" } });
  check("glob：搜索变体、标题「查找文件」、摘要 pattern", globView.variant === "search" && globView.title === "查找文件" && globView.summary === "src/**/*.ts");
  const grepView = toolView({ id: "t6", title: "grep", status: "completed", rawInput: { pattern: "toolView", path: "src" } });
  check("grep：标题「搜索文件内容」、摘要 pattern", grepView.variant === "search" && grepView.title === "搜索文件内容" && grepView.summary === "toolView");
  const webView = toolView({ id: "t7", title: "web_search", status: "completed", rawInput: { queries: ["第一问\n第二行", "第二问"] } });
  check("web_search：标题「网页搜索」、多 query 用逗号拼接且各取首行", webView.variant === "search" && webView.title === "网页搜索" && webView.summary === "第一问, 第二问");

  // apply_patch：edit 变体，摘要由补丁里的文件路径组成，支持 Move to
  const patchView = toolView({
    id: "t8",
    title: "apply_patch",
    status: "completed",
    rawInput: {
      input: "*** Begin Patch\n*** Add File: a.ts\n+x\n*** Update File: b.ts\n*** Move to: c.ts\n*** End Patch",
    },
  });
  check(
    "apply_patch：标题「编辑」、摘要列出补丁文件（含 Move to）",
    patchView.variant === "edit" && patchView.title === "编辑" && patchView.summary === "a.ts, b.ts → c.ts",
    JSON.stringify(patchView),
  );
  const editView = toolView({ id: "t9", title: "edit", status: "pending", rawInput: { file_path: "x.ts", old_string: "a", new_string: "b" } });
  check("edit：标题「编辑」、摘要取 file_path", editView.variant === "edit" && editView.title === "编辑" && editView.summary === "x.ts");
  const writeView = toolView({ id: "t10", title: "write", status: "completed", rawInput: { file_path: "y.md", content: "hi" } });
  check("write：标题「写入」、摘要取 file_path", writeView.variant === "write" && writeView.title === "写入" && writeView.summary === "y.md");

  // 代码工具：IN 只显示 code 本身，不再把整包 JSON 摊开
  const codeView = toolView({ id: "t11", title: "run_code", status: "in_progress", rawInput: { description: "算一下", code: "const a = 1;" } });
  check(
    "run_code：标题「源代码」、摘要 description、IN 只给 code",
    codeView.variant === "code" && codeView.title === "源代码" && codeView.summary === "算一下" && codeView.input === "const a = 1;",
  );
  const cuView = toolView({ id: "t12", title: "cua_run_code", status: "completed", rawInput: { code: "console.log(1)" } });
  check("cua_run_code 也走 code 变体", cuView.variant === "code" && cuView.title === "源代码" && cuView.input === "console.log(1)");

  // 字符串原始参数：能解析就格式化，不能解析就原样当 IN
  const rawString = toolView({ id: "t13", title: "read", status: "completed", rawInput: '{"file_path":"z.ts"}' });
  check("字符串 rawInput 解析后抽取摘要与格式化 IN", rawString.summary === "z.ts" && rawString.input === JSON.stringify({ file_path: "z.ts" }, null, 2));
  const badRaw = toolView({ id: "t14", title: "read", status: "completed", rawInput: "not-json{", output: "o" });
  check("无法解析的 rawInput 原样当 IN、摘要取首行", badRaw.input === "not-json{" && badRaw.summary === "not-json{");

  // 失败：摘要换成输出首行，OUT 也保留全文
  const failed = toolView({ id: "t15", title: "pwsh", status: "failed", rawInput: { description: "跑测试", command: "x" }, output: "断言失败：期望 1\n堆栈第二行" });
  check(
    "失败调用：摘要换成错误首行、状态 error、OUT 保留全文",
    failed.state === "error" && failed.summary === "断言失败：期望 1" && failed.output === "断言失败：期望 1\n堆栈第二行",
  );
  const cancelled = toolView({ id: "t16", title: "pwsh", status: "cancelled", rawInput: { description: "跑测试", command: "x" } });
  check("取消调用：状态 stopped、摘要仍是 description", cancelled.state === "stopped" && cancelled.summary === "跑测试");

  // 老记录：只有原始名没参数，仍然给出中文标题与可识别（不再显示「工具调用 · read」）
  const legacyKnown = toolView({ id: "t17", title: "read", status: "completed" });
  check(
    "老记录（无参数）：已知工具仍显示中文标题、摘要为空、无 IN/OUT",
    legacyKnown.title === "读取" && legacyKnown.summary === "" && legacyKnown.input === null && legacyKnown.output === null,
  );
  const legacyUnknown = toolView({ id: "t18", title: "some_mystery_tool", status: "completed" });
  check(
    "未知工具：按 DSH generic 规则显示「工具调用 · 原始名」",
    legacyUnknown.variant === "others" && legacyUnknown.title === "工具调用" && legacyUnknown.summary === "some_mystery_tool" && legacyUnknown.input === null,
  );
  const unknownWithArgs = toolView({ id: "t19", title: "mystery_tool", status: "completed", rawInput: { plugin: "x" } });
  check(
    "完全未知的工具带参数：others 变体、标题「工具调用」、摘要首行参数、IN 可展开",
    unknownWithArgs.variant === "others" &&
      unknownWithArgs.title === "工具调用" &&
      unknownWithArgs.summary === "mystery_tool · x" &&
      unknownWithArgs.input !== null,
  );
  const cordisRun = toolView({ id: "t19b", title: "cordis_run", status: "completed", rawInput: { plugin: "x" } });
  check(
    "cordis_run：others 变体但有中文标题「运行 Cordis 插件」",
    cordisRun.variant === "others" && cordisRun.title === "运行 Cordis 插件" && cordisRun.summary === "x",
  );
  const noTitle = toolView({ id: "t20", title: "", status: "" });
  check("空标题兜底为「工具调用」且不炸", noTitle.title === "工具调用" && noTitle.summary === "");
  check("空 output 不进 OUT", toolView({ id: "t21", title: "read", status: "completed", rawInput: { file_path: "a" }, output: "" }).output === null);

  // 写进对话存储后重启（读回）仍保留 rawInput 与 output
  const toolsStore = storage();
  const toolSession = {
    messages: [
      { id: 1, role: "user", content: "看看" },
      {
        id: 2,
        role: "assistant",
        content: "好",
        tools: [
          { id: "call-9", title: "read", status: "completed", rawInput: { file_path: "a.ts" }, output: "内容" },
        ],
      },
    ],
    updatedAt: 9,
  };
  saveAgentChat("kn.agent-chat.v1:tools", toolSession, toolsStore);
  const toolLoaded = loadAgentChat("kn.agent-chat.v1:tools", toolsStore);
  check(
    "工具参数与输出随对话持久化、读回不丢",
    same(toolLoaded, toolSession) && toolView(toolLoaded.messages[1].tools[0]).summary === "a.ts",
    JSON.stringify(toolLoaded),
  );

  // 更新事件带 rawInput=null 不能把已有参数冲掉
  const rawFlow = applyAgentEvent(
    applyAgentEvent(base, { kind: "tool", runId: 1, title: "read", status: "in_progress", toolCallId: "c9", rawInput: { file_path: "a.ts" } }),
    { kind: "tool", runId: 1, status: null, toolCallId: "c9", rawInput: null, output: "结果" },
  );
  const rawTool = rawFlow[1].tools[0];
  check(
    "tool_call_update 的 rawInput=null 保留原参数，同时状态回到原值并写入输出",
    rawTool.status === "in_progress" && rawTool.rawInput?.file_path === "a.ts" && rawTool.output === "结果",
    JSON.stringify(rawTool),
  );
}

if (failed > 0) {
  console.error(`agent 自检：失败 ${failed}/${passed + failed}`);
  process.exitCode = 1;
} else {
  console.log(`agent 自检：通过 ${passed}/${passed}`);
}
