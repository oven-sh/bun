// Made by tools/from-rust/bun.sh.
import { bitOf, i64, int, subarray } from "dough";
import { Ref } from "../rust/core.ts";
import { Vec, pinned, sortPart } from "../rust/vec.ts";
import { UDAT_MONTH_FIELD, UDAT_STANDALONE_MONTH_FIELD, UFIELD_CATEGORY_DATE_INTERVAL_SPAN } from "./constants-3.ts";
import { Attribute } from "./records.ts";
import { ConstrainedFieldPosition } from "./records-2.ts";
import { FormattedDateInterval } from "./records-3.ts";
import { constrainedFieldPositionSetState } from "./icu-i18n-formattedvalue.ts";

/** `later_date_first` is `None` for a single date. */
export function newFormattedDateInterval(
  string_: Pinned<Vec<u16>>,
  fields: Pinned<Vec<Attribute>>,
  laterDateFirst: boolean | null,
): FormattedDateInterval {
  string_.push(0);
  const value = pinned(new FormattedDateInterval(string_.moved(), fields.moved()));
  if (laterDateFirst !== null) {
    formattedDateIntervalAddOverlapSpans(value, bitOf(laterDateFirst));
    sortPart(
      value.fields.room,
      0,
      value.fields.length,
      (x, y) =>
        (x.start < y.start ? -1 : bitOf(x.start > y.start)) ||
        (y.limit < x.limit ? -1 : bitOf(y.limit > x.limit)) ||
        (y.category < x.category ? -1 : bitOf(y.category > x.category)) ||
        (x.field < y.field ? -1 : bitOf(x.field > y.field)),
    );
  }
  return value.moved();
}

/** Adds two spans that cover the first and the second occurrences of repeated fields: `..a.[b.c].d.[b.e.c]..` */
export function formattedDateIntervalAddOverlapSpans(formattedDateInterval: Pinned<FormattedDateInterval>, firstIndex: i32): void {
  let spans: [Attribute, Attribute] = formattedDateIntervalOverlapSpans(formattedDateInterval, firstIndex, UDAT_MONTH_FIELD);
  if (spans[0].limit > spans[1].start)
    spans = formattedDateIntervalOverlapSpans(formattedDateInterval, firstIndex, UDAT_STANDALONE_MONTH_FIELD);
  if (spans[0].start === 0x7fffffff) return;
  formattedDateInterval.fields.pushAll(spans[0], spans[1]);
}

/** Treats a stand-alone month as the field `month`. */
export function formattedDateIntervalOverlapSpans(
  formattedDateInterval: Pinned<FormattedDateInterval>,
  firstIndex: i32,
  month: i32,
): [Attribute, Attribute] {
  const kind = (field: i32): i32 => {
    if (field === UDAT_STANDALONE_MONTH_FIELD) return month;
    return field;
  };
  const spans: Lasting<Attribute[]> = [
    new Attribute(UFIELD_CATEGORY_DATE_INTERVAL_SPAN, firstIndex, 0x7fffffff, 0),
    new Attribute(UFIELD_CATEGORY_DATE_INTERVAL_SPAN, (1 - firstIndex) | 0, 0x7fffffff, 0),
  ];
  const all: Lasting<Attribute[]> = formattedDateInterval.fields.all();
  let rest: Lasting<Attribute[]> = all;
  for (;;) {
    const left: Lasting<Attribute[]> = rest;
    if (left.length > 0) rest = subarray(left, 1);
    if (!(left.length > 0)) break;
    const first = left[0];
    const lent: Gc<Ref<Lasting<Attribute[]>>> = new Ref<Lasting<Attribute[]>>(rest);
    let found: Attribute | null = null;
    for (;;) {
      const left2: Lasting<Attribute[]> = lent.value;
      if (!(left2.length > 0)) break;
      lent.value = subarray(left2, 1);
      const item = left2[0];
      if (kind(item.field) === kind(first.field)) {
        found = item;
        break;
      }
    }
    const result: Attribute | null = found;
    if (result !== null) {
      const all2: Lasting<Attribute[]> = [first, result];
      for (let i = 0; i < 2; i++) {
        const part = all2[i];
        const next = Math.max(spans[i].limit, part.limit);
        spans[i] = spans[i].withStart(Math.min(spans[i].start, part.start));
        spans[i] = spans[i].withLimit(next);
      }
    }
  }
  return [spans[0], spans[1]];
}

/** The iteration context is the index of the next field to check. */
export function formattedDateIntervalNextPosition(
  formattedDateInterval: Pinned<FormattedDateInterval>,
  cfpos: Pinned<ConstrainedFieldPosition>,
): boolean {
  const first = int(cfpos.context & 0xffffffffn) | 0;
  const all: Lasting<Attribute[]> = formattedDateInterval.fields.all();
  const from = Math.max(first, 0);
  let found: [usize, Attribute] | null = null;
  for (let item = from; item < all.length; item++) {
    const item2 = all[item];
    if (!cfpos.isConstrained || cfpos.category === item2.category) {
      found = [item, item2];
      break;
    }
  }
  const result: [usize, Attribute] | null = found;
  let next: i32;
  if (result !== null) {
    const i = result[0];
    const field = result[1];
    constrainedFieldPositionSetState(cfpos, field.category, field.field, field.start, field.limit);
    next = ((i | 0) + 1) | 0;
  } else {
    next = Math.max(first, formattedDateInterval.fields.length);
  }
  cfpos.context = i64(next);
  return result !== null;
}
