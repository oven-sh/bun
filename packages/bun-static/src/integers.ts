// Finds the numbers in loops that are used as integers but could not be proven to be. The function is then emitted
// twice. One copy keeps them in integer registers, and jumps to the same point in the other when one turns out not to fit.

import type { Arm, Instance } from "./infer";
import { base, type Block, type Instr } from "./ssa";
import * as T from "./types";

const MAX_INSTRUCTIONS = 2500;
const isInteger = (v: Instr) => v.type.bits === T.INT && !v.type.cls.length;
const isProven = (v: Instr) => isInteger(v) && v.type.lo >= -T.SAFE && v.type.hi <= T.SAFE;
const isElement = (i: Instr) => (i.op === "get" || i.op === "set") && i.arms.some(arm => arm.how === "element");
const isArithmetic = (v: Instr) => v.op === "binary" && ["+", "-", "*", "%", "min", "max"].includes(v.x);

/** The operands that make `v` an integer if they are. */
function ingredients(v: Instr): Instr[] {
  if (v.op === "phi") return v.args.filter((_, n) => v.block.preds[n].taken.has(v.block));
  const passes =
    v.op === "tonumber" ||
    (v.op === "pi" && /^[lg][te]$/.test(v.x.test)) ||
    (v.op === "pi" && v.type.bits === v.args[0].type.bits);
  return passes || isArithmetic(v) ? v.args : [];
}

export class Integers {
  guessed = new Set<Instr>();
  /** Guessed to fit 32 bits, which spares most of the arithmetic on them a check. */
  small = new Set<Instr>();
  /** Accesses to arrays of numbers that are guessed to hit an element. */
  hits = new Set<Instr>();
  /** The other guessed values that are still needed after a guess. */
  liveAfter = new Map<Instr, Instr[]>();

  constructor(instance: Instance, enabled: boolean) {
    const { guessed } = this;
    const instrs = [...instance.instrs()];
    if (!enabled || instrs.length > MAX_INSTRUCTIONS) return;
    const loops: Set<Block>[] = [];
    for (const head of instance.blocks) {
      const body = new Set(head.preds.filter(p => p.id >= head.id && p.taken.has(head)));
      for (const b of body) if (b !== head) for (const p of b.preds) body.add(p);
      if (body.size) loops.push(body);
    }
    const looping = new Set(loops.flatMap(body => [...body]));
    for (const body of loops.filter(body => loops.every(other => other === body || !other.isSubsetOf(body)))) {
      const inside = instrs.filter(i => body.has(i.block));
      const operands = new Set(inside.flatMap(i => (i.op === "binary" ? i.args : [])));
      const numeric = ({ how, type }: Arm) =>
        how === "element" &&
        type.cls.length &&
        type.cls[0].elements.type.bits & T.NUMBER &&
        !T.hasRef(type.cls[0].elements.type);
      const accesses = inside.filter(i => isElement(i) && i.arms.every(numeric) && i.arms.some(arm => !arm.safe));
      const loads = accesses.filter(i => i.op === "get" && operands.has(i));
      const updates = accesses.filter(
        i => i.op === "set" && loads.some(load => base(load.args[0]) === base(i.args[0])),
      );
      for (const i of [...loads, ...updates]) this.hits.add(i);
    }

    const fractional = new Set<Instr>();
    const divides = (v: Instr) =>
      v.type.bits & T.DOUBLE && (v.op === "const" || (v.op === "binary" && !isArithmetic(v)));
    for (let before = -1; before !== fractional.size;) {
      before = fractional.size;
      for (const v of instrs) if (divides(v) || ingredients(v).some(a => fractional.has(a))) fractional.add(v);
    }
    const guess = (v: Instr, by?: Instr) => {
      const entersLoop = by?.op === "phi" && (v.type.lo < T.INT32.lo || v.type.hi > 2 ** 32) && !T.constantOf(v.type);
      if (
        guessed.has(v) ||
        fractional.has(v) ||
        (isProven(v) && !entersLoop) ||
        T.hasRef(v.type) ||
        !(v.type.bits & (T.INT | T.DOUBLE))
      )
        return;
      guessed.add(v);
      for (const a of ingredients(v)) guess(a, v);
    };
    const hot = instrs.filter(i => looping.has(i.block));
    for (const i of hot) {
      if (i.op === "binary" && T.BITWISE.has(i.x)) for (const a of i.args) guess(a);
      if (i.op === "binary" && i.node?.type === "UpdateExpression") guess(i);
      if (isElement(i)) guess(i.args[1]);
    }
    for (const i of hot)
      if (/^[lg][te]$/.test(i.op) && i.args.some(a => guessed.has(a))) for (const a of i.args) guess(a);
    for (let before = -1; before !== guessed.size;) {
      before = guessed.size;
      for (const v of guessed) if (v.op === "phi" && !this.follows(v)) guessed.delete(v);
    }
    if (!this.hits.size && !hot.some(v => guessed.has(v) && isArithmetic(v) && !isInteger(v) && this.follows(v)))
      guessed.clear();
    for (const v of guessed) if (v.op === "phi" || !this.follows(v)) this.small.add(v);
    for (const v of this.small)
      if (v.op !== "binary") for (const a of ingredients(v)) if (guessed.has(a)) this.small.add(a);
    if (this.any) this.#liveness(instance);
  }
  /** No greater magnitude is possible. */
  bound(v: Instr, depth = 0): number {
    if (!this.guessed.has(v)) return Math.max(-v.type.lo, v.type.hi);
    if (this.small.has(v)) return 2 ** 31;
    if (depth > 6) return 2 ** 53;
    const [a, b = 0] = ingredients(v).map(x => this.bound(x, depth + 1));
    return Math.min(v.x === "*" ? a * b : a + b, 2 ** 53);
  }
  get any() {
    return this.guessed.size + this.hits.size > 0;
  }

  /** Whether `v` is computed from integers. Otherwise it is computed as usual and then tested. */
  follows(v: Instr) {
    const fits = (a: Instr) =>
      isInteger(a) && (v.op === "binary" || (a.type.lo >= T.INT32.lo && a.type.hi <= T.INT32.hi));
    return ingredients(v).length > 0 && ingredients(v).every(a => fits(a) || this.guessed.has(a));
  }

  #liveness(instance: Instance) {
    const blocks = instance.blocks.filter(b => b.reached).reverse();
    const liveIn = new Map(blocks.map(b => [b, new Set<Instr>()]));
    for (let changed = true; changed;) {
      changed = false;
      for (const b of blocks) {
        const out = [...b.taken].flatMap(to => [
          ...liveIn.get(to)!,
          ...to.phis.map(phi => phi.args[to.preds.indexOf(b)]),
        ]);
        const live = new Set(out.filter(v => this.guessed.has(v)));
        for (const i of b.instrs.slice(0, b.length).reverse()) {
          live.delete(i);
          if (this.guessed.has(i) || this.hits.has(i)) this.liveAfter.set(i, [...live]);
          for (const a of i.args) if (this.guessed.has(a)) live.add(a);
        }
        for (const phi of b.phis) live.delete(phi);
        changed ||= live.size !== liveIn.get(b)!.size;
        liveIn.set(b, live);
      }
    }
  }
}
