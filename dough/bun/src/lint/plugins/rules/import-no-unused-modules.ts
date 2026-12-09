"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, bytesOf, isSame, isText, kept } from "../../../../rust/bytes.ts";
import { caught, holdsFor, isSomeAnd } from "../../../../rust/core.ts";
import { defined } from "../../../../rust/pointers.ts";
import { beginOnce, endOnce } from "../../../../rust/threads.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { addressOfElement, letters } from "dough";
import { contains } from "../../../bun-core/string/immutable.ts";
import { OfBytes2, OfBytes4 } from "../../../common/manuals.ts";
import { ThrownVecU8 } from "../../../common/records.ts";
import { ExportSpec, ImportSpec } from "../../ast/decl.ts";
import { body, programSpan, settings, span } from "../../ast/index.ts";
import type { Ident } from "../../ast/name.ts";
import { type Pat, PatElem, PatKindTag } from "../../ast/pat.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import type { LanguageOptions, Parser, SourceType } from "../../language.ts";
import { usesTypescriptParser } from "../../linter/globals/index.ts";
import { type Listed, type Modules, modules as modulesModules } from "../../modules.ts";
import { objectBoolOr, objectHas, objectStrings, optionsObject } from "../../options.ts";
import { dirname, joinNormalized, portable } from "../../paths.ts";
import { ExportMaps } from "../import-export-map.ts";
import { ImportedSpecifierKind, recursivePatternCapture } from "../import-export-record.ts";
import { readPkgUp } from "../import-package-path.ts";
import { Resolvers, resolvedFile } from "../import-resolve.ts";
import { Settings } from "../import-settings.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import "../../../model/rustc-hash.ts";
import { HashMap, Values } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { type Json, JsonKind, equalsJson, jsonAsStr, jsonClone, jsonEq, jsonGet, jsonIsTruthy } from "../../../sema/json.ts";

/** Forbid modules without exports, or exports without matching import in another module. */
export class NoUnusedModules implements Value {
  readonly preparedAt: Inline<Lasting<(Pinned<Prepared> | null)[]>, 1>;

  get prepared(): Pinned<Prepared> | null {
    return this.preparedAt[0];
  }

  set prepared(x: Pinned<Prepared> | null) {
    this.preparedAt[0] = x;
  }

  constructor(
    /** `null`: the working directory. */
    readonly src: Pinned<Vec<Bytes>> | null,
    readonly ignoreExports: Inline<Pinned<Vec<Bytes>>>,
    readonly missingExports: boolean,
    readonly unusedExports: boolean,
    readonly ignoreUnusedTypeExports: boolean,
    /** The result of `doPreparation`. Every file in a run belongs to the same project. */
    prepared: Pinned<Prepared> | null,
  ) {
    this.preparedAt = [prepared];
  }

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "no-unused-modules", Kind.Suggestion).getNeedsModules();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts(DECLARATIONS).exportSpecs().finish();
  }

  /** `doPreparation`. If `listFilesToProcess` throws, no files are found. */
  prepare(this: Pinned<NoUnusedModules>, file: File): Prepared {
    const prepared = pinned(
      new Prepared(
        Context.fromLanguage(file.configuredLanguage),
        /* isListed */ false,
        /* ignoredFiles */ HashSet.default2(OfBytes2),
        /* exportList */ HashMap.default2(OfBytes2),
        /* next */ null,
      ),
    );
    const modules = modulesModules(file);
    const maps = ExportMaps.of(file);
    if (!(modules !== null && maps !== null)) return prepared.moved();
    const extensions = pinned(Settings.new(settings(file)).fileExtensions());
    const src = this.src;
    let srcFileList: Pinned<Vec<Listed>> | ThrownVecU8;
    if (src !== null) {
      try {
        const src2 = src.all();
        const src3 = mappedList<Bytes, Bytes>(src2, item => item);
        srcFileList = src3.length === 0 ? new Vec<Listed>() : modules.listFiles(src3.all(), extensions.all());
      } catch (e) {
        if (!(e instanceof ThrownVecU8)) throw e;
        srcFileList = e;
      }
    } else {
      srcFileList = caught((): Pinned<Vec<Listed>> => modules.listFiles([modules.cwd()], extensions.all()), ThrownVecU8);
    }
    let result: Pinned<Vec<Listed>> | ThrownVecU8;
    try {
      const src = this.ignoreExports.all();
      const src2 = mappedList<Bytes, Bytes>(src, item => item);
      result = src2.length === 0 ? new Vec<Listed>() : modules.listFiles(src2.all(), extensions.all());
    } catch (e) {
      if (!(e instanceof ThrownVecU8)) throw e;
      result = e;
    }
    if (!(!(srcFileList instanceof ThrownVecU8) && !(result instanceof ThrownVecU8))) return prepared.moved();
    const ignoredFilesList = result as Pinned<Vec<Listed>>;
    prepared.isListed = true;
    const all = ignoredFilesList.all();
    const set = pinned(HashSet.default2<Bytes, typeof OfBytes2>(OfBytes2));
    for (const item of all) set.insert(item.path.bytes());
    prepared.ignoredFiles.become(set);
    const exportList = pinned(HashMap.default2<Bytes, Pinned<HashMap<Bytes, boolean, typeof OfBytes2>>, typeof OfBytes2>(OfBytes2));
    const importList = pinned(new Vec<Used>());
    for (const listed of srcFileList.all()) {
      if (!!isNodeModule(listed.path.bytes())) continue;
      const exports = pinned(HashMap.default2<Bytes, boolean, typeof OfBytes2>(OfBytes2));
      const currentExports = maps.at(listed.path.bytes());
      if (currentExports !== null) {
        for (const dependency of maps.withDependencies(currentExports).all()) {
          if (dependency === null) continue;
          const names = pinned(new Vec<Bytes>(64));
          names.push(EXPORT_ALL_DECLARATION);
          importList.push(new Used({ kind: CowKind.Borrowed, value: dependency.facts.record.path }, names));
        }
        for (const reexported of maps.reexports(currentExports).all()) {
          const key = reexported.name;
          if (key !== null) exports.insert(kept(keyOf(key)), false);
          const { local, import_: reexport } = reexported;
          if (local !== null && reexport !== null) {
            const names = pinned(new Vec<Bytes>(64));
            names.push(keyOf(local));
            importList.push(new Used({ kind: CowKind.Borrowed, value: reexport.facts.record.path }, names));
          }
        }
        const imports = maps.imports(currentExports).all();
        for (const [path, declarations] of imports) {
          if (isNodeModule(path.bytes())) continue;
          const dependencys = declarations.all();
          const cow: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Owned, value: path };
          const names = pinned(new Vec<Bytes>(64));
          for (const part of dependencys) {
            for (const importedSpecifier of part.importedSpecifiers.all()) {
              let bytes: Bytes;
              switch (importedSpecifier.kind) {
                case ImportedSpecifierKind.Default:
                  bytes = IMPORT_DEFAULT_SPECIFIER;
                  break;
                case ImportedSpecifierKind.Namespace:
                  bytes = IMPORT_NAMESPACE_SPECIFIER;
                  break;
                case ImportedSpecifierKind.Named:
                  bytes = importedSpecifier.value;
                  break;
              }
              names.push(bytes);
            }
          }
          importList.push(new Used(cow, names));
        }
        // "build up export list only, if file is not ignored"
        if (prepared.ignoredFiles.has(listed.path.bytes())) continue;
        for (const key of maps.namespaceNames(currentExports).all()) exports.insert(kept(keyOf(key)), false);
      }
      exports.insert(kept(EXPORT_ALL_DECLARATION), false);
      exports.insert(kept(IMPORT_NAMESPACE_SPECIFIER), false);
      exportList.insert_4<Pinned<HashMap<Bytes, boolean, typeof OfBytes2>>>(listed.path.bytes(), exports);
    }
    // `determineUsage`
    for (const item of importList.all()) {
      const { path, names } = item;
      const all = cowDeref_U8s(path);
      const i = exportList.find(all);
      if (i === null) continue;
      const exports = exportList.rows.values.room[i];
      for (const name of names.all()) {
        const i = exports.find(name);
        if (i !== null) exports.rows.values.room[i] = true;
      }
    }
    const iterator = pinned(exportList.intoIter());
    const map = pinned(HashMap.default2<Bytes, Pinned<HashMap<Bytes, boolean, typeof OfBytes2>>, typeof OfBytes2>(OfBytes2));
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const [k, v] = next;
      map.insert(k, v);
    }
    prepared.exportList.become(map);
    return prepared.moved();
  }

  /** Returns the state as if `file` were the first file linted. */
  withPrepared(this: Pinned<NoUnusedModules>, file: File): Pinned<Prepared> {
    let slot = this.preparedAt;
    let isNew: boolean = false;
    for (;;) {
      const to = slot;
      if (to[0] === null) {
        const turn = beginOnce(addressOfElement(to, 0));
        try {
          if (to[0] === null) {
            to[0] = null;
            isNew = true;
            to[0] = this.prepare(file);
          }
        } finally {
          endOnce(turn);
        }
      }
      const prepared = to[0]!;
      if (isNew || prepared.context.matchesLanguage(file.configuredLanguage)) return prepared;
      slot = prepared.nextAt;
    }
  }

  /** Returns the map that `checkUsage` looks names up in. */
  exportsOf(this: Pinned<NoUnusedModules>, file: File): Pinned<HashMap<Bytes, boolean, typeof OfBytes2>> | null {
    const fileModules = modulesModules(file);
    if (fileModules === null) return null;
    const path = pinned(portable(file.path, file.path));
    const prepared = this.withPrepared(file);
    // A file outside `src` isn't in the list.
    const exports = prepared.exportList.lookUp(path.bytes());
    if (exports === undefined) return null;
    const isExempt = prepared.ignoredFiles.has(path.bytes()) || fileIsInPkg(fileModules, path.bytes());
    return !isExempt ? exports : null;
  }

  checkUsage(
    this: Pinned<NoUnusedModules>,
    node: Span,
    exportedValue: Bytes | null,
    isTypeExport: boolean,
    cx: Pinned<Cx<Pinned<NoUnusedModules>, Pinned<HashMap<Bytes, boolean, typeof OfBytes2>> | null | undefined>>,
  ): void {
    if (isTypeExport && this.ignoreUnusedTypeExports) return;
    if (cx.state === undefined) cx.state = this.exportsOf(cx.base.file);
    const exports = defined(cx.state);
    if (exports === null) return;
    // "special case: export * from", "special case: namespace import"
    const key = EXPORT_ALL_DECLARATION;
    const exportsIsSame = exports.find(key);
    let holds: boolean =
      exportsIsSame !== null &&
      exports.rows.values.room[exportsIsSame] &&
      !(exportedValue !== null && isSame(exportedValue, IMPORT_DEFAULT_SPECIFIER));
    if (!holds) {
      const key = IMPORT_NAMESPACE_SPECIFIER;
      const exportsIsSame = exports.lookUp(key);
      holds = exportsIsSame !== undefined && exportsIsSame;
    }
    let holds2 = holds;
    if (!holds2) {
      if (exportedValue !== null) {
        const key = keyOf(exportedValue);
        const exportsIsSame = exports.lookUp(key);
        holds2 = exportsIsSame !== undefined && exportsIsSame;
      } else {
        holds2 = false;
      }
    }
    if (holds2) return;
    const value = exportedValue !== null && isSame(exportedValue, IMPORT_DEFAULT_SPECIFIER) ? DEFAULT : (exportedValue ?? UNDEFINED);
    cx.report(node, UNUSED).data("value", value).drop();
  }

  static new(options: Lasting<Json[]>): NoUnusedModules {
    const options2 = optionsObject(options, 0);
    let src: Pinned<Vec<Bytes>> | null;
    if (objectHas(options2, "src")) {
      const key = "src";
      src = mappedList<string, Bytes>(objectStrings(options2, key).all(), item => bytesNear(item));
    } else {
      src = null;
    }
    const key = "ignoreExports";
    const list = mappedList<string, Bytes>(objectStrings(options2, key).all(), item => bytesNear(item));
    return new NoUnusedModules(
      src,
      /* ignoreExports */ list.moved(),
      /* missingExports */ objectBoolOr(options2, "missingExports", false),
      /* unusedExports */ objectBoolOr(options2, "unusedExports", false),
      /* ignoreUnusedTypeExports */ objectBoolOr(options2, "ignoreUnusedTypeExports", false),
      /* prepared */ null,
    );
  }

  narrow(this: Pinned<NoUnusedModules>, given: File): On {
    const on = this.unusedExports ? pinned(On.new().withStmts(DECLARATIONS).exportSpecs()) : pinned(On.new());
    if (this.missingExports) return on.finish();
    return on.copy();
  }

  start(this: Pinned<NoUnusedModules>, given: File): Pinned<HashMap<Bytes, boolean, typeof OfBytes2>> | null | undefined | Empty {
    return undefined;
  }

  onStmt(
    this: Pinned<NoUnusedModules>,
    stmt: Stmt,
    cx: Pinned<Cx<Pinned<NoUnusedModules>, Pinned<HashMap<Bytes, boolean, typeof OfBytes2>> | null | undefined>>,
  ): void {
    if (stmt.tag() === StmtTag.ExportDefault) {
      this.checkUsage(stmt.span(), IMPORT_DEFAULT_SPECIFIER, false, cx);
      return;
    }
    if (stmt.isExported()) {
      const node = stmt.exportSpan();
      if (node !== null) {
        if (stmt.isDefaultExport()) {
          this.checkUsage(node, IMPORT_DEFAULT_SPECIFIER, false, cx);
          return;
        }
        forEachDeclarationIdentifier(stmt, (name, isTypeExport) => {
          this.checkUsage(node, name, isTypeExport, cx);
        });
      }
    }
  }

  onExportSpec(
    this: Pinned<NoUnusedModules>,
    specifier: ExportSpec,
    cx: Pinned<Cx<Pinned<NoUnusedModules>, Pinned<HashMap<Bytes, boolean, typeof OfBytes2>> | null | undefined>>,
  ): void {
    this.checkUsage(specifier.span(), specifier.exported().bytes(), false, cx);
  }

  /** `checkExportPresence` */
  finish(
    this: Pinned<NoUnusedModules>,
    cx: Pinned<Cx<Pinned<NoUnusedModules>, Pinned<HashMap<Bytes, boolean, typeof OfBytes2>> | null | undefined>>,
  ): void {
    const file = cx.base.file;
    if (body(file).some(Stmt, stmt => exportsSomething(stmt))) return;
    if (this.unusedExports) {
      const prepared = this.withPrepared(file);
      const path = pinned(portable(file.path, file.path));
      if (!prepared.isListed) return;
      if (prepared.ignoredFiles.has(path.bytes())) return;
      if (importsFromItself(file, path.bytes(), prepared.exportList.has(path.bytes()))) return;
    }
    const first = body(file).first(Stmt);
    let node: Span;
    if (first !== null) {
      node = first.exportSpan() ?? first.span();
    } else if (first === null && usesTypescriptParser(file)) {
      node = programSpan(file);
    } else {
      // espree's `Program` spans the whole text if there are no tokens.
      node = span(file);
    }
    cx.report(node, NO_EXPORTS).onExit(true).drop();
  }
}

const NO_EXPORTS: Message = Message.new("", "No exports found");

const UNUSED: Message = Message.new("", "exported declaration '{{value}}' not used within other modules");

const EXPORT_ALL_DECLARATION: Bytes = bytesOf("ExportAllDeclaration");

const IMPORT_NAMESPACE_SPECIFIER: Bytes = bytesOf("ImportNamespaceSpecifier");

const IMPORT_DEFAULT_SPECIFIER: Bytes = bytesOf("ImportDefaultSpecifier");

const DEFAULT: Bytes = bytesOf("default");

/** How upstream prints the `name` of a node that has none. */
const UNDEFINED: Bytes = bytesOf("undefined");

const DECLARATIONS: Lasting<StmtTag[]> = [
  StmtTag.Var,
  StmtTag.Fn,
  StmtTag.Class,
  StmtTag.Interface,
  StmtTag.TypeAlias,
  StmtTag.Enum,
  StmtTag.ExportDefault,
];

/** The parts of the linted file's configuration that decide how the other files are found and parsed. */
class Context implements Value {
  constructor(
    readonly settings: Json,
    readonly parserOptions: Json,
    readonly parser: Parser,
    readonly sourceType: SourceType,
    public ecmaVersion: u32,
    readonly jsx: boolean,
    readonly experimentalDecorators: boolean,
    readonly isEslint8: boolean,
  ) {}

  moved(): Context {
    return new Context(
      this.settings,
      this.parserOptions,
      this.parser,
      this.sourceType,
      this.ecmaVersion,
      this.jsx,
      this.experimentalDecorators,
      this.isEslint8,
    );
  }

  static fromLanguage(language: Pinned<LanguageOptions>): Context {
    "use inline";
    return new Context(
      language.settings,
      jsonClone(language.parserOptions),
      language.parser,
      language.sourceType,
      language.ecmaVersion,
      language.jsx,
      language.experimentalDecorators,
      language.eslint8 !== null,
    );
  }

  matchesLanguage(this: Pinned<Context>, language: Pinned<LanguageOptions>): boolean {
    return (
      this.parser === language.parser &&
      this.sourceType === language.sourceType &&
      this.ecmaVersion === language.ecmaVersion &&
      this.jsx === language.jsx &&
      this.experimentalDecorators === language.experimentalDecorators &&
      this.isEslint8 === (language.eslint8 !== null) &&
      equalsJson(this.settings, language.settings) &&
      jsonEq(this.parserOptions, language.parserOptions)
    );
  }
}

/** The state upstream keeps across files. Upstream updates it with every file it lints, for editors. This doesn't. */
class Prepared implements Value {
  readonly nextAt: Inline<Lasting<(Pinned<Prepared> | null)[]>, 1>;

  get next(): Pinned<Prepared> | null {
    return this.nextAt[0];
  }

  set next(x: Pinned<Prepared> | null) {
    this.nextAt[0] = x;
  }

  constructor(
    readonly context: Inline<Pinned<Context>>,
    /** If false, upstream throws, so nothing is reported. */
    public isListed: boolean,
    readonly ignoredFiles: Inline<Pinned<HashSet<Bytes, typeof OfBytes2>>>,
    readonly exportList: Inline<Pinned<HashMap<Bytes, Pinned<HashMap<Bytes, boolean, typeof OfBytes2>>, typeof OfBytes2>>>,
    /** The same state for a different context. */
    next: Pinned<Prepared> | null,
  ) {
    this.nextAt = [next];
  }

  moved(): Prepared {
    return new Prepared(this.context.moved(), this.isListed, this.ignoredFiles.moved(), this.exportList.moved(), this.next);
  }
}

/** One entry in a value of `importList`. */
class Used implements Value {
  constructor(
    readonly path: Cow<Bytes, Pinned<Buf>>,
    readonly names: Pinned<Vec<Bytes>>,
  ) {}
}

function isNodeModule(path: Bytes): boolean {
  return contains(path, letters("/node_modules/"));
}

/** Returns the `exportList` key for a name. */
function keyOf(name: Bytes): Bytes {
  "use inline";
  if (isSame(name, DEFAULT)) return IMPORT_DEFAULT_SPECIFIER;
  return name;
}

/** `pkg[name]`, if it's truthy. */
function fieldOf(pkg: Json, name: Bytes): Json | null {
  "use inline";
  const json = jsonGet(pkg, name);
  return json !== null && jsonIsTruthy(json) ? json : null;
}

/**
 * `fileIsInPkg`. Returns false where upstream throws, which is when there's no `package.json` or a value isn't a
 * string.
 */
function fileIsInPkg(modules: Modules, file: Bytes): boolean {
  const pkgUp = readPkgUp(modules, file);
  if (pkgUp === null) return false;
  const [pkg, path] = pkgUp;
  const json = jsonGet(pkg, letters("private"));
  if (json !== null && json.kind === JsonKind.Bool && json.value) return false;
  const basePath = dirname(path.bytes());
  const pkgField = fieldOf(pkg, letters("bin"));
  let holds: boolean;
  if (pkgField !== null) {
    if (pkgField.kind === JsonKind.Object) {
      const values = pkgField.value;
      const all = values.all();
      let found: boolean = false;
      for (const [, pkgField] of all) {
        const str = jsonAsStr(pkgField);
        if (str !== null) {
          const buffer = pinned(joinNormalized(basePath, str));
          if (isSame(buffer.bytes(), file)) {
            found = true;
            break;
          }
        }
      }
      holds = found;
    } else if (pkgField.kind === JsonKind.Array) {
      const values = pkgField.value;
      const all = values.all();
      let found: boolean = false;
      for (const item of all) {
        const str = jsonAsStr(item);
        if (str !== null) {
          const buffer = pinned(joinNormalized(basePath, str));
          if (isSame(buffer.bytes(), file)) {
            found = true;
            break;
          }
        }
      }
      holds = found;
    } else {
      const str = jsonAsStr(pkgField);
      holds = str !== null && holdsFor(pinned(joinNormalized(basePath, str)), buffer => isSame(buffer.bytes(), file));
    }
  } else {
    holds = false;
  }
  let holds2 = holds;
  if (!holds2) {
    const pkgField = fieldOf(pkg, letters("browser"));
    if (pkgField !== null) {
      if (pkgField.kind === JsonKind.Object) {
        const values = pkgField.value;
        const all = values.all();
        let found: boolean = false;
        for (const [, pkgField] of all) {
          const str = jsonAsStr(pkgField);
          if (str !== null) {
            const buffer = pinned(joinNormalized(basePath, str));
            if (isSame(buffer.bytes(), file)) {
              found = true;
              break;
            }
          }
        }
        holds2 = found;
      } else if (pkgField.kind === JsonKind.Array) {
        const values = pkgField.value;
        const all = values.all();
        let found: boolean = false;
        for (const item of all) {
          const str = jsonAsStr(item);
          if (str !== null) {
            const buffer = pinned(joinNormalized(basePath, str));
            if (isSame(buffer.bytes(), file)) {
              found = true;
              break;
            }
          }
        }
        holds2 = found;
      } else {
        const str = jsonAsStr(pkgField);
        holds2 = str !== null && holdsFor(pinned(joinNormalized(basePath, str)), buffer => isSame(buffer.bytes(), file));
      }
    } else {
      holds2 = false;
    }
  }
  if (holds2) return true;
  const pkgField2 = fieldOf(pkg, letters("main"));
  return (
    pkgField2 !== null &&
    isSomeAnd(jsonAsStr(pkgField2), str => holdsFor(pinned(joinNormalized(basePath, str)), buffer => isSame(buffer.bytes(), file)))
  );
}

/** `forEachDeclarationIdentifier`. The callback gets the name, `null` for `undefined`, and `isTypeDeclaration`. */
function forEachDeclarationIdentifier(declaration: Stmt, cb: (a: Bytes | null, b: boolean) => void): void {
  const kind = declaration.kind();
  let id: Ident | null;
  let isTypeDeclaration: boolean;
  switch (kind.kind) {
    case StmtKindTag.Fn: {
      const it = kind.value;
      if (it.hasBody()) {
        id = it.getName();
        isTypeDeclaration = false;
        break;
      }
      return;
    }
    case StmtKindTag.Class:
      id = kind.value.getName();
      isTypeDeclaration = false;
      break;
    case StmtKindTag.Interface:
      id = kind.value.getName();
      isTypeDeclaration = true;
      break;
    case StmtKindTag.TypeAlias:
      id = kind.value.getName();
      isTypeDeclaration = true;
      break;
    case StmtKindTag.Enum:
      id = kind.value.getName();
      isTypeDeclaration = true;
      break;
    case StmtKindTag.Var: {
      const declarations = kind.value;
      for (const declarator of declarations.each(VarDecl)) forEachIdentifierOf(declarator.pat(), cb);
      return;
    }
    default:
      return;
  }
  if (id !== null) cb(id.bytes(), isTypeDeclaration);
}

/** The same for a declarator's `id`. */
function forEachIdentifierOf(id: Pat, cb: (a: Bytes | null, b: boolean) => void): void {
  const kind = id.kind();
  if (kind.kind === PatKindTag.Object) {
    recursivePatternCapture(id, pattern => {
      const name = pattern.asIdent();
      if (name !== null) {
        cb(name.bytes(), false);
        return;
      }
    });
    return;
  }
  if (kind.kind === PatKindTag.Array) {
    const elements = kind.value;
    for (const element of elements.each(PatElem)) {
      // Upstream throws on a hole.
      const it = element.pat();
      const pattern = it !== null ? (it.kind().kind !== PatKindTag.Missing ? it : null) : null;
      if (pattern === null) continue;
      const isIdentifier = !element.isRest() && element.default() === null;
      const ident = pattern.asIdent();
      const name = ident !== null && isIdentifier ? ident : null;
      cb(name !== null ? name.bytes() : null, false);
    }
    return;
  }
  const ident = id.asIdent();
  cb(ident !== null ? ident.bytes() : null, false);
}

/** True if `updateExportUsage` finds a name in this top-level statement. */
function exportsSomething(stmt: Stmt): boolean {
  const kind = stmt.kind();
  if (kind.kind === StmtKindTag.ExportDefault) return true;
  if (kind.kind === StmtKindTag.ExportNamed) {
    const export_ = kind.value;
    return !export_.items().isEmpty(ExportSpec);
  }
  if (!stmt.isExported()) return false;
  if (stmt.isDefaultExport()) return true;
  let hasName: boolean = false;
  forEachDeclarationIdentifier(stmt, (given, given2) => {
    hasName = true;
  });
  return hasName;
}

/**
 * True if `updateImportUsage` would add an export to the file's own list, which happens when the file imports
 * something from itself that it didn't import when `doPreparation` read it.
 */
function importsFromItself(file: File, path: Bytes, isPrepared: boolean): boolean {
  const resolvers = Resolvers.of(settings(file));
  const maps = ExportMaps.of(file);
  if (!(resolvers !== null && maps !== null)) return false;
  const newImports = pinned(HashMap.default2<Bytes, boolean, typeof OfBytes4>(OfBytes4));
  let hasDefault: boolean = false;
  for (const stmt of body(file).each(Stmt)) {
    const kind = stmt.kind();
    if (kind.kind !== StmtKindTag.Import) continue;
    const import_ = kind.value;
    const resolved = resolvers.resolve(file, import_.spec().bytes(), false);
    const resolvedPath = resolvedFile(resolved);
    if (!(resolvedPath !== null && !isNodeModule(resolvedPath))) continue;
    const isItself = isSame(resolvedPath, path);
    const more = isItself && import_.default() !== null;
    hasDefault ||= more;
    for (const importSpec of import_.named().each(ImportSpec)) {
      const k = importSpec.imported().bytes();
      newImports.insert(k, isItself);
    }
  }
  if (!hasDefault) {
    const room = pinned(new Values<Bytes, boolean, boolean>(newImports.iter<boolean, boolean>()));
    let found: boolean = false;
    for (;;) {
      const next = room.next<boolean, boolean>();
      if (next === null) break;
      if (next) {
        found = true;
        break;
      }
    }
    if (!found) return false;
  }
  const oldImports = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
  let hadDefault: boolean = false;
  const exportMap = isPrepared ? maps.at(path) : undefined;
  const currentExports = exportMap !== undefined ? exportMap : null;
  if (currentExports !== null) {
    for (const reexported of maps.reexports(currentExports).all()) {
      const { local, import_: reexport } = reexported;
      if (local !== null && isText(local, "default") && reexport !== null) hadDefault ||= isSame(reexport.facts.record.path, path);
      else if (local !== null && reexport !== null) oldImports.insert(local);
    }
    const imports = maps.imports(currentExports).all();
    for (const [importedPath, declarations] of imports) {
      if (isNodeModule(importedPath.bytes())) continue;
      for (const part of declarations.all()) {
        for (const specifier of part.importedSpecifiers.all()) {
          switch (specifier.kind) {
            case ImportedSpecifierKind.Default:
              hadDefault ||= isSame(importedPath.bytes(), path);
              break;
            case ImportedSpecifierKind.Namespace:
              break;
            case ImportedSpecifierKind.Named: {
              const name = specifier.value;
              oldImports.insert(name);
              break;
            }
          }
        }
      }
    }
  }
  if (hasDefault && !hadDefault) return true;
  const iterator = pinned(newImports.iter<boolean, boolean>());
  let found: boolean = false;
  for (;;) {
    const next = iterator.next();
    if (next === null) break;
    if (next[1]) {
      if (!oldImports.has(next[0])) {
        found = true;
        break;
      }
    }
  }
  return found;
}
