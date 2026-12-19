// The loops in which one turn may allocate much. Little of that tends to be alive when the next one starts,
// so the collector is told. Nothing but speed and memory depends on this. See "Turns" in DESIGN.md.

import type { Instance } from "./infer";
import { hasDirective } from "./lower";
import { created, type Plan, targets } from "./plan";
import type { Block, Instr } from "./ssa";

/** Of an allocation in two loops, or in a recursion. */
const HEAVY = 3;

export class Turns {
  /** The first block of each such loop, with all of them. */
  loops = new Map<Block, Set<Block>>();
  /** Where each of them is known to take another turn, with its first block. */
  starts = new Map<Block, Block>();
  /** 0 if it does not allocate, or else one more than the number of loops around an allocation. */
  #weights = new Map<Instance, number>();

  constructor(plan: Plan) {
    if (plan.options.without.includes("turns")) return;
    const weightOf = (i: Instr) =>
      plan.recursions.has(i) || i.dynamic === "runs"
        ? HEAVY - +(i.op !== "call")
        : targets(i).reduce(
            (most, f) => (hasDirective(f.fn, "use rare") ? most : Math.max(most, this.#weights.get(f) ?? 0)),
            +(created(i).some(c => plan.onHeap(c)) || (/^(concat|native|binary)$/.test(i.op) && plan.isTraced(i.type))),
          );
    for (const f of plan.instances) {
      const blocks = f.blocks.filter(b => b.reached);
      // A block that ends early throws.
      const weights = new Map(
        blocks.map(b => [
          b,
          b.length < b.instrs.length ? 0 : b.instrs.reduce((most, i) => Math.max(most, weightOf(i)), 0),
        ]),
      );
      for (const head of blocks.toReversed()) {
        const body = new Set(head.preds.filter(b => b.reached && b.id >= head.id));
        for (const b of body) if (b !== head) for (const p of b.preds) if (p.reached && p.id >= head.id) body.add(p);
        const weight = body.values().reduce((most, b) => Math.max(most, weights.get(b)!), 0);
        if (weight) weights.set(head, weight + 1);
        if (weight < HEAVY) continue;
        const inside = head.succs.filter(b => body.has(b));
        const isTested = head.succs.length > 1 && inside.length === 1 && inside[0].preds.length === 1;
        (this.loops.set(head, body), this.starts.set(isTested ? inside[0] : head, head));
      }
      this.#weights.set(
        f,
        weights.values().reduce((a, b) => Math.max(a, b), 0),
      );
    }
  }
  isHeavy(f: Instance) {
    return this.#weights.get(f)! >= HEAVY;
  }
}
