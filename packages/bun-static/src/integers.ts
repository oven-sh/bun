// Finds the numbers in loops that are used as integers but could not be proven to be. The function is then emitted
// twice. One copy keeps them in integer registers, and jumps to the same point in the other when one turns out not to fit.
// That copy also takes the operands of arithmetic for numbers, where they may be anything: dynamic values, or parts of JSON.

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
const callsMath = (v: Instr) => v.op === "call" && !isConversion(v) && v.node?.callee?.object?.name === "Math";
const isLength = (v: Instr) => v.op === "get" && v.args[1].x === "length";
const isNumeric = (v: Instr) => T.within(v.type, T.NUMBER);

/** See `convertObjects` in infer.ts. It leaves a number as it is. */
export const isConversion = (v: Instr) => v.op === "call" && !!v.x.converts;
/** A string that meets nothing but integers is likely to be one, as in `process.argv[2] ?? 10`. */
const isUnknown = ({ type }: Instr) => type.cls.length > 0 || !!(type.bits & T.STRING && type.bits & T.DOUBLE);

/** See `nameItems` in plan.ts. */
const isItem = (v: Instr) => v.op === "pi" && v.x.test === "item";
/** Whether it calls this function of `Math`, with so many arguments, and nothing else. */
export function isMathCall(v: Instr, name: string, count: number) {
  const { fn } = (v.arms.length === 1 && v.arms[0].target) || {};
  return fn?.name === name && fn.prelude && callsMath(v) && !v.x.spread && v.args.length === 2 + count;
}

/** The program expects something else there too, as with a default value. */
const isSingledOut = (v: Instr) =>
  isItem(v) || (v.op === "pi" && !/^[lg][te]$/.test(v.x.test) && v.type.bits !== v.args[0].type.bits);
const isSum = (v: Instr) => v.op === "phi" && v.args.some(a => a.op === "const" && a.x === 0);

/** The unknown values that the instructions seem to take for numbers. */
function findNumbers(instrs: Instr[], hot: Instr[], isOpen: boolean, outer: Set<Block>) {
  const numbers = new Set<Instr>();
  const isNumber = (v: Instr) => numbers.has(v) || isNumeric(v);
  const looksNumeric = (v: Instr) => isNumber(v) || (!isOpen && T.within(v.type, T.NUMBER | T.UNDEF));
  const sources = (v: Instr) => (v.op === "pi" || v.op === "binary" ? v.args : ingredients(v));
  const want = (v: Instr) => {
    if (numbers.has(v) || !(isOpen ? v.type.cls.length : isUnknown(v))) return;
    if (!(v.type.bits & T.NUMBER) || /^(catch|take)$/.test(v.op)) return;
    numbers.add(v);
    if (!isSingledOut(v)) sources(v).forEach(want);
  };
  for (let before = -1; before !== numbers.size;) {
    before = numbers.size;
    for (const i of hot) {
      // That is how a string is made a number.
      if (!isOpen && i.node?.type === "UnaryExpression" && i.node.operator === "+") continue;
      // It gains little there, and a failure would cost the inner loops their guesses.
      if (
        !isOpen &&
        isComparison(i) &&
        outer.has(i.block) &&
        !i.args.every(v => looksNumeric(v) || isLength(original(v)))
      )
        continue;
      if (isConversion(i) && isNumeric(i)) want(i.args[2]);
      if (!isOpen && callsMath(i)) i.args.slice(2).forEach(want);
      if (!isOpen && isElement(i) && i.args[0].type.cls.every(c => c.indexed)) want(i.args[1]);
      const computes =
        i.op === "tonumber" || (i.op === "binary" && (i.x !== "+" || i.args.some(v => looksNumeric(v) || isSum(v))));
      if (
        (i.dynamic || !isOpen) &&
        (computes || (isComparison(i) && (i.args.some(looksNumeric) || (!isOpen && i.args.every(isUnknown))))) &&
        i.args.every(v => v.type.bits & T.NUMBER)
      )
        [i, ...i.args].forEach(want);
    }
    for (const i of numbers.size ? instrs : [])
      if ((/^(pi|phi|binary)$/.test(i.op) || isConversion(i)) && sources(i).every(isNumber)) want(i);
  }
  for (let before = -1; before !== numbers.size;) {
    before = numbers.size;
    for (const v of numbers)
      if (/^ph?i$/.test(v.op) && !isSingledOut(v) && !sources(v).every(isNumber)) numbers.delete(v);
  }
  return numbers;
}

/** The operands that make `v` an integer if they are. */
export function ingredients(v: Instr): Instr[] {
  if (isConversion(v)) return [v.args[2]];
  if (isItem(v)) return [];
  if (v.op === "phi") return v.args.filter((_, n) => v.block.preds[n].taken.has(v.block));
  const passes =
    v.op === "tonumber" ||
    (v.op === "pi" && /^[lg][te]$/.test(v.x.test)) ||
    (v.op === "pi" && (v.type.bits === v.args[0].type.bits || v.type.cls.length > 0));
  return passes || isArithmetic(v) ? v.args : [];
}

export function original(v: Instr): Instr {
  return isConversion(v) ? original(v.args[2]) : /^(pi|tonumber)$/.test(v.op) ? original(v.args[0]) : v;
}
function isNotBefore(index: Instr, other: Instr): boolean {
  const v = original(index);
  return isSamePlace(v, other) || (v.op === "binary" && v.x === "+" && isNotBefore(v.args[0], other));
}
/** Whether both are read from the same variable by the same short path. Operands are shared, so each step may double the work. */
function isSamePlace(first: Instr, second: Instr, depth = 0): boolean {
  const [a, b] = [original(first), original(second)];
  if (a === b) return true;
  const isAlike = a.op === b.op && (a.op === "get" || (/^(const|gget|load|binary)$/.test(a.op) && a.x === b.x));
  return isAlike && depth < 10 && a.args.every((v, n) => isSamePlace(v, b.args[n], depth + 1));
}

/** The sums and products that nothing is done with but to index and to compare. */
function findPartsOfIndices(instrs: Instr[]) {
  const passes = (i: Instr) => i.op === "pi" || isConversion(i) || (i.op === "binary" && /^[-+*]$/.test(i.x));
  const parts = new Set(instrs.flatMap(i => (isElement(i) && passes(i.args[1]) ? i.args[1] : [])));
  for (const v of parts) for (const a of v.args) if (passes(a)) parts.add(a);
  for (let before = -1; before !== parts.size;) {
    before = parts.size;
    for (const i of instrs)
      if (!parts.has(i) && !isComparison(i)) i.args.forEach((a, n) => (n === 1 && isElement(i)) || parts.delete(a));
  }
  return parts;
}

/**
 * An operator that may meet a BigInt has become a call. Those whose operands `guess` takes for numbers are operators again,
 * until the function that this returns is called.
 */
export function withOperators(instance: Instance, guess: () => Integers): [Integers, () => void] {
  const calls = new Map<Instr, Partial<Instr>>();
  for (const i of instance.instrs()) {
    const { op, x, args, arms } = i;
    if (op !== "call" || !x.onNumbers || !args.slice(2).every(v => v.type.bits & T.NUMBER)) continue;
    calls.set(Object.assign(i, x.onNumbers, { args: args.slice(2), arms: [] }), { op, x, args, arms });
  }
  const restore = (i: Instr) => (Object.assign(i, calls.get(i)), calls.delete(i));
  for (let round = 0; ; round++) {
    const integers = guess();
    const isNumber = (v: Instr) => round < 3 && (integers.numbers.has(v) || T.within(v.type, T.NUMBER | T.UNDEF));
    const others = [...calls.keys()].filter(i => !i.args.every(isNumber));
    if (!others.length) return [integers, () => calls.keys().forEach(restore)];
    others.forEach(restore);
  }
}

export class Integers {
  guessed = new Set<Instr>();
  /** Guessed to fit 32 bits, which spares most of the arithmetic on them a check. */
  small = new Set<Instr>();
  /** Unknown values that are guessed to be numbers. Those that are not in `guessed` are kept as doubles. */
  numbers = new Set<Instr>();
  /** Only bitwise operators see these numbers, so undefined is as good as zero. */
  truncated = new Set<Instr>();
  /** Only comparisons see these, such as a limit that is optional. So undefined is as good as NaN, and null as zero. */
  compared = new Set<Instr>();
  /** Accesses to arrays of numbers that are guessed to hit an element. */
  hits = new Set<Instr>();
  /** Accesses to something unknown that lead to a number only if it is an object with that member. */
  members = new Set<Instr>();
  /** Products that are only added up to an index, for which -0 is as good as 0. */
  signless = new Set<Instr>();
  hasLoops = false;
  /** The other guessed values that are still needed after a guess. */
  liveAfter = new Map<Instr, Instr[]>();

  constructor(
    instance: Instance,
    enabled: boolean,
    guessesNumbers: boolean,
    private isOpen: boolean,
  ) {
    const { guessed } = this;
    const instrs = instance.instrs();
    if (!enabled || instrs.length > MAX_INSTRUCTIONS) return;
    const loops: Set<Block>[] = [];
    for (const head of instance.blocks) {
      const body = new Set(head.preds.filter(p => p.id >= head.id && p.taken.has(head)));
      for (const b of body) if (b !== head) for (const p of b.preds) body.add(p);
      if (body.size) loops.push(body);
    }
    this.hasLoops = loops.length > 0;
    const looping = new Set(loops.flatMap(body => [...body]));
    const outer = new Set(looping);
    for (const body of loops.filter(body => loops.every(other => other === body || !other.isSubsetOf(body)))) {
      for (const b of body) outer.delete(b);
      const inside = instrs.filter(i => body.has(i.block));
      const operands = new Set(inside.flatMap(i => (i.op === "binary" ? i.args : [])));
      const numeric = ({ how, type }: Arm) =>
        how === "element" &&
        type.cls.length &&
        type.cls[0].elements.type.bits & T.NUMBER &&
        !T.hasRef(type.cls[0].elements.type);
      const accesses = inside.filter(i => isElement(i) && i.arms.every(numeric) && i.arms.some(arm => !arm.safe));
      const loads = accesses.filter(i => i.op === "get" && operands.has(i));
      const mayAppend = (i: Instr, load: Instr) =>
        i.arms.some(arm => arm.type.cls[0].kind === "array") && !isNotBefore(load.args[1], i.args[1]);
      const updates = accesses.filter(
        i => i.op === "set" && loads.some(load => base(load.args[0]) === base(i.args[0]) && !mayAppend(i, load)),
      );
      for (const i of [...loads, ...updates]) this.hits.add(i);
    }

    const hot = instrs.filter(i => looping.has(i.block));
    // A function that does little but arithmetic is mostly called from a loop.
    const arithmetic = instrs.filter(i => i.dynamic && i.op === "binary" && i.x !== "+");
    if (!loops.length && arithmetic.length >= 3 && 12 * arithmetic.length > instrs.length) hot.push(...instrs);
    const computesIndex = (i: Instr) => isElement(i) && isArithmetic(base(i.args[1])) && i.args[1].type.bits & T.DOUBLE;
    const slow = instrs.filter(i => (isConversion(i) && isNumeric(i)) || computesIndex(i)).length;
    if (!isOpen && guessesNumbers && !loops.length && slow * 100 > instrs.length) hot.push(...instrs);
    const { numbers } = Object.assign(this, { numbers: findNumbers(instrs, guessesNumbers ? hot : [], isOpen, outer) });
    // An array of numbers may have other things under a key that is no index.
    for (const v of numbers) this.hits.delete(v);

    const uses =
      isOpen || !numbers.size ? [] : instrs.filter(i => i.op !== "pi" && !isComparison(i) && !isConversion(i));
    const used = new Set(uses.flatMap(i => i.args.map(original)));
    for (const v of isOpen ? [] : numbers)
      if (original(v).op === "get" && !isLength(original(v)) && !used.values().some(other => isSamePlace(other, v)))
        this.compared.add(v);

    const { members } = this;
    for (const v of isOpen ? [] : numbers) if (v.op === "get" && !isLength(v)) members.add(v);
    for (const v of numbers) if (isItem(v)) for (const a of v.args[0].args) if (a.op === "get") members.add(a);
    for (const v of members) if (base(v.args[0]).op === "get") members.add(base(v.args[0]));
    const lists = [...members].filter(isElement);
    for (const i of lists.length ? instrs : [])
      if ((isLength(i) || isElement(i)) && lists.some(v => isSamePlace(v.args[0], i.args[0]))) members.add(i);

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
        this.compared.has(v) ||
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
      if (
        numbers.has(v) &&
        (v.op === "get"
          ? v.args[1].x === "length"
          : (v.op === "pi" || isConversion(v)) && guessed.has(v.args[2] ?? v.args[0]))
      )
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
    // A sieve starts to count at a square that is beyond its limit for most primes.
    const isSquare = (v: Instr) => v.op === "binary" && v.x === "*" && base(v.args[0]) === base(v.args[1]);
    for (const v of guessed)
      if (!this.#isDynamic(v) && (v.op === "phi" ? !v.args.some(isSquare) : !(this.follows(v) || isUnsigned(v))))
        this.small.add(v);
    for (const v of guessed.size ? findPartsOfIndices(instrs) : [])
      if (v.x === "*" && guessed.has(v) && this.follows(v) && !this.#isDynamic(v)) {
        this.signless.add(v);
        if (this.bound(v) >= T.SAFE) this.small.add(v);
      }
    const exact = new Set(numbers.size ? instrs.flatMap(i => (isBitwise(i) ? [] : i.args)) : []);
    for (const v of numbers) if (v.op === "get" && !exact.has(v)) this.truncated.add(v);
    for (const v of this.small)
      if (v.op !== "binary")
        for (const a of ingredients(v)) if (guessed.has(a) && !this.#isDynamic(a)) this.small.add(a);
    for (const v of instrs)
      if (
        (/^(pi|tonumber)$/.test(v.op) || isConversion(v)) &&
        guessed.has(v) &&
        !this.#isDynamic(v) &&
        this.small.has(v.args[2] ?? v.args[0])
      )
        this.small.add(v);
    if (this.any) this.#liveness(instance);
  }
  /** Nothing tells an index from a word of 32 bits without a sign among these, so none is guessed to be small. */
  #isDynamic(v: Instr) {
    return this.isOpen && this.numbers.has(v);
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
  /** Whether a comparison with something small has shown that a step keeps a small value so. */
  hasRoomFor(v: Instr, step: number): boolean {
    if (v.op === "tonumber" || isConversion(v)) return this.hasRoomFor(ingredients(v)[0], step);
    if (v.op !== "pi" || !this.guessed.has(v.args[0])) return false;
    const { test, holds, other } = v.x;
    const limits = step === 1 ? test === (holds ? "lt" : "ge") : step === -1 && test === (holds ? "gt" : "le");
    const isSmall = () =>
      this.small.has(other) || (isInteger(other) && this.bound(other) <= T.INT32.hi && !this.guessed.has(other));
    return (limits && isSmall()) || this.hasRoomFor(v.args[0], step);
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
        (this.#isDynamic(v) && isProven(a)) ||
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
