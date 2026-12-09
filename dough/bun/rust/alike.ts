"use dough";
// How far texts are alike, and other loops over their units that Rust leaves to the vectorizer.
import * as V from "dough";
import { clz64, ctz64, popcount64 } from "dough";
import type { Cpu } from "dough";
import type { Buf } from "./buf.ts";
import type { Bytes } from "./bytes.ts";

type Units = Lasting<u16[]>;

export function fitting<R>(count: usize, run: <W extends Width = 128>(d: Cpu<W>) => R): R {
  "use inline";
  return count < 64 ? run(V.simd128()) : V.widest(run);
}

export function everyByte<W extends Width>(d: Cpu<W>): u64 {
  "use inline";
  return d.bytes === 64 ? 0xffffffffffffffffn : d.bytes === 32 ? 0xffffffffn : 0xffffn;
}

/**
 * The first place below `count` that `bits` has a bit for, or `count`. It looks at `step` places from `at` on, with `1 << shift` bits for
 * each. `is` looks at one.
 */
export function first(count: usize, step: u8, shift: 0 | 1, bits: (at: usize) => u64, is: (at: usize) => boolean): usize {
  "use inline";
  let at: usize = 0;
  for (; at + step <= count; at += step) {
    const found = bits(at);
    if (found !== 0n) return at + (ctz64(found) >> shift);
  }
  if (at > 0) return Math.min(count - step + (ctz64(bits(count - step)) >> shift), count);
  while (at < count && !is(at)) at++;
  return at;
}

/** How many places are behind the last such */
export function behindLast(count: usize, step: u8, shift: 0 | 1, bits: (at: usize) => u64, is: (at: usize) => boolean): usize {
  "use inline";
  let end = count;
  for (; end >= step; end -= step) {
    const found = bits(end - step);
    if (found !== 0n) return count - (end - step) - 1 - ((63 - clz64(found)) >> shift);
  }
  while (end > 0 && !is(end - 1)) end--;
  return count - end;
}

export function sameHead(a: Bytes, b: Bytes): usize {
  const count = Math.min(a.length, b.length);
  return fitting(count, d =>
    first(count, d.bytes, 0, at => V.equalBits(V.load(d, a, at), V.load(d, b, at)) ^ everyByte(d), at => a[at] !== b[at]),
  );
}

export function sameTail(one: Bytes, other: Bytes): usize {
  const count = Math.min(one.length, other.length), a = one.subarray(one.length - count), b = other.subarray(other.length - count);
  return fitting(count, d =>
    behindLast(count, d.bytes, 0, at => V.equalBits(V.load(d, a, at), V.load(d, b, at)) ^ everyByte(d), at => a[at] !== b[at]),
  );
}

/** Two bits for each lane */
function unlike<W extends Width>(d: Cpu<W>, a: U16<W>, b: U16<W>): u64 {
  "use inline";
  return V.topBits(V.as8(V.eq(a, b))) ^ everyByte(d);
}

export function sameHeadOfUnits(a: Units, b: Units): usize {
  const count = Math.min(a.length, b.length);
  return fitting(count, d =>
    first(count, d.bytes >> 1, 1, at => unlike(d, V.loadU16s(d, a, at), V.loadU16s(d, b, at)), at => a[at] !== b[at]),
  );
}

export function sameTailOfUnits(a: Units, b: Units): usize {
  const count = Math.min(a.length, b.length), x = a.length - count, y = b.length - count;
  return fitting(count, d => {
    const bits = (at: usize): u64 => unlike(d, V.loadU16s(d, a, x + at), V.loadU16s(d, b, y + at));
    return behindLast(count, d.bytes >> 1, 1, bits, at => a[x + at] !== b[y + at]);
  });
}

export function areSameUnits(a: Units, b: Units): boolean {
  "use inline";
  return a.length === b.length && sameHeadOfUnits(a, b) === a.length;
}

/** One bit for each. What is above a byte differs from all of them. */
function unlikeAcross<W extends Width>(d: Cpu<W>, a: Bytes, x: usize, b: Units, y: usize): u64 {
  "use inline";
  const bytes = V.load(d, a, x), low = V.xor(V.widenLow8(bytes), V.loadU16s(d, b, y));
  const high = V.xor(V.widenHigh8(bytes), V.loadU16s(d, b, y + (d.bytes >> 1))), one = V.splat16(d, 1);
  return V.equalBits(V.unzip64(V.pack16(V.min16(low, one), V.min16(high, one))), V.splat8(d, 1));
}

export function sameHeadAcross(a: Bytes, b: Units): usize {
  const count = Math.min(a.length, b.length);
  return fitting(count, d => first(count, d.bytes, 0, at => unlikeAcross(d, a, at, b, at), at => a[at] !== b[at]));
}

export function sameTailAcross(a: Bytes, b: Units): usize {
  const count = Math.min(a.length, b.length), x = a.length - count, y = b.length - count;
  return fitting(count, d => behindLast(count, d.bytes, 0, at => unlikeAcross(d, a, x + at, b, y + at), at => a[x + at] !== b[y + at]));
}

function holding<W extends Width>(d: Cpu<W>, units: Units, at: usize, unit: u16): u64 {
  "use inline";
  return V.topBits(V.as8(V.eq(V.loadU16s(d, units, at), V.splat16(d, unit))));
}

export function indexOfUnit(units: Units, unit: u16): usize | null {
  const at = fitting(units.length, d => first(units.length, d.bytes >> 1, 1, at => holding(d, units, at, unit), at => units[at] === unit));
  return at < units.length ? at : null;
}

export function lastIndexOfUnit(units: Units, unit: u16): usize | null {
  const count = units.length;
  const behind = fitting(count, d => behindLast(count, d.bytes >> 1, 1, at => holding(d, units, at, unit), at => units[at] === unit));
  return behind < count ? count - 1 - behind : null;
}

export function countUnit(units: Units, unit: u16): usize {
  return fitting(units.length, d => {
    let twice: usize = 0, at: usize = 0;
    for (; at + (d.bytes >> 1) <= units.length; at += d.bytes >> 1) twice += popcount64(holding(d, units, at, unit));
    for (; at < units.length; at++) if (units[at] === unit) twice += 2;
    return Math.trunc(twice / 2);
  });
}

/** `make` gives what goes to `at` from the end of `out` on, for as many as a vector has bytes. */
function pushAll<W extends Width>(d: Cpu<W>, out: Pinned<Buf>, count: usize, make: (at: usize) => U8<W>, one: (at: usize) => u8): void {
  "use inline";
  out.reserve(count);
  const to = out.room.subarray(out.length, out.length + count);
  let at: usize = 0;
  for (; at + d.bytes <= count; at += d.bytes) V.store(to, at, make(at));
  if (at > 0) V.store(to, count - d.bytes, make(count - d.bytes));
  else for (; at < count; at++) to[at] = one(at);
  out.length += count;
}

function lower<W extends Width>(d: Cpu<W>, some: U8<W>): U8<W> {
  "use inline";
  const within = (least: u8, more: u8): U8<W> => V.eq(V.subSaturated(V.sub(some, V.splat8(d, least)), V.splat8(d, more)), V.splat8(d, 0));
  return V.or(some, V.and(V.or(within(65, 25), V.andNot(within(0xc0, 30), V.eq(some, V.splat8(d, 0xd7)))), V.splat8(d, 32)));
}

export function pushLowerLatin1(text: Uint8Array, out: Pinned<Buf>): void {
  const one = (c: u8): u8 => ((c >= 65 && c <= 90) || (c >= 0xc0 && c <= 0xde && c !== 0xd7) ? c | 32 : c);
  fitting(text.length, d => pushAll(d, out, text.length, at => lower(d, V.load(d, text, at)), at => one(text[at])));
}

function narrowed<W extends Width>(d: Cpu<W>, units: Units, at: usize): U8<W> {
  "use inline";
  const most = V.splat16(d, 255);
  return V.unzip64(V.pack16(V.min16(V.loadU16s(d, units, at), most), V.min16(V.loadU16s(d, units, at + (d.bytes >> 1)), most)));
}

/** What is above a byte becomes 255. */
export function pushNarrowed(units: Units, out: Pinned<Buf>): void {
  fitting(units.length, d => pushAll(d, out, units.length, at => narrowed(d, units, at), at => Math.min(units[at], 255)));
}
