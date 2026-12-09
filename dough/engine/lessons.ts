"use dough";
import { textPlus } from "dough";
import { Deferred, JSObject, JSSymbol, O, realm, shielding, shieldOf, Source, throwType } from "./index.ts";
import type { Key } from "./index.ts";

// What native code cannot go along with, though JavaScript could. See host/guests.ts.

export const lessons = {
  hasRun: false,
  take: (about: string, message: string): void => {},
  /** What nobody has caught is about to be shown, with a trace that native code is not in */
  fail: (text: string): void => {},
  /** The paths of what runs as TypeScript, and tells where it finds nothing */
  surveyed: new Set<string>(),
  miss: (source: Source, position: int): void => {},
  /** By guest: what messages quote. See `Guest.say`. */
  quotes: new Map<int, string>(),
  /** The names of what is built in and native code does by itself */
  done: new Set<Key>(),
};

const AS_IN_JAVASCRIPT = ["Cannot call a class constructor", "This array cannot be changed", "This is the method of another"];

/** Without what the compiler has put in. See compiler/lessons.ts. */
export function learnt(message: string): string {
  const parts = message.split("\x01"), said = parts.filter((_, i) => i !== 1).join("");
  if (!AS_IN_JAVASCRIPT.some(each => said.startsWith(each))) lessons.take(parts.at(1) ?? (said.endsWith("cannot extend it") ? said.split(" ")[0] : ""), said);
  return said;
}

const UNWRITTEN = "constructor join next resolve set add then toString valueOf values".split(" ");

function aboutReplaced(key: Key): string | null {
  return key instanceof JSSymbol || UNWRITTEN.includes(key as string) ? "?" : lessons.done.has(key) ? textPlus("It has been replaced: ", key as string) : null;
}

export function learnOfReplacing(o: JSObject, key: Key): void {
  const shield = lessons.done.size === 0 ? undefined : shieldOf(o), about = shield?.era !== realm.era || shield.original(key) instanceof Deferred ? null : aboutReplaced(key);
  if (about !== null) lessons.take(about, "A Dough module counts on what is being replaced");
}

/** The lesson, if that has happened already */
export function replacedAmong(names: Key[]): string | null {
  for (const name of names) lessons.done.add(name);
  if (names.some(name => realm.intrinsics.has(name as Atom) && realm.global.getOwn(name).value !== realm.intrinsics.get(name as Atom))) return "?";
  for (const shield of shielding.isNeeded ? shielding.all.filter(it => it.era === realm.era) : []) {
    for (const key of shield.replaced()) {
      const slot = shield.of.shape.find(key), about = shield.original(key) instanceof Deferred ? null : aboutReplaced(key);
      if (about !== null && (slot < 0 || shield.of.slot(slot) !== shield.original(key))) return about;
      if (about !== null) shield.of.watch(slot);
    }
  }
  return null;
}

function nameOfDeclared(o: JSObject | null): string {
  for (let at = o; at !== null; at = at.shape.proto) {
    const c = (at.flags & O.Constructor) !== 0 ? at : at.shape.find("constructor") < 0 ? undefined : at.slot(at.shape.find("constructor"));
    const name = c instanceof JSObject && (c.flags & O.Declared) !== 0 && c.shape.find("name") >= 0 ? c.slot(c.shape.find("name")) : undefined;
    if (typeof name === "string") return name;
  }
  return "";
}

export function decline(message: string, o: JSObject | null = null, name: string = nameOfDeclared(o)): never {
  "use cold";
  lessons.take(name, message);
  throwType(message);
}
