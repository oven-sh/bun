// Made by tools/from-rust/bun.sh.
import { bitOf, subarray } from "dough";
import { Vec, partitionPoint, pinned, vecCopied } from "../rust/vec.ts";
import { UNISET_MAX_VALUE } from "./constants-3.ts";
import { UnicodeSet } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { bmpSetContains, newBMPSet } from "./icu-common-bmpset.ts";
import { trySplice_U32 } from "./icu-common-memory.ts";

/** Returns the number of elements of the ascending `list` up to `c`. */
export function findCodePoint(list: Lasting<u32[]>, c: u32): usize {
  "use inline";
  if (list.length >= 1) {
    const last = list[list.length - 1];
    if (last <= c) return list.length;
  }
  if (list.length >= 1) {
    const first = list[0];
    if (first <= c) return partitionPoint(list, 0, list.length, (given: u32): boolean => given <= c);
  }
  return 0;
}

export function unicodeSetContains(unicodeSet: Pinned<UnicodeSet>, c: u32): boolean {
  "use inline";
  const bmpSet = unicodeSet.bmpSet;
  if (bmpSet !== null) return bmpSetContains(bmpSet, unicodeSet.list.all(), c);
  return (findCodePoint(unicodeSet.list.all(), c) & 1) !== 0;
}

export function unicodeSetContainsSomeRange(unicodeSet: Pinned<UnicodeSet>, start: u32, end: u32): boolean {
  const i = findCodePoint(unicodeSet.list.all(), start);
  return (i & 1) !== 0 || (i < unicodeSet.list.length && unicodeSet.list.room[i] <= end);
}

/** Requires `start <= end <= 0x10ffff`. */
export function unicodeSetAddRange(unicodeSet: Pinned<UnicodeSet>, start: u32, end: u32): void {
  const limit = (end + 1) >>> 0;
  if (!(unicodeSet.list.length > 0) || unicodeSet.list.room[unicodeSet.list.length - 1] < start) {
    unicodeSet.list.pushAll(start, limit);
    return;
  }
  const from = start >= 1 ? findCodePoint(unicodeSet.list.all(), start - 1) : 0;
  let x: Lasting<u32[]>;
  if (from <= unicodeSet.list.length) {
    const value: Lasting<u32[]> = subarray(unicodeSet.list.room, from, unicodeSet.list.length);
    x = value;
  } else {
    x = [];
  }
  let count = 0;
  for (const item of x) {
    if (!(item <= limit)) break;
    count++;
  }
  const to = from + count;
  const x3 = from & 1;
  const x4 = to & 1;
  const boundaries: Lasting<u32[]> = x3 === 0 && x4 === 0 ? [start, limit] : x3 === 0 ? [start] : x4 === 0 ? [limit] : [];
  let result: true | ThrownUErrorCode;
  try {
    trySplice_U32(unicodeSet.list, from, to, boundaries);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
}

/** Keeps the code points for which `keeps(is in self, is in other)` holds. */
export function unicodeSetCombine(
  unicodeSet: Pinned<UnicodeSet>,
  other: Pinned<UnicodeSet>,
  keeps: (a: boolean, b: boolean) => boolean,
): void {
  const merged = pinned(new Vec<u32>());
  let i: usize = 0 as usize;
  let j: usize = 0 as usize;
  let boundary: u32 | null = 0 as u32 | null;
  for (;;) {
    const x: u32 | null = boundary;
    if (!(x !== null && x <= UNISET_MAX_VALUE)) break;
    const at = i;
    i += bitOf(at < unicodeSet.list.length && unicodeSet.list.room[at] === x);
    const at6 = j;
    j += bitOf(at6 < other.list.length && other.list.room[at6] === x);
    if (keeps((i & 1) !== 0, (j & 1) !== 0) !== ((merged.length & 1) !== 0)) merged.push(x);
    const at7 = i;
    const all: Lasting<u32[]> = at7 < unicodeSet.list.length ? [unicodeSet.list.room[at7]] : [];
    const at8 = j;
    const all2: Lasting<u32[]> = at8 < other.list.length ? [other.list.room[at8]] : [];
    let best: u32 | null = null;
    let top: u32 | null = null;
    {
      for (const item of all) {
        if (top === null || (item < top ? -1 : bitOf(item > top)) < 0) {
          best = item;
          top = item;
        }
      }
      for (const item of all2) {
        if (top === null || (item < top ? -1 : bitOf(item > top)) < 0) {
          best = item;
          top = item;
        }
      }
    }
    const found: u32 | null = best;
    boundary = found !== null ? found : null;
  }
  if ((merged.length & 1) !== 0) merged.push(UNISET_MAX_VALUE + 1);
  unicodeSet.list.become(merged);
}

/** Returns `None` if `units` is too short or a range is not valid. ICU4C: uset.cpp, uset_getSerializedSet */
export function unicodeSetAddSerialized_CopiedIterU16(unicodeSet: Pinned<UnicodeSet>, units: Lasting<u16[]>): true | null {
  let left: Lasting<u16[]> = units;
  let found: u32 | null = null;
  for (;;) {
    const left2: Lasting<u16[]> = left;
    if (!(left2.length > 0)) break;
    left = subarray(left2, 1);
    found = left2[0];
    break;
  }
  const result: u32 | null = found;
  if (result === null) return null;
  const length = result & 0x7fff;
  let bmpLength: u32;
  if ((result & 0x8000) !== 0) {
    let found2: u32 | null = null;
    for (;;) {
      const left2: Lasting<u16[]> = left;
      if (!(left2.length > 0)) break;
      left = subarray(left2, 1);
      found2 = left2[0];
      break;
    }
    const result2: u32 | null = found2;
    if (result2 === null) return null;
    bmpLength = result2;
  } else {
    bmpLength = length;
  }
  let start: u32 | null = null as u32 | null;
  if (!(length >= bmpLength)) return null;
  const end = (bmpLength + (0 + Math.trunc((length - bmpLength) / 2))) >>> 0;
  for (let i = 0; i < end; i++) {
    let found2: u32 | null = null;
    for (;;) {
      const left2: Lasting<u16[]> = left;
      if (!(left2.length > 0)) break;
      left = subarray(left2, 1);
      found2 = left2[0];
      break;
    }
    const result2: u32 | null = found2;
    if (result2 === null) return null;
    let boundary: u32 = result2;
    if (i >= bmpLength) {
      const x = (boundary << 16) >>> 0;
      let found3: u32 | null = null;
      for (;;) {
        const left2: Lasting<u16[]> = left;
        if (!(left2.length > 0)) break;
        left = subarray(left2, 1);
        found3 = left2[0];
        break;
      }
      const result3: u32 | null = found3;
      if (result3 === null) return null;
      boundary = (x | result3) >>> 0;
    }
    const old = start;
    start = null as u32 | null;
    if (old === null) {
      start = boundary <= UNISET_MAX_VALUE ? boundary : null;
    } else if (old !== null && old < boundary && boundary <= UNISET_MAX_VALUE + 1) {
      unicodeSetAddRange(unicodeSet, old, (boundary - 1) >>> 0);
    } else {
      return null;
    }
  }
  const start2: u32 | null = start;
  if (start2 !== null) unicodeSetAddRange(unicodeSet, start2, UNISET_MAX_VALUE);
  return true;
}

/** Returns `None` if `units` is too short or a range is not valid. ICU4C: uset.cpp, uset_getSerializedSet */
export function unicodeSetAddSerialized_MapIterU8s2Fn(unicodeSet: Pinned<UnicodeSet>, units: Lasting<u16[]>): true | null {
  let left: Lasting<u16[]> = units;
  let found: u32 | null = null;
  for (;;) {
    const left2: Lasting<u16[]> = left;
    if (!(left2.length > 0)) break;
    left = subarray(left2, 1);
    const item = left2[0];
    found = item;
    break;
  }
  const result: u32 | null = found;
  if (result === null) return null;
  const length = result & 0x7fff;
  let bmpLength: u32;
  if ((result & 0x8000) !== 0) {
    let found2: u32 | null = null;
    for (;;) {
      const left2: Lasting<u16[]> = left;
      if (!(left2.length > 0)) break;
      left = subarray(left2, 1);
      const item = left2[0];
      found2 = item;
      break;
    }
    const result2: u32 | null = found2;
    if (result2 === null) return null;
    bmpLength = result2;
  } else {
    bmpLength = length;
  }
  let start: u32 | null = null as u32 | null;
  if (!(length >= bmpLength)) return null;
  const end = (bmpLength + (0 + Math.trunc((length - bmpLength) / 2))) >>> 0;
  for (let i = 0; i < end; i++) {
    let found2: u32 | null = null;
    for (;;) {
      const left2: Lasting<u16[]> = left;
      if (!(left2.length > 0)) break;
      left = subarray(left2, 1);
      const item = left2[0];
      found2 = item;
      break;
    }
    const result2: u32 | null = found2;
    if (result2 === null) return null;
    let boundary: u32 = result2;
    if (i >= bmpLength) {
      const x = (boundary << 16) >>> 0;
      let found3: u32 | null = null;
      for (;;) {
        const left2: Lasting<u16[]> = left;
        if (!(left2.length > 0)) break;
        left = subarray(left2, 1);
        const item = left2[0];
        found3 = item;
        break;
      }
      const result3: u32 | null = found3;
      if (result3 === null) return null;
      boundary = (x | result3) >>> 0;
    }
    const old = start;
    start = null as u32 | null;
    if (old === null) {
      start = boundary <= UNISET_MAX_VALUE ? boundary : null;
    } else if (old !== null && old < boundary && boundary <= UNISET_MAX_VALUE + 1) {
      unicodeSetAddRange(unicodeSet, old, (boundary - 1) >>> 0);
    } else {
      return null;
    }
  }
  const start2: u32 | null = start;
  if (start2 !== null) unicodeSetAddRange(unicodeSet, start2, UNISET_MAX_VALUE);
  return true;
}

/** Builds the tables that speed up `contains`. The set must not change afterwards. */
export function unicodeSetFreeze(unicodeSet: Pinned<UnicodeSet>): void {
  "use inline";
  unicodeSet.list.become(vecCopied<u32>(unicodeSet.list.all()));
  unicodeSet.bmpSet = pinned(newBMPSet(unicodeSet.list.all()));
}
