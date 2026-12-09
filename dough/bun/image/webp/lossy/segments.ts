"use dough";
// From webp/lossy/encoder/{analysis,segments}.rs
import * as V from "dough";
import { int, store32 } from "dough";
import type { Cpu } from "dough";
import { bitCost } from "./costs.ts";
import { MACROBLOCK } from "./picture.ts";
import { alignedBytes, Edges, Quad, Quantizer, ROOM_FOR_PARTS } from "./quads.ts";
import type { Quantizers } from "./quads.ts";
import { AC_QUANTIZERS, DC_QUANTIZERS } from "./tables.ts";

export const CHROMA_DC_DELTA = -2;

/** How the coefficients that DC and TrueMotion leave spread over 32 bins */
function susceptibility<W extends Width>(d: Cpu<W>, blocks: Uint8Array, edges: Edges, bins: Uint8Array): u32 {
  const isChroma = blocks.length === 128, step = d.bytes >> 4, lowHalf = V.splat16(d, 255);
  let last = V.splat8(d, 0);
  for (let block = 0; 16 * block < blocks.length; block += step) {
    const x = isChroma ? ((block >> 1) & 2) + (block & 1) : block & 3, y = (isChroma ? block >> 1 : block >> 2) & 3;
    const q = Quad.columns(d, V.load(d, blocks, 16 * block)).minus(edges.predictNeighbors(d, x, y)).forwardDct(d);
    const binned = (a: U16<W>, b: U16<W>): U8<W> =>
      V.min8(V.pack16(V.shr(V.magnitude16(a), 3), V.shr(V.magnitude16(b), 3)), V.splat8(d, 31));
    const upper = binned(q.a, q.b), lower = binned(q.c, q.e);
    V.store(bins, 32 * block, upper);
    V.store(bins, 32 * block + d.bytes, lower);
    last = V.max8(last, V.max8(upper, lower));
  }
  const lasts: Inline<Uint8Array, 64> = new Uint8Array(64);
  V.store(lasts, 0, last);
  let folded = V.load(V.at128(d), lasts, 0), most0 = 0, most1 = 0;
  for (let at = 16; at < d.bytes; at += 16) folded = V.max8(folded, V.load(V.at128(d), lasts, at));
  folded = V.max8(folded, V.slide(folded, folded, 8));
  folded = V.max8(folded, V.slide(folded, folded, 4));
  folded = V.max8(folded, V.slide(folded, folded, 2));
  const last0 = V.lane(folded, 0), last1 = V.lane(folded, 1);
  // Until what is left would not fill a bin higher than the highest
  for (let bin = 0, left0: int = blocks.length, left1 = left0; bin < 32 && (left0 > most0 || left1 > most1); bin++) {
    let counts = V.splat8(d, 0), both = 0n;
    for (let at = 0; at < 2 * blocks.length; at += d.bytes) counts = V.sub(counts, V.eq(V.load(d, bins, at), V.splat8(d, bin)));
    const sums = V.or(V.sum8(V.as8(V.and(V.as16(counts), lowHalf))), V.shl(V.sum8(V.as8(V.shr(V.as16(counts), 8))), 32));
    for (let i = 0; i < d.bytes >> 3; i++) both += V.lane(sums, i);
    const even = int(both & 0xffffn), odd = int((both >> 32n) & 0xffffn);
    [most0, most1, left0, left1] = [Math.max(most0, even), Math.max(most1, odd), left0 - even, left1 - odd];
  }
  return Math.max(Math.trunc((510 * last0) / Math.max(most0, 1)), Math.trunc((510 * last1) / Math.max(most1, 1))) >>> 0;
}

function bottomOf(samples: Uint8Array, a: u16, b: u16): u8x16 {
  const d = V.simd128(), row = (at: u16): u32x4 => V.shr(V.as32(V.load(d, samples, at)), 24);
  return V.pack16(V.pack32(row(a), row(a + 16)), V.pack32(row(b), row(b + 16)));
}

function rightOf(samples: Uint8Array, a: u16, b: u16, c: u16, e: u16): u8x16 {
  const column = (at: u16): u32 => V.swap32(V.load32(samples, at + 12));
  return V.as8(V.u32x4(column(a), column(b), column(c), column(e)));
}

export function isSame(a: Uint8Array, b: Uint8Array): boolean {
  const d = V.simd128();
  for (let at = 0; at + 16 <= a.length; at += 16) if (!V.isZero(V.xor(V.load(d, a, at), V.load(d, b, at)))) return false;
  return true;
}

/** Fills `map` with how well each macroblock takes being quantized. The sum of that for chroma alone */
function analyze<W extends Width>(d: Cpu<W>, picture: Uint8Array, columns: u16, map: Uint8Array): int {
  const edges = new Edges(alignedBytes(d, ROOM_FOR_PARTS)), bins = new Uint8Array(512), nothing = V.splat8(V.simd128(), 0);
  const row = MACROBLOCK * columns;
  let sum = 0, luma: u32 = 0, chroma: u32 = 0;
  for (let i = 0, x = 0; i < map.length; i++, x = x + 1 < columns ? x + 1 : 0) {
    const at = (back: int): View<Uint8Array> =>
      picture.subarray(Math.max(MACROBLOCK * i - back, 0), Math.max(MACROBLOCK * (i + 1) - back, 0));
    const samples = at(0), left = at(MACROBLOCK), above = at(row), corner = at(row + MACROBLOCK), hasAbove = i >= columns, hasLeft = x > 0;
    const repeats = (back: int): boolean => isSame(at(back), at(back + MACROBLOCK));
    if (x < 2 || !repeats(0) || !repeats(MACROBLOCK) || (hasAbove && !(repeats(row) && repeats(row + MACROBLOCK)))) {
      const hasBoth = hasAbove && hasLeft;
      const lumaLeft = hasLeft ? rightOf(left, 240, 176, 112, 48) : nothing;
      const chromaLeft = hasLeft ? rightOf(left, 304, 272, 368, 336) : nothing;
      edges.set(
        d,
        hasAbove ? bottomOf(above, 192, 224) : nothing,
        hasAbove,
        lumaLeft,
        hasLeft,
        hasBoth ? bottomOf(corner, 192, 224) : nothing,
        false,
      );
      luma = susceptibility(d, samples.subarray(0, 256), edges, bins);
      edges.set(
        d,
        hasAbove ? bottomOf(above, 288, 352) : nothing,
        hasAbove,
        chromaLeft,
        hasLeft,
        hasBoth ? bottomOf(corner, 288, 352) : nothing,
        true,
      );
      chroma = susceptibility(d, samples.subarray(256), edges, bins);
    }
    map[i] = Math.max(255 - Math.trunc((3 * luma + chroma + 2) / 4), 0);
    sum += chroma;
  }
  return sum;
}

function fill(q: Quantizers, dc: u16, ac: u16, dcBias: u8, acBias: u8, sharpens: boolean): void {
  const rows = (at: Quantizer, first: u16, others: u16): void => {
    for (let i = 0; i < 8; i++) store32(q, at + 4 * i, (i === 0 ? first : others) * 0x10001);
  };
  const reciprocal = (step: u16): Int<0, 0x7fff> => Math.min(Math.trunc(131072 / Math.max(step, 4)), 0x7fff);
  rows(Quantizer.Steps, dc, ac);
  rows(Quantizer.Reciprocals, reciprocal(dc), reciprocal(ac));
  rows(Quantizer.Doubled, 2 * reciprocal(dc), 2 * reciprocal(ac));
  rows(Quantizer.Limits, (((128 - dcBias) << 10) - 1) & 0xffff, (((128 - acBias) << 10) - 1) & 0xffff);
  for (let i = 0; i < 16 && sharpens; i++)
    store32(q, Quantizer.Sharpening + 4 * i, ((30 * Math.min((i >> 2) + (i & 3), 3) * ac) >> 11) * 0x10001);
}

/** What the choice of modes for a macroblock goes by */
export class Coding {
  readonly luma: Quantizers = new Uint8Array(192);
  readonly lumaWithoutDc: Quantizers = new Uint8Array(192);
  readonly y2: Quantizers = new Uint8Array(192);
  readonly chroma: Quantizers = new Uint8Array(192);
  readonly subblockLambda: u16;
  readonly lumaLambda: u32;
  readonly chromaLambda: u32;
  readonly modeLambda: u16;
  readonly textureLambda: u16;
  readonly leastDistortion: u16;

  constructor(
    index: u8,
    chromaAcDelta: int,
    readonly diffusesErrors: boolean,
  ) {
    const dcs = DC_QUANTIZERS, acs = AC_QUANTIZERS, dc = dcs[index] & 255, ac = acs[index] & 511, y2Ac = y2AcStep(index);
    const chromaDc = dcs[Math.max(0, Math.min(index + CHROMA_DC_DELTA, 117))] & 255;
    const chromaAc = acs[Math.max(0, Math.min(index + chromaAcDelta, 127))] & 511;
    const lumaStep = (dc + 15 * ac + 8) >> 4, y2Step = (2 * dc + 15 * y2Ac + 8) >> 4, chromaStep = (chromaDc + 15 * chromaAc + 8) >> 4;
    fill(this.luma, dc, ac, 96, 110, true);
    this.lumaWithoutDc.set(this.luma);
    store32(this.lumaWithoutDc, Quantizer.Reciprocals, 0);
    fill(this.y2, 2 * dc, y2Ac, 96, 108, false);
    fill(this.chroma, chromaDc, chromaAc, 110, 115, false);
    this.subblockLambda = Math.max((3 * lumaStep * lumaStep) >> 7, 1);
    this.lumaLambda = 3 * y2Step * y2Step;
    this.chromaLambda = Math.max((3 * chromaStep * chromaStep) >> 6, 1);
    this.modeLambda = Math.max((lumaStep * lumaStep) >> 7, 1);
    this.textureLambda = (50 * lumaStep) >> 5;
    this.leastDistortion = 20 * dc;
  }
}

function y2AcStep(index: u8): Int<8, 1023> {
  return Math.max(Math.trunc(((AC_QUANTIZERS[index] & 511) * 155) / 100), 8);
}

export class Segments {
  /** The segment of each macroblock */
  readonly map: Lasting<Uint8Array>;
  readonly chromaAcDelta: int;
  /** How many are different */
  count: Int<1, 4> = 4;
  readonly indices: Inline<Uint8Array, 4> = new Uint8Array(4);
  readonly levels: Inline<Uint8Array, 4> = new Uint8Array(4);
  readonly mapProbabilities: Inline<Uint8Array, 3> = new Uint8Array(3);
  storesMap = false;
  mapCost: int = 0;
  private readonly forQuantizer: Inline<Int32Array, 4> = new Int32Array(4);
  private readonly forFilter: Inline<Int32Array, 4> = new Int32Array(4);

  constructor(
    picture: Uint8Array,
    columns: u16,
    private readonly quality: u8,
  ) {
    const map = new Uint8Array(Math.trunc(picture.length / MACROBLOCK)), widest = V.simd512(), wide = V.simd256();
    const chroma =
      widest !== null
        ? analyze(V.at256(widest), picture, columns, map)
        : wide !== null
          ? analyze(wide, picture, columns, map)
          : analyze(V.simd128(), picture, columns, map);
    this.chromaAcDelta = Math.min(Math.trunc(((Math.trunc(chroma / Math.max(map.length, 1)) - 64) * 10) / 140), 6);
    this.cluster(map);
    this.map = map;
  }

  /** k-means */
  private cluster(map: Uint8Array): void {
    const histogram = new Int32Array(256), nearest = new Uint8Array(256);
    let least = 255, most = 0, average = 0;
    for (const value of map) {
      histogram[value]++;
      [least, most] = [Math.min(least, value), Math.max(most, value)];
    }
    const centers = [1, 3, 5, 7].map<int>(n => 0 + least + Math.trunc((n * (most - least)) / 8));
    for (let round = 0, displaced = 5; round < 6 && displaced >= 5; round++) {
      const sums: int[] = [0, 0, 0, 0], weights: int[] = [0, 0, 0, 0];
      let n = 0, sum = 0;
      for (let value = 0; value < 256; value++) {
        if (histogram[value] === 0) continue;
        while (n < 3 && Math.abs(value - centers[n + 1]) < Math.abs(value - centers[n])) n++;
        nearest[value] = n;
        sums[n] += 0 + value * histogram[value];
        weights[n] += histogram[value];
      }
      displaced = 0;
      for (let i = 0; i < 4; i++) {
        if (weights[i] === 0) continue;
        const center = 0 + Math.trunc((sums[i] + (weights[i] >> 1)) / weights[i]);
        displaced += Math.abs(centers[i] - center);
        centers[i] = center;
        sum += center * weights[i];
      }
      average = Math.trunc((sum + (map.length >>> 1)) / Math.max(map.length, 1));
    }
    for (let i = 0; i < map.length; i++) map[i] = nearest[map[i]];
    const lowest = centers.reduce<int>((a, b) => Math.min(a, b), 255);
    const range = Math.max(centers.reduce<int>((a, b) => Math.max(a, b), 0) - lowest, 1);
    for (const [i, center] of centers.entries()) {
      this.forQuantizer[i] = Math.max(-127, Math.min(Math.trunc((255 * (center - average)) / range), 127));
      this.forFilter[i] = Math.trunc((255 * (center - lowest)) / range);
    }
  }

  startPass(): void {
    const { indices, levels } = this, quality = this.quality / 100, acs = AC_QUANTIZERS;
    const compression = Math.pow(quality < 0.75 ? quality * (2 / 3) : 2 * quality - 1, 1 / 3);
    for (let i = 0; i < 4; i++) {
      indices[i] =
        i < this.count ? (127 * (1 - Math.pow(compression, 1 - ((0.9 * 50) / 100 / 128) * this.forQuantizer[i]))) | 0 : indices[0];
      const level = Math.trunc((Math.min(acs[indices[i]] >> 2, 63) * 300) / (256 + (this.forFilter[i] & 255)));
      levels[i] = level < 2 ? 0 : Math.min(level, 63);
    }
    this.mergeEquals();
    if (this.count > 1) this.countMap();
  }

  private move(from: u8, to: u8): void {
    this.indices[to] = this.indices[from];
    this.levels[to] = this.levels[from];
    this.forQuantizer[to] = this.forQuantizer[from];
    this.forFilter[to] = this.forFilter[from];
  }

  private mergeEquals(): void {
    const merged = new Uint8Array(4), map = this.map;
    let count = 1;
    for (let i = 1; i < this.count; i++) {
      let equal = 0;
      while (equal < count && (this.indices[equal] !== this.indices[i] || this.levels[equal] !== this.levels[i])) equal++;
      merged[i] = equal;
      if (equal === count) this.move(i, count++);
    }
    if (count === this.count) return;
    for (let i = 0; i < map.length; i++) map[i] = merged[map[i]];
    for (let i = count; i < 4; i++) this.move(count - 1, i);
    this.count = count;
  }

  private countMap(): void {
    const counts: int[] = [0, 0, 0, 0];
    for (const segment of this.map) counts[segment]++;
    this.mapCost = 0;
    for (let i = 0; i < 3; i++) {
      const zeros = i === 0 ? counts[0] + counts[1] : counts[2 * i - 2], ones = i === 0 ? counts[2] + counts[3] : counts[2 * i - 1];
      const p = zeros + ones === 0 ? 255 : Math.trunc((255 * zeros + ((zeros + ones) >> 1)) / (zeros + ones)) & 255;
      this.mapProbabilities[i] = p;
      this.mapCost += zeros * bitCost(false, p) + ones * bitCost(true, p);
    }
    this.storesMap = this.mapProbabilities.some(p => p !== 255);
    if (!this.storesMap) this.map.fill(0);
  }

  coding(segment: u8): Coding {
    return new Coding(this.indices[segment], this.chromaAcDelta, this.quality <= 98);
  }

  /** To what it takes to smooth out these steps. The highest */
  raiseLevels(steps: Uint16Array): u8 {
    let highest: u8 = 0;
    for (let i = 0; i < 4; i++) {
      this.levels[i] = Math.max(this.levels[i], Math.min((steps[i] * y2AcStep(this.indices[i])) >> 3, 63));
      highest = Math.max(highest, this.levels[i]);
    }
    return highest;
  }
}
