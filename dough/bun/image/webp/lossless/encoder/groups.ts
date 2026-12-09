"use dough";
// Which tiles of an image share their five prefix codes. From webp/lossless/encoder/groups/{mod,tiles}.rs
import { i64, u64, wrapI64 } from "dough";
import { roomFor } from "../../../picture.ts";
import { Cluster, Counts, Parts } from "./cluster.ts";
import type { CacheBits } from "./copies.ts";
import { At, Estimate, lengthOf, startOf } from "./entropy.ts";
import type { Quality } from "./matches.ts";

const BINS = 64;
/** More clusters than this are a sign of tiles that have little in common. */
const MANY = 128;
const HUGE: i64 = 0x3fffffffffffffffn;

class Tile {
  constructor(
    readonly parts: Parts,
    /** The red, blue and alpha of all literals if they have the same, or -1 */
    readonly shared: int,
    /** A symbol above the 20 bits for how often it occurs. A tile that copies from other tiles cover has none. */
    readonly entries: Lasting<Uint32Array>,
  ) {}
}

/** The histogram of each tile, without the zeros */
export class TileHistograms {
  readonly tiles: Tile[] = [];
  private readonly found: Inline<Uint32Array, 2240> = new Uint32Array(2240);

  constructor(readonly cacheBits: CacheBits) {}

  /** Leaves `histogram` empty. */
  push(histogram: Uint32Array): void {
    const parts = new Parts(), found = this.found;
    let count = 0, shared = 0;
    for (let part = 0; part < 5; part++) {
      const before = count, alphabet = lengthOf(part, this.cacheBits);
      parts.set(part, Estimate.of(histogram, startOf(part), alphabet, (symbol, n) => void (found[count++] = (symbol << 20) | n)), alphabet);
      if (part > 0 && part < 4) shared = count === before + 1 && shared >= 0 ? shared * 4096 + (found[before] >>> 20) : -1;
    }
    for (const entry of found.subarray(0, count)) histogram[entry >>> 20] = 0;
    this.tiles.push(new Tile(parts, shared, found.slice(0, count)));
  }
}

/** Two clusters that cost less as one */
class Pair implements Value {
  constructor(
    readonly low: int,
    readonly high: int,
    readonly change: i64,
  ) {}

  has(index: int): boolean {
    return this.low === index || this.high === index;
  }

  replacing(old: int, by: int): Pair {
    const a = this.low === old ? by : this.low, b = this.high === old ? by : this.high;
    return new Pair(Math.min(a, b), Math.max(a, b), this.change);
  }
}

/** The best pair is first. */
class Queue {
  readonly pairs: Pair[] = [];

  private put(index: int, pair: Pair): void {
    const first = this.pairs[0], isBetter = index > 0 && pair.change < first.change;
    this.pairs[index] = isBetter ? first : pair;
    if (isBetter) this.pairs[0] = pair;
  }

  push(pair: Pair): void {
    this.put(this.pairs.push(pair) - 1, pair);
  }

  /** The last pair takes the place of one that is not kept. */
  update(kept: (pair: Pair) => Pair | null): void {
    for (let i = 0; i < this.pairs.length; ) {
      const pair = kept(this.pairs[i]);
      if (pair !== null) this.put(i++, pair);
      else {
        this.pairs[i] = this.pairs[this.pairs.length - 1];
        this.pairs.pop();
      }
    }
  }
}

class Clusters {
  readonly all: Cluster[] = [];
  /** By id, that of the cluster that it has gone into, in turns with its own */
  private readonly merged: int[] = [];
  private ids: int = 0;
  /** For each two ids, whether the clusters are known to cost no less as one */
  private staysApart: Lasting<Uint8Array> = new Uint8Array(0);
  private readonly counts: Counts;

  constructor(
    private readonly tiles: Tile[],
    private readonly cacheBits: CacheBits,
    /** For each tile the id of its cluster, then the index of its group */
    readonly ofTiles: Lasting<Uint16Array>,
  ) {
    this.counts = new Counts(cacheBits);
  }

  private with<R>(tile: Tile, use: (counts: Counts) => R): R {
    this.counts.fill(tile.parts, tile.entries);
    const result = use(this.counts);
    this.counts.clear(tile.entries);
    return result;
  }

  private add(index: int): void {
    this.ofTiles[index] = this.all.length;
    this.all.push(this.with(this.tiles[index], counts => new Cluster(this.all.length, counts, this.cacheBits)));
  }

  fill(used: int[]): void {
    for (const index of used) this.add(index);
  }

  /** Also merges those whose green, red and blue cost about the same. */
  fillByCost(used: int[], quality: Quality): void {
    const tiles = this.tiles, least: u64[] = [u64(HUGE), u64(HUGE), u64(HUGE)], most: u64[] = [0n, 0n, 0n];
    for (const index of used) {
      for (let i = 0; i < 3; i++) {
        const cost = tiles[index].parts.costs[i];
        [least[i], most[i]] = [cost < least[i] ? cost : least[i], cost > most[i] ? cost : most[i]];
      }
    }
    const level = (tile: Tile, i: u8): int =>
      (((4 - 1e-6) * Number(tile.parts.costs[i] - least[i])) / Math.max(Number(most[i] - least[i]), 1)) | 0;
    const halved = [256, 512, 1024].filter(many => tiles.length > many).length + (quality <= 50 ? 1 : 0), percent = i64(16 >> halved);
    const firsts = new Int32Array(BINS), refusals = new Uint8Array(BINS);
    firsts.fill(-1);
    // The last tile takes the place of one that has been merged.
    for (let front = 1, back = used.length, next = used[0]; next >= 0; ) {
      const index = next, tile = tiles[index], bin = 16 * level(tile, 0) + 4 * level(tile, 1) + level(tile, 2), first = firsts[bin];
      let isMerged = false;
      if (first >= 0) {
        const cluster = this.all[this.ofTiles[first]], alone = tile.parts.total();
        const limit = wrapI64(cluster.counts.parts.total() + alone - wrapI64(alone * percent + 50n) / 100n);
        if (tiles[first].shared === tile.shared || refusals[bin] >= 32) isMerged = this.with(tile, counts => cluster.add(counts, limit));
        else if (this.with(tile, counts => cluster.costWith(counts, limit, false)) >= 0n) refusals[bin]++;
        if (isMerged) this.ofTiles[index] = cluster.id;
      } else firsts[bin] = index;
      if (!isMerged) this.add(index);
      next = front >= back ? -1 : isMerged ? used[--back] : used[front++];
    }
  }

  /** If merging them changes the total by less than `limit` */
  private pair(i: int, j: int, limit: i64): Pair | null {
    const low = this.all[Math.min(i, j)], high = this.all[Math.max(i, j)];
    const isLarger = low.counts.parts.symbolsInAll() > high.counts.parts.symbolsInAll();
    const apart = wrapI64(low.counts.parts.total() + high.counts.parts.total());
    const cost = (isLarger ? low : high).costWith((isLarger ? high : low).counts, wrapI64(apart + limit), this.all.length > MANY);
    return cost < 0n ? null : new Pair(Math.min(i, j), Math.max(i, j), wrapI64(cost - apart));
  }

  private note(a: int, b: int, staysApart: u8): void {
    this.staysApart[a * this.ids + b] = this.staysApart[b * this.ids + a] = staysApart;
  }

  /** Into the first of the two */
  private merge(pair: Pair): void {
    const low = this.all[pair.low], high = this.all[pair.high];
    low.add(high.counts, HUGE);
    this.merged.push(high.id, low.id);
    for (let other = 0; other < this.ids; other++) this.note(low.id, other, 0);
  }

  /** The last takes its place. */
  private remove(index: int): void {
    this.all[index] = this.all[this.all.length - 1];
    this.all.pop();
  }

  /** Until there are fewer than `goal`, or it seems to lead nowhere */
  mergeRandomPairs(goal: int): void {
    const queue = new Queue(), rounds = this.all.length;
    this.ids = rounds;
    this.staysApart = new Uint8Array(rounds * rounds);
    for (let round = 0, fruitless = 1, seed = 1; round < rounds; round++, fruitless++) {
      const count = this.all.length, others = Math.max(count - 1, 1);
      if (count < goal || fruitless >= rounds >>> 1) return;
      let limit: i64 = queue.pairs.length > 0 ? queue.pairs[0].change : 0n;
      for (let i = count >>> 1; i > 0 && queue.pairs.length < 9; i--) {
        seed = ((seed & 0x7fffffff) * 48271) % 2147483647;
        const pick = seed % (others * count), a = Math.trunc(pick / others), b = (pick % others) + (pick % others >= a ? 1 : 0);
        const idA = this.all[a].id, idB = this.all[b].id;
        if (this.staysApart[idA * rounds + idB] !== 0) continue;
        const pair = this.pair(a, b, limit);
        if (pair !== null) queue.push(pair);
        if (pair !== null) limit = pair.change;
        else if (limit === 0n) this.note(idA, idB, 1);
      }
      if (queue.pairs.length === 0) continue;
      const best = queue.pairs[0];
      this.merge(best);
      queue.update(pair => {
        if (!pair.has(best.low) && !pair.has(best.high)) return pair.replacing(count - 1, best.high);
        const moved = pair.replacing(best.high, best.low);
        return moved.low === moved.high ? null : (this.pair(moved.low, moved.high, 0n)?.replacing(count - 1, best.high) ?? null);
      });
      this.remove(best.high);
      fruitless = 0;
    }
  }

  mergeBestPairs(): void {
    const queue = new Queue();
    const consider = (a: int, b: int): void => {
      const pair = this.pair(a, b, 0n);
      if (pair !== null) queue.push(pair);
    };
    for (let a = 0; a < this.all.length; a++) for (let b = a + 1; b < this.all.length; b++) consider(a, b);
    while (queue.pairs.length > 0) {
      const best = queue.pairs[0];
      this.merge(best);
      this.remove(best.high);
      queue.update(pair => (pair.has(best.low) || pair.has(best.high) ? null : pair.replacing(this.all.length, best.high)));
      for (let other = 0; other < this.all.length; other++) if (other !== best.low) consider(best.low, other);
    }
  }

  /** The index of the first of those that it adds the least to. With a good guess, the others are out sooner. */
  private bestFor(tile: Tile, counts: Counts, guess: int): int {
    let best = -1, least = HUGE;
    const lookAt = (index: int): void => {
      const cluster = this.all[index], alone = cluster.counts.parts.total();
      const cost = cluster.costWith(counts, wrapI64(alone + least + i64(index < best ? 1 : 0)), this.all.length > MANY);
      if (cost >= 0n) [best, least] = [index, wrapI64(cost - alone)];
    };
    lookAt(guess);
    // What stays apart from a cluster of nothing but this tile would get all its cost added.
    const own = this.all[guess], isAlone = tile.parts.sums[0] === own.counts.parts.sums[0] && least < tile.parts.total();
    for (let i = 0; i < this.all.length; i++)
      if (i !== best && !(isAlone && this.staysApart[own.id * this.ids + this.all[i].id] !== 0)) lookAt(i);
    return best;
  }

  assign(): void {
    const indices = new Uint16Array(this.ids), merged = this.merged;
    for (const [index, cluster] of this.all.entries()) indices[cluster.id] = index;
    for (let i = merged.length - 2; i >= 0; i -= 2) indices[merged[i]] = indices[merged[i + 1]];
    for (let i = 0, last = 0; i < this.tiles.length; i++) {
      const tile = this.tiles[i];
      if (tile.entries.length > 0) last = this.with(tile, counts => this.bestFor(tile, counts, indices[this.ofTiles[i]]));
      this.ofTiles[i] = last;
    }
  }
}

export class Groups {
  readonly ofTiles: Lasting<Uint16Array>;
  /** One after the other */
  readonly histograms: Lasting<Uint32Array>;

  constructor({ tiles, cacheBits }: TileHistograms, quality: Quality) {
    const clusters = new Clusters(tiles.slice(), cacheBits, new Uint16Array(tiles.length)), used: int[] = [];
    const goal = 1 + Math.trunc((quality * quality * quality * 99 + 500000) / 1000000);
    for (const [i, tile] of tiles.entries()) if (tile.entries.length > 0) used.push(i);
    if (used.length > 2 * BINS) clusters.fillByCost(used, quality);
    else clusters.fill(used);
    clusters.mergeRandomPairs(goal);
    if (clusters.all.length <= goal) clusters.mergeBestPairs();
    if (clusters.all.length > 1) clusters.assign();
    else clusters.ofTiles.fill(0);
    let highest = 0;
    for (const group of clusters.ofTiles) highest = Math.max(highest, group);
    this.ofTiles = clusters.ofTiles;
    this.histograms = new Uint32Array(roomFor(At.End * (highest + 1), 4));
    for (const [i, tile] of tiles.entries())
      for (const entry of tile.entries) this.histograms[At.End * this.ofTiles[i] + (entry >>> 20)] += entry & 0xfffff;
  }
}
