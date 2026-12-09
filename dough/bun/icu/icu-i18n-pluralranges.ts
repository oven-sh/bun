// Made by tools/from-rust/bun.sh.
import { load16 } from "dough";
import { allFrom } from "../rust/lists.ts";
import { NOTHING, cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, listed } from "../rust/buf.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { oneOf } from "../rust/pointers.ts";
import type { One } from "../rust/pointers.ts";
import { U_ILLEGAL_ARGUMENT_ERROR, U_INVARIANT_CONVERSION_ERROR, U_RESOURCE_TYPE_MISMATCH } from "./constants-3.ts";
import type { Items } from "./records-4.ts";
import { PluralForm, ResourceValue } from "./records-8.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_LOCALES_2F, BYTES_PLURALRANGES } from "./literals-2.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { StandardPluralRangesAsResourceSink } from "./behind.ts";
import { tryConcat_U8 } from "./model-bun-icu-common.ts";
import { pluralFormFromKeywordUnits_MapIterU8s2Fn } from "./icu-i18n-standardplural.ts";
import { entryOpenDirect } from "./icu-common-uresbund-2.ts";
import { uResourceBundleRoot } from "./icu-common-uresbund-3.ts";
import { uResourceBundleGetStringByKeyWithFallback, uresGetAllItemsWithFallback } from "./icu-common-uresbund-4.ts";
import { resGetDataString, resourceDataItemAt } from "./icu-common-uresdata.ts";
import { resourceValueGetArray } from "./icu-common-uresdata-2.ts";

export function standardPluralRangesPut(standardPluralRanges: Lasting<Lasting<(PluralForm | null)[]>[]>, value: ResourceValue): void {
  const self = resourceValueGetArray(value);
  const origin = self.origin;
  const items = self.items;
  const length = items.second;
  for (let i = 0; i < length; i++) {
    const entry = new ResourceValue(origin.entry, origin.validLocaleEntry, resourceDataItemAt(origin.entry.data, items, i));
    const keywords = resourceValueGetArray(entry);
    const x2 = keywords.items;
    const length2 = x2.second;
    if (length2 !== 3) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
    const forms: Lasting<PluralForm[]> = [PluralForm.Other, PluralForm.Other, PluralForm.Other];
    const origin2 = keywords.origin;
    const items2 = keywords.items as Items;
    const length3 = items2.second;
    const count = Math.min(3, length3);
    for (let i2 = 0; i2 < count; i2++) {
      const keyword = new ResourceValue(origin2.entry, origin2.validLocaleEntry, resourceDataItemAt(origin2.entry.data, items2, i2));
      const x: Bytes | null = resGetDataString(keyword.entry.data, keyword.res);
      if (x === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
      const to = Math.trunc(x.length / 2);
      let x3: Bytes;
      if (to > 0) {
        const to2 = to - 1;
        const units: Bytes = x.subarray(0, to2 * 2);
        x3 = units;
      } else {
        x3 = listed([]);
      }
      const to2 = Math.trunc(x3.length / 2);
      const all: Pinned<Vec<u16>> = pinned(new Vec<u16>());
      all.reserve(0 + to2);
      for (let i3 = 0; i3 < to2; i3++) {
        all.push(load16(x3, i3 * 2));
      }
      const x4: PluralForm | null = pluralFormFromKeywordUnits_MapIterU8s2Fn(all.all());
      if (x4 === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
      forms[i2] = x4;
    }
    const first = forms[0];
    const second = forms[1];
    const result = forms[2];
    const row: Lasting<(PluralForm | null)[]> | null = first < 6 ? standardPluralRanges[first] : null;
    const form: One<PluralForm | null> | null = row !== null ? (second < 6 ? oneOf<PluralForm | null>(row, second) : null) : null;
    if (form !== null) {
      if (form[0] === null) form[0] = result;
    }
  }
}

/** A language without data is not an error. */
export function standardPluralRangesForLanguage(language: Bytes): Lasting<Lasting<(PluralForm | null)[]>[]> {
  const result: Lasting<Lasting<(PluralForm | null)[]>[]> = [
    [null, null, null, null, null, null],
    [null, null, null, null, null, null],
    [null, null, null, null, null, null],
    [null, null, null, null, null, null],
    [null, null, null, null, null, null],
    [null, null, null, null, null, null],
  ];
  const x = entryOpenDirect(null, BYTES_PLURALRANGES);
  const rb = pinned(uResourceBundleRoot(x, x));
  let result2: Bytes | ThrownUErrorCode;
  try {
    const x2: Bytes = uResourceBundleGetStringByKeyWithFallback(rb, pinned(tryConcat_U8([BYTES_LOCALES_2F, language])).bytes());
    const to = Math.trunc(x2.length / 2);
    let x3: Bytes;
    if (to > 0) {
      const to2 = to - 1;
      const units: Bytes = x2.subarray(0, to2 * 2);
      x3 = units;
    } else {
      x3 = listed([]);
    }
    result2 = x3;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = e;
  }
  if (!!(result2 instanceof ThrownUErrorCode)) return result.map(x => x.slice());
  const set: Bytes = result2 as Bytes;
  const path = pinned(Buf.ofText("rules/"));
  const to = Math.trunc(set.length / 2);
  if (
    !allFrom(0, to, i => {
      const c = load16(set, i * 2);
      const at = c >>> 5;
      return at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (c & 31))) !== 0;
    })
  ) {
    throw new ThrownUErrorCode(U_INVARIANT_CONVERSION_ERROR);
  }
  if (path.length + to >= 0x7fffffff) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  path.reserve(to);
  for (let i = 0; i < to; i++) {
    path.push(load16(set, i * 2) & 255);
  }
  let count = 0;
  for (const item of path.bytes()) {
    if (item === 0) break;
    count++;
  }
  let x2: Bytes;
  if (count <= path.length) {
    const value: Bytes = cut(path.room, 0, count);
    x2 = value;
  } else {
    x2 = NOTHING;
  }
  uresGetAllItemsWithFallback(rb, x2, new StandardPluralRangesAsResourceSink(result));
  return result.map(x => x.slice());
}

export function standardPluralRangesResolve(
  standardPluralRanges: Lasting<Lasting<(PluralForm | null)[]>[]>,
  first: PluralForm,
  second: PluralForm,
): PluralForm {
  const row: Lasting<(PluralForm | null)[]> | null = first < 6 ? standardPluralRanges[first] : null;
  let x: PluralForm | null;
  if (row !== null) {
    const f = (row2: Lasting<(PluralForm | null)[]>): PluralForm | null => {
      if (!(second < 6)) return null;
      return row2[second];
    };
    x = f(row);
  } else {
    x = null;
  }
  return x ?? PluralForm.Other;
}
