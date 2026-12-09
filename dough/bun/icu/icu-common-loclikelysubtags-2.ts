// Made by tools/from-rust/bun.sh.
import { load16, load32, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { NOTHING, cut, isSame, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, listed } from "../rust/buf.ts";
import { Vec, madeTimes, pinned } from "../rust/vec.ts";
import { usizeOfInt } from "../rust/integers.ts";
import {
  URES_BINARY,
  URES_INT_VECTOR,
  U_ILLEGAL_ARGUMENT_ERROR,
  U_INVALID_FORMAT_ERROR,
  U_MISSING_RESOURCE_ERROR,
  U_RESOURCE_TYPE_MISMATCH,
} from "./constants-3.ts";
import { CharstrSpan, Code11Kind, Code3Kind } from "./records-2.ts";
import type { Code11, Code3 } from "./records-2.ts";
import { HashMapSubtag11Code11, HashMapSubtag3Code3 } from "./records-4.ts";
import { LikelySubtags, LocidFields, LocidStorageKind, Lsr } from "./records-5.ts";
import type { LocidStorage } from "./records-5.ts";
import { MaximizedLsr } from "./records-6.ts";
import { ResourceValue } from "./records-8.ts";
import { StringTrieU8s, UStringTrieResult } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_LANGINFO, BYTES_LANGUAGEALIASES } from "./literals.ts";
import { BYTES_LIKELY, BYTES_LSRNUM, BYTES_M49, BYTES_REGIONALIASES, BYTES_SCRIPT, BYTES_SKIP, BYTES_TRIE } from "./literals-2.ts";
import { ALL_LOCALES_TABLE } from "./tables.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { SCRIPT_NAMES } from "./tables-3.ts";
import { SUBTAG_EMPTY_11, SUBTAG_EMPTY_3, SUBTAG_EMPTY_4 } from "./tables-5.ts";
import { charStringsGet, charstrSpanDefault } from "./icu-common-charstr.ts";
import {
  checkLsrNumbers,
  checkMatch,
  languageDigits,
  maximizedLsrDefault,
  maximizedLsrIntoLsr,
  maximizedLsrIsEmpty,
  maximizedLsrSetLanguage,
  maximizedLsrSetRegion,
  maximizedLsrSetScript,
  newMaximizedLsr,
  readAliases_11,
  readAliases_3,
  regionDigits,
} from "./icu-common-loclikelysubtags.ts";
import { likelySubtagsFindIndex } from "./icu-common-loclikelysubtags-3.ts";
import { placesFind_Fn } from "./model-entry.ts";
import { stringTrieLinearMatchNext_U8s, stringTrieNextImpl_U8s } from "./icu-common-ustringtrie.ts";
import { entryOpenDirect } from "./icu-common-uresbund-2.ts";
import { uResourceBundleGetByKeyWithFallback, uResourceBundleRoot } from "./icu-common-uresbund-3.ts";
import { resGetDataString, resourceDataItemAt } from "./icu-common-uresdata.ts";
import { resourceTableGet, resourceValueGetArray, resourceValueGetTable, resourceValuePayload } from "./icu-common-uresdata-2.ts";
import { oneShotHasherWrite } from "./model-bun-wyhash.ts";

export function likelySubtagsLoad(): LikelySubtags {
  const x = entryOpenDirect(null, BYTES_LANGINFO);
  const langInfo = pinned(uResourceBundleRoot(x, x));
  const likely = pinned(uResourceBundleGetByKeyWithFallback(langInfo, BYTES_LIKELY));
  const likely2 = resourceValueGetTable(likely.resource);
  const x2: ResourceValue | null = resourceTableGet(likely2, BYTES_M49);
  if (x2 === null) throw new ThrownUErrorCode(U_MISSING_RESOURCE_ERROR);
  const m49Array = resourceValueGetArray(x2);
  const m49: Lasting<CharstrSpan[]> = madeTimes<CharstrSpan>(27, (): CharstrSpan => charstrSpanDefault());
  const strings = pinned(new Buf());
  const languageAliases = readAliases_11(likely2, BYTES_LANGUAGEALIASES, true, strings);
  const regionAliases = readAliases_3(likely2, BYTES_REGIONALIASES, true, strings);
  const x3: ResourceValue | null = resourceTableGet(likely2, BYTES_LSRNUM);
  if (x3 === null) throw new ThrownUErrorCode(U_MISSING_RESOURCE_ERROR);
  const x4: Bytes = resourceValuePayload(x3, URES_INT_VECTOR, 4);
  const length = x4.length;
  const count = Math.trunc(length / 4);
  const lsrnum: Bytes = x4.subarray(0, count * 4);
  const x5: ResourceValue | null = resourceTableGet(likely2, BYTES_TRIE);
  if (x5 === null) throw new ThrownUErrorCode(U_MISSING_RESOURCE_ERROR);
  const trieBytes: Bytes = resourceValuePayload(x5, URES_BINARY, 1);
  checkLsrNumbers(lsrnum, m49Array, m49, strings);
  if (Math.trunc(lsrnum.length / 4) === 0) throw new ThrownUErrorCode(U_MISSING_RESOURCE_ERROR);
  checkMatch(langInfo, m49Array);
  if (trieBytes.length === 0) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  const trie = new StringTrieU8s(trieBytes, 0, 0);
  let trieUndZzzz: StringTrieU8s = trie;
  const remaining = trieUndZzzz.remaining;
  let x6: UStringTrieResult;
  if (remaining === null) {
    x6 = UStringTrieResult.NoMatch;
  } else if (remaining !== null && remaining === 0) {
    const lent = new Ref<StringTrieU8s>(trieUndZzzz);
    const result = stringTrieNextImpl_U8s(lent, 42);
    trieUndZzzz = lent.value;
    x6 = result;
  } else {
    const lent = new Ref<StringTrieU8s>(trieUndZzzz);
    const result = stringTrieLinearMatchNext_U8s(lent, trieUndZzzz.pos, remaining, 42);
    trieUndZzzz = lent.value;
    x6 = result;
  }
  const remaining2 = trieUndZzzz.remaining;
  let x7: UStringTrieResult;
  if (remaining2 === null) {
    x7 = UStringTrieResult.NoMatch;
  } else if (remaining2 !== null && remaining2 === 0) {
    const lent = new Ref<StringTrieU8s>(trieUndZzzz);
    const result = stringTrieNextImpl_U8s(lent, 42);
    trieUndZzzz = lent.value;
    x7 = result;
  } else {
    const lent = new Ref<StringTrieU8s>(trieUndZzzz);
    const result = stringTrieLinearMatchNext_U8s(lent, trieUndZzzz.pos, remaining2, 42);
    trieUndZzzz = lent.value;
    x7 = result;
  }
  const remaining3 = trieUndZzzz.remaining;
  let x8: UStringTrieResult;
  if (remaining3 === null) {
    x8 = UStringTrieResult.NoMatch;
  } else if (remaining3 !== null && remaining3 === 0) {
    const lent = new Ref<StringTrieU8s>(trieUndZzzz);
    const result = stringTrieNextImpl_U8s(lent, 42);
    trieUndZzzz = lent.value;
    x8 = result;
  } else {
    const lent = new Ref<StringTrieU8s>(trieUndZzzz);
    const result = stringTrieLinearMatchNext_U8s(lent, trieUndZzzz.pos, remaining3, 42);
    trieUndZzzz = lent.value;
    x8 = result;
  }
  if ((x8 as UStringTrieResult) === UStringTrieResult.NoMatch) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  return new LikelySubtags(strings.moved(), languageAliases, regionAliases, trie, trieUndZzzz, lsrnum, m49Array, m49.slice());
}

export function likelySubtagsGetCanonical_11(likelySubtags: Pinned<LikelySubtags>, aliases: HashMapSubtag11Code11, alias: Bytes): Bytes {
  let state: u32 = 0;
  state = Math.imul((state ^ alias.length) >>> 0, 0x1000193) >>> 0;
  const lent = new Ref<u32>(state);
  oneShotHasherWrite(lent, alias);
  state = lent.value;
  const x: usize | null = placesFind_Fn(aliases.places, u64(state), (i: usize): boolean => {
    const all = aliases.keys.room[i].bytes;
    const to = aliases.keys.room[i].len;
    let x: Bytes;
    if (to <= 11) {
      const value: Bytes = cut(all, 0, to);
      x = value;
    } else {
      x = NOTHING;
    }
    const x2: Bytes = x;
    return isSame(alias, x2);
  });
  const x2: Code11 | null = x !== null ? aliases.values.room[x] : null;
  if (x2 !== null && x2.kind === Code11Kind.Short) {
    const canonical = x2.value;
    let x3: Bytes;
    if (canonical.len <= 11) {
      const value: Bytes = cut(canonical.bytes, 0, canonical.len);
      x3 = value;
    } else {
      x3 = NOTHING;
    }
    return x3;
  }
  if (x2 !== null && x2.kind === Code11Kind.Long) {
    const canonical = x2.value;
    return charStringsGet(likelySubtags.strings, canonical);
  }
  return alias;
}

export function likelySubtagsGetCanonical_3(likelySubtags: Pinned<LikelySubtags>, aliases: HashMapSubtag3Code3, alias: Bytes): Bytes {
  let state: u32 = 0;
  state = Math.imul((state ^ alias.length) >>> 0, 0x1000193) >>> 0;
  const lent = new Ref<u32>(state);
  oneShotHasherWrite(lent, alias);
  state = lent.value;
  const x: usize | null = placesFind_Fn(aliases.places, u64(state), (i: usize): boolean => {
    const all = aliases.keys.room[i].bytes;
    const to = aliases.keys.room[i].len;
    let x: Bytes;
    if (to <= 3) {
      const value: Bytes = cut(all, 0, to);
      x = value;
    } else {
      x = NOTHING;
    }
    const x2: Bytes = x;
    return isSame(alias, x2);
  });
  const x2: Code3 | null = x !== null ? aliases.values.room[x] : null;
  if (x2 !== null && x2.kind === Code3Kind.Short) {
    const canonical = x2.value;
    let x3: Bytes;
    if (canonical.len <= 3) {
      const value: Bytes = cut(canonical.bytes, 0, canonical.len);
      x3 = value;
    } else {
      x3 = NOTHING;
    }
    return x3;
  }
  if (x2 !== null && x2.kind === Code3Kind.Long) {
    const canonical = x2.value;
    return charStringsGet(likelySubtags.strings, canonical);
  }
  return alias;
}

/** The result is empty if there is no such entry. */
export function likelySubtagsLsr(likelySubtags: Pinned<LikelySubtags>, index: i32): MaximizedLsr {
  "use inline";
  const to = Math.trunc(likelySubtags.lsrnum.length / 4);
  const at = usizeOfInt(index);
  if (!(at < to) || (at < to && (load32(likelySubtags.lsrnum, at * 4) | 0) === 0)) return maximizedLsrDefault();
  if (at < to && (load32(likelySubtags.lsrnum, at * 4) | 0) === 1) return newMaximizedLsr(BYTES_SKIP, BYTES_SCRIPT, NOTHING);
  const encoded2 = load32(likelySubtags.lsrnum, at * 4) | 0;
  const language = languageDigits(encoded2);
  const region = regionDigits(encoded2);
  const to2 = Math.trunc(SCRIPT_NAMES.length / 4);
  const at6 = usizeOfInt((encoded2 >> 24) & 255);
  const script = at6 < to2 ? cut(SCRIPT_NAMES, at6 * 4, at6 * 4 + 4) : ALL_LOCALES_TABLE;
  let digits: usize = language as usize;
  const next = (): u8 | null => {
    const digit = digits % 27;
    digits = 0 + Math.trunc(digits / 27);
    return digit !== 0 ? (96 + digit) & 255 : null;
  };
  const subtag = pinned(SUBTAG_EMPTY_11.copy());
  const all = subtag.bytes;
  let count = 0;
  for (;;) {
    if (!(count < 11)) break;
    const i = next();
    if (i === null) break;
    const i2 = count++;
    all[i2] = i as u8;
    subtag.len = (subtag.len + 1) & 255;
  }
  const x = pinned(subtag.copy());
  const subtag2 = pinned(SUBTAG_EMPTY_4.copy());
  const all2 = subtag2.bytes;
  const count2 = Math.min(4, script.length);
  for (let i = 0; i < count2; i++) {
    const byte = script[i];
    all2[i] = byte;
    subtag2.len = (subtag2.len + 1) & 255;
  }
  const x2 = pinned(subtag2.copy());
  let digits2: usize = region as usize;
  const next2 = (): u8 | null => {
    const digit = digits2 % 27;
    digits2 = 0 + Math.trunc(digits2 / 27);
    return digit !== 0 ? (64 + digit) & 255 : null;
  };
  const subtag3 = pinned(SUBTAG_EMPTY_3.copy());
  const all3 = subtag3.bytes;
  let count3 = 0;
  for (;;) {
    if (!(count3 < 3)) break;
    const i = next2();
    if (i === null) break;
    const i2 = count3++;
    all3[i2] = i as u8;
    subtag3.len = (subtag3.len + 1) & 255;
  }
  const short = pinned(new Lsr(x.moved(), x2.moved(), subtag3.copy()));
  const lsr = pinned(new MaximizedLsr(short.moved(), false, null, null));
  if (region < 27) {
    const met = likelySubtags.m49[region];
    const x4 = likelySubtags.m49Array.items;
    const length = x4.second;
    let x3: ResourceValue | null;
    if (region < length) {
      const result = resourceDataItemAt(likelySubtags.m49Array.origin.entry.data, likelySubtags.m49Array.items, region);
      x3 = new ResourceValue(likelySubtags.m49Array.origin.entry, likelySubtags.m49Array.origin.validLocaleEntry, result);
    } else {
      x3 = null;
    }
    let x5: Bytes | ThrownUErrorCode | null;
    if (x3 !== null) {
      let result: Bytes | ThrownUErrorCode;
      try {
        const x6: Bytes | null = resGetDataString(x3.entry.data, x3.res);
        if (x6 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
        const to3 = Math.trunc(x6.length / 2);
        let x7: Bytes;
        if (to3 > 0) {
          const to4 = to3 - 1;
          const units: Bytes = x6.subarray(0, to4 * 2);
          x7 = units;
        } else {
          x7 = listed([]);
        }
        result = x7;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      x5 = result;
    } else {
      x5 = null;
    }
    done2: {
      if (x5 !== null && !(x5 instanceof ThrownUErrorCode)) {
        const code: Bytes = x5 as Bytes;
        if (Math.trunc(code.length / 2) <= 3) {
          const to3 = Math.trunc(code.length / 2);
          const subtag4 = pinned(SUBTAG_EMPTY_3.copy());
          const all4 = subtag4.bytes;
          const all5: Pinned<Vec<u8>> = pinned(new Vec<u8>());
          for (let i = 0; i < to3; i++) {
            const u = load16(code, i * 2);
            const at7 = u >>> 5;
            const item = at7 < 4 && (UCURR_GET_NAME_TABLE[at7] & (1 << (u & 31))) !== 0 ? u & 255 : 0;
            if (item === 0) break;
            all5.push(item);
          }
          const all6 = all5;
          const all7: Lasting<u8[]> = all6.all();
          const count4 = Math.min(3, all7.length);
          for (let i = 0; i < count4; i++) {
            const byte = all7[i];
            all4[i] = byte;
            subtag4.len = (subtag4.len + 1) & 255;
          }
          lsr.short.region.become(subtag4);
          break done2;
        }
      }
      maximizedLsrSetRegion(lsr, charStringsGet(likelySubtags.strings, met));
    }
  }
  return lsr.moved();
}

/** Returns the subtags of `locale` if its language is unknown. */
export function likelySubtagsMakeMaximizedLsrFrom(likelySubtags: Pinned<LikelySubtags>, locale: LocidStorage): Lsr {
  let x: Pinned<LocidFields>;
  if (locale.kind === LocidStorageKind.Constant) {
    const fields = locale.value;
    x = fields;
  } else {
    const fields = locale.value;
    x = fields;
  }
  if (x.isBogus) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const x3 = locale as LocidStorage;
  let x2: Pinned<LocidFields>;
  if (x3.kind === LocidStorageKind.Constant) {
    const fields = x3.value;
    x2 = fields;
  } else {
    const fields = x3.value;
    x2 = fields;
  }
  let x4: Bytes;
  if (x2.language.len <= 11) {
    const value: Bytes = cut(x2.language.bytes, 0, x2.language.len);
    x4 = value;
  } else {
    x4 = NOTHING;
  }
  const x6 = locale as LocidStorage;
  let x5: Pinned<LocidFields>;
  if (x6.kind === LocidStorageKind.Constant) {
    const fields = x6.value;
    x5 = fields;
  } else {
    const fields = x6.value;
    x5 = fields;
  }
  let x7: Bytes;
  if (x5.script.len <= 4) {
    const value: Bytes = cut(x5.script.bytes, 0, x5.script.len);
    x7 = value;
  } else {
    x7 = NOTHING;
  }
  const x9 = locale as LocidStorage;
  let x8: Pinned<LocidFields>;
  if (x9.kind === LocidStorageKind.Constant) {
    const fields = x9.value;
    x8 = fields;
  } else {
    const fields = x9.value;
    x8 = fields;
  }
  let x10: Bytes;
  if (x8.region.len <= 3) {
    const value: Bytes = cut(x8.region.bytes, 0, x8.region.len);
    x10 = value;
  } else {
    x10 = NOTHING;
  }
  const max = pinned(
    likelySubtagsMaximize(
      likelySubtags,
      likelySubtagsGetCanonical_11(likelySubtags, likelySubtags.languageAliases, x4),
      x7,
      likelySubtagsGetCanonical_3(likelySubtags, likelySubtags.regionAliases, x10),
    ),
  );
  if (maximizedLsrIsEmpty(max)) return maximizedLsrIntoLsr(pinned(newMaximizedLsr(x4, x7, x10)));
  return maximizedLsrIntoLsr(max);
}

/** The result is empty if a subtag is missing and the trie lacks the language. */
export function likelySubtagsMaximize(likelySubtags: Pinned<LikelySubtags>, language: Bytes, script: Bytes, region: Bytes): MaximizedLsr {
  const language2: Bytes = isText(language, "und") ? NOTHING : language;
  const script2: Bytes = isText(script, "Zzzz") ? NOTHING : script;
  const region2: Bytes = isText(region, "ZZ") ? NOTHING : region;
  let region3: Bytes = region2 as Bytes;
  if (language2.length !== 0 && script2.length !== 0 && region3.length !== 0) return newMaximizedLsr(language2, script2, region3);
  const lent = new Ref<Bytes>(region3);
  const result = likelySubtagsFindIndex(likelySubtags, language2, script2, lent);
  region3 = lent.value;
  if (result === null) return maximizedLsrDefault();
  const max = pinned(likelySubtagsLsr(likelySubtags, result));
  if (language2.length !== 0) maximizedLsrSetLanguage(max, language2);
  if (script2.length !== 0) maximizedLsrSetScript(max, script2);
  if (region3.length !== 0) maximizedLsrSetRegion(max, region3);
  return max.moved();
}
