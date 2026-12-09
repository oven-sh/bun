// Made by tools/from-rust/bun.sh.
import { i64, u64 } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "../rust/buf.ts";
import { Vec } from "../rust/vec.ts";
import { Records } from "../rust/records.ts";
import { DynTextBuf } from "./abstract.ts";
import { BinaryHeapReverseU32, BreakCache, Calendar } from "./records.ts";
import {
  CollationSettings,
  CollationTailoring,
  ConstantMultiFieldModifier,
  CycleDetector,
  DateFormatSymbols,
  DateTimeRule,
} from "./records-2.ts";
import type { CowCStr, DateNumberFormat } from "./records-2.ts";
import { DecimalFormatSymbols, DictionaryCache, Digits, Formats } from "./records-3.ts";
import { General, LanguageBreakEngines } from "./records-4.ts";
import type { LocidStorage } from "./records-5.ts";
import { Mark } from "./records-6.ts";
import { NFRule, NFRuleSet, NumberWriter } from "./records-7.ts";
import { PluralForm, RBBIData, Relation } from "./records-8.ts";
import type { RbnfNumber } from "./records-8.ts";
import { Subtag24, TimeZoneFormat, UnicodeSet } from "./records-10.ts";

export const enum RoundingKind {
  Unlimited,
  Fraction,
  Significant,
  FractionSignificant,
  /** Rounds to a multiple of `mantissa` * 10^`magnitude`. */
  Increment,
  /** The digits of a currency are out of range, so every number fails. */
  OutOfBounds,
}
export type Rounding =
  | { readonly kind: RoundingKind.Unlimited }
  | { readonly kind: RoundingKind.Fraction; readonly value: Digits }
  | { readonly kind: RoundingKind.Significant; readonly value: Digits }
  | { readonly kind: RoundingKind.FractionSignificant; readonly fraction: Digits; readonly significant: Digits; readonly relaxed: boolean }
  | { readonly kind: RoundingKind.Increment; readonly mantissa: [u32, u32]; readonly magnitude: i16; readonly minFraction: i16 }
  | { readonly kind: RoundingKind.OutOfBounds };

export class RoundingImpl implements Value {
  constructor(
    /** `None` once the number is rounded. */
    public rounding: Rounding | null,
    public mode: RoundingMode,
    public hideZerosIfWhole: boolean,
  ) {}

  copy(): RoundingImpl {
    return new RoundingImpl(this.rounding, this.mode, this.hideZerosIfWhole);
  }
}

export const enum RoundingMode {
  Ceiling,
  Floor,
  Down,
  Up,
  HalfEven,
  HalfDown,
  HalfUp,
  HalfCeiling,
  HalfFloor,
}

export class Row implements Value {
  constructor(
    readonly state: usize,
    /** `row_offset(state)` */
    readonly offset: usize,
    readonly accepting: usize,
    readonly lookAhead: usize,
    readonly tagsIndex: u16,
  ) {}
}

export class Rule implements Value {
  constructor(
    /** `Other` for a custom keyword. */
    readonly form: PluralForm,
    /** Owned if it is custom. */
    readonly keyword: CowCStr,
    /** Adjacent relations are joined by "and", or by "or" where `followed_by_or` is set. */
    readonly condition: Pinned<Vec<Pinned<Relation>>>,
  ) {}
}

export class RuleBasedBreakIterator implements Value {
  constructor(
    readonly segmenter: Inline<Pinned<Segmenter>>,
    readonly breakCache: BreakCache,
  ) {}

  moved(): RuleBasedBreakIterator {
    return new RuleBasedBreakIterator(this.segmenter.moved(), this.breakCache);
  }
}

export class RuleBasedCollator implements Value {
  constructor(
    public settings: Pinned<CollationSettings>,
    readonly tailoring: Pinned<CollationTailoring>,
  ) {}

  moved(): RuleBasedCollator {
    return new RuleBasedCollator(this.settings, this.tailoring);
  }
}

export class RuleBasedNumberFormat implements Value {
  constructor(
    readonly rules: Pinned<Rules>,
    readonly formats: Pinned<Formats>,
  ) {}
}

export class RuleCall implements Value {
  constructor(
    readonly rule: Pinned<NFRule>,
    readonly number: RbnfNumber,
    /** Can be negative if a substitution is inside a plural part. */
    readonly pos: i64,
    readonly cycle: CycleDetector,
    readonly recursionCount: i32,
  ) {}
}

export class RuleCharacterIterator implements Value {
  constructor(
    readonly text: Lasting<u16[]>,
    readonly pos: usize,
  ) {}

  withPos(value: usize): RuleCharacterIterator {
    "use inline";
    return new RuleCharacterIterator(this.text, value);
  }
}

export class RuleParser implements Value {
  constructor(
    readonly locale: LocidStorage,
    readonly symbols: Pinned<DecimalFormatSymbols>,
    /** The names and indexes of all rule sets, sorted. */
    readonly names: Inline<Pinned<Vec<[Lasting<u16[]>, usize]>>>,
    /** Indexed by rule set. True if a fractional part that has been parsed so far targets the rule set. */
    readonly isFractionRuleSet: Inline<Pinned<Vec<boolean>>>,
    readonly defaultRuleSet: usize,
    readonly formats: Inline<Pinned<Formats>>,
  ) {}
}

export class Rules implements Value {
  constructor(
    readonly ruleSets: Inline<Pinned<Records<NFRuleSet>>>,
    readonly defaultRuleSet: usize,
    readonly defaultInfinityRule: Inline<Pinned<NFRule>>,
    readonly defaultNanRule: Inline<Pinned<NFRule>>,
  ) {}
}

/** A cursor over the subtags of a tag. */
export class Scanner implements Value {
  constructor(
    public subtags: Lasting<Bytes[]>,
    /** The start of the next subtag; the length of the tag plus one after the last one. */
    public next: usize,
  ) {}
}

export class ScientificHandler implements Value {
  constructor(
    /** The exponent is a multiple of this, or with `require_min_int` this is the number of integer digits. */
    readonly engineeringInterval: i8,
    readonly requireMinInt: boolean,
    readonly minExponentDigits: i16,
    readonly alwaysShowsSign: boolean,
  ) {}
}

/** Appends an exponent such as "E-5". */
export class ScientificModifier implements Value {
  constructor(
    readonly exponent: i32,
    readonly handler: ScientificHandler,
    readonly symbols: Pinned<DecimalFormatSymbols>,
  ) {}
}

/** A match of the forward rules. It fits in a register. */
export class Segment implements Value {
  constructor(
    readonly end: i32,
    readonly ruleStatusIndex: u16,
    readonly hasDictionaryCharacters: boolean,
  ) {}
}

/** What `BreakCache` calls to find boundaries. */
export class Segmenter implements Value {
  constructor(
    readonly data: Inline<Pinned<RBBIData>>,
    public general: Pinned<General> | null,
    readonly dictionaryCache: Inline<Pinned<DictionaryCache>>,
    readonly languageBreakEngines: Inline<Pinned<LanguageBreakEngines>>,
    /** `BreakCache` takes the flag and discards its contents. */
    public allocFailedInSegment: boolean,
  ) {}

  moved(): Segmenter {
    return new Segmenter(
      this.data.copy(),
      this.general,
      this.dictionaryCache.moved(),
      this.languageBreakEngines.moved(),
      this.allocFailedInSegment,
    );
  }
}

/** Determines which tokens must be separated by white space from the preceding token. */
export const enum SeparationRuleKind {
  Unconstrained,
  /** A literal `:` must be separated. */
  AfterOpenBracket,
  AfterEscape,
}
export type SeparationRule =
  | { readonly kind: SeparationRuleKind.Unconstrained }
  | { readonly kind: SeparationRuleKind.AfterOpenBracket }
  | { readonly kind: SeparationRuleKind.AfterEscape; readonly isLead: boolean; readonly radix: u32 };

/** A set whose closing bracket has not been parsed yet. */
export class SetFrame implements Value {
  constructor(
    public isComplement: boolean,
    readonly result: Inline<Pinned<UnicodeSet>>,
    /** Combines `result` with the next nested set. */
    public operation: (a: Pinned<UnicodeSet>, b: Pinned<UnicodeSet>) => void,
  ) {}

  moved(): SetFrame {
    return new SetFrame(this.isComplement, this.result.moved(), this.operation);
  }

  become(this: Pinned<SetFrame>, other: SetFrame): void {
    this.isComplement = other.isComplement;
    this.result.become(other.result);
    this.operation = other.operation;
  }
}

/** A calendar to which C has a pointer. `const` functions compute on a copy and publish it, so threads can share it. */
export class SharedCalendar implements Value {
  constructor(
    readonly base: Inline<Pinned<Calendar>>,
    public timed: Pinned<Calendar> | null,
    public complete: Pinned<Calendar> | null,
  ) {}

  moved(): SharedCalendar {
    return new SharedCalendar(this.base.moved(), this.timed, this.complete);
  }
}

/** The last `CACHE_SIZE` boundaries of a forward run. */
export class SideBuffer {
  constructor(
    readonly positions: Inline<Lasting<i32[]>, 128>,
    readonly statuses: Inline<Lasting<u16[]>, 128>,
    public pushed: usize,
  ) {}
}

export const enum SignDisplay {
  Auto,
  Always,
  Never,
  ExceptZero,
  Negative,
}

export const enum Signum {
  Neg,
  NegZero,
  PosZero,
  Pos,
}

export class SimpleDateFormat implements Value {
  constructor(
    /** Cloned for each call with a `UDate`. C can modify it through the pointer from `udat_getCalendar`. */
    readonly calendar: Inline<Pinned<SharedCalendar>>,
    readonly pattern: Inline<Pinned<Vec<u16>>>,
    /** `pattern` is empty, because an allocation has failed while it was applied. */
    readonly patternIsLost: boolean,
    /** Such a format only tells its pattern, because the data can name numbering systems for the fields of a style. */
    public isFromStyles: boolean,
    readonly locale: LocidStorage,
    readonly symbols: Pinned<DateFormatSymbols>,
    readonly numberFormat: DateNumberFormat,
    /** Writes 元 for the first year of a Japanese era. */
    public japaneseYearFormat: DateNumberFormat | null,
    public timeZoneFormat: Pinned<TimeZoneFormat> | null,
  ) {}

  moved(): SimpleDateFormat {
    return new SimpleDateFormat(
      this.calendar.moved(),
      this.pattern.moved(),
      this.patternIsLost,
      this.isFromStyles,
      this.locale,
      this.symbols,
      this.numberFormat,
      this.japaneseYearFormat,
      this.timeZoneFormat,
    );
  }
}

export class SimpleFormatter implements Value {
  constructor(
    /** The highest argument number + 1, then argument numbers and length-prefixed text segments. Empty means `[0]`. */
    readonly compiledPattern: Inline<Pinned<Vec<u16>>>,
  ) {}

  moved(): SimpleFormatter {
    return new SimpleFormatter(this.compiledPattern.moved());
  }
}

/** The text before and after the argument of a pattern such as "{0} meters". */
export class SimpleModifier implements Value {
  constructor(
    readonly formatter: Pinned<SimpleFormatter>,
    readonly field: u8,
    readonly prefixLength: u16,
    readonly suffixLength: u16,
  ) {}
}

export class SimpleNumberFormatter implements Value {
  constructor(
    readonly writer: NumberWriter,
    public modifiers: Lasting<Pinned<ConstantMultiFieldModifier>[]>,
  ) {}

  moved(): SimpleNumberFormatter {
    return new SimpleNumberFormatter(this.writer, this.modifiers);
  }
}

export class SimpleNumbers implements Value {
  constructor(
    readonly formatter: Inline<Pinned<SimpleNumberFormatter>>,
    /** The digit zero, if the ten digits are consecutive code units and non-negative numbers have no affixes. */
    readonly zero: u16 | null,
  ) {}
}

export class SimpleRules implements Value {
  constructor(
    readonly rawOffset: i32,
    readonly dstSavings: i32,
    readonly startAndEnd: [DateTimeRule, DateTimeRule] | null,
  ) {}
}

/** A key of `convertUnits`, such as "gram" or "nautical-mile". */
export class SimpleUnit implements Value {
  constructor(
    readonly id: Bytes,
    readonly index: u32,
    /** Index of the base unit in `unitQuantities`. */
    readonly category: u32,
  ) {}
}

export const enum SimpleformatterPartKind {
  Argument,
  Text,
}
export type SimpleformatterPart =
  | { readonly kind: SimpleformatterPartKind.Argument; readonly value: usize }
  | { readonly kind: SimpleformatterPartKind.Text; readonly value: Lasting<u16[]> };

/** A simple unit with prefix and power, such as "square-kilometer". */
export class SingleUnitImpl implements Value {
  constructor(
    readonly simpleUnit: SimpleUnit,
    readonly unitPrefix: i32,
    readonly dimensionality: i32,
  ) {}

  withDimensionality(value: i32): SingleUnitImpl {
    "use inline";
    return new SingleUnitImpl(this.simpleUnit, this.unitPrefix, value);
  }
}

export const enum SingleUnitOrConstantKind {
  SingleUnit,
  ConstantDenominator,
}
export type SingleUnitOrConstant =
  | { readonly kind: SingleUnitOrConstantKind.SingleUnit; readonly unit: SingleUnitImpl; readonly sawAnd: boolean }
  | { readonly kind: SingleUnitOrConstantKind.ConstantDenominator; readonly value: u64 };

export const enum SinkState {
  Buffer,
  Heap,
  Bogus,
}

/** All arrays have 0 for an absent field. */
export class Skeleton implements Value {
  constructor(
    readonly letters: Inline<Bytes, 16>,
    /** Truncated to `i8`. */
    readonly lengths: Inline<Lasting<i16[]>, 16>,
    readonly baseLengths: Inline<Lasting<i16[]>, 16>,
    /** `FieldType::kind`, plus the length for a numeric field. */
    readonly kinds: Inline<Lasting<i16[]>, 16>,
    /** The fields whose kind is not 0. */
    public fields: u16,
    public addedDefaultDayPeriod: boolean,
  ) {}

  copy(): Skeleton {
    return new Skeleton(
      this.letters.slice(),
      this.lengths.slice(),
      this.baseLengths.slice(),
      this.kinds.slice(),
      this.fields,
      this.addedDefaultDayPeriod,
    );
  }
}

/** The difference between the argument and the result of `best_skeleton`. */
export const enum SkeletonDifference {
  None,
  Width,
  Fields,
}

/** The date and time letters of a skeleton, as given and normalized for the lookup in `intervalFormats`. */
export class SkeletonParts implements Value {
  constructor(
    readonly date: Pinned<Vec<u16>>,
    readonly normalizedDate: Pinned<Vec<u16>>,
    readonly time: Pinned<Vec<u16>>,
    readonly normalizedTime: Pinned<Vec<u16>>,
  ) {}
}

/** A run of marks from which matches are unlinked. A lookup tests only the first unblocked mark of each code point. */
export class SkippedMarks implements Value {
  constructor(
    /** In text order. */
    readonly marks: Inline<Pinned<Vec<Mark>>>,
    /** `first..ahead` are the pending skipped marks; `ahead..` are cached marks after the text position. */
    public first: usize,
    public ahead: usize,
    /** Index of the next mark to read. `pos - ahead` code points have been read from the text if `pos > ahead`. */
    public pos: usize,
    /** Index of the last linked mark. */
    public last: u32,
    /** The buffer that `Mark::end` indexes for `ahead..`. `None` invalidates these marks. */
    public buffer: [usize, usize] | null,
    /** True if the run ends after the last cached mark. */
    public isComplete: boolean,
    /** Sorted by code point: min-heaps of the unblocked marks before `indexed`. Stale entries are dropped lazily. */
    readonly unblocked: Inline<Pinned<Vec<[u32, Pinned<BinaryHeapReverseU32>]>>>,
    public indexed: usize,
    /** Marks that `first_match` has tested one by one since the last lookup in `unblocked`. */
    public tested: usize,
  ) {}
}

export class Slot implements Value {
  constructor(
    /** The hash code with `OCCUPIED` set, or 0 if empty. */
    readonly code: u32,
    readonly entry: u32,
  ) {}
}

/** A `CharString` with inline storage. */
export class SmallChars implements Value {
  constructor(
    readonly inline: Inline<Bytes, 64>,
    /** The text is in `heap` if `len` exceeds the size of `inline`. */
    public len: usize,
    readonly heap: Inline<Pinned<Buf>>,
  ) {}

  moved(): SmallChars {
    return new SmallChars(this.inline.slice(), this.len, this.heap.moved());
  }

  become(this: Pinned<SmallChars>, other: SmallChars): void {
    this.inline.set(other.inline);
    this.len = other.len;
    this.heap.become(other.heap);
  }
}

export const enum SmpdtfmtPatternItemKind {
  /** An unquoted ASCII letter and its repeat count. */
  Field,
  Literal,
}
export type SmpdtfmtPatternItem =
  | { readonly kind: SmpdtfmtPatternItemKind.Field; readonly first: u8; readonly second: usize }
  | { readonly kind: SmpdtfmtPatternItemKind.Literal; readonly value: Lasting<u16[]> };

export class SmpdtfmtWriter implements Value {
  constructor(
    public format: Pinned<SimpleDateFormat>,
    readonly pattern: Lasting<u16[]>,
    readonly text: DynTextBuf,
  ) {}
}

/** Keywords without duplicates. The names are in lower case, have no spaces, and may contain any other bytes. */
export class SortedKeywords implements Value {
  constructor(
    /** The first `count` entries have a value. */
    readonly sorted: Inline<Lasting<[Pinned<Subtag24>, Bytes | null][]>, 25>,
    public count: usize,
  ) {}
}

/** `insert_between` goes between a currency symbol and a number whose adjacent characters are in the two sets. */
export class Spacing implements Value {
  constructor(
    public currencyMatch: Bytes,
    public surroundingMatch: Bytes,
    public insertBetween: Bytes,
  ) {}

  moved(): Spacing {
    return new Spacing(this.currencyMatch, this.surroundingMatch, this.insertBetween);
  }

  become(this: Pinned<Spacing>, other: Spacing): void {
    this.currencyMatch = other.currencyMatch;
    this.surroundingMatch = other.surroundingMatch;
    this.insertBetween = other.insertBetween;
  }
}

/** The two sets of the linked data are tested by general category. */
export const enum SpacingSetKind {
  Digit,
  NotSymbolNorSeparator,
  Other,
}
export type SpacingSet =
  | { readonly kind: SpacingSetKind.Digit }
  | { readonly kind: SpacingSetKind.NotSymbolNorSeparator }
  | { readonly kind: SpacingSetKind.Other; readonly value: Pinned<UnicodeSet> };

export class SplitAnyIterator implements Value {
  constructor(
    public buffer: Bytes,
    public index: usize | null,
    readonly chars: Bytes,
  ) {}
}

export class SplitIterator implements Value {
  constructor(
    public buffer: Bytes,
    public index: usize | null,
    readonly delimiter: Bytes,
  ) {}
}

export class SplitNU16Fn implements Value {
  constructor(
    readonly first: Inline<Pinned<SplitU16Fn>>,
    public second: usize,
  ) {}
}

export class SplitU16Fn implements Value {
  constructor(
    public rest: Lasting<u16[]>,
    public pred: (a: u16) => boolean,
    public isDone: boolean,
  ) {}
}

/** The text of a token. */
export class Stem implements Value {
  constructor(
    readonly name: Bytes,
    readonly value: i32,
    /** `SimpleUnit::category`, or 0. */
    readonly category: u32,
  ) {}
}

export class StringTrieBytesViewU162 implements Value {
  constructor(
    readonly units: Bytes,
    readonly pos: usize,
    /** Remaining length of a linear-match node, 0 if `pos` is the start of a node. `None` after a mismatch. */
    readonly remaining: u8 | null,
  ) {}

  withRemaining(value: u8 | null): StringTrieBytesViewU162 {
    "use inline";
    return new StringTrieBytesViewU162(this.units, this.pos, value);
  }

  withPos(value: usize): StringTrieBytesViewU162 {
    "use inline";
    return new StringTrieBytesViewU162(this.units, value, this.remaining);
  }
}
