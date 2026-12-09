// Made by tools/from-rust/bun.sh.
import { ch, load16, subarray } from "dough";
import { Ref } from "../rust/core.ts";
import { NOTHING, cut, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { stripPrefix, zeros } from "../rust/buf.ts";
import { pinned } from "../rust/vec.ts";
import { ALIAS_FIELD, GROUP_SHIFT } from "./constants.ts";
import { NAME_FIELD, QUERY_LENGTH_LIMIT } from "./constants-2.ts";
import { UNISET_MAX_VALUE } from "./constants-3.ts";
import { AlgorithmicRange } from "./records.ts";
import { CharNames } from "./records-2.ts";
import { UnamesMatcher } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { U_CHAR_FROM_NAME_NAMES } from "./tables-6.ts";
import { onceBoxGetOrInitCachingErr_CharNamesFn } from "./icu-common-umutex.ts";
import { algorithmicRangeFindName, charNamesLoad, charNamesMatches, findExtName, groupLines, unamesSkeleton } from "./icu-common-unames.ts";

/** Finds a name, an extended name such as `<control-0009>`, or an alias. ICU4C: unames.cpp, u_charFromName */
export function uCharFromName(name: Bytes): u32 | null {
  let result: Pinned<CharNames> | null;
  try {
    result = onceBoxGetOrInitCachingErr_CharNamesFn(U_CHAR_FROM_NAME_NAMES, (): Pinned<CharNames> => {
      return pinned(charNamesLoad());
    });
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  const names = result;
  if (name.length >= QUERY_LENGTH_LIMIT) return null;
  const rest: Bytes | null = stripPrefix(name, "<");
  if (rest !== null) return findExtName(rest);
  const buffer: Bytes = zeros(120);
  const skeleton: Bytes = unamesSkeleton(name, buffer);
  const query = new UnamesMatcher(skeleton, isText(skeleton, "HANGULJUNGSEONGO-E"), ch(" "));
  if (query.rest.length === 0) return null;
  const all: Lasting<AlgorithmicRange[]> = names.ranges.all();
  let found: u32 | null = null;
  for (const item of all) {
    const x: u32 | null = algorithmicRangeFindName(item, query);
    if (x !== null) {
      found = x;
      break;
    }
  }
  const result2: u32 | null = found;
  let x: u32 | null;
  if (result2 !== null) {
    x = result2;
  } else {
    const end = Math.trunc(names.groups.length / 2);
    let found2: u32 | null = null;
    for (let item = 0; item < end; item += 3) {
      const f = (group: usize): u32 | null => {
        const to = Math.trunc(names.groups.length / 2);
        const at = group + 0;
        let x2: u16;
        if (at < to) {
          const bytes = cut(names.groups, at * 2, at * 2 + 2);
          x2 = load16(bytes, 0);
        } else {
          x2 = 0;
        }
        const x22: u16 = x2;
        const to2 = Math.trunc(names.groups.length / 2);
        const at6 = group + 1;
        let x3: u16;
        if (at6 < to2) {
          const bytes = cut(names.groups, at6 * 2, at6 * 2 + 2);
          x3 = load16(bytes, 0);
        } else {
          x3 = 0;
        }
        const x32: u16 = x3;
        const to3 = Math.trunc(names.groups.length / 2);
        const at7 = group + 2;
        let x4: u16;
        if (at7 < to3) {
          const bytes = cut(names.groups, at7 * 2, at7 * 2 + 2);
          x4 = load16(bytes, 0);
        } else {
          x4 = 0;
        }
        const x42: u16 = x4;
        const msb = x22 as u32;
        const high = x32 as u32;
        const low = x42 as u32;
        const from = ((high << 16) | low) >>> 0;
        let x5: Bytes;
        if (from <= names.groupStrings.length) {
          const value: Bytes = cut(names.groupStrings, from);
          x5 = value;
        } else {
          x5 = NOTHING;
        }
        const x52: Bytes = x5;
        const lent: Gc<Ref<Lasting<Bytes[]>>> = new Ref<Lasting<Bytes[]>>(groupLines(x52));
        let found3: usize | null = null;
        let count = 0;
        for (;;) {
          const left: Lasting<Bytes[]> = lent.value;
          if (!(left.length > 0)) break;
          lent.value = subarray(left, 1);
          const item2 = left[0];
          if (charNamesMatches(names, item2, NAME_FIELD, query)) {
            found3 = count;
            break;
          }
          count++;
        }
        const result3: usize | null = found3;
        if (result3 === null) return null;
        return ((msb << GROUP_SHIFT) | result3) >>> 0;
      };
      const x2: u32 | null = f(item);
      if (x2 !== null) {
        found2 = x2;
        break;
      }
    }
    const result3: u32 | null = found2;
    x = result3;
  }
  let x2: u32 | null;
  if (x !== null) {
    x2 = x;
  } else {
    const end = Math.trunc(names.groups.length / 2);
    let found2: u32 | null = null;
    for (let item = 0; item < end; item += 3) {
      const f = (group: usize): u32 | null => {
        const to = Math.trunc(names.groups.length / 2);
        const at = group + 0;
        let x3: u16;
        if (at < to) {
          const bytes = cut(names.groups, at * 2, at * 2 + 2);
          x3 = load16(bytes, 0);
        } else {
          x3 = 0;
        }
        const x32: u16 = x3;
        const to2 = Math.trunc(names.groups.length / 2);
        const at6 = group + 1;
        let x4: u16;
        if (at6 < to2) {
          const bytes = cut(names.groups, at6 * 2, at6 * 2 + 2);
          x4 = load16(bytes, 0);
        } else {
          x4 = 0;
        }
        const x42: u16 = x4;
        const to3 = Math.trunc(names.groups.length / 2);
        const at7 = group + 2;
        let x5: u16;
        if (at7 < to3) {
          const bytes = cut(names.groups, at7 * 2, at7 * 2 + 2);
          x5 = load16(bytes, 0);
        } else {
          x5 = 0;
        }
        const x52: u16 = x5;
        const msb = x32 as u32;
        const high = x42 as u32;
        const low = x52 as u32;
        const from = ((high << 16) | low) >>> 0;
        let x6: Bytes;
        if (from <= names.groupStrings.length) {
          const value: Bytes = cut(names.groupStrings, from);
          x6 = value;
        } else {
          x6 = NOTHING;
        }
        const x62: Bytes = x6;
        const lent: Gc<Ref<Lasting<Bytes[]>>> = new Ref<Lasting<Bytes[]>>(groupLines(x62));
        let found3: usize | null = null;
        let count = 0;
        for (;;) {
          const left: Lasting<Bytes[]> = lent.value;
          if (!(left.length > 0)) break;
          lent.value = subarray(left, 1);
          const item2 = left[0];
          if (charNamesMatches(names, item2, ALIAS_FIELD, query)) {
            found3 = count;
            break;
          }
          count++;
        }
        const result3: usize | null = found3;
        if (result3 === null) return null;
        return ((msb << GROUP_SHIFT) | result3) >>> 0;
      };
      const x3: u32 | null = f(item);
      if (x3 !== null) {
        found2 = x3;
        break;
      }
    }
    const result3: u32 | null = found2;
    x2 = result3;
  }
  const x22: u32 | null = x2;
  return x22 !== null && x22 <= UNISET_MAX_VALUE ? x22 : null;
}
