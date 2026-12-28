// spaceTheme.ts 纯函数自检：node scripts/space-check.mjs
// WCAG 对比度、强调色纪律（accentFill）、洗色推导、设置夹取、时间梯度、CSS 变量表、颗粒两层（ArcMD paintGrain）、材质阶梯（ArcMD glass/hoverFill）。
import {
  ARC_COLORS,
  DEFAULT_SPACE,
  SUN_BLUE_HOUR_MINUTE,
  SUN_DAWN_MINUTE,
  SUN_STAGES,
  SPACE_LUMINANCE_LIMIT,
  SPACE_PRESETS,
  SPACE_WHEEL_SPREAD,
  accentFill,
  addSpaceColor,
  applySpaceTheme,
  clampSpaceTheme,
  contrastRatio,
  darknessOf,
  deriveSpace,
  grainAlphas,
  isSpaceTheme,
  mix,
  relLuminance,
  removeSpaceColor,
  spaceCssVars,
  spaceDeskHeatPalette,
  spaceWheelColor,
  spaceWheelOffset,
  sunAt,
  sunPaperDark,
} from "../src/lib/spaceTheme.ts";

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

const close = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const HEX6 = /^#[0-9a-f]{6}$/;

/* ── WCAG ── */
check("对比度：黑白是 21:1", close(contrastRatio("#000000", "#ffffff"), 21, 0.01), String(contrastRatio("#000000", "#ffffff")));
check("相对亮度：白=1", relLuminance("#ffffff") === 1, String(relLuminance("#ffffff")));
check("相对亮度：黑=0", relLuminance("#000000") === 0, String(relLuminance("#000000")));
check("对比度对称", close(contrastRatio("#123456", "#abcdef"), contrastRatio("#abcdef", "#123456")));
check("混色：t=0 是 a", mix("#112233", "#ffeedd", 0) === "#112233");
check("混色：t=1 是 b", mix("#112233", "#ffeedd", 1) === "#ffeedd");
check("混色：中间值在中间", mix("#000000", "#ffffff", 0.5) === "#808080", mix("#000000", "#ffffff", 0.5));

/* ── 强调色纪律 ── */
const accents = [
  "#0f6cbd",
  "#107c41",
  "#6b4fbb",
  "#c2500a",
  "#b4234e",
  "#60cdff",
  "#6ccb5f",
  "#b4a0ff",
  "#ff9a4a",
  "#ff8fb0",
];
for (const color of accents) {
  const fill = accentFill(color);
  check(
    `强调色 ${color} 压过 4.5:1`,
    contrastRatio(fill.bg, fill.text) >= 4.5,
    `${fill.bg} / ${fill.text} = ${contrastRatio(fill.bg, fill.text).toFixed(2)}`,
  );
}
const catalog = Object.values(ARC_COLORS).flat();
check("配色目录共 45 色", catalog.length === 45 && new Set(catalog).size === 45, String(catalog.length));
for (const color of catalog) {
  const fill = accentFill(color);
  const ratio = contrastRatio(fill.bg, fill.text);
  check(
    `目录色 ${color} 压过 4.5:1`,
    ratio >= 4.5,
    `${fill.bg} / ${fill.text} = ${ratio.toFixed(2)}`,
  );
  check(`目录色 ${color} 的 bg 是合法 hex`, HEX6.test(fill.bg), fill.bg);
}

/* ── 预设与推导 ── */
check("预设第一项是「无」", SPACE_PRESETS[0]?.id === "none" && SPACE_PRESETS[0].colors.length === 0);
for (const preset of SPACE_PRESETS) {
  for (const dark of [false, true]) {
    const look = deriveSpace({ ...DEFAULT_SPACE, colors: preset.colors, timeGradient: false }, dark, 12);
    const tag = `${preset.id}/${dark ? "dark" : "light"}`;
    check(`${tag}：stops 正好 3 个`, look.stops.length === 3, String(look.stops.length));
    check(`${tag}：stops 都是合法 hex`, look.stops.every((color) => HEX6.test(color)), look.stops.join(","));
    check(`${tag}：wash 是合法渐变`, /^linear-gradient\(180deg, #[0-9a-f]{6} 0%, #[0-9a-f]{6} 55%, #[0-9a-f]{6} 100%\)$/.test(look.wash), look.wash);
    check(`${tag}：accent 过 4.5:1`, contrastRatio(look.accent.bg, look.accent.text) >= 4.5);
    check(`${tag}：darkness 夹在 0..1`, look.darkness >= 0 && look.darkness <= 1, String(look.darkness));
    check(
      `${tag}：两层颗粒各自在范围内、且不会同时为 0（颗粒默认 1）`,
      look.noiseDark >= 0 && look.noiseDark <= 0.09 && look.noiseLight >= 0 && look.noiseLight <= 0.1 && look.noiseDark + look.noiseLight > 0,
      `dark=${look.noiseDark} light=${look.noiseLight}`,
    );
    check(
      `${tag}：洗色留在主题这一侧`,
      look.stops.every((color) =>
        dark
          ? relLuminance(color) <= SPACE_LUMINANCE_LIMIT.dark
          : relLuminance(color) >= SPACE_LUMINANCE_LIMIT.light,
      ),
      look.stops.map((color) => relLuminance(color).toFixed(2)).join(","),
    );
    check(
      `${tag}：骨架正文压过 7:1`,
      contrastRatio(look.ink, look.chromeFlat) >= 7,
      `${look.ink} / ${look.chromeFlat} = ${contrastRatio(look.ink, look.chromeFlat).toFixed(2)}`,
    );
    check(
      `${tag}：骨架次要文字压过 4.5:1`,
      contrastRatio(look.muted, look.chromeFlat) >= 4.5,
      `${look.muted} / ${look.chromeFlat} = ${contrastRatio(look.muted, look.chromeFlat).toFixed(2)}`,
    );
    if (preset.colors.length === 0) {
      check(`${tag}：无洗色时 stops 全等于底色`, look.stops.every((color) => color === look.base));
    } else {
      const zero = deriveSpace({ ...DEFAULT_SPACE, colors: preset.colors, intensity: 0, timeGradient: false }, dark, 12);
      const full = deriveSpace({ ...DEFAULT_SPACE, colors: preset.colors, intensity: 1, timeGradient: false }, dark, 12);
      check(`${tag}：浓度 0 时 stops[0] = 底色`, zero.stops[0] === zero.base, zero.stops[0]);
      check(`${tag}：浓度 0 与 1 不同`, zero.stops[0] !== full.stops[0]);
    }
    const again = deriveSpace({ ...DEFAULT_SPACE, colors: preset.colors, timeGradient: false }, dark, 12);
    check(`${tag}：同参确定性`, JSON.stringify(again) === JSON.stringify(look));
  }
}

/* ── 夹取与类型判断 ── */
const clamped = clampSpaceTheme({
  colors: ["#ffffff", "bad", "#000000", "#ff0000", "#00ff00", "#0000ff"],
  intensity: 5,
  noise: -1,
  timeGradient: true,
});
check("夹取：颜色只留合法且最多 3 个", JSON.stringify(clamped.colors) === JSON.stringify(["#ffffff", "#000000", "#ff0000"]), JSON.stringify(clamped.colors));
check("夹取：浓度夹到 1", clamped.intensity === 1, String(clamped.intensity));
check("夹取：颗粒夹到 0", clamped.noise === 0, String(clamped.noise));
check("夹取：时间梯度保留布尔", clamped.timeGradient === true);
check("夹取：小写归并", clampSpaceTheme({ ...DEFAULT_SPACE, colors: ["#ABCDEF"] }).colors[0] === "#abcdef");
check("isSpaceTheme：null 不是", isSpaceTheme(null) === false);
check("isSpaceTheme：字符串不是", isSpaceTheme("x") === false);
check("isSpaceTheme：缺字段不是", isSpaceTheme({ colors: "#fff" }) === false);
check("isSpaceTheme：正常的才是", isSpaceTheme({ ...DEFAULT_SPACE, colors: ["#ffffff"] }) === true);

/* ── 太阳周期（ArcMD internal/space/suncycle.go） ── */
check(
  "默认空间主题是 ArcMD 的（#6CBAD9 / 浓度 1 / 颗粒 1 / 太阳周期开）",
  JSON.stringify(DEFAULT_SPACE) === JSON.stringify({ colors: ["#6CBAD9"], intensity: 1, noise: 1, timeGradient: true }),
  JSON.stringify(DEFAULT_SPACE),
);
check(
  "太阳周期：十个阶段、四段天光都是大写 hex",
  SUN_STAGES.length === 10 && SUN_STAGES.every((stage) => stage.stops.every((color) => /^#[0-9A-F]{6}$/.test(color))),
);
for (const stage of SUN_STAGES) {
  const snap = sunAt(stage.minute / 60);
  check(
    `太阳周期：${stage.code} ${stage.name} 锚点是原值`,
    snap.name === stage.name && snap.dark === stage.dark && snap.accent === stage.accent && snap.stops.every((color, i) => color === stage.stops[i]),
    JSON.stringify(snap),
  );
}
const deepNight = sunAt(2);
check("太阳周期：深夜（02:00）恒为蓝调时刻", deepNight.name === "蓝调时刻" && deepNight.stops[0] === "#0B1640" && deepNight.dark === true);
const preDawn = sunAt((4 * 60 + 46) / 60);
check(
  "太阳周期：04:20–05:12 从蓝调向破晓按 smoothstep 插值",
  preDawn.stops[0] === mix("#0B1640", "#1B1F4B", 0.5) && preDawn.name === "破晓",
  JSON.stringify(preDawn.stops),
);
check(
  "太阳周期：20:06–05:11 用深色纸，正午用浅色纸",
  sunPaperDark((SUN_BLUE_HOUR_MINUTE + 1) / 60) === true &&
    sunPaperDark((SUN_DAWN_MINUTE - 1) / 60) === true &&
    sunPaperDark(SUN_DAWN_MINUTE / 60) === false &&
    sunPaperDark(12) === false,
);
const noonLook = deriveSpace({ ...DEFAULT_SPACE }, false, 12);
check(
  "太阳周期：默认主题正午是 4-stop 天光渐变",
  noonLook.stops.length === 4 && noonLook.wash === "linear-gradient(180deg, #1e7fe0 0%, #4ba6f2 33%, #8ccbf8 67%, #d6eefd 100%)",
  noonLook.wash,
);
check(
  "太阳周期：正午骨架正文与次要文字都压过 4.5:1",
  contrastRatio(noonLook.ink, noonLook.chromeFlat) >= 4.5 && contrastRatio(noonLook.muted, noonLook.chromeFlat) >= 4.5,
  `${noonLook.ink}/${noonLook.chromeFlat} ${noonLook.muted}`,
);
const nightLook = deriveSpace({ ...DEFAULT_SPACE }, true, 22);
check(
  "太阳周期：夜里走蓝调天光且骨架浅墨可读",
  nightLook.stops[0] === "#0b1640" && nightLook.ink === "#f0f0f0" && contrastRatio(nightLook.ink, nightLook.chromeFlat) >= 4.5,
  `${nightLook.ink}/${nightLook.chromeFlat}`,
);
check(
  "太阳周期：浓度低于 0.78 向中性色软化",
  deriveSpace({ ...DEFAULT_SPACE, intensity: 0.5 }, false, 12).stops[0] !== noonLook.stops[0],
);
check("太阳周期：颜色为空时不走太阳周期（3-stop）", deriveSpace({ ...DEFAULT_SPACE, colors: [] }, false, 12).stops.length === 3);
check("太阳周期：关掉 timeGradient 时 3-stop", deriveSpace({ ...DEFAULT_SPACE, timeGradient: false }, false, 12).stops.length === 3);

/* ── 颗粒两层：ArcMD paintGrain（theme.go:360-371） ── */
const grainLight = grainAlphas(1, 0);
check("颗粒：全浅色只有压暗层 0.09", Math.abs(grainLight.dark - 0.09) < 1e-9 && grainLight.light === 0, JSON.stringify(grainLight));
const grainDark = grainAlphas(1, 1);
check("颗粒：全深色只有提亮层 0.10", grainDark.dark === 0 && Math.abs(grainDark.light - 0.1) < 1e-9, JSON.stringify(grainDark));
const grainMid = grainAlphas(1, 0.5);
check(
  "颗粒：中间调按 √ 分摊，两层强度平方和守恒",
  Math.abs(grainMid.dark ** 2 + grainMid.light ** 2 - (0.09 ** 2 + 0.1 ** 2) / 2) < 1e-12,
  JSON.stringify(grainMid),
);
check("颗粒：amount 夹到 0..1", Math.abs(grainAlphas(2, 0).dark - 0.09) < 1e-9 && grainAlphas(-1, 0).dark === 0);
check(
  "darknessOf：白 0、黑 1、中灰 0.57",
  darknessOf("#ffffff") === 0 && darknessOf("#000000") === 1 && Math.abs(darknessOf("#808080") - 0.5686) < 0.01,
  String(darknessOf("#808080")),
);

{
  const { readFileSync } = await import("node:fs");
  const spaceCss = readFileSync(new URL("../src/styles/space.css", import.meta.url), "utf8");
  check(
    "space.css：压暗层 multiply、提亮层 screen",
    /\.kn-app::after[\s\S]*?mix-blend-mode: multiply;/.test(spaceCss) &&
      /\.kn-app::before[\s\S]*?mix-blend-mode: screen;/.test(spaceCss),
  );
  check("space.css：提亮层错开半格（90px = 180/2）", /background-position: 90px 90px;/.test(spaceCss));
  check("space.css：旧的单层 screen 覆盖已删除", !spaceCss.includes('html.dark[data-space]:not([data-space="none"]) .kn-app::after'));
  check(
    "space.css：标题栏的层叠层级高于内容区（标题栏菜单不被正文盖住）",
    /html\[data-space\]:not\(\[data-space="none"\]\) \.kn-titlebar \{\n  z-index: 3;\n\}/.test(spaceCss),
  );
}

/* ── 材质阶梯：ArcMD theme.go:462-522 的连续插值 ── */
{
  const { readFileSync } = await import("node:fs");
  const appCss = readFileSync(new URL("../src/App.css", import.meta.url), "utf8");
  const docSrc = readFileSync(new URL("../src/lib/docStyle.ts", import.meta.url), "utf8");
  const darkBlock = appCss.slice(appCss.indexOf("html.dark {"));
  check("材质：:root 有 --kn-darkness: 0", /:root \{[\s\S]*?--kn-darkness: 0;/.test(appCss));
  check("材质：html.dark 把 darkness 设为 1、墨色换成白", /--kn-darkness: 1;/.test(darkBlock) && /--kn-ink-rgb: 255 255 255;/.test(darkBlock));
  check("材质：hover 用 0.045→0.07 的公式", appCss.includes("calc(0.045 + 0.025 * var(--kn-darkness))"));
  check("材质：active 用 0.09→0.12 的公式", appCss.includes("calc(0.09 + 0.03 * var(--kn-darkness))"));
  check("材质：glass 用 0.74→0.13 的公式", appCss.includes("calc(0.74 - 0.61 * var(--kn-darkness))"));
  check("材质：glassHover 用 0.90→0.20 的公式", appCss.includes("calc(0.90 - 0.70 * var(--kn-darkness))"));
  check("材质：旧的硬编码 hover/active 已删除", !appCss.includes("rgba(0, 0, 0, 0.055)") && !appCss.includes("rgba(255, 255, 255, 0.065)") && !appCss.includes("rgba(255, 255, 255, 0.11)"));
  check("材质：空间头高 36、圆角 12（ArcMD sidebar.go:1674）", /\.kn-space-head \{[\s\S]*?height: 36px;[\s\S]*?border-radius: 12px;/.test(appCss));
  check("材质：命令面板活动行是强调色 16%", /\.kn-palette-item\.is-active \{[\s\S]*?color-mix\(in srgb, var\(--kn-accent\) 16%, transparent\);/.test(appCss));
  check("材质：活动行圆角 7、底色过渡 90ms", /\.kn-palette-item \{[\s\S]*?border-radius: 7px;/.test(appCss) && appCss.includes("transition: background-color var(--kn-dur-quick) var(--kn-ease-out),"));
  check("浮层：遮罩用 --kn-scrim（ArcMD modalScrim 0.28→0.56）", appCss.includes("calc(0.28 + 0.28 * var(--kn-darkness))") && /\.kn-palette-backdrop \{[\s\S]*?background: var\(--kn-scrim\);/.test(appCss));
  check("纸上世界：纸色与文字色取自 ArcMD BuiltinPaperStyle（四个预设、明暗两套）", ["#FAF8F3", "#26231E", "#1D1A15", "#6E675E", "#23201C", "#EAE4DA", "#F4ECD8", "#F2F6F2", "#F4F6F9", "#F4F6F9", "#1B1F27"].every((hex) => docSrc.includes(hex)) && docSrc.includes("--kn-doc-heading-light") && docSrc.includes("--kn-doc-muted-light"));
  check("纸上世界：编辑区读 --kn-doc-ink / --kn-doc-heading / --kn-doc-muted", appCss.includes("color: var(--kn-doc-ink-light, inherit)") && appCss.includes("color: var(--kn-doc-heading-light, inherit)") && appCss.includes("color: var(--kn-doc-muted-light, inherit)") && appCss.includes("color: var(--kn-doc-ink-dark, inherit)"));
  check("浮层：命令面板是毛玻璃（半透明 + backdrop blur + 内高光）", /\.kn-palette \{[\s\S]*?color-mix\(in srgb, var\(--kn-raised\) 72%, transparent\);[\s\S]*?backdrop-filter: blur\(20px\) saturate\(1\.6\);[\s\S]*?inset 0 1px 0 rgb\(255 255 255 \/ calc\(0\.55 - 0\.35 \* var\(--kn-darkness\)\)\)/.test(appCss));
  const themeSrc = readFileSync(new URL("../src/lib/spaceTheme.ts", import.meta.url), "utf8");
  check("材质：spaceCssVars 会写 --kn-darkness 与 --kn-ink-rgb", themeSrc.includes('"--kn-darkness": String(look.darkness)') && themeSrc.includes('"--kn-ink-rgb": channels(look.ink).join(" ")'));
  check("材质：空间玻璃也用同一条公式（0.74 - 0.61 / 0.90 - 0.70）", themeSrc.includes("0.74 - 0.61 * darkness") && themeSrc.includes("0.9 - 0.7 * darkness"));

  // ── 玻璃窗口：ArcMD 的卡片骨架（出处 internal/app/spacehome.go:1661，见 PLAN.md §51）──
  const storeSrc = readFileSync(new URL("../src/lib/store.ts", import.meta.url), "utf8");
  const controllerSrc = readFileSync(new URL("../src/app/controller.ts", import.meta.url), "utf8");
  const appSrc = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const sidebarSrc = readFileSync(new URL("../src/components/Sidebar.tsx", import.meta.url), "utf8");
  const dialogSrc = readFileSync(new URL("../src/components/AppearanceDialog.tsx", import.meta.url), "utf8");
  const appCssLf = appCss.replace(/\r\n/g, "\n");
  check("玻璃窗口：html.kn-glass 给应用留 10px 边距与 10px 缝", /html\.kn-glass \.kn-app \{[\s\S]*?padding: 10px;[\s\S]*?gap: 10px;/.test(appCssLf));
  check("玻璃窗口：主区/右栏是 10px 圆角卡片 + 1px 边 + 阴影", /html\.kn-glass \.kn-main,[\s\S]*?border-radius: 10px;[\s\S]*?border: 1px solid var\(--kn-border\);[\s\S]*?box-shadow: 0 4px 14px rgb\(0 0 0 \/ calc\(0\.1 \+ 0\.25 \* var\(--kn-darkness\)\)\);/.test(appCssLf));
  check("玻璃窗口：侧栏只透出玻璃、不加卡片描边（ArcMD 侧栏不是卡片）", appCssLf.includes("html.kn-glass .kn-sidebar {\n  background: transparent;\n}"));
  check("玻璃窗口：标题栏在玻璃模式下透明、无分隔线，且已无状态栏", appCssLf.includes("html.kn-glass .kn-titlebar {\n  background: transparent;\n  border-bottom: none;\n}") && !appCssLf.includes(".kn-statusbar"));
  check("玻璃窗口：默认开启，设置里能关（store 默认 + controller 解析 + 类名切换）", storeSrc.includes("glass: true,") && storeSrc.includes("glass: boolean;") && controllerSrc.includes("glass: data.glass !== false,") && controllerSrc.includes('classList.toggle("kn-glass", settings.glass)'));
  check("玻璃窗口：外观面板有开关（勾选框）", dialogSrc.includes("setGlass") && dialogSrc.includes("玻璃窗口"));

  // ── 骨架：标题栏 / 侧栏 / 首页（出处 internal/app/contextmenu_test.go:44、sidebar.go:263、view.go:734/1181，见 PLAN.md §52）──
  check("骨架：标题栏 32 px、按钮 30×30 r8", appCss.includes("--kn-titlebar-h: 32px;") && /\.kn-titlebar \.kn-icon-btn \{[\s\S]*?width: 30px;[\s\S]*?height: 30px;[\s\S]*?border-radius: 8px;/.test(appCssLf));
  check("骨架：侧栏不再有「首页」置顶卡与三颗工具按钮（ArcMD 侧栏顶部是收藏砖 + 空间头）；空间坞圆点 30×30 r8", !appCssLf.includes(".kn-pin-card") && !appCssLf.includes(".kn-sidebar-tools") && /\.kn-dock-dot \{[\s\S]*?width: 30px;[\s\S]*?height: 30px;[\s\S]*?border-radius: 8px;/.test(appCssLf));
  check(
  "虚线「＋ 新建」是整行居中（ArcMD newDocRow sidebar.go:1509-1554）：宽整列、Justify Center、13px/500、r8",
  /\.kn-sidebar-new \{[\s\S]*?justify-content: center;[\s\S]*?width: calc\(100% - 20px\);[\s\S]*?border-radius: 8px;[\s\S]*?font-size: 13px;[\s\S]*?font-weight: 500;/.test(appCssLf),
);
check("骨架：虚线「＋ 新建」行与面包屑都在", /\.kn-sidebar-new \{[\s\S]*?border: 1px dashed var\(--kn-border\);/.test(appCssLf) && appCssLf.includes(".kn-crumb-page"));
  check("骨架：空间坞条 36 / r10、列表 34 高、space-evenly 均布、透明底选中 17 强调色（sidebar.go:2821、3047）", /\.kn-sidebar-dock \{[\s\S]*?height: 36px;[\s\S]*?border-radius: 10px;/.test(appCssLf) && /\.kn-dock-list \{[\s\S]*?height: 34px;/.test(appCssLf) && /\.kn-dock-row \{[\s\S]*?justify-content: space-evenly;[\s\S]*?height: 34px;/.test(appCssLf) && /\.kn-dock-dot \{[\s\S]*?opacity: 0\.42;/.test(appCssLf) && /\.kn-dock-dot\.is-current \{[\s\S]*?background: transparent;[\s\S]*?opacity: 1;/.test(appCssLf));
  check("空间坞：独立于文件树，固定在左下角且树收起时仍渲染", appSrc.includes('import { Sidebar, SpaceDock } from "./components/Sidebar";') && appSrc.includes("<SpaceDock />") && sidebarSrc.includes("export function SpaceDock()") && /\.kn-space-dock \{[\s\S]*?position: absolute;[\s\S]*?z-index: 30;/.test(appCssLf) && appCssLf.includes(".kn-app.is-dock-floating .kn-space-dock {"));
  check("文件树：左边缘悬停浮出已移除，sidebarPeek / peekSidebar 不再存在", !appSrc.includes("peekSidebar") && !appSrc.includes("sidebarPeek") && !storeSrc.includes("sidebarPeek") && !controllerSrc.includes("peekSidebar") && !appCssLf.includes("kn-peek-left") && appCssLf.includes(".kn-app.is-dock-floating .kn-outline-rail {"));
  check("首页：问候语 / 搜索胶囊 / 最近编辑卡片都有样式", /\.kn-home-greet \{/.test(appCssLf) && /\.kn-home-search \{[\s\S]*?border-radius: 999px;/.test(appCssLf) && /\.kn-home-card \{/.test(appCssLf));
  check("首页：主区显示首页时把编辑器藏起来", appCssLf.includes(".kn-main.is-home .kn-editor-area,"));
  check("首页：标题栏有后退 / 前进 / 首页按钮，controller 有历史栈", controllerSrc.includes("export function goBack(") && controllerSrc.includes("export function goForward(") && controllerSrc.includes("export function openHome(") && controllerSrc.includes("rememberTab(path);"));

  // ── 动效：取值出处 internal/dbview/motion.go、palette.go:1091，见 PLAN.md §47 ──
  check("动效：缓动是 ArcMD 的 dbEaseOut（cubic-bezier(0.16, 1, 0.3, 1)）", appCss.includes("--kn-ease-out: cubic-bezier(0.16, 1, 0.3, 1);"));
  check("动效：时长族 90 / 110 / 120 / 150 / 180 / 200 / 220 ms 都在 :root", ["--kn-dur-quick: 90ms;", "--kn-dur-fast: 110ms;", "--kn-dur: 120ms;", "--kn-dur-pop: 150ms;", "--kn-dur-fold: 180ms;", "--kn-dur-row: 200ms;", "--kn-dur-press: 220ms;"].every((line) => appCss.includes(line)));
  check("动效：kn-pop / kn-rise / kn-fade / kn-peek-right 都改用 token", ["animation: kn-pop var(--kn-dur) var(--kn-ease-out);", "animation: kn-rise var(--kn-dur) var(--kn-ease-out);", "animation: kn-fade var(--kn-dur) var(--kn-ease-out);", "animation: kn-peek-right var(--kn-dur) var(--kn-ease-out);"].every((line) => appCss.includes(line)));
  check("动效：弹窗用 150 ms 档、命令面板行用 90 ms 档", appCss.includes("animation: kn-pop var(--kn-dur-pop) var(--kn-ease-out);") && appCss.includes("animation: kn-pop var(--kn-dur-quick) var(--kn-ease-out);"));
  check("动效：动画里不再有裸 ease-out", !/\d+m?s ease-out/.test(appCss));
  check("按压：ArcMD 的 Scale(.92) 已落到按钮与行上", appCss.includes("  transform: scale(0.92);") && appCss.includes(".kn-palette-item:active,"));
  const emptyRule = appCss.slice(appCss.indexOf(".kn-panel-empty {"), appCss.indexOf(".kn-panel-empty {") + 200);
  check("空状态：面板空态是次要色 + 12px", emptyRule.includes("color: var(--kn-muted);") && emptyRule.includes("font-size: 12px;"));
  const memoryChart = readFileSync(new URL("../src/components/memory/MemoryChart.tsx", import.meta.url), "utf8");
  check("空状态：文案是一句短句（ArcMD 的「暂无…/还没有…」约定）", memoryChart.includes('const EMPTY_TEXT = "还没有复习记录";') && !memoryChart.includes("第一次复习后"));
  const at = (d) => ({ hover: 0.045 + 0.025 * d, glass: 0.74 - 0.61 * d, glassHover: 0.9 - 0.7 * d });
  check("材质：两端与中间调的取值（浅 0.045/0.74/0.90、深 0.07/0.13/0.20、中 0.0575/0.435/0.55）",
    JSON.stringify(at(0)) === JSON.stringify({ hover: 0.045, glass: 0.74, glassHover: 0.9 }) &&
      Math.abs(at(1).hover - 0.07) < 1e-9 && Math.abs(at(1).glass - 0.13) < 1e-9 && Math.abs(at(1).glassHover - 0.2) < 1e-9 &&
      Math.abs(at(0.5).hover - 0.0575) < 1e-9 && Math.abs(at(0.5).glass - 0.435) < 1e-9);
}

/* ── CSS 变量表 ── */
const keys = [
  "--kn-space-wash",
  "--kn-space-ink",
  "--kn-space-ink-muted",
  "--kn-space-glass",
  "--kn-space-glass-hover",
  "--kn-space-chrome",
  "--kn-space-darkness",
  "--kn-space-noise-dark",
  "--kn-space-noise-light",
  "--kn-space-accent",
  "--kn-space-accent-text",
  "--kn-space-base",
  "--kn-space-on",
];
const varsOn = spaceCssVars({ ...DEFAULT_SPACE, colors: ["#34E895"] }, false, 12);
check("变量表：键名齐全", keys.every((key) => typeof varsOn[key] === "string" && varsOn[key].length > 0), Object.keys(varsOn).join(","));
check("变量表：有洗色时 on=1", varsOn["--kn-space-on"] === "1", varsOn["--kn-space-on"]);
const varsOff = spaceCssVars({ ...DEFAULT_SPACE, colors: [], timeGradient: false }, false, 12);
check("变量表：无洗色时 on=0", varsOff["--kn-space-on"] === "0", varsOff["--kn-space-on"]);
const noiseDark = Number(varsOn["--kn-space-noise-dark"]);
const noiseLight = Number(varsOn["--kn-space-noise-light"]);
const darknessValue = Number(varsOn["--kn-space-darkness"]);
check(
  "变量表：darkness 与两层颗粒都是合法数字且在范围内",
  Number.isFinite(darknessValue) && darknessValue >= 0 && darknessValue <= 1 &&
    Number.isFinite(noiseDark) && noiseDark >= 0 && noiseDark <= 0.09 &&
    Number.isFinite(noiseLight) && noiseLight >= 0 && noiseLight <= 0.1,
  `darkness=${varsOn["--kn-space-darkness"]} dark=${varsOn["--kn-space-noise-dark"]} light=${varsOn["--kn-space-noise-light"]}`,
);
check("变量表：强调色对 ≥4.5:1", contrastRatio(varsOn["--kn-space-accent"], varsOn["--kn-space-accent-text"]) >= 4.5);
check("applySpaceTheme 在无 document 时不抛错", (() => { try { applySpaceTheme(DEFAULT_SPACE, false, 12); return true; } catch { return false; } })());

/* ── 骨架明暗跟 look.Dark、首页 Space Desk（ArcMD view.go:330-339 / theme.go:2194-2340）── */
const duskNoPaper = deriveSpace({ ...DEFAULT_SPACE }, false, 22);
const noonDarkPaper = deriveSpace({ ...DEFAULT_SPACE }, true, 12);
check(
  "骨架明暗跟 look.Dark，不跟纸：夜里纸没深也深色、正午纸深但骨架仍浅",
  duskNoPaper.dark === true && noonDarkPaper.dark === false,
  `night=${duskNoPaper.dark} noon=${noonDarkPaper.dark}`,
);
const duskVars = spaceCssVars({ ...DEFAULT_SPACE }, false, 22);
check(
  "变量表：look-dark 与 Space Desk 调色板变量齐全且深浅成对",
  duskVars["--kn-space-look-dark"] === "1" &&
    noonLook.dark === false &&
    varsOn["--kn-space-look-dark"] === "0" &&
    duskVars["--kn-space-desk-card"] === "rgba(255, 255, 255, 0.065)" &&
    varsOn["--kn-space-desk-card"] === "rgba(255, 255, 255, 0.62)" &&
    duskVars["--kn-space-desk-glass-top"] === "rgba(20, 20, 26, 0.30)" &&
    duskVars["--kn-space-desk-ink"] === duskNoPaper.ink &&
    duskVars["--kn-space-desk-accent"] === duskNoPaper.accent.bg,
  `lookDark=${duskVars["--kn-space-look-dark"]} card=${duskVars["--kn-space-desk-card"]}`,
);
const { readFileSync: readSrcSpaceCheck } = await import("node:fs");
const spaceThemeSrc = readSrcSpaceCheck(new URL("../src/lib/spaceTheme.ts", import.meta.url), "utf8");
const spaceCssSrc = readSrcSpaceCheck(new URL("../src/styles/space.css", import.meta.url), "utf8");
check(
  "applySpaceTheme 写 data-space-dark（首帧脚本与 CSS 都靠它）",
  spaceThemeSrc.includes('root.dataset.spaceDark = vars["--kn-space-look-dark"] === "1" ? "1" : "0"'),
);
check(
  "space.css：侧栏拿到墨色并给虚线新建（透明底、14% 虚线）/空间坞/首页配了空间玻璃规则",
  spaceCssSrc.includes('html[data-space]:not([data-space="none"]) .kn-sidebar {') &&
    spaceCssSrc.includes("color: var(--kn-text);") &&
    /html\[data-space\]:not\(\[data-space="none"\]\) \.kn-sidebar-new \{[\s\S]*?background: transparent;[\s\S]*?border-color: color-mix\(in srgb, var\(--kn-text\) 14%, transparent\);/.test(spaceCssSrc) &&
    /html\[data-space\]:not\(\[data-space="none"\]\) \.kn-main\.is-home \{[\s\S]*?linear-gradient\(162deg/.test(spaceCssSrc),
);
check(
  "space.css：空间坞选中透明底 + chrome 强调色（spaceBar 的选中不铺玻璃底）",
  /html\[data-space\]:not\(\[data-space="none"\]\) \.kn-dock-dot\.is-current \{[\s\S]*?background: transparent;[\s\S]*?color: var\(--kn-chrome-accent\);/.test(spaceCssSrc),
);
check(
  "space.css：主区卡片圆角 10 px（ArcMD internal/app/view.go:734，空间主题与玻璃模式一致）",
  /html\[data-space\]:not\(\[data-space="none"\]\) \.kn-main \{\s*border-radius: 10px;/.test(spaceCssSrc),
);
check(
  "space.css：首页玻璃卡片保留、旧文件夹卡与半透明记一笔菜单不再残留",
  spaceCssSrc.includes("html[data-space]:not([data-space=\"none\"]) .kn-main.is-home .kn-home-card {") &&
    !spaceCssSrc.includes(".kn-home-primary") &&
    !spaceCssSrc.includes(".kn-folder-h0"),
);

const { readFileSync: readSrc } = await import("node:fs");
const appCssLocal = readSrc(new URL("../src/App.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const sidebarSrc = readSrc(new URL("../src/components/Sidebar.tsx", import.meta.url), "utf8");
const homeSrc = readSrc(new URL("../src/components/Home.tsx", import.meta.url), "utf8");
const titlebarSrc = readSrc(new URL("../src/components/TitleBar.tsx", import.meta.url), "utf8");
const appTsxSrc = readSrc(new URL("../src/App.tsx", import.meta.url), "utf8");
const quickCaptureSrc = readSrc(new URL("../src/components/QuickCapture.tsx", import.meta.url), "utf8");
check(
  "细节：新骨架与首页都进了按压反馈名单（ArcMD Scale(.92)）",
  [".kn-sidebar-new:active,", ".kn-dock-dot:active,", ".kn-home-card:active,", ".kn-home-search:active,", ".kn-quick-fab:active"].every(
    (line) => appCssLocal.includes(line),
  ),
);
check(
  "细节：新骨架与首页有 110ms 的底色/边框/缩放过渡",
  /\.kn-sidebar-new,\s*\n\s*\.kn-dock-dot,[\s\S]*?transition:[\s\S]*?background-color var\(--kn-dur-fast\) var\(--kn-ease-out\),/.test(appCssLocal),
);
check(
  "记一笔：放在写作区悬浮按钮（不在首页），菜单不透明且 3 个入口齐全",
  appTsxSrc.includes("workspace && !inMemory && !homeOpen && <QuickCapture />") &&
    !homeSrc.includes("kn-home-record") &&
    quickCaptureSrc.includes("kn-quick-fab") &&
    quickCaptureSrc.includes("createDailyNote") &&
    quickCaptureSrc.includes("newNote") &&
    quickCaptureSrc.includes("openAiPanel") &&
    /\.kn-quick-menu \{[\s\S]*?background: var\(--kn-raised\);/.test(appCssLocal) &&
    quickCaptureSrc.includes("随手速记") &&
    quickCaptureSrc.includes("新建文档") &&
    quickCaptureSrc.includes("问问 AI"),
);
check(
  "细节：图标分三档（主控 16 / 行内 15 / 小控 14）；空间坞选中 17 照 ArcMD spaceBarGlyph",
  sidebarSrc.includes('<Icon name="file" size={16} />') &&
    /<SpaceGlyph icon=\{spaceIcons\[vault\]\} name=\{spaceDisplayName\(vault, spaceNames\)\} size=\{17\} \/>/.test(sidebarSrc) &&
    /<Icon name="search" size=\{15\} \/>/.test(homeSrc) &&
    /<SpaceGlyph icon=\{spaceIcons\[vault\]\} name=\{spaceDisplayName\(vault, spaceNames\)\} size=\{14\.5\} \/>/.test(sidebarSrc) &&
    !titlebarSrc.includes("kn-tab-icon"),
);
check(
  "空间坞 DOM（ArcMD sidebar.go:2818-3083 spaceBar）：左 library 按钮（kn-dock-library + LibraryGlyph）、中只放当前库的 glyph（17 档）、右加号；不再把 recent 铺成多个圆点",
  sidebarSrc.includes('className="kn-dock-dot kn-dock-library"') &&
    sidebarSrc.includes("<LibraryGlyph />") &&
    sidebarSrc.includes("setVaultMenuOpen(!getState().vaultMenuOpen)") &&
    sidebarSrc.includes('className="kn-dock-list"') &&
    sidebarSrc.includes('className="kn-dock-row"') &&
    sidebarSrc.includes("size={17}") &&
    sidebarSrc.includes("kn-dock-dot kn-dock-add") &&
    !sidebarSrc.includes("recent.map(") &&
    !sidebarSrc.includes("recent.slice(0, 3)"),
);

check(
  "标题栏导航随主区：侧栏常显时按 sidebarWidth 让位（ArcMD 工具条在主区列内，view.go:691-760）",
  appCssLocal.includes("padding-left: calc(6px + var(--kn-titlebar-inset, 0px));") &&
    appTsxSrc.includes("const sidebarDocked = sidebarShown && sidebarOpen;") &&
    appTsxSrc.includes("const titlebarInset = sidebarDocked ? sidebarWidth + (spaceOn ? 30 : glass ? 20 : 0) - 4 : 0;") &&
    appTsxSrc.includes('"--kn-titlebar-inset": `${titlebarInset}px`') &&
    appTsxSrc.includes("const spaceOn = useStore((s) => s.space.colors.length > 0);"),
);

/* ── 首页页眉统计（ArcMD spacehome.go:871-998、:3459-3487、:3028-3075）── */
const indexRsSrc = readSrc(new URL("../src-tauri/src/index.rs", import.meta.url), "utf8");
const bridgeSrc = readSrc(new URL("../src/lib/bridge.ts", import.meta.url), "utf8");
check(
  "首页统计：索引算字数（汉字按字 / 字母数字按词），Note / NoteSummary 都带 words",
  indexRsSrc.includes("fn count_home_words(text: &str) -> u32") &&
    indexRsSrc.includes("fn is_home_cjk(c: char) -> bool") &&
    indexRsSrc.includes("words: u32,") &&
    indexRsSrc.includes("words: n.words,") &&
    indexRsSrc.includes("let words = count_home_words(&content);") &&
    bridgeSrc.includes("words: number;"),
);
check(
  "首页统计：日期「M 月 D 日 · 星期X」、本周篇数与字数、连续天数、一万以上「万字」（ArcMD spacehome.go:871-998）",
  homeSrc.includes("function formatWords(n: number): string") &&
    homeSrc.includes("today.getMonth() + 1} 月 ${today.getDate()} 日 · 星期${WEEKDAYS[today.getDay()]}") &&
    homeSrc.includes("function writingStreak(notes: NoteSummary[], now: number): number") &&
    homeSrc.includes("本周 ${weekCount} 篇更新 · ${formatWords(weekWords)}") &&
    homeSrc.includes(" · 连续 ${streak} 天") &&
    homeSrc.includes("kn-home-meta-date"),
);
check(
  "首页「探索」：关系图谱与标签入口可操作，替代无用的文件夹近况",
  homeSrc.includes("kn-explore-grid") &&
    homeSrc.includes("kn-explore-card kn-explore-graph") &&
    homeSrc.includes("openGraph()") &&
    homeSrc.includes('openPalette("search", `tag:${entry.tag}`)') &&
    homeSrc.includes("kn-explore-tag-list") &&
    !homeSrc.includes("kn-folder-card") &&
    !homeSrc.includes("buildFolders("),
);
check(
  "首页「探索」：两列栅格 + 16 px 间距、窄屏降一列；卡片 r16 / 阴影 / 图标块",
  /\.kn-explore-grid \{[\s\S]*?grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);[\s\S]*?gap: 16px;/.test(appCssLocal) &&
    appCssLocal.includes("@media (max-width: 860px)") &&
    /\.kn-explore-card \{[\s\S]*?min-height: 104px;[\s\S]*?border-radius: 16px;/.test(appCssLocal) &&
    /\.kn-explore-icon \{[\s\S]*?width: 36px;[\s\S]*?height: 36px;[\s\S]*?border-radius: 10px;/.test(appCssLocal) &&
    /\.kn-explore-tag \{[\s\S]*?height: 24px;/.test(appCssLocal),
);
check(
  "首页统计：日期行与 pulse 同排 gap 10（ArcMD spacehome.go:871-998）",
  /\.kn-home-meta \{[\s\S]*?display: flex;[\s\S]*?gap: 4px 10px;/.test(spaceCssSrc),
);

/* 命令面板：分组 / 行高 / 页脚对齐 ArcMD（internal/app/palette.go） */
const paletteSrc = readSrc(new URL("../src/components/Palette.tsx", import.meta.url), "utf8");
const paletteHostSrc = readSrc(new URL("../src/app/controller.ts", import.meta.url), "utf8");
check(
  "命令面板：行内边距 7/12、行内间距 10（palette.go:1070）",
  /\.kn-palette-item \{[\s\S]*?padding: 7px 12px;/.test(appCssLocal) &&
    /\.kn-palette-head \{[\s\S]*?gap: 10px;/.test(appCssLocal),
);
check(
  "命令面板：分组小标签 11px / 宽 64（palette.go:1094），命令都带分组",
  /\.kn-palette-kind \{[\s\S]*?width: 64px;[\s\S]*?font-size: 11px;/.test(appCssLocal) &&
    paletteSrc.includes("kn-palette-kind") &&
    paletteHostSrc.includes("group: string;") &&
    paletteHostSrc.includes('group: "查找",'),
);
check(
  "命令面板：选中胶囊圆角 7 / 强调色 16% / 90ms 曲线（palette.go:1091）",
  /\.kn-palette-pill \{[\s\S]*?border-radius: 7px;[\s\S]*?color-mix\(in srgb, var\(--kn-accent\) 16%, transparent\)[\s\S]*?var\(--kn-dur-quick\)/.test(
    appCssLocal,
  ) &&
    paletteSrc.includes("kn-palette-pill") &&
    paletteSrc.includes("useLayoutEffect"),
);
check(
  "命令面板：搜索框 16px、空态 10/12、高亮加粗 600（palette.go:1034/1065/1121）",
  /\.kn-palette-input input \{[\s\S]*?font-size: 16px;/.test(appCssLocal) &&
    /\.kn-palette-empty \{[\s\S]*?padding: 10px 12px;/.test(appCssLocal) &&
    /\.kn-palette-text mark \{[\s\S]*?font-weight: 600;/.test(appCssLocal),
);
check(
  "命令面板：结果区最高 max(80px, 100vh-190px)、面板 100vh-96px（palette.go:1068/1032）",
  /\.kn-palette-list \{[\s\S]*?max-height: max\(80px, calc\(100vh - 190px\)\);/.test(appCssLocal) &&
    /\.kn-palette \{[\s\S]*?max-height: calc\(100vh - 96px\);/.test(appCssLocal) &&
    !/\.kn-palette-footer \{/.test(appCssLocal) &&
    !/\.kn-palette-keys/.test(appCssLocal) &&
    /\.kn-palette-kind \{/.test(appCssLocal),
);
check(
  "命令面板：统一查询（ArcMD palette.go:878-1140）—— 无模式标签/页脚/行首图标，kind 是「最近 / 文档 / 内容 / 命令」",
  paletteSrc.includes('const PLACEHOLDER = "搜索文档、内容或执行命令"') &&
    !paletteSrc.includes("kn-palette-mode") &&
    !paletteSrc.includes("kn-palette-footer") &&
    !paletteSrc.includes("<Icon") &&
    paletteSrc.includes('"最近"') &&
    paletteSrc.includes('"内容"') &&
    paletteSrc.includes(">命令<"),
);
check(
  "命令面板：# 开头按标签过滤（ArcMD links.go:226-256 tagResults）—— 文档 kind「标签」，候选标签标 N 篇文档、点选补全 #名",
  paletteSrc.includes('const tagMode = q.startsWith("#")') &&
    paletteSrc.includes("const searchQuery = tagMode") &&
    paletteSrc.includes('tag:${tagName}') &&
    paletteSrc.includes('{ kind: "tagHit"; hit: SearchHit }') &&
    paletteSrc.includes('{ kind: "tag"; tag: TagCount }') &&
    paletteSrc.includes(">标签<") &&
    paletteSrc.includes("篇文档") &&
    paletteSrc.includes("setQuery(`#${row.tag.tag}`)") &&
    paletteSrc.includes("row.kind === \"tag\""),
);

/* ── 侧栏收藏瓷砖（ArcMD internal/app/favorites.go、theme.go:597-609）── */
check(
  "收藏瓷砖：47 px 高、r13、8 px 间距；图标 16 / 名称 10px（favorites.go 头部常量）",
  /\.kn-favorites \{[\s\S]*?gap: 8px;/.test(spaceCssSrc) &&
    /\.kn-favorite-tile \{[\s\S]*?height: 47px;[\s\S]*?border-radius: 13px;/.test(spaceCssSrc) &&
    /\.kn-favorite-name \{[\s\S]*?font-size: 10px;/.test(spaceCssSrc) &&
    sidebarSrc.includes('<Icon name="file" size={16} />') &&
    sidebarSrc.includes("kn-favorite-tile"),
);
check(
  "收藏瓷砖：打开态内圈 2 px、深浅两套填色（theme.go:597-609 favoriteFill/favoriteRim）",
  /\.kn-favorite-tile\.is-active \{[\s\S]*?inset 0 0 0 2px/.test(spaceCssSrc) &&
    /html\.dark \.kn-favorite-tile,\s*html\[data-space-dark="1"\] \.kn-favorite-tile \{[\s\S]*?rgba\(255, 255, 255, 0\.08\)/.test(spaceCssSrc) &&
    /html\.dark \.kn-favorite-tile\.is-active,\s*html\[data-space-dark="1"\] \.kn-favorite-tile\.is-active \{[\s\S]*?rgba\(255, 255, 255, 0\.13\)/.test(spaceCssSrc),
);
check(
  "收藏：侧栏读 favorites、右键菜单可收藏/取消收藏、宽度按 favoriteLayout 算列",
  sidebarSrc.includes("const favorites = useStore((s) => s.favorites);") &&
    sidebarSrc.includes('"收藏到侧栏"') &&
    sidebarSrc.includes('"取消收藏"') &&
    sidebarSrc.includes("function favoriteColumns(") &&
    sidebarSrc.includes("<Favorites") &&
    sidebarSrc.includes("onMenu={(event, path, title) =>"),
);

/* ── 空间头菜单（ArcMD internal/app/sidebar.go:1674-1782 spaceHeader）── */
check(
  "空间头：hover 铺底，右侧 24×24 的「空间菜单」按钮平时透明，hover / 聚焦 / 展开才显形",
  /\.kn-space-head:hover \{[\s\S]*?background: var\(--kn-hover\);/.test(appCssLocal) &&
    /\.kn-space-head-more \{[\s\S]*?width: 24px;[\s\S]*?height: 24px;[\s\S]*?opacity: 0;/.test(appCssLocal) &&
    /\.kn-space-head:hover \.kn-space-head-more,[\s\S]*?\.kn-space-head-more\[aria-expanded="true"\] \{[\s\S]*?opacity: 1;/.test(appCssLocal),
);
check(
  "空间菜单：空间头右键与 more 按钮都能打开；含 外观…/新建笔记/新建文件夹/今日笔记/刷新/打开库…/新建库…/关闭库",
  sidebarSrc.includes("className=\"kn-icon-btn kn-space-head-more\"") &&
    sidebarSrc.includes('aria-label="空间菜单"') &&
    sidebarSrc.includes("openSpaceMenuAt(event.clientX, event.clientY)") &&
    sidebarSrc.includes('label="外观…"') &&
    sidebarSrc.includes('label="打开库…"') &&
    sidebarSrc.includes('label="新建库…"') &&
    sidebarSrc.includes('label="关闭库"') &&
    sidebarSrc.includes('label="今日笔记"'),
);

/* ── 侧栏骨架：ArcMD 没有「首页」置顶卡与工具按钮（sidebar.go 369-760：收藏砖 → 空间头 → divider → 树） ── */
check(
  "侧栏：没有 ArcMD 没有的「首页」置顶卡与三颗工具按钮（空间头菜单 / 虚线新建 / 标题栏首页承担入口）",
  !sidebarSrc.includes("kn-sidebar-pin") &&
    !sidebarSrc.includes("kn-pin-card") &&
    !sidebarSrc.includes("kn-sidebar-tools") &&
    !sidebarSrc.includes('aria-label="新建笔记"') &&
    !sidebarSrc.includes('aria-label="新建文件夹"') &&
    !sidebarSrc.includes('aria-label="刷新"'),
);
check(
  "侧栏：空间头下是 ArcMD divider（18 高槽、发丝线两侧各缩 18，sidebar.go:1482-1504）",
  sidebarSrc.includes('className="kn-space-divider"') &&
    /\.kn-space-divider \{[\s\S]*?height: 18px;/.test(appCssLocal) &&
    /\.kn-space-divider::after \{[\s\S]*?left: 8px;[\s\S]*?right: 8px;[\s\S]*?height: 1px;[\s\S]*?rgba\(0, 0, 0, 0\.09\)/.test(appCssLocal) &&
    /html\.dark \.kn-space-divider::after,\s*html\[data-space-dark="1"\] \.kn-space-divider::after \{[\s\S]*?rgba\(255, 255, 255, 0\.12\)/.test(appCssLocal),
);

const controllerFreshSrc = readSrc(new URL("../src/app/controller.ts", import.meta.url), "utf8");
check(
  "首页统计：自写盘后主动刷新索引数据（watcher 跳过 self-written，不刷新则字数陈旧）",
  controllerFreshSrc.includes("void quiet(bridge.indexUpsert(path, markdown)).then(() => {") &&
    controllerFreshSrc.includes("if (path === loadedPath) void refreshIndexData();"),
  "flush() 在 indexUpsert 后调用 refreshIndexData()",
);
/* ── 首页「写作足迹」热力图（ArcMD spacehome.go:894-956 开关、1694-1730 卡、2509-2725 日历） ── */
check(
  "写作足迹：pulse 处是 22 高 r6 的开关（pad 0 7、gap 4、12px 500），aria-expanded 跟着开合（spacehome.go:894-956）",
  /\.kn-home-footprint-toggle \{[\s\S]*?display: inline-flex;[\s\S]*?gap: 4px;[\s\S]*?height: 22px;[\s\S]*?padding: 0 7px;[\s\S]*?border-radius: 6px;[\s\S]*?font-size: 12px;[\s\S]*?font-weight: 500;/.test(spaceCssSrc) &&
    /\.kn-home-footprint-toggle\.is-open \{[\s\S]*?background: var\(--kn-accent-soft\);[\s\S]*?color: var\(--kn-accent\);/.test(spaceCssSrc) &&
    homeSrc.includes('aria-label="写作足迹"') &&
    homeSrc.includes("aria-expanded={footprintOpen}") &&
    homeSrc.includes('<Icon name={footprintOpen ? "chevron-up" : "chevron-down"} size={11.5} />'),
);
check(
  "写作足迹卡：r20 / pad 14 20 / gap 8；53 周 371 格、窄 26 周、格 14.5 / 间距 3.5 / r3（spacehome.go:1694-1706、2509-2659）",
  /\.kn-heat-card \{[\s\S]*?gap: 8px;[\s\S]*?padding: 14px 20px;[\s\S]*?border-radius: 20px;/.test(spaceCssSrc) &&
    homeSrc.includes("const visibleCols = availW < 580 ? 26 : HOME_CAL_WEEKS;") &&
    homeSrc.includes("const gap = maxGridW >= 900 ? 3.5 : maxGridW < 420 ? 2.5 : 3;") &&
    homeSrc.includes("const cell = Math.min(14.5, Math.max(7, Math.floor(raw) / 2));") &&
    homeSrc.includes("radius: Math.min(3, Math.max(1.8, cell * 0.22)),") &&
    homeSrc.includes("const level = docs >= 8 ? 4 : docs >= 4 ? 3 : docs >= 2 ? 2 : docs >= 1 ? 1 : 0;"),
);
check(
  "写作足迹：标题/提示/meta 文案、少…多图例；热力档改用 --kn-heat-0..4 / --kn-heat-border 变量（spaceCssVars 按 ArcMD theme.go:2153-2192 spaceDeskHeatPalette 算好写进 html inline style），无彩兜底仍是浅 #ebedf0…#216e39、深 #2a2e37…#39d353",
  homeSrc.includes(">足迹<") &&
    homeSrc.includes("点任意一天查看当天更新，再点一次取消。") &&
    homeSrc.includes("近一年 {calendar.halfDocs} 次更新 · 最长连续 {calendar.longestStreak} 天") &&
    homeSrc.includes(">少<") &&
    homeSrc.includes(">多<") &&
    homeSrc.includes("取消选中日期") &&
    homeSrc.includes('aria-label="收起足迹"') &&
    /\.kn-heat-l0 \{\n  background: var\(--kn-heat-0\);/.test(spaceCssSrc) &&
    /\.kn-heat-l4 \{\n  background: var\(--kn-heat-4\);/.test(spaceCssSrc) &&
    /html\.dark,\nhtml\[data-space-dark="1"\] \{\n  --kn-heat-0: #2a2e37;[\s\S]*?--kn-heat-4: #39d353;\n  --kn-heat-border: rgba\(255, 255, 255, 0\.08\);/.test(spaceCssSrc),
);

/* ── 空间图标选择器（ArcMD internal/app/spaceicons.go:94-103、133-381） ── */
const pickerModule = readSrc(new URL("../src/lib/spaceIcons.ts", import.meta.url), "utf8");
const storeFreshSrc = readSrc(new URL("../src/lib/store.ts", import.meta.url), "utf8");
check(
  "空间图标：ArcMD spaceGlyph 三档（自选 symbol → emoji → 显示名首字母 monogram）与 icon: 前缀；图标集 56 个 Lucide glyph（spacesymbols.go）",
  sidebarSrc.includes("function SpaceGlyph(") &&
    sidebarSrc.includes("const symbol = spaceIconSymbol(icon);") &&
    sidebarSrc.includes("const emoji = spaceIconEmoji(icon);") &&
    sidebarSrc.includes("spaceMonogram(name)") &&
    pickerModule.includes('export const SPACE_SYMBOL_PREFIX = "icon:";') &&
    pickerModule.includes("export const SPACE_SYMBOLS: IconName[] = [") &&
    /export function searchSpaceEmoji\(/.test(pickerModule) &&
    /export function spaceIconSymbol\(/.test(pickerModule) &&
    /export function spaceIconEmoji\(/.test(pickerModule) &&
    pickerModule.includes('["🌱", "seedling"]') &&
    pickerModule.includes('["☕", "hot beverage"]'),
);
const spaceIconsModule = await import("../src/lib/spaceIcons.ts");
const emojiCatalog = spaceIconsModule.SPACE_EMOJI;
const emojiFirsts = spaceIconsModule.SPACE_EMOJI_CATEGORIES.map((cat) => `${cat.id}:${cat.first}`).join(",");
check(
  "空间图标：emoji 目录换成 ArcMD 全量（emojidata.go：Unicode 17.0 / emoji 15.0，8 类 1870 条按 Unicode 顺序、英文名照抄；searchSpaceEmoji 照 searchEmoji 每个词都要包含）",
  emojiCatalog.length === 1870 &&
    emojiFirsts === "smileys:0,nature:529,food:686,activities:814,travel:899,objects:1117,symbols:1378,flags:1601" &&
    emojiCatalog[0].emoji === "😀" &&
    emojiCatalog[0].name === "grinning face" &&
    emojiCatalog[1869].cat === "flags" &&
    spaceIconsModule.searchSpaceEmoji("seedling").map((entry) => entry.emoji).join("") === "🌱" &&
    spaceIconsModule.searchSpaceEmoji("hot beverage").map((entry) => entry.emoji).join("") === "☕" &&
    spaceIconsModule.searchSpaceEmoji("grinning face").length === 5 &&
    spaceIconsModule.searchSpaceEmoji("coffee").length === 0,
);
check(
  "空间图标选择器：272×310 r18 浮层、6 列 32 格（font 21）；tabs 高 26、搜索 26、8 个分类（spaceicons.go:133-381）",
  /\.kn-icon-picker \{[\s\S]*?width: 272px;[\s\S]*?height: 310px;[\s\S]*?padding: 10px 10px 8px;[\s\S]*?border-radius: 18px;/.test(spaceCssSrc) &&
    /\.kn-icon-picker-grid \{[\s\S]*?grid-template-columns: repeat\(6, minmax\(0, 1fr\)\);[\s\S]*?grid-auto-rows: 32px;/.test(spaceCssSrc) &&
    /\.kn-icon-cell \{[\s\S]*?width: 32px;[\s\S]*?height: 32px;[\s\S]*?font-size: 21px;/.test(spaceCssSrc) &&
    /\.kn-icon-picker-tab \{[\s\S]*?height: 26px;[\s\S]*?border-radius: 6px;[\s\S]*?font-size: 13px;[\s\S]*?font-weight: 600;/.test(spaceCssSrc) &&
    /\.kn-icon-picker-search \{[\s\S]*?height: 26px;/.test(spaceCssSrc) &&
    /\.kn-icon-picker-grid\.is-symbols \{[\s\S]*?gap: 8px;/.test(spaceCssSrc) &&
    sidebarSrc.includes('placeholder="搜索表情符号"') &&
    sidebarSrc.includes('aria-label="搜索表情"') &&
    sidebarSrc.includes('"表情符号"') &&
    sidebarSrc.includes('"图标集"') &&
    sidebarSrc.includes('aria-label="移除图标"') &&
    sidebarSrc.includes("未能找到相关表情"),
);
check(
  "空间图标选择器：SpaceGlyph 用在空间头与空间坞（默认回落显示名首字母 monogram，14.5 / 17）；点已选中的坞图标打开（sidebar.go:2986-2988）",
  sidebarSrc.includes("<SpaceGlyph icon={spaceIcons[vault]} name={spaceDisplayName(vault, spaceNames)} size={14.5} />") &&
    sidebarSrc.includes("<SpaceGlyph icon={spaceIcons[vault]} name={spaceDisplayName(vault, spaceNames)} size={17} />") &&
    sidebarSrc.includes('title="更改空间图标"') &&
    sidebarSrc.includes("setIconPicker((open) => (open?.path === vault ? null : { path: vault, left, top }))") &&
    sidebarSrc.includes("<SpaceIconPicker"),
);
check(
  "空间图标：没选图标时是 ArcMD monogram 档 —— 跳过空白/标点取首个字符大写、空串「·」、字号 size*0.85 与 weight 650（spaceicons.go:94-103、sidebar.go:1652-1665）",
  pickerModule.includes("export function spaceMonogram(name: string): string {") &&
    pickerModule.includes("if (!/[\\s\\p{P}]/u.test(ch)) return ch.toUpperCase();") &&
    pickerModule.includes('return chars[0] ?? "·";') &&
    sidebarSrc.includes("spaceMonogram(name)") &&
    sidebarSrc.includes("fontSize: size * 0.85") &&
    /\.kn-space-mono \{[\s\S]*?font-weight: 650;/.test(spaceCssSrc) &&
    !sidebarSrc.includes('<Icon name="library" size={size} />') &&
    !storeFreshSrc.includes("没记就用 library"),
);
check(
  "空间图标：spaceIcons 存 settings（store/controller 默认、解析、启动）；setSpaceIcon 写回并暴露给验收",
  storeFreshSrc.includes("spaceIcons: Record<string, string>;") &&
    controllerFreshSrc.includes("spaceIcons: Record<string, string>;") &&
    controllerFreshSrc.includes("export function setSpaceIcon(path: string, icon: string): void {") &&
    controllerFreshSrc.includes("if (icon) spaceIcons[path] = icon;") &&
    controllerFreshSrc.includes("else delete spaceIcons[path];") &&
    controllerFreshSrc.includes("settings = { ...settings, spaceIcons };") &&
    controllerFreshSrc.includes("setState({ recent: settings.recent, favorites: settings.favorites, recentCommands: settings.recentCommands, spaceIcons: settings.spaceIcons, spaceNames: settings.spaceNames, treeSorts: settings.treeSorts, attachmentDirs: settings.attachmentDirs, attachmentNames: settings.attachmentNames, gitConfigs: settings.gitConfigs, pageZoom: settings.pageZoom, docZooms: settings.docZooms, translateEngine: settings.translateEngine, ai: settings.ai, aiSecrets });") &&
    controllerFreshSrc.includes("setSpaceIcon: typeof setSpaceIcon;"),
);
check(
  "空间重命名：显示名存 spaceNames（store/controller 默认、解析、启动），setSpaceName 写回并清空回落文件夹名",
  storeFreshSrc.includes("spaceNames: Record<string, string>;") &&
    controllerFreshSrc.includes("spaceNames: Record<string, string>;") &&
    controllerFreshSrc.includes("export function setSpaceName(path: string, name: string): void {") &&
    controllerFreshSrc.includes("if (trimmed) spaceNames[path] = trimmed;") &&
    controllerFreshSrc.includes("else delete spaceNames[path];") &&
    controllerFreshSrc.includes("setState({ recent: settings.recent, favorites: settings.favorites, recentCommands: settings.recentCommands, spaceIcons: settings.spaceIcons, spaceNames: settings.spaceNames, treeSorts: settings.treeSorts, attachmentDirs: settings.attachmentDirs, attachmentNames: settings.attachmentNames, gitConfigs: settings.gitConfigs, pageZoom: settings.pageZoom, docZooms: settings.docZooms, translateEngine: settings.translateEngine, ai: settings.ai, aiSecrets });") &&
    controllerFreshSrc.includes("setSpaceName: typeof setSpaceName;") &&
    controllerFreshSrc.includes("[active ? basename(active) : null, spaceDisplayName(vault, getState().spaceNames)]"),
);
check(
  "空间重命名：空间菜单有「重命名空间…」、空间头行内输入（22 高 r5 强调色描边）；侧栏/标题栏/首页用自定义显示名，dock 当前项也用显示名",
  sidebarSrc.includes('label="重命名空间…"') &&
    sidebarSrc.includes("const [spaceRenaming, setSpaceRenaming] = useState(false);") &&
    sidebarSrc.includes('className="kn-space-name-input"') &&
    sidebarSrc.includes('aria-label="空间名称"') &&
    sidebarSrc.includes("{spaceRenaming ? (") &&
    sidebarSrc.includes("setSpaceName(vault, event.currentTarget.value);") &&
    sidebarSrc.includes("setSpaceRenaming(false);") &&
    sidebarSrc.includes('<span className="kn-space-head-title">{spaceDisplayName(vault, spaceNames)}</span>') &&
    sidebarSrc.includes('title="更改空间图标"') &&
    titlebarSrc.includes("spaceDisplayName(vault, spaceNames)") &&
    homeSrc.includes("spaceDisplayName(vault, spaceNames)") &&
    /\.kn-space-name-input \{[\s\S]*?height: 22px;[\s\S]*?border: 1px solid var\(--kn-accent\);[\s\S]*?border-radius: 5px;/.test(appCssLocal),
);
check(
  "在资源管理器中显示：空间菜单 / 树节点 / 无目标区 / 收藏瓷砖右键四处入口 → revealInExplorer，controller 走 opener reveal_item_in_dir（ArcMD app.go:2363-2373、sidebar.go:2683、favorites.go:309-311、i18n.go:109-118）",
  sidebarSrc.includes("revealInExplorer,") &&
    (sidebarSrc.match(/label="在资源管理器中显示"/g) ?? []).length === 4 &&
    sidebarSrc.includes("revealInExplorer(target.path)") &&
    sidebarSrc.includes("revealInExplorer(menu.favorite!.path)") &&
    sidebarSrc.includes("vault && revealInExplorer(vault)") &&
    controllerFreshSrc.includes('import { revealItemInDir } from "@tauri-apps/plugin-opener";') &&
    controllerFreshSrc.includes("export function revealInExplorer(path: string): void {") &&
    controllerFreshSrc.includes("let revealFile: (path: string) => Promise<void> = revealItemInDir;") &&
    controllerFreshSrc.includes("void revealFile(path).catch(") &&
    controllerFreshSrc.includes("setRevealFile: typeof setRevealFile;") &&
    titlebarSrc.includes("在资源管理器中显示文档") &&
    titlebarSrc.includes("revealInExplorer(active)"),
);
check(
  "在资源管理器中显示：命令面板有「在资源管理器中显示文档」（ArcMD palette.go:834 RevealDocumentInFileManager；Windows 文案 i18n.go:114）",
  controllerFreshSrc.includes('title: "在资源管理器中显示文档"') &&
    controllerFreshSrc.includes('id: "reveal-doc"') &&
    controllerFreshSrc.includes('group: "文件"'),
);
check(
  "命令面板：最近用过的命令（ArcMD palette.go:944-995 rememberCommand / idleResults）—— 去重、最多 5 个、空查询排前并标「最近使用」，查询时也优先",
  paletteSrc.includes("rememberCommand(row.command.id)") &&
    paletteSrc.includes("recentCommands.map((id, i) => [id, i])") &&
    paletteSrc.includes("} · 最近使用`") &&
    paletteSrc.includes("const recentIds = new Set(recentCommands);"),
);
check(
  "命令面板：recentCommands 存 settings（store/controller 默认、解析、启动），rememberCommand 写回并暴露给验收",
  storeFreshSrc.includes("recentCommands: string[];") &&
    controllerFreshSrc.includes("recentCommands: string[];") &&
    controllerFreshSrc.includes("const RECENT_COMMANDS = 5;") &&
    controllerFreshSrc.includes("export function rememberCommand(id: string): void {") &&
    controllerFreshSrc.includes(".slice(0, RECENT_COMMANDS);") &&
    controllerFreshSrc.includes("settings = { ...settings, recentCommands };") &&
    controllerFreshSrc.includes("setState({ recentCommands });") &&
    controllerFreshSrc.includes("recentCommands: Array.isArray(data.recentCommands)") &&
    controllerFreshSrc.includes("recentCommands: settings.recentCommands") &&
    controllerFreshSrc.includes("rememberCommand: typeof rememberCommand;"),
);
check(
  "命令面板：空间 kind（ArcMD palette.go:190-196）—— 其它库出「切换到 名字」（hint 是图标），空查询与查询都列（查询时按 fuzzyScore 打分排序），点选关面板切换库",
  paletteSrc.includes('{ kind: "space"; path: string; title: string; hint: string }') &&
    paletteSrc.includes("recentVaults") &&
    paletteSrc.includes("spaceDisplayName(path, spaceNames)") &&
    paletteSrc.includes('spaceIconEmoji(spaceIcons[path]) ?? ""') &&
    paletteSrc.includes(">空间<") &&
    paletteSrc.includes("void tryOpenVault(row.path)") &&
    paletteSrc.includes("const hit = fuzzyScore(q, space.title);") &&
    paletteSrc.includes("scored.sort((a, b) => b.score - a.score || a.order - b.order);"),
);
const pathsCopySrc = readSrc(new URL("../src/lib/paths.ts", import.meta.url), "utf8");
const iconsCopySrc = readSrc(new URL("../src/components/icons.tsx", import.meta.url), "utf8");
check(
  "复制路径（ArcMD copypath.go:15-38 relativeCopyPath / :94-117 copyEntryPaths）：树节点右键「复制相对路径」「复制绝对路径」，相对路径正斜杠按库根、绝对路径系统路径，写剪贴板并给 ArcMD 的 toast 文案",
  sidebarSrc.includes("copyEntryPath,") &&
    sidebarSrc.includes('label="复制相对路径"') &&
    sidebarSrc.includes('label="复制绝对路径"') &&
    sidebarSrc.includes("copyEntryPath(target.path, false)") &&
    sidebarSrc.includes("copyEntryPath(target.path, true)") &&
    pathsCopySrc.includes("export function relativeCopyPath(parent: string, child: string): string | null {") &&
    pathsCopySrc.includes('part === ".."') &&
    controllerFreshSrc.includes("let copyText: (text: string) => Promise<void> = (text) => navigator.clipboard.writeText(text);") &&
    controllerFreshSrc.includes("export function setCopyText(fn: ((text: string) => Promise<void>) | null): void {") &&
    controllerFreshSrc.includes("export function copyEntryPath(path: string, absolute: boolean): void {") &&
    controllerFreshSrc.includes('toast("无法获取路径。")') &&
    controllerFreshSrc.includes('toast(absolute ? "已复制绝对路径" : "已复制相对路径")') &&
    controllerFreshSrc.includes("setCopyText: typeof setCopyText;") &&
    iconsCopySrc.includes('| "copy"') &&
    iconsCopySrc.includes("copy: ("),
);
const treeSortCssSrc = readSrc(new URL("../src/App.css", import.meta.url), "utf8");
const treeSortSrc = readSrc(new URL("../src/lib/treeSort.ts", import.meta.url), "utf8");
check(
  "文件夹排序方式（ArcMD sidebar.go:3062-3085 sortMenu / treedrag.go:129-160 arrangeNodes）：三项单选（手动排序 / 按名称 / 按修改时间新→旧），按自然数序比名称、目录在前，按目录现算",
  treeSortSrc.includes('export type TreeSortMode = "" | "name" | "modified";') &&
    treeSortSrc.includes('"": "手动排序"') &&
    treeSortSrc.includes('name: "按名称"') &&
    treeSortSrc.includes('modified: "按修改时间（新→旧）"') &&
    treeSortSrc.includes("export function compareNaturalText(") &&
    treeSortSrc.includes("export function sortTreeChildren") &&
    treeSortSrc.includes("if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;") &&
    treeSortSrc.includes("return (b.mtimeMs ?? 0) - (a.mtimeMs ?? 0);") &&
    treeSortSrc.includes("export function sortTreeNodes") &&
    storeFreshSrc.includes("treeSorts: Record<string, Record<string, string>>;") &&
    storeFreshSrc.includes("treeSorts: {},") &&
    controllerFreshSrc.includes("treeSorts: Record<string, Record<string, string>>;") &&
    controllerFreshSrc.includes("treeSorts: {},") &&
    controllerFreshSrc.includes("function parseTreeSorts(raw: unknown)") &&
    controllerFreshSrc.includes('if (mode === "name" || mode === "modified") map[dir.toLowerCase()] = mode;') &&
    controllerFreshSrc.includes("export function setTreeSort(dir: string, mode: string): void {") &&
    controllerFreshSrc.includes("treeSorts: settings.treeSorts") &&
    controllerFreshSrc.includes("setTreeSort: typeof setTreeSort;") &&
    sidebarSrc.includes("useMemo") &&
    sidebarSrc.includes("sortTreeNodes(treeSource, vault ?? \"\"") &&
    sidebarSrc.includes("const treeSorts = useStore((s) => s.treeSorts);") &&
    sidebarSrc.includes("<SortMenu dir={target.path} onPick={() => setMenu(null)} />") &&
    sidebarSrc.includes("vault && <SortMenu dir={vault} onPick={() => setMenu(null)} />") &&
    sidebarSrc.includes("role=\"menuitemradio\"") &&
    sidebarSrc.includes("aria-checked={current === mode}") &&
    sidebarSrc.includes("setTreeSort(dir, mode)") &&
    sidebarSrc.includes("排序方式") &&
    iconsCopySrc.includes('| "arrow-up-down"') &&
    treeSortCssSrc.includes(".kn-menu-sub-toggle.is-open .kn-menu-sub-arrow") &&
    treeSortCssSrc.includes(".kn-submenu-item.is-checked .kn-menu-sub-check"),
);
const trashDialogSrc = readSrc(new URL("../src/components/TrashDialog.tsx", import.meta.url), "utf8");
const trashCssSrc = readSrc(new URL("../src/styles/space.css", import.meta.url), "utf8");
const trashLibSrc = readSrc(new URL("../src-tauri/src/lib.rs", import.meta.url), "utf8");
check(
  "最近删除（ArcMD library.go:982-1160 libTrash ↔ KN 库内 .kn/trash）：Rust 四个命令（trash_delete / trash_list / trash_restore / trash_purge，30 天保留、重名编号、库外路径拒绝）、bridge 类型与调用、controller openTrash / closeTrash / restoreTrashItem / purgeTrashItem、deleteNode 改走 trashDelete 并改文案、TrashDialog 520 宽对话框（最近删除 / 这里什么都没有 / 恢复 N / 彻底删除 N）、空间菜单入口与样式",
  trashLibSrc.includes("fn trash_delete(vault: String, path: String) -> Result<TrashItem, String>") &&
    trashLibSrc.includes("fn trash_list(vault: String) -> Result<Vec<TrashItem>, String>") &&
    trashLibSrc.includes("fn trash_restore(vault: String, id: String) -> Result<String, String>") &&
    trashLibSrc.includes("fn trash_purge(vault: String, id: String) -> Result<(), String>") &&
    trashLibSrc.includes("const TRASH_KEEP_MS: i64 = 30 * 24 * 60 * 60 * 1000;") &&
    trashLibSrc.includes('join(".kn").join("trash")') &&
    trashLibSrc.includes("fn trash_relative(") &&
    trashLibSrc.includes("            trash_delete,") &&
    trashLibSrc.includes("mod trash_tests") &&
    bridgeSrc.includes("export interface TrashItem {") &&
    bridgeSrc.includes("export function trashDelete(vault: string, path: string): Promise<TrashItem> {") &&
    bridgeSrc.includes("export function trashList(vault: string): Promise<TrashItem[]>") &&
    bridgeSrc.includes("export function trashRestore(vault: string, id: string): Promise<string>") &&
    bridgeSrc.includes("export function trashPurge(vault: string, id: string): Promise<void>") &&
    storeFreshSrc.includes("trashOpen: boolean;") &&
    storeFreshSrc.includes("trashItems: TrashItem[];") &&
    storeFreshSrc.includes("trashOpen: false,") &&
    controllerFreshSrc.includes("export function openTrash(): void {") &&
    controllerFreshSrc.includes("export function closeTrash(): void {") &&
    controllerFreshSrc.includes("export async function restoreTrashItem(id: string): Promise<void> {") &&
    controllerFreshSrc.includes("export async function purgeTrashItem(id: string): Promise<void> {") &&
    controllerFreshSrc.includes("await bridge.trashDelete(vault, path);") &&
    controllerFreshSrc.includes("删除后可在「最近删除」里恢复（保留 30 天）。") &&
    controllerFreshSrc.includes('title: "彻底删除"') &&
    trashDialogSrc.includes("export function TrashDialog()") &&
    trashDialogSrc.includes("kn-dialog kn-trash") &&
    trashDialogSrc.includes('aria-labelledby="kn-trash-title"') &&
    trashDialogSrc.includes("这里什么都没有") &&
    trashDialogSrc.includes("保留 30 天") &&
    trashDialogSrc.includes("恢复 ${item.name}") &&
    trashDialogSrc.includes("彻底删除 ${item.name}") &&
    trashDialogSrc.includes("trashTimeLabel") &&
    appTsxSrc.includes('import { TrashDialog } from "./components/TrashDialog";') &&
    appTsxSrc.includes("<TrashDialog />") &&
    sidebarSrc.includes("openTrash,") &&
    sidebarSrc.includes('label="最近删除…"') &&
    trashCssSrc.includes(".kn-dialog.kn-trash") &&
    trashCssSrc.includes("width: min(520px, calc(100% - 48px));") &&
    trashCssSrc.includes(".kn-trash-act.is-danger"),
);
const writingZoomCssSrc = readSrc(new URL("../src/styles/writing.css", import.meta.url), "utf8");
const zoomIconsSrc = readSrc(new URL("../src/components/icons.tsx", import.meta.url), "utf8");
check(
  "页面缩放（ArcMD pagezoom.go:14-158 + prefs.go:24-27 NormalizePageZoom/StepPageZoom）：settings.pageZoom 50%–200% 步进 10%、store.pageZoom、更多菜单「页面缩放」行（缩小页面 / 百分比重置为 100% / 放大页面，KeepOpen）、--kn-page-zoom 写到 .kn-app、.milkdown .ProseMirror 的 CSS zoom（不缩放 .milkdown）、缩放时 .kn-app.is-page-zoomed 收起块手柄（floating-ui 的 flip 在 zoom 下会把手柄翻到右边撑出横向滚动条）、命令面板三条缩放命令",
  controllerFreshSrc.includes("pageZoom: number;") &&
    controllerFreshSrc.includes("export const PAGE_ZOOM_MIN = 0.5;") &&
    controllerFreshSrc.includes("export const PAGE_ZOOM_MAX = 2;") &&
    controllerFreshSrc.includes("export const PAGE_ZOOM_STEP = 0.1;") &&
    controllerFreshSrc.includes("export function normalizePageZoom(zoom: number): number {") &&
    controllerFreshSrc.includes("export function stepPageZoom(current: number, delta: number): number {") &&
    controllerFreshSrc.includes("export function setPageZoom(zoom: number): void {") &&
    controllerFreshSrc.includes("export function zoomBy(delta: number): void {") &&
    controllerFreshSrc.includes("pageZoom: settings.pageZoom") &&
    controllerFreshSrc.includes('pageZoom: normalizePageZoom(typeof data.pageZoom === "number" ? data.pageZoom : 1),') &&
    controllerFreshSrc.includes("setPageZoom: (zoom: number) => void;") &&
    controllerFreshSrc.includes('id: "zoom-in"') &&
    controllerFreshSrc.includes('id: "zoom-out"') &&
    controllerFreshSrc.includes('id: "zoom-reset"') &&
    storeFreshSrc.includes("pageZoom: number;") &&
    storeFreshSrc.includes("pageZoom: 1,") &&
    titlebarSrc.includes('className="kn-menu-zoom"') &&
    titlebarSrc.includes('aria-label="缩小页面"') &&
    titlebarSrc.includes('aria-label="放大页面"') &&
    titlebarSrc.includes('aria-label="重置为 100%"') &&
    titlebarSrc.includes("zoomBy(-1)") &&
    titlebarSrc.includes("zoomBy(1)") &&
    titlebarSrc.includes("Math.round(pageZoom * 100)") &&
    titlebarSrc.includes("pageZoom <= PAGE_ZOOM_MIN") &&
    titlebarSrc.includes("pageZoom >= PAGE_ZOOM_MAX") &&
    appTsxSrc.includes('"--kn-page-zoom": pageZoom') &&
    writingZoomCssSrc.includes(".kn-editor .milkdown .ProseMirror {\n  zoom: var(--kn-page-zoom, 1);") &&
    !writingZoomCssSrc.includes(".kn-editor .milkdown {\n  zoom") &&
    appTsxSrc.includes('pageZoom !== 1 ? " is-page-zoomed" : ""') &&
    writingZoomCssSrc.includes(".kn-app.is-page-zoomed .kn-editor .milkdown-block-handle {") &&
    writingZoomCssSrc.includes(".kn-zoom-capsule {") &&
    writingZoomCssSrc.includes(".kn-zoom-reset.is-modified") &&
    zoomIconsSrc.includes('| "zoom-in"'),
);
const pageZoomPillSrc = readSrc(new URL("../src/components/PageZoomPill.tsx", import.meta.url), "utf8");
check(
  "页面缩放补全（ArcMD pagezoom.go:123-177）：右上角百分比胶囊（pageZoomButton，zoom≠100% 才显示，28 高 / 圆角 7 / 12px 500 / accent 底 / aria-label 页面缩放 / tooltip 页面缩放：N%），点开 pageZoomMenu：放大页面 / 缩小页面 / 重置为 100% / 分隔线 / 五个预设 75% 100% 125% 150% 200%（当前档打勾、越界禁用在 50%/200%）",
  pageZoomPillSrc.includes("export const PAGE_ZOOM_PRESETS = [0.75, 1, 1.25, 1.5, 2];") &&
    pageZoomPillSrc.includes('className="kn-zoom-pill"') &&
    pageZoomPillSrc.includes('aria-label="页面缩放"') &&
    pageZoomPillSrc.includes("title={`页面缩放：${pct}%`}") &&
    pageZoomPillSrc.includes('aria-haspopup="menu"') &&
    pageZoomPillSrc.includes('className="kn-menu kn-zoom-pop"') &&
    pageZoomPillSrc.includes('role="menu"') &&
    pageZoomPillSrc.includes("放大页面") &&
    pageZoomPillSrc.includes("缩小页面") &&
    pageZoomPillSrc.includes("重置为 100%") &&
    pageZoomPillSrc.includes("zoomBy(1)") &&
    pageZoomPillSrc.includes("zoomBy(-1)") &&
    pageZoomPillSrc.includes('role="menuitemradio"') &&
    pageZoomPillSrc.includes("aria-checked={checked}") &&
    pageZoomPillSrc.includes("data-zoom-pct={presetPct}") &&
    pageZoomPillSrc.includes("if (pageZoom === 1) return null;") &&
    pageZoomPillSrc.includes('event.key !== "Escape"') &&
    pageZoomPillSrc.includes("disabled={pageZoom >= PAGE_ZOOM_MAX}") &&
    pageZoomPillSrc.includes("disabled={pageZoom <= PAGE_ZOOM_MIN}") &&
    pageZoomPillSrc.includes("disabled={pageZoom === 1}") &&
    appTsxSrc.includes('import { PageZoomPill } from "./components/PageZoomPill";') &&
    appTsxSrc.includes("{workspace && active && !inMemory && !homeOpen && <PageZoomPill />}") &&
    writingZoomCssSrc.includes(".kn-zoom-pill-anchor {") &&
    writingZoomCssSrc.includes("height: 28px;") &&
    writingZoomCssSrc.includes("border-radius: 7px;") &&
    writingZoomCssSrc.includes("background: var(--kn-accent-soft);") &&
    writingZoomCssSrc.includes(".kn-zoom-pop {") &&
    writingZoomCssSrc.includes("left: auto;"),
);
const zoomKeymapSrc = readSrc(new URL("../src/lib/keymap.ts", import.meta.url), "utf8");
check(
  "页面缩放快捷键（ArcMD keymap.go:35-42 zoomInDefaults / :72-74、:191-197 withKey、palette.go:813-816）：放大页面 Ctrl+= / 缩小页面 Ctrl+- / 重置页面缩放 Ctrl+0（界面组，可改键），KEYMAP_RUNNERS 接 zoomBy(±1) / setPageZoom(1)，命令面板三条缩放命令的 hint 跟着 keyHint 走，更多菜单缩放钮 title 带当前键位",
  zoomKeymapSrc.includes('{ id: "zoom-in", title: "放大页面", group: "界面", defaultKey: "Ctrl+=", keywords: "zoom in 放大 页面 缩放" }') &&
    zoomKeymapSrc.includes('{ id: "zoom-out", title: "缩小页面", group: "界面", defaultKey: "Ctrl+-", keywords: "zoom out 缩小 页面 缩放" }') &&
    zoomKeymapSrc.includes('{ id: "zoom-reset", title: "重置页面缩放", group: "界面", defaultKey: "Ctrl+0", keywords: "zoom reset 重置 页面 缩放" }') &&
    controllerFreshSrc.includes('"zoom-in": () => zoomBy(1),') &&
    controllerFreshSrc.includes('"zoom-out": () => zoomBy(-1),') &&
    controllerFreshSrc.includes('"zoom-reset": () => setPageZoom(1),') &&
    controllerFreshSrc.includes('hint: keyHint("zoom-in"),') &&
    controllerFreshSrc.includes('hint: keyHint("zoom-out"),') &&
    controllerFreshSrc.includes('hint: keyHint("zoom-reset"),') &&
    titlebarSrc.includes("function zoomTip(tip: string, key: string | null | undefined): string") &&
    titlebarSrc.includes('title={zoomTip("缩小页面", keymap["zoom-out"])}') &&
    titlebarSrc.includes('title={zoomTip("重置为 100%", keymap["zoom-reset"])}') &&
    titlebarSrc.includes('title={zoomTip("放大页面", keymap["zoom-in"])}'),
);
check(
  "每篇文档自己的页面缩放（ArcMD pagezoom.go:26-38 pageZoomFor / :78-96 setPageZoomFor、document.go:300 baseZoom）：settings.docZooms 按文档绝对路径记 docZoom（store.docZooms），pageZoomFor = docZoom → 载入时记下的 baseZoom → 默认 pageZoom；setPageZoom 同时写当前文档 docZooms 与默认 pageZoom，zoomBy 用当前文档的 pageZoom；doSync / adoptUntitled / 冲突副本 / closeVault 载入或关闭时 applyDocZoom，applyPathChange 重映射 docZooms 键",
  controllerFreshSrc.includes("docZooms: Record<string, number>;") &&
    controllerFreshSrc.includes("export function pageZoomFor(path: string | null): number {") &&
    controllerFreshSrc.includes("docZooms: parseDocZooms(data.docZooms),") &&
    controllerFreshSrc.includes("function parseDocZooms(raw: unknown): Record<string, number> {") &&
    controllerFreshSrc.includes("const nextDocZooms = docPath ? { ...docZooms, [docPath]: next } : docZooms;") &&
    controllerFreshSrc.includes("settings = { ...settings, pageZoom: next, docZooms: nextDocZooms };") &&
    controllerFreshSrc.includes("setState({ pageZoom: next, docZooms: nextDocZooms });") &&
    controllerFreshSrc.includes("setPageZoom(stepPageZoom(getState().pageZoom, delta));") &&
    controllerFreshSrc.includes("docZooms: settings.docZooms,") &&
    (controllerFreshSrc.match(/applyDocZoom\(/g) || []).length >= 6 &&
    controllerFreshSrc.includes("docZooms: Object.fromEntries(Object.entries(s.docZooms).map(([p, zoom]) => [replace(p) ?? p, zoom])),") &&
    storeFreshSrc.includes("docZooms: Record<string, number>;") &&
    storeFreshSrc.includes("docZooms: {},"),
);
check(
  "命令面板空查询的「最近」= 最近展示过的文档（ArcMD search.go:857-875 recentPlaces / palette.go:962-971）：倒着走导航历史，排除当前这篇、库外与不在索引里的路径，最多 4 篇，不是按修改时间排的笔记",
  controllerFreshSrc.includes("export function recentDocPlaces(limit: number): string[] {") &&
    controllerFreshSrc.includes("for (let i = navStack.length - 1; i >= 0 && out.length < limit; i--) {") &&
    controllerFreshSrc.includes("if (seen.has(key) || !isWithin(vault, path)) continue;") &&
    controllerFreshSrc.includes("const byKey = new Map(notes.map((note) => [note.path.toLowerCase(), note.path]));") &&
    controllerFreshSrc.includes('const current = (active ?? docPath ?? "").toLowerCase();') &&
    controllerFreshSrc.includes("const known = byKey.get(key);") &&
    paletteSrc.includes("recentDocPlaces,") &&
    paletteSrc.includes("for (const path of recentDocPlaces(IDLE_RECENT)) {") &&
    paletteSrc.includes("const byPath = new Map(notes.map((note) => [note.path, note]));") &&
    !paletteSrc.includes("const recent = notes.slice(0, IDLE_RECENT);"),
);
check(
  "收藏瓷砖右键菜单（ArcMD favorites.go:293-312）：「重命名…」进 200 宽的下浮输入（renameUnder :327-345）、「从收藏中移除」toggleFavorite、复制相对/绝对路径与在资源管理器中显示走同一套入口；不搬「在分屏中打开」「复制」（KN 无分屏与条目剪贴板）",
  sidebarSrc.includes("favorite?: { path: string; title: string };") &&
    sidebarSrc.includes("const [favoriteRenaming, setFavoriteRenaming] = useState<string | null>(null);") &&
    sidebarSrc.includes('label="重命名…"') &&
    sidebarSrc.includes("setFavoriteRenaming(menu.favorite!.path);") &&
    sidebarSrc.includes('label="从收藏中移除"') &&
    sidebarSrc.includes("run(() => toggleFavorite(menu.favorite!.path))") &&
    sidebarSrc.includes("run(() => copyEntryPath(menu.favorite!.path, false))") &&
    sidebarSrc.includes("run(() => copyEntryPath(menu.favorite!.path, true))") &&
    sidebarSrc.includes("run(() => revealInExplorer(menu.favorite!.path))") &&
    sidebarSrc.includes("function FavoriteRename({ path, initial, onDone }") &&
    sidebarSrc.includes('aria-label="收藏名称"') &&
    sidebarSrc.includes('void renameNode(path, value).then((ok) => {') &&
    sidebarSrc.includes("onContextMenu={(event) => {") &&
    sidebarSrc.includes("data-path={path}") &&
    /\.kn-favorite-tile \{[\s\S]*?height: 47px;[\s\S]*?width: 100%;[\s\S]*?border-radius: 13px;/.test(spaceCssSrc) &&
    /\.kn-favorite-cell \{[\s\S]*?position: relative;/.test(spaceCssSrc) &&
    /\.kn-favorite-rename \{[\s\S]*?top: calc\(100% \+ 6px\);[\s\S]*?width: 200px;[\s\S]*?height: 28px;[\s\S]*?border-radius: 6px;/.test(spaceCssSrc),
);
const fuzzySrc = readSrc(new URL("../src/lib/fuzzy.ts", import.meta.url), "utf8");
check(
  "命令面板模糊打分（ArcMD internal/fuzzy/fuzzy.go:14-134 的字面部分 + palette.go:878-948）：子序列按连击 / 串首 / 词首加分、分×100−长度；空白分词 AND、双词都中再按整串 +500+分/4；ScoreWithHint 标题全中 +5000，否则逐词 标题 +300 / 提示 分÷2；Palette 文档按标题→相对路径、命令按标题→keywords、空间按标题打分排序，最近命令 +12；不搬拼音（fuzzy.go:77-95 的 HasHanzi / pinyin.ScoreToken）",
  fuzzySrc.includes("export interface FuzzyResult {") &&
    fuzzySrc.includes("export const FUZZY_RECENT_BONUS = 12;") &&
    fuzzySrc.includes("function scoreLiteral(query: string, s: string): FuzzyResult {") &&
    fuzzySrc.includes("const q = [...query];") &&
    fuzzySrc.includes("score += 1 + run * 2;") &&
    fuzzySrc.includes("else if (!WORD_CHAR.test(prev)) score += 5;") &&
    fuzzySrc.includes("return { score: score * 100 - [...s].length, ok: true };") &&
    fuzzySrc.includes("export function fuzzyScore(query: string, s: string): FuzzyResult {") &&
    fuzzySrc.includes("const fields = q.split(/\\s+/);") &&
    fuzzySrc.includes("if (seq.ok) total += 500 + Math.floor(seq.score / 4);") &&
    fuzzySrc.includes("export function fuzzyScoreWithHint(query: string, title: string, hint: string): FuzzyResult {") &&
    fuzzySrc.includes("if (inTitle.ok) return { score: inTitle.score + 5000, ok: true };") &&
    fuzzySrc.includes("if (inTitlePart.ok) total += inTitlePart.score + 300;") &&
    fuzzySrc.includes("else total += Math.floor(inHintPart.score / 2);") &&
    paletteSrc.includes('import { FUZZY_RECENT_BONUS, fuzzyScore, fuzzyScoreWithHint } from "../lib/fuzzy";') &&
    paletteSrc.includes("const hit = fuzzyScoreWithHint(q, note.title, note.rel);") &&
    paletteSrc.includes("let hit = fuzzyScore(q, command.title);") &&
    paletteSrc.includes("if (!hit.ok && command.keywords) hit = fuzzyScoreWithHint(q, command.title, command.keywords);") &&
    paletteSrc.includes("score: hit.score + (rank.has(command.id) ? FUZZY_RECENT_BONUS : 0), order") &&
    paletteSrc.includes("const hit = fuzzyScore(q, space.title);") &&
    (paletteSrc.match(/scored\.sort\(\(a, b\) => b\.score - a\.score \|\| a\.order - b\.order\);/g) || []).length >= 3 &&
    !paletteSrc.includes("command.title.toLowerCase().includes(needle)") &&
    !paletteSrc.includes("space.title.toLowerCase().includes(needle)") &&
    !paletteSrc.includes("rankNotes(") &&
    !paletteSrc.includes('from "../editor/suggest"'),
);
/* ── 热力档按空间首色 HSB 着色（ArcMD theme.go:2153-2192 spaceDeskHeatPalette） ── */
const heatBlueLight = spaceDeskHeatPalette("#6CBAD9", 1, false, "#1c1c1c");
const heatBlueDark = spaceDeskHeatPalette("#6CBAD9", 1, true, "#f0f0f0");
const heatPinkLight = spaceDeskHeatPalette("#F29BBB", 1, false, "#1c1c1c");
const heatWhite = spaceDeskHeatPalette("#FFFFFF", 1, false, "#1c1c1c");
const heatLowIntensity = spaceDeskHeatPalette("#6CBAD9", 0.05, false, "#1c1c1c");
const heatVarsBlue = spaceCssVars({ ...DEFAULT_SPACE, colors: ["#6CBAD9"], timeGradient: false }, false, 12);
const heatVarsNone = spaceCssVars({ ...DEFAULT_SPACE, colors: [], timeGradient: false }, false, 12);
check(
  "热力档按空间首色 HSB 着色（ArcMD theme.go:2153-2192 spaceDeskHeatPalette）：#6CBAD9 浅 #dbe7ed→#1a5b75、深 #2d323a→#55b9e0；#F29BBB 尾档 #751a3b 与蓝不同；纯白 / 浓度 0.05 退回无彩 greens；浅色边框用空间墨色 11%（rgba(28, 28, 28, 0.11)）；选中某天后其余 level>0 格朝 heat[0] 混 45%（spacehome.go:2646-2648）",
  heatBlueLight.chromatic === true &&
    heatBlueLight.colors.join(",") === "#dbe7ed,#99d2e8,#5aaccc,#3285a6,#1a5b75" &&
    heatBlueLight.border === "rgba(28, 28, 28, 0.11)" &&
    heatBlueDark.colors.join(",") === "#2d323a,#2d5261,#34718a,#3b94b8,#55b9e0" &&
    heatBlueDark.border === "rgba(255, 255, 255, 0.08)" &&
    heatPinkLight.chromatic === true &&
    heatPinkLight.colors.join(",") === "#eadde4,#e899b6,#cc5a84,#a6325c,#751a3b" &&
    heatPinkLight.colors[4] !== heatBlueLight.colors[4] &&
    heatWhite.chromatic === false &&
    heatWhite.colors.join(",") === "#ebedf0,#9be9a8,#40c463,#30a14e,#216e39" &&
    heatLowIntensity.chromatic === false &&
    heatLowIntensity.colors[0] === "#ebedf0" &&
    heatVarsBlue["--kn-heat-0"] === "#dbe7ed" &&
    heatVarsBlue["--kn-heat-4"] === "#1a5b75" &&
    heatVarsBlue["--kn-heat-border"] === "rgba(28, 28, 28, 0.11)" &&
    heatVarsNone["--kn-heat-4"] === "#216e39" &&
    homeSrc.includes("...(selectedDay !== null && cell.date !== selectedDay && cell.level > 0") &&
    homeSrc.includes("color-mix(in srgb, var(--kn-heat-${cell.level}) 55%, var(--kn-heat-0))"),
  JSON.stringify({ heatBlueLight, heatBlueDark, heatPinkLight, heatWhite }),
);/* ── 导航 / 文件 / 视图快捷键补全（ArcMD keymap.go:44-74 bindings） ── */
const navKeymapSrc = readSrc(new URL("../src/lib/keymap.ts", import.meta.url), "utf8");
check(
  "键盘导航 / 文件 / 视图快捷键补全（ArcMD keymap.go:44-74 bindings）：新建文件夹 Ctrl+Shift+N、今日笔记 Ctrl+Alt+T、从磁盘重新载入 Ctrl+R、后退 Ctrl+[、前进 Ctrl+]、切换全宽显示 Ctrl+Alt+P；KEYMAP_RUNNERS 接 beginCreate / createDailyNote / reloadActive / goBack / goForward / setEditorWidth；命令面板同名命令带 keyHint",
  navKeymapSrc.includes('{ id: "new-folder", title: "新建文件夹", group: "文件", defaultKey: "Ctrl+Shift+N", keywords: "new folder 新建 文件夹" }') &&
    navKeymapSrc.includes('{ id: "daily", title: "今日笔记", group: "文件", defaultKey: "Ctrl+Alt+T", keywords: "daily note journal 每日 日记 今日" }') &&
    navKeymapSrc.includes('{ id: "back", title: "后退", group: "导航", defaultKey: "Ctrl+[", keywords: "back history 后退 返回 历史" }') &&
    navKeymapSrc.includes('{ id: "forward", title: "前进", group: "导航", defaultKey: "Ctrl+]", keywords: "forward history 前进 历史" }') &&
    navKeymapSrc.includes('{ id: "full-width", title: "切换全宽显示", group: "界面", defaultKey: "Ctrl+Alt+P", keywords: "full width 全宽 铺满 列宽" }') &&
    navKeymapSrc.includes('{ id: "reload", title: "从磁盘重新载入", group: "文件", defaultKey: "Ctrl+R", keywords: "reload refresh 重新载入 刷新 磁盘" }') &&
    controllerFreshSrc.includes('"new-folder": () => {') &&
    controllerFreshSrc.includes('if (vault) void beginCreate(vault, "folder");') &&
    controllerFreshSrc.includes("daily: () => void createDailyNote(),") &&
    controllerFreshSrc.includes("back: goBack,") &&
    controllerFreshSrc.includes("forward: goForward,") &&
    controllerFreshSrc.includes('"full-width": () => setEditorWidth(getState().editorWidth === "full" ? "content" : "full"),') &&
    controllerFreshSrc.includes("reload: () => void reloadActive(),") &&
    controllerFreshSrc.includes('hint: keyHint("daily"),') &&
    controllerFreshSrc.includes('hint: keyHint("new-folder"),') &&
    controllerFreshSrc.includes('hint: keyHint("back"),') &&
    controllerFreshSrc.includes('hint: keyHint("forward"),') &&
    controllerFreshSrc.includes('hint: keyHint("reload"),') &&
    controllerFreshSrc.includes('hint: keyHint("full-width"),') &&
    controllerFreshSrc.includes('id: "reload-doc",'),
);
/* ── 清理未引用附件（ArcMD attachments_cleanup.go:334-600）── */
const libAttachSrc = readSrc(new URL("../src-tauri/src/lib.rs", import.meta.url), "utf8");
const cleanupDialogSrc = readSrc(new URL("../src/components/AttachmentCleanupDialog.tsx", import.meta.url), "utf8");
check(
  "清理未引用附件（ArcMD attachments_cleanup.go:334-384 scanUnusedAttachments / :386-508 openAttachmentCleanup·runAttachmentCleanup / :510-600 attachmentCleanupView）：Rust unused_attachments 只扫 assets/ 与 *.assets/ 下没被任何 .md 提到（含 %20）的文件、按相对路径排序并注册进 handler；bridge.unusedAttachments → controller 没条目 toast「没有未引用的附件」、trashUnusedAttachments 走 trashDelete 并报释放大小；520 宽对话框（全选 indeterminate、已选 N / M 项、在文件夹中显示、移至废纸篓 (N)）；store cleanupOpen / cleanupItems、App 挂载、空间菜单入口、space.css",
  libAttachSrc.includes("pub struct UnusedAttachment {") &&
    libAttachSrc.includes("fn is_asset_dir_name(seg: &str, asset_name: &str) -> bool {") &&
    libAttachSrc.includes("fn attachment_referenced(name: &str, corpus: &str) -> bool {") &&
    libAttachSrc.includes('corpus.contains(name) || corpus.contains(&name.replace(\' \', "%20"))') &&
    libAttachSrc.includes("fn unused_attachments(vault: String, asset_name: String) -> Result<Vec<UnusedAttachment>, String> {") &&
    libAttachSrc.includes("out.sort_by(|a, b| a.rel.cmp(&b.rel));") &&
    libAttachSrc.includes("            unused_attachments,") &&
    bridgeSrc.includes("export interface UnusedAttachment {") &&
    bridgeSrc.includes("export function unusedAttachments(vault: string, assetName: string): Promise<UnusedAttachment[]> {") &&
    bridgeSrc.includes('return invoke<UnusedAttachment[]>("unused_attachments", { vault, assetName });') &&
    controllerFreshSrc.includes("export function formatAttachmentBytes(bytes: number): string {") &&
    controllerFreshSrc.includes("export function closeAttachmentCleanup(): void {") &&
    controllerFreshSrc.includes("export async function openAttachmentCleanup(): Promise<void> {") &&
    controllerFreshSrc.includes("items = await bridge.unusedAttachments(vault, assetsNameFor(getState().attachmentNames, getState().vault));") &&
    controllerFreshSrc.includes("没有未引用的附件。") &&
    controllerFreshSrc.includes("export async function trashUnusedAttachments(rels: string[]): Promise<void> {") &&
    controllerFreshSrc.includes("await bridge.trashDelete(vault, join(vault, item.rel));") &&
    controllerFreshSrc.includes("个未引用附件（释放 ${size}），可在「最近删除」中恢复。") &&
    cleanupDialogSrc.includes('className="kn-dialog kn-cleanup"') &&
    cleanupDialogSrc.includes('aria-label="全选未引用附件"') &&
    cleanupDialogSrc.includes("共发现 {total} 个未引用附件，合计 {formatAttachmentBytes(totalBytes)}；清理后将移入「最近删除」，30 天内可恢复。") &&
    cleanupDialogSrc.includes("已选 {picked.length} / {total} 项（{formatAttachmentBytes(pickedBytes)}）") &&
    cleanupDialogSrc.includes("移至废纸篓 ({picked.length})") &&
    cleanupDialogSrc.includes("aria-label={`在文件夹中显示 ${item.rel}`}") &&
    cleanupDialogSrc.includes("el.indeterminate = picked.length > 0 && !allChosen;") &&
    storeFreshSrc.includes("cleanupOpen: boolean;") &&
    storeFreshSrc.includes("cleanupItems: UnusedAttachment[];") &&
    storeFreshSrc.includes("cleanupOpen: false,") &&
    storeFreshSrc.includes("cleanupItems: [],") &&
    appTsxSrc.includes('import { AttachmentCleanupDialog } from "./components/AttachmentCleanupDialog";') &&
    appTsxSrc.includes("<AttachmentCleanupDialog />") &&
    sidebarSrc.includes('<MenuItem icon="trash" label="清理未引用附件…" onClick={() => run(() => void openAttachmentCleanup())} />') &&
    spaceCssSrc.includes(".kn-dialog.kn-cleanup {") &&
    spaceCssSrc.includes("width: min(520px, calc(100% - 48px));") &&
    spaceCssSrc.includes("max-height: 300px;") &&
    spaceCssSrc.includes(".kn-cleanup-reveal {"),
);

const appearanceDialogSrc = readSrc(new URL("../src/components/AppearanceDialog.tsx", import.meta.url), "utf8");
check(
  "空间主题自定义颜色（ArcMD space.WheelSpread 40° / WheelColor，theme.go:385-400；addKey 最多三色与「减少颜色」，spaceeditor.go:69-79、376-387）：外观对话框的取色器一行按 ± 规则增删，空间菜单多出「编辑主题颜色…」",
  SPACE_WHEEL_SPREAD === 40 &&
    spaceWheelOffset(0) === 0 &&
    spaceWheelOffset(1) === 40 &&
    spaceWheelOffset(2) === -40 &&
    spaceWheelColor(0, 0.5) === "#f27979" &&
    spaceWheelColor(197.0642, 0.5023) === "#79d0f2" &&
    JSON.stringify(addSpaceColor(SPACE_PRESETS.find((item) => item.id === "dawn").colors)) ===
      JSON.stringify(["#F2EAE4", "#F29BBB", "#f2e4e8"]) &&
    addSpaceColor([]).length === 0 &&
    addSpaceColor(["#111111", "#222222", "#333333"]).length === 3 &&
    JSON.stringify(removeSpaceColor(["#F2EAE4", "#F29BBB", "#f2e4e8"])) ===
      JSON.stringify(["#F2EAE4", "#F29BBB"]) &&
    removeSpaceColor(["#123456"]).length === 1 &&
    appearanceDialogSrc.includes('import { SPACE_PRESETS, addSpaceColor, removeSpaceColor } from "../lib/spaceTheme";') &&
    appearanceDialogSrc.includes('className="kn-space-custom"') &&
    appearanceDialogSrc.includes('aria-label={`空间颜色 ${index + 1}`}') &&
    appearanceDialogSrc.includes('disabled={!space.timeGradient && space.colors.length >= 3}') &&
    appearanceDialogSrc.includes('disabled={space.timeGradient || space.colors.length <= 1}') &&
    appearanceDialogSrc.includes("setSpace({ colors: addSpaceColor(space.colors), timeGradient: false })") &&
    appearanceDialogSrc.includes("setSpace({ colors: removeSpaceColor(space.colors), timeGradient: false })") &&
    sidebarSrc.includes('<MenuItem icon="palette" label="编辑主题颜色…" onClick={() => run(openAppearance)} />') &&
    spaceCssSrc.includes(".kn-space-custom {") &&
    spaceCssSrc.includes(".kn-space-color {") &&
    spaceCssSrc.includes('.kn-space-color-step:disabled {') &&
    appearanceDialogSrc.includes("kn-space-custom-label") &&
    spaceCssSrc.includes(".kn-space-custom-label {"),
);
// ── 第 28 轮：附件目录三档 + 图片路径的百分号转义（ArcMD internal/app/attachmentdir.go）──
const attachDirSrc = readSrc(new URL("../src/lib/attachmentDir.ts", import.meta.url), "utf8");
const attachPathsSrc = readSrc(new URL("../src/lib/paths.ts", import.meta.url), "utf8");
const attachAssetsSrc = readSrc(new URL("../src/editor/assets.ts", import.meta.url), "utf8");
const attachLibRsSrc = readSrc(new URL("../src-tauri/src/lib.rs", import.meta.url), "utf8");
const attachDirMod = await import("../src/lib/attachmentDir.ts");
const attachModeOf = attachDirMod.attachmentModeFor;
const attachWithDir = attachDirMod.withAttachmentDir;
const attachParseDirs = attachDirMod.parseAttachmentDirs;
const attachBase = {};
const attachPerDoc = attachWithDir(attachBase, "/v", "per-doc");
const attachReset = attachWithDir(attachPerDoc, "/v", "assets");
check(
  "附件目录：三档「文档旁的 assets（默认）/ assets/文档名 / 文档同名的 .assets」存 settings.attachmentDirs；save_asset 按档写并转义 %20#?<>，读图 decodeImagePath；ArcMD attachmentdir.go:93-136 / :308-322",
  attachDirMod.ATTACHMENT_DIR_MODES.join(",") === "assets,assets-subdir,per-doc" &&
    attachDirMod.ATTACHMENT_DIR_LABELS.assets === "文档旁的 assets（默认）" &&
    attachDirMod.ATTACHMENT_DIR_LABELS["assets-subdir"] === "文档旁的 assets/文档名" &&
    attachDirMod.ATTACHMENT_DIR_LABELS["per-doc"] === "文档同名的 .assets" &&
    attachModeOf({}, "/v") === "assets" &&
    attachModeOf({ "/v": "nope" }, "/v") === "assets" &&
    attachModeOf({ "/v": "per-doc" }, "/v") === "per-doc" &&
    attachModeOf({ "/v": "assets-subdir" }, "/other") === "assets" &&
    attachPerDoc["/v"] === "per-doc" &&
    Object.keys(attachBase).length === 0 &&
    Object.keys(attachReset).length === 0 &&
    JSON.stringify(attachParseDirs({ "/v": "per-doc", "/w": "assets", "/x": "weird", "/y": 3 })) ===
      JSON.stringify({ "/v": "per-doc" }) &&
    attachDirSrc.includes('export type AttachmentDirMode = (typeof ATTACHMENT_DIR_MODES)[number];') &&
    attachLibRsSrc.includes("fn asset_dir_for(doc: &Path, mode: &str, assets_name: &str) -> (PathBuf, String)") &&
    attachLibRsSrc.includes("fn escape_image_path(rel: &str) -> String") &&
    attachLibRsSrc.includes("fn save_asset(") && attachLibRsSrc.includes("mode: String,") && attachLibRsSrc.includes(") -> Result<String, String> {") &&
    attachLibRsSrc.includes('let rel = format!("{aname}/{stem}");') &&
    attachLibRsSrc.includes('(dir.join(&aname).join(&stem), rel)') &&
    attachLibRsSrc.includes('let rel = format!("{stem}.assets");') &&
    attachLibRsSrc.includes("(dir.join(&rel), rel)") &&
    attachLibRsSrc.includes('Ok(escape_image_path(&format!("{prefix}/{name}")))') &&
    attachLibRsSrc.includes("fn asset_dir_modes_and_url_escape_follow_arcmd()") &&
    bridgeSrc.includes("export function saveAsset(docPath: string, bytes: number[], ext: string, mode: string, assetsName: string): Promise<string> {") &&
    bridgeSrc.includes('invoke<string>("save_asset", { docPath, bytes, ext, mode, assetsName })') &&
    controllerFreshSrc.includes("attachmentDirs: Record<string, string>;") &&
    storeFreshSrc.includes("attachmentDirs: Record<string, string>;") &&
    controllerFreshSrc.includes("attachmentDirs: {},") &&
    storeFreshSrc.includes("attachmentDirs: {},") &&
    controllerFreshSrc.includes("attachmentDirs: parseAttachmentDirs(data.attachmentDirs),") &&
    controllerFreshSrc.includes("export function setAttachmentDir(vaultPath: string, mode: string): void {") &&
    controllerFreshSrc.includes("withAttachmentDir(getState().attachmentDirs, vaultPath, mode)") &&
    controllerFreshSrc.includes("附件目录已设为「") &&
    controllerFreshSrc.includes("setAttachmentDir: typeof setAttachmentDir;") &&
    controllerFreshSrc.split("attachmentModeFor(getState().attachmentDirs, getState().vault)").length - 1 === 3 &&
    controllerFreshSrc.includes("resolveRelative(path, decodeImagePath(original))") &&
    controllerFreshSrc.includes("attachmentDirs: settings.attachmentDirs,") &&
    attachPathsSrc.includes("export function decodeImagePath(raw: string): string {") &&
    attachAssetsSrc.includes("resolveRelative(docPath, decodeImagePath(raw))") &&
    sidebarSrc.includes("function AttachmentDirMenu(") &&
    sidebarSrc.includes('aria-label="附件目录"') &&
    sidebarSrc.includes('role="menuitemradio"') &&
    sidebarSrc.includes("setAttachmentDir(vault, mode)") &&
    sidebarSrc.includes("attachmentDirLabel(mode, assetsName)") &&
    sidebarSrc.includes("<AttachmentDirMenu onPick={() => setMenu(null)} />"),
    spaceCssSrc.includes('html[data-space]:not([data-space="none"]) .kn-sidebar .kn-menu {') &&
    spaceCssSrc.includes('html.dark[data-space]:not([data-space="none"]) .kn-sidebar .kn-menu {'),
    appCssLocal.includes("  background: var(--kn-raised);\n  color: var(--kn-text);\n  box-shadow: var(--kn-shadow);\n  animation: kn-pop var(--kn-dur) var(--kn-ease-out);\n}\n\n.kn-context-menu {"),
);
const assetsNameDialogSrc = readSrc(new URL("../src/components/AssetsNameDialog.tsx", import.meta.url), "utf8");
const cleanAssetsName = attachDirMod.cleanAssetsDirName;
const namedOnce = attachDirMod.withAttachmentName({}, "/v", "图片");
check(
  "自定义默认附件目录名（ArcMD attachmentdir.go:458-522 openAssetsDirNameModal / :446-456 setAssetsDirName / space.go:171-188 CleanAssetsDirName）：目录名 trim 后空或 assets 归默认，隐藏名 / node_modules / 路径分隔符 / 特殊字符 / *.assets 结尾非法；settings.attachmentNames → Rust save_asset 的 assets_name 与 unused_attachments 的 asset_name；对话框 380 宽、非法名显示错误并禁用确定、恢复默认回 assets",
  cleanAssetsName("  images  ").ok === true &&
    cleanAssetsName("  images  ").name === "images" &&
    cleanAssetsName("assets").ok === true &&
    cleanAssetsName("assets").name === "" &&
    cleanAssetsName("").ok === true &&
    cleanAssetsName("附件").ok === true &&
    cleanAssetsName("附件").name === "附件" &&
    !cleanAssetsName(".hidden").ok &&
    !cleanAssetsName("node_modules").ok &&
    !cleanAssetsName("a/b").ok &&
    !cleanAssetsName("a:b").ok &&
    !cleanAssetsName("pics.ASSETS").ok &&
    attachDirMod.assetsNameFor({}, "/v") === "assets" &&
    attachDirMod.assetsNameFor({ "/v": "图片" }, "/v") === "图片" &&
    attachDirMod.assetsNameFor(null, "/v") === "assets" &&
    namedOnce["/v"] === "图片" &&
    Object.keys(attachDirMod.withAttachmentName(namedOnce, "/v", "")).length === 0 &&
    JSON.stringify(attachDirMod.parseAttachmentNames({ "/v": "../bad", "/w": "images", "/x": "assets", "/y": 3 })) ===
      JSON.stringify({ "/w": "images" }) &&
    attachDirMod.attachmentDirLabel("assets", "assets") === "文档旁的 assets（默认）" &&
    attachDirMod.attachmentDirLabel("assets", "图片") === "文档旁的 图片（默认）" &&
    attachDirMod.attachmentDirLabel("assets-subdir", "图片") === "文档旁的 图片/文档名" &&
    attachDirMod.attachmentDirLabel("per-doc", "x") === "文档同名的 .assets" &&
    attachLibRsSrc.includes("fn clean_assets_dir_name(raw: &str) -> String {") &&
    attachLibRsSrc.includes("let aname = clean_assets_dir_name(assets_name);") &&
    attachLibRsSrc.includes('(dir.join(&aname).join(&stem), rel)') &&
    attachLibRsSrc.includes("_ => (dir.join(&aname), aname),") &&
    attachLibRsSrc.includes("    assets_name: String,") &&
    attachLibRsSrc.includes("    let (assets, prefix) = asset_dir_for(doc, &mode, &assets_name);") &&
    attachLibRsSrc.includes("fn unused_attachments(vault: String, asset_name: String) -> Result<Vec<UnusedAttachment>, String> {") &&
    attachLibRsSrc.includes("walk_unused_attachments(root, root, &corpus, &asset_name, &mut out);") &&
    attachLibRsSrc.includes("let expected = if asset_name.trim().is_empty() {") &&
    attachLibRsSrc.includes("seg.eq_ignore_ascii_case(expected)") &&
    attachLibRsSrc.includes('assert_eq!(clean_assets_dir_name(" 图片 "), "图片");') &&
    attachLibRsSrc.includes('(PathBuf::from("D:/vault/notes/图片"), "图片".to_string())') &&
    attachLibRsSrc.includes('assert_eq!(asset_dir_for(doc, "per-doc", "图片").1, "Plan.assets");') &&
    attachLibRsSrc.includes('asset_dir_for(doc, "assets", ""),') &&
    bridgeSrc.includes("export function unusedAttachments(vault: string, assetName: string): Promise<UnusedAttachment[]> {") &&
    bridgeSrc.includes("export function saveAsset(docPath: string, bytes: number[], ext: string, mode: string, assetsName: string): Promise<string> {") &&
    controllerFreshSrc.includes("attachmentNames: Record<string, string>;") &&
    controllerFreshSrc.includes("  attachmentNames: {},") &&
    controllerFreshSrc.includes("attachmentNames: parseAttachmentNames(data.attachmentNames),") &&
    controllerFreshSrc.includes("attachmentNames: settings.attachmentNames,") &&
    controllerFreshSrc.includes("export function openAssetsNameDialog(): void {") &&
    controllerFreshSrc.includes("setState({ assetsNameOpen: true });") &&
    controllerFreshSrc.includes("export function closeAssetsNameDialog(): void {") &&
    controllerFreshSrc.includes("export function setAttachmentName(vaultPath: string, raw: string): boolean {") &&
    controllerFreshSrc.includes("const clean = cleanAssetsDirName(raw);") &&
    controllerFreshSrc.includes("withAttachmentName(getState().attachmentNames, vaultPath, clean.name)") &&
    controllerFreshSrc.includes('toast("默认附件目录名已设为「" + assetsNameFor(attachmentNames, vaultPath) + "」。");') &&
    controllerFreshSrc.includes("setAttachmentName: typeof setAttachmentName;") &&
    controllerFreshSrc.split("assetsNameFor(getState().attachmentNames, getState().vault)").length - 1 === 4 &&
    controllerFreshSrc.includes("bridge.unusedAttachments(vault, assetsNameFor(getState().attachmentNames, getState().vault))") &&
    controllerFreshSrc.includes("attachmentDirLabel(attachmentModeFor(attachmentDirs, vaultPath), assetsNameFor(getState().attachmentNames, vaultPath))") &&
    storeFreshSrc.includes("attachmentNames: Record<string, string>;") &&
    storeFreshSrc.includes("attachmentNames: {},") &&
    storeFreshSrc.includes("assetsNameOpen: boolean;") &&
    storeFreshSrc.includes("assetsNameOpen: false,") &&
    assetsNameDialogSrc.includes('id="kn-assetsname-title"') &&
    assetsNameDialogSrc.includes('className="kn-dialog-title kn-assetsname-title"') &&
    assetsNameDialogSrc.includes('aria-label="默认目录名"') &&
    assetsNameDialogSrc.includes('placeholder="assets"') &&
    assetsNameDialogSrc.includes("目录名不能为空白符号或包含路径分隔符、特殊字符，也不能使用隐藏名、node_modules 或以 .assets 结尾。") &&
    assetsNameDialogSrc.includes("恢复默认") &&
    assetsNameDialogSrc.includes("disabled={!ok}") &&
    assetsNameDialogSrc.includes("修改「{name}」在文档旁使用的默认附件目录名称（留空为 assets）。现有目录中的附件不会自动迁移。") &&
    assetsNameDialogSrc.includes("const clean = cleanAssetsDirName(value);") &&
    assetsNameDialogSrc.includes("setAttachmentName(vault, value)") &&
    assetsNameDialogSrc.includes("setAttachmentName(vault, \"\")") &&
    sidebarSrc.includes("自定义默认目录名…") &&
    sidebarSrc.includes("openAssetsNameDialog()") &&
    sidebarSrc.includes("assetsNameFor(names, vault)") &&
    appTsxSrc.includes("<AssetsNameDialog />") &&
    spaceCssSrc.includes(".kn-dialog.kn-assetsname {") &&
    spaceCssSrc.includes("width: min(380px, calc(100% - 48px));") &&
    spaceCssSrc.includes(".kn-assetsname-reset {"),
);
check(
  "空间菜单「更换文件夹…」：Sidebar 有菜单项与 relocateSpaceFolder 调用；controller 的 relocateSpaceTo 照 ArcMD spacefolder.go:343-432 换库根并把按路径记的设置（空间名、图标、treeSorts 外键与内键、附件目录与默认名、docZooms、favorites、recent）搬到新根；同路径刷新、打不开 / 不是文件夹各有提示",
  sidebarSrc.includes('label="更换文件夹…"') &&
    sidebarSrc.includes("onClick={() => run(() => void relocateSpaceFolder())}") &&
    sidebarSrc.includes("  relocateSpaceFolder,") &&
    controllerFreshSrc.includes("export async function relocateSpaceTo(dir: string): Promise<boolean> {") &&
    controllerFreshSrc.includes("export async function relocateSpaceFolder(): Promise<void> {") &&
    controllerFreshSrc.includes('title: "选择新的空间文件夹",') &&
    controllerFreshSrc.includes("已刷新空间「${name}」。") &&
    controllerFreshSrc.includes("无法打开文件夹：${to}") &&
    controllerFreshSrc.includes("所选路径不是文件夹：${to}") &&
    controllerFreshSrc.includes("spaceIcons: moveVaultPath(settings.spaceIcons, from, to),") &&
    controllerFreshSrc.includes("spaceNames: moveVaultPath(settings.spaceNames, from, to),") &&
    controllerFreshSrc.includes("treeSorts: moveTreeSorts(settings.treeSorts, from, to),") &&
    controllerFreshSrc.includes("attachmentDirs: moveVaultPath(settings.attachmentDirs, from, to),") &&
    controllerFreshSrc.includes("attachmentNames: moveVaultPath(settings.attachmentNames, from, to),") &&
    controllerFreshSrc.includes("docZooms: moveVaultPath(settings.docZooms, from, to),") &&
    controllerFreshSrc.includes("favorites: settings.favorites.map((p) => replacePrefix(p, from, to) ?? p),") &&
    controllerFreshSrc.includes("recent: settings.recent.map((p) => (samePath(p, from) ? to : p)),") &&
    controllerFreshSrc.includes("已将「${name}」的文件夹更改为 ${to}。") &&
    controllerFreshSrc.includes("moved[replacePrefix(dir, from.toLowerCase(), to.toLowerCase()) ?? dir] = mode;") &&
    controllerFreshSrc.includes("  relocateSpaceTo: (dir: string) => Promise<boolean>;") &&
    controllerFreshSrc.includes("  relocateSpaceTo,"),
);
// ── 第 31 轮：重命名或合并标签（ArcMD internal/app/tags.go + internal/wiki/wiki.go RenameTag）──
const tagMod = await import("../src/lib/tags.ts");
const tagDialogSrc = readSrc(new URL("../src/components/TagRenameDialog.tsx", import.meta.url), "utf8");
const tagPaletteSrc = readSrc(new URL("../src/components/Palette.tsx", import.meta.url), "utf8");
const tagRightSrc = readSrc(new URL("../src/components/RightPanel.tsx", import.meta.url), "utf8");
const tagDemo = "---\ntags: [Work, 归档, \"work/x\"]\n---\n正文 #work 和 #Work 和 #working 以及 #work/urgent 与 #Work/Done。\n`#work` 和 http://x/#work 不算。\n\n```\n#work\n```\n结束 #work\n";
const tagDemoRenamed = "---\ntags: [job, 归档, \"job/x\"]\n---\n正文 #job 和 #job 和 #working 以及 #job/urgent 与 #job/Done。\n`#work` 和 http://x/#work 不算。\n\n```\n#work\n```\n结束 #job\n";
check(
  "重命名或合并标签…：tags.ts 的 validTagName / normalizeTagInput / renameTags 只改正文与 frontmatter 的标签（大小写同样命中、from/… 子标签一起改、代码与 URL 里的不变）；TagRenameDialog 的标题/提示/非法与合并文案/disabled、命令面板 #tag 首行命令、标签 chip 右键两项菜单、controller 的 renameTagEverywhere（tag: 查索引候选、写盘保留 BOM/CRLF、当前文档重设、indexUpsert、toast 已重命名/已合并到/没有文档使用）、store tagRenameFrom、App 挂载与 CSS 都在",
  tagMod.validTagName("工作") === true &&
    tagMod.validTagName("Work_2/x") === true &&
    tagMod.validTagName("a/b") === true &&
    tagMod.validTagName("2024") === false &&
    tagMod.validTagName("a-") === false &&
    tagMod.validTagName("a/") === false &&
    tagMod.validTagName("") === false &&
    tagMod.validTagName("a b") === false &&
    tagMod.normalizeTagInput("  #Work  ") === "Work" &&
    tagMod.renameTags(tagDemo, "#work", "#job").text === tagDemoRenamed &&
    tagMod.renameTags("---\ntags:\n  - Work\n  - 其他\n---\n#Work\n", "work", "job").text === "---\ntags:\n  - job\n  - 其他\n---\n#job\n" &&
    tagMod.renameTags("#a #a/b #a/b/c", "A", "Z").text === "#z #z/b #z/b/c" &&
    tagMod.renameTags("#work", "work", "work").changed === false &&
    tagMod.renameTags("#work", "work", "a b").changed === false &&
    tagMod.renameTags("#work", "", "a").changed === false &&
    tagDialogSrc.includes("重命名标签 #{from}") &&
    tagDialogSrc.includes("篇文档使用这个标签；其下的标签（#{from}/…）一起改名。代码中的不变。") &&
    tagDialogSrc.includes('aria-label="新的标签名"') &&
    tagDialogSrc.includes('placeholder="新的标签名"') &&
    tagDialogSrc.includes("标签只能包含文字、数字和 _ - /，且至少有一个文字。") &&
    tagDialogSrc.includes("已有标签 #{name}（{mergeCount} 篇），将合并为一个。") &&
    tagDialogSrc.includes("disabled={!valid}") &&
    tagPaletteSrc.includes('kind: "tagRename"') &&
    tagPaletteSrc.includes("重命名或合并标签 #") &&
    tagPaletteSrc.includes("tags.some((tag) => tag.tag.toLowerCase() === needle)") &&
    tagPaletteSrc.includes("openTagRename(row.tag)") &&
    tagRightSrc.includes("查看使用此标签的文档") &&
    tagRightSrc.includes("重命名或合并标签…") &&
    tagRightSrc.includes("onContextMenu") &&
    controllerFreshSrc.includes("export function openTagRename(tag: string): void {") &&
    controllerFreshSrc.includes("export function closeTagRenameDialog(): void {") &&
    controllerFreshSrc.includes("export async function renameTagEverywhere(fromRaw: string, toRaw: string): Promise<number> {") &&
    controllerFreshSrc.includes("const merging = getState().tags.some((tag) => tag.tag.toLowerCase() === to);") &&
    controllerFreshSrc.includes("bridge.searchNotes(`tag:${name}`, 100000)") &&
    controllerFreshSrc.includes("await bridge.writeTextFile(path, result.text, file.bom, file.crlf)") &&
    controllerFreshSrc.includes("没有文档使用 #${from}。") &&
    controllerFreshSrc.includes("已合并到") &&
    controllerFreshSrc.includes("已重命名") &&
    controllerFreshSrc.includes("  renameTagEverywhere: typeof renameTagEverywhere;") &&
    controllerFreshSrc.includes("  renameTagEverywhere,") &&
    storeFreshSrc.includes("tagRenameFrom: string | null;") &&
    storeFreshSrc.includes("tagRenameFrom: null,") &&
    appTsxSrc.includes("<TagRenameDialog />") &&
    spaceCssSrc.includes(".kn-dialog.kn-tagrename { box-sizing: border-box; width: min(380px, calc(100% - 48px)); }") &&
    spaceCssSrc.includes(".kn-tagrename-warn { margin: 0; font-size: 12px; line-height: 1.5; color: var(--kn-danger); }"),
);
const tagGraphSrc = readSrc(new URL("../src/components/GraphView.tsx", import.meta.url), "utf8");
const organizeSrc = readSrc(new URL("../src/components/AiOrganizeCard.tsx", import.meta.url), "utf8");
check(
  "右栏标签 chip：去掉 # 前缀（纯标签名 + 计数徽标），标签区标题改用 bookmark 图标；26 高 r6 柔和底片、悬停切强调色浅底；首页探索、图谱详情与 AI 整理卡片的标签 chip 同样不带 #",
  tagRightSrc.includes('<Section title="标签" icon="bookmark"') &&
    tagRightSrc.includes('<span className="kn-tag-name">{tag}</span>') &&
    !tagRightSrc.includes('kn-tag-name">#') &&
    !tagRightSrc.includes("查看 #") &&
    !homeSrc.includes("#{entry.tag}") &&
    !tagGraphSrc.includes("#{tag}") &&
    !organizeSrc.includes("#{item.text}") &&
    /\.kn-tag-chip \{[\s\S]*?height: 26px;[\s\S]*?border-radius: 6px;[\s\S]*?background: color-mix\(in srgb, var\(--kn-text\) 5%, transparent\);/.test(appCssLocal) &&
    /\.kn-tag-count \{[\s\S]*?font-variant-numeric: tabular-nums;/.test(appCssLocal) &&
    /\.kn-tag-chip:hover \{[\s\S]*?background: var\(--kn-accent-soft\);[\s\S]*?color: var\(--kn-accent\);/.test(appCssLocal),
);
check(
  "清理未引用附件后收掉变空的附件祖先目录（ArcMD attachments_cleanup.go:418-445 addCleanableAttachmentAncestors、:485-497）：bridge pruneEmptyAttachmentDirs；controller 把成功进回收站的 rel 收集起来、剪掉空的附件祖先目录；Rust cleanable_attachment_ancestors / prune_empty_attachment_dirs 与单测",
  bridgeSrc.includes("export function pruneEmptyAttachmentDirs(vault: string, rels: string[], assetName: string): Promise<string[]> {") &&
    bridgeSrc.includes('invoke<string[]>("prune_empty_attachment_dirs", { vault, rels, assetName })') &&
    controllerFreshSrc.includes("const trashedRels: string[] = [];") &&
    controllerFreshSrc.includes("trashedRels.push(item.rel);") &&
    controllerFreshSrc.includes(".pruneEmptyAttachmentDirs(vault, trashedRels, assetsNameFor(getState().attachmentNames, vault))") &&
    attachLibRsSrc.includes("fn cleanable_attachment_ancestors(file_rel: &str, asset_name: &str, out: &mut Vec<String>) {") &&
    attachLibRsSrc.includes("fn prune_empty_attachment_dirs(") && attachLibRsSrc.includes("asset_name: String,") &&
    attachLibRsSrc.includes("is_asset_dir_name(seg, asset_name)") &&
    attachLibRsSrc.includes("if empty && fs::remove_dir(&full).is_ok()") &&
    attachLibRsSrc.includes("prune_empty_attachment_dirs_follows_arcmd") &&
    attachLibRsSrc.includes("  prune_empty_attachment_dirs,"),
);

/* ── 第 33 轮：空间图标集补齐 ArcMD 的 56 个 Lucide glyph（spacesymbols.go） ── */
const iconTsxSrc = readSrc(new URL("../src/components/icons.tsx", import.meta.url), "utf8");
const ARC_SPACE_SYMBOLS = ["star", "bookmark", "heart", "flag", "zap", "triangle", "asterisk", "bell", "lightbulb", "shapes", "layout-grid", "grip", "layers", "database", "archive", "copy", "folder", "inbox", "calendar", "mail", "square-check", "file", "book", "message-circle-more", "users", "terminal", "wrench", "square", "egg", "circle", "moon", "sun", "earth", "leaf", "cloud", "paw-print", "shopping-basket", "gift", "bed-double", "utensils", "dumbbell", "plane", "eighth-note", "palette", "video", "bandage", "code-xml", "volleyball", "cloudy", "map", "flame", "cake", "drama", "scroll", "thumbs-up", "tram-front"];
const iconPathsBlock = iconTsxSrc.slice(iconTsxSrc.indexOf("const paths: Record<IconName, ReactNode> = {"));
check(
  "空间图标：图标集 56 个 Lucide 1.70.0 glyph（ArcMD internal/app/spacesymbols.go 的 spaceSymbols 顺序，star → tram-front）；icons.tsx 的 IconName 与 paths 每个名字都有（10 个沿用 KN 同名自绘，46 个新补）",
  spaceIconsModule.SPACE_SYMBOLS.length === 56 &&
    spaceIconsModule.SPACE_SYMBOLS.join(",") === ARC_SPACE_SYMBOLS.join(",") &&
    ARC_SPACE_SYMBOLS.every((name) => new RegExp("^  \\| \"" + name + "\";?$", "m").test(iconTsxSrc)) &&
    ARC_SPACE_SYMBOLS.every((name) => iconPathsBlock.includes("\n  " + (name.includes("-") ? "\"" + name + "\"" : name) + ": ")) &&
    iconTsxSrc.includes("M17 3a2 2 0 0 1 2 2v15a1 1 0 0 1-1.496.868") &&
    iconTsxSrc.includes("M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5") &&
    iconTsxSrc.includes("  library: (") &&
    spaceIconsModule.spaceIconSymbol("icon:bookmark") === "bookmark" &&
    spaceIconsModule.spaceIconSymbol("icon:tram-front") === "tram-front" &&
    spaceIconsModule.spaceIconSymbol("icon:library") === null &&
    spaceIconsModule.spaceIconSymbol("icon:star") === "star",
);

/* ── 第 34 轮：在所有文档中查找和替换（ArcMD replace.go） ── */
const replaceModule = await import("../src/lib/replace.ts");
const keymapModule = await import("../src/lib/keymap.ts");
const replaceDialogSrc = readSrc(new URL("../src/components/ReplaceAllDialog.tsx", import.meta.url), "utf8");
const toastSrc = readSrc(new URL("../src/components/Toast.tsx", import.meta.url), "utf8");
const fold = (text, find, withText) => replaceModule.replaceFold(text, find, withText);
check(
  "在所有文档中查找和替换（ArcMD replace.go）：replaceFold 大小写不敏感、从左到右不重叠、替换文字原样写入；keymap 多一个 Ctrl+Shift+R 的 replace-all；controller 的 toast 动作 / replaceAllAcross / undoReplaceAll；ReplaceAllDialog 与样式",
  fold("Hello hello HELLO", "hello", "X").text === "X X X" &&
    fold("Hello hello HELLO", "hello", "X").count === 3 &&
    fold("aaa", "aa", "b").text === "ba" &&
    fold("aaa", "aa", "b").count === 1 &&
    fold("abc", "X", "y").text === "abc" &&
    fold("abc", "X", "y").count === 0 &&
    fold("中文中文中", "中文", "文").text === "文文中" &&
    fold("中文中文中", "中文", "文").count === 2 &&
    fold("Foo BAR", "bar", "").text === "Foo " &&
    fold("a.b", ".", "!").text === "a!b" &&
    fold("abc", "b", "if (failed > 0) {").text === "aif (failed > 0) {c" &&
    fold("abc", "", "x").text === "abc" &&
    replaceModule.countFold("AaA", "a") === 3 &&
    replaceModule.countFold("abc", "x") === 0 &&
    keymapModule.KEYMAP_ACTIONS.some((action) => action.id === "replace-all" && action.defaultKey === "Ctrl+Shift+R" && action.title === "在所有文档中查找和替换") &&
    keymapModule.KEYMAP_ACTIONS.filter((action) => action.defaultKey === "Ctrl+Shift+R").length === 1 &&
    controllerFreshSrc.includes("export function openReplaceAll(): void {") &&
    controllerFreshSrc.includes("export function closeReplaceAll(): void {") &&
    controllerFreshSrc.includes("export async function replaceAllAcross(findRaw: string, withText: string): Promise<ReplaceSummary> {") &&
    controllerFreshSrc.includes("const REPLACE_LIMIT = 500;") &&
    controllerFreshSrc.includes("const next = replaceFold(file.content, find, withText);") &&
    controllerFreshSrc.includes("await bridge.writeTextFile(hit.path, next.text, file.bom, file.crlf, file.content)") &&
    controllerFreshSrc.includes('label: "撤销",') &&
    controllerFreshSrc.includes("export async function undoReplaceAll(): Promise<number> {") &&
    controllerFreshSrc.includes("if (!current || current.content !== item.after) {") &&
    controllerFreshSrc.includes("篇文档在替换后又被修改，没有撤销。") &&
    controllerFreshSrc.includes("export function toast(message: string, action?: { label: string; run: () => void }): void {") &&
    controllerFreshSrc.includes("export function runToastAction(): void {") &&
    controllerFreshSrc.includes("toastAction: action ? action.label : null") &&
    controllerFreshSrc.includes('  "replace-all": openReplaceAll,') &&
    controllerFreshSrc.includes('      title: "在所有文档中查找和替换",') &&
    controllerFreshSrc.includes("run: openReplaceAll,") &&
    controllerFreshSrc.includes("replaceAllAcross,") &&
    controllerFreshSrc.includes("undoReplaceAll,") &&
    storeFreshSrc.includes("toastAction: string | null;") &&
    storeFreshSrc.includes("replaceOpen: boolean;") &&
    storeFreshSrc.includes("replaceSeed: string;") &&
    storeFreshSrc.includes("toastAction: null,") &&
    storeFreshSrc.includes("replaceOpen: false,") &&
    storeFreshSrc.includes('replaceSeed: "",') &&
    replaceDialogSrc.includes("在所有文档中查找和替换") &&
    replaceDialogSrc.includes('className="kn-dialog kn-replaceall"') &&
    replaceDialogSrc.includes('aria-label="查找"') &&
    replaceDialogSrc.includes('placeholder="要查找的文字（不区分大小写）"') &&
    replaceDialogSrc.includes('aria-label="替换为"') &&
    replaceDialogSrc.includes('placeholder="替换为（留空即删除）"') &&
    replaceDialogSrc.includes("输入至少两个字符（或一个汉字）开始查找。") &&
    replaceDialogSrc.includes("没有找到「{query}」。") &&
    replaceDialogSrc.includes("${rows.length} 篇文档，共 ${total} 处") &&
    replaceDialogSrc.includes("<mark>") &&
    replaceDialogSrc.includes("全部替换") &&
    replaceDialogSrc.includes("const count = countFold(file.content, query);") &&
    toastSrc.includes("kn-toast-action") &&
    toastSrc.includes("runToastAction") &&
    appTsxSrc.includes("<ReplaceAllDialog />") &&
    appCssLocal.includes(".kn-dialog.kn-replaceall {") &&
    appCssLocal.includes(".kn-toast-action {") &&
    appCssLocal.includes("  pointer-events: auto;"),
);
check(
  "重命名/合并标签的撤销（ArcMD tags.go:166 offerUndo → replace.go:231 undoReplace；undo.go:15 undoTimeout 6s）：renameTagEverywhere 记下改过的文件、toast 带「撤销」走 undoReplaceAll；带动作的提示条停 6 秒",
  controllerFreshSrc.includes("const changedFiles: ReplacedFile[] = [];") &&
    controllerFreshSrc.includes("changedFiles.push({ path, before: file.content, after: result.text, bom: file.bom, crlf: file.crlf });") &&
    controllerFreshSrc.includes("    lastReplaced = changedFiles;") &&
    controllerFreshSrc.includes('  toast(`${merging ? "已合并到" : "已重命名"} #${to}，共 ${changed} 篇文档`, {') &&
    controllerFreshSrc.includes("    run: () => void undoReplaceAll(),") &&
    controllerFreshSrc.includes("  }, action ? 6000 : 5000);") &&
    controllerFreshSrc.includes("export async function undoReplaceAll(): Promise<number> {") &&
    controllerFreshSrc.includes("if (!current || current.content !== item.after) {"),
);
check(
  "空间图标选择器的分类条：8 个 Lucide 图案（ArcMD spaceicons.go:45-54 emojiCategories[].icon、:321-335 的 ui.Icon；lucide() 描边 2）—— KN 用 Icon 组件 14px strokeWidth 2，新增 face-slightly-smiling / coffee / trophy / truck 四个路径照抄 spacesymbols.go:78-81",
  spaceIconsModule.SPACE_EMOJI_CATEGORIES.map((cat) => cat.icon).join(",") === "face-slightly-smiling,sun,coffee,trophy,truck,gift,heart,flag" &&
    !spaceIconsModule.SPACE_EMOJI_CATEGORIES.some((cat) => "glyph" in cat) &&
    /^  \| "face-slightly-smiling"$/m.test(iconTsxSrc) &&
    /^  \| "coffee"$/m.test(iconTsxSrc) &&
    /^  \| "trophy"$/m.test(iconTsxSrc) &&
    /^  \| "truck"$/m.test(iconTsxSrc) &&
    iconPathsBlock.includes('  "face-slightly-smiling": (') &&
    iconPathsBlock.includes("  coffee: (") &&
    iconPathsBlock.includes("  trophy: (") &&
    iconPathsBlock.includes("  truck: (") &&
    iconPathsBlock.includes('<path d="M15 10V9" />') &&
    iconPathsBlock.includes('<path d="M16.472 15a6 6 0 01-8.943 0" />') &&
    iconPathsBlock.includes('<circle cx="12" cy="12" r="10" />') &&
    iconPathsBlock.includes('<path d="M10 2v2" />') &&
    iconPathsBlock.includes('<path d="M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1" />') &&
    iconPathsBlock.includes('<path d="M6 2v2" />') &&
    iconPathsBlock.includes('<path d="M10 14.66V17a1 1 0 0 1-1 1 2 2 0 0 0-2 2v2" />') &&
    iconPathsBlock.includes('<path d="M17.916 10H19.5A2.5 2.5 0 0 0 22 7.5V5a1 1 0 0 0-1-1h-3" />') &&
    iconPathsBlock.includes('<path d="M6.084 10H4.5A2.5 2.5 0 0 1 2 7.5V5a1 1 0 0 1 1-1h3" />') &&
    iconPathsBlock.includes('<path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2" />') &&
    iconPathsBlock.includes('<path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14" />') &&
    iconPathsBlock.includes('<circle cx="17" cy="18" r="2" />') &&
    iconTsxSrc.includes("  strokeWidth = 1.7,") &&
    iconTsxSrc.includes("  strokeWidth?: number;") &&
    iconTsxSrc.includes("      strokeWidth={strokeWidth}") &&
    sidebarSrc.includes('<Icon name={cat.icon} size={14} strokeWidth={2} />') &&
    !sidebarSrc.includes("{cat.glyph}") &&
    pickerModule.includes("type RawCategory = [id: string, label: string, icon: IconName, items: [string, string][]];") &&
    pickerModule.includes("SPACE_EMOJI_CATEGORIES.push({ id, label, icon, first: SPACE_EMOJI.length });"),
);
check(
  "空间坞 library 按钮（ArcMD internal/app/library.go:1189-1260 libraryFootButton / libraryGlyph）：30×30 r8 的 kn-dock-library、28 DIP 的盒+云+点+三角、浅/深两套 ink/slot 色；标题栏库菜单状态挪进 store（vaultMenuOpen）两处共用",
  sidebarSrc.includes('className="kn-dock-dot kn-dock-library"') &&
    sidebarSrc.includes('title="资料库"') &&
    sidebarSrc.includes('aria-label="资料库"') &&
    sidebarSrc.includes('aria-haspopup="menu"') &&
    sidebarSrc.includes("aria-expanded={vaultMenuOpen}") &&
    sidebarSrc.includes("function LibraryGlyph() {") &&
    sidebarSrc.includes('x="7" y="13" width="14" height="11" rx="2.5"') &&
    sidebarSrc.includes('x="11.5" y="15.4" width="5" height="1.6" rx="0.8"') &&
    sidebarSrc.includes("M8.6 10 L14.9 10 C16.7 10 16.7 7.1 14.9 7.1 C14.8 3.4 10.1 3.4 10.1 6.4 C7.2 6.0 6.7 10 8.6 10 Z") &&
    sidebarSrc.includes('cx="18.3" cy="5" r="1"') &&
    sidebarSrc.includes("M22.5 5 L24.7 9 L20.3 9 Z") &&
    /\.kn-dock-dot\.kn-dock-library \{[\s\S]*?opacity: 1;/.test(appCssLocal) &&
    /\.kn-dock-library \.kn-lib-ink \{[\s\S]*?fill: rgba\(0, 0, 0, 0\.26\);/.test(appCssLocal) &&
    /\.kn-dock-library \.kn-lib-slot \{[\s\S]*?fill: rgba\(255, 255, 255, 0\.7\);/.test(appCssLocal) &&
    /html\.dark \.kn-dock-library \.kn-lib-ink,\s*\nhtml\[data-space-dark="1"\] \.kn-dock-library \.kn-lib-ink \{[\s\S]*?fill: rgba\(255, 255, 255, 0\.55\);/.test(appCssLocal) &&
    /html\.dark \.kn-dock-library \.kn-lib-slot,\s*\nhtml\[data-space-dark="1"\] \.kn-dock-library \.kn-lib-slot \{[\s\S]*?fill: rgba\(0, 0, 0, 0\.5\);/.test(appCssLocal) &&
    storeFreshSrc.includes("vaultMenuOpen: boolean;") &&
    storeFreshSrc.includes("vaultMenuOpen: false,") &&
    controllerFreshSrc.includes("export function setVaultMenuOpen(open: boolean): void {") &&
    controllerFreshSrc.includes("setVaultMenuOpen: (open: boolean) => void;") &&
    titlebarSrc.includes("const menuOpen = useStore((s) => s.vaultMenuOpen);") &&
    titlebarSrc.includes("onClick={() => setVaultMenuOpen(!menuOpen)}") &&
    sidebarSrc.includes("const vaultMenuOpen = useStore((s) => s.vaultMenuOpen);") &&
    !sidebarSrc.includes("tryOpenVault"),
);
const folderGlyphSrc = readSrc(new URL("../src/components/FolderGlyph.tsx", import.meta.url), "utf8");
const themeMod38 = await import("../src/lib/spaceTheme.ts");
const tonesLight = themeMod38.folderTones("#6CBAD9", false);
const tonesDark = themeMod38.folderTones("#6CBAD9", true);
const paperLight = themeMod38.documentPaper(false);
const paperDark = themeMod38.documentPaper(true);
const vars38 = themeMod38.spaceCssVars({ ...themeMod38.DEFAULT_SPACE, colors: ["#6CBAD9"], timeGradient: false }, false, 12);
check(
  "观感对齐 ArcMD：文件夹 glyph 三档色（space.FolderTones）、文档纸色（documentTheme）、「＋ 新建」虚线透明、标题栏空间 glyph",
  tonesLight.outline === "#086083" && tonesLight.front === "#e2f1f8" && tonesLight.back === "#6cbad9" &&
    tonesDark.outline === "#e2f1f8" && tonesDark.front === "#086083" && tonesDark.back === "#6cbad9" &&
    paperLight.background === "#FFFFFF" && paperLight.text === "#1F2329" && paperLight.accent === "#336DF4" &&
    paperDark.background === "#1F2023" && paperDark.text === "#E3E4E7" && paperDark.accent === "#4C88FF" &&
    vars38["--kn-folder-outline"] === themeMod38.folderTones(vars38["--kn-space-accent"], false).outline &&
    vars38["--kn-folder-front"] === themeMod38.folderTones(vars38["--kn-space-accent"], false).front &&
    vars38["--kn-folder-back"] === themeMod38.folderTones(vars38["--kn-space-accent"], false).back &&
    vars38["--kn-doc-paper"] === "#FFFFFF" &&
    spaceThemeSrc.includes("export function folderTones(accent: string, dark: boolean)") &&
    spaceThemeSrc.includes("export function documentPaper(dark: boolean)") &&
    spaceThemeSrc.includes('"--kn-folder-outline": folder.outline') &&
    spaceThemeSrc.includes('"--kn-doc-paper": paper.background') &&
    folderGlyphSrc.includes("export function FolderGlyph({ open }: { open: boolean })") &&
    folderGlyphSrc.includes("const FOLDER_SIDE = 16;") &&
    folderGlyphSrc.includes("const FOLDER_PERSPECTIVE = 0.0029129464;") &&
    folderGlyphSrc.includes('viewBox="0 0 16 20"') &&
    folderGlyphSrc.includes("var(--kn-folder-back, #6cbad9)") &&
    folderGlyphSrc.includes("var(--kn-folder-front, #a8d8f0)") &&
    folderGlyphSrc.includes("var(--kn-folder-outline, #2b7bc8)") &&
    sidebarSrc.includes('import { FolderGlyph } from "./FolderGlyph";') &&
    sidebarSrc.includes("const spaceOn = useStore((s) => s.space.colors.length > 0);") &&
    sidebarSrc.includes('className="kn-tree-icon kn-tree-folder"') &&
    sidebarSrc.includes("<FolderGlyph open={expanded} />") &&
    sidebarSrc.includes("export function SpaceGlyph(") &&
    titlebarSrc.includes('import { SpaceGlyph } from "./Sidebar";') &&
    titlebarSrc.includes("const spaceIcons = useStore((s) => s.spaceIcons);") &&
    titlebarSrc.includes("<SpaceGlyph icon={spaceIcons[vault]} name={spaceDisplayName(vault, spaceNames)} size={15} />") &&
    spaceCssSrc.includes('html[data-space]:not([data-space="none"]) .kn-main:not(.is-home) {') &&
    spaceCssSrc.includes("background: var(--kn-doc-paper, #ffffff);") &&
    spaceCssSrc.includes(".kn-tree-folder {") &&
    spaceCssSrc.includes("background: color-mix(in srgb, var(--kn-text) 3.5%, transparent);") &&
    spaceCssSrc.includes("border-color: color-mix(in srgb, var(--kn-text) 32%, transparent);"),
);
if (failed > 0) {
  console.error(`space 自检：通过 ${passed}/${passed + failed}，失败 ${failed}`);
  process.exitCode = 1;
} else {
  console.log(`space 自检：通过 ${passed}/${passed + failed}`);
}
