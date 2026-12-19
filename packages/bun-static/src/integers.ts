// Finds the numbers in loops that are used as integers but could not be proven to be. The function is then emitted
// twice. One copy keeps them in integer registers, and jumps to the same point in the other when one turns out not to fit.
// In an open program, that copy also takes the operands of arithmetic for numbers.

import type { Arm, Instance } from "./infer";
import { base, type Block, type Instr } from "./ssa";
import * as T from "./types";

const MAX_INSTRUCTIONS = 2500;
const isInteger = (v: Instr) => v.type.bits === T.INT && !v.type.cls.length;
const isProven = (v: Instr) => isInteger(v) && v.type.lo >= -T.SAFE && v.type.hi <= T.SAFE;
const isUnsigned = (v: Instr) =>
  T.within(v.type, T.INT | T.UNDEF) && v.type.lo >= 0 && v.type.hi >= 2 ** 31 && v.type.hi < 2 ** 32;
const isElement = (i: Instr) => (i.op === "get" || i.op === "set") && i.arms.some(arm => arm.how === "element");
const isArithmetic = (v: Instr) => v.op === "binary" && ["+", "-", "*", "%", "min", "max"].includes(v.x);

const isBitwise = (v: Instr) => v.op === "binary" && T.BITWISE.has(v.x);
const isComparison = (v: Instr) => /^[lg][te]$/.test(v.op);
const isNumeric = (v: Instr) => T.within(v.type, T.NUMBER);

/** The program expects something else there too, as with a default value. */
const isSingledOut = (v: Instr) => v.op === "pi" && !/^[lg][te]$/.test(v.x.test) && v.type.bits !== v.args[0].type.bits;
const isSum = (v: Instr) => v.op === "phi" && v.args.some(a => a.op === "const" && a.x === 0);

/** The dynamic values that the instructions seem to take for numbers. */
function findNumbers(instrs: Instr[], hot: Instr[]) {
  const numbers = new Set<Instr>();
  const isNumber = (v: Instr) => numbers.has(v) || isNumeric(v);
  const sources = (v: Instr) => (v.op === "pi" || v.op === "binary" ? v.args : ingredients(v));
  const want = (v: Instr) => {
    if (numbers.has(v) || !v.type.cls.length || !(v.type.bits & T.NUMBER) || /^(catch|take)$/.test(v.op)) return;
    numbers.add(v);
    if (!isSingledOut(v)) sources(v).forEach(want);
  };
  for (let before = -1; before !== numbers.size;) {
    before = numbers.size;
    for (const i of hot) {
      const computes =
        i.op === "tonumber" || (i.op === "binary" && (i.x !== "+" || i.args.some(v => isNumber(v) || isSum(v))));
      if (
        i.dynamic &&
        (computes || (isComparison(i) && i.args.some(isNumber))) &&
        i.args.every(v => v.type.bits & T.NUMBER)
      )
        [i, ...i.args].forEach(want);
    }
    for (const i of numbers.size ? instrs : [])
      if (/^(pi|phi|binary)$/.test(i.op) && sources(i).every(isNumber)) want(i);
  }
  for (let before = -1; before !== numbers.size;) {
    before = numbers.size;
    for (const v of numbers)
      if (/^ph?i$/.test(v.op) && !isSingledOut(v) && !sources(v).every(isNumber)) numbers.delete(v);
  }
  return numbers;
}

/** The operands that make `v` an integer if they are. */
function ingredients(v: Instr): Instr[] {
  if (v.op === "phi") return v.args.filter((_, n) => v.block.preds[n].taken.has(v.block));
  const passes =
    v.op === "tonumber" ||
    (v.op === "pi" && /^[lg][te]$/.test(v.x.test)) ||
    (v.op === "pi" && (v.type.bits === v.args[0].type.bits || v.type.cls.length > 0));
  return passes || isArithmetic(v) ? v.args : [];
}

export class Integers {
  guessed = new Set<Instr>();
  /** Guessed to fit 32 bits, which spares most of the arithmetic on them a check. */
  small = new Set<Instr>();
  /** Dynamic values that are guessed to be numbers. Those that are not in `guessed` are kept as doubles. */
  numbers = new Set<Instr>();
  /** Only bitwise operators see these numbers, so undefined is as good as zero. */
  truncated = new Set<Instr>();
  /** Accesses to arrays of numbers that are guessed to hit an element. */
  hits = new Set<Instr>();
  /** The other guessed values that are still needed after a guess. */
  liveAfter = new Map<Instr, Instr[]>();

  constructor(instance: Instance, enabled: boolean, guessesNumbers: boolean) {
    const { guessed } = this;
    const instrs = instance.instrs();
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

    const hot = instrs.filter(i => looping.has(i.block));
    // A function that does little but arithmetic is mostly called from a loop.
    const arithmetic = instrs.filter(i => i.dynamic && i.op === "binary" && i.x !== "+");
    if (!loops.length && arithmetic.length >= 3 && 12 * arithmetic.length > instrs.length) hot.push(...instrs);
    const { numbers } = Object.assign(this, { numbers: findNumbers(instrs, guessesNumbers ? hot : []) });

    const fractional = new Set<Instr>();
    const divides = (v: Instr) =>
      v.type.bits & T.DOUBLE &&
      (v.op === "const" ||
        (v.op === "call" && v.node?.callee?.property?.name === "random") ||
        (v.op === "binary" && !isArithmetic(v) && !isBitwise(v)));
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
        (T.hasRef(v.type) && !numbers.has(v)) ||
        !(v.type.bits & (T.INT | T.DOUBLE))
      )
        return;
      guessed.add(v);
      for (const a of ingredients(v)) guess(a, v);
    };
    for (const i of hot) {
      if (isBitwise(i) && numbers.has(i)) guess(i);
      if (i.op === "binary" && T.BITWISE.has(i.x))
        for (const a of i.args) if (!numbers.has(a) || ingredients(a).length) guess(a);
      if (i.op === "binary" && i.node?.type === "UpdateExpression") guess(i);
      if (isElement(i) || (i.dynamic && (i.op === "get" || i.op === "set"))) guess(i.args[1]);
    }
    for (const i of hot) if (isComparison(i) && i.args.some(a => guessed.has(a))) for (const a of i.args) guess(a);
    for (const v of instrs)
      if (numbers.has(v) && (v.op === "get" ? v.args[1].x === "length" : v.op === "pi" && guessed.has(v.args[0])))
        guess(v);
    for (let before = -1; before !== guessed.size;) {
      before = guessed.size;
      for (const v of guessed) if (v.op === "phi" && !this.follows(v)) guessed.delete(v);
    }
    if (
      !this.hits.size &&
      !numbers.size &&
      !hot.some(v => guessed.has(v) && isArithmetic(v) && !isInteger(v) && this.follows(v))
    )
      guessed.clear();
    for (const v of guessed)
      if (!numbers.has(v) && (v.op === "phi" || !(this.follows(v) || isUnsigned(v)))) this.small.add(v);
    const exact = new Set(numbers.size ? instrs.flatMap(i => (isBitwise(i) ? [] : i.args)) : []);
    for (const v of numbers) if (v.op === "get" && !exact.has(v)) this.truncated.add(v);
    for (const v of this.small)
      if (v.op !== "binary") for (const a of ingredients(v)) if (guessed.has(a) && !numbers.has(a)) this.small.add(a);
    for (const v of instrs)
      if (/^(pi|tonumber)$/.test(v.op) && guessed.has(v) && !numbers.has(v) && this.small.has(v.args[0]))
        this.small.add(v);
    if (this.any) this.#liveness(instance);
  }
  /** No greater magnitude is possible. */
  bound(v: Instr, depth = 0): number {
    if (!this.guessed.has(v)) return Math.max(-v.type.lo, v.type.hi);
    const known = v.type.bits & T.DOUBLE || T.hasRef(v.type) ? Infinity : Math.max(-v.type.lo, v.type.hi);
    if (this.small.has(v)) return Math.min(known, 2 ** 31);
    if (depth > 6 || v.op === "phi") return 2 ** 53;
    if (!this.follows(v)) return 2 ** 32;
    const [a, b = 0] = ingredients(v).map(x => this.bound(x, depth + 1));
    return Math.min(v.x === "*" ? a * b : a + b, 2 ** 53);
  }
  get any() {
    return this.guessed.size + this.hits.size + this.numbers.size > 0;
  }
  /** Whether it has a variable of its own in the copy that guesses. */
  has(v: Instr) {
    return this.guessed.has(v) || this.numbers.has(v);
  }

  /** Whether `v` is computed from integers. Otherwise it is computed as usual and then tested. */
  follows(v: Instr) {
    const fits = (a: Instr) =>
      isInteger(a) &&
      (v.op === "binary" ||
        (this.numbers.has(v) && isProven(a)) ||
        (a.type.lo >= T.INT32.lo && a.type.hi <= T.INT32.hi));
    return ingredients(v).length > 0 && ingredients(v).every(a => fits(a) || this.guessed.has(a));
  }

  #liveness(instance: Instance) {
    const blocks = instance.blocks.filter(b => b.reached).reverse();
    const liveIn = new Map(blocks.map(b => [b, new Set<Instr>()]));
    for (let changed = true; changed;) {
      changed = false;
      for (const b of blocks) {
        const out = b.taken
          .list()
          .flatMap(to => [...liveIn.get(to)!, ...to.phis.map(phi => phi.args[to.preds.indexOf(b)])]);
        const live = new Set(out.filter(v => this.has(v)));
        for (const i of b.instrs.slice(0, b.length).reverse()) {
          live.delete(i);
          if (this.has(i) || this.hits.has(i)) this.liveAfter.set(i, [...live]);
          for (const a of i.args) if (this.has(a)) live.add(a);
        }
        for (const phi of b.phis) live.delete(phi);
        changed ||= live.size !== liveIn.get(b)!.size;
        liveIn.set(b, live);
      }
    }
  }
}
