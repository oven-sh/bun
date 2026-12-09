// Made by tools/from-rust/bun.sh.
import { int, load64, u64 } from "dough";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { pinned } from "../../rust/vec.ts";
import { oneOf } from "../../rust/pointers.ts";
import type { One } from "../../rust/pointers.ts";
import { OFFSET_VALUE_FIRST_REPEAT, OFFSET_VALUE_REPEATS, ZSTD_ENCODER_MATCHES_FAST_SCAN_PREFIX_STEP_GROWS_AFTER } from "./constants.ts";
import { AtLeast10, FastSearcher } from "./records.ts";
import { History, MatchesProgress, Near } from "./records-2.ts";
import { newAtLeast_10 } from "./zstd-encoder-bytes.ts";
import {
  nearForRepeats_False,
  nearForRepeats_True,
  nearHasBefore_False10,
  nearHasBefore_True10,
  nearHasRepeats,
  nearHistoryOf_Any10,
  nearHistoryOf_MostlyNear10,
  nearMatchesAt_Any10Fn,
  nearMatchesAt_MostlyNear10Fn,
  nearRepeatLen_False,
  nearRepeatLen_True,
} from "./zstd-encoder-matches-near.ts";
import { historyMatchLenBeforeIn } from "./zstd-encoder-window.ts";
import { matchesProgressNoteOffset, matchesProgressStore, matchesProgressSwapOffsets } from "./zstd-encoder-matches.ts";
import { atLeastChunk_10, atLeastWord_10 } from "./zstd-model-bun-zstd-encoder-bytes.ts";
import { matchLenIn } from "./zstd-model-bun-zstd-encoder-window.ts";
import { hasherHash } from "./zstd-model-bun-zstd-encoder-matches.ts";

/** Unless it [`HAS_REPEATS`](Near::has_repeats) from the start, it returns where it does. */
export function fastSearcherScanPrefix_AnyFalse(
  cpu: D,
  fastSearcher: Pinned<FastSearcher>,
  near: Pinned<Near>,
  start: u32,
  progress: Pinned<MatchesProgress>,
): u32 | null {
  "use inline";
  const x: AtLeast10 | null = newAtLeast_10(cpu, near.history.prefix);
  if (x === null) return null;
  fastSearcher.history.become(nearHistoryOf_Any10(cpu, near, x));
  const history = fastSearcher.history;
  const index = (at: usize): u32 => (history.prefixIndex + (at >>> 0)) >>> 0;
  const position = (entry: One<u32>): usize => (entry[0] - history.prefixIndex) >>> 0;
  const hasAt = (at: usize, value: u32): boolean =>
    nearMatchesAt_Any10Fn(cpu, history, x, at, (it: u64): boolean => int(it & 0xffffffffn) === value);
  const hasBefore = (at: usize, offset: usize, value: u32): boolean | null => nearHasBefore_False10(cpu, near, x, at, offset, value);
  const recent = progress.recent;
  let at: usize = start as usize;
  let recent2: usize = recent as usize;
  for (;;) {
    let step: usize = fastSearcher.step + 1;
    let nextStep: usize = at + ZSTD_ENCODER_MATCHES_FAST_SCAN_PREFIX_STEP_GROWS_AFTER;
    let ahead: usize = at + step;
    const found: Bytes | null = atLeastChunk_10(cpu, x, at);
    if (found === null) {
    }
    if (found === null) return null;
    let word: u64 = load64(found, 0);
    const at6 = hasherHash(cpu, fastSearcher.hasher, word);
    const found2: One<u32> | null = at6 < fastSearcher.table.length ? oneOf<u32>(fastSearcher.table, at6) : null;
    if (found2 === null) {
    }
    if (found2 === null) return null;
    let entry: One<u32> = found2;
    const at7 = hasherHash(cpu, fastSearcher.hasher, load64(found, 1));
    const found3: One<u32> | null = at7 < fastSearcher.table.length ? oneOf<u32>(fastSearcher.table, at7) : null;
    if (found3 === null) {
    }
    if (found3 === null) return null;
    let nextEntry: One<u32> = found3;
    const to = entry;
    let candidate: usize = position(to);
    let searched: usize;
    let repeats: boolean;
    for (;;) {
      const found4: Bytes | null = atLeastChunk_10(cpu, x, ahead);
      if (found4 === null) {
      }
      if (found4 === null) return null;
      const aheadWord: u64 = load64(found4, 0);
      const x2: boolean | null = hasBefore(ahead, recent2, int(aheadWord & 0xffffffffn));
      if (x2 === null) return null;
      const to2 = entry;
      to2[0] = index(at);
      if (x2) {
        const to3 = nextEntry;
        to3[0] = index(at + 1);
        searched = at;
        repeats = true;
        break;
      }
      if (hasAt(candidate, int(word & 0xffffffffn))) {
        const to3 = nextEntry;
        to3[0] = index(at + 1);
        searched = at;
        repeats = false;
        break;
      }
      const to3 = nextEntry;
      candidate = position(to3);
      const at8 = hasherHash(cpu, fastSearcher.hasher, aheadWord);
      const found5: One<u32> | null = at8 < fastSearcher.table.length ? oneOf<u32>(fastSearcher.table, at8) : null;
      if (found5 === null) {
      }
      if (found5 === null) return null;
      entry = found5;
      const to4 = nextEntry;
      to4[0] = index(at + 1);
      if (hasAt(candidate, int((word >> 8n) & 0xffffffffn))) {
        if (step <= 4) {
          const to5 = entry;
          to5[0] = index(ahead);
        }
        searched = at + 1;
        repeats = false;
        break;
      }
      const to5 = entry;
      candidate = position(to5);
      const at9 = hasherHash(cpu, fastSearcher.hasher, load64(found4, 1));
      const found6: One<u32> | null = at9 < fastSearcher.table.length ? oneOf<u32>(fastSearcher.table, at9) : null;
      if (found6 === null) {
      }
      if (found6 === null) return null;
      nextEntry = found6;
      at = ahead;
      word = aheadWord;
      ahead += step;
      if (ahead >= nextStep) {
        step++;
        nextStep += ZSTD_ENCODER_MATCHES_FAST_SCAN_PREFIX_STEP_GROWS_AFTER;
      }
    }
    if (repeats) {
      const found4 = ahead >>> 0;
      const offset = recent2 >>> 0;
      const x2: [Pinned<History>, u32] = nearForRepeats_False(cpu, near, history, found4);
      const all = pinned(x2[0].copy());
      const at8 = x2[1];
      const before = historyMatchLenBeforeIn(cpu, all, at8, all.prefix, (at8 - offset) >>> 0, 1);
      const end = (found4 + nearRepeatLen_False(cpu, near, history, found4, offset)) >>> 0;
      matchesProgressStore(cpu, progress, OFFSET_VALUE_FIRST_REPEAT, [(found4 - before) >>> 0, end]);
    } else {
      const found4 = searched >>> 0;
      const earlier = candidate >>> 0;
      const max = Math.min(earlier, (found4 - progress.anchor) >>> 0);
      const before = historyMatchLenBeforeIn(cpu, history, found4, history.prefix, earlier, max);
      const end = (((found4 + 4) >>> 0) + matchLenIn(cpu, history, (found4 + 4) >>> 0, history.prefix, (earlier + 4) >>> 0)) >>> 0;
      const offset = (found4 - earlier) >>> 0;
      matchesProgressNoteOffset(cpu, progress, offset);
      matchesProgressStore(cpu, progress, (offset + OFFSET_VALUE_REPEATS) >>> 0, [(found4 - before) >>> 0, end]);
      recent2 = offset as usize;
    }
    at = progress.anchor;
    const found4: u64 | null = atLeastWord_10(cpu, x, at);
    if (found4 === null) {
    }
    if (found4 === null) return null;
    let word2: u64 = found4 as u64;
    const all: Lasting<usize[]> = [searched + 2, at - 2];
    for (const inside of all) {
      const found5: u64 | null = atLeastWord_10(cpu, x, inside);
      if (found5 === null) {
      }
      if (found5 === null) return null;
      const at8 = hasherHash(cpu, fastSearcher.hasher, found5);
      const found6: One<u32> | null = at8 < fastSearcher.table.length ? oneOf<u32>(fastSearcher.table, at8) : null;
      if (found6 === null) {
      }
      if (found6 === null) return null;
      found6[0] = index(inside);
    }
    for (;;) {
      let holds: boolean = progress.second !== 0;
      if (holds) {
        const x2: boolean | null = hasBefore(at, progress.second, int(word2 & 0xffffffffn));
        if (x2 === null) return null;
        holds = x2;
      }
      if (!holds) break;
      const len = nearRepeatLen_False(cpu, near, history, at >>> 0, progress.second);
      matchesProgressSwapOffsets(cpu, progress);
      const at8 = hasherHash(cpu, fastSearcher.hasher, word2);
      const found5: One<u32> | null = at8 < fastSearcher.table.length ? oneOf<u32>(fastSearcher.table, at8) : null;
      if (found5 === null) {
      }
      if (found5 === null) return null;
      found5[0] = index(at);
      matchesProgressStore(cpu, progress, OFFSET_VALUE_FIRST_REPEAT, [at >>> 0, ((at >>> 0) + len) >>> 0]);
      at = progress.anchor;
      recent2 = progress.recent;
      const found6: u64 | null = atLeastWord_10(cpu, x, at);
      if (found6 === null) {
      }
      if (found6 === null) return null;
      word2 = found6;
    }
    if (nearHasRepeats(cpu, progress, at >>> 0)) return at >>> 0;
  }
}

/** Unless it [`HAS_REPEATS`](Near::has_repeats) from the start, it returns where it does. */
export function fastSearcherScanPrefix_AnyTrue(
  cpu: D,
  fastSearcher: Pinned<FastSearcher>,
  near: Pinned<Near>,
  start: u32,
  progress: Pinned<MatchesProgress>,
): u32 | null {
  "use inline";
  const x: AtLeast10 | null = newAtLeast_10(cpu, near.history.prefix);
  if (x === null) return null;
  fastSearcher.history.become(nearHistoryOf_Any10(cpu, near, x));
  const history = fastSearcher.history;
  const index = (at: usize): u32 => (history.prefixIndex + (at >>> 0)) >>> 0;
  const position = (entry: One<u32>): usize => (entry[0] - history.prefixIndex) >>> 0;
  const hasAt = (at: usize, value: u32): boolean =>
    nearMatchesAt_Any10Fn(cpu, history, x, at, (it: u64): boolean => int(it & 0xffffffffn) === value);
  const hasBefore = (at: usize, offset: usize, value: u32): boolean | null => nearHasBefore_True10(cpu, near, x, at, offset, value);
  const recent = progress.recent;
  let at: usize = start as usize;
  let recent2: usize = recent as usize;
  for (;;) {
    let step: usize = fastSearcher.step + 1;
    let nextStep: usize = at + ZSTD_ENCODER_MATCHES_FAST_SCAN_PREFIX_STEP_GROWS_AFTER;
    let ahead: usize = at + step;
    const found: Bytes | null = atLeastChunk_10(cpu, x, at);
    if (found === null) {
    }
    if (found === null) return null;
    let word: u64 = load64(found, 0);
    const at6 = hasherHash(cpu, fastSearcher.hasher, word);
    const found2: One<u32> | null = at6 < fastSearcher.table.length ? oneOf<u32>(fastSearcher.table, at6) : null;
    if (found2 === null) {
    }
    if (found2 === null) return null;
    let entry: One<u32> = found2;
    const at7 = hasherHash(cpu, fastSearcher.hasher, load64(found, 1));
    const found3: One<u32> | null = at7 < fastSearcher.table.length ? oneOf<u32>(fastSearcher.table, at7) : null;
    if (found3 === null) {
    }
    if (found3 === null) return null;
    let nextEntry: One<u32> = found3;
    const to = entry;
    let candidate: usize = position(to);
    let searched: usize;
    let repeats: boolean;
    for (;;) {
      const found4: Bytes | null = atLeastChunk_10(cpu, x, ahead);
      if (found4 === null) {
      }
      if (found4 === null) return null;
      const aheadWord: u64 = load64(found4, 0);
      const x2: boolean | null = hasBefore(ahead, recent2, int(aheadWord & 0xffffffffn));
      if (x2 === null) return null;
      const to2 = entry;
      to2[0] = index(at);
      if (x2) {
        const to3 = nextEntry;
        to3[0] = index(at + 1);
        searched = at;
        repeats = true;
        break;
      }
      if (hasAt(candidate, int(word & 0xffffffffn))) {
        const to3 = nextEntry;
        to3[0] = index(at + 1);
        searched = at;
        repeats = false;
        break;
      }
      const to3 = nextEntry;
      candidate = position(to3);
      const at8 = hasherHash(cpu, fastSearcher.hasher, aheadWord);
      const found5: One<u32> | null = at8 < fastSearcher.table.length ? oneOf<u32>(fastSearcher.table, at8) : null;
      if (found5 === null) {
      }
      if (found5 === null) return null;
      entry = found5;
      const to4 = nextEntry;
      to4[0] = index(at + 1);
      if (hasAt(candidate, int((word >> 8n) & 0xffffffffn))) {
        if (step <= 4) {
          const to5 = entry;
          to5[0] = index(ahead);
        }
        searched = at + 1;
        repeats = false;
        break;
      }
      const to5 = entry;
      candidate = position(to5);
      const at9 = hasherHash(cpu, fastSearcher.hasher, load64(found4, 1));
      const found6: One<u32> | null = at9 < fastSearcher.table.length ? oneOf<u32>(fastSearcher.table, at9) : null;
      if (found6 === null) {
      }
      if (found6 === null) return null;
      nextEntry = found6;
      at = ahead;
      word = aheadWord;
      ahead += step;
      if (ahead >= nextStep) {
        step++;
        nextStep += ZSTD_ENCODER_MATCHES_FAST_SCAN_PREFIX_STEP_GROWS_AFTER;
      }
    }
    if (repeats) {
      const found4 = ahead >>> 0;
      const offset = recent2 >>> 0;
      const x2: [Pinned<History>, u32] = nearForRepeats_True(cpu, near, history, found4);
      const all = pinned(x2[0].copy());
      const at8 = x2[1];
      const before = historyMatchLenBeforeIn(cpu, all, at8, all.prefix, (at8 - offset) >>> 0, 1);
      const end = (found4 + nearRepeatLen_True(cpu, near, history, found4, offset)) >>> 0;
      matchesProgressStore(cpu, progress, OFFSET_VALUE_FIRST_REPEAT, [(found4 - before) >>> 0, end]);
    } else {
      const found4 = searched >>> 0;
      const earlier = candidate >>> 0;
      const max = Math.min(earlier, (found4 - progress.anchor) >>> 0);
      const before = historyMatchLenBeforeIn(cpu, history, found4, history.prefix, earlier, max);
      const end = (((found4 + 4) >>> 0) + matchLenIn(cpu, history, (found4 + 4) >>> 0, history.prefix, (earlier + 4) >>> 0)) >>> 0;
      const offset = (found4 - earlier) >>> 0;
      matchesProgressNoteOffset(cpu, progress, offset);
      matchesProgressStore(cpu, progress, (offset + OFFSET_VALUE_REPEATS) >>> 0, [(found4 - before) >>> 0, end]);
      recent2 = offset as usize;
    }
    at = progress.anchor;
    const found4: u64 | null = atLeastWord_10(cpu, x, at);
    if (found4 === null) {
    }
    if (found4 === null) return null;
    let word2: u64 = found4 as u64;
    const all: Lasting<usize[]> = [searched + 2, at - 2];
    for (const inside of all) {
      const found5: u64 | null = atLeastWord_10(cpu, x, inside);
      if (found5 === null) {
      }
      if (found5 === null) return null;
      const at8 = hasherHash(cpu, fastSearcher.hasher, found5);
      const found6: One<u32> | null = at8 < fastSearcher.table.length ? oneOf<u32>(fastSearcher.table, at8) : null;
      if (found6 === null) {
      }
      if (found6 === null) return null;
      found6[0] = index(inside);
    }
    for (;;) {
      let holds: boolean = progress.second !== 0;
      if (holds) {
        const x2: boolean | null = hasBefore(at, progress.second, int(word2 & 0xffffffffn));
        if (x2 === null) return null;
        holds = x2;
      }
      if (!holds) break;
      const len = nearRepeatLen_True(cpu, near, history, at >>> 0, progress.second);
      matchesProgressSwapOffsets(cpu, progress);
      const at8 = hasherHash(cpu, fastSearcher.hasher, word2);
      const found5: One<u32> | null = at8 < fastSearcher.table.length ? oneOf<u32>(fastSearcher.table, at8) : null;
      if (found5 === null) {
      }
      if (found5 === null) return null;
      found5[0] = index(at);
      matchesProgressStore(cpu, progress, OFFSET_VALUE_FIRST_REPEAT, [at >>> 0, ((at >>> 0) + len) >>> 0]);
      at = progress.anchor;
      recent2 = progress.recent;
      const found6: u64 | null = atLeastWord_10(cpu, x, at);
      if (found6 === null) {
      }
      if (found6 === null) return null;
      word2 = found6;
    }
  }
}

/** Unless it [`HAS_REPEATS`](Near::has_repeats) from the start, it returns where it does. */
export function fastSearcherScanPrefix_MostlyNearTrue(
  cpu: D,
  fastSearcher: Pinned<FastSearcher>,
  near: Pinned<Near>,
  start: u32,
  progress: Pinned<MatchesProgress>,
): u32 | null {
  "use inline";
  const x: AtLeast10 | null = newAtLeast_10(cpu, near.history.prefix);
  if (x === null) return null;
  fastSearcher.history.become(nearHistoryOf_MostlyNear10(cpu, near, x));
  const history = fastSearcher.history;
  const index = (at: usize): u32 => (history.prefixIndex + (at >>> 0)) >>> 0;
  const position = (entry: One<u32>): usize => (entry[0] - history.prefixIndex) >>> 0;
  const hasAt = (at: usize, value: u32): boolean =>
    nearMatchesAt_MostlyNear10Fn(cpu, history, x, at, (it: u64): boolean => int(it & 0xffffffffn) === value);
  const hasBefore = (at: usize, offset: usize, value: u32): boolean | null => nearHasBefore_True10(cpu, near, x, at, offset, value);
  const recent = progress.recent;
  let at: usize = start as usize;
  let recent2: usize = recent as usize;
  for (;;) {
    let step: usize = fastSearcher.step + 1;
    let nextStep: usize = at + ZSTD_ENCODER_MATCHES_FAST_SCAN_PREFIX_STEP_GROWS_AFTER;
    let ahead: usize = at + step;
    const found: Bytes | null = atLeastChunk_10(cpu, x, at);
    if (found === null) {
    }
    if (found === null) return null;
    let word: u64 = load64(found, 0);
    const at6 = hasherHash(cpu, fastSearcher.hasher, word);
    const found2: One<u32> | null = at6 < fastSearcher.table.length ? oneOf<u32>(fastSearcher.table, at6) : null;
    if (found2 === null) {
    }
    if (found2 === null) return null;
    let entry: One<u32> = found2;
    const at7 = hasherHash(cpu, fastSearcher.hasher, load64(found, 1));
    const found3: One<u32> | null = at7 < fastSearcher.table.length ? oneOf<u32>(fastSearcher.table, at7) : null;
    if (found3 === null) {
    }
    if (found3 === null) return null;
    let nextEntry: One<u32> = found3;
    const to = entry;
    let candidate: usize = position(to);
    let searched: usize;
    let repeats: boolean;
    for (;;) {
      const found4: Bytes | null = atLeastChunk_10(cpu, x, ahead);
      if (found4 === null) {
      }
      if (found4 === null) return null;
      const aheadWord: u64 = load64(found4, 0);
      const x2: boolean | null = hasBefore(ahead, recent2, int(aheadWord & 0xffffffffn));
      if (x2 === null) return null;
      const to2 = entry;
      to2[0] = index(at);
      if (x2) {
        const to3 = nextEntry;
        to3[0] = index(at + 1);
        searched = at;
        repeats = true;
        break;
      }
      if (hasAt(candidate, int(word & 0xffffffffn))) {
        const to3 = nextEntry;
        to3[0] = index(at + 1);
        searched = at;
        repeats = false;
        break;
      }
      const to3 = nextEntry;
      candidate = position(to3);
      const at8 = hasherHash(cpu, fastSearcher.hasher, aheadWord);
      const found5: One<u32> | null = at8 < fastSearcher.table.length ? oneOf<u32>(fastSearcher.table, at8) : null;
      if (found5 === null) {
      }
      if (found5 === null) return null;
      entry = found5;
      const to4 = nextEntry;
      to4[0] = index(at + 1);
      if (hasAt(candidate, int((word >> 8n) & 0xffffffffn))) {
        if (step <= 4) {
          const to5 = entry;
          to5[0] = index(ahead);
        }
        searched = at + 1;
        repeats = false;
        break;
      }
      const to5 = entry;
      candidate = position(to5);
      const at9 = hasherHash(cpu, fastSearcher.hasher, load64(found4, 1));
      const found6: One<u32> | null = at9 < fastSearcher.table.length ? oneOf<u32>(fastSearcher.table, at9) : null;
      if (found6 === null) {
      }
      if (found6 === null) return null;
      nextEntry = found6;
      at = ahead;
      word = aheadWord;
      ahead += step;
      if (ahead >= nextStep) {
        step++;
        nextStep += ZSTD_ENCODER_MATCHES_FAST_SCAN_PREFIX_STEP_GROWS_AFTER;
      }
    }
    if (repeats) {
      const found4 = ahead >>> 0;
      const offset = recent2 >>> 0;
      const x2: [Pinned<History>, u32] = nearForRepeats_True(cpu, near, history, found4);
      const all = pinned(x2[0].copy());
      const at8 = x2[1];
      const before = historyMatchLenBeforeIn(cpu, all, at8, all.prefix, (at8 - offset) >>> 0, 1);
      const end = (found4 + nearRepeatLen_True(cpu, near, history, found4, offset)) >>> 0;
      matchesProgressStore(cpu, progress, OFFSET_VALUE_FIRST_REPEAT, [(found4 - before) >>> 0, end]);
    } else {
      const found4 = searched >>> 0;
      const earlier = candidate >>> 0;
      const max = Math.min(earlier, (found4 - progress.anchor) >>> 0);
      const before = historyMatchLenBeforeIn(cpu, history, found4, history.prefix, earlier, max);
      const end = (((found4 + 4) >>> 0) + matchLenIn(cpu, history, (found4 + 4) >>> 0, history.prefix, (earlier + 4) >>> 0)) >>> 0;
      const offset = (found4 - earlier) >>> 0;
      matchesProgressNoteOffset(cpu, progress, offset);
      matchesProgressStore(cpu, progress, (offset + OFFSET_VALUE_REPEATS) >>> 0, [(found4 - before) >>> 0, end]);
      recent2 = offset as usize;
    }
    at = progress.anchor;
    const found4: u64 | null = atLeastWord_10(cpu, x, at);
    if (found4 === null) {
    }
    if (found4 === null) return null;
    let word2: u64 = found4 as u64;
    const all: Lasting<usize[]> = [searched + 2, at - 2];
    for (const inside of all) {
      const found5: u64 | null = atLeastWord_10(cpu, x, inside);
      if (found5 === null) {
      }
      if (found5 === null) return null;
      const at8 = hasherHash(cpu, fastSearcher.hasher, found5);
      const found6: One<u32> | null = at8 < fastSearcher.table.length ? oneOf<u32>(fastSearcher.table, at8) : null;
      if (found6 === null) {
      }
      if (found6 === null) return null;
      found6[0] = index(inside);
    }
    for (;;) {
      let holds: boolean = progress.second !== 0;
      if (holds) {
        const x2: boolean | null = hasBefore(at, progress.second, int(word2 & 0xffffffffn));
        if (x2 === null) return null;
        holds = x2;
      }
      if (!holds) break;
      const len = nearRepeatLen_True(cpu, near, history, at >>> 0, progress.second);
      matchesProgressSwapOffsets(cpu, progress);
      const at8 = hasherHash(cpu, fastSearcher.hasher, word2);
      const found5: One<u32> | null = at8 < fastSearcher.table.length ? oneOf<u32>(fastSearcher.table, at8) : null;
      if (found5 === null) {
      }
      if (found5 === null) return null;
      found5[0] = index(at);
      matchesProgressStore(cpu, progress, OFFSET_VALUE_FIRST_REPEAT, [at >>> 0, ((at >>> 0) + len) >>> 0]);
      at = progress.anchor;
      recent2 = progress.recent;
      const found6: u64 | null = atLeastWord_10(cpu, x, at);
      if (found6 === null) {
      }
      if (found6 === null) return null;
      word2 = found6;
    }
  }
}
