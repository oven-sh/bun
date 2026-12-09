"use dough";
"use on demand";
// How many bits it takes to code symbols that occur so and so often. From webp/lossless/encoder/{entropy,histogram,prefix,residuals}.rs
import * as V from "dough";
import { ctz64, int, popcount64, requires, u64, wrapU64 } from "dough";
import type { Cpu } from "dough";
import { NEIGHBORS } from "../shared.ts";

/** A cost is a number of bits times this. */
export const ONE_BIT = 1 << 23;
const ONE_BY_LN_2 = ONE_BIT * Math.LOG2E;
const ISOLATED_ZERO = 1840;
const CODE_LENGTH_CODE = 57 * ONE_BIT - 76336333;
const ALL = 0xffffffffffffffffn;

/** Where the five alphabets are in a histogram. All symbols have a neighbor on either side, and the one whose size varies is last. */
export const enum At {
  Red = 64,
  Blue = 320,
  Alpha = 576,
  Distance = 832,
  Green = 896,
  Length = 1152,
  Cache = 1176,
  End = 2240,
}

/** In the order of their codes in the file */
export function startOf(part: u8): Int<64, 896> {
  return part === 0 ? At.Green : At.Red + 256 * ((part - 1) & 3);
}

export function lengthOf(part: u8, cacheBits: Int<0, 10>): Int<40, 1304> {
  return part === 0 ? 280 + (cacheBits > 0 ? 1 << cacheBits : 0) : part === 4 ? 40 : 256;
}

const logs: Lasting<Uint32Array> = new Uint32Array(256);
let products: Lasting<BigUint64Array> = new BigUint64Array(0);
/** By rows up, then by 7 plus pixels to the left */
const neighborCodes: Lasting<Uint8Array> = new Uint8Array(128);

/** From the 8 highest bits */
function approximate(x: u32): int {
  const shift = (24 - Math.clz32(x | 256)) & 15;
  return (x & 0xffff) * ((logs[(x >>> shift) & 255] & 0x7ffffff) + shift * ONE_BIT) + 12102203 * (x & ((1 << shift) - 1));
}

/** For an image of so many pixels */
export function fillTables(pixels: u32): void {
  const known = products, size = Math.min(Math.max(pixels + 1, 4096), 65536);
  if (known.length >= size) return;
  products = new BigUint64Array(size);
  products.set(known);
  for (let x = 1; x < 256 && known.length === 0; x++) {
    logs[x] = Math.round(Math.log2(x) * ONE_BIT);
    products[x] = u64(Math.round(x * Math.log2(x) * ONE_BIT));
  }
  for (let x = Math.max(known.length, 256); x < size; x++) products[x] = u64(approximate(x));
  for (let i = 0; i < 120; i++) neighborCodes[(NEIGHBORS[i] & 0x70) + 15 - (NEIGHBORS[i] & 15)] = i + 1;
}

export function log2(x: u32): u32 {
  if (x < 256) return logs[x];
  if (x >= 65536) return (ONE_BY_LN_2 * Math.log(x) + 0.5) >>> 0;
  const shift = (24 - Math.clz32(x)) & 15, rough = (logs[(x >>> shift) & 255] & 0x7ffffff) + shift * ONE_BIT;
  return x < 4096 ? rough : (rough + Math.trunc((12102203 * (x & ((1 << shift) - 1)) + (x >>> 1)) / x)) >>> 0;
}

function largeProduct(x: u32): u64 {
  "use noinline";
  if (x < 65536) return u64(approximate(x));
  const exact = ONE_BY_LN_2 * x * Math.log(x) + 0.5, high = Math.floor(exact / 4294967296);
  return wrapU64(u64(high >>> 0) << 32n) | u64((exact - high * 4294967296) >>> 0);
}

/** `x * log2(x)` */
export function xLog2(x: u32): u64 {
  "use inline";
  return x < products.length ? products[x] : largeProduct(x);
}

export function bits(count: int): u64 {
  return wrapU64(u64(count) << 23n);
}

/** Bit `i` is set if the count at `at + i` is not zero. */
export function nonZeroIn(counts: Uint32Array, at: int): u64 {
  const d = V.simd128(), block = counts.subarray(at, at + 64), four = (i: u8): u32x4 => V.min32(V.load(d, block, i), V.splat32(d, 1));
  let zeros = 0n;
  for (const i of [0, 16, 32, 48] as const)
    zeros |= wrapU64(V.equalBits(V.pack16(V.pack32(four(i), four(i + 4)), V.pack32(four(i + 8), four(i + 12))), V.splat8(d, 0)) << u64(i));
  return zeros ^ ALL;
}

/** Of the counts that are not zero */
export class Population implements Value {
  constructor(
    public symbols: u32 = 0,
    public sum: u32 = 0,
    public most: u32 = 0,
    public products: u64 = 0n,
  ) {}

  add(count: u32): void {
    "use inline";
    this.sum = (this.sum + count) >>> 0;
    this.most = Math.max(this.most, count);
    this.products = wrapU64(this.products + xLog2(count));
  }

  /** Makes one symbol of two. */
  join(a: u32, b: u32): void {
    "use inline";
    const sum = (a + b) >>> 0;
    this.most = Math.max(this.most, sum);
    this.products = wrapU64(this.products + xLog2(sum) - xLog2(a) - xLog2(b));
  }

  private entropy(): u64 {
    const all = xLog2(this.sum);
    return all > this.products ? all - this.products : 0n;
  }

  /** The cost of the sum of two histograms is at least the sum of these. */
  leastCost(): u64 {
    const error = u64(3 * Math.min(this.symbols, this.sum >>> 8) * (ONE_BIT / 2) + 8 * ONE_BIT), entropy = this.entropy();
    return entropy > error ? entropy - error : 0n;
  }

  /** The entropy, or more where a prefix code cannot get near it */
  cost(): u64 {
    if (this.symbols <= 1) return 0n;
    const entropy = this.entropy();
    if (this.symbols === 2) return wrapU64(99n * bits(this.sum) + entropy + 50n) / 100n;
    const mix = this.symbols === 3 ? 950n : this.symbols === 4 ? 700n : 627n;
    const mixed = wrapU64(mix * bits(2 * this.sum - this.most) + (1000n - mix) * entropy + 500n) / 1000n;
    return mixed > entropy ? mixed : entropy;
  }

  /** `code` is what the blocks add up to. */
  costWith(code: int, alphabet: u16): u64 {
    return wrapU64(this.cost() + u64(CODE_LENGTH_CODE + (ISOLATED_ZERO * alphabet + code) * (ONE_BIT >> 10)));
  }
}

/** Of 256 symbols, without the cost of storing the code */
export function symbolsCost(counts: Uint32Array): u64 {
  const population = new Population();
  for (const count of counts) {
    if (count === 0) continue;
    population.symbols++;
    population.add(count);
  }
  return population.cost();
}

/**
 * What 64 symbols add to the cost of storing the code, in 1024ths of a bit, less what as many isolated zeros would. `repeats` says which
 * have the same count as the one before, and `before` is that of the block before. Runs of more than 3 are cheap.
 */
export function codeCost(nonZero: u64, repeats: u64, before: u64): i32 {
  "use inline";
  const late = repeats & (wrapU64(repeats << 1n) | (before >> 63n)) & (wrapU64(repeats << 2n) | (before >> 62n));
  const fourth = late & ((wrapU64(late << 1n) | (before >> 61n === 7n ? 1n : 0n)) ^ ALL);
  const runs = (of: u64, run: u16, saved: u16): int => popcount64(fourth & of) * (run - 3 * saved) - popcount64(late & of) * saved;
  return ((3360 - ISOLATED_ZERO) * popcount64(nonZero) + runs(nonZero ^ ALL, 1600, ISOLATED_ZERO - 240) + runs(nonZero, 2640, 2640)) | 0;
}

/** If each of the stretches without a zero and each gap between them was a long run */
export function leastCodeCost(alphabet: u16, symbols: u32, stretches: u32): u64 {
  return u64(CODE_LENGTH_CODE + (240 * alphabet + 480 * symbols + 4240 * stretches - 1600) * (ONE_BIT >> 10));
}

/** The symbols of a block that can repeat the one before */
export function canRepeat(start: int, alphabet: u16): u64 {
  "use inline";
  return (alphabet - start >= 64 ? ALL : (ALL >> u64((64 - alphabet + start) & 63))) & (start === 0 ? ALL - 1n : ALL);
}

export class Estimate implements Value {
  constructor(
    public population: Population,
    /** Of all blocks */
    public code: int,
  ) {}

  /** `found` gets each symbol that occurs. */
  static of(histogram: Uint32Array, start: u16, alphabet: u16, found: (symbol: int, count: u32) => void): Estimate {
    "use inline";
    const population = new Population();
    let code = 0, last: u32 = 0, nonZeroBefore = 0n, repeatsBefore = 0n;
    for (let at = 0; at < alphabet; at += 64) {
      const nonZero = nonZeroIn(histogram, start + at), follows = wrapU64(nonZero << 1n) | (nonZeroBefore >> 63n);
      let same = 0n;
      for (let left = nonZero; left !== 0n; left &= left - 1n) {
        const i = ctz64(left) & 63, count = histogram[start + at + i];
        same |= wrapU64(u64(count === last ? 1 : 0) << u64(i));
        last = count;
        population.add(count);
        found(start + at + i, count);
      }
      const repeats = ((same & follows) | ((nonZero | follows) ^ ALL)) & canRepeat(at, alphabet);
      code += codeCost(nonZero, repeats, repeatsBefore);
      population.symbols = (population.symbols + popcount64(nonZero)) >>> 0;
      nonZeroBefore = nonZero;
      repeatsBefore = repeats;
    }
    return new Estimate(population, code);
  }
}

/** A number of 1 or more is stored as a symbol for its highest bits, and so many bits as they are. */
export function extraBitsOf(number: u32): Int<0, 30> {
  "use inline";
  return 30 - Math.clz32(Math.max(number - 1, 0) | 2);
}

export function prefixOf(number: u32): Int<0, 63> {
  "use inline";
  const extra = extraBitsOf(number);
  return (2 * extra + (Math.max(number - 1, 0) >>> extra)) & 63;
}

export function distanceCode(distance: u32, width: u16): u32 {
  if (distance <= 7 * width + 8) {
    const up = Math.trunc(distance / Math.max(width, 1)), left = distance - up * width, right = width - left;
    if (left <= 8 && up <= 7) return neighborCodes[16 * up + 7 + left];
    if (right <= 7 && up < 7) return neighborCodes[16 * (up + 1) + 7 - right];
  }
  return (distance + 120) >>> 0;
}

export function addLiteral(histogram: Uint32Array, argb: u32): void {
  "use inline";
  requires(histogram.length >= At.End);
  histogram[At.Green + ((argb >>> 8) & 255)]++;
  histogram[At.Red + ((argb >>> 16) & 255)]++;
  histogram[At.Blue + (argb & 255)]++;
  histogram[At.Alpha + (argb >>> 24)]++;
}

export function addCopy(histogram: Uint32Array, length: u32, distance: u32): void {
  histogram[At.Length + prefixOf(length)]++;
  histogram[At.Distance + prefixOf(distance)]++;
}

/** How many bits of lengths and distances are stored as they are */
export function extraBitsIn(histogram: Uint32Array): int {
  let sum = 0;
  for (let i = 4; i < 40; i++) sum += ((i >> 1) - 1) * (histogram[At.Distance + i] + (i < 24 ? histogram[At.Length + i] : 0));
  return sum;
}

export function costOf(histogram: Uint32Array, cacheBits: Int<0, 10>): u64 {
  let cost = bits(extraBitsIn(histogram));
  for (let part = 0; part < 5; part++) {
    const { population, code } = Estimate.of(histogram, startOf(part), lengthOf(part, cacheBits), (symbol, count) => {});
    cost = wrapU64(cost + population.costWith(code, lengthOf(part, cacheBits)));
  }
  return cost;
}

/** Bit `i` is set if the count at `at + i` is zero, for 32 of them. */
function zerosIn<W extends Width>(d: Cpu<W>, tile: Uint16Array, at: Int<0, 224>): u64 {
  "use inline";
  const later = V.withAvx3(d), step = d.bytes >> 1;
  if (later !== null && d.bytes === 64) return V.sameBits(later, V.load(d, tile, at), V.splat16(d, 0));
  const some = (i: Int<0, 16>): u64 =>
    V.equalBits(V.unzip64(V.pack16(V.load(d, tile, at + i), V.load(d, tile, at + i + step))), V.splat8(d, 0));
  return d.bytes === 32 ? some(0) : some(0) | wrapU64(some(16) << 16n);
}

/** How often each value of a channel has occurred in the tiles so far */
export class Totals {
  private readonly counts: Inline<Uint32Array, 256> = new Uint32Array(256);
  private readonly products: Inline<BigUint64Array, 256> = new BigUint64Array(256);
  /**
   * What values near zero count for: in percent, for 1 and -1, 2 and -2 and so on. What is left of them by 100, then the lower 13 bits of
   * the hundreds, then the upper ones.
   */
  private readonly weights: Inline<Uint16Array, 48> = new Uint16Array(48);

  constructor(
    private readonly forZero: u8,
    forOne: u8,
  ) {
    for (let i = 0, weight: u32 = forOne * ONE_BIT; i < 15; i++, weight = Math.trunc((6 * weight + 5) / 10)) {
      const hundreds = Math.trunc(weight / 100);
      this.weights[i] = weight % 100;
      this.weights[16 + i] = hundreds & 8191;
      this.weights[32 + i] = hundreds >> 13;
    }
  }

  /** Most are near zero, so one loop goes from -32 to 31. */
  private each<W extends Width>(d: Cpu<W>, tile: Uint16Array, visit: (value: u8, count: u16) => void): void {
    "use inline";
    for (let at = 0; at < 256; at += 64) {
      const first = (at + 224) & 224;
      for (let left = (zerosIn(d, tile, first) | wrapU64(zerosIn(d, tile, at) << 32n)) ^ ALL; left !== 0n; left &= left - 1n) {
        const value = (first + ctz64(left)) & 255;
        visit(value, tile[value]);
      }
    }
  }

  add<W extends Width>(d: Cpu<W>, tile: Uint16Array): void {
    requires(tile.length >= 256);
    this.each(d, tile, (value, count) => {
      this.counts[value] += count;
      this.products[value] = xLog2(this.counts[value]);
    });
  }

  /** The sum of `(weight * count + 50) / 100` */
  private near(tile: Uint16Array): u64 {
    "use inline";
    const d = V.simd128(), backwards = V.u8x16(14, 15, 12, 13, 10, 11, 8, 9, 6, 7, 4, 5, 2, 3, 0, 1);
    const hundredth = (v: u16x8): u16x8 => V.shr(V.mulHigh16(v, V.splat16(d, 5243)), 3);
    let low = V.splat32(d, 0), high = low;
    for (const at of [0, 8] as const) {
      const count = V.add(V.load(d, tile, 1 + at), V.as16(V.shuffle(V.as8(V.load(d, tile, 248 - at)), backwards)));
      const rest = V.load(d, this.weights, at), hundreds = hundredth(count), below = V.sub(count, V.mul(hundreds, V.splat16(d, 100)));
      const small = V.mulAdd16(hundredth(V.add(V.mul(below, rest), V.splat16(d, 50))), V.splat16(d, 1));
      low = V.add(V.add(low, small), V.add(V.mulAdd16(hundreds, rest), V.mulAdd16(count, V.load(d, this.weights, 16 + at))));
      high = V.add(high, V.mulAdd16(count, V.load(d, this.weights, 32 + at)));
    }
    const pairs = V.add(V.zipLow(low, high), V.zipHigh(low, high)), both = V.lane(V.as64(V.add(pairs, V.pick32(pairs, 2, 3, 2, 3))), 0);
    return wrapU64((both & 0xffffffffn) + wrapU64((both >> 32n) << 13n));
  }

  /** The entropy of a tile by itself and with the totals, but for what all tiles of its size have in common */
  costOf<W extends Width>(d: Cpu<W>, tile: Uint16Array): int {
    requires(tile.length >= 256);
    const table = products, of = (x: u32): u64 => (x < table.length ? table[x] : largeProduct(x));
    let saved = wrapU64(u64(this.forZero * ONE_BIT * tile[0]) + this.near(tile) + 5n) / 10n;
    this.each(d, tile, (value, count) => {
      saved = wrapU64(saved + of(count) + of((this.counts[value] + count) >>> 0) - this.products[value]);
    });
    return 0 - int(saved & 0xffffffffffffn);
  }
}

export function clear<W extends Width>(d: Cpu<W>, counts: Uint16Array): void {
  "use inline";
  for (let at = 0; at + 64 <= counts.length; at += 64)
    for (let i = 0; i < 64; i += d.bytes >> 1) V.store(counts, at + i, V.splat16(d, 0));
}
