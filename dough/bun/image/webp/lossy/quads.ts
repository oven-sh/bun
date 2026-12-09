"use dough";
"use on demand";
// The arithmetic of jsc/bindings/highway_webp_encoder.cpp. Each 128 bits are for a pair of blocks, whose lanes alternate.
import * as V from "dough";
import { requires } from "dough";
import type { Cpu } from "dough";

export const MOST_IN_SYMBOL = 67;
export const ROOM_FOR_PARTS = 768;
const K = 0x80;

/**
 * What becomes of four pairs, in rows of 64 bytes. Where a row has bytes, each block has 8 on end. A symbol is the magnitude of a level, in
 * zigzag order, plus 68 times its context. The edges are the bottom row from the left, then the rest of the right column from the bottom.
 */
export const enum Slot {
  Levels = 0,
  Symbols = 256,
  Edges = 384,
  /** Until there are edges */
  FirstRow = 384,
  /** The first byte: 4 times the position behind the last level that is not zero, plus the context there */
  Ends = 448,
  Prediction = 512,
  Coefficients = 768,
  Size = 1024,
}

/** Rows of 16 bytes, for the first row of coefficients and for the others */
export const enum Quantizer {
  Steps = 0,
  Reciprocals = 32,
  Doubled = 64,
  Limits = 96,
  /** For each row */
  Sharpening = 128,
  Size = 192,
}
export type Quantizers = Inline<Uint8Array, 192>;

/** The columns or the rows of blocks */
export class Quad<W extends Width> implements Value {
  constructor(
    readonly a: U16<W>,
    readonly b: U16<W>,
    readonly c: U16<W>,
    readonly e: U16<W>,
  ) {}

  static load<W extends Width>(d: Cpu<W>, from: Uint8Array, at: int): Quad<W> {
    "use inline";
    return new Quad<W>(
      V.as16(V.load(d, from, at)),
      V.as16(V.load(d, from, at + 64)),
      V.as16(V.load(d, from, at + 128)),
      V.as16(V.load(d, from, at + 192)),
    );
  }

  /** In both places of each pair. A block has its samples by column. */
  static columns<W extends Width>(d: Cpu<W>, block: U8<W>): Quad<W> {
    "use inline";
    const first = V.repeat(d, V.u8x16(0, K, 0, K, 1, K, 1, K, 2, K, 2, K, 3, K, 3, K));
    const column = (x: u8): U16<W> => V.as16(V.shuffle(block, V.or(first, V.splat8(d, 4 * x))));
    return new Quad<W>(column(0), column(1), column(2), column(3));
  }

  store(to: Uint8Array, at: int, apart: u8 = 64): void {
    "use inline";
    V.store(to, at, V.as8(this.a));
    V.store(to, at + apart, V.as8(this.b));
    V.store(to, at + 2 * apart, V.as8(this.c));
    V.store(to, at + 3 * apart, V.as8(this.e));
  }

  minus(q: Quad<W>): Quad<W> {
    "use inline";
    return new Quad<W>(V.sub(this.a, q.a), V.sub(this.b, q.b), V.sub(this.c, q.c), V.sub(this.e, q.e));
  }

  shifted(n: u8): Quad<W> {
    "use inline";
    return new Quad<W>(V.shrSigned(this.a, n), V.shrSigned(this.b, n), V.shrSigned(this.c, n), V.shrSigned(this.e, n));
  }

  withFirst(a: U16<W>): Quad<W> {
    "use inline";
    return new Quad<W>(a, this.b, this.c, this.e);
  }

  transposed(): Quad<W> {
    "use inline";
    const [a, b, c, e] = [V.as32(this.a), V.as32(this.b), V.as32(this.c), V.as32(this.e)];
    const p = V.zipLow(a, c), q = V.zipLow(b, e), r = V.zipHigh(a, c), s = V.zipHigh(b, e);
    return new Quad<W>(V.as16(V.zipLow(p, q)), V.as16(V.zipHigh(p, q)), V.as16(V.zipLow(r, s)), V.as16(V.zipHigh(r, s)));
  }

  hadamardPass(): Quad<W> {
    "use inline";
    const a0 = V.add(this.a, this.c), a1 = V.add(this.b, this.e), a2 = V.sub(this.b, this.e), a3 = V.sub(this.a, this.c);
    return new Quad<W>(V.add(a0, a1), V.add(a3, a2), V.sub(a3, a2), V.sub(a0, a1));
  }

  inverseWhtPass(): Quad<W> {
    "use inline";
    const a0 = V.add(this.a, this.e), a1 = V.add(this.b, this.c), a2 = V.sub(this.b, this.c), a3 = V.sub(this.a, this.e);
    return new Quad<W>(V.add(a0, a1), V.add(a3, a2), V.sub(a0, a1), V.sub(a3, a2));
  }

  inverseDctPass(d: Cpu<W>): Quad<W> {
    "use inline";
    // The factors are 85627 and 35468 out of 65536. What is multiplied by is 65536 less.
    const cos = (x: U16<W>): U16<W> => V.mulHighSigned16(x, V.splat16(d, 20091));
    const sin = (x: U16<W>): U16<W> => V.mulHighSigned16(x, V.splat16(d, 35468));
    const a = V.add(this.a, this.c), b = V.sub(this.a, this.c);
    const c = V.add(V.sub(this.b, this.e), V.sub(sin(this.b), cos(this.e)));
    const e = V.add(V.add(this.b, this.e), V.add(cos(this.b), sin(this.e)));
    return new Quad<W>(V.add(a, e), V.add(b, c), V.sub(b, c), V.sub(a, e));
  }

  /** From columns to rows */
  forwardDct(d: Cpu<W>): Quad<W> {
    "use inline";
    /** `(x * first + y * second + rounding) >> shift` */
    const rotated = (x: U16<W>, y: U16<W>, first: i16, second: i16, rounding: u32, shift: u8): U16<W> => {
      const factors = V.as16(V.splat32(d, ((first & 0xffff) | (second << 16)) >>> 0));
      const half = (both: U16<W>): U32<W> => V.shrSigned(V.add(V.mulAdd16(both, factors), V.splat32(d, rounding)), shift);
      return V.packSigned32(half(V.zipLow(x, y)), half(V.zipHigh(x, y)));
    };
    const s0 = V.add(this.a, this.e), s1 = V.add(this.b, this.c), s2 = V.sub(this.b, this.c), s3 = V.sub(this.a, this.e);
    const rows = new Quad<W>(
      V.shl(V.add(s0, s1), 3),
      rotated(s2, s3, 2217, 5352, 1812, 9),
      V.shl(V.sub(s0, s1), 3),
      rotated(s2, s3, -5352, 2217, 937, 9),
    ).transposed();
    const a0 = V.add(V.add(rows.a, rows.e), V.splat16(d, 7)), a1 = V.add(rows.b, rows.c);
    const a2 = V.sub(rows.b, rows.c), a3 = V.sub(rows.a, rows.e);
    return new Quad<W>(
      V.shrSigned(V.add(a0, a1), 4),
      V.add(rotated(a2, a3, 2217, 5352, 12000, 16), V.min16(a3, V.splat16(d, 1))),
      V.shrSigned(V.sub(a0, a1), 4),
      rotated(a2, a3, -5352, 2217, 51000, 16),
    );
  }

  /** The Hadamard transform, from columns to rows with the columns 0, 2, 1 and 3 of the first block, then those of the second */
  spectrum(): Quad<W> {
    "use inline";
    const h = this.hadamardPass(), u01 = V.zipLow(h.a, h.b), l01 = V.zipHigh(h.a, h.b), u23 = V.zipLow(h.c, h.e), l23 = V.zipHigh(h.c, h.e);
    const s01 = V.add(u01, l01), s23 = V.add(u23, l23), d01 = V.sub(u01, l01), d23 = V.sub(u23, l23);
    const a0 = V.zipLow(s01, s23), a1 = V.zipHigh(s01, s23), a3 = V.zipLow(d01, d23), a2 = V.zipHigh(d01, d23);
    return new Quad<W>(V.add(a0, a1), V.add(a3, a2), V.sub(a3, a2), V.sub(a0, a1));
  }

  /** Added up over the four vectors and each two lanes */
  squares(): U32<W> {
    "use inline";
    return V.add(
      V.add(V.mulAdd16(this.a, this.a), V.mulAdd16(this.b, this.b)),
      V.add(V.mulAdd16(this.c, this.c), V.mulAdd16(this.e, this.e)),
    );
  }

  /** Of columns. The lanes still alternate. */
  squaresOfEach(): U32<W> {
    "use inline";
    return new Quad<W>(V.zipLow(this.a, this.b), V.zipHigh(this.a, this.b), V.zipLow(this.c, this.e), V.zipHigh(this.c, this.e)).squares();
  }

  /** Of a spectrum, twice for each block */
  textures(d: Cpu<W>): U32<W> {
    "use inline";
    const row = (v: U16<W>, w0: u8, w1: u8, w2: u8, w3: u8): U32<W> =>
      V.mulAdd16(V.magnitude16(v), V.repeat(d, V.u16x8(w0, w2, w1, w3, w0, w2, w1, w3)));
    const upper = V.add(row(this.a, 38, 32, 20, 9), row(this.b, 32, 28, 17, 7));
    return sumsOfTwo(V.add(upper, V.add(row(this.c, 20, 17, 10, 4), row(this.e, 9, 7, 4, 2))));
  }
}

/** `(v + (1 << bits >> 1)) >> bits` */
function rounded<W extends Width>(d: Cpu<W>, v: U16<W>, bits: u8): U16<W> {
  "use inline";
  return V.mulRounded16(v, V.splat16(d, 32768 >> bits));
}

export function withSignOf<W extends Width>(signed: U16<W>, magnitude: U16<W>): U16<W> {
  "use inline";
  const sign = V.shrSigned(signed, 15);
  return V.sub(V.xor(magnitude, sign), sign);
}

/** In both lanes */
export function sumsOfTwo<W extends Width>(v: U32<W>): U32<W> {
  "use inline";
  return V.add(v, V.pick32(v, 1, 0, 3, 2));
}

/** A 32nd of how far they are apart */
export function textureDifference<W extends Width>(d: Cpu<W>, a: U32<W>, b: U32<W>): U32<W> {
  "use inline";
  const difference = V.sub(a, b);
  return V.shr(V.min32(difference, V.sub(V.splat32(d, 0), difference)), 5);
}

/** `(magnitude * reciprocal + bias) >> 17`. The product is taken apart into the nearest multiple of 32768 and the rest. */
export function levelOf<W extends Width>(d: Cpu<W>, magnitude: U16<W>, part: (at: Quantizer) => U16<W>): U16<W> {
  "use inline";
  const rest = V.mul(magnitude, part(Quantizer.Doubled)), limit = part(Quantizer.Limits);
  const borrow = d.bytes > 32 ? V.shrSigned(V.subSaturatedSigned16(rest, limit), 15) : V.gtSigned(limit, rest);
  return rounded(d, V.add(V.mulRounded16(magnitude, part(Quantizer.Reciprocals)), borrow), 2);
}

/** The first lanes of each pair, which is where the DC is in the first row */
export function dcsOf<W extends Width>(a: U8<W>, b: U8<W>, c: U8<W>, e: U8<W>): U16<W> {
  "use inline";
  return V.as16(V.zipLow(V.as64(V.zipLow(V.as32(a), V.as32(b))), V.as64(V.zipLow(V.as32(c), V.as32(e)))));
}

/** 512 bits take two blocks with two pairs each: the second block of `a`, then the first of `b`. Otherwise `a` */
export function blockBefore<W extends Width>(d: Cpu<W>, a: U8<W>, b: U8<W>): U8<W> {
  "use inline";
  const wide = V.withAvx3(d);
  return wide !== null && d.bytes > 32 ? V.as8(V.slide64(wide, V.as64(a), V.as64(b), 4)) : a;
}

/** 16 bytes for each pair of the block at `at`, and with 512 bits the next 16 for those of the next block */
export function forPairs<W extends Width>(d: Cpu<W>, from: Uint8Array, at: int): U8<W> {
  "use inline";
  return d.bytes > 32 ? V.evenBlocks(V.loadBlock(d, from, at), V.loadBlock(d, from, at + 16)) : V.loadBlock(d, from, at);
}

export class Quantized<W extends Width> implements Value {
  constructor(
    /** What a decoder makes of the levels */
    readonly coefficients: Quad<W>,
    /** The first eight, and zero for a block that is empty: both lack the context that the block begins with. */
    readonly symbols: U8<W>,
    readonly ends: U8<W>,
    readonly magnitudes: U8<W>,
    /** The sum is how many levels are neither the first nor zero. */
    readonly acCounts: U8<W>,
  ) {}

  /** The ends. `contexts` has them in the first byte of each block. */
  begin(d: Cpu<W>, contexts: U8<W>, first: Int<0, 1>, slots: Uint8Array, at: int): U8<W> {
    "use inline";
    const added = V.mul(V.as16(contexts), V.splat16(d, (MOST_IN_SYMBOL + 1) << (8 * first)));
    V.store(slots, at + Slot.Symbols, V.add(this.symbols, V.as8(added)));
    return V.max8(this.ends, contexts);
  }
}

/** The levels and the last eight symbols go to the slot at `at`. */
export function quantize<W extends Width>(
  d: Cpu<W>,
  q: Quad<W>,
  quantizer: Quantizers,
  sharpens: boolean,
  slots: Uint8Array,
  at: int,
): Quantized<W> {
  "use inline";
  const row = (from: u8): U16<W> => V.as16(V.loadBlock(d, quantizer, from)), table = (v: u8x16): U8<W> => V.repeat(d, v);
  const magnitude = (v: U16<W>, y: u8): U16<W> => {
    const plain = V.magnitude16(v);
    return levelOf(d, sharpens ? V.add(plain, row(Quantizer.Sharpening + 16 * y)) : plain, at => row(at + (y === 0 ? 0 : 16)));
  };
  const m0 = magnitude(q.a, 0), m1 = magnitude(q.b, 1), m2 = magnitude(q.c, 2), m3 = magnitude(q.e, 3), most = V.splat8(d, MOST_IN_SYMBOL);
  const upper = V.min8(V.pack16(m0, m1), most), lower = V.min8(V.pack16(m2, m3), most);
  const first = V.or(
    V.shuffle(upper, table(V.u8x16(0, 2, 8, K, 10, 4, 6, 12, 1, 3, 9, K, 11, 5, 7, 13))),
    V.shuffle(lower, table(V.u8x16(K, K, K, 0, K, K, K, K, K, K, K, 1, K, K, K, K))),
  );
  const second = V.or(
    V.shuffle(upper, table(V.u8x16(K, K, K, K, 14, K, K, K, K, K, K, K, 15, K, K, K))),
    V.shuffle(lower, table(V.u8x16(2, 8, 10, 4, K, 6, 12, 14, 3, 9, 11, 5, K, 7, 13, 15))),
  );
  const c0 = V.min8(first, V.splat8(d, 2)), c1 = V.min8(second, V.splat8(d, 2)), by = V.splat16(d, MOST_IN_SYMBOL + 1);
  const after0 = V.as64(V.mul(V.as16(c0), by)), after1 = V.as64(V.mul(V.as16(c1), by));
  V.store(slots, at + Slot.Symbols + 64, V.add(second, V.as8(V.or(V.shl(after1, 8), V.shr(after0, 56)))));
  // The minimum is zero for a zero, and otherwise the sum.
  const placed = (c: U8<W>, places: u64, after: U64<W>): U8<W> => V.min8(V.add(c, V.as8(V.splat64(d, places))), V.as8(after));
  const eight = V.max8(placed(c0, 0x201c1814100c0804n, after0), placed(c1, 0x403c3834302c2824n, after1));
  const four = V.max8(eight, V.as8(V.shr(V.as64(eight), 32))), two = V.max8(four, V.as8(V.shr(V.as32(four), 16)));
  const dequantized = (v: U16<W>, m: U16<W>, y: u8): U16<W> => {
    const level = withSignOf(v, m);
    V.store(slots, at + Slot.Levels + 64 * y, V.as8(level));
    return V.mul(level, row(Quantizer.Steps + (y === 0 ? 0 : 16)));
  };
  return new Quantized<W>(
    new Quad<W>(dequantized(q.a, m0, 0), dequantized(q.b, m1, 1), dequantized(q.c, m2, 2), dequantized(q.e, m3, 3)),
    V.add(first, V.as8(V.shl(after0, 8))),
    V.max8(two, V.as8(V.shr(V.as16(two), 8))),
    V.max8(upper, lower),
    V.add(V.min8(first, V.as8(V.splat64(d, 0x0101010101010100n))), V.min8(second, V.splat8(d, 1))),
  );
}

export function isSaturated<W extends Width>(d: Cpu<W>, magnitudes: U8<W>): boolean {
  "use inline";
  return V.equalBits(magnitudes, V.splat8(d, MOST_IN_SYMBOL)) !== 0n;
}

/** From rows of coefficients to columns of samples. The edges go to the slot at `at`. */
export function decode<W extends Width>(d: Cpu<W>, q: Quad<W>, prediction: Quad<W>, slots: Uint8Array, at: int): Quad<W> {
  "use inline";
  const r = q.inverseDctPass(d).transposed().inverseDctPass(d), sum = (a: U16<W>, b: U16<W>): U16<W> => V.add(rounded(d, a, 3), b);
  const left = V.pack16(sum(r.a, prediction.a), sum(r.b, prediction.b));
  const right = V.pack16(sum(r.c, prediction.c), sum(r.e, prediction.e));
  const edges = V.or(
    V.shuffle(left, V.repeat(d, V.u8x16(6, 14, K, K, K, K, K, K, 7, 15, K, K, K, K, K, K))),
    V.shuffle(right, V.repeat(d, V.u8x16(K, K, 6, 14, 12, 10, 8, 8, K, K, 7, 15, 13, 11, 9, 9))),
  );
  V.store(slots, at + Slot.Edges, edges);
  const zero = V.splat8(d, 0);
  return new Quad<W>(
    V.as16(V.zipLow(left, zero)),
    V.as16(V.zipHigh(left, zero)),
    V.as16(V.zipLow(right, zero)),
    V.as16(V.zipHigh(right, zero)),
  );
}

export function bytesOf(length: u8, each: (i: u8) => u8): Uint8Array {
  const all = new Uint8Array(length);
  for (let i = 0; i < length; i++) all[i] = each(i);
  return all;
}

/** Which sample above is added to which lane, for two blocks side by side, and what takes the DC and the corner */
const PARTS = bytesOf(128, i => (i >= 64 ? ((i & 16) !== 0 ? 0 : 255) : (i & 3) === 2 - ((i >> 3) & 2) ? (i >> 3) & 4 : K));

/** From where a vector of the widest kind had better begin */
export function alignedBytes<W extends Width>(d: Cpu<W>, size: u16): Lasting<Uint8Array> {
  const all: Lasting<Uint8Array> = new Uint8Array(size + 64);
  return all.subarray(V.toAligned(d, all));
}

/** What a macroblock is predicted from as a whole: Y, or U and then V */
export class Edges {
  /** 16 samples above, then 16 on the left from the bottom up */
  readonly samples: Inline<Uint8Array, 32> = new Uint8Array(32);
  corner: u8 = 0;
  /**
   * A sample is the sum of a part that depends on the row and one that depends on the column: 64 bytes for each row of blocks, then for
   * each column of two blocks side by side. The first pair is DC and TrueMotion, the second vertical and horizontal.
   */
  constructor(private readonly parts: Lasting<Uint8Array>) {}

  /** The corners are the last samples of each half of what is above on the left. */
  set<W extends Width>(
    wide: Cpu<W>,
    above: u8x16,
    hasAbove: boolean,
    left: u8x16,
    hasLeft: boolean,
    aboveLeft: u8x16,
    isChroma: boolean,
  ): void {
    requires(this.parts.length >= ROOM_FOR_PARTS);
    const d = V.at128(wide), parts = this.parts, top = hasAbove ? above : V.splat8(d, 127), side = hasLeft ? left : V.splat8(d, 129);
    const a = hasAbove ? above : hasLeft ? left : V.splat8(d, 128), sums = V.as16(V.add(V.sum8(a), V.sum8(hasLeft ? left : a)));
    const corners = !hasAbove ? top : !hasLeft ? side : aboveLeft, s0 = V.lane(sums, 0), s1 = V.lane(sums, 4);
    V.store(this.samples, 0, top);
    V.store(this.samples, 16, side);
    this.corner = V.lane(corners, 15);
    for (let y = 0; y < 4; y++) {
      const isU = isChroma && y < 2, dc = !isChroma ? (s0 + s1 + 16) >> 5 : ((isU ? s0 : s1) + 8) >> 4;
      const order = V.add(V.u8x16(K, K, 3, K, K, K, 2, K, K, K, 1, K, K, K, 0, K), V.splat8(d, isChroma ? 4 * (y ^ 1) : 12 - 4 * y));
      const row = V.repeat(wide, V.add(V.as16(V.shuffle(side, order)), V.splat16(d, 256)));
      const more = V.as8(V.splat32(wide, (dc | ((0 - (isU ? V.lane(corners, 7) : this.corner)) << 16)) >>> 0));
      for (let at = 0; at < 32; at += wide.bytes)
        V.store(parts, 64 * y + at, V.as8(V.add(row, V.as16(V.and(more, V.load(wide, PARTS, 64 + at))))));
    }
    for (let at = 0; at < 64; at += wide.bytes) {
      const order = V.load(wide, PARTS, at), all = V.repeat(wide, top);
      for (const x of [0, 1, 2, 3, 8, 9, 10, 11] as const)
        V.store(parts, 256 + 64 * (x & 3) + 32 * (x & 8) + at, V.shuffle(all, V.or(order, V.splat8(wide, x))));
    }
  }

  private sum<W extends Width>(d: Cpu<W>, left: U8<W>, above: (i: u8) => U8<W>): Quad<W> {
    "use inline";
    const column = (i: u8): U16<W> =>
      V.subSaturated16(V.min16(V.add(V.as16(left), V.as16(above(i))), V.splat16(d, 511)), V.splat16(d, 256));
    return new Quad<W>(column(0), column(1), column(2), column(3));
  }

  /** With the pairs from `pair` on */
  predict<W extends Width>(d: Cpu<W>, x: Int<0, 3>, y: Int<0, 3>, pair: Int<0, 1>): Quad<W> {
    "use inline";
    const parts = this.parts, start = d.bytes > 16 ? 0 : 16 * pair, at = 256 + 128 * (x & 2) + (d.bytes > 32 ? 0 : 32 * (x & 1)) + start;
    requires(parts.length >= ROOM_FOR_PARTS);
    return this.sum(d, V.load(d, parts, 64 * y + start), i => V.load(d, parts, at + 64 * i));
  }

  /** With the first pair, for as many blocks side by side as a vector takes */
  predictNeighbors<W extends Width>(d: Cpu<W>, x: Int<0, 3>, y: Int<0, 3>): Quad<W> {
    "use inline";
    const parts = this.parts;
    requires(parts.length >= ROOM_FOR_PARTS);
    const at = (block: u8, i: u8): U8<W> => V.loadBlock(d, parts, 256 + 128 * (block & 2) + 32 * (block & 1) + 64 * i);
    return this.sum(d, V.loadBlock(d, parts, 64 * y), i => (d.bytes > 16 ? V.evenBlocks(at(x, i), at(x + 1, i)) : at(x, i)));
  }
}
