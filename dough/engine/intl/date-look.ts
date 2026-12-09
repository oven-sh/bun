"use dough";
"use on demand";
// How a time is shown, given the locale, the pattern and the zone
import * as Icu from "../../bun/icu/all.ts";
import { DAY } from "../builtins/date-math.ts";
import { Category, fieldsOf, joined, sourceOf, sourcesIn } from "./numbers.ts";
import { cycleIn, CYCLES, fieldsOfPattern } from "./patterns.ts";
import { QuickDates } from "./quick-dates.ts";
import { failed, Part } from "./service.ts";
import { idOf, Recent } from "./tags.ts";
import { zoneForIcu } from "./zones.ts";

/** By the number that ICU has for the field */
const TYPES = (
  "era year month day hour hour minute second fractionalSecond weekday - - - - dayPeriod hour hour timeZoneName - weekday year - - " +
  "timeZoneName timeZoneName weekday month - - timeZoneName yearName timeZoneName timeZoneName timeZoneName relatedYear dayPeriod dayPeriod"
).split(" ");
const GREGORIAN_SINCE = -12219292800000 + DAY;
const PATIENCE = 4;
/** By then the calendars have begun for whose time before that ICU has no name. */
const ALL_BEGUN = -4.25e13;

const plainly = (text: string): string => text.replaceAll(" ", " ").replaceAll(" ", " ");

function partsIn(value: Icu.Formatted, hasSources: boolean): Part[] {
  const text = plainly(value.text), fields = fieldsOf(value, Category.Date);
  const spans = hasSources ? sourcesIn(value, Category.DateSpan) : fields;
  const parts: Part[] = [];
  for (let start = 0, end = 0; start < text.length; start = end) {
    while (end < text.length && fields[end] === fields[start] && spans[end] === spans[start]) end++;
    const type = fields[start] < 0 ? "literal" : (TYPES.at(fields[start]) ?? "-");
    parts.push(new Part(type === "-" ? "unknown" : type, text.slice(start, end), hasSources ? sourceOf(spans[start]) : ""));
  }
  return parts;
}

export class DateLook {
  private dates: Pinned<Icu.SimpleDateFormat> | null = null;
  private intervals: Pinned<Icu.DtitvfmtFields> | null = null;
  private rules: Pinned<Icu.Zone> | null = null;
  private quick: QuickDates | null = null;
  private asked = 0;
  private offset = 0;
  private since: number = NaN;
  private until: number = NaN;

  constructor(
    private readonly data: string,
    private readonly calendar: string,
    private readonly system: string,
    private readonly pattern: string,
    private readonly zone: string,
  ) {}

  private idWith(more: string): string {
    return idOf(this.data + "-u-ca-" + this.calendar + more + "-nu-" + this.system);
  }

  private get opened(): Pinned<Icu.SimpleDateFormat> {
    return (this.dates ??= Icu.openDates(this.pattern, this.idWith(""), zoneForIcu(this.zone))) ?? failed("initialize DateTimeFormat");
  }

  private value(time: number, hasSpans: boolean): Icu.Formatted {
    return Icu.formatDate(this.opened, time, hasSpans) ?? failed("format date value");
  }

  /** It is within the range of dates. */
  text(time: int): string {
    return (time >= this.since && time < this.until ? this.quick!.write(time + this.offset) : null) ?? this.ask(time);
  }

  private ask(time: int): string {
    if (++this.asked === PATIENCE && (this.calendar === "gregory" || this.calendar === "iso8601")) this.quick = this.prepare();
    const quick = this.quick;
    if (quick === null) return this.textOfAny(time);
    if (!(time >= this.since && time < this.until)) this.enter(time, quick);
    const known = quick.write(time + this.offset);
    if (known !== null) return known;
    const value = this.value(time, true), text = plainly(value.text);
    quick.learn(time + this.offset, text, value.spans.all());
    if (quick.write(time + this.offset) !== text) (this.quick = null), (this.since = NaN);
    return text;
  }

  private prepare(): QuickDates | null {
    const digits = Icu.digitsOf(this.system), zero = digits.charCodeAt(0);
    return digits.length === 10 && digits.charCodeAt(9) === zero + 9 ? QuickDates.of(this.pattern, zero) : null;
  }

  private enter(time: int, quick: QuickDates): void {
    const rules = (this.rules ??= Icu.openZone(zoneForIcu(this.zone)));
    const [offset, since, until] = Icu.periodInZone(rules, time) ?? failed("format date value");
    [this.offset, this.since, this.until] = [offset | 0, since, until];
    quick.forgetZone();
  }

  textOfAny(time: number): string {
    return this.mayLackEra(time) ? joined(this.parts(time)) : plainly(this.value(time, false).text);
  }

  private mayLackEra(time: number): boolean {
    return time < ALL_BEGUN && (this.calendar === "coptic" || this.calendar.startsWith("islamic"));
  }

  parts(time: number): Part[] {
    const parts = partsIn(this.value(time, true), false);
    const year = this.mayLackEra(time) && parts.some(part => part.type === "era") ? (Icu.yearAt(this.opened, time) ?? 1) : 1;
    if (year > 0) return parts;
    if (this.calendar === "coptic") return parts.map(part => (part.type === "era" ? new Part("era", "Anno Martyrum") : part));
    const isShort = fieldsOfPattern(this.pattern).some(field => field.letter === "y" && field.count === 2), before = String(1 - year);
    const shown = new Part("year", isShort ? before.padStart(2, "0").slice(-2) : before);
    return parts.map(part => (part.type === "era" ? new Part("era", "Before Hijra") : part.type === "year" ? shown : part));
  }

  private openIntervals(): Pinned<Icu.DtitvfmtFields> {
    const cycle = cycleIn(this.pattern), id = this.idWith(cycle < 0 ? "" : "-hc-" + CYCLES[cycle]);
    return Icu.openIntervals(Icu.skeletonOf(this.pattern) ?? "", id, zoneForIcu(this.zone)) ?? failed("initialize DateIntervalFormat");
  }

  partsOfRange(from: number, to: number, inDetail: boolean): Part[] {
    const calendar = Math.min(from, to) < GREGORIAN_SINCE ? this.opened : null;
    const value = Icu.formatInterval((this.intervals ??= this.openIntervals()), calendar, from, to) ?? failed("format date interval");
    const spans = value.spans.all();
    for (let at = 0; at < spans.length; at += 4) {
      if (spans[at] === Category.DateSpan) return inDetail ? partsIn(value, true) : [new Part("", plainly(value.text))];
    }
    return inDetail ? partsIn(this.value(from, true), true) : [new Part("", this.textOfAny(from))];
  }
}

const looks = new Recent<DateLook>(32);

export function dateLookFor(data: string, calendar: string, system: string, pattern: string, zone: string): DateLook {
  const key = data + " " + calendar + " " + system + " " + zone + " " + pattern;
  return looks.get(key) ?? looks.keep(key, new DateLook(data, calendar, system, pattern, zone));
}
