// Made by tools/from-rust/bun.sh.
import { ch, load16, subarray } from "dough";
import { Ref } from "../rust/core.ts";
import { positionFrom } from "../rust/lists.ts";
import { NOTHING, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, listed } from "../rust/buf.ts";
import { Vec, filled, pinned, vecOf } from "../rust/vec.ts";
import { boxed } from "../rust/pointers.ts";
import { bytesIn, ofBytes, ofData, ofUnits, unitsIn } from "../rust/icu.ts";
import { STRING_LIMIT } from "./constants-2.ts";
import { UNDEFINED_FIELD, U_ILLEGAL_ARGUMENT_ERROR } from "./constants-3.ts";
import { DynFormattedValue, DynStringEnumeration, DynTextSink } from "./abstract.ts";
import { ArrayVecFormattedvalImplSpan2, AvailableLocalesKind } from "./records.ts";
import type { AvailableLocales } from "./records.ts";
import { ConstrainedFieldPosition, CurrencyNameKind } from "./records-2.ts";
import type { CurrencyName } from "./records-2.ts";
import { Form, Formatted } from "./records-3.ts";
import { FormattedValueStringBuilderImpl, ItemKind } from "./records-4.ts";
import type { Item } from "./records-4.ts";
import {
  LanguageTag,
  LikelySubtags,
  LocaleDisplayNames,
  LocalizedNumberFormatter,
  LocidStorageKind,
  Lsr,
  MacroProps,
} from "./records-5.ts";
import type { LocidStorage } from "./records-5.ts";
import { NumberingSystem, Numbers, Opened } from "./records-7.ts";
import { ResourceTable } from "./records-8.ts";
import { SmallChars } from "./records-9.ts";
import { Subtag11, Subtag3, Subtag4, UFormattedNumberData, UResOpenType, UResourceBundle, UcaseKind, UcaseMapping } from "./records-10.ts";
import { ThrownFromBytesUntilNulError, ThrownUErrorCode } from "./records-11.ts";
import { BYTES_INSTALLEDLOCALES } from "./literals.ts";
import { BYTES_RES__INDEX } from "./literals-2.ts";
import { ALL_LOCALES_TABLE } from "./tables.ts";
import { CURRENCY_LIST, INSTALLED_LOCALES_INSTALLED, U_ICUDATA_COLL } from "./tables-3.ts";
import { BOGUS, LOAD_INSTALLED, SINGLETON } from "./tables-6.ts";
import { SmallCharsAsTextSink, UCurrencyContextAsStringEnumeration } from "./behind.ts";
import { locavailableLoad, locavailableUlocGetAvailable } from "./icu-common-locavailable.ts";
import { formattedvalImplSpanDefault } from "./icu-i18n-formattedval-impl.ts";
import { locresdataUlocGetCharacterOrientation } from "./icu-common-locresdata.ts";
import { replaceLsr } from "./icu-common-loclikely.ts";
import { ustrcaseMap } from "./icu-common-ustrcase.ts";
import { cstringSplitOnce } from "./icu-common-cstring.ts";
import { numberSkeletonsParse } from "./icu-i18n-number-skeletons.ts";
import { availableLocalesGet, availableLocalesNamed } from "./icu-i18n-coll.ts";
import { newFormattedStringBuilder } from "./icu-i18n-formatted-string-builder.ts";
import { likelySubtagsLoad, likelySubtagsMakeMaximizedLsrFrom } from "./icu-common-loclikelysubtags-2.ts";
import { likelySubtagsMinimizeSubtags } from "./icu-common-loclikelysubtags-3.ts";
import { newLocaleDisplayNames } from "./icu-common-locdspnm.ts";
import {
  localeDisplayNamesCalendarDisplayName,
  localeDisplayNamesLocaleDisplayName,
  localeDisplayNamesRegionDisplayName,
  localeDisplayNamesScriptDisplayName,
} from "./icu-common-locdspnm-2.ts";
import { onceBoxGetOrInitCachingErr_AvailableLocalesFn, onceBoxGetOrInitCachingErr_LikelySubtagsFn } from "./icu-common-umutex.ts";
import { onceBoxGetOrInitCachingErr_ResourceTableFn } from "./icu-common-umutex-2.ts";
import {
  numberingSystemCreateInstanceByName,
  numberingSystemCreateInstanceForLocale,
  numberingSystemGetAvailableNames,
} from "./icu-i18n-numsys.ts";
import { icuCommonUlocUlocUlocGetCountry, icuCommonUlocUlocUlocGetLanguage, icuCommonUlocUlocUlocGetScript } from "./icu-common-uloc.ts";
import { icuCommonUlocUlocCanonicalize, ulocimpGetKeywordValueTo, ulocimpSetKeywordValue } from "./icu-common-uloc-2.ts";
import { decimalQuantityDefault } from "./icu-i18n-number-decimalquantity.ts";
import { icuCommonUcurrUcurrUcurrGetName } from "./icu-common-ucurr.ts";
import { ulocimpToBcpType, ulocimpToLegacyType } from "./icu-common-uloc-keytype.ts";
import { localeInit } from "./icu-common-locid.ts";
import { ulocimpToLanguageTagTo } from "./icu-common-uloc-tag.ts";
import { languageTagToLocaleId, newLanguageTag } from "./icu-common-uloc-tag-2.ts";
import { entryOpenDirect, openWithType } from "./icu-common-uresbund-2.ts";
import { uResourceBundleGetByKey, uResourceBundleGetDataStringByKey, uResourceBundleRoot } from "./icu-common-uresbund-3.ts";
import { fromBytesUntilNul } from "./model-core-ffi.ts";
import { caseLocaleOf } from "./icu-common-ucase.ts";

export function icuFormatted(value: DynFormattedValue, at: Pinned<ConstrainedFieldPosition>, hasSpans: boolean): Formatted {
  const spans = pinned(new Vec<i32>());
  while (hasSpans && value.nextPosition(at)) {
    spans.pushAll(at.category, at.field, at.start, at.limit);
  }
  const text: Lasting<u16[]> = value.terminatedText();
  return new Formatted(ofUnits(subarray(text, 0, text.length - 1)), spans);
}

export function icuListed(from: DynStringEnumeration): string | null {
  const all = pinned(new Buf());
  for (;;) {
    let result: Item | null | undefined;
    try {
      result = from.next();
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = undefined;
    }
    if (result === undefined) return null;
    if (result === null) break;
    const item: Item = result as Item;
    switch (item.kind) {
      case ItemKind.Chars: {
        const text = item.value;
        all.add(text);
        break;
      }
      case ItemKind.UChars: {
        const text: Lasting<u16[]> = item.value;
        for (const item2 of text) {
          all.push(item2 & 255);
        }
        break;
      }
      case ItemKind.Resource: {
        const text: Bytes = item.value;
        const to = Math.trunc(text.length / 2);
        let x: Bytes;
        if (to > 0) {
          const to2 = to - 1;
          const units: Bytes = text.subarray(0, to2 * 2);
          x = units;
        } else {
          x = listed([]);
        }
        const to2 = Math.trunc(x.length / 2);
        for (let i = 0; i < to2; i++) {
          all.push(load16(x, i * 2) & 255);
        }
        break;
      }
    }
    all.push(ch(" "));
  }
  return ofBytes(all.bytes());
}

export function icuWritten_Fn(write: (a: DynTextSink) => void): string | null {
  let result: Pinned<Buf> | null;
  try {
    const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
    write(new SmallCharsAsTextSink(chars2));
    let x2: Pinned<Buf>;
    if (chars2.len <= 64) {
      x2 = pinned(Buf.of(chars2.inline.subarray(0, chars2.len)));
    } else {
      const result2 = chars2.heap;
      if (result2 instanceof ThrownUErrorCode) throw result2;
      x2 = result2;
    }
    result = x2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  return ofBytes(result.bytes());
}

export function icuText(units: Pinned<Vec<u16>> | ThrownUErrorCode): string | null {
  let result: Pinned<Vec<u16>> | null;
  try {
    if (units instanceof ThrownUErrorCode) throw units;
    result = units;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  return ofUnits(result.all());
}

export function allLocales(): string {
  "use gate";
  const all = pinned(new Buf());
  let result: Pinned<ResourceTable> | null;
  try {
    result = onceBoxGetOrInitCachingErr_ResourceTableFn(INSTALLED_LOCALES_INSTALLED, locavailableLoad);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  let x: usize;
  if (result !== null) {
    const x3 = result.items;
    const length = x3.second;
    x = length;
  } else {
    x = 0;
  }
  for (let i = 0; i < x; i++) {
    const x2: Bytes | null = locavailableUlocGetAvailable(i);
    all.add(x2 !== null ? x2 : ALL_LOCALES_TABLE);
    all.push(ch(" "));
  }
  return ofBytes(all.bytes());
}

export function localesOfCollators(): string {
  "use gate";
  const all = pinned(new Buf());
  const load = (): AvailableLocales => {
    const x = entryOpenDirect(U_ICUDATA_COLL, BYTES_RES__INDEX);
    const index = pinned(uResourceBundleRoot(x, x));
    const installed = pinned(uResourceBundleGetByKey(index, BYTES_INSTALLEDLOCALES));
    return availableLocalesNamed(installed);
  };
  let result: AvailableLocales | null;
  try {
    result = onceBoxGetOrInitCachingErr_AvailableLocalesFn(LOAD_INSTALLED, load);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result !== null) {
    const locales: AvailableLocales = result as AvailableLocales;
    let x: usize;
    if (locales.kind === AvailableLocalesKind.Linked) {
      const table = locales.value;
      const x3 = table.items;
      const length = x3.second;
      x = length;
    } else {
      const spans = locales.second;
      x = spans.length;
    }
    for (let i = 0; i < x; i++) {
      const x2: Bytes | null = availableLocalesGet(locales, i);
      all.add(x2 !== null ? x2 : ALL_LOCALES_TABLE);
      all.push(ch(" "));
    }
  }
  return ofBytes(all.bytes());
}

/** Only if all of it is understood */
export function localeForTag(tag: string): string | null {
  "use gate";
  const tag2: Bytes = bytesIn(tag);
  let result: Pinned<LanguageTag> | null;
  try {
    result = pinned(newLanguageTag(tag2));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (!(result !== null && result.parsedLength === tag2.length)) return null;
  const parsed = result;
  return icuWritten_Fn((sink: DynTextSink): void => {
    languageTagToLocaleId(parsed, sink);
  });
}

export function tagForLocale(id: string): string | null {
  "use gate";
  return icuWritten_Fn((sink: DynTextSink): void => {
    ulocimpToLanguageTagTo(bytesIn(id), sink);
  });
}

export function canonicalLocale(id: string): string | null {
  "use gate";
  return icuWritten_Fn((sink: DynTextSink): void => {
    icuCommonUlocUlocCanonicalize(bytesIn(id), Form.Canonical, sink);
  });
}

export function withLikelySubtags(id: string): string | null {
  "use gate";
  return icuWritten_Fn((sink: DynTextSink): void => {
    replaceLsr(bytesIn(id), sink, (localeId2: Bytes, lsr: Pinned<Lsr>): Pinned<Lsr> => {
      let x: Bytes;
      if (lsr.language.len <= 11) {
        const value: Bytes = lsr.language.bytes.subarray(0, lsr.language.len);
        x = value;
      } else {
        x = NOTHING;
      }
      const x2: Bytes = x;
      let holds: boolean = x2.length === 4;
      if (holds) {
        let x3: Bytes;
        if (lsr.script.len <= 4) {
          const value: Bytes = lsr.script.bytes.subarray(0, lsr.script.len);
          x3 = value;
        } else {
          x3 = NOTHING;
        }
        holds = x3.length !== 0;
      }
      let holds2: boolean = holds;
      if (!holds2) {
        let x3: Bytes;
        if (lsr.language.len <= 11) {
          const value: Bytes = lsr.language.bytes.subarray(0, lsr.language.len);
          x3 = value;
        } else {
          x3 = NOTHING;
        }
        holds2 = x3.length > 8;
      }
      if (holds2) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
      const x4 = onceBoxGetOrInitCachingErr_LikelySubtagsFn(SINGLETON, (): Pinned<LikelySubtags> => {
        return pinned(likelySubtagsLoad());
      });
      const x3: LocidStorage | null = localeInit(cstringSplitOnce(localeId2, 0)[0]);
      return pinned(likelySubtagsMakeMaximizedLsrFrom(x4, x3 !== null ? x3 : { kind: LocidStorageKind.Constant, value: BOGUS }));
    });
  });
}

export function withoutLikelySubtags(id: string): string | null {
  "use gate";
  return icuWritten_Fn((sink: DynTextSink): void => {
    replaceLsr(bytesIn(id), sink, (given: Bytes, lsr: Pinned<Lsr>): Pinned<Lsr> =>
      pinned(
        likelySubtagsMinimizeSubtags(
          onceBoxGetOrInitCachingErr_LikelySubtagsFn(SINGLETON, (): Pinned<LikelySubtags> => {
            return pinned(likelySubtagsLoad());
          }),
          lsr,
        ),
      ),
    );
  });
}

export function valueOfKeyword(id: string, keyword: string): string | null {
  "use gate";
  return icuWritten_Fn((sink: DynTextSink): void => {
    ulocimpGetKeywordValueTo(bytesIn(id), bytesIn(keyword), sink);
  });
}

export function withKeyword(id: string, keyword: string, value: string): string | null {
  "use gate";
  const id2 = pinned(Buf.of(bytesIn(id)));
  const keyword2: Bytes = bytesIn(keyword);
  const value2: Bytes = bytesIn(value);
  const known: Bytes | null = isText(value2, "true") && !isText(keyword2, "colnumeric") ? null : ulocimpToLegacyType(keyword2, value2);
  let result: true | null;
  try {
    ulocimpSetKeywordValue(keyword2, known !== null ? known : value2, id2);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  return ofBytes(id2.bytes());
}

export function typeInTags(keyword: string, value: string): string | null {
  "use gate";
  const x: Bytes | null = ulocimpToBcpType(bytesIn(keyword), bytesIn(value));
  if (x === null) return null;
  return ofBytes(x);
}

/** `part`: language, script, region, all but the keywords */
export function partOfLocale(id: string, part: u8): string | null {
  "use gate";
  const id2: Bytes = bytesIn(id);
  switch (part) {
    case 0: {
      let result: Pinned<Subtag11> | null;
      try {
        result = pinned(icuCommonUlocUlocUlocGetLanguage(id2));
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = null;
      }
      if (result === null) return null;
      let x: Bytes;
      if (result.len <= 11) {
        const value: Bytes = result.bytes.subarray(0, result.len);
        x = value;
      } else {
        x = NOTHING;
      }
      return ofBytes(x);
    }
    case 1: {
      let result: Pinned<Subtag4> | null;
      try {
        result = pinned(icuCommonUlocUlocUlocGetScript(id2));
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = null;
      }
      if (result === null) return null;
      let x: Bytes;
      if (result.len <= 4) {
        const value: Bytes = result.bytes.subarray(0, result.len);
        x = value;
      } else {
        x = NOTHING;
      }
      return ofBytes(x);
    }
    case 2: {
      let result: Pinned<Subtag3> | null;
      try {
        result = pinned(icuCommonUlocUlocUlocGetCountry(id2));
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = null;
      }
      if (result === null) return null;
      let x: Bytes;
      if (result.len <= 3) {
        const value: Bytes = result.bytes.subarray(0, result.len);
        x = value;
      } else {
        x = NOTHING;
      }
      return ofBytes(x);
    }
    default: {
      return icuWritten_Fn((sink: DynTextSink): void => {
        icuCommonUlocUlocCanonicalize(id2, Form.BaseName, sink);
      });
    }
  }
}

export function orientationOf(id: string): i32 | null {
  "use gate";
  let result: i32 | null;
  try {
    result = locresdataUlocGetCharacterOrientation(bytesIn(id));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  return result;
}

/** `path`: keys with `/` between them */
export function resourceAt(id: string, path: string): string | null {
  "use gate";
  let result: Pinned<UResourceBundle> | null;
  try {
    const x2: Bytes = bytesIn(id);
    const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
    result = pinned(openWithType(null, x2, UResOpenType.LocaleDefaultRoot, lent));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  let at: Pinned<UResourceBundle> = result;
  let rest: Bytes = bytesIn(path);
  for (;;) {
    const end: usize | null = positionFrom(0, rest.length, i => rest[i] === ch("/"));
    if (end === null) break;
    let result2: Pinned<UResourceBundle> | null;
    try {
      result2 = pinned(uResourceBundleGetByKey(at, rest.subarray(0, end)));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = null;
    }
    if (result2 === null) return null;
    at = result2;
    rest = rest.subarray(end + 1);
  }
  let result2: Bytes | null;
  try {
    result2 = uResourceBundleGetDataStringByKey(at, rest);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = null;
  }
  if (result2 === null) return null;
  const to = Math.trunc(result2.length / 2);
  let x: Bytes;
  if (to > 0) {
    const to2 = to - 1;
    const units: Bytes = result2.subarray(0, to2 * 2);
    x = units;
  } else {
    x = listed([]);
  }
  return ofData(x.subarray(0, Math.trunc(x.length / 2) * 2));
}

export function caseMapped(text: string, language: string, isUpper: boolean): string {
  "use gate";
  const text2: Lasting<u16[]> = unitsIn(text);
  const of = caseLocaleOf(bytesIn(language));
  const mapping = (): UcaseMapping => {
    if (isUpper) return new UcaseMapping(UcaseKind.Upper, of);
    return new UcaseMapping(UcaseKind.Lower, of);
  };
  const out = pinned(vecOf<u16>(filled<u16>(ustrcaseMap(mapping(), text2, []), 0)));
  ustrcaseMap(mapping(), text2, out.all());
  return ofUnits(out.all());
}

export function openNames(id: string, hasDialects: boolean, isShort: boolean): Pinned<LocaleDisplayNames> | null {
  "use gate";
  let result: Pinned<LocaleDisplayNames> | null;
  try {
    result = pinned(newLocaleDisplayNames(bytesIn(id), hasDialects, isShort));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  return result;
}

/** `of`: language, script, region, calendar */
export function nameAmong(names: Pinned<LocaleDisplayNames>, of: u8, code: string): string | null {
  "use gate";
  const code2: Bytes = bytesIn(code);
  let x: Pinned<Vec<u16>> | ThrownUErrorCode;
  switch (of) {
    case 0: {
      let result: Pinned<Vec<u16>> | ThrownUErrorCode;
      try {
        result = pinned(localeDisplayNamesLocaleDisplayName(names, code2));
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      x = result;
      break;
    }
    case 1: {
      let result: Pinned<Vec<u16>> | ThrownUErrorCode;
      try {
        result = pinned(localeDisplayNamesScriptDisplayName(names, code2));
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      x = result;
      break;
    }
    case 2: {
      let result: Pinned<Vec<u16>> | ThrownUErrorCode;
      try {
        result = pinned(localeDisplayNamesRegionDisplayName(names, code2));
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      x = result;
      break;
    }
    default: {
      let result: Pinned<Vec<u16>> | ThrownUErrorCode;
      try {
        result = pinned(localeDisplayNamesCalendarDisplayName(names, code2));
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      x = result;
    }
  }
  return icuText(x);
}

export function nameOfCurrency(code: string, id: string, style: i32): string | null {
  "use gate";
  let result: CurrencyName | null;
  try {
    result = icuCommonUcurrUcurrUcurrGetName(unitsIn(code), bytesIn(id), style);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  if (result.kind === CurrencyNameKind.Name) {
    const name: Bytes = result.value;
    const to = Math.trunc(name.length / 2);
    let x: Bytes;
    if (to > 0) {
      const to2 = to - 1;
      const units: Bytes = name.subarray(0, to2 * 2);
      x = units;
    } else {
      x = listed([]);
    }
    return ofData(x.subarray(0, Math.trunc(x.length / 2) * 2));
  }
  return null;
}

export function allCurrencies(): string | null {
  "use gate";
  const to = Math.trunc(CURRENCY_LIST.length / 4);
  const all: Pinned<Vec<Bytes>> = pinned(new Vec<Bytes>());
  all.reserve(0 + to);
  for (let i = 0; i < to; i++) {
    all.push(CURRENCY_LIST.subarray(i * 4, i * 4 + 4));
  }
  return icuListed(new UCurrencyContextAsStringEnumeration(boxed<Lasting<Bytes[]>>(all.all())));
}

export function allNumberingSystems(): string | null {
  "use gate";
  let result: DynStringEnumeration | null;
  try {
    result = numberingSystemGetAvailableNames();
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  return icuListed(result);
}

/** None, if it takes rules to write numbers */
export function digitsOf(name: string): string {
  "use gate";
  let result: Pinned<NumberingSystem> | ThrownUErrorCode;
  try {
    result = pinned(numberingSystemCreateInstanceByName(bytesIn(name)));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (!(result instanceof ThrownUErrorCode)) {
    const it = result as Pinned<NumberingSystem>;
    if (!it.isAlgorithmic) return ofUnits(it.description.all());
  }
  return ofUnits([]);
}

export function numberingSystemOf(id: string): string | null {
  "use gate";
  let result: Pinned<NumberingSystem> | null;
  try {
    const localeId2: Bytes = bytesIn(id);
    let x: LocidStorage;
    if (localeId2.length > STRING_LIMIT) {
      x = { kind: LocidStorageKind.Constant, value: BOGUS };
    } else {
      const x2: LocidStorage | null = localeInit(cstringSplitOnce(localeId2, 0)[0]);
      x = x2 !== null ? x2 : { kind: LocidStorageKind.Constant, value: BOGUS };
    }
    result = pinned(numberingSystemCreateInstanceForLocale(x));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  let result2: Bytes | null;
  try {
    result2 = fromBytesUntilNul(result.name.units);
  } catch (e) {
    if (!(e instanceof ThrownFromBytesUntilNulError)) throw e;
    result2 = null;
  }
  let x: Bytes;
  if (result2 !== null) {
    const value: Bytes = result2 as Bytes;
    x = value;
  } else {
    x = NOTHING;
  }
  return ofBytes(x);
}

export function openNumbers(skeleton: string, id: string): Pinned<Numbers> | null {
  "use gate";
  let result: Pinned<MacroProps> | null;
  try {
    const all: Lasting<u16[]> = unitsIn(skeleton);
    const localeId2: Bytes = bytesIn(id);
    let x: LocidStorage;
    if (localeId2.length > STRING_LIMIT) {
      x = { kind: LocidStorageKind.Constant, value: BOGUS };
    } else {
      const x2: LocidStorage | null = localeInit(cstringSplitOnce(localeId2, 0)[0]);
      x = x2 !== null ? x2 : { kind: LocidStorageKind.Constant, value: BOGUS };
    }
    result = pinned(numberSkeletonsParse(all, x));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  const x = formattedvalImplSpanDefault();
  return pinned(
    new Numbers(
      new LocalizedNumberFormatter(result.moved(), undefined, 0),
      new UFormattedNumberData(
        new FormattedValueStringBuilderImpl(newFormattedStringBuilder(), UNDEFINED_FIELD, new ArrayVecFormattedvalImplSpan2([x, x], 0)),
        decimalQuantityDefault(),
      ),
    ),
  );
}
