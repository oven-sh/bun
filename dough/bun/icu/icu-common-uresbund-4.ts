// Made by tools/from-rust/bun.sh.
import { load16 } from "dough";
import { Ref } from "../rust/core.ts";
import { allFrom } from "../rust/lists.ts";
import { NOTHING, cut, isSame, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, indexOfChar, listed } from "../rust/buf.ts";
import { pinned } from "../rust/vec.ts";
import { untilNul } from "../rust/pointers.ts";
import { FIND_CALENDAR_TYPE_CAPACITY, MAX_ITERATIONS } from "./constants.ts";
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
  U_INTERNAL_PROGRAM_ERROR,
  U_INVARIANT_CONVERSION_ERROR,
  U_MISSING_RESOURCE_ERROR,
  U_RESOURCE_TYPE_MISMATCH,
  U_TOO_MANY_ALIASES_ERROR,
} from "./constants-3.ts";
import { DynResourceSink, DynTextSink } from "./abstract.ts";
import { Form } from "./records-3.ts";
import { Opened } from "./records-7.ts";
import { PlaceKind, ResourceValue } from "./records-8.ts";
import type { Place } from "./records-8.ts";
import { SmallChars } from "./records-9.ts";
import { UResourceBundle, UResourceDataEntry } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_25_25_PARENT, BYTES_40_CALENDAR_3D, BYTES_CALENDAR } from "./literals.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { ROOT_LOCALE_NAME } from "./tables-5.ts";
import { DEFAULT_TAG } from "./tables-10.ts";
import { SmallCharsAsTextSink } from "./behind.ts";
import { smallCharsAdd, smallCharsAddAll, smallCharsDefault, smallCharsDeref, smallCharsReserveAppend } from "./icu-common-charstr.ts";
import { tryConcat_U8 } from "./model-bun-icu-common.ts";
import { icuCommonUlocUlocCanonicalize, ulocGetParent, ulocimpGetKeywordValueTo } from "./icu-common-uloc-2.ts";
import { uresOpenAndTell } from "./icu-common-uresbund-2.ts";
import {
  resolveAlias,
  uResourceBundleFindByPath,
  uResourceBundleFindInParents,
  uResourceBundleGetByKey,
  uResourceBundleGetByKeyWithFallback,
  uResourceBundleGetDataStringByKey,
  uResourceBundleItem,
  uResourceBundleRoot,
  uResourceBundleStringOfAlias,
} from "./icu-common-uresbund-3.ts";
import { resFindResource, resGetDataString } from "./icu-common-uresdata.ts";

export function uResourceBundleGetStringByKeyWithFallback(uResourceBundle: Pinned<UResourceBundle>, keys: Bytes): Bytes {
  const item: ResourceValue | null = uResourceBundleFindByPath(uResourceBundle, keys);
  let string_: Bytes;
  if (item !== null) {
    const place: Place = { kind: PlaceKind.Keys, value: keys } as Place;
    let x: Bytes;
    if (item.res >>> 28 === URES_ALIAS) {
      x = uResourceBundleStringOfAlias(uResourceBundle, item, place);
    } else {
      const x2: Bytes | null = resGetDataString(item.entry.data, item.res);
      if (x2 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
      x = x2;
    }
    string_ = x;
  } else {
    const x = uResourceBundleFindInParents(uResourceBundle, keys);
    const item2 = x.item;
    const key: Bytes | null = x.key;
    let x2: Place;
    if (key !== null) {
      const value: usize | null = indexOfChar(key, 0);
      const to = value !== null ? value : 0;
      let x3: Bytes;
      if (to <= key.length) {
        const value2: Bytes = cut(key, 0, to);
        x3 = value2;
      } else {
        x3 = NOTHING;
      }
      x2 = { kind: PlaceKind.Keys, value: x3 };
    } else {
      x2 = { kind: PlaceKind.Unnamed };
    }
    let x3: Bytes;
    if (item2.res >>> 28 === URES_ALIAS) {
      x3 = uResourceBundleStringOfAlias(uResourceBundle, item2, x2);
    } else {
      const x4: Bytes | null = resGetDataString(item2.entry.data, item2.res);
      if (x4 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
      x3 = x4;
    }
    string_ = x3;
  }
  if (
    Math.trunc(string_.length / 2) === 4 &&
    isText(cut(string_, 0, 2), '\u0005"') &&
    isText(cut(string_, 2, 4), '\u0005"') &&
    isText(cut(string_, 4, 6), '\u0005"')
  )
    throw new ThrownUErrorCode(U_MISSING_RESOURCE_ERROR);
  return string_;
}

/** Passes the resource at `path`, or `bundle` if `path` is empty, to `sink`, first from this bundle and then from each ancestor. */
export function uresGetAllItemsWithFallback(bundle: Pinned<UResourceBundle>, path: Bytes, sink: DynResourceSink): void {
  let found: Pinned<UResourceBundle> | null = null as Pinned<UResourceBundle> | null;
  let bundle2: Pinned<UResourceBundle> = bundle;
  if (path.length !== 0) {
    found = pinned(uResourceBundleGetByKeyWithFallback(bundle2, path));
    bundle2 = found!;
  }
  for (let i = 1; i < MAX_ITERATIONS; i++) {
    sink.put(bundle2.resource);
    const x: Pinned<UResourceDataEntry> | null = bundle2.resource.entry.parent;
    if (x === null) return;
    const root = pinned(uResourceBundleRoot(x, bundle2.resource.validLocaleEntry));
    const x2: Pinned<SmallChars> | null = bundle2.path;
    const path2: Bytes = x2 !== null ? smallCharsDeref(x2) : NOTHING;
    let inParent: Pinned<UResourceBundle> | ThrownUErrorCode;
    if (path2.length === 0) {
      inParent = root;
    } else {
      let result: Pinned<UResourceBundle> | ThrownUErrorCode;
      try {
        result = pinned(uResourceBundleGetByKeyWithFallback(root, path2));
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      inParent = result;
    }
    if (!!(inParent instanceof ThrownUErrorCode)) return;
    const inParent2 = inParent as Pinned<UResourceBundle>;
    found = inParent2;
    bundle2 = found!;
  }
  throw new ThrownUErrorCode(U_TOO_MANY_ALIASES_ERROR);
}

/** Passes the target of `alias` to `put` and, if it is a table, the tables that it inherits from. */
export function putAliasTarget(alias: ResourceValue, put: (a: ResourceValue) => void): void {
  let target: Pinned<UResourceBundle> = pinned(resolveAlias(alias, null, { kind: PlaceKind.Unnamed }));
  put(target.resource);
  const public_ = target.resource.res >>> 28;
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
  if (x !== URES_TABLE) return;
  let entry: Pinned<UResourceDataEntry> = target.resource.entry;
  let aliases: u32 = 0 as u32;
  for (;;) {
    const x2: Pinned<UResourceDataEntry> | null = entry.parent;
    if (x2 === null) break;
    entry = x2;
    const x4 = x2.data.rootRes;
    const x3: Pinned<SmallChars> | null = target.path;
    const lent: Gc<Ref<Bytes>> = new Ref<Bytes>(x3 !== null ? smallCharsDeref(x3) : NOTHING);
    const res: u32 | null = resFindResource(x2.data, x4, lent);
    if (res === null) continue;
    let value: ResourceValue = new ResourceValue(x2, alias.validLocaleEntry, res);
    if (value.res >>> 28 === URES_ALIAS) {
      aliases = (aliases + 1) >>> 0;
      if (aliases === MAX_ITERATIONS) throw new ThrownUErrorCode(U_TOO_MANY_ALIASES_ERROR);
      target = pinned(resolveAlias(value, null, { kind: PlaceKind.Unnamed }));
      value = target.resource;
      entry = value.entry;
    }
    const public2 = value.res >>> 28;
    let x5: i32;
    switch (public2) {
      case URES_TABLE32:
      case URES_TABLE16: {
        x5 = URES_TABLE;
        break;
      }
      case URES_STRING_V2: {
        x5 = URES_STRING;
        break;
      }
      case URES_ARRAY16: {
        x5 = URES_ARRAY;
        break;
      }
      default: {
        x5 = public2;
      }
    }
    if (x5 !== URES_TABLE) throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
    put(value);
  }
}

/** Returns the `%%Parent` of `bundle`, even an inherited one (uz_Arab_AF skips uz_Arab), or else the truncated `locale_id`. */
export function getParentForFunctionalEquivalent(localeId2: Bytes, bundle: Pinned<UResourceBundle>): SmallChars {
  let result: Bytes | ThrownUErrorCode;
  try {
    const x: Bytes = uResourceBundleGetDataStringByKey(bundle, BYTES_25_25_PARENT);
    const to = Math.trunc(x.length / 2);
    let x2: Bytes;
    if (to > 0) {
      const to2 = to - 1;
      const units: Bytes = x.subarray(0, to2 * 2);
      x2 = units;
    } else {
      x2 = listed([]);
    }
    result = x2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  let result2: Pinned<SmallChars> | ThrownUErrorCode;
  try {
    if (result instanceof ThrownUErrorCode) throw result;
    const to = Math.trunc(result.length / 2);
    const chars2 = pinned(smallCharsDefault());
    if (
      !allFrom(0, to, i => {
        const c = load16(result, i * 2);
        const at = c >>> 5;
        return at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (c & 31))) !== 0;
      })
    ) {
      throw new ThrownUErrorCode(U_INVARIANT_CONVERSION_ERROR);
    }
    if (smallCharsDeref(chars2).length + to >= 0x7fffffff) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    const x2 = smallCharsReserveAppend(chars2, to);
    for (let i = 0; i < to; i++) {
      const item = load16(result, i * 2) & 255;
      smallCharsAdd(chars2, item);
    }
    result2 = chars2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = e;
  }
  if (!(result2 instanceof ThrownUErrorCode)) {
    const parent = result2 as Pinned<SmallChars>;
    if (!(smallCharsDeref(parent).length === 0)) return parent.moved();
  }
  let count = 0;
  for (const item of localeId2) {
    if (item === 0) break;
    count++;
  }
  let x: Bytes;
  if (count <= localeId2.length) {
    const value: Bytes = cut(localeId2, 0, count);
    x = value;
  } else {
    x = NOTHING;
  }
  const text: Bytes = ulocGetParent(x);
  const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  smallCharsAddAll(chars2, text);
  return chars2.moved();
}

/** Returns the bundle for `locale`, and its table `calendar` if neither needs fallback. */
export function openCalendars(locale: Bytes): [Pinned<UResourceBundle>, Pinned<UResourceBundle> | null] {
  let count = 0;
  for (const item of locale) {
    if (item === 0) break;
    count++;
  }
  let x: Bytes;
  if (count <= locale.length) {
    const value: Bytes = cut(locale, 0, count);
    x = value;
  } else {
    x = NOTHING;
  }
  const x2: [Pinned<UResourceBundle>, Opened] = uresOpenAndTell(null, x);
  const bundle = x2[0];
  const opened = x2[1];
  let result: ResourceValue | null | ThrownUErrorCode;
  try {
    result = uResourceBundleFindByPath(bundle, BYTES_CALENDAR);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  let calendars: Pinned<UResourceBundle> | null;
  done: {
    if (!(result instanceof ThrownUErrorCode) && result !== null) {
      const item = result as ResourceValue;
      if (opened === Opened.Requested) {
        let result2: Pinned<UResourceBundle> | null;
        try {
          result2 = pinned(uResourceBundleItem(bundle, item, BYTES_CALENDAR));
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result2 = null;
        }
        calendars = result2;
        break done;
      }
    }
    calendars = null;
  }
  return [bundle, calendars];
}

/** Returns the first `calendar/default` from `base_name` on, or nothing. */
export function defaultCalendar(baseName: Bytes): SmallChars {
  const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  smallCharsAddAll(chars2, baseName);
  let name: Pinned<SmallChars> = chars2;
  for (let i = 1; i < MAX_ITERATIONS; i++) {
    const x: [Pinned<UResourceBundle>, Pinned<UResourceBundle> | null] = openCalendars(smallCharsDeref(name));
    const bundle = x[0];
    const calendars: Pinned<UResourceBundle> | null = x[1];
    let x2: Bytes | null;
    if (calendars !== null) {
      let result: Bytes | null;
      try {
        const x3: Bytes = uResourceBundleGetDataStringByKey(calendars, DEFAULT_TAG);
        const to = Math.trunc(x3.length / 2);
        let x4: Bytes;
        if (to > 0) {
          const to2 = to - 1;
          const units: Bytes = x3.subarray(0, to2 * 2);
          x4 = units;
        } else {
          x4 = listed([]);
        }
        result = x4;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = null;
      }
      x2 = result;
    } else {
      x2 = null;
    }
    let x3: Pinned<SmallChars> | null;
    if (x2 !== null) {
      let result: Pinned<SmallChars> | null;
      try {
        const to = Math.trunc(x2.length / 2);
        const chars3 = pinned(smallCharsDefault());
        if (
          !allFrom(0, to, i2 => {
            const c = load16(x2, i2 * 2);
            const at = c >>> 5;
            return at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (c & 31))) !== 0;
          })
        ) {
          throw new ThrownUErrorCode(U_INVARIANT_CONVERSION_ERROR);
        }
        if (smallCharsDeref(chars3).length + to >= 0x7fffffff) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
        const x5 = smallCharsReserveAppend(chars3, to);
        for (let i2 = 0; i2 < to; i2++) {
          const item = load16(x2, i2 * 2) & 255;
          smallCharsAdd(chars3, item);
        }
        result = chars3;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = null;
      }
      x3 = result;
    } else {
      x3 = null;
    }
    const default_ = x3 ?? pinned(smallCharsDefault());
    const found = untilNul(bundle.resource.entry.name);
    if (!(smallCharsDeref(default_).length === 0) || isSame(found, ROOT_LOCALE_NAME)) return default_.moved();
    let x4: Pinned<SmallChars>;
    if (isSame(found, smallCharsDeref(name))) {
      x4 = pinned(getParentForFunctionalEquivalent(found, bundle));
    } else {
      const chars3 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
      smallCharsAddAll(chars3, found);
      x4 = chars3;
    }
    name = x4;
  }
  throw new ThrownUErrorCode(U_TOO_MANY_ALIASES_ERROR);
}

/** Returns the name of the first bundle from `base_name` on that has the calendar. After a failure there is only one round. */
export function bundleWithCalendar(baseName: Bytes, calendar: Bytes, status: Ref<true | ThrownUErrorCode>): Pinned<SmallChars> | null {
  const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  smallCharsAddAll(chars2, baseName);
  let name: Pinned<SmallChars> = chars2;
  for (let round = 1; round < MAX_ITERATIONS; round++) {
    let result: [Pinned<UResourceBundle>, Pinned<UResourceBundle> | null] | ThrownUErrorCode;
    try {
      let result2: [Pinned<UResourceBundle>, Pinned<UResourceBundle> | null];
      try {
        result2 = openCalendars(smallCharsDeref(name));
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        const code = e.error;
        status.value = new ThrownUErrorCode(code);
        throw new ThrownUErrorCode(e.error);
      }
      result = result2;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    let result2: [Pinned<UResourceBundle>, Pinned<UResourceBundle> | null] | null;
    try {
      if (result instanceof ThrownUErrorCode) throw result;
      result2 = result;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = null;
    }
    if (result2 === null) return null;
    const bundle = result2[0];
    const calendars: Pinned<UResourceBundle> | null = result2[1];
    let holds: boolean;
    if (calendars !== null) {
      let result3: Pinned<UResourceBundle> | ThrownUErrorCode;
      try {
        let count = 0;
        for (const item of calendar) {
          if (item === 0) break;
          count++;
        }
        let x: Bytes;
        if (count <= calendar.length) {
          const value: Bytes = cut(calendar, 0, count);
          x = value;
        } else {
          x = NOTHING;
        }
        result3 = pinned(uResourceBundleGetByKey(calendars, x));
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result3 = e;
      }
      holds = !(result3 instanceof ThrownUErrorCode);
    } else {
      holds = false;
    }
    if (holds) {
      const result3: Bytes = smallCharsDeref(name);
      const chars3 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
      smallCharsAddAll(chars3, result3.length === 0 ? ROOT_LOCALE_NAME : result3);
      return chars3;
    }
    if (smallCharsDeref(name).length === 0 || status.value instanceof ThrownUErrorCode) return null;
    const all = smallCharsDeref(name);
    let x: Bytes | null;
    if (0x200 <= all.length) {
      x = round === 1 ? cut(all, 0, 0x200) : null;
    } else {
      x = null;
    }
    const found: Bytes = x ?? smallCharsDeref(name);
    name = pinned(getParentForFunctionalEquivalent(found, bundle));
  }
  status.value = new ThrownUErrorCode(U_TOO_MANY_ALIASES_ERROR);
  return null;
}

export function findCalendarType(baseName: Bytes, requested: Bytes): Buf {
  let status: true | ThrownUErrorCode = true as true | ThrownUErrorCode;
  let result: Pinned<SmallChars> | ThrownUErrorCode;
  try {
    let result2: Pinned<SmallChars>;
    try {
      result2 = pinned(defaultCalendar(baseName));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      const code = e.error;
      status = new ThrownUErrorCode(code);
      throw new ThrownUErrorCode(e.error);
    }
    result = result2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  let result2: Pinned<SmallChars>;
  try {
    if (result instanceof ThrownUErrorCode) throw result;
    result2 = result;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = pinned(smallCharsDefault());
  }
  let calendar: Bytes = requested.length === 0 ? smallCharsDeref(result2) : requested;
  const lent = new Ref<true | ThrownUErrorCode>(status);
  const result3 = bundleWithCalendar(baseName, calendar, lent);
  status = lent.value;
  let bundle: Pinned<SmallChars> | null = result3;
  if (bundle === null && !isSame(calendar, smallCharsDeref(result2))) {
    calendar = smallCharsDeref(result2);
    const lent2 = new Ref<true | ThrownUErrorCode>(status);
    const result4 = bundleWithCalendar(baseName, calendar, lent2);
    status = lent2.value;
    bundle = result4;
  }
  const result4 = status;
  if (result4 instanceof ThrownUErrorCode) throw result4;
  const x: Pinned<SmallChars> | null = bundle;
  if (x === null) throw new ThrownUErrorCode(U_MISSING_RESOURCE_ERROR);
  const equivalent = pinned(tryConcat_U8([smallCharsDeref(x), BYTES_40_CALENDAR_3D, calendar]));
  if (equivalent.length > FIND_CALENDAR_TYPE_CAPACITY) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const to = FIND_CALENDAR_TYPE_CAPACITY - 1;
  const terminated: Bytes = to <= equivalent.length ? cut(equivalent.room, 0, to) : equivalent.bytes();
  let count = 0;
  for (const item of terminated) {
    if (item === 0) break;
    count++;
  }
  let x2: Bytes;
  if (count <= terminated.length) {
    const value: Bytes = cut(terminated, 0, count);
    x2 = value;
  } else {
    x2 = NOTHING;
  }
  const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  const sink: DynTextSink = new SmallCharsAsTextSink(chars2);
  ulocimpGetKeywordValueTo(x2, BYTES_CALENDAR, sink);
  let x4: Pinned<Buf>;
  if (chars2.len <= 64) {
    x4 = pinned(Buf.of(cut(chars2.inline, 0, chars2.len)));
  } else {
    const result5 = chars2.heap;
    if (result5 instanceof ThrownUErrorCode) throw result5;
    x4 = result5;
  }
  return x4.moved();
}

/** Returns the keyword if a bundle has that calendar, else the default. ICU4C: uresbund.cpp, ures_getFunctionalEquivalent */
export function uresGetCalendarType(localeId2: Bytes): Buf {
  const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  const sink: DynTextSink = new SmallCharsAsTextSink(chars2);
  ulocimpGetKeywordValueTo(localeId2, BYTES_CALENDAR, sink);
  let x2: Pinned<Buf>;
  if (chars2.len <= 64) {
    x2 = pinned(Buf.of(cut(chars2.inline, 0, chars2.len)));
  } else {
    const result = chars2.heap;
    if (result instanceof ThrownUErrorCode) throw result;
    x2 = result;
  }
  if (isSame(x2.bytes(), DEFAULT_TAG)) x2.length = 0;
  const baseName = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  icuCommonUlocUlocCanonicalize(localeId2, Form.BaseName, new SmallCharsAsTextSink(baseName));
  return findCalendarType(smallCharsDeref(baseName), x2.bytes());
}
