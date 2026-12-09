// Made by tools/from-rust/bun.sh.
import { load16 } from "dough";
import { NOTHING, cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { indexOfChar, listed } from "../rust/buf.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { UResourceBundle } from "./records-10.ts";
import { BYTES_VIEW_EMPTY_U162, DATA_STRING_EMPTY } from "./tables-6.ts";
import { uResourceBundleAdvance, uResourceBundleGetDataStringByIndex } from "./icu-common-uresbund-3.ts";
import { resourceDataKeyByIndex } from "./icu-common-uresdata.ts";

/** Returns the next string, or `None` if the item is not a string, and its key if `bundle` is a table. */
export function uresGetNextString(bundle: Pinned<UResourceBundle>): [Bytes | null, Bytes | null] {
  const x: Bytes | null = resourceDataKeyByIndex(bundle.resource.entry.data, bundle.resource.res, bundle.next);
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
  const index = uResourceBundleAdvance(bundle);
  return [uResourceBundleGetDataStringByIndex(bundle, index), x2];
}

export function uresGetNextUnicodeString(bundle: Pinned<UResourceBundle>): [Pinned<Vec<u16>>, Bytes | null] {
  const x: [Bytes | null, Bytes | null] = uresGetNextString(bundle);
  const s: Bytes | null = x[0];
  const key: Bytes | null = x[1];
  const rows: Bytes = s !== null ? s : DATA_STRING_EMPTY;
  const to = Math.trunc(rows.length / 2);
  let x2: Bytes;
  if (to > 0) {
    const to2 = to - 1;
    const units: Bytes = rows.subarray(0, to2 * 2);
    x2 = units;
  } else {
    x2 = listed([]);
  }
  const to2 = Math.trunc(x2.length / 2);
  const all = pinned(new Vec<u16>());
  all.reserve(0 + to2);
  for (let i = 0; i < to2; i++) {
    all.push(load16(x2, i * 2));
  }
  return [all, key];
}

export function uresGetStringByIndex(bundle: Pinned<UResourceBundle>, index: usize): Bytes | null {
  const x: Bytes | null = uResourceBundleGetDataStringByIndex(bundle, index);
  let x2: Bytes | null;
  if (x !== null) {
    const to = Math.trunc(x.length / 2);
    let x3: Bytes;
    if (to > 0) {
      const to2 = to - 1;
      const units: Bytes = x.subarray(0, to2 * 2);
      x3 = units;
    } else {
      x3 = listed([]);
    }
    x2 = x3;
  } else {
    x2 = null;
  }
  return x2;
}

export function uresGetUnicodeStringByIndex(bundle: Pinned<UResourceBundle>, index: usize): Vec<u16> {
  const x: Bytes | null = uresGetStringByIndex(bundle, index);
  const rows: Bytes = x !== null ? x : BYTES_VIEW_EMPTY_U162;
  const to = Math.trunc(rows.length / 2);
  const all = pinned(new Vec<u16>());
  all.reserve(0 + to);
  for (let i = 0; i < to; i++) {
    all.push(load16(rows, i * 2));
  }
  return all.moved();
}
