// Made by tools/from-rust/bun.sh.
import { bitOf, ch, int, subarray, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { ThrownUsize } from "../rust/lists.ts";
import { NOTHING, cut, isAsciiAlphanumeric, isAsciiLetter, isSame, lower, startsWith, upper } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, listed, makeAsciiLowercase } from "../rust/buf.ts";
import { Vec, partitionPoint, pinned, searchBy } from "../rust/vec.ts";
import { eqIgnoreAsciiCase } from "../rust/formatting.ts";
import { Records, sortRecords } from "../rust/records.ts";
import { LDMLEXT } from "./constants.ts";
import { PRIVATEUSE } from "./constants-2.ts";
import { ULOC_TAG_SEP, U_ILLEGAL_ARGUMENT_ERROR, U_MEMORY_ALLOCATION_ERROR } from "./constants-3.ts";
import { DynTextSink } from "./abstract.ts";
import { CowU8sKind } from "./records-2.ts";
import type { CowU8s } from "./records-2.ts";
import { HashMapSubtag8Unit } from "./records-4.ts";
import { LanguageTag, MapEntrySubtag8UnitKind } from "./records-5.ts";
import type { MapEntrySubtag8Unit } from "./records-5.ts";
import { MapOccupiedEntrySubtag8Unit, MapVacantEntrySubtag8Unit } from "./records-6.ts";
import { Scanner, SmallChars, SplitIterator } from "./records-9.ts";
import { Subtag8 } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_YES } from "./literals-2.ts";
import { BYTES__POSIX } from "./literals-3.ts";
import { ALL_LOCALES_TABLE } from "./tables.ts";
import { ULOCIMP_TO_LANGUAGE_TAG_TO_TABLE } from "./tables-2.ts";
import { LANG_UND, PREFERRED, PRIVATEUSE_KEY } from "./tables-3.ts";
import {
  LOCALE_ATTRIBUTE_KEY,
  POSIX_KEY,
  POSIX_VALUE,
  PRIVUSE_VARIANT_PREFIX,
  SUBTAG_EMPTY_3,
  SUBTAG_EMPTY_4,
  SUBTAG_EMPTY_8,
} from "./tables-5.ts";
import { SmallCharsAsTextSink } from "./behind.ts";
import { equalsSubtag8 } from "./members.ts";
import {
  vecMapDefault_U8VecU8,
  vecMapTryInsertIfAbsent_U8sCowU8s,
  vecMapTryInsert_U8VecU8,
  vecMapTryInsert_U8sCowU8s,
} from "./icu-common-maps.ts";
import { tryConcat_U8 } from "./model-bun-icu-common.ts";
import { placesAdd, placesFind_Fn } from "./model-entry.ts";
import { subtagCmp_8, subtagDefault_3, subtagDefault_4, subtagDefault_8 } from "./icu-common-uloc.ts";
import { ulocimpToLegacyKey, ulocimpToLegacyType } from "./icu-common-uloc-keytype.ts";
import {
  isExtensionSingleton,
  isVariantSubtag,
  joinAttributes,
  scannerNextIf_Fn,
  scannerNextIf_Fn_2,
  scannerNextIf_Fn_3,
  splitAtKey,
  ultagIsRegionSubtag,
} from "./icu-common-uloc-tag.ts";
import { hashMapDefault_Subtag8UnitBuildHasherDefaultOneShotHasher } from "./model-hashbrown-map.ts";
import { oneShotHasherWrite } from "./model-bun-wyhash.ts";
import { splitIteratorNext } from "./core-string-immutable.ts";

/** Consumes the next subtag if it passes `test`. */
export function scannerNextIf_Fn_4(scanner: Pinned<Scanner>, test: (a: Bytes) => boolean): Bytes | null {
  const left: Lasting<Bytes[]> = scanner.subtags;
  let x: Bytes | null;
  if (left.length > 0 && test(left[0])) {
    scanner.subtags = subarray(left, 1);
    x = left[0];
  } else {
    x = null;
  }
  if (x === null) return null;
  const subtag: Bytes = x;
  scanner.next += subtag.length + 1;
  return subtag;
}

/** Consumes the next subtag if it passes `test`. */
export function scannerNextIf_Fn_5(scanner: Pinned<Scanner>, test: (a: Bytes) => boolean): Bytes | null {
  const left: Lasting<Bytes[]> = scanner.subtags;
  let x: Bytes | null;
  if (left.length > 0 && test(left[0])) {
    scanner.subtags = subarray(left, 1);
    x = left[0];
  } else {
    x = null;
  }
  if (x === null) return null;
  const subtag: Bytes = x;
  scanner.next += subtag.length + 1;
  return subtag;
}

/** Consumes the next subtag if it passes `test`. */
export function scannerNextIf_Fn_6(scanner: Pinned<Scanner>, test: (a: Bytes) => boolean): Bytes | null {
  const left: Lasting<Bytes[]> = scanner.subtags;
  let x: Bytes | null;
  if (left.length > 0 && test(left[0])) {
    scanner.subtags = subarray(left, 1);
    x = left[0];
  } else {
    x = null;
  }
  if (x === null) return null;
  const subtag: Bytes = x;
  scanner.next += subtag.length + 1;
  return subtag;
}

/** Consumes the next subtag if it passes `test`. */
export function scannerNextIf_Fn_7(scanner: Pinned<Scanner>, test: (a: Bytes) => boolean): Bytes | null {
  const left: Lasting<Bytes[]> = scanner.subtags;
  let x: Bytes | null;
  if (left.length > 0 && test(left[0])) {
    scanner.subtags = subarray(left, 1);
    x = left[0];
  } else {
    x = null;
  }
  if (x === null) return null;
  const subtag: Bytes = x;
  scanner.next += subtag.length + 1;
  return subtag;
}

export function languageTagDefault(): LanguageTag {
  "use inline";
  return new LanguageTag(
    subtagDefault_8(),
    subtagDefault_3(),
    subtagDefault_4(),
    subtagDefault_3(),
    new Records<Subtag8>(),
    vecMapDefault_U8VecU8(),
    new Buf(),
    0,
  );
}

export function toLowercase(s: Bytes): Buf {
  "use inline";
  const lowercase = pinned(Buf.of(s));
  makeAsciiLowercase(lowercase.bytes());
  return lowercase.moved();
}

/** Returns the longest legacy or redundant tag that `tag` starts with, and its preferred value. */
export function findPreferred(tag: Bytes): [Bytes, Bytes] | null {
  const shortEnough: usize = partitionPoint(PREFERRED, 0, PREFERRED.length, (given: [Bytes, Bytes]): boolean => {
    const old = given[0];
    return old.length <= tag.length;
  });
  let x: Lasting<[Bytes, Bytes][]>;
  if (shortEnough <= PREFERRED.length) {
    const value: Lasting<[Bytes, Bytes][]> = subarray(PREFERRED, 0, shortEnough);
    x = value;
  } else {
    x = [];
  }
  let found: [Bytes, Bytes] | null = null;
  for (let i = x.length - 1; i >= 0; i--) {
    const item = x[i];
    const old = item[0];
    const at = old.length;
    const x2: [Bytes, Bytes] = at <= tag.length ? [cut(tag, 0, at), cut(tag, at)] : [NOTHING, NOTHING];
    const start: Bytes = x2[0];
    const rest: Bytes = x2[1];
    if ((rest.length === 0 || (rest.length >= 1 && rest[0] === ULOC_TAG_SEP)) && eqIgnoreAsciiCase(start, old)) {
      found = item;
      break;
    }
  }
  const result: [Bytes, Bytes] | null = found;
  return result;
}

export function newLanguageTag(langtag: Bytes): LanguageTag {
  if (langtag.length >= 0x7fffffff) throw new ThrownUErrorCode(U_MEMORY_ALLOCATION_ERROR);
  const tag = pinned(languageTagDefault());
  const x: [Bytes, Bytes] | null = findPreferred(langtag);
  if (x !== null) {
    const old = x[0];
    const new_ = x[1];
    let x2: Bytes;
    if (old.length <= langtag.length) {
      const value: Bytes = cut(langtag, old.length);
      x2 = value;
    } else {
      x2 = NOTHING;
    }
    languageTagParse(tag, pinned(tryConcat_U8([new_, x2])).bytes());
    tag.parsedLength = tag.parsedLength - new_.length + old.length;
  } else {
    languageTagParse(tag, langtag);
  }
  sortRecords(tag.variants.room, 0, tag.variants.length, (x2, y) => subtagCmp_8(x2, y));
  return tag.moved();
}

/** Consumes variants while they pass `test`. Returns false at a duplicate. */
export function languageTagParseVariants(
  languageTag: Pinned<LanguageTag>,
  scanner: Pinned<Scanner>,
  test: (a: Bytes) => boolean,
  seen: Gc<Ref<HashMapSubtag8Unit>>,
): boolean {
  for (;;) {
    const variant: Bytes | null = scannerNextIf_Fn_7(scanner, test);
    if (variant === null) break;
    const subtag = pinned(SUBTAG_EMPTY_8.copy());
    const all = subtag.bytes;
    const count = Math.min(8, variant.length);
    for (let i = 0; i < count; i++) {
      const byte = upper(variant[i]);
      all[i] = byte as u8;
      subtag.len = (subtag.len + 1) & 255;
    }
    const variant2 = pinned(subtag.copy());
    const key = pinned(variant2.copy());
    let state: u32 = 0;
    let x2: Bytes;
    if (key.len <= 8) {
      const value: Bytes = cut(key.bytes, 0, key.len);
      x2 = value;
    } else {
      x2 = NOTHING;
    }
    state = Math.imul((state ^ x2.length) >>> 0, 0x1000193) >>> 0;
    const lent = new Ref<u32>(state);
    oneShotHasherWrite(lent, x2);
    state = lent.value;
    const hash: u64 = u64(state);
    const at: usize | null = placesFind_Fn(seen.value.places, hash, (i: usize): boolean => equalsSubtag8(seen.value.keys.room[i], key));
    const x3: MapEntrySubtag8Unit =
      at !== null
        ? { kind: MapEntrySubtag8UnitKind.Occupied, value: new MapOccupiedEntrySubtag8Unit(seen, at) }
        : { kind: MapEntrySubtag8UnitKind.Vacant, value: pinned(new MapVacantEntrySubtag8Unit(seen, hash, key.moved())) };
    let x: true | null;
    if (x3.kind === MapEntrySubtag8UnitKind.Occupied) {
      const it = x3.value;
      const to = it.map;
      x = true;
    } else {
      const it = x3.value;
      const to = it.map;
      const hash2: u64 = it.hash;
      to.value.keys.push(it.key.copy());
      to.value.values.push(true);
      placesAdd(to.value.places, hash2);
      x = null;
    }
    if (x !== null) return false;
    languageTag.variants.push(variant2.copy());
    languageTag.parsedLength = scanner.next - 1;
  }
  return true;
}

/** Consumes subtags up to the first one that the syntax does not allow. */
export function languageTagParse(languageTag: Pinned<LanguageTag>, tag: Bytes): void {
  let iterator: Pinned<SplitIterator> = pinned(new SplitIterator(tag, 0, ULOCIMP_TO_LANGUAGE_TAG_TO_TABLE));
  const all: Pinned<Vec<Bytes>> = pinned(new Vec<Bytes>());
  for (;;) {
    const next: Bytes | null = splitIteratorNext(iterator);
    if (next === null) break;
    all.push(next);
  }
  const scanner = pinned(new Scanner(all.all(), 0));
  const seen: Gc<Ref<HashMapSubtag8Unit>> = new Ref<HashMapSubtag8Unit>(hashMapDefault_Subtag8UnitBuildHasherDefaultOneShotHasher());
  const language: Bytes | null = scannerNextIf_Fn(scanner, (a: Bytes): boolean => {
    return a.length >= 2 && a.length <= 8 && a.every(x => isAsciiLetter(x));
  });
  if (language !== null) {
    const subtag = pinned(SUBTAG_EMPTY_8.copy());
    const all2 = subtag.bytes;
    const count = Math.min(8, language.length);
    for (let i = 0; i < count; i++) {
      const byte = lower(language[i]);
      all2[i] = byte as u8;
      subtag.len = (subtag.len + 1) & 255;
    }
    languageTag.language.become(subtag);
    if (language.length <= 3) {
      const extlang: Bytes | null = scannerNextIf_Fn_2(scanner, (a: Bytes): boolean => {
        return a.length === 3 && a.every(x => isAsciiLetter(x));
      });
      if (extlang !== null) {
        const subtag2 = pinned(SUBTAG_EMPTY_3.copy());
        const all3 = subtag2.bytes;
        const count2 = Math.min(3, extlang.length);
        for (let i = 0; i < count2; i++) {
          const byte = lower(extlang[i]);
          all3[i] = byte as u8;
          subtag2.len = (subtag2.len + 1) & 255;
        }
        languageTag.extlang.become(subtag2);
        scannerNextIf_Fn_2(scanner, (a: Bytes): boolean => {
          return a.length === 3 && a.every(x => isAsciiLetter(x));
        });
        scannerNextIf_Fn_2(scanner, (a: Bytes): boolean => {
          return a.length === 3 && a.every(x => isAsciiLetter(x));
        });
      }
    }
    const x: Bytes | null = scannerNextIf_Fn_3(scanner, (a: Bytes): boolean => {
      return a.length === 4 && a.every(x => isAsciiLetter(x));
    });
    if (x !== null && x.length >= 1) {
      const first = x[0];
      const rest: Bytes = cut(x, 1);
      const all3: Lasting<u8[]> = [upper(first)];
      const subtag2 = pinned(SUBTAG_EMPTY_4.copy());
      const all4 = subtag2.bytes;
      const count2 = 1 + rest.length;
      const count3 = Math.min(4, count2);
      for (let i = 0; i < count3; i++) {
        const byte = i < 1 ? all3[i] : lower(rest[i - 1]);
        all4[i] = byte as u8;
        subtag2.len = (subtag2.len + 1) & 255;
      }
      languageTag.script.become(subtag2);
    }
    const region: Bytes | null = scannerNextIf_Fn_4(scanner, ultagIsRegionSubtag);
    if (region !== null) {
      const subtag2 = pinned(SUBTAG_EMPTY_3.copy());
      const all3 = subtag2.bytes;
      const count2 = Math.min(3, region.length);
      for (let i = 0; i < count2; i++) {
        const byte = upper(region[i]);
        all3[i] = byte as u8;
        subtag2.len = (subtag2.len + 1) & 255;
      }
      languageTag.region.become(subtag2);
    }
    languageTag.parsedLength = scanner.next - 1;
    if (!languageTagParseVariants(languageTag, scanner, isVariantSubtag, seen)) return;
    for (;;) {
      const singleton: Bytes | null = scannerNextIf_Fn_5(scanner, isExtensionSingleton);
      if (singleton === null) break;
      let x2: u8;
      if (0 < singleton.length) {
        const value = singleton[0];
        x2 = value;
      } else {
        x2 = 0;
      }
      const key = lower(x2);
      const start = scanner.next;
      while (
        scannerNextIf_Fn_6(scanner, (a: Bytes): boolean => {
          return a.length >= 2 && a.length <= 8 && a.every(x3 => isAsciiAlphanumeric(x3));
        }) !== null
      ) {}
      let holds: boolean = scanner.next === start;
      if (!holds) {
        let result: usize | ThrownUsize;
        {
          const result2 = searchBy(languageTag.extensions.all(), (given: [u8, Pinned<Buf>]): int => {
            const probe = given[0];
            return probe < key ? -1 : bitOf(probe > key);
          });
          result = result2;
        }
        holds = !(result instanceof ThrownUsize);
      }
      if (holds) return;
      const to = scanner.next - 1;
      let x3: Bytes;
      if (start <= to && to <= tag.length) {
        const value: Bytes = cut(tag, start, to);
        x3 = value;
      } else {
        x3 = NOTHING;
      }
      vecMapTryInsert_U8VecU8(languageTag.extensions, key, pinned(toLowercase(x3)));
      languageTag.parsedLength = scanner.next - 1;
    }
  }
  if (scannerNextIf_Fn_7(scanner, (subtag: Bytes): boolean => eqIgnoreAsciiCase(subtag, PRIVATEUSE_KEY)) === null) return;
  const start = scanner.next as usize;
  const isPrefix = (subtag: Bytes): boolean => startsWith(subtag, PRIVUSE_VARIANT_PREFIX);
  while (
    scannerNextIf_Fn_7(
      scanner,
      (subtag: Bytes): boolean =>
        !isPrefix(subtag) && subtag.length >= 1 && subtag.length <= 8 && subtag.every(x => isAsciiAlphanumeric(x)),
    ) !== null
  ) {
    languageTag.parsedLength = scanner.next - 1;
  }
  if (scannerNextIf_Fn_7(scanner, isPrefix) !== null) {
    languageTagParseVariants(
      languageTag,
      scanner,
      (a: Bytes): boolean => {
        return a.length >= 1 && a.length <= 8 && a.every(x => isAsciiAlphanumeric(x));
      },
      seen,
    );
  } else if (scanner.next > start) {
    const to = scanner.next - 1;
    let x: Bytes;
    if (start <= to && to <= tag.length) {
      const value: Bytes = cut(tag, start, to);
      x = value;
    } else {
      x = NOTHING;
    }
    languageTag.privateuse.become(toLowercase(x));
  }
}

export function languageTagToLocaleId(languageTag: Pinned<LanguageTag>, sink: DynTextSink): void {
  let x: Bytes;
  if (languageTag.extlang.len <= 3) {
    const value: Bytes = cut(languageTag.extlang.bytes, 0, languageTag.extlang.len);
    x = value;
  } else {
    x = NOTHING;
  }
  let language: Bytes;
  if (x.length === 0) {
    let x2: Bytes;
    if (languageTag.language.len <= 8) {
      const value: Bytes = cut(languageTag.language.bytes, 0, languageTag.language.len);
      x2 = value;
    } else {
      x2 = NOTHING;
    }
    language = x2;
  } else {
    let x2: Bytes;
    if (languageTag.extlang.len <= 3) {
      const value: Bytes = cut(languageTag.extlang.bytes, 0, languageTag.extlang.len);
      x2 = value;
    } else {
      x2 = NOTHING;
    }
    language = x2;
  }
  const language2: Bytes = isSame(language, LANG_UND) ? ALL_LOCALES_TABLE : language;
  sink.addAll(language2);
  let x2: Bytes;
  if (languageTag.script.len <= 4) {
    const value: Bytes = cut(languageTag.script.bytes, 0, languageTag.script.len);
    x2 = value;
  } else {
    x2 = NOTHING;
  }
  let x3: Bytes;
  if (languageTag.region.len <= 3) {
    const value: Bytes = cut(languageTag.region.bytes, 0, languageTag.region.len);
    x3 = value;
  } else {
    x3 = NOTHING;
  }
  for (const subtag of [x2, x3] as const) {
    if (subtag.length !== 0) {
      sink.add(ch("_"));
      sink.addAll(subtag);
    }
  }
  let holds: boolean = languageTag.variants.length !== 0;
  if (holds) {
    let x4: Bytes;
    if (languageTag.region.len <= 3) {
      const value: Bytes = cut(languageTag.region.bytes, 0, languageTag.region.len);
      x4 = value;
    } else {
      x4 = NOTHING;
    }
    holds = x4.length === 0;
  }
  if (holds) sink.add(ch("_"));
  const all2: Lasting<Subtag8[]> = languageTag.variants.all();
  for (const item of all2) {
    let x4: Bytes;
    if (item.len <= 8) {
      const value: Bytes = cut(item.bytes, 0, item.len);
      x4 = value;
    } else {
      x4 = NOTHING;
    }
    sink.add(ch("_"));
    sink.addAll(x4);
  }
  let holds2: boolean = language2.length === 0;
  if (holds2) {
    let x4: Bytes;
    if (languageTag.script.len <= 4) {
      const value: Bytes = cut(languageTag.script.bytes, 0, languageTag.script.len);
      x4 = value;
    } else {
      x4 = NOTHING;
    }
    holds2 = x4.length === 0;
  }
  let holds3: boolean = holds2;
  if (holds3) {
    let x4: Bytes;
    if (languageTag.region.len <= 3) {
      const value: Bytes = cut(languageTag.region.bytes, 0, languageTag.region.len);
      x4 = value;
    } else {
      x4 = NOTHING;
    }
    holds3 = x4.length === 0;
  }
  const isEmpty = holds3 && languageTag.variants.length === 0;
  if (isEmpty && languageTag.extensions.length !== 0) sink.addAll(LANG_UND);
  languageTagAppendKeywords(languageTag, sink);
}

export function languageTagAppendKeywords(languageTag: Pinned<LanguageTag>, sink: DynTextSink): void {
  const keywords = pinned(new Vec<[Bytes, CowU8s]>());
  let posixVariant: boolean = false as boolean;
  const privateuse: [u8, Pinned<Buf>] | null = languageTag.privateuse.length !== 0 ? [PRIVATEUSE, languageTag.privateuse] : null;
  const all: Lasting<[u8, Pinned<Buf>][]> = languageTag.extensions.all();
  const all2: Lasting<[u8, Pinned<Buf>][]> = privateuse !== null ? [privateuse] : [];
  {
    for (const item of all) {
      const key = item[0];
      const value = item[1];
      if (key === LDMLEXT) {
        posixVariant = addLdmlExtensionAsKeywords(value.bytes(), languageTag.variants.length === 0, keywords);
      } else if (vecMapTryInsert_U8sCowU8s(keywords, listed([key]), { kind: CowU8sKind.Borrowed, value: value.bytes() }) !== null) {
        throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
      }
    }
    for (const item of all2) {
      const singleton = item[0];
      const value = item[1];
      if (singleton === LDMLEXT) {
        posixVariant = addLdmlExtensionAsKeywords(value.bytes(), languageTag.variants.length === 0, keywords);
      } else if (vecMapTryInsert_U8sCowU8s(keywords, listed([singleton]), { kind: CowU8sKind.Borrowed, value: value.bytes() }) !== null) {
        throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
      }
    }
  }
  if (posixVariant) sink.addAll(BYTES__POSIX);
  const all3: Lasting<[Bytes, CowU8s][]> = keywords.all();
  for (let i = 0; i < all3.length; i++) {
    const x = all3[i];
    const key = x[0];
    const value = x[1];
    sink.add(i === 0 ? ch("@") : ch(";"));
    sink.addAll(key);
    let x2: Bytes;
    if (value.kind === CowU8sKind.Borrowed) {
      const it = value.value;
      x2 = it;
    } else {
      const it = value.value;
      x2 = it.bytes();
    }
    sink.add(ch("="));
    sink.addAll(x2);
  }
}

/** Converts `ldmlext`, the well-formed lower-case value of `u`. Returns whether `va-posix` becomes the variant. */
export function addLdmlExtensionAsKeywords(ldmlext: Bytes, posixCanBeVariant: boolean, keywords: Pinned<Vec<[Bytes, CowU8s]>>): boolean {
  const x: [Bytes, Bytes | null] = splitAtKey(ldmlext);
  const attributes: Bytes = x[0];
  let rest: Bytes | null = x[1];
  if (attributes.length !== 0) {
    const joined = pinned(joinAttributes(attributes));
    joined.cut(0, Math.min(joined.length, 1));
    vecMapTryInsert_U8sCowU8s(keywords, LOCALE_ATTRIBUTE_KEY, { kind: CowU8sKind.Owned, value: joined });
  }
  let posixVariant: boolean = false as boolean;
  for (;;) {
    const x2: Bytes | null = rest;
    if (x2 === null) break;
    const bcpKey: Bytes = (2 <= x2.length ? [cut(x2, 0, 2), cut(x2, 2)] : [NOTHING, NOTHING])[0];
    const after: Bytes = (2 <= x2.length ? [cut(x2, 0, 2), cut(x2, 2)] : [NOTHING, NOTHING])[1];
    let bcpType: Bytes;
    const x3: [Bytes, Bytes | null] = splitAtKey(after);
    const lhs: Bytes = x3[0];
    const lhs2: Bytes | null = x3[1];
    bcpType = lhs;
    rest = lhs2;
    const x4: Bytes | null = ulocimpToLegacyKey(bcpKey);
    const key: Bytes = x4 !== null ? x4 : bcpKey;
    const legacy = (bcpType2: Bytes): Bytes => {
      const x5: Bytes | null = ulocimpToLegacyType(key, bcpType2);
      return x5 !== null ? x5 : bcpType2;
    };
    const value: Bytes = 1 <= bcpType.length ? legacy(cut(bcpType, 1)) : BYTES_YES;
    if (posixCanBeVariant && isSame(key, POSIX_KEY) && isSame(value, POSIX_VALUE)) {
      posixVariant = true as boolean;
    } else {
      vecMapTryInsertIfAbsent_U8sCowU8s(keywords, key, { kind: CowU8sKind.Borrowed, value });
    }
  }
  return posixVariant;
}

/** Returns the locale ID for the well-formed prefix of `langtag`, and the length of the prefix. */
export function ulocimpForLanguageTag(langtag: Bytes): [Pinned<Buf>, usize] {
  const tag = pinned(newLanguageTag(langtag));
  const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  const sink: DynTextSink = new SmallCharsAsTextSink(chars2);
  languageTagToLocaleId(tag, sink);
  let x2: Pinned<Buf>;
  if (chars2.len <= 64) {
    x2 = pinned(Buf.of(cut(chars2.inline, 0, chars2.len)));
  } else {
    const result = chars2.heap;
    if (result instanceof ThrownUErrorCode) throw result;
    x2 = result;
  }
  return [x2, tag.parsedLength];
}
