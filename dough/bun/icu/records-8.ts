// Made by tools/from-rust/bun.sh.
import { i64, int } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { Vec } from "../rust/vec.ts";
import type { One } from "../rust/pointers.ts";
import { Records } from "../rust/records.ts";
import { V } from "./constants-3.ts";
import { Affixes, ArrayVecU816, CacheData } from "./records.ts";
import { DecimalFormatSymbols, DtptngenEntry, FastTrieU81 } from "./records-3.ts";
import { HashMapVecU16Usize } from "./records-4.ts";
import type { Items } from "./records-4.ts";
import { LocalizedNumberRangeFormatter } from "./records-5.ts";
import { MessagePattern, MixedUnitLongNameHandler, Normalizer2Impl, NumberFluentLayout } from "./records-7.ts";
import type { NumberCompactEntry, NumberFormat } from "./records-7.ts";
import { Rule, SignDisplay, Skeleton } from "./records-9.ts";
import { Subtag4, UFormattedNumberRangeData, UResourceDataEntry } from "./records-10.ts";
import { ThrownUErrorCode, UnitWidth } from "./records-11.ts";
import type { UresdataKeys } from "./records-11.ts";

export class PackedStrs51772 implements Value {
  constructor(
    /** 0, then the end offset of each string. */
    readonly bounds: Inline<Lasting<u16[]>, 51>,
    readonly bytes: Inline<Bytes, 772>,
  ) {}
}

export const enum PadPosition {
  BeforePrefix,
  AfterPrefix,
  BeforeSuffix,
  AfterSuffix,
}

export class Padder implements Value {
  constructor(
    readonly width: usize,
    readonly codePoint: u32,
    readonly position: PadPosition,
  ) {}
}

/** An entry and the ancestors found so far, not linked yet. */
export class ParentChain implements Value {
  constructor(
    readonly inline: Inline<Lasting<Pinned<UResourceDataEntry>[]>, 6>,
    /** The entries are in `heap` if `len` exceeds the size of `inline`. */
    public len: usize,
    readonly heap: Inline<Pinned<Vec<Pinned<UResourceDataEntry>>>>,
    public last: Pinned<UResourceDataEntry>,
  ) {}
}

export const enum ParentNameKind {
  Borrowed,
  Composed,
}
export type ParentName =
  | { readonly kind: ParentNameKind.Borrowed; readonly value: Bytes }
  | { readonly kind: ParentNameKind.Composed; readonly value: Pinned<ArrayVecU816> };

export class ParsedPatternInfo implements Value {
  constructor(
    readonly pattern: Inline<Pinned<Vec<u16>>>,
    readonly positive: Affixes,
    readonly negative: Affixes | null,
    /** False for a compact pattern such as "mille". */
    public hasBody: boolean,
    public hasCurrencySign: boolean,
    /** "0¤00" */
    readonly currencyAsDecimal: boolean,
    /** Whether the name of the currency depends on the number. */
    public needsPlurals: boolean,
    /** The sizes of the last three groups, the last first. A missing group has -1. */
    readonly groupings: [i16, i16, i16],
  ) {}

  moved(): ParsedPatternInfo {
    return new ParsedPatternInfo(
      this.pattern.moved(),
      this.positive,
      this.negative,
      this.hasBody,
      this.hasCurrencySign,
      this.currencyAsDecimal,
      this.needsPlurals,
      this.groupings,
    );
  }
}

/** `nested` is the number of following parts that the part contains. */
export const enum PartTypeKind {
  MsgStart,
  MsgLimit,
  SkipSyntax,
  InsertChar,
  ReplaceNumber,
  /** Spans the whole argument, including the braces. */
  Arg,
  ArgSelector,
  Number,
}
export type PartType =
  | { readonly kind: PartTypeKind.MsgStart; readonly nested: u32 }
  | { readonly kind: PartTypeKind.MsgLimit }
  | { readonly kind: PartTypeKind.SkipSyntax }
  | { readonly kind: PartTypeKind.InsertChar }
  | { readonly kind: PartTypeKind.ReplaceNumber }
  | { readonly kind: PartTypeKind.Arg; readonly nested: u32 }
  | { readonly kind: PartTypeKind.ArgSelector }
  | { readonly kind: PartTypeKind.Number; readonly value: number };

export class PatternItems implements Value {
  constructor(
    public rest: Lasting<u16[]>,
    public inQuote: boolean,
  ) {}
}

export class PatternMap implements Value {
  constructor(
    /** Indexed by the first letter of the base skeleton, A to z. Candidates are compared in this order. */
    readonly lists: Inline<Lasting<Pinned<Vec<Pinned<DtptngenEntry>>>[]>, 58>,
    /** Whether two entries can have lengths that differ by 256, and so look the same. */
    readonly hasLongFields: boolean,
  ) {}
}

export class PatternModifier implements Value {
  constructor(
    readonly signDisplay: SignDisplay,
    public approximately: boolean,
    readonly perMilleReplacesPercent: boolean,
    readonly symbols: Pinned<DecimalFormatSymbols>,
    readonly currency: [u16, u16, u16],
    readonly unitWidth: UnitWidth,
    /** `Some` if the formatter's own pattern needs plurals. */
    public rules: Pinned<PluralRules> | null,
  ) {}

  moved(): PatternModifier {
    return new PatternModifier(
      this.signDisplay,
      this.approximately,
      this.perMilleReplacesPercent,
      this.symbols,
      this.currency,
      this.unitWidth,
      this.rules,
    );
  }
}

/** The literal text of a pattern with {0} and {1}, and the offsets of the arguments. */
export class PatternParts implements Value {
  constructor(
    readonly text: Pinned<Vec<u16>>,
    readonly prefixEnd: usize,
    readonly infixLength: usize,
    readonly suffixStart: usize,
    /** The offset of {0} compared with the offset of {1}. */
    readonly order: int,
  ) {}
}

/** What only the pattern of a decimal format sets. */
export class PatternProps implements Value {
  constructor(
    /** Replaces the affixes of the pattern of the locale. */
    readonly affixes: Pinned<ParsedPatternInfo>,
    readonly layout: NumberFluentLayout,
    /** Every number fails with this error. */
    readonly status: true | ThrownUErrorCode,
  ) {}
}

export const enum PatternSignType {
  Pos,
  PosSign,
  Neg,
}

/** The syntax element that follows a run of literal text. */
export const enum PieceKind {
  /** A quoting apostrophe, or the second apostrophe of a pair. */
  SkipSyntax,
  ReplaceNumber,
  /** The text of an argument, including the braces. */
  Arg,
  InsertCharOrLimit,
}
export type Piece =
  | { readonly kind: PieceKind.SkipSyntax }
  | { readonly kind: PieceKind.ReplaceNumber }
  | { readonly kind: PieceKind.Arg; readonly value: Lasting<u16[]> }
  | { readonly kind: PieceKind.InsertCharOrLimit };

/** What names an item in its container. */
export const enum PlaceKind {
  Keys,
  Index,
  Unnamed,
}
export type Place =
  | { readonly kind: PlaceKind.Keys; readonly value: Bytes }
  | { readonly kind: PlaceKind.Index; readonly value: usize }
  | { readonly kind: PlaceKind.Unnamed };

export const enum Placeholder {
  Empty,
  None,
  Beginning,
  Middle,
  End,
}

/** Where the entries of a hash table are */
export class Places implements Value {
  constructor(
    /** The number of the entry, counted from 1, under the bits of its hash that do not say where the slot is */
    public slots: Lasting<u32[]>,
    public hashes: Lasting<u32[]>,
    public count: u32,
  ) {}

  moved(): Places {
    return new Places(this.slots, this.hashes, this.count);
  }
}

export const enum PluralForm {
  Zero,
  One,
  Two,
  Few,
  Many,
  Other,
  /** The value 0 itself, which no rule selects. */
  Eq0,
  /** The value 1 itself, which no rule selects. */
  Eq1,
}

export class PluralFormat implements Value {
  constructor(
    readonly pluralRules: Pinned<PluralRules>,
    readonly pattern: MessagePattern,
    readonly caseCount: usize,
  ) {}
}

export class PluralKeywordEnumeration implements Value {
  constructor(
    public rules: Lasting<Rule[]>,
    readonly count: usize,
    public position: usize,
  ) {}
}

/** <https://unicode.org/reports/tr35/tr35-numbers.html#Operands> */
export const enum PluralOperand {
  N,
  I,
  F,
  T,
  V,
  E,
}

/** `$(cardinal,one{...}other{...})$` and its range in a rule text. */
export class PluralPart implements Value {
  constructor(
    readonly format: PluralFormat,
    readonly start: usize,
    readonly end: usize,
  ) {}
}

export class PluralRules implements Value {
  constructor(
    readonly rules: Lasting<Rule[]>,
    readonly ranges: Inline<Lasting<Lasting<(PluralForm | null)[]>[]>, 6>,
  ) {}
}

export const enum PlurruleTokenKind {
  Keyword,
  Number,
  Operand,
  Colon,
  Semicolon,
  Comma,
  At,
  DotDot,
  And,
  Or,
  Mod,
  Not,
  In,
  Within,
  Is,
  Equal,
  NotEqual,
  /** "integer" or "decimal" */
  SampleType,
}
export type PlurruleToken =
  | { readonly kind: PlurruleTokenKind.Keyword; readonly value: Bytes }
  | { readonly kind: PlurruleTokenKind.Number; readonly value: Bytes }
  | { readonly kind: PlurruleTokenKind.Operand; readonly value: PluralOperand }
  | { readonly kind: PlurruleTokenKind.Colon }
  | { readonly kind: PlurruleTokenKind.Semicolon }
  | { readonly kind: PlurruleTokenKind.Comma }
  | { readonly kind: PlurruleTokenKind.At }
  | { readonly kind: PlurruleTokenKind.DotDot }
  | { readonly kind: PlurruleTokenKind.And }
  | { readonly kind: PlurruleTokenKind.Or }
  | { readonly kind: PlurruleTokenKind.Mod }
  | { readonly kind: PlurruleTokenKind.Not }
  | { readonly kind: PlurruleTokenKind.In }
  | { readonly kind: PlurruleTokenKind.Within }
  | { readonly kind: PlurruleTokenKind.Is }
  | { readonly kind: PlurruleTokenKind.Equal }
  | { readonly kind: PlurruleTokenKind.NotEqual }
  | { readonly kind: PlurruleTokenKind.SampleType };

/** The dictionary words that start at `offset`. */
export class PossibleWord implements Value {
  constructor(
    /** The length of each word, and whether it has fewer code points than `ROOT_COMBINE_THRESHOLD`. */
    readonly lengths: Inline<Lasting<[i32, boolean][]>, 20>,
    public count: usize,
    public prefix: usize,
    public offset: i32,
    public mark: usize,
    public current: usize,
  ) {}

  copy(): PossibleWord {
    return new PossibleWord(this.lengths.slice(), this.count, this.prefix, this.offset, this.mark, this.current);
  }
}

export class PowerOfTen implements Value {
  constructor(
    readonly byPlural: Inline<Lasting<NumberCompactEntry[]>, 8>,
    /** -3 for "00K"; 0 until a pattern determines it. */
    public multiplier: i8,
  ) {}

  copy(): PowerOfTen {
    return new PowerOfTen(this.byPlural.slice(), this.multiplier);
  }
}

export class RBBIData implements Value {
  constructor(
    readonly forwardTable: RBBIStateTable,
    readonly reverseTable: RBBIStateTable,
    /** Maps a code point to its category. Empty if `Extras::trie16` does. */
    readonly trie8: FastTrieU81,
    /** Extends to the end of the item. */
    public statusTable: Bytes,
    readonly statusTableLength: u32,
    readonly dictCategoriesStart: u32,
  ) {}

  copy(): RBBIData {
    return new RBBIData(
      this.forwardTable,
      this.reverseTable,
      this.trie8,
      this.statusTable,
      this.statusTableLength,
      this.dictCategoriesStart,
    );
  }

  moved(): RBBIData {
    return new RBBIData(
      this.forwardTable,
      this.reverseTable,
      this.trie8,
      this.statusTable,
      this.statusTableLength,
      this.dictCategoriesStart,
    );
  }
}

export class RBBIStateTable implements Value {
  constructor(
    readonly rowLength: u32,
    readonly has8Bits: boolean,
    /** Extends to the end of the item. */
    readonly rows: Bytes,
  ) {}

  withRows(value: Bytes): RBBIStateTable {
    "use inline";
    return new RBBIStateTable(this.rowLength, this.has8Bits, value);
  }
}

/** A modifier that replaces its text ("mille") can make `second` or `suffix` negative. The sum of all five stays right. */
export class RangeLengths implements Value {
  constructor(
    public prefix: usize,
    public first: usize,
    public infix: usize,
    public second: int,
    public suffix: int,
  ) {}
}

/** The text of a pattern without its arguments. */
export class RangePattern implements Value {
  constructor(
    readonly text: Pinned<Vec<u16>>,
    readonly prefixLength: usize,
    readonly infixLength: usize,
  ) {}
}

export class Ranges implements Value {
  constructor(
    readonly formatter: Inline<Pinned<LocalizedNumberRangeFormatter>>,
    readonly result: Inline<Pinned<UFormattedNumberRangeData>>,
  ) {}
}

/** What neither the linked data nor a range needs. */
export class RareSettings implements Value {
  constructor(
    /** -1 if there is no maximum. */
    public maxIntegerDigits: i32,
    readonly padder: Padder | null,
    readonly mixedNames: MixedUnitLongNameHandler | null,
  ) {}
}

/** A `divisor` is that of the rule and is never 0. */
export const enum RbnfKindKind {
  /** `=%name=` */
  SameValue,
  /** `<<` in a normal rule */
  Multiplier,
  /** `>>` in a normal rule. For `>>>`, `rule_to_use` is the index of the preceding rule. */
  Modulus,
  /** `<<` in `x.x`, `0.x`, `x.0` */
  IntegralPart,
  /** `>>` in `x.x`, `0.x`, `x.0`. `by_digits` is true if the target is the rule's own rule set. */
  FractionalPart,
  /** `>>` in `-x` */
  AbsoluteValue,
  /** `<<` in a fraction rule set */
  Numerator,
}
export type RbnfKind =
  | { readonly kind: RbnfKindKind.SameValue }
  | { readonly kind: RbnfKindKind.Multiplier; readonly divisor: i64 }
  | { readonly kind: RbnfKindKind.Modulus; readonly divisor: i64; readonly ruleToUse: u32 | null }
  | { readonly kind: RbnfKindKind.IntegralPart }
  | { readonly kind: RbnfKindKind.FractionalPart; readonly byDigits: boolean; readonly useSpaces: boolean }
  | { readonly kind: RbnfKindKind.AbsoluteValue }
  | { readonly kind: RbnfKindKind.Numerator; readonly denominator: number; readonly withZeros: boolean };

export const enum RbnfNumberKind {
  Int,
  Double,
}
export type RbnfNumber =
  { readonly kind: RbnfNumberKind.Int; readonly value: i64 } | { readonly kind: RbnfNumberKind.Double; readonly value: number };

export class Region implements Value {
  constructor(
    /** Empty if the code is longer. */
    readonly id: Inline<Pinned<Subtag4>>,
    /** The only preferred value of a deprecated region. */
    public successor: usize | null,
  ) {}

  moved(): Region {
    return new Region(this.id.copy(), this.successor);
  }

  become(this: Pinned<Region>, other: Region): void {
    this.id.become(other.id);
    this.successor = other.successor;
  }
}

/** All `usize` values are indexes into `regions`. */
export class Regions implements Value {
  constructor(
    readonly regions: Inline<Pinned<Records<Region>>>,
    public ids: HashMapVecU16Usize,
    public aliases: HashMapVecU16Usize,
  ) {}

  moved(): Regions {
    return new Regions(this.regions.moved(), this.ids, this.aliases);
  }
}

/** "n % 100 != 11..14,19" */
export class Relation implements Value {
  constructor(
    public operand: PluralOperand,
    public modulus: i32 | null,
    public negated: boolean,
    /** Empty if there is nothing to compare with, as in "n % 3" or an empty condition. */
    readonly ranges: Inline<Pinned<Vec<[i32, i32]>>>,
    /** False for "is 1". */
    public hasRangeList: boolean,
    /** True for "in 1..3,5" and "= 1", false for "within 1..3". */
    public integersOnly: boolean,
    public followedByOr: boolean,
  ) {}
}

export class RelativeDateTimeFormatter implements Value {
  constructor(
    public cache: Pinned<CacheData>,
    readonly numberFormat: NumberFormat,
    readonly style: ReldatefmtStyle,
  ) {}
}

/** The width of the unit: "in 3 months", "in 3 mo.", "in 3mo". */
export const enum ReldatefmtStyle {
  Long,
  Short,
  Narrow,
}

/** A text that keeps its combining marks in canonical order. A failure to grow drops it, which `with_buffer` reports. */
export class ReorderingBuffer implements Value {
  constructor(
    readonly impl_: Pinned<Normalizer2Impl>,
    /** The destination's buffer. Empty once the text is on the heap. */
    public borrowed: Lasting<u16[]>,
    /** The text if it is on the heap, else empty. */
    readonly heap: Inline<Pinned<Vec<u16>>>,
    public len: usize,
    /** 0 after a failure to grow. */
    public maxLen: usize,
    public reorderStart: usize,
    public lastCc: u8,
    /** An insertion has reached `BULK_INSERT_THRESHOLD` since the last call of `bulk_insert_marks`. */
    public prefersBulkInsert: boolean,
  ) {}
}

export const enum ReprKind {
  Inline,
  Heap,
}
export type Repr =
  | { readonly kind: ReprKind.Inline; readonly length: u8; readonly units: Lasting<u16[]> }
  | { readonly kind: ReprKind.Heap; readonly value: Pinned<Vec<u16>> };

export class Request implements Value {
  constructor(
    readonly skeleton: Inline<Pinned<Skeleton>>,
    readonly usesCapJ: boolean,
    readonly options: i32,
  ) {}
}

export class ResourceArray implements Value {
  constructor(
    readonly origin: ResourceValue,
    readonly items: Items,
  ) {}
}

export class ResourceData implements Value {
  constructor(
    public bytes: Bytes,
    public units: Bytes,
    public pool: Pinned<ResourceData> | null,
    public poolKeys: Bytes,
    readonly rootRes: u32,
    public localKeyLimit: i32,
    public poolStringIndexLimit: u32,
    public poolStringIndex16Limit: u32,
    public noFallback: boolean,
    public isPoolBundle: boolean,
    public usesPoolBundle: boolean,
  ) {}

  moved(): ResourceData {
    return new ResourceData(
      this.bytes,
      this.units,
      this.pool,
      this.poolKeys,
      this.rootRes,
      this.localKeyLimit,
      this.poolStringIndexLimit,
      this.poolStringIndex16Limit,
      this.noFallback,
      this.isPoolBundle,
      this.usesPoolBundle,
    );
  }
}

export class ResourceTable implements Value {
  unused: u8 = 0;

  constructor(
    readonly origin: ResourceValue,
    readonly keys: UresdataKeys,
    readonly items: Items,
  ) {}
}

export class ResourceValue implements Value {
  constructor(
    /** The bundle file that contains the resource. */
    readonly entry: Pinned<UResourceDataEntry>,
    /** The bundle file that was opened, in which an alias "/LOCALE/..." is resolved. */
    readonly validLocaleEntry: Pinned<UResourceDataEntry>,
    readonly res: u32,
  ) {}

  withRes(value: u32): ResourceValue {
    "use inline";
    return new ResourceValue(this.entry, this.validLocaleEntry, value);
  }
}
