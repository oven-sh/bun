// Made by tools/from-rust/bun.sh.
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "../rust/buf.ts";
import { Vec } from "../rust/vec.ts";
import { ArrayVecU8129, BMPSet } from "./records.ts";
import { Case, CaseLocale, CharstrSpan } from "./records-2.ts";
import type { CowU32s } from "./records-2.ts";
import { DecimalQuantity } from "./records-3.ts";
import { FormattedValueStringBuilderImpl, HashMapU16sAndOptionU16sAndBoolVecU16 } from "./records-4.ts";
import { LoadedNames } from "./records-5.ts";
import type { LocidStorage } from "./records-5.ts";
import { Message, OffsetPatterns, OlsonTimeZone } from "./records-7.ts";
import type { NumberFormat } from "./records-7.ts";
import { ReldatefmtStyle, ResourceData, ResourceValue } from "./records-8.ts";
import type { Repr } from "./records-8.ts";
import { SimpleFormatter, Slot, SmallChars } from "./records-9.ts";
import type { ZoneId } from "./records-11.ts";
import { put11, put15, put3, put4, put8 } from "./members.ts";

export class StringTrieU8s implements Value {
  constructor(
    readonly units: Bytes,
    readonly pos: usize,
    /** Remaining length of a linear-match node, 0 if `pos` is the start of a node. `None` after a mismatch. */
    readonly remaining: u8 | null,
  ) {}

  withRemaining(value: u8 | null): StringTrieU8s {
    "use inline";
    return new StringTrieU8s(this.units, this.pos, value);
  }

  withPos(value: usize): StringTrieU8s {
    "use inline";
    return new StringTrieU8s(this.units, value, this.remaining);
  }
}

/** The element at which the parser of a style has stopped. */
export const enum StyleStepKind {
  /** A message, with the start of its text. */
  Message,
  /** The closing brace of the argument, or the end of the pattern. */
  End,
}
export type StyleStep =
  { readonly kind: StyleStepKind.Message; readonly value: usize } | { readonly kind: StyleStepKind.End; readonly value: usize };

export const enum StyleType {
  Choice,
  /** Also "selectordinal" */
  Plural,
  Select,
}

/** A subtag, keyword or other short string of at most `N` bytes, stored inline and padded with NULs. */
export class Subtag11 implements Value {
  constructor(
    readonly bytes: Inline<Bytes, 11>,
    public len: u8,
  ) {}

  copy(): Subtag11 {
    return new Subtag11(this.bytes.slice(), this.len);
  }

  moved(): Subtag11 {
    return new Subtag11(this.bytes.slice(), this.len);
  }

  become(this: Pinned<Subtag11>, other: Subtag11): void {
    put11(this.bytes, 0, other.bytes);
    this.len = other.len;
  }
}

/** A subtag, keyword or other short string of at most `N` bytes, stored inline and padded with NULs. */
export class Subtag15 implements Value {
  constructor(
    readonly bytes: Inline<Bytes, 15>,
    public len: u8,
  ) {}

  copy(): Subtag15 {
    return new Subtag15(this.bytes.slice(), this.len);
  }

  become(this: Pinned<Subtag15>, other: Subtag15): void {
    put15(this.bytes, 0, other.bytes);
    this.len = other.len;
  }
}

/** A subtag, keyword or other short string of at most `N` bytes, stored inline and padded with NULs. */
export class Subtag156 implements Value {
  constructor(
    readonly bytes: Inline<Bytes, 156>,
    public len: u8,
  ) {}

  copy(): Subtag156 {
    return new Subtag156(this.bytes.slice(), this.len);
  }
}

/** A subtag, keyword or other short string of at most `N` bytes, stored inline and padded with NULs. */
export class Subtag24 implements Value {
  constructor(
    readonly bytes: Inline<Bytes, 24>,
    public len: u8,
  ) {}

  copy(): Subtag24 {
    return new Subtag24(this.bytes.slice(), this.len);
  }
}

/** A subtag, keyword or other short string of at most `N` bytes, stored inline and padded with NULs. */
export class Subtag3 implements Value {
  constructor(
    readonly bytes: Inline<Bytes, 3>,
    public len: u8,
  ) {}

  copy(): Subtag3 {
    return new Subtag3(this.bytes.slice(), this.len);
  }

  moved(): Subtag3 {
    return new Subtag3(this.bytes.slice(), this.len);
  }

  become(this: Pinned<Subtag3>, other: Subtag3): void {
    put3(this.bytes, 0, other.bytes);
    this.len = other.len;
  }
}

/** A subtag, keyword or other short string of at most `N` bytes, stored inline and padded with NULs. */
export class Subtag4 implements Value {
  constructor(
    readonly bytes: Inline<Bytes, 4>,
    public len: u8,
  ) {}

  moved(): Subtag4 {
    return new Subtag4(this.bytes.slice(), this.len);
  }

  copy(): Subtag4 {
    return new Subtag4(this.bytes.slice(), this.len);
  }

  become(this: Pinned<Subtag4>, other: Subtag4): void {
    put4(this.bytes, 0, other.bytes);
    this.len = other.len;
  }
}

/** A subtag, keyword or other short string of at most `N` bytes, stored inline and padded with NULs. */
export class Subtag8 implements Value {
  constructor(
    readonly bytes: Inline<Bytes, 8>,
    public len: u8,
  ) {}

  moved(): Subtag8 {
    return new Subtag8(this.bytes.slice(), this.len);
  }

  become(this: Pinned<Subtag8>, other: Subtag8): void {
    put8(this.bytes, 0, other.bytes);
    this.len = other.len;
  }

  copy(): Subtag8 {
    return new Subtag8(this.bytes.slice(), this.len);
  }
}

/** A subtag, keyword or other short string of at most `N` bytes, stored inline and padded with NULs. */
export class Subtag96 implements Value {
  constructor(
    readonly bytes: Inline<Bytes, 96>,
    public len: u8,
  ) {}

  copy(): Subtag96 {
    return new Subtag96(this.bytes.slice(), this.len);
  }
}

/** The raw subtags at the start of a locale ID. A missing subtag is empty. ICU4C: uloc.cpp, ulocimp_getSubtags */
export class Subtags implements Value {
  constructor(
    readonly language: Bytes,
    readonly script: Bytes,
    readonly region: Bytes,
    readonly rest: Bytes,
  ) {}
}

export class SuccessorsReldatefmtStyleFn implements Value {
  constructor(
    public next: ReldatefmtStyle | null,
    public succ: (a: ReldatefmtStyle) => ReldatefmtStyle | null,
  ) {}
}

export class SuccessorsU32Fn implements Value {
  constructor(
    public next: u32 | null,
    public succ: (a: u32) => u32 | null,
  ) {}
}

export class SuccessorsU8sFn implements Value {
  constructor(
    public next: Bytes | null,
    public succ: (a: Bytes) => Bytes | null,
  ) {}
}

export class SuccessorsUResourceDataEntryFn implements Value {
  constructor(
    public next: Pinned<UResourceDataEntry> | null,
    public succ: (a: Pinned<UResourceDataEntry>) => Pinned<UResourceDataEntry> | null,
  ) {}
}

export class SuccessorsUsizeFn implements Value {
  constructor(
    public next: usize | null,
    public succ: (a: usize) => usize | null,
  ) {}
}

export const enum SuffixKind {
  Hexadecimal,
  /** One element of each list. */
  Factorized,
}
export type Suffix =
  | { readonly kind: SuffixKind.Hexadecimal; readonly digits: u8 }
  | { readonly kind: SuffixKind.Factorized; readonly factors: Bytes; readonly elements: Pinned<Vec<Bytes>> };

export class TZEnumeration implements Value {
  constructor(
    /** Indexes into Names. */
    readonly map: CowU32s,
    public pos: usize,
  ) {}
}

/** The tables and options that one comparison uses. */
export class Tables implements Value {
  constructor(
    /** The table without its header. */
    readonly table: Bytes,
    readonly primaries: Lasting<u16[]>,
    readonly variableTop: u32,
    readonly options: i32,
  ) {}
}

/** The formatter of the number that a substitution computes. */
export const enum TargetKind {
  RuleSet,
  /** An index into `Formats::decimal` */
  NumberFormat,
  /** The description is invalid, and `RuleParser::extract_substitutions` has discarded the error. */
  None,
}
export type Target =
  | { readonly kind: TargetKind.RuleSet; readonly value: usize }
  | { readonly kind: TargetKind.NumberFormat; readonly value: usize }
  | { readonly kind: TargetKind.None };

export const enum TimeRuleType {
  Wall,
  Standard,
  Utc,
}

export const enum TimeZoneKind {
  Fixed,
  Olson,
}
export type TimeZone =
  | { readonly kind: TimeZoneKind.Fixed; readonly id: ZoneId; readonly rawOffset: i32 }
  | { readonly kind: TimeZoneKind.Olson; readonly value: Pinned<OlsonTimeZone> };

export class TimeZoneFormat implements Value {
  constructor(
    readonly locale: LocidStorage,
    readonly timeZoneNames: Pinned<TimeZoneNames>,
    public timeZoneGenericNames: Pinned<TimeZoneGenericNames> | null,
    readonly gmtPatternPrefix: Inline<Pinned<Vec<u16>>>,
    readonly gmtPatternSuffix: Inline<Pinned<Vec<u16>>>,
    readonly positivePatterns: OffsetPatterns,
    readonly negativePatterns: OffsetPatterns,
    readonly gmtOffsetDigits: Inline<Lasting<u32[]>, 10>,
  ) {}
}

export class TimeZoneGenericNames implements Value {
  constructor(
    readonly locale: LocidStorage,
    readonly timeZoneNames: Pinned<TimeZoneNames>,
    readonly regionFormat: Inline<Pinned<SimpleFormatter>>,
    readonly fallbackFormat: Inline<Pinned<SimpleFormatter>>,
    readonly targetRegion: Inline<Pinned<ArrayVecU8129>>,
    /** Mutex order: before the lock of `time_zone_names`. */
    public cache: HashMapU16sAndOptionU16sAndBoolVecU16,
  ) {}

  moved(): TimeZoneGenericNames {
    return new TimeZoneGenericNames(
      this.locale,
      this.timeZoneNames,
      this.regionFormat.moved(),
      this.fallbackFormat.moved(),
      this.targetRegion.copy(),
      this.cache,
    );
  }
}

/** Every getter returns an empty name if the data has none. */
export class TimeZoneNames implements Value {
  constructor(
    readonly zoneStrings: Inline<Pinned<UResourceBundle>>,
    readonly loaded: Inline<Pinned<LoadedNames>>,
  ) {}

  moved(): TimeZoneNames {
    return new TimeZoneNames(this.zoneStrings.moved(), this.loaded.moved());
  }
}

/** In milliseconds. */
export class TimeZoneRule implements Value {
  constructor(
    readonly rawOffset: i32,
    readonly dstSavings: i32,
  ) {}
}

export class TimeZoneTransition implements Value {
  constructor(
    readonly time: number,
    readonly from: TimeZoneRule,
    readonly to: TimeZoneRule,
  ) {}
}

/** Iterator over the runs of one code unit and the quoted literals of a pattern, each with its first unit. */
export class Tokens implements Value {
  constructor(public value: Lasting<u16[]>) {}
}

export const enum TzfmtPatternItemKind {
  Text,
  Hour,
  Minute,
  Second,
}
export type TzfmtPatternItem =
  | { readonly kind: TzfmtPatternItemKind.Text; readonly value: Repr }
  | { readonly kind: TzfmtPatternItemKind.Hour }
  | { readonly kind: TzfmtPatternItemKind.Minute }
  | { readonly kind: TzfmtPatternItemKind.Second };

/** A trie of any type and value width. */
export class UCPTrie implements Value {
  constructor(
    public index: Bytes,
    readonly data: Bytes,
    readonly dataLength: usize,
    readonly valueWidth: u16,
    /** The end of the fast data blocks. */
    readonly fastLimit: u32,
    readonly index1: u32,
    readonly highStart: u32,
    readonly index3NullOffset: usize,
    readonly dataNullOffset: usize,
  ) {}
}

/** `UDataInfo` as C reads it on this platform: `size` is not swapped for data of the opposite byte order. */
export class UDataInfo implements Value {
  constructor(
    readonly size: u16,
    readonly isBigEndian: u8,
    readonly charsetFamily: u8,
    readonly sizeofUchar: u8,
    readonly dataFormat: [u32],
    readonly formatVersion: [u32],
    readonly dataVersion: [u32],
  ) {}
}

export class UDataMemory implements Value {
  constructor(
    readonly info: UDataInfo,
    /** `udata_getMemory`: the bytes after the header. */
    public memory: Bytes,
  ) {}
}

export class UFormattedNumberData implements Value {
  constructor(
    readonly base: Inline<Pinned<FormattedValueStringBuilderImpl>>,
    /** The input, and after formatting the scaled and rounded number. */
    readonly quantity: Inline<Pinned<DecimalQuantity>>,
  ) {}
}

export class UFormattedNumberRangeData implements Value {
  constructor(
    readonly base: Inline<Pinned<FormattedValueStringBuilderImpl>>,
    readonly quantity1: Inline<Pinned<DecimalQuantity>>,
    readonly quantity2: Inline<Pinned<DecimalQuantity>>,
  ) {}
}

/** An enumeration of NUL-terminated keywords, up to the first empty one. */
export class UKeywordsContext implements Value {
  constructor(
    readonly keywords: Inline<Pinned<Buf>>,
    public current: usize,
  ) {}
}

export const enum UNormalization2Mode {
  Compose,
  Decompose,
}

/** The data of a property, which determine the code points at which the value can change. */
export const enum UPropertySource {
  Char,
  PropsVec,
  Case,
  Bidi,
  CharAndPropsVec,
  CaseAndNorm,
  Nfc,
  Nfkc,
  NfkcCf,
  Inpc,
  Insc,
  Vo,
  Emoji,
  Idsu,
  IdCompatMath,
  Block,
  Mcm,
}

export const enum UResOpenType {
  /** Falls back to the parents, then to the default locale, then to root. */
  LocaleDefaultRoot,
  /** Skips the default locale and the table of parents. */
  LocaleRoot,
}

export class UResourceBundle implements Value {
  constructor(
    public resource: ResourceValue,
    /** `None` for the root table, an item of an array and an item at a path of several keys. See `keeps_places`. */
    public key: Bytes | null,
    /** The keys from the root table, like "calendar/gregorian/". See `keeps_places`. */
    public path: Pinned<SmallChars> | null,
    /** Whether `get_by_key` falls back to the root tables of the ancestors. */
    public hasFallback: boolean,
    /** The index of the next item of the iteration. */
    public next: usize,
    public size: usize,
  ) {}

  become(this: Pinned<UResourceBundle>, other: UResourceBundle): void {
    this.resource = other.resource;
    this.key = other.key;
    this.path = other.path;
    this.hasFallback = other.hasFallback;
    this.next = other.next;
    this.size = other.size;
  }

  moved(): UResourceBundle {
    return new UResourceBundle(this.resource, this.key, this.path, this.hasFallback, this.next, this.size);
  }
}

/** A loaded bundle file, or a placeholder for a missing one. It is never freed. */
export class UResourceDataEntry implements Value {
  constructor(
    readonly name: Bytes,
    readonly tree: Bytes | null,
    /** Set under the lock of the cache, after the links of the ancestors and only if it closes no cycle. */
    public parent: Pinned<UResourceDataEntry> | null,
    /** The final target of `%%ALIAS`. */
    public alias: Pinned<UResourceDataEntry> | null,
    readonly data: Inline<Pinned<ResourceData>>,
    /** `U_MISSING_RESOURCE_ERROR` for a placeholder, another error if the pool bundle or the alias is unusable. */
    public bogus: i32,
    /** Whether the root table can have a key like "%%Parent", which sorts before digits and letters. */
    public mayHaveLinks: boolean,
  ) {}
}

export const enum UStringTrieResult {
  NoMatch,
  NoValue,
  FinalValue,
  IntermediateValue,
}

export class UTrie2 implements Value {
  constructor(
    /** The index, followed by the data if that is 16-bit. Offsets of 16-bit data count from the start of the index. */
    readonly index: Bytes,
    readonly data32: Bytes,
    readonly indexLength: usize,
    readonly index2NullOffset: u16,
    readonly dataNullOffset: u16,
    readonly highStart: u32,
    readonly highValueIndex: usize,
  ) {}
}

export const enum UTrie2ValueBits {
  Bits16,
  Bits32,
}

/** The discriminant is the slot of the simple mapping in an `Exception`, and the position of the full mapping string. */
export const enum UcaseKind {
  Lower,
  Fold,
  Upper,
  Title,
}

/** A full case mapping for a language. */
export class UcaseMapping implements Value {
  constructor(
    readonly kind: UcaseKind,
    readonly locale: CaseLocale,
  ) {}
}

/** The slots of a `UHashtable`. They hold indexes into a list of entries that the owner keeps. */
export class UhashSlots implements Value {
  constructor(
    /** An empty list stands for `DEFAULT_SIZE` empty slots. */
    readonly slots: Inline<Pinned<Vec<Slot>>>,
    public count: usize,
  ) {}
}

/** A name of a key or a type. The C API returns pointers to names. */
export const enum UlocKeytypeNameKind {
  /** The resource key itself. */
  Key,
  /** A converted copy in `NameMap::strings`. */
  Converted,
}
export type UlocKeytypeName =
  | { readonly kind: UlocKeytypeNameKind.Key; readonly value: Bytes }
  | { readonly kind: UlocKeytypeNameKind.Converted; readonly value: CharstrSpan };

export class UlocKeytypeNames implements Value {
  constructor(
    readonly legacy: UlocKeytypeName,
    readonly bcp: UlocKeytypeName,
  ) {}

  withBcp(value: UlocKeytypeName): UlocKeytypeNames {
    "use inline";
    return new UlocKeytypeNames(this.legacy, value);
  }
}

export class UnamesMatcher implements Value {
  constructor(
    readonly rest: Bytes,
    /** The medial hyphen of U+1180 HANGUL JUNGSEONG O-E is significant, because U+116C is HANGUL JUNGSEONG OE. */
    readonly is1180: boolean,
    readonly last: u8,
  ) {}

  withLast(value: u8): UnamesMatcher {
    "use inline";
    return new UnamesMatcher(this.rest, this.is1180, value);
  }

  withRest(value: Bytes): UnamesMatcher {
    "use inline";
    return new UnamesMatcher(value, this.is1180, this.last);
  }
}

export class UnicodeSet implements Value {
  constructor(
    /** The starts and limits of the ranges, strictly ascending: `[a-cx]` is `[0x61, 0x64, 0x78, 0x79]`. */
    readonly list: Inline<Pinned<Vec<u32>>>,
    /** `Some` if the set is frozen. */
    public bmpSet: Pinned<BMPSet> | null,
  ) {}

  moved(): UnicodeSet {
    return new UnicodeSet(this.list.moved(), this.bmpSet);
  }

  become(this: Pinned<UnicodeSet>, other: UnicodeSet): void {
    this.list.become(other.list);
    this.bmpSet = other.bmpSet;
  }
}

export const enum UnisetPropsNotation {
  Literal,
  Escaped,
  /** `\N{LATIN SMALL LETTER A}`, `{a}` */
  InBraces,
}
