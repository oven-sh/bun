"use dough";
"use on demand";
// `CreateDateTimeFormat`
import { atom } from "dough";
import * as Icu from "../../bun/icu/all.ts";
import { localZone } from "../builtins/temporal/zone.ts";
import { ahead, refuse, throwType } from "../index.ts";
import type { JS } from "../index.ts";
import { DateLook, dateLookFor } from "./date-look.ts";
import { Among, calendarsOf, Key, NUMBERS, Resolution } from "./negotiation.ts";
import { Options } from "./options.ts";
import { cycleIn, CYCLES, Field, fieldsOfPattern, MATCH_HOURS, patternsOf, withCycle } from "./patterns.ts";
import { failed, Record } from "./service.ts";
import { canonicalLocales, idOf, isEnglish, Recent } from "./tags.ts";
import { zoneNamed } from "./zones.ts";

const enum Of {
  Weekday,
  Era,
  Year,
  Month,
  Day,
  DayPeriod,
  Hour,
  Minute,
  Second,
  Fraction,
  Zone,
}

/** Sets of them */
export const enum Some {
  YearMonth = (1 << Of.Year) | (1 << Of.Month),
  MonthDay = (1 << Of.Month) | (1 << Of.Day),
  UsualDate = YearMonth | MonthDay,
  UsualTime = (1 << Of.Hour) | (1 << Of.Minute) | (1 << Of.Second),
  Usual = UsualDate | UsualTime,
  Date = UsualDate | (1 << Of.Weekday),
  Time = UsualTime | (1 << Of.DayPeriod) | (1 << Of.Fraction),
  Any = Date | Time,
  Era = 1 << Of.Era,
  Zone = 1 << Of.Zone,
  All = Any | Era | Zone,
}

class Component {
  readonly name: Atom;
  readonly values: string[];
  /** How a skeleton asks for each */
  readonly asked: string[];

  constructor(
    name: string,
    values: string,
    asked: string,
    /** What stands for it in patterns */
    readonly letters: string,
  ) {
    this.name = atom(name);
    this.values = values.split(" ");
    this.asked = asked.split(" ");
  }
}

const WORDS = "narrow short long";
const DIGITS = "2-digit numeric";
const COMPONENTS: Component[] = [
  new Component("weekday", WORDS, "EEEEE EEE EEEE", "Eec"),
  new Component("era", WORDS, "GGGGG GGG GGGG", "G"),
  new Component("year", DIGITS, "yy y", "yYurU"),
  new Component("month", DIGITS + " " + WORDS, "MM M MMMMM MMM MMMM", "ML"),
  new Component("day", DIGITS, "dd d", "d"),
  new Component("dayPeriod", WORDS, "BBBBB B BBBB", "abB"),
  new Component("hour", DIGITS, "jj j", "hHkK"),
  new Component("minute", DIGITS, "mm m", "m"),
  new Component("second", DIGITS, "ss s", "s"),
  new Component("fractionalSecondDigits", "", "S SS SSS", "S"),
  new Component("timeZoneName", "short long shortOffset longOffset shortGeneric longGeneric", "z zzzz O OOOO v vvvv", "zZOvV"),
];
/** The letter for the hour asks for a period of the day too, and the last one counts. */
const IN_SKELETONS = [Of.Weekday, Of.Era, Of.Year, Of.Month, Of.Day, Of.Hour, Of.DayPeriod, Of.Minute, Of.Second, Of.Fraction, Of.Zone];
const STYLES = ["full", "long", "medium", "short"];
const NONE = -1;

const usualCalendars = new Recent<string>(64);
let calendars: string[] | null = null;

function usualCalendarOf(locale: string): string {
  if (isEnglish(locale)) return "gregory";
  return usualCalendars.get(locale) ?? usualCalendars.keep(locale, calendarsOf(idOf(locale), false)[0]);
}

const isCalendar = (value: string): boolean => value === "gregory" || (calendars ??= calendarsOf("en", false)).includes(value);
const CALENDAR = new Key("ca", usualCalendarOf, (locale, value) => isCalendar(value));
const CYCLE = new Key("hc", () => "", (locale, value) => CYCLES.includes(value));
const NO_CYCLE = new Key("hc", () => "", () => false);

const OF_ENGLISH = new Map<string, string>([
  ["yMd", "M/d/y"],
  ["jms", "h:mm:ss a"],
  ["yMdjms", "M/d/y, h:mm:ss a"],
]);
const patterns = new Recent<string>(128);
const componentOf = (field: Field): int => COMPONENTS.findIndex(each => each.letters.includes(field.letter));

function valueShownBy({ letter, count }: Field, of: int): JS {
  if (of === Of.Fraction) return count;
  if (of === Of.Zone) return COMPONENTS[of].values[(letter === "O" ? 2 : letter === "v" || letter === "V" ? 4 : 0) + (count < 4 ? 0 : 1)];
  const isAlwaysWord = of === Of.Era || of === Of.DayPeriod || (of === Of.Weekday && letter === "E");
  const isWord = isAlwaysWord || ((of === Of.Month || of === Of.Weekday) && count > 2);
  if (isWord) return count === 4 ? "long" : count === 5 ? "narrow" : "short";
  return letter === "r" || letter === "U" ? undefined : count === 2 ? "2-digit" : "numeric";
}

const shownBy = new Recent<Gc<JS[]>>(64);

function findShown(pattern: string): JS[] {
  const shown = new Array<JS>(COMPONENTS.length).fill(undefined);
  for (const field of fieldsOfPattern(pattern)) {
    const of = componentOf(field);
    if (of >= 0) shown[of] = valueShownBy(field, of);
  }
  return shown;
}

export class DateSettings {
  readonly calendar: string;
  private readonly locale: string;
  private readonly data: string;
  private readonly system: string;
  private readonly zone: string;
  /** The letter that asks for it, and the cycle if it has to be that one */
  private readonly hour: string;
  private readonly cycle: int;
  /** The place among the values of each component */
  private readonly given: int[] = [];
  private present = 0;
  private readonly dateStyle: int;
  private readonly timeStyle: int;
  private found: DateLook | null = null;
  private known: string | null = null;

  /** `zone`: that of the object of which this is `toLocaleString` */
  constructor(
    locales: JS,
    given: JS,
    private readonly required: Some,
    private readonly usual: Some,
    zone: string | null = null,
  ) {
    const requested = canonicalLocales(locales), options = Options.coerced(given);
    options.matcher();
    const [calendar, system, hour12] = [options.type("calendar"), options.numberingSystem(), options.flag("hour12")];
    const [cycle, resolution] = [options.oneOf("hourCycle", CYCLES), new Resolution(Among.All, requested)];
    const wanted = resolution.resolve(CALENDAR, calendar);
    this.calendar = wanted === "islamic" ? "islamic-tbla" : wanted === "islamic-rgsa" ? usualCalendarOf(resolution.data) : wanted;
    this.cycle = CYCLES.indexOf(resolution.resolve(hour12 === null ? CYCLE : NO_CYCLE, cycle));
    this.hour = hour12 !== null ? (hour12 ? "h" : "H") : this.cycle < 0 ? "j" : this.cycle < 2 ? "h" : "H";
    this.system = resolution.resolve(NUMBERS, system);
    this.locale = resolution.locale;
    this.data = resolution.data;
    if (zone !== null && options.value("timeZone") !== undefined) {
      throwType("ZonedDateTime.toLocaleString does not accept a timeZone option; the ZonedDateTime's time zone is used");
    }
    const named = zone ?? options.text("timeZone");
    if (named === null && ahead.now !== null) refuse("it asks for the time zone");
    this.zone = zone ?? (named === null ? localZone().id : zoneNamed(named));
    for (const { name, values } of COMPONENTS) {
      const at = this.given.length === Of.Fraction ? options.count(name, 1, 3, 0) - 1 : options.plainChoice(name, values, NONE);
      if (at >= 0) this.present |= 1 << this.given.length;
      this.given.push(at);
    }
    options.choice("formatMatcher", ["basic", "best fit"], 1);
    this.dateStyle = options.plainChoice("dateStyle", STYLES, NONE);
    this.timeStyle = options.plainChoice("timeStyle", STYLES, NONE);
    if (this.isStyled && this.present !== 0) throwType("dateStyle and timeStyle may not be used with other DateTimeFormat options");
    if (required === Some.Date && this.timeStyle >= 0) throwType("timeStyle is specified while formatting date is requested");
    if (required === Some.Time && this.dateStyle >= 0) throwType("dateStyle is specified while formatting time is requested");
  }

  private get isStyled(): boolean {
    return this.dateStyle >= 0 || this.timeStyle >= 0;
  }

  private get tag(): string {
    return this.data + "-u-ca-" + this.calendar + "-nu-" + this.system;
  }

  private best(skeleton: string): string {
    const isPlain = isEnglish(this.data) && this.calendar === "gregory", key = this.tag + skeleton;
    const found = (isPlain ? OF_ENGLISH.get(skeleton) : undefined) ?? patterns.get(key);
    const ask = (): string | null => Icu.bestPattern(patternsOf(idOf(this.tag)), skeleton, MATCH_HOURS);
    const pattern = found ?? patterns.keep(key, ask() ?? failed("initialize DateTimeFormat"));
    return this.cycle < 0 ? pattern : withCycle(pattern, this.cycle);
  }

  private ofStyles(): string {
    const key = this.tag + String(this.dateStyle) + String(this.timeStyle), style = (n: int): int | null => (n < 0 ? null : n);
    const ask = (): string | null => Icu.patternOfStyles(style(this.timeStyle), style(this.dateStyle), idOf(this.tag), "UTC");
    const pattern = patterns.get(key) ?? patterns.keep(key, ask() ?? failed("initialize DateTimeFormat")), cycle = cycleIn(pattern);
    if (cycle < 0 || this.hour === "j") return pattern;
    if (cycle < 2 === (this.hour === "h")) return this.cycle < 0 ? pattern : withCycle(pattern, this.cycle);
    const fields = fieldsOfPattern(Icu.skeletonOf(pattern) ?? "").filter(field => componentOf(field) !== Of.DayPeriod);
    return this.best(fields.map(field => (componentOf(field) === Of.Hour ? this.hour : field.letter).repeat(field.count)).join(""));
  }

  /** `AdjustDateTimeStyleFormat` */
  private ofStylesWithin(allowed: int): string | null {
    const pattern = this.ofStyles(), all = fieldsOfPattern(Icu.skeletonOf(pattern) ?? "");
    const kept = all.filter(field => ((allowed >> componentOf(field)) & 1) !== 0);
    if (kept.length === all.length) return pattern;
    return kept.length === 0 ? null : this.best(kept.map(field => field.letter.repeat(field.count)).join(""));
  }

  /** `GetDateTimeFormat` */
  private ofComponents(required: int, usual: int, kept: int): string | null {
    const lacksAll = (this.present & required) === 0;
    if (lacksAll && kept !== Some.All && (this.present & Some.Any) !== 0) return null;
    let skeleton = "";
    for (const of of IN_SKELETONS) {
      const at = ((this.present & kept) >> of) & 1 ? this.given[of] : lacksAll && (usual >> of) & 1 ? (of === Of.Zone ? 0 : 1) : NONE;
      if (at >= 0) skeleton += of === Of.Hour ? this.hour.repeat(2 - at) : COMPONENTS[of].asked[at];
    }
    return this.best(skeleton);
  }

  private get pattern(): string {
    return (this.known ??= this.isStyled ? this.ofStyles() : this.ofComponents(this.required, this.usual, Some.All)!);
  }

  private lookWith(pattern: string, zone: string): DateLook {
    return dateLookFor(this.data, this.calendar, this.system, pattern, zone);
  }

  get look(): DateLook {
    return (this.found ??= this.lookWith(this.pattern, this.zone));
  }

  get lookOfInstants(): DateLook {
    if (this.isStyled || (this.required === Some.Any && this.usual !== Some.UsualDate)) return this.look;
    return this.lookWith(this.ofComponents(Some.Any, Some.Usual, Some.All)!, this.zone);
  }

  /** For what has only these components, and no zone */
  lookWithin(required: Some, usual: Some): DateLook {
    const allowed = required | ((required & (1 << Of.Year)) !== 0 ? Some.Era : 0);
    const pattern = this.isStyled ? this.ofStylesWithin(allowed) : this.ofComponents(required, usual, allowed);
    return this.lookWith(pattern ?? throwType("DateTimeFormat has no fields applicable to this Temporal type"), "+00:00");
  }

  tell(into: Record): void {
    const pattern = this.pattern, cycle = cycleIn(pattern);
    into.set("locale", this.locale);
    into.set("calendar", this.calendar);
    into.set("numberingSystem", this.system);
    into.set("timeZone", this.zone);
    if (cycle >= 0) into.set("hourCycle", CYCLES[cycle]), into.set("hour12", cycle < 2);
    if (this.dateStyle >= 0) into.set("dateStyle", STYLES[this.dateStyle]);
    if (this.timeStyle >= 0) into.set("timeStyle", STYLES[this.timeStyle]);
    if (this.isStyled) return;
    const shown = shownBy.get(pattern) ?? shownBy.keep(pattern, findShown(pattern));
    for (let of = 0; of < shown.length; of++) if (of !== Of.DayPeriod || this.given[of] >= 0) into.set(COMPONENTS[of].name, shown[of]);
  }
}
