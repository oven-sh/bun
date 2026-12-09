"use dough";
"use on demand";
// Loops over the units that strings lend, of either width.
import * as V from "dough";
import { ctz64, load64, low64, mulWide, popcount64, shr128, store64, u64, withKeptUnits, wrapU64 } from "dough";
import type { Cpu } from "dough";
import { behindLast, everyByte, first, fitting } from "./alike.ts";
import { random64 } from "./system.ts";

export type Units = Uint8Array | Uint16Array;
const NEWLINE = 10;

export function withBoth<R>(a: string, b: string, run: <A extends Units, B extends Units>(a: A, b: B) => R): R {
  "use inline";
  return withKeptUnits<R>(
    a,
    x => withKeptUnits<R>(b, y => run(x, y), y => run(x, y)),
    x => withKeptUnits<R>(b, y => run(x, y), y => run(x, y)),
  );
}

export function withEither<R>(text: string, run: <T extends Units>(text: T) => R): R {
  "use inline";
  return withKeptUnits<R>(text, it => run(it), it => run(it));
}

/** Of as many units as a vector has bytes, the first half or the second */
function half<W extends Width, T extends Units>(d: Cpu<W>, text: T, at: usize, isSecond: boolean): U16<W> {
  "use inline";
  if (text instanceof Uint16Array) return V.load(d, text, isSecond ? at + (d.bytes >> 1) : at);
  const bytes = V.load(d, text as Uint8Array, at);
  return isSecond ? V.widenHigh8(bytes) : V.widenLow8(bytes);
}

/** What is above a byte becomes 255. */
export function asBytes<W extends Width, T extends Units>(d: Cpu<W>, text: T, at: usize): U8<W> {
  "use inline";
  if (text instanceof Uint8Array) return V.load(d, text, at);
  const most = V.splat16(d, 255);
  return V.unzip64(V.pack16(V.min16(half(d, text, at, false), most), V.min16(half(d, text, at, true), most)));
}

export function areBytes<W extends Width, T extends Units>(d: Cpu<W>, text: T, at: usize): boolean {
  "use inline";
  return text instanceof Uint8Array || V.isZero(V.shr(V.or(half(d, text, at, false), half(d, text, at, true)), 8));
}

function unlike<W extends Width, X extends Units, Y extends Units>(d: Cpu<W>, x: X, i: usize, y: Y, j: usize): u64 {
  "use inline";
  if (x instanceof Uint8Array && y instanceof Uint8Array) return V.equalBits(V.load(d, x, i), V.load(d, y, j)) ^ everyByte(d);
  const one = V.splat16(d, 1), low = V.xor(half(d, x, i, false), half(d, y, j, false));
  const high = V.xor(half(d, x, i, true), half(d, y, j, true));
  return V.equalBits(V.unzip64(V.pack16(V.min16(low, one), V.min16(high, one))), V.splat8(d, 1));
}

function alikeFar<X extends Units, Y extends Units>(x: X, i: usize, y: Y, j: usize, count: usize): usize {
  "use noinline";
  return fitting(count, d => first(count, d.bytes, 0, at => unlike(d, x, i + at, y, j + at), at => x[i + at] !== y[j + at]));
}

/** How many units are alike from `i` and `j` on, of `count` at most */
export function alike<X extends Units, Y extends Units>(x: X, i: usize, y: Y, j: usize, count: usize): usize {
  "use inline";
  if (i + 16 > x.length || j + 16 > y.length) return alikeFar(x, i, y, j, count);
  const near = ctz64(unlike(V.simd128(), x, i, y, j) | 0x10000n);
  return near < 16 || count <= 16 ? Math.min(near, count) : alikeFar(x, i, y, j, count);
}

/** The same for the last `count` */
export function alikeAtEnd<X extends Units, Y extends Units>(x: X, y: Y, count: usize): usize {
  const i = x.length - count, j = y.length - count;
  return fitting(count, d => behindLast(count, d.bytes, 0, at => unlike(d, x, i + at, y, j + at), at => x[i + at] !== y[j + at]));
}

function newlines<W extends Width, T extends Units>(d: Cpu<W>, text: T, at: usize): u64 {
  "use inline";
  return V.equalBits(asBytes(d, text, at), V.splat8(d, NEWLINE));
}

/** Behind the first newline from `from` on, or the end */
export function lineEnd<T extends Units>(text: T, from: usize): usize {
  const count = text.length - from;
  const found = fitting(count, d => first(count, d.bytes, 0, at => newlines(d, text, from + at), at => text[from + at] === NEWLINE));
  return Math.min(from + found + 1, text.length);
}

/** Behind the last newline before `end` */
export function lineStart<T extends Units>(text: T, end: usize): usize {
  return end - fitting(end, d => behindLast(end, d.bytes, 0, at => newlines(d, text, at), at => text[at] === NEWLINE));
}

export function countNewlines<T extends Units>(text: T, from: usize, to: usize): usize {
  return fitting(to - from, d => {
    let count: usize = 0, at = from;
    for (; at + d.bytes <= to; at += d.bytes) count += popcount64(newlines(d, text, at));
    if (at - from >= d.bytes) return count + (at < to ? popcount64(newlines(d, text, to - d.bytes) >> u64((at + d.bytes - to) & 63)) : 0);
    for (; at < to; at++) count += text[at] === NEWLINE ? 1 : 0;
    return count;
  });
}

/** `found` gets the place behind each newline. */
export function eachLineEnd<T extends Units>(text: T, from: usize, to: usize, found: (end: usize) => void): void {
  "use inline";
  let at = V.widest<usize>(d => {
    let block = from;
    for (; block + d.bytes <= to; block += d.bytes)
      for (let bits = newlines(d, text, block); bits !== 0n; bits &= wrapU64(bits - 1n)) found(block + ctz64(bits) + 1);
    return block;
  });
  for (; at < to; at++) if (text[at] === NEWLINE) found(at + 1);
}

export const isHigh = (unit: u16): boolean => (unit & 0xfc00) === 0xd800;
export const isLow = (unit: u16): boolean => (unit & 0xfc00) === 0xdc00;

export function countPairs<T extends Units>(text: T, from: usize, to: usize): usize {
  if (text instanceof Uint8Array) return 0;
  return fitting(to - from, d => {
    const bits = V.splat16(d, 0xfc00);
    const are = (at: usize, kind: u16) => V.eq(V.and(V.load(d, text as Uint16Array, at), bits), V.splat16(d, kind));
    let count: usize = 0, at = from;
    for (; at + (d.bytes >> 1) < to; at += d.bytes >> 1)
      count += popcount64(V.topBits(V.as8(V.and(are(at, 0xd800), are(at + 1, 0xdc00))))) >> 1;
    for (; at + 1 < to; at++) count += isHigh(text[at]) && isLow(text[at + 1]) ? 1 : 0;
    return count;
  });
}

/** Two keys that nobody knows, what keeps the first bytes of a vector, and room for the end of a text */
const tools: Inline<Uint8Array, 64> = new Uint8Array(64);

/** Before the first `hashOf` */
export function drawKeys(): void {
  if (tools[16] === 255) return;
  store64(tools, 0, random64());
  store64(tools, 8, random64());
  tools.fill(255, 16, 32);
}

function folded(a: u64, b: u64): u64 {
  "use inline";
  const product = mulWide(a, b);
  return low64(product) ^ shr128(product, 64);
}

function lastBlock<T extends Units, K extends Exact<boolean>>(text: T, from: usize, to: usize, isWide: K): u8x16 {
  "use noinline";
  tools.fill(0, 48);
  for (let i = 0; from + i < to; i++) {
    tools[48 + (isWide ? 2 * i : i)] = isWide ? text[from + i] : Math.min(text[from + i], 255);
    if (isWide) tools[49 + 2 * i] = text[from + i] >> 8;
  }
  return V.load(V.simd128(), tools, 48);
}

/** If it `isWide`, it is the same for both widths. */
export function hashOf<T extends Units, K extends Exact<boolean>>(text: T, from: usize, to: usize, isWide: K): u64 {
  "use inline";
  const d = V.simd128(), step = isWide ? 8 : 16, reach = isWide && text instanceof Uint16Array ? 8 : 16, key = load64(tools, 8);
  const block = (at: usize): u8x16 => (isWide ? V.as8(half(d, text, at, false)) : asBytes(d, text, at));
  const mixed = (hash: u64, it: u8x16): u64 => folded(V.lane(V.as64(it), 0) ^ hash, V.lane(V.as64(it), 1) ^ key);
  let hash = load64(tools, 0) ^ u64(to - from), other = hash ^ key, at = from;
  for (; at + 32 < to; at += 2 * step) [hash, other] = [mixed(hash, block(at)), mixed(other, block(at + step))];
  hash ^= wrapU64(other << 1n);
  for (; at + step < to && at + reach <= text.length; at += step) hash = mixed(hash, block(at));
  if (at + step < to) [hash, at] = [mixed(hash, lastBlock(text, at, at + step, isWide)), at + step];
  if (at + reach > text.length) return mixed(hash, lastBlock(text, at, to, isWide));
  return mixed(hash, V.and(block(at), V.load(d, tools, (32 - (isWide ? 2 : 1) * (to - at)) & 63)));
}
