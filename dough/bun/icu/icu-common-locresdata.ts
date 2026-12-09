// Made by tools/from-rust/bun.sh.
import { ch, load16 } from "dough";
import { Ref } from "../rust/core.ts";
import { allFrom } from "../rust/lists.ts";
import { isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, listed } from "../rust/buf.ts";
import { pinned } from "../rust/vec.ts";
import {
  ULOC_LAYOUT_BTT,
  ULOC_LAYOUT_LTR,
  ULOC_LAYOUT_RTL,
  ULOC_LAYOUT_TTB,
  ULOC_LAYOUT_UNKNOWN,
  U_ILLEGAL_ARGUMENT_ERROR,
  U_INTERNAL_PROGRAM_ERROR,
  U_INVARIANT_CONVERSION_ERROR,
  U_RESOURCE_TYPE_MISMATCH,
} from "./constants-3.ts";
import { Form } from "./records-3.ts";
import { Opened } from "./records-7.ts";
import { ResourceTable, ResourceValue } from "./records-8.ts";
import { SmallChars } from "./records-9.ts";
import { UResOpenType, UResourceBundle } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_ALIAS, BYTES_CHARACTERS } from "./literals.ts";
import { BYTES_LAYOUT, BYTES_METADATA, BYTES_REPLACEMENT } from "./literals-2.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { DEPRECATEDLANGS } from "./tables-3.ts";
import { DEPRECATED_COUNTRIES } from "./tables-5.ts";
import { SmallCharsAsTextSink } from "./behind.ts";
import { smallCharsAdd, smallCharsDefault, smallCharsDeref, smallCharsReserveAppend } from "./icu-common-charstr.ts";
import { findRow_26, findRow_38 } from "./model-bun-icu-common.ts";
import { icuCommonUlocUlocCanonicalize } from "./icu-common-uloc-2.ts";
import { entryOpenDirect, openWithType } from "./icu-common-uresbund-2.ts";
import { uResourceBundleGetByKeyWithFallback, uResourceBundleRoot } from "./icu-common-uresbund-3.ts";
import { uResourceBundleGetStringByKeyWithFallback } from "./icu-common-uresbund-4.ts";
import { resGetDataString } from "./icu-common-uresdata.ts";
import { resourceTableGet, resourceValueGetTable } from "./icu-common-uresdata-2.ts";

export function ulocGetTableStringWithFallback(
  tree: Bytes | null,
  locale: Bytes,
  tableKey: Bytes,
  subTableKey: Bytes | null,
  itemKey: Bytes,
): Bytes {
  let result: Pinned<UResourceBundle> | ThrownUErrorCode;
  try {
    const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
    result = pinned(
      uResourceBundleGetByKeyWithFallback(pinned(openWithType(tree, locale, UResOpenType.LocaleDefaultRoot, lent)), tableKey),
    );
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  let result2: Pinned<UResourceBundle>;
  try {
    if (result instanceof ThrownUErrorCode) throw result;
    result2 = result;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
  }
  let table: Pinned<UResourceBundle> = result2;
  if (subTableKey !== null) table = pinned(uResourceBundleGetByKeyWithFallback(table, subTableKey));
  let result3: Bytes;
  try {
    const x: Bytes = uResourceBundleGetStringByKeyWithFallback(table, itemKey);
    const to = Math.trunc(x.length / 2);
    let x2: Bytes;
    if (to > 0) {
      const to2 = to - 1;
      const units: Bytes = x.subarray(0, to2 * 2);
      x2 = units;
    } else {
      x2 = listed([]);
    }
    result3 = x2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    const missing = e.error;
    const current: Bytes | null = isText(tableKey, "Countries")
      ? findRow_26(DEPRECATED_COUNTRIES, itemKey)
      : isText(tableKey, "Languages") && itemKey.length === 2
        ? findRow_38(DEPRECATEDLANGS, itemKey)
        : null;
    if (current === null) throw new ThrownUErrorCode(missing);
    const x2: Bytes = uResourceBundleGetStringByKeyWithFallback(table, current);
    const to = Math.trunc(x2.length / 2);
    let x3: Bytes;
    if (to > 0) {
      const to2 = to - 1;
      const units: Bytes = x2.subarray(0, to2 * 2);
      x3 = units;
    } else {
      x3 = listed([]);
    }
    result3 = x3;
  }
  return result3;
}

export function locresdataUlocGetCharacterOrientation(localeId2: Bytes): i32 {
  const canonical = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  icuCommonUlocUlocCanonicalize(localeId2, Form.Canonical, new SmallCharsAsTextSink(canonical));
  const value: Bytes = ulocGetTableStringWithFallback(null, smallCharsDeref(canonical), BYTES_LAYOUT, null, BYTES_CHARACTERS);
  const to = Math.trunc(value.length / 2);
  let x: u8 | null | undefined;
  if (0 < to) {
    const x2 = load16(value, 0);
    x = x2 <= 255 ? x2 : null;
  } else {
    x = undefined;
  }
  if (x === undefined) return ULOC_LAYOUT_UNKNOWN;
  if (x !== undefined && x !== null && x === ch("b")) return ULOC_LAYOUT_BTT;
  if (x !== undefined && x !== null && x === ch("l")) return ULOC_LAYOUT_LTR;
  if (x !== undefined && x !== null && x === ch("r")) return ULOC_LAYOUT_RTL;
  if (x !== undefined && x !== null && x === ch("t")) return ULOC_LAYOUT_TTB;
  throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
}

/** Returns what replaces a deprecated code in the linked data. `kind` is "language" or "territory". */
export function findReplacement(kind: Bytes, code: Bytes): Pinned<SmallChars> | null {
  let result: Pinned<UResourceBundle> | null;
  try {
    const x = entryOpenDirect(null, BYTES_METADATA);
    result = pinned(uResourceBundleRoot(x, x));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  let value: ResourceValue = result.resource;
  const all: Lasting<Bytes[]> = [BYTES_ALIAS, kind, code, BYTES_REPLACEMENT];
  for (const key of all) {
    let result2: Pinned<ResourceTable> | null;
    try {
      result2 = resourceValueGetTable(value);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = null;
    }
    if (result2 === null) return null;
    const x: ResourceValue | null = resourceTableGet(result2, key);
    if (x === null) return null;
    value = x as ResourceValue;
  }
  let result2: Pinned<SmallChars> | null;
  try {
    let result3: Bytes | null;
    try {
      const x: Bytes | null = resGetDataString(value.entry.data, value.res);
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
      result3 = x2;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result3 = null;
    }
    if (result3 === null) return null;
    const to = Math.trunc(result3.length / 2);
    const chars2 = pinned(smallCharsDefault());
    if (
      !allFrom(0, to, i => {
        const c = load16(result3, i * 2);
        const at = c >>> 5;
        return at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (c & 31))) !== 0;
      })
    ) {
      throw new ThrownUErrorCode(U_INVARIANT_CONVERSION_ERROR);
    }
    if (smallCharsDeref(chars2).length + to >= 0x7fffffff) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    const x2 = smallCharsReserveAppend(chars2, to);
    for (let i = 0; i < to; i++) {
      const item = load16(result3, i * 2) & 255;
      smallCharsAdd(chars2, item);
    }
    result2 = chars2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = null;
  }
  return result2;
}
