// Made by tools/from-rust/bun.sh.
import { wrappingSub } from "../rust/core.ts";
import { CACHE_SIZE } from "./constants.ts";
import { BreakCache } from "./records.ts";
import { General } from "./records-4.ts";
import { Segment, Segmenter, SideBuffer } from "./records-9.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import {
  breakCacheAddPreceding,
  breakCacheMoveTo,
  checkpointsResumePoint,
  dictionaryCacheFollowing,
  dictionaryCachePreceding,
  segmenterPopulateDictionary,
  sideBufferPush,
} from "./icu-common-rbbi-cache.ts";
import { rbbiDataHandleNext, rbbiDataHandleNextFromSafePoint, rbbiDataHandleSafePrevious } from "./icu-common-rbbi.ts";

/** Adds boundaries before the first one and moves to the last new one. Returns false at the start of the text. */
export function breakCachePopulatePreceding(breakCache: BreakCache, segmenter: Pinned<Segmenter>, text: Lasting<u16[]>): boolean {
  const at = breakCache.startBufIdx & (CACHE_SIZE - 1);
  let x: i32;
  if (at < 128) {
    const value = breakCache.boundaries[at];
    x = value;
  } else {
    x = 0;
  }
  if (x <= 0) return false;
  const x2: [i32, u16] | null = dictionaryCachePreceding(segmenter.dictionaryCache, x);
  if (x2 !== null) {
    const position = x2[0];
    const positionStatusIdx = x2[1];
    breakCacheAddPreceding(breakCache, position, positionStatusIdx);
    breakCacheMoveTo(breakCache, breakCache.startBufIdx);
    return true;
  }
  const start: [i32, u16] = boundaryBefore(segmenter, text, x);
  const x3: [i32, u16] = checkpointsResumePoint(breakCache.checkpoints, start, x);
  let position: i32 = x3[0];
  let positionStatusIdx: u16 = x3[1];
  let isPlain: boolean = true as boolean;
  const sideBuffer = new SideBuffer(new Array<i32>(128).fill(0), new Array<u16>(128).fill(0), 0);
  sideBufferPush(sideBuffer, position, positionStatusIdx);
  while (position < x) {
    let prevPosition: i32 = position;
    const prevStatusIdx = positionStatusIdx;
    const segment: Segment | null = rbbiDataHandleNext(segmenter.data, text, position, segmenter.general);
    if (segment === null) break;
    position = segment.end;
    positionStatusIdx = segment.ruleStatusIndex;
    isPlain &&= !segment.hasDictionaryCharacters;
    if (isPlain && sideBuffer.pushed % CACHE_SIZE === 0) {
      const point = position;
      const point2 = positionStatusIdx;
      if (
        !(breakCache.checkpoints.points.length > 0) ||
        breakCache.checkpoints.points.room[breakCache.checkpoints.points.length - 1][0] < point
      ) {
        let result: true | null;
        try {
          breakCache.checkpoints.points.push([point, point2]);
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result = null;
        }
      }
    }
    let segmentHandledByDictionary: boolean = false as boolean;
    if (segment.hasDictionaryCharacters) {
      segmenterPopulateDictionary(segmenter, text, [prevPosition, prevStatusIdx], segment);
      for (;;) {
        const following: [i32, u16] | null = dictionaryCacheFollowing(segmenter.dictionaryCache, prevPosition);
        if (following === null) break;
        const lhs = following[0];
        const lhs2 = following[1];
        position = lhs;
        positionStatusIdx = lhs2;
        segmentHandledByDictionary = true as boolean;
        if (position >= x) break;
        sideBufferPush(sideBuffer, position, positionStatusIdx);
        prevPosition = position;
      }
    }
    if (!segmentHandledByDictionary && position < x) sideBufferPush(sideBuffer, position, positionStatusIdx);
  }
  const lastNewIdx = wrappingSub(breakCache.startBufIdx, 1);
  const from = Math.max(sideBuffer.pushed - CACHE_SIZE, 0);
  const end = sideBuffer.pushed;
  for (let i = end - 1; i >= from; i--) {
    const index = i & (CACHE_SIZE - 1);
    let x4: i32;
    if (index < 128) {
      const value = sideBuffer.positions[index];
      x4 = value;
    } else {
      x4 = 0;
    }
    let x5: u16;
    if (index < 128) {
      const value = sideBuffer.statuses[index];
      x5 = value;
    } else {
      x5 = 0;
    }
    breakCacheAddPreceding(breakCache, x4, x5);
  }
  breakCacheMoveTo(breakCache, lastNewIdx);
  return true;
}

export function boundaryBefore(segmenter: Pinned<Segmenter>, text: Lasting<u16[]>, limit: i32): [i32, u16] {
  const data = segmenter.data;
  let backupPosition: i32 = limit;
  let rounds: i32 = 0 as i32;
  let later: [i32, Segment] | null = null as [i32, Segment] | null;
  while (backupPosition > 30) {
    backupPosition = rbbiDataHandleSafePrevious(data, text, (backupPosition - 30) | 0, segmenter.general);
    if (backupPosition === 0) break;
    const x: [i32, Segment] | null = rbbiDataHandleNextFromSafePoint(data, text, backupPosition, later, segmenter.general);
    if (x === null) break;
    const start = x[0];
    const segment = x[1];
    if (segment.end < limit) return [segment.end, segment.ruleStatusIndex];
    rounds = (rounds + 1) | 0;
    const x2: Pinned<General> | null = segmenter.general;
    let holds: boolean;
    if (x2 !== null) {
      const old = x2.missedLookAhead;
      x2.missedLookAhead = false as boolean;
      holds = old;
    } else {
      holds = false;
    }
    later = rounds >= 32 && !holds ? [start, segment] : null;
  }
  return [0, 0];
}
