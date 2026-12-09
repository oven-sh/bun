// Made by tools/from-rust/bun.sh.
import { load16, subarray, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { NOTHING, cut, isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, indexOfChar, listed } from "../rust/buf.ts";
import { Vec, isSameList, pinned, roomy } from "../rust/vec.ts";
import { SMPDTFMT_QUOTE, STRING_LIMIT } from "./constants-2.ts";
import {
  UDATPG_MATCH_NO_OPTIONS,
  ULOC_KEYWORD_AND_VALUES_CAPACITY,
  URES_ARRAY,
  URES_ARRAY16,
  URES_STRING,
  URES_STRING_V2,
  URES_TABLE,
  URES_TABLE16,
  URES_TABLE32,
  U_INVALID_FORMAT_ERROR,
} from "./constants-3.ts";
import { DynTextSink } from "./abstract.ts";
import { CalendarType } from "./records-2.ts";
import { DtptngenFields } from "./records-3.ts";
import { HashMapI32Unit } from "./records-4.ts";
import { LocidFields, LocidStorageKind, MapEntryI32UnitKind } from "./records-5.ts";
import type { LocidStorage, MapEntryI32Unit } from "./records-5.ts";
import { MapOccupiedEntryI32Unit, MapVacantEntryI32Unit } from "./records-6.ts";
import { PatternItems } from "./records-8.ts";
import { SmallChars, SmpdtfmtPatternItemKind, SplitU16Fn } from "./records-9.ts";
import type { SmpdtfmtPatternItem } from "./records-9.ts";
import { UResourceBundle } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_2F, BYTES_CALENDAR_2F, BYTES_HOURS } from "./literals.ts";
import { BYTES_RG } from "./literals-2.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { US_STACKBUF_SIZE } from "./tables-3.ts";
import { PATTERN_CHARS } from "./tables-5.ts";
import { BOGUS, CHECK_NUMBERING_SYSTEMS_KEY } from "./tables-6.ts";
import { SmallCharsAsTextSink } from "./behind.ts";
import { hashCode } from "./icu-common-uhash.ts";
import { cstringSplitOnce } from "./icu-common-cstring.ts";
import { uresGetStringByIndex, uresGetUnicodeStringByIndex } from "./icu-common-uresimp.ts";
import { dateNumberFormatForField } from "./icu-i18n-datefmt-numbers.ts";
import { tryConcat_U8 } from "./model-bun-icu-common.ts";
import { placesAdd, placesFind_Fn } from "./model-entry.ts";
import { ulocimpGetKeywordValueTo } from "./icu-common-uloc-2.ts";
import { localeFromParts, localeGetBaseName, localeGetName, localeInit } from "./icu-common-locid.ts";
import { uResourceBundleGetByIndex, uResourceBundleGetByKeyWithFallback } from "./icu-common-uresbund-3.ts";
import { calendarTypeName } from "./icu-i18n-calendar.ts";
import { hashMapDefault_I32UnitBuildHasherDefaultOneShotHasher } from "./model-hashbrown-map.ts";
import { dtptngenFieldsGetBestPattern } from "./icu-i18n-dtptngen.ts";
import { newDateTimePatternGenerator } from "./icu-i18n-dtptngen-3.ts";
import { splitNext_U16Fn } from "./model-core-slice.ts";

export function patternItemsNext(patternItems: Pinned<PatternItems>): SmpdtfmtPatternItem | null {
  for (;;) {
    if (patternItems.rest.length === 0) return null;
    if (patternItems.rest.length >= 2 && patternItems.rest[0] === SMPDTFMT_QUOTE && patternItems.rest[1] === SMPDTFMT_QUOTE) {
      const rest: Lasting<u16[]> = subarray(patternItems.rest, 2);
      patternItems.rest = rest;
      return { kind: SmpdtfmtPatternItemKind.Literal, value: [SMPDTFMT_QUOTE] };
    }
    if (patternItems.rest.length >= 1 && patternItems.rest[0] === SMPDTFMT_QUOTE) {
      const rest: Lasting<u16[]> = subarray(patternItems.rest, 1);
      patternItems.rest = rest;
      patternItems.inQuote = !patternItems.inQuote;
    } else {
      if (patternItems.rest.length >= 1) {
        const letter = patternItems.rest[0];
        let holds: boolean = !patternItems.inQuote;
        if (holds) {
          let x: boolean;
          switch (letter) {
            case 65:
            case 66:
            case 67:
            case 68:
            case 69:
            case 70:
            case 71:
            case 72:
            case 73:
            case 74:
            case 75:
            case 76:
            case 77:
            case 78:
            case 79:
            case 80:
            case 81:
            case 82:
            case 83:
            case 84:
            case 85:
            case 86:
            case 87:
            case 88:
            case 89:
            case 90:
            case 97:
            case 98:
            case 99:
            case 100:
            case 101:
            case 102:
            case 103:
            case 104:
            case 105:
            case 106:
            case 107:
            case 108:
            case 109:
            case 110:
            case 111:
            case 112:
            case 113:
            case 114:
            case 115:
            case 116:
            case 117:
            case 118:
            case 119:
            case 120:
            case 121:
            case 122: {
              x = true;
              break;
            }
            default: {
              x = false;
            }
          }
          const x2: boolean = x;
          holds = x2;
        }
        if (holds) {
          const all: Lasting<u16[]> = patternItems.rest;
          let count = 0;
          for (const item of all) {
            if (item !== letter) break;
            count++;
          }
          let x: Lasting<u16[]>;
          if (count <= patternItems.rest.length) {
            const value: Lasting<u16[]> = subarray(patternItems.rest, count);
            x = value;
          } else {
            x = [];
          }
          const x2: Lasting<u16[]> = x;
          patternItems.rest = x2;
          return { kind: SmpdtfmtPatternItemKind.Field, first: letter & 255, second: count };
        }
      }
      const isText2 = (given: u16): boolean => {
        let holds: boolean = given !== SMPDTFMT_QUOTE;
        if (holds) {
          let holds2: boolean = patternItems.inQuote;
          if (!holds2) {
            let x: boolean;
            switch (given) {
              case 65:
              case 66:
              case 67:
              case 68:
              case 69:
              case 70:
              case 71:
              case 72:
              case 73:
              case 74:
              case 75:
              case 76:
              case 77:
              case 78:
              case 79:
              case 80:
              case 81:
              case 82:
              case 83:
              case 84:
              case 85:
              case 86:
              case 87:
              case 88:
              case 89:
              case 90:
              case 97:
              case 98:
              case 99:
              case 100:
              case 101:
              case 102:
              case 103:
              case 104:
              case 105:
              case 106:
              case 107:
              case 108:
              case 109:
              case 110:
              case 111:
              case 112:
              case 113:
              case 114:
              case 115:
              case 116:
              case 117:
              case 118:
              case 119:
              case 120:
              case 121:
              case 122: {
                x = true;
                break;
              }
              default: {
                x = false;
              }
            }
            const x2: boolean = x;
            holds2 = !x2;
          }
          holds = holds2;
        }
        return holds;
      };
      const all: Lasting<u16[]> = patternItems.rest;
      let count = 0;
      for (const item of all) {
        if (!isText2(item)) break;
        count++;
      }
      const x: [Lasting<u16[]>, Lasting<u16[]>] =
        count <= patternItems.rest.length ? [subarray(patternItems.rest, 0, count), subarray(patternItems.rest, count)] : [[], []];
      const text: Lasting<u16[]> = x[0];
      const rest: Lasting<u16[]> = x[1];
      patternItems.rest = rest;
      return { kind: SmpdtfmtPatternItemKind.Literal, value: text };
    }
  }
}

/** Reads an item of `DateTimePatterns`: a pattern, or an array of a pattern and numbering systems. */
export function patternAt(patterns: Pinned<UResourceBundle>, index: usize): [Pinned<Vec<u16>>, Bytes | null] {
  const item = pinned(uResourceBundleGetByIndex(patterns, index));
  let result: Pinned<Vec<u16>> | ThrownUErrorCode;
  try {
    result = pinned(uresGetUnicodeStringByIndex(item, 0));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  const public_ = item.resource.res >>> 28;
  let x: i32;
  switch (public_) {
    case URES_TABLE32:
    case URES_TABLE16: {
      x = URES_TABLE;
      break;
    }
    case URES_STRING_V2: {
      x = URES_STRING;
      break;
    }
    case URES_ARRAY16: {
      x = URES_ARRAY;
      break;
    }
    default: {
      x = public_;
    }
  }
  if (x === URES_STRING) {
    if (result instanceof ThrownUErrorCode) throw result;
    return [result, null];
  }
  if (x === URES_ARRAY) {
    const x2: Bytes | null = uresGetStringByIndex(item, 1);
    const numbers: Bytes = x2 !== null ? x2 : listed([]);
    if (result instanceof ThrownUErrorCode) throw result;
    return [result, numbers];
  }
  throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
}

/** `numbers` is like "y=jpanyear;d=hanidays" or "hebr". ICU4C: smpdtfmt.cpp, SimpleDateFormat::processOverrideString */
export function checkNumberingSystems(locale: LocidStorage, numbers: Bytes): void {
  "use cold";
  const checked: Gc<Ref<HashMapI32Unit>> = new Ref<HashMapI32Unit>(hashMapDefault_I32UnitBuildHasherDefaultOneShotHasher());
  const to = Math.trunc(numbers.length / 2);
  const all = pinned(new Vec<u16>());
  all.reserve(0 + to);
  for (let i = 0; i < to; i++) {
    all.push(load16(numbers, i * 2));
  }
  let iterator: Pinned<SplitU16Fn> = pinned(new SplitU16Fn(all.all(), (given: u16): boolean => given === 59, false));
  for (;;) {
    const next: Lasting<u16[]> | null = splitNext_U16Fn(iterator);
    if (next === null) break;
    const lent: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, next.length]);
    const from = lent.value[0];
    const end = lent.value[1];
    let found: usize | null = null;
    for (let item = from; item < end; item++) {
      let x: Lasting<u16[]>;
      if (item <= next.length) {
        const value: Lasting<u16[]> = subarray(next, item);
        x = value;
      } else {
        x = [];
      }
      const all2: Lasting<u16[]> = [61];
      if (x.length >= 1 && isSameList<u16>(subarray(x, 0, 1), all2, (x, y) => x === y)) {
        found = item;
        break;
      }
    }
    const result: usize | null = found;
    const isField = (letter: u8): boolean => {
      const x: usize | null = indexOfChar(PATTERN_CHARS, letter);
      return x !== null;
    };
    let holds: boolean = result !== null;
    if (holds) {
      let x: u16;
      if (0 < next.length) {
        const value = next[0];
        x = value;
      } else {
        x = 0;
      }
      holds = !(x <= 255 && isField(x));
    }
    if (holds) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
    const from2 = result !== null ? result + 1 : 0;
    let x: Lasting<u16[]>;
    if (from2 <= next.length) {
      const value: Lasting<u16[]> = subarray(next, from2);
      x = value;
    } else {
      x = [];
    }
    const name: Lasting<u16[]> = x;
    const key = hashCode(name);
    let state: u32 = 0;
    state = Math.imul((state ^ key) >>> 0, 0x1000193) >>> 0;
    const hash: u64 = u64(state);
    const at: usize | null = placesFind_Fn(checked.value.places, hash, (i: usize): boolean => checked.value.keys.room[i] === key);
    const x3: MapEntryI32Unit =
      at !== null
        ? { kind: MapEntryI32UnitKind.Occupied, value: new MapOccupiedEntryI32Unit(checked, at) }
        : { kind: MapEntryI32UnitKind.Vacant, value: new MapVacantEntryI32Unit(checked, hash, key) };
    let x2: true | null;
    if (x3.kind === MapEntryI32UnitKind.Occupied) {
      const it = x3.value;
      const to2 = it.map;
      const at6 = it.at;
      x2 = true;
    } else {
      const it = x3.value;
      const to2 = it.map;
      const hash2: u64 = it.hash;
      to2.value.keys.push(it.key);
      to2.value.values.push(true);
      placesAdd(to2.value.places, hash2);
      x2 = null;
    }
    if (x2 === null) {
      const fits = CHECK_NUMBERING_SYSTEMS_KEY.length + name.length <= ULOC_KEYWORD_AND_VALUES_CAPACITY;
      const all2 = pinned(new Buf());
      for (const item of CHECK_NUMBERING_SYSTEMS_KEY) {
        all2.push(item);
      }
      for (const item of name) {
        const at6 = item >>> 5;
        const item2 = at6 < 4 && (UCURR_GET_NAME_TABLE[at6] & (1 << (item & 31))) !== 0 ? item & 255 : 0;
        if (item2 === 0) break;
        if (!fits) continue;
        all2.push(item2);
      }
      let x4: Pinned<LocidFields>;
      if (locale.kind === LocidStorageKind.Constant) {
        const fields = locale.value;
        x4 = fields;
      } else {
        const fields = locale.value;
        x4 = fields;
      }
      let x5: Bytes;
      if (x4.language.len <= 11) {
        const value: Bytes = cut(x4.language.bytes, 0, x4.language.len);
        x5 = value;
      } else {
        x5 = NOTHING;
      }
      const x7 = locale as LocidStorage;
      let x6: Pinned<LocidFields>;
      if (x7.kind === LocidStorageKind.Constant) {
        const fields = x7.value;
        x6 = fields;
      } else {
        const fields = x7.value;
        x6 = fields;
      }
      let x8: Bytes;
      if (x6.region.len <= 3) {
        const value: Bytes = cut(x6.region.bytes, 0, x6.region.len);
        x8 = value;
      } else {
        x8 = NOTHING;
      }
      const x10 = locale as LocidStorage;
      let x9: Pinned<LocidFields>;
      if (x10.kind === LocidStorageKind.Constant) {
        const fields = x10.value;
        x9 = fields;
      } else {
        const fields = x10.value;
        x9 = fields;
      }
      const x11: usize | null = x9.variantBegin;
      let x12: Bytes | null;
      if (x11 !== null) {
        const all3 = localeGetBaseName(locale);
        x12 = x11 <= all3.length ? cut(all3, x11) : null;
      } else {
        x12 = null;
      }
      dateNumberFormatForField(localeFromParts(x5, x8, x12 ?? NOTHING, all2.bytes()));
    }
  }
}

/** Opens `calendar/<type>/<key>`, falling back to the Gregorian calendar. */
export function calendarResource(bundle: Pinned<UResourceBundle>, calendarType: CalendarType, key: Bytes): UResourceBundle {
  const ofType = (calendarType2: CalendarType): Pinned<UResourceBundle> => {
    const path = pinned(tryConcat_U8([BYTES_CALENDAR_2F, calendarTypeName(calendarType2), BYTES_2F, key]));
    return pinned(uResourceBundleGetByKeyWithFallback(bundle, path.bytes()));
  };
  let result: Pinned<UResourceBundle> | ThrownUErrorCode;
  try {
    result = ofType(calendarType);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (result instanceof ThrownUErrorCode && result.error === 2 && calendarType !== CalendarType.Gregorian)
    return ofType(CalendarType.Gregorian).moved();
  const result2 = result as Pinned<UResourceBundle> | ThrownUErrorCode;
  if (result2 instanceof ThrownUErrorCode) throw result2;
  return result2.moved();
}

/** Reserves enough for `apply_pattern` not to allocate for a short pattern. */
export function copyPattern(pattern: Lasting<u16[]>): Vec<u16> {
  "use inline";
  const copy_ = pinned(roomy<u16>(Math.max(pattern.length, US_STACKBUF_SIZE)));
  copy_.add(pattern);
  return copy_.moved();
}

/** Returns `Some` if `bundle_locale` has another language or region, or `locale` has the keyword `rg` or `hours`. */
export function timePatternFromGenerator(locale: LocidStorage, bundleLocale: LocidStorage, timeStyle: usize): Pinned<Vec<u16>> | null {
  const hasKeyword = (name: Bytes): boolean => {
    let result: Pinned<Buf> | ThrownUErrorCode;
    try {
      const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
      const sink: DynTextSink = new SmallCharsAsTextSink(chars2);
      ulocimpGetKeywordValueTo(localeGetName(locale), name, sink);
      let x2: Pinned<Buf>;
      if (chars2.len <= 64) {
        x2 = pinned(Buf.of(cut(chars2.inline, 0, chars2.len)));
      } else {
        const result2 = chars2.heap;
        if (result2 instanceof ThrownUErrorCode) throw result2;
        x2 = result2;
      }
      const x22: Pinned<Buf> = x2;
      result = x22;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    const result2: Pinned<Buf> | ThrownUErrorCode = result;
    return !(result2 instanceof ThrownUErrorCode) && result2.length !== 0;
  };
  const localeId2: Bytes = localeGetBaseName(locale);
  let x: LocidStorage;
  if (localeId2.length > STRING_LIMIT) {
    x = { kind: LocidStorageKind.Constant, value: BOGUS };
  } else {
    const x2: LocidStorage | null = localeInit(cstringSplitOnce(localeId2, 0)[0]);
    x = x2 !== null ? x2 : { kind: LocidStorageKind.Constant, value: BOGUS };
  }
  let holds: boolean = hasKeyword(BYTES_RG) || hasKeyword(BYTES_HOURS);
  if (!holds) {
    const x3 = x as LocidStorage;
    let x2: Pinned<LocidFields>;
    if (x3.kind === LocidStorageKind.Constant) {
      const fields = x3.value;
      x2 = fields;
    } else {
      const fields = x3.value;
      x2 = fields;
    }
    const x22: Pinned<LocidFields> = x2;
    let x4: Bytes;
    if (x22.region.len <= 3) {
      const value: Bytes = cut(x22.region.bytes, 0, x22.region.len);
      x4 = value;
    } else {
      x4 = NOTHING;
    }
    let holds2: boolean = x4.length !== 0;
    if (holds2) {
      const x6 = x as LocidStorage;
      let x5: Pinned<LocidFields>;
      if (x6.kind === LocidStorageKind.Constant) {
        const fields = x6.value;
        x5 = fields;
      } else {
        const fields = x6.value;
        x5 = fields;
      }
      let x7: Bytes;
      if (x5.region.len <= 3) {
        const value: Bytes = cut(x5.region.bytes, 0, x5.region.len);
        x7 = value;
      } else {
        x7 = NOTHING;
      }
      let x8: Pinned<LocidFields>;
      if (bundleLocale.kind === LocidStorageKind.Constant) {
        const fields = bundleLocale.value;
        x8 = fields;
      } else {
        const fields = bundleLocale.value;
        x8 = fields;
      }
      let x9: Bytes;
      if (x8.region.len <= 3) {
        const value: Bytes = cut(x8.region.bytes, 0, x8.region.len);
        x9 = value;
      } else {
        x9 = NOTHING;
      }
      holds2 = !isSame(x7, x9);
    }
    holds = holds2;
  }
  let holds2: boolean = holds;
  if (!holds2) {
    const x3 = x as LocidStorage;
    let x2: Pinned<LocidFields>;
    if (x3.kind === LocidStorageKind.Constant) {
      const fields = x3.value;
      x2 = fields;
    } else {
      const fields = x3.value;
      x2 = fields;
    }
    const x22: Pinned<LocidFields> = x2;
    let x4: Bytes;
    if (x22.language.len <= 11) {
      const value: Bytes = cut(x22.language.bytes, 0, x22.language.len);
      x4 = value;
    } else {
      x4 = NOTHING;
    }
    const x6 = bundleLocale as LocidStorage;
    let x5: Pinned<LocidFields>;
    if (x6.kind === LocidStorageKind.Constant) {
      const fields = x6.value;
      x5 = fields;
    } else {
      const fields = x6.value;
      x5 = fields;
    }
    let x7: Bytes;
    if (x5.language.len <= 11) {
      const value: Bytes = cut(x5.language.bytes, 0, x5.language.len);
      x7 = value;
    } else {
      x7 = NOTHING;
    }
    holds2 = !isSame(x4, x7);
  }
  const isNeeded = holds2;
  if (!isNeeded) return null;
  const all: Lasting<u16[]> = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 9; i++) {
    all[i] = "jmmsszzzz".charCodeAt(i);
  }
  const all2: Lasting<usize[]> = [9, 6, 5, 3];
  let x2: usize;
  if (timeStyle < 4) {
    const value = all2[timeStyle];
    x2 = value;
  } else {
    x2 = 0;
  }
  const x22: usize = x2;
  let x3: Lasting<u16[]>;
  if (x22 <= 9) {
    const value: Lasting<u16[]> = subarray(all, 0, x22);
    x3 = value;
  } else {
    x3 = [];
  }
  const skeleton: Lasting<u16[]> = x3 as Lasting<u16[]>;
  let result: Pinned<Vec<u16>> | null;
  try {
    let result2: Pinned<DtptngenFields> | null;
    try {
      result2 = newDateTimePatternGenerator(locale, false);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = null;
    }
    if (result2 === null) return null;
    result = pinned(dtptngenFieldsGetBestPattern(result2, skeleton, UDATPG_MATCH_NO_OPTIONS));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  const result2: Pinned<Vec<u16>> | null = result;
  return result2 !== null && result2.length !== 0 ? result2 : null;
}
