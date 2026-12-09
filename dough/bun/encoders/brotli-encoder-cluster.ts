// Made by tools/from-rust/bun.sh.
import { bitOf, copyOver, ctz64, int, subarray, u64, wrapU64 } from "dough";
import { USIZE_MAX, wrappingSub } from "../rust/core.ts";
import { positionFrom } from "../rust/lists.ts";
import type { D } from "../highway/lanes.ts";
import { Pulled, Vec, filled, filledFew, pinned, sortPart } from "../rust/vec.ts";
import { divCeil, nextMultipleOf } from "../rust/integers.ts";
import { copyCosts, copyCounts, reprice, sumUp, tally } from "../highway/brotli/costs.ts";
import { CLUSTER_LANES, CLUSTER_NONE, COMMAND_SYMBOLS, LITERAL_CONTEXTS, LITERAL_SYMBOLS, SMALL } from "./constants.ts";
import { BrotliSums, Clusters, Description } from "./records.ts";
import { Entry, Group, Items, Limit } from "./records-2.ts";
import { Prices, Symbols } from "./records-3.ts";
import { memoryEmpty_U64 } from "./encoders-bun-brotli-memory.ts";
import { fixedPointLog2 } from "./brotli-encoder-log2.ts";
import {
  memoryFilled_I32,
  memoryFilled_U32,
  memoryTryReserve_Entry,
  memoryTryReserve_Group,
  memoryTryReserve_I32s8,
  memoryTryReserve_U32,
  memoryTryReserve_U32s8,
  memoryTryReserve_U32s8s2,
} from "./brotli-memory.ts";
import { symbolSetMatching_U32Fn, symbolsNext } from "./brotli-encoder-symbol-set.ts";
import { brotliSumsDefault, descriptionDefault } from "./highway-brotli.ts";
import { tryZeroed_I32 } from "./encoders-bun-core-vec.ts";

export function entryDefault(cpu: D): Entry {
  return new Entry(0, 0);
}

export function itemsDefault(cpu: D): Pinned<Items> {
  return pinned(new Items(new Vec<Entry>(), new Vec<u32>()));
}

export function itemsPushCounts(cpu: D, items: Pinned<Items>, counts: Lasting<u32[]>): void {
  "use noinline";
  memoryTryReserve_U32(cpu, items.ends, 1);
  memoryTryReserve_Entry(cpu, items.entries, counts.length);
  const self = symbolSetMatching_U32Fn(cpu, counts, (count: u32): boolean => count !== 0);
  let iterator: Pinned<Symbols> = pinned(new Symbols(subarray(self.words, 0, self.wordCount), 0n, 0));
  for (;;) {
    const next: usize | null = symbolsNext(cpu, iterator);
    if (next === null) break;
    items.entries.push(new Entry(next >>> 0, counts[next]));
  }
  items.ends.push(items.entries.length);
}

/** One for each of the `contexts`, which are above the 8 bits of the literals. `zeros` are that again afterwards. */
export function itemsPushLiterals_FilterMapMapIterBlockFnFn(
  cpu: D,
  items: Pinned<Items>,
  blocks: Pulled<Lasting<u16[]>>,
  contexts: usize,
  zeros2: Lasting<u32[]>,
): void {
  "use noinline";
  const used: Lasting<u64[]> = filledFew<u64>(256, 0n);
  while (blocks.has()) {
    const block = blocks.take();
    for (const item of block) {
      const tagged = item % (LITERAL_CONTEXTS * LITERAL_SYMBOLS);
      zeros2[tagged] = (zeros2[tagged] + 1) >>> 0;
      used[0 + Math.trunc(tagged / 64)] |= wrapU64(1n << u64(tagged % 64));
    }
  }
  memoryTryReserve_U32(cpu, items.ends, contexts);
  const count = Math.trunc(16384 / 256);
  const count2 = Math.min(contexts, count);
  for (let i = 0; i < count2; i++) {
    const used2: [u64, u64, u64, u64] = [used[i * 4], used[i * 4 + 1], used[i * 4 + 2], used[i * 4 + 3]];
    const counts: Lasting<u32[]> = subarray(zeros2, i * 256, i * 256 + 256);
    memoryTryReserve_Entry(cpu, items.entries, LITERAL_SYMBOLS);
    const all: Lasting<u64[]> = [used2[0], used2[1], used2[2], used2[3]];
    for (let i2 = 0; i2 < 4; i2++) {
      const first = i2 * 64;
      let bits: u64 = all[i2];
      while (bits !== 0n) {
        const symbol = (first + ctz64(bits)) >>> 0;
        const at = symbol % LITERAL_SYMBOLS;
        const old = counts[at];
        counts[at] = 0;
        items.entries.push(new Entry(symbol, old));
        bits &= wrapU64(bits - 1n);
      }
    }
    items.ends.push(items.entries.length);
  }
}

/** `zeros` are that again afterwards. */
export function itemsPushSymbols(cpu: D, items: Pinned<Items>, symbols: Lasting<u16[]>, zeros2: Lasting<u32[]>): void {
  "use noinline";
  const start = items.entries.length;
  const room = Math.min(symbols.length, 0x400) + 1;
  memoryTryReserve_U32(cpu, items.ends, 1);
  memoryTryReserve_Entry(cpu, items.entries, room);
  items.entries.resize(start + room, entryDefault(cpu));
  let end: usize = start as usize;
  for (const symbol of symbols) {
    const at = symbol % 0x400;
    const at6 = end;
    items.entries.room[at6] = items.entries.room[at6].withSymbol(symbol);
    end += bitOf(zeros2[at] === 0);
    zeros2[at] = (zeros2[at] + 1) >>> 0;
  }
  items.entries.truncate(end);
  for (let i = start; i < items.entries.length; i++) {
    const at = items.entries.room[i].symbol % 0x400;
    const old = zeros2[at];
    zeros2[at] = 0;
    items.entries.room[i] = items.entries.room[i].withCount(old);
  }
  items.ends.push(end >>> 0);
}

export function itemsGet(cpu: D, items: Pinned<Items>, index: usize): Lasting<Entry[]> {
  "use inline";
  const at = wrappingSub(index, 1);
  const start: u32 | null = at < items.ends.length ? items.ends.room[at] : null;
  return subarray(items.entries.room, start !== null ? start : 0, items.ends.room[index]);
}

export function itemsAddTo(cpu: D, items: Pinned<Items>, index: usize, counts: Lasting<u32[]>): void {
  const all: Lasting<Entry[]> = itemsGet(cpu, items, index);
  for (const entry of all) {
    const at = entry.symbol;
    counts[at] = (counts[at] + entry.count) >>> 0;
  }
}

export function descriptionOf(cpu: D, alphabetSize: usize, percent: u32): Description {
  const hundredths: [u32, u32, u32, u32] =
    alphabetSize === LITERAL_SYMBOLS ? [600, 30, 230, 50] : alphabetSize === COMMAND_SYMBOLS ? [6000, 230, 50, 32] : [500, 140, 170, 0];
  const fixed = 0 + Math.trunc((Math.imul(Math.imul(hundredths[0], percent) >>> 0, 0x100) >>> 0) / 625);
  const perSymbol = 0 + Math.trunc((Math.imul(Math.imul(hundredths[1], percent) >>> 0, 0x100) >>> 0) / 625);
  const sparse = 0 + Math.trunc((Math.imul(Math.imul(hundredths[2], percent) >>> 0, 0x100) >>> 0) / 625);
  const uneven = 0 + Math.trunc((Math.imul(Math.imul(hundredths[3], percent) >>> 0, 0x100) >>> 0) / 625);
  const nearby = alphabetSize === LITERAL_SYMBOLS ? 24 : alphabetSize >>> 0;
  return new Description(fixed, perSymbol, sparse, uneven, fixedPointLog2(cpu, Math.fround(alphabetSize)) >>> 15, nearby);
}

export function costsOf(cpu: D, sums: Pinned<BrotliSums>, description: Description): Lasting<i32[]> {
  "use inline";
  const sums2 = pinned(sums.copy());
  const added: Lasting<i32[]> = filledFew<i32>(8, 0);
  const x: Lasting<u32[]> = filledFew<u32>(8, 0);
  const room: Lasting<i32[]> = filledFew<i32>(8, 0);
  const prices: [u32, u32, u32, u32, [u32, u32]] = [
    description.fixed,
    description.perSymbol,
    description.sparse,
    description.uneven,
    [description.log2Size, description.nearby],
  ];
  reprice(cpu, sums2.total, sums2.products, sums2.used, sums2.largest, sums2.eights, 0, 0, prices, x, 0xffffffff, room, added);
  return added;
}

/** For a prefix code and its symbols. See [`Prices::description`]. */
export function costOf(cpu: D, counts: Lasting<u32[]>, description: u32): i32 {
  "use noinline";
  let sums: Pinned<BrotliSums> = costOfSum(cpu, counts, SMALL);
  if (sums.largest[0] > SMALL) sums = costOfSum(cpu, counts, 0xffffffff);
  const all: Lasting<i32[]> = costsOf(cpu, sums, descriptionOf(cpu, counts.length, description));
  return all[0];
}

export function costOfSum(cpu: D, counts: Lasting<u32[]>, mask: u32): Pinned<BrotliSums> {
  "use inline";
  const sums = brotliSumsDefault(cpu);
  const length = counts.length;
  const count = Math.trunc(length / 8);
  for (let i = 0; i < count; i++) {
    const counts2: Lasting<u32[]> = subarray(counts, i * 8, i * 8 + 8);
    sumUp(cpu, counts2, mask, sums.total, sums.products, sums.used, sums.largest, sums.eights);
  }
  const all: Lasting<Lasting<u32[]>[]> = [sums.total, sums.products, sums.used];
  for (const sums2 of all) {
    let sum: u32 = 0;
    for (const item of sums2) {
      sum = (item + sum) >>> 0;
    }
    sums2[0] = sum;
  }
  let sum: u32 = 0;
  for (const item of sums.largest) {
    sum = Math.max(sum, item);
  }
  sums.largest[0] = sum;
  let sum2: u32 = 0;
  for (const item of sums.eights) {
    sum2 = (sum2 | item) >>> 0;
  }
  sums.eights[0] = sum2;
  return pinned(sums.copy());
}

export function groupDefault(cpu: D): Pinned<Group> {
  return pinned(
    new Group(
      brotliSumsDefault(cpu).moved(),
      [0, 0, 0, 0, 0, 0, 0, 0],
      brotliSumsDefault(cpu).moved(),
      [0, 0, 0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0, 0, 0],
    ),
  );
}

export function clustersDefault(cpu: D): Pinned<Clusters> {
  return pinned(
    new Clusters(
      0,
      descriptionDefault(cpu),
      false,
      new Vec<u32>(),
      new Vec<u32>(),
      new Vec<Pinned<Group>>(),
      new Vec<i32>(),
      new Vec<i32>(),
      new Vec<u32>(),
      0,
    ),
  );
}

export function clustersAddGroup(cpu: D, clusters: Pinned<Clusters>): void {
  const length = Math.trunc(clusters.counts.length / 16) + clusters.alphabetSize;
  memoryTryReserve_U32s8s2(cpu, clusters.counts, clusters.alphabetSize);
  clusters.counts.resize(length * 16, 0);
  if (Math.trunc(clusters.products.length / 8) < length) {
    memoryTryReserve_U32s8(cpu, clusters.products, clusters.alphabetSize);
    clusters.products.resize(length * 8, 0);
  }
  clusters.groups.push(groupDefault(cpu));
  clusters.added.add(filledFew<i32>(8, 0));
}

/** Notes what becomes of the first `count` clusters with `item`, and of `own` without it. */
export function clustersTryAdding(cpu: D, clusters: Pinned<Clusters>, item: Lasting<Entry[]>, own: usize, count: usize): void {
  "use noinline";
  if (clusters.isSmall) {
    clustersTryAddingBelow(cpu, clusters, SMALL, item, own, count);
  } else {
    clustersTryAddingBelow(cpu, clusters, 0xffffffff, item, own, count);
  }
}

export function clustersTryAddingBelow(
  cpu: D,
  clusters: Pinned<Clusters>,
  mask: u32,
  item: Lasting<Entry[]>,
  own: usize,
  count: usize,
): void {
  "use inline";
  const size = clusters.alphabetSize;
  const to = divCeil(count, CLUSTER_LANES);
  const to2 = Math.trunc(clusters.added.length / 8);
  const count2 = Math.min(to, to2);
  for (let index = 0; index < count2; index++) {
    const group = clusters.groups.room[index];
    const added: Lasting<i32[]> = subarray(clusters.added.room, index * 8, index * 8 + 8);
    const from = index * size;
    const to3 = Math.trunc(clusters.counts.length / 16);
    const from2 = index * size;
    const to4 = Math.trunc(clusters.products.length / 8);
    const counts: Lasting<u32[]> = subarray(clusters.counts.room, from * 16, to3 * 16);
    const products: Lasting<u32[]> = subarray(clusters.products.room, from2 * 8, to4 * 8);
    const signs: Lasting<u32[]> = filledFew<u32>(8, 0);
    const sums = group.triedSums;
    const costs: Lasting<i32[]> = group.triedCosts;
    copyCosts(cpu, costs, group.costs);
    copyCounts(cpu, sums.total, group.sums.total);
    copyCounts(cpu, sums.products, group.sums.products);
    copyCounts(cpu, sums.used, group.sums.used);
    copyCounts(cpu, sums.largest, group.sums.largest);
    copyCounts(cpu, sums.eights, group.sums.eights);
    const at = wrappingSub(own, index * CLUSTER_LANES);
    if (at < 8) {
      signs[at] = 0xffffffff;
      const symbol = group.mostFrequent[own % CLUSTER_LANES];
      let found: Entry | null = null;
      for (const item2 of item) {
        if (item2.symbol === symbol) {
          found = item2;
          break;
        }
      }
      const result: Entry | null = found;
      sums.largest[own % CLUSTER_LANES] = Math.max(sums.largest[own % CLUSTER_LANES] - (result !== null ? result.count : 0), 0);
    }
    let total: u32 = 0 as u32;
    let eights: u32 = 0 as u32;
    const to5 = Math.trunc(products.length / 8);
    const count3 = Math.min(item.length, to5);
    for (let i = 0; i < count3; i++) {
      const entry = item[i];
      const products2: Lasting<u32[]> = subarray(products, i * 8, i * 8 + 8);
      const next = (eights | (1 << ((0 + Math.trunc(entry.symbol / 8)) % 32))) >>> 0;
      total = (total + entry.count) >>> 0;
      eights = next;
      const old: Lasting<u32[]> = subarray(counts, entry.symbol * 2 * 8, (entry.symbol * 2 + 2) * 8);
      tally(cpu, old, entry.count, signs, mask, products2, sums.products, sums.used, sums.largest);
    }
    const prices: [u32, u32, u32, u32, [u32, u32]] = [
      clusters.description.fixed,
      clusters.description.perSymbol,
      clusters.description.sparse,
      clusters.description.uneven,
      [clusters.description.log2Size, clusters.description.nearby],
    ];
    reprice(cpu, sums.total, sums.products, sums.used, sums.largest, sums.eights, total, eights, prices, signs, mask, costs, added);
  }
}

/** What was tried last. */
export function clustersAdd(cpu: D, clusters: Pinned<Clusters>, item: Lasting<Entry[]>, sign: i32, cluster: usize): void {
  "use noinline";
  const lane = cluster % CLUSTER_LANES;
  const group = clusters.groups.room[0 + Math.trunc(cluster / CLUSTER_LANES)];
  const first = (0 + Math.trunc(cluster / CLUSTER_LANES)) * clusters.alphabetSize;
  const to = Math.trunc(clusters.counts.length / 16);
  const counts: Lasting<u32[]> = subarray(clusters.counts.room, first * 16, to * 16);
  const largest = group.triedSums.largest[lane];
  let mostFrequent: u32 = group.mostFrequent[lane];
  const to2 = Math.trunc(clusters.products.length / 8);
  const count = Math.min(item.length, to2 - first);
  for (let i = 0; i < count; i++) {
    const entry = item[i];
    const products: Lasting<u32[]> = subarray(clusters.products.room, (first + i) * 8, (first + i) * 8 + 8);
    const at = entry.symbol;
    const x = subarray(counts, at * 2 * 8, (at * 2 + 2) * 8);
    const count2: Lasting<u32[]> = subarray(x, 0, 8);
    const product: Lasting<u32[]> = subarray(x, 8, 16);
    count2[lane] = (count2[lane] + (Math.imul(sign, entry.count | 0) | 0)) >>> 0;
    product[lane] = products[lane];
    const isLargest = count2[lane] === largest;
    mostFrequent = isLargest ? entry.symbol : mostFrequent;
  }
  group.mostFrequent[lane] = mostFrequent;
  group.sums.total[lane] = group.triedSums.total[lane];
  group.sums.products[lane] = group.triedSums.products[lane];
  group.sums.used[lane] = group.triedSums.used[lane];
  group.sums.largest[lane] = largest;
  group.sums.eights[lane] = group.triedSums.eights[lane];
  group.costs[lane] = group.triedCosts[lane];
}

export function clustersCheapest(cpu: D, clusters: Pinned<Clusters>, count: usize): usize {
  const added: Lasting<i32[]> = subarray(clusters.added.room, 0, count);
  let sum: usize = 0;
  for (let item = 0; item < count; item++) {
    const best = sum;
    sum = added[item] < added[best] ? item : best;
  }
  return sum;
}

export function clustersMembers(cpu: D, clusters: Pinned<Clusters>, cluster: usize, room: Lasting<Entry[]>): Lasting<Entry[]> {
  const size = clusters.alphabetSize;
  let end: usize = 0 as usize;
  const from = (0 + Math.trunc(cluster / CLUSTER_LANES)) * size;
  const to = from + size;
  const rows = subarray(clusters.counts.room, from * 16, to * 16);
  const count = Math.trunc(rows.length / 16);
  for (let i = 0; i < count; i++) {
    const count2 = rows[i * 16 + (cluster & 7)];
    room[end] = new Entry(i, count2);
    end += bitOf(count2 !== 0);
  }
  return subarray(room, 0, end);
}

export function clustersSetGains(
  cpu: D,
  clusters: Pinned<Clusters>,
  cluster: usize,
  others: usize,
  borders: Lasting<i32[]>,
  room: Lasting<Entry[]>,
): void {
  const members: Lasting<Entry[]> = clustersMembers(cpu, clusters, cluster, room);
  clustersTryAdding(cpu, clusters, members, USIZE_MAX, others);
  const count = clusters.count;
  const cost = clusters.groups.room[0 + Math.trunc(cluster / CLUSTER_LANES)].costs[cluster % CLUSTER_LANES];
  for (let other = 0; other < others; other++) {
    const added = clusters.added.room[other];
    if (other !== cluster && clusters.groups.room[0 + Math.trunc(other / CLUSTER_LANES)].sums.used[other % CLUSTER_LANES] !== 0) {
      const gain = (((cost - added) | 0) + borders[cluster * count + other]) | 0;
      clusters.gains.room[cluster * count + other] = gain;
      clusters.gains.room[other * count + cluster] = gain;
    }
  }
}

/** The best pair first. Returns how many there are up to the last one that is left. */
export function clustersMerge(cpu: D, clusters: Pinned<Clusters>, change: i32): usize {
  const count = clusters.count;
  clusters.gains.become(memoryFilled_I32(cpu, -0x80000000, count * count));
  const borders = tryZeroed_I32(cpu, count * count);
  let previous: usize | null = null as usize | null;
  const all: Lasting<u32[]> = clusters.ofItem.all();
  for (const cluster of all) {
    if (cluster === CLUSTER_NONE) continue;
    const old = previous;
    previous = cluster;
    if (old !== null) {
      const at = old * count + cluster;
      borders.room[at] = (borders.room[at] + change) | 0;
      const at6 = cluster * count + old;
      borders.room[at6] = (borders.room[at6] + change) | 0;
    }
  }
  const room: Lasting<Entry[]> = filledFew<Entry>(704, entryDefault(cpu));
  for (let cluster = 1; cluster < count; cluster++) {
    clustersSetGains(cpu, clusters, cluster, cluster, borders.all(), room);
  }
  let left: usize = count;
  for (;;) {
    const all2: Lasting<i32[]> = clusters.gains.all();
    let sum: i32 = 0;
    for (const item of all2) {
      sum = Math.max(item, sum);
    }
    const all3: Lasting<i32[]> = clusters.gains.all();
    const best: usize | null = positionFrom(0, all3.length, i => all3[i] === sum);
    if (best === null) return left;
    const kept2 = 0 + Math.trunc(best / count);
    const gone = best % count;
    const members: Lasting<Entry[]> = clustersMembers(cpu, clusters, gone, room);
    clustersTryAdding(cpu, clusters, members, gone, gone + 1);
    clustersAdd(cpu, clusters, members, -1, gone);
    clustersAdd(cpu, clusters, members, 1, kept2);
    const all4: Lasting<u32[]> = clusters.ofItem.all();
    for (let i = 0; i < all4.length; i++) {
      all4[i] = all4[i] === gone >>> 0 ? kept2 >>> 0 : all4[i];
    }
    for (let other = 0; other < count; other++) {
      const at = kept2 * count + other;
      borders.room[at] = (borders.room[at] + borders.room[gone * count + other]) | 0;
      borders.room[other * count + kept2] = borders.room[kept2 * count + other];
      clusters.gains.room[gone * count + other] = -0x80000000;
      clusters.gains.room[other * count + gone] = -0x80000000;
    }
    while (clusters.groups.room[0 + Math.trunc((left - 1) / CLUSTER_LANES)].sums.used[(left - 1) % CLUSTER_LANES] === 0) {
      left--;
    }
    clustersSetGains(cpu, clusters, kept2, left, borders.all(), room);
  }
}

export function clustersReassign(cpu: D, clusters: Pinned<Clusters>, items: Pinned<Items>, change: i32): void {
  let previous: u32 = CLUSTER_NONE;
  const end = clusters.ofItem.length;
  for (let index = 0; index < end; index++) {
    const item: Lasting<Entry[]> = itemsGet(cpu, items, index);
    const old = clusters.ofItem.room[index];
    if (item.length === 0) continue;
    clustersTryAdding(cpu, clusters, item, old, clusters.count);
    const from = index + 1;
    let found: u32 | null = null;
    for (let i = from; i < clusters.ofItem.length; i++) {
      const item2 = clusters.ofItem.room[i];
      if (item2 !== CLUSTER_NONE) {
        found = item2;
        break;
      }
    }
    const result: u32 | null = found;
    const all: Lasting<u32[]> = [previous, result ?? CLUSTER_NONE];
    for (const neighbor of all) {
      const to = Math.trunc(clusters.added.length / 8) * 8;
      if (neighbor < to) clusters.added.room[neighbor] = (clusters.added.room[neighbor] - change) | 0;
    }
    const new_ = clustersCheapest(cpu, clusters, clusters.count);
    if (new_ !== old) {
      clustersAdd(cpu, clusters, item, -1, old);
      clustersAdd(cpu, clusters, item, 1, new_);
    }
    clusters.ofItem.room[index] = new_ >>> 0;
    previous = new_ >>> 0;
  }
}

/** Each item, from the largest on, goes where it adds the least. Empty ones get no cluster. */
export function clustersBegin(
  cpu: D,
  clusters: Pinned<Clusters>,
  items: Pinned<Items>,
  alphabetSize: usize,
  limit: Limit,
  description: u32,
): void {
  const next = descriptionOf(cpu, alphabetSize, description);
  clusters.alphabetSize = alphabetSize;
  clusters.description = next;
  clusters.count = 0;
  const all: Lasting<Entry[]> = items.entries.all();
  let sum: u32 = 0;
  for (const item of all) {
    sum = sum + item.count;
  }
  clusters.isSmall = sum <= 0 + Math.trunc(SMALL / 2);
  clusters.counts.length = 0;
  clusters.groups.length = 0;
  clusters.added.length = 0;
  memoryTryReserve_Group(cpu, clusters.groups, divCeil(limit.max, CLUSTER_LANES));
  memoryTryReserve_I32s8(cpu, clusters.added, divCeil(limit.max, CLUSTER_LANES));
  clusters.ofItem.become(memoryFilled_U32(cpu, CLUSTER_NONE, items.ends.length));
  const order = memoryEmpty_U64(cpu, items.ends.length);
  const end = items.ends.length;
  for (let item = 0; item < end; item++) {
    const all2: Lasting<Entry[]> = itemsGet(cpu, items, item);
    let sum2: u32 = 0;
    for (const item2 of all2) {
      sum2 = sum2 + item2.count;
    }
    if (sum2 === 0) continue;
    order.push(wrapU64(u64(~sum2 >>> 0) << 32n) | u64(item));
  }
  sortPart(order.room, 0, order.length, (x, y) => (x < y ? -1 : bitOf(x > y)));
  const all2: Lasting<u64[]> = order.all();
  for (const item of all2) {
    const index = int(item & 0xffffffffn);
    const choices = Math.min(limit.max, clusters.count + 1);
    if (choices > clusters.groups.length * CLUSTER_LANES) clustersAddGroup(cpu, clusters);
    clustersTryAdding(cpu, clusters, itemsGet(cpu, items, index), USIZE_MAX, choices);
    if (clusters.count >= limit.usual && clusters.count < limit.max) {
      const at = clusters.count;
      clusters.added.room[at] =
        (clusters.added.room[at] + (Math.imul(0 + Math.trunc(clusters.added.room[at] / 16), limit.surcharge) | 0)) | 0;
    }
    const cluster = clustersCheapest(cpu, clusters, choices);
    clustersAdd(cpu, clusters, itemsGet(cpu, items, index), 1, cluster);
    clusters.ofItem.room[index] = cluster >>> 0;
    clusters.count = Math.max(clusters.count, cluster + 1);
  }
}

/** Numbers them in the order they appear. */
export function clustersFind(
  cpu: D,
  clusters: Pinned<Clusters>,
  items: Pinned<Items>,
  alphabetSize: usize,
  limit: Limit,
  prices: Prices,
): void {
  clustersBegin(cpu, clusters, items, alphabetSize, limit, prices.firstDescription);
  if (clusters.count > 1) {
    clusters.description = descriptionOf(cpu, alphabetSize, prices.description);
    const all: Lasting<Pinned<Group>[]> = clusters.groups.all();
    for (const group of all) {
      copyOver(group.costs, 0, costsOf(cpu, pinned(group.sums.copy()), clusters.description));
    }
    clusters.count = clustersMerge(cpu, clusters, prices.change);
    if (clusters.count > 1) clustersReassign(cpu, clusters, items, prices.change);
  }
  const numbers: Lasting<(u32 | null)[]> = filled<u32 | null>(256, null);
  let changes: i32 = 0 as i32;
  const all: Lasting<u32[]> = clusters.ofItem.all();
  let found: u32 | null = null;
  for (const item of all) {
    if (item !== CLUSTER_NONE) {
      found = item;
      break;
    }
  }
  const result: u32 | null = found;
  let previous: u32 = result !== null ? result : 0;
  clusters.count = 0 as usize;
  const all2: Lasting<u32[]> = clusters.ofItem.all();
  for (let i = 0; i < all2.length; i++) {
    if (all2[i] !== CLUSTER_NONE && all2[i] !== previous) {
      changes = (changes + prices.change) | 0;
      previous = all2[i];
    }
    const at = previous;
    if (numbers[at] === null) {
      clusters.count++;
      numbers[at] = ((clusters.count >>> 0) - 1) >>> 0;
    }
    all2[i] = numbers[at]!;
  }
  if (clusters.groups.length === 1 && clusters.count >= 2) {
    const group = clusters.groups.room[0];
    const all3: Lasting<u32[]> = filledFew<u32>(704, 0);
    const all4: Lasting<Entry[]> = items.entries.all();
    for (const entry of all4) {
      const at = entry.symbol;
      all3[at] = (all3[at] + entry.count) >>> 0;
    }
    const together = costOf(cpu, subarray(all3, 0, nextMultipleOf(alphabetSize, CLUSTER_LANES)), prices.description);
    let sum: i32 = 0;
    for (const item of group.costs) {
      sum = sum + item;
    }
    if (together <= ((((sum + changes) | 0) + prices.several) | 0)) {
      clusters.count = 1;
      clusters.ofItem.room.fill(0, 0, clusters.ofItem.length);
    }
  }
}
