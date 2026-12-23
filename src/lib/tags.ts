/**
 * 标签名与「重命名或合并标签…」的纯函数。
 *
 * 对齐 ArcMD：internal/wiki/wiki.go 的 ValidTag / RenameTag（只改正文里的 #标签，代码与注释里的不变，
 * 与 from 同名的或形如 from/… 的子标签一起改），internal/app/tags.go:28-187。
 * 扫描规则与 src-tauri/src/index.rs 的 parse_content / scan_line / parse_segment / parse_tag /
 * prev_allows_tag 同一条：围栏代码块、行内代码、frontmatter 之外才认 #标签。
 * 本仓的标签索引还读 frontmatter 的 tags / tag，所以那几行里的同名条目也一并改名。
 */

export interface TagRenameResult {
  text: string;
  changed: boolean;
}

/** 去掉首尾空白与一个前导 `#`（ArcMD tags.go:163 的 strings.TrimPrefix(strings.TrimSpace(r.to), "#")）。 */
export function normalizeTagInput(raw: string): string {
  return raw.trim().replace(/^#/, "");
}

/** 新的标签名是否合法：只含文字、数字与 `_ - /`，至少一个文字，且不以 `-` / `/` 结尾（ArcMD wiki.ValidTag）。 */
export function validTagName(name: string): boolean {
  if (!/^[\p{L}\p{N}_/-]+$/u.test(name)) return false;
  if (!/\p{L}/u.test(name)) return false;
  if (/[/-]$/.test(name)) return false;
  return true;
}

/** from 是（小写）标签名；原样保留匹配段后面的子标签部分，返回替换后的名字，不匹配返回 null。 */
function substitute(original: string, from: string, to: string): string | null {
  const lower = original.toLowerCase();
  if (lower === from) return to;
  if (lower.startsWith(from + "/")) return to + original.slice(from.length);
  return null;
}

const TAG_CHAR = /[\p{L}\p{N}_/-]/u;
const DIGIT = /\p{N}/u;
const TAG_OPENERS = "([{「『（【《";

/** index.rs:1818 parse_tag：`#` 后面的标签体，1 个以上字母/数字/_/-//，且至少一个非数字。 */
function parseTag(seg: string, start: number): { end: number; name: string } | null {
  let end = start;
  let hasNonDigit = false;
  while (end < seg.length) {
    const ch = String.fromCodePoint(seg.codePointAt(end)!);
    if (!TAG_CHAR.test(ch)) break;
    if (!DIGIT.test(ch)) hasNonDigit = true;
    end += ch.length;
  }
  if (end === start || !hasNonDigit) return null;
  return { end, name: seg.slice(start, end) };
}

/** index.rs:1807 prev_allows_tag：`#` 前面必须是空白，或 ([{「『（【《 之一。 */
function prevAllowsTag(seg: string, index: number): boolean {
  const prev = seg[index - 1];
  if (prev === undefined) return false;
  return /\s/.test(prev) || TAG_OPENERS.includes(prev);
}

/** 扫描一个非代码片段，把认出的 #标签 按 from → to 改写（scan_segment 的改写版）。 */
function rewriteSegment(seg: string, atLineStart: boolean, from: string, to: string): TagRenameResult {
  let out = "";
  let last = 0;
  let i = 0;
  let changed = false;
  while (i < seg.length) {
    if (seg[i] !== "#") {
      i += 1;
      continue;
    }
    const prevOk = i === 0 ? atLineStart : prevAllowsTag(seg, i);
    if (prevOk) {
      const tag = parseTag(seg, i + 1);
      if (tag) {
        const next = substitute(tag.name, from, to);
        if (next !== null) {
          out += seg.slice(last, i) + "#" + next;
          last = tag.end;
          changed = true;
        }
        i = tag.end;
        continue;
      }
    }
    i += 1;
  }
  if (!changed) return { text: seg, changed: false };
  return { text: out + seg.slice(last), changed: true };
}

/** 一行正文：把行内代码摘出去，其余片段逐个改写（scan_line 的改写版）。 */
function rewriteLine(line: string, from: string, to: string): TagRenameResult {
  let out = "";
  let changed = false;
  let i = 0;
  let segStart = 0;
  let consumed = 0;
  let span: number | null = null;
  const emitSegment = (end: number) => {
    const r = rewriteSegment(line.slice(segStart, end), segStart === 0, from, to);
    out += r.text;
    if (r.changed) changed = true;
    consumed = end;
  };
  while (i < line.length) {
    if (line[i] !== "`") {
      i += 1;
      continue;
    }
    const runStart = i;
    while (i < line.length && line[i] === "`") i += 1;
    const run = i - runStart;
    if (span === null) {
      emitSegment(runStart);
      span = run;
    } else if (span === run) {
      out += line.slice(consumed, i);
      consumed = i;
      span = null;
      segStart = i;
    }
  }
  if (span === null) emitSegment(line.length);
  else out += line.slice(consumed);
  return changed ? { text: out, changed: true } : { text: line, changed: false };
}

/** index.rs:1630 fence_run / closes_fence：最多 3 个空格缩进，然后 3 个以上的 ``` 或 ~~~。 */
function fenceRun(line: string): { ch: string; len: number; rest: string } | null {
  let indent = 0;
  while (line[indent] === " ") indent += 1;
  if (indent > 3) return null;
  const ch = line[indent];
  if (ch !== "`" && ch !== "~") return null;
  let len = 0;
  while (line[indent + len] === ch) len += 1;
  if (len < 3) return null;
  return { ch, len, rest: line.slice(indent + len) };
}

function closesFence(line: string, ch: string, len: number): boolean {
  const fence = fenceRun(line);
  if (!fence || fence.ch !== ch || fence.len < len) return false;
  return fence.rest.trim() === "";
}

/** index.rs:1533 is_frontmatter_delim：不缩进，去掉行尾空白后是 `---`。 */
function isFrontmatterDelim(line: string): boolean {
  if (line.startsWith(" ") || line.startsWith("\t")) return false;
  return line.trimEnd() === "---";
}

/** 重写一个 YAML 标签条目（可能带两边空白、引号、前导 #），保留这些外壳。 */
function rewriteYamlPart(part: string, from: string, to: string): string {
  const lead = /^\s*/.exec(part)![0];
  const afterLead = part.slice(lead.length);
  const trail = /\s*$/.exec(afterLead)![0];
  let core = afterLead.slice(0, afterLead.length - trail.length);
  let quote = "";
  if (
    core.length >= 2 &&
    ((core.startsWith("\"") && core.endsWith("\"")) || (core.startsWith("'") && core.endsWith("'")))
  ) {
    quote = core[0];
    core = core.slice(1, -1);
  }
  const innerLead = /^\s*/.exec(core)![0];
  const afterInnerLead = core.slice(innerLead.length);
  const innerTrail = /\s*$/.exec(afterInnerLead)![0];
  let body = afterInnerLead.slice(0, afterInnerLead.length - innerTrail.length);
  let hash = "";
  if (body.startsWith("#")) {
    hash = "#";
    body = body.slice(1);
  }
  if (!body) return part;
  const next = substitute(body, from, to);
  if (next === null) return part;
  return lead + quote + innerLead + hash + next + innerTrail + quote + trail;
}

/** 把一行里的 `a, b` / `[a, b]` 值逐条改；返回新的行（不含行尾），没有命中返回 null。 */
function rewriteValueLine(body: string, colon: number, from: string, to: string): string | null {
  const tail = body.slice(colon + 1);
  const lead = /^\s*/.exec(tail)![0];
  const afterLead = tail.slice(lead.length);
  const trail = /\s*$/.exec(afterLead)![0];
  const core = afterLead.slice(0, afterLead.length - trail.length);
  let parts: string[];
  let open = "";
  let close = "";
  if (core.startsWith("[") && core.endsWith("]")) {
    open = "[";
    close = "]";
    parts = core.slice(1, -1).split(",");
  } else {
    parts = core.split(",");
  }
  let changed = false;
  const next = parts.map((part) => {
    const rewritten = rewriteYamlPart(part, from, to);
    if (rewritten !== part) changed = true;
    return rewritten;
  });
  if (!changed) return null;
  return body.slice(0, colon + 1) + lead + open + next.join(",") + close + trail;
}

/**
 * 重命名或合并标签：把 markdown 里的 #from（含 from/… 子标签）改成 #to。
 * from / to 可以带 #，按小写比较；to 必须通过 validTagName。返回新文本与是否改动。
 */
export function renameTags(markdown: string, fromRaw: string, toRaw: string): TagRenameResult {
  const from = normalizeTagInput(fromRaw).toLowerCase();
  const to = normalizeTagInput(toRaw).toLowerCase();
  if (!from || !validTagName(to) || from === to) return { text: markdown, changed: false };

  const lines = markdown.split("\n");
  const bodyOf = (line: string) => (line.endsWith("\r") ? line.slice(0, -1) : line);
  const setLine = (index: number, body: string) => {
    lines[index] = body + (lines[index].endsWith("\r") ? "\r" : "");
  };
  let changed = false;
  let start = 0;

  if (lines.length > 0 && isFrontmatterDelim(bodyOf(lines[0]))) {
    let closing = -1;
    for (let i = 1; i < lines.length; i++) {
      if (isFrontmatterDelim(bodyOf(lines[i]))) {
        closing = i;
        break;
      }
    }
    if (closing > 0) {
      start = closing + 1;
      let i = 1;
      while (i < closing) {
        const body = bodyOf(lines[i]);
        if (body.startsWith(" ") || body.startsWith("\t")) {
          i += 1;
          continue;
        }
        const colon = body.indexOf(":");
        if (colon < 0) {
          i += 1;
          continue;
        }
        const key = body.slice(0, colon).trim().toLowerCase();
        if (key !== "tags" && key !== "tag") {
          i += 1;
          continue;
        }
        const value = body.slice(colon + 1).trim();
        if (value) {
          const next = rewriteValueLine(body, colon, from, to);
          if (next !== null && next !== body) {
            setLine(i, next);
            changed = true;
          }
          i += 1;
          continue;
        }
        // `tags:` 后面跟的 `- item` 列表（index.rs parse_frontmatter_tags 的那一条）。
        let j = i + 1;
        while (j < closing) {
          const itemLine = bodyOf(lines[j]);
          const trimmed = itemLine.trim();
          if (!trimmed.startsWith("-")) break;
          const item = trimmed.slice(1);
          if (item !== "" && !item.startsWith(" ") && !item.startsWith("\t")) break;
          const dash = itemLine.indexOf("-");
          const head = itemLine.slice(0, dash + 1);
          const tail = itemLine.slice(dash + 1);
          const next = rewriteYamlPart(tail, from, to);
          if (next !== tail) {
            setLine(j, head + next);
            changed = true;
          }
          j += 1;
        }
        i = j;
      }
    }
  }

  let inFence = false;
  let fenceChar = "`";
  let fenceLen = 0;
  for (let i = start; i < lines.length; i++) {
    const body = bodyOf(lines[i]);
    if (inFence) {
      if (closesFence(body, fenceChar, fenceLen)) inFence = false;
      continue;
    }
    const fence = fenceRun(body);
    if (fence) {
      inFence = true;
      fenceChar = fence.ch;
      fenceLen = fence.len;
      continue;
    }
    const r = rewriteLine(body, from, to);
    if (r.changed) {
      setLine(i, r.text);
      changed = true;
    }
  }

  return { text: changed ? lines.join("\n") : markdown, changed };
}
