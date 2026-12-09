"use dough";
// What it costs to code some tiles with the same prefix codes. From webp/lossless/encoder/groups/cluster.rs
import * as V from "dough";
import { ctz64, i64, popcount64, u64, wrapI64, wrapU64 } from "dough";
import type { Cpu } from "dough";
import { roomFor } from "../../../picture.ts";
import type { CacheBits } from "./copies.ts";
import { At, canRepeat, codeCost, Estimate, leastCodeCost, lengthOf, Population, startOf, xLog2 } from "./entropy.ts";

const ALL = 0xffffffffffffffffn;
const ENDS = 0xc000000000000003n;
type ByBlock = Inline<BigUint64Array, 64>;

/** About the symbols of each alphabet */
export class Parts {
  readonly symbols: Inline<Uint32Array, 8> = new Uint32Array(8);
  readonly sums: Inline<Uint32Array, 8> = new Uint32Array(8);
  readonly costs: Inline<BigUint64Array, 8> = new BigUint64Array(8);
  readonly leastCosts: Inline<BigUint64Array, 8> = new BigUint64Array(8);
  private readonly mosts: Inline<Uint32Array, 8> = new Uint32Array(8);
  private readonly products: Inline<BigUint64Array, 8> = new BigUint64Array(8);

  set(part: Int<0, 4>, { population, code }: Estimate, alphabet: u16): void {
    this.symbols[part] = population.symbols;
    this.sums[part] = population.sum;
    this.mosts[part] = population.most;
    this.products[part] = population.products;
    this.costs[part] = population.costWith(code, alphabet);
    this.leastCosts[part] = population.leastCost();
  }

  copy(from: Parts): void {
    this.symbols.set(from.symbols);
    this.sums.set(from.sums);
    this.mosts.set(from.mosts);
    this.products.set(from.products);
    this.costs.set(from.costs);
    this.leastCosts.set(from.leastCosts);
  }

  total(): i64 {
    const costs = this.costs;
    return wrapI64(costs[0] + costs[1] + costs[2] + costs[3] + costs[4]);
  }

  symbolsInAll(): int {
    const symbols = this.symbols;
    return symbols[0] + symbols[1] + symbols[2] + symbols[3] + symbols[4];
  }

  /** As if they had no symbol in common */
  with(other: Parts, part: Int<0, 4>): Population {
    "use inline";
    const symbols = (this.symbols[part] + other.symbols[part]) >>> 0, sum = (this.sums[part] + other.sums[part]) >>> 0;
    return new Population(symbols, sum, Math.max(this.mosts[part], other.mosts[part]), wrapU64(this.products[part] + other.products[part]));
  }
}

export class Counts {
  readonly parts = new Parts();
  readonly nonZero: ByBlock = new BigUint64Array(64);
  readonly products: ByBlock = new BigUint64Array(64);
  /** It ends one symbol behind the last block of the last alphabet. */
  readonly bySymbol: Lasting<Uint32Array>;

  constructor(cacheBits: CacheBits) {
    this.bySymbol = new Uint32Array(roomFor(((At.Green + lengthOf(0, cacheBits) + 63) & ~63) + 1, 4));
  }

  fill(parts: Parts, entries: Uint32Array): void {
    this.parts.copy(parts);
    for (const entry of entries) {
      this.nonZero[entry >>> 26] |= wrapU64(1n << u64((entry >>> 20) & 63));
      this.products[entry >>> 26] += xLog2(entry & 0xfffff);
      this.bySymbol[entry >>> 20] = entry & 0xfffff;
    }
  }

  clear(entries: Uint32Array): void {
    this.nonZero.fill(0n);
    this.products.fill(0n);
    for (const entry of entries) this.bySymbol[entry >>> 20] = 0;
  }

  /** With the count before and the one after */
  block(index: Int<1, 63>): View<Uint32Array> {
    "use inline";
    return this.bySymbol.subarray(64 * index - 1, 64 * index + 65);
  }
}

/** What 64 counts of one histogram and those of another add up to */
class Sums {
  readonly all: Inline<Uint32Array, 64> = new Uint32Array(64);
  /** Which are the same as the one before */
  repeats: u64 = 0n;
  products: u64 = 0n;
  most: u32 = 0;

  make<W extends Width>(d: Cpu<W>, a: Uint32Array, b: Uint32Array): void {
    let repeats = 0n, products = 0n, most = V.splat32(d, 0), highest: u32 = 0;
    for (let i = 0; i < 64; i += d.bytes >> 2) {
      const sums = V.add(V.load(d, a, i + 1), V.load(d, b, i + 1));
      repeats |= wrapU64(V.topBits32(V.eq(sums, V.add(V.load(d, a, i), V.load(d, b, i)))) << u64(i));
      most = V.max32(most, sums);
      V.store(this.all, i, sums);
    }
    for (let i = 0; i < d.bytes >> 2; i++) highest = Math.max(highest, V.lane(most, i));
    for (const sum of this.all) products = wrapU64(products + xLog2(sum));
    this.repeats = repeats;
    this.products = products;
    this.most = highest;
  }
}

/** What `add` would change */
class Changes {
  readonly sums = new Sums();
  readonly parts = new Parts();
  readonly codes: Inline<Int32Array, 8> = new Int32Array(8);
  readonly repeats: ByBlock = new BigUint64Array(64);
  readonly products: ByBlock = new BigUint64Array(64);
  readonly blockCodes: Inline<Int32Array, 64> = new Int32Array(64);
  blocks: u64 = 0n;
}
let shared: Changes | null = null;

/** The sum of the histograms of some tiles, and what it takes to tell the cost of adding more from what is added */
export class Cluster {
  readonly counts: Counts;
  private readonly codes: Inline<Int32Array, 8> = new Int32Array(8);
  private readonly blockCodes: Inline<Int32Array, 64> = new Int32Array(64);
  private readonly repeats: ByBlock = new BigUint64Array(64);
  private readonly changes: Changes = (shared ??= new Changes());

  constructor(
    /** How many were made before it */
    readonly id: int,
    first: Counts,
    private readonly cacheBits: CacheBits,
  ) {
    this.counts = new Counts(cacheBits);
    for (let part = 0; part < 5; part++) {
      const alphabet = lengthOf(part, cacheBits);
      for (let start = 0, before = 0n; start < alphabet; start += 64) {
        const index = ((startOf(part) + start) >> 6) & 63, repeats = canRepeat(start, alphabet);
        this.codes[part] += this.blockCodes[index] = codeCost(0n, repeats, before);
        before = this.repeats[index] = repeats;
      }
    }
    this.add(first, 0x7fffffffffffffffn);
  }

  private estimateWith<F extends Exact<boolean>>(isInFull: F, other: Counts, part: Int<0, 4>, alphabet: u16): Estimate {
    const { counts, changes } = this, sums = changes.sums, population = counts.parts.with(other.parts, part), wide = V.simd256();
    let code: int = this.codes[part], addedBefore = 0n, repeatsBefore = 0n, changedBefore = 0n;
    for (let start = 0; start < alphabet; start += 64) {
      const index = Math.min((startOf(part) + start) >> 6, 63), added = other.nonZero[index];
      const old = this.repeats[index], follows = addedBefore >> 63n;
      addedBefore = added;
      if ((added | follows | (changedBefore >> 61n)) === 0n) {
        repeatsBefore = old;
        changedBefore = 0n;
        continue;
      }
      const nonZero = counts.nonZero[index] | added, inBoth = counts.nonZero[index] & added;
      const a = counts.block(index), b = other.block(index);
      // Whether a count repeats only matters in a run of four.
      const third = nonZero & wrapU64(nonZero << 1n) & wrapU64(nonZero << 2n);
      const mayRepeat = (added & (third | (third >> 2n) | ENDS)) | follows;
      let repeats = old & ((added | wrapU64(added << 1n) | follows) ^ ALL);
      if (isInFull || popcount64(inBoth | mayRepeat) > 10) {
        if (wide !== null) sums.make(wide, a, b);
        else sums.make(V.simd128(), a, b);
        population.most = Math.max(population.most, sums.most);
        population.products = wrapU64(population.products + sums.products - counts.products[index] - other.products[index]);
        repeats = sums.repeats;
      } else {
        for (let left = inBoth; left !== 0n; left &= left - 1n) population.join(a[1 + (ctz64(left) & 63)], b[1 + (ctz64(left) & 63)]);
        for (let left = mayRepeat; left !== 0n; left &= left - 1n) {
          const i = ctz64(left) & 63, count = a[i + 1] + b[i + 1];
          repeats |= wrapU64(u64((a[i] + b[i] === count ? 1 : 0) | (a[i + 2] + b[i + 2] === count ? 2 : 0)) << u64(i));
        }
      }
      repeats &= canRepeat(start, alphabet);
      const blockCode = codeCost(nonZero, repeats, repeatsBefore);
      if (isInFull) {
        changes.blocks |= wrapU64(1n << u64(index));
        changes.repeats[index] = repeats;
        changes.products[index] = sums.products;
        changes.blockCodes[index] = blockCode;
      }
      code += blockCode - this.blockCodes[index];
      population.symbols = (population.symbols - popcount64(inBoth)) >>> 0;
      repeatsBefore = repeats;
      changedBefore = repeats ^ old;
    }
    return new Estimate(population, code);
  }

  /** Unless the cost would be `limit` or more. Whether it has */
  add(other: Counts, limit: i64): boolean {
    const { counts, changes } = this, d = V.simd128();
    changes.blocks = 0n;
    for (let part = 0; part < 5; part++) {
      const estimate = this.estimateWith(true, other, part, lengthOf(part, this.cacheBits));
      changes.codes[part] = estimate.code;
      changes.parts.set(part, estimate, lengthOf(part, this.cacheBits));
    }
    if (changes.parts.total() >= limit) return false;
    counts.parts.copy(changes.parts);
    this.codes.set(changes.codes);
    for (let left = changes.blocks; left !== 0n; left &= left - 1n) {
      const index = ctz64(left) & 63, to = counts.bySymbol.subarray(64 * index), from = other.bySymbol.subarray(64 * index);
      this.repeats[index] = changes.repeats[index];
      this.blockCodes[index] = changes.blockCodes[index];
      counts.products[index] = changes.products[index];
      counts.nonZero[index] |= other.nonZero[index];
      for (let i = 0; i < 64; i += 4) V.store(to, i, V.add(V.load(d, to, i), V.load(d, from, i)));
    }
    return true;
  }

  /** Not if nothing is added, or more of the only symbol */
  private costsMoreWith(other: Counts, part: Int<0, 4>): boolean {
    const added = other.parts.symbols[part];
    if (added !== 1 || this.counts.parts.symbols[part] !== 1) return added !== 0;
    for (let i = startOf(part) >> 6, end = startOf(part) + lengthOf(part, this.cacheBits); 64 * i < end; i++)
      if ((this.counts.nonZero[i & 63] & other.nonZero[i & 63]) !== 0n) return false;
    return true;
  }

  /** Close to the cost if the symbols are scattered. `otherwise` if they turn out not to be */
  private leastCostWith(other: Counts, part: Int<0, 4>, alphabet: u16, otherwise: u64): u64 {
    const counts = this.counts, population = counts.parts.with(other.parts, part);
    let stretches = 0, before = 0n;
    for (let start = 0; start < alphabet; start += 64) {
      const index = Math.min((startOf(part) + start) >> 6, 63), a = counts.block(index), b = other.block(index);
      const nonZero = counts.nonZero[index] | other.nonZero[index], inBoth = counts.nonZero[index] & other.nonZero[index];
      if (popcount64(inBoth) > 16) return otherwise;
      stretches += popcount64(nonZero & ((wrapU64(nonZero << 1n) | (before >> 63n)) ^ ALL));
      before = nonZero;
      population.symbols = (population.symbols - popcount64(inBoth)) >>> 0;
      for (let left = inBoth; left !== 0n; left &= left - 1n) population.join(a[1 + (ctz64(left) & 63)], b[1 + (ctz64(left) & 63)]);
    }
    return wrapU64(population.cost() + leastCodeCost(alphabet, population.symbols, stretches >>> 0));
  }

  /** Negative if it is `limit` or more, for which it pays to take a quick look first if that is likely */
  costWith(other: Counts, limit: i64, isLikely: boolean): i64 {
    const a = this.counts.parts, b = other.parts, least: Inline<BigUint64Array, 8> = new BigUint64Array(8);
    let total: i64 = 0n, more = 0;
    for (let part = 0; part < 5; part++) {
      if (this.costsMoreWith(other, part)) {
        const code = leastCodeCost(lengthOf(part, this.cacheBits), Math.max(a.symbols[part], b.symbols[part]), 1);
        least[part] = a.leastCosts[part] + b.leastCosts[part] + code;
        more |= 1 << part;
      } else least[part] = a.costs[part];
      total = wrapI64(total + i64(least[part]));
    }
    for (let part = 0; part < 5 && isLikely; part++) {
      if (((more >> part) & 1) === 0) continue;
      const closer = this.leastCostWith(other, part, lengthOf(part, this.cacheBits), least[part]);
      total = wrapI64(total + i64(closer) - i64(least[part]));
      least[part] = closer;
      if (total >= limit) return -1n;
    }
    for (let part = 0; part < 5; part++) {
      if (((more >> part) & 1) !== 0) {
        const alphabet = lengthOf(part, this.cacheBits), { population, code } = this.estimateWith(false, other, part, alphabet);
        total = wrapI64(total + i64(population.costWith(code, alphabet)) - i64(least[part]));
      }
      if (total >= limit) return -1n;
    }
    return total;
  }
}
