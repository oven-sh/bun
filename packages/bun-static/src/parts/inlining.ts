// What a copy of a function costs.

import type { RegInstr } from "../ssa";
import { BITWISE } from "../types";
import type { Block, Flow } from "./flow";
import { formulaNamed, hasFormula } from "./math";

const FREE = new Set("param argument mov jmp ret nonnull cast const word".split(" "));

export const isLoopHead = (b: Block) => b.preds.some(p => p.id >= b.id);

/** The built-in that a call seems to be of, if math.ts has that in line. */
function formulaCalledBy({ op, x, node, args }: RegInstr) {
  const code = op === "call" && !x.known && !x.spread && formulaNamed(node.callee);
  return code && hasFormula(code, args.length - 2) ? code : undefined;
}
const isBitwise = (i: RegInstr) => (i.op === "binary" ? BITWISE.has(i.x) : formulaCalledBy(i) === "Math.imul");
/** It only computes with bits. Boxing its operands and its result would take longer than that. */
export function isFormula({ blocks: [{ instrs }, other] }: Flow) {
  if (other) return false;
  const calls = instrs.filter(formulaCalledBy);
  /** Or the object that has one. */
  const isCallee = ({ dst }: RegInstr) => calls.some(({ args }) => args[0] === dst || args[1] === dst);
  return (
    instrs.every(i => FREE.has(i.op) || i.op === "binary" || i.op === "tonumber" || calls.includes(i) || isCallee(i)) &&
    instrs.some(isBitwise)
  );
}
/** One with several calls. A cold way through it takes longer than to call it, since that boxes the result of each. */
export const isLongFormula = (flow: Flow) =>
  isFormula(flow) && flow.blocks[0].instrs.filter(formulaCalledBy).length > 1;
/** Whether it is a formula whose result has 32 bits, as the step of a hash. */
export function givesBits(flow: Flow) {
  if (!isFormula(flow)) return false;
  const { instrs } = flow.blocks[0];
  let [result] = instrs.at(-1)!.args;
  for (const i of instrs.toReversed()) {
    if (i.dst !== result) continue;
    if (i.op !== "mov") return isBitwise(i);
    result = i.args[0];
  }
  return false;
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
