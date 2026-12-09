// Made by tools/from-rust/bun.sh.
import { load16, load32 } from "dough";
import { Ref } from "../rust/core.ts";
import { NOTHING, cut, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, encodeUtf16, indexOfChar } from "../rust/buf.ts";
import { Vec, pinned, vecOf } from "../rust/vec.ts";
import { defined } from "../rust/pointers.ts";
import { FOR_STANDALONE } from "./constants.ts";
import { STRING_LIMIT } from "./constants-2.ts";
import { URES_INT_VECTOR, U_ILLEGAL_ARGUMENT_ERROR, U_LOWERCASE_LETTER } from "./constants-3.ts";
import { DynTextSink } from "./abstract.ts";
import { BreakIterator } from "./records.ts";
import { CapContextUsage } from "./records-2.ts";
import { LocaleDisplayNames, LocidStorageKind } from "./records-5.ts";
import type { LocidStorage } from "./records-5.ts";
import { Opened } from "./records-7.ts";
import { ResourceValue } from "./records-8.ts";
import { SimpleFormatter, SmallChars } from "./records-9.ts";
import { UResOpenType } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_CONTEXTTRANSFORMS, BYTES_KEYTYPEPATTERN } from "./literals.ts";
import { BYTES_PATTERN, BYTES_SENTENCE, BYTES_SEPARATOR, BYTES_SS } from "./literals-2.ts";
import { U_ICUDATA_LANG } from "./tables-3.ts";
import { BOGUS, LOAD_PATTERNS_PATTERNS, PROPS_TRIE } from "./tables-6.ts";
import { FnAsResourceSink, SmallCharsAsTextSink } from "./behind.ts";
import { utf16Get } from "./icu-common-utf16.ts";
import { ulocGetTableStringWithFallback } from "./icu-common-locresdata.ts";
import { toTitle } from "./icu-common-ustrcase.ts";
import { cstringSplitOnce } from "./icu-common-cstring.ts";
import { undefined_VecU8UErrorCodeFn } from "./model-bun-icu-common.ts";
import { breakIteratorBoundaries, breakIteratorBuildInstance } from "./icu-common-brkiter.ts";
import { ulocimpGetKeywordValueTo } from "./icu-common-uloc-2.ts";
import { loadAbbreviations, newExceptions } from "./icu-common-filteredbrk.ts";
import { localeGetBaseName, localeGetName, localeInit } from "./icu-common-locid.ts";
import { simpleFormatterApplyPatternMinMaxArguments, simpleFormatterFormatUnlessTooLong } from "./icu-common-simpleformatter.ts";
import { openWithType } from "./icu-common-uresbund-2.ts";
import { uresGetAllItemsWithFallback } from "./icu-common-uresbund-4.ts";
import { resourceDataItemAt, resourceDataKeyAt } from "./icu-common-uresdata.ts";
import { resourceValueGetTable, resourceValuePayload } from "./icu-common-uresdata-2.ts";
import { ucharGet16 } from "./icu-common-uchar.ts";
import { caseLocaleOf } from "./icu-common-ucase.ts";
import { deferOom_VecU16 } from "./icu-common-memory.ts";

export function locdspnmFind(locale: LocidStorage, tree: Bytes, table: [Bytes, Bytes | null], item: Bytes): Bytes | null {
  "use inline";
  let result: Bytes | null;
  try {
    result = ulocGetTableStringWithFallback(tree, localeGetName(locale), table[0], table[1], item);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  return result;
}

/** Returns `item` itself for a missing or empty name. */
export function nameOrCode(locale: LocidStorage, tree: Bytes, table: Bytes, item: Bytes): Vec<u16> {
  const x: Bytes | null = locdspnmFind(locale, tree, [table, null], item);
  let x2: Pinned<Vec<u16>>;
  if (x !== null && Math.trunc(x.length / 2) !== 0) {
    const to = Math.trunc(x.length / 2);
    let result: Pinned<Vec<u16>> | ThrownUErrorCode;
    try {
      const all = pinned(new Vec<u16>());
      all.reserve(0 + to);
      for (let i = 0; i < to; i++) {
        all.push(load16(x, i * 2));
      }
      result = all;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    x2 = deferOom_VecU16(result) ?? pinned(new Vec<u16>());
  } else {
    let result: Pinned<Vec<u16>> | ThrownUErrorCode;
    try {
      const all = pinned(new Vec<u16>());
      all.reserve(0 + item.length);
      for (const item2 of item) {
        all.push(item2);
      }
      result = all;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    x2 = deferOom_VecU16(result) ?? pinned(new Vec<u16>());
  }
  return x2.moved();
}

export function loadCapitalization(locale: LocidStorage): [boolean, boolean, boolean, boolean, boolean] {
  const capitalization: Lasting<boolean[]> = [false, false, false, false, false];
  const sink = (value: ResourceValue): void => {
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
      let x: Bytes;
      if (to <= key.length) {
        const value4: Bytes = cut(key, 0, to);
        x = value4;
      } else {
        x = NOTHING;
      }
      const x2: Bytes = x;
      let usage: CapContextUsage;
      if (isText(x2, "keyValue")) {
        usage = CapContextUsage.KeyValue;
      } else if (isText(x2, "languages")) {
        usage = CapContextUsage.Language;
      } else if (isText(x2, "script")) {
        usage = CapContextUsage.Script;
      } else if (isText(x2, "territory")) {
        usage = CapContextUsage.Territory;
      } else if (isText(x2, "key") || isText(x2, "variant")) {
        usage = CapContextUsage.KeyOrVariant;
      } else {
        continue;
      }
      const usage2: CapContextUsage = usage;
      const x3: Bytes = resourceValuePayload(value2, URES_INT_VECTOR, 4);
      const length2 = x3.length;
      const count = Math.trunc(length2 / 4);
      if (FOR_STANDALONE < count && (load32(x3, FOR_STANDALONE * 4) | 0) !== 0) {
        if (usage2 < 5) capitalization[usage2] = true as boolean;
      }
    }
  };
  const x2: Bytes = localeGetName(locale);
  const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
  const bundle = pinned(openWithType(null, x2, UResOpenType.LocaleDefaultRoot, lent));
  uresGetAllItemsWithFallback(bundle, BYTES_CONTEXTTRANSFORMS, new FnAsResourceSink(sink));
  return [capitalization[0], capitalization[1], capitalization[2], capitalization[3], capitalization[4]];
}

/** Returns the patterns for two parts, for a name and its parts and, unless the data are linked, for a key and a type. */
export function locdspnmLoadPatterns(
  locale: LocidStorage,
  searchesFiles2: boolean,
): [Pinned<Vec<u16>>, Pinned<Vec<u16>>, Pinned<Vec<u16>>] {
  "use inline";
  const pattern = (key: Bytes, default_: string): Pinned<Vec<u16>> => {
    const x: Bytes | null = locdspnmFind(locale, U_ICUDATA_LANG, [LOAD_PATTERNS_PATTERNS, null], key);
    let x2: Pinned<Vec<u16>>;
    if (x !== null) {
      const to = Math.trunc(x.length / 2);
      let result: Pinned<Vec<u16>> | ThrownUErrorCode;
      try {
        const all = pinned(new Vec<u16>());
        all.reserve(0 + to);
        for (let i = 0; i < to; i++) {
          all.push(load16(x, i * 2));
        }
        result = all;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      const result2: Pinned<Vec<u16>> | ThrownUErrorCode = result;
      x2 = deferOom_VecU16(result2) ?? pinned(new Vec<u16>());
    } else {
      const all: Lasting<u16[]> = encodeUtf16(default_);
      let result: Pinned<Vec<u16>> | ThrownUErrorCode;
      try {
        result = pinned(vecOf<u16>(all));
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      const result2: Pinned<Vec<u16>> | ThrownUErrorCode = result;
      x2 = deferOom_VecU16(result2) ?? pinned(new Vec<u16>());
    }
    const x22: Pinned<Vec<u16>> = x2;
    return x22;
  };
  return [
    pattern(BYTES_SEPARATOR, "{0}, {1}"),
    pattern(BYTES_PATTERN, "{0} ({1})"),
    searchesFiles2 ? pinned(nameOrCode(locale, U_ICUDATA_LANG, LOAD_PATTERNS_PATTERNS, BYTES_KEYTYPEPATTERN)) : pinned(new Vec<u16>()),
  ];
}

export function newLocaleDisplayNames(localeId2: Bytes, usesDialectNames: boolean, isShort: boolean): LocaleDisplayNames {
  let x: LocidStorage;
  if (localeId2.length > STRING_LIMIT) {
    x = { kind: LocidStorageKind.Constant, value: BOGUS };
  } else {
    const x2: LocidStorage | null = localeInit(cstringSplitOnce(localeId2, 0)[0]);
    x = x2 !== null ? x2 : { kind: LocidStorageKind.Constant, value: BOGUS };
  }
  const x2: LocidStorage = x;
  const x3: [Pinned<Vec<u16>>, Pinned<Vec<u16>>, Pinned<Vec<u16>>] = locdspnmLoadPatterns(x2, true);
  const separator = x3[0];
  const pattern = x3[1];
  const keyType = x3[2];
  const separatorFormat = pinned(new SimpleFormatter(new Vec<u16>()));
  const format = pinned(new SimpleFormatter(new Vec<u16>()));
  const keyTypeFormat = pinned(new SimpleFormatter(new Vec<u16>()));
  let result: true | ThrownUErrorCode;
  try {
    const x4 = simpleFormatterApplyPatternMinMaxArguments(separatorFormat, separator.all(), 2, 2);
    simpleFormatterApplyPatternMinMaxArguments(format, pattern.all(), 2, 2);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  let result2: true | ThrownUErrorCode = result;
  if (!(result2 instanceof ThrownUErrorCode)) {
    let result3: true | ThrownUErrorCode;
    try {
      simpleFormatterApplyPatternMinMaxArguments(keyTypeFormat, keyType.all(), 2, 2);
      result3 = true;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result3 = e;
    }
    result2 = result3;
  }
  let result3: [boolean, boolean, boolean, boolean, boolean] | ThrownUErrorCode;
  try {
    const result4 = result2 as true | ThrownUErrorCode;
    if (result4 instanceof ThrownUErrorCode) throw result4;
    result3 = loadCapitalization(x2);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result3 = e;
  }
  let result4: [boolean, boolean, boolean, boolean, boolean];
  try {
    if (result3 instanceof ThrownUErrorCode) throw result3;
    result4 = result3;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result4 = [false, false, false, false, false];
  }
  let x4: Pinned<BreakIterator> | null | undefined;
  if (true === result4[0] || true === result4[1] || true === result4[2] || true === result4[3] || true === result4[4]) {
    let result5: Pinned<BreakIterator> | null;
    try {
      let result6: Pinned<BreakIterator> | ThrownUErrorCode;
      try {
        const result7 = pinned(breakIteratorBuildInstance(x2, BYTES_SENTENCE));
        let result8: Pinned<Buf> | ThrownUErrorCode;
        try {
          result8 = pinned(
            undefined_VecU8UErrorCodeFn((): Pinned<Buf> => {
              const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
              const sink: DynTextSink = new SmallCharsAsTextSink(chars2);
              ulocimpGetKeywordValueTo(localeGetName(x2), BYTES_SS, sink);
              let x6: Pinned<Buf>;
              if (chars2.len <= 64) {
                x6 = pinned(Buf.of(cut(chars2.inline, 0, chars2.len)));
              } else {
                const result9 = chars2.heap;
                if (result9 instanceof ThrownUErrorCode) throw result9;
                x6 = result9;
              }
              const x62: Pinned<Buf> = x6;
              return x62;
            }),
          );
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result8 = e;
        }
        if (!(result8 instanceof ThrownUErrorCode) && isText(result8.bytes(), "standard")) {
          let result9: Pinned<Vec<Pinned<Vec<u16>>>> | ThrownUErrorCode;
          try {
            result9 = pinned(loadAbbreviations(x2));
          } catch (e) {
            if (!(e instanceof ThrownUErrorCode)) throw e;
            result9 = e;
          }
          if (!(result9 instanceof ThrownUErrorCode)) {
            const abbreviations = result9 as Pinned<Vec<Pinned<Vec<u16>>>>;
            result7.exceptions = pinned(newExceptions(abbreviations));
          }
        }
        result6 = result7;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result6 = e;
      }
      let x5: Pinned<BreakIterator>;
      if (!(result6 instanceof ThrownUErrorCode)) {
        const value = result6 as Pinned<BreakIterator>;
        x5 = value;
      } else {
        const code = result6.error;
        throw new ThrownUErrorCode(code);
      }
      const x52: Pinned<BreakIterator> = x5;
      result5 = x52;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result5 = null;
    }
    x4 = result5;
  } else {
    x4 = undefined;
  }
  const x42: Pinned<BreakIterator> | null | undefined = x4;
  const x6: [[u16, u16], [u16, u16]] = pattern.all().includes(65288)
    ? [
        [65288, 65339],
        [65289, 65341],
      ]
    : [
        [40, 91],
        [41, 93],
      ];
  const x5: Pinned<BreakIterator> | null = x42 !== undefined ? x42 : null;
  return new LocaleDisplayNames(
    x2,
    usesDialectNames,
    isShort,
    separatorFormat.moved(),
    format.moved(),
    keyTypeFormat.moved(),
    true,
    x6,
    result4,
    x5 !== null ? x5 : undefined,
  );
}

/** Fails with `U_ILLEGAL_ARGUMENT_ERROR` if the data have no name. */
export function localeDisplayNamesName(
  localeDisplayNames: Pinned<LocaleDisplayNames>,
  tree: Bytes,
  shortTable: [Bytes, Bytes | null],
  table: [Bytes, Bytes | null],
  item: Bytes,
): Vec<u16> {
  const short: Bytes | null | undefined = localeDisplayNames.isShort
    ? locdspnmFind(localeDisplayNames.locale, tree, shortTable, item)
    : undefined;
  const short2: Bytes | null = short !== undefined ? short : null;
  if (short2 !== null) {
    const to = Math.trunc(short2.length / 2);
    const all = pinned(new Vec<u16>());
    all.reserve(0 + to);
    for (let i = 0; i < to; i++) {
      all.push(load16(short2, i * 2));
    }
    return all.moved();
  }
  return localeDisplayNamesFullName(localeDisplayNames, tree, table, item);
}

export function localeDisplayNamesFullName(
  localeDisplayNames: Pinned<LocaleDisplayNames>,
  tree: Bytes,
  table: [Bytes, Bytes | null],
  item: Bytes,
): Vec<u16> {
  "use inline";
  const name: Bytes | null = locdspnmFind(localeDisplayNames.locale, tree, table, item);
  if (name === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const to = Math.trunc(name.length / 2);
  const all = pinned(new Vec<u16>());
  all.reserve(0 + to);
  for (let i = 0; i < to; i++) {
    all.push(load16(name, i * 2));
  }
  return all.moved();
}

export function localeDisplayNamesCapitalized(
  localeDisplayNames: Pinned<LocaleDisplayNames>,
  usage: CapContextUsage,
  name: Pinned<Vec<u16>>,
): Vec<u16> {
  const slot = localeDisplayNames.capitalizationBrkIter;
  if (slot !== undefined) {
    const all: Lasting<boolean[]> = [
      localeDisplayNames.capitalization[0],
      localeDisplayNames.capitalization[1],
      localeDisplayNames.capitalization[2],
      localeDisplayNames.capitalization[3],
      localeDisplayNames.capitalization[4],
    ];
    let x: boolean;
    if (usage < 5) {
      const value = all[usage];
      x = value;
    } else {
      x = false;
    }
    if (x && (ucharGet16(PROPS_TRIE, 0 < name.length ? utf16Get(name.all(), 0) : 0xffff) & 31) === U_LOWERCASE_LETTER) {
      const old = defined(localeDisplayNames.capitalizationBrkIter);
      localeDisplayNames.capitalizationBrkIter = null as Pinned<BreakIterator> | null | undefined;
      let x2: Pinned<BreakIterator>;
      if (old !== null) {
        x2 = old;
      } else {
        let result: Pinned<BreakIterator> | ThrownUErrorCode;
        try {
          const result2 = pinned(breakIteratorBuildInstance(localeDisplayNames.locale, BYTES_SENTENCE));
          let result3: Pinned<Buf> | ThrownUErrorCode;
          try {
            result3 = pinned(
              undefined_VecU8UErrorCodeFn((): Pinned<Buf> => {
                const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
                const sink: DynTextSink = new SmallCharsAsTextSink(chars2);
                ulocimpGetKeywordValueTo(localeGetName(localeDisplayNames.locale), BYTES_SS, sink);
                let x4: Pinned<Buf>;
                if (chars2.len <= 64) {
                  x4 = pinned(Buf.of(cut(chars2.inline, 0, chars2.len)));
                } else {
                  const result4 = chars2.heap;
                  if (result4 instanceof ThrownUErrorCode) throw result4;
                  x4 = result4;
                }
                const x42: Pinned<Buf> = x4;
                return x42;
              }),
            );
          } catch (e) {
            if (!(e instanceof ThrownUErrorCode)) throw e;
            result3 = e;
          }
          if (!(result3 instanceof ThrownUErrorCode) && isText(result3.bytes(), "standard")) {
            let result4: Pinned<Vec<Pinned<Vec<u16>>>> | ThrownUErrorCode;
            try {
              result4 = pinned(loadAbbreviations(localeDisplayNames.locale));
            } catch (e) {
              if (!(e instanceof ThrownUErrorCode)) throw e;
              result4 = e;
            }
            if (!(result4 instanceof ThrownUErrorCode)) {
              const abbreviations = result4 as Pinned<Vec<Pinned<Vec<u16>>>>;
              result2.exceptions = pinned(newExceptions(abbreviations));
            }
          }
          result = result2;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result = e;
        }
        let x3: Pinned<BreakIterator>;
        if (!(result instanceof ThrownUErrorCode)) {
          const value = result as Pinned<BreakIterator>;
          x3 = value;
        } else {
          const code = result.error;
          throw new ThrownUErrorCode(code);
        }
        x2 = x3;
      }
      const locale = caseLocaleOf(localeGetBaseName(localeDisplayNames.locale));
      let result: Pinned<Vec<u16>> | ThrownUErrorCode;
      try {
        const x3 = pinned(breakIteratorBoundaries(x2, name.all()));
        result = pinned(toTitle(locale, x3, name.all()));
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      localeDisplayNames.capitalizationBrkIter = x2;
      const result2 = result as Pinned<Vec<u16>> | ThrownUErrorCode;
      if (result2 instanceof ThrownUErrorCode) throw result2;
      name = result2;
    }
  }
  return name.moved();
}

export function localeDisplayNamesAppendWithSep(
  localeDisplayNames: Pinned<LocaleDisplayNames>,
  buffer: Pinned<Vec<u16>>,
  part: Pinned<Vec<u16>>,
): void {
  let x: Pinned<Vec<u16>>;
  if (buffer.length === 0) {
    x = part;
  } else {
    const all: Lasting<u16[]> =
      localeDisplayNames.separatorFormat.compiledPattern.length === 0 ? [0] : localeDisplayNames.separatorFormat.compiledPattern.all();
    let x2: u16;
    if (0 < all.length) {
      const value = all[0];
      x2 = value;
    } else {
      x2 = 0;
    }
    if (x2 === 0) {
      x = simpleFormatterFormatUnlessTooLong(localeDisplayNames.separatorFormat, [[], part.all()]) ?? pinned(new Vec<u16>());
    } else {
      x = simpleFormatterFormatUnlessTooLong(localeDisplayNames.separatorFormat, [buffer.all(), part.all()]) ?? pinned(new Vec<u16>());
    }
  }
  buffer.become(x);
}

export function localeDisplayNamesReplaceParentheses(localeDisplayNames: Pinned<LocaleDisplayNames>, name: Lasting<u16[]>): void {
  for (let i = 0; i < name.length; i++) {
    const all: Lasting<[u16, u16][]> = [localeDisplayNames.parenReplacements[0], localeDisplayNames.parenReplacements[1]];
    let found: [u16, u16] | null = null;
    for (const item of all) {
      if (item[0] === name[i]) {
        found = item;
        break;
      }
    }
    const result: [u16, u16] | null = found;
    name[i] = result !== null ? result[1] : name[i];
  }
}
