// Made by tools/from-rust/bun.sh.
import { bitOf, copyOver, store16, subarray, swap, u64 } from "dough";
import { both, either } from "../../rust/lists.ts";
import { NOTHING, kept } from "../../rust/bytes.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { zeros } from "../../rust/buf.ts";
import { Vec, filledFew, pinned, rotate } from "../../rust/vec.ts";
import { divCeil, unboundedShlU64 } from "../../rust/integers.ts";
import { bitsInCode } from "../../highway/stages/entropy.ts";
import { CODE_LEN_MAX, FIRST_LEAF, HUFFMAN_TABLE_LOG_MAX, JUMP_TABLE_LEN, LOG_BUCKETS_FROM, NONE } from "./constants.ts";
import { EntropyHuffmanTable, Histogram16, Histogram256 } from "./records.ts";
import { Leaf, Pending, Shape } from "./records-2.ts";
import { ThrownZstdDecoderErrorError, Tree, ZstdDecoderErrorError } from "./records-3.ts";
import { DISTINCT_BELOW } from "./tables-2.ts";
import {
  fnsN1At_Leaf257,
  fnsN1At_U1616,
  fnsN1At_U16256,
  fnsN1At_U32256,
  fnsN1At_U8256,
  fnsN1At_Usize16,
  inRange_16,
  inRange_256,
  inRange_257,
  inRange_512,
} from "./zstd-decoder-array.ts";
import { u8Minus } from "./zstd-decoder-bounded.ts";
import { newHistogram_16 } from "./zstd-encoder-entropy-histogram.ts";
import { FSE_TABLES_EMPTY_6416, fseTablesCompress_6416, tableLogFor } from "./zstd-encoder-entropy-fse.ts";
import { assignCodes } from "./zstd-model-bun-highway-zstd-stages.ts";
import { buildAndDescribe_641616 } from "./zstd-model-bun-zstd-encoder-entropy.ts";

export function leafDefault(cpu: D): Leaf {
  return new Leaf(0, 0, 0);
}

export function newCode(value: u16, bits: u8): u64 {
  return unboundedShlU64(u64(value), (64 - bits) >>> 0) | u64(bits);
}

/** The order that this leaves equal counts in decides which of them get the shorter codes. */
export function huffmanQuicksort(cpu: D, nodes: Lasting<Leaf[]>): void {
  if (nodes.length <= 8) {
    const end = nodes.length;
    for (let end2 = 1; end2 < end; end2++) {
      const to = end2 + 1;
      if (to <= nodes.length && to >= 1) {
        const next = nodes[to - 1];
        const sorted: Lasting<Leaf[]> = subarray(nodes, 0, to - 1);
        let count = 0;
        for (let i = sorted.length - 1; i >= 0; i--) {
          const item = sorted[i];
          if (!(item.count < next.count)) break;
          count++;
        }
        const start = end2 - count;
        const to2 = end2 + 1;
        const all: Lasting<Leaf[]> = start <= to2 && to2 <= nodes.length ? subarray(nodes, start, to2) : [];
        rotate(all, 0, all.length, all.length - 1);
      }
    }
    return;
  }
  while (nodes.length >= 1) {
    const pivot = nodes[nodes.length - 1];
    if (!(nodes.length > 1)) break;
    const last = nodes.length - 1;
    let larger: usize = 0;
    for (let index = 0; index < last; index++) {
      if (index < nodes.length && nodes[index].count > pivot.count) {
        swap(nodes, larger, index);
        larger++;
      }
    }
    swap(nodes, larger, last);
    const at = larger;
    const before: Lasting<Leaf[]> = subarray(nodes, 0, at);
    const rest: Lasting<Leaf[]> = subarray(nodes, at);
    const after: Lasting<Leaf[]> = 1 <= rest.length ? subarray(rest, 1) : [];
    let x: Lasting<Leaf[]>;
    if (before.length < after.length) {
      huffmanQuicksort(cpu, before);
      x = after;
    } else {
      huffmanQuicksort(cpu, after);
      x = before;
    }
    nodes = x;
  }
}

/** At least two of `counts` are not 0. */
export function newTree(cpu: D, counts: Lasting<u32[]>): Pinned<Tree> {
  const tree = pinned(new Tree(filledFew<Leaf>(257, leafDefault(cpu)), 0));
  treeSort(cpu, tree, counts);
  treeMeasure(cpu, tree);
  return tree;
}

export function treeSort(cpu: D, tree: Pinned<Tree>, counts: Lasting<u32[]>): void {
  const bucket = (count: u32): usize => {
    if (count < DISTINCT_BELOW) return count;
    return ((Math.clz32(count) ^ 31) + LOG_BUCKETS_FROM) >>> 0;
  };
  const present: Bytes = zeros(256);
  let largest: u32 = 0 as u32;
  for (let symbol = 0; symbol < counts.length; symbol++) {
    const count = counts[symbol];
    const index = tree.lastLeaf % 0x100;
    const at = inRange_256(cpu, index);
    present[at] = symbol & 255;
    tree.lastLeaf += bitOf(count !== 0);
    largest = Math.max(largest, count);
  }
  const count = Math.min(256, tree.lastLeaf);
  const starts: Lasting<u16[]> = filledFew<u16>(256, 0);
  for (let i = 0; i < count; i++) {
    const f = (given: u8): Leaf | null => {
      if (!(given < counts.length)) return null;
      const count2 = counts[given];
      return new Leaf(count2, given, 0);
    };
    const item: Leaf | null = f(present[i]);
    if (item === null) continue;
    const index2 = bucket(item.count);
    const at6 = inRange_256(cpu, index2);
    starts[at6] = (starts[at6] + 1) & 0xffff;
  }
  const to = bucket(largest) + 1;
  const used: Lasting<u16[]> = to <= 256 ? subarray(starts, 0, to) : [];
  let start: u16 = FIRST_LEAF;
  for (let i = used.length - 1; i >= 0; i--) {
    const old = used[i];
    used[i] = start;
    start = (start + old) & 0xffff;
  }
  const ends: Lasting<u16[]> = filledFew<u16>(256, 0);
  copyOver(ends, 0, used);
  for (let i = 0; i < count; i++) {
    const f = (given: u8): Leaf | null => {
      if (!(given < counts.length)) return null;
      const count2 = counts[given];
      return new Leaf(count2, given, 0);
    };
    const item: Leaf | null = f(present[i]);
    if (item === null) continue;
    const index = bucket(item.count);
    const at = inRange_256(cpu, index);
    const index2 = ends[at];
    const at6 = inRange_257(cpu, index2);
    tree.leaves[at6] = item as Leaf;
    ends[at] = (ends[at] + 1) & 0xffff;
  }
  const from = DISTINCT_BELOW - 1;
  const end = bucket(largest) + 1;
  for (let bucket2 = from; bucket2 < end; bucket2++) {
    const from2 = fnsN1At_U16256(cpu, starts, bucket2);
    const to2 = fnsN1At_U16256(cpu, ends, bucket2);
    huffmanQuicksort(cpu, from2 <= to2 && to2 <= 257 ? subarray(tree.leaves, from2, to2) : []);
  }
}

export function treeMeasure(cpu: D, tree: Pinned<Tree>): void {
  const root = Math.max(tree.lastLeaf - 2, 0);
  const counts: Lasting<u32[]> = filledFew<u32>(256, 0x40000000);
  const parentOfLeaf: Bytes = zeros(512);
  const parentOfNode: Bytes = zeros(256);
  const at = inRange_257(cpu, 0);
  tree.leaves[at] = tree.leaves[at].withCount(0x80000000);
  let leaf: usize = tree.lastLeaf;
  let node: usize = 0 as usize;
  const end = root + 1;
  for (let parent = 0; parent < end; parent++) {
    let sum: u32 = 0 as u32;
    for (let i = 0; i < 2; i++) {
      const ofLeaf = fnsN1At_Leaf257(cpu, tree.leaves, leaf).count;
      const ofNode = fnsN1At_U32256(cpu, counts, node);
      const at7 = inRange_512(cpu, leaf);
      parentOfLeaf[at7] = parent & 255;
      const at9 = inRange_256(cpu, node);
      parentOfNode[at9] = parent & 255;
      const takesLeaf = ofLeaf < ofNode;
      sum = (sum + Math.min(ofLeaf, ofNode)) >>> 0;
      leaf -= bitOf(takesLeaf);
      node += bitOf(!takesLeaf);
    }
    const at7 = inRange_256(cpu, parent);
    counts[at7] = sum;
  }
  const depths: Bytes = zeros(256);
  for (let node2 = root - 1; node2 >= 0; node2--) {
    const at7 = inRange_256(cpu, node2);
    depths[at7] = (fnsN1At_U8256(cpu, depths, fnsN1At_U8256(cpu, parentOfNode, node2)) + 1) & 255;
  }
  const count = Math.min(257, 512);
  const count2 = Math.min(count - FIRST_LEAF, tree.lastLeaf);
  for (let i = 0; i < count2; i++) {
    const parent = parentOfLeaf[FIRST_LEAF + i];
    tree.leaves[FIRST_LEAF + i] = tree.leaves[FIRST_LEAF + i].withBits((fnsN1At_U8256(cpu, depths, parent) + 1) & 255);
  }
}

/** Returns the length of the longest code. */
export function limitCodeLen(cpu: D, nodes: Lasting<Leaf[]>, lastLeaf: usize, limit: u32): u32 {
  const bits = (nodes2: Lasting<Leaf[]>, node: usize): u32 => fnsN1At_Leaf257(cpu, nodes2, node).bits;
  const longest = bits(nodes, lastLeaf);
  if (longest <= limit) return longest;
  let debt: i32 = 0;
  let node: usize = lastLeaf;
  while (bits(nodes, node) > limit) {
    const more = ((1 << ((longest - limit) >>> 0)) - (1 << ((longest - bits(nodes, node)) >>> 0))) | 0;
    debt = (debt + more) | 0;
    const at = inRange_257(cpu, node);
    nodes[at] = nodes[at].withBits(limit & 255);
    node--;
  }
  while (bits(nodes, node) === limit) {
    node--;
  }
  debt = debt >> ((longest - limit) >>> 0);
  const rarest: Lasting<usize[]> = filledFew<usize>(16, NONE);
  let current: u32 = limit;
  const end = node + 1;
  for (let leaf = end - 1; leaf >= FIRST_LEAF; leaf--) {
    if (bits(nodes, leaf) < current) {
      current = bits(nodes, leaf);
      const index = (limit - current) >>> 0;
      const at = inRange_16(cpu, index);
      rarest[at] = leaf as usize;
    }
  }
  while (debt > 0) {
    let rank: usize = (Math.clz32(debt >>> 0) ^ 31) + 1;
    while (rank > 1) {
      const high = fnsN1At_Usize16(cpu, rarest, rank);
      const low = fnsN1At_Usize16(cpu, rarest, rank - 1);
      if (
        high !== NONE &&
        (low === NONE || fnsN1At_Leaf257(cpu, nodes, high).count <= Math.imul(2, fnsN1At_Leaf257(cpu, nodes, low).count) >>> 0)
      )
        break;
      rank--;
    }
    while (rank <= HUFFMAN_TABLE_LOG_MAX && fnsN1At_Usize16(cpu, rarest, rank) === NONE) {
      rank++;
    }
    debt = (debt - (1 << (rank - 1))) | 0;
    const leaf = fnsN1At_Usize16(cpu, rarest, rank);
    const at6 = inRange_257(cpu, leaf);
    nodes[at6] = nodes[at6].withBits((nodes[at6].bits + 1) & 255);
    if (fnsN1At_Usize16(cpu, rarest, rank - 1) === NONE) {
      const index = rank - 1;
      const at7 = inRange_16(cpu, index);
      rarest[at7] = leaf as usize;
    }
    const before = Math.max(leaf - 1, 0);
    const isInRank = (bits(nodes, before) + (rank >>> 0)) >>> 0 === limit;
    const at7 = inRange_16(cpu, rank);
    rarest[at7] = isInRank ? before : NONE;
  }
  while (debt < 0) {
    if (fnsN1At_Usize16(cpu, rarest, 1) === NONE) {
      while (bits(nodes, node) === limit) {
        node--;
      }
      const at = inRange_16(cpu, 1);
      rarest[at] = node;
    }
    const at = inRange_16(cpu, 1);
    rarest[at]++;
    const index2 = fnsN1At_Usize16(cpu, rarest, 1);
    const at7 = inRange_257(cpu, index2);
    nodes[at7] = nodes[at7].withBits((nodes[at7].bits - 1) & 255);
    debt = (debt + 1) | 0;
  }
  return limit;
}

/** `None` if there is nothing to gain, or no room. */
export function compressWeights(cpu: D, weights: Bytes, histogram: Pinned<Histogram16>, out: Bytes): usize | null {
  if (histogram.largestCount === weights.length || (histogram.largestCount as usize) === 1) return null;
  const log = tableLogFor(cpu, 6, weights.length, histogram.maxSymbol, 2);
  const table = FSE_TABLES_EMPTY_6416(cpu);
  const x: [Shape, usize] = buildAndDescribe_641616(cpu, table, 0, histogram, weights.length, log, true, out);
  const shape = x[0];
  const headerLen = x[1];
  const out2: Bytes = headerLen <= out.length ? out.subarray(headerLen) : NOTHING;
  const len: usize | null = fseTablesCompress_6416(cpu, table, shape, weights, out2);
  return len !== null ? headerLen + len : null;
}

export function pendingDefault(cpu: D): Pending {
  return new Pending(0n, 0n);
}

export function compress4Streams_Fn(
  cpu: D,
  symbols: Bytes,
  out: Bytes,
  compress1Stream: (a: Bytes, b: Bytes) => usize | null,
): usize | null {
  "use inline";
  if (out.length < JUMP_TABLE_LEN + 3 + 8 || symbols.length < 12) return null;
  if (!(out.length >= 6)) return null;
  const jumpTable = out.subarray(0, 6);
  const streams = out.subarray(6);
  const jumpTable2 = jumpTable;
  const streams2 = streams;
  const count = Math.trunc(6 / 2);
  const all: Pinned<Vec<Bytes>> = pinned(new Vec<Bytes>());
  all.reserve(0 + count);
  for (let i = 0; i < count; i++) {
    all.push(jumpTable2.subarray(i * 2, i * 2 + 2));
  }
  let jumps: Lasting<Bytes[]> = all.all();
  let position: usize = 0;
  const size = divCeil(symbols.length, 4);
  const count2 = Math.trunc((symbols.length + size - 1) / size);
  for (let i = 0; i < count2; i++) {
    const segment = symbols.subarray(i * size, Math.min(i * size + size, symbols.length));
    const segment2 = segment;
    if (!(position <= streams2.length)) return null;
    const x: usize | null = compress1Stream(segment2, streams2.subarray(position));
    if (x === null) return null;
    if (!(x <= 0xffff)) return null;
    const left: Lasting<Bytes[]> = jumps;
    if (left.length > 0) jumps = subarray(left, 1);
    if (left.length > 0) {
      const jump: Bytes = left[0];
      store16(jump, 0, x & 0xffff);
    }
    position += x;
  }
  return JUMP_TABLE_LEN + position;
}

export function ENTROPY_HUFFMAN_TABLE_EMPTY(cpu: D): Pinned<EntropyHuffmanTable> {
  return pinned(new EntropyHuffmanTable(filledFew<u64>(256, 0n), new Uint8Array(256), new Array<u16>(16).fill(0), 0, 0));
}

/** Gives symbols the codes that follow from their lengths. */
export function entropyHuffmanTableAssignCodes(cpu: D, entropyHuffmanTable: Pinned<EntropyHuffmanTable>): void {
  const nextValue: Lasting<u16[]> = filledFew<u16>(16, 0);
  let first: u16 = 0;
  const end = entropyHuffmanTable.log + 1;
  for (let len = end - 1; len >= 1; len--) {
    const at = inRange_16(cpu, len);
    nextValue[at] = first;
    first = ((first + fnsN1At_U1616(cpu, entropyHuffmanTable.perLen, len)) & 0xffff) >> 1;
  }
  const count = Math.min(256, entropyHuffmanTable.maxSymbol + 1);
  for (let i = 0; i < count; i++) {
    const len = entropyHuffmanTable.lens[i];
    const at = inRange_16(cpu, len);
    entropyHuffmanTable.codes[i] = newCode(nextValue[at], len);
    nextValue[at] = (nextValue[at] + 1) & 0xffff;
  }
}

/** `weights` are those of a valid description. */
export function entropyHuffmanTableBuildFromWeights(
  cpu: D,
  entropyHuffmanTable: Pinned<EntropyHuffmanTable>,
  weights: Bytes,
  log: u32,
): void {
  const count = Math.min(256, weights.length);
  entropyHuffmanTable.lens.fill(0);
  entropyHuffmanTable.perLen.fill(0);
  for (let i = 0; i < count; i++) {
    const item = weights[i];
    if (item === 0) continue;
    const len = ((((log & 255) + 1) & 255) - item) & 255;
    const at = inRange_256(cpu, i);
    entropyHuffmanTable.lens[at] = len as u8;
    const at8 = inRange_16(cpu, len);
    entropyHuffmanTable.perLen[at8] = (entropyHuffmanTable.perLen[at8] + 1) & 0xffff;
  }
  const next = Math.max(weights.length - 1, 0);
  entropyHuffmanTable.log = log;
  entropyHuffmanTable.maxSymbol = next;
  entropyHuffmanTableAssignCodes(cpu, entropyHuffmanTable);
}

export function entropyHuffmanTableSetLimitedLens(
  cpu: D,
  entropyHuffmanTable: Pinned<EntropyHuffmanTable>,
  tree: Pinned<Tree>,
  limit: u32,
  symbolCount: usize,
): void {
  const log = limitCodeLen(cpu, tree.leaves, tree.lastLeaf, limit);
  const count = Math.min(257 - FIRST_LEAF, tree.lastLeaf);
  entropyHuffmanTable.lens.fill(0);
  entropyHuffmanTable.perLen.fill(0);
  for (let i = 0; i < count; i++) {
    const it = tree.leaves[FIRST_LEAF + i];
    const symbol = it.symbol;
    const len = it.bits;
    const at = inRange_256(cpu, symbol);
    entropyHuffmanTable.lens[at] = len;
    const at8 = inRange_16(cpu, len);
    entropyHuffmanTable.perLen[at8] = (entropyHuffmanTable.perLen[at8] + 1) & 0xffff;
  }
  const next = Math.max(symbolCount - 1, 0);
  entropyHuffmanTable.log = log;
  entropyHuffmanTable.maxSymbol = next;
}

/** For `len` symbols. `counts` end with one that occurs, and have another one. */
export function entropyHuffmanTableBuild(
  cpu: D,
  entropyHuffmanTable: Pinned<EntropyHuffmanTable>,
  counts: Lasting<u32[]>,
  len: usize,
  triesLimits: boolean,
): void {
  const tree = newTree(cpu, counts);
  const limit = triesLimits
    ? entropyHuffmanTableBestLimit(cpu, entropyHuffmanTable, tree, counts)
    : tableLogFor(cpu, CODE_LEN_MAX, len, Math.max(counts.length - 1, 0), 1);
  entropyHuffmanTableSetLimitedLens(cpu, entropyHuffmanTable, tree, limit, counts.length);
  entropyHuffmanTableAssignCodes(cpu, entropyHuffmanTable);
}

/** Like [`build`](Self::build), but without a tree. */
export function entropyHuffmanTableBuildQuickly(
  cpu: D,
  entropyHuffmanTable: Pinned<EntropyHuffmanTable>,
  histogram: Pinned<Histogram256>,
  len: usize,
): true | null {
  entropyHuffmanTable.maxSymbol = histogram.maxSymbol;
  const limit = tableLogFor(cpu, CODE_LEN_MAX, len, entropyHuffmanTable.maxSymbol, 1);
  const used = entropyHuffmanTable.maxSymbol + 1;
  const counts: Lasting<u32[]> = histogram.counts;
  const codes: Lasting<u64[]> = entropyHuffmanTable.codes;
  const lens = entropyHuffmanTable.lens;
  const x: u32 | null = assignCodes(cpu, counts, used, limit, codes, lens, entropyHuffmanTable.perLen);
  if (x === null) return null;
  entropyHuffmanTable.log = x;
  return true;
}

export function entropyHuffmanTableBestLimit(
  cpu: D,
  entropyHuffmanTable: Pinned<EntropyHuffmanTable>,
  tree: Pinned<Tree>,
  counts: Lasting<u32[]>,
): u32 {
  const shortest = ((Math.clz32(tree.lastLeaf >>> 0) ^ 31) + 1) >>> 0;
  let best: u32 = CODE_LEN_MAX as u32;
  let bestLen: usize = 0x7ffffffffffe as usize;
  const end = CODE_LEN_MAX + 1;
  const room = pinned(new Tree(filledFew<Leaf>(257, leafDefault(cpu)), tree.lastLeaf));
  for (let limit = shortest; limit < end; limit++) {
    copyOver(room.leaves, 0, subarray(tree.leaves, 0, Math.min(tree.lastLeaf + 2, 257)));
    entropyHuffmanTableSetLimitedLens(cpu, entropyHuffmanTable, room, limit, counts.length);
    if (entropyHuffmanTable.log < limit && limit > shortest) break;
    let result: usize | ThrownZstdDecoderErrorError;
    try {
      const room2: Bytes = zeros(256);
      result = entropyHuffmanTableDescribe(cpu, entropyHuffmanTable, room2);
    } catch (e) {
      if (!(e instanceof ThrownZstdDecoderErrorError)) throw e;
      result = e;
    }
    if (!!(result instanceof ThrownZstdDecoderErrorError)) continue;
    const descriptionLen = result as usize;
    const len = entropyHuffmanTableCompressedLen(cpu, entropyHuffmanTable, counts) + descriptionLen;
    if (len > bestLen + 1) break;
    if (len < bestLen) {
      best = limit as u32;
      bestLen = len;
    }
  }
  return best;
}

/** Returns the length of the description. */
export function entropyHuffmanTableDescribe(cpu: D, entropyHuffmanTable: Pinned<EntropyHuffmanTable>, out: Bytes): usize {
  const weight = (len: u8): u8 => {
    if (len === 0) return 0;
    return u8Minus(cpu, ((entropyHuffmanTable.log & 255) + 1) & 255, len);
  };
  const weights = kept(entropyHuffmanTable.lens);
  for (let i = 0; i < 256; i++) {
    const next = weight(weights[i]);
    weights[i] = next;
  }
  const described = entropyHuffmanTable.maxSymbol;
  const at = inRange_256(cpu, described);
  const old = weights[at];
  weights[at] = 0;
  const perWeight: Lasting<u32[]> = filledFew<u32>(16, 0);
  const end = (entropyHuffmanTable.log & 255) + 1;
  for (let len = 1; len < end; len++) {
    const next = fnsN1At_U1616(cpu, entropyHuffmanTable.perLen, len);
    const index = weight(len);
    const at6 = inRange_16(cpu, index);
    perWeight[at6] = next;
  }
  const at7 = inRange_16(cpu, old);
  perWeight[at7] = (perWeight[at7] - 1) >>> 0;
  const x = described >>> 0;
  let sum: u32 = 0;
  for (const item of perWeight) {
    sum = sum + item;
  }
  const at8 = inRange_16(cpu, 0);
  perWeight[at8] = (x - sum) >>> 0;
  if (!(out.length > 0)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.DstSizeTooSmall);
  const out2 = out.subarray(1);
  const out3 = out2;
  const used: Bytes = described <= 256 ? weights.subarray(0, described) : NOTHING;
  const len: usize | null = compressWeights(cpu, used, newHistogram_16(cpu, perWeight), out3);
  if (len !== null && len < 0 + Math.trunc(described / 2)) {
    out[0] = len & 255;
    return 1 + len;
  }
  if (described > 128) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  const len2 = divCeil(described, 2);
  if (!(len2 <= out3.length)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.DstSizeTooSmall);
  const out4: Bytes = out3.subarray(0, len2);
  out[0] = (127 + described) & 255;
  const count = Math.trunc(256 / 2);
  const count2 = Math.min(out4.length, count);
  for (let i = 0; i < count2; i++) {
    const high = weights[i * 2];
    const low = weights[i * 2 + 1];
    out4[i] = (((high << 4) & 255) + low) & 255;
  }
  return 1 + len2;
}

export function entropyHuffmanTableCompressedLen(cpu: D, entropyHuffmanTable: Pinned<EntropyHuffmanTable>, counts: Lasting<u32[]>): usize {
  return bitsInCode(cpu, counts, entropyHuffmanTable.lens) >>> 3;
}

export function entropyHuffmanTableHasCodesFor(cpu: D, entropyHuffmanTable: Pinned<EntropyHuffmanTable>, counts: Lasting<u32[]>): boolean {
  const count = Math.min(counts.length, 256);
  let sum: boolean = false;
  for (let i = 0; i < count; i++) {
    sum = either(sum, both(counts[i] !== 0, entropyHuffmanTable.lens[i] === 0));
  }
  return !sum;
}
