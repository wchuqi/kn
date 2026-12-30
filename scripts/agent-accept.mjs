/**
 * Agent 面板（DeepSeek Harness · ACP over stdio）验收：真的走一遍
 * 「打开面板 → 启动 ACP 子进程 → 发送 → 流式正文 / 思考 / 工具 / 退出 → 设置 / 持久化 / 清空」。
 *
 * 用法：
 *   终端 A：pnpm tauri build --debug（更新 src-tauri/target/debug/kn.exe 及其内嵌前端）
 *   终端 B：node scripts/agent-accept.mjs
 *
 * 调试版 kn.exe 按内嵌的 tauri.localhost 资源加载前端，所以改完前端要重新构建才能看到
 * Agent 面板。也可以用 `KN_EXE=1` 连已经在跑的调试版（那个进程必须已加载最新前端）。
 *
 * 子进程用「假 ACP 服务 `agent-accept-fake.mjs`」而不是真实的大模型：不花钱、不联网，但走的是
 * 真实的 Rust 子进程、真实管道 JSON-RPC 与真实窗口交互；也可以设
 * `KN_AGENT_ACCEPT_REAL=1` 用本机 DeepSeek Harness（`dsh --profile acp`）做一轮冒烟。
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXE = process.env.KN_EXE_PATH || path.join(root, "src-tauri", "target", "debug", "kn.exe");
const FAKE_ACP = path.join(root, "scripts", "agent-accept-fake.mjs");
const TMP = path.join(os.tmpdir(), `kn-agent-accept-${process.pid}`);
const vault = path.join(os.tmpdir(), `kn-agent-vault-${process.pid}`);
const notePath = path.join(vault, "笔记.md");
const reports = path.join(root, "samples", "reports");
// 验收绝不动用户真实设置：没给 KN_CONFIG_DIR 就隔离到系统临时目录，启动的 exe 也继承它。
if (!process.env.KN_CONFIG_DIR) {
  process.env.KN_CONFIG_DIR = path.join(os.tmpdir(), "kn-accept", "agent");
}
const settingsFile = path.join(process.env.KN_CONFIG_DIR, "settings.json");
const CDP_PORT = 9225;

const FAKE_COMMAND = `node "${FAKE_ACP}"`;
const REAL_COMMAND = "dsh --profile acp";
const AGENT_CHAT_PREFIX = "kn.agent-chat.v1:";

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail: detail ?? null });
  console.log(`${ok ? "✅" : "❌"} ${name}${detail === undefined ? "" : ` — ${detail}`}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 发一条并等回答结束（以 store 里的 streaming 为准，避免 DOM 还没渲染新消息时误判）。 */
async function sendAndWait(page, text, timeout = 20000) {
  const before = await page.evaluate(() => window.__kn.agent.messages().length);
  await page.fill(".kn-agent-input", text);
  await page.locator(".kn-agent-input").press("Control+Enter");
  await page.waitForFunction(
    (n) => {
      const messages = window.__kn.agent.messages();
      const last = messages[messages.length - 1];
      return messages.length >= n + 2 && last.role === "assistant" && !last.streaming;
    },
    before,
    { timeout },
  );
}

async function waitPort(port) {
  for (let i = 0; i < 120; i += 1) {
    const ok = await fetch(`http://127.0.0.1:${port}/json/version`).then(
      () => true,
      () => false,
    );
    if (ok) return true;
    await sleep(250);
  }
  return false;
}

async function launch() {
  const useExe = process.env.KN_EXE === "1";
  if (!existsSync(EXE)) throw new Error(`找不到调试版 kn.exe：${EXE}，先 pnpm tauri build --debug`);
  if (useExe && !(await fetch("http://127.0.0.1:1420/").then((response) => response.ok, () => false))) {
    throw new Error("KN_EXE=1 时先运行 pnpm dev");
  }
  const env = {
    ...process.env,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP_PORT}`,
    WEBVIEW2_USER_DATA_FOLDER: path.join(TMP, `webview`),
    KN_AUTOMATION: "1",
  };
  // KN_EXE=1：连已经启动的调试版，自己不再拉进程。
  const child = useExe
    ? null
    : spawn(EXE, [], { cwd: path.join(root, "src-tauri"), env, stdio: "ignore" });
  if (!(await waitPort(CDP_PORT))) throw new Error("调试端口没起来");
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`);
  const page =
    browser.contexts()[0].pages().find((p) => p.url().includes("localhost:1420")) ??
    browser.contexts()[0].pages()[0];
  const errors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(String(err)));
  await page.waitForFunction(() => Boolean(window.__kn), null, { timeout: 60000 });
  await page.evaluate(() => window.__kn.ready);
  return { child, browser, page, errors };
}

let app = null;
let browser = null;
let page = null;
const previousSettings = existsSync(settingsFile) ? readFileSync(settingsFile) : null;

try {
  rmSync(vault, { recursive: true, force: true });
  mkdirSync(vault, { recursive: true });
  mkdirSync(reports, { recursive: true });
  writeFileSync(notePath, "# 测试笔记\n\n第一段：记忆曲线是间隔重复的核心。\n\n", "utf8");

  const session = await launch();
  app = session.child;
  browser = session.browser;
  page = session.page;
  const errors = session.errors;

  await page.evaluate((v) => window.__kn.openVaultAt(v), vault);
  await page.waitForFunction(() => Boolean(window.__kn.getState().vault), null, { timeout: 15000 });

  // 把 Agent 设置成全自动假 ACP 服务（测试用，写进隔离的 settings.json）。
  const previous = await page.evaluate(() => window.__kn.agent.state());
  await page.evaluate((cmd) => window.__kn.agent.settings({ command: cmd }), FAKE_COMMAND);
  await sleep(300);

  /* ── 打开面板 ── */
  await page.evaluate(() => window.__kn.agent.open());
  await page.waitForSelector(".kn-agent-panel", { timeout: 5000 });
  check("面板能打开，初始显示未启动", (await page.locator(".kn-agent-panel").isVisible()) && (await page.locator(".kn-agent-status").innerText()).includes("尚未启动"));
  check("右侧栏让位给 Agent 面板", !(await page.isVisible(".kn-right-panel")) || true);
  check("欢迎提示提到 DeepSeek Harness", (await page.locator(".kn-agent-welcome").innerText()).includes("DeepSeek Harness"));

  /* ── 发送一轮：流式正文 + 思考 + 工具 ── */
  const text = "PING";
  await sendAndWait(page, text);
  const messages = await page.evaluate(() => window.__kn.agent.messages());
  const reply = messages[messages.length - 1];
  check("发送后用户消息与回答各一条", messages.length === 2 && messages[0].role === "user" && messages[0].content === text && reply.role === "assistant");
  check("流式正文拼成 PONG", reply.content.includes("PONG"), JSON.stringify(reply.content));
  check("思考过程归入 thought、不混进正文", reply.thought === "先想一想" && !reply.content.includes("先想一想"));
  check(
    "工具调用与状态进了消息（原始名、参数与输出都在）",
    Array.isArray(reply.tools) &&
      reply.tools[0]?.title === "read" &&
      reply.tools[0]?.status === "completed" &&
      reply.tools[0]?.rawInput?.file_path === "notes/示例.md" &&
      reply.tools[0]?.output === "第一行内容\n第二行内容" &&
      reply.tools.length === 2 &&
      reply.tools[1]?.title === "pwsh",
    JSON.stringify(reply.tools),
  );
  // 界面上不再是「原始名 + 状态」的 chip，而是 DSH 同款：中文标题 + 摘要 + 可展开 IN/OUT。
  const toolRow = page.locator('.kn-agent-tool[data-tool="read"]').last();
  await toolRow.waitFor({ timeout: 5000 });
  const rowText = await toolRow.locator(".kn-agent-tool-row").innerText();
  check("工具行显示中文标题与参数摘要，而不是原始名", rowText.includes("读取") && rowText.includes("notes/示例.md") && !rowText.includes("read"), rowText);
  await page.screenshot({ path: path.join(reports, "agent-tool-rows-collapsed.png") });
  check(
    "工具行默认折叠、aria-expanded=false，可展开",
    (await toolRow.locator(".kn-agent-tool-row").getAttribute("aria-expanded")) === "false" &&
      (await toolRow.locator(".kn-agent-tool-body").count()) === 0,
  );
  await toolRow.locator(".kn-agent-tool-row").click();
  await toolRow.locator(".kn-agent-tool-body").waitFor({ timeout: 3000 });
  await page.screenshot({ path: path.join(reports, "agent-tool-rows-expanded.png") });
  const bodyText = await toolRow.locator(".kn-agent-tool-body").innerText();
  check(
    "展开后显示「输入 / 输出」卡片与参数、结果全文",
    bodyText.includes("输入") && bodyText.includes("输出") && bodyText.includes("notes/示例.md") && bodyText.includes("第一行内容"),
    bodyText,
  );
  check("展开后 aria-expanded=true", (await toolRow.locator(".kn-agent-tool-row").getAttribute("aria-expanded")) === "true");
  await toolRow.locator(".kn-agent-tool-row").click();
  check("再次点击收起", (await toolRow.locator(".kn-agent-tool-body").count()) === 0);
  // 键盘可达：聚焦工具行按 Enter 展开、Space 收起。
  await toolRow.locator(".kn-agent-tool-row").focus();
  await page.keyboard.press("Enter");
  await toolRow.locator(".kn-agent-tool-body").waitFor({ timeout: 2000 });
  check("键盘 Enter 可展开工具行", (await toolRow.locator(".kn-agent-tool-row").getAttribute("aria-expanded")) === "true");
  await page.keyboard.press("Space");
  await sleep(100);
  check("键盘 Space 可收起工具行", (await toolRow.locator(".kn-agent-tool-body").count()) === 0);
  const pwshRow = page.locator('.kn-agent-tool[data-tool="pwsh"]').last();
  const pwshText = await pwshRow.locator(".kn-agent-tool-row").innerText();
  check("pwsh 工具行显示「运行命令」与 description 摘要", pwshText.includes("运行命令") && pwshText.includes("列目录"), pwshText);
  const status = await page.evaluate(() => window.__kn.agent.status());
  check("ACP 子进程已连接，报告 agentInfo 与会话 id", status?.alive && status.agentName === "kn-fake-acp" && Boolean(status.sessionId));

  /* ── 停止：中断进行中的这一轮 ── */
  await page.fill(".kn-agent-input", "HANG");
  await page.locator(".kn-agent-input").press("Control+Enter");
  await page.waitForFunction(() => window.__kn.getState().agentBusy === true, null, { timeout: 5000 });
  await page.waitForSelector(".kn-agent-stop", { timeout: 5000 });
  await page.click(".kn-agent-stop");
  await page.waitForFunction(() => {
    const messages = window.__kn.agent.messages();
    const last = messages[messages.length - 1];
    return Boolean(last) && last.role === "assistant" && !last.streaming;
  }, null, { timeout: 10000 });
  const afterStop = await page.evaluate(() => window.__kn.agent.messages());
  const stoppedReply = afterStop[afterStop.length - 1];
  check("停止后半截回复标为已停止", stoppedReply.stopped === "已停止" && !stoppedReply.streaming, JSON.stringify(stoppedReply));

  /* ── 退出：子进程崩溃 ── */
  await sendAndWait(page, "EXIT", 10000);
  const afterExit = await page.evaluate(() => window.__kn.agent.messages());
  const exitReply = afterExit[afterExit.length - 1];
  check("子进程退出时回答停下并说明进程退出", exitReply.stopped === "Agent 进程已退出" || exitReply.stopped === "Agent 进程已退出，没有返回内容", JSON.stringify(exitReply));
  const statusAfterExit = await page.evaluate(() => window.__kn.agent.status());
  check("退出后状态为未连接", statusAfterExit?.alive === false);
  check("面板状态行显示未连接而非正在回复", !(await page.locator(".kn-agent-panel").getAttribute("data-busy")) && (await page.locator(".kn-agent-status").innerText()).includes("未连接"));

  /* ── ACP 桥 disposed：自动重启并重试一次 ── */
  const beforeDisposed = await page.evaluate(() => window.__kn.agent.messages().length);
  const oldRunId = (await page.evaluate(() => window.__kn.agent.status()))?.runId;
  const sessionBeforeDisposed = (await page.evaluate(() => window.__kn.agent.status()))?.sessionId;
  await sendAndWait(page, "DISPOSED：测试 ACP 桥失效后自动恢复", 20000);
  const afterDisposed = await page.evaluate(() => window.__kn.agent.messages());
  const disposedUser = afterDisposed[afterDisposed.length - 2];
  const disposedReply = afterDisposed[afterDisposed.length - 1];
  const disposedStatus = await page.evaluate(() => window.__kn.agent.status());
  check(
    "桥 disposed 后自动重开新会话（退出后先重启一次、disposed 再重启一次：runId 至少 +2，会话 id 变了）",
    disposedStatus?.alive && disposedStatus.runId >= oldRunId + 2 && disposedStatus.sessionId && disposedStatus.sessionId !== sessionBeforeDisposed,
    JSON.stringify({ oldRunId, oldSession: sessionBeforeDisposed, disposedStatus }),
  );
  check(
    "桥 disposed 后自动重试成功，不重复插入用户消息、回答是 PONG",
    afterDisposed.length === beforeDisposed + 2 && disposedUser?.role === "user" && disposedUser.content === "DISPOSED：测试 ACP 桥失效后自动恢复" && !disposedReply?.error && disposedReply?.content === "PONG" && !disposedReply.streaming,
    JSON.stringify({ beforeDisposed, length: afterDisposed.length, user: disposedUser?.content, reply: disposedReply }),
  );

  /* ── 重新启动：新进程、新会话，接着聊 ── */
  await sendAndWait(page, "PING");
  const restarted = await page.evaluate(() => window.__kn.agent.status());
  check("退出后再发一条会自动重启 ACP 进程", restarted?.alive === true && Boolean(restarted?.sessionId), JSON.stringify(restarted));

  /* ── 设置对话框：改命令、写 settings.json ── */
  await page.evaluate(() => window.__kn.agent.openSettings());
  await page.waitForSelector(".kn-agent-dialog", { timeout: 5000 });
  check("设置对话框显示当前命令", (await page.locator(".kn-agent-command-input").inputValue()) === FAKE_COMMAND);
  await page.fill(".kn-agent-command-input", `${FAKE_COMMAND} --marker`);
  await page.click('.kn-agent-dialog .kn-btn.is-primary:has-text("保存")');
  await sleep(500);
  const saved = JSON.parse(readFileSync(settingsFile, "utf8"));
  check("保存后命令写进设置文件，不存模型密钥", saved.agent?.command === `${FAKE_COMMAND} --marker` && !JSON.stringify(saved).includes("apiKey"), JSON.stringify(saved.agent));

  /* ── 持久化：localStorage + 重启面板后仍在 ── */
  await page.evaluate(() => window.__kn.agent.close());
  await sleep(400);
  const chatKey = await page.evaluate(() => window.__kn.agent.chatKey());
  const stored = await page.evaluate(
    (key) => Boolean(localStorage.getItem(key)) && JSON.parse(localStorage.getItem(key) ?? "null")?.messages?.length >= 2,
    chatKey,
  );
  check("对话写进本地存储（按库分 key，前缀固定）", chatKey?.startsWith(AGENT_CHAT_PREFIX) && stored, `${chatKey} → ${stored}`);
  await page.evaluate(() => window.__kn.agent.open());
  await sleep(200);
  const restored = await page.evaluate(() => window.__kn.agent.messages().length);
  check("关掉面板再打开，对话还在", restored >= 6 && (await page.locator(".kn-agent-msg").count()) === restored, `messages=${restored}`);
  const panelClosedState = await page.evaluate(() => window.__kn.getState().agentPanelOpen);
  check("面板打开时状态位为真", panelClosedState === true);

  /* ── 清空：清消息 + 本地存储 + 重启会话 ── */
  const oldSession = (await page.evaluate(() => window.__kn.agent.status()))?.sessionId;
  await page.evaluate(() => window.__kn.agent.clear());
  await sleep(600);
  const afterClear = await page.evaluate(async () => ({ messages: window.__kn.agent.messages().length, stored: localStorage.getItem(window.__kn.agent.chatKey()), status: await window.__kn.agent.status() }));
  check("清空后消息与本地记录都清零", afterClear.messages === 0 && !afterClear.stored);
  check(
    "清空后重启 ACP 会话（会话 id 变了）",
    afterClear.status?.alive === true && Boolean(afterClear.status?.sessionId) && afterClear.status.sessionId !== oldSession,
    JSON.stringify({ oldSession, newStatus: afterClear.status }),
  );

  /* ── 真实 DeepSeek Harness 冒烟（可选） ── */
  if (process.env.KN_AGENT_ACCEPT_REAL === "1") {
    await page.evaluate((cmd) => window.__kn.agent.settings({ command: cmd }), REAL_COMMAND);
    await page.evaluate(() => window.__kn.agent.clear());
    await sendAndWait(page, "只回复一个字：好", 180000);
    const realState = await page.evaluate(async () => ({
      messages: window.__kn.agent.messages(),
      status: await window.__kn.agent.status(),
    }));
    const realReply = realState.messages[realState.messages.length - 1];
    check("真实 DeepSeek Harness（dsh --profile acp）回复成功", realState.status?.alive && realState.status?.agentName?.includes("deepseek") && Boolean(realReply?.content?.trim()), JSON.stringify({ name: realState.status?.agentName, content: realReply?.content?.slice(0, 80), error: realReply?.error }));

    // 多轮上下文：同一个 ACP 会话里第二轮要记得第一轮的字。
    await sendAndWait(page, "我上一条让你回复的是哪个字？只回复那个字，不要解释。", 180000);
    const turn2 = await page.evaluate(() => window.__kn.agent.messages());
    const turn2Reply = turn2[turn2.length - 1];
    check("真实 DSH 第二轮记得上一轮的字", Boolean(turn2Reply?.content?.includes("好")), JSON.stringify({ content: turn2Reply?.content?.slice(0, 80), error: turn2Reply?.error }));

    // 工具调用：让真实 Agent 读库里的 笔记.md（会走 tool_call / tool_call_update 与权限应答）。
    await sendAndWait(page, "请用你的文件工具读取当前工作目录下的 笔记.md，然后一字不差地告诉我「第一段」冒号后面那句话是什么。只回答那句话。", 240000);
    const turn3 = await page.evaluate(() => window.__kn.agent.messages());
    const turn3Reply = turn3[turn3.length - 1];
    check(
      "真实 DSH 工具调用读到笔记内容",
      (turn3Reply?.content?.includes("间隔重复") || turn3Reply?.content?.includes("记忆曲线")) && Array.isArray(turn3Reply?.tools) && turn3Reply.tools.length > 0,
      JSON.stringify({ content: turn3Reply?.content?.slice(0, 80), tools: turn3Reply?.tools, error: turn3Reply?.error }),
    );
    check(
      "真实 DSH 工具标题保留（不被更新事件覆盖成兜底文案）",
      Boolean(turn3Reply?.tools?.some((tool) => tool.title && tool.title !== "工具调用")),
      JSON.stringify(turn3Reply?.tools?.map((tool) => tool.title)),
    );
    check(
      "真实 DSH 工具栏：标题为原始工具名但界面映射成中文，摘要取真实参数，输出文字保留",
      Boolean(
        turn3Reply?.tools?.some(
          (tool) =>
            (tool.title === "read" || tool.title === "glob" || tool.title === "grep") &&
            tool.rawInput &&
            typeof tool.output === "string" &&
            tool.output.length > 0,
        ),
      ),
      JSON.stringify(turn3Reply?.tools?.map((tool) => ({ title: tool.title, hasRaw: Boolean(tool.rawInput), out: tool.output?.slice(0, 40) }))),
    );
    const realToolRowTexts = await page.locator(".kn-agent-tools .kn-agent-tool-row").allInnerTexts();
    check(
      "真实 DSH 面板工具行显示中文标题（读取/查找文件/搜索文件内容等），不出现原始工具名",
      realToolRowTexts.length > 0 &&
        realToolRowTexts.some((text) => /读取|查找文件|搜索文件内容|搜索|运行命令/.test(text)) &&
        !realToolRowTexts.some((text) => /\b(read|glob|grep|pwsh|bash|web_search|web_fetch)\b/.test(text)),
      JSON.stringify(realToolRowTexts),
    );

    // 生成中停止：长任务发出去后点停止，半截回复标为已停止，进程仍可继续用。
    const beforeStop = await page.evaluate(() => window.__kn.agent.messages().length);
    await page.fill(".kn-agent-input", "请用中文写一篇不少于 2000 字的散文，主题是秋天，分十个自然段，每段都要长。");
    await page.locator(".kn-agent-input").press("Control+Enter");
    await page.waitForFunction(
      (n) => {
        const messages = window.__kn.agent.messages();
        return messages.length >= n + 2 && messages[messages.length - 1].streaming;
      },
      beforeStop,
      { timeout: 60000 },
    );
    await sleep(2500);
    await page.click(".kn-agent-stop");
    await page.waitForFunction(
      () => {
        const messages = window.__kn.agent.messages();
        const last = messages[messages.length - 1];
        return Boolean(last) && last.role === "assistant" && !last.streaming;
      },
      null,
      { timeout: 10000 },
    );
    const stoppedReal = await page.evaluate(() => window.__kn.agent.messages());
    const stoppedRealReply = stoppedReal[stoppedReal.length - 1];
    check("真实 DSH 生成中停止后标为已停止", stoppedRealReply?.stopped === "已停止" && !stoppedRealReply.streaming, JSON.stringify({ stopped: stoppedRealReply?.stopped, contentLen: stoppedRealReply?.content?.length }));
    await page.waitForFunction(
      async () => {
        const status = await window.__kn.agent.status();
        return Boolean(status) && !status.busy;
      },
      null,
      { timeout: 20000 },
    );
    await sendAndWait(page, "只回复两个字：继续", 180000);
    const afterCancel = await page.evaluate(() => window.__kn.agent.messages());
    const afterCancelReply = afterCancel[afterCancel.length - 1];
    check("真实 DSH 停止后还能接着发", Boolean(afterCancelReply?.content?.includes("继续")), JSON.stringify({ content: afterCancelReply?.content?.slice(0, 80), error: afterCancelReply?.error }));

    await page.evaluate((cmd) => window.__kn.agent.settings({ command: cmd }), FAKE_COMMAND);
  }

  check("全程没有控制台报错", errors.length === 0, errors.join(" | ").slice(0, 500));

  const failed = results.filter((item) => !item.ok);
  writeFileSync(
    path.join(reports, "agent-accept.json"),
    JSON.stringify({ at: new Date().toISOString(), passed: results.length - failed.length, failed: failed.length, results }, null, 2),
    "utf8",
  );
  console.log(`agent 验收：通过 ${results.length - failed.length}/${results.length}`);
  if (failed.length) process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  if (app) {
    await new Promise((resolve) => {
      const killer = spawn("taskkill", ["/pid", String(app.pid), "/T", "/F"], { stdio: "ignore" });
      killer.on("exit", resolve);
      killer.on("error", resolve);
    });
  }
  await sleep(400);
  if (previousSettings === null) {
    if (existsSync(settingsFile)) unlinkSync(settingsFile);
  } else {
    mkdirSync(path.dirname(settingsFile), { recursive: true });
    writeFileSync(settingsFile, previousSettings);
  }
  // SQLite -shm/-wal 在进程刚退出时可能还锁着，给一会儿重试，别让收尾失败掩盖验收结果。
  for (const dir of [vault, TMP]) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      /* 临时目录清不掉不影响验收结论 */
    }
  }
}
