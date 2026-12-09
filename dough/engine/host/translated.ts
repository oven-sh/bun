"use dough";
// What engine/complete.ts adds: the parts of Bun that tools/from-rust/bun.sh translates
import type { Common } from "../../bun/cc/own/common.ts";
import { deeply } from "../../bun/sys/depth.ts";
import { contact } from "dough";
import * as E from "../index.ts";
import type { JS, JSObject } from "../index.ts";
import { exposeCarried } from "./carried.ts";
import { Thrown } from "./printable.ts";
import { eachGlobal, former } from "./renewal.ts";
import { expose } from "./system.ts";

/** What the command line and bunfig.toml say about servers and requests */
export const usual = { port: 3000 as u16, origin: "", isVerbose: false };

/** What the command line has come to, if that is to run a script. It is thrown. */
export class Program {
  constructor(
    readonly path: string,
    readonly code: string | null,
    readonly prints: boolean,
    readonly skipsEnvFiles: boolean,
    readonly flags: string[],
    readonly words: string[],
    readonly preloads: string[],
    readonly conditions: string[],
    readonly envFiles: string[],
    /** With those of the files, as `name=value` in bytes */
    readonly variables: string[],
  ) {}

  /** But for the code and the words */
  spelled(): string {
    const lines = (list: string[]): string => list.map(each => each + "\n").join("");
    return [
      lines([this.path, String(this.skipsEnvFiles)]),
      lines(this.flags),
      lines(this.preloads),
      lines(this.conditions),
      lines(this.envFiles),
    ].join("\r");
  }

  static from(spelled: string, words: string[]): Program {
    const [own, flags, preloads, conditions, envFiles] = spelled.split("\r").map(list => list.split("\n").slice(0, -1));
    return new Program(
      own[0],
      null,
      false,
      own[1] === "true",
      flags.slice(),
      words.slice(),
      preloads.slice(),
      conditions.slice(),
      envFiles.slice(),
      [],
    );
  }
}

/** It is thrown for a command that the host has itself. */
export class Untranslated {}

export const translated = {
  exports: null as (() => JS) | null,
  command: null as (() => Program | null) | null,
  /** The path, or what is to be thrown */
  resolve: null as ((name: string, from: string, asker: u8) => JS) | null,
  /** For a program without a path. It ends the process. */
  runTests: null as (() => void) | null,
  /** `bun repl`, which does so too */
  runRepl: null as (() => void) | null,
  isPrompting: false,
  /** Of the linter or the formatter */
  readsConfiguration: false,
  /** Under `--watch` and `--hot`. It does not return. */
  runWatched: null as (() => void) | null,
  isWatching: false,
  /** How often `--hot` has run the program again. -1 without it. */
  hotRun: -1 as int,
  /** A built-in module whose export is the program, or "" */
  entry: "",
  /** The command line or bunfig.toml has a say in what the transpiler makes. */
  mustTranspile: false,
  watch: (path: string): void => {},
  beforeExit: (): void => {},
  flush: (): void => {},
  /** It fills `carried`. */
  carry: (): void => {},
  /** What comes to the same in every process */
  prepare: (): void => {},
  forTests: null as (() => JS) | null,
  /** Built-in modules that no script makes */
  modules: new Map<string, () => JS>(),
  /** To be called before this thread runs any of it */
  owed: undefined as JS,
};

export const hasTranslatedTests = (): boolean => translated.forTests !== null;

/** By the name of the command. They return the exit code. */
export const compilers = new Map<string, (args: string[]) => int>();

export type MadeOfC = { readonly file: Lasting<Uint8Array> | null; readonly about: string };
/** See bun/cc/own/module.ts. Workers start a process for it. */
export const compilerOfC = {
  run: null as ((path: string, contents: Lasting<Uint8Array> | null, key: string, level: string, how: string, request: string) => MadeOfC) | null,
  /** See live.ts there. */
  live: null as {
    readonly launcher: () => string;
    readonly serve: (path: string, request: string, isImported: boolean, common: Common, compileAhead: () => void) => void;
    readonly toImport: (path: string, request: string, key: string, common: Common, words: string[], variables: string[]) => MadeOfC | null;
  } | null,
};

let latest: JS = undefined;
eachGlobal<JS>(it => former(latest, (latest = it)), () => undefined);

export const exportsOfTranslated = (): JS => (latest ??= translated.exports?.());

export function askTranslated(name: Atom, values: JS[]): JS {
  contact();
  const call = (): JS => E.callWith(E.getV(exportsOfTranslated(), name), undefined, values);
  return name === "transpile" ? deeply<JS>(call) : call();
}

/** What stands for nothing at all in a script */
export const none = new E.PlainObject(E.rootShape(null), 1);

export function exposeTranslated(binding: JSObject): void {
  let made: JS = undefined;
  exposeCarried(binding);
  binding.append("none", none, E.P.All);
  binding.append("hasTranslated", translated.exports !== null, E.P.All);
  binding.append("hasTranslatedTests", hasTranslatedTests(), E.P.All);
  expose(binding, "isWatching", 0, () => translated.isWatching);
  expose(binding, "countOfHotRuns", 0, () => Math.max(translated.hotRun, 0));
  expose(binding, "translatedForTests", 0, () => translated.forTests?.());
  expose(binding, "runningPath", 0, () => E.runningSource()?.path);
  expose(binding, "newThrown", 1, (self, args) => new Thrown(args.at(0)));
  expose(binding, "beforeTranslated", 2, (self, args) => void ((translated.owed = args.at(0)), (translated.mustTranspile = args.at(1) === true)));
  expose(binding, "mustTranspile", 0, () => translated.mustTranspile);
  expose(binding, "translated", 0, () => (made ??= exportsOfTranslated()));
}
