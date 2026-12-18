// The values of optimize.ts: each pure expression exists once, in its simplest form, and has a range.

import { RUNTIME } from "../runtime";
import type { Known, Version } from "./optimize";

/** Ranges are unsigned. A bound from this on is not exact: the lower one stays here, and the upper one is infinite. */
const HUGE = 2 ** 52;
const WORD = 2 ** 32;
export interface Range {
  min: number;
  max: number;
}
export class Value {
  min = 0;
  max: number;
  /** Of a constant. */
  number = NaN;
  text = "";
  /** What branches have shown about it, or for a place in memory what was loaded from there. */
  known?: Known = undefined;
  /** The expressions whose first operand it is. */
  firstUser?: Value = undefined;
  nextUser?: Value = undefined;
  /** Where it was last written out. */
  line = 0;
  writtenIn?: Version = undefined;
  constructor(
    public op: string,
    public kind: string,
    public a?: Value,
    public b?: Value,
  ) {
    this.max = kind === "w" ? WORD - 1 : Infinity;
  }
  user(op: string, kind: string, b?: Value, text = "") {
    for (let v = this.firstUser; v; v = v.nextUser) if (v.b === b && v.op === op && v.text === text) return v;
    const v = new Value(op, kind, this, b);
    v.text = text;
    v.nextUser = this.firstUser;
    return (this.firstUser = v);
  }
  /** It keeps no more alive if it is computed where it is used. So a number is only boxed on the ways that need that. */
  get floats() {
    return !!this.a && (!this.b || this.b.op === "Const" || this.max === 1) && this.op !== "Div" && this.op !== "Mod";
  }
}

const COMPARISONS = new Set("Equal NotEqual Below LessThan LessEqual GreaterThan GreaterEqual".split(" "));
const KINDS = new Map(Object.entries({ Trunc: "w", ZExt32: "i", SExt32: "i", DToI: "i", IToD: "d" }));
const ARITHMETIC = new Set("Add Sub Mul Div Mod BitAnd BitOr BitXor Shl SShr ZShr Clz BitwiseCast".split(" "));
const DOUBLES = new Float64Array(1);
const BITS = new BigInt64Array(DOUBLES.buffer);

/** A bound on the magnitude of a signed integer. */
function magnitudeOf({ op, a, b, number }: Value, depth = 0): number {
  if (op === "Const") return Math.abs(number);
  if ((op === "Add" || op === "Sub") && depth < 4) return magnitudeOf(a!, depth + 1) + magnitudeOf(b!, depth + 1);
  if (op === "Mul" && b!.op === "Const" && depth < 4) return magnitudeOf(a!, depth + 1) * Math.abs(b!.number);
  return op === "ZExt32" || op === "SExt32" ? WORD : Infinity;
}
/** Its result for each outcome of the one test that it is made from, as a boxed boolean is. */
function outcomesOf(v: Value): [test: Value, no: number, yes: number] | undefined {
  if (v.max === 1 && v.op !== "Const") return [v, 0, 1];
  const step = v.op === "Add" && v.kind === "w" ? v.b!.number : v.op === "ZExt32" || v.op === "Trunc" ? 0 : NaN;
  const found = step < 16 ? outcomesOf(v.a!) : undefined;
  return found && [found[0], found[1] + step, found[2] + step];
}

export class Values {
  #constants: Record<string, Map<string, Value>> = { w: new Map(), i: new Map(), d: new Map() };
  /** Counts the conversions that have been spared. */
  spared = 0;

  constant = (kind: string, text: string) => {
    let v = this.#constants[kind].get(text);
    if (v) return v;
    this.#constants[kind].set(text, (v = new Value("Const", kind)));
    v.text = `Const ${kind} ${text}`;
    if (kind === "d") v.number = ((BITS[0] = BigInt(text)), DOUBLES[0]);
    else if (text[0] === "@") [v.min, v.max] = [RUNTIME.IMAGE, RUNTIME.HEAP - 1];
    else {
      const n = (v.number = kind === "w" ? +text >>> 0 : +text);
      if (n >= 0 && n < HUGE) v.min = v.max = n;
      else v.min = HUGE;
    }
    return v;
  };
  /** The emitter only converts integers that a double holds exactly. */
  #integerIn({ op, a, number }: Value) {
    if (op === "IToD") return a!.kind === "i" ? a : undefined;
    return Object.is(number, number | 0) ? this.constant("i", `${number}`) : undefined;
  }
  make(op: string, a: Value, b?: Value): Value {
    const compares = COMPARISONS.has(op);
    if (a.kind === "d" && op !== "BitwiseCast") {
      const x = this.#integerIn(a);
      const y = x && b && this.#integerIn(b);
      if (x && op === "DToI") return (this.spared++, x);
      // As an integer, the negation of zero has no sign.
      const negated = op === "DToI" && a.op === "Mul" && a.b!.number === -1 && this.#integerIn(a.a!);
      if (negated) return (this.spared++, this.make("Sub", this.constant("i", "0"), negated));
      if (y && op === "Mul" && y.number > 0 && magnitudeOf(x) * y.number < HUGE)
        return (this.spared++, this.make("IToD", this.make(op, x, y)));
      if (y && compares) return (this.spared++, this.make(op, x, y));
      if (y && (op === "Add" || op === "Sub") && magnitudeOf(x) + magnitudeOf(y) < HUGE)
        return (this.spared++, this.make("IToD", this.make(op, x, y)));
    } else if (op === "BitwiseCast") {
      if (a.op === op) return (this.spared++, a.a!);
    } else if (op === "Add" || op === "Sub") {
      if (a.b === b && a.op === (op === "Add" ? "Sub" : "Add")) return a.a!;
    } else if (op === "GreaterEqual") {
      // The test whether a double has fitted into an integer.
      const n =
        a.op === "BitXor" &&
        a.kind === "i" &&
        b!.max === 0 &&
        a.b!.op === "Add" &&
        a.b!.a === a.a &&
        a.b!.b === a.a &&
        a.a;
      if (n && magnitudeOf(n) < HUGE) return this.constant("w", "1");
    } else if (op === "Trunc") {
      if (a.op === "ZExt32" || a.op === "SExt32") return a.a!;
    } else if (op === "Equal" || op === "NotEqual" || op === "Below" || (op === "BitAnd" && b!.number === 1)) {
      // An integer that has only been boxed to be compared with a constant.
      const boxed = op === "Equal" && a.min === WORD && a.op === "Add" && b!.op === "Const" && this.#integerIn(a.a!.a!);
      const other = boxed && b!.min === HUGE && ((BITS[0] = BigInt(b!.text.slice(8)) - BigInt(WORD)), DOUBLES[0]);
      if (other && other === (other | 0)) return (this.spared++, this.make(op, boxed, this.constant("i", `${other}`)));
      if (a === b && compares) return this.constant("w", op === "Equal" ? "1" : "0");
      const n = b!.min;
      const outcomes = n === b!.max && (compares || a.kind === "w") && outcomesOf(a);
      if (outcomes) {
        const at = (x: number) => (op === "Below" ? +(x < n) : compares ? +((x === n) === (op === "Equal")) : x & 1);
        const [test, no, yes] = [outcomes[0], at(outcomes[1]), at(outcomes[2])];
        if (no === yes) return this.constant("w", `${no}`);
        if (yes) return test;
        [op, a, b] = ["Equal", test, this.constant("w", "0")];
      }
    }
    if (!compares && op !== "Equal" && !ARITHMETIC.has(op) && !KINDS.has(op)) throw new Error(`cannot optimize ${op}`);
    const kind = compares ? "w" : op === "BitwiseCast" ? (a.kind === "d" ? "i" : "d") : (KINDS.get(op) ?? a.kind);
    const v = a.user(op, kind, b);
    if (compares || op === "Equal") v.max = 1;
    // A boxed number.
    else if (op === "Add" && kind === "i" && a.op === "BitwiseCast" && b!.number === WORD) v.min = WORD;
    return v;
  }
}

const [NO, YES] = [0, 1].map(n => ({ min: n, max: n }));
const rangeFrom = (min: number, max: number) => ({ min: Math.min(min, HUGE), max: max < HUGE ? max : Infinity });
const limitOf = ({ kind }: Value) => (kind === "w" ? WORD : HUGE);
const less = (x: Range, y: Range, yes: Range, no: Range) => (x.max < y.min ? yes : x.min >= y.max ? no : undefined);

/** What follows for an expression from the ranges of its operands, which are integers. */
export function forward(v: Value, x: Range, y: Range): Range | undefined {
  const arePositive = Math.max(x.max, y.max) < limitOf(v.a!) / 2;
  switch (v.op) {
    case "Equal":
    case "NotEqual":
      if (x.max < y.min || y.max < x.min) return v.op === "Equal" ? NO : YES;
      return x.min === x.max && y.min === y.max ? (v.op === "Equal" ? YES : NO) : undefined;
    case "Below":
      return less(x, y, YES, NO);
    case "LessThan":
      return arePositive ? less(x, y, YES, NO) : undefined;
    case "GreaterEqual":
      return arePositive ? less(x, y, NO, YES) : undefined;
    case "GreaterThan":
      return arePositive ? less(y, x, YES, NO) : undefined;
    case "LessEqual":
      return arePositive ? less(y, x, NO, YES) : undefined;
    case "ZExt32":
    case "Trunc":
      return x.max < WORD ? x : undefined;
    case "Add":
      return x.max + y.max < limitOf(v) ? rangeFrom(x.min + y.min, x.max + y.max) : undefined;
    case "Mul":
      return x.max * y.max < limitOf(v) ? rangeFrom(x.min * y.min, x.max * y.max) : undefined;
    case "Sub":
      if (x.min >= y.max) return rangeFrom(x.min - y.max, x.max - y.min);
      return x.max < y.min && y.max < HUGE ? rangeFrom(limitOf(v) - y.max, v.max) : undefined;
    case "BitAnd":
      if (arePositive && x.min === x.max && y.min === y.max && y.min < WORD / 2)
        return rangeFrom(x.min & y.min, x.min & y.min);
      return rangeFrom(0, Math.min(x.max, y.max));
    case "ZShr":
      if (y.min !== y.max || y.min >= (v.kind === "w" ? 32 : 64)) return;
      return rangeFrom(Math.floor(x.min / 2 ** y.min), Math.floor(x.max / 2 ** y.min));
  }
}
/** What follows for the first operand from the range of the expression. */
export function backward(v: Value, { min, max }: Range, x: Range, y: Range): Range | undefined {
  switch (v.op) {
    case "Equal":
    case "NotEqual":
      if (min !== max) return;
      if (!!min === (v.op === "Equal")) return y;
      return y.min === y.max ? rangeFrom(x.min + +(x.min === y.min), x.max - +(x.max === y.min)) : undefined;
    case "Below":
      return min !== max ? undefined : min ? rangeFrom(0, y.max - 1) : rangeFrom(y.min, Infinity);
    case "ZExt32":
      return rangeFrom(min, max);
    case "Sub":
      return max + y.max < limitOf(v) ? rangeFrom(min + y.min, max + y.max) : undefined;
    case "ZShr":
      if (y.min !== y.max || y.min >= (v.kind === "w" ? 32 : 64)) return;
      return rangeFrom(min * 2 ** y.min, (max + 1) * 2 ** y.min - 1);
  }
}
