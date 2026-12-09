// Made by tools/from-rust/bun.sh.
import { bitOf, subarray } from "dough";
import type { D } from "../highway/lanes.ts";
import { Pulled, Vec, filledFew, pinned } from "../rust/vec.ts";
import { nextMultipleOf } from "../rust/integers.ts";
import { orderOfOptions } from "../rust/formatting.ts";
import {
  CLUSTER_BIT,
  COMMAND_SYMBOLS,
  DISTANCE_CONTEXTS,
  DISTANCE_SHORT_CODES,
  FIRST_COMMAND_WITH_DISTANCE,
  LITERALS_SLACK,
  LITERAL_CONTEXTS,
  LITERAL_SYMBOLS,
  MAX_CLUSTERS,
  MAX_POSTFIX_BITS,
} from "./constants.ts";
import { Block, Clusters, CommandCommand, ContextMode, DistanceParams, DistancePrefix } from "./records.ts";
import { Items, Limit, Literals, MetaBlock, MetaBlockSource, Params } from "./records-2.ts";
import { Prices } from "./records-3.ts";
import { TUNING_COMMANDS, TUNING_LITERALS } from "./tables.ts";
import { MEANINGS, TUNING_DISTANCES } from "./tables-2.ts";
import { equalsDistanceParams } from "./members.ts";
import { memoryEmpty_U16, memoryEmpty_U32 } from "./encoders-bun-brotli-memory.ts";
import { memoryFilled_U32s256, memoryFilled_U32s544, memoryFilled_U32s704, zeroedArray_U3216384 } from "./brotli-memory.ts";
import { countSymbols } from "./brotli-encoder-histogram.ts";
import { gatherWithContexts, literalsGather } from "./encoders-bun-brotli-encoder.ts";
import { distancePrefixCode, newDistancePrefix } from "./brotli-encoder-command.ts";
import { blockSplitterSplit } from "./brotli-encoder-block-splitter.ts";
import { smoothCounts } from "./brotli-encoder-huffman.ts";
import {
  clustersDefault,
  clustersFind,
  costOf,
  itemsAddTo,
  itemsDefault,
  itemsPushCounts,
  itemsPushLiterals_FilterMapMapIterBlockFnFn,
} from "./brotli-encoder-cluster.ts";
import { newDistanceParams } from "./brotli-format.ts";
import { tryZeroed_U32 } from "./encoders-bun-core-vec.ts";

export function literalsAllMut(cpu: D, literals: Pinned<Literals>): Lasting<u16[]> {
  const count = literals.padded.length - LITERALS_SLACK;
  return subarray(literals.padded.room, 0, count);
}

/** Searches for the best split, and clusters the contexts. Encodes the distances of `commands` anew. */
export function metaBlockBuild(
  cpu: D,
  source: Pinned<MetaBlockSource>,
  commands: Lasting<CommandCommand[]>,
  params: Pinned<Params>,
  contextMode: ContextMode,
): Pinned<MetaBlock> {
  const distanceParams = chooseDistanceParams(cpu, commands, params);
  if (!equalsDistanceParams(cpu, distanceParams, params.distance)) {
    for (let i = 0; i < commands.length; i++) {
      if (!((commands[i].copyLength & 0x1ffffff) !== 0 && commands[i].symbol >= FIRST_COMMAND_WITH_DISTANCE)) continue;
      const code = distancePrefixCode(cpu, new DistancePrefix(commands[i].distancePrefix, commands[i].distanceExtra), params.distance);
      const distance = newDistancePrefix(cpu, code, distanceParams);
      commands[i] = commands[i].withDistancePrefix(distance.packed);
      commands[i] = commands[i].withDistanceExtra(distance.extra);
    }
  }
  const room = itemsDefault(cpu);
  const room2 = clustersDefault(cpu);
  const vec = memoryEmpty_U16(cpu, commands.length);
  for (const item of commands) {
    vec.push(item.symbol & 0xffff);
  }
  const commandSplit = blockSplitterSplit(cpu, vec.all(), COMMAND_SYMBOLS, source.length, TUNING_COMMANDS, room, room2);
  const commandHistograms = memoryFilled_U32s704(cpu, 0, commandSplit.typeCount);
  let symbols: Lasting<u16[]> = vec.all();
  const all: Lasting<Block[]> = commandSplit.blocks.all();
  for (const item of all) {
    const length = Math.min(symbols.length, item.length);
    const old: Lasting<u16[]> = symbols;
    symbols = [];
    const covered: Lasting<u16[]> = subarray(old, 0, length);
    const rest: Lasting<u16[]> = subarray(old, length);
    symbols = rest;
    const kind = item.kind;
    countSymbols(cpu, covered, subarray(commandHistograms.room, kind * 704, kind * 704 + 704));
  }
  const withDistance = (): Pulled<CommandCommand> => {
    const all2: Pinned<Vec<CommandCommand>> = pinned(new Vec<CommandCommand>());
    all2.reserve(commands.length);
    for (const item of commands) {
      if (!((item.copyLength & 0x1ffffff) !== 0 && item.symbol >= FIRST_COMMAND_WITH_DISTANCE)) continue;
      all2.push(item);
    }
    return new Pulled<CommandCommand>(all2.all());
  };
  const size = nextMultipleOf(distanceParams.alphabet.size, 8);
  vec.length = 0;
  const cursor = withDistance();
  while (cursor.has()) {
    const item = cursor.take();
    vec.push(new DistancePrefix(item.distancePrefix, item.distanceExtra).packed & 0x3ff & 0xffff);
  }
  const distanceSplit = blockSplitterSplit(cpu, vec.all(), size, source.length, TUNING_DISTANCES, room, room2);
  const counts = tryZeroed_U32(cpu, distanceSplit.typeCount * DISTANCE_CONTEXTS * size);
  const cursor2 = withDistance();
  const all2: Pinned<Vec<usize>> = pinned(new Vec<usize>());
  all2.reserve(commands.length);
  while (cursor2.has()) {
    const item = cursor2.take();
    all2.push(MEANINGS()[item.symbol % 0x400].distanceContext % DISTANCE_CONTEXTS);
  }
  const distanceContexts = new Pulled<usize>(all2.all());
  let symbols2: Lasting<u16[]> = vec.all();
  const all3: Lasting<Block[]> = distanceSplit.blocks.all();
  for (const item of all3) {
    const length = Math.min(symbols2.length, item.length);
    const old: Lasting<u16[]> = symbols2;
    symbols2 = [];
    const covered: Lasting<u16[]> = subarray(old, 0, length);
    const rest: Lasting<u16[]> = subarray(old, length);
    symbols2 = rest;
    const kind = item.kind;
    for (const item2 of covered) {
      if (!distanceContexts.has()) break;
      const item3 = distanceContexts.take();
      const at = (kind * DISTANCE_CONTEXTS + item3) * size + item2;
      counts.room[at] = (counts.room[at] + 1) >>> 0;
    }
  }
  room.entries.length = 0;
  room.ends.length = 0;
  const count = Math.trunc(counts.length / size);
  for (let i = 0; i < count; i++) {
    const from = i * size;
    const to = from + size;
    const counts2: Lasting<u32[]> = subarray(counts.room, from, to);
    itemsPushCounts(cpu, room, counts2);
  }
  const prices = new Prices(100, 50, 3 * CLUSTER_BIT, 20 * CLUSTER_BIT);
  const x: [Pinned<Vec<u32>>, Pinned<Vec<u32>>] = metaBlockClustered_544(cpu, size, source.length, prices, room, room2);
  const distanceHistograms = x[0];
  const distanceContextMap = x[1];
  let literals: Pinned<Literals> = literalsGather(cpu, source, commands);
  const literalSplit = blockSplitterSplit(
    cpu,
    subarray(literals.padded.room, 0, literals.padded.length - LITERALS_SLACK),
    LITERAL_SYMBOLS,
    source.length,
    TUNING_LITERALS,
    room,
    room2,
  );
  const useContexts = !params.disableLiteralContextModeling;
  const contexts = useContexts ? LITERAL_CONTEXTS : 1;
  if (useContexts) literals = gatherWithContexts(cpu, source, commands, contextMode);
  const zeros2: Lasting<u32[]> = zeroedArray_U3216384(cpu);
  room.entries.length = 0;
  room.ends.length = 0;
  const end = literalSplit.typeCount;
  for (let kind = 0; kind < end; kind++) {
    const to = literals.padded.length - LITERALS_SLACK;
    let data: Lasting<u16[]> = subarray(literals.padded.room, 0, to);
    const all4: Lasting<Block[]> = literalSplit.blocks.all();
    const all5: Pinned<Vec<Lasting<u16[]>>> = pinned(new Vec<Lasting<u16[]>>());
    for (const item of all4) {
      let symbols3: Lasting<u16[]>;
      const at = item.length;
      const lhs: Lasting<u16[]> = subarray(data, 0, at);
      const lhs2: Lasting<u16[]> = subarray(data, at);
      symbols3 = lhs;
      data = lhs2;
      if (item.kind !== kind) continue;
      all5.push(symbols3);
    }
    itemsPushLiterals_FilterMapMapIterBlockFnFn(cpu, room, new Pulled<Lasting<u16[]>>(all5.all()), contexts, zeros2);
  }
  const prices2 = new Prices(100, 70, 5 * CLUSTER_BIT, 30 * CLUSTER_BIT);
  const x2: [Pinned<Vec<u32>>, Pinned<Vec<u32>>] = metaBlockClustered_256(cpu, LITERAL_SYMBOLS, source.length, prices2, room, room2);
  const literalHistograms = x2[0];
  let literalContextMap: Pinned<Vec<u32>> = x2[1];
  const all4: Lasting<u16[]> = literalsAllMut(cpu, literals);
  let symbols3: Lasting<u16[]> = all4;
  const all5: Lasting<Block[]> = literalSplit.blocks.all();
  for (const item of all5) {
    const length = Math.min(symbols3.length, item.length);
    const old: Lasting<u16[]> = symbols3;
    symbols3 = [];
    const covered: Lasting<u16[]> = subarray(old, 0, length);
    const rest: Lasting<u16[]> = subarray(old, length);
    symbols3 = rest;
    const kind = item.kind;
    const map: Lasting<u32[]> = subarray(literalContextMap.room, kind * contexts, kind * contexts + contexts);
    for (let i = 0; i < covered.length; i++) {
      const x3 = covered[i];
      const literal = (x3 >>> 0) & 255;
      const context = (x3 >>> 8) & 255;
      covered[i] = literal | ((map[context] & 255) << 8);
    }
  }
  if (!useContexts) {
    const size2 = literalContextMap.length * LITERAL_CONTEXTS;
    const vec2 = memoryEmpty_U32(cpu, size2);
    for (let i = 0; i < size2; i++) {
      vec2.push(literalContextMap.room[0 + Math.trunc(i / LITERAL_CONTEXTS)]);
    }
    literalContextMap = vec2;
  }
  return pinned(
    new MetaBlock(
      literals.moved(),
      literalSplit,
      commandSplit,
      distanceSplit,
      literalContextMap.moved(),
      distanceContextMap.moved(),
      literalHistograms.moved(),
      commandHistograms.moved(),
      distanceHistograms.moved(),
      distanceParams,
    ),
  );
}

export function metaBlockSmoothHistograms(cpu: D, metaBlock: Pinned<MetaBlock>): void {
  const to = Math.trunc(metaBlock.literalHistograms.length / 256);
  for (let i = 0; i < to; i++) {
    const histogram: Lasting<u32[]> = subarray(metaBlock.literalHistograms.room, i * 256, i * 256 + 256);
    smoothCounts(cpu, histogram);
  }
  const to2 = Math.trunc(metaBlock.commandHistograms.length / 704);
  for (let i = 0; i < to2; i++) {
    const histogram: Lasting<u32[]> = subarray(metaBlock.commandHistograms.room, i * 704, i * 704 + 704);
    smoothCounts(cpu, histogram);
  }
  const to3 = Math.trunc(metaBlock.distanceHistograms.length / 544);
  for (let i = 0; i < to3; i++) {
    const histogram: Lasting<u32[]> = subarray(metaBlock.distanceHistograms.room, i * 544, i * 544 + 544);
    smoothCounts(cpu, subarray(histogram, 0, metaBlock.distanceParams.alphabet.size));
  }
}

/** The histograms of the clusters, and the cluster for each item. */
export function metaBlockClustered_256(
  cpu: D,
  alphabetSize: usize,
  inputSize: usize,
  prices: Prices,
  items: Pinned<Items>,
  clusters: Pinned<Clusters>,
): [Pinned<Vec<u32>>, Pinned<Vec<u32>>] {
  const usual = Math.min(Math.max(0 + Math.trunc(inputSize / 0x400), 8), 128) - 1;
  clustersFind(cpu, clusters, items, alphabetSize, new Limit(usual, 3, MAX_CLUSTERS), prices);
  const merged = memoryFilled_U32s256(cpu, 0, clusters.count);
  const all: Lasting<u32[]> = clusters.ofItem.all();
  for (let item = 0; item < all.length; item++) {
    const cluster = all[item];
    itemsAddTo(cpu, items, item, subarray(merged.room, cluster * 256, cluster * 256 + 256));
  }
  const old = pinned(clusters.ofItem.moved());
  clusters.ofItem.become(new Vec<u32>());
  return [merged, old];
}

/** The histograms of the clusters, and the cluster for each item. */
export function metaBlockClustered_544(
  cpu: D,
  alphabetSize: usize,
  inputSize: usize,
  prices: Prices,
  items: Pinned<Items>,
  clusters: Pinned<Clusters>,
): [Pinned<Vec<u32>>, Pinned<Vec<u32>>] {
  const usual = Math.min(Math.max(0 + Math.trunc(inputSize / 0x400), 8), 128) - 1;
  clustersFind(cpu, clusters, items, alphabetSize, new Limit(usual, 3, MAX_CLUSTERS), prices);
  const merged = memoryFilled_U32s544(cpu, 0, clusters.count);
  const all: Lasting<u32[]> = clusters.ofItem.all();
  for (let item = 0; item < all.length; item++) {
    const cluster = all[item];
    itemsAddTo(cpu, items, item, subarray(merged.room, cluster * 544, cluster * 544 + 544));
  }
  const old = pinned(clusters.ofItem.moved());
  clusters.ofItem.become(new Vec<u32>());
  return [merged, old];
}

export function chooseDistanceParams(cpu: D, commands: Lasting<CommandCommand[]>, params: Pinned<Params>): DistanceParams {
  "use noinline";
  const original = params.distance;
  const step = (0 + Math.trunc(commands.length / Math.min(Math.max(0 + Math.trunc(commands.length / 4), 0x100), 0x800))) | 1;
  const codes = memoryEmpty_U32(cpu, 0 + Math.trunc(commands.length / step) + 1);
  for (let i = 0; i < commands.length; i += step) {
    const item = commands[i];
    if (!((item.copyLength & 0x1ffffff) !== 0 && item.symbol >= FIRST_COMMAND_WITH_DISTANCE)) continue;
    codes.push(distancePrefixCode(cpu, new DistancePrefix(item.distancePrefix, item.distanceExtra), original) >>> 0);
  }
  const lowBits2: Lasting<u32[]> = filledFew<u32>(8, 0);
  const all: Lasting<u32[]> = codes.all();
  for (const code of all) {
    const at = code % 8;
    lowBits2[at] = (lowBits2[at] + bitOf(code >= DISTANCE_SHORT_CODES)) >>> 0;
  }
  const x = 3 * CLUSTER_BIT;
  let sum: u32 = 0;
  for (const item of lowBits2) {
    sum = sum + item;
  }
  const flat = Math.imul(x, sum | 0) | 0;
  if (((flat - costOf(cpu, lowBits2, 0)) | 0) < ((20 * CLUSTER_BIT + (0 + Math.trunc(flat / 333))) | 0)) return original;
  let best: usize | null = null;
  let top: usize | null = null;
  for (const item of commands) {
    if (!((item.copyLength & 0x1ffffff) !== 0 && item.symbol >= FIRST_COMMAND_WITH_DISTANCE)) continue;
    const item2 = distancePrefixCode(cpu, new DistancePrefix(item.distancePrefix, item.distanceExtra), original);
    if (top === null || (item2 < top ? -1 : bitOf(item2 > top)) >= 0) {
      best = item2;
      top = item2;
    }
  }
  const found: usize | null = best;
  const costWith = (candidate: DistanceParams): i32 => {
    const counts: Lasting<u32[]> = filledFew<u32>(544, 0);
    let extraBits2: u32 = 0 as u32;
    const all2: Lasting<u32[]> = codes.all();
    for (const code of all2) {
      const prefix = newDistancePrefix(cpu, code, candidate);
      const at = prefix.packed & 0x3ff;
      counts[at] = (counts[at] + 1) >>> 0;
      extraBits2 = (extraBits2 + (prefix.packed >> 10)) >>> 0;
    }
    const size = nextMultipleOf(candidate.alphabet.size, 8);
    return (costOf(cpu, subarray(counts, 0, size), 0 + Math.trunc(100 / step)) + (Math.imul(extraBits2 | 0, CLUSTER_BIT) | 0)) | 0;
  };
  let best2: [DistanceParams, i32] = [original, 0x7fffffff];
  let directMsb: u32 = 0 as u32;
  const end = MAX_POSTFIX_BITS + 1;
  for (let postfixBits = 0; postfixBits < end; postfixBits++) {
    while (directMsb < 16) {
      const directCodes = (directMsb << postfixBits) >>> 0;
      const candidate = newDistanceParams(postfixBits, directCodes, params.largeWindow);
      if (orderOfOptions(found, candidate.maxDistance, (x, y) => (x < y ? -1 : bitOf(x > y))) > 0) break;
      const cost = costWith(candidate);
      if (cost > best2[1]) break;
      best2 = [candidate, cost];
      directMsb = (directMsb + 1) >>> 0;
    }
    directMsb = 0 + Math.trunc(Math.max(directMsb - 1, 0) / 2);
  }
  return costWith(original) < best2[1] ? original : best2[0];
}
