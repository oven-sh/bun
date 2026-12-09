"use dough";
// The coefficients of a macroblock, from webp/lossy/decoder/residuals.rs and jsc/bindings/highway_webp_decoder.cpp
import * as V from "dough";
import { either, int, load16, requires, store16 } from "dough";
import type { Cpu } from "dough";
import type { BoolReader } from "./bools.ts";
import { alignedBytes } from "./quads.ts";
import { Block, BLOCKS, Decision, PLACES, STEPS, TO_SIGN } from "./steps.ts";
import { BlockType } from "./tables.ts";

/** The inverse DCT of three coefficients below this takes no more than 16 bits. */
const LARGE = 1 << 13;

const enum Work {
  /** Four rows of four blocks of luma, two with U on the left and V on the right, Y2, and zeros. Each has four lines of 16. */
  Rows = 0,
  Row = 128,
  Y2 = 768,
  Zeros = 896,
  /** For each row its magnitudes, then all ones for those that are negative */
  Found = 1024,
  Size = 3584,
}

/** Each four lanes are a row of a block. */
function inverseDct<W extends Width>(
  d: Cpu<W>,
  a0: U16<W>,
  a1: U16<W>,
  a2: U16<W>,
  a3: U16<W>,
  put: (line: Int<0, 3>, v: U16<W>) => void,
): void {
  "use inline";
  // The factors are 85627 and 35468 out of 65536. What is multiplied by is 65536 less.
  const times = (x: U16<W>, factor: u16): U16<W> => V.mulHighSigned16(x, V.splat16(d, factor));
  let [v0, v1, v2, v3] = [a0, a1, a2, a3];
  for (const rounding of [0, 4] as const) {
    const first = V.add(v0, V.splat16(d, rounding)), a = V.add(first, v2), b = V.sub(first, v2);
    const c = V.add(V.sub(v1, v3), V.sub(times(v1, 35468), times(v3, 20091)));
    const e = V.add(V.add(v1, v3), V.add(times(v1, 20091), times(v3, 35468)));
    const [r0, r1, r2, r3] = [V.add(a, e), V.add(b, c), V.sub(b, c), V.sub(a, e)];
    const s0 = V.as32(V.zipLow(r0, r1)), s1 = V.as32(V.zipLow(r2, r3)), s2 = V.as32(V.zipHigh(r0, r1)), s3 = V.as32(V.zipHigh(r2, r3));
    const b0 = V.as64(V.zipLow(s0, s1)), b1 = V.as64(V.zipLow(s2, s3)), b2 = V.as64(V.zipHigh(s0, s1)), b3 = V.as64(V.zipHigh(s2, s3));
    [v0, v1, v2, v3] = [V.as16(V.zipLow(b0, b1)), V.as16(V.zipHigh(b0, b1)), V.as16(V.zipLow(b2, b3)), V.as16(V.zipHigh(b2, b3))];
  }
  put(0, V.shrSigned(v0, 3));
  put(1, V.shrSigned(v1, 3));
  put(2, V.shrSigned(v2, 3));
  put(3, V.shrSigned(v3, 3));
}

export class Residuals {
  /** A bit for each block. A row in which none is set counts as zeros. */
  nonZero: u32 = 0;
  /** `Decision.Tree` for each block of the macroblock on the left that has coefficients. Y2 is the last. */
  readonly left: Inline<Uint8Array, 32> = new Uint8Array(32);
  private readonly contexts: Inline<Uint8Array, 256> = new Uint8Array(256);
  private readonly coded: Inline<Uint8Array, 256> = new Uint8Array(256);

  /** `work` has come from `newWork`. */
  constructor(readonly work: Lasting<Uint8Array>) {}

  static newWork<W extends Width>(d: Cpu<W>): Lasting<Uint8Array> {
    return alignedBytes(d, Work.Size);
  }

  /** Turns the block behind the others into the first coefficients of those of luma. */
  private inverseWht(): void {
    const d = V.simd128(), work = this.work;
    const butterfly = (i0: u32x4, i1: u32x4, i2: u32x4, i3: u32x4, use: (o0: u32x4, o1: u32x4, o2: u32x4, o3: u32x4) => void): void => {
      const a = V.add(i0, i3), b = V.add(i1, i2), c = V.sub(i1, i2), e = V.sub(i0, i3);
      use(V.add(a, b), V.add(e, c), V.sub(a, b), V.sub(e, c));
    };
    const turned = (i0: u32x4, i1: u32x4, i2: u32x4, i3: u32x4, use: (o0: u32x4, o1: u32x4, o2: u32x4, o3: u32x4) => void): void => {
      const a = V.as64(V.zipLow(i0, i1)), b = V.as64(V.zipLow(i2, i3)), c = V.as64(V.zipHigh(i0, i1)), e = V.as64(V.zipHigh(i2, i3));
      use(V.as32(V.zipLow(a, b)), V.as32(V.zipHigh(a, b)), V.as32(V.zipLow(c, e)), V.as32(V.zipHigh(c, e)));
    };
    const line = (y: Int<0, 3>): u32x4 => V.widenLowSigned16(V.as16(V.load(d, work, Work.Y2 + 32 * y)));
    const put = (y: Int<0, 3>, v: u32x4): void => {
      for (const x of [0, 1, 2, 3] as const) store16(work, Work.Found + 256 * y + 8 * x, V.lane(V.as16(v), 2 * x));
    };
    const eighth = (v: u32x4): u32x4 => V.shr(v, 3);
    butterfly(line(0), line(1), line(2), line(3), (a, b, c, e) =>
      turned(a, b, c, e, (i0, i1, i2, i3) =>
        butterfly(V.add(i0, V.splat32(d, 3)), i1, i2, i3, (o0, o1, o2, o3) =>
          turned(eighth(o0), eighth(o1), eighth(o2), eighth(o3), (y0, y1, y2, y3) => (put(0, y0), put(1, y1), put(2, y2), put(3, y3))))));
  }

  private readBlocks<W extends Width>(d: Cpu<W>, reader: BoolReader, pairs: Uint8Array, first: Int<0, 25>, end: Int<0, 49>): void {
    "use noinline";
    const { contexts, coded, work } = this;
    requires(pairs.length >= 8192 && STEPS.length >= 2048 && PLACES.length >= 1024 && BLOCKS.length >= 512 && work.length >= Work.Size);
    const of = (block: Int<0, 63>, what: Block): u8 => BLOCKS[Block.Size * block + what];
    const rootOf = (block: Int<0, 63>): Int<0, 510> => of(block, Block.FirstDecision) + contexts[of(block, Block.Context)];
    const baseOf = (block: Int<0, 63>): Int<0, 6144> => 2048 * (of(block, Block.Type) & 3);
    const atRoot = (base: Int<0, 6144>, root: Int<0, 765>): u8 => pairs[base + 2 * (root + Decision.Tree - 1)];
    reader.lend((read, decide) => {
      "use inline";
      let root: Int<0, 765> = rootOf(first), base = baseOf(first), isEmpty = atRoot(base, root);
      // How the next block begins is looked up before the end of this one is guessed wrong.
      for (let block: Int<0, 49> = first; block < end; block++) {
        const nextBase = baseOf(block + 1), nextRoot = rootOf(block + 1);
        if (!read(isEmpty)) {
          [root, base, isEmpty] = [nextRoot, nextBase, atRoot(nextBase, nextRoot)];
          continue;
        }
        const start = Work.Found + 8 * of(block, Block.Start), here = base;
        let probability: u32 = pairs[here + 2 * root + 1], next: u32 = root + 1;
        root = nextRoot + of(block, Block.ToNext);
        [base, isEmpty] = [nextBase, atRoot(nextBase, root)];
        contexts[of(block, Block.Below)] += Decision.Tree;
        do {
          const at: Int<0, 1023> = next;
          let step: u32 = 0;
          decide(probability, isSet => {
            "use inline";
            probability = either(isSet, pairs[here + 2 * at + 1], pairs[here + 2 * at]);
            step = either(isSet, STEPS[2 * at + 1], STEPS[2 * at]);
          });
          const place = start + 2 * PLACES[at];
          store16(work, place, (load16(work, place) + step) & 0xffff);
          next = step >>> 16;
        } while (next < Decision.End);
        coded[of(block, Block.Index)] = next;
      }
    });
  }

  /** What was found there, with its sign and its size */
  private take<W extends Width>(d: Cpu<W>, row: Int<0, 6>, at: Int<0, 112>, quantizer: U16<W>): U16<W> {
    "use inline";
    const work = this.work, from = Work.Found + 256 * row + at, zero = V.splat8(d, 0);
    const magnitude = V.as16(V.load(d, work, from)), sign = V.as16(V.load(d, work, from + 2 * TO_SIGN));
    V.store(work, from, zero);
    V.store(work, from + 2 * TO_SIGN, zero);
    return V.mul(V.sub(V.xor(magnitude, sign), sign), quantizer);
  }

  /** libwebp has 32 bits for the sums of luma with up to three coefficients, and of chroma if all four have up to one. */
  private redoShort(at: Int<0, 656>, blocks: u8, first: Uint8Array, below: Uint8Array): void {
    const term = (it: i16, i: u8): int => (i < 2 ? 1 : -1) * (i === 0 || i === 3 ? it + ((it * 20091) >> 16) : (it * 35468) >> 16);
    const of = (line: Uint8Array, i: u8): i16 => (load16(line, i) << 16) >> 16;
    for (let i = 0; i < 64; i++) {
      const block = 8 * (i >> 4), row = (i >> 2) & 3, column = i & 3;
      if (((blocks >> (i >> 4)) & 1) === 0) continue;
      const sum = of(first, block) + 4 + term(of(below, block), row) + term(of(first, block + 2), column);
      store16(this.work, at + block + 32 * row + 2 * column, (sum >> 3) & 0xffff);
    }
  }

  /** Of a macroblock without coefficients. What is said of Y2 goes on if it has none. */
  skip(hasY2: boolean, above: Uint8Array): void {
    const d = V.simd128(), kept = V.as8(V.u64x2(0n, hasY2 ? 0n : 255n));
    this.nonZero = 0;
    for (const edge of [above, this.left] as const) {
      V.store(edge, 0, V.splat8(d, 0));
      V.store(edge, 16, V.and(V.load(d, edge, 16), kept));
    }
  }

  /** Reads the coefficients and turns them into what is added to the prediction. */
  read<W extends Width>(
    d: Cpu<W>,
    reader: BoolReader,
    pairs: Uint8Array,
    quantizers: BigUint64Array,
    hasY2: boolean,
    above: Uint8Array,
  ): void {
    const { left, coded } = this, narrow = V.simd128(), k = 128, zero = V.splat8(narrow, 0);
    const from = (edge: Uint8Array, at: u8, order: u8x16): u8x16 => V.shuffle(V.load(narrow, edge, at), order);
    const luma = from(above, 0, V.u8x16(12, 13, 14, 15, k, k, k, k, k, k, k, k, k, k, k, k));
    const others = from(above, 16, V.u8x16(4, 5, k, k, 6, 7, k, k, 8, k, k, k, k, k, k, k));
    V.store(this.contexts, 0, V.add(luma, from(left, 0, V.u8x16(3, k, k, k, 7, k, k, k, 11, k, k, k, 15, k, k, k))));
    V.store(this.contexts, 16, V.add(others, from(left, 16, V.u8x16(1, k, 5, k, 3, k, 7, k, 8, k, k, k, k, k, k, k))));
    V.store(coded, 0, zero);
    V.store(coded, 16, zero);
    this.readBlocks(d, reader, pairs, hasY2 ? Block.WithY2 : Block.WithoutY2, hasY2 ? Block.WithoutY2 : Block.End);
    const low = V.load(narrow, coded, 0), high = V.load(narrow, coded, 16), kept = V.as8(V.u64x2(0n, hasY2 ? 0n : 255n));
    const context = (v: u8x16): u8x16 => V.and(V.gtSigned(zero, v), V.splat8(narrow, Decision.Tree));
    for (const edge of [above, left] as const) {
      V.store(edge, 0, context(low));
      V.store(edge, 16, V.or(context(high), V.and(V.load(narrow, edge, 16), kept)));
    }
    const having = (shift: Int<0, 2>): u32 =>
      int(V.topBits(V.as8(V.shl(V.as16(low), shift))) | (V.topBits(V.as8(V.shl(V.as16(high), shift))) << 16n)) >>> 0;
    const hasDc = coded[24] !== 0, any = (having(0) & 0xffffff) | (hasDc ? 0xffff : 0), found = having(1) & 0xffffff;
    const more = found | ((found & 0x330000) !== 0 ? 0x330000 : 0) | ((found & 0xcc0000) !== 0 ? 0xcc0000 : 0);
    const work = this.work, by = (type: BlockType, i: Int<0, 1>): U16<W> => V.as16(V.splat64(d, quantizers[2 * type + i]));
    requires(work.length >= Work.Size && quantizers.length >= 8);
    if (hasDc) {
      for (const line of [0, 32, 64, 96] as const)
        V.store(work, Work.Y2 + line, V.as8(this.take(d, 6, line, by(BlockType.Y2, line === 0 ? 0 : 1))));
      this.inverseWht();
    }
    const type = hasY2 ? BlockType.LumaWithoutDc : BlockType.LumaWithDc, firsts = V.u8x16(0, 1, 0, 1, 0, 1, 0, 1, 8, 9, 8, 9, 8, 9, 8, 9);
    let first = by(type, 0), rest = by(type, 1), nonZero: u32 = 0;
    for (let row = 0; row < 6; row++) {
      const these = 15 << (4 * row);
      if (row === 4) [first, rest] = [by(BlockType.Chroma, 0), by(BlockType.Chroma, 1)];
      if ((any & these) === 0) continue;
      let all = V.splat16(d, 0);
      for (let at = 0; at < 32; at += d.bytes) {
        const v0 = this.take(d, row, at, first), to = Work.Row * row + at;
        const put = (line: Int<0, 3>, v: U16<W>): void => V.store(work, to + 32 * line, V.as8(v));
        if ((more & these) === 0) {
          const dc = V.as16(V.shuffle(V.as8(v0), V.repeat(d, firsts)));
          const residual = V.shrSigned(V.addSaturatedSigned16(dc, V.splat16(d, 4)), 3);
          for (const line of [0, 1, 2, 3] as const) put(line, residual);
          all = V.or(all, dc);
          continue;
        }
        const v1 = this.take(d, row, at + 32, rest);
        inverseDct(d, v0, v1, this.take(d, row, at + 64, rest), this.take(d, row, at + 96, rest), put);
        if (V.isZero(V.and(V.or(V.magnitude16(v0), V.magnitude16(v1)), V.splat16(d, 65536 - LARGE)))) continue;
        const lines: Inline<Uint8Array, 64> = new Uint8Array(64), short = (having(2) & 0xffff) | (any & ~more);
        V.store(lines, 0, V.as8(v0));
        V.store(lines, 32, V.as8(v1));
        this.redoShort(to, (short >>> (4 * row + (at >> 3))) & ((1 << (d.bytes >> 3)) - 1), lines, lines.subarray(32));
      }
      if ((more & these) !== 0 || !V.isZero(all)) nonZero = (nonZero | these) >>> 0;
    }
    this.nonZero = nonZero;
  }
}

/** Where the four lines of a row are */
export function rowAt(nonZero: u32, row: Int<0, 5>): Int<0, 896> {
  "use inline";
  return either(((nonZero >>> (4 * row)) & 15) !== 0, Work.Row * row, Work.Zeros) & 896;
}
