// Made by tools/from-rust/bun.sh.
import { bitOf, ch, int, subarray } from "dough";
import { unreachable } from "../rust/core.ts";
import { ThrownUsize } from "../rust/lists.ts";
import { NOTHING, cut, isAsciiAlphanumeric, isAsciiDigit, isAsciiLetter, lower, upper } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, fourBytes, indexOfChar, orderOfBytes, zeros } from "../rust/buf.ts";
import { Vec, madeTimes, pinned, searchBy } from "../rust/vec.ts";
import { eqIgnoreAsciiCase } from "../rust/formatting.ts";
import { MAX_VARIANTS_LENGTH } from "./constants-2.ts";
import { ULOC_MAX_NO_KEYWORDS, U_ILLEGAL_ARGUMENT_ERROR, U_INTERNAL_PROGRAM_ERROR, U_INVALID_FORMAT_ERROR } from "./constants-3.ts";
import { DynTextSink } from "./abstract.ts";
import { CowU8sKind } from "./records-2.ts";
import type { CowU8s } from "./records-2.ts";
import { SortedKeywords, SplitAnyIterator } from "./records-9.ts";
import { Subtag11, Subtag24, Subtag3, Subtag4, Subtag8, Subtags } from "./records-10.ts";
import { ThrownUErrorCode, Variant } from "./records-11.ts";
import { BYTES_, BYTES_2D } from "./literals.ts";
import { BYTES_POSIX, BYTES_POSIX_2, BYTES_VA } from "./literals-2.ts";
import { BYTES__, BYTES__2D, BYTES__POSIX } from "./literals-3.ts";
import { ALL_LOCALES_TABLE } from "./tables.ts";
import { COUNTRIES, LANGUAGES } from "./tables-3.ts";
import { SUBTAG_EMPTY_11, SUBTAG_EMPTY_24, SUBTAG_EMPTY_3, SUBTAG_EMPTY_4, SUBTAG_EMPTY_8 } from "./tables-5.ts";
import { cstringSplitOnce } from "./icu-common-cstring.ts";
import { findRow_37 } from "./model-bun-icu-common.ts";
import { ulocimpForLanguageTag } from "./icu-common-uloc-tag-2.ts";
import { checkedCopyWithin_Subtag24AndOptionU8s } from "./icu-common-memory.ts";
import { splitAnyIteratorNext } from "./core-string-immutable.ts";

export function subtagCmp_24(subtag: Pinned<Subtag24>, other: Pinned<Subtag24>): int {
  "use inline";
  const cmp = orderOfBytes(subtag.bytes, other.bytes);
  if (cmp === 0) return subtag.len < other.len ? -1 : bitOf(subtag.len > other.len);
  return cmp;
}

export function subtagCmp_8(subtag: Pinned<Subtag8>, other: Pinned<Subtag8>): int {
  "use inline";
  const cmp = orderOfBytes(subtag.bytes, other.bytes);
  if (cmp === 0) return subtag.len < other.len ? -1 : bitOf(subtag.len > other.len);
  return cmp;
}

/** Takes the first `N` items of `bytes`. */
export function newSubtag_3U8s2(bytes: Bytes): Subtag3 {
  const subtag = pinned(SUBTAG_EMPTY_3.copy());
  const all = subtag.bytes;
  const count = Math.min(3, 2);
  for (let i = 0; i < count; i++) {
    const byte = bytes[i];
    all[i] = byte;
    subtag.len = (subtag.len + 1) & 255;
  }
  return subtag.copy();
}

export function subtagDefault_11(): Subtag11 {
  "use inline";
  return SUBTAG_EMPTY_11.copy();
}

export function subtagDefault_3(): Subtag3 {
  "use inline";
  return SUBTAG_EMPTY_3.copy();
}

export function subtagDefault_4(): Subtag4 {
  "use inline";
  return SUBTAG_EMPTY_4.copy();
}

export function subtagDefault_8(): Subtag8 {
  "use inline";
  return SUBTAG_EMPTY_8.copy();
}

/** Returns the raw language and the rest. The language is empty for `und` and `root`. */
export function splitLanguage(localeId2: Bytes): [Bytes, Bytes] {
  if (
    localeId2.length === 4 &&
    (localeId2[0] === ch("r") || localeId2[0] === ch("R")) &&
    (localeId2[1] === ch("o") || localeId2[1] === ch("O")) &&
    (localeId2[2] === ch("o") || localeId2[2] === ch("O")) &&
    (localeId2[3] === ch("t") || localeId2[3] === ch("T"))
  )
    return [ALL_LOCALES_TABLE, ALL_LOCALES_TABLE];
  if (
    (localeId2.length === 3 &&
      (localeId2[0] === ch("u") || localeId2[0] === ch("U")) &&
      (localeId2[1] === ch("n") || localeId2[1] === ch("N")) &&
      (localeId2[2] === ch("d") || localeId2[2] === ch("D"))) ||
    (localeId2.length >= 4 &&
      (localeId2[0] === ch("u") || localeId2[0] === ch("U")) &&
      (localeId2[1] === ch("n") || localeId2[1] === ch("N")) &&
      (localeId2[2] === ch("d") || localeId2[2] === ch("D")) &&
      (localeId2[3] === ch("-") || localeId2[3] === ch("_") || localeId2[3] === ch("@")))
  ) {
    let x: Bytes;
    if (3 <= localeId2.length) {
      const value: Bytes = cut(localeId2, 3);
      x = value;
    } else {
      x = NOTHING;
    }
    return [ALL_LOCALES_TABLE, x];
  }
  let len: usize;
  if (
    localeId2.length >= 2 &&
    (localeId2[0] === ch("i") || localeId2[0] === ch("I") || localeId2[0] === ch("x") || localeId2[0] === ch("X")) &&
    (localeId2[1] === ch("_") || localeId2[1] === ch("-"))
  ) {
    const rest: Bytes = cut(localeId2, 2);
    const count = Math.min(rest.length, 11 + 1);
    let count2 = 0;
    for (let i = 0; i < count; i++) {
      const item = rest[i];
      if (!(!(item === ch(".") || item === ch("@")) && !(item === ch("_") || item === ch("-")))) break;
      count2++;
    }
    len = 2 + count2;
  } else {
    const count = Math.min(localeId2.length, 11 + 1);
    let count2 = 0;
    for (let i = 0; i < count; i++) {
      const item = localeId2[i];
      if (!(!(item === ch(".") || item === ch("@")) && !(item === ch("_") || item === ch("-")))) break;
      count2++;
    }
    len = count2;
  }
  if (len > 11) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  return len <= localeId2.length ? [cut(localeId2, 0, len), cut(localeId2, len)] : [NOTHING, NOTHING];
}

/** Returns the raw script (four letters, or empty) and the rest, which may lack a separator (`zh_Hant;q=0.9`). */
export function splitScript(s: Bytes): [Bytes, Bytes] {
  if (s.length >= 1 && (s[0] === ch("_") || s[0] === ch("-"))) {
    const after: Bytes = cut(s, 1);
    if (after.length >= 4) {
      const script: Bytes = cut(after, 0, 4);
      const rest: Bytes = cut(after, 4);
      if (script.every(x => isAsciiLetter(x)) && !(rest.length > 0 && isAsciiAlphanumeric(rest[0]))) return [script, rest];
    }
  }
  return [ALL_LOCALES_TABLE, s];
}

/** Returns the raw region (two or three arbitrary bytes, or empty) and the rest. */
export function splitRegion(s: Bytes): [Bytes, Bytes] {
  if (s.length >= 1 && (s[0] === ch("_") || s[0] === ch("-"))) {
    const after: Bytes = cut(s, 1);
    const count = Math.min(after.length, 3 + 1);
    let count2 = 0;
    for (let i = 0; i < count; i++) {
      const item = after[i];
      if (!(!(item === ch(".") || item === ch("@")) && !(item === ch("_") || item === ch("-")))) break;
      count2++;
    }
    if (count2 >= 2 && count2 <= 3) return count2 <= after.length ? [cut(after, 0, count2), cut(after, count2)] : [NOTHING, NOTHING];
  }
  return [ALL_LOCALES_TABLE, s];
}

/** Replaces a three-letter code by the two-letter code that `table` has for it. */
export function shortenCode_11(code: Pinned<Subtag11>, table: Bytes): Subtag11 {
  let x: Bytes;
  if (code.len <= 11) {
    const value: Bytes = cut(code.bytes, 0, code.len);
    x = value;
  } else {
    x = NOTHING;
  }
  if (x.length === 3) {
    const to = Math.trunc(table.length / 7);
    let x2: Bytes;
    if (code.len <= 11) {
      const value: Bytes = cut(code.bytes, 0, code.len);
      x2 = value;
    } else {
      x2 = NOTHING;
    }
    const short: Bytes | null = findRow_37(table.subarray(0, to * 7), x2);
    if (short !== null) {
      const subtag = pinned(SUBTAG_EMPTY_11.copy());
      const all = subtag.bytes;
      const count = Math.min(11, short.length);
      for (let i = 0; i < count; i++) {
        const byte = short[i];
        all[i] = byte;
        subtag.len = (subtag.len + 1) & 255;
      }
      return subtag.copy();
    }
  }
  return code.copy();
}

/** Replaces a three-letter code by the two-letter code that `table` has for it. */
export function shortenCode_3(code: Pinned<Subtag3>, table: Bytes): Subtag3 {
  let x: Bytes;
  if (code.len <= 3) {
    const value: Bytes = cut(code.bytes, 0, code.len);
    x = value;
  } else {
    x = NOTHING;
  }
  if (x.length === 3) {
    const to = Math.trunc(table.length / 7);
    let x2: Bytes;
    if (code.len <= 3) {
      const value: Bytes = cut(code.bytes, 0, code.len);
      x2 = value;
    } else {
      x2 = NOTHING;
    }
    const short: Bytes | null = findRow_37(table.subarray(0, to * 7), x2);
    if (short !== null) {
      const subtag = pinned(SUBTAG_EMPTY_3.copy());
      const all = subtag.bytes;
      const count = Math.min(3, short.length);
      for (let i = 0; i < count; i++) {
        const byte = short[i];
        all[i] = byte;
        subtag.len = (subtag.len + 1) & 255;
      }
      return subtag.copy();
    }
  }
  return code.copy();
}

export function subtagsDefault(): Subtags {
  "use inline";
  return new Subtags(NOTHING, NOTHING, NOTHING, NOTHING);
}

export function subtagsParse(localeId2: Bytes): Subtags {
  const x: [Bytes, Bytes] = splitLanguage(localeId2);
  const language: Bytes = x[0];
  const rest: Bytes = x[1];
  const x2: [Bytes, Bytes] = splitScript(rest);
  const script: Bytes = x2[0];
  const rest2: Bytes = x2[1];
  const x3: [Bytes, Bytes] = splitRegion(rest2);
  const region: Bytes = x3[0];
  const rest3: Bytes = x3[1];
  return new Subtags(language, script, region, rest3);
}

/** Like `parse`, but also returns the variant and the rest. Fails if the variant is too long. */
export function subtagsParseWithVariant(localeId2: Bytes): [Subtags, Variant, Bytes] {
  "use inline";
  const subtags = subtagsParse(localeId2);
  const x: [Variant, Bytes] = subtagsVariant(subtags);
  const variant = x[0];
  const rest: Bytes = x[1];
  return [subtags, variant, rest];
}

/** Whether `canonicalize` does to the ID only what `language`, `script` and `region` do. */
export function subtagsIsPlain(subtags: Subtags): boolean {
  const x = subtags.region;
  let isPlainRegion: boolean;
  if (x.length === 0) {
    isPlainRegion = true;
  } else if (x.length === 2) {
    const a = x[0];
    const b = x[1];
    isPlainRegion = isAsciiLetter(a) && isAsciiLetter(b);
  } else {
    const all = subtags.region;
    isPlainRegion = all.every(x2 => isAsciiDigit(x2));
  }
  let holds: boolean = subtags.rest.length === 0 && subtags.language.length >= 2 && subtags.language.length <= 3;
  if (holds) {
    const all = subtags.language;
    holds = all.every(x2 => isAsciiLetter(x2));
  }
  return holds && isPlainRegion;
}

export function subtagsScript(subtags: Subtags): Subtag4 {
  const x = subtags.script;
  if (!(x.length === 4)) return SUBTAG_EMPTY_4.copy();
  const first = x[0];
  const a = x[1];
  const b = x[2];
  const c = x[3];
  return new Subtag4(fourBytes(first & 223, a | 32, b | 32, c | 32).slice(), 4);
}

/** Returns the variant, unless too long, and the rest: a code page, keywords, or other text that is not a subtag. */
export function subtagsVariant(subtags: Subtags): [Variant, Bytes] {
  let variant: Variant = new Variant(ALL_LOCALES_TABLE, ALL_LOCALES_TABLE, 0);
  let rest: Bytes = subtags.rest;
  const x = rest;
  if (x.length >= 1 && (x[0] === ch("_") || x[0] === ch("-"))) {
    const after: Bytes = cut(x, 1);
    const x3 = rest;
    if (!(
      x3.length >= 3 &&
      x3[0] === ch("-") &&
      (x3[1] === ch("t") || x3[1] === ch("T") || x3[1] === ch("u") || x3[1] === ch("U") || x3[1] === ch("x") || x3[1] === ch("X")) &&
      x3[2] === ch("-")
    )) {
      let after2: Bytes;
      done2: {
        if (after.length >= 1 && (after[0] === ch("_") || after[0] === ch("-"))) {
          const more: Bytes = cut(after, 1);
          if (subtags.region.length === 0) {
            after2 = more;
            break done2;
          }
        }
        after2 = after;
      }
      const x2: usize | null = ulocVariantLen(after2);
      if (x2 === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
      let x4: Bytes;
      if (x2 <= after2.length) {
        const value: Bytes = cut(after2, 0, x2);
        x4 = value;
      } else {
        x4 = NOTHING;
      }
      variant = variant.withRaw(x4);
      if (x2 > 0) {
        let x5: Bytes;
        if (x2 <= after2.length) {
          const value: Bytes = cut(after2, x2);
          x5 = value;
        } else {
          x5 = NOTHING;
        }
        rest = x5;
      }
      const x5 = variant.raw;
      if (x5.length >= 1 && x5[x5.length - 1] === ch("-") && rest.length === 0) {
        const raw: Bytes = cut(x5, 0, x5.length - 1);
        variant = new Variant(raw, BYTES_2D, 1);
      }
    }
  }
  const x3 = rest;
  if (
    x3.length >= 3 &&
    x3[0] === ch("-") &&
    (x3[1] === ch("t") || x3[1] === ch("T") || x3[1] === ch("u") || x3[1] === ch("U") || x3[1] === ch("x") || x3[1] === ch("X")) &&
    x3[2] === ch("-")
  ) {
    variant = variant.withSuffix(variant.raw.length === 0 && variant.suffixCount === 0 ? BYTES_POSIX : BYTES__POSIX);
    let x2: Bytes;
    if (2 <= rest.length) {
      const value: Bytes = cut(rest, 2);
      x2 = value;
    } else {
      x2 = NOTHING;
    }
    let pairs: Bytes = x2;
    for (;;) {
      const x4 = pairs;
      if (!(x4.length >= 1)) break;
      const pair: Bytes = cut(x4, 1);
      const x5: [Bytes, Bytes | null] = cstringSplitOnce(pair, ch("-"));
      if (!(x5[1] !== null)) break;
      const first: Bytes = x5[0];
      const after: Bytes = x5[1]!;
      const x6: [Bytes, Bytes | null] = cstringSplitOnce(after, ch("-"));
      const second: Bytes = x6[0];
      let x7: Bytes;
      if (second.length <= after.length) {
        const value: Bytes = cut(after, second.length);
        x7 = value;
      } else {
        x7 = NOTHING;
      }
      pairs = x7;
      if (eqIgnoreAsciiCase(first, BYTES_VA) && eqIgnoreAsciiCase(second, BYTES_POSIX_2)) {
        variant = variant.withSuffixCount(variant.suffixCount + 1);
        rest = pairs as Bytes;
      }
    }
  }
  return [variant, rest];
}

/** Returns the length of the variant at the start of `s`, with a separator or terminator that ends `s`, or `None` if too long. */
export function ulocVariantLen(s: Bytes): usize | null {
  const end = MAX_VARIANTS_LENGTH + 1;
  for (let at = 0; at < end; at++) {
    const x = s;
    if (x.length === 0 || (x.length >= 2 && (x[0] === ch(".") || x[0] === ch("@")))) return at;
    if (x.length >= 1 && x[0] === ch("-")) {
      const x3 = s;
      if (
        x3.length >= 3 &&
        x3[0] === ch("-") &&
        (x3[1] === ch("t") || x3[1] === ch("T") || x3[1] === ch("u") || x3[1] === ch("U") || x3[1] === ch("x") || x3[1] === ch("X")) &&
        x3[2] === ch("-")
      )
        return at;
    }
    if (!(x.length >= 1)) unreachable();
    const rest: Bytes = cut(x, 1);
    s = rest;
  }
  return null;
}

/** Appends `raw` in upper case, with '_' for '-' and `separator`. `raw` has at most `MAX_VARIANTS_LENGTH` bytes. */
export function appendVariant(raw: Bytes, separator: u8, sink: DynTextSink): void {
  const upper2: Bytes = zeros(179);
  const count = Math.min(179, raw.length);
  for (let i = 0; i < count; i++) {
    const c = raw[i];
    upper2[i] = c === ch("-") || c === separator ? ch("_") : upper(c);
  }
  let x: Bytes;
  if (raw.length <= 179) {
    const value: Bytes = cut(upper2, 0, raw.length);
    x = value;
  } else {
    x = NOTHING;
  }
  sink.addAll(x);
}

export function icuCommonUlocVariantLen(variant: Variant): usize {
  "use inline";
  return variant.raw.length + variant.suffix.length * variant.suffixCount;
}

export function variantHasSubtagLongerThan(variant: Variant, max: usize): boolean {
  let holds: boolean = variant.raw.length > max;
  if (holds) {
    const room = pinned(new SplitAnyIterator(variant.raw, 0, BYTES__2D));
    let iterator: Pinned<SplitAnyIterator> = room;
    let found: boolean = false;
    for (;;) {
      const next: Bytes | null = splitAnyIteratorNext(iterator);
      if (next === null) break;
      if (next.length > max) {
        found = true;
        break;
      }
    }
    holds = found;
  }
  return holds;
}

export function variantAppendTo(variant: Variant, sink: DynTextSink): void {
  "use inline";
  if (variant.raw.length !== 0) appendVariant(variant.raw, ch("_"), sink);
  const end = variant.suffixCount;
  for (let item = 0; item < end; item++) {
    sink.addAll(variant.suffix);
  }
}

/** Appends `language_Script_REGION_VARIANT`. Without a region the variant follows "__". */
export function appendSubtags(language: Bytes, script: Bytes, region: Bytes, variant: Variant, sink: DynTextSink): void {
  sink.addAll(language);
  for (const subtag of [script, region] as const) {
    if (subtag.length !== 0) {
      sink.add(ch("_"));
      sink.addAll(subtag);
    }
  }
  if (!(variant.raw.length === 0 && variant.suffixCount === 0)) {
    sink.addAll(region.length === 0 ? BYTES__ : BYTES_);
    variantAppendTo(variant, sink);
    return;
  }
}

export function icuCommonUlocUlocUlocGetLanguage(localeId2: Bytes): Subtag11 {
  const all = splitLanguage(localeId2)[0];
  const subtag = pinned(SUBTAG_EMPTY_11.copy());
  const all2 = subtag.bytes;
  const count = Math.min(11, all.length);
  for (let i = 0; i < count; i++) {
    const c = all[i];
    const byte = c === ch("_") ? ch("-") : lower(c);
    all2[i] = byte as u8;
    subtag.len = (subtag.len + 1) & 255;
  }
  return shortenCode_11(subtag, LANGUAGES);
}

export function icuCommonUlocUlocUlocGetScript(localeId2: Bytes): Subtag4 {
  "use inline";
  return subtagsScript(subtagsParse(localeId2));
}

export function icuCommonUlocUlocUlocGetCountry(localeId2: Bytes): Subtag3 {
  const all = subtagsParse(localeId2).region;
  const subtag = pinned(SUBTAG_EMPTY_3.copy());
  const all2 = subtag.bytes;
  const count = Math.min(3, all.length);
  for (let i = 0; i < count; i++) {
    const byte = upper(all[i]);
    all2[i] = byte as u8;
    subtag.len = (subtag.len + 1) & 255;
  }
  return shortenCode_3(subtag, COUNTRIES);
}

/** Returns whether `id` has no '@' and a one-byte subtag other than the last. */
export function hasBcp47Extension(id: Bytes): boolean {
  if (indexOfChar(id, ch("@")) !== null) return false;
  let len: usize = 0;
  for (const c of id) {
    if (!(c === ch("_") || c === ch("-"))) {
      len++;
    } else {
      if (len === 1) return true;
      len = 0;
    }
  }
  return false;
}

/** Returns `tag` unchanged if it converts to an empty ID. */
export function tagToLocaleId(tag: CowU8s): CowU8s {
  let x: Bytes;
  if (tag.kind === CowU8sKind.Borrowed) {
    const it = tag.value;
    x = it;
  } else {
    const it = tag.value;
    x = it.bytes();
  }
  const x2: [Pinned<Buf>, usize] = ulocimpForLanguageTag(x);
  const localeId2 = x2[0];
  return localeId2.length === 0 ? tag : { kind: CowU8sKind.Owned, value: localeId2 };
}

export function trimStartSpaces(s: Bytes): Bytes {
  "use inline";
  for (;;) {
    const x = s;
    if (!(x.length >= 1 && x[0] === ch(" "))) break;
    const rest: Bytes = cut(x, 1);
    s = rest;
  }
  return s;
}

export function trimSpaces(s: Bytes): Bytes {
  for (;;) {
    const x = s;
    if (!(x.length >= 1 && x[x.length - 1] === ch(" "))) break;
    const rest: Bytes = cut(x, 0, x.length - 1);
    s = rest;
  }
  return trimStartSpaces(s);
}

/** All bytes are zero, so initialization is a single `memset`. */
export function SORTED_KEYWORDS_EMPTY(): Pinned<SortedKeywords> {
  return pinned(
    new SortedKeywords(
      madeTimes<[Pinned<Subtag24>, Bytes | null]>(25, (): [Pinned<Subtag24>, Bytes | null] => [
        pinned(SUBTAG_EMPTY_24.copy()),
        null,
      ]).slice(),
      0,
    ),
  );
}

/** Parses `text`, the part after the '@'. Fills `self` in place, because returning the array would copy it. */
export function sortedKeywordsParse(sortedKeywords: Pinned<SortedKeywords>, text: Bytes): void {
  let rest: Bytes = trimStartSpaces(text);
  while (rest.length !== 0) {
    if (sortedKeywords.count === ULOC_MAX_NO_KEYWORDS) throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
    const x: [Bytes, Bytes | null] = cstringSplitOnce(rest, ch(";"));
    const keyword: Bytes = x[0];
    const after: Bytes | null = x[1];
    const x2: [Bytes, Bytes | null] = cstringSplitOnce(keyword, ch("="));
    if (!(x2[0].length >= 1 && x2[1] !== null)) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
    const name: Bytes = x2[0];
    const value: Bytes = x2[1]!;
    if (name.length > 24) throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
    const value2: Bytes = trimSpaces(value);
    if (value2.length === 0) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
    const subtag = pinned(SUBTAG_EMPTY_24.copy());
    const all = subtag.bytes;
    const all2: Pinned<Vec<u8>> = pinned(new Vec<u8>());
    for (const item of name) {
      if (item === ch(" ")) continue;
      all2.push(lower(item));
    }
    const all3 = all2;
    const all4: Lasting<u8[]> = all3.all();
    const count = Math.min(24, all4.length);
    for (let i = 0; i < count; i++) {
      const byte = all4[i];
      all[i] = byte;
      subtag.len = (subtag.len + 1) & 255;
    }
    sortedKeywordsInsert(sortedKeywords, subtag, value2);
    rest = trimStartSpaces(after ?? NOTHING);
  }
}

/** Inserts a keyword unless its name is present. The array must not be full. */
export function sortedKeywordsInsert(sortedKeywords: Pinned<SortedKeywords>, name: Pinned<Subtag24>, value: Bytes): void {
  let x: Lasting<[Pinned<Subtag24>, Bytes | null][]>;
  if (sortedKeywords.count <= 25) {
    const value2: Lasting<[Pinned<Subtag24>, Bytes | null][]> = subarray(sortedKeywords.sorted, 0, sortedKeywords.count);
    x = value2;
  } else {
    x = [];
  }
  const present: Lasting<[Pinned<Subtag24>, Bytes | null][]> = x;
  const position: usize | ThrownUsize = searchBy(present, (given: [Pinned<Subtag24>, Bytes | null]): int => {
    const other = given[0];
    return subtagCmp_24(other, name);
  });
  if (position instanceof ThrownUsize) {
    const at = position.error;
    const value2: true | null = checkedCopyWithin_Subtag24AndOptionU8s(sortedKeywords.sorted, [at, sortedKeywords.count], at + 1);
    if (value2 !== null) {
    }
    const value3 = pinned(name.copy());
    if (at < 25) sortedKeywords.sorted[at] = [value3, value];
    sortedKeywords.count++;
    return;
  }
}
