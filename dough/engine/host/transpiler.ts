"use dough";
// Bun.Transpiler, from runtime/api/JSTranspiler.rs
import { asciiLower, ch, fixedOf } from "dough";
import { Log as DataLog } from "../../bun/ast/log.ts";
import type { ExprData } from "../../bun/js/ast-expr.ts";
import { Expr, ExprTag } from "../../bun/js/ast-expr.ts";
import { EString } from "../../bun/js/ast-e-2.ts";
import type { ImportRecord } from "../../bun/js/ast-import-record.ts";
import { Loader, loaderFromString } from "../../bun/js/ast-loader.ts";
import type { Ast } from "../../bun/js/ast-result.ts";
import { ReplaceableExportKind } from "../../bun/js/ast-runtime.ts";
import { Target } from "../../bun/js/ast-target.ts";
import { LogLevel } from "../../bun/js/ast.ts";
import type { Source } from "../../bun/js/ast.ts";
import { ThrownFailure, attemptFailure } from "../../bun/js/base/failure.ts";
import { Log } from "../../bun/js/base/log.ts";
import type { MsgData } from "../../bun/js/base/log.ts";
import { concatenated, isIdentifier, orderOf, trim } from "../../bun/js/base/text.ts";
import { macros } from "../../bun/js/by-hand.ts";
import { IMPORT_RECORD_FLAGS_IS_INTERNAL, IMPORT_RECORD_FLAGS_IS_UNUSED, lookUpRuntimeMap } from "../../bun/js/tables.ts";
import { retell } from "../../bun/js/transpiler-data.ts";
import { definesOf, isBun } from "../../bun/js/transpiler-defines.ts";
import { Transpiler, sourceOf } from "../../bun/js/transpiler.ts";
import { JSON_OPTS, TSCONFIG_OPTS, parseToRows } from "../../bun/json/document.ts";
import type { JSONOptions } from "../../bun/json/document.ts";
import { Vec8, bytesOf as ascii, display } from "../../bun/rust/bytes.ts";
import type { Bytes } from "../../bun/rust/bytes.ts";
import { BytesMap } from "../../bun/rust/maps.ts";
import * as E from "../index.ts";
import { JSObject, Loose, P } from "../index.ts";
import type { JS } from "../index.ts";
import { exprToJs } from "./formats.ts";
import { Native, refuse, utf8 } from "./net/shared.ts";
import { bytesOf, expose, newError, optionOf, strings } from "./system.ts";

const KINDS = "entry-point-run entry-point-build import-statement require-call dynamic-import require-resolve".split(" ");
const LEVELS = ["error", "warn", "note", "debug", "verbose"];
const REFUSED = [Loader.File, Loader.Napi, Loader.Base64, Loader.Dataurl, Loader.Bunsh, Loader.Sqlite, Loader.SqliteEmbedded, Loader.Html];
const UNPORTED = [Loader.Css, Loader.Wasm, Loader.Md, Loader.Xml];
const isText = (v: JS): boolean => typeof v === "string" || v instanceof E.StringObject;

class JSTranspiler extends Loose {
  loader: Loader = Loader.Jsx;
  level: LogLevel = LogLevel.Warn;
  written: Vec8 = new Vec8();

  constructor(
    shape: E.Shape,
    readonly transpiler: Transpiler,
  ) {
    super(shape);
  }
}

function messageOf(make: JS, data: MsgData, level: string, notes: JS[]): JS {
  const at = data.location;
  let position: JS = null;
  if (at !== null) {
    const made = E.objectWith("lineText", at.lineText === null ? "" : display(at.lineText));
    made.append("file", display(at.file), P.All);
    made.append("namespace", display(at.namespace), P.All);
    made.append("line", at.line, P.All);
    made.append("column", at.column, P.All);
    made.append("length", at.length, P.All);
    made.append("offset", at.offset, P.All);
    position = made;
  }
  return E.call4(make, undefined, data.text, position, level, E.arrayOf(notes));
}

export function throwIfAny(make: JS, log: Log, summary: string): void {
  if (log.warnings + log.errors === 0) return;
  const noteOf = (note: MsgData): JS => messageOf(make, note, "note", []);
  const all = log.msgs.slice(0, 256).map(m => messageOf(make, m.data, LEVELS[m.kind], m.notes.map(noteOf)));
  if (all.length === 1) throw all[0];
  const options = E.newObject();
  options.setProp("cause", undefined);
  throw E.construct(E.realm.intrinsic("AggregateError"), [E.arrayOf(all), summary, options]);
}

function loaderOf(v: JS): Loader | null {
  if (v == null || v === "") return null;
  if (!isText(v)) refuse("loader must be a string");
  const loader = loaderFromString(utf8(E.toStr(v)));
  if (loader === null) refuse("invalid loader - must be js, jsx, tsx, ts, css, json, jsonc, json5, toml, yaml, xml, text, wasm, or md");
  if (REFUSED.includes(loader)) refuse(`loader "${E.toStr(v)}" is not supported in Bun.Transpiler`);
  if (UNPORTED.includes(loader)) throw newError(`loader "${E.toStr(v)}" is not implemented`);
  return loader;
}

/** Null if it is too long for the positions in it to be recorded */
function codeOf(v: JS, method: string): Bytes | null {
  if (isText(v)) return utf8(E.toStr(v));
  if (!(v instanceof E.BufferView || v instanceof E.BufferObject)) refuse(`Expected code to be a string or Uint8Array for '${method}'.`);
  const bytes = bytesOf(v, "code");
  if (bytes.length > 0x7fffffff) return null;
  E.byteCount(bytes.length);
  return bytes.slice();
}

function notTooLong(make: JS, code: Bytes | null, loader: Loader): Bytes {
  if (code !== null && code.length <= 0x7fffffff) return code;
  const name = loader === Loader.Toml ? "TOML" : loader === Loader.Yaml ? "YAML" : loader === Loader.Json5 ? "JSON5" : "JSON";
  const log = new Log();
  log.errorAt(null, -1, (loader > Loader.Tsx ? name + " document" : "File") + " is too large to parse (2 GiB maximum)");
  throw messageOf(make, log.msgs[0].data, "error", []);
}

function entriesOf(v: JS, name: string): [string, JS][] {
  if (!(v instanceof JSObject)) refuse(name + " must be an object");
  return E.enumerableKeys(v).map((key): [string, JS] => [E.toStr(E.keyToValue(key)), E.getV(v, key)]);
}

function definesIn(v: JS): Map<string, string> {
  const all = new Map<string, string>();
  if (v == null || v === "") return all;
  for (const [name, value] of entriesOf(v, "define")) {
    if (!isText(value)) refuse(`define "${name}" must be a JSON string`);
    if (name !== "") all.set(name, E.toStr(value) || '""');
  }
  return all;
}

function jsonOf(text: string, path: string, options: JSONOptions, log: Log): JS {
  const said = new DataLog();
  const source = sourceOf(ascii(path), utf8(text));
  const root = parseToRows(source.contents, said, options, false);
  retell(said, source, log);
  return root === null ? undefined : exprToJs(root);
}

function readTsconfig(t: Transpiler, given: JS, log: Log): void {
  if (given instanceof E.JSArray) refuse("tsconfig must be a string or object");
  const root = isText(given) ? jsonOf(E.toStr(given), "tsconfig.json", TSCONFIG_OPTS, log) : given;
  const options = optionOf(root, "compilerOptions");
  if (!(options instanceof JSObject)) return;
  t.emitDecoratorMetadata = optionOf(options, "emitDecoratorMetadata") === true;
  t.experimentalDecorators = optionOf(options, "experimentalDecorators") === true;
  t.useDefineForClassFields = optionOf(options, "useDefineForClassFields") !== false;
  const members = (name: Atom): Fixed<Bytes> | null => {
    const text = optionOf(options, name);
    if (typeof text !== "string" || text === "") return null;
    const parts = text.split(".").filter(part => part !== "");
    const wrong = parts.length === 0 ? text : parts.find(part => !isIdentifier(utf8(part)));
    if (wrong === undefined) return fixedOf<Bytes>(parts.map((part): Bytes => utf8(part)));
    log.warningAt(null, -1, `Invalid JSX member expression: "${wrong}"`);
    return null;
  };
  t.jsx.factory = members("jsxFactory") ?? t.jsx.factory;
  t.jsx.fragment = members("jsxFragmentFactory") ?? t.jsx.fragment;
  const jsx = optionOf(options, "jsx");
  const pair = typeof jsx === "string" ? lookUpRuntimeMap(utf8(asciiLower(jsx) ?? jsx)) : null;
  if (pair !== null) {
    t.jsx.runtime = pair.runtime;
    t.jsx.development = pair.development ?? t.jsx.development;
  }
  const source = optionOf(options, "jsxImportSource");
  if (typeof source === "string") t.jsx.importFrom(utf8(source));
}

function readMacros(t: Transpiler, given: JS, log: Log): void {
  if (typeof given === "boolean") return void (t.noMacros = !given);
  if (!isText(given) && !(given instanceof JSObject)) refuse("macro must be an object");
  const root = isText(given) ? jsonOf(E.toStr(given), "macros.json", JSON_OPTS, log) : given;
  if (!(root instanceof JSObject)) return;
  for (const [path, names] of entriesOf(root, "macro")) {
    if (!(names instanceof JSObject)) continue;
    const remap = new BytesMap<Bytes>();
    for (const [name, to] of entriesOf(names, "macro")) if (typeof to === "string" && to !== "") remap.set(utf8(name), utf8(to));
    if (remap.size > 0) t.macroRemap.set(utf8(path), remap);
  }
}

function replacementOf(v: JS): ExprData | null {
  if (typeof v === "boolean") return { kind: ExprTag.EBoolean, value: v };
  if (typeof v === "number") return { kind: ExprTag.ENumber, value: v };
  if (v === null) return { kind: ExprTag.ENull };
  if (v === undefined) return { kind: ExprTag.EUndefined };
  return isText(v) ? { kind: ExprTag.EString, value: EString.fromStatic(utf8(E.toStr(v))) } : null;
}

function identifier(name: string): Bytes {
  if (!isIdentifier(utf8(name))) refuse(`"${name}" is not a valid ECMAScript identifier`);
  return utf8(name);
}

function readExports(t: Transpiler, given: JSObject): void {
  const eliminate = optionOf(given, "eliminate") ?? "";
  if (eliminate !== "") {
    if (!(eliminate instanceof E.JSArray)) refuse("exports.eliminate must be an array");
    for (const name of E.listFrom(eliminate)) {
      if (isText(name) && name !== "") t.replaceExports.set(utf8(E.toStr(name)), { kind: ReplaceableExportKind.Delete });
    }
  }
  const replace = optionOf(given, "replace") ?? "";
  if (replace === "") return;
  for (const [name, value] of entriesOf(replace, "replace")) {
    const key = identifier(name);
    const plain = replacementOf(value);
    if (plain !== null) {
      t.replaceExports.set(key, { kind: ReplaceableExportKind.Replace, value: new Expr(-1, plain) });
      continue;
    }
    const pair = value instanceof JSObject ? E.listFrom(value) : [];
    const injected = pair.length === 2 ? replacementOf(pair[1]) : null;
    if (injected === null) refuse("exports.replace values can only be string, null, undefined, number or boolean");
    t.replaceExports.set(key, { kind: ReplaceableExportKind.Inject, name: identifier(E.toStr(pair[0])), value: new Expr(-1, injected) });
  }
}

function oneOf(v: JS, name: string, names: string[], listed: string): int {
  const at = names.indexOf(E.toStr(v));
  if (at < 0) refuse(`${name} must be one of ${listed}`);
  return at;
}

function create(make: JS, given: JS, shape: E.Shape): JSTranspiler {
  if (given != null && !(given instanceof JSObject)) refuse("Expected an object");
  const option = (name: Atom): JS => (given instanceof JSObject ? optionOf(given, name) : undefined);
  const flag = (name: Atom, otherwise: boolean): boolean => E.toBoolean(option(name) ?? otherwise);
  const defines = definesIn(option("define"));
  const loader = loaderOf(option("loader")) ?? Loader.Jsx;
  if (loader > Loader.Tsx) refuse("only JavaScript-like loaders supported for now");
  const named = option("target");
  if (named !== undefined && typeof named !== "string") refuse("TranspilerOptions.target must be a string");
  const target =
    named === "bun"
      ? Target.Bun
      : named === "node"
        ? Target.Node
        : named === "macro" || named === "bun_macro"
          ? Target.BunMacro
          : Target.Browser;
  const env = E.getV(E.realm.global.getProp("process"), "env");
  const nodeEnv = E.toStr(optionOf(env, "BUN_ENV") ?? optionOf(env, "NODE_ENV") ?? "");
  const log = new Log();
  const said = new Log();
  const define = attemptFailure(() => definesOf(defines, [], target, nodeEnv, isBun(target), said));
  if (define instanceof ThrownFailure) {
    throwIfAny(make, said, "Failed to load define");
    throw newError("Failed to load define");
  }
  const t = new Transpiler(target, define);
  t.jsx.development = (defines.get("process.env.NODE_ENV")?.slice(1, -1) ?? nodeEnv) !== "production";
  if (option("tsconfig") != null) readTsconfig(t, option("tsconfig"), log);
  if ((option("macro") ?? "") !== "") readMacros(t, option("macro"), log);
  t.autoImportJsx = flag("autoImportJSX", false);
  t.allowRuntime = flag("allowBunRuntime", false);
  t.inlining = flag("inline", false);
  t.minifyWhitespace = flag("minifyWhitespace", false);
  t.replMode = flag("replMode", false);
  t.deadCodeElimination = flag("deadCodeElimination", true) && !t.replMode;
  const minify = option("minify") ?? "";
  if (typeof minify === "boolean") {
    t.minifyWhitespace = t.minifyIdentifiers = minify;
    t.minifySyntax ||= minify;
  } else if (minify instanceof JSObject) {
    t.minifyWhitespace = E.toBoolean(optionOf(minify, "whitespace") ?? t.minifyWhitespace);
    t.minifySyntax ||= E.toBoolean(optionOf(minify, "syntax"));
    t.minifyIdentifiers = E.toBoolean(optionOf(minify, "identifiers"));
  } else if (minify !== "") refuse("TranspilerOptions.minify must be a boolean or an object");
  const sourcemap = option("sourcemap") ?? false;
  if (typeof sourcemap !== "boolean")
    oneOf(sourcemap, "sourcemap", ["inline", "linked", "external", "none"], '"inline", "linked", "external", or "none"');
  if (option("packages") != null) oneOf(option("packages"), "packages", ["bundle", "external"], '"bundle" or "external"');
  const exports = option("exports");
  if (exports instanceof JSObject) readExports(t, exports);
  t.treeShaking = flag("treeShaking", t.replaceExports.size > 0);
  t.trimUnusedImports = flag("trimUnusedImports", t.treeShaking);
  const made = new JSTranspiler(shape, t);
  made.loader = loader;
  const level = option("logLevel") ?? "";
  if (level !== "")
    made.level = oneOf(level, "logLevel", ["verbose", "debug", "info", "warn", "error"], '"verbose", "debug", "info", "warn", or "error"');
  throwIfAny(make, log, "Failed to create transpiler");
  return made;
}

const nameOfInput = (loader: Loader): Bytes => ascii("input." + ["jsx", "js", "ts", "tsx"][loader]);

function inputOf(self: JSTranspiler, code: Bytes): Source {
  const trimmed = trim(code, " \t\n\r");
  const isLiteral = self.transpiler.replMode && trimmed.length > 0 && trimmed[0] === ch("{") && trimmed[trimmed.length - 1] !== ch(";");
  return sourceOf(nameOfInput(self.loader), isLiteral ? concatenated([ascii("("), code, ascii(")")]) : code);
}

function parsed(make: JS, self: JSTranspiler, source: Source, loader: Loader | null, log: Log, summary: string): Ast {
  const ast = self.transpiler.parse(source, loader ?? self.loader, log);
  throwIfAny(make, log, summary);
  if (ast === null) throw newError("Failed to parse code");
  return ast;
}

function transformed(make: JS, self: JSTranspiler, code: Bytes | null, loader: Loader | null, summary: string): string {
  const source = inputOf(self, notTooLong(make, code, loader ?? self.loader));
  return self.transpiler.whileWorkingOn(source, () => {
    const ast = parsed(make, self, source, loader, new Log(self.level), summary);
    const failed = attemptFailure(() => {
      const out = self.written;
      self.written = new Vec8();
      out.truncate(0);
      self.written = self.transpiler.print(ast, source, true, out, null);
    });
    if (failed instanceof ThrownFailure) E.throwRange("Maximum call stack size exceeded.");
    return display(self.written.view());
  });
}

function importsOf(self: JSTranspiler, records: ImportRecord[]): JS {
  const unwanted = IMPORT_RECORD_FLAGS_IS_INTERNAL | (self.transpiler.trimUnusedImports === true ? IMPORT_RECORD_FLAGS_IS_UNUSED : 0);
  const all = E.newArray([]);
  for (const record of records) {
    if ((record.flags & unwanted) !== 0) continue;
    const entry = E.objectWith("kind", KINDS[record.kind]);
    entry.append("path", display(record.path.text), P.All);
    all.elems.push(entry);
  }
  return all;
}

function newClass(make: JS): JSObject {
  const c = new Native<JSTranspiler>("Transpiler", v => (v instanceof JSTranspiler ? v : null));
  c.method("scan", 2, (self, args) => {
    const code = codeOf(args.at(0), "scan");
    const loader = loaderOf(args.at(1));
    const source = inputOf(self, notTooLong(make, code, loader ?? self.loader));
    return self.transpiler.whileWorkingOn(source, (): JS => {
      const ast = parsed(make, self, source, loader, new Log(), "Parse error");
      const names = ast.namedExports.keys.slice().sort((a, b) => orderOf(a, b));
      const result = E.objectWith("exports", strings(names.map(name => display(name))));
      result.append("imports", importsOf(self, ast.importRecords), P.All);
      return result;
    });
  });
  c.method("scanImports", 2, (self, args) => {
    const code = codeOf(args.at(0), "scanImports");
    const loader = loaderOf(args.at(1)) ?? self.loader;
    if (loader > Loader.Tsx) refuse("Only JavaScript-like files support this fast path");
    const source = sourceOf(nameOfInput(loader), notTooLong(make, code, loader));
    return self.transpiler.whileWorkingOn(source, () => {
      const log = new Log();
      const found = self.transpiler.scanImports(source, loader, log);
      throwIfAny(make, log, "Failed to scan imports");
      return importsOf(self, found.importRecords);
    });
  });
  c.method("transform", 2, (self, args) => {
    const code = codeOf(args.at(0), "transform");
    const loader = loaderOf(args.at(1));
    const promise = E.newPromise();
    E.attempt(
      () => promise.resolve(transformed(make, self, code, loader, "Transform failed")),
      thrown => promise.reject(thrown),
    );
    return promise;
  });
  c.method("transformSync", 2, (self, args) => {
    const code = codeOf(args.at(0), "transformSync");
    const loader =
      args.at(1) instanceof JSObject && !isText(args.at(1)) ? null : loaderOf(typeof args.at(1) === "boolean" ? null : args.at(1));
    if (args.at(2) !== undefined && !(args.at(2) instanceof JSObject))
      refuse("Expected context to be a object or loader for 'transformSync'.");
    return transformed(make, self, code, loader, "Parse error");
  });
  return c.finish(0, (args, shape) => create(make, args.at(0), shape));
}

export function exposeTranspiler(binding: JSObject): void {
  macros.areRefused = () => E.strictness.level === 2;
  expose(binding, "newTranspilerClass", 1, (self, args) => newClass(args.at(0)));
}
