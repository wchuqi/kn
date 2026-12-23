/**
 * Mermaid 图表渲染。
 *
 * 渲染引擎（`mermaid` 本身）走动态 `import()`：它压缩后依然很大，而绝大多数笔记里
 * 一个 mermaid 代码块都没有，没必要为它付启动开销。这里只在**真的遇到第一张图**时
 * 才把模块拉进来，之后再复用同一个实例。
 *
 * 与 Crepe 的接口是 `renderPreview(language, content, applyPreview)`：
 * 返回 `null` 表示「这张不用画」（比如语言不是 mermaid，或语法没写完），
 * 返回元素/字符串表示「画成了，并且让代码块显示预览切换按钮」。
 */

type MermaidApi = {
  initialize: (config: Record<string, unknown>) => void;
  render: (id: string, code: string) => Promise<{ svg: string }>;
  parse: (code: string, options?: { suppressErrors?: boolean }) => Promise<boolean>;
};

let mermaidPromise: Promise<MermaidApi> | null = null;
/** 当前图按哪种主题画的；主题变了要重画，否则深色下会糊成一片浅色。 */
let renderedDark: boolean | null = null;
/** 每次渲染都要一个新 id，否则 mermaid 复用同名临时节点会互相打架。 */
let seq = 0;

/**
 * 主题切换时把已渲染的图标记为过期，下次重画。
 * 由 `setDark` 调用。
 */
export function invalidateMermaidTheme(): void {
  renderedDark = null;
}

async function loadMermaid(dark: boolean): Promise<MermaidApi> {
  if (!mermaidPromise) {
    mermaidPromise = import("mermaid").then((mod) => {
      const api = (mod.default ?? mod) as unknown as MermaidApi;
      // 关掉两条默认行为：
      // - startOnLoad：我们自己按需 render，不需要它扫全文档；
      // - error 渲染：语法错误时不要往页面里塞 mermaid 自带的报错小图，我们自己显示。
      api.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        fontFamily: 'var(--kn-font-ui, "Segoe UI", "Microsoft YaHei UI", sans-serif)',
        suppressErrorRendering: true,
      });
      return api;
    });
  }
  const api = await mermaidPromise;
  if (renderedDark !== dark) {
    api.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      fontFamily: 'var(--kn-font-ui, "Segoe UI", "Microsoft YaHei UI", sans-serif)',
      suppressErrorRendering: true,
      theme: dark ? "dark" : "default",
      themeVariables: dark
        ? {
            background: "#1e1e22",
            primaryColor: "#2b2b31",
            primaryTextColor: "#e8e8ea",
            primaryBorderColor: "#4a4a52",
            lineColor: "#8a8a94",
            textColor: "#e8e8ea",
          }
        : undefined,
    });
    renderedDark = dark;
  }
  return api;
}

export interface RenderMermaidOptions {
  dark: boolean;
  /** 语法还没写完（比如用户正在敲）时不要显示刺眼的报错。 */
  filename?: string;
}

/**
 * 把 mermaid 源码渲染成 SVG 元素。语法错误时返回一个带提示的元素而不是抛出去，
 * 免得错误冒到 Crepe 里、把整个代码块弄坏。
 */
export async function renderMermaid(
  code: string,
  options: RenderMermaidOptions,
): Promise<HTMLElement> {
  const box = document.createElement("div");
  box.className = "kn-mermaid";
  box.dataset.language = "mermaid";

  const source = code.trim();
  if (!source) {
    box.classList.add("is-empty");
    box.textContent = "空的 Mermaid 图";
    return box;
  }

  let api: MermaidApi;
  try {
    api = await loadMermaid(options.dark);
  } catch (error) {
    box.classList.add("is-error");
    box.textContent = `Mermaid 引擎加载失败：${error instanceof Error ? error.message : String(error)}`;
    return box;
  }

  const id = `kn-mermaid-${++seq}`;
  try {
    const { svg } = await api.render(id, source);
    box.innerHTML = svg;
    const svgEl = box.querySelector("svg");
    if (svgEl) {
      // mermaid 会写死自己的宽高和 max-width，交给我们自己的 CSS 控制，才能按栏宽自适应。
      svgEl.removeAttribute("width");
      svgEl.removeAttribute("height");
      svgEl.setAttribute("preserveAspectRatio", "xMidYMid meet");
      svgEl.style.maxWidth = "100%";
      svgEl.style.height = "auto";
      svgEl.style.display = "block";
      svgEl.style.margin = "0 auto";
    }
    return box;
  } catch (error) {
    // 常见于「刚打了个 ```mermaid 还没写内容」或语法写错。给一句人话，不要红屏。
    box.classList.add("is-error");
    const tip = document.createElement("div");
    tip.className = "kn-mermaid-error";
    const line = document.createElement("div");
    line.className = "kn-mermaid-error-line";
    line.textContent = "Mermaid 语法有问题，下面是可以改的地方：";
    tip.append(line);
    const detail = document.createElement("pre");
    detail.className = "kn-mermaid-error-detail";
    detail.textContent = summarizeMermaidError(error);
    box.append(tip, detail);
    return box;
  }
}

/**
 * 把 mermaid 的报错压成一眼能看的几行。
 *
 * mermaid 抛出来的原文会长长地列出整个文法（`Expecting '()', 'SOLID_OPEN_ARROW', …`
 * 能有二十来行），对改图的人没用。真正有用的是前两行：第几行出的错、错在哪。
 */
function summarizeMermaidError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const lines = raw.split("\n").map((line) => line.trim()).filter(Boolean);
  const kept: string[] = [];
  for (const line of lines) {
    // 到 "Expecting …" 为止：那是文法清单，不是给用户看的。
    if (/^Expecting\b/.test(line)) break;
    kept.push(line);
    if (kept.length >= 3) break;
  }
  return kept.length > 0 ? kept.join("\n") : raw.slice(0, 200);
}

/** mermaid 支持的语言别名（```mermaid / ```mmd 都算）。 */
export function isMermaidLanguage(language: string): boolean {
  const lang = language.trim().toLowerCase();
  return lang === "mermaid" || lang === "mmd";
}
