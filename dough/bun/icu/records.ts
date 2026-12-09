// Made by tools/from-rust/bun.sh.
import { copyOver, u64 } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "../rust/buf.ts";
import { Vec } from "../rust/vec.ts";
import {
  CalendarType,
  CharstrSpan,
  Checkpoints,
  ChnsecalSetting,
  CodePoints,
  CollationData,
  CollationIteratorFcdUtf16Text,
  Cutover,
  DateTimeRule,
  DcfmtsymSymbol,
} from "./records-2.ts";
import { Decomposed, DtptngenFields, Exceptions } from "./records-3.ts";
import type { DigitBytes } from "./records-3.ts";
import {
  FormattedvalImplSpan,
  GregoFields,
  HashMapU8sCharstrSpan,
  HashMapVecU8ResourceArray,
  HashMapVecU8ResourceTable,
} from "./records-4.ts";
import type { LocidStorage } from "./records-5.ts";
import { PadPosition, PluralRules, ResourceTable, ResourceValue } from "./records-8.ts";
import { RuleBasedBreakIterator, SmallChars } from "./records-9.ts";
import { TimeZoneRule } from "./records-10.ts";
import type { Suffix, TimeZone } from "./records-10.ts";
import { ThrownUErrorCode, UnitData, WeekData } from "./records-11.ts";
import { put24, put31, put9 } from "./members.ts";

export const enum AffixTokenKind {
  CodePoint,
  Symbol,
  /** A run of so many currency signs. */
  Currency,
}
export type AffixToken =
  | { readonly kind: AffixTokenKind.CodePoint; readonly value: u32 }
  | { readonly kind: AffixTokenKind.Symbol; readonly first: DcfmtsymSymbol; readonly second: i32 }
  | { readonly kind: AffixTokenKind.Currency; readonly value: usize };

export class AffixTokens implements Value {
  constructor(
    public rest: CodePoints,
    public isQuoted: boolean,
  ) {}
}

export class Affixes implements Value {
  constructor(
    readonly prefix: [usize, usize],
    readonly suffix: [usize, usize],
    readonly hasMinusSign: boolean,
    readonly hasPlusSign: boolean,
  ) {}

  withPrefix(value: [usize, usize]): Affixes {
    "use inline";
    return new Affixes(value, this.suffix, this.hasMinusSign, this.hasPlusSign);
  }

  withSuffix(value: [usize, usize]): Affixes {
    "use inline";
    return new Affixes(this.prefix, value, this.hasMinusSign, this.hasPlusSign);
  }

  withHasMinusSign(value: boolean): Affixes {
    "use inline";
    return new Affixes(this.prefix, this.suffix, value, this.hasPlusSign);
  }

  withHasPlusSign(value: boolean): Affixes {
    "use inline";
    return new Affixes(this.prefix, this.suffix, this.hasMinusSign, value);
  }
}

/** Code points whose names are computed. */
export class AlgorithmicRange implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
    readonly prefix: Bytes,
    readonly suffix: Suffix,
  ) {}
}

/** The target of an alias in `calendar/<type>`. */
export const enum AliasKind {
  None,
  /** The path of another resource of the current calendar. */
  SameCalendar,
  /** The same path in `CalendarData::next_calendar_type`. */
  DifferentCalendar,
  Gregorian,
}
export type Alias =
  | { readonly kind: AliasKind.None }
  | { readonly kind: AliasKind.SameCalendar; readonly value: Pinned<Buf> }
  | { readonly kind: AliasKind.DifferentCalendar }
  | { readonly kind: AliasKind.Gregorian };

/** The table `alias` of `metadata.res`. */
export class AliasData implements Value {
  constructor(
    /** The keys are `language` or `language_REGION`. */
    readonly language: HashMapU8sCharstrSpan,
    readonly script: HashMapU8sCharstrSpan,
    /** Spaces separate several replacements. */
    readonly territory: HashMapU8sCharstrSpan,
    readonly replacements: Inline<Pinned<Buf>>,
  ) {}
}

/** The subtags of a locale during alias replacement. */
export class AliasReplacer implements Value {
  constructor(
    public language: Bytes | null,
    public script: Bytes | null,
    public region: Bytes | null,
  ) {}

  moved(): AliasReplacer {
    return new AliasReplacer(this.language, this.script, this.region);
  }

  copy(): AliasReplacer {
    return new AliasReplacer(this.language, this.script, this.region);
  }

  become(this: Pinned<AliasReplacer>, other: AliasReplacer): void {
    this.language = other.language;
    this.script = other.script;
    this.region = other.region;
  }
}

/** An alias whose keys are being followed. */
export class AliasWalk implements Value {
  constructor(
    public alias: ResourceValue,
    /** The number of aliases that led to this one. */
    public depth: u32,
    readonly keys: Inline<Pinned<SmallChars>>,
    /** The part of `keys` that leads from `container` to the current item. */
    public step: [usize, usize],
    public container: ResourceValue,
    public hasResolvedItem: boolean,
    public rounds: u32,
    /** The key of the target, which is `container`, if there are no keys. */
    public counterpartKey: Bytes | null,
  ) {}

  moved(): AliasWalk {
    return new AliasWalk(
      this.alias,
      this.depth,
      this.keys.moved(),
      this.step,
      this.container,
      this.hasResolvedItem,
      this.rounds,
      this.counterpartKey,
    );
  }

  become(this: Pinned<AliasWalk>, other: AliasWalk): void {
    this.alias = other.alias;
    this.depth = other.depth;
    this.keys.become(other.keys);
    this.step = other.step;
    this.container = other.container;
    this.hasResolvedItem = other.hasResolvedItem;
    this.rounds = other.rounds;
    this.counterpartKey = other.counterpartKey;
  }
}

/** The rules for the start of standard time and of daylight saving time. */
export class AnnualRules implements Value {
  constructor(
    readonly std: AnnualTimeZoneRule,
    readonly dst: AnnualTimeZoneRule,
  ) {}
}

/** Takes effect once a year from `start_year` on. `previous` is the rule before it, `year` the year of `base`. */
export class AnnualTimeZoneRule implements Value {
  constructor(
    readonly offsets: TimeZoneRule,
    readonly rule: DateTimeRule,
    readonly startYear: i32,
  ) {}
}

/** Appends the CEs of one code point. State that few CE32s use is in fields, so that it is not saved for each CE32. */
export class Appender implements Value {
  constructor(
    public iter: Pinned<CollationIteratorFcdUtf16Text>,
    readonly data: Pinned<CollationData>,
    readonly jamoDepth: u8,
    /** The number of special CE32s since text was consumed. */
    public steps: u32,
    /** The CE32 when `steps` was last a power of two. */
    public seen: u32,
  ) {}
}

export class ArrayVecFormattedvalImplSpan2 implements Value {
  constructor(
    /** The storage. `new` fills it with `T::default()`. */
    readonly units: Inline<Lasting<FormattedvalImplSpan[]>, 2>,
    public length: u8,
  ) {}

  become(this: Pinned<ArrayVecFormattedvalImplSpan2>, other: ArrayVecFormattedvalImplSpan2): void {
    copyOver(this.units, 0, other.units);
    this.length = other.length;
  }

  copy(): ArrayVecFormattedvalImplSpan2 {
    return new ArrayVecFormattedvalImplSpan2(this.units.slice(), this.length);
  }
}

export class ArrayVecU8129 implements Value {
  constructor(
    /** The storage. `new` fills it with `T::default()`. */
    readonly units: Inline<Bytes, 129>,
    public length: u8,
  ) {}

  copy(): ArrayVecU8129 {
    return new ArrayVecU8129(this.units.slice(), this.length);
  }

  moved(): ArrayVecU8129 {
    return new ArrayVecU8129(this.units.slice(), this.length);
  }
}

export class ArrayVecU816 implements Value {
  constructor(
    /** The storage. `new` fills it with `T::default()`. */
    readonly units: Inline<Bytes, 16>,
    public length: u8,
  ) {}

  copy(): ArrayVecU816 {
    return new ArrayVecU816(this.units.slice(), this.length);
  }
}

export class ArrayVecU820 implements Value {
  constructor(
    /** The storage. `new` fills it with `T::default()`. */
    readonly units: Inline<Bytes, 20>,
    public length: u8,
  ) {}

  copy(): ArrayVecU820 {
    return new ArrayVecU820(this.units.slice(), this.length);
  }
}

export class ArrayVecU824 implements Value {
  constructor(
    /** The storage. `new` fills it with `T::default()`. */
    readonly units: Inline<Bytes, 24>,
    public length: u8,
  ) {}

  copy(): ArrayVecU824 {
    return new ArrayVecU824(this.units.slice(), this.length);
  }

  become(this: Pinned<ArrayVecU824>, other: ArrayVecU824): void {
    put24(this.units, 0, other.units);
    this.length = other.length;
  }
}

export class ArrayVecU830 implements Value {
  constructor(
    /** The storage. `new` fills it with `T::default()`. */
    readonly units: Inline<Bytes, 30>,
    readonly length: u8,
  ) {}
}

export class ArrayVecU831 implements Value {
  constructor(
    /** The storage. `new` fills it with `T::default()`. */
    readonly units: Inline<Bytes, 31>,
    public length: u8,
  ) {}

  copy(): ArrayVecU831 {
    return new ArrayVecU831(this.units.slice(), this.length);
  }

  become(this: Pinned<ArrayVecU831>, other: ArrayVecU831): void {
    put31(this.units, 0, other.units);
    this.length = other.length;
  }

  moved(): ArrayVecU831 {
    return new ArrayVecU831(this.units.slice(), this.length);
  }
}

export class ArrayVecU89 implements Value {
  constructor(
    /** The storage. `new` fills it with `T::default()`. */
    readonly units: Inline<Bytes, 9>,
    public length: u8,
  ) {}

  copy(): ArrayVecU89 {
    return new ArrayVecU89(this.units.slice(), this.length);
  }

  become(this: Pinned<ArrayVecU89>, other: ArrayVecU89): void {
    put9(this.units, 0, other.units);
    this.length = other.length;
  }
}

/** Astronomical computations for one query. */
export class Astronomer implements Value {
  constructor(
    readonly setting: ChnsecalSetting,
    /** Once set, nothing is searched for or cached, numbers are meaningless, and every `Result` is an error. */
    public hasFailed: boolean,
  ) {}
}

export class Attribute implements Value {
  constructor(
    readonly category: i32,
    readonly field: i32,
    readonly start: i32,
    readonly limit: i32,
  ) {}

  withStart(value: i32): Attribute {
    "use inline";
    return new Attribute(this.category, this.field, value, this.limit);
  }

  withLimit(value: i32): Attribute {
    "use inline";
    return new Attribute(this.category, this.field, this.start, value);
  }
}

export const enum AvailableLocalesKind {
  /** The keys are names of locales. */
  Linked,
  Named,
}
export type AvailableLocales =
  | { readonly kind: AvailableLocalesKind.Linked; readonly value: Pinned<ResourceTable> }
  | { readonly kind: AvailableLocalesKind.Named; readonly first: Pinned<Buf>; readonly second: Pinned<Vec<CharstrSpan>> };

export class BMPSet implements Value {
  constructor(
    readonly latin1Contains: Lasting<boolean[]>,
    /** One bit per code point below U+0800. */
    readonly table7ff: Inline<Lasting<u64[]>, 32>,
    /** One bit per block of 64 code points, set if the block contains a range boundary. */
    readonly mixedBlocks: Inline<Lasting<u64[]>, 16>,
    /** One bit per block, set if the set contains the whole block. The extra word holds the limit U+10000. */
    readonly fullBlocks: Inline<Lasting<u64[]>, 17>,
    /** Indexes of the first list elements above U+0800, U+1000, ..., U+10000, and the length of the list. */
    readonly list4kStarts: Inline<Lasting<u32[]>, 18>,
  ) {}

  moved(): BMPSet {
    return new BMPSet(
      this.latin1Contains.slice(),
      this.table7ff.slice(),
      this.mixedBlocks.slice(),
      this.fullBlocks.slice(),
      this.list4kStarts.slice(),
    );
  }
}

export const enum BcdKind {
  /** Up to 16 digits of 4 bits: 12345 is 0x12345. */
  Long,
  /** One digit per byte, least significant first. Only the first `precision` bytes are valid. */
  Bytes,
}
export type Bcd = { readonly kind: BcdKind.Long; readonly value: u64 } | { readonly kind: BcdKind.Bytes; readonly value: DigitBytes };

/** Finds the best patterns of a locale during one call. */
export class BestPatterns implements Value {
  constructor(
    readonly locale: LocidStorage,
    public generator: Pinned<DtptngenFields> | ThrownUErrorCode | null,
  ) {}
}

/** The best segmentation of a prefix of the text. */
export class BestSplit implements Value {
  constructor(
    /** The sum of negative log probabilities. `u32::MAX` if the prefix has no segmentation. */
    readonly snlp: u32,
    /** Length of the last word in code units. */
    readonly length: u32,
  ) {}
}

export class BinaryHeapReverseU32 implements Value {
  constructor(readonly all: Inline<Pinned<Vec<u32>>>) {}
}

/** What else the parser finds in a subpattern. */
export class Body implements Value {
  constructor(
    public hasPercentSign: boolean,
    public hasPerMilleSign: boolean,
    /** In an affix. */
    public hasCurrencySign: boolean,
    public hasAdjacentCurrencySigns: boolean,
    /** Whether an affix of the negative subpattern has one. */
    public isFollowedByCurrencySign: boolean,
    /** The sizes of the last groups, 16 bits each, the last in the lowest bits. 0xffff marks a missing group. */
    public groupingSizes: u64,
    public integerTrailingHashSigns: usize,
    public integerNumerals: usize,
    public integerAtSigns: usize,
    public integerTotal: usize,
    public fractionNumerals: usize,
    public fractionTotal: usize,
    public hasDecimal: boolean,
    public hasCurrencyDecimal: boolean,
    public exponentHasPlusSign: boolean,
    public exponentZeros: usize,
    /** The integer and fraction parts. */
    public mantissa: [usize, usize],
    public width: usize,
    public padding: [PadPosition, [usize, usize]] | null,
  ) {}
}

export class Boundaries implements Value {
  constructor(
    public iter: Pinned<BreakIterator>,
    readonly text: Lasting<u16[]>,
  ) {}
}

/** A ring buffer of the boundaries around the iterator position. */
export class BreakCache {
  constructor(
    public startBufIdx: usize,
    /** Index of the last boundary (inclusive). */
    public endBufIdx: usize,
    /** The iterator position, a boundary. */
    public textIdx: i32,
    /** Index of `text_idx` in the ring. */
    public bufIdx: usize,
    readonly boundaries: Inline<Lasting<i32[]>, 128>,
    readonly statuses: Inline<Lasting<u16[]>, 128>,
    readonly checkpoints: Inline<Pinned<Checkpoints>>,
  ) {}
}

export class BreakIterator implements Value {
  constructor(
    readonly rules: Inline<Pinned<RuleBasedBreakIterator>>,
    public exceptions: Pinned<Exceptions> | null,
  ) {}

  moved(): BreakIterator {
    return new BreakIterator(this.rules.moved(), this.exceptions);
  }
}

export class Breaks implements Value {
  constructor(
    readonly it: Inline<Pinned<BreakIterator>>,
    readonly text: Lasting<u16[]>,
  ) {}
}

export const enum BuildMode {
  /** Builds only the modifier that the number needs. */
  OneShot,
  Reusable,
  /** Adds the approximately sign: "~5". */
  ReusableApproximately,
}

export class Builder implements Value {
  constructor(
    readonly data: Inline<Pinned<CalendarData>>,
    readonly names: Inline<Pinned<Vec<Bytes>>>,
    /** Set by a missing list. No list is loaded until `load_or` clears it. */
    public isMissing: boolean,
  ) {}
}

export class CacheData implements Value {
  constructor(
    readonly units: Inline<Pinned<UnitData>>,
    readonly pluralRules: Pinned<PluralRules>,
  ) {}
}

export class CacheKey implements Value {
  constructor(
    readonly name: Bytes,
    readonly tree: Bytes | null,
  ) {}
}

export const enum CacheLookupKind {
  /** The other end of a segment that passes the check. */
  Passed,
  /** The start and the limit of the segment that is now in the normalization buffer. */
  Decomposed,
}
export type CacheLookup =
  | { readonly kind: CacheLookupKind.Passed; readonly value: usize }
  | { readonly kind: CacheLookupKind.Decomposed; readonly first: usize; readonly second: usize };

export class CachedSegments implements Value {
  constructor(
    /** The segment in the normalization buffer of the text. */
    public current: Decomposed | null,
    /** The segment in `previous_normalized`. */
    public previous: Decomposed | null,
    readonly previousNormalized: Inline<Pinned<Vec<u16>>>,
    /** The position at which the check started, and the other end of the segment. */
    public passedForward: [usize, usize] | null,
    public passedBackward: [usize, usize] | null,
  ) {}
}

export class Caches implements Value {
  constructor(
    public winterSolstices: Lasting<u64[]>,
    readonly newYears: Lasting<u64[]>,
  ) {}
}

/** Cloning does not allocate. */
export class Calendar implements Value {
  constructor(
    readonly fields: Inline<Pinned<CalendarFields>>,
    public time: number,
    /** Without a zone the calendar has only week data. */
    public zone: TimeZone | null,
    public week: WeekData,
    public cutover: Cutover,
    public calendarType: CalendarType,
    public isTimeSet: boolean,
    /** The fields were computed from `time`. Implies `is_time_set`. */
    public areFieldsSet: boolean,
  ) {}

  moved(): Calendar {
    return new Calendar(
      this.fields.copy(),
      this.time,
      this.zone,
      this.week,
      this.cutover,
      this.calendarType,
      this.isTimeSet,
      this.areFieldsSet,
    );
  }

  become(this: Pinned<Calendar>, other: Calendar): void {
    this.fields.become(other.fields);
    this.time = other.time;
    this.zone = other.zone;
    this.week = other.week;
    this.cutover = other.cutover;
    this.calendarType = other.calendarType;
    this.isTimeSet = other.isTimeSet;
    this.areFieldsSet = other.areFieldsSet;
  }
}

/** The first resource at a path wins, and tables are not merged. ICU4C: dtfmtsym.cpp, CalendarDataSink */
export class CalendarData implements Value {
  constructor(
    /** Keyed by path, such as `monthNames/format/wide`. */
    public arrays: HashMapVecU8ResourceArray,
    /** The tables that contain at least one string, keyed by path. */
    public tables: HashMapVecU8ResourceTable,
    /** Pairs of target path and alias path. */
    readonly pendingAliases: Inline<Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>>,
    readonly calendarType: Inline<Pinned<Buf>>,
    public nextCalendarType: Bytes | null,
    /** The top-level keys to read, which were aliases in a previous table. If empty, all keys are read. */
    readonly resourcesToVisit: Inline<Pinned<Vec<Bytes>>>,
  ) {}
}

export const enum CalendarField {
  Era,
  Year,
  Month,
  WeekOfYear,
  Date = 5,
  DayOfYear,
  DayOfWeek,
  AmPm = 9,
  Hour,
  HourOfDay,
  Minute,
  Second,
  Millisecond,
  ZoneOffset,
  DstOffset,
  YearWoy,
  ExtendedYear = 19,
  JulianDay,
  IsLeapMonth = 22,
  /** Computed only by the Chinese and Dangi calendars. */
  OrdinalMonth,
}

/** Perf: a clone copies more than 128 bytes with `memcpy`, and a shorter array with a slow `rep movs`. */
export class CalendarFields implements Value {
  constructor(
    readonly values: Inline<Lasting<i32[]>, 24>,
    /** The order in which fields were set: `UNSET`, `INTERNALLY_SET`, or a number from `MINIMUM_USER_STAMP` up. */
    readonly stamps: Inline<Lasting<i8[]>, 24>,
    public gregorianDate: GregoFields,
  ) {}

  copy(): CalendarFields {
    return new CalendarFields(this.values.slice(), this.stamps.slice(), this.gregorianDate);
  }

  become(this: Pinned<CalendarFields>, other: CalendarFields): void {
    copyOver(this.values, 0, other.values);
    copyOver(this.stamps, 0, other.stamps);
    this.gregorianDate = other.gregorianDate;
  }
}
