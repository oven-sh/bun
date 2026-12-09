// Made by tools/from-rust/bun.sh.
import { load16, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { NOTHING, cut, isSame, isText, lower, startsWith } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, listed } from "../rust/buf.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { untilNul } from "../rust/pointers.ts";
import { eqIgnoreAsciiCase } from "../rust/formatting.ts";
import { STRING_LIMIT } from "./constants-2.ts";
import { URES_BINARY, U_ILLEGAL_ARGUMENT_ERROR, U_RESOURCE_TYPE_MISMATCH } from "./constants-3.ts";
import { DynTextSink } from "./abstract.ts";
import { CollationTailoring } from "./records-2.ts";
import { KeywordValues } from "./records-4.ts";
import { Loader, LocidFields, LocidStorageKind, MapEntryVecU8ResultArcCollationTailoringUErrorCodeKind } from "./records-5.ts";
import type { LocidStorage, MapEntryVecU8ResultArcCollationTailoringUErrorCode } from "./records-5.ts";
import {
  MapOccupiedEntryVecU8ResultArcCollationTailoringUErrorCode,
  MapVacantEntryVecU8ResultArcCollationTailoringUErrorCode,
} from "./records-6.ts";
import { Opened } from "./records-7.ts";
import { SmallChars } from "./records-9.ts";
import { Subtag15, UResOpenType, UResourceBundle } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_0, BYTES_25_25_COLLATIONBIN, BYTES_DEFAULT } from "./literals.ts";
import { BYTES_SEQUENCE } from "./literals-2.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { COLLATION, COLLATIONS, SEARCH, STANDARD, U_ICUDATA_COLL } from "./tables-3.ts";
import { LOAD_TAILORING_ROOT, ROOT_LOCALE_NAME, SUBTAG_EMPTY_15 } from "./tables-5.ts";
import { BOGUS, CACHED_CACHE } from "./tables-6.ts";
import { SmallCharsAsTextSink } from "./behind.ts";
import { equalsSubtag15 } from "./members.ts";
import { cstringSplitOnce } from "./icu-common-cstring.ts";
import { loadRoot, readTailoring } from "./icu-i18n-collationdatareader.ts";
import { placesAdd, placesClear, placesFind_Fn } from "./model-entry.ts";
import { onceBoxGetOrInitCachingErr_ArcCollationTailoringFn } from "./icu-common-umutex.ts";
import { ulocimpGetKeywordValueTo } from "./icu-common-uloc-2.ts";
import { localeGetBaseName, localeGetName, localeInit, localeSetKeywordValue, locidNameWithNul } from "./icu-common-locid.ts";
import { openWithType } from "./icu-common-uresbund-2.ts";
import {
  uResourceBundleGetByKey,
  uResourceBundleGetByKeyWithFallback,
  uResourceBundleGetDataStringByKey,
} from "./icu-common-uresbund-3.ts";
import { resGetDataString } from "./icu-common-uresdata.ts";
import { resourceValuePayload } from "./icu-common-uresdata-2.ts";
import { oneShotHasherWrite } from "./model-bun-wyhash.ts";

/** Returns the invariant prefix of `default`, or "standard" if it is missing or its length is out of range. */
export function defaultType(collations: Pinned<UResourceBundle>): Subtag15 {
  let result: Bytes | ThrownUErrorCode;
  try {
    const x = pinned(uResourceBundleGetByKeyWithFallback(collations, BYTES_DEFAULT));
    const x2: Bytes | null = resGetDataString(x.resource.entry.data, x.resource.res);
    if (x2 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
    const to = Math.trunc(x2.length / 2);
    let x3: Bytes;
    if (to > 0) {
      const to2 = to - 1;
      const units: Bytes = x2.subarray(0, to2 * 2);
      x3 = units;
    } else {
      x3 = listed([]);
    }
    result = x3;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (!(result instanceof ThrownUErrorCode)) {
    const name: Bytes = result as Bytes;
    const x = Math.trunc(name.length / 2);
    if (x >= 1 && x <= 15) {
      const to = Math.trunc(name.length / 2);
      const subtag = pinned(SUBTAG_EMPTY_15.copy());
      const all = subtag.bytes;
      const all2: Pinned<Vec<u8>> = pinned(new Vec<u8>());
      for (let i = 0; i < to; i++) {
        const u = load16(name, i * 2);
        const at = u >>> 5;
        const item = at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (u & 31))) !== 0 ? u & 255 : 0;
        if (item === 0) break;
        all2.push(item);
      }
      const all3 = all2;
      const all4: Lasting<u8[]> = all3.all();
      const count = Math.min(15, all4.length);
      for (let i = 0; i < count; i++) {
        const byte = all4[i];
        all[i] = byte;
        subtag.len = (subtag.len + 1) & 255;
      }
      return subtag.copy();
    }
  }
  const subtag = pinned(SUBTAG_EMPTY_15.copy());
  const all = subtag.bytes;
  const count = Math.min(15, STANDARD.length);
  for (let i = 0; i < count; i++) {
    const byte = STANDARD[i];
    all[i] = byte;
    subtag.len = (subtag.len + 1) & 255;
  }
  return subtag.copy();
}

export function loadTailoring(locale: LocidStorage): Pinned<CollationTailoring> {
  const root = onceBoxGetOrInitCachingErr_ArcCollationTailoringFn(LOAD_TAILORING_ROOT, (): Pinned<CollationTailoring> =>
    pinned(loadRoot()),
  );
  const x2: Bytes = localeGetName(locale);
  if (x2.length === 0 || isText(x2, "root")) return root;
  const self = pinned(newLoader(root, locale));
  const key: LocidStorage = self.locale;
  const result: Bytes = localeGetName(key);
  let state: u32 = 0;
  const all = result.length === 0 ? BYTES_0 : result;
  state = Math.imul((state ^ all.length) >>> 0, 0x1000193) >>> 0;
  const lent = new Ref<u32>(state);
  oneShotHasherWrite(lent, all);
  state = lent.value;
  const x3: usize | null = placesFind_Fn(CACHED_CACHE.value.places, u64(state), (i: usize): boolean =>
    isSame(result.length === 0 ? BYTES_0 : result, CACHED_CACHE.value.keys.room[i].bytes()),
  );
  let x4: Pinned<CollationTailoring>;
  if (x3 !== null) {
    const result2 = CACHED_CACHE.value.values.room[x3];
    if (result2 instanceof ThrownUErrorCode) throw result2;
    x4 = result2;
  } else {
    let result2: Pinned<CollationTailoring> | ThrownUErrorCode;
    try {
      result2 = loaderLoadFromLocale(self);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = e;
    }
    if (CACHED_CACHE.value.keys.length >= 1000) {
      placesClear(CACHED_CACHE.value.places);
      CACHED_CACHE.value.keys.length = 0;
      CACHED_CACHE.value.values.length = 0;
    }
    const key2 = pinned(Buf.of(result.length === 0 ? BYTES_0 : result));
    let state2: u32 = 0;
    state2 = Math.imul((state2 ^ key2.length) >>> 0, 0x1000193) >>> 0;
    const lent2 = new Ref<u32>(state2);
    oneShotHasherWrite(lent2, key2.bytes());
    state2 = lent2.value;
    const hash: u64 = u64(state2);
    const at: usize | null = placesFind_Fn(CACHED_CACHE.value.places, hash, (i: usize): boolean =>
      isSame(CACHED_CACHE.value.keys.room[i].bytes(), key2.bytes()),
    );
    const x7: MapEntryVecU8ResultArcCollationTailoringUErrorCode =
      at !== null
        ? {
            kind: MapEntryVecU8ResultArcCollationTailoringUErrorCodeKind.Occupied,
            value: new MapOccupiedEntryVecU8ResultArcCollationTailoringUErrorCode(CACHED_CACHE, at),
          }
        : {
            kind: MapEntryVecU8ResultArcCollationTailoringUErrorCodeKind.Vacant,
            value: new MapVacantEntryVecU8ResultArcCollationTailoringUErrorCode(CACHED_CACHE, hash, key2),
          };
    let x6: Pinned<CollationTailoring> | ThrownUErrorCode | null;
    if (x7.kind === MapEntryVecU8ResultArcCollationTailoringUErrorCodeKind.Occupied) {
      const it = x7.value;
      let result3: Pinned<CollationTailoring> | ThrownUErrorCode;
      try {
        const to = it.map;
        const at6 = it.at;
        const old = to.value.values.room[at6];
        to.value.values.room[at6] = result2;
        result3 = old;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result3 = e;
      }
      x6 = result3;
    } else {
      const it = x7.value;
      const to = it.map;
      const hash2: u64 = it.hash;
      to.value.keys.push(it.key);
      to.value.values.push(result2);
      placesAdd(to.value.places, hash2);
      x6 = null;
    }
    if (result2 instanceof ThrownUErrorCode) throw result2;
    x4 = result2;
  }
  return x4;
}

export function newLoader(root: Pinned<CollationTailoring>, requested: LocidStorage): Loader {
  let locale: LocidStorage = requested;
  let collationType: Pinned<Subtag15> = pinned(SUBTAG_EMPTY_15.copy());
  if (localeGetName(requested).length !== localeGetBaseName(requested).length) {
    const localeId2: Bytes = localeGetBaseName(requested);
    let x: LocidStorage;
    if (localeId2.length > STRING_LIMIT) {
      x = { kind: LocidStorageKind.Constant, value: BOGUS };
    } else {
      const x2: LocidStorage | null = localeInit(cstringSplitOnce(localeId2, 0)[0]);
      x = x2 !== null ? x2 : { kind: LocidStorageKind.Constant, value: BOGUS };
    }
    locale = x as LocidStorage;
    let result: Pinned<Buf> | null;
    try {
      const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
      const sink: DynTextSink = new SmallCharsAsTextSink(chars2);
      ulocimpGetKeywordValueTo(localeGetName(requested), COLLATION, sink);
      let x3: Pinned<Buf>;
      if (chars2.len <= 64) {
        x3 = pinned(Buf.of(cut(chars2.inline, 0, chars2.len)));
      } else {
        const result2 = chars2.heap;
        if (result2 instanceof ThrownUErrorCode) throw result2;
        x3 = result2;
      }
      result = x3;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = null;
    }
    let x2: Pinned<Buf> | null;
    if (result !== null) {
      let holds: boolean = result.length <= 15;
      if (holds) {
        const x4 = locale as LocidStorage;
        let x3: Pinned<LocidFields>;
        if (x4.kind === LocidStorageKind.Constant) {
          const fields = x4.value;
          x3 = fields;
        } else {
          const fields = x4.value;
          x3 = fields;
        }
        holds = !x3.isBogus;
      }
      x2 = holds ? result : null;
    } else {
      x2 = null;
    }
    if (x2 === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    const name = x2;
    if (name.length !== 0 && !eqIgnoreAsciiCase(name.bytes(), BYTES_DEFAULT)) {
      const subtag = pinned(SUBTAG_EMPTY_15.copy());
      const all = subtag.bytes;
      const count = Math.min(15, name.length);
      for (let i = 0; i < count; i++) {
        const byte = lower(name.room[i]);
        all[i] = byte as u8;
        subtag.len = (subtag.len + 1) & 255;
      }
      collationType = pinned(subtag.copy());
      let x3: Bytes;
      if (collationType.len <= 15) {
        const value: Bytes = cut(collationType.bytes, 0, collationType.len);
        x3 = value;
      } else {
        x3 = NOTHING;
      }
      const lent = new Ref<LocidStorage>(locale);
      try {
        localeSetKeywordValue(lent, COLLATION, x3);
      } finally {
        locale = lent.value;
      }
    }
  }
  return new Loader(root, locale, collationType.copy(), SUBTAG_EMPTY_15.copy(), false, false, false);
}

/** Goes on with the locale `base_name` and the current type, through the cache if that is another locale. */
export function loaderContinueAs(
  loader: Pinned<Loader>,
  baseName: Bytes,
  next: (a: Pinned<Loader>) => Pinned<CollationTailoring>,
): Pinned<CollationTailoring> {
  let x: LocidStorage;
  if (baseName.length > STRING_LIMIT) {
    x = { kind: LocidStorageKind.Constant, value: BOGUS };
  } else {
    const x2: LocidStorage | null = localeInit(cstringSplitOnce(baseName, 0)[0]);
    x = x2 !== null ? x2 : { kind: LocidStorageKind.Constant, value: BOGUS };
  }
  const old = loader.locale;
  loader.locale = x as LocidStorage;
  let x2: Bytes;
  if (loader.collationType.len <= 15) {
    const value: Bytes = cut(loader.collationType.bytes, 0, loader.collationType.len);
    x2 = value;
  } else {
    x2 = NOTHING;
  }
  if (x2.length !== 0) {
    let x3: Bytes;
    if (loader.collationType.len <= 15) {
      const value: Bytes = cut(loader.collationType.bytes, 0, loader.collationType.len);
      x3 = value;
    } else {
      x3 = NOTHING;
    }
    const lent = new Ref<LocidStorage>(loader.locale);
    try {
      localeSetKeywordValue(lent, COLLATION, x3);
    } finally {
      loader.locale = lent.value;
    }
  }
  const x4 = loader.locale as LocidStorage;
  let x3: Pinned<LocidFields>;
  if (x4.kind === LocidStorageKind.Constant) {
    const fields = x4.value;
    x3 = fields;
  } else {
    const fields = x4.value;
    x3 = fields;
  }
  const x6: Bytes = locidNameWithNul(x3.fullName);
  let x5: Pinned<LocidFields>;
  if (old.kind === LocidStorageKind.Constant) {
    const fields = old.value;
    x5 = fields;
  } else {
    const fields = old.value;
    x5 = fields;
  }
  if (isSame(x6, locidNameWithNul(x5.fullName))) return next(loader);
  const key: LocidStorage = loader.locale as LocidStorage;
  const result: Bytes = localeGetName(key);
  let state: u32 = 0;
  const all = result.length === 0 ? BYTES_0 : result;
  state = Math.imul((state ^ all.length) >>> 0, 0x1000193) >>> 0;
  const lent = new Ref<u32>(state);
  oneShotHasherWrite(lent, all);
  state = lent.value;
  const x8: usize | null = placesFind_Fn(CACHED_CACHE.value.places, u64(state), (i: usize): boolean =>
    isSame(result.length === 0 ? BYTES_0 : result, CACHED_CACHE.value.keys.room[i].bytes()),
  );
  let x9: Pinned<CollationTailoring>;
  if (x8 !== null) {
    const result2 = CACHED_CACHE.value.values.room[x8];
    if (result2 instanceof ThrownUErrorCode) throw result2;
    x9 = result2;
  } else {
    let result2: Pinned<CollationTailoring> | ThrownUErrorCode;
    try {
      result2 = next(loader);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = e;
    }
    if (CACHED_CACHE.value.keys.length >= 1000) {
      placesClear(CACHED_CACHE.value.places);
      CACHED_CACHE.value.keys.length = 0;
      CACHED_CACHE.value.values.length = 0;
    }
    const key2 = pinned(Buf.of(result.length === 0 ? BYTES_0 : result));
    let state2: u32 = 0;
    state2 = Math.imul((state2 ^ key2.length) >>> 0, 0x1000193) >>> 0;
    const lent2 = new Ref<u32>(state2);
    oneShotHasherWrite(lent2, key2.bytes());
    state2 = lent2.value;
    const hash: u64 = u64(state2);
    const at: usize | null = placesFind_Fn(CACHED_CACHE.value.places, hash, (i: usize): boolean =>
      isSame(CACHED_CACHE.value.keys.room[i].bytes(), key2.bytes()),
    );
    const x12: MapEntryVecU8ResultArcCollationTailoringUErrorCode =
      at !== null
        ? {
            kind: MapEntryVecU8ResultArcCollationTailoringUErrorCodeKind.Occupied,
            value: new MapOccupiedEntryVecU8ResultArcCollationTailoringUErrorCode(CACHED_CACHE, at),
          }
        : {
            kind: MapEntryVecU8ResultArcCollationTailoringUErrorCodeKind.Vacant,
            value: new MapVacantEntryVecU8ResultArcCollationTailoringUErrorCode(CACHED_CACHE, hash, key2),
          };
    let x11: Pinned<CollationTailoring> | ThrownUErrorCode | null;
    if (x12.kind === MapEntryVecU8ResultArcCollationTailoringUErrorCodeKind.Occupied) {
      const it = x12.value;
      let result3: Pinned<CollationTailoring> | ThrownUErrorCode;
      try {
        const to = it.map;
        const at6 = it.at;
        const old2 = to.value.values.room[at6];
        to.value.values.room[at6] = result2;
        result3 = old2;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result3 = e;
      }
      x11 = result3;
    } else {
      const it = x12.value;
      const to = it.map;
      const hash2: u64 = it.hash;
      to.value.keys.push(it.key);
      to.value.values.push(result2);
      placesAdd(to.value.places, hash2);
      x11 = null;
    }
    if (result2 instanceof ThrownUErrorCode) throw result2;
    x9 = result2;
  }
  return x9;
}

export function loaderLoadFromLocale(loader: Pinned<Loader>): Pinned<CollationTailoring> {
  let result: Pinned<UResourceBundle> | ThrownUErrorCode;
  try {
    const x2: Bytes = localeGetBaseName(loader.locale);
    const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
    result = pinned(openWithType(U_ICUDATA_COLL, x2, UResOpenType.LocaleRoot, lent));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (result instanceof ThrownUErrorCode && result.error === 2) return loader.root;
  const result2 = result as Pinned<UResourceBundle> | ThrownUErrorCode;
  if (result2 instanceof ThrownUErrorCode) throw result2;
  return loaderContinueAs(loader, untilNul(result2.resource.entry.name), (loader2: Pinned<Loader>): Pinned<CollationTailoring> =>
    loaderLoadFromBundle(loader2, result2),
  );
}

export function loaderLoadFromBundle(loader: Pinned<Loader>, bundle: Pinned<UResourceBundle>): Pinned<CollationTailoring> {
  let result: Pinned<UResourceBundle> | ThrownUErrorCode;
  try {
    result = pinned(uResourceBundleGetByKey(bundle, COLLATIONS));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (result instanceof ThrownUErrorCode && result.error === 2) return loader.root;
  const result2 = result as Pinned<UResourceBundle> | ThrownUErrorCode;
  if (result2 instanceof ThrownUErrorCode) throw result2;
  loader.defaultType.become(defaultType(result2));
  let x: Bytes;
  if (loader.collationType.len <= 15) {
    const value: Bytes = cut(loader.collationType.bytes, 0, loader.collationType.len);
    x = value;
  } else {
    x = NOTHING;
  }
  if (x.length !== 0) return loaderLoadFromCollations(loader, result2);
  let x2: Bytes;
  if (loader.defaultType.len <= 15) {
    const value: Bytes = cut(loader.defaultType.bytes, 0, loader.defaultType.len);
    x2 = value;
  } else {
    x2 = NOTHING;
  }
  if (x2.length === 0) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  return loaderTryType(loader, pinned(loader.defaultType.copy()), result2);
}

export function loaderTryType(
  loader: Pinned<Loader>,
  next: Pinned<Subtag15>,
  collations: Pinned<UResourceBundle>,
): Pinned<CollationTailoring> {
  loader.collationType.become(next);
  let x: Bytes;
  if (next.len <= 15) {
    const value: Bytes = cut(next.bytes, 0, next.len);
    x = value;
  } else {
    x = NOTHING;
  }
  const lent = new Ref<LocidStorage>(loader.locale);
  try {
    localeSetKeywordValue(lent, COLLATION, x);
  } finally {
    loader.locale = lent.value;
  }
  const key: LocidStorage = loader.locale as LocidStorage;
  const result: Bytes = localeGetName(key);
  let state: u32 = 0;
  const all = result.length === 0 ? BYTES_0 : result;
  state = Math.imul((state ^ all.length) >>> 0, 0x1000193) >>> 0;
  const lent2 = new Ref<u32>(state);
  oneShotHasherWrite(lent2, all);
  state = lent2.value;
  const x3: usize | null = placesFind_Fn(CACHED_CACHE.value.places, u64(state), (i: usize): boolean =>
    isSame(result.length === 0 ? BYTES_0 : result, CACHED_CACHE.value.keys.room[i].bytes()),
  );
  let x4: Pinned<CollationTailoring>;
  if (x3 !== null) {
    const result2 = CACHED_CACHE.value.values.room[x3];
    if (result2 instanceof ThrownUErrorCode) throw result2;
    x4 = result2;
  } else {
    let result2: Pinned<CollationTailoring> | ThrownUErrorCode;
    try {
      result2 = loaderLoadFromCollations(loader, collations);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = e;
    }
    if (CACHED_CACHE.value.keys.length >= 1000) {
      placesClear(CACHED_CACHE.value.places);
      CACHED_CACHE.value.keys.length = 0;
      CACHED_CACHE.value.values.length = 0;
    }
    const key2 = pinned(Buf.of(result.length === 0 ? BYTES_0 : result));
    let state2: u32 = 0;
    state2 = Math.imul((state2 ^ key2.length) >>> 0, 0x1000193) >>> 0;
    const lent3 = new Ref<u32>(state2);
    oneShotHasherWrite(lent3, key2.bytes());
    state2 = lent3.value;
    const hash: u64 = u64(state2);
    const at: usize | null = placesFind_Fn(CACHED_CACHE.value.places, hash, (i: usize): boolean =>
      isSame(CACHED_CACHE.value.keys.room[i].bytes(), key2.bytes()),
    );
    const x7: MapEntryVecU8ResultArcCollationTailoringUErrorCode =
      at !== null
        ? {
            kind: MapEntryVecU8ResultArcCollationTailoringUErrorCodeKind.Occupied,
            value: new MapOccupiedEntryVecU8ResultArcCollationTailoringUErrorCode(CACHED_CACHE, at),
          }
        : {
            kind: MapEntryVecU8ResultArcCollationTailoringUErrorCodeKind.Vacant,
            value: new MapVacantEntryVecU8ResultArcCollationTailoringUErrorCode(CACHED_CACHE, hash, key2),
          };
    let x6: Pinned<CollationTailoring> | ThrownUErrorCode | null;
    if (x7.kind === MapEntryVecU8ResultArcCollationTailoringUErrorCodeKind.Occupied) {
      const it = x7.value;
      let result3: Pinned<CollationTailoring> | ThrownUErrorCode;
      try {
        const to = it.map;
        const at6 = it.at;
        const old = to.value.values.room[at6];
        to.value.values.room[at6] = result2;
        result3 = old;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result3 = e;
      }
      x6 = result3;
    } else {
      const it = x7.value;
      const to = it.map;
      const hash2: u64 = it.hash;
      to.value.keys.push(it.key);
      to.value.values.push(result2);
      placesAdd(to.value.places, hash2);
      x6 = null;
    }
    if (result2 instanceof ThrownUErrorCode) throw result2;
    x4 = result2;
  }
  return x4;
}

export function loaderLoadFromCollations(loader: Pinned<Loader>, collations: Pinned<UResourceBundle>): Pinned<CollationTailoring> {
  loader.hasTriedDefault ||= equalsSubtag15(loader.collationType, loader.defaultType);
  let x: Bytes;
  if (loader.collationType.len <= 15) {
    const value: Bytes = cut(loader.collationType.bytes, 0, loader.collationType.len);
    x = value;
  } else {
    x = NOTHING;
  }
  loader.hasTriedSearch ||= isSame(x, SEARCH);
  let x2: Bytes;
  if (loader.collationType.len <= 15) {
    const value: Bytes = cut(loader.collationType.bytes, 0, loader.collationType.len);
    x2 = value;
  } else {
    x2 = NOTHING;
  }
  loader.hasTriedStandard ||= isSame(x2, STANDARD);
  let result: Pinned<UResourceBundle> | ThrownUErrorCode;
  try {
    let x3: Bytes;
    if (loader.collationType.len <= 15) {
      const value: Bytes = cut(loader.collationType.bytes, 0, loader.collationType.len);
      x3 = value;
    } else {
      x3 = NOTHING;
    }
    result = pinned(uResourceBundleGetByKeyWithFallback(collations, x3));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (result instanceof ThrownUErrorCode && result.error === 2) {
    let holds: boolean = !loader.hasTriedSearch;
    if (holds) {
      let x3: Bytes;
      if (loader.collationType.len <= 15) {
        const value: Bytes = cut(loader.collationType.bytes, 0, loader.collationType.len);
        x3 = value;
      } else {
        x3 = NOTHING;
      }
      holds = startsWith(x3, SEARCH);
    }
    let next: Pinned<Subtag15>;
    if (holds) {
      const subtag = pinned(SUBTAG_EMPTY_15.copy());
      const all = subtag.bytes;
      const count = Math.min(15, SEARCH.length);
      for (let i = 0; i < count; i++) {
        const byte = SEARCH[i];
        all[i] = byte;
        subtag.len = (subtag.len + 1) & 255;
      }
      next = pinned(subtag.copy());
    } else if (!loader.hasTriedDefault) {
      next = pinned(loader.defaultType.copy());
    } else if (!loader.hasTriedStandard) {
      const subtag = pinned(SUBTAG_EMPTY_15.copy());
      const all = subtag.bytes;
      const count = Math.min(15, STANDARD.length);
      for (let i = 0; i < count; i++) {
        const byte = STANDARD[i];
        all[i] = byte;
        subtag.len = (subtag.len + 1) & 255;
      }
      next = pinned(subtag.copy());
    } else {
      return loader.root;
    }
    return loaderTryType(loader, next, collations);
  }
  const result2 = result as Pinned<UResourceBundle> | ThrownUErrorCode;
  if (result2 instanceof ThrownUErrorCode) throw result2;
  const actualName = untilNul(result2.resource.entry.name);
  let holds: boolean = isSame(actualName, ROOT_LOCALE_NAME);
  if (holds) {
    let x3: Bytes;
    if (loader.collationType.len <= 15) {
      const value: Bytes = cut(loader.collationType.bytes, 0, loader.collationType.len);
      x3 = value;
    } else {
      x3 = NOTHING;
    }
    holds = isSame(x3, STANDARD);
  }
  if (holds) return loader.root;
  return loaderContinueAs(loader, actualName, (loader2: Pinned<Loader>): Pinned<CollationTailoring> =>
    loaderLoadFromData(loader2, result2),
  );
}

export function loaderLoadFromData(loader: Pinned<Loader>, data: Pinned<UResourceBundle>): Pinned<CollationTailoring> {
  const binary = pinned(uResourceBundleGetByKey(data, BYTES_25_25_COLLATIONBIN));
  const tailoring = pinned(readTailoring(loader.root, resourceValuePayload(binary.resource, URES_BINARY, 1)));
  let result: Bytes | ThrownUErrorCode;
  try {
    result = uResourceBundleGetDataStringByKey(data, BYTES_SEQUENCE);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (!(result instanceof ThrownUErrorCode)) {
  }
  return tailoring;
}

export function keywordValuesDefault(): KeywordValues {
  "use inline";
  return new KeywordValues(null, new Vec<Bytes>(), 0);
}
