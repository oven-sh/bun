// Made by tools/from-rust/bun.sh.
import { bitOf, load16, subarray } from "dough";
import { Ref, unreachable } from "../rust/core.ts";
import { anyFrom } from "../rust/lists.ts";
import type { Bytes } from "../rust/bytes.ts";
import { listed } from "../rust/buf.ts";
import { Vec, isSameList, orderOfAll, partitionPoint, pinned, reversePart, sortPart, splitInclusiveList, vecCopied } from "../rust/vec.ts";
import { usizeOfInt } from "../rust/integers.ts";
import { orderOfOptions } from "../rust/formatting.ts";
import { FILTEREDBRK_MAX_LENGTH, FILTEREDBRK_SPACE, FULL_STOP } from "./constants.ts";
import { U_ILLEGAL_ARGUMENT_ERROR, U_INDEX_OUTOFBOUNDS_ERROR, U_RESOURCE_TYPE_MISMATCH } from "./constants-3.ts";
import { CodePoints } from "./records-2.ts";
import { Exceptions, FilteredbrkMatchKind, FilteredbrkMatcher } from "./records-3.ts";
import type { LocidStorage } from "./records-5.ts";
import { Opened } from "./records-7.ts";
import { UResourceBundle } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_EXCEPTIONS } from "./literals.ts";
import { BYTES_SENTENCEBREAK } from "./literals-2.ts";
import { U_ICUDATA_BRKITR } from "./tables-3.ts";
import { codePointsNext } from "./icu-common-utf16.ts";
import { vecReverseCodePoints } from "./icu-common-unistr.ts";
import { localeGetBaseName } from "./icu-common-locid.ts";
import { uresOpenAndTell } from "./icu-common-uresbund-2.ts";
import { uResourceBundleGetByKeyWithFallbackAndTell, uResourceBundleGetNextResource } from "./icu-common-uresbund-3.ts";
import { resGetDataString } from "./icu-common-uresdata.ts";

export function filteredbrkMatcherNext(filteredbrkMatcher: Pinned<FilteredbrkMatcher>, unit: u16): void {
  "use inline";
  const unitOf = (entry: [Pinned<Vec<u16>>, FilteredbrkMatchKind]): u16 | null => {
    const all = entry[0];
    const at = filteredbrkMatcher.length;
    return at < all.length ? all.room[at] : null;
  };
  const start: usize = partitionPoint(
    filteredbrkMatcher.entries,
    0,
    filteredbrkMatcher.entries.length,
    (entry: [Pinned<Vec<u16>>, FilteredbrkMatchKind]): boolean =>
      orderOfOptions(unitOf(entry), unit, (x, y) => (x < y ? -1 : bitOf(x > y))) < 0,
  );
  let x: Lasting<[Pinned<Vec<u16>>, FilteredbrkMatchKind][]>;
  if (start <= filteredbrkMatcher.entries.length) {
    const value: Lasting<[Pinned<Vec<u16>>, FilteredbrkMatchKind][]> = subarray(filteredbrkMatcher.entries, start);
    x = value;
  } else {
    x = [];
  }
  const rest: Lasting<[Pinned<Vec<u16>>, FilteredbrkMatchKind][]> = x;
  const to = partitionPoint(rest, 0, rest.length, (entry: [Pinned<Vec<u16>>, FilteredbrkMatchKind]): boolean => unitOf(entry) === unit);
  let x2: Lasting<[Pinned<Vec<u16>>, FilteredbrkMatchKind][]>;
  if (to <= rest.length) {
    const value: Lasting<[Pinned<Vec<u16>>, FilteredbrkMatchKind][]> = subarray(rest, 0, to);
    x2 = value;
  } else {
    x2 = [];
  }
  filteredbrkMatcher.entries = x2;
  filteredbrkMatcher.length++;
}

export function filteredbrkMatcherNextCodePoint(filteredbrkMatcher: Pinned<FilteredbrkMatcher>, c: u32): void {
  "use inline";
  if (c <= 0xffff) {
    filteredbrkMatcherNext(filteredbrkMatcher, c & 0xffff);
    return;
  }
  filteredbrkMatcherNext(filteredbrkMatcher, ((c >>> 10) + 55232) & 0xffff);
  filteredbrkMatcherNext(filteredbrkMatcher, (c & 0x3ff) | 56320);
}

export function filteredbrkMatcherValue(filteredbrkMatcher: Pinned<FilteredbrkMatcher>): FilteredbrkMatchKind | null {
  "use inline";
  if (!(filteredbrkMatcher.entries.length > 0)) return null;
  const x = filteredbrkMatcher.entries[0];
  const units = x[0];
  const kind = x[1];
  return units.length === filteredbrkMatcher.length ? kind : null;
}

/** Fails if `locale` has none. The list is empty after a fallback to root or to the default locale, even if that is a parent. */
export function loadAbbreviations(locale: LocidStorage): Vec<Pinned<Vec<u16>>> {
  const x: [Pinned<UResourceBundle>, Opened] = uresOpenAndTell(U_ICUDATA_BRKITR, localeGetBaseName(locale));
  let found: Pinned<UResourceBundle> = x[0];
  let opened: Opened = x[1];
  const strings = pinned(new Vec<Pinned<Vec<u16>>>());
  for (const key of [BYTES_EXCEPTIONS, BYTES_SENTENCEBREAK] as const) {
    if (opened !== Opened.Default) {
      const x2: [Pinned<UResourceBundle>, Opened] = uResourceBundleGetByKeyWithFallbackAndTell(found, key);
      const lhs = x2[0];
      const lhs2 = x2[1];
      found = lhs;
      opened = lhs2;
    }
  }
  while (!((opened as Opened) === Opened.Default) && found.next < found.size) {
    const abbreviation = pinned(uResourceBundleGetNextResource(found));
    const x2: Bytes | null = resGetDataString(abbreviation.resource.entry.data, abbreviation.resource.res);
    if (x2 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
    const to = Math.trunc(x2.length / 2);
    let x3: Bytes;
    if (to > 0) {
      const to2 = to - 1;
      const units: Bytes = x2.subarray(0, to2 * 2);
      x3 = units;
    } else {
      x3 = listed([]);
    }
    const to2 = Math.trunc(x3.length / 2);
    const all2 = pinned(new Vec<u16>());
    all2.reserve(0 + to2);
    for (let i = 0; i < to2; i++) {
      all2.push(load16(x3, i * 2));
    }
    strings.push(all2);
  }
  return strings.moved();
}

export function newExceptions(strings: Pinned<Vec<Pinned<Vec<u16>>>>): Exceptions {
  const all: Lasting<Pinned<Vec<u16>>[]> = strings.all();
  if (all.some(x => x.length > FILTEREDBRK_MAX_LENGTH)) throw new ThrownUErrorCode(U_INDEX_OUTOFBOUNDS_ERROR);
  sortPart(strings.room, 0, strings.length, (x, y) => orderOfAll<u16>(x.all(), y.all(), (x, y) => (x < y ? -1 : bitOf(x > y))));
  const all2: Lasting<Pinned<Vec<u16>>[]> = strings.all();
  let found: boolean = false;
  outer: for (const part of all2) {
    const all3: Lasting<u16[]> = part.all();
    for (const item of all3) {
      if ((item & 0xfffff800) >>> 0 === 55296) {
        found = true;
        break outer;
      }
    }
  }
  if (found) strings.dedup((x, y) => isSameList<u16>(x.all(), y.all(), (x, y) => x === y));
  const forwards = pinned(new Vec<[Pinned<Vec<u16>>, FilteredbrkMatchKind]>());
  const backwards = pinned(new Vec<[Pinned<Vec<u16>>, FilteredbrkMatchKind]>());
  const firstRun = (rest: Lasting<Pinned<Vec<u16>>[]>): usize | null => {
    let rest2: Lasting<Pinned<Vec<u16>>[]> = rest;
    const next = (): Lasting<Pinned<Vec<u16>>[]> | null => {
      let run: Lasting<Pinned<Vec<u16>>[]>;
      const count = Math.max(rest2.length + 1 - 2, 0);
      let count2 = 0;
      for (let i = 0; i < count; i++) {
        const to = i + 2;
        const a = rest2[i];
        const b = rest2[i + 1];
        const all3: Lasting<Lasting<u16[]>[]> = splitInclusiveList(a.all(), (given: u16): boolean => given === FULL_STOP);
        const all4: Lasting<Lasting<u16[]>[]> = splitInclusiveList(a.all(), (given: u16): boolean => given === FULL_STOP);
        const all7: Lasting<u16[]> = 0 < all4.length ? all4[0] : [];
        const all5: Lasting<Lasting<u16[]>[]> = splitInclusiveList(b.all(), (given: u16): boolean => given === FULL_STOP);
        const all6: Lasting<Lasting<u16[]>[]> = splitInclusiveList(b.all(), (given: u16): boolean => given === FULL_STOP);
        if (!isSameList<u16>(all7, 0 < all6.length ? all6[0] : [], (x, y) => x === y)) break;
        count2++;
      }
      const at = 1 + count2;
      if (!(at <= rest2.length)) return null;
      const lhs: Lasting<Pinned<Vec<u16>>[]> = subarray(rest2, 0, at);
      const lhs2: Lasting<Pinned<Vec<u16>>[]> = subarray(rest2, at);
      run = lhs;
      rest2 = lhs2;
      return run;
    };
    let found2: Lasting<Pinned<Vec<u16>>[]> | null = null;
    for (;;) {
      const item = next();
      if (item === null) break;
      found2 = item;
      break;
    }
    const result: Lasting<Pinned<Vec<u16>>[]> | null = found2;
    return result !== null ? result.length : null;
  };
  let rest: Lasting<Pinned<Vec<u16>>[]> = strings.all();
  for (;;) {
    const count: usize | null = firstRun(rest);
    if (count === null) break;
    let samePrefix: Lasting<Pinned<Vec<u16>>[]>;
    const x: [Lasting<Pinned<Vec<u16>>[]>, Lasting<Pinned<Vec<u16>>[]>] =
      count <= rest.length ? [subarray(rest, 0, count), subarray(rest, count)] : [[], []];
    const lhs: Lasting<Pinned<Vec<u16>>[]> = x[0];
    const lhs2: Lasting<Pinned<Vec<u16>>[]> = x[1];
    samePrefix = lhs;
    rest = lhs2;
    let found2: Pinned<Vec<u16>> | null = null;
    for (const item of samePrefix) {
      const all3: Lasting<Lasting<u16[]>[]> = splitInclusiveList(item.all(), (given: u16): boolean => given === FULL_STOP);
      const all4: Lasting<Lasting<u16[]>[]> = splitInclusiveList(item.all(), (given: u16): boolean => given === FULL_STOP);
      if ((0 < all4.length ? all4[0] : []).length < item.length) {
        found2 = item;
        break;
      }
    }
    const result: Pinned<Vec<u16>> | null = found2;
    let list: Pinned<Vec<[Pinned<Vec<u16>>, FilteredbrkMatchKind]>>;
    if (result !== null) {
      const all3: Lasting<Lasting<u16[]>[]> = splitInclusiveList(result.all(), (given: u16): boolean => given === FULL_STOP);
      const all4: Lasting<Lasting<u16[]>[]> = splitInclusiveList(result.all(), (given: u16): boolean => given === FULL_STOP);
      backwards.push([pinned(vecCopied<u16>(0 < all4.length ? all4[0] : [])), FilteredbrkMatchKind.Partial]);
      list = forwards;
    } else {
      list = backwards;
    }
    for (const string_ of samePrefix) {
      const old = pinned(string_.moved());
      string_.become(new Vec<u16>());
      list.push([old, FilteredbrkMatchKind.Whole]);
    }
  }
  const all3: Lasting<[Pinned<Vec<u16>>, FilteredbrkMatchKind][]> = backwards.all();
  for (let i = 0; i < all3.length; i++) {
    const x = all3[i];
    const string_ = x[0];
    if (found) {
      vecReverseCodePoints(string_);
    } else {
      reversePart(string_.room, 0, string_.length);
    }
  }
  sortPart(backwards.room, 0, backwards.length, (x, y) => orderOfAll<u16>(x[0].all(), y[0].all(), (x, y) => (x < y ? -1 : bitOf(x > y))));
  let holds: boolean = found;
  if (holds) {
    const count = Math.max(backwards.length + 1 - 2, 0);
    holds = anyFrom(0, count, i => {
      const to = i + 2;
      const a = backwards.room[i];
      const b = backwards.room[i + 1];
      return isSameList<u16>(a[0].all(), b[0].all(), (x, y) => x === y);
    });
  }
  if (holds) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  return new Exceptions(forwards.moved(), backwards.moved(), found);
}

/** Returns whether the boundary `n` is suppressed. The start and the end of the text, and `UBRK_DONE`, are not. */
export function exceptionsIsExceptionAt(exceptions: Pinned<Exceptions>, text: Lasting<u16[]>, n: i32): boolean {
  if (exceptions.hasSurrogates) return exceptionsMatchCodePoints(exceptions, text, n);
  return exceptionsMatchCharacters_MapIterU16FnFn(exceptions, text, n, (text2: Lasting<u16[]>): Lasting<u32[]> => {
    const all: Pinned<Vec<u32>> = pinned(new Vec<u32>());
    all.reserve(0 + text2.length);
    for (const item of text2) {
      all.push(item);
    }
    return all.all();
  });
}

export function exceptionsMatchCodePoints(exceptions: Pinned<Exceptions>, text: Lasting<u16[]>, n: i32): boolean {
  "use cold";
  return exceptionsMatchCharacters_CodePointsFn(exceptions, text, n, (a: Lasting<u16[]>): CodePoints => {
    return new CodePoints(a);
  });
}

export function exceptionsMatchCharacters_CodePointsFn(
  exceptions: Pinned<Exceptions>,
  text: Lasting<u16[]>,
  n: i32,
  characters: (a: Lasting<u16[]>) => CodePoints,
): boolean {
  "use inline";
  const at = usizeOfInt(n);
  if (!(at <= text.length && text.length - at >= 1)) return false;
  const before: Lasting<u16[]> = subarray(text, 0, at);
  const all: Lasting<u16[]> = [FILTEREDBRK_SPACE];
  const has = before.length >= 1 && isSameList(subarray(before, before.length - 1), all, (x, y) => x === y);
  const before2: Lasting<u16[]> = has ? subarray(before, 0, before.length - 1) : before;
  const matcher = pinned(new FilteredbrkMatcher(exceptions.backwards.all(), 0));
  let best: [usize, FilteredbrkMatchKind] | null = null as [usize, FilteredbrkMatchKind] | null;
  let iterator: CodePoints = characters(before2);
  const all2: Pinned<Vec<u32>> = pinned(new Vec<u32>());
  for (;;) {
    const lent = new Ref<CodePoints>(iterator);
    const result = codePointsNext(lent);
    iterator = lent.value;
    if (result === null) break;
    all2.push(result);
  }
  const all3 = all2;
  const all4: Lasting<u32[]> = all3.all();
  for (let i = all4.length - 1; i >= 0; i--) {
    const c = all4[i];
    filteredbrkMatcherNextCodePoint(matcher, c);
    const value: FilteredbrkMatchKind | null = filteredbrkMatcherValue(matcher);
    if (value !== null) best = [before2.length - matcher.length, value];
    if (!(matcher.entries.length > 0 && matcher.entries[matcher.entries.length - 1][0].length > matcher.length)) break;
  }
  const x: [usize, FilteredbrkMatchKind] | null = best;
  if (x === null) return false;
  if (x !== null && x[1] === FilteredbrkMatchKind.Whole) return true;
  if (!(x !== null && x[1] === FilteredbrkMatchKind.Partial)) unreachable();
  const start = x[0];
  const matcher2 = pinned(new FilteredbrkMatcher(exceptions.forwards.all(), 0));
  let x2: Lasting<u16[]>;
  if (start <= text.length) {
    const value: Lasting<u16[]> = subarray(text, start);
    x2 = value;
  } else {
    x2 = [];
  }
  let characters2: CodePoints = characters(x2);
  while (matcher2.entries.length > 0 && matcher2.entries[matcher2.entries.length - 1][0].length > matcher2.length) {
    const lent = new Ref<CodePoints>(characters2);
    const result = codePointsNext(lent);
    characters2 = lent.value;
    if (result === null) break;
    filteredbrkMatcherNextCodePoint(matcher2, result);
  }
  return matcher2.entries.length !== 0;
}

export function exceptionsMatchCharacters_MapIterU16FnFn(
  exceptions: Pinned<Exceptions>,
  text: Lasting<u16[]>,
  n: i32,
  characters: (a: Lasting<u16[]>) => Lasting<u32[]>,
): boolean {
  "use inline";
  const at = usizeOfInt(n);
  if (!(at <= text.length && text.length - at >= 1)) return false;
  const before: Lasting<u16[]> = subarray(text, 0, at);
  const all: Lasting<u16[]> = [FILTEREDBRK_SPACE];
  const has = before.length >= 1 && isSameList(subarray(before, before.length - 1), all, (x, y) => x === y);
  const before2: Lasting<u16[]> = has ? subarray(before, 0, before.length - 1) : before;
  const matcher = pinned(new FilteredbrkMatcher(exceptions.backwards.all(), 0));
  let best: [usize, FilteredbrkMatchKind] | null = null as [usize, FilteredbrkMatchKind] | null;
  const left: Lasting<u32[]> = characters(before2);
  for (let i = left.length - 1; i >= 0; i--) {
    const c = left[i];
    filteredbrkMatcherNextCodePoint(matcher, c);
    const value: FilteredbrkMatchKind | null = filteredbrkMatcherValue(matcher);
    if (value !== null) best = [before2.length - matcher.length, value];
    if (!(matcher.entries.length > 0 && matcher.entries[matcher.entries.length - 1][0].length > matcher.length)) break;
  }
  const x: [usize, FilteredbrkMatchKind] | null = best;
  if (x === null) return false;
  if (x !== null && x[1] === FilteredbrkMatchKind.Whole) return true;
  if (!(x !== null && x[1] === FilteredbrkMatchKind.Partial)) unreachable();
  const start = x[0];
  const matcher2 = pinned(new FilteredbrkMatcher(exceptions.forwards.all(), 0));
  let x2: Lasting<u16[]>;
  if (start <= text.length) {
    const value: Lasting<u16[]> = subarray(text, start);
    x2 = value;
  } else {
    x2 = [];
  }
  let characters2: Lasting<u32[]> = characters(x2);
  while (matcher2.entries.length > 0 && matcher2.entries[matcher2.entries.length - 1][0].length > matcher2.length) {
    const left2: Lasting<u32[]> = characters2;
    if (left2.length > 0) characters2 = subarray(left2, 1);
    if (!(left2.length > 0)) break;
    const c = left2[0];
    filteredbrkMatcherNextCodePoint(matcher2, c);
  }
  return matcher2.entries.length !== 0;
}
