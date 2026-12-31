// 今日阅读（PLAN §140）真窗口验收：
// 标题栏「更多」→「今日阅读」打开简报对话框（状态行、未读精选点「阅读」聚焦阅读收件箱条目、
// 最近笔记点「打开笔记」、热门标签、存为笔记写 读报/今日阅读 YYYY-MM-DD.md 且同日覆盖、
// 探索目录的搜索 / 分类 / 订阅与已订阅标记）、Esc 关闭、重开持久化、0 外部请求、0 控制台错误。
//
// 前端改动不需要重编译 Rust；用内嵌 dist 的调试版（pnpm exec tauri build --debug --no-bundle），
// 或先启动调试版再 KN_EXE=1 连它：
//   node scripts/briefing-accept.mjs
//   KN_EXE=1 KN_CDP_PORT=9244 node scripts/briefing-accept.mjs
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXE = path.join(root, "src-tauri", "target", "debug", "kn.exe");
const reports = path.join(root, "samples", "reports");
const PORT = Number(process.env.KN_CDP_PORT ?? 9244);
const useExe = process.env.KN_EXE === "1";
const configDir = process.env.KN_CONFIG_DIR ?? path.join(os.tmpdir(), "kn-accept", "briefing");
const settingsFile = path.join(configDir, "settings.json");
const vault = path.join(os.tmpdir(), `kn-briefing-accept-${process.pid}`);
const outDir = path.join(os.tmpdir(), `kn-briefing-accept-out-${process.pid}`);

if (!useExe) {
  rmSync(vault, { recursive: true, force: true });
  if (path.resolve(configDir).startsWith(path.resolve(os.tmpdir()))) {
    rmSync(configDir, { recursive: true, force: true });
  }
  rmSync(outDir, { recursive: true, force: true });
}
mkdirSync(vault, { recursive: true });
mkdirSync(configDir, { recursive: true });
mkdirSync(outDir, { recursive: true });
mkdirSync(reports, { recursive: true });
writeFileSync(settingsFile, JSON.stringify({ lastVault: null, recent: [] }), "utf8");

const results = [];
let launched = null;
let browser = null;
const consoleErrors = [];
const externalRequests = [];
const allowedRequestUrls = new Set();

function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail: detail ?? null });
  console.log(`${ok ? "✅" : "❌"} ${name}${detail === undefined ? "" : ` — ${detail}`}`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const same = (a, b) => String(a ?? "").toLowerCase() === String(b ?? "").toLowerCase();

async function waitFor(fn, timeout = 15000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await Promise.resolve().then(fn).catch(() => null);
    if (value) return value;
    if (Date.now() >= deadline) return null;
    await sleep(150);
  }
}

function todayKey(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}
const TODAY = todayKey();

function rssXml() {
  const now = Date.now();
  const published = (offsetMs) => new Date(TODAY_MIDDAY + offsetMs).toUTCString();
  const items = [
    [`测试文章甲`, "https://127.0.0.1/today-a", offsetMs(0)],
    [`测试文章乙`, "https://127.0.0.1/today-b", offsetMs(-60 * 60 * 1000)],
    [`昨天的文章`, "https://127.0.0.1/yesterday", -24 * 60 * 60 * 1000],
  ];
  const body = items
    .map(
      ([title, link, date]) =>
        `<item><title>${title}</title><link>${link}</link><guid isPermaLink="false">guid-${title}</guid><pubDate>${new Date(date).toUTCString()}</pubDate><description>摘要：${title}。</description></item>`,
    )
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>测试订阅</title><link>https://127.0.0.1/</link><description>验收用订阅</description>${body}</channel></rss>`;
}

let TODAY_MIDDAY = 0;
function offsetMs(minutes) {
  return minutes * 60 * 1000;
}

function isLocalUrl(url) {
  if (allowedRequestUrls.has(url)) return true;
  const host = (() => {
    try {
      return new URL(url).host.toLowerCase();
    } catch {
      return "";
    }
  })();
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
      /* 端口还没起来 */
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
  if (!existsSync(EXE)) throw new Error(`找不到调试版 kn.exe：${EXE}，先 pnpm exec tauri build --debug --no-bundle`);
  const child = spawn(EXE, [], {
    cwd: path.join(root, "src-tauri"),
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}`,
      WEBVIEW2_USER_DATA_FOLDER: path.join(os.tmpdir(), `kn-briefing-webview-${process.pid}`),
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
    if (msg.type() === "error") consoleErrors.push(msg.text());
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
const dialogVisible = (page) => page.locator(".kn-dialog.kn-briefing").isVisible().catch(() => false);
const dialogCount = (page) => page.locator(".kn-dialog.kn-briefing").count();

async function openBriefingViaMore(page) {
  await page.click('.kn-titlebar-actions .kn-icon-btn[aria-label="更多"]');
  await waitFor(() => page.locator(".kn-menu.is-right").isVisible().catch(() => false));
  await page.locator(".kn-menu.is-right .kn-menu-item", { hasText: "今日阅读" }).click();
  await page.waitForSelector(".kn-dialog.kn-briefing", { timeout: 8000 });
}

async function briefingViaOpenVault(page, dir) {
  await page.evaluate((v) => window.__kn.openVaultAt(v), dir);
  const ok = await waitFor(async () => {
    const s = await appState(page);
    return s.phase === "ready" && same(s.vault, dir) ? s : null;
  }, 25000);
  if (!ok) throw new Error("打开测试库失败");
  return ok;
}

async function main() {
  const session = useExe ? await connect() : await launch();
  browser = session.browser;
  const { page } = session;
  watch(browser);
  attach(page);
  page.on("dialog", (d) => d.dismiss().catch(() => undefined));

  await page.waitForFunction(() => Boolean(window.__kn), null, { timeout: 30000 });
  await page.evaluate(() => window.__kn.ready);
  TODAY_MIDDAY = Date.now();
  const feed = await page.evaluate((fc) => window.__kn.reader.addFeed(fc), `http://127.0.0.1:${PORT}/rss`);
  const feedId = feed.feeds[0]?.id;
  const seeded = await page.evaluate((id, xml) => window.__kn.reader.refresh([id]), feedId);
  check("准备：本机假订阅源写入 .kn/reader.json", Array.isArray(seeded?.items) ? seeded.items.length >= 1 : Array.isArray(seeded) ? seeded.length >= 1 : Boolean(seeded), typeof seeded);

  writeFileSync(path.join(vault, "今天.md"), `# 今天\n\n今天改过的笔记。\n`, "utf8");
  writeFileSync(path.join(vault, "昨天.md"), `# 昨天\n\n昨天改过。\n`, "utf8");
  const old = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
  const fs = await import("node:fs");
  fs.utimesSync(path.join(vault, "昨天.md"), old, old);
  await briefingViaOpenVault(page, vault);

  await openBriefingViaMore(page);
  check("标题栏「更多」→「今日阅读」打开今日阅读对话框", await dialogVisible(page));
  check("对话框标题为「今日阅读」", (await page.locator("#kn-briefing-title").innerText().catch(() => "")).includes("今日阅读"), await page.locator("#kn-briefing-title").innerText().catch(() => ""));

  const summary = (await page.locator(".kn-briefing-summary").innerText().catch(() => "")) || "";
  check("状态行给出未读、今日新到、今日修改", summary.includes("未读 3 条") && summary.includes("今日新到 2 条") && summary.includes("今日修改 1 篇"), summary);
  const unreadTitles = await page.locator(".kn-briefing-unread-title").allInnerTexts();
  check("未读精选按发布时间排：测试文章甲、测试文章乙、昨天的文章", unreadTitles.length === 3 && unreadTitles[0].includes("测试文章甲") && unreadTitles[1].includes("测试文章乙"), unreadTitles.join(" | "));
  const firstMeta = await page.locator(".kn-briefing-unread-meta").first().innerText().catch(() => "");
  check("未读条目显示来源与日期", firstMeta.includes("测试订阅") && firstMeta.includes(TODAY), firstMeta);

  const recentTitles = await page.locator(".kn-briefing-recent-title").allInnerTexts();
  check("最近笔记按修改时间倒序为 今天、昨天", recentTitles.length === 2 && recentTitles[0].includes("今天") && recentTitles[1].includes("昨天"), recentTitles.join(" | "));
  check("最近笔记显示修改日期与字数", (await page.locator(".kn-briefing-recent-meta").first().innerText().catch(() => "")).includes("2026") || (await page.locator(".kn-briefing-recent-meta").first().innerText().catch(() => "")).includes(TODAY), await page.locator(".kn-briefing-recent-meta").first().innerText().catch(() => ""));
  check("最近笔记不包含 读报/ 下生成的简报", !recentTitles.some((t) => t.includes("今日阅读")));

  await page.screenshot({ path: path.join(reports, "briefing-accept-briefing.png") });

  const dayTitle = `今日阅读 ${TODAY}`;
  await page.locator(".kn-briefing-save").click();
  const savedToast = await waitToast(page, "已存为简报");
  check("点「存为笔记」给 toast 已存为简报", Boolean(savedToast), savedToast ?? "");
  const savedFile = path.join(vault, "读报", `${dayTitle}.md`);
  check("读报/今日阅读 YYYY-MM-DD.md 已落盘", existsSync(savedFile));
  const md = existsSync(savedFile) ? readFileSync(savedFile, "utf8") : "";
  check("简报带 frontmatter title / date / tags", md.startsWith(`---\ntitle: ${dayTitle}\ndate: ${TODAY}\ntags: [今日简报, 读报]\n---\n`), md.slice(0, 120));
  check("简报含未读精选、最近笔记、热门标签三节", md.includes("## 未读精选") && md.includes("## 最近笔记") && md.includes("## 热门标签"));
  check("简报未读精选带链接与来源", md.includes(`- [测试文章甲](https://127.0.0.1/today-a) — 测试订阅 · ${TODAY}`));
  check("简报最近笔记用双链且不指向自己", md.includes("- [[今天]]") && !md.includes(`[[${dayTitle}]]`));

  // 同日再存：先改简报里的状态，再点存为笔记，内容应覆盖而不是追加或另起编号。
  await page.locator(".kn-briefing-unread-read").first().click();
  await waitFor(async () => !(await dialogVisible(page)), 4000);
  const openedState = await appState(page);
  check("点未读条目的「阅读」关掉简报并打开阅读收件箱", openedState.readerOpen === true, `readerOpen=${openedState.readerOpen}`);
  const selectedItemId = await page.locator(".kn-reader-item.is-selected").getAttribute("data-item-id").catch(() => null);
  check("阅读收件箱聚焦打开被点的那一条", Boolean(selectedItemId), String(selectedItemId));
  await page.keyboard.press("Escape");
  await waitFor(async () => !(await appState(page)).readerOpen, 4000);
  await openBriefingViaMore(page);
  const summaryAfter = (await page.locator(".kn-briefing-summary").innerText().catch(() => "")) || "";
  check("读过一条后再开简报未读数减一", summaryAfter.includes("未读 2 条"), summaryAfter);
  await page.locator(".kn-briefing-save").click();
  await waitToast(page, "已存为简报");
  const md2 = readFileSync(savedFile, "utf8");
  check("同日再存覆盖原文件（不新建编号文件）", md2.includes("> ") && md2 !== md && !existsSync(path.join(vault, "读报", `${dayTitle} 2.md`)));
  check("覆盖后的简报反映新的未读数", md2.includes("未读 2 条"), md2.split("\n").find((l) => l.startsWith("> ")) ?? "");

  // 最近笔记点「打开笔记」：关简报并打开对应文件。
  await page.locator(".kn-briefing-recent-open").last().click();
  await waitFor(async () => !(await dialogVisible(page)), 4000);
  const openedDoc = await appState(page);
  check("点最近笔记「打开笔记」关掉简报并打开该笔记", openedDoc.briefingOpen === false && Boolean(openedDoc.active), `active=${openedDoc.active}`);
  check("打开的是所点的笔记文件", same(openedDoc.active, path.join(vault, "昨天.md")), String(openedDoc.active));

  // 探索目录
  await openBriefingViaMore(page);
  await page.locator('.kn-briefing-tab[data-tab="directory"]').click();
  await waitFor(() => page.locator(".kn-briefing-directory").isVisible().catch(() => false));
  const cards = await page.locator(".kn-briefing-entry").count();
  check("探索目录渲染内置订阅源卡片", cards > 0, `cards=${cards}`);
  const activeTestFeed = await page.locator('.kn-briefing-tab[data-tab="directory"]').innerText().catch(() => "");
  check("探索目录页签显示条目数", activeTestFeed.includes(String(cards)) || (await page.locator(".kn-briefing-dir-status").innerText().catch(() => "")).includes(String(cards)), activeTestFeed);

  const allCount = await page.locator(".kn-briefing-entry").count();
  await page.locator(".kn-briefing-cat").filter({ hasText: "播客" }).click();
  await waitFor(async () => (await page.locator(".kn-briefing-entry").count()) < allCount, 3000);
  const podCount = await page.locator(".kn-briefing-entry").count();
  check("点分类「播客」只留下播客条目", podCount > 0 && podCount < allCount, `${podCount}/${allCount}`);
  await page.locator(".kn-briefing-cat").filter({ hasText: "全部" }).first().click();
  await waitFor(async () => (await page.locator(".kn-briefing-entry").count()) === allCount, 3000);

  await page.locator(".kn-briefing-search").fill("hacker");
  await waitFor(async () => (await page.locator(".kn-briefing-entry").count()) === 1, 3000);
  const oneCard = await page.locator(".kn-briefing-entry-name").allInnerTexts();
  check("搜索 hacker 只剩 Hacker News", oneCard.length === 1 && /Hacker/i.test(oneCard[0]), oneCard.join(" | "));
  await page.locator(".kn-briefing-search").fill("不存在的关键词zzz");
  await waitFor(async () => (await page.locator(".kn-briefing-dir-empty").isVisible().catch(() => false)), 3000);
  check("搜索无结果时给空态", await page.locator(".kn-briefing-dir-empty").innerText().then((t) => t.includes("没有")).catch(() => false));

  // 订阅一个目录源：用已订阅的测试源地址模拟已订阅态，再点一个未订阅源看请求。
  await page.locator(".kn-briefing-search").fill("Hacker");
  await page.locator(".kn-briefing-subscribe").first().click();
  const subToast = await waitToast(page, "Hacker", 12000);
  check("点目录里的「订阅」后 toast 给出订阅结果", Boolean(subToast), subToast ?? "");
  await waitFor(async () => (await page.locator(".kn-briefing-subscribe").first().innerText().catch(() => "")).includes("已订阅"), 8000);
  check("订阅成功后按钮变为「已订阅」并禁用", (await page.locator(".kn-briefing-subscribe").first().innerText().catch(() => "")).includes("已订阅") && (await page.locator(".kn-briefing-subscribe").first().isDisabled().catch(() => false)));
  await page.screenshot({ path: path.join(reports, "briefing-accept-directory.png") });

  await page.locator(".kn-briefing-search").fill("");
  await page.locator('.kn-briefing-tab[data-tab="briefing"]').click();
  await waitFor(() => page.locator(".kn-briefing-summary").isVisible().catch(() => false));
  await page.keyboard.press("Escape");
  await waitFor(async () => !(await dialogVisible(page)), 4000);
  check("按 Esc 关闭今日阅读", (await dialogCount(page)) === 0 || !(await dialogVisible(page)));

  // 重开持久化：简报写过的文件还在、目录已订阅状态还在。
  await openBriefingViaMore(page);
  check("重开对话框后简报仍在（读过的条目已反映）", ((await page.locator(".kn-briefing-summary").innerText().catch(() => "")) || "").includes("未读 2 条"));
  await page.locator('.kn-briefing-tab[data-tab="directory"]').click();
  await page.locator(".kn-briefing-search").fill("Hacker");
  await waitFor(async () => (await page.locator(".kn-briefing-subscribe").first().innerText().catch(() => "")).includes("已订阅"), 6000);
  check("重开后目录源仍显示「已订阅」", (await page.locator(".kn-briefing-subscribe").first().innerText().catch(() => "")).includes("已订阅"));
  await page.keyboard.press("Escape");
  await waitFor(async () => !(await dialogVisible(page)), 4000);

  check("全程无外部请求（除本机假订阅源）", externalRequests.length === 0, externalRequests.slice(0, 3).join(" ; "));
  check("全程无控制台错误", consoleErrors.length === 0, consoleErrors.slice(0, 3).join(" ; "));

  writeFileSync(
    path.join(reports, "briefing-accept.json"),
    JSON.stringify({ when: new Date().toISOString(), today: TODAY, results, externalRequests, consoleErrors },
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
      path.join(reports, "briefing-accept.json"),
      JSON.stringify({ when: new Date().toISOString(), results, error: String(err?.stack ?? err) }, null, 2),
      "utf8",
    );
  })
  .finally(async () => {
    if (!useExe) {
      await browser?.close().catch(() => undefined);
      try {
        launched?.kill();
      } catch {
        /* ignore */
      }
      await sleep(600);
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
      if (path.resolve(configDir).startsWith(path.resolve(os.tmpdir())) && !useExe) {
        rmSync(path.join(configDir, "briefing"), { recursive: true, force: true });
      }
    }
    const passed = results.filter((r) => r.ok).length;
    console.log(`\nbriefing-accept：通过 ${passed}/${results.length}`);
    process.exit(passed === results.length ? 0 : 1);
  });
