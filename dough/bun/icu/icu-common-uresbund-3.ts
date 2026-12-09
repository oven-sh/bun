// Made by tools/from-rust/bun.sh.
import { bitOf, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { NOTHING, bytesOf, cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, indexOfChar } from "../rust/buf.ts";
import { pinned } from "../rust/vec.ts";
import { saturatingAddU32 } from "../rust/integers.ts";
import { aimed, identityOf } from "../rust/pointers.ts";
import { Records } from "../rust/records.ts";
import { MAX_ITERATIONS } from "./constants.ts";
import { REMEMBER_FROM, RES_PATH_SEPARATOR } from "./constants-2.ts";
import {
  URES_ALIAS,
  URES_MAX_ALIAS_LEVEL,
  URES_TABLE,
  URES_TABLE16,
  URES_TABLE32,
  U_INDEX_OUTOFBOUNDS_ERROR,
  U_INVALID_FORMAT_ERROR,
  U_MISSING_RESOURCE_ERROR,
  U_RESOURCE_TYPE_MISMATCH,
  U_TOO_MANY_ALIASES_ERROR,
} from "./constants-3.ts";
import { AliasWalk } from "./records.ts";
import { HashMapPtrUResourceDataEntryAndU32AndU32ResourceValue, Inherited } from "./records-4.ts";
import { MapEntryPtrUResourceDataEntryAndU32AndU32ResourceValueKind } from "./records-5.ts";
import type { MapEntryPtrUResourceDataEntryAndU32AndU32ResourceValue } from "./records-5.ts";
import {
  MapOccupiedEntryPtrUResourceDataEntryAndU32AndU32R28ea1p,
  MapVacantEntryPtrUResourceDataEntryAndU32AndU32ResourceValue,
} from "./records-6.ts";
import { Opened, OuterWalks } from "./records-7.ts";
import { PlaceKind, ResourceValue } from "./records-8.ts";
import type { Place } from "./records-8.ts";
import { SmallChars } from "./records-9.ts";
import { SuccessorsUResourceDataEntryFn, UResourceBundle, UResourceDataEntry } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { ALL_LOCALES_TABLE } from "./tables.ts";
import { MAY_HAVE_FILES } from "./tables-6.ts";
import { ToTargetsOfOuterWalks } from "./behind.ts";
import { smallCharsAddAll, smallCharsDeref } from "./icu-common-charstr.ts";
import { cstringSplitOnce } from "./icu-common-cstring.ts";
import { placesAdd, placesFind_Fn } from "./model-entry.ts";
import { uResourceDataEntryAsFallback } from "./icu-common-uresbund.ts";
import {
  aliasWalkFindCounterpart,
  aliasWalkNextItem,
  aliasWalkOpen,
  aliasWalkTargetKey,
  appendKeys,
  newAliasWalk,
} from "./icu-common-uresbund-2.ts";
import {
  resFindLastKey,
  resFindResource,
  resGetDataString,
  resourceDataCountItems,
  resourceDataFindKey,
  resourceDataItemByIndex,
  resourceDataKeyByIndex,
  resourceDataTableItemByKey,
} from "./icu-common-uresdata.ts";
import { hashMapDefault_PtrUResourceDataEntryAndU32AndU32ResourceVal3mbpps } from "./model-hashbrown-map.ts";
import { successorsNext_UResourceDataEntryFn } from "./model-core-iter.ts";

export function aliasWalkKeyOfItem(aliasWalk: Pinned<AliasWalk>): Bytes | null {
  "use cold";
  const all = smallCharsDeref(aliasWalk.keys);
  const from = aliasWalk.step[0];
  const to = aliasWalk.step[1];
  let x: Bytes;
  if (from <= to && to <= all.length) {
    const value: Bytes = cut(all, from, to);
    x = value;
  } else {
    x = NOTHING;
  }
  if (x.length === 0) return aliasWalk.counterpartKey;
  return resFindLastKey(aliasWalk.container.entry.data, aliasWalk.container.res, x);
}

/** Becomes the walk of `alias`, the current item, and returns what it was. */
export function aliasWalkEnter(aliasWalk: Pinned<AliasWalk>, alias: ResourceValue): AliasWalk {
  const old = pinned(aliasWalk.moved());
  aliasWalk.become(newAliasWalk(alias, (aliasWalk.depth + 1) >>> 0));
  aliasWalkOpen(aliasWalk);
  if (smallCharsDeref(aliasWalk.keys).length === 0) {
    const path: Bytes = old.hasResolvedItem ? smallCharsDeref(old.keys) : ALL_LOCALES_TABLE;
    const key: Bytes | null = aliasWalkKeyOfItem(old);
    let x: Place;
    if (key !== null) {
      const value: usize | null = indexOfChar(key, 0);
      const to = value !== null ? value : 0;
      let x2: Bytes;
      if (to <= key.length) {
        const value2: Bytes = cut(key, 0, to);
        x2 = value2;
      } else {
        x2 = NOTHING;
      }
      x = { kind: PlaceKind.Keys, value: x2 };
    } else {
      x = { kind: PlaceKind.Unnamed };
    }
    aliasWalkFindCounterpart(aliasWalk, path, x);
  }
  return old.moved();
}

export function outerWalksDefault(): OuterWalks {
  "use inline";
  return new OuterWalks(new Records<AliasWalk>(), 0, hashMapDefault_PtrUResourceDataEntryAndU32AndU32ResourceVal3mbpps());
}

/** Returns the target of `alias`, the current item of `walk`, if it is known. Else `walk` becomes the walk of `alias`. */
export function outerWalksEnter(outerWalks: Pinned<OuterWalks>, walk: Pinned<AliasWalk>, alias: ResourceValue): ResourceValue | null {
  "use cold";
  const k = alias.res;
  const k2 = (walk.depth + 1) >>> 0;
  let state: u32 = 0;
  state = Math.imul((state ^ identityOf(alias.entry)) >>> 0, 0x1000193) >>> 0;
  state = Math.imul((state ^ k) >>> 0, 0x1000193) >>> 0;
  state = Math.imul((state ^ k2) >>> 0, 0x1000193) >>> 0;
  const x: usize | null = placesFind_Fn(outerWalks.targets.places, u64(state), (i: usize): boolean => {
    const pair: [Pinned<UResourceDataEntry> | null, u32, u32] = outerWalks.targets.keys.room[i];
    return alias.entry === pair[0] && k === pair[1] && k2 === pair[2];
  });
  const known: ResourceValue | null = x !== null ? outerWalks.targets.values.room[x] : null;
  if (known === null) {
    outerWalks.walks.push(aliasWalkEnter(walk, alias));
    outerWalks.count = saturatingAddU32(outerWalks.count, 1);
  }
  return known !== null ? known : null;
}

/** Replaces `walk`, which has led to `target`, with the first one that has keys left. */
export function outerWalksLeave(outerWalks: Pinned<OuterWalks>, walk: Pinned<AliasWalk>, target: ResourceValue): void {
  "use cold";
  for (;;) {
    const x: Pinned<AliasWalk> | null | undefined =
      walk.step[1] === smallCharsDeref(walk.keys).length
        ? outerWalks.walks.length > 0
          ? pinned(outerWalks.walks.pop())
          : null
        : undefined;
    const outer2: Pinned<AliasWalk> | null = x !== undefined ? x : null;
    if (outer2 === null) break;
    if (outerWalks.count >= REMEMBER_FROM && !(smallCharsDeref(walk.keys).length === 0)) {
      let result: ResourceValue | null | undefined;
      try {
        const key: [Pinned<UResourceDataEntry> | null, u32, u32] = aliasWalkTargetKey(walk);
        let state: u32 = 0;
        state = Math.imul((state ^ identityOf(key[0])) >>> 0, 0x1000193) >>> 0;
        state = Math.imul((state ^ key[1]) >>> 0, 0x1000193) >>> 0;
        state = Math.imul((state ^ key[2]) >>> 0, 0x1000193) >>> 0;
        const hash: u64 = u64(state);
        const at: usize | null = placesFind_Fn(outerWalks.targets.places, hash, (i: usize): boolean => {
          const pair: [Pinned<UResourceDataEntry> | null, u32, u32] = outerWalks.targets.keys.room[i];
          return pair[0] === key[0] && pair[1] === key[1] && pair[2] === key[2];
        });
        const x3: MapEntryPtrUResourceDataEntryAndU32AndU32ResourceValue =
          at !== null
            ? {
                kind: MapEntryPtrUResourceDataEntryAndU32AndU32ResourceValueKind.Occupied,
                value: new MapOccupiedEntryPtrUResourceDataEntryAndU32AndU32R28ea1p(new ToTargetsOfOuterWalks(outerWalks), at),
              }
            : {
                kind: MapEntryPtrUResourceDataEntryAndU32AndU32ResourceValueKind.Vacant,
                value: new MapVacantEntryPtrUResourceDataEntryAndU32AndU32ResourceValue(new ToTargetsOfOuterWalks(outerWalks), hash, key),
              };
        let x2: ResourceValue | null;
        if (x3.kind === MapEntryPtrUResourceDataEntryAndU32AndU32ResourceValueKind.Occupied) {
          const it = x3.value;
          const to = it.map;
          const at6 = it.at;
          const old = aimed<HashMapPtrUResourceDataEntryAndU32AndU32ResourceValue>(to).values.room[at6];
          aimed<HashMapPtrUResourceDataEntryAndU32AndU32ResourceValue>(to).values.room[at6] = target;
          x2 = old;
        } else {
          const it = x3.value;
          const to = it.map;
          const hash2: u64 = it.hash;
          aimed<HashMapPtrUResourceDataEntryAndU32AndU32ResourceValue>(to).keys.push(it.key);
          aimed<HashMapPtrUResourceDataEntryAndU32AndU32ResourceValue>(to).values.push(target);
          placesAdd(aimed<HashMapPtrUResourceDataEntryAndU32AndU32ResourceValue>(to).places, hash2);
          x2 = null;
        }
        result = x2;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = undefined;
      }
    }
    walk.become(outer2);
  }
}

/** `alias` is at `place` in `container`. ICU4C: uresbund.cpp, getAliasTargetAsResourceBundle */
export function resolveAlias(alias: ResourceValue, container: Pinned<UResourceBundle> | null, place: Place): UResourceBundle {
  const walk = pinned(newAliasWalk(alias, 0));
  aliasWalkOpen(walk);
  if (smallCharsDeref(walk.keys).length === 0) {
    let x: Bytes;
    if (container !== null) {
      const x2: Pinned<SmallChars> | null = container.path;
      x = x2 !== null ? smallCharsDeref(x2) : NOTHING;
    } else {
      x = ALL_LOCALES_TABLE;
    }
    aliasWalkFindCounterpart(walk, x, place);
  }
  let outer: Pinned<OuterWalks> | null = null as Pinned<OuterWalks> | null;
  let path: Pinned<SmallChars> | null = null as Pinned<SmallChars> | null;
  for (;;) {
    let item: ResourceValue = aliasWalkNextItem(walk);
    let holds: boolean = walk.step[1] === smallCharsDeref(walk.keys).length;
    if (holds) {
      const x: Pinned<OuterWalks> | null = outer;
      holds = x === null || x.walks.length === 0;
    }
    const isLast = holds;
    if (item.res >>> 28 === URES_ALIAS) {
      if ((walk.depth + 1) >>> 0 === URES_MAX_ALIAS_LEVEL) throw new ThrownUErrorCode(U_TOO_MANY_ALIASES_ERROR);
      if (isLast) {
        const keys = pinned(aliasWalkEnter(walk, item)).keys;
        let holds2: boolean = path === null;
        if (holds2) {
          const x: usize | null = indexOfChar(smallCharsDeref(keys), RES_PATH_SEPARATOR);
          holds2 = x !== null;
        }
        if (holds2) path = keys;
        continue;
      }
      if (outer === null) outer = pinned(outerWalksDefault());
      const target: ResourceValue | null = outerWalksEnter(outer!, walk, item);
      if (target !== null) {
        item = target as ResourceValue;
      } else {
        continue;
      }
    } else if (isLast) {
      const x: Bytes | null | undefined = MAY_HAVE_FILES.value ? aliasWalkKeyOfItem(walk) : undefined;
      const key: Bytes | null = x !== undefined ? x : null;
      const path2: Pinned<SmallChars> | null = path;
      let x2: Pinned<SmallChars> | null;
      if (path2 === null && smallCharsDeref(walk.keys).length === 0) {
        let x3: Pinned<SmallChars> | null;
        if (key !== null) {
          const value: usize | null = indexOfChar(key, 0);
          const to = value !== null ? value : 0;
          let x4: Bytes;
          if (to <= key.length) {
            const value2: Bytes = cut(key, 0, to);
            x4 = value2;
          } else {
            x4 = NOTHING;
          }
          const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
          smallCharsAddAll(chars2, x4);
          x3 = chars2;
        } else {
          x3 = null;
        }
        x2 = x3;
      } else if (path2 === null) {
        x2 = pinned(walk.keys.moved());
      } else {
        x2 = path2;
      }
      let path3: Pinned<SmallChars> | null = x2;
      const x3: Pinned<SmallChars> | null = path3;
      const count = bitOf(x3 !== null);
      for (let i = 0; i < count; i++) {
        const path4 = x3!;
        appendKeys(path4, ALL_LOCALES_TABLE);
      }
      return newUResourceBundle(item, key, path3);
    }
    const outer3 = outer;
    if (outer3 !== null) outerWalksLeave(outer3, walk, item);
    walk.container = item;
    walk.hasResolvedItem = true as boolean;
  }
}

export function uResourceBundleRoot(entry: Pinned<UResourceDataEntry>, validLocaleEntry: Pinned<UResourceDataEntry>): UResourceBundle {
  const res = entry.data.rootRes;
  return new UResourceBundle(
    new ResourceValue(entry, validLocaleEntry, res),
    null,
    null,
    false,
    0,
    resourceDataCountItems(entry.data, res) ?? 0,
  );
}

/** `resource` is not an alias. */
export function newUResourceBundle(resource: ResourceValue, key: Bytes | null, path: Pinned<SmallChars> | null): UResourceBundle {
  "use inline";
  const x: usize | null = resourceDataCountItems(resource.entry.data, resource.res);
  if (x === null) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  return new UResourceBundle(resource, key, path, false, 0, x);
}

/** Creates the bundle for the item at `keys`, or for its target if it is an alias. */
export function uResourceBundleItem(uResourceBundle: Pinned<UResourceBundle>, item: ResourceValue, keys: Bytes): UResourceBundle {
  if (item.res >>> 28 === URES_ALIAS) {
    return resolveAlias(item, uResourceBundle, { kind: PlaceKind.Keys, value: keys });
  }
  if (MAY_HAVE_FILES.value) return uResourceBundleItemWithKey(uResourceBundle, item, keys);
  return newUResourceBundle(item, null, pinned(uResourceBundlePathWith(uResourceBundle, keys)));
}

export function uResourceBundlePathWith(uResourceBundle: Pinned<UResourceBundle>, keys: Bytes): SmallChars {
  "use inline";
  const path = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  const own = uResourceBundle.path;
  if (own !== null) smallCharsAddAll(path, smallCharsDeref(own));
  appendKeys(path, keys);
  return path.moved();
}

/** The item has a key if `keys` is its key in this table or in the root table of an ancestor. */
export function uResourceBundleItemWithKey(uResourceBundle: Pinned<UResourceBundle>, item: ResourceValue, keys: Bytes): UResourceBundle {
  "use cold";
  const data = item.entry.data;
  const table = data === uResourceBundle.resource.entry.data ? uResourceBundle.resource.res : data.rootRes;
  const x: Bytes | null = resourceDataFindKey(data, table, keys);
  const key: Bytes | null = x !== null && resourceDataTableItemByKey(data, table, keys) === item.res ? x : null;
  return newUResourceBundle(item, key, pinned(uResourceBundlePathWith(uResourceBundle, keys)));
}

export function uResourceBundleStringOfAlias(uResourceBundle: Pinned<UResourceBundle>, alias: ResourceValue, at: Place): Bytes {
  "use noinline";
  const self = pinned(resolveAlias(alias, uResourceBundle, at)).resource;
  const x: Bytes | null = resGetDataString(self.entry.data, self.res);
  if (x === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
  return x;
}

/** Returns `None` if this resource is neither a table nor an array: it is its own only item. */
export function uResourceBundleFindByIndex(uResourceBundle: Pinned<UResourceBundle>, i: usize): ResourceValue | null {
  if (i >= uResourceBundle.size) throw new ThrownUErrorCode(U_MISSING_RESOURCE_ERROR);
  const res: u32 | null = resourceDataItemByIndex(uResourceBundle.resource.entry.data, uResourceBundle.resource.res, i);
  return res !== null ? new ResourceValue(uResourceBundle.resource.entry, uResourceBundle.resource.validLocaleEntry, res) : null;
}

export function uResourceBundleResolveAliasAt(uResourceBundle: Pinned<UResourceBundle>, i: usize, alias: ResourceValue): UResourceBundle {
  "use cold";
  const key: Bytes | null = resourceDataKeyByIndex(uResourceBundle.resource.entry.data, uResourceBundle.resource.res, i);
  let x: Place;
  if (key !== null) {
    const value: usize | null = indexOfChar(key, 0);
    const to = value !== null ? value : 0;
    let x2: Bytes;
    if (to <= key.length) {
      const value2: Bytes = cut(key, 0, to);
      x2 = value2;
    } else {
      x2 = NOTHING;
    }
    x = { kind: PlaceKind.Keys, value: x2 };
  } else {
    x = { kind: PlaceKind.Index, value: i };
  }
  return resolveAlias(alias, uResourceBundle, x);
}

export function uResourceBundleItemWithPath(uResourceBundle: Pinned<UResourceBundle>, i: usize, item: ResourceValue): UResourceBundle {
  "use cold";
  const key: Bytes | null = resourceDataKeyByIndex(uResourceBundle.resource.entry.data, uResourceBundle.resource.res, i);
  let x: Bytes;
  if (key !== null) {
    const value: usize | null = indexOfChar(key, 0);
    const to = value !== null ? value : 0;
    let x2: Bytes;
    if (to <= key.length) {
      const value2: Bytes = cut(key, 0, to);
      x2 = value2;
    } else {
      x2 = NOTHING;
    }
    x = x2;
  } else {
    x = bytesOf(String(i));
  }
  return newUResourceBundle(item, key, pinned(uResourceBundlePathWith(uResourceBundle, x)));
}

export function uResourceBundleCopy(uResourceBundle: Pinned<UResourceBundle>): UResourceBundle {
  "use cold";
  const x: Pinned<SmallChars> | null = uResourceBundle.path;
  let x2: Pinned<SmallChars> | null;
  if (x !== null) {
    const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
    smallCharsAddAll(chars2, smallCharsDeref(x));
    x2 = chars2;
  } else {
    x2 = null;
  }
  return new UResourceBundle(
    uResourceBundle.resource,
    uResourceBundle.key,
    x2,
    uResourceBundle.hasFallback,
    uResourceBundle.next,
    uResourceBundle.size,
  );
}

/** The target of an alias has its own key. */
export function uResourceBundleGetByIndex(uResourceBundle: Pinned<UResourceBundle>, i: usize): UResourceBundle {
  const item: ResourceValue | null = uResourceBundleFindByIndex(uResourceBundle, i);
  if (item === null) return uResourceBundleCopy(uResourceBundle);
  if (item.res >>> 28 === URES_ALIAS) return uResourceBundleResolveAliasAt(uResourceBundle, i, item);
  if (MAY_HAVE_FILES.value) return uResourceBundleItemWithPath(uResourceBundle, i, item);
  return newUResourceBundle(item, resourceDataKeyByIndex(uResourceBundle.resource.entry.data, uResourceBundle.resource.res, i), null);
}

export function uResourceBundleKeyOfItem(uResourceBundle: Pinned<UResourceBundle>, i: usize): Bytes | null {
  "use cold";
  return pinned(uResourceBundleGetByIndex(uResourceBundle, i)).key;
}

/** Returns `None` if the item of a table or an array is not a string. Fails if the target of an alias is not. */
export function uResourceBundleGetDataStringByIndex(uResourceBundle: Pinned<UResourceBundle>, i: usize): Bytes | null {
  const item: ResourceValue | null = uResourceBundleFindByIndex(uResourceBundle, i);
  if (item !== null && item.res >>> 28 === URES_ALIAS) {
    const self = pinned(uResourceBundleResolveAliasAt(uResourceBundle, i, item)).resource;
    const x: Bytes | null = resGetDataString(self.entry.data, self.res);
    if (x === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
    return x;
  }
  if (item !== null) {
    let result: Bytes | null;
    try {
      const x: Bytes | null = resGetDataString(item.entry.data, item.res);
      if (x === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
      result = x;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = null;
    }
    return result;
  }
  const x: Bytes | null = resGetDataString(uResourceBundle.resource.entry.data, uResourceBundle.resource.res);
  if (x === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
  return x;
}

/** Returns the index of the next item and increments it. The increment stays if reading the item fails. */
export function uResourceBundleAdvance(uResourceBundle: Pinned<UResourceBundle>): usize {
  "use inline";
  if (!(uResourceBundle.next < uResourceBundle.size)) throw new ThrownUErrorCode(U_INDEX_OUTOFBOUNDS_ERROR);
  uResourceBundle.next++;
  return uResourceBundle.next - 1;
}

export function uResourceBundleGetNextResource(uResourceBundle: Pinned<UResourceBundle>): UResourceBundle {
  "use inline";
  const i = uResourceBundleAdvance(uResourceBundle);
  return uResourceBundleGetByIndex(uResourceBundle, i);
}

export function uResourceBundleFindByKey(uResourceBundle: Pinned<UResourceBundle>, key: Bytes): ResourceValue {
  const x2 = uResourceBundle.resource.res >>> 28;
  if (!(x2 === URES_TABLE || x2 === URES_TABLE16 || x2 === URES_TABLE32)) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
  const res: u32 | null = resourceDataTableItemByKey(uResourceBundle.resource.entry.data, uResourceBundle.resource.res, key);
  if (res !== null) return new ResourceValue(uResourceBundle.resource.entry, uResourceBundle.resource.validLocaleEntry, res);
  const x: Pinned<UResourceDataEntry> | null = uResourceBundle.resource.entry.parent;
  const first: Pinned<UResourceDataEntry> | null = x !== null && uResourceBundle.hasFallback ? x : null;
  const room = pinned(
    new SuccessorsUResourceDataEntryFn(first, (entry: Pinned<UResourceDataEntry>): Pinned<UResourceDataEntry> | null => {
      const x3: Pinned<UResourceDataEntry> | null = entry.parent;
      return x3 !== null ? x3 : null;
    }),
  );
  let iterator: Pinned<SuccessorsUResourceDataEntryFn> = room;
  let found: ResourceValue | null = null;
  for (;;) {
    const next: Pinned<UResourceDataEntry> | null = successorsNext_UResourceDataEntryFn(iterator);
    if (next === null) break;
    const f = (parent: Pinned<UResourceDataEntry>): ResourceValue | null => {
      const x3: u32 | null = resourceDataTableItemByKey(parent.data, parent.data.rootRes, key);
      if (x3 === null) return null;
      return new ResourceValue(parent, uResourceBundle.resource.validLocaleEntry, x3);
    };
    const x3: ResourceValue | null = f(next);
    if (x3 !== null) {
      found = x3;
      break;
    }
  }
  const result: ResourceValue | null = found;
  if (result === null) throw new ThrownUErrorCode(U_MISSING_RESOURCE_ERROR);
  return result;
}

export function uResourceBundleGetByKey(uResourceBundle: Pinned<UResourceBundle>, key: Bytes): UResourceBundle {
  "use inline";
  return uResourceBundleItem(uResourceBundle, uResourceBundleFindByKey(uResourceBundle, key), key);
}

/** `get_by_key(key)?.get_value()` */
export function uResourceBundleGetValueByKey(uResourceBundle: Pinned<UResourceBundle>, key: Bytes): ResourceValue {
  "use inline";
  const item = uResourceBundleFindByKey(uResourceBundle, key);
  if (item.res >>> 28 === URES_ALIAS) {
    const x = pinned(uResourceBundleItem(uResourceBundle, item, key));
    return x.resource;
  }
  return item;
}

export function uResourceBundleGetDataStringByKey(uResourceBundle: Pinned<UResourceBundle>, key: Bytes): Bytes {
  const item = uResourceBundleFindByKey(uResourceBundle, key);
  const place: Place = { kind: PlaceKind.Keys, value: key } as Place;
  let x: Bytes;
  if (item.res >>> 28 === URES_ALIAS) {
    x = uResourceBundleStringOfAlias(uResourceBundle, item, place);
  } else {
    const x2: Bytes | null = resGetDataString(item.entry.data, item.res);
    if (x2 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
    x = x2;
  }
  return x;
}

/** Joins `path` and `keys`. If an alias led from `orig_path` to a `path` with n more segments, n segments of `keys` are dropped. */
export function createPath(origPath: Bytes, path: Bytes, keys: Bytes): SmallChars {
  let extra: Bytes = path;
  while (origPath.length !== 0 && extra.length !== 0) {
    const next: Bytes = cstringSplitOnce(origPath, RES_PATH_SEPARATOR)[1] ?? NOTHING;
    const next2: Bytes = cstringSplitOnce(extra, RES_PATH_SEPARATOR)[1] ?? NOTHING;
    origPath = next;
    extra = next2;
  }
  while (extra.length !== 0 && keys.length !== 0) {
    const next: Bytes = cstringSplitOnce(extra, RES_PATH_SEPARATOR)[1] ?? NOTHING;
    const next2: Bytes = cstringSplitOnce(keys, RES_PATH_SEPARATOR)[1] ?? NOTHING;
    extra = next;
    keys = next2;
  }
  const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  smallCharsAddAll(chars2, path);
  smallCharsAddAll(chars2, keys);
  return chars2.moved();
}

/** `keys` may be a path like "NumberElements/latn/symbols". ICU4C: uresbund.cpp, ures_getByKeyWithFallback */
export function uResourceBundleGetByKeyWithFallback(uResourceBundle: Pinned<UResourceBundle>, keys: Bytes): UResourceBundle {
  const item: ResourceValue | null = uResourceBundleFindByPath(uResourceBundle, keys);
  if (item !== null) return uResourceBundleItem(uResourceBundle, item, keys);
  return uResourceBundleInheritedItem(uResourceBundle, uResourceBundleFindInParents(uResourceBundle, keys), keys);
}

export function uResourceBundleGetByKeyWithFallbackAndTell(
  uResourceBundle: Pinned<UResourceBundle>,
  keys: Bytes,
): [Pinned<UResourceBundle>, Opened] {
  const item: ResourceValue | null = uResourceBundleFindByPath(uResourceBundle, keys);
  if (item !== null) return [pinned(uResourceBundleItem(uResourceBundle, item, keys)), Opened.Requested];
  const inherited = uResourceBundleFindInParents(uResourceBundle, keys);
  const found = pinned(uResourceBundleInheritedItem(uResourceBundle, inherited, keys));
  return [found, uResourceDataEntryAsFallback(inherited.item.entry)];
}

export function uResourceBundleInheritedItem(uResourceBundle: Pinned<UResourceBundle>, inherited: Inherited, keys: Bytes): UResourceBundle {
  "use inline";
  const item = inherited.item;
  const key = inherited.key;
  let found: Pinned<UResourceBundle>;
  if (item.res >>> 28 === URES_ALIAS) {
    let x: Place;
    if (key !== null) {
      const value: usize | null = indexOfChar(key, 0);
      const to = value !== null ? value : 0;
      let x2: Bytes;
      if (to <= key.length) {
        const value2: Bytes = cut(key, 0, to);
        x2 = value2;
      } else {
        x2 = NOTHING;
      }
      x = { kind: PlaceKind.Keys, value: x2 };
    } else {
      x = { kind: PlaceKind.Unnamed };
    }
    found = pinned(resolveAlias(item, uResourceBundle, x));
  } else {
    found = pinned(newUResourceBundle(item, key, null));
  }
  const path2: Pinned<SmallChars> | null = (inherited.helper ?? uResourceBundle).path;
  let path: Pinned<SmallChars>;
  if (path2 !== null) {
    const x: Pinned<SmallChars> | null = uResourceBundle.path;
    path = pinned(createPath(x !== null ? smallCharsDeref(x) : NOTHING, smallCharsDeref(path2), keys));
  } else {
    done2: {
      if (path2 === null) {
        const x: Pinned<SmallChars> | null = found.path;
        const x2: Bytes | null = cstringSplitOnce(x !== null ? smallCharsDeref(x) : NOTHING, RES_PATH_SEPARATOR)[1];
        if ((x2 ?? NOTHING).length === 0) {
          const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
          smallCharsAddAll(chars2, keys);
          path = chars2;
          break done2;
        }
      }
      const x: Pinned<SmallChars> | null = uResourceBundle.path;
      const x2: Pinned<SmallChars> | null = found.path;
      path = pinned(createPath(x !== null ? smallCharsDeref(x) : NOTHING, x2 !== null ? smallCharsDeref(x2) : NOTHING, keys));
    }
  }
  found.path = path;
  appendKeys(found.path!, ALL_LOCALES_TABLE);
  return found.moved();
}

/** Follows tables only. Returns `None` if this bundle lacks the item. An empty path gives the table itself. */
export function uResourceBundleFindByPath(uResourceBundle: Pinned<UResourceBundle>, keys: Bytes): ResourceValue | null {
  let res: u32 = uResourceBundle.resource.res;
  let rest: Bytes = keys;
  if (!(res >>> 28 === URES_TABLE || res >>> 28 === URES_TABLE16 || res >>> 28 === URES_TABLE32))
    throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
  while (rest.length !== 0) {
    const x: [Bytes, Bytes | null] = cstringSplitOnce(rest, RES_PATH_SEPARATOR);
    const key: Bytes = x[0];
    const after: Bytes | null = x[1];
    const item: u32 | null = resourceDataTableItemByKey(uResourceBundle.resource.entry.data, res, key);
    if (item === null) return null;
    const next: Bytes = after ?? NOTHING;
    res = item as u32;
    rest = next;
  }
  return new ResourceValue(uResourceBundle.resource.entry, uResourceBundle.resource.validLocaleEntry, res);
}

export function uResourceBundleFindInParents(uResourceBundle: Pinned<UResourceBundle>, keys: Bytes): Inherited {
  let entry: Pinned<UResourceDataEntry> = uResourceBundle.resource.entry;
  let helper: Pinned<UResourceBundle> | null = null as Pinned<UResourceBundle> | null;
  let aliases: u32 = 0;
  let didRootOnce: boolean = false as boolean;
  for (;;) {
    const x: Pinned<UResourceDataEntry> | null = entry.parent;
    if (x !== null) {
      entry = x;
    } else {
      if (x === null && didRootOnce) throw new ThrownUErrorCode(U_MISSING_RESOURCE_ERROR);
      didRootOnce = true as boolean;
    }
    const x2: Pinned<SmallChars> | null = uResourceBundle.path;
    const x3: Pinned<SmallChars> | null = (helper ?? uResourceBundle).path;
    const path = pinned(createPath(x2 !== null ? smallCharsDeref(x2) : NOTHING, x3 !== null ? smallCharsDeref(x3) : NOTHING, keys));
    let rest: Bytes = smallCharsDeref(path);
    let container: u32 = entry.data.rootRes;
    let step: Bytes = rest;
    for (;;) {
      const lent = new Ref<Bytes>(rest);
      const result = resFindResource(entry.data, container, lent);
      rest = lent.value;
      if (result === null) break;
      const item: ResourceValue = new ResourceValue(entry, uResourceBundle.resource.validLocaleEntry, result);
      if (rest.length === 0) {
        const x4: Bytes | null | undefined = MAY_HAVE_FILES.value ? resFindLastKey(entry.data, container, step) : undefined;
        const key: Bytes | null = x4 !== undefined ? x4 : null;
        return new Inherited(item, key, helper);
      }
      step = rest;
      if (item.res >>> 28 === URES_ALIAS) {
        aliases = (aliases + 1) >>> 0;
        if (aliases === MAX_ITERATIONS) throw new ThrownUErrorCode(U_TOO_MANY_ALIASES_ERROR);
        helper = pinned(resolveAlias(item, uResourceBundle, { kind: PlaceKind.Unnamed }));
        const target = helper!;
        entry = target.resource.entry;
        container = target.resource.res;
      }
    }
  }
}
