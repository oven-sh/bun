// Made by tools/from-rust/bun.sh.
import { int, u64 } from "dough";
import { wrappingSub } from "../../rust/core.ts";
import { NOTHING } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { pinned } from "../../rust/vec.ts";
import { AtLeast10, AtLeast8, Bounds } from "./records.ts";
import { History, MatchesProgress, Near, Sequences } from "./records-2.ts";
import { matchesProgressFinish } from "./zstd-encoder-matches.ts";
import {
  atLeastWord_10,
  atLeastWord_8,
  matchesAt_10FalseFn,
  matchesAt_10TrueFn,
  matchesAt_8FalseFn,
  matchesAt_8TrueFn,
  u32At,
} from "./zstd-model-bun-zstd-encoder-bytes.ts";
import { matchLenIn } from "./zstd-model-bun-zstd-encoder-window.ts";

/** Returns where the last match ends that `search` has found. */
export function nearSearch_OptionU32Fn(
  cpu: D,
  all: Pinned<History>,
  bounds: Bounds,
  sequences: Pinned<Sequences>,
  repeats: Lasting<u32[]>,
  search: (a: Pinned<Near>, b: Pinned<MatchesProgress>) => u32 | null,
): u32 {
  const lowest = Math.max(bounds.prefixStart, Math.max(((all.prefixIndex + (all.prefix.length >>> 0)) >>> 0) - bounds.maxDistance, 0));
  const start = (lowest - all.prefixIndex) >>> 0;
  const history = pinned(
    new History(
      start <= all.prefix.length ? all.prefix.subarray(start) : NOTHING,
      lowest,
      all.older,
      Math.max((all.start - start) >>> 0, 1),
    ),
  );
  const first = (history.prefixIndex + history.start) >>> 0;
  const maxOffset = (first - Math.max(bounds.prefixStart, Math.max(first - bounds.maxDistance, 0))) >>> 0;
  const all2: Lasting<u32[]> = repeats.slice();
  const offset = all2[0];
  const x = offset > maxOffset ? 0 : offset;
  const offset2 = all2[1];
  const x2 = offset2 > maxOffset ? 0 : offset2;
  const progress = pinned(new MatchesProgress(sequences, (all.start - start) >>> 0, x, x2));
  const all3 = pinned(all.copy());
  const near = pinned(new Near(history.copy(), all3.copy(), start));
  search(near, progress);
  return (start + matchesProgressFinish(cpu, progress, repeats, maxOffset)) >>> 0;
}

/** For a search of `chunks`, which are its prefix. */
export function nearHistoryOf_Any10(cpu: D, near: Pinned<Near>, chunks: AtLeast10): Pinned<History> {
  "use inline";
  return pinned(new History(chunks.bytes, near.history.prefixIndex, near.history.older, near.history.start));
}

/** For a search of `chunks`, which are its prefix. */
export function nearHistoryOf_Any8(cpu: D, near: Pinned<Near>, chunks: AtLeast8): Pinned<History> {
  "use inline";
  return pinned(new History(chunks.bytes, near.history.prefixIndex, near.history.older, near.history.start));
}

/** For a search of `chunks`, which are its prefix. */
export function nearHistoryOf_MostlyNear10(cpu: D, near: Pinned<Near>, chunks: AtLeast10): Pinned<History> {
  "use inline";
  return pinned(new History(chunks.bytes, near.history.prefixIndex, near.history.older, near.history.start));
}

/** For a search of `chunks`, which are its prefix. */
export function nearHistoryOf_Positions10(cpu: D, near: Pinned<Near>, chunks: AtLeast10): Pinned<History> {
  "use inline";
  return pinned(new History(chunks.bytes, 0, near.history.older, near.history.start));
}

/** For a search of `chunks`, which are its prefix. */
export function nearHistoryOf_Positions8(cpu: D, near: Pinned<Near>, chunks: AtLeast8): Pinned<History> {
  "use inline";
  return pinned(new History(chunks.bytes, 0, near.history.older, near.history.start));
}

/** Whether `is_match` holds for the word at `at`, which is what an entry leads to. */
export function nearMatchesAt_Any10Fn(
  cpu: D,
  history: Pinned<History>,
  chunks: AtLeast10,
  at: usize,
  isMatch: (a: u64) => boolean,
): boolean {
  "use inline";
  const isUsed = (): boolean => (history.prefixIndex + (at >>> 0)) >>> 0 !== 0;
  return matchesAt_10TrueFn(cpu, chunks, at, isMatch) && isUsed();
}

/** Whether `is_match` holds for the word at `at`, which is what an entry leads to. */
export function nearMatchesAt_Any8Fn(cpu: D, history: Pinned<History>, chunks: AtLeast8, at: usize, isMatch: (a: u64) => boolean): boolean {
  "use inline";
  const isUsed = (): boolean => (history.prefixIndex + (at >>> 0)) >>> 0 !== 0;
  return matchesAt_8TrueFn(cpu, chunks, at, isMatch) && isUsed();
}

/** Whether `is_match` holds for the word at `at`, which is what an entry leads to. */
export function nearMatchesAt_MostlyNear10Fn(
  cpu: D,
  history: Pinned<History>,
  chunks: AtLeast10,
  at: usize,
  isMatch: (a: u64) => boolean,
): boolean {
  "use inline";
  return matchesAt_10FalseFn(cpu, chunks, at, isMatch);
}

/** Whether `is_match` holds for the word at `at`, which is what an entry leads to. */
export function nearMatchesAt_Positions10Fn(
  cpu: D,
  history: Pinned<History>,
  chunks: AtLeast10,
  at: usize,
  isMatch: (a: u64) => boolean,
): boolean {
  "use inline";
  const isUsed = (): boolean => (history.prefixIndex + (at >>> 0)) >>> 0 !== 0;
  return matchesAt_10FalseFn(cpu, chunks, at, isMatch) && isUsed();
}

/** Whether `is_match` holds for the word at `at`, which is what an entry leads to. */
export function nearMatchesAt_Positions8Fn(
  cpu: D,
  history: Pinned<History>,
  chunks: AtLeast8,
  at: usize,
  isMatch: (a: u64) => boolean,
): boolean {
  "use inline";
  const isUsed = (): boolean => (history.prefixIndex + (at >>> 0)) >>> 0 !== 0;
  return matchesAt_8FalseFn(cpu, chunks, at, isMatch) && isUsed();
}

/** Whether the recent offsets lead to something near from `at` on. The second one may be missing. */
export function nearHasRepeats(cpu: D, progress: Pinned<MatchesProgress>, at: u32): boolean {
  "use inline";
  return (progress.recent - 1) >>> 0 < at && progress.second <= at;
}

/** Whether `value` is `offset` bytes before `at` of the near `chunks`. */
export function nearHasBefore_False10(cpu: D, near: Pinned<Near>, chunks: AtLeast10, at: usize, offset: usize, value: u32): boolean | null {
  "use inline";
  const back = ((((at >>> 0) + near.start) >>> 0) - (offset >>> 0)) >>> 0;
  return offset !== 0 && u32At(cpu, near.all.prefix, back) === value;
}

/** Whether `value` is `offset` bytes before `at` of the near `chunks`. */
export function nearHasBefore_False8(cpu: D, near: Pinned<Near>, chunks: AtLeast8, at: usize, offset: usize, value: u32): boolean | null {
  "use inline";
  const back = ((((at >>> 0) + near.start) >>> 0) - (offset >>> 0)) >>> 0;
  return offset !== 0 && u32At(cpu, near.all.prefix, back) === value;
}

/** Whether `value` is `offset` bytes before `at` of the near `chunks`. */
export function nearHasBefore_True10(cpu: D, near: Pinned<Near>, chunks: AtLeast10, at: usize, offset: usize, value: u32): boolean | null {
  "use inline";
  const found: u64 | null = atLeastWord_10(cpu, chunks, wrappingSub(at, offset));
  if (found === null) {
  }
  if (found === null) return null;
  return int(found & 0xffffffffn) === value;
}

/** Whether `value` is `offset` bytes before `at` of the near `chunks`. */
export function nearHasBefore_True8(cpu: D, near: Pinned<Near>, chunks: AtLeast8, at: usize, offset: usize, value: u32): boolean | null {
  "use inline";
  const found: u64 | null = atLeastWord_8(cpu, chunks, wrappingSub(at, offset));
  if (found === null) {
  }
  if (found === null) return null;
  return int(found & 0xffffffffn) === value;
}

/** The history for matches at recent offsets, and where `at` of the near one is in it. */
export function nearForRepeats_False(cpu: D, near: Pinned<Near>, near2: Pinned<History>, at: u32): [Pinned<History>, u32] {
  "use inline";
  return [pinned(near.all.copy()), (at + near.start) >>> 0];
}

/** The history for matches at recent offsets, and where `at` of the near one is in it. */
export function nearForRepeats_True(cpu: D, near: Pinned<Near>, near2: Pinned<History>, at: u32): [Pinned<History>, u32] {
  "use inline";
  return [pinned(near2.copy()), at];
}

export function nearRepeatLen_False(cpu: D, near: Pinned<Near>, near2: Pinned<History>, at: u32, offset: u32): u32 {
  "use inline";
  const x: [Pinned<History>, u32] = nearForRepeats_False(cpu, near, near2, at);
  const history = pinned(x[0].copy());
  const at6 = x[1];
  return (4 + matchLenIn(cpu, history, (at6 + 4) >>> 0, history.prefix, (((at6 + 4) >>> 0) - offset) >>> 0)) >>> 0;
}

export function nearRepeatLen_True(cpu: D, near: Pinned<Near>, near2: Pinned<History>, at: u32, offset: u32): u32 {
  "use inline";
  const x: [Pinned<History>, u32] = nearForRepeats_True(cpu, near, near2, at);
  const history = pinned(x[0].copy());
  const at6 = x[1];
  return (4 + matchLenIn(cpu, history, (at6 + 4) >>> 0, history.prefix, (((at6 + 4) >>> 0) - offset) >>> 0)) >>> 0;
}
