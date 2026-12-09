// Made by tools/from-rust/bun.sh.
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "../rust/buf.ts";
import { Vec } from "../rust/vec.ts";
import { Records } from "../rust/records.ts";
import { ArrayVecFormattedvalImplSpan2, BestPatterns, CacheData, CacheKey, Calendar } from "./records.ts";
import {
  CharstrSpan,
  CollationTailoring,
  ConstantMultiFieldModifier,
  DateFormatSymbols,
  DateIntervalInfo,
  DatePlusTimeRange,
  DayPeriodRules,
} from "./records-2.ts";
import type { Code11, Code3 } from "./records-2.ts";
import { DtitvfmtFields, Extras, FieldPositionIteratorHandler } from "./records-3.ts";
import { ListPatterns, LocaleData } from "./records-5.ts";
import type { LocidStorage } from "./records-5.ts";
import { Matrix } from "./records-6.ts";
import { MetaZonePeriod, NameMap } from "./records-7.ts";
import type { NumberFormat } from "./records-7.ts";
import { Places, PluralRules, ResourceArray, ResourceTable, ResourceValue } from "./records-8.ts";
import { Rule, SimpleNumbers } from "./records-9.ts";
import {
  Subtag11,
  Subtag3,
  Subtag8,
  TimeZoneGenericNames,
  TimeZoneNames,
  UResourceBundle,
  UResourceDataEntry,
  UhashSlots,
} from "./records-10.ts";
import { ThrownUErrorCode, Weights } from "./records-11.ts";

/** Ignores all changes after the first failure. */
export class FormattedStringBuilder implements Value {
  constructor(
    public storage: FormattedStringBuilderStorage,
    /** Index of the first code unit. `zero + length` does not exceed the capacity. */
    public zero: usize,
    public length: usize,
    public outcome: true | ThrownUErrorCode,
  ) {}

  moved(): FormattedStringBuilder {
    return new FormattedStringBuilder(this.storage, this.zero, this.length, this.outcome);
  }
}

/** The code units and their fields. The first array has one extra element, which only ever holds a NUL. */
export const enum FormattedStringBuilderStorageKind {
  Inline,
  Heap,
}
export type FormattedStringBuilderStorage =
  | { readonly kind: FormattedStringBuilderStorageKind.Inline; readonly first: Lasting<u16[]>; readonly second: Bytes }
  | { readonly kind: FormattedStringBuilderStorageKind.Heap; readonly first: Pinned<Vec<u16>>; readonly second: Pinned<Buf> };

export class FormattedValueStringBuilderImpl implements Value {
  constructor(
    readonly string_: Inline<Pinned<FormattedStringBuilder>>,
    /** The field reported for a whole number in addition to its parts, or `UNDEFINED_FIELD` for none. */
    readonly numericField: u8,
    /** The index of a span is its field. */
    readonly spans: Inline<Pinned<ArrayVecFormattedvalImplSpan2>>,
  ) {}

  moved(): FormattedValueStringBuilderImpl {
    return new FormattedValueStringBuilderImpl(this.string_.moved(), this.numericField, this.spans.copy());
  }
}

export class FormattedvalImplSpan implements Value {
  constructor(
    readonly start: usize,
    readonly length: usize,
  ) {}
}

export const enum FoundKind {
  /** The entry, or the target of its `%%ALIAS`. */
  Cached,
  New,
  /** The file is missing or malformed, and has no placeholder. */
  Missing,
}
export type Found =
  | { readonly kind: FoundKind.Cached; readonly value: Pinned<UResourceDataEntry> }
  | { readonly kind: FoundKind.New; readonly value: Pinned<UResourceDataEntry> }
  | { readonly kind: FoundKind.Missing };

/** The state of an iterator whose rules are not simple. */
export class General implements Value {
  constructor(
    readonly extras: Extras,
    /** The position of the `/` of each look-ahead rule, or -1. */
    readonly lookAheadMatches: Inline<Pinned<Vec<i32>>>,
    /** A match that starts here keeps `look_ahead_matches`. */
    public lastEnd: i32,
    /** Set if a look-ahead rule is completed without a position. */
    public missedLookAhead: boolean,
  ) {}
}

export class GregoFields implements Value {
  constructor(
    readonly year: i32,
    readonly month: i8,
    readonly dom: i8,
    readonly dow: i8,
    readonly doy: i16,
    /** Milliseconds in the day. */
    readonly mid: i32,
  ) {}
}

export class Grouper implements Value {
  constructor(
    /** -1: no grouping. -2: from the pattern of the locale. -4: like -2, but 3 if the pattern has no separator. */
    readonly grouping1: i16,
    readonly grouping2: i16,
    /** -2: from the locale. -3: from the locale, but at least 2. */
    readonly minGrouping: i16,
  ) {}
}

/** The sizes of the last group and of the others, and the minimum of digits before the first separator. */
export class Grouping implements Value {
  constructor(
    readonly primary: i32,
    readonly secondary: i32,
    readonly minGrouping: i32,
  ) {}
}

export class HashMapCacheKeyUResourceDataEntry implements Value {
  constructor(
    readonly places: Inline<Pinned<Places>>,
    readonly keys: Inline<Pinned<Vec<CacheKey>>>,
    readonly values: Inline<Pinned<Vec<Pinned<UResourceDataEntry>>>>,
  ) {}
}

export class HashMapI32DayPeriodRules implements Value {
  constructor(
    readonly places: Pinned<Places>,
    readonly keys: Pinned<Vec<i32>>,
    readonly values: Pinned<Vec<Pinned<DayPeriodRules>>>,
  ) {}
}

export class HashMapI32Unit implements Value {
  constructor(
    readonly places: Pinned<Places>,
    readonly keys: Pinned<Vec<i32>>,
    readonly values: Pinned<Vec<true>>,
  ) {}
}

export class HashMapOptionU8s2Bool implements Value {
  constructor(
    readonly places: Inline<Pinned<Places>>,
    readonly keys: Inline<Pinned<Vec<[u8 | null, u8 | null]>>>,
    readonly values: Inline<Pinned<Vec<boolean>>>,
  ) {}
}

export class HashMapPtrUResourceDataEntryAndU32AndU32ResourceValue implements Value {
  constructor(
    readonly places: Pinned<Places>,
    readonly keys: Pinned<Vec<[Pinned<UResourceDataEntry> | null, u32, u32]>>,
    readonly values: Pinned<Vec<ResourceValue>>,
  ) {}
}

export class HashMapSubtag11Code11 implements Value {
  constructor(
    readonly places: Pinned<Places>,
    readonly keys: Pinned<Records<Subtag11>>,
    readonly values: Pinned<Vec<Code11>>,
  ) {}
}

export class HashMapSubtag3Code3 implements Value {
  constructor(
    readonly places: Pinned<Places>,
    readonly keys: Pinned<Records<Subtag3>>,
    readonly values: Pinned<Vec<Code3>>,
  ) {}
}

export class HashMapSubtag8Unit implements Value {
  constructor(
    readonly places: Pinned<Places>,
    readonly keys: Pinned<Records<Subtag8>>,
    readonly values: Pinned<Vec<true>>,
  ) {}
}

export class HashMapU16sAndOptionU16sAndBoolVecU16 implements Value {
  constructor(
    readonly places: Pinned<Places>,
    readonly keys: Pinned<Vec<[Lasting<u16[]>, [Lasting<u16[]>, boolean] | null]>>,
    readonly values: Pinned<Vec<Pinned<Vec<u16>>>>,
  ) {}
}

export class HashMapU16sMetaZonePeriods implements Value {
  constructor(
    readonly places: Inline<Pinned<Places>>,
    readonly keys: Inline<Pinned<Vec<Lasting<u16[]>>>>,
    readonly values: Inline<Pinned<Vec<Lasting<MetaZonePeriod[]>>>>,
  ) {}
}

export class HashMapU16sOptionBytesViewU162s7 implements Value {
  constructor(
    readonly places: Inline<Pinned<Places>>,
    readonly keys: Inline<Pinned<Vec<Lasting<u16[]>>>>,
    readonly values: Inline<Pinned<Vec<Lasting<(Bytes | null)[]>>>>,
  ) {}

  moved(): HashMapU16sOptionBytesViewU162s7 {
    return new HashMapU16sOptionBytesViewU162s7(this.places.moved(), this.keys.moved(), this.values.moved());
  }
}

export class HashMapU16sOptionU16s implements Value {
  constructor(
    readonly places: Inline<Pinned<Places>>,
    readonly keys: Inline<Pinned<Vec<Lasting<u16[]>>>>,
    readonly values: Inline<Pinned<Vec<Lasting<u16[]> | null>>>,
  ) {}
}

export class HashMapU8sCharstrSpan implements Value {
  constructor(
    readonly places: Pinned<Places>,
    readonly keys: Pinned<Vec<Bytes>>,
    readonly values: Pinned<Vec<CharstrSpan>>,
  ) {}
}

export class HashMapU8sLocale implements Value {
  constructor(
    readonly places: Inline<Pinned<Places>>,
    readonly keys: Inline<Pinned<Vec<Bytes>>>,
    readonly values: Inline<Pinned<Vec<LocidStorage>>>,
  ) {}
}

export class HashMapU8sOptionDayPeriodRules implements Value {
  constructor(
    readonly places: Pinned<Places>,
    readonly keys: Pinned<Vec<Bytes>>,
    readonly values: Pinned<Vec<Pinned<DayPeriodRules> | null>>,
  ) {}
}

export class HashMapU8sU32 implements Value {
  constructor(
    readonly places: Pinned<Places>,
    readonly keys: Pinned<Vec<Bytes>>,
    readonly values: Pinned<Vec<u32>>,
  ) {}
}

export class HashMapU8sU8s implements Value {
  constructor(
    readonly places: Inline<Pinned<Places>>,
    readonly keys: Inline<Pinned<Vec<Bytes>>>,
    readonly values: Inline<Pinned<Vec<Bytes>>>,
  ) {}
}

export class HashMapU8sUnit implements Value {
  constructor(
    readonly places: Pinned<Places>,
    readonly keys: Pinned<Vec<Bytes>>,
    readonly values: Pinned<Vec<true>>,
  ) {}
}

export class HashMapU8sUsize implements Value {
  constructor(
    readonly places: Pinned<Places>,
    readonly keys: Pinned<Vec<Bytes>>,
    readonly values: Pinned<Vec<usize>>,
  ) {}
}

export class HashMapVecU16Usize implements Value {
  constructor(
    readonly places: Pinned<Places>,
    readonly keys: Pinned<Vec<Pinned<Vec<u16>>>>,
    readonly values: Pinned<Vec<usize>>,
  ) {}
}

export class HashMapVecU8ResourceArray implements Value {
  constructor(
    readonly places: Pinned<Places>,
    readonly keys: Pinned<Vec<Pinned<Buf>>>,
    readonly values: Pinned<Vec<ResourceArray>>,
  ) {}
}

export class HashMapVecU8ResourceTable implements Value {
  constructor(
    readonly places: Pinned<Places>,
    readonly keys: Pinned<Vec<Pinned<Buf>>>,
    readonly values: Pinned<Vec<Pinned<ResourceTable>>>,
  ) {}
}

export class HashMapVecU8ResultArcCacheDataUErrorCode implements Value {
  constructor(
    readonly places: Pinned<Places>,
    readonly keys: Pinned<Vec<Pinned<Buf>>>,
    readonly values: Pinned<Vec<Pinned<CacheData> | ThrownUErrorCode>>,
  ) {}
}

export class HashMapVecU8ResultArcCollationTailoringUErrorCode implements Value {
  constructor(
    readonly places: Pinned<Places>,
    readonly keys: Pinned<Vec<Pinned<Buf>>>,
    readonly values: Pinned<Vec<Pinned<CollationTailoring> | ThrownUErrorCode>>,
  ) {}
}

export class HashMapVecU8ResultArcDateFormatSymbolsUErrorCode implements Value {
  constructor(
    readonly places: Pinned<Places>,
    readonly keys: Pinned<Vec<Pinned<Buf>>>,
    readonly values: Pinned<Vec<Pinned<DateFormatSymbols> | ThrownUErrorCode>>,
  ) {}
}

export class HashMapVecU8ResultArcListPatternsUErrorCode implements Value {
  constructor(
    readonly places: Pinned<Places>,
    readonly keys: Pinned<Vec<Pinned<Buf>>>,
    readonly values: Pinned<Vec<Pinned<ListPatterns> | ThrownUErrorCode>>,
  ) {}
}

export class HashMapVecU8ResultArcLocaleDataUErrorCode implements Value {
  constructor(
    readonly places: Pinned<Places>,
    readonly keys: Pinned<Vec<Pinned<Buf>>>,
    readonly values: Pinned<Vec<Pinned<LocaleData> | ThrownUErrorCode>>,
  ) {}
}

export class HashMapVecU8ResultArcNumberFormatUErrorCode implements Value {
  constructor(
    readonly places: Inline<Pinned<Places>>,
    readonly keys: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly values: Inline<Pinned<Vec<NumberFormat | ThrownUErrorCode>>>,
  ) {}
}

export class HashMapVecU8ResultArcPluralRulesUErrorCode implements Value {
  constructor(
    readonly places: Pinned<Places>,
    readonly keys: Pinned<Vec<Pinned<Buf>>>,
    readonly values: Pinned<Vec<Pinned<PluralRules> | ThrownUErrorCode>>,
  ) {}
}

export class HashMapVecU8ResultArcSimpleNumbersUErrorCode implements Value {
  constructor(
    readonly places: Pinned<Places>,
    readonly keys: Pinned<Vec<Pinned<Buf>>>,
    readonly values: Pinned<Vec<Pinned<SimpleNumbers> | ThrownUErrorCode>>,
  ) {}
}

export class HashMapVecU8ResultArcTimeZoneGenericNamesUErrorCode implements Value {
  constructor(
    readonly places: Pinned<Places>,
    readonly keys: Pinned<Vec<Pinned<Buf>>>,
    readonly values: Pinned<Vec<Pinned<TimeZoneGenericNames> | ThrownUErrorCode>>,
  ) {}
}

export class HashMapVecU8ResultArcTimeZoneNamesUErrorCode implements Value {
  constructor(
    readonly places: Pinned<Places>,
    readonly keys: Pinned<Vec<Pinned<Buf>>>,
    readonly values: Pinned<Vec<Pinned<TimeZoneNames> | ThrownUErrorCode>>,
  ) {}
}

export class HashMapVecU8ResultArcVecU16UErrorCode implements Value {
  constructor(
    readonly places: Pinned<Places>,
    readonly keys: Pinned<Vec<Pinned<Buf>>>,
    readonly values: Pinned<Vec<Pinned<Vec<u16>> | ThrownUErrorCode>>,
  ) {}
}

export class HashMapVecU8VecRule implements Value {
  constructor(
    readonly places: Inline<Pinned<Places>>,
    readonly keys: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly values: Inline<Pinned<Vec<Pinned<Vec<Rule>>>>>,
  ) {}
}

/** A map from strings. ICU4C: hash.h, Hashtable */
export class HashtableBytesViewU162s7 implements Value {
  constructor(
    readonly entries: Inline<Pinned<Vec<[Pinned<Vec<u16>>, Lasting<Bytes[]>]>>>,
    readonly slots: Inline<Pinned<UhashSlots>>,
  ) {}
}

export class History implements Value {
  constructor(
    /** The times in seconds. Indexes run through the three slices in this order. A pair has the high word first. */
    public pre32: Bytes,
    readonly times32: Bytes,
    readonly post32: Bytes,
    /** The raw offset and the DST savings of each type, in seconds. Type 0 applies before the first transition. */
    readonly typeOffsets: Bytes,
    /** The type of each transition. Its length is the number of transitions. */
    readonly typeMap: Bytes,
  ) {}

  moved(): History {
    return new History(this.pre32, this.times32, this.post32, this.typeOffsets, this.typeMap);
  }
}

/** A value of `timeData`: "h", "hB", ... */
export class HourFormat implements Value {
  constructor(
    readonly hour: u8,
    /** `a` if the format has no day period letter. */
    readonly dayPeriod: u8,
  ) {}
}

export class HourFormats implements Value {
  constructor(
    /** The replacement for `j`. */
    readonly preferred: u8,
    /** The replacement for `C`: the first allowed format, or `None` if it is unknown. */
    readonly allowed: HourFormat | null,
  ) {}

  withPreferred(value: u8): HourFormats {
    "use inline";
    return new HourFormats(value, this.allowed);
  }
}

/** The data after the header. */
export class Image implements Value {
  constructor(
    readonly bytes: Bytes,
    readonly indexes: Bytes,
  ) {}
}

/** The modifiers of a pattern for each signum and plural form. */
export class ImmutablePatternModifier implements Value {
  constructor(
    /** Empty unless the pattern needs plurals. */
    readonly zeroToMany: Pinned<Vec<Lasting<Pinned<ConstantMultiFieldModifier>[]>>>,
    readonly other: Lasting<Pinned<ConstantMultiFieldModifier>[]>,
  ) {}
}

/** What `find_in_parents` finds. */
export class Inherited implements Value {
  constructor(
    readonly item: ResourceValue,
    /** See `keeps_places`. */
    readonly key: Bytes | null,
    /** The target of the last alias on the way to the item. */
    readonly helper: Pinned<UResourceBundle> | null,
  ) {}
}

/** The calendar fields that select an interval pattern, from the largest to the smallest. */
export const enum IntervalField {
  Era,
  Year,
  Month,
  Date,
  AmPm,
  Hour,
  Minute,
  Second,
  Millisecond,
}

/** The pattern for two dates whose largest difference is in one field. */
export const enum IntervalPatternKind {
  /** Both dates are formatted with the single-date pattern. */
  None,
  /** Both dates are formatted with this pattern. */
  Fallback,
  /** `pattern[..split]` is for the first date, the rest, which may be empty, for the second. */
  Parts,
}
export type IntervalPattern =
  | { readonly kind: IntervalPatternKind.None }
  | { readonly kind: IntervalPatternKind.Fallback; readonly value: Pinned<Vec<u16>> }
  | {
      readonly kind: IntervalPatternKind.Parts;
      readonly pattern: Pinned<Vec<u16>>;
      readonly split: usize;
      readonly laterDateFirst: boolean;
    };

export class IntervalPatterns implements Value {
  constructor(
    readonly byField: Inline<Lasting<IntervalPattern[]>, 9>,
    public datePlusTimeRange: DatePlusTimeRange | null,
  ) {}

  moved(): IntervalPatterns {
    return new IntervalPatterns(this.byField.slice(), this.datePlusTimeRange);
  }
}

export class IntervalPatternsBuilder implements Value {
  constructor(
    readonly info: DateIntervalInfo,
    readonly best: Pinned<BestPatterns>,
    readonly skeleton: Lasting<u16[]>,
    readonly patterns: Inline<Pinned<IntervalPatterns>>,
  ) {}
}

/** The state of one formatting call. The fields of the calendars are computed. */
export class IntervalWriter implements Value {
  constructor(
    readonly formatter: Pinned<DtitvfmtFields>,
    readonly from: Pinned<Calendar>,
    readonly to: Pinned<Calendar>,
    readonly text: Inline<Pinned<Vec<u16>>>,
    readonly handler: Inline<Pinned<FieldPositionIteratorHandler>>,
  ) {}
}

/** The forms of an offset such as "-0800". */
export class IsoStyle implements Value {
  constructor(
    readonly hasColons: boolean,
    readonly hasZForZero: boolean,
    readonly omitsZeroMinutes: boolean,
    readonly ignoresSeconds: boolean,
  ) {}
}

/** A string as the enumeration stores it. */
export const enum ItemKind {
  Chars,
  UChars,
  Resource,
}
export type Item =
  | { readonly kind: ItemKind.Chars; readonly value: Bytes }
  | { readonly kind: ItemKind.UChars; readonly value: Lasting<u16[]> }
  | { readonly kind: ItemKind.Resource; readonly value: Bytes };

/** The items of a table or an array and their number. The view extends to the end of the bundle. */
export const enum ItemsKind {
  Strings16,
  Resources,
}
export type Items =
  | { readonly kind: ItemsKind.Strings16; readonly first: Bytes; readonly second: usize }
  | { readonly kind: ItemsKind.Resources; readonly first: Bytes; readonly second: usize };

export class KeyTypeData implements Value {
  constructor(
    readonly keys: Pinned<NameMap>,
    /** The types of each entry of `keys`. */
    readonly types: Pinned<Records<NameMap>>,
  ) {}
}

/** The collation types of a locale, with the default type first. */
export class KeywordValues implements Value {
  constructor(
    public default_: Bytes | null,
    readonly others: Inline<Pinned<Vec<Bytes>>>,
    public next: usize,
  ) {}

  moved(): KeywordValues {
    return new KeywordValues(this.default_, this.others.moved(), this.next);
  }
}

export class LSTMBreakEngine implements Value {
  constructor(
    /** Maps each token of the model, as UTF-16 bytes in the data, to its row of `embedding`. */
    readonly dict: HashMapU8sUsize,
    /** Whether a token is a grapheme cluster or a code point. */
    readonly embedsClusters: boolean,
    readonly hunits: usize,
    readonly embedding: Matrix,
    readonly forward: Inline<Pinned<Weights>>,
    readonly backward: Inline<Pinned<Weights>>,
    readonly outputW: Matrix,
    readonly outputB: Matrix,
  ) {}
}

/** What an iterator knows about engines. ICU4C: rbbi.cpp, RuleBasedBreakIterator::getLanguageBreakEngine */
export class LanguageBreakEngines implements Value {
  constructor(
    /** The script of the last character without an engine. It stays without, even if another iterator loads the engine. */
    public unhandled: i32 | null,
    public findsClusters: boolean,
  ) {}

  moved(): LanguageBreakEngines {
    return new LanguageBreakEngines(this.unhandled, this.findsClusters);
  }
}
