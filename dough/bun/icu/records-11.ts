// Made by tools/from-rust/bun.sh.
import { u64 } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "../rust/buf.ts";
import { Vec } from "../rust/vec.ts";
import { CharstrSpan } from "./records-2.ts";
import type { DictionaryMatcher } from "./records-3.ts";
import { List } from "./records-5.ts";
import type { LocidStorage } from "./records-5.ts";
import { Matrix } from "./records-6.ts";
import { Opened } from "./records-7.ts";
import { ReldatefmtStyle } from "./records-8.ts";
import { SimpleModifier, SinkState, Stem } from "./records-9.ts";
import { UResOpenType, UResourceBundle, UnicodeSet, UnisetPropsNotation } from "./records-10.ts";
import type { TimeZone } from "./records-10.ts";

export const enum UnisetPropsTokenKind {
  /** `[`, `]`, `^`, `-`, `&`, `$` */
  Operator,
  CodePoint,
  /** `{...}` with zero or more than one element. A lead and a trail surrogate add up to a code point. */
  String,
  /** A property query. */
  Set,
}
export type UnisetPropsToken =
  | { readonly kind: UnisetPropsTokenKind.Operator; readonly value: u32 }
  | { readonly kind: UnisetPropsTokenKind.CodePoint; readonly first: u32; readonly second: UnisetPropsNotation }
  | { readonly kind: UnisetPropsTokenKind.String; readonly value: u32 | null }
  | { readonly kind: UnisetPropsTokenKind.Set; readonly value: Pinned<UnicodeSet> };

/** The `fields` table of a locale's bundle, merged with the tables of the parent bundles. */
export class UnitData implements Value {
  constructor(
    /** The concatenated strings of `<unit><style>/relative/<offset>`, such as "yesterday". */
    readonly names: Inline<Pinned<Vec<u16>>>,
    /** Start and limit in `names`, indexed by `name_index`. */
    readonly nameRanges: Inline<Pinned<Vec<usize>>>,
    /** The patterns of `<unit><style>/relativeTime/<tense>/<plural form>`, such as "in {0} days". */
    readonly numeric: Inline<Pinned<Vec<SimpleModifier>>>,
    /** Index into `numeric` or `NO_PATTERN`, indexed by `numeric_index`. */
    readonly numericIndexes: Inline<Pinned<Vec<u16>>>,
    /** An alias for one unit applies to all units of its style. */
    readonly fallbacks: Inline<Lasting<(ReldatefmtStyle | null)[]>, 3>,
  ) {}
}

export class UnitExtras implements Value {
  constructor(
    /** Sorted by name. */
    readonly stems: Pinned<Vec<Stem>>,
    readonly replacements: Pinned<Vec<CharstrSpan>>,
    readonly replacementChars: Pinned<Buf>,
    /** Total length of the replacements, each with its NUL. */
    readonly replacementsLength: usize,
  ) {}
}

export const enum UnitWidth {
  Narrow,
  Short,
  FullName,
  IsoCode,
  Formal,
  Hidden,
}

export class Units implements Value {
  constructor(
    readonly locale: LocidStorage,
    readonly width: UnitWidth,
    readonly bundle: Pinned<UResourceBundle>,
    readonly table: Bytes,
  ) {}
}

export class UnitsComplexconverterPart implements Value {
  constructor(
    /** Converts from the next bigger part, or from the input unit. */
    readonly converter: UnitsConverter,
    /** Position in the output unit's identifier. */
    readonly index: usize,
  ) {}
}

export const enum UnitsConverterKind {
  Special,
  Linear,
}
export type UnitsConverter =
  | { readonly kind: UnitsConverterKind.Special; readonly source: UnitsConverterMapping; readonly target: UnitsConverterMapping }
  | {
      readonly kind: UnitsConverterKind.Linear;
      readonly num: number;
      readonly den: number;
      readonly sourceOffset: number;
      readonly targetOffset: number;
    };

/** Conversion between a unit and its base unit, used if source or target has a special mapping. */
export const enum UnitsConverterMappingKind {
  Fraction,
  Beaufort,
  /** An unknown special mapping. */
  Identity,
}
export type UnitsConverterMapping =
  | { readonly kind: UnitsConverterMappingKind.Fraction; readonly first: number; readonly second: number }
  | { readonly kind: UnitsConverterMappingKind.Beaufort }
  | { readonly kind: UnitsConverterMappingKind.Identity };

/** The characters before which a comparison cannot start. */
export const enum UnsafeSetKind {
  Own,
  Other,
}
export type UnsafeSet =
  | { readonly kind: UnsafeSetKind.Own; readonly value: Pinned<UnicodeSet> }
  | { readonly kind: UnsafeSetKind.Other; readonly value: Pinned<UnicodeSet> };

export class UresbundSearch implements Value {
  constructor(
    public tree: Bytes | null,
    readonly defaultLocale: Bytes,
    readonly openType: UResOpenType,
    public opened: Opened,
    /** Whether the search has ended at an unusable bundle. */
    public hasFailed: boolean,
    /** Whether the last missing name is neither root nor a prefix of the default locale. */
    public tryDefault: boolean,
  ) {}
}

/** The key offsets of a table. The view extends to the end of the bundle. */
export const enum UresdataKeysKind {
  Offsets16,
  Offsets32,
}
export type UresdataKeys =
  | { readonly kind: UresdataKeysKind.Offsets16; readonly value: Bytes }
  | { readonly kind: UresdataKeysKind.Offsets32; readonly value: Bytes };

/** A variant: `raw`, normalized on output, followed by `suffix_count` copies of `suffix`. */
export class Variant implements Value {
  constructor(
    readonly raw: Bytes,
    readonly suffix: Bytes,
    readonly suffixCount: usize,
  ) {}

  withRaw(value: Bytes): Variant {
    "use inline";
    return new Variant(value, this.suffix, this.suffixCount);
  }

  withSuffix(value: Bytes): Variant {
    "use inline";
    return new Variant(this.raw, value, this.suffixCount);
  }

  withSuffixCount(value: usize): Variant {
    "use inline";
    return new Variant(this.raw, this.suffix, value);
  }
}

export class WeekData implements Value {
  constructor(
    readonly firstDayOfWeek: i32,
    readonly minimalDaysInFirstWeek: i32,
    readonly weekendOnset: i8,
    readonly weekendCease: i8,
    /** Whether the weekend has the whole of these two days. */
    readonly onsetIsWhole: boolean,
    readonly ceaseIsWhole: boolean,
  ) {}

  withFirstDayOfWeek(value: i32): WeekData {
    "use inline";
    return new WeekData(value, this.minimalDaysInFirstWeek, this.weekendOnset, this.weekendCease, this.onsetIsWhole, this.ceaseIsWhole);
  }

  withMinimalDaysInFirstWeek(value: i32): WeekData {
    "use inline";
    return new WeekData(this.firstDayOfWeek, value, this.weekendOnset, this.weekendCease, this.onsetIsWhole, this.ceaseIsWhole);
  }
}

export class Weights implements Value {
  unused: u8 = 0;

  constructor(
    readonly w: Matrix,
    readonly u: Matrix,
    readonly b: Matrix,
  ) {}

  moved(): Weights {
    return new Weights(this.w, this.u, this.b);
  }
}

export class WidthsDtfmtsymName implements Value {
  constructor(
    readonly wide: u32,
    readonly abbreviated: u32,
    readonly narrow: u32,
  ) {}
}

export class WidthsDtfmtsymNames10 implements Value {
  constructor(
    readonly wide: Inline<Lasting<u32[]>, 10>,
    readonly abbreviated: Inline<Lasting<u32[]>, 10>,
    readonly narrow: Inline<Lasting<u32[]>, 10>,
  ) {}

  moved(): WidthsDtfmtsymNames10 {
    return new WidthsDtfmtsymNames10(this.wide.slice(), this.abbreviated.slice(), this.narrow.slice());
  }
}

export class WidthsList implements Value {
  constructor(
    readonly wide: List,
    readonly abbreviated: List,
    readonly narrow: List,
  ) {}
}

/** For Thai, Lao, Burmese and Khmer. */
export class WordBreakEngine implements Value {
  unused: u8 = 0;

  constructor(
    readonly script: WordScript,
    readonly dictionary: DictionaryMatcher,
  ) {}
}

/** What `WordBreakEngine` needs to know about a script. */
export class WordScript implements Value {
  constructor(
    readonly script: i32,
    readonly beginsWord: (a: u32) => boolean,
    readonly endsWord: (a: u32) => boolean,
    readonly hasSuffixes: boolean,
    /** A shorter run is not divided. */
    readonly minRunLength: i32,
  ) {}
}

/** A text in a buffer, which moves to the heap when it outgrows that. If it cannot grow it is bogus: empty and unchangeable. */
export class WritableAlias implements Value {
  constructor(
    readonly buffer: Lasting<u16[]>,
    public len: usize,
    /** The text in state `Heap`, else empty. */
    readonly heap: Inline<Pinned<Vec<u16>>>,
    public state: SinkState,
  ) {}
}

export class Zone implements Value {
  unused: u8 = 0;

  constructor(readonly it: TimeZone) {}
}

export const enum ZoneIdKind {
  Static,
  Inline,
  Heap,
}
export type ZoneId =
  | { readonly kind: ZoneIdKind.Static; readonly value: Lasting<u16[]> }
  | { readonly kind: ZoneIdKind.Inline; readonly first: Lasting<u16[]>; readonly second: u8 }
  | { readonly kind: ZoneIdKind.Heap; readonly value: Pinned<Vec<u16>> };

export const enum ZoneStyle {
  Generic,
  Specific,
  LocalizedGmt,
  GenericLocation,
}

export class Room1024U64 implements Value {
  constructor(readonly all: Inline<Lasting<u64[]>, 1024>) {}
}

export class Room10U16 implements Value {
  constructor(readonly all: Inline<Lasting<u16[]>, 10>) {}
}

export class Room10U32 implements Value {
  constructor(readonly all: Inline<Lasting<u32[]>, 10>) {}
}

export class Room11U16 implements Value {
  constructor(readonly all: Inline<Lasting<u16[]>, 11>) {}
}

export class Room120U64 implements Value {
  constructor(readonly all: Inline<Lasting<u64[]>, 120>) {}
}

export class Room13U16 implements Value {
  constructor(readonly all: Inline<Lasting<u16[]>, 13>) {}
}

export class Room16U16 implements Value {
  constructor(readonly all: Inline<Lasting<u16[]>, 16>) {}
}

export class Room21U32 implements Value {
  constructor(readonly all: Inline<Lasting<u32[]>, 21>) {}
}

export class Room256Usize implements Value {
  constructor(readonly all: Inline<Lasting<usize[]>, 256>) {}
}

export class Room27Boolean implements Value {
  constructor(readonly all: Inline<Lasting<boolean[]>, 27>) {}
}

export class Room31U16 implements Value {
  constructor(readonly all: Inline<Lasting<u16[]>, 31>) {}
}

export class Room32U16 implements Value {
  constructor(readonly all: Inline<Lasting<u16[]>, 32>) {}
}

export class Room384U16 implements Value {
  constructor(readonly all: Inline<Lasting<u16[]>, 384>) {}
}

export class Room38U16 implements Value {
  constructor(readonly all: Inline<Lasting<u16[]>, 38>) {}
}

export class Room58U32 implements Value {
  constructor(readonly all: Inline<Lasting<u32[]>, 58>) {}
}

export class Room8U16 implements Value {
  constructor(readonly all: Inline<Lasting<u16[]>, 8>) {}
}

export class Room8U64 implements Value {
  constructor(readonly all: Inline<Lasting<u64[]>, 8>) {}
}

export class ThrownBailOut {
  constructor(readonly error: true) {}
}

export class ThrownFromBytesUntilNulError {
  constructor(readonly error: true) {}
}

export class ThrownFromBytesWithNulError {
  constructor(readonly error: true) {}
}

export class ThrownNulError {
  constructor(readonly error: usize) {}
}

export class ThrownU32 implements Value {
  constructor(readonly error: u32) {}
}

export class ThrownUErrorCode {
  constructor(readonly error: i32) {}
}
