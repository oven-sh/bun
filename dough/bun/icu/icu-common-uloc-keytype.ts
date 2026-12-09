// Made by tools/from-rust/bun.sh.
import { bitOf, ch, int, load16, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { ThrownUsize } from "../rust/lists.ts";
import { NOTHING, isSame, isText, lower } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, listed, orderOfBytes } from "../rust/buf.ts";
import { Vec, pinned, roomy, searchBy, sortPart } from "../rust/vec.ts";
import { roomyRecords } from "../rust/records.ts";
import { U_RESOURCE_TYPE_MISMATCH } from "./constants-3.ts";
import { CharstrSpan } from "./records-2.ts";
import { HashMapU8sUsize, KeyTypeData } from "./records-4.ts";
import { MapEntryU8sUsizeKind } from "./records-5.ts";
import type { MapEntryU8sUsize } from "./records-5.ts";
import { MapOccupiedEntryU8sUsize, MapVacantEntryU8sUsize } from "./records-6.ts";
import { NameMap } from "./records-7.ts";
import { SmallChars } from "./records-9.ts";
import { UResourceBundle, UlocKeytypeNameKind, UlocKeytypeNames } from "./records-10.ts";
import type { UlocKeytypeName } from "./records-10.ts";
import { ThrownFromBytesUntilNulError, ThrownUErrorCode } from "./records-11.ts";
import { BYTES_BCPTYPEALIAS, BYTES_KEYMAP, BYTES_KEYTYPEDATA } from "./literals.ts";
import { BYTES_TYPEALIAS, BYTES_TYPEMAP } from "./literals-2.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { BCP, LEGACY } from "./tables-5.ts";
import { DATA_DATA } from "./tables-6.ts";
import { charStringsAdd, charStringsGet, charStringsGetCStr, smallCharsAdd, smallCharsDeref } from "./icu-common-charstr.ts";
import { placesAdd, placesFind_Fn } from "./model-entry.ts";
import { onceBoxGetOrInitCachingErr_KeyTypeDataFn } from "./icu-common-umutex.ts";
import { entryOpenDirect } from "./icu-common-uresbund-2.ts";
import { uResourceBundleGetByKey, uResourceBundleGetNextResource, uResourceBundleRoot } from "./icu-common-uresbund-3.ts";
import { resGetDataString } from "./icu-common-uresdata.ts";
import { fromBytesUntilNul } from "./model-core-ffi.ts";
import { hashMapDefault_U8sUsizeBuildHasherDefaultOneShotHasher } from "./model-hashbrown-map.ts";
import { oneShotHasherWrite } from "./model-bun-wyhash.ts";

export function nameMapTryWithCapacity(entries: usize): NameMap {
  "use inline";
  const index = pinned(roomy<[CharstrSpan, u32]>(entries));
  const strings = pinned(new Buf());
  return new NameMap(roomy<UlocKeytypeNames>(entries), index.moved(), strings.moved());
}

export function nameMapAddName(nameMap: Pinned<NameMap>, name: Bytes, entry: usize): void {
  const lower2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  for (const item of name) {
    const item2 = lower(item);
    smallCharsAdd(lower2, item2);
  }
  nameMap.index.push([charStringsAdd(nameMap.strings, smallCharsDeref(lower2)), entry >>> 0]);
}

/** Adds an entry. `legacy` is `name_from_key(key)`. Call `sorted` before `find`. */
export function nameMapPush(nameMap: Pinned<NameMap>, key: Bytes, legacy: Bytes, bcp: Bytes | null): void {
  nameMapAddName(nameMap, legacy, nameMap.entries.length);
  const legacy2: UlocKeytypeName = isSame(legacy, key)
    ? { kind: UlocKeytypeNameKind.Key, value: key }
    : { kind: UlocKeytypeNameKind.Converted, value: charStringsAdd(nameMap.strings, legacy) };
  let names: UlocKeytypeNames = new UlocKeytypeNames(legacy2, legacy2);
  if (bcp !== null) {
    nameMapAddName(nameMap, bcp, nameMap.entries.length);
    const next: UlocKeytypeName = { kind: UlocKeytypeNameKind.Converted, value: charStringsAdd(nameMap.strings, bcp) } as UlocKeytypeName;
    names = names.withBcp(next);
  }
  nameMap.entries.push(names);
}

/** Sorts the index, and keeps the last entry of each name. */
export function nameMapSorted(nameMap: Pinned<NameMap>): NameMap {
  const name = (entry: [CharstrSpan, u32]): Bytes => charStringsGet(nameMap.strings, entry[0]);
  sortPart(nameMap.index.room, 0, nameMap.index.length, (x, y) => {
    const x4 = orderOfBytes(name(x), name(y));
    const x2 = y[1];
    const x3 = x[1];
    return x4 !== 0 ? x4 : x2 < x3 ? -1 : bitOf(x2 > x3);
  });
  const list = nameMap.index;
  list.dedupAt((i, k) => {
    const all: Bytes = name(list.room[i]);
    const all2: Bytes = name(list.room[k]);
    return isSame(all, all2);
  });
  return nameMap.moved();
}

/** Returns the index of the entry. */
export function nameMapFind(nameMap: Pinned<NameMap>, name: Bytes): usize | null {
  const lower2 = (): Bytes => {
    const all = pinned(new Buf());
    all.reserve(0 + name.length);
    for (const item of name) {
      all.push(lower(item));
    }
    return all.bytes();
  };
  const result = searchBy(nameMap.index.all(), (given: [CharstrSpan, u32]): int => {
    const known = given[0];
    const all = charStringsGet(nameMap.strings, known);
    const all2 = pinned(new Buf());
    all2.reserve(0 + all.length);
    for (const item of all) {
      all2.push(item);
    }
    const left: Bytes = lower2();
    const all3 = pinned(new Buf());
    all3.reserve(0 + left.length);
    for (const item of left) {
      all3.push(item);
    }
    return orderOfBytes(all2.bytes(), all3.bytes());
  });
  if (!!(result instanceof ThrownUsize)) return null;
  let x: usize | null;
  if (result < nameMap.index.length) {
    const x2 = nameMap.index.room[result];
    x = x2[1];
  } else {
    x = null;
  }
  return x;
}

export function nameMapGetName(nameMap: Pinned<NameMap>, name: Bytes, select: (a: UlocKeytypeNames) => UlocKeytypeName): Bytes | null {
  const x: usize | null = nameMapFind(nameMap, name);
  if (x === null) return null;
  let x2: Bytes | null;
  if (x < nameMap.entries.length) {
    const x4: UlocKeytypeName = select(nameMap.entries.room[x]);
    let x3: Bytes;
    if (x4.kind === UlocKeytypeNameKind.Key) {
      const key: Bytes = x4.value;
      x3 = key;
    } else {
      const span = x4.value;
      x3 = charStringsGetCStr(nameMap.strings, span);
    }
    x2 = x3;
  } else {
    x2 = null;
  }
  return x2;
}

export function keyTypeDataTypesOf(keyTypeData: KeyTypeData, key: Bytes): Pinned<NameMap> | null {
  "use inline";
  const x: usize | null = nameMapFind(keyTypeData.keys, key);
  if (x === null) return null;
  return x < keyTypeData.types.length ? keyTypeData.types.room[x] : null;
}

/** Returns `None` for the empty string, which stands for the legacy name. */
export function bcpNameOf(entry: Pinned<UResourceBundle>): Pinned<SmallChars> | null {
  const x: Bytes | null = resGetDataString(entry.resource.entry.data, entry.resource.res);
  if (x === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
  const to = Math.trunc(x.length / 2);
  let x2: Bytes;
  if (to > 0) {
    const to2 = to - 1;
    const units: Bytes = x.subarray(0, to2 * 2);
    x2 = units;
  } else {
    x2 = listed([]);
  }
  const text: Bytes = x2;
  let x3: Pinned<SmallChars> | null;
  if (Math.trunc(text.length / 2) !== 0) {
    const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
    const to2 = Math.trunc(text.length / 2);
    for (let i = 0; i < to2; i++) {
      const u = load16(text, i * 2);
      const at = u >>> 5;
      const item = at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (u & 31))) !== 0 ? u & 255 : 0;
      if (item === 0) break;
      smallCharsAdd(chars2, item);
    }
    x3 = chars2;
  } else {
    x3 = null;
  }
  return x3;
}

/** Maps each alias to the last type whose name is the alias target. */
export function addAliases(
  types: Pinned<NameMap>,
  select: (a: UlocKeytypeNames) => UlocKeytypeName,
  aliases: Pinned<UResourceBundle>,
  isZone: boolean,
): void {
  const lastEntry: Gc<Ref<HashMapU8sUsize>> = new Ref<HashMapU8sUsize>(hashMapDefault_U8sUsizeBuildHasherDefaultOneShotHasher());
  const all: Lasting<UlocKeytypeNames[]> = types.entries.all();
  for (let entry = 0; entry < all.length; entry++) {
    const names = all[entry];
    const x2: UlocKeytypeName = select(names);
    let x: Bytes;
    if (x2.kind === UlocKeytypeNameKind.Key) {
      const key: Bytes = x2.value;
      x = key;
    } else {
      const span = x2.value;
      x = charStringsGetCStr(types.strings, span);
    }
    const x3: Bytes = x;
    let state: u32 = 0;
    state = Math.imul((state ^ x3.length) >>> 0, 0x1000193) >>> 0;
    const lent = new Ref<u32>(state);
    oneShotHasherWrite(lent, x3);
    state = lent.value;
    const hash: u64 = u64(state);
    const at: usize | null = placesFind_Fn(lastEntry.value.places, hash, (i: usize): boolean => isSame(lastEntry.value.keys.room[i], x3));
    const x5: MapEntryU8sUsize =
      at !== null
        ? { kind: MapEntryU8sUsizeKind.Occupied, value: new MapOccupiedEntryU8sUsize(lastEntry, at) }
        : { kind: MapEntryU8sUsizeKind.Vacant, value: new MapVacantEntryU8sUsize(lastEntry, hash, x3) };
    let x4: usize | null;
    if (x5.kind === MapEntryU8sUsizeKind.Occupied) {
      const it = x5.value;
      const to = it.map;
      const at6 = it.at;
      const old = to.value.values.room[at6];
      to.value.values.room[at6] = entry as usize;
      x4 = old;
    } else {
      const it = x5.value;
      const to = it.map;
      const hash2: u64 = it.hash;
      to.value.keys.push(it.key);
      to.value.values.push(entry);
      placesAdd(to.value.places, hash2);
      x4 = null;
    }
  }
  const found = pinned(new Vec<[Bytes, usize]>());
  while (lastEntry.value.keys.length !== 0 && aliases.next < aliases.size) {
    const alias = pinned(uResourceBundleGetNextResource(aliases));
    const x: Bytes | null = resGetDataString(alias.resource.entry.data, alias.resource.res);
    if (x === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
    const to = Math.trunc(x.length / 2);
    let x2: Bytes;
    if (to > 0) {
      const to2 = to - 1;
      const units: Bytes = x.subarray(0, to2 * 2);
      x2 = units;
    } else {
      x2 = listed([]);
    }
    const target: Bytes = x2 as Bytes;
    const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
    const to2 = Math.trunc(target.length / 2);
    for (let i = 0; i < to2; i++) {
      const u = load16(target, i * 2);
      const at = u >>> 5;
      const item = at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (u & 31))) !== 0 ? u & 255 : 0;
      if (item === 0) break;
      smallCharsAdd(chars2, item);
    }
    if (smallCharsDeref(chars2).length === Math.trunc(target.length / 2)) {
      const result: Bytes = smallCharsDeref(chars2);
      let state: u32 = 0;
      state = Math.imul((state ^ result.length) >>> 0, 0x1000193) >>> 0;
      const lent = new Ref<u32>(state);
      oneShotHasherWrite(lent, result);
      state = lent.value;
      const x3: usize | null = placesFind_Fn(lastEntry.value.places, u64(state), (i: usize): boolean =>
        isSame(result, lastEntry.value.keys.room[i]),
      );
      if (x3 !== null) {
        const entry = lastEntry.value.values.room[x3];
        const x4: Bytes | null = alias.key;
        let x5: Bytes;
        if (x4 !== null) {
          let result2: Bytes | null;
          try {
            result2 = fromBytesUntilNul(x4);
          } catch (e) {
            if (!(e instanceof ThrownFromBytesUntilNulError)) throw e;
            result2 = null;
          }
          let x6: Bytes;
          if (result2 !== null) {
            const value: Bytes = result2 as Bytes;
            x6 = value;
          } else {
            x6 = NOTHING;
          }
          x5 = x6;
        } else {
          x5 = NOTHING;
        }
        found.push([x5, entry]);
      }
    }
  }
  const all2: Lasting<[Bytes, usize][]> = found.all();
  for (const item of all2) {
    const alias = item[0];
    const entry = item[1];
    const name = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
    for (const item2 of alias) {
      const item3 = isZone && item2 === ch(":") ? ch("/") : item2;
      smallCharsAdd(name, item3);
    }
    nameMapAddName(types, smallCharsDeref(name), entry);
  }
}

export function ulocKeytypeLoad(): KeyTypeData {
  const x = entryOpenDirect(null, BYTES_KEYTYPEDATA);
  const data = pinned(uResourceBundleRoot(x, x));
  const keyMap = pinned(uResourceBundleGetByKey(data, BYTES_KEYMAP));
  const typeMap2 = pinned(uResourceBundleGetByKey(data, BYTES_TYPEMAP));
  let result: Pinned<UResourceBundle> | null;
  try {
    result = pinned(uResourceBundleGetByKey(data, BYTES_TYPEALIAS));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  let result2: Pinned<UResourceBundle> | null;
  try {
    result2 = pinned(uResourceBundleGetByKey(data, BYTES_BCPTYPEALIAS));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = null;
  }
  const aliasesOf = (table: Pinned<UResourceBundle> | null, key: Bytes): Pinned<UResourceBundle> | null => {
    let result3: Pinned<UResourceBundle> | null;
    try {
      if (table === null) return null;
      result3 = pinned(uResourceBundleGetByKey(table, key));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result3 = null;
    }
    const result32: Pinned<UResourceBundle> | null = result3;
    return result32;
  };
  const keys = pinned(nameMapTryWithCapacity(keyMap.size));
  const typesOfKeys = pinned(roomyRecords<NameMap>(keyMap.size));
  while (keyMap.next < keyMap.size) {
    const entry = pinned(uResourceBundleGetNextResource(keyMap));
    const x2: Bytes | null = entry.key;
    let x3: Bytes;
    if (x2 !== null) {
      let result3: Bytes | null;
      try {
        result3 = fromBytesUntilNul(x2);
      } catch (e) {
        if (!(e instanceof ThrownFromBytesUntilNulError)) throw e;
        result3 = null;
      }
      const result32: Bytes | null = result3;
      let x4: Bytes;
      if (result32 !== null) {
        const value: Bytes = result32 as Bytes;
        x4 = value;
      } else {
        x4 = NOTHING;
      }
      x3 = x4;
    } else {
      x3 = NOTHING;
    }
    const bcp: Pinned<SmallChars> | null = bcpNameOf(entry);
    const legacy = x3;
    const isZone = isText(legacy, "timezone");
    const typesOfKey = pinned(uResourceBundleGetByKey(typeMap2, legacy));
    const types = pinned(nameMapTryWithCapacity(typesOfKey.size));
    while (typesOfKey.next < typesOfKey.size) {
      const entry2 = pinned(uResourceBundleGetNextResource(typesOfKey));
      const x4: Bytes | null = entry2.key;
      let x5: Bytes;
      if (x4 !== null) {
        let result3: Bytes | null;
        try {
          result3 = fromBytesUntilNul(x4);
        } catch (e) {
          if (!(e instanceof ThrownFromBytesUntilNulError)) throw e;
          result3 = null;
        }
        const result32: Bytes | null = result3;
        let x6: Bytes;
        if (result32 !== null) {
          const value: Bytes = result32 as Bytes;
          x6 = value;
        } else {
          x6 = NOTHING;
        }
        x5 = x6;
      } else {
        x5 = NOTHING;
      }
      if (!(isText(x5, "CODEPOINTS") || isText(x5, "REORDER_CODE") || isText(x5, "RG_KEY_VALUE"))) {
        const bcp2: Pinned<SmallChars> | null = bcpNameOf(entry2);
        const name = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
        for (const item of x5) {
          const item2 = isZone && item === ch(":") ? ch("/") : item;
          smallCharsAdd(name, item2);
        }
        nameMapPush(types, x5, smallCharsDeref(name), bcp2 !== null ? smallCharsDeref(bcp2) : null);
      }
    }
    const aliases: Pinned<UResourceBundle> | null = aliasesOf(result, legacy);
    if (aliases !== null) addAliases(types, LEGACY, aliases, isZone);
    const aliases2: Pinned<UResourceBundle> | null = aliasesOf(result2, bcp !== null ? smallCharsDeref(bcp) : legacy);
    if (aliases2 !== null) addAliases(types, BCP, aliases2, false);
    nameMapPush(keys, x3, legacy, bcp !== null ? smallCharsDeref(bcp) : null);
    typesOfKeys.push(nameMapSorted(types));
  }
  return new KeyTypeData(pinned(nameMapSorted(keys)), typesOfKeys);
}

export function ulocimpToBcpKey(name: Bytes): Bytes | null {
  "use inline";
  let result: KeyTypeData | null;
  try {
    result = onceBoxGetOrInitCachingErr_KeyTypeDataFn(DATA_DATA, ulocKeytypeLoad);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  return nameMapGetName(result.keys, name, BCP);
}

export function ulocimpToLegacyKey(name: Bytes): Bytes | null {
  "use inline";
  let result: KeyTypeData | null;
  try {
    result = onceBoxGetOrInitCachingErr_KeyTypeDataFn(DATA_DATA, ulocKeytypeLoad);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  return nameMapGetName(result.keys, name, LEGACY);
}

export function ulocimpToBcpType(key: Bytes, name: Bytes): Bytes | null {
  let result: KeyTypeData | null;
  try {
    result = onceBoxGetOrInitCachingErr_KeyTypeDataFn(DATA_DATA, ulocKeytypeLoad);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  const x: Pinned<NameMap> | null = keyTypeDataTypesOf(result, key);
  if (x === null) return null;
  return nameMapGetName(x, name, BCP);
}

export function ulocimpToLegacyType(key: Bytes, name: Bytes): Bytes | null {
  let result: KeyTypeData | null;
  try {
    result = onceBoxGetOrInitCachingErr_KeyTypeDataFn(DATA_DATA, ulocKeytypeLoad);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  const x: Pinned<NameMap> | null = keyTypeDataTypesOf(result, key);
  if (x === null) return null;
  return nameMapGetName(x, name, LEGACY);
}
