"use dough";
"use on demand";
// Intl.Locale
import { asciiLower, asciiUpper, atom, EMPTY } from "dough";
import * as Icu from "../../bun/icu/all.ts";
import * as E from "../index.ts";
import { Args, JSObject, Shape, throwRange, throwType } from "../index.ts";
import type { JS } from "../index.ts";
import { calendarsOf, collationsOf } from "./negotiation.ts";
import { Options } from "./options.ts";
import { CYCLES, cycleIn, patternsOf } from "./patterns.ts";
import { arrayOfTexts, Called, failed, Record, Service, shapeOf } from "./service.ts";
import { areVariants, Facts, isLanguage, isRegion, isScript, isType, isValidTag, Locale, namesIn, Recent, sorted } from "./tags.ts";

const enum Part {
  Language,
  Script,
  Region,
  Base,
}

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const partOf = (id: string, part: Part): string => Icu.partOfLocale(id, part) ?? "";

function variantsOf(id: string): string {
  const parts = partOf(id, Part.Base).split("_").slice(partOf(id, Part.Script) === "" ? 2 : 3);
  return parts.join("_");
}

function formed(options: Options, name: Atom, is: (text: string) => boolean): string | null {
  const text = options.text(name);
  return text === null || is(text) ? text : throwRange(name + " is not a well-formed " + name + " value");
}

function withParts(id: string, options: Options): string {
  const language = formed(options, "language", isLanguage), script = formed(options, "script", isScript);
  const region = formed(options, "region", isRegion), variants = formed(options, "variants", text => areVariants(text.split("-")));
  if ((language ?? script ?? region ?? variants) === null) return id;
  const [written, where] = [script ?? partOf(id, Part.Script), region ?? partOf(id, Part.Region)];
  const more = variants === null ? variantsOf(id) : asciiUpper(variants)!.replaceAll("-", "_");
  let base = (language ?? partOf(id, Part.Language)) + (written === "" ? "" : "_" + written);
  if (where !== "" || more !== "") base += "_" + where + (more === "" ? "" : "_" + more);
  return Icu.canonicalLocale(base + (id.includes("@") ? id.slice(id.indexOf("@")) : "")) ?? failed("initialize Locale");
}

function firstDayIn(options: Options): string | null {
  const text = options.text("firstDayOfWeek");
  if (text === null) return null;
  const name = text.length === 1 && "01234567".includes(text) ? DAYS[text.charCodeAt(0) - 48] : text;
  return isType(name) ? name : throwRange("firstDayOfWeek is not a well-formed firstDayOfWeek value");
}

const byId = new Recent<Facts>(256);
const byTag = new Recent<Facts>(256);
const factsOf = (id: string): Facts => byId.get(id) ?? byId.keep(id, new Facts(id));

function factsOfTag(tag: string): Facts {
  return byTag.get(tag) ?? byTag.keep(tag, factsOf((isValidTag(tag) ? Icu.localeForTag(tag) : null) ?? throwRange("invalid language tag")));
}

function factsFrom(args: Args): Facts {
  const given = args.at(0);
  if (typeof given !== "string" && !(given instanceof JSObject)) throwType("First argument to Intl.Locale must be a string or an object");
  const tag = given instanceof Locale ? given.tag : E.toStr(given);
  if (args.at(1) === undefined) return factsOfTag(tag);
  const options = Options.coerced(args.at(1));
  let id = withParts(factsOfTag(tag).id, options);
  const set = (keyword: string, value: string | null | undefined): void => {
    if (value != null) id = Icu.withKeyword(id, keyword, asciiLower(value)!) ?? failed("initialize Locale");
  };
  set("calendar", options.type("calendar"));
  set("collation", options.type("collation"));
  set("fw", firstDayIn(options));
  set("hours", options.oneOf("hourCycle", CYCLES));
  set("colcasefirst", options.oneOf("caseFirst", ["upper", "lower", "false"]));
  const isNumeric = options.flag("numeric");
  set("colnumeric", isNumeric === null ? null : isNumeric ? "true" : "false");
  set("numbers", options.numberingSystem());
  return factsOf(id);
}

function keywordOf(self: Locale, keyword: string): string | undefined {
  const value = Icu.valueOfKeyword(self.id, keyword);
  if (value === null || value === "") return undefined;
  const type = Icu.typeInTags(keyword, value) ?? value;
  return type === "true" ? "" : type;
}

/** The first day, and those of the weekend */
function daysOf(id: string): string {
  const week = (Icu.weekOf(id) ?? failed("get week info")).all();
  return [((week[0] + 5) % 7) + 1, ...[1, 2, 3, 4, 5, 6, 7].filter(day => week[(day % 7) + 1] !== 0)].join("");
}

function weekOf(self: Locale): JS {
  const days = [...(self.facts.week ??= daysOf(self.id))].map<JS>(day => day.charCodeAt(0) - 48), all = new Record();
  all.set("firstDay", days[0]);
  all.set("weekend", E.arrayOf(days.slice(1)));
  return all.made;
}

const zones = new Recent<Gc<string[]>>(16);

function zonesOf(self: Locale): JS {
  const region = partOf(self.id, Part.Region);
  return region === "" ? undefined : arrayOfTexts(zones.get(region) ?? zones.keep(region, sorted(namesIn(Icu.canonicalZones(region)))));
}

export function defineLocale(on: JSObject): void {
  const c = new Service<Locale>("Locale", v => (v instanceof Locale ? v : null));
  let lists = 0, answers = 0;
  const list = (name: Atom, keyword: string, otherwise: Own<(id: string) => string[]>): void => {
    const at = lists++;
    c.method(name, 0, self => {
      const all = self.facts.lists;
      while (all.length <= at) all.push(null);
      const known = all[at];
      if (known !== null) return arrayOfTexts(known);
      const value = keywordOf(self, keyword), found: Gc<string[]> = value === undefined ? otherwise(self.id) : [value];
      all[at] = found;
      return arrayOfTexts(found);
    });
  };
  const getter = (name: Atom, find: Own<(self: Locale) => JS>): void => {
    const at = answers++;
    c.getter(name, self => {
      const all = self.facts.answers;
      while (all.length <= at) all.push(EMPTY);
      const known = all[at];
      return known !== EMPTY ? known : (all[at] = find(self));
    });
  };
  const made = (facts: Facts): Locale => new Locale(shapeOf("Locale"), facts);
  c.method("maximize", 0, self => made((self.facts.most ??= factsOf(Icu.withLikelySubtags(self.id) ?? self.id))));
  c.method("minimize", 0, self => made((self.facts.least ??= factsOf(Icu.withoutLikelySubtags(self.id) ?? self.id))));
  c.method("toString", 0, self => self.tag);
  list("getCalendars", "calendar", id => calendarsOf(id, true));
  list("getCollations", "collation", collationsOf);
  list("getHourCycles", "hours", id => [CYCLES[cycleIn(Icu.bestPattern(patternsOf(id), "j", 0) ?? "H")]]);
  list("getNumberingSystems", "numbers", id => [Icu.numberingSystemOf(id) ?? "latn"]);
  c.method("getTimeZones", 0, zonesOf);
  c.method("getTextInfo", 0, self => {
    const all = new Record();
    self.facts.direction ??= ["ltr", "rtl", "ttb", "btt"].at(Icu.orientationOf(self.id) ?? throwType("invalid locale")) ?? "ltr";
    all.set("direction", self.facts.direction);
    return all.made;
  });
  c.method("getWeekInfo", 0, weekOf);
  getter("baseName", self => Icu.tagForLocale(partOf(self.id, Part.Base)) ?? "");
  for (const both of "calendar=calendar caseFirst=colcasefirst collation=collation firstDayOfWeek=fw hourCycle=hours".split(" ")) {
    const keyword = both.slice(both.indexOf("=") + 1);
    getter(atom(both.slice(0, both.indexOf("="))), self => keywordOf(self, keyword));
  }
  getter("numeric", self => keywordOf(self, "colnumeric") === "");
  getter("numberingSystem", self => keywordOf(self, "numbers"));
  getter("language", self => partOf(self.id, Part.Language) || "und");
  getter("script", self => partOf(self.id, Part.Script) || undefined);
  getter("region", self => partOf(self.id, Part.Region) || undefined);
  getter("variants", self => asciiLower(variantsOf(self.id))!.replaceAll("_", "-") || undefined);
  c.finish(on, 1, Called.WithNew, null, (shape: Shape, args: Args) => new Locale(shape, factsFrom(args)));
}
