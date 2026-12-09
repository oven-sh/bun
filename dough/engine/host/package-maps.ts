"use dough";
// What `exports` and `imports` of a package.json map a name to. No file is looked at.
import { asciiLower, EMPTY, stackGuard } from "dough";
import { decode } from "../builtins/uri.ts";
import * as E from "../index.ts";
import { JSArray, JSObject } from "../index.ts";
import type { JS } from "../index.ts";
import { join } from "./system.ts";

export const enum Leads {
  Nowhere,
  ToFile,
  /** The extension may be missing. */
  ByPattern,
  ToFileOrDirectory,
  ToPackage,
}

export class Target {
  constructor(
    readonly leads: Leads,
    /** From the `/` that is the directory of the package */
    readonly path: string,
  ) {}
}

const REFUSED = new Target(Leads.Nowhere, "");

export const conditions: string[] = ["default", "bun", "node"];

export function field(o: JS, name: string): JS {
  const found = o instanceof JSObject ? o.getOwn(E.keyOfString(name)).value : EMPTY;
  return found === EMPTY ? undefined : found;
}

export function keysOf(o: JSObject): string[] {
  return o.ownKeys().map(E.keyText);
}

export const withSlashes = (text: string): string => text.split("\\").join("/");

/** The `/` at the end stays. */
export function joinAsWritten(directory: string, relative: string): string {
  const path = join(directory, relative);
  return (relative || directory).endsWith("/") && path !== "/" ? path + "/" : path;
}

/** `a` of `a/b`, `@a/b` of `@a/b/c`, and "" of `@a` */
export function packageName(name: string): string {
  const first = name.indexOf("/");
  if (!name.startsWith("@")) return first < 0 ? name : name.slice(0, first);
  const second = name.indexOf("/", first + 1);
  return first < 0 ? "" : second < 0 ? name : name.slice(0, second);
}

function decoded(text: string): string | null {
  if (!text.includes("%")) return text;
  return E.attempt<string | null>(() => decode(text, 0), () => null);
}

function leavesPackage(path: string): boolean {
  return withSlashes(path).split("/").some(part => [".", "..", "node_modules"].includes(asciiLower(decoded(part) ?? part) ?? ""));
}

/** Null if it is no object, or if only some of them start with a dot */
function keysOfMap(map: JS): string[] | null {
  const keys = map instanceof JSObject && !(map instanceof JSArray) ? keysOf(map) : null;
  return keys === null || keys.some(key => key.startsWith(".") !== keys[0].startsWith(".")) ? null : keys;
}

class Question {
  constructor(
    readonly isRequire: boolean,
    readonly mayNamePackage: boolean,
  ) {}

  private holds(condition: string): boolean {
    return conditions.includes(condition) || condition === (this.isRequire ? "require" : "import");
  }

  private ofText(text: string, rest: string, leads: Leads): Target {
    const isPattern = leads === Leads.ByPattern;
    if ((!isPattern && rest !== "" && !text.endsWith("/")) || leavesPackage(rest)) return REFUSED;
    if (!text.startsWith("./")) {
      if (!this.mayNamePackage || text.startsWith("../") || text.startsWith("/")) return REFUSED;
      return new Target(Leads.ToPackage, isPattern ? text.split("*").join(rest) : joinAsWritten("/", text + rest).slice(1) || ".");
    }
    if (leavesPackage(text.slice(2))) return REFUSED;
    const start = joinAsWritten("/", withSlashes(text));
    const path = isPattern ? start.split("*").join(withSlashes(rest)) : joinAsWritten(start, rest === "" ? "" : "./" + withSlashes(rest));
    const plain = leavesPackage(path) || ["%2f", "%2F", "%5c", "%5C"].some(it => path.includes(it)) ? null : decoded(path);
    return plain === null || plain.endsWith("/") || plain.endsWith("\\") ? REFUSED : new Target(leads, plain);
  }

  /** Null if no condition holds */
  targetOf(target: JS, rest: string, leads: Leads): Target | null {
    stackGuard();
    if (typeof target === "string") return this.ofText(target, rest, leads);
    const keys = keysOfMap(target);
    const choices = target instanceof JSArray ? E.listOf(target) : keys?.filter(key => this.holds(key)).map(key => field(target, key));
    if (choices === undefined || (keys === null && choices.length === 0)) return REFUSED;
    for (const choice of choices) {
      const found = this.targetOf(choice, rest, leads);
      if (found !== null) return found;
    }
    return null;
  }

  mapped(map: JS, keys: string[], name: string): Target | null {
    if (!name.endsWith("/") && !name.includes("*") && keys.includes(name)) return this.targetOf(field(map, name), "", Leads.ToFile);
    let best = "";
    for (const key of keys) if (fits(key, name) && (best === "" || comesBefore(key, best))) best = key;
    const star = best.indexOf("*");
    if (best === "") return null;
    if (star < 0) return this.targetOf(field(map, best), name.slice(best.length), Leads.ToFileOrDirectory);
    return this.targetOf(field(map, best), name.slice(star, name.length - (best.length - star - 1)), Leads.ByPattern);
  }
}

function fits(key: string, name: string): boolean {
  const star = key.indexOf("*");
  if (star < 0) return key.endsWith("/") && name.startsWith(key);
  const end = key.slice(star + 1);
  return name.startsWith(key.slice(0, star)) && (end === "" || (name.endsWith(end) && name.length >= key.length));
}

function comesBefore(key: string, other: string): boolean {
  const star = key.indexOf("*"), otherStar = other.indexOf("*");
  const start = star < 0 ? key.length : star, otherStart = otherStar < 0 ? other.length : otherStar;
  return start !== otherStart ? start > otherStart : star >= 0 && (otherStar < 0 || key.length > other.length);
}

export function exported(exports: JS, subpath: string, isRequire: boolean): Target {
  const question = new Question(isRequire, false), keys = keysOfMap(exports);
  const hasPaths = keys !== null && keys.length > 0 && keys[0].startsWith(".");
  if (subpath === ".") return question.targetOf(hasPaths ? field(exports, ".") : exports, "", Leads.ToFile) ?? REFUSED;
  return (hasPaths ? question.mapped(exports, keys!, subpath) : null) ?? REFUSED;
}

export function imported(imports: JS, name: string, isRequire: boolean): Target {
  const keys = name === "#" || name.startsWith("#/") ? null : keysOfMap(imports);
  return (keys === null ? null : new Question(isRequire, true).mapped(imports, keys, name)) ?? REFUSED;
}
