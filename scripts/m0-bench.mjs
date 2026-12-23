// M0 实测：通过 CDP 连接正在运行的 Tauri 应用（WebView2），在真实窗口里测
//   1. 启动与加载耗时        2. Markdown 往返保真（文本 + 语义）
//   3. setMarkdown / getMarkdown 耗时    4. 逐字输入延迟
//   5. 中文输入法合成        6. 自定义节点渲染        7. 保存到磁盘
// 用法：先 `pnpm tauri dev -- <file.md>`（带 WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS），再 `node scripts/m0-bench.mjs`
import { chromium } from "playwright-core";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const samplesDir = path.join(root, "samples");
const reportDir = path.join(samplesDir, "reports");
await mkdir(reportDir, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const stats = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  return {
    n: sorted.length,
    min: +sorted[0].toFixed(2),
    p50: +at(0.5).toFixed(2),
    p95: +at(0.95).toFixed(2),
    max: +sorted[sorted.length - 1].toFixed(2),
  };
};

const browser = await chromium.connectOverCDP(process.env.KN_CDP ?? "http://127.0.0.1:9222");
const context = browser.contexts()[0];
const page = context.pages().find((p) => p.url().startsWith("http://localhost:1420")) ?? context.pages()[0];
const cdp = await context.newCDPSession(page);

const errors = [];
page.on("console", (msg) => {
  if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
});
page.on("pageerror", (err) => errors.push(`pageerror: ${String(err)}`));

// ── 1. 启动 ───────────────────────────────────────────────
await copyFile(path.join(samplesDir, "long.md"), path.join(samplesDir, "work.md"));
await page.reload({ waitUntil: "load" });
await page.waitForFunction(() => window.__kn, null, { timeout: 30000 });
await page.evaluate(() => window.__kn.ready);
const boot = await page.evaluate(() => ({
  path: window.__kn.path,
  error: window.__kn.error,
  metrics: window.__kn.metrics(),
}));
if (boot.error) throw new Error(`启动失败：${boot.error}`);

// ── 2. 往返保真 ───────────────────────────────────────────
function firstDiffPath(a, b, p = "") {
  if (a === b) return null;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) {
    return { path: p, a, b };
  }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    const found = firstDiffPath(a[key], b[key], `${p}/${key}`);
    if (found) return found;
  }
  return null;
}

function lineDiff(src, out, limit = 6) {
  const a = src.split("\n");
  const b = out.split("\n");
  const diffs = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) {
      diffs.push({ line: i + 1, src: a[i], out: b[i] });
      if (diffs.length >= limit) break;
    }
  }
  return { srcLines: a.length, outLines: b.length, diffs };
}

async function roundTrip(name, preserveSource) {
  const src = await readFile(path.join(samplesDir, name), "utf8");
  const r = await page.evaluate((src) => {
    const kn = window.__kn;
    const t0 = performance.now();
    kn.setMarkdown(src);
    const tSet = performance.now() - t0;
    const t1 = performance.now();
    const out = kn.getMarkdown();
    const tGet = performance.now() - t1;
    const docA = kn.docJSON();
    kn.setMarkdown(out);
    const out2 = kn.getMarkdown();
    const docB = kn.docJSON();
    return { tSet, tGet, out, out2, docA, docB };
  }, src);
  const tag = `${name.replace(/\.md$/, "")}.preserve-${preserveSource ? "on" : "off"}`;
  await writeFile(path.join(reportDir, `${tag}.out.md`), r.out, "utf8");
  const docDiff = firstDiffPath(r.docA, r.docB);
  const ld = lineDiff(src, r.out);
  return {
    file: name,
    preserveSource,
    chars: src.length,
    textEqual: src === r.out,
    idempotent: r.out === r.out2,
    semanticEqual: docDiff === null,
    semanticDiff: docDiff,
    setMs: +r.tSet.toFixed(1),
    getMs: +r.tGet.toFixed(1),
    ...ld,
  };
}

async function timing(name, rounds = 5) {
  const src = await readFile(path.join(samplesDir, name), "utf8");
  const samples = [];
  for (let i = 0; i < rounds; i++) {
    samples.push(
      await page.evaluate((src) => {
        const kn = window.__kn;
        const t0 = performance.now();
        kn.setMarkdown(src);
        const t1 = performance.now();
        const out = kn.getMarkdown();
        return { set: performance.now() - t0, get: performance.now() - t1, len: out.length };
      }, src),
    );
  }
  return {
    file: name,
    setMs: stats(samples.map((s) => s.set)),
    getMs: stats(samples.map((s) => s.get)),
    bytes: Buffer.byteLength(src),
  };
}

async function customNodes() {
  await page.evaluate((src) => window.__kn.setMarkdown(src), await readFile(path.join(samplesDir, "kitchen-sink.md"), "utf8"));
  const nodes = await page.evaluate(() => ({
    wikilinks: [...document.querySelectorAll(".kn-wikilink")].map((el) => ({
      target: el.dataset.target,
      alias: el.dataset.alias,
      text: el.textContent,
    })),
    frontmatter: [...document.querySelectorAll(".kn-frontmatter")].map((el) => el.textContent),
  }));
  // 图片：M0 不做文档相对路径解析，这里把 src 临时换成开发服务器路径，
  // 只验证图片节点本身能正常渲染；路径解析留给 M1。
  const images = await page.evaluate(async () => {
    const imgs = [...document.querySelectorAll(".milkdown img")];
    const info = imgs.map((img) => ({ src: img.getAttribute("src"), alt: img.alt, title: img.title }));
    await Promise.all(
      imgs.map(
        (img) =>
          new Promise((resolve) => {
            const done = () => resolve();
            img.addEventListener("load", done, { once: true });
            img.addEventListener("error", done, { once: true });
            img.src = "/samples/assets/example.png";
            setTimeout(done, 3000);
          }),
      ),
    );
    return info.map((item, i) => ({ ...item, loaded: imgs[i].naturalWidth > 0 }));
  });
  return { ...nodes, images };
}

// ── 4. 输入延迟 ───────────────────────────────────────────
async function focusAt(position) {
  await page.click(".milkdown .ProseMirror");
  if (position === "end") await page.keyboard.press("Control+End");
  else if (position === "start") await page.keyboard.press("Control+Home");
  else await page.keyboard.press("Control+End");
  if (position === "middle") {
    await page.evaluate(() => {
      const el = document.querySelector(".milkdown .ProseMirror");
      const p = el.querySelectorAll("p")[Math.floor(el.querySelectorAll("p").length / 2)];
      const range = document.createRange();
      range.selectNodeContents(p);
      range.collapse(false);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    });
  }
}

// 长驻探针：beforeinput 记时间戳，观察器记第一条非属性变更，rAF 记下一帧。
// 只装一次，不随每次输入新建；浏览器刚加载完不出帧时 rAF 会卡住，
// 这时由 Node 侧的超时记为异常，不混进延迟样本。
async function installProbe() {
  await page.evaluate(() => {
    if (window.__probe) return;
    const el = document.querySelector(".milkdown .ProseMirror");
    const probe = (window.__probe = { pending: null, events: 0, records: 0 });
    const meaningful = (records) => records.filter((r) => r.type !== "attributes");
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

    // 返回本次输入的测量结果；DOM 变更后等两帧，第一帧给出 frameMs。
    window.__measureInsert = () =>
      new Promise((resolve) => {
        const p = (probe.pending = { t0: 0, dom: null, events: 0, records: 0 });
        const finish = () => {
          const out = {
            dom: p.dom,
            frame: p.dom == null ? null : performance.now() - p.t0,
            events: probe.events - p.events,
            records: probe.records - p.records,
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

// 等浏览器确实在出帧，再开始打字。
async function settleFrames() {
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        let n = 0;
        const step = () => (++n >= 3 ? resolve() : requestAnimationFrame(step));
        requestAnimationFrame(step);
        setTimeout(resolve, 1500);
      }),
  );
  await sleep(200);
}

async function typingLatency(position, count = 60) {
  await page.evaluate((src) => window.__kn.setMarkdown(src), await readFile(path.join(samplesDir, "long.md"), "utf8"));
  await focusAt(position);
  await installProbe();
  await settleFrames();
  const samples = [];
  const anomalies = [];
  let lost = 0;
  for (let i = 0; i < count; i++) {
    const lenBefore = await page.evaluate(() => document.querySelector(".milkdown .ProseMirror").textContent.length);
    const pending = page.evaluate(() => window.__measureInsert());
    await cdp.send("Input.insertText", { text: i % 2 ? "字" : "a" });
    const s = await Promise.race([pending, sleep(1500).then(() => null)]);
    const lenAfter = await page.evaluate(() => document.querySelector(".milkdown .ProseMirror").textContent.length);
    const grew = lenAfter - lenBefore === 1;
    if (!grew) lost += 1;
    if (!s || s.dom == null) {
      anomalies.push({ i, reason: s ? "dom-null" : "frame-stall", grew });
      continue;
    }
    if (!grew || s.events < 2) anomalies.push({ i, reason: "no-insert", grew, events: s.events });
    samples.push({ dom: s.dom, frame: s.frame });
    await sleep(16);
  }
  return {
    position,
    measured: samples.length,
    lost,
    anomalies,
    domMs: stats(samples.map((s) => s.dom)),
    frameMs: stats(samples.map((s) => s.frame)),
  };
}

// ── 5. 中文输入法 ─────────────────────────────────────────
async function imeTest() {
  await page.evaluate((src) => window.__kn.setMarkdown(src), await readFile(path.join(samplesDir, "kitchen-sink.md"), "utf8"));
  await focusAt("end");
  await page.keyboard.press("Enter");
  const before = await page.evaluate(() => window.__kn.getMarkdown());
  await cdp.send("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
  const during = await page.evaluate(() => ({
    markdown: window.__kn.getMarkdown().slice(-30),
    dom: document.querySelector(".milkdown .ProseMirror").textContent.slice(-30),
  }));
  await cdp.send("Input.imeSetComposition", { text: "nihao", selectionStart: 5, selectionEnd: 5 });
  await cdp.send("Input.insertText", { text: "你好" });
  const after = await page.evaluate(() => window.__kn.getMarkdown());
  const tail = after.slice(before.length);

  // 合成期间重设文档（切换文件时的极端情况）：只验证不崩溃、不重复
  await cdp.send("Input.imeSetComposition", { text: "zhong", selectionStart: 5, selectionEnd: 5 });
  const returned = await page.evaluate(() => window.__kn.setMarkdown("# 合成期间重设\n\n正文"));
  await cdp.send("Input.insertText", { text: "中" });
  const resetImmediate = await page.evaluate(() => window.__kn.getMarkdown());
  // Milkdown 在合成期间会推迟应用，提交后约 50 ms 才生效，所以要等一下再读。
  await sleep(600);
  const reset = await page.evaluate(() => window.__kn.getMarkdown());
  return { beforeCommitted: before.endsWith("\n"), during, committedTail: tail, resetDuringComposition: {
      returned,
      immediate: resetImmediate,
      after600ms: reset,
      applied: reset.replace(/\s+/g, " ").trim() === "# 合成期间重设 正文",
    },
  };
}

// ── 7. 保存到磁盘 ─────────────────────────────────────────
async function saveTest() {
  await page.evaluate((src) => window.__kn.setMarkdown(src), await readFile(path.join(samplesDir, "kitchen-sink.md"), "utf8"));
  await focusAt("end");
  await page.keyboard.press("Enter");
  await cdp.send("Input.insertText", { text: "保存测试-⏱" });
  await sleep(1500);
  const onDisk = await readFile(path.join(samplesDir, "work.md"), "utf8");
  const metrics = await page.evaluate(() => window.__kn.metrics());
  return {
    markerOnDisk: onDisk.includes("保存测试-⏱"),
    saveCount: metrics.saveCount,
    lastSaveMs: +metrics.lastSaveMs.toFixed(1),
  };
}

// ── 执行 ──────────────────────────────────────────────────
const report = { generatedAt: new Date().toISOString(), boot };

report.preserveOn = [
  await roundTrip("kitchen-sink.md", true),
  await roundTrip("long.md", true),
];
report.customNodes = await customNodes();
await page.screenshot({ path: path.join(reportDir, "m0-kitchen-sink.png") });

await page.evaluate(() => window.__kn.recreate({ preserveSource: false }));
report.preserveOff = [
  await roundTrip("kitchen-sink.md", false),
  await roundTrip("long.md", false),
];
await page.evaluate(() => window.__kn.recreate({ preserveSource: true }));

report.timing = [await timing("long.md"), await timing("kitchen-sink.md")];
report.typing = [
  await typingLatency("end"),
  await typingLatency("middle"),
  await typingLatency("start"),
];
report.ime = await imeTest();
report.save = await saveTest();
report.errors = errors;

await page.evaluate((src) => window.__kn.setMarkdown(src), await readFile(path.join(samplesDir, "long.md"), "utf8"));
await page.screenshot({ path: path.join(reportDir, "m0-long.png") });
await sleep(1200);
await copyFile(path.join(samplesDir, "long.md"), path.join(samplesDir, "work.md"));

await writeFile(path.join(reportDir, "m0-report.json"), JSON.stringify(report, null, 2), "utf8");
console.log(JSON.stringify(report, null, 2));
await browser.close();
