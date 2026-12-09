// Made by tools/from-rust/bun.sh.
import { ch, load16, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { allFrom } from "../rust/lists.ts";
import { NOTHING, cut, endsWithText, isSame, isText, lower, startsWith, startsWithText, upper } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, lastIndexOfChar, listed, stripPrefix } from "../rust/buf.ts";
import { pinned } from "../rust/vec.ts";
import { MAX_ITERATIONS } from "./constants.ts";
import { RES_PATH_SEPARATOR } from "./constants-2.ts";
import {
  URES_ALIAS,
  U_ILLEGAL_ARGUMENT_ERROR,
  U_INVALID_FORMAT_ERROR,
  U_INVARIANT_CONVERSION_ERROR,
  U_MISSING_RESOURCE_ERROR,
  U_RESOURCE_TYPE_MISMATCH,
  U_TOO_MANY_ALIASES_ERROR,
  U_ZERO_ERROR,
} from "./constants-3.ts";
import { AliasWalk, ArrayVecU816 } from "./records.ts";
import { Form } from "./records-3.ts";
import { HashMapU8sU8s } from "./records-4.ts";
import { LocidFields, LocidStorageKind } from "./records-5.ts";
import type { LocidStorage } from "./records-5.ts";
import { Opened } from "./records-7.ts";
import { ParentNameKind, PlaceKind, ResourceValue } from "./records-8.ts";
import type { ParentName, Place } from "./records-8.ts";
import { SmallChars } from "./records-9.ts";
import { Subtag4, Subtags, UResOpenType, UResourceBundle, UResourceDataEntry } from "./records-10.ts";
import { ThrownFromBytesUntilNulError, ThrownUErrorCode, UresbundSearch, Variant } from "./records-11.ts";
import { BYTES_UND } from "./literals-2.ts";
import { ALL_LOCALES_TABLE } from "./tables.ts";
import { PARENTS_AT_HAND, UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { COUNTRIES, LANGUAGES } from "./tables-3.ts";
import { ROOT_LOCALE_NAME, SUBTAG_EMPTY_11, SUBTAG_EMPTY_3 } from "./tables-5.ts";
import { DEFAULT_LOCALE, MAY_HAVE_FILES, PARENT_LOCALES } from "./tables-6.ts";
import { INTERN_PACKAGE_PACKAGES } from "./tables-8.ts";
import { LOCALE } from "./tables-10.ts";
import { SmallCharsAsTextSink } from "./behind.ts";
import { bytesViewSliceClamped_U162, bytesViewSlice_U162RangeFromUsize } from "./icu-common-bytes.ts";
import { smallCharsAdd, smallCharsAddAll, smallCharsDefault, smallCharsDeref, smallCharsReserveAppend } from "./icu-common-charstr.ts";
import { arrayVecExtend_U816, arrayVecPush_U816 } from "./icu-common-arrayvec.ts";
import { cstringSplitOnce } from "./icu-common-cstring.ts";
import { findRow_1013 } from "./model-bun-icu-common.ts";
import { placesFind_Fn } from "./model-entry.ts";
import {
  icuCommonUlocUlocUlocGetScript,
  shortenCode_11,
  shortenCode_3,
  subtagDefault_4,
  subtagsParse,
  subtagsScript,
  subtagsVariant,
} from "./icu-common-uloc.ts";
import { icuCommonUlocUlocCanonicalize } from "./icu-common-uloc-2.ts";
import { locidNameWithNul } from "./icu-common-locid.ts";
import { initDefaultLocale } from "./icu-common-locid-2.ts";
import { findEntry, getDefaultScript, loadParents, loadParentsFrom, uResourceDataEntryLacksParent } from "./icu-common-uresbund.ts";
import { uResourceBundleRoot } from "./icu-common-uresbund-3.ts";
import { staticMapWithReserved_U8sU8sU8sAndOptionVecU8Fn } from "./icu-common-static-map.ts";
import {
  newDataString,
  resFindLastKey,
  resFindResource,
  resourceDataItemByIndex,
  resourceDataSplitCount32,
} from "./icu-common-uresdata.ts";
import { fromBytesUntilNul } from "./model-core-ffi.ts";
import { hashMapInsert_U8sU8sBuildHasherDefaultOneShotHasher } from "./model-hashbrown-map.ts";
import { oneShotHasherWrite } from "./model-bun-wyhash.ts";

/** Returns the name to try after `name` in a search that started with `orig_name`. ICU4C: uresbund.cpp, getParentLocaleID */
export function getParentLocaleId(name: Bytes, origName: Bytes, openType: UResOpenType): ParentName | null {
  let result: Subtags | ThrownUErrorCode;
  try {
    result = subtagsParse(name);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  let subtags: Subtags;
  done: {
    if (!(result instanceof ThrownUErrorCode)) {
      const subtags2 = result as Subtags;
      let holds: boolean = !endsWithText(name, "_");
      if (holds) {
        let result2: [Variant, Bytes] | ThrownUErrorCode;
        try {
          result2 = subtagsVariant(subtags2);
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result2 = e;
        }
        let x: boolean;
        if (!(result2 instanceof ThrownUErrorCode)) {
          const self = result2[0];
          x = self.raw.length === 0 && self.suffixCount === 0;
        } else {
          x = false;
        }
        holds = x;
      }
      if (holds) {
        subtags = subtags2;
        break done;
      }
    }
    const x: usize | null = lastIndexOfChar(name, ch("_"));
    let x2: Bytes | null;
    if (x !== null) {
      let x3: Bytes;
      if (x <= name.length) {
        const value: Bytes = cut(name, 0, x);
        x3 = value;
      } else {
        x3 = NOTHING;
      }
      x2 = x3;
    } else {
      x2 = null;
    }
    return x2 !== null ? { kind: ParentNameKind.Borrowed, value: x2.length === 0 ? BYTES_UND : x2 } : null;
  }
  const useTables = openType === UResOpenType.LocaleDefaultRoot;
  if (useTables) {
    const x: Bytes | null = findRow_1013(PARENT_LOCALES, name);
    if (x !== null && x.length === 1) {
      const digit = x[0];
      const at = (digit - ch("0")) & 255;
      let x2: Bytes;
      if (at < 8) {
        const value = PARENTS_AT_HAND[at];
        x2 = value;
      } else {
        x2 = NOTHING;
      }
      return { kind: ParentNameKind.Borrowed, value: x2 };
    }
  }
  const all = subtags.language;
  const subtag = pinned(SUBTAG_EMPTY_11.copy());
  const all2 = subtag.bytes;
  const count = Math.min(11, all.length);
  for (let i = 0; i < count; i++) {
    const c = all[i];
    const byte = c === ch("_") ? ch("-") : lower(c);
    all2[i] = byte as u8;
    subtag.len = (subtag.len + 1) & 255;
  }
  const result2 = pinned(shortenCode_11(subtag, LANGUAGES));
  let x: Bytes;
  if (result2.len <= 11) {
    const value: Bytes = cut(result2.bytes, 0, result2.len);
    x = value;
  } else {
    x = NOTHING;
  }
  const result3 = pinned(subtagsScript(subtags));
  let x2: Bytes;
  if (result3.len <= 4) {
    const value: Bytes = cut(result3.bytes, 0, result3.len);
    x2 = value;
  } else {
    x2 = NOTHING;
  }
  const all3 = subtags.region;
  const subtag2 = pinned(SUBTAG_EMPTY_3.copy());
  const all4 = subtag2.bytes;
  const count2 = Math.min(3, all3.length);
  for (let i = 0; i < count2; i++) {
    const byte = upper(all3[i]);
    all4[i] = byte as u8;
    subtag2.len = (subtag2.len + 1) & 255;
  }
  const result4 = pinned(shortenCode_3(subtag2, COUNTRIES));
  let x3: Bytes;
  if (result4.len <= 3) {
    const value: Bytes = cut(result4.bytes, 0, result4.len);
    x3 = value;
  } else {
    x3 = NOTHING;
  }
  let parent: Pinned<ArrayVecU816>;
  if (x2.length !== 0 && x3.length !== 0) {
    const new_ = pinned(new ArrayVecU816(new Uint8Array(16), 0));
    arrayVecExtend_U816(new_, x);
    const name2 = pinned(new_.copy());
    arrayVecPush_U816(name2, ch("_"));
    arrayVecExtend_U816(name2, isSame(getDefaultScript(x, x3), x2) ? x3 : x2);
    parent = pinned(name2.copy());
  } else if (x3.length !== 0) {
    let result5: Pinned<Subtag4> | null;
    try {
      result5 = pinned(icuCommonUlocUlocUlocGetScript(origName));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result5 = null;
    }
    let x4: Pinned<Subtag4>;
    if (result5 !== null) {
      const value = result5 as Pinned<Subtag4>;
      x4 = pinned(value.copy());
    } else {
      x4 = pinned(subtagDefault_4());
    }
    let x6: Bytes;
    if (x4.len <= 4) {
      const value: Bytes = cut(x4.bytes, 0, x4.len);
      x6 = value;
    } else {
      x6 = NOTHING;
    }
    let x5: Bytes;
    if (x6.length === 0) {
      x5 = getDefaultScript(x, x3);
    } else {
      let x7: Bytes;
      if (x4.len <= 4) {
        const value: Bytes = cut(x4.bytes, 0, x4.len);
        x7 = value;
      } else {
        x7 = NOTHING;
      }
      x5 = x7;
    }
    const new_ = pinned(new ArrayVecU816(new Uint8Array(16), 0));
    arrayVecExtend_U816(new_, x);
    const name2 = pinned(new_.copy());
    arrayVecPush_U816(name2, ch("_"));
    arrayVecExtend_U816(name2, x5);
    parent = pinned(name2.copy());
  } else if (x2.length !== 0 && x.length !== 0 && (!useTables || isSame(getDefaultScript(x, ALL_LOCALES_TABLE), x2))) {
    const new_ = pinned(new ArrayVecU816(new Uint8Array(16), 0));
    arrayVecExtend_U816(new_, x);
    parent = pinned(new_.copy());
  } else {
    return null;
  }
  return { kind: ParentNameKind.Composed, value: pinned(parent.copy()) };
}

/** Returns the first existing bundle among `orig_name` and its fallbacks. */
export function uresbundSearchFindFirstExisting(
  uresbundSearch: Pinned<UresbundSearch>,
  origName: Bytes,
): Pinned<UResourceDataEntry> | null {
  let name: Bytes;
  let composed: Pinned<ArrayVecU816>;
  name = origName;
  while (!uresbundSearch.hasFailed) {
    const isOtherScript = (entry: Pinned<UResourceDataEntry>): boolean =>
      isText(name, "sr_ME") && startsWithText(origName, "sr_Cyrl") && startsWithText(cut(entry.name, 0, entry.name.length - 1), "sr_Latn");
    const x: Pinned<UResourceDataEntry> | null = findEntry(name, uresbundSearch.tree);
    if (x !== null && x.bogus === 0 && !isOtherScript(x)) return x;
    if (x === null || (x !== null && ((x.bogus as i32) === 0 || (x.bogus as i32) === 2))) {
      uresbundSearch.opened = Opened.Parent as Opened;
    } else {
      uresbundSearch.hasFailed = true as boolean;
      break;
    }
    uresbundSearch.tryDefault = name.length !== 0 && !startsWith(uresbundSearch.defaultLocale, name) && !isSame(name, ROOT_LOCALE_NAME);
    const x2: ParentName | null = getParentLocaleId(name, origName, uresbundSearch.openType);
    if (x2 !== null && x2.kind === ParentNameKind.Borrowed) {
      const parent: Bytes = x2.value;
      name = parent;
    } else if (x2 !== null && x2.kind === ParentNameKind.Composed) {
      const parent = pinned(x2.value.copy());
      composed = pinned(parent.copy());
      let x3: Bytes;
      if (composed.length <= 16) {
        const value: Bytes = cut(composed.units, 0, composed.length);
        x3 = value;
      } else {
        x3 = NOTHING;
      }
      name = x3;
    } else {
      break;
    }
  }
  return null;
}

export function uresbundSearchFindWithParents(uresbundSearch: Pinned<UresbundSearch>, origName: Bytes): Pinned<UResourceDataEntry> | null {
  "use inline";
  const to = Math.min(origName.length, 156);
  let x: Bytes;
  if (to <= origName.length) {
    const value: Bytes = cut(origName, 0, to);
    x = value;
  } else {
    x = NOTHING;
  }
  const found: Pinned<UResourceDataEntry> | null = uresbundSearchFindFirstExisting(uresbundSearch, x);
  if (found !== null && uResourceDataEntryLacksParent(found)) {
    const to2 = found.name.length - 1;
    const x2: usize | null = lastIndexOfChar(cut(found.name, 0, to2), ch("_"));
    let x3: Bytes | null;
    if (x2 !== null) {
      let x4: Bytes;
      if (x2 <= to2) {
        const value: Bytes = cut(found.name, 0, x2);
        x4 = value;
      } else {
        x4 = NOTHING;
      }
      x3 = x4;
    } else {
      x3 = null;
    }
    loadParents(found, x3 !== null ? (x3.length === 0 ? BYTES_UND : x3) : null);
  }
  return found;
}

export function entryOpen(tree: Bytes | null, localeId2: Bytes, openType: UResOpenType): [Pinned<UResourceDataEntry>, Opened] {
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
  const defaultLocale2 = x2 as Bytes;
  const search = pinned(new UresbundSearch(tree, defaultLocale2, openType, Opened.Requested, false, true));
  const found: Pinned<UResourceDataEntry> | null = uresbundSearchFindWithParents(search, localeId2);
  if (found !== null) return [found, search.opened];
  let found2: Pinned<UResourceDataEntry> | null = null as Pinned<UResourceDataEntry> | null;
  if (openType === UResOpenType.LocaleDefaultRoot && search.tryDefault) {
    found2 = uresbundSearchFindWithParents(search, defaultLocale2);
    search.hasFailed = false as boolean;
  }
  if (found2 === null) found2 = uresbundSearchFindFirstExisting(search, ROOT_LOCALE_NAME);
  const x3: Pinned<UResourceDataEntry> | null = found2;
  if (x3 === null) throw new ThrownUErrorCode(U_MISSING_RESOURCE_ERROR);
  return [x3, Opened.Default];
}

export function entryOpenDirect(tree: Bytes | null, name: Bytes): Pinned<UResourceDataEntry> {
  const x: Pinned<UResourceDataEntry> | null = findEntry(name, tree);
  if (x === null) throw new ThrownUErrorCode(U_MISSING_RESOURCE_ERROR);
  if (x.bogus !== U_ZERO_ERROR) throw new ThrownUErrorCode(x.bogus);
  if (uResourceDataEntryLacksParent(x) && x.name.length - 1 <= 156) {
    const to = x.name.length - 1;
    const x2: usize | null = lastIndexOfChar(cut(x.name, 0, to), ch("_"));
    let x3: Bytes | null;
    if (x2 !== null) {
      let x4: Bytes;
      if (x2 <= to) {
        const value: Bytes = cut(x.name, 0, x2);
        x4 = value;
      } else {
        x4 = NOTHING;
      }
      x3 = x4;
    } else {
      x3 = null;
    }
    if (x3 !== null && isText(x3, "root")) {
      loadParentsFrom(x, null);
    } else {
      loadParents(x, x3);
    }
  }
  return x;
}

export function openWithType(tree: Bytes | null, localeId2: Bytes, openType: UResOpenType, opened: Ref<Opened>): UResourceBundle {
  const baseName = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  try {
    icuCommonUlocUlocCanonicalize(localeId2, Form.BaseName, new SmallCharsAsTextSink(baseName));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  }
  let entry: Pinned<UResourceDataEntry>;
  const x: [Pinned<UResourceDataEntry>, Opened] = entryOpen(tree, smallCharsDeref(baseName), openType);
  const lhs = x[0];
  const lhs2 = x[1];
  entry = lhs;
  opened.value = lhs2;
  const base = pinned(uResourceBundleRoot(entry, entry));
  return new UResourceBundle(base.resource, base.key, base.path, !entry.data.noFallback, base.next, base.size);
}

export function uresOpenAndTell(tree: Bytes | null, localeId2: Bytes): [Pinned<UResourceBundle>, Opened] {
  let opened: Opened = Opened.Requested as Opened;
  const lent = new Ref<Opened>(opened);
  let given: Pinned<UResourceBundle>;
  try {
    given = pinned(openWithType(tree, localeId2, UResOpenType.LocaleDefaultRoot, lent));
  } finally {
    opened = lent.value;
  }
  const result: Pinned<UResourceBundle> = given;
  return [result, opened];
}

/** Appends `keys`, then a separator unless the path is empty or ends with one. */
export function appendKeys(path: Pinned<SmallChars>, keys: Bytes): void {
  smallCharsAddAll(path, keys);
  const all = smallCharsDeref(path);
  if (all.length > 0 && all[all.length - 1] !== RES_PATH_SEPARATOR) {
    smallCharsAdd(path, RES_PATH_SEPARATOR);
    return;
  }
}

/** Returns a copy of `package` that is never freed. Only data name packages, which bounds their number. */
export function internPackage(package_: Bytes): Bytes {
  "use cold";
  let state: u32 = 0;
  state = Math.imul((state ^ package_.length) >>> 0, 0x1000193) >>> 0;
  const lent = new Ref<u32>(state);
  oneShotHasherWrite(lent, package_);
  state = lent.value;
  const x: usize | null = placesFind_Fn(INTERN_PACKAGE_PACKAGES.places, u64(state), (i: usize): boolean =>
    isSame(package_, INTERN_PACKAGE_PACKAGES.keys.room[i]),
  );
  if (x !== null) {
    const known: Bytes = INTERN_PACKAGE_PACKAGES.values.room[x];
    return known;
  }
  const new_ = pinned(Buf.of(package_));
  let result: [Bytes, Pinned<Buf> | null] | ThrownUErrorCode;
  try {
    result = staticMapWithReserved_U8sU8sU8sAndOptionVecU8Fn(
      INTERN_PACKAGE_PACKAGES,
      (map: Pinned<HashMapU8sU8s>): [Bytes, Pinned<Buf> | null] => {
        let state2: u32 = 0;
        state2 = Math.imul((state2 ^ new_.length) >>> 0, 0x1000193) >>> 0;
        const lent2 = new Ref<u32>(state2);
        oneShotHasherWrite(lent2, new_.bytes());
        state2 = lent2.value;
        const x3: usize | null = placesFind_Fn(map.places, u64(state2), (i: usize): boolean => isSame(new_.bytes(), map.keys.room[i]));
        if (x3 !== null) {
          const found = map.values.room[x3];
          return [found, new_];
        }
        const package2: Bytes = new_.bytes();
        hashMapInsert_U8sU8sBuildHasherDefaultOneShotHasher(map, package2, package2);
        return [package2, null];
      },
    );
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (result instanceof ThrownUErrorCode) throw result;
  return result[0];
}

/** `open` comes next. */
export function newAliasWalk(alias: ResourceValue, depth: u32): AliasWalk {
  "use inline";
  return new AliasWalk(alias, depth, new SmallChars(new Uint8Array(64), 0, new Buf()), [0, 0], alias, false, 1, null);
}

/** Parses "/LOCALE/keys", "/package/bundle/keys" or "bundle/keys", and starts at the root table of the bundle. */
export function aliasWalkOpen(aliasWalk: Pinned<AliasWalk>): void {
  let result: Bytes | ThrownUErrorCode;
  try {
    let x2: Bytes | null | undefined;
    if (aliasWalk.alias.res >>> 28 === URES_ALIAS) {
      const x3: [Bytes, usize] | null = resourceDataSplitCount32(aliasWalk.alias.entry.data, aliasWalk.alias.res, 2);
      let x4: Bytes | null;
      if (x3 !== null) {
        const all = x3[0];
        const length = all.length;
        const count = Math.trunc(length / 2);
        x4 = newDataString(all.subarray(0, count * 2), x3[1]);
      } else {
        x4 = null;
      }
      x2 = x4;
    } else {
      x2 = undefined;
    }
    const x3: Bytes | null = x2 !== undefined ? x2 : null;
    let x4: Bytes | null;
    if (x3 !== null) {
      const to = Math.trunc(x3.length / 2);
      let x5: Bytes;
      if (to > 0) {
        const to2 = to - 1;
        const units: Bytes = x3.subarray(0, to2 * 2);
        x5 = units;
      } else {
        x5 = listed([]);
      }
      x4 = x5;
    } else {
      x4 = null;
    }
    if (x4 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
    result = x4;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  let result2: Bytes;
  try {
    if (result instanceof ThrownUErrorCode) throw result;
    result2 = result;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  }
  const self: Bytes = bytesViewSliceClamped_U162(result2, [0, LOCALE.length]);
  const to = Math.trunc(self.length / 2);
  let entry: Pinned<UResourceDataEntry>;
  if (to === LOCALE.length && allFrom(0, to, i => load16(self, i * 2) === LOCALE[i]) && !MAY_HAVE_FILES.value) {
    const rows: Bytes = bytesViewSlice_U162RangeFromUsize(result2, [LOCALE.length, LOCALE.length]);
    const to2 = Math.trunc(rows.length / 2);
    if (
      !allFrom(0, to2, i => {
        const c = load16(rows, i * 2);
        const at = c >>> 5;
        return at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (c & 31))) !== 0;
      })
    ) {
      throw new ThrownUErrorCode(U_INVARIANT_CONVERSION_ERROR);
    }
    if (smallCharsDeref(aliasWalk.keys).length + to2 >= 0x7fffffff) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    const x = smallCharsReserveAppend(aliasWalk.keys, to2);
    for (let i = 0; i < to2; i++) {
      const item = load16(rows, i * 2) & 255;
      smallCharsAdd(aliasWalk.keys, item);
    }
    entry = aliasWalk.alias.validLocaleEntry;
  } else {
    entry = aliasWalkOpenAny(aliasWalk, result2);
  }
  aliasWalk.container = new ResourceValue(entry, aliasWalk.alias.validLocaleEntry, entry.data.rootRes);
}

export function aliasWalkOpenAny(aliasWalk: Pinned<AliasWalk>, text: Bytes): Pinned<UResourceDataEntry> {
  if (Math.trunc(text.length / 2) === 0) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const to = Math.trunc(text.length / 2);
  const chars2 = pinned(smallCharsDefault());
  if (
    !allFrom(0, to, i => {
      const c = load16(text, i * 2);
      const at = c >>> 5;
      return at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (c & 31))) !== 0;
    })
  ) {
    throw new ThrownUErrorCode(U_INVARIANT_CONVERSION_ERROR);
  }
  if (smallCharsDeref(chars2).length + to >= 0x7fffffff) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const x2 = smallCharsReserveAppend(chars2, to);
  for (let i = 0; i < to; i++) {
    const item = load16(text, i * 2) & 255;
    smallCharsAdd(chars2, item);
  }
  const text2: Bytes = cstringSplitOnce(smallCharsDeref(chars2), 0)[0];
  const opened = aliasWalk.alias.validLocaleEntry;
  let tree: Bytes | null;
  let rest: Bytes;
  const x: Bytes | null = stripPrefix(text2, "/");
  const x3: [Bytes, Bytes | null] | null = x !== null ? cstringSplitOnce(x, RES_PATH_SEPARATOR) : null;
  if (x3 !== null && isText(x3[0], "LOCALE")) {
    const keys: Bytes | null = x3[1];
    smallCharsAddAll(aliasWalk.keys, keys ?? NOTHING);
    return opened;
  }
  if (x3 !== null && isText(x3[0], "ICUDATA")) {
    const rest2: Bytes | null = x3[1];
    tree = null;
    rest = rest2 ?? NOTHING;
  } else if (x3 !== null) {
    const package_: Bytes = x3[0];
    const rest2: Bytes | null = x3[1];
    tree = internPackage(package_);
    rest = rest2 ?? NOTHING;
  } else {
    tree = opened.tree;
    rest = text2;
  }
  const x4: [Bytes, Bytes | null] = cstringSplitOnce(rest, RES_PATH_SEPARATOR);
  const name: Bytes = x4[0];
  const keys: Bytes | null = x4[1];
  smallCharsAddAll(aliasWalk.keys, keys ?? NOTHING);
  return entryOpenDirect(tree, name);
}

export function aliasWalkTargetKey(aliasWalk: Pinned<AliasWalk>): [Pinned<UResourceDataEntry> | null, u32, u32] {
  "use inline";
  return [aliasWalk.alias.entry, aliasWalk.alias.res, aliasWalk.depth];
}

/** An alias without keys, at `place` in the item at `container_path`, leads to the same place in the other bundle. */
export function aliasWalkFindCounterpart(aliasWalk: Pinned<AliasWalk>, containerPath: Bytes, place: Place): void {
  "use cold";
  const data = aliasWalk.container.entry.data;
  let keys: Bytes;
  if (place.kind === PlaceKind.Keys) {
    const keys2 = place.value;
    keys = keys2;
  } else {
    keys = ALL_LOCALES_TABLE;
  }
  const all: Lasting<Bytes[]> = [containerPath, keys];
  for (const path of all) {
    let rest: Bytes = path;
    const lent = new Ref<Bytes>(rest);
    const result = resFindResource(data, aliasWalk.container.res, lent);
    rest = lent.value;
    if (result === null) throw new ThrownUErrorCode(U_MISSING_RESOURCE_ERROR);
    if (path.length !== 0) {
      const to = path.length - rest.length;
      let x: Bytes;
      if (to <= path.length) {
        const value: Bytes = cut(path, 0, to);
        x = value;
      } else {
        x = NOTHING;
      }
      aliasWalk.counterpartKey = resFindLastKey(data, aliasWalk.container.res, x);
    }
    aliasWalk.container = aliasWalk.container.withRes(result);
  }
  const x = place as Place;
  if (x.kind === PlaceKind.Index) {
    const index = x.value;
    const x2: u32 | null = resourceDataItemByIndex(data, aliasWalk.container.res, index);
    if (x2 === null) throw new ThrownUErrorCode(U_MISSING_RESOURCE_ERROR);
    aliasWalk.container = aliasWalk.container.withRes(x2);
  }
}

/** Follows the keys up to the next item that is no container. If one is missing, starts again in the parent bundle. */
export function aliasWalkNextItem(aliasWalk: Pinned<AliasWalk>): ResourceValue {
  const keys = smallCharsDeref(aliasWalk.keys);
  let from: ResourceValue = aliasWalk.container;
  let start: usize = aliasWalk.step[1];
  for (;;) {
    let x: Bytes;
    if (start <= keys.length) {
      const value: Bytes = cut(keys, start);
      x = value;
    } else {
      x = NOTHING;
    }
    let rest: Bytes = x;
    const lent = new Ref<Bytes>(rest);
    const result = resFindResource(from.entry.data, from.res, lent);
    rest = lent.value;
    if (result !== null) {
      aliasWalk.container = from;
      aliasWalk.step = [start, keys.length - rest.length];
      return new ResourceValue(from.entry, from.validLocaleEntry, result);
    }
    const x2: Pinned<UResourceDataEntry> | null = from.entry.parent;
    if (x2 === null) throw new ThrownUErrorCode(U_MISSING_RESOURCE_ERROR);
    aliasWalk.rounds = (aliasWalk.rounds + 1) >>> 0;
    if (aliasWalk.rounds === MAX_ITERATIONS) throw new ThrownUErrorCode(U_TOO_MANY_ALIASES_ERROR);
    from = new ResourceValue(x2, from.validLocaleEntry, x2.data.rootRes);
    start = 0;
  }
}
