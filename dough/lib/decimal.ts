import * as P from "./primitives.ts";
import { as16, as32, as8, Cpu, equalBits, load, mul, mulHigh16, mulWide32, or, shl, shr, shuffle, simd128, splat16 } from "./simd.ts";
import { splat64, splat8, store, sub, u64x2 } from "./simd.ts";

// ── natural numbers: the lowest 32 bits come first ──

function low32(x: u64): u32 {
  return int(x & 0xffffffffn) >>> 0;
}

function naturalOf(x: u64): u32[] {
  return [low32(x), low32(x >> 32n)];
}

function multiplyAdd(a: u32[], by: u32, plus: u32): void {
  let carry = u64(plus);
  for (let i = 0; i < a.length; i++) {
    const t = wrapU64(u64(a[i]) * u64(by) + carry);
    a[i] = low32(t);
    carry = t >> 32n;
  }
  if (carry !== 0n) a.push(low32(carry));
}

function multiplyByFives(a: u32[], count: int): void {
  let left = count;
  for (; left >= 13; left -= 13) multiplyAdd(a, 1220703125, 0);
  let rest: u32 = 1;
  for (; left > 0; left--) rest *= 5;
  multiplyAdd(a, rest, 0);
}

function dropZeros(a: u32[]): void {
  while (a.length > 0 && a[a.length - 1] === 0) a.pop();
}

/** Returns the remainder. */
function divide(a: u32[], by: u64): u32 {
  "use inline";
  let rest: u64 = 0n;
  for (let i = a.length - 1; i >= 0; i--) {
    const t = wrapU64(rest << 32n) | u64(a[i]);
    a[i] = low32(t / by);
    rest = t % by;
  }
  dropZeros(a);
  return low32(rest);
}

function shiftLeft(a: u32[], bits: int): void {
  multiplyAdd(a, (1 << (bits & 31)) >>> 0, 0);
  const words = bits >> 5;
  extend(a, a.length + words, 0);
  a.copyWithin(words, 0);
  a.fill(0, 0, words);
}

function wordAt(a: u32[], i: int): u64 {
  return i >= 0 && i < a.length ? u64(a[i]) : 0n;
}

function order(a: u32[], b: u32[]): int {
  for (let i = Math.max(a.length, b.length) - 1; i >= 0; i--) {
    if (wordAt(a, i) !== wordAt(b, i)) return wordAt(a, i) < wordAt(b, i) ? -1 : 1;
  }
  return 0;
}

/** `a` has no zeros at the top. */
function bitLength(a: u32[]): int {
  return a.length * 32 - P.$clz32(a[a.length - 1]);
}

function bitsFrom(a: u32[], from: int): u64 {
  const i = from >> 5;
  const shift = u64(from & 31);
  return ((wordAt(a, i) | wrapU64(wordAt(a, i + 1) << 32n)) >> shift) | wrapU64(wordAt(a, i + 2) << (64n - shift));
}

const DIGITS = "0123456789abcdefghijklmnopqrstuvwxyz";

/** Uses `a` up. */
function naturalText(a: u32[], radix: u32): string {
  let chunk: u32 = radix;
  let perChunk = 1;
  for (; chunk * radix < 4294967296; perChunk++) chunk *= radix;
  const out: u16[] = [];
  dropZeros(a);
  while (a.length > 0) {
    let part = radix === 10 ? divide(a, 1000000000n) : divide(a, u64(chunk));
    for (let i = 0; i < perChunk && (part > 0 || a.length > 0); i++) {
      out.push(DIGITS.charCodeAt(part % radix));
      part = Math.trunc(part / radix);
    }
  }
  return out.length === 0 ? "0" : $fromCodes(out.reverse());
}

// ── doubles ──

const HIDDEN: u64 = 0x10000000000000n;

/** A finite double without its sign is `significand * 2 ** exponent`. */
export class Binary implements Value {
  readonly significand: u64;
  readonly exponent: i32;
  /** The double below is only half as far away as the one above. */
  readonly isUneven: boolean;

  constructor(bits: u64) {
    const biased = int(bits >> 52n) & 2047;
    const fraction = bits & (HIDDEN - 1n);
    this.significand = biased === 0 ? fraction : fraction | HIDDEN;
    this.exponent = Math.max(biased, 1) - 1075;
    this.isUneven = fraction === 0n && biased > 1;
  }
}

const LEAST_POWER = -342;
const MOST_POWER = 324;
/** The upper 128 bits of each power of ten, rounded down. */
let powers: Cache<BigUint64Array> = new BigUint64Array(0);

function makePowers(): void {
  "use cold";
  const table = new BigUint64Array(2 * (MOST_POWER - LEAST_POWER + 1));
  const put = (k: int, a: u32[]): void => {
    table[2 * (k - LEAST_POWER)] = bitsFrom(a, bitLength(a) - 64);
    table[2 * (k - LEAST_POWER) + 1] = bitsFrom(a, bitLength(a) - 128);
  };
  const up: u32[] = [1];
  for (let k = 0; k <= MOST_POWER; k++) {
    put(k, up);
    multiplyAdd(up, 5, 0);
  }
  const down: u32[] = [1];
  shiftLeft(down, 928);
  for (let k = -1; k >= LEAST_POWER; k--) {
    divide(down, 5n);
    put(k, down);
  }
  powers = table;
}

/** `Math.floor(Math.log2(10 ** k))` */
function log2OfTenTo(k: i32): i32 {
  return Math.imul(k, 1741647) >> 19;
}

// ── to decimal ──

/** `digits * 10 ** exponent` */
class Short implements Value {
  constructor(
    readonly digits: u64,
    readonly exponent: i32,
  ) {}
}

/** The upper 64 of 192 bits, made odd if there is a fraction. */
function scaled(high: u64, low: u64, by: u64): u64 {
  "use inline";
  const carried = P.$mulHigh(low, by);
  const middle = wrapU64(high * by + carried);
  return wrapU64(P.$mulHigh(high, by) + (middle < carried ? 1n : 0n)) | (middle !== 0n ? 1n : 0n);
}

/**
 * The fewest digits that read back as `x`, and perhaps zeros.
 * With `10 ** k` at most as wide as the interval that rounds to `x`, the interval has at most one
 * multiple of `10 ** (k + 1)`, and one of the two multiples of `10 ** k` around `x`. All is scaled by 4 to have room for the ends.
 */
function shortest(x: number): Short {
  if (powers.length === 0) makePowers();
  const b = new Binary(P.$bitsOf(x));
  const k = (Math.imul(b.exponent, 1262611) - (b.isUneven ? 524031 : 0)) >> 22;
  const shift = u64((b.exponent + log2OfTenTo(-k) + 3) & 7);
  const high = powers[2 * (-k - LEAST_POWER)];
  const low = wrapU64(powers[2 * (-k - LEAST_POWER) + 1] + 1n);
  const open = b.significand & 1n;
  const unit = wrapU64(1n << shift) >> 2n;
  const at = wrapU64(b.significand << shift);
  const lower = wrapU64(scaled(high, low, wrapU64(at - (b.isUneven ? unit : unit + unit))) + open);
  const value = scaled(high, low, at);
  const upper = wrapU64(scaled(high, low, wrapU64(at + unit + unit)) - open);
  const s = value >> 2n;
  if (s >= 10n) {
    const tenth = s / 10n;
    const below = lower <= wrapU64(tenth * 40n);
    if (below !== wrapU64(tenth * 40n + 40n) <= upper) return new Short(below ? tenth : wrapU64(tenth + 1n), k + 1);
  }
  const below = lower <= wrapU64(s * 4n);
  if (below !== wrapU64(s * 4n + 4n) <= upper) return new Short(below ? s : wrapU64(s + 1n), k);
  const middle = wrapU64(s * 4n + 2n);
  return new Short(value > middle || (value === middle && (s & 1n) !== 0n) ? wrapU64(s + 1n) : s, k);
}

const ZEROS: u64 = 0x3030303030303030n;

/** One in each byte, the first in the lowest. Each step divides all the parts of the word at once, by multiplying with the inverse. */
function eightDigits(x: u64): u64 {
  "use inline";
  const high = x / 10000n;
  const fours = high | wrapU64((x - high * 10000n) << 32n);
  const hundreds = (wrapU64(fours * 10486n) >> 20n) & 0x0000007f0000007fn;
  const twos = hundreds | wrapU64((fours - hundreds * 100n) << 16n);
  const tens = (wrapU64(twos * 103n) >> 10n) & 0x000f000f000f000fn;
  return tens | wrapU64((twos - tens * 10n) << 8n);
}

/** The digits, and in the highest byte one less than how many they are. From 1000 on, with zeros in front. */
const upToThree: Inline<Uint32Array, 2000> = new Uint32Array(2000);
for (let i = 0; i < 1000; i++) {
  const all = Math.trunc(i / 100) | ((Math.trunc(i / 10) % 10) << 8) | (i % 10 << 16) | 0x303030;
  const more = i >= 100 ? 2 : i >= 10 ? 1 : 0;
  upToThree[i] = (all >> (16 - more * 8)) | (more << 24);
  upToThree[1000 + i] = all;
}

/** The first is in the lowest byte, and what follows the last is 0. */
export function $fewDigits(x: Int<0, 99999999>): u64 {
  if (x < 1000 && upToThree[x] !== 0) return u64(upToThree[x] & 0xffffff);
  const digits = eightDigits(u64(x));
  return (digits | ZEROS) >> u64((P.$ctz64(digits | 0x100000000000000n) & 56) + 0);
}

function writeUpToEight(to: Uint8Array, at: int, x: u64): int {
  "use inline";
  if (x < 10n) {
    to[at] = 48 + (low32(x) & 15);
    return at + 1;
  }
  const digits = eightDigits(x);
  const unused = (P.$ctz64(digits) >> 3) & 7;
  store64(to, at, (digits | ZEROS) >> u64(unused * 8));
  return at + 8 - unused;
}

/** The `count` digits of `x`, which are at most eight. What comes before them may be overwritten. */
export function $writeBefore(to: Uint8Array, end: int, x: u32, count: int): void {
  "use inline";
  const digits = eightDigits(u64(x)) | ZEROS;
  if (end >= 8) store64(to, end - 8, digits);
  else for (let i = 1; i <= count; i++) to[end - i] = low32(digits >> u64((64 - i * 8) & 63)) & 255;
}

/** Returns where it ends. What follows may be overwritten, up to 24 bytes from `at`. */
export function $writeWord(to: Uint8Array, at: int, x: u64): int {
  check(at >= 0 && at + 24 <= to.length);
  if (x < 100000000n) return writeUpToEight(to, at, x);
  const high = x / 100000000n;
  let end = writeUpToEight(to, at, high < 100000000n ? high : high / 100000000n);
  if (high >= 100000000n) {
    store64(to, end, eightDigits(high % 100000000n) | ZEROS);
    end += 8;
  }
  store64(to, end, eightDigits(x % 100000000n) | ZEROS);
  return end + 8;
}

function countDigits(x: u64): int {
  let count = 17;
  for (let limit: u64 = 10000000000000000n; x < limit; limit /= 10n) count--;
  return count;
}

function beforeZeros(bytes: Uint8Array, end: int): int {
  "use inline";
  let i = end;
  while (i >= 8 && load64(bytes, i - 8) === ZEROS) i -= 8;
  while (bytes[i - 1] === 48) i--;
  return i;
}

function writeRareFloat(to: Uint8Array, from: usize, x: number): usize {
  "use noinline";
  if (x === 0 || x - x !== 0) {
    store32(to, from, x === 0 ? 48 : 0x6c6c756e);
    return x === 0 ? from + 1 : from + 4;
  }
  const d = shortest(x);
  const point = countDigits(d.digits) + d.exponent;
  to[from] = 45;
  const at = x < 0 ? from + 1 : from;
  if (point > 21 || point <= -6) {
    const end = beforeZeros(to, $writeWord(to, at + 1, d.digits));
    const mark = end === at + 2 ? at + 1 : end;
    to[at] = to[at + 1];
    to[at + 1] = 46;
    to[mark] = 101;
    to[mark + 1] = point > 0 ? 43 : 45;
    const exponent = Math.abs(point - 1);
    const count = exponent >= 100 ? 3 : exponent >= 10 ? 2 : 1;
    store64(to, mark + 2, (eightDigits(u64(exponent)) | ZEROS) >> u64(64 - count * 8));
    return mark + 2 + count;
  }
  if (point <= 0) {
    store64(to, at, 0x3030303030302e30n);
    return beforeZeros(to, $writeWord(to, at + 2 - point, d.digits));
  }
  if (d.exponent >= 0) {
    store64(to, $writeWord(to, at, d.digits), ZEROS);
    return at + point;
  }
  const end = beforeZeros(to, $writeWord(to, at + 1, d.digits));
  for (let i = at; i < at + point; i++) to[i] = to[i + 1];
  to[at + point] = 46;
  return end > at + point + 1 ? end : at + point;
}

/** One in each byte. */
function sixteenDigits(high: u64, low: u64): u8x16 {
  "use inline";
  const d = simd128();
  const eights = u64x2(high, low);
  const upper = shr(mulWide32(eights, splat64(d, 109951163n)), 40);
  const fours = as16(or(upper, shl(sub(eights, mulWide32(upper, splat64(d, 10000n))), 32)));
  const hundreds = shr(mulHigh16(fours, splat16(d, 5243)), 3);
  const twos = or(hundreds, as16(shl(as32(sub(fours, mul(hundreds, splat16(d, 100)))), 16)));
  const tens = mulHigh16(twos, splat16(d, 6554));
  return as8(or(tens, shl(sub(twos, mul(tens, splat16(d, 10))), 8)));
}

const COUNTING: Inline<Uint8Array, 32> = new Uint8Array(32);
for (let i = 0; i < 32; i++) COUNTING[i] = i;
const TEN: u64 = 0xa000000000000000n;
const HALF: u64 = 0x800000000000000n;

/**
 * As JSON has it. Returns where it ends. What follows may be overwritten, up to 48 bytes from `from`.
 * It does what `shortest` does with one product: half the interval is a part of the power, and both have 60 bits after the point.
 * What is too close to tell is left to that.
 */
export function putNumber<W>(d: Cpu<W>, to: Uint8Array, from: usize, x: number): usize {
  "use inline";
  requires(from + 48 <= to.length);
  const bits = P.$bitsOf(x);
  const exponent = (int(bits >> 52n) & 2047) - 1075;
  const k = Math.imul(exponent, 1262611) >> 22;
  const place = ((0 - k - LEAST_POWER) & 1023) * 2;
  const table = powers;
  if ((bits & 0xfffffffffffffn) === 0n || k < -21 || k > 4 || place + 1 >= table.length) return writeRareFloat(to, from, x);
  const shift = (exponent + log2OfTenTo(-k)) & 3;
  const high = table[place];
  const by = wrapU64(((bits & 0xfffffffffffffn) | HIDDEN) << u64(shift + 1));
  const carried = P.$mulHigh(table[place + 1], by);
  const fraction = wrapU64(high * by + carried);
  const whole = wrapU64(P.$mulHigh(high, by) + (fraction < carried ? 1n : 0n));
  const tenth = whole / 10n;
  const below = wrapU64(((whole - tenth * 10n) << 60n) | (fraction >> 4n));
  const half = high >> u64(4 - shift);
  const isClose = (a: u64, b: u64): boolean => wrapU64(a - b + 4n) <= 8n;
  if (isClose(below, half) || isClose(wrapU64(below + half), TEN) || isClose(fraction >> 4n, HALF)) return writeRareFloat(to, from, x);
  const isDown = below < half;
  const isUp = wrapU64(below + half) > TEN;
  const digits = isDown ? wrapU64(tenth * 10n) : isUp ? wrapU64(tenth * 10n + 10n) : wrapU64(whole + (fraction >> 63n));
  const isShort = digits < 10000000000000000n;
  const all = isShort ? wrapU64(digits * 10n) : digits;
  const point = isShort ? k + 16 : k + 17;
  const nine = all / 100000000n;
  const first = nine / 100000000n;
  const rest = sixteenDigits(wrapU64(nine - first * 100000000n), wrapU64(all - nine * 100000000n));
  const text = or(rest, splat8(simd128(), 48));
  to[from] = 45;
  const at = from + (low32(bits >> 63n) & 1);
  if (point <= 0 || point > 14) return otherPlaces(to, at, point, 48 | low32(first), rest);
  to[at] = 48 | low32(first);
  store(to, at + 1, text);
  store(to, at + point + 1, shuffle(text, load(simd128(), COUNTING, point - 1)));
  to[at + point] = 46;
  if (digits % 100n === 0n) return endOf(at, point, rest);
  return at + 18 - $bitOf(isShort) - ($bitOf(isDown) | $bitOf(isUp));
}

/** With the first one. */
function countOf(rest: u8x16): Int<0, 31> {
  "use inline";
  return (64 - P.$clz64(wrapU64((equalBits(rest, splat8(simd128(), 0)) ^ 0xffffn) << 1n) | 1n)) & 31;
}

/** What follows has to wait for this, so it is only asked if need be. */
function endOf(at: usize, point: Int<1, 14>, rest: u8x16): usize {
  "use noinline";
  const count = countOf(rest);
  return count > point ? at + count + 1 : at + point;
}

function otherPlaces(to: Uint8Array, at: usize, point: Int<-5, 21>, first: u32, rest: u8x16): usize {
  check(at + 47 <= to.length);
  const count = countOf(rest);
  const text = or(rest, splat8(simd128(), 48));
  if (point <= 0) {
    const after = at + (2 - point);
    store64(to, at, 0x3030303030302e30n);
    to[after] = first;
    store(to, after + 1, text);
    return after + count;
  }
  to[at] = first;
  store(to, at + 1, text);
  if (point >= count) {
    store64(to, at + 17, ZEROS);
    return at + point;
  }
  store(to, at + point + 1, shuffle(text, load(simd128(), COUNTING, (point - 1) & 15)));
  to[at + point] = 46;
  return at + count + 1;
}

export function $writeFloat(to: Uint8Array, from: int, x: number): int {
  "use noinline";
  return putNumber(simd128(), to, from, x);
}

/** Likewise. */
export function putInt(to: Uint8Array, at: usize, x: i32): usize {
  requires(at + 48 <= to.length);
  to[at] = 45;
  return $writeWord(to, x < 0 ? at + 1 : at, u64(Math.abs(x)));
}

export function putSmallInt(to: Uint8Array, at: usize, x: Int<0, 999999>): usize {
  "use inline";
  requires(at + 48 <= to.length);
  if (x < 1000) {
    store32(to, at, upToThree[x]);
    return at + 1 + (upToThree[x] >>> 24 & 3);
  }
  const first = upToThree[Math.trunc(x / 1000)];
  const next = at + 1 + (first >>> 24 & 3);
  store32(to, at, first);
  store32(to, next, upToThree[1000 + (x % 1000)]);
  return next + 3;
}

let lastScratch: Cache<Str8> = new Str8(64);

function ownScratch(): Str8 {
  if (!P.$isMine(lastScratch)) lastScratch = new Str8(64);
  return lastScratch;
}

export function $wordText(x: u64, negative: boolean): string {
  const scratch = ownScratch();
  scratch.chars[0] = 45;
  return $copyOf(scratch, negative ? 0 : 1, $writeWord(P.$bytesOf(scratch.chars), 1, x) - (negative ? 0 : 1));
}

const smallTexts: Fixed<string | null> = fixed<string | null>(1024, null);

export function $intText(x: int): string {
  if (x < 0 || x >= 1024) return $wordText(u64(Math.abs(x)), x < 0);
  const known = smallTexts[x];
  if (known !== null) return known;
  const made = $wordText(u64(x), false);
  if (!P.$isTask() && !P.$isOut()) smallTexts[x] = made;
  return made;
}

export function $floatText(x: number): string {
  if (Number.isSafeInteger(x)) return $intText(x as int);
  const scratch = ownScratch();
  if (x - x === 0) return $copyOf(scratch, 0, $writeFloat(P.$bytesOf(scratch.chars), 0, x));
  return x !== x ? "NaN" : x < 0 ? "-Infinity" : "Infinity";
}

/** `0.digits * 10 ** point` */
class Decimal implements Value {
  constructor(
    readonly digits: string,
    readonly point: int,
  ) {}

  /** To `count` digits, or to one more if there is a carry. A tie goes up. */
  rounded(count: int): string {
    if (count >= this.digits.length) return this.digits.padEnd(count, "0");
    if (count < 0) return "";
    if (this.digits.charCodeAt(count) < 53) return this.digits.slice(0, count);
    let i = count - 1;
    while (i >= 0 && this.digits.charCodeAt(i) === 57) i--;
    const head = i < 0 ? "1" : this.digits.slice(0, i) + $single(this.digits.charCodeAt(i) + 1);
    return head + "0".repeat(count - 1 - i);
  }

  toPrecision(count: int): Decimal {
    const digits = this.rounded(count);
    return new Decimal(digits.slice(0, count), this.point + digits.length - count);
  }

  exponential(): string {
    const head = this.digits.length === 1 ? this.digits : this.digits[0] + "." + this.digits.slice(1);
    return head + (this.point > 0 ? "e+" : "e-") + $intText(Math.abs(this.point - 1));
  }
}

function exactly(x: number): Decimal {
  if (x === 0) return new Decimal("0", 1);
  const b = new Binary(P.$bitsOf(x));
  const zeros = P.$ctz64(b.significand);
  const exponent = b.exponent + zeros;
  const a = naturalOf(b.significand >> u64(zeros));
  if (exponent >= 0) shiftLeft(a, exponent);
  else multiplyByFives(a, -exponent);
  const digits = naturalText(a, 10);
  return new Decimal(digits, digits.length + Math.min(exponent, 0));
}

/** The digits of the integer nearest to `x * 10 ** places`. */
function fixedDigits(x: number, places: int): string {
  const b = new Binary(P.$bitsOf(x));
  if (places <= 19 && b.exponent <= -128) return "0";
  if (places <= 19 && b.exponent < 0) {
    let scale: u64 = 1n;
    for (let i = 0; i < places; i++) scale = wrapU64(scale * 10n);
    const high = P.$mulHigh(b.significand, scale);
    const low = wrapU64(b.significand * scale);
    const shift = u64(-b.exponent - 1);
    if (shift >= 64n) return $wordText(wrapU64((high >> (shift - 64n)) + 1n) >> 1n, false);
    const twice = (low >> shift) | wrapU64(high << (64n - shift));
    if (high >> shift === 0n) return $wordText(wrapU64((twice >> 1n) + (twice & 1n)), false);
  }
  const d = exactly(x);
  return d.rounded(d.point + places);
}

function withPrecision(x: number, count: int): Decimal {
  const b = new Binary(P.$bitsOf(x));
  let point = (Math.imul(b.exponent + 52, 1262611) >> 22) + 1;
  if (count > 18 || point > 18 || count - point > 19) return exactly(x).toPrecision(count);
  if (point >= count) {
    const whole = fixedDigits(Math.trunc(x), 0);
    if (whole.length > count) return new Decimal(whole, whole.length).toPrecision(count);
    const nearest = fixedDigits(x, 0);
    return new Decimal(nearest.slice(0, count), nearest.length);
  }
  let digits = fixedDigits(x, count - point);
  if (digits.length > count) digits = fixedDigits(x, count - ++point);
  return new Decimal(digits.slice(0, count), point + digits.length - count);
}

export function $toFixed(x: number, places: int): string {
  if (!(Math.abs(x) < 1e21)) return $floatText(x);
  const digits = fixedDigits(x, places).padStart(places + 1, "0");
  const point = digits.length - places;
  return (x < 0 ? "-" : "") + (places === 0 ? digits : digits.slice(0, point) + "." + digits.slice(point));
}

export function $toExponential(x: number, places: int | undefined): string {
  if (x - x !== 0) return $floatText(x);
  const sign = x < 0 ? "-" : "";
  if (places !== undefined || x === 0) return sign + withPrecision(x, (places ?? 0) + 1).exponential();
  const d = shortest(x);
  const scratch = ownScratch();
  const end = $writeWord(P.$bytesOf(scratch.chars), 0, d.digits);
  return sign + new Decimal($copyOf(scratch, 0, beforeZeros(P.$bytesOf(scratch.chars), end)), end + d.exponent).exponential();
}

export function $toPrecision(x: number, count: int): string {
  if (x - x !== 0) return $floatText(x);
  const sign = x < 0 ? "-" : "";
  const d = withPrecision(x, count);
  if (d.point <= -6 || d.point > count) return sign + d.exponential();
  if (d.point === count) return sign + d.digits;
  if (d.point > 0) return sign + d.digits.slice(0, d.point) + "." + d.digits.slice(d.point);
  return sign + "0." + "0".repeat(-d.point) + d.digits;
}

/** `a + b > 2 ** (32 * words)` */
function exceedsOne(a: u32[], b: u32[], words: int): boolean {
  let carry: u64 = 0n;
  let fraction: u64 = 0n;
  for (let i = 0; i < words; i++) {
    carry = wrapU64(wordAt(a, i) + wordAt(b, i) + (carry >> 32n));
    fraction |= carry & 0xffffffffn;
  }
  return wrapU64(wordAt(b, words) + (carry >> 32n)) > (fraction === 0n ? 1n : 0n);
}

const ONE_ABOVE: u64 = 1n << 58n;
const POINT = 56;

/** The same in two words, of which the first six bits are before the point. */
function shortRadixText(significand: u64, bits: Int<1, 120>, radix: u64, negative: boolean): string {
  let whole = bits < 64 ? significand >> u64(bits & 63) : 0n;
  const fraction = bits < 64 ? wrapU64(significand - wrapU64(whole << u64(bits & 63))) : significand;
  const by = 122 - bits;
  let high = by >= 64 ? wrapU64(fraction << u64((by - 64) & 63)) : fraction >> u64((64 - by) & 63);
  let low = by >= 64 ? 0n : wrapU64(fraction << u64(by & 63));
  let gapHigh: u64 = by > 64 ? wrapU64(1n << u64((by - 65) & 63)) : 0n;
  let gapLow: u64 = by > 64 ? 0n : wrapU64(1n << u64((by - 1) & 63));
  const digits = new Uint8Array(POINT + 128);
  let end = POINT + 1;
  let odd = (whole & 1n) !== 0n;
  for (;;) {
    if (high > ONE_ABOVE >> 1n || (high === ONE_ABOVE >> 1n && (low !== 0n || odd))) {
      const sumLow = wrapU64(low + gapLow), sumHigh = wrapU64(high + wrapU64(gapHigh + (sumLow < low ? 1n : 0n)));
      if (sumHigh > ONE_ABOVE || (sumHigh === ONE_ABOVE && sumLow !== 0n)) {
        while (end > POINT + 1 && u64(digits[end - 1] + 1) === radix) end--;
        if (end > POINT + 1) digits[end - 1] = (digits[end - 1] + 1) & 63;
        else whole = wrapU64(whole + 1n);
        break;
      }
    } else if (high < gapHigh || (high === gapHigh && low < gapLow)) {
      break;
    }
    high = wrapU64(wrapU64(high * radix) + P.$mulHigh(low, radix));
    low = wrapU64(low * radix);
    gapHigh = wrapU64(wrapU64(gapHigh * radix) + P.$mulHigh(gapLow, radix));
    gapLow = wrapU64(gapLow * radix);
    const digit = low32(high >> 58n) & 63;
    high &= ONE_ABOVE - 1n;
    digits[end++] = digit;
    odd = (odd && (radix & 1n) !== 0n) !== ((digit & 1) !== 0);
  }
  let at = POINT;
  do {
    digits[--at] = low32(whole % radix) & 63;
    whole /= radix;
  } while (whole !== 0n);
  for (let i = at; i < end; i++) digits[i] = (digits[i] + (digits[i] < 10 ? 48 : 87)) & 255;
  digits[POINT] = 46;
  if (negative) digits[--at] = 45;
  return $fromLatin1(digits.subarray(at, end === POINT + 1 ? POINT : end));
}

/** Digits are produced until what is left is nearer than the next double on that side. */
export function $radixText(x: number, radix: u32): string {
  if (x - x !== 0) return $floatText(x);
  const sign = x < 0 ? "-" : "";
  const b = new Binary(P.$bitsOf(x));
  if (b.exponent < 0 && b.exponent >= -120 && !b.isUneven) return shortRadixText(b.significand, (0 - b.exponent) as Int<1, 120>, u64(radix), x < 0);
  if (b.exponent >= 0) {
    const all = naturalOf(b.significand);
    shiftLeft(all, b.exponent);
    return sign + naturalText(all, radix);
  }
  const bits = -b.exponent;
  let whole = b.significand >> u64(bits);
  const words = (bits + 33) >> 5;
  const rest = naturalOf(b.significand - wrapU64(whole << u64(bits)));
  const above: u32[] = [2];
  const below: u32[] = [b.isUneven ? 1 : 2];
  const half: u32[] = [1];
  shiftLeft(rest, words * 32 - bits);
  shiftLeft(above, words * 32 - bits - 2);
  shiftLeft(below, words * 32 - bits - 2);
  shiftLeft(half, words * 32 - 1);
  dropZeros(rest);
  const digits: u8[] = [];
  let odd = (whole & 1n) !== 0n;
  for (;;) {
    const side = order(rest, half);
    if (side > 0 || (side === 0 && odd)) {
      if (exceedsOne(rest, above, words)) {
        while (digits.length > 0 && digits[digits.length - 1] === radix - 1) digits.pop();
        if (digits.length > 0) digits[digits.length - 1]++;
        else whole++;
        break;
      }
    } else if (order(rest, below) < 0) {
      break;
    }
    multiplyAdd(rest, radix, 0);
    multiplyAdd(above, radix, 0);
    multiplyAdd(below, radix, 0);
    const digit = rest.length > words ? rest.pop()! : 0;
    digits.push(digit);
    odd = (odd && radix % 2 === 1) !== (digit % 2 === 1);
  }
  const head = sign + naturalText(naturalOf(whole), radix);
  return digits.length === 0 ? head : head + "." + $fromCodes(digits.map<u16>(d => DIGITS.charCodeAt(d)));
}

// ── from decimal ──

const UNSURE: u64 = 0x8000000000000000n;
const INFINITE: u64 = 0x7ff0000000000000n;

/**
 * The bits of the double nearest to `digits * 10 ** exponent`. The product is too small by less than a unit of its middle word. If that
 * could take it past the point halfway to the next double, the result is the lower one and has `UNSURE` set.
 */
function estimate(digits: u64, exponent: i32): u64 {
  const zeros = P.$clz64(digits);
  const w = wrapU64(digits << u64(zeros));
  const powerHigh = powers[2 * (exponent - LEAST_POWER)];
  const powerLow = powers[2 * (exponent - LEAST_POWER) + 1];
  const carried = P.$mulHigh(w, powerLow);
  const middle = wrapU64(w * powerHigh + carried);
  const high = wrapU64(P.$mulHigh(w, powerHigh) + (middle < carried ? 1n : 0n));
  const top = int(high >> 63n);
  const biased = 63 + top + log2OfTenTo(exponent) - zeros + 1023;
  if (biased >= 2047) return INFINITE;
  const dropped = 10 + top + Math.max(1 - biased, 0);
  if (dropped > 64) return 0n;
  const half = wrapU64(1n << u64(dropped - 1));
  const rest = high & wrapU64(half + half - 1n);
  const lower = wrapU64((u64(Math.max(biased - 1, 0)) << 52n) + (high >> u64(dropped)));
  if (exponent >= 0 && exponent <= 55) {
    const isTie = rest === half && (middle | wrapU64(w * powerLow)) === 0n;
    return wrapU64(lower + (isTie ? lower & 1n : rest >= half ? 1n : 0n));
  }
  if (rest >= half) return wrapU64(lower + 1n);
  return rest === half - 1n && middle === 0xffffffffffffffffn ? lower | UNSURE : lower;
}

/** `lower` or the double above it, by all the digits in `from..to`. The first that is not zero has the weight `10 ** first`. */
function settled(lower: u64, s: string, from: int, to: int, first: int): u64 {
  "use noinline";
  const value: u32[] = [];
  let exponent = first + 1;
  for (let i = from; i < to; i++) {
    const digit = s.charCodeAt(i) - 48;
    if (digit < 0 || (digit === 0 && (value.length === 0 || first - exponent >= 800))) continue;
    multiplyAdd(value, 10, digit);
    exponent--;
    if (first - exponent > 800) break;
  }
  const b = new Binary(lower);
  const halfway = naturalOf(b.significand * 2n + 1n);
  if (exponent >= 0) multiplyByFives(value, exponent);
  else multiplyByFives(halfway, -exponent);
  const twos = exponent - b.exponent + 1;
  if (twos >= 0) shiftLeft(value, twos);
  else shiftLeft(halfway, -twos);
  const side = order(value, halfway);
  return lower + (side > 0 ? 1n : side === 0 ? lower & 1n : 0n);
}

const TENS = [1, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18, 1e19, 1e20, 1e21, 1e22];

/** -1 unless all eight bytes are digits. Each step joins neighbors. */
export function $valueOfDigits(x: u64): i32 {
  "use inline";
  if (((x & 0xf0f0f0f0f0f0f0f0n) | ((wrapU64(x + 0x0606060606060606n) & 0xf0f0f0f0f0f0f0f0n) >> 4n)) !== 0x3333333333333333n) return -1;
  const twos = wrapU64((x & 0x0f0f0f0f0f0f0f0fn) * 2561n) >> 8n;
  const fours = wrapU64((twos & 0x00ff00ff00ff00ffn) * 6553601n) >> 16n;
  return int(wrapU64((fours & 0x0000ffff0000ffffn) * 42949672960001n) >> 32n) | 0;
}

function nearest(digits: u64, exponent: int, isExact: boolean, s: string, from: int, to: int): number {
  if (digits === 0n || exponent < LEAST_POWER) return 0;
  if (exponent > 308) return Infinity;
  if (powers.length === 0) makePowers();
  const bits = estimate(digits, exponent);
  if (bits < UNSURE && (isExact || bits === estimate(digits + 1n, exponent))) return P.$floatOf(bits);
  return P.$floatOf(settled(bits & (UNSURE - 1n), s, from, to, exponent + $wordText(digits, false).length - 1));
}

/** The last digit in `from..to` has the weight `10 ** last`. */
function ofManyDigits(s: string, from: int, to: int, last: int): number {
  "use noinline";
  let digits: u64 = 0n;
  let exponent = last;
  let isExact = true;
  for (let i = from; i < to; i++) {
    const digit = s.charCodeAt(i) - 48;
    if (digit < 0) continue;
    if (digits < 1000000000000000000n) {
      digits = digits * 10n + u64(digit);
    } else {
      isExact &&= digit === 0;
      exponent++;
    }
  }
  return nearest(digits, exponent, isExact, s, from, to);
}

function parseUnits<S extends Str8 | Str16>(s: S, from: int, to: int, whole: boolean): number {
  check(from >= 0 && to <= s.length);
  let digits: u64 = 0n;
  let i = from;
  for (; i < to && (s.chars[i] ^ 48) < 10; i++) digits = wrapU64(digits * 10n + u64(s.chars[i] ^ 48));
  let count = i - from;
  let exponent = 0;
  if (i < to && s.chars[i] === 46) {
    const first = ++i;
    if (s instanceof Str8) {
      for (; i + 8 <= to && s.eightDigits(i) >= 0; i += 8) digits = wrapU64(digits * 100000000n + u64(s.eightDigits(i)));
    }
    for (; i < to && (s.chars[i] ^ 48) < 10; i++) digits = wrapU64(digits * 10n + u64(s.chars[i] ^ 48));
    count += i - first;
    exponent = first - i;
  }
  if (count === 0) return NaN;
  const end = i;
  if (i + 1 < to && (s.chars[i] | 32) === 101) {
    const sign = s.chars[i + 1];
    const first = sign === 43 || sign === 45 ? i + 2 : i + 1;
    let given = 0;
    let j = first;
    for (; j < to && (s.chars[j] ^ 48) < 10; j++) given = Math.min(given * 10 + (s.chars[j] ^ 48), 1e11);
    if (j > first) i = j;
    exponent += sign === 45 ? -given : given;
  }
  if (whole && i < to) return NaN;
  if (count > 19) return ofManyDigits(s, from, end, exponent);
  if (digits > 9007199254740992n || exponent < -22 || exponent > 22) return nearest(digits, exponent, true, s, from, end);
  return exponent < 0 ? P.$toFloat(digits) / TENS[-exponent] : P.$toFloat(digits) * TENS[exponent];
}

/** The decimal literal without a sign at `from`. NaN if there is none, or if it is to be all of `from..to` and is not. */
export function $parseDecimal(s: string, from: int, to: int, whole: boolean): number {
  check(from >= 0 && to <= s.length);
  const base = $baseOf(s);
  const start = $startOf(s);
  return base instanceof Str8 ? parseUnits(base, start + from, start + to, whole) : parseUnits(base, start + from, start + to, whole);
}

export function $decimalOfBytes(s: Str8, from: int, to: int): number {
  return parseUnits(s, from, to, true);
}

function longDecimal(digits: u64, exponent: int): number {
  if (powers.length === 0) makePowers();
  const bits = digits === 0n || exponent < LEAST_POWER || exponent > 308 ? UNSURE : estimate(digits, exponent);
  if (bits < UNSURE) return P.$floatOf(bits);
  const text = $wordText(digits, false);
  return nearest(digits, exponent, true, text, 0, text.length);
}

export function decimalOf(digits: u64, exponent: int): number {
  if (digits > 9007199254740992n || exponent < -22 || exponent > 22) return longDecimal(digits, exponent);
  return exponent < 0 ? P.$toFloat(digits) / TENS[-exponent] : P.$toFloat(digits) * TENS[exponent];
}

/** One product is enough, unless the bits that are dropped could carry into the others. */
export function fractionOf(digits: u64, places: Int<1, 19>): number {
  "use inline";
  if (digits < 1000000000000000n) return P.$toFloat(digits) / TENS[places];
  const table = powers;
  const place = (0 - LEAST_POWER - places) * 2;
  if (place >= table.length) return decimalOf(digits, 0 - places);
  const zeros = P.$clz64(digits) & 63;
  const high = P.$mulHigh(wrapU64(digits << u64(zeros)), table[place]);
  if ((high & 511n) === 511n) return decimalOf(digits, 0 - places);
  const top = low32(high >> 63n) & 1;
  const biased = 1085 + top + log2OfTenTo(0 - places) - zeros;
  return P.$floatOf(wrapU64((u64(biased & 2047) << 52n) + (((high >> u64(9 + top)) + 1n) >> 1n)));
}

export function decimalAt(s: string, from: int, to: int): number {
  return $parseDecimal(s, from, to, true);
}

export function $digitValue(c: int): int {
  return c >= 48 && c <= 57 ? c - 48 : (c | 32) >= 97 && (c | 32) <= 122 ? (c | 32) - 87 : 99;
}

function longInteger(s: string, from: int, to: int, radix: u32): number {
  "use noinline";
  if (radix === 10) return $parseDecimal(s, from, to, true);
  const a: u32[] = [];
  for (let i = from; i < to; i++) {
    multiplyAdd(a, radix, $digitValue(s.charCodeAt(i)));
    if (a.length > 32) return Infinity;
  }
  const below = Math.max(bitLength(a) - 64, 0);
  let top = bitsFrom(a, below);
  for (let i = 0; i < below; i += 32) if (i + 32 <= below ? a[i >> 5] !== 0 : a[i >> 5] << (32 - (below & 31)) !== 0) top |= 1n;
  return P.$toFloat(top) * P.$floatOf(u64(1023 + below) << 52n);
}

/** Like `$parseDecimal`, for digits only. */
export function $parseDigits(s: string, from: int, to: int, radix: u32, whole: boolean): number {
  let value: number = 0;
  let i = from;
  for (; i < to; i++) {
    const digit = $digitValue(s.charCodeAt(i));
    if (digit >= radix) break;
    value = value * radix + digit;
  }
  if (i === from || (whole && i < to)) return NaN;
  return value < 9007199254740992 ? value : longInteger(s, from, i, radix);
}
