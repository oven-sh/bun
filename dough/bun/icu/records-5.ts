// Made by tools/from-rust/bun.sh.
import { Ref } from "../rust/core.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "../rust/buf.ts";
import { Vec } from "../rust/vec.ts";
import { Records } from "../rust/records.ts";
import { ArrayVecU824, ArrayVecU830, BreakIterator } from "./records.ts";
import { CalendarType, CharstrSpan, CollationTailoring, ContextsWidthsDtfmtsymName, ContextualPattern } from "./records-2.ts";
import { DecimalFormatSymbols } from "./records-3.ts";
import { Grouper, HashMapSubtag11Code11, HashMapSubtag3Code3, HashMapU16sOptionBytesViewU162s7 } from "./records-4.ts";
import {
  MapOccupiedEntryCacheKeyUResourceDataEntry,
  MapOccupiedEntryI32DayPeriodRules,
  MapOccupiedEntryI32Unit,
  MapOccupiedEntryOptionU8s2Bool,
  MapOccupiedEntryPtrUResourceDataEntryAndU32AndU32R28ea1p,
  MapOccupiedEntrySubtag11Code11,
  MapOccupiedEntrySubtag3Code3,
  MapOccupiedEntrySubtag8Unit,
  MapOccupiedEntryU16sAndOptionU16sAndBoolVecU16,
  MapOccupiedEntryU16sMetaZonePeriods,
  MapOccupiedEntryU16sOptionBytesViewU162s7,
  MapOccupiedEntryU16sOptionU16s,
  MapOccupiedEntryU8sCharstrSpan,
  MapOccupiedEntryU8sLocale,
  MapOccupiedEntryU8sOptionDayPeriodRules,
  MapOccupiedEntryU8sU32,
  MapOccupiedEntryU8sU8s,
  MapOccupiedEntryU8sUnit,
  MapOccupiedEntryU8sUsize,
  MapOccupiedEntryVecU16Usize,
  MapOccupiedEntryVecU8ResourceArray,
  MapOccupiedEntryVecU8ResourceTable,
  MapOccupiedEntryVecU8ResultArcCacheDataUErrorCode,
  MapOccupiedEntryVecU8ResultArcCollationTailoringUErrorCode,
  MapOccupiedEntryVecU8ResultArcDateFormatSymbolsUErrorCode,
  MapOccupiedEntryVecU8ResultArcListPatternsUErrorCode,
  MapOccupiedEntryVecU8ResultArcLocaleDataUErrorCode,
  MapOccupiedEntryVecU8ResultArcNumberFormatUErrorCode,
  MapOccupiedEntryVecU8ResultArcPluralRulesUErrorCode,
  MapOccupiedEntryVecU8ResultArcSimpleNumbersUErrorCode,
  MapOccupiedEntryVecU8ResultArcTimeZoneGenericNamesUErrorCode,
  MapOccupiedEntryVecU8ResultArcTimeZoneNamesUErrorCode,
  MapOccupiedEntryVecU8ResultArcVecU16UErrorCode,
  MapOccupiedEntryVecU8VecRule,
  MapVacantEntryCacheKeyUResourceDataEntry,
  MapVacantEntryI32DayPeriodRules,
  MapVacantEntryI32Unit,
  MapVacantEntryOptionU8s2Bool,
  MapVacantEntryPtrUResourceDataEntryAndU32AndU32ResourceValue,
  MapVacantEntrySubtag11Code11,
  MapVacantEntrySubtag3Code3,
  MapVacantEntrySubtag8Unit,
  MapVacantEntryU16sAndOptionU16sAndBoolVecU16,
  MapVacantEntryU16sMetaZonePeriods,
  MapVacantEntryU16sOptionBytesViewU162s7,
  MapVacantEntryU16sOptionU16s,
  MapVacantEntryU8sCharstrSpan,
  MapVacantEntryU8sLocale,
  MapVacantEntryU8sOptionDayPeriodRules,
  MapVacantEntryU8sU32,
  MapVacantEntryU8sU8s,
  MapVacantEntryU8sUnit,
  MapVacantEntryU8sUsize,
  MapVacantEntryVecU16Usize,
  MapVacantEntryVecU8ResourceArray,
  MapVacantEntryVecU8ResourceTable,
  MapVacantEntryVecU8ResultArcCacheDataUErrorCode,
  MapVacantEntryVecU8ResultArcCollationTailoringUErrorCode,
  MapVacantEntryVecU8ResultArcDateFormatSymbolsUErrorCode,
  MapVacantEntryVecU8ResultArcListPatternsUErrorCode,
  MapVacantEntryVecU8ResultArcLocaleDataUErrorCode,
  MapVacantEntryVecU8ResultArcNumberFormatUErrorCode,
  MapVacantEntryVecU8ResultArcPluralRulesUErrorCode,
  MapVacantEntryVecU8ResultArcSimpleNumbersUErrorCode,
  MapVacantEntryVecU8ResultArcTimeZoneGenericNamesUErrorCode,
  MapVacantEntryVecU8ResultArcTimeZoneNamesUErrorCode,
  MapVacantEntryVecU8ResultArcVecU16UErrorCode,
  MapVacantEntryVecU8VecRule,
} from "./records-6.ts";
import { Normalizer2, Normalizer2Impl, NumberFormatterImpl, NumberRangeFormatterImpl } from "./records-7.ts";
import type { MeasureUnit, NumberFluentNotation } from "./records-7.ts";
import { PatternParts, PatternProps, PluralRules, ResourceArray } from "./records-8.ts";
import { RoundingImpl, RuleCharacterIterator, SignDisplay, SimpleFormatter, SimpleModifier } from "./records-9.ts";
import type { SeparationRule } from "./records-9.ts";
import { StringTrieU8s, Subtag11, Subtag15, Subtag3, Subtag4, Subtag8 } from "./records-10.ts";
import { ThrownUErrorCode, UnitWidth, WeekData } from "./records-11.ts";
import type { UnisetPropsToken } from "./records-11.ts";

/** The well-formed prefix of a tag, in the letter case of a locale ID. */
export class LanguageTag implements Value {
  constructor(
    readonly language: Inline<Pinned<Subtag8>>,
    /** The first of up to three extlang subtags. */
    readonly extlang: Inline<Pinned<Subtag3>>,
    readonly script: Inline<Pinned<Subtag4>>,
    readonly region: Inline<Pinned<Subtag3>>,
    readonly variants: Inline<Pinned<Records<Subtag8>>>,
    readonly extensions: Inline<Pinned<Vec<[u8, Pinned<Buf>]>>>,
    readonly privateuse: Inline<Pinned<Buf>>,
    public parsedLength: usize,
  ) {}

  moved(): LanguageTag {
    return new LanguageTag(
      this.language.copy(),
      this.extlang.copy(),
      this.script.copy(),
      this.region.copy(),
      this.variants.moved(),
      this.extensions.moved(),
      this.privateuse.moved(),
      this.parsedLength,
    );
  }
}

/** Patterns with `{0}` for the month. */
export class LeapMonthPatterns implements Value {
  constructor(
    readonly names: ContextsWidthsDtfmtsymName,
    readonly numeric: u32,
  ) {}
}

export class LexResult implements Value {
  constructor(
    /** `None` at the end of the pattern and for an error. */
    readonly token: UnisetPropsToken | null,
    /** The index after the token. */
    readonly after: usize,
    /** The rule for the next token. */
    readonly separation: SeparationRule,
  ) {}
}

export class Lexer implements Value {
  constructor(
    /** Positioned after the last consumed token. */
    public chars: RuleCharacterIterator,
    /** The rule set by the last consumed token. */
    public separation: SeparationRule,
    public ahead: LexResult | null,
    public ahead2: LexResult | null,
  ) {}
}

export class LikelySubtags implements Value {
  constructor(
    readonly strings: Inline<Pinned<Buf>>,
    readonly languageAliases: HashMapSubtag11Code11,
    readonly regionAliases: HashMapSubtag3Code3,
    /** Maps a language, a script and a region to an index into `lsrnum`. "*" is a missing or unknown subtag. */
    readonly trie: StringTrieU8s,
    readonly trieUndZzzz: StringTrieU8s,
    readonly lsrnum: Bytes,
    /** The numeric regions that `lsrnum` refers to. */
    readonly m49Array: ResourceArray,
    readonly m49: Inline<Lasting<CharstrSpan[]>, 27>,
  ) {}
}

/** A range of `DateFormatSymbols::names`. The default is an absent list, not an empty one. */
export class List implements Value {
  constructor(
    readonly start: u32,
    readonly len: u32,
  ) {}
}

export class ListFormatter implements Value {
  constructor(public patterns: Pinned<ListPatterns>) {}
}

export class ListPatterns implements Value {
  constructor(
    readonly two: Inline<Pinned<ContextualPattern>>,
    readonly start: PatternParts,
    readonly middle: PatternParts,
    readonly end: Inline<Pinned<ContextualPattern>>,
    /** Whether all patterns start with {0}. */
    readonly onlyAppend: boolean,
  ) {}
}

export class ListPatternsSink implements Value {
  constructor(
    /** The first value found for each of "2", "start", "middle" and "end". */
    public patterns: [Pinned<Vec<u16>>, Pinned<Vec<u16>>, Pinned<Vec<u16>>, Pinned<Vec<u16>>],
    /** The style named by an alias in the last table passed to `put`. Missing patterns are looked up there next. */
    readonly aliasedStyle: Inline<Pinned<ArrayVecU824>>,
  ) {}
}

/** Lazily loaded data, and the composing and decomposing forms that borrow it once it has a `'static` address. */
export class Loaded implements Value {
  constructor(
    public first: Gc<Ref<Pinned<Normalizer2Impl> | ThrownUErrorCode>> | null,
    public second: Gc<Ref<[Normalizer2, Normalizer2]>> | null,
  ) {}
}

export class LoadedNames implements Value {
  constructor(
    readonly timeZones: Inline<Pinned<HashMapU16sOptionBytesViewU162s7>>,
    readonly metaZones: Inline<Pinned<HashMapU16sOptionBytesViewU162s7>>,
  ) {}

  moved(): LoadedNames {
    return new LoadedNames(this.timeZones.moved(), this.metaZones.moved());
  }
}

/** The state of one lookup. ICU4C: ucol_res.cpp, CollationLoader */
export class Loader implements Value {
  constructor(
    readonly root: Pinned<CollationTailoring>,
    /** The locale being looked up, used as the cache key. */
    public locale: LocidStorage,
    /** Empty until the requested or default type is known. */
    readonly collationType: Inline<Pinned<Subtag15>>,
    readonly defaultType: Inline<Pinned<Subtag15>>,
    public hasTriedSearch: boolean,
    public hasTriedDefault: boolean,
    public hasTriedStandard: boolean,
  ) {}
}

/** Whether a wall time that a transition skips or repeats gets the offsets after the transition. */
export class LocalOptions implements Value {
  constructor(
    readonly skippedIsLatter: boolean,
    readonly repeatedIsLatter: boolean,
  ) {}
}

export class LocaleData implements Value {
  unused: u8 = 0;

  constructor(
    readonly calendarType: CalendarType,
    readonly week: WeekData,
  ) {}
}

export class LocaleDisplayNames implements Value {
  constructor(
    readonly locale: LocidStorage,
    readonly usesDialectNames: boolean,
    readonly isShort: boolean,
    readonly separatorFormat: Inline<Pinned<SimpleFormatter>>,
    readonly format: Inline<Pinned<SimpleFormatter>>,
    /** Empty for the linked data, with which no name has keywords. */
    readonly keyTypeFormat: Inline<Pinned<SimpleFormatter>>,
    /** Whether the data can be other than the linked ones. */
    readonly searchesFiles: boolean,
    /** The parentheses of `format`, each with its replacement inside a part. */
    readonly parenReplacements: [[u16, u16], [u16, u16]],
    /** Whether to titlecase, indexed by `CapContextUsage`. */
    readonly capitalization: [boolean, boolean, boolean, boolean, boolean],
    /** `None` if no name is titlecased. The inner `Option` is `None` while a thread uses the iterator. */
    public capitalizationBrkIter: Pinned<BreakIterator> | null | undefined,
  ) {}
}

export class LocalizedNumberFormatter implements Value {
  constructor(
    readonly macros: Inline<Pinned<MacroProps>>,
    public compiled: Pinned<NumberFormatterImpl> | null | undefined,
    public callCount: u32,
  ) {}

  moved(): LocalizedNumberFormatter {
    return new LocalizedNumberFormatter(this.macros.moved(), this.compiled, this.callCount);
  }
}

/** Loads its data at the first use. */
export class LocalizedNumberRangeFormatter implements Value {
  constructor(
    readonly macros: Inline<Pinned<MacroProps>>,
    readonly collapses: boolean,
    public formatter: Pinned<NumberRangeFormatterImpl> | null,
  ) {}
}

export class LocidFields implements Value {
  constructor(
    readonly language: Inline<Pinned<Subtag11>>,
    readonly script: Inline<Pinned<Subtag4>>,
    readonly region: Inline<Pinned<Subtag3>>,
    readonly fullName: LocidName,
    readonly variantBegin: usize | null,
    readonly isBogus: boolean,
  ) {}
}

export const enum LocidNameKind {
  /** The storage has a NUL after the name. */
  Inline,
  Heap,
}
export type LocidName =
  | { readonly kind: LocidNameKind.Inline; readonly value: Pinned<ArrayVecU830> }
  | { readonly kind: LocidNameKind.Heap; readonly value: Bytes };

export const enum LocidStorageKind {
  Constant,
  Shared,
}
export type LocidStorage =
  | { readonly kind: LocidStorageKind.Constant; readonly value: Pinned<LocidFields> }
  | { readonly kind: LocidStorageKind.Shared; readonly value: Pinned<LocidFields> };

export class LongNameHandler implements Value {
  constructor(
    readonly modifiers: Inline<Lasting<(SimpleModifier | null)[]>, 8>,
    readonly rules: Pinned<PluralRules>,
  ) {}
}

/** The subtags of a locale ID. */
export class Lsr implements Value {
  constructor(
    readonly language: Inline<Pinned<Subtag11>>,
    readonly script: Inline<Pinned<Subtag4>>,
    readonly region: Inline<Pinned<Subtag3>>,
  ) {}

  moved(): Lsr {
    return new Lsr(this.language.copy(), this.script.copy(), this.region.copy());
  }
}

export class MacroProps implements Value {
  constructor(
    readonly locale: LocidStorage,
    public notation: NumberFluentNotation,
    public unit: MeasureUnit,
    public unitWidth: UnitWidth,
    /** Without a rounding, that of the currency applies. */
    readonly rounder: Inline<Pinned<RoundingImpl>>,
    public grouper: Grouper,
    public minIntegerDigits: i32,
    public sign: SignDisplay,
    public isAccounting: boolean,
    /** The power of ten by which the number is multiplied. */
    public scale: i32,
    /** Replaces the symbols of `locale`. */
    public symbols: Pinned<DecimalFormatSymbols> | null,
    public fromPattern: Gc<Ref<PatternProps>> | null,
  ) {}

  moved(): MacroProps {
    return new MacroProps(
      this.locale,
      this.notation,
      this.unit,
      this.unitWidth,
      this.rounder.copy(),
      this.grouper,
      this.minIntegerDigits,
      this.sign,
      this.isAccounting,
      this.scale,
      this.symbols,
      this.fromPattern,
    );
  }
}

export const enum MapEntryCacheKeyUResourceDataEntryKind {
  Occupied,
  Vacant,
}
export type MapEntryCacheKeyUResourceDataEntry =
  | { readonly kind: MapEntryCacheKeyUResourceDataEntryKind.Occupied; readonly value: MapOccupiedEntryCacheKeyUResourceDataEntry }
  | { readonly kind: MapEntryCacheKeyUResourceDataEntryKind.Vacant; readonly value: MapVacantEntryCacheKeyUResourceDataEntry };

export const enum MapEntryI32DayPeriodRulesKind {
  Occupied,
  Vacant,
}
export type MapEntryI32DayPeriodRules =
  | { readonly kind: MapEntryI32DayPeriodRulesKind.Occupied; readonly value: MapOccupiedEntryI32DayPeriodRules }
  | { readonly kind: MapEntryI32DayPeriodRulesKind.Vacant; readonly value: MapVacantEntryI32DayPeriodRules };

export const enum MapEntryI32UnitKind {
  Occupied,
  Vacant,
}
export type MapEntryI32Unit =
  | { readonly kind: MapEntryI32UnitKind.Occupied; readonly value: MapOccupiedEntryI32Unit }
  | { readonly kind: MapEntryI32UnitKind.Vacant; readonly value: MapVacantEntryI32Unit };

export const enum MapEntryOptionU8s2BoolKind {
  Occupied,
  Vacant,
}
export type MapEntryOptionU8s2Bool =
  | { readonly kind: MapEntryOptionU8s2BoolKind.Occupied; readonly value: MapOccupiedEntryOptionU8s2Bool }
  | { readonly kind: MapEntryOptionU8s2BoolKind.Vacant; readonly value: MapVacantEntryOptionU8s2Bool };

export const enum MapEntryPtrUResourceDataEntryAndU32AndU32ResourceValueKind {
  Occupied,
  Vacant,
}
export type MapEntryPtrUResourceDataEntryAndU32AndU32ResourceValue =
  | {
      readonly kind: MapEntryPtrUResourceDataEntryAndU32AndU32ResourceValueKind.Occupied;
      readonly value: MapOccupiedEntryPtrUResourceDataEntryAndU32AndU32R28ea1p;
    }
  | {
      readonly kind: MapEntryPtrUResourceDataEntryAndU32AndU32ResourceValueKind.Vacant;
      readonly value: MapVacantEntryPtrUResourceDataEntryAndU32AndU32ResourceValue;
    };

export const enum MapEntrySubtag11Code11Kind {
  Occupied,
  Vacant,
}
export type MapEntrySubtag11Code11 =
  | { readonly kind: MapEntrySubtag11Code11Kind.Occupied; readonly value: MapOccupiedEntrySubtag11Code11 }
  | { readonly kind: MapEntrySubtag11Code11Kind.Vacant; readonly value: Pinned<MapVacantEntrySubtag11Code11> };

export const enum MapEntrySubtag3Code3Kind {
  Occupied,
  Vacant,
}
export type MapEntrySubtag3Code3 =
  | { readonly kind: MapEntrySubtag3Code3Kind.Occupied; readonly value: MapOccupiedEntrySubtag3Code3 }
  | { readonly kind: MapEntrySubtag3Code3Kind.Vacant; readonly value: Pinned<MapVacantEntrySubtag3Code3> };

export const enum MapEntrySubtag8UnitKind {
  Occupied,
  Vacant,
}
export type MapEntrySubtag8Unit =
  | { readonly kind: MapEntrySubtag8UnitKind.Occupied; readonly value: MapOccupiedEntrySubtag8Unit }
  | { readonly kind: MapEntrySubtag8UnitKind.Vacant; readonly value: Pinned<MapVacantEntrySubtag8Unit> };

export const enum MapEntryU16sAndOptionU16sAndBoolVecU16Kind {
  Occupied,
  Vacant,
}
export type MapEntryU16sAndOptionU16sAndBoolVecU16 =
  | { readonly kind: MapEntryU16sAndOptionU16sAndBoolVecU16Kind.Occupied; readonly value: MapOccupiedEntryU16sAndOptionU16sAndBoolVecU16 }
  | { readonly kind: MapEntryU16sAndOptionU16sAndBoolVecU16Kind.Vacant; readonly value: MapVacantEntryU16sAndOptionU16sAndBoolVecU16 };

export const enum MapEntryU16sMetaZonePeriodsKind {
  Occupied,
  Vacant,
}
export type MapEntryU16sMetaZonePeriods =
  | { readonly kind: MapEntryU16sMetaZonePeriodsKind.Occupied; readonly value: MapOccupiedEntryU16sMetaZonePeriods }
  | { readonly kind: MapEntryU16sMetaZonePeriodsKind.Vacant; readonly value: MapVacantEntryU16sMetaZonePeriods };

export const enum MapEntryU16sOptionBytesViewU162s7Kind {
  Occupied,
  Vacant,
}
export type MapEntryU16sOptionBytesViewU162s7 =
  | { readonly kind: MapEntryU16sOptionBytesViewU162s7Kind.Occupied; readonly value: MapOccupiedEntryU16sOptionBytesViewU162s7 }
  | { readonly kind: MapEntryU16sOptionBytesViewU162s7Kind.Vacant; readonly value: MapVacantEntryU16sOptionBytesViewU162s7 };

export const enum MapEntryU16sOptionU16sKind {
  Occupied,
  Vacant,
}
export type MapEntryU16sOptionU16s =
  | { readonly kind: MapEntryU16sOptionU16sKind.Occupied; readonly value: MapOccupiedEntryU16sOptionU16s }
  | { readonly kind: MapEntryU16sOptionU16sKind.Vacant; readonly value: MapVacantEntryU16sOptionU16s };

export const enum MapEntryU8sCharstrSpanKind {
  Occupied,
  Vacant,
}
export type MapEntryU8sCharstrSpan =
  | { readonly kind: MapEntryU8sCharstrSpanKind.Occupied; readonly value: MapOccupiedEntryU8sCharstrSpan }
  | { readonly kind: MapEntryU8sCharstrSpanKind.Vacant; readonly value: MapVacantEntryU8sCharstrSpan };

export const enum MapEntryU8sLocaleKind {
  Occupied,
  Vacant,
}
export type MapEntryU8sLocale =
  | { readonly kind: MapEntryU8sLocaleKind.Occupied; readonly value: MapOccupiedEntryU8sLocale }
  | { readonly kind: MapEntryU8sLocaleKind.Vacant; readonly value: MapVacantEntryU8sLocale };

export const enum MapEntryU8sOptionDayPeriodRulesKind {
  Occupied,
  Vacant,
}
export type MapEntryU8sOptionDayPeriodRules =
  | { readonly kind: MapEntryU8sOptionDayPeriodRulesKind.Occupied; readonly value: MapOccupiedEntryU8sOptionDayPeriodRules }
  | { readonly kind: MapEntryU8sOptionDayPeriodRulesKind.Vacant; readonly value: MapVacantEntryU8sOptionDayPeriodRules };

export const enum MapEntryU8sU32Kind {
  Occupied,
  Vacant,
}
export type MapEntryU8sU32 =
  | { readonly kind: MapEntryU8sU32Kind.Occupied; readonly value: MapOccupiedEntryU8sU32 }
  | { readonly kind: MapEntryU8sU32Kind.Vacant; readonly value: MapVacantEntryU8sU32 };

export const enum MapEntryU8sU8sKind {
  Occupied,
  Vacant,
}
export type MapEntryU8sU8s =
  | { readonly kind: MapEntryU8sU8sKind.Occupied; readonly value: MapOccupiedEntryU8sU8s }
  | { readonly kind: MapEntryU8sU8sKind.Vacant; readonly value: MapVacantEntryU8sU8s };

export const enum MapEntryU8sUnitKind {
  Occupied,
  Vacant,
}
export type MapEntryU8sUnit =
  | { readonly kind: MapEntryU8sUnitKind.Occupied; readonly value: MapOccupiedEntryU8sUnit }
  | { readonly kind: MapEntryU8sUnitKind.Vacant; readonly value: MapVacantEntryU8sUnit };

export const enum MapEntryU8sUsizeKind {
  Occupied,
  Vacant,
}
export type MapEntryU8sUsize =
  | { readonly kind: MapEntryU8sUsizeKind.Occupied; readonly value: MapOccupiedEntryU8sUsize }
  | { readonly kind: MapEntryU8sUsizeKind.Vacant; readonly value: MapVacantEntryU8sUsize };

export const enum MapEntryVecU16UsizeKind {
  Occupied,
  Vacant,
}
export type MapEntryVecU16Usize =
  | { readonly kind: MapEntryVecU16UsizeKind.Occupied; readonly value: MapOccupiedEntryVecU16Usize }
  | { readonly kind: MapEntryVecU16UsizeKind.Vacant; readonly value: MapVacantEntryVecU16Usize };

export const enum MapEntryVecU8ResourceArrayKind {
  Occupied,
  Vacant,
}
export type MapEntryVecU8ResourceArray =
  | { readonly kind: MapEntryVecU8ResourceArrayKind.Occupied; readonly value: MapOccupiedEntryVecU8ResourceArray }
  | { readonly kind: MapEntryVecU8ResourceArrayKind.Vacant; readonly value: MapVacantEntryVecU8ResourceArray };

export const enum MapEntryVecU8ResourceTableKind {
  Occupied,
  Vacant,
}
export type MapEntryVecU8ResourceTable =
  | { readonly kind: MapEntryVecU8ResourceTableKind.Occupied; readonly value: MapOccupiedEntryVecU8ResourceTable }
  | { readonly kind: MapEntryVecU8ResourceTableKind.Vacant; readonly value: MapVacantEntryVecU8ResourceTable };

export const enum MapEntryVecU8ResultArcCacheDataUErrorCodeKind {
  Occupied,
  Vacant,
}
export type MapEntryVecU8ResultArcCacheDataUErrorCode =
  | {
      readonly kind: MapEntryVecU8ResultArcCacheDataUErrorCodeKind.Occupied;
      readonly value: MapOccupiedEntryVecU8ResultArcCacheDataUErrorCode;
    }
  | {
      readonly kind: MapEntryVecU8ResultArcCacheDataUErrorCodeKind.Vacant;
      readonly value: MapVacantEntryVecU8ResultArcCacheDataUErrorCode;
    };

export const enum MapEntryVecU8ResultArcCollationTailoringUErrorCodeKind {
  Occupied,
  Vacant,
}
export type MapEntryVecU8ResultArcCollationTailoringUErrorCode =
  | {
      readonly kind: MapEntryVecU8ResultArcCollationTailoringUErrorCodeKind.Occupied;
      readonly value: MapOccupiedEntryVecU8ResultArcCollationTailoringUErrorCode;
    }
  | {
      readonly kind: MapEntryVecU8ResultArcCollationTailoringUErrorCodeKind.Vacant;
      readonly value: MapVacantEntryVecU8ResultArcCollationTailoringUErrorCode;
    };

export const enum MapEntryVecU8ResultArcDateFormatSymbolsUErrorCodeKind {
  Occupied,
  Vacant,
}
export type MapEntryVecU8ResultArcDateFormatSymbolsUErrorCode =
  | {
      readonly kind: MapEntryVecU8ResultArcDateFormatSymbolsUErrorCodeKind.Occupied;
      readonly value: MapOccupiedEntryVecU8ResultArcDateFormatSymbolsUErrorCode;
    }
  | {
      readonly kind: MapEntryVecU8ResultArcDateFormatSymbolsUErrorCodeKind.Vacant;
      readonly value: MapVacantEntryVecU8ResultArcDateFormatSymbolsUErrorCode;
    };

export const enum MapEntryVecU8ResultArcListPatternsUErrorCodeKind {
  Occupied,
  Vacant,
}
export type MapEntryVecU8ResultArcListPatternsUErrorCode =
  | {
      readonly kind: MapEntryVecU8ResultArcListPatternsUErrorCodeKind.Occupied;
      readonly value: MapOccupiedEntryVecU8ResultArcListPatternsUErrorCode;
    }
  | {
      readonly kind: MapEntryVecU8ResultArcListPatternsUErrorCodeKind.Vacant;
      readonly value: MapVacantEntryVecU8ResultArcListPatternsUErrorCode;
    };

export const enum MapEntryVecU8ResultArcLocaleDataUErrorCodeKind {
  Occupied,
  Vacant,
}
export type MapEntryVecU8ResultArcLocaleDataUErrorCode =
  | {
      readonly kind: MapEntryVecU8ResultArcLocaleDataUErrorCodeKind.Occupied;
      readonly value: MapOccupiedEntryVecU8ResultArcLocaleDataUErrorCode;
    }
  | {
      readonly kind: MapEntryVecU8ResultArcLocaleDataUErrorCodeKind.Vacant;
      readonly value: MapVacantEntryVecU8ResultArcLocaleDataUErrorCode;
    };

export const enum MapEntryVecU8ResultArcNumberFormatUErrorCodeKind {
  Occupied,
  Vacant,
}
export type MapEntryVecU8ResultArcNumberFormatUErrorCode =
  | {
      readonly kind: MapEntryVecU8ResultArcNumberFormatUErrorCodeKind.Occupied;
      readonly value: MapOccupiedEntryVecU8ResultArcNumberFormatUErrorCode;
    }
  | {
      readonly kind: MapEntryVecU8ResultArcNumberFormatUErrorCodeKind.Vacant;
      readonly value: MapVacantEntryVecU8ResultArcNumberFormatUErrorCode;
    };

export const enum MapEntryVecU8ResultArcPluralRulesUErrorCodeKind {
  Occupied,
  Vacant,
}
export type MapEntryVecU8ResultArcPluralRulesUErrorCode =
  | {
      readonly kind: MapEntryVecU8ResultArcPluralRulesUErrorCodeKind.Occupied;
      readonly value: MapOccupiedEntryVecU8ResultArcPluralRulesUErrorCode;
    }
  | {
      readonly kind: MapEntryVecU8ResultArcPluralRulesUErrorCodeKind.Vacant;
      readonly value: MapVacantEntryVecU8ResultArcPluralRulesUErrorCode;
    };

export const enum MapEntryVecU8ResultArcSimpleNumbersUErrorCodeKind {
  Occupied,
  Vacant,
}
export type MapEntryVecU8ResultArcSimpleNumbersUErrorCode =
  | {
      readonly kind: MapEntryVecU8ResultArcSimpleNumbersUErrorCodeKind.Occupied;
      readonly value: MapOccupiedEntryVecU8ResultArcSimpleNumbersUErrorCode;
    }
  | {
      readonly kind: MapEntryVecU8ResultArcSimpleNumbersUErrorCodeKind.Vacant;
      readonly value: MapVacantEntryVecU8ResultArcSimpleNumbersUErrorCode;
    };

export const enum MapEntryVecU8ResultArcTimeZoneGenericNamesUErrorCodeKind {
  Occupied,
  Vacant,
}
export type MapEntryVecU8ResultArcTimeZoneGenericNamesUErrorCode =
  | {
      readonly kind: MapEntryVecU8ResultArcTimeZoneGenericNamesUErrorCodeKind.Occupied;
      readonly value: MapOccupiedEntryVecU8ResultArcTimeZoneGenericNamesUErrorCode;
    }
  | {
      readonly kind: MapEntryVecU8ResultArcTimeZoneGenericNamesUErrorCodeKind.Vacant;
      readonly value: MapVacantEntryVecU8ResultArcTimeZoneGenericNamesUErrorCode;
    };

export const enum MapEntryVecU8ResultArcTimeZoneNamesUErrorCodeKind {
  Occupied,
  Vacant,
}
export type MapEntryVecU8ResultArcTimeZoneNamesUErrorCode =
  | {
      readonly kind: MapEntryVecU8ResultArcTimeZoneNamesUErrorCodeKind.Occupied;
      readonly value: MapOccupiedEntryVecU8ResultArcTimeZoneNamesUErrorCode;
    }
  | {
      readonly kind: MapEntryVecU8ResultArcTimeZoneNamesUErrorCodeKind.Vacant;
      readonly value: MapVacantEntryVecU8ResultArcTimeZoneNamesUErrorCode;
    };

export const enum MapEntryVecU8ResultArcVecU16UErrorCodeKind {
  Occupied,
  Vacant,
}
export type MapEntryVecU8ResultArcVecU16UErrorCode =
  | { readonly kind: MapEntryVecU8ResultArcVecU16UErrorCodeKind.Occupied; readonly value: MapOccupiedEntryVecU8ResultArcVecU16UErrorCode }
  | { readonly kind: MapEntryVecU8ResultArcVecU16UErrorCodeKind.Vacant; readonly value: MapVacantEntryVecU8ResultArcVecU16UErrorCode };

export const enum MapEntryVecU8VecRuleKind {
  Occupied,
  Vacant,
}
export type MapEntryVecU8VecRule =
  | { readonly kind: MapEntryVecU8VecRuleKind.Occupied; readonly value: MapOccupiedEntryVecU8VecRule }
  | { readonly kind: MapEntryVecU8VecRuleKind.Vacant; readonly value: MapVacantEntryVecU8VecRule };
