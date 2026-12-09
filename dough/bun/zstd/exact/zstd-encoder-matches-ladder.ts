// Made by tools/from-rust/bun.sh.
import { bitOf, copyOver, int, subarray, u64, wrapU64 } from "dough";
import { Ref } from "../../rust/core.ts";
import { NOTHING } from "../../rust/bytes.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { Rungs, copyRungs, resetRungs } from "../../highway/ladder/rungs.ts";
import { Vec, filledFew, pinned } from "../../rust/vec.ts";
import { log64, saturatingAddU32 } from "../../rust/integers.ts";
import { saturatingAddUsize } from "../../rust/formatting.ts";
import { unboundedShrU32 } from "../../rust/rare.ts";
import { fillRungs } from "../../highway/ladder/search.ts";
import {
  BLOCK_LEN_MAX,
  LOG_MIN,
  MAX_LITERAL_LENGTH_CODE,
  MAX_MATCH_LENGTH_CODE,
  OFFSET_VALUE_REPEATS,
  SHORTEST_LOG_MAX,
} from "./constants.ts";
import { Candidate, Candidates, EntropyEntropy, EntropyHuffmanTable } from "./records.ts";
import { History, LadderState, MatchState, Parser, Reuse, Search, Sequences, Strategy } from "./records-2.ts";
import {
  ThrownAllocError,
  ThrownU32s3,
  ThrownZstdDecoderErrorError,
  Tuning,
  ZstdDecoderErrorError,
  ZstdLadderSearch,
} from "./records-3.ts";
import { ABOVE_FIXED, GUESS_COUNTS_TABLE, SHORTEST } from "./tables.ts";
import { ABOVE_SHORTEST, ABOVE_VARYING, USUAL_CODES } from "./tables-2.ts";
import { fnsN1At_U8256, fnsN1At_U8AndU816, fnsN1At_U8s14s32 } from "./zstd-decoder-array.ts";
import { histogramAdd } from "./zstd-encoder-entropy-histogram.ts";
import { codeTablesMaxBits } from "./zstd-encoder-entropy-codes.ts";
import { repeatsAfter } from "./zstd-encoder-sequences.ts";
import { u64At } from "./zstd-model-bun-zstd-encoder-bytes.ts";
import { ladderMakeRoom_Fn, ladderSearch_Sequence } from "./zstd-model-bun-highway-zstd-ladder.ts";
import { matchLenIn } from "./zstd-model-bun-zstd-encoder-window.ts";
import { pushWithinCapacity_U32s3 } from "./zstd-model-alloc-vec.ts";
import { sequencesPush } from "./zstd-model-bun-zstd-encoder-sequences.ts";

export function ladderParser(cpu: D, strategy: Strategy, reachLog: u32): Parser {
  if (strategy === Strategy.Greedy) return Parser.Linked;
  if (strategy === Strategy.Lazy || strategy === Strategy.Lazy2) return Parser.LinkedWithRepeats;
  if (strategy === Strategy.TreeLazy2 || (strategy === Strategy.Optimal && reachLog === 12) || reachLog <= 11) return Parser.LinkedExactly;
  if (strategy === Strategy.Optimal || reachLog === 12) return Parser.OptimalOfOne;
  if (strategy === Strategy.Ultra || (reachLog >= 13 && reachLog <= 14)) return Parser.OptimalOfTwo;
  return Parser.OptimalOfThree;
}

/** If what is being compressed repeats its first few bytes, how many. That takes less time to find than to get ready for a search. */
export function ladderPeriod(cpu: D, history: Pinned<History>): u32 | null {
  let x: Bytes | null;
  if (history.prefix.length >= 128) {
    x = (history.start as u32) === 0 && history.older.length === 0 ? history.prefix.subarray(0, 128) : null;
  } else {
    x = null;
  }
  if (x === null) return null;
  const head: Bytes = x;
  const first: u64 | null = u64At(cpu, head, 0);
  const lent: Gc<Ref<[u32, u32]>> = new Ref<[u32, u32]>([1, 64]);
  const from = lent.value[0];
  const end = lent.value[1];
  let found: u32 | null = null;
  for (let item = from; item < end; item++) {
    if (u64At(cpu, head, item) === first) {
      found = item;
      break;
    }
  }
  const result: u32 | null = found;
  if (result === null) return null;
  return (result + matchLenIn(cpu, history, result, history.prefix, 0)) >>> 0 === history.prefix.length >>> 0 ? result : null;
}

/** `first_index` is that of the first byte. */
export function ladderStateReset(cpu: D, ladderState: Pinned<LadderState>, tuning: Tuning, reachLog: u32, firstIndex: u32): void {
  ladderState.parser = ladderParser(cpu, tuning.strategy, reachLog);
  ladderState.reachLog = reachLog;
  const isOptimal = ladderState.parser >= Parser.OptimalOfOne;
  const hasShortest = isOptimal && tuning.minMatch === 3;
  const first = Math.min(tuning.minMatch, 6) + bitOf(hasShortest);
  const above: Lasting<Lasting<[u8, u8][]>[]> = isOptimal ? ABOVE_FIXED() : first === 3 ? ABOVE_SHORTEST() : ABOVE_VARYING();
  const effort = Math.min(tuning.searchLog, Math.max((tuning.windowLog - 9) >>> 0, 2));
  const count2 = Math.min(above.length, effort);
  const above2: Lasting<[u8, u8][]> | null = 0 < count2 ? above[count2 - 1 - 0] : null;
  const all: Lasting<Lasting<[u8, u8][]>[]> = above2 !== null ? [above2] : [];
  const all2: Lasting<[u8, u8][]> = [[first, 0]];
  const both2: Pinned<Vec<[u8, u8]>> = pinned(new Vec<[u8, u8]>());
  both2.add(all2);
  for (const part of all) {
    for (const item of part) {
      if (!(item[0] > first)) continue;
      both2.push(item);
    }
  }
  const all3: Lasting<[u8, u8][]> = both2.all();
  const all4: Lasting<[u8, u8][]> = hasShortest ? [SHORTEST] : [];
  const both3: Pinned<Vec<[u8, u8]>> = pinned(new Vec<[u8, u8]>());
  both3.add(all3);
  both3.add(all4);
  const all5: Lasting<[u8, u8][]> = both3.all();
  const count3 = Math.min(16, all5.length);
  let count4 = 0;
  for (let i = 0; i < count3; i++) {
    const it = all5[i];
    ladderState.rungs[i] = it;
    count4++;
  }
  ladderState.rungCount = count4;
  const room = effort < 9 ? 4 : 6;
  const rungs: Lasting<[u8, u8][]> = ladderState.rungCount <= 16 ? subarray(ladderState.rungs, 0, ladderState.rungCount) : [];
  resetRungs(ladderState.ladder, rungs, reachLog, room, 1);
  ladderState.bias = (1 - firstIndex) >>> 0;
  ladderState.hasCounts = false as boolean;
  ladderState.hasSearched = false as boolean;
  ladderState.seen = 0;
  ladderState.seenLog = 0;
}

export function ladderStateCopyFrom(cpu: D, ladderState: Pinned<LadderState>, dictionary: Pinned<LadderState>): void {
  ladderState.bias = dictionary.bias;
  ladderState.seen = dictionary.seen;
  copyOver(ladderState.rungs, 0, dictionary.rungs);
  ladderState.rungCount = dictionary.rungCount;
  ladderState.parser = dictionary.parser;
  const x: true | null = copyRungs(ladderState.ladder, dictionary.ladder) || null;
  if (x === null) throw new ThrownAllocError(true);
  if (x === null) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.MemoryAllocation);
}

/** Of the size of a table for when there are `1 << seen_log` bytes to refer to. */
export function ladderStateLogOf(cpu: D, rung: [u8, u8], number: usize, tuning: Tuning, seenLog: u32): u32 {
  if (number === 0) return Math.min(seenLog, Math.max(tuning.hashLog, LOG_MIN));
  if (rung[0] === 3 && rung[1] === 0) return Math.min(seenLog, SHORTEST_LOG_MAX);
  const spacing = rung[1];
  return Math.max(Math.min(seenLog, Math.max(tuning.chainLog, LOG_MIN)) - spacing, 0);
}

export function ladderStateFinalLen(cpu: D, ladderState: Pinned<LadderState>, tuning: Tuning): usize {
  const count = Math.min(16, ladderState.rungCount);
  let sum: usize = 0;
  for (let i = 0; i < count; i++) {
    sum = sum + int(wrapU64(1n << u64(ladderStateLogOf(cpu, ladderState.rungs[i], i, tuning, tuning.windowLog))));
  }
  return sum;
}

/** Makes room for `len` more bytes. */
export function ladderStateReserve(cpu: D, ladderState: Pinned<LadderState>, tuning: Tuning, len: usize): void {
  ladderState.seen = saturatingAddUsize(ladderState.seen, len);
  let seenLog: u32 = Math.min(log64(u64(Math.max(ladderState.seen, 2) - 1)), (ladderState.reachLog - 1) >>> 0) + 1;
  if (ladderState.seen >= BLOCK_LEN_MAX) seenLog = Math.max(seenLog, tuning.windowLog);
  if (seenLog === ladderState.seenLog) return;
  const rungs: Lasting<[u8, u8][]> = ladderState.rungs.slice();
  const logOf = (number: usize): u32 => ladderStateLogOf(cpu, fnsN1At_U8AndU816(cpu, rungs, number), number, tuning, seenLog);
  const lent = new Ref<Rungs>(ladderState.ladder);
  const result = ladderMakeRoom_Fn(cpu, lent, logOf);
  ladderState.ladder = lent.value;
  if (result === null) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.MemoryAllocation);
  ladderState.seenLog = seenLog;
}

export function ladderStateFill_Fn(cpu: D, ladderState: Pinned<LadderState>, history: Pinned<History>, isAbandoned: () => boolean): void {
  const index = (history.prefixIndex + ladderState.bias) >>> 0;
  const from = history.start;
  const end = history.prefix.length;
  for (let start = from; start < end; start += BLOCK_LEN_MAX) {
    if (isAbandoned()) break;
    const to = start + BLOCK_LEN_MAX;
    fillRungs(cpu, ladderState.ladder, history.prefix, start, Math.min(to, history.prefix.length), index);
  }
}

export function ladderStateGuessCounts(
  cpu: D,
  ladderState: Pinned<LadderState>,
  block: Bytes,
  dictionary: Pinned<EntropyEntropy> | null,
): void {
  ladderState.hasCounts = true as boolean;
  const counts = ladderState.counts;
  const to = MAX_LITERAL_LENGTH_CODE + 1;
  const to2 = MAX_MATCH_LENGTH_CODE + 1;
  const codes: Lasting<u32[]> | null = to <= 40 ? subarray(counts.literalLens, 0, to) : null;
  const codes2: Lasting<u32[]> | null = to2 <= 56 ? subarray(counts.matchLens, 0, to2) : null;
  const codes3: Lasting<u32[]> | null = 0 <= 32 ? counts.offsets : null;
  if (dictionary !== null) {
    const x: Pinned<EntropyHuffmanTable> | null = dictionary.literals.current;
    if (x !== null && dictionary.literals.reuse === Reuse.Always) {
      const all2: Lasting<u32[]> = filledFew<u32>(256, 0);
      for (let i = 0; i < 256; i++) {
        all2[i] = 0x2000 >> fnsN1At_U8256(cpu, x.lens, i);
      }
      counts.literals = all2;
      const all3: Pinned<Vec<Lasting<u32[]>>> = pinned(new Vec<Lasting<u32[]>>());
      for (const item of [codes, codes2, codes3] as const) {
        if (item === null) continue;
        all3.push(item);
      }
      const all4 = all3;
      const all5: Lasting<Lasting<u32[]>[]> = all4.all();
      const count = Math.min(all5.length, GUESS_COUNTS_TABLE().length);
      for (let i2 = 0; i2 < count; i2++) {
        const counts2: Lasting<u32[]> = all5[i2];
        const kind = GUESS_COUNTS_TABLE()[i2];
        for (let code = 0; code < counts2.length; code++) {
          counts2[code] = unboundedShrU32(0x1000, codeTablesMaxBits(cpu, dictionary.codes, kind, code));
        }
      }
      return;
    }
  }
  const sample: Bytes = 0x800 <= block.length ? block.subarray(0, 0x800) : block;
  const bytes: Lasting<u32[]> = filledFew<u32>(256, 0);
  histogramAdd(cpu, bytes, sample);
  const len = sample.length >>> 0;
  const shift = Math.clz32((sample.length >>> 7) | 1) ^ 31;
  let count = 0;
  for (const item of bytes) {
    if (item === 0) continue;
    count++;
  }
  const kinds = Math.min(Math.max(count, 2), 24) >>> 0;
  const most = (0 + Math.trunc((Math.imul(2, len) >>> 0) / kinds) + 1) >>> 0;
  const all2: Lasting<u32[]> = bytes;
  const all3: Lasting<u32[]> = counts.literals;
  for (let i = 0; i < 256; i++) {
    all3[i] = ((((Math.imul(Math.min(all2[i], most), 6) >>> 0) + ((1 << shift) >>> 0)) >>> 0) - 1) >>> shift;
  }
  const count2 = Math.min(256, 9);
  const count3 = Math.min(256, 32);
  let sum: u32 = 0;
  for (let i2 = 0; i2 < count2; i2++) {
    sum = sum + bytes[i2];
  }
  for (let i2 = 14; i2 < count3; i2++) {
    sum = sum + bytes[i2];
  }
  const isText2 = sum <= 0 + Math.trunc(len / 32) || kinds < 8;
  const rows: Bytes = fnsN1At_U8s14s32(cpu, USUAL_CODES(), bitOf(isText2));
  let i2 = 0;
  for (const counts2 of [codes, codes2, codes3] as const) {
    if (counts2 === null) continue;
    const usual = rows.subarray(i2 * 14, i2 * 14 + 14);
    i2++;
    counts2.fill(1);
    const count5 = Math.min(counts2.length, 14);
    for (let i3 = 0; i3 < count5; i3++) {
      const it = usual[i3];
      counts2[i3] = it;
    }
  }
}

export function ladderStateSearch(
  cpu: D,
  ladderState: Pinned<LadderState>,
  tuning: Tuning,
  maxDistance: u32,
  search: Pinned<Search>,
  sequences: Pinned<Sequences>,
  repeats: Lasting<u32[]>,
): u32 {
  const history = search.history;
  const x = ladderState.parser;
  const briefBelow = search.attached !== null ? 12 : x === Parser.Linked ? 128 : x === Parser.LinkedWithRepeats ? 64 : 12;
  const isBrief = (history.start <= history.prefix.length ? history.prefix.subarray(history.start) : NOTHING).length < briefBelow;
  const old = ladderState.hasSearched;
  ladderState.hasSearched = true as boolean;
  let holds: boolean = !old;
  if (holds) {
    const x2: Pinned<EntropyHuffmanTable> | null = search.entropy.literals.current;
    holds = x2 !== null && search.entropy.literals.reuse === Reuse.Always;
  }
  const hasTables = holds;
  const period: u32 | null = ladderPeriod(cpu, history);
  if (hasTables || !(ladderState.hasCounts || isBrief || period !== null))
    ladderStateGuessCounts(
      cpu,
      ladderState,
      history.start <= history.prefix.length ? history.prefix.subarray(history.start) : NOTHING,
      hasTables ? search.entropy : null,
    );
  if (period !== null) {
    const offset = (period + OFFSET_VALUE_REPEATS) >>> 0;
    const len = ((history.prefix.length >>> 0) - history.start) >>> 0;
    sequencesPush(cpu, sequences, period, offset, (len - period) >>> 0);
    copyOver(repeats, 0, repeatsAfter(cpu, repeats, offset, true));
    return history.prefix.length >>> 0;
  }
  ladderState.hints.length = 0;
  const x2: Pinned<Candidates> | null = search.longMatches;
  const all: Lasting<Pinned<Candidates>[]> = x2 !== null ? [x2] : [];
  for (const part of all) {
    until: {
      const left: Lasting<Candidate[]> =
        part.position.index <= part.list.length ? subarray(part.list.room, part.position.index, part.list.length) : [];
      const end = history.prefix.length >>> 0;
      let at: u32 = history.start;
      let passed: u32 = part.position.passed;
      for (const hint of left) {
        const start = saturatingAddU32(at, Math.max(hint.literalLen - passed, 0));
        const x4 = at;
        const x3 = (hint.literalLen + hint.matchLen) >>> 0;
        const old2 = passed;
        passed = 0;
        at = saturatingAddU32(x4, (x3 - old2) >>> 0);
        if (!(start < end)) break until;
        const hint2: Lasting<u32[]> = [start, at, hint.offset];
        let result: Lasting<u32[]> | ThrownU32s3;
        try {
          result = pushWithinCapacity_U32s3(cpu, ladderState.hints, hint2);
        } catch (e) {
          if (!(e instanceof ThrownU32s3)) throw e;
          result = e;
        }
      }
    }
  }
  const x3: Pinned<MatchState> | null = search.attached;
  let x4: [Rungs, u32] | null;
  if (x3 !== null) {
    const f = (dictionary: Pinned<MatchState>): [Rungs, u32] | null => {
      const x5: Pinned<LadderState> | null = dictionary.ladder;
      if (x5 === null) return null;
      return [x5.ladder, (dictionary.window.next + x5.bias) >>> 0];
    };
    x4 = f(x3);
  } else {
    x4 = null;
  }
  const x6 = tuning.strategy;
  const search2 = pinned(
    new ZstdLadderSearch(
      history.prefix,
      history.start,
      (history.prefixIndex + ladderState.bias) >>> 0,
      history.older,
      x4,
      ladderState.hints.all(),
      maxDistance,
      Math.imul(4, tuning.targetLength) >>> 0,
      0 + Math.trunc(tuning.targetLength / 32),
      x6 === Strategy.TreeLazy2 ? 0x4000 : 0x400,
      isBrief ? Parser.Brief : ladderState.parser,
    ),
  );
  const counts = ladderState.counts;
  const lent = new Ref<Rungs>(ladderState.ladder);
  const result = ladderSearch_Sequence(cpu, lent, search2, counts, repeats, sequences.list);
  ladderState.ladder = lent.value;
  return result >>> 0;
}
