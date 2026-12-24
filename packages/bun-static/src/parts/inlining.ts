// What a copy of a function costs.

import type { RegInstr } from "../ssa";
import { BITWISE } from "../types";
import type { Block, Flow } from "./flow";

const FREE = new Set("param argument mov jmp ret nonnull cast const word".split(" "));

const MAX_WITH_COMPARISON = 6;

export const isLoopHead = (b: Block) => b.preds.some(p => p.id >= b.id);

/** It only computes with bits. Boxing its operands and its result would take longer than that. */
export function isFormula({ blocks }: Flow) {
  const instrs = blocks.flatMap(b => b.instrs).filter(i => !FREE.has(i.op));
  // Such as the carry of a sum.
  const mayCompare = instrs.length <= MAX_WITH_COMPARISON && !blocks.some(isLoopHead);
  return (
    (mayCompare || blocks.length === 1) &&
    instrs.every(i => i.op === "binary" || i.op === "tonumber" || (mayCompare && /^([lg][te]|br)$/.test(i.op))) &&
    instrs.some(i => i.op === "binary" && BITWISE.has(i.x))
  );
}

export interface Cost {
  /** In instructions: all that a copy has, and those of an average call, without repetitions. */
  size: number;
  runs: number;
}
/** "ofCall" is for callees that will be inlined in turn. */
export function costOf(
  { blocks }: Flow,
  totals: ArrayLike<number> | undefined,
  ofCall: (i: RegInstr) => Cost | undefined,
) {
  const cost: Cost = { size: 0, runs: 0 };
  for (const b of blocks) {
    const share = totals?.[0] ? Math.min(1, totals[b.id] / totals[0]) : 1;
    for (const i of b.instrs) {
      const inner = i.op === "call" && share ? ofCall(i) : undefined;
      const own = FREE.has(i.op) ? 0 : /^(br|not|is|load|field|inner)$/.test(i.op) ? 0.5 : 1;
      cost.size += inner?.size ?? own;
      cost.runs += share * (inner?.runs ?? own);
    }
  }
  return cost;
}
