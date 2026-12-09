"use dough";
"use on demand";
import { asciiLower } from "dough";
import { throwRange } from "../../index.ts";
import { Calendar, Day, Era } from "./calendar.ts";
import { daysInMonth, daysTo, isLeapYear, IsoDate } from "./iso.ts";
import { Chinese, UmmAlQura } from "./lunar.ts";
import { floor, modulo } from "./span.ts";

/** It differs in how it counts the years, if at all. */
class Gregorian extends Calendar {
  constructor(
    id: string,
    eras: Own<Era[]>,
    private readonly ahead: number,
  ) {
    super(id, eras);
  }

  startOf(year: number, month: number): number {
    return daysTo(year - this.ahead, month, 1);
  }

  yearNear(days: number): number {
    return IsoDate.ofDays(days).year + this.ahead;
  }

  daysIn(year: number, month: number): number {
    return daysInMonth(year - this.ahead, month);
  }

  dayOf(date: IsoDate): Day {
    return new Day(date.year + this.ahead, date.month, date.day);
  }

  dateOf(year: number, month: number, day: number): IsoDate {
    return new IsoDate(year - this.ahead, month, day);
  }
}

/** Twelve months of 30 days, and one with what is left */
class Coptic extends Calendar {
  constructor(
    id: string,
    eras: Own<Era[]>,
    private readonly ahead: number,
  ) {
    super(id, eras);
  }

  monthsIn(year: number): number {
    return 13;
  }

  startOf(year: number, month: number): number {
    const y = year - this.ahead;
    return -615558 + 365 * (y - 1) + floor(y / 4) + 30 * (month - 1);
  }

  yearNear(days: number): number {
    return floor((days + 615558) / 365.25) + 1 + this.ahead;
  }
}

class Indian extends Calendar {
  startOf(year: number, month: number): number {
    const isLeap = isLeapYear(year + 78);
    const before = month === 1 ? 0 : (isLeap ? 31 : 30) + 31 * Math.min(month - 2, 5) + 30 * Math.max(month - 7, 0);
    return daysTo(year + 78, 3, isLeap ? 21 : 22) + before;
  }

  yearNear(days: number): number {
    return IsoDate.ofDays(days).year - 78;
  }
}

/** The years in which the cycle of 33 has its leap day one year early */
const LATE_LEAPS: number[] = [
  1502, 1601, 1634, 1667, 1700, 1733, 1766, 1799, 1832, 1865, 1898, 1931, 1964, 1997, 2030, 2059, 2063, 2096, 2129, 2158, 2162, 2191, 2195,
  2224, 2228, 2257, 2261, 2290, 2294, 2323, 2327, 2356, 2360, 2389, 2393, 2422, 2426, 2455, 2459, 2488, 2492, 2521, 2525, 2554, 2558, 2587,
  2591, 2620, 2624, 2653, 2657, 2686, 2690, 2719, 2723, 2748, 2752, 2756, 2781, 2785, 2789, 2818, 2822, 2847, 2851, 2855, 2880, 2884, 2888,
  2913, 2917, 2921, 2946, 2950, 2954, 2979, 2983, 2987,
];

class Persian extends Calendar {
  startOf(year: number, month: number): number {
    const first = -492268 + 365 * (year - 1) + floor((8 * year + 21) / 33) - (LATE_LEAPS.includes(year - 1) ? 1 : 0);
    return first + 31 * Math.min(month - 1, 6) + 30 * Math.max(month - 7, 0);
  }

  yearNear(days: number): number {
    return floor(((days + 492268) * 33) / 12053) + 1;
  }
}

export class Islamic extends Calendar {
  constructor(
    id: string,
    private readonly epoch: number,
  ) {
    super(id, [new Era("ah", "", 1, false), new Era("bh", "", 0, true)]);
  }

  startOf(year: number, month: number): number {
    return this.epoch + 354 * (year - 1) + floor((3 + 11 * year) / 30) + 29 * (month - 1) + floor(month / 2);
  }

  yearNear(days: number): number {
    return floor((30 * (days - this.epoch) + 10646) / 10631);
  }

  isLeapYear(year: number): boolean {
    return this.daysInYear(year) > 354;
  }
}

class Hebrew extends Calendar {
  monthsBefore(year: number): number {
    return floor((235 * year - 234) / 19);
  }

  yearOfMonth(months: number): number {
    return floor((19 * months + 252) / 235);
  }

  monthsIn(year: number): number {
    return this.isLeapYear(year) ? 13 : 12;
  }

  isLeapYear(year: number): boolean {
    return modulo(7 * year + 1, 19) < 7;
  }

  leapMonthIn(year: number): number {
    return this.isLeapYear(year) ? 6 : 0;
  }

  isValidCode(code: string): boolean {
    return code === "M05L" || (code.length === 3 && code >= "M01" && code <= "M12");
  }

  withoutLeap(code: string): string {
    return "M06";
  }

  private elapsed(year: number): number {
    const months = this.monthsBefore(year);
    const days = 29 * months + floor((12084 + 13753 * months) / 25920);
    return modulo(3 * (days + 1), 7) < 3 ? days + 1 : days;
  }

  private newYear(year: number): number {
    const now = this.elapsed(year);
    return -2092590 + now + (this.elapsed(year + 1) - now === 356 ? 2 : now - this.elapsed(year - 1) === 382 ? 1 : 0);
  }

  startOf(year: number, month: number): number {
    const first = this.newYear(year);
    if (month === 1) return first;
    const kind = (this.newYear(year + 1) - first) % 10;
    const usual = this.isLeapYear(year) && month > 6 ? month - 1 : month;
    const before = 29 * (usual - 1) + floor(usual / 2) + (usual === month ? 0 : 30);
    return first + before + (kind === 5 && month > 2 ? 1 : 0) - (kind === 3 && month > 3 ? 1 : 0);
  }

  yearNear(days: number): number {
    return floor((days + 2092590) / 365.2468222) + 1;
  }
}

const era = (name: string, first: number = 1): Era => new Era(name, "", first, false);
const common = (): Era[] => [new Era("ce", "ad", 1, false), new Era("bce", "bc", 0, true)];

function japaneseEras(): Era[] {
  const reign = (name: string, year: number, month: number, day: number): Era => new Era(name, "", year, false, daysTo(year, month, day));
  const meiji = new Era("meiji", "", 1868, false, daysTo(1873, 1, 1));
  return [reign("reiwa", 2019, 5, 1), reign("heisei", 1989, 1, 8), reign("showa", 1926, 12, 25), reign("taisho", 1912, 7, 30), meiji, ...common()];
}

function make(id: string): Calendar | null {
  if (id === "gregory") return new Gregorian(id, common(), 0);
  if (id === "japanese") return new Gregorian(id, japaneseEras(), 0);
  if (id === "buddhist") return new Gregorian(id, [era("be")], 543);
  if (id === "roc") return new Gregorian(id, [era("roc"), new Era("broc", "", 0, true)], -1911);
  if (id === "coptic") return new Coptic(id, [era("am")], 0);
  if (id === "ethiopic") return new Coptic(id, [era("am"), era("aa", -5499)], 276);
  if (id === "ethioaa") return new Coptic(id, [era("aa")], 5776);
  if (id === "indian") return new Indian(id, [era("shaka")]);
  if (id === "persian") return new Persian(id, [era("ap")]);
  if (id === "hebrew") return new Hebrew(id, [era("am")]);
  if (id === "islamic-civil" || id === "islamic-tbla") return new Islamic(id, id === "islamic-civil" ? -492148 : -492149);
  if (id === "islamic-umalqura") return new UmmAlQura();
  return id === "chinese" || id === "dangi" ? new Chinese(id) : null;
}

export const ISO: Calendar = new Gregorian("iso8601", [], 0);
const known = new Map<string, Calendar>();

export function calendarNamed(name: string): Calendar {
  if (name === "iso8601") return ISO;
  const lower = asciiLower(name) ?? name;
  const id = lower === "islamicc" ? "islamic-civil" : lower === "ethiopic-amete-alem" ? "ethioaa" : lower;
  const found = id === "iso8601" ? ISO : (known.get(id) ?? make(id) ?? throwRange("'" + name.slice(0, 100) + "' is not a valid calendar identifier"));
  known.set(id, found);
  return found;
}
