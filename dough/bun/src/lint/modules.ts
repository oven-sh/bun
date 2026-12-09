"use on demand";
"use among threads";
import { Buf, trimAsciiStart } from "../../rust/buf.ts";
import { type Bytes, cut } from "../../rust/bytes.ts";
import { orderOf } from "../../rust/core.ts";
import { either } from "../../rust/lists.ts";
import { Vec, mappedList, pinned } from "../../rust/vec.ts";
import { bitOf, letters, u64 } from "dough";
import { indexOf } from "../bun-core/string/immutable.ts";
import { findJsLineBreak } from "../bun-core/string/immutable/whitespace.ts";
import { sortIndicesUnstable, sortSliceUnstableByKey } from "../collections/index-sort.ts";
import { atomEq, partsHashOne, u32Cmp, u32Hash } from "../common/answers.ts";
import { ExportSpec, ImportSpec } from "./ast/decl.ts";
import { Expr, ExprKindTag } from "./ast/expr.ts";
import { type Iter, body } from "./ast/index.ts";
import { type Name, OfNameName } from "./ast/name.ts";
import { Stmt, StmtKindTag } from "./ast/stmt.ts";
import type { LanguageOptions } from "./language.ts";
import { type File, groupedExpr } from "./runner.ts";
import type { Span } from "./span.ts";
import type { Cow } from "../model/alloc/borrow.ts";
import type { DynAny } from "../model/core/any.ts";
import "../model/rustc-hash.ts";
import { HashMap } from "../model/std/collections/hash/map.ts";
import { HashSet } from "../model/std/collections/hash/set.ts";
import type { SemaAtom } from "../sema/atom.ts";
import { ExprTag } from "../sema/hir.ts";
import type { Json } from "../sema/json.ts";

export abstract class Modules {
  abstract isComplete(): boolean;
  abstract record(a: Bytes, b: Lasting<Request[]>, c: boolean, d: Flavor): void;
  abstract resolveBy(a: () => ResolveBy): void;
  abstract recordExports(a: File, b: (a: File) => Pinned<ModulesRecord>): void;
  abstract followPackages(): void;
  abstract recordOf(a: u32): Pinned<ModulesRecord> | null;
  abstract find(a: Bytes): u32 | null;
  abstract resolve(a: Bytes, b: Bytes, c: boolean): Resolved | null;
  abstract path(a: u32): Bytes;
  abstract isPathOf(a: u32, b: Bytes): boolean;
  abstract imports(a: u32): Lasting<Import[]>;
  abstract component(a: u32): u32;
  abstract resolveFile(a: Bytes, b: Bytes, c: boolean, d: Lookup): Pinned<Buf> | null;
  abstract cwd(): Bytes;
  abstract exists(a: Bytes): boolean;
  abstract read(a: Bytes): Cow<Bytes, Pinned<Buf>> | null;
  abstract listFiles(a: Lasting<Bytes[]>, b: Lasting<Bytes[]>): Pinned<Vec<Listed>>;
  abstract facts(a: Bytes, b: Pinned<LanguageOptions>, c: Reader): DynAny | null;
  abstract esModuleInterop(a: Bytes): boolean;
  abstract packageJson(a: Bytes): Json | null;
}

/** The tool whose definition of a module's imports is followed. It's the same for every file of a run. */
export const enum Flavor {
  EslintPluginImport,
  Oxlint,
}

/** oxlint doesn't count `import("m")` as an import. */
function flavorIgnoresDynamicImports(self: Flavor): boolean {
  return self === Flavor.Oxlint;
}

/**
 * oxlint resolves like Node.js, and tries JavaScript extensions before TypeScript ones. For `./a.js` it also finds
 * `./a.ts` but not `./a.tsx`, and for `./a` it doesn't find `./a.d.ts`.
 */
export function flavorResolvesAsNode(self: Flavor): boolean {
  return self === Flavor.Oxlint;
}

/** For oxlint a module that imports itself is a cycle. */
export function flavorCountsSelfImports(self: Flavor): boolean {
  return self === Flavor.Oxlint;
}

/** A file in the graph: a linted file, or one that a linted file imports directly or transitively. */
export type ModuleId = u32;

export const enum RequestKind {
  /** `import .. from "m"`, `export .. from "m"` */
  Static,
  /** `import("m")` */
  Dynamic,
  /** Anything else that a rule needs resolved and read, like `require("m")`. The module doesn't count as imported. */
  Other,
}

/** One module specifier in a file. */
export class Request implements Value {
  constructor(
    readonly specifier: Bytes,
    /** The specifier's span. */
    readonly span: Span,
    /** The 1-based line the specifier starts on. Not set with `Flavor.Oxlint`. */
    readonly line: u32,
    readonly kind: RequestKind,
    /** `import type`, `import { type A, type B }`, `export type * from`. What else counts depends on the `Flavor`. */
    readonly isOnlyImportingTypes: boolean,
    /**
     * With [`Flavor.Oxlint`]: true if a statement with this specifier re-exports names, as in `export { a } from
     * "m"`, `export * as a from "m"`, or `import { a } from "m"` together with `export { a }`. If `"m"` is the module
     * itself, that doesn't count as a self-import.
     */
    readonly mayReexportItself: boolean,
  ) {}

  withLine(value: u32): Request {
    "use inline";
    return new Request(this.specifier, this.span, /* line */ value, this.kind, this.isOnlyImportingTypes, this.mayReexportItself);
  }

  withIsOnlyImportingTypes(value: boolean): Request {
    "use inline";
    return new Request(this.specifier, this.span, this.line, this.kind, /* isOnlyImportingTypes */ value, this.mayReexportItself);
  }

  withMayReexportItself(value: boolean): Request {
    "use inline";
    return new Request(this.specifier, this.span, this.line, this.kind, this.isOnlyImportingTypes, /* mayReexportItself */ value);
  }

  withSpecifier(value: Bytes): Request {
    "use inline";
    return new Request(/* specifier */ value, this.span, this.line, this.kind, this.isOnlyImportingTypes, this.mayReexportItself);
  }
}

/** A `Request` whose module has been resolved. */
export class Declaration implements Value {
  constructor(
    readonly specifier: Bytes,
    readonly line: u32,
    readonly isDynamic: boolean,
    readonly isOnlyImportingTypes: boolean,
  ) {}
}

/** All of a module's imports of one other module. */
export class Import implements Value {
  constructor(
    public module: ModuleId,
    readonly declarations: Inline<Pinned<Vec<Declaration>>>,
  ) {}

  moved(): Import {
    return new Import(this.module, this.declarations.moved());
  }

  become(this: Pinned<Import>, other: Import): void {
    this.module = other.module;
    this.declarations.become(other.declarations);
  }
}

export class Resolved implements Value {
  constructor(readonly module: ModuleId) {}
}

/**
 * The parts of another file's module record that oxlint's rules read: its top-level imports and exports, without
 * spans.
 */
export class ModulesRecord implements Value {
  constructor(
    /** True if it has an `import`, an `export` or an `import.meta`. */
    public hasModuleSyntax: boolean,
    readonly hasExportDefault: boolean,
    /** The names of its own exports. Sorted, without duplicates. */
    readonly exportedBindings: Lasting<Bytes[]>,
    readonly importEntries: Lasting<ImportEntry[]>,
    /** `export { a } from "m"`, `export * as a from "m"`, and `export { a }` where `a` is imported. */
    readonly indirectExportEntries: Lasting<IndirectExportEntry[]>,
    /** The specifier of each `export * from "m"`. */
    readonly starExportEntries: Lasting<Bytes[]>,
  ) {}
}

export class ImportEntry implements Value {
  constructor(
    readonly moduleRequest: Bytes,
    readonly importName: ImportName,
    readonly localName: Bytes,
  ) {}
}

export const enum ImportNameKind {
  Name,
  NamespaceObject,
  Default,
}
export type ImportName =
  { readonly kind: ImportNameKind.Name } | { readonly kind: ImportNameKind.NamespaceObject } | { readonly kind: ImportNameKind.Default };

export class IndirectExportEntry implements Value {
  constructor(
    readonly moduleRequest: Bytes,
    /** `null` for `export * as a from "m"`. */
    readonly importName: Bytes | null,
    readonly exportName: Bytes,
  ) {}
}

/** One of eslint-plugin-import's resolvers. */
export const enum LookupKind {
  /** eslint-import-resolver-typescript, with its `project` option verbatim. */
  TypeScript,
  /** eslint-import-resolver-node, with its `extensions`. */
  Node,
  /** The same, with `paths` (verbatim) and `moduleDirectory`. */
  NodeWith,
}
export type Lookup =
  | { readonly kind: LookupKind.TypeScript; readonly value: Pinned<Vec<Bytes>> }
  | { readonly kind: LookupKind.Node; readonly value: Pinned<Vec<Bytes>> }
  | {
      readonly kind: LookupKind.NodeWith;
      readonly extensions: Pinned<Vec<Bytes>>;
      readonly paths: Pinned<Vec<Bytes>>;
      readonly moduleDirectories: Pinned<Vec<Bytes>>;
    };

/** A file found by `Modules.listFiles`. */
export class Listed implements Value {
  constructor(
    /** Absolute. */
    readonly path: Pinned<Buf>,
  ) {}
}

/** `Modules.resolveBy` */
export class ResolveBy implements Value {
  constructor(
    readonly resolve: (a: Modules, b: Bytes, c: Bytes, d: boolean) => Pinned<Buf> | null,
    /**
     * Takes a path and that file's text. Returns false if the file's imports are unknown, in which case it's treated
     * as importing nothing.
     */
    readonly isKnown: (a: Bytes, b: Bytes) => boolean,
  ) {}
}

/** How a plugin reads a file other than the one being linted. */
export class Reader implements Value {
  constructor(
    /** Returns true if a file with this text should be parsed at all. */
    readonly shouldParse: (a: Bytes) => boolean,
    readonly read: (a: File) => DynAny,
  ) {}
}

/**
 * The module graph. `null` if the file is linted on its own, in which case a rule that needs the graph reports
 * nothing.
 */
export function modules(self: File): Modules | null {
  "use inline";
  self.sink.hasRequestedModules = true;
  return self.modules;
}

export function setModules(self: File, modules: Modules): void {
  self.modules = modules;
}

/**
 * A module's imports: every `import("m")`, then the top-level `import`s and `export .. from`s. That's
 * eslint-plugin-import's order.
 */
export function requestsOf(file: File, flavor: Flavor): Vec<Request> {
  // `line` holds the offset until `setLines` replaces it.
  const requests = pinned(new Vec<Request>());
  const hasDynamicImports = !flavorIgnoresDynamicImports(flavor) && mayHaveImportCall(file.hir.text);
  const exprs = hasDynamicImports ? mappedList<u32, Expr>(file.exprsOf(ExprTag.ImportCall), item => groupedExpr(file, item)).all() : null;
  const all: Lasting<Lasting<Expr[]>[]> = exprs !== null ? [exprs] : [];
  for (const part of all) {
    for (const e of part) {
      const kind = e.kind();
      if (kind.kind === ExprKindTag.ImportCall) {
        const source = kind.args.first(Expr);
        if (source !== null) {
          const specifier = source.asString();
          if (specifier !== null)
            requests.push(
              new Request(
                specifier.bytes(),
                source.span(),
                /* line */ source.span().start,
                RequestKind.Dynamic,
                /* isOnlyImportingTypes */ false,
                /* mayReexportItself */ false,
              ),
            );
        }
      }
    }
  }
  sortSliceUnstableByKey(requests.all(), it => it.line, u32Cmp);
  if (flavor === Flavor.EslintPluginImport) {
    addStaticRequests(file, requests);
    setLines(file.hir.text, requests.all());
  } else {
    // Nothing reads the lines with this flavor.
    addOxlintStaticRequests(file, requests);
  }
  return requests.moved();
}

/**
 * True if some `import` in `text` is followed by something other than a name, a string, a `{` or a `*`. Scanning the
 * text is far cheaper than building the index of expressions by kind, and few files have an `import()`.
 */
function mayHaveImportCall(text: Bytes): boolean {
  let rest = text;
  for (;;) {
    const at = indexOf(rest, letters("import"));
    if (at === null) break;
    rest = cut(rest, at + 6);
    const all = trimAsciiStart(rest);
    if (all.length > 0 && (all[0] === 40 || all[0] === 46 || all[0] === 47)) return true;
  }
  return false;
}

function addStaticRequests(file: File, requests: Pinned<Vec<Request>>): void {
  for (const stmt of body(file).each(Stmt)) {
    const kind = stmt.kind();
    let specifier: Name | null;
    let isOnlyImportingTypes: boolean;
    switch (kind.kind) {
      case StmtKindTag.Import: {
        const import_ = kind.value;
        const hasValues = import_.default() !== null || import_.namespace() !== null;
        const named = import_.named();
        const areAllTypes = !hasValues && !named.isEmpty(ImportSpec) && named.every(ImportSpec, importSpec => !!importSpec.isTypeOnly());
        specifier = import_.spec();
        isOnlyImportingTypes = import_.isTypeOnly() || areAllTypes;
        break;
      }
      case StmtKindTag.ExportNamed:
        // eslint-plugin-import doesn't check `exportKind` here.
        specifier = kind.value.spec();
        isOnlyImportingTypes = false;
        break;
      case StmtKindTag.ExportStar: {
        const spec = kind.spec;
        const typeOnly = kind.typeOnly;
        specifier = spec;
        isOnlyImportingTypes = typeOnly;
        break;
      }
      default:
        continue;
    }
    const span = stmt.moduleSpecifierSpan();
    if (specifier !== null && span !== null)
      requests.push(
        new Request(
          specifier.bytes(),
          span,
          /* line */ span.start,
          RequestKind.Static,
          isOnlyImportingTypes,
          /* mayReexportItself */ false,
        ),
      );
  }
}

/**
 * oxlint's `requestedModules`, in source order. oxlint decides whether only types are imported for all statements
 * with the same specifier together: they must import or re-export at least one name, and all of those names must be
 * types. `import "m"`, `import {} from "m"` and `export * from "m"` have no names.
 */
function addOxlintStaticRequests(file: File, requests: Pinned<Vec<Request>>): void {
  const first = requests.length;
  // For each request: the specifier, whether the statement has names, whether any of them is a value, and whether it
  // exports them.
  const names = pinned(new Vec<[Name, boolean, boolean, boolean]>(512));
  let exported: Pinned<HashSet<Name, typeof OfNameName>> | null = null;
  for (const stmt of body(file).each(Stmt)) {
    const kind = stmt.kind();
    let specifier: Name | null;
    let types: usize;
    let values: usize;
    switch (kind.kind) {
      case StmtKindTag.Import: {
        const import_ = kind.value;
        const whole = bitOf(import_.default() !== null) + bitOf(import_.namespace() !== null);
        let count = 0;
        for (const it of import_.named().each(ImportSpec)) {
          if (!it.isTypeOnly()) continue;
          count++;
        }
        const all = whole + import_.named().getLen(ImportSpec);
        specifier = import_.spec();
        types = import_.isTypeOnly() ? all : count;
        values = import_.isTypeOnly() ? 0 : all - count;
        break;
      }
      case StmtKindTag.ExportNamed: {
        const export_ = kind.value;
        let count = 0;
        for (const item of export_.items().each(ExportSpec)) {
          if (!item.isTypeOnly()) continue;
          count++;
        }
        const all = export_.items().getLen(ExportSpec);
        specifier = export_.spec();
        types = export_.isTypeOnly() ? all : count;
        values = export_.isTypeOnly() ? 0 : all - count;
        break;
      }
      case StmtKindTag.ExportStar: {
        const spec = kind.spec;
        const alias = kind.alias;
        const typeOnly = kind.typeOnly;
        const names = bitOf(alias !== null);
        specifier = spec;
        types = typeOnly ? names : 0;
        values = typeOnly ? 0 : names;
        break;
      }
      default:
        continue;
    }
    const span = stmt.moduleSpecifierSpan();
    if (specifier !== null && span !== null) {
      const x = types + values > 0;
      const x2 = values > 0;
      const kind = stmt.kind();
      let holds: boolean;
      if (kind.kind === StmtKindTag.Import) {
        const import_ = kind.value;
        const it = import_.default();
        let holds2: boolean;
        if (it !== null) {
          const local = it.name;
          if (exported === null) {
            const iterator: Pinned<Iter<Stmt>> = body(file).iter();
            const set = pinned(HashSet.default2<Name, typeof OfNameName>(OfNameName));
            for (let stmt: Stmt | null = iterator.next(Stmt); stmt !== null; stmt = iterator.next(Stmt)) {
              const kind = stmt.kind();
              const list = kind.kind === StmtKindTag.ExportNamed && kind.value.spec() === null ? kind.value.items() : null;
              if (list === null) continue;
              for (const exportSpec of list.each(ExportSpec)) {
                const value = exportSpec.local().name;
                set.insert(value);
              }
            }
            exported = set;
          }
          const exported2 = exported;
          holds2 = exported2.has(local);
        } else {
          holds2 = false;
        }
        let holds3 = holds2;
        if (!holds3) {
          let found: boolean = false;
          for (const it of import_.named().each(ImportSpec)) {
            const local = it.local().name;
            if (exported === null) {
              const iterator: Pinned<Iter<Stmt>> = body(file).iter();
              const set = pinned(HashSet.default2<Name, typeof OfNameName>(OfNameName));
              for (let stmt: Stmt | null = iterator.next(Stmt); stmt !== null; stmt = iterator.next(Stmt)) {
                const kind = stmt.kind();
                const list = kind.kind === StmtKindTag.ExportNamed && kind.value.spec() === null ? kind.value.items() : null;
                if (list === null) continue;
                for (const exportSpec of list.each(ExportSpec)) {
                  const value = exportSpec.local().name;
                  set.insert(value);
                }
              }
              exported = set;
            }
            const exported2 = exported;
            if (exported2.has(local)) {
              found = true;
              break;
            }
          }
          holds3 = found;
        }
        holds = holds3;
      } else {
        holds = types + values > 0;
      }
      names.push([specifier, x, x2, holds]);
      requests.push(
        new Request(
          specifier.bytes(),
          span,
          /* line */ span.start,
          RequestKind.Static,
          /* isOnlyImportingTypes */ false,
          /* mayReexportItself */ false,
        ),
      );
    }
  }
  if (names.length <= 32) {
    const all = names.all();
    const count = Math.min(requests.length - first, all.length);
    for (let i = 0; i < count; i++) {
      const specifier = all[i][0];
      const names2 = names.all();
      const found = names2.some(item => {
        if (!item[0].eq2(specifier)) return false;
        return item[1];
      });
      let holds = found;
      if (holds) {
        const found = names2.some(item => {
          if (!item[0].eq2(specifier)) return false;
          return item[2];
        });
        holds = !found;
      }
      requests.room[first + i] = requests.room[first + i].withIsOnlyImportingTypes(holds);
      const found2 = names2.some(item => {
        if (!item[0].eq2(specifier)) return false;
        return item[3];
      });
      requests.room[first + i] = requests.room[first + i].withMayReexportItself(found2);
    }
    return;
  }
  // The same as above with a hash map, for a file with many requests.
  const bySpecifier = pinned(HashMap.default2<Name, [boolean, boolean, boolean], typeof OfNameName>(OfNameName));
  const all = names.all();
  for (const [specifier, hasNames, hasValues, exportsNames] of all) {
    const one = bySpecifier.findOrInsert(specifier, [false, false, false]);
    bySpecifier.rows.values.room[one] = [
      either(bySpecifier.rows.values.room[one][0], hasNames),
      either(bySpecifier.rows.values.room[one][1], hasValues),
      either(bySpecifier.rows.values.room[one][2], exportsNames),
    ];
  }
  const names2 = names.all();
  const count = Math.min(requests.length - first, names2.length);
  for (let i = 0; i < count; i++) {
    const specifier = names2[i][0];
    const eq2 = bySpecifier.find(specifier);
    const [hasNames, hasValues, exportsNames]: [boolean, boolean, boolean] =
      eq2 !== null ? bySpecifier.rows.values.room[eq2] : [false, false, false];
    requests.room[first + i] = requests.room[first + i].withIsOnlyImportingTypes(hasNames && !hasValues);
    requests.room[first + i] = requests.room[first + i].withMayReexportItself(exportsNames);
  }
}

/**
 * Replaces the offset stored in each `Request.line` with the line number. It only scans the text up to the last
 * offset, which is a small part of most files.
 */
export function setLines(text: Bytes, requests: Lasting<Request[]>): void {
  const end = requests.length;
  const order = pinned(new Vec<u32>(128));
  order.reserve(end);
  for (let item = 0; item < end; item++) order.push(item);
  sortIndicesUnstable(order.all(), (a, b) => {
    return orderOf(requests[a].line, requests[b].line);
  });
  let line: u32 = 1;
  let lineEnd: usize = 0;
  for (const at of order.all()) {
    const offset = requests[at].line;
    // `lineEnd` is the end of the last line break found so far.
    for (;;) {
      const x = lineEnd <= offset && offset <= text.length ? findJsLineBreak(cut(text, lineEnd, offset)) : null;
      if (x === null) break;
      const [start, len] = x;
      line = (line + 1) >>> 0;
      lineEnd += start + len;
    }
    requests[at] = requests[at].withLine(line);
  }
}

export class OfModulesModuleId {
  static hashOne(self: ModuleId): u64 {
    "use inline";
    return partsHashOne<u32>(self, u32Hash);
  }

  static eq(self: SemaAtom, other: SemaAtom): boolean {
    "use inline";
    return atomEq(self, other);
  }
}
