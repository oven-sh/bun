// Made by tools/from-rust/bun.sh.
import { u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "../rust/buf.ts";
import { HashMapU8sLocale, HashMapU8sU8s, HashMapVecU8ResultArcNumberFormatUErrorCode, HashMapVecU8VecRule } from "./records-4.ts";
import {
  MapEntryU8sLocaleKind,
  MapEntryU8sU8sKind,
  MapEntryVecU8ResultArcNumberFormatUErrorCodeKind,
  MapEntryVecU8VecRuleKind,
} from "./records-5.ts";
import type { MapEntryU8sLocale, MapEntryU8sU8s, MapEntryVecU8ResultArcNumberFormatUErrorCode, MapEntryVecU8VecRule } from "./records-5.ts";
import {
  MapOccupiedEntryU8sLocale,
  MapOccupiedEntryU8sU8s,
  MapOccupiedEntryVecU8ResultArcNumberFormatUErrorCode,
  MapOccupiedEntryVecU8VecRule,
  MapVacantEntryU8sLocale,
  MapVacantEntryU8sU8s,
  MapVacantEntryVecU8ResultArcNumberFormatUErrorCode,
  MapVacantEntryVecU8VecRule,
} from "./records-6.ts";
import { placesFind_Fn } from "./model-entry.ts";
import { oneShotHasherWrite } from "./model-bun-wyhash.ts";

export function hashMapEntry_U8sLocaleBuildHasherDefaultOneShotHasher(hashMap: Pinned<HashMapU8sLocale>, key: Bytes): MapEntryU8sLocale {
  let state: u32 = 0;
  state = Math.imul((state ^ key.length) >>> 0, 0x1000193) >>> 0;
  const lent = new Ref<u32>(state);
  oneShotHasherWrite(lent, key);
  state = lent.value;
  const hash: u64 = u64(state);
  const at: usize | null = placesFind_Fn(hashMap.places, hash, (i: usize): boolean => isSame(hashMap.keys.room[i], key));
  if (at !== null) {
    return { kind: MapEntryU8sLocaleKind.Occupied, value: new MapOccupiedEntryU8sLocale(hashMap, at) };
  }
  return { kind: MapEntryU8sLocaleKind.Vacant, value: new MapVacantEntryU8sLocale(hashMap, hash, key) };
}

export function hashMapEntry_U8sU8sBuildHasherDefaultOneShotHasher(hashMap: Pinned<HashMapU8sU8s>, key: Bytes): MapEntryU8sU8s {
  let state: u32 = 0;
  state = Math.imul((state ^ key.length) >>> 0, 0x1000193) >>> 0;
  const lent = new Ref<u32>(state);
  oneShotHasherWrite(lent, key);
  state = lent.value;
  const hash: u64 = u64(state);
  const at: usize | null = placesFind_Fn(hashMap.places, hash, (i: usize): boolean => isSame(hashMap.keys.room[i], key));
  if (at !== null) {
    return { kind: MapEntryU8sU8sKind.Occupied, value: new MapOccupiedEntryU8sU8s(hashMap, at) };
  }
  return { kind: MapEntryU8sU8sKind.Vacant, value: new MapVacantEntryU8sU8s(hashMap, hash, key) };
}

export function hashMapEntry_VecU8ResultArcNumberFormatUErrorCodeBuildHas2498sj(
  hashMap: Pinned<HashMapVecU8ResultArcNumberFormatUErrorCode>,
  key: Pinned<Buf>,
): MapEntryVecU8ResultArcNumberFormatUErrorCode {
  let state: u32 = 0;
  state = Math.imul((state ^ key.length) >>> 0, 0x1000193) >>> 0;
  const lent = new Ref<u32>(state);
  oneShotHasherWrite(lent, key.bytes());
  state = lent.value;
  const hash: u64 = u64(state);
  const at: usize | null = placesFind_Fn(hashMap.places, hash, (i: usize): boolean => isSame(hashMap.keys.room[i].bytes(), key.bytes()));
  if (at !== null) {
    return {
      kind: MapEntryVecU8ResultArcNumberFormatUErrorCodeKind.Occupied,
      value: new MapOccupiedEntryVecU8ResultArcNumberFormatUErrorCode(hashMap, at),
    };
  }
  return {
    kind: MapEntryVecU8ResultArcNumberFormatUErrorCodeKind.Vacant,
    value: new MapVacantEntryVecU8ResultArcNumberFormatUErrorCode(hashMap, hash, key),
  };
}

export function hashMapEntry_VecU8VecRuleBuildHasherDefaultOneShotHasher(
  hashMap: Pinned<HashMapVecU8VecRule>,
  key: Pinned<Buf>,
): MapEntryVecU8VecRule {
  let state: u32 = 0;
  state = Math.imul((state ^ key.length) >>> 0, 0x1000193) >>> 0;
  const lent = new Ref<u32>(state);
  oneShotHasherWrite(lent, key.bytes());
  state = lent.value;
  const hash: u64 = u64(state);
  const at: usize | null = placesFind_Fn(hashMap.places, hash, (i: usize): boolean => isSame(hashMap.keys.room[i].bytes(), key.bytes()));
  if (at !== null) {
    return { kind: MapEntryVecU8VecRuleKind.Occupied, value: new MapOccupiedEntryVecU8VecRule(hashMap, at) };
  }
  return { kind: MapEntryVecU8VecRuleKind.Vacant, value: new MapVacantEntryVecU8VecRule(hashMap, hash, key) };
}
