// Made by tools/from-rust/bun.sh.
import { CALENDAR_UNSET, EPOCH_START_AS_JULIAN_DAY, INTERNALLY_SET } from "./constants.ts";
import { MINIMUM_USER_STAMP } from "./constants-2.ts";
import { U_ILLEGAL_ARGUMENT_ERROR, U_UNSUPPORTED_ERROR } from "./constants-3.ts";
import { Calendar, CalendarField } from "./records.ts";
import { CalendarType } from "./records-2.ts";
import type { TimeZone } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { ONE_DAY } from "./tables-3.ts";
import { CALENDAR_DATE_FIELDS, LOCAL_OPTIONS_DEFAULT } from "./tables-6.ts";
import { timeZoneGetOffsetFromLocal } from "./icu-i18n-timezone.ts";
import { calendarJulianDayOf } from "./icu-i18n-calendar-2.ts";

export function calendarComputeTime(calendar: Pinned<Calendar>): number {
  const julianDay = calendarComputeJulianDay(calendar);
  const get = (field: CalendarField): number => {
    let x: i32;
    if (field < 24) {
      const value = calendar.fields.values[field];
      x = value;
    } else {
      x = 0;
    }
    const x2: i32 = x;
    return x2 as number;
  };
  const millisInDay: number =
    ((get(CalendarField.HourOfDay) * 60 + get(CalendarField.Minute)) * 60 + get(CalendarField.Second)) * 1000 +
    get(CalendarField.Millisecond);
  const wall: number = ((julianDay as number) - (EPOCH_START_AS_JULIAN_DAY as number)) * ONE_DAY + millisInDay;
  const x: TimeZone | null = calendar.zone;
  if (x === null) throw new ThrownUErrorCode(U_UNSUPPORTED_ERROR);
  const offsets = timeZoneGetOffsetFromLocal(x, wall, LOCAL_OPTIONS_DEFAULT);
  return wall - (((offsets.rawOffset + offsets.dstSavings) | 0) as number);
}

/** Returns `alternate_field` if it is newer, else `default_field`. */
export function calendarNewerField(calendar: Pinned<Calendar>, defaultField: CalendarField, alternateField: CalendarField): CalendarField {
  let x: i8;
  if (alternateField < 24) {
    const value = calendar.fields.stamps[alternateField];
    x = value;
  } else {
    x = 0;
  }
  let x2: i8;
  if (defaultField < 24) {
    const value = calendar.fields.stamps[defaultField];
    x2 = value;
  } else {
    x2 = 0;
  }
  if (x > x2) return alternateField;
  return defaultField;
}

/** Fields are unset after `compute_date_fields` has failed, which no Gregorian calendar does. */
export function calendarGetOr(calendar: Pinned<Calendar>, field: CalendarField, default_: i32): i32 {
  let x: i8;
  if (field < 24) {
    const value = calendar.fields.stamps[field];
    x = value;
  } else {
    x = 0;
  }
  const x2 = calendar.calendarType;
  {
    switch (x2) {
      case CalendarType.Gregorian:
      case CalendarType.Buddhist:
      case CalendarType.Roc:
      case CalendarType.Japanese:
      case CalendarType.Iso8601: {
        if (x === CALENDAR_UNSET) throw new ThrownUErrorCode(U_UNSUPPORTED_ERROR);
        break;
      }
    }
    if (x === CALENDAR_UNSET) return default_;
    let x3: i32;
    if (field < 24) {
      const value = calendar.fields.values[field];
      x3 = value;
    } else {
      x3 = 0;
    }
    return x3;
  }
}

export function calendarComputeJulianDay(calendar: Pinned<Calendar>): i32 {
  let x: i8;
  if (CalendarField.JulianDay < 24) {
    const value = calendar.fields.stamps[CalendarField.JulianDay];
    x = value;
  } else {
    x = 0;
  }
  let holds: boolean = x >= MINIMUM_USER_STAMP;
  if (holds) {
    let found: boolean = true;
    for (const item of CALENDAR_DATE_FIELDS) {
      let x2: i8;
      if (item < 24) {
        const value = calendar.fields.stamps[item];
        x2 = value;
      } else {
        x2 = 0;
      }
      if (!(x2 <= x)) {
        found = false;
        break;
      }
    }
    holds = found;
  }
  if (holds) {
    let x2: i32;
    if (CalendarField.JulianDay < 24) {
      const value = calendar.fields.values[CalendarField.JulianDay];
      x2 = value;
    } else {
      x2 = 0;
    }
    return x2;
  }
  const dayField = calendarNewerField(calendar, CalendarField.Date, CalendarField.DayOfYear);
  let x2: i8;
  if (CalendarField.Era < 24) {
    const value = calendar.fields.stamps[CalendarField.Era];
    x2 = value;
  } else {
    x2 = 0;
  }
  let x3: i8;
  if (CalendarField.Year < 24) {
    const value = calendar.fields.stamps[CalendarField.Year];
    x3 = value;
  } else {
    x3 = 0;
  }
  const isByEra = Math.max(x2, x3) >= MINIMUM_USER_STAMP;
  let x4: i8;
  if (dayField < 24) {
    const value = calendar.fields.stamps[dayField];
    x4 = value;
  } else {
    x4 = 0;
  }
  let holds2: boolean = x4 === CALENDAR_UNSET;
  if (!holds2) {
    let holds3: boolean = isByEra;
    if (holds3) {
      const x6 = calendar.calendarType;
      holds3 = !(x6 === CalendarType.EthiopicAmeteAlem || x6 === CalendarType.Hebrew);
    }
    holds2 = holds3;
  }
  if (holds2) throw new ThrownUErrorCode(U_UNSUPPORTED_ERROR);
  const year = calendarGetOr(calendar, calendarNewerField(calendar, CalendarField.ExtendedYear, CalendarField.Year), 1);
  if (CalendarField.ExtendedYear < 24) calendar.fields.values[CalendarField.ExtendedYear] = year;
  if (CalendarField.ExtendedYear < 24) calendar.fields.stamps[CalendarField.ExtendedYear] = INTERNALLY_SET;
  if (year > 0x51eb85) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const month: i32 | null = dayField === CalendarField.Date ? calendarGetOr(calendar, CalendarField.Month, 0) : null;
  let x5: i32;
  if (dayField < 24) {
    const value = calendar.fields.values[dayField];
    x5 = value;
  } else {
    x5 = 0;
  }
  return calendarJulianDayOf(calendar, year, month, x5);
}
