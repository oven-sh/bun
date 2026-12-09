// Made by tools/from-rust/bun.sh.
import { bitOf, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { NOTHING } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "../rust/buf.ts";
import { Vec, isSameList, pinned } from "../rust/vec.ts";
import { usizeOfInt } from "../rust/integers.ts";
import { Records } from "../rust/records.ts";
import { CacheData, CacheKey } from "./records.ts";
import { CharstrSpan, CollationTailoring, DateFormatSymbols, DayPeriodRules } from "./records-2.ts";
import type { Code11, Code3 } from "./records-2.ts";
import {
  HashMapCacheKeyUResourceDataEntry,
  HashMapI32DayPeriodRules,
  HashMapI32Unit,
  HashMapOptionU8s2Bool,
  HashMapPtrUResourceDataEntryAndU32AndU32ResourceValue,
  HashMapSubtag11Code11,
  HashMapSubtag3Code3,
  HashMapSubtag8Unit,
  HashMapU16sAndOptionU16sAndBoolVecU16,
  HashMapU16sMetaZonePeriods,
  HashMapU16sOptionBytesViewU162s7,
  HashMapU16sOptionU16s,
  HashMapU8sCharstrSpan,
  HashMapU8sLocale,
  HashMapU8sOptionDayPeriodRules,
  HashMapU8sU32,
  HashMapU8sU8s,
  HashMapU8sUnit,
  HashMapU8sUsize,
  HashMapVecU16Usize,
  HashMapVecU8ResourceArray,
  HashMapVecU8ResourceTable,
  HashMapVecU8ResultArcCacheDataUErrorCode,
  HashMapVecU8ResultArcCollationTailoringUErrorCode,
  HashMapVecU8ResultArcDateFormatSymbolsUErrorCode,
  HashMapVecU8ResultArcListPatternsUErrorCode,
  HashMapVecU8ResultArcLocaleDataUErrorCode,
  HashMapVecU8ResultArcNumberFormatUErrorCode,
  HashMapVecU8ResultArcPluralRulesUErrorCode,
  HashMapVecU8ResultArcSimpleNumbersUErrorCode,
  HashMapVecU8ResultArcTimeZoneGenericNamesUErrorCode,
  HashMapVecU8ResultArcTimeZoneNamesUErrorCode,
  HashMapVecU8ResultArcVecU16UErrorCode,
  HashMapVecU8VecRule,
} from "./records-4.ts";
import {
  ListPatterns,
  LocaleData,
  MapEntryCacheKeyUResourceDataEntryKind,
  MapEntryOptionU8s2BoolKind,
  MapEntryU16sMetaZonePeriodsKind,
  MapEntryU16sOptionBytesViewU162s7Kind,
  MapEntryU16sOptionU16sKind,
  MapEntryU8sLocaleKind,
  MapEntryU8sU8sKind,
  MapEntryVecU8ResultArcNumberFormatUErrorCodeKind,
  MapEntryVecU8VecRuleKind,
} from "./records-5.ts";
import type {
  LocidStorage,
  MapEntryCacheKeyUResourceDataEntry,
  MapEntryOptionU8s2Bool,
  MapEntryU16sMetaZonePeriods,
  MapEntryU16sOptionBytesViewU162s7,
  MapEntryU16sOptionU16s,
  MapEntryU8sLocale,
  MapEntryU8sU8s,
  MapEntryVecU8ResultArcNumberFormatUErrorCode,
  MapEntryVecU8VecRule,
} from "./records-5.ts";
import {
  MapOccupiedEntryCacheKeyUResourceDataEntry,
  MapOccupiedEntryOptionU8s2Bool,
  MapOccupiedEntryU16sMetaZonePeriods,
  MapOccupiedEntryU16sOptionBytesViewU162s7,
  MapOccupiedEntryU16sOptionU16s,
  MapVacantEntryCacheKeyUResourceDataEntry,
  MapVacantEntryOptionU8s2Bool,
  MapVacantEntryU16sMetaZonePeriods,
  MapVacantEntryU16sOptionBytesViewU162s7,
  MapVacantEntryU16sOptionU16s,
} from "./records-6.ts";
import { MetaZonePeriod } from "./records-7.ts";
import type { NumberFormat } from "./records-7.ts";
import { Places, PluralRules, ResourceArray, ResourceTable, ResourceValue } from "./records-8.ts";
import { Rule, SimpleNumbers } from "./records-9.ts";
import { Subtag11, Subtag3, Subtag8, TimeZoneGenericNames, TimeZoneNames, UResourceDataEntry } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { equalsCacheKey } from "./members.ts";
import { placesAdd, placesFind_Fn } from "./model-entry.ts";
import {
  hashMapEntry_U8sLocaleBuildHasherDefaultOneShotHasher,
  hashMapEntry_U8sU8sBuildHasherDefaultOneShotHasher,
  hashMapEntry_VecU8ResultArcNumberFormatUErrorCodeBuildHas2498sj,
  hashMapEntry_VecU8VecRuleBuildHasherDefaultOneShotHasher,
} from "./model-hashbrown-map-2.ts";
import { oneShotHasherWrite } from "./model-bun-wyhash.ts";

export function hashMapDefault_CacheKeyUResourceDataEntryBuildHasherDefault30vkqa(): HashMapCacheKeyUResourceDataEntry {
  "use inline";
  return new HashMapCacheKeyUResourceDataEntry(new Places([], [], 0), new Vec<CacheKey>(), new Vec<Pinned<UResourceDataEntry>>());
}

export function hashMapDefault_I32DayPeriodRulesBuildHasherDefaultOneShotHasher(): HashMapI32DayPeriodRules {
  "use inline";
  return new HashMapI32DayPeriodRules(
    pinned(new Places([], [], 0)),
    pinned(new Vec<i32>()),
    pinned(new Vec<Pinned<DayPeriodRules>>()),
  );
}

export function hashMapDefault_I32UnitBuildHasherDefaultOneShotHasher(): HashMapI32Unit {
  "use inline";
  return new HashMapI32Unit(pinned(new Places([], [], 0)), pinned(new Vec<i32>()), pinned(new Vec<true>()));
}

export function hashMapDefault_OptionU8s2BoolBuildHasherDefaultOneShotHasher(): HashMapOptionU8s2Bool {
  "use inline";
  return new HashMapOptionU8s2Bool(new Places([], [], 0), new Vec<[u8 | null, u8 | null]>(), new Vec<boolean>());
}

export function hashMapDefault_PtrUResourceDataEntryAndU32AndU32ResourceVal3mbpps(): HashMapPtrUResourceDataEntryAndU32AndU32ResourceValue {
  "use inline";
  return new HashMapPtrUResourceDataEntryAndU32AndU32ResourceValue(
    pinned(new Places([], [], 0)),
    pinned(new Vec<[Pinned<UResourceDataEntry> | null, u32, u32]>()),
    pinned(new Vec<ResourceValue>()),
  );
}

export function hashMapDefault_Subtag11Code11BuildHasherDefaultOneShotHasher(): HashMapSubtag11Code11 {
  "use inline";
  return new HashMapSubtag11Code11(pinned(new Places([], [], 0)), pinned(new Records<Subtag11>()), pinned(new Vec<Code11>()));
}

export function hashMapDefault_Subtag3Code3BuildHasherDefaultOneShotHasher(): HashMapSubtag3Code3 {
  "use inline";
  return new HashMapSubtag3Code3(pinned(new Places([], [], 0)), pinned(new Records<Subtag3>()), pinned(new Vec<Code3>()));
}

export function hashMapDefault_Subtag8UnitBuildHasherDefaultOneShotHasher(): HashMapSubtag8Unit {
  "use inline";
  return new HashMapSubtag8Unit(pinned(new Places([], [], 0)), pinned(new Records<Subtag8>()), pinned(new Vec<true>()));
}

export function hashMapDefault_U16sAndOptionU16sAndBoolVecU16BuildHasherDef4sh3tc(): HashMapU16sAndOptionU16sAndBoolVecU16 {
  "use inline";
  return new HashMapU16sAndOptionU16sAndBoolVecU16(
    pinned(new Places([], [], 0)),
    pinned(new Vec<[Lasting<u16[]>, [Lasting<u16[]>, boolean] | null]>()),
    pinned(new Vec<Pinned<Vec<u16>>>()),
  );
}

export function hashMapDefault_U16sMetaZonePeriodsBuildHasherDefaultOneShotHasher(): HashMapU16sMetaZonePeriods {
  "use inline";
  return new HashMapU16sMetaZonePeriods(new Places([], [], 0), new Vec<Lasting<u16[]>>(), new Vec<Lasting<MetaZonePeriod[]>>());
}

export function hashMapDefault_U16sOptionBytesViewU162s7BuildHasherDefaultOmm5fbl(): HashMapU16sOptionBytesViewU162s7 {
  "use inline";
  return new HashMapU16sOptionBytesViewU162s7(
    new Places([], [], 0),
    new Vec<Lasting<u16[]>>(),
    new Vec<Lasting<(Bytes | null)[]>>(),
  );
}

export function hashMapDefault_U16sOptionU16sBuildHasherDefaultOneShotHasher(): HashMapU16sOptionU16s {
  "use inline";
  return new HashMapU16sOptionU16s(new Places([], [], 0), new Vec<Lasting<u16[]>>(), new Vec<Lasting<u16[]> | null>());
}

export function hashMapDefault_U8sCharstrSpanBuildHasherDefaultOneShotHasher(): HashMapU8sCharstrSpan {
  "use inline";
  return new HashMapU8sCharstrSpan(pinned(new Places([], [], 0)), pinned(new Vec<Bytes>()), pinned(new Vec<CharstrSpan>()));
}

export function hashMapDefault_U8sLocaleBuildHasherDefaultOneShotHasher(): HashMapU8sLocale {
  "use inline";
  return new HashMapU8sLocale(new Places([], [], 0), new Vec<Bytes>(), new Vec<LocidStorage>());
}

export function hashMapDefault_U8sOptionDayPeriodRulesBuildHasherDefaultOne31mpmp(): HashMapU8sOptionDayPeriodRules {
  "use inline";
  return new HashMapU8sOptionDayPeriodRules(
    pinned(new Places([], [], 0)),
    pinned(new Vec<Bytes>()),
    pinned(new Vec<Pinned<DayPeriodRules> | null>()),
  );
}

export function hashMapDefault_U8sU32BuildHasherDefaultOneShotHasher(): HashMapU8sU32 {
  "use inline";
  return new HashMapU8sU32(pinned(new Places([], [], 0)), pinned(new Vec<Bytes>()), pinned(new Vec<u32>()));
}

export function hashMapDefault_U8sU8sBuildHasherDefaultOneShotHasher(): HashMapU8sU8s {
  "use inline";
  return new HashMapU8sU8s(new Places([], [], 0), new Vec<Bytes>(), new Vec<Bytes>());
}

export function hashMapDefault_U8sUnitBuildHasherDefaultOneShotHasher(): HashMapU8sUnit {
  "use inline";
  return new HashMapU8sUnit(pinned(new Places([], [], 0)), pinned(new Vec<Bytes>()), pinned(new Vec<true>()));
}

export function hashMapDefault_U8sUsizeBuildHasherDefaultOneShotHasher(): HashMapU8sUsize {
  "use inline";
  return new HashMapU8sUsize(pinned(new Places([], [], 0)), pinned(new Vec<Bytes>()), pinned(new Vec<usize>()));
}

export function hashMapDefault_VecU16UsizeBuildHasherDefaultOneShotHasher(): HashMapVecU16Usize {
  "use inline";
  return new HashMapVecU16Usize(pinned(new Places([], [], 0)), pinned(new Vec<Pinned<Vec<u16>>>()), pinned(new Vec<usize>()));
}

export function hashMapDefault_VecU8ResourceArrayBuildHasherDefaultOneShotHasher(): HashMapVecU8ResourceArray {
  "use inline";
  return new HashMapVecU8ResourceArray(
    pinned(new Places([], [], 0)),
    pinned(new Vec<Pinned<Buf>>()),
    pinned(new Vec<ResourceArray>()),
  );
}

export function hashMapDefault_VecU8ResourceTableBuildHasherDefaultOneShotHasher(): HashMapVecU8ResourceTable {
  "use inline";
  return new HashMapVecU8ResourceTable(
    pinned(new Places([], [], 0)),
    pinned(new Vec<Pinned<Buf>>()),
    pinned(new Vec<Pinned<ResourceTable>>()),
  );
}

export function hashMapDefault_VecU8ResultArcCacheDataUErrorCodeBuildHasher3abkiw(): HashMapVecU8ResultArcCacheDataUErrorCode {
  "use inline";
  return new HashMapVecU8ResultArcCacheDataUErrorCode(
    pinned(new Places([], [], 0)),
    pinned(new Vec<Pinned<Buf>>()),
    pinned(new Vec<Pinned<CacheData> | ThrownUErrorCode>()),
  );
}

export function hashMapDefault_VecU8ResultArcCollationTailoringUErrorCodeBuao08cp(): HashMapVecU8ResultArcCollationTailoringUErrorCode {
  "use inline";
  return new HashMapVecU8ResultArcCollationTailoringUErrorCode(
    pinned(new Places([], [], 0)),
    pinned(new Vec<Pinned<Buf>>()),
    pinned(new Vec<Pinned<CollationTailoring> | ThrownUErrorCode>()),
  );
}

export function hashMapDefault_VecU8ResultArcDateFormatSymbolsUErrorCodeBuikcvmeh(): HashMapVecU8ResultArcDateFormatSymbolsUErrorCode {
  "use inline";
  return new HashMapVecU8ResultArcDateFormatSymbolsUErrorCode(
    pinned(new Places([], [], 0)),
    pinned(new Vec<Pinned<Buf>>()),
    pinned(new Vec<Pinned<DateFormatSymbols> | ThrownUErrorCode>()),
  );
}

export function hashMapDefault_VecU8ResultArcListPatternsUErrorCodeBuildHasj88zhq(): HashMapVecU8ResultArcListPatternsUErrorCode {
  "use inline";
  return new HashMapVecU8ResultArcListPatternsUErrorCode(
    pinned(new Places([], [], 0)),
    pinned(new Vec<Pinned<Buf>>()),
    pinned(new Vec<Pinned<ListPatterns> | ThrownUErrorCode>()),
  );
}

export function hashMapDefault_VecU8ResultArcLocaleDataUErrorCodeBuildHashe1xslcu(): HashMapVecU8ResultArcLocaleDataUErrorCode {
  "use inline";
  return new HashMapVecU8ResultArcLocaleDataUErrorCode(
    pinned(new Places([], [], 0)),
    pinned(new Vec<Pinned<Buf>>()),
    pinned(new Vec<Pinned<LocaleData> | ThrownUErrorCode>()),
  );
}

export function hashMapDefault_VecU8ResultArcNumberFormatUErrorCodeBuildHas2498sj(): HashMapVecU8ResultArcNumberFormatUErrorCode {
  "use inline";
  return new HashMapVecU8ResultArcNumberFormatUErrorCode(
    new Places([], [], 0),
    new Vec<Pinned<Buf>>(),
    new Vec<NumberFormat | ThrownUErrorCode>(),
  );
}

export function hashMapDefault_VecU8ResultArcPluralRulesUErrorCodeBuildHashaymqg4(): HashMapVecU8ResultArcPluralRulesUErrorCode {
  "use inline";
  return new HashMapVecU8ResultArcPluralRulesUErrorCode(
    pinned(new Places([], [], 0)),
    pinned(new Vec<Pinned<Buf>>()),
    pinned(new Vec<Pinned<PluralRules> | ThrownUErrorCode>()),
  );
}

export function hashMapDefault_VecU8ResultArcSimpleNumbersUErrorCodeBuildHa1tg8fo(): HashMapVecU8ResultArcSimpleNumbersUErrorCode {
  "use inline";
  return new HashMapVecU8ResultArcSimpleNumbersUErrorCode(
    pinned(new Places([], [], 0)),
    pinned(new Vec<Pinned<Buf>>()),
    pinned(new Vec<Pinned<SimpleNumbers> | ThrownUErrorCode>()),
  );
}

export function hashMapDefault_VecU8ResultArcTimeZoneGenericNamesUErrorCode2dmpk0(): HashMapVecU8ResultArcTimeZoneGenericNamesUErrorCode {
  "use inline";
  return new HashMapVecU8ResultArcTimeZoneGenericNamesUErrorCode(
    pinned(new Places([], [], 0)),
    pinned(new Vec<Pinned<Buf>>()),
    pinned(new Vec<Pinned<TimeZoneGenericNames> | ThrownUErrorCode>()),
  );
}

export function hashMapDefault_VecU8ResultArcTimeZoneNamesUErrorCodeBuildHa2dius5(): HashMapVecU8ResultArcTimeZoneNamesUErrorCode {
  "use inline";
  return new HashMapVecU8ResultArcTimeZoneNamesUErrorCode(
    pinned(new Places([], [], 0)),
    pinned(new Vec<Pinned<Buf>>()),
    pinned(new Vec<Pinned<TimeZoneNames> | ThrownUErrorCode>()),
  );
}

export function hashMapDefault_VecU8ResultArcVecU16UErrorCodeBuildHasherDef2aj508(): HashMapVecU8ResultArcVecU16UErrorCode {
  "use inline";
  return new HashMapVecU8ResultArcVecU16UErrorCode(
    pinned(new Places([], [], 0)),
    pinned(new Vec<Pinned<Buf>>()),
    pinned(new Vec<Pinned<Vec<u16>> | ThrownUErrorCode>()),
  );
}

export function hashMapDefault_VecU8VecRuleBuildHasherDefaultOneShotHasher(): HashMapVecU8VecRule {
  "use inline";
  return new HashMapVecU8VecRule(new Places([], [], 0), new Vec<Pinned<Buf>>(), new Vec<Pinned<Vec<Rule>>>());
}

export function hashMapAdd_CacheKeyUResourceDataEntryBuildHasherDefault30vkqa(
  hashMap: Pinned<HashMapCacheKeyUResourceDataEntry>,
  hash: u64,
  key: CacheKey,
  value: Pinned<UResourceDataEntry>,
): usize {
  "use inline";
  hashMap.keys.push(key);
  hashMap.values.push(value);
  return placesAdd(hashMap.places, hash);
}

export function hashMapAdd_OptionU8s2BoolBuildHasherDefaultOneShotHasher(
  hashMap: Pinned<HashMapOptionU8s2Bool>,
  hash: u64,
  key: [u8 | null, u8 | null],
  value: boolean,
): usize {
  "use inline";
  hashMap.keys.push(key);
  hashMap.values.push(value);
  return placesAdd(hashMap.places, hash);
}

export function hashMapAdd_U16sMetaZonePeriodsBuildHasherDefaultOneShotHasher(
  hashMap: Pinned<HashMapU16sMetaZonePeriods>,
  hash: u64,
  key: Lasting<u16[]>,
  value: Lasting<MetaZonePeriod[]>,
): usize {
  "use inline";
  hashMap.keys.push(key);
  hashMap.values.push(value);
  return placesAdd(hashMap.places, hash);
}

export function hashMapAdd_U16sOptionBytesViewU162s7BuildHasherDefaultOmm5fbl(
  hashMap: Pinned<HashMapU16sOptionBytesViewU162s7>,
  hash: u64,
  key: Lasting<u16[]>,
  value: Lasting<(Bytes | null)[]>,
): usize {
  "use inline";
  hashMap.keys.push(key);
  hashMap.values.push(value.slice());
  return placesAdd(hashMap.places, hash);
}

export function hashMapAdd_U16sOptionU16sBuildHasherDefaultOneShotHasher(
  hashMap: Pinned<HashMapU16sOptionU16s>,
  hash: u64,
  key: Lasting<u16[]>,
  value: Lasting<u16[]> | null,
): usize {
  "use inline";
  hashMap.keys.push(key);
  hashMap.values.push(value);
  return placesAdd(hashMap.places, hash);
}

export function hashMapAdd_U8sLocaleBuildHasherDefaultOneShotHasher(
  hashMap: Pinned<HashMapU8sLocale>,
  hash: u64,
  key: Bytes,
  value: LocidStorage,
): usize {
  "use inline";
  hashMap.keys.push(key);
  hashMap.values.push(value);
  return placesAdd(hashMap.places, hash);
}

export function hashMapAdd_U8sU8sBuildHasherDefaultOneShotHasher(
  hashMap: Pinned<HashMapU8sU8s>,
  hash: u64,
  key: Bytes,
  value: Bytes,
): usize {
  "use inline";
  hashMap.keys.push(key);
  hashMap.values.push(value);
  return placesAdd(hashMap.places, hash);
}

export function hashMapAdd_VecU8ResultArcNumberFormatUErrorCodeBuildHas2498sj(
  hashMap: Pinned<HashMapVecU8ResultArcNumberFormatUErrorCode>,
  hash: u64,
  key: Pinned<Buf>,
  value: NumberFormat | ThrownUErrorCode,
): usize {
  "use inline";
  hashMap.keys.push(key);
  hashMap.values.push(value);
  return placesAdd(hashMap.places, hash);
}

export function hashMapAdd_VecU8VecRuleBuildHasherDefaultOneShotHasher(
  hashMap: Pinned<HashMapVecU8VecRule>,
  hash: u64,
  key: Pinned<Buf>,
  value: Pinned<Vec<Rule>>,
): usize {
  "use inline";
  hashMap.keys.push(key);
  hashMap.values.push(value);
  return placesAdd(hashMap.places, hash);
}

export function hashMapInsert_CacheKeyUResourceDataEntryBuildHasherDefault30vkqa(
  hashMap: Pinned<HashMapCacheKeyUResourceDataEntry>,
  k: CacheKey,
  v: Pinned<UResourceDataEntry>,
): Pinned<UResourceDataEntry> | null {
  const x: MapEntryCacheKeyUResourceDataEntry = hashMapEntry_CacheKeyUResourceDataEntryBuildHasherDefault30vkqa(hashMap, k);
  if (x.kind === MapEntryCacheKeyUResourceDataEntryKind.Occupied) {
    const it = x.value;
    const at = it.at;
    const old = it.map.values.room[at];
    it.map.values.room[at] = v;
    return old;
  }
  const it = x.value;
  hashMapAdd_CacheKeyUResourceDataEntryBuildHasherDefault30vkqa(it.map, it.hash, it.key, v);
  return null;
}

export function hashMapInsert_OptionU8s2BoolBuildHasherDefaultOneShotHasher(
  hashMap: Pinned<HashMapOptionU8s2Bool>,
  k: [u8 | null, u8 | null],
  v: boolean,
): boolean | null {
  const x: MapEntryOptionU8s2Bool = hashMapEntry_OptionU8s2BoolBuildHasherDefaultOneShotHasher(hashMap, k);
  if (x.kind === MapEntryOptionU8s2BoolKind.Occupied) {
    const it = x.value;
    const at = it.at;
    const old = it.map.values.room[at];
    it.map.values.room[at] = v;
    return old;
  }
  const it = x.value;
  hashMapAdd_OptionU8s2BoolBuildHasherDefaultOneShotHasher(it.map, it.hash, it.key, v);
  return null;
}

export function hashMapInsert_U16sMetaZonePeriodsBuildHasherDefaultOneShotHasher(
  hashMap: Pinned<HashMapU16sMetaZonePeriods>,
  k: Lasting<u16[]>,
  v: Lasting<MetaZonePeriod[]>,
): Lasting<MetaZonePeriod[]> | null {
  const x: MapEntryU16sMetaZonePeriods = hashMapEntry_U16sMetaZonePeriodsBuildHasherDefaultOneShotHasher(hashMap, k);
  if (x.kind === MapEntryU16sMetaZonePeriodsKind.Occupied) {
    const it = x.value;
    const at = it.at;
    const old: Lasting<MetaZonePeriod[]> = it.map.values.room[at];
    it.map.values.room[at] = v;
    return old;
  }
  const it = x.value;
  hashMapAdd_U16sMetaZonePeriodsBuildHasherDefaultOneShotHasher(it.map, it.hash, it.key, v);
  return null;
}

export function hashMapInsert_U16sOptionBytesViewU162s7BuildHasherDefaultOmm5fbl(
  hashMap: Pinned<HashMapU16sOptionBytesViewU162s7>,
  k: Lasting<u16[]>,
  v: Lasting<(Bytes | null)[]>,
): Lasting<(Bytes | null)[]> | null {
  const x: MapEntryU16sOptionBytesViewU162s7 = hashMapEntry_U16sOptionBytesViewU162s7BuildHasherDefaultOmm5fbl(hashMap, k);
  if (x.kind === MapEntryU16sOptionBytesViewU162s7Kind.Occupied) {
    const it = x.value;
    const at = it.at;
    const old: Lasting<(Bytes | null)[]> = it.map.values.room[at].slice();
    it.map.values.room[at] = v.slice();
    return old;
  }
  const it = x.value;
  hashMapAdd_U16sOptionBytesViewU162s7BuildHasherDefaultOmm5fbl(it.map, it.hash, it.key, v);
  return null;
}

export function hashMapInsert_U16sOptionU16sBuildHasherDefaultOneShotHasher(
  hashMap: Pinned<HashMapU16sOptionU16s>,
  k: Lasting<u16[]>,
  v: Lasting<u16[]> | null,
): Lasting<u16[]> | null | undefined {
  const x: MapEntryU16sOptionU16s = hashMapEntry_U16sOptionU16sBuildHasherDefaultOneShotHasher(hashMap, k);
  if (x.kind === MapEntryU16sOptionU16sKind.Occupied) {
    const it = x.value;
    const at = it.at;
    const old = it.map.values.room[at];
    it.map.values.room[at] = v;
    return old;
  }
  const it = x.value;
  hashMapAdd_U16sOptionU16sBuildHasherDefaultOneShotHasher(it.map, it.hash, it.key, v);
  return undefined;
}

export function hashMapInsert_U8sLocaleBuildHasherDefaultOneShotHasher(
  hashMap: Pinned<HashMapU8sLocale>,
  k: Bytes,
  v: LocidStorage,
): LocidStorage | null {
  const x: MapEntryU8sLocale = hashMapEntry_U8sLocaleBuildHasherDefaultOneShotHasher(hashMap, k);
  if (x.kind === MapEntryU8sLocaleKind.Occupied) {
    const it = x.value;
    const at = it.at;
    const old = it.map.values.room[at];
    it.map.values.room[at] = v;
    return old;
  }
  const it = x.value;
  hashMapAdd_U8sLocaleBuildHasherDefaultOneShotHasher(it.map, it.hash, it.key, v);
  return null;
}

export function hashMapInsert_U8sU8sBuildHasherDefaultOneShotHasher(hashMap: Pinned<HashMapU8sU8s>, k: Bytes, v: Bytes): Bytes | null {
  const x: MapEntryU8sU8s = hashMapEntry_U8sU8sBuildHasherDefaultOneShotHasher(hashMap, k);
  if (x.kind === MapEntryU8sU8sKind.Occupied) {
    const it = x.value;
    const at = it.at;
    const old = it.map.values.room[at];
    it.map.values.room[at] = v;
    return old;
  }
  const it = x.value;
  hashMapAdd_U8sU8sBuildHasherDefaultOneShotHasher(it.map, it.hash, it.key, v);
  return null;
}

export function hashMapInsert_VecU8ResultArcNumberFormatUErrorCodeBuildHas2498sj(
  hashMap: Pinned<HashMapVecU8ResultArcNumberFormatUErrorCode>,
  k: Pinned<Buf>,
  v: NumberFormat | ThrownUErrorCode,
): NumberFormat | ThrownUErrorCode | null {
  const x: MapEntryVecU8ResultArcNumberFormatUErrorCode = hashMapEntry_VecU8ResultArcNumberFormatUErrorCodeBuildHas2498sj(hashMap, k);
  if (x.kind === MapEntryVecU8ResultArcNumberFormatUErrorCodeKind.Occupied) {
    const it = x.value;
    let result: NumberFormat | ThrownUErrorCode;
    try {
      const at = it.at;
      const old = it.map.values.room[at];
      it.map.values.room[at] = v;
      result = old;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    return result;
  }
  const it = x.value;
  hashMapAdd_VecU8ResultArcNumberFormatUErrorCodeBuildHas2498sj(it.map, it.hash, it.key, v);
  return null;
}

export function hashMapInsert_VecU8VecRuleBuildHasherDefaultOneShotHasher(
  hashMap: Pinned<HashMapVecU8VecRule>,
  k: Pinned<Buf>,
  v: Pinned<Vec<Rule>>,
): Pinned<Vec<Rule>> | null {
  const x: MapEntryVecU8VecRule = hashMapEntry_VecU8VecRuleBuildHasherDefaultOneShotHasher(hashMap, k);
  if (x.kind === MapEntryVecU8VecRuleKind.Occupied) {
    const it = x.value;
    const at = it.at;
    const old = it.map.values.room[at];
    it.map.values.room[at] = v;
    return old;
  }
  const it = x.value;
  hashMapAdd_VecU8VecRuleBuildHasherDefaultOneShotHasher(it.map, it.hash, it.key, v);
  return null;
}

export function hashMapEntry_CacheKeyUResourceDataEntryBuildHasherDefault30vkqa(
  hashMap: Pinned<HashMapCacheKeyUResourceDataEntry>,
  key: CacheKey,
): MapEntryCacheKeyUResourceDataEntry {
  let state: u32 = 0;
  const lent = new Ref<u32>(state);
  oneShotHasherWrite(lent, key.name);
  state = lent.value;
  const lent2 = new Ref<u32>(state);
  oneShotHasherWrite(lent2, key.tree ?? NOTHING);
  state = lent2.value;
  const hash: u64 = u64(state);
  const at: usize | null = placesFind_Fn(hashMap.places, hash, (i: usize): boolean => equalsCacheKey(hashMap.keys.room[i], key));
  if (at !== null) {
    return { kind: MapEntryCacheKeyUResourceDataEntryKind.Occupied, value: new MapOccupiedEntryCacheKeyUResourceDataEntry(hashMap, at) };
  }
  return { kind: MapEntryCacheKeyUResourceDataEntryKind.Vacant, value: new MapVacantEntryCacheKeyUResourceDataEntry(hashMap, hash, key) };
}

export function hashMapEntry_OptionU8s2BoolBuildHasherDefaultOneShotHasher(
  hashMap: Pinned<HashMapOptionU8s2Bool>,
  key: [u8 | null, u8 | null],
): MapEntryOptionU8s2Bool {
  let state: u32 = 0;
  state = Math.imul((state ^ 2) >>> 0, 0x1000193) >>> 0;
  for (const item of [key[0], key[1]] as const) {
    state = Math.imul((state ^ usizeOfInt(bitOf(item !== null))) >>> 0, 0x1000193) >>> 0;
    if (item !== null) state = Math.imul((state ^ item) >>> 0, 0x1000193) >>> 0;
  }
  const hash: u64 = u64(state);
  const at: usize | null = placesFind_Fn(hashMap.places, hash, (i: usize): boolean => {
    const pair: [u8 | null, u8 | null] = hashMap.keys.room[i];
    return pair[0] === key[0] && pair[1] === key[1];
  });
  if (at !== null) {
    return { kind: MapEntryOptionU8s2BoolKind.Occupied, value: new MapOccupiedEntryOptionU8s2Bool(hashMap, at) };
  }
  return { kind: MapEntryOptionU8s2BoolKind.Vacant, value: new MapVacantEntryOptionU8s2Bool(hashMap, hash, key) };
}

export function hashMapEntry_U16sMetaZonePeriodsBuildHasherDefaultOneShotHasher(
  hashMap: Pinned<HashMapU16sMetaZonePeriods>,
  key: Lasting<u16[]>,
): MapEntryU16sMetaZonePeriods {
  let state: u32 = 0;
  state = Math.imul((state ^ key.length) >>> 0, 0x1000193) >>> 0;
  for (const item of key) {
    state = Math.imul((state ^ item) >>> 0, 0x1000193) >>> 0;
  }
  const hash: u64 = u64(state);
  const at: usize | null = placesFind_Fn(hashMap.places, hash, (i: usize): boolean =>
    isSameList<u16>(hashMap.keys.room[i], key, (x, y) => x === y),
  );
  if (at !== null) {
    return { kind: MapEntryU16sMetaZonePeriodsKind.Occupied, value: new MapOccupiedEntryU16sMetaZonePeriods(hashMap, at) };
  }
  return { kind: MapEntryU16sMetaZonePeriodsKind.Vacant, value: new MapVacantEntryU16sMetaZonePeriods(hashMap, hash, key) };
}

export function hashMapEntry_U16sOptionBytesViewU162s7BuildHasherDefaultOmm5fbl(
  hashMap: Pinned<HashMapU16sOptionBytesViewU162s7>,
  key: Lasting<u16[]>,
): MapEntryU16sOptionBytesViewU162s7 {
  let state: u32 = 0;
  state = Math.imul((state ^ key.length) >>> 0, 0x1000193) >>> 0;
  for (const item of key) {
    state = Math.imul((state ^ item) >>> 0, 0x1000193) >>> 0;
  }
  const hash: u64 = u64(state);
  const at: usize | null = placesFind_Fn(hashMap.places, hash, (i: usize): boolean =>
    isSameList<u16>(hashMap.keys.room[i], key, (x, y) => x === y),
  );
  if (at !== null) {
    return { kind: MapEntryU16sOptionBytesViewU162s7Kind.Occupied, value: new MapOccupiedEntryU16sOptionBytesViewU162s7(hashMap, at) };
  }
  return { kind: MapEntryU16sOptionBytesViewU162s7Kind.Vacant, value: new MapVacantEntryU16sOptionBytesViewU162s7(hashMap, hash, key) };
}

export function hashMapEntry_U16sOptionU16sBuildHasherDefaultOneShotHasher(
  hashMap: Pinned<HashMapU16sOptionU16s>,
  key: Lasting<u16[]>,
): MapEntryU16sOptionU16s {
  let state: u32 = 0;
  state = Math.imul((state ^ key.length) >>> 0, 0x1000193) >>> 0;
  for (const item of key) {
    state = Math.imul((state ^ item) >>> 0, 0x1000193) >>> 0;
  }
  const hash: u64 = u64(state);
  const at: usize | null = placesFind_Fn(hashMap.places, hash, (i: usize): boolean =>
    isSameList<u16>(hashMap.keys.room[i], key, (x, y) => x === y),
  );
  if (at !== null) {
    return { kind: MapEntryU16sOptionU16sKind.Occupied, value: new MapOccupiedEntryU16sOptionU16s(hashMap, at) };
  }
  return { kind: MapEntryU16sOptionU16sKind.Vacant, value: new MapVacantEntryU16sOptionU16s(hashMap, hash, key) };
}
