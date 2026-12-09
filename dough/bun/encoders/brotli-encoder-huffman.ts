// Made by tools/from-rust/bun.sh.
import { bitOf, check, copyOver, int, store64, subarray, swap, u64, wrapU64 } from "dough";
import { either, lastPositionFrom } from "../rust/lists.ts";
import type { Bytes } from "../rust/bytes.ts";
import type { D } from "../highway/lanes.ts";
import { zeros } from "../rust/buf.ts";
import { Pulled, filledFew, pinned, sortPart } from "../rust/vec.ts";
import { log64, maxU64, nextMultipleOf, usizeOf } from "../rust/integers.ts";
import { sortLeaves } from "../highway/brotli/costs.ts";
import {
  CODE_LENGTH_BITS,
  INITIAL_REPEATED_CODE_LENGTH,
  LEAF_SLACK,
  MAX_CODE_LENGTH,
  MAX_CODE_LENGTH_CODE_LENGTH,
  MAX_FOR_KERNEL,
  REPEAT_PREVIOUS_CODE_LENGTH,
  REPEAT_ZERO_CODE_LENGTH,
  STREAK_LIMIT,
  SYMBOL_SET_WORD,
  TOKENS_SYMBOLS,
  TOKENS_SYMBOL_BITS,
} from "./constants.ts";
import { Alphabet, BitWriter, BitWriterBits } from "./records.ts";
import { Lengths } from "./records-2.ts";
import { SymbolSet, Symbols, Tokens, TreeBuilder } from "./records-3.ts";
import { CODE_LENGTH_CODE_LENGTH_CODES, CODE_LENGTH_CODE_ORDER } from "./tables.ts";
import { REVERSED, TOKENS_ROOM } from "./tables-5.ts";
import { writeCodes_6U8Fn } from "./encoders-bun-brotli-encoder.ts";
import {
  symbolSetLen,
  symbolSetMatchingNext_U8Fn,
  symbolSetMatching_U32Fn,
  symbolSetOutsideLongRuns,
  symbolsNext,
} from "./brotli-encoder-symbol-set.ts";
import { bitWriterWriteBits } from "./brotli-encoder-bit-writer.ts";

export function newNextCodes(cpu: D, counts: Lasting<u32[]>): Lasting<u16[]> {
  "use inline";
  const next: Lasting<u16[]> = filledFew<u16>(16, 0);
  let length: usize = 2;
  while (length <= MAX_CODE_LENGTH) {
    next[length] = (((next[length - 1] + (counts[length - 1] & 0xffff)) & 0xffff) << 1) & 0xffff;
    length++;
  }
  return next;
}

/** `length` is not zero. */
export function nextCodesTake(cpu: D, reversed: Bytes, nextCodes: Lasting<u16[]>, length: u8): u64 {
  "use inline";
  const at = length % (MAX_CODE_LENGTH + 1);
  const x = nextCodes[at];
  const low = (x >>> 0) & 255;
  const high = (x >>> 8) & 255;
  nextCodes[at] = (nextCodes[at] + 1) & 0xffff;
  const bits = reversed[high] | (reversed[low] << 8);
  return wrapU64(u64(bits) << 48n) | u64(length);
}

export function lengthsRunEnds(cpu: D, lengths: Pinned<Lengths>): Pinned<SymbolSet> {
  const padded: Bytes = lengths.padded.subarray(0, nextMultipleOf(lengths.symbols, 16) + 1);
  return symbolSetMatchingNext_U8Fn(cpu, padded, (length: u8, next: u8): boolean => length !== next);
}

export function tokensPushSingle(cpu: D, tokens: Pinned<Tokens>, symbol: u8, times: usize): void {
  "use inline";
  const end = tokens.count + times;
  let at: usize = tokens.count;
  for (;;) {
    store64(tokens.padded, at, wrapU64(u64(symbol) * 0x0101010101010101n));
    at += 8;
    if (at >= end) break;
  }
  tokens.count = end as usize;
}

export function tokensPushZeros(cpu: D, tokens: Pinned<Tokens>, repeats: usize): void {
  "use inline";
  if (repeats === 11) {
    tokensPushSingle(cpu, tokens, 0, 1);
    repeats--;
  }
  tokensPushRun(cpu, tokens, 0, repeats, REPEAT_ZERO_CODE_LENGTH);
}

export function tokensPushRun(cpu: D, tokens: Pinned<Tokens>, length: u8, repeats: usize, repeatSymbol: u8): void {
  "use inline";
  if (!(repeats >= 3)) {
    tokensPushSingle(cpu, tokens, length, repeats);
    return;
  }
  let left: usize = repeats - 3;
  const extraBits2 = (repeatSymbol - 14) >>> 0;
  let lastFirst: u64 = 0n as u64;
  let count: usize = 0 as usize;
  for (;;) {
    const extra = int(u64(left) & u64(int(wrapU64(1n << u64(extraBits2))) - 1)) & 255;
    const token = repeatSymbol | ((extra << ((8 - extraBits2) >>> 0)) & 255);
    lastFirst = wrapU64(lastFirst << 8n) | u64(token);
    count = count + 1;
    left = int(u64(left) >> u64(extraBits2));
    if (left === 0) break;
    left--;
  }
  store64(tokens.padded, tokens.count, lastFirst);
  tokens.count += count;
}

export function tokensHistogram(cpu: D, tokens: Pinned<Tokens>): Lasting<u32[]> {
  const histogram: Lasting<u32[]> = filledFew<u32>(32, 0);
  const to = tokens.count;
  for (let i = 0; i < to; i++) {
    const token = tokens.padded[i];
    const at = token % TOKENS_SYMBOLS;
    histogram[at] = (histogram[at] + 1) >>> 0;
  }
  return histogram;
}

export function treeBuilderSetLengths(
  cpu: D,
  treeBuilder: Pinned<TreeBuilder>,
  histogram: Lasting<u32[]>,
  used: Pinned<SymbolSet>,
  limit: usize,
  lengths: Bytes,
): Lasting<u32[]> {
  const leafCount = symbolSetLen(cpu, used);
  treeBuilder.nodes.length = 0;
  treeBuilder.nodes.resize(2 * (leafCount + LEAF_SLACK), 0xffffffffffffffffn);
  const at = leafCount + LEAF_SLACK;
  const leaves: Lasting<u64[]> = subarray(treeBuilder.nodes.room, 0, at);
  const parents: Lasting<u64[]> = subarray(treeBuilder.nodes.room, at, treeBuilder.nodes.length);
  const setLeaves = (leaves2: Lasting<u64[]>, scratch: Lasting<u64[]>, minCount: u32): void => {
    let iterator: Pinned<Symbols> = pinned(new Symbols(subarray(used.words, 0, used.wordCount), 0n, 0));
    let count = 0;
    for (;;) {
      if (!(count < leafCount)) break;
      const next: usize | null = symbolsNext(cpu, iterator);
      if (next === null) break;
      const i = count++;
      const count2 = Math.max(histogram[next], minCount);
      scratch[leafCount - 1 - i] = wrapU64(u64(count2) << 32n) | u64(~(next & 0xffff) & 0xffff);
    }
    huffmanSort(cpu, scratch, leafCount, leaves2);
  };
  setLeaves(leaves, parents, 1);
  let minCount: u32 = 1;
  let counts: Lasting<u32[]>;
  for (;;) {
    parents.fill(0xffffffffffffffffn);
    huffmanMerge(cpu, subarray(leaves, 0, leafCount + 2), parents);
    const counts2: Lasting<u32[]> | null = countLeavesByDepth(cpu, subarray(parents, 0, leafCount - 1), limit);
    if (counts2 !== null) {
      counts = counts2;
      break;
    }
    minCount = Math.imul(minCount, 2) >>> 0;
    for (let i = 0; i < leafCount; i++) {
      leaves[i] = maxU64(leaves[i], wrapU64(u64(minCount) << 32n));
    }
  }
  if (minCount > 1) setLeaves(leaves, parents, minCount);
  const leaves2 = new Pulled<u64>(subarray(treeBuilder.nodes.room, 0, leafCount));
  const end = limit + 1;
  for (let length = end - 1; length >= 1; length--) {
    const most = counts[length];
    let count = 0;
    while (leaves2.has()) {
      if (!(count < most)) break;
      const leaf = leaves2.take();
      count++;
      lengths[~int(leaf & 0xffffn) & 0xffff] = length & 255;
    }
  }
  return counts;
}

/** Returns whether the code is simple, and stored already. */
export function treeBuilderBuildAndWriteSimple(
  cpu: D,
  treeBuilder: Pinned<TreeBuilder>,
  histogram: Lasting<u32[]>,
  given: Alphabet,
  lengths: Pinned<Lengths>,
  codes: Lasting<u64[]>,
  writer: Pinned<BitWriter>,
): boolean {
  "use inline";
  const size = given.size;
  const symbolBits = given.symbolBits;
  const histogram2: Lasting<u32[]> = subarray(histogram, 0, size);
  const used = symbolSetMatching_U32Fn(cpu, histogram2, (count: u32): boolean => count !== 0);
  const first: Lasting<usize[]> = filledFew<usize>(4, 0);
  let iterator: Pinned<Symbols> = pinned(new Symbols(subarray(used.words, 0, used.wordCount), 0n, 0));
  let count = 0;
  for (;;) {
    if (!(count < 4)) break;
    const next: usize | null = symbolsNext(cpu, iterator);
    if (next === null) break;
    const i = count++;
    first[i] = next as usize;
  }
  if (symbolSetLen(cpu, used) <= 1) {
    bitWriterWriteBits(cpu, writer, new BitWriterBits(4, 1n));
    bitWriterWriteBits(cpu, writer, new BitWriterBits(symbolBits, u64(first[0])));
    return true;
  }
  const counts: Lasting<u32[]> = treeBuilderSetLengths(cpu, treeBuilder, histogram2, used, MAX_CODE_LENGTH, lengths.padded);
  const next: Lasting<u16[]> = newNextCodes(cpu, counts);
  const reversed = REVERSED();
  check(reversed.length >= 256);
  let iterator2: Pinned<Symbols> = pinned(new Symbols(subarray(used.words, 0, used.wordCount), 0n, 0));
  for (;;) {
    const next2: usize | null = symbolsNext(cpu, iterator2);
    if (next2 === null) break;
    const first2: u64 = nextCodesTake(cpu, reversed, next, lengths.padded[next2]);
    const length: u64 = u64(int(first2 & 0xffffffffn) % (1 << CODE_LENGTH_BITS));
    codes[next2] = wrapU64(
      codes[next2] + wrapU64((wrapU64(first2 - length) >> u64(int(codes[next2] & 0xffffffffn) % (1 << CODE_LENGTH_BITS))) + length),
    );
  }
  const to = symbolSetLen(cpu, used);
  if (!(to <= 4)) return false;
  const all: Lasting<usize[]> = subarray(first, 0, to);
  writeSimple(cpu, lengths.padded, all, symbolBits, writer);
  return true;
}

export function treeBuilderBuildAndWrite(
  cpu: D,
  treeBuilder: Pinned<TreeBuilder>,
  histogram: Lasting<u32[]>,
  alphabet: Alphabet,
  codes: Lasting<u64[]>,
  writer: Pinned<BitWriter>,
): void {
  const lengths = pinned(new Lengths(new Uint8Array(705), alphabet.size));
  if (!treeBuilderBuildAndWriteSimple(cpu, treeBuilder, histogram, alphabet, lengths, codes, writer)) {
    treeBuilderWriteComplex(cpu, treeBuilder, lengths, writer);
    return;
  }
}

export function treeBuilderWriteComplex(
  cpu: D,
  treeBuilder: Pinned<TreeBuilder>,
  lengths: Pinned<Lengths>,
  writer: Pinned<BitWriter>,
): void {
  const tokens = huffmanTokenize(cpu, lengths);
  const histogram: Lasting<u32[]> = tokensHistogram(cpu, tokens);
  const used = symbolSetMatching_U32Fn(cpu, histogram, (count: u32): boolean => count !== 0);
  const tokenLengths: Bytes = zeros(18);
  const limit = MAX_CODE_LENGTH_CODE_LENGTH;
  const counts: Lasting<u32[]> = treeBuilderSetLengths(cpu, treeBuilder, histogram, used, limit, tokenLengths);
  writeTokenLengths(cpu, symbolSetLen(cpu, used), tokenLengths, writer);
  const tokenCodes: Lasting<u64[]> = TOKENS_ROOM().slice();
  if (symbolSetLen(cpu, used) > 1) {
    const next: Lasting<u16[]> = newNextCodes(cpu, counts);
    const reversed = REVERSED();
    check(reversed.length >= 256);
    let iterator: Pinned<Symbols> = pinned(new Symbols(subarray(used.words, 0, used.wordCount), 0n, 0));
    for (;;) {
      const next2: usize | null = symbolsNext(cpu, iterator);
      if (next2 === null) break;
      const first: u64 = nextCodesTake(cpu, reversed, next, tokenLengths[next2]);
      const length: u64 = u64(int(first & 0xffffffffn) % (1 << CODE_LENGTH_BITS));
      tokenCodes[next2] = wrapU64(
        tokenCodes[next2] +
          wrapU64((wrapU64(first - length) >> u64(int(tokenCodes[next2] & 0xffffffffn) % (1 << CODE_LENGTH_BITS))) + length),
      );
    }
  }
  writeCodes_6U8Fn(cpu, writer, tokens.padded.subarray(0, tokens.count), (token: u8): u64 => {
    const extra: u64 = wrapU64(u64(token >> TOKENS_SYMBOL_BITS) << u64(56 + TOKENS_SYMBOL_BITS));
    return wrapU64(tokenCodes[token % TOKENS_SYMBOLS] + extra);
  });
}

/** The higher symbols come first in `unsorted`. */
export function huffmanSort(cpu: D, unsorted: Lasting<u64[]>, count: usize, sorted: Lasting<u64[]>): void {
  "use inline";
  if (count > MAX_FOR_KERNEL || !sortLeaves(cpu, unsorted, count, sorted)) {
    const sorted2: Lasting<u64[]> = subarray(sorted, 0, count);
    copyOver(sorted2, 0, subarray(unsorted, 0, count));
    sortPart(sorted2, 0, sorted2.length, (x, y) => (x < y ? -1 : bitOf(x > y)));
    return;
  }
}

/** Two `u64::MAX` end the sorted `leaves`, and fill `parents`. Low 32 bits of a parent: how many were merged before. */
export function huffmanMerge(cpu: D, leaves: Lasting<u64[]>, parents: Lasting<u64[]>): void {
  "use inline";
  let nextLeaf: u32 = 0 as u32;
  let nextParent: u32 = 0 as u32;
  const end = leaves.length - 3;
  for (let index = 0; index < end; index++) {
    const leaf = nextLeaf;
    const parent = nextParent;
    const to = leaf + 2;
    const to2 = parent + 2;
    if (!(leaf <= to && to <= leaves.length && to - leaf === 2 && parent <= to2 && to2 <= parents.length && to2 - parent === 2)) return;
    const a = leaves[leaf];
    const b = leaves[leaf + 1];
    const c = parents[parent];
    const d = parents[parent + 1];
    const a2 = int(a >> 32n);
    const b2 = int(b >> 32n);
    const c2 = int(c >> 32n);
    const d2 = int(d >> 32n);
    const moreLeaves = bitOf(b2 <= c2) - bitOf(d2 < a2);
    parents[index] = wrapU64(u64((Math.min(a2, d2) + Math.min(b2, c2)) >>> 0) << 32n) | u64(nextParent);
    nextLeaf = (nextLeaf + (1 + moreLeaves)) >>> 0;
    nextParent = (nextParent + (1 - moreLeaves)) >>> 0;
  }
}

/** `None` if a leaf is deeper than `limit`. The parents of one depth come right before those of the depth above. */
export function countLeavesByDepth(cpu: D, parents: Lasting<u64[]>, limit: usize): Lasting<u32[]> | null {
  "use inline";
  const counts: Lasting<u32[]> = filledFew<u32>(16, 0);
  if (!(parents.length >= 1)) {
    counts[1] = 1;
    return counts;
  }
  let first: usize = parents.length - 1;
  let width: u32 = 1;
  const to = limit + 1;
  for (let i = 1; i < to; i++) {
    const firstBelow = int(parents[first] & 0xffffffffn);
    const widthBelow = (first - firstBelow) >>> 0;
    counts[i] = ((Math.imul(2, width) >>> 0) - widthBelow) >>> 0;
    if (first === 0) return counts;
    first = firstBelow;
    width = widthBelow;
  }
  return null;
}

export function huffmanTokenize(cpu: D, lengths: Pinned<Lengths>): Pinned<Tokens> {
  const ends = lengthsRunEnds(cpu, lengths);
  let runsOfOthers: boolean;
  let runsOfZeros: boolean;
  if (lengths.symbols > 50) {
    let start: usize = 0;
    let iterator: Pinned<Symbols> = pinned(new Symbols(subarray(ends.words, 0, ends.wordCount), 0n, 0));
    let gainOfOthers: usize = 0 as usize;
    let gainOfZeros: usize = 0 as usize;
    for (;;) {
      const next: usize | null = symbolsNext(cpu, iterator);
      if (next === null) break;
      const x = next + 1;
      const old = start;
      start = next + 1;
      const count = x - old;
      const length = lengths.padded[next];
      const gain = Math.max(count - 2, 0);
      gainOfOthers = (gainOfOthers + (length !== 0 && count >= 4 ? gain : 0)) >>> 0;
      gainOfZeros = (gainOfZeros + (length === 0 ? gain : 0)) >>> 0;
    }
    runsOfOthers = gainOfOthers > 2;
    runsOfZeros = gainOfZeros > 2;
  } else {
    runsOfOthers = false;
    runsOfZeros = false;
  }
  const tokens = pinned(new Tokens(new Uint8Array(712), 0));
  let previous: u8 = INITIAL_REPEATED_CODE_LENGTH;
  let start: usize = 0 as usize;
  let iterator: Pinned<Symbols> = pinned(new Symbols(subarray(ends.words, 0, ends.wordCount), 0n, 0));
  for (;;) {
    const next: usize | null = symbolsNext(cpu, iterator);
    if (next === null) break;
    const x = next + 1;
    const old = start;
    start = next + 1;
    const count = x - old;
    const length = lengths.padded[next];
    let repeats: usize = count;
    if (length === 0) {
      if (runsOfZeros) {
        tokensPushZeros(cpu, tokens, repeats);
      } else {
        tokensPushSingle(cpu, tokens, 0, repeats);
      }
      continue;
    }
    if (runsOfOthers) {
      if (previous !== length) {
        tokensPushSingle(cpu, tokens, length, 1);
        repeats--;
      }
      if (repeats === 7) {
        tokensPushSingle(cpu, tokens, length, 1);
        repeats--;
      }
      tokensPushRun(cpu, tokens, length, repeats, REPEAT_PREVIOUS_CODE_LENGTH);
    } else {
      tokensPushSingle(cpu, tokens, length, repeats);
    }
    previous = length;
  }
  return tokens;
}

export function withoutTrailingZeros_U8(cpu: D, values: Bytes): Bytes {
  for (;;) {
    const x = values;
    if (!(x.length >= 1)) break;
    const last = x[x.length - 1];
    const rest: Bytes = x.subarray(0, x.length - 1);
    if (last !== 0) break;
    values = rest;
  }
  return values;
}

export function writeSimple(cpu: D, lengths: Bytes, symbols: Lasting<usize[]>, symbolBits: u32, writer: Pinned<BitWriter>): void {
  bitWriterWriteBits(cpu, writer, new BitWriterBits(2, 1n));
  bitWriterWriteBits(cpu, writer, new BitWriterBits(2, wrapU64(u64(symbols.length) - 1n)));
  const end = symbols.length;
  for (let i = 0; i < end; i++) {
    const from = i + 1;
    const end2 = symbols.length;
    for (let j = from; j < end2; j++) {
      if (lengths[symbols[j]] < lengths[symbols[i]]) swap(symbols, i, j);
    }
  }
  for (const symbol of symbols) {
    bitWriterWriteBits(cpu, writer, new BitWriterBits(symbolBits, u64(symbol)));
  }
  if (symbols.length === 4) {
    bitWriterWriteBits(cpu, writer, new BitWriterBits(1, u64(bitOf(lengths[symbols[0]] === 1))));
    return;
  }
}

export function writeTokenLengths(cpu: D, used: usize, lengths: Bytes, writer: Pinned<BitWriter>): void {
  const all: Bytes = zeros(18);
  for (let i = 0; i < 18; i++) {
    all[i] = lengths[CODE_LENGTH_CODE_ORDER()[i]];
  }
  const skipped = all[0] === 0 && all[1] === 0 && all[2] === 0 ? 3 : all[0] === 0 && all[1] === 0 ? 2 : 0;
  const stored: Bytes = used > 1 ? withoutTrailingZeros_U8(cpu, all) : all;
  bitWriterWriteBits(cpu, writer, new BitWriterBits(2, u64(skipped)));
  for (let i2 = skipped; i2 < stored.length; i2++) {
    const length = stored[i2];
    const x = CODE_LENGTH_CODE_LENGTH_CODES()[length];
    const count = x[0];
    const bits = x[1];
    bitWriterWriteBits(cpu, writer, new BitWriterBits(count, u64(bits)));
  }
}

/** Changes `counts` so that the lengths of their code have more runs. */
export function smoothCounts(cpu: D, counts: Lasting<u32[]>): void {
  let used: Pinned<SymbolSet> = symbolSetMatching_U32Fn(cpu, counts, (count: u32): boolean => count !== 0);
  const nonzeros = symbolSetLen(cpu, used);
  if (nonzeros < 16) return;
  const last: usize | null = lastPositionFrom(0, 11, i => used.words[i] !== 0n);
  const length = last !== null ? last * SYMBOL_SET_WORD + log64(used.words[last]) + 1 : 0;
  if (length - nonzeros < 6 && counts.some(x => x >= 1 && x < 4)) {
    const end = length - 1;
    for (let i = 1; i < end; i++) {
      if (counts[i - 1] !== 0 && counts[i] === 0 && counts[i + 1] !== 0) counts[i] = 1;
    }
    used = symbolSetMatching_U32Fn(cpu, counts, (count: u32): boolean => count !== 0);
  }
  if (nonzeros < 28) return;
  const flatten = (stride: Lasting<u32[]>, sum: u64): void => {
    const length2 = stride.length;
    const average = 0 + Math.trunc(((int(sum & 0xffffffffn) + (0 + Math.trunc(length2 / 2))) >>> 0) / length2);
    stride.fill(Math.max(average, bitOf(sum !== 0n)));
  };
  const fixed = (count: u32): u32 => Math.imul(count, 0x100) >>> 0;
  const averageOfThree = (counts2: Lasting<u32[]>, i: usize): u64 => {
    const to = i + 3;
    if (i <= to && to <= counts2.length && to - i === 3) {
      const a = counts2[i];
      const b = counts2[i + 1];
      const c = counts2[i + 2];
      return u64(0 + Math.trunc(fixed((((a + b) >>> 0) + c) >>> 0) / 3) + 420);
    }
    return 0n;
  };
  let stride: u64 = 0n as u64;
  let sum: u64 = 0n as u64;
  let end: usize = 0 as usize;
  let firstLimit: u64 = averageOfThree(counts, 0);
  const self = symbolSetOutsideLongRuns(cpu, used, counts);
  let iterator: Pinned<Symbols> = pinned(new Symbols(subarray(self.words, 0, self.wordCount), 0n, 0));
  for (;;) {
    const next: usize | null = symbolsNext(cpu, iterator);
    if (next === null) break;
    const count = counts[next];
    const x: [u64, u64] =
      stride < 4n ? [firstLimit, 1n] : [wrapU64(wrapU64(wrapU64(0x100n * sum) + stride / 2n) + (stride === 4n ? 480n : 0n)), stride];
    const dividend: u64 = x[0];
    const divisor: u64 = x[1];
    const lowest: u64 = wrapU64(u64(fixed(count)) - (STREAK_LIMIT - 1n));
    const isFar = wrapU64(dividend - wrapU64(lowest * divisor)) >= wrapU64(2n * STREAK_LIMIT * divisor);
    if (either(isFar, next !== end)) {
      if (stride >= 4n) flatten(subarray(counts, end - usizeOf(stride), end), sum);
      const next2: u64 = averageOfThree(counts, next);
      stride = 0n as u64;
      sum = 0n as u64;
      firstLimit = next2;
    }
    stride = wrapU64(stride + 1n);
    sum = wrapU64(sum + u64(count));
    end = next + 1;
  }
  if (stride >= 4n) {
    flatten(subarray(counts, end - usizeOf(stride), end), sum);
    return;
  }
}
