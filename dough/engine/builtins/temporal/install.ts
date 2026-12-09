"use dough";
import * as E from "../../index.ts";
import { Args, JSObject, P, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { DateObject, now } from "../date.ts";
import { ISO } from "./calendars.ts";
import { toZone } from "./convert.ts";
import { defineMonthDay, definePlainDate, defineYearMonth } from "./dates.ts";
import { defineDuration } from "./duration.ts";
import { IsoDate } from "./iso.ts";
import { inRealm } from "./members.ts";
import { newDate, newDateTime, newInstant, newTime, newZoned } from "./objects.ts";
import { Span } from "./span.ts";
import { defineInstant, definePlainDateTime, definePlainTime, instantAt, instantOfMilliseconds } from "./times.ts";
import { localZone, TimeZone } from "./zone.ts";
import { defineZoned } from "./zoned.ts";

function present(): Span {
  const time = now();
  if (Math.abs(time) <= 8.64e15) return instantAt((0 + Math.floor(time)) as int);
  E.throwRange("Overridden current time " + E.toStr(time) + " ms is outside of supported range for Temporal.Now");
}

function newNow(): JSObject {
  const o = new E.Loose(realm.objectShape);
  const zone = (args: Args): TimeZone => (args.at(0) === undefined ? localZone() : toZone(args.at(0)));
  const clock = (args: Args): Span => zone(args).clockAt(present());
  E.method(o, "instant", 0, () => newInstant(present()));
  E.method(o, "timeZoneId", 0, () => localZone().id);
  E.method(o, "plainDateISO", 0, (self, args) => newDate(IsoDate.ofDays(clock(args).days), ISO));
  E.method(o, "plainDateTimeISO", 0, (self, args) => newDateTime(clock(args), ISO));
  E.method(o, "plainTimeISO", 0, (self, args) => newTime(clock(args).ns));
  E.method(o, "zonedDateTimeISO", 0, (self, args) => newZoned(present(), zone(args), ISO));
  E.tag(o, "Temporal.Now");
  return o;
}

function make(): JSObject {
  const t = new E.Loose(realm.objectShape);
  realm.intrinsics.set("Temporal", t);
  defineDuration(t);
  defineInstant(t);
  t.append("Now", newNow(), P.Hidden);
  definePlainDate(t);
  definePlainDateTime(t);
  definePlainTime(t);
  defineMonthDay(t);
  defineYearMonth(t);
  defineZoned(t);
  E.tag(t, "Temporal");
  return t;
}

export function temporalIn(r: E.Realm): JSObject {
  "use gate";
  const known = r.intrinsics.get("Temporal");
  if (known !== undefined) return known;
  const before = realm;
  E.setRealm(r);
  const made = make();
  E.setRealm(before);
  return made;
}

inRealm.protoFor = (r, key) => (temporalIn(r), r.intrinsic(key));

/** It is made when it is first used. */
export function installTemporal(): void {
  const home = realm;
  const global = home.global as E.GlobalObject;
  const settle = (value: JS): JS => (global.settle("Temporal", E.dataDesc(value, P.Hidden)), value);
  const getter = E.newNative("Temporal", 0, () => settle(temporalIn(home)));
  const setter = E.newNative("Temporal", 1, (self, args) => void settle(args.at(0)));
  global.append("Temporal", new E.Deferred(getter, setter), P.Accessor | P.Configurable);
  E.method(home.intrinsic("Date.prototype"), "toTemporalInstant", 0, self => {
    const at = instantOfMilliseconds(self instanceof DateObject ? self.time : E.throwType("Type error"));
    temporalIn(home);
    return newInstant(at);
  });
}
