"use dough";
// What a specifier stands for, for who loads modules
import { takeDoubts } from "../../bun/sys/doubts.ts";
import * as E from "../index.ts";
import { JSObject, JSPromise, Module } from "../index.ts";
import type { JS } from "../index.ts";
import { builtin } from "./builtins.ts";
import type { CommonModule } from "./commonjs.ts";
import { answerTo, compiled, isBeyondHooks, isHidden, isLeftOutside, isOutside, noteFound, unitAt } from "./compiled.ts";
import type { Space } from "./graphs.ts";
import { rootOfDough } from "./guest-places.ts";
import library from "./library/kit.txt" with { type: "text" };
import { eachGlobal, former } from "./renewal.ts";
import { embedded, hasPackages, isRelative, isURL, keyOfBuiltin, resolve, withoutPrefixOfBun } from "./resolve.ts";
import { dirname, join, pathOfURL } from "./system.ts";
import { askTranslated, translated } from "./translated.ts";

export const enum Asker {
  Statement,
  ImportCall,
  /** It does not load anything. */
  ImportResolve,
  Require,
  RequireResolve,
}

/** What js/plugins.js exports, once there is a plugin */
export const plugins = { hooks: null as JSObject | null };

export function askPlugins(name: Atom, ...values: JS[]): JS {
  const hooks = plugins.hooks;
  return hooks === null ? undefined : E.callWith(hooks.getProp(name), undefined, values);
}

/** Where mocks of modules have a say */
export abstract class Mocking {
  abstract virtualKey(name: string, from: string): string | null;
  /** For a name that starts with a null character */
  abstract keyIn(name: string, importer: string): string | null;
  abstract redirect(key: string, importer: string, isImport: boolean): string;
  abstract defer(key: string, from: E.Modules, todo: Own<() => void>): void;
  abstract isMocked(key: string): boolean;
  abstract makeAgain(m: Module, type: string): boolean;
  abstract load(key: string, type: string, space: Space, mayWait: boolean, wantsFile: boolean): Module | JSPromise | null;
  /** Null if it is not mocked, false if there is a module in the registry. */
  abstract fill(m: CommonModule, key: string): boolean | null;
  abstract requireBuiltin(key: string): JS | Empty;
  abstract loadAtOnce(key: string, space: Space, load: () => Module, evaluate: (m: Module) => JSObject): JSObject;
  /** There is a virtual module by that name now. */
  abstract giveWayTo(key: string): void;
  abstract clear(): void;
}
export const mocking = { hooks: null as Mocking | null };
eachGlobal<Mocking | null>(it => former(mocking.hooks, (mocking.hooks = it)), () => null);

/** Where the configuration and the plugins of the linter load less */
export abstract class Deferring {
  /** What stands for the module until more of it is wanted */
  abstract frontOf(path: string): string | null;
  abstract defersIn(path: string): boolean;
  abstract run(m: CommonModule, filename: string, run: () => void): void;
  abstract imports(from: E.Source): void;
  /** Empty if to read it would load a module */
  abstract unlessLazy(exports: JSObject, key: E.Key): JS | Empty;
}
export const deferring = { hooks: null as Deferring | null };

export function helper(name: Atom, ...values: JS[]): JS {
  return E.callWith(E.getV(builtin("internal/loading"), name), undefined, values);
}

/** It imports the program. */
export const MAIN = "bun:main";
/** Texts that are not in files, by their paths */
export const givenTexts = new Map<string, string>();
/** What has been added to `require.extensions` */
export let moreExtensions: Gc<Map<string, JS>> = new Map<string, JS>();
eachGlobal<JSObject | null>(it => former(plugins.hooks, (plugins.hooks = it)), () => null);
eachGlobal<Gc<Map<string, JS>>>(it => former(moreExtensions, (moreExtensions = it)), () => new Map<string, JS>());

const known = new Map<string, string>();
export const forgetResolutions = (): void => known.clear();

export function tellExtensions(): void {
  known.clear();
  if (translated.resolve !== null && !E.imaging.isOn) askTranslated("addExtensions", [...moreExtensions.keys()]);
}

/** What the build has neither found nor been told to leave out is not usually there. */
function takeForMissing(name: string, from: string, asker: Asker): null {
  if (asker < Asker.Require || unitAt(from) === null || isLeftOutside(name, from, true) || isRelative(name) || name.includes(":")) E.refuse("it looks for a module that the build has not named");
  const isMissing = (found: JS): boolean => found === null || (found instanceof E.JSObject && E.toStr(found.getProp("message")).startsWith("Cannot find module '" + name + "'"));
  E.countOn("the lack of " + name, () => E.imaging.isOn || isMissing(look(name, from, asker)));
  return null;
}

/** What is not a string says why there is none, if it is not null. An image has to know what has been looked at. */
function look(name: string, from: string, asker: Asker): JS {
  const told = answerTo(name, from, asker >= Asker.Require);
  if (told !== "") return told;
  if (E.imaging.isOn && compiled.main !== "") return takeForMissing(name, from, asker);
  const ask = translated.resolve;
  const isBroken = name.startsWith("data:") && !name.includes(",");
  if (isURL(name)) noteFound(name, from, asker >= Asker.Require, name);
  if (ask === null || embedded.length > 0 || (isURL(name) && !isBroken)) return resolve(name, from, asker >= Asker.Require);
  if (E.imaging.isOn) {
    const seen = resolve(name, from, asker >= Asker.Require);
    return seen ?? (isRelative(name) || hasPackages(dirname(from)) ? null : E.refuse("it may be installed"));
  }
  const key = (asker >= Asker.Require ? "r" : "i") + dirname(from) + "\0" + name;
  if (takeDoubts()) known.clear();
  const before = known.get(key);
  if (before !== undefined) return before;
  const found = ask(name, from, asker);
  if (typeof found !== "string") return found;
  known.set(key, found);
  noteFound(name, from, asker >= Asker.Require, found);
  if (E.isTiered) E.noteImport(from, found);
  return found;
}

function find(name: string, from: string, asker: Asker): JS {
  const found = look(name, from, asker);
  const isTold = translated.resolve !== null && embedded.length === 0 && !E.imaging.isOn && !isRelative(name) && !name.startsWith("/");
  if (typeof found === "string" || asker < Asker.Require || isTold) return found;
  for (const extension of moreExtensions.keys()) {
    for (const other of [name + extension, name + "/index" + extension]) {
      const it = look(other, from, asker);
      if (typeof it === "string") return it;
    }
  }
  return found;
}

function placeOf(from: string, isFile: boolean, name: string): string {
  return (from.startsWith("/") ? "" : name.startsWith("/") ? "/" : process.cwd() + "/") + (from || ".") + (isFile ? "" : "/.");
}

/** Where a compiled file was when the program was built */
function asAnswered(found: string, name: string, asker: Asker): string {
  const isAsked = asker === Asker.RequireResolve || (asker === Asker.ImportResolve && name.startsWith("/"));
  return isAsked && !name.startsWith("/$bunfs/") ? (unitAt(found)?.origin ?? found) : found;
}

const LIBRARY = "/$bunfs/dough/";

/** For the Dough modules of a compiled program, where they run as TypeScript */
function fileOfLibrary(name: string): string {
  const title = ("\n" + library).indexOf("\n" + name + "\n"), at = title + name.length + 1, from = library.indexOf("\n", at) + 1;
  if (title >= 0) givenTexts.set(LIBRARY + name, library.slice(from, from + (Number(library.slice(at, from - 1)) | 0)));
  return LIBRARY + name;
}

/** Without `onResolve`. What is not a string is to be thrown. */
export function resolvePlainly(name: string, from: string, isFile: boolean, asker: Asker, paths: string[] | null, shown: string = from): JS {
  const told = isFile && paths === null ? answerTo(name, from, asker >= Asker.Require) : "";
  if (told !== "") return asAnswered(told, name, asker);
  if (name === "dough" && unitAt(from) !== null) return fileOfLibrary("dough.ts");
  if (from.startsWith(LIBRARY) && name.startsWith("./")) return fileOfLibrary(name.slice(2));
  const key = keyOfBuiltin(name);
  if (key !== null) return asker === Asker.RequireResolve && key.startsWith("node:") ? name : key;
  if (name === MAIN || name.startsWith("http://") || name.startsWith("https://")) return name;
  if (givenTexts.has(name) || (name.indexOf(":") > 1 && askPlugins("hasOnLoad", name) === true)) return name;
  const here = from.startsWith("file://") ? from.slice(7) : from;
  const places = paths?.map(path => join(process.cwd(), path) + "/.") ?? [placeOf(here, isFile, name)];
  const isMissing = name.includes("\0") || (name.startsWith("blob:") && helper("hasBlob", name) !== true);
  let reason: JS = null;
  for (const place of places) {
    const found = isMissing ? null : find(name, place, asker);
    if (typeof found === "string" && found !== "dough") return asAnswered(found, name, asker);
    if (paths === null && here.startsWith("/") && found !== "dough") reason = found;
  }
  if (name === "dough" && rootOfDough() !== null) return rootOfDough()! + "/dough.ts";
  return reason ?? helper("notFound", name, shown, asker);
}

function withoutScheme(name: string): string {
  if (!name.startsWith("file://") || !name.includes("/", 7)) return name;
  return E.attempt<string>(
    () => pathOfURL(name),
    () => "",
  );
}

export function resolveFor(written: string, from: string, isFile: boolean, asker: Asker, paths: string[] | null = null, shown: string = from): string {
  const name = withoutScheme(written);
  const mayBeBound = (plugins.hooks !== null || moreExtensions.size > 0) && asker !== Asker.RequireResolve;
  const isUpToUs = (mayBeBound && isBeyondHooks(name, from, asker >= Asker.Require, asker === Asker.Statement)) || plugins.hooks === null;
  const answer = isUpToUs ? undefined : askPlugins("resolve", name, from, isFile, asker);
  const found = answer ?? resolvePlainly(name, from, isFile, asker, paths, shown);
  if (typeof found !== "string") throw found;
  return found;
}

/** Of a file that nothing imports */
export function resolveByPlugins(path: string): string {
  const answer = (plugins.hooks === null ? undefined : askPlugins("resolve", path, "", true, Asker.Statement)) ?? path;
  if (typeof answer !== "string") throw answer;
  return answer;
}

/** Of `build.module()` or `mock.module()` */
export function virtualKey(name: string, from: string): string | null {
  return plugins.hooks !== null && askPlugins("isVirtual", name) === true ? name : (mocking.hooks?.virtualKey(name, from) ?? null);
}

export function resolveImport(name: string, from: string, isCall: boolean = true, importer: string = from): string {
  const given = !isCall && name.startsWith("\0") ? (mocking.hooks?.keyIn(name, importer) ?? null) : null;
  if (given !== null) return given;
  const asker = isCall ? Asker.ImportCall : Asker.Statement;
  const shown = importer.startsWith(from + "?") ? importer : from;
  const key = virtualKey(withoutScheme(name), importer) ?? resolveFor(isCall ? name : withoutPrefixOfBun(name), from, true, asker, null, shown);
  if (compiled.hasLoadedOtherCode && isHidden(key) && isOutside(importer) && !importer.endsWith("/.")) throw helper("keptInside", key, false, compiled.loadsOtherCode);
  return mocking.hooks?.redirect(key, importer, true) ?? key;
}

/** Null if there is no such module. What plugins throw is thrown. */
export function resolveIfThere(name: string, from: string): string | null {
  const answer = plugins.hooks === null ? undefined : askPlugins("resolve", name, from, true, Asker.ImportCall);
  const found = answer ?? resolvePlainly(name, from, true, Asker.ImportCall, null);
  return typeof found === "string" ? found : null;
}
