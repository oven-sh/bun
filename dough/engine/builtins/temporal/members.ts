"use dough";
// What the classes have in common
import { atom } from "dough";
import * as E from "../../index.ts";
import { Args, JSObject, P, realm, Shape, throwRange, throwType } from "../../index.ts";
import type { JS } from "../../index.ts";
import type { Calendar } from "./calendar.ts";
import { toDuration } from "./convert.ts";
import { daysTo, partOfTime } from "./iso.ts";
import { Duration, durationOf, InCalendar, TemporalObject } from "./objects.ts";
import { Show, UNITS } from "./options.ts";
import { floor, Length, Unit } from "./span.ts";

/** The host knows about languages. */
export const locales = { textOf: (v: JSObject, args: Args): JS => E.invoke0(v, "toString") };

export class Members<T extends TemporalObject> {
  readonly proto: JSObject = E.newProto(realm.objectProto);

  constructor(
    readonly name: string,
    private readonly brand: (v: JS) => T | null,
  ) {}

  private expect(self: JS, member: string): T {
    return this.brand(self) ?? throwType("Temporal." + this.name + ".prototype." + member + " called on value that's not a " + this.name);
  }

  method(name: Atom, arity: u8, body: Own<(self: T, args: Args) => JS>): void {
    E.method(this.proto, name, arity, (self, args) => body(this.expect(self, name), args));
  }

  getter(name: Atom, get: Own<(self: T) => JS>): void {
    E.accessor(this.proto, name, self => get(this.expect(self, name)), null);
  }

  /** Two methods, of which the second does the opposite */
  pair(name: Atom, opposite: Atom, body: Own<(self: T, args: Args, isOpposite: boolean) => JS>): void {
    this.method(name, 1, (self, args) => body(self, args, false));
    this.method(opposite, 1, (self, args) => body(self, args, true));
  }

  texts(text: Own<(self: T, options: JS) => string>): void {
    this.method("toString", 0, (self, args) => text(self, args.at(0)));
    this.method("toJSON", 0, self => text(self, undefined));
    this.method("toLocaleString", 0, (self, args) => locales.textOf(self, args));
  }

  refuseValueOf(): void {
    const name = "Temporal." + this.name;
    E.method(this.proto, "valueOf", 0, () =>
      throwType(name + ".prototype.valueOf must not be called. To compare " + this.name + " values, use " + name + ".compare"),
    );
  }

  partsOfTime(time: Own<(self: T) => number>): void {
    for (const unit of [Unit.Hour, Unit.Minute, Unit.Second, Unit.Millisecond, Unit.Microsecond, Unit.Nanosecond]) {
      this.getter(atom(UNITS[unit]), self => partOfTime(time(self), unit));
    }
  }

  /** `make` calls `shape` once it is done with the arguments. */
  finish(on: JSObject, arity: u8, make: Own<(args: Args, shape: () => Shape) => JSObject>): JSObject {
    const name = this.name;
    const key = "Temporal." + name + ".prototype";
    const c = E.constructor(name, arity, this.proto, (self, args, newTarget) =>
      newTarget === undefined ? E.needsNew(name) : make(args, () => E.shapeFor(newTarget, r => E.rootShape(inRealm.protoFor(r, key)))),
    );
    realm.intrinsics.set(key, this.proto);
    E.tag(this.proto, "Temporal." + name);
    on.append(atom(name), c, P.Hidden);
    return c;
  }
}

export const inRealm = { protoFor: (r: E.Realm, key: string): JSObject => r.intrinsic(key) };

function calendarField(self: InCalendar, name: string): JS {
  const calendar = self.calendar;
  if (name === "calendarId") return calendar.id;
  const date = self.isoDate();
  if (name === "dayOfWeek") return date.dayOfWeek;
  if (name === "daysInWeek") return 7;
  if (name === "yearOfWeek") return calendar.isIso ? date.thursday.year : undefined;
  if (name === "weekOfYear") return calendar.isIso ? floor((date.thursday.days - daysTo(date.thursday.year, 1, 1)) / 7) + 1 : undefined;
  const { year, month, day } = calendar.dayOf(date);
  if (name === "year" || name === "month" || name === "day") return name === "year" ? year : name === "month" ? month : day;
  if (name === "monthCode") return calendar.codeOf(year, month);
  if (name === "dayOfYear") return date.days - calendar.startOf(year, 1) + 1;
  if (name === "daysInMonth") return calendar.daysIn(year, month);
  if (name === "daysInYear") return calendar.daysInYear(year);
  if (name === "monthsInYear") return calendar.monthsIn(year);
  if (name === "inLeapYear") return calendar.isLeapYear(year);
  const era = calendar.eraOf(date, year);
  return era === null ? undefined : name === "era" ? era.name : era.goesBack ? era.first + 1 - year : year - era.first + 1;
}

export function calendarGetters<T extends InCalendar>(c: Members<T>, names: string): void {
  for (const name of names.split(" ")) c.getter(atom(name), self => calendarField(self, name));
}

export function calendarText(calendar: Calendar, show: Show): string {
  if (show === Show.Never || (show === Show.Auto && calendar.isIso)) return "";
  return (show === Show.Critical ? "[!u-ca=" : "[u-ca=") + calendar.id + "]";
}

export function expectSameCalendar(a: InCalendar, b: InCalendar): void {
  if (a.calendar !== b.calendar) throwRange("calendars must match");
}

export function durationArgument(v: JS, isNegated: boolean): Duration {
  return isNegated ? toDuration(v).negated() : toDuration(v);
}

export function difference(length: Length, largest: Unit, isSince: boolean): Duration {
  return isSince ? durationOf(length, largest).negated() : durationOf(length, largest);
}
