"use dough";
"use on demand";
// The names of time zones: ECMA-402, 6.5
import * as Icu from "../../bun/icu/all.ts";
import { atlas, Atlas, Zone } from "../builtins/date-zone.ts";
import * as E from "../index.ts";
import { failed } from "./service.ts";
import { namesIn, sorted } from "./tags.ts";

const NOT_OF_IANA = " ACT AET AGT ART AST BET BST CAT CNT CST CTT EAT ECT IET IST JST MIT NET NST PLT PNT PRT PST SST VST Factory ";
/** Older data have them as zones of their own. */
const LINKS =
  " CET Europe/Brussels MET Europe/Brussels EET Europe/Athens WET Europe/Lisbon" +
  " EST5EDT America/New_York CST6CDT America/Chicago MST7MDT America/Denver PST8PDT America/Los_Angeles ";
const SOLSTICES = [1182478260000, 1198332540000];
const isOffset = (zone: string): boolean => zone.startsWith("+") || zone.startsWith("-");
const isOfIana = (name: string): boolean => !NOT_OF_IANA.includes(" " + name + " ") && !name.startsWith("SystemV/");

function primaryOf(name: string): string | null {
  const primary = Icu.ianaZone(name), at = primary === null || primary.includes("/") ? -1 : LINKS.indexOf(" " + primary + " ");
  return at < 0 ? primary : LINKS.slice(at + 1).split(" ")[1];
}

class AtlasOfIcu extends Atlas {
  protected list(): void {
    for (const name of namesIn(Icu.allZones())) if (isOfIana(name)) this.add(name, primaryOf(name) ?? name);
  }

  find(name: string): string | null {
    const primary = name.includes("/") && !name.includes("\0") && isOfIana(name) ? primaryOf(name) : null;
    return primary === null || primary.startsWith("Etc/") ? super.find(name) : name + " " + primary;
  }

  canonical(name: string): string | null {
    return Icu.canonicalZone(name);
  }

  read(primary: string): Zone {
    const zone = new Zone();
    zone.id = primary;
    zone.readFacts((Icu.factsOfZone(primary) ?? failed("read a time zone")).all());
    return zone;
  }

  nameOf(zone: Zone, isSummer: boolean): string {
    try {
      return Icu.nameOfZone(zone.id, isSummer, "en_US");
    } catch {
      return "";
    }
  }

  calledLike(zone: Zone): string {
    const { offset, name } = zone.standard, summer = SOLSTICES.findLastIndex(time => zone.at(time).isSummer) + 1;
    return Icu.zoneByAbbreviations(Math.trunc(offset / -1000) | 0, summer, name, zone.summer?.period.name ?? name) ?? name;
  }
}

export function bestAtlas(): Atlas {
  try {
    return Icu.canonicalZone("Europe/Paris") === null ? new Atlas() : new AtlasOfIcu();
  } catch {
    return new Atlas();
  }
}

function offsetNamed(text: string): string | null {
  const digits = text.length === 6 && text.charAt(3) === ":" ? text.slice(1, 3) + text.slice(4) : text.slice(1);
  if (digits.length !== 2 && digits.length !== 4) return null;
  for (let i = 0; i < digits.length; i++) if ((digits.charCodeAt(i) - 48) >>> 0 > 9) return null;
  const [hours, minutes] = [digits.slice(0, 2), digits.slice(2) || "00"];
  return hours > "23" || minutes > "59" ? null : (hours + minutes === "0000" ? "+" : text.charAt(0)) + hours + ":" + minutes;
}

/** As it is written */
export function zoneNamed(text: string): string {
  if (text === "UTC") return text;
  const found = isOffset(text) ? offsetNamed(text) : atlas().find(text)?.split(" ")[0];
  return found ?? E.throwRange(E.concat("invalid time zone: ", text));
}

export function zoneForIcu(zone: string): string {
  return isOffset(zone) ? "GMT" + zone.slice(0, 3) + zone.slice(4) : zone === "UTC" ? zone : (primaryOf(zone) ?? zone);
}

export function primaryZones(): string[] {
  const all = new Set<string>();
  for (const name of namesIn(Icu.canonicalZones(null))) {
    const primary = atlas().find(name)?.split(" ")[1];
    if (primary !== undefined) all.add(primary);
  }
  return sorted([...all]);
}
