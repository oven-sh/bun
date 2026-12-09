"use dough";
"use on demand";
// What becomes of a macroblock with each mode of prediction, from jsc/bindings/highway_webp_encoder.cpp
import * as V from "dough";
import { load16, load64, requires, u64 } from "dough";
import type { Cpu } from "dough";
import { alignedBytes, blockBefore, bytesOf, dcsOf, decode, Edges, forPairs, isSaturated, levelOf, Quad, quantize } from "./quads.ts";
import { Quantizer, ROOM_FOR_PARTS, Slot, sumsOfTwo, textureDifference, withSignOf } from "./quads.ts";
import type { Quantized, Quantizers } from "./quads.ts";
import type { Coding } from "./segments.ts";
import { SOURCES } from "./subblocks.ts";

const K = 0x80;
export const Y2_SLOT = 16;
export const SUBBLOCK_SLOT = 17;

export const enum Work {
  Slots = 0,
  /** Of the blocks of luma as they are, four side by side */
  Columns = 10240,
  Spectra = 11264,
  Textures = 12288,
  Dcs = 12544,
  /** For each column of blocks and each mode 8 bytes, of which the first says whether the block above has levels other than zero */
  UsedAbove = 12736,
  /** Five rows of 32 bytes for what is above subblocks: from the eighth on the corner, 16 samples and 4 more on the right */
  Above = 12864,
  Left = 13056,
  Size = 13120,
}

/** What is known of a mode in the end, from its place as a subblock on */
export const enum Outcome {
  Error = Slot.Coefficients,
  Texture = Slot.Coefficients + 64,
  /** Of luma whether there are levels but the first, of chroma how many */
  AcCount = Slot.Coefficients + 128,
}

/** Of the 8 bytes for a mode. The 16 for its pair begin with those of the even one. */
export function placeOf(block: u8, mode: u8): Int<0, 9272> {
  "use inline";
  const n = 4 * block + mode;
  return Slot.Size * Math.min(n >> 3, 9) + 8 * (n & 7);
}

function withDc<W extends Width>(d: Cpu<W>, q: Quad<W>, work: Uint8Array, at: u8): Quad<W> {
  "use inline";
  return q.withFirst(V.as16(V.choose(V.repeat(d, V.u32x4(0xffffffff, 0, 0, 0)), V.as32(V.load(d, work, Work.Dcs + at)), V.as32(q.a))));
}

/**
 * Rows of 96 bytes, 16 for each pair of modes of subblocks, of which the sixth is the fifth again. Which averages of three and of two
 * it needs, then for each column which of these.
 */
function picks(): Uint8Array {
  const all = new Uint8Array(576);
  all.fill(K);
  for (let pair = 0; pair < 6; pair++) {
    const places: int[] = [];
    for (let i = 0; i < 32; i++) {
      const mode = 2 * Math.min(pair, 4) + (i & 1), x = i >> 3, y = (i >> 1) & 3, source = SOURCES[16 * mode + 4 * y + x];
      if (!places.includes(source)) places.push(source);
      if (mode > 0) all[96 * (2 + x) + 16 * pair + 4 * y + 2 * (i & 1)] = mode === 1 ? 4 * x + y : places.indexOf(source);
    }
    for (const [place, source] of places.entries()) all[96 * (source >> 4) + 16 * pair + place] = source & 15;
  }
  return all;
}
const PICKS = picks();
/** The first byte of each 8 from the block, or the next */
const SPREAD = bytesOf(64, i => ((i & 7) !== 0 ? K : i >> 5));
/** All but DC */
const MAY_BE_FLAT = bytesOf(72, i => (i >= 8 ? 128 : 0));

/** What is around a subblock: L L K J I X A B C D E F G H H */
export class Edge<W extends Width> implements Value {
  constructor(
    readonly samples: U8<W>,
    readonly ofThree: U8<W>,
    readonly ofTwo: U8<W>,
  ) {}

  static of<W extends Width>(d: Cpu<W>, work: Uint8Array, above: int, left: int): Edge<W> {
    "use inline";
    // A load that two widths share goes by way of a register.
    const side = d.bytes > 32 ? V.as8(V.splat64(d, load64(work, left - 3))) : V.as8(V.loadSplat32(d, work, left));
    const zero = V.splat8(d, 0), l = d.bytes > 32 ? 3 : 0, edge = V.or(
      V.shuffle(side, V.repeat(d, V.u8x16(l, l, l + 1, l + 2, l + 3, K, K, K, K, K, K, K, K, K, K, K))),
      V.shuffle(V.loadBlock(d, work, above), V.repeat(d, V.u8x16(K, K, K, K, K, 0, 1, 2, 3, 4, 5, 6, 7, 8, 8, K))),
    );
    const next = V.slide(edge, zero, 1), after = V.slide(edge, zero, 2);
    const outer = V.sub(V.average8(edge, after), V.and(V.xor(edge, after), V.splat8(d, 1)));
    return new Edge<W>(edge, V.average8(outer, next), V.average8(edge, next));
  }

  /** With the pairs from `pair` on */
  predict(d: Cpu<W>, pair: Int<0, 4>): Quad<W> {
    "use inline";
    requires(PICKS.length >= 576);
    const edge = this.samples, zero = V.splat8(d, 0), from = (row: u8): U8<W> => V.load(d, PICKS, 96 * row + 16 * pair);
    let sources = V.or(V.shuffle(this.ofThree, from(0)), V.shuffle(this.ofTwo, from(1))), dcs = zero;
    if (pair === 0) {
      const pick = (order: u8x16): U8<W> => V.shuffle(edge, V.repeat(d, order)), corner = V.shuffle(edge, V.splat8(d, 5));
      const above = pick(V.u8x16(6, 6, 6, 6, 7, 7, 7, 7, 8, 8, 8, 8, 9, 9, 9, 9));
      const left = pick(V.u8x16(4, 3, 2, 1, 4, 3, 2, 1, 4, 3, 2, 1, 4, 3, 2, 1));
      const trueMotion = V.subSaturated(V.addSaturated(above, V.subSaturated(left, corner)), V.subSaturated(corner, left));
      const sum = V.as32(V.sum8(pick(V.u8x16(1, 2, 3, 4, 6, 7, 8, 9, K, K, K, K, K, K, K, K))));
      dcs = V.as8(V.pick32(V.shr(V.add(sum, V.splat32(d, 4)), 3), 0, 0, 0, 0));
      const wide = V.withAvx2(d);
      const first = (a: U8<W>, b: U8<W>): U8<W> => (wide !== null ? V.as8(V.blend32(wide, V.as32(a), V.as32(b), 0xf0)) : a);
      [sources, dcs] = [first(trueMotion, sources), first(dcs, zero)];
    }
    const column = (x: u8): U16<W> => V.as16(V.or(V.shuffle(sources, from(2 + x)), dcs));
    return new Quad<W>(column(0), column(1), column(2), column(3));
  }
}

export class Trials {
  readonly edges: Edges;
  readonly work: Lasting<Uint8Array>;
  /** Of the blocks 1 and 2, then of 3: by pair, block, plane and mode */
  readonly dcErrors: Inline<Int16Array, 32> = new Int16Array(32);
  isY2Saturated = false;

  /** It begins where vectors had better. */
  constructor(room: Lasting<Uint8Array>) {
    this.work = room.subarray(0, Work.Size);
    this.edges = new Edges(room.subarray(Work.Size));
  }

  static of<W extends Width>(d: Cpu<W>): Trials {
    return new Trials(alignedBytes(d, Work.Size + ROOM_FOR_PARTS));
  }

  private prepare<W extends Width>(d: Cpu<W>, work: Uint8Array, luma: Uint8Array): void {
    "use inline";
    for (let block = 0; block < 16; block += d.bytes >> 4) {
      const columns = Quad.columns(d, V.load(d, luma, 16 * block)), spectrum = columns.spectrum();
      const at = 64 * (block & 12) + 16 * (block & 3);
      columns.store(work, Work.Columns + at);
      spectrum.store(work, Work.Spectra + at);
      V.store(work, Work.Textures + 16 * block, V.as8(spectrum.textures(d)));
    }
  }

  private original<W extends Width>(what: Work, block: Int<0, 15>, load: (at: int) => U8<W>): Quad<W> {
    "use inline";
    const row = (y: u8): U16<W> => V.as16(load(what + 64 * (block & 12) + 16 * (block & 3) + 64 * y));
    return new Quad<W>(row(0), row(1), row(2), row(3));
  }

  /** `above` has a byte for each column of blocks. */
  private setAbove<W extends Width>(d: Cpu<W>, work: Uint8Array, above: u32): void {
    "use inline";
    for (let x = 0; x < 4; x += d.bytes > 32 ? 2 : 1)
      V.store(work, Work.UsedAbove + 32 * x, V.shuffle(V.as8(V.splat32(d, above)), V.or(V.load(d, SPREAD, 0), V.splat8(d, x))));
  }

  /** Whether the blocks have levels other than zero, which `left` says of those before */
  private begin<W extends Width>(d: Cpu<W>, work: Uint8Array, q: Quantized<W>, first: Int<0, 1>, x: u8, left: U8<W>, at: int): U8<W> {
    "use inline";
    const isUsed = V.min8(q.ends, V.as8(V.splat64(d, 1n))), above = Work.UsedAbove + 32 * (x & 3);
    V.store(work, at + Slot.Ends, q.begin(d, V.add(V.load(d, work, above), blockBefore(d, left, isUsed)), first, work, at));
    V.store(work, above, isUsed);
    return isUsed;
  }

  /** Whether a level is too high for its symbol. `half` is as wide as two pairs at most. The flags have a byte for each block. */
  luma<W extends Width, H extends Width>(
    d: Cpu<W>,
    half: Cpu<H>,
    luma: Uint8Array,
    coding: Coding,
    above: u32,
    left: u32,
    y2Context: u8,
  ): boolean {
    const { work, edges } = this, step = d.bytes > 32 ? 2 : 1, load = (at: int): U8<W> => forPairs(d, work, at);
    requires(work.length >= Work.Size && luma.length >= 256);
    let magnitudes = V.splat8(d, 0), y2Magnitudes = V.splat8(half, 0);
    this.prepare(d, work, luma);
    for (let pair = 0; pair < 2; pair += half.bytes >> 4) {
      let withAc = V.splat8(d, 0);
      this.setAbove(d, work, above);
      for (let y = 0; y < 4; y++) {
        let isUsed = V.as8(V.splat64(d, u64((left >>> (8 * y)) & 1)));
        for (let x = 0; x < 4; x += step) {
          const block = 4 * y + x, at = placeOf(block, 2 * pair), prediction = edges.predict(d, x, y, pair);
          const coefficients = this.original(Work.Columns, block, load).minus(prediction).forwardDct(d);
          const q = quantize(d, coefficients, coding.lumaWithoutDc, true, work, at);
          prediction.store(work, at + Slot.Prediction);
          q.coefficients.store(work, at + Slot.Coefficients);
          V.store(work, at + Slot.FirstRow, V.as8(coefficients.a));
          isUsed = this.begin(d, work, q, 1, x, isUsed, at);
          withAc = V.or(withAc, isUsed);
          magnitudes = V.max8(magnitudes, q.magnitudes);
        }
      }
      const row = (block: u8): U8<H> => V.load(half, work, placeOf(block, 2 * pair) + Slot.FirstRow), y2At = placeOf(Y2_SLOT, 2 * pair);
      const column = (x: u8): U16<H> => dcsOf(row(x), row(4 + x), row(8 + x), row(12 + x));
      const y2 = new Quad<H>(column(0), column(1), column(2), column(3)).hadamardPass().transposed().hadamardPass().shifted(1);
      const q = quantize(half, y2, coding.y2, false, work, y2At), columns = q.coefficients.inverseWhtPass().transposed();
      V.store(work, y2At + Slot.Ends, q.begin(half, V.as8(V.splat64(half, u64(y2Context))), 0, work, y2At));
      y2Magnitudes = V.max8(y2Magnitudes, q.magnitudes);
      columns.withFirst(V.add(columns.a, V.splat16(half, 3))).inverseWhtPass().shifted(3).store(work, Work.Dcs, 32);
      let errors = V.splat32(d, 0), differences = errors;
      for (let block = 0; block < 16; block += step) {
        const at = placeOf(block, 2 * pair);
        const coefficients = withDc(d, Quad.load(d, work, at + Slot.Coefficients), work, 32 * (block & 3) + 4 * (block >> 2));
        const spectrum = decode(d, coefficients, Quad.load(d, work, at + Slot.Prediction), work, at).spectrum();
        errors = V.add(errors, spectrum.minus(this.original(Work.Spectra, block, load)).squares());
        differences = V.add(differences, textureDifference(d, spectrum.textures(d), V.as32(load(Work.Textures + 16 * block))));
      }
      const to = placeOf(Y2_SLOT, 2 * pair);
      V.store(work, to + Outcome.Error, V.as8(V.shr(sumsOfTwo(this.ofBoth(d, errors)), 4)));
      V.store(work, to + Outcome.Texture, V.as8(this.ofBoth(d, differences)));
      V.store(work, to + Outcome.AcCount, V.as8(this.ofBoth(d, V.as32(withAc))));
    }
    this.isY2Saturated = isSaturated(half, y2Magnitudes);
    return isSaturated(d, magnitudes);
  }

  /** The sum over the blocks that are side by side */
  private ofBoth<W extends Width>(d: Cpu<W>, v: U32<W>): U32<W> {
    "use inline";
    return d.bytes > 32 ? V.add(v, V.as32(blockBefore(d, V.as8(v), V.as8(v)))) : v;
  }

  /** Quantizes the DCs of chroma, each with the errors of those above and to the left, which are by block and plane. */
  private diffuse<W extends Width>(d: Cpu<W>, work: Uint8Array, quantizer: Quantizers, pair: Int<0, 1>, errors: Uint8Array): void {
    "use inline";
    const each = (at: Quantizer): U16<W> => V.splat16(d, load16(quantizer, at));
    const above = V.as64(V.loadBlock(d, errors, 0)), left = V.as64(V.loadBlock(d, errors, 48));
    const row = (block: u8): U8<W> => V.load(d, work, placeOf(block, 2 * pair) + Slot.Coefficients);
    /** Half of the error */
    const pass = (a: u8, b: u8, fromAbove: U64<W>, fromLeft: U64<W>, to: u8): U64<W> => {
      const passed = V.add(V.as16(fromLeft), V.shrSigned(V.mul(V.as16(fromAbove), V.splat16(d, 7)), 3));
      const corrected = V.add(dcsOf(row(a), row(4 + a), row(b), row(4 + b)), passed);
      const quantized = withSignOf(corrected, V.mul(levelOf(d, V.magnitude16(corrected), each), each(Quantizer.Steps)));
      V.store(work, Work.Dcs + to, V.as8(quantized));
      return V.as64(V.shrSigned(V.sub(corrected, quantized), 1));
    };
    const e0 = pass(0, 0, above, left, 0), e12 = pass(1, 2, V.zipLow(V.zipHigh(above, above), e0), V.zipHigh(V.zipLow(e0, e0), left), 32);
    V.store(this.dcErrors, d.bytes > 16 ? 0 : 8 * pair, V.as16(e12));
    V.store(this.dcErrors, d.bytes > 16 ? 16 : 16 + 8 * pair, V.as16(pass(3, 3, V.zipLow(e12, e12), V.zipHigh(e12, e12), 64)));
  }

  /** `errors` has those from above, and 48 bytes on those from the left. */
  chroma<W extends Width, H extends Width>(
    d: Cpu<W>,
    half: Cpu<H>,
    chroma: Uint8Array,
    coding: Coding,
    above: u32,
    left: u32,
    errors: Uint8Array,
  ): boolean {
    const { work, edges } = this, step = d.bytes > 32 ? 2 : 1;
    requires(work.length >= Work.Size && chroma.length >= 128 && errors.length >= 64);
    const original = (block: Int<0, 7>): Quad<W> => Quad.columns(d, forPairs(d, chroma, 16 * (block & (8 - step))));
    let magnitudes = V.splat8(d, 0);
    for (let pair = 0; pair < 2; pair += half.bytes >> 4) {
      for (let block = 0; block < 8; block += step) {
        const at = placeOf(block, 2 * pair), prediction = edges.predict(d, ((block >> 1) & 2) + (block & 1), block >> 1, pair);
        prediction.store(work, at + Slot.Prediction);
        original(block).minus(prediction).forwardDct(d).store(work, at + Slot.Coefficients);
      }
      if (coding.diffusesErrors) this.diffuse(half, work, coding.chroma, pair, errors);
      let sums = V.splat32(d, 0), counts = V.splat8(d, 0);
      this.setAbove(d, work, above);
      for (let y = 0; y < 4; y++) {
        let isUsed = V.as8(V.splat64(d, u64((left >>> (8 * y)) & 1)));
        for (let x = 0; x < 2; x += step) {
          const block = 2 * y + x, at = placeOf(block, 2 * pair), plain = Quad.load(d, work, at + Slot.Coefficients);
          const coefficients = coding.diffusesErrors ? withDc(d, plain, work, 32 * x + 40 * (y & 1) + 2 * (y & 2)) : plain;
          const q = quantize(d, coefficients, coding.chroma, false, work, at);
          const decoded = decode(d, q.coefficients, Quad.load(d, work, at + Slot.Prediction), work, at);
          isUsed = this.begin(d, work, q, 0, (y & 2) + x, isUsed, at);
          magnitudes = V.max8(magnitudes, q.magnitudes);
          counts = V.add(counts, q.acCounts);
          sums = V.add(sums, decoded.minus(original(block)).squaresOfEach());
        }
      }
      const to = placeOf(Y2_SLOT, 2 * pair), all = this.ofBoth(d, sums);
      V.store(work, to + Outcome.Error, V.as8(V.add(V.pick32(all, 0, 0, 1, 1), V.pick32(all, 2, 2, 3, 3))));
      V.store(work, to + Outcome.AcCount, V.as8(this.ofBoth(d, V.as32(V.sum8(counts)))));
    }
    return isSaturated(d, magnitudes);
  }

  /**
   * Keeps the predictions of the last six modes. The lowest that one of them gets of what `costs` has for it from `at` on, times
   * `lambda`, plus the distortion without any levels, which is taken to be `most` at most
   */
  predictDiagonals<W extends Width>(
    d: Cpu<W>,
    work: Uint8Array,
    edge: Edge<W>,
    block: Int<0, 15>,
    costs: Uint16Array,
    at: int,
    lambda: u16,
    most: u32,
  ): u32 {
    "use inline";
    const original = this.original(Work.Columns, block, from => V.loadBlock(d, work, from));
    let least = V.splat32(d, 0);
    for (const pair of [2, 3, 4] as const) {
      if (((pair - 2) & ((d.bytes >> 4) - 1)) !== 0) continue;
      const prediction = edge.predict(d, pair), squares = original.minus(prediction).squaresOfEach();
      const distortions = V.min32(V.shl(V.add(squares, V.pick32(squares, 2, 3, 0, 1)), 8), V.splat32(d, most));
      const rates = V.mulAdd16(V.as16(V.widenLow16(V.load(d, costs, at + 4 * (pair - 2)))), V.as16(V.splat32(d, lambda)));
      prediction.store(work, placeOf(SUBBLOCK_SLOT, 2 * pair) + Slot.Prediction);
      least = pair === 2 ? V.add(rates, distortions) : V.min32(least, V.add(rates, distortions));
    }
    if (d.bytes > 32) least = V.min32(V.evenBlocks(least, least), V.oddBlocks(least, least));
    if (d.bytes > 16) least = V.min32(least, V.oddBlocks(least, least));
    return V.lane(V.min32(least, V.pick32(least, 1, 0, 3, 2)), 0);
  }

  /** With the first two pairs of modes or the last three. Errors are distortions, times 256. Whether a level is too high for its symbol */
  subblock<W extends Width>(
    d: Cpu<W>,
    work: Uint8Array,
    first: Int<0, 2>,
    predict: (pair: Int<0, 4>) => Quad<W>,
    context: u8,
    block: Int<0, 15>,
    coding: Coding,
  ): boolean {
    "use inline";
    const load = (at: int): U8<W> => V.loadBlock(d, work, at), lambda = V.as16(V.splat32(d, coding.textureLambda));
    let magnitudes = V.splat8(d, 0);
    for (const i of [0, 1, 2] as const) {
      if ((i & ((d.bytes >> 4) - 1)) !== 0 || i > (first >> 1) + 1) continue;
      const pair = first + i, prediction = predict(pair), at = placeOf(SUBBLOCK_SLOT, 2 * pair);
      const q = quantize(d, this.original(Work.Columns, block, load).minus(prediction).forwardDct(d), coding.luma, true, work, at);
      const ends = q.begin(d, V.as8(V.splat64(d, u64(context))), 0, work, at);
      // From 4 on, the difference is not negative.
      const flat = V.and(V.sub(V.as8(V.sum8(q.acCounts)), V.splat8(d, 4)), V.load(d, MAY_BE_FLAT, pair === 0 ? 0 : 8));
      V.store(work, at + Slot.Ends, V.or(ends, flat));
      const spectrum = decode(d, q.coefficients, prediction, work, at).spectrum();
      const weighted = V.mulAdd16(V.as16(textureDifference(d, spectrum.textures(d), V.as32(load(Work.Textures + 16 * block)))), lambda);
      const rounded = V.and(V.add(weighted, V.splat32(d, 128)), V.splat32(d, 0xffffff00));
      const errors = sumsOfTwo(spectrum.minus(this.original(Work.Spectra, block, load)).squares());
      V.store(work, at + Outcome.Error, V.as8(V.add(V.shl(errors, 4), rounded)));
      magnitudes = i === 0 ? q.magnitudes : V.max8(magnitudes, q.magnitudes);
    }
    return isSaturated(d, magnitudes);
  }
}
