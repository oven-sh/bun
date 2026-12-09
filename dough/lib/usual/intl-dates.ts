// What `Intl` says about dates in the languages of tools/usual-intl.ts. It traps on all else.
import { Civil, DAY, HOUR, MINUTE, modulo, SECOND, timeClip, weekDay } from "../../engine/builtins/date-math.ts";
import { atlas, Zone, zoneCalled, zoneHere } from "../../engine/builtins/date-zone.ts";
import { Date } from "./date.ts";
import dates from "./intl-dates.txt" with { type: "text" };
import type { $FormatPart, $RangePart } from "./intl-numbers.ts";
import { $Asked, $chosen, $fieldsFor, $inDigits, $inOrder, $mustLackOption, $option, $wellFormed } from "./intl-options.ts";
import ranges from "./intl-ranges.txt" with { type: "text" };
import zones from "./intl-zones.txt" with { type: "text" };

const enum Field {
  Dates,
  Times,
  Glues,
  /** Likewise for styles */
  Styles,
  /** Times with each of `ZONES`, and with parts of a second. The first is what a date alone is put in. */
  Extras = 6,
  Odd = 11,
  Patterns,
  Tables,
  Zones,
  Cycles,
}

/** By the largest field that differs */
const enum Range {
  Dates,
  Times,
  Glues,
  Styles,
  /** Times beside dates that differ */
  Inner,
  Fits,
  Patterns,
  Tables,
}

type Put = (type: string, value: string, source: string) => void;

const COUNTED = ["", "numeric", "2-digit", "long", "short", "narrow"];
const STYLES = ["", "full", "long", "medium", "short"];
const ZONES = ["short", "long", "shortOffset", "longOffset"];
const CALENDARS = " buddhist chinese coptic dangi ethioaa ethiopic gregory hebrew indian islamic islamic-civil islamic-rgsa islamic-tbla islamic-umalqura islamicc iso8601 japanese persian roc ";

function countedAs(options, name, among: string = "2-digit numeric"): int {
  return COUNTED.indexOf($chosen(options, name, among, "", ""));
}

function styleOf(options, name): int {
  return STYLES.indexOf($chosen(options, name, "full long medium short", "", ""));
}

/** In minutes, if it is like `+05:30` */
function offsetIn(name: string): number {
  const digits = name.slice(1).replace(":", "");
  return "+-".includes(name[0]) && (digits.length === 2 || digits.length === 4) ? (name[0] === "-" ? -1 : 1) * ($toNumber(digits.slice(0, 2)) * 60 + $toNumber(digits.slice(2))) : NaN;
}

class Moment implements Value {
  readonly civil: Civil;
  readonly local: int;
  readonly since: number;

  constructor(
    readonly time: int,
    readonly offset: int,
  ) {
    this.local = time + offset;
    this.civil = new Civil(this.local);
    this.since = modulo(this.local, DAY);
    check(this.civil.year > 0);
  }

  /** Year, month, day, half of the day, hour, minute, second, or none */
  differsIn(other: Moment): int {
    if (this.civil.year !== other.civil.year) return 0;
    if (this.civil.month !== other.civil.month) return 1;
    if (this.civil.date !== other.civil.date) return 2;
    const at = [12 * HOUR, HOUR, MINUTE, SECOND].findIndex(unit => Math.trunc(this.since / unit) !== Math.trunc(other.since / unit));
    return at < 0 ? 7 : at + 3;
  }
}

/** Empty if it goes by its offset */
function nameOfZone(locale: string, zone: string, at: Moment, isLong: boolean): string {
  const end = zones.indexOf("\n"), from = (";" + zones.slice(0, end)).indexOf(";" + zone + " "), minutes = Math.abs(at.offset) / MINUTE;
  check(from >= 0 && at.civil.year > 1990 && at.civil.year < 2037);
  const spans = zones.slice(from, end).split(";", 1)[0].split(" ").slice(1), now = spans.findLast(it => parseInt(it, 36) * HOUR <= at.time)!;
  const found = now.split(",").find(it => it.startsWith((at.offset < 0 ? "-" : "+") + two(Math.trunc(minutes / 60)) + ":" + two(minutes % 60) + "="));
  check(found !== undefined);
  return $fieldsFor(zones, locale)[isLong ? 1 : 0].split(";")[parseInt(found!.slice(7), 36) as int];
}

function two(n: number): string {
  return n < 10 ? "0" + $str(n) : $str(n);
}

export class $$DateTimeFormat {
  private readonly locale: string;
  private readonly fields: string[];
  private pattern = "";
  private readonly cycle: string;
  private readonly fraction: int;
  private readonly zoneStyle: string;
  private zoneName = "";
  private zone: Zone | null = null;
  private offset: int = 0;
  private tables: string[];
  private readonly tag: string;
  private readonly digits: string;
  /** Where the patterns are */
  private date: int = 0;
  private time: int = 0;
  private styles: int = 0;
  private bound: ((when?: Date | number) => string) | null = null;

  /** `needs` has `d` if there has to be a date unless there is, and `t` for a time. `fills` says what is shown then. */
  constructor(locale?, options?, needs: string = "dt", fills: string = "d") {
    const asked = new $Asked(locale);
    this.locale = asked.base;
    this.fields = $fieldsFor(dates, this.locale);
    this.tables = this.fields[Field.Tables].split("~");
    $mustLackOption(options, "era");
    $mustLackOption(options, "dayPeriod");
    check(asked.value("ca", $wellFormed(options, "calendar", "calendar"), CALENDARS, "gregory") === "gregory");
    const twelve: boolean | null = $option(options, "hour12", null), cycles = this.fields[Field.Cycles];
    this.cycle = twelve === null ? asked.value("hc", $chosen(options, "hourCycle", "h11 h12 h23 h24", "", ""), " h11 h12 h23 h24 ", cycles.slice(0, 3)) : twelve ? cycles.slice(3, 6) : cycles.slice(6);
    this.digits = asked.digits(options);
    this.tag = asked.tag;
    const fraction: number | null = $option(options, "fractionalSecondDigits", null);
    this.fraction = Math.floor(fraction ?? 0);
    this.zoneStyle = $chosen(options, "timeZoneName", "short long shortOffset longOffset shortGeneric longGeneric", "", "");
    if (fraction !== null && !(fraction >= 1 && fraction <= 3)) throw new RangeError("fractionalSecondDigits is out of range");
    check(this.zoneStyle === "" || ZONES.includes(this.zoneStyle));
    const zone: string = $option(options, "timeZone", ""), minutes = zone === "" ? NaN : offsetIn(zone), found = zone === "" || minutes === minutes ? null : atlas().find(zone);
    if ((zone !== "" && minutes !== minutes && found === null) || Math.abs(minutes) >= 1440) throw new RangeError("invalid time zone: " + zone);
    if (minutes === minutes) this.offset = (minutes * MINUTE) as int;
    else this.zone = found === null ? zoneHere() : zoneCalled(found.split(" ")[1]);
    this.zoneName = found?.split(" ")[0] ?? (this.zone !== null ? this.zone.id : zone[0] + two(Math.trunc(Math.abs(minutes) / 60)) + ":" + two(Math.abs(minutes) % 60));
    const weekday = Math.max(countedAs(options, "weekday", "narrow short long") - 2, 0);
    let date = ((weekday * 3 + countedAs(options, "year")) * 6 + countedAs(options, "month", "2-digit numeric narrow short long")) * 3 + countedAs(options, "day");
    let hour = countedAs(options, "hour"), rest = countedAs(options, "minute") * 3 + countedAs(options, "second");
    const dateStyle = styleOf(options, "dateStyle"), timeStyle = styleOf(options, "timeStyle"), late = this.cycle.startsWith("h2") ? 1 : 0, hasTime = hour + rest + this.fraction > 0;
    if (dateStyle + timeStyle > 0) {
      if (date > 0 || hasTime || this.zoneStyle !== "") throw new TypeError("dateStyle and timeStyle may not be used with other DateTimeFormat options");
      if (timeStyle > 0 && needs === "d") throw new TypeError("timeStyle is specified while formatting date is requested");
      if (dateStyle > 0 && needs === "t") throw new TypeError("dateStyle is specified while formatting time is requested");
      this.pattern = this.both(Field.Styles, "s", dateStyle, late * 5 + timeStyle);
      this.styles = (dateStyle * 2 + late) * 5 + timeStyle;
      return;
    }
    if (!(needs.includes("d") && date > 0) && !(needs.includes("t") && hasTime)) {
      if (fills.includes("d")) date += 22;
      if (fills.includes("t")) (hour = 1), (rest = 4);
    }
    check(this.fraction === 0 || rest % 3 > 0);
    const time = (hour === 0 ? 0 : late * 2 + hour) * 9 + rest, extra = this.fraction > 0 && this.zoneStyle === "" ? 4 : ZONES.indexOf(this.zoneStyle);
    this.date = date;
    this.time = time;
    this.pattern = extra < 0 ? this.both(Field.Dates, "f", date, time) : this.withExtra(extra, date, time);
    if (this.fraction === 0 || extra === 4) return;
    const like = this.withExtra(4, date, time), after = this.pattern.indexOf("{s") + 3;
    check(like.includes("{f"));
    this.pattern = this.pattern.slice(0, after) + like[like.indexOf("{f") - 1] + "{f1" + this.pattern.slice(after);
  }

  get format(): (when?: Date | number) => string {
    return (this.bound ??= when => this.$text(when === undefined ? Date.now() : $numberOf(when)));
  }

  static $call(locale?, options?): $$DateTimeFormat {
    return new $$DateTimeFormat(locale, options);
  }

  private patternAt(field: int, at: int): string {
    return this.fields[Field.Patterns].split(";")[this.fields[field].charCodeAt(at) - 256];
  }

  private oddOne(tag: string, date: int, time: int): int {
    const at = this.fields[Field.Odd].indexOf(tag + $single(256 + date) + $single(256 + time));
    return at < 0 ? at : at + 3;
  }

  private both(first: int, tag: string, date: int, time: int, timePattern: string = this.patternAt(first + 1, time)): string {
    const odd = this.oddOne(tag, date, time), datePattern = this.patternAt(first, date);
    if (odd >= 0) return this.patternAt(Field.Odd, odd);
    return datePattern === "" || timePattern === "" ? datePattern + timePattern : this.patternAt(first + 2, date).replace("{D", datePattern).replace("{T", timePattern);
  }

  private withExtra(extra: int, date: int, time: int): string {
    const alone = this.patternAt(Field.Extras + extra, time), month = Math.trunc(date / 3) % 6;
    check(date === 0 || (date < 162 && date % 54 < 36 && month > 0 && month < 5 && date % 3 > 0 && (time === 0 || (time > 8 && time % 9 > 2))));
    if (time > 0 || this.oddOne($str(extra), date, time) >= 0) return this.both(Field.Dates, $str(extra), date, time, alone);
    return alone.replace("{D", this.patternAt(Field.Dates, date));
  }

  /** After the examples of `+5:30` and `-03:30` */
  private offsetText(offset: int, isLong: boolean): string {
    const names = this.fields[Field.Zones].split(";"), minutes = Math.abs(offset) / MINUTE, hours = Math.trunc(minutes / 60);
    check(minutes === Math.trunc(minutes));
    if (offset === 0) return names[isLong ? 2 : 1];
    const like = offset > 0 ? names[3].replace("5", "05") : names[4], at = like.indexOf("0");
    return $inDigits(like.slice(0, at) + (isLong ? two(hours) : $str(hours)) + (isLong || minutes % 60 !== 0 ? like[at + 2] + two(minutes % 60) : "") + like.slice(at + 5), this.digits);
  }

  private zoneText(at: Moment, isLong: boolean): string {
    const { offset } = at;
    if (this.zoneStyle.endsWith("Offset")) return this.offsetText(offset, this.zoneStyle === "longOffset");
    if (this.zone === null) return offset === 0 ? this.fields[Field.Zones].split(";")[isLong ? 6 : 5] : this.offsetText(offset, isLong);
    if (this.zone.id === "UTC" && !this.zoneName.endsWith("GMT")) return isLong ? this.fields[Field.Zones].split(";")[0] : "UTC";
    check($mentions("timeZoneName") || $mentions("timeStyle()"));
    return (($mentions("timeZoneName") || $mentions("timeStyle()")) && nameOfZone(this.locale, this.zoneName, at, isLong)) || this.offsetText(offset, isLong);
  }

  private hourOf(hour: number): number {
    return this.cycle === "h11" ? hour % 12 : this.cycle === "h12" ? hour % 12 || 12 : this.cycle === "h24" ? hour || 24 : hour;
  }

  private momentAt(given: number, otherwise: string): Moment {
    const time = timeClip(given);
    if (time !== time) throw new RangeError(otherwise);
    return new Moment(time as int, this.zone?.at(time as int).offset ?? this.offset);
  }

  private write(pattern: string, start: Moment, end: Moment, to: Put): void {
    const parts = pattern.split("{"), named = (how: string, i: number): string => this.tables[how.charCodeAt(0) - 97].split(";")[i as int];
    let source = "shared";
    if (parts[0] !== "") to("literal", parts[0], source);
    for (const part of parts.slice(1)) {
      const what = part[0], how = part[1], put = (type: string, value: string): void => to(type, value, source), counted = (type: string, n: number): void => put(type, $inDigits(how === "2" ? two(n) : $str(n), this.digits));
      const at = source === "endRange" ? end : start, { civil, local, since } = at, hour = Math.trunc(since / HOUR);
      if ("<=>".includes(what)) source = what === "<" ? "startRange" : what === ">" ? "endRange" : "shared";
      else if (what === "y") counted("year", how === "2" ? civil.year % 100 : civil.year);
      else if (what === "M") counted("month", civil.month + 1);
      else if (what === "d") counted("day", civil.date);
      else if (what === "h") counted("hour", this.hourOf(hour));
      else if (what === "m") counted("minute", Math.trunc(since / MINUTE) % 60);
      else if (what === "s") counted("second", Math.trunc(since / SECOND) % 60);
      else if (what === "N") put("month", named(how, civil.month));
      else if (what === "E") put("weekday", named(how, weekDay(Math.floor(local / DAY))));
      else if (what === "P") put("dayPeriod", named(how, hour));
      else if (what === "f") put("fractionalSecond", $inDigits($str(1000 + (since % SECOND)).slice(1, 1 + this.fraction), this.digits));
      else put("timeZoneName", this.zoneText(at, this.zoneStyle === "" ? how === "l" : this.zoneStyle === "long"));
      if (part.length > 2) put("literal", part.slice(2));
    }
  }

  private writeOne(time: number, put: Put, method: string = "format"): void {
    const at = this.momentAt(time, "date value is not finite in DateTimeFormat " + method + "()");
    this.write(this.pattern, at, at, put);
  }

  private patternOfRange(differs: int): string {
    const fields = $fieldsFor(ranges, this.locale), at = (field: int, i: int): string => fields[Range.Patterns].split(";")[fields[field].charCodeAt(i) - 256];
    check(this.zoneStyle === "" && this.fraction === 0 && (this.cycle === "h12" || this.cycle === "h23" || this.time + (this.styles % 5) === 0));
    this.tables = [...this.fields[Field.Tables].split("~"), ...fields[Range.Tables].split("~")];
    if (this.styles > 0) return at(Range.Styles, this.styles * 7 + differs);
    if (this.time === 0) return differs > 2 ? "=" : at(Range.Dates, this.date * 3 + differs);
    const time = at(Range.Times, this.time * 7 + differs);
    if (this.date === 0 || time === "=") return time;
    check(fields[Range.Fits][this.time] === "1");
    return at(Range.Glues, this.date * 8 + Math.min(differs, 3) * 2 + Math.min(this.time % 3, 1)).$$replaceAll("{T", differs < 3 ? at(Range.Inner, this.time) : time);
  }

  private writeRange(from, to, put: Put): void {
    if (from === undefined || to === undefined) throw new TypeError("startDate or endDate is undefined");
    const start = this.momentAt($numberOf(from), "Passed date is out of range"), end = this.momentAt($numberOf(to), "Passed date is out of range"), differs = start.differsIn(end);
    const pattern = differs === 7 ? "=" : this.patternOfRange(differs);
    check(pattern !== "" && (this.zoneName === "UTC" || !pattern.includes("{z")));
    this.write(pattern === "=" ? this.pattern : pattern, start, end, put);
  }

  formatRange(from?: Date | number, to?: Date | number): string {
    const out = new TextBuilder();
    this.writeRange(from, to, (type, value) => out.add(value));
    return $inTwoBytes($asKeyIs(out.finish().$$replaceAll("\u202f", " ").$$replaceAll("\u2009", " ")));
  }

  formatRangeToParts(from?: Date | number, to?: Date | number): $RangePart[] {
    const all: $RangePart[] = [];
    this.writeRange(from, to, (type, value, source) => void all.push({ type, value: $inTwoBytes(value), source }));
    return all;
  }

  $text(time: number): string {
    const out = new TextBuilder();
    this.writeOne(time, (type, value) => out.add(value));
    return $inTwoBytes($asKeyIs(out.finish().$$replaceAll(" ", " ")));
  }

  formatToParts(when?: Date | number): $FormatPart[] {
    const all: $FormatPart[] = [];
    this.writeOne(when === undefined ? Date.now() : $numberOf(when), (type, value) => void all.push({ type, value: $inTwoBytes(value) }), "formatToParts");
    return all;
  }

  private widthOf(letter: string): string | undefined {
    const at = this.pattern.indexOf("{" + letter);
    return at < 0 || this.styles > 0 ? undefined : COUNTED[this.pattern.charCodeAt(at + 2) - 48];
  }

  /** With types, only what does not depend on the pattern */
  resolvedOptions() {
    if (!$isUntyped()) return new Resolved(this.tag, this.digits.split(" ")[0], this.zoneName);
    const hasHours = this.pattern.includes("{h"), weekday = Math.trunc(this.date / 54), month = Math.trunc(this.date / 3) % 6, style = (n: int): string | undefined => STYLES[n] || undefined;
    const first: unknown[] = ["locale", this.tag, "calendar", "gregory", "numberingSystem", this.digits.split(" ")[0], "timeZone", this.zoneName, "hourCycle", hasHours ? this.cycle : undefined];
    check(month < 3 || this.locale.startsWith("en"));
    first.push("hour12", hasHours ? this.cycle.startsWith("h1") : undefined, "weekday", weekday > 0 ? COUNTED[weekday + 2] : undefined, "year", this.widthOf("y"), "month", month < 3 ? this.widthOf("M") : COUNTED[month]);
    first.push("day", this.widthOf("d"), "hour", this.widthOf("h"), "minute", this.widthOf("m"), "second", this.widthOf("s"), "fractionalSecondDigits", this.fraction || undefined);
    return $inOrder(...first, "timeZoneName", this.zoneStyle || undefined, "dateStyle", style(Math.trunc(this.styles / 10)), "timeStyle", style(this.styles % 5));
  }
}

class Resolved {
  readonly calendar = "gregory";

  constructor(
    readonly locale: string,
    readonly numberingSystem: string,
    readonly timeZone: string,
  ) {}

  private $hasMore(): void {}
}

function textOf(time: number, locale, options, needs: string, fills: string): string {
  return time !== time ? "Invalid Date" : new $$DateTimeFormat(locale, options, needs, fills).$text(time);
}

export abstract class Date$locale {
  toLocaleString(locale?, options?): string {
    return textOf(this.getTime(), locale, options, "dt", "dt");
  }

  toLocaleDateString(locale?, options?): string {
    return textOf(this.getTime(), locale, options, "d", "d");
  }

  toLocaleTimeString(locale?, options?): string {
    return textOf(this.getTime(), locale, options, "t", "t");
  }
}
