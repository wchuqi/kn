/**
 * 触发式输入的识别：`[[` 链接补全、`:` 表情、`@` 日期。
 *
 * 纯函数，只有正则——不做匹配、不碰 DOM，方便用 `scripts/trigger-check.mjs` 单独自检。
 * 三条规则都要求触发符紧贴光标（中间不能有空格），并且要求触发符前面不是字母或数字：
 * 这样 `12:30`、`https://x`、`a@b.com` 这些正常写法不会弹浮层。
 * 全角冒号 `：` 故意不触发——中文写作里它是普通标点，「注意：」不该弹表情。
 */

export type SuggestKind = "note" | "emoji" | "date";

export interface TriggerHit {
  kind: SuggestKind;
  /** 触发符后面已经输入的部分。 */
  query: string;
  /** 要替换掉的文档范围起点（含触发符）。 */
  from: number;
  /** 要替换掉的文档范围终点（光标处）。 */
  to: number;
}

/** `[[查询`：`[[` 必须紧贴查询。 */
const NOTE_RE = /\[\[([^[\]\n|]*)$/;
/** `:查询`：前一个字符不能是字母数字，查询只允许短码字符。 */
const EMOJI_RE = /(?:^|[^A-Za-z0-9]):([a-z0-9_+-]*)$/;
/** `@查询`：同上，查询里不许出现空白和 `@`。 */
const DATE_RE = /(?:^|[^A-Za-z0-9])@([^\s@]{0,16})$/;
/** 输完一个完整短码（`:smile:`）后再敲冒号，不该又弹一次。 */
const CLOSED_SHORTCODE_RE = /:[a-z0-9_+-]+$/;
export const EMOJI_QUERY_MAX = 32;

/**
 * 看光标前的文字（`before` 是不含光标的文本、`pos` 是它在文档里的位置）判断要不要弹浮层。
 * 依次试 `[[`、`:`、`@`，命中即返回。
 */
export function detectTrigger(before: string, pos: number): TriggerHit | null {
  const note = NOTE_RE.exec(before);
  if (note) {
    return { kind: "note", query: note[1], from: pos - note[1].length - 2, to: pos };
  }
  const emoji = EMOJI_RE.exec(before);
  if (emoji && emoji[1].length <= EMOJI_QUERY_MAX) {
    const head = before.slice(0, before.length - emoji[1].length - 1);
    if (!CLOSED_SHORTCODE_RE.test(head)) {
      return { kind: "emoji", query: emoji[1], from: pos - emoji[1].length - 1, to: pos };
    }
  }
  const date = DATE_RE.exec(before);
  if (date) {
    return { kind: "date", query: date[1], from: pos - date[1].length - 1, to: pos };
  }
  return null;
}

/** 没有匹配项且浮层还该留着时显示的提示（只有笔记补全用得上）。 */
export function emptyHint(kind: SuggestKind, query: string): string {
  if (kind === "note") return `没有匹配的笔记，回车创建「${query.trim()}」`;
  if (kind === "emoji") return "没有匹配的表情，换个短码或中文名";
  return "没有匹配的日期，试试 12-25、1月2日、2026-01-02";
}
