// Made by tools/from-rust/bun.sh.
import { load32 } from "dough";
import { Ref } from "../rust/core.ts";
import { positionFrom } from "../rust/lists.ts";
import { NOTHING, cut, lower } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Vec, isSameList, pinned } from "../rust/vec.ts";
import { usizeOfInt } from "../rust/integers.ts";
import { eqIgnoreAsciiCase } from "../rust/formatting.ts";
import { StringTrieU8s, UStringTrieResult } from "./records-10.ts";
import { SCRIPT_ALIASES, SCRIPT_NAMES } from "./tables-3.ts";
import { BYTES_TRIES, VALUE_MAPS } from "./tables-6.ts";
import { stringTrieLinearMatchNext_U8s, stringTrieNextImpl_U8s, trieUnitsValueAt_U8s } from "./icu-common-ustringtrie.ts";

/** Knows the names of at most four letters. Does not use `PNAMES`, so that `--trim` can remove that. */
export function uscriptGetCode(name: Bytes): i32 | null {
  let found: [Bytes, Bytes] | null = null;
  for (const item of SCRIPT_ALIASES) {
    const alias = item[0];
    let count = 0;
    for (const item2 of name) {
      if (item2 === 0) break;
      count++;
    }
    let x: Bytes;
    if (count <= name.length) {
      const value: Bytes = cut(name, 0, count);
      x = value;
    } else {
      x = NOTHING;
    }
    const all: Pinned<Vec<u8>> = pinned(new Vec<u8>());
    for (const item2 of x) {
      let x2: boolean;
      switch (item2) {
        case 45:
        case 95:
        case 32:
        case 9:
        case 10:
        case 11:
        case 12:
        case 13: {
          x2 = true;
          break;
        }
        default: {
          x2 = false;
        }
      }
      if (x2) continue;
      all.push(lower(item2));
    }
    const all2: Pinned<Vec<u8>> = pinned(new Vec<u8>());
    all2.reserve(0 + alias.length);
    for (const item2 of alias) {
      all2.push(item2);
    }
    if (isSameList<u8>(all.all(), all2.all(), (x, y) => x === y)) {
      found = item;
      break;
    }
  }
  const result: [Bytes, Bytes] | null = found;
  const name2: Bytes = result !== null ? result[1] : name;
  const to = Math.trunc(SCRIPT_NAMES.length / 4);
  const x: usize | null = positionFrom(0, to, i => eqIgnoreAsciiCase(name2, cut(SCRIPT_NAMES, i * 4, i * 4 + 4)));
  return x !== null ? x | 0 : null;
}

/** Returns the index of the value map, whose first word is the offset of its trie, or `None` if the values have no names. */
export function findValueMap(property: i32): usize | null {
  let index: usize = 1;
  const to = Math.trunc(VALUE_MAPS.length / 4);
  let x: i32;
  if (0 < to) {
    const bytes = cut(VALUE_MAPS, 0, 4);
    x = load32(bytes, 0) | 0;
  } else {
    x = 0;
  }
  for (let i = 0; i < x; i++) {
    const to2 = Math.trunc(VALUE_MAPS.length / 4);
    const at = index;
    let x2: i32;
    if (at < to2) {
      const bytes = cut(VALUE_MAPS, at * 4, at * 4 + 4);
      x2 = load32(bytes, 0) | 0;
    } else {
      x2 = 0;
    }
    const to3 = Math.trunc(VALUE_MAPS.length / 4);
    const at6 = index + 1;
    let x3: i32;
    if (at6 < to3) {
      const bytes = cut(VALUE_MAPS, at6 * 4, at6 * 4 + 4);
      x3 = load32(bytes, 0) | 0;
    } else {
      x3 = 0;
    }
    index += 2;
    if (property >= x2 && property < x3) {
      const to4 = Math.trunc(VALUE_MAPS.length / 4);
      const at7 = index + usizeOfInt((property - x2) | 0) * 2 + 1;
      let x4: i32;
      if (at7 < to4) {
        const bytes = cut(VALUE_MAPS, at7 * 4, at7 * 4 + 4);
        x4 = load32(bytes, 0) | 0;
      } else {
        x4 = 0;
      }
      return x4 !== 0 ? usizeOfInt(x4) : null;
    }
    index += usizeOfInt((x3 - x2) | 0) * 2;
  }
  return null;
}

export function propnameFindName(bytesTrieOffset: usize, name: Bytes): i32 | null {
  let trie: StringTrieU8s = new StringTrieU8s(BYTES_TRIES, bytesTrieOffset, 0);
  let count = 0;
  for (const item of name) {
    if (item === 0) break;
    count++;
  }
  let x: Bytes;
  if (count <= name.length) {
    const value: Bytes = cut(name, 0, count);
    x = value;
  } else {
    x = NOTHING;
  }
  let sum: UStringTrieResult | null = null;
  for (const item of x) {
    let x2: boolean;
    switch (item) {
      case 45:
      case 95:
      case 32:
      case 9:
      case 10:
      case 11:
      case 12:
      case 13: {
        x2 = true;
        break;
      }
      default: {
        x2 = false;
      }
    }
    if (x2) continue;
    const c = lower(item);
    const remaining = trie.remaining;
    let x3: UStringTrieResult;
    if (remaining === null) {
      x3 = UStringTrieResult.NoMatch;
    } else if (remaining !== null && remaining === 0) {
      const lent = new Ref<StringTrieU8s>(trie);
      const result = stringTrieNextImpl_U8s(lent, c);
      trie = lent.value;
      x3 = result;
    } else {
      const lent = new Ref<StringTrieU8s>(trie);
      const result = stringTrieLinearMatchNext_U8s(lent, trie.pos, remaining, c);
      trie = lent.value;
      x3 = result;
    }
    sum = x3;
  }
  if (sum === null) return null;
  return sum >= UStringTrieResult.FinalValue ? trieUnitsValueAt_U8s(trie.units, trie.pos) : null;
}

export function uGetPropertyValueEnum(property: i32, alias: Bytes): i32 | null {
  const x: usize | null = findValueMap(property);
  if (x === null) return null;
  const to = Math.trunc(VALUE_MAPS.length / 4);
  let x2: i32;
  if (x < to) {
    const bytes = cut(VALUE_MAPS, x * 4, x * 4 + 4);
    x2 = load32(bytes, 0) | 0;
  } else {
    x2 = 0;
  }
  return propnameFindName(usizeOfInt(x2), alias);
}
