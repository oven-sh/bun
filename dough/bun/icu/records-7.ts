// Made by tools/from-rust/bun.sh.
import { copyOver, i64, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "../rust/buf.ts";
import { Vec } from "../rust/vec.ts";
import { Records } from "../rust/records.ts";
import { AliasWalk, ArrayVecU89 } from "./records.ts";
import type { Alias } from "./records.ts";
import { CharstrSpan, CompactHandler, ComplexUnitsConverter, Complexity, ConstantMultiFieldModifier } from "./records-2.ts";
import type { CowU8s } from "./records-2.ts";
import { DecimalFormat, DecimalFormatSymbols, FastTrieU162, FcdUtf16Text, FinalZone } from "./records-3.ts";
import { Grouping, HashMapPtrUResourceDataEntryAndU32AndU32ResourceValue, History, ImmutablePatternModifier } from "./records-4.ts";
import { ListFormatter, LocalizedNumberFormatter, LongNameHandler } from "./records-5.ts";
import {
  Padder,
  ParsedPatternInfo,
  PatternModifier,
  PluralForm,
  PluralPart,
  PluralRules,
  RangePattern,
  RareSettings,
} from "./records-8.ts";
import type { PartType, RbnfKind } from "./records-8.ts";
import {
  RoundingImpl,
  RuleBasedNumberFormat,
  ScientificHandler,
  ScientificModifier,
  SimpleModifier,
  SimpleUnit,
  SingleUnitImpl,
} from "./records-9.ts";
import { StyleType, UFormattedNumberData, UNormalization2Mode, UlocKeytypeNames } from "./records-10.ts";
import type { Target, TzfmtPatternItem } from "./records-10.ts";
import { UnitExtras } from "./records-11.ts";

export class MeasunitExtraParser implements Value {
  constructor(
    readonly extras: UnitExtras,
    /** After an alias: the replacement and the text after the alias. */
    public source: CowU8s,
    public index: usize,
    public afterPer: boolean,
    /** Length of the tail of `source` that comes from the caller's identifier. */
    public callerLength: usize,
    /** Number of bytes that aliases inside replacements may still insert. */
    public nestedAliasBudget: usize,
  ) {}
}

export const enum MeasunitExtraTokenKind {
  Prefix,
  Per,
  Times,
  And,
  InitialPer,
  Power,
  SimpleUnit,
  /** An index into `UnitExtras::replacements`. */
  Alias,
  /** "100" or "1e6": the text up to the next "-", if no other token matches. */
  ConstantDenominator,
}
export type MeasunitExtraToken =
  | { readonly kind: MeasunitExtraTokenKind.Prefix; readonly value: i32 }
  | { readonly kind: MeasunitExtraTokenKind.Per }
  | { readonly kind: MeasunitExtraTokenKind.Times }
  | { readonly kind: MeasunitExtraTokenKind.And }
  | { readonly kind: MeasunitExtraTokenKind.InitialPer }
  | { readonly kind: MeasunitExtraTokenKind.Power; readonly value: i32 }
  | { readonly kind: MeasunitExtraTokenKind.SimpleUnit; readonly value: SimpleUnit }
  | { readonly kind: MeasunitExtraTokenKind.Alias; readonly value: usize }
  | { readonly kind: MeasunitExtraTokenKind.ConstantDenominator; readonly value: u64 };

export const enum MeasureUnitKind {
  None,
  Currency,
  Named,
  Per,
  Parsed,
}
export type MeasureUnit =
  | { readonly kind: MeasureUnitKind.None }
  | { readonly kind: MeasureUnitKind.Currency; readonly value: [u16, u16, u16] }
  | { readonly kind: MeasureUnitKind.Named; readonly value: Bytes }
  | { readonly kind: MeasureUnitKind.Per; readonly first: Bytes; readonly second: Bytes }
  | { readonly kind: MeasureUnitKind.Parsed; readonly value: Pinned<MeasureUnitImpl> };

export class MeasureUnitImpl implements Value {
  constructor(
    public complexity: Complexity,
    readonly singleUnits: Inline<Pinned<Vec<SingleUnitImpl>>>,
    /** Empty until `serialize` is called. */
    readonly identifier: Inline<Pinned<Buf>>,
    /** 0 if there is none. */
    public constantDenominator: u64,
  ) {}

  moved(): MeasureUnitImpl {
    return new MeasureUnitImpl(this.complexity, this.singleUnits.moved(), this.identifier.moved(), this.constantDenominator);
  }
}

/** Yields each run of literal text with the element that follows it. */
export class Message implements Value {
  constructor(
    readonly text: Lasting<u16[]>,
    readonly index: u32,
    readonly parts: Lasting<MessagepatternPart[]>,
  ) {}

  withIndex(value: u32): Message {
    "use inline";
    return new Message(this.text, value, this.parts);
  }

  withParts(value: Lasting<MessagepatternPart[]>): Message {
    "use inline";
    return new Message(this.text, this.index, value);
  }
}

export class MessagePattern implements Value {
  constructor(
    readonly text: Pinned<Vec<u16>>,
    readonly parts: Pinned<Vec<MessagepatternPart>>,
  ) {}
}

export class MessagepatternParser implements Value {
  constructor(
    readonly text: Lasting<u16[]>,
    readonly parts: Inline<Pinned<Vec<MessagepatternPart>>>,
    /** The number of values that are not integers of 16 bits, which is limited. */
    public doubleCount: i32,
  ) {}
}

/** The range `index..limit` of the pattern, which has fewer than 2^31 units. */
export class MessagepatternPart implements Value {
  constructor(
    readonly partType: PartType,
    readonly index: u32,
    readonly limit: u32,
  ) {}

  withPartType(value: PartType): MessagepatternPart {
    "use inline";
    return new MessagepatternPart(value, this.index, this.limit);
  }

  withLimit(value: u32): MessagepatternPart {
    "use inline";
    return new MessagepatternPart(this.partType, this.index, value);
  }
}

/** A choice, plural or select style that is being parsed. */
export class MessagepatternStyle implements Value {
  constructor(
    public styleType: StyleType,
    /** Index of the `Arg` part, or `None` if the style is the whole pattern. */
    public arg: usize | null,
    /** Index of the `MsgStart` part of the current message. */
    public msgStart: usize,
    public isEmpty: boolean,
    public hasOther: boolean,
  ) {}

  moved(): MessagepatternStyle {
    return new MessagepatternStyle(this.styleType, this.arg, this.msgStart, this.isEmpty, this.hasOther);
  }

  become(this: Pinned<MessagepatternStyle>, other: MessagepatternStyle): void {
    this.styleType = other.styleType;
    this.arg = other.arg;
    this.msgStart = other.msgStart;
    this.isEmpty = other.isEmpty;
    this.hasOther = other.hasOther;
  }
}

/** A period in which a zone belongs to a meta zone. */
export class MetaZonePeriod implements Value {
  constructor(
    readonly mzid: Lasting<u16[]>,
    readonly from: number,
    readonly to: number,
  ) {}
}

/** The affixes for one number: precomputed by the formatter, or built for this number. */
export const enum MiddleModifierKind {
  Borrowed,
  Owned,
}
export type MiddleModifier =
  | { readonly kind: MiddleModifierKind.Borrowed; readonly value: Pinned<ConstantMultiFieldModifier> }
  | { readonly kind: MiddleModifierKind.Owned; readonly value: Pinned<ConstantMultiFieldModifier> };

/** Builds patterns such as "3 ft, {0} in". */
export class MixedUnitLongNameHandler implements Value {
  constructor(
    readonly converter: Pinned<ComplexUnitsConverter>,
    readonly rules: Pinned<PluralRules>,
    readonly names: Pinned<Vec<NumberLongnamesNames>>,
    readonly integerFormatter: Pinned<LocalizedNumberFormatter>,
    readonly listFormatter: Pinned<ListFormatter>,
  ) {}
}

export class MixedValue implements Value {
  constructor(
    readonly handler: MixedUnitLongNameHandler,
    readonly measures: Inline<Pinned<Vec<i64>>>,
    /** `Some` after `select_names`. */
    public modifier: SimpleModifier | null,
  ) {}
}

/** The modifiers for one number, in the order in which they are applied. */
export class Modifiers implements Value {
  unused: u8 = 0;

  constructor(
    readonly inner: ScientificModifier | null,
    readonly middle: MiddleModifier,
    readonly outer: OuterModifier | null,
  ) {}
}

export class MonthInfo implements Value {
  constructor(
    /** 1-based. */
    readonly month: i32,
    readonly ordinalMonth: i32,
    readonly thisMoon: i32,
    readonly isLeapMonth: boolean,
  ) {}
}

export class NFRule implements Value {
  constructor(
    public baseValue: i64,
    public divisor: u64,
    readonly ruleText: Inline<Pinned<Vec<u16>>>,
    /** In the order of their positions. The second is `None` if the first is. */
    readonly substitutions: Inline<Lasting<(NFSubstitution | null)[]>, 2>,
    public pluralPart: Gc<Ref<PluralPart>> | null,
  ) {}

  moved(): NFRule {
    return new NFRule(this.baseValue, this.divisor, this.ruleText.moved(), this.substitutions.slice(), this.pluralPart);
  }
}

export class NFRuleSet implements Value {
  constructor(
    readonly rules: Inline<Pinned<Vec<Pinned<NFRule>>>>,
    /** For the base values -1 to -6. */
    readonly nonNumericalRules: Inline<Lasting<(Pinned<NFRule> | null)[]>, 6>,
    /** If true, the base values are denominators. */
    public isFractionRuleSet: boolean,
    /** Of the base values of a fraction rule set, or 0 if there is none. */
    public leastCommonMultiple: i64,
  ) {}

  moved(): NFRuleSet {
    return new NFRuleSet(this.rules.moved(), this.nonNumericalRules.slice(), this.isFractionRuleSet, this.leastCommonMultiple);
  }

  become(this: Pinned<NFRuleSet>, other: NFRuleSet): void {
    this.rules.become(other.rules);
    copyOver(this.nonNumericalRules, 0, other.nonNumericalRules);
    this.isFractionRuleSet = other.isFractionRuleSet;
    this.leastCommonMultiple = other.leastCommonMultiple;
  }
}

export class NFSubstitution implements Value {
  constructor(
    /** The position of the result in the rule text. */
    readonly pos: usize,
    readonly target: Target,
    readonly kind: RbnfKind,
  ) {}

  withKind(value: RbnfKind): NFSubstitution {
    "use inline";
    return new NFSubstitution(this.pos, this.target, value);
  }
}

/** A case-insensitive map from legacy names, BCP 47 names and aliases to entries. */
export class NameMap implements Value {
  constructor(
    readonly entries: Inline<Pinned<Vec<UlocKeytypeNames>>>,
    /** Names in lower case, each with the index of its entry. */
    readonly index: Inline<Pinned<Vec<[CharstrSpan, u32]>>>,
    readonly strings: Inline<Pinned<Buf>>,
  ) {}

  moved(): NameMap {
    return new NameMap(this.entries.moved(), this.index.moved(), this.strings.moved());
  }

  become(this: Pinned<NameMap>, other: NameMap): void {
    this.entries.become(other.entries);
    this.index.become(other.index);
    this.strings.become(other.strings);
  }
}

export const enum NameType {
  ExemplarLocation,
  LongGeneric,
  LongStandard,
  LongDaylight,
  ShortGeneric,
  ShortStandard,
  ShortDaylight,
}

export class NamesLoader implements Value {
  constructor(
    readonly names: Inline<Lasting<(Bytes | null)[]>, 7>,
    /** Also set by the no-inheritance marker, which leaves the name absent. */
    readonly isFound: Inline<Lasting<boolean[]>, 7>,
  ) {}
}

export class NfdIterator implements Value {
  constructor(
    readonly text: Pinned<FcdUtf16Text>,
    readonly decomposition: Inline<Lasting<u16[]>, 31>,
    /** The unread part of `decomposition`. */
    public unread: [usize, usize],
  ) {}
}

export class Normalizer2 implements Value {
  constructor(
    readonly impl_: Pinned<Normalizer2Impl>,
    readonly mode: UNormalization2Mode,
  ) {}
}

export class Normalizer2Impl implements Value {
  constructor(
    public minDecompNoCp: u16,
    readonly minCompNoMaybeCp: u16,
    readonly minYesNo: u16,
    readonly minYesNoMappingsOnly: u16,
    readonly minNoNo: u16,
    readonly minNoNoCompBoundaryBefore: u16,
    readonly minNoNoCompNoMaybeCc: u16,
    readonly minNoNoEmpty: u16,
    readonly limitNoNo: u16,
    readonly centerNoNoDelta: u16,
    readonly minMaybeNo: u16,
    readonly minMaybeYes: u16,
    readonly normTrie: FastTrieU162,
    readonly serializedTrie: Bytes,
    /** Reaches to the end of the item. */
    readonly extraData: Bytes,
  ) {}

  moved(): Normalizer2Impl {
    return new Normalizer2Impl(
      this.minDecompNoCp,
      this.minCompNoMaybeCp,
      this.minYesNo,
      this.minYesNoMappingsOnly,
      this.minNoNo,
      this.minNoNoCompBoundaryBefore,
      this.minNoNoCompNoMaybeCc,
      this.minNoNoEmpty,
      this.limitNoNo,
      this.centerNoNoDelta,
      this.minMaybeNo,
      this.minMaybeYes,
      this.normTrie,
      this.serializedTrie,
      this.extraData,
    );
  }
}

export const enum NumberCompactEntryKind {
  Missing,
  /** The pattern "0": use the non-compact pattern and ignore parent locales. */
  UseFallback,
  /** Index into `CompactData::patterns`. It fits because each entry adds at most one pattern. */
  Pattern,
}
export type NumberCompactEntry =
  | { readonly kind: NumberCompactEntryKind.Missing }
  | { readonly kind: NumberCompactEntryKind.UseFallback }
  | { readonly kind: NumberCompactEntryKind.Pattern; readonly value: u8 };

export class NumberFluentLayout implements Value {
  constructor(
    /** -1 if there is no maximum. */
    readonly maxIntegerDigits: i32,
    readonly alwaysShowsDecimal: boolean,
    readonly padder: Padder | null,
  ) {}
}

export const enum NumberFluentNotationKind {
  Simple,
  Scientific,
  Compact,
}
export type NumberFluentNotation =
  | { readonly kind: NumberFluentNotationKind.Simple }
  | { readonly kind: NumberFluentNotationKind.Scientific; readonly value: ScientificHandler }
  | { readonly kind: NumberFluentNotationKind.Compact; readonly isLong: boolean };

export const enum NumberFormatKind {
  Decimal,
  RuleBased,
}
export type NumberFormat =
  | { readonly kind: NumberFormatKind.Decimal; readonly value: Pinned<DecimalFormat> }
  | { readonly kind: NumberFormatKind.RuleBased; readonly value: RuleBasedNumberFormat };

export class NumberFormatterImpl implements Value {
  constructor(
    readonly writer: NumberWriter,
    /** The numbering system whose patterns apply. */
    readonly nsName: Inline<Pinned<ArrayVecU89>>,
    readonly scale: i32,
    readonly rounder: Inline<Pinned<RoundingImpl>>,
    readonly minIntegerDigits: i32,
    readonly scientific: ScientificHandler | null,
    readonly longNames: Pinned<LongNameHandler> | null,
    readonly compact: Pinned<CompactHandler> | null,
    readonly pattern: Inline<Pinned<ParsedPatternInfo>>,
    readonly patternModifier: Inline<Pinned<PatternModifier>>,
    /** `None` for `BuildMode::OneShot`. */
    readonly immutable: ImmutablePatternModifier | null,
    readonly rare: Pinned<RareSettings> | null,
  ) {}

  moved(): NumberFormatterImpl {
    return new NumberFormatterImpl(
      this.writer,
      this.nsName.copy(),
      this.scale,
      this.rounder.copy(),
      this.minIntegerDigits,
      this.scientific,
      this.longNames,
      this.compact,
      this.pattern.moved(),
      this.patternModifier.moved(),
      this.immutable,
      this.rare,
    );
  }
}

/** The names of a numerator or a denominator. */
export const enum NumberLongnamesNamesKind {
  BuiltIn,
  Composed,
  /** There is no unit on this side. */
  Empty,
}
export type NumberLongnamesNames =
  | { readonly kind: NumberLongnamesNamesKind.BuiltIn; readonly value: Lasting<(Bytes | null)[]> }
  | { readonly kind: NumberLongnamesNamesKind.Composed; readonly value: Lasting<(Pinned<Vec<u16>> | null)[]> }
  | { readonly kind: NumberLongnamesNamesKind.Empty };

export class NumberPatternstringParser implements Value {
  constructor(
    public pattern: Lasting<u16[]>,
    public offset: usize,
  ) {}
}

export class NumberRangeFormatterImpl implements Value {
  constructor(
    readonly formatter: Inline<Pinned<NumberFormatterImpl>>,
    /** `None` if nothing is collapsed. */
    readonly approximatelyFormatter: Pinned<NumberFormatterImpl> | null,
    /** Only two different numbers need it. */
    readonly rangePattern: RangePattern | null,
    readonly pluralRanges: Inline<Lasting<Lasting<(PluralForm | null)[]>[]>, 6>,
  ) {}

  moved(): NumberRangeFormatterImpl {
    return new NumberRangeFormatterImpl(
      this.formatter.moved(),
      this.approximatelyFormatter,
      this.rangePattern,
      this.pluralRanges.map<Lasting<(PluralForm | null)[]>>(x => x.slice()).slice(),
    );
  }
}

/** What a token sets. No two tokens may set the same. */
export const enum NumberSkeletonsSetting {
  Unit,
  Scale,
  Width,
  Mode,
  Integer,
  Precision,
  Notation,
  Sign,
  Group,
}

export class NumberWriter implements Value {
  constructor(
    readonly grouping: Grouping | null,
    readonly isCurrency: boolean,
    readonly alwaysShowsDecimal: boolean,
    readonly currencyAsDecimal: Pinned<Vec<u16>> | null,
    readonly symbols: Pinned<DecimalFormatSymbols>,
  ) {}
}

export class NumberingSystem implements Value {
  constructor(
    readonly description: Inline<Pinned<Vec<u16>>>,
    readonly radix: i32,
    readonly isAlgorithmic: boolean,
    readonly name: Inline<Pinned<ArrayVecU89>>,
  ) {}

  moved(): NumberingSystem {
    return new NumberingSystem(this.description.moved(), this.radix, this.isAlgorithmic, this.name.copy());
  }
}

export class Numbers implements Value {
  constructor(
    readonly formatter: Inline<Pinned<LocalizedNumberFormatter>>,
    readonly result: Inline<Pinned<UFormattedNumberData>>,
  ) {}
}

/** `Always` gives "in 1 day", `Auto` gives "tomorrow". */
export const enum Numeric {
  Always,
  Auto,
}

export class NumsysNameEnumeration implements Value {
  constructor(
    readonly names: Lasting<Pinned<Vec<u16>>[]>,
    readonly position: usize,
  ) {}

  withPosition(value: usize): NumsysNameEnumeration {
    "use inline";
    return new NumsysNameEnumeration(this.names, value);
  }
}

/** The patterns for one sign. */
export class OffsetPatterns implements Value {
  constructor(
    readonly h: Pinned<Vec<TzfmtPatternItem>> | null,
    readonly hm: Pinned<Vec<TzfmtPatternItem>> | null,
    readonly hms: Pinned<Vec<TzfmtPatternItem>> | null,
  ) {}
}

export class OlsonTimeZone implements Value {
  constructor(
    /** The index of the ID in Names. */
    readonly index: usize,
    readonly canonicalId: Lasting<u16[]>,
    readonly history: Inline<Pinned<History>>,
    readonly finalZone: FinalZone | null,
  ) {}
}

/** Where a `..._and_tell` function found its result. */
export const enum Opened {
  Requested,
  /** A bundle: a parent of the requested locale, which can be root. An item: in an ancestor that is not `Default`. */
  Parent,
  /** A bundle: the default locale, one of its parents, or root as the last resort. An item: in the default locale or root. */
  Default,
}

export class OuterModifier implements Value {
  constructor(
    readonly byPlural: Lasting<(SimpleModifier | null)[]>,
    readonly plural: PluralForm,
  ) {}
}

/** The walks that wait for the target of their current item. The first one has keys left. */
export class OuterWalks implements Value {
  constructor(
    readonly walks: Inline<Pinned<Records<AliasWalk>>>,
    public count: u32,
    /** The targets of aliases with keys. Without them nested aliases can take exponential time. */
    public targets: HashMapPtrUResourceDataEntryAndU32AndU32ResourceValue,
  ) {}
}

/** The rule set of the rule that is being parsed. */
export class Owner implements Value {
  constructor(
    readonly ruleSet: usize,
    readonly isFractionRuleSet: boolean,
    /** A description has fewer than 2^31 units. */
    readonly predecessor: u32 | null,
  ) {}
}

export class PackedStrs1576 implements Value {
  constructor(
    /** 0, then the end offset of each string. */
    readonly bounds: Inline<Lasting<u16[]>, 15>,
    readonly bytes: Inline<Bytes, 76>,
  ) {}
}

export class PackedStrs16166 implements Value {
  constructor(
    /** 0, then the end offset of each string. */
    readonly bounds: Inline<Lasting<u16[]>, 16>,
    readonly bytes: Inline<Bytes, 166>,
  ) {}
}

export class PackedStrs2393915 implements Value {
  constructor(
    /** 0, then the end offset of each string. */
    public bounds: Lasting<u16[]>,
    readonly bytes: Bytes,
  ) {}
}

export class PackedStrs33142 implements Value {
  constructor(
    /** 0, then the end offset of each string. */
    readonly bounds: Inline<Lasting<u16[]>, 33>,
    readonly bytes: Inline<Bytes, 142>,
  ) {}
}
