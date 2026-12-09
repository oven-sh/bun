// Made by tools/from-rust/bun.sh.
import { ch } from "dough";
import { Ref } from "../rust/core.ts";
import { NOTHING, cut, isText, lower, upper } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, makeAsciiUppercase, zeros } from "../rust/buf.ts";
import { pinned } from "../rust/vec.ts";
import { U_ILLEGAL_ARGUMENT_ERROR } from "./constants-3.ts";
import { DynTextSink } from "./abstract.ts";
import { CheckedArraySinkU8 } from "./records-2.ts";
import { Form } from "./records-3.ts";
import { LikelySubtags, LocidStorageKind, Lsr } from "./records-5.ts";
import type { LocidStorage } from "./records-5.ts";
import { SmallChars } from "./records-9.ts";
import { Subtag3, Subtags } from "./records-10.ts";
import { ThrownUErrorCode, Variant } from "./records-11.ts";
import { BYTES_RG, BYTES_SD } from "./literals-2.ts";
import { COUNTRIES, LANGUAGES, VALID_REGION_MAP_AT_HAND } from "./tables-3.ts";
import { SUBTAG_EMPTY_11, SUBTAG_EMPTY_3 } from "./tables-5.ts";
import { BOGUS, SINGLETON } from "./tables-6.ts";
import { CheckedArraySinkU8AsTextSink, SmallCharsAsTextSink } from "./behind.ts";
import { smallCharsDeref } from "./icu-common-charstr.ts";
import { cstringSplitOnce } from "./icu-common-cstring.ts";
import { likelySubtagsLoad, likelySubtagsMakeMaximizedLsrFrom } from "./icu-common-loclikelysubtags-2.ts";
import { onceBoxGetOrInitCachingErr_LikelySubtagsFn } from "./icu-common-umutex.ts";
import {
  appendSubtags,
  icuCommonUlocUlocUlocGetCountry,
  newSubtag_3U8s2,
  shortenCode_11,
  shortenCode_3,
  subtagDefault_3,
  subtagsParseWithVariant,
  subtagsScript,
  variantHasSubtagLongerThan,
} from "./icu-common-uloc.ts";
import { icuCommonUlocUlocCanonicalize, ulocimpGetKeywordValueTo } from "./icu-common-uloc-2.ts";
import { localeInit } from "./icu-common-locid.ts";

/** Writes the canonical ID with new subtags, which `replace` makes from the canonical ID and its old subtags. */
export function replaceLsr(localeId2: Bytes, sink: DynTextSink, replace: (a: Bytes, b: Pinned<Lsr>) => Pinned<Lsr>): void {
  const canonical = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  icuCommonUlocUlocCanonicalize(localeId2, Form.Canonical, new SmallCharsAsTextSink(canonical));
  const x: [Subtags, Variant, Bytes] = subtagsParseWithVariant(smallCharsDeref(canonical));
  const subtags = x[0];
  const variant = x[1];
  const trailing: Bytes = x[2];
  if (variantHasSubtagLongerThan(variant, 8)) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const all = subtags.language;
  const subtag = pinned(SUBTAG_EMPTY_11.copy());
  const all2 = subtag.bytes;
  const count = Math.min(11, all.length);
  for (let i = 0; i < count; i++) {
    const c = all[i];
    const byte = c === ch("_") ? ch("-") : lower(c);
    all2[i] = byte as u8;
    subtag.len = (subtag.len + 1) & 255;
  }
  const x2 = pinned(shortenCode_11(subtag, LANGUAGES));
  const x3 = pinned(subtagsScript(subtags));
  const all3 = subtags.region;
  const subtag2 = pinned(SUBTAG_EMPTY_3.copy());
  const all4 = subtag2.bytes;
  const count2 = Math.min(3, all3.length);
  for (let i = 0; i < count2; i++) {
    const byte = upper(all3[i]);
    all4[i] = byte as u8;
    subtag2.len = (subtag2.len + 1) & 255;
  }
  const lsr = pinned(new Lsr(x2.moved(), x3.moved(), shortenCode_3(subtag2, COUNTRIES)));
  const x4 = replace(smallCharsDeref(canonical), lsr);
  const language = pinned(x4.language.copy());
  const script = pinned(x4.script.copy());
  const region = pinned(x4.region.copy());
  let x6: Bytes;
  if (language.len <= 11) {
    const value: Bytes = cut(language.bytes, 0, language.len);
    x6 = value;
  } else {
    x6 = NOTHING;
  }
  let x5: Bytes;
  if (isText(x6, "und")) {
    x5 = NOTHING;
  } else {
    let x7: Bytes;
    if (language.len <= 11) {
      const value: Bytes = cut(language.bytes, 0, language.len);
      x7 = value;
    } else {
      x7 = NOTHING;
    }
    x5 = x7;
  }
  let x7: Bytes;
  if (script.len <= 4) {
    const value: Bytes = cut(script.bytes, 0, script.len);
    x7 = value;
  } else {
    x7 = NOTHING;
  }
  let x8: Bytes;
  if (region.len <= 3) {
    const value: Bytes = cut(region.bytes, 0, region.len);
    x8 = value;
  } else {
    x8 = NOTHING;
  }
  appendSubtags(x5, x7, x8, variant, sink);
  sink.addAll(trailing);
}

/** Returns the region of a subdivision value ("rg=uszzzz", "sd=usca"), or an empty region if it is not valid. */
export function regionFromKey(localeId2: Bytes, key: Bytes): Subtag3 {
  const start: Bytes = zeros(2);
  const value: Gc<Ref<CheckedArraySinkU8>> = new Ref<CheckedArraySinkU8>(new CheckedArraySinkU8(start, 0));
  ulocimpGetKeywordValueTo(localeId2, key, new CheckedArraySinkU8AsTextSink(value));
  const isValidLength = value.value.length >= 3 && value.value.length <= 6;
  makeAsciiUppercase(start);
  return isValidLength && isValidRegion(start) ? newSubtag_3U8s2(start) : SUBTAG_EMPTY_3.copy();
}

/** Returns the first non-empty region of "rg", the subtag and, with `infer_region`, "sd" and the likely subtags. */
export function ulocimpGetRegionForSupplementalData(localeId2: Bytes, inferRegion: boolean): Subtag3 {
  let region: Pinned<Subtag3> = pinned(regionFromKey(localeId2, BYTES_RG));
  let x: Bytes;
  if (region.len <= 3) {
    const value: Bytes = cut(region.bytes, 0, region.len);
    x = value;
  } else {
    x = NOTHING;
  }
  if (x.length === 0) region = pinned(icuCommonUlocUlocUlocGetCountry(localeId2));
  let x2: Bytes;
  if (region.len <= 3) {
    const value: Bytes = cut(region.bytes, 0, region.len);
    x2 = value;
  } else {
    x2 = NOTHING;
  }
  if (x2.length === 0 && inferRegion) {
    region = pinned(regionFromKey(localeId2, BYTES_SD));
    let x3: Bytes;
    if (region.len <= 3) {
      const value: Bytes = cut(region.bytes, 0, region.len);
      x3 = value;
    } else {
      x3 = NOTHING;
    }
    if (x3.length === 0) {
      let result: Pinned<Subtag3> | ThrownUErrorCode;
      try {
        const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
        const sink: DynTextSink = new SmallCharsAsTextSink(chars2);
        replaceLsr(localeId2, sink, (localeId3: Bytes, lsr: Pinned<Lsr>): Pinned<Lsr> => {
          let x5: Bytes;
          if (lsr.language.len <= 11) {
            const value: Bytes = cut(lsr.language.bytes, 0, lsr.language.len);
            x5 = value;
          } else {
            x5 = NOTHING;
          }
          const x52: Bytes = x5;
          let holds: boolean = x52.length === 4;
          if (holds) {
            let x6: Bytes;
            if (lsr.script.len <= 4) {
              const value: Bytes = cut(lsr.script.bytes, 0, lsr.script.len);
              x6 = value;
            } else {
              x6 = NOTHING;
            }
            holds = x6.length !== 0;
          }
          let holds2: boolean = holds;
          if (!holds2) {
            let x6: Bytes;
            if (lsr.language.len <= 11) {
              const value: Bytes = cut(lsr.language.bytes, 0, lsr.language.len);
              x6 = value;
            } else {
              x6 = NOTHING;
            }
            holds2 = x6.length > 8;
          }
          if (holds2) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
          const x7 = onceBoxGetOrInitCachingErr_LikelySubtagsFn(SINGLETON, (): Pinned<LikelySubtags> => {
            return pinned(likelySubtagsLoad());
          });
          const x6: LocidStorage | null = localeInit(cstringSplitOnce(localeId3, 0)[0]);
          return pinned(likelySubtagsMakeMaximizedLsrFrom(x7, x6 !== null ? x6 : { kind: LocidStorageKind.Constant, value: BOGUS }));
        });
        let x5: Pinned<Buf>;
        if (chars2.len <= 64) {
          x5 = pinned(Buf.of(cut(chars2.inline, 0, chars2.len)));
        } else {
          const result2 = chars2.heap;
          if (result2 instanceof ThrownUErrorCode) throw result2;
          x5 = result2;
        }
        const x52: Pinned<Buf> = x5;
        result = pinned(icuCommonUlocUlocUlocGetCountry(x52.bytes()));
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      let result2: Pinned<Subtag3>;
      try {
        if (result instanceof ThrownUErrorCode) throw result;
        result2 = result;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result2 = pinned(subtagDefault_3());
      }
      region = result2;
    }
  }
  return region.copy();
}

export function isValidRegion(upper2: Bytes): boolean {
  if (!(upper2[0] >= ch("A") && upper2[0] <= ch("Z") && upper2[1] >= ch("A") && upper2[1] <= ch("Z"))) return false;
  const first = upper2[0];
  const second = upper2[1];
  const index = ((first - ch("A")) & 255) * 26 + ((second - ch("A")) & 255);
  const at = 0 + Math.trunc(index / 32);
  let x: u32;
  if (at < 22) {
    const value = VALID_REGION_MAP_AT_HAND[at];
    x = value;
  } else {
    x = 0;
  }
  return (x & (1 << (index % 32))) !== 0;
}
