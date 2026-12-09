// Made by tools/from-rust/bun.sh.
import { int } from "dough";
import { Ref, USIZE_MAX, wrappingSub } from "../rust/core.ts";
import { NOTHING, cut, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { encodeUtf16, indexOfChar } from "../rust/buf.ts";
import { Vec, pinned, vecOf } from "../rust/vec.ts";
import { usizeOfInt } from "../rust/integers.ts";
import { boxed } from "../rust/pointers.ts";
import { saturatingAddSignedUsize } from "../rust/rare.ts";
import { ARG_NUM_LIMIT } from "./constants.ts";
import { UNDEFINED_FIELD, U_INTERNAL_PROGRAM_ERROR, U_UNSUPPORTED_ERROR } from "./constants-3.ts";
import { DynModifier } from "./abstract.ts";
import { BuildMode } from "./records.ts";
import { CodePoints, Complexity, ConstantMultiFieldModifier, CurrencySpacing } from "./records-2.ts";
import { FormattedStringBuilder, FormattedvalImplSpan } from "./records-4.ts";
import { LocalizedNumberRangeFormatter, LocidFields, LocidStorageKind, MacroProps } from "./records-5.ts";
import {
  MeasureUnitImpl,
  MeasureUnitKind,
  MiddleModifierKind,
  Modifiers,
  NumberFormatterImpl,
  NumberRangeFormatterImpl,
  Opened,
  OuterModifier,
} from "./records-7.ts";
import type { MiddleModifier } from "./records-7.ts";
import { PluralForm, RangeLengths, RangePattern, ResourceValue } from "./records-8.ts";
import { ScientificModifier, SimpleFormatter, SimpleModifier } from "./records-9.ts";
import { UFormattedNumberRangeData, UResOpenType } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_2F_MISCPATTERNS } from "./literals.ts";
import { BYTES_LATN, BYTES_NUMBERELEMENTS_2F } from "./literals-2.ts";
import {
  ConstantMultiFieldModifierAsModifier,
  FnAsResourceSink,
  OptionScientificModifierAsModifier,
  SimpleModifierAsModifier,
} from "./behind.ts";
import { codePointsNext, utf16Get } from "./icu-common-utf16.ts";
import { arrayVecPush_FormattedvalImplSpan2 } from "./icu-common-arrayvec.ts";
import { standardPluralRangesForLanguage, standardPluralRangesResolve } from "./icu-i18n-pluralranges.ts";
import {
  formattedStringBuilderChars,
  formattedStringBuilderInsert,
  formattedStringBuilderInsertBuilder,
  formattedStringBuilderInsertCodePoint,
  formattedStringBuilderWriteTerminator,
  newFormattedStringBuilder,
} from "./icu-i18n-formatted-string-builder.ts";
import { tryConcat_U16, tryConcat_U8 } from "./model-bun-icu-common.ts";
import { constantMultiFieldModifierStrictEquals, spacingSetContains } from "./icu-i18n-number-modifiers.ts";
import { smallUStringDeref, u16sTempSubString } from "./icu-common-unistr.ts";
import { decimalQuantityTryClone } from "./icu-i18n-number-decimalquantity.ts";
import { decimalQuantityEq } from "./icu-i18n-number-decimalquantity-2.ts";
import { localeGetName } from "./icu-common-locid.ts";
import { simpleFormatterApplyPatternMinMaxArguments } from "./icu-common-simpleformatter.ts";
import { openWithType } from "./icu-common-uresbund-2.ts";
import { uresGetAllItemsWithFallback } from "./icu-common-uresbund-4.ts";
import {
  newNumberFormatterImpl,
  numberFormatterImplFormatTo,
  numberFormatterImplPreProcess,
  numberWriterWrite,
} from "./icu-i18n-number-formatimpl.ts";
import { resourceDataItemAt, resourceDataKeyAt } from "./icu-common-uresdata.ts";
import { resourceValueGetTable, resourceValueGetUnicodeString } from "./icu-common-uresdata-2.ts";
import { deferOom_VecU16 } from "./icu-common-memory.ts";

/** Takes the first pattern that has an argument. ICU4C: numrange_impl.cpp, getNumberRangeData */
export function loadRangePattern(localeName: Bytes, nsName: Bytes): SimpleFormatter {
  const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
  const bundle = pinned(openWithType(null, localeName, UResOpenType.LocaleDefaultRoot, lent));
  let found: Pinned<SimpleFormatter> = pinned(new SimpleFormatter(new Vec<u16>()));
  const all: Lasting<Bytes[]> = [nsName, BYTES_LATN];
  for (const nsName2 of all) {
    const sink = (patterns: ResourceValue): void => {
      const self = resourceValueGetTable(patterns);
      const origin = self.origin;
      const keys = self.keys;
      const items = self.items;
      const length = items.second;
      for (let i = 0; i < length; i++) {
        const key: Bytes = resourceDataKeyAt(origin.entry.data, keys, i);
        const value = new ResourceValue(origin.entry, origin.validLocaleEntry, resourceDataItemAt(origin.entry.data, items, i));
        const value2: usize | null = indexOfChar(key, 0);
        const to = value2 !== null ? value2 : 0;
        let x: Bytes;
        if (to <= key.length) {
          const value3: Bytes = cut(key, 0, to);
          x = value3;
        } else {
          x = NOTHING;
        }
        const x2: Bytes = x;
        let holds: boolean = isText(x2, "range");
        if (holds) {
          const all2: Lasting<u16[]> = found.compiledPattern.length === 0 ? [0] : found.compiledPattern.all();
          let x3: u16;
          if (0 < all2.length) {
            const value3 = all2[0];
            x3 = value3;
          } else {
            x3 = 0;
          }
          holds = x3 === 0;
        }
        if (holds) {
          const all2 = pinned(resourceValueGetUnicodeString(value));
          const formatter = pinned(new SimpleFormatter(new Vec<u16>()));
          const x4 = simpleFormatterApplyPatternMinMaxArguments(formatter, all2.all(), 0, USIZE_MAX);
          found = formatter;
        }
      }
    };
    const path = pinned(tryConcat_U8([BYTES_NUMBERELEMENTS_2F, nsName2, BYTES_2F_MISCPATTERNS]));
    let result: true | ThrownUErrorCode;
    try {
      uresGetAllItemsWithFallback(bundle, path.bytes(), new FnAsResourceSink(sink));
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    if (!(!(result instanceof ThrownUErrorCode) || (result instanceof ThrownUErrorCode && result.error === 2))) {
      const code = result.error as i32;
      throw new ThrownUErrorCode(code);
    }
    const all2: Lasting<u16[]> = found.compiledPattern.length === 0 ? [0] : found.compiledPattern.all();
    let x: u16;
    if (0 < all2.length) {
      const value = all2[0];
      x = value;
    } else {
      x = 0;
    }
    const x2: u16 = x;
    if (x2 !== 0) return found.moved();
  }
  const all2: Lasting<u16[]> = encodeUtf16("{0}\xe2\x80\x93{1}");
  let result: Pinned<Vec<u16>> | ThrownUErrorCode;
  try {
    result = pinned(vecOf<u16>(all2));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  const all3 = deferOom_VecU16(result) ?? pinned(new Vec<u16>());
  const formatter = pinned(new SimpleFormatter(new Vec<u16>()));
  const x2 = simpleFormatterApplyPatternMinMaxArguments(formatter, all3.all(), 0, USIZE_MAX);
  return formatter.moved();
}

/** It does not matter which arguments separate the pieces. Returns `None` if the pattern is of no use. */
export function newRangePattern(compiled: Pinned<SimpleFormatter>): RangePattern | null {
  const pattern: Lasting<u16[]> = compiled.compiledPattern.length === 0 ? [0] : compiled.compiledPattern.all();
  let offset: usize = 1 as usize;
  const nextLiteral = (offset2: Ref<usize>): Lasting<u16[]> | null => {
    const at = offset2.value;
    const x = at < pattern.length ? pattern[at] : 0xffff;
    const length: usize | null = x >= ARG_NUM_LIMIT ? x - ARG_NUM_LIMIT : null;
    offset2.value++;
    if (length === null) return null;
    const start = offset2.value;
    offset2.value += length + 1;
    return u16sTempSubString(pattern, start, length);
  };
  const lent = new Ref<usize>(offset);
  const result = nextLiteral(lent);
  offset = lent.value;
  const prefix: Lasting<u16[]> = result !== null ? result : [];
  const lent2 = new Ref<usize>(offset);
  const result2 = nextLiteral(lent2);
  offset = lent2.value;
  const infix: Lasting<u16[]> = result2 !== null ? result2 : [];
  let suffix: Lasting<u16[]> | null;
  if (offset === pattern.length) {
    suffix = [];
  } else {
    const lent3 = new Ref<usize>(offset);
    const result3 = nextLiteral(lent3);
    offset = lent3.value;
    suffix = result3;
  }
  let x: Lasting<u16[]> | null;
  if (suffix !== null) {
    const all: Lasting<u16[]> = compiled.compiledPattern.length === 0 ? [0] : compiled.compiledPattern.all();
    let x2: u16;
    if (0 < all.length) {
      const value = all[0];
      x2 = value;
    } else {
      x2 = 0;
    }
    x = x2 === 2 ? suffix : null;
  } else {
    x = null;
  }
  if (x === null) return null;
  const suffix2: Lasting<u16[]> = x as Lasting<u16[]>;
  return new RangePattern(pinned(tryConcat_U16([prefix, infix, suffix2])), prefix.length, infix.length);
}

export function rangeLengthsApplyToBoth(
  rangeLengths: Pinned<RangeLengths>,
  string_: Pinned<FormattedStringBuilder>,
  modifier: DynModifier,
  prefixLength: usize,
): void {
  const end = modifier.apply(
    string_,
    rangeLengths.prefix,
    saturatingAddSignedUsize(rangeLengths.prefix + rangeLengths.first + rangeLengths.infix, rangeLengths.second + rangeLengths.suffix),
  );
  rangeLengths.prefix += prefixLength;
  rangeLengths.suffix +=
    end -
    saturatingAddSignedUsize(rangeLengths.prefix + rangeLengths.first + rangeLengths.infix, rangeLengths.second + rangeLengths.suffix);
}

export function rangeLengthsApplyToEach(
  rangeLengths: Pinned<RangeLengths>,
  string_: Pinned<FormattedStringBuilder>,
  first: DynModifier,
  second: DynModifier,
): void {
  rangeLengths.first = first.apply(string_, rangeLengths.prefix, rangeLengths.prefix + rangeLengths.first) - rangeLengths.prefix;
  const end = second.apply(
    string_,
    rangeLengths.prefix + rangeLengths.first + rangeLengths.infix,
    saturatingAddSignedUsize(rangeLengths.prefix + rangeLengths.first + rangeLengths.infix, rangeLengths.second + rangeLengths.suffix),
  );
  rangeLengths.second +=
    end -
    saturatingAddSignedUsize(rangeLengths.prefix + rangeLengths.first + rangeLengths.infix, rangeLengths.second + rangeLengths.suffix);
}

export function newNumberRangeFormatterImpl(macros: Pinned<MacroProps>, collapses: boolean): NumberRangeFormatterImpl {
  const locale = macros.locale;
  const formatter = pinned(newNumberFormatterImpl(macros, BuildMode.Reusable));
  const x2: Bytes = localeGetName(locale);
  let x: Bytes;
  if (formatter.nsName.length <= 9) {
    const value: Bytes = cut(formatter.nsName.units, 0, formatter.nsName.length);
    x = value;
  } else {
    x = NOTHING;
  }
  const rangePattern = pinned(loadRangePattern(x2, x));
  const x5: RangePattern | null = newRangePattern(rangePattern);
  const x6: Pinned<NumberFormatterImpl> | null = collapses ? pinned(newNumberFormatterImpl(macros, BuildMode.ReusableApproximately)) : null;
  let x3: Pinned<LocidFields>;
  if (locale.kind === LocidStorageKind.Constant) {
    const fields = locale.value;
    x3 = fields;
  } else {
    const fields = locale.value;
    x3 = fields;
  }
  let x4: Bytes;
  if (x3.language.len <= 11) {
    const value: Bytes = cut(x3.language.bytes, 0, x3.language.len);
    x4 = value;
  } else {
    x4 = NOTHING;
  }
  const pluralRanges: Lasting<Lasting<(PluralForm | null)[]>[]> = standardPluralRangesForLanguage(x4);
  const this_ = pinned(new NumberRangeFormatterImpl(formatter.moved(), x6, x5, pluralRanges.slice()));
  const x8 = macros.unit;
  let x7: Pinned<MeasureUnitImpl> | null;
  done: {
    if (x8.kind === MeasureUnitKind.Parsed) {
      const parsed = x8.value;
      if (parsed.complexity === Complexity.Mixed) {
        x7 = parsed;
        break done;
      }
    }
    x7 = null;
  }
  if (x7 !== null) throw new ThrownUErrorCode(U_UNSUPPORTED_ERROR);
  return this_.moved();
}

export function numberRangeFormatterImplFormat(
  numberRangeFormatterImpl: Pinned<NumberRangeFormatterImpl>,
  data: Pinned<UFormattedNumberRangeData>,
  equalBeforeRounding: boolean,
): void {
  const unrounded = pinned(decimalQuantityTryClone(data.quantity1));
  const first = pinned(numberFormatterImplPreProcess(numberRangeFormatterImpl.formatter, data.quantity1, null));
  const second = pinned(numberFormatterImplPreProcess(numberRangeFormatterImpl.formatter, data.quantity2, null));
  const exponent = (modifiers: Pinned<Modifiers>): i32 | null => {
    const x: ScientificModifier | null = modifiers.inner;
    if (x === null) return null;
    return x.exponent;
  };
  const formatter = numberRangeFormatterImpl.approximatelyFormatter;
  if (formatter !== null) {
    let holds: boolean = exponent(first) === exponent(second);
    if (holds) {
      const x2 = first.middle;
      let x: Pinned<ConstantMultiFieldModifier>;
      if (x2.kind === MiddleModifierKind.Borrowed) {
        const modifier = x2.value;
        x = modifier;
      } else {
        const modifier = x2.value;
        x = modifier;
      }
      const x4 = second.middle;
      let x3: Pinned<ConstantMultiFieldModifier>;
      if (x4.kind === MiddleModifierKind.Borrowed) {
        const modifier = x4.value;
        x3 = modifier;
      } else {
        const modifier = x4.value;
        x3 = modifier;
      }
      holds = constantMultiFieldModifierStrictEquals(x, x3);
    }
    if (holds && (equalBeforeRounding || decimalQuantityEq(data.quantity1, data.quantity2))) {
      numberFormatterImplFormatTo(formatter, unrounded, data.base.string_);
      return;
    }
  }
  numberRangeFormatterImplFormatRange(numberRangeFormatterImpl, data, first, second);
}

export function numberRangeFormatterImplFormatRange(
  numberRangeFormatterImpl: Pinned<NumberRangeFormatterImpl>,
  data: Pinned<UFormattedNumberRangeData>,
  first: Pinned<Modifiers>,
  second: Pinned<Modifiers>,
): void {
  const x2 = first.middle;
  let x: Pinned<ConstantMultiFieldModifier>;
  if (x2.kind === MiddleModifierKind.Borrowed) {
    const modifier = x2.value;
    x = modifier;
  } else {
    const modifier = x2.value;
    x = modifier;
  }
  const x4 = first.middle as MiddleModifier;
  let x3: Pinned<ConstantMultiFieldModifier>;
  if (x4.kind === MiddleModifierKind.Borrowed) {
    const modifier = x4.value;
    x3 = modifier;
  } else {
    const modifier = x4.value;
    x3 = modifier;
  }
  let iterator: CodePoints = new CodePoints(formattedStringBuilderChars(x3.prefix));
  let count = 0;
  for (;;) {
    const lent = new Ref<CodePoints>(iterator);
    const result = codePointsNext(lent);
    iterator = lent.value;
    if (result === null) break;
    count++;
  }
  let iterator2: CodePoints = new CodePoints(formattedStringBuilderChars(x3.suffix));
  let count2 = 0;
  for (;;) {
    const lent = new Ref<CodePoints>(iterator2);
    const result = codePointsNext(lent);
    iterator2 = lent.value;
    if (result === null) break;
    count2++;
  }
  const middleLength = count + count2;
  let holds: boolean = numberRangeFormatterImpl.approximatelyFormatter !== null && middleLength > 1;
  if (holds) {
    const x6 = second.middle;
    let x5: Pinned<ConstantMultiFieldModifier>;
    if (x6.kind === MiddleModifierKind.Borrowed) {
      const modifier = x6.value;
      x5 = modifier;
    } else {
      const modifier = x6.value;
      x5 = modifier;
    }
    holds = constantMultiFieldModifierStrictEquals(x, x5);
  }
  const collapseMiddle = holds;
  const string_ = data.base.string_;
  const x5: RangePattern | null = numberRangeFormatterImpl.rangePattern;
  if (x5 === null) throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
  formattedStringBuilderInsert(string_, string_.length, x5.text.all(), UNDEFINED_FIELD);
  const lengths = pinned(new RangeLengths(x5.prefixLength, 0, x5.infixLength, 0, x5.text.length - x5.prefixLength - x5.infixLength));
  if (first.inner !== null || (!collapseMiddle && middleLength > 0)) {
    const isWhiteSpace2 = (string2: Pinned<FormattedStringBuilder>, index: usize): boolean => {
      const all: Lasting<u16[]> = formattedStringBuilderChars(string2);
      let holds2: boolean;
      if (index < all.length) {
        const x7 = all[index];
        let x6: boolean;
        switch (x7) {
          case 9:
          case 10:
          case 11:
          case 12:
          case 13:
          case 32:
          case 133:
          case 8206:
          case 8207:
          case 8232:
          case 8233: {
            x6 = true;
            break;
          }
          default: {
            x6 = false;
          }
        }
        const x62: boolean = x6;
        holds2 = x62;
      } else {
        holds2 = false;
      }
      const holds22: boolean = holds2;
      return holds22;
    };
    if (!isWhiteSpace2(string_, lengths.prefix + lengths.first)) {
      const more = formattedStringBuilderInsertCodePoint(string_, lengths.prefix + lengths.first, 32, UNDEFINED_FIELD);
      lengths.infix += more;
    }
    if (!isWhiteSpace2(string_, wrappingSub(lengths.prefix + lengths.first + lengths.infix, 1))) {
      const more = formattedStringBuilderInsertCodePoint(string_, lengths.prefix + lengths.first + lengths.infix, 32, UNDEFINED_FIELD);
      lengths.infix += more;
    }
  }
  const writer = numberRangeFormatterImpl.formatter.writer;
  const more = numberWriterWrite(writer, data.quantity1, string_, lengths.prefix);
  lengths.first += more;
  const number = pinned(newFormattedStringBuilder());
  numberWriterWrite(writer, data.quantity2, number, 0);
  const more2 = formattedStringBuilderInsertBuilder(string_, lengths.prefix + lengths.first + lengths.infix, number);
  lengths.second += more2;
  rangeLengthsApplyToEach(
    lengths,
    string_,
    new OptionScientificModifierAsModifier(boxed<ScientificModifier | null>(first.inner)),
    new OptionScientificModifierAsModifier(boxed<ScientificModifier | null>(second.inner)),
  );
  let spacing: usize = 0;
  if (collapseMiddle) {
    const x6: CurrencySpacing | null = x.afterPrefix;
    const spacing2: CurrencySpacing | null = x6 !== null && !x.overwrite ? x6 : null;
    let x7: usize;
    if (spacing2 !== null) {
      const index = lengths.prefix;
      x7 = (
        index < string_.length && spacingSetContains(spacing2.set, utf16Get(formattedStringBuilderChars(string_), index))
          ? smallUStringDeref(spacing2.text)
          : []
      ).length;
    } else {
      x7 = 0;
    }
    spacing = x7 as usize;
    rangeLengthsApplyToBoth(lengths, string_, new ConstantMultiFieldModifierAsModifier(x), x.prefix.length);
  } else {
    const x8: DynModifier = new ConstantMultiFieldModifierAsModifier(x);
    const x7 = second.middle as MiddleModifier;
    let x6: Pinned<ConstantMultiFieldModifier>;
    if (x7.kind === MiddleModifierKind.Borrowed) {
      const modifier = x7.value;
      x6 = modifier;
    } else {
      const modifier = x7.value;
      x6 = modifier;
    }
    const x62: Pinned<ConstantMultiFieldModifier> = x6;
    rangeLengthsApplyToEach(lengths, string_, x8, new ConstantMultiFieldModifierAsModifier(x62));
  }
  const x6: OuterModifier | null = first.outer;
  const y: OuterModifier | null = second.outer;
  if (x6 !== null && y !== null) {
    const plural = standardPluralRangesResolve(numberRangeFormatterImpl.pluralRanges, x6.plural, y.plural);
    const self = new OuterModifier(x6.byPlural, plural);
    const of = (form: PluralForm): SimpleModifier | null => {
      if (!(form < 8)) return null;
      return self.byPlural[form];
    };
    const x7: SimpleModifier | null = of(self.plural);
    const outer: SimpleModifier | null = x7 !== null ? x7 : of(PluralForm.Other);
    if (outer !== null)
      rangeLengthsApplyToBoth(
        lengths,
        string_,
        new SimpleModifierAsModifier(boxed<SimpleModifier>(outer)),
        u16sTempSubString(outer.formatter.compiledPattern.length === 0 ? [0] : outer.formatter.compiledPattern.all(), 2, outer.prefixLength)
          .length,
      );
  }
  const end = string_.length;
  const all: Lasting<[usize, int][]> = [
    [lengths.prefix, lengths.first],
    [lengths.prefix + lengths.first + lengths.infix, lengths.second],
  ];
  for (const item of all) {
    const start = item[0];
    const length = item[1];
    const start2 = start + spacing;
    const isInside = length >= 0 && length <= end - start2;
    const length2 = isInside ? usizeOfInt(length) : 0;
    arrayVecPush_FormattedvalImplSpan2(data.base.spans, new FormattedvalImplSpan(start2, length2));
  }
}

/** Formats the quantities of `results`, modifying them, into its string, which must be empty. */
export function localizedNumberRangeFormatterFormat(
  localizedNumberRangeFormatter: Pinned<LocalizedNumberRangeFormatter>,
  results: Pinned<UFormattedNumberRangeData>,
  equalBeforeRounding: boolean,
): void {
  const build = (): Pinned<NumberRangeFormatterImpl> =>
    pinned(newNumberRangeFormatterImpl(localizedNumberRangeFormatter.macros, localizedNumberRangeFormatter.collapses));
  const value = localizedNumberRangeFormatter.formatter;
  let x: Pinned<NumberRangeFormatterImpl>;
  if (value !== null) {
    x = value;
  } else {
    const x2 = build();
    if (localizedNumberRangeFormatter.formatter === null) {
      localizedNumberRangeFormatter.formatter = null as Pinned<NumberRangeFormatterImpl> | null;
      localizedNumberRangeFormatter.formatter = x2 as Pinned<NumberRangeFormatterImpl> | null;
    }
    x = localizedNumberRangeFormatter.formatter!;
  }
  let result: true | ThrownUErrorCode;
  try {
    numberRangeFormatterImplFormat(x, results, equalBeforeRounding);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  formattedStringBuilderWriteTerminator(results.base.string_);
  if (result instanceof ThrownUErrorCode) throw result;
  const result2 = results.base.string_.outcome;
  if (result2 instanceof ThrownUErrorCode) throw result2;
}
