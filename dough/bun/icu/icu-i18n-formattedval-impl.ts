// Made by tools/from-rust/bun.sh.
import { i64, int, subarray, wrapI64, wrapU64 } from "dough";
import { Ref, wrappingSub } from "../rust/core.ts";
import { NOTHING, cut, isAsciiGraphic } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { pinned } from "../rust/vec.ts";
import { usizeOf } from "../rust/integers.ts";
import { GENERAL_NUMERIC_FIELD, GROUPING_SEPARATOR, INTEGER } from "./constants.ts";
import { UFIELD_CATEGORY_NUMBER, UFIELD_CATEGORY_NUMBER_RANGE_SPAN, UFIELD_CATEGORY_UNDEFINED, UNDEFINED_FIELD } from "./constants-3.ts";
import { CodePoints, ConstrainedFieldPosition } from "./records-2.ts";
import { FormattedValueStringBuilderImpl, FormattedvalImplSpan } from "./records-4.ts";
import {
  constrainedFieldPositionDefault,
  constrainedFieldPositionSetState,
  constrainedFieldPositionSetToEnd,
} from "./icu-i18n-formattedvalue.ts";
import { codePointsNext, getSupplementary } from "./icu-common-utf16.ts";
import { isDefaultIgnorable } from "./icu-common-static-unicode-sets.ts";
import { formattedStringBuilderChars, formattedStringBuilderFields } from "./icu-i18n-formatted-string-builder.ts";

export function formattedvalImplSpanDefault(): FormattedvalImplSpan {
  "use inline";
  return new FormattedvalImplSpan(0, 0);
}

export function isCurrent(cfpos: Pinned<ConstrainedFieldPosition>, field: u8): boolean {
  "use inline";
  return cfpos.category === field >> 4 && cfpos.field === (field & 15);
}

/** Sets `cfpos` to the field and returns true. The casts are lossless: a text has fewer than 2^31 code units. */
export function setFound(cfpos: Pinned<ConstrainedFieldPosition>, field: u8, start: usize, limit: usize): boolean {
  "use inline";
  constrainedFieldPositionSetState(cfpos, field >> 4, field & 15, start | 0, limit | 0);
  return true;
}

/** Calls `add(field, start, limit)` for each field. */
export function formattedValueStringBuilderImplGetAllFieldPositions_Fn(
  formattedValueStringBuilderImpl: Pinned<FormattedValueStringBuilderImpl>,
  add: (a: i32, b: i32, c: i32) => void,
): void {
  "use inline";
  const cfpos = pinned(constrainedFieldPositionDefault());
  while (formattedValueStringBuilderImplNextField(formattedValueStringBuilderImpl, cfpos)) {
    add(cfpos.field, cfpos.start, cfpos.limit);
  }
}

export function formattedValueStringBuilderImplSpan(
  formattedValueStringBuilderImpl: Pinned<FormattedValueStringBuilderImpl>,
  context: i64,
): FormattedvalImplSpan | null {
  let x: Lasting<FormattedvalImplSpan[]>;
  if (formattedValueStringBuilderImpl.spans.length <= 2) {
    const value: Lasting<FormattedvalImplSpan[]> = subarray(
      formattedValueStringBuilderImpl.spans.units,
      0,
      formattedValueStringBuilderImpl.spans.length,
    );
    x = value;
  } else {
    x = [];
  }
  if (!(context >= 0n)) return null;
  const at = usizeOf(wrapU64(context));
  return at < x.length ? x[at] : null;
}

/** Reports a span before its fields, and the integer and `numeric_field` after their parts. */
export function formattedValueStringBuilderImplNextField(
  formattedValueStringBuilderImpl: Pinned<FormattedValueStringBuilderImpl>,
  cfpos: Pinned<ConstrainedFieldPosition>,
): boolean {
  const fields: Bytes = formattedStringBuilderFields(formattedValueStringBuilderImpl.string_);
  const numericField = formattedValueStringBuilderImpl.numericField;
  const fieldAt = (i: usize): u8 => (i < fields.length ? fields[i] : UNDEFINED_FIELD);
  const startOf = (end: usize, isPart: (a: u8) => boolean): usize => {
    let x: Bytes;
    if (end <= fields.length) {
      const value: Bytes = cut(fields, 0, end);
      x = value;
    } else {
      x = NOTHING;
    }
    const x2: Bytes = x;
    let count = 0;
    for (let i = x2.length - 1; i >= 0; i--) {
      const item = x2[i];
      if (!isPart(item)) break;
      count++;
    }
    return end - count;
  };
  let nextSpan: FormattedvalImplSpan | null = formattedValueStringBuilderImplSpan(formattedValueStringBuilderImpl, cfpos.context);
  let prevIsSpan: boolean = cfpos.category === UFIELD_CATEGORY_NUMBER_RANGE_SPAN;
  let i: usize = Math.max(prevIsSpan ? cfpos.start : cfpos.limit, 0);
  const hasNumeric = numericField !== UNDEFINED_FIELD;
  let numericWasReported: boolean = hasNumeric && isCurrent(cfpos, numericField);
  let integerWasReported: boolean = isCurrent(cfpos, INTEGER);
  while (i <= fields.length) {
    const rest: Bytes = cut(fields, i);
    const before = fieldAt(wrappingSub(i, 1));
    const field = fieldAt(i);
    if ((before >> 4 === UFIELD_CATEGORY_NUMBER || before === GENERAL_NUMERIC_FIELD) && !numericWasReported) {
      if (
        (before === INTEGER || before === GROUPING_SEPARATOR) &&
        !(field === INTEGER || field === GROUPING_SEPARATOR) &&
        !integerWasReported
      ) {
        return setFound(
          cfpos,
          INTEGER,
          startOf(i, (a: u8): boolean => {
            return a === INTEGER || a === GROUPING_SEPARATOR;
          }),
          i,
        );
      }
      if (hasNumeric && !(field >> 4 === UFIELD_CATEGORY_NUMBER || field === GENERAL_NUMERIC_FIELD)) {
        return setFound(
          cfpos,
          numericField,
          startOf(i, (a: u8): boolean => {
            return a >> 4 === UFIELD_CATEGORY_NUMBER || a === GENERAL_NUMERIC_FIELD;
          }),
          i,
        );
      }
    }
    numericWasReported = false as boolean;
    integerWasReported = false as boolean;
    for (;;) {
      const x: FormattedvalImplSpan | null = nextSpan;
      if (!(x !== null && !prevIsSpan && x.start === i)) break;
      const context = cfpos.context;
      cfpos.context = wrapI64(context + 1n);
      if (x.length !== 0) {
        const start = i | 0;
        const limit = (i + x.length) | 0;
        const category = UFIELD_CATEGORY_NUMBER_RANGE_SPAN;
        constrainedFieldPositionSetState(cfpos, category, int(context & 0xffffffffn) | 0, start, limit);
        return true;
      }
      nextSpan = formattedValueStringBuilderImplSpan(formattedValueStringBuilderImpl, wrapI64(context + 1n));
      if (nextSpan === null) return false;
    }
    if (rest.length === 0) break;
    const x = i;
    let count = 0;
    for (const item of rest) {
      if (item !== field) break;
      count++;
    }
    let next: usize = x + count;
    if (field !== INTEGER && !(field >> 4 === UFIELD_CATEGORY_UNDEFINED)) {
      if (field === GROUPING_SEPARATOR) return setFound(cfpos, field, i, next);
      const x2: [usize, usize] | null = formattedValueStringBuilderImplTrim(formattedValueStringBuilderImpl, i, next);
      if (x2 !== null) {
        const start = x2[0];
        const end = x2[1];
        return setFound(cfpos, field, start, end);
      }
    } else {
      const x2: FormattedvalImplSpan | null = nextSpan;
      if (x2 !== null && x2.start > i) next = Math.min(next, x2.start);
    }
    i = next;
    prevIsSpan = false as boolean;
  }
  return false;
}

/** Trims ignorable characters from both ends of the range. Returns `None` if nothing is left. */
export function formattedValueStringBuilderImplTrim(
  formattedValueStringBuilderImpl: Pinned<FormattedValueStringBuilderImpl>,
  start: usize,
  end: usize,
): [usize, usize] | null {
  "use noinline";
  const chars2: Lasting<u16[]> = formattedStringBuilderChars(formattedValueStringBuilderImpl.string_);
  let before: usize = end;
  for (;;) {
    before = Math.max(before - 1, 0);
    const at = before;
    let c: u32 = at < chars2.length ? chars2[at] : 0;
    if ((c & 0xfffffc00) >>> 0 === 56320) {
      const at6 = wrappingSub(before, 1);
      if (at6 < chars2.length) {
        const c2 = chars2[at6];
        if ((c2 & 0xfffffc00) >>> 0 === 55296) {
          before--;
          c = getSupplementary(c2, c);
        }
      }
    }
    const c2 = c;
    if (!(!(c2 <= 255 && isAsciiGraphic(c2)) && isDefaultIgnorable(c2))) break;
    end = before;
    if (end <= start) return null;
  }
  let x: Lasting<u16[]>;
  if (start <= end && end <= chars2.length) {
    const value: Lasting<u16[]> = subarray(chars2, start, end);
    x = value;
  } else {
    x = [];
  }
  let iterator: CodePoints = new CodePoints(x);
  let sum: usize = 0;
  for (;;) {
    const lent = new Ref<CodePoints>(iterator);
    const result = codePointsNext(lent);
    iterator = lent.value;
    if (result === null) break;
    if (!(!(result <= 255 && isAsciiGraphic(result)) && isDefaultIgnorable(result))) break;
    sum = sum + (result <= 0xffff ? 1 : 2);
  }
  return [start + sum, end];
}

export function formattedValueStringBuilderImplNextPosition(
  formattedValueStringBuilderImpl: Pinned<FormattedValueStringBuilderImpl>,
  cfpos: Pinned<ConstrainedFieldPosition>,
): boolean {
  "use inline";
  const isFound = !cfpos.isConstrained && formattedValueStringBuilderImplNextField(formattedValueStringBuilderImpl, cfpos);
  if (!isFound) constrainedFieldPositionSetToEnd(cfpos, formattedValueStringBuilderImpl.string_.length);
  return isFound;
}
