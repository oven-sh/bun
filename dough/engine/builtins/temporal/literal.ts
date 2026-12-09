"use dough";
// As TOML writes dates and times
import { clockText, daysTo, offsetText, timeText } from "./iso.ts";
import { Duration, Instant, MonthDay, PlainDate, PlainDateTime, PlainTime, TemporalObject, YearMonth, Zoned } from "./objects.ts";
import { AUTO } from "./options.ts";
import { DAY, Mode, roundNumber, Span } from "./span.ts";

const MINUTE: number = 6e10;
const HOUR: number = 3.6e12;
const MOST: number = DAY - MINUTE;

export function kindOfTemporal(v: TemporalObject): string {
  if (v instanceof Instant) return "Instant";
  if (v instanceof Zoned) return "ZonedDateTime";
  if (v instanceof PlainDateTime) return "PlainDateTime";
  if (v instanceof PlainDate) return "PlainDate";
  return v instanceof PlainTime ? "PlainTime" : v instanceof YearMonth ? "PlainYearMonth" : v instanceof MonthDay ? "PlainMonthDay" : "Duration";
}

export const hasLiteral = (v: TemporalObject): boolean => !(v instanceof Duration || v instanceof YearMonth || v instanceof MonthDay);

/** Exact within two days */
const untilYear = (year: number, at: Span): number => Math.min(Math.max(daysTo(year, 1, 1) - at.days, -2), 2) * DAY - at.ns;

/** With which the year has four digits: the one that is preferred, or the nearest in whole hours, or in whole minutes. NaN if none. */
function offsetFor(at: Span, preferred: number): number {
  const least = Math.max(roundNumber(untilYear(0, at), MINUTE, Mode.Ceil), 0 - MOST);
  const most = Math.min(roundNumber(untilYear(10000, at) - 1, MINUTE, Mode.Floor), MOST);
  if (least > most) return NaN;
  const up = roundNumber(least, HOUR, Mode.Ceil), down = roundNumber(most, HOUR, Mode.Floor);
  if (preferred < least) return up <= most ? up : least;
  return preferred <= most ? preferred : down >= least ? down : most;
}

function instantText(at: Span, preferred: number, showsZero: boolean): string | null {
  const offset = offsetFor(at, preferred);
  if (offset !== offset) return null;
  return clockText(at.plusNs(offset), AUTO) + (offset === 0 && !showsZero ? "Z" : offsetText(offset));
}

/** Null if the year has not four digits */
export function literalOf(v: TemporalObject): string | null {
  if (v instanceof Instant) return instantText(v.at, 0, false);
  if (v instanceof PlainTime) return timeText(v.ns, AUTO);
  if (v instanceof Zoned) {
    const offset = v.zone.offsetAt(v.at), isWhole = offset % MINUTE === 0;
    return instantText(v.at, isWhole ? offset : 0, isWhole);
  }
  const text = v instanceof PlainDateTime ? clockText(v.clock, AUTO) : v instanceof PlainDate ? v.date.toString() : "-";
  return text.startsWith("+") || text.startsWith("-") ? null : text;
}
