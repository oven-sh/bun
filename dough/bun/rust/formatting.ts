// `core::fmt`, floats and iterators that are kept. A text has a character for each byte. For what tools/from-rust/exact makes.
import { bitsOf, floatOf, int, u64, wrapU64 } from "dough";
import { chars, utf8Of } from "./buf.ts";
import { isSameLowered, lower } from "./bytes.ts";
import type { Bytes } from "./bytes.ts";
import { USIZE_MAX } from "./core.ts";
import { i64OfFloat, maxI64, minI64 } from "./integers.ts";
import { swapBytes } from "./rare.ts";

const SIGN_PLUS = 1 << 21;
const ALTERNATE = 1 << 23;
const ZEROS = 1 << 24;
const enum Align {
  Left,
  Right,
  Center,
  Unknown,
}

export class Formatter {
  text = "";
  flags: u32 = 0x60000020;
  width: usize | null = null;
  precision: usize | null = null;

  constructor(like: Formatter | null = null) {
    if (like === null) return;
    this.flags = like.flags;
    this.width = like.width;
    this.precision = like.precision;
  }

  static with(flags: u32, width: usize | null, precision: usize | null): Formatter {
    const f = new Formatter();
    if (flags !== 0) f.flags = flags;
    f.width = width;
    f.precision = precision;
    return f;
  }

  get alternate(): boolean {
    return (this.flags & ALTERNATE) !== 0;
  }

  add(text: string): void {
    this.text += text;
  }

  pad(text: string): void {
    this.text += this.padded(text);
  }

  private filled(text: string, otherwise: Align): string {
    const missing = Math.max((this.width ?? 0) - text.length, 0);
    const given = (this.flags >>> 29) & 3;
    const how = given === Align.Unknown ? otherwise : given;
    const before = how === Align.Left ? 0 : how === Align.Right ? missing : missing >>> 1;
    const fill = String.fromCharCode(this.flags & 0xff);
    return fill.repeat(before) + text + fill.repeat(missing - before);
  }

  padded(text: string): string {
    return this.filled(this.precision === null ? text : text.slice(0, this.precision), Align.Left);
  }

  number(text: string, prefix = ""): string {
    const isNegative = text.startsWith("-");
    const head = (isNegative ? "-" : (this.flags & SIGN_PLUS) !== 0 ? "+" : "") + (this.alternate ? prefix : "");
    const digits = isNegative ? text.slice(1) : text;
    if ((this.flags & ZEROS) === 0) return this.filled(head + digits, Align.Right);
    return head + digits.padStart(Math.max((this.width ?? 0) - head.length, 0), "0");
  }
}

function withoutExponent(text: string): string {
  const at = text.indexOf("e");
  if (at < 0) return text;
  const digits = text.slice(0, at).replace(".", "");
  const exponent = Number(text.slice(at + 1)) | 0;
  return exponent < 0 ? "0." + "0".repeat(-1 - exponent) + digits : digits.padEnd(exponent + 1, "0");
}

/** What is halfway goes to the even digit. */
function fixed(x: number, digits: usize): string {
  const more = x.toFixed(digits + 1), isHalfway = more.endsWith("5") && Number.isInteger(x * 2 ** (digits + 1));
  const down = more.slice(0, digits === 0 ? -2 : -1);
  return isHalfway && (down.charCodeAt(down.length - 1) & 1) === 0 ? down : x.toFixed(digits);
}

function shown(x: number, shortest: number, precision: usize | null): string {
  if (x !== x) return "NaN";
  const sign = numberIsSignNegative(x) ? "-" : "";
  if (Math.abs(x) === Infinity) return sign + "inf";
  return sign + (precision === null ? withoutExponent(String(Math.abs(shortest))) : fixed(Math.abs(x), precision));
}

export const shownFloat64 = (x: number, precision: usize | null): string => shown(+x, +x, precision);

/** The number with the fewest digits that is `x` if it is rounded */
function shortened(x: f32): number {
  let shortest: number = x;
  for (let digits = 9; digits > 0; digits--) {
    const tried = Number((+x).toPrecision(digits));
    if (Math.fround(tried) === x) shortest = tried;
  }
  return shortest;
}

/** With as few decimals as it takes. The products are exact. */
function withDecimals(x: f32): string | null {
  const size = Math.abs(x);
  if (!(size >= 1e-5 && size < 2 ** 24)) return null;
  for (let places = 0, scale = 1; places < 13; places++, scale *= 10) {
    const whole = Math.round(size * scale);
    if (Math.fround(whole / scale) !== size) continue;
    const digits = String(whole as int).padStart(places + 1, "0");
    return (x < 0 ? "-" : "") + (places === 0 ? digits : digits.slice(0, -places) + "." + digits.slice(-places));
  }
  return null;
}

export const shownFloat32 = (x: f32, precision: usize | null): string =>
  (precision === null ? withDecimals(x) : null) ?? shown(+x, shortened(x), precision);
export const withExponent64 = (x: number): string => (+x).toExponential().replace("+", "");
export const withExponent32 = (x: f32): string => withExponent64(shortened(x));

export const numberIsSignNegative = (x: number): boolean => bitsOf(x) >> 63n === 1n;
export const numberIsSignPositive = (x: number): boolean => !numberIsSignNegative(x);
export const numberIsFinite = (x: number): boolean => Math.abs(x) < Infinity;
export const numberIsInfinite = (x: number): boolean => Math.abs(x) === Infinity;

function sumExactly(a: number, b: number): [number, number] {
  const sum = a + b;
  const ofB = sum - a;
  return [sum, a - (sum - ofB) + (b - ofB)];
}

function halves(x: number): [number, number] {
  const scaled = 134217729 * x;
  const high = scaled - (scaled - x);
  return [high, x - high];
}

/** It is rounded once unless the product is beyond 2 ** 900 or below 2 ** -900. */
export function numberMulAdd(a: number, b: number, c: number): number {
  const product = a * b;
  const size = Math.abs(product);
  if (!(size < 2 ** 900 && size > 2 ** -900 && Math.abs(a) < 2 ** 900 && Math.abs(b) < 2 ** 900 && Math.abs(c) < 2 ** 900))
    return product + c;
  const [[a1, a2], [b1, b2]] = [halves(a), halves(b)];
  const lost = a2 * b2 - (product - a1 * b1 - a2 * b1 - a1 * b2);
  const [small, smallest] = sumExactly(c, lost);
  const [large, rest] = sumExactly(product, small);
  const [near, error] = sumExactly(smallest, rest);
  const bits = bitsOf(near);
  if (error === 0 || (bits & 1n) === 1n) return large + near;
  return large + floatOf(wrapU64(error > 0 === near > 0 ? bits + 1n : bits - 1n));
}

function timesExactly(a: number, aRest: number, b: number, bRest: number): [number, number] {
  const product = a * b;
  return sumExactly(product, numberMulAdd(a, b, -product) + a * bRest + aRest * b);
}

/** `**` rounds more than once if the exponent is small and whole, or -0.5. */
export function numberPowf(x: number, y: number): number {
  if (x === 1 || (x === -1 && Math.abs(y) === Infinity)) return 1;
  const rough = x ** y;
  if (y === -0.5 && rough < 2 ** 400 && rough > 2 ** -400) {
    const [square, rest] = timesExactly(rough, 0, rough, 0);
    return rough + (rough * (numberMulAdd(-x, square, 1) - x * rest)) / 2;
  }
  if (!(y > 2 && y <= 1000 && Number.isInteger(y) && Math.abs(rough) < Infinity && Math.abs(rough) >= 2 ** -1022)) return rough;
  const twos = Math.round(Math.log2(Math.abs(x))), half = Math.trunc((twos * y) / 2);
  let [result, resultRest, factor, factorRest] = [1, 0, x / 2 ** twos, 0];
  for (let n = y; n > 0; n = Math.floor(n / 2)) {
    if (n % 2 === 1) [result, resultRest] = timesExactly(result, resultRest, factor, factorRest);
    [factor, factorRest] = timesExactly(factor, factorRest, factor, factorRest);
  }
  return result * 2 ** half * 2 ** (twos * y - half);
}

export const numberAbs = (x: number): number => Math.abs(x);
export const numberCopysign = (x: number, sign: number): number => (numberIsSignNegative(sign) ? -Math.abs(x) : Math.abs(x));
export const numberSignum = (x: number): number => (x !== x ? x : numberCopysign(1, x));
export const numberRound = (x: number): number => numberCopysign(Math.round(Math.abs(x)), x);
export const numberFract = (x: number): number => x - Math.trunc(x);
export const numberMin = (a: number, b: number): number => (a !== a || b < a ? b : a);
export const numberMax = (a: number, b: number): number => (a !== a || a < b ? b : a);
export const numberClamp = (x: number, low: number, high: number): number => (x < low ? low : x > high ? high : x);
export const numberPowi = (x: number, y: i32): number => x ** y;
export const numberAcosh = (x: number): number => Math.acosh(x);
export const numberAsinh = (x: number): number => Math.asinh(x);
export const numberAtanh = (x: number): number => Math.atanh(x);
export const numberCosh = (x: number): number => Math.cosh(x);
export const numberSinh = (x: number): number => Math.sinh(x);
export const numberTanh = (x: number): number => Math.tanh(x);
export const numberExpM1 = (x: number): number => Math.expm1(x);
export const numberLn1p = (x: number): number => Math.log1p(x);
export const numberRoundTiesEven = (x: number): number =>
  Math.abs(x % 1) === 0.5 ? numberCopysign(2 * Math.round(x / 2), x) : numberRound(x);
export const numberNextUp = (x: number): number =>
  x !== x || x === Infinity ? x : x === 0 ? 5e-324 : floatOf(wrapU64(x > 0 ? bitsOf(x) + 1n : bitsOf(x) - 1n));
export const numberLn = (x: number): number => Math.log(x);
export const numberLog = (x: number, base: number): number => Math.log(x) / Math.log(base);
export const numberRemEuclid = (x: number, y: number): number => (x % y < 0 ? (x % y) + Math.abs(y) : x % y);
export const numberToRadians = (x: number): number => x * (Math.PI / 180);
export const numberToDegrees = (x: number): number => x * (180 / Math.PI);

export const stripPrefixOfText = (text: string, start: string): string | null => (text.startsWith(start) ? text.slice(start.length) : null);
export const stripSuffixOfText = (text: string, end: string): string | null =>
  text.endsWith(end) ? text.slice(0, text.length - end.length) : null;
const ifAmong = (c: u32 | undefined, all: Lasting<u32[]>): string => (c !== undefined && all.includes(c) ? utf8Of(c) : "\u0100");
/** The character, or what is in no text */
export const firstIf = (text: string, all: Lasting<u32[]>): string => ifAmong(chars(text.slice(0, 4)).at(0), all);
export const lastIf = (text: string, all: Lasting<u32[]>): string => ifAmong(chars(text.slice(-4)).at(-1), all);
export const orderOfTexts = (a: string, b: string): int => (a < b ? -1 : a > b ? 1 : 0);

export function orderOfOptions<T>(a: T | null, b: T | null, order: (a: T, b: T) => int): int {
  return a === null ? (b === null ? 0 : -1) : b === null ? 1 : order(a, b);
}

export function reversed(bytes: Bytes): Bytes {
  for (let i = 0, k = bytes.length - 1; i < k; i++, k--) swapBytes(bytes, i, k);
  return bytes;
}

const clamped = (x: number, low: i64, high: i64): int => int(maxI64(minI64(i64OfFloat(x), high), low));
export const u8OfFloat = (x: number): u8 => clamped(x, 0n, 255n);
export const i8OfFloat = (x: number): i8 => clamped(x, -128n, 127n);
export const u16OfFloat = (x: number): u16 => clamped(x, 0n, 0xffffn);
export const u32OfFloat = (x: number): u32 => clamped(x, 0n, 0xffffffffn);
export const i16OfFloat = (x: number): i16 => clamped(x, -0x8000n, 0x7fffn);
export const usizeOfFloat = (x: number): usize => clamped(x, 0n, 0x7fffffffffffn);
export const isizeOfFloat = (x: number): int => clamped(x, -0x20000000000000n, 0x1fffffffffffffn);
export const wrappingShlU64 = (x: u64, by: u32): u64 => wrapU64(x << u64(by & 63));
export const saturatingAddUsize = (a: usize, b: usize): usize => Math.min(a + b, USIZE_MAX);
export const isolateLowestOneU8 = (x: u8): u8 => x & (0 - x) & 255;
export const eqIgnoreAsciiCase = isSameLowered;
export const isAsciiCode = (c: u32): boolean => c < 128;
export const isAsciiControl = (c: u32): boolean => c < 32 || c === 127;
export const isSameLetter = (a: u8, b: u8): boolean => lower(a) === lower(b);

export function formatted(write: (f: Formatter) => unknown): string {
  "use inline";
  const f = new Formatter();
  write(f);
  return f.text;
}

export const displayed = <T extends { fmt(f: Formatter): unknown }>(it: T): string => formatted(f => it.fmt(f));

/** The tags of a message, which are nothing without colors */
export class Tints implements Value {
  constructor(private readonly isOn: boolean) {}

  private code(text: string): string {
    return this.isOn ? text : "";
  }

  get r(): string { return this.code("\x1b[0m"); }
  get b(): string { return this.code("\x1b[1m"); }
  get d(): string { return this.code("\x1b[2m"); }
  get i(): string { return this.code("\x1b[3m"); }
  get u(): string { return this.code("\x1b[4m"); }
  get black(): string { return this.code("\x1b[30m"); }
  get red(): string { return this.code("\x1b[31m"); }
  get green(): string { return this.code("\x1b[32m"); }
  get yellow(): string { return this.code("\x1b[33m"); }
  get blue(): string { return this.code("\x1b[34m"); }
  get magenta(): string { return this.code("\x1b[35m"); }
  get cyan(): string { return this.code("\x1b[36m"); }
  get white(): string { return this.code("\x1b[37m"); }
  get bgred(): string { return this.code("\x1b[41m"); }
  get bggreen(): string { return this.code("\x1b[42m"); }
}

export function tinted(isOn: boolean, write: (c: Tints) => string): string {
  "use inline";
  return write(new Tints(isOn));
}
