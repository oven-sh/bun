"use dough";
import { asciiLower, EMPTY, fixed, getenv } from "dough";
import { isSwitchedOn } from "../../bun/sys/switches.ts";
import { post, soon, Task } from "../../bun/net/poller.ts";
import { K, Node, SyntaxErr, T } from "../../compiler/ast.ts";
import { eachName, isTypeOnly, parse as parseModule, parseBody } from "../../compiler/parser.ts";
import { JsxOptions, Syntax } from "../../compiler/text.ts";
import { parseDecodedJSON, parseJSON } from "../builtins/json-quick.ts";
import * as E from "../index.ts";
import { FuncInfo, JSObject, Module, P, realm, Role, Scope, Source } from "../index.ts";
import wasiRunner from "./js/wasi-runner.js" with { type: "text" };
import type { JS } from "../index.ts";
import { Attribute } from "../web/dom-exception.ts";
import { asksWhetherRun, importReady, looksForModule, noteParsed, readReady, requireReady } from "./ahead.ts";
import { builtin, expectCompilerOfC, failToRun, failToStart, lineOfProgram, loadFileOfC } from "./builtins.ts";
import { Complaint } from "./c-files.ts";
import { carried } from "./carried.ts";
import { BuiltinLoader, changed, CommonModule, evaluateImported, imported, loaderOfExtension, requireAt } from "./commonjs.ts";
import { admits, compiled, databasesAtStart, formOf, hasValuesAtOnce, isBound, isHidden, isLinked, isOtherwise, isSingle, tellOfLoading, unitAt, withoutUnit } from "./compiled.ts";
import type { Unit } from "./compiled.ts";
import { codeOfBundle, consultCache, isCaching, noteInCache, takeCodeOfBundle, tellOfCode } from "./compile-cache.ts";
import { inRealm } from "./contexts.ts";
import { aboutShelved, sameDirectory } from "./facts.ts";
import { parseData } from "./formats.ts";
import { home, Space, testFile } from "./graphs.ts";
import { admit, settleGuests } from "./guests.ts";
import { afterJobs, hasTicksOrJobs } from "./loop.ts";
import { quietly, utf8, variable } from "./net/shared.ts";
import { isURL, keyOfBuiltin, nameOfBuiltin, Options, optionsFor, optionsIn, packageType, readText, realPath, resolve, resolveAhead } from "./resolve.ts";
import { differsFromProgram, isGarbled, readSource, started, withoutQuery } from "./resolve.ts";
import { hooks } from "./diagnostics.ts";
import { urlOf } from "./import-meta.ts";
import { Asker, askPlugins, deferring, givenTexts, helper, MAIN, moreExtensions, plugins } from "./resolving.ts";
import { resolveFor, resolveImport, resolvePlainly } from "./resolving.ts";
import { forgetResolutions, mocking, virtualKey } from "./resolving.ts";
import { dirname, expose, extensionOf, integer, join, text, typeError } from "./system.ts";
import { eachGlobal, former, withGlobal } from "./renewal.ts";
import { translated } from "./translated.ts";
import { isIdContinue } from "../../compiler/unicode.ts";
import { codeByBun, givenCodeByBun, isAllByBun, loaderSetFor, transpiled, valueByBun, Written } from "./transpiling.ts";

const PARAMETERS = ["exports", "require", "module", "__filename", "__dirname"];

/** What modules have of what CommonJS gives its functions. */
function newSurroundings(outer: Scope | null): Scope {
  const info = new E.ScopeInfo(E.ScopeKind.Block);
  for (const name of PARAMETERS) {
    info.names.push(E.keyOfString(name === "module" || name === "exports" ? "%" + name : name) as Atom);
    info.kinds.push(E.BindingKind.Var);
  }
  info.seal();
  return new Scope(outer ?? realm.globalScope, info, PARAMETERS.length);
}

function looksAtStacks(text: string): boolean {
  for (let at = text.indexOf(".stack"); at >= 0; at = text.indexOf(".stack", at + 6)) if (at + 6 === text.length || !isIdContinue(text.charCodeAt(at + 6))) return true;
  return text.includes("StackTrace");
}

const seenFromBeside = new Set<string>();
let roomBeside = -1;

/** By itself, or it is among the first small files after one that does. */
function isLookedAt(source: Source): boolean {
  const size = Math.max(source.length, 256), looks = looksAtStacks(source.plain);
  if (looks && roomBeside < 0) roomBeside = 16384;
  if (looks || seenFromBeside.has(source.path)) return true;
  if (size > 2048 || size > roomBeside) return false;
  roomBeside -= size;
  seenFromBeside.add(source.path);
  return true;
}

const FOR_CLASSES = ["experimentalDecorators", "emitDecoratorMetadata", "useDefineForClassFields"];
const FOR_ELEMENTS = ["jsx", "jsxFactory", "jsxFragmentFactory", "jsxImportSource"];

/** We go by the nearest tsconfig.json, as who compiles for the tiers does not know where the program has been started. */
function hasOtherOptions(source: Source, syntax: u16): boolean {
  const base = source.base;
  const startedIn = E.imaging.isOn ? null : (started.directory ??= process.cwd());
  if (!base.startsWith("/") || (base.endsWith("js") && E.isInPackage(base))) return false;
  const matter = (kind: u16, names: string[], signs: string[]): boolean => {
    const differ = (): boolean => differsFromProgram(dirname(base), startedIn ?? sameDirectory(), names);
    const show = (): boolean => signs.some(sign => source.plain.includes(sign));
    return (syntax & kind) !== 0 && (startedIn === null ? show() && differ() : differ() && show());
  };
  return matter(Syntax.TypeScript, FOR_CLASSES, ["class"]) || matter(Syntax.Jsx, FOR_ELEMENTS, ["</", "/>"]);
}

function hasGlob(source: Source): boolean {
  const text = source.plain;
  for (let at = text.indexOf("import.meta"); at >= 0; at = text.indexOf("import.meta", at + 11)) {
    const next = source.slice(at + 11, at + 75).trimStart();
    if (next.startsWith(".") && next.slice(1).trimStart().startsWith("glob")) return true;
  }
  return false;
}

const BEFORE_A_VALUE = ["return", "default", "yield", "await", "throw", "extends"];

/** Whether a call that is marked as pure may be a statement, which is left out */
function hasPureStatement(text: string): boolean {
  for (let at = text.indexOf("__PURE__"); at >= 0; at = text.indexOf("__PURE__", at + 8)) {
    const mark = text.slice(Math.max(at - 80, 0), at).trimEnd().slice(0, -1).trimEnd();
    if ((mark.endsWith("/*") || mark.endsWith("//")) && mayPrecedeStatement(mark.slice(0, -2))) return true;
  }
  return false;
}

function mayPrecedeStatement(text: string): boolean {
  const before = text.trimEnd(), line = before.lastIndexOf("\n");
  if (before === "") return true;
  const last = before[before.length - 1];
  if (!text.includes("\n", before.length)) return ";{})/".includes(last) ? !before.endsWith("${") : ["else", "do", "void", "typeof"].some(word => before.endsWith(word));
  if (line >= 0 && before.slice(line).trimStart().startsWith("//")) return mayPrecedeStatement(before.slice(0, line + 1));
  return !("=(,:?[&|<>!+-*.".includes(last) || BEFORE_A_VALUE.some(word => before.endsWith(word)));
}

/** Such as "bun:fs", which is only understood if it is spelled out */
function hasOtherNameOfBuiltin(text: string): boolean {
  for (let at = text.indexOf("bun:", 1); at >= 0; at = text.indexOf("bun:", at + 4)) {
    const quote = text[at - 1], name = text.slice(at + 4, at + 36).split(quote)[0];
    if ("\"'`".includes(quote) && keyOfBuiltin(name) === "node:" + name && keyOfBuiltin("bun:" + name) === null) return true;
  }
  return false;
}

export class Parsed {
  /** The text has the function of CommonJS around it. */
  hasWrapper = false;
  /** The wrapper is in the file. */
  isBundle = false;

  constructor(
    readonly f: FuncInfo,
    /** Null for CommonJS. */
    readonly around: Scope | null,
    /** Null for the global scope */
    readonly outer: Scope | null,
  ) {}

  get code(): E.Code {
    this.f.code.isStrict = this.f.isStrict;
    return this.f.code;
  }

  private usesOwn(name: string): boolean {
    return (this.around === null ? this.f.unit.funcs[0] : this.f).scope.vars.get(name)?.used === true;
  }

  private uses(name: string): boolean {
    if (this.around === null && this.body.list.some(s => s.kind === K.FuncDecl && s.a!.str === name)) return false;
    if (this.around === null || name === "this") return this.usesOwn(name);
    if (name === "module" || name === "exports") return name === "module" ? this.f.origin.missesModule : this.f.origin.missesExports;
    return this.f.scope.parent!.vars.get(name)?.used === true;
  }

  /** By `var`, which makes no new variable */
  private isRedeclared(name: string): boolean {
    return this.f.scope.vars.get(name)?.kind === E.BindingKind.Var && this.usesOwn(name);
  }

  private needsModule(s: Node): boolean {
    if (s.kind !== K.Import) return s.kind > K.Import && s.kind <= K.ExportDecl;
    if (isTypeOnly(s)) return false;
    if (s.list.length === 0 || !this.f.origin.isTypeScript()) return true;
    return s.list.some(spec => !spec.raw.startsWith("%") && this.usesOwn(spec.raw));
  }

  /** It imports as a module does, and exports as CommonJS does. */
  private isMixed(): boolean {
    if (this.f.origin.text.hasAwait || (!this.uses("module") && !this.uses("exports"))) return false;
    return !this.f.node.list.some(s => s.kind > K.Import && s.kind <= K.ExportDecl);
  }

  private mayOweThisToEval(): boolean {
    const file = this.f.unit.funcs[0];
    return !this.hasWrapper && file.scope.allCaptured && !file.isStrict && this.uses("this") && !PARAMETERS.some(name => this.uses(name));
  }

  private declaresParameter(): boolean {
    let does = false;
    for (const s of this.body.list) {
      if (s.kind === K.Var && s.op !== T.Var) eachName(s, name => void (does ||= PARAMETERS.includes(name.str)));
      else if (s.kind === K.ClassDecl) does ||= PARAMETERS.includes(E.declaredName(s.a!));
    }
    return does;
  }

  /** It has macros, or something else that is replaced or refused before it runs. */
  get isUnfinished(): boolean {
    const isMacro = (s: Node): boolean => s.a?.list.some(p => p.a!.str === "type" && p.b!.str === "macro") === true;
    const isSpecial = (s: Node): boolean => s.str === "bun:bundle" || s.str.startsWith("macro:") || isMacro(s);
    if (hasPureStatement(this.f.origin.source.plain)) return true;
    if (this.around !== null && this.f.node.list.some(s => s.kind === K.Import && isSpecial(s))) return true;
    if (this.around !== null ? this.isMixed() : this.mayOweThisToEval() || this.declaresParameter()) return true;
    const source = this.f.origin.source;
    return this.f.origin.text.hasBrokenOctal || (this.f.origin.text.hasMeta && hasGlob(source)) || hasOtherNameOfBuiltin(source.plain) || this.showsTranspiler;
  }

  /** It would be seen that it is not run as Bun prints it, and to print it is cheap. */
  private get showsTranspiler(): boolean {
    const { source, text } = this.f.origin, plain = source.plain;
    if (source.isAsWritten || source.length > 65536 || E.isInPackage(source.base) || plain.includes('"use dough"')) return false;
    return text.hasWhatIsLowered || plain.includes("import.meta.hot") || isLookedAt(source);
  }

  /** As Bun decides it. */
  private get body(): Node {
    return this.around === null ? this.f.unit.funcs[0].node.a! : this.f.node;
  }

  /** TypeScript lets imports and exports pass where they have no effect. */
  get isMisread(): boolean {
    return this.around === null && this.body.list.some(s => this.needsModule(s));
  }

  mayBeModuleIfImported(file: string): boolean {
    if (typeIfImported(file) === typeOfFile(file)) return this.around !== null;
    return this.hasWrapper ? !this.isBundle : this.shouldBeModule(typeIfImported(file));
  }

  private get needsWrapper(): boolean {
    return ["module", "exports", "this"].some(name => this.uses(name) || this.isRedeclared(name));
  }

  /** By a statement at the top, which Bun cannot find to be dead */
  get isSureToExport(): boolean {
    const isOwn = (n: Node): boolean => (n.kind === K.Dot ? isOwn(n.a!) : n.kind === K.Ident && (n.str === "exports" || n.str === "module") && this.uses(n.str));
    const first = this.body.list.find(s => s.kind === K.Throw || (s.kind === K.Expr && (s.a!.kind === K.Assign ? isOwn(s.a!.a!) : s.a!.kind === K.Call && s.a!.list.some(isOwn))));
    return first?.kind === K.Expr;
  }

  /** It has something of modules that leaves no trace, so it takes Bun's parser to tell what it is. */
  get hintsAtModule(): boolean {
    const origin = this.f.origin, plain = origin.source.plain;
    return origin.text.hasMeta || (origin.isTypeScript() && (plain.includes("import ") || plain.includes("export ")));
  }

  shouldBeModule(type: string): boolean {
    const body = this.body;
    if (isBundled(this.f.origin.source)) return !isWrapped(this.f.origin.source);
    if (this.f.origin.text.hasAwait || body.list.some(s => this.needsModule(s))) return true;
    if (this.needsWrapper) return false;
    if (type !== "") return type === "module" || body.list.some(s => s.kind === K.Import);
    const isStrict = body.list.length > 0 && body.list[0].kind === K.Expr && body.list[0].a!.str === "use strict";
    return !isStrict && !this.uses("require") && !this.uses("__filename") && !this.uses("__dirname");
  }
}

let isProduction: boolean | null = null;

export function configure(jsx: JsxOptions, options: Options): void {
  const named = (name: string, otherwise: string): string => {
    const v = options.get(name);
    return typeof v === "string" ? v : otherwise;
  };
  const mode = named("jsx", "");
  jsx.isClassic = mode === "react";
  jsx.isDevelopment = mode !== "react-jsx" && !(isProduction ??= (variable("BUN_ENV") || variable("NODE_ENV")) === "production");
  const members = (name: string): string => named(name, "").split(".").filter(part => part !== "").join(".");
  jsx.factory = members("jsxFactory") || jsx.factory;
  jsx.fragment = members("jsxFragmentFactory") || jsx.fragment;
  const source = named("jsxImportSource", jsx.importSource);
  jsx.importSource = source.startsWith(".") ? source.replaceAll("\\", "/") : source;
}

function configureFor(path: string, jsx: JsxOptions): void {
  const unit = unitAt(path);
  if (unit === null) configure(jsx, optionsFor(path));
  else unit.configure(jsx);
}

function parseAs(isModule: boolean, source: Source, syntax: u16, outer: Scope | null): Parsed {
  const origin = new E.Origin(source, isModule ? syntax | Syntax.Module : syntax);
  if ((syntax & Syntax.Jsx) !== 0) configureFor(source.path, origin.text.jsx);
  E.giveOutline(source, origin.text);
  if (isCaching()) consultCache(source.path, origin.text, isModule);
  if (!isModule) {
    const f = E.analyze(E.withSkimmers(source.path, origin.text, () => parseBody(origin.text, PARAMETERS)), Role.Script, origin, E.staticScopes(outer));
    f.unit.funcs[0].runsOnce = true;
    return new Parsed(f, null, outer);
  }
  const around = newSurroundings(outer);
  return new Parsed(E.analyze(E.withSkimmers(source.path, origin.text, () => parseModule(origin.text)), Role.Module, origin, E.staticScopes(around)), around, outer);
}

export function syntaxOf(path: string, type: string): u16 {
  const unit = unitAt(path);
  if (unit !== null) return unit.syntax;
  const e = type !== "" ? "." + type : isURL(path) ? "" : extensionOf(path);
  const jsx = e === ".tsx" || e === ".jsx" || (e === ".js" && type === "") || e === "" ? Syntax.Jsx : 0;
  if (e !== ".ts" && e !== ".tsx" && e !== ".mts" && e !== ".cts" && e !== "") return Syntax.Relaxed | jsx;
  const options = optionsFor(path);
  let syntax = Syntax.Relaxed | Syntax.TypeScript | jsx;
  if (options.get("experimentalDecorators") === true) syntax |= Syntax.OldDecorators;
  if (options.get("emitDecoratorMetadata") === true) syntax |= Syntax.OldDecorators | Syntax.Metadata;
  if (options.get("useDefineForClassFields") === false) syntax |= Syntax.AssignsFields;
  return syntax;
}

export function typeOfFile(path: string): string {
  const e = extensionOf(path);
  return e === ".mjs" || e === ".mts" ? "module" : e === ".cjs" || e === ".cts" ? "commonjs" : e === ".js" || e === ".ts" ? packageType(path) : "";
}

/** Where Bun reads a file on another thread it does not look at the extension. */
function goesByPackage(path: string): boolean {
  return path !== program.path && !isURL(path) && !isCaching();
}

function typeIfImported(path: string): string {
  return goesByPackage(path) ? packageType(path) : typeOfFile(path);
}

function looksLikeModule(s: string): boolean {
  if (s.startsWith("import ") || s.startsWith("export ")) return true;
  return s.startsWith('"use strict"') ? false : !s.includes("require(") && !s.includes("exports");
}

function looksLikeCommonJS(s: string): boolean {
  return (s.startsWith('"use strict"') || s.startsWith("'use strict'")) && s.includes("exports");
}

function messageAt(message: string, position: JS): JS {
  return E.call2(E.getV(builtin("internal/errors"), "buildMessage"), undefined, message, position);
}

function buildMessage(e: SyntaxErr, source: Source): JS {
  const place = E.lineAndColumn(source, e.pos).split(":");
  const end = source.plain.indexOf("\n", e.pos);
  const start = source.plain.lastIndexOf("\n", e.pos - 1) + 1;
  const position = E.objectWith("lineText", source.slice(start, end < 0 ? source.length : end).slice(0, 1024));
  position.append("file", source.path, P.All);
  position.append("namespace", "file", P.All);
  position.append("line", Number(place[0]), P.All);
  position.append("column", Number(place[1]), P.All);
  position.append("length", 1, P.All);
  position.append("offset", e.pos, P.All);
  return messageAt(e.message, position);
}

function messageOf({ message, path, line, column, lineText }: Complaint): JS {
  if (path === "") return messageAt(message, null);
  const position = E.objectWith("lineText", lineText);
  position.append("file", path, P.All);
  position.append("namespace", "file", P.All);
  position.append("line", line, P.All);
  position.append("column", column, P.All);
  position.append("length", 0, P.All);
  position.append("offset", 0, P.All);
  return messageAt(message, position);
}

/** All that the code of a file depends on. */
function keyOfBook(source: Source, syntax: u16, type: string): string {
  const jsx = new JsxOptions();
  if ((syntax & Syntax.Jsx) !== 0) configureFor(source.path, jsx);
  return E.digestOf(source) + E.digest([source.path, syntax, type, jsx.isClassic, jsx.isDevelopment, jsx.factory, jsx.fragment, jsx.importSource].join());
}

/** By the engine, of what the transpiler has let pass */
function refusal(e: SyntaxErr, source: Source): JSObject {
  const error = realm.newError(realm.syntaxErrorProto, e.message);
  error.trace = null;
  error.flags &= ~E.O.Virtual;
  error.append("line", Number(E.lineAndColumn(source, e.pos).split(":")[0]), P.Hidden);
  error.append("sourceURL", source.path, P.Hidden);
  return error;
}

/** What `bun build` has written says what it is. Null if it has to be looked at more closely. */
function parseBundle(source: Source, outer: Scope | null): Parsed | null {
  const pragma = pragmaOf(source);
  if (pragma === "" || isCaching() || source.hasResult) return null;
  const isModule = !isWrapped(source);
  const origin = new E.Origin(source, isModule ? Syntax.Module : 0);
  const hasCode = takeCodeOfBundle(source.path, origin.text, pragma.includes(" @bytecode"));
  if (!hasCode) E.giveOutline(source, origin.text);
  const around = isModule ? newSurroundings(outer) : null;
  const parsed = E.tryParsing(() => {
    const tree = E.withSkimmers(source.path, origin.text, () => parseModule(origin.text));
    if (!isModule && (tree.list.length !== 1 || tree.list[0].a?.kind !== K.Func)) return null;
    return new Parsed(E.analyze(tree, isModule ? Role.Module : Role.Script, origin, E.staticScopes(around ?? outer)), around, outer);
  });
  if (!(parsed instanceof Parsed)) return null;
  tellOfCode(hasCode);
  parsed.hasWrapper = parsed.isBundle = !isModule;
  return parsed;
}

export function codeFor(bundle: string, isModule: boolean, depth: u32): Uint8Array | null {
  const { text } = new E.Origin(new Source("", bundle), isModule ? Syntax.Module : 0);
  const make = (): Uint8Array | null => (E.tryParsing(() => parseModule(text)) instanceof SyntaxErr ? null : codeOfBundle(text, isModule ? depth : depth + 1));
  return E.attempt(make, () => null);
}

function choose(source: Source, syntax: u16, type: string, outer: Scope | null): Parsed {
  const unit = unitAt(source.path);
  const told = unit === null ? null : E.tryParsing(() => parseAs(unit.isModule, source, syntax, outer));
  if (told instanceof SyntaxErr) throw refusal(told, source);
  if (told !== null) return told;
  const bundle = E.hasBooks() || E.writing.isOn ? null : parseBundle(source, outer);
  if (bundle !== null) return bundle;
  tellOfCode(false);
  if (!isCaching()) return beyondDoubt(tryBoth(source, syntax, type, outer), syntax, type);
  let chosen: Parsed | null = null;
  try {
    return (chosen = beyondDoubt(tryBoth(source, syntax, type, outer), syntax, type));
  } finally {
    noteInCache(source.path, chosen === null ? type === "module" : chosen.around !== null, chosen === null);
  }
}

function beyondDoubt(parsed: Parsed, syntax: u16, type: string): Parsed {
  const { source, text } = parsed.f.origin, isPrinted = source.original instanceof Written || source.isAsWritten || isBundled(source);
  if (text.isDoubtful && !isPrinted && !E.isInPackage(source.base)) transpiled(source, syntax, type);
  return parsed;
}

function tryBoth(source: Source, syntax: u16, type: string, outer: Scope | null): Parsed {
  const named = source.base.endsWith(".mjs") ? "module" : source.base.endsWith(".cjs") ? "commonjs" : type;
  const guess = named === "" ? (syntax & Syntax.TypeScript) !== 0 || looksLikeModule(source.plain) : named === "module" && !looksLikeCommonJS(source.plain);
  const first = E.tryParsing(() => parseAs(guess, source, syntax, outer));
  if (first instanceof Parsed && first.shouldBeModule(type) === guess) return first;
  const second = E.tryParsing(() => parseAs(!guess, source, syntax, outer));
  const isMisread = (it: Parsed): boolean => it.isMisread || (it.around === null && it.shouldBeModule(type));
  if (second instanceof Parsed && (first instanceof Parsed || !isMisread(second))) return second;
  if (first instanceof Parsed) return second instanceof Parsed || !isMisread(first) ? first : parseTranspiled(second, source, syntax, type, outer);
  return parseTranspiled(second instanceof Parsed || first.pos >= second.pos ? first : second, source, syntax, type, outer);
}

function parseTranspiled(failure: SyntaxErr, source: Source, syntax: u16, type: string, outer: Scope | null): Parsed {
  if (isBundled(source) && translated.exports !== null) givenCodeByBun(source.path, source.text, "js");
  const made = isBundled(source) ? null : transpiled(source, syntax, type);
  if (made === null) throw refusal(failure, source);
  made.source.hasResult = source.hasResult;
  const third = E.tryParsing(() => parseAs(made.isModule === true, made.source, Syntax.Relaxed, outer));
  if (third instanceof Parsed) return third;
  throw refusal(third, made.source);
}

/** What a plugin has put in the place of a file, and how it is to be taken */
class Given {
  constructor(
    readonly text: string,
    readonly loader: string,
  ) {}
}

export class Rewritten {
  constructor(
    readonly source: Source,
    /** Null if it is yet to be found out */
    readonly isModule: boolean | null,
    readonly hasWrapper: boolean = false,
  ) {}
}

/** For who runs tests */
export abstract class Rewriting {
  /** Null if the file is to be read as usual */
  abstract fetch(path: string, language: string, isReadAside: boolean): Rewritten | null;
  abstract forget(path: string): void;
  /** Whether it is run as it is written unless it uses what is `sought` */
  abstract goesByNames(file: string): boolean;
  /** What it gives needs nothing around it. */
  abstract rewrite(source: Source, syntax: u16, type: string): Rewritten | null;
  abstract around(source: Source, outer: Scope | null): Scope | null;
}
export const rewriting = { hooks: null as Rewriting | null };

/** Null if there is nothing special about it */
function parseForTests(source: Source, syntax: u16, type: string, space: Space): Parsed | null {
  const made = rewriting.hooks!.rewrite(source, syntax, type);
  if (made === null) {
    const outer = rewriting.hooks!.around(source, space.around);
    return outer === space.around ? null : choose(source, syntax, type, outer);
  }
  return made.isModule === null ? null : parseRewritten(made, space);
}

function parseRewritten(made: Rewritten, space: Space): Parsed {
  const source = made.source;
  if (space !== home) source.registry = space;
  const book = space === home && made.isModule === true && E.hasBooks() ? E.bookFor(keyOfPrint(source), source) : null;
  const around = book === null ? null : newSurroundings(null);
  if (around !== null) return new Parsed(book!.module(Syntax.Relaxed | Syntax.Module, E.staticScopes(around)!), around, null);
  if (!made.hasWrapper) {
    const plain = E.tryParsing(() => parseAs(made.isModule === true, source, Syntax.Relaxed, space.around));
    if (plain instanceof SyntaxErr) throw E.syntaxError(plain, source);
    return plain;
  }
  const origin = new E.Origin(source, Syntax.Relaxed);
  const f = E.parsed(() => E.analyze(parseModule(origin.text), Role.Script, origin, E.staticScopes(space.around)), source, source.path);
  const parsed = new Parsed(f, null, space.around);
  parsed.hasWrapper = true;
  return parsed;
}

/** For tests, where there is no Bun */
const PRINTS = getenv("DOUGH_PRINTS") !== undefined;

function parseAsIfByBun(path: string, space: Space, wasWatched: boolean): Parsed | null {
  const file = withoutQuery(path), made = transpiled(sourceAt(path, file, null), syntaxOf(file, ""), typeOfFile(file), true);
  if (made === null) return null;
  made.source.isAsWritten = true;
  made.source.isWatched = isLookedAt(made.source) || wasWatched;
  return parseRewritten(new Rewritten(made.source, made.isModule, made.isModule !== true), space);
}

function parseByBun(path: string, given: Given | null, language: string, space: Space, mayWait: boolean = false, wasWatched: boolean = false): Parsed | null {
  const isGiven = isEvaluated(path);
  if (translated.exports === null && PRINTS && given === null) return parseAsIfByBun(path, space, wasWatched);
  if (translated.exports === null || carried.has(path) || unitAt(path) !== null || (givenTexts.has(path) && !isGiven)) return null;
  if (given !== null && given.loader !== "" && !LANGUAGES.includes(given.loader)) return null;
  const text = isGiven ? read(path) : null;
  const isReadAside = mayWait && goesByPackage(path);
  const made = given === null ? codeByBun(path, language, !hasExtensionOfCode(path), text, isReadAside) : givenCodeByBun(path, given.text, given.loader);
  if (made === null) return null;
  made.source.hasResult = isGiven && evaluated.isPrinted;
  made.source.isWatched = (made.source.length <= 65536 && !E.isInPackage(path) && isLookedAt(made.source)) || wasWatched;
  return parseRewritten(made, space);
}

function isMadeUp(path: string, language: string): boolean {
  const file = withoutQuery(path);
  const e = extensionOf(file);
  return MADE_UP.includes(language || nameOfFormat(e)) || path.startsWith(FALLBACKS) || (file !== path && formatBySuffix(path.slice(file.length + 1), e) === "");
}

/** An executable that is strict only runs what it carries. */
function expectCarried(path: string): void {
  if (carried.size > 0 && !carried.has(withoutQuery(path)) && unitAt(path) === null) E.expectLenience();
}

const CARRIED_DATABASE = `import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
export const db = new Database(readFileSync(import.meta.path));
export const __esModule = true;
export default db;`;

function parse(path: string, given: Given | null, language: string, space: Space, mayWait: boolean = false): Parsed | E.Code {
  const parsed = parseFor(path, given, language, space, mayWait);
  if (E.ahead.now === null || !(parsed instanceof Parsed)) return parsed;
  if (parsed.mayBeModuleIfImported(withoutQuery(path)) !== (parsed.around !== null)) E.refuse("it depends on who asks what it is");
  return parsed;
}

/** What is not parsed is CommonJS. */
function parseFor(path: string, given: Given | null, language: string, space: Space, mayWait: boolean): Parsed | E.Code {
  const file = withoutQuery(path);
  const typeToGoBy = (): string => (mayWait && given === null && !carried.has(file) ? typeIfImported(file) : typeOfFile(file));
  if (carried.get(path)?.loader.startsWith("sqlite") === true) given = new Given(CARRIED_DATABASE, "js");
  const front = given === null ? (deferring.hooks?.frontOf(path) ?? null) : null;
  if (front !== null) given = new Given(front, "js");
  if (E.strictness.level === 2 && isURL(path) && helper("isFileBehind", path) !== true) E.expectLenience();
  if (!(language || extensionOf(file).slice(1)).startsWith("sqlite")) expectCarried(path);
  const isInFile = given === null && !isURL(path) && !givenTexts.has(path);
  if (given !== null) rewriting.hooks?.forget(path);
  const fetched = isInFile && !file.endsWith(".c") ? (rewriting.hooks?.fetch(path, language, mayWait && goesByPackage(path)) ?? null) : null;
  if (fetched !== null) return parseRewritten(fetched, space);
  const mayAsk = given !== null || (isURL(path) ? path.startsWith("data:") : rewriting.hooks === null);
  const isForBun = isAllByBun() || (given === null && (isMadeUp(path, language) || deferring.hooks?.defersIn(path) === true));
  const byBun = mayAsk && isForBun ? parseByBun(path, given, language, space, mayWait) : null;
  if (byBun !== null) return byBun;
  if (space !== home) {
    const own = sourceAt(path, file, given);
    const syntax = (own.syntax = isBundled(own) ? Syntax.Relaxed : syntaxOf(file, given?.loader || language));
    own.registry = space;
    const special = rewriting.hooks === null ? null : parseForTests(own, syntax, typeOfFile(file), space);
    const printed = mayAsk && (own.isGarbled || hasOtherOptions(own, syntax)) ? parseByBun(path, given, language, space, mayWait) : null;
    if (printed !== null) return printed;
    const chosen = special ?? choose(own, syntax, typeToGoBy(), space.around);
    return (mayAsk && chosen.isUnfinished ? parseByBun(path, given, language, space, mayWait) : null) ?? chosen;
  }
  const print = prints.get(path);
  if (print !== undefined) return parsePrint(print);
  const ready = isInFile && language === "" ? readReady(path) : null;
  if (ready !== null) return ready;
  noteParsed(path);
  const isOnRecord = isInFile && E.isTiered && E.noteLoaded(path, file);
  if (isInFile && E.isInPackage(file) && E.canBorrow()) E.borrowFor([file]);
  const unit = isInFile ? unitAt(path) : null;
  if (unit !== null) tellOfLoading(path);
  const isMarked = isInFile && (unit !== null || !E.imaging.isOn) && (E.hasBooks() || E.writing.isOn);
  const mark = !isMarked ? "" : unit !== null ? "@" + E.digest(path) : E.markOfFile(file);
  const kept = isInFile && E.imaging.isOn && unit === null ? aboutShelved(file, () => E.shelved(E.markOfFile(file), path, file), () => readText(file)) : null;
  const source = kept ?? (mark === "" ? null : E.shelved(mark, path, file, unit)) ?? sourceAt(path, file, given);
  source.isOnRecord = isOnRecord;
  source.alias = unit?.shown ?? "";
  source.isCompiled = unit !== null;
  source.showsText = unit === null || compiled.showsText;
  source.isAsWritten = isBundled(source);
  source.isWatched = source.isAsWritten && source.length <= 65536 && !E.isInPackage(file) && looksAtStacks(source.plain);
  const syntax = (source.syntax = source.isAsWritten ? Syntax.Relaxed : syntaxOf(file, given?.loader || language));
  const type = typeOfFile(file);
  source.hasResult = evaluated.isPrinted && path === evaluated.path;
  if (!E.isInPackage(file) && E.canBorrow()) E.borrowFor(resolveAhead(E.lentIn(source.plain), file));
  const key = E.hasBooks() || E.writing.isOn ? keyOfBook(source, syntax, type) : "";
  const mayBePlain = isInFile && rewriting.hooks?.goesByNames(file) === true && !E.bookUsesSought(key);
  const special = rewriting.hooks === null || mayBePlain ? null : parseForTests(source, syntax, type, space);
  if (special !== null) return special;
  const printedAs = key === "" || !mayAsk ? 0 : E.printedBefore(key);
  const isToBePrinted = printedAs !== 0 || (mayAsk && (source.isGarbled || hasOtherOptions(source, syntax)));
  const again = isToBePrinted ? parseByBun(path, given, language, space, mayWait, (printedAs & E.PrintedAs.Watched) !== 0) : null;
  if (again !== null) return putOnRecord(again, isOnRecord);
  const book = key === "" ? null : E.bookFor(key, source);
  if (book?.isModule === false) return book!.script();
  if (book === null && E.isTiered) E.noteParsed(file, source.length);
  const around = book === null ? null : newSurroundings(null);
  const parsed = around === null ? choose(source, syntax, typeToGoBy(), null) : new Parsed(book!.module(syntax | Syntax.Module, E.staticScopes(around)!), around, null);
  const isDoubtful = parsed.around === null && !source.isAsWritten && ((type === "module" && !parsed.isSureToExport) || parsed.hintsAtModule);
  const finished = mayAsk && book === null && (isDoubtful || parsed.isUnfinished) ? parseByBun(path, given, language, space, mayWait) : null;
  if (finished !== null) return putOnRecord(finished, isOnRecord);
  if (mayBePlain && book === null && (parsed.f.origin.usesSought || parsed.isUnfinished)) return parseForTests(source, syntax, type, space) ?? parsed;
  if (E.writing.isOn && !printedOnce.has(path) && parsed.f.origin.source === source) E.programs.set(key, new E.Written(parsed.f, mark));
  return parsed;
}

function putOnRecord(printed: Parsed, isWanted: boolean): Parsed {
  if (isWanted) E.notePrinted(printed.f.origin.source, printed.around !== null ? E.PrintedAs.Module : printed.hasWrapper ? E.PrintedAs.Wrapped : E.PrintedAs.Script);
  return printed;
}

/** For who compiles ahead of time. */
export const sourcesRead = new Map<string, Source>();
/** As they were when an addition was planned. */
export const formerTexts = new Map<string, string>();

/** What the program has run in place of files */
const prints = new Map<string, Source>();
const printedOnce = new Set<string>();
const stampsOfFormerPrints = new Map<string, string>();

export function supplyPrint(line: string, isFormer: boolean = false): void {
  const made = E.printFrom(line), path = made.path;
  printedOnce.add(path);
  if (isFormer) stampsOfFormerPrints.set(path, E.stampOfPrint(line));
  else if (stampsOfFormerPrints.has(path) || E.stampOfPrint(line) !== E.stampOf(made.base) || prints.get(path)?.text === made.text) return;
  prints.set(path, made);
  if (sourcesRead.delete(path)) home.forget(path);
}

function parsePrint(source: Source): Parsed {
  const { path, base, printedAs } = source;
  if (E.writing.isOn) E.printedKeys.set(keyOfBook(sourceAt(path, base, null), syntaxOf(base, ""), typeOfFile(base)), printedAs);
  sourcesRead.set(path, source);
  const parsed = parseRewritten(new Rewritten(source, (printedAs & 3) === E.PrintedAs.Module, (printedAs & 3) === E.PrintedAs.Wrapped), home);
  if (E.writing.isOn && parsed.around !== null) E.programs.set(keyOfPrint(source), new E.Written(parsed.f));
  return parsed;
}

function keyOfPrint(source: Source): string {
  return keyOfBook(source, Syntax.Relaxed, E.PRINTED + source.isWatched);
}

export function ownTexts(): string {
  const told = (path: string, text: string): string => path + "\n" + text.length + "\n" + text;
  const own = [...sourcesRead].filter(([path]) => !E.isInPackage(path) && E.fitsLine(path));
  return own.map(([path, code]) => (code.printedAs === 0 ? told(path, code.text) : told("", E.describePrint(code, E.stampOf(code.base))))).join("");
}

export function supplyFormerTexts(all: string): void {
  for (let at = 0; at < all.length; ) {
    const afterPath = all.indexOf("\n", at), from = all.indexOf("\n", afterPath + 1) + 1, to = from + (Number(all.slice(afterPath + 1, from - 1)) | 0);
    if (afterPath === at) supplyPrint(all.slice(from, to), true);
    else formerTexts.set(all.slice(at, afterPath), all.slice(from, to));
    at = to;
  }
}

export function forgetChangedFiles(): string[] {
  const changed = [...formerTexts].filter(([path, code]) => readText(withoutQuery(path)) !== code).map(([path]) => path);
  formerTexts.clear();
  for (const [path, stamp] of stampsOfFormerPrints) if (stamp !== E.stampOf(withoutQuery(path)) && prints.delete(path)) changed.push(path);
  stampsOfFormerPrints.clear();
  for (const path of changed) {
    sourcesRead.delete(path);
    home.forget(path);
  }
  return changed;
}

function read(path: string): string {
  const given = givenTexts.get(path);
  if (given !== undefined) return given;
  if (translated.isWatching) translated.watch(withoutQuery(path));
  const code = unitAt(path)?.text ?? formerTexts.get(path) ?? (isURL(path) ? E.toStr(helper("textOfURL", path)) : readText(withoutQuery(path)));
  if (code === null) throw helper("notRead", withoutQuery(path));
  if (E.watching.isOn) sourcesRead.set(path, new Source(path, code));
  return code.startsWith("\ufeff") ? code.slice(1) : code;
}

function sourceAt(path: string, file: string, given: Given | null): Source {
  const isInFile = given === null && !givenTexts.has(path) && !formerTexts.has(path) && !translated.isWatching && !isURL(path) && unitAt(path) === null;
  const made = isInFile ? readSource(path, file) : null;
  if (made !== null && E.watching.isOn) sourcesRead.set(path, made);
  if (made !== null) return made;
  const source = new Source(path, given?.text ?? read(path), file);
  source.isGarbled = given === null && isGarbled(file, source.text);
  return source;
}

const LANGUAGES = ["js", "jsx", "ts", "tsx"];
const CODE = ["", ".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".mts", ".cts"];
const DATA = ["css", "file", "html", "json", "json5", "jsonc", "text", "toml", "yaml"];
const PATHS = ["base64", "dataurl", "sh", "wasm"];
/** The transpiler makes code of them. */
const MADE_UP = ["md", "sqlite", "sqlite_embedded"];
/** The transpiler has what stands for Node's modules in browsers. */
const FALLBACKS = "/bun-vfs$$/node_modules/";
const UNSUPPORTED = [...MADE_UP, "xml"];
const LOADERS = [...LANGUAGES, ...DATA, ...PATHS, ...UNSUPPORTED, "napi", "c"];
const OTHER_NAMES = ["mjs js", "cjs js", "mts ts", "cts ts", "node napi", "txt text", "markdown md"];

/** What a type or an extension stands for, or "" */
function loaderNamed(name: string): string {
  const plain = asciiLower(name.startsWith(".") ? name.slice(1) : name) ?? "?";
  return LOADERS.includes(plain) ? plain : (OTHER_NAMES.find(it => it.startsWith(plain + " "))?.slice(plain.length + 1) ?? "");
}

const nameOfFormat = (e: string): string => (e === ".yml" ? "yaml" : loaderNamed(e));

function languageOf(type: string, path: string, given: Given | null): string {
  const told = type === "" ? "" : loaderNamed(type);
  if (told !== "") return LANGUAGES.includes(told) || MADE_UP.includes(told) ? told : "";
  if (given === null && path.startsWith("blob:")) return languageOfBlob(path);
  if (hasExtensionOfCode(path) || given !== null || isURL(path) || isAllByBun() || unitAt(path) !== null || isMadeUp(path, "")) return "";
  const named = nameOfFormat(extensionOf(withoutQuery(path))) || "ts";
  return LANGUAGES.includes(named) ? named : "";
}

/** What its name or its type comes to */
function extensionOfBlob(url: string): string {
  const e = url.startsWith("blob:") ? extensionOf(E.toStr(helper("nameToGoBy", url))) : "", format = nameOfFormat(e);
  return CODE.includes(e) || (DATA.includes(format) && format !== "html" && format !== "file") ? e : "";
}

function languageOfBlob(url: string): string {
  const e = extensionOfBlob(url);
  return e === ".js" ? "jsx" : CODE.includes(e) ? nameOfFormat(e) : "";
}

export function hasExtensionOfCode(path: string): boolean {
  return CODE.includes(extensionOf(withoutQuery(path)));
}

/** What Vite's `?raw` and the like ask for: one of `DATA`, or "" for code that the transpiler makes up. */
function formatBySuffix(query: string, e: string): string | null {
  const all = query.split("&");
  const inline = all.findIndex(it => it.startsWith("inline") && (it.length === 6 || !isWordUnit(it.charCodeAt(6))));
  const isInit = e === ".wasm" && all.includes("init") && (inline < 0 || all.lastIndexOf("init") < inline);
  if (all.includes("worker") || all.includes("sharedworker")) return all.includes("url") ? "file" : "";
  if (all.includes("raw")) return "text";
  const isAsset = e === "" || (![...CODE, ".node"].includes(e) && ![...DATA, ...UNSUPPORTED, "yml", "sh", "c"].includes(e.slice(1)));
  if (inline >= 0 && isAsset && !isInit) return "";
  if (all.includes("url")) return "file";
  return inline >= 0 && e === ".css" ? "text" : isInit ? "" : null;
}

function isWordUnit(c: number): boolean {
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
}

/** One of `DATA`, or "" for code. */
const NOT_BY_IMPORT = "To load Node-API modules, use require() or process.dlopen instead of import.";

function formatOf(path: string, wanted: string, isRequire: boolean, isGiven: boolean): string {
  const unit = unitAt(path);
  if (unit?.isRefused === true && !isGiven && (!isOtherwise(unit!, wanted) || path.endsWith("." + wanted))) refuse(unit!, path, wanted, isRequire);
  if (unit !== null && !isGiven && !isOtherwise(unit, wanted)) return "";
  const format = formatByName(path, wanted, isRequire, isGiven);
  if (format !== "" || isGiven || givenTexts.has(path) || wanted === "sqlite" || admits(path)) return format;
  throw helper("notCompiled", path, isRequire, compiled.runsInPlace);
}

/** If the file is there, what reads it finds the words. */
function refuse(unit: Unit, path: string, wanted: string, isRequire: boolean): never {
  const file = withoutQuery(path), form = path.slice(file.length + 1);
  const read = (format: string): void => void (format !== "" ? readData(file, format, null) : parse(path, null, "", home));
  if (compiled.runsInPlace) withoutUnit(path, () => read(formatByName(file, DATA.includes(form) ? form : wanted, isRequire, false)));
  throw helper("refused", file, unit.text, isRequire);
}

function formatByName(path: string, wanted: string, isRequire: boolean, isGiven: boolean): string {
  const file = withoutQuery(path);
  const e = isURL(path) ? extensionOfBlob(path) : extensionOf(file);
  const told = wanted === "" ? "" : loaderNamed(wanted), type = told || (carried.get(path)?.loader ?? loaderSetFor(e));
  if (!isRequire && path.endsWith(".node")) E.throwType(NOT_BY_IMPORT);
  if (LANGUAGES.includes(type) || givenTexts.has(path)) return "";
  const name = file.slice(file.lastIndexOf("/") + 1);
  const mayAsk = translated.exports !== null && !isGiven;
  const isOpen = !isGiven && file !== path && !DATA.includes(type) && !PATHS.includes(type) && !UNSUPPORTED.includes(type);
  const asked = isOpen ? formatBySuffix(path.slice(file.length + 1), e) : null;
  if (asked !== null) return asked;
  const isConfiguration = e === ".json" && (name.startsWith("tsconfig.") || name.startsWith("jsconfig."));
  if (told === "" && (type === "" || type === "json") && (isConfiguration || name === "package.json" || name === "bun.lock")) return "jsonc";
  if (type === "napi") E.throwType(NOT_BY_IMPORT);
  for (const format of [type, nameOfFormat(e)]) {
    if (format === "css" && translated.exports !== null && name.endsWith(".module.css")) return "css module";
    if (DATA.includes(format) || format === "c") return format;
    if (PATHS.includes(format)) return "file";
    if (!UNSUPPORTED.includes(format)) continue;
    if (!mayAsk) E.throwType("Unsupported type of module: " + format);
    return format === "xml" ? format : "";
  }
  if (isRequire || isGiven || path === program.path || CODE.includes(e) || LANGUAGES.includes(nameOfFormat(e))) return "";
  if (nameOfFormat(e) === "napi") E.throwType(NOT_BY_IMPORT);
  expectCarried(path);
  return "file";
}

function textByBun(path: string): JS {
  const code = codeByBun(path, "text", false, null, false)!.source.text;
  return E.evaluateScript(code.slice(code.indexOf("export default ") + 15), path);
}

function readData(path: string, format: string, given: Given | null): JS {
  "use gate";
  if (translated.isWatching && given === null) translated.watch(withoutQuery(path));
  if (format === "file") return withoutQuery(path);
  if (format === "html" && translated.exports !== null) return helper("newPage", withoutQuery(path));
  if (format === "css" || format === "html") return E.newObject();
  if (format === "css module" || format === "xml") return valueByBun(path, format === "xml" ? format : "css", given?.text ?? null);
  if (path.startsWith(FALLBACKS) && translated.exports !== null) return valueByBun(path, format, null);
  if (format === "text") expectCarried(path);
  const text = given?.text ?? (compiled.runsInPlace && unitAt(path) !== null ? readText(withoutQuery(path)) : null) ?? read(path);
  if (format === "json") return parseDecodedJSON(text);
  const isForBun = given === null && translated.exports !== null && isGarbled(withoutQuery(path), text);
  if (format === "text") return isForBun ? textByBun(path) : text;
  if (isForBun) return valueByBun(path, format, null);
  const plain = format === "jsonc" ? E.attempt(() => parseJSON(text), () => undefined) : undefined;
  if (plain !== undefined) return plain;
  if (text.length < 33 && text.split("").every(it => "\n\r ".includes(it))) return E.newObject();
  return parseData(format, text, (message, at) => {
    const isInFile = given === null && !isURL(path) && !carried.has(withoutQuery(path));
    if (format === "jsonc" && isInFile && translated.exports !== null) valueByBun(path, format);
    throw buildMessage(new SyntaxErr(message, at), new Source(path, text));
  });
}

function evaluatorOfC(path: string, given: Given | null): (exports: JSObject) => JS {
  const file = isURL(path) ? path : withoutQuery(path);
  const embedded = carried.get(file);
  if (embedded === undefined) {
    expectCompilerOfC();
    expectCarried(path);
    if (isURL(path) && helper("isFileBehind", path) !== true) E.expectLenience();
  }
  const watch = (read: string): void => (translated.isWatching ? translated.watch(read) : undefined);
  if (given === null && embedded === undefined && !isURL(path)) watch(file);
  const text = given?.text ?? (isURL(path) ? E.toStr(helper("textOfURL", path)) : null);
  const loaded = loadFileOfC(file, embedded !== undefined ? embedded.bytes : text === null ? null : utf8(text), watch);
  if (loaded instanceof Complaint) throw messageOf(loaded);
  const [compiled, evaluate] = loaded;
  const isMain = file === program.path;
  return exports => {
    const line = isMain || compiled.isProgram ? lineOfProgram(isMain ? file : null) : null;
    const setCode = (code: u8): void => void E.toObject(builtin("process")).setProp("exitCode", code);
    return evaluate(exports, line, Math.max(translated.hotRun, 0), setCode);
  };
}

/** What takes the place of the function around a CommonJS module */
function codeOfC(path: string, given: Given | null): JS {
  const evaluate = evaluatorOfC(path, given);
  return E.newNative("", 3, (self, args) => void (args.at(2) as CommonModule).finish(evaluate(E.toObject(args.at(0)))));
}

function loadCarriedC(path: string): JS {
  if (carried.size === 0) translated.carry();
  if (carried.get(path)?.loader !== "c") throw typeError(`"${path}" is no embedded C file`);
  return evaluatorOfC(path, null)(E.newObject());
}

/** It runs as soon as it has been fetched. */
function moduleOfC(path: string, given: Given | null, space: Space): Module {
  const code = codeOfC(path, given);
  const m = imported(path, space, () => code);
  m.load();
  return moduleOfExports(path, m.exports, false);
}

function moduleOfData(path: string, format: string, given: Given | null): Module {
  const value = readData(path, format, given);
  if (format === "text") return Module.of(path, ["default"], [value]);
  if (!(value instanceof JSObject) || value instanceof E.JSArray || format === "css" || format === "html") {
    return Module.of(path, ["__esModule", "default"], [true, value]);
  }
  const keys = value.ownKeys().filter(key => key !== "default");
  return Module.of(path, ["default", ...keys.map(E.keyText)], [value, ...keys.map<JS>(key => value.getProp(key))]);
}

function moduleOf(parsed: Parsed, around: Scope, space: Space): Module {
  const all = parsed.f.node.list, m = asWritten(parsed, around, space);
  if (space !== home) return m;
  const mark = all.find(s => s.kind === K.Expr && s.a!.kind === K.Str && s.a!.str === "use dough");
  const isDough = (mark !== undefined && all.every(s => s.pos >= mark.pos)) || unitAt(m.path)?.isAsWritten === true;
  const text = parsed.f.origin.source.text, isOtherwise = isDough && (syntaxOf(m.path, "") & (Syntax.OldDecorators | Syntax.AssignsFields)) !== 0 && text.includes("class");
  return isDough && !isOtherwise ? admit(m, text, parseModuleAt) : m;
}

function parseModuleAt(path: string, code: string): Module {
  const parsed = parseAs(true, new Source(path, code, path), syntaxOf(path, ""), null);
  return asWritten(parsed, parsed.around!, home);
}

export function parseModuleIn(space: Space, path: string, code: string): Module {
  const source = new Source(path, code, withoutQuery(path));
  if (space !== home) source.registry = space;
  const parsed = parseAs(true, source, Syntax.Relaxed, space.around);
  return asWritten(parsed, parsed.around!, space);
}

export function beforeLinking(): void {
  settleGuests(parseModuleAt, program.path);
}

function asWritten(parsed: Parsed, around: Scope, space: Space): Module {
  const path = parsed.f.origin.source.base;
  const outer = parsed.f.outer!;
  if (outer.vars.get("require")!.used || parsed.f.scope.allCaptured) around.vars[1] = requireAt(path, space);
  const origin = unitAt(path)?.origin ?? path;
  around.vars[3] = origin;
  around.vars[4] = dirname(origin);
  return Module.from(parsed.f, around);
}

const peek = (o: JSObject, key: E.Key): E.Prop => (o instanceof E.GlobalObject ? o.peekOwn(key) : o.getOwn(key));

function enumerableNames(o: JSObject): E.Key[] {
  return o.ownKeys().filter(key => !(key instanceof E.JSSymbol) && (peek(o, key).flags & P.Enumerable) !== 0);
}

/** A call of the export passes no `this`. */
function boundTo(o: JSObject, name: string): JS {
  const value = o.getProp(E.keyOfString(name));
  if (!(value instanceof JSObject) || !E.isCallable(value)) return value;
  const length = value.getProp("length");
  return new E.BoundFunction(realm.functionShape, value, o, fixed<JS>(0, undefined), typeof length === "number" ? length : 0, name);
}

export function moduleOfBuiltin(path: string, exports: JS): Module {
  if (!(exports instanceof JSObject)) return Module.of(path, ["default"], [exports]);
  if (E.imaging.isOn) E.mustNotHide(exports);
  const names: string[] = [];
  const values: JS[] = [];
  const later: string[] = [];
  for (const key of enumerableNames(exports)) {
    if (key === "default" && path === "node:process") continue;
    const own = peek(exports, key).value;
    const getter = own instanceof E.Accessor ? own.getter : undefined;
    const waits = getter instanceof E.NativeFunction || (getter instanceof E.Closure && getter.code.source.isInternal);
    if (waits) later.push(E.keyText(key));
    names.push(E.keyText(key));
    values.push(waits ? undefined : exports.getProp(key));
  }
  for (let o = path === "node:process" ? exports.shape.proto : null; o !== null && !o.hidesProto(); o = o.shape.proto) {
    for (const name of enumerableNames(o).map(E.keyText).filter(each => each !== "default" && !names.includes(each))) {
      names.push(name);
      values.push(boundTo(exports, name));
    }
  }
  const m = names.includes("default") ? Module.of(path, names, values) : Module.of(path, [...names, "default"], [...values, exports]);
  m.readLater(exports, later);
  return m;
}

/** It runs no code to find out. */
function isMarked(exports: JSObject): boolean {
  for (let o: JSObject | null = exports; o !== null && !o.hidesProto(); o = o.shape.proto) {
    const { value, flags } = o.getOwn("__esModule");
    if (value instanceof Attribute) return E.toBoolean(exports.getProp("__esModule"));
    if (value !== EMPTY) return (flags & P.Accessor) === 0 && E.toBoolean(value);
  }
  return false;
}

/** What `import` sees of `module.exports`. */
export function moduleOfExports(path: string, exports: JS, ignoresMark: boolean): Module {
  if (!(exports instanceof JSObject)) return Module.of(path, ["default"], [exports]);
  if (E.ahead.now !== null) E.shallow(exports);
  if (E.imaging.isOn) E.mustNotHide(exports);
  const hasMark = !ignoresMark && isMarked(exports);
  const keys = exports.ownKeys().filter(key => !(key instanceof E.JSSymbol) && key !== (hasMark ? "__esModule" : "default"));
  const own = (key: E.Key): E.Prop => (exports instanceof E.Seeming ? exports.peekOwn(key) : exports.getOwn(key));
  const isOrdinary = E.isOrdinary(exports) || exports instanceof E.Seeming;
  const isPlain = isOrdinary && keys.every(key => typeof key === "string" && (own(key).flags & P.Accessor) === 0);
  const names: string[] = [];
  const values: JS[] = [];
  const unlisted: string[] = [];
  const later: string[] = [];
  for (const key of keys) {
    const { flags, value } = own(key);
    const isPassedOver = !isPlain && (((flags & P.Enumerable) === 0 && (hasMark || (flags & P.Accessor) !== 0)) || key === "constructor");
    if (value === EMPTY || (isPassedOver && !isHidden(path))) continue;
    if (isPassedOver) unlisted.push(E.keyText(key));
    names.push(E.keyText(key));
    const lazily = (flags & P.Accessor) === 0 ? null : deferring.hooks;
    const read = E.attempt<JS | Empty>(
      () => (lazily === null ? exports.getProp(key) : lazily.unlessLazy(exports, key)),
      () => undefined,
    );
    if (read === EMPTY) later.push(E.keyText(key));
    values.push(read === EMPTY ? undefined : read);
  }
  const made = names.includes("default") ? Module.of(path, names, values) : Module.of(path, [...names, "default"], [...values, exports]);
  made.unlisted = unlisted;
  if (later.length > 0) made.readLater(exports, later);
  return made;
}

export function moduleOfObject(path: string, exports: JSObject): Module {
  const keys = enumerableNames(exports);
  return Module.of(path, keys.map(E.keyText), keys.map<JS>(key => exports.getProp(key)));
}

export function mustBeImported(path: string): never {
  E.throwType('require() async module "' + path + '" is unsupported. use "await import()" instead.');
}

/** `{ exports }` or `{ contents, loader }`, or a promise, after which it is to be asked again */
function answerOfPlugins(path: string, type: string, space: Space, mayWait: boolean, isRequired: boolean): JSObject | null {
  const key = type + ":" + path;
  const answer = space.answers.has(key) ? space.answers.get(key) : askPlugins("load", path, type);
  space.answers.delete(key);
  if (!(answer instanceof E.JSPromise)) return answer instanceof JSObject ? answer : null;
  if (!mayWait) answer.handled = true;
  if (!mayWait && answer.state === E.State.Rejected) throw answer.value;
  if (isRequired) mustBeImported(path);
  const noted = E.newPromise();
  noted.handled = true;
  answer.whenSettled(
    value => (space.answers.set(key, value ?? null), noted.fulfill(undefined)),
    reason => noted.reject(reason),
  );
  return noted;
}

function givenBy(answer: JSObject | null, path: string, type: string): Given | null {
  if (answer === null) return null;
  E.expectLenience();
  const e = extensionOf(withoutQuery(path)), isScript = type === "" && loaderSetFor(e) === "" && (e === "" || ["md", "sh"].includes(nameOfFormat(e)));
  return new Given(E.toStr(answer.getProp("contents")), E.toStr(answer.getProp("loader") ?? (isScript ? "js" : "")));
}

function wrapperOf(parsed: Parsed | E.Code, space: Space): JS {
  const code = parsed instanceof Parsed ? parsed.code : parsed;
  const { path, base } = code.source;
  if (path === evaluated.path) return E.newNative("", 0, (self, args) => evaluateGiven(code.source, args.toArray()));
  if (isWrapped(code.source) && !(parsed instanceof Parsed && parsed.isBundle)) return evaluateWrapper(code.source.text, path, 0, space);
  const wrapper = changed.wrapper;
  if (wrapper !== null && !isWrapped(code.source)) return evaluateWrapper(wrapper[0] + "\n" + bodyOf(parsed) + wrapper[1], path, syntaxOf(base, ""), space);
  return E.startCode(code, (parsed instanceof Parsed ? parsed.outer : null) ?? realm.globalScope, undefined);
}

/** The program, if it is given as text */
const evaluated = { path: "" as string, isPrinted: false, result: EMPTY as JS | Empty };
export const isEvaluated = (path: string): boolean => path === evaluated.path;

/** There is no function around it. */
function evaluateGiven(source: Source, values: JS[]): JS {
  PARAMETERS.forEach((name, i) => void realm.global.define(E.keyOfString(name), E.dataDesc(values[i], P.All)));
  const origin = new E.Origin(source, syntaxOf(source.path, ""));
  source.hasResult = true;
  configure(origin.text.jsx, optionsIn(dirname(source.path)));
  const f = E.tryParsing(() => E.analyze(parseModule(origin.text), Role.Script, origin, null));
  if (f instanceof SyntaxErr) throw refusal(f, source);
  const result = E.runScript(f, realm.globalScope, values[0]);
  if (evaluated.result === EMPTY) evaluated.result = result;
  return undefined;
}

/** What has been typed at a prompt */
export function evaluateTyped(code: string, name: string): JS {
  const origin = new E.Origin(new Source(name, code, join(process.cwd(), name)), 0);
  origin.source.isAsWritten = true;
  const f = E.tryParsing(() => E.analyze(parseModule(origin.text), Role.Script, origin, null));
  if (f instanceof SyntaxErr) throw refusal(f, origin.source);
  return E.runScript(f);
}

export function resultOfProgram(): JS {
  const given = evaluated.result;
  const result = given !== EMPTY ? given : home.find(evaluated.path)?.result;
  return result instanceof E.JSPromise && result.state !== E.State.Pending ? result.value : result;
}

function evaluateWrapper(text: string, path: string, syntax: u16, space: Space): JS {
  const origin = new E.Origin(new Source(path, text), syntax);
  origin.source.registry = space;
  origin.source.isAsWritten = true;
  let around = space.around;
  const f = E.parsed(() => {
    const tree = parseModule(origin.text);
    if (tree.list.at(-1)?.a?.kind !== K.Func) around = null;
    return E.analyze(tree, Role.Script, origin, E.staticScopes(around));
  }, origin.source);
  return E.runScript(f, around ?? realm.globalScope);
}

/** For `module._compile` */
export function compileText(text: string, path: string, space: Space): JS {
  E.expectLenience();
  const [start, end] = changed.wrapper ?? ["(function(exports,require,module,__filename,__dirname){", "\n})"];
  return evaluateWrapper(start + text + end, path, syntaxOf(path, "") & Syntax.TypeScript, space);
}

function sourceOf(parsed: Parsed | E.Code): Source {
  return parsed instanceof Parsed ? parsed.f.origin.source : parsed.source;
}

function bodyOf(parsed: Parsed | E.Code): string {
  const text = sourceOf(parsed).text;
  return parsed instanceof Parsed && parsed.hasWrapper && !parsed.isBundle ? text.slice(text.indexOf("\n"), text.lastIndexOf("})")) : text;
}

function takesExportsForThis(parsed: Parsed | E.Code): boolean {
  return !isWrapped(sourceOf(parsed)) && !(parsed instanceof Parsed && parsed.hasWrapper);
}

function expectCommonJS(path: string, parsed: Parsed | E.Code, space: Space): CommonModule {
  const m = imported(path, space, () => wrapperOf(parsed, space));
  m.isTranslated = takesExportsForThis(parsed);
  m.ignoresMark = packageType(withoutQuery(path)) === "module";
  return m;
}

export function prepare(path: string): Parsed | E.Code {
  return parse(path, null, "", home);
}

/** Null for CommonJS */
export function importsOf(parsed: Parsed | E.Code): string[] | null {
  if (!(parsed instanceof Parsed) || parsed.around === null) return null;
  const from = parsed.f.origin.source.base;
  return asWritten(parsed, parsed.around, home).requests().map(s => E.attempt(() => resolveImport(s.str, from, false), () => ""));
}

/** A module of the host, as those see it that have been loaded ahead of time */
class Early extends E.Change {
  isUpToDate = false;
  private hasDone = false;
  readonly module: Module;

  constructor(
    private readonly path: string,
    private readonly name: string,
  ) {
    super();
    this.module = moduleOfBuiltin(this.path, builtin(this.name));
  }

  redo(): void {
    this.hasDone = !this.isUpToDate;
    if (this.hasDone) this.module.catchUp(moduleOfBuiltin(this.path, builtin(this.name)));
    this.isUpToDate = true;
  }

  undo(): void {
    if (this.hasDone) this.isUpToDate = false;
  }
}

const early = new Map<string, Early>();

function moduleOfHost(path: string, name: string, space: Space): Module {
  const known = space === home ? early.get(path) : undefined;
  if (known?.isUpToDate !== false && E.ahead.now === null) return moduleOfBuiltin(path, builtin(name));
  const made = known ?? new Early(path, name);
  early.set(path, made);
  made.redo();
  if (E.ahead.now === null) return made.module;
  const all = made.module.locals.get("default")!;
  E.comesFrom(all.vars, builtin(name) as JSObject, () => made.isUpToDate);
  E.goesBy("a module of the host", () => !made.isUpToDate || home.find(path) === made.module);
  E.hasChanged(made);
  return made.module;
}

function expectToHaveCopy(path: string, space: Space, isRequire: boolean): void {
  const unit = space.graph === null ? null : unitAt(path);
  if (unit !== null && isSingle(unit)) throw helper("compiledOnce", path, isRequire);
}

export function load(path: string, type: string, into: E.Modules, mayWait: boolean, wantsFile: boolean = false): Module | E.JSPromise {
  const space = into as Space;
  if (path === MAIN) return parseModuleAt(path, "import " + E.toStr(helper("quoted", program.path)));
  const mocked = mocking.hooks?.load(path, type, space, mayWait, wantsFile) ?? null;
  if (mocked !== null) return mocked;
  const name = nameOfBuiltin(path);
  if (name !== null) return moduleOfHost(path, name, space);
  const answer = plugins.hooks === null || isBound(path) ? null : answerOfPlugins(path, type, space, mayWait, false);
  if (answer instanceof E.JSPromise) return answer;
  const exports = answer?.getProp("exports");
  if (exports instanceof JSObject) return moduleOfObject(path, exports);
  const given = givenBy(answer, path, type);
  const form = given === null ? formOf(path, type, mayWait) : path;
  if (form !== path) return load(form, "", into, mayWait);
  expectToHaveCopy(path, space, false);
  const format = formatOf(path, given?.loader || type, false, given !== null);
  if (format === "c") return moduleOfC(path, given, space);
  if (format !== "") return moduleOfData(path, format, given);
  const ready = space === home && type === "" ? requireReady(path, undefined) : null;
  if (E.ahead.now !== null) asksWhetherRun(E.keyOfString(path));
  const known = ready ?? space.required.get(E.keyOfString(path));
  const run = known instanceof CommonModule && known.wasRun ? known : null;
  const parsed = run === null || (mayWait && run.mayBeModuleIfImported) ? parse(path, given, languageOf(type, path, given), space, mayWait) : null;
  if (parsed instanceof Parsed && parsed.around !== null) return withValues(moduleOf(parsed, parsed.around, space));
  if (run === null) expectCommonJS(path, parsed!, space);
  const made = Module.of(path, [], []);
  made.take = () => {
    const m = space.required.get(E.keyOfString(path));
    if (!(m instanceof CommonModule)) return space.loseThrow(path, type), Module.of(path, [], []);
    E.attempt(() => space.evaluating(() => evaluateImported(m)), thrown => space.hasThrown(made, type, thrown));
    return moduleOfExports(path, m.exports, packageType(withoutQuery(path)) === "module");
  };
  return made;
}

function withValues(m: Module): Module {
  const unit = unitAt(m.path);
  if (unit !== null && hasValuesAtOnce(unit)) evaluateAtOnce(m);
  return m;
}

function isBundled(source: Source): boolean {
  return pragmaOf(source) !== "";
}

/** What `bun build` has written is the function itself. */
function isWrapped(source: Source): boolean {
  return pragmaOf(source).includes(" @bun-cjs");
}

/** The line with which `bun build` marks its output */
function pragmaOf(source: Source): string {
  const start = source.slice(0, 2);
  if (start !== "//" && start !== "#!") return "";
  const at = start === "#!" ? source.slice(0, 1024).indexOf("\n") + 1 : 0;
  if (source.slice(at, at + 7) !== "// @bun") return "";
  const end = source.plain.indexOf("\n", at);
  return source.slice(at, end < 0 ? source.length : end);
}

function fillFromObject(m: CommonModule, path: string, exports: JSObject): boolean {
  const main = E.toBoolean(exports.getProp("__esModule")) ? exports.getProp("default") : undefined;
  if (main === undefined) return m.space.provide(path, moduleOfObject(path, exports)), false;
  m.finish(main);
  return true;
}

function fillFromData(m: CommonModule, path: string, type: string, unit: Unit): boolean {
  const space = m.space, form = formOf(path, type, false), before = space.typeOf(path);
  const isShared = unit.givesDefault && isLinked(path);
  if (before !== null && (before !== "" || type !== "" || !isShared)) return false;
  if (isShared) return m.finish(requireModule(form, space).getProp("default")), true;
  const own = load(form, "", space, false) as Module;
  if (unit.loader === "text" || !(unit.givesDefault || unit.givesDefaultAtFirst)) return space.provide(path, own), false;
  m.finish(evaluateAtOnce(own).getProp("default"));
  return true;
}

/** False if it is an ES module, which `requireModule` finds. `loader` is that of one of `require.extensions`. */
export function fetchFor(m: CommonModule, path: string, type: string, loader: string): boolean {
  const space = m.space;
  space.expectOpen();
  const isFilled = loader === "" ? (mocking.hooks?.fill(m, path) ?? null) : null;
  if (isFilled !== null) return isFilled;
  const name = nameOfBuiltin(path);
  if (name !== null) return m.finish(builtin(name)), true;
  const asCode = type === "" && unitAt(path)?.loader === "file" && unitAt(path + "?ts") !== null ? path + "?ts" : path;
  const unit = unitAt(formOf(asCode, type, false)), data = unit?.isData === true && !isOtherwise(unit, type) ? unit : null;
  if (data === null) expectToHaveCopy(path, space, true);
  const asks = loader === "" && !isBound(path);
  const answer = plugins.hooks !== null && asks ? answerOfPlugins(path, type, space, false, true) : null;
  const exports = answer?.getProp("exports");
  if (exports instanceof JSObject) return fillFromObject(m, path, exports);
  const given = givenBy(answer, path, type);
  const custom = given === null && asks && moreExtensions.size > 0 ? customLoader(path) : undefined;
  const isOurs = custom === undefined || custom instanceof BuiltinLoader;
  if (data !== null && given === null && isOurs) return fillFromData(m, path, type, data);
  if (space === home && type === "" && loader === "") importReady(path);
  if (E.ahead.now !== null) looksForModule(space, path, "");
  if (loader === "" && space.typeOf(path) !== null) return false;
  if (!isOurs) return E.call2(custom, m, m, path), true;
  const wanted = custom instanceof BuiltinLoader ? custom.loader : loader || given?.loader || type;
  const format = formatOf(asCode, wanted, true, given !== null);
  if (format === "text" && !carried.has(path)) return space.provide(path, moduleOfData(path, format, given)), false;
  if (format === "c") {
    const code = codeOfC(path, given);
    m.code = () => code;
    return m.run(), true;
  }
  if (format !== "") return m.finish(readData(path, format, given)), true;
  const language = languageOf(wanted, path, given), parsed = parse(asCode, given, language, space);
  if (parsed instanceof Parsed && parsed.around !== null) return space.provide(path, moduleOf(parsed, parsed.around, space)), false;
  const compile = m.compile;
  if (loader !== "" && compile !== EMPTY) {
    if (!E.isCallable(compile)) E.throwType("module._compile is not a function");
    const isByBun = parsed instanceof Parsed && parsed.hasWrapper && !parsed.isBundle;
    return E.call2(compile, m, bodyOf((isByBun ? null : parseByBun(path, given, language, space)) ?? parsed), path), true;
  }
  m.ignoresMark = packageType(withoutQuery(path)) === "module";
  m.mayBeModuleIfImported = parsed instanceof Parsed && given === null && parsed.mayBeModuleIfImported(withoutQuery(path));
  if (m.isLoaded) return true;
  m.code = () => wrapperOf(parsed, space);
  m.isTranslated = takesExportsForThis(parsed);
  m.run();
  return true;
}

/** A name such as `a.custom.js` goes by its last extension as long as those that Bun knows are left alone. */
function customLoader(path: string): JS {
  const isKnown = (e: string): boolean => (e !== "" && CODE.includes(e)) || DATA.includes(e.slice(1)) || e === ".yml" || e === ".node" || e === ".txt" || e === ".wasm" || e === ".c";
  return !isKnown(extensionOf(path)) || [...moreExtensions.keys()].some(isKnown) ? loaderOfExtension(path) : undefined;
}

export function watchImport(from: E.Source, name: string): JS {
  deferring.hooks?.imports(from);
  const hook = hooks.get("module.import");
  return hook === undefined ? undefined : E.call2(hook, undefined, from.isInternal ? undefined : urlOf(from.path), name);
}

export function requireModule(path: string, space: Space): JSObject {
  space.expectOpen();
  const load = (): Module => E.loadAtOnce(space, path) ?? mustBeImported(path);
  const known = space.find(path);
  if (mocking.hooks === null && known?.hasSucceeded() === true && known.madeBy === null) return known.getNamespaceAtOnce();
  const mocks = mocking.hooks;
  return E.withoutJobs(space, () => (mocks === null ? evaluateAtOnce(load()) : mocks.loadAtOnce(path, space, load, m => evaluateAtOnce(m, path))));
}

function evaluateAtOnce(m: Module, path: string = m.path): JSObject {
  if (m.hasSucceeded()) return m.getNamespaceAtOnce();
  if (m.isRunning()) return m.isAsync() ? mustBeImported(path) : m.getNamespaceAtOnce();
  m.forOutside(() => m.link());
  const done = m.evaluateWithoutJobs();
  done.handled = true;
  if (done.state === E.State.Rejected) throw done.value;
  return done.state === E.State.Pending ? mustBeImported(path) : m.getNamespaceAtOnce();
}

class Hop extends Task {
  private readonly context: JS = E.asyncContext.current;
  private readonly realm: E.Realm = realm;

  constructor(private readonly todo: () => void) {
    super();
  }

  run(): void {
    if (this.realm.era.isOver) return;
    E.asyncContext.current = this.context;
    quietly(() => void inRealm(this.realm, () => void this.todo()));
  }
}

/** To read code from a file takes a turn of the loop. */
export function defer(path: string, from: E.Modules, todo: Own<() => void>): void {
  if (mocking.hooks === null) deferReading(path, from, todo);
  else mocking.hooks.defer(path, from, todo);
}

export function deferReading(path: string, from: E.Modules, todo: Own<() => void>): void {
  if (from.has(path) || !isReadAside(path)) E.inAJob(todo);
  else soon(new Hop(todo), null);
}

export function isReadAside(path: string): boolean {
  if (nameOfBuiltin(path.endsWith("?actual") ? path.slice(0, -7) : path) !== null || (path.startsWith("/") ? !hasExtensionOfCode(path) : isURL(path))) return false;
  if (path.startsWith("\0")) return false;
  return !isSwitchedOn("BUN_FEATURE_FLAG_DISABLE_ASYNC_TRANSPILER");
}

export function afterWork(todo: Own<() => void>): void {
  soon(new Hop(todo));
}

export function inATask(todo: Own<() => void>): void {
  post(new Hop(todo));
}

let aboveAll: JSObject | null = null;
eachGlobal<JSObject | null>(it => former(aboveAll, (aboveAll = it)), () => null);

export function aboveNamespaces(): JSObject {
  if (aboveAll !== null) return aboveAll;
  const get = E.newNative("__esModule", 0, self => {
    if (E.ahead.now !== null) E.reads(self, "__esModule");
    return self instanceof E.Namespace && self.isMarked ? true : undefined;
  });
  if (E.imaging.isOn) E.permitted.set(get, true);
  const set = E.newNative("__esModule", 1, (self, args) => void (self instanceof E.Namespace && self.set("__esModule", args.at(0), self)));
  const made = new E.Loose(E.rootShape(null));
  made.append("__esModule", new Attribute(get, set), P.Accessor);
  return (aboveAll = made);
}

export const program = {
  path: "" as string,
  newEnv: null as (() => JSObject) | null,
  /** What `Bun.main` has been set to, if anything */
  shown: [] as JS[],
  isWorker: false,
  isWaiting: false,
};
withGlobal(() => void (program.shown.length = 0));

const lastMain = { path: "", real: "" };

export function mainPath(): string {
  if (!program.path.startsWith("/") || givenTexts.has(program.path)) return program.path;
  if (E.ahead.now !== null || E.imaging.isOn) return realPath(program.path);
  if (lastMain.path !== program.path) [lastMain.path, lastMain.real] = [program.path, realPath(program.path)];
  return lastMain.real;
}

export function shownMain(): JS {
  const shown = program.shown.length > 0 ? program.shown[0] : EMPTY;
  if (E.ahead.now !== null) E.goesBy("the main module", () => (program.shown.length > 0 ? program.shown[0] : EMPTY) === shown);
  return shown === EMPTY ? mainPath() : shown;
}

/** What imports the program goes on without a pause, unless the program has to wait. */
function runThenServe(m: Module, serves: boolean, then: Own<() => void>, fail: Own<(reason: JS) => void>): void {
  m.link();
  const ran = m.evaluate(), isThrough = ran.state === E.State.Fulfilled;
  const serve = (next: () => void): void => E.attempt(() => (serves ? serveNamespace(m) : undefined, next()), fail);
  if (isThrough) serve(() => ran.whenSettled(() => E.attempt(then, fail), fail));
  else ran.whenSettled(() => serve(then), fail);
}

function evaluate(path: string, serves: boolean, then: Own<() => void>): void {
  const fail = (reason: JS): void => (hasTicksOrJobs() ? afterJobs(new Failing(reason)) : failToStart(reason));
  E.loadInTime(home, path, "", m => runThenServe(m, serves, then, fail), fail, true);
}

function serveIfWanted(main: JS): void {
  if (E.imaging.isOn) E.mustNotHide(main);
  if (!(main instanceof JSObject) || main === realm.global) return;
  if ((E.isCallable(main.getProp("fetch")) || main.getProp("app") != null) && !E.isCallable(main.getProp("stop"))) helper("serve", main);
}

function serveExports(exports: JS): void {
  if (E.imaging.isOn) E.mustNotHide(exports);
  if (exports instanceof JSObject && !E.hasOnlyNamedData(exports)) return serveNamespace(moduleOfExports(program.path, exports, false));
  serveIfWanted(exports instanceof JSObject && isMarked(exports) && exports.hasOwn("default") ? exports.getProp("default") : exports);
}

function serveNamespace(m: Module): void {
  if (m.exported("then") !== null) helper("serveLater", m.getNamespace(), E.newNative("", 1, (self, args) => void serveIfWanted(args.at(0))));
  else if (m.exported("default") !== null) serveIfWanted(m.getNamespace().getProp("default"));
}

let hasBegun = false;

/** Null if there is no such file */
function parseEntry(path: string): Parsed | E.Code | null {
  return E.attempt<Parsed | E.Code | null>(
    () => parse(path, null, path.endsWith(".wasm") ? "js" : path.startsWith("blob:") ? languageOfBlob(path) : "", home),
    thrown => {
      if (path !== program.path || givenTexts.has(path) || isURL(path) || readText(withoutQuery(path)) !== null) throw thrown;
      if (resolveFor(path, MAIN, true, Asker.Statement) === path) throw thrown;
      return null;
    },
  );
}

function runFile(path: string, isMain: boolean = path === program.path): void {
  hasBegun = true;
  if (plugins.hooks === null && !home.has(path) && formatOf(path, "", true, false) === "") {
    const parsed = parseEntry(path);
    if (parsed === null) return runFile(resolveFor(path, MAIN, true, Asker.Statement), true);
    if (!(parsed instanceof Parsed) || parsed.around === null) {
      const m = expectCommonJS(path, parsed, home);
      const jobsFollow = E.interlude.beforeJobs !== null;
      E.attempt(
        () => E.asJob(true, () => home.evaluating(() => evaluateImported(m))),
        thrown => {
          if (jobsFollow && !E.farewell.isSaid) E.drainJobs();
          throw thrown;
        },
      );
      return isMain ? serveExports(m.exports) : undefined;
    }
    home.provide(path, moduleOf(parsed, parsed.around, home));
  }
  program.isWaiting = true;
  evaluate(path, isMain, () => void (program.isWaiting = false));
}

/** For who runs it again and again */
export function importMain(path: string): E.JSPromise {
  const promise = E.newPromise();
  promise.handled = true;
  const fail = (reason: JS): void => promise.reject(reason);
  program.path = path;
  if (translated.entry !== "") return E.toPromise(E.call0(builtin(translated.entry), undefined));
  const found = (): string => ((isCalledNode() || translated.isWatching) && !givenTexts.has(path) ? resolveFor(path, MAIN, true, Asker.Statement) : path);
  E.attempt(() => E.loadInTime(home, found(), "", m => runThenServe(m, true, () => promise.resolve(undefined), fail), fail, true), fail);
  return promise;
}

export function forgetAllModules(): void {
  home.forgetAll();
  home.required.clear();
  forgetResolutions();
}

class Failing extends Task {
  constructor(private readonly reason: JS) {
    super();
  }

  run(): void {
    failToStart(this.reason);
  }
}

/** What `Module.runMain` has been asked for */
function runFileSoon(path: string): void {
  const isFirst = !hasBegun;
  hasBegun = true;
  const fail = (thrown: JS): void => (isFirst ? soon(new Failing(thrown)) : undefined);
  E.toPromise(undefined).whenSettled(() => E.attempt(() => runFile(path), fail), fail);
}

function runOtherMain(): void {
  const fail = (reason: JS): void => (hasBegun ? E.newPromise().reject(reason) : failToStart(reason));
  E.attempt(() => {
    const result = E.call1(E.expectCallable(changed.runMain), realm.global, MAIN);
    if (!hasBegun) E.toPromise(result).whenSettled(() => {}, failToStart);
  }, fail);
}

/** Then nobody has looked where the path of the program leads. */
function isCalledNode(): boolean {
  const is = process.argv[1].endsWith("node");
  if (E.imaging.isOn) E.countOn("the name of the executable", () => process.argv[1].endsWith("node") === is);
  return is;
}

const isFound = (path: string): boolean => plugins.hooks === null && (!(isCalledNode() || path.includes("?")) || givenTexts.has(path));

function afterPreloads(then: JS): void {
  const path = program.path;
  for (const each of databasesAtStart()) for (const folder of unitAt(each)!.answers.keys()) E.call1(requireAt(each, home), undefined, folder.slice(1));
  if (translated.entry !== "" && then === undefined) E.toPromise(E.call0(builtin(translated.entry), undefined)).whenSettled(() => {}, failToStart);
  else if (changed.runMain === undefined) runFile(isFound(path) ? path : resolveFor(path, MAIN, true, Asker.Statement), true);
  else runOtherMain();
  if (then !== undefined) E.call0(then, undefined);
}

let preloads: string[] = [];
let preloadsFrom = "";

function preload(then: JS): void {
  const name = preloads.shift();
  if (name === undefined) return afterPreloads(then);
  const path = resolvePlainly(name.startsWith("file://") ? name.slice(7) : name, preloadsFrom, false, Asker.Statement, null);
  if (typeof path !== "string") throw name.startsWith("node:") ? path : helper("noPreload", name);
  program.isWaiting = true;
  evaluate(path, false, () => ((program.isWaiting = false), E.attempt(() => preload(then), failToRun)));
}

/** Runs the program up to where it has to wait. */
export function expectMain(path: string, code: string | null, isWorker: boolean): void {
  program.path = path;
  if (code !== null && !isWorker) evaluated.path = path;
  program.isWorker = isWorker;
  const text = code ?? (path.endsWith(".wasm") ? wasiRunner : null);
  if (text !== null) givenTexts.set(path, text);
}

export function runMain(path: string, code: string | null, first: string[], then: JS = undefined, prints = false): void {
  E.setPriceOfMemory();
  expectMain(path, code, then !== undefined);
  evaluated.isPrinted = prints;
  preloads = first.slice();
  if (first.length > 0) preloadsFrom = E.imaging.isOn ? sameDirectory() : process.cwd();
  preload(then);
}

export function compileWithoutRunning(path: string): void {
  const parsed = parse(path, null, "", home) as Parsed;
  const around = parsed.around;
  if (around === null) return E.compile(parsed.code, parsed.f);
  const m = moduleOf(parsed, around, home);
  home.provide(path, m);
  m.load();
  m.link();
}

export function exposeLoader(binding: JSObject): void {
  expose(binding, "loadCarriedC", 1, (self, args) => loadCarriedC(text(args.at(0), "path")));
  expose(binding, "resolve", 3, (self, args) => {
    const id = text(args.at(0), "id");
    return givenTexts.has(id) ? id : (resolve(id, text(args.at(1), "from"), E.toBoolean(args.at(2))) ?? undefined);
  });
  expose(binding, "resolveFor", 4, (self, args) =>
    resolveFor(text(args.at(0), "id"), text(args.at(1), "from"), args.at(2) === true, integer(args.at(3), "asker", 0, 4) as Asker),
  );
  expose(binding, "resolvePlainly", 4, (self, args) =>
    resolvePlainly(text(args.at(0), "id"), text(args.at(1), "from"), args.at(2) === true, integer(args.at(3), "asker", 0, 4) as Asker, null),
  );
  expose(binding, "virtualKey", 2, (self, args) => virtualKey(text(args.at(0), "name"), text(args.at(1), "from")) ?? undefined);
  expose(binding, "keyOfBuiltin", 1, (self, args) => keyOfBuiltin(text(args.at(0), "name")) ?? undefined);
  expose(binding, "builtinCalled", 1, (self, args) => {
    const name = nameOfBuiltin(keyOfBuiltin(text(args.at(0), "name")) ?? "/");
    return name === null ? undefined : builtin(name);
  });
  expose(binding, "runMain", 4, (self, args) => {
    const code = args.at(1);
    const preloads = E.iterableToList(args.at(2)).map(name => E.toStr(name));
    return void runMain(text(args.at(0), "path"), typeof code === "string" ? code : null, preloads, args.at(3));
  });
  expose(binding, "runFile", 1, (self, args) => {
    const path = text(args.at(0), "path");
    return void runFileSoon(path === MAIN ? program.path : resolveImport(path, process.cwd() + "/."));
  });
  expose(binding, "forgetModule", 1, (self, args) => void testFile.space.forget(text(args.at(0), "filename")));
  expose(binding, "forgetMocks", 0, () => void mocking.hooks?.clear());
  expose(binding, "forgetImportersToo", 1, (self, args) => {
    if (mocking.hooks !== null) return void mocking.hooks.giveWayTo(text(args.at(0), "filename"));
    for (const path of home.forgetImportersToo(text(args.at(0), "filename"))) home.required.delete(E.keyOfString(path));
    return undefined;
  });
  expose(binding, "isModuleKnown", 1, (self, args) => testFile.space.has(text(args.at(0), "filename")));
  expose(binding, "usePlugins", 1, (self, args) => void (plugins.hooks = E.toObject(args.at(0))));
  expose(binding, "mainPath", 0, mainPath);
  expose(binding, "resolvesElsewhere", 0, () => changed.resolvesElsewhere);
  expose(binding, "shownMain", 0, shownMain);
  expose(binding, "showAsMain", 1, (self, args) => void program.shown.splice(0, 1, args.at(0)));
}
