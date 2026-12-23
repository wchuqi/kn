/**
 * AI 写作助手验收：真的走一遍「配置 → 触发 → 生成 → 插入 / 配图」。
 *
 * 用法：
 *   终端 A：pnpm dev（1420 端口）
 *   终端 B：node scripts/ai-accept.mjs
 *
 * 模型用本机的假接口（mock server）替代，不花钱、不联网，但走的是真实的
 * Rust 侧 HTTP 请求和真实的窗口交互。
 */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXE = path.join(root, "src-tauri", "target", "debug", "kn.exe");
const vault = path.join(os.tmpdir(), `kn-ai-accept-${process.pid}`);
const notePath = path.join(vault, "笔记.md");
/** 用来验证 @ 引用：另一篇笔记，正文里放一个能认出来的词。 */
const referencePath = path.join(vault, "参考资料.md");
/** 用来验证「全库检索」：提问里不会出现路径，只能靠检索把它找出来。 */
const retrievalPath = path.join(vault, "检索资料.md");
const reports = path.join(root, "samples", "reports");
// 验收绝不动用户真实设置：没给 KN_CONFIG_DIR 就隔离到系统临时目录，启动的 exe 也继承它。
if (!process.env.KN_CONFIG_DIR) {
  process.env.KN_CONFIG_DIR = path.join(os.tmpdir(), "kn-accept", "ai");
}
const settingsFile = path.join(process.env.KN_CONFIG_DIR, "settings.json");
const PORT = 1455;
const CDP_PORT = 9224;

/** 1×1 的透明 PNG，够让图片节点真的解码出来。 */
const PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const CONTENT = "## AI 续写\n\n这是模型写的一段。";
const REWRITE = "改写后的句子，更简洁。";
/** 「改写」里带上 REPLY 的那一轮会回这句，用来验证「上一轮的回复确实进了历史」。 */
const REPLY = "上一轮说的是记忆曲线。";
/** 回答里带出处：`[《参考资料》]` 应该变成能点开的来源，而不是一段死文字。 */
const CITE_ANSWER = "这是带出处的回答，重点有三件事[《参考资料》]。";
/** 模型编了一个没给过的标题：界面上要标「未核实」，不能假装有出处。 */
const FAKE_CITE_ANSWER = "这句我没有依据[《不存在的笔记》]。";
/** 「整理笔记」的模型回复：规规矩矩的 JSON。 */
const ORGANIZE_JSON = JSON.stringify({
  summary: "这篇笔记讲记忆曲线和间隔重复。",
  todos: ["复习记忆曲线", "把第二段改写一下"],
  tags: ["记忆", "学习"],
});
/** 第二轮整理的回复：故意和 frontmatter 里已有的项撞上，验证合并、不重复和「已有」标记。 */
const ORGANIZE_MERGE_JSON = JSON.stringify({
  summary: "新的摘要。",
  todos: ["复习记忆曲线", "新待办"],
  tags: ["记忆", "新标签"],
});
/** 整理请求回什么由测试中途改：换成一句废话就是「模型没按格式回」。 */
let organizeReply = ORGANIZE_JSON;
/** `/v1/models` 回的列表：一个没写显示名，一个写了显示名和上下文容量。 */
const MODELS = [
  { id: "mock-text", object: "model" },
  { id: "mock-image", display_name: "图片模型", context_window: 128000 },
];

const results = [];
const metrics = { requests: [] };

function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail: detail ?? null });
  console.log(`${ok ? "✅" : "❌"} ${name}${detail === undefined ? "" : ` — ${detail}`}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeout = 8000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    await sleep(100);
  }
  return null;
}

/* ── 假接口 ─────────────────────────────────────────────── */

const server = createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => {
    body += chunk;
  });
  req.on("end", () => {
    let json = {};
    try {
      json = body ? JSON.parse(body) : {};
    } catch {
      json = {};
    }
    metrics.requests.push({
      url: req.url,
      auth: req.headers.authorization ?? null,
      body: json,
    });

    // 只认 /v1/models：别的路径（比如接口地址填错时拼出来的）照常 404。
    if (req.url === "/v1/models") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ object: "list", data: MODELS }));
      return;
    }
    if (req.url.endsWith("/chat/completions")) {
      // 「整理笔记」：非流式，整篇正文在最后一条里。慢一点回，留给测试看「整理中」的样子。
      if (String(json.messages?.[0]?.content ?? "").includes("笔记整理助手")) {
        const content = organizeReply;
        setTimeout(() => {
          if (res.destroyed || res.writableEnded) return;
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ choices: [{ message: { content } }] }));
        }, 800);
        return;
      }
      const text = JSON.stringify(json.messages ?? []);
      if (text.includes("fail")) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "Incorrect API key provided" } }));
        return;
      }
      // 只看「要求」那一段：笔记正文里可能本来就有「改写」两个字。
      const prompt = String(json.messages?.at(-1)?.content ?? "");
      const requirement = prompt.split("<要求>")[1] ?? "";
      let content = requirement.includes("改写") ? REWRITE : CONTENT;
      if (requirement.includes("编一个出处")) content = FAKE_CITE_ANSWER;
      else if (requirement.includes("标出处")) content = CITE_ANSWER;
      // 多轮的第二问：历史里带着上一轮的回复时换成 REPLY，用来证明「真的发了历史」。
      if (
        requirement.includes("再说详细点") &&
        JSON.stringify(json.messages ?? []).includes(REPLY)
      ) {
        content = REPLY;
      }
      if (json.stream) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        // 「慢慢写」：分段慢慢推，留给测试点「停止」的时间；客户端断开后别再写。
        if (requirement.includes("慢慢写")) {
          const parts = Array.from({ length: 8 }, (_, i) => `第${i + 1}段：慢慢写出来的一段话。`);
          let index = 0;
          const timer = setInterval(() => {
            if (res.destroyed || res.writableEnded) {
              clearInterval(timer);
              return;
            }
            if (index < parts.length) {
              res.write(
                `data: ${JSON.stringify({ choices: [{ delta: { content: parts[index] } }] })}\n\n`,
              );
              index += 1;
              return;
            }
            clearInterval(timer);
            res.end("data: [DONE]\n\n");
          }, 380);
          return;
        }
        for (const part of [content.slice(0, Math.ceil(content.length / 2)), content.slice(Math.ceil(content.length / 2))]) {
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: part } }] })}\n\n`);
        }
        res.end("data: [DONE]\n\n");
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
      return;
    }
    if (req.url.endsWith("/images/generations")) {
      // 「慢慢画」慢两秒回，留给测试点「停止」；客户端断开后不再写。
      const delay = String(json.prompt ?? "").includes("慢慢画") ? 2500 : 0;
      setTimeout(() => {
        if (res.destroyed || res.writableEnded) return;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ data: [{ b64_json: PNG_B64 }] }));
      }, delay);
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: { message: "no such route" } }));
  });
});

/* ── 窗口 ───────────────────────────────────────────────── */

async function waitPort(port) {
  for (let i = 0; i < 100; i += 1) {
    const ok = await fetch(`http://127.0.0.1:${port}/json/version`).then(
      () => true,
      () => false,
    );
    if (ok) return true;
    await sleep(300);
  }
  return false;
}

async function launch() {
  const useExe = process.env.KN_EXE === "1";
  if (useExe && !existsSync(EXE)) throw new Error("找不到 target/debug/kn.exe，先 cargo build");
  if (useExe && !(await fetch("http://127.0.0.1:1420/").then((response) => response.ok, () => false))) {
    throw new Error("KN_EXE=1 时先运行 pnpm dev");
  }
  const tauriBin = path.join(root, "node_modules", ".bin", "tauri");
  const env = {
    ...process.env,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP_PORT}`,
    // 和用户正开着的已安装版分开 WebView2 配置：否则浏览器进程被复用，调试端口起不来。
    WEBVIEW2_USER_DATA_FOLDER: path.join(os.tmpdir(), `kn-ai-webview-${process.pid}`),
    KN_AUTOMATION: "1",
  };
  const child = useExe
    ? spawn(EXE, [], { cwd: path.join(root, "src-tauri"), env, stdio: "ignore" })
    : spawn(tauriBin, ["dev"], { cwd: root, env, shell: true, stdio: "ignore" });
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

async function getState(page) {
  return page.evaluate(() => window.__kn.getState());
}

/** 打开 AI 面板；快捷键和按钮都走这条路。 */
async function openPanel(page, via = "shortcut") {
  if (via === "shortcut") {
    await page.focus("#kn-editor .ProseMirror");
    // Ctrl+J 是开关：面板已经开着时再按会把它关掉。
    if (!(await page.isVisible(".kn-ai-panel"))) await page.keyboard.press("Control+J");
  } else {
    if (!(await page.isVisible(".kn-ai-panel"))) await page.click(".kn-ai-fab");
  }
  await page.waitForSelector(".kn-ai-panel", { timeout: 5000 });
}

async function runText(page, instruction) {
  const before = await page.locator(".kn-ai-msg.is-reply").count();
  await page.fill(".kn-ai-input", instruction);
  await page.keyboard.press("Enter");
  try {
    await page.waitForFunction(
      (count) => document.querySelectorAll(".kn-ai-msg.is-reply").length > count,
      before,
      { timeout: 20000 },
    );
  } catch (error) {
    const state = await page.evaluate(() => ({
      input: document.querySelector(".kn-ai-input")?.value,
      focused: document.activeElement?.className ?? document.activeElement?.tagName,
      replies: document.querySelectorAll(".kn-ai-msg.is-reply").length,
      status: [...document.querySelectorAll(".kn-ai-status")].map((n) => n.textContent),
    }));
    console.error("runText 超时：", JSON.stringify({ instruction, before, state }));
    throw error;
  }
  return waitReply(page);
}

/** 等最后一轮回复生成完（流式输出结束）。 */
async function waitReply(page) {
  await page.waitForFunction(
    () => {
      const list = document.querySelectorAll(".kn-ai-msg.is-reply");
      const last = list[list.length - 1];
      return Boolean(last) && last.getAttribute("data-streaming") !== "true";
    },
    null,
    { timeout: 20000 },
  );
  return page.locator(".kn-ai-msg.is-reply .kn-ai-output").last().innerText();
}

let app = null;
let browser = null;
let page = null;
let previousAi = null;
const previousSettings = existsSync(settingsFile) ? readFileSync(settingsFile) : null;

try {
  // 清场：库、设置文件、报告目录。
  rmSync(vault, { recursive: true, force: true });
  mkdirSync(vault, { recursive: true });
  mkdirSync(reports, { recursive: true });
  writeFileSync(
    notePath,
    [
      "# 测试笔记",
      "",
      "第一段：记忆曲线是间隔重复的核心。",
      "",
      "第二段：选中我，把这段改写一下。",
      "",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(
    referencePath,
    ["# 参考资料", "", "北极星计划是一份年度计划，重点是三件事。", ""].join("\n"),
    "utf8",
  );
  writeFileSync(
    retrievalPath,
    [
      "# 检索资料",
      "",
      "琥珀计划：用本地缓存做离线索引，索引器每五分钟刷新一次。",
      "",
    ].join("\n"),
    "utf8",
  );
  await new Promise((resolve) => server.listen(PORT, "127.0.0.1", resolve));
  const session = await launch();
  app = session.child;
  browser = session.browser;
  page = session.page;
  const errors = session.errors;

  // 写作模型和生图模型分开配：两类各指向同一个 mock 服务，密钥都是 test-key。
  previousAi = await page.evaluate(() => window.__kn.ai.state());
  await page.evaluate(
    ({ baseUrl, secrets }) =>
      window.__kn.ai.settings(
        {
          text: { baseUrl, model: "mock-text" },
          image: { baseUrl, model: "mock-image" },
        },
        secrets,
      ),
    { baseUrl: `http://127.0.0.1:${PORT}/v1`, secrets: { text: "test-key", image: "test-key" } },
  );

  /* ── 拉取模型：不想手打 id，让服务自己报一遍 ── */
  await page.evaluate(() => window.__kn.ai.openSettings());
  await page.waitForSelector(".kn-ai-dialog", { timeout: 5000 });
  const textSection = page.locator('.kn-ai-section[data-kind="text"]');
  const baseUrlInput = textSection.locator('input[placeholder="https://api.openai.com/v1"]');
  // 故意把接口地址写成完整的 /chat/completions：拉列表时要自己剥掉尾巴。
  await baseUrlInput.fill(`http://127.0.0.1:${PORT}/v1/chat/completions`);
  await textSection.locator(".kn-ai-models-bar .kn-btn").click();
  await page.waitForFunction(
    () => /拉到了 \d+ 个模型/.test(document.querySelector(".kn-ai-test")?.textContent ?? ""),
    null,
    { timeout: 15000 },
  );
  const listed = await page.locator("#kn-ai-models-text option").count();
  const listedStatus = (await page.locator(".kn-ai-test").innerText()).trim();
  const modelCalls = metrics.requests.filter((r) => r.url.endsWith("/models")).map((r) => r.url);
  check(
    "拉取模型：服务列的模型进下拉列表",
    listed === MODELS.length && listedStatus.includes(`拉到了 ${MODELS.length} 个模型`),
    `${listed} 个 · ${listedStatus}`,
  );
  check(
    "拉取模型：接口地址贴完整 /chat/completions 也找得到 /models",
    modelCalls.at(-1) === "/v1/models",
    modelCalls.join(", "),
  );
  await page.screenshot({ path: path.join(reports, "ai-models.png") });

  // 服务没有 /models 时明确报错，而不是默默留个空列表。
  await baseUrlInput.fill(`http://127.0.0.1:${PORT}/nope`);
  await textSection.locator(".kn-ai-models-bar .kn-btn").click();
  await page.waitForFunction(
    () => /404/.test(document.querySelector(".kn-ai-test")?.textContent ?? ""),
    null,
    { timeout: 15000 },
  );
  const failedStatus = (await page.locator(".kn-ai-test").innerText()).trim();
  check("拉取模型：接口没有 /models 时给出错误", failedStatus.includes("404"), failedStatus);
  await page.keyboard.press("Escape");
  await page.waitForSelector(".kn-ai-dialog", { state: "detached", timeout: 5000 });

  await page.evaluate((v) => window.__kn.openVaultAt(v), vault);
  await page.evaluate((p) => window.__kn.openFile(p), notePath);
  await page.waitForFunction(
    (want) => window.__kn.getState().active === want && !window.__kn.isSwitching(),
    notePath,
    { timeout: 20000 },
  );
  await page.waitForSelector("#kn-editor .milkdown p", { timeout: 15000 });
  check("打开库和笔记", true);

  /* ── 触发方式 ── */
  await openPanel(page, "shortcut");
  const focused = await waitFor(
    () =>
      page.evaluate(
        () => document.activeElement?.classList.contains("kn-ai-input") ?? false,
      ),
    3000,
  );
  check("Ctrl+J 打开 AI 面板并聚焦输入框", await page.isVisible(".kn-ai-panel") && Boolean(focused));

  await page.keyboard.press("Escape");
  await sleep(200);
  check("Esc 关掉面板", (await page.locator(".kn-ai-panel").count()) === 0);

  await openPanel(page, "fab");
  check("右下角的 AI 按钮也能打开", await page.isVisible(".kn-ai-panel"));
  await page.keyboard.press("Escape");
  await sleep(200);

  /* ── 斜杠命令：/ai ── */
  await page.focus("#kn-editor .ProseMirror");
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/ai");
  await page.waitForSelector(".milkdown-slash-menu", { timeout: 5000 });
  const slashMenuText = await page.locator(".milkdown-slash-menu").innerText();
  check(
    "斜杠菜单里有「AI 写作」",
    slashMenuText.includes("AI 写作"),
    slashMenuText.replace(/\n/g, " / ").slice(0, 60),
  );
  await page.screenshot({ path: path.join(reports, "ai-slash.png") });
  await page.keyboard.press("Enter");
  await page.waitForSelector(".kn-ai-panel", { timeout: 5000 });
  const slashRemoved = await page.evaluate(() => window.__kn.getMarkdown());
  check(
    "选「AI 写作」后 /ai 从正文里删掉并打开面板",
    !slashRemoved.includes("/ai"),
    slashRemoved.slice(-40).replace(/\n/g, " / "),
  );
  await sleep(200);
  const slashVisible = await page
    .locator(".milkdown-slash-menu")
    .isVisible()
    .catch(() => false);
  check("面板打开后斜杠菜单收起来了", !slashVisible, `visible=${slashVisible}`);
  await page.keyboard.press("Escape");
  await sleep(200);

  // 段落中间直接敲 /ai + 空格也能唤起（不必在空段落开头）。
  await page.click('#kn-editor .milkdown p:has-text("记忆曲线")');
  await page.keyboard.press("End");
  await page.keyboard.type(" /ai ");
  await page.waitForSelector(".kn-ai-panel", { timeout: 5000 });
  const inlineMarkdown = await page.evaluate(() => window.__kn.getMarkdown());
  check(
    "段落中间的 /ai + 空格也能唤起，命令文字被删掉",
    !inlineMarkdown.includes("/ai") && (await page.isVisible(".kn-ai-panel")),
    inlineMarkdown.split("\n").find((line) => line.includes("记忆曲线")) ?? "",
  );
  await page.keyboard.press("Escape");
  await sleep(200);

  /* ── 续写并插入 ── */
  await page.focus("#kn-editor .ProseMirror");
  await page.keyboard.press("Control+End");
  await openPanel(page);
  const output = await runText(page, "接着往下写");
  check("生成后在面板里预览", output.includes("这是模型写的一段"), output.replace(/\n/g, " / ").slice(0, 40));

  const lastChat = metrics.requests.filter((r) => r.url.endsWith("/chat/completions")).at(-1);
  check(
    "请求走的是配置里的地址和模型，带上了密钥",
    lastChat?.body?.model === "mock-text" &&
      lastChat?.auth === "Bearer test-key" &&
      JSON.stringify(lastChat?.body?.messages).includes("接着往下写"),
    `${lastChat?.url} model=${lastChat?.body?.model}`,
  );

  /* ── 场景 3：没选中，纯提示词 ── */
  const noSelectionPrompt = String(lastChat?.body?.messages?.at(-1)?.content ?? "");
  check(
    "没选中文字时是纯提示词：不发「选中的内容」",
    !noSelectionPrompt.includes("<选中的内容>") && !noSelectionPrompt.includes("<整篇笔记>"),
    noSelectionPrompt.split("\n")[0],
  );
  check(
    "没选中时带上光标前后的内容，便于接着写",
    noSelectionPrompt.includes("<光标前的内容>") || noSelectionPrompt.includes("<光标后的内容>"),
    noSelectionPrompt.slice(0, 40).replace(/\n/g, " / "),
  );

  await page.locator(".kn-ai-msg.is-reply").last().locator(".kn-ai-actions .kn-btn.is-primary").click();
  await page.waitForFunction(
    () => window.__kn.getMarkdown().includes("这是模型写的一段"),
    null,
    { timeout: 10000 },
  );
  const inserted = await waitFor(() =>
    readFileSync(notePath, "utf8").includes("这是模型写的一段") ? true : null,
  );
  check(
    "生成的内容插入到光标处并落盘，面板留着继续聊",
    Boolean(inserted) && (await page.locator(".kn-ai-panel").isVisible()),
  );

  /* ── 场景 4：整篇上下文 ── */
  await page.focus("#kn-editor .ProseMirror");
  await page.keyboard.press("Control+End");
  await openPanel(page);
  await page.click('.kn-ai-scope:has-text("整篇")');
  check(
    "「整篇」按钮选中后 store 里的范围跟着变",
    (await page.evaluate(() => window.__kn.getState().aiContext.scope)) === "article",
  );
  check(
    "「整篇」时提示里写明整篇字数",
    /整篇《.*?》 \d+ 字/.test(await page.locator(".kn-ai-context").innerText()),
    await page.locator(".kn-ai-context").innerText(),
  );
  await runText(page, "这篇笔记讲了什么？");
  const articleRequest = metrics.requests.filter((r) => r.url.endsWith("/chat/completions")).at(-1);
  // 多轮里正文只附在第一轮上，所以要拼起整串消息来查，不能只看最后一条。
  const articlePrompt = (articleRequest?.body?.messages ?? [])
    .map((message) => (typeof message?.content === "string" ? message.content : ""))
    .join("\n\n");
  check(
    "整篇模式把整篇笔记交给模型（而不是截断的光标前内容）",
    articlePrompt.includes("<整篇笔记>") &&
      articlePrompt.includes("记忆曲线") &&
      articlePrompt.includes("这篇笔记讲了什么"),
    articlePrompt.slice(0, 60).replace(/\n/g, " / "),
  );
  check(
    "整篇模式带上了笔记标题",
    articlePrompt.includes("<笔记标题>") && articlePrompt.includes("测试笔记"),
  );
  await page.keyboard.press("Escape");
  await sleep(200);
  // 快捷指令只在空会话里显示：先把上一场景的对话清掉，下面才点得到「改写」。
  await page.evaluate(() => window.__kn.ai.clearChat());

  /* ── 场景 1：选中文字作为上下文 ── */
  await page.click('#kn-editor .milkdown p:has-text("选中我")');
  await page.keyboard.press("Home");
  await page.keyboard.down("Shift");
  await page.keyboard.press("End");
  await page.keyboard.up("Shift");
  // 选中之后正文上方会浮出「AI」小按钮，点它就带着选区打开面板。
  await page.waitForSelector(".kn-ai-selection", { timeout: 5000 });
  check("选中文字后浮出 AI 按钮", await page.isVisible(".kn-ai-selection"));
  await page.screenshot({ path: path.join(reports, "ai-selection.png") });
  // 按钮点下去之后自己就收起（面板打开），真实点击的鼠标动作会跟这次卸载赛跑；
  // 直接派发 click，验证的是同一段 onClick 逻辑。
  await page.locator(".kn-ai-selection").dispatchEvent("click");
  await page.waitForSelector(".kn-ai-panel", { timeout: 5000 });
  const context = await page.evaluate(() => window.__kn.ai.context());
  check("点悬浮按钮打开面板时记下了选区", context.selection.includes("选中我"), context.selection.slice(0, 20));
  check(
    "有选区时默认范围是「只给选中」",
    (await page.evaluate(() => window.__kn.getState().aiContext.scope)) === "selection" &&
      (await page.locator(".kn-ai-scope.is-active").innerText()) === "只给选中",
  );
  check(
    "面板提示会替换选中内容",
    (await page.locator(".kn-ai-context").innerText()).includes("将替换"),
  );
  check(
    "面板打开后悬浮按钮收起",
    (await page.locator(".kn-ai-selection").count()) === 0,
  );

  // 快捷指令直接开跑，不用再点「生成」。
  await page.click('.kn-ai-chip:has-text("改写")');
  await page.waitForFunction(
    () => document.querySelectorAll(".kn-ai-msg.is-reply").length > 0,
    null,
    { timeout: 20000 },
  );
  const quick = await waitReply(page);
  check("点「改写」直接生成，不用二次确认", quick.includes("改写后的句子"), quick.slice(0, 24));
  const rewriteRequest = metrics.requests.filter((r) => r.url.endsWith("/chat/completions")).at(-1);
  check(
    "改写请求带上了选中的原文",
    JSON.stringify(rewriteRequest?.body?.messages).includes("选中我"),
  );
  await page.locator(".kn-ai-msg.is-reply").last().locator(".kn-ai-actions .kn-btn.is-primary").click();
  await page.waitForFunction(
    () => window.__kn.getMarkdown().includes("改写后的句子"),
    null,
    { timeout: 10000 },
  );
  const replaced = await page.evaluate(() => window.__kn.getMarkdown());
  check(
    "替换掉选中的内容",
    replaced.includes("改写后的句子") && !replaced.includes("选中我"),
    replaced.split("\n").find((line) => line.includes("改写后")) ?? "",
  );

  await page.click("#kn-editor .milkdown p");
  await sleep(300);
  check(
    "选区收起后悬浮按钮消失",
    (await page.locator(".kn-ai-selection").count()) === 0,
  );

  /* ── 多轮对话 ── */
  const chatTurns = () => page.evaluate(() => window.__kn.ai.turns().length);
  const replyTexts = () => page.locator(".kn-ai-msg.is-reply .kn-ai-output").allInnerTexts();
  const lastMessages = () => {
    const req = metrics.requests.filter((r) => r.url.endsWith("/chat/completions")).at(-1);
    return Array.isArray(req?.body?.messages) ? req.body.messages : [];
  };

  // 上一个场景把面板留着没关。先关掉再打开：刚才那轮对话应该还在（存在本地）。
  await page.click('.kn-ai-panel button[aria-label="关闭"]');
  await page.waitForSelector(".kn-ai-panel", { state: "detached", timeout: 5000 });
  await openPanel(page);
  const chatKey = await page.evaluate(() => window.__kn.ai.chatKey());
  const restored = await replyTexts();
  check(
    "关掉面板再打开，刚才的对话还在",
    restored.some((text) => text.includes("改写后的句子")) && Boolean(chatKey),
    `${restored.length} 条回复 · ${chatKey ?? "没有 key"}`,
  );
  check(
    "对话跟着当前笔记存到了本地",
    await page.evaluate((key) => {
      const raw = localStorage.getItem(key);
      return Boolean(raw) && JSON.parse(raw).messages.length >= 2;
    }, chatKey),
    chatKey ?? "",
  );

  // 换一篇笔记：每篇各记各的，不串台。
  const beforeSwitchTurns = await chatTurns();
  await page.evaluate((p) => window.__kn.openFile(p), referencePath);
  await page.waitForFunction(
    (want) => window.__kn.getState().active === want && !window.__kn.isSwitching(),
    referencePath,
    { timeout: 20000 },
  );
  await page.waitForFunction(
    () => window.__kn.ai.messages().length === 0,
    null,
    { timeout: 5000 },
  );
  const otherKey = await page.evaluate(() => window.__kn.ai.chatKey());
  check(
    "切到别的笔记，对话是分开的（新笔记没有旧会话）",
    otherKey !== chatKey && (await page.locator(".kn-ai-msg").count()) === 0,
    otherKey ?? "null",
  );

  await page.evaluate((p) => window.__kn.openFile(p), notePath);
  await page.waitForFunction(
    (want) => window.__kn.getState().active === want && !window.__kn.isSwitching(),
    notePath,
    { timeout: 20000 },
  );
  await page.waitForFunction(
    (count) => window.__kn.ai.turns().length === count && window.__kn.ai.messages().length > 0,
    beforeSwitchTurns,
    { timeout: 5000 },
  );
  check(
    "切回原来那篇，原来的对话又回来了",
    (await replyTexts()).length > 0 && (await chatTurns()) === beforeSwitchTurns,
    `${(await replyTexts()).length} 条回复`,
  );

  // 「清空对话」把页面和本地那份一起删掉，下一问当新会话。
  await page.click(".kn-ai-clear");
  check(
    "清空对话后历史归零、页面回到空状态",
    (await chatTurns()) === 0 && (await page.locator(".kn-ai-msg").count()) === 0,
  );

  check("新开的面板默认是多轮对话", await page.isChecked(".kn-ai-toggle input"));
  const firstReply = await runText(page, "改写一下这段");
  const firstMessages = lastMessages();
  check(
    "第一轮：只发 system + 这一轮，还没有历史",
    firstMessages.length === 2 && firstMessages[0].role === "system",
    firstMessages.map((m) => m.role).join(","),
  );

  // 同一会话里再问一轮：历史里要有上一轮的问和答。
  await runText(page, "再说详细点");
  const secondMessages = lastMessages();
  const roles = secondMessages.map((m) => m.role).join(",");
  const joined = JSON.stringify(secondMessages);
  check(
    "第二轮：把上一轮的问和答一起发过去",
    roles === "system,user,assistant,user" &&
      joined.includes("改写一下这段") &&
      joined.includes(firstReply.slice(0, 12)),
    `${roles} · ${secondMessages.length} 条`,
  );
  check(
    "第二轮：正文上下文不重发，只在第一轮带",
    joined.split("第一段：记忆曲线").length - 1 === 1,
    `出现 ${joined.split("第一段：记忆曲线").length - 1} 次`,
  );
  check(
    "面板里显示这次会话聊过几轮",
    (await page.locator(".kn-ai-rounds").innerText()).includes("已聊"),
    await page.locator(".kn-ai-rounds").innerText(),
  );
  const threadCount = await chatTurns();
  check("对话历史记进 store", threadCount === 4, `${threadCount} 条`);
  await page.screenshot({ path: path.join(reports, "ai-multiturn.png") });

  // 关掉多轮：下一问不带前面任何内容。
  await page.uncheck(".kn-ai-toggle input");
  check(
    "关掉多轮后提示改成单轮",
    (await page.locator(".kn-ai-rounds").innerText()).includes("单轮"),
    await page.locator(".kn-ai-rounds").innerText(),
  );
  await runText(page, "全新的一问");
  const singleMessages = lastMessages();
  const singleJoined = JSON.stringify(singleMessages);
  check(
    "单轮：请求里只有 system + 这一问",
    singleMessages.length === 2 &&
      singleJoined.includes("全新的一问") &&
      !singleJoined.includes("改写一下这段") &&
      !singleJoined.includes("再说详细点"),
    singleMessages.map((m) => m.role).join(","),
  );

  await page.click(".kn-ai-clear");
  check("清空对话后历史归零", (await chatTurns()) === 0);
  await page.check(".kn-ai-toggle input");

  /* ── @ 引用其他笔记 ── */
  await page.click(".kn-ai-input");
  await page.type(".kn-ai-input", "@参");
  await page.waitForSelector(".kn-ai-mention-item", { timeout: 5000 });
  const mentionTitle = await page
    .locator(".kn-ai-mention-item .kn-ai-mention-title")
    .first()
    .innerText();
  check("输入 @ 弹出笔记选择器", mentionTitle === "参考资料", mentionTitle);
  await page.locator(".kn-ai-mention-item").first().click();
  check(
    "选中后写成 @[[标题]] 引用",
    (await page.inputValue(".kn-ai-input")).trim() === "@[[参考资料]]",
    await page.inputValue(".kn-ai-input"),
  );
  await page.type(".kn-ai-input", "说说北极星计划");
  const repliesBeforeRef = await page.locator(".kn-ai-msg.is-reply").count();
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    (count) => document.querySelectorAll(".kn-ai-msg.is-reply").length > count,
    repliesBeforeRef,
    { timeout: 20000 },
  );
  await waitReply(page);
  const refRequest = metrics.requests.filter((r) => r.url.endsWith("/chat/completions")).at(-1);
  const refJoined = JSON.stringify(refRequest?.body?.messages ?? []);
  check(
    "引用笔记的正文跟着这一问一起发给模型",
    refJoined.includes("<引用笔记") &&
      refJoined.includes("北极星计划") &&
      refJoined.includes("参考资料"),
    refJoined.slice(0, 90),
  );
  check(
    "引用在对话里显示成标签，不是原始括号",
    (await page.locator(".kn-ai-msg.is-ask .kn-ai-ref").last().innerText()) === "参考资料",
  );

  /* ── 全库检索：不 @ 也能自己把相关笔记翻出来 ── */
  check(
    "「全库检索」默认开着",
    await page.locator('.kn-ai-toggle', { hasText: "全库检索" }).locator("input").isChecked(),
  );
  // 单轮跑这一组：不让上一轮的引用正文从历史里混进来，只看这一问带没带检索结果。
  await page.evaluate(() => window.__kn.ai.setMultiTurn(false));
  const repliesBeforeSearch = await page.locator(".kn-ai-msg.is-reply").count();
  await page.fill(".kn-ai-input", "琥珀计划用的是什么方案？");
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    (count) => document.querySelectorAll(".kn-ai-msg.is-reply").length > count,
    repliesBeforeSearch,
    { timeout: 20000 },
  );
  await waitReply(page);
  const searchRequest = metrics.requests.filter((r) => r.url.endsWith("/chat/completions")).at(-1);
  const searchJoined = JSON.stringify(searchRequest?.body?.messages ?? []);
  check(
    "全库检索把相关笔记的片段一起交给模型",
    searchJoined.includes("<引用笔记") &&
      searchJoined.includes("检索资料") &&
      searchJoined.includes("本地缓存"),
    searchJoined.slice(0, 120),
  );
  const sourceProbe = await page.evaluate(() => {
    const replies = window.__kn.getState().aiMessages.filter((m) => !m.ask);
    return (replies[replies.length - 1]?.sources ?? []).map((s) => s.title);
  });
  check(
    "检索到的笔记出现在回答的来源里",
    sourceProbe.includes("检索资料"),
    sourceProbe.join(","),
  );
  // 关掉检索：同样的提问不再带那篇笔记，模型只能靠模型自己。
  await page.evaluate(() => window.__kn.ai.setRetrieval(false));
  const repliesNoSearch = await page.locator(".kn-ai-msg.is-reply").count();
  await page.fill(".kn-ai-input", "琥珀计划用的是什么方案？");
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    (count) => document.querySelectorAll(".kn-ai-msg.is-reply").length > count,
    repliesNoSearch,
    { timeout: 20000 },
  );
  await waitReply(page);
  const noSearchRequest = metrics.requests.filter((r) => r.url.endsWith("/chat/completions")).at(-1);
  const noSearchJoined = JSON.stringify(noSearchRequest?.body?.messages ?? []);
  check(
    "关掉全库检索后不再带检索片段",
    !noSearchJoined.includes("检索资料"),
    noSearchJoined.slice(0, 120),
  );
  await page.evaluate(() => window.__kn.ai.setRetrieval(true));
  await page.evaluate(() => window.__kn.ai.setMultiTurn(true));

  // 刷新窗口 ≈ 重启渲染进程：对话还应该在，能接着聊。
  const beforeReload = (await replyTexts()).length;
  const savedKey = await page.evaluate(() => window.__kn.ai.chatKey());
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => Boolean(window.__kn), null, { timeout: 60000 });
  await page.evaluate(() => window.__kn.ready);
  await sleep(500);
  if (!(await page.evaluate(() => window.__kn.getState().docPath))) {
    if (!(await page.evaluate(() => window.__kn.getState().vault))) {
      await page.evaluate((v) => window.__kn.openVaultAt(v), vault);
      await sleep(500);
    }
    await page.evaluate((p) => window.__kn.openFile(p), notePath);
  }
  await page.waitForSelector("#kn-editor .milkdown p", { timeout: 20000 });
  await page.waitForFunction(
    (want) => window.__kn.getState().active === want && !window.__kn.isSwitching(),
    notePath,
    { timeout: 20000 },
  );
  await openPanel(page);
  const afterReload = (await replyTexts()).length;
  const reloadState = await page.evaluate((saved) => {
    const keys = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key && key.startsWith("kn.ai-chat")) keys.push(key);
    }
    return {
      sameKey: window.__kn.ai.chatKey() === saved,
      raw: saved ? (localStorage.getItem(saved) ?? "").length : -1,
      keys,
    };
  }, savedKey);
  check(
    "重启窗口后对话还在，能接着聊",
    reloadState.sameKey && afterReload >= beforeReload,
    `${afterReload} 条回复 · 同 key=${reloadState.sameKey} · 存档 ${reloadState.raw} 字 · 共 ${reloadState.keys.length} 份`,
  );

  await page.keyboard.press("Escape");
  await sleep(200);

  /* ── 停止生成 ── */
  await openPanel(page);
  await page.fill(".kn-ai-input", "慢慢写一段长文，别急着写完");
  await page.keyboard.press("Enter");
  const firstChunk = await waitFor(async () => {
    const text = (await page.locator(".kn-ai-msg.is-reply").last().innerText()).trim();
    return text.includes("第1段") ? text : null;
  }, 6000);
  check("生成中把「发送」换成「停止」", await page.locator(".kn-ai-sendbar .kn-btn.is-stop").isVisible());
  await page.click(".kn-ai-sendbar .kn-btn.is-stop");
  await page.waitForFunction(
    () => !document.querySelector('.kn-ai-msg.is-reply[data-streaming="true"]'),
    null,
    { timeout: 5000 },
  );
  await page.waitForSelector(".kn-ai-sendbar .kn-btn.is-primary", { timeout: 5000 });
  const stoppedText = await page.locator(".kn-ai-msg.is-reply").last().innerText();
  const kept = stoppedText.replace("已停止（保留已生成的部分）", "").trim();
  check(
    "点「停止」中断生成，半截回复留在面板上",
    Boolean(firstChunk) && stoppedText.includes("已停止") && kept.length > 0 && !stoppedText.includes("第8段"),
    `留下 ${kept.length} 字`,
  );
  check("停止后不显示报错", (await page.locator(".kn-ai-status.is-bad").count()) === 0);
  const afterStop = await runText(page, "停止之后还能聊吗");
  check("停止后还能接着对话", afterStop.includes("这是模型写的一段"), afterStop.slice(0, 16));

  /* ── 回答带出处：对得上资料的能点开，编的标未核实 ── */
  const cited = await runText(page, "@[[参考资料]] 标出处，说说重点");
  check("回答里的出处显示成笔记标签", cited.includes("这是带出处的回答"), cited.slice(0, 20));
  const citeChip = page.locator(".kn-ai-msg.is-reply").last().locator(".kn-ai-cite");
  const citeClass = (await citeChip.getAttribute("class")) ?? "";
  check(
    "出处对得上这次资料：可点开",
    (await citeChip.count()) === 1 &&
      (await citeChip.innerText()) === "《参考资料》" &&
      !citeClass.includes("is-unverified"),
    await citeChip.innerText(),
  );
  const citeSources = await page
    .locator(".kn-ai-msg.is-reply")
    .last()
    .locator(".kn-ai-source")
    .allInnerTexts();
  check("回答下面列出本次参考的笔记", citeSources.includes("参考资料"), citeSources.join(","));
  // 保存是 300ms 合并写，刚出完答案可能还没落盘。
  const savedSources = await waitFor(
    () =>
      page.evaluate(() => {
        const key = window.__kn.ai.chatKey();
        const raw = key ? window.localStorage.getItem(key) : null;
        const sources = raw ? (JSON.parse(raw).messages.at(-1)?.sources ?? []) : [];
        return sources.length ? sources : null;
      }),
    4000,
  );
  check(
    "来源跟着对话一起存档",
    Boolean(
      savedSources?.some(
        (item) => item.title === "参考资料" && item.path.endsWith("参考资料.md"),
      ),
    ),
    JSON.stringify(savedSources ?? []).slice(0, 80),
  );

  await runText(page, "编一个出处");
  const fakeChip = page.locator(".kn-ai-msg.is-reply").last().locator(".kn-ai-cite");
  check(
    "编造的出处在界面上标成未核实",
    ((await fakeChip.getAttribute("class")) ?? "").includes("is-unverified"),
    await fakeChip.innerText(),
  );

  /* ── 一键沉淀：存为新笔记 / 追加到本篇 ── */
  const citeReply = page
    .locator(".kn-ai-msg.is-reply")
    .filter({ hasText: "这是带出处的回答" })
    .last();
  const beforeFiles = new Set(readdirSync(vault));
  await citeReply.locator('.kn-btn:has-text("存为笔记")').click();
  const savedName = await waitFor(
    () =>
      readdirSync(vault).find(
        (name) => !beforeFiles.has(name) && name.startsWith("这是带出处的回答"),
      ),
    5000,
  );
  const savedBody = savedName ? readFileSync(path.join(vault, savedName), "utf8") : "";
  check("存为新笔记：文件落在当前笔记旁边", Boolean(savedName), savedName ?? "没找到新文件");
  check(
    "存为新笔记：出处转成 [[链接]]，开头标了 AI 生成",
    savedBody.startsWith("> 由 AI 生成") && savedBody.includes("[[参考资料]]"),
    savedBody.split("\n").slice(0, 2).join(" / "),
  );

  const beforeAppend = await page.evaluate(() => window.__kn.getMarkdown());
  await citeReply.locator('.kn-btn:has-text("追加到本篇")').click();
  const appended = await waitFor(
    () =>
      page.evaluate((prev) => {
        const md = window.__kn.getMarkdown();
        return md !== prev && md.includes("[[参考资料]]") ? md : null;
      }, beforeAppend),
    8000,
  );
  check(
    "追加到本篇：正文末尾多了这段，出处是链接",
    Boolean(appended?.trimEnd().endsWith("[[参考资料]]。")),
    (appended ?? "").slice(-40),
  );
  await page.evaluate(() => window.__kn.flush());

  // 图片请求也能停：假接口慢慢回，生成中点停止。
  await page.fill(".kn-ai-input", "慢慢画一张图");
  await page.click('.kn-ai-sendbar .kn-btn:has-text("配图")');
  await page.waitForSelector(".kn-ai-sendbar .kn-btn.is-stop", { timeout: 5000 });
  await page.click(".kn-ai-sendbar .kn-btn.is-stop");
  await page.waitForFunction(
    () => !document.querySelector('.kn-ai-msg.is-reply[data-streaming="true"]'),
    null,
    { timeout: 5000 },
  );
  const stoppedImage = await page.locator(".kn-ai-msg.is-reply").last().innerText();
  check("图片生成也能中途停止", stoppedImage.includes("已停止生成图片"), stoppedImage.slice(0, 20));

  /* ── 配图 ── */
  await page.focus("#kn-editor .ProseMirror");
  await page.keyboard.press("Control+End");
  await openPanel(page);
  await page.fill(".kn-ai-input", "一只在窗台上的猫");
  const repliesBeforeImage = await page.locator(".kn-ai-msg.is-reply").count();
  await page.click('.kn-ai-sendbar .kn-btn:has-text("配图")');
  await page.waitForFunction(
    (count) => document.querySelectorAll(".kn-ai-msg.is-reply").length > count,
    repliesBeforeImage,
    { timeout: 20000 },
  );
  await waitReply(page);
  await page.waitForFunction(
    () => /!\[[^\]]*\]\(assets\/image-[^)]+\.png\)/.test(window.__kn.getMarkdown()),
    null,
    { timeout: 20000 },
  );
  const assets = readdirSync(path.join(vault, "assets"));
  const markdown = await page.evaluate(() => window.__kn.getMarkdown());
  const imageRequest = metrics.requests.filter((r) => r.url.endsWith("/images/generations")).at(-1);
  check(
    "配图：请求里是图片模型",
    imageRequest?.body?.model === "mock-image" && imageRequest?.body?.prompt === "一只在窗台上的猫",
    JSON.stringify(imageRequest?.body).slice(0, 80),
  );
  check(
    "配图：图片存进 assets/ 并插进正文",
    assets.some((name) => /^image-.*\.png$/.test(name)) && markdown.includes("](assets/image-"),
    assets.join(","),
  );
  // 图片是异步解码的，刚插进去 naturalWidth 还是 0，等它加载完再量。
  const rendered = await waitFor(
    () =>
      page.evaluate(() => {
        const img = [...document.querySelectorAll("#kn-editor img")].at(-1);
        return img && img.naturalWidth > 0
          ? { src: img.getAttribute("src") ?? "", width: img.naturalWidth }
          : null;
      }),
    8000,
  );
  check("配图在编辑器里显示出来", Boolean(rendered), rendered ? "已解码" : "等不到图片加载");

  /* ── 出错时的提示 ── */
  await openPanel(page);
  await runText(page, "fail please");
  const errorText = await waitFor(async () => {
    const text = await page.locator(".kn-ai-status.is-bad").innerText().catch(() => "");
    return text || null;
  }, 15000);
  check(
    "接口报错时把服务给的原因显示出来",
    Boolean(errorText?.includes("Incorrect API key")),
    errorText ?? "没出现错误提示",
  );
  check("出错时面板不关，可以改了再试", await page.isVisible(".kn-ai-panel"));
  await page.screenshot({ path: path.join(reports, "ai-panel.png") });
  await page.keyboard.press("Escape");
  await sleep(200);

  /* ── 整理笔记：摘要 / 待办 / 标签写回 frontmatter ── */
  await openPanel(page);
  const frontmatterBlock = (text) => text.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? "";
  const lineOf = (block, key) =>
    block.split("\n").filter((line) => line.startsWith(`${key}:`)).join("\n");
  const organizeButton = '.kn-ai-sendbar .kn-btn:has-text("整理笔记")';
  const applyButton = '.kn-organize .kn-btn.is-primary:has-text("写回 frontmatter")';
  const beforeOrganize = readFileSync(notePath, "utf8");
  check("整理之前笔记里没有 frontmatter", !beforeOrganize.startsWith("---"));

  organizeReply = ORGANIZE_JSON;
  await page.click(organizeButton);
  await page.waitForSelector('.kn-organize[data-phase="loading"]', { timeout: 5000 });
  check(
    "整理中：卡片显示进度，发送按钮暂时禁用",
    (await page.locator(".kn-organize-status").innerText()).includes("正在读整篇笔记") &&
      (await page.locator(".kn-ai-sendbar .kn-btn.is-primary").isDisabled()),
  );
  await page.waitForSelector('.kn-organize[data-phase="ready"]', { timeout: 20000 });
  const organizeRequest = metrics.requests.filter((r) => r.url.endsWith("/chat/completions")).at(-1);
  const organizeSystem = String(organizeRequest?.body?.messages?.[0]?.content ?? "");
  const organizeUser = String(organizeRequest?.body?.messages?.at(-1)?.content ?? "");
  check(
    "整理请求：整篇正文和标题一起交给模型，不走流式",
    organizeSystem.includes("笔记整理助手") &&
      organizeUser.includes("<笔记标题>") &&
      organizeUser.includes("<笔记正文>") &&
      organizeUser.includes("记忆曲线") &&
      organizeRequest?.body?.stream !== true,
    `${organizeRequest?.body?.model} · 正文 ${organizeUser.length} 字`,
  );
  check(
    "整理结果只进卡片，没往笔记里写任何东西",
    (await page.locator(".kn-organize-summary").inputValue()).includes("记忆曲线") &&
      (await page.locator(".kn-organize-list li").count()) === 2 &&
      (await page.locator(".kn-organize-tag").count()) === 2 &&
      readFileSync(notePath, "utf8") === beforeOrganize,
  );
  await page.screenshot({ path: path.join(reports, "ai-organize.png") });

  // 逐项可改可勾：取消第二条待办和「学习」标签，只把选中的写回去。
  await page.locator(".kn-organize-list li").nth(1).locator("input").uncheck();
  await page.locator('.kn-organize-tag:has-text("#学习")').click();
  await page.click(applyButton);
  await page.waitForSelector(".kn-organize-done", { timeout: 10000 });
  const organized = await waitFor(() => {
    const text = readFileSync(notePath, "utf8");
    return text.startsWith("---") ? text : null;
  }, 8000);
  const firstBlock = frontmatterBlock(organized ?? "");
  check(
    "写回 frontmatter：只写勾选的摘要、待办和标签",
    Boolean(organized) &&
      firstBlock.includes("这篇笔记讲记忆曲线和间隔重复。") &&
      lineOf(firstBlock, "todo").includes("复习记忆曲线") &&
      !lineOf(firstBlock, "todo").includes("改写一下") &&
      lineOf(firstBlock, "tags").includes("记忆") &&
      !lineOf(firstBlock, "tags").includes("学习"),
    firstBlock.replace(/\n/g, " / "),
  );
  check(
    "写回后正文原样保留，编辑器里也能看到 frontmatter",
    Boolean(organized) &&
      organized.includes("第一段：记忆曲线") &&
      organized.includes("这是模型写的一段") &&
      (await page.evaluate(() => window.__kn.getMarkdown())).startsWith("---"),
  );

  // 模型没按格式回：卡片报错，笔记一个字不动。
  organizeReply = "好的，我已经整理完了。";
  await page.click(organizeButton);
  await page.waitForSelector('.kn-organize[data-phase="error"]', { timeout: 20000 });
  const organizeError = await page.locator(".kn-organize .kn-ai-status.is-bad").innerText();
  check(
    "模型没按格式回：卡片报错，笔记一个字没动",
    organizeError.includes("没有按格式") && readFileSync(notePath, "utf8") === organized,
    organizeError,
  );

  // 重试：带 ``` 围栏的 JSON 也能解析；已有的待办和标签标「已有」，摘要提示会覆盖。
  organizeReply = ["```json", ORGANIZE_MERGE_JSON, "```"].join("\n");
  await page.click('.kn-organize .kn-btn:has-text("重试")');
  await page.waitForSelector('.kn-organize[data-phase="ready"]', { timeout: 20000 });
  const hadTags = await page.locator(".kn-organize-tag.is-had").allInnerTexts();
  const hadTodos = await page.locator(".kn-organize-list .kn-organize-had").count();
  check(
    "重试：带围栏的 JSON 能解析，已有的项标成「已有」",
    (await page.locator(".kn-organize-summary").inputValue()) === "新的摘要。" &&
      hadTags.length === 1 &&
      hadTags[0].includes("#记忆") &&
      hadTodos === 1 &&
      (await page.locator(".kn-organize-list li").nth(0).locator("input").isDisabled()) &&
      !(await page.locator(".kn-organize-list li").nth(1).locator("input").isDisabled()) &&
      (await page.locator(".kn-organize-note").innerText()).includes("会覆盖"),
    `${hadTags.join(",")} · 待办已有 ${hadTodos} 条`,
  );
  await page.click(applyButton);
  await page.waitForSelector(".kn-organize-done", { timeout: 10000 });
  const merged = await waitFor(() => {
    const text = readFileSync(notePath, "utf8");
    return text.includes("新的摘要。") ? text : null;
  }, 8000);
  const mergedBlock = frontmatterBlock(merged ?? "");
  check(
    "已有 frontmatter 时是合并：摘要覆盖，待办和标签取并集且不重复",
    Boolean(merged) &&
      mergedBlock.includes("新的摘要。") &&
      !mergedBlock.includes("这篇笔记讲记忆曲线和间隔重复。") &&
      lineOf(mergedBlock, "todo").includes("复习记忆曲线") &&
      lineOf(mergedBlock, "todo").includes("新待办") &&
      (lineOf(mergedBlock, "todo").match(/复习记忆曲线/g) ?? []).length === 1 &&
      (lineOf(mergedBlock, "tags").match(/记忆/g) ?? []).length === 1 &&
      lineOf(mergedBlock, "tags").includes("新标签"),
    mergedBlock.replace(/\n/g, " / "),
  );

  // 再整理一遍：这次 frontmatter 里都已经有了，不该重复写。
  await page.click(organizeButton);
  await page.waitForSelector('.kn-organize[data-phase="ready"]', { timeout: 20000 });
  await page.click(applyButton);
  await sleep(800);
  check(
    "内容都已在 frontmatter 里：不重复写，卡片停在待确认",
    readFileSync(notePath, "utf8") === merged &&
      (await page.locator('.kn-organize[data-phase="ready"]').count()) === 1,
  );

  // 整理途中换笔记：这次结果作废，不会冒到另一篇的卡片上。
  const noteBeforeSwitch = readFileSync(notePath, "utf8");
  const refBeforeSwitch = readFileSync(referencePath, "utf8");
  await page.click(organizeButton);
  await page.waitForSelector('.kn-organize[data-phase="loading"]', { timeout: 5000 });
  await page.evaluate((p) => window.__kn.openFile(p), referencePath);
  await page.waitForFunction(
    (want) => window.__kn.getState().active === want && !window.__kn.isSwitching(),
    referencePath,
    { timeout: 20000 },
  );
  await sleep(1500);
  check(
    "整理途中换笔记：结果作废，两篇笔记都没被动过",
    (await page.locator(".kn-organize").count()) === 0 &&
      readFileSync(notePath, "utf8") === noteBeforeSwitch &&
      readFileSync(referencePath, "utf8") === refBeforeSwitch,
  );

  // 切回原来的笔记，面板里的对话还在，后面接着测设置。
  await page.evaluate((p) => window.__kn.openFile(p), notePath);
  await page.waitForFunction(
    (want) => window.__kn.getState().active === want && !window.__kn.isSwitching(),
    notePath,
    { timeout: 20000 },
  );
  await openPanel(page);
  await page.waitForFunction(
    () => document.querySelectorAll(".kn-ai-msg.is-reply").length > 0,
    null,
    { timeout: 5000 },
  );
  await page.keyboard.press("Escape");
  await sleep(200);

  /* ── 设置对话框 ── */
  await page.click('button[aria-label="更多"]');
  await page.click('.kn-menu.is-right .kn-menu-item:has-text("AI 设置")');
  await page.waitForSelector(".kn-ai-dialog", { timeout: 5000 });
  const fields = await page.evaluate(() => {
    const section = (kind) =>
      document.querySelector(`.kn-ai-section[data-kind="${kind}"]`);
    const inputs = (el) => [...(el?.querySelectorAll(".kn-dialog-input") ?? [])];
    const text = inputs(section("text"));
    const image = inputs(section("image"));
    return {
      textBase: text[0]?.value,
      textKey: text[1]?.value,
      textModel: text[2]?.value,
      imageBase: image[0]?.value,
      imageModel: image[2]?.value,
      presets: document.querySelectorAll(".kn-ai-preset").length,
    };
  });
  check(
    "设置对话框里是保存过的配置",
    fields.textBase === `http://127.0.0.1:${PORT}/v1` &&
      fields.textKey === "test-key" &&
      fields.textModel === "mock-text" &&
      fields.imageModel === "mock-image" &&
      fields.presets >= 5,
    JSON.stringify({ ...fields, textKey: "***" }),
  );

  await page.click('.kn-ai-dialog .kn-btn:has-text("测试写作连接")');
  const testOk = await waitFor(async () => {
    const text = await page.locator(".kn-ai-test-text.is-ok").innerText().catch(() => "");
    return text || null;
  }, 15000);
  check("测试写作连接能用", Boolean(testOk), testOk ?? "没显示成功");

  // 只改写作模型，生图那一栏保持不动：两类配置互不影响。
  await textSection.locator('input[list="kn-ai-models-text"]').fill("mock-text-2");
  await page.screenshot({ path: path.join(reports, "ai-settings.png") });
  await page.click('.kn-ai-dialog .kn-btn.is-primary:has-text("保存")');
  await sleep(600);
  const saved = JSON.parse(readFileSync(settingsFile, "utf8"));
  check(
    "保存后两类模型分开写进设置文件，密钥不进设置文件",
    saved.ai?.text?.model === "mock-text-2" &&
      saved.ai?.text?.baseUrl === `http://127.0.0.1:${PORT}/v1` &&
      saved.ai?.image?.model === "mock-image" &&
      saved.ai?.apiKey === undefined &&
      saved.ai?.baseUrl === undefined,
    JSON.stringify(saved.ai),
  );
  const stateAfter = await getState(page);
  check("store 里的配置同步更新", stateAfter.ai.text.model === "mock-text-2");

  /* ── 点出处跳转（放最后：会切到另一篇笔记） ── */
  await openPanel(page);
  // 只点「对得上资料」的那种（button）；编出来的出处是 span，点不动也不该跳。
  const jumpChip = page.locator("button.kn-ai-cite").last();
  await jumpChip.click();
  const jumped = await waitFor(
    () => page.evaluate((want) => window.__kn.getState().active === want, referencePath),
    8000,
  );
  check(
    "点回答里的出处能跳到那篇笔记",
    Boolean(jumped),
    await page.evaluate(() => window.__kn.getState().active),
  );

  const dirtyErrors = errors.filter((text) => !/favicon/.test(text));
  check("全程控制台没有报错", dirtyErrors.length === 0, dirtyErrors.slice(0, 2).join(" | ") || "0 条");

  await page.screenshot({ path: path.join(reports, "ai-result.png") });
} finally {
  if (page && previousAi) {
    await page.evaluate((state) => window.__kn.ai.settings(state.settings, state.secrets), previousAi).catch(() => {});
  }
  if (browser) await browser.close().catch(() => {});
  if (app) {
    spawn("taskkill", ["/pid", String(app.pid), "/T", "/F"], {
      shell: true,
      stdio: "ignore",
    });
  }
  if (app) await new Promise((resolve) => setTimeout(resolve, 300));
  if (previousSettings === null) {
    if (existsSync(settingsFile)) unlinkSync(settingsFile);
  } else {
    mkdirSync(path.dirname(settingsFile), { recursive: true });
    writeFileSync(settingsFile, previousSettings);
  }
  server.close();
}

const failed = results.filter((r) => !r.ok);
const report = {
  milestone: "AI",
  ranAt: new Date().toISOString(),
  vault,
  total: results.length,
  passed: results.length - failed.length,
  failed: failed.length,
  checks: results,
  metrics: { requests: metrics.requests.map((r) => ({ url: r.url, model: r.body?.model })) },
};
mkdirSync(reports, { recursive: true });
writeFileSync(path.join(reports, "ai-report.json"), JSON.stringify(report, null, 2), "utf8");
console.log(`\n${report.passed}/${report.total} 通过`);
if (failed.length) {
  console.log("失败项：");
  for (const item of failed) console.log(`  - ${item.name}  ${item.detail ?? ""}`);
}
console.log(`报告：${path.join(reports, "ai-report.json")}`);
process.exit(failed.length ? 1 : 0);
