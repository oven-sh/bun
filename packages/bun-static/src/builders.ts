// Proves that `s += x` may write to the string itself, in an inferred program. See "Appends" in DESIGN.md.
//
// The results of appends and the phis that they reach form a web. Its variable has the one string that nothing outside of the web has seen.

import type { Instance } from "./infer";
import { base, type Block, type Instr } from "./ssa";
import { constantOf, STRING, within } from "./types";

const LOOKS = new Set(["phi", "pi", "keep", "nonnull", "is", "typeof", "not", "br", "seq"]);
const onlyLooks = (i: Instr) =>
  LOOKS.has(i.op) ||
  (i.op === "get" && within(i.args[0].type, STRING) && constantOf(i.args[1].type)?.value === "length");
/** Of the blocks times the values that are followed through them. */
const MAX_STEPS = 1 << 18;

export class Builders {
  /** The web of each append after which no older value of that web is used. */
  appends = new Map<Instr, number>();
  /** The webs whose string an instruction may keep. */
  shares = new Map<Instr, Set<number>>();

  constructor(instance: Instance) {
    const instrs = instance.instrs();
    const isAppend = (i: Instr) =>
      i.op === "concat" && !i.dynamic && i.args.length > 1 && /^(phi|concat)$/.test(base(i.args[0]).op);
    const parents = new Map(instrs.filter(isAppend).map(i => [i, i]));
    if (!parents.size) return;
    const uses = new Map<Instr, [user: Instr, operand: number][]>();
    for (const i of instrs) i.args.forEach((v, n) => uses.getOrInsert(base(v), []).push([i, n]));
    const webOf = (v: Instr) => {
      while (parents.get(v) !== v) parents.set(v, (v = parents.get(parents.get(v)!)!));
      return v;
    };
    for (const v of parents.keys())
      for (const [i, n] of uses.get(v) ?? [])
        if (i.op === "phi" || (!n && isAppend(i))) (parents.getOrInsert(i, i), parents.set(webOf(i), webOf(v)));

    const order = new Map(instrs.map((i, n) => [i, i.op === "phi" ? -1 : n]));
    let steps = MAX_STEPS;
    for (const [{ id }, values] of Map.groupBy(parents.keys(), webOf)) {
      const appends = new Set(values.filter(isAppend));
      if (!appends.values().some(i => parents.has(base(i.args[0])))) continue;
      const byBlock = Map.groupBy(appends, i => i.block);
      for (const v of values) {
        // Up to where it is needed in each block.
        const needed = new Map<Block, number>();
        const need = (b: Block, at: number) => needed.set(b, Math.max(at, needed.get(b) ?? -1));
        for (const [i, n] of uses.get(v) ?? [])
          if (i.op === "phi") need(i.block.preds[n], Infinity);
          else if (i.op !== "pi") need(i.block, order.get(i)!);
        for (const b of needed.keys()) if (b !== v.block) for (const p of b.preds) if (p.reached) need(p, Infinity);
        for (const [b, at] of needed)
          for (const i of byBlock.get(b) ?? [])
            if ((steps--, order.get(i)! < at) && (b !== v.block || order.get(i)! > order.get(v)!)) appends.delete(i);
        if ((steps -= needed.size) < 0) return;
      }
      for (const i of appends) this.appends.set(i, id);
      for (const [i, n] of appends.size ? values.flatMap(v => uses.get(v) ?? []) : [])
        if (!onlyLooks(i) && (n || !appends.has(i))) this.shares.getOrInsert(i, new Set()).add(id);
    }
  }
}
