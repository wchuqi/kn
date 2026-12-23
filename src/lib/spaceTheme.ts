/**
 * 空间主题（把 ArcMD 的 space theme 模型搬到 KN）：
 * 窗口底色按 1–3 个从 Arc 配色目录里挑的颜色染成渐变，上面再叠颗粒；
 * 开了「随时间流转」（timeGradient）时改走 ArcMD 的 Sun Cycle：
 * 十个太阳阶段、四段天光渐变（`internal/space/suncycle.go`）。
 *
 * 这个文件只管算颜色、写 CSS 变量；样式在 `styles/space.css`，界面在
 * `components/AppearanceDialog.tsx`。明暗不单独选：普通洗染跟着全局主题
 * （跟随系统 / 浅色 / 深色）走；Sun Cycle 生效时（主题跟随系统）纸色的明暗
 * 由 `sunPaperDark` 按钟点决定，与 ArcMD 的 `view.go:335` 一致。
 */

export interface SpaceTheme {
  /** 1–3 个 #RRGGBB；空数组表示不洗染（保持 KN 原来的云母外观）。 */
  colors: string[];
  /** 颜色浓度 0–1。 */
  intensity: number;
  /** 颗粒 0–1。 */
  noise: number;
  /** 24 小时太阳周期（ArcMD Sun Cycle）：开着且有颜色时，窗口底色换成当刻的天光。 */
  timeGradient: boolean;
}

/**
 * ArcMD 的默认空间主题（internal/space/theme.go:112-117 NewTheme：
 * `Brand[newOrder[0]]` 即 `#6CBAD9`，浓度 1、颗粒 1、外观 auto），
 * `internal/app/app.go:603` 给新空间打开 TimeGradient。
 */
export const DEFAULT_SPACE: SpaceTheme = {
  colors: ["#6CBAD9"],
  intensity: 1,
  noise: 1,
  timeGradient: true,
};

/** Arc 的几组配色目录：品牌色、品牌配对、低饱和、粉彩、灰阶（各九色）。 */
export const ARC_COLORS: {
  brand: string[];
  brandPairs: string[];
  drab: string[];
  pastel: string[];
  greyscale: string[];
} = {
  brand: [
    "#F2EAE4",
    "#F29BBB",
    "#A6729D",
    "#F25E6B",
    "#FF8558",
    "#F8D558",
    "#34E895",
    "#6CBAD9",
    "#666789",
  ],
  brandPairs: [
    "#EFF1E3",
    "#EFB19B",
    "#A6727F",
    "#EAAF5A",
    "#F0E941",
    "#A4F454",
    "#38E5E7",
    "#7F7EDC",
    "#7F6589",
  ],
  drab: [
    "#4E3A5A",
    "#693558",
    "#8F4042",
    "#B16D40",
    "#D7B35D",
    "#CDCCA4",
    "#7AA982",
    "#226149",
    "#26456B",
  ],
  pastel: [
    "#FEFBFA",
    "#FFE9F3",
    "#F1D1EC",
    "#FFCBD1",
    "#FFE0D3",
    "#FFF9E5",
    "#DEFDEB",
    "#DCF3FC",
    "#C5C6E5",
  ],
  greyscale: [
    "#FFFFFF",
    "#E6E6E6",
    "#CCCCCC",
    "#B3B3B3",
    "#999999",
    "#808080",
    "#666666",
    "#4D4D4D",
    "#000000",
  ],
};

/** 外观对话框里的空间色板；`none` 排第一，表示不洗染。 */
export const SPACE_PRESETS: { id: string; label: string; colors: string[] }[] = [
  { id: "none", label: "无", colors: [] },
  { id: "sky", label: "天光", colors: ["#6CBAD9"] },
  { id: "plain", label: "素白", colors: ["#FFFFFF"] },
  { id: "dawn", label: "晨雾", colors: ["#F2EAE4", "#F29BBB"] },
  { id: "dusk", label: "晚霞", colors: ["#FF8558", "#F25E6B", "#A6729D"] },
  { id: "mint", label: "薄荷", colors: ["#34E895", "#6CBAD9"] },
  { id: "drab", label: "暮蓝", colors: ["#26456B", "#666789"] },
  { id: "dune", label: "沙丘", colors: ["#D7B35D", "#CDCCA4"] },
  { id: "plum", label: "暮紫", colors: ["#4E3A5A", "#A6729D"] },
  { id: "forest", label: "森林", colors: ["#226149", "#7AA982"] },
  { id: "sakura", label: "樱粉", colors: ["#FFE9F3", "#F1D1EC"] },
  { id: "night", label: "墨夜", colors: ["#4E3A5A", "#26456B"] },
];

const HEX = /^#[0-9a-fA-F]{6}$/;
const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

function parseHex(hex: string): [number, number, number] {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

function toHex(rgb: [number, number, number]): string {
  return (
    "#" +
    rgb
      .map((channel) =>
        Math.round(Math.min(255, Math.max(0, channel)))
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}

export function isSpaceTheme(value: unknown): value is SpaceTheme {
  if (!value || typeof value !== "object") return false;
  const data = value as Partial<SpaceTheme>;
  return (
    Array.isArray(data.colors) &&
    typeof data.intensity === "number" &&
    Number.isFinite(data.intensity) &&
    typeof data.noise === "number" &&
    Number.isFinite(data.noise) &&
    typeof data.timeGradient === "boolean"
  );
}

/** 设置读出来先过一遍：颜色只留合法 #RRGGBB、最多三个，浓度和颗粒夹到 0..1。 */
export function clampSpaceTheme(theme: SpaceTheme): SpaceTheme {
  const raw = Array.isArray(theme.colors) ? theme.colors : [];
  return {
    colors: raw.filter((color) => typeof color === "string" && HEX.test(color)).slice(0, 3).map((color) => color.toLowerCase()),
    intensity: clamp01(theme.intensity),
    noise: clamp01(theme.noise),
    timeGradient: theme.timeGradient === true,
  };
}

/** WCAG 2.x 的相对亮度（0..1）。 */
export function relLuminance(hex: string): number {
  const linear = parseHex(hex).map((channel) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

/** WCAG 对比度（1..21），两色顺序无关。 */
export function contrastRatio(a: string, b: string): number {
  const [high, low] = [relLuminance(a), relLuminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

/** sRGB 直接线性混合：t=0 得 a，t=1 得 b。 */
export function mix(a: string, b: string, t: number): string {
  const [ar, ag, ab] = parseHex(a);
  const [br, bg, bb] = parseHex(b);
  const k = clamp01(t);
  return toHex([ar + (br - ar) * k, ag + (bg - ag) * k, ab + (bb - ab) * k]);
}

/* ── 热力档配色（ArcMD internal/app/theme.go:2153-2192 spaceDeskHeatPalette） ── */

/** ArcMD space.HSB（internal/space/theme.go:337-355）：色相 0–360、饱和度与明度 0–1。 */
function hsbOf(hex: string): [number, number, number] {
  if (!HEX.test(hex)) return [0, 0, 0.5];
  const [r, g, b] = parseHex(hex).map((value) => value / 255);
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const d = mx - mn;
  let h = 0;
  if (d > 1e-5) {
    if (mx === r) h = ((g - b) / d) % 6;
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = (((h * 60 + 360) % 360) + 360) % 360;
  }
  return [h, mx > 0 ? d / mx : 0, mx];
}

/** ArcMD space.FromHSB（internal/space/theme.go:359-378）：色相可为任意度数，先回绕。 */
function fromHsb(h: number, s: number, v: number): [number, number, number] {
  const hh = ((((h % 360) + 360) % 360)) / 60;
  const ss = clamp01(s);
  const vv = clamp01(v);
  const i = Math.floor(hh);
  const f = hh - i;
  const p = vv * (1 - ss);
  const q = vv * (1 - f * ss);
  const t = vv * (1 - (1 - f) * ss);
  switch (i % 6) {
    case 0:
      return [vv, t, p];
    case 1:
      return [q, vv, p];
    case 2:
      return [p, vv, t];
    case 3:
      return [p, q, vv];
    case 4:
      return [t, p, vv];
    default:
      return [vv, p, q];
  }
}

/** ArcMD space.HexOf（internal/space/theme.go:321-324）：通道夹 0–1、四舍五入到 0–255。 */
function hexOfChannels(rgb: [number, number, number]): string {
  return "#" + rgb.map((value) => Math.round(clamp01(value) * 255).toString(16).padStart(2, "0")).join("");
}

/* ── 空间主题的自定义颜色（ArcMD internal/space/theme.go:385-400、internal/app/spaceeditor.go:69-79） ── */

/** ArcMD space.WheelSpread：第二、第三个颜色绕色轮偏离第一色的度数。 */
export const SPACE_WHEEL_SPREAD = 40;

/** ArcMD space.WheelOffset（internal/space/theme.go:385-395）：第一色在 0°，第二色 +40°，其余 −40°。 */
export function spaceWheelOffset(index: number): number {
  if (index === 0) return 0;
  if (index === 1) return SPACE_WHEEL_SPREAD;
  return -SPACE_WHEEL_SPREAD;
}

/** ArcMD space.WheelColor（internal/space/theme.go:397-400）：HSB 固定明度 0.95 → #rrggbb。 */
export function spaceWheelColor(hue: number, saturation: number): string {
  return hexOfChannels(fromHsb(hue, saturation, 0.95));
}

/**
 * ArcMD spaceeditor.go:69-79 addKey：从第一色的色相出发，绕色轮加一个颜色，最多三个；
 * 空色板不加。返回新数组（已满或为空时原样返回）。
 */
export function addSpaceColor(colors: string[]): string[] {
  if (colors.length === 0 || colors.length >= 3) return colors;
  const [hue, saturation] = hsbOf(colors[0]);
  return [...colors, spaceWheelColor(hue + spaceWheelOffset(colors.length), saturation)];
}

/** ArcMD spaceeditor.go:376-379 的「减少颜色」：去掉最后一个，只剩一个时不动。 */
export function removeSpaceColor(colors: string[]): string[] {
  if (colors.length <= 1) return colors;
  return colors.slice(0, -1);
}

export interface SpaceHeatPalette {
  /** 0–4 档的填充色（0 = 没有更新）。 */
  colors: [string, string, string, string, string];
  /** 格子的 1px 边框色。 */
  border: string;
  /** 是否按空间强调色着色（false = 无彩 greens）。 */
  chromatic: boolean;
}

/**
 * 热力档：ArcMD theme.go:2153-2192 spaceDeskHeatPalette 的逐行移植。
 * 颜色来自空间主题首色（ArcMD 的 l.Accent 也来自 theme.Colors[0]）的 HSB：
 * 饱和度 ≥ 0.12 且浓度 ≥ 0.08 才着色，否则是无彩 greens（浅 / 深两套，浅色 heatBorder 用空间墨色 11%）。
 */
export function spaceDeskHeatPalette(rawHex: string, intensity: number, dark: boolean, ink: string): SpaceHeatPalette {
  const [h, s] = hsbOf(rawHex);
  if (s < 0.12 || intensity < 0.08) {
    return dark
      ? {
          colors: ["#2a2e37", "#0e4429", "#006d32", "#26a641", "#39d353"],
          border: "rgba(255, 255, 255, 0.08)",
          chromatic: false,
        }
      : {
          colors: ["#ebedf0", "#9be9a8", "#40c463", "#30a14e", "#216e39"],
          border: "rgba(27, 31, 35, 0.1)",
          chromatic: false,
        };
  }
  if (dark) {
    const tintDark = hexOfChannels(fromHsb(h, 0.22, 0.28));
    return {
      colors: [
        mix("#2a2d36", tintDark, 0.24),
        hexOfChannels(fromHsb(h, 0.54, 0.38)),
        hexOfChannels(fromHsb(h, 0.62, 0.54)),
        hexOfChannels(fromHsb(h, 0.68, 0.72)),
        hexOfChannels(fromHsb(h, 0.62, 0.88)),
      ],
      border: "rgba(255, 255, 255, 0.08)",
      chromatic: true,
    };
  }
  const tintSoft = hexOfChannels(fromHsb(h, 0.22, 0.9));
  return {
    colors: [
      mix("#ebedf0", tintSoft, 0.28),
      hexOfChannels(fromHsb(h, 0.34, 0.91)),
      hexOfChannels(fromHsb(h, 0.56, 0.8)),
      hexOfChannels(fromHsb(h, 0.7, 0.65)),
      hexOfChannels(fromHsb(h, 0.78, 0.46)),
    ],
    border: rgbaOf(ink, 0.11),
    chromatic: true,
  };
}

/* ── ArcMD Sun Cycle（internal/space/suncycle.go） ───────────────────────────── */

export interface SunStage {
  /** 从 00:00 起的本地分钟数。 */
  minute: number;
  code: string;
  name: string;
  /** 四段天光：top → 33% → 67% → bottom（180° 线性渐变）。 */
  stops: [string, string, string, string];
  accent: string;
  dark: boolean;
}

/** 十个太阳阶段（suncycle.go:22-103）。 */
export const SUN_STAGES: readonly SunStage[] = [
  { minute: 5 * 60 + 12, code: "0512", name: "破晓", stops: ["#1B1F4B", "#4A3B7A", "#C96F8A", "#F6B98A"], accent: "#C96F8A", dark: true },
  { minute: 6 * 60 + 4, code: "0604", name: "日出", stops: ["#3E4C8C", "#9C7AB8", "#F49A7A", "#FFD08A"], accent: "#E88873", dark: true },
  { minute: 7 * 60 + 30, code: "0730", name: "晨光", stops: ["#7FB3E6", "#B9D3EE", "#FBD9B5", "#FFE7C2"], accent: "#4B89C8", dark: false },
  { minute: 9 * 60 + 15, code: "0915", name: "晴早", stops: ["#4FA3E8", "#86C3F2", "#C2E2F8", "#EAF6FD"], accent: "#2C82D4", dark: false },
  { minute: 12 * 60, code: "1200", name: "正午", stops: ["#1E7FE0", "#4BA6F2", "#8CCBF8", "#D6EEFD"], accent: "#1E7FE0", dark: false },
  { minute: 15 * 60 + 20, code: "1520", name: "午后", stops: ["#3A8FDB", "#7DB8EC", "#CFE2EE", "#F7E9C9"], accent: "#2B7BC8", dark: false },
  { minute: 17 * 60 + 40, code: "1740", name: "暮金", stops: ["#6C8FC7", "#E9A86B", "#F7C57A", "#FFE2A8"], accent: "#C67635", dark: false },
  { minute: 18 * 60 + 35, code: "1835", name: "日落", stops: ["#3D3B7A", "#C2557A", "#F2784B", "#FFB35C"], accent: "#F2784B", dark: true },
  { minute: 19 * 60 + 10, code: "1910", name: "黄昏", stops: ["#1E2456", "#5B3E7E", "#B45B7E", "#F08C6A"], accent: "#D87786", dark: true },
  { minute: 20 * 60 + 5, code: "2005", name: "蓝调时刻", stops: ["#0B1640", "#1C3373", "#3A5FA8", "#7C8FC8"], accent: "#6E8DE0", dark: true },
];

/** 深夜恒为蓝调时刻，04:20 起回暖到破晓（suncycle.go:125-135）。 */
const SUN_PRE_DAWN_START = 4 * 60 + 20;
export const SUN_DAWN_MINUTE = 5 * 60 + 12;
export const SUN_BLUE_HOUR_MINUTE = 20 * 60 + 5;

export interface SunSnapshot {
  name: string;
  stops: [string, string, string, string];
  accent: string;
  dark: boolean;
}

const smooth01 = (t: number): number => {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
};

function minutesOf(at: number | Date): number {
  if (typeof at === "number") return at * 60;
  return at.getHours() * 60 + at.getMinutes() + at.getSeconds() / 60;
}

/** 天光上半部（前两段 stop 在 45% 处）是否深到要用浅墨（suncycle.go:205-210）。 */
function sunSkyDark(stops: [string, string, string, string]): boolean {
  const upper = mix(stops[0], stops[1], 0.45);
  return relLuminance(upper) < 0.21;
}

function exactSun(stage: SunStage): SunSnapshot {
  return {
    name: stage.name,
    stops: [stage.stops[0], stage.stops[1], stage.stops[2], stage.stops[3]],
    accent: stage.accent,
    dark: stage.dark,
  };
}

function blendSun(a: SunStage, b: SunStage, u: number): SunSnapshot {
  if (u <= 0) return exactSun(a);
  if (u >= 1) return exactSun(b);
  const stops = [
    mix(a.stops[0].toLowerCase(), b.stops[0].toLowerCase(), u),
    mix(a.stops[1].toLowerCase(), b.stops[1].toLowerCase(), u),
    mix(a.stops[2].toLowerCase(), b.stops[2].toLowerCase(), u),
    mix(a.stops[3].toLowerCase(), b.stops[3].toLowerCase(), u),
  ] as [string, string, string, string];
  const dark = a.dark !== b.dark ? sunSkyDark(stops) : a.dark;
  return {
    name: u >= 0.5 ? b.name : a.name,
    stops,
    accent: mix(a.accent.toLowerCase(), b.accent.toLowerCase(), u),
    dark,
  };
}

/** `SunAt`：钟点是阶段锚点时返回该阶段原值，区间内用 cubic smoothstep 插值（suncycle.go:119-148）。 */
export function sunAt(at: number | Date = new Date()): SunSnapshot {
  const mins = minutesOf(at);
  const first = SUN_STAGES[0];
  const last = SUN_STAGES[SUN_STAGES.length - 1];
  if (mins >= SUN_BLUE_HOUR_MINUTE || mins <= SUN_PRE_DAWN_START) return exactSun(last);
  if (mins < first.minute) {
    const t = (mins - SUN_PRE_DAWN_START) / (first.minute - SUN_PRE_DAWN_START);
    return blendSun(last, first, smooth01(t));
  }
  for (let index = 0; index < SUN_STAGES.length - 1; index += 1) {
    const a = SUN_STAGES[index];
    const b = SUN_STAGES[index + 1];
    if (Math.abs(mins - a.minute) < 1e-6) return exactSun(a);
    if (mins < b.minute) {
      const t = (mins - a.minute) / (b.minute - a.minute);
      return blendSun(a, b, smooth01(t));
    }
  }
  return exactSun(last);
}

/** 纸色明暗（suncycle.go:150-157）：20:05 以后到次日 05:12 前用深色纸。 */
export function sunPaperDark(at: number | Date = new Date()): boolean {
  const mins = typeof at === "number" ? Math.floor(at * 60) : at.getHours() * 60 + at.getMinutes();
  return mins > SUN_BLUE_HOUR_MINUTE || mins < SUN_DAWN_MINUTE;
}

/** 亮色：相对亮度高于 0.4 就当地浅色（给洗色上放深墨字用）。 */
export function isLightColor(hex: string): boolean {
  return relLuminance(hex) > 0.4;
}

/** 把 #rrggbb 加个透明度，给标题栏 / 侧栏这种要透出洗色的地方用。 */
function rgbaOf(hex: string, alpha: number): string {
  const [r, g, b] = parseHex(hex);
  return `rgba(${r}, ${g}, ${b}, ${clamp01(alpha)})`;
}

/**
 * 强调色纪律（ArcMD 的 accentFill）：任何颜色拿来当填充色，都要压到「白字能读」为止
 * ——与白字对比度 ≥ 4.5:1。压到纯黑还过不了（理论上不会发生）就改配黑字。
 */
export function accentFill(color: string): { bg: string; text: string } {
  const WHITE = "#ffffff";
  const BLACK = "#000000";
  const base = color.toLowerCase();
  if (contrastRatio(base, WHITE) >= 4.5) return { bg: base, text: WHITE };
  let current = base;
  for (let step = 0; step < 60; step += 1) {
    current = mix(current, BLACK, 0.04);
    if (contrastRatio(current, WHITE) >= 4.5) return { bg: current, text: WHITE };
  }
  if (contrastRatio(base, BLACK) >= 4.5) return { bg: base, text: BLACK };
  return { bg: WHITE, text: BLACK };
}

export interface SpaceLook {
  /** 洗染底色：亮色方向暖白，暗色方向近黑。 */
  base: string;
  /** 渐变 stop：普通主题三个（一色重复、两色补中间），Sun Cycle 四个。 */
  stops: string[];
  /** CSS `background` 值：180deg 线性渐变（Sun Cycle 的 4 段位是 0/33/67/100%）。 */
  wash: string;
  /** 洗色上放正文的颜色。 */
  ink: string;
  /** 次要文字色。 */
  muted: string;
  /** 玻璃填充（选中页签等）。 */
  glass: string;
  glassHover: string;
  /** 标题栏 / 侧栏 / 状态栏的底色：洗色的半透明版本（比纸色更浓，看得出染色）。 */
  chrome: string;
  /** 上面那层 chrome 压在不透明洗色上之后的等效色，用来验对比度。 */
  chromeFlat: string;
  /** 背景有多暗（ArcMD `darknessOf`）：0 是浅色、1 是深色，中间调连续取值。 */
  darkness: number;
  /** 颗粒压暗层的不透明度：amount × 0.09 × √(1 − darkness)。 */
  noiseDark: number;
  /** 颗粒提亮层的不透明度：amount × 0.10 × √darkness（铺的时候错开半格）。 */
  noiseLight: number;
  accent: { bg: string; text: string };
  /** 骨架与首页该按深色玻璃显示吗（ArcMD look.Dark）：太阳周期的暗阶段立刻为 true，不等纸变深。 */
  dark: boolean;
}

/**
 * 洗色必须留在主题的这一侧：亮色主题里不能洗出一块深色（深墨字就读不出来了），
 * 暗色主题里不能洗出一块浅色。超了就朝纸色方向退，退到亮度过线为止。
 * 上下限是反推出来的：#f5f4f1 主题下亮度 ≥0.5、#18181b 主题下 ≤0.05，
 * `inkOn` 选出的正文色就一定能压到 7:1（自检里逐预设验这一条）。
 */
export const SPACE_LUMINANCE_LIMIT = { light: 0.5, dark: 0.05 } as const;

function enforceThemeSide(color: string, dark: boolean): string {
  const limit = dark ? SPACE_LUMINANCE_LIMIT.dark : SPACE_LUMINANCE_LIMIT.light;
  const target = dark ? "#000000" : "#ffffff";
  let current = color;
  for (let step = 0; step < 60; step += 1) {
    const luminance = relLuminance(current);
    if (dark ? luminance <= limit : luminance >= limit) break;
    current = mix(current, target, 0.06);
  }
  return current;
}

/** 骨架上的正文 / 次要文字：次要文字也要过 4.5:1，不够就往背景的反方向走。 */
function inkOn(background: string): { ink: string; muted: string } {
  // 取深墨 / 浅墨里对比度更高的那个：太阳周期的天光常有中间调（正午的蓝），
  // 固定用「亮度 > 0.4」判深浅会在中间调上选错，对比度掉到 3 出头。
  const darkInk = "#1c1c1c";
  const lightInk = "#f0f0f0";
  const useLight = contrastRatio(lightInk, background) >= contrastRatio(darkInk, background);
  const ink = useLight ? lightInk : darkInk;
  const target = useLight ? "#ffffff" : "#000000";
  let muted = useLight ? "#a8a8a8" : "#666666";
  for (let step = 0; step < 40; step += 1) {
    if (contrastRatio(muted, background) >= 4.5) break;
    muted = mix(muted, target, 0.08);
  }
  return { ink, muted };
}

/**
 * 把空间设置算成一组颜色。
 * 浓度直接当混合比例：0 = 没颜色（全等于底色），1 = 整窗就是这个颜色，
 * 中间是「底色里掺了这个颜色多少」。和 Arc 的强度滑杆同一个口径。
 */
export function deriveSpace(theme: SpaceTheme, dark: boolean, hour: number | Date = new Date()): SpaceLook {
  const clean = clampSpaceTheme(theme);
  const sun = clean.timeGradient && clean.colors.length > 0 ? sunAt(hour) : null;
  let base = dark ? "#18181b" : "#f5f4f1";
  let stops: string[];
  let wash: string;
  let chromeColor: string;
  let chromeFlat: string;
  if (sun) {
    // ArcMD sunLookOf（internal/app/theme.go:275-318）：浓度满时原样天光，
    // 低于 0.78 时按比例朝中性色（浅白 / 深 #22232A）软化。
    const soften = clean.intensity < 0.78 ? ((0.78 - clean.intensity) / 0.78) * 0.45 : 0;
    const neutral = sun.dark ? "#22232a" : "#ffffff";
    const softened = sun.stops.map((stop) => (soften > 0 ? mix(stop, neutral, soften) : stop.toLowerCase()));
    base = softened[0];
    stops = [...softened];
    wash = `linear-gradient(180deg, ${stops[0]} 0%, ${stops[1]} 33%, ${stops[2]} 67%, ${stops[3]} 100%)`;
    // 骨架坐在天空上半部：取前两段 stop 的 45% 混色当等效底色来算墨色与对比度。
    chromeFlat = mix(softened[0], softened[1], 0.45);
    chromeColor = chromeFlat;
  } else {
    const amount = clean.intensity;
    const mixed = clean.colors.map((color) => enforceThemeSide(mix(base, color, amount), dark));
    if (mixed.length === 0) mixed.push(base);
    stops = [...mixed];
    if (stops.length === 1) stops.push(stops[0], stops[0]);
    else if (stops.length === 2) stops.splice(1, 0, mix(stops[0], stops[1], 0.5));
    wash = `linear-gradient(180deg, ${stops[0]} 0%, ${stops[1]} 55%, ${stops[2]} 100%)`;
    chromeColor = mix(stops[1], base, dark ? 0.18 : 0.3);
    chromeFlat = mix(stops[1], chromeColor, 0.86);
  }
  const { ink, muted } = inkOn(chromeFlat);
  /* 骨架的明暗跟 look.Dark（internal/app/view.go:330-339）：太阳周期里日落/黄昏/蓝调
     等暗阶段立刻深色，纸则等 SunPaperDark（20:05）才变深。 */
  const lookDark = sun ? sun.dark : dark;
  const darkness = darknessOf(chromeFlat);
  const grain = grainAlphas(clean.noise, darkness);

  return {
    base,
    stops,
    wash,
    ink,
    muted,
    /* ArcMD 的 glass / glassHover（theme.go:477-512）：白玻璃，透明度按 darkness 插值
       （浅 0.74 → 深 0.13、浅 0.90 → 深 0.20）。 */
    glass: `rgba(255, 255, 255, ${(0.74 - 0.61 * darkness).toFixed(3)})`,
    glassHover: `rgba(255, 255, 255, ${(0.9 - 0.7 * darkness).toFixed(3)})`,
    chrome: rgbaOf(chromeColor, 0.86),
    chromeFlat,
    darkness,
    noiseDark: grain.dark,
    noiseLight: grain.light,
    accent: accentFill(sun ? sun.accent : stops[0]),
    dark: lookDark,
  };
}

/** 背景有多暗：ArcMD `darknessOf`（internal/app/theme.go:462），0.9 以下按 0.7 的宽度摊到 0..1。 */
export function darknessOf(color: string): number {
  const [r, g, b] = channels(color);
  const l = (r + g + b) / (3 * 255);
  return Math.min(Math.max((0.9 - l) / 0.7, 0), 1);
}

/** 颗粒两层的不透明度：ArcMD `paintGrain`（theme.go:360-371）。两层的强度按 √ 分摊，
    于是合成强度（与不透明度的平方同阶）在浅色、深色和中间调上一样。 */
export function grainAlphas(amount: number, darkness: number): { dark: number; light: number } {
  const a = clamp01(amount);
  const d = clamp01(darkness);
  return {
    dark: d < 1 ? a * 0.09 * Math.sqrt(1 - d) : 0,
    light: d > 0 ? a * 0.1 * Math.sqrt(d) : 0,
  };
}

/** 取颜色的三通道（#rrggbb 或 rgb()/rgba()），供 `darknessOf` 用。 */
function channels(color: string): [number, number, number] {
  const hex = color.trim().match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    return [
      parseInt(hex[1].slice(0, 2), 16),
      parseInt(hex[1].slice(2, 4), 16),
      parseInt(hex[1].slice(4, 6), 16),
    ];
  }
  const nums = color.match(/[\d.]+/g) ?? [];
  return [Number(nums[0] ?? 0), Number(nums[1] ?? 0), Number(nums[2] ?? 0)];
}

/* ── 文件夹 glyph 的三档色（ArcMD internal/space/theme.go:540-599 FolderTones） ── */

function linearizeChannel(x: number): number {
  return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
}

function oklabL(rgb: [number, number, number]): number {
  const r = linearizeChannel(rgb[0]);
  const g = linearizeChannel(rgb[1]);
  const b = linearizeChannel(rgb[2]);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
}

function componentsOf(hex: string): [number, number, number] {
  if (!HEX.test(hex)) return [0.5, 0.5, 0.5];
  const [r, g, b] = parseHex(hex);
  return [r / 255, g / 255, b / 255];
}

/** ArcMD space.edge（internal/space/theme.go:481-505）：该色相在 sRGB 色域边缘、指定 OKLab 亮度的颜色。 */
function edgeOf(hex: string, target: number): [number, number, number] {
  const [h, s] = hsbOf(hex);
  const at = (sat: number, v: number): [number, number, number] => fromHsb(h, sat, v);
  const solve = (f: (x: number) => number): number => {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 30; i += 1) {
      const x = (lo + hi) / 2;
      if (f(x) < target) lo = x;
      else hi = x;
    }
    return (lo + hi) / 2;
  };
  if (s < 0.05) return at(0, solve((v) => oklabL(at(0, v))));
  if (target <= oklabL(at(1, 1))) return at(1, solve((v) => oklabL(at(1, v))));
  return at(1 - solve((x) => oklabL(at(1 - x, 1))), 1);
}

function paletteBase(hex: string): [number, number, number] {
  const c = componentsOf(hex);
  if (oklabL(c) >= 0.68) return c;
  return edgeOf(hex, 0.68);
}

/** ArcMD space.MidToneHex（internal/space/theme.go:458-466）：OKLab 亮度 0.68–0.794 之间的中间调。 */
function midToneHex(accent: string): string {
  const base = paletteBase(accent);
  if (oklabL(base) <= 0.794) return hexOfChannels(base);
  return hexOfChannels(edgeOf(accent, 0.794));
}

/** ArcMD space.TintedLightHex（internal/space/theme.go:540-561）：朝白混到 OKLab 亮度 0.95。 */
function tintedLightHex(accent: string): string {
  const base = paletteBase(accent);
  if (oklabL(base) >= 0.95) return hexOfChannels(base);
  const toward = (t: number): [number, number, number] => [
    base[0] + (1 - base[0]) * t,
    base[1] + (1 - base[1]) * t,
    base[2] + (1 - base[2]) * t,
  ];
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 30; i += 1) {
    const t = (lo + hi) / 2;
    if (oklabL(toward(t)) < 0.95) lo = t;
    else hi = t;
  }
  return hexOfChannels(toward(lo));
}

/** ArcMD space.ShadedDarkHex（internal/space/theme.go:563-590）：同色相 94% 饱和、相对亮度 10%。 */
function shadedDarkHex(accent: string): string {
  const [h, s] = hsbOf(accent);
  const ds = s < 0.05 ? 0 : 0.94;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 20; i += 1) {
    const v = (lo + hi) / 2;
    const [r, g, b] = fromHsb(h, ds, v);
    if (0.2126 * linearizeChannel(r) + 0.7152 * linearizeChannel(g) + 0.0722 * linearizeChannel(b) < 0.1) lo = v;
    else hi = v;
  }
  return hexOfChannels(fromHsb(h, ds, lo));
}

/** ArcMD space.FolderTones（internal/space/theme.go:592-599）：文件夹 glyph 的描边、正面、背面三色。 */
export function folderTones(accent: string, dark: boolean): { outline: string; front: string; back: string } {
  const light = tintedLightHex(accent);
  const shaded = shadedDarkHex(accent);
  const mid = midToneHex(accent);
  return dark ? { outline: light, front: shaded, back: mid } : { outline: shaded, front: light, back: mid };
}

/** ArcMD documentTheme（internal/app/theme.go:811-828）：文档纸色与墨色（浅色白纸 / 深色 #1F2023）。 */
export function documentPaper(dark: boolean): { background: string; surface: string; text: string; muted: string; border: string; accent: string } {
  return dark
    ? { background: "#1F2023", surface: "#2A2B2F", text: "#E3E4E7", muted: "#A2A5AB", border: "#393B40", accent: "#4C88FF" }
    : { background: "#FFFFFF", surface: "#F5F6F7", text: "#1F2329", muted: "#646A73", border: "#DEE0E3", accent: "#336DF4" };
}

/** 把 CSS 变量算成一张表（纯函数，自检脚本也用它）；键名被 `styles/space.css` 和首帧脚本按名字读。 */
export function spaceCssVars(theme: SpaceTheme, dark: boolean, hour?: number | Date): Record<string, string> {
  const clean = clampSpaceTheme(theme);
  const look = deriveSpace(clean, dark, hour);
  /* 热力档（ArcMD theme.go:2153-2192）：按空间首色 HSB 算好；无色 / 低饱和 / 低浓度退回无彩 greens。 */
  const heat = spaceDeskHeatPalette(clean.colors[0] ?? "", clean.intensity, look.dark, look.ink);
  const folder = folderTones(look.accent.bg, look.dark);
  const paper = documentPaper(dark);
  return {
    /* 顺带把材质阶梯要的两个量写到 html 上：darkness 连续、墨色取空间自己的墨。 */
    "--kn-darkness": String(look.darkness),
    "--kn-ink-rgb": channels(look.ink).join(" "),
    "--kn-space-wash": look.wash,
    "--kn-space-ink": look.ink,
    "--kn-space-ink-muted": look.muted,
    "--kn-space-glass": look.glass,
    "--kn-space-glass-hover": look.glassHover,
    "--kn-space-chrome": look.chrome,
    "--kn-space-darkness": String(look.darkness),
    "--kn-space-noise-dark": String(look.noiseDark),
    "--kn-space-noise-light": String(look.noiseLight),
    "--kn-space-accent": look.accent.bg,
    "--kn-space-accent-text": look.accent.text,
    "--kn-space-base": look.base,
    "--kn-space-on": clean.colors.length > 0 ? "1" : "0",
    /* 文件夹 glyph 的三档色（ArcMD space.FolderTones）与文档纸色（ArcMD documentTheme）。 */
    "--kn-folder-outline": folder.outline,
    "--kn-folder-front": folder.front,
    "--kn-folder-back": folder.back,
    "--kn-doc-paper": paper.background,
    "--kn-doc-surface": paper.surface,
    "--kn-doc-ink": paper.text,
    "--kn-doc-muted": paper.muted,
    "--kn-doc-border": paper.border,
    /* 首页 Space Desk 的调色板（internal/app/theme.go:2194-2340 spaceDeskColors）：
       深色阶段整张桌面是深玻璃 + 浅墨，浅色阶段是亮玻璃 + 深墨。 */
    "--kn-space-look-dark": look.dark ? "1" : "0",
    "--kn-space-desk-glass-top": look.dark ? "rgba(20, 20, 26, 0.30)" : "rgba(255, 255, 255, 0.48)",
    "--kn-space-desk-glass-bottom": look.dark ? "rgba(14, 15, 20, 0.42)" : "rgba(255, 255, 255, 0.34)",
    "--kn-space-desk-sheen": look.dark ? "rgba(255, 255, 255, 0.07)" : "rgba(255, 255, 255, 0.55)",
    "--kn-space-desk-card": look.dark ? "rgba(255, 255, 255, 0.065)" : "rgba(255, 255, 255, 0.62)",
    "--kn-space-desk-card-hover": look.dark ? "rgba(255, 255, 255, 0.13)" : "rgba(255, 255, 255, 0.82)",
    "--kn-space-desk-border": look.dark ? "rgba(255, 255, 255, 0.11)" : "rgba(255, 255, 255, 0.82)",
    "--kn-space-desk-border-hover": look.dark ? "rgba(255, 255, 255, 0.22)" : "rgba(255, 255, 255, 0.95)",
    "--kn-space-desk-ink": look.ink,
    "--kn-space-desk-muted": look.muted,
    "--kn-space-desk-accent": look.accent.bg,
    "--kn-space-desk-accent-text": look.accent.text,
    /* 热力档（ArcMD theme.go:2153-2192 spaceDeskHeatPalette）：0–4 档填充与 1px 边框。 */
    "--kn-heat-0": heat.colors[0],
    "--kn-heat-1": heat.colors[1],
    "--kn-heat-2": heat.colors[2],
    "--kn-heat-3": heat.colors[3],
    "--kn-heat-4": heat.colors[4],
    "--kn-heat-border": heat.border,
  };
}

/**
 * 落到页面上：`html[data-space]` 决定 `styles/space.css` 里那套规则开不开，
 * CSS 变量写进 `html` 的 inline style；同时把算好的变量表存进 localStorage，
 * `index.html` 的首帧脚本拿它先贴一遍，避免启动时先素后色。
 */
export function applySpaceTheme(theme: SpaceTheme, dark: boolean, hour?: number | Date): void {
  if (typeof document === "undefined") return;
  const clean = clampSpaceTheme(theme);
  const vars = spaceCssVars(clean, dark, hour);
  const root = document.documentElement;
  root.dataset.space = clean.colors.length > 0 ? "custom" : "none";
  root.dataset.spaceDark = vars["--kn-space-look-dark"] === "1" ? "1" : "0";
  for (const [key, value] of Object.entries(vars)) root.style.setProperty(key, value);
  try {
    localStorage.setItem("kn-space", JSON.stringify(clean));
    localStorage.setItem("kn-space-vars", JSON.stringify(vars));
  } catch {
    /* 隐私模式下 localStorage 不可用，只影响首帧的预判 */
  }
}
