"use dough";
import { bitsOf, EMPTY, int, heldAsInt32, isProfiled, truncated, u64, wrapU64 } from "dough";
import * as E from "../index.ts";
import { Args, method, toInt32, toNumber } from "../index.ts";
import type { JS } from "../index.ts";

const WORD = 4294967296;

/** A fixed-point number that can hold any sum of doubles. */
class ExactSum {
  /** 32 bits each and room for carries, starting at `2 ** -1074`. */
  private readonly words: int[] = new Array<int>(70).fill(0);
  private pending = 0;

  add(x: number): void {
    const bits = bitsOf(x);
    const biased = int(bits >> 52n) & 2047;
    const significand = (bits & 0xfffffffffffffn) | (biased === 0 ? 0n : 0x10000000000000n);
    const at = Math.max(biased - 1, 0);
    const shift = u64(at & 31);
    const sign = x < 0 ? -1 : 1;
    this.words[at >> 5] += 0 + sign * int(wrapU64(significand << shift) & 0xffffffffn);
    this.words[(at >> 5) + 1] += 0 + sign * int((significand >> (32n - shift)) & 0xffffffffn);
    this.words[(at >> 5) + 2] += 0 + sign * int(significand >> (64n - shift));
    if (++this.pending === 1 << 19) this.carry();
  }

  /** All words but the last are made positive. */
  private carry(): void {
    this.pending = 0;
    for (let i = 0; i + 1 < this.words.length; i++) {
      const over = Math.floor(this.words[i] / WORD);
      this.words[i] -= over * WORD;
      this.words[i + 1] += over;
    }
  }

  rounded(): number {
    this.carry();
    const words = this.words;
    const sign = words[words.length - 1] < 0 ? -1 : 1;
    for (let i = 0; i < words.length; i++) words[i] = 0 + sign * words[i];
    this.carry();
    let top = words.length - 1;
    while (top > 1 && words[top] === 0) top--;
    const shift = top === 1 ? 0 : Math.clz32(words[top]);
    const third = top === 1 ? 0n : u64(words[top - 2]) << u64(shift);
    let upper = (((u64(words[top]) << 32n) | u64(words[top - 1])) << u64(shift)) | (third >> 32n);
    if ((third & 0xffffffffn) !== 0n) upper |= 1n;
    for (let i = 0; i < top - 2; i++) if (words[i] !== 0) upper |= 1n;
    const exponent = (top - 1) * 32 - shift - 1074;
    return sign * Number(upper) * 2 ** (exponent >> 1) * 2 ** (exponent - (exponent >> 1));
  }
}

/** NaN unless they are 32-bit integers */
function sumOfWhole(all: (JS | Empty)[]): number {
  let sum: int = 0;
  for (const v of all) {
    if (!heldAsInt32(v)) return NaN;
    sum += v;
  }
  return all.length > 0 && all.length < 1 << 20 ? sum : NaN;
}

function sumPrecise(items: JS): number {
  const whole = items instanceof E.JSArray && E.iteratesPlainly(items) ? sumOfWhole(items.elems) : NaN;
  if (whole === whole) return whole;
  const it = E.iterateQuietly(items ?? E.throwType("Math.sumPrecise requires first argument not be null or undefined"));
  const sum = new ExactSum();
  let special = -0;
  let any = false;
  for (let v = it.step(); v !== EMPTY; v = it.step()) {
    if (typeof v !== "number") {
      it.closeQuietly();
      E.throwType("Math.sumPrecise was passed a non-number");
    }
    if (v === 0 || !isFinite(v)) {
      special += v;
    } else {
      sum.add(v);
      any = true;
    }
  }
  return any && special === 0 ? sum.rounded() : special;
}

function areWhole(args: E.Args): boolean {
  "use inline";
  for (let i = 0; i < args.length; i++) if (!heldAsInt32(args.at(i))) return false;
  return args.length > 0;
}

function areNumbers(args: E.Args): boolean {
  "use inline";
  for (let i = 0; i < args.length; i++) if (typeof args.at(i) !== "number") return false;
  return args.length > 0;
}

function greater(a: number, b: number): number {
  "use inline";
  return a > b ? a : a < b ? b : Math.max(a, b);
}

function lesser(a: number, b: number): number {
  "use inline";
  return a < b ? a : a > b ? b : Math.min(a, b);
}

function greatest(args: E.Args): number {
  "use noinline";
  let most = -Infinity;
  for (let i = 0; i < args.length; i++) most = Math.max(most, toNumber(args.at(i)));
  return most;
}

function smallest(args: E.Args): number {
  "use noinline";
  let least = Infinity;
  for (let i = 0; i < args.length; i++) least = Math.min(least, toNumber(args.at(i)));
  return least;
}

function hypotOf(args: Args): number {
  "use noinline";
  return args.length === 3 ? Math.hypot(toNumber(args.at(0)), toNumber(args.at(1)), toNumber(args.at(2))) : Math.hypot(...args.toArray().map(toNumber));
}

/** A copy knows whether two integers have just been divided. */
function isQuotient(x: number): boolean {
  "use noinline";
  return x !== x;
}

function floor(x: number): JS {
  "use inline";
  return isProfiled() && isQuotient(x) ? Math.floor(x) : whole(x, n => n, y => Math.floor(y));
}

/** `small` gets the whole part of what is from 0 up to 2 ** 30. */
function whole(x: number, small: (n: Int<0, 0x3fffffff>, x: number) => i32, other: (x: number) => number): JS {
  "use inline";
  return bitsOf(x) < 0x41d0000000000000n ? small(int(truncated(x) & 0x3fffffffn), x) : other(x);
}

let state: u64 = 0n;

export function seedRandomNumbers(seed: u32): void {
  state = u64(seed) * 0x9e3779b1n + 1n;
}

export function isSeeded(): boolean {
  return state !== 0n;
}

export function randomNumber(): number {
  "use inline";
  return state === 0n ? Math.random() : seeded();
}

function seeded(): number {
  "use noinline";
  state ^= wrapU64(state << 13n);
  state ^= state >> 7n;
  state ^= wrapU64(state << 17n);
  return int(state >> 11n) / 9007199254740992;
}

export function installMath(): void {
  const math = E.namespace("Math");
  E.constant(math, "E", Math.E);
  E.constant(math, "LN10", Math.LN10);
  E.constant(math, "LN2", Math.LN2);
  E.constant(math, "LOG10E", Math.LOG10E);
  E.constant(math, "LOG2E", Math.LOG2E);
  E.constant(math, "PI", Math.PI);
  E.constant(math, "SQRT1_2", Math.SQRT1_2);
  E.constant(math, "SQRT2", Math.SQRT2);
  method(math, "abs", 1, (self, args) => Math.abs(toNumber(args.at(0))));
  method(math, "acos", 1, (self, args) => Math.acos(toNumber(args.at(0))));
  method(math, "acosh", 1, (self, args) => Math.acosh(toNumber(args.at(0))));
  method(math, "asin", 1, (self, args) => Math.asin(toNumber(args.at(0))));
  method(math, "asinh", 1, (self, args) => Math.asinh(toNumber(args.at(0))));
  method(math, "atan", 1, (self, args) => Math.atan(toNumber(args.at(0))));
  method(math, "atanh", 1, (self, args) => Math.atanh(toNumber(args.at(0))));
  method(math, "atan2", 2, (self, args) => {
    const y = toNumber(args.at(0));
    return Math.atan2(y, toNumber(args.at(1)));
  });
  method(math, "cbrt", 1, (self, args) => Math.cbrt(toNumber(args.at(0))));
  method(math, "ceil", 1, (self, args) => (heldAsInt32(args.at(0)) ? args.at(0) : Math.ceil(toNumber(args.at(0)))));
  method(math, "clz32", 1, (self, args) => Math.clz32(toInt32(args.at(0))));
  method(math, "cos", 1, (self, args) => Math.cos(toNumber(args.at(0))));
  method(math, "cosh", 1, (self, args) => Math.cosh(toNumber(args.at(0))));
  method(math, "exp", 1, (self, args) => Math.exp(toNumber(args.at(0))));
  method(math, "expm1", 1, (self, args) => Math.expm1(toNumber(args.at(0))));
  method(math, "f16round", 1, (self, args) => E.roundedToHalf(toNumber(args.at(0))));
  method(math, "floor", 1, (self, args) => (heldAsInt32(args.at(0)) ? args.at(0) : floor(toNumber(args.at(0)))));
  method(math, "fround", 1, (self, args) => Math.fround(toNumber(args.at(0))));
  method(math, "hypot", 2, (self, args) => (args.length === 2 ? Math.hypot(toNumber(args.at(0)), toNumber(args.at(1))) : hypotOf(args)));
  method(math, "imul", 2, (self, args) => {
    const a = toInt32(args.at(0));
    return Math.imul(a, toInt32(args.at(1)));
  });
  method(math, "log", 1, (self, args) => Math.log(toNumber(args.at(0))));
  method(math, "log10", 1, (self, args) => Math.log10(toNumber(args.at(0))));
  method(math, "log1p", 1, (self, args) => Math.log1p(toNumber(args.at(0))));
  method(math, "log2", 1, (self, args) => Math.log2(toNumber(args.at(0))));
  method(math, "max", 2, (self, args) => {
    if (areWhole(args)) {
      let most: i32 = 0 + (args.at(0) as i32);
      for (let i = 1; i < args.length; i++) most = Math.max(most, 0 + (args.at(i) as i32));
      return most;
    }
    if (!areNumbers(args)) return greatest(args);
    let most = args.at(0) as number;
    for (let i = 1; i < args.length; i++) most = greater(most, args.at(i) as number);
    return most;
  });
  method(math, "min", 2, (self, args) => {
    if (areWhole(args)) {
      let least: i32 = 0 + (args.at(0) as i32);
      for (let i = 1; i < args.length; i++) least = Math.min(least, 0 + (args.at(i) as i32));
      return least;
    }
    if (!areNumbers(args)) return smallest(args);
    let least = args.at(0) as number;
    for (let i = 1; i < args.length; i++) least = lesser(least, args.at(i) as number);
    return least;
  });
  method(math, "pow", 2, (self, args) => {
    const base = toNumber(args.at(0));
    return base ** toNumber(args.at(1));
  });
  method(math, "random", 0, () => randomNumber());
  method(math, "round", 1, (self, args) => (heldAsInt32(args.at(0)) ? args.at(0) : whole(toNumber(args.at(0)), (n, x) => (x - n >= 0.5 ? n + 1 : n), x => Math.round(x))));
  method(math, "sign", 1, (self, args) => Math.sign(toNumber(args.at(0))));
  method(math, "sin", 1, (self, args) => Math.sin(toNumber(args.at(0))));
  method(math, "sinh", 1, (self, args) => Math.sinh(toNumber(args.at(0))));
  method(math, "sqrt", 1, (self, args) => Math.sqrt(toNumber(args.at(0))));
  method(math, "sumPrecise", 1, (self, args) => sumPrecise(args.at(0)));
  method(math, "tan", 1, (self, args) => Math.tan(toNumber(args.at(0))));
  method(math, "tanh", 1, (self, args) => Math.tanh(toNumber(args.at(0))));
  method(math, "trunc", 1, (self, args) => (heldAsInt32(args.at(0)) ? args.at(0) : whole(toNumber(args.at(0)), n => n, x => Math.trunc(x))));
  E.tag(math, "Math");
}
