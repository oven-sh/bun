// Made by tools/from-rust/bun.sh.
import { load32 } from "dough";
import { Ref } from "../rust/core.ts";
import { cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { usizeOfInt } from "../rust/integers.ts";
import { DICTIONARYDATA_MAX_DELTA, IX_STRING_TRIE_OFFSET, IX_TRANSFORM, IX_TRIE_TYPE } from "./constants.ts";
import {
  TRANSFORM_OFFSET_MASK,
  TRANSFORM_TYPE_MASK,
  TRANSFORM_TYPE_OFFSET,
  TRIE_TYPE_BYTES,
  TRIE_TYPE_MASK,
  TRIE_TYPE_UCHARS,
} from "./constants-2.ts";
import { DictionaryMatcherKind } from "./records-3.ts";
import type { DictionaryMatcher } from "./records-3.ts";
import { StringTrieBytesViewU162 } from "./records-9.ts";
import { StringTrieU8s, UStringTrieResult } from "./records-10.ts";
import { EMPTY_TRIE } from "./tables-3.ts";
import { withTrieOfDictionaryMatcher } from "./members.ts";
import { getSupplementary } from "./icu-common-utf16.ts";
import {
  stringTrieLinearMatchNext_BytesViewU162,
  stringTrieLinearMatchNext_U8s,
  stringTrieNextImpl_BytesViewU162,
  stringTrieNextImpl_U8s,
  trieUnitsValueAt_BytesViewU162,
  trieUnitsValueAt_U8s,
} from "./icu-common-ustringtrie.ts";

/** Transforms the code point `delta + offset`. One outside the range gets the byte of U+200D. */
export function dictionarydataTransform(delta: i32, offset: i32, transformConstant: i32): i32 {
  "use cold";
  const c = (delta + offset) | 0;
  if ((transformConstant & TRANSFORM_TYPE_MASK) !== TRANSFORM_TYPE_OFFSET) return c;
  const delta2 = (c - (transformConstant & TRANSFORM_OFFSET_MASK)) | 0;
  if (c === 8205) return 255;
  if (c === 8204) return 254;
  if (delta2 >= 0 && delta2 <= 253) return delta2;
  return 255;
}

/** `data` can have another format than that of a dictionary. */
export function newDictionaryMatcher(data: Bytes): DictionaryMatcher | null {
  const length = data.length;
  const count = Math.trunc(length / 4);
  const indexes: Bytes = data.subarray(0, count * 4);
  const to = Math.trunc(indexes.length / 4);
  if (!(IX_STRING_TRIE_OFFSET < to)) return null;
  const offset = usizeOfInt(load32(indexes, IX_STRING_TRIE_OFFSET * 4) | 0);
  const trie: Bytes = offset <= data.length ? cut(data, offset) : EMPTY_TRIE;
  const to2 = Math.trunc(indexes.length / 4);
  if (!(IX_TRIE_TYPE < to2)) return null;
  const x = (load32(indexes, IX_TRIE_TYPE * 4) | 0) & TRIE_TYPE_MASK;
  if (x === TRIE_TYPE_BYTES) {
    const to3 = Math.trunc(indexes.length / 4);
    const transformConstant = IX_TRANSFORM < to3 ? load32(indexes, IX_TRANSFORM * 4) | 0 : 0;
    const offset2 = transformConstant & TRANSFORM_OFFSET_MASK;
    const onlySubtracts =
      (transformConstant & TRANSFORM_TYPE_MASK) === TRANSFORM_TYPE_OFFSET &&
      !(offset2 >= 8204 - DICTIONARYDATA_MAX_DELTA && offset2 <= 8205);
    return {
      kind: DictionaryMatcherKind.Bytes,
      trie: new StringTrieU8s(trie, 0, 0),
      transformConstant,
      offset: onlySubtracts ? offset2 : 0x7fffffff,
    };
  }
  if (x === TRIE_TYPE_UCHARS) {
    const length2 = trie.length;
    const count2 = Math.trunc(length2 / 2);
    return { kind: DictionaryMatcherKind.UChars, value: new StringTrieBytesViewU162(trie.subarray(0, count2 * 2), 0, 0) };
  }
  return null;
}

/** Calls `found(units, code points, value)` for each word that starts `text`, shortest first. Returns the code points read. */
export function dictionaryMatcherMatches_Fn(
  dictionaryMatcher: DictionaryMatcher,
  text: Lasting<u16[]>,
  maxLength: usize,
  found: (a: usize, b: usize, c: i32) => void,
): usize {
  let length: usize = 0 as usize;
  let matched: usize = 0 as usize;
  for (;;) {
    const at = length;
    if (!(at < text.length)) break;
    const unit = text[at];
    let x: u32;
    if ((unit & 0xfffffc00) >>> 0 === 55296) {
      const at6 = length;
      let c: u32 = at6 < text.length ? text[at6] : 0;
      length++;
      if ((c & 0xfffffc00) >>> 0 === 55296) {
        const at7 = length;
        if (at7 < text.length) {
          const c2 = text[at7];
          if ((c2 & 0xfffffc00) >>> 0 === 56320) {
            length++;
            c = getSupplementary(c, c2);
          }
        }
      }
      x = c;
    } else {
      length++;
      x = unit;
    }
    const x3 = dictionaryMatcher;
    let x2: UStringTrieResult;
    if (x3.kind === DictionaryMatcherKind.UChars) {
      let trie: StringTrieBytesViewU162 = x3.value;
      const unit2 = x | 0;
      const remaining = trie.remaining;
      let x4: UStringTrieResult;
      if (remaining === null) {
        x4 = UStringTrieResult.NoMatch;
      } else if (remaining !== null && remaining === 0) {
        const lent = new Ref<StringTrieBytesViewU162>(trie);
        const result = stringTrieNextImpl_BytesViewU162(lent, unit2);
        trie = lent.value;
        dictionaryMatcher = { kind: DictionaryMatcherKind.UChars, value: trie } as DictionaryMatcher;
        x4 = result;
      } else {
        const lent = new Ref<StringTrieBytesViewU162>(trie);
        const result = stringTrieLinearMatchNext_BytesViewU162(lent, trie.pos, remaining, unit2);
        trie = lent.value;
        dictionaryMatcher = { kind: DictionaryMatcherKind.UChars, value: trie } as DictionaryMatcher;
        x4 = result;
      }
      x2 = x4;
    } else {
      let trie: StringTrieU8s = x3.trie;
      let transformConstant: i32 = x3.transformConstant;
      let offset: i32 = x3.offset;
      const delta = ((x | 0) - offset) | 0;
      const unit2 = delta >= 0 && delta <= 253 ? delta : dictionarydataTransform(delta, offset, transformConstant);
      const remaining = trie.remaining;
      let x4: UStringTrieResult;
      if (remaining === null) {
        x4 = UStringTrieResult.NoMatch;
      } else if (remaining !== null && remaining === 0) {
        const lent = new Ref<StringTrieU8s>(trie);
        const result = stringTrieNextImpl_U8s(lent, unit2);
        trie = lent.value;
        dictionaryMatcher = withTrieOfDictionaryMatcher(dictionaryMatcher, trie);
        x4 = result;
      } else {
        const lent = new Ref<StringTrieU8s>(trie);
        const result = stringTrieLinearMatchNext_U8s(lent, trie.pos, remaining, unit2);
        trie = lent.value;
        dictionaryMatcher = withTrieOfDictionaryMatcher(dictionaryMatcher, trie);
        x4 = result;
      }
      x2 = x4;
    }
    matched++;
    if (x2 >= UStringTrieResult.FinalValue) {
      const x6 = length;
      const x7 = matched;
      const x5 = dictionaryMatcher as DictionaryMatcher;
      let x4: i32;
      if (x5.kind === DictionaryMatcherKind.UChars) {
        const trie = x5.value;
        x4 = trieUnitsValueAt_BytesViewU162(trie.units, trie.pos);
      } else {
        const trie = x5.trie;
        x4 = trieUnitsValueAt_U8s(trie.units, trie.pos);
      }
      found(x6, x7, x4);
    }
    if (!((x2 & 1) !== 0) || length >= maxLength) break;
  }
  return matched;
}
