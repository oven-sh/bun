// Made by tools/from-rust/bun.sh.
import { i64, u64 } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "../rust/buf.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { AlgorithmicRange, Caches } from "./records.ts";
import { FcdUtf16Text } from "./records-3.ts";
import type { DictionaryMatcher } from "./records-3.ts";
import { FormattedStringBuilder, HashtableBytesViewU162s7, ImmutablePatternModifier } from "./records-4.ts";
import { LeapMonthPatterns, List } from "./records-5.ts";
import { MaybeStackU64408 } from "./records-6.ts";
import { Message, MessagepatternPart, Normalizer2 } from "./records-7.ts";
import type { NumberFormat } from "./records-7.ts";
import { PatternParts, PluralRules, PowerOfTen } from "./records-8.ts";
import type { Repr } from "./records-8.ts";
import { SimpleNumbers, SkippedMarks } from "./records-9.ts";
import type { SpacingSet } from "./records-9.ts";
import { Subtag11, Subtag3, TimeRuleType, UTrie2 } from "./records-10.ts";
import { ThrownUErrorCode, UnitsComplexconverterPart, WidthsDtfmtsymName, WidthsDtfmtsymNames10, WidthsList } from "./records-11.ts";
import type { UnsafeSet } from "./records-11.ts";

export class CalendarNames implements Value {
  constructor(
    /** Each ends with NUL and can be empty. */
    readonly values: Pinned<Buf>,
    readonly current: usize,
  ) {}

  withCurrent(value: usize): CalendarNames {
    "use inline";
    return new CalendarNames(this.values, value);
  }
}

export const enum CalendarType {
  Gregorian,
  Japanese,
  Buddhist,
  Roc,
  Persian,
  IslamicCivil,
  Islamic,
  Hebrew,
  Chinese,
  Indian,
  Coptic,
  Ethiopic,
  EthiopicAmeteAlem,
  Iso8601,
  Dangi,
  IslamicUmalqura,
  IslamicTbla,
  IslamicRgsa,
}

export const enum CapContextUsage {
  Language,
  Script,
  Territory,
  KeyValue,
  /** No such name is returned alone. */
  KeyOrVariant,
}

export class Case implements Value {
  constructor(
    /** A keyword or "=2". */
    readonly selector: Lasting<u16[]>,
    /** The number of "=2". */
    readonly value: number | null,
    readonly message: Message,
  ) {}
}

/** The languages with special case mappings. */
export const enum CaseLocale {
  Root,
  /** Also Azerbaijani */
  Turkish,
  Lithuanian,
  Greek,
  Dutch,
  /** Eastern Armenian. Only `to_full_title_in_context` knows it. */
  Armenian,
}

/** One of the cases is "other". */
export class Cases implements Value {
  constructor(
    public text: Lasting<u16[]>,
    public parts: Lasting<MessagepatternPart[]>,
  ) {}
}

/** A cursor over the CEs fetched for the primary level. It yields `NO_CE`, which ends every level, past the end. */
export class CeCursor implements Value {
  constructor(
    public iter: Lasting<u64[]>,
    public index: usize,
  ) {}
}

/** The names that are stored are in groups of 32 lines, which consist of letters and of token numbers. */
export class CharNames implements Value {
  constructor(
    readonly tokenCount: u16,
    /** Extends to the end of the item, because a two-byte token number is not checked against `token_count`. */
    readonly tokens: Bytes,
    readonly tokenStrings: Bytes,
    /** For each group the upper bits of its code points, and the two halves of its offset in `group_strings`. */
    readonly groups: Bytes,
    readonly groupStrings: Bytes,
    readonly ranges: Inline<Pinned<Vec<AlgorithmicRange>>>,
  ) {}
}

/** The position of a string in a `CharStrings`. */
export class CharstrSpan implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
  ) {}
}

export const enum CheckDirection {
  /** `segment_start..pos` has passed the check. `limit` is the end of the input. */
  Forward,
  /** `pos..segment_limit` has passed the check. `start` is 0. */
  Backward,
  /** `segment_start..segment_limit` has passed the check and equals `start..limit`, or it was normalized. */
  InSegment,
}

/** A buffer that stores as many units as fit, and counts all units. */
export class CheckedArraySinkU16 implements Value {
  constructor(
    public buffer: Lasting<u16[]>,
    public length: usize,
  ) {}
}

/** A buffer that stores as many units as fit, and counts all units. */
export class CheckedArraySinkU8 implements Value {
  constructor(
    readonly buffer: Bytes,
    readonly length: usize,
  ) {}

  withLength(value: usize): CheckedArraySinkU8 {
    "use inline";
    return new CheckedArraySinkU8(this.buffer, value);
  }
}

/** Where `populate_preceding` resumes a forward run from `start` through text without a safe point (a run of flags). */
export class Checkpoints implements Value {
  constructor(
    public start: [i32, u16],
    /** At least `CACHE_SIZE` boundaries apart, and before any dictionary character. */
    readonly points: Inline<Pinned<Vec<[i32, u16]>>>,
  ) {}

  become(this: Pinned<Checkpoints>, other: Checkpoints): void {
    this.start = other.start;
    this.points.become(other.points);
  }
}

export class ChnsecalSetting implements Value {
  constructor(
    /** Returns the GMT offset of the astronomer's zone, or `None` if the zone rejects the time. */
    readonly zoneOffset: (a: number) => i32 | null,
    readonly caches: Pinned<Caches>,
    readonly newMoons: Lasting<[i32, i32][]>,
    readonly earlyTerms: Lasting<i32[]>,
  ) {}
}

/** For Chinese and Japanese, or for Korean. */
export class CjkBreakEngine implements Value {
  constructor(
    readonly dictionary: DictionaryMatcher,
    readonly nfkc: Normalizer2,
  ) {}
}

export const enum Code11Kind {
  Short,
  /** In `LikelySubtags::strings`. */
  Long,
}
export type Code11 =
  { readonly kind: Code11Kind.Short; readonly value: Pinned<Subtag11> } | { readonly kind: Code11Kind.Long; readonly value: CharstrSpan };

export const enum Code3Kind {
  Short,
  /** In `LikelySubtags::strings`. */
  Long,
}
export type Code3 =
  { readonly kind: Code3Kind.Short; readonly value: Pinned<Subtag3> } | { readonly kind: Code3Kind.Long; readonly value: CharstrSpan };

export class CodePoints implements Value {
  constructor(readonly value: Lasting<u16[]>) {}

  withValue(value: Lasting<u16[]>): CodePoints {
    "use inline";
    return new CodePoints(value);
  }
}

export class CollationData implements Value {
  constructor(
    public trie: UTrie2,
    /** Index 0 has the CE32 of U+0000. */
    public ce32s: Bytes,
    public ces: Bytes,
    /** Prefix and suffix tables: the default CE32 in two units, then a trie. */
    public contexts: Bytes,
    /** The root data. `None` in the root data itself. */
    readonly base: Pinned<CollationData> | null,
    public jamoCe32s: Bytes,
    public numericPrimary: u32,
    public unsafeBackwardSet: UnsafeSet,
    public fastLatinTable: Bytes,
    public numScripts: i32,
    /** Maps each script, then 16 special reorder codes, to an index in `script_starts`, or 0. */
    public scriptsIndex: Bytes,
    /** The upper 16 bits of the first primary weight of each group. The first and last ranges are never reordered. */
    public scriptStarts: Bytes,
  ) {}
}

/** Every call must pass the same data. An invalid CE32 is `U_INTERNAL_PROGRAM_ERROR`. */
export class CollationIteratorFcdUtf16Text implements Value {
  constructor(
    readonly ces: Inline<Pinned<MaybeStackU64408>>,
    /** Index of the CE that `next_ce` returns next. */
    public cesIndex: usize,
    public skipped: Pinned<SkippedMarks> | null,
    readonly isNumeric: boolean,
    /** Last, to allow the unsizing coercion to `dyn Text`. */
    readonly text: Inline<Pinned<FcdUtf16Text>>,
  ) {}
}

export class CollationSettings implements Value {
  constructor(
    /** The attribute bits. Only the low 16 bits are used. */
    public options: i32,
    public variableTop: u32,
    /** Maps each primary lead byte to its reordered value, or to 0 if a range limit splits the lead byte. */
    public reorderTable: Bytes | null,
    /** The limit of the last entry of `reorder_ranges`, or 0 if there is none. */
    public minHighNoReorder: u32,
    /** Pairs of a primary limit (upper 16 bits) and a lead byte offset, starting at the first split lead byte. */
    readonly reorderRanges: Inline<Pinned<Vec<u32>>>,
    public reorderCodeCount: usize,
    /** The options for fast Latin comparison, or a negative value if it is disabled. */
    public fastLatinOptions: i32,
    readonly fastLatinPrimaries: Lasting<u16[]>,
  ) {}
}

export class CollationTailoring implements Value {
  constructor(
    public data: Pinned<CollationData>,
    readonly settings: Pinned<CollationSettings>,
    readonly reorderCodes: Bytes,
    readonly ucaVersion: u16,
  ) {}
}

/** The inline buffer of a `MaybeStack`. Only `FEW` of the `N` items are initialized until more are needed. */
export const enum CollationiteratorSlotsU64408Kind {
  Few,
  All,
}
export type CollationiteratorSlotsU64408 =
  | { readonly kind: CollationiteratorSlotsU64408Kind.Few; readonly value: Lasting<u64[]> }
  | { readonly kind: CollationiteratorSlotsU64408Kind.All; readonly value: Lasting<u64[]> };

/** The inline buffer of a `MaybeStack`. Only `FEW` of the `N` items are initialized until more are needed. */
export const enum CollationiteratorSlotsU84040Kind {
  Few,
  All,
}
export type CollationiteratorSlotsU84040 =
  | { readonly kind: CollationiteratorSlotsU84040Kind.Few; readonly value: Bytes }
  | { readonly kind: CollationiteratorSlotsU84040Kind.All; readonly value: Bytes };

export class CompactData implements Value {
  constructor(
    readonly byMagnitude: Inline<Lasting<Pinned<PowerOfTen>[]>, 20>,
    /** UTF-16 strings as the bytes of a `U16s`. */
    readonly patterns: Inline<Pinned<Vec<Bytes>>>,
    public largestMagnitude: usize,
    public isEmpty: boolean,
  ) {}

  moved(): CompactData {
    return new CompactData(this.byMagnitude.map(x => pinned(x.copy())).slice(), this.patterns.moved(), this.largestMagnitude, this.isEmpty);
  }
}

/** Scales and rounds a number, and supplies its compact pattern as the middle modifier. */
export class CompactHandler implements Value {
  constructor(
    readonly rules: Pinned<PluralRules>,
    readonly data: Inline<Pinned<CompactData>>,
    readonly mayLackPattern: boolean,
    /** Parallel to `data.patterns` after `precompute_all_modifiers`, empty before. */
    readonly precomputed: Inline<Pinned<Vec<ImmutablePatternModifier>>>,
  ) {}
}

export class ComplexUnitsConverter implements Value {
  constructor(
    /** The parts with integer values, in descending order of size. */
    readonly integerParts: Inline<Pinned<Vec<UnitsComplexconverterPart>>>,
    /** The only part that can have a fraction. */
    readonly smallest: UnitsComplexconverterPart,
  ) {}
}

export const enum Complexity {
  Single,
  Compound,
  /** "foot-and-inch" */
  Mixed,
}

/** The affixes of a number pattern, with the symbols filled in. */
export class ConstantMultiFieldModifier implements Value {
  constructor(
    readonly prefix: Inline<Pinned<FormattedStringBuilder>>,
    readonly suffix: Inline<Pinned<FormattedStringBuilder>>,
    /** Whether the pattern has no number body, so that the affixes replace the number. */
    public overwrite: boolean,
    public afterPrefix: CurrencySpacing | null,
    public beforeSuffix: CurrencySpacing | null,
  ) {}
}

export class ConstrainedFieldPosition implements Value {
  constructor(
    public context: i64,
    public field: i32,
    public start: i32,
    public limit: i32,
    public category: i32,
    /** Whether only fields of `category` match. */
    public isConstrained: boolean,
  ) {}
}

/** The character `text[start..limit]` and the text around it. */
export class Context implements Value {
  constructor(
    public text: Lasting<u16[]>,
    public start: usize,
    public limit: usize,
  ) {}
}

export class ContextsList implements Value {
  constructor(
    readonly format: List,
    readonly standalone: List,
  ) {}
}

export class ContextsWidthsDtfmtsymName implements Value {
  constructor(
    readonly format: WidthsDtfmtsymName,
    readonly standalone: WidthsDtfmtsymName,
  ) {}
}

export class ContextsWidthsList implements Value {
  constructor(
    readonly format: WidthsList,
    readonly standalone: WidthsList,
  ) {}
}

/** A pattern for the last item, which may depend on the text of the item. */
export class ContextualPattern implements Value {
  unused: u8 = 0;

  constructor(
    readonly default_: PatternParts,
    readonly contextual: [(a: Lasting<u16[]>) => boolean, PatternParts] | null,
  ) {}

  moved(): ContextualPattern {
    return new ContextualPattern(this.default_, this.contextual);
  }
}

/** The result of contraction matching. */
export class Contraction implements Value {
  constructor(
    readonly ce32: u32,
    /** True if marks were skipped and none were pending before. Their CEs follow those of `ce32`. */
    readonly isFirstToSkip: boolean,
  ) {}
}

export const enum CowCStrKind {
  Borrowed,
  Owned,
}
export type CowCStr =
  { readonly kind: CowCStrKind.Borrowed; readonly value: Bytes } | { readonly kind: CowCStrKind.Owned; readonly value: Bytes };

export const enum CowU16sKind {
  Borrowed,
  Owned,
}
export type CowU16s =
  | { readonly kind: CowU16sKind.Borrowed; readonly value: Lasting<u16[]> }
  | { readonly kind: CowU16sKind.Owned; readonly value: Pinned<Vec<u16>> };

export const enum CowU32sKind {
  Borrowed,
  Owned,
}
export type CowU32s =
  | { readonly kind: CowU32sKind.Borrowed; readonly value: Lasting<u32[]> }
  | { readonly kind: CowU32sKind.Owned; readonly value: Pinned<Vec<u32>> };

export const enum CowU8sKind {
  Borrowed,
  Owned,
}
export type CowU8s =
  { readonly kind: CowU8sKind.Borrowed; readonly value: Bytes } | { readonly kind: CowU8sKind.Owned; readonly value: Pinned<Buf> };

export const enum CurrencyNameKind {
  Name,
  /** The argument itself: the data have no name. */
  IsoCode,
}
export type CurrencyName =
  | { readonly kind: CurrencyNameKind.Name; readonly value: Bytes }
  | { readonly kind: CurrencyNameKind.IsoCode; readonly value: Lasting<u16[]> };

/** The text to insert between a currency symbol and a number whose adjacent character is in `set`. */
export class CurrencySpacing implements Value {
  constructor(
    readonly set: SpacingSet,
    readonly text: Repr,
  ) {}
}

export class CurrentRange implements Value {
  constructor(
    public start: u32,
    public value: u32,
    readonly enumRange: (a: u32, b: u32, c: u32) => boolean,
  ) {}
}

/** The definition of a period, with one bit for each of the hours 0 to 24. */
export class Cutoffs implements Value {
  constructor(
    public before: u32,
    public from: u32,
    public at: u32,
  ) {}

  moved(): Cutoffs {
    return new Cutoffs(this.before, this.from, this.at);
  }
}

/** The change from the Julian to the Gregorian rules. */
export class Cutover implements Value {
  constructor(
    readonly julianDay: i32,
    readonly year: i32,
  ) {}
}

/** Detects an infinite number that cycles through rule sets (Brent's algorithm). */
export class CycleDetector implements Value {
  constructor(
    readonly steps: u32,
    /** The index of a visited rule set, and whether the number was negative. */
    readonly saved: [u32, boolean] | null,
  ) {}
}

export class DateFormatSymbols implements Value {
  constructor(
    /** Ranges of `units`. */
    readonly names: Inline<Pinned<Vec<[u32, u32]>>>,
    readonly units: Inline<Pinned<Vec<u16>>>,
    readonly eras: WidthsList,
    readonly months: ContextsWidthsList,
    /** Each list begins with Sunday. */
    readonly weekdays: ContextsWidthsList,
    readonly amPm: WidthsList,
    readonly dayPeriods: Inline<Pinned<WidthsDtfmtsymNames10>>,
    readonly leapMonthPatterns: LeapMonthPatterns | null,
    readonly yearNames: List,
    readonly shortWeekdays: ContextsList,
    readonly quarters: ContextsWidthsList,
    readonly dayOfMonthNames: DayOfMonthNames,
  ) {}

  moved(): DateFormatSymbols {
    return new DateFormatSymbols(
      this.names.moved(),
      this.units.moved(),
      this.eras,
      this.months,
      this.weekdays,
      this.amPm,
      this.dayPeriods.moved(),
      this.leapMonthPatterns,
      this.yearNames,
      this.shortWeekdays,
      this.quarters,
      this.dayOfMonthNames,
    );
  }
}

export class DateIntervalInfo implements Value {
  constructor(
    /** Contains "{0}" for the earlier date of the interval and "{1}" for the later date. */
    readonly fallbackPattern: Pinned<Vec<u16>>,
    /** The order for patterns without a "latestFirst:" or "earliestFirst:" prefix. */
    readonly laterDateFirst: boolean,
    /** The order of iteration breaks ties in `best_skeleton`. */
    readonly patterns: Pinned<HashtableBytesViewU162s7>,
  ) {}
}

/** Receives the table of a calendar type from the locale's bundle, then from each parent bundle. */
export class DateIntervalSink implements Value {
  constructor(
    readonly patterns: Inline<Pinned<HashtableBytesViewU162s7>>,
    /** Scratch buffer for the current key as UTF-16. */
    readonly skeleton: Inline<Pinned<Vec<u16>>>,
    public nextCalendarType: Bytes | null,
  ) {}
}

export const enum DateNumberFormatKind {
  Decimal,
  /** Rules, or the format of a single field. */
  Other,
}
export type DateNumberFormat =
  | { readonly kind: DateNumberFormatKind.Decimal; readonly value: Pinned<SimpleNumbers> }
  | { readonly kind: DateNumberFormatKind.Other; readonly value: NumberFormat };

/** The fallback patterns for two times on the same day: a single date and a time range. */
export class DatePlusTimeRange implements Value {
  constructor(
    readonly datePattern: Pinned<Vec<u16>>,
    readonly timePattern: Pinned<Vec<u16>>,
    /** The error of an invalid pattern is reported when formatting. */
    readonly dateTimeFormat: PatternParts | ThrownUErrorCode,
  ) {}
}

export const enum DateRuleType {
  /** March 11. */
  Dom,
  /** The second Sunday in March. */
  Dow,
  /** The first Sunday on or after March 8. */
  DowGeqDom,
  /** The last Sunday on or before March 14. */
  DowLeqDom,
}

export class DateTimeRule implements Value {
  constructor(
    readonly dateType: DateRuleType,
    readonly month: i8,
    /** The day of the month. For `Dow` the week of the month, counted from the end if negative. */
    readonly day: i8,
    readonly dayOfWeek: i8,
    readonly millis: i32,
    readonly timeType: TimeRuleType,
  ) {}
}

/** Names for the pattern field `ddd`. An empty name is an absent name. */
export class DayOfMonthNames implements Value {
  constructor(
    /** Patterns with `{0}` for the number, indexed by ordinal plural form. */
    readonly ordinal: List,
    /** Indexed by day, 1 to 32. */
    readonly cardinal: List,
  ) {}
}

export class DayPeriodRules implements Value {
  constructor(
    public hasNoon: boolean,
    readonly dayPeriodForHour: Inline<Lasting<(u8 | null)[]>, 24>,
  ) {}

  copy(): DayPeriodRules {
    return new DayPeriodRules(this.hasNoon, this.dayPeriodForHour.slice());
  }
}

export const enum DcfmtsymSymbol {
  DecimalSeparator,
  GroupingSeparator,
  MonetarySeparator,
  MonetaryGroupingSeparator,
  PercentSign,
  MinusSign,
  PlusSign,
  ApproximatelySign,
  Exponential,
  Infinity,
  NaN,
  PerMilleSign,
  ExponentMultiplication,
}
