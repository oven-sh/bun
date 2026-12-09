// Made by tools/from-rust/bun.sh.
import { bitOf, ch, subarray } from "dough";
import { Ref } from "../rust/core.ts";
import { NOTHING, cut, isAsciiAlphanumeric, isSame, lower, upper } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, indexOfChar, lastIndexOfChar, makeAsciiLowercase, orderOfBytes } from "../rust/buf.ts";
import { pinned } from "../rust/vec.ts";
import { eqIgnoreAsciiCase } from "../rust/formatting.ts";
import { MAX_CHARSET_LENGTH } from "./constants.ts";
import { MAX_VARIANTS_LENGTH } from "./constants-2.ts";
import { U_ILLEGAL_ARGUMENT_ERROR } from "./constants-3.ts";
import { DynTextSink } from "./abstract.ts";
import { CowU8sKind } from "./records-2.ts";
import type { CowU8s } from "./records-2.ts";
import { Form } from "./records-3.ts";
import { ItemKind } from "./records-4.ts";
import type { Item } from "./records-4.ts";
import { LocidFields, LocidStorageKind } from "./records-5.ts";
import type { LocidStorage } from "./records-5.ts";
import { SmallChars, SortedKeywords } from "./records-9.ts";
import { Subtag24, Subtags, UKeywordsContext } from "./records-10.ts";
import { ThrownFromBytesUntilNulError, ThrownUErrorCode, Variant } from "./records-11.ts";
import { BYTES_, BYTES_3D, BYTES_40 } from "./literals.ts";
import { BYTES__ } from "./literals-3.ts";
import { COUNTRIES, LANGUAGES } from "./tables-3.ts";
import { CANONICALIZE_MAP, SUBTAG_EMPTY_11, SUBTAG_EMPTY_3 } from "./tables-5.ts";
import { DEFAULT_LOCALE } from "./tables-6.ts";
import { I_DEFAULT } from "./tables-10.ts";
import { SmallCharsAsTextSink } from "./behind.ts";
import { smallCharsAdd, smallCharsAddAll, smallCharsDeref } from "./icu-common-charstr.ts";
import { cstringSplitOnce } from "./icu-common-cstring.ts";
import { tryConcat_U8 } from "./model-bun-icu-common.ts";
import {
  SORTED_KEYWORDS_EMPTY,
  appendSubtags,
  appendVariant,
  hasBcp47Extension,
  icuCommonUlocVariantLen,
  shortenCode_11,
  shortenCode_3,
  sortedKeywordsParse,
  splitLanguage,
  subtagsParseWithVariant,
  subtagsScript,
  tagToLocaleId,
  trimSpaces,
} from "./icu-common-uloc.ts";
import { locidNameWithNul } from "./icu-common-locid.ts";
import { initDefaultLocale } from "./icu-common-locid-2.ts";
import { fromBytesUntilNul } from "./model-core-ffi.ts";

/** Appends `a=b;c=d`. */
export function sortedKeywordsAppendTo(sortedKeywords: Pinned<SortedKeywords>, sink: DynTextSink): void {
  let x: Lasting<[Pinned<Subtag24>, Bytes | null][]>;
  if (sortedKeywords.count <= 25) {
    const value: Lasting<[Pinned<Subtag24>, Bytes | null][]> = subarray(sortedKeywords.sorted, 0, sortedKeywords.count);
    x = value;
  } else {
    x = [];
  }
  for (let i = 0; i < x.length; i++) {
    const x2 = x[i];
    const name = x2[0];
    const value = x2[1];
    let x3: Bytes;
    if (name.len <= 24) {
      const value2: Bytes = cut(name.bytes, 0, name.len);
      x3 = value2;
    } else {
      x3 = NOTHING;
    }
    const value2: Bytes = value !== null ? value : NOTHING;
    if (i > 0) sink.add(ch(";"));
    sink.addAll(x3);
    sink.add(ch("="));
    sink.addAll(value2);
  }
}

/** Appends the well-formed prefix of an ill-formed value before it fails. */
export function ulocimpGetKeywordValueTo(localeId2: Bytes, keywordName: Bytes, sink: DynTextSink): void {
  if (!(keywordName.length !== 0 && keywordName.every(x => isAsciiAlphanumeric(x)))) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const localeId3: CowU8s = hasBcp47Extension(localeId2)
    ? tagToLocaleId({ kind: CowU8sKind.Borrowed, value: localeId2 })
    : { kind: CowU8sKind.Borrowed, value: localeId2 };
  let x: Bytes;
  if (localeId3.kind === CowU8sKind.Borrowed) {
    const it = localeId3.value;
    x = it;
  } else {
    const it = localeId3.value;
    x = it.bytes();
  }
  const rest: Bytes | null = cstringSplitOnce(x, ch("@"))[1];
  let rest2: Bytes | null = rest;
  const next = (): [Bytes, Bytes] | ThrownUErrorCode | null => {
    const old = rest2;
    rest2 = null as Bytes | null;
    if (old === null) return null;
    const x2: [Bytes, Bytes | null] = cstringSplitOnce(old, ch("="));
    if (!(x2[1] !== null)) return new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    const name: Bytes = x2[0];
    const after: Bytes = x2[1]!;
    const name2: Bytes = trimSpaces(name);
    if (!(name2.length !== 0 && name2.every(x3 => isAsciiAlphanumeric(x3)))) return new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    let value: Bytes;
    const x3: [Bytes, Bytes | null] = cstringSplitOnce(after, ch(";"));
    const lhs: Bytes = x3[0];
    const lhs2: Bytes | null = x3[1];
    value = lhs;
    rest2 = lhs2;
    return [name2, trimSpaces(value)];
  };
  for (;;) {
    const keyword = next();
    if (keyword === null) break;
    const result = keyword as [Bytes, Bytes] | ThrownUErrorCode;
    if (result instanceof ThrownUErrorCode) throw result;
    const name: Bytes = result[0];
    const value: Bytes = result[1];
    if (eqIgnoreAsciiCase(name, keywordName)) {
      let count = 0;
      for (const item of value) {
        if (!(isAsciiAlphanumeric(item) || item === 95 || item === 45 || item === 43 || item === 47)) break;
        count++;
      }
      const x2: [Bytes, Bytes] = count <= value.length ? [cut(value, 0, count), cut(value, count)] : [NOTHING, NOTHING];
      const wellFormed: Bytes = x2[0];
      const rest3: Bytes = x2[1];
      sink.addAll(wellFormed);
      if (value.length === 0 || rest3.length !== 0) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
      return;
    }
  }
}

/** Sets, replaces or (with an empty value) removes a keyword. */
export function ulocimpSetKeywordValue(keywordName: Bytes, keywordValue: Bytes, localeId2: Pinned<Buf>): void {
  const start = indexOfChar(localeId2.bytes(), ch("@")) ?? localeId2.length;
  let x: Bytes;
  if (start <= localeId2.length) {
    const value: Bytes = cut(localeId2.room, start, localeId2.length);
    x = value;
  } else {
    x = NOTHING;
  }
  const updated = pinned(ulocimpSetKeywordValueOfKeywords(x, keywordName, keywordValue));
  localeId2.truncate(start);
  localeId2.add(updated.bytes());
}

/** Returns the new text for `keywords`, which starts at the '@'. A new keyword precedes the first that sorts after it. */
export function ulocimpSetKeywordValueOfKeywords(keywords: Bytes, keywordName: Bytes, keywordValue: Bytes): Buf {
  if (
    !(keywordName.length !== 0 && keywordName.every(x => isAsciiAlphanumeric(x))) ||
    !keywordValue.every(x => isAsciiAlphanumeric(x) || x === 95 || x === 45 || x === 43 || x === 47)
  )
    throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  if (keywords.length <= 1) {
    if (keywordValue.length === 0) return new Buf();
    const onlyKeyword = pinned(tryConcat_U8([BYTES_40, keywordName, BYTES_3D, keywordValue]));
    const to = 1 + keywordName.length;
    let x: Bytes;
    if (to <= onlyKeyword.length) {
      const value: Bytes = cut(onlyKeyword.room, 0, to);
      x = value;
    } else {
      x = NOTHING;
    }
    makeAsciiLowercase(x);
    return onlyKeyword.moved();
  }
  const updated = pinned(new Buf());
  let isHandled: boolean = false as boolean;
  let x: Bytes;
  if (1 <= keywords.length) {
    const value: Bytes = cut(keywords, 1);
    x = value;
  } else {
    x = NOTHING;
  }
  let rest: Bytes | null = x as Bytes | null;
  const next = (): [Bytes, Bytes] | ThrownUErrorCode | null => {
    const old = rest;
    rest = null as Bytes | null;
    if (old === null) return null;
    const x2: [Bytes, Bytes | null] = cstringSplitOnce(old, ch("="));
    if (!(x2[1] !== null)) return new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    const name: Bytes = x2[0];
    const after: Bytes = x2[1]!;
    const name2: Bytes = trimSpaces(name);
    if (!(name2.length !== 0 && name2.every(x3 => isAsciiAlphanumeric(x3)))) return new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    let value: Bytes;
    const x3: [Bytes, Bytes | null] = cstringSplitOnce(after, ch(";"));
    const lhs: Bytes = x3[0];
    const lhs2: Bytes | null = x3[1];
    value = lhs;
    rest = lhs2;
    return [name2, trimSpaces(value)];
  };
  for (;;) {
    const keyword = next();
    if (keyword === null) break;
    const result = keyword as [Bytes, Bytes] | ThrownUErrorCode;
    if (result instanceof ThrownUErrorCode) throw result;
    if (!(result[1].length >= 1)) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    const name: Bytes = result[0];
    const value: Bytes = result[1];
    const all = pinned(new Buf());
    all.reserve(0 + keywordName.length);
    for (const item of keywordName) {
      all.push(lower(item));
    }
    const all2 = pinned(new Buf());
    all2.reserve(0 + name.length);
    for (const item of name) {
      all2.push(lower(item));
    }
    const order = orderOfBytes(all.bytes(), all2.bytes());
    if (order === 0 || (order < 0 && keywordValue.length !== 0 && !isHandled)) {
      if (keywordValue.length !== 0) ulocimpSetKeywordValueOfKeywordsAppend(updated, keywordName, keywordValue);
      isHandled = true as boolean;
    }
    if (order !== 0) ulocimpSetKeywordValueOfKeywordsAppend(updated, name, value);
  }
  if (!isHandled) {
    if (keywordValue.length === 0) return Buf.of(keywords);
    ulocimpSetKeywordValueOfKeywordsAppend(updated, keywordName, keywordValue);
  }
  return updated.moved();
}

export function ulocimpSetKeywordValueOfKeywordsAppend(keywords: Pinned<Buf>, name: Bytes, value: Bytes): void {
  "use inline";
  keywords.push(keywords.length === 0 ? ch("@") : ch(";"));
  for (const item of name) {
    keywords.push(lower(item));
  }
  keywords.push(ch("="));
  keywords.add(value);
}

export function uKeywordsContextNext(uKeywordsContext: Pinned<UKeywordsContext>): Item | null {
  let result: Bytes;
  try {
    let x: Bytes;
    if (uKeywordsContext.current <= uKeywordsContext.keywords.length) {
      const value: Bytes = cut(uKeywordsContext.keywords.room, uKeywordsContext.current, uKeywordsContext.keywords.length);
      x = value;
    } else {
      x = NOTHING;
    }
    result = fromBytesUntilNul(x);
  } catch (e) {
    if (!(e instanceof ThrownFromBytesUntilNulError)) throw e;
    result = NOTHING;
  }
  if (result.length === 0) return null;
  uKeywordsContext.current += result.length + 1;
  return { kind: ItemKind.Chars, value: result };
}

/** Returns `None` for an ID without '@'. */
export function icuCommonUlocUlocUlocOpenKeywords(localeId2: Bytes): Pinned<UKeywordsContext> | null {
  const localeId3: CowU8s = hasBcp47Extension(localeId2)
    ? tagToLocaleId({ kind: CowU8sKind.Borrowed, value: localeId2 })
    : { kind: CowU8sKind.Borrowed, value: localeId2 };
  let x: Bytes;
  if (localeId3.kind === CowU8sKind.Borrowed) {
    const it = localeId3.value;
    x = it;
  } else {
    const it = localeId3.value;
    x = it.bytes();
  }
  const keywords: Bytes | null = cstringSplitOnce(subtagsParseWithVariant(x)[2], ch("@"))[1];
  if (keywords === null) return null;
  const sorted = SORTED_KEYWORDS_EMPTY();
  sortedKeywordsParse(sorted, keywords);
  let result: Pinned<Buf> | ThrownUErrorCode;
  try {
    const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
    const sink: DynTextSink = new SmallCharsAsTextSink(chars2);
    let x3: Lasting<[Pinned<Subtag24>, Bytes | null][]>;
    if (sorted.count <= 25) {
      const value: Lasting<[Pinned<Subtag24>, Bytes | null][]> = subarray(sorted.sorted, 0, sorted.count);
      x3 = value;
    } else {
      x3 = [];
    }
    for (const item of x3) {
      const name = item[0];
      const value = item[1];
      let x4: Bytes;
      if (name.len <= 24) {
        const value2: Bytes = cut(name.bytes, 0, name.len);
        x4 = value2;
      } else {
        x4 = NOTHING;
      }
      sink.addAll(x4);
      sink.add(0);
    }
    let x4: Pinned<Buf>;
    if (chars2.len <= 64) {
      x4 = pinned(Buf.of(cut(chars2.inline, 0, chars2.len)));
    } else {
      const result2 = chars2.heap;
      if (result2 instanceof ThrownUErrorCode) throw result2;
      x4 = result2;
    }
    result = x4;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (result instanceof ThrownUErrorCode) throw result;
  return pinned(new UKeywordsContext(result.moved(), 0));
}

/** Replaces '_' by '-', unless the second byte is a separator (`x_foo`). */
export function withHyphens(tag: Bytes): CowU8s {
  let holds: boolean = indexOfChar(tag, ch("_")) === null;
  if (!holds) {
    let x: u8;
    if (1 < tag.length) {
      const value = tag[1];
      x = value;
    } else {
      x = 0;
    }
    holds = x === ch("_") || x === ch("-");
  }
  if (holds) {
    return { kind: CowU8sKind.Borrowed, value: tag };
  }
  const copy_ = pinned(Buf.of(tag));
  for (let i = 0; i < copy_.length; i++) {
    if (copy_.room[i] !== ch("_")) continue;
    copy_.room[i] = ch("-");
  }
  return { kind: CowU8sKind.Owned, value: copy_ };
}

/** `to_locale_id` for a tag that may have '_' as separator. */
export function toLocaleIdLeniently(id: Bytes): CowU8s {
  "use inline";
  if (hasBcp47Extension(id)) return tagToLocaleId(withHyphens(id));
  return { kind: CowU8sKind.Borrowed, value: id };
}

/** Fails if `canonicalize` replaces the subtags of `locale_id` by the default locale. */
export function checkNotDefault(localeId2: Bytes): void {
  const x2 = toLocaleIdLeniently(localeId2);
  let x: Bytes;
  if (x2.kind === CowU8sKind.Borrowed) {
    const it = x2.value;
    x = it;
  } else {
    const it = x2.value;
    x = it.bytes();
  }
  const all: Bytes = splitLanguage(x)[0];
  const isDefault = isSame(all, I_DEFAULT);
  if (isDefault) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
}

export function icuCommonUlocUlocCanonicalize(localeId2: Bytes, form: Form, sink: DynTextSink): void {
  const localeId3: CowU8s = toLocaleIdLeniently(localeId2);
  let x: Bytes;
  if (localeId3.kind === CowU8sKind.Borrowed) {
    const it = localeId3.value;
    x = it;
  } else {
    const it = localeId3.value;
    x = it.bytes();
  }
  const x2: [Subtags, Variant, Bytes] = subtagsParseWithVariant(x);
  const subtags = x2[0];
  const variant = x2[1];
  const rest: Bytes = x2[2];
  const x3: [Bytes, Bytes | null] = cstringSplitOnce(rest, ch("@"));
  const beforeAt: Bytes = x3[0];
  const afterAt: Bytes | null = x3[1];
  const isDefault = isSame(subtags.language, I_DEFAULT);
  const name = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  if (isDefault) {
    const x4: Gc<Ref<Gc<Ref<LocidStorage>> | null>> | null = DEFAULT_LOCALE.value;
    let result: Bytes | null;
    try {
      const x6: LocidStorage = x4 !== null ? x4.value!.value : initDefaultLocale();
      let x5: Pinned<LocidFields>;
      if (x6.kind === LocidStorageKind.Constant) {
        const fields = x6.value;
        x5 = fields;
      } else {
        const fields = x6.value;
        x5 = fields;
      }
      result = fromBytesUntilNul(locidNameWithNul(x5.fullName));
    } catch (e) {
      if (!(e instanceof ThrownFromBytesUntilNulError)) throw e;
      result = null;
    }
    let x5: Bytes;
    if (result !== null) {
      const value: Bytes = result as Bytes;
      x5 = value;
    } else {
      x5 = NOTHING;
    }
    smallCharsAddAll(name, x5);
  } else {
    const all = subtags.language;
    const subtag = pinned(SUBTAG_EMPTY_11.copy());
    const all2 = subtag.bytes;
    const count = Math.min(11, all.length);
    for (let i = 0; i < count; i++) {
      const c = all[i];
      const byte = c === ch("_") ? ch("-") : lower(c);
      all2[i] = byte as u8;
      subtag.len = (subtag.len + 1) & 255;
    }
    const result = pinned(shortenCode_11(subtag, LANGUAGES));
    let x4: Bytes;
    if (result.len <= 11) {
      const value: Bytes = cut(result.bytes, 0, result.len);
      x4 = value;
    } else {
      x4 = NOTHING;
    }
    const result2 = pinned(subtagsScript(subtags));
    let x5: Bytes;
    if (result2.len <= 4) {
      const value: Bytes = cut(result2.bytes, 0, result2.len);
      x5 = value;
    } else {
      x5 = NOTHING;
    }
    const all3 = subtags.region;
    const subtag2 = pinned(SUBTAG_EMPTY_3.copy());
    const all4 = subtag2.bytes;
    const count2 = Math.min(3, all3.length);
    for (let i = 0; i < count2; i++) {
      const byte = upper(all3[i]);
      all4[i] = byte as u8;
      subtag2.len = (subtag2.len + 1) & 255;
    }
    const result3 = pinned(shortenCode_3(subtag2, COUNTRIES));
    let x6: Bytes;
    if (result3.len <= 3) {
      const value: Bytes = cut(result3.bytes, 0, result3.len);
      x6 = value;
    } else {
      x6 = NOTHING;
    }
    appendSubtags(x4, x5, x6, variant, new SmallCharsAsTextSink(name));
  }
  if (form !== Form.Canonical && beforeAt.length >= 1 && beforeAt[0] === ch(".")) {
    const charset: Bytes = cut(beforeAt, 1);
    if (charset.length > MAX_CHARSET_LENGTH) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    smallCharsAddAll(name, beforeAt);
  }
  const equalSign: usize | null = afterAt !== null ? indexOfChar(afterAt, ch("=")) : null;
  if (afterAt !== null && equalSign === null) {
    const variantLen = icuCommonUlocVariantLen(variant) + bitOf(!(variant.raw.length === 0 && variant.suffixCount === 0));
    if (!((form as Form) === Form.Canonical)) {
      if (variantLen + afterAt.length > MAX_VARIANTS_LENGTH) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
      sink.addAll(smallCharsDeref(name));
      sink.add(ch("@"));
      sink.addAll(afterAt);
      return;
    }
    const count = Math.min(afterAt.length, MAX_VARIANTS_LENGTH + 1);
    let count2 = 0;
    for (let i = 0; i < count; i++) {
      const item = afterAt[i];
      if (!!(item === ch(".") || item === ch("@"))) break;
      count2++;
    }
    const isPresent = subtags.script.length !== 0;
    const isPresent2 = subtags.region.length !== 0;
    const isPresent3 = !(variant.raw.length === 0 && (variant.suffixCount as usize) === 0);
    const separators = isDefault
      ? BYTES__
      : !isPresent && !isPresent2 && !isPresent3
        ? BYTES__
        : (isPresent && isPresent2 && isPresent3) || (!isPresent && isPresent2 && isPresent3)
          ? NOTHING
          : BYTES_;
    if (variantLen + count2 > MAX_VARIANTS_LENGTH) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    smallCharsAddAll(name, separators);
    if (count2 > 0 && !(variant.raw.length === 0 && (variant.suffixCount as usize) === 0)) smallCharsAdd(name, ch("_"));
    let x4: Bytes;
    if (count2 <= afterAt.length) {
      const value: Bytes = cut(afterAt, 0, count2);
      x4 = value;
    } else {
      x4 = NOTHING;
    }
    appendVariant(x4, ch(","), new SmallCharsAsTextSink(name));
  }
  const map: Lasting<[Bytes, Bytes][]> = (form as Form) === Form.Canonical ? CANONICALIZE_MAP : [];
  const name2 = smallCharsDeref(name);
  let found: [Bytes, Bytes] | null = null;
  for (const item of map) {
    const id = item[0];
    if (isSame(id, name2)) {
      found = item;
      break;
    }
  }
  const result: [Bytes, Bytes] | null = found;
  let x4: Bytes;
  if (result !== null) {
    const canonical = result[1];
    x4 = canonical;
  } else {
    x4 = name2;
  }
  sink.addAll(x4);
  let x5: [Bytes, usize] | null;
  if (afterAt !== null && equalSign !== null) {
    let holds: boolean = !((form as Form) === Form.BaseName);
    if (holds) {
      let x6: Bytes;
      if (equalSign <= afterAt.length) {
        const value: Bytes = cut(afterAt, 0, equalSign);
        x6 = value;
      } else {
        x6 = NOTHING;
      }
      holds = indexOfChar(x6, ch(";")) === null;
    }
    x5 = holds ? [afterAt, equalSign] : null;
  } else {
    x5 = null;
  }
  if (x5 !== null) {
    const keywords = x5[0];
    sink.add(ch("@"));
    const sorted = SORTED_KEYWORDS_EMPTY();
    sortedKeywordsParse(sorted, keywords);
    sortedKeywordsAppendTo(sorted, sink);
  }
}

/** Returns the text before the last '_', without a leading `und`. The ID is not parsed. */
export function ulocGetParent(localeId2: Bytes): Bytes {
  const to = lastIndexOfChar(localeId2, ch("_")) ?? 0;
  let x: Bytes;
  if (to <= localeId2.length) {
    const value: Bytes = cut(localeId2, 0, to);
    x = value;
  } else {
    x = NOTHING;
  }
  if (
    localeId2.length >= 4 &&
    (localeId2[0] === ch("u") || localeId2[0] === ch("U")) &&
    (localeId2[1] === ch("n") || localeId2[1] === ch("N")) &&
    (localeId2[2] === ch("d") || localeId2[2] === ch("D")) &&
    localeId2[3] === ch("_")
  ) {
    let x2: Bytes;
    if (3 <= x.length) {
      const value: Bytes = cut(x, 3);
      x2 = value;
    } else {
      x2 = NOTHING;
    }
    return x2;
  }
  return x;
}
