// Made by tools/from-rust/bun.sh.
import { bitOf, clz64, int, subarray, u64, wrapU64 } from "dough";
import { lastPositionFrom, positionFrom } from "../rust/lists.ts";
import { ctz32 } from "../rust/numbers.ts";
import type { D } from "../highway/lanes.ts";
import { Vec, filled, filledFew, pinned, reversePart } from "../rust/vec.ts";
import { divCeil } from "../rust/integers.ts";
import { blockCosts, findSwitches } from "../highway/brotli/costs.ts";
import { BLOCK_SPLITTER_BIT, BLOCK_SPLITTER_LANES, CLUSTER_BIT, MAX_TYPES, POINT } from "./constants.ts";
import { Block, BlockSplit, Clusters } from "./records.ts";
import { Items, Limit } from "./records-2.ts";
import { PathFinder, Prices, Tuning } from "./records-3.ts";
import { fixedPointLog2 } from "./brotli-encoder-log2.ts";
import { memoryFilled_Block, memoryTryReserve_Block, memoryTryReserve_U16s16, memoryTryReserve_U32 } from "./brotli-memory.ts";
import { countSymbols } from "./brotli-encoder-histogram.ts";
import { clustersBegin, clustersFind, costOf, itemsAddTo, itemsPushSymbols } from "./brotli-encoder-cluster.ts";
import { tryZeroed_U16s2, tryZeroed_U32 } from "./encoders-bun-core-vec.ts";

export function blockSplitSingle(cpu: D, length: usize): BlockSplit {
  const length2 = length >>> 0;
  return new BlockSplit(1, memoryFilled_Block(cpu, new Block(0, length2), 1));
}

export function blockSplitterSplit(
  cpu: D,
  data: Lasting<u16[]>,
  size: usize,
  inputSize: usize,
  tuning: Tuning,
  items: Pinned<Items>,
  clusters: Pinned<Clusters>,
): BlockSplit {
  const most = 0 + Math.trunc(data.length / tuning.sampleLength);
  const samples = Math.min(most, Math.min(Math.max(0 + Math.trunc(most / 4), 16), 64));
  if (samples < 3) return blockSplitSingle(cpu, data.length);
  const isSmall = inputSize < 50000;
  const spacing = 0 + Math.trunc(data.length / samples);
  const length = Math.min(Math.max(0 + Math.trunc(spacing / 4), tuning.sampleLength), 128);
  const zeros2: Lasting<u32[]> = filledFew<u32>(1024, 0);
  items.entries.length = 0;
  items.ends.length = 0;
  for (let i = 0; i < samples; i++) {
    itemsPushSymbols(cpu, items, subarray(data, ((i * 7919) % samples) * spacing, ((i * 7919) % samples) * spacing + length), zeros2);
  }
  const description =
    0 + Math.trunc((((Math.imul(tuning.sampleDescription, length >>> 0) >>> 0) + (0 + Math.trunc(spacing / 2))) >>> 0) / spacing);
  const usual = isSmall ? 7 : BLOCK_SPLITTER_LANES - 1;
  clustersBegin(cpu, clusters, items, size, new Limit(usual, 4, MAX_TYPES), description);
  const histograms = blockSplitterMerged(cpu, items, clusters, size);
  let holds: boolean = clusters.count < MAX_TYPES;
  if (holds) {
    const count = Math.trunc(histograms.length / size);
    let found: boolean = false;
    for (let i = 0; i < count; i++) {
      const from = i * size;
      const to = from + size;
      let sum: u32 = 0;
      for (let i2 = from; i2 < to; i2++) {
        sum = sum + bitOf(histograms.room[i2] !== 0);
      }
      if (sum >= 2 && sum <= 4) {
        found = true;
        break;
      }
    }
    holds = found;
  }
  if (holds) {
    memoryTryReserve_U32(cpu, histograms, size);
    histograms.resize((clusters.count + 1) * size, 1);
  } else if (clusters.count === 1) {
    return blockSplitSingle(cpu, data.length);
  }
  const path = newPathFinder(cpu, data, size, tuning.switchCost);
  let blocks: Pinned<Vec<Block>> = pinned(new Vec<Block>());
  for (let i = 0; i < 2; i++) {
    blocks = pathFinderAssign(cpu, path, histograms.all(), 4);
    histograms.room.fill(0, 0, histograms.length);
    let data2: Lasting<u16[]> = data;
    const all: Lasting<Block[]> = blocks.all();
    for (const item of all) {
      let symbols: Lasting<u16[]>;
      const at = item.length;
      const lhs: Lasting<u16[]> = subarray(data2, 0, at);
      const lhs2: Lasting<u16[]> = subarray(data2, at);
      symbols = lhs;
      data2 = lhs2;
      const symbols2: Lasting<u16[]> = symbols;
      countSymbols(cpu, symbols2, subarray(histograms.room, item.kind * size, histograms.length));
    }
    const description2 = isSmall ? 70 : 30;
    const count = Math.trunc(histograms.length / size);
    let sum: i32 = 0;
    for (let i2 = 0; i2 < count; i2++) {
      const from = i2 * size;
      const to = from + size;
      const counts: Lasting<u32[]> = subarray(histograms.room, from, to);
      sum = sum + costOf(cpu, counts, description2);
    }
    if (
      ((sum + (Math.imul(Math.imul(blocks.length, 12) | 0, CLUSTER_BIT) | 0)) | 0) >
      costOf(cpu, subarray(path.counts, 0, size), description2)
    )
      return blockSplitSingle(cpu, data.length);
  }
  items.entries.length = 0;
  items.ends.length = 0;
  let data2: Lasting<u16[]> = data;
  const all: Lasting<Block[]> = blocks.all();
  for (const item of all) {
    let symbols: Lasting<u16[]>;
    const at = item.length;
    const lhs: Lasting<u16[]> = subarray(data2, 0, at);
    const lhs2: Lasting<u16[]> = subarray(data2, at);
    symbols = lhs;
    data2 = lhs2;
    const symbols2: Lasting<u16[]> = symbols;
    itemsPushSymbols(cpu, items, symbols2, zeros2);
  }
  const usual2 = Math.min(Math.max(0 + Math.trunc(inputSize / 0x800), 8), MAX_TYPES) - 1;
  const prices = new Prices(tuning.description, 0 + Math.trunc(tuning.description / 2), 12 * CLUSTER_BIT, 60 * CLUSTER_BIT);
  clustersFind(cpu, clusters, items, size, new Limit(usual2, 2, MAX_TYPES), prices);
  if ((clusters.count as usize) === 1) return blockSplitSingle(cpu, data.length);
  const blocks2 = pathFinderAssign(cpu, path, blockSplitterMerged(cpu, items, clusters, size).all(), 2);
  return new BlockSplit(renumberKinds(cpu, blocks2.all()), blocks2);
}

export function blockSplitterMerged(cpu: D, items: Pinned<Items>, clusters: Pinned<Clusters>, size: usize): Pinned<Vec<u32>> {
  const histograms = tryZeroed_U32(cpu, clusters.count * size);
  const all: Lasting<u32[]> = clusters.ofItem.all();
  for (let item = 0; item < all.length; item++) {
    const cluster = all[item];
    itemsAddTo(cpu, items, item, subarray(histograms.room, cluster * size, histograms.length));
  }
  return histograms;
}

export function newPathFinder(cpu: D, data: Lasting<u16[]>, alphabetSize: usize, switchCost: u16): Pinned<PathFinder> {
  const counts: Lasting<u32[]> = filledFew<u32>(704, 0);
  countSymbols(cpu, data, counts);
  const scale = (clz64(u64(0 + Math.trunc((data.length * 4) / 3))) - 32) >>> 0;
  const x: Lasting<u32[]> = counts;
  const all: Lasting<u32[]> = counts;
  const all2: Lasting<u32[]> = filledFew<u32>(704, 0);
  for (let i = 0; i < 704; i++) {
    all2[i] = ((all[i] << scale) >>> (26 - POINT)) + 1;
  }
  return pinned(
    new PathFinder(
      data,
      alphabetSize,
      x,
      all2,
      int(u64(int(wrapU64(u64(data.length) << u64(scale)))) >> 26n),
      switchCost,
      new Vec<u16>(),
      new Vec<u16>(),
    ),
  );
}

export function pathFinderSetCosts(cpu: D, pathFinder: Pinned<PathFinder>, histograms: Lasting<u32[]>, groups: usize): void {
  const column: Lasting<i32[]> = filledFew<i32>(704, 0);
  const size = pathFinder.alphabetSize;
  const count = Math.trunc(histograms.length / size);
  for (let i = 0; i < count; i++) {
    const from = i * size;
    const to = from + size;
    const histogram: Lasting<u32[]> = subarray(histograms, from, to);
    let sum: u32 = 0;
    for (const item of histogram) {
      sum = sum + item;
    }
    const total = (sum + pathFinder.priorTotal) >>> 0;
    const point = Math.min(POINT, (Math.clz32(total) - 1) >>> 0);
    const log2Total = (fixedPointLog2(cpu, Math.fround((total << point) >>> 0)) + 0x20000) | 0;
    let sum2: u32 = 0;
    for (const item of histogram) {
      sum2 = sum2 + bitOf(item !== 0);
    }
    const absent = sum2 >= 2 && sum2 <= 4 ? 63 * BLOCK_SPLITTER_BIT : 0;
    const shifts = POINT - point;
    const length2 = histogram.length;
    const count3 = Math.trunc(length2 / 8);
    const units: Lasting<u32[]> = pathFinder.prior;
    const count4 = Math.trunc(704 / 8);
    const count5 = Math.min(count3, count4);
    const count6 = Math.trunc(704 / 8);
    const count7 = Math.min(count5, count6);
    for (let i2 = 0; i2 < count7; i2++) {
      const counts: Lasting<u32[]> = subarray(histogram, i2 * 8, i2 * 8 + 8);
      const priors: Lasting<u32[]> = subarray(units, i2 * 8, i2 * 8 + 8);
      const costs: Lasting<i32[]> = subarray(column, i2 * 8, i2 * 8 + 8);
      blockCosts(cpu, counts, priors, [point, shifts], log2Total, absent, costs);
    }
    const to2 = Math.trunc(pathFinder.costs.length / 16);
    const count8 = Math.trunc(to2 / groups);
    const count9 = Math.min(count8, 704);
    for (let i2 = 0; i2 < count9; i2++) {
      const from2 = i2 * groups;
      const to3 = from2 + groups;
      const costs: Lasting<u16[]> = subarray(pathFinder.costs.room, from2 * 16, to3 * 16);
      const cost = column[i2];
      costs[(0 + Math.trunc(i / BLOCK_SPLITTER_LANES)) * 16 + (i % BLOCK_SPLITTER_LANES)] = cost & 0xffff;
    }
  }
}

/** Chooses a histogram for each `stride` symbols. */
export function pathFinderAssign(cpu: D, pathFinder: Pinned<PathFinder>, histograms: Lasting<u32[]>, stride: usize): Pinned<Vec<Block>> {
  "use noinline";
  const groups = divCeil(histograms.length, BLOCK_SPLITTER_LANES * pathFinder.alphabetSize);
  const end = 0 + Math.trunc(pathFinder.data.length / stride);
  const rest = pathFinder.data.length % stride;
  let end2: usize = end as usize;
  let rest2: usize = rest as usize;
  pathFinder.costs.length = 0;
  memoryTryReserve_U16s16(cpu, pathFinder.costs, pathFinder.alphabetSize * groups);
  pathFinder.costs.resize(pathFinder.alphabetSize * groups * 16, 64 * BLOCK_SPLITTER_BIT);
  if (Math.trunc(pathFinder.bits.length / 2) < end2 * groups) pathFinder.bits.become(tryZeroed_U16s2(cpu, end2 * groups));
  pathFinderSetCosts(cpu, pathFinder, histograms, groups);
  findSwitches(cpu, pathFinder.data, stride, pathFinder.costs.all(), groups, pathFinder.switchCost, pathFinder.bits.all());
  const blocks = pinned(new Vec<Block>());
  while (end2 !== 0) {
    const to = Math.trunc(pathFinder.bits.length / 2);
    const at = (end2 - 1) * groups;
    const before: Lasting<u16[]> = subarray(pathFinder.bits.room, 0, at * 2);
    const last: Lasting<u16[]> = subarray(pathFinder.bits.room, at * 2, to * 2);
    const to2 = Math.trunc(last.length / 2);
    const group =
      positionFrom(0, to2, i => {
        const x = [last[i * 2], last[i * 2 + 1]];
        return x[1] !== 0;
      }) ?? 0;
    const lane = ctz32(last[group * 2 + 1] | 65536);
    const to3 = Math.trunc(before.length / 2);
    const count = Math.trunc(to3 / groups);
    const x: usize | null = lastPositionFrom(0, count, i => {
      const from = i * groups;
      const to4 = from + groups;
      const bits: Lasting<u16[]> = subarray(before, from * 2, to4 * 2);
      return ((bits[group * 2] >> lane) & 1) !== 0;
    });
    const start = x !== null ? x + 1 : 0;
    memoryTryReserve_Block(cpu, blocks, 1);
    const x3 = ((Math.imul(group | 0, BLOCK_SPLITTER_LANES | 0) & 255) + lane) & 255;
    const x2 = (end2 - start) * stride;
    const old = rest2;
    rest2 = 0;
    blocks.push(new Block(x3, (x2 + old) >>> 0));
    end2 = start;
  }
  reversePart(blocks.room, 0, blocks.length);
  return blocks;
}

/** In the order they appear. Returns how many there are. */
export function renumberKinds(cpu: D, blocks: Lasting<Block[]>): usize {
  const newKinds: Lasting<(u8 | null)[]> = filled<u8 | null>(256, null);
  let count: u8 = 0;
  for (let i = 0; i < blocks.length; i++) {
    const at = blocks[i].kind;
    if (newKinds[at] === null) {
      count = (count + 1) & 255;
      newKinds[at] = (count - 1) & 255;
    }
    blocks[i] = blocks[i].withKind(newKinds[at]!);
  }
  return count;
}
