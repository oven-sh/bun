// Made by tools/from-rust/bun.sh.
import { load16, load32 } from "dough";
import { cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { fourBytes } from "../rust/buf.ts";
import { pow } from "../rust/integers.ts";
import { LAST_SCRIPT } from "./constants.ts";
import {
  UPROPS_AGE_SHIFT,
  UPROPS_MAX_SCRIPT,
  UPROPS_NTV_DECIMAL_START,
  UPROPS_NTV_DIGIT_START,
  UPROPS_NTV_FRACTION20_START,
  UPROPS_NTV_FRACTION32_START,
  UPROPS_NTV_NONE,
  UPROPS_NTV_NUMERIC_START,
  UPROPS_NUMERIC_TYPE_VALUE_SHIFT,
  UPROPS_SCRIPT_X_MASK,
  UPROPS_SCRIPT_X_WITH_COMMON,
  UPROPS_SCRIPT_X_WITH_INHERITED,
  UPROPS_SCRIPT_X_WITH_OTHER,
  USCRIPT_COMMON,
  USCRIPT_INHERITED,
  U_GC_CC_MASK,
  U_GC_CN_MASK,
  U_GC_CS_MASK,
  U_GC_Z_MASK,
} from "./constants-3.ts";
import { UTrie2, UnicodeSet } from "./records-10.ts";
import { UCHAR_ADD_PROPERTY_STARTS_TABLE } from "./tables-2.ts";
import { PROPS_TRIE, PROPS_VECTORS, PROPS_VECTORS_TRIE, SCRIPT_EXTENSIONS, U_NO_NUMERIC_VALUE } from "./tables-6.ts";
import { bytesViewSlice_U162RangeFromUsize } from "./icu-common-bytes.ts";
import { unicodeSetAddRange } from "./icu-common-uniset.ts";
import { uTrie2EnumRanges_Fn, uTrie2IndexFromCp, uTrie2IndexRaw } from "./icu-common-utrie2.ts";

/** The common case gets its own code, without the jumps that join the other cases. */
export function ucharGet16(trie: UTrie2, c: u32): u16 {
  "use inline";
  if (c < 55296) {
    const to = Math.trunc(trie.index.length / 2);
    const at = uTrie2IndexRaw(trie, 0, c & 0xffff);
    let x: u16;
    if (at < to) {
      const bytes = cut(trie.index, at * 2, at * 2 + 2);
      x = load16(bytes, 0);
    } else {
      x = 0;
    }
    return x;
  }
  const to = Math.trunc(trie.index.length / 2);
  const at = uTrie2IndexFromCp(trie, trie.indexLength, c);
  let x: u16;
  if (at < to) {
    const bytes = cut(trie.index, at * 2, at * 2 + 2);
    x = load16(bytes, 0);
  } else {
    x = 0;
  }
  return x;
}

export function uIsgraphPosix(c: u32): boolean {
  return ((1 << (ucharGet16(PROPS_TRIE, c) & 31)) & (U_GC_CC_MASK | U_GC_CS_MASK | U_GC_CN_MASK | U_GC_Z_MASK)) === 0;
}

/** Returns -1 unless `c` is a decimal digit. */
export function uCharDigitValue(c: u32): i32 {
  const value = (((ucharGet16(PROPS_TRIE, c) >>> UPROPS_NUMERIC_TYPE_VALUE_SHIFT) | 0) - UPROPS_NTV_DECIMAL_START) | 0;
  if (value <= 9) return value;
  return -1;
}

export function uGetNumericValue(c: u32): number {
  const fraction = (numerator: i32, denominator: u32): number => (numerator as number) / (denominator as number);
  const ntv = ucharGet16(PROPS_TRIE, c) >>> UPROPS_NUMERIC_TYPE_VALUE_SHIFT;
  {
    if (ntv === UPROPS_NTV_NONE || ntv >= 844) return U_NO_NUMERIC_VALUE;
    switch (ntv) {
      case 1:
      case 2:
      case 3:
      case 4:
      case 5:
      case 6:
      case 7:
      case 8:
      case 9:
      case 10: {
        return ((ntv - UPROPS_NTV_DECIMAL_START) >>> 0) as number;
      }
      case 11:
      case 12:
      case 13:
      case 14:
      case 15:
      case 16:
      case 17:
      case 18:
      case 19:
      case 20: {
        return ((ntv - UPROPS_NTV_DIGIT_START) >>> 0) as number;
      }
    }
    if (ntv >= 21 && ntv < 176) return ((ntv - UPROPS_NTV_NUMERIC_START) >>> 0) as number;
    if (ntv >= 176 && ntv < 480) return fraction((ntv >>> 4) - 12, (ntv & 15) + 1);
    if (ntv >= 480 && ntv < 0x300) {
      const exponent = (ntv & 31) + 2;
      const end = 0 + Math.trunc(exponent / 4);
      let sum: number = (((ntv >>> 5) - 14) >>> 0) as number;
      for (let item = 0; item < end; item++) {
        sum = sum * 10000;
      }
      return sum * (pow(10, exponent % 4) as number);
    }
    if (ntv >= 0x300 && ntv < 804) return (Math.imul(((ntv >>> 2) - 191) >>> 0, pow(60, (ntv & 3) + 1)) >>> 0) as number;
    switch (ntv) {
      case 804:
      case 805:
      case 806:
      case 807:
      case 808:
      case 809:
      case 810:
      case 811:
      case 812:
      case 813:
      case 814:
      case 815:
      case 816:
      case 817:
      case 818:
      case 819:
      case 820:
      case 821:
      case 822:
      case 823:
      case 824:
      case 825:
      case 826:
      case 827: {
        const frac20 = (ntv - UPROPS_NTV_FRACTION20_START) >>> 0;
        return fraction(2 * (frac20 & 3) + 1, (20 << (frac20 >>> 2)) >>> 0);
      }
      default: {
        const frac32 = (ntv - UPROPS_NTV_FRACTION32_START) >>> 0;
        return fraction(2 * (frac32 & 3) + 1, (32 << (frac32 >>> 2)) >>> 0);
      }
    }
  }
}

export function uscriptGetScript(c: u32): i32 {
  const to = Math.trunc(PROPS_VECTORS.length / 4);
  const at = ucharGet16(PROPS_VECTORS_TRIE, c) + 0;
  let x: u32;
  if (at < to) {
    const bytes = cut(PROPS_VECTORS, at * 4, at * 4 + 4);
    x = load32(bytes, 0);
  } else {
    x = 0;
  }
  const scriptX = x & UPROPS_SCRIPT_X_MASK;
  const codeOrIndex = scriptX & UPROPS_MAX_SCRIPT;
  const x2 = (scriptX - codeOrIndex) >>> 0;
  switch (x2) {
    case UPROPS_SCRIPT_X_WITH_COMMON: {
      return USCRIPT_COMMON;
    }
    case UPROPS_SCRIPT_X_WITH_INHERITED: {
      return USCRIPT_INHERITED;
    }
    case UPROPS_SCRIPT_X_WITH_OTHER: {
      const to2 = Math.trunc(SCRIPT_EXTENSIONS.length / 2);
      let x3: u16;
      if (codeOrIndex < to2) {
        const bytes = cut(SCRIPT_EXTENSIONS, codeOrIndex * 2, codeOrIndex * 2 + 2);
        x3 = load16(bytes, 0);
      } else {
        x3 = 0;
      }
      return x3;
    }
    default: {
      return codeOrIndex;
    }
  }
}

export function uscriptHasScript(c: u32, script: i32): boolean {
  const to = Math.trunc(PROPS_VECTORS.length / 4);
  const at = ucharGet16(PROPS_VECTORS_TRIE, c) + 0;
  let x: u32;
  if (at < to) {
    const bytes = cut(PROPS_VECTORS, at * 4, at * 4 + 4);
    x = load32(bytes, 0);
  } else {
    x = 0;
  }
  const scriptX = x & UPROPS_SCRIPT_X_MASK;
  const codeOrIndex = scriptX & UPROPS_MAX_SCRIPT;
  if (scriptX < 0x400) return codeOrIndex === script;
  let list: usize;
  if (scriptX >= 0xc00) {
    const to2 = Math.trunc(SCRIPT_EXTENSIONS.length / 2);
    const at6 = codeOrIndex + 1;
    let x2: u16;
    if (at6 < to2) {
      const bytes = cut(SCRIPT_EXTENSIONS, at6 * 2, at6 * 2 + 2);
      x2 = load16(bytes, 0);
    } else {
      x2 = 0;
    }
    list = x2;
  } else {
    list = codeOrIndex;
  }
  const rows: Bytes = bytesViewSlice_U162RangeFromUsize(SCRIPT_EXTENSIONS, [list, list]);
  const to2 = Math.trunc(rows.length / 2);
  let found: u16 | null = null;
  for (let i = 0; i < to2; i++) {
    const item = load16(rows, i * 2);
    if (item >= script) {
      found = item;
      break;
    }
  }
  const result: u16 | null = found;
  return ((result !== null ? result : 0) & (~LAST_SCRIPT & 0xffff)) === script;
}

export function uCharAge(c: u32): Bytes {
  const to = Math.trunc(PROPS_VECTORS.length / 4);
  const at = ucharGet16(PROPS_VECTORS_TRIE, c) + 0;
  let x: u32;
  if (at < to) {
    const bytes = cut(PROPS_VECTORS, at * 4, at * 4 + 4);
    x = load32(bytes, 0);
  } else {
    x = 0;
  }
  const version = x >>> UPROPS_AGE_SHIFT;
  return fourBytes(version >> 2, version & 3, 0, 0);
}

export function ucharAddPropertyStarts(sa: Pinned<UnicodeSet>): void {
  "use inline";
  uTrie2EnumRanges_Fn(PROPS_TRIE, (start: u32, given: u32, given2: u32): boolean => {
    unicodeSetAddRange(sa, start, start);
    return true;
  });
  for (const c of UCHAR_ADD_PROPERTY_STARTS_TABLE) {
    unicodeSetAddRange(sa, c, c);
  }
}
