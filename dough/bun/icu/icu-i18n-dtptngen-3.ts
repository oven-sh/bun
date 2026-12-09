// Made by tools/from-rust/bun.sh.
import { ch, load16, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { NOTHING, cut, isSame, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, indexOfChar, listed } from "../rust/buf.ts";
import { Vec, madeTimes, pinned, vecCopied, vecOf } from "../rust/vec.ts";
import { oneOf } from "../rust/pointers.ts";
import type { One } from "../rust/pointers.ts";
import { RARE_NAMES } from "./constants-2.ts";
import {
  URES_ALIAS,
  URES_ARRAY,
  URES_ARRAY16,
  URES_STRING,
  URES_STRING_V2,
  URES_TABLE,
  URES_TABLE16,
  URES_TABLE32,
  U_ILLEGAL_ARGUMENT_ERROR,
  U_INVALID_FORMAT_ERROR,
  U_RESOURCE_TYPE_MISMATCH,
} from "./constants-3.ts";
import { DynTextSink } from "./abstract.ts";
import { DcfmtsymSymbol } from "./records-2.ts";
import { DtptngenEntry, DtptngenField, DtptngenFields, DtptngenMatchKind } from "./records-3.ts";
import { HashMapU8sUnit, HourFormats } from "./records-4.ts";
import type { Items } from "./records-4.ts";
import { LocidFields, LocidStorageKind, MapEntryU8sUnitKind } from "./records-5.ts";
import type { LocidStorage, MapEntryU8sUnit } from "./records-5.ts";
import { MapOccupiedEntryU8sUnit, MapVacantEntryU8sUnit } from "./records-6.ts";
import { Opened } from "./records-7.ts";
import { PatternMap, ResourceTable, ResourceValue } from "./records-8.ts";
import { SmallChars } from "./records-9.ts";
import { Tokens, UResOpenType, UResourceBundle } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import {
  BYTES_,
  BYTES_001,
  BYTES_2F,
  BYTES_2F_DATETIMEPATTERNS,
  BYTES_APPENDITEMS,
  BYTES_AVAILABLEFORMATS,
  BYTES_CALENDAR_2F,
  BYTES_DN,
  BYTES_FIELDS,
  BYTES_GREGORIAN,
  BYTES_HOURS,
} from "./literals.ts";
import { BYTES_UND } from "./literals-2.ts";
import { CANONICAL_ITEMS_AT_HAND } from "./tables.ts";
import { HOUR_FORMATS_DEFAULT, TIME_DATA } from "./tables-10.ts";
import { FnAsResourceSink, SmallCharsAsTextSink } from "./behind.ts";
import { smallCharsDeref } from "./icu-common-charstr.ts";
import { ulocimpGetRegionForSupplementalData } from "./icu-common-loclikely.ts";
import { cstringSplitOnce } from "./icu-common-cstring.ts";
import { uresGetUnicodeStringByIndex } from "./icu-common-uresimp.ts";
import { getRegion } from "./icu-i18n-region-2.ts";
import { tryConcat_U8 } from "./model-bun-icu-common.ts";
import { placesAdd, placesFind_Fn } from "./model-entry.ts";
import { onceBoxGetOrInitCachingErr_VecResourceTableFn } from "./icu-common-umutex-2.ts";
import { smallUStringDeref } from "./icu-common-unistr.ts";
import { ulocimpGetKeywordValueTo } from "./icu-common-uloc-2.ts";
import { localeAddLikelySubtags, localeGetBaseName, localeGetName } from "./icu-common-locid.ts";
import { newDecimalFormatSymbols } from "./icu-i18n-dcfmtsym.ts";
import { openWithType } from "./icu-common-uresbund-2.ts";
import { uResourceBundleGetByIndex, uResourceBundleGetByKeyWithFallback } from "./icu-common-uresbund-3.ts";
import { putAliasTarget, uresGetAllItemsWithFallback, uresGetCalendarType } from "./icu-common-uresbund-4.ts";
import { resGetDataString, resourceDataItemAt, resourceDataKeyAt } from "./icu-common-uresdata.ts";
import { resourceTableGet, resourceValueGetTable } from "./icu-common-uresdata-2.ts";
import { hashMapDefault_U8sUnitBuildHasherDefaultOneShotHasher } from "./model-hashbrown-map.ts";
import { patternMapAdd, patternMapFind, skeletonComplete, skeletonDefault, skeletonSet, tokensNext } from "./icu-i18n-dtptngen.ts";
import { fieldOfAppendItem, fieldOfDisplayName, hourFormatsFromTable, loadTimeData, setIfEmpty } from "./icu-i18n-dtptngen-2.ts";
import { dtptngenFieldsSetDateTimeFromCalendar } from "./icu-i18n-dtptngen-4.ts";
import { oneShotHasherWrite } from "./model-bun-wyhash.ts";

export function hourFormatsForLocale(locale: LocidStorage): HourFormats {
  const timeData = onceBoxGetOrInitCachingErr_VecResourceTableFn(TIME_DATA, (): Pinned<Vec<Pinned<ResourceTable>>> => {
    return pinned(loadTimeData());
  });
  const region = pinned(ulocimpGetRegionForSupplementalData(localeGetName(locale), false));
  let x: Pinned<LocidFields>;
  if (locale.kind === LocidStorageKind.Constant) {
    const fields = locale.value;
    x = fields;
  } else {
    const fields = locale.value;
    x = fields;
  }
  let x2: Bytes;
  if (x.language.len <= 11) {
    const value: Bytes = cut(x.language.bytes, 0, x.language.len);
    x2 = value;
  } else {
    x2 = NOTHING;
  }
  let x3: Bytes;
  if (region.len <= 3) {
    const value: Bytes = cut(region.bytes, 0, region.len);
    x3 = value;
  } else {
    x3 = NOTHING;
  }
  let language: Bytes = x2;
  let country: Bytes = x3;
  let maxLocale: LocidStorage;
  if (language.length === 0 || country.length === 0) {
    maxLocale = locale as LocidStorage;
    let result: true | ThrownUErrorCode;
    try {
      const lent = new Ref<LocidStorage>(maxLocale);
      try {
        localeAddLikelySubtags(lent);
      } finally {
        maxLocale = lent.value;
      }
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    if (!(result instanceof ThrownUErrorCode)) {
      const x5 = maxLocale as LocidStorage;
      let x4: Pinned<LocidFields>;
      if (x5.kind === LocidStorageKind.Constant) {
        const fields = x5.value;
        x4 = fields;
      } else {
        const fields = x5.value;
        x4 = fields;
      }
      let x6: Bytes;
      if (x4.language.len <= 11) {
        const value: Bytes = cut(x4.language.bytes, 0, x4.language.len);
        x6 = value;
      } else {
        x6 = NOTHING;
      }
      const x8 = maxLocale as LocidStorage;
      let x7: Pinned<LocidFields>;
      if (x8.kind === LocidStorageKind.Constant) {
        const fields = x8.value;
        x7 = fields;
      } else {
        const fields = x8.value;
        x7 = fields;
      }
      let x9: Bytes;
      if (x7.region.len <= 3) {
        const value: Bytes = cut(x7.region.bytes, 0, x7.region.len);
        x9 = value;
      } else {
        x9 = NOTHING;
      }
      language = x6;
      country = x9;
    }
  }
  if (language.length === 0) language = BYTES_UND;
  if (country.length === 0) country = BYTES_001;
  const get = (key: Bytes): ResourceValue | null => {
    const all: Lasting<Pinned<ResourceTable>[]> = timeData.all();
    let found: ResourceValue | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const x4: ResourceValue | null = resourceTableGet(all[i], key);
      if (x4 !== null) {
        found = x4;
        break;
      }
    }
    const result: ResourceValue | null = found;
    return result;
  };
  const find = (country2: Bytes): ResourceValue | null => {
    const x4 = pinned(tryConcat_U8([language, BYTES_, country2]));
    const x5: ResourceValue | null = get(x4.bytes());
    return x5 !== null ? x5 : get(country2);
  };
  const found2: ResourceValue | null = find(country);
  let found: ResourceValue | null;
  if (found2 === null) {
    const x4: Pinned<SmallChars> | null = getRegion(country);
    found = x4 !== null ? find(smallCharsDeref(x4)) : null;
  } else {
    found = found2;
  }
  let x4: HourFormats;
  if (found !== null) {
    x4 = hourFormatsFromTable(found);
  } else {
    if (HOUR_FORMATS_DEFAULT instanceof ThrownUErrorCode) throw HOUR_FORMATS_DEFAULT;
    x4 = HOUR_FORMATS_DEFAULT;
  }
  let formats: HourFormats = x4 as HourFormats;
  const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  const sink: DynTextSink = new SmallCharsAsTextSink(chars2);
  ulocimpGetKeywordValueTo(localeGetName(locale), BYTES_HOURS, sink);
  let x6: Pinned<Buf>;
  if (chars2.len <= 64) {
    x6 = pinned(Buf.of(cut(chars2.inline, 0, chars2.len)));
  } else {
    const result = chars2.heap;
    if (result instanceof ThrownUErrorCode) throw result;
    x6 = result;
  }
  if (isText(x6.bytes(), "h24")) {
    formats = formats.withPreferred(ch("k"));
  } else if (isText(x6.bytes(), "h23")) {
    formats = formats.withPreferred(ch("H"));
  } else if (isText(x6.bytes(), "h12")) {
    formats = formats.withPreferred(ch("h"));
  } else if (isText(x6.bytes(), "h11")) {
    formats = formats.withPreferred(ch("K"));
  } else {
    const hours = x6.bytes();
    if (hours.length > 8) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  }
  return formats;
}

export function dateTimePatternGeneratorNewEmpty(): Pinned<DtptngenFields> {
  "use noinline";
  const pair: [Pinned<Vec<u16>>, Pinned<Vec<u16>>, Pinned<Vec<u16>>, Pinned<Vec<u16>>] = [
    pinned(new Vec<u16>()),
    pinned(new Vec<u16>()),
    pinned(new Vec<u16>()),
    pinned(new Vec<u16>()),
  ];
  return pinned(
    new DtptngenFields(
      new PatternMap(
        madeTimes<Pinned<Vec<Pinned<DtptngenEntry>>>>(58, (): Pinned<Vec<Pinned<DtptngenEntry>>> =>
          pinned(new Vec<Pinned<DtptngenEntry>>()),
        ).slice(),
        true,
      ),
      [
        pinned(new Vec<u16>()),
        pinned(new Vec<u16>()),
        pinned(new Vec<u16>()),
        pinned(new Vec<u16>()),
        pinned(new Vec<u16>()),
        pinned(new Vec<u16>()),
        pinned(new Vec<u16>()),
        pinned(new Vec<u16>()),
        pinned(new Vec<u16>()),
        pinned(new Vec<u16>()),
        pinned(new Vec<u16>()),
        pinned(new Vec<u16>()),
        pinned(new Vec<u16>()),
        pinned(new Vec<u16>()),
        pinned(new Vec<u16>()),
        pinned(new Vec<u16>()),
      ],
      [
        [pinned(new Vec<u16>()), pinned(new Vec<u16>()), pinned(new Vec<u16>())],
        [pinned(new Vec<u16>()), pinned(new Vec<u16>()), pinned(new Vec<u16>())],
        [pinned(new Vec<u16>()), pinned(new Vec<u16>()), pinned(new Vec<u16>())],
        [pinned(new Vec<u16>()), pinned(new Vec<u16>()), pinned(new Vec<u16>())],
        [pinned(new Vec<u16>()), pinned(new Vec<u16>()), pinned(new Vec<u16>())],
        [pinned(new Vec<u16>()), pinned(new Vec<u16>()), pinned(new Vec<u16>())],
        [pinned(new Vec<u16>()), pinned(new Vec<u16>()), pinned(new Vec<u16>())],
        [pinned(new Vec<u16>()), pinned(new Vec<u16>()), pinned(new Vec<u16>())],
        [pinned(new Vec<u16>()), pinned(new Vec<u16>()), pinned(new Vec<u16>())],
        [pinned(new Vec<u16>()), pinned(new Vec<u16>()), pinned(new Vec<u16>())],
        [pinned(new Vec<u16>()), pinned(new Vec<u16>()), pinned(new Vec<u16>())],
        [pinned(new Vec<u16>()), pinned(new Vec<u16>()), pinned(new Vec<u16>())],
        [pinned(new Vec<u16>()), pinned(new Vec<u16>()), pinned(new Vec<u16>())],
        [pinned(new Vec<u16>()), pinned(new Vec<u16>()), pinned(new Vec<u16>())],
        [pinned(new Vec<u16>()), pinned(new Vec<u16>()), pinned(new Vec<u16>())],
        [pinned(new Vec<u16>()), pinned(new Vec<u16>()), pinned(new Vec<u16>())],
      ],
      [pair[0], pair[1], pair[2], pair[3]],
      new Vec<u16>(),
      HOUR_FORMATS_DEFAULT,
      0,
    ),
  );
}

export function newDateTimePatternGenerator(locale: LocidStorage, addsStylePatterns: boolean): Pinned<DtptngenFields> {
  let x: Pinned<LocidFields>;
  if (locale.kind === LocidStorageKind.Constant) {
    const fields = locale.value;
    x = fields;
  } else {
    const fields = locale.value;
    x = fields;
  }
  if (x.isBogus) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const fields = dateTimePatternGeneratorNewEmpty();
  for (let field = 0; field < 16; field++) {
    const item = CANONICAL_ITEMS_AT_HAND[field];
    if (((fields.skippedFields >> field) & 1) === 0) {
      const skeleton = pinned(skeletonDefault());
      let iterator: Pinned<Tokens> = pinned(new Tokens([item]));
      for (;;) {
        const next: [u16, Lasting<u16[]>] | null = tokensNext(iterator);
        if (next === null) break;
        const first = next[0];
        const token: Lasting<u16[]> = next[1];
        skeletonSet(skeleton, first, token.length);
      }
      skeletonComplete(skeleton);
      patternMapAdd(fields.patterns, skeleton, pinned(vecOf<u16>([item])), false);
    }
  }
  const x3: Bytes = localeGetBaseName(locale);
  const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
  const baseBundle = pinned(openWithType(null, x3, UResOpenType.LocaleDefaultRoot, lent));
  let result: Pinned<Buf> | ThrownUErrorCode;
  try {
    result = pinned(uresGetCalendarType(localeGetName(locale)));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  let x2: Pinned<Buf>;
  if (result instanceof ThrownUErrorCode && result.error === 2) {
    x2 = pinned(Buf.ofText("gregorian"));
  } else {
    const result2 = result as Pinned<Buf> | ThrownUErrorCode;
    if (result2 instanceof ThrownUErrorCode) throw result2;
    x2 = result2;
  }
  if (addsStylePatterns) dtptngenFieldsAddStylePatterns(fields, baseBundle, locale, x2.bytes());
  const x5: Bytes = localeGetName(locale);
  const lent2: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
  dtptngenFieldsAddCldrData(fields, pinned(openWithType(null, x5, UResOpenType.LocaleDefaultRoot, lent2)), x2.bytes());
  dtptngenFieldsSetDateTimeFromCalendar(fields, baseBundle, locale);
  const symbols = pinned(newDecimalFormatSymbols(locale));
  let x4: Lasting<u16[]>;
  if (DcfmtsymSymbol.DecimalSeparator < 13) {
    const value: Lasting<u16[]> = smallUStringDeref(symbols.symbols[DcfmtsymSymbol.DecimalSeparator]);
    x4 = value;
  } else {
    x4 = [];
  }
  fields.decimal.become(vecCopied<u16>(x4));
  fields.hourFormats = hourFormatsForLocale(locale);
  return fields;
}

export function dtptngenFieldsAddStylePatterns(
  dtptngenFields: Pinned<DtptngenFields>,
  bundle: Pinned<UResourceBundle>,
  locale: LocidStorage,
  calendarType: Bytes,
): void {
  const all: Bytes = localeGetBaseName(locale);
  const calendarType2: Bytes = isText(all, "ja_JP_TRADITIONAL") ? BYTES_GREGORIAN : calendarType;
  const path = pinned(tryConcat_U8([BYTES_CALENDAR_2F, calendarType2, BYTES_2F_DATETIMEPATTERNS]));
  let result: Pinned<UResourceBundle>;
  try {
    result = pinned(uResourceBundleGetByKeyWithFallback(bundle, path.bytes()));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  }
  const public_ = result.resource.res >>> 28;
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
  if (x !== URES_ARRAY) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  for (let i = 0; i < 8; i++) {
    const item = pinned(uResourceBundleGetByIndex(result, i));
    const public2 = item.resource.res >>> 28;
    let x3: i32;
    switch (public2) {
      case URES_TABLE32:
      case URES_TABLE16: {
        x3 = URES_TABLE;
        break;
      }
      case URES_STRING_V2: {
        x3 = URES_STRING;
        break;
      }
      case URES_ARRAY16: {
        x3 = URES_ARRAY;
        break;
      }
      default: {
        x3 = public2;
      }
    }
    if (!(x3 === URES_STRING || x3 === URES_ARRAY)) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
    const pattern = pinned(uresGetUnicodeStringByIndex(item, 0));
    const skeleton = pinned(skeletonDefault());
    let iterator: Pinned<Tokens> = pinned(new Tokens(pattern.all()));
    for (;;) {
      const next: [u16, Lasting<u16[]>] | null = tokensNext(iterator);
      if (next === null) break;
      const first = next[0];
      const token: Lasting<u16[]> = next[1];
      skeletonSet(skeleton, first, token.length);
    }
    skeletonComplete(skeleton);
    const skeleton2 = pinned(skeleton.copy());
    const hasSame = (matchKind: DtptngenMatchKind): boolean => patternMapFind(dtptngenFields.patterns, skeleton2, matchKind) !== null;
    if (!hasSame(DtptngenMatchKind.BaseLengths) && !(dtptngenFields.patterns.hasLongFields && hasSame(DtptngenMatchKind.Lengths)))
      patternMapAdd(dtptngenFields.patterns, skeleton2, pattern, false);
  }
}

/** Ignores errors in the three tables. */
export function dtptngenFieldsAddCldrData(
  dtptngenFields: Pinned<DtptngenFields>,
  bundle: Pinned<UResourceBundle>,
  calendarType: Bytes,
): void {
  const path = (table: Bytes): Pinned<Buf> => pinned(tryConcat_U8([BYTES_CALENDAR_2F, calendarType, BYTES_2F, table]));
  const putFormat = (key: Bytes, value: ResourceValue): void => {
    const x: DtptngenField | null = fieldOfAppendItem(key);
    const x2: Pinned<Vec<u16>> | null =
      x !== null && ((dtptngenFields.skippedFields >> x) & 1) === 0 ? (x < 16 ? dtptngenFields.appendItemFormats[x] : null) : null;
    if (x2 !== null) setIfEmpty(x2, value);
  };
  let result: true | ThrownUErrorCode;
  try {
    const all = path(BYTES_APPENDITEMS);
    const putChildren = (table: ResourceValue): void => {
      const self = resourceValueGetTable(table);
      const origin = self.origin;
      const keys = self.keys;
      const items = self.items;
      const length = items.second;
      for (let i = 0; i < length; i++) {
        const key: Bytes = resourceDataKeyAt(origin.entry.data, keys, i);
        const value = new ResourceValue(origin.entry, origin.validLocaleEntry, resourceDataItemAt(origin.entry.data, items, i));
        const value2: usize | null = indexOfChar(key, 0);
        const to = value2 !== null ? value2 : 0;
        let x: Bytes;
        if (to <= key.length) {
          const value3: Bytes = cut(key, 0, to);
          x = value3;
        } else {
          x = NOTHING;
        }
        const x2: Bytes = x;
        if (value.res >>> 28 === URES_ALIAS) {
          putAliasTarget(value, (target: ResourceValue): void => {
            putFormat(x2, target);
          });
        } else {
          putFormat(x2, value);
        }
      }
    };
    uresGetAllItemsWithFallback(bundle, all.bytes(), new FnAsResourceSink(putChildren));
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  const putName = (key: Bytes, value: ResourceValue): void => {
    dtptngenFieldsPutFieldDisplayName(dtptngenFields, key, value);
  };
  let result2: true | ThrownUErrorCode;
  try {
    const putChildren = (table: ResourceValue): void => {
      const self = resourceValueGetTable(table);
      const origin = self.origin;
      const keys = self.keys;
      const items = self.items;
      const x2 = items as Items;
      const length = x2.second;
      for (let i = 0; i < length; i++) {
        const key: Bytes = resourceDataKeyAt(origin.entry.data, keys, i);
        const value = new ResourceValue(origin.entry, origin.validLocaleEntry, resourceDataItemAt(origin.entry.data, items, i));
        const value2: usize | null = indexOfChar(key, 0);
        const to = value2 !== null ? value2 : 0;
        let x: Bytes;
        if (to <= key.length) {
          const value3: Bytes = cut(key, 0, to);
          x = value3;
        } else {
          x = NOTHING;
        }
        const x3: Bytes = x;
        if (value.res >>> 28 === URES_ALIAS) {
          putAliasTarget(value, (target: ResourceValue): void => {
            putName(x3, target);
          });
        } else {
          putName(x3, value);
        }
      }
    };
    uresGetAllItemsWithFallback(bundle, BYTES_FIELDS, new FnAsResourceSink(putChildren));
    result2 = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = e;
  }
  const keys = hashMapDefault_U8sUnitBuildHasherDefaultOneShotHasher();
  const formatKey = pinned(new Vec<u16>());
  const keys2: Gc<Ref<HashMapU8sUnit>> = new Ref<HashMapU8sUnit>(keys);
  const putAvailable = (key: Bytes, value: ResourceValue): void => {
    let state: u32 = 0;
    state = Math.imul((state ^ key.length) >>> 0, 0x1000193) >>> 0;
    const lent = new Ref<u32>(state);
    oneShotHasherWrite(lent, key);
    state = lent.value;
    const hash: u64 = u64(state);
    const at: usize | null = placesFind_Fn(keys2.value.places, hash, (i: usize): boolean => isSame(keys2.value.keys.room[i], key));
    const x2: MapEntryU8sUnit =
      at !== null
        ? { kind: MapEntryU8sUnitKind.Occupied, value: new MapOccupiedEntryU8sUnit(keys2, at) }
        : { kind: MapEntryU8sUnitKind.Vacant, value: new MapVacantEntryU8sUnit(keys2, hash, key) };
    let x: true | null;
    if (x2.kind === MapEntryU8sUnitKind.Occupied) {
      const it = x2.value;
      const to = it.map;
      const at6 = it.at;
      const old = to.value.values.room[at6];
      x = true;
    } else {
      const it = x2.value;
      const to = it.map;
      const hash2: u64 = it.hash;
      to.value.keys.push(it.key);
      to.value.values.push(true);
      placesAdd(to.value.places, hash2);
      x = null;
    }
    const x3: true | null = x;
    if (x3 !== null) return;
    formatKey.length = 0;
    for (const item of key) {
      formatKey.push(item);
    }
    const skeleton = pinned(skeletonDefault());
    let iterator: Pinned<Tokens> = pinned(new Tokens(formatKey.all()));
    for (;;) {
      const next: [u16, Lasting<u16[]>] | null = tokensNext(iterator);
      if (next === null) break;
      const first = next[0];
      const token: Lasting<u16[]> = next[1];
      skeletonSet(skeleton, first, token.length);
    }
    skeletonComplete(skeleton);
    const skeleton2 = pinned(skeleton.copy());
    if ((skeleton2.fields & dtptngenFields.skippedFields) !== 0) return;
    let result3: Bytes | ThrownUErrorCode;
    try {
      const x4: Bytes | null = resGetDataString(value.entry.data, value.res);
      if (x4 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
      const to = Math.trunc(x4.length / 2);
      let x5: Bytes;
      if (to > 0) {
        const to2 = to - 1;
        const units: Bytes = x4.subarray(0, to2 * 2);
        x5 = units;
      } else {
        x5 = listed([]);
      }
      const x52: Bytes = x5;
      result3 = x52;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result3 = e;
    }
    const result32: Bytes | ThrownUErrorCode = result3;
    const x4: Pinned<DtptngenEntry> | null = patternMapFind(dtptngenFields.patterns, skeleton2, DtptngenMatchKind.Lengths);
    if (x4 !== null && x4.skeletonWasSpecified) {
      if (result32 instanceof ThrownUErrorCode) throw result32;
      return;
    }
    let result4: Bytes;
    try {
      if (result32 instanceof ThrownUErrorCode) throw result32;
      result4 = result32;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result4 = listed([]);
    }
    const result42: Bytes = result4;
    const to = Math.trunc(result42.length / 2);
    const all = pinned(new Vec<u16>());
    all.reserve(0 + to);
    for (let i = 0; i < to; i++) {
      all.push(load16(result42, i * 2));
    }
    patternMapAdd(dtptngenFields.patterns, skeleton2, all, true);
  };
  let result3: true | ThrownUErrorCode;
  try {
    const all = path(BYTES_AVAILABLEFORMATS);
    const putChildren = (table: ResourceValue): void => {
      const self = resourceValueGetTable(table);
      const origin = self.origin;
      const keys3 = self.keys;
      const items = self.items;
      const x2 = items as Items;
      const length = x2.second;
      for (let i = 0; i < length; i++) {
        const key: Bytes = resourceDataKeyAt(origin.entry.data, keys3, i);
        const value = new ResourceValue(origin.entry, origin.validLocaleEntry, resourceDataItemAt(origin.entry.data, items, i));
        const value2: usize | null = indexOfChar(key, 0);
        const to = value2 !== null ? value2 : 0;
        let x: Bytes;
        if (to <= key.length) {
          const value3: Bytes = cut(key, 0, to);
          x = value3;
        } else {
          x = NOTHING;
        }
        const x3: Bytes = x;
        if (value.res >>> 28 === URES_ALIAS) {
          putAliasTarget(value, (target: ResourceValue): void => {
            putAvailable(x3, target);
          });
        } else {
          putAvailable(x3, value);
        }
      }
    };
    uresGetAllItemsWithFallback(bundle, all.bytes(), new FnAsResourceSink(putChildren));
    result3 = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result3 = e;
  }
  const result32: true | ThrownUErrorCode = result3;
}

export function dtptngenFieldsPutFieldDisplayName(dtptngenFields: Pinned<DtptngenFields>, key: Bytes, value: ResourceValue): void {
  const x: [Bytes, Bytes | null] = cstringSplitOnce(key, ch("-"));
  const field: Bytes = x[0];
  const width: Bytes | null = x[1];
  const x2: DtptngenField | null = fieldOfDisplayName(field);
  const names: One<[Pinned<Vec<u16>>, Pinned<Vec<u16>>, Pinned<Vec<u16>>]> | null =
    x2 !== null && (((dtptngenFields.skippedFields & RARE_NAMES) >> x2) & 1) === 0
      ? x2 < 16
        ? oneOf<[Pinned<Vec<u16>>, Pinned<Vec<u16>>, Pinned<Vec<u16>>]>(dtptngenFields.fieldDisplayNames, x2)
        : null
      : null;
  if (names === null) return;
  const wide = names[0][0];
  const abbreviated = names[0][1];
  const narrow = names[0][2];
  const target = width !== null && isText(width, "short") ? abbreviated : width !== null && isText(width, "narrow") ? narrow : wide;
  if (dtptngenFields.skippedFields !== 0 && target.length !== 0) return;
  const x3: ResourceValue | null = resourceTableGet(resourceValueGetTable(value), BYTES_DN);
  if (x3 !== null) setIfEmpty(target, x3);
}
