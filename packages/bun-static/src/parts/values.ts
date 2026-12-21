// The values of optimize.ts: each pure expression exists once, in its simplest form, and has a range.

import { RUNTIME } from "../runtime";
import type { Known, Version } from "./optimize";

/** Ranges are unsigned. A bound from this on is not exact: the lower one stays here, and the upper one is infinite. */
const HUGE = 2 ** 52;
const WORD = 2 ** 32;
/** What DToI makes on x64 of a double that does not fit. */
export const LEAST_INTEGER = `${-(2n ** 63n)}`;
const MAX_DEPTH = 200;
const MAX_LISTED_USERS = 32;
export interface Range {
  min: number;
  max: number;
}
export class Value {
  min = 0;
  max: number;
  /** Of an integer with its sign. They only decide whether arithmetic is exact, and hold wherever the value is computed. */
  low = -Infinity;
  high = Infinity;
  /** Of a double that is equal to this, but may be -0. */
  integer?: Value = undefined;
  /** Of a double: where a hunch about it has held, what is known of this is the same double, made from its integer. */
  alias?: Value = undefined;
  /** How many of its operands in a row are computed along with it. */
  depth: number;
  /** Of a constant. */
  number = NaN;
  text = "";
  /** What branches have shown about it, or for a place in memory what was loaded from there. */
  known?: Known = undefined;
  /** The expressions whose first operand it is. */
  firstUser?: Value = undefined;
  nextUser?: Value = undefined;
  /** Those that do not fit that list, by their second operand or their text. */
  moreUsers?: Map<Value | string, Value[]> = undefined;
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
    this.depth = Math.max(a?.floats ? a.depth + 1 : 0, b?.floats ? b.depth + 1 : 0);
    if (kind === "w") ((this.low = -WORD / 2), (this.high = WORD / 2 - 1));
  }
  user(op: string, kind: string, b?: Value, text = "") {
    let count = 0;
    for (let v = this.firstUser; v; v = v.nextUser, count++) if (v.b === b && v.op === op && v.text === text) return v;
    const more = count < MAX_LISTED_USERS ? undefined : (this.moreUsers ??= new Map()).getOrInsert(b ?? text, []);
    if (more) for (const v of more) if (v.op === op && v.text === text) return v as Value;
    const v = new Value(op, kind, this, b);
    v.text = text;
    if (more) return (more.push(v), v);
    v.nextUser = this.firstUser;
    return (this.firstUser = v);
  }
  /** It keeps no more alive if it is computed where it is used. So a number is only boxed on the ways that need that. */
  get floats() {
    if (this.integer) return true;
    return !!this.a && (!this.b || this.b.op === "Const" || this.max === 1) && this.op !== "Div" && this.op !== "Mod";
  }
}

const COMPARISONS = new Set("Equal NotEqual Below LessThan LessEqual GreaterThan GreaterEqual".split(" "));
const KINDS = new Map(
  Object.entries({
    Trunc: "w",
    ZExt32: "i",
    SExt32: "i",
    DToI: "i",
    IToD: "d",
    FloatToDouble: "d",
    DoubleToFloat: "f",
  }),
);
const ROUNDINGS = new Set(["Floor", "Ceil", "FTrunc"]);
const ARITHMETIC = new Set([
  ..."Add Sub Mul MulHigh Div Mod BitAnd BitOr BitXor Shl SShr ZShr Clz BitwiseCast Abs Sqrt FMin FMax Min Max".split(
    " ",
  ),
  ...ROUNDINGS,
]);
/** The back end has no "Min" and "Max" of integers. They become a choice by these. */
export const CHOICES: Record<string, string> = { Min: "LessThan", Max: "GreaterThan" };
const DOUBLES = new Float64Array(1);
const BITS = new BigInt64Array(DOUBLES.buffer);

/** Whether a double holds each integer from the one to the other. Rounding cannot make a bound pass that should not. */
const isExact = (low: number, high: number) => low > -(2 ** 53) && high < 2 ** 53;
/** The least and the greatest result of an operation on integers, unless it overflows. */
function boundsOf(op: string, a: Value, b = a): [low: number, high: number] | undefined {
  const width = a.kind === "w" ? 32 : 64;
  const scale = b.low === b.high ? 2 ** (b.low & (width - 1)) : 0;
  switch (op) {
    case "ZExt32":
      return a.low < 0 ? [0, WORD - 1] : [a.low, a.high];
    case "SExt32":
    case "Trunc":
      return [a.low, a.high];
    case "Add":
      return [a.low + b.low, a.high + b.high];
    case "Sub":
      return [a.low - b.high, a.high - b.low];
    case "Mul": {
      const corners = [a.low * b.low, a.low * b.high, a.high * b.low, a.high * b.high];
      return [Math.min(...corners), Math.max(...corners)];
    }
    case "Min":
      return [Math.min(a.low, b.low), Math.min(a.high, b.high)];
    case "Max":
      return [Math.max(a.low, b.low), Math.max(a.high, b.high)];
    case "Mod":
      return b.low > 0 ? [a.low < 0 ? 1 - b.high : 0, b.high - 1] : undefined;
    case "BitAnd":
      return [0, Math.min(a.low < 0 ? Infinity : a.high, b.low < 0 ? Infinity : b.high)];
    case "BitOr":
    case "BitXor":
      return a.low < 0 || b.low < 0 ? undefined : [0, a.high + b.high];
    case "Shl":
      return scale ? [a.low * scale, a.high * scale] : undefined;
    case "ZShr":
      if (a.low < 0) return scale ? [0, 2 ** width / scale - 1] : undefined;
    case "SShr": {
      if (!scale) return [Math.min(a.low, 0), Math.max(a.high, 0)];
      const most = 2 ** (width - 1) / scale;
      return [Math.max(Math.floor(a.low / scale), -most), Math.min(Math.floor(a.high / scale), most - 1)];
    }
  }
}
function bound(v: Value, low: number, high: number) {
  if (v.kind === "w" ? low >= -WORD / 2 && high < WORD / 2 : isExact(low, high)) ((v.low = low), (v.high = high));
}
/** Whether it is a number that has been boxed here. */
export const isBox = (v: Value) => v.op === "Add" && v.min === WORD;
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
      kind === "w" ? bound(v, n | 0, n | 0) : bound(v, n, n);
    }
    return v;
  };
  /** The emitter only converts integers that a double holds exactly. */
  integerIn({ op, a, number }: Value) {
    if (op === "IToD") return a!.kind === "i" ? a : undefined;
    return Number.isSafeInteger(number) && !Object.is(number, -0) ? this.constant("i", `${number}`) : undefined;
  }
  box(double: Value) {
    return this.make("Add", this.make("BitwiseCast", double), this.constant("i", `${WORD}`));
  }
  unbox(v: Value) {
    return this.make("BitwiseCast", this.make("Sub", v, this.constant("i", `${WORD}`)));
  }
  #shifted(op: string, x: Value | undefined, divisor: number) {
    const bits = 31 - Math.clz32(divisor);
    if (!x || !isExact(x.low, x.high) || bits < 1 || divisor !== 2 ** bits) return;
    const shift = (op: string, v: Value, by: number) => this.make(op, v, this.constant("w", `${by}`));
    if (op === "Floor") return this.make("IToD", shift("SShr", x, bits));
    return shift("SShr", x.low < 0 ? this.make("Add", x, shift("ZShr", shift("SShr", x, 63), 64 - bits)) : x, bits);
  }
  /** Does with integers what would be done with doubles that are such. */
  #ofIntegers(op: string, a: Value, b?: Value) {
    if (a.op === "Div" && (op === "DToI" || op === "Floor"))
      return this.#shifted(op, this.integerIn(a.a!), a.b!.number);
    const x = a.integer ?? this.integerIn(a);
    if (op === "Abs" && x && isExact(x.low, x.high))
      return this.make("IToD", this.make("Max", x, this.make("Sub", this.constant("i", "0"), x)));
    if (!x || !b) return x && (op === "DToI" ? x : ROUNDINGS.has(op) ? a : undefined);
    const y = b.integer ?? this.integerIn(b);
    if (!y || COMPARISONS.has(op)) return y && this.make(op, x, y);
    if ((op === "FMin" || op === "FMax") && !a.integer && !b.integer)
      return this.make("IToD", this.make(op.slice(1), x, y));
    if ((op !== "Add" && op !== "Sub" && op !== "Mul") || !isExact(...boundsOf(op, x, y)!)) return;
    if (Math.max(a.depth, b.depth, x.depth, y.depth) > MAX_DEPTH) return;
    const hasSign = (zero: Value, other: Value) => zero.low <= 0 && zero.high >= 0 && other.low < 0;
    const mayBeNegativeZero =
      op === "Mul"
        ? a.integer || b.integer || hasSign(x, y) || hasSign(y, x)
        : a.integer && (op === "Sub" || b.integer);
    const integer = this.make(op, x, y);
    return mayBeNegativeZero ? Object.assign(a.user(op, "d", b), { integer }) : this.make("IToD", integer);
  }
  make(op: string, a: Value, b?: Value): Value {
    const compares = COMPARISONS.has(op);
    if (a.kind === "d" && op !== "BitwiseCast") {
      const simpler = this.#ofIntegers(op, a, b);
      if (simpler) return (this.spared++, simpler);
      // As an integer, the negation of zero has no sign.
      const negated = op === "DToI" && a.op === "Mul" && a.b!.number === -1 && this.integerIn(a.a!);
      if (negated) return (this.spared++, this.make("Sub", this.constant("i", "0"), negated));
    } else if (a.kind === "f") {
      // Nothing is known of these.
    } else if (op === "BitwiseCast") {
      if (a.op === op) return (this.spared++, a.a!);
      // A constant that is a boxed number.
      if (a.kind === "i" && a.op === "Sub" && a.b!.number === WORD && a.a!.op === "Const" && a.a!.min >= WORD)
        return this.constant("d", `${BigInt.asIntN(64, BigInt(a.a!.text.slice(8)) - BigInt(WORD))}`);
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
      if (n && isExact(n.low, n.high)) return this.constant("w", "1");
    } else if (op === "Trunc") {
      if (a.op === "ZExt32" || a.op === "SExt32") return a.a!;
    } else if (op === "Equal" || op === "NotEqual" || op === "Below" || (op === "BitAnd" && b!.number === 1)) {
      if (op === "NotEqual" && isExact(a.low, a.high) && b!.text.endsWith(LEAST_INTEGER))
        return this.constant("w", "1");
      // An integer that has only been boxed to be compared with a constant.
      const boxed = op === "Equal" && isBox(a) && b!.op === "Const" && this.integerIn(a.a!.a!);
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
    if (compares || op === "Equal") bound(v, 0, (v.max = 1));
    // A boxed number.
    else if (op === "Add" && kind === "i" && a.op === "BitwiseCast" && b!.number === WORD) v.min = WORD;
    else if (a.kind === "w" || a.kind === "i") {
      const bounds = boundsOf(op, a, b);
      if (bounds) bound(v, bounds[0], bounds[1]);
      if (op === "ZExt32") v.max = WORD - 1;
    }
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
