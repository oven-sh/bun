// Made by tools/from-rust/bun.sh.
import { bitOf, load16, subarray } from "dough";
import { Ref, unreachable } from "../rust/core.ts";
import { cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Vec, isSameList, pinned } from "../rust/vec.ts";
import { usizeOfInt } from "../rust/integers.ts";
import { oneOf } from "../rust/pointers.ts";
import type { One } from "../rust/pointers.ts";
import { saturatingAddUsize } from "../rust/formatting.ts";
import { ACUTE, DATA2126, EXC, HAS_ACCENT, HAS_COMBINING_DIALYTIKA, HAS_OTHER_GREEK_DIACRITIC, HAS_YPOGEGRAMMENI } from "./constants.ts";
import { UBRK_DONE, UCASE_DELTA_SHIFT, UCASE_EXCEPTION } from "./constants-2.ts";
import { U_GC_M_MASK } from "./constants-3.ts";
import { Boundaries } from "./records.ts";
import { CaseLocale, CheckedArraySinkU16, CodePoints, Context } from "./records-2.ts";
import { FastMapping } from "./records-3.ts";
import { MappedKind, Mapper } from "./records-6.ts";
import type { Mapped } from "./records-6.ts";
import { RuleBasedBreakIterator } from "./records-9.ts";
import { UcaseKind, UcaseMapping } from "./records-10.ts";
import { DATA0370_AT_HAND, DATA1F00_AT_HAND } from "./tables.ts";
import { UCASE_TRIE } from "./tables-3.ts";
import { PROPS_TRIE } from "./tables-6.ts";
import { equalsUcaseMapping } from "./members.ts";
import { codePointsNext, getSupplementary, splitsPair } from "./icu-common-utf16.ts";
import { breakCacheNext, breakCacheSeekOrPopulate } from "./icu-common-rbbi-cache.ts";
import { greekUpperToUpper } from "./icu-common-ustrcase-2.ts";
import {
  checkedArraySinkAddAll_U16,
  checkedArraySinkAdd_U16,
  checkedArraySinkUnwritten_U16,
  textSinkAddCodePoint_CheckedArraySinkU16U16,
  textSinkAddCodePoint_VecU16U16,
} from "./icu-common-sink.ts";
import { breakIteratorSkipExceptions } from "./icu-common-brkiter.ts";
import { uTrie2IndexFromCp, uTrie2IndexRaw } from "./icu-common-utrie2.ts";
import { ucharGet16 } from "./icu-common-uchar.ts";
import { fnsCopyAt_U16 } from "./icu-common-slice-ext.ts";
import { ucaseMappingOf, ucaseMappingToFast } from "./icu-common-ucase.ts";
import { fastMappingFull, fastMappingSimple, toFullTitleInContext } from "./icu-common-ucase-2.ts";

/** Stops at a mapping that is not simple. `text[..index]` is unchanged. Returns the output length and where it stopped. */
export function mapFast(mapping: FastMapping, text: Lasting<u16[]>, index: usize, buffer: Lasting<u16[]>): [usize, usize] {
  "use inline";
  let written: usize = 0;
  for (;;) {
    const at = index;
    if (!(at < text.length)) break;
    const unit = text[at];
    let mapped: u32;
    if (unit < 384 && mapping.latin[unit] === 0) {
      mapped = unit;
    } else {
      if (unit < 384 && mapping.latin[unit] === EXC) return [written, index];
      if (unit < 384) {
        const delta = mapping.latin[unit];
        mapped = (unit + delta) >>> 0;
      } else if (!(unit < 384) && unit >= 0x3000 && unit < 0xa000) {
        mapped = unit;
      } else if (!(unit < 384) && unit >= 0x3000 && (unit & 0xfffff800) >>> 0 === 55296) {
        const at6 = index + 1;
        if (!(unit >= 55296 && unit < 56320 && at6 < text.length && text[at6] >= 56320 && text[at6] < 57344)) return [written, index];
        const trail = text[at6];
        const pair = getSupplementary(unit, trail);
        const to = Math.trunc(UCASE_TRIE.index.length / 2);
        const at7 = uTrie2IndexFromCp(UCASE_TRIE, UCASE_TRIE.indexLength, pair);
        let x: u16;
        if (at7 < to) {
          const bytes = cut(UCASE_TRIE.index, at7 * 2, at7 * 2 + 2);
          x = load16(bytes, 0);
        } else {
          x = 0;
        }
        if ((x & UCASE_EXCEPTION) !== 0) return [written, index];
        const mapped2 = (x & mapping.mayChange) !== 0 ? (pair + (((x << 16) >> 16) >> UCASE_DELTA_SHIFT)) >>> 0 : pair;
        if (mapped2 !== pair) {
          copyIfFits(text, written, index, buffer);
          written = index + 2;
          if (index <= written && written <= buffer.length && written - index === 2) {
            buffer[index] = ((mapped2 >>> 10) + 55232) & 0xffff;
            buffer[index + 1] = (mapped2 & 0x3ff) | 56320;
          }
        }
        index++;
        mapped = unit;
      } else {
        const to = Math.trunc(UCASE_TRIE.index.length / 2);
        const at6 = uTrie2IndexRaw(UCASE_TRIE, 0, unit);
        let x: u16;
        if (at6 < to) {
          const bytes = cut(UCASE_TRIE.index, at6 * 2, at6 * 2 + 2);
          x = load16(bytes, 0);
        } else {
          x = 0;
        }
        const mapped2: u32 | null = fastMappingSimple(mapping, unit, x);
        if (mapped2 !== null) {
          mapped = mapped2;
        } else {
          return [written, index];
        }
      }
    }
    if (mapped !== unit) {
      copyIfFits(text, written, index, buffer);
      const at6 = index;
      if (at6 < buffer.length) buffer[at6] = mapped & 0xffff;
      written = index + 1;
    }
    index++;
  }
  return [written, index];
}

/** Copies `text[start..limit]` to the same range of `buffer`. */
export function copyIfFits(text: Lasting<u16[]>, start: usize, limit: usize, buffer: Lasting<u16[]>): void {
  "use inline";
  if (start < limit && limit <= buffer.length) {
    if (start + 1 === limit) {
      let x: u16;
      if (start < text.length) {
        const value = text[start];
        x = value;
      } else {
        x = 0;
      }
      if (start < buffer.length) buffer[start] = x;
      return;
    }
    let x: Lasting<u16[]>;
    if (limit <= text.length) {
      const value: Lasting<u16[]> = subarray(text, 0, limit);
      x = value;
    } else {
      x = [];
    }
    copyIfFitsCopy(x, start, buffer);
    return;
  }
}

/** Out of line, so that the calling loop keeps its registers. */
export function copyIfFitsCopy(text: Lasting<u16[]>, start: usize, buffer: Lasting<u16[]>): void {
  "use cold";
  let x: Lasting<u16[]>;
  if (start <= text.length) {
    const value: Lasting<u16[]> = subarray(text, start);
    x = value;
  } else {
    x = [];
  }
  fnsCopyAt_U16(buffer, start, x);
}

export function addUnchanged(text: Lasting<u16[]>, dest: Pinned<CheckedArraySinkU16>): void {
  "use noinline";
  if (text.length === 1) {
    const unit = text[0];
    checkedArraySinkAdd_U16(dest, unit);
    return;
  }
  addAll(text, dest);
}

/** Out of line, so that the single-unit case saves no registers. */
export function addAll(text: Lasting<u16[]>, dest: Pinned<CheckedArraySinkU16>): void {
  "use noinline";
  checkedArraySinkAddAll_U16(dest, text);
}

export function addCodePoint(c: u32, dest: Pinned<CheckedArraySinkU16>): void {
  "use noinline";
  textSinkAddCodePoint_CheckedArraySinkU16U16(dest, c);
}

/** Writes the unchanged text before the current character, which ends at `at.limit`. */
export function mapperChange(mapper: Pinned<Mapper>): Pinned<CheckedArraySinkU16> {
  "use inline";
  if (mapper.unchanged < mapper.at.start) {
    let x: Lasting<u16[]>;
    if (mapper.unchanged <= mapper.at.start && mapper.at.start <= mapper.at.text.length) {
      const value: Lasting<u16[]> = subarray(mapper.at.text, mapper.unchanged, mapper.at.start);
      x = value;
    } else {
      x = [];
    }
    addUnchanged(x, mapper.dest);
  }
  mapper.unchanged = mapper.at.limit;
  return mapper.dest;
}

/** Maps the current character, then continues until `map_fast` can take over. */
export function mapperMapSlow(mapper: Pinned<Mapper>): void {
  "use cold";
  let isFirst: boolean = true as boolean;
  while (mapper.at.start < mapper.at.text.length) {
    let limit: usize = mapper.at.start;
    const at = limit;
    let c: u32 = at < mapper.at.text.length ? mapper.at.text[at] : 0;
    limit++;
    if ((c & 0xfffffc00) >>> 0 === 55296) {
      const at6 = limit;
      if (at6 < mapper.at.text.length) {
        const c2 = mapper.at.text[at6];
        if ((c2 & 0xfffffc00) >>> 0 === 56320) {
          limit++;
          c = getSupplementary(c, c2);
        }
      }
    }
    const c2 = c;
    mapper.at.limit = limit;
    const x: Mapped | null = fastMappingFull(mapper.mapping, c2, mapper.at, isFirst);
    if (x === null) return;
    if (!(x !== null && x.kind === MappedKind.Unchanged)) {
      if (x !== null && x.kind === MappedKind.CodePoint) {
        const c3 = x.value;
        addCodePoint(c3, mapperChange(mapper));
      } else {
        if (!(x !== null && x.kind === MappedKind.String)) unreachable();
        const string_: Bytes = x.value;
        const x2 = mapperChange(mapper);
        const to = Math.trunc(string_.length / 2);
        const all: Lasting<u16[]> = checkedArraySinkUnwritten_U16(x2);
        if (to <= all.length) {
          const slots: Lasting<u16[]> = subarray(all, 0, to);
          const count = Math.min(slots.length, to);
          for (let i = 0; i < count; i++) {
            const unit = load16(string_, i * 2);
            slots[i] = unit as u16;
          }
        }
        x2.length = saturatingAddUsize(x2.length, to);
      }
    }
    mapper.at.start = limit;
    isFirst = false as boolean;
  }
}

/** Perf: the loop takes up to 1.5 times as long at another offset in a cache line. */
export function mapperMap(mapper: Pinned<Mapper>): void {
  "use noinline";
  const mapping = mapper.mapping;
  let rest: Lasting<u16[]> = mapper.at.text;
  let index: usize = 0 as usize;
  for (;;) {
    const x: [usize, usize] = mapFast(mapping, rest, index, checkedArraySinkUnwritten_U16(mapper.dest));
    const written = x[0];
    const end = x[1];
    mapper.dest.length = saturatingAddUsize(mapper.dest.length, written);
    if (end >= rest.length) {
      if (written < end) {
        let x2: Lasting<u16[]>;
        if (written <= rest.length) {
          const value: Lasting<u16[]> = subarray(rest, written);
          x2 = value;
        } else {
          x2 = [];
        }
        checkedArraySinkAddAll_U16(mapper.dest, x2);
      }
      return;
    }
    const next = mapper.unchanged + end;
    mapper.unchanged = mapper.unchanged + written;
    mapper.at.start = next;
    mapperMapSlow(mapper);
    let x2: Lasting<u16[]>;
    if (mapper.unchanged <= mapper.at.text.length) {
      const value: Lasting<u16[]> = subarray(mapper.at.text, mapper.unchanged);
      x2 = value;
    } else {
      x2 = [];
    }
    rest = x2;
    index = mapper.at.start - mapper.unchanged;
  }
}

/** Returns the length of the result. `dest` has the result if it fits. */
export function ustrcaseMap(mapping: UcaseMapping, src: Lasting<u16[]>, dest: Lasting<u16[]>): usize {
  "use inline";
  const dest2 = pinned(new CheckedArraySinkU16(dest, 0));
  if (equalsUcaseMapping(mapping, new UcaseMapping(UcaseKind.Upper, CaseLocale.Greek))) {
    greekUpperToUpper(src, dest2);
  } else {
    const room = pinned(new Mapper(ucaseMappingToFast(mapping), new Context(src, 0, 0), dest2, 0));
    mapperMap(room);
  }
  return dest2.length;
}

/** Titlecases the character after each boundary. */
export function toTitle(locale: CaseLocale, boundaries: Pinned<Boundaries>, src: Lasting<u16[]>): Vec<u16> {
  const dest = pinned(new Vec<u16>());
  breakCacheSeekOrPopulate(boundaries.iter.rules.breakCache, boundaries.iter.rules.segmenter, boundaries.text, 0);
  let start: usize = usizeOfInt(0);
  while (start < src.length) {
    const x = src.length;
    const n = breakCacheNext(boundaries.iter.rules.breakCache, boundaries.iter.rules.segmenter, boundaries.text) ?? UBRK_DONE;
    const limit = Math.min(
      x,
      usizeOfInt(
        breakIteratorSkipExceptions(boundaries.iter, boundaries.text, n, (a: Pinned<RuleBasedBreakIterator>, b: Lasting<u16[]>): i32 => {
          return breakCacheNext(a.breakCache, a.segmenter, b) ?? UBRK_DONE;
        }),
      ),
    );
    if (start < limit) {
      let x2: Lasting<u16[]>;
      if (limit <= src.length) {
        const value: Lasting<u16[]> = subarray(src, 0, limit);
        x2 = value;
      } else {
        x2 = [];
      }
      const text: Lasting<u16[]> = x2;
      let rest: usize = start;
      const at = rest;
      let c: u32 = at < text.length ? text[at] : 0;
      rest++;
      if ((c & 0xfffffc00) >>> 0 === 55296) {
        const at6 = rest;
        if (at6 < text.length) {
          const c2 = text[at6];
          if ((c2 & 0xfffffc00) >>> 0 === 56320) {
            rest++;
            c = getSupplementary(c, c2);
          }
        }
      }
      const c2 = c;
      const context = pinned(new Context(text, start, rest));
      const titledStart = dest.length;
      const x3: Mapped = toFullTitleInContext(c2, context, locale);
      switch (x3.kind) {
        case MappedKind.Unchanged: {
          rest = start;
          break;
        }
        case MappedKind.CodePoint: {
          const c3 = x3.value;
          textSinkAddCodePoint_VecU16U16(dest, c3);
          break;
        }
        case MappedKind.String: {
          const string_: Bytes = x3.value;
          const to = Math.trunc(string_.length / 2);
          for (let i = 0; i < to; i++) {
            const unit = load16(string_, i * 2);
            dest.push(unit);
          }
          break;
        }
      }
      let x4: Lasting<u16[]>;
      if (rest <= text.length) {
        const value: Lasting<u16[]> = subarray(text, rest);
        x4 = value;
      } else {
        x4 = [];
      }
      dest.add(x4);
      if (locale === CaseLocale.Dutch) {
        let x5: Lasting<u16[]>;
        if (titledStart <= dest.length) {
          const value: Lasting<u16[]> = subarray(dest.room, titledStart, dest.length);
          x5 = value;
        } else {
          x5 = [];
        }
        titleDutchIj(x5);
      }
    }
    start = limit;
  }
  return dest.moved();
}

/** A plain I must be followed by a plain j, an I with acute by a j with acute. ICU4C: ustrcase.cpp, maybeTitleDutchIJ */
export function titleDutchIj(titled: Lasting<u16[]>): void {
  "use cold";
  if (
    (titled.length >= 2 && titled[0] === 73 && titled[1] === 106) ||
    (titled.length >= 4 && titled[0] === 73 && titled[1] === ACUTE && titled[2] === 106 && titled[3] === ACUTE) ||
    (titled.length >= 3 && titled[0] === 205 && titled[1] === 106 && titled[2] === ACUTE)
  ) {
    const j: One<u16> =
      titled.length >= 2 && titled[0] === 73 && titled[1] === 106
        ? oneOf<u16>(titled, 1)
        : titled.length >= 4 && titled[0] === 73 && titled[1] === ACUTE && titled[2] === 106 && titled[3] === ACUTE
          ? oneOf<u16>(titled, 2)
          : titled.length >= 3 && titled[0] === 205 && titled[1] === 106 && titled[2] === ACUTE
            ? oneOf<u16>(titled, 1)
            : unreachable();
    const rest: Lasting<u16[]> =
      titled.length >= 2 && titled[0] === 73 && titled[1] === 106
        ? subarray(titled, 2)
        : titled.length >= 4 && titled[0] === 73 && titled[1] === ACUTE && titled[2] === 106 && titled[3] === ACUTE
          ? subarray(titled, 4)
          : titled.length >= 3 && titled[0] === 205 && titled[1] === 106 && titled[2] === ACUTE
            ? subarray(titled, 3)
            : unreachable();
    const lent: Gc<Ref<usize>> = new Ref<usize>(0);
    const at = lent.value;
    let c: u32 = at < rest.length ? rest[at] : 0;
    lent.value++;
    if ((c & 0xfffffc00) >>> 0 === 55296) {
      const at6 = lent.value;
      if (at6 < rest.length) {
        const c2 = rest[at6];
        if ((c2 & 0xfffffc00) >>> 0 === 56320) {
          lent.value++;
          c = getSupplementary(c, c2);
        }
      }
    }
    if (((1 << (ucharGet16(PROPS_TRIE, c) & 31)) & U_GC_M_MASK) === 0) {
      j[0] = 74;
      return;
    }
  }
}

/** Compares the full case foldings. */
export function equalsIgnoringCase(s1: Lasting<u16[]>, s2: Lasting<u16[]>): boolean {
  const count = Math.min(s1.length, s2.length);
  let count2 = 0;
  for (let i = 0; i < count; i++) {
    const item = s1[i];
    const item2 = s2[i];
    if (item !== item2) break;
    count2++;
  }
  let equal: usize = count2;
  equal -= bitOf(splitsPair(s1, equal));
  equal -= bitOf(splitsPair(s2, equal));
  let x: Lasting<u16[]>;
  if (equal <= s1.length) {
    const value: Lasting<u16[]> = subarray(s1, equal);
    x = value;
  } else {
    x = [];
  }
  let iterator: CodePoints = new CodePoints(x);
  let x2: Lasting<u16[]>;
  if (equal <= s2.length) {
    const value: Lasting<u16[]> = subarray(s2, equal);
    x2 = value;
  } else {
    x2 = [];
  }
  let iterator2: CodePoints = new CodePoints(x2);
  const all: Pinned<Vec<u32>> = pinned(new Vec<u32>());
  for (;;) {
    const lent = new Ref<CodePoints>(iterator);
    const result = codePointsNext(lent);
    iterator = lent.value;
    if (result === null) break;
    let single: u32 | null;
    let string_: Lasting<u32[]> | null;
    const x3: Mapped = ucaseMappingOf(new UcaseMapping(UcaseKind.Fold, CaseLocale.Root), result);
    switch (x3.kind) {
      case MappedKind.Unchanged: {
        single = result;
        string_ = null;
        break;
      }
      case MappedKind.CodePoint: {
        const folded = x3.value;
        single = folded;
        string_ = null;
        break;
      }
      case MappedKind.String: {
        const string2: Bytes = x3.value;
        const to = Math.trunc(string2.length / 2);
        single = null;
        const all2: Pinned<Vec<u32>> = pinned(new Vec<u32>());
        all2.reserve(0 + to);
        for (let i = 0; i < to; i++) {
          all2.push(load16(string2, i * 2));
        }
        string_ = all2.all();
        break;
      }
    }
    const all2: Lasting<u32[]> = single !== null ? [single] : [];
    const all3: Lasting<Lasting<u32[]>[]> = string_ !== null ? [string_] : [];
    {
      for (const item of all2) {
        all.push(item);
      }
      for (const part of all3) {
        for (const item of part) {
          all.push(item);
        }
      }
    }
  }
  const all2: Pinned<Vec<u32>> = pinned(new Vec<u32>());
  for (;;) {
    const lent = new Ref<CodePoints>(iterator2);
    const result = codePointsNext(lent);
    iterator2 = lent.value;
    if (result === null) break;
    let single: u32 | null;
    let string_: Lasting<u32[]> | null;
    const x3: Mapped = ucaseMappingOf(new UcaseMapping(UcaseKind.Fold, CaseLocale.Root), result);
    switch (x3.kind) {
      case MappedKind.Unchanged: {
        single = result;
        string_ = null;
        break;
      }
      case MappedKind.CodePoint: {
        const folded = x3.value;
        single = folded;
        string_ = null;
        break;
      }
      case MappedKind.String: {
        const string2: Bytes = x3.value;
        const to = Math.trunc(string2.length / 2);
        single = null;
        const all3: Pinned<Vec<u32>> = pinned(new Vec<u32>());
        all3.reserve(0 + to);
        for (let i = 0; i < to; i++) {
          all3.push(load16(string2, i * 2));
        }
        string_ = all3.all();
        break;
      }
    }
    const all3: Lasting<u32[]> = single !== null ? [single] : [];
    const all4: Lasting<Lasting<u32[]>[]> = string_ !== null ? [string_] : [];
    {
      for (const item of all3) {
        all2.push(item);
      }
      for (const part of all4) {
        for (const item of part) {
          all2.push(item);
        }
      }
    }
  }
  return isSameList<u32>(all.all(), all2.all(), (x, y) => x === y);
}

export function getLetterData(c: u32): u32 {
  "use inline";
  let x: u16;
  if (c >= 880 && c < 0x400) {
    const at = c - 880;
    let x2: u16;
    if (at < 144) {
      const value = DATA0370_AT_HAND[at];
      x2 = value;
    } else {
      x2 = 0;
    }
    x = x2;
  } else if (c >= 7936 && c < 0x2000) {
    const at = c - 7936;
    let x2: u16;
    if (at < 256) {
      const value = DATA1F00_AT_HAND[at];
      x2 = value;
    } else {
      x2 = 0;
    }
    x = x2;
  } else if (c === 8486) {
    x = DATA2126;
  } else {
    x = 0;
  }
  return x;
}

export function getDiacriticData(c: u16): u32 {
  switch (c) {
    case 0x300:
    case 769:
    case 834:
    case 770:
    case 771:
    case 785: {
      return HAS_ACCENT;
    }
    case 776: {
      return HAS_COMBINING_DIALYTIKA;
    }
    case 836: {
      return HAS_COMBINING_DIALYTIKA | HAS_ACCENT;
    }
    case 837: {
      return HAS_YPOGEGRAMMENI;
    }
    case 772:
    case 774:
    case 787:
    case 788:
    case 835: {
      return HAS_OTHER_GREEK_DIACRITIC;
    }
    default: {
      return 0;
    }
  }
}
