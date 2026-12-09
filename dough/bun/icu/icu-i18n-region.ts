// Made by tools/from-rust/bun.sh.
import { load16, subarray, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { NOTHING, cut, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, indexOfChar, listed } from "../rust/buf.ts";
import { Vec, isSameList, pinned, splitInclusiveList, vecOf } from "../rust/vec.ts";
import { aimed } from "../rust/pointers.ts";
import { Records } from "../rust/records.ts";
import { LOAD_ALIASES_SPACE, MAX_RANGE } from "./constants.ts";
import { RANGE_MARKER } from "./constants-2.ts";
import {
  URES_ARRAY,
  URES_ARRAY16,
  URES_STRING,
  URES_STRING_V2,
  URES_TABLE,
  URES_TABLE16,
  URES_TABLE32,
  U_BUFFER_OVERFLOW_ERROR,
  U_INVALID_FORMAT_ERROR,
} from "./constants-3.ts";
import { HashMapVecU16Usize } from "./records-4.ts";
import { MapEntryVecU16UsizeKind } from "./records-5.ts";
import type { MapEntryVecU16Usize } from "./records-5.ts";
import { MapOccupiedEntryVecU16Usize, MapVacantEntryVecU16Usize } from "./records-6.ts";
import { Region, Regions } from "./records-8.ts";
import { SmallChars, SplitNU16Fn, SplitU16Fn } from "./records-9.ts";
import { UResourceBundle } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_001, BYTES_ALIAS, BYTES_CODEMAPPINGS, BYTES_GROUPING, BYTES_IDVALIDITY } from "./literals.ts";
import {
  BYTES_MACROREGION,
  BYTES_METADATA,
  BYTES_REGION,
  BYTES_REGULAR,
  BYTES_REPLACEMENT,
  BYTES_SUPPLEMENTALDATA,
  BYTES_TERRITORY,
  BYTES_TERRITORYCONTAINMENT,
  BYTES_UNKNOWN,
} from "./literals-2.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { SUBTAG_EMPTY_4 } from "./tables-5.ts";
import { LOOK_UP_REGIONS } from "./tables-6.ts";
import { ToAliasesOfRegions, ToIdsOfRegions } from "./behind.ts";
import { smallCharsAddAll } from "./icu-common-charstr.ts";
import { uresGetNextUnicodeString, uresGetUnicodeStringByIndex } from "./icu-common-uresimp.ts";
import { placesAdd, placesFind_Fn } from "./model-entry.ts";
import { onceBoxGetOrInitCachingErr_RegionsFn } from "./icu-common-umutex-2.ts";
import { entryOpenDirect } from "./icu-common-uresbund-2.ts";
import {
  uResourceBundleGetByKey,
  uResourceBundleGetDataStringByIndex,
  uResourceBundleGetDataStringByKey,
  uResourceBundleGetNextResource,
  uResourceBundleRoot,
} from "./icu-common-uresbund-3.ts";
import { deferOom_VecU16 } from "./icu-common-memory.ts";
import { hashMapDefault_VecU16UsizeBuildHasherDefaultOneShotHasher } from "./model-hashbrown-map.ts";
import { splitNNext_U16Fn } from "./model-core-slice.ts";

export function regionsDefault(): Regions {
  "use inline";
  return new Regions(
    new Records<Region>(),
    hashMapDefault_VecU16UsizeBuildHasherDefaultOneShotHasher(),
    hashMapDefault_VecU16UsizeBuildHasherDefaultOneShotHasher(),
  );
}

/** Later steps overwrite the results of earlier steps. ICU4C: region.cpp, Region::loadRegionData */
export function regionsLoad(): Regions {
  const x = entryOpenDirect(null, BYTES_METADATA);
  const metadataAlias = pinned(uResourceBundleGetByKey(pinned(uResourceBundleRoot(x, x)), BYTES_ALIAS));
  const aliases = pinned(uResourceBundleGetByKey(metadataAlias, BYTES_TERRITORY));
  const x2 = entryOpenDirect(null, BYTES_SUPPLEMENTALDATA);
  const supplementalData2 = pinned(uResourceBundleRoot(x2, x2));
  const codeMappings = pinned(uResourceBundleGetByKey(supplementalData2, BYTES_CODEMAPPINGS));
  const idValidity = pinned(uResourceBundleGetByKey(supplementalData2, BYTES_IDVALIDITY));
  const regionList = pinned(uResourceBundleGetByKey(idValidity, BYTES_REGION));
  const regular = pinned(uResourceBundleGetByKey(regionList, BYTES_REGULAR));
  const macroregions = pinned(uResourceBundleGetByKey(regionList, BYTES_MACROREGION));
  const unknown_ = pinned(uResourceBundleGetByKey(regionList, BYTES_UNKNOWN));
  const containment = pinned(uResourceBundleGetByKey(supplementalData2, BYTES_TERRITORYCONTAINMENT));
  const continents = pinned(uResourceBundleGetByKey(containment, BYTES_001));
  const groupings = pinned(uResourceBundleGetByKey(containment, BYTES_GROUPING));
  const this_ = pinned(regionsDefault());
  regionsLoadCodes(this_, regular);
  regionsLoadCodes(this_, macroregions);
  while (unknown_.next < unknown_.size) {
    regionsAddCode(this_, uresGetNextUnicodeString(unknown_)[0]);
  }
  const all = "001";
  let result: Pinned<Vec<u16>> | ThrownUErrorCode;
  try {
    const all2 = pinned(new Vec<u16>());
    all2.reserve(0 + 3);
    for (let i = 0; i < 3; i++) {
      all2.push(all.charCodeAt(i));
    }
    result = all2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  const x3 = deferOom_VecU16(result) ?? pinned(new Vec<u16>());
  const all2 = "ZZ";
  let result2: Pinned<Vec<u16>> | ThrownUErrorCode;
  try {
    const all3 = pinned(new Vec<u16>());
    all3.reserve(0 + 2);
    for (let i = 0; i < 2; i++) {
      all3.push(all2.charCodeAt(i));
    }
    result2 = all3;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = e;
  }
  const x4 = deferOom_VecU16(result2) ?? pinned(new Vec<u16>());
  const all3 = "QO";
  let result3: Pinned<Vec<u16>> | ThrownUErrorCode;
  try {
    const all4 = pinned(new Vec<u16>());
    all4.reserve(0 + 2);
    for (let i = 0; i < 2; i++) {
      all4.push(all3.charCodeAt(i));
    }
    result3 = all4;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result3 = e;
  }
  const x5 = deferOom_VecU16(result3) ?? pinned(new Vec<u16>());
  const all4: Lasting<Pinned<Vec<u16>>[]> = [x3, x4, x5];
  const neverDeprecated = pinned(vecOf<Pinned<Vec<u16>>>(all4));
  while (continents.next < continents.size) {
    const continent = uresGetNextUnicodeString(continents)[0];
    neverDeprecated.push(continent);
  }
  while (groupings.next < groupings.size) {
    const members = pinned(uResourceBundleGetNextResource(groupings));
    const x6: Bytes | null = members.key;
    let x7: Bytes | null;
    if (x6 !== null) {
      const value: usize | null = indexOfChar(x6, 0);
      const to = value !== null ? value : 0;
      let x8: Bytes;
      if (to <= x6.length) {
        const value2: Bytes = cut(x6, 0, to);
        x8 = value2;
      } else {
        x8 = NOTHING;
      }
      x7 = x8;
    } else {
      x7 = null;
    }
    const all5 = x7 ?? NOTHING;
    let result4: Pinned<Vec<u16>> | ThrownUErrorCode;
    try {
      const all6 = pinned(new Vec<u16>());
      all6.reserve(0 + all5.length);
      for (const item of all5) {
        all6.push(item);
      }
      result4 = all6;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result4 = e;
    }
    const grouping = deferOom_VecU16(result4) ?? pinned(new Vec<u16>());
    let state: u32 = 0;
    state = Math.imul((state ^ grouping.length) >>> 0, 0x1000193) >>> 0;
    const all6: Lasting<u16[]> = grouping.all();
    for (const item of all6) {
      state = Math.imul((state ^ item) >>> 0, 0x1000193) >>> 0;
    }
    if (
      placesFind_Fn(this_.ids.places, u64(state), (i: usize): boolean =>
        isSameList<u16>(grouping.all(), this_.ids.keys.room[i].all(), (x, y) => x === y),
      ) !== null
    ) {
      const lent: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, members.size]);
      const from = lent.value[0];
      const end = lent.value[1];
      for (let item = from; item < end; item++) {
        const x8: Bytes | null = uResourceBundleGetDataStringByIndex(members, item);
      }
    }
    neverDeprecated.push(grouping);
  }
  regionsLoadAliases(this_, aliases);
  while (codeMappings.next < codeMappings.size) {
    regionsLoadCodeMapping(this_, pinned(uResourceBundleGetNextResource(codeMappings)));
  }
  const all5: Lasting<Pinned<Vec<u16>>[]> = neverDeprecated.all();
  for (const id of all5) {
    const region: Pinned<Region> | null = regionsByIdMut(this_, id.all());
    if (region !== null) region.successor = null as usize | null;
  }
  while (containment.next < containment.size) {
    const members = pinned(uResourceBundleGetNextResource(containment));
    const x7: Bytes | null = members.key;
    let x8: Bytes | null;
    if (x7 !== null) {
      const value: usize | null = indexOfChar(x7, 0);
      const to = value !== null ? value : 0;
      let x9: Bytes;
      if (to <= x7.length) {
        const value2: Bytes = cut(x7, 0, to);
        x9 = value2;
      } else {
        x9 = NOTHING;
      }
      x8 = x9;
    } else {
      x8 = null;
    }
    if (!(x8 !== null && (isText(x8, "containedGroupings") || isText(x8, "deprecated")))) {
      const lent: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, members.size]);
      const from = lent.value[0];
      const end = lent.value[1];
      for (let item = from; item < end; item++) {
        const x6: Bytes | null = uResourceBundleGetDataStringByIndex(members, item);
      }
    }
  }
  return this_.moved();
}

/** Expands ranges: "AC~G" is AC, AD, AE, AF, AG. */
export function regionsLoadCodes(regions: Pinned<Regions>, list: Pinned<UResourceBundle>): void {
  while (list.next < list.size) {
    const name = uresGetNextUnicodeString(list)[0];
    if (name.length > 6) throw new ThrownUErrorCode(U_BUFFER_OVERFLOW_ERROR);
    const parts = pinned(new SplitNU16Fn(new SplitU16Fn(name.all(), (given: u16): boolean => given === RANGE_MARKER, false), 2));
    const x: Lasting<u16[]> | null = splitNNext_U16Fn(parts);
    const end: Lasting<u16[]> | null = splitNNext_U16Fn(parts);
    if (!(x !== null && x.length >= 1 && end !== null)) {
      regionsAddCode(regions, name);
      continue;
    }
    const first = x[x.length - 1];
    const prefix: Lasting<u16[]> = subarray(x, 0, x.length - 1);
    const last = end.length > 0 ? end[0] : 0xffff;
    if (last === 0xffff || Math.max(last - first, 0) >= MAX_RANGE) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
    const end2 = last + 1;
    for (let c = first; c < end2; c++) {
      const all2 = pinned(new Vec<u16>());
      outer3: {
        for (const item of prefix) {
          if (item === 0) break outer3;
          all2.push(item);
        }
        for (const item of [c] as const) {
          if (item === 0) break outer3;
          all2.push(item);
        }
      }
      regionsAddCode(regions, all2);
    }
  }
}

export function regionsLoadAliases(regions: Pinned<Regions>, aliases: Pinned<UResourceBundle>): void {
  while (aliases.next < aliases.size) {
    const alias = pinned(uResourceBundleGetNextResource(aliases));
    const x: Bytes | null = alias.key;
    let x2: Bytes | null;
    if (x !== null) {
      const value: usize | null = indexOfChar(x, 0);
      const to = value !== null ? value : 0;
      let x3: Bytes;
      if (to <= x.length) {
        const value2: Bytes = cut(x, 0, to);
        x3 = value2;
      } else {
        x3 = NOTHING;
      }
      x2 = x3;
    } else {
      x2 = null;
    }
    const all = x2 ?? NOTHING;
    let result: Pinned<Vec<u16>> | ThrownUErrorCode;
    try {
      const all2 = pinned(new Vec<u16>());
      all2.reserve(0 + all.length);
      for (const item of all) {
        all2.push(item);
      }
      result = all2;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    const from = deferOom_VecU16(result) ?? pinned(new Vec<u16>());
    const x3: Bytes = uResourceBundleGetDataStringByKey(alias, BYTES_REPLACEMENT);
    const to = Math.trunc(x3.length / 2);
    let x4: Bytes;
    if (to > 0) {
      const to2 = to - 1;
      const units: Bytes = x3.subarray(0, to2 * 2);
      x4 = units;
    } else {
      x4 = listed([]);
    }
    const to2 = Math.trunc(x4.length / 2);
    const all2 = pinned(new Vec<u16>());
    all2.reserve(0 + to2);
    for (let i = 0; i < to2; i++) {
      all2.push(load16(x4, i * 2));
    }
    let state: u32 = 0;
    state = Math.imul((state ^ from.length) >>> 0, 0x1000193) >>> 0;
    const all3: Lasting<u16[]> = from.all();
    for (const item of all3) {
      state = Math.imul((state ^ item) >>> 0, 0x1000193) >>> 0;
    }
    if (
      !(
        placesFind_Fn(regions.ids.places, u64(state), (i: usize): boolean =>
          isSameList<u16>(from.all(), regions.ids.keys.room[i].all(), (x, y) => x === y),
        ) !== null
      )
    ) {
      let state2: u32 = 0;
      state2 = Math.imul((state2 ^ all2.length) >>> 0, 0x1000193) >>> 0;
      const all4: Lasting<u16[]> = all2.all();
      for (const item of all4) {
        state2 = Math.imul((state2 ^ item) >>> 0, 0x1000193) >>> 0;
      }
      const x5: usize | null = placesFind_Fn(regions.ids.places, u64(state2), (i: usize): boolean =>
        isSameList<u16>(all2.all(), regions.ids.keys.room[i].all(), (x, y) => x === y),
      );
      if (x5 !== null) {
        const region = regions.ids.values.room[x5];
        let state3: u32 = 0;
        state3 = Math.imul((state3 ^ from.length) >>> 0, 0x1000193) >>> 0;
        const all5: Lasting<u16[]> = from.all();
        for (const item of all5) {
          state3 = Math.imul((state3 ^ item) >>> 0, 0x1000193) >>> 0;
        }
        const hash: u64 = u64(state3);
        const at: usize | null = placesFind_Fn(regions.aliases.places, hash, (i: usize): boolean =>
          isSameList<u16>(regions.aliases.keys.room[i].all(), from.all(), (x, y) => x === y),
        );
        const x7: MapEntryVecU16Usize =
          at !== null
            ? { kind: MapEntryVecU16UsizeKind.Occupied, value: new MapOccupiedEntryVecU16Usize(new ToAliasesOfRegions(regions), at) }
            : { kind: MapEntryVecU16UsizeKind.Vacant, value: new MapVacantEntryVecU16Usize(new ToAliasesOfRegions(regions), hash, from) };
        let x6: usize | null;
        if (x7.kind === MapEntryVecU16UsizeKind.Occupied) {
          const it = x7.value;
          const to3 = it.map;
          const at6 = it.at;
          const old = aimed<HashMapVecU16Usize>(to3).values.room[at6];
          aimed<HashMapVecU16Usize>(to3).values.room[at6] = region;
          x6 = old;
        } else {
          const it = x7.value;
          const to3 = it.map;
          const hash2: u64 = it.hash;
          aimed<HashMapVecU16Usize>(to3).keys.push(it.key);
          aimed<HashMapVecU16Usize>(to3).values.push(region);
          placesAdd(aimed<HashMapVecU16Usize>(to3).places, hash2);
          x6 = null;
        }
        continue;
      }
      const x6: Bytes | null = alias.key;
      let x7: Bytes | null;
      if (x6 !== null) {
        const value: usize | null = indexOfChar(x6, 0);
        const to3 = value !== null ? value : 0;
        let x8: Bytes;
        if (to3 <= x6.length) {
          const value2: Bytes = cut(x6, 0, to3);
          x8 = value2;
        } else {
          x8 = NOTHING;
        }
        x7 = x8;
      } else {
        x7 = null;
      }
      const all5 = x7 ?? NOTHING;
      let result2: Pinned<Vec<u16>> | ThrownUErrorCode;
      try {
        const all6 = pinned(new Vec<u16>());
        all6.reserve(0 + all5.length);
        for (const item of all5) {
          all6.push(item);
        }
        result2 = all6;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result2 = e;
      }
      regionsAddCode(regions, deferOom_VecU16(result2) ?? pinned(new Vec<u16>()));
    }
    const all4: Lasting<Lasting<u16[]>[]> = splitInclusiveList(all2.all(), (given: u16): boolean => given === LOAD_ALIASES_SPACE);
    const all5: Pinned<Vec<usize>> = pinned(new Vec<usize>());
    for (const item of all4) {
      const all6: Lasting<u16[]> = [LOAD_ALIASES_SPACE];
      const has = item.length >= 1 && isSameList(subarray(item, item.length - 1), all6, (x, y) => x === y);
      const all7: Lasting<u16[]> = has ? subarray(item, 0, item.length - 1) : item;
      let state2: u32 = 0;
      state2 = Math.imul((state2 ^ all7.length) >>> 0, 0x1000193) >>> 0;
      for (const item2 of all7) {
        state2 = Math.imul((state2 ^ item2) >>> 0, 0x1000193) >>> 0;
      }
      const x5: usize | null = placesFind_Fn(regions.ids.places, u64(state2), (i: usize): boolean =>
        isSameList<u16>(all7, regions.ids.keys.room[i].all(), (x, y) => x === y),
      );
      if (x5 === null) continue;
      all5.push(regions.ids.values.room[x5]);
    }
    let known: Lasting<usize[]> = all5.all();
    const left: Lasting<usize[]> = known;
    if (left.length > 0) known = subarray(left, 1);
    let x5: usize | null;
    if (left.length > 0) {
      const left2: Lasting<usize[]> = known;
      if (left2.length > 0) known = subarray(left2, 1);
      x5 = !(left2.length > 0) ? left[0] : null;
    } else {
      x5 = null;
    }
    const successor: usize | null = x5 !== null ? x5 : null;
    const region: Pinned<Region> | null = regionsByIdMut(regions, from.all());
    if (region !== null) region.successor = successor;
  }
}

/** An entry has the code, a number and a code of three letters. */
export function regionsLoadCodeMapping(regions: Pinned<Regions>, mapping: Pinned<UResourceBundle>): void {
  const public_ = mapping.resource.res >>> 28;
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
  const x2: i32 = x;
  if (x2 !== URES_ARRAY || mapping.size !== 3) return;
  const lent: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, mapping.size]);
  const from = lent.value[0];
  const end = lent.value[1];
  for (let item = from; item < end; item++) {
    const x3: Bytes | null = uResourceBundleGetDataStringByIndex(mapping, item);
  }
  const k = pinned(uresGetUnicodeStringByIndex(mapping, 0));
  let state: u32 = 0;
  state = Math.imul((state ^ k.length) >>> 0, 0x1000193) >>> 0;
  const all: Lasting<u16[]> = k.all();
  for (const item of all) {
    state = Math.imul((state ^ item) >>> 0, 0x1000193) >>> 0;
  }
  const x3: usize | null = placesFind_Fn(regions.ids.places, u64(state), (i: usize): boolean =>
    isSameList<u16>(k.all(), regions.ids.keys.room[i].all(), (x, y) => x === y),
  );
  if (x3 !== null) {
    const region = regions.ids.values.room[x3];
    const threeLetters = pinned(uresGetUnicodeStringByIndex(mapping, 2));
    let state2: u32 = 0;
    state2 = Math.imul((state2 ^ threeLetters.length) >>> 0, 0x1000193) >>> 0;
    const all2: Lasting<u16[]> = threeLetters.all();
    for (const item of all2) {
      state2 = Math.imul((state2 ^ item) >>> 0, 0x1000193) >>> 0;
    }
    const hash: u64 = u64(state2);
    const at: usize | null = placesFind_Fn(regions.aliases.places, hash, (i: usize): boolean =>
      isSameList<u16>(regions.aliases.keys.room[i].all(), threeLetters.all(), (x, y) => x === y),
    );
    const x5: MapEntryVecU16Usize =
      at !== null
        ? { kind: MapEntryVecU16UsizeKind.Occupied, value: new MapOccupiedEntryVecU16Usize(new ToAliasesOfRegions(regions), at) }
        : {
            kind: MapEntryVecU16UsizeKind.Vacant,
            value: new MapVacantEntryVecU16Usize(new ToAliasesOfRegions(regions), hash, threeLetters),
          };
    let x4: usize | null;
    if (x5.kind === MapEntryVecU16UsizeKind.Occupied) {
      const it = x5.value;
      const to = it.map;
      const at6 = it.at;
      const old = aimed<HashMapVecU16Usize>(to).values.room[at6];
      aimed<HashMapVecU16Usize>(to).values.room[at6] = region;
      x4 = old;
    } else {
      const it = x5.value;
      const to = it.map;
      const hash2: u64 = it.hash;
      aimed<HashMapVecU16Usize>(to).keys.push(it.key);
      aimed<HashMapVecU16Usize>(to).values.push(region);
      placesAdd(aimed<HashMapVecU16Usize>(to).places, hash2);
      x4 = null;
    }
  }
}

export function regionsAddCode(regions: Pinned<Regions>, code: Pinned<Vec<u16>>): void {
  let state: u32 = 0;
  state = Math.imul((state ^ code.length) >>> 0, 0x1000193) >>> 0;
  const all: Lasting<u16[]> = code.all();
  for (const item of all) {
    state = Math.imul((state ^ item) >>> 0, 0x1000193) >>> 0;
  }
  if (
    placesFind_Fn(regions.ids.places, u64(state), (i: usize): boolean =>
      isSameList<u16>(code.all(), regions.ids.keys.room[i].all(), (x, y) => x === y),
    ) !== null
  )
    return;
  const all2: Lasting<u16[]> = code.all();
  const subtag = pinned(SUBTAG_EMPTY_4.copy());
  const all3 = subtag.bytes;
  const all4: Pinned<Vec<u8>> = pinned(new Vec<u8>());
  for (const item of all2) {
    if (!(code.length <= 4)) continue;
    const at = item >>> 5;
    const item2 = at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (item & 31))) !== 0 ? item & 255 : 0;
    if (item2 === 0) break;
    all4.push(item2);
  }
  const all5 = all4;
  const all6: Lasting<u8[]> = all5.all();
  const count = Math.min(4, all6.length);
  for (let i = 0; i < count; i++) {
    const byte = all6[i];
    all3[i] = byte;
    subtag.len = (subtag.len + 1) & 255;
  }
  const region = pinned(new Region(subtag.copy(), null));
  const v = regions.regions.length;
  let state2: u32 = 0;
  state2 = Math.imul((state2 ^ code.length) >>> 0, 0x1000193) >>> 0;
  const all7: Lasting<u16[]> = code.all();
  for (const item of all7) {
    state2 = Math.imul((state2 ^ item) >>> 0, 0x1000193) >>> 0;
  }
  const hash: u64 = u64(state2);
  const at: usize | null = placesFind_Fn(regions.ids.places, hash, (i: usize): boolean =>
    isSameList<u16>(regions.ids.keys.room[i].all(), code.all(), (x, y) => x === y),
  );
  const x2: MapEntryVecU16Usize =
    at !== null
      ? { kind: MapEntryVecU16UsizeKind.Occupied, value: new MapOccupiedEntryVecU16Usize(new ToIdsOfRegions(regions), at) }
      : { kind: MapEntryVecU16UsizeKind.Vacant, value: new MapVacantEntryVecU16Usize(new ToIdsOfRegions(regions), hash, code) };
  let x: usize | null;
  if (x2.kind === MapEntryVecU16UsizeKind.Occupied) {
    const it = x2.value;
    const to = it.map;
    const at6 = it.at;
    const old = aimed<HashMapVecU16Usize>(to).values.room[at6];
    aimed<HashMapVecU16Usize>(to).values.room[at6] = v;
    x = old;
  } else {
    const it = x2.value;
    const to = it.map;
    const hash2: u64 = it.hash;
    aimed<HashMapVecU16Usize>(to).keys.push(it.key);
    aimed<HashMapVecU16Usize>(to).values.push(v);
    placesAdd(aimed<HashMapVecU16Usize>(to).places, hash2);
    x = null;
  }
  regions.regions.push(region);
}

export function regionsByIdMut(regions: Pinned<Regions>, id: Lasting<u16[]>): Pinned<Region> | null {
  let state: u32 = 0;
  state = Math.imul((state ^ id.length) >>> 0, 0x1000193) >>> 0;
  for (const item of id) {
    state = Math.imul((state ^ item) >>> 0, 0x1000193) >>> 0;
  }
  const x: usize | null = placesFind_Fn(regions.ids.places, u64(state), (i: usize): boolean =>
    isSameList<u16>(id, regions.ids.keys.room[i].all(), (x, y) => x === y),
  );
  if (x === null) return null;
  const at = regions.ids.values.room[x];
  return at < regions.regions.length ? regions.regions.room[at] : null;
}

export function regionLookUp(code: Bytes): Pinned<SmallChars> | null {
  "use cold";
  let result: Pinned<Regions> | null;
  try {
    result = onceBoxGetOrInitCachingErr_RegionsFn(LOOK_UP_REGIONS, (): Pinned<Regions> => {
      return pinned(regionsLoad());
    });
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  const all = result;
  let result2: Pinned<Vec<u16>> | ThrownUErrorCode;
  try {
    const all2 = pinned(new Vec<u16>());
    all2.reserve(0 + code.length);
    for (const item of code) {
      all2.push(item);
    }
    result2 = all2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = e;
  }
  const code2 = deferOom_VecU16(result2) ?? pinned(new Vec<u16>());
  let state: u32 = 0;
  state = Math.imul((state ^ code2.length) >>> 0, 0x1000193) >>> 0;
  const all2: Lasting<u16[]> = code2.all();
  for (const item of all2) {
    state = Math.imul((state ^ item) >>> 0, 0x1000193) >>> 0;
  }
  const x: usize | null = placesFind_Fn(all.ids.places, u64(state), (i: usize): boolean =>
    isSameList<u16>(code2.all(), all.ids.keys.room[i].all(), (x, y) => x === y),
  );
  let x2: usize | null;
  if (x !== null) {
    x2 = all.ids.values.room[x];
  } else {
    let state2: u32 = 0;
    state2 = Math.imul((state2 ^ code2.length) >>> 0, 0x1000193) >>> 0;
    const all3: Lasting<u16[]> = code2.all();
    for (const item of all3) {
      state2 = Math.imul((state2 ^ item) >>> 0, 0x1000193) >>> 0;
    }
    const x3: usize | null = placesFind_Fn(all.aliases.places, u64(state2), (i: usize): boolean =>
      isSameList<u16>(code2.all(), all.aliases.keys.room[i].all(), (x, y) => x === y),
    );
    x2 = x3 !== null ? all.aliases.values.room[x3] : null;
  }
  if (x2 === null) return null;
  const index = x2;
  if (!(index < all.regions.length)) return null;
  const region = all.regions.room[index];
  const x3: usize | null = region.successor;
  const current: Pinned<Region> | null = x3 !== null ? (x3 < all.regions.length ? all.regions.room[x3] : null) : region;
  if (current === null) return null;
  let x4: Bytes;
  if (current.id.len <= 4) {
    const value: Bytes = cut(current.id.bytes, 0, current.id.len);
    x4 = value;
  } else {
    x4 = NOTHING;
  }
  const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  smallCharsAddAll(chars2, x4);
  return chars2;
}
