// Made by tools/from-rust/bun.sh.
import { int, subarray, u64 } from "dough";
import type { D } from "../../highway/lanes.ts";
import { pinned } from "../../rust/vec.ts";
import { oneOf } from "../../rust/pointers.ts";
import type { One } from "../../rust/pointers.ts";
import {
  CACHED_UP_TO,
  OFFSET_VALUE_FIRST_REPEAT,
  OFFSET_VALUE_REPEATS,
  ZSTD_ENCODER_MATCHES_DOUBLE_FAST_SCAN_PREFIX_STEP_GROWS_AFTER,
} from "./constants.ts";
import { AtLeast8, DoubleFastSearcher, Hasher } from "./records.ts";
import { MatchesProgress, Near } from "./records-2.ts";
import { newAtLeast_8 } from "./zstd-encoder-bytes.ts";
import {
  doubleFastSearcherInsertMatch,
  doubleFastSearcherPrefetchEntries,
  doubleFastSearcherTableLogs,
} from "./zstd-encoder-matches-double-fast.ts";
import { newHasher } from "./zstd-encoder-matches-hash.ts";
import {
  nearHasBefore_False8,
  nearHasBefore_True8,
  nearHasRepeats,
  nearHistoryOf_Any8,
  nearHistoryOf_Positions8,
  nearMatchesAt_Any8Fn,
  nearMatchesAt_Positions8Fn,
  nearRepeatLen_False,
  nearRepeatLen_True,
} from "./zstd-encoder-matches-near.ts";
import { historyMatchLenBeforeIn } from "./zstd-encoder-window.ts";
import { matchesProgressNoteOffset, matchesProgressStore, matchesProgressSwapOffsets } from "./zstd-encoder-matches.ts";
import { atLeastWord_8 } from "./zstd-model-bun-zstd-encoder-bytes.ts";
import { matchLenIn } from "./zstd-model-bun-zstd-encoder-window.ts";
import { hasherHash } from "./zstd-model-bun-zstd-encoder-matches.ts";

export function doubleFastSearcherRunOnLongInput_NeverFn(
  cpu: D,
  doubleFastSearcher: Pinned<DoubleFastSearcher>,
  search: (a: Pinned<DoubleFastSearcher>) => never | null,
): never | null {
  "use inline";
  const x: [u32, u32] = doubleFastSearcherTableLogs(cpu, doubleFastSearcher);
  if (x[0] === 16 && x[1] === 15) {
    const f = (): never | null => {
      if (!(0x10000 <= doubleFastSearcher.longTable.length)) return null;
      if (!(0x8000 <= doubleFastSearcher.shortTable.length)) return null;
      return search(
        pinned(
          new DoubleFastSearcher(
            doubleFastSearcher.history.copy(),
            subarray(doubleFastSearcher.longTable, 0, 0x10000),
            subarray(doubleFastSearcher.shortTable, 0, 0x8000),
            newHasher(cpu, 8, 16),
            new Hasher(doubleFastSearcher.shortHasher.multiplier, (64 - 15) >>> 0),
          ),
        ),
      );
    };
    return f();
  }
  if (x[0] === 17 && x[1] === 16) {
    const f = (): never | null => {
      if (!(0x20000 <= doubleFastSearcher.longTable.length)) return null;
      if (!(0x10000 <= doubleFastSearcher.shortTable.length)) return null;
      return search(
        pinned(
          new DoubleFastSearcher(
            doubleFastSearcher.history.copy(),
            subarray(doubleFastSearcher.longTable, 0, 0x20000),
            subarray(doubleFastSearcher.shortTable, 0, 0x10000),
            newHasher(cpu, 8, 17),
            new Hasher(doubleFastSearcher.shortHasher.multiplier, (64 - 16) >>> 0),
          ),
        ),
      );
    };
    return f();
  }
  if (x[0] === 18 && x[1] === 18) {
    const f = (): never | null => {
      if (!(0x40000 <= doubleFastSearcher.longTable.length)) return null;
      if (!(0x40000 <= doubleFastSearcher.shortTable.length)) return null;
      return search(
        pinned(
          new DoubleFastSearcher(
            doubleFastSearcher.history.copy(),
            subarray(doubleFastSearcher.longTable, 0, 0x40000),
            subarray(doubleFastSearcher.shortTable, 0, 0x40000),
            newHasher(cpu, 8, 18),
            new Hasher(doubleFastSearcher.shortHasher.multiplier, (64 - 18) >>> 0),
          ),
        ),
      );
    };
    return f();
  }
  return search(doubleFastSearcher);
}

export function doubleFastSearcherRunOnLongInput_U32Fn(
  cpu: D,
  doubleFastSearcher: Pinned<DoubleFastSearcher>,
  search: (a: Pinned<DoubleFastSearcher>) => u32 | null,
): u32 | null {
  "use inline";
  const x: [u32, u32] = doubleFastSearcherTableLogs(cpu, doubleFastSearcher);
  if (x[0] === 16 && x[1] === 15) {
    const f = (): u32 | null => {
      if (!(0x10000 <= doubleFastSearcher.longTable.length)) return null;
      if (!(0x8000 <= doubleFastSearcher.shortTable.length)) return null;
      return search(
        pinned(
          new DoubleFastSearcher(
            doubleFastSearcher.history.copy(),
            subarray(doubleFastSearcher.longTable, 0, 0x10000),
            subarray(doubleFastSearcher.shortTable, 0, 0x8000),
            newHasher(cpu, 8, 16),
            new Hasher(doubleFastSearcher.shortHasher.multiplier, (64 - 15) >>> 0),
          ),
        ),
      );
    };
    return f();
  }
  if (x[0] === 17 && x[1] === 16) {
    const f = (): u32 | null => {
      if (!(0x20000 <= doubleFastSearcher.longTable.length)) return null;
      if (!(0x10000 <= doubleFastSearcher.shortTable.length)) return null;
      return search(
        pinned(
          new DoubleFastSearcher(
            doubleFastSearcher.history.copy(),
            subarray(doubleFastSearcher.longTable, 0, 0x20000),
            subarray(doubleFastSearcher.shortTable, 0, 0x10000),
            newHasher(cpu, 8, 17),
            new Hasher(doubleFastSearcher.shortHasher.multiplier, (64 - 16) >>> 0),
          ),
        ),
      );
    };
    return f();
  }
  if (x[0] === 18 && x[1] === 18) {
    const f = (): u32 | null => {
      if (!(0x40000 <= doubleFastSearcher.longTable.length)) return null;
      if (!(0x40000 <= doubleFastSearcher.shortTable.length)) return null;
      return search(
        pinned(
          new DoubleFastSearcher(
            doubleFastSearcher.history.copy(),
            subarray(doubleFastSearcher.longTable, 0, 0x40000),
            subarray(doubleFastSearcher.shortTable, 0, 0x40000),
            newHasher(cpu, 8, 18),
            new Hasher(doubleFastSearcher.shortHasher.multiplier, (64 - 18) >>> 0),
          ),
        ),
      );
    };
    return f();
  }
  return search(doubleFastSearcher);
}

/** Unless it [`HAS_REPEATS`](Near::has_repeats) from the start, it returns where it does. */
export function doubleFastSearcherScanPrefix_AnyFalse(
  cpu: D,
  doubleFastSearcher: Pinned<DoubleFastSearcher>,
  near: Pinned<Near>,
  start: u32,
  progress: Pinned<MatchesProgress>,
): u32 | null {
  "use inline";
  const x: AtLeast8 | null = newAtLeast_8(cpu, near.history.prefix);
  if (x === null) return null;
  doubleFastSearcher.history.become(nearHistoryOf_Any8(cpu, near, x));
  const history = doubleFastSearcher.history;
  const index = (at: usize): u32 => (history.prefixIndex + (at >>> 0)) >>> 0;
  const position = (entry: One<u32>): usize => (entry[0] - history.prefixIndex) >>> 0;
  const matchLen = (at: usize, earlier: usize, known: u32): u32 =>
    (known + matchLenIn(cpu, history, ((at >>> 0) + known) >>> 0, history.prefix, ((earlier >>> 0) + known) >>> 0)) >>> 0;
  const hasBefore = (at: usize, offset: usize, value: u32): boolean | null => nearHasBefore_False8(cpu, near, x, at, offset, value);
  const repeatLen = (at: u32, offset: u32): u32 => nearRepeatLen_False(cpu, near, history, at, offset);
  const recent = progress.recent;
  let at: usize = start as usize;
  let recent2: usize = recent as usize;
  for (;;) {
    let step: usize = 1;
    let nextStep: usize = at + ZSTD_ENCODER_MATCHES_DOUBLE_FAST_SCAN_PREFIX_STEP_GROWS_AFTER;
    let ahead: usize = at + step;
    const found: u64 | null = atLeastWord_8(cpu, x, at);
    if (found === null) {
    }
    if (found === null) return null;
    let word: u64 = found;
    const at6 = hasherHash(cpu, doubleFastSearcher.longHasher, word);
    const found2: One<u32> | null = at6 < doubleFastSearcher.longTable.length ? oneOf<u32>(doubleFastSearcher.longTable, at6) : null;
    if (found2 === null) {
    }
    if (found2 === null) return null;
    let longEntry: One<u32> = found2;
    const to = longEntry;
    let long: usize = position(to);
    let x2: u32;
    block: {
      let x3: [usize, usize, u32, One<u32>];
      for (;;) {
        const found3: u64 | null = atLeastWord_8(cpu, x, ahead);
        if (found3 === null) {
        }
        if (found3 === null) return null;
        const at7 = hasherHash(cpu, doubleFastSearcher.shortHasher, word);
        const found4: One<u32> | null = at7 < doubleFastSearcher.shortTable.length ? oneOf<u32>(doubleFastSearcher.shortTable, at7) : null;
        if (found4 === null) {
        }
        if (found4 === null) return null;
        const short = position(found4);
        const to2 = longEntry;
        to2[0] = index(at);
        found4[0] = index(at);
        const x4: boolean | null = hasBefore(at + 1, recent2, int((word >> 8n) & 0xffffffffn));
        if (x4 === null) return null;
        if (x4) {
          const found5 = ((at >>> 0) + 1) >>> 0;
          const end = (found5 + repeatLen(found5, recent2 >>> 0)) >>> 0;
          matchesProgressStore(cpu, progress, OFFSET_VALUE_FIRST_REPEAT, [found5, end]);
          x2 = end;
          break block;
        }
        const at8 = hasherHash(cpu, doubleFastSearcher.longHasher, found3);
        const found5: One<u32> | null = at8 < doubleFastSearcher.longTable.length ? oneOf<u32>(doubleFastSearcher.longTable, at8) : null;
        if (found5 === null) {
        }
        if (found5 === null) return null;
        if (nearMatchesAt_Any8Fn(cpu, history, x, long, (it: u64): boolean => it === word)) {
          x3 = [at, long, matchLen(at, long, 8), found5];
          break;
        }
        const aheadLong = position(found5);
        if (nearMatchesAt_Any8Fn(cpu, history, x, short, (it: u64): boolean => int(it & 0xffffffffn) === int(word & 0xffffffffn))) {
          const len = matchLen(at, short, 4);
          if (aheadLong !== 0 && atLeastWord_8(cpu, x, aheadLong) === found3) {
            const aheadLen = matchLen(ahead, aheadLong, 8);
            if (aheadLen > len) {
              x3 = [ahead, aheadLong, aheadLen, found5];
              break;
            }
          }
          x3 = [at, short, len, found5];
          break;
        }
        if (ahead >= nextStep) {
          step++;
          nextStep += ZSTD_ENCODER_MATCHES_DOUBLE_FAST_SCAN_PREFIX_STEP_GROWS_AFTER;
        }
        at = ahead;
        word = found3;
        longEntry = found5;
        long = aheadLong;
        ahead += step;
      }
      const found3 = x3[0];
      const earlier = x3[1];
      const len = x3[2];
      const aheadEntry: One<u32> = x3[3];
      doubleFastSearcherPrefetchEntries(cpu, doubleFastSearcher, ((found3 >>> 0) + len) >>> 0);
      if (step < 4) aheadEntry[0] = index(ahead);
      const found4 = found3 >>> 0;
      const earlier2 = earlier >>> 0;
      const max = Math.min(earlier2, (found4 - progress.anchor) >>> 0);
      const before =
        max === 0 && doubleFastSearcher.longTable.length > CACHED_UP_TO
          ? 0
          : historyMatchLenBeforeIn(cpu, history, found4, history.prefix, earlier2, max);
      const offset = (found4 - earlier2) >>> 0;
      matchesProgressNoteOffset(cpu, progress, offset);
      matchesProgressStore(cpu, progress, (offset + OFFSET_VALUE_REPEATS) >>> 0, [(found4 - before) >>> 0, (found4 + len) >>> 0]);
      recent2 = offset;
      x2 = (found4 + len) >>> 0;
    }
    const x3: true | null = doubleFastSearcherInsertMatch(cpu, doubleFastSearcher, at >>> 0, x2);
    if (x3 === null) return null;
    at = x2;
    for (;;) {
      const found3: u64 | null = atLeastWord_8(cpu, x, at);
      if (found3 === null) {
      }
      if (found3 === null) return null;
      let holds: boolean = progress.second === 0;
      if (!holds) {
        const x4: boolean | null = hasBefore(at, progress.second, int(found3 & 0xffffffffn));
        if (x4 === null) return null;
        holds = !x4;
      }
      if (holds) break;
      const len = repeatLen(at >>> 0, progress.second);
      matchesProgressSwapOffsets(cpu, progress);
      recent2 = progress.recent;
      const at7 = hasherHash(cpu, doubleFastSearcher.shortHasher, found3);
      const found4: One<u32> | null = at7 < doubleFastSearcher.shortTable.length ? oneOf<u32>(doubleFastSearcher.shortTable, at7) : null;
      if (found4 === null) {
      }
      if (found4 === null) return null;
      found4[0] = index(at);
      const at8 = hasherHash(cpu, doubleFastSearcher.longHasher, found3);
      const found5: One<u32> | null = at8 < doubleFastSearcher.longTable.length ? oneOf<u32>(doubleFastSearcher.longTable, at8) : null;
      if (found5 === null) {
      }
      if (found5 === null) return null;
      found5[0] = index(at);
      matchesProgressStore(cpu, progress, OFFSET_VALUE_FIRST_REPEAT, [at >>> 0, ((at >>> 0) + len) >>> 0]);
      at = progress.anchor;
    }
    if (nearHasRepeats(cpu, progress, at >>> 0)) return at >>> 0;
  }
}

/** Unless it [`HAS_REPEATS`](Near::has_repeats) from the start, it returns where it does. */
export function doubleFastSearcherScanPrefix_AnyTrue(
  cpu: D,
  doubleFastSearcher: Pinned<DoubleFastSearcher>,
  near: Pinned<Near>,
  start: u32,
  progress: Pinned<MatchesProgress>,
): u32 | null {
  "use inline";
  const x: AtLeast8 | null = newAtLeast_8(cpu, near.history.prefix);
  if (x === null) return null;
  doubleFastSearcher.history.become(nearHistoryOf_Any8(cpu, near, x));
  const history = doubleFastSearcher.history;
  const index = (at: usize): u32 => (history.prefixIndex + (at >>> 0)) >>> 0;
  const position = (entry: One<u32>): usize => (entry[0] - history.prefixIndex) >>> 0;
  const matchLen = (at: usize, earlier: usize, known: u32): u32 =>
    (known + matchLenIn(cpu, history, ((at >>> 0) + known) >>> 0, history.prefix, ((earlier >>> 0) + known) >>> 0)) >>> 0;
  const hasBefore = (at: usize, offset: usize, value: u32): boolean | null => nearHasBefore_True8(cpu, near, x, at, offset, value);
  const repeatLen = (at: u32, offset: u32): u32 => nearRepeatLen_True(cpu, near, history, at, offset);
  const recent = progress.recent;
  let at: usize = start as usize;
  let recent2: usize = recent as usize;
  for (;;) {
    let step: usize = 1;
    let nextStep: usize = at + ZSTD_ENCODER_MATCHES_DOUBLE_FAST_SCAN_PREFIX_STEP_GROWS_AFTER;
    let ahead: usize = at + step;
    const found: u64 | null = atLeastWord_8(cpu, x, at);
    if (found === null) {
    }
    if (found === null) return null;
    let word: u64 = found;
    const at6 = hasherHash(cpu, doubleFastSearcher.longHasher, word);
    const found2: One<u32> | null = at6 < doubleFastSearcher.longTable.length ? oneOf<u32>(doubleFastSearcher.longTable, at6) : null;
    if (found2 === null) {
    }
    if (found2 === null) return null;
    let longEntry: One<u32> = found2;
    const to = longEntry;
    let long: usize = position(to);
    let x2: u32;
    block: {
      let x3: [usize, usize, u32, One<u32>];
      for (;;) {
        const found3: u64 | null = atLeastWord_8(cpu, x, ahead);
        if (found3 === null) {
        }
        if (found3 === null) return null;
        const at7 = hasherHash(cpu, doubleFastSearcher.shortHasher, word);
        const found4: One<u32> | null = at7 < doubleFastSearcher.shortTable.length ? oneOf<u32>(doubleFastSearcher.shortTable, at7) : null;
        if (found4 === null) {
        }
        if (found4 === null) return null;
        const short = position(found4);
        const to2 = longEntry;
        to2[0] = index(at);
        found4[0] = index(at);
        const x4: boolean | null = hasBefore(at + 1, recent2, int((word >> 8n) & 0xffffffffn));
        if (x4 === null) return null;
        if (x4) {
          const found5 = ((at >>> 0) + 1) >>> 0;
          const end = (found5 + repeatLen(found5, recent2 >>> 0)) >>> 0;
          matchesProgressStore(cpu, progress, OFFSET_VALUE_FIRST_REPEAT, [found5, end]);
          x2 = end;
          break block;
        }
        const at8 = hasherHash(cpu, doubleFastSearcher.longHasher, found3);
        const found5: One<u32> | null = at8 < doubleFastSearcher.longTable.length ? oneOf<u32>(doubleFastSearcher.longTable, at8) : null;
        if (found5 === null) {
        }
        if (found5 === null) return null;
        if (nearMatchesAt_Any8Fn(cpu, history, x, long, (it: u64): boolean => it === word)) {
          x3 = [at, long, matchLen(at, long, 8), found5];
          break;
        }
        const aheadLong = position(found5);
        if (nearMatchesAt_Any8Fn(cpu, history, x, short, (it: u64): boolean => int(it & 0xffffffffn) === int(word & 0xffffffffn))) {
          const len = matchLen(at, short, 4);
          if (aheadLong !== 0 && atLeastWord_8(cpu, x, aheadLong) === found3) {
            const aheadLen = matchLen(ahead, aheadLong, 8);
            if (aheadLen > len) {
              x3 = [ahead, aheadLong, aheadLen, found5];
              break;
            }
          }
          x3 = [at, short, len, found5];
          break;
        }
        if (ahead >= nextStep) {
          step++;
          nextStep += ZSTD_ENCODER_MATCHES_DOUBLE_FAST_SCAN_PREFIX_STEP_GROWS_AFTER;
        }
        at = ahead;
        word = found3;
        longEntry = found5;
        long = aheadLong;
        ahead += step;
      }
      const found3 = x3[0];
      const earlier = x3[1];
      const len = x3[2];
      const aheadEntry: One<u32> = x3[3];
      doubleFastSearcherPrefetchEntries(cpu, doubleFastSearcher, ((found3 >>> 0) + len) >>> 0);
      if (step < 4) aheadEntry[0] = index(ahead);
      const found4 = found3 >>> 0;
      const earlier2 = earlier >>> 0;
      const max = Math.min(earlier2, (found4 - progress.anchor) >>> 0);
      const before =
        max === 0 && doubleFastSearcher.longTable.length > CACHED_UP_TO
          ? 0
          : historyMatchLenBeforeIn(cpu, history, found4, history.prefix, earlier2, max);
      const offset = (found4 - earlier2) >>> 0;
      matchesProgressNoteOffset(cpu, progress, offset);
      matchesProgressStore(cpu, progress, (offset + OFFSET_VALUE_REPEATS) >>> 0, [(found4 - before) >>> 0, (found4 + len) >>> 0]);
      recent2 = offset;
      x2 = (found4 + len) >>> 0;
    }
    const x3: true | null = doubleFastSearcherInsertMatch(cpu, doubleFastSearcher, at >>> 0, x2);
    if (x3 === null) return null;
    at = x2;
    for (;;) {
      const found3: u64 | null = atLeastWord_8(cpu, x, at);
      if (found3 === null) {
      }
      if (found3 === null) return null;
      let holds: boolean = progress.second === 0;
      if (!holds) {
        const x4: boolean | null = hasBefore(at, progress.second, int(found3 & 0xffffffffn));
        if (x4 === null) return null;
        holds = !x4;
      }
      if (holds) break;
      const len = repeatLen(at >>> 0, progress.second);
      matchesProgressSwapOffsets(cpu, progress);
      recent2 = progress.recent;
      const at7 = hasherHash(cpu, doubleFastSearcher.shortHasher, found3);
      const found4: One<u32> | null = at7 < doubleFastSearcher.shortTable.length ? oneOf<u32>(doubleFastSearcher.shortTable, at7) : null;
      if (found4 === null) {
      }
      if (found4 === null) return null;
      found4[0] = index(at);
      const at8 = hasherHash(cpu, doubleFastSearcher.longHasher, found3);
      const found5: One<u32> | null = at8 < doubleFastSearcher.longTable.length ? oneOf<u32>(doubleFastSearcher.longTable, at8) : null;
      if (found5 === null) {
      }
      if (found5 === null) return null;
      found5[0] = index(at);
      matchesProgressStore(cpu, progress, OFFSET_VALUE_FIRST_REPEAT, [at >>> 0, ((at >>> 0) + len) >>> 0]);
      at = progress.anchor;
    }
  }
}

/** Unless it [`HAS_REPEATS`](Near::has_repeats) from the start, it returns where it does. */
export function doubleFastSearcherScanPrefix_PositionsTrue(
  cpu: D,
  doubleFastSearcher: Pinned<DoubleFastSearcher>,
  near: Pinned<Near>,
  start: u32,
  progress: Pinned<MatchesProgress>,
): u32 | null {
  "use inline";
  const x: AtLeast8 | null = newAtLeast_8(cpu, near.history.prefix);
  if (x === null) return null;
  doubleFastSearcher.history.become(nearHistoryOf_Positions8(cpu, near, x));
  const history = doubleFastSearcher.history;
  const index = (at: usize): u32 => (history.prefixIndex + (at >>> 0)) >>> 0;
  const position = (entry: One<u32>): usize => (entry[0] - history.prefixIndex) >>> 0;
  const matchLen = (at: usize, earlier: usize, known: u32): u32 =>
    (known + matchLenIn(cpu, history, ((at >>> 0) + known) >>> 0, history.prefix, ((earlier >>> 0) + known) >>> 0)) >>> 0;
  const hasBefore = (at: usize, offset: usize, value: u32): boolean | null => nearHasBefore_True8(cpu, near, x, at, offset, value);
  const repeatLen = (at: u32, offset: u32): u32 => nearRepeatLen_True(cpu, near, history, at, offset);
  const recent = progress.recent;
  let at: usize = start as usize;
  let recent2: usize = recent as usize;
  for (;;) {
    let step: usize = 1;
    let nextStep: usize = at + ZSTD_ENCODER_MATCHES_DOUBLE_FAST_SCAN_PREFIX_STEP_GROWS_AFTER;
    let ahead: usize = at + step;
    const found: u64 | null = atLeastWord_8(cpu, x, at);
    if (found === null) {
    }
    if (found === null) return null;
    let word: u64 = found;
    const at6 = hasherHash(cpu, doubleFastSearcher.longHasher, word);
    const found2: One<u32> | null = at6 < doubleFastSearcher.longTable.length ? oneOf<u32>(doubleFastSearcher.longTable, at6) : null;
    if (found2 === null) {
    }
    if (found2 === null) return null;
    let longEntry: One<u32> = found2;
    const to = longEntry;
    let long: usize = position(to);
    let x2: u32;
    block: {
      let x3: [usize, usize, u32, One<u32>];
      for (;;) {
        const found3: u64 | null = atLeastWord_8(cpu, x, ahead);
        if (found3 === null) {
        }
        if (found3 === null) return null;
        const at7 = hasherHash(cpu, doubleFastSearcher.shortHasher, word);
        const found4: One<u32> | null = at7 < doubleFastSearcher.shortTable.length ? oneOf<u32>(doubleFastSearcher.shortTable, at7) : null;
        if (found4 === null) {
        }
        if (found4 === null) return null;
        const short = position(found4);
        const to2 = longEntry;
        to2[0] = index(at);
        found4[0] = index(at);
        const x4: boolean | null = hasBefore(at + 1, recent2, int((word >> 8n) & 0xffffffffn));
        if (x4 === null) return null;
        if (x4) {
          const found5 = ((at >>> 0) + 1) >>> 0;
          const end = (found5 + repeatLen(found5, recent2 >>> 0)) >>> 0;
          matchesProgressStore(cpu, progress, OFFSET_VALUE_FIRST_REPEAT, [found5, end]);
          x2 = end;
          break block;
        }
        const at8 = hasherHash(cpu, doubleFastSearcher.longHasher, found3);
        const found5: One<u32> | null = at8 < doubleFastSearcher.longTable.length ? oneOf<u32>(doubleFastSearcher.longTable, at8) : null;
        if (found5 === null) {
        }
        if (found5 === null) return null;
        if (nearMatchesAt_Positions8Fn(cpu, history, x, long, (it: u64): boolean => it === word)) {
          x3 = [at, long, matchLen(at, long, 8), found5];
          break;
        }
        const aheadLong = position(found5);
        if (nearMatchesAt_Positions8Fn(cpu, history, x, short, (it: u64): boolean => int(it & 0xffffffffn) === int(word & 0xffffffffn))) {
          const len = matchLen(at, short, 4);
          if (aheadLong !== 0 && atLeastWord_8(cpu, x, aheadLong) === found3) {
            const aheadLen = matchLen(ahead, aheadLong, 8);
            if (aheadLen > len) {
              x3 = [ahead, aheadLong, aheadLen, found5];
              break;
            }
          }
          x3 = [at, short, len, found5];
          break;
        }
        if (ahead >= nextStep) {
          step++;
          nextStep += ZSTD_ENCODER_MATCHES_DOUBLE_FAST_SCAN_PREFIX_STEP_GROWS_AFTER;
        }
        at = ahead;
        word = found3;
        longEntry = found5;
        long = aheadLong;
        ahead += step;
      }
      const found3 = x3[0];
      const earlier = x3[1];
      const len = x3[2];
      const aheadEntry: One<u32> = x3[3];
      doubleFastSearcherPrefetchEntries(cpu, doubleFastSearcher, ((found3 >>> 0) + len) >>> 0);
      if (step < 4) aheadEntry[0] = index(ahead);
      const found4 = found3 >>> 0;
      const earlier2 = earlier >>> 0;
      const max = Math.min(earlier2, (found4 - progress.anchor) >>> 0);
      const before =
        max === 0 && doubleFastSearcher.longTable.length > CACHED_UP_TO
          ? 0
          : historyMatchLenBeforeIn(cpu, history, found4, history.prefix, earlier2, max);
      const offset = (found4 - earlier2) >>> 0;
      matchesProgressNoteOffset(cpu, progress, offset);
      matchesProgressStore(cpu, progress, (offset + OFFSET_VALUE_REPEATS) >>> 0, [(found4 - before) >>> 0, (found4 + len) >>> 0]);
      recent2 = offset;
      x2 = (found4 + len) >>> 0;
    }
    const x3: true | null = doubleFastSearcherInsertMatch(cpu, doubleFastSearcher, at >>> 0, x2);
    if (x3 === null) return null;
    at = x2;
    for (;;) {
      const found3: u64 | null = atLeastWord_8(cpu, x, at);
      if (found3 === null) {
      }
      if (found3 === null) return null;
      let holds: boolean = progress.second === 0;
      if (!holds) {
        const x4: boolean | null = hasBefore(at, progress.second, int(found3 & 0xffffffffn));
        if (x4 === null) return null;
        holds = !x4;
      }
      if (holds) break;
      const len = repeatLen(at >>> 0, progress.second);
      matchesProgressSwapOffsets(cpu, progress);
      recent2 = progress.recent;
      const at7 = hasherHash(cpu, doubleFastSearcher.shortHasher, found3);
      const found4: One<u32> | null = at7 < doubleFastSearcher.shortTable.length ? oneOf<u32>(doubleFastSearcher.shortTable, at7) : null;
      if (found4 === null) {
      }
      if (found4 === null) return null;
      found4[0] = index(at);
      const at8 = hasherHash(cpu, doubleFastSearcher.longHasher, found3);
      const found5: One<u32> | null = at8 < doubleFastSearcher.longTable.length ? oneOf<u32>(doubleFastSearcher.longTable, at8) : null;
      if (found5 === null) {
      }
      if (found5 === null) return null;
      found5[0] = index(at);
      matchesProgressStore(cpu, progress, OFFSET_VALUE_FIRST_REPEAT, [at >>> 0, ((at >>> 0) + len) >>> 0]);
      at = progress.anchor;
    }
  }
}
