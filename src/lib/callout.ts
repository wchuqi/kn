/**
 * Callout（`> [!NOTE]` 这类提示块）的解析。
 *
 * 语法与 GitHub / ArcMD 一致，是**降级友好**的写法：源码里就是普通的引用块加一行
 * 表记，任何 Markdown 阅读器都能原样显示，KN 只是把它渲染成一张带色卡片。
 * 因此这里只做「认出表记」这一件事，不改文档、不改序列化——编辑器的 callout
 * 插件（`src/editor/plugins/callout.ts`）是纯装饰器，Markdown 往返一个字节都不动。
 */

export type CalloutType = "note" | "tip" | "important" | "warning" | "caution";

export interface CalloutInfo {
  type: CalloutType;
  /** 卡片开头那行小标题（中文）。 */
  label: string;
  /** 表记覆盖的文本长度（含前面的空白），装饰器按它定位徽标。 */
  markerLength: number;
}

/** 中文标题按 GitHub 的五个语义来；颜色在 CSS 里按 type 分。 */
export const CALLOUT_LABELS: Record<CalloutType, string> = {
  note: "说明",
  tip: "提示",
  important: "重要",
  warning: "警告",
  caution: "注意",
};

const CALLOUT_RE = /^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i;

/**
 * 引用块第一段的文字是不是 callout 表记。是就返回类型与标题，
 * 不是（普通引用、或表记后面还跟着别的字符）返回 null。
 */
export function parseCallout(text: string): CalloutInfo | null {
  const match = CALLOUT_RE.exec(text);
  if (!match) return null;
  const type = match[1].toLowerCase() as CalloutType;
  return { type, label: CALLOUT_LABELS[type], markerLength: match[0].length };
}
