// Made by tools/from-rust/bun.sh.
import { load16, load32, subarray } from "dough";
import { positionFrom } from "../rust/lists.ts";
import { cut, kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { zeros } from "../rust/buf.ts";
import { Vec, isSameList, pinned } from "../rust/vec.ts";
import { usizeOfInt } from "../rust/integers.ts";
import { ANY_LEAD_BYTE, DIGIT_TAG, FALLBACK_CE32, MAX_NUM_SPECIAL_REORDER_CODES } from "./constants.ts";
import { REORDER_RESERVED_AFTER_LATIN, REORDER_RESERVED_BEFORE_LATIN, SPECIAL_CE32_LOW_BYTE } from "./constants-2.ts";
import { UCOL_REORDER_CODE_FIRST, USCRIPT_LATIN, USCRIPT_UNKNOWN, U_ILLEGAL_ARGUMENT_ERROR } from "./constants-3.ts";
import { CollationData } from "./records-2.ts";
import { UnicodeSet } from "./records-10.ts";
import { ThrownUErrorCode, UnsafeSetKind } from "./records-11.ts";
import type { UnsafeSet } from "./records-11.ts";
import { BYTES_VIEW_EMPTY_U162, BYTES_VIEW_EMPTY_U324, BYTES_VIEW_EMPTY_U648, EMPTY_NOTHING } from "./tables-6.ts";
import { unicodeSetAddRange, unicodeSetContains, unicodeSetContainsSomeRange, unicodeSetFreeze } from "./icu-common-uniset.ts";
import { uTrie2Default, uTrie2IndexFromCp } from "./icu-common-utrie2.ts";

/** Adds the lead surrogates of the supplementary code points, and freezes the set. */
export function newUnsafeSet(set: Pinned<UnicodeSet>): UnsafeSet {
  const count = Math.max(1024, 0);
  for (let i = 0; i < count; i++) {
    const lead = 55296 + i;
    const c = 0x10000 + i * 0x400;
    if (unicodeSetContainsSomeRange(set, c, (c + 0x3ff) >>> 0)) unicodeSetAddRange(set, lead, lead);
  }
  unicodeSetFreeze(set);
  return { kind: UnsafeSetKind.Own, value: set };
}

export function collationDataEmpty(): CollationData {
  "use inline";
  return new CollationData(
    uTrie2Default(),
    BYTES_VIEW_EMPTY_U324,
    BYTES_VIEW_EMPTY_U648,
    BYTES_VIEW_EMPTY_U162,
    null,
    BYTES_VIEW_EMPTY_U324,
    0,
    { kind: UnsafeSetKind.Other, value: EMPTY_NOTHING },
    BYTES_VIEW_EMPTY_U162,
    0,
    BYTES_VIEW_EMPTY_U162,
    BYTES_VIEW_EMPTY_U162,
  );
}

/** Inherits the defaults of a tailoring from `base`, except the fast Latin table. */
export function collationDataForTailoring(base: Pinned<CollationData>): CollationData {
  const x3: Bytes = base.jamoCe32s;
  const x4 = base.numericPrimary;
  const x2 = base.unsafeBackwardSet;
  let x: Pinned<UnicodeSet>;
  if (x2.kind === UnsafeSetKind.Own) {
    const set = x2.value;
    x = set;
  } else {
    const set = x2.value;
    x = set;
  }
  return new CollationData(
    uTrie2Default(),
    BYTES_VIEW_EMPTY_U324,
    BYTES_VIEW_EMPTY_U648,
    BYTES_VIEW_EMPTY_U162,
    base,
    x3,
    x4,
    { kind: UnsafeSetKind.Other, value: x },
    BYTES_VIEW_EMPTY_U162,
    base.numScripts,
    base.scriptsIndex,
    base.scriptStarts,
  );
}

/** Returns the CE32 of `c` and the data that contain it. */
export function collationDataLookUp(collationData: Pinned<CollationData>, c: u32): [Pinned<CollationData>, u32] {
  const to = Math.trunc(collationData.trie.data32.length / 4);
  const at = uTrie2IndexFromCp(collationData.trie, 0, c);
  let x: u32;
  if (at < to) {
    const bytes = cut(collationData.trie.data32, at * 4, at * 4 + 4);
    x = load32(bytes, 0);
  } else {
    x = 0;
  }
  if (x === FALLBACK_CE32) {
    const x2: Pinned<CollationData> | null = collationData.base;
    let x3: [Pinned<CollationData>, u32];
    if (x2 !== null) {
      const to2 = Math.trunc(x2.trie.data32.length / 4);
      const at6 = uTrie2IndexFromCp(x2.trie, 0, c);
      let x4: u32;
      if (at6 < to2) {
        const bytes = cut(x2.trie.data32, at6 * 4, at6 * 4 + 4);
        x4 = load32(bytes, 0);
      } else {
        x4 = 0;
      }
      x3 = [x2, x4];
    } else {
      x3 = [collationData, FALLBACK_CE32];
    }
    return x3;
  }
  return [collationData, x];
}

/** From U+0660 on, the digits of the base do not count. */
export function collationDataIsOwnDigit(collationData: Pinned<CollationData>, c: u32): boolean {
  if (c < 1632) return c >= 48 && c <= 57;
  const to = Math.trunc(collationData.trie.data32.length / 4);
  const at = uTrie2IndexFromCp(collationData.trie, 0, c);
  let x: u32;
  if (at < to) {
    const bytes = cut(collationData.trie.data32, at * 4, at * 4 + 4);
    x = load32(bytes, 0);
  } else {
    x = 0;
  }
  return (x & 255) >= SPECIAL_CE32_LOW_BYTE && (x & 15) === DIGIT_TAG;
}

/** `c` is a code point or a UTF-16 code unit. */
export function collationDataIsUnsafeBackward(collationData: Pinned<CollationData>, c: u32, numeric: boolean): boolean {
  let holds: boolean = numeric && collationDataIsOwnDigit(collationData, c);
  if (!holds) {
    const x2 = collationData.unsafeBackwardSet;
    let x: Pinned<UnicodeSet>;
    if (x2.kind === UnsafeSetKind.Own) {
      const set = x2.value;
      x = set;
    } else {
      const set = x2.value;
      x = set;
    }
    holds = unicodeSetContains(x, c);
  }
  return holds;
}

/** The CE32 that applies if no prefix or suffix of the context table at `index` matches. */
export function collationDataDefaultCe32(collationData: Pinned<CollationData>, index: usize): u32 {
  "use inline";
  const to = Math.trunc(collationData.contexts.length / 2);
  let x: u16;
  if (index < to) {
    const bytes = cut(collationData.contexts, index * 2, index * 2 + 2);
    x = load16(bytes, 0);
  } else {
    x = 0;
  }
  const x3 = (x << 16) >>> 0;
  const to2 = Math.trunc(collationData.contexts.length / 2);
  const at = index + 1;
  let x2: u16;
  if (at < to2) {
    const bytes = cut(collationData.contexts, at * 2, at * 2 + 2);
    x2 = load16(bytes, 0);
  } else {
    x2 = 0;
  }
  return (x3 | x2) >>> 0;
}

/** Returns the highest primary weight of the group, or 0 if `script` is unknown. */
export function collationDataLastPrimaryForGroup(collationData: Pinned<CollationData>, script: i32): u32 {
  const index = collationDataScriptIndex(collationData, script);
  if (index === 0) return 0;
  const to = Math.trunc(collationData.scriptStarts.length / 2);
  const at = index + 1;
  let x: u16;
  if (at < to) {
    const bytes = cut(collationData.scriptStarts, at * 2, at * 2 + 2);
    x = load16(bytes, 0);
  } else {
    x = 0;
  }
  return (((x << 16) >>> 0) - 1) >>> 0;
}

export function collationDataScriptIndex(collationData: Pinned<CollationData>, script: i32): usize {
  const special = (script - UCOL_REORDER_CODE_FIRST) | 0;
  if (script >= 0 && script < collationData.numScripts) {
    const to = Math.trunc(collationData.scriptsIndex.length / 2);
    const at = usizeOfInt(script);
    let x: u16;
    if (at < to) {
      const bytes = cut(collationData.scriptsIndex, at * 2, at * 2 + 2);
      x = load16(bytes, 0);
    } else {
      x = 0;
    }
    return x;
  }
  if (special >= 0 && special < MAX_NUM_SPECIAL_REORDER_CODES) return collationDataSpecialIndex(collationData, special);
  return 0;
}

export function collationDataSpecialIndex(collationData: Pinned<CollationData>, special: i32): usize {
  "use inline";
  const to = Math.trunc(collationData.scriptsIndex.length / 2);
  const at = usizeOfInt((collationData.numScripts + special) | 0);
  return at < to ? load16(collationData.scriptsIndex, at * 2) : 0;
}

/** Returns (limit, lead byte offset) pairs in the upper and lower 16 bits, or nothing if the order is unchanged. */
export function collationDataMakeReorderRanges(collationData: Pinned<CollationData>, reorder: Lasting<i32[]>): Vec<u32> {
  const ranges = pinned(new Vec<u32>());
  if (isSameList<i32>(reorder, [USCRIPT_UNKNOWN], (x, y) => x === y)) return ranges.moved();
  const leadBytes: Bytes = collationDataReorderedLeadBytes(collationData, reorder, false);
  const last = Math.trunc(collationData.scriptStarts.length / 2) - 1;
  let offset: i32 = 0;
  const to = Math.trunc(collationData.scriptStarts.length / 2);
  for (let i = 1; i < to; i++) {
    const start = load16(collationData.scriptStarts, i * 2);
    let x: u8;
    if (i < 256) {
      const value = leadBytes[i];
      x = value;
    } else {
      x = 0;
    }
    const nextOffset = i === last ? 0 : x === ANY_LEAD_BYTE ? offset : (x - (start >> 8)) | 0;
    if (nextOffset !== offset) {
      ranges.push(((start << 16) | (offset & 0xffff)) >>> 0);
      offset = nextOffset;
    }
  }
  return ranges.moved();
}

export function collationDataReorderedLeadBytes(
  collationData: Pinned<CollationData>,
  reorder: Lasting<i32[]>,
  latinMustMove: boolean,
): Bytes {
  const scriptStart = (index: usize): i32 => {
    const to = Math.trunc(collationData.scriptStarts.length / 2);
    let x: u16;
    if (index < to) {
      const bytes = cut(collationData.scriptStarts, index * 2, index * 2 + 2);
      x = load16(bytes, 0);
    } else {
      x = 0;
    }
    const x2: u16 = x;
    return x2;
  };
  const last = Math.trunc(collationData.scriptStarts.length / 2) - 1;
  const table: Bytes = zeros(256);
  const at = collationDataSpecialIndex(collationData, REORDER_RESERVED_BEFORE_LATIN);
  if (at < 256) table[at] = ANY_LEAD_BYTE;
  const at6 = collationDataSpecialIndex(collationData, REORDER_RESERVED_AFTER_LATIN);
  if (at6 < 256) table[at6] = ANY_LEAD_BYTE;
  const lowStart = scriptStart(1);
  const highLimit = scriptStart(last);
  let lowStart2: i32 = lowStart as i32;
  let highLimit2: i32 = highLimit as i32;
  let hasSpecial: boolean = false as boolean;
  for (let special = 0; special < MAX_NUM_SPECIAL_REORDER_CODES; special++) {
    const index = collationDataSpecialIndex(collationData, special);
    const x = UCOL_REORDER_CODE_FIRST + special;
    if (reorder.includes(x)) {
      hasSpecial = true as boolean;
    } else if (index !== 0) {
      lowStart2 = collationDataAddLowScriptRange(collationData, table, index, lowStart2);
    }
  }
  let skippedReserved: i32 = 0;
  if (!hasSpecial && reorder.length > 0 && reorder[0] === USCRIPT_LATIN && !latinMustMove) {
    const start = scriptStart(collationDataScriptIndex(collationData, USCRIPT_LATIN));
    skippedReserved = (start - lowStart2) | 0;
    lowStart2 = start;
  }
  const others: usize | null = positionFrom(0, reorder.length, i => reorder[i] === USCRIPT_UNKNOWN);
  const at7 = others ?? reorder.length;
  const low: Lasting<i32[]> = subarray(reorder, 0, at7);
  const high: Lasting<i32[]> = subarray(reorder, at7);
  {
    for (const item of low) {
      if (item === USCRIPT_UNKNOWN) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
      const index = collationDataScriptIndex(collationData, item);
      if (index !== 0) {
        let x: u8;
        if (index < 256) {
          const value = table[index];
          x = value;
        } else {
          x = 0;
        }
        const x2: u8 = x;
        if (x2 !== 0) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
        lowStart2 = collationDataAddLowScriptRange(collationData, table, index, lowStart2);
      }
    }
    for (let i = high.length - 1; i >= 1; i--) {
      const script = high[i];
      if (script === USCRIPT_UNKNOWN) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
      const index = collationDataScriptIndex(collationData, script);
      if (index !== 0) {
        let x: u8;
        if (index < 256) {
          const value = table[index];
          x = value;
        } else {
          x = 0;
        }
        const x2: u8 = x;
        if (x2 !== 0) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
        highLimit2 = collationDataAddHighScriptRange(collationData, table, index, highLimit2);
      }
    }
  }
  for (let index = 1; index < last; index++) {
    let x: u8;
    if (index < 256) {
      const value = table[index];
      x = value;
    } else {
      x = 0;
    }
    const x2: u8 = x;
    if (x2 === 0) {
      if (others === null) lowStart2 = Math.max(lowStart2, scriptStart(index));
      lowStart2 = collationDataAddLowScriptRange(collationData, table, index, lowStart2);
    }
  }
  if (lowStart2 <= highLimit2) return kept(table);
  if (((lowStart2 - (skippedReserved & 65280)) | 0) <= highLimit2) return collationDataReorderedLeadBytes(collationData, reorder, true);
  throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
}

/** The result is above 0xffff if the lead bytes are used up. With damaged data it can wrap. */
export function collationDataAddLowScriptRange(collationData: Pinned<CollationData>, table: Bytes, index: usize, lowStart: i32): i32 {
  const to = Math.trunc(collationData.scriptStarts.length / 2);
  let x: u16;
  if (index < to) {
    const bytes = cut(collationData.scriptStarts, index * 2, index * 2 + 2);
    x = load16(bytes, 0);
  } else {
    x = 0;
  }
  const to2 = Math.trunc(collationData.scriptStarts.length / 2);
  const at = index + 1;
  let x2: u16;
  if (at < to2) {
    const bytes = cut(collationData.scriptStarts, at * 2, at * 2 + 2);
    x2 = load16(bytes, 0);
  } else {
    x2 = 0;
  }
  const start = x as i32;
  const limit = x2 as i32;
  if ((start & 255) < (lowStart & 255)) lowStart = (lowStart + 0x100) | 0;
  const value = (lowStart >> 8) & 255;
  if (index < 256) table[index] = value;
  return ((lowStart & -0x100) + ((limit & 65280) - (start & 65280))) | 0 | (limit & 255);
}

/** The result is negative if the lead bytes are used up. With damaged data it can wrap. */
export function collationDataAddHighScriptRange(collationData: Pinned<CollationData>, table: Bytes, index: usize, highLimit: i32): i32 {
  const to = Math.trunc(collationData.scriptStarts.length / 2);
  let x: u16;
  if (index < to) {
    const bytes = cut(collationData.scriptStarts, index * 2, index * 2 + 2);
    x = load16(bytes, 0);
  } else {
    x = 0;
  }
  const to2 = Math.trunc(collationData.scriptStarts.length / 2);
  const at = index + 1;
  let x2: u16;
  if (at < to2) {
    const bytes = cut(collationData.scriptStarts, at * 2, at * 2 + 2);
    x2 = load16(bytes, 0);
  } else {
    x2 = 0;
  }
  const start = x as i32;
  const limit = x2 as i32;
  if ((limit & 255) > (highLimit & 255)) highLimit = (highLimit - 0x100) | 0;
  highLimit = ((highLimit & -0x100) - ((limit & 65280) - (start & 65280))) | 0 | (start & 255);
  const value = (highLimit >> 8) & 255;
  if (index < 256) table[index] = value;
  return highLimit;
}
