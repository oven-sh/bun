"use dough";
"use on demand";
// What `bun test` does to the files that it loads
import { atom } from "dough";
import { builtin } from "../../engine/host/builtins.ts";
import { changed } from "../../engine/host/commonjs.ts";
import { hasExtensionOfCode, program, Rewriting, rewriting, Rewritten } from "../../engine/host/loader.ts";
import { readText } from "../../engine/host/resolve.ts";
import { GLOBALS, MOCKERS, seekGlobalsOfTests } from "../../engine/host/test-globals.ts";
import { loaderFor, printed, transpilerFor } from "../../engine/host/transpiling.ts";
import * as E from "../../engine/index.ts";
import { realm, Scope, Source } from "../../engine/index.ts";
import { Log } from "../js/base/log.ts";
import { utf8Of } from "../js/base/text.ts";
import { ForTests, sourceOf } from "../js/transpiler.ts";
import { isText } from "../rust/bytes.ts";
import { runner } from "./runner.ts";
import { cover, coverage, Transpiled } from "./transpiled.ts";

const OF_BUN_ONLY = ["jest", "xit", "xtest", "xdescribe"];
const OF_VITEST_ONLY = ["suite", "vitest", "onTestFailed", "assertType"];

export class Flavor {
  /** `--globals=vitest` */
  isVitest = false;
  /** The test file or preload that is being loaded */
  entry = "";
  entryImportsVitest = false;
  /** A bit for each of the globals that a script has put on `globalThis` itself */
  ownGlobals: u32 = 0;

  get hasGlobalsOfVitest(): boolean {
    return this.isVitest || this.entryImportsVitest;
  }

  willLoad(entry: string): void {
    this.entry = entry;
    this.entryImportsVitest = false;
  }

  didPreload(): void {
    this.ownGlobals = 0;
    for (const [i, name] of GLOBALS.entries()) if (realm.global.hasOwn(atom(name))) this.ownGlobals |= 1 << i;
  }
}
export const flavor = new Flavor();

/** Packages look for them there. */
export function defineGlobalsOfVitest(): void {
  const module = builtin("bun:test/vitest");
  for (const name of GLOBALS) {
    if (!OF_BUN_ONLY.includes(name) && !realm.global.hasOwn(atom(name))) realm.global.create(atom(name), E.getV(module, atom(name)));
  }
}

function isPartOfName(c: string | undefined): boolean {
  return c !== undefined && ((c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || (c >= "0" && c <= "9") || c === "_" || c === "$");
}

function mentions(text: string, word: string): boolean {
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) {
    if (!isPartOfName(text.at(at + word.length)) && (at === 0 || !isPartOfName(text[at - 1]))) return true;
  }
  return false;
}

/** From one global object or graph to the next */
const kept = new Map<string, Transpiled>();
export const keeping = { isOn: false };

function flavorOf(path: string): int {
  return (path === flavor.entry ? 1 : 0) + (flavor.hasGlobalsOfVitest ? 2 : 0);
}

function keptFor(path: string): Transpiled | null {
  const found = kept.get(path);
  return found !== undefined && found.flavor === flavorOf(path) ? found : null;
}

export function kindOfKept(path: string): string | null {
  const found = keptFor(path);
  return found === null ? null : found.isCommonJS ? "Program" : "BunTranspiledModule";
}

function transpiled(path: string, language: string, isReadAside: boolean = false): Transpiled {
  const mayKeep = keeping.isOn && language === "";
  const found = mayKeep && path !== program.path ? keptFor(path) : null;
  if (found !== null && !(found.isCommonJS && changed.wrapper !== null)) return found;
  const made = new Transpiled(path, language, !hasExtensionOfCode(path), isReadAside);
  if (path === flavor.entry) flavor.entryImportsVitest = runner.ask("hasGlobalsOfVitest") === true && !flavor.isVitest;
  made.flavor = flavorOf(path);
  if (mayKeep && !made.dependsOnMore && !(made.isCommonJS && changed.wrapper !== null)) kept.set(path, made);
  return made;
}

class InTests extends Rewriting {
  private readonly scopes = new Map<string, Scope>();

  fetch(path: string, language: string, isReadAside: boolean): Rewritten | null {
    return runner.transpiles && (keeping.isOn || !E.isInPackage(path)) ? transpiled(path, language, isReadAside).toLoad() : null;
  }

  forget(path: string): void {
    kept.delete(path);
  }

  goesByNames(file: string): boolean {
    return E.isInPackage(file) && !coverage.isOn && file !== flavor.entry;
  }

  /** What cannot be parsed is reported by who tries next. */
  rewrite(source: Source, syntax: u16, type: string): Rewritten | null {
    const made = this.changed(source, syntax, type);
    if ((made?.source ?? source).coverage === null) cover(made?.source ?? source, source.path, false);
    return made;
  }

  private changed(source: Source, syntax: u16, type: string): Rewritten | null {
    const text = source.text;
    if (text.startsWith("// @bun")) return new Rewritten(source, null);
    if (runner.transpiles && E.isInPackage(source.base) && readText(source.base) === text) {
      return GLOBALS.some(name => mentions(text, name)) ? transpiled(source.path, "").toLoad() : new Rewritten(source, null);
    }
    const mayRunImportsInTurn = flavor.isVitest && source.base === flavor.entry;
    if (flavor.ownGlobals === 0 && !mayRunImportsInTurn && !MOCKERS.some(word => mentions(text, word))) return null;
    const t = transpilerFor(source, syntax, type);
    t.forTests = new ForTests(source.base === flavor.entry, flavor.hasGlobalsOfVitest, flavor.ownGlobals);
    const input = sourceOf(utf8Of(source.base), utf8Of(text));
    return t.whileWorkingOn<Rewritten | null>(input, () => {
      const log = new Log();
      const ast = t.parseScript(input, loaderFor(syntax), log);
      if (ast === null || log.errors > 0) return null;
      if (source.base === flavor.entry) flavor.entryImportsVitest = ast.importRecords.some(record => isText(record.path.text, "vitest"));
      if (!ast.isChangedForTests && !text.includes("Actual") && !text.includes("importOriginal")) return new Rewritten(source, null);
      return printed(t, ast, input, source);
    });
  }

  around(source: Source, outer: Scope | null): Scope | null {
    const text = source.text;
    if (!GLOBALS.some(name => mentions(text, name))) return outer;
    const module = flavor.hasGlobalsOfVitest ? "bun:test/vitest" : "bun:test";
    const known = outer === null ? this.scopes.get(module) : undefined;
    if (known !== undefined) return known;
    const names = GLOBALS.filter(name => !(flavor.hasGlobalsOfVitest ? OF_BUN_ONLY : OF_VITEST_ONLY).includes(name));
    const info = new E.ScopeInfo(E.ScopeKind.Block);
    for (const name of names) info.names.push(atom(name)), info.kinds.push(E.BindingKind.Const);
    info.seal();
    const scope = new Scope(outer ?? realm.globalScope, info, names.length);
    for (const [i, name] of names.entries()) scope.vars[i] = E.getV(builtin(module), atom(name));
    if (outer === null) this.scopes.set(module, scope);
    return scope;
  }
}

export function rewriteFiles(): void {
  "use gate";
  rewriting.hooks = new InTests();
  seekGlobalsOfTests();
}

/** For the profiler that `node:inspector` has turned on */
class Covered extends Rewriting {
  fetch(path: string, language: string, isReadAside: boolean): Rewritten | null {
    return E.isInPackage(path) ? null : new Transpiled(path, language, !hasExtensionOfCode(path), isReadAside).toLoad();
  }

  forget(path: string): void {}

  goesByNames(file: string): boolean {
    return false;
  }

  rewrite(source: Source, syntax: u16, type: string): Rewritten | null {
    return null;
  }

  around(source: Source, outer: Scope | null): Scope | null {
    return outer;
  }
}

export function coverFiles(): void {
  coverage.isOn = true;
  rewriting.hooks ??= new Covered();
}
