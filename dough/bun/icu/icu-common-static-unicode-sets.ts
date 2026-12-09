// Made by tools/from-rust/bun.sh.
import { load16, load32 } from "dough";
import { Ref } from "../rust/core.ts";
import { NOTHING, cut, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { encodeUtf16, indexOfChar } from "../rust/buf.ts";
import { Vec, pinned, vecOf } from "../rust/vec.ts";
import { UBIDI_BIDI_CONTROL_SHIFT } from "./constants-2.ts";
import { UPROPS_VARIATION_SELECTOR, U_SPACE_SEPARATOR } from "./constants-3.ts";
import { Opened } from "./records-7.ts";
import { ResourceValue } from "./records-8.ts";
import { UResOpenType } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_PARSE, BYTES_ROOT } from "./literals-2.ts";
import { IS_VALID, UBIDI_PROPS_TRIE } from "./tables-5.ts";
import { PROPS_TRIE, PROPS_VECTORS, PROPS_VECTORS_TRIE } from "./tables-6.ts";
import { FnAsResourceSink } from "./behind.ts";
import { uTrie2IndexFromCp } from "./icu-common-utrie2.ts";
import { unicodeSetFromPattern } from "./icu-common-uniset-props-2.ts";
import { openWithType } from "./icu-common-uresbund-2.ts";
import { uresGetAllItemsWithFallback } from "./icu-common-uresbund-4.ts";
import { resourceDataItemAt, resourceDataKeyAt } from "./icu-common-uresdata.ts";
import { resourceValueGetArray, resourceValueGetTable, resourceValueGetUnicodeString } from "./icu-common-uresdata-2.ts";
import { ucharGet16 } from "./icu-common-uchar.ts";
import { deferOom_VecU16 } from "./icu-common-memory.ts";

/** Checks the arrays of patterns `parse/<context>/<strictness>`. ICU4C: static_unicode_sets.cpp, ParseDataSink */
export function checkParseData(): void {
  const all: Lasting<u16[]> = encodeUtf16(".,+-$\xc2\xa3\xe2\x82\xb9\xc2\xa5\xe2\x82\xa9%\xe2\x80\xb0\xe2\x80\x99");
  let result: Pinned<Vec<u16>> | ThrownUErrorCode;
  try {
    result = pinned(vecOf<u16>(all));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  const signs = deferOom_VecU16(result) ?? pinned(new Vec<u16>());
  const sink = (value: ResourceValue): void => {
    const self = resourceValueGetTable(value);
    const origin = self.origin;
    const keys = self.keys;
    const items = self.items;
    const length = items.second;
    for (let i = 0; i < length; i++) {
      const key: Bytes = resourceDataKeyAt(origin.entry.data, keys, i);
      const value2 = new ResourceValue(origin.entry, origin.validLocaleEntry, resourceDataItemAt(origin.entry.data, items, i));
      const value3: usize | null = indexOfChar(key, 0);
      const to = value3 !== null ? value3 : 0;
      let x: Bytes;
      if (to <= key.length) {
        const value4: Bytes = cut(key, 0, to);
        x = value4;
      } else {
        x = NOTHING;
      }
      const x2: Bytes = x;
      if (isText(x2, "date")) continue;
      const self2 = resourceValueGetTable(value2);
      const origin2 = self2.origin;
      const keys2 = self2.keys;
      const items2 = self2.items;
      const length2 = items2.second;
      for (let i2 = 0; i2 < length2; i2++) {
        const key2: Bytes = resourceDataKeyAt(origin2.entry.data, keys2, i2);
        const value4 = new ResourceValue(origin2.entry, origin2.validLocaleEntry, resourceDataItemAt(origin2.entry.data, items2, i2));
        const value5: usize | null = indexOfChar(key2, 0);
        const to2 = value5 !== null ? value5 : 0;
        let x3: Bytes;
        if (to2 <= key2.length) {
          const value6: Bytes = cut(key2, 0, to2);
          x3 = value6;
        } else {
          x3 = NOTHING;
        }
        const x32: Bytes = x3;
        const self3 = resourceValueGetArray(value4);
        const origin3 = self3.origin;
        const items3 = self3.items;
        const length3 = items3.second;
        for (let i3 = 0; i3 < length3; i3++) {
          const value6 = new ResourceValue(origin3.entry, origin3.validLocaleEntry, resourceDataItemAt(origin3.entry.data, items3, i3));
          const pattern = pinned(resourceValueGetUnicodeString(value6));
          const all2: Lasting<u16[]> = pattern.all();
          if (all2.some(x4 => signs.all().includes(x4))) pinned(unicodeSetFromPattern(pattern.all()));
        }
      }
    }
  };
  const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
  uresGetAllItemsWithFallback(
    pinned(openWithType(null, BYTES_ROOT, UResOpenType.LocaleDefaultRoot, lent)),
    BYTES_PARSE,
    new FnAsResourceSink(sink),
  );
}

export function hasValidParseData(): boolean {
  "use noinline";
  let result: boolean | ThrownUErrorCode;
  try {
    const value = IS_VALID.value;
    let x: boolean;
    if (value !== null) {
      x = value;
    } else {
      let result2: true | ThrownUErrorCode;
      try {
        checkParseData();
        result2 = true;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result2 = e;
      }
      const x2 = !(result2 instanceof ThrownUErrorCode);
      if (IS_VALID.value === null) {
        IS_VALID.value = null as boolean | null;
        IS_VALID.value = x2 as boolean | null;
      }
      x = IS_VALID.value!;
    }
    result = x;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  const x: boolean | ThrownUErrorCode = result;
  const y = true as boolean | ThrownUErrorCode;
  return x instanceof ThrownUErrorCode ? y instanceof ThrownUErrorCode && x.error === y.error : !(y instanceof ThrownUErrorCode) && x === y;
}

/** `[[:Zs:][\u0009][:Bidi_Control:][:Variation_Selector:]]`, or nothing if the data for parsing are not valid. */
export function isDefaultIgnorable(c: u32): boolean {
  let holds: boolean = (ucharGet16(PROPS_TRIE, c) & 31) === U_SPACE_SEPARATOR || c === 9;
  if (!holds) {
    const to = Math.trunc(UBIDI_PROPS_TRIE.index.length / 2);
    const at = uTrie2IndexFromCp(UBIDI_PROPS_TRIE, UBIDI_PROPS_TRIE.indexLength, c);
    let x: u16;
    if (at < to) {
      const bytes = cut(UBIDI_PROPS_TRIE.index, at * 2, at * 2 + 2);
      x = load16(bytes, 0);
    } else {
      x = 0;
    }
    holds = ((x >> UBIDI_BIDI_CONTROL_SHIFT) & 1) !== 0;
  }
  let holds2: boolean = holds;
  if (!holds2) {
    const to = Math.trunc(PROPS_VECTORS.length / 4);
    const at = ucharGet16(PROPS_VECTORS_TRIE, c) + 1;
    let x: u32;
    if (at < to) {
      const bytes = cut(PROPS_VECTORS, at * 4, at * 4 + 4);
      x = load32(bytes, 0);
    } else {
      x = 0;
    }
    holds2 = (x & (1 << UPROPS_VARIATION_SELECTOR)) !== 0;
  }
  return holds2 && hasValidParseData();
}
