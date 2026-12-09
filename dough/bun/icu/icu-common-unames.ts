// Made by tools/from-rust/bun.sh.
import { ch, int, load16, load32, subarray, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { NOTHING, bytesOf, cut, isAsciiAlphanumeric, isText, startsWith, upper } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { stripSuffix, zeros } from "../rust/buf.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { minU64, saturatingMulU64, toDigit, usizeOfInt } from "../rust/integers.ts";
import { oneOf } from "../rust/pointers.ts";
import type { One } from "../rust/pointers.ts";
import { eqIgnoreAsciiCase } from "../rust/formatting.ts";
import { LEAD_BYTE, LETTER, LINES_PER_GROUP } from "./constants.ts";
import { NAME_FIELD } from "./constants-2.ts";
import { UNISET_MAX_VALUE, U_CHAR_CATEGORY_COUNT, U_SURROGATE } from "./constants-3.ts";
import { AlgorithmicRange } from "./records.ts";
import { CharNames } from "./records-2.ts";
import { SplitIterator } from "./records-9.ts";
import { SuccessorsU8sFn, SuffixKind, UDataInfo, UnamesMatcher } from "./records-10.ts";
import type { Suffix } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_0, BYTES_ICU } from "./literals.ts";
import { BYTES_UNAMES } from "./literals-2.ts";
import { CATEGORY_NAMES_AT_HAND } from "./tables.ts";
import { PROPS_TRIE } from "./tables-6.ts";
import { filled120U64, unpack4 } from "./members.ts";
import { bytesViewSlice_U162RangeUsize } from "./icu-common-bytes.ts";
import { doOpenChoice } from "./model-bun-icu-common.ts";
import { ucharGet16 } from "./icu-common-uchar.ts";
import { tryCollectResults_AlgorithmicRangeMapMapWhileTakeSuccessorsU8sFnFnFn } from "./icu-common-memory.ts";
import { successorsNext_U8sFn } from "./model-core-iter.ts";
import { rsplitOnceChar, splitIteratorNext } from "./core-string-immutable.ts";

export function getCharCatName(c: u32): Bytes {
  const category2 = ucharGet16(PROPS_TRIE, c) & 31;
  const category =
    (c >= 64976 && c <= 65007) || (c & 65534) === 65534
      ? U_CHAR_CATEGORY_COUNT
      : category2 === U_SURROGATE && (c & 0xfffffc00) >>> 0 === 55296
        ? U_CHAR_CATEGORY_COUNT + 1
        : category2 === U_SURROGATE
          ? U_CHAR_CATEGORY_COUNT + 2
          : category2;
  const at = usizeOfInt(category);
  let x: string;
  if (at < 33) {
    const value = CATEGORY_NAMES_AT_HAND[at];
    x = value;
  } else {
    x = "";
  }
  return bytesOf(x);
}

/** Parses `category-HHHH>`. Accepts any code point of the category, also if it has a regular name. */
export function findExtName(name: Bytes): u32 | null {
  const x: Bytes | null = stripSuffix(name, ">");
  if (x === null) return null;
  const x2: [Bytes, Bytes] | null = rsplitOnceChar(x, ch("-"));
  let x3: [Bytes, Bytes] | null;
  if (x2 !== null) {
    const digits = x2[1];
    x3 = digits.length >= 1 && digits.length <= 8 ? x2 : null;
  } else {
    x3 = null;
  }
  if (x3 === null) return null;
  const category: Bytes = x3[0];
  const digits: Bytes = x3[1];
  let sum: u32 | null = 0;
  for (const item of digits) {
    if (sum === null) break;
    const soFar: u32 = sum;
    const f = (c: u32, given: u8): u32 | null => {
      const x4: u32 | null = toDigit(given, 16);
      if (x4 === null) return null;
      return ((c << 4) | x4) >>> 0;
    };
    sum = f(soFar, item);
  }
  return sum !== null && sum <= UNISET_MAX_VALUE && eqIgnoreAsciiCase(getCharCatName(sum), category) ? sum : null;
}

export function newAlgorithmicRange(header: Bytes, body: Bytes): AlgorithmicRange {
  const kind = header[8];
  const variant = header[9];
  let prefix: Bytes;
  let suffix: Suffix;
  if (kind === 0) {
    let count = 0;
    for (const item of body) {
      if (item === 0) break;
      count++;
    }
    let x: Bytes;
    if (count <= body.length) {
      const value: Bytes = cut(body, 0, count);
      x = value;
    } else {
      x = NOTHING;
    }
    prefix = x;
    suffix = { kind: SuffixKind.Hexadecimal, digits: variant };
  } else {
    const length = body.length;
    const count = Math.trunc(length / 2);
    const factors: Bytes = bytesViewSlice_U162RangeUsize(body.subarray(0, count * 2), [0, variant]);
    const from = 2 * Math.trunc(factors.length / 2);
    let x: Bytes;
    if (from <= body.length) {
      const value: Bytes = cut(body, from);
      x = value;
    } else {
      x = NOTHING;
    }
    const strings = pinned(new SplitIterator(x, 0, BYTES_0));
    const value: Bytes | null = splitIteratorNext(strings);
    const prefix2: Bytes = value !== null ? value : NOTHING;
    let iterator: Pinned<SplitIterator> = strings;
    const all = pinned(new Vec<Bytes>());
    for (;;) {
      const next: Bytes | null = splitIteratorNext(iterator);
      if (next === null) break;
      all.push(next);
    }
    prefix = prefix2;
    suffix = { kind: SuffixKind.Factorized, factors, elements: all };
  }
  const count = Math.trunc(12 / 4);
  let x: u32;
  if (0 < count) {
    const bytes = cut(header, 0, 4);
    x = load32(bytes, 0);
  } else {
    x = 0;
  }
  const count2 = Math.trunc(12 / 4);
  let x2: u32;
  if (1 < count2) {
    const bytes = cut(header, 4, 8);
    x2 = load32(bytes, 0);
  } else {
    x2 = 0;
  }
  return new AlgorithmicRange(x, x2, prefix, suffix);
}

export function algorithmicRangeFindName(algorithmicRange: AlgorithmicRange, matcher: UnamesMatcher): u32 | null {
  const all = algorithmicRange.prefix;
  let found: boolean = true;
  for (const item of all) {
    const lent = new Ref<UnamesMatcher>(matcher);
    const result = unamesMatcherConsistentWith(lent, item);
    matcher = lent.value;
    if (!result) {
      found = false;
      break;
    }
  }
  if (!found) return null;
  const x2 = algorithmicRange.suffix;
  let x: u32 | null;
  switch (x2.kind) {
    case SuffixKind.Hexadecimal: {
      const digits = x2.digits;
      if (matcher.rest.length !== digits) {
        x = null;
        break;
      }
      const all2 = matcher.rest;
      let sum: u32 | null = 0;
      for (const item of all2) {
        if (sum === null) break;
        const soFar: u32 = sum;
        const f = (c: u32, given: u8): u32 | null => {
          const x3: u32 | null = toDigit(given, 16);
          if (x3 === null) return null;
          return ((c << 4) | x3) >>> 0;
        };
        sum = f(soFar, item);
      }
      x = sum;
      break;
    }
    case SuffixKind.Factorized: {
      const factors: Bytes = x2.factors;
      const elements = x2.elements;
      const limit: u64 = u64(Math.max(algorithmicRange.end - algorithmicRange.start, 0)) + 1n;
      const x3: u32 | null = findFactorSuffix(factors, elements.all(), matcher.rest, limit);
      x = x3 !== null ? (algorithmicRange.start + x3) >>> 0 : null;
      break;
    }
  }
  return x !== null && x >= algorithmicRange.start && x <= algorithmicRange.end ? x : null;
}

/** Returns the smallest offset below `limit` whose name ends with exactly `suffix`. */
export function findFactorSuffix(factors: Bytes, elements: Lasting<Bytes[]>, suffix: Bytes, limit: u64): u32 | null {
  const minOffsets: Lasting<u64[]> = filled120U64(0xffffffffffffffffn);
  if (0 < 120) minOffsets[0] = 0n;
  const to = Math.trunc(factors.length / 2);
  for (let i = 0; i < to; i++) {
    const factor = load16(factors, i * 2);
    let list: Lasting<Bytes[]>;
    const x: [Lasting<Bytes[]>, Lasting<Bytes[]>] =
      factor <= elements.length ? [subarray(elements, 0, factor), subarray(elements, factor)] : [[], []];
    const lhs: Lasting<Bytes[]> = x[0];
    const lhs2: Lasting<Bytes[]> = x[1];
    list = lhs;
    elements = lhs2;
    const end = suffix.length + 1;
    for (let position = end - 1; position >= 0; position--) {
      let x2: u64;
      if (position < 120) {
        const value = minOffsets[position];
        x2 = value;
      } else {
        x2 = 0n;
      }
      const first: u64 = saturatingMulU64(x2, u64(factor));
      if (position < 120) minOffsets[position] = 0xffffffffffffffffn;
      const count = Math.min(int(limit - first), list.length);
      for (let i2 = 0; i2 < count; i2++) {
        const offset: u64 = first + u64(i2);
        const element = list[i2];
        let x3: Bytes;
        if (position <= suffix.length) {
          const value: Bytes = cut(suffix, position);
          x3 = value;
        } else {
          x3 = NOTHING;
        }
        if (startsWith(x3, element)) {
          const at = position + element.length;
          const self: One<u64> | null = at < 120 ? oneOf<u64>(minOffsets, at) : null;
          if (self !== null) self[0] = minU64(offset, self[0]);
        }
      }
    }
  }
  const at = suffix.length;
  let x: u64;
  if (at < 120) {
    const value = minOffsets[at];
    x = value;
  } else {
    x = 0n;
  }
  return x <= 0xffffffffn ? int(x) : null;
}

export function charNamesLoad(): CharNames {
  const data = doOpenChoice(
    null,
    BYTES_ICU,
    BYTES_UNAMES,
    (info: UDataInfo): boolean => isText(unpack4(info.dataFormat), "unam") && unpack4(info.formatVersion)[0] === 1,
  ).memory;
  const length = data.length;
  const count = Math.trunc(length / 4);
  let x: u32;
  if (0 < count) {
    const bytes = cut(data, 0, 4);
    x = load32(bytes, 0);
  } else {
    x = 0;
  }
  let x2: Bytes;
  if (x <= data.length) {
    const value: Bytes = cut(data, x);
    x2 = value;
  } else {
    x2 = NOTHING;
  }
  const length2 = data.length;
  const count2 = Math.trunc(length2 / 4);
  let x3: u32;
  if (1 < count2) {
    const bytes = cut(data, 4, 8);
    x3 = load32(bytes, 0);
  } else {
    x3 = 0;
  }
  let x4: Bytes;
  if (x3 <= data.length) {
    const value: Bytes = cut(data, x3);
    x4 = value;
  } else {
    x4 = NOTHING;
  }
  const length3 = data.length;
  const count3 = Math.trunc(length3 / 4);
  let x5: u32;
  if (2 < count3) {
    const bytes = cut(data, 8, 12);
    x5 = load32(bytes, 0);
  } else {
    x5 = 0;
  }
  let x6: Bytes;
  if (x5 <= data.length) {
    const value: Bytes = cut(data, x5);
    x6 = value;
  } else {
    x6 = NOTHING;
  }
  const length4 = data.length;
  const count4 = Math.trunc(length4 / 4);
  let x7: u32;
  if (3 < count4) {
    const bytes = cut(data, 12, 16);
    x7 = load32(bytes, 0);
  } else {
    x7 = 0;
  }
  let x8: Bytes;
  if (x7 <= data.length) {
    const value: Bytes = cut(data, x7);
    x8 = value;
  } else {
    x8 = NOTHING;
  }
  const size = (range: Bytes): usize | null => {
    const length5 = range.length;
    const count5 = Math.trunc(length5 / 2);
    return 5 < count5 ? load16(range, 10) : null;
  };
  const x10 = pinned(
    new SuccessorsU8sFn(4 <= x8.length ? cut(x8, 4) : null, (rest: Bytes): Bytes | null => {
      const x9: usize | null = size(rest);
      if (x9 === null) return null;
      return x9 <= rest.length ? cut(rest, x9) : null;
    }),
  );
  const length5 = x8.length;
  const count5 = Math.trunc(length5 / 4);
  let x9: u32;
  if (0 < count5) {
    const bytes = cut(x8, 0, 4);
    x9 = load32(bytes, 0);
  } else {
    x9 = 0;
  }
  let iterator: Pinned<SuccessorsU8sFn> = x10;
  const length6 = x4.length;
  const count6 = Math.trunc(length6 / 2);
  const groups: Bytes = x4.subarray(0, count6 * 2);
  const length7 = data.length;
  const count7 = Math.trunc(length7 / 2);
  let x11: u16;
  if (8 < count7) {
    const bytes = cut(data, 16, 18);
    x11 = load16(bytes, 0);
  } else {
    x11 = 0;
  }
  let x12: Bytes;
  if (18 <= data.length) {
    const value: Bytes = cut(data, 18);
    x12 = value;
  } else {
    x12 = NOTHING;
  }
  const length8 = x12.length;
  const count8 = Math.trunc(length8 / 2);
  const to = Math.trunc(groups.length / 2);
  let x13: u16;
  if (0 < to) {
    const bytes = cut(groups, 0, 2);
    x13 = load16(bytes, 0);
  } else {
    x13 = 0;
  }
  const x14: Bytes = bytesViewSlice_U162RangeUsize(groups, [1, 1 + 3 * x13]);
  const all: Pinned<Vec<AlgorithmicRange | ThrownUErrorCode>> = pinned(new Vec<AlgorithmicRange | ThrownUErrorCode>());
  let count9 = 0;
  for (;;) {
    if (!(count9 < x9)) break;
    const next: Bytes | null = successorsNext_U8sFn(iterator);
    if (next === null) break;
    count9++;
    const f = (rest: Bytes): [Bytes, Bytes] | null => {
      const x14: usize | null = size(rest);
      if (x14 === null) return null;
      if (!(x14 <= rest.length)) return null;
      return x14 >= 12 ? [cut(rest, 0, 12), cut(rest, 12, x14)] : null;
    };
    const item: [Bytes, Bytes] | null = f(next);
    if (item === null) break;
    let result: AlgorithmicRange | ThrownUErrorCode;
    try {
      result = newAlgorithmicRange(item[0], item[1]);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    all.push(result);
  }
  return new CharNames(
    x11,
    x12.subarray(0, count8 * 2),
    x2,
    x14,
    x6,
    tryCollectResults_AlgorithmicRangeMapMapWhileTakeSuccessorsU8sFnFnFn(all.all()),
  );
}

export function charNamesToken(charNames: Pinned<CharNames>, c: u8): u16 {
  if (c < charNames.tokenCount) {
    const to = Math.trunc(charNames.tokens.length / 2);
    let x: u16;
    if (c < to) {
      const bytes = cut(charNames.tokens, c * 2, c * 2 + 2);
      x = load16(bytes, 0);
    } else {
      x = 0;
    }
    return x;
  }
  return LETTER;
}

export function charNamesMatches(charNames: Pinned<CharNames>, line: Bytes, field: usize, matcher: UnamesMatcher): boolean {
  if (field !== NAME_FIELD && charNamesToken(charNames, ch(";")) !== LETTER) return false;
  let bytes: Bytes = line;
  for (let i = 0; i < field; i++) {
    for (;;) {
      const left: Bytes = bytes;
      if (!(left.length > 0)) break;
      bytes = cut(left, 1);
      const item = left[0];
      if (item === ch(";")) break;
    }
  }
  for (;;) {
    const left: Bytes = bytes;
    if (left.length > 0) bytes = cut(left, 1);
    if (!(left.length > 0)) break;
    const c = left[0];
    let token: u16 = charNamesToken(charNames, c);
    if (token === LEAD_BYTE) {
      const left2: Bytes = bytes;
      if (left2.length > 0) bytes = cut(left2, 1);
      if (!(left2.length > 0)) break;
      const trail = left2[0];
      const to = Math.trunc(charNames.tokens.length / 2);
      const at = (c << 8) | trail;
      let x: u16;
      if (at < to) {
        const bytes2 = cut(charNames.tokens, at * 2, at * 2 + 2);
        x = load16(bytes2, 0);
      } else {
        x = 0;
      }
      token = x;
    }
    if (token !== LETTER) {
      let x: Bytes;
      if (token <= charNames.tokenStrings.length) {
        const value: Bytes = cut(charNames.tokenStrings, token);
        x = value;
      } else {
        x = NOTHING;
      }
      let found: boolean = true;
      for (const item of x) {
        if (item === 0) break;
        const lent = new Ref<UnamesMatcher>(matcher);
        const result = unamesMatcherConsistentWith(lent, item);
        matcher = lent.value;
        if (!result) {
          found = false;
          break;
        }
      }
      if (!found) {
        return false;
      }
    } else {
      if (c === ch(";")) break;
      const lent = new Ref<UnamesMatcher>(matcher);
      const result = unamesMatcherConsistentWith(lent, c);
      matcher = lent.value;
      if (!result) return false;
    }
  }
  return matcher.rest.length === 0;
}

/** The lines follow their lengths, which have one or two nibbles each. ICU4C: unames.cpp, expandGroupLengths */
export function groupLines(packed: Bytes): Lasting<Bytes[]> {
  const lengths: Bytes = zeros(33);
  let lines: usize = 0 as usize;
  let used: usize = 0 as usize;
  let low: u8 = 0 as u8;
  while (lines < LINES_PER_GROUP) {
    const at = used;
    let x: u8;
    if (at < packed.length) {
      const value = packed[at];
      x = value;
    } else {
      x = 0;
    }
    used++;
    const isOneLength = low < 12 && x >= 192;
    const length = low >= 12 ? (((low & 3) << 4) | (x >> 4)) + 12 : isOneLength ? (x & 63) + 12 : x >> 4;
    const at6 = lines;
    if (at6 < 33) lengths[at6] = length;
    lines++;
    if (!isOneLength) {
      low = x & 15;
      if (low < 12) {
        const value = low;
        const at7 = lines;
        if (at7 < 33) lengths[at7] = value as u8;
        lines++;
      }
    }
  }
  let x: Bytes;
  if (used <= packed.length) {
    const value: Bytes = cut(packed, used);
    x = value;
  } else {
    x = NOTHING;
  }
  let text: Bytes = x;
  const count = Math.min(33, LINES_PER_GROUP);
  const all: Pinned<Vec<Bytes>> = pinned(new Vec<Bytes>());
  all.reserve(0 + count);
  for (let i = 0; i < count; i++) {
    const length = lengths[i];
    let line: Bytes;
    const x2: [Bytes, Bytes] = length <= text.length ? [cut(text, 0, length), cut(text, length)] : [NOTHING, NOTHING];
    const lhs: Bytes = x2[0];
    const lhs2: Bytes = x2[1];
    line = lhs;
    text = lhs2;
    all.push(line);
  }
  return all.all();
}

/** Returns the significant characters of `name` in uppercase (UAX44-LM2). `buffer` is at least as long as `name`. */
export function unamesSkeleton(name: Bytes, buffer: Bytes): Bytes {
  const isBlank = (c: u8): boolean => {
    if (c === 32 || c === 95) return true;
    return false;
  };
  let length: usize = 0;
  for (let i = 0; i < name.length; i++) {
    const c = name[i];
    const from = i + 1;
    let x: Bytes;
    if (from <= name.length) {
      const value: Bytes = cut(name, from);
      x = value;
    } else {
      x = NOTHING;
    }
    const x2: Bytes = x;
    const isMedial = (): boolean => {
      let x3: Bytes;
      if (i <= name.length) {
        const value: Bytes = cut(name, 0, i);
        x3 = value;
      } else {
        x3 = NOTHING;
      }
      const x32: Bytes = x3;
      const all: Lasting<(u8 | null)[]> = [x32.length > 0 ? x32[x32.length - 1] : null, x2.length > 0 ? x2[0] : null];
      return all.every(x4 => x4 !== null && isAsciiAlphanumeric(x4));
    };
    const isIn1180 = (): boolean => {
      let x3: Bytes;
      if (length <= buffer.length) {
        const value: Bytes = cut(buffer, 0, length);
        x3 = value;
      } else {
        x3 = NOTHING;
      }
      const x32: Bytes = x3;
      let holds: boolean = isText(x32, "HANGULJUNGSEONGO");
      if (holds) {
        let x4: boolean;
        done: {
          if (x2.length >= 1 && (x2[0] === ch("E") || x2[0] === ch("e"))) {
            const rest: Bytes = cut(x2, 1);
            if (rest.every(x5 => isBlank(x5))) {
              x4 = true;
              break done;
            }
          }
          x4 = false;
        }
        const x42: boolean = x4;
        holds = x42;
      }
      return holds;
    };
    const isSignificant = c === ch("-") ? !isMedial() || isIn1180() : !isBlank(c);
    if (isSignificant) {
      const value = upper(c);
      const at = length;
      if (at < buffer.length) buffer[at] = value;
      length++;
    }
  }
  let x: Bytes;
  if (length <= buffer.length) {
    const value: Bytes = cut(buffer, 0, length);
    x = value;
  } else {
    x = NOTHING;
  }
  const x2: Bytes = x;
  return x2;
}

export function unamesMatcherConsistentWith(unamesMatcher: Ref<UnamesMatcher>, c: u8): boolean {
  if (!(unamesMatcher.value.rest.length > 0)) return false;
  const next = unamesMatcher.value.rest[0];
  const rest: Bytes = cut(unamesMatcher.value.rest, 1);
  const old = unamesMatcher.value.last;
  unamesMatcher.value = unamesMatcher.value.withLast(c);
  let expected: u8;
  switch (c) {
    case ch(" "): {
      if (old === ch("-")) {
        expected = old;
        break;
      }
      return true;
    }
    case ch("-"): {
      if (old === ch(" ") || (unamesMatcher.value.is1180 && rest.length === 1)) {
        expected = c;
        break;
      }
      return true;
    }
    default: {
      expected = c;
    }
  }
  unamesMatcher.value = unamesMatcher.value.withRest(rest);
  return next === expected;
}
