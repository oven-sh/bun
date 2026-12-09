// Made by tools/from-rust/bun.sh.
import { bitOf, load32, subarray, u64, wrapU64 } from "dough";
import { unreachable } from "../rust/core.ts";
import { ThrownUsize } from "../rust/lists.ts";
import { NOTHING, cut, kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { zeros } from "../rust/buf.ts";
import { Vec, filled, pinned, searchBy } from "../rust/vec.ts";
import { oneOf } from "../rust/pointers.ts";
import type { One } from "../rust/pointers.ts";
import {
  COLLATIONITERATOR_NO_CODE_POINT,
  COMMON_SEC_AND_TER_CE,
  FALLBACK_CE32,
  HANGUL_BASE,
  HANGUL_TAG,
  JAMO_L_COUNT,
  JAMO_T_COUNT,
  JAMO_V_COUNT,
  LONG_PRIMARY_CE32_LOW_BYTE,
} from "./constants.ts";
import { NO_CE, PREFIX_TAG, SPECIAL_CE32_LOW_BYTE, T_INDEX_BASE } from "./constants-2.ts";
import { U_MEMORY_ALLOCATION_ERROR } from "./constants-3.ts";
import { Appender, BinaryHeapReverseU32 } from "./records.ts";
import {
  CollationData,
  CollationIteratorFcdUtf16Text,
  CollationiteratorSlotsU64408Kind,
  CollationiteratorSlotsU84040Kind,
} from "./records-2.ts";
import type { CollationiteratorSlotsU64408, CollationiteratorSlotsU84040 } from "./records-2.ts";
import { FcdUtf16Text } from "./records-3.ts";
import { Mark, MaybeStackU64408, MaybeStackU84040 } from "./records-6.ts";
import { SkippedMarks } from "./records-9.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { copied8U64 } from "./members.ts";
import { collationDataLookUp } from "./icu-i18n-collationdata.ts";
import { getFcd16 } from "./icu-common-normalizer2impl.ts";
import { appenderAppendUpToSkippedMarks, collationIteratorNextPendingMark } from "./icu-i18n-collationiterator-2.ts";
import { uTrie2IndexFromCp } from "./icu-common-utrie2.ts";
import { fcdUtf16TextNext, fcdUtf16TextNextCe32, fcdUtf16TextPrevious } from "./icu-i18n-utf16collationiterator.ts";
import { ceFromSimpleCe32 } from "./icu-i18n-collation.ts";
import { fnsCopyAt_U64, fnsCopyAt_U8 } from "./icu-common-slice-ext.ts";
import { binaryHeapPush_ReverseU32 } from "./model-alloc-collections.ts";

/** Moves forward over at most `n` code points that have been read before. */
export function textForward_FcdUtf16Text(self: Pinned<FcdUtf16Text>, n: usize): void {
  let left: usize = n;
  for (;;) {
    let holds: boolean = left > 0;
    if (holds) {
      let result: u32 | null | ThrownUErrorCode;
      try {
        result = fcdUtf16TextNext(self);
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      let result2: u32 | null | undefined;
      try {
        let result3: u32 | null;
        try {
          if (result instanceof ThrownUErrorCode) throw result;
          result3 = result;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          throw new ThrownUErrorCode(U_MEMORY_ALLOCATION_ERROR);
        }
        result2 = result3;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result2 = undefined;
      }
      holds = (result2 !== undefined ? result2 : null) !== null;
    }
    if (!holds) break;
    left--;
  }
}

/** Moves backward over at most `n` code points that have been read before. */
export function textBackward_FcdUtf16Text(self: Pinned<FcdUtf16Text>, n: usize): void {
  let left: usize = n;
  for (;;) {
    let holds: boolean = left > 0;
    if (holds) {
      let result: u32 | null | ThrownUErrorCode;
      try {
        result = fcdUtf16TextPrevious(self);
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      let result2: u32 | null | undefined;
      try {
        let result3: u32 | null;
        try {
          if (result instanceof ThrownUErrorCode) throw result;
          result3 = result;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          throw new ThrownUErrorCode(U_MEMORY_ALLOCATION_ERROR);
        }
        result2 = result3;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result2 = undefined;
      }
      holds = (result2 !== undefined ? result2 : null) !== null;
    }
    if (!holds) break;
    left--;
  }
}

export function maybeStackPush_U64408(maybeStack: Pinned<MaybeStackU64408>, item: u64): void {
  "use inline";
  const x2 = maybeStack.stack;
  let x: Lasting<u64[]>;
  if (x2.kind === CollationiteratorSlotsU64408Kind.Few) {
    const slots: Lasting<u64[]> = x2.value;
    x = slots;
  } else {
    const slots: Lasting<u64[]> = x2.value;
    x = slots;
  }
  let x3: Lasting<u64[]>;
  if (8 <= x.length) {
    const value: Lasting<u64[]> = subarray(x, 0, 8);
    x3 = value;
  } else {
    x3 = [];
  }
  const at = maybeStack.length;
  if (at < x3.length) {
    x3[at] = item;
  } else if (maybeStack.length > 40 && maybeStack.heap.length !== maybeStack.heap.capacity()) {
    maybeStack.heap.push(item);
  } else {
    done3: {
      const x4 = maybeStack.stack as CollationiteratorSlotsU64408;
      if (x4.kind === CollationiteratorSlotsU64408Kind.All) {
        const slots: Lasting<u64[]> = x4.value;
        const at6 = maybeStack.length;
        if (at6 < 40) {
          slots[at6] = item;
          break done3;
        }
      }
      maybeStackGrowAndPush_U64408(maybeStack, item);
      return;
    }
  }
  maybeStack.length++;
}

export function maybeStackPush_U84040(maybeStack: Pinned<MaybeStackU84040>, item: u8): void {
  "use inline";
  const x2 = maybeStack.stack;
  let x: Bytes;
  if (x2.kind === CollationiteratorSlotsU84040Kind.Few) {
    const slots = x2.value;
    x = slots;
  } else {
    const slots = x2.value;
    x = slots;
  }
  let x3: Bytes;
  if (40 <= x.length) {
    const value: Bytes = cut(x, 0, 40);
    x3 = value;
  } else {
    x3 = NOTHING;
  }
  const at = maybeStack.length;
  if (at < x3.length) {
    x3[at] = item;
  } else if (maybeStack.length > 40 && maybeStack.heap.length !== maybeStack.heap.room.length) {
    maybeStack.heap.push(item);
  } else {
    done3: {
      const x4 = maybeStack.stack as CollationiteratorSlotsU84040;
      if (x4.kind === CollationiteratorSlotsU84040Kind.All) {
        const slots = x4.value;
        const at6 = maybeStack.length;
        if (at6 < 40) {
          slots[at6] = item;
          break done3;
        }
      }
      maybeStackGrowAndPush_U84040(maybeStack, item);
      return;
    }
  }
  maybeStack.length++;
}

export function maybeStackGrowAndPush_U64408(maybeStack: Pinned<MaybeStackU64408>, item: u64): void {
  "use cold";
  done: {
    const x = maybeStack.stack;
    if (x.kind === CollationiteratorSlotsU64408Kind.Few) {
      const few: Lasting<u64[]> = copied8U64(x.value);
      if (maybeStack.length < 40) {
        maybeStack.stack = { kind: CollationiteratorSlotsU64408Kind.All, value: filled<u64>(40, 0n) } as CollationiteratorSlotsU64408;
        const x3 = maybeStack.stack as CollationiteratorSlotsU64408;
        let x2: Lasting<u64[]>;
        if (x3.kind === CollationiteratorSlotsU64408Kind.Few) {
          const slots: Lasting<u64[]> = x3.value;
          x2 = slots;
        } else {
          const slots: Lasting<u64[]> = x3.value;
          x2 = slots;
        }
        const slots: Lasting<u64[]> = x2;
        fnsCopyAt_U64(slots, 0, few);
        if (8 < slots.length) slots[8] = item;
        break done;
      }
    }
    if (maybeStack.length === 40) {
      maybeStack.heap.reserve(160);
      const x3 = maybeStack.stack as CollationiteratorSlotsU64408;
      let x2: Lasting<u64[]>;
      if (x3.kind === CollationiteratorSlotsU64408Kind.Few) {
        const slots: Lasting<u64[]> = x3.value;
        x2 = slots;
      } else {
        const slots: Lasting<u64[]> = x3.value;
        x2 = slots;
      }
      maybeStack.heap.add(x2);
    }
    maybeStack.heap.push(item);
  }
  maybeStack.length++;
}

export function maybeStackGrowAndPush_U84040(maybeStack: Pinned<MaybeStackU84040>, item: u8): void {
  "use cold";
  done: {
    const x = maybeStack.stack;
    if (x.kind === CollationiteratorSlotsU84040Kind.Few) {
      const few = kept(x.value);
      if (maybeStack.length < 40) {
        maybeStack.stack = { kind: CollationiteratorSlotsU84040Kind.All, value: zeros(40) } as CollationiteratorSlotsU84040;
        const x3 = maybeStack.stack as CollationiteratorSlotsU84040;
        let x2: Bytes;
        if (x3.kind === CollationiteratorSlotsU84040Kind.Few) {
          const slots = x3.value;
          x2 = slots;
        } else {
          const slots = x3.value;
          x2 = slots;
        }
        fnsCopyAt_U8(x2, 0, few);
        if (40 < x2.length) x2[40] = item;
        break done;
      }
    }
    if (maybeStack.length === 40) {
      maybeStack.heap.reserve(160);
      const x3 = maybeStack.stack as CollationiteratorSlotsU84040;
      let x2: Bytes;
      if (x3.kind === CollationiteratorSlotsU84040Kind.Few) {
        const slots = x3.value;
        x2 = slots;
      } else {
        const slots = x3.value;
        x2 = slots;
      }
      maybeStack.heap.add(x2);
    }
    maybeStack.heap.push(item);
  }
  maybeStack.length++;
}

/** Returns the item that was pushed at `index`. It may return the old value of an item that was modified. */
export function maybeStackPushed_U64408(maybeStack: Pinned<MaybeStackU64408>, index: usize): u64 {
  "use inline";
  const x2 = maybeStack.stack;
  let x: Lasting<u64[]>;
  if (x2.kind === CollationiteratorSlotsU64408Kind.Few) {
    const slots: Lasting<u64[]> = x2.value;
    x = slots;
  } else {
    const slots: Lasting<u64[]> = x2.value;
    x = slots;
  }
  const slots: Lasting<u64[]> = x;
  let x3: Lasting<u64[]>;
  if (8 <= slots.length) {
    const value: Lasting<u64[]> = subarray(slots, 0, 8);
    x3 = value;
  } else {
    x3 = [];
  }
  const slot: u64 | null = index < x3.length ? x3[index] : index < slots.length ? slots[index] : null;
  let x4: u64;
  if (slot !== null) {
    x4 = slot;
  } else {
    let x5: u64;
    if (index < maybeStack.heap.length) {
      const value = maybeStack.heap.room[index];
      x5 = value;
    } else {
      x5 = 0n;
    }
    x4 = x5;
  }
  return x4;
}

export function maybeStackDeref_U64408(maybeStack: Pinned<MaybeStackU64408>): Lasting<u64[]> {
  "use inline";
  const x2 = maybeStack.stack;
  let x: Lasting<u64[]>;
  if (x2.kind === CollationiteratorSlotsU64408Kind.Few) {
    const slots: Lasting<u64[]> = x2.value;
    x = slots;
  } else {
    const slots: Lasting<u64[]> = x2.value;
    x = slots;
  }
  return maybeStack.length <= x.length ? subarray(x, 0, maybeStack.length) : maybeStack.heap.all();
}

export function maybeStackDeref_U84040(maybeStack: Pinned<MaybeStackU84040>): Bytes {
  "use inline";
  const x2 = maybeStack.stack;
  let x: Bytes;
  if (x2.kind === CollationiteratorSlotsU84040Kind.Few) {
    const slots = x2.value;
    x = slots;
  } else {
    const slots = x2.value;
    x = slots;
  }
  return maybeStack.length <= x.length ? cut(x, 0, maybeStack.length) : maybeStack.heap.bytes();
}

export function maybeStackDerefMut_U64408(maybeStack: Pinned<MaybeStackU64408>): Lasting<u64[]> {
  const x2 = maybeStack.stack;
  let x: Lasting<u64[]>;
  if (x2.kind === CollationiteratorSlotsU64408Kind.Few) {
    const slots: Lasting<u64[]> = x2.value;
    x = slots;
  } else {
    const slots: Lasting<u64[]> = x2.value;
    x = slots;
  }
  return maybeStack.length <= x.length ? subarray(x, 0, maybeStack.length) : maybeStack.heap.all();
}

export function markDefault(): Mark {
  return new Mark(0, 0, 0, 0);
}

export function skippedMarksDefault(): SkippedMarks {
  "use inline";
  return new SkippedMarks(new Vec<Mark>(), 0, 0, 0, 0, null, false, new Vec<[u32, Pinned<BinaryHeapReverseU32>]>(), 0, 0);
}

export function skippedMarksClear(skippedMarks: Pinned<SkippedMarks>): void {
  "use inline";
  skippedMarks.first = skippedMarks.ahead;
  skippedMarks.pos = skippedMarks.ahead;
}

export function skippedMarksNext(skippedMarks: Pinned<SkippedMarks>): u32 | null {
  "use inline";
  let x: Lasting<Mark[]>;
  if (skippedMarks.ahead <= skippedMarks.marks.length) {
    const value: Lasting<Mark[]> = subarray(skippedMarks.marks.room, 0, skippedMarks.ahead);
    x = value;
  } else {
    x = [];
  }
  const at = skippedMarks.pos;
  if (!(at < x.length)) return null;
  const mark = x[at];
  skippedMarks.pos = mark.next;
  return mark.c;
}

/** Returns the predecessor of the mark at `index`, which may be `marks.len()`. */
export function skippedMarksPredecessor(skippedMarks: Pinned<SkippedMarks>, index: usize): usize {
  "use inline";
  return index < skippedMarks.marks.length ? skippedMarks.marks.room[index].previous : skippedMarks.last;
}

/** Returns how many of the `n` code points came from the text. */
export function skippedMarksBackward(skippedMarks: Pinned<SkippedMarks>, n: usize): usize {
  const beyond = Math.min(n, Math.max(skippedMarks.pos - skippedMarks.ahead, 0));
  skippedMarks.pos -= beyond;
  for (let i = beyond; i < n; i++) {
    skippedMarks.pos = Math.max(skippedMarksPredecessor(skippedMarks, skippedMarks.pos), skippedMarks.first);
  }
  return beyond;
}

/** Appends `c`, which was read from the text, with `Text::position` after it. */
export function skippedMarksPush(skippedMarks: Pinned<SkippedMarks>, c: u32, given: [[usize, usize], usize]): void {
  const buffer = given[0];
  const end = given[1];
  const index = skippedMarks.marks.length;
  skippedMarks.marks.push(new Mark(c, skippedMarks.last, (index + 1) >>> 0, end >>> 0));
  const x: [usize, usize] | null = skippedMarks.buffer;
  skippedMarks.last = index;
  skippedMarks.buffer = x !== null && x[0] === buffer[0] && x[1] === buffer[1] ? x : null;
}

/** Starts a search that has read `first_two`. Afterwards they are the two marks before `pos`. */
export function skippedMarksStartSearch(skippedMarks: Pinned<SkippedMarks>, firstTwo: [u32, u32], given: [[usize, usize], usize]): void {
  const buffer = given[0];
  const offset = given[1];
  const fromText = skippedMarks.first === skippedMarks.ahead ? 2 : Math.min(Math.max(skippedMarks.pos - skippedMarks.ahead, 0), 2);
  let read: usize = skippedMarks.ahead + fromText - 1;
  for (;;) {
    let holds: boolean = fromText === 2;
    if (holds) {
      const at = read;
      holds = at < skippedMarks.marks.length && skippedMarks.marks.room[at].end < offset;
    }
    if (!holds) break;
    read++;
  }
  let holds: boolean = skippedMarks.buffer !== null && skippedMarks.buffer[0] === buffer[0] && skippedMarks.buffer[1] === buffer[1];
  if (holds) {
    const at = read;
    holds = at < skippedMarks.marks.length && skippedMarks.marks.room[at].end === offset;
  }
  const isCached = holds && skippedMarks.marks.length > skippedMarks.ahead;
  if (fromText === 2) {
    skippedMarks.ahead = isCached ? read - 1 : 0;
    if (!isCached) skippedMarks.unblocked.length = 0;
    skippedMarks.first = skippedMarks.ahead;
    skippedMarks.pos = skippedMarks.ahead + 2;
  }
  if (!isCached) {
    skippedMarks.last = skippedMarksPredecessor(skippedMarks, skippedMarks.ahead) >>> 0;
    skippedMarks.marks.truncate(skippedMarks.ahead);
    const last = skippedMarks.marks.length - 1;
    if (skippedMarks.marks.length > 0) skippedMarks.marks.room[last] = skippedMarks.marks.room[last].withEnd(offset >>> 0);
    skippedMarks.buffer = buffer;
    skippedMarks.isComplete = false as boolean;
    skippedMarks.indexed = Math.min(skippedMarks.indexed, skippedMarks.ahead);
    const all: Lasting<u32[]> = [firstTwo[0], firstTwo[1]];
    const from = 2 - fromText;
    let x: Lasting<u32[]>;
    if (from <= 2) {
      const value: Lasting<u32[]> = subarray(all, from, 2);
      x = value;
    } else {
      x = [];
    }
    for (const item of x) {
      skippedMarksPush(skippedMarks, item, [buffer, offset]);
    }
  }
}

export function skippedMarksIsUnblocked(skippedMarks: Pinned<SkippedMarks>, mark: Mark): boolean {
  const at = mark.previous;
  let x: Mark;
  if (at < skippedMarks.marks.length) {
    const value = skippedMarks.marks.room[at];
    x = value;
  } else {
    x = markDefault();
  }
  return (getFcd16(x.c) & 255) < getFcd16(mark.c) >> 8;
}

export function skippedMarksIndexMark(skippedMarks: Pinned<SkippedMarks>, index: usize): void {
  let x: Mark;
  if (index < skippedMarks.marks.length) {
    const value = skippedMarks.marks.room[index];
    x = value;
  } else {
    x = markDefault();
  }
  if (!skippedMarksIsUnblocked(skippedMarks, x)) return;
  const found: usize | ThrownUsize = searchBy(skippedMarks.unblocked.all(), x2 => {
    const x3 = x2[0];
    return x3 < x.c ? -1 : bitOf(x3 > x.c);
  });
  if (found instanceof ThrownUsize) {
    const entry = found.error;
    const value = x.c;
    const value2 = pinned(new BinaryHeapReverseU32(new Vec<u32>()));
    skippedMarks.unblocked.insert(Math.min(entry, skippedMarks.unblocked.length), [value, value2]);
  }
  const entry = !(found instanceof ThrownUsize) ? found : found instanceof ThrownUsize ? found.error : unreachable();
  const self: One<[u32, Pinned<BinaryHeapReverseU32>]> | null =
    entry < skippedMarks.unblocked.length ? oneOf<[u32, Pinned<BinaryHeapReverseU32>]>(skippedMarks.unblocked.room, entry) : null;
  if (self !== null) {
    const x2 = self[0];
    const heap = x2[1];
    binaryHeapPush_ReverseU32(heap, index >>> 0);
  }
}

/** Unlinks the mark before `pos`, which has matched. Its successor may become unblocked, but not blocked. */
export function skippedMarksRemoveLastRead(skippedMarks: Pinned<SkippedMarks>): void {
  const index = skippedMarksPredecessor(skippedMarks, skippedMarks.pos);
  let x: Mark;
  if (index < skippedMarks.marks.length) {
    const value = skippedMarks.marks.room[index];
    x = value;
  } else {
    x = markDefault();
  }
  const value = new Mark(COLLATIONITERATOR_NO_CODE_POINT, x.previous, x.next, x.end);
  if (index < skippedMarks.marks.length) skippedMarks.marks.room[index] = value;
  const at = x.previous;
  const self: One<Mark> | null = at < skippedMarks.marks.length ? oneOf<Mark>(skippedMarks.marks.room, at) : null;
  if (self !== null) self[0] = self[0].withNext(x.next);
  const at6 = skippedMarks.pos;
  if (at6 < skippedMarks.marks.length) {
    skippedMarks.marks.room[at6] = skippedMarks.marks.room[at6].withPrevious(x.previous);
  } else {
    skippedMarks.last = x.previous;
  }
  skippedMarks.ahead = Math.max(skippedMarks.ahead, skippedMarks.pos);
  if (skippedMarks.pos < skippedMarks.indexed) {
    skippedMarksIndexMark(skippedMarks, skippedMarks.pos);
    return;
  }
}

/** Returns the indexes of the L, V and T CE32s. In damaged data `c` need not be a syllable. */
export function jamoIndexes(c: u32): [usize, usize, usize] | null {
  const syllable = (c - HANGUL_BASE) >>> 0;
  const lv = 0 + Math.trunc(syllable / JAMO_T_COUNT);
  const t = syllable % JAMO_T_COUNT;
  const l = 0 + Math.trunc(lv / JAMO_V_COUNT);
  const v = lv % JAMO_V_COUNT;
  return l < JAMO_L_COUNT ? [l, 19 + v, T_INDEX_BASE + t] : null;
}

/** Returns `NO_CE` at the end of the text, and appends it. */
export function collationIteratorNextCe_FcdUtf16Text(
  collationIterator: Pinned<CollationIteratorFcdUtf16Text>,
  data: Pinned<CollationData>,
): u64 {
  "use inline";
  if (collationIterator.cesIndex < collationIterator.ces.length) return collationIteratorNextFetched_FcdUtf16Text(collationIterator);
  const x: [u32, u32] | null = fcdUtf16TextNextCe32(collationIterator.text, data);
  let ce: u64;
  if (x === null) {
    ce = NO_CE;
  } else {
    done2: {
      if (x !== null) {
        const ce32 = x[1];
        if ((ce32 & 255) < SPECIAL_CE32_LOW_BYTE) {
          ce = ceFromSimpleCe32(ce32);
          break done2;
        }
      }
      if (x === null) unreachable();
      const c = x[0];
      const ce32 = x[1];
      const isFallback = (ce32 & 255) === SPECIAL_CE32_LOW_BYTE;
      let d: Pinned<CollationData>;
      let ce322: u32;
      if (isFallback) {
        const x2: Pinned<CollationData> | null = data.base;
        let x3: [Pinned<CollationData>, u32];
        if (x2 !== null) {
          const to = Math.trunc(x2.trie.data32.length / 4);
          const at = uTrie2IndexFromCp(x2.trie, 0, c);
          let x4: u32;
          if (at < to) {
            const bytes = cut(x2.trie.data32, at * 4, at * 4 + 4);
            x4 = load32(bytes, 0);
          } else {
            x4 = 0;
          }
          x3 = [x2, x4];
        } else {
          x3 = [data, FALLBACK_CE32];
        }
        d = x3[0];
        ce322 = x3[1];
      } else {
        d = data;
        ce322 = ce32;
      }
      const lowByte = ce322 & 255;
      if (lowByte < SPECIAL_CE32_LOW_BYTE) {
        ce = ceFromSimpleCe32(ce322);
      } else if (lowByte === LONG_PRIMARY_CE32_LOW_BYTE) {
        ce = wrapU64(u64((ce322 & 0xffffff00) >>> 0) << 32n) | u64(COMMON_SEC_AND_TER_CE);
      } else {
        return collationIteratorNextCeFromCe32(collationIterator, d, c, ce322, data);
      }
    }
  }
  maybeStackPush_U64408(collationIterator.ces, ce);
  collationIterator.cesIndex++;
  return ce;
}

export function collationIteratorNextFetched_FcdUtf16Text(collationIterator: Pinned<CollationIteratorFcdUtf16Text>): u64 {
  "use inline";
  collationIterator.cesIndex++;
  return maybeStackPushed_U64408(collationIterator.ces, collationIterator.cesIndex - 1);
}

export function collationIteratorNextCeFromCe32(
  collationIterator: Pinned<CollationIteratorFcdUtf16Text>,
  d: Pinned<CollationData>,
  c: u32,
  ce32: u32,
  data: Pinned<CollationData>,
): u64 {
  let holds: boolean = (c & 0xfffffc00) >>> 0 === 55296;
  if (holds) {
    const x = ce32 & 15;
    holds = x >= PREFIX_TAG && x <= HANGUL_TAG;
  }
  if (holds) ce32 = FALLBACK_CE32;
  const room = pinned(new Appender(collationIterator, data, 0, 1, 0));
  appenderAppendCesFromCe32(room, d, c, ce32);
  return collationIteratorNextFetched_FcdUtf16Text(collationIterator);
}

/** Appends the CEs of `ce32` and of the marks skipped by a top-level discontiguous contraction. */
export function appenderAppendCesFromCe32(appender: Pinned<Appender>, d: Pinned<CollationData>, c: u32, ce32: u32): void {
  let hasPendingMarks: boolean = false as boolean;
  for (;;) {
    const contraction: [Pinned<CollationData>, u32] | null = appenderAppendUpToSkippedMarks(appender, d, c, ce32);
    if (contraction !== null) {
      const lhs = contraction[0];
      const lhs2 = contraction[1];
      const lhs3 = COLLATIONITERATOR_NO_CODE_POINT as u32;
      d = lhs;
      ce32 = lhs2;
      c = lhs3;
      hasPendingMarks = true as boolean;
    } else {
      done2: {
        if (hasPendingMarks) {
          const mark: u32 | null = collationIteratorNextPendingMark(appender.iter);
          if (mark !== null) {
            const x: [Pinned<CollationData>, u32] = collationDataLookUp(appender.data, mark);
            const lhs = x[0];
            const lhs2 = x[1];
            c = mark as u32;
            d = lhs;
            ce32 = lhs2;
            break done2;
          }
        }
        return;
      }
    }
    appender.steps = 1;
  }
}
