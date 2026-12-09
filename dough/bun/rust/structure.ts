// Where the tokens of JSON and of XML are, 64 units at a time. For what tools/from-rust/exact makes.
import { add, compress32, splat32, storeU32s, withAvx3 } from "dough";
import { and, as16, as8, bitOf, ch, check, ctz64, equalBits, lastingOf, load, loadBlock, or, popcount64, shr, shuffle, splat8, subarray, u64, wideFor, widest, wrapU64 } from "dough";
import type { Cpu } from "dough";
import type { Bytes } from "./bytes.ts";
import { Vec, vecOf } from "./vec.ts";

const JSON_CLASSES = new Uint8Array([
  0x50, 0x40, 0x40, 0x40, 0x40, 0x40, 0x40, 0x60, 0x40, 0x48, 0x4c, 0x41, 0x42, 0x49, 0x40, 0x60, 0x48, 0x40, 0x32, 0x04, 0, 1, 0, 1, 0, 0,
  0, 0, 0, 0, 0, 0,
]);
const XML_CLASSES = new Uint8Array([
  0x03, 0x03, 0x13, 0x03, 0x03, 0x03, 0x07, 0x13, 0x03, 0x0a, 0x0a, 0x03, 0x43, 0x23, 0x83, 0x03, 0x09, 0x02, 0x14, 0xe0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0,
]);
const ALL: u64 = 0xffffffffffffffffn;
const EVEN: u64 = 0x5555555555555555n;

const not = (x: u64): u64 => wrapU64(~x);
const up = (x: u64, by: int): u64 => wrapU64(x << u64(by));
const validOf = (left: usize): u64 => (left < 64 ? up(1n, left) - 1n : ALL);

function classesOf<W extends Width>(d: Cpu<W>, table: Uint8Array, v: U8<W>): U8<W> {
  "use inline";
  const low = splat8(d, 15);
  return and(shuffle(loadBlock(d, table, 0), and(v, low)), shuffle(loadBlock(d, table, 16), and(as8(shr(as16(v), 4)), low)));
}

function without<W extends Width>(d: Cpu<W>, classes: U8<W>, bits: u8): u64 {
  "use inline";
  return equalBits(and(classes, splat8(d, bits)), splat8(d, 0));
}

/** The last block, filled up */
function padded(input: Bytes, at: usize, filler: u8): Bytes {
  const block: Bytes = new Uint8Array(64);
  block.fill(filler);
  block.set(input.subarray(at));
  return block;
}

function emit(out: Lasting<u32[]>, count: usize, bits: u64, base: usize): usize {
  "use inline";
  const to = subarray(out, count, count + 64), many = popcount64(bits), first = base >>> 0;
  check(to.length >= 64);
  let left = bits;
  for (let n = 0; n < many && n <= 56; n += 8) {
    for (const i of [0, 1, 2, 3, 4, 5, 6, 7] as const) {
      to[n + i] = (first + ctz64(left)) >>> 0;
      left &= wrapU64(left - 1n);
    }
  }
  return count + many;
}

const NUMBERS: Inline<Uint32Array, 16> = new Uint32Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);

function emitAtOnce<W extends Width>(d: Cpu<W, "avx3">, out: Lasting<u32[]>, count: usize, bits: u64, base: usize): usize {
  "use inline";
  const to = subarray(out, count, count + 64);
  check(to.length >= 64);
  for (const i of [0, 16, 32, 48] as const) {
    const before = popcount64(bits & (up(1n, i) - 1n));
    storeU32s(d, to, Math.min(before, i), compress32(d, add(load(d, NUMBERS, 0), splat32(d, (base + i) >>> 0)), (bits >> u64(i)) & 0xffffn));
  }
  return count + popcount64(bits);
}

function indexJson<W extends Width>(
  d: Cpu<W>,
  input: Bytes,
  base: usize,
  out: Lasting<u32[]>,
  dirty: Lasting<u64[]>,
  state: Lasting<u64[]>,
): [usize, u32] {
  let [wasEscaped, wasInString, wasScalar] = [state[0], state[1], state[2]];
  let slashes: u64 = 0n;
  let controls: u64 = 0n;
  let dirt: u64 = 0n;
  let count: usize = 0;
  for (let at = 0; at < input.length; at += 64) {
    const block = at + 64 <= input.length ? input.subarray(at, at + 64) : padded(input, at, 0);
    const valid = validOf(input.length - at);
    let slash: u64 = 0n;
    let quote: u64 = 0n;
    let noOperator: u64 = 0n;
    let plain: u64 = 0n;
    let usual: u64 = 0n;
    let noControl: u64 = 0n;
    for (let i = 0; i < 64; i += d.bytes) {
      const v = load(d, block, i);
      const classes = classesOf(d, JSON_CLASSES, v);
      slash |= up(equalBits(v, splat8(d, ch("\\"))), i);
      quote |= up(equalBits(v, splat8(d, ch('"'))), i);
      noOperator |= up(without(d, classes, 0x07), i);
      plain |= up(without(d, classes, 0x1f), i);
      usual |= up(without(d, classes, 0x20), i);
      noControl |= up(without(d, classes, 0x40), i);
    }
    let escaped = wasEscaped;
    wasEscaped = 0n;
    if (slash !== 0n) {
      const free = slash & not(escaped);
      const follows = up(free, 1) | escaped;
      const sum = wrapU64((free & not(EVEN) & not(follows)) + free);
      wasEscaped = u64(bitOf(sum < free));
      escaped = (EVEN ^ up(sum, 1)) & follows;
    }
    const quotes = quote & not(escaped);
    let inString = quotes;
    for (const by of [1, 2, 4, 8, 16, 32]) inString ^= up(inString, by);
    inString ^= wasInString;
    wasInString = wrapU64(0n - (inString >> 63n));
    const inside = inString & valid;
    slashes |= slash & inside;
    controls |= not(noControl) & inside;
    dirt |= up(u64(bitOf(((slash | not(noControl)) & inside) !== 0n)), (at >> 6) & 63);
    if (((at >> 6) & 63) === 63 || at + 64 >= input.length) {
      dirty[at >> 12] = dirt;
      dirt = 0n;
    }
    if ((not(usual | inString) & valid) !== 0n) return [0, 8];
    const scalar = plain & not(inString | quotes);
    const starts = scalar & not(up(scalar, 1) | wasScalar);
    wasScalar = scalar >> 63n;
    const found = (not(noOperator | inString) | quotes | starts) & valid, more = withAvx3(d);
    count = more !== null && d.bytes === 64 ? emitAtOnce(more, out, count, found, base + at) : emit(out, count, found, base + at);
  }
  state[0] = wasEscaped;
  state[1] = wasInString;
  state[2] = wasScalar;
  return [count, bitOf(slashes !== 0n) | (bitOf(controls !== 0n) << 1)];
}

let window: PerThread<Lasting<u32[]> | null> = null;

/** For one document after the other */
export function indexWindow(least: usize): Pinned<Vec<u32>> {
  if (window === null || window.length < least) window = lastingOf<u32>(least, 0);
  const it = vecOf<u32>(window);
  it.length = 0;
  return it;
}

/** How many places it has written, and what it has come across */
export const jsonIndex = (input: Bytes, base: usize, out: Lasting<u32[]>, dirty: Lasting<u64[]>, state: Lasting<u64[]>): [usize, u32] =>
  wideFor(input.length, d => indexJson(d, input, base, out, dirty, state));

/** What matters in a block, and whether it ends in a tag */
function markup<W extends Width>(d: Cpu<W>, block: Bytes, carry: u64): [u64, u64] {
  "use inline";
  let noLess: u64 = 0n;
  let run: u64 = 0n;
  let notAlways: u64 = 0n;
  let notInTags: u64 = 0n;
  for (let i = 0; i < 64; i += d.bytes) {
    const classes = classesOf(d, XML_CLASSES, load(d, block, i));
    noLess |= up(without(d, classes, 0x40), i);
    run |= up(without(d, classes, 0x80), i);
    notAlways |= up(without(d, classes, 0x07), i);
    notInTags |= up(without(d, classes, 0x38), i);
  }
  const first = wrapU64((not(noLess) & run) + run);
  const sum = wrapU64(first + carry);
  return [not(noLess & run & notAlways) | (not(notInTags) & ((sum ^ run) | not(noLess))), u64(bitOf(first < run || sum < first))];
}

function indexXml<W extends Width>(d: Cpu<W>, input: Bytes, base: usize, out: Lasting<u32[]>, state: Lasting<u64[]>): usize {
  let [carry, wasEf, wasBf] = [state[0], state[1], state[2]];
  let count: usize = 0;
  for (let at = 0; at < input.length; at += 64) {
    const block = at + 64 <= input.length ? input.subarray(at, at + 64) : padded(input, at, 32);
    let ef: u64 = 0n;
    let bf: u64 = 0n;
    let last: u64 = 0n;
    for (let i = 0; i < 64; i += d.bytes) {
      const v = load(d, block, i);
      ef |= up(equalBits(v, splat8(d, 0xef)), i);
      bf |= up(equalBits(v, splat8(d, 0xbf)), i);
      last |= up(equalBits(or(v, splat8(d, 1)), splat8(d, 0xbf)), i);
    }
    const noCharacter = last & (up(bf, 1) | (wasBf >> 63n)) & (up(ef, 2) | (wasEf >> 62n));
    const found = markup(d, block, carry);
    [carry, wasEf, wasBf] = [found[1], ef, bf];
    count = emit(out, count, (found[0] | noCharacter) & validOf(input.length - at), base + at);
  }
  state[0] = carry;
  state[1] = wasEf;
  state[2] = wasBf;
  return count;
}

export const xmlIndex = (input: Bytes, base: usize, out: Lasting<u32[]>, state: Lasting<u64[]>): usize =>
  widest(d => indexXml(d, input, base, out, state));

function indexXml16<W extends Width>(d: Cpu<W>, input: Lasting<u16[]>, base: usize, out: Lasting<u32[]>, state: Lasting<u64[]>): usize {
  let [carry, wasLead] = [state[0], state[1]];
  let count: usize = 0;
  const block: Bytes = new Uint8Array(64);
  for (let at = 0; at < input.length; at += 64) {
    let noCharacter: u64 = 0n;
    let lead: u64 = 0n;
    let trail: u64 = 0n;
    for (let i = 0; i < 64; i++) {
      const unit = at + i < input.length ? input[at + i] : 32;
      block[i] = unit > 255 ? 255 : unit;
      if (unit < 0xd800) continue;
      noCharacter |= up(u64(bitOf(unit >= 0xfffe)), i);
      lead |= up(u64(bitOf(unit < 0xdc00)), i);
      trail |= up(u64(bitOf(unit >> 10 === 0xdc00 >> 10)), i);
    }
    const lone = (trail & not(up(lead, 1) | wasLead)) | (lead & not(trail >> 1n) & (ALL >> 1n));
    if (wasLead !== 0n && (trail & 1n) === 0n) out[count++] = (base + at - 1) >>> 0;
    const found = markup(d, block, carry);
    [carry, wasLead] = [found[1], lead >> 63n];
    count = emit(out, count, (found[0] | noCharacter | lone) & validOf(input.length - at), base + at);
  }
  state[0] = carry;
  state[1] = wasLead;
  return count;
}

export const xmlIndex16 = (input: Lasting<u16[]>, base: usize, out: Lasting<u32[]>, state: Lasting<u64[]>): usize =>
  widest(d => indexXml16(d, input, base, out, state));
