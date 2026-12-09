// Made by tools/from-rust/bun.sh.
import { u64 } from "dough";
import { Ref } from "../rust/core.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "../rust/buf.ts";
import { Vec } from "../rust/vec.ts";
import type { Aim } from "../rust/pointers.ts";
import { CacheKey } from "./records.ts";
import { CheckedArraySinkU16, Context } from "./records-2.ts";
import type { CollationiteratorSlotsU64408, CollationiteratorSlotsU84040 } from "./records-2.ts";
import { FastMapping } from "./records-3.ts";
import {
  HashMapCacheKeyUResourceDataEntry,
  HashMapI32DayPeriodRules,
  HashMapI32Unit,
  HashMapOptionU8s2Bool,
  HashMapPtrUResourceDataEntryAndU32AndU32ResourceValue,
  HashMapSubtag11Code11,
  HashMapSubtag3Code3,
  HashMapSubtag8Unit,
  HashMapU16sAndOptionU16sAndBoolVecU16,
  HashMapU16sMetaZonePeriods,
  HashMapU16sOptionBytesViewU162s7,
  HashMapU16sOptionU16s,
  HashMapU8sCharstrSpan,
  HashMapU8sLocale,
  HashMapU8sOptionDayPeriodRules,
  HashMapU8sU32,
  HashMapU8sU8s,
  HashMapU8sUnit,
  HashMapU8sUsize,
  HashMapVecU16Usize,
  HashMapVecU8ResourceArray,
  HashMapVecU8ResourceTable,
  HashMapVecU8ResultArcCacheDataUErrorCode,
  HashMapVecU8ResultArcCollationTailoringUErrorCode,
  HashMapVecU8ResultArcDateFormatSymbolsUErrorCode,
  HashMapVecU8ResultArcListPatternsUErrorCode,
  HashMapVecU8ResultArcLocaleDataUErrorCode,
  HashMapVecU8ResultArcNumberFormatUErrorCode,
  HashMapVecU8ResultArcPluralRulesUErrorCode,
  HashMapVecU8ResultArcSimpleNumbersUErrorCode,
  HashMapVecU8ResultArcTimeZoneGenericNamesUErrorCode,
  HashMapVecU8ResultArcTimeZoneNamesUErrorCode,
  HashMapVecU8ResultArcVecU16UErrorCode,
  HashMapVecU8VecRule,
} from "./records-4.ts";
import { Lsr } from "./records-5.ts";
import { Subtag11, Subtag3, Subtag8, UResourceDataEntry } from "./records-10.ts";

export class MapOccupiedEntryCacheKeyUResourceDataEntry implements Value {
  constructor(
    readonly map: Pinned<HashMapCacheKeyUResourceDataEntry>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntryI32DayPeriodRules implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapI32DayPeriodRules>>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntryI32Unit implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapI32Unit>>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntryOptionU8s2Bool implements Value {
  constructor(
    readonly map: Pinned<HashMapOptionU8s2Bool>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntryPtrUResourceDataEntryAndU32AndU32R28ea1p implements Value {
  constructor(
    readonly map: Aim<HashMapPtrUResourceDataEntryAndU32AndU32ResourceValue>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntrySubtag11Code11 implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapSubtag11Code11>>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntrySubtag3Code3 implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapSubtag3Code3>>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntrySubtag8Unit implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapSubtag8Unit>>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntryU16sAndOptionU16sAndBoolVecU16 implements Value {
  constructor(
    readonly map: Aim<HashMapU16sAndOptionU16sAndBoolVecU16>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntryU16sMetaZonePeriods implements Value {
  constructor(
    readonly map: Pinned<HashMapU16sMetaZonePeriods>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntryU16sOptionBytesViewU162s7 implements Value {
  constructor(
    readonly map: Pinned<HashMapU16sOptionBytesViewU162s7>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntryU16sOptionU16s implements Value {
  constructor(
    readonly map: Pinned<HashMapU16sOptionU16s>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntryU8sCharstrSpan implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapU8sCharstrSpan>>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntryU8sLocale implements Value {
  constructor(
    readonly map: Pinned<HashMapU8sLocale>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntryU8sOptionDayPeriodRules implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapU8sOptionDayPeriodRules>>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntryU8sU32 implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapU8sU32>>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntryU8sU8s implements Value {
  constructor(
    readonly map: Pinned<HashMapU8sU8s>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntryU8sUnit implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapU8sUnit>>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntryU8sUsize implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapU8sUsize>>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntryVecU16Usize implements Value {
  constructor(
    readonly map: Aim<HashMapVecU16Usize>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntryVecU8ResourceArray implements Value {
  constructor(
    readonly map: Aim<HashMapVecU8ResourceArray>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntryVecU8ResourceTable implements Value {
  constructor(
    readonly map: Aim<HashMapVecU8ResourceTable>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntryVecU8ResultArcCacheDataUErrorCode implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapVecU8ResultArcCacheDataUErrorCode>>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntryVecU8ResultArcCollationTailoringUErrorCode implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapVecU8ResultArcCollationTailoringUErrorCode>>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntryVecU8ResultArcDateFormatSymbolsUErrorCode implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapVecU8ResultArcDateFormatSymbolsUErrorCode>>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntryVecU8ResultArcListPatternsUErrorCode implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapVecU8ResultArcListPatternsUErrorCode>>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntryVecU8ResultArcLocaleDataUErrorCode implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapVecU8ResultArcLocaleDataUErrorCode>>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntryVecU8ResultArcNumberFormatUErrorCode implements Value {
  constructor(
    readonly map: Pinned<HashMapVecU8ResultArcNumberFormatUErrorCode>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntryVecU8ResultArcPluralRulesUErrorCode implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapVecU8ResultArcPluralRulesUErrorCode>>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntryVecU8ResultArcSimpleNumbersUErrorCode implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapVecU8ResultArcSimpleNumbersUErrorCode>>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntryVecU8ResultArcTimeZoneGenericNamesUErrorCode implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapVecU8ResultArcTimeZoneGenericNamesUErrorCode>>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntryVecU8ResultArcTimeZoneNamesUErrorCode implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapVecU8ResultArcTimeZoneNamesUErrorCode>>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntryVecU8ResultArcVecU16UErrorCode implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapVecU8ResultArcVecU16UErrorCode>>,
    readonly at: usize,
  ) {}
}

export class MapOccupiedEntryVecU8VecRule implements Value {
  constructor(
    readonly map: Pinned<HashMapVecU8VecRule>,
    readonly at: usize,
  ) {}
}

export class MapVacantEntryCacheKeyUResourceDataEntry implements Value {
  constructor(
    readonly map: Pinned<HashMapCacheKeyUResourceDataEntry>,
    readonly hash: u64,
    readonly key: CacheKey,
  ) {}
}

export class MapVacantEntryI32DayPeriodRules implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapI32DayPeriodRules>>,
    readonly hash: u64,
    readonly key: i32,
  ) {}
}

export class MapVacantEntryI32Unit implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapI32Unit>>,
    readonly hash: u64,
    readonly key: i32,
  ) {}
}

export class MapVacantEntryOptionU8s2Bool implements Value {
  constructor(
    readonly map: Pinned<HashMapOptionU8s2Bool>,
    readonly hash: u64,
    readonly key: [u8 | null, u8 | null],
  ) {}
}

export class MapVacantEntryPtrUResourceDataEntryAndU32AndU32ResourceValue implements Value {
  constructor(
    readonly map: Aim<HashMapPtrUResourceDataEntryAndU32AndU32ResourceValue>,
    readonly hash: u64,
    readonly key: [Pinned<UResourceDataEntry> | null, u32, u32],
  ) {}
}

export class MapVacantEntrySubtag11Code11 implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapSubtag11Code11>>,
    readonly hash: u64,
    readonly key: Inline<Pinned<Subtag11>>,
  ) {}
}

export class MapVacantEntrySubtag3Code3 implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapSubtag3Code3>>,
    readonly hash: u64,
    readonly key: Inline<Pinned<Subtag3>>,
  ) {}
}

export class MapVacantEntrySubtag8Unit implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapSubtag8Unit>>,
    readonly hash: u64,
    readonly key: Inline<Pinned<Subtag8>>,
  ) {}
}

export class MapVacantEntryU16sAndOptionU16sAndBoolVecU16 implements Value {
  constructor(
    readonly map: Aim<HashMapU16sAndOptionU16sAndBoolVecU16>,
    readonly hash: u64,
    readonly key: [Lasting<u16[]>, [Lasting<u16[]>, boolean] | null],
  ) {}
}

export class MapVacantEntryU16sMetaZonePeriods implements Value {
  constructor(
    readonly map: Pinned<HashMapU16sMetaZonePeriods>,
    readonly hash: u64,
    readonly key: Lasting<u16[]>,
  ) {}
}

export class MapVacantEntryU16sOptionBytesViewU162s7 implements Value {
  constructor(
    readonly map: Pinned<HashMapU16sOptionBytesViewU162s7>,
    readonly hash: u64,
    readonly key: Lasting<u16[]>,
  ) {}
}

export class MapVacantEntryU16sOptionU16s implements Value {
  constructor(
    readonly map: Pinned<HashMapU16sOptionU16s>,
    readonly hash: u64,
    readonly key: Lasting<u16[]>,
  ) {}
}

export class MapVacantEntryU8sCharstrSpan implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapU8sCharstrSpan>>,
    readonly hash: u64,
    readonly key: Bytes,
  ) {}
}

export class MapVacantEntryU8sLocale implements Value {
  constructor(
    readonly map: Pinned<HashMapU8sLocale>,
    readonly hash: u64,
    readonly key: Bytes,
  ) {}
}

export class MapVacantEntryU8sOptionDayPeriodRules implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapU8sOptionDayPeriodRules>>,
    readonly hash: u64,
    readonly key: Bytes,
  ) {}
}

export class MapVacantEntryU8sU32 implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapU8sU32>>,
    readonly hash: u64,
    readonly key: Bytes,
  ) {}
}

export class MapVacantEntryU8sU8s implements Value {
  constructor(
    readonly map: Pinned<HashMapU8sU8s>,
    readonly hash: u64,
    readonly key: Bytes,
  ) {}
}

export class MapVacantEntryU8sUnit implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapU8sUnit>>,
    readonly hash: u64,
    readonly key: Bytes,
  ) {}
}

export class MapVacantEntryU8sUsize implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapU8sUsize>>,
    readonly hash: u64,
    readonly key: Bytes,
  ) {}
}

export class MapVacantEntryVecU16Usize implements Value {
  constructor(
    readonly map: Aim<HashMapVecU16Usize>,
    readonly hash: u64,
    readonly key: Pinned<Vec<u16>>,
  ) {}
}

export class MapVacantEntryVecU8ResourceArray implements Value {
  constructor(
    readonly map: Aim<HashMapVecU8ResourceArray>,
    readonly hash: u64,
    readonly key: Pinned<Buf>,
  ) {}
}

export class MapVacantEntryVecU8ResourceTable implements Value {
  constructor(
    readonly map: Aim<HashMapVecU8ResourceTable>,
    readonly hash: u64,
    readonly key: Pinned<Buf>,
  ) {}
}

export class MapVacantEntryVecU8ResultArcCacheDataUErrorCode implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapVecU8ResultArcCacheDataUErrorCode>>,
    readonly hash: u64,
    readonly key: Pinned<Buf>,
  ) {}
}

export class MapVacantEntryVecU8ResultArcCollationTailoringUErrorCode implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapVecU8ResultArcCollationTailoringUErrorCode>>,
    readonly hash: u64,
    readonly key: Pinned<Buf>,
  ) {}
}

export class MapVacantEntryVecU8ResultArcDateFormatSymbolsUErrorCode implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapVecU8ResultArcDateFormatSymbolsUErrorCode>>,
    readonly hash: u64,
    readonly key: Pinned<Buf>,
  ) {}
}

export class MapVacantEntryVecU8ResultArcListPatternsUErrorCode implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapVecU8ResultArcListPatternsUErrorCode>>,
    readonly hash: u64,
    readonly key: Pinned<Buf>,
  ) {}
}

export class MapVacantEntryVecU8ResultArcLocaleDataUErrorCode implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapVecU8ResultArcLocaleDataUErrorCode>>,
    readonly hash: u64,
    readonly key: Pinned<Buf>,
  ) {}
}

export class MapVacantEntryVecU8ResultArcNumberFormatUErrorCode implements Value {
  constructor(
    readonly map: Pinned<HashMapVecU8ResultArcNumberFormatUErrorCode>,
    readonly hash: u64,
    readonly key: Pinned<Buf>,
  ) {}
}

export class MapVacantEntryVecU8ResultArcPluralRulesUErrorCode implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapVecU8ResultArcPluralRulesUErrorCode>>,
    readonly hash: u64,
    readonly key: Pinned<Buf>,
  ) {}
}

export class MapVacantEntryVecU8ResultArcSimpleNumbersUErrorCode implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapVecU8ResultArcSimpleNumbersUErrorCode>>,
    readonly hash: u64,
    readonly key: Pinned<Buf>,
  ) {}
}

export class MapVacantEntryVecU8ResultArcTimeZoneGenericNamesUErrorCode implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapVecU8ResultArcTimeZoneGenericNamesUErrorCode>>,
    readonly hash: u64,
    readonly key: Pinned<Buf>,
  ) {}
}

export class MapVacantEntryVecU8ResultArcTimeZoneNamesUErrorCode implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapVecU8ResultArcTimeZoneNamesUErrorCode>>,
    readonly hash: u64,
    readonly key: Pinned<Buf>,
  ) {}
}

export class MapVacantEntryVecU8ResultArcVecU16UErrorCode implements Value {
  constructor(
    readonly map: Gc<Ref<HashMapVecU8ResultArcVecU16UErrorCode>>,
    readonly hash: u64,
    readonly key: Pinned<Buf>,
  ) {}
}

export class MapVacantEntryVecU8VecRule implements Value {
  constructor(
    readonly map: Pinned<HashMapVecU8VecRule>,
    readonly hash: u64,
    readonly key: Pinned<Buf>,
  ) {}
}

/** The result of a full case mapping. */
export const enum MappedKind {
  Unchanged,
  CodePoint,
  /** At most three BMP characters. An empty string removes the character. */
  String,
}
export type Mapped =
  | { readonly kind: MappedKind.Unchanged }
  | { readonly kind: MappedKind.CodePoint; readonly value: u32 }
  | { readonly kind: MappedKind.String; readonly value: Bytes };

export class Mapper implements Value {
  constructor(
    readonly mapping: FastMapping,
    /** The current character starts at `at.start`. */
    readonly at: Inline<Pinned<Context>>,
    readonly dest: Pinned<CheckedArraySinkU16>,
    /** Start of the unchanged text that has not been written yet. */
    public unchanged: usize,
  ) {}
}

/** A node of the linked list of combining marks read by discontiguous contraction matching. */
export class Mark implements Value {
  constructor(
    /** `NO_CODE_POINT` after the mark has matched and was unlinked. */
    readonly c: u32,
    readonly previous: u32,
    readonly next: u32,
    /** `Text::position` after the mark. */
    readonly end: u32,
  ) {}

  withEnd(value: u32): Mark {
    "use inline";
    return new Mark(this.c, this.previous, this.next, value);
  }

  withNext(value: u32): Mark {
    "use inline";
    return new Mark(this.c, this.previous, value, this.end);
  }

  withPrevious(value: u32): Mark {
    "use inline";
    return new Mark(this.c, value, this.next, this.end);
  }
}

/** Rows of `d2` floats. */
export class Matrix implements Value {
  constructor(
    readonly data: Bytes,
    readonly d2: usize,
  ) {}
}

/** An entry of the likely subtags, in which the subtags of the input have replaced their counterparts. */
export class MaximizedLsr implements Value {
  constructor(
    /** The subtags, or as much of them as fits. */
    readonly short: Inline<Pinned<Lsr>>,
    public hasLongLanguage: boolean,
    public longScript: Bytes | null,
    public longRegion: Bytes | null,
  ) {}

  moved(): MaximizedLsr {
    return new MaximizedLsr(this.short.moved(), this.hasLongLanguage, this.longScript, this.longRegion);
  }
}

/** A list that does not allocate up to `N` items. */
export class MaybeStackU64408 implements Value {
  constructor(
    public length: usize,
    public stack: CollationiteratorSlotsU64408,
    /** Holds all items if there are more than `N`. */
    readonly heap: Inline<Pinned<Vec<u64>>>,
  ) {}

  moved(): MaybeStackU64408 {
    return new MaybeStackU64408(this.length, this.stack, this.heap.moved());
  }
}

/** A list that does not allocate up to `N` items. */
export class MaybeStackU84040 implements Value {
  constructor(
    public length: usize,
    public stack: CollationiteratorSlotsU84040,
    /** Holds all items if there are more than `N`. */
    readonly heap: Inline<Pinned<Buf>>,
  ) {}
}
