import { $bytesOf, $bytesOfUnits, $ctz64 } from "./primitives.ts";
import { and, as16, as8, Cpu, eq, isZero, load, or, shr, shuffle, simd128, simd256, splat16, splat8, topBits } from "./simd.ts";
import { equalBits, loadPart, repeat, sameBits, simd512, u32x4, xor } from "./simd.ts";

// All of this counts in bytes. `unit` is how many of them make a code unit. A probe has a mask, and above it the value to find.
const NEAR = 64;
const FEW = 6;
let wide = simd256();
let widest = simd512();

export function $lookAtProcessor(): void {
  wide = simd256();
  widest = simd512();
}

class Probes<W> implements Value {
  readonly a: U8<W>;
  readonly b: U8<W>;
  readonly c: U8<W>;
  readonly d: U8<W>;

  constructor(cpu: Cpu<W>, unit: u8, one: u32, other: u32) {
    "use inline";
    this.a = unit === 1 ? splat8(cpu, one & 255) : as8(splat16(cpu, one & 0xffff));
    this.b = unit === 1 ? splat8(cpu, (one >>> 16) & 255) : as8(splat16(cpu, one >>> 16));
    this.c = unit === 1 ? splat8(cpu, other & 255) : as8(splat16(cpu, other & 0xffff));
    this.d = unit === 1 ? splat8(cpu, (other >>> 16) & 255) : as8(splat16(cpu, other >>> 16));
  }

  first(x: U8<W>, unit: u8): U8<W> {
    "use inline";
    return unit === 1 ? eq(and(x, this.a), this.b) : as8(eq(as16(and(x, this.a)), as16(this.b)));
  }

  second(x: U8<W>, unit: u8): U8<W> {
    "use inline";
    return unit === 1 ? eq(and(x, this.c), this.d) : as8(eq(as16(and(x, this.c)), as16(this.d)));
  }

  either(x: U8<W>, unit: u8): U8<W> {
    "use inline";
    return or(this.first(x, unit), this.second(x, unit));
  }

  both(x: U8<W>, y: U8<W>, unit: u8): U8<W> {
    "use inline";
    return and(this.first(x, unit), this.second(y, unit));
  }
}

/** There is room for a vector from `from` on. */
function search<W>(cpu: Cpu<W>, from: u32, to: u32, look: (at: int) => U8<W>): u32 {
  "use inline";
  const n = cpu.bytes;
  let i: int = from;
  while (i + 4 * n <= to && isZero(or(or(look(i), look(i + n)), or(look(i + 2 * n), look(i + 3 * n))))) i += 4 * n;
  for (; i + n <= to; i += n) {
    const found = topBits(look(i));
    if (found !== 0n) return i + $ctz64(found);
  }
  return Math.min(to - n + $ctz64(topBits(look(to - n))), to);
}

function eitherWith<W>(cpu: Cpu<W>, bytes: Uint8Array, unit: u8, from: u32, to: u32, one: u32, other: u32): u32 {
  check(from + cpu.bytes <= to && to <= bytes.length);
  const p = new Probes(cpu, unit, one, other);
  return unit === 1
    ? search(cpu, from, to, at => p.either(load(cpu, bytes, at), 1))
    : search(cpu, from, to, at => p.either(load(cpu, bytes, at), 2));
}

function bothWith<W>(cpu: Cpu<W>, bytes: Uint8Array, unit: u8, from: u32, to: u32, back: u32, one: u32, other: u32): u32 {
  check(back <= from && from + cpu.bytes <= to && to <= bytes.length);
  const p = new Probes(cpu, unit, one, other);
  if (unit === 1) return search(cpu, from, to, at => p.both(load(cpu, bytes, at - back), load(cpu, bytes, at), 1));
  return search(cpu, from, to, at => p.both(load(cpu, bytes, at - back), load(cpu, bytes, at), 2));
}

/** A bit for each unit. */
function bitsWhere(cpu: Cpu<512>, x: U8<512>, mask: U8<512>, value: U8<512>, unit: u8): u64 {
  "use inline";
  return unit === 1 ? sameBits(cpu, and(x, mask), value) : sameBits(cpu, as16(and(x, mask)), as16(value));
}

function searchByBits(from: u32, to: u32, unit: u8, look: (at: int) => u64): u32 {
  "use inline";
  const first = look(from);
  if (first !== 0n) return from + $ctz64(first) * unit;
  let i: int = from + 64;
  while (i + 128 <= to && (look(i) | look(i + 64)) === 0n) i += 128;
  for (; i + 64 <= to; i += 64) {
    const found = look(i);
    if (found !== 0n) return i + $ctz64(found) * unit;
  }
  return Math.min(to - 64 + $ctz64(look(to - 64)) * unit, to);
}

function eitherByBits(cpu: Cpu<512>, bytes: Uint8Array, unit: u8, from: u32, to: u32, one: u32, other: u32): u32 {
  check(from + 64 <= to && to <= bytes.length);
  const p = new Probes(cpu, unit, one, other);
  const look = (x: U8<512>, size: u8): u64 => bitsWhere(cpu, x, p.a, p.b, size) | bitsWhere(cpu, x, p.c, p.d, size);
  if (unit === 1) return searchByBits(from, to, 1, at => look(load(cpu, bytes, at), 1));
  return searchByBits(from, to, 2, at => look(load(cpu, bytes, at), 2));
}

function bothByBits(cpu: Cpu<512>, bytes: Uint8Array, unit: u8, from: u32, to: u32, back: u32, one: u32, other: u32): u32 {
  check(back <= from && from + 64 <= to && to <= bytes.length);
  const p = new Probes(cpu, unit, one, other);
  const look = (x: U8<512>, y: U8<512>, size: u8): u64 => bitsWhere(cpu, x, p.a, p.b, size) & bitsWhere(cpu, y, p.c, p.d, size);
  if (unit === 1) return searchByBits(from, to, 1, at => look(load(cpu, bytes, at - back), load(cpu, bytes, at), 1));
  return searchByBits(from, to, 2, at => look(load(cpu, bytes, at - back), load(cpu, bytes, at), 2));
}

function eitherFar(bytes: Uint8Array, unit: u8, from: u32, to: u32, one: u32, other: u32): u32 {
  "use noinline";
  if (widest !== null && from + 64 <= to) return eitherByBits(widest, bytes, unit, from, to, one, other);
  return wide !== null && from + 32 <= to
    ? eitherWith(wide, bytes, unit, from, to, one, other)
    : eitherWith(simd128(), bytes, unit, from, to, one, other);
}

function bothFar(bytes: Uint8Array, unit: u8, from: u32, to: u32, back: u32, one: u32, other: u32): u32 {
  "use noinline";
  if (widest !== null && from + 64 <= to) return bothByBits(widest, bytes, unit, from, to, back, one, other);
  return wide !== null && from + 32 <= to
    ? bothWith(wide, bytes, unit, from, to, back, one, other)
    : bothWith(simd128(), bytes, unit, from, to, back, one, other);
}

function finds(probe: u32, bytes: Uint8Array, unit: u8, at: int): boolean {
  "use inline";
  return ((unit === 1 ? bytes[at] : load16(bytes, at)) & probe & (unit === 1 ? 255 : 0xffff)) === probe >>> 16;
}

function lowest(bits: u64, from: int, to: u32): u32 {
  "use inline";
  return Math.min(from + $ctz64(bits), to);
}

function either(bytes: Uint8Array, unit: u8, from: u32, to: u32, one: u32, other: u32): u32 {
  "use inline";
  check(to <= bytes.length);
  let i: int = from;
  if (i + FEW * unit >= to) {
    while (i + unit <= to && !finds(one, bytes, unit, i) && !finds(other, bytes, unit, i)) i += unit;
    return i;
  }
  const cpu = simd128();
  const p = new Probes(cpu, unit, one, other);
  for (; i + 16 <= to; i += 16) {
    if (i === from + NEAR) return eitherFar(bytes, unit, i, to, one, other);
    const found = topBits(p.either(load(cpu, bytes, i), unit));
    if (found !== 0n) return i + $ctz64(found);
  }
  return i >= to ? i : lowest(topBits(p.either(loadPart(cpu, bytes, i, to - i), unit)), i, to);
}

function both(bytes: Uint8Array, unit: u8, from: u32, to: u32, back: u32, one: u32, other: u32): u32 {
  "use inline";
  check(back <= from && to <= bytes.length);
  let i: int = from;
  if (i + FEW * unit >= to) {
    while (i + unit <= to && !(finds(other, bytes, unit, i) && finds(one, bytes, unit, i - back))) i += unit;
    return i;
  }
  const cpu = simd128();
  const p = new Probes(cpu, unit, one, other);
  for (; i + 16 <= to; i += 16) {
    if (i === from + NEAR) return bothFar(bytes, unit, i, to, back, one, other);
    const found = topBits(p.both(load(cpu, bytes, i - back), load(cpu, bytes, i), unit));
    if (found !== 0n) return i + $ctz64(found);
  }
  return i >= to ? i : lowest(topBits(p.both(loadPart(cpu, bytes, i - back, to - i), loadPart(cpu, bytes, i, to - i), unit)), i, to);
}

function eitherByte(s: Str8, from: u32, to: u32, one: u32, other: u32): u32 {
  return either($bytesOf(s.chars), 1, from, to, one, other);
}

function bothBytes(s: Str8, from: u32, to: u32, back: u32, one: u32, other: u32): u32 {
  return both($bytesOf(s.chars), 1, from, to, back, one, other);
}

function eitherHalf(s: Str16, from: u32, to: u32, one: u32, other: u32): u32 {
  return either($bytesOfUnits(s.chars), 2, from * 2, to * 2, one, other) >>> 1;
}

function bothHalves(s: Str16, from: u32, to: u32, back: u32, one: u32, other: u32): u32 {
  return both($bytesOfUnits(s.chars), 2, from * 2, to * 2, back * 2, one, other) >>> 1;
}

function lookUp(x: u8x16, code: Fixed<u32>, at: int): u8x16 {
  "use inline";
  const index = code[at] === 0 ? x : and(as8(shr(as16(x), code[at] & 7)), splat8(simd128(), 15));
  return shuffle(as8(u32x4(code[at + 1], code[at + 2], code[at + 3], code[at + 4])), index);
}

class Nibbles<W> implements Value {
  readonly table: U8<W>;
  readonly mask: U8<W>;
  readonly shift: u8;

  constructor(cpu: Cpu<W>, code: Fixed<u32>, at: int) {
    "use inline";
    this.table = repeat(cpu, as8(u32x4(code[at + 1], code[at + 2], code[at + 3], code[at + 4])));
    this.mask = splat8(cpu, code[at] === 0 ? 255 : 15);
    this.shift = code[at] & 7;
  }

  of(x: U8<W>): U8<W> {
    "use inline";
    return shuffle(this.table, and(as8(shr(as16(x), this.shift)), this.mask));
  }
}

/** Up to six tables. To look the last one up again does no harm. */
function nibblesWith<W>(cpu: Cpu<W>, bytes: Uint8Array, from: u32, to: u32, code: Fixed<u32>, tables: u32, count: Int<1, 6>): u32 {
  check(from + cpu.bytes <= to && to + count <= bytes.length + 1);
  const table = (k: int): Nibbles<W> => new Nibbles(cpu, code, tables + Math.min(k, count - 1) * 5);
  const near = (n: Nibbles<W>, at: int, k: int): U8<W> => n.of(load(cpu, bytes, at + Math.min(k, count - 1)));
  const found = (all: U8<W>): U8<W> => xor(eq(all, splat8(cpu, 0)), splat8(cpu, 255));
  const a = table(0), b = table(1), c = table(2);
  const three = (at: int): U8<W> => and(and(near(a, at, 0), near(b, at, 1)), near(c, at, 2));
  if (count <= 3) return search(cpu, from, to, at => found(three(at)));
  const d = table(3), e = table(4), f = table(5);
  return search(cpu, from, to, at => found(and(three(at), and(and(near(d, at, 3), near(e, at, 4)), near(f, at, 5)))));
}

export function findByNibbles(s: Str8, from: u32, to: u32, code: Fixed<u32>, tables: u32, count: u32): u32 {
  const bytes = $bytesOf(s.chars);
  const cpu = simd128();
  check(to >= 16 && to + count <= bytes.length + 1);
  for (let i: int = from; i < to; i += 16) {
    if (i === from + 32 && i + 32 <= to && count >= 1 && count <= 6) {
      return wide !== null ? nibblesWith(wide, bytes, i, to, code, tables, count) : nibblesWith(cpu, bytes, i, to, code, tables, count);
    }
    const at = Math.min(i, to - 16);
    let all = splat8(cpu, 255);
    for (let k = 0, table: int = tables; k < count; k++, table += 5) all = and(all, lookUp(load(cpu, bytes, at + k), code, table));
    const found = (topBits(eq(all, splat8(cpu, 0))) ^ 0xffffn) >> u64((i - at) & 15);
    if (found !== 0n) return i + $ctz64(found);
  }
  return to;
}

function inSetWith<W>(cpu: Cpu<W>, bytes: Uint8Array, from: u32, to: u32, code: Fixed<u32>, tables: u32): u32 {
  check(from + cpu.bytes <= to && to <= bytes.length);
  const table = (at: int): U8<W> => repeat(cpu, as8(u32x4(code[at], code[at + 1], code[at + 2], code[at + 3])));
  const below = table(tables), above = table(tables + 4), bits = repeat(cpu, as8(u32x4(0x08040201, 0x80402010, 0x08040201, 0x80402010)));
  return search(cpu, from, to, at => {
    const x = load(cpu, bytes, at), bit = shuffle(bits, and(as8(shr(as16(x), 4)), splat8(cpu, 15)));
    return eq(and(or(shuffle(below, x), shuffle(above, xor(x, splat8(cpu, 128)))), bit), bit);
  });
}

/** `tables` has, by the lower four bits of a byte, a bit for each of the upper four: four words for those below 128, and four for the others. 32 bytes at least. */
export function findInSet(s: Str8, from: u32, to: u32, code: Fixed<u32>, tables: u32): u32 {
  "use noinline";
  const bytes = $bytesOf(s.chars);
  return wide !== null ? inSetWith(wide, bytes, from, to, code, tables) : inSetWith(simd128(), bytes, from, to, code, tables);
}

/** `whole` and `part` tell where a match may begin among `n` places or fewer, and `fits` whether it does. */
function noteByBits(
  n: u8,
  from: u32,
  to: int,
  length: int,
  spans: Uint32Array,
  whole: (at: int) => u64,
  part: (at: int, count: int) => u64,
  fits: (at: int) => boolean,
): u32 {
  "use inline";
  let count: u32 = 0;
  let done: int = from;
  for (let i: int = from, next: int = from; i < to; i = next) {
    const isTwice = n < 64 && i + 2 * n <= to;
    let bits = i + n <= to ? whole(i) : part(i, to - i) & (0xffffffffffffffffn >> u64((i - to) & 63));
    if (isTwice) bits |= wrapU64(whole(i + n) << u64(n & 63));
    next = isTwice ? i + 2 * n : i + n;
    for (; bits !== 0n; bits &= bits - 1n) {
      const start = i + $ctz64(bits);
      if (start < done || !fits(start)) continue;
      if (count + 2 > spans.length) return 0xffffffff;
      done = start + length;
      spans[count] = start >>> 0;
      spans[count + 1] = done >>> 0;
      count += 2;
    }
  }
  return count;
}

function noteUnits<W>(cpu: Cpu<W>, s: Str8, from: u32, to: u32, one: u32, other: u32, spans: Uint32Array): u32 {
  const bytes = $bytesOf(s.chars);
  check(to <= bytes.length);
  const p = new Probes(cpu, 1, one, other);
  const look = (x: U8<W>): u64 => equalBits(and(x, p.a), p.b) | equalBits(and(x, p.c), p.d);
  return noteByBits(cpu.bytes, from, to, 1, spans, at => look(load(cpu, bytes, at)), (at, n) => look(loadPart(cpu, bytes, at, n)), at => true);
}

function noteWords<W>(cpu: Cpu<W>, s: Str8, from: u32, to: u32, code: Fixed<u32>, at: u32, spans: Uint32Array): u32 {
  const bytes = $bytesOf(s.chars);
  check(at + 11 <= code.length && to <= bytes.length);
  const back = code[at] & 15;
  const p = new Probes(cpu, 1, code[at + 1], code[at + 2]);
  const mask = as8(u32x4(code[at + 3], code[at + 4], code[at + 5], code[at + 6]));
  const value = as8(u32x4(code[at + 7], code[at + 8], code[at + 9], code[at + 10]));
  const look = (x: U8<W>, y: U8<W>): u64 => equalBits(and(x, p.a), p.b) & equalBits(and(y, p.c), p.d);
  return noteByBits(
    cpu.bytes,
    from,
    to - back,
    back + 1,
    spans,
    i => look(load(cpu, bytes, i), load(cpu, bytes, i + back)),
    (i, n) => look(loadPart(cpu, bytes, i, n), loadPart(cpu, bytes, i + back, n)),
    i => isZero(xor(and(loadPart(simd128(), bytes, i, back + 1), mask), value)),
  );
}

/**
 * Notes where each match begins and ends. At `at`: the length less 1, two probes, and 16 bytes each of masks and values. The probes are
 * for the first unit and the last, or else either will do. Gives how much of `spans` is used, or 0xffffffff.
 */
export function noteTexts(s: Str8, from: u32, to: u32, code: Fixed<u32>, at: u32, spans: Uint32Array): u32 {
  "use inline";
  check(at + 3 <= code.length);
  if (code[at] !== 0) {
    if (widest !== null) return noteWords(widest, s, from, to, code, at, spans);
    return wide !== null ? noteWords(wide, s, from, to, code, at, spans) : noteWords(simd128(), s, from, to, code, at, spans);
  }
  const one = code[at + 1], other = code[at + 2];
  if (widest !== null) return noteUnits(widest, s, from, to, one, other, spans);
  return wide !== null ? noteUnits(wide, s, from, to, one, other, spans) : noteUnits(simd128(), s, from, to, one, other, spans);
}

export function findEither<S>(s: S, from: u32, to: u32, one: u32, other: u32): u32 {
  if (s instanceof Str8) return eitherByte(s, from, to, one, other);
  return eitherHalf(s, from, to, one, other);
}

export function findBoth<S>(s: S, from: u32, to: u32, back: u32, one: u32, other: u32): u32 {
  if (s instanceof Str8) return bothBytes(s, from, to, back, one, other);
  return bothHalves(s, from, to, back, one, other);
}
