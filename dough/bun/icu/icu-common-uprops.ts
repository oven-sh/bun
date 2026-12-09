// Made by tools/from-rust/bun.sh.
import { load16, load32 } from "dough";
import { Ref } from "../rust/core.ts";
import { positionFrom } from "../rust/lists.ts";
import { cut, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Vec, filled, isSameList, pinned } from "../rust/vec.ts";
import { ToRef } from "../rust/pointers.ts";
import {
  UBIDI_BIDI_CONTROL_SHIFT,
  UBIDI_IS_MIRRORED_SHIFT,
  UBIDI_JOIN_CONTROL_SHIFT,
  UCASE_CASE_IGNORABLE,
  UCASE_LOWER,
  UCASE_TYPE_MASK,
  UCASE_UPPER,
  UCHAR_BIDI_CONTROL,
  UCHAR_BIDI_MIRRORED,
  UCHAR_CASED,
  UCHAR_CASE_IGNORABLE,
  UCHAR_CASE_SENSITIVE,
  UCHAR_CHANGES_WHEN_CASEFOLDED,
  UCHAR_CHANGES_WHEN_CASEMAPPED,
  UCHAR_CHANGES_WHEN_LOWERCASED,
  UCHAR_CHANGES_WHEN_NFKC_CASEFOLDED,
  UCHAR_CHANGES_WHEN_TITLECASED,
  UCHAR_CHANGES_WHEN_UPPERCASED,
  UCHAR_FULL_COMPOSITION_EXCLUSION,
  UCHAR_GRAPHEME_CLUSTER_BREAK,
  UCHAR_IDS_UNARY_OPERATOR,
  UCHAR_ID_COMPAT_MATH_CONTINUE,
  UCHAR_ID_COMPAT_MATH_START,
  UCHAR_INDIC_POSITIONAL_CATEGORY,
  UCHAR_INDIC_SYLLABIC_CATEGORY,
  UCHAR_JOIN_CONTROL,
  UCHAR_LOWERCASE,
  UCHAR_MODIFIER_COMBINING_MARK,
  UCHAR_NFC_INERT,
  UCHAR_NFD_INERT,
  UCHAR_NFKC_INERT,
  UCHAR_NFKD_INERT,
} from "./constants-2.ts";
import {
  UCHAR_POSIX_ALNUM,
  UCHAR_POSIX_BLANK,
  UCHAR_POSIX_GRAPH,
  UCHAR_POSIX_PRINT,
  UCHAR_POSIX_XDIGIT,
  UCHAR_REGIONAL_INDICATOR,
  UCHAR_SOFT_DOTTED,
  UCHAR_UPPERCASE,
  UNORM_NO,
  UPROPS_ALPHABETIC,
  U_DECIMAL_DIGIT_NUMBER,
  U_GCB_L,
  U_GCB_LV,
  U_GCB_LVT,
  U_GCB_T,
  U_GCB_V,
  U_HST_LEADING_JAMO,
  U_HST_LVT_SYLLABLE,
  U_HST_LV_SYLLABLE,
  U_HST_NOT_APPLICABLE,
  U_HST_TRAILING_JAMO,
  U_HST_VOWEL_JAMO,
  U_INVALID_FORMAT_ERROR,
  U_SPACE_SEPARATOR,
} from "./constants-3.ts";
import { CaseLocale, CodePoints } from "./records-2.ts";
import { DotType } from "./records-3.ts";
import { MappedKind } from "./records-6.ts";
import type { Mapped } from "./records-6.ts";
import { Normalizer2, Normalizer2Impl } from "./records-7.ts";
import { ReorderingBuffer } from "./records-8.ts";
import { SinkState } from "./records-9.ts";
import { UCPTrie, UDataInfo, UNormalization2Mode, UcaseKind, UcaseMapping } from "./records-10.ts";
import { ThrownUErrorCode, WritableAlias } from "./records-11.ts";
import { BYTES_ICU } from "./literals.ts";
import { BYTES_NFKC, BYTES_NFKC__CF, BYTES_ULAYOUT } from "./literals-2.ts";
import { ID_COMPAT_MATH_START, MAKE_SOURCE_INCLUSIONS_TABLE } from "./tables-2.ts";
import { UCASE_TRIE, UPROPS_FLAGS_AT_HAND } from "./tables-3.ts";
import { UBIDI_PROPS_TRIE } from "./tables-5.ts";
import {
  GET_NFD_INSTANCE_INSTANCE,
  MODIFIER_COMBINING_MARK,
  NFC,
  NFKC,
  NFKC_CF,
  PROPS_TRIE,
  PROPS_VECTORS,
  PROPS_VECTORS_TRIE,
  TRIES,
} from "./tables-6.ts";
import { ToFirstOfLoaded, ToSecondOfLoaded } from "./behind.ts";
import { unpack4 } from "./members.ts";
import { codePointsNext } from "./icu-common-utf16.ts";
import { hasBinaryProperty } from "./icu-common-emojiprops.ts";
import { textSinkAddCodePoint_WritableAliasU16, writableAliasAsSlice, writableAliasTruncate } from "./icu-common-sink.ts";
import { doOpenChoice, normalizer2ImplLoad } from "./model-bun-icu-common.ts";
import { normalizer2ImplWithBuffer_UnitWritableAliasFn } from "./icu-common-normalizer2impl.ts";
import { normalizer2ImplDecompose } from "./icu-common-normalizer2impl-2.ts";
import {
  normalizer2ImplCompose,
  normalizer2ImplGetCompQuickCheck,
  normalizer2ImplIsCompInert,
  normalizer2ImplIsDecompInert,
} from "./icu-common-normalizer2impl-3.ts";
import { onceBoxGetOrInitCachingErr_Normalizer2ImplFn, onceBoxInitialize_Normalizer2s2Fn } from "./icu-common-umutex.ts";
import { onceBoxGetOrInitCachingErr_UCPTries3Fn } from "./icu-common-umutex-2.ts";
import { uTrie2IndexFromCp } from "./icu-common-utrie2.ts";
import { ucpTrieOpen } from "./icu-common-ucptrie.ts";
import { upropsUGetIntPropertyValue } from "./icu-common-uprops-2.ts";
import { uIsgraphPosix, ucharGet16 } from "./icu-common-uchar.ts";
import { propsDotType, propsIsCaseSensitive, ucaseMappingOf } from "./icu-common-ucase.ts";

/** The tries of InPC, InSC and vo follow the indexes, which are their number and the limit of each trie. */
export function loadLayoutTries(): [Pinned<UCPTrie>, Pinned<UCPTrie>, Pinned<UCPTrie>] {
  const isAcceptable2 = (info: UDataInfo): boolean => isText(unpack4(info.dataFormat), "Layo") && unpack4(info.formatVersion)[0] === 1;
  const bytes = doOpenChoice(null, BYTES_ICU, BYTES_ULAYOUT, isAcceptable2).memory;
  const length = bytes.length;
  const count = Math.trunc(length / 4);
  const indexes: Bytes = bytes.subarray(0, count * 4);
  const open = (offset: u32): Pinned<UCPTrie> => {
    const trie: Pinned<UCPTrie> | null = offset <= bytes.length ? ucpTrieOpen(cut(bytes, offset)) : null;
    if (trie === null) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
    return trie;
  };
  const to = Math.trunc(indexes.length / 4);
  let x: u32;
  if (0 < to) {
    const bytes2 = cut(indexes, 0, 4);
    x = load32(bytes2, 0);
  } else {
    x = 0;
  }
  const x4 = open(Math.imul(x, 4) >>> 0);
  const to2 = Math.trunc(indexes.length / 4);
  let x2: u32;
  if (1 < to2) {
    const bytes2 = cut(indexes, 4, 8);
    x2 = load32(bytes2, 0);
  } else {
    x2 = 0;
  }
  const x5 = open(x2);
  const to3 = Math.trunc(indexes.length / 4);
  let x3: u32;
  if (2 < to3) {
    const bytes2 = cut(indexes, 8, 12);
    x3 = load32(bytes2, 0);
  } else {
    x3 = 0;
  }
  return [x4, x5, open(x3)];
}

export function layoutTrie(which: i32): Pinned<UCPTrie> {
  const x: [Pinned<UCPTrie>, Pinned<UCPTrie>, Pinned<UCPTrie>] = onceBoxGetOrInitCachingErr_UCPTries3Fn(TRIES, loadLayoutTries);
  const inpc = x[0];
  const insc = x[1];
  const vo = x[2];
  return which === UCHAR_INDIC_POSITIONAL_CATEGORY ? inpc : which === UCHAR_INDIC_SYLLABIC_CATEGORY ? insc : vo;
}

/** Returns `test(c, normalized c)`. */
export function testNormalized(norm2: Normalizer2, c: u32, test: (a: Lasting<u16[]>, b: Lasting<u16[]>) => boolean): boolean {
  const dest: Lasting<u16[]> = filled<u16>(31, 0);
  const src: Lasting<u16[]> = [0, 0];
  const src2 = pinned(new WritableAlias(src, Math.min(0, 2), new Vec<u16>(), SinkState.Buffer));
  const dest2 = pinned(new WritableAlias(dest, Math.min(0, 31), new Vec<u16>(), SinkState.Buffer));
  textSinkAddCodePoint_WritableAliasU16(src2, c);
  let result: true | ThrownUErrorCode;
  try {
    const all: Lasting<u16[]> = writableAliasAsSlice(src2);
    writableAliasTruncate(dest2, 0);
    const impl_ = norm2.impl_;
    normalizer2ImplWithBuffer_UnitWritableAliasFn(impl_, dest2, all.length, (buffer: Pinned<ReorderingBuffer>): void => {
      const x = norm2.mode;
      if (x === UNormalization2Mode.Compose) {
        normalizer2ImplCompose(impl_, all, 0, true, buffer);
        return;
      }
      normalizer2ImplDecompose(impl_, all, 0, buffer);
    });
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  return !(result instanceof ThrownUErrorCode) && test(writableAliasAsSlice(src2), writableAliasAsSlice(dest2));
}

/** Segment_Starter has no lookup: `canon_segment_starters` returns its set. */
export function upropsUHasBinaryProperty(c: u32, which: i32): boolean {
  switch (which) {
    case UCHAR_BIDI_CONTROL: {
      const to = Math.trunc(UBIDI_PROPS_TRIE.index.length / 2);
      const at = uTrie2IndexFromCp(UBIDI_PROPS_TRIE, UBIDI_PROPS_TRIE.indexLength, c);
      let x: u16;
      if (at < to) {
        const bytes = cut(UBIDI_PROPS_TRIE.index, at * 2, at * 2 + 2);
        x = load16(bytes, 0);
      } else {
        x = 0;
      }
      return ((x >> UBIDI_BIDI_CONTROL_SHIFT) & 1) !== 0;
    }
    case UCHAR_BIDI_MIRRORED: {
      const to = Math.trunc(UBIDI_PROPS_TRIE.index.length / 2);
      const at = uTrie2IndexFromCp(UBIDI_PROPS_TRIE, UBIDI_PROPS_TRIE.indexLength, c);
      let x: u16;
      if (at < to) {
        const bytes = cut(UBIDI_PROPS_TRIE.index, at * 2, at * 2 + 2);
        x = load16(bytes, 0);
      } else {
        x = 0;
      }
      return ((x >> UBIDI_IS_MIRRORED_SHIFT) & 1) !== 0;
    }
    case UCHAR_JOIN_CONTROL: {
      const to = Math.trunc(UBIDI_PROPS_TRIE.index.length / 2);
      const at = uTrie2IndexFromCp(UBIDI_PROPS_TRIE, UBIDI_PROPS_TRIE.indexLength, c);
      let x: u16;
      if (at < to) {
        const bytes = cut(UBIDI_PROPS_TRIE.index, at * 2, at * 2 + 2);
        x = load16(bytes, 0);
      } else {
        x = 0;
      }
      return ((x >> UBIDI_JOIN_CONTROL_SHIFT) & 1) !== 0;
    }
    case UCHAR_LOWERCASE: {
      const to = Math.trunc(UCASE_TRIE.index.length / 2);
      const at = uTrie2IndexFromCp(UCASE_TRIE, UCASE_TRIE.indexLength, c);
      let x: u16;
      if (at < to) {
        const bytes = cut(UCASE_TRIE.index, at * 2, at * 2 + 2);
        x = load16(bytes, 0);
      } else {
        x = 0;
      }
      return (x & UCASE_TYPE_MASK) === UCASE_LOWER;
    }
    case UCHAR_UPPERCASE: {
      const to = Math.trunc(UCASE_TRIE.index.length / 2);
      const at = uTrie2IndexFromCp(UCASE_TRIE, UCASE_TRIE.indexLength, c);
      let x: u16;
      if (at < to) {
        const bytes = cut(UCASE_TRIE.index, at * 2, at * 2 + 2);
        x = load16(bytes, 0);
      } else {
        x = 0;
      }
      return (x & UCASE_TYPE_MASK) === UCASE_UPPER;
    }
    case UCHAR_SOFT_DOTTED: {
      const to = Math.trunc(UCASE_TRIE.index.length / 2);
      const at = uTrie2IndexFromCp(UCASE_TRIE, UCASE_TRIE.indexLength, c);
      let x: u16;
      if (at < to) {
        const bytes = cut(UCASE_TRIE.index, at * 2, at * 2 + 2);
        x = load16(bytes, 0);
      } else {
        x = 0;
      }
      return propsDotType(x) === DotType.SoftDotted;
    }
    case UCHAR_CASE_SENSITIVE: {
      const to = Math.trunc(UCASE_TRIE.index.length / 2);
      const at = uTrie2IndexFromCp(UCASE_TRIE, UCASE_TRIE.indexLength, c);
      let x: u16;
      if (at < to) {
        const bytes = cut(UCASE_TRIE.index, at * 2, at * 2 + 2);
        x = load16(bytes, 0);
      } else {
        x = 0;
      }
      return propsIsCaseSensitive(x);
    }
    case UCHAR_CASED: {
      const to = Math.trunc(UCASE_TRIE.index.length / 2);
      const at = uTrie2IndexFromCp(UCASE_TRIE, UCASE_TRIE.indexLength, c);
      let x: u16;
      if (at < to) {
        const bytes = cut(UCASE_TRIE.index, at * 2, at * 2 + 2);
        x = load16(bytes, 0);
      } else {
        x = 0;
      }
      return (x & UCASE_TYPE_MASK) !== 0;
    }
    case UCHAR_CASE_IGNORABLE: {
      const to = Math.trunc(UCASE_TRIE.index.length / 2);
      const at = uTrie2IndexFromCp(UCASE_TRIE, UCASE_TRIE.indexLength, c);
      let x: u16;
      if (at < to) {
        const bytes = cut(UCASE_TRIE.index, at * 2, at * 2 + 2);
        x = load16(bytes, 0);
      } else {
        x = 0;
      }
      return (x & UCASE_CASE_IGNORABLE) !== 0;
    }
    case UCHAR_CHANGES_WHEN_LOWERCASED: {
      const x2: Mapped = ucaseMappingOf(new UcaseMapping(UcaseKind.Lower, CaseLocale.Root), c);
      return x2.kind !== MappedKind.Unchanged;
    }
    case UCHAR_CHANGES_WHEN_UPPERCASED: {
      const x2: Mapped = ucaseMappingOf(new UcaseMapping(UcaseKind.Upper, CaseLocale.Root), c);
      return x2.kind !== MappedKind.Unchanged;
    }
    case UCHAR_CHANGES_WHEN_TITLECASED: {
      const x2: Mapped = ucaseMappingOf(new UcaseMapping(UcaseKind.Title, CaseLocale.Root), c);
      return x2.kind !== MappedKind.Unchanged;
    }
    case UCHAR_CHANGES_WHEN_CASEMAPPED: {
      const x2: Mapped = ucaseMappingOf(new UcaseMapping(UcaseKind.Lower, CaseLocale.Root), c);
      let holds: boolean = x2.kind !== MappedKind.Unchanged;
      if (!holds) {
        const x3: Mapped = ucaseMappingOf(new UcaseMapping(UcaseKind.Upper, CaseLocale.Root), c);
        holds = x3.kind !== MappedKind.Unchanged;
      }
      let holds2: boolean = holds;
      if (!holds2) {
        const x3: Mapped = ucaseMappingOf(new UcaseMapping(UcaseKind.Title, CaseLocale.Root), c);
        holds2 = x3.kind !== MappedKind.Unchanged;
      }
      return holds2;
    }
    case UCHAR_CHANGES_WHEN_CASEFOLDED: {
      return testNormalized(GET_NFD_INSTANCE_INSTANCE, c, (given: Lasting<u16[]>, nfd: Lasting<u16[]>): boolean => {
        const lent: Gc<Ref<CodePoints>> = new Ref<CodePoints>(new CodePoints(nfd));
        let found: boolean = false;
        for (;;) {
          const next: u32 | null = codePointsNext(lent);
          if (next === null) break;
          const x2: Mapped = ucaseMappingOf(new UcaseMapping(UcaseKind.Fold, CaseLocale.Root), next);
          if (x2.kind !== MappedKind.Unchanged) {
            found = true;
            break;
          }
        }
        return found;
      });
    }
    case UCHAR_FULL_COMPOSITION_EXCLUSION: {
      return normalizer2ImplGetCompQuickCheck(NFC, c) === UNORM_NO;
    }
    case UCHAR_NFD_INERT: {
      return normalizer2ImplIsDecompInert(NFC, c);
    }
    case UCHAR_NFC_INERT: {
      return normalizer2ImplIsCompInert(NFC, c);
    }
    case UCHAR_NFKD_INERT: {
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
      return !(result instanceof ThrownUErrorCode) && normalizer2ImplIsDecompInert(result, c);
    }
    case UCHAR_NFKC_INERT: {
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
      return !(result instanceof ThrownUErrorCode) && normalizer2ImplIsCompInert(result, c);
    }
    case UCHAR_CHANGES_WHEN_NFKC_CASEFOLDED: {
      let result: Pinned<Normalizer2Impl> | ThrownUErrorCode;
      try {
        result = onceBoxGetOrInitCachingErr_Normalizer2ImplFn(
          new ToRef<Gc<Ref<Pinned<Normalizer2Impl> | ThrownUErrorCode>> | null>(NFKC_CF),
          (): Pinned<Normalizer2Impl> => pinned(normalizer2ImplLoad(BYTES_NFKC__CF)),
        );
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      let x: boolean;
      if (!(result instanceof ThrownUErrorCode)) {
        const nfkcCf = result as Pinned<Normalizer2Impl>;
        x = testNormalized(
          new Normalizer2(nfkcCf, UNormalization2Mode.Compose),
          c,
          (src: Lasting<u16[]>, dest: Lasting<u16[]>): boolean => !isSameList<u16>(src, dest, (x, y) => x === y),
        );
      } else {
        x = false;
      }
      return x;
    }
    case UCHAR_POSIX_ALNUM: {
      const to = Math.trunc(PROPS_VECTORS.length / 4);
      const at = ucharGet16(PROPS_VECTORS_TRIE, c) + 1;
      let x: u32;
      if (at < to) {
        const bytes = cut(PROPS_VECTORS, at * 4, at * 4 + 4);
        x = load32(bytes, 0);
      } else {
        x = 0;
      }
      return (x & (1 << UPROPS_ALPHABETIC)) !== 0 || (ucharGet16(PROPS_TRIE, c) & 31) === U_DECIMAL_DIGIT_NUMBER;
    }
    case UCHAR_POSIX_BLANK: {
      return c === 9 || (ucharGet16(PROPS_TRIE, c) & 31) === U_SPACE_SEPARATOR;
    }
    case UCHAR_POSIX_GRAPH: {
      return uIsgraphPosix(c);
    }
    case UCHAR_POSIX_PRINT: {
      return (ucharGet16(PROPS_TRIE, c) & 31) === U_SPACE_SEPARATOR || uIsgraphPosix(c);
    }
    case UCHAR_POSIX_XDIGIT: {
      let x: boolean;
      switch (c) {
        case 65:
        case 66:
        case 67:
        case 68:
        case 69:
        case 70:
        case 97:
        case 98:
        case 99:
        case 100:
        case 101:
        case 102:
        case 65313:
        case 65314:
        case 65315:
        case 65316:
        case 65317:
        case 65318:
        case 65345:
        case 65346:
        case 65347:
        case 65348:
        case 65349:
        case 65350: {
          x = true;
          break;
        }
        default: {
          x = false;
        }
      }
      return x || (ucharGet16(PROPS_TRIE, c) & 31) === U_DECIMAL_DIGIT_NUMBER;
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
      return hasBinaryProperty(c, which);
    }
    case UCHAR_REGIONAL_INDICATOR: {
      return c >= 0x1f1e6 && c <= 0x1f1ff;
    }
    case UCHAR_IDS_UNARY_OPERATOR: {
      return c >= 12286 && c <= 12287;
    }
    case UCHAR_ID_COMPAT_MATH_START: {
      return ID_COMPAT_MATH_START.includes(c);
    }
    case UCHAR_ID_COMPAT_MATH_CONTINUE: {
      return MAKE_SOURCE_INCLUSIONS_TABLE.some(x => c >= x[0] && c <= x[1]) || ID_COMPAT_MATH_START.includes(c);
    }
    case UCHAR_MODIFIER_COMBINING_MARK: {
      return MODIFIER_COMBINING_MARK.some(x => c >= x[0] && c <= x[1]);
    }
    default: {
      const bit: usize | null = positionFrom(0, 32, i => UPROPS_FLAGS_AT_HAND[i] === which);
      const to = Math.trunc(PROPS_VECTORS.length / 4);
      const at = ucharGet16(PROPS_VECTORS_TRIE, c) + 1;
      let x: u32;
      if (at < to) {
        const bytes = cut(PROPS_VECTORS, at * 4, at * 4 + 4);
        x = load32(bytes, 0);
      } else {
        x = 0;
      }
      return (x & (1 << ((bit !== null ? bit : 0) >>> 0))) !== 0;
    }
  }
}

export function hangulSyllableType(c: u32): i32 {
  if (c > 0xffff) return U_HST_NOT_APPLICABLE;
  const x = upropsUGetIntPropertyValue(c, UCHAR_GRAPHEME_CLUSTER_BREAK);
  switch (x) {
    case U_GCB_L: {
      return U_HST_LEADING_JAMO;
    }
    case U_GCB_V: {
      return U_HST_VOWEL_JAMO;
    }
    case U_GCB_T: {
      return U_HST_TRAILING_JAMO;
    }
    case U_GCB_LV: {
      return U_HST_LV_SYLLABLE;
    }
    case U_GCB_LVT: {
      return U_HST_LVT_SYLLABLE;
    }
    default: {
      return U_HST_NOT_APPLICABLE;
    }
  }
}
