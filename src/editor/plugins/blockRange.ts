import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import type { Transaction } from "@milkdown/kit/prose/state";
import { AddMarkStep, RemoveMarkStep } from "@milkdown/kit/prose/transform";

/**
 * 「这次改到了哪些顶层块」——装饰器插件（`#标签`、callout）共用的增量扫描边界。
 *
 * 整篇重扫在百万字文档里要遍历 9 万多个节点，而这是每一次按键都会发生的事，
 * 所以两个插件都只重扫改动到的那几个块。
 */

/**
 * 把位置收进它所在的顶层块：`depth > 0` 直接取块首/块尾；位置正好落在两块之间
 * （比如在段尾回车，改动位置在块边界上）就朝对应方向多走一个字符落进相邻块。
 */
export function blockBound(doc: ProseNode, pos: number, side: "start" | "end"): number {
  const clamped = Math.max(0, Math.min(pos, doc.content.size));
  const $pos = doc.resolve(clamped);
  if ($pos.depth > 0) return side === "start" ? $pos.before(1) : $pos.after(1);
  if (side === "start") {
    if (clamped <= 0) return 0;
    const $prev = doc.resolve(clamped - 1);
    return $prev.depth > 0 ? $prev.before(1) : 0;
  }
  if (clamped >= doc.content.size) return doc.content.size;
  const $next = doc.resolve(clamped + 1);
  return $next.depth > 0 ? $next.after(1) : doc.content.size;
}

/** 一次事务真正改到的顶层块（合并前后边界），返回按文档顺序排列的区间。 */
export function touchedBlocks(tr: Transaction): Array<{ from: number; to: number }> {
  const doc = tr.doc;
  const ranges: Array<{ from: number; to: number }> = [];
  const push = (from: number, to: number): void => {
    const start = blockBound(doc, from, "start");
    const end = Math.max(start, blockBound(doc, to, "end"));
    if (end > start) ranges.push({ from: start, to: end });
  };
  for (const step of tr.steps) {
    let mapped = false;
    step.getMap().forEach((_oldStart, _oldEnd, newStart, newEnd) => {
      mapped = true;
      push(newStart, newEnd);
    });
    // 加/去标记的步骤没有位置映射，但它决定「行内代码」，而标签在行内代码里不生效。
    if (!mapped && (step instanceof AddMarkStep || step instanceof RemoveMarkStep)) {
      push(step.from, step.to);
    }
  }
  ranges.sort((a, b) => a.from - b.from);
  const merged: Array<{ from: number; to: number }> = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range.from <= last.to) last.to = Math.max(last.to, range.to);
    else merged.push({ ...range });
  }
  return merged;
}

export interface RescanPlan {
  /** 整篇重扫：改动落在多个不连续的区间（喂文档、多段粘贴、撤销），或者根本认不出区间。 */
  full: boolean;
  /** 要重扫的顶层块区间。 */
  ranges: Array<{ from: number; to: number }>;
}

/**
 * 「这次该重扫哪里」——`touchedBlocks` 给的是逐步骤映射出来的区间，**不保证连着**。
 * 打开一篇笔记时 Milkdown 往往是分几段把内容 replace 进去的，中间那段没进任何区间；
 * 只重扫这些碎片就会漏掉夹在中间的块（五个 callout 只亮两个，就是这么来的）。
 * 所以只有「恰好一个区间」时才走增量，其余一律整篇重扫——反正多区间本来就少见。
 */
export function rescanPlan(tr: Transaction): RescanPlan {
  const ranges = touchedBlocks(tr);
  if (ranges.length === 1) return { full: false, ranges };
  return { full: true, ranges: [{ from: 0, to: tr.doc.content.size }] };
}
