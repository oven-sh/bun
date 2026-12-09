// Made by tools/from-rust/bun.sh.
import { bitOf, subarray } from "dough";
import { Ref } from "../rust/core.ts";
import { NOTHING } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Vec } from "../rust/vec.ts";
import { Ptr } from "../rust/pointers.ts";
import { saturatingAddUsize } from "../rust/formatting.ts";
import {
  DynFormattedValue,
  DynIFixedDecimal,
  DynModifier,
  DynMultiplierProducer,
  DynResourceSink,
  DynStringEnumeration,
  DynTextSink,
} from "./abstract.ts";
import { CachedSegments, CalendarData } from "./records.ts";
import {
  CalendarNames,
  CheckedArraySinkU8,
  CompactData,
  ConstantMultiFieldModifier,
  ConstrainedFieldPosition,
  Cutoffs,
  DateIntervalSink,
} from "./records-2.ts";
import { DecimalQuantity, Factor, FixedDecimal, FormattedDateInterval, FormattedList } from "./records-3.ts";
import {
  FormattedStringBuilder,
  FormattedValueStringBuilderImpl,
  HashMapPtrUResourceDataEntryAndU32AndU32ResourceValue,
  HashMapU16sAndOptionU16sAndBoolVecU16,
  HashMapVecU16Usize,
  HashMapVecU8ResourceArray,
  HashMapVecU8ResourceTable,
  ItemKind,
  KeywordValues,
} from "./records-4.ts";
import type { Item } from "./records-4.ts";
import { ListPatternsSink, Loaded } from "./records-5.ts";
import { NamesLoader, Normalizer2, Normalizer2Impl, NumsysNameEnumeration, OuterWalks } from "./records-7.ts";
import { PluralForm, PluralKeywordEnumeration, PluralOperand, PowerOfTen, Regions, ResourceValue } from "./records-8.ts";
import { ScientificHandler, ScientificModifier, SimpleModifier, SmallChars, Spacing } from "./records-9.ts";
import { TZEnumeration, TimeZoneGenericNames } from "./records-10.ts";
import { ThrownFromBytesUntilNulError, ThrownFromBytesWithNulError, ThrownUErrorCode } from "./records-11.ts";
import { formattedValueStringBuilderImplNextPosition } from "./icu-i18n-formattedval-impl.ts";
import { smallCharsAdd, smallCharsAddAll } from "./icu-common-charstr.ts";
import { standardPluralRangesPut } from "./icu-i18n-pluralranges.ts";
import { addAll } from "./icu-common-ustrcase.ts";
import { formattedDateIntervalNextPosition } from "./icu-i18n-formattedval-iterimpl.ts";
import { formattedStringBuilderCharsWithNul } from "./icu-i18n-formatted-string-builder.ts";
import { compactDataPowerOfTen, compactDataPut } from "./icu-i18n-number-compact.ts";
import { scientificHandlerGetMultiplier, scientificModifierInsert } from "./icu-i18n-number-scientific.ts";
import { keywordValuesNext, keywordValuesPut } from "./icu-i18n-ucol-res-2.ts";
import { listPatternsSinkPut } from "./icu-i18n-listformatter.ts";
import { formattedListNextPosition } from "./icu-i18n-listformatter-2.ts";
import { calendarDataPut } from "./icu-i18n-dtfmtsym-2.ts";
import { constantMultiFieldModifierApply, simpleModifierApply } from "./icu-i18n-number-modifiers.ts";
import { decimalQuantityGetPluralOperand } from "./icu-i18n-number-decimalquantity-2.ts";
import { namesLoaderPut } from "./icu-i18n-tznames.ts";
import { dateIntervalSinkPut } from "./icu-i18n-dtitvinf.ts";
import { tzEnumerationNext } from "./icu-i18n-timezone.ts";
import { fixedDecimalGetPluralOperand, pluralKeywordEnumerationNext } from "./icu-i18n-plurrule-2.ts";
import { fromBytesUntilNul } from "./model-core-ffi.ts";
import { fnsCopyAt_U8 } from "./icu-common-slice-ext.ts";

export class CalendarDataAsResourceSink extends DynResourceSink {
  constructor(readonly it: Pinned<CalendarData>) {
    super();
  }

  put(a: ResourceValue): void {
    calendarDataPut(this.it, a);
  }
}

export class CalendarNamesAsStringEnumeration extends DynStringEnumeration {
  constructor(readonly it: Gc<Ref<CalendarNames>>) {
    super();
  }

  next(): Item | null {
    let result: Bytes | null;
    try {
      let x2: Bytes;
      if (this.it.value.current <= this.it.value.values.length) {
        const value: Bytes = this.it.value.values.room.subarray(this.it.value.current, this.it.value.values.length);
        x2 = value;
      } else {
        x2 = NOTHING;
      }
      result = fromBytesUntilNul(x2);
    } catch (e) {
      if (!(e instanceof ThrownFromBytesUntilNulError)) throw e;
      result = null;
    }
    this.it.value = this.it.value.withCurrent(this.it.value.current + (result !== null ? result.length + 1 : 0));
    return result !== null ? { kind: ItemKind.Chars, value: result } : null;
  }
}

export class CheckedArraySinkU8AsTextSink extends DynTextSink {
  constructor(readonly it: Gc<Ref<CheckedArraySinkU8>>) {
    super();
  }

  add(a: u8): void {
    const at = this.it.value.length;
    if (at < this.it.value.buffer.length) this.it.value.buffer[at] = a;
    this.it.value = this.it.value.withLength(saturatingAddUsize(this.it.value.length, 1));
  }

  addAll(a: Bytes): void {
    const at = Math.min(this.it.value.length, this.it.value.buffer.length);
    const spare: Bytes = this.it.value.buffer.subarray(at);
    const fits = Math.min(a.length, spare.length);
    let x: Bytes;
    if (fits <= a.length) {
      const value: Bytes = a.subarray(0, fits);
      x = value;
    } else {
      x = NOTHING;
    }
    fnsCopyAt_U8(spare, 0, x);
    this.it.value = this.it.value.withLength(saturatingAddUsize(this.it.value.length, a.length));
  }
}

export class CompactDataAsMultiplierProducer extends DynMultiplierProducer {
  constructor(readonly it: Pinned<CompactData>) {
    super();
  }

  getMultiplier(a: i32): i32 {
    const x: Pinned<PowerOfTen> | null = compactDataPowerOfTen(this.it, a);
    return x !== null ? x.multiplier : 0;
  }
}

export class CompactDataAsResourceSink extends DynResourceSink {
  constructor(readonly it: Pinned<CompactData>) {
    super();
  }

  put(a: ResourceValue): void {
    compactDataPut(this.it, a);
  }
}

export class ConstantMultiFieldModifierAsModifier extends DynModifier {
  constructor(readonly it: Pinned<ConstantMultiFieldModifier>) {
    super();
  }

  apply(a: Pinned<FormattedStringBuilder>, b: usize, c: usize): usize {
    return constantMultiFieldModifierApply(this.it, a, b, c);
  }
}

export class DateIntervalSinkAsResourceSink extends DynResourceSink {
  constructor(readonly it: Pinned<DateIntervalSink>) {
    super();
  }

  put(a: ResourceValue): void {
    dateIntervalSinkPut(this.it, a);
  }
}

export class DecimalQuantityAsIFixedDecimal extends DynIFixedDecimal {
  constructor(readonly it: Pinned<DecimalQuantity>) {
    super();
  }

  getPluralOperand(a: PluralOperand): number {
    return decimalQuantityGetPluralOperand(this.it, a);
  }
}

export class FixedDecimalAsIFixedDecimal extends DynIFixedDecimal {
  constructor(readonly it: Gc<Ref<FixedDecimal>>) {
    super();
  }

  getPluralOperand(a: PluralOperand): number {
    return fixedDecimalGetPluralOperand(this.it.value, a);
  }
}

export class FnAsResourceSink extends DynResourceSink {
  constructor(readonly it: (a: ResourceValue) => void) {
    super();
  }

  put(a: ResourceValue): void {
    this.it(a);
  }
}

export class FormattedDateIntervalAsFormattedValue extends DynFormattedValue {
  constructor(readonly it: Pinned<FormattedDateInterval>) {
    super();
  }

  terminatedText(): Lasting<u16[]> {
    return this.it.string_.all();
  }

  nextPosition(a: Pinned<ConstrainedFieldPosition>): boolean {
    return formattedDateIntervalNextPosition(this.it, a);
  }
}

export class FormattedListAsFormattedValue extends DynFormattedValue {
  constructor(readonly it: Pinned<FormattedList>) {
    super();
  }

  terminatedText(): Lasting<u16[]> {
    return formattedStringBuilderCharsWithNul(this.it.string_);
  }

  nextPosition(a: Pinned<ConstrainedFieldPosition>): boolean {
    return formattedListNextPosition(this.it, a);
  }
}

export class FormattedValueStringBuilderImplAsFormattedValue extends DynFormattedValue {
  constructor(readonly it: Pinned<FormattedValueStringBuilderImpl>) {
    super();
  }

  terminatedText(): Lasting<u16[]> {
    return formattedStringBuilderCharsWithNul(this.it.string_);
  }

  nextPosition(a: Pinned<ConstrainedFieldPosition>): boolean {
    return formattedValueStringBuilderImplNextPosition(this.it, a);
  }
}

export class KeywordValuesAsResourceSink extends DynResourceSink {
  constructor(readonly it: Pinned<KeywordValues>) {
    super();
  }

  put(a: ResourceValue): void {
    keywordValuesPut(this.it, a);
  }
}

export class KeywordValuesAsStringEnumeration extends DynStringEnumeration {
  constructor(readonly it: Pinned<KeywordValues>) {
    super();
  }

  next(): Item | null {
    return keywordValuesNext(this.it);
  }
}

export class ListPatternsSinkAsResourceSink extends DynResourceSink {
  constructor(readonly it: Pinned<ListPatternsSink>) {
    super();
  }

  put(a: ResourceValue): void {
    listPatternsSinkPut(this.it, a);
  }
}

export class NamesLoaderAsResourceSink extends DynResourceSink {
  constructor(readonly it: Pinned<NamesLoader>) {
    super();
  }

  put(a: ResourceValue): void {
    namesLoaderPut(this.it, a);
  }
}

export class NumsysNameEnumerationAsStringEnumeration extends DynStringEnumeration {
  constructor(readonly it: Gc<Ref<NumsysNameEnumeration>>) {
    super();
  }

  next(): Item | null {
    const at = this.it.value.position;
    const name: Pinned<Vec<u16>> | null = at < this.it.value.names.length ? this.it.value.names[at] : null;
    this.it.value = this.it.value.withPosition(this.it.value.position + bitOf(name !== null));
    return name !== null ? { kind: ItemKind.UChars, value: name.all() } : null;
  }
}

export class OptionScientificModifierAsModifier extends DynModifier {
  constructor(readonly it: Gc<Ref<ScientificModifier | null>>) {
    super();
  }

  apply(a: Pinned<FormattedStringBuilder>, b: usize, c: usize): usize {
    const x: ScientificModifier | null = this.it.value;
    return x !== null ? scientificModifierInsert(x, a, c) : c;
  }
}

export class PluralKeywordEnumerationAsStringEnumeration extends DynStringEnumeration {
  constructor(readonly it: Pinned<PluralKeywordEnumeration>) {
    super();
  }

  next(): Item | null {
    return pluralKeywordEnumerationNext(this.it);
  }
}

export class ScientificHandlerAsMultiplierProducer extends DynMultiplierProducer {
  constructor(readonly it: Gc<Ref<ScientificHandler>>) {
    super();
  }

  getMultiplier(a: i32): i32 {
    return scientificHandlerGetMultiplier(this.it.value, a);
  }
}

export class SimpleModifierAsModifier extends DynModifier {
  constructor(readonly it: Gc<Ref<SimpleModifier>>) {
    super();
  }

  apply(a: Pinned<FormattedStringBuilder>, b: usize, c: usize): usize {
    return simpleModifierApply(this.it.value, a, b, c);
  }
}

export class SmallCharsAsTextSink extends DynTextSink {
  constructor(readonly it: Pinned<SmallChars>) {
    super();
  }

  add(a: u8): void {
    smallCharsAdd(this.it, a);
  }

  addAll(a: Bytes): void {
    smallCharsAddAll(this.it, a);
  }
}

export class StandardPluralRangesAsResourceSink extends DynResourceSink {
  constructor(readonly it: Lasting<Lasting<(PluralForm | null)[]>[]>) {
    super();
  }

  put(a: ResourceValue): void {
    standardPluralRangesPut(this.it, a);
  }
}

export class TZEnumerationAsStringEnumeration extends DynStringEnumeration {
  constructor(readonly it: Pinned<TZEnumeration>) {
    super();
  }

  next(): Item | null {
    return tzEnumerationNext(this.it);
  }
}

export class ToAliasesOfRegions extends Ptr<HashMapVecU16Usize> {
  constructor(private readonly it: Pinned<Regions>) {
    super();
  }

  get(): HashMapVecU16Usize {
    return this.it.aliases;
  }

  set(x: HashMapVecU16Usize): void {
    this.it.aliases = x;
  }
}

export class ToArraysOfCalendarData extends Ptr<HashMapVecU8ResourceArray> {
  constructor(private readonly it: Pinned<CalendarData>) {
    super();
  }

  get(): HashMapVecU8ResourceArray {
    return this.it.arrays;
  }

  set(x: HashMapVecU8ResourceArray): void {
    this.it.arrays = x;
  }
}

export class ToAtOfCutoffs extends Ptr<u32> {
  constructor(private readonly it: Pinned<Cutoffs>) {
    super();
  }

  get(): u32 {
    return this.it.at;
  }

  set(x: u32): void {
    this.it.at = x;
  }
}

export class ToBeforeOfCutoffs extends Ptr<u32> {
  constructor(private readonly it: Pinned<Cutoffs>) {
    super();
  }

  get(): u32 {
    return this.it.before;
  }

  set(x: u32): void {
    this.it.before = x;
  }
}

export class ToCacheOfTimeZoneGenericNames extends Ptr<HashMapU16sAndOptionU16sAndBoolVecU16> {
  constructor(private readonly it: Pinned<TimeZoneGenericNames>) {
    super();
  }

  get(): HashMapU16sAndOptionU16sAndBoolVecU16 {
    return this.it.cache;
  }

  set(x: HashMapU16sAndOptionU16sAndBoolVecU16): void {
    this.it.cache = x;
  }
}

export class ToCurrencyMatchOfSpacing extends Ptr<Bytes> {
  constructor(private readonly it: Pinned<Spacing>) {
    super();
  }

  get(): Bytes {
    return this.it.currencyMatch;
  }

  set(x: Bytes): void {
    this.it.currencyMatch = x;
  }
}

export class ToDenOfFactor extends Ptr<number> {
  constructor(private readonly it: Pinned<Factor>) {
    super();
  }

  get(): number {
    return this.it.den;
  }

  set(x: number): void {
    this.it.den = x;
  }
}

export class ToFirstOfLoaded extends Ptr<Gc<Ref<Pinned<Normalizer2Impl> | ThrownUErrorCode>> | null> {
  constructor(private readonly it: Pinned<Loaded>) {
    super();
  }

  get(): Gc<Ref<Pinned<Normalizer2Impl> | ThrownUErrorCode>> | null {
    return this.it.first;
  }

  set(x: Gc<Ref<Pinned<Normalizer2Impl> | ThrownUErrorCode>> | null): void {
    this.it.first = x;
  }
}

export class ToFromOfCutoffs extends Ptr<u32> {
  constructor(private readonly it: Pinned<Cutoffs>) {
    super();
  }

  get(): u32 {
    return this.it.from;
  }

  set(x: u32): void {
    this.it.from = x;
  }
}

export class ToIdsOfRegions extends Ptr<HashMapVecU16Usize> {
  constructor(private readonly it: Pinned<Regions>) {
    super();
  }

  get(): HashMapVecU16Usize {
    return this.it.ids;
  }

  set(x: HashMapVecU16Usize): void {
    this.it.ids = x;
  }
}

export class ToInsertBetweenOfSpacing extends Ptr<Bytes> {
  constructor(private readonly it: Pinned<Spacing>) {
    super();
  }

  get(): Bytes {
    return this.it.insertBetween;
  }

  set(x: Bytes): void {
    this.it.insertBetween = x;
  }
}

export class ToNumOfFactor extends Ptr<number> {
  constructor(private readonly it: Pinned<Factor>) {
    super();
  }

  get(): number {
    return this.it.num;
  }

  set(x: number): void {
    this.it.num = x;
  }
}

export class ToPassedBackwardOfCachedSegments extends Ptr<[usize, usize] | null> {
  constructor(private readonly it: Pinned<CachedSegments>) {
    super();
  }

  get(): [usize, usize] | null {
    return this.it.passedBackward;
  }

  set(x: [usize, usize] | null): void {
    this.it.passedBackward = x;
  }
}

export class ToPassedForwardOfCachedSegments extends Ptr<[usize, usize] | null> {
  constructor(private readonly it: Pinned<CachedSegments>) {
    super();
  }

  get(): [usize, usize] | null {
    return this.it.passedForward;
  }

  set(x: [usize, usize] | null): void {
    this.it.passedForward = x;
  }
}

export class ToSecondOfLoaded extends Ptr<Gc<Ref<[Normalizer2, Normalizer2]>> | null> {
  constructor(private readonly it: Pinned<Loaded>) {
    super();
  }

  get(): Gc<Ref<[Normalizer2, Normalizer2]>> | null {
    return this.it.second;
  }

  set(x: Gc<Ref<[Normalizer2, Normalizer2]>> | null): void {
    this.it.second = x;
  }
}

export class ToSurroundingMatchOfSpacing extends Ptr<Bytes> {
  constructor(private readonly it: Pinned<Spacing>) {
    super();
  }

  get(): Bytes {
    return this.it.surroundingMatch;
  }

  set(x: Bytes): void {
    this.it.surroundingMatch = x;
  }
}

export class ToTablesOfCalendarData extends Ptr<HashMapVecU8ResourceTable> {
  constructor(private readonly it: Pinned<CalendarData>) {
    super();
  }

  get(): HashMapVecU8ResourceTable {
    return this.it.tables;
  }

  set(x: HashMapVecU8ResourceTable): void {
    this.it.tables = x;
  }
}

export class ToTargetsOfOuterWalks extends Ptr<HashMapPtrUResourceDataEntryAndU32AndU32ResourceValue> {
  constructor(private readonly it: Pinned<OuterWalks>) {
    super();
  }

  get(): HashMapPtrUResourceDataEntryAndU32AndU32ResourceValue {
    return this.it.targets;
  }

  set(x: HashMapPtrUResourceDataEntryAndU32AndU32ResourceValue): void {
    this.it.targets = x;
  }
}

export class UCurrencyContextAsStringEnumeration extends DynStringEnumeration {
  constructor(readonly it: Gc<Ref<Lasting<Bytes[]>>>) {
    super();
  }

  next(): Item | null {
    const left: Lasting<Bytes[]> = this.it.value;
    if (left.length > 0) this.it.value = subarray(left, 1);
    let x2: Bytes | ThrownFromBytesWithNulError | null;
    if (left.length > 0) {
      let result: Bytes | ThrownFromBytesWithNulError;
      try {
        const all = left[0];
        let result2: Bytes | null;
        try {
          result2 = fromBytesUntilNul(all);
        } catch (e) {
          if (!(e instanceof ThrownFromBytesUntilNulError)) throw e;
          result2 = null;
        }
        const text: Bytes | null = result2 !== null && result2.length + 1 === 4 ? result2 : null;
        if (text === null) throw new ThrownFromBytesWithNulError(true);
        result = text;
      } catch (e) {
        if (!(e instanceof ThrownFromBytesWithNulError)) throw e;
        result = e;
      }
      x2 = result;
    } else {
      x2 = null;
    }
    let x3: Item | null;
    if (x2 !== null) {
      let result: Bytes | null;
      try {
        if (x2 instanceof ThrownFromBytesWithNulError) throw x2;
        result = x2;
      } catch (e) {
        if (!(e instanceof ThrownFromBytesWithNulError)) throw e;
        result = null;
      }
      let x4: Bytes;
      if (result !== null) {
        const value: Bytes = result as Bytes;
        x4 = value;
      } else {
        x4 = NOTHING;
      }
      x3 = { kind: ItemKind.Chars, value: x4 };
    } else {
      x3 = null;
    }
    return x3;
  }
}
