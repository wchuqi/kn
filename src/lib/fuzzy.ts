/**
 * 命令面板的模糊打分：ArcMD `internal/fuzzy/fuzzy.go` 的字面部分（2026-12-20，PLAN §85）。
 *
 * - `fuzzyScore(query, s)`：空白分词 AND；每个词按「不区分大小写、有序子序列」匹配；
 *   多个词时还按原顺序整串再打一次分（+500 + 分 / 4，ArcMD :37-39）。
 * - `fuzzyScoreWithHint(query, title, hint)`：先整串按标题打分（命中即 +5000），
 *   不中再把每个词分到标题（+300）或提示（分 / 2）上（ArcMD :46-75）。
 * - `scoreLiteral` 的打分照抄 :101-134：命中 +1+连击×2，串首 +8，非字母数字后的词首 +5，
 *   最后 分×100 − 长度（Go 用字节长度，这里用码点数，只影响极少的平分）。
 *
 * 没搬 ArcMD `internal/fuzzy/fuzzy.go:77-95` 的拼音匹配（`internal/pinyin`，104 KB 字表）：
 * KN 没有拼音库，查询只按字面匹配——声母缩写与全拼搜不到中文标题，登记在 PLAN §85。
 */
export interface FuzzyResult {
  score: number;
  ok: boolean;
}

/** ArcMD palette.go:944-948：最近用过的命令在其命中分上加 12。 */
export const FUZZY_RECENT_BONUS = 12;

const WORD_CHAR = /[\p{L}\p{N}]/u;

/** ArcMD :77-95 scoreToken：有汉字时会再试拼音；KN 只打字面分。 */
function scoreToken(token: string, s: string): FuzzyResult {
  return scoreLiteral(token, s);
}

/** ArcMD :101-134 scoreLiteral：按顺序把 query 的码点当子序列去 s 里找。 */
function scoreLiteral(query: string, s: string): FuzzyResult {
  if (query === "") return { score: 0, ok: true };
  const q = [...query];
  let qi = 0;
  let score = 0;
  let run = 0;
  let prev = " ";
  let index = 0;
  for (const r of s.toLowerCase()) {
    if (qi >= q.length) break;
    if (r === q[qi]) {
      qi += 1;
      run += 1;
      score += 1 + run * 2;
      if (index === 0) score += 8;
      else if (!WORD_CHAR.test(prev)) score += 5;
    } else {
      run = 0;
    }
    prev = r;
    index += 1;
  }
  if (qi < q.length) return { score: 0, ok: false };
  // Go 用 len(s)（字节数）；这里用码点数，只影响极少的平分。
  return { score: score * 100 - [...s].length, ok: true };
}

/** ArcMD :14-44 Score：空白分词 AND，多词时整串顺序命中另有奖励。 */
export function fuzzyScore(query: string, s: string): FuzzyResult {
  const q = query.trim().toLowerCase();
  if (q === "") return { score: 0, ok: true };
  const fields = q.split(/\s+/);
  if (fields.length <= 1) return scoreToken(q, s);
  let total = 0;
  for (const token of fields) {
    const part = scoreToken(token, s);
    if (!part.ok) return { score: 0, ok: false };
    total += part.score;
  }
  // Reward sequential full-query matches over out-of-order token matches.
  const seq = scoreToken(q, s);
  if (seq.ok) total += 500 + Math.floor(seq.score / 4);
  return { score: total, ok: true };
}

/** ArcMD :46-75 ScoreWithHint：标题自己全命中的永远排在只靠提示拼出来的前面。 */
export function fuzzyScoreWithHint(query: string, title: string, hint: string): FuzzyResult {
  const q = query.trim().toLowerCase();
  if (q === "") return { score: 0, ok: true };
  const inTitle = fuzzyScore(q, title);
  if (inTitle.ok) return { score: inTitle.score + 5000, ok: true };
  if (hint.trim() === "") return { score: 0, ok: false };
  const fields = q.split(/\s+/);
  let total = 0;
  for (const token of fields) {
    const inTitlePart = scoreToken(token, title);
    const inHintPart = scoreToken(token, hint);
    if (!inTitlePart.ok && !inHintPart.ok) return { score: 0, ok: false };
    if (inTitlePart.ok) total += inTitlePart.score + 300;
    else total += Math.floor(inHintPart.score / 2);
  }
  return { score: total, ok: true };
}
