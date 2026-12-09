// Made by tools/from-rust/bun.sh.
import { int, load64, u64 } from "dough";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { pinned } from "../../rust/vec.ts";
import { oneOf } from "../../rust/pointers.ts";
import type { One } from "../../rust/pointers.ts";
import {
  FIRST_INDEX,
  OFFSET_VALUE_FIRST_REPEAT,
  OFFSET_VALUE_REPEATS,
  SEARCH_WITH_ATTACHED_STEP_GROWS_AFTER,
  SEARCH_WITH_OLDER_STEP_GROWS_AFTER,
  TAG_BITS,
  ZSTD_ENCODER_MATCHES_FAST_SCAN_PREFIX_STEP_GROWS_AFTER,
} from "./constants.ts";
import { AtLeast10, AtLeast8, Attached, FastSearcher, Hasher } from "./records.ts";
import { History, MatchesProgress, Near } from "./records-2.ts";
import { newAtLeast_10, newAtLeast_8 } from "./zstd-encoder-bytes.ts";
import { fastSearcherInsert } from "./zstd-encoder-matches-fast.ts";
import { taggedIndex, taggedLookUp } from "./zstd-encoder-matches-hash.ts";
import {
  nearForRepeats_True,
  nearHasBefore_True10,
  nearHistoryOf_Positions10,
  nearMatchesAt_Positions10Fn,
  nearRepeatLen_True,
} from "./zstd-encoder-matches-near.ts";
import { historyHasAt, historyLocate, historyMatchLenAtIndex, historyMatchLenBeforeIn } from "./zstd-encoder-window.ts";
import { matchesProgressNoteOffset, matchesProgressStore, matchesProgressSwapOffsets } from "./zstd-encoder-matches.ts";
import { atLeastChunk_10, atLeastWord_10, matchesAt_8TrueFn, u32At, u64At } from "./zstd-model-bun-zstd-encoder-bytes.ts";
import { matchLenIn } from "./zstd-model-bun-zstd-encoder-window.ts";
import { hasherHash } from "./zstd-model-bun-zstd-encoder-matches.ts";

/** Unless it [`HAS_REPEATS`](Near::has_repeats) from the start, it returns where it does. */
export function fastSearcherScanPrefix_PositionsTrue(
  cpu: D,
  fastSearcher: Pinned<FastSearcher>,
  near: Pinned<Near>,
  start: u32,
  progress: Pinned<MatchesProgress>,
): u32 | null {
  "use inline";
  const x: AtLeast10 | null = newAtLeast_10(cpu, near.history.prefix);
  if (x === null) return null;
  fastSearcher.history.become(nearHistoryOf_Positions10(cpu, near, x));
  const history = fastSearcher.history;
  const index = (at: usize): u32 => (history.prefixIndex + (at >>> 0)) >>> 0;
  const position = (entry: One<u32>): usize => (entry[0] - history.prefixIndex) >>> 0;
  const hasAt = (at: usize, value: u32): boolean =>
    nearMatchesAt_Positions10Fn(cpu, history, x, at, (it: u64): boolean => int(it & 0xffffffffn) === value);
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

/** Indexes some of the match that was found at `searched`, and stores what repeats after it. Returns where to go on. */
export function fastSearcherFollowUp(
  cpu: D,
  fastSearcher: Pinned<FastSearcher>,
  searched: u32,
  end: u32,
  progress: Pinned<MatchesProgress>,
): u32 | null {
  "use inline";
  const history = fastSearcher.history;
  let at: u32 = end;
  const found: u64 | null = u64At(cpu, history.prefix, at);
  if (found === null) {
  }
  if (found === null) return null;
  let word: u64 = found;
  const x: true | null = fastSearcherInsert(cpu, fastSearcher, (searched + 2) >>> 0);
  if (x === null) return null;
  const x2: true | null = fastSearcherInsert(cpu, fastSearcher, (at - 2) >>> 0);
  if (x2 === null) return null;
  for (;;) {
    const earlier = (((history.prefixIndex + at) >>> 0) - progress.second) >>> 0;
    const x3: [Bytes, u32] = historyLocate(cpu, history, earlier);
    const run: Bytes = x3[0];
    const at6 = x3[1];
    const found2: u32 | null = u32At(cpu, run, at6);
    if (found2 === null) {
    }
    if (found2 !== int(word & 0xffffffffn) || progress.second === 0) return at;
    const end2 = (at + historyMatchLenAtIndex(cpu, history, at, earlier, 4)) >>> 0;
    matchesProgressSwapOffsets(cpu, progress);
    const at7 = hasherHash(cpu, fastSearcher.hasher, word);
    const found3: One<u32> | null = at7 < fastSearcher.table.length ? oneOf<u32>(fastSearcher.table, at7) : null;
    if (found3 === null) {
    }
    if (found3 === null) return null;
    found3[0] = (history.prefixIndex + at) >>> 0;
    matchesProgressStore(cpu, progress, OFFSET_VALUE_FIRST_REPEAT, [at, end2]);
    at = end2;
    const found4: u64 | null = u64At(cpu, history.prefix, at);
    if (found4 === null) {
    }
    if (found4 === null) return null;
    word = found4;
  }
}

export function fastSearcherSearchWithOlder(cpu: D, fastSearcher: Pinned<FastSearcher>, progress: Pinned<MatchesProgress>): never | null {
  "use inline";
  const x: AtLeast10 | null = newAtLeast_10(cpu, fastSearcher.history.prefix);
  if (x === null) return null;
  fastSearcher.history.prefix = x.bytes;
  const history = fastSearcher.history;
  const index = (at: usize): u32 => (history.prefixIndex + (at >>> 0)) >>> 0;
  const hasAtIndex = (index2: u32, value: u32): boolean => {
    const x2: [Bytes, u32] = historyLocate(cpu, history, index2);
    const run: Bytes = x2[0];
    const at = x2[1];
    const found: u32 | null = u32At(cpu, run, at);
    if (found === null) {
    }
    return found === value;
  };
  let at: usize = history.start;
  for (;;) {
    const recent = progress.recent;
    let step: usize = fastSearcher.step + 1;
    let nextStep: usize = at + SEARCH_WITH_OLDER_STEP_GROWS_AFTER;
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
    let candidate: u32 = to[0];
    let x2: [usize, boolean, usize, One<u32>];
    for (;;) {
      const found4: Bytes | null = atLeastChunk_10(cpu, x, ahead);
      if (found4 === null) {
      }
      if (found4 === null) return null;
      const aheadWord: u64 = load64(found4, 0);
      const back = ((ahead >>> 0) - recent) >>> 0;
      const to2 = entry;
      to2[0] = index(at);
      if (historyHasAt(cpu, history, back, int(aheadWord & 0xffffffffn)) && recent !== 0 && back !== 0) {
        x2 = [at, true, at + 1, nextEntry];
        break;
      }
      if (hasAtIndex(candidate, int(word & 0xffffffffn))) {
        const to3 = nextEntry;
        x2 = [at, false, at + 1, to3];
        break;
      }
      const to3 = nextEntry;
      candidate = to3[0];
      const at8 = hasherHash(cpu, fastSearcher.hasher, aheadWord);
      const found5: One<u32> | null = at8 < fastSearcher.table.length ? oneOf<u32>(fastSearcher.table, at8) : null;
      if (found5 === null) {
      }
      if (found5 === null) return null;
      entry = found5;
      const to4 = nextEntry;
      to4[0] = index(at + 1);
      if (hasAtIndex(candidate, int((word >> 8n) & 0xffffffffn))) {
        const to5 = entry;
        x2 = [at + 1, false, ahead, to5];
        break;
      }
      const to5 = entry;
      candidate = to5[0];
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
        nextStep += SEARCH_WITH_OLDER_STEP_GROWS_AFTER;
      }
    }
    const searched = x2[0];
    const repeats = x2[1];
    const pending = x2[2];
    const pendingEntry: One<u32> = x2[3];
    let found4: u32;
    let earlier: u32;
    let offset: u32;
    let maxBefore: u32;
    if (repeats) {
      found4 = ahead >>> 0;
      earlier = (history.prefixIndex + ((found4 - recent) >>> 0)) >>> 0;
      offset = OFFSET_VALUE_FIRST_REPEAT;
      maxBefore = 1;
    } else {
      found4 = searched >>> 0;
      earlier = candidate;
      matchesProgressNoteOffset(cpu, progress, (index(searched) - candidate) >>> 0);
      offset = (progress.recent + OFFSET_VALUE_REPEATS) >>> 0;
      maxBefore = (found4 - progress.anchor) >>> 0;
    }
    const x3: [Bytes, u32] = historyLocate(cpu, history, earlier);
    const run: Bytes = x3[0];
    const at8 = x3[1];
    const before = historyMatchLenBeforeIn(cpu, history, found4, run, at8, maxBefore);
    const end = (found4 + historyMatchLenAtIndex(cpu, history, found4, earlier, 4)) >>> 0;
    matchesProgressStore(cpu, progress, offset, [(found4 - before) >>> 0, end]);
    if (pending < end) pendingEntry[0] = index(pending);
    const x4: u32 | null = fastSearcherFollowUp(cpu, fastSearcher, searched >>> 0, end, progress);
    if (x4 === null) return null;
    at = x4;
  }
}

export function fastSearcherSearchWithAttached(
  cpu: D,
  fastSearcher: Pinned<FastSearcher>,
  attached: Pinned<Attached>,
  progress: Pinned<MatchesProgress>,
): never | null {
  "use inline";
  const x: AtLeast8 | null = newAtLeast_8(cpu, fastSearcher.history.prefix);
  if (x === null) return null;
  fastSearcher.history.prefix = x.bytes;
  const history = fastSearcher.history;
  const bytes = x.bytes;
  const attachedHasher = new Hasher(fastSearcher.hasher.multiplier, (64 - ((attached.tuning.hashLog + TAG_BITS) >>> 0)) >>> 0);
  let at: u32 = history.start;
  for (;;) {
    const recent = progress.recent;
    let step: u32 = fastSearcher.step;
    let nextStep: u32 = (at + SEARCH_WITH_ATTACHED_STEP_GROWS_AFTER) >>> 0;
    let ahead: u32 = (at + step) >>> 0;
    const found: u64 | null = u64At(cpu, bytes, ahead);
    if (found === null) {
    }
    if (found === null) return null;
    let aheadWord: u64 = found;
    const found2: u64 | null = u64At(cpu, bytes, at);
    if (found2 === null) {
    }
    if (found2 === null) return null;
    let word: u64 = found2;
    const at6 = hasherHash(cpu, fastSearcher.hasher, word);
    const found3: One<u32> | null = at6 < fastSearcher.table.length ? oneOf<u32>(fastSearcher.table, at6) : null;
    if (found3 === null) {
    }
    if (found3 === null) return null;
    let entry: One<u32> = found3;
    const x2: u32 | null = taggedLookUp(cpu, attached.hash, hasherHash(cpu, attachedHasher, word));
    if (x2 === null) return null;
    let attachedCandidate: u32 = x2;
    const to = entry;
    let candidate: u32 = to[0];
    let found4: u32;
    let earlier: u32;
    let repeats: boolean;
    for (;;) {
      const current = (history.prefixIndex + at) >>> 0;
      const back = (((at + 1) >>> 0) - recent) >>> 0;
      const at7 = hasherHash(cpu, fastSearcher.hasher, aheadWord);
      const found5: One<u32> | null = at7 < fastSearcher.table.length ? oneOf<u32>(fastSearcher.table, at7) : null;
      if (found5 === null) {
      }
      if (found5 === null) return null;
      const aheadHash = hasherHash(cpu, attachedHasher, aheadWord);
      const to2 = entry;
      to2[0] = current;
      if (historyHasAt(cpu, history, back, int((word >> 8n) & 0xffffffffn))) {
        found4 = (at + 1) >>> 0;
        earlier = (history.prefixIndex + back) >>> 0;
        repeats = true;
        break;
      }
      const index: u32 | null = taggedIndex(cpu, attachedCandidate);
      if (
        index !== null &&
        u32At(cpu, history.older, (index - FIRST_INDEX) >>> 0) === int(word & 0xffffffffn) &&
        candidate <= history.prefixIndex
      ) {
        found4 = at;
        earlier = (index + attached.delta) >>> 0;
        repeats = false;
        break;
      }
      if (
        matchesAt_8TrueFn(
          cpu,
          x,
          (candidate - history.prefixIndex) >>> 0,
          (it: u64): boolean => int(it & 0xffffffffn) === int(word & 0xffffffffn),
        )
      ) {
        found4 = at;
        earlier = candidate;
        repeats = false;
        break;
      }
      const x3: u32 | null = taggedLookUp(cpu, attached.hash, aheadHash);
      if (x3 === null) return null;
      attachedCandidate = x3;
      candidate = found5[0];
      if (ahead >= nextStep) {
        step = (step + 1) >>> 0;
        nextStep = (nextStep + SEARCH_WITH_ATTACHED_STEP_GROWS_AFTER) >>> 0;
      }
      at = ahead;
      word = aheadWord;
      entry = found5;
      ahead = (ahead + step) >>> 0;
      const found6: u64 | null = u64At(cpu, bytes, ahead);
      if (found6 === null) {
      }
      if (found6 === null) return null;
      aheadWord = found6;
    }
    let offset: u32;
    let before: u32;
    if (repeats) {
      offset = OFFSET_VALUE_FIRST_REPEAT;
      before = 0;
    } else {
      matchesProgressNoteOffset(cpu, progress, (((history.prefixIndex + found4) >>> 0) - earlier) >>> 0);
      const max = (found4 - progress.anchor) >>> 0;
      const x3: [Bytes, u32] = historyLocate(cpu, history, earlier);
      const run: Bytes = x3[0];
      const at7 = x3[1];
      const before2 = historyMatchLenBeforeIn(cpu, history, found4, run, at7, max);
      offset = (progress.recent + OFFSET_VALUE_REPEATS) >>> 0;
      before = before2;
    }
    const end = (found4 + historyMatchLenAtIndex(cpu, history, found4, earlier, 4)) >>> 0;
    matchesProgressStore(cpu, progress, offset, [(found4 - before) >>> 0, end]);
    const x3: u32 | null = fastSearcherFollowUp(cpu, fastSearcher, at, end, progress);
    if (x3 === null) return null;
    at = x3 as u32;
  }
}
