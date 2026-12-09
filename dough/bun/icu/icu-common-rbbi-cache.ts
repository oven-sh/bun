// Made by tools/from-rust/bun.sh.
import { wrappingSub } from "../rust/core.ts";
import { Vec, partitionPoint, pinned } from "../rust/vec.ts";
import { usizeOfInt } from "../rust/integers.ts";
import { CACHE_NEAR, CACHE_SIZE } from "./constants.ts";
import { BreakCache } from "./records.ts";
import { Checkpoints } from "./records-2.ts";
import { DictionaryCache, Extras } from "./records-3.ts";
import { General } from "./records-4.ts";
import { RBBIData } from "./records-8.ts";
import { Segment, Segmenter, SideBuffer } from "./records-9.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { getSupplementary } from "./icu-common-utf16.ts";
import { breakCachePopulatePreceding } from "./icu-common-rbbi-cache-2.ts";
import { languageBreakEnginesDefault, languageBreakEnginesFindBreaks } from "./icu-common-brkeng.ts";
import {
  newGeneral,
  rbbiDataCategory,
  rbbiDataHandleNextFromSafePoint,
  rbbiDataHandleNextSequential,
  rbbiDataHandleSafePrevious,
} from "./icu-common-rbbi.ts";
import { rbbiDataIsWordLike } from "./icu-common-rbbidata.ts";

export function dictionaryCacheDefault(): DictionaryCache {
  "use inline";
  return new DictionaryCache(new Vec<i32>(), null, 0, 0, 0);
}

/** Returns `None` unless `start <= from_pos < limit`. */
export function dictionaryCacheFollowing(dictionaryCache: Pinned<DictionaryCache>, fromPos: i32): [i32, u16] | null {
  const x: usize | null = dictionaryCache.positionInCache;
  const sequential: usize | null = x !== null && x < dictionaryCache.breaks.length && dictionaryCache.breaks.room[x] === fromPos ? x : null;
  dictionaryCache.positionInCache = null as usize | null;
  if (!(dictionaryCache.breaks.length >= 2)) return null;
  const start = dictionaryCache.breaks.room[0];
  const limit = dictionaryCache.breaks.room[dictionaryCache.breaks.length - 1];
  if (fromPos >= limit || fromPos < start) return null;
  const position =
    sequential !== null
      ? sequential + 1
      : partitionPoint(dictionaryCache.breaks.room, 0, dictionaryCache.breaks.length, (given: i32): boolean => given <= fromPos);
  dictionaryCache.positionInCache = position;
  let x2: i32;
  if (position < dictionaryCache.breaks.length) {
    const value = dictionaryCache.breaks.room[position];
    x2 = value;
  } else {
    x2 = 0;
  }
  const statusIndex = x2 === limit ? dictionaryCache.lastRuleStatusIndex : dictionaryCache.innerRuleStatusIndex;
  return [x2, statusIndex];
}

/** Returns `None` unless `start < from_pos <= limit`. */
export function dictionaryCachePreceding(dictionaryCache: Pinned<DictionaryCache>, fromPos: i32): [i32, u16] | null {
  const x: usize | null = dictionaryCache.positionInCache;
  const wasAtStart = dictionaryCache.positionInCache === 0;
  const sequential: usize | null = x !== null && x < dictionaryCache.breaks.length && dictionaryCache.breaks.room[x] === fromPos ? x : null;
  dictionaryCache.positionInCache = null as usize | null;
  if (!(dictionaryCache.breaks.length >= 2)) return null;
  const start = dictionaryCache.breaks.room[0];
  const limit = dictionaryCache.breaks.room[dictionaryCache.breaks.length - 1];
  if (fromPos <= start || fromPos > limit) return null;
  let position: usize;
  if (fromPos === limit) {
    position = dictionaryCache.breaks.length - 2;
  } else {
    if (wasAtStart) return null;
    if (sequential !== null) {
      position = sequential - 1;
    } else {
      position =
        partitionPoint(dictionaryCache.breaks.room, 0, dictionaryCache.breaks.length, (given: i32): boolean => given < fromPos) - 1;
    }
  }
  dictionaryCache.positionInCache = position;
  const statusIndex = position === 0 ? dictionaryCache.firstRuleStatusIndex : dictionaryCache.innerRuleStatusIndex;
  let x2: i32;
  if (position < dictionaryCache.breaks.length) {
    const value = dictionaryCache.breaks.room[position];
    x2 = value;
  } else {
    x2 = 0;
  }
  return [x2, statusIndex];
}

export function newSegmenter(data: Pinned<RBBIData>, extras: Extras | null): Segmenter {
  const general: Pinned<General> | null = extras !== null ? newGeneral(extras) : null;
  const data2 = pinned(data.copy());
  const dictionaryCache = pinned(dictionaryCacheDefault());
  const languageBreakEngines = pinned(languageBreakEnginesDefault());
  return new Segmenter(data2.moved(), general, dictionaryCache.moved(), languageBreakEngines.moved(), false);
}

/** Leaves the segment undivided if any allocation has failed in this call. */
export function segmenterPopulateDictionary(segmenter: Pinned<Segmenter>, text: Lasting<u16[]>, given: [i32, u16], segment: Segment): void {
  const start = given[0];
  const status = given[1];
  if (((segment.end - start) | 0) <= 1) return;
  const cache = segmenter.dictionaryCache;
  const engines = segmenter.languageBreakEngines;
  cache.breaks.length = 0;
  const current = usizeOfInt(start);
  const end = usizeOfInt(segment.end);
  let current2: usize = current as usize;
  while (current2 < end) {
    let next: usize = current2;
    const at = next;
    let c: u32 = at < text.length ? text[at] : 0;
    next++;
    if ((c & 0xfffffc00) >>> 0 === 55296) {
      const at6 = next;
      if (at6 < text.length) {
        const c2 = text[at6];
        if ((c2 & 0xfffffc00) >>> 0 === 56320) {
          next++;
          c = getSupplementary(c, c2);
        }
      }
    }
    const c2 = c;
    const category = rbbiDataCategory(segmenter.data, c2, segmenter.general);
    if (category >= segmenter.data.dictCategoriesStart) {
      let result: usize | ThrownUErrorCode;
      try {
        result = languageBreakEnginesFindBreaks(engines, text, [current2, end], cache.breaks);
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      if (!(result instanceof ThrownUErrorCode)) {
        const runEnd = result as usize;
        next = runEnd;
      } else {
        break;
      }
    }
    current2 = next;
  }
  if (cache.breaks.length !== 0) {
    let result: true | ThrownUErrorCode;
    try {
      cache.breaks.insert(Math.min(0, cache.breaks.length), start);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    cache.breaks.push(segment.end);
    cache.positionInCache = 0;
    cache.firstRuleStatusIndex = status;
    cache.lastRuleStatusIndex = segment.ruleStatusIndex;
    cache.innerRuleStatusIndex = rbbiDataIsWordLike(segmenter.data) ? segment.ruleStatusIndex : 0;
  }
}

export function checkpointsDefault(): Checkpoints {
  "use inline";
  return new Checkpoints([0, 0], new Vec<[i32, u16]>());
}

/** Returns a checkpoint with at least `CACHE_SIZE` boundaries between it and `limit`, otherwise `start`. */
export function checkpointsResumePoint(checkpoints: Pinned<Checkpoints>, start: [i32, u16], limit: i32): [i32, u16] {
  if (!(start[0] === checkpoints.start[0] && start[1] === checkpoints.start[1])) {
    checkpoints.start = start;
    checkpoints.points.length = 0;
  }
  const before: usize = partitionPoint(
    checkpoints.points.room,
    0,
    checkpoints.points.length,
    (point: [i32, u16]): boolean => point[0] < limit,
  );
  let x: [i32, u16] | null;
  if (before >= 2) {
    const at = before - 2;
    x = at < checkpoints.points.length ? checkpoints.points.room[at] : null;
  } else {
    x = null;
  }
  return x !== null ? x : start;
}

export function sideBufferPush(sideBuffer: SideBuffer, position: i32, ruleStatusIdx: u16): void {
  "use inline";
  const index = sideBuffer.pushed & (CACHE_SIZE - 1);
  if (index < 128) sideBuffer.positions[index] = position;
  if (index < 128) sideBuffer.statuses[index] = ruleStatusIdx;
  sideBuffer.pushed++;
}

export function newBreakCache(): BreakCache {
  "use inline";
  return new BreakCache(0, 0, 0, 0, new Array<i32>(128).fill(0), new Array<u16>(128).fill(0), checkpointsDefault());
}

/** Returns a cache that holds only the current boundary. */
export function breakCacheCloneAtPosition(breakCache: BreakCache): BreakCache {
  const clone = newBreakCache();
  const x2 = breakCache.textIdx;
  const at = breakCache.bufIdx & (CACHE_SIZE - 1);
  let x: u16;
  if (at < 128) {
    const value = breakCache.statuses[at];
    x = value;
  } else {
    x = 0;
  }
  breakCacheReset(clone, x2, x);
  return clone;
}

export function breakCacheSet(breakCache: BreakCache, index: usize, position: i32, ruleStatusIdx: u16): void {
  "use inline";
  const at = index & (CACHE_SIZE - 1);
  if (at < 128) breakCache.boundaries[at] = position;
  const at6 = index & (CACHE_SIZE - 1);
  if (at6 < 128) breakCache.statuses[at6] = ruleStatusIdx;
}

/** Makes the boundary at `index` the iterator position, and returns it. */
export function breakCacheMoveTo(breakCache: BreakCache, index: usize): i32 {
  "use inline";
  breakCache.bufIdx = index & (CACHE_SIZE - 1);
  const at = index & (CACHE_SIZE - 1);
  let x: i32;
  if (at < 128) {
    const value = breakCache.boundaries[at];
    x = value;
  } else {
    x = 0;
  }
  breakCache.textIdx = x;
  return breakCache.textIdx;
}

export function breakCacheReset(breakCache: BreakCache, pos: i32, ruleStatus: u16): void {
  breakCache.startBufIdx = 0;
  breakCache.endBufIdx = 0;
  breakCache.textIdx = pos;
  breakCache.bufIdx = 0;
  breakCacheSet(breakCache, 0, pos, ruleStatus);
}

/** Moves to `pos` or to the preceding boundary. Returns false if `pos` is outside the cached range. */
export function breakCacheSeek(breakCache: BreakCache, pos: i32): boolean {
  const at = breakCache.startBufIdx & (CACHE_SIZE - 1);
  let x: i32;
  if (at < 128) {
    const value = breakCache.boundaries[at];
    x = value;
  } else {
    x = 0;
  }
  let holds: boolean = pos < x;
  if (!holds) {
    const at6 = breakCache.endBufIdx & (CACHE_SIZE - 1);
    let x2: i32;
    if (at6 < 128) {
      const value = breakCache.boundaries[at6];
      x2 = value;
    } else {
      x2 = 0;
    }
    holds = pos > x2;
  }
  if (holds) return false;
  const at6 = breakCache.startBufIdx & (CACHE_SIZE - 1);
  let x2: i32;
  if (at6 < 128) {
    const value = breakCache.boundaries[at6];
    x2 = value;
  } else {
    x2 = 0;
  }
  if (pos === x2) {
    breakCache.bufIdx = breakCache.startBufIdx;
    breakCache.textIdx = pos;
    return true;
  }
  const at7 = breakCache.endBufIdx & (CACHE_SIZE - 1);
  let x3: i32;
  if (at7 < 128) {
    const value = breakCache.boundaries[at7];
    x3 = value;
  } else {
    x3 = 0;
  }
  if (pos === x3) {
    breakCache.bufIdx = breakCache.endBufIdx;
    breakCache.textIdx = pos;
    return true;
  }
  let min: usize = breakCache.startBufIdx;
  let max: usize = min + (wrappingSub(breakCache.endBufIdx, min) & (CACHE_SIZE - 1));
  while (min !== max) {
    const probe = 0 + Math.trunc((min + max) / 2);
    const at8 = probe & (CACHE_SIZE - 1);
    let x4: i32;
    if (at8 < 128) {
      const value = breakCache.boundaries[at8];
      x4 = value;
    } else {
      x4 = 0;
    }
    const x5: [usize, usize] = x4 > pos ? [min, probe] : [probe + 1, max];
    const lhs = x5[0];
    const lhs2 = x5[1];
    min = lhs;
    max = lhs2;
  }
  breakCacheMoveTo(breakCache, wrappingSub(max, 1));
  return true;
}

export function breakCacheAddFollowing(breakCache: BreakCache, position: i32, ruleStatusIdx: u16): void {
  const nextIdx = (breakCache.endBufIdx + 1) & (CACHE_SIZE - 1);
  if (nextIdx === breakCache.startBufIdx) breakCache.startBufIdx = (breakCache.startBufIdx + 6) & (CACHE_SIZE - 1);
  breakCacheSet(breakCache, nextIdx, position, ruleStatusIdx);
  breakCache.endBufIdx = nextIdx;
}

export function breakCacheAddPreceding(breakCache: BreakCache, position: i32, ruleStatusIdx: u16): void {
  const nextIdx = wrappingSub(breakCache.startBufIdx, 1) & (CACHE_SIZE - 1);
  if (nextIdx === breakCache.endBufIdx) breakCache.endBufIdx = wrappingSub(breakCache.endBufIdx, 1) & (CACHE_SIZE - 1);
  breakCacheSet(breakCache, nextIdx, position, ruleStatusIdx);
  breakCache.startBufIdx = nextIdx;
}

/** Returns the new position, or `None` at the end of the text. */
export function breakCacheNext(breakCache: BreakCache, segmenter: Pinned<Segmenter>, text: Lasting<u16[]>): i32 | null {
  "use inline";
  if (breakCache.bufIdx === breakCache.endBufIdx) return breakCacheNextOl(breakCache, segmenter, text);
  return breakCacheMoveTo(breakCache, breakCache.bufIdx + 1);
}

export function breakCacheFollowing(breakCache: BreakCache, segmenter: Pinned<Segmenter>, text: Lasting<u16[]>, startPos: i32): i32 | null {
  if (startPos !== breakCache.textIdx) breakCacheSeekOrPopulate(breakCache, segmenter, text, startPos);
  return breakCacheNext(breakCache, segmenter, text);
}

export function breakCachePreceding(breakCache: BreakCache, segmenter: Pinned<Segmenter>, text: Lasting<u16[]>, startPos: i32): i32 | null {
  breakCacheSeekOrPopulate(breakCache, segmenter, text, startPos);
  if (startPos === breakCache.textIdx) return breakCachePrevious(breakCache, segmenter, text);
  return breakCache.textIdx;
}

export function breakCacheNextOl(breakCache: BreakCache, segmenter: Pinned<Segmenter>, text: Lasting<u16[]>): i32 | null {
  "use noinline";
  const hasMoved = breakCachePopulateFollowing(breakCache, segmenter, text);
  breakCacheDiscardAfterAllocFailure(breakCache, segmenter);
  return hasMoved ? breakCache.textIdx : null;
}

/** Returns the new position, or `None` at the start of the text. */
export function breakCachePrevious(breakCache: BreakCache, segmenter: Pinned<Segmenter>, text: Lasting<u16[]>): i32 | null {
  "use inline";
  if (breakCache.bufIdx === breakCache.startBufIdx) return breakCachePreviousOl(breakCache, segmenter, text);
  return breakCacheMoveTo(breakCache, wrappingSub(breakCache.bufIdx, 1));
}

export function breakCachePreviousOl(breakCache: BreakCache, segmenter: Pinned<Segmenter>, text: Lasting<u16[]>): i32 | null {
  "use noinline";
  const hasMoved = breakCachePopulatePreceding(breakCache, segmenter, text);
  breakCacheDiscardAfterAllocFailure(breakCache, segmenter);
  return hasMoved ? breakCache.textIdx : null;
}

/** Drops all boundaries except the current one if the ring holds a segment left undivided by an allocation failure. */
export function breakCacheDiscardAfterAllocFailure(breakCache: BreakCache, segmenter: Pinned<Segmenter>): void {
  const old = segmenter.allocFailedInSegment;
  segmenter.allocFailedInSegment = false as boolean;
  if (old) {
    const x2 = breakCache.textIdx;
    const at = breakCache.bufIdx & (CACHE_SIZE - 1);
    let x: u16;
    if (at < 128) {
      const value = breakCache.statuses[at];
      x = value;
    } else {
      x = 0;
    }
    breakCacheReset(breakCache, x2, x);
    return;
  }
}

/** Moves to `position`, which is not negative, or to the preceding boundary. */
export function breakCacheSeekOrPopulate(breakCache: BreakCache, segmenter: Pinned<Segmenter>, text: Lasting<u16[]>, position: i32): void {
  "use inline";
  if (!breakCacheSeek(breakCache, position)) {
    breakCachePopulateNear(breakCache, segmenter, text, position);
    return;
  }
}

export function breakCachePopulateNear(breakCache: BreakCache, segmenter: Pinned<Segmenter>, text: Lasting<u16[]>, position: i32): void {
  "use noinline";
  const x: [i32, u16] | null = breakCacheFindResetBoundary(breakCache, segmenter, text, position);
  if (x !== null) {
    const start = x[0];
    const ruleStatus = x[1];
    breakCacheReset(breakCache, start, ruleStatus);
  }
  breakCacheExtendTo(breakCache, segmenter, text, position);
  breakCacheDiscardAfterAllocFailure(breakCache, segmenter);
}

/** Returns the boundary near `position` to which the cache is reset, or `None` to keep the cache. */
export function breakCacheFindResetBoundary(
  breakCache: BreakCache,
  given: Pinned<Segmenter>,
  text: Lasting<u16[]>,
  position: i32,
): [i32, u16] | null {
  const data = given.data;
  const at = breakCache.startBufIdx & (CACHE_SIZE - 1);
  let x: i32;
  if (at < 128) {
    const value = breakCache.boundaries[at];
    x = value;
  } else {
    x = 0;
  }
  const at6 = breakCache.endBufIdx & (CACHE_SIZE - 1);
  let x2: i32;
  if (at6 < 128) {
    const value = breakCache.boundaries[at6];
    x2 = value;
  } else {
    x2 = 0;
  }
  if (position > ((x - CACHE_NEAR) | 0) && position < ((x2 + CACHE_NEAR) | 0)) return null;
  if (position <= CACHE_NEAR) return [0, 0];
  const backupPos = rbbiDataHandleSafePrevious(data, text, position, given.general);
  if (x2 < position && x2 >= ((backupPos - CACHE_NEAR) | 0)) return null;
  if (backupPos < CACHE_NEAR) return x > ((position + CACHE_NEAR) | 0) ? [0, 0] : null;
  const segment: [i32, Segment] | null = rbbiDataHandleNextFromSafePoint(data, text, backupPos, null, given.general);
  let x3: [i32, u16];
  if (segment !== null) {
    const it = segment[1];
    x3 = [it.end, it.ruleStatusIndex];
  } else {
    x3 = [text.length, 0];
  }
  return x3;
}

export function breakCacheExtendTo(breakCache: BreakCache, segmenter: Pinned<Segmenter>, text: Lasting<u16[]>, position: i32): void {
  const at = breakCache.endBufIdx & (CACHE_SIZE - 1);
  let x: i32;
  if (at < 128) {
    const value = breakCache.boundaries[at];
    x = value;
  } else {
    x = 0;
  }
  if (x < position) {
    for (;;) {
      const at6 = breakCache.endBufIdx & (CACHE_SIZE - 1);
      let x2: i32;
      if (at6 < 128) {
        const value = breakCache.boundaries[at6];
        x2 = value;
      } else {
        x2 = 0;
      }
      if (!(x2 < position && breakCachePopulateFollowing(breakCache, segmenter, text))) break;
    }
    breakCacheMoveTo(breakCache, breakCache.endBufIdx);
    while (breakCache.textIdx > position) {
      breakCachePrevious(breakCache, segmenter, text);
    }
    return;
  }
  const at6 = breakCache.startBufIdx & (CACHE_SIZE - 1);
  let x2: i32;
  if (at6 < 128) {
    const value = breakCache.boundaries[at6];
    x2 = value;
  } else {
    x2 = 0;
  }
  if (x2 > position) {
    for (;;) {
      const at7 = breakCache.startBufIdx & (CACHE_SIZE - 1);
      let x3: i32;
      if (at7 < 128) {
        const value = breakCache.boundaries[at7];
        x3 = value;
      } else {
        x3 = 0;
      }
      if (!(x3 > position)) break;
      breakCachePopulatePreceding(breakCache, segmenter, text);
    }
    breakCacheMoveTo(breakCache, breakCache.startBufIdx);
    while (breakCache.textIdx < position && breakCacheNext(breakCache, segmenter, text) !== null) {}
    if (breakCache.textIdx > position) {
      breakCachePrevious(breakCache, segmenter, text);
      return;
    }
    return;
  }
}

/** Adds boundaries after the last one and moves to the first new one. Returns false at the end of the text. */
export function breakCachePopulateFollowing(breakCache: BreakCache, segmenter: Pinned<Segmenter>, text: Lasting<u16[]>): boolean {
  const at = breakCache.endBufIdx & (CACHE_SIZE - 1);
  let x: i32;
  if (at < 128) {
    const value = breakCache.boundaries[at];
    x = value;
  } else {
    x = 0;
  }
  const x2: [i32, u16] | null = dictionaryCacheFollowing(segmenter.dictionaryCache, x);
  if (x2 !== null) {
    const pos = x2[0];
    const ruleStatusIdx = x2[1];
    breakCacheAddFollowing(breakCache, pos, ruleStatusIdx);
    breakCacheMoveTo(breakCache, breakCache.endBufIdx);
    return true;
  }
  const segment: Segment | null = rbbiDataHandleNextSequential(segmenter.data, text, x, segmenter.general);
  if (segment === null) return false;
  if (segment.hasDictionaryCharacters) {
    const at6 = breakCache.endBufIdx & (CACHE_SIZE - 1);
    let x3: u16;
    if (at6 < 128) {
      const value = breakCache.statuses[at6];
      x3 = value;
    } else {
      x3 = 0;
    }
    segmenterPopulateDictionary(segmenter, text, [x, x3], segment);
    const x4: [i32, u16] | null = dictionaryCacheFollowing(segmenter.dictionaryCache, x);
    if (x4 !== null) {
      const pos = x4[0];
      const ruleStatusIdx = x4[1];
      breakCacheAddFollowing(breakCache, pos, ruleStatusIdx);
      breakCacheMoveTo(breakCache, breakCache.endBufIdx);
      return true;
    }
  }
  breakCacheAddFollowing(breakCache, segment.end, segment.ruleStatusIndex);
  breakCacheMoveTo(breakCache, breakCache.endBufIdx);
  for (let i = 0; i < 6; i++) {
    const at6 = breakCache.endBufIdx & (CACHE_SIZE - 1);
    let x3: i32;
    if (at6 < 128) {
      const value = breakCache.boundaries[at6];
      x3 = value;
    } else {
      x3 = 0;
    }
    const segment2: Segment | null = rbbiDataHandleNextSequential(segmenter.data, text, x3, segmenter.general);
    if (segment2 !== null && !segment2.hasDictionaryCharacters) {
      breakCacheAddFollowing(breakCache, segment2.end, segment2.ruleStatusIndex);
    } else {
      break;
    }
  }
  return true;
}
