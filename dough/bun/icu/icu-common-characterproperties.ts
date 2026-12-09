// Made by tools/from-rust/bun.sh.
import { Ref } from "../rust/core.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { usizeOfInt } from "../rust/integers.ts";
import { ToRef, oneOf } from "../rust/pointers.ts";
import { MAX_UNICODE } from "./constants.ts";
import { UCHAR_INDIC_POSITIONAL_CATEGORY, UCHAR_INDIC_SYLLABIC_CATEGORY, UCHAR_INT_START } from "./constants-2.ts";
import { UCHAR_SEGMENT_STARTER, UCHAR_VERTICAL_ORIENTATION, UNISET_MAX_VALUE, U_ILLEGAL_ARGUMENT_ERROR } from "./constants-3.ts";
import { Normalizer2, Normalizer2Impl } from "./records-7.ts";
import { SuccessorsU32Fn, UNormalization2Mode, UPropertySource, UnicodeSet } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_NFKC, BYTES_NFKC__CF } from "./literals-2.ts";
import { ID_COMPAT_MATH_START_AT_HAND, MAKE_SOURCE_INCLUSIONS_TABLE } from "./tables-2.ts";
import { UCASE_TRIE } from "./tables-3.ts";
import {
  BINARY_PROPERTY_SET_CACHE,
  BLOCK_TRIE,
  INCLUSIONS_FOR_SOURCE_CACHE,
  MODIFIER_COMBINING_MARK,
  NFC,
  NFKC,
  NFKC_CF,
  PROPS_VECTORS_TRIE,
  SET_BY_FILTER_CACHE,
} from "./tables-6.ts";
import { ToFirstOfLoaded, ToSecondOfLoaded } from "./behind.ts";
import { unicodeSetAddRange } from "./icu-common-uniset.ts";
import { emojipropsAddPropertyStarts } from "./icu-common-emojiprops.ts";
import { normalizer2ImplLoad } from "./model-bun-icu-common.ts";
import { canonSegmentStarters, normalizer2ImplAddPropertyStarts } from "./icu-common-normalizer2impl-3.ts";
import { onceBoxGetOrInitCachingErr_Normalizer2ImplFn, onceBoxInitialize_Normalizer2s2Fn } from "./icu-common-umutex.ts";
import { onceBoxGetOrInitCachingErr_UnicodeSetFn } from "./icu-common-umutex-2.ts";
import { uTrie2EnumRanges_Fn } from "./icu-common-utrie2.ts";
import { ucpTrieRangeLimit } from "./icu-common-ucptrie.ts";
import { ubidiAddPropertyStarts } from "./icu-common-ubidi-props.ts";
import { layoutTrie, upropsUHasBinaryProperty } from "./icu-common-uprops.ts";
import { addStartsAndLimits, upropsGetSource, upropsUGetIntPropertyValue } from "./icu-common-uprops-2.ts";
import { ucharAddPropertyStarts } from "./icu-common-uchar.ts";
import { successorsNext_U32Fn } from "./model-core-iter.ts";

export function makeSourceInclusions(src: UPropertySource): UnicodeSet {
  const inclusions = pinned(new UnicodeSet(new Vec<u32>(), null));
  const addLayoutStarts = (which: i32): void => {
    const x = layoutTrie(which);
    let iterator: Pinned<SuccessorsU32Fn> = pinned(
      new SuccessorsU32Fn(0, (given: u32): u32 | null => {
        const result = ucpTrieRangeLimit(x, given);
        const limit = Math.max(result, (given + 1) >>> 0);
        return limit <= MAX_UNICODE ? Math.max(result, (given + 1) >>> 0) : null;
      }),
    );
    for (;;) {
      const next: u32 | null = successorsNext_U32Fn(iterator);
      if (next === null) break;
      unicodeSetAddRange(inclusions, next, next);
    }
  };
  switch (src) {
    case UPropertySource.Inpc: {
      addLayoutStarts(UCHAR_INDIC_POSITIONAL_CATEGORY);
      break;
    }
    case UPropertySource.Insc: {
      addLayoutStarts(UCHAR_INDIC_SYLLABIC_CATEGORY);
      break;
    }
    case UPropertySource.Vo: {
      addLayoutStarts(UCHAR_VERTICAL_ORIENTATION);
      break;
    }
    case UPropertySource.Char: {
      ucharAddPropertyStarts(inclusions);
      break;
    }
    case UPropertySource.PropsVec: {
      uTrie2EnumRanges_Fn(PROPS_VECTORS_TRIE, (start: u32, given: u32, given2: u32): boolean => {
        unicodeSetAddRange(inclusions, start, start);
        return true;
      });
      break;
    }
    case UPropertySource.CharAndPropsVec: {
      ucharAddPropertyStarts(inclusions);
      uTrie2EnumRanges_Fn(PROPS_VECTORS_TRIE, (start: u32, given: u32, given2: u32): boolean => {
        unicodeSetAddRange(inclusions, start, start);
        return true;
      });
      break;
    }
    case UPropertySource.CaseAndNorm: {
      normalizer2ImplAddPropertyStarts(NFC, inclusions);
      uTrie2EnumRanges_Fn(UCASE_TRIE, (start: u32, given: u32, given2: u32): boolean => {
        unicodeSetAddRange(inclusions, start, start);
        return true;
      });
      break;
    }
    case UPropertySource.Nfc: {
      normalizer2ImplAddPropertyStarts(NFC, inclusions);
      break;
    }
    case UPropertySource.Nfkc: {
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
      normalizer2ImplAddPropertyStarts(nfkc.impl_, inclusions);
      break;
    }
    case UPropertySource.NfkcCf: {
      normalizer2ImplAddPropertyStarts(
        onceBoxGetOrInitCachingErr_Normalizer2ImplFn(
          new ToRef<Gc<Ref<Pinned<Normalizer2Impl> | ThrownUErrorCode>> | null>(NFKC_CF),
          (): Pinned<Normalizer2Impl> => pinned(normalizer2ImplLoad(BYTES_NFKC__CF)),
        ),
        inclusions,
      );
      break;
    }
    case UPropertySource.Case: {
      uTrie2EnumRanges_Fn(UCASE_TRIE, (start: u32, given: u32, given2: u32): boolean => {
        unicodeSetAddRange(inclusions, start, start);
        return true;
      });
      break;
    }
    case UPropertySource.Bidi: {
      ubidiAddPropertyStarts(inclusions);
      break;
    }
    case UPropertySource.IdCompatMath: {
      addStartsAndLimits(MAKE_SOURCE_INCLUSIONS_TABLE, inclusions);
      const all = pinned(new Vec<[u32, u32]>());
      all.reserve(0 + 13);
      for (let i = 0; i < 13; i++) {
        const c = ID_COMPAT_MATH_START_AT_HAND[i];
        all.push([c, c]);
      }
      addStartsAndLimits(all.all(), inclusions);
      break;
    }
    case UPropertySource.Mcm: {
      addStartsAndLimits(MODIFIER_COMBINING_MARK, inclusions);
      break;
    }
    case UPropertySource.Emoji: {
      emojipropsAddPropertyStarts(inclusions);
      break;
    }
    case UPropertySource.Idsu: {
      unicodeSetAddRange(inclusions, 12286, 12286);
      unicodeSetAddRange(inclusions, 0x3000, 0x3000);
      break;
    }
    default: {
      let iterator: Pinned<SuccessorsU32Fn> = pinned(
        new SuccessorsU32Fn(0, (given: u32): u32 | null => {
          const result = ucpTrieRangeLimit(BLOCK_TRIE, given);
          const limit = Math.max(result, (given + 1) >>> 0);
          return limit <= MAX_UNICODE ? Math.max(result, (given + 1) >>> 0) : null;
        }),
      );
      for (;;) {
        const next: u32 | null = successorsNext_U32Fn(iterator);
        if (next === null) break;
        const c = Math.min(UNISET_MAX_VALUE, (next << 4) >>> 0);
        unicodeSetAddRange(inclusions, c, c);
      }
      break;
    }
  }
  return inclusions.moved();
}

/** Returns U+0000 and the code points at which the value of `prop` changes. */
export function makeIntPropertyInclusions(prop: i32): UnicodeSet {
  const inclusions = pinned(new UnicodeSet(new Vec<u32>(), null));
  let previous: i32 = 0 as i32;
  unicodeSetAddRange(inclusions, 0, 0);
  const src = upropsGetSource(prop);
  const all = onceBoxGetOrInitCachingErr_UnicodeSetFn(
    oneOf<Gc<Ref<Pinned<UnicodeSet> | ThrownUErrorCode>> | null>(INCLUSIONS_FOR_SOURCE_CACHE, src),
    (): Pinned<UnicodeSet> => pinned(makeSourceInclusions(src)),
  ).list;
  const length = all.length;
  const units: Lasting<u32[]> = all.all();
  const count = Math.trunc(length / 2);
  for (let i = 0; i < count; i++) {
    const from = units[i * 2];
    const end = ((units[i * 2 + 1] - 1) >>> 0) + 1;
    for (let c = from; c < end; c++) {
      const value = upropsUGetIntPropertyValue(c, prop);
      if (value !== previous) {
        unicodeSetAddRange(inclusions, c, c);
        previous = value;
      }
    }
  }
  return inclusions.moved();
}

/** Returns the code points for which `contains`, a test of the value of `prop`, is true. */
export function setByFilter(prop: i32, contains: (a: u32) => boolean): UnicodeSet {
  const at = usizeOfInt((prop - UCHAR_INT_START) | 0);
  let inclusions: Pinned<UnicodeSet> | ThrownUErrorCode;
  if (at < 27) {
    let result: Pinned<UnicodeSet> | ThrownUErrorCode;
    try {
      result = onceBoxGetOrInitCachingErr_UnicodeSetFn(
        oneOf<Gc<Ref<Pinned<UnicodeSet> | ThrownUErrorCode>> | null>(SET_BY_FILTER_CACHE, at),
        (): Pinned<UnicodeSet> => pinned(makeIntPropertyInclusions(prop)),
      );
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    inclusions = result;
  } else {
    let result: Pinned<UnicodeSet> | ThrownUErrorCode;
    try {
      const src = upropsGetSource(prop);
      result = onceBoxGetOrInitCachingErr_UnicodeSetFn(
        oneOf<Gc<Ref<Pinned<UnicodeSet> | ThrownUErrorCode>> | null>(INCLUSIONS_FOR_SOURCE_CACHE, src),
        (): Pinned<UnicodeSet> => pinned(makeSourceInclusions(src)),
      );
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    inclusions = result;
  }
  const set = pinned(new UnicodeSet(new Vec<u32>(), null));
  let start: u32 | null = null as u32 | null;
  if (inclusions instanceof ThrownUErrorCode) throw inclusions;
  const length = inclusions.list.length;
  const units: Lasting<u32[]> = inclusions.list.all();
  const count = Math.trunc(length / 2);
  for (let i = 0; i < count; i++) {
    const from = units[i * 2];
    const end = ((units[i * 2 + 1] - 1) >>> 0) + 1;
    for (let c = from; c < end; c++) {
      if (contains(c)) {
        if (start === null) {
          start = c as u32 | null;
        }
      } else {
        const old = start;
        start = null as u32 | null;
        if (old !== null) unicodeSetAddRange(set, old, (c - 1) >>> 0);
      }
    }
  }
  const start2: u32 | null = start;
  if (start2 !== null) unicodeSetAddRange(set, start2, UNISET_MAX_VALUE);
  return set.moved();
}

/** Has no strings. */
export function binaryPropertySet(property: i32): Pinned<UnicodeSet> {
  const at = usizeOfInt(property);
  const hasCached = at < 76;
  if (!hasCached) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  return onceBoxGetOrInitCachingErr_UnicodeSetFn(
    oneOf<Gc<Ref<Pinned<UnicodeSet> | ThrownUErrorCode>> | null>(BINARY_PROPERTY_SET_CACHE, at),
    (): Pinned<UnicodeSet> => {
      if (property === UCHAR_SEGMENT_STARTER) return pinned(canonSegmentStarters());
      return pinned(setByFilter(property, (c: u32): boolean => upropsUHasBinaryProperty(c, property)));
    },
  );
}
