"use dough";
"use on demand";
// From cron/expression.rs
import { asciiLower, u64, wrapU64 } from "dough";
import { Civil, DAY, firstDayOf, HOUR, MINUTE, weekDay } from "../../engine/builtins/date-math.ts";

const LATEST = 8.64e15;
const ALL: u64[] = [0xfffffffffffffffn, 0xffffffn, 0xfffffffen, 0x1ffen, 0x7fn];
const MONTHS = "january february march april may june july august september october november december".split(" ");
const WEEKDAYS = "sunday monday tuesday wednesday thursday friday saturday".split(" ");
const NICKNAMES = new Map<string, string>([
  ["@yearly", "0 0 1 1 *"],
  ["@annually", "0 0 1 1 *"],
  ["@monthly", "0 0 1 * *"],
  ["@weekly", "0 0 * * 0"],
  ["@daily", "0 0 * * *"],
  ["@midnight", "0 0 * * *"],
  ["@hourly", "0 * * * *"],
]);

const enum Field {
  Minute,
  Hour,
  Day,
  Month,
  Weekday,
}

/** What the clocks are ahead of UTC at a time */
export type Offsets = (time: int) => int;

export class Invalid {
  constructor(readonly message: string) {}
}

function refuse(why: string): never {
  throw new Invalid("Invalid cron expression: " + why);
}

/** -1 unless it is one from 0 to 255 */
function numberIn(text: string): int {
  const digits = text.startsWith("+") || text.startsWith("-") ? text.slice(1) : text;
  let n = 0;
  if (digits === "" || digits.startsWith("_") || digits.endsWith("_")) return -1;
  for (const c of digits) {
    if (c === "_") continue;
    if (c < "0" || c > "9") return -1;
    n = Math.min(10 * n + c.charCodeAt(0) - 48, 256);
  }
  return n > 255 || (n > 0 && text.startsWith("-")) ? -1 : n;
}

/** A list of `*`, `a` or `a-b`, each with an optional `/step` */
function setOf(field: string, least: u8, most: u8, names: string[]): u64 {
  const value = (text: string): int => {
    const small = asciiLower(text) ?? text, named = names.findIndex(name => name === small || name.slice(0, 3) === small);
    const n = named >= 0 ? least + named : numberIn(text);
    return n >= least && n <= most ? n : refuse("value out of range for field");
  };
  let set = 0n;
  for (const part of field.split(",")) {
    if (part === "") refuse("unrecognized field syntax");
    const slash = part.indexOf("/"), base = slash < 0 ? part : part.slice(0, slash), step = slash < 0 ? 1 : numberIn(part.slice(slash + 1));
    if (step < 1 || step > 127) refuse("step value must be a positive integer");
    const dash = base.indexOf("-"), isRange = dash > 0 && dash === base.lastIndexOf("-");
    const low = base === "*" ? least : value(isRange ? base.slice(0, dash) : base);
    const high = isRange ? value(base.slice(dash + 1)) : base === "*" || slash >= 0 ? most : low;
    if (low > high) refuse("range must be ascending (use 'a,b' or 'a-max,0-b' for wrap-around)");
    for (let n = low; n <= high; n += step) set |= wrapU64(1n << u64(n & 63));
  }
  return set;
}

/** The earlier instant of a time that the clocks show twice, and the one after the shift of a time that they skip */
function instantOf(wall: int, offsetAt: Offsets): int {
  const before = offsetAt(wall - DAY);
  if (offsetAt(wall - before) === before) return wall - before;
  const after = offsetAt(wall + DAY);
  return wall - (offsetAt(wall - after) === after ? after : before);
}

export class Schedule {
  /** By field, a bit for each value that matches */
  private readonly sets: u64[];
  /** Neither was written `*`, so POSIX has either of them match. */
  private readonly takesDayOrWeekday: boolean;

  /** Five fields, or a nickname */
  constructor(text: string) {
    const words = text.replaceAll("\t", " ").split(" ").filter(word => word !== "");
    const isNickname = words.length > 0 && words[0].startsWith("@");
    const fields = isNickname ? (NICKNAMES.get(asciiLower(words.join(" ")) ?? "") ?? refuse("unrecognized field syntax")).split(" ") : words;
    if (fields.length < 5) refuse("expected 5 space-separated fields (minute hour day month weekday)");
    if (fields.length > 5) refuse("too many fields. Bun.cron uses 5 fields (minute hour day month weekday) — seconds are not supported");
    const sets = [setOf(fields[0], 0, 59, []), setOf(fields[1], 0, 23, []), setOf(fields[2], 1, 31, []), setOf(fields[3], 1, 12, MONTHS)];
    const weekdays = setOf(fields[4], 0, 7, WEEKDAYS);
    sets.push((weekdays | (weekdays >> 7n)) & ALL[Field.Weekday]);
    this.sets = sets;
    this.takesDayOrWeekday = fields[2] !== "*" && fields[4] !== "*";
  }

  private has(field: Field, value: int): boolean {
    return ((this.sets[field] >> u64(value & 63)) & 1n) !== 0n;
  }

  private matchesDay(day: int, date: int): boolean {
    const byDate = this.has(Field.Day, date), byWeekday = this.has(Field.Weekday, weekDay(day));
    return this.takesDayOrWeekday ? byDate || byWeekday : byDate && byWeekday;
  }

  private matches(wall: int): boolean {
    const day = Math.floor(wall / DAY), minutes = Math.floor((wall - day * DAY) / MINUTE), { month, date } = new Civil(wall);
    if (!this.has(Field.Minute, minutes % 60) || !this.has(Field.Hour, Math.trunc(minutes / 60))) return false;
    return this.has(Field.Month, month + 1) && this.matchesDay(day, date);
  }

  /** The instant after `from` for a time that matches, or NaN: a fixed time comes once when the clocks go back. */
  private instantAfter(from: number, wallFrom: int, wall: int, offsetAt: Offsets): number {
    const instant = instantOf(wall, offsetAt);
    const repeats = this.sets[Field.Minute] === ALL[Field.Minute] || this.sets[Field.Hour] === ALL[Field.Hour];
    // The walk steps over the repeated hour.
    if (repeats && (instant <= from || instant - from > wall - wallFrom)) {
      const end = Math.min(from + 121 * MINUTE, instant > from ? 0 + instant : Infinity);
      const minutes: int = Math.floor(from / MINUTE);
      for (let probe = (minutes + 1) * MINUTE; probe < end; probe += MINUTE)
        if (this.matches(probe + offsetAt(probe))) return 0 + probe;
    }
    return instant > from ? 0 + instant : NaN;
  }

  /** The first match after `from` within 8 years and the range of dates, or NaN */
  next(from: number, offsetAt: Offsets): number {
    if (!(Math.abs(from) <= LATEST)) return NaN;
    const time: int = Math.floor(from), wallFrom = Math.floor((time + offsetAt(time)) / MINUTE) * MINUTE, first = new Civil(wallFrom).year;
    for (let wall = wallFrom + MINUTE, year = first; year - first <= 8; ) {
      const day = Math.floor(wall / DAY), minutes = Math.floor((wall - day * DAY) / MINUTE), at = new Civil(wall);
      if (day * DAY > LATEST) return NaN;
      year = at.year;
      if (!this.has(Field.Month, at.month + 1)) wall = firstDayOf(at.month === 11 ? year + 1 : year, (at.month + 1) % 12) * DAY;
      else if (!this.matchesDay(day, at.date)) wall = (day + 1) * DAY;
      else if (!this.has(Field.Hour, Math.trunc(minutes / 60))) wall = day * DAY + (Math.trunc(minutes / 60) + 1) * HOUR;
      else {
        const instant = this.has(Field.Minute, minutes % 60) ? this.instantAfter(from, wallFrom, wall, offsetAt) : NaN;
        if (instant <= LATEST) return instant;
        wall += MINUTE;
      }
    }
    return NaN;
  }

  /** `*` or a list of numbers in each field */
  toString(): string {
    const fields: string[] = [];
    for (const [field, set] of this.sets.entries()) {
      const values: string[] = [];
      for (let n = 0; n < 60; n++) if (((set >> u64(n)) & 1n) !== 0n) values.push(String(n));
      fields.push(set === ALL[field] ? "*" : values.join(","));
    }
    return fields.join(" ");
  }
}
