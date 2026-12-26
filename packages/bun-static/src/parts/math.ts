// The built-ins that only compute with numbers, in line. The caller tests that the callee is the built-in, and has a call for what these give up.

import { FUNCTIONS, SHORTCUTS } from "../runtime";
import type { Line, Need, Value, Writer } from "./emit";
import { BOOL, INT, NUMBER, within } from "./flow";

/** It gets doubles. */
type Formula = (w: Writer, ...args: Line[]) => Value;
const double = (line: Line): Value => ({ type: NUMBER, rep: "D", line });
const boolean = (line: Line): Value => ({ type: BOOL, rep: "B", line });
const steps =
  (...names: string[]): Formula =>
  (w, x) =>
    double(names.reduce((line, name) => w.op(name, line), x));
const calling =
  (name: string): Formula =>
  (w, ...args) =>
    double(w.compute(name, ...args));
const oneIf = (w: Writer, test: Line) => w.op("IToD", w.op("ZExt32", test));
const isNoNumber: Formula = (w, x) => boolean(w.not(w.op("Equal", x, x)));
const isBelow = (w: Writer, x: Line, limit: number) => w.op("LessThan", w.op("Abs", x), w.double(limit));
const isFinite: Formula = (w, x) => boolean(isBelow(w, x, Infinity));
const isWhole =
  (limit: number): Formula =>
  (w, x) =>
    boolean(w.and(w.op("Equal", w.op("FTrunc", x), x), () => isBelow(w, x, limit)));

const OF_ONE: Record<string, Formula> = {
  "Math.floor": steps("Floor"),
  "Math.ceil": steps("Ceil"),
  "Math.trunc": steps("FTrunc"),
  "Math.abs": steps("Abs"),
  "Math.sqrt": steps("Sqrt"),
  "Math.fround": steps("DoubleToFloat", "FloatToDouble"),
  "Math.round"(w, x) {
    const above = w.op("Ceil", x);
    return double(w.op("Sub", above, oneIf(w, w.op("GreaterThan", w.op("Sub", above, w.double(0.5)), x))));
  },
  // That takes even the least number past 1, and leaves a zero and NaN as they are.
  "Math.sign"(w, x) {
    const large = w.op("Mul", w.op("Mul", x, w.double(1e200)), w.double(1e200));
    return double(w.op("FMin", w.op("FMax", large, w.double(-1)), w.double(1)));
  },
  "isNaN": isNoNumber,
  "Number.isNaN": isNoNumber,
  "isFinite": isFinite,
  "Number.isFinite": isFinite,
  "Number.isInteger": isWhole(Infinity),
  "Number.isSafeInteger": isWhole(2 ** 53),
};
// The prelude always has those with a shortcut, and would start again for the others.
for (const name of Object.getOwnPropertyNames(Math))
  if (SHORTCUTS.has(`Math.${name}`) && FUNCTIONS.has(`math_${name}`) && Math[name as "sin"].length === 1)
    OF_ONE[`Math.${name}`] = calling(`math_${name}`);
const OF_TWO: Record<string, Formula> = {
  "Math.atan2": calling("math_atan2"),
  "Math.hypot": calling("math_hypot"),
};
const OF_MANY: Record<string, string> = { "Math.min": "FMin", "Math.max": "FMax" };
/** With how many arguments each takes. */
const OF_BITS: Record<string, [string, number]> = { "Math.imul": ["Mul", 2], "Math.clz32": ["Clz", 1] };
const FORMULAS = new Set(["Math.pow", ...[OF_ONE, OF_TWO, OF_MANY, OF_BITS].flatMap(Object.keys)]);
const MAX_ARGUMENTS = 8;
const MAX_EXPONENT = 16;

/** The built-in that a callee seems to be, by its name. */
export function formulaNamed({ name, object, property }: any = {}): string | undefined {
  const last: string | undefined = name ?? property?.name;
  if (!last) return;
  // As in `const { floor } = Math` and `var nativeMax = Math.max`.
  const alias = () => `Math.${last.replace(/^(native|math|\$)_?/i, "").toLowerCase()}`;
  return (name ? [name, `Number.${name}`, alias()] : [`${object?.name}.${last}`]).find(code => FORMULAS.has(code));
}

/** As `f64_pow` of the runtime. */
export function power(w: Writer, base: Value, exponent: Value) {
  const n = exponent.constant;
  if (!Number.isInteger(n) || n < 2 || n > MAX_EXPONENT)
    return w.compute("f64_pow", w.as(base, "D"), w.as(exponent, "D"));
  let result = 0;
  for (let [x, rest] = [w.as(base, "D"), n]; ; x = w.op("Mul", x, x)) {
    if (rest & 1) result = result ? w.op("Mul", result, x) : x;
    if (!(rest >>= 1)) return result;
  }
}

/** Of a natural number below 2^31, or 2^62 if it is long. The back end would divide even by a constant. */
export function remainder(w: Writer, x: Line, by: number, isLong: boolean) {
  const width = 32 - Math.clz32(by - 1);
  if (by !== 2 ** width) {
    const shift = (isLong ? 62 : 31) + width;
    const product = w.op(isLong ? "MulHigh" : "Mul", x, w.int((1n << BigInt(shift)) / BigInt(by) + 1n));
    x = w.op("Sub", x, w.op("Mul", w.op("ZShr", product, w.word(shift % 64)), w.int(by)));
  }
  // That also tells optimize.ts how large it may be.
  return w.op("BitAnd", x, w.int(2 ** width - 1));
}
/** For a Uint8ClampedArray. The sum has no bits left for a fraction, so it is rounded to even. */
export function clamped(w: Writer, v: Value) {
  const inRange = w.op("FMin", w.op("FMax", w.as(v, "D"), w.double(0)), w.double(255));
  return double(w.op("Sub", w.op("Add", inRange, w.double(2 ** 52)), w.double(2 ** 52)));
}

function ofNumbers(w: Writer, code: string, args: Value[]): ((need: Need) => Value) | undefined {
  const doubles = () => args.map(v => w.as(v, "D"));
  const formula = [OF_ONE, OF_TWO][args.length - 1]?.[code];
  if (formula) return () => formula(w, ...doubles());
  if (code === "Math.pow" && args.length === 2) return () => double(power(w, args[0], args[1]));
  if (OF_MANY[code] && args.length && args.length <= MAX_ARGUMENTS)
    return () => double(doubles().reduce((x, y) => w.op(OF_MANY[code], x, y)));
  if (OF_BITS[code]?.[1] === args.length)
    return need => {
      const [x, y] = args.map(v => w.bitsOf(v, need));
      return { type: INT, rep: "I", line: w.op("SExt32", w.op(OF_BITS[code][0], x, y)) };
    };
}
export const hasFormula = (code: string, count: number) =>
  FORMULAS.has(code) && !!ofNumbers(undefined!, code, Array(count));
/** The fast path of a call of that built-in, if it has one. */
export function formulaOf(w: Writer, code: string, args: Value[]): ((need: Need) => Line) | undefined {
  const compute = FORMULAS.has(code) && args.every(v => v.type & NUMBER) && ofNumbers(w, code, args);
  if (!compute) return;
  if (code.startsWith("Number.is") && !within(args[0].type, NUMBER)) {
    const no = () => w.as(boolean(w.word(0)), "V");
    return need => w.choose(w.isNumber(args[0]), () => w.as(compute(need), "V"), no);
  }
  return need => {
    for (const v of args) if (!within(v.type, NUMBER)) need(w.isNumber(v));
    return w.as(compute(need), "V");
  };
}
