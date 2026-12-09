"use dough";
"use on demand";
// What inflate looks the next bits up in. The first bit is the highest of an index, which puts the codewords in order.
import {
  add,
  and,
  andNot,
  bitOf,
  choose,
  ctz64,
  eq,
  gtSigned,
  int,
  max8,
  splat8,
  wrapU64,
  load,
  load32,
  permute32,
  requires,
  shl,
  shr,
  splat32,
  store,
  u64,
  withAvx2,
  zipHigh,
  zipLow,
  willWrite,
} from "dough";
import type { Cpu } from "dough";
import { distanceBits, leastDistance, leastLength, lengthBits } from "./codes.ts";

/**
 * From the lowest bit on, an entry has how many bits of the stream it stands for (6 bits), how many bytes it writes (6), what it is (2), where the table
 * for the next one starts (2), and literals or a number (16). That is twice the least value plus how many there are, of which the last bits pick one.
 * With none of these, it has the distance of a match, less one.
 */
export const enum Entry {
  OneByte = 0x40,
  Literals = 0x1000,
  /** The end of the block if it has a number. `LongDistance` has it too. */
  Stop = 0x2000,
  End = 0x12000,
  /** The number is added to what the next writes. */
  Length = 0x4000,
  /** It takes the first bits of a codeword that has more than the index. */
  Long = 0x8000,
  LongDistance = 0xc000,
  Link = 0xc000,
}
export const LITERALS = 0;
export const DISTANCES = 16;
/** In bytes: four tables, for what a symbol starts with, for distances, and for the rest of long codewords of both */
export const ENTRIES = 65536;
const UNUSED = Entry.Stop | 1;
export type Bits = Int<9, 12>;

const REVERSED: Inline<Uint16Array, 4096> = new Uint16Array(4096);
for (let i = 1; i < 4096; i++) REVERSED[i] = (REVERSED[i >> 1] >> 1) | ((i & 1) << 11);

function numbered(least: u16, bits: Int<0, 13>): u32 {
  return (((2 * least + (1 << bits)) << 16) | bits) >>> 0;
}

/** Without the bits of the codeword. Distances follow the others. */
const SYMBOLS: Inline<Uint32Array, 320> = new Uint32Array(320);
for (let i = 0; i < 256; i++) SYMBOLS[i] = (i << 16) | Entry.Literals | Entry.OneByte;
for (let i = 0; i < 29; i++) SYMBOLS[257 + i] = numbered(leastLength(i) - 3, lengthBits(i)) | Entry.Length;
for (let i = 0; i < 30; i++) SYMBOLS[288 + i] = numbered(leastDistance(i) - 1, distanceBits(i)) | (3 * Entry.OneByte);
for (const i of [286, 287, 318, 319]) SYMBOLS[i] = Entry.Stop;
SYMBOLS[256] = Entry.End;
const PAIRS: Inline<Uint32Array, 16> = new Uint32Array(16);
for (let i = 0; i < 16; i++) PAIRS[i] = i >> 1;

/** Lists that run into one another have too many codewords for a code. */
function startOf(list: Int<0, 31>): Int<0, 3100> {
  return list === 0 ? 3100 : list <= 8 ? 1 << list : list < DISTANCES ? 512 + (list - 9) * 288 : 2560 + (list - DISTANCES) * 32;
}

const TURNED: Inline<Uint8Array, 128> = new Uint8Array(128);
for (let i = 0; i < 128; i++) TURNED[i] = REVERSED[i] >> 5;
/** How many of 128 entries a codeword has, in the bytes for longer ones and in the lowest, whose sum may spill into the next */
const IN_FRONT: Inline<BigUint64Array, 8> = new BigUint64Array(8);
for (let length = 1; length < 8; length++)
  for (let longer = length + 1; longer <= 8; longer++) IN_FRONT[length] |= u64(128 >> length) << u64(8 * (longer & 7));
const starts: PerThread<Inline<Uint8Array, 32>> = new Uint8Array(32);
const keys: PerThread<Inline<Uint8Array, 32>> = new Uint8Array(32);

/**
 * By the next bits as they are in the stream, for `size` values of them: the length of a codeword above its symbol.
 * Whether the lengths, which have three bits each, make a code.
 */
export function buildPrecode<W extends Width, N extends Exact<int>>(
  d: Cpu<W>, lengths: u64, into: Inline<Uint8Array, 128>, size: N,
): boolean {
  let next = 0n;
  for (let symbol = 0; symbol < 19; symbol++) next = wrapU64(next + IN_FRONT[int((lengths >> u64(3 * symbol)) & 7n)]);
  if (lengths === 0n) into.fill(1 << 5);
  if ((next & 0xffffn) !== 128n) return lengths === 0n;
  let used = 0;
  for (let symbol = 0; symbol < 19; symbol++) {
    const length = int((lengths >> u64(3 * symbol)) & 7n);
    starts[used & 31] = int((next >> u64(8 * length)) & 255n);
    keys[used & 31] = (length << 5) | symbol;
    next = wrapU64(next + (u64((128 >> length) & 127) << u64(8 * length)));
    used += bitOf(length !== 0);
  }
  for (const half of [0, 64] as const) {
    if (half !== 0 && 4 * d.bytes >= size) break;
    const zero = splat8(d, 0);
    let greatest: [U8<W>, U8<W>, U8<W>, U8<W>] = [zero, zero, zero, zero];
    for (let i = 0; i < used; i++) {
      const key = splat8(d, keys[i & 31]),
        start = splat8(d, starts[i & 31]);
      greatest = greatest.map((it, k) =>
        k * d.bytes < size ? max8(it, andNot(key, gtSigned(start, load(d, TURNED, half + k * d.bytes)))) : it,
      ) as [U8<W>, U8<W>, U8<W>, U8<W>];
    }
    for (const k of [0, 1, 2, 3] as const) if (k * d.bytes < size) store(into, half + k * d.bytes, greatest[k]);
  }
  return true;
}

/** `bits` start where the entry does. */
export function numberOf(entry: u32, bits: u64): u16 {
  "use inline";
  const high = entry >>> 16;
  const extra = ctz64(u64(high | 0x10000)) & 15;
  return ((high & (high - 1)) >>> 1) + (int((bits >> u64((entry - extra) & 63)) & 8191n) & ((1 << extra) - 1));
}

/** For both codes and each length, the entries of the symbols with a codeword of it */
const lists: PerThread<Inline<Uint32Array, 4096>> = new Uint32Array(4096);
const ends: PerThread<Inline<Uint16Array, 32>> = new Uint16Array(32);
/** With 15 bits, the first codeword of each length */
const firsts: PerThread<Inline<Uint16Array, 33>> = new Uint16Array(33);
/** From `1 << n` on, what `n` bits stand for: what a second literal adds to an entry, and a distance. */
const seconds: PerThread<Inline<Uint32Array, 2080>> = new Uint32Array(2080);
const far: PerThread<Inline<Uint32Array, 2080>> = new Uint32Array(2080);
const MOST_LEFT = 10;
/** How many bytes of input */
const WORTH_PAIRS = 600;

export function clearCodes(): void {
  for (let list = 0; list < 32; list++) ends[list] = startOf(list);
}

export function addSymbol(list: Int<0, 31>, symbol: Int<0, 319>): void {
  "use inline";
  const end = ends[list];
  lists[end & 4095] = SYMBOLS[symbol];
  ends[list] = end + 1;
}

function count(list: Int<0, 31>): Int<0, 511> {
  return (ends[list] - startOf(list)) & 511;
}

/** Whether the lengths make a code. One that has a single codeword or none may leave some unused. */
function number(code: Int<0, 16>): boolean {
  let used = 0;
  for (let length = 1; length < 16; length++) {
    firsts[code + length] = Math.min(used, 32768);
    used += count(code + length) << (15 - length);
  }
  firsts[code + 16] = Math.min(used, 32768);
  return used === 32768 || used === 0 || (used === 16384 && count(code + 1) === 1);
}

/** What is wrong with the lengths, or "" */
export function checkCodes(): string {
  return !number(LITERALS) ? "invalid literal/lengths set" : !number(DISTANCES) ? "invalid distances set" : "";
}

/** How many bits all codewords that are longer than `bits` start with */
function common(code: Int<0, 16>, bits: Bits): Int<0, 12> {
  return Math.min(Math.max(Math.clz32(32767 - firsts[code + bits + 1]) - 17, 0), bits);
}

function isEnough(code: Int<0, 16>, bits: Bits): boolean {
  return firsts[code + Math.min(bits + common(code, bits) + 1, 16)] === firsts[code + 16];
}

/** Another bit makes one entry of two more often, and takes longer to set up. */
function bestBits(input: Int<0, 65536>): Bits {
  const share = (length: Int<1, 12>): u32 => (count(length) << (12 - length)) >>> 0;
  let best: Bits = 9;
  let gain = 0;
  let most = 0;
  for (let bits = 10; bits <= 12 && input << 4 > 1 << bits; bits++) {
    let saved = share(bits) * 4096 - (bits === 12 ? 1 << 21 : 0);
    for (let length = 1; length < bits; length++) saved += ((share(length) & 8191) * (share(bits - length) & 8191)) >> 1;
    gain += Math.trunc((Math.min(saved, 1 << 26) * input) / (1 << 20)) - (1 << (bits - 1));
    if (gain > most) best = bits;
    most = Math.max(most, gain);
  }
  return best;
}

/** It may go up to 15 entries too far. */
function repeat<W extends Width>(d: Cpu<W>, entries: Uint8Array, at: Int<0, 16384>, times: int, entry: u32): void {
  "use inline";
  for (let i = at; i < at + times && i < 16384; i += d.bytes >> 2) store(entries, 4 * i, splat32(d, entry));
}

function fillLevels<W extends Width>(
  d: Cpu<W>,
  levels: Inline<Uint32Array, 2080>,
  code: Int<0, 16>,
  most: int,
  nothing: u32,
  entry: (listed: U32<W>) => U32<W>,
): void {
  "use inline";
  const lanes = d.bytes >> 2;
  const more = withAvx2(d);
  levels[1] = nothing;
  for (let n = 1; n <= most && n <= MOST_LEFT; n++) {
    const size = 1 << n;
    for (let i = 0; i < size; i += 2 * lanes) {
      const half = load(d, levels, ((size + i) >> 1) & 1023);
      const at = (size + i) & 2047;
      store(levels, at, more === null ? zipLow(half, half) : permute32(more, half, load(d, PAIRS, 0)));
      store(
        levels,
        at + lanes,
        more === null ? zipHigh(half, half) : permute32(more, half, add(load(d, PAIRS, 0), splat32(d, lanes >> 1))),
      );
    }
    const first = size + (firsts[code + n] >> (15 - n));
    const listed = count(code + n);
    if (listed === 0) continue;
    for (let i = 0; i < listed; i += lanes)
      store(levels, (first + i) & 2047, entry(add(load(d, lists, startOf(code + n) + i), splat32(d, n))));
    for (let i = first + listed; i < first + listed + lanes; i += lanes) store(levels, i & 2047, splat32(d, nothing));
  }
}

/** Each of the codewords with so many bits by itself, without the first `skipped` */
function putSingles<W extends Width>(
  d: Cpu<W>,
  entries: Uint8Array,
  table: Int<0, 12288>,
  bits: Bits,
  code: Int<0, 16>,
  from: int,
  to: int,
  skipped: Int<0, 12>,
): void {
  "use inline";
  for (let n = Math.max(from, 1); n <= to && n < 16; n++) {
    const times = 1 << ((bits + skipped - n) & 15);
    let at = ((firsts[code + n] << skipped) & 32767) >> (15 - bits);
    for (let i = startOf(code + n); i < ends[code + n]; i++, at += times)
      repeat(d, entries, table + (at & 4095), times, (lists[i & 4095] + n - skipped) >>> 0);
  }
}

/** What stands for the codewords that are too long */
function linkTo(table: Entry, bits: Bits, code: Int<0, 16>): u32 {
  return firsts[code + bits + 1] === firsts[code + 16] ? UNUSED : table | common(code, bits) | (code === DISTANCES ? Entry.Stop : 0);
}

function putPairs<W extends Width>(d: Cpu<W>, entries: Uint8Array, bits: Bits, n: Int<1, 12>): void {
  "use inline";
  const times = 1 << (bits - n);
  let at = firsts[n] >> (15 - bits);
  for (let i = startOf(n); i < ends[n]; i++, at += times) {
    const first = (lists[i & 4095] + n) >>> 0;
    const extra = (first & Entry.Link) === 0 ? 0 : ((first & 63) - n) & 7;
    const part = times >> extra;
    if (part > 1 << MOST_LEFT || part < 2 || (first & Entry.Stop) !== 0 || (extra > 0 && first >>> 17 > 60)) {
      repeat(d, entries, at & 4095, times, first);
    } else if ((first & Entry.Literals) !== 0) {
      for (let k = 0; k < times; k += d.bytes >> 2)
        store(entries, 4 * ((at + k) & 4095), add(load(d, seconds, (times + k) & 2047), splat32(d, first)));
    } else {
      const least = ((first >>> 16) & ((first >>> 16) - 1)) >>> 1;
      for (let more = 0; more < 1 << extra; more++) {
        const length = least + (REVERSED[more & 7] >> (12 - extra));
        const alone = splat32(d, (((2 * length + 1) << 16) | (first & 0xffff)) >>> 0);
        const added = splat32(d, length > 60 ? 0 : length * Entry.OneByte + (first & 63));
        for (let k = 0; k < part; k += d.bytes >> 2) {
          const second = load(d, far, (part + k) & 2047);
          const fits = eq(and(second, splat32(d, Entry.Link | Entry.Stop)), splat32(d, length > 60 ? 1 : 0));
          store(entries, 4 * ((at + more * part + k) & 4095), choose(fits, add(second, added), alone));
        }
      }
    }
  }
}

/** The literals that have most of the code, with codewords of one length */
export const USUAL: PerThread<Inline<Uint8Array, 256>> = new Uint8Array(256);
/** By the next 10 bits as they are in the stream: a literal above the length of its codeword, or 0 */
export const SINGLES: PerThread<Inline<Uint16Array, 1024>> = new Uint16Array(1024);
/** Of 256 */
const USUAL_SHARE = 232;

function literalsWith(length: Int<1, 15>): Int<0, 511> {
  let n = count(length);
  while (n > 0 && (lists[(startOf(length) + n - 1) & 4095] & Entry.Literals) === 0) n--;
  return n;
}

/** From the lowest byte on: the length, the first codeword and how many follow it, or 0 */
function findUsual(): u32 {
  let length = 1;
  while (length <= 8 && count(length) << (8 - length) < USUAL_SHARE) length++;
  if (length > 8 || literalsWith(length) << (8 - length) < USUAL_SHARE) return 0;
  const last = (literalsWith(length) - 1) & 255;
  for (let i = 0; i <= last; i++) USUAL[i] = (lists[(startOf(length) + i) & 4095] >>> 16) & 255;
  SINGLES[0] = 0;
  for (let n = 1; n <= 10; n++) {
    SINGLES.copyWithin(1 << (n - 1), 0, 1 << (n - 1));
    const first = firsts[n] >> (15 - n);
    for (let i = literalsWith(n) - 1; i >= 0; i--)
      SINGLES[(REVERSED[(first + i) & 4095] >> (12 - n)) & 1023] = ((lists[(startOf(n) + i) & 4095] >>> 8) & 0xff00) | n;
  }
  return (length | ((firsts[length] >> (15 - length)) << 8) | (last << 16)) >>> 0;
}

/** Of 32768 */
function shareOfLiterals(): int {
  let share = 0;
  for (let n = 1; n < 16; n++) share += literalsWith(n) << (15 - n);
  return share;
}

export class Tables implements Value {
  usual: u32 = 0;
  private longestFirst: Int<0, 10> = 0;
  hasFewMatches = false;
  bits: Bits = 9;
  /** Whether all links lead somewhere */
  isLinked = false;
  /** How many bits 16 entries stand for, on average */
  rate: u16 = 0;

  /** After `checkCodes`. `likely` is how much input is going to be decoded with them. */
  build<W extends Width>(d: Cpu<W>, entries: Uint8Array, likely: Int<0, 65536>): void {
    requires(entries.length >= ENTRIES + 64);
    willWrite(entries);
    this.usual = likely >= WORTH_PAIRS && withAvx2(d) !== null ? findUsual() : 0;
    this.hasFewMatches = likely >= WORTH_PAIRS && shareOfLiterals() > 30000;
    const input = this.usual !== 0 ? 0 : likely;
    let bits = input < WORTH_PAIRS ? 9 : bestBits(input);
    while (bits < 12 && !(isEnough(LITERALS, bits) && isEnough(DISTANCES, bits))) bits++;
    const size = 1 << bits;
    this.bits = bits;
    this.isLinked = isEnough(LITERALS, bits) && isEnough(DISTANCES, bits);
    let shortest = 1;
    while (shortest < bits && count(shortest) === 0) shortest++;
    this.longestFirst = input < WORTH_PAIRS ? 0 : Math.min(bits - shortest, MOST_LEFT);
    const isLiteral = (listed: U32<W>): U32<W> => eq(and(listed, splat32(d, Entry.Literals)), splat32(d, Entry.Literals));
    if (input < WORTH_PAIRS) putSingles(d, entries, 0, bits, LITERALS, 1, bits, 0);
    else {
      fillLevels(d, seconds, LITERALS, bits - shortest, 0, listed =>
        and(isLiteral(listed), add(shl(shr(listed, 16), 24), and(listed, splat32(d, 0xfff)))),
      );
      fillLevels(d, far, DISTANCES, bits - shortest, UNUSED, listed => listed);
      for (let n = shortest; n <= bits; n++) putPairs(d, entries, bits, n);
    }
    const known = firsts[bits + 1] >> (15 - bits);
    repeat(d, entries, known & 4095, size - known, linkTo(Entry.Long, bits, LITERALS));
    putSingles(d, entries, Entry.Length >> 2, bits, DISTANCES, 1, bits, 0);
    const near = firsts[DISTANCES + bits + 1] >> (15 - bits);
    repeat(d, entries, (Entry.Length >> 2) + (near & 4095), size - near, linkTo(Entry.LongDistance, bits, DISTANCES));
    if (this.isLinked) putSingles(d, entries, Entry.Long >> 2, bits, LITERALS, bits + 1, 15, common(LITERALS, bits));
    if (this.isLinked) putSingles(d, entries, Entry.LongDistance >> 2, bits, DISTANCES, bits + 1, 15, common(DISTANCES, bits));
    let sum = 0;
    for (let i = 0; i < 32; i++) sum += load32(entries, 4 * ((((i * 2 + 1) << bits) >> 6) & 4095)) & 63;
    this.rate = (sum >> 1) & 0xffff;
  }

  /** For the first of the two literals of `entry`, if it has so many bits of `word`, whose highest bit is the next */
  firstOf(entry: u32, bits: int, word: u64): u32 {
    "use inline";
    if ((entry & (Entry.Literals | Entry.OneByte)) !== Entry.Literals || bits < 1 || bits > this.longestFirst) return entry;
    const alone = seconds[((1 << bits) + int((word >> u64(64 - bits)) & 1023n)) & 2047];
    return (alone & 63) === bits ? ((entry & 0xff0000) | Entry.Literals | Entry.OneByte | bits) >>> 0 : entry;
  }

  /** `bits` are as they are in the stream. */
  lookUp(entries: Uint8Array, table: Int<0, 49152>, bits: u64): u32 {
    "use inline";
    requires(entries.length >= ENTRIES);
    return load32(entries, table + 4 * ((REVERSED[int(bits & 4095n)] & 4095) >> (12 - this.bits)));
  }
}

/** An entry for the first symbol alone, however long its codeword */
export function search(code: Int<0, 16>, bits: u64): u32 {
  "use noinline";
  const word = ((REVERSED[int(bits & 4095n)] << 3) | (REVERSED[int(bits >> 12n) & 7] >> 9)) & 32767;
  for (let n = 1; n < 16; n++) {
    if (word < firsts[code + n + 1]) return (lists[(startOf(code + n) + ((word - firsts[code + n]) >> (15 - n))) & 4095] + n) >>> 0;
  }
  return UNUSED;
}
