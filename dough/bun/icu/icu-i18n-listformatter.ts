// Made by tools/from-rust/bun.sh.
import { ch, load16, subarray, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { allFrom, anyFrom } from "../rust/lists.ts";
import { NOTHING, cut, isSame, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, encodeUtf16, indexOfChar, listed } from "../rust/buf.ts";
import { Vec, pinned, roomy, vecOf } from "../rust/vec.ts";
import { STYLE_LEN_MAX } from "./constants-2.ts";
import { UNDEFINED_FIELD, URES_ALIAS, USCRIPT_HEBREW, U_MISSING_RESOURCE_ERROR, U_RESOURCE_TYPE_MISMATCH } from "./constants-3.ts";
import { ArrayVecU824 } from "./records.ts";
import { ContextualPattern } from "./records-2.ts";
import { FormattedList } from "./records-3.ts";
import {
  ListFormatter,
  ListPatterns,
  ListPatternsSink,
  LocidFields,
  LocidStorageKind,
  MapEntryVecU8ResultArcListPatternsUErrorCodeKind,
} from "./records-5.ts";
import type { LocidStorage, MapEntryVecU8ResultArcListPatternsUErrorCode } from "./records-5.ts";
import { MapOccupiedEntryVecU8ResultArcListPatternsUErrorCode, MapVacantEntryVecU8ResultArcListPatternsUErrorCode } from "./records-6.ts";
import { Opened } from "./records-7.ts";
import { PatternParts, ResourceValue } from "./records-8.ts";
import { UResOpenType } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_0, BYTES_3A } from "./literals.ts";
import { BYTES_LISTPATTERN } from "./literals-2.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { SPANISH } from "./tables-5.ts";
import { ALIASED_STYLE_PREFIX, CREATE_INSTANCE_PATTERNS, HEBREW } from "./tables-6.ts";
import { ListPatternsSinkAsResourceSink } from "./behind.ts";
import { utf16Get } from "./icu-common-utf16.ts";
import { bytesViewSlice_U162RangeFromUsize, bytesViewSlice_U162RangeUsize } from "./icu-common-bytes.ts";
import { arrayVecDefault_U824, arrayVecExtend_U824 } from "./icu-common-arrayvec.ts";
import {
  formattedStringBuilderInsert,
  formattedStringBuilderWriteTerminator,
  newFormattedStringBuilder,
} from "./icu-i18n-formatted-string-builder.ts";
import { tryConcat_U8 } from "./model-bun-icu-common.ts";
import { placesAdd, placesClear, placesFind_Fn } from "./model-entry.ts";
import { localeGetName } from "./icu-common-locid.ts";
import { newPatternParts, patternPartsPieces } from "./icu-common-simpleformatter.ts";
import { openWithType } from "./icu-common-uresbund-2.ts";
import { uResourceBundleGetByKeyWithFallback } from "./icu-common-uresbund-3.ts";
import { uresGetAllItemsWithFallback } from "./icu-common-uresbund-4.ts";
import { newDataString, resourceDataItemAt, resourceDataKeyAt, resourceDataSplitCount32 } from "./icu-common-uresdata.ts";
import { resourceValueGetTable, resourceValueGetUnicodeString } from "./icu-common-uresdata-2.ts";
import { uscriptGetScript } from "./icu-common-uchar.ts";
import { deferOom_VecU16 } from "./icu-common-memory.ts";
import { oneShotHasherWrite } from "./model-bun-wyhash.ts";

/** Spanish "y" becomes "e" before "i" and "hi", except before "hia" and "hie". */
export function shouldChangeToE(text: Lasting<u16[]>): boolean {
  let holds: boolean;
  if (0 < text.length) {
    const unit = text[0];
    const all = "hH";
    holds = anyFrom(0, 2, i => all.charCodeAt(i) === unit);
  } else {
    holds = false;
  }
  let holds2: boolean = holds;
  if (holds2) {
    let holds3: boolean;
    if (1 < text.length) {
      const unit = text[1];
      const all = "iI";
      holds3 = anyFrom(0, 2, i => all.charCodeAt(i) === unit);
    } else {
      holds3 = false;
    }
    holds2 = holds3;
  }
  let holds3: boolean = holds2;
  if (holds3) {
    let holds4: boolean;
    if (2 < text.length) {
      const unit = text[2];
      const all = "aAeE";
      holds4 = anyFrom(0, 4, i => all.charCodeAt(i) === unit);
    } else {
      holds4 = false;
    }
    holds3 = !holds4;
  }
  let holds4: boolean = holds3;
  if (!holds4) {
    let holds5: boolean;
    if (0 < text.length) {
      const unit = text[0];
      const all = "iI";
      holds5 = anyFrom(0, 2, i => all.charCodeAt(i) === unit);
    } else {
      holds5 = false;
    }
    holds4 = holds5;
  }
  return holds4;
}

/** Spanish "o" becomes "u" before "o", "ho", "8", and "11" if it is followed by a space or the end. */
export function shouldChangeToU(text: Lasting<u16[]>): boolean {
  let holds: boolean;
  if (0 < text.length) {
    const unit = text[0];
    const all = "oO8";
    holds = anyFrom(0, 3, i => all.charCodeAt(i) === unit);
  } else {
    holds = false;
  }
  let holds2: boolean = holds;
  if (!holds2) {
    let holds3: boolean;
    if (0 < text.length) {
      const unit = text[0];
      const all = "hH";
      holds3 = anyFrom(0, 2, i => all.charCodeAt(i) === unit);
    } else {
      holds3 = false;
    }
    let holds4: boolean = holds3;
    if (holds4) {
      let holds5: boolean;
      if (1 < text.length) {
        const unit = text[1];
        const all = "oO";
        holds5 = anyFrom(0, 2, i => all.charCodeAt(i) === unit);
      } else {
        holds5 = false;
      }
      holds4 = holds5;
    }
    holds2 = holds4;
  }
  return (
    holds2 ||
    (text.length === 2 && text[0] === 49 && text[1] === 49) ||
    (text.length >= 3 && text[0] === 49 && text[1] === 49 && text[2] === 32)
  );
}

/** Hebrew vav is followed by a hyphen if the item does not start with a character of the Hebrew script. */
export function shouldChangeToVavDash(text: Lasting<u16[]>): boolean {
  "use inline";
  return text.length !== 0 && uscriptGetScript(0 < text.length ? utf16Get(text, 0) : 0xffff) !== USCRIPT_HEBREW;
}

export function newContextualPattern(
  pattern: Lasting<u16[]>,
  replacement: [string, string, (a: Lasting<u16[]>) => boolean] | null,
): ContextualPattern {
  let contextual: [(a: Lasting<u16[]>) => boolean, PatternParts] | null;
  done: {
    if (replacement !== null) {
      const from = replacement[0];
      const to = replacement[1];
      const test = replacement[2];
      const all: Lasting<u16[]> = encodeUtf16(from);
      const count = pattern.length;
      if (count === all.length && allFrom(0, count, i => pattern[i] === all[i])) {
        const all2: Lasting<u16[]> = encodeUtf16(to);
        let result: Pinned<Vec<u16>> | ThrownUErrorCode;
        try {
          result = pinned(vecOf<u16>(all2));
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result = e;
        }
        contextual = [test, newPatternParts((deferOom_VecU16(result) ?? pinned(new Vec<u16>())).all())];
        break done;
      }
    }
    contextual = null;
  }
  return new ContextualPattern(newPatternParts(pattern), contextual);
}

export function newListPatterns(
  language: Bytes,
  given: [Pinned<Vec<u16>>, Pinned<Vec<u16>>, Pinned<Vec<u16>>, Pinned<Vec<u16>>],
): ListPatterns {
  const two = given[0];
  const start = given[1];
  const middle = given[2];
  const end = given[3];
  const replacements: Lasting<[string, string, (a: Lasting<u16[]>) => boolean][]> = isText(language, "es")
    ? SPANISH
    : isText(language, "he") || isText(language, "iw")
      ? HEBREW
      : [];
  let found: [string, string, (a: Lasting<u16[]>) => boolean] | null = null;
  for (const item of replacements) {
    const from = item[0];
    const all: Lasting<u16[]> = two.all();
    const all2: Lasting<u16[]> = encodeUtf16(from);
    const count = all.length;
    let holds: boolean = count === all2.length && allFrom(0, count, i => all[i] === all2[i]);
    if (!holds) {
      const all3: Lasting<u16[]> = end.all();
      const all4: Lasting<u16[]> = encodeUtf16(from);
      const count2 = all3.length;
      holds = count2 === all4.length && allFrom(0, count2, i => all3[i] === all4[i]);
    }
    if (holds) {
      found = item;
      break;
    }
  }
  const result: [string, string, (a: Lasting<u16[]>) => boolean] | null = found;
  const two2 = pinned(newContextualPattern(two.all(), result));
  const start2 = newPatternParts(start.all());
  const middle2 = newPatternParts(middle.all());
  const end2 = pinned(newContextualPattern(end.all(), result));
  const appends = (it: PatternParts): boolean => {
    let holds: boolean = it.order <= 0;
    if (holds) {
      const x2: [Lasting<u16[]>, Lasting<u16[]>, Lasting<u16[]>] = patternPartsPieces(it);
      holds = x2[0].length === 0;
    }
    return holds;
  };
  const all: Lasting<PatternParts[]> = [two2.default_, start2, middle2, end2.default_];
  const onlyAppend = all.every(x => appends(x));
  return new ListPatterns(two2.moved(), start2, middle2, end2.moved(), onlyAppend);
}

/** Passes each item but the first with the pattern that adds it. */
export function listPatternsForEach_Fn(
  listPatterns: Pinned<ListPatterns>,
  items: Lasting<Lasting<u16[]>[]>,
  add: (a: PatternParts, b: Lasting<u16[]>) => void,
): void {
  "use inline";
  if (items.length === 0 || items.length === 1) return;
  if (items.length === 2) {
    const second: Lasting<u16[]> = items[1];
    const x2 = listPatterns.two.contextual;
    let x: PatternParts;
    done2: {
      if (x2 !== null) {
        const test = x2[0];
        const pattern = x2[1];
        if (test(second)) {
          x = pattern;
          break done2;
        }
      }
      x = listPatterns.two.default_;
    }
    add(x, second);
    return;
  }
  const second: Lasting<u16[]> = items[1];
  const last: Lasting<u16[]> = items[items.length - 1];
  const middle: Lasting<Lasting<u16[]>[]> = subarray(items, 2, items.length - 1);
  add(listPatterns.start, second);
  for (const item of middle) {
    add(listPatterns.middle, item);
  }
  const x2 = listPatterns.end.contextual;
  let x: PatternParts;
  done: {
    if (x2 !== null) {
      const test = x2[0];
      const pattern = x2[1];
      if (test(last)) {
        x = pattern;
        break done;
      }
    }
    x = listPatterns.end.default_;
  }
  add(x, last);
}

/** Returns "standard" for "/LOCALE/listPattern/standard/end", and an empty style if `alias` names none. */
export function aliasedStyle(alias: Bytes): ArrayVecU824 {
  const from = ALIASED_STYLE_PREFIX.length;
  const end = Math.trunc(alias.length / 2) + 1;
  let found: usize | null = null;
  for (let item = from; item < end; item++) {
    const self: Bytes = bytesViewSlice_U162RangeUsize(alias, [item - ALIASED_STYLE_PREFIX.length, item]);
    const to = Math.trunc(self.length / 2);
    if (to === ALIASED_STYLE_PREFIX.length && allFrom(0, to, i => load16(self, i * 2) === ALIASED_STYLE_PREFIX[i])) {
      found = item;
      break;
    }
  }
  const result: usize | null = found;
  const rows: Bytes = bytesViewSlice_U162RangeFromUsize(alias, [
    result ?? Math.trunc(alias.length / 2),
    result ?? Math.trunc(alias.length / 2),
  ]);
  const to = Math.trunc(rows.length / 2);
  let count = 0;
  for (let i = 0; i < to; i++) {
    const item = load16(rows, i * 2);
    if (item === 47) break;
    count++;
  }
  if (count > STYLE_LEN_MAX + 1) return arrayVecDefault_U824();
  const new_ = pinned(new ArrayVecU824(new Uint8Array(24), 0));
  const all = new_.units;
  const all2: Pinned<Vec<u8>> = pinned(new Vec<u8>());
  for (let i = 0; i < to; i++) {
    const item = load16(rows, i * 2);
    if (item === 47) break;
    const at = item >>> 5;
    const item2 = at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (item & 31))) !== 0 ? item & 255 : 0;
    if (item2 === 0) break;
    all2.push(item2);
  }
  const all3 = all2;
  const all4: Lasting<u8[]> = all3.all();
  const count2 = Math.min(24, all4.length);
  for (let i = 0; i < count2; i++) {
    const unit = all4[i];
    all[i] = unit;
    new_.length = (new_.length + 1) & 255;
  }
  return new_.copy();
}

export function listPatternsSinkDefault(): ListPatternsSink {
  "use inline";
  return new ListPatternsSink(
    [pinned(new Vec<u16>()), pinned(new Vec<u16>()), pinned(new Vec<u16>()), pinned(new Vec<u16>())],
    arrayVecDefault_U824(),
  );
}

export function listPatternsSinkPut(listPatternsSink: Pinned<ListPatternsSink>, value: ResourceValue): void {
  listPatternsSink.aliasedStyle.become(arrayVecDefault_U824());
  const x = listPatternsSink.patterns;
  const two = x[0];
  const start = x[1];
  const middle = x[2];
  const end = x[3];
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
    let x2: Bytes;
    if (to <= key.length) {
      const value4: Bytes = cut(key, 0, to);
      x2 = value4;
    } else {
      x2 = NOTHING;
    }
    let pattern: Pinned<Vec<u16>>;
    if (x2.length === 1 && x2[0] === ch("2")) {
      pattern = two;
    } else if (isText(x2, "start")) {
      pattern = start;
    } else if (isText(x2, "middle")) {
      pattern = middle;
    } else if (isText(x2, "end")) {
      pattern = end;
    } else {
      continue;
    }
    let result: Bytes | ThrownUErrorCode;
    try {
      let x4: Bytes | null | undefined;
      if (value2.res >>> 28 === URES_ALIAS) {
        const x5: [Bytes, usize] | null = resourceDataSplitCount32(value2.entry.data, value2.res, 2);
        let x6: Bytes | null;
        if (x5 !== null) {
          const all = x5[0];
          const length2 = all.length;
          const count = Math.trunc(length2 / 2);
          x6 = newDataString(all.subarray(0, count * 2), x5[1]);
        } else {
          x6 = null;
        }
        x4 = x6;
      } else {
        x4 = undefined;
      }
      const x5: Bytes | null = x4 !== undefined ? x4 : null;
      let x6: Bytes | null;
      if (x5 !== null) {
        const to2 = Math.trunc(x5.length / 2);
        let x7: Bytes;
        if (to2 > 0) {
          const to3 = to2 - 1;
          const units: Bytes = x5.subarray(0, to3 * 2);
          x7 = units;
        } else {
          x7 = listed([]);
        }
        x6 = x7;
      } else {
        x6 = null;
      }
      if (x6 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
      result = x6;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    if (pattern.length === 0) {
      if (!(!(result instanceof ThrownUErrorCode) && listPatternsSink.aliasedStyle.length !== 0)) {
        if (!(result instanceof ThrownUErrorCode)) {
          const alias: Bytes = result as Bytes;
          listPatternsSink.aliasedStyle.become(aliasedStyle(alias));
        } else {
          pattern.become(resourceValueGetUnicodeString(value2));
        }
      }
    }
  }
}

export function listformatterLoadPatterns(locale: LocidStorage, style: Bytes): ListPatterns {
  const x2: Bytes = localeGetName(locale);
  const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
  const rb = pinned(openWithType(null, x2, UResOpenType.LocaleDefaultRoot, lent));
  const rb2 = pinned(uResourceBundleGetByKeyWithFallback(rb, BYTES_LISTPATTERN));
  const sink: Gc<Ref<Pinned<ListPatternsSink>>> = new Ref<Pinned<ListPatternsSink>>(pinned(listPatternsSinkDefault()));
  const new_ = pinned(new ArrayVecU824(new Uint8Array(24), 0));
  arrayVecExtend_U824(new_, style);
  let style2: Pinned<ArrayVecU824> = pinned(new_.copy());
  for (let i = 0; i < 64; i++) {
    let x: Bytes;
    if (style2.length <= 24) {
      const value: Bytes = cut(style2.units, 0, style2.length);
      x = value;
    } else {
      x = NOTHING;
    }
    uresGetAllItemsWithFallback(rb2, x, new ListPatternsSinkAsResourceSink(sink.value));
    let holds: boolean = sink.value.aliasedStyle.length === 0;
    if (!holds) {
      let x3: Bytes;
      if (sink.value.aliasedStyle.length <= 24) {
        const value: Bytes = cut(sink.value.aliasedStyle.units, 0, sink.value.aliasedStyle.length);
        x3 = value;
      } else {
        x3 = NOTHING;
      }
      let x4: Bytes;
      if (style2.length <= 24) {
        const value: Bytes = cut(style2.units, 0, style2.length);
        x4 = value;
      } else {
        x4 = NOTHING;
      }
      holds = isSame(x3, x4);
    }
    if (holds) break;
    style2 = pinned(sink.value.aliasedStyle.copy());
  }
  const all: Lasting<Pinned<Vec<u16>>[]> = [sink.value.patterns[0], sink.value.patterns[1], sink.value.patterns[2], sink.value.patterns[3]];
  if (all.some(x => x.length === 0)) throw new ThrownUErrorCode(U_MISSING_RESOURCE_ERROR);
  let x: Pinned<LocidFields>;
  if (locale.kind === LocidStorageKind.Constant) {
    const fields = locale.value;
    x = fields;
  } else {
    const fields = locale.value;
    x = fields;
  }
  let x3: Bytes;
  if (x.language.len <= 11) {
    const value: Bytes = cut(x.language.bytes, 0, x.language.len);
    x3 = value;
  } else {
    x3 = NOTHING;
  }
  return newListPatterns(x3, sink.value.patterns);
}

/** `style` is a key of the table `listPattern`. */
export function listFormatterCreateInstance(locale: LocidStorage, style: Bytes): ListFormatter {
  "use inline";
  const key = pinned(tryConcat_U8([localeGetName(locale), BYTES_3A, style]));
  let result: Pinned<ListPatterns> | ThrownUErrorCode;
  try {
    let state: u32 = 0;
    const all = key.length === 0 ? BYTES_0 : key.bytes();
    state = Math.imul((state ^ all.length) >>> 0, 0x1000193) >>> 0;
    const lent = new Ref<u32>(state);
    oneShotHasherWrite(lent, all);
    state = lent.value;
    const x: usize | null = placesFind_Fn(CREATE_INSTANCE_PATTERNS.value.places, u64(state), (i: usize): boolean =>
      isSame(key.length === 0 ? BYTES_0 : key.bytes(), CREATE_INSTANCE_PATTERNS.value.keys.room[i].bytes()),
    );
    let x2: Pinned<ListPatterns>;
    if (x !== null) {
      const result2 = CREATE_INSTANCE_PATTERNS.value.values.room[x];
      if (result2 instanceof ThrownUErrorCode) throw result2;
      x2 = result2;
    } else {
      let result2: Pinned<ListPatterns> | ThrownUErrorCode;
      try {
        result2 = pinned(listformatterLoadPatterns(locale, style));
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result2 = e;
      }
      let x3: Pinned<ListPatterns>;
      if (!(result2 instanceof ThrownUErrorCode)) {
        const value = result2 as Pinned<ListPatterns>;
        x3 = value;
      } else {
        const code = result2.error;
        throw new ThrownUErrorCode(code);
      }
      if (CREATE_INSTANCE_PATTERNS.value.keys.length >= 1000) {
        placesClear(CREATE_INSTANCE_PATTERNS.value.places);
        CREATE_INSTANCE_PATTERNS.value.keys.length = 0;
        CREATE_INSTANCE_PATTERNS.value.values.length = 0;
      }
      const key2 = pinned(Buf.of(key.length === 0 ? BYTES_0 : key.bytes()));
      let state2: u32 = 0;
      state2 = Math.imul((state2 ^ key2.length) >>> 0, 0x1000193) >>> 0;
      const lent2 = new Ref<u32>(state2);
      oneShotHasherWrite(lent2, key2.bytes());
      state2 = lent2.value;
      const hash: u64 = u64(state2);
      const at: usize | null = placesFind_Fn(CREATE_INSTANCE_PATTERNS.value.places, hash, (i: usize): boolean =>
        isSame(CREATE_INSTANCE_PATTERNS.value.keys.room[i].bytes(), key2.bytes()),
      );
      const x6: MapEntryVecU8ResultArcListPatternsUErrorCode =
        at !== null
          ? {
              kind: MapEntryVecU8ResultArcListPatternsUErrorCodeKind.Occupied,
              value: new MapOccupiedEntryVecU8ResultArcListPatternsUErrorCode(CREATE_INSTANCE_PATTERNS, at),
            }
          : {
              kind: MapEntryVecU8ResultArcListPatternsUErrorCodeKind.Vacant,
              value: new MapVacantEntryVecU8ResultArcListPatternsUErrorCode(CREATE_INSTANCE_PATTERNS, hash, key2),
            };
      let x5: Pinned<ListPatterns> | ThrownUErrorCode | null;
      if (x6.kind === MapEntryVecU8ResultArcListPatternsUErrorCodeKind.Occupied) {
        const it = x6.value;
        let result3: Pinned<ListPatterns> | ThrownUErrorCode;
        try {
          const to = it.map;
          const at6 = it.at;
          const old = to.value.values.room[at6];
          to.value.values.room[at6] = x3;
          result3 = old;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result3 = e;
        }
        x5 = result3;
      } else {
        const it = x6.value;
        const to = it.map;
        const hash2: u64 = it.hash;
        to.value.keys.push(it.key);
        to.value.values.push(x3);
        placesAdd(to.value.places, hash2);
        x5 = null;
      }
      if (x3 instanceof ThrownUErrorCode) throw x3;
      x2 = x3;
    }
    result = x2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (result instanceof ThrownUErrorCode) throw result;
  return new ListFormatter(result);
}

export function listFormatterFormat(listFormatter: Pinned<ListFormatter>, items: Lasting<Lasting<u16[]>[]>): FormattedList {
  const list = pinned(new FormattedList(newFormattedStringBuilder(), roomy<i32>(items.length * 2)));
  formattedListAddElement(list, items.length > 0 ? items[0] : []);
  if (listFormatter.patterns.onlyAppend) {
    listPatternsForEach_Fn(listFormatter.patterns, items, (pattern: PatternParts, item: Lasting<u16[]>): void => {
      formattedListAppend(list, pattern, item);
    });
  } else {
    formattedListAddOnBothSides(list, listFormatter.patterns, items);
  }
  formattedStringBuilderWriteTerminator(list.string_);
  const result = list.string_.outcome;
  if (result instanceof ThrownUErrorCode) throw result;
  return list.moved();
}

export function formattedListAddElement(formattedList: Pinned<FormattedList>, item: Lasting<u16[]>): void {
  if (item.length !== 0) {
    const start = formattedList.string_.length;
    formattedStringBuilderInsert(formattedList.string_, formattedList.string_.length, item, UNDEFINED_FIELD);
    formattedList.elements.add([Math.min(start, 0x7fffffff), Math.min(formattedList.string_.length, 0x7fffffff)]);
    return;
  }
}

/** Ignores the text before the first argument. */
export function formattedListAppend(formattedList: Pinned<FormattedList>, pattern: PatternParts, item: Lasting<u16[]>): void {
  const x: [Lasting<u16[]>, Lasting<u16[]>, Lasting<u16[]>] = patternPartsPieces(pattern);
  const infix: Lasting<u16[]> = x[1];
  const suffix: Lasting<u16[]> = x[2];
  formattedStringBuilderInsert(formattedList.string_, formattedList.string_.length, infix, UNDEFINED_FIELD);
  formattedListAddElement(formattedList, item);
  formattedStringBuilderInsert(formattedList.string_, formattedList.string_.length, suffix, UNDEFINED_FIELD);
}

/** Adds each item but the first. */
export function formattedListAddOnBothSides(
  formattedList: Pinned<FormattedList>,
  patterns: Pinned<ListPatterns>,
  items: Lasting<Lasting<u16[]>[]>,
): void {
  "use cold";
  const prepended = pinned(new Vec<i32>());
  let origin: i32 = 0 as i32;
  listPatternsForEach_Fn(patterns, items, (pattern: PatternParts, item: Lasting<u16[]>): void => {
    const x: [Lasting<u16[]>, Lasting<u16[]>, Lasting<u16[]>] = patternPartsPieces(pattern);
    const prefix: Lasting<u16[]> = x[0];
    const infix: Lasting<u16[]> = x[1];
    const suffix: Lasting<u16[]> = x[2];
    if (pattern.order > 0) {
      const more = Math.min(formattedStringBuilderInsert(formattedList.string_, 0, infix, UNDEFINED_FIELD), 0x7fffffff);
      origin = (origin + more) | 0;
      const limit = 0 - origin;
      const more2 = Math.min(formattedStringBuilderInsert(formattedList.string_, 0, item, UNDEFINED_FIELD), 0x7fffffff);
      origin = (origin + more2) | 0;
      if (item.length !== 0) prepended.add([0 - origin, limit]);
      formattedStringBuilderInsert(formattedList.string_, formattedList.string_.length, suffix, UNDEFINED_FIELD);
    } else {
      const count = Math.trunc(formattedList.elements.length / 2);
      formattedListAppend(formattedList, pattern, item);
      const to = Math.trunc(formattedList.elements.length / 2);
      if (count < to) {
        const all: [i32, i32] = [formattedList.elements.room[count * 2], formattedList.elements.room[count * 2 + 1]];
        const group: [i32, i32] = [(all[0] - origin) | 0, (all[1] - origin) | 0];
        formattedList.elements.room[count * 2] = group[0];
        formattedList.elements.room[count * 2 + 1] = group[1];
      }
    }
    const more = Math.min(formattedStringBuilderInsert(formattedList.string_, 0, prefix, UNDEFINED_FIELD), 0x7fffffff);
    origin = (origin + more) | 0;
  });
  const to = Math.trunc(prepended.length / 2);
  const to2 = Math.trunc(formattedList.elements.length / 2);
  const all = pinned(new Vec<i32>());
  {
    for (let i = to - 1; i >= 0; i--) {
      const range: [i32, i32] = [prepended.room[i * 2], prepended.room[i * 2 + 1]];
      all.add([(range[0] + origin) | 0, (range[1] + origin) | 0]);
    }
    for (let i = 0; i < to2; i++) {
      const range: [i32, i32] = [formattedList.elements.room[i * 2], formattedList.elements.room[i * 2 + 1]];
      all.add([(range[0] + origin) | 0, (range[1] + origin) | 0]);
    }
  }
  formattedList.elements.become(all);
}
