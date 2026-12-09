"use dough";
"use on demand";
// From icu/i18n/{astro,chnsecal,islamcal}.rs: calendars that go by what is seen in the sky
import { Calendar, Era } from "./calendar.ts";
import { daysTo, IsoDate } from "./iso.ts";
import { floor, modulo } from "./span.ts";

/** For the years from 1300 on: three digits with a bit for each month of 30 days, the first month highest */
const LONG_MONTHS = [
  "aaad54ec96d46ea36caad5556a9792ba95d4ada55cd2d69574ab54b6a5ad4aea4f51768b6a5ad52d695b49da4dd26d955ac9b62baa5b52ba956caae92f49762b6",
  "956acaba4bd25d92dc96d54daa5b52ba55b49b655729754b6a3752b6556aaab52bc95d4ada55caad69574ab94baa5b52b6a5752768b745b5555a95b49da4dd26e",
  "936aaad54db25d52da95b4aba55b49b64b715b4ab5a55d25e92ec96d4ae996b4aba93d49da4db2ab94baa5b52ba95b2ab5555c4bd23d91da95b4ab5a56d2b693b",
  "49b6556a9754b6a56caad555b29b92ba95d4ada55aaab595749764baa5b52b6a56e4db25b52b6a5ad2ae92f49764b6a56acad655d49da4dd16d955aa5b52da95b",
  "4ad5956ca6e4aea4f52b6956aaab54bd25d92ea96d4ada95b4aba55b29b54d6a97547693749b5556aa6b52ba8bd46da35caad64db26b94baa5b52b695751768b7",
  "25b52b5655b49da4ed16d8b6aa6d52da95d4ada95b4ab653729762ba95b2ab5555b25d92ec96d2ae956b4aba55d29d54daa9b54baa3b49ba4daaaad52da95d45e",
  "a2ec9ad556b26b94baa5d52da95b52ba8bb45b92da95ab4ada4ed16e8b6a56d535695d4ada8dd46da55b29d62bb15b4ab955aaaae92ec8f5276956aaad655d29d",
].join("");

export class UmmAlQura extends Calendar {
  private readonly starts: number[] = [-492148 + 460322];

  constructor() {
    super("islamic-umalqura", [new Era("ah", "", 1, false), new Era("bh", "", 0, true)]);
    for (let i = 0; i < 301 * 12; i++) {
      const digit = parseInt(LONG_MONTHS[i >> 2], 16) | 0;
      this.starts.push(this.starts[i] + 29 + ((digit >> (3 - (i & 3))) & 1));
    }
  }

  startOf(year: number, month: number): number {
    if (year >= 1300 && year <= 1600) return this.starts[((year - 1300) * 12 + month - 1) | 0];
    return -492148 + 354 * (year - 1) + floor((3 + 11 * year) / 30) + 29 * (month - 1) + floor(month / 2);
  }

  yearNear(days: number): number {
    return floor((30 * (days + 492148) + 10646) / 10631);
  }

  isLeapYear(year: number): boolean {
    return this.daysInYear(year) > 354;
  }
}

const TURN = 2 * Math.PI;
const DEGREE = Math.PI / 180;
const MS = 86400000;
const MONTH = 29.530588853;
const YEAR = 365.242191;
const PERIGEE = 282.768422 * DEGREE;
const ECCENTRICITY = 0.016713;

const positive = (angle: number): number => angle - TURN * floor(angle / TURN);
const small = (angle: number): number => positive(angle + Math.PI) - Math.PI;
const since1990 = (time: number): number => (time + 210866760000000) / MS - 2447891.5;
const anomalyOfSun = (day: number): number => positive(positive((TURN / YEAR) * day) + 279.403303 * DEGREE - PERIGEE);

function longitudeOfSun(time: number): number {
  const mean = anomalyOfSun(since1990(time));
  let e = mean;
  for (let delta = Infinity; Math.abs(delta) > 1e-5; ) {
    delta = e - ECCENTRICITY * Math.sin(e) - mean;
    e -= delta / (1 - ECCENTRICITY * Math.cos(e));
  }
  return positive(2 * Math.atan(Math.tan(e / 2) * Math.sqrt((1 + ECCENTRICITY) / (1 - ECCENTRICITY))) + PERIGEE);
}

function ageOfMoon(time: number): number {
  const day = since1990(time);
  const sun = longitudeOfSun(time);
  const sine = Math.sin(anomalyOfSun(day));
  const mean = positive(13.1763966 * DEGREE * day + 318.351648 * DEGREE);
  let anomaly = positive(mean - 0.1114041 * DEGREE * day - 36.34041 * DEGREE);
  const evection = 1.2739 * DEGREE * Math.sin(2 * (mean - sun) - anomaly);
  anomaly += evection - 0.1858 * DEGREE * sine - 0.37 * DEGREE * sine;
  let longitude = mean + evection + 6.2886 * DEGREE * Math.sin(anomaly) - 0.1858 * DEGREE * sine + 0.214 * DEGREE * Math.sin(2 * anomaly);
  longitude += 0.6583 * DEGREE * Math.sin(2 * (longitude - sun));
  const node = positive(318.510107 * DEGREE - 0.0529539 * DEGREE * day) - 0.16 * DEGREE * sine;
  return positive(Math.atan2(Math.sin(longitude - node) * Math.cos(5.145366 * DEGREE), Math.cos(longitude - node)) + node - sun);
}

function timeOfAngle(angleAt: (time: number) => number, from: number, wanted: number, days: number, looksAhead: boolean): number {
  const period = days * MS;
  for (let start = from; ; start += (looksAhead ? 1 : -1) * Math.ceil(period / 8)) {
    let last = angleAt(start);
    let delta = ((positive(wanted - last) - (looksAhead ? 0 : TURN)) * period) / TURN;
    let time = start + Math.ceil(delta);
    for (;;) {
      const angle = angleAt(time);
      const correction = small(wanted - angle) * Math.abs(delta / small(angle - last));
      if (Math.abs(correction) > Math.abs(delta)) break;
      delta = correction;
      last = angle;
      time += Math.ceil(delta);
      if (!(Math.abs(delta) > 60000)) return time;
    }
  }
}

/** New moons near midnight: the day that is computed, and the day in the almanacs */
const WRONG_MOONS: number[] = [-5810, -5426, 10609, 15570, 17842, 20856, 21947, 36596];
const RIGHT_MOONS: number[] = [-5811, -5427, 10608, 15569, 17843, 20855, 21948, 36595];
/** First days of months on which a major solar term begins just after midnight */
const EARLY_TERMS: number[] = [-19248, -17328, 6444];

class Year {
  /** Of its months, and of the next year */
  readonly starts: number[] = [];
  leapMonth: number = 0;
}

const monthsBetween = (a: number, b: number): number => floor((b - a) / MONTH + 0.5);

export class Chinese extends Calendar {
  private readonly years = new Map<number, Year>();

  constructor(id: string) {
    super(id, []);
  }

  private offset(time: number): number {
    const startOf = (year: number, hours: number): number => (year - 1970) * 365 * MS - hours * 3600000;
    if (this.id === "chinese") return 8 * 3600000;
    return (time >= startOf(1912, 8) ? 9 : time >= startOf(1897, 8) && time < startOf(1898, 7) ? 7 : 8) * 3600000;
  }

  private timeOf(day: number): number {
    return day * MS - this.offset(day * MS);
  }

  private dayAt(time: number): number {
    return floor((time + this.offset(time)) / MS);
  }

  private solstice(year: number): number {
    return this.dayAt(timeOfAngle(longitudeOfSun, this.timeOf(daysTo(year, 12, 1)), 1.5 * Math.PI, YEAR, true));
  }

  private newMoon(near: number, looksAhead: boolean): number {
    const isCorrected = this.id === "chinese";
    const edge = isCorrected ? WRONG_MOONS.findIndex((wrong, i) => near === Math.max(wrong, RIGHT_MOONS[i])) : -1;
    const from = edge < 0 ? near : near + WRONG_MOONS[edge] - RIGHT_MOONS[edge];
    const found = this.dayAt(timeOfAngle(ageOfMoon, this.timeOf(from), 0, MONTH, looksAhead));
    const wrong = isCorrected ? WRONG_MOONS.indexOf(found) : -1;
    return wrong < 0 ? found : RIGHT_MOONS[wrong];
  }

  private term(day: number): number {
    const isEarly = this.id === "chinese" && EARLY_TERMS.includes(day);
    return modulo(floor((6 * longitudeOfSun(this.timeOf(isEarly ? day - 1 : day))) / Math.PI) + 2, 12);
  }

  /** The months that begin after the solstice of the year before, up to the first after the next one. The leap month counts from 1. */
  private betweenSolstices(year: number): Year {
    const found = new Year();
    const first = this.newMoon(this.solstice(year - 1) + 1, true);
    const count = monthsBetween(first, this.newMoon(this.solstice(year) + 1, false)) + 1;
    found.starts.push(first);
    for (let i = 0; i < count; i++) found.starts.push(this.newMoon(found.starts[i] + 25, true));
    for (let i = 0; count === 13 && i < 13 && found.leapMonth === 0; i++) {
      if (this.term(found.starts[i]) === this.term(found.starts[i + 1])) found.leapMonth = i + 1;
    }
    return found;
  }

  private year(n: number): Year {
    const known = this.years.get(n);
    if (known !== undefined) return known;
    const made = new Year();
    const now = this.betweenSolstices(n);
    const next = this.betweenSolstices(n + 1);
    const late = (y: Year): int => (y.leapMonth === 1 || y.leapMonth === 2 ? 2 : 1);
    made.starts.push(...now.starts.slice(late(now), -1), ...next.starts.slice(0, late(next) + 1));
    if (late(next) === 2) made.leapMonth = made.starts.length - 3 + next.leapMonth;
    else if (now.leapMonth > 2) made.leapMonth = now.leapMonth - 1;
    if (this.years.size > 1000) this.years.clear();
    this.years.set(n, made);
    return made;
  }

  startOf(year: number, month: number): number {
    const { starts } = this.year(year);
    return starts[Math.min(month - 1, starts.length - 1) | 0];
  }

  yearNear(days: number): number {
    return IsoDate.ofDays(days).year;
  }

  monthsIn(year: number): number {
    return this.year(year).starts.length - 1;
  }

  monthsBefore(year: number): number {
    return monthsBetween(0, this.startOf(year, 1));
  }

  yearOfMonth(months: number): number {
    let year = this.yearNear(floor(months * MONTH)) + 1;
    while (this.monthsBefore(year) > months) year--;
    return year;
  }

  leapMonthIn(year: number): number {
    return this.year(year).leapMonth;
  }

  isLeapYear(year: number): boolean {
    return this.monthsIn(year) > 12;
  }

  isValidCode(code: string): boolean {
    return code >= "M01" && code <= "M12L";
  }

  mostDaysIn(code: string): number {
    return 30;
  }
}
