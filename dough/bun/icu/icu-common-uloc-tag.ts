// Made by tools/from-rust/bun.sh.
import { bitOf, ch, int, subarray } from "dough";
import { NOTHING, cut, isAsciiAlphanumeric, isAsciiDigit, isAsciiLetter, isSame, isText, lower, upper } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, makeAsciiLowercase, orderOfBytes } from "../rust/buf.ts";
import { Vec, isSameList, pinned, sortPart, vecOf } from "../rust/vec.ts";
import { eqIgnoreAsciiCase } from "../rust/formatting.ts";
import { LDMLEXT } from "./constants.ts";
import { PRIVATEUSE } from "./constants-2.ts";
import { ULOC_TAG_SEP, U_ILLEGAL_ARGUMENT_ERROR } from "./constants-3.ts";
import { DynTextSink } from "./abstract.ts";
import { CowU8sKind } from "./records-2.ts";
import type { CowU8s } from "./records-2.ts";
import { Form } from "./records-3.ts";
import { Scanner, SmallChars, SplitAnyIterator, SplitIterator } from "./records-9.ts";
import { Subtags, UKeywordsContext } from "./records-10.ts";
import { ThrownUErrorCode, Variant } from "./records-11.ts";
import { BYTES_0, BYTES_2D, BYTES_2D_, BYTES_2D_U, BYTES_2D_X_2D_LVARIANT_2D } from "./literals.ts";
import { BYTES_UND_2D_X_2D } from "./literals-2.ts";
import { ULOCIMP_TO_LANGUAGE_TAG_TO_TABLE } from "./tables-2.ts";
import { COUNTRIES, DEPRECATEDLANGS, LANGUAGES, LANG_UND, PRIVATEUSE_KEY } from "./tables-3.ts";
import { DEPRECATEDREGIONS, LOCALE_ATTRIBUTE_KEY, POSIX_KEY, POSIX_VALUE, SUBTAG_EMPTY_11, SUBTAG_EMPTY_3 } from "./tables-5.ts";
import { SmallCharsAsTextSink } from "./behind.ts";
import { VecU8AsTextSink } from "./behind-2.ts";
import { smallCharsDeref } from "./icu-common-charstr.ts";
import { findRow_26, findRow_38 } from "./model-bun-icu-common.ts";
import {
  shortenCode_11,
  shortenCode_3,
  subtagsDefault,
  subtagsIsPlain,
  subtagsParse,
  subtagsScript,
  subtagsVariant,
  variantAppendTo,
} from "./icu-common-uloc.ts";
import { icuCommonUlocUlocCanonicalize, icuCommonUlocUlocUlocOpenKeywords, ulocimpGetKeywordValueTo } from "./icu-common-uloc-2.ts";
import { ulocimpToBcpKey, ulocimpToBcpType } from "./icu-common-uloc-keytype.ts";
import { splitAnyIteratorNext, splitIteratorNext } from "./core-string-immutable.ts";
import { cowDefault_U8s } from "./model-alloc-borrow.ts";

export function ultagIsRegionSubtag(s: Bytes): boolean {
  "use inline";
  return (s.length === 2 && s.every(x => isAsciiLetter(x))) || (s.length === 3 && s.every(x => isAsciiDigit(x)));
}

export function isVariantSubtag(s: Bytes): boolean {
  let holds: boolean = s.length >= 4 && s.length <= 8 && s.every(x => isAsciiAlphanumeric(x));
  if (holds) {
    let holds2: boolean = s.length > 4;
    if (!holds2) {
      let x: u8;
      if (0 < s.length) {
        const value = s[0];
        x = value;
      } else {
        x = 0;
      }
      holds2 = isAsciiDigit(x);
    }
    holds = holds2;
  }
  return holds;
}

export function isExtensionSingleton(s: Bytes): boolean {
  "use inline";
  return s.length >= 1 && s.length <= 1 && s.every(x => isAsciiAlphanumeric(x)) && !eqIgnoreAsciiCase(s, PRIVATEUSE_KEY);
}

/** Splits `s` before the first subtag that is a key, and drops the '-' at the split. */
export function splitAtKey(s: Bytes): [Bytes, Bytes | null] {
  let start: usize = 0;
  let iterator: Pinned<SplitIterator> = pinned(new SplitIterator(s, 0, ULOCIMP_TO_LANGUAGE_TAG_TO_TABLE));
  for (;;) {
    const next: Bytes | null = splitIteratorNext(iterator);
    if (next === null) break;
    let x: boolean;
    done2: {
      if (next.length === 2) {
        const first = next[0];
        const second = next[1];
        if (isAsciiAlphanumeric(first) && isAsciiLetter(second)) {
          x = true;
          break done2;
        }
      }
      x = false;
    }
    if (x) {
      const to = Math.max(start - 1, 0);
      let x2: Bytes;
      if (to <= s.length) {
        const value: Bytes = cut(s, 0, to);
        x2 = value;
      } else {
        x2 = NOTHING;
      }
      let x3: Bytes;
      if (start <= s.length) {
        const value: Bytes = cut(s, start);
        x3 = value;
      } else {
        x3 = NOTHING;
      }
      return [x2, x3];
    }
    start += next.length + 1;
  }
  return [s, null];
}

/** Puts `x` last. Longer keys sort as `u`, with "attribute" first, and equal the singleton `u`. */
export function compareExtensionKeys(left: Bytes, right: Bytes): int {
  const singleton = (key: Bytes): u8 => {
    if (key.length === 1 && key[0] === PRIVATEUSE) return 255;
    if (key.length === 1) {
      const singleton = key[0];
      return singleton;
    }
    return LDMLEXT;
  };
  const x = singleton(left);
  const x2 = singleton(right);
  const order = x < x2 ? -1 : bitOf(x > x2);
  let x3: int;
  if (order !== 0) {
    x3 = order;
  } else {
    let x4: int;
    if (left.length === 1 || right.length === 1) {
      x4 = 0;
    } else {
      const x5 = !isSame(left, LOCALE_ATTRIBUTE_KEY);
      const x6 = !isSame(right, LOCALE_ATTRIBUTE_KEY);
      x4 = bitOf(x5) - bitOf(x6) || orderOfBytes(left, right);
    }
    x3 = x4;
  }
  return x3;
}

/** Inserts `extension` in order, unless its key is a duplicate. */
export function insertExtension(extensions: Pinned<Vec<[Bytes, CowU8s]>>, extension: [Bytes, CowU8s]): void {
  const all: Lasting<[Bytes, CowU8s][]> = extensions.all();
  let found: [usize, int] | null = null;
  for (let i = 0; i < all.length; i++) {
    const x = all[i];
    const other = x[0];
    const item = compareExtensionKeys(extension[0], other);
    if (item <= 0) {
      found = [i, item];
      break;
    }
  }
  const result: [usize, int] | null = found;
  const x: [usize, int] = result !== null ? result : [extensions.length, 1];
  if (x[1] === 0) return;
  const index = x[0];
  extensions.insert(Math.min(index, extensions.length), extension);
}

/** Returns `None` if the extension would be ill-formed. `key` is alphanumeric. */
export function extensionForKeyword(key: Bytes, value: Pinned<Buf>): [Bytes, CowU8s] | null {
  if (key.length === 1 && key[0] === PRIVATEUSE) {
    const room = pinned(new SplitIterator(value.bytes(), 0, ULOCIMP_TO_LANGUAGE_TAG_TO_TABLE));
    let iterator: Pinned<SplitIterator> = room;
    let found: boolean = true;
    for (;;) {
      const next: Bytes | null = splitIteratorNext(iterator);
      if (next === null) break;
      if (!(next.length >= 1 && next.length <= 8 && next.every(x => isAsciiAlphanumeric(x)))) {
        found = false;
        break;
      }
    }
    return found ? [key, { kind: CowU8sKind.Owned, value }] : null;
  }
  if (key.length === 1) {
    const room = pinned(new SplitIterator(value.bytes(), 0, ULOCIMP_TO_LANGUAGE_TAG_TO_TABLE));
    let iterator: Pinned<SplitIterator> = room;
    let found: boolean = true;
    for (;;) {
      const next: Bytes | null = splitIteratorNext(iterator);
      if (next === null) break;
      if (!(next.length >= 2 && next.length <= 8 && next.every(x => isAsciiAlphanumeric(x)))) {
        found = false;
        break;
      }
    }
    return found ? [key, { kind: CowU8sKind.Owned, value }] : null;
  }
  const x: Bytes | null = ulocimpToBcpKey(key);
  const bcpKey: Bytes | null = x !== null ? x : null;
  let x2: Bytes | null;
  if (bcpKey !== null) {
    x2 = bcpKey;
  } else {
    let x3: boolean;
    done2: {
      if (key.length === 2) {
        const first = key[0];
        const second = key[1];
        if (isAsciiAlphanumeric(first) && isAsciiLetter(second)) {
          x3 = true;
          break done2;
        }
      }
      x3 = false;
    }
    x2 = x3 ? key : null;
  }
  if (x2 === null) return null;
  const bcpKey2: Bytes = x2;
  const bcpType: Bytes | null = ulocimpToBcpType(key, value.bytes());
  if (bcpType !== null) {
    return [bcpKey2, { kind: CowU8sKind.Borrowed, value: bcpType }];
  }
  makeAsciiLowercase(value.bytes());
  const room = pinned(new SplitIterator(value.bytes(), 0, ULOCIMP_TO_LANGUAGE_TAG_TO_TABLE));
  let iterator: Pinned<SplitIterator> = room;
  let found: boolean = true;
  for (;;) {
    const next: Bytes | null = splitIteratorNext(iterator);
    if (next === null) break;
    if (!(next.length >= 3 && next.length <= 8 && next.every(x3 => isAsciiAlphanumeric(x3)))) {
      found = false;
      break;
    }
  }
  return found ? [bcpKey2, { kind: CowU8sKind.Owned, value }] : null;
}

/** Sorts and deduplicates the attributes, valid or not, and puts a '-' before each. Ignores up to two trailing '-'. */
export function joinAttributes(value: Bytes): Buf {
  let iterator: Pinned<SplitIterator> = pinned(new SplitIterator(value, 0, ULOCIMP_TO_LANGUAGE_TAG_TO_TABLE));
  const all = pinned(new Vec<Bytes>());
  for (;;) {
    const next: Bytes | null = splitIteratorNext(iterator);
    if (next === null) break;
    all.push(next);
  }
  if ((all.length > 0 && all.room[all.length - 1].length === 0 ? (() => all.pop())() : null) !== null)
    all.length > 0 && all.room[all.length - 1].length === 0 ? (() => all.pop())() : null;
  sortPart(all.room, 0, all.length, (x, y) => orderOfBytes(x, y));
  all.dedup((x, y) => isSame(x, y));
  const joined = pinned(new Buf());
  const all2: Lasting<Bytes[]> = all.all();
  for (const item of all2) {
    const sink: DynTextSink = new VecU8AsTextSink(joined);
    sink.add(ULOC_TAG_SEP);
    sink.addAll(item);
  }
  return joined.moved();
}

export function appendKeywordsToLanguageTag(localeId2: Bytes, sink: DynTextSink, hadPosix: boolean): void {
  const keywords: Pinned<UKeywordsContext> | null = icuCommonUlocUlocUlocOpenKeywords(localeId2);
  const extensions = pinned(new Vec<[Bytes, CowU8s]>());
  let attributes: Pinned<Buf> = pinned(new Buf());
  const all: Lasting<Pinned<UKeywordsContext>[]> = keywords !== null ? [keywords] : [];
  for (const part of all) {
    until: {
      let iterator: Pinned<SplitIterator> = pinned(new SplitIterator(part.keywords.bytes(), 0, BYTES_0));
      for (;;) {
        const next: Bytes | null = splitIteratorNext(iterator);
        if (next === null) break;
        if (next.length === 0) break until;
        let result: Pinned<Buf> | ThrownUErrorCode;
        try {
          const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
          const sink2: DynTextSink = new SmallCharsAsTextSink(chars2);
          ulocimpGetKeywordValueTo(localeId2, next, sink2);
          let x2: Pinned<Buf>;
          if (chars2.len <= 64) {
            x2 = pinned(Buf.of(cut(chars2.inline, 0, chars2.len)));
          } else {
            const result2 = chars2.heap;
            if (result2 instanceof ThrownUErrorCode) throw result2;
            x2 = result2;
          }
          result = x2;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result = e;
        }
        let extension: [Bytes, CowU8s] | null;
        if (result instanceof ThrownUErrorCode) {
          extension = null;
        } else {
          const value = result as Pinned<Buf>;
          if (isSame(next, LOCALE_ATTRIBUTE_KEY)) {
            attributes = pinned(joinAttributes(value.bytes()));
            extension = [next, cowDefault_U8s()];
          } else {
            const value2 = result as Pinned<Buf>;
            extension = extensionForKeyword(next, value2);
          }
        }
        if (extension !== null) {
          const extension2 = extension as [Bytes, CowU8s];
          insertExtension(extensions, extension2);
        }
      }
    }
  }
  if (hadPosix) {
    insertExtension(extensions, [POSIX_KEY, { kind: CowU8sKind.Borrowed, value: POSIX_VALUE }]);
  }
  let isInLdmlExtension: boolean = false as boolean;
  const all2: Lasting<[Bytes, CowU8s][]> = extensions.all();
  for (const item of all2) {
    const key = item[0];
    const value = item[1];
    if (!isInLdmlExtension && key.length > 1) {
      sink.addAll(BYTES_2D_U);
      isInLdmlExtension = true as boolean;
    }
    if (isSame(key, LOCALE_ATTRIBUTE_KEY)) {
      sink.addAll(attributes.bytes());
      continue;
    }
    sink.add(ULOC_TAG_SEP);
    sink.addAll(key);
    let holds: boolean = key.length === 1;
    if (!holds) {
      let x2: Bytes;
      if (value.kind === CowU8sKind.Borrowed) {
        const it = value.value;
        x2 = it;
      } else {
        const it = value.value;
        x2 = it.bytes();
      }
      holds = !(isText(x2, "true") || isText(x2, "yes"));
    }
    if (holds) {
      const x2 = value as CowU8s;
      let x: Bytes;
      if (x2.kind === CowU8sKind.Borrowed) {
        const it = x2.value;
        x = it;
      } else {
        const it = x2.value;
        x = it.bytes();
      }
      sink.add(ULOC_TAG_SEP);
      sink.addAll(x);
    }
  }
}

export function appendSubtagsToLanguageTag(parsed: Subtags, sink: DynTextSink): void {
  const all = parsed.language;
  const subtag = pinned(SUBTAG_EMPTY_11.copy());
  const all2 = subtag.bytes;
  const count = Math.min(11, all.length);
  for (let i = 0; i < count; i++) {
    const c = all[i];
    const byte = c === ch("_") ? ch("-") : lower(c);
    all2[i] = byte as u8;
    subtag.len = (subtag.len + 1) & 255;
  }
  const x = pinned(shortenCode_11(subtag, LANGUAGES));
  const x2 = pinned(subtagsScript(parsed));
  const all3 = parsed.region;
  const subtag2 = pinned(SUBTAG_EMPTY_3.copy());
  const all4 = subtag2.bytes;
  const count2 = Math.min(3, all3.length);
  for (let i = 0; i < count2; i++) {
    const byte = upper(all3[i]);
    all4[i] = byte as u8;
    subtag2.len = (subtag2.len + 1) & 255;
  }
  const region = pinned(shortenCode_3(subtag2, COUNTRIES));
  let x4: Bytes;
  if (x.len <= 11) {
    const value: Bytes = cut(x.bytes, 0, x.len);
    x4 = value;
  } else {
    x4 = NOTHING;
  }
  let x3: Bytes;
  if (x4.length >= 2 && x4.length <= 8 && x4.every(x5 => isAsciiLetter(x5))) {
    const to = Math.trunc(DEPRECATEDLANGS.length / 8);
    let x5: Bytes;
    if (x.len <= 11) {
      const value: Bytes = cut(x.bytes, 0, x.len);
      x5 = value;
    } else {
      x5 = NOTHING;
    }
    const x7: Bytes | null = findRow_38(DEPRECATEDLANGS.subarray(0, to * 8), x5);
    let x6: Bytes;
    if (x.len <= 11) {
      const value: Bytes = cut(x.bytes, 0, x.len);
      x6 = value;
    } else {
      x6 = NOTHING;
    }
    x3 = x7 ?? x6;
  } else {
    x3 = LANG_UND;
  }
  sink.addAll(x3);
  let x5: Bytes;
  if (x2.len <= 4) {
    const value: Bytes = cut(x2.bytes, 0, x2.len);
    x5 = value;
  } else {
    x5 = NOTHING;
  }
  if (x5.length !== 0) {
    let x6: Bytes;
    if (x2.len <= 4) {
      const value: Bytes = cut(x2.bytes, 0, x2.len);
      x6 = value;
    } else {
      x6 = NOTHING;
    }
    sink.add(ULOC_TAG_SEP);
    sink.addAll(x6);
  }
  let x6: Bytes;
  if (region.len <= 3) {
    const value: Bytes = cut(region.bytes, 0, region.len);
    x6 = value;
  } else {
    x6 = NOTHING;
  }
  if (ultagIsRegionSubtag(x6)) {
    const to = Math.trunc(DEPRECATEDREGIONS.length / 6);
    let x7: Bytes;
    if (region.len <= 3) {
      const value: Bytes = cut(region.bytes, 0, region.len);
      x7 = value;
    } else {
      x7 = NOTHING;
    }
    const current: Bytes | null = findRow_26(DEPRECATEDREGIONS.subarray(0, to * 6), x7);
    let x8: Bytes;
    if (region.len <= 3) {
      const value: Bytes = cut(region.bytes, 0, region.len);
      x8 = value;
    } else {
      x8 = NOTHING;
    }
    sink.add(ULOC_TAG_SEP);
    sink.addAll(current ?? x8);
    return;
  }
}

export function ulocimpToLanguageTagTo(localeId2: Bytes, sink: DynTextSink): void {
  let result: Subtags | ThrownUErrorCode;
  try {
    result = subtagsParse(localeId2);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (!(result instanceof ThrownUErrorCode)) {
    const parsed = result as Subtags;
    if (subtagsIsPlain(parsed)) {
      appendSubtagsToLanguageTag(parsed, sink);
      return;
    }
  }
  const canonical = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  icuCommonUlocUlocCanonicalize(localeId2, Form.Canonical, new SmallCharsAsTextSink(canonical));
  const all = smallCharsDeref(canonical);
  if (all.length > 0 && all[0] === ch("@")) {
    let result2: Pinned<UKeywordsContext> | null | ThrownUErrorCode;
    try {
      result2 = icuCommonUlocUlocUlocOpenKeywords(smallCharsDeref(canonical));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = e;
    }
    if (!(result2 instanceof ThrownUErrorCode) && result2 !== null) {
      const keywords = result2 as Pinned<UKeywordsContext>;
      let iterator: Pinned<SplitIterator> = pinned(new SplitIterator(keywords.keywords.bytes(), 0, BYTES_0));
      const all2: Lasting<Bytes[]> = [PRIVATEUSE_KEY];
      const all3: Pinned<Vec<Bytes>> = pinned(new Vec<Bytes>());
      for (;;) {
        const next: Bytes | null = splitIteratorNext(iterator);
        if (next === null) break;
        if (next.length === 0) break;
        all3.push(next);
      }
      const list = pinned(vecOf<Bytes>(all2));
      if (isSameList<Bytes>(all3.all(), list.all(), (x, y) => isSame(x, y))) {
        let result3: Pinned<Buf>;
        try {
          const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
          const sink2: DynTextSink = new SmallCharsAsTextSink(chars2);
          ulocimpGetKeywordValueTo(localeId2, PRIVATEUSE_KEY, sink2);
          let x2: Pinned<Buf>;
          if (chars2.len <= 64) {
            x2 = pinned(Buf.of(cut(chars2.inline, 0, chars2.len)));
          } else {
            const result4 = chars2.heap;
            if (result4 instanceof ThrownUErrorCode) throw result4;
            x2 = result4;
          }
          result3 = x2;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
        }
        const room = pinned(new SplitIterator(result3.bytes(), 0, ULOCIMP_TO_LANGUAGE_TAG_TO_TABLE));
        let iterator2: Pinned<SplitIterator> = room;
        let found: boolean = true;
        for (;;) {
          const next: Bytes | null = splitIteratorNext(iterator2);
          if (next === null) break;
          if (!(next.length >= 1 && next.length <= 8 && next.every(x => isAsciiAlphanumeric(x)))) {
            found = false;
            break;
          }
        }
        if (found) {
          sink.addAll(BYTES_UND_2D_X_2D);
          sink.addAll(result3.bytes());
          return;
        }
      }
    }
  }
  let result2: Subtags | null;
  try {
    result2 = subtagsParse(smallCharsDeref(canonical));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = null;
  }
  let x: Subtags;
  if (result2 !== null) {
    const value = result2 as Subtags;
    x = value;
  } else {
    x = subtagsDefault();
  }
  appendSubtagsToLanguageTag(x, sink);
  const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  const sink2: DynTextSink = new SmallCharsAsTextSink(chars2);
  const x3: [Variant, Bytes] = subtagsVariant(x);
  const variant = x3[0];
  variantAppendTo(variant, sink2);
  let x4: Pinned<Buf>;
  if (chars2.len <= 64) {
    x4 = pinned(Buf.of(cut(chars2.inline, 0, chars2.len)));
  } else {
    const result3 = chars2.heap;
    if (result3 instanceof ThrownUErrorCode) throw result3;
    x4 = result3;
  }
  const x42: Pinned<Buf> = x4;
  makeAsciiLowercase(x42.bytes());
  const hadPosix = isSame(x42.bytes(), POSIX_VALUE);
  if (x42.length === 0 || hadPosix) {
    appendKeywordsToLanguageTag(smallCharsDeref(canonical), sink, hadPosix);
    return;
  }
  const variantSubtags = (): Lasting<Bytes[]> => {
    let iterator: Pinned<SplitAnyIterator> = pinned(new SplitAnyIterator(x42.bytes(), 0, BYTES_2D_));
    const all2: Pinned<Vec<Bytes>> = pinned(new Vec<Bytes>());
    for (;;) {
      const next: Bytes | null = splitAnyIteratorNext(iterator);
      if (next === null) break;
      if (next.length === 0) continue;
      all2.push(next);
    }
    return all2.all();
  };
  const variants = pinned(new Vec<Bytes>());
  const left: Lasting<Bytes[]> = variantSubtags();
  for (const subtag of left) {
    if (isVariantSubtag(subtag)) {
      variants.push(subtag);
    } else if (subtag.length >= 1 && subtag.length <= 8 && subtag.every(x2 => isAsciiAlphanumeric(x2))) {
      break;
    }
  }
  sortPart(variants.room, 0, variants.length, (x2, y) => orderOfBytes(x2, y));
  variants.dedup((x, y) => isSame(x, y));
  const all2: Lasting<Bytes[]> = variants.all();
  for (const item of all2) {
    sink.add(ULOC_TAG_SEP);
    sink.addAll(item);
  }
  appendKeywordsToLanguageTag(smallCharsDeref(canonical), sink, false);
  let prefix: Bytes = BYTES_2D_X_2D_LVARIANT_2D;
  const left2: Lasting<Bytes[]> = variantSubtags();
  let skips = true;
  for (const subtag of left2) {
    if (skips && isVariantSubtag(subtag)) continue;
    skips = false;
    if (!(subtag.length >= 1 && subtag.length <= 8 && subtag.every(x2 => isAsciiAlphanumeric(x2)))) break;
    sink.addAll(prefix);
    sink.addAll(subtag);
    prefix = BYTES_2D;
  }
}

/** Consumes the next subtag if it passes `test`. */
export function scannerNextIf_Fn(scanner: Pinned<Scanner>, test: (a: Bytes) => boolean): Bytes | null {
  const left: Lasting<Bytes[]> = scanner.subtags;
  let x: Bytes | null;
  if (left.length > 0 && test(left[0])) {
    scanner.subtags = subarray(left, 1);
    x = left[0];
  } else {
    x = null;
  }
  if (x === null) return null;
  const subtag: Bytes = x;
  scanner.next += subtag.length + 1;
  return subtag;
}

/** Consumes the next subtag if it passes `test`. */
export function scannerNextIf_Fn_2(scanner: Pinned<Scanner>, test: (a: Bytes) => boolean): Bytes | null {
  const left: Lasting<Bytes[]> = scanner.subtags;
  let x: Bytes | null;
  if (left.length > 0 && test(left[0])) {
    scanner.subtags = subarray(left, 1);
    x = left[0];
  } else {
    x = null;
  }
  if (x === null) return null;
  const subtag: Bytes = x;
  scanner.next += subtag.length + 1;
  return subtag;
}

/** Consumes the next subtag if it passes `test`. */
export function scannerNextIf_Fn_3(scanner: Pinned<Scanner>, test: (a: Bytes) => boolean): Bytes | null {
  const left: Lasting<Bytes[]> = scanner.subtags;
  let x: Bytes | null;
  if (left.length > 0 && test(left[0])) {
    scanner.subtags = subarray(left, 1);
    x = left[0];
  } else {
    x = null;
  }
  if (x === null) return null;
  const subtag: Bytes = x;
  scanner.next += subtag.length + 1;
  return subtag;
}
