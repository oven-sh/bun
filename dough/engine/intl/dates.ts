"use dough";
"use on demand";
// Intl.DateTimeFormat
import { DateObject, now } from "../builtins/date.ts";
import { timeClip } from "../builtins/date-math.ts";
import { Duration, InCalendar, Instant, MonthDay, PlainDate, PlainDateTime, PlainTime } from "../builtins/temporal/objects.ts";
import { TemporalObject, YearMonth, Zoned } from "../builtins/temporal/objects.ts";
import { DAY, floor, Span } from "../builtins/temporal/span.ts";
import { localZone } from "../builtins/temporal/zone.ts";
import * as E from "../index.ts";
import { Args, JSObject, JSSymbol, Loose, Shape, throwRange, throwType } from "../index.ts";
import type { JS } from "../index.ts";
import type { DateLook } from "./date-look.ts";
import { DateSettings, Some } from "./date-settings.ts";
import { Among } from "./negotiation.ts";
import { joined } from "./numbers.ts";
import { arrayOfParts, bound, Called, Part, Service } from "./service.ts";
import { Last } from "./tags.ts";

const enum Kind {
  None,
  Date,
  YearMonth,
  MonthDay,
  Time,
  DateTime,
  Instant,
  Zoned,
}

const REQUIRED = [Some.Any, Some.Date, Some.YearMonth, Some.MonthDay, Some.Time, Some.Any];
const USUAL = [Some.Usual, Some.UsualDate, Some.YearMonth, Some.MonthDay, Some.UsualTime, Some.Usual];

function kindOf(v: JS): Kind {
  if (!(v instanceof TemporalObject) || v instanceof Duration) return Kind.None;
  if (v instanceof PlainDate) return Kind.Date;
  if (v instanceof YearMonth) return Kind.YearMonth;
  if (v instanceof MonthDay) return Kind.MonthDay;
  if (v instanceof PlainTime) return Kind.Time;
  return v instanceof PlainDateTime ? Kind.DateTime : v instanceof Instant ? Kind.Instant : Kind.Zoned;
}

function timeOf(v: JS): number {
  if (v instanceof Instant || v instanceof Zoned) return v.at.milliseconds;
  if (v instanceof PlainTime) return floor(v.ns / 1e6);
  if (v instanceof PlainDateTime) return v.clock.milliseconds;
  return new Span((v as InCalendar).isoDate().days, DAY / 2).milliseconds;
}

function expectCalendar(settings: DateSettings, v: JS, kind: Kind): void {
  if (kind === Kind.Zoned) {
    throwType("Temporal.ZonedDateTime is not supported in Intl.DateTimeFormat; use toLocaleString() or convert to PlainDateTime first");
  }
  if (!(v instanceof InCalendar) || v.calendar.id === settings.calendar) return;
  if (v.calendar.id !== "iso8601" || kind === Kind.YearMonth || kind === Kind.MonthDay) {
    throwRange("Temporal object's calendar does not match DateTimeFormat calendar");
  }
}

const lookFor = (settings: DateSettings, kind: Kind): DateLook =>
  kind === Kind.Instant ? settings.lookOfInstants : settings.lookWithin(REQUIRED[kind], USUAL[kind]);

function clipped(v: JS, method: string): int {
  const time = timeClip(v === undefined ? now() : E.toNumber(v));
  return time === time ? (time as int) : throwRange("date value is not finite in DateTimeFormat " + method + "()");
}

class DateTimeFormat extends Loose {
  bound: JSObject | null = null;
  private readonly looks: (DateLook | null)[] = [null, null, null, null, null, null, null];

  constructor(
    shape: Shape,
    readonly settings: DateSettings,
  ) {
    super(shape);
  }

  private lookAt(v: JS, kind: Kind): DateLook {
    expectCalendar(this.settings, v, kind);
    return (this.looks[kind] ??= lookFor(this.settings, kind));
  }

  text(v: JS): string {
    const kind = kindOf(v);
    return kind === Kind.None ? this.settings.look.text(clipped(v, "format")) : this.lookAt(v, kind).textOfAny(timeOf(v));
  }

  parts(v: JS): Part[] {
    const kind = kindOf(v);
    return kind === Kind.None ? this.settings.look.parts(clipped(v, "formatToParts")) : this.lookAt(v, kind).parts(timeOf(v));
  }

  partsOfRange(from: JS, to: JS, inDetail: boolean): Part[] {
    if (from === undefined || to === undefined) throwType("startDate or endDate is undefined");
    const kind = kindOf(from), other = kindOf(to);
    const start = kind === Kind.None ? timeClip(E.toNumber(from)) : 0, end = other === Kind.None ? timeClip(E.toNumber(to)) : 0;
    if (kind !== other) throwType("formatRange requires both arguments to be the same Temporal type");
    if (kind === Kind.None && isNaN(start + end)) throwRange("Passed date is out of range");
    if (kind === Kind.None) return this.settings.look.partsOfRange(start, end, inDetail);
    expectCalendar(this.settings, to, kind);
    return this.lookAt(from, kind).partsOfRange(timeOf(from), timeOf(to), inDetail);
  }
}

export function defineDateTimeFormat(on: JSObject, fallback: JSSymbol): void {
  const c = new Service<DateTimeFormat>("DateTimeFormat", v => (v instanceof DateTimeFormat ? v : null), fallback);
  c.getter("format", self => (self.bound ??= bound(1, (_, args) => self.text(args.at(0)))));
  c.method("formatRange", 2, (self, args) => joined(self.partsOfRange(args.at(0), args.at(1), false)));
  c.method("formatRangeToParts", 2, (self, args) => arrayOfParts(self.partsOfRange(args.at(0), args.at(1), true), "source"));
  c.method("formatToParts", 1, (self, args) => arrayOfParts(self.parts(args.at(0))));
  c.resolvedOptions((self, into) => self.settings.tell(into));
  c.finish(on, 0, Called.OnObject, Among.All, (shape, args) => {
    return new DateTimeFormat(shape, new DateSettings(args.at(0), args.at(1), Some.Any, Some.UsualDate));
  });
}

let last = [new Last<DateLook>(), new Last<DateLook>(), new Last<DateLook>()];
let lastZone = "";

/** `which`: both, the date, the time */
export function textOfDate(self: DateObject, which: int, args: Args): string {
  const required = which === 0 ? Some.Any : which === 1 ? Some.Date : Some.Time, time = self.time;
  const usual = which === 0 ? Some.Usual : which === 1 ? Some.UsualDate : Some.UsualTime;
  if (localZone().id !== lastZone) (lastZone = localZone().id), (last = last.map(() => new Last<DateLook>()));
  return last[which].for(args.at(0), args.at(1), () => new DateSettings(args.at(0), args.at(1), required, usual).look).text(time as int);
}

export function textOfTemporal(self: JSObject, args: Args): string {
  if (self instanceof Zoned) {
    const settings = new DateSettings(args.at(0), args.at(1), Some.Any, Some.Usual | Some.Zone, self.zone.id), calendar = self.calendar.id;
    if (calendar !== "iso8601" && calendar !== settings.calendar) throwRange("ZonedDateTime calendar does not match locale calendar");
    return settings.look.textOfAny(timeOf(self));
  }
  const kind = kindOf(self), as = kind <= Kind.MonthDay ? Kind.Date : kind === Kind.Time ? kind : Kind.None;
  const settings = new DateSettings(args.at(0), args.at(1), REQUIRED[as], USUAL[as]);
  expectCalendar(settings, self, kind);
  return lookFor(settings, kind).textOfAny(timeOf(self));
}
