// Made by tools/from-rust/bun.sh.
import { bitOf, int, subarray, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { anyFrom } from "../rust/lists.ts";
import { isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Vec, filled, pinned, splitInclusiveList } from "../rust/vec.ts";
import { boxed } from "../rust/pointers.ts";
import { bytesIn, ofUnits, scratchUnits, unitsIn } from "../rust/icu.ts";
import {
  ALTERNATE_MASK,
  CASE_AND_TERTIARY_MASK,
  CASE_FIRST,
  CASE_LEVEL,
  COLLATIONSETTINGS_NUMERIC,
  CONTRACTION_TAG,
  DIGIT_TAG,
  HANGUL_TAG,
} from "./constants.ts";
import {
  MERGE_SEPARATOR_PRIMARY,
  NO_CE,
  ONLY_TERTIARY_MASK,
  PREFIX_TAG,
  SPECIAL_CE32_LOW_BYTE,
  STRENGTH_SHIFT,
  STRING_LIMIT,
} from "./constants-2.ts";
import {
  UFIELD_CATEGORY_LIST,
  ULISTFMT_ELEMENT_FIELD,
  UNDEFINED_FIELD,
  UPLURAL_TYPE_CARDINAL,
  UPLURAL_TYPE_ORDINAL,
  UPPER_FIRST,
  U_INTERNAL_PROGRAM_ERROR,
  U_UNSUPPORTED_ERROR,
} from "./constants-3.ts";
import { DynIFixedDecimal } from "./abstract.ts";
import { ArrayVecFormattedvalImplSpan2 } from "./records.ts";
import { CollationData, CollationIteratorFcdUtf16Text, CollationTailoring, CollationiteratorSlotsU64408Kind } from "./records-2.ts";
import { DecimalFormat, DecimalFormatProperties, DecimalQuantity, FixedDecimal, Formatted, FormattedList } from "./records-3.ts";
import { FormattedValueStringBuilderImpl } from "./records-4.ts";
import { ListFormatter, LocalizedNumberRangeFormatter, LocidStorageKind, MacroProps } from "./records-5.ts";
import type { LocidStorage } from "./records-5.ts";
import { MaybeStackU64408 } from "./records-6.ts";
import { NumberFormatterImpl, Numbers, Numeric } from "./records-7.ts";
import type { NumberFormat } from "./records-7.ts";
import { PluralRules, Ranges, Relation, RelativeDateTimeFormatter } from "./records-8.ts";
import { Rule, RuleBasedCollator } from "./records-9.ts";
import { UFormattedNumberData, UFormattedNumberRangeData } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_0 } from "./literals.ts";
import { LCCC_BITS_AT_HAND, LCCC_INDEX_AT_HAND, OPEN_RELATIVE_TIMES_TABLE, TCCC_BITS_AT_HAND, TCCC_INDEX_AT_HAND } from "./tables-2.ts";
import { SHARED_INSTANCES } from "./tables-3.ts";
import { BOGUS, ORDINALS, OTHER_RULE } from "./tables-6.ts";
import {
  FixedDecimalAsIFixedDecimal,
  FormattedListAsFormattedValue,
  FormattedValueStringBuilderImplAsFormattedValue,
  PluralKeywordEnumerationAsStringEnumeration,
} from "./behind.ts";
import { constrainedFieldPositionDefault } from "./icu-i18n-formattedvalue.ts";
import { formattedValueStringBuilderImplGetAllFieldPositions_Fn, formattedvalImplSpanDefault } from "./icu-i18n-formattedval-impl.ts";
import { standardPluralRangesResolve } from "./icu-i18n-pluralranges.ts";
import { cstringSplitOnce } from "./icu-common-cstring.ts";
import { numberSkeletonsParse } from "./icu-i18n-number-skeletons.ts";
import { collOpen } from "./icu-i18n-coll.ts";
import {
  formattedStringBuilderChars,
  formattedStringBuilderClear,
  formattedStringBuilderWriteTerminator,
  newFormattedStringBuilder,
} from "./icu-i18n-formatted-string-builder.ts";
import { collationDataIsUnsafeBackward, collationDataLookUp } from "./icu-i18n-collationdata.ts";
import { decNumParse } from "./icu-i18n-number-decnum.ts";
import { numberFormatForOneUser, numberFormatMakeInstance } from "./icu-i18n-numfmt.ts";
import { loadRoot } from "./icu-i18n-collationdatareader.ts";
import { decimalFormatChanged } from "./icu-i18n-decimfmt.ts";
import { placesFind_Fn } from "./model-entry.ts";
import { listFormatterCreateInstance, listFormatterFormat } from "./icu-i18n-listformatter.ts";
import { collationIteratorNextCe_FcdUtf16Text } from "./icu-i18n-collationiterator.ts";
import { decimalQuantityDefault, decimalQuantitySetToDecNum, decimalQuantitySetToDouble } from "./icu-i18n-number-decimalquantity.ts";
import { decimalQuantityEq } from "./icu-i18n-number-decimalquantity-2.ts";
import { collationSettingsAttribute, collationSettingsReorder } from "./icu-i18n-collationsettings.ts";
import { newFcdUtf16Text } from "./icu-i18n-utf16collationiterator.ts";
import { ruleBasedCollatorCompare_U16, ruleBasedCollatorSetAttribute } from "./icu-i18n-rulebasedcollator.ts";
import { localizedNumberRangeFormatterFormat } from "./icu-i18n-numrange-impl.ts";
import { localeGetName, localeInit } from "./icu-common-locid.ts";
import {
  newRelativeDateTimeFormatter,
  relativeDateTimeFormatterFormat,
  relativeDateTimeFormatterFormatToValue,
} from "./icu-i18n-reldatefmt.ts";
import { icuFormatted, icuListed } from "./model-icu.ts";
import { relationIsFulfilled } from "./icu-i18n-plurrule.ts";
import {
  newFixedDecimal,
  pluralRulesCardinal,
  pluralRulesGetKeywords,
  pluralRulesLoad,
  pluralRulesSelectRule,
} from "./icu-i18n-plurrule-2.ts";
import { numberFormatterImplFormatTo } from "./icu-i18n-number-formatimpl.ts";
import { localizedNumberFormatterComputeCompiled, localizedNumberFormatterFormatStatic } from "./icu-i18n-number-fluent.ts";
import { localeCacheInsert_NumberFormat1000 } from "./model-bun-icu-i18n.ts";
import { oneShotHasherWrite } from "./model-bun-wyhash.ts";

/** `decimal`, if there is one */
export function icuTake(into: Pinned<DecimalQuantity>, value: number, decimal: string | null): void {
  "use inline";
  if (decimal !== null) {
    decimalQuantitySetToDecNum(into, pinned(decNumParse(bytesIn(decimal))));
    return;
  }
  decimalQuantitySetToDouble(into, value);
}

export function takeNumber(it: Pinned<Numbers>, value: number, decimal: string | null): boolean {
  "use gate";
  formattedStringBuilderClear(it.result.base.string_);
  const x = formattedvalImplSpanDefault();
  it.result.base.spans.become(new ArrayVecFormattedvalImplSpan2([x, x], 0));
  it.result.quantity.become(decimalQuantityDefault());
  let result: true | ThrownUErrorCode;
  try {
    icuTake(it.result.quantity, value, decimal);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  const result2: true | ThrownUErrorCode = result;
  let holds: boolean = !(result2 instanceof ThrownUErrorCode);
  if (holds) {
    let result3: true | ThrownUErrorCode;
    try {
      let result4: true | ThrownUErrorCode;
      try {
        const x2: Pinned<NumberFormatterImpl> | null | undefined = localizedNumberFormatterComputeCompiled(it.formatter);
        if (x2 !== undefined && x2 !== null) {
          numberFormatterImplFormatTo(x2, it.result.quantity, it.result.base.string_);
        } else {
          if (x2 !== undefined && x2 === null) throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
          localizedNumberFormatterFormatStatic(it.formatter, it.result);
        }
        result4 = true;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result4 = e;
      }
      formattedStringBuilderWriteTerminator(it.result.base.string_);
      if (result4 instanceof ThrownUErrorCode) throw result4;
      const result5 = it.result.base.string_.outcome;
      if (result5 instanceof ThrownUErrorCode) throw result5;
      result3 = true;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result3 = e;
    }
    holds = !(result3 instanceof ThrownUErrorCode);
  }
  return holds;
}

export function textOfNumber(it: Pinned<Numbers>): string {
  "use gate";
  return ofUnits(formattedStringBuilderChars(it.result.base.string_));
}

/** Field, start, limit */
export function fieldsOfNumber(it: Pinned<Numbers>): Pinned<Vec<i32>> {
  "use gate";
  const all = pinned(new Vec<i32>());
  formattedValueStringBuilderImplGetAllFieldPositions_Fn(it.result.base, (field: i32, start: i32, limit: i32): void => {
    all.pushAll(field, start, limit);
  });
  return all;
}

export function openRanges(skeleton: string, id: string, collapses: boolean): Pinned<Ranges> | null {
  "use gate";
  let result: Pinned<MacroProps> | null;
  try {
    const all: Lasting<u16[]> = unitsIn(skeleton);
    const localeId2: Bytes = bytesIn(id);
    let x: LocidStorage;
    if (localeId2.length > STRING_LIMIT) {
      x = { kind: LocidStorageKind.Constant, value: BOGUS };
    } else {
      const x2: LocidStorage | null = localeInit(cstringSplitOnce(localeId2, 0)[0]);
      x = x2 !== null ? x2 : { kind: LocidStorageKind.Constant, value: BOGUS };
    }
    result = pinned(numberSkeletonsParse(all, x));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  const x = formattedvalImplSpanDefault();
  return pinned(
    new Ranges(
      new LocalizedNumberRangeFormatter(result.moved(), collapses, null),
      new UFormattedNumberRangeData(
        new FormattedValueStringBuilderImpl(newFormattedStringBuilder(), UNDEFINED_FIELD, new ArrayVecFormattedvalImplSpan2([x, x], 0)),
        decimalQuantityDefault(),
        decimalQuantityDefault(),
      ),
    ),
  );
}

export function takeRange(
  it: Pinned<Ranges>,
  first: number,
  second: number,
  firstDecimal: string | null,
  secondDecimal: string | null,
): boolean {
  "use gate";
  formattedStringBuilderClear(it.result.base.string_);
  const x = formattedvalImplSpanDefault();
  it.result.base.spans.become(new ArrayVecFormattedvalImplSpan2([x, x], 0));
  it.result.quantity1.become(decimalQuantityDefault());
  it.result.quantity2.become(decimalQuantityDefault());
  let result: true | ThrownUErrorCode;
  try {
    icuTake(it.result.quantity1, first, firstDecimal);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  let holds: boolean = result instanceof ThrownUErrorCode;
  if (!holds) {
    let result2: true | ThrownUErrorCode;
    try {
      icuTake(it.result.quantity2, second, secondDecimal);
      result2 = true;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = e;
    }
    holds = result2 instanceof ThrownUErrorCode;
  }
  if (holds) return false;
  const areExact = firstDecimal !== null && secondDecimal !== null;
  const areEqual = first === second && (!areExact || decimalQuantityEq(it.result.quantity1, it.result.quantity2));
  let result2: true | ThrownUErrorCode;
  try {
    localizedNumberRangeFormatterFormat(it.formatter, it.result, areEqual);
    result2 = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = e;
  }
  return !(result2 instanceof ThrownUErrorCode);
}

export function textOfRange(it: Pinned<Ranges>, hasSpans: boolean): Formatted {
  "use gate";
  return icuFormatted(
    new FormattedValueStringBuilderImplAsFormattedValue(it.result.base),
    pinned(constrainedFieldPositionDefault()),
    hasSpans,
  );
}

export function openPlurals(id: string, isOrdinal: boolean): Pinned<PluralRules> | null {
  "use gate";
  let result: Pinned<PluralRules> | null;
  try {
    const localeId2: Bytes = bytesIn(id);
    let x: LocidStorage;
    if (localeId2.length > STRING_LIMIT) {
      x = { kind: LocidStorageKind.Constant, value: BOGUS };
    } else {
      const x2: LocidStorage | null = localeInit(cstringSplitOnce(localeId2, 0)[0]);
      x = x2 !== null ? x2 : { kind: LocidStorageKind.Constant, value: BOGUS };
    }
    const x3 = bitOf(isOrdinal);
    let x2: Pinned<PluralRules>;
    if (x3 === UPLURAL_TYPE_CARDINAL) {
      x2 = pluralRulesCardinal(x);
    } else if (x3 === UPLURAL_TYPE_ORDINAL) {
      x2 = pluralRulesLoad(x, ORDINALS);
    } else {
      throw new ThrownUErrorCode(U_UNSUPPORTED_ERROR);
    }
    result = x2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  return result;
}

/** Zero, one, two, few, many, other */
export function pluralOfNumber(rules: Pinned<PluralRules>, numbers: Pinned<Numbers>): u8 {
  "use gate";
  return pluralRulesSelectRule(rules, numbers.result.quantity).form;
}

export function pluralOfWhole(rules: Pinned<PluralRules>, number: number): u8 {
  "use gate";
  const number2: DynIFixedDecimal = new FixedDecimalAsIFixedDecimal(boxed<FixedDecimal>(newFixedDecimal(number)));
  const all: Lasting<Rule[]> = rules.rules;
  let found: Rule | null = null;
  for (const item of all) {
    const all2: Lasting<Lasting<Pinned<Relation>[]>[]> = splitInclusiveList(
      item.condition.all(),
      (relation: Pinned<Relation>): boolean => relation.followedByOr,
    );
    if (all2.some(x => x.every(x2 => relationIsFulfilled(x2, number2)))) {
      found = item;
      break;
    }
  }
  const result: Rule | null = found;
  return (result ?? OTHER_RULE).form;
}

export function pluralOfRange(rules: Pinned<PluralRules>, ranges: Pinned<Ranges>): u8 {
  "use gate";
  return standardPluralRangesResolve(
    rules.ranges,
    pluralRulesSelectRule(rules, ranges.result.quantity1).form,
    pluralRulesSelectRule(rules, ranges.result.quantity2).form,
  );
}

export function allPlurals(rules: Pinned<PluralRules>): string | null {
  "use gate";
  const room = pinned(pluralRulesGetKeywords(rules));
  return icuListed(new PluralKeywordEnumerationAsStringEnumeration(room));
}

export function openLists(id: string, style: string): Pinned<ListFormatter> | null {
  "use gate";
  let result: Pinned<ListFormatter> | null;
  try {
    const localeId2: Bytes = bytesIn(id);
    let x: LocidStorage;
    if (localeId2.length > STRING_LIMIT) {
      x = { kind: LocidStorageKind.Constant, value: BOGUS };
    } else {
      const x2: LocidStorage | null = localeInit(cstringSplitOnce(localeId2, 0)[0]);
      x = x2 !== null ? x2 : { kind: LocidStorageKind.Constant, value: BOGUS };
    }
    result = pinned(listFormatterCreateInstance(x, bytesIn(style)));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  return result;
}

/** `ends`: of the items in `all` */
export function formatList(it: Pinned<ListFormatter>, all: string, ends: Lasting<u32[]>, hasSpans: boolean): Formatted | null {
  "use gate";
  const all2: Lasting<u16[]> = unitsIn(all);
  const items = pinned(new Vec<Lasting<u16[]>>());
  let start: usize = 0 as usize;
  for (const end of ends) {
    items.push(subarray(all2, start, end));
    start = end;
  }
  const at = pinned(constrainedFieldPositionDefault());
  at.isConstrained = true as boolean;
  at.category = UFIELD_CATEGORY_LIST;
  at.field = ULISTFMT_ELEMENT_FIELD;
  let result: Pinned<FormattedList> | null;
  try {
    result = pinned(listFormatterFormat(it, items.all()));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  return icuFormatted(new FormattedListAsFormattedValue(result), at, hasSpans);
}

/** `style`: long, short, narrow */
export function openRelativeTimes(id: string, style: u8): Pinned<RelativeDateTimeFormatter> | null {
  "use gate";
  const localeId2: Bytes = bytesIn(id);
  let x: LocidStorage;
  if (localeId2.length > STRING_LIMIT) {
    x = { kind: LocidStorageKind.Constant, value: BOGUS };
  } else {
    const x2: LocidStorage | null = localeInit(cstringSplitOnce(localeId2, 0)[0]);
    x = x2 !== null ? x2 : { kind: LocidStorageKind.Constant, value: BOGUS };
  }
  let result: NumberFormat | null;
  try {
    let result2: NumberFormat | null;
    try {
      const name: Bytes = localeGetName(x);
      const make = (): NumberFormat => {
        let x3: LocidStorage;
        if (name.length > STRING_LIMIT) {
          x3 = { kind: LocidStorageKind.Constant, value: BOGUS };
        } else {
          const x4: LocidStorage | null = localeInit(cstringSplitOnce(name, 0)[0]);
          x3 = x4 !== null ? x4 : { kind: LocidStorageKind.Constant, value: BOGUS };
        }
        const x32: LocidStorage = x3;
        return numberFormatMakeInstance(x32, true);
      };
      let state: u32 = 0;
      const all = name.length === 0 ? BYTES_0 : name;
      state = Math.imul((state ^ all.length) >>> 0, 0x1000193) >>> 0;
      const lent = new Ref<u32>(state);
      oneShotHasherWrite(lent, all);
      state = lent.value;
      const x3: usize | null = placesFind_Fn(SHARED_INSTANCES.places, u64(state), (i: usize): boolean =>
        isSame(name.length === 0 ? BYTES_0 : name, SHARED_INSTANCES.keys.room[i].bytes()),
      );
      let x4: NumberFormat;
      if (x3 !== null) {
        const result3 = SHARED_INSTANCES.values.room[x3];
        if (result3 instanceof ThrownUErrorCode) throw result3;
        x4 = result3;
      } else {
        let result3: NumberFormat | ThrownUErrorCode;
        try {
          const x5: NumberFormat = make();
          result3 = x5;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result3 = e;
        }
        x4 = localeCacheInsert_NumberFormat1000(SHARED_INSTANCES, name, result3);
      }
      result2 = x4;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = null;
    }
    if (result2 === null) return null;
    result = numberFormatForOneUser(result2, (a: Pinned<DecimalFormat>): Pinned<DecimalFormat> => {
      return pinned(
        decimalFormatChanged(a, (properties: Pinned<DecimalFormatProperties>): void => {
          if (1 !== properties.minimumIntegerDigits) {
            if (properties.maximumIntegerDigits >= 0) properties.maximumIntegerDigits = Math.max(1, properties.maximumIntegerDigits);
            properties.minimumIntegerDigits = 1;
          }
          if (0 !== properties.minimumFractionDigits) {
            if (properties.maximumFractionDigits >= 0) properties.maximumFractionDigits = Math.max(0, properties.maximumFractionDigits);
            properties.minimumFractionDigits = 0;
          }
          if (3 !== properties.maximumFractionDigits) {
            if (properties.minimumFractionDigits >= 0) properties.minimumFractionDigits = Math.min(3, properties.minimumFractionDigits);
            properties.maximumFractionDigits = 3;
          }
          properties.groupingUsed = true as boolean;
          properties.groupingSize = -2;
          properties.secondaryGroupingSize = -2;
          properties.minimumGroupingDigits = -2;
        }),
      );
    });
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  const numbers: NumberFormat = result;
  let result2: Pinned<RelativeDateTimeFormatter> | null;
  try {
    result2 = pinned(newRelativeDateTimeFormatter(x, numbers, OPEN_RELATIVE_TIMES_TABLE[style]));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = null;
  }
  return result2;
}

export function formatRelativeTime(
  it: Pinned<RelativeDateTimeFormatter>,
  offset: number,
  unit: i32,
  isNumeric: boolean,
  hasSpans: boolean,
): Formatted | null {
  "use gate";
  const numeric = isNumeric ? Numeric.Always : Numeric.Auto;
  if (hasSpans) {
    let result: Pinned<FormattedValueStringBuilderImpl> | null;
    try {
      result = pinned(relativeDateTimeFormatterFormatToValue(it, offset, unit, numeric));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = null;
    }
    if (result === null) return null;
    return icuFormatted(new FormattedValueStringBuilderImplAsFormattedValue(result), pinned(constrainedFieldPositionDefault()), true);
  }
  const x = formattedvalImplSpanDefault();
  const out = pinned(
    new UFormattedNumberData(
      new FormattedValueStringBuilderImpl(newFormattedStringBuilder(), UNDEFINED_FIELD, new ArrayVecFormattedvalImplSpan2([x, x], 0)),
      decimalQuantityDefault(),
    ),
  );
  let result: true | null;
  try {
    relativeDateTimeFormatterFormat(it, offset, unit, numeric, out);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  return new Formatted(ofUnits(formattedStringBuilderChars(out.base.string_)), pinned(new Vec<i32>()));
}

export function openCollator(id: string): Pinned<RuleBasedCollator> | null {
  "use gate";
  let result: Pinned<RuleBasedCollator> | null;
  try {
    result = pinned(collOpen(bytesIn(id)));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  return result;
}

export function setAttribute(it: Pinned<RuleBasedCollator>, attribute: i32, value: i32): void {
  "use gate";
  let result: true | ThrownUErrorCode;
  try {
    ruleBasedCollatorSetAttribute(it, attribute, value);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
}

export function attributeOf(it: Pinned<RuleBasedCollator>, attribute: i32): i32 {
  "use gate";
  let result: i32;
  try {
    result = collationSettingsAttribute(it.settings, attribute);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = -1;
  }
  return result;
}

/** How a unit counts wherever it stands: the primary weight above `Counts` of engine/intl/order.ts, and the accent above the case */
export function weightsOf(it: Pinned<RuleBasedCollator>, unit: u16): [u32, u32] {
  "use gate";
  const unclear = 1 as u32;
  const nothing = 2 as u32;
  const digit = 4 as u32;
  const more = 8 as u32;
  const deep = 16 as u32;
  const alone = 32 as u32;
  const joins = 64 as u32;
  const known = 128 as u32;
  const data = it.tailoring.data;
  const settings = it.settings;
  const x: [Pinned<CollationData>, u32] = collationDataLookUp(data, unit);
  const from = x[0];
  const ce32 = x[1];
  const tag = (ce32 & 255) >= SPECIAL_CE32_LOW_BYTE ? ce32 & 15 : 0;
  if (tag === DIGIT_TAG && (settings.options & COLLATIONSETTINGS_NUMERIC) !== 0)
    return [unit < 128 ? (collationSettingsReorder(settings, (data.numericPrimary | 0x20000) >>> 0) | digit | known) >>> 0 : unclear, 0];
  let holds: boolean = tag === PREFIX_TAG || (unit & 63488) === 55296 || unit === 65534;
  if (!holds) {
    let holds2: boolean = unit >= 0x300;
    if (holds2) {
      const at = unit >>> 5;
      let holds3: boolean;
      if (at < 2048) {
        const at6 = LCCC_INDEX_AT_HAND[at];
        let x2: u32;
        if (at6 < 73) {
          const value = LCCC_BITS_AT_HAND[at6];
          x2 = value;
        } else {
          x2 = 0;
        }
        holds3 = (x2 & (1 << (unit & 31))) !== 0;
      } else {
        holds3 = false;
      }
      holds2 = holds3;
    }
    holds = holds2;
  }
  if (holds) return [unclear, 0];
  const all = pinned(new Vec<[u32, u32]>());
  const ces = pinned(new MaybeStackU64408(0, { kind: CollationiteratorSlotsU64408Kind.Few, value: filled<u64>(8, 0n) }, new Vec<u64>()));
  const elements = pinned(new CollationIteratorFcdUtf16Text(ces.moved(), 0, null, false, newFcdUtf16Text([unit], 0)));
  for (;;) {
    let result: u64 | ThrownUErrorCode;
    try {
      result = collationIteratorNextCe_FcdUtf16Text(elements, data);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    if (!(result instanceof ThrownUErrorCode) && result === NO_CE) break;
    if (!(!(result instanceof ThrownUErrorCode) && result === 0n)) {
      if (!(result instanceof ThrownUErrorCode)) {
        const ce: u64 = result as u64;
        all.push([int(ce >> 32n), int(ce & 0xffffffffn)]);
      } else {
        return [unclear, 0];
      }
    }
  }
  const isIgnored = (p: u32): boolean =>
    (settings.options & ALTERNATE_MASK) !== 0 && p <= settings.variableTop && p > MERGE_SEPARATOR_PRIMARY;
  let holds2: boolean = tag === CONTRACTION_TAG;
  if (!holds2) {
    let holds3: boolean = unit >= 192;
    if (holds3) {
      const at = unit >>> 5;
      let holds4: boolean;
      if (at < 2048) {
        const at6 = TCCC_INDEX_AT_HAND[at];
        let x3: u32;
        if (at6 < 123) {
          const value = TCCC_BITS_AT_HAND[at6];
          x3 = value;
        } else {
          x3 = 0;
        }
        holds4 = (x3 & (1 << (unit & 31))) !== 0;
      } else {
        holds4 = false;
      }
      holds3 = holds4;
    }
    holds2 = holds3;
  }
  const follows = (known | (holds2 ? alone : 0) | (collationDataIsUnsafeBackward(data, unit, false) ? joins : 0)) >>> 0;
  if (!(all.length > 0)) return [follows === known ? (nothing | known) >>> 0 : unclear, 0];
  const primary = all.room[0][0];
  const lower2 = all.room[0][1];
  let holds3: boolean = follows === known && isIgnored(primary);
  if (holds3) {
    const all2: Lasting<[u32, u32][]> = all.all();
    holds3 = all2.every(x2 => {
      const p = x2[0];
      return p === 0 || isIgnored(p);
    });
  }
  if (holds3) return [(nothing | known) >>> 0, 0];
  let holds4: boolean = primary === 0 || (primary & 255) !== 0;
  if (!holds4) {
    const all2: Lasting<[u32, u32][]> = all.all();
    holds4 = all2.some(x2 => isIgnored(x2[0]));
  }
  if (holds4) return [unclear, 0];
  const letter = (collationSettingsReorder(settings, primary) | follows) >>> 0;
  if (
    anyFrom(1, all.length, i => {
      const x2 = all.room[i];
      return x2[0] !== 0;
    })
  ) {
    return [(letter | more | (tag === HANGUL_TAG && from.base === null ? 0 : deep)) >>> 0, 0];
  }
  const turned = (settings.options & UPPER_FIRST) !== 0 ? 0xc000 : 0;
  if (settings.options >> STRENGTH_SHIFT === 0) return [letter, (settings.options & CASE_LEVEL) !== 0 ? (lower2 & 0xc000) ^ turned : 0];
  let x2: u32;
  if (1 < all.length) {
    const x3 = all.room[1];
    x2 = x3[1];
  } else {
    x2 = 0;
  }
  if (lower2 >>> 16 !== 0x500 || all.length > 2 || (x2 !== 0 && (x2 >>> 16 <= 0x500 || (x2 & 0xffff) !== 0x500)))
    return [(letter | deep) >>> 0, 0];
  const mask = (settings.options & CASE_FIRST) !== 0 ? CASE_AND_TERTIARY_MASK : ONLY_TERTIARY_MASK;
  return [letter, ((x2 & 0xffff0000) | (settings.options >> STRENGTH_SHIFT === 1 ? 0 : (lower2 & mask) ^ turned)) >>> 0];
}

export function orderBy(it: Pinned<RuleBasedCollator>, a: string, b: string): i32 {
  "use gate";
  let result: i32;
  try {
    result = ruleBasedCollatorCompare_U16(it, scratchUnits(a, 0), scratchUnits(b, 1));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = 0;
  }
  return result;
}

/** That of English. It keeps nothing, so that any thread can ask. */
export function openRootCollator(): Pinned<RuleBasedCollator> | null {
  "use gate";
  let result: Pinned<CollationTailoring> | null;
  try {
    result = pinned(loadRoot());
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  return pinned(new RuleBasedCollator(result.settings, result));
}

export function orderOfUnits(it: Pinned<RuleBasedCollator>, a: Lasting<u16[]>, b: Lasting<u16[]>): i32 {
  "use gate";
  let result: i32;
  try {
    result = ruleBasedCollatorCompare_U16(it, a, b);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = 0;
  }
  return result;
}
