"use dough";
"use on demand";
// Intl.supportedValuesOf
import * as Icu from "../../bun/icu/all.ts";
import { throwRange } from "../index.ts";
import { calendarsOf, collationsOf, numberingSystems } from "./negotiation.ts";
import { UNITS } from "./numbers.ts";
import { namesIn, Recent, sorted } from "./tags.ts";
import { primaryZones } from "./zones.ts";

function find(key: string): string[] {
  if (key === "calendar") return sorted(calendarsOf("en", false).filter(name => name !== "islamic" && name !== "islamic-rgsa"));
  if (key === "collation") return collationsOf(null);
  if (key === "currency") return sorted(namesIn(Icu.allCurrencies()).filter(code => Icu.nameOfCurrency(code, "en", 1) !== null));
  if (key === "numberingSystem") return numberingSystems().slice();
  if (key === "timeZone") return primaryZones();
  return key === "unit" ? UNITS.slice() : throwRange("Unknown key for Intl.supportedValuesOf");
}

const found = new Recent<Gc<string[]>>(8);

export function supportedValuesOf(key: string): Gc<string[]> {
  return found.get(key) ?? found.keep(key, find(key));
}
