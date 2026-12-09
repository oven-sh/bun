// Made by tools/from-rust/bun.sh.
import { ch, load16, subarray, u64 } from "dough";
import { Ref, unreachable } from "../rust/core.ts";
import { NOTHING, cut, isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, lastIndexOfChar, listed } from "../rust/buf.ts";
import { Vec, pinned } from "../rust/vec.ts";
import {
  U_ILLEGAL_ARGUMENT_ERROR,
  U_MEMORY_ALLOCATION_ERROR,
  U_MISSING_RESOURCE_ERROR,
  U_TOO_MANY_ALIASES_ERROR,
  U_ZERO_ERROR,
} from "./constants-3.ts";
import { ArrayVecU816, CacheKey } from "./records.ts";
import { FoundKind, HashMapCacheKeyUResourceDataEntry } from "./records-4.ts";
import type { Found } from "./records-4.ts";
import { LocidFields, LocidStorageKind } from "./records-5.ts";
import type { LocidStorage } from "./records-5.ts";
import { Opened } from "./records-7.ts";
import { ParentChain, ResourceData } from "./records-8.ts";
import { SmallChars } from "./records-9.ts";
import { Subtag156, SuccessorsUResourceDataEntryFn, UResourceDataEntry } from "./records-10.ts";
import { ThrownFromBytesUntilNulError, ThrownNulError, ThrownU32, ThrownUErrorCode } from "./records-11.ts";
import { BYTES_25_25_ALIAS, BYTES_25_25_PARENT, BYTES_25_25_PARENTISROOT } from "./literals.ts";
import { BYTES_LATN_2, BYTES_NB_20_NN } from "./literals-2.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { DEFAULT_SCRIPTS } from "./tables-3.ts";
import { POOL, ROOT_LOCALE_NAME, SUBTAG_EMPTY_156 } from "./tables-5.ts";
import { DEFAULT_LOCALE, REGIONAL_DEFAULT_SCRIPTS, REMEMBER_MISSING_ROOM, URESBUND_CACHE } from "./tables-6.ts";
import { equalsCacheKey } from "./members.ts";
import { smallCharsAdd, smallCharsDeref } from "./icu-common-charstr.ts";
import { arrayVecExtend_U816, arrayVecPush_U816 } from "./icu-common-arrayvec.ts";
import { findRow_39, findRow_612 } from "./model-bun-icu-common.ts";
import { placesFind_Fn } from "./model-entry.ts";
import { locidNameWithNul } from "./icu-common-locid.ts";
import { initDefaultLocale } from "./icu-common-locid-2.ts";
import { staticMapWithReserved_CacheKeyUResourceDataEntryUResourceDataEntry2awdoq } from "./icu-common-static-map.ts";
import {
  resGetDataString,
  resLoad,
  resourceDataEmpty,
  resourceDataKeyByIndex,
  resourceDataTableItemByKey,
  resourceDataUsePool,
} from "./icu-common-uresdata.ts";
import { fromBytesUntilNul } from "./model-core-ffi.ts";
import { hashMapInsert_CacheKeyUResourceDataEntryBuildHasherDefault30vkqa } from "./model-hashbrown-map.ts";
import { successorsNext_UResourceDataEntryFn } from "./model-core-iter.ts";
import { oneShotHasherWrite } from "./model-bun-wyhash.ts";
import { indexOf } from "./core-string-immutable.ts";
import { newCString_U8s } from "./model-alloc-ffi.ts";

export function newUResourceDataEntry(name: Bytes, tree: Bytes | null, data: Pinned<ResourceData>): Pinned<UResourceDataEntry> {
  "use inline";
  let result: Bytes;
  try {
    result = newCString_U8s(name);
  } catch (e) {
    if (!(e instanceof ThrownNulError)) throw e;
    throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  }
  return pinned(new UResourceDataEntry(result, tree, null, null, data.moved(), U_ZERO_ERROR, false));
}

export function uResourceDataEntryLacksParent(uResourceDataEntry: Pinned<UResourceDataEntry>): boolean {
  "use inline";
  const x: Pinned<UResourceDataEntry> | null = uResourceDataEntry.parent;
  return (
    x === null &&
    !uResourceDataEntry.data.noFallback &&
    !isSame(cut(uResourceDataEntry.name, 0, uResourceDataEntry.name.length - 1), ROOT_LOCALE_NAME)
  );
}

/** Returns the name of a bundle in `%%ALIAS` or `%%Parent`. */
export function uResourceDataEntryLink(uResourceDataEntry: Pinned<UResourceDataEntry>, key: Bytes): Bytes | null {
  if (!uResourceDataEntry.mayHaveLinks) return null;
  const x: u32 | null = resourceDataTableItemByKey(uResourceDataEntry.data, uResourceDataEntry.data.rootRes, key);
  if (x === null) return null;
  const x2: Bytes | null = resGetDataString(uResourceDataEntry.data, x);
  let x3: Bytes | null;
  if (x2 !== null) {
    const to = Math.trunc(x2.length / 2);
    let x4: Bytes;
    if (to > 0) {
      const to2 = to - 1;
      const units: Bytes = x2.subarray(0, to2 * 2);
      x4 = units;
    } else {
      x4 = listed([]);
    }
    x3 = x4;
  } else {
    x3 = null;
  }
  return x3;
}

/** Returns how an item counts that is inherited from this bundle. */
export function uResourceDataEntryAsFallback(uResourceDataEntry: Pinned<UResourceDataEntry>): Opened {
  const to = uResourceDataEntry.name.length - 1;
  const x: Gc<Ref<Gc<Ref<LocidStorage>> | null>> | null = DEFAULT_LOCALE.value;
  let result: Bytes | null;
  try {
    const x3: LocidStorage = x !== null ? x.value!.value : initDefaultLocale();
    let x2: Pinned<LocidFields>;
    if (x3.kind === LocidStorageKind.Constant) {
      const fields = x3.value;
      x2 = fields;
    } else {
      const fields = x3.value;
      x2 = fields;
    }
    result = fromBytesUntilNul(locidNameWithNul(x2.fullName));
  } catch (e) {
    if (!(e instanceof ThrownFromBytesUntilNulError)) throw e;
    result = null;
  }
  let x2: Bytes;
  if (result !== null) {
    const value: Bytes = result as Bytes;
    x2 = value;
  } else {
    x2 = NOTHING;
  }
  if (
    isSame(cut(uResourceDataEntry.name, 0, to), x2) ||
    isSame(cut(uResourceDataEntry.name, 0, uResourceDataEntry.name.length - 1), ROOT_LOCALE_NAME)
  )
    return Opened.Default;
  return Opened.Parent;
}

/** Inserts `entry` unless the cache has its key by now, and returns the cached entry, resolved. */
export function insertEntry(entry: Pinned<UResourceDataEntry>): Pinned<UResourceDataEntry> {
  let result: [Pinned<UResourceDataEntry>, Pinned<UResourceDataEntry> | null] | ThrownUErrorCode;
  try {
    result = staticMapWithReserved_CacheKeyUResourceDataEntryUResourceDataEntry2awdoq(
      URESBUND_CACHE,
      (map: Pinned<HashMapCacheKeyUResourceDataEntry>): [Pinned<UResourceDataEntry>, Pinned<UResourceDataEntry> | null] => {
        let state: u32 = 0;
        const lent = new Ref<u32>(state);
        oneShotHasherWrite(lent, new CacheKey(cut(entry.name, 0, entry.name.length - 1), entry.tree).name);
        state = lent.value;
        const lent2 = new Ref<u32>(state);
        oneShotHasherWrite(lent2, new CacheKey(cut(entry.name, 0, entry.name.length - 1), entry.tree).tree ?? NOTHING);
        state = lent2.value;
        const x2: usize | null = placesFind_Fn(map.places, u64(state), (i: usize): boolean =>
          equalsCacheKey(new CacheKey(cut(entry.name, 0, entry.name.length - 1), entry.tree), map.keys.room[i]),
        );
        if (x2 !== null) {
          const found = map.values.room[x2];
          return [found, entry];
        }
        const key = new CacheKey(cut(entry.name, 0, entry.name.length - 1), entry.tree);
        hashMapInsert_CacheKeyUResourceDataEntryBuildHasherDefault30vkqa(map, key, entry);
        return [entry, null];
      },
    );
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (result instanceof ThrownUErrorCode) throw result;
  const entry2 = result[0];
  return entry2.alias ?? entry2;
}

export function missingEntry(name: Bytes, tree: Bytes | null): Pinned<UResourceDataEntry> {
  "use cold";
  const entry = newUResourceDataEntry(name, tree, pinned(resourceDataEmpty()));
  entry.bogus = U_MISSING_RESOURCE_ERROR;
  return insertEntry(entry);
}

export function uresbundLookUp(name: Bytes, tree: Bytes | null): Found {
  let state: u32 = 0;
  const lent = new Ref<u32>(state);
  oneShotHasherWrite(lent, new CacheKey(name, tree).name);
  state = lent.value;
  const lent2 = new Ref<u32>(state);
  oneShotHasherWrite(lent2, new CacheKey(name, tree).tree ?? NOTHING);
  state = lent2.value;
  const x: usize | null = placesFind_Fn(URESBUND_CACHE.places, u64(state), (i: usize): boolean =>
    equalsCacheKey(new CacheKey(name, tree), URESBUND_CACHE.keys.room[i]),
  );
  if (x !== null) {
    const entry = URESBUND_CACHE.values.room[x];
    return { kind: FoundKind.Cached, value: entry.alias ?? entry };
  }
  let result: Pinned<ResourceData> | ThrownUErrorCode;
  try {
    result = pinned(resLoad(tree, name));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (!(result instanceof ThrownUErrorCode)) {
    const data = result as Pinned<ResourceData>;
    const x2 = newUResourceDataEntry(name, tree, data);
    return { kind: FoundKind.New, value: x2 };
  }
  if (result instanceof ThrownUErrorCode && result.error === 7) throw new ThrownUErrorCode(U_MEMORY_ALLOCATION_ERROR);
  return { kind: FoundKind.Missing };
}

/** Returns the entry for a name that a bundle refers to, which is a placeholder if the file is missing. */
export function initEntry(name: Bytes, tree: Bytes | null, isForPool: boolean): Pinned<UResourceDataEntry> {
  const name2: Bytes = name.length === 0 ? ROOT_LOCALE_NAME : name;
  const x: Found = uresbundLookUp(name2, tree);
  let entry: Pinned<UResourceDataEntry>;
  switch (x.kind) {
    case FoundKind.Cached: {
      const entry2 = x.value;
      entry = entry2;
      break;
    }
    case FoundKind.New: {
      const entry2 = x.value;
      entry = finishEntry(entry2, isForPool);
      break;
    }
    case FoundKind.Missing: {
      entry = missingEntry(name2, tree);
      break;
    }
  }
  if ((entry.bogus as i32) === 0 || (entry.bogus as i32) === 2) return entry;
  const code = entry.bogus as i32;
  throw new ThrownUErrorCode(code);
}

/** Returns a placeholder or `None` for a missing file. Fails only for want of memory. */
export function findEntry(name: Bytes, tree: Bytes | null): Pinned<UResourceDataEntry> | null {
  "use inline";
  const name2: Bytes = name.length === 0 ? ROOT_LOCALE_NAME : name;
  const x: Found = uresbundLookUp(name2, tree);
  switch (x.kind) {
    case FoundKind.Cached: {
      const entry = x.value;
      return entry;
    }
    case FoundKind.New: {
      const entry = x.value;
      const x2 = finishEntry(entry, false);
      return x2;
    }
    case FoundKind.Missing: {
      return rememberMissing(name2, tree);
    }
  }
  unreachable();
}

/** Saves later searches of the file system. JavaScript chooses the names, so their number is limited. */
export function rememberMissing(name: Bytes, tree: Bytes | null): Pinned<UResourceDataEntry> | null {
  "use cold";
  const old = REMEMBER_MISSING_ROOM.value;
  let x: u32 | ThrownU32;
  if (old >= 1) {
    REMEMBER_MISSING_ROOM.value = old - 1;
    x = old;
  } else {
    x = new ThrownU32(old);
  }
  if (!(x instanceof ThrownU32)) {
    const x2 = missingEntry(name, tree);
    return x2;
  }
  return null;
}

/** Caches `entry` and returns it, resolved. ICU4C: uresbund.cpp, init_entry */
export function finishEntry(entry: Pinned<UResourceDataEntry>, isForPool: boolean): Pinned<UResourceDataEntry> {
  "use noinline";
  const alias: Bytes | null = prepareEntry(entry, isForPool);
  if (alias !== null) return followBundleAliases(entry, alias, isForPool);
  return insertEntry(entry);
}

/** Attaches the pool bundle and returns `%%ALIAS`. What a pool bundle leads to cannot use one. */
export function prepareEntry(entry: Pinned<UResourceDataEntry>, isForPool: boolean): Bytes | null {
  "use inline";
  if (entry.data.usesPoolBundle) {
    let attached: true | ThrownUErrorCode;
    if (isForPool || isSame(cut(entry.name, 0, entry.name.length - 1), POOL)) {
      attached = new ThrownUErrorCode(U_TOO_MANY_ALIASES_ERROR);
    } else {
      let result: true | ThrownUErrorCode;
      try {
        const x = initEntry(POOL, entry.tree, true);
        resourceDataUsePool(entry.data, x.data);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      attached = result;
    }
    if (attached instanceof ThrownUErrorCode) {
      const code = attached.error;
      entry.bogus = code;
      return null;
    }
  }
  const firstKey: Bytes | null = resourceDataKeyByIndex(entry.data, entry.data.rootRes, 0);
  let holds: boolean;
  if (firstKey !== null) {
    let x: u8;
    if (0 < firstKey.length) {
      const value = firstKey[0];
      x = value;
    } else {
      x = 0;
    }
    holds = x <= ch("%");
  } else {
    holds = false;
  }
  entry.mayHaveLinks = holds;
  const x: Bytes | null = uResourceDataEntryLink(entry, BYTES_25_25_ALIAS);
  return x !== null && Math.trunc(x.length / 2) !== 0 ? x : null;
}

export function followBundleAliases(entry: Pinned<UResourceDataEntry>, alias: Bytes, isForPool: boolean): Pinned<UResourceDataEntry> {
  "use noinline";
  const tree = entry.tree;
  const pending = pinned(new Vec<Pinned<UResourceDataEntry>>());
  let x: Pinned<UResourceDataEntry> | null;
  outer: for (;;) {
    const name = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
    const to = Math.trunc(alias.length / 2);
    for (let i = 0; i < to; i++) {
      const u = load16(alias, i * 2);
      const at = u >>> 5;
      const item = at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (u & 31))) !== 0 ? u & 255 : 0;
      if (item === 0) break;
      smallCharsAdd(name, item);
    }
    const result: Bytes = smallCharsDeref(name);
    const name2: Bytes = result.length === 0 ? ROOT_LOCALE_NAME : result;
    let holds: boolean = isSame(cut(entry.name, 0, entry.name.length - 1), name2);
    if (!holds) {
      const all: Lasting<Pinned<UResourceDataEntry>[]> = pending.all();
      holds = all.some(x2 => isSame(cut(x2.name, 0, x2.name.length - 1), name2));
    }
    if (holds) {
      entry.bogus = U_TOO_MANY_ALIASES_ERROR;
      x = null;
      break;
    }
    const x2: Found = uresbundLookUp(name2, tree);
    let next: Pinned<UResourceDataEntry>;
    switch (x2.kind) {
      case FoundKind.Cached: {
        const target = x2.value;
        x = target;
        break outer;
      }
      case FoundKind.New: {
        const next2 = x2.value;
        next = next2;
        break;
      }
      case FoundKind.Missing: {
        x = missingEntry(name2, tree);
        break outer;
      }
    }
    isForPool ||= isSame(cut(entry.name, 0, entry.name.length - 1), POOL);
    const nextAlias: Bytes | null = prepareEntry(next, isForPool);
    if (nextAlias !== null) {
      alias = nextAlias as Bytes;
    } else {
      x = insertEntry(next);
      break;
    }
    const old = entry;
    entry = next;
    pending.push(old);
  }
  entry.alias = x;
  const target = insertEntry(entry);
  for (;;) {
    const entry2: Pinned<UResourceDataEntry> | null = pending.length > 0 ? pending.pop() : null;
    if (entry2 === null) break;
    entry2.alias = target;
    insertEntry(entry2);
  }
  return target;
}

/** Of the names without a '_', only the substrings of "nb nn" have their `%%Parent` read. */
export function mayHaveParent(name: Bytes): Bytes | null {
  "use inline";
  return name.length >= 1 && (name[0] === ch("n") || name[0] === ch("b") || name[0] === ch(" ")) && indexOf(BYTES_NB_20_NN, name) !== null
    ? name
    : null;
}

export function loadParents(entry: Pinned<UResourceDataEntry>, choppedName: Bytes | null): void {
  "use cold";
  loadParentsFrom(entry, choppedName !== null ? choppedName : mayHaveParent(cut(entry.name, 0, entry.name.length - 1)));
}

/** Links `entry` up to root, or up to an unusable ancestor. `name` is the parent unless `%%Parent` names one, `None` is root. */
export function loadParentsFrom(entry: Pinned<UResourceDataEntry>, name: Bytes | null): void {
  "use cold";
  const parents = pinned(
    new ParentChain(new Array<Pinned<UResourceDataEntry>>(6).fill(entry), 1, new Vec<Pinned<UResourceDataEntry>>(), entry),
  );
  let result: true | ThrownUErrorCode;
  try {
    if (name !== null) parentChainFindExceptRoot(parents, name);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  let result2: true | ThrownUErrorCode = result;
  let holds: boolean = !(result2 instanceof ThrownUErrorCode);
  if (holds) {
    const x: Pinned<UResourceDataEntry> | null = parents.last.parent;
    holds = x === null;
  }
  if (holds) {
    let result3: true | ThrownUErrorCode;
    try {
      const x = parentChainAdd(parents, ROOT_LOCALE_NAME);
      result3 = true;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result3 = e;
    }
    result2 = result3;
  }
  const all: Lasting<Pinned<UResourceDataEntry>[]> = parentChainChain(parents);
  const count = Math.max(all.length + 1 - 2, 0);
  for (let i = count - 1; i >= 0; i--) {
    const child = all[i];
    const parent = all[i + 1];
    const room = pinned(
      new SuccessorsUResourceDataEntryFn(parent, (entry2: Pinned<UResourceDataEntry>): Pinned<UResourceDataEntry> | null => {
        const x: Pinned<UResourceDataEntry> | null = entry2.parent;
        return x !== null ? x : null;
      }),
    );
    let iterator: Pinned<SuccessorsUResourceDataEntryFn> = room;
    let found: boolean = false;
    for (;;) {
      const next: Pinned<UResourceDataEntry> | null = successorsNext_UResourceDataEntryFn(iterator);
      if (next === null) break;
      if (next === child) {
        found = true;
        break;
      }
    }
    if (!found) {
      if (child.parent === null) {
        child.parent = null as Pinned<UResourceDataEntry> | null;
        child.parent = parent;
      }
    }
  }
  const result3 = result2 as true | ThrownUErrorCode;
  if (result3 instanceof ThrownUErrorCode) throw result3;
}

export function parentChainChain(parentChain: Pinned<ParentChain>): Lasting<Pinned<UResourceDataEntry>[]> {
  "use inline";
  return parentChain.len <= 6 ? subarray(parentChain.inline, 0, parentChain.len) : parentChain.heap.all();
}

export function parentChainFindExceptRoot(parentChain: Pinned<ParentChain>, first: Bytes): void {
  let explicit: Pinned<Subtag156>;
  let name: Bytes;
  name = first;
  for (;;) {
    const x: Pinned<UResourceDataEntry> | null = parentChain.last.parent;
    if (!(
      x === null &&
      !parentChain.last.data.noFallback &&
      !(
        parentChain.last.mayHaveLinks &&
        resourceDataTableItemByKey(parentChain.last.data, parentChain.last.data.rootRes, BYTES_25_25_PARENTISROOT) !== null
      )
    ))
      break;
    const parent: Bytes | null = uResourceDataEntryLink(parentChain.last, BYTES_25_25_PARENT);
    if (parent !== null) {
      const x2 = Math.trunc(parent.length / 2);
      if (x2 >= 1 && x2 <= 156) {
        const to = Math.trunc(parent.length / 2);
        const subtag = pinned(SUBTAG_EMPTY_156.copy());
        const all = subtag.bytes;
        const all2: Pinned<Vec<u8>> = pinned(new Vec<u8>());
        for (let i = 0; i < to; i++) {
          const u = load16(parent, i * 2);
          const at = u >>> 5;
          const item = at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (u & 31))) !== 0 ? u & 255 : 0;
          if (item === 0) break;
          all2.push(item);
        }
        const all3 = all2;
        const all4: Lasting<u8[]> = all3.all();
        const count = Math.min(156, all4.length);
        for (let i = 0; i < count; i++) {
          const byte = all4[i];
          all[i] = byte;
          subtag.len = (subtag.len + 1) & 255;
        }
        explicit = pinned(subtag.copy());
        let x3: Bytes;
        if (explicit.len <= 156) {
          const value: Bytes = cut(explicit.bytes, 0, explicit.len);
          x3 = value;
        } else {
          x3 = NOTHING;
        }
        name = x3;
        if (isSame(name, ROOT_LOCALE_NAME)) break;
      }
    }
    if (!parentChainAdd(parentChain, name)) break;
    const x2: usize | null = lastIndexOfChar(name, ch("_"));
    let x3: Bytes | null;
    if (x2 !== null) {
      let x4: Bytes;
      if (x2 <= name.length) {
        const value: Bytes = cut(name, 0, x2);
        x4 = value;
      } else {
        x4 = NOTHING;
      }
      x3 = x4;
    } else {
      x3 = null;
    }
    const next: Bytes | null = x3 !== null ? x3 : mayHaveParent(name);
    if (next === null) break;
    name = next as Bytes;
  }
}

/** Appends the bundle `name`. Returns `false` and appends nothing if that would close a cycle. */
export function parentChainAdd(parentChain: Pinned<ParentChain>, name: Bytes): boolean {
  const parent = initEntry(name, parentChain.last.tree, false);
  let iterator: Pinned<SuccessorsUResourceDataEntryFn> = pinned(
    new SuccessorsUResourceDataEntryFn(parent, (entry: Pinned<UResourceDataEntry>): Pinned<UResourceDataEntry> | null => {
      const x: Pinned<UResourceDataEntry> | null = entry.parent;
      return x !== null ? x : null;
    }),
  );
  let sum: Pinned<UResourceDataEntry> = parent;
  for (;;) {
    const next: Pinned<UResourceDataEntry> | null = successorsNext_UResourceDataEntryFn(iterator);
    if (next === null) break;
    sum = next;
  }
  const all: Lasting<Pinned<UResourceDataEntry>[]> = parentChainChain(parentChain);
  if (all.some(x => x === sum)) return false;
  const at = parentChain.len;
  if (at < 6) {
    parentChain.inline[at] = parent;
  } else {
    const inline: Lasting<Pinned<UResourceDataEntry>[]> = parentChain.len <= 6 ? subarray(parentChain.inline, 0, parentChain.len) : [];
    parentChain.heap.add(inline);
    parentChain.heap.push(parent);
  }
  parentChain.len = parentChain.len + 1;
  parentChain.last = parent;
  return true;
}

export function getDefaultScript(language: Bytes, region: Bytes): Bytes {
  let ofRegion: Bytes | null;
  if (region.length === 0) {
    ofRegion = null;
  } else {
    const to = Math.trunc(REGIONAL_DEFAULT_SCRIPTS.length / 12);
    const new_ = pinned(new ArrayVecU816(new Uint8Array(16), 0));
    arrayVecExtend_U816(new_, language);
    const name = pinned(new_.copy());
    arrayVecPush_U816(name, ch("_"));
    arrayVecExtend_U816(name, region);
    let x: Bytes;
    if (name.length <= 16) {
      const value: Bytes = cut(name.units, 0, name.length);
      x = value;
    } else {
      x = NOTHING;
    }
    ofRegion = findRow_612(REGIONAL_DEFAULT_SCRIPTS.subarray(0, to * 12), x);
  }
  const x: Bytes | null = ofRegion !== null ? ofRegion : findRow_39(DEFAULT_SCRIPTS, language);
  return x ?? BYTES_LATN_2;
}
