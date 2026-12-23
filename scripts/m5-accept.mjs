/**
 * M5 验收：专注模式、打字机模式、编辑区列宽。
 *
 * 走的是真机路线：起一个带远程调试端口的 `tauri dev` 窗口，playwright 连上去，
 * 和 m4-accept.mjs 同一套接法。所有断言都在真实渲染结果上做，不看 DOM 属性自证。
 *
 * 用法：
 *   node scripts/m5-accept.mjs            # 起窗口、跑完、关掉
 *   node scripts/m5-accept.mjs --keep      # 跑完留着窗口
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
let vaultDir = join(root, "samples", "m5-vault");
const reportPath = join(root, "samples", "reports", "m5-report.json");
const shotsDir = join(root, "samples", "reports");
const PORT = 9223;
const keep = process.argv.includes("--keep");

const checks = [];
let phase = "";

function setPhase(name) {
  phase = name;
}

function check(name, ok, detail) {
  checks.push({ phase, name, ok: Boolean(ok), detail: detail ?? null });
  const mark = ok ? "  ok " : "FAIL ";
  console.log(`${mark}${name}${detail === undefined ? "" : `  — ${detail}`}`);
  return ok;
}

function near(actual, expected, tolerance, name) {
  return check(
    name,
    Math.abs(actual - expected) <= tolerance,
    `${actual.toFixed(1)} vs ${expected.toFixed(1)} ±${tolerance}`,
  );
}

/* ── 测试库 ─────────────────────────────────────────────── */

/** 历史遗留的 m5-vault-<时间戳> 目录，一并清掉。 */
function vaultSiblings() {
  const base = join(root, "samples");
  if (!existsSync(base)) return [];
  return readdirSync(base)
    .filter((name) => name.startsWith("m5-vault-"))
    .map((name) => join(base, name));
}

function buildVault() {
  // 上一轮窗口可能还开着这个库，SQLite 文件删不掉；先把残留清掉再重建。
  // 库名带进程号，避免和还开着的窗口抢同一个目录。
  vaultDir = join(root, "samples", `m5-vault-${process.pid}`);
  for (const dir of [join(root, "samples", "m5-vault"), ...vaultSiblings()]) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* 被占用就留着，反正下面会重建 */
    }
  }
  mkdirSync(join(vaultDir, "学习"), { recursive: true });

  const paragraphs = Array.from(
    { length: 40 },
    (_, i) =>
      `第 ${i + 1} 段：这一段是测试用的填充文字，用来把笔记撑得足够长，` +
      `这样打字机模式才有滚动空间，专注模式也才有内容可以压暗。`,
  );

  writeFileSync(
    join(vaultDir, "欢迎.md"),
    [
      "---",
      "title: 欢迎",
      "tags: [开始]",
      "---",
      "",
      "# 欢迎",
      "",
      ...paragraphs.flatMap((p) => [p, ""]),
    ].join("\n"),
    "utf8",
  );

  return { path: join(vaultDir, "欢迎.md"), paragraphs: paragraphs.length };
}

/* ── 窗口 ───────────────────────────────────────────────── */


async function main() {
  const sample = buildVault();
  // 上一轮留下的写作模式会写进设置文件，必须先清干净，否则测的是残留状态。
  // 验收绝不动用户真实设置：没给 KN_CONFIG_DIR 就隔离到系统临时目录，启动的 exe 也继承它。
  if (!process.env.KN_CONFIG_DIR) {
    process.env.KN_CONFIG_DIR = join(os.tmpdir(), "kn-accept", "m5");
  }
  const settingsFile = join(process.env.KN_CONFIG_DIR, "settings.json");
  if (existsSync(settingsFile)) {
    const fresh = { theme: "light", accent: "green", focusMode: false, typewriter: false, editorWidth: "content" };
    writeFileSync(settingsFile, JSON.stringify(fresh), "utf8");
  }

  const tauriBin = join(root, "node_modules", ".bin", "tauri");
  if (!existsSync(tauriBin)) throw new Error("找不到 tauri CLI，先跑 pnpm install");

  // KN_EXE=1：用已经编好的 debug exe + 正在跑的 vite，不走 `tauri dev`。
  // Rust 那边没改动时跑验收这样最快，也不受工具链环境影响。
  const useExe = process.env.KN_EXE === "1";
  const exePath = join(root, "src-tauri", "target", "debug", "kn.exe");
  if (useExe) {
    if (!existsSync(exePath)) throw new Error("找不到 target/debug/kn.exe，先 cargo build");
    const viteUp = await fetch("http://127.0.0.1:1420/").then((r) => r.ok, () => false);
    if (!viteUp) throw new Error("KN_EXE=1 时先跑 pnpm dev");
  }

  // 上一轮没清干净的 dev 进程会占住 1420 端口，先按调试端口找出来收掉。
  const stale = await fetch(`http://127.0.0.1:${PORT}/json/version`).then(
    () => true,
    () => false,
  );
  if (stale) throw new Error(`端口 ${PORT} 上还有旧窗口，先把它关掉再跑`);

  const child = useExe
    ? spawn(exePath, [], {
        cwd: join(root, "src-tauri"),
        env: {
          ...process.env,
          WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}`,
          WEBVIEW2_USER_DATA_FOLDER: join(os.tmpdir(), "kn-m5-webview"),
          KN_AUTOMATION: "1",
        },
        stdio: "ignore",
      })
    : spawn(tauriBin, ["dev"], {
        cwd: root,
        shell: true,
        env: {
          ...process.env,
          WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}`,
          WEBVIEW2_USER_DATA_FOLDER: join(os.tmpdir(), "kn-m5-webview"),
          KN_AUTOMATION: "1",
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
  child.stdout?.on("data", (b) => process.stdout.write(`[tauri] ${b}`));
  child.stderr?.on("data", (b) => process.stderr.write(`[tauri] ${b}`));

  let browser;
  try {
    // 先把调试端口等出来（WebView2 起得比 Vite 慢），再用 HTTP 端连。
    const deadline = Date.now() + 120_000;
    for (;;) {
      try {
        const probe = await fetch(`http://127.0.0.1:${PORT}/json/version`);
        if (probe.ok) break;
      } catch {
        /* 还没起来 */
      }
      if (Date.now() > deadline) throw new Error("等不到窗口的调试端口");
      await new Promise((r) => setTimeout(r, 500));
    }

    browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
    const context = browser.contexts()[0];
    // WebView2 的窗口可能还没注册页面列表，等一会儿再取。
    let pages = context.pages();
    for (let i = 0; i < 60 && pages.length === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 500));
      pages = context.pages();
    }
    const page = pages.find((p) => p.url().includes("localhost:1420")) ?? pages[0];
    if (!page) throw new Error("连上了调试端口，但拿不到页面");

    const consoleErrors = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => consoleErrors.push(String(err)));

    // WebView2 上 window.__kn 和页面加载是赛跑关系，等它出现再问它 ready。
    await page.waitForFunction(() => Boolean(window.__kn), null, { timeout: 60_000 });
    await page.evaluate(() => window.__kn.ready);

    const editorSel = ".kn-editor .milkdown .ProseMirror";
    const areaSel = ".kn-editor-area";
    // Milkdown 的虚拟光标（`prosemirror-virtual-cursor`）也是 `.ProseMirror` 的直接子元素，
    // 它不是正文块，自带走动动画的不透明度，量块的时候要排除。
    const blockSel = ".ProseMirror > *:not(.prosemirror-virtual-cursor)";

    /* ── 打开库 ── */
    setPhase("打开库");
    await page.evaluate((p) => window.__kn.openVaultAt(p), vaultDir);
    // 打开库不会自动载入文档，这里显式打开欢迎.md。
    await page.evaluate((p) => window.__kn.openFile(p), sample.path);
    await page.waitForFunction(
      (want) => {
        const s = window.__kn.getState();
        return Boolean(s.vault) && s.active === want;
      },
      sample.path,
      { timeout: 30_000 },
    );
    await page.waitForSelector(editorSel, { timeout: 15_000 });
    await page.waitForTimeout(600);
    check("打开库并载入欢迎.md", true);

    /* ── 默认状态 ── */
    setPhase("默认状态");
    const initial = await page.evaluate(() => {
      const s = window.__kn.getState();
      return { focus: s.focusMode, typewriter: s.typewriter, width: s.editorWidth };
    });
    check(
      "三个开关默认关闭",
      initial.focus === false && initial.typewriter === false && initial.width === "content",
      JSON.stringify(initial),
    );

    const normalOpacity = await page.$eval(editorSel, (el) => {
      const block = el.firstElementChild;
      return getComputedStyle(block).opacity;
    });
    check("默认不压暗正文", normalOpacity === "1", `opacity=${normalOpacity}`);

    /* ── 专注模式 ── */
    setPhase("专注模式");
    // 用真实点击把光标放到底 20 段：ProseMirror 只认真实事件产生的选区，
    // 直接改 document.getSelection() 它收不到，当前块永远是空的。
    const blockCount = await page.$$eval(blockSel, (els) => els.length);
    check("文档块数正常", blockCount > 20, `${blockCount} 个块`);

    const clickBlock = async (index) =>
      page.evaluate((i) => {
        const block = document.querySelectorAll(".ProseMirror > *:not(.prosemirror-virtual-cursor)")[i];
        if (!block) return false;
        block.scrollIntoView({ block: "center" });
        const rect = block.getBoundingClientRect();
        return { x: rect.left + 12, y: rect.top + rect.height / 2 };
      }, index);

    const target20 = await clickBlock(20);
    if (target20) await page.mouse.click(target20.x, target20.y);
    await page.waitForTimeout(300);

    await page.evaluate(() => window.__kn.toggleFocusMode());
    // 鼠标还停在刚点过的段落上，`:hover` 会把它的不透明度改成 0.62，量之前先移开。
    // 不能往左上角挪：那是贴边浮出的触发区，悬停上去会把侧栏浮出来盖住正文。
    await page.mouse.move(600, 4);
    await page.waitForTimeout(400);

    const focusState = await page.evaluate(() => {
      const el = document.querySelector(".kn-editor");
      return {
        cls: el.className,
        state: window.__kn.getState().focusMode,
      };
    });
    check("专注模式已开启", focusState.state === true && /is-focus/.test(focusState.cls), focusState.cls);

    const dim = await page.evaluate(() => {
      const blocks = [...document.querySelectorAll(".ProseMirror > *:not(.prosemirror-virtual-cursor)")];
      const opacities = blocks.map((b) => Number(getComputedStyle(b).opacity));
      return {
        total: blocks.length,
        dimmed: opacities.filter((o) => o < 0.5).length,
        bright: opacities.filter((o) => o > 0.9).length,
      };
    });
    check(
      "非当前块被压暗，当前块保持清晰",
      dim.dimmed === dim.total - 1 && dim.bright === 1,
      `${dim.dimmed}/${dim.total} 压暗，${dim.bright} 清晰`,
    );

    // 点别的段落，清晰的块应该跟着走。
    const target5 = await clickBlock(5);
    if (target5) await page.mouse.click(target5.x, target5.y);
    await page.mouse.move(600, 4);
    await page.waitForTimeout(400);
    const brightAfter = await page.evaluate(() => {
      const blocks = [...document.querySelectorAll(".ProseMirror > *:not(.prosemirror-virtual-cursor)")];
      return blocks
        .map((b, i) => ({ i, o: Number(getComputedStyle(b).opacity) }))
        .filter((x) => x.o > 0.9)
        .map((x) => x.i);
    });
    check(
      "光标移动后清晰块跟着走",
      brightAfter.length === 1 && brightAfter[0] === 5,
      `清晰块 #${brightAfter.join(",")}，点击的是 #5`,
    );

    await page.screenshot({ path: join(shotsDir, "m5-focus.png") });

    /* ── 打字机模式 ── */
    setPhase("打字机模式");
    await page.evaluate(() => {
      window.__kn.toggleFocusMode(); // 关掉专注，单独测打字机
      window.__kn.toggleTypewriter();
    });
    await page.waitForTimeout(400);

    const tw = await page.evaluate(() => {
      const el = document.querySelector(".kn-editor");
      const s = window.__kn.getState();
      return { cls: el.className, state: s.typewriter };
    });
    check("打字机模式已开启", tw.state === true && /is-typewriter/.test(tw.cls), tw.cls);

    const padOn = await page.$eval(areaSel, (el) =>
      getComputedStyle(el).getPropertyValue("--kn-typewriter-pad").trim(),
    );
    check("底部留出滚动余量", padOn !== "" && padOn !== "0px", `--kn-typewriter-pad=${padOn}`);

    // 编辑区外面还套了一层容器，最容易把高度链断掉：长文必须能滚。
    const scrollInfo = await page.$eval(".kn-editor", (el) => ({
      client: el.clientHeight,
      scroll: el.scrollHeight,
    }));
    check(
      "长文在编辑区里可以滚动",
      scrollInfo.scroll > scrollInfo.client + 200,
      `${scrollInfo.scroll} vs ${scrollInfo.client}`,
    );

    // 光标换位置（鼠标点不同段落）不该带动滚动条：滚动条一跳，整篇文章就像在上下闪。
    await page.$eval(".kn-editor", (el) => {
      el.scrollTop = 600;
    });
    await page.waitForTimeout(250);
    const visiblePair = await page.evaluate(() => {
      const scroller = document.querySelector(".kn-editor");
      const box = scroller.getBoundingClientRect();
      const blocks = [
        ...document.querySelectorAll(".ProseMirror > *:not(.prosemirror-virtual-cursor)"),
      ];
      const visible = blocks
        .map((el) => ({ rect: el.getBoundingClientRect() }))
        .filter(
          (item) =>
            item.rect.height > 8 &&
            item.rect.top > box.top + 12 &&
            item.rect.bottom < box.bottom - 12,
        );
      const pick = (index) =>
        visible[index]
          ? {
              x: visible[index].rect.left + 12,
              y: visible[index].rect.top + visible[index].rect.height / 2,
            }
          : null;
      return { a: pick(0), b: pick(visible.length - 1), count: visible.length };
    });
    check("滚动后仍有多个段落可见", visiblePair.count >= 2 && !!visiblePair.a, `可见 ${visiblePair.count} 段`);

    const scrollBeforeClicks = await page.$eval(".kn-editor", (el) => el.scrollTop);
    if (visiblePair.a) await page.mouse.click(visiblePair.a.x, visiblePair.a.y);
    await page.waitForTimeout(300);
    const scrollAfterFirst = await page.$eval(".kn-editor", (el) => el.scrollTop);
    if (visiblePair.b) await page.mouse.click(visiblePair.b.x, visiblePair.b.y);
    await page.waitForTimeout(300);
    const scrollAfterSecond = await page.$eval(".kn-editor", (el) => el.scrollTop);
    check(
      "单击换光标位置时滚动条不跳",
      Math.abs(scrollAfterFirst - scrollBeforeClicks) <= 2 &&
        Math.abs(scrollAfterSecond - scrollAfterFirst) <= 2,
      `scrollTop ${scrollBeforeClicks.toFixed(0)} → ${scrollAfterFirst.toFixed(0)} → ${scrollAfterSecond.toFixed(0)}`,
    );

    // 点文档末尾的段落，打字机应该把光标行滚到编辑区偏上；再打一个字，让滚动真实发生。
    // 起点先归零，否则滚动位置受上一步影响，量不准。
    await page.$eval(".kn-editor", (el) => {
      el.scrollTop = 0;
    });
    await page.waitForTimeout(200);
    const beforeScroll = await page.$eval(".kn-editor", (el) => el.scrollTop);
    const tailPoint = await clickBlock(blockCount - 3);
    if (tailPoint) await page.mouse.click(tailPoint.x, tailPoint.y);
    await page.keyboard.type("字");
    await page.waitForTimeout(600);

    const scrollResult = await page.evaluate((before) => {
      // 真正滚的是 #kn-editor（.kn-editor-area 只是外面一层布局容器）。
      const scroller = document.querySelector(".kn-editor");
      const sel = window.getSelection();
      const line = sel && sel.rangeCount ? sel.getRangeAt(0).getBoundingClientRect() : null;
      const area = scroller.getBoundingClientRect();
      return {
        before,
        after: scroller.scrollTop,
        areaTop: area.top,
        areaHeight: area.height,
        lineTop: line ? line.top : Number.NaN,
      };
    }, beforeScroll);
    check(
      "打字机把光标行滚进视野",
      scrollResult.after > scrollResult.before + 200,
      `scrollTop ${scrollResult.before.toFixed(0)} → ${scrollResult.after.toFixed(0)}`,
    );

    const ratio = (scrollResult.lineTop - scrollResult.areaTop) / scrollResult.areaHeight;
    check(
      "光标行停在编辑区上三分之一附近",
      ratio > 0.1 && ratio < 0.55,
      `距顶部 ${(ratio * 100).toFixed(1)}%`,
    );

    await page.screenshot({ path: join(shotsDir, "m5-typewriter.png") });

    /* ── 列宽 ── */
    setPhase("列宽");
    await page.evaluate(() => window.__kn.toggleTypewriter());
    // 1200px 的窗口减去文件树 / 大纲 / 右栏只剩约 660px，三档列宽会撞上同一个
    // 可用宽度上限，量不出差别。先收起三栏，让可用宽度大于最宽的一档，再量。
    const panels = await page.evaluate(() => {
      const s = window.__kn.getState();
      if (s.sidebarOpen) window.__kn.toggleSidebar();
      if (s.outlineOpen) window.__kn.toggleOutline();
      if (s.rightOpen) window.__kn.toggleRight();
      return { sidebar: s.sidebarOpen, outline: s.outlineOpen, right: s.rightOpen };
    });
    // 玻璃模式默认开会在窗口四周留 10px 内边距，1200 宽窗口下可用宽度只剩 1149px，
    // 「宽」1160 与「铺满」会撞到同一个上限；量列宽时先关玻璃，量完再打开。
    await page.evaluate(() => window.__kn.setGlass(false));
    await page.waitForTimeout(400);
    const widths = {};
    for (const mode of ["content", "wide", "full"]) {
      await page.evaluate((m) => window.__kn.setEditorWidth(m), mode);
      await page.waitForTimeout(300);
      widths[mode] = await page.$eval(".kn-editor .milkdown", (el) => {
        // 列宽写在 `.milkdown` 上（max-width + 居中），量它才看得出三档差别；
        // 量内层 `.ProseMirror` 的话三种档位都会被撑满，永远是同一个数。
        const box = el.getBoundingClientRect();
        const prose = el.querySelector(".ProseMirror");
        const proseBox = prose ? prose.getBoundingClientRect() : null;
        return {
          text: box.width,
          prose: proseBox ? proseBox.width : box.width,
          cls: document.querySelector(".kn-editor").className,
        };
      });
    }
    check("标准档宽度在 900px 上下", Math.abs(widths.content.text - 900) < 60, `${widths.content.text.toFixed(0)}px`);
    check("宽档更宽", widths.wide.text > widths.content.text + 100, `${widths.wide.text.toFixed(0)}px`);
    check("铺满档最宽", widths.full.text > widths.wide.text, `${widths.full.text.toFixed(0)}px`);
    check(
      "列宽 class 正确",
      /is-wide/.test(widths.wide.cls) &&
        /is-full/.test(widths.full.cls) &&
        !/is-wide|is-full/.test(widths.content.cls),
      `content="${widths.content.cls}" wide="${widths.wide.cls}" full="${widths.full.cls}"`,
    );

    await page.evaluate(() => window.__kn.setGlass(true));
    await page.waitForTimeout(200);

    // 截图前把三档都走一遍，最后停在宽档：宽档的差别比铺满档看得清，
    // 截图留档时要能一眼看出列宽生效了。
    await page.evaluate(() => window.__kn.setEditorWidth("content"));
    await page.waitForTimeout(200);
    await page.evaluate(() => window.__kn.setEditorWidth("wide"));
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(shotsDir, "m5-width.png") });

    await page.evaluate((open) => {
      if (open.sidebar) window.__kn.toggleSidebar();
      if (open.right) window.__kn.toggleRight();
    }, panels);
    await page.waitForTimeout(300);

    /* ── 快捷键 ── */
    setPhase("快捷键");
    await page.evaluate(() => window.__kn.setEditorWidth("content"));
    await page.click(editorSel);
    // Typora 的键位：F8 专注、F9 打字机。Ctrl+Shift+F 留给全文搜索（M2 的验收项）。
    await page.keyboard.press("F8");
    await page.waitForTimeout(300);
    let s = await page.evaluate(() => window.__kn.getState());
    check("F8 开专注模式", s.focusMode === true, `focusMode=${s.focusMode}`);

    await page.keyboard.press("F9");
    await page.waitForTimeout(300);
    s = await page.evaluate(() => window.__kn.getState());
    check("F9 开打字机模式", s.typewriter === true, `typewriter=${s.typewriter}`);

    await page.keyboard.press("F8");
    await page.keyboard.press("F9");
    await page.waitForTimeout(300);
    s = await page.evaluate(() => window.__kn.getState());
    check("再按一次关掉两个模式", s.focusMode === false && s.typewriter === false);

    // 打字时不应该被全局快捷键吃掉字符。
    await page.click(editorSel);
    await page.keyboard.type("ABC");
    const typed = await page.evaluate(() => window.__kn.getMarkdown());
    check("快捷键没吃掉普通输入", typed.includes("ABC"));

    // Ctrl+Shift+F 必须仍然是全文搜索（M2 的验收项），不能被专注模式抢走。
    await page.keyboard.press("Control+Shift+F");
    await page.waitForTimeout(300);
    const searchPalette = await page.evaluate(() => ({
      open: Boolean(document.querySelector(".kn-palette")),
      focus: window.__kn.getState().focusMode,
    }));
    check("Ctrl+Shift+F 仍然打开全文搜索", searchPalette.open && searchPalette.focus === false, JSON.stringify(searchPalette));
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);

    /* ── 菜单 ── */
    setPhase("菜单");
    await page.click('button[aria-label="更多"]');
    await page.waitForTimeout(200);
    const menu = await page.evaluate(() => {
      const items = [...document.querySelectorAll(".kn-menu.is-right .kn-menu-item")];
      // 勾选符是菜单项里的一个 span，会拼进 textContent，比较前剥掉。
      return items.map((el) => ({
        text: el.textContent.replace(/✓/g, "").trim(),
        role: el.getAttribute("role"),
        checked: el.getAttribute("aria-checked"),
      }));
    });
    check("更多菜单里有专注模式", menu.some((m) => m.text.startsWith("专注模式")), JSON.stringify(menu.map((m) => m.text)));
    check("更多菜单里有打字机模式", menu.some((m) => m.text.startsWith("打字机模式")));
    check(
      "列宽三项都在",
      ["标准", "宽", "铺满"].every((label) => menu.some((m) => m.text === label)),
      JSON.stringify(menu.filter((m) => m.role === "menuitemradio").map((m) => m.text)),
    );
    check(
      "开关项用 menuitemcheckbox",
      menu.filter((m) => m.text.startsWith("专注") || m.text.startsWith("打字机")).every((m) => m.role === "menuitemcheckbox"),
    );

    await page.click('.kn-menu.is-right .kn-menu-item:has-text("专注模式")');
    await page.waitForTimeout(300);
    s = await page.evaluate(() => window.__kn.getState());
    check("从菜单点开专注模式", s.focusMode === true);

    // 菜单里的勾选状态要跟着走。开关项点完菜单不会关（方便连续切），
    // 所以这里只在菜单已经关掉时才重新点开。
    if (!(await page.evaluate(() => Boolean(document.querySelector(".kn-menu.is-right"))))) {
      await page.click('button[aria-label="更多"]');
      await page.waitForTimeout(200);
    }
    const checkedNow = await page.evaluate(() => {
      const item = [...document.querySelectorAll(".kn-menu.is-right .kn-menu-item")].find((el) =>
        el.textContent.replace(/✓/g, "").trim().startsWith("专注模式"),
      );
      return { checked: item?.getAttribute("aria-checked"), mark: item?.querySelector(".kn-menu-check")?.textContent };
    });
    check("菜单勾选状态同步", checkedNow.checked === "true" && checkedNow.mark === "✓", JSON.stringify(checkedNow));
    await page.keyboard.press("Escape");

    await page.evaluate(() => window.__kn.toggleFocusMode());

    /* ── 命令面板 ── */
    setPhase("命令面板");
    await page.evaluate(() => window.__kn.openPalette("command"));
    await page.waitForTimeout(300);
    await page.fill(".kn-palette input", "打字机");
    await page.waitForTimeout(300);
    const paletteHit = await page.evaluate(() => {
      const items = [...document.querySelectorAll(".kn-palette-item, .kn-palette-row, li")];
      return items.map((el) => el.textContent.trim()).filter((t) => t.includes("打字机"));
    });
    check("命令面板能搜到打字机模式", paletteHit.length > 0, JSON.stringify(paletteHit.slice(0, 2)));
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);

    /* ── 持久化 ── */
    setPhase("持久化");
    await page.evaluate(() => {
      const s = window.__kn.getState();
      if (s.focusMode) window.__kn.toggleFocusMode(); // 只留打字机 + 宽档
      if (!s.typewriter) window.__kn.toggleTypewriter();
      window.__kn.setEditorWidth("wide");
    });
    await page.waitForTimeout(300);
    await page.evaluate(() => window.__kn.flush());
    await page.waitForTimeout(500);

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => Boolean(window.__kn), null, { timeout: 60_000 });
    await page.evaluate(() => window.__kn.ready);
    await page.waitForTimeout(1200);

    const afterReload = await page.evaluate(() => {
      const s = window.__kn.getState();
      return {
        focus: s.focusMode,
        typewriter: s.typewriter,
        width: s.editorWidth,
        cls: document.querySelector(".kn-editor")?.className ?? "",
        vault: s.vault,
      };
    });
    check("重启后打字机模式还在", afterReload.typewriter === true, JSON.stringify(afterReload));
    check("重启后列宽还在", afterReload.width === "wide");
    check("重启后专注模式仍为关", afterReload.focus === false);
    check(
      "重启后 class 与状态一致",
      /is-typewriter/.test(afterReload.cls) && /is-wide/.test(afterReload.cls) && !/is-focus/.test(afterReload.cls),
      afterReload.cls,
    );

    /* ── 深色下的专注模式 ── */
    setPhase("深色主题");
    await page.click('button[aria-label="更多"]');
    await page.click('.kn-menu.is-right .kn-menu-item:has-text("外观")');
    await page.waitForSelector(".kn-appearance", { state: "visible", timeout: 5000 });
    await page.evaluate(async () => {
      document.querySelector('.kn-mode-card[data-value="dark"]').click();
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    });
    await page.waitForTimeout(300);
    const darkInfo = await page.evaluate(() => ({
      dark: document.documentElement.classList.contains("dark"),
      stateDark: window.__kn.getState().dark,
    }));
    check("切到深色主题", darkInfo.dark && darkInfo.stateDark, `html.dark=${darkInfo.dark}`);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);

    await page.evaluate(() => window.__kn.toggleFocusMode());
    await page.waitForTimeout(300);
    const darkDim = await page.evaluate(() => {
      const blocks = [...document.querySelectorAll(".ProseMirror > *:not(.prosemirror-virtual-cursor)")];
      const opacities = blocks.map((b) => Number(getComputedStyle(b).opacity));
      return {
        dimmed: opacities.filter((o) => o < 0.5).length,
        bright: opacities.filter((o) => o > 0.9).length,
        total: opacities.length,
      };
    });
    check(
      "深色下专注模式同样生效",
      darkDim.bright === 1 && darkDim.dimmed === darkDim.total - 1,
      `${darkDim.dimmed}/${darkDim.total}`,
    );
    await page.screenshot({ path: join(shotsDir, "m5-focus-dark.png") });

    /* ── 控制台 ── */
    setPhase("控制台");
    check("运行期间没有控制台错误", consoleErrors.length === 0, consoleErrors.slice(0, 3).join(" | ") || "0 条");

    /* ── 收尾截图：回到浅色、关掉模式 ── */
    // 截图只是留档，窗口到头来总是要关的；这里挂掉不该把前面的断言结果一起吞掉。
    try {
      await page.evaluate(async () => {
        window.__kn.toggleFocusMode();
        window.__kn.openPalette?.("command");
      });
      await page.keyboard.press("Escape");
      await page.click('button[aria-label="更多"]');
      await page.click('.kn-menu.is-right .kn-menu-item:has-text("外观")');
      await page.waitForSelector(".kn-appearance", { state: "visible", timeout: 5000 });
      await page.evaluate(async () => {
        document.querySelector('.kn-mode-card[data-value="light"]').click();
        await new Promise(requestAnimationFrame);
      });
      await page.keyboard.press("Escape");
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(shotsDir, "m5-normal.png") });
    } catch (err) {
      console.warn(`收尾截图跳过：${err.message.split("\n")[0]}`);
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (!keep) {
      child.kill();
      // Windows 上 tauri dev 会留子进程，补一刀。
      await new Promise((r) => setTimeout(r, 800));
      spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { shell: true, stdio: "ignore" });
    }
  }

  /* ── 报告 ── */
  const failed = checks.filter((c) => !c.ok);
  const report = {
    milestone: "M5",
    ranAt: new Date().toISOString(),
    vault: vaultDir,
    total: checks.length,
    passed: checks.length - failed.length,
    failed: failed.length,
    checks,
  };
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, JSON.stringify(report, null, 2), "utf8");

  console.log(`\n${report.passed}/${report.total} 通过`);
  if (failed.length) {
    console.log("失败项：");
    for (const f of failed) console.log(`  - [${f.phase}] ${f.name}  ${f.detail ?? ""}`);
  }
  console.log(`报告：${reportPath}`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
