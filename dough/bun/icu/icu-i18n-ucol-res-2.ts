// Made by tools/from-rust/bun.sh.
import { load16 } from "dough";
import { Ref } from "../rust/core.ts";
import { allFrom } from "../rust/lists.ts";
import { NOTHING, cut, isSame, isText, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, indexOfChar, listed } from "../rust/buf.ts";
import { pinned } from "../rust/vec.ts";
import { untilNul } from "../rust/pointers.ts";
import {
  URES_ARRAY,
  URES_ARRAY16,
  URES_STRING,
  URES_STRING_V2,
  URES_TABLE,
  URES_TABLE16,
  URES_TABLE32,
  U_ILLEGAL_ARGUMENT_ERROR,
  U_INVARIANT_CONVERSION_ERROR,
  U_RESOURCE_TYPE_MISMATCH,
} from "./constants-3.ts";
import { ItemKind, KeywordValues } from "./records-4.ts";
import type { Item } from "./records-4.ts";
import { Opened } from "./records-7.ts";
import { ResourceValue } from "./records-8.ts";
import { UResOpenType } from "./records-10.ts";
import { ThrownFromBytesUntilNulError, ThrownNulError, ThrownUErrorCode } from "./records-11.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { COLLATIONS, U_ICUDATA_COLL } from "./tables-3.ts";
import { KeywordValuesAsResourceSink } from "./behind.ts";
import { keywordValuesDefault } from "./icu-i18n-ucol-res.ts";
import { openWithType } from "./icu-common-uresbund-2.ts";
import { uresGetAllItemsWithFallback } from "./icu-common-uresbund-4.ts";
import { resGetDataString, resourceDataItemAt, resourceDataKeyAt } from "./icu-common-uresdata.ts";
import { resourceValueGetTable } from "./icu-common-uresdata-2.ts";
import { fromBytesUntilNul } from "./model-core-ffi.ts";
import { newCString_U8s } from "./model-alloc-ffi.ts";

export function keywordValuesForLocale(locale: Bytes): KeywordValues {
  const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
  const bundle = pinned(openWithType(U_ICUDATA_COLL, locale, UResOpenType.LocaleDefaultRoot, lent));
  const values: Gc<Ref<Pinned<KeywordValues>>> = new Ref<Pinned<KeywordValues>>(pinned(keywordValuesDefault()));
  uresGetAllItemsWithFallback(bundle, COLLATIONS, new KeywordValuesAsResourceSink(values.value));
  return values.value.moved();
}

export function keywordValuesPut(keywordValues2: Pinned<KeywordValues>, value: ResourceValue): void {
  const self = resourceValueGetTable(value);
  const origin = self.origin;
  const keys = self.keys;
  const items = self.items;
  const length = items.second;
  for (let i = 0; i < length; i++) {
    const dataKey: Bytes = resourceDataKeyAt(origin.entry.data, keys, i);
    const value2 = new ResourceValue(origin.entry, origin.validLocaleEntry, resourceDataItemAt(origin.entry.data, items, i));
    const value3: usize | null = indexOfChar(dataKey, 0);
    const to = value3 !== null ? value3 : 0;
    let x: Bytes;
    if (to <= dataKey.length) {
      const value4: Bytes = cut(dataKey, 0, to);
      x = value4;
    } else {
      x = NOTHING;
    }
    const public_ = value2.res >>> 28;
    let x2: i32;
    switch (public_) {
      case URES_TABLE32:
      case URES_TABLE16: {
        x2 = URES_TABLE;
        break;
      }
      case URES_STRING_V2: {
        x2 = URES_STRING;
        break;
      }
      case URES_ARRAY16: {
        x2 = URES_ARRAY;
        break;
      }
      default: {
        x2 = public_;
      }
    }
    if (x2 === URES_STRING && keywordValues2.default_ === null && isText(x, "default")) {
      const default_ = pinned(new Buf());
      const x3: Bytes | null = resGetDataString(value2.entry.data, value2.res);
      if (x3 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
      const to2 = Math.trunc(x3.length / 2);
      let x4: Bytes;
      if (to2 > 0) {
        const to3 = to2 - 1;
        const units: Bytes = x3.subarray(0, to3 * 2);
        x4 = units;
      } else {
        x4 = listed([]);
      }
      const to3 = Math.trunc(x4.length / 2);
      if (
        !allFrom(0, to3, i2 => {
          const c = load16(x4, i2 * 2);
          const at = c >>> 5;
          return at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (c & 31))) !== 0;
        })
      ) {
        throw new ThrownUErrorCode(U_INVARIANT_CONVERSION_ERROR);
      }
      if (default_.length + to3 >= 0x7fffffff) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
      default_.reserve(to3);
      for (let i2 = 0; i2 < to3; i2++) {
        default_.push(load16(x4, i2 * 2) & 255);
      }
      if (default_.length !== 0) {
        let count = 0;
        for (const item of default_.bytes()) {
          if (item === 0) break;
          count++;
        }
        let x5: Bytes;
        if (count <= default_.length) {
          const value4: Bytes = cut(default_.room, 0, count);
          x5 = value4;
        } else {
          x5 = NOTHING;
        }
        const x52: Bytes = x5;
        keywordValues2.others.retain((other: Bytes): boolean => !isSame(other, x52));
        let result: Bytes;
        try {
          result = newCString_U8s(x52);
        } catch (e) {
          if (!(e instanceof ThrownNulError)) throw e;
          throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
        }
        keywordValues2.default_ = result;
      }
    } else if (x2 === URES_TABLE) {
      let holds: boolean = !startsWithText(x, "private-");
      if (holds) {
        const x3: Bytes | null = keywordValues2.default_;
        const all: Lasting<Bytes[]> = x3 !== null ? [untilNul(x3)] : [];
        const all2: Lasting<Bytes[]> = keywordValues2.others.all();
        let found: boolean = false;
        outer2: {
          for (const item of all) {
            if (isSame(item, x)) {
              found = true;
              break outer2;
            }
          }
          for (const item of all2) {
            if (isSame(item, x)) {
              found = true;
              break outer2;
            }
          }
        }
        holds = !found;
      }
      if (holds) {
        let result: Bytes | null;
        try {
          result = fromBytesUntilNul(dataKey);
        } catch (e) {
          if (!(e instanceof ThrownFromBytesUntilNulError)) throw e;
          result = null;
        }
        let x3: Bytes;
        if (result !== null) {
          const value4: Bytes = result as Bytes;
          x3 = value4;
        } else {
          x3 = NOTHING;
        }
        keywordValues2.others.push(x3);
      }
    }
  }
}

export function keywordValuesNext(keywordValues2: Pinned<KeywordValues>): Item | null {
  keywordValues2.next++;
  const all2: Lasting<Bytes[]> = keywordValues2.others.all();
  const x2: Bytes | null = keywordValues2.default_;
  const all3: Lasting<Bytes[]> = x2 !== null ? [untilNul(x2)] : [];
  const all4: Lasting<Bytes[]> = keywordValues2.others.all();
  let found: Bytes | null = null;
  let count = 0;
  outer: {
    for (const item of all3) {
      if (!(count++ >= keywordValues2.next - 1)) continue;
      found = item;
      break outer;
    }
    for (const item of all4) {
      if (!(count++ >= keywordValues2.next - 1)) continue;
      found = item;
      break outer;
    }
  }
  const result: Bytes | null = found;
  return result !== null ? { kind: ItemKind.Chars, value: result } : null;
}
