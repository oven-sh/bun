// Made by tools/from-rust/bun.sh.
import { i64, u64 } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "../rust/buf.ts";
import { Vec } from "../rust/vec.ts";
import { Records } from "../rust/records.ts";
import { DynTextBuf } from "./abstract.ts";
import { ArrayVecU831, ArrayVecU89, Attribute, CachedSegments } from "./records.ts";
import type { Bcd } from "./records.ts";
import { CheckDirection, CjkBreakEngine } from "./records-2.ts";
import { FormattedStringBuilder, HourFormats, IntervalPatterns, LSTMBreakEngine } from "./records-4.ts";
import { LocalizedNumberFormatter } from "./records-5.ts";
import type { LocidStorage } from "./records-5.ts";
import { NFSubstitution } from "./records-7.ts";
import { Padder, PatternMap, PatternParts } from "./records-8.ts";
import type { Repr } from "./records-8.ts";
import { RuleCall, Rules, SimpleDateFormat, SimpleRules, Skeleton, Spacing, StringTrieBytesViewU162 } from "./records-9.ts";
import { StringTrieU8s, UcaseMapping } from "./records-10.ts";
import { ThrownUErrorCode, WordBreakEngine, WordScript, Zone } from "./records-11.ts";

export class DecNum implements Value {
  constructor(
    public isInfinite: boolean,
    readonly isNegative: boolean,
    /** Power of ten of the least significant digit. */
    readonly exponent: i32,
    /** Least significant first. Only the first `count` bytes are valid. */
    public bytes: DigitBytes,
    /** Number of digits: 0 for zero and infinity. */
    readonly count: usize,
  ) {}

  moved(): DecNum {
    return new DecNum(this.isInfinite, this.isNegative, this.exponent, this.bytes, this.count);
  }
}

export class DecimalFormat implements Value {
  constructor(
    readonly symbols: Pinned<DecimalFormatSymbols>,
    readonly properties: Inline<Pinned<DecimalFormatProperties>>,
    readonly formatter: Inline<Pinned<LocalizedNumberFormatter>>,
    readonly fastFormat: FastFormat | null,
  ) {}

  moved(): DecimalFormat {
    return new DecimalFormat(this.symbols, this.properties.copy(), this.formatter.moved(), this.fastFormat);
  }
}

export class DecimalFormatProperties implements Value {
  constructor(
    public decimalSeparatorAlwaysShown: boolean,
    public exponentSignAlwaysShown: boolean,
    public groupingSize: i32,
    public groupingUsed: boolean,
    /** The power of ten for a percent or per mille sign. */
    public magnitudeMultiplier: i32,
    public maximumFractionDigits: i32,
    public maximumIntegerDigits: i32,
    public maximumSignificantDigits: i32,
    public minimumExponentDigits: i32,
    public minimumFractionDigits: i32,
    public minimumGroupingDigits: i32,
    public minimumIntegerDigits: i32,
    public minimumSignificantDigits: i32,
    public padder: Padder | null,
    public roundingIncrement: number,
    public secondaryGroupingSize: i32,
  ) {}

  copy(): DecimalFormatProperties {
    return new DecimalFormatProperties(
      this.decimalSeparatorAlwaysShown,
      this.exponentSignAlwaysShown,
      this.groupingSize,
      this.groupingUsed,
      this.magnitudeMultiplier,
      this.maximumFractionDigits,
      this.maximumIntegerDigits,
      this.maximumSignificantDigits,
      this.minimumExponentDigits,
      this.minimumFractionDigits,
      this.minimumGroupingDigits,
      this.minimumIntegerDigits,
      this.minimumSignificantDigits,
      this.padder,
      this.roundingIncrement,
      this.secondaryGroupingSize,
    );
  }
}

export class DecimalFormatSymbols implements Value {
  constructor(
    readonly symbols: Inline<Lasting<Repr[]>, 13>,
    readonly digits: Inline<Lasting<u32[]>, 10>,
    readonly locale: LocidStorage,
    /** "latn" unless the numbering system of the locale has ten digits. */
    readonly numberingSystem: Inline<Pinned<ArrayVecU89>>,
    public currencyPattern: Pinned<Vec<u16>> | null,
    readonly beforeCurrency: Inline<Pinned<Spacing>>,
    readonly afterCurrency: Inline<Pinned<Spacing>>,
  ) {}

  moved(): DecimalFormatSymbols {
    return new DecimalFormatSymbols(
      this.symbols.slice(),
      this.digits.slice(),
      this.locale,
      this.numberingSystem.copy(),
      this.currencyPattern,
      this.beforeCurrency.moved(),
      this.afterCurrency.moved(),
    );
  }
}

/** The parts of a text such as "12.5e-3". */
export class DecimalLiteral implements Value {
  constructor(
    readonly integer: Bytes,
    readonly fraction: Bytes,
    /** Clamped to ±`u32::MAX`. */
    readonly exponent: i64,
  ) {}
}

/** The digits have no leading or trailing zeros. Sums of magnitudes wrap. */
export class DecimalQuantity implements Value {
  constructor(
    /** Power of ten of the least significant digit: -2 for 3.14. */
    public scale: i32,
    /** Number of digits. */
    public precision: i32,
    public flags: u8,
    /** The digits come from the fast conversion of `orig_double`; about 14 are reliable. Rounding clears this flag. */
    public isApproximate: boolean,
    public origDouble: number,
    /** Change in magnitude relative to `orig_double`. */
    public origDelta: i32,
    /** Minimum number of integer digits. */
    public lReqPos: i32,
    /** Magnitude of the last required trailing zero. */
    public rReqPos: i32,
    /** Power of ten that the notation has factored out: 3 for "1K" and "1E3". */
    public exponent: i32,
    public bcd: Bcd,
  ) {}

  become(this: Pinned<DecimalQuantity>, other: DecimalQuantity): void {
    this.scale = other.scale;
    this.precision = other.precision;
    this.flags = other.flags;
    this.isApproximate = other.isApproximate;
    this.origDouble = other.origDouble;
    this.origDelta = other.origDelta;
    this.lReqPos = other.lReqPos;
    this.rReqPos = other.rReqPos;
    this.exponent = other.exponent;
    this.bcd = other.bcd;
  }

  moved(): DecimalQuantity {
    return new DecimalQuantity(
      this.scale,
      this.precision,
      this.flags,
      this.isApproximate,
      this.origDouble,
      this.origDelta,
      this.lReqPos,
      this.rReqPos,
      this.exponent,
      this.bcd,
    );
  }
}

export class Decomposed implements Value {
  constructor(
    /** The direction matters: from the middle of a run of marks the two directions find different segments. */
    readonly isBackward: boolean,
    readonly start: usize,
    readonly limit: usize,
  ) {}
}

/** The kind of text that `decompose` appends for a code point. */
export const enum DecompositionKindKind {
  /** A code point and its combining class. */
  Single,
  Hangul,
  /** Index of the mapping's first unit in `extra_data`. */
  Mapping,
}
export type DecompositionKind =
  | { readonly kind: DecompositionKindKind.Single; readonly first: u32; readonly second: u8 }
  | { readonly kind: DecompositionKindKind.Hangul; readonly value: u32 }
  | { readonly kind: DecompositionKindKind.Mapping; readonly value: usize };

/** What precedes the colon of a rule. */
export class Descriptor implements Value {
  constructor(
    readonly baseValue: i64,
    readonly divisor: u64,
    /** The middle character of `x.x`, `0.x` and `x.0`, or 0. */
    readonly decimalPoint: u16,
  ) {}
}

/** A position in the text, at the start of a character. */
export class DictbeCursor implements Value {
  constructor(
    public text: Lasting<u16[]>,
    public index: i32,
  ) {}
}

/** The boundaries that the engines found in one rule-based segment. `BreakCache` fetches them one at a time. */
export class DictionaryCache implements Value {
  constructor(
    /** Empty, or increasing from the start to the end of the segment. */
    readonly breaks: Inline<Pinned<Vec<i32>>>,
    /** Index in `breaks` of the boundary that was returned last. */
    public positionInCache: usize | null,
    public firstRuleStatusIndex: u16,
    public innerRuleStatusIndex: u16,
    public lastRuleStatusIndex: u16,
  ) {}

  moved(): DictionaryCache {
    return new DictionaryCache(
      this.breaks.moved(),
      this.positionInCache,
      this.firstRuleStatusIndex,
      this.innerRuleStatusIndex,
      this.lastRuleStatusIndex,
    );
  }
}

export const enum DictionaryMatcherKind {
  UChars,
  Bytes,
}
export type DictionaryMatcher =
  | { readonly kind: DictionaryMatcherKind.UChars; readonly value: StringTrieBytesViewU162 }
  | { readonly kind: DictionaryMatcherKind.Bytes; readonly trie: StringTrieU8s; readonly transformConstant: i32; readonly offset: i32 };

/** Storage for one digit per byte. It may be longer than the number. */
export const enum DigitBytesKind {
  Inline,
  Heap,
}
export type DigitBytes =
  { readonly kind: DigitBytesKind.Inline; readonly value: Bytes } | { readonly kind: DigitBytesKind.Heap; readonly value: Pinned<Buf> };

export class Digits implements Value {
  constructor(
    readonly min: i16,
    readonly max: i16,
  ) {}
}

/** The role of a character in the dot-above conditions of SpecialCasing.txt. */
export const enum DotType {
  NoDot,
  SoftDotted,
  /** cc=230 */
  Above,
  OtherAccent,
}

export class DtitvfmtFields implements Value {
  constructor(
    /** Has the single-date pattern and the calendar that each call clones. */
    readonly dateFormat: Inline<Pinned<SimpleDateFormat>>,
    readonly patterns: Inline<Pinned<IntervalPatterns>>,
    /** The error of an invalid pattern is reported when formatting. */
    readonly fallback: PatternParts | ThrownUErrorCode,
  ) {}
}

export class DtptngenEntry implements Value {
  constructor(
    readonly skeleton: Inline<Pinned<Skeleton>>,
    readonly pattern: Inline<Pinned<Vec<u16>>>,
    /** The skeleton is a key of `availableFormats`, not derived from the pattern. */
    public skeletonWasSpecified: boolean,
  ) {}
}

/** `UDateTimePatternField` */
export const enum DtptngenField {
  Era,
  Year,
  Quarter,
  Month,
  WeekOfYear,
  WeekOfMonth,
  Weekday,
  DayOfYear,
  DayOfWeekInMonth,
  Day,
  DayPeriod,
  Hour,
  Minute,
  Second,
  FractionalSecond,
  Zone,
}

export class DtptngenFields implements Value {
  constructor(
    readonly patterns: Inline<Pinned<PatternMap>>,
    /** {0} is the pattern so far, {1} the pattern of the field, {2} the name of the field. */
    readonly appendItemFormats: Inline<Lasting<Pinned<Vec<u16>>[]>, 16>,
    /** Indexed by `UDateTimePGDisplayWidth`. The wide name is the name in an append item. */
    readonly fieldDisplayNames: Inline<Lasting<[Pinned<Vec<u16>>, Pinned<Vec<u16>>, Pinned<Vec<u16>>][]>, 16>,
    /** Indexed by style, `UDAT_FULL` to `UDAT_SHORT`. {0} is the time, {1} the date. */
    readonly dateTimeFormats: Inline<Lasting<Pinned<Vec<u16>>[]>, 4>,
    readonly decimal: Inline<Pinned<Vec<u16>>>,
    public hourFormats: HourFormats,
    /** `RARE_FIELDS` unless data can come from files. */
    readonly skippedFields: u16,
  ) {}
}

/** The array that is compared along with the letters when skeletons are matched. */
export const enum DtptngenMatchKind {
  Lengths,
  BaseLengths,
  Kinds,
}

export const enum EngineKind {
  Words,
  ChineseJapanese,
  Korean,
  Lstm,
}
export type Engine =
  | { readonly kind: EngineKind.Words; readonly value: Pinned<WordBreakEngine> }
  | { readonly kind: EngineKind.ChineseJapanese; readonly value: CjkBreakEngine }
  | { readonly kind: EngineKind.Korean; readonly value: CjkBreakEngine }
  | { readonly kind: EngineKind.Lstm; readonly first: WordScript; readonly second: Pinned<LSTMBreakEngine> };

export class EraRules implements Value {
  constructor(
    readonly own: Pinned<Eras>,
    /** The chain of inherited eras, nearest first. They apply to dates before the eras of `own`. */
    readonly inherited: Pinned<Records<Eras>>,
  ) {}
}

export class Eras implements Value {
  constructor(
    readonly calType: Inline<Pinned<ArrayVecU831>>,
    /** By era code, with `NO_ERA` in gaps. The last element is never `NO_ERA`. */
    readonly starts: Inline<Pinned<Vec<i32>>>,
    public minEra: usize,
  ) {}

  moved(): Eras {
    return new Eras(this.calType.copy(), this.starts.moved(), this.minEra);
  }

  become(this: Pinned<Eras>, other: Eras): void {
    this.calType.become(other.calType);
    this.starts.become(other.starts);
    this.minEra = other.minEra;
  }
}

export const enum EstimateLengthState {
  Base,
  FirstQuote,
  InsideQuote,
  AfterQuote,
}

/** A flag word, a slot per bit set in its low byte, and the full mappings, whose lengths are the last slot's nibbles. */
export class Exception implements Value {
  constructor(
    readonly word: u16,
    /** Index of the first slot. */
    readonly slots: usize,
  ) {}
}

export class Exceptions implements Value {
  constructor(
    /** Abbreviations with an inner period ("Ph.D."), and all others that have the same prefix. */
    readonly forwards: Inline<Pinned<Vec<[Pinned<Vec<u16>>, FilteredbrkMatchKind]>>>,
    /** The remaining abbreviations and the prefixes of `forwards`, reversed: ".srM", ".hP". */
    readonly backwards: Inline<Pinned<Vec<[Pinned<Vec<u16>>, FilteredbrkMatchKind]>>>,
    /** Without them it makes no difference whether code units or code points are matched. */
    readonly hasSurrogates: boolean,
  ) {}
}

/** What rules have that are not simple: they look ahead, or their rows or their trie have 16 bits. */
export class Extras implements Value {
  constructor(
    readonly trie16: FastTrieU162 | null,
    readonly lookAheadResultsSize: u32,
  ) {}
}

export class Factor implements Value {
  constructor(
    public num: number,
    public den: number,
    public offset: number,
    /** Exponent of each entry of `CONSTANTS`, kept apart so that constants cancel exactly. Wraps on overflow. */
    readonly exponents: Inline<Lasting<i32[]>, 15>,
  ) {}

  moved(): Factor {
    return new Factor(this.num, this.den, this.offset, this.exponents.slice());
  }
}

export const enum FastCharKind {
  /** The index of the mini CE in the table. */
  Index,
  /** The mini CE of a character outside the table. */
  Other,
}
export type FastChar =
  { readonly kind: FastCharKind.Index; readonly value: usize } | { readonly kind: FastCharKind.Other; readonly value: u32 };

/** Formats an integer for patterns such as "0" and "#,##0" without building a formatter. */
export class FastFormat implements Value {
  constructor(
    readonly zero: u16,
    /** 0 if grouping is off. */
    readonly groupingSeparator: u16,
    readonly minusSign: u16,
    readonly minInt: u8,
    readonly maxInt: u8,
  ) {}
}

/** A `Mapping` with precomputed tables and masks for mapping strings. */
export class FastMapping implements Value {
  constructor(
    readonly mapping: UcaseMapping,
    readonly latin: Lasting<i8[]>,
    /** A character maps to itself if its `Props` has none of these bits. */
    readonly mayChange: u16,
    /** `Kind::flags` and the bit of the full mappings slot. */
    readonly flags: u16,
  ) {}
}

/** A trie of type `UCPTRIE_TYPE_FAST` with values of type `T`. */
export class FastTrieU162 implements Value {
  constructor(
    readonly index: Bytes,
    readonly data: Bytes,
    /** The value from `high_start` on. */
    readonly highValue: [u16],
    readonly errorValue: [u16],
    readonly highStart: u32,
  ) {}
}

/** A trie of type `UCPTRIE_TYPE_FAST` with values of type `T`. */
export class FastTrieU81 implements Value {
  constructor(
    readonly index: Bytes,
    readonly data: Bytes,
    /** The value from `high_start` on. */
    readonly highValue: [u8],
    readonly errorValue: [u8],
    readonly highStart: u32,
  ) {}
}

/** Text that is checked for FCD incrementally and normalized where it fails. */
export class FcdUtf16Text implements Value {
  constructor(
    readonly raw: Lasting<u16[]>,
    /** True if `start`, `pos` and `limit` index `normalized` instead of `raw`. */
    public inNormalized: boolean,
    public start: usize,
    public pos: usize,
    public limit: usize,
    public segmentStart: usize,
    public segmentLimit: usize,
    /** The normalized segment. It is in `short` until a segment does not fit there. */
    readonly normalized: Inline<Pinned<Vec<u16>>>,
    readonly short: Inline<Lasting<u16[]>, 27>,
    public shortLength: usize,
    public cache: Pinned<CachedSegments> | null,
    public check_: CheckDirection,
  ) {}
}

/** Collects the non-empty fields. */
export class FieldPositionIteratorHandler implements Value {
  constructor(
    readonly attributes: Inline<Pinned<Vec<Attribute>>>,
    readonly category: i32,
  ) {}
}

export class FieldType implements Value {
  constructor(
    readonly field: DtptngenField,
    readonly minLength: u8,
    /** Distances are measured on this number. Positive for a numeric field. */
    readonly kind: i16,
  ) {}
}

export const enum FilteredbrkMatchKind {
  /** The prefix of an abbreviation, up to and including its first period. */
  Partial,
  Whole,
}

/** Matches input against a sorted list, one code unit at a time. */
export class FilteredbrkMatcher implements Value {
  constructor(
    /** The entries that start with the `length` code units consumed so far. */
    public entries: Lasting<[Pinned<Vec<u16>>, FilteredbrkMatchKind][]>,
    public length: usize,
  ) {}
}

/** The rules that apply from the start of `start_year` on. */
export class FinalZone implements Value {
  constructor(
    readonly rules: SimpleRules,
    readonly startYear: i32,
    readonly start: number,
  ) {}
}

/** The plural operands of an unformatted `f64`. */
export class FixedDecimal implements Value {
  constructor(
    readonly source: number,
    readonly intValue: i64,
    readonly fractionDigitCount: i32,
    readonly fractionDigits: i64,
  ) {}
}

/** An unsigned number: `digits [. digits] [exponent_mark [sign] decimal digits]` */
export class FloatLiteral implements Value {
  constructor(
    readonly integer: Bytes,
    readonly fraction: Bytes,
    /** Saturates at 10^17. */
    readonly exponent: i64,
  ) {}
}

export const enum Form {
  /** Normalizes case, separators and keyword order. Keeps a POSIX code page and variant. */
  Name,
  /** `Name` without the keywords. */
  BaseName,
  /** `Name` without the code page, with the POSIX variant converted and `CANONICALIZE_MAP` applied. */
  Canonical,
}

/** Inserts the rule text, then the second substitution, then the first. Errors and plural parts make the order visible. */
export class FormatState implements Value {
  constructor(
    readonly rules: Pinned<Rules>,
    readonly formats: Pinned<Formats>,
    /** The text up to the end of the last insertion. */
    readonly text: DynTextBuf,
    /** The rest of the text in reverse order, so that an insertion does not move it. */
    readonly tail: Inline<Pinned<Vec<u16>>>,
    /** The first substitutions of the rules whose second substitution is in progress. */
    readonly pending: Inline<Pinned<Vec<[RuleCall, NFSubstitution]>>>,
    public work: u32,
    /** Stops all further substitutions, and is not reported. */
    public hasFailed: boolean,
    public isOverBudget: boolean,
  ) {}
}

/** The formats that the rules use. Each counts its calls. */
export class Formats implements Value {
  constructor(
    readonly decimal: Inline<Pinned<Vec<Pinned<DecimalFormat>>>>,
    /** Of all plural parts. */
    public plural: Pinned<DecimalFormat> | null,
  ) {}
}

/** `spans`: category, field, start, limit */
export class Formatted implements Value {
  constructor(
    readonly text: string,
    readonly spans: Pinned<Vec<i32>>,
  ) {}
}

export class FormattedDateInterval implements Value {
  constructor(
    /** Includes the terminating NUL. */
    readonly string_: Inline<Pinned<Vec<u16>>>,
    readonly fields: Inline<Pinned<Vec<Attribute>>>,
  ) {}

  moved(): FormattedDateInterval {
    return new FormattedDateInterval(this.string_.moved(), this.fields.moved());
  }
}

export class FormattedList implements Value {
  constructor(
    readonly string_: Inline<Pinned<FormattedStringBuilder>>,
    /** Start and limit of each item that is not empty. */
    readonly elements: Inline<Pinned<Vec<i32>>>,
  ) {}

  moved(): FormattedList {
    return new FormattedList(this.string_.moved(), this.elements.moved());
  }
}
