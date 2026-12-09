// Made by tools/from-rust/bun.sh.
import { ch } from "dough";
import { unreachable } from "../rust/core.ts";
import { usizeOfInt } from "../rust/integers.ts";
import { MAX_INT_COUNT } from "./constants.ts";
import {
  UDAT_AM_PM_FIELD,
  UDAT_AM_PM_MIDNIGHT_NOON_FIELD,
  UDAT_DATE_FIELD,
  UDAT_DAY_OF_WEEK_FIELD,
  UDAT_DAY_OF_WEEK_IN_MONTH_FIELD,
  UDAT_DAY_OF_YEAR_FIELD,
  UDAT_DOW_LOCAL_FIELD,
  UDAT_ERA_FIELD,
  UDAT_EXTENDED_YEAR_FIELD,
  UDAT_FLEXIBLE_DAY_PERIOD_FIELD,
  UDAT_FRACTIONAL_SECOND_FIELD,
  UDAT_HOUR0_FIELD,
  UDAT_HOUR1_FIELD,
  UDAT_HOUR_OF_DAY0_FIELD,
  UDAT_HOUR_OF_DAY1_FIELD,
  UDAT_JULIAN_DAY_FIELD,
  UDAT_MILLISECONDS_IN_DAY_FIELD,
  UDAT_MINUTE_FIELD,
  UDAT_MONTH_FIELD,
  UDAT_QUARTER_FIELD,
  UDAT_RELATED_YEAR_FIELD,
  UDAT_SECOND_FIELD,
  UDAT_STANDALONE_DAY_FIELD,
  UDAT_STANDALONE_MONTH_FIELD,
  UDAT_STANDALONE_QUARTER_FIELD,
  UDAT_TIMEZONE_FIELD,
  UDAT_TIMEZONE_GENERIC_FIELD,
  UDAT_TIMEZONE_ISO_FIELD,
  UDAT_TIMEZONE_ISO_LOCAL_FIELD,
  UDAT_TIMEZONE_LOCALIZED_GMT_OFFSET_FIELD,
  UDAT_TIMEZONE_RFC_FIELD,
  UDAT_TIMEZONE_SPECIAL_FIELD,
  UDAT_WEEK_OF_MONTH_FIELD,
  UDAT_WEEK_OF_YEAR_FIELD,
  UDAT_YEAR_FIELD,
  UDAT_YEAR_NAME_FIELD,
  UDAT_YEAR_WOY_FIELD,
  U_INVALID_FORMAT_ERROR,
} from "./constants-3.ts";
import { Calendar, CalendarField } from "./records.ts";
import { CalendarType } from "./records-2.ts";
import type { DateNumberFormat } from "./records-2.ts";
import { List } from "./records-5.ts";
import { SmpdtfmtWriter } from "./records-9.ts";
import { ThrownUErrorCode, ZoneStyle } from "./records-11.ts";
import { dateNumberFormatFormat } from "./icu-i18n-datefmt-numbers.ts";
import { dateFormatSymbolsNameIn } from "./icu-i18n-dtfmtsym.ts";
import { simpleDateFormatYearFormat } from "./icu-i18n-smpdtfmt-2.ts";
import {
  smpdtfmtWriterDayOfMonth,
  smpdtfmtWriterDayPeriod,
  smpdtfmtWriterFlexibleDayPeriod,
  smpdtfmtWriterMonth,
  smpdtfmtWriterRareZone,
  smpdtfmtWriterZone,
} from "./icu-i18n-smpdtfmt-4.ts";
import { calendarLocalDayOfWeek, calendarMillisInDay, calendarRelatedYear, calendarWeekNumber } from "./icu-i18n-calendar-2.ts";

/** The position of the field is recorded after an inner error. ICU4C: smpdtfmt.cpp, SimpleDateFormat::subFormat */
export function smpdtfmtWriterField(
  smpdtfmtWriter: Pinned<SmpdtfmtWriter>,
  letter: u8,
  count: usize,
  cal: Pinned<Calendar> | ThrownUErrorCode,
): [i32, true | ThrownUErrorCode] {
  const symbols = smpdtfmtWriter.format.symbols;
  if (!!(cal instanceof ThrownUErrorCode)) return smpdtfmtWriterRareField(smpdtfmtWriter, letter, count, cal);
  const get = (field: CalendarField): i32 => {
    let x: i32;
    if (field < 24) {
      const value = cal.fields.values[field];
      x = value;
    } else {
      x = 0;
    }
    const x2: i32 = x;
    return x2;
  };
  const orIf0 = (hour: i32, last: i32): i32 => {
    if (hour === 0) return last;
    return hour;
  };
  const x = cal.calendarType;
  const isChinese = x === CalendarType.Chinese || x === CalendarType.Dangi;
  let field: i32;
  let number: i32;
  matched: {
    switch (letter) {
      case ch("G"): {
        if (isChinese) {
          const numbers = smpdtfmtWriter.format.numberFormat;
          let result: true | ThrownUErrorCode;
          try {
            dateNumberFormatFormat(numbers, smpdtfmtWriter.text, get(CalendarField.Era), 1, 9);
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownUErrorCode)) throw e;
            result = e;
          }
          return [UDAT_ERA_FIELD, result];
        }
        let result: true | ThrownUErrorCode;
        try {
          const index = get(CalendarField.Era);
          smpdtfmtWriterNameIn(
            smpdtfmtWriter,
            count === 4 ? symbols.eras.wide : count === 5 ? symbols.eras.narrow : symbols.eras.abbreviated,
            index,
          );
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result = e;
        }
        return [UDAT_ERA_FIELD, result];
      }
      case ch("y"): {
        const numbers: DateNumberFormat = simpleDateFormatYearFormat(smpdtfmtWriter.format, cal.calendarType, smpdtfmtWriter.pattern);
        let result: true | ThrownUErrorCode;
        try {
          smpdtfmtWriterYear(smpdtfmtWriter, numbers, count, get(CalendarField.Year));
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result = e;
        }
        return [UDAT_YEAR_FIELD, result];
      }
      case ch("Y"): {
        let result: true | ThrownUErrorCode;
        try {
          smpdtfmtWriterYear(smpdtfmtWriter, smpdtfmtWriter.format.numberFormat, count, get(CalendarField.YearWoy));
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result = e;
        }
        return [UDAT_YEAR_WOY_FIELD, result];
      }
      case ch("U"): {
        let result: true | ThrownUErrorCode;
        try {
          smpdtfmtWriterYearName(smpdtfmtWriter, count, get(CalendarField.Year));
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result = e;
        }
        return [UDAT_YEAR_NAME_FIELD, result];
      }
      case ch("M"): {
        let result: true | ThrownUErrorCode;
        try {
          smpdtfmtWriterMonth(smpdtfmtWriter, false, count, cal);
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result = e;
        }
        return [UDAT_MONTH_FIELD, result];
      }
      case ch("L"): {
        let result: true | ThrownUErrorCode;
        try {
          smpdtfmtWriterMonth(smpdtfmtWriter, true, count, cal);
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result = e;
        }
        return [UDAT_STANDALONE_MONTH_FIELD, result];
      }
      case ch("E"): {
        if (count <= 5) {
          let result: true | ThrownUErrorCode;
          try {
            const index = (get(CalendarField.DayOfWeek) - 1) | 0;
            smpdtfmtWriterNameIn(
              smpdtfmtWriter,
              count === 4
                ? symbols.weekdays.format.wide
                : count === 5
                  ? symbols.weekdays.format.narrow
                  : symbols.weekdays.format.abbreviated,
              index,
            );
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownUErrorCode)) throw e;
            result = e;
          }
          return [UDAT_DAY_OF_WEEK_FIELD, result];
        }
        break;
      }
      case ch("c"): {
        if (count >= 3 && count <= 5) {
          const names = symbols.weekdays.standalone;
          let result: true | ThrownUErrorCode;
          try {
            const index = (get(CalendarField.DayOfWeek) - 1) | 0;
            smpdtfmtWriterNameIn(smpdtfmtWriter, count === 4 ? names.wide : count === 5 ? names.narrow : names.abbreviated, index);
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownUErrorCode)) throw e;
            result = e;
          }
          return [UDAT_STANDALONE_DAY_FIELD, result];
        }
        break;
      }
      case ch("a"): {
        let result: true | ThrownUErrorCode;
        try {
          const index = get(CalendarField.AmPm);
          smpdtfmtWriterNameIn(
            smpdtfmtWriter,
            count === 4 ? symbols.amPm.wide : count === 5 ? symbols.amPm.narrow : symbols.amPm.abbreviated,
            index,
          );
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result = e;
        }
        return [UDAT_AM_PM_FIELD, result];
      }
      case ch("B"): {
        let result: true | ThrownUErrorCode;
        try {
          smpdtfmtWriterFlexibleDayPeriod(smpdtfmtWriter, count, cal);
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result = e;
        }
        return [UDAT_FLEXIBLE_DAY_PERIOD_FIELD, result];
      }
      case ch("z"): {
        let result: true | ThrownUErrorCode;
        try {
          smpdtfmtWriterZone(smpdtfmtWriter, ZoneStyle.Specific, count, cal);
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result = e;
        }
        return [UDAT_TIMEZONE_FIELD, result];
      }
      case ch("v"): {
        if (count === 1 || count === 4) {
          let result: true | ThrownUErrorCode;
          try {
            smpdtfmtWriterZone(smpdtfmtWriter, ZoneStyle.Generic, count, cal);
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownUErrorCode)) throw e;
            result = e;
          }
          return [UDAT_TIMEZONE_GENERIC_FIELD, result];
        }
        break;
      }
      case ch("O"): {
        if (count === 1 || count === 4) {
          let result: true | ThrownUErrorCode;
          try {
            smpdtfmtWriterZone(smpdtfmtWriter, ZoneStyle.LocalizedGmt, count, cal);
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownUErrorCode)) throw e;
            result = e;
          }
          return [UDAT_TIMEZONE_LOCALIZED_GMT_OFFSET_FIELD, result];
        }
        break;
      }
      case ch("r"): {
        if (isChinese) {
          field = UDAT_RELATED_YEAR_FIELD;
          number = get(CalendarField.ExtendedYear);
          break matched;
        }
        break;
      }
      case ch("d"): {
        if (count <= 2) {
          field = UDAT_DATE_FIELD;
          number = get(CalendarField.Date);
          break matched;
        }
        break;
      }
      case ch("H"): {
        field = UDAT_HOUR_OF_DAY0_FIELD;
        number = get(CalendarField.HourOfDay);
        break matched;
      }
      case ch("k"): {
        field = UDAT_HOUR_OF_DAY1_FIELD;
        number = orIf0(get(CalendarField.HourOfDay), 24);
        break matched;
      }
      case ch("K"): {
        field = UDAT_HOUR0_FIELD;
        number = get(CalendarField.Hour);
        break matched;
      }
      case ch("h"): {
        field = UDAT_HOUR1_FIELD;
        number = orIf0(get(CalendarField.Hour), 12);
        break matched;
      }
      case ch("m"): {
        field = UDAT_MINUTE_FIELD;
        number = get(CalendarField.Minute);
        break matched;
      }
      case ch("s"): {
        field = UDAT_SECOND_FIELD;
        number = get(CalendarField.Second);
        break matched;
      }
      case ch("S"): {
        if (count === 1) {
          field = UDAT_FRACTIONAL_SECOND_FIELD;
          number = 0 + Math.trunc(get(CalendarField.Millisecond) / 100);
          break matched;
        }
        if (count === 2) {
          field = UDAT_FRACTIONAL_SECOND_FIELD;
          number = 0 + Math.trunc(get(CalendarField.Millisecond) / 10);
          break matched;
        }
        if (count === 3) {
          field = UDAT_FRACTIONAL_SECOND_FIELD;
          number = get(CalendarField.Millisecond);
          break matched;
        }
        break;
      }
    }
    return smpdtfmtWriterRareField(smpdtfmtWriter, letter, count, cal);
  }
  const numbers = smpdtfmtWriter.format.numberFormat;
  let result: true | ThrownUErrorCode;
  try {
    dateNumberFormatFormat(numbers, smpdtfmtWriter.text, number, count, MAX_INT_COUNT);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  return [field, result];
}

/** Writes the fields that no linked pattern has, and those that do without the calendar if it has failed. */
export function smpdtfmtWriterRareField(
  smpdtfmtWriter: Pinned<SmpdtfmtWriter>,
  letter: u8,
  count: usize,
  cal: Pinned<Calendar> | ThrownUErrorCode,
): [i32, true | ThrownUErrorCode] {
  "use cold";
  switch (letter) {
    case ch("l"): {
      return [UDAT_MONTH_FIELD, true];
    }
    case ch("b"): {
      let result: true | ThrownUErrorCode;
      try {
        smpdtfmtWriterDayPeriod(smpdtfmtWriter, null, count, cal);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      return [UDAT_AM_PM_MIDNIGHT_NOON_FIELD, result];
    }
    case ch("B"): {
      let result: true | ThrownUErrorCode;
      try {
        smpdtfmtWriterFlexibleDayPeriod(smpdtfmtWriter, count, cal);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      return [UDAT_FLEXIBLE_DAY_PERIOD_FIELD, result];
    }
  }
  if (cal instanceof ThrownUErrorCode) throw cal;
  const symbols = smpdtfmtWriter.format.symbols;
  const numbers = smpdtfmtWriter.format.numberFormat;
  const get = (field: CalendarField): i32 => {
    let x: i32;
    if (field < 24) {
      const value = cal.fields.values[field];
      x = value;
    } else {
      x = 0;
    }
    const x2: i32 = x;
    return x2;
  };
  let field: i32;
  switch (letter) {
    case ch("d"): {
      field = UDAT_DATE_FIELD;
      break;
    }
    case ch("S"): {
      field = UDAT_FRACTIONAL_SECOND_FIELD;
      break;
    }
    case ch("E"): {
      field = UDAT_DAY_OF_WEEK_FIELD;
      break;
    }
    case ch("D"): {
      field = UDAT_DAY_OF_YEAR_FIELD;
      break;
    }
    case ch("F"): {
      field = UDAT_DAY_OF_WEEK_IN_MONTH_FIELD;
      break;
    }
    case ch("w"): {
      field = UDAT_WEEK_OF_YEAR_FIELD;
      break;
    }
    case ch("W"): {
      field = UDAT_WEEK_OF_MONTH_FIELD;
      break;
    }
    case ch("e"): {
      field = UDAT_DOW_LOCAL_FIELD;
      break;
    }
    case ch("u"): {
      field = UDAT_EXTENDED_YEAR_FIELD;
      break;
    }
    case ch("g"): {
      field = UDAT_JULIAN_DAY_FIELD;
      break;
    }
    case ch("A"): {
      field = UDAT_MILLISECONDS_IN_DAY_FIELD;
      break;
    }
    case ch("Z"): {
      field = UDAT_TIMEZONE_RFC_FIELD;
      break;
    }
    case ch("v"): {
      field = UDAT_TIMEZONE_GENERIC_FIELD;
      break;
    }
    case ch("c"): {
      field = UDAT_STANDALONE_DAY_FIELD;
      break;
    }
    case ch("Q"): {
      field = UDAT_QUARTER_FIELD;
      break;
    }
    case ch("q"): {
      field = UDAT_STANDALONE_QUARTER_FIELD;
      break;
    }
    case ch("V"): {
      field = UDAT_TIMEZONE_SPECIAL_FIELD;
      break;
    }
    case ch("O"): {
      field = UDAT_TIMEZONE_LOCALIZED_GMT_OFFSET_FIELD;
      break;
    }
    case ch("X"): {
      field = UDAT_TIMEZONE_ISO_FIELD;
      break;
    }
    case ch("x"): {
      field = UDAT_TIMEZONE_ISO_LOCAL_FIELD;
      break;
    }
    case ch("r"): {
      field = UDAT_RELATED_YEAR_FIELD;
      break;
    }
    default: {
      throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
    }
  }
  let number: i32;
  let minDigits: usize;
  matched: {
    arm: {
      switch (letter) {
        case ch("d"): {
          if (get(CalendarField.Date) > 0) {
            let result: true | ThrownUErrorCode;
            try {
              smpdtfmtWriterDayOfMonth(smpdtfmtWriter, get(CalendarField.Date));
              result = true;
            } catch (e) {
              if (!(e instanceof ThrownUErrorCode)) throw e;
              result = e;
            }
            return [field, result];
          }
          number = get(CalendarField.Date);
          minDigits = count;
          break matched;
        }
        case ch("S"): {
          let result: true | ThrownUErrorCode;
          try {
            const x = dateNumberFormatFormat(numbers, smpdtfmtWriter.text, get(CalendarField.Millisecond), 3, MAX_INT_COUNT);
            dateNumberFormatFormat(numbers, smpdtfmtWriter.text, 0, count - 3, MAX_INT_COUNT);
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownUErrorCode)) throw e;
            result = e;
          }
          return [field, result];
        }
        case ch("c"): {
          if (count < 3) {
            number = calendarLocalDayOfWeek(cal);
            minDigits = 1;
            break matched;
          }
          break arm;
        }
        case ch("e"): {
          if (count < 3) {
            number = calendarLocalDayOfWeek(cal);
            minDigits = count;
            break matched;
          }
          break arm;
        }
        case ch("E"): {
          break arm;
        }
        case ch("Q"):
        case ch("q"): {
          if (count < 3) {
            number = (0 + Math.trunc(get(CalendarField.Month) / 3) + 1) | 0;
            minDigits = count;
            break matched;
          }
          const names = letter === ch("q") ? symbols.quarters.standalone : symbols.quarters.format;
          let result: true | ThrownUErrorCode;
          try {
            const index = 0 + Math.trunc(get(CalendarField.Month) / 3);
            const x2 = Math.min(count, 5);
            smpdtfmtWriterNameIn(smpdtfmtWriter, x2 === 4 ? names.wide : x2 === 5 ? names.narrow : names.abbreviated, index);
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownUErrorCode)) throw e;
            result = e;
          }
          return [field, result];
        }
        case ch("D"): {
          number = get(CalendarField.DayOfYear);
          minDigits = count;
          break matched;
        }
        case ch("F"): {
          number = (0 + Math.trunc(((get(CalendarField.Date) - 1) | 0) / 7) + 1) | 0;
          minDigits = count;
          break matched;
        }
        case ch("w"): {
          number = get(CalendarField.WeekOfYear);
          minDigits = count;
          break matched;
        }
        case ch("W"): {
          number = calendarWeekNumber(cal, get(CalendarField.Date));
          minDigits = count;
          break matched;
        }
        case ch("u"): {
          number = get(CalendarField.ExtendedYear);
          minDigits = count;
          break matched;
        }
        case ch("g"): {
          number = get(CalendarField.JulianDay);
          minDigits = count;
          break matched;
        }
        case ch("A"): {
          number = calendarMillisInDay(cal);
          minDigits = count;
          break matched;
        }
        case ch("r"): {
          number = calendarRelatedYear(cal);
          minDigits = count;
          break matched;
        }
        default: {
          let result: true | ThrownUErrorCode;
          try {
            smpdtfmtWriterRareZone(smpdtfmtWriter, letter, count, cal);
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownUErrorCode)) throw e;
            result = e;
          }
          return [field, result];
        }
      }
      unreachable();
    }
    const names =
      count === 6
        ? letter === ch("c")
          ? symbols.shortWeekdays.standalone
          : symbols.shortWeekdays.format
        : count === 4
          ? (letter === ch("c") ? symbols.weekdays.standalone : symbols.weekdays.format).wide
          : count === 5
            ? (letter === ch("c") ? symbols.weekdays.standalone : symbols.weekdays.format).narrow
            : (letter === ch("c") ? symbols.weekdays.standalone : symbols.weekdays.format).abbreviated;
    let result: true | ThrownUErrorCode;
    try {
      smpdtfmtWriterNameIn(smpdtfmtWriter, names, (get(CalendarField.DayOfWeek) - 1) | 0);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    return [field, result];
  }
  let result: true | ThrownUErrorCode;
  try {
    dateNumberFormatFormat(numbers, smpdtfmtWriter.text, number, minDigits, MAX_INT_COUNT);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  return [field, result];
}

export function smpdtfmtWriterNameIn(smpdtfmtWriter: Pinned<SmpdtfmtWriter>, names: List, index: i32): void {
  "use inline";
  const name: Lasting<u16[]> | null = dateFormatSymbolsNameIn(smpdtfmtWriter.format.symbols, names, usizeOfInt(index));
  smpdtfmtWriter.text.addAll(name !== null ? name : []);
}

export function smpdtfmtWriterYear(smpdtfmtWriter: Pinned<SmpdtfmtWriter>, numbers: DateNumberFormat, count: usize, year: i32): void {
  "use inline";
  const maxDigits = count === 2 ? 2 : MAX_INT_COUNT;
  dateNumberFormatFormat(numbers, smpdtfmtWriter.text, year, count, maxDigits);
}

export function smpdtfmtWriterYearName(smpdtfmtWriter: Pinned<SmpdtfmtWriter>, count: usize, year: i32): void {
  const names = smpdtfmtWriter.format.symbols.yearNames;
  if (names.start !== 0xffffffff && year <= Math.min(names.len, 0x7fffffff)) {
    smpdtfmtWriterNameIn(smpdtfmtWriter, names, (year - 1) | 0);
    return;
  }
  smpdtfmtWriterYear(smpdtfmtWriter, smpdtfmtWriter.format.numberFormat, count, year);
}
