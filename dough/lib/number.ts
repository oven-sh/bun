import * as P from "./primitives.ts";

export declare function int(x: number | bigint): int;
export declare function u64(x: number | bigint): u64;
export declare function i64(x: number | bigint): i64;
export declare function wrapU64(x: bigint): u64;
export declare function wrapI64(x: bigint): i64;
export declare function ch(literal: string): u16;
export declare function letters(literal: string): Lasting<Uint8Array>;
export declare function requires(condition: boolean): void;
export declare function check(condition: boolean): void;
export declare function isInt32(x: unknown): x is i32;
export declare function heldAsInt32(x: unknown): x is i32;
export declare function isIndex(x: unknown): x is int;
/** A copy of an access to an element may ask for the largest `i` there can be: no is not to be relied on. */
export declare function isInside(i: int, count: int): boolean;
export declare function $isCopy<T>(): boolean;
export declare function $isPartOf<T, U>(): boolean;
export declare function $isObject<T>(): boolean;
export declare function $sameType(a, b): boolean;
/** Of functions of different types */
export declare function $standsFor(a, b): boolean;
/** The compiler reports an error if it gets here. */
export declare function $refuse(why: string): never;
/** It is left to a grade without types. */
export declare function $leaveUntyped(why: string): never;
export declare function $leaveClosed(why: string): never;

export abstract class Function {}
export abstract class Symbol {}
export abstract class BigInt {
  static $call(x): i64 {
    return i64(x);
  }
}

function wordText(x: u64, negative: boolean, radix: u64): string {
  if (x < radix && !negative) return String.fromCharCode(int(x & 63n) + (x < 10n ? 48 : 87));
  const buffer = new Uint8Array(65), shift = u64(P.$ctz64(radix)), isShift = radix >> shift === 1n;
  let at = 65;
  let rest = x;
  do {
    const next = isShift ? rest >> shift : rest / radix, digit = int(wrapU64(rest - wrapU64(next * radix)) & 63n);
    buffer[--at] = digit + (digit < 10 ? 48 : 87);
    rest = next;
  } while (rest > 0n);
  if (negative) buffer[--at] = 45;
  return brief(() => $fromLatin1(buffer.subarray(at)));
}

export function $str<T>(x: T): string {
  if (typeof x === "string") return x;
  if (typeof x === "number") return $sameType(x, 0.5) || $sameType(x, Math.fround(0.5)) ? $floatText(x) : $intText(x);
  if (typeof x === "boolean") return x ? "true" : "false";
  if (x === undefined) return "undefined";
  if (x === null) return "null";
  if ($sameType(x, u64(1))) return $wordText(x, false);
  if ($sameType(x, i64(1))) return $wordText(x < 0n ? wrapU64(-x) : u64(x), x < 0n);
  if ($isDynamic(x)) return $textOfAny(x);
  if ("toString" in x) return x.toString();
  $refuse("This has no 'toString'");
}

export function $wordOfBig<T>(x: T): u64 {
  "use inline";
  return wrapU64(x);
}

export function $isDynamic(x) {
  const some: unknown = 0;
  return $sameType(x, some);
}

export function $typeof(x: unknown): string {
  if (typeof x === "number") return "number";
  if (typeof x === "string") return "string";
  if (typeof x === "boolean") return "boolean";
  if (typeof x === "undefined") return "undefined";
  if (typeof x === "symbol") return "symbol";
  return typeof x === "bigint" ? "bigint" : "object";
}

export function $truthy<T>(x: T): boolean {
  if (typeof x === "boolean") return x;
  if (typeof x === "string") return x.length > 0;
  if (typeof x === "number") return x !== 0 && x === x;
  if ($sameType(x, u64(1)) || $sameType(x, i64(1))) return x !== 0n;
  return x != null;
}

function differentWords(a: unknown | Empty, b: unknown | Empty): boolean {
  "use noinline";
  "use open";
  if (typeof a === "number") return typeof b === "number" && a === b;
  return typeof a === "string" && typeof b === "string" && a === b;
}

export function $strictEquals(a: unknown | Empty, b: unknown | Empty): boolean {
  "use inline";
  return $sameWord(a, b) ? !mayBeNumber(b) || typeof a !== "number" || a === a : (typeof b === "number" || typeof b === "string") && differentWords(a, b);
}

export function isSameWord(a: unknown | Empty, b: unknown | Empty): boolean {
  "use inline";
  return $sameWord(a, b);
}

export function $equalsInt32(a: unknown | Empty, b: i32): boolean {
  "use inline";
  return $sameWord(a, b) || (b === 0 && $sameWord(a, -0));
}

declare function $sameWord(a: unknown | Empty, b: unknown | Empty): boolean;

export function $sameValueZero<T>(a: T, b: T): boolean {
  return a === b || (typeof a === "number" && typeof b === "number" && a !== a && b !== b);
}

function afterSpaces(s: string, from: int, to: int): int {
  let i = from;
  while (i < to && $isSpace(s.charCodeAt(i))) i++;
  return i;
}

function signedDecimal(s: string, from: int, to: int, whole: boolean): number {
  const sign = s.charCodeAt(from);
  const start = sign === 43 || sign === 45 ? from + 1 : from;
  let value = $parseDecimal(s, start, to, whole);
  if (value !== value && start + 8 <= to && s.startsWith("Infinity", start) && (!whole || start + 8 === to)) value = Infinity;
  return sign === 45 ? -value : value;
}

export function $numberIn(s: string, start: int, end: int): number {
  const first = start < end ? s.charCodeAt(start) : 0;
  if (first > 57 && first < 160 && first !== 73) return NaN;
  const plain = s instanceof Str8 ? $decimalOfBytes(s, start, end) : NaN;
  return plain === plain ? plain : anyNumberIn(s, start, end);
}

function anyNumberIn(s: string, start: int, end: int): number {
  "use noinline";
  const from = afterSpaces(s, start, end);
  let to = end;
  if (from === to) return 0;
  while ($isSpace(s.charCodeAt(to - 1))) to--;
  if (to - from > 2 && s.charCodeAt(from) === 48) {
    const c = s.charCodeAt(from + 1) | 32;
    if (c === 120 || c === 111 || c === 98) return $parseDigits(s, from + 2, to, c === 120 ? 16 : c === 111 ? 8 : 2, true);
  }
  return signedDecimal(s, from, to, true);
}

export function $bitOf(x: boolean): Int<0, 1> {
  return x ? 1 : 0;
}

export function $integerOf(x: number): int {
  return x >= 4503599627370496 ? 4503599627370496 : x <= -4503599627370496 ? -4503599627370496 : x !== x ? 0 : int(P.$truncated(x));
}

export function $lastPlaceOf(x: number): int {
  return $integerOf(x !== x ? Infinity : x);
}

export function $toNumber<T>(x: T): number {
  if (typeof x === "number") return x;
  if (typeof x === "boolean") return x ? 1 : 0;
  if (typeof x === "bigint") return P.$toFloat(x);
  if (x === null) return 0;
  if (typeof x === "string") return $numberIn(x, 0, x.length);
  if (x === undefined) return NaN;
  if (!$isDynamic(x)) $refuse("JavaScript would ask 'valueOf' and 'toString'");
  return $numberOfAny(x);
}

export function $floatIn(s: string, start: int, end: int): number {
  const from = afterSpaces(s, start, end);
  return from === end ? NaN : signedDecimal(s, from, end, false);
}

export function parseFloat(s: string): number {
  return $floatIn(s, 0, s.length);
}

function anyIntegerIn(s: string, start: int, end: int, radix: i32): number {
  "use noinline";
  let from = afterSpaces(s, start, end);
  let base = radix === 0 ? 10 : radix;
  if (base < 2 || base > 36 || from === end) return NaN;
  const sign = s.charCodeAt(from);
  if (sign === 43 || sign === 45) from++;
  if ((radix === 0 || radix === 16) && from + 1 < end && s.charCodeAt(from) === 48 && (s.charCodeAt(from + 1) | 32) === 120) {
    from += 2;
    base = 16;
  }
  const value = $parseDigits(s, from, end, base, false);
  return sign === 45 ? -value : value;
}

export function $integerIn(s: string, start: int, end: int, radix: i32): number {
  if (!(s instanceof Str8) || (radix !== 0 && radix !== 10) || end <= start || end - start > 9) return anyIntegerIn(s, start, end, radix);
  let value: i32 = 0;
  for (let i = start; i < end; i++) {
    const digit = (s.chars[i] - 48) >>> 0;
    if (digit > 9) return anyIntegerIn(s, start, end, radix);
    value = (Math.imul(value, 10) + digit) | 0;
  }
  return value;
}

export function parseInt(s: string, radix: i32 = 0): number {
  return $integerIn(s, 0, s.length, radix);
}

export function isNaN(x: number): boolean {
  return x !== x;
}

export function isFinite(x: number): boolean {
  return x - x === 0;
}

export abstract class Number {
  static readonly MAX_SAFE_INTEGER = 9007199254740991;
  static readonly MIN_SAFE_INTEGER = -9007199254740991;
  static readonly EPSILON = 2.220446049250313e-16;
  static readonly MAX_VALUE = 1.7976931348623157e308;
  static readonly MIN_VALUE = 5e-324;

  static $call<T>(x: T): number {
    return $toNumber(x);
  }

  static isInteger(x: number): boolean {
    return x - x === 0 && Math.trunc(x) === x;
  }

  static isSafeInteger(x: number): boolean {
    return Math.abs(x) <= 9007199254740991 && Math.trunc(x) === x;
  }

  static isNaN(x: number): boolean {
    return x !== x;
  }

  static isFinite(x: number): boolean {
    return x - x === 0;
  }

  toString(radix: int = 10): string {
    const x = this;
    if (radix === 10 || typeof x === "boolean") return $str(x);
    check(radix >= 2 && radix <= 36);
    if ($sameType(x, 0.5) && !Number.isSafeInteger(x)) return brief(() => $radixText(x, radix));
    return wordText(x < 0 ? (typeof x === "number" ? u64(-x) : wrapU64(-x)) : u64(x), x < 0, u64(radix));
  }

  toFixed(places: int = 0): string {
    check(places >= 0 && places <= 100);
    return brief(() => $toFixed(this, places));
  }

  toExponential(places?: int): string {
    check(places === undefined || (places >= 0 && places <= 100));
    return brief(() => $toExponential(this, places));
  }

  toPrecision(count: int): string {
    check(count >= 1 && count <= 100);
    return brief(() => $toPrecision(this, count));
  }
}

export function $min(a: number, b: number): number {
  return a !== a || b !== b ? NaN : a < b || (a === b && 1 / a < 0) ? a : b;
}

export function $max(a: number, b: number): number {
  return a !== a || b !== b ? NaN : a > b || (a === b && 1 / a > 0) ? a : b;
}

let seed: u64 = 0n;
let sown: u64 = 0n;

function sow(): void {
  "use cold";
  sown = P.$givenSeed();
  // Isolates may ask at the same moment.
  if (sown === 0n) sown = (P.$ticks(true) ^ wrapU64(P.$cycles() << 24n) ^ wrapU64(P.$self() * 0x9e3779b97f4a7c15n)) | 1n;
  const once = wrapU64((sown ^ (sown >> 32n)) * 0x9e3779b97f4a7c15n);
  const twice = wrapU64((once ^ (once >> 29n)) * 0x9e3779b97f4a7c15n);
  seed = twice ^ (twice >> 32n);
}

export function $sown(): u64 {
  return sown;
}

export function tentatively(run: () => boolean): boolean {
  if (seed === 0n) sow();
  const before = seed, isDone = run();
  if (!isDone) seed = before;
  return isDone;
}

export abstract class Math {
  static readonly PI = 3.141592653589793;
  static readonly E = 2.718281828459045;
  static readonly LN2 = 0.6931471805599453;
  static readonly LN10 = 2.302585092994046;
  static readonly LOG2E = 1.4426950408889634;
  static readonly LOG10E = 0.4342944819032518;
  static readonly SQRT2 = 1.4142135623730951;
  static readonly SQRT1_2 = 0.7071067811865476;

  static min(...all: number[]): number {
    return all.reduce<number>($min, Infinity);
  }

  static max(...all: number[]): number {
    return all.reduce<number>($max, -Infinity);
  }

  static pow(a: number, b: number): number {
    return a ** b;
  }

  static sign(x: number): number {
    return x > 0 ? 1 : x < 0 ? -1 : x;
  }

  static clz32<T>(x: T): Int<0, 32> {
    return P.$clz32(x >>> 0);
  }

  static hypot(...all: number[]): number {
    "use inline";
    return all.length === 3 ? $hypotOfThree(all[0], all[1], all[2]) : $hypot(all);
  }

  static random(): number {
    "use inline";
    if (seed === 0n) sow();
    seed ^= wrapU64(seed << 13n);
    seed ^= seed >> 7n;
    seed ^= wrapU64(seed << 17n);
    return int(seed >> 11n) * (1 / 9007199254740992);
  }

  static atan2(y: number, x: number): number {
    return $atan2(y, x);
  }

  static sqrt(x: number): number {
    return P.$sqrt(x);
  }

  static sin(x: number): number {
    return $sin(x);
  }

  static cos(x: number): number {
    return $cos(x);
  }

  static tan(x: number): number {
    return $tan(x);
  }

  static asin(x: number): number {
    return $asin(x);
  }

  static acos(x: number): number {
    return $acos(x);
  }

  static atan(x: number): number {
    return $atan(x);
  }

  static sinh(x: number): number {
    return $sinh(x);
  }

  static cosh(x: number): number {
    return $cosh(x);
  }

  static tanh(x: number): number {
    return $tanh(x);
  }

  static asinh(x: number): number {
    return $asinh(x);
  }

  static acosh(x: number): number {
    return $acosh(x);
  }

  static atanh(x: number): number {
    return $atanh(x);
  }

  static exp(x: number): number {
    return $exp(x);
  }

  static expm1(x: number): number {
    return $expm1(x);
  }

  static log(x: number): number {
    return $log(x);
  }

  static log2(x: number): number {
    return $log2(x);
  }

  static log10(x: number): number {
    return $log10(x);
  }

  static log1p(x: number): number {
    return $log1p(x);
  }

  static cbrt(x: number): number {
    return $cbrt(x);
  }
}

export abstract class Object {
  static is(a: number, b: number): boolean {
    return P.$bitsOf(a) === P.$bitsOf(b) || (a !== a && b !== b);
  }
}

export function $doubleIn(x: number | undefined): number {
  "use inline";
  return P.$orNaN(x);
}

export function $fitsWord(x: number): boolean {
  "use inline";
  return P.$bitsOf(P.$toFloat(x | 0)) === P.$bitsOf(x);
}
