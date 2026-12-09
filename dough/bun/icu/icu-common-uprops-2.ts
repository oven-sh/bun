// Made by tools/from-rust/bun.sh.
import { bitOf, load16, load32 } from "dough";
import { Ref } from "../rust/core.ts";
import { cut } from "../rust/bytes.ts";
import { pinned } from "../rust/vec.ts";
import { EXCLUSIVE, INERT } from "./constants.ts";
import {
  UBIDI_BPT_MASK,
  UBIDI_BPT_SHIFT,
  UBIDI_CLASS_MASK,
  UBIDI_JT_MASK,
  UBIDI_JT_SHIFT,
  UCHAR_BIDI_CLASS,
  UCHAR_BIDI_CONTROL,
  UCHAR_BIDI_MIRRORED,
  UCHAR_BIDI_PAIRED_BRACKET_TYPE,
  UCHAR_BLOCK,
  UCHAR_CANONICAL_COMBINING_CLASS,
  UCHAR_CASED,
  UCHAR_CASE_IGNORABLE,
  UCHAR_CASE_SENSITIVE,
  UCHAR_CHANGES_WHEN_CASEFOLDED,
  UCHAR_CHANGES_WHEN_CASEMAPPED,
  UCHAR_CHANGES_WHEN_LOWERCASED,
  UCHAR_CHANGES_WHEN_NFKC_CASEFOLDED,
  UCHAR_CHANGES_WHEN_TITLECASED,
  UCHAR_CHANGES_WHEN_UPPERCASED,
  UCHAR_DECOMPOSITION_TYPE,
  UCHAR_EAST_ASIAN_WIDTH,
  UCHAR_FULL_COMPOSITION_EXCLUSION,
  UCHAR_GENERAL_CATEGORY_MASK,
  UCHAR_GRAPHEME_CLUSTER_BREAK,
  UCHAR_HANGUL_SYLLABLE_TYPE,
  UCHAR_IDENTIFIER_STATUS,
  UCHAR_IDS_UNARY_OPERATOR,
  UCHAR_ID_COMPAT_MATH_CONTINUE,
  UCHAR_ID_COMPAT_MATH_START,
  UCHAR_INDIC_CONJUNCT_BREAK,
  UCHAR_INDIC_POSITIONAL_CATEGORY,
  UCHAR_INDIC_SYLLABIC_CATEGORY,
  UCHAR_JOINING_GROUP,
  UCHAR_JOINING_TYPE,
  UCHAR_JOIN_CONTROL,
  UCHAR_LEAD_CANONICAL_COMBINING_CLASS,
  UCHAR_LINE_BREAK,
  UCHAR_LOWERCASE,
  UCHAR_MODIFIER_COMBINING_MARK,
  UCHAR_NFC_INERT,
  UCHAR_NFC_QUICK_CHECK,
  UCHAR_NFD_INERT,
  UCHAR_NFD_QUICK_CHECK,
  UCHAR_NFKC_INERT,
  UCHAR_NFKC_QUICK_CHECK,
  UCHAR_NFKD_INERT,
  UCHAR_NFKD_QUICK_CHECK,
  UCHAR_NUMERIC_TYPE,
  UCHAR_NUMERIC_VALUE,
} from "./constants-2.ts";
import {
  UCHAR_POSIX_ALNUM,
  UCHAR_POSIX_BLANK,
  UCHAR_POSIX_GRAPH,
  UCHAR_POSIX_PRINT,
  UCHAR_POSIX_XDIGIT,
  UCHAR_SCRIPT,
  UCHAR_SENTENCE_BREAK,
  UCHAR_SOFT_DOTTED,
  UCHAR_TRAIL_CANONICAL_COMBINING_CLASS,
  UCHAR_UPPERCASE,
  UCHAR_VERTICAL_ORIENTATION,
  UCHAR_WORD_BREAK,
  UPROPS_EA_MASK,
  UPROPS_EA_SHIFT,
  UPROPS_ID_TYPE_ALLOWED_MIN,
  UPROPS_LB_MASK,
  UPROPS_LB_SHIFT,
  U_ID_TYPE_DEFAULT_IGNORABLE,
  U_ID_TYPE_DEPRECATED,
  U_ID_TYPE_INCLUSION,
  U_ID_TYPE_LIMITED_USE,
  U_ID_TYPE_NOT_CHARACTER,
  U_ID_TYPE_NOT_NFKC,
  U_ID_TYPE_NOT_XID,
  U_ID_TYPE_OBSOLETE,
  U_ID_TYPE_RECOMMENDED,
  U_ID_TYPE_TECHNICAL,
  U_ID_TYPE_UNCOMMON_USE,
} from "./constants-3.ts";
import { Normalizer2, Normalizer2Impl } from "./records-7.ts";
import { UCPTrie, UNormalization2Mode, UPropertySource, UnicodeSet } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_NFKC } from "./literals-2.ts";
import { JG_ARRAYS, UBIDI_PROPS_TRIE } from "./tables-5.ts";
import { BLOCK_TRIE, NFC, NFKC, PROPS_VECTORS, PROPS_VECTORS_TRIE } from "./tables-6.ts";
import { ToFirstOfLoaded, ToSecondOfLoaded } from "./behind.ts";
import { unicodeSetAddRange } from "./icu-common-uniset.ts";
import { normalizer2ImplLoad, numericType } from "./model-bun-icu-common.ts";
import { getFcd16 } from "./icu-common-normalizer2impl.ts";
import { normalizer2ImplGetCc, normalizer2ImplGetCompQuickCheck } from "./icu-common-normalizer2impl-3.ts";
import { onceBoxGetOrInitCachingErr_Normalizer2ImplFn, onceBoxInitialize_Normalizer2s2Fn } from "./icu-common-umutex.ts";
import { uTrie2IndexFromCp } from "./icu-common-utrie2.ts";
import { fastTrieGet_U162, ucpTrieGet } from "./icu-common-ucptrie.ts";
import { hangulSyllableType, layoutTrie } from "./icu-common-uprops.ts";
import { ucharGet16, uscriptGetScript } from "./icu-common-uchar.ts";

export function upropsUGetIntPropertyValue(c: u32, which: i32): i32 {
  const field = (column: usize, shift: u32, mask: u32): i32 => {
    const to = Math.trunc(PROPS_VECTORS.length / 4);
    const at = ucharGet16(PROPS_VECTORS_TRIE, c) + column;
    let x: u32;
    if (at < to) {
      const bytes = cut(PROPS_VECTORS, at * 4, at * 4 + 4);
      x = load32(bytes, 0);
    } else {
      x = 0;
    }
    const x2: u32 = x;
    return ((x2 >>> shift) & mask) | 0;
  };
  switch (which) {
    case UCHAR_EAST_ASIAN_WIDTH: {
      const to = Math.trunc(PROPS_VECTORS.length / 4);
      const at = ucharGet16(PROPS_VECTORS_TRIE, c) + 0;
      let x: u32;
      if (at < to) {
        const bytes = cut(PROPS_VECTORS, at * 4, at * 4 + 4);
        x = load32(bytes, 0);
      } else {
        x = 0;
      }
      const x2: u32 = x;
      return (x2 & UPROPS_EA_MASK) >> UPROPS_EA_SHIFT;
    }
    case UCHAR_INDIC_CONJUNCT_BREAK: {
      return field(0, 15, 3);
    }
    case UCHAR_LINE_BREAK: {
      const to = Math.trunc(PROPS_VECTORS.length / 4);
      const at = ucharGet16(PROPS_VECTORS_TRIE, c) + 2;
      let x: u32;
      if (at < to) {
        const bytes = cut(PROPS_VECTORS, at * 4, at * 4 + 4);
        x = load32(bytes, 0);
      } else {
        x = 0;
      }
      const x2: u32 = x;
      return (x2 & UPROPS_LB_MASK) >> UPROPS_LB_SHIFT;
    }
    case UCHAR_SENTENCE_BREAK: {
      return field(2, 15, 31);
    }
    case UCHAR_WORD_BREAK: {
      return field(2, 10, 31);
    }
    case UCHAR_GRAPHEME_CLUSTER_BREAK: {
      return field(2, 5, 31);
    }
    case UCHAR_DECOMPOSITION_TYPE: {
      return field(2, 0, 31);
    }
    case UCHAR_BIDI_CLASS: {
      const to = Math.trunc(UBIDI_PROPS_TRIE.index.length / 2);
      const at = uTrie2IndexFromCp(UBIDI_PROPS_TRIE, UBIDI_PROPS_TRIE.indexLength, c);
      let x: u16;
      if (at < to) {
        const bytes = cut(UBIDI_PROPS_TRIE.index, at * 2, at * 2 + 2);
        x = load16(bytes, 0);
      } else {
        x = 0;
      }
      const x2: u16 = x;
      return x2 & UBIDI_CLASS_MASK;
    }
    case UCHAR_JOINING_GROUP: {
      let found: u8 | null = null;
      for (const item of [JG_ARRAYS[0], JG_ARRAYS[1]] as const) {
        const start = item[0];
        const jgArray = item[1];
        const at = (c - start) >>> 0;
        if (at < jgArray.length) {
          found = jgArray[at];
          break;
        }
      }
      const result: u8 | null = found;
      return result !== null ? result : 0;
    }
    case UCHAR_JOINING_TYPE: {
      const to = Math.trunc(UBIDI_PROPS_TRIE.index.length / 2);
      const at = uTrie2IndexFromCp(UBIDI_PROPS_TRIE, UBIDI_PROPS_TRIE.indexLength, c);
      let x: u16;
      if (at < to) {
        const bytes = cut(UBIDI_PROPS_TRIE.index, at * 2, at * 2 + 2);
        x = load16(bytes, 0);
      } else {
        x = 0;
      }
      const x2: u16 = x;
      return (x2 & UBIDI_JT_MASK) >> UBIDI_JT_SHIFT;
    }
    case UCHAR_BIDI_PAIRED_BRACKET_TYPE: {
      const to = Math.trunc(UBIDI_PROPS_TRIE.index.length / 2);
      const at = uTrie2IndexFromCp(UBIDI_PROPS_TRIE, UBIDI_PROPS_TRIE.indexLength, c);
      let x: u16;
      if (at < to) {
        const bytes = cut(UBIDI_PROPS_TRIE.index, at * 2, at * 2 + 2);
        x = load16(bytes, 0);
      } else {
        x = 0;
      }
      const x2: u16 = x;
      return (x2 & UBIDI_BPT_MASK) >> UBIDI_BPT_SHIFT;
    }
    case UCHAR_NUMERIC_TYPE: {
      return numericType(c);
    }
    case UCHAR_BLOCK: {
      return ucpTrieGet(BLOCK_TRIE, c >>> 4) | 0;
    }
    case UCHAR_SCRIPT: {
      return uscriptGetScript(c);
    }
    case UCHAR_HANGUL_SYLLABLE_TYPE: {
      return hangulSyllableType(c);
    }
    case UCHAR_IDENTIFIER_STATUS: {
      const to = Math.trunc(PROPS_VECTORS.length / 4);
      const at = ucharGet16(PROPS_VECTORS_TRIE, c) + 2;
      let x: u32;
      if (at < to) {
        const bytes = cut(PROPS_VECTORS, at * 4, at * 4 + 4);
        x = load32(bytes, 0);
      } else {
        x = 0;
      }
      const x2: u32 = x;
      return bitOf(x2 >>> 26 >= UPROPS_ID_TYPE_ALLOWED_MIN);
    }
    case UCHAR_CANONICAL_COMBINING_CLASS: {
      return normalizer2ImplGetCc(NFC, c);
    }
    case UCHAR_LEAD_CANONICAL_COMBINING_CLASS: {
      return getFcd16(c) >> 8;
    }
    case UCHAR_TRAIL_CANONICAL_COMBINING_CLASS: {
      return getFcd16(c) & 255;
    }
    case UCHAR_NFD_QUICK_CHECK: {
      const norm16 = (c & 0xfffffc00) >>> 0 === 55296 ? INERT : fastTrieGet_U162(NFC.normTrie, c);
      return bitOf(norm16 < NFC.minYesNo || NFC.minMaybeYes <= norm16);
    }
    case UCHAR_NFC_QUICK_CHECK: {
      return normalizer2ImplGetCompQuickCheck(NFC, c);
    }
    case UCHAR_NFKD_QUICK_CHECK: {
      let result: Pinned<Normalizer2Impl> | ThrownUErrorCode;
      try {
        const x: Gc<Ref<[Normalizer2, Normalizer2]>> | null = NFKC.second;
        const x2: [Normalizer2, Normalizer2] =
          x !== null
            ? x.value
            : onceBoxInitialize_Normalizer2s2Fn(new ToSecondOfLoaded(NFKC), (): [Normalizer2, Normalizer2] => {
                const x3 = onceBoxGetOrInitCachingErr_Normalizer2ImplFn(new ToFirstOfLoaded(NFKC), (): Pinned<Normalizer2Impl> =>
                  pinned(normalizer2ImplLoad(BYTES_NFKC)),
                );
                return [new Normalizer2(x3, UNormalization2Mode.Compose), new Normalizer2(x3, UNormalization2Mode.Decompose)];
              });
        const nfkc = x2[0];
        result = nfkc.impl_;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      let x: i32;
      if (!(result instanceof ThrownUErrorCode)) {
        const norm16 = (c & 0xfffffc00) >>> 0 === 55296 ? INERT : fastTrieGet_U162(result.normTrie, c);
        x = bitOf(norm16 < result.minYesNo || result.minMaybeYes <= norm16);
      } else {
        x = 0;
      }
      const x2: i32 = x;
      return x2;
    }
    case UCHAR_NFKC_QUICK_CHECK: {
      let result: Pinned<Normalizer2Impl> | ThrownUErrorCode;
      try {
        const x: Gc<Ref<[Normalizer2, Normalizer2]>> | null = NFKC.second;
        const x2: [Normalizer2, Normalizer2] =
          x !== null
            ? x.value
            : onceBoxInitialize_Normalizer2s2Fn(new ToSecondOfLoaded(NFKC), (): [Normalizer2, Normalizer2] => {
                const x3 = onceBoxGetOrInitCachingErr_Normalizer2ImplFn(new ToFirstOfLoaded(NFKC), (): Pinned<Normalizer2Impl> =>
                  pinned(normalizer2ImplLoad(BYTES_NFKC)),
                );
                return [new Normalizer2(x3, UNormalization2Mode.Compose), new Normalizer2(x3, UNormalization2Mode.Decompose)];
              });
        const nfkc = x2[0];
        result = nfkc.impl_;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      return !(result instanceof ThrownUErrorCode) ? normalizer2ImplGetCompQuickCheck(result, c) : 0;
    }
    default: {
      let result: Pinned<UCPTrie> | ThrownUErrorCode;
      try {
        result = layoutTrie(which);
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      return !(result instanceof ThrownUErrorCode) ? ucpTrieGet(result, c) | 0 : 0;
    }
  }
}

export function upropsGetSource(which: i32): UPropertySource {
  switch (which) {
    case UCHAR_GENERAL_CATEGORY_MASK:
    case UCHAR_NUMERIC_TYPE:
    case UCHAR_NUMERIC_VALUE:
    case UCHAR_POSIX_BLANK:
    case UCHAR_POSIX_GRAPH:
    case UCHAR_POSIX_PRINT:
    case UCHAR_POSIX_XDIGIT: {
      return UPropertySource.Char;
    }
    case UCHAR_POSIX_ALNUM: {
      return UPropertySource.CharAndPropsVec;
    }
    case UCHAR_BLOCK: {
      return UPropertySource.Block;
    }
    case UCHAR_LOWERCASE:
    case UCHAR_UPPERCASE:
    case UCHAR_SOFT_DOTTED:
    case UCHAR_CASE_SENSITIVE:
    case UCHAR_CASED:
    case UCHAR_CASE_IGNORABLE:
    case UCHAR_CHANGES_WHEN_LOWERCASED:
    case UCHAR_CHANGES_WHEN_UPPERCASED:
    case UCHAR_CHANGES_WHEN_TITLECASED:
    case UCHAR_CHANGES_WHEN_CASEMAPPED: {
      return UPropertySource.Case;
    }
    case UCHAR_CHANGES_WHEN_CASEFOLDED: {
      return UPropertySource.CaseAndNorm;
    }
    case UCHAR_BIDI_CONTROL:
    case UCHAR_BIDI_MIRRORED:
    case UCHAR_JOIN_CONTROL:
    case UCHAR_BIDI_CLASS:
    case UCHAR_JOINING_GROUP:
    case UCHAR_JOINING_TYPE:
    case UCHAR_BIDI_PAIRED_BRACKET_TYPE: {
      return UPropertySource.Bidi;
    }
    case UCHAR_FULL_COMPOSITION_EXCLUSION:
    case UCHAR_NFD_INERT:
    case UCHAR_NFC_INERT:
    case UCHAR_CANONICAL_COMBINING_CLASS:
    case UCHAR_LEAD_CANONICAL_COMBINING_CLASS:
    case UCHAR_TRAIL_CANONICAL_COMBINING_CLASS:
    case UCHAR_NFD_QUICK_CHECK:
    case UCHAR_NFC_QUICK_CHECK: {
      return UPropertySource.Nfc;
    }
    case UCHAR_NFKD_INERT:
    case UCHAR_NFKC_INERT:
    case UCHAR_NFKD_QUICK_CHECK:
    case UCHAR_NFKC_QUICK_CHECK: {
      return UPropertySource.Nfkc;
    }
    case UCHAR_CHANGES_WHEN_NFKC_CASEFOLDED: {
      return UPropertySource.NfkcCf;
    }
    case UCHAR_INDIC_POSITIONAL_CATEGORY: {
      return UPropertySource.Inpc;
    }
    case UCHAR_INDIC_SYLLABIC_CATEGORY: {
      return UPropertySource.Insc;
    }
    case UCHAR_VERTICAL_ORIENTATION: {
      return UPropertySource.Vo;
    }
    case 57:
    case 58:
    case 59:
    case 60:
    case 61:
    case 64:
    case 65:
    case 66:
    case 67:
    case 68:
    case 69:
    case 70:
    case 71: {
      return UPropertySource.Emoji;
    }
    case UCHAR_IDS_UNARY_OPERATOR: {
      return UPropertySource.Idsu;
    }
    case UCHAR_ID_COMPAT_MATH_START:
    case UCHAR_ID_COMPAT_MATH_CONTINUE: {
      return UPropertySource.IdCompatMath;
    }
    case UCHAR_MODIFIER_COMBINING_MARK: {
      return UPropertySource.Mcm;
    }
    default: {
      return UPropertySource.PropsVec;
    }
  }
}

export function addStartsAndLimits(ranges: Lasting<[u32, u32][]>, sa: Pinned<UnicodeSet>): void {
  "use inline";
  for (const item of ranges) {
    const start = item[0];
    const end = item[1];
    unicodeSetAddRange(sa, start, start);
    const c = (end + 1) >>> 0;
    unicodeSetAddRange(sa, c, c);
  }
}

export function uHasIdType(c: u32, type_: i32): boolean {
  const to = Math.trunc(PROPS_VECTORS.length / 4);
  const at = ucharGet16(PROPS_VECTORS_TRIE, c) + 2;
  let x: u32;
  if (at < to) {
    const bytes = cut(PROPS_VECTORS, at * 4, at * 4 + 4);
    x = load32(bytes, 0);
  } else {
    x = 0;
  }
  const encoded = x >>> 26;
  const hasBit = (bit: u32): boolean => encoded < EXCLUSIVE && (encoded & bit) !== 0;
  switch (type_) {
    case U_ID_TYPE_NOT_CHARACTER: {
      return encoded === 0;
    }
    case U_ID_TYPE_DEPRECATED: {
      return encoded === 48;
    }
    case U_ID_TYPE_DEFAULT_IGNORABLE: {
      return encoded === 49;
    }
    case U_ID_TYPE_NOT_NFKC: {
      return encoded === 50;
    }
    case U_ID_TYPE_INCLUSION: {
      return encoded === 62;
    }
    case U_ID_TYPE_RECOMMENDED: {
      return encoded === 63;
    }
    case U_ID_TYPE_NOT_XID: {
      return hasBit(1);
    }
    case U_ID_TYPE_OBSOLETE: {
      return hasBit(2);
    }
    case U_ID_TYPE_TECHNICAL: {
      return hasBit(4);
    }
    case U_ID_TYPE_UNCOMMON_USE: {
      return hasBit(8);
    }
    case U_ID_TYPE_LIMITED_USE: {
      return hasBit(16);
    }
    default: {
      return hasBit(32);
    }
  }
}
