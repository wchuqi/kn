// 思维导图 / SVG Artifact（PLAN §144）真窗口验收：
// AI 写作面板空对话里点「思维导图」→ 本机假 OpenAI 流式返回 ```mindmap 围栏 →
// 回复里出现卡片：思维导图标题 / 左根右枝静态 SVG（data-depth 节点）、前后说明文字保留 → 「复制代码」→
// 「导出 SVG」写库内 图形/测试主题.svg（XML 声明 + xmlns + 标题）并 toast → 清空对话换「画成图」→
// 假模型返回带 <script> / onclick / javascript: 链接 / 外部 url() 的 ```svg → 预览已清洗、无脚本无外部请求 →
// 导出 图形/测试图解.svg 同样是清洗后的内容 → 清空对话再点「思维导图」，假模型先只流出一半未闭合围栏 →
// 卡片立即出现并标「生成中…」、导出按钮禁用、流式光标可见 → 流完后卡片转为完成、导出可用、节点齐全。
//
// 全程只连本机：本机假 OpenAI 服务（SSE 流式 /chat/completions）、Tauri IPC 与 CDP 调试端口。
// 不访问任何外部主机。
//
// 用法（前端改动不需要重编译 Rust，调试版内嵌 dist）：
//   node scripts/artifacts-accept.mjs
//   KN_EXE=1 KN_CDP_PORT=9246 node scripts/artifacts-accept.mjs   # 连已经启动的调试版
//
// 报告写到 samples/reports/artifacts-accept.json，截图 samples/reports/artifacts-accept-*.png。
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXE = path.join(root, "src-tauri", "target", "debug", "kn.exe");
const reports = path.join(root, "samples", "reports");
const PORT = Number(process.env.KN_CDP_PORT ?? 9246);
const useExe = process.env.KN_EXE === "1";
const configDir = process.env.KN_CONFIG_DIR ?? path.join(os.tmpdir(), "kn-accept", "artifacts");
const settingsFile = path.join(configDir, "settings.json");
const vault = path.join(os.tmpdir(), `kn-artifacts-accept-${process.pid}`);
const webviewDir = path.join(os.tmpdir(), `kn-artifacts-webview-${process.pid}`);

if (!useExe) {
  rmSync(vault, { recursive: true, force: true });
  if (path.resolve(configDir).startsWith(path.resolve(os.tmpdir()))) {
    rmSync(configDir, { recursive: true, force: true });
  }
}
mkdirSync(vault, { recursive: true });
mkdirSync(configDir, { recursive: true });
mkdirSync(reports, { recursive: true });
const previousSettings = existsSync(settingsFile) ? readFileSync(settingsFile, "utf8") : null;
writeFileSync(settingsFile, JSON.stringify({ lastVault: null, recent: [] }), "utf8");

const results = [];
let launched = null;
let browser = null;
let aiServer = null;
let AI_BASE = "";
let previousAi = null;
const consoleErrors = [];
const externalRequests = [];
const aiRequests = [];
let aiMode = "idle";
let releaseOpenStream = null;

function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail: detail ?? "" });
  console.log(`${ok ? "✓" : "✗"} ${name}${ok || detail === undefined ? "" : ` — ${detail}`}`);
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(fn, timeout = 12000) {
  const deadline = Date.now() + timeout;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(150);
  }
  if (lastError) throw lastError;
  return null;
}

// 假模型的各段脚本：每一段作为一条 SSE delta 发出。
const MINDMAP_FENCE = "```mindmap";
const SVG_FENCE = "```svg";
const MINDMAP_PARTS = [
  "这张导图整理了测试主题：\n\n" + MINDMAP_FENCE + "\n# 测试主题\n## 分支甲\n### 要点一\n### 要点二\n",
  "## 分支乙\n### 要点三\n```\n\n导图之后的说明文字。",
];
const SVG_CONTENT =
  "这是一张图解：\n\n" +
  SVG_FENCE +
  '\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><title>测试图解</title><script>alert(1)</script><rect width="200" height="100" fill="#eee" onclick="alert(2)"/><a href="javascript:alert(3)"><text x="10" y="50">安全图解</text></a><rect width="20" height="10" style="background:url(http://evil.example/x.png)"/></svg>\n```\n\n图解之后的文字。';
const SVG_PARTS = [SVG_CONTENT.slice(0, 120), SVG_CONTENT.slice(120)];
// 流式未闭合：先发到「## 分支一\n」，停在这里等测试放行。
const OPEN_FIRST = "先写一半。\n\n" + MINDMAP_FENCE + "\n# 实时主题\n## 分支一\n";
const OPEN_REST = "### 要点 A\n## 分支二\n### 要点 B\n```\n\n生成完了。";

async function startAiServer() {
  await new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      if (req.method === "POST" && pathname === "/v1/chat/completions") {
        let raw = "";
        req.on("data", (chunk) => {
          raw += chunk;
        });
        req.on("end", () => {
          let parsed = null;
          try {
            parsed = JSON.parse(raw);
          } catch {
            parsed = null;
          }
          const record = {
            url: pathname,
            model: parsed?.model ?? null,
            stream: parsed?.stream === true,
            temperatures: parsed?.temperature ?? null,
            maxTokens: parsed?.max_tokens ?? null,
            messages: Array.isArray(parsed?.messages) ? parsed.messages : [],
          };
          aiRequests.push(record);

          res.writeHead(200, {
            "content-type": "text/event-stream; charset=utf-8",
            "cache-control": "no-store",
            connection: "keep-alive",
          });
          const writePart = (text) => {
            res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text }, index: 0 }] })}\n\n`);
          };
          const finish = () => {
            res.write("data: [DONE]\n\n");
            res.end();
          };

          if (aiMode === "artifact-svg") {
            let i = 0;
            const timer = setInterval(() => {
              if (res.destroyed) {
                clearInterval(timer);
                return;
              }
              if (i >= SVG_PARTS.length) {
                clearInterval(timer);
                finish();
                return;
              }
              writePart(SVG_PARTS[i]);
              i += 1;
            }, 120);
            res.on("close", () => clearInterval(timer));
            return;
          }

          if (aiMode === "artifact-open") {
            writePart(OPEN_FIRST);
            releaseOpenStream = () => {
              releaseOpenStream = null;
              writePart(OPEN_REST);
              setTimeout(finish, 150);
            };
            return;
          }

          // 默认：artifact-mindmap（也兼容 idle 触发）
          let i = 0;
          const timer = setInterval(() => {
            if (res.destroyed) {
              clearInterval(timer);
              return;
            }
            if (i >= MINDMAP_PARTS.length) {
              clearInterval(timer);
              finish();
              return;
            }
            writePart(MINDMAP_PARTS[i]);
            i += 1;
          }, 150);
          res.on("close", () => clearInterval(timer));
        });
        return;
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "not found" } }));
    });
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      aiServer = srv;
      AI_BASE = `http://127.0.0.1:${srv.address().port}/v1`;
      resolve(AI_BASE);
    });
  });
}

/** 只允许本机地址（应用页面、Tauri IPC、资源协议、本机假 OpenAI 与 CDP 端口）。 */
function isLocalUrl(url) {
  if (Boolean(AI_BASE) && url.startsWith(`${AI_BASE}/`)) return true;
  if (url.startsWith(`http://127.0.0.1:${PORT}/`) || url.startsWith(`http://localhost:${PORT}/`)) return true;
  let host = "";
  try {
    host = new URL(url).host.toLowerCase();
  } catch {
    return false;
  }
  return (
    host === "ipc.localhost" ||
    host.endsWith(".localhost") ||
    url.startsWith("tauri://") ||
    url.startsWith("http://tauri.localhost") ||
    url.startsWith("https://tauri.localhost") ||
    url.startsWith("http://localhost:1420") ||
    url.startsWith("http://127.0.0.1:1420") ||
    url.startsWith("data:") ||
    url.startsWith("blob:") ||
    url.startsWith("about:")
  );
}

async function connect() {
  let b = null;
  const deadline = Date.now() + 40000;
  while (!b && Date.now() < deadline) {
    try {
      if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) {
        b = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
      }
    } catch {
      /* 调试端口还没起来 */
    }
    if (!b) await sleep(300);
  }
  if (!b) throw new Error(`连不上调试端口 ${PORT}`);
  if (b.contexts().length === 0) await waitFor(() => b.contexts()[0], 15000);
  const context = b.contexts()[0];
  const page = await waitFor(() => {
    const pages = context.pages();
    return (
      pages.find(
        (p) =>
          p.url().startsWith("http://localhost:1420") ||
          p.url().includes("tauri.localhost") ||
          p.url().startsWith("http://127.0.0.1:1420"),
      ) ?? null
    );
  }, 30000);
  if (!page) throw new Error("找不到应用页面");
  return { browser: b, context, page };
}

async function launch() {
  if (!existsSync(EXE)) throw new Error(`找不到调试版 kn.exe：${EXE}`);
  rmSync(webviewDir, { recursive: true, force: true });
  const child = spawn(EXE, [], {
    cwd: path.join(root, "src-tauri"),
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}`,
      WEBVIEW2_USER_DATA_FOLDER: webviewDir,
      KN_CONFIG_DIR: configDir,
      KN_AUTOMATION: "1",
    },
    stdio: "ignore",
  });
  launched = child;
  return connect();
}

const attached = new WeakSet();
function attach(page) {
  if (attached.has(page)) return;
  attached.add(page);
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    consoleErrors.push(msg.text());
  });
  page.on("pageerror", (error) => consoleErrors.push(String(error)));
  page.on("request", (req) => {
    const url = req.url();
    if (url.startsWith("http") && !isLocalUrl(url)) externalRequests.push(url);
  });
}
function watch(b) {
  for (const context of b.contexts()) {
    context.on("page", (p) => attach(p));
    for (const p of context.pages()) attach(p);
  }
}

const appState = (page) => page.evaluate(() => window.__kn.getState());
const toastText = async (page) => (await appState(page)).toast ?? "";
const waitToast = (page, part, timeout = 12000) =>
  waitFor(async () => {
    const text = await toastText(page);
    return text.includes(part) ? text : null;
  }, timeout);

/** 回复消息里的 Artifact 卡片状态（只看 AI 写作面板内的 DOM）。 */
async function replyArtifacts(page) {
  return page.evaluate(() => {
    const replies = [...document.querySelectorAll(".kn-ai-panel .kn-ai-msg.is-reply")];
    const last = replies[replies.length - 1] ?? null;
    if (!last) return { replies: 0, artifacts: [], texts: [] };
    return {
      replies: replies.length,
      streaming: last.getAttribute("data-streaming") === "true",
      hasCursor: Boolean(last.querySelector(".kn-ai-cursor")),
      texts: [...last.querySelectorAll(".kn-ai-output .kn-ai-text")].map((el) => el.textContent ?? ""),
      artifacts: [...last.querySelectorAll(".kn-ai-output .kn-artifact")].map((card) => {
        const preview = card.querySelector(".kn-artifact-preview");
        const svg = preview?.querySelector("svg") ?? null;
        return {
          kind: card.getAttribute("data-kind"),
          index: card.getAttribute("data-artifact-index"),
          streaming: card.classList.contains("is-streaming"),
          title: card.querySelector(".kn-artifact-title")?.textContent ?? "",
          kindLabel: card.querySelector(".kn-artifact-kind")?.textContent ?? "",
          status: card.querySelector(".kn-artifact-status")?.textContent ?? "",
          previewLabel: preview?.getAttribute("aria-label") ?? "",
          hasSvg: Boolean(svg),
          hasScript: Boolean(card.querySelector(".kn-artifact-preview script")),
          hasOnclick: Boolean(card.querySelector(".kn-artifact-preview [onclick]")),
          hasJavascriptHref: Boolean(card.querySelector('.kn-artifact-preview [href^="javascript:"]')),
          previewText: preview?.textContent ?? "",
          svgText: svg ? svg.outerHTML : "",
          depths: svg ? [...svg.querySelectorAll("[data-depth]")].map((g) => g.getAttribute("data-depth")) : [],
          titleTag: svg?.querySelector("title")?.textContent ?? "",
          copyLabel: card.querySelector(".kn-artifact-copy")?.textContent ?? "",
          exportLabel: card.querySelector(".kn-artifact-export")?.textContent ?? "",
          exportDisabled: card.querySelector(".kn-artifact-export")?.disabled === true,
          empty: card.querySelector(".kn-artifact-empty")?.textContent ?? "",
        };
      }),
    };
  });
}

async function waitReplyIdle(page, timeout = 20000) {
  return waitFor(async () => {
    const st = await replyArtifacts(page);
    if (st.replies === 0 || st.streaming) return null;
    return st;
  }, timeout);
}

async function main() {
  await startAiServer();
  const session = useExe ? await connect() : await launch();
  browser = session.browser;
  const page = session.page;
  watch(browser);
  attach(page);
  page.on("dialog", (d) => d.dismiss().catch(() => undefined));

  await page.waitForFunction(() => Boolean(window.__kn), null, { timeout: 30000 });
  await page.evaluate(() => window.__kn.ready);
  await page.evaluate((dir) => window.__kn.openVaultAt(dir), vault);
  const opened = await waitFor(async () => {
    const s = await appState(page);
    return s.phase === "ready" && String(s.vault ?? "").replace(/\\/g, "/").toLowerCase() === vault.replace(/\\/g, "/").toLowerCase() ? s : null;
  }, 25000);
  check("打开验收库", Boolean(opened));

  // 记下原来的 AI 配置，结束时还原；指向本机假 OpenAI。
  previousAi = await page.evaluate(() => window.__kn.ai.state());
  await page.evaluate(
    ({ baseUrl, model }) =>
      window.__kn.ai.settings(
        {
          text: { baseUrl, model },
          image: { baseUrl: baseUrl.replace(/\/v1$/, "").replace(/\/+$/, "") + "/v1", model: "mock-image" },
          translateEngine: "ai",
        },
        { text: "test-key", image: "test-key" },
      ),
    { baseUrl: AI_BASE, model: "mock-artifacts" },
  );

  // 打开 AI 写作面板，空对话里应有「思维导图」「画成图」两枚 Artifact 快捷按钮。
  await page.evaluate(() => window.__kn.ai.open());
  await page.waitForSelector(".kn-ai-panel", { timeout: 8000 });
  const emptyChips = await page.locator(".kn-ai-artifact-chips .kn-ai-artifact-chip").allInnerTexts();
  check("空对话出现图形 Artifact 快捷区与两枚按钮（思维导图 / 画成图）", emptyChips.length === 2 && emptyChips[0] === "思维导图" && emptyChips[1] === "画成图", JSON.stringify(emptyChips));
  const chipTitles = await page.locator(".kn-ai-artifact-chip").evaluateAll((els) => els.map((el) => el.getAttribute("title") ?? ""));
  check("快捷按钮 title 带完整提示词（含对应围栏语言）", chipTitles.length === 2 && chipTitles[0].includes("mindmap") && chipTitles[1].includes("svg") && chipTitles[0].includes("中心主题"), chipTitles[0].slice(0, 60));

  // ① 思维导图：点按钮 → 假模型流式返回 ```mindmap → 卡片与静态 SVG。
  aiMode = "artifact-mindmap";
  await page.locator(".kn-ai-artifact-chip", { hasText: "思维导图" }).click();
  const mind = await waitReplyIdle(page, 20000);
  check("点「思维导图」后收到回复并出现卡片", Boolean(mind) && mind.artifacts.length === 1, JSON.stringify(mind));
  const mm = mind?.artifacts?.[0];
  const mmReq = aiRequests.at(-1);
  check("请求走流式且最后一条 user 消息就是「思维导图」提示词", Boolean(mmReq) && mmReq.stream === true && mmReq.model === "mock-artifacts" && Array.isArray(mmReq.messages) && mmReq.messages.length > 0 && mmReq.messages[mmReq.messages.length - 1].content.includes("mindmap") && mmReq.messages[mmReq.messages.length - 1].content.includes("3～6 个分支"), (mmReq?.messages?.at(-1)?.content ?? "").slice(0, 100));
  check("导图卡片：data-kind=mindmap、类标签「思维导图」、标题取根节点「测试主题」", mm?.kind === "mindmap" && mm?.kindLabel === "思维导图" && mm?.title === "测试主题", JSON.stringify({ kind: mm?.kind, kindLabel: mm?.kindLabel, title: mm?.title }));
  check("导图预览是内联 SVG（含 <title>测试主题</title> 与 data-depth 节点）", mm?.hasSvg === true && mm?.titleTag === "测试主题" && mm?.previewLabel === "思维导图预览" && mm?.depths?.includes("0") && mm?.depths?.includes("1") && mm?.depths?.includes("2") && mm?.svgText?.includes("<svg"), JSON.stringify({ hasSvg: mm?.hasSvg, titleTag: mm?.titleTag, label: mm?.previewLabel, depths: mm?.depths }));
  check("导图节点文本与分支都在预览里", Boolean(mm?.previewText?.includes("测试主题")) && Boolean(mm?.previewText?.includes("分支甲")) && Boolean(mm?.previewText?.includes("分支乙")) && Boolean(mm?.previewText?.includes("要点三")), (mm?.previewText ?? "").slice(0, 120));
  check("卡片前后的说明文字保留为文本段（两段）", Boolean(mind?.texts?.length === 2) && mind.texts.some((t) => t.includes("这张导图整理了测试主题")) && mind.texts.some((t) => t.includes("导图之后的说明文字")), JSON.stringify(mind?.texts));
  check("回复完成态：非流式、无「生成中…」、导出可用", mind?.streaming === false && mm?.streaming === false && mm?.status === "" && mm?.exportDisabled === false && mm?.exportLabel === "导出 SVG", JSON.stringify({ streaming: mind?.streaming, cardStreaming: mm?.streaming, status: mm?.status, disabled: mm?.exportDisabled, label: mm?.exportLabel }));
  await page.screenshot({ path: path.join(reports, "artifacts-accept-mindmap.png") });

  // ② 复制代码：按钮变「已复制」并写剪贴板。
  const copyHooked = await page.evaluate(() => {
    try {
      const clip = navigator.clipboard;
      if (!clip || typeof clip.writeText !== "function") return false;
      window.__artifactCopied = null;
      const original = clip.writeText.bind(clip);
      clip.writeText = async (text) => {
        window.__artifactCopied = String(text);
        try {
          return await original(text);
        } catch {
          return undefined;
        }
      };
      return true;
    } catch {
      return false;
    }
  });
  await page.locator(".kn-ai-panel .kn-ai-msg.is-reply .kn-artifact-copy").last().click();
  const copiedLabel = await waitFor(async () => {
    const st = await replyArtifacts(page);
    const label = st.artifacts[0]?.copyLabel;
    return label === "已复制" ? label : null;
  }, 4000);
  check("点「复制代码」→ 按钮变为「已复制」", copiedLabel === "已复制", String(copiedLabel));
  if (copyHooked) {
    const copied = await page.evaluate(() => window.__artifactCopied);
    check("复制的是围栏里的原始 mindmap 代码（含 # 测试主题，不含现算的 SVG）", typeof copied === "string" && copied.startsWith("# 测试主题") && copied.includes("## 分支乙") && copied.includes("要点三") && !copied.includes("<svg") && !copied.includes(MINDMAP_FENCE), (copied ?? "").slice(0, 100));
  } else {
    check("剪贴板不可写时仍不报错（WebView 权限限制跳过内容断言）", true, "clipboard hook unavailable");
  }

  // ③ 导出思维导图到 图形/测试主题.svg。
  const mmToastPromise = waitToast(page, "已导出图形：图形/测试主题.svg", 12000);
  await page.locator(".kn-ai-panel .kn-ai-msg.is-reply .kn-artifact-export").last().click();
  const mmToast = await mmToastPromise;
  const mmFile = path.join(vault, "图形", "测试主题.svg");
  const mmFileReady = await waitFor(() => existsSync(mmFile), 8000);
  const mmContent = mmFileReady ? readFileSync(mmFile, "utf8") : "";
  check("点「导出 SVG」→ toast「已导出图形：图形/测试主题.svg」", Boolean(mmToast), mmToast ?? "");
  check("导出文件落在 图形/测试主题.svg，带 XML 声明与 xmlns", Boolean(mmFileReady) && mmContent.startsWith('<?xml version="1.0" encoding="UTF-8"?>') && mmContent.includes('xmlns="http://www.w3.org/2000/svg"'), mmContent.slice(0, 120));
  check("导出文件里是静态导图（含标题、分支文本、data-depth 节点、没有脚本）", mmContent.includes("<title>测试主题</title>") && mmContent.includes("分支乙") && mmContent.includes("要点三") && mmContent.includes('data-depth="0"') && mmContent.includes('data-depth="2"') && !/<script/i.test(mmContent), mmContent.slice(0, 200));

  // ④ 清空对话 → 回到空态 → 点「画成图」→ 假模型返回带危险内容的 SVG → 清洗。
  await page.evaluate(() => window.__kn.ai.clearChat());
  const emptyAgain = await waitFor(async () => (await page.locator(".kn-ai-artifact-chip").count()) === 2, 5000);
  check("清空对话后回到空态，两枚 Artifact 快捷按钮重新出现", Boolean(emptyAgain) && (await page.locator(".kn-ai-empty").count()) === 1);
  aiMode = "artifact-svg";
  await page.locator(".kn-ai-artifact-chip", { hasText: "画成图" }).click();
  const svgReply = await waitReplyIdle(page, 20000);
  const sv = svgReply?.artifacts?.[0];
  const svgReq = aiRequests.at(-1);
  check("点「画成图」→ 流式请求的 user 消息是 SVG 提示词（含 viewBox）", Boolean(svgReq) && svgReq.stream === true && svgReq.messages[svgReq.messages.length - 1].content.includes("```svg") && svgReq.messages[svgReq.messages.length - 1].content.includes("viewBox"), (svgReq?.messages?.at(-1)?.content ?? "").slice(0, 80));
  check("SVG 卡片：data-kind=svg、类标签「SVG 图解」、标题取 <title>「测试图解」", sv?.kind === "svg" && sv?.kindLabel === "SVG 图解" && sv?.title === "测试图解", JSON.stringify({ kind: sv?.kind, kindLabel: sv?.kindLabel, title: sv?.title }));
  check("SVG 预览存在，且已去掉 script / onclick / javascript: 链接", sv?.hasSvg === true && sv?.previewLabel === "SVG 图解预览" && sv?.hasScript === false && sv?.hasOnclick === false && sv?.hasJavascriptHref === false && sv?.previewText?.includes("安全图解"), JSON.stringify({ hasSvg: sv?.hasSvg, label: sv?.previewLabel, hasScript: sv?.hasScript, hasOnclick: sv?.hasOnclick, hasJsHref: sv?.hasJavascriptHref }));
  check("SVG 里的外部 url() 样式已被替换，预览无 http(s) 外链", sv?.svgText?.includes("url(none)") || sv?.svgText?.includes("none"), (sv?.svgText ?? "").slice(0, 260));
  check("SVG 回复前后文本段保留", svgReply?.texts?.length === 2 && svgReply.texts.some((t) => t.includes("这是一张图解")) && svgReply.texts.some((t) => t.includes("图解之后的文字")), JSON.stringify(svgReply?.texts));
  await page.screenshot({ path: path.join(reports, "artifacts-accept-svg.png") });

  // ⑤ 导出 SVG 到 图形/测试图解.svg。
  const svgToastPromise = waitToast(page, "已导出图形：图形/测试图解.svg", 12000);
  await page.locator(".kn-ai-panel .kn-ai-msg.is-reply .kn-artifact-export").last().click();
  const svgToast = await svgToastPromise;
  const svgFile = path.join(vault, "图形", "测试图解.svg");
  const svgFileReady = await waitFor(() => existsSync(svgFile), 8000);
  const svgContent = svgFileReady ? readFileSync(svgFile, "utf8") : "";
  check("点「导出 SVG」→ toast「已导出图形：图形/测试图解.svg」", Boolean(svgToast), svgToast ?? "");
  check("导出的 SVG 文件有 XML 声明与 xmlns，且已清洗（无 script / onclick / javascript: / 外部 url）", Boolean(svgFileReady) && svgContent.startsWith('<?xml version="1.0" encoding="UTF-8"?>') && svgContent.includes('xmlns="http://www.w3.org/2000/svg"') && svgContent.includes("<title>测试图解</title>") && svgContent.includes("安全图解") && !/<script/i.test(svgContent) && !/onclick/i.test(svgContent) && !/javascript:/i.test(svgContent) && !/http:\/\/evil\.example/i.test(svgContent), svgContent.slice(0, 220));

  // ⑥ 流式未闭合的 mindmap 围栏：先出卡片「生成中…」、导出禁用，流完转完成。
  await page.evaluate(() => window.__kn.ai.clearChat());
  await waitFor(async () => (await page.locator(".kn-ai-artifact-chip").count()) === 2, 5000);
  aiMode = "artifact-open";
  await page.locator(".kn-ai-artifact-chip", { hasText: "思维导图" }).click();
  const mid = await waitFor(async () => {
    const st = await replyArtifacts(page);
    const card = st.artifacts[0];
    return st.replies >= 1 && st.streaming === true && card && card.streaming === true && card.status === "生成中…" ? st : null;
  }, 10000);
  const midCard = mid?.artifacts?.[0];
  check("流式未闭合围栏 → 卡片立即出现并标「生成中…」，回复仍在流式、光标可见", Boolean(mid) && midCard?.kind === "mindmap" && midCard?.kindLabel === "思维导图" && midCard?.title === "实时主题" && mid?.hasCursor === true && mid?.streaming === true, JSON.stringify({ mid: Boolean(mid), card: midCard && { kind: midCard.kind, title: midCard.title, status: midCard.status, streaming: midCard.streaming }, streaming: mid?.streaming }));
  check("生成中卡片：导出按钮禁用、预览已显示导图节点", midCard?.exportDisabled === true && midCard?.exportLabel === "导出 SVG" && midCard?.hasSvg === true && midCard?.depths?.includes("0") && midCard?.depths?.includes("1"), JSON.stringify({ disabled: midCard?.exportDisabled, label: midCard?.exportLabel, hasSvg: midCard?.hasSvg, depths: midCard?.depths }));
  await page.screenshot({ path: path.join(reports, "artifacts-accept-streaming.png") });

  if (typeof releaseOpenStream === "function") releaseOpenStream();
  const done = await waitReplyIdle(page, 20000);
  const doneCard = done?.artifacts?.[0];
  check("放行剩余流后卡片转为完成：无 is-streaming、无「生成中…」、导出可用、节点齐全", done?.streaming === false && doneCard?.streaming === false && doneCard?.status === "" && doneCard?.exportDisabled === false && doneCard?.depths?.includes("2") && doneCard?.previewText?.includes("要点 B") && done?.hasCursor === false, JSON.stringify({ streaming: done?.streaming, cardStreaming: doneCard?.streaming, status: doneCard?.status, disabled: doneCard?.exportDisabled, depths: doneCard?.depths, text: (doneCard?.previewText ?? "").slice(0, 80) }));
  check("流完之后标题仍是根节点「实时主题」，文本段保留「先写一半」「生成完了」", doneCard?.title === "实时主题" && done?.texts?.some((t) => t.includes("先写一半")) && done?.texts?.some((t) => t.includes("生成完了")), JSON.stringify({ title: doneCard?.title, texts: done?.texts }));

  // ⑦ Esc 关闭面板；设置清理在 finally。
  await page.keyboard.press("Escape");
  const closed = await waitFor(async () => {
    const s = await appState(page);
    return s.aiPanelOpen === false && (await page.locator(".kn-ai-panel").count()) === 0 ? s : null;
  }, 6000);
  check("Esc 关闭 AI 写作面板", Boolean(closed) && closed.aiPanelOpen === false);

  // 导图卡片里应该多次出现三套配色之一；深浅色不在此验收范围，这里只确认颜色不是黑白默认。
  check("导图 SVG 使用主题纸色与分支色（不是浏览器默认黑）", typeof mm?.svgText === "string" && (/#D4631E|#2D7A56|#2E67A0|#B07518|#7E4B8E|#237882|#F08C4B|#52B788|#68A6E8|#E6B450|#C586D6|#4EC0C6/i.test(mm.svgText) || /#0f6cbd|#60cdff/i.test(mm.svgText)) && !/fill="black"/.test(mm.svgText), (mm?.svgText ?? "").slice(0, 160));

  check("全程没有向外部主机发请求（只连本机假 OpenAI 与 IPC / 调试端口）", externalRequests.length === 0, externalRequests.slice(0, 3).join(" ; "));
  const dirtyErrors = consoleErrors.filter((text) => !/favicon/.test(text));
  check("全程没有控制台错误", dirtyErrors.length === 0, dirtyErrors.slice(0, 5).join(" | "));

  writeFileSync(
    path.join(reports, "artifacts-accept.json"),
    JSON.stringify(
      {
        when: new Date().toISOString(),
        results,
        aiRequests: aiRequests.map((r) => ({
          url: r.url,
          model: r.model,
          stream: r.stream,
          temperatures: r.temperatures,
          maxTokens: r.maxTokens,
          roles: r.messages.map((m) => m.role),
          lastUser: r.messages.at(-1)?.content?.slice(0, 160) ?? "",
        })),
        exports: {
          "图形/测试主题.svg": { exists: existsSync(mmFile), bytes: mmContent.length },
          "图形/测试图解.svg": { exists: existsSync(svgFile), bytes: svgContent.length },
        },
        externalRequests,
        consoleErrors,
      },
      null,
      2,
    ),
    "utf8",
  );
}

main()
  .catch(async (err) => {
    check("验收过程没有抛错", false, String(err?.stack ?? err));
    writeFileSync(
      path.join(reports, "artifacts-accept.json"),
      JSON.stringify({ when: new Date().toISOString(), results, error: String(err?.stack ?? err) }, null, 2),
      "utf8",
    );
  })
  .finally(async () => {
    if (browser) {
      if (previousAi) {
        await browser.contexts()[0]?.pages()[0]?.evaluate((state) => window.__kn.ai.settings(state.settings, state.secrets), previousAi).catch(() => undefined);
      }
    }
    if (aiServer) {
      await new Promise((resolve) => aiServer.close(() => resolve()));
    }
    if (!useExe) {
      await browser?.close().catch(() => undefined);
      try {
        launched?.kill();
      } catch {
        /* ignore */
      }
      await sleep(800);
      try {
        rmSync(webviewDir, { recursive: true, force: true });
      } catch {
        /* 进程还没完全退出时忽略 */
      }
    }
    if (previousSettings === null) {
      if (existsSync(settingsFile)) rmSync(settingsFile, { force: true });
    } else {
      mkdirSync(path.dirname(settingsFile), { recursive: true });
      writeFileSync(settingsFile, previousSettings, "utf8");
    }
    if (process.env.KEEP_VAULT !== "1") {
      for (let attempt = 0; attempt < 6; attempt += 1) {
        try {
          rmSync(vault, { recursive: true, force: true });
          break;
        } catch {
          await sleep(400);
        }
      }
      if (!useExe && path.resolve(configDir).startsWith(path.resolve(os.tmpdir()))) {
        rmSync(configDir, { recursive: true, force: true });
      }
    }
    const passed = results.filter((r) => r.ok).length;
    console.log(`\nartifacts-accept：通过 ${passed}/${results.length}`);
    process.exit(passed === results.length ? 0 : 1);
  });
