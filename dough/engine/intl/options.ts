"use dough";
"use on demand";
// Options: ECMA-402, 9.2.10 to 9.2.15
import * as E from "../index.ts";
import { JSObject, throwRange, throwType } from "../index.ts";
import type { JS } from "../index.ts";
import { isType } from "./tags.ts";

export class Options {
  private constructor(private readonly given: JSObject | null) {}

  /** `CoerceOptionsToObject` */
  static coerced(v: JS): Options {
    return new Options(v === undefined ? null : E.toObject(v));
  }

  /** `GetOptionsObject` */
  static strict(v: JS): Options {
    if (v !== undefined && !(v instanceof JSObject)) throwType("options argument is not an object or undefined");
    return new Options(v ?? null);
  }

  value(name: Atom): JS {
    return this.given?.getProp(name);
  }

  text(name: Atom): string | null {
    const v = this.value(name);
    return v === undefined ? null : E.toStr(v);
  }

  flag(name: Atom): boolean | null {
    const v = this.value(name);
    return v === undefined ? null : E.toBoolean(v);
  }

  /** The place among these. `called`: in the complaint, up to the list. */
  choice(name: Atom, among: string[], otherwise: int, called: string = name + " must be either "): int {
    const text = this.text(name);
    if (text === null) return otherwise;
    const found = among.indexOf(text);
    return found >= 0 ? found : throwRange(called + listOf(among));
  }

  oneOf(name: Atom, among: string[]): string | null {
    const found = this.choice(name, among, -1);
    return found < 0 ? null : among[found];
  }

  plainChoice(name: Atom, among: string[], otherwise: int): int {
    return this.given === null ? otherwise : this.choice(name, among, otherwise, name + " must be ");
  }

  count(name: Atom, least: int, most: int, otherwise: int): int {
    return within(this.value(name), name, least, most, otherwise);
  }

  matcher(): void {
    if (this.given !== null) this.choice("localeMatcher", ["lookup", "best fit"], 0);
  }

  /** What could be the value of a keyword */
  type(name: Atom, called: string = name): string | null {
    const text = this.text(name);
    return text === null || isType(text) ? text : throwRange(name + " is not a well-formed " + called + " value");
  }

  numberingSystem(): string | null {
    return this.type("numberingSystem", "numbering system");
  }
}

export function listOf(names: string[]): string {
  const quoted = names.filter(name => name !== "narrowSymbol").map(name => '"' + name + '"');
  return quoted.length === 2 ? quoted.join(" or ") : quoted.slice(0, -1).join(", ") + ", or " + quoted[quoted.length - 1];
}

/** `DefaultNumberOption` */
export function within(v: JS, name: string, least: int, most: int, otherwise: int): int {
  if (v === undefined) return otherwise;
  const n = E.toNumber(v);
  return n >= least && n <= most ? Math.floor(n) | 0 : throwRange(name + " is out of range");
}

export const WIDTHS = ["long", "short", "narrow"];
