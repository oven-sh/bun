"use dough";
// `Intl`, and the methods of others that go by a locale. Nothing is made before it is used.
import { atom } from "dough";
import * as Icu from "../../bun/icu/all.ts";
import { Atlas, atlases } from "../builtins/date-zone.ts";
import { DateObject } from "../builtins/date.ts";
import { collation, Collation } from "../builtins/string-case.ts";
import { namedTextOf } from "../builtins/string.ts";
import { locales } from "../builtins/temporal/members.ts";
import { Duration } from "../builtins/temporal/objects.ts";
import * as E from "../index.ts";
import { Args, JSObject, JSSymbol, realm } from "../index.ts";
import type { JS } from "../index.ts";
import { amountOf } from "./amounts.ts";
import { defineCollator, orderFor } from "./collator.ts";
import { defineDateTimeFormat, textOfDate, textOfTemporal } from "./dates.ts";
import { defineDurationFormat, textOfDuration } from "./durations.ts";
import { defineListFormat } from "./lists.ts";
import { defineLocale } from "./locale.ts";
import { defineDisplayNames } from "./names.ts";
import { defineNumberFormat, lookOfNumbers } from "./numbers.ts";
import type { Look } from "./numbers.ts";
import { Heeds, Order } from "./order.ts";
import { definePluralRules } from "./plurals.ts";
import { defineRelativeTimeFormat } from "./relative.ts";
import { defineSegmenter } from "./segments.ts";
import { arrayOfTexts, inRealm } from "./service.ts";
import { canonicalLocales, isEnglish } from "./tags.ts";
import { supportedValuesOf } from "./values.ts";
import { bestAtlas } from "./zones.ts";

function make(): JSObject {
  const all = new E.Loose(realm.objectShape), fallback = new JSSymbol("IntlLegacyConstructedSymbol");
  realm.intrinsics.set("Intl", all);
  E.method(all, "getCanonicalLocales", 1, (self, args) => arrayOfTexts(canonicalLocales(args.at(0))));
  E.method(all, "supportedValuesOf", 1, (self, args) => arrayOfTexts(supportedValuesOf(E.toStr(args.at(0)))));
  defineCollator(all);
  defineDateTimeFormat(all, fallback);
  defineDisplayNames(all);
  defineDurationFormat(all);
  defineListFormat(all);
  defineLocale(all);
  defineNumberFormat(all, fallback);
  definePluralRules(all);
  defineRelativeTimeFormat(all);
  defineSegmenter(all);
  E.tag(all, "Intl");
  if (E.imaging.isOn) E.permitAllIn(all, 1, []);
  return all;
}

export function intlIn(r: E.Realm): JSObject {
  "use gate";
  const known = r.intrinsics.get("Intl");
  if (known !== undefined) return known;
  const before = realm;
  E.setRealm(r);
  const made = make();
  E.setRealm(before);
  return made;
}

function protoFor(r: E.Realm, key: string): JSObject {
  intlIn(r);
  return r.intrinsic(key);
}

function ofDate(self: JS, which: int, args: Args): string {
  "use gate";
  return textOfDate(self as DateObject, which, args);
}

function ofNumber(value: JS, args: Args): string {
  "use gate";
  return lookOfNumbers(args.at(0), args.at(1)).text(amountOf(value));
}

function lookOfEnglish(): Look {
  "use gate";
  return lookOfNumbers("en-US", undefined);
}

function ofTemporal(self: JSObject, args: Args): string {
  "use gate";
  return self instanceof Duration ? textOfDuration(self, args.at(0), args.at(1)) : textOfTemporal(self, args);
}

function orderIn(given: JS, options: JS): Order {
  "use gate";
  return orderFor(given, options);
}

function usualOrder(): Order {
  "use gate";
  return new Order("en-US", Heeds.Variant, false, 2, null);
}

function openAtlas(): Atlas {
  "use gate";
  return bestAtlas();
}

function mapped(text: string, given: JS, isUpper: boolean): string {
  "use gate";
  const first = canonicalLocales(given).at(0) ?? "", language = first.slice(0, 2);
  const isSpecial = (first.length === 2 || first.charAt(2) === "-") && ["az", "el", "lt", "tr"].includes(language);
  return isSpecial ? Icu.caseMapped(text, language, isUpper) : isUpper ? E.toUpperCase(text) : E.toLowerCase(text);
}

const isUsual = (args: Args): boolean => args.at(1) === undefined && (args.at(0) === undefined || isEnglish(args.at(0)));

/** The method that is there knows what is usual in English. */
function localize(proto: JSObject, name: Atom, otherwise: Own<(self: JS, args: Args) => JS>): void {
  const plain = proto.getProp(name) as E.NativeFunction;
  proto.setProp(name, E.newNative(name, 0, (self, args) => (isUsual(args) ? plain.call(self, args) : otherwise(self, args))));
}

let usual: Order | null = null;

class CollationOfIcu extends Collation {
  /** Compiled code counts on it that this does not throw. */
  usual(a: string, b: string): int {
    try {
      return (usual ??= usualOrder()).of(a, b);
    } catch {
      return super.usual(a, b);
    }
  }

  in(locales: JS, options: JS, a: string, b: string): int {
    return orderIn(locales, options).of(a, b);
  }
}

let english: Look | null = null;
let numbersShown = 0;

/** What takes longer to begin with is quicker in the long run. */
function quickenNumbers(): void {
  const before = realm.numberProto.getProp("toLocaleString") as E.NativeFunction;
  const isRoutine = (self: JS, args: Args): boolean => args.length === 0 && typeof self === "number" && isFinite(self) && ++numbersShown > 8;
  const quick = E.newNative("toLocaleString", 0, (self, args) =>
    isRoutine(self, args) ? (english ??= lookOfEnglish()).write(self as number) : before.call(self, args),
  );
  realm.numberProto.setProp("toLocaleString", quick);
}

export function localizeMethods(): void {
  const dates = realm.intrinsic("Date.prototype");
  ["toLocaleString", "toLocaleDateString", "toLocaleTimeString"].forEach((name, which) => {
    const plain = dates.getProp(atom(name));
    const isValid = (self: JS): boolean => self instanceof DateObject && !isNaN(self.time);
    localize(dates, atom(name), (self, args) => (isValid(self) ? ofDate(self, which, args) : E.call0(plain, self)));
  });
  for (const proto of [realm.numberProto, realm.bigintProto]) {
    const valueOf = proto.getProp("valueOf");
    localize(proto, "toLocaleString", (self, args) => ofNumber(E.call0(valueOf, self), args));
  }
  quickenNumbers();
  for (const name of ["toLocaleLowerCase", "toLocaleUpperCase"]) {
    localize(realm.stringProto, atom(name), (self, args) => mapped(namedTextOf(self, name), args.at(0), name === "toLocaleUpperCase"));
    if (E.imaging.isOn) E.permitAllIn(realm.stringProto.getProp(atom(name)), 0, []);
  }
  inRealm.protoFor = protoFor;
  locales.textOf = ofTemporal;
  atlases.best = openAtlas;
  collation.best = new CollationOfIcu();
}
