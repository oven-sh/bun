// Made by tools/from-rust/bun.sh.
import { int, load64, subarray, u64 } from "dough";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { pinned } from "../../rust/vec.ts";
import { oneOf } from "../../rust/pointers.ts";
import type { One } from "../../rust/pointers.ts";
import { CACHED_UP_TO, FIRST_INDEX, OFFSET_VALUE_FIRST_REPEAT, OFFSET_VALUE_REPEATS, SKIP_LOG, TAG_BITS } from "./constants.ts";
import { AtLeast8, Attached, DoubleFastSearcher, Hasher } from "./records.ts";
import { History, Match, MatchesProgress } from "./records-2.ts";
import { u32Minus, u32Plus } from "./zstd-decoder-bounded.ts";
import { chunkAt_9, newAtLeast_8 } from "./zstd-encoder-bytes.ts";
import { doubleFastSearcherInsertMatch, doubleFastSearcherPrefetchEntries } from "./zstd-encoder-matches-double-fast.ts";
import { taggedIndex, taggedLookUp } from "./zstd-encoder-matches-hash.ts";
import {
  historyHasAt,
  historyLocate,
  historyMatchLenAtIndex,
  historyMatchLenBeforeIn,
  historyWithPrefixOf_8,
} from "./zstd-encoder-window.ts";
import { matchesProgressNoteOffset, matchesProgressStore, matchesProgressSwapOffsets } from "./zstd-encoder-matches.ts";
import { matchesAt_8TrueFn, u32At, u64At } from "./zstd-model-bun-zstd-encoder-bytes.ts";
import { hasherHash } from "./zstd-model-bun-zstd-encoder-matches.ts";

/** Stores a match that the search at `searched` found, and what repeats after it. Returns where to go on. */
export function doubleFastSearcherTakeMatch_Attached(
  cpu: D,
  doubleFastSearcher: Pinned<DoubleFastSearcher>,
  searched: u32,
  found: Match,
  progress: Pinned<MatchesProgress>,
): u32 | null {
  "use inline";
  const history = doubleFastSearcher.history;
  const matchEnd = (): u32 => (found.at + historyMatchLenAtIndex(cpu, history, found.at, found.earlier, found.known)) >>> 0;
  const earlyEnd: u32 | null = null as u32 | null;
  if (earlyEnd !== null) doubleFastSearcherPrefetchEntries(cpu, doubleFastSearcher, earlyEnd);
  let offset: u32;
  let before: u32;
  if (found.repeats) {
    offset = OFFSET_VALUE_FIRST_REPEAT;
    before = 0;
  } else {
    matchesProgressNoteOffset(cpu, progress, (((history.prefixIndex + found.at) >>> 0) - found.earlier) >>> 0);
    const max = (found.at - progress.anchor) >>> 0;
    const x: [Bytes, u32] = historyLocate(cpu, history, found.earlier);
    const run: Bytes = x[0];
    const at = x[1];
    const before2 = historyMatchLenBeforeIn(cpu, history, found.at, run, at, max);
    offset = (progress.recent + OFFSET_VALUE_REPEATS) >>> 0;
    before = before2;
  }
  const end = earlyEnd !== null ? earlyEnd : matchEnd();
  matchesProgressStore(cpu, progress, offset, [(found.at - before) >>> 0, end]);
  const x: true | null = doubleFastSearcherInsertMatch(cpu, doubleFastSearcher, searched, end);
  if (x === null) return null;
  let at: u32 = end;
  for (;;) {
    const found2: u64 | null = u64At(cpu, history.prefix, at);
    if (found2 === null) {
    }
    if (found2 === null) return null;
    const current = (history.prefixIndex + at) >>> 0;
    const earlier = (current - progress.second) >>> 0;
    const x2: [Bytes, u32] = historyLocate(cpu, history, earlier);
    const run: Bytes = x2[0];
    const at6 = x2[1];
    const found3: u32 | null = u32At(cpu, run, at6);
    if (found3 === null) {
    }
    if (found3 !== int(found2 & 0xffffffffn) || progress.second === 0) return at;
    const end2 = (at + historyMatchLenAtIndex(cpu, history, at, earlier, 4)) >>> 0;
    matchesProgressSwapOffsets(cpu, progress);
    const at7 = hasherHash(cpu, doubleFastSearcher.shortHasher, found2);
    const found4: One<u32> | null = at7 < doubleFastSearcher.shortTable.length ? oneOf<u32>(doubleFastSearcher.shortTable, at7) : null;
    if (found4 === null) {
    }
    if (found4 === null) return null;
    found4[0] = current;
    const at8 = hasherHash(cpu, doubleFastSearcher.longHasher, found2);
    const found5: One<u32> | null = at8 < doubleFastSearcher.longTable.length ? oneOf<u32>(doubleFastSearcher.longTable, at8) : null;
    if (found5 === null) {
    }
    if (found5 === null) return null;
    found5[0] = current;
    matchesProgressStore(cpu, progress, OFFSET_VALUE_FIRST_REPEAT, [at, end2]);
    at = end2;
  }
}

/** Stores a match that the search at `searched` found, and what repeats after it. Returns where to go on. */
export function doubleFastSearcherTakeMatch_Older(
  cpu: D,
  doubleFastSearcher: Pinned<DoubleFastSearcher>,
  searched: u32,
  found: Match,
  progress: Pinned<MatchesProgress>,
): u32 | null {
  "use inline";
  const history = doubleFastSearcher.history;
  const matchEnd = (): u32 => (found.at + historyMatchLenAtIndex(cpu, history, found.at, found.earlier, found.known)) >>> 0;
  const earlyEnd: u32 | null = matchEnd();
  if (earlyEnd !== null) doubleFastSearcherPrefetchEntries(cpu, doubleFastSearcher, earlyEnd);
  let offset: u32;
  let before: u32;
  if (found.repeats) {
    offset = OFFSET_VALUE_FIRST_REPEAT;
    before = 0;
  } else {
    matchesProgressNoteOffset(cpu, progress, (((history.prefixIndex + found.at) >>> 0) - found.earlier) >>> 0);
    const max = (found.at - progress.anchor) >>> 0;
    let before2: u32;
    if (max === 0 && doubleFastSearcher.longTable.length > CACHED_UP_TO) {
      before2 = 0;
    } else {
      const x: [Bytes, u32] = historyLocate(cpu, history, found.earlier);
      const run: Bytes = x[0];
      const at = x[1];
      before2 = historyMatchLenBeforeIn(cpu, history, found.at, run, at, max);
    }
    offset = (progress.recent + OFFSET_VALUE_REPEATS) >>> 0;
    before = before2;
  }
  const end = earlyEnd !== null ? earlyEnd : matchEnd();
  matchesProgressStore(cpu, progress, offset, [(found.at - before) >>> 0, end]);
  const x: true | null = doubleFastSearcherInsertMatch(cpu, doubleFastSearcher, searched, end);
  if (x === null) return null;
  let at: u32 = end;
  for (;;) {
    const found2: u64 | null = u64At(cpu, history.prefix, at);
    if (found2 === null) {
    }
    if (found2 === null) return null;
    const current = (history.prefixIndex + at) >>> 0;
    const earlier = (current - progress.second) >>> 0;
    const x2: [Bytes, u32] = historyLocate(cpu, history, earlier);
    const run: Bytes = x2[0];
    const at6 = x2[1];
    const found3: u32 | null = u32At(cpu, run, at6);
    if (found3 === null) {
    }
    if (found3 !== int(found2 & 0xffffffffn) || progress.second === 0) return at;
    const end2 = (at + historyMatchLenAtIndex(cpu, history, at, earlier, 4)) >>> 0;
    matchesProgressSwapOffsets(cpu, progress);
    const at7 = hasherHash(cpu, doubleFastSearcher.shortHasher, found2);
    const found4: One<u32> | null = at7 < doubleFastSearcher.shortTable.length ? oneOf<u32>(doubleFastSearcher.shortTable, at7) : null;
    if (found4 === null) {
    }
    if (found4 === null) return null;
    found4[0] = current;
    const at8 = hasherHash(cpu, doubleFastSearcher.longHasher, found2);
    const found5: One<u32> | null = at8 < doubleFastSearcher.longTable.length ? oneOf<u32>(doubleFastSearcher.longTable, at8) : null;
    if (found5 === null) {
    }
    if (found5 === null) return null;
    found5[0] = current;
    matchesProgressStore(cpu, progress, OFFSET_VALUE_FIRST_REPEAT, [at, end2]);
    at = end2;
  }
}

export function doubleFastSearcherSearchWithOlder(
  cpu: D,
  doubleFastSearcher: Pinned<DoubleFastSearcher>,
  progress: Pinned<MatchesProgress>,
): never | null {
  "use inline";
  const x: Pinned<History> | null = historyWithPrefixOf_8(cpu, doubleFastSearcher.history);
  if (x === null) return null;
  doubleFastSearcher.history.become(x);
  const history = doubleFastSearcher.history;
  const lowest = (history.prefixIndex - (history.older.length >>> 0)) >>> 0;
  let at: u32 = history.start;
  for (;;) {
    const x2: [u64, u64] | null = adjacentWords(cpu, history.prefix, at);
    if (x2 === null) return null;
    const word: u64 = x2[0];
    const nextWord: u64 = x2[1];
    const at6 = hasherHash(cpu, doubleFastSearcher.shortHasher, word);
    const found: One<u32> | null = at6 < doubleFastSearcher.shortTable.length ? oneOf<u32>(doubleFastSearcher.shortTable, at6) : null;
    if (found === null) {
    }
    if (found === null) return null;
    const at7 = hasherHash(cpu, doubleFastSearcher.longHasher, word);
    const found2: One<u32> | null = at7 < doubleFastSearcher.longTable.length ? oneOf<u32>(doubleFastSearcher.longTable, at7) : null;
    if (found2 === null) {
    }
    if (found2 === null) return null;
    const current = (history.prefixIndex + at) >>> 0;
    const old = found[0];
    found[0] = current;
    const old2 = found2[0];
    found2[0] = current;
    const back = (u32Plus(cpu, at, 1) - progress.recent) >>> 0;
    let found3: Match;
    if (historyHasAt(cpu, history, back, int((word >> 8n) & 0xffffffffn)) && progress.recent !== 0) {
      const base = new Match((at + 1) >>> 0, (history.prefixIndex + back) >>> 0, 4, false);
      found3 = new Match(base.at, base.earlier, base.known, true);
    } else {
      const x3: [Bytes, u32] = historyLocate(cpu, history, old2);
      const run: Bytes = x3[0];
      const at8 = x3[1];
      const found4: u64 | null = u64At(cpu, run, at8);
      if (found4 === null) {
      }
      if (found4 === word && old2 !== lowest) {
        found3 = new Match(at, old2, 8, false);
      } else {
        const x4: [Bytes, u32] = historyLocate(cpu, history, old);
        const run2: Bytes = x4[0];
        const at9 = x4[1];
        const found5: u32 | null = u32At(cpu, run2, at9);
        if (found5 === null) {
        }
        if (found5 === int(word & 0xffffffffn) && old !== lowest) {
          const at10 = hasherHash(cpu, doubleFastSearcher.longHasher, nextWord);
          const found6: One<u32> | null =
            at10 < doubleFastSearcher.longTable.length ? oneOf<u32>(doubleFastSearcher.longTable, at10) : null;
          if (found6 === null) {
          }
          if (found6 === null) return null;
          const old3 = found6[0];
          found6[0] = (current + 1) >>> 0;
          const x5: [Bytes, u32] = historyLocate(cpu, history, old3);
          const run3: Bytes = x5[0];
          const at11 = x5[1];
          const found7: u64 | null = u64At(cpu, run3, at11);
          if (found7 === null) {
          }
          if (found7 === nextWord && old3 !== lowest) {
            found3 = new Match((at + 1) >>> 0, old3, 8, false);
          } else {
            found3 = new Match(at, old, 4, false);
          }
        } else {
          at = u32Plus(cpu, at, (u32Minus(cpu, at, progress.anchor) >>> SKIP_LOG) + 1);
          continue;
        }
      }
    }
    const x3: u32 | null = doubleFastSearcherTakeMatch_Older(cpu, doubleFastSearcher, at, found3, progress);
    if (x3 === null) return null;
    at = x3 as u32;
  }
}

/** If those tables have the `SAME_SIZES` as its own, they share the hashes and their checks. */
export function doubleFastSearcherSearchWithAttached_False(
  cpu: D,
  doubleFastSearcher: Pinned<DoubleFastSearcher>,
  attached: Pinned<Attached>,
  progress: Pinned<MatchesProgress>,
): never | null {
  "use inline";
  const x: AtLeast8 | null = newAtLeast_8(cpu, doubleFastSearcher.history.prefix);
  if (x === null) return null;
  doubleFastSearcher.history.prefix = x.bytes;
  const history = doubleFastSearcher.history;
  const attached2 = pinned(attached.copy());
  const tuning = attached2.tuning;
  const longHasher = new Hasher(doubleFastSearcher.longHasher.multiplier, (64 - ((tuning.hashLog + TAG_BITS) >>> 0)) >>> 0);
  const shortHasher = new Hasher(doubleFastSearcher.shortHasher.multiplier, (64 - ((tuning.chainLog + TAG_BITS) >>> 0)) >>> 0);
  const lookUpLong = (word: u64): u32 | null => taggedLookUp(cpu, attached2.hash, hasherHash(cpu, longHasher, word));
  const entry = (table: Lasting<u32[]>, own: Hasher, withTag: Hasher, word: u64): One<u32> | null => {
    const at = hasherHash(cpu, own, word);
    const found: One<u32> | null = at < table.length ? oneOf<u32>(table, at) : null;
    if (found === null) {
    }
    return found;
  };
  const findLong = (candidate: u32, tagged: u32, word: u64): u32 | null => {
    const position = (candidate - history.prefixIndex) >>> 0;
    if (matchesAt_8TrueFn(cpu, x, position, (it: u64): boolean => it === word)) return candidate;
    const x2: u32 | null = taggedIndex(cpu, tagged);
    if (x2 === null) return null;
    return u64At(cpu, history.older, (x2 - FIRST_INDEX) >>> 0) === word ? (x2 + attached2.delta) >>> 0 : null;
  };
  const findShort = (candidate: u32, tagged: u32, word: u64): u32 | null => {
    const position = (candidate - history.prefixIndex) >>> 0;
    if (matchesAt_8TrueFn(cpu, x, position, (it: u64): boolean => int(it & 0xffffffffn) === int(word & 0xffffffffn)) && position !== 0)
      return candidate;
    const x2: u32 | null = taggedIndex(cpu, tagged);
    if (x2 === null) return null;
    return candidate <= history.prefixIndex && u32At(cpu, history.older, (x2 - FIRST_INDEX) >>> 0) === int(word & 0xffffffffn)
      ? (x2 + attached2.delta) >>> 0
      : null;
  };
  let at: u32 = history.start;
  for (;;) {
    const x2: [u64, u64] | null = adjacentWords(cpu, history.prefix, at);
    if (x2 === null) return null;
    const word: u64 = x2[0];
    const nextWord: u64 = x2[1];
    const x3: One<u32> | null = entry(doubleFastSearcher.shortTable, doubleFastSearcher.shortHasher, shortHasher, word);
    if (x3 === null) return null;
    const x4: One<u32> | null = entry(doubleFastSearcher.longTable, doubleFastSearcher.longHasher, longHasher, word);
    if (x4 === null) return null;
    const x5: u32 | null = lookUpLong(word);
    if (x5 === null) return null;
    const x6: u32 | null = taggedLookUp(cpu, attached2.chain, hasherHash(cpu, shortHasher, word));
    if (x6 === null) return null;
    const current = (history.prefixIndex + at) >>> 0;
    const old = x3[0];
    x3[0] = current;
    const old2 = x4[0];
    x4[0] = current;
    const back = (u32Plus(cpu, at, 1) - progress.recent) >>> 0;
    let found: Match;
    if (historyHasAt(cpu, history, back, int(nextWord & 0xffffffffn)) && progress.recent !== 0) {
      const base = new Match((at + 1) >>> 0, (history.prefixIndex + back) >>> 0, 4, false);
      found = new Match(base.at, base.earlier, base.known, true);
    } else {
      const long: u32 | null = findLong(old2, x5, word);
      if (long !== null) {
        found = new Match(at, long, 8, false);
      } else {
        const short: u32 | null = findShort(old, x6, word);
        if (short !== null) {
          const at6 = hasherHash(cpu, doubleFastSearcher.longHasher, nextWord);
          const found2: One<u32> | null = at6 < doubleFastSearcher.longTable.length ? oneOf<u32>(doubleFastSearcher.longTable, at6) : null;
          if (found2 === null) {
          }
          if (found2 === null) return null;
          const old3 = found2[0];
          found2[0] = (current + 1) >>> 0;
          const x7: u32 | null = lookUpLong(nextWord);
          if (x7 === null) return null;
          const long2: u32 | null = findLong(old3, x7, nextWord);
          if (long2 !== null) {
            found = new Match((at + 1) >>> 0, long2, 8, false);
          } else {
            found = new Match(at, short, 4, false);
          }
        } else {
          at = u32Plus(cpu, at, (u32Minus(cpu, at, progress.anchor) >>> SKIP_LOG) + 1);
          continue;
        }
      }
    }
    const x7: u32 | null = doubleFastSearcherTakeMatch_Attached(cpu, doubleFastSearcher, at, found, progress);
    if (x7 === null) return null;
    at = x7;
  }
}

/** If those tables have the `SAME_SIZES` as its own, they share the hashes and their checks. */
export function doubleFastSearcherSearchWithAttached_True(
  cpu: D,
  doubleFastSearcher: Pinned<DoubleFastSearcher>,
  attached: Pinned<Attached>,
  progress: Pinned<MatchesProgress>,
): never | null {
  "use inline";
  const x: AtLeast8 | null = newAtLeast_8(cpu, doubleFastSearcher.history.prefix);
  if (x === null) return null;
  doubleFastSearcher.history.prefix = x.bytes;
  const history = doubleFastSearcher.history;
  const attached2 = pinned(attached.copy());
  if (!(doubleFastSearcher.longTable.length <= attached2.hash.length)) return null;
  attached2.hash = subarray(attached2.hash, 0, doubleFastSearcher.longTable.length);
  if (!(doubleFastSearcher.shortTable.length <= attached2.chain.length)) return null;
  attached2.chain = subarray(attached2.chain, 0, doubleFastSearcher.shortTable.length);
  const tuning = attached2.tuning;
  const longHasher = new Hasher(doubleFastSearcher.longHasher.multiplier, (64 - ((tuning.hashLog + TAG_BITS) >>> 0)) >>> 0);
  const shortHasher = new Hasher(doubleFastSearcher.shortHasher.multiplier, (64 - ((tuning.chainLog + TAG_BITS) >>> 0)) >>> 0);
  const lookUpLong = (word: u64): u32 | null => taggedLookUp(cpu, attached2.hash, hasherHash(cpu, longHasher, word));
  const entry = (table: Lasting<u32[]>, own: Hasher, withTag: Hasher, word: u64): One<u32> | null => {
    const at = int(u64(hasherHash(cpu, withTag, word)) >> u64(TAG_BITS));
    const found: One<u32> | null = at < table.length ? oneOf<u32>(table, at) : null;
    if (found === null) {
    }
    return found;
  };
  const findLong = (candidate: u32, tagged: u32, word: u64): u32 | null => {
    const position = (candidate - history.prefixIndex) >>> 0;
    if (matchesAt_8TrueFn(cpu, x, position, (it: u64): boolean => it === word)) return candidate;
    const x2: u32 | null = taggedIndex(cpu, tagged);
    if (x2 === null) return null;
    return u64At(cpu, history.older, (x2 - FIRST_INDEX) >>> 0) === word ? (x2 + attached2.delta) >>> 0 : null;
  };
  const findShort = (candidate: u32, tagged: u32, word: u64): u32 | null => {
    const position = (candidate - history.prefixIndex) >>> 0;
    if (matchesAt_8TrueFn(cpu, x, position, (it: u64): boolean => int(it & 0xffffffffn) === int(word & 0xffffffffn)) && position !== 0)
      return candidate;
    const x2: u32 | null = taggedIndex(cpu, tagged);
    if (x2 === null) return null;
    return candidate <= history.prefixIndex && u32At(cpu, history.older, (x2 - FIRST_INDEX) >>> 0) === int(word & 0xffffffffn)
      ? (x2 + attached2.delta) >>> 0
      : null;
  };
  let at: u32 = history.start;
  for (;;) {
    const x2: [u64, u64] | null = adjacentWords(cpu, history.prefix, at);
    if (x2 === null) return null;
    const word: u64 = x2[0];
    const nextWord: u64 = x2[1];
    const x3: One<u32> | null = entry(doubleFastSearcher.shortTable, doubleFastSearcher.shortHasher, shortHasher, word);
    if (x3 === null) return null;
    const x4: One<u32> | null = entry(doubleFastSearcher.longTable, doubleFastSearcher.longHasher, longHasher, word);
    if (x4 === null) return null;
    const x5: u32 | null = lookUpLong(word);
    if (x5 === null) return null;
    const x6: u32 | null = taggedLookUp(cpu, attached2.chain, hasherHash(cpu, shortHasher, word));
    if (x6 === null) return null;
    const current = (history.prefixIndex + at) >>> 0;
    const old = x3[0];
    x3[0] = current;
    const old2 = x4[0];
    x4[0] = current;
    const back = (u32Plus(cpu, at, 1) - progress.recent) >>> 0;
    let found: Match;
    if (historyHasAt(cpu, history, back, int(nextWord & 0xffffffffn)) && progress.recent !== 0) {
      const base = new Match((at + 1) >>> 0, (history.prefixIndex + back) >>> 0, 4, false);
      found = new Match(base.at, base.earlier, base.known, true);
    } else {
      const long: u32 | null = findLong(old2, x5, word);
      if (long !== null) {
        found = new Match(at, long, 8, false);
      } else {
        const short: u32 | null = findShort(old, x6, word);
        if (short !== null) {
          const at6 = hasherHash(cpu, doubleFastSearcher.longHasher, nextWord);
          const found2: One<u32> | null = at6 < doubleFastSearcher.longTable.length ? oneOf<u32>(doubleFastSearcher.longTable, at6) : null;
          if (found2 === null) {
          }
          if (found2 === null) return null;
          const old3 = found2[0];
          found2[0] = (current + 1) >>> 0;
          const x7: u32 | null = lookUpLong(nextWord);
          if (x7 === null) return null;
          const long2: u32 | null = findLong(old3, x7, nextWord);
          if (long2 !== null) {
            found = new Match((at + 1) >>> 0, long2, 8, false);
          } else {
            found = new Match(at, short, 4, false);
          }
        } else {
          at = u32Plus(cpu, at, (u32Minus(cpu, at, progress.anchor) >>> SKIP_LOG) + 1);
          continue;
        }
      }
    }
    const x7: u32 | null = doubleFastSearcherTakeMatch_Attached(cpu, doubleFastSearcher, at, found, progress);
    if (x7 === null) return null;
    at = x7;
  }
}

export function adjacentWords(cpu: D, bytes: Bytes, at: u32): [u64, u64] | null {
  "use inline";
  const found: Bytes | null = chunkAt_9(cpu, bytes, at);
  if (found === null) {
  }
  if (found === null) return null;
  return [load64(found, 0), load64(found, 1)];
}
