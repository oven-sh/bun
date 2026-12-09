"use dough";
import { excused, int, nanoseconds, u64, whenResumed, wrapU64 } from "dough";
import * as E from "../index.ts";
import { JSObject } from "../index.ts";
import type { JS } from "../index.ts";
import { Shortcuts } from "./shortcuts.ts";
import { expose } from "./system.ts";
import { withGlobal } from "./renewal.ts";

export const origin = { at: excused(nanoseconds), asDate: 0 as number };
whenResumed(() => void ((origin.at = nanoseconds()), (origin.asDate = 0)));
/** What tests have set them to */
const fake = { performance: NaN, hrtime: NaN };
withGlobal(() => void (fake.performance = fake.hrtime = NaN));
const shortcuts = new Shortcuts();

export function elapsed(): u64 {
  const time = wrapU64(nanoseconds() - origin.at) & 0x1fffffffffffffn, told = E.timeToTell(int(time) * 1e-6);
  return E.areReadingsRepeated() ? u64(Math.trunc(Math.min(Math.max(told * 1e6, 0), 2 ** 52))) : time;
}

function now(): number {
  return int(elapsed()) * 1e-6;
}

function unlessFaked(time: number): number {
  return time === time ? time : now();
}

function partOf(time: JS, i: 0 | 1): JS | Empty {
  return time === undefined ? 0 : time instanceof E.JSArray && time.elems.length === 2 && time.shownLength === 2 ? time.elems[i] : undefined;
}

export function exposeClocks(binding: JSObject): void {
  expose(binding, "now", 0, () => now());
  expose(binding, "timeOrigin", 0, () => (origin.asDate ||= Date.now() - now()));
  expose(binding, "fakeClocks", 2, (self, args) => {
    fake.performance = E.toNumber(args.at(0));
    return void (fake.hrtime = E.toNumber(args.at(1)));
  });
  binding.append(
    "performanceNow",
    E.newNative("now", 0, () => unlessFaked(fake.performance)),
    E.P.All,
  );
  expose(binding, "nanoseconds", 0, () => int(elapsed()));
  expose(binding, "bigint", 0, () =>
    isNaN(fake.hrtime) ? E.bigFromU64(elapsed()) : E.bigFromNumber(Math.round(fake.hrtime * 1e6)),
  );
  expose(binding, "hastenClocks", 1, (self, args) => {
    shortcuts.add(E.toObject(args.at(0)), "hrtime", (self, args) => {
      const since = args.at(0), before = partOf(since, 0), part = partOf(since, 1);
      if (typeof before !== "number" || typeof part !== "number" || !isNaN(fake.hrtime)) return shortcuts.slowly("hrtime", self, args);
      const time = int(elapsed()), seconds = 0 + Math.trunc(time / 1000000000) - before, nanos = 0 + (time % 1000000000) - part;
      return E.newArray(nanos < 0 ? [seconds - 1, nanos + 1e9] : [seconds, nanos]);
    });
    return undefined;
  });
}
