/**
 * 大文档性能探针：在真实的 Tauri 窗口（WebView2）里量 KN 打开/编辑大文档的表现。
 *
 * 用法：
 *   终端 A：pnpm dev（Vite，1420 端口）
 *   终端 B：node scripts/perf-large.mjs
 *
 * 先跑 `node scripts/gen-large-doc.mjs` 生成样本；本脚本会把 samples/perf-vault
 * 复制成 samples/perf-work-vault 再打开，输入和自动保存都落在副本上，样本保持干净。
 *
 * 每一项都在真实窗口里量，不 mock：
 *   openMs      openFile 到正文渲染完（内容长度稳定）的墙钟时间
 *   firstTextMs 到编辑器里出现第一段正文的时间
 *   typeMs      敲一个字符 → DOM 变更 → 再过两帧；P50/P95 说明手感
 *   scrollFps   滚动过程中的帧间隔分布（长帧比例）
 *   idleFps     停手不动时的帧间隔（看有没有后台重绘风暴）
 *   heapMB / domNodes  内存与 DOM 规模
 *   getMarkdownMs  整篇序列化一次的耗时（自动保存的固定成本）
 *
 * 环境变量：
 *   KN_PERF_PROFILE=typing|serialize|check  只跑其中一种专项
 *   KN_PERF_ONLY=<文件名片段>  只跑匹配的样本（如 100万）
 *   KN_PERF_TYPING=<次数>  敲字次数（默认 20）；KN_PERF_POS=start|middle|end
 *   check 模式：打开后在开头/中间/结尾各敲一个字，每次都把「保存用的增量序列化」
 *   与 `window.__kn.getMarkdownFull()`（整篇分段器）逐字节比一遍。
 */
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const exe = path.join(root, "src-tauri", "target", "debug", "kn.exe");
const sampleVault = path.join(root, "samples", "perf-vault");
const workVault = path.join(root, "samples", "perf-work-vault");
const reports = path.join(root, "samples", "reports");
const cdpPort = process.env.KN_PERF_CDP_PORT ?? "9223";
const cdp = `http://127.0.0.1:${cdpPort}`;
const appUrl = process.env.KN_APP_URL ?? "http://localhost:1420";
if (!process.env.KN_CONFIG_DIR) {
  process.env.KN_CONFIG_DIR = path.join(os.tmpdir(), "kn-accept", "perf");
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const docs = [
  { name: "10万字符.md", chars: 100_009 },
  { name: "30万字符.md", chars: 300_015 },
  { name: "100万字符.md", chars: 1_000_299 },
  { name: "混排.md", chars: 596 },
];

function stats(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  const sum = sorted.reduce((a, b) => a + b, 0);
  return {
    n: sorted.length,
    p50: +at(0.5).toFixed(1),
    p95: +at(0.95).toFixed(1),
    max: +sorted[sorted.length - 1].toFixed(1),
    mean: +(sum / sorted.length).toFixed(1),
  };
}

function frameStats(deltas) {
  if (!deltas.length) return null;
  const long = deltas.filter((d) => d > 50).length;
  return { ...stats(deltas), longFrames: long, longRatio: +(long / deltas.length).toFixed(3) };
}

async function launch() {
  const child = spawn(exe, [], {
    cwd: path.join(root, "src-tauri"),
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${cdpPort}`,
      WEBVIEW2_USER_DATA_FOLDER: path.join(os.tmpdir(), "kn-perf-webview"),
    },
    stdio: "ignore",
  });

  let browser = null;
  const deadline = Date.now() + 40000;
  while (!browser && Date.now() < deadline) {
    try {
      const res = await fetch(`${cdp}/json/version`);
      if (res.ok) browser = await chromium.connectOverCDP(cdp);
    } catch {
      /* 调试端口还没起来 */
    }
    if (!browser) await sleep(300);
  }
  if (!browser) throw new Error("连不上 WebView2 的调试端口");

  const context = browser.contexts()[0];
  let page = null;
  const pageDeadline = Date.now() + 30000;
  const seen = new Set();
  while (!page && Date.now() < pageDeadline) {
    for (const p of context.pages()) {
      seen.add(p.url());
      if (p.url().startsWith(appUrl)) page = p;
    }
    if (!page) await sleep(200);
  }
  if (!page) {
    throw new Error(`找不到应用页面（期望 ${appUrl}，看到：${[...seen].join(", ") || "无"}）`);
  }
  page.on("console", (msg) => {
    if (msg.type() === "error") console.log(`  [console.error] ${msg.text()}`);
  });
  page.on("pageerror", (err) => console.log(`  [pageerror] ${String(err)}`));
  await page.waitForFunction(() => Boolean(window.__kn), null, { timeout: 30000 });
  await page.evaluate(() => window.__kn.ready);
  const cdpSession = await context.newCDPSession(page);
  return { child, browser, page, cdpSession };
}

/** 编辑器里现在有多少字（DOM 文本，不含 Markdown 语法符号）。 */
const domChars = (page) =>
  page.evaluate(() => document.querySelector(".milkdown .ProseMirror")?.textContent.length ?? 0);

/** 在页面里采一段时间的帧间隔。 */
async function frames(page, ms) {
  return page.evaluate(
    (ms) =>
      new Promise((resolve) => {
        const deltas = [];
        const start = performance.now();
        let last = start;
        const step = (t) => {
          deltas.push(t - last);
          last = t;
          if (performance.now() - start < ms) requestAnimationFrame(step);
          else resolve(deltas);
        };
        requestAnimationFrame(step);
        setTimeout(() => resolve(deltas), ms + 4000);
      }),
    ms,
  );
}

/** beforeinput → DOM 变更 → 再过两帧。和 m0-bench 的探针同一套口径，方便横向对比。 */
async function installProbe(page) {
  await page.evaluate(() => {
    const el = document.querySelector(".milkdown .ProseMirror");
    if (!el) throw new Error("找不到编辑器 DOM");
    if (window.__probeEl === el) return;
    const probe = (window.__probe = { pending: null, events: 0, records: 0 });
    const meaningful = (records) => records.filter((r) => r.type !== "attributes");
    // 输入事件本身是计时起点：从按下到 DOM 变更、再到下一帧，才算一次「敲字」的完整代价。
    el.addEventListener(
      "beforeinput",
      () => {
        probe.events += 1;
        if (probe.pending && !probe.pending.t0) probe.pending.t0 = performance.now();
      },
      true,
    );
    el.addEventListener("input", () => (probe.events += 1), true);
    new MutationObserver((records) => {
      const hits = meaningful(records);
      if (!hits.length) return;
      probe.records += hits.length;
      const p = probe.pending;
      if (p && p.t0 && p.dom == null) p.dom = performance.now() - p.t0;
    }).observe(el, { childList: true, subtree: true, characterData: true, attributes: true });
    window.__probeEl = el;
  });
  await page.evaluate(() => {
    if (window.__measureInsert) return;
    window.__measureInsert = () =>
      new Promise((resolve) => {
        const probe = window.__probe;
        const p = (probe.pending = { t0: 0, dom: null, events: 0, records: 0 });
        const finish = () => {
          const out = {
            dom: p.dom,
            frame: p.dom == null ? null : performance.now() - p.t0,
            events: probe.events - p.events,
          };
          if (probe.pending === p) probe.pending = null;
          resolve(out);
        };
        const check = () => {
          if (p.dom != null) requestAnimationFrame(() => requestAnimationFrame(finish));
          else setTimeout(check, 4);
        };
        p.events = probe.events;
        p.records = probe.records;
        check();
      });
  });
}

async function settleFrames(page) {
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        let n = 0;
        const step = () => (++n >= 3 ? resolve() : requestAnimationFrame(step));
        requestAnimationFrame(step);
        setTimeout(resolve, 2000);
      }),
  );
}

async function focusAt(page, position) {
  await page.click(".milkdown .ProseMirror");
  if (position === "end") await page.keyboard.press("Control+End");
  else if (position === "start") await page.keyboard.press("Control+Home");
  else {
    const count = await page.evaluate(() => document.querySelectorAll(".milkdown .ProseMirror > *").length);
    const target = Math.max(1, Math.floor(count / 2));
    await page.locator(".milkdown .ProseMirror > *").nth(target).click({ timeout: 20000 });
  }
}

/**
 * 敲 count 个字符，返回延迟分布。位置：start / middle / end。
 * 迭代优化时可以 `KN_PERF_TYPING=6` 少敲几个，正式报告用默认 20。
 */
async function typing(page, cdpSession, position, count = Number(process.env.KN_PERF_TYPING ?? 20)) {
  await focusAt(page, position);
  await installProbe(page);
  await settleFrames(page);
  const samples = [];
  const anomalies = [];
  let lost = 0;
  for (let i = 0; i < count; i += 1) {
    const before = await domChars(page);
    const pending = page.evaluate(() => window.__measureInsert());
    await cdpSession.send("Input.insertText", { text: i % 2 ? "字" : "a" });
    const s = await Promise.race([pending, sleep(4000).then(() => null)]);
    const after = await domChars(page);
    if (after - before !== 1) lost += 1;
    if (!s || s.dom == null) {
      anomalies.push({ i, reason: s ? "dom-null" : "frame-stall" });
      continue;
    }
    samples.push({ dom: s.dom, frame: s.frame });
    await sleep(12);
  }
  return {
    position,
    measured: samples.length,
    lost,
    anomalies: anomalies.slice(0, 5),
    domMs: stats(samples.map((s) => s.dom)),
    frameMs: stats(samples.map((s) => s.frame)),
  };
}

/** 往下滚 rounds 次滚轮，返回帧分布与滚动距离。`KN_PERF_SCROLL` 可调轮数。 */
async function scrollTest(page, cdpSession, rounds = Number(process.env.KN_PERF_SCROLL ?? 40), delta = 600) {
  await focusAt(page, "start");
  await page.evaluate(() => {
    document.getElementById("kn-editor").scrollTop = 0;
  });
  await sleep(300);
  const box = await page.locator("#kn-editor").boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const pendingFrames = frames(page, rounds * 45);
  for (let i = 0; i < rounds; i += 1) {
    await cdpSession.send("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      x,
      y,
      deltaX: 0,
      deltaY: delta,
    });
    await sleep(45);
  }
  const deltas = await pendingFrames;
  const scrolled = await page.evaluate(() => document.getElementById("kn-editor").scrollTop);
  return { ...frameStats(deltas), scrolledPx: Math.round(scrolled) };
}

/** CDP 的主线程耗时计数（秒），差分成毫秒用。 */
async function metricsOf(cdpSession) {
  const { metrics } = await cdpSession.send("Performance.getMetrics");
  return Object.fromEntries(metrics.map((m) => [m.name, m.value]));
}

/** 把采样剖析按「自身耗时」聚合排序。 */
function topSelf(profile, interval, limit = 25) {
  const self = new Map();
  for (const node of profile.nodes) {
    const hits = node.hitCount ?? 0;
    if (hits === 0) continue;
    const frame = node.callFrame;
    const url = (frame.url || "").replace(/^https?:\/\/[^/]+\//, "");
    const key = `${frame.functionName || "(anonymous)"}  ${url}:${frame.lineNumber + 1}`;
    self.set(key, (self.get(key) ?? 0) + hits);
  }
  return [...self.entries()]
    .map(([key, hits]) => ({ key, ms: (hits * interval) / 1000 }))
    .sort((x, y) => y.ms - x.ms)
    .slice(0, limit);
}

/**
 * 自身耗时最高的几个函数，连同它们的调用链——定位「谁在调它」。
 * `KN_PERF_STACKS=1` 时打印。
 */
/**
 * 按脚本文件聚合**全部**采样（不只 top N）。
 * `topSelf` 只看前 25 个函数，长尾会被整片丢掉；这个函数回答「这次窗口的时间
 * 到底花在哪个包上」——prosemirror-view、react-dom、highlight.js 还是应用自己的代码。
 */
function byScript(profile, interval, limit = 12) {
  const sum = new Map();
  let totalHits = 0;
  for (const node of profile.nodes) {
    const hits = node.hitCount ?? 0;
    if (hits === 0) continue;
    totalHits += hits;
    const raw = node.callFrame.url || "(native)";
    const url = raw.replace(/^https?:\/\/[^/]+\//, "").split("?")[0];
    sum.set(url, (sum.get(url) ?? 0) + (hits * interval) / 1000);
  }
  return {
    totalMs: +((totalHits * interval) / 1000).toFixed(1),
    rows: [...sum.entries()]
      .map(([url, ms]) => ({ url, ms: +ms.toFixed(1) }))
      .sort((a, b) => b.ms - a.ms)
      .slice(0, limit),
  };
}

function topStacks(profile, interval, limit = 12) {
  const byId = new Map(profile.nodes.map((node) => [node.id, node]));
  // Chromium 的节点不带 parent 字段，用 children 反推父节点。
  const parentOf = new Map();
  for (const node of profile.nodes) {
    for (const child of node.children ?? []) parentOf.set(child, node.id);
  }
  const label = (node) => {
    const frame = node.callFrame;
    const url = (frame.url || "").replace(/^https?:\/\/[^/]+\//, "").split("?")[0];
    return `${frame.functionName || "(anonymous)"}@${url}:${frame.lineNumber + 1}`;
  };
  return profile.nodes
    // 原生函数（`elementFromPoint` / `getClientRects`）没有 url，但它们往往就是热点，
    // 一并纳入才能看到「谁在调它」。
    .filter((node) => (node.hitCount ?? 0) > 0)
    .sort((a, b) => (b.hitCount ?? 0) - (a.hitCount ?? 0))
    .slice(0, limit)
    .map((node) => {
      const chain = [];
      let cur = node;
      while (cur && chain.length < 10) {
        chain.push(label(cur));
        cur = byId.get(parentOf.get(cur.id));
      }
      return { ms: ((node.hitCount ?? 0) * interval) / 1000, chain };
    });
}

function printStacks(profile, interval) {
  if (!process.env.KN_PERF_STACKS) return;
  console.log("  自身耗时最高的调用链（← 表示上层调用者）：");
  for (const row of topStacks(profile, interval)) {
    console.log(`    ${row.ms.toFixed(0).padStart(6)} ms  ${row.chain.join("  ←  ")}`);
  }
}

/** 打印主线程耗时构成（相对 before 的增量）。 */
function printMetrics(before, after, label) {
  const delta = (name) => Math.round(((after[name] ?? 0) - (before[name] ?? 0)) * 1000);
  console.log(
    `  ${label}：Task ${delta("TaskDuration")} ms / Script ${delta("ScriptDuration")} ms / Layout ${delta("LayoutDuration")} ms / Style ${delta("RecalcStyleDuration")} ms / DOM 节点 +${Math.round((after.Nodes ?? 0) - (before.Nodes ?? 0))}`,
  );
}

/** 打开一篇文档并等正文渲染稳定；返回打开耗时和首段文字出现的时刻。 */
async function openAndWait(page, doc, file) {
  const started = Date.now();
  await page.evaluate((p) => window.__kn.openFile(p), file);
  let firstText = null;
  let stable = 0;
  let lastLen = -1;
  const threshold = Math.min(doc.chars * 0.85, 80_000);
  const deadline = Date.now() + 240_000;
  for (;;) {
    const len = await domChars(page);
    if (firstText === null && len > 0) firstText = Date.now() - started;
    if (len >= threshold) {
      stable = len === lastLen ? stable + 1 : 0;
      if (stable >= 2) break;
    }
    lastLen = len;
    if (Date.now() > deadline) {
      console.log(`  ⚠ 等不到正文渲染完（现在 ${len} 字 / 目标 ≥ ${Math.round(threshold)}）`);
      break;
    }
    await sleep(150);
  }
  return { openMs: Date.now() - started, firstText };
}

/**
 * 打开一篇文档，采一份 V8 采样剖析，按自身耗时打印前几名。
 * `KN_PERF_PROFILE=1 KN_PERF_ONLY=100万 node scripts/perf-large.mjs`。
 */
async function profileOpen({ page, cdpSession }, doc) {
  const file = path.join(workVault, doc.name);
  console.log(`\n=== ${doc.name}（${doc.chars} 字符）剖析 ===`);
  await page.evaluate(() => window.__kn.flush());
  await cdpSession.send("Performance.enable");
  await cdpSession.send("Profiler.enable");
  const interval = 250; // 微秒
  await cdpSession.send("Profiler.setSamplingInterval", { interval });
  const before = await metricsOf(cdpSession);
  await cdpSession.send("Profiler.start");
  const { openMs, firstText } = await openAndWait(page, doc, file);
  const { profile } = await cdpSession.send("Profiler.stop");
  const after = await metricsOf(cdpSession);
  console.log(`  打开 ${openMs} ms（首段文字 ${firstText} ms）`);
  printMetrics(before, after, "打开期间");
  const top = topSelf(profile, interval);
  console.log("  自耗时前 25：");
  for (const row of top) console.log(`    ${row.ms.toFixed(0).padStart(6)} ms  ${row.key}`);
  printStacks(profile, interval);
  await page.evaluate(() => window.__kn.flush());
  return { name: doc.name, openMs, firstTextMs: firstText, profile: top };
}

/** 敲几个字，采一份剖析：看每次按键的主线程时间花在哪。 */
async function profileTyping({ page, cdpSession }, doc, position) {
  const file = path.join(workVault, doc.name);
  const count = Number(process.env.KN_PERF_TYPING ?? 10);
  console.log(`\n=== ${doc.name}（${doc.chars} 字符）输入剖析 @${position} ===`);
  await page.evaluate(() => window.__kn.flush());
  await openAndWait(page, doc, file);
  await focusAt(page, position);
  await installProbe(page);
  await settleFrames(page);
  await cdpSession.send("Performance.enable");
  await cdpSession.send("Profiler.enable");
  const interval = 100; // 微秒
  await cdpSession.send("Profiler.setSamplingInterval", { interval });
  const before = await metricsOf(cdpSession);
  const windowStart = Date.now();
  await cdpSession.send("Profiler.start");
  const samples = [];
  for (let i = 0; i < count; i += 1) {
    const pending = page.evaluate(() => window.__measureInsert());
    await cdpSession.send("Input.insertText", { text: i % 2 ? "字" : "a" });
    const s = await Promise.race([pending, sleep(1500).then(() => null)]);
    if (s && s.dom != null) samples.push({ dom: s.dom, frame: s.frame });
    await sleep(12);
  }
  const windowMs = Date.now() - windowStart;
  const { profile } = await cdpSession.send("Profiler.stop");
  const after = await metricsOf(cdpSession);
  const domMs = stats(samples.map((s) => s.dom));
  const scripts = byScript(profile, interval);
  console.log(
    `  ${samples.length} 次按键：DOM P50 ${domMs.p50} / P95 ${domMs.p95} / max ${domMs.max} ms`,
  );
  printMetrics(before, after, `敲 ${count} 个字期间（整个剖析窗口 ${windowMs} ms）`);
  console.log(`  窗口内 CPU 自耗时合计 ${scripts.totalMs} ms；按脚本：`);
  for (const row of scripts.rows) console.log(`    ${row.ms.toFixed(0).padStart(6)} ms  ${row.url}`);
  console.log(
    `  平均每次按键：Task ${Math.round(((after.TaskDuration - before.TaskDuration) * 1000) / count)} ms / Script ${Math.round(((after.ScriptDuration - before.ScriptDuration) * 1000) / count)} ms / Layout ${Math.round(((after.LayoutDuration - before.LayoutDuration) * 1000) / count)} ms`,
  );
  const top = topSelf(profile, interval);
  console.log("  自耗时前 25：");
  for (const row of top) console.log(`    ${row.ms.toFixed(0).padStart(6)} ms  ${row.key}`);
  printStacks(profile, interval);
  await page.evaluate(() => window.__kn.flush());
  return { name: doc.name, domMs, windowMs, byScript: scripts, profile: top };
}

/**
 * 量序列化在不同缓存状态下的代价：刚打开（冷）、紧接着再来一次（热）、
 * 敲一个字之后（只有改动的那一块要重算），以及连敲 5 个字时增量路径的每次耗时。
 * 每次都顺手校验「增量拼出来的 == 整篇分段器跑出来的」，这是保存路径的正确性底线。
 */
async function measureSerialize({ page, cdpSession }, doc) {
  const file = path.join(workVault, doc.name);
  console.log(`\n=== ${doc.name}（${doc.chars} 字符）序列化 ===`);
  await page.evaluate(() => window.__kn.flush());
  await openAndWait(page, doc, file);
  await cdpSession.send("Performance.enable");
  await cdpSession.send("Profiler.enable");
  const interval = 250; // 微秒
  await cdpSession.send("Profiler.setSamplingInterval", { interval });
  const before = await metricsOf(cdpSession);
  const time = (kind = "preserve") =>
    page.evaluate((which) => {
      const t0 = performance.now();
      const md = which === "fast" ? window.__kn.getMarkdownFast() : window.__kn.getMarkdown();
      return { ms: +(performance.now() - t0).toFixed(1), chars: md.length };
    }, kind);
  const cold = await time();
  const warm = await time();
  const coldFast = await time("fast");
  const warmFast = await time("fast");
  const same = await page.evaluate(() => {
    const a = window.__kn.getMarkdown();
    const b = window.__kn.getMarkdownFast();
    return { equal: a === b, diff: Math.abs(a.length - b.length) };
  });
  await focusAt(page, "middle");
  await cdpSession.send("Input.insertText", { text: "a" });
  await sleep(50);
  const verify = () =>
    page.evaluate(() => {
      const inc = window.__kn.getMarkdownFast();
      const full = window.__kn.getMarkdownFull();
      // 不一致时把第一处差异前后各 40 个字符打出来，好定位是哪个块/哪个分隔符的问题。
      let at = 0;
      const n = Math.min(inc.length, full.length);
      while (at < n && inc[at] === full[at]) at += 1;
      return {
        equal: inc === full,
        incChars: inc.length,
        fullChars: full.length,
        at,
        incAround: inc.slice(Math.max(0, at - 40), at + 40),
        fullAround: full.slice(Math.max(0, at - 40), at + 40),
      };
    });
  await cdpSession.send("Profiler.start");
  const afterEdit = await time();
  const afterEditFast = await time("fast");
  const check1 = await verify();
  // 连敲 5 个字：每一次都走一遍增量路径，看真实保存时的稳态代价。
  const perKey = [];
  for (let i = 0; i < 5; i += 1) {
    await cdpSession.send("Input.insertText", { text: "b" });
    await sleep(30);
    perKey.push(await time("fast"));
  }
  const check2 = await verify();
  const { profile } = await cdpSession.send("Profiler.stop");
  const after = await metricsOf(cdpSession);
  console.log(
    `  preserveSource 路径：冷 ${cold.ms} ms / 热 ${warm.ms} ms / 敲一个字后 ${afterEdit.ms} ms（${afterEdit.chars} 字符）`,
  );
  const sorted = perKey.map((row) => row.ms).sort((a, b) => a - b);
  console.log(
    `  增量规范序列化：冷 ${coldFast.ms} ms / 热 ${warmFast.ms} ms / 敲一个字后 ${afterEditFast.ms} ms`,
  );
  console.log(
    `  连敲 5 个字，每次 ${sorted.map((ms) => ms.toFixed(1)).join(" / ")} ms（中位 ${sorted[2].toFixed(1)} ms）`,
  );
  console.log(
    `  增量结果 vs 整篇分段器：改一个字后${check1.equal ? "一致" : `不一致（${check1.incChars} vs ${check1.fullChars} 字符）`}` +
      `，连敲 5 个字后${check2.equal ? "一致" : `不一致（${check2.incChars} vs ${check2.fullChars} 字符）`}`,
  );
  if (!check1.equal) {
    console.log(`    第一处差异在第 ${check1.at} 个字符：`);
    console.log(`      增量：${JSON.stringify(check1.incAround)}`);
    console.log(`      整篇：${JSON.stringify(check1.fullAround)}`);
  }
  console.log(
    `  两条路径输出${same.equal ? "完全一致" : `不一致（长度差 ${same.diff}，来自原文件的排版）`}`,
  );
  printMetrics(before, after, "这一段");
  console.log("  改一个字后的序列化，自耗时前 12：");
  for (const row of topSelf(profile, interval, 12)) {
    console.log(`    ${row.ms.toFixed(0).padStart(6)} ms  ${row.key}`);
  }
  printStacks(profile, interval);
  await page.evaluate(() => window.__kn.flush());
  return {
    name: doc.name,
    coldMs: cold.ms,
    warmMs: warm.ms,
    afterEditMs: afterEdit.ms,
    fastColdMs: coldFast.ms,
    fastWarmMs: warmFast.ms,
    fastPerKeyMs: perKey.map((row) => row.ms),
    fastMatchesFull: check1.equal && check2.equal,
  };
}

/**
 * 增量序列化正确性抽查：打开文档后在开头/中间/结尾各敲一个字，每一次都拿「保存用的
 * 增量结果」和「整篇分段器结果」逐字节比一遍。
 */
async function checkFast({ page, cdpSession }, doc) {
  await openAndWait(page, doc, path.join(workVault, doc.name));
  const rows = [];
  const compare = async (label) => {
    const row = await page.evaluate(() => {
      const inc = window.__kn.getMarkdownFast();
      const full = window.__kn.getMarkdownFull();
      let at = 0;
      const n = Math.min(inc.length, full.length);
      while (at < n && inc[at] === full[at]) at += 1;
      return {
        equal: inc === full,
        incLen: inc.length,
        fullLen: full.length,
        at,
        around: inc.slice(Math.max(0, at - 24), at + 48),
      };
    });
    rows.push({ label, ...row });
  };
  await compare("打开后");
  for (const position of ["start", "middle", "end"]) {
    await focusAt(page, position);
    await cdpSession.send("Input.insertText", { text: "x" });
    await sleep(60);
    await compare(`@${position} 敲字后`);
  }
  const ok = rows.every((row) => row.equal);
  console.log(`  ${doc.name}（${doc.chars} 字符）：${ok ? "全部一致" : "有不一致"}`);
  for (const row of rows) {
    console.log(
      `    ${row.label}：${row.equal ? "一致" : `不一致（${row.incLen} vs ${row.fullLen}，第 ${row.at} 个字符）`}`,
    );
    if (!row.equal) console.log(`      ${JSON.stringify(row.around)}`);
  }
  return { name: doc.name, chars: doc.chars, ok, rows };
}

async function measureDoc({ page, cdpSession }, doc) {
  const file = path.join(workVault, doc.name);
  console.log(`\n=== ${doc.name}（${doc.chars} 字符）===`);
  await page.evaluate(() => window.__kn.flush());
  const { openMs, firstText } = await openAndWait(page, doc, file);
  console.log(
    `  打开：${openMs} ms（首段文字 ${firstText} ms，至今 isSwitching=${await page.evaluate(() => window.__kn.isSwitching())}）`,
  );

  const shape = await page.evaluate(() => ({
    domChars: document.querySelector(".milkdown .ProseMirror")?.textContent.length ?? 0,
    blocks: document.querySelectorAll(".milkdown .ProseMirror > *").length,
    allNodes: document.getElementsByTagName("*").length,
    heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null,
    editorClientHeight: document.getElementById("kn-editor")?.clientHeight ?? 0,
    editorScrollHeight: document.getElementById("kn-editor")?.scrollHeight ?? 0,
  }));
  console.log(
    `  DOM：${shape.blocks} 个顶层块 / ${shape.allNodes} 个节点 / 堆 ${shape.heapMB} MB，滚动高度 ${shape.editorScrollHeight}px`,
  );

  const idleFrames = await frames(page, 1500);
  console.log(`  静止帧：P50 ${stats(idleFrames).p50} ms / 最大 ${stats(idleFrames).max} ms`);

  const serialize = await page.evaluate(async () => {
    const t0 = performance.now();
    const md = window.__kn.getMarkdown();
    return { ms: performance.now() - t0, chars: md.length };
  });
  console.log(`  整篇序列化：${serialize.ms.toFixed(1)} ms（${serialize.chars} 字符）`);

  const typingStart = await typing(page, cdpSession, "start");
  const typingMiddle = await typing(page, cdpSession, "middle");
  const typingEnd = await typing(page, cdpSession, "end");
  for (const t of [typingStart, typingMiddle, typingEnd]) {
    console.log(
      `  输入@${t.position}：DOM ${t.domMs?.p50}/${t.domMs?.p95}/${t.domMs?.max} ms（P50/P95/max），过帧 ${t.frameMs?.p50}/${t.frameMs?.p95} ms，丢失 ${t.lost}`,
    );
  }

  const scroll = await scrollTest(page, cdpSession);
  console.log(
    `  滚动：帧 P50 ${scroll.p50} ms / P95 ${scroll.p95} ms / 长帧 ${scroll.longFrames}/${scroll.n}（${scroll.longRatio}），共滚 ${scroll.scrolledPx}px`,
  );

  await page.screenshot({ path: path.join(reports, `perf-${doc.name.replace(/\.md$/, "")}.png`) });
  const report = {
    name: doc.name,
    chars: doc.chars,
    openMs,
    firstTextMs: firstText,
    shape,
    idleFrame: frameStats(idleFrames),
    serializeMs: +serialize.ms.toFixed(1),
    serializeChars: serialize.chars,
    typing: { start: typingStart, middle: typingMiddle, end: typingEnd },
    scroll,
  };
  await page.evaluate(() => window.__kn.flush());
  await sleep(400);
  return report;
}

/* ── 执行 ─────────────────────────────────────────────────── */
await rm(workVault, { recursive: true, force: true });
await cp(sampleVault, workVault, { recursive: true });
await mkdir(reports, { recursive: true });

const { child, browser, page, cdpSession } = await launch();
const report = { generatedAt: new Date().toISOString(), node: process.version, docs: [] };
try {
  await page.evaluate((v) => window.__kn.openVaultAt(v), workVault);
  await page.waitForFunction(() => window.__kn.getState().phase === "ready", null, { timeout: 30000 });
  // 索引建完再开始量，避免后台索引和第一次打开抢 CPU。
  await page.evaluate(() => window.__kn.syncDoc());
  await sleep(1500);

  const only = process.env.KN_PERF_ONLY;
  const targets = docs.filter((doc) => !only || doc.name.includes(only));
  const mode = process.env.KN_PERF_PROFILE;
  if (mode === "typing") {
    const position = process.env.KN_PERF_POS ?? "middle";
    for (const doc of targets) {
      report.docs.push(await profileTyping({ page, cdpSession }, doc, position));
    }
  } else if (mode === "serialize") {
    for (const doc of targets) {
      report.docs.push(await measureSerialize({ page, cdpSession }, doc));
    }
  } else if (mode === "check") {
    for (const doc of targets) {
      report.docs.push(await checkFast({ page, cdpSession }, doc));
    }
  } else if (mode) {
    for (const doc of targets) {
      report.docs.push(await profileOpen({ page, cdpSession }, doc));
    }
  } else {
    for (const doc of docs) {
      if (only && !doc.name.includes(only)) continue;
      report.docs.push(await measureDoc({ page, cdpSession }, doc));
    }
  }
} catch (error) {
  console.log(`探针中断：${error?.message ?? error}`);
  report.error = String(error?.message ?? error);
} finally {
  await writeFile(path.join(reports, "perf-large.json"), JSON.stringify(report, null, 2), "utf8");
  await browser.close().catch(() => {});
  child.kill();
}
console.log(`\n报告写入 ${path.join(reports, "perf-large.json")}`);
