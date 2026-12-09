"use dough";
import { flat, ifNarrow, int, latin1, makeLatin1, Narrow, store64, swap64, u64, wrapU64 } from "dough";
import { ALL_ONES, divideRow, Divisor, mulRow, Scratch } from "./digits.ts";
import { addBigs, BIG_ZERO, bigOfDigit, divideBigs, JSBigInt, MAX_BIGINT_BITS, MAX_STRING_LENGTH, multiplyBigs } from "./index.ts";
import { throwRange, tooBig } from "./index.ts";

const SPLIT_TO_PRINT = 24;
const SPLIT_TO_PARSE = 48;
const SYMBOLS = "0123456789abcdefghijklmnopqrstuvwxyz";

/** As many characters as fit in one digit. */
class Chunk {
  readonly chars: Int<1, 64>;
  /** `radix ** chars` */
  readonly base: u64;
  readonly divisor: Divisor;
  /** `base ** 2 ** i` */
  private readonly powers: JSBigInt[] = [];

  constructor(readonly radix: int) {
    let chars = 1;
    let base = u64(radix);
    for (; base <= ALL_ONES / u64(radix); chars++) base *= u64(radix);
    this.chars = chars;
    this.base = base;
    this.divisor = new Divisor(base);
  }

  power(i: int): JSBigInt {
    if (this.powers.length === 0) this.powers.push(bigOfDigit(this.base, false));
    while (this.powers.length <= i) this.powers.push(multiplyBigs(this.powers.at(-1)!, this.powers.at(-1)!));
    return this.powers[i];
  }

  forget(): void {
    this.powers.length = Math.min(this.powers.length, 12);
  }
}

let decimal: Chunk | null = null;

/** The one for decimals keeps its first powers. */
function withChunk<T>(radix: int, use: (chunk: Chunk) => T): T {
  const chunk = radix === 10 ? (decimal ??= new Chunk(10)) : new Chunk(radix);
  const result = use(chunk);
  chunk.forget();
  return result;
}

function bitsPerChar(radix: int): int {
  return (radix & (radix - 1)) === 0 ? 31 - Math.clz32(radix) : 0;
}

/** The characters of `x`, up to `end`. Returns where they start. */
function printDigit(out: Uint8Array, end: int, x: u64, radix: int): int {
  let at = end;
  let rest = x;
  if (radix === 10) for (; rest !== 0n; rest /= 10n) out[--at] = 48 + int(rest % 10n);
  else for (; rest !== 0n; rest /= u64(radix)) out[--at] = SYMBOLS.charCodeAt(int(rest % u64(radix)));
  return at;
}

const scratch = new Scratch();

/** `out` is filled with zeros. */
function print(out: Uint8Array, end: int, a: JSBigInt, chunk: Chunk): int {
  if (a.size >= SPLIT_TO_PRINT) {
    const level = 30 - Math.clz32(a.size);
    const parts = divideBigs(a, chunk.power(level));
    print(out, end, parts.rest, chunk);
    return print(out, end - (chunk.chars << level), parts.quotient, chunk);
  }
  if (a.size === 0) return end;
  const by = chunk.divisor;
  let rest = scratch.take(a.size);
  rest.copy(a.used());
  let at = end;
  while (rest.length > 1) {
    printDigit(out, at, divideRow(rest, rest, by), chunk.radix);
    at -= chunk.chars;
    if (rest.get(rest.length - 1) === 0n) rest = rest.part(0, rest.length - 1);
  }
  const last = rest.get(0);
  if (last < chunk.base) return printDigit(out, at, last, chunk.radix);
  printDigit(out, at, last % chunk.base, chunk.radix);
  return printDigit(out, at - chunk.chars, last / chunk.base, chunk.radix);
}

/** The characters for 32 bits */
function eightSixteenths(x: u64): u64 {
  const halves = (x | wrapU64(x << 16n)) & 0x0000ffff0000ffffn, bytes = (halves | wrapU64(halves << 8n)) & 0x00ff00ff00ff00ffn;
  const values = swap64((bytes | wrapU64(bytes << 4n)) & 0x0f0f0f0f0f0f0f0fn);
  return wrapU64(values + 0x3030303030303030n + ((wrapU64(values + 0x0606060606060606n) >> 4n) & 0x0101010101010101n) * 0x27n);
}

/** The characters for 8 bits */
function eightBits(x: u64): u64 {
  const each = wrapU64(x * 0x0101010101010101n) & 0x0102040810204080n;
  return ((wrapU64(each + 0x7f7f7f7f7f7f7f7fn) >> 7n) & 0x0101010101010101n) | 0x3030303030303030n;
}

function printBits(out: Uint8Array, a: JSBigInt, bits: int): void {
  const mask = u64((1 << bits) - 1), all = a.bitLength();
  let at = out.length, bit = 0;
  const rest = (): u64 => a.digits[bit >>> 6] >> u64(bit & 63);
  for (; bits === 4 && bit + 32 <= all; bit += 32) store64(out, (at -= 8), eightSixteenths(rest() & 0xffffffffn));
  for (; bits === 1 && bit + 8 <= all; bit += 8) store64(out, (at -= 8), eightBits(rest() & 0xffn));
  for (; bit < all; bit += bits) {
    const i = bit >>> 6;
    const from = bit & 63;
    let x = a.digits[i] >> u64(from);
    if (from + bits > 64 && i + 1 < a.size) x |= wrapU64(a.digits[i + 1] << u64(64 - from));
    out[--at] = SYMBOLS.charCodeAt(int(x & mask));
  }
  if (a.isNegative) out[0] = 45;
}

function inBits(a: JSBigInt, bits: int): string {
  const length = Math.trunc((a.bitLength() + bits - 1) / bits) + a.sign;
  if (length > MAX_STRING_LENGTH) throwRange("Out of memory");
  return makeLatin1(length, out => printBits(out, a, bits));
}

export function bigToString(a: JSBigInt, radix: int): string {
  if (a.size === 0) return "0";
  if (radix === 10 && a.size === 1 && a.digits[0] <= 9007199254740991n) return String(a.isNegative ? -int(a.digits[0]) : int(a.digits[0]));
  const bits = bitsPerChar(radix);
  if (bits > 0) return inBits(a, bits);
  const most = int(Math.ceil(a.bitLength() / Math.log2(radix))) + 2;
  if (most > MAX_STRING_LENGTH) throwRange("Out of memory");
  const out = new Uint8Array(most);
  out.fill(48);
  let start: int;
  if (a.size === 1) start = printDigit(out, out.length, a.digits[0], radix);
  else start = withChunk(radix, chunk => print(out, out.length, a, chunk));
  if (a.isNegative) out[--start] = 45;
  return latin1(out.subarray(start));
}

function valueOfChar(c: int): int {
  return c >= 48 && c <= 57 ? c - 48 : (c | 32) >= 97 && (c | 32) <= 102 ? (c | 32) - 87 : 99;
}

/** What eight hexadecimal digits spell, or more than 32 bits. */
function valueOfEight(x: u64): u64 {
  const ones = 0x0101010101010101n, letters = (x >> 6n) & ones;
  const values = (x & 0x0f0f0f0f0f0f0f0fn) + wrapU64(letters * 9n);
  const spelt = wrapU64(values + 0x3030303030303030n + ((wrapU64(values + 0x0606060606060606n) >> 4n) & ones) * 0x27n);
  if (spelt !== (x | wrapU64(letters << 5n)) || (values & 0x1010101010101010n) !== 0n) return ALL_ONES;
  const twos = (wrapU64(values << 4n) | (values >> 8n)) & 0x00ff00ff00ff00ffn;
  const fours = (wrapU64(twos << 8n) | (twos >> 16n)) & 0x0000ffff0000ffffn;
  return (wrapU64(fours << 16n) | (fours >> 32n)) & 0xffffffffn;
}

/** As many whole digits as there are at the end of `begin..end`. Returns how many, or -1. */
function parseSixteens(units: Narrow, begin: int, end: int, r: JSBigInt): int {
  let i = 0;
  for (let at = end - 16; at >= begin; at -= 16) {
    const high = valueOfEight(units.eight(at)), low = valueOfEight(units.eight(at + 8));
    if ((high | low) === ALL_ONES) return -1;
    r.digits[i++] = wrapU64(high << 32n) | low;
  }
  return i;
}

function parseBits(s: string, from: int, bits: int): JSBigInt | null {
  let start = from;
  while (start < s.length && s.charCodeAt(start) === 48) start++;
  if ((s.length - start - 1) * bits >= MAX_BIGINT_BITS) tooBig();
  const r = new JSBigInt(((s.length - start) * bits + 63) >>> 6);
  const done = bits === 4 ? ifNarrow<int>(s, (units, begin) => parseSixteens(units, begin + start, begin + s.length, r), () => 0) : 0;
  if (done < 0) return null;
  let bit = done * 64;
  for (let i = s.length - 1 - done * 16; i >= start; i--, bit += bits) {
    const value = valueOfChar(s.charCodeAt(i));
    if (value >> bits !== 0) return null;
    r.digits[bit >>> 6] |= wrapU64(u64(value) << u64(bit & 63));
    if ((bit & 63) + bits > 64) r.digits[(bit >>> 6) + 1] = u64(value >> (64 - (bit & 63)));
  }
  return s.length > from ? r.settled(false) : null;
}

/** The number whose digits in the base of the chunk are `parts[from..to)`, the most significant first. */
function joined(parts: u64[], from: int, to: int, chunk: Chunk): JSBigInt {
  if (to - from >= SPLIT_TO_PARSE) {
    const level = 31 - Math.clz32(to - from - 1);
    const middle = to - (1 << level);
    return addBigs(multiplyBigs(joined(parts, from, middle, chunk), chunk.power(level)), joined(parts, middle, to, chunk));
  }
  const r = new JSBigInt(to - from);
  const all = r.all();
  for (let i = from; i < to; i++) r.digits[i - from] = mulRow(all, all.part(0, i - from), chunk.base, parts[i]);
  return r.settled(false);
}

function parseDecimal(s: string, from: int, negative: boolean): JSBigInt | null {
  if (s.length === from) return null;
  let start = from;
  while (start < s.length && s.charCodeAt(start) === 48) start++;
  if ((s.length - start - 1) * 3.32 > MAX_BIGINT_BITS) tooBig();
  const parts: u64[] = [];
  for (let i = start, end = start + ((s.length - start + 18) % 19) + 1; i < s.length; end += 19) {
    let part = 0n;
    for (; i < end; i++) {
      const value = s.charCodeAt(i) - 48;
      if (value < 0 || value > 9) return null;
      part = wrapU64(part * 10n + u64(value));
    }
    if (s.length - start <= 19) return bigOfDigit(part, negative);
    parts.push(part);
  }
  return withChunk(10, chunk => joined(parts, 0, parts.length, chunk)).settled(negative);
}

function parse(s: string): JSBigInt | null {
  const first = s.charCodeAt(0);
  if (first === 48 && s.length > 1) {
    const c = s.charCodeAt(1) | 32;
    if (c === 120 || c === 111 || c === 98) return parseBits(s, 2, c === 120 ? 4 : c === 111 ? 3 : 1);
  }
  return parseDecimal(s, first === 43 || first === 45 ? 1 : 0, first === 45);
}

/** The digits of a literal, without the `n`. */
export function parseBigInt(literal: string): JSBigInt {
  return parse(literal)!;
}

/** `StringToBigInt`: null if it is none. */
export function bigFromString(s: string): JSBigInt | null {
  const text = flat(s.trim());
  return text.length === 0 ? BIG_ZERO : parse(text);
}
