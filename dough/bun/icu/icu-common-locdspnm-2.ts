// Made by tools/from-rust/bun.sh.
import { ch, load16, subarray } from "dough";
import { ThrownUsize, allFrom } from "../rust/lists.ts";
import { NOTHING, cut, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, indexOfChar, listed, orderOfBytes } from "../rust/buf.ts";
import { Vec, pinned, searchBy, vecCopied } from "../rust/vec.ts";
import { STRING_LIMIT } from "./constants-2.ts";
import { UCURR_LONG_NAME, U_ILLEGAL_ARGUMENT_ERROR } from "./constants-3.ts";
import { DynTextSink } from "./abstract.ts";
import { CapContextUsage, CurrencyNameKind } from "./records-2.ts";
import type { CurrencyName } from "./records-2.ts";
import { LocaleDisplayNames, LocidFields, LocidStorageKind } from "./records-5.ts";
import type { LocidStorage } from "./records-5.ts";
import { SmallChars, SplitIterator } from "./records-9.ts";
import { UKeywordsContext } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_0, BYTES_CALENDAR, BYTES_COUNTRIES, BYTES_COUNTRIES_25_SHORT, BYTES_KEYS, BYTES_LANGUAGE } from "./literals.ts";
import {
  BYTES_LANGUAGES,
  BYTES_LANGUAGES_25_SHORT,
  BYTES_SCRIPTS,
  BYTES_SCRIPTS_25_SHORT,
  BYTES_TYPES,
  BYTES_TYPES_25_SHORT,
  BYTES_TYPES_25_SHORT_2F_CALENDAR,
  BYTES_TYPES_2F_CALENDAR,
  BYTES_VARIANTS,
} from "./literals-2.ts";
import { ALL_LOCALES_TABLE } from "./tables.ts";
import { U_ICUDATA_LANG, U_ICUDATA_REGION } from "./tables-3.ts";
import { ROOT_LOCALE_NAME } from "./tables-5.ts";
import { BOGUS, KNOWN_LANGUAGES } from "./tables-6.ts";
import { SmallCharsAsTextSink } from "./behind.ts";
import { findReplacement } from "./icu-common-locresdata.ts";
import { smallCharsAdd, smallCharsAddAll, smallCharsDeref } from "./icu-common-charstr.ts";
import { cstringSplitOnce } from "./icu-common-cstring.ts";
import {
  localeDisplayNamesAppendWithSep,
  localeDisplayNamesCapitalized,
  localeDisplayNamesFullName,
  localeDisplayNamesName,
  localeDisplayNamesReplaceParentheses,
} from "./icu-common-locdspnm.ts";
import { icuCommonUlocUlocUlocOpenKeywords, ulocimpGetKeywordValueTo } from "./icu-common-uloc-2.ts";
import { icuCommonUcurrUcurrUcurrGetName } from "./icu-common-ucurr.ts";
import { localeCreateCanonical, localeGetBaseName, localeGetName, localeInit } from "./icu-common-locid.ts";
import { simpleFormatterFormatUnlessTooLong } from "./icu-common-simpleformatter.ts";
import { deferOom_VecU16 } from "./icu-common-memory.ts";
import { splitIteratorNext } from "./core-string-immutable.ts";

export function localeDisplayNamesLocaleDisplayName(localeDisplayNames: Pinned<LocaleDisplayNames>, localeId2: Bytes): Vec<u16> {
  let x: LocidStorage;
  if (localeId2.length > STRING_LIMIT) {
    x = { kind: LocidStorageKind.Constant, value: BOGUS };
  } else {
    const x2: LocidStorage | null = localeInit(cstringSplitOnce(localeId2, 0)[0]);
    x = x2 !== null ? x2 : { kind: LocidStorageKind.Constant, value: BOGUS };
  }
  const x3 = x as LocidStorage;
  let x2: Pinned<LocidFields>;
  if (x3.kind === LocidStorageKind.Constant) {
    const fields = x3.value;
    x2 = fields;
  } else {
    const fields = x3.value;
    x2 = fields;
  }
  if (x2.isBogus) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const x5 = x as LocidStorage;
  let x4: Pinned<LocidFields>;
  if (x5.kind === LocidStorageKind.Constant) {
    const fields = x5.value;
    x4 = fields;
  } else {
    const fields = x5.value;
    x4 = fields;
  }
  let x6: Bytes;
  if (x4.language.len <= 11) {
    const value: Bytes = cut(x4.language.bytes, 0, x4.language.len);
    x6 = value;
  } else {
    x6 = NOTHING;
  }
  const language: Bytes = x6.length === 0 ? ROOT_LOCALE_NAME : x6;
  const x8 = x as LocidStorage;
  let x7: Pinned<LocidFields>;
  if (x8.kind === LocidStorageKind.Constant) {
    const fields = x8.value;
    x7 = fields;
  } else {
    const fields = x8.value;
    x7 = fields;
  }
  let x9: Bytes;
  if (x7.script.len <= 4) {
    const value: Bytes = cut(x7.script.bytes, 0, x7.script.len);
    x9 = value;
  } else {
    x9 = NOTHING;
  }
  const x11 = x as LocidStorage;
  let x10: Pinned<LocidFields>;
  if (x11.kind === LocidStorageKind.Constant) {
    const fields = x11.value;
    x10 = fields;
  } else {
    const fields = x11.value;
    x10 = fields;
  }
  let x12: Bytes;
  if (x10.region.len <= 3) {
    const value: Bytes = cut(x10.region.bytes, 0, x10.region.len);
    x12 = value;
  } else {
    x12 = NOTHING;
  }
  let script: Bytes = x9;
  let country: Bytes = x12;
  let name: Pinned<Vec<u16>> | null = null as Pinned<Vec<u16>> | null;
  if (localeDisplayNames.usesDialectNames) {
    const key = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
    const all: Lasting<[boolean, boolean][]> = [
      [true, true],
      [true, false],
      [false, true],
    ];
    for (const item of all) {
      const withScript = item[0];
      const withCountry = item[1];
      if ((withScript && script.length === 0) || (withCountry && country.length === 0)) continue;
      if (!(smallCharsDeref(key).length === 0) && !localeDisplayNames.searchesFiles) break;
      smallCharsAddAll(key, language);
      const all2: Lasting<[Bytes, boolean][]> = [
        [script, withScript],
        [country, withCountry],
      ];
      for (const item2 of all2) {
        const part = item2[0];
        const isUsed = item2[1];
        if (isUsed) {
          smallCharsAdd(key, ch("_"));
          smallCharsAddAll(key, part);
        }
      }
      let result: Pinned<Vec<u16>> | null;
      try {
        result = pinned(localeDisplayNamesLocaleIdName(localeDisplayNames, smallCharsDeref(key)));
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = null;
      }
      name = result;
      if (name !== null) {
        script = withScript ? ALL_LOCALES_TABLE : script;
        country = withCountry ? ALL_LOCALES_TABLE : country;
        break;
      }
    }
  }
  const x13: Pinned<Vec<u16>> | null = name;
  const name2: Pinned<Vec<u16>> | null = x13 !== null && x13.length !== 0 ? x13 : null;
  let x14: Pinned<Vec<u16>>;
  if (name2 !== null) {
    x14 = name2;
  } else {
    let result: Pinned<Vec<u16>>;
    try {
      result = pinned(localeDisplayNamesLocaleIdName(localeDisplayNames, language));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      const missing = e.error;
      let x15: Pinned<Vec<u16>>;
      if (localeDisplayNames.searchesFiles) {
        x15 = pinned(localeDisplayNamesLocaleIdName(localeDisplayNames, localeGetName(localeCreateCanonical(language))));
      } else {
        if (!(searchBy(KNOWN_LANGUAGES, x16 => orderOfBytes(x16, language)) instanceof ThrownUsize)) throw new ThrownUErrorCode(missing);
        const x16: Pinned<SmallChars> | null = findReplacement(BYTES_LANGUAGE, language);
        if (x16 === null) throw new ThrownUErrorCode(missing);
        x15 = pinned(localeDisplayNamesLocaleIdName(localeDisplayNames, smallCharsDeref(x16)));
      }
      result = x15;
    }
    x14 = result;
  }
  let name3: Pinned<Vec<u16>> = x14;
  let rest: Pinned<Vec<u16>> = pinned(new Vec<u16>());
  if (script.length !== 0) rest = pinned(localeDisplayNamesScriptName(localeDisplayNames, script));
  if (country.length !== 0)
    localeDisplayNamesAppendWithSep(localeDisplayNames, rest, pinned(localeDisplayNamesRegionName(localeDisplayNames, country)));
  const x16 = x as LocidStorage;
  let x15: Pinned<LocidFields>;
  if (x16.kind === LocidStorageKind.Constant) {
    const fields = x16.value;
    x15 = fields;
  } else {
    const fields = x16.value;
    x15 = fields;
  }
  const x17: usize | null = x15.variantBegin;
  let x18: Bytes | null;
  if (x17 !== null) {
    const all = localeGetBaseName(x);
    x18 = x17 <= all.length ? cut(all, x17) : null;
  } else {
    x18 = null;
  }
  if (!((x18 ?? NOTHING).length === 0)) {
    const x20 = x as LocidStorage;
    let x19: Pinned<LocidFields>;
    if (x20.kind === LocidStorageKind.Constant) {
      const fields = x20.value;
      x19 = fields;
    } else {
      const fields = x20.value;
      x19 = fields;
    }
    const x21: usize | null = x19.variantBegin;
    let x22: Bytes | null;
    if (x21 !== null) {
      const all = localeGetBaseName(x);
      x22 = x21 <= all.length ? cut(all, x21) : null;
    } else {
      x22 = null;
    }
    const variant = x22 ?? NOTHING;
    const variant2 = pinned(localeDisplayNamesFullName(localeDisplayNames, U_ICUDATA_LANG, [BYTES_VARIANTS, null], variant));
    localeDisplayNamesAppendWithSep(localeDisplayNames, rest, variant2);
  }
  localeDisplayNamesReplaceParentheses(localeDisplayNames, rest.all());
  if (indexOfChar(localeGetName(x), ch("@")) !== null && !localeDisplayNamesAppendKeywords(localeDisplayNames, x, rest))
    return new Vec<u16>();
  if (rest.length !== 0)
    name3 = simpleFormatterFormatUnlessTooLong(localeDisplayNames.format, [name3.all(), rest.all()]) ?? pinned(new Vec<u16>());
  return localeDisplayNamesCapitalized(localeDisplayNames, CapContextUsage.Language, name3);
}

/** The key and type maps decide whether the variant "posix" becomes a keyword. Returns false if a value is ill-formed. */
export function localeDisplayNamesAppendKeywords(
  localeDisplayNames: Pinned<LocaleDisplayNames>,
  locale: LocidStorage,
  rest: Pinned<Vec<u16>>,
): boolean {
  "use cold";
  const keys: Pinned<UKeywordsContext> | null = icuCommonUlocUlocUlocOpenKeywords(localeGetName(locale));
  const all: Lasting<Pinned<UKeywordsContext>[]> = keys !== null ? [keys] : [];
  let found: boolean = true;
  outer: for (const part of all) {
    until: {
      let iterator: Pinned<SplitIterator> = pinned(new SplitIterator(part.keywords.bytes(), 0, BYTES_0));
      for (;;) {
        const next: Bytes | null = splitIteratorNext(iterator);
        if (next === null) break;
        if (next.length === 0) break until;
        let result: Pinned<Buf> | ThrownUErrorCode;
        try {
          const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
          const sink: DynTextSink = new SmallCharsAsTextSink(chars2);
          ulocimpGetKeywordValueTo(localeGetName(locale), next, sink);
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
        let result2: true | ThrownUErrorCode;
        try {
          if (result instanceof ThrownUErrorCode) throw result;
          const value = result as Pinned<Buf>;
          localeDisplayNamesAppendKeyword(localeDisplayNames, rest, next, value.bytes());
          result2 = true;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result2 = e;
        }
        if (!!(result2 instanceof ThrownUErrorCode)) {
          found = false;
          break outer;
        }
      }
    }
  }
  return found;
}

export function localeDisplayNamesAppendKeyword(
  localeDisplayNames: Pinned<LocaleDisplayNames>,
  rest: Pinned<Vec<u16>>,
  key: Bytes,
  value: Bytes,
): void {
  let result: Pinned<Vec<u16>> | ThrownUErrorCode;
  try {
    result = pinned(localeDisplayNamesFullName(localeDisplayNames, U_ICUDATA_LANG, [BYTES_KEYS, null], key));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  let result2: Pinned<Vec<u16>> | ThrownUErrorCode;
  try {
    result2 = pinned(localeDisplayNamesKeyValueName(localeDisplayNames, key, value));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = e;
  }
  const names: Lasting<(Pinned<Vec<u16>> | ThrownUErrorCode)[]> = [result, result2];
  for (let i = 0; i < 2; i++) {
    const result3: Pinned<Vec<u16>> | ThrownUErrorCode = names[i];
    const all: Lasting<Pinned<Vec<u16>>[]> = result3 instanceof ThrownUErrorCode ? [] : [result3];
    for (const item of all) {
      localeDisplayNamesReplaceParentheses(localeDisplayNames, item.all());
    }
  }
  const keyName = names[0];
  const valueName = names[1];
  let x: boolean;
  if (!(keyName instanceof ThrownUErrorCode)) {
    const all: Lasting<u16[]> = keyName.all();
    const count = all.length;
    x = count === key.length && allFrom(0, count, i => all[i] === key[i]);
  } else {
    x = false;
  }
  let x2: boolean;
  if (!(valueName instanceof ThrownUErrorCode)) {
    const all: Lasting<u16[]> = valueName.all();
    const count = all.length;
    x2 = count === value.length && allFrom(0, count, i => all[i] === value[i]);
  } else {
    x2 = false;
  }
  let result3: Pinned<Vec<u16>>;
  try {
    const result4 = keyName as Pinned<Vec<u16>> | ThrownUErrorCode;
    if (result4 instanceof ThrownUErrorCode) throw result4;
    result3 = result4;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result3 = pinned(new Vec<u16>());
  }
  let result4: Pinned<Vec<u16>>;
  try {
    const result5 = valueName as Pinned<Vec<u16>> | ThrownUErrorCode;
    if (result5 instanceof ThrownUErrorCode) throw result5;
    result4 = result5;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result4 = pinned(new Vec<u16>());
  }
  if (!x2) {
    localeDisplayNamesAppendWithSep(localeDisplayNames, rest, result4);
    return;
  }
  if (x) {
    localeDisplayNamesAppendWithSep(localeDisplayNames, rest, result3);
    rest.push(61);
    rest.add(result4.all());
    return;
  }
  const both2 =
    simpleFormatterFormatUnlessTooLong(localeDisplayNames.keyTypeFormat, [result3.all(), result4.all()]) ?? pinned(new Vec<u16>());
  localeDisplayNamesAppendWithSep(localeDisplayNames, rest, both2);
}

export function localeDisplayNamesKeyValueName(localeDisplayNames: Pinned<LocaleDisplayNames>, key: Bytes, value: Bytes): Vec<u16> {
  if (isText(key, "currency")) {
    let result: Pinned<Vec<u16>> | ThrownUErrorCode;
    try {
      const all = pinned(new Vec<u16>());
      all.reserve(0 + value.length);
      for (const item of value) {
        all.push(item);
      }
      result = all;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    const code = deferOom_VecU16(result) ?? pinned(new Vec<u16>());
    let result2: CurrencyName | ThrownUErrorCode;
    try {
      result2 = icuCommonUcurrUcurrUcurrGetName(code.all(), localeGetBaseName(localeDisplayNames.locale), UCURR_LONG_NAME);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = e;
    }
    let result3: Pinned<Vec<u16>>;
    try {
      const result4 = result2 as CurrencyName | ThrownUErrorCode;
      if (result4 instanceof ThrownUErrorCode) throw result4;
      let x: Pinned<Vec<u16>>;
      if (result4.kind === CurrencyNameKind.Name) {
        const name: Bytes = result4.value;
        const to = Math.trunc(name.length / 2);
        let x2: Bytes;
        if (to > 0) {
          const to2 = to - 1;
          const units: Bytes = name.subarray(0, to2 * 2);
          x2 = units;
        } else {
          x2 = listed([]);
        }
        const to2 = Math.trunc(x2.length / 2);
        const all = pinned(new Vec<u16>());
        all.reserve(0 + to2);
        for (let i = 0; i < to2; i++) {
          all.push(load16(x2, i * 2));
        }
        x = all;
      } else {
        const currency: Lasting<u16[]> = result4.value;
        let count = 0;
        for (const item of currency) {
          if (item === 0) break;
          count++;
        }
        let x2: Lasting<u16[]>;
        if (count <= currency.length) {
          const value2: Lasting<u16[]> = subarray(currency, 0, count);
          x2 = value2;
        } else {
          x2 = [];
        }
        x = pinned(vecCopied<u16>(x2));
      }
      result3 = x;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result3 = code;
    }
    return result3.moved();
  }
  return localeDisplayNamesName(localeDisplayNames, U_ICUDATA_LANG, [BYTES_TYPES_25_SHORT, key], [BYTES_TYPES, key], value);
}

export function localeDisplayNamesLocaleIdName(localeDisplayNames: Pinned<LocaleDisplayNames>, id: Bytes): Vec<u16> {
  "use inline";
  return localeDisplayNamesName(localeDisplayNames, U_ICUDATA_LANG, [BYTES_LANGUAGES_25_SHORT, null], [BYTES_LANGUAGES, null], id);
}

export function localeDisplayNamesScriptName(localeDisplayNames: Pinned<LocaleDisplayNames>, script: Bytes): Vec<u16> {
  "use inline";
  return localeDisplayNamesName(localeDisplayNames, U_ICUDATA_LANG, [BYTES_SCRIPTS_25_SHORT, null], [BYTES_SCRIPTS, null], script);
}

export function localeDisplayNamesRegionName(localeDisplayNames: Pinned<LocaleDisplayNames>, region: Bytes): Vec<u16> {
  "use inline";
  return localeDisplayNamesName(localeDisplayNames, U_ICUDATA_REGION, [BYTES_COUNTRIES_25_SHORT, null], [BYTES_COUNTRIES, null], region);
}

export function localeDisplayNamesScriptDisplayName(localeDisplayNames: Pinned<LocaleDisplayNames>, script: Bytes): Vec<u16> {
  "use inline";
  return localeDisplayNamesCapitalized(
    localeDisplayNames,
    CapContextUsage.Script,
    pinned(localeDisplayNamesScriptName(localeDisplayNames, script)),
  );
}

export function localeDisplayNamesRegionDisplayName(localeDisplayNames: Pinned<LocaleDisplayNames>, region: Bytes): Vec<u16> {
  "use inline";
  return localeDisplayNamesCapitalized(
    localeDisplayNames,
    CapContextUsage.Territory,
    pinned(localeDisplayNamesRegionName(localeDisplayNames, region)),
  );
}

export function localeDisplayNamesCalendarDisplayName(localeDisplayNames: Pinned<LocaleDisplayNames>, calendar: Bytes): Vec<u16> {
  let name: Pinned<Vec<u16>> | ThrownUErrorCode;
  if (localeDisplayNames.searchesFiles) {
    let result: Pinned<Vec<u16>> | ThrownUErrorCode;
    try {
      result = pinned(localeDisplayNamesKeyValueName(localeDisplayNames, BYTES_CALENDAR, calendar));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    name = result;
  } else {
    let result: Pinned<Vec<u16>> | ThrownUErrorCode;
    try {
      result = pinned(
        localeDisplayNamesName(
          localeDisplayNames,
          U_ICUDATA_LANG,
          [BYTES_TYPES_25_SHORT_2F_CALENDAR, null],
          [BYTES_TYPES_2F_CALENDAR, null],
          calendar,
        ),
      );
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    name = result;
  }
  if (name instanceof ThrownUErrorCode) throw name;
  return localeDisplayNamesCapitalized(localeDisplayNames, CapContextUsage.KeyValue, name);
}
