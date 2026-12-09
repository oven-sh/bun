// Made by tools/from-rust/bun.sh.
import { copyOver, int, subarray, u64, wrapU64 } from "dough";
import { Ref } from "../../rust/core.ts";
import { NOTHING } from "../../rust/bytes.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { Buf } from "../../rust/buf.ts";
import { Vec, filledFew, pinned } from "../../rust/vec.ts";
import { unboundedShlU64 } from "../../rust/integers.ts";
import type { Aim } from "../../rust/pointers.ts";
import { FIND_CHUNK_LEN, FIRST_INDEX, INDEX_MAX, MATCHES_WORD, OFFSET_VALUE_REPEATS } from "./constants.ts";
import { Candidate, Candidates, Finder, GearHash } from "./records.ts";
import { History, Input, LongDistance, MatchState, Position, Search, Sequences, Split, Strategy } from "./records-2.ts";
import { ThrownAllocError, ThrownCandidate, ThrownZstdDecoderErrorError, Window, ZstdDecoderErrorError } from "./records-3.ts";
import { GEAR_TABLE } from "./tables.ts";
import { fnsN1At_U64256 } from "./zstd-decoder-array.ts";
import { commonSuffix } from "./zstd-encoder-bytes.ts";
import { xxHash64Hash } from "./zstd-decoder-xxhash.ts";
import { repeatsAfter } from "./zstd-encoder-sequences.ts";
import {
  historyLocate,
  historyMatchLenAtIndex,
  historyMatchLenBeforeIn,
  historyPart,
  windowHistory,
  windowLowerIndices,
} from "./zstd-encoder-window.ts";
import { matchStateIndexUpTo, matchStateSearch } from "./zstd-encoder-matches.ts";
import { makeRoom_Candidate } from "./zstd-model-bun-zstd-encoder-vec.ts";
import { pushWithinCapacity_Candidate } from "./zstd-model-alloc-vec.ts";
import { tryZeroed_U32s2, tryZeroed_U8 } from "./zstd-model-bun-core-vec.ts";
import { sequencesPush } from "./zstd-model-bun-zstd-encoder-sequences.ts";

export function positionDefault(cpu: D): Position {
  return new Position(0, 0);
}

export function positionAdvance(cpu: D, position: Ref<Position>, list: Lasting<Candidate[]>, len: u32): void {
  let passed: u32 = (position.value.passed + len) >>> 0;
  for (;;) {
    const at = position.value.index;
    if (!(at < list.length)) break;
    const candidate = list[at];
    if (passed < (candidate.literalLen + candidate.matchLen) >>> 0) {
      position.value = position.value.withPassed(passed);
      return;
    }
    passed = (passed - ((candidate.literalLen + candidate.matchLen) >>> 0)) >>> 0;
    position.value = position.value.withIndex(position.value.index + 1);
    if (passed === 0) break;
  }
  position.value = position.value.withPassed(0);
}

export function candidatesDefault(cpu: D): Pinned<Candidates> {
  return pinned(new Candidates(new Vec<Candidate>(), 0, positionDefault(cpu)));
}

/** Makes room for those of `len` bytes. */
export function candidatesClearFor(cpu: D, candidates: Pinned<Candidates>, len: usize, parameters: LongDistance): void {
  candidates.limit = 0 + Math.trunc(len / parameters.minMatch);
  candidates.position = positionDefault(cpu);
  candidates.list.length = 0;
  makeRoom_Candidate(cpu, candidates.list, candidates.limit);
}

/** The next one, as far as it is within `left` bytes. The parts of a match have to have `min_match` bytes. */
export function candidatesTake(cpu: D, candidates: Pinned<Candidates>, left: u32, minMatch: u32): Candidate | null {
  if (!(candidates.position.index <= candidates.list.length)) return null;
  const from = candidates.position.index;
  if (!(candidates.list.length - from > 0)) return null;
  const from2 = from + 1;
  const rest: Lasting<Candidate[]> = subarray(candidates.list.room, from2, candidates.list.length);
  const whole = candidates.list.room[from];
  if (left >= (whole.literalLen + whole.matchLen) >>> 0) {
    candidates.position = candidates.position.withIndex(candidates.position.index + 1);
    return whole;
  }
  candidates.list.room[from] = candidates.list.room[from].withLiteralLen(Math.max(whole.literalLen - left, 0));
  let x: u32 | null;
  if (left >= whole.literalLen) {
    const len = left - whole.literalLen;
    x = len > 0 ? left - whole.literalLen : null;
  } else {
    x = null;
  }
  if (x === null) return null;
  const matchLen = x;
  candidates.list.room[from] = candidates.list.room[from].withMatchLen((candidates.list.room[from].matchLen - matchLen) >>> 0);
  if (candidates.list.room[from].matchLen < minMatch) {
    if (rest.length > 0) rest[0] = rest[0].withLiteralLen((rest[0].literalLen + candidates.list.room[from].matchLen) >>> 0);
    candidates.position = candidates.position.withIndex(candidates.position.index + 1);
  }
  return matchLen >= minMatch ? new Candidate(whole.offset, whole.literalLen, matchLen) : null;
}

/** Like [`MatchState::search`], which gets to search between the candidates. If they `are_given`, they can go beyond the history. */
export function candidatesSearch(
  cpu: D,
  candidates: Pinned<Candidates>,
  state: Pinned<MatchState>,
  search: Pinned<Search>,
  areGiven: boolean,
  sequences: Pinned<Sequences>,
  repeats: Lasting<u32[]>,
): u32 {
  const history = search.history;
  const end = history.prefix.length >>> 0;
  const isOptimal = state.tuning.strategy >= Strategy.Optimal;
  if (isOptimal && !areGiven) {
    const longMatches: Pinned<Candidates> | null = candidates;
    const search2 = pinned(new Search(search.history.copy(), search.attached, search.entropy, longMatches));
    const anchor = matchStateSearch(cpu, state, search2, sequences, repeats);
    const lent = new Ref<Position>(candidates.position);
    positionAdvance(
      cpu,
      lent,
      candidates.list.all(),
      (history.start <= history.prefix.length ? history.prefix.subarray(history.start) : NOTHING).length >>> 0,
    );
    candidates.position = lent.value;
    return anchor;
  }
  const part = (start: u32, end2: u32): Pinned<Search> =>
    pinned(new Search(historyPart(cpu, history, start, end2).moved(), search.attached, search.entropy, search.longMatches));
  let at: u32 = history.start;
  let passed: u32 = history.start;
  while (passed < end) {
    const candidate: Candidate | null = candidatesTake(cpu, candidates, (end - passed) >>> 0, state.tuning.minMatch);
    if (candidate === null) break;
    const start = (passed + candidate.literalLen) >>> 0;
    passed = (start + candidate.matchLen) >>> 0;
    const isKnown = candidate.offset <= start + history.older.length;
    if (isOptimal && isKnown && candidate.matchLen < 0x100) continue;
    matchStateIndexUpTo(cpu, state, history, at);
    const anchor = matchStateSearch(cpu, state, part(at, start), sequences, repeats);
    const offset = (candidate.offset + OFFSET_VALUE_REPEATS) >>> 0;
    copyOver(repeats, 0, repeatsAfter(cpu, repeats, offset, true));
    sequencesPush(cpu, sequences, (start - anchor) >>> 0, offset, candidate.matchLen);
    at = passed;
  }
  matchStateIndexUpTo(cpu, state, history, at);
  return matchStateSearch(cpu, state, part(at, end), sequences, repeats);
}

export function splitDefault(cpu: D): Split {
  return new Split(0, 0, 0);
}

export function newGearHash(cpu: D, parameters: LongDistance): GearHash {
  const shift = Math.max(Math.min(parameters.minMatch, 64) - parameters.hashRateLog, 0);
  return new GearHash(0xffffffffn, unboundedShlU64(wrapU64(wrapU64(1n << u64(parameters.hashRateLog)) - 1n), shift));
}

/** After how many of `bytes` it splits first. */
export function gearHashNextSplit(cpu: D, gearHash: Ref<GearHash>, bytes: Bytes): usize | null {
  "use inline";
  const table: Lasting<u64[]> = GEAR_TABLE();
  const value = (byte: u8): u64 => fnsN1At_U64256(cpu, table, byte);
  const length = bytes.length;
  const count = Math.trunc(length / 4);
  const rest = bytes.subarray(length - (length % 4));
  const groups: Bytes = bytes.subarray(0, count * 4);
  const rest2 = rest;
  const to = Math.trunc(groups.length / 4);
  for (let index = 0; index < to; index++) {
    const group = groups.subarray(index * 4, index * 4 + 4);
    const byte = group[0];
    const x: u64 = value(byte);
    const byte2 = group[1];
    const x2: u64 = value(byte2);
    const byte3 = group[2];
    const x3: u64 = value(byte3);
    const byte4 = group[3];
    const x4: u64 = value(byte4);
    const all: Lasting<u64[]> = [x, x2, x3, x4];
    for (let more = 0; more < 4; more++) {
      const value2 = all[more];
      gearHash.value = gearHash.value.withState(wrapU64(wrapU64(gearHash.value.state << 1n) + value2));
      if ((gearHash.value.state & gearHash.value.mask) === 0n) return index * 4 + more + 1;
    }
  }
  let found: usize | null = null;
  let count2 = 0;
  for (const item of rest2) {
    const value2: u64 = value(item);
    gearHash.value = gearHash.value.withState(wrapU64(wrapU64(gearHash.value.state << 1n) + value2));
    if ((gearHash.value.state & gearHash.value.mask) === 0n) {
      found = count2;
      break;
    }
    count2++;
  }
  const result: usize | null = found;
  if (result === null) return null;
  return bytes.length - rest2.length + result + 1;
}

/** Returns how many bytes it took, and after how many of them it split, until `ends` was full. */
export function gearHashFeed(cpu: D, gearHash: Ref<GearHash>, bytes: Bytes, ends: Lasting<u32[]>): [u32, usize] {
  "use noinline";
  let hash: GearHash = gearHash.value;
  let fed: usize = 0 as usize;
  let count: usize = 0 as usize;
  for (let i = 0; i < 64; i++) {
    const lent = new Ref<GearHash>(hash);
    const result = gearHashNextSplit(cpu, lent, fed <= bytes.length ? bytes.subarray(fed) : NOTHING);
    hash = lent.value;
    if (result === null) {
      fed = bytes.length;
      break;
    }
    fed += result;
    ends[i] = fed >>> 0;
    count++;
  }
  gearHash.value = hash;
  return [fed >>> 0, count];
}

export function newFinder(cpu: D, parameters: LongDistance, windowLog: u32): Pinned<Finder> {
  const x = new Window(FIRST_INDEX, FIRST_INDEX, FIRST_INDEX);
  let result: Pinned<Vec<u32>>;
  try {
    result = tryZeroed_U32s2(cpu, int(wrapU64(1n << u64(parameters.hashLog))));
  } catch (e) {
    if (!(e instanceof ThrownAllocError)) throw e;
    throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.MemoryAllocation);
  }
  let result2: Pinned<Buf>;
  try {
    result2 = tryZeroed_U8(cpu, int(wrapU64(1n << u64((parameters.hashLog - parameters.bucketLog) >>> 0))));
  } catch (e) {
    if (!(e instanceof ThrownAllocError)) throw e;
    throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.MemoryAllocation);
  }
  return pinned(new Finder(parameters, windowLog, x, result.moved(), result2.moved()));
}

export function finderMakeRoomFor(cpu: D, finder: Pinned<Finder>, len: usize): void {
  if (finder.window.next + len > INDEX_MAX) {
    const lent = new Ref<Window>(finder.window);
    const result = windowLowerIndices(cpu, lent, 0, finder.windowLog);
    finder.window = lent.value;
    const to = Math.trunc(finder.entries.length / 2);
    for (let i = 0; i < to; i++) {
      finder.entries.room[i * 2] = Math.max(finder.entries.room[i * 2] - result, 0);
    }
    return;
  }
}

/** For the `len` bytes at `start` of the segment, which are next, unless it `is_abandoned` on the way. */
export function finderFind_Fn(
  cpu: D,
  finder: Pinned<Finder>,
  input: Input,
  start: usize,
  len: usize,
  candidates: Pinned<Candidates>,
  isAbandoned: () => boolean,
): void {
  let unmatched: u32 = 0;
  const end = start + len;
  for (let chunkStart = start; chunkStart < end; chunkStart += FIND_CHUNK_LEN) {
    if (isAbandoned()) break;
    const chunkLen = Math.min(FIND_CHUNK_LEN, start + len - chunkStart);
    finderMakeRoomFor(cpu, finder, chunkLen);
    const chunkEnd = (finder.window.next + chunkLen) >>> 0;
    const lowest = Math.max(chunkEnd - ((1 << finder.windowLog) >>> 0), 0);
    finder.window = finder.window.withOlderStart(Math.max(finder.window.olderStart, Math.min(lowest, finder.window.next)));
    finder.window = finder.window.withPrefixStart(Math.max(finder.window.prefixStart, finder.window.olderStart));
    const lowest2 = Math.max(lowest, finder.window.olderStart);
    const first = candidates.list.length;
    if (first < candidates.limit) {
      const history = windowHistory(cpu, finder.window, input, chunkStart, chunkLen);
      const left = finderFindIn(cpu, finder, history, lowest2, candidates);
      if (first < candidates.list.length) {
        candidates.list.room[first] = candidates.list.room[first].withLiteralLen(
          (candidates.list.room[first].literalLen + unmatched) >>> 0,
        );
        unmatched = left;
      } else {
        unmatched = (unmatched + left) >>> 0;
      }
    }
    finder.window = finder.window.withNext(chunkEnd);
    finder.window = finder.window.withOlderStart(Math.max(finder.window.olderStart, lowest2));
    finder.window = finder.window.withPrefixStart(Math.max(finder.window.prefixStart, finder.window.olderStart));
  }
}

export function finderInsert(cpu: D, finder: Pinned<Finder>, bucket: usize, entry: [u32, u32]): void {
  const bucketLog = finder.parameters.bucketLog;
  if (bucket < finder.oldest.length) {
    const to = Math.trunc(finder.entries.length / 2);
    const at = int(wrapU64(u64(bucket) << u64(bucketLog))) + finder.oldest.room[bucket];
    if (at < to) {
      const group: [u32, u32] = entry;
      finder.entries.room[at * 2] = group[0];
      finder.entries.room[at * 2 + 1] = group[1];
      finder.oldest.room[bucket] = (finder.oldest.room[bucket] + 1) & (((1 << bucketLog) >>> 0) - 1) & 255;
      return;
    }
  }
}

/** The index of the longest match, and its lengths before and from `split`. */
export function finderBestMatch(
  cpu: D,
  finder: Pinned<Finder>,
  history: Pinned<History>,
  lowest: u32,
  anchor: u32,
  split: Split,
): [u32, u32, u32] | null {
  const bucketLog = finder.parameters.bucketLog;
  const from = int(wrapU64(u64(split.bucket) << u64(bucketLog)));
  const to = int(wrapU64(u64(split.bucket + 1) << u64(bucketLog)));
  let best: [u32, u32, u32] | null = null as [u32, u32, u32] | null;
  let bestLen: u32 = 0;
  const to2 = Math.trunc(finder.entries.length / 2);
  if (!(from <= to && to <= to2)) return null;
  for (let i = from; i < to; i++) {
    const index = finder.entries.room[i * 2];
    const checksum = finder.entries.room[i * 2 + 1];
    if (checksum !== split.checksum) continue;
    if (index <= lowest) continue;
    const after = historyMatchLenAtIndex(cpu, history, split.start, index, 0);
    if (after < finder.parameters.minMatch) continue;
    const max = Math.min((split.start - anchor) >>> 0, (index - lowest) >>> 0);
    const x: [Bytes, u32] = historyLocate(cpu, history, index);
    const run: Bytes = x[0];
    const at = x[1];
    let before: u32 = historyMatchLenBeforeIn(cpu, history, split.start, run, at, max);
    if ((index - before) >>> 0 === history.prefixIndex) {
      const to3 = (split.start - before) >>> 0;
      if (!(anchor <= to3 && to3 <= history.prefix.length)) return null;
      before = (before + (commonSuffix(cpu, history.prefix.subarray(anchor, to3), history.older) >>> 0)) >>> 0;
    }
    if ((before + after) >>> 0 > bestLen) {
      bestLen = (before + after) >>> 0;
      best = [index, before, after];
      if (bestLen === ((history.prefix.length >>> 0) - anchor) >>> 0) break;
    }
  }
  return best;
}

/** Returns how many bytes follow the last match. */
export function finderFindIn(cpu: D, finder: Pinned<Finder>, history: Pinned<History>, lowest: u32, candidates: Pinned<Candidates>): u32 {
  const minMatch = finder.parameters.minMatch;
  const bucketMask = finder.oldest.length - 1;
  const bytes = (start: u32, end: u32): Bytes | null =>
    start <= end && end <= history.prefix.length ? history.prefix.subarray(start, end) : null;
  const limit = Math.max((history.prefix.length >>> 0) - MATCHES_WORD, 0);
  let hash: GearHash = newGearHash(cpu, finder.parameters);
  const ends: Lasting<u32[]> = filledFew<u32>(64, 0);
  const splits: Lasting<Split[]> = filledFew<Split>(64, splitDefault(cpu));
  let anchor: u32 = history.start;
  let at: u32 = (anchor + minMatch) >>> 0;
  while (at < limit) {
    const lent = new Ref<GearHash>(hash);
    const result = gearHashFeed(cpu, lent, bytes(at, limit) ?? NOTHING, ends);
    hash = lent.value;
    const fed = result[0];
    const count = result[1];
    const count2 = Math.min(64, count);
    for (let i = 0; i < count2; i++) {
      const end = ends[i];
      const end2 = (at + end) >>> 0;
      const hash2: u64 = xxHash64Hash(cpu, bytes((end2 - minMatch) >>> 0, end2) ?? NOTHING);
      splits[i] = new Split((end2 - minMatch) >>> 0, int(hash2 & u64(bucketMask)), int(hash2 >> 32n));
    }
    at = (at + fed) >>> 0;
    const count3 = Math.min(64, count);
    for (let i = 0; i < count3; i++) {
      const split = splits[i];
      const index = (history.prefixIndex + split.start) >>> 0;
      const x: [u32, u32, u32] | null | undefined =
        split.start >= anchor ? finderBestMatch(cpu, finder, history, lowest, anchor, split) : undefined;
      const found: [u32, u32, u32] | null = x !== undefined ? x : null;
      finderInsert(cpu, finder, split.bucket, [index, split.checksum]);
      if (found === null) continue;
      const earlier = found[0];
      const before = found[1];
      const after = found[2];
      const candidate: Candidate = new Candidate(
        (index - earlier) >>> 0,
        (((split.start - before) >>> 0) - anchor) >>> 0,
        (before + after) >>> 0,
      );
      let result2: Aim<Candidate> | ThrownCandidate;
      try {
        result2 = pushWithinCapacity_Candidate(cpu, candidates.list, candidate);
      } catch (e) {
        if (!(e instanceof ThrownCandidate)) throw e;
        result2 = e;
      }
      anchor = (split.start + after) >>> 0;
      if (anchor > at) {
        at = anchor;
        break;
      }
    }
  }
  return ((history.prefix.length >>> 0) - anchor) >>> 0;
}
