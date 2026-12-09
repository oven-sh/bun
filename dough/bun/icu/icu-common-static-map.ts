// Made by tools/from-rust/bun.sh.
import { Ref } from "../rust/core.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "../rust/buf.ts";
import { Vec } from "../rust/vec.ts";
import {
  HashMapCacheKeyUResourceDataEntry,
  HashMapOptionU8s2Bool,
  HashMapU16sMetaZonePeriods,
  HashMapU16sOptionU16s,
  HashMapU8sLocale,
  HashMapU8sU8s,
  HashMapVecU8VecRule,
} from "./records-4.ts";
import type { LocidStorage } from "./records-5.ts";
import { MetaZonePeriod } from "./records-7.ts";
import { Rule } from "./records-9.ts";
import { UResourceDataEntry } from "./records-10.ts";

/** Runs `f` under the lock, with spare capacity for one entry. */
export function staticMapWithReserved_CacheKeyUResourceDataEntryUResourceDataEntry2awdoq(
  staticMap: Pinned<HashMapCacheKeyUResourceDataEntry>,
  f: (a: Pinned<HashMapCacheKeyUResourceDataEntry>) => [Pinned<UResourceDataEntry>, Pinned<UResourceDataEntry> | null],
): [Pinned<UResourceDataEntry>, Pinned<UResourceDataEntry> | null] {
  "use inline";
  let map: Pinned<HashMapCacheKeyUResourceDataEntry> = staticMap;
  return f(map);
}

/** Runs `f` under the lock, with spare capacity for one entry. */
export function staticMapWithReserved_OptionU8s2BoolBoolAndOptionOptionU8s2AndFnFn(
  staticMap: Pinned<HashMapOptionU8s2Bool>,
  f: (a: Pinned<HashMapOptionU8s2Bool>) => [boolean, [[u8 | null, u8 | null], () => boolean] | null],
): [boolean, [[u8 | null, u8 | null], () => boolean] | null] {
  "use inline";
  let map: Pinned<HashMapOptionU8s2Bool> = staticMap;
  return f(map);
}

/** Runs `f` under the lock, with spare capacity for one entry. */
export function staticMapWithReserved_U16sMetaZonePeriodsMetaZonePeriodsAndOptionU1lzu3c(
  staticMap: Pinned<HashMapU16sMetaZonePeriods>,
  f: (a: Pinned<HashMapU16sMetaZonePeriods>) => [Lasting<MetaZonePeriod[]>, [Lasting<u16[]>, () => Lasting<MetaZonePeriod[]>] | null],
): [Lasting<MetaZonePeriod[]>, [Lasting<u16[]>, () => Lasting<MetaZonePeriod[]>] | null] {
  "use inline";
  let map: Pinned<HashMapU16sMetaZonePeriods> = staticMap;
  return f(map);
}

/** Runs `f` under the lock, with spare capacity for one entry. */
export function staticMapWithReserved_U16sOptionU16sU16sAndOptionVecU16Fn(
  staticMap: Pinned<HashMapU16sOptionU16s>,
  f: (a: Pinned<HashMapU16sOptionU16s>) => [Lasting<u16[]>, Pinned<Vec<u16>> | null],
): [Lasting<u16[]>, Pinned<Vec<u16>> | null] {
  "use inline";
  let map: Pinned<HashMapU16sOptionU16s> = staticMap;
  return f(map);
}

/** Runs `f` under the lock, with spare capacity for one entry. */
export function staticMapWithReserved_U8sLocaleLocaleAndOptionBoxLocaleFn(
  staticMap: Pinned<HashMapU8sLocale>,
  f: (a: Pinned<HashMapU8sLocale>) => [LocidStorage, Gc<Ref<LocidStorage>> | null],
): [LocidStorage, Gc<Ref<LocidStorage>> | null] {
  "use inline";
  let map: Pinned<HashMapU8sLocale> = staticMap;
  return f(map);
}

/** Runs `f` under the lock, with spare capacity for one entry. */
export function staticMapWithReserved_U8sU8sU8sAndOptionVecU8Fn(
  staticMap: Pinned<HashMapU8sU8s>,
  f: (a: Pinned<HashMapU8sU8s>) => [Bytes, Pinned<Buf> | null],
): [Bytes, Pinned<Buf> | null] {
  "use inline";
  let map: Pinned<HashMapU8sU8s> = staticMap;
  return f(map);
}

/** Runs `f` under the lock, with spare capacity for one entry. */
export function staticMapWithReserved_VecU8VecRuleVecRuleAndOptionVecU8AndFnFn(
  staticMap: Pinned<HashMapVecU8VecRule>,
  f: (a: Pinned<HashMapVecU8VecRule>) => [Pinned<Vec<Rule>>, [Pinned<Buf>, () => Pinned<Vec<Rule>>] | null],
): [Pinned<Vec<Rule>>, [Pinned<Buf>, () => Pinned<Vec<Rule>>] | null] {
  "use inline";
  let map: Pinned<HashMapVecU8VecRule> = staticMap;
  return f(map);
}
