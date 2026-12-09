// Made by tools/from-rust/bun.sh.
import { i64, int, wrapI64 } from "dough";
import { checkedAddI32, divEuclidI64 } from "../rust/integers.ts";
import { divEuclidI32, remEuclidI32 } from "../rust/rare.ts";
import { AMETE_MIHRET_DELTA, INTERNALLY_SET } from "./constants.ts";
import { U_ILLEGAL_ARGUMENT_ERROR } from "./constants-3.ts";
import { Calendar, CalendarField } from "./records.ts";
import { CalendarType } from "./records-2.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { calendarSetDateFields } from "./icu-i18n-calendar-2.ts";

/** Returns the Julian day before the first day of the month. */
export function cecalMonthStart(cal: Pinned<Calendar>, eyear: i32, month: i32): i64 {
  const year: i64 = i64(eyear) + i64(divEuclidI32(month, 13));
  const x2 = cal.calendarType;
  return wrapI64(
    wrapI64(wrapI64(365n * year) + divEuclidI64(year, 4n)) +
      i64(
        ((((x2 === CalendarType.Coptic ? 0x1bd799 : x2 === CalendarType.EthiopicAmeteAlem ? -0x4595b : 0x1a4dd0) +
          (Math.imul(30, remEuclidI32(month, 13)) | 0)) |
          0) -
          1) |
          0,
      ),
  );
}

export function cecalYearLength(eyear: i32): i32 {
  const year: i64 = i64((eyear + 1) | 0);
  const year2: i64 = i64(eyear);
  return (
    int(
      wrapI64(wrapI64(wrapI64(365n * year) + divEuclidI64(year, 4n)) - wrapI64(wrapI64(365n * year2) + divEuclidI64(year2, 4n))) &
        0xffffffffn,
    ) | 0
  );
}

export function cecalComputeFields(cal: Pinned<Calendar>, julianDay: i32): void {
  const x2 = cal.calendarType;
  const x: i32 | null = checkedAddI32(
    julianDay,
    0 - (x2 === CalendarType.Coptic ? 0x1bd799 : x2 === CalendarType.EthiopicAmeteAlem ? -0x4595b : 0x1a4dd0),
  );
  if (x === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const cycles = divEuclidI32(x, 1461);
  const dayOfCycle = remEuclidI32(x, 1461);
  const yearOfCycle = Math.min(0 + Math.trunc(dayOfCycle / 365), 3);
  const eyear = ((Math.imul(4, cycles) | 0) + yearOfCycle) | 0;
  const dayOfYear = (dayOfCycle - (Math.imul(365, yearOfCycle) | 0)) | 0;
  let era: i32;
  let year: i32;
  const x3 = cal.calendarType as CalendarType;
  if (x3 === CalendarType.EthiopicAmeteAlem) {
    era = 0;
    year = eyear;
  } else if (eyear > 0) {
    era = 1;
    year = eyear;
  } else if (x3 === CalendarType.Coptic) {
    era = 0;
    year = (1 - eyear) | 0;
  } else {
    era = 0;
    year = (eyear + AMETE_MIHRET_DELTA) | 0;
  }
  calendarSetDateFields(cal, eyear, 0 + Math.trunc(dayOfYear / 30), (0 + (dayOfYear % 30) + 1) | 0, (dayOfYear + 1) | 0);
  if (CalendarField.Era < 24) cal.fields.values[CalendarField.Era] = era;
  if (CalendarField.Era < 24) cal.fields.stamps[CalendarField.Era] = INTERNALLY_SET;
  if (CalendarField.Year < 24) cal.fields.values[CalendarField.Year] = year;
  if (CalendarField.Year < 24) cal.fields.stamps[CalendarField.Year] = INTERNALLY_SET;
}
