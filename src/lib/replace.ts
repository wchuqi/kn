/**
 * 大小写不敏感的全量替换（ArcMD internal/app/replace.go:77-105 的 replaceFold）。
 *
 * 查找词逐码点转小写，在正文里从左到右不重叠地找：命中就写替换文字、计数 +1，
 * 否则原样抄一个码点。替换文字按原样写入（不做任何展开）；计数为 0 时原文返回。
 */
export function replaceFold(
  text: string,
  find: string,
  replacement: string,
): { text: string; count: number } {
  if (find === "") return { text, count: 0 };
  const runes = Array.from(text);
  const needle = Array.from(find).map((ch) => ch.toLowerCase());
  if (needle.length === 0) return { text, count: 0 };
  const out: string[] = [];
  let count = 0;
  let i = 0;
  while (i < runes.length) {
    let hit = i + needle.length <= runes.length;
    if (hit) {
      for (let j = 0; j < needle.length; j += 1) {
        if (runes[i + j].toLowerCase() !== needle[j]) {
          hit = false;
          break;
        }
      }
    }
    if (hit) {
      out.push(replacement);
      count += 1;
      i += needle.length;
    } else {
      out.push(runes[i]);
      i += 1;
    }
  }
  return count === 0 ? { text, count: 0 } : { text: out.join(""), count };
}

/** 只数命中处数（找法与 replaceFold 相同：大小写不敏感、从左到右不重叠）。 */
export function countFold(text: string, find: string): number {
  return replaceFold(text, find, "").count;
}
