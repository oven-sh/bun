"use dough";
// The copies that make for the fewest bits, going by what symbols cost in a first attempt. From webp/lossless/encoder/cheapest.rs
import { requires, u64, wrapU64 } from "dough";
import { roomFor } from "../../../picture.ts";
import { Copies, keyOf } from "./copies.ts";
import type { Coding, Pixels } from "./copies.ts";
import { At, distanceCode, extraBitsOf, lengthOf, log2, ONE_BIT, prefixOf, startOf } from "./entropy.ts";
import { LONGEST, match } from "./matches.ts";

const MOST_INTERVALS = 500;
const SHORTEST_FOR_INTERVALS = 10;
const NEVER = 0xffffffffffffffffn;

/** Positions that the copy to `origin` can end with, at the same cost */
class Interval implements Value {
  constructor(
    readonly cost: u64,
    readonly origin: u32,
    readonly start: u32,
    readonly end: u32,
  ) {}

  from(start: u32): Interval {
    return new Interval(this.cost, this.origin, start, this.end);
  }

  upTo(end: u32): Interval {
    return new Interval(this.cost, this.origin, this.start, end);
  }
}

function prefixedCost(costs: Uint32Array, alphabet: At, number: u32): u64 {
  return u64(costs[alphabet + prefixOf(number)] + extraBitsOf(number) * ONE_BIT);
}

/** The cheapest way found so far to code everything up to and including each pixel */
class Search {
  /** A ring, for as far ahead as a copy from the end of a copy gets */
  private readonly costs: Lasting<BigUint64Array>;
  /** Of the last step */
  readonly lengths: Lasting<Uint16Array>;
  /** What the length of a copy to position 0 costs, by where it ends. One less than the length is what gets priced. */
  private readonly shortLengths: Inline<BigUint64Array, 16> = new BigUint64Array(16);
  private readonly longLengths: Interval[] = [];
  /** Offers that are yet to be made, which do not overlap. The earliest is last. */
  private readonly pending: Interval[] = [];
  /** Those that have been taken off and will be put back. The earliest is first. */
  private readonly passed: Interval[] = [];

  constructor(symbolCosts: Uint32Array, pixels: usize) {
    for (let start: u32 = 0; start < LONGEST; ) {
      const cost = prefixedCost(symbolCosts, At.Length, start), end = (Math.max(start, 1) + (1 << extraBitsOf(start))) >>> 0;
      const last = this.longLengths.length - 1;
      if (last >= 0 && this.longLengths[last].cost === cost) this.longLengths[last] = this.longLengths[last].upTo(end);
      else this.longLengths.push(new Interval(cost, 0, start, end));
      start = end;
    }
    for (let i = 0; i < 9; i++) this.shortLengths[i] = prefixedCost(symbolCosts, At.Length, i);
    this.costs = new BigUint64Array(pixels > 4096 ? 8192 : 1 << (32 - Math.clz32(Math.max(pixels - 1, 1))));
    this.costs.fill(NEVER);
    this.lengths = new Uint16Array(roomFor(pixels, 2));
  }

  private inRing(at: int): int {
    "use inline";
    return at & (this.costs.length - 1) & 8191;
  }

  offer(at: int, origin: int, cost: u64): void {
    "use inline";
    if (cost >= this.costs[this.inRing(at)]) return;
    this.costs[this.inRing(at)] = cost;
    this.lengths[at] = at - origin + 1;
  }

  /** Whether it is to be kept for later. Beyond a limit the offer is made right away. */
  private admits(it: Interval): boolean {
    if (this.pending.length + this.passed.length < MOST_INTERVALS) return it.start < it.end;
    for (let at = it.start; at < it.end; at++) this.offer(at, it.origin, it.cost);
    return false;
  }

  private insert(it: Interval): void {
    if (this.admits(it)) this.passed.push(it);
  }

  private merge(offered: Interval): void {
    const { pending, passed } = this;
    let fresh = offered;
    for (let last = pending.length - 1; last >= 0 && pending[last].start < fresh.end; last = pending.length - 1) {
      const old = pending[last];
      if (old.end > fresh.start && old.cost <= fresh.cost) {
        this.insert(fresh.upTo(old.start));
        fresh = fresh.from(old.end);
        if (fresh.start >= fresh.end) break;
      } else if (old.start >= fresh.start && old.end > fresh.end) {
        pending[last] = old.from(fresh.end);
        break;
      } else {
        pending.pop();
        if (old.end <= fresh.start) passed.push(old);
        else if (old.start < fresh.start) passed.push(old.upTo(fresh.start));
        if (old.end <= fresh.end) continue;
        if (this.admits(old.from(fresh.end))) pending.push(old.from(fresh.end));
        break;
      }
    }
    this.insert(fresh);
  }

  /** A copy to `origin` of up to `length` pixels, which costs `cost` and its length */
  offerCopy(origin: u32, length: u16, cost: u64): void {
    if (length < SHORTEST_FOR_INTERVALS) {
      for (let i = 0; i < length; i++) this.offer(origin + i, origin, wrapU64(cost + this.shortLengths[i]));
      return;
    }
    for (const it of this.longLengths) {
      if (it.start >= length) break;
      this.merge(new Interval(wrapU64(cost + it.cost), origin, (origin + it.start) >>> 0, (origin + Math.min(it.end, length)) >>> 0));
    }
    for (let i = this.passed.length - 1; i >= 0; i--) this.pending.push(this.passed[i]);
    this.passed.length = 0;
  }

  /** With the offer that is pending for `at` */
  costAhead(at: int): u64 {
    let i = this.pending.length - 1;
    while (i >= 0 && this.pending[i].end <= at) i--;
    if (i >= 0 && this.pending[i].start <= at) this.offer(at, this.pending[i].origin, this.pending[i].cost);
    return this.costs[this.inRing(at)];
  }

  /** Leaves the positions at which nothing beats the copy that has led to the one before at `cost`. Where it got to */
  leaveAlongCopy(from: int, cost: u64, hasNoOffer: (at: int) => boolean): int {
    "use inline";
    const last = this.pending.length - 1;
    if (last < 0 || this.pending[last].cost !== cost || this.pending[last].start > from) return from;
    const { origin, end } = this.pending[last], stop = Math.min(end, from + this.costs.length - this.inRing(from));
    let at = from;
    for (; at < stop && hasNoOffer(at) && this.costs[this.inRing(at)] > cost; at++) {
      this.costs[this.inRing(at)] = NEVER;
      this.lengths[at] = at - origin + 1;
    }
    return at;
  }

  /** The cost of the way to `at`, for which there will be no more offers */
  leave(at: int): u64 {
    "use inline";
    const pending = this.pending;
    for (let last = pending.length - 1; last >= 0 && pending[last].start <= at; last--) {
      if (pending[last].end > at) {
        this.offer(at, pending[last].origin, pending[last].cost);
        break;
      }
      pending.pop();
    }
    const cost = this.costs[this.inRing(at)];
    this.costs[this.inRing(at)] = NEVER;
    return cost;
  }
}

function turnIntoCosts(first: Coding, histogram: Uint32Array, pixels: Pixels): void {
  histogram.fill(0, At.Distance, At.Green);
  first.copies.each(
    pixels.argb.length,
    (from, to) => {},
    (length, distance) => void histogram[At.Distance + prefixOf(distanceCode(distance, pixels.width))]++,
  );
  for (let part = 0; part < 5; part++) {
    const counts = histogram.subarray(startOf(part), startOf(part) + lengthOf(part, first.cacheBits));
    let used = 0, sum = 0;
    for (const count of counts) [used, sum] = [used + (count !== 0 ? 1 : 0), sum + count];
    const all = used <= 1 ? 0 : log2(sum >>> 0);
    for (let i = 0; i < counts.length; i++) counts[i] = Math.max(all - log2(counts[i]), 0);
  }
}

/** `costs` is the histogram of the first attempt, and used up. */
export function cheapestCopies(pixels: Pixels, matches: Uint32Array, first: Coding, costs: Uint32Array): Copies {
  requires(costs.length >= At.End);
  turnIntoCosts(first, costs, pixels);
  const { argb, needed, width } = pixels, { cacheBits } = first, search = new Search(costs, matches.length);
  const isNothingFree = !costs.subarray(At.Green, At.Green + lengthOf(0, cacheBits)).includes(0);
  // `reach` is where the last copy that was offered ends.
  let costBefore = 0n, distanceCost = 0n, previous = 0, reach = 0;
  for (let at = 0; at < matches.length; ) {
    const pixel = argb[at], distance = matches[at] >>> 12, length = matches[at] & LONGEST;
    const literal = (): int =>
      costs[At.Green + ((pixel >>> 8) & 255)] + costs[At.Red + ((pixel >>> 16) & 255)] +
      costs[At.Blue + (pixel & 255)] + costs[At.Alpha + (pixel >>> 24)];
    const weighted = needed[at] <= cacheBits ? 68 * costs[At.Cache + keyOf(pixel, cacheBits)] : 82 * literal();
    search.offer(at, at, wrapU64(costBefore + u64(Math.trunc((weighted + 50) / 100))));
    if (length >= 2 && distance !== previous) {
      distanceCost = prefixedCost(costs, At.Distance, distanceCode(distance, width));
      search.offerCopy(at >>> 0, length, wrapU64(costBefore + distanceCost));
      reach = at + length;
    } else if (length >= 2 && at + length > reach) {
      // The match goes on for longer than a copy can be. The next copy starts as late as it can.
      let origin = at;
      while (origin < reach && matches[origin + 1] >>> 12 === distance) origin++;
      const before = origin > at ? search.costAhead(origin - 1) : costBefore;
      search.costAhead(origin);
      search.offerCopy(origin >>> 0, matches[origin] & LONGEST, wrapU64(before + distanceCost));
      reach = origin + (matches[origin] & LONGEST);
    }
    costBefore = search.leave(at++);
    previous = distance;
    if (length > SHORTEST_FOR_INTERVALS && isNothingFree)
      at = search.leaveAlongCopy(at, costBefore, next => matches[next] >>> 12 === distance && next + (matches[next] & LONGEST) <= reach);
  }
  const copies = new Copies();
  for (let end: int = matches.length; end > 0; ) {
    const length = search.lengths[end - 1];
    end = Math.max(end - Math.max(length, 1), 0);
    if (length > 1) copies.push(end, match(matches[end] >>> 12, length));
  }
  copies.reverse();
  return copies;
}
