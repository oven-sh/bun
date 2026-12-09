"use dough";
// The files of a program, where they are more than names that are bound once and for all
import { getenv } from "dough";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { F, K, Node, SURELY, SyntaxErr, T } from "./ast.ts";
import { How, Part, Parts, hasFree, wayTo } from "./handed-over.ts";
import { declaredNames } from "./names.ts";
import { OldClasses } from "./old-classes.ts";
import { isTypeOnly, parse, parseModule, parseWrapped } from "./parser.ts";
import { each, usesThis } from "./plainer.ts";
import { Printed, REQUIRE, isStrict } from "./printed.ts";
import { canBeAsked, declarationsOf, withoutMadeRequire, writesTo } from "./probes.ts";
import { dirname, joinPath } from "./program.ts";
import { bare, canBeImported, hides, isKeyOf, rootIn, strictIn, uses, withObjectForThis } from "./reified.ts";
import { Resolver, namesIn } from "./resolve.ts";
import { AROUND, allDeclared, copyOf, countOf, named, partsOf, pathOf, statement, takeOver } from "./sugar.ts";
import { Syntax, Text } from "./text.ts";

export const LOAD = "%load", SPACE = "%space", LINK = "%link", ALL = "%all", EXPORTED = "%exported";
const MADE_CALMLY = ["Map", "Set", "WeakMap", "WeakSet"];

const ASK = "%ask", FETCH = "%fetch", HELP = "%loader ", UNDER = "%with", GIVEN = "%arguments";
const LOADED = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".json", ".txt", ".toml", ".yaml", ".yml", ".jsonc", ".json5"];
const READ_BY = new Map<string, string>([["toml", "TOML"], ["yaml", "YAML"], ["yml", "YAML"], ["jsonc", "JSONC"], ["json5", "JSON5"]]);
const OF_BUN =
  " _http_agent _http_client _http_common _http_incoming _http_outgoing _http_server _stream_duplex _stream_passthrough _stream_readable _stream_transform _stream_wrap _stream_writable _tls_common _tls_wrap" +
  " assert assert/strict async_hooks buffer bun child_process cluster console constants crypto dgram diagnostics_channel dns dns/promises domain dough events fs fs/promises http http2 https inspector" +
  " inspector/promises module net os path path/posix path/win32 perf_hooks process punycode querystring readline readline/promises repl stream stream/consumers stream/promises stream/web string_decoder sys" +
  " timers timers/promises tls trace_events tty url util util/types v8 vm wasi worker_threads zlib undici node-fetch isomorphic-fetch @vercel/fetch utf-8-validate abort-controller abort-controller/polyfill ";
export const AS_TEXT = 'const text: string = ""; export { text as default };';

function isOfBun(spec: string): boolean {
  return OF_BUN.includes(" " + spec.replace("node:", "") + " ") || spec.startsWith("bun:") || spec.startsWith("dough/") || ["node:test", "node:sqlite"].includes(spec);
}

export function isScript(path: string): boolean {
  return [".js", ".jsx", ".mjs", ".cjs"].some(end => path.endsWith(end));
}

/** The way from the directory of the main file, or nothing if this is it */
export function placeFrom(main: string, path: string): string {
  const from = main.split("/"), to = path.split("/");
  let same = 0;
  while (same < from.length - 1 && from[same] === to[same]) same++;
  return path === main ? "" : "../".repeat(from.length - 1 - same) + to.slice(same).join("/");
}

export function isOwnFile(spec: string): boolean {
  return spec.startsWith(".") || spec.startsWith("/");
}

/** The text that says which file `import()` or `require()` asks for */
export function fileAskedBy(n: Node): Node | null {
  const what = n.kind === K.ImportCall ? n.a : n.kind === K.Call && n.list.length === 1 && [REQUIRE, LINK].includes(pathOf(n.a)) ? n.list[0] : null;
  return what?.kind === K.Str && isOwnFile(what!.str) ? what : null;
}

export function callsForFiles(program: Node): Node[] {
  const all: Node[] = [];
  const look = (n: Node): void => {
    if (fileAskedBy(n) !== null) all.push(n);
    if (n.kind < K.TypeAlias || n.kind === K.Namespace) partsOf(n).forEach(look);
  };
  look(program);
  return all;
}

export function hasOldDecorators(resolver: Resolver, main: string): boolean {
  return ["experimentalDecorators", "emitDecoratorMetadata"].some(name => resolver.setting(main, name) === "true");
}

/** Whether the main file may not be all there is */
export function asksForFiles(program: Node, src: string, path: string, library: string): boolean {
  const resolver = new Resolver();
  if (!path.endsWith(".ts") || resolver.typeAround(path) !== "" || ["experimentalDecorators", "emitDecoratorMetadata", "useDefineForClassFields"].some(name => resolver.setting(path, name) !== "")) return true;
  const isFrom = (s: Node): boolean => s.kind === K.Import || s.kind === K.ExportAll || (s.kind === K.ExportNamed && s.has(F.From));
  return program.list.some(s => isFrom(s) && !isOfBun(s.str) && !s.str.includes(library.slice(1))) || ["require", "import(", "import.meta.resolve", "Function", "eval", 'vm"', "vm'"].some(it => src.includes(it));
}

function asksForVm(n: Node): boolean {
  const from = n.kind === K.Import ? n.str : n.kind === K.Call || n.kind === K.ImportCall ? ((n.list.at(0) ?? n.a)?.str ?? "") : "";
  return from === "vm" || from === "node:vm" || partsOf(n).some(asksForVm);
}

function inner(s: Node): Node {
  return s.kind === K.ExportDecl ? s.a! : s;
}

function isValue(s: Node): boolean {
  return !s.has(F.Declare) && (s.kind === K.Var || s.kind === K.Enum || s.kind === K.Namespace || (s.kind === K.FuncDecl && s.a!.a !== null) || (s.kind === K.ClassDecl && !s.a!.has(F.Declare)));
}

function valuesOf(s: Node): string[] {
  const names = new Set<string>();
  if (isValue(s)) s.kind === K.Enum || s.kind === K.Namespace ? names.add(s.str) : declaredNames(s, names);
  return [...names];
}

function isPassedOn(program: Node, name: string): boolean {
  return program.list.some(s => s.kind === K.ExportNamed && !s.has(F.From | F.TypeOnly) && s.list.some(spec => spec.str === name && !spec.has(F.TypeOnly)));
}

/** It has the file evaluated. */
function isHeeded(program: Node, s: Node): boolean {
  if (s.has(F.TypeOnly) || (s.kind !== K.Import && s.kind !== K.ExportAll && !(s.kind === K.ExportNamed && s.has(F.From)))) return false;
  return s.kind !== K.Import || s.list.length === 0 || s.list.some(spec => !spec.has(F.TypeOnly) && (countOf(spec.raw, program) > 0 || isPassedOn(program, spec.raw)));
}

export function isRaw(s: Node): boolean {
  return s.kind !== K.Str && s.a?.list.some(p => p.b!.str === "text" || p.b!.str === "file") === true;
}

function membersIn(n: Node, into: string[]): void {
  if (n.kind === K.Dot && n.a!.kind === K.Ident) into.push(n.str);
  if (n.kind < K.TypeAlias || n.kind === K.Namespace) for (const part of partsOf(n)) membersIn(part, into);
}

function isLooker(f: Node): boolean {
  return f.kind === K.Func && !f.has(F.Arrow) && [f.a, ...f.list.map(p => p.b)].some(part => part !== null && usesThis(part));
}

function hasLooker(n: Node): boolean {
  return partsOf(n).some(part => (n.kind !== K.Member && isLooker(part)) || hasLooker(part));
}

function waitsIn(n: Node): boolean {
  return n.kind === K.Await || ((n.kind === K.ForOf || n.kind === K.Var) && n.has(F.Async)) || (n.kind !== K.Func && n.kind < K.TypeAlias && partsOf(n).some(waitsIn));
}

/** What can be told of a file without binding it */
export class About {
  /** The name outside, the name inside, and the file that has it if that is another */
  readonly exports: Gc<string[]>[] = [];
  readonly stars: string[] = [];
  readonly needs: string[] = [];
  /** The names that it takes from other files */
  readonly takes: string[] = [];
  /** By `import()`, and by `require()` */
  readonly awaits: string[] = [];
  readonly requires: string[] = [];
  /** Names inside that do not keep their first value */
  readonly changing = new Set<string>();
  /** Names inside, and whether what they stand for looks at `this`, if that shows */
  readonly looks = new Map<string, boolean>();
  /** Some function does that is not a member of a class. */
  readonly hasLooker: boolean;
  readonly waits: boolean;
  /** Nobody can tell when its own statements run. */
  readonly isCalm: boolean;

  constructor(
    program: Node,
    path: string,
    readonly isCommon: boolean,
  ) {
    const own = new Set<string>(program.list.flatMap<string>(s => valuesOf(s.kind === K.ExportDefault ? s.a! : inner(s)))), brought = new Map<string, Gc<string[]>>();
    for (const s of program.list) for (const spec of s.kind === K.Import && !s.has(F.TypeOnly) ? s.list.filter(it => !it.has(F.TypeOnly)) : []) brought.set(spec.raw, [spec.str, s.str]);
    for (const s of program.list) {
      if (isHeeded(program, s) && isOwnFile(s.str) && !isRaw(s)) this.needs.push(s.str);
      if (s.has(F.TypeOnly)) continue;
      if (s.kind === K.Import || s.has(F.From)) for (const spec of s.list) this.takes.push(spec.str);
      if (s.kind === K.Import && s.list.some(spec => spec.str === "*")) membersIn(program, this.takes);
      if (s.kind === K.ExportDecl) for (const name of valuesOf(s.a!)) this.exports.push([name, name, ""]);
      if (s.kind === K.ExportDefault && s.a!.kind !== K.Interface && !(s.a!.kind === K.FuncDecl && s.a!.a!.a === null)) this.exports.push(["default", "default", ""]);
      if (s.kind === K.ExportAll) s.has(F.Shorthand) ? this.exports.push([s.raw, "*", s.str]) : this.stars.push(s.str);
      for (const spec of s.kind === K.ExportNamed ? s.list.filter(it => !it.has(F.TypeOnly)) : []) {
        if (s.has(F.From)) this.exports.push([spec.raw, spec.str, s.str]);
        else if (brought.has(spec.str)) this.exports.push([spec.raw, ...brought.get(spec.str)!]);
        else if (own.has(spec.str)) this.exports.push([spec.raw, spec.str, ""]);
      }
    }
    for (const call of callsForFiles(program)) (call.kind === K.ImportCall ? this.awaits : this.requires).push(fileAskedBy(call)!.str);
    for (const s of program.list.map(inner)) if (s.kind === K.Var && s.op !== T.Const) declaredNames(s, this.changing);
    writtenIn(program, this.changing);
    for (const s of program.list) if (s.kind === K.ExportDefault && valuesOf(s.a!).some(name => this.changing.has(name))) this.changing.add("default");
    for (const s of program.list.map(inner)) {
      if (s.kind === K.ClassDecl || (s.kind === K.FuncDecl && s.a!.a !== null)) this.looks.set(s.a!.str, isLooker(s.a!));
      for (const d of s.kind === K.Var ? s.list.filter(it => it.b !== null && bare(it.b).kind === K.Func) : []) this.looks.set(d.a!.str, isLooker(bare(d.b!)));
    }
    for (const name of this.changing) if (this.looks.get(name) === false) this.looks.delete(name);
    this.hasLooker = hasLooker(program);
    this.waits = waitsIn(program);
    const isCalm = (e: Node | null): boolean => {
      if (e === null || e.kind === K.Func || e.kind <= K.Str || (e.kind >= K.Null && e.kind <= K.False) || e.kind === K.Quasi || e.kind === K.Regex) return true;
      if (e.kind === K.Ident) return own.has(e.str) || e.str === "undefined";
      if (e.kind === K.Class) return e.c === null && (e.a === null || e.a.kind === K.Ident) && e.list.every(m => m.kind === K.Member && m.list.length === 0 && (!m.has(F.Computed) || m.a!.kind <= K.Str || pathOf(m.a).startsWith("Symbol.")) && (!m.has(F.Static) || isCalm(m.b)));
      if (e.kind === K.Prop) return !e.has(F.Computed) && isCalm(e.b);
      if (e.kind === K.New) return MADE_CALMLY.includes(pathOf(e.a)) && !own.has(e.a!.str) && e.list.every(isCalm);
      if (e.kind === K.Call) return ["Symbol", "Symbol.for", "Object.freeze"].includes(pathOf(e.a)) && e.list.every(isCalm);
      if (e.kind === K.Unary || e.kind === K.Binary) return partsOf(e).every(part => part.kind === K.Num || (part.kind !== K.Ident && part.kind !== K.Object && part.kind !== K.Array && isCalm(part)));
      if (e.kind === K.Template) return e.list.length === 1;
      return e.kind === K.As || e.kind === K.NonNull ? isCalm(e.a) : (e.kind === K.Array || e.kind === K.Object) && e.list.every(isCalm);
    };
    const isIdle = (top: Node): boolean => {
      const s = top.kind === K.ExportDefault ? top.a! : inner(top);
      if (s.kind === K.Var) return s.has(F.Declare) || (s.op !== T.Using && s.list.every(d => d.a!.kind === K.Ident && isCalm(d.b)));
      if (s.kind === K.Enum) return s.list.every(m => isCalm(m.a));
      if (s.kind === K.Expr) return s.a!.kind === K.Str;
      if (s.kind === K.ClassDecl) return isCalm(s.a);
      return s.kind < K.Param ? isCalm(s) : s.kind === K.FuncDecl || s.kind === K.Empty || (s.kind >= K.Import && s.kind !== K.Namespace);
    };
    this.isCalm = !this.isCommon && (path.endsWith(".json") || program.list.every(isIdle));
  }
}

/** When each file is evaluated */
export class Plan {
  private readonly known = new Map<string, About>();
  private readonly wrapped = new Map<string, boolean>();
  private readonly found = new Map<string, string | null>();
  private readonly loadable = new Map<string, boolean>();
  readonly resolver = new Resolver();
  /** Whether the first to ask for it is `require()`, which heeds how its name ends */
  readonly ways = new Map<string, boolean>();
  readonly twofold = new Set<string>();
  /** By `require()`, and otherwise */
  readonly required = new Set<string>();
  readonly imported = new Set<string>();
  /** Before the main file, as imports say */
  readonly fixed = new Set<string>();
  /** When it is asked for */
  readonly late = new Set<string>();
  /** Nobody can tell, so before all others, or else after all that are fixed */
  readonly first = new Set<string>();
  readonly last = new Set<string>();
  /** Late, but begun where imports say, as others have their turn while they wait */
  readonly held = new Set<string>();
  /** Some code is only known when the program runs. */
  interprets = false;
  /** Files that have not been compiled */
  loads = false;
  /** For a file, what has not been compiled: where, and in which round. What cannot be interpreted either is in `beyond`. */
  readonly refused = new Map<string, Gc<[i32, int][]>>();
  readonly beyond = new Set<string>();
  /** Taken for values */
  readonly spaces = new Set<string>();

  constructor(
    readonly main: string,
    /** Of this project, and what begins the paths of its parts */
    private readonly root: string,
    private readonly parts: Gc<string[]>,
  ) {
    for (const path of this.below(main)) if (!this.isCommon(path)) this.fixed.add(path);
    const order: string[] = [], entered = new Map<string, int>(), visit = (path: string): void => {
      if (path === "" || entered.has(path)) return;
      entered.set(path, order.length);
      for (const spec of this.about(path).needs.filter(() => !this.isCommon(path))) visit(this.find(path, spec));
      order.push(path);
    };
    visit(main);
    const isWaitedFor = (path: string): boolean => path !== main && this.about(path).waits;
    const waitsAlone = (path: string, at: int): boolean => order.slice(at + 1).every(each => this.about(each).isCalm || this.below(each).includes(path));
    if (order.some((path, i) => isWaitedFor(path) && !waitsAlone(path, i))) for (const path of order) if (path !== main && this.below(path).some(isWaitedFor)) this.held.add(path);
    const early = this.requiredEarly(order, entered);
    for (const path of order.filter(each => each !== main && this.below(each).some(it => early.has(it)))) {
      if (!this.below(path).every(each => this.about(each).isCalm)) this.held.add(path);
      else if (early.has(path)) this.first.add(path);
    }
    for (const path of this.held) this.late.add(path);
    const seen = new Set<string>(this.below(main));
    for (const path of seen) {
      const about = this.about(path);
      for (const spec of about.requires) this.required.add(this.find(path, spec));
      for (const spec of [...about.awaits, ...about.needs]) this.imported.add(this.find(path, spec));
      for (const spec of [...about.awaits, ...about.requires, ...about.needs.filter(() => this.isCommon(path))]) {
        const all = this.below(this.find(path, spec)), more = all.filter(each => !this.fixed.has(each) && !this.isCommon(each));
        const isEager = about.awaits.includes(spec) && !about.requires.includes(spec) && all.every(each => this.fixed.has(each) || this.about(each).isCalm);
        for (const each of more) (this.below(each).every(other => this.about(other).isCalm) ? this.first : isEager ? this.last : this.late).add(each);
        for (const each of all) seen.add(each);
      }
    }
    for (let before = -1; before < this.late.size; ) {
      before = this.late.size;
      for (const path of this.last) if (this.below(path).some(each => this.late.has(each))) this.late.add(path);
    }
    for (const path of this.late) this.last.delete(path);
  }

  /** Those that `require()` may ask for before imports have got to them. `entered`: how many were through by then */
  private requiredEarly(order: string[], entered: Map<string, int>): Set<string> {
    const runs = new Map<string, int>(order.map((path, i) => [path, this.leadsBack(path) ? entered.get(path)! : i])), early = new Set<string>();
    for (const work = order.slice(); work.length > 0; ) {
      const path = work.pop()!, about = this.about(path), at = order.findIndex((each, i) => i >= runs.get(path)! && !this.about(each).isCalm);
      for (const spec of at < 0 ? [] : [...about.requires, ...about.needs.filter(() => this.isCommon(path))]) {
        for (const each of this.below(this.find(path, spec)).filter(it => at < (entered.get(it) ?? order.length))) {
          if (this.fixed.has(each)) early.add(each);
          if (at < (runs.get(each) ?? order.length)) runs.set(each, at), work.push(each);
        }
      }
    }
    return early;
  }

  /** Empty if the program has no such file */
  find(from: string, spec: string): string {
    return isOwnFile(spec) ? (this.whole(from, spec, false) ?? "") : "";
  }

  /** Empty if there is no such file, null if it is not of the program */
  whole(from: string, spec: string, isRequired: boolean): string | null {
    const key = spec.startsWith("/") ? spec + isRequired : dirname(from) + "\0" + spec + isRequired;
    if (!this.found.has(key)) this.found.set(key, this.lookFor(from, spec, isRequired));
    return this.found.get(key) ?? null;
  }

  private lookFor(from: string, spec: string, isRequired: boolean): string | null {
    const found = isOfBun(spec) ? null : this.resolver.find(from, spec, isRequired), { root } = this;
    if (found === null || found === "") return spec === "ws" ? null : found;
    const real = found.startsWith(root + "/") ? found : realpathSync(found), home = realpathSync(root), path = real.startsWith(home + "/") ? root + real.slice(home.length) : real;
    return this.parts.some(part => path.startsWith(part)) ? null : path;
  }

  /** Likewise, for who loads it */
  ask(from: string, spec: string, isRequired: boolean): string | null {
    const found = this.whole(from, spec, isRequired);
    if (found !== null && !this.ways.has(found)) this.ways.set(found, isRequired);
    return found;
  }

  /** What is compiled in place of a file that is not code */
  static textFor(path: string, all: string): string | null {
    const end = path.slice(path.lastIndexOf(".") + 1), reader = ["tsconfig.json", "jsconfig.json", "package.json"].some(name => path.endsWith("/" + name)) && !isJson(all) ? "JSONC" : READ_BY.get(end);
    if (reader !== undefined) return 'const text: string = ""; module.exports = Bun.' + reader + ".parse(text);";
    return end === "json" ? textOfData(all) : end === "txt" ? AS_TEXT : null;
  }

  /** Bun goes by where it has been started. */
  isSet(name: string, to: string): boolean {
    return this.resolver.setting(this.main, name) === to;
  }

  get hasOldDecorators(): boolean {
    return hasOldDecorators(this.resolver, this.main);
  }

  parse(path: string, src: string, isMadeUp: boolean): Node {
    if (isMadeUp) return parseModule(src, true);
    const isTyped = !isScript(path), setting = (name: string): string => this.resolver.setting(this.main, name), hasTags = path.endsWith("x") || (path.endsWith(".js") && !path.includes("/node_modules/") && this.resolver.typeAround(path) === "");
    const textFor = (syntax: u16): Text => {
      const made = new Text(src, syntax | Syntax.Whole | (isTyped ? Syntax.TypeScript : 0) | (hasTags ? Syntax.Jsx : 0) | (isTyped && this.hasOldDecorators ? Syntax.OldDecorators : 0)), { jsx } = made, way = setting("jsx");
      jsx.isClassic = way === "react";
      jsx.isDevelopment = way !== "react-jsx";
      jsx.factory = setting("jsxFactory") || jsx.factory;
      jsx.fragment = setting("jsxFragmentFactory") || jsx.fragment;
      jsx.importSource = setting("jsxImportSource") || jsx.importSource;
      return made;
    };
    try {
      return parse(textFor(Syntax.Module));
    } catch (e) {
      if (!(e instanceof SyntaxErr) || isTyped) throw e;
      return parseWrapped(textFor(Syntax.Relaxed));
    }
  }

  private read(path: string): Node {
    const all = readFileSync(path, "utf8"), other = Plan.textFor(path, all);
    try {
      return this.spellOut(this.parse(path, other ?? all, other !== null), path);
    } catch (e) {
      if (!(e instanceof SyntaxErr)) throw e;
      return new Node(K.Program, 0);
    }
  }

  about(path: string): About {
    if (this.known.has(path)) return this.known.get(path)!;
    const program = this.read(path);
    this.known.set(path, new About(program, path, this.wrapped.get(path) === true));
    return this.known.get(path)!;
  }

  /** As Bun decides it */
  private isWrapped(program: Node, path: string): boolean {
    const rest = program, own = new Set<string>(rest.list.flatMap<string>(s => (s.kind === K.Import ? s.list.map(spec => spec.raw) : valuesOf(s))));
    if (rest.list.some(s => s.kind > K.Import && s.kind <= K.ExportDecl) || waitsIn(rest)) return false;
    const atTop = (n: Node): boolean => n.kind === K.This || (n.kind < K.TypeAlias && n.kind !== K.Class && (n.kind !== K.Func || n.has(F.Arrow)) && partsOf(n).some(atTop));
    const leaves = (n: Node): boolean => n.kind === K.With || (n.kind < K.TypeAlias && partsOf(n).some(leaves)), returns = (n: Node): boolean => n.kind === K.Return || (n.kind > K.Param && n.kind < K.TypeAlias && partsOf(n).some(returns));
    const isUsed = (name: string): boolean => !own.has(name) && counts(rest, name);
    if (isUsed("module") || isUsed("exports") || (!rest.list.some(s => s.kind === K.Import) && atTop(rest)) || leaves(rest) || returns(rest)) return true;
    if (rest.list.some(s => s.kind === K.Import && !s.has(F.TypeOnly))) return false;
    const by = (type: string): boolean => type === "commonjs" || (type !== "module" && (["require", "__dirname", "__filename"].some(isUsed) || isStrict(rest)));
    const around = this.resolver.typeAround(path), written = path.endsWith(".cjs") || path.endsWith(".cts") ? "commonjs" : path.endsWith(".mjs") || path.endsWith(".mts") ? "module" : around;
    if (by(around) !== by(written)) this.twofold.add(path);
    return by(path === this.main || this.ways.get(path) === true ? written : around);
  }

  /** Writes out which files are meant. */
  spellOut(program: Node, path: string, src: string = "", printed: () => Printed | null = () => null): Node {
    if (!this.wrapped.has(path)) this.wrapped.set(path, this.isWrapped(program, path));
    if (path === this.main) program.num = this.wrapped.get(path)! ? 1 : 2;
    new Spelling(this, program, path, this.wrapped.get(path)!, this.wrapped.get(this.main) !== true, this.parts[0] + "usual/plain/").run(src, printed);
    return program;
  }

  isSpelledOut(path: string): boolean {
    return path === this.main || this.wrapped.has(path);
  }

  canBeLoaded(path: string): boolean {
    if (!this.loadable.has(path)) this.loadable.set(path, this.isLoadable(path));
    return this.loadable.get(path)!;
  }

  private isLoadable(path: string): boolean {
    if (path === this.main || !LOADED.some(end => path.endsWith(end)) || isDeclarations(path)) return false;
    const all = readFileSync(path, "utf8"), other = Plan.textFor(path, all);
    try {
      return this.parse(path, other ?? all, other !== null).kind === K.Program;
    } catch (e) {
      if (!(e instanceof SyntaxErr)) throw e;
      return false;
    }
  }

  /** Bun runs these while it reads the others, the nearest first. */
  commonsBelow(path: string): string[] {
    return this.below(path).filter(each => this.isCommon(each));
  }

  /** What has no types in it cannot give any. */
  dropTypes(program: Node, path: string): void {
    const kept: Node[] = [], added: Node[] = [];
    for (const s of program.list) {
      const isFrom = (s.kind === K.Import || (s.kind === K.ExportNamed && s.has(F.From))) && s.num !== IS_HELP && !isOfBun(s.str), there = isFrom ? this.whole(path, s.str, false) : null;
      const isHeld = there !== null && isHeeded(program, s), told = there === "" && !isHeld ? this.resolver.declarations(path, s.str) : (there ?? "");
      if (isDeclarations(told) && hasOnlyTypes(told)) (s.str = told), (s.flags |= F.TypeOnly);
      if (there === null || (s.str === told && hasOnlyTypes(told)) || (there === "" ? isHeld : !isScript(there) && !this.isCommon(there) && !isDeclarations(there))) {
        kept.push(s);
        continue;
      }
      const isType = (spec: Node): boolean => !isHeld || spec.has(F.TypeOnly) || (s.kind === K.Import && countOf(spec.raw, program) === 0 && !isPassedOn(program, spec.raw));
      added.push(...asTypes(s.list.filter(isType).map(spec => spec.raw), s.kind !== K.Import));
      const rest = s.list.filter(spec => !isType(spec));
      s.list.length = 0;
      s.list.push(...rest);
      if (isHeld) kept.push(s);
    }
    program.list.length = 0;
    program.list.push(...kept);
    for (const s of added) program.list.splice(firstPlace(program), 0, s);
  }

  isCommon(path: string): boolean {
    return path !== this.main && this.about(path).isCommon;
  }

  wraps(path: string): boolean {
    return this.wrapped.get(path) === true;
  }

  isLate(path: string): boolean {
    return this.late.has(path) || this.isCommon(path);
  }

  asksLate(from: string, spec: string): boolean {
    return this.find(from, spec) !== "" && this.isLate(this.find(from, spec));
  }

  /** It, and what has to be evaluated before it */
  below(path: string): string[] {
    const all = new Set<string>(path === "" ? [] : [path]);
    for (const each of all) for (const spec of this.isCommon(each) ? [] : this.about(each).needs.slice()) if (this.find(each, spec) !== "") all.add(this.find(each, spec));
    return [...all];
  }

  waits(path: string): boolean {
    return this.below(path).some(each => this.late.has(each) && this.about(each).waits);
  }

  leadsBack(path: string): boolean {
    return this.about(path).needs.some(spec => this.below(this.find(path, spec)).includes(path));
  }

  /** Where the name is declared that the file exports. Empty if it has none, or several. */
  private originOf(path: string, name: string, seen: string[]): string {
    if (path === "" || seen.includes(path + ":" + name)) return "";
    seen.push(path + ":" + name);
    const about = this.about(path), own = about.exports.find(it => it[0] === name), there = own === undefined ? "" : this.find(path, own[2]);
    if (own !== undefined) return there === "" || own[1] === "*" || this.isCommon(there) ? (there || own[2] || path) + ":" + own[1] : this.originOf(there, own[1], seen);
    const found = new Set<string>(name === "default" ? [] : about.stars.map(spec => this.originOf(this.find(path, spec), name, seen)));
    found.delete("");
    return found.size === 1 ? [...found][0] : "";
  }

  /** What comes through `export *`, and from where. Null if that cannot be told. */
  passedOn(path: string): Gc<string[]>[] | null {
    const about = this.about(path), all: Gc<string[]>[] = [], below = new Set<string>([path]), names = new Set<string>();
    for (const each of below) {
      if (each === "" || this.isCommon(each)) return null;
      for (const it of each === path ? [] : this.about(each).exports.slice()) names.add(it[0]);
      for (const spec of this.about(each).stars.slice()) below.add(this.find(each, spec));
    }
    for (const name of names) {
      const origin = about.exports.some(it => it[0] === name) ? "" : this.originOf(path, name, []);
      if (origin !== "") all.push([name, about.stars.find(spec => this.originOf(this.find(path, spec), name, []) === origin)!]);
    }
    return all;
  }

  /** What may be meant to come through `export *` from CommonJS. Null if there is no telling from where. */
  leftFor(path: string): string[] | null {
    if (this.about(path).stars.filter(spec => this.passedOn(this.find(path, spec)) === null || this.isCommon(this.find(path, spec))).length > 1) return null;
    const all = [...this.known.values()], made = new Set<string>(["default", "*", ...all.flatMap<string>(about => about.exports.filter(it => it[2] === "" || it[1] === "*").map(it => it[0]))]);
    return [...new Set<string>(all.flatMap<string>(about => about.takes.slice()))].filter(name => !made.has(name) && this.originOf(path, name, []) === "");
  }

  /** Where a file that is taken as a whole is `this` for a function that may look */
  givenAsThis(path: string, program: Node): Node[] {
    const wholes = new Map<string, string>(), found: Node[] = [];
    for (const s of program.list.filter(it => it.kind === K.Import && isOwnFile(it.str))) {
      const there = this.find(path, s.str);
      for (const spec of s.list) wholes.set(spec.raw, spec.str === "*" ? there + ":*" : this.originOf(there, spec.str, []));
    }
    const looks = (whole: string, name: string): boolean => {
      const origin = whole.startsWith("/") && whole.endsWith(":*") ? this.originOf(whole.slice(0, -2), name, []) : "", cut = origin.lastIndexOf(":");
      return origin.startsWith("/") && (this.about(origin.slice(0, cut)).looks.get(origin.slice(cut + 1)) ?? [...this.known.values()].some(it => it.hasLooker));
    };
    const visit = (n: Node): void => {
      const f = n.kind === K.Call || n.kind === K.Tagged ? bare(n.a!) : n, isMember = f !== n && (f.kind === K.Dot || f.kind === K.Index) && f.a!.kind === K.Ident;
      if (isMember && looks(wholes.get(f.a!.str) ?? "", f.kind === K.Dot ? f.str : f.b!.str)) found.push(f.a!);
      partsOf(n).forEach(visit);
    };
    if ([...wholes.values()].some(it => it.endsWith(":*"))) visit(program);
    return found;
  }

  /** A promise takes it for another one. */
  hasThen(path: string): boolean {
    return this.originOf(path, "then", []) !== "";
  }

  /** An import of the name does what taking it out of the module does. */
  keepsValue(path: string, name: string): boolean {
    const origin = this.originOf(path, name, []), cut = origin.lastIndexOf(":");
    return origin.startsWith("/") && !this.about(origin.slice(0, cut)).changing.has(origin.slice(cut + 1));
  }
}

function writtenIn(n: Node, into: Set<string>): void {
  if (n.kind === K.Assign || n.kind === K.Update || n.kind === K.ForOf || n.kind === K.ForIn) declaredNames(n.a!, into);
  for (const part of partsOf(n)) writtenIn(part, into);
}

function isDeclarations(path: string): boolean {
  return [".d.ts", ".d.mts", ".d.cts"].some(end => path.endsWith(end));
}

function hasOnlyTypes(path: string): boolean {
  try {
    return isDeclarations(path) && parseModule(readFileSync(path, "utf8"), true).list.map(inner).every(s => s.kind === K.TypeAlias || s.kind === K.Interface || s.kind === K.Import || (s.kind === K.ExportNamed && s.list.length === 0));
  } catch (e) {
    if (!(e instanceof SyntaxErr)) throw e;
    return false;
  }
}

function isJson(all: string): boolean {
  let bare = "";
  for (let i = 0; i < all.length; i++) {
    if (all[i] !== '"') bare += all[i] > " " ? all[i] : "";
    else for (bare += "0", i++; i < all.length && all[i] !== '"'; i++) if (all[i] === "\\") i++;
  }
  return !["/", ",}", ",]"].some(it => bare.includes(it));
}

function literalIn(e: Node): string | null {
  const n = bare(e);
  return n.kind === K.Str ? n.str : n.kind === K.Template && n.list.length === 1 ? n.list[0].str : null;
}

export const HAD_TEXTS = F.Async;

/** On an import that has not been written */
export const IS_HELP = 3;

class Spelling {
  private readonly declared = new Set<string>();
  private readonly helpers = new Set<string>();
  private readonly here = new Set<string>();
  private readonly place: string;
  private asks = false;
  private fetches = false;
  private computes = false;
  private handsOn = false;
  /** For what no text tells */
  private asksFreely = false;
  private readonly files = new Set<string>();
  private readonly names = new Map<string, string>();
  private readonly seen = new Set<string>();

  constructor(
    private readonly plan: Plan,
    private readonly program: Node,
    private readonly path: string,
    private readonly isWrapped: boolean,
    private readonly isUnderModule: boolean,
    private readonly library: string,
  ) {
    this.place = placeFrom(plan.main, path);
  }

  private help(name: string, args: Node[], at: Node): Node {
    const made = statement("_0();", [named(HELP + name, at)], at).a!;
    this.helpers.add(name);
    made.list.push(...args);
    return made;
  }

  private truth(it: boolean, at: Node): Node {
    return statement(String(it) + ";", [], at).a!;
  }

  private missing(spec: string, isRequired: boolean, at: Node): Node {
    return this.help("missing", [text(spec, at), text(this.place, at), this.truth(isRequired, at)], at);
  }

  private asker(at: Node): Node {
    this.asks = true;
    return this.help("askerOf", [text(this.place, at), named(ASK, at), this.truth(this.isUnderModule, at)], at);
  }

  private required(n: Node, spec: string): Node {
    const found = this.plan.ask(this.path, spec, true);
    if (found === "") return this.missing(spec, true, n);
    if (found !== null && isScript(this.path) && !this.plan.canBeLoaded(found)) return statement("$$gaveUp(_0);", [text(spec, n)], n).a!;
    if (found !== null || this.declared.has("require") || pathOf(n.a) !== "require") n.a = named(REQUIRE, n.a!);
    n.list[0] = text(found ?? spec, n.list[0]);
    return n;
  }

  private fetched(n: Node, spec: string): Node {
    const found = this.plan.ask(this.path, spec, false), type = n.b?.list.at(0)?.b?.list.at(0)?.b?.str;
    if (found === "") return this.help("fetching", [statement("(() => _0);", [this.missing(spec, false, n)], n).a!], n);
    if (found !== null && isScript(this.path) && !this.plan.canBeLoaded(found)) return statement("$$gaveUp(_0);", [text(spec, n)], n).a!;
    if (type !== undefined && found?.endsWith("." + type) === true) n.b = null;
    n.a = text(found ?? spec, n.a!);
    return n;
  }

  private resolved(n: Node, spec: string, isUrl: boolean): Node {
    const where = (way: string, path: string): Node => statement("$$" + way + "Of(_0);", [text(placeFrom(this.plan.main, path), n)], n).a!;
    if (isUrl && isOwnFile(spec)) return this.help("urlFrom", [text(spec, n), text(this.place, n)], n);
    const found = this.plan.whole(this.path, spec, !isUrl);
    if (found === null) return !isOfBun(spec) ? n : text(isUrl && !spec.includes(":") && spec !== "bun" ? "node:" + spec : spec, n);
    return found === "" ? this.missing(spec, !isUrl, n) : where(isUrl ? "url" : "path", found);
  }

  private visit(n: Node, wasFree: boolean): Node {
    if (n.kind >= K.TypeAlias && n.kind !== K.Namespace) return n;
    const isFree = wasFree && !hides(n, "require") && !(n.kind === K.Func && this.declared.has("require") && hoists(n.a, "require"));
    const isMeta = (e: Node | null): boolean => e !== null && bare(e).kind === K.ImportMeta, isIt = (e: Node | null): boolean => (isFree && pathOf(e) === "require") || (e?.kind === K.Dot && e!.str === "require" && isMeta(e!.a));
    const sides = n.kind === K.Binary && n.op >= T.EqEq && n.op <= T.NotEqEq ? [pathOf(n.a), pathOf(n.b)] : [], first = n.kind === K.ImportCall ? n.a : n.kind === K.Call && n.list.length === 1 && n.list[0].kind !== K.Spread ? n.list[0] : null;
    if (isFree && sides.includes("require.main") && sides.includes("module") && !this.declared.has("module")) return this.path === this.plan.main ? n : this.truth(n.op !== T.EqEq && n.op !== T.EqEqEq, n);
    if (n.kind === K.Unary && n.op === T.Typeof && isIt(bare(n.a!))) return text("function", n);
    const spec = first === null ? null : literalIn(first);
    if (n.kind === K.ImportCall && n.str !== "") return n;
    if (n.kind === K.ImportCall && spec !== null) return this.fetched(n, spec);
    if (n.kind === K.Call && spec !== null && isIt(n.a)) return this.required(n, spec);
    if (n.kind === K.Call && spec !== null && n.a!.kind === K.Dot && n.a!.str === "resolve" && (isIt(n.a!.a) || isMeta(n.a!.a))) return this.resolved(n, spec, isMeta(n.a!.a));
    if (first !== null && (n.kind === K.ImportCall ? n.b === null : isIt(n.a))) {
      if (n.kind === K.ImportCall) this.fetches = true;
      else this.asks = true;
      this.computes = true;
      this.asksFreely ||= this.patternOf(first) === null;
      return statement("_0(_1);", [named(n.kind === K.ImportCall ? FETCH : ASK, n), this.visit(first, isFree)], n).a!;
    }
    if (isIt(n)) return (this.handsOn = true), this.asker(n);
    if ((n.kind === K.Call || n.kind === K.New) && pathOf(bare(n.a!)) === "Function" && !this.declared.has("Function")) return this.help("evaluateFunction", n.list.map(arg => this.visit(arg, isFree)), n);
    if (isFree && n.kind === K.Prop && n.has(F.Shorthand) && n.a!.str === "require") (n.flags &= ~F.Shorthand), (n.a = text("require", n));
    each(n, part => (isKeyOf(n, part) ? part : this.visit(part, isFree)));
    return n;
  }

  private isHere(e: Node): boolean {
    const n = bare(e);
    if (n.kind === K.Call) return pathOf(n.a).endsWith("dirname") && n.list.length === 1 && (pathOf(n.list[0]) === "__filename" || (n.list[0].kind === K.Call && pathOf(n.list[0].a).endsWith("fileURLToPath")));
    return n.kind === K.Ident ? n.str === "__dirname" || this.here.has(n.str) : n.kind === K.Dot && n.a!.kind === K.ImportMeta && n.str.startsWith("dir");
  }

  /** How a path begins and ends. The second is null if nothing is in between. */
  private patternOf(e: Node): [string, string | null] | null {
    const n = bare(e), parts: Node[] = [], add = (it: Node): void => void (it.kind === K.Binary && it.op === T.Plus ? (add(bare(it.a!)), add(bare(it.b!))) : it.kind === K.Template ? parts.push(...it.list.filter(q => q.kind !== K.Quasi || q.str !== "")) : parts.push(it));
    const joins = n.kind === K.Call && n.list.length > 1 && ["join", "resolve"].includes(n.a!.str) && this.isHere(n.list[0]);
    if (joins) for (const [i, arg] of n.list.entries()) i > 0 && parts.push(text("/", arg)), add(bare(arg));
    else add(n);
    const isText = (it: Node): boolean => it.kind === K.Str || it.kind === K.Quasi, end = parts.findIndex((it, i) => !isText(it) && !(i === 0 && this.isHere(it)));
    const head = (end < 0 ? parts : parts.slice(0, end)).map(it => (isText(it) ? it.str : ".")).join("");
    if (!head.startsWith("./") && !head.startsWith("../")) return null;
    return [head, end < 0 ? null : parts.slice(parts.findLastIndex(it => !isText(it)) + 1).map(it => it.str).join("")];
  }

  private takeFrom(dir: string, head: string, tail: string, depth: int): void {
    const all = namesIn(dir);
    if (all.length > 400 || this.files.size > 200) return;
    this.seen.add(dir);
    for (const name of all.filter(it => !it.startsWith(".") && it !== "node_modules" && !it.includes(".test.") && !it.includes(".spec."))) {
      const path = dir + "/" + name, stem = path.slice(0, path.lastIndexOf(".")), ways = [path, stem, stem + ".js", stem.endsWith("/index") ? dir : path];
      if (existsSync(path + "/.")) depth > 0 && (path.startsWith(head) || head.startsWith(path)) && this.takeFrom(path, head, tail, depth - 1);
      else if (path.startsWith(head) && ways.some(it => it.endsWith(tail))) this.take(path);
    }
  }

  private take(spec: string): void {
    for (const found of [this.plan.whole(this.path, spec, true), this.plan.whole(this.path, spec, false)]) if (found !== null && found !== "" && this.plan.canBeLoaded(found)) this.files.add(found);
  }

  /** What may be asked for, as far as the text of the file gives it away */
  private gather(n: Node, above: Node): void {
    if (n.kind >= K.TypeAlias && n.kind !== K.Namespace) return;
    const pattern = n.kind === K.Str || n.kind === K.Template || n.kind === K.Binary || n.kind === K.Call ? this.patternOf(n) : null, dir = dirname(this.path);
    if (pattern !== null) {
      const [head, tail] = pattern, path = joinPath(dir, head), cut = head.lastIndexOf("/") + 1;
      if (tail === null) this.take(head);
      if (this.computes && tail !== null) this.takeFrom(joinPath(dir, head.slice(0, cut)), joinPath(dir, head.slice(0, cut)) + "/" + head.slice(cut), tail, 1);
      else if (this.asksFreely && existsSync(path + "/.") && ![this.path, this.plan.main].some(it => it.startsWith(path + "/"))) this.takeFrom(path, path, "", 1);
    }
    const isAsked = above.kind === K.Call && above.list.at(0) === n && (((this.asksFreely || this.handsOn) && above.a!.kind === K.Ident) || above.a!.str.toLowerCase().endsWith("require")) && ![REQUIRE, LINK].includes(above.a!.str) && !above.a!.str.startsWith(HELP);
    const isListed = this.asksFreely && (above.kind === K.Array || above.kind === K.Cond || above.kind === K.Logical || ((above.kind === K.Prop || above.kind === K.Decl || above.kind === K.Assign) && above.b === n));
    const found = n.kind === K.Str && !isOwnFile(n.str) && n.str.length < 64 && !n.str.includes(" ") && (isAsked || isListed) ? this.plan.whole(this.path, n.str, true) : "";
    if (found === null ? canBeAsked(n.str) : found !== "" && this.plan.canBeLoaded(found)) this.names.set(found === null ? n.str.replace("node:", "") : n.str, n.str);
    if (pattern === null || n.kind === K.Call) for (const part of partsOf(n)) this.gather(part, n);
  }

  private table(name: string, isRequired: boolean): Node {
    const at = this.program, files = [...this.files], names = [...this.names], packages = this.plan.resolver.packagesFrom(dirname(this.path));
    const seen = [...this.seen].flatMap<string>(dir => [placeFrom(this.plan.main, dir + "/*").slice(0, -1) || "./", ...namesIn(dir)]);
    if (packages !== null) seen.push("=", ...packages);
    const known = [...files.map(path => placeFrom(this.plan.main, path)), ...names.map(it => "=" + it[0])];
    const which = this.help("asked", [named("%it", at), text(this.place, at), this.truth(isRequired, at), text(known.join("\0"), at), text(seen.join("\0"), at), this.truth(this.asksFreely, at)], at);
    const made = declaring(name, isRequired ? "function it(_0: any): any { switch (_1) {} }" : "function it(_0: any): any { return _2(() => { switch (_1) {} }); }", [named("%it", at), which, named(HELP + "fetching", at)], at);
    const cases = isRequired ? made.a!.a!.list[0] : made.a!.a!.list[0].a!.list[0].a!.list[0];
    if (!isRequired) this.helpers.add("fetching");
    if (this.asksFreely) (isRequired ? made.a!.a! : made.a!.a!.list[0].a!.list[0].a!).list.push(statement("return _0;", [this.help(isRequired ? "lateRequired" : "lateFetched", [named("%it", at), text(this.place, at), named(ASK, at)], at)], at));
    for (const [i, spec] of [...files, ...names.map(it => it[1])].entries()) {
      const call = statement(isRequired ? "require(_0);" : "import(_0);", [text(spec, at)], at).a!;
      if (isRequired) call.a = named(REQUIRE, at);
      cases.list.push(statement("function it(): any { switch (0) { case " + i + ": return _0; } }", [isRequired ? this.required(call, spec) : this.fetched(call, spec)], at).a!.a!.list[0].list[0]);
    }
    return made;
  }

  private withoutEval(n: Node, way: Node[], strict: i32[]): Node {
    if (n.kind >= K.TypeAlias && n.kind !== K.Namespace) return n;
    if (n.kind === K.Ident && n.str === "eval") return this.helpers.add("evaluate"), named(HELP + "evaluate", n);
    if (n.kind === K.Prop && n.has(F.Shorthand) && n.a!.str === "eval") (n.flags &= ~F.Shorthand), (n.a = text("eval", n));
    const isDirect = n.kind === K.Call && n.a!.kind === K.Ident && n.a!.str === "eval" && !n.has(F.Optional) && n.list.length > 0;
    way.push(n);
    each(n, part => (isKeyOf(n, part) || (isDirect && part === n.a) ? part : this.withoutEval(part, way, strict)));
    way.pop();
    if (!isDirect) return n;
    const isLax = this.isWrapped && !isStrict(this.program) && !strict.some((from, i) => i % 2 === 0 && from <= n.pos && n.pos < strict[i + 1]);
    const from = Math.max(way.findLastIndex(it => it.kind === K.Func), 0), own = new Set<string>(), mentioned = new Set<string>(), note = (it: Node): void => void (mentioned.add(it.str), partsOf(it).forEach(note));
    if (isLax) note(way[from]), variablesOf(way[from], own);
    const isAlone = countOf("eval", way[from]) + countOf(HELP + "evaluateHere", way[from]) === 1 && !way.slice(from).some(it => it.kind >= K.For && it.kind <= K.DoWhile);
    return this.help("evaluateHere", [this.seenFrom(way, n), statement("this;", [], n).a!, this.truth(!isLax, n), text([...own].join(" "), n), isAlone ? text([...mentioned].filter(it => !it.includes(" ")).join(" "), n) : statement("void 0;", [], n).a!, ...n.list], n);
  }

  /** An object with the variables around `at` */
  private seenFrom(way: Node[], at: Node, within: Node | null = null, own: string[] = []): Node {
    const all = new Map<string, boolean>(), made = statement("({ __proto__: null });", [], at).a!;
    const add = (s: Node, mayChange: boolean): void => {
      const names = new Set<string>();
      declaredNames(s, names);
      for (const name of names) all.set(name, mayChange);
    };
    for (const name of this.isWrapped ? AROUND : []) all.set(name, name === "exports" || name === "module");
    for (const it of way) {
      if ((it.kind === K.Func || it.kind === K.Class) && it.str !== "" && !all.has(it.str)) all.set(it.str, false);
      if (it.kind === K.Func && !it.has(F.Arrow)) all.set("arguments", false);
      for (const name of it.kind === K.Func || it.kind === K.Program ? variablesOf(it, new Set<string>()) : []) all.set(name, true);
      if (it.kind === K.Try && it.b !== null && it.c!.pos <= at.pos && at.pos < it.c!.end) add(it.b, true);
      const list = it.kind === K.Program || it.kind === K.Block ? it.list.map(s => (s.kind === K.ExportDefault ? s.a! : inner(s))) : it.kind === K.Switch ? it.list.flatMap<Node>(c => c.list.slice()) : it.kind >= K.For && it.kind <= K.ForOf && it.a !== null ? [it.a] : [];
      for (const s of list) for (const name of s.kind === K.Import ? s.list.map(spec => spec.raw).filter(each => isScript(this.path) || countOf(each, it) > 0) : valuesOf(s)) all.set(name, s.kind === K.FuncDecl || s.kind === K.ClassDecl || (s.kind === K.Var && s.op !== T.Const && s.op !== T.Using));
    }
    for (const name of ["require", "__dirname", "__filename"]) if (within !== null && !all.has(name)) all.set(name, false);
    for (const [name, isVariable] of all) {
      if (name === "" || name === "this" || name.startsWith("%") || (within !== null && !own.includes(name) && !mayMean(within, name, false))) continue;
      const mayChange = own.includes(name) || (isVariable && (within === null || writesTo(name, within) > 0));
      const key = JSON.stringify(name), written = name === "arguments" ? key + ": _0" : "get " + key + "() { return _0; }" + (mayChange ? ", set " + key + "(value: any) { _1 = value; }" : "");
      made.list.push(...statement("({ " + written + " });", [named(name, at), named(name, at)], at).a!.list.slice());
    }
    return made;
  }

  private partsToHandOver(src: string): Part[] {
    const { plan, program, path } = this, strict: i32[] = [], rounds = new Map<Part, int>(), isLax = this.isWrapped && !isStrict(program);
    if (isLax) strictIn(program, strict);
    const parts = new Parts(program, src, !isScript(path), !plan.isSet("useDefineForClassFields", "false"), path === plan.main, pos => isLax && !strict.some((from, i) => i % 2 === 0 && from <= pos && pos < strict[i + 1]));
    const step = getenv("DOUGH_UNTYPED") === "2" ? Number(getenv("DOUGH_HAND_OVER") ?? 0) | 0 : 0, tried: [i32, int][] = [];
    for (let pos = step; step > 0 && pos < src.length; pos += step) tried.push([pos, 0]);
    for (const [pos, round] of plan.refused.get(path)?.slice() ?? []) tried.push([pos, round]);
    for (const [pos, round] of tried) {
      const before = [...rounds.keys()].find(it => it.holds(pos));
      if (before !== undefined && rounds.get(before) === round) continue;
      const part = parts.around(pos).find(it => before === undefined || it.way.length < before.way.length);
      if (part === undefined) plan.beyond.add(path + ":" + pos);
      for (const it of [...rounds.keys()]) if (part?.holds(it.node.pos) === true) rounds.delete(it);
      if (part !== undefined) rounds.set(part, round);
    }
    return [...rounds.keys()];
  }

  private readonly handedOver = new Set<string>();

  private handOver(part: Part, printed: Printed | null): void {
    const { node, way } = part, above = way.at(-2)!, names = new Set<string>(), places: number[] = [], thunks = new Map<string, Node>(), evaluates = counts(node, "eval");
    const isFree = !way.some(it => hides(it, "require") || (it.kind === K.Func && hoists(it.a, "require"))) && !this.program.list.some(s => valuesOf(inner(s)).includes("require")) && declarationsOf("require", node) === 0;
    let from = Infinity, to = 0;
    const look = (n: Node): Node => {
      if (n.kind >= K.TypeAlias) return n;
      const spec = n.kind === K.ImportCall ? n.a : n.kind === K.Call && n.list.length === 1 && isFree && pathOf(n.a) === "require" ? n.list[0] : null, place = n.kind === K.Func || n.kind === K.Class ? printed?.placeOf(n.pos, n.end) : undefined;
      if (spec?.kind === K.Str) return thunks.set((n.kind === K.Call ? "%require " : "%import ") + spec!.str, statement("(() => _0);", [copyOf(n)], n).a!), new Node(K.Null, n.pos);
      if (n.kind === K.ImportCall) thunks.set("%import", statement("((it: any) => import(it));", [], n).a!);
      if (n.kind === K.Dot && n.a!.kind === K.ImportMeta) return thunks.set("%meta " + n.str, statement("(() => _0);", [copyOf(n)], n).a!), new Node(K.Null, n.pos);
      if (n.kind === K.ImportMeta) thunks.set("%meta", statement("(() => _0);", [copyOf(n)], n).a!);
      if (place !== undefined) places.push(n.pos + part.shift, place[0], place[1]), (from = Math.min(from, place[0])), (to = Math.max(to, place[1]));
      if (n.kind === K.Ident || n.kind === K.Dot || (n.kind === K.Str && n.str.length < 40 && !n.str.includes(" "))) this.handedOver.add(n.str);
      each(n, look);
      return n;
    };
    const hoisted = (n: Node): void => void (n.kind === K.Var && (n.op === T.Var || n === node) ? declaredNames(n, names) : n.kind > K.Param && n.kind < K.TypeAlias && partsOf(n).forEach(hoisted));
    if (look(node) !== node) node.list.length = 0, (node.a = node.b = null), (node.kind = K.Null);
    hoisted(node);
    const outer = this.seenFrom(way.slice(0, -1), node, evaluates ? null : node, [...names]), maybe = (kind: K, written: string): Node => statement(hasFree(node, kind) || (evaluates && kind === K.This) ? written : "void 0;", [], node).a!;
    for (const [key, thunk] of thunks) outer.list.push(statement("({ " + JSON.stringify(key) + ": _0 });", [thunk], node).a!.list[0]);
    const target = maybe(K.NewTarget, "void 0;"), shown = places.map((it, i) => (i % 3 === 0 ? it : it - from)).join();
    if (hasFree(node, K.NewTarget)) (target.kind = K.NewTarget), (target.a = null);
    const args = [text(this.place + ":" + node.pos, node), outer, maybe(K.This, "this;"), target, text(part.text, node), statement(String(part.how) + ";", [], node).a!, text(part.name, node), text(to > 0 ? printed!.text.slice(from | 0, to | 0) : "", node), text(shown, node)];
    const call = this.help("evaluatePart", args, node);
    node.more().targs.length = node.more().list2.length = 0;
    if (node.kind < K.Program) return takeOver(node, call);
    const isExported = above.kind === K.ExportDecl || above.kind === K.ExportDefault, whole = isExported ? above : node, holder = way.at(isExported ? -3 : -2)!, run = statement("void _0;", [call], node);
    if ((part.how & How.Statement) !== 0) {
      if (names.size === 0) return takeOver(node, run);
      const declared = statement((node.kind === K.Var && node.op !== T.Var ? "let " : "var ") + [...names].map((_, i) => "_" + i + ": any").join() + ";", [...names].map(name => named(name, node)), node);
      if (node.kind !== K.Var || !holder.list.includes(whole)) return takeOver(node, statement("{ _0; _1; }", [declared, run], node));
      holder.list.splice(holder.list.indexOf(whole) + 1, 0, run);
      return takeOver(node, declared);
    }
    const name = node.a!.str, isClass = node.kind === K.ClassDecl, isSignature = (s: Node): boolean => s.kind === K.FuncDecl && s.a!.str === name && s.a!.a === null;
    takeOver(node, statement((isClass ? "let" : "var") + " _0: any = _1;", [named(name, node), call], node));
    if (above.kind === K.ExportDefault) takeOver(above, node), holder.list.push(parseModule("export { " + name + " as default };", true).list[0]);
    if (isClass && !isScript(this.path)) holder.list.push(...asTypes([name], above.kind === K.ExportDecl));
    if (isClass) return;
    for (const s of holder.list.filter(it => it === whole || isSignature(it) || (it.kind >= K.ExportDefault && it.kind <= K.ExportDecl && isSignature(it.a!)))) holder.list.splice(holder.list.indexOf(s), 1);
    holder.list.splice(firstPlace(holder), 0, whole);
  }

  private makesFunctions(): boolean {
    const isMaker = (e: Node | null): boolean => {
      const n = e === null ? this.program : bare(e), of = n.kind === K.Dot ? bare(n.a!) : n;
      if (n.kind === K.Seq || n.kind === K.Logical || n.kind === K.Cond) return partsOf(n).some(isMaker);
      if (n.kind !== K.Dot) return n.kind === K.Ident && n.str === "Function" && !this.declared.has(n.str);
      if (n.str === "constructor") return [of, ...of.list.map(bare)].some(it => it.kind === K.Func);
      return (n.str === "Function" || n.str === "eval") && (["globalThis", "global", "window", "self"].includes(pathOf(of)) || (n.str === "Function" && isScript(this.path)));
    };
    const names = new Set<string>(), used = new Set<string>(), handsUp = (n: Node): boolean => (n.kind === K.Call && n.a!.kind === K.Super && n.list.length > 0) || partsOf(n).some(handsUp);
    const look = (n: Node): boolean => {
      if (n.kind >= K.TypeAlias && n.kind !== K.Namespace) return false;
      const f = n.kind === K.Call || n.kind === K.New || (n.kind === K.Class && !n.list.some(m => m.has(F.Ctor) && !handsUp(m))) ? n.a : null, isAside = f?.kind === K.Dot && ["apply", "call", "bind"].includes(f!.str);
      const wanted = f === null ? [] : [isAside ? f!.a! : f, ...(pathOf(f).startsWith("Reflect.") || isAside ? n.list.slice() : [])];
      for (const it of wanted) used.add(pathOf(bare(it)));
      if ((n.kind === K.Decl || n.kind === K.Assign) && isMaker(n.b)) names.add(pathOf(n.a));
      return partsOf(n).filter(look).length > 0 || wanted.some(isMaker);
    };
    return look(this.program) || [...names].some(name => used.has(name) || isPassedOn(this.program, name) || name.includes("."));
  }

  /** What texts name may be asked for by code that is made of them. */
  private namesInTexts(): string {
    const all = new Set<string>(), isPart = (c: string): boolean => c === "_" || (c >= "0" && c <= "9") || (c >= "a" && c <= "z") || (c >= "A" && c <= "Z");
    const look = (n: Node): void => {
      const it = n.kind === K.Str || n.kind === K.Quasi ? " " + n.str + " " : "";
      for (let i = 1, from = 1; i < it.length; i++) {
        if (isPart(it[i])) continue;
        if (from < i && (it[from - 1] === "." || it[i] === "(" || (it[i] === "." && isPart(it[i + 1])) || ["typeof ", "new ", "instanceof ", "extends "].some(word => it.slice(0, from).endsWith(word)))) all.add(it.slice(from, i));
        from = i + 1;
      }
      if (n.kind < K.TypeAlias || n.kind === K.Namespace) partsOf(n).forEach(look);
    };
    look(this.program);
    return [...all, ...this.handedOver].join(" ");
  }

  /** Under `with` the objects are asked for a name first. `way`: from the outermost `with` down to `n` */
  private withoutWith(n: Node, way: Node[]): Node {
    if (n.kind >= K.TypeAlias) return n;
    if (n.kind === K.With) {
      const names = new Set<string>(), subject = this.help("subject", [this.withoutWith(n.a!, way)], n.a!), made = statement("{ const _0: any = _1; _2; }", [named(UNDER + n.pos, n), subject, this.withoutWith(withoutVars(n.d!, names), [...way, n])], n);
      for (const name of names) made.list.unshift(statement("var _0: any;", [named(name, n)], n));
      return made;
    }
    if (way.length === 0) return each(n, part => this.withoutWith(part, way)), n;
    const isAbout = n.kind === K.Unary && (n.op === T.Typeof || n.op === T.Delete) && n.a!.kind === K.Ident, name = isAbout ? n.a!.str : n.str, above = way.at(-1)!;
    if (n.kind !== K.Ident && !isAbout) {
      if (n.kind === K.Prop && n.has(F.Shorthand)) (n.flags &= ~F.Shorthand), (n.a = text(n.a!.str, n.a!));
      if ((n.kind === K.Assign || n.kind === K.AssignPat) && n.a!.kind === K.Ident && (n.b!.kind === K.Func || n.b!.kind === K.Class) && n.b!.str === "") n.b!.raw = SURELY + n.a!.str;
      return each(n, part => (isKeyOf(n, part) ? part : this.withoutWith(part, [...way, n]))), n;
    }
    const isBoundBy = (it: Node, part: Node): boolean => (it.kind === K.Try ? part !== it.a && part !== it.d && hides(it, name) : hides(it, name) || (it.kind === K.Switch && it.list.some(c => hides(c, name))) || (it.kind === K.Func && (hoists(it.a, name) || (name === "arguments" && !it.has(F.Arrow)))));
    const objects = statement("([]);", [], n).a!, it = (): Node => named(name, n), ask = (how: string, written: string, ...more: Node[]): Node => this.help(how, [text(name, n), objects, statement(written, [it(), it()], n).a!, ...more], n);
    for (let i = way.length - 1; i >= 0 && !name.startsWith("%") && !isBoundBy(way[i], way.at(i + 1) ?? n); i--) if (way[i].kind === K.With) objects.list.push(named(UNDER + way[i].pos, n));
    if (objects.list.length === 0) return n;
    if (isAbout) return n.op === T.Delete ? this.help("deleteUnder", [text(name, n), objects, statement("(() => _0);", [n], n).a!], n) : ((n.a = ask("readUnder", '(() => (typeof _0 === "undefined" ? void 0 : _1));')), n);
    const isTarget = above.a === n ? [K.Assign, K.Update, K.ForIn, K.ForOf, K.AssignPat, K.Rest].includes(above.kind) : above.kind === K.ArrayPat || (above.kind === K.Prop && way.at(-2)?.kind === K.ObjectPat);
    if (isTarget) return statement("_0.value;", [ask("placeUnder", "(() => _0);", statement("((value: any) => (_0 = value));", [it()], n).a!)], n).a!;
    return ask(above.a === n && (above.kind === K.Call || above.kind === K.Tagged) ? "boundUnder" : "readUnder", "(() => _0);");
  }

  run(src: string, printed: () => Printed | null): void {
    const { program } = this, own = new Set<string>();
    withoutMadeRequire(program);
    for (const part of src === "" ? [] : this.partsToHandOver(src)) this.handOver(part, printed());
    withUsualNames(program);
    const { plan } = this, assigns = plan.isSet("useDefineForClassFields", "false");
    if (!isScript(this.path) && (plan.hasOldDecorators || assigns)) new OldClasses(program, plan.hasOldDecorators, plan.isSet("emitDecoratorMetadata", "true"), assigns, (name, args, at) => this.help(name, args, at)).run();
    if (withoutTexts(program, this.isWrapped && !isStrict(program))) program.flags |= HAD_TEXTS;
    allDeclared(program, this.declared);
    for (const s of program.list) {
      if (s.kind === K.Import || s.kind === K.ExportAll || (s.kind === K.ExportNamed && s.has(F.From))) s.str = this.plan.ask(this.path, s.str, false) || s.str;
      for (const name of s.kind === K.Import ? s.list.map(spec => spec.raw) : valuesOf(inner(s))) own.add(name);
      for (const d of s.kind === K.Var ? s.list : []) if (d.a!.kind === K.Ident && d.b !== null && this.isHere(d.b)) this.here.add(d.a!.str);
    }
    if (this.isWrapped && !own.has("arguments")) withoutArguments(program);
    if (this.isWrapped && writesTo("exports", program) > 0) withExportsForThis(program);
    if (!this.declared.has("eval") && !own.has("eval") && counts(program, "eval")) {
      const strict: i32[] = [];
      strictIn(program, strict);
      this.withoutEval(program, [], strict);
    }
    if (this.makesFunctions()) program.list.splice(firstPlace(program), 0, statement("void _0;", [named(HELP + "evaluate", program)], program)), this.helpers.add("evaluate");
    plan.interprets ||= this.helpers.has("evaluate") || this.helpers.has("evaluateHere") || this.helpers.has("evaluatePart") || asksForVm(program);
    const spelled = plan.interprets ? this.namesInTexts() : "", root = rootIn(program);
    if (spelled !== "" && root !== "undefined") program.list.splice(firstPlace(program), 0, statement('void [_0, _1.split(" ")];', [named(root, program), text(spelled, program)], program));
    this.visit(program, !own.has("require"));
    if (this.isWrapped) this.withoutWith(program, []);
    if (this.isWrapped && this.place !== "" && !own.has("module") && takesWhole(program, program)) program.list.splice(firstPlace(program), 0, statement("void _0;", [this.help("fill", [named("module", program), text(this.place, program), this.asker(program)], program)], program));
    if (this.asks || this.fetches) this.seen.add(dirname(this.path)), this.gather(program, program);
    if (this.asksFreely) for (const name of ["assert", "events", "fs", "fs/promises", "os", "path", "url", "util"]) this.names.set(name, name);
    this.asks ||= this.asksFreely;
    plan.loads ||= this.asksFreely;
    plan.interprets ||= this.asksFreely;
    const added = [...(this.asks ? [this.table(ASK, true)] : []), ...(this.fetches ? [this.table(FETCH, false)] : [])];
    for (const s of added) program.list.splice(firstPlace(program), 0, s);
    for (const name of this.helpers) program.list.splice(firstPlace(program), 0, imported(name, HELP + name, this.library + (["decorate", "param", "metadata"].includes(name) ? "old-decorators.ts" : name === "subject" || name.endsWith("Under") ? "under-with.ts" : name.startsWith("evaluate") ? "interpreter.ts" : name.startsWith("late") ? "loader-late.ts" : "loader.ts"), program)), (program.list[firstPlace(program) - 1].num = IS_HELP);
  }
}

/** `Function` and `eval`, where the text that they get is written out. It tells whether there has been any. */
export function withoutTexts(program: Node, isLax: boolean): boolean {
  if (countOf("Function", program) + countOf("eval", program) === 0) return false;
  const declared = new Set<string>(), strict: i32[] = [], isLaxAt = (pos: i32): boolean => isLax && !strict.some((from, i) => i % 2 === 0 && from <= pos && pos < strict[i + 1]);
  if (isLax) strictIn(program, strict);
  let has = false;
  allDeclared(program, declared);
  for (const s of program.list) for (const spec of s.kind === K.Import ? s.list : []) declared.add(spec.raw);
  const move = (n: Node, at: Node): Node => {
    [n.pos, n.end] = [at.pos, at.end];
    each(n, part => move(part, at));
    return n;
  };
  const any = (n: Node, fits: (part: Node) => boolean): boolean => fits(n) || partsOf(n).some(part => any(part, fits));
  const read = (code: string, seesAll: boolean, at: Node): Node | null => {
    try {
      const all = parse(new Text(code, 0)), made = all.list.length === 1 && all.list[0].kind === K.Expr ? all.list[0].a! : null;
      if (made === null || (!seesAll && [...declared, ...AROUND].some(name => uses(made, name)))) return null;
      const writes = (n: Node): boolean => n.kind === K.Assign || n.kind === K.Update || (n.kind === K.Unary && n.op === T.Delete);
      return code.includes("$$") || (!isLaxAt(at.pos) && !seesAll && any(made, writes)) ? null : move(made, at);
    } catch (e) {
      if (!(e instanceof SyntaxErr)) throw e;
      return null;
    }
  };
  const atTop = (n: Node): Node => (n.kind === K.This ? named("globalThis", n) : (n.kind !== K.Class && (n.kind !== K.Func || n.has(F.Arrow)) && each(n, atTop), n));
  const visit = (n: Node): Node => {
    if (n.kind >= K.TypeAlias && n.kind !== K.Namespace) return n;
    each(n, visit);
    const f = n.kind === K.Call || n.kind === K.New ? bare(n.a!) : null, texts = f === null ? [] : n.list.map(literalIn), isAside = f?.kind === K.Seq && f!.list.length === 2 && (f!.list[0].kind === K.Num || f!.list[0].a?.kind === K.Num);
    const name = pathOf(isAside ? f!.list[1] : f);
    if ((name !== "Function" && name !== "eval") || declared.has(name) || texts.includes(null) || (name === "eval" && (n.kind !== K.Call || texts.length !== 1))) return n;
    const made = name === "eval" ? read(texts[0]!, !isAside, n) : read("(function (" + texts.slice(0, -1).join() + "\n) {\n" + (texts.at(-1) ?? "") + "\n})", false, n);
    if (made === null || (isAside && declared.has("globalThis"))) return n;
    has = true;
    if (name === "eval" && !isAside) return made;
    if (!isLaxAt(n.pos)) withObjectForThis(made, rootIn(program));
    if (name === "eval") return atTop(made);
    made.raw = SURELY + "anonymous";
    return statement("(_0 as any);", [made], n).a!;
  };
  visit(program);
  return has;
}

/** What cannot be compiled traps when it is reached: the statement at `pos`, or else the function. It tells whether there is such a place. `isPutOff`: all of the file is in a function */
export function giveUp(program: Node, pos: i32, why: string, isWhole: boolean, isPutOff: boolean): boolean {
  const way = wayTo(program, pos), trap = (at: Node): Node => statement("$$gaveUp(_0);", [text(why, at)], at);
  const inside = way.findLastIndex(n => n.kind === K.Func), f = inside < 0 ? null : way[inside], isStatement = (n: Node): boolean => n.kind > K.Program && n.kind <= K.With && ![K.Decl, K.Case, K.Block, K.FuncDecl].includes(n.kind);
  const isHead = (i: int): boolean => way[i].kind === K.Var && way[i - 1].kind >= K.For && way[i - 1].kind <= K.ForOf && way[i - 1].a === way[i], at = way.findLastIndex((n, i) => i > inside && isStatement(n) && !isHead(i));
  if (f === null && (!isPutOff || isWhole || at < 0)) return false;
  if (f !== null && (isWhole || at < 0)) {
    for (const [i, p] of f.list.entries()) (p.a = p.a!.kind === K.Ident ? p.a : named("%given" + i, p)), (p.b = p.b === null ? null : statement("void 0;", [], p).a);
    f.a = f.has(F.ExprBody) ? trap(f).a : statement("{ _0; }", [trap(f)], f);
    return true;
  }
  const s = way[at], d = s.kind === K.Var ? way.at(at + 1) : undefined, names = new Set<string>(), hoisted = (n: Node): void => void (n.kind === K.Var && n.op === T.Var ? declaredNames(n, names) : n.kind !== K.Func && partsOf(n).forEach(hoisted));
  if (d?.a!.kind === K.Ident) return (d!.b = trap(d!).a), true;
  if (s.kind === K.ClassDecl) return takeOver(s, statement("let _0: any = _1;", [named(s.a!.str, s), trap(s).a!], s)), true;
  s.kind === K.Var ? declaredNames(s, names) : hoisted(s);
  const made = statement((s.kind === K.Var && s.op !== T.Var ? "let " : "var ") + ["_0", ...[...names].map((_, i) => "_" + (i + 2))].map((hole, i) => hole + (i === 0 ? ": any = _1" : ": any")).join() + ";", [named("%gone" + s.pos, s), trap(s).a!, ...[...names].map(name => named(name, s))], s);
  takeOver(s, names.size === 0 ? trap(s) : made);
  return true;
}

function hoists(n: Node | null, name: string): boolean {
  if (n === null || n.kind === K.Func || n.kind >= K.TypeAlias) return false;
  return (n.kind === K.Var && n.op === T.Var && valuesOf(n).includes(name)) || partsOf(n).some(part => hoists(part, name));
}

/** Of a function or a file: what `var` may declare again */
function variablesOf(f: Node, names: Set<string>): string[] {
  const hoisted = (s: Node): void => void (s.kind === K.Var && s.op === T.Var ? declaredNames(s, names) : s.kind > K.Param && s.kind < K.TypeAlias && partsOf(s).forEach(hoisted));
  for (const s of f.kind === K.Func ? [...f.list, ...(f.has(F.ExprBody) ? [] : f.a!.list.slice())] : f.list.slice()) s.kind === K.Param || s.kind === K.FuncDecl ? declaredNames(s, names) : hoisted(s);
  return [...names];
}

/** Those of the function that CommonJS puts around the file */
function withoutArguments(program: Node): void {
  const visit = (n: Node): Node => (pathOf(n) === "arguments" ? named(GIVEN, n) : (n.kind < K.TypeAlias && (n.kind !== K.Func || n.has(F.Arrow)) && each(n, part => (isKeyOf(n, part) ? part : visit(part))), n));
  visit(program);
  if (countOf(GIVEN, program) > 0) program.list.splice(firstPlace(program), 0, statement("var _0: any = $$arguments([_1, _2, _3, _4, _5]);", [GIVEN, ...AROUND].map(name => named(name, program)), program));
}

const OTHER_NAMES = new Map<string, string>([["sys", "util"], ["node:sys", "util"], ["abort-controller/polyfill", "abort-controller"]]);

function withUsualNames(n: Node): void {
  const asked = n.kind === K.Import || n.kind === K.ExportAll || n.kind === K.ExportNamed ? n : n.kind === K.ImportCall ? n.a : n.kind === K.Call && pathOf(n.a) === "require" ? (n.list.at(0) ?? null) : null;
  if (asked !== null) asked.str = OTHER_NAMES.get(asked.str) ?? asked.str;
  if (n.kind < K.TypeAlias || n.kind === K.Namespace) partsOf(n).forEach(withUsualNames);
}

/** As Bun writes it */
function withExportsForThis(n: Node): Node {
  if (n.kind === K.This) return named("exports", n);
  if (n.kind < K.TypeAlias && n.kind !== K.Class && (n.kind !== K.Func || n.has(F.Arrow))) each(n, withExportsForThis);
  return n;
}

/** Assignments in their place. `names`: what is then left to be declared */
function withoutVars(n: Node, names: Set<string>): Node {
  const isVar = (s: Node | null): boolean => s?.kind === K.Var && s!.op === T.Var;
  if (n.kind < K.Program || n.kind >= K.TypeAlias) return n;
  if ((n.kind === K.ForIn || n.kind === K.ForOf) && isVar(n.a)) declaredNames(n.a!, names), (n.a = n.a!.list[0].a);
  if (n.kind === K.For && isVar(n.a)) n.a = withoutVars(n.a!, names).a;
  if (!isVar(n)) return each(n, part => withoutVars(part, names)), n;
  const made = statement("void 0, void 0;", [], n);
  declaredNames(n, names);
  for (const d of n.list.filter(it => it.b !== null)) made.a!.list.push(statement("_0 = _1;", [d.a!, d.b!], d).a!);
  return made;
}

/** It wants more of `module` than `exports`. */
function takesWhole(n: Node, above: Node): boolean {
  if (n.kind >= K.TypeAlias || hides(n, "module")) return false;
  if (n.kind !== K.Ident || n.str !== "module") return partsOf(n).some(part => !isKeyOf(n, part) && takesWhole(part, n));
  const isTested = above.a === n && (above.kind === K.If || above.kind === K.Cond || (above.kind === K.Logical && above.op === T.AndAnd) || (above.kind === K.Unary && above.op !== T.Plus && above.op !== T.Minus));
  return !isTested && !(above.kind === K.Dot && above.str === "exports") && !(above.kind === K.Index && above.a === n && literalIn(above.b!) === "exports");
}

function counts(n: Node, name: string): boolean {
  if ((n.kind >= K.TypeAlias && n.kind !== K.Namespace) || hides(n, name) || (n.kind === K.Unary && n.op === T.Typeof && pathOf(n.a) === name)) return false;
  return n.kind === K.Ident ? n.str === name : partsOf(n).some(part => !isKeyOf(n, part) && counts(part, name));
}

/** What is called so around `n` */
function mayMean(n: Node, name: string, isDeclared: boolean): boolean {
  if (n.kind >= K.TypeAlias || (n.kind !== K.Try && !(isDeclared && n.str === name) && hides(n, name))) return false;
  return n.kind === K.Ident ? n.str === name : partsOf(n).some(part => !isKeyOf(n, part) && mayMean(part, name, n.kind === K.FuncDecl));
}

function text(it: string, at: Node): Node {
  const made = named(it, at);
  made.kind = K.Str;
  return made;
}

function imported(name: string, as: string, from: string, at: Node): Node {
  const made = parseModule(name === "*" ? 'import * as it from "";' : 'import { it } from "";', true).list[0];
  [made.str, made.list[0].str, made.list[0].raw] = [from, name, as];
  for (const it of [made, made.list[0]]) [it.pos, it.end] = [at.pos, at.end];
  return made;
}

function declaring(name: string, written: string, holes: Node[], at: Node): Node {
  const made = statement(written, holes, at);
  made.a!.str = name;
  return made;
}

function spaceOf(key: string, names: string[], reads: Node[], at: Node): Node {
  const made = statement("$$spaceOfFile(_0, _1, []);", [text(key, at), text(names.join("\0"), at)], at).a!;
  made.list[2].list.push(...reads.map(read => statement("(() => _0);", [read], at).a!));
  return made;
}

function firstPlace(program: Node): int {
  const at = program.list.findIndex(s => s.kind !== K.Import && !(s.kind === K.Expr && s.a!.kind === K.Str));
  return at < 0 ? program.list.length : at;
}

/** A function that gives what `import * as` names. `names`: all that the file exports, in order */
/** For files that are read when the program runs */
export function offer(program: Node, key: string, plan: Plan): void {
  const has = (name: string): Node => (program.list.some(s => s.kind === K.FuncDecl && s.a!.str === name) ? named(name, program) : statement("void 0;", [], program).a!);
  if (plan.loads) program.list.splice(firstPlace(program), 0, statement("$$offer(_0, " + plan.isCommon(key) + ", _1, _2);", [text(placeFrom(plan.main, key), program), has(LOAD), has(SPACE)], program));
}

export function addSpace(program: Node, key: string, names: string[]): void {
  program.list.splice(firstPlace(program), 0, declaring(SPACE, "function it(): any { return _0; }", [spaceOf(key, names, names.map((_, i) => named(EXPORTED + i, program)), program)], program));
}

/** On an import that has no say in the order of evaluation */
export const IS_ASIDE = 2;

/** `const { a } = await import("./a.ts")`. `isThere`: by then, and an import of that name does the same; `keyOf`: empty if it has been read at the start */
export function importInstead(program: Node, isThere: (spec: string, name: string) => boolean, keyOf: (spec: string) => string): void {
  const calls = new Set<Node>(callsForFiles(program).filter(call => call.b === null && call.str === "" && pathOf(call.a) !== LINK)), added: Node[] = [];
  const callIn = (e: Node | null): Node | null => [e === null ? null : bare(e).kind === K.Await ? bare(bare(e).a!) : bare(e)].find(it => it !== null && calls.has(it) && (it.kind === K.ImportCall) === (bare(e!).kind === K.Await)) ?? null;
  const isOwn = (name: Node | null): boolean => name?.kind === K.Ident && declarationsOf(name!.str, program) === 1;
  const arrival = (call: Node): Node => statement("$$arrival(_0);", [text(keyOf(fileAskedBy(call)!.str), call)], call).a!;
  const after = (call: Node, n: Node): Node => (call.kind === K.ImportCall ? statement("(await _0, _1);", [arrival(call), n], n).a! : n);
  const headOf = (n: Node): Node | null => {
    const call = n.kind === K.Dot && !n.has(F.Optional) ? callIn(n.a) : null;
    if (call === null || !isThere(fileAskedBy(call)!.str, "*")) return null;
    added.push(imported("*", "%file" + call.pos, fileAskedBy(call)!.str, call));
    n.a = named("%file" + call.pos, call);
    return call;
  };
  const visit = (n: Node): Node => {
    if (n.kind >= K.TypeAlias && n.kind !== K.Namespace) return n;
    if (n.kind === K.ExportDecl && n.a!.kind === K.Var) return each(n.a!, visit), n;
    const d = n.kind === K.Var && n.op === T.Const && n.list.length === 1 ? n.list[0] : null, call = callIn(d?.b ?? null), spec = call === null ? "" : fileAskedBy(call)!.str;
    const isPlain = (p: Node): boolean => p.kind === K.Prop && !p.has(F.Computed) && p.a!.kind === K.Ident && isOwn(p.b) && isThere(spec, p.a!.str);
    if (call !== null && (d!.a!.kind === K.ObjectPat ? d!.a!.list.every(isPlain) : isOwn(d!.a) && isThere(spec, "*")) && canBeImported(program, n)) {
      added.push(...(d!.a!.kind === K.Ident ? [imported("*", d!.a!.str, spec, n)] : d!.a!.list.map(p => imported(p.a!.str, p.b!.str, spec, n))));
      return statement(call.kind === K.ImportCall ? "await _0;" : ";", [arrival(call)], n);
    }
    const isChanged = n.kind === K.Assign || n.kind === K.Update || (n.kind === K.Unary && n.op === T.Delete), head = isChanged ? null : headOf(n.kind === K.Call ? n.a! : n);
    each(n, part => (isChanged && part === n.a && part.kind === K.Dot && callIn(part.a) !== null ? part : visit(part)));
    return head === null ? n : after(head, n);
  };
  if (calls.size > 0) visit(program);
  for (const s of added) (s.num = IS_ASIDE), program.list.splice(firstPlace(program), 0, s);
}

function replaced(n: Node, name: string, by: (at: Node) => Node): Node {
  if ((n.kind >= K.TypeAlias && n.kind !== K.Namespace && n.kind !== K.Enum && n.kind !== K.EnumMember) || hides(n, name)) return n;
  if (n.kind === K.Ident) return n.str === name ? by(n) : n;
  if (n.kind === K.Prop && n.has(F.Shorthand) && n.a!.str === name) (n.flags &= ~F.Shorthand), (n.a = text(name, n));
  const isCalled = (n.kind === K.Call || n.kind === K.Tagged) && bare(n.a!).kind === K.Ident && bare(n.a!).str === name;
  each(n, part => (isKeyOf(n, part) ? part : replaced(part, name, by)));
  if (isCalled) n.a = statement("(0, _0);", [n.a!], n.a!).a;
  return n;
}

function isOfTypes(s: Node, length: int): boolean {
  return s.pos >= length || isTypeOnly(s) || inner(s).has(F.Declare) || (inner(s).kind === K.Empty && inner(s).str !== "");
}

/** On an alias that takes any arguments and has any members */
export const IS_ANYTHING = 1;

export function asTypes(names: string[], isExported: boolean): Node[] {
  const all = names.map(name => parseModule((isExported ? "export " : "") + "type " + name + " = any;", true).list[0]);
  for (const s of all) inner(s).num = IS_ANYTHING;
  return all;
}

/** What is called so need not be of the class that the library has for programs with types. */
export function withoutTypesOfNode(program: Node): void {
  for (const s of program.list.filter(it => it.kind === K.Import && it.num !== IS_HELP && isOfBun(it.str) && it.list.length > 0)) {
    const types = s.list.filter(spec => s.has(F.TypeOnly) || spec.has(F.TypeOnly) || (countOf(spec.raw, program) === 0 && !isPassedOn(program, spec.raw)));
    for (const spec of types) s.list.splice(s.list.indexOf(spec), 1);
    if (s.list.length === 0) program.list.splice(program.list.indexOf(s), 1);
    program.list.push(...asTypes(types.map(spec => spec.raw), false));
  }
}

/** Its statements run when it is first asked for. `length`: of what has been written; `more`: what comes through `export *`, and from where */
export function putOff(program: Node, key: string, length: int, plan: Plan, more: Gc<string[]>[]): void {
  const waits = plan.waits(key), isLate = (spec: string): boolean => plan.asksLate(key, spec);
  const all = program.list.splice(0), body: Node[] = [], links: Node[] = [], hoisted: Node[] = [], names: string[] = [], reads = new Map<string, Node>(), brought: Gc<string[]>[] = [];
  const whole = new Node(K.Program, program.pos), linked = new Map<string, string>();
  whole.list.push(...all);
  const link = (s: Node, spec: string): string => {
    if (linked.has(spec)) return linked.get(spec)!;
    linked.set(spec, "%linked" + linked.size);
    links.push(statement("const _0: any = _1(_2);", [named(linked.get(spec)!, s), named(LINK, s), text(spec, s)], s));
    return linked.get(spec)!;
  };
  const member = (of: string, name: string, at: Node): Node => (name === "*" ? named(of, at) : statement("_0[_1];", [named(of, at), text(name, at)], at).a!);
  const passOn = (as: string, name: string, s: Node, spec: string): void => {
    if (isOwnFile(spec) && isLate(spec)) return void reads.set(as, member(link(s, spec), name, s));
    hoisted.push(imported(name, EXPORTED + hoisted.length, spec, s));
    reads.set(as, named(hoisted.at(-1)!.list[0].raw, s));
  };
  for (const s of all) {
    const isFrom = s.kind === K.Import || s.kind === K.ExportAll || (s.kind === K.ExportNamed && s.has(F.From)), waitsFor = isFrom && isOwnFile(s.str) && !isRaw(s) && isLate(s.str) && isHeeded(whole, s);
    if (waitsFor) link(s, s.str);
    if (isOfTypes(s, length) || (s.kind === K.Import && !waitsFor)) program.list.push(s);
    else if (s.kind === K.Import) for (const spec of s.list) brought.push([spec.raw, spec.str, linked.get(s.str)!, spec.has(F.TypeOnly) ? "" : "+"]);
    else if (s.kind === K.ExportAll) s.has(F.Shorthand) ? passOn(s.raw, "*", s, s.str) : 0;
    else if (s.kind === K.ExportNamed) for (const spec of s.list.filter(it => !it.has(F.TypeOnly))) s.has(F.From) ? passOn(spec.raw, spec.str, s, s.str) : reads.set(spec.raw, named(spec.str, s));
    else if (s.kind !== K.ExportDefault) {
      body.push(inner(s));
      for (const name of s.kind === K.ExportDecl ? valuesOf(s.a!) : []) reads.set(name, named(name, s));
    } else body.push(s.a!), reads.set("default", named(s.a!.a!.str, s));
  }
  for (const [name, spec] of more) passOn(name, name, program, spec);
  const values = new Set<string>([...body.flatMap<string>(valuesOf), ...brought.map(it => it[0]), ...program.list.filter(s => s.kind === K.Import).flatMap<string>(s => s.list.map(spec => spec.raw))]);
  for (const [name, read] of reads) if (read.kind !== K.Ident || read.str.startsWith("%") || values.has(read.str)) names.push(name);
  names.sort();
  const sooner = plan.commonsBelow(key).map(path => statement("_0(_1);", [named(LINK, program), text(path, program)], program));
  const block = new Node(K.Seq, program.pos), marks = body.filter(s => s.kind === K.Expr && s.a!.kind === K.Str);
  block.list.push(statement("void _0;", [spaceOf(key, names, names.map(name => reads.get(name)!), program)], program), ...sooner, ...links);
  if (waits) block.list.push(waitingFor(key, plan.about(key).waits, [...linked.keys()].map(spec => plan.find(key, spec)), program));
  block.list.push(...body.filter(s => !marks.includes(s)));
  if (waits) block.list.push(statement("$$ended(_0);", [text(key, program)], program));
  for (const [local, name, of, isReal] of brought) if (isReal !== "") replaced(block, local, at => member(of, name, at));
  const load = declaring(LOAD, waits ? "function it(): any { return $$evaluatedLater(_0, async () => {}); }" : "function it(): any { return $$evaluated(_0, () => {}); }", [text(key, program)], program);
  load.a!.a!.list[0].a!.list[1].a!.list.push(...block.list.splice(0));
  const known = new Set<string>(program.list.map(s => inner(s).str)), both = all.filter(s => [K.ClassDecl, K.Enum].includes(inner(s).kind) && isValue(inner(s)));
  const types = [...both.flatMap<Node>(s => asTypes(valuesOf(inner(s)).filter(name => !known.has(name)), s.kind === K.ExportDecl)), ...asTypes(brought.map(it => it[0]), false)];
  if (plan.held.has(key)) program.list.splice(firstPlace(program), 0, statement("_0();", [named(LOAD, program)], program));
  for (const s of [load, ...hoisted, ...types]) program.list.splice(s.kind === K.Import ? 0 : firstPlace(program), 0, s);
}

function waitingFor(key: string, waits: boolean, files: string[], at: Node): Node {
  return statement("if ($$mustWait(_0, " + waits + ", _1)) await $$turnOf(_2), $$mustBeWhole(_3);", [text(key, at), text(files.join("\0"), at), text(key, at), text(key, at)], at);
}

/** The main file waits for those that wait. */
export function linkAtTop(program: Node, key: string, plan: Plan): void {
  const all = program.list.filter(s => s.kind === K.Import && plan.held.has(plan.find(key, s.str)) && isHeeded(program, s)), first: Node[] = [];
  for (const [i, s] of all.entries()) {
    const specs = s.list.splice(0), of = "%linked" + i;
    first.push(statement("const _0: any = _1(_2);", [named(of, s), named(LINK, s), text(s.str, s)], s), ...asTypes(specs.map(spec => spec.raw), false));
    for (const spec of specs.filter(it => !it.has(F.TypeOnly))) replaced(program, spec.raw, at => (spec.str === "*" ? named(of, at) : statement("_0[_1];", [named(of, at), text(spec.str, at)], at).a!));
  }
  first.push(waitingFor(key, true, all.map(s => plan.find(key, s.str)), program));
  for (const s of first.reverse()) program.list.splice(firstPlace(program), 0, s);
}

export function wrapCommon(program: Node, key: string, length: int, plan: Plan): void {
  const fill = program.list.find(s => s.kind === K.Expr && s.a!.kind === K.Unary && pathOf(s.a!.a!.a) === HELP + "fill");
  for (const set of [plan.required, plan.imported, new Set<string>(plan.below(plan.main))]) fill?.a!.a!.list.push(statement(String(set.has(key)) + ";", [], program).a!);
  const all = program.list.splice(0), stays = (s: Node): boolean => isOfTypes(s, length) || s.kind === K.Import;
  const load = declaring(LOAD, "function it(): any { return $$required(_0, function (this: any, _1: any, _2: any) {}); }", [text(key, program), named("exports", program), named("module", program)], program);
  load.a!.a!.list[0].a!.list[1].a!.list.push(...all.filter(s => !stays(s)));
  program.list.push(...all.filter(stays));
  const space = declaring(SPACE, "function it(): any { return $$spaceOfCommon(_0, _1(), " + (plan.resolver.typeAround(key) !== "module") + "); }", [text(key, program), named(LOAD, program)], program);
  const types = asTypes(all.filter(s => s.kind === K.ClassDecl || s.kind === K.Enum).flatMap<string>(valuesOf), false);
  for (const s of [load, space, ...types]) program.list.splice(firstPlace(program), 0, s);
}

function exporting(names: string[], from: string): string {
  return names.map((name, i) => "const value" + i + ": any = " + from + "[" + JSON.stringify(name) + "]; type value" + i + " = any; export { value" + i + " as " + JSON.stringify(name) + " };").join("");
}

/** What stands between an import and a file of CommonJS */
export function textOfBridge(path: string, names: string[]): string {
  return "const all: any = link(" + JSON.stringify(path) + "); export { all as " + JSON.stringify(ALL) + " };" + exporting(names, "all") + "settle();";
}

export function textOfData(json: string): string {
  const keys = new Set<string>();
  let depth = 0, isKey = false;
  for (let i = 0; i < json.length; i++) {
    const c = json[i], from = i + 1;
    if (c === "{" || c === "[") isKey = depth++ === 0 && c === "{";
    else if (c === "}" || c === "]") depth--;
    else if (c === ",") isKey = depth === 1 && keys.size > 0;
    if (c !== '"') continue;
    for (i++; i < json.length && json[i] !== '"'; i++) if (json[i] === "\\") i++;
    if (isKey) keys.add(json.slice(from, i));
    isKey = false;
  }
  return 'const text: string = ""; const all: any = JSON.parse(text); export { all as default };' + exporting([...keys].filter(key => key !== "default" && !key.includes("\\")), "all");
}

/** The names that are only asked for a member, or get another name */
export function headsIn(n: Node, into: Set<Node>): void {
  const isChanged = n.kind === K.Assign || n.kind === K.Update || (n.kind === K.Unary && n.op === T.Delete);
  if (n.kind === K.Dot && !n.has(F.Optional)) into.add(n.a!);
  if (n.kind < K.TypeAlias || n.kind === K.Namespace) for (const part of partsOf(n)) headsIn(part, into);
  if (isChanged && bare(n.a!).kind === K.Dot) into.delete(bare(n.a!).a!);
}
