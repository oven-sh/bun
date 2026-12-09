// Made by tools/from-rust/bun.sh.
import { Vec, pinned } from "../rust/vec.ts";
import { UFIELD_CATEGORY_DATE } from "./constants-3.ts";
import { Attribute, Calendar } from "./records.ts";
import { DtitvfmtFields, FieldPositionIteratorHandler, FormattedDateInterval } from "./records-3.ts";
import { IntervalWriter } from "./records-4.ts";
import { cloneCalendar } from "./members.ts";
import { newFormattedDateInterval } from "./icu-i18n-formattedval-iterimpl.ts";
import { intervalWriterFormat } from "./icu-i18n-dtitvfmt-3.ts";
import { calendarComplete, calendarSetTime } from "./icu-i18n-calendar-2.ts";

export function dateIntervalFormatFormatToValue(
  dateIntervalFormat: Pinned<DtitvfmtFields>,
  from: number,
  to: number,
): FormattedDateInterval {
  const x: Pinned<Calendar> | null = dateIntervalFormat.dateFormat.calendar.complete;
  const x2: Pinned<Calendar> | null = x !== null ? x : dateIntervalFormat.dateFormat.calendar.timed;
  const calendar = x2 ?? dateIntervalFormat.dateFormat.calendar.base;
  const fromCalendar = pinned(cloneCalendar(calendar));
  const toCalendar = pinned(cloneCalendar(calendar));
  calendarSetTime(fromCalendar, from);
  calendarSetTime(toCalendar, to);
  calendarComplete(fromCalendar);
  calendarComplete(toCalendar);
  return dateIntervalFormatFormatCalendarsToValue(dateIntervalFormat, fromCalendar, toCalendar);
}

/** The calendars are complete. */
export function dateIntervalFormatFormatCalendarsToValue(
  dateIntervalFormat: Pinned<DtitvfmtFields>,
  from: Pinned<Calendar>,
  to: Pinned<Calendar>,
): FormattedDateInterval {
  const writer = pinned(
    new IntervalWriter(
      dateIntervalFormat,
      from,
      to,
      new Vec<u16>(),
      new FieldPositionIteratorHandler(new Vec<Attribute>(), UFIELD_CATEGORY_DATE),
    ),
  );
  const laterDateFirst: boolean | null = intervalWriterFormat(writer);
  return newFormattedDateInterval(writer.text, writer.handler.attributes, laterDateFirst);
}
