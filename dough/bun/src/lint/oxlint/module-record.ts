"use on demand";
"use among threads";
import { orderOfBytes, utf8Of } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, kept } from "../../../rust/bytes.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { debugText } from "../../../rust/texts.ts";
import { Vec, mappedList, pinned, searchBy, vecOf } from "../../../rust/vec.ts";
import { ch, latin1, letters, u64 } from "dough";
import { indexOfAny } from "../../bun-core/string/immutable.ts";
import { sortSliceUnstable_BoxU8s } from "../../collections/index-sort.ts";
import { OfBytes4 } from "../../common/manuals.ts";
import { ExportSpec, type Import, ImportSpec, ModuleNameKind } from "../ast/decl.ts";
import { type Iter, body } from "../ast/index.ts";
import { type Ident, type Name, OfNameName } from "../ast/name.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../ast/stmt.ts";
import {
  Flavor,
  ImportEntry as ModulesImportEntry,
  type ImportName,
  ImportNameKind,
  IndirectExportEntry,
  type ModuleId,
  type Modules,
  ModulesRecord,
  OfModulesModuleId,
  Request,
  type Resolved,
  modules,
  requestsOf,
} from "../modules.ts";
import { HashOrder, hashOfStr, isFull } from "./hash-order.ts";
import {
  ImportEntry as Import_ImportEntry,
  type ImportImportName,
  ImportImportNameKind,
  defaultKeywordSpan,
  exportDeclarationSpan,
  isExportDeclaration,
  isTypeExportDeclaration,
} from "./import.ts";
import type { File } from "../runner.ts";
import { hashbrownTableOrder } from "../semantic/table-of-oxc.ts";
import { Span } from "../span.ts";
import { hasModuleSyntax } from "../utils/oxlint.ts";
import { Utf8Chunks } from "../../model/core/str/lossy.ts";
import "../../model/rustc-hash.ts";
import { type Entry, EntryKind, HashMap, Keys, type VacantEntry } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { FLAGS_ABSTRACT, FLAGS_AMBIENT } from "../../sema/hir.ts";

class NameSpan implements Value {
  constructor(
    readonly name: Name,
    readonly span: Span,
  ) {}

  static from(ident: Ident): NameSpan {
    "use inline";
    return new NameSpan(ident.name, ident.span());
  }
}

/** The name that an `export .. from` entry has in the other module. */
export const enum ExportImportNameKind {
  Name,
  /** `export * as a from "m"` */
  All,
  /** `export * from "m"` */
  AllButDefault,
  Null,
}
export type ExportImportName =
  | { readonly kind: ExportImportNameKind.Name; readonly value: NameSpan }
  | { readonly kind: ExportImportNameKind.All }
  | { readonly kind: ExportImportNameKind.AllButDefault }
  | { readonly kind: ExportImportNameKind.Null };

export const enum ExportExportNameKind {
  Name,
  /** The `default` in `export default ..`. */
  Default,
  /** `export * from "m"` */
  Null,
}
export type ExportExportName =
  | { readonly kind: ExportExportNameKind.Name; readonly value: NameSpan }
  | { readonly kind: ExportExportNameKind.Default; readonly value: Span }
  | { readonly kind: ExportExportNameKind.Null };

function exportExportNameDefaultExportSpan(self: ExportExportName): Span | null {
  if (self.kind === ExportExportNameKind.Default) return self.value;
  if (self.kind === ExportExportNameKind.Name) {
    const name = self.value;
    if (name.name.is("default")) return name.span;
  }
  return null;
}

export class ExportEntry implements Value {
  constructor(
    /** For an `export { a }` where `a` is imported, this is the `import` statement. */
    readonly statementSpan: Span,
    /** The specifier, the declaration without its `export`, or the whole `export *` statement. */
    readonly span: Span,
    readonly moduleRequest: NameSpan | null,
    readonly importName: ExportImportName,
    readonly exportName: ExportExportName,
    public isType: boolean,
  ) {}
}

/** A statement with a module specifier. */
export class RequestedModule implements Value {
  constructor(
    readonly statementSpan: Span,
    /** The specifier. */
    readonly span: Span,
    /** `import type`, `export type` */
    readonly isType: boolean,
    readonly isImport: boolean,
  ) {}
}

export class ModuleRecord implements Value {
  constructor(
    readonly importEntries: Inline<Pinned<Vec<Import_ImportEntry>>>,
    readonly localExportEntries: Inline<Pinned<Vec<Pinned<ExportEntry>>>>,
    readonly indirectExportEntries: Inline<Pinned<Vec<Pinned<ExportEntry>>>>,
    readonly starExportEntries: Inline<Pinned<Vec<Pinned<ExportEntry>>>>,
    /** The span of each name's last export. */
    readonly exportedBindings: Inline<Pinned<HashMap<Name, Span, typeof OfNameName>>>,
  ) {}

  moved(): ModuleRecord {
    return new ModuleRecord(
      this.importEntries.moved(),
      this.localExportEntries.moved(),
      this.indirectExportEntries.moved(),
      this.starExportEntries.moved(),
      this.exportedBindings.moved(),
    );
  }

  static new(file: File): ModuleRecord {
    const all = pinned(new Vec<Import_ImportEntry>());
    for (const stmt of body(file).each(Stmt)) {
      const kind = stmt.kind();
      const declaration: Import | null = kind.kind === StmtKindTag.Import ? kind.value : null;
      if (declaration === null) continue;
      const ident = declaration.default();
      const importImportNames: Lasting<ImportImportName[]> = ident !== null ? [{ kind: ImportImportNameKind.Default, value: ident }] : [];
      const namespace = declaration.namespace();
      const importImportNames2: Lasting<ImportImportName[]> =
        namespace !== null ? [{ kind: ImportImportNameKind.NamespaceObject, value: namespace }] : [];
      const iterator: Pinned<Iter<ImportSpec>> = declaration.named().iter();
      for (const importImportName of importImportNames) all.push(new Import_ImportEntry(declaration, importImportName));
      for (const item of importImportNames2) all.push(new Import_ImportEntry(declaration, item));
      for (let next: ImportSpec | null = iterator.next(ImportSpec); next !== null; next = iterator.next(ImportSpec)) {
        all.push(new Import_ImportEntry(declaration, { kind: ImportImportNameKind.Name, value: next }));
      }
    }
    const record = pinned(
      new ModuleRecord(
        /* importEntries */ all.moved(),
        /* localExportEntries */ new Vec<Pinned<ExportEntry>>(),
        /* indirectExportEntries */ new Vec<Pinned<ExportEntry>>(),
        /* starExportEntries */ new Vec<Pinned<ExportEntry>>(),
        /* exportedBindings */ HashMap.default2(OfNameName),
      ),
    );
    // The first import of each name.
    const imported = pinned(HashMap.default2<Name, Import_ImportEntry, typeof OfNameName>(OfNameName));
    const importEntrys = record.importEntries.all();
    for (let i = importEntrys.length - 1; i >= 0; i--) {
      const entry = importEntrys[i];
      imported.insert(entry.localName().name, entry);
    }
    for (const stmt of body(file).each(Stmt)) record.addExportsOf(stmt, imported);
    return record.moved();
  }

  addExportsOf(this: Pinned<ModuleRecord>, stmt: Stmt, imported: Pinned<HashMap<Name, Import_ImportEntry, typeof OfNameName>>): void {
    const kind = stmt.kind();
    switch (kind.kind) {
      case StmtKindTag.ExportStar: {
        const spec = kind.spec;
        const alias = kind.alias;
        const typeOnly = kind.typeOnly;
        const alias2 = alias !== null ? NameSpan.from(alias) : null;
        const f = (name: Name | null): NameSpan | null => {
          if (name === null) return null;
          const span = stmt.moduleSpecifierSpan();
          if (span === null) return null;
          return new NameSpan(name, span);
        };
        const span = stmt.span();
        const base = pinned(
          new ExportEntry(
            /* statementSpan */ exportDeclarationSpan(stmt),
            span,
            /* moduleRequest */ null,
            { kind: ExportImportNameKind.Null },
            alias2 !== null ? { kind: ExportExportNameKind.Name, value: alias2 } : { kind: ExportExportNameKind.Null },
            /* isType */ typeOnly,
          ),
        );
        const entry = pinned(
          new ExportEntry(
            base.statementSpan,
            base.span,
            /* moduleRequest */ f(spec),
            alias2 !== null ? { kind: ExportImportNameKind.All } : { kind: ExportImportNameKind.AllButDefault },
            base.exportName,
            base.isType,
          ),
        );
        if (alias2 !== null) {
          this.exportedBindings.insert(alias2.name, alias2.span);
          this.indirectExportEntries.push(entry);
          return;
        }
        this.starExportEntries.push(entry);
        return;
      }
      case StmtKindTag.ExportDefault: {
        const span = kind.value.outerSpan();
        const exportName: ExportExportName = { kind: ExportExportNameKind.Default, value: defaultKeywordSpan(stmt) };
        this.localExportEntries.push(
          new ExportEntry(
            /* statementSpan */ exportDeclarationSpan(stmt),
            span,
            /* moduleRequest */ null,
            { kind: ExportImportNameKind.Null },
            exportName,
            /* isType */ false,
          ),
        );
        return;
      }
      case StmtKindTag.ExportNamed: {
        const export_ = kind.value;
        const spec = export_.spec();
        const f = (name: Name | null): NameSpan | null => {
          if (name === null) return null;
          const span = stmt.moduleSpecifierSpan();
          if (span === null) return null;
          return new NameSpan(name, span);
        };
        const moduleRequest = f(spec !== null && export_.hasFrom() ? spec : null);
        for (const specifier of export_.items().each(ExportSpec)) {
          const exported = NameSpan.from(specifier.exported());
          const name = NameSpan.from(specifier.local());
          this.exportedBindings.insert(exported.name, exported.span);
          const isType = specifier.isTypeOnly() || export_.isTypeOnly();
          const entry = pinned(
            new ExportEntry(
              /* statementSpan */ exportDeclarationSpan(stmt),
              specifier.span(),
              /* moduleRequest */ null,
              { kind: ExportImportNameKind.Null },
              { kind: ExportExportNameKind.Name, value: exported },
              isType,
            ),
          );
          if (moduleRequest !== null) {
            this.indirectExportEntries.push(
              new ExportEntry(
                entry.statementSpan,
                entry.span,
                moduleRequest,
                { kind: ExportImportNameKind.Name, value: name },
                entry.exportName,
                entry.isType,
              ),
            );
            continue;
          }
          const it = imported.lookUp(name.name);
          let importName: [Import_ImportEntry, NameSpan] | null;
          if (it !== undefined) {
            const importName2 = it.importName;
            let importEntry: [Import_ImportEntry, NameSpan] | null;
            switch (importName2.kind) {
              case ImportImportNameKind.Name: {
                const imported = importName2.value;
                importEntry = [it, NameSpan.from(imported.imported())];
                break;
              }
              case ImportImportNameKind.Default: {
                const local = importName2.value;
                // Like oxc's parser, use the local name, not `default`.
                importEntry = [it, NameSpan.from(local)];
                break;
              }
              case ImportImportNameKind.NamespaceObject:
                importEntry = null;
                break;
            }
            importName = importEntry;
          } else {
            importName = null;
          }
          if (importName !== null) {
            const [import_, importName2] = importName;
            this.indirectExportEntries.push(
              new ExportEntry(
                import_.declaration.stmt().span(),
                entry.span,
                moduleRequestOf(import_),
                { kind: ExportImportNameKind.Name, value: importName2 },
                entry.exportName,
                import_.isType(),
              ),
            );
          } else {
            this.localExportEntries.push(entry);
          }
        }
        return;
      }
    }
    if (stmt.isDefaultExport()) {
      const isType =
        kind.kind === StmtKindTag.Fn
          ? !kind.value.hasBody() || (stmt.flags() & FLAGS_AMBIENT) !== 0
          : kind.kind === StmtKindTag.Class
            ? (stmt.flags() & (FLAGS_AMBIENT | FLAGS_ABSTRACT)) !== 0
            : true;
      const exportName: ExportExportName = { kind: ExportExportNameKind.Default, value: defaultKeywordSpan(stmt) };
      const span = stmt.spanWithoutExport();
      this.localExportEntries.push(
        new ExportEntry(
          /* statementSpan */ exportDeclarationSpan(stmt),
          span,
          /* moduleRequest */ null,
          { kind: ExportImportNameKind.Null },
          exportName,
          isType,
        ),
      );
      return;
    }
    if (isExportDeclaration(stmt)) {
      const span = stmt.spanWithoutExport();
      const isType = isTypeExportDeclaration(stmt);
      let id: Ident | null;
      switch (kind.kind) {
        case StmtKindTag.Var: {
          const declarators = kind.value;
          for (const declarator of declarators.each(VarDecl)) {
            declarator.pat().forEachBinding(id => {
              const name = id.asIdent();
              if (name !== null) {
                const name2 = new NameSpan(name, id.span());
                this.exportedBindings.insert(name2.name, name2.span);
                this.localExportEntries.push(
                  new ExportEntry(
                    /* statementSpan */ exportDeclarationSpan(stmt),
                    span,
                    /* moduleRequest */ null,
                    { kind: ExportImportNameKind.Null },
                    { kind: ExportExportNameKind.Name, value: name2 },
                    isType,
                  ),
                );
                return;
              }
            });
          }
          id = null;
          break;
        }
        case StmtKindTag.Fn:
          id = kind.value.getName();
          break;
        case StmtKindTag.Class:
          id = kind.value.getName();
          break;
        case StmtKindTag.TypeAlias:
          id = kind.value.getName();
          break;
        case StmtKindTag.Interface:
          id = kind.value.getName();
          break;
        case StmtKindTag.Enum:
          id = kind.value.getName();
          break;
        case StmtKindTag.ImportEquals:
          id = kind.value.getName();
          break;
        case StmtKindTag.Module: {
          const module = kind.value;
          const name = module.getName();
          if (name.kind === ModuleNameKind.Ident) id = name.value;
          else id = null;
          break;
        }
        default:
          id = null;
      }
      if (id !== null) {
        const id2 = id as Ident;
        const name = NameSpan.from(id2);
        this.exportedBindings.insert(name.name, name.span);
        this.localExportEntries.push(
          new ExportEntry(
            /* statementSpan */ exportDeclarationSpan(stmt),
            span,
            /* moduleRequest */ null,
            { kind: ExportImportNameKind.Null },
            { kind: ExportExportNameKind.Name, value: name },
            isType,
          ),
        );
      }
    }
  }

  /**
   * The `default` in the first `export default ..` or `export { a as default }`. If there's none, the `default` in
   * the first re-export.
   */
  exportDefault(this: Pinned<ModuleRecord>): Span | null {
    const all = this.localExportEntries.all();
    const exportEntrys = this.indirectExportEntries.all();
    let found: Span | null = null;
    outer: {
      for (const item of all) {
        const exportSpan = exportExportNameDefaultExportSpan(item.exportName);
        if (exportSpan !== null) {
          found = exportSpan;
          break outer;
        }
      }
      for (const exportEntry of exportEntrys) {
        const exportSpan = exportExportNameDefaultExportSpan(exportEntry.exportName);
        if (exportSpan !== null) {
          found = exportSpan;
          break outer;
        }
      }
    }
    return found;
  }

  /** The parts of the record that rules read while they lint another file. */
  toRemote(this: Pinned<ModuleRecord>, file: File): ModulesRecord {
    const iterator: Pinned<Keys<Name, Span, Span>> = new Keys<Name, Span, Span>(this.exportedBindings.iter<Span, Span>());
    const exportedBindings = pinned(new Vec<Bytes>());
    for (let next = iterator.next(); next !== null; next = iterator.next()) exportedBindings.push(kept(next.bytes()));
    sortSliceUnstable_BoxU8s(exportedBindings.all());
    const moduleSyntax = hasModuleSyntax(file);
    const hasExportDefault = this.exportDefault() !== null;
    const importEntrys = this.importEntries.all();
    const vec = pinned(new Vec<ModulesImportEntry>());
    vec.reserve(importEntrys.length);
    for (const importEntry of importEntrys) {
      const moduleRequest = kept(importEntry.declaration.spec().bytes());
      const importName = importEntry.importName;
      let importName2: ImportName;
      switch (importName.kind) {
        case ImportImportNameKind.Name: {
          const specifier = importName.value;
          specifier.imported().name.bytes();
          importName2 = { kind: ImportNameKind.Name };
          break;
        }
        case ImportImportNameKind.NamespaceObject:
          importName2 = { kind: ImportNameKind.NamespaceObject };
          break;
        case ImportImportNameKind.Default:
          importName2 = { kind: ImportNameKind.Default };
          break;
      }
      const localName = importEntry.localName().name.bytes();
      vec.push(new ModulesImportEntry(moduleRequest, importName2, kept(localName)));
    }
    const importEntries = vec.all();
    const exportEntrys = this.indirectExportEntries.all();
    const vec2 = pinned(new Vec<IndirectExportEntry>());
    for (const exportEntry of exportEntrys) {
      const f = (it: Pinned<ExportEntry>): IndirectExportEntry | null => {
        const moduleRequest = it.moduleRequest;
        if (moduleRequest === null) return null;
        const bytes = kept(moduleRequest.name.bytes());
        const importName = it.importName;
        const importNameBytes = importName.kind === ExportImportNameKind.Name ? kept(importName.value.name.bytes()) : null;
        const exportName = it.exportName;
        if (exportName.kind !== ExportExportNameKind.Name) return null;
        const name = exportName.value;
        return new IndirectExportEntry(bytes, importNameBytes, kept(name.name.bytes()));
      };
      const indirectExportEntry = f(exportEntry);
      if (indirectExportEntry === null) continue;
      vec2.push(indirectExportEntry);
    }
    const indirectExportEntries = vec2.all();
    const exportEntrys2 = this.starExportEntries.all();
    const vec3 = pinned(new Vec<Bytes>());
    for (const item of exportEntrys2) {
      const f = (it: Pinned<ExportEntry>): Bytes | null => {
        const moduleRequest = it.moduleRequest;
        if (moduleRequest === null) return null;
        return kept(moduleRequest.name.bytes());
      };
      const f2 = f(item);
      if (f2 === null) continue;
      vec3.push(f2);
    }
    return new ModulesRecord(
      moduleSyntax,
      hasExportDefault,
      exportedBindings.all(),
      importEntries,
      indirectExportEntries,
      /* starExportEntries */ vec3.all(),
    );
  }
}

function moduleRequest(declaration: Import): NameSpan {
  return new NameSpan(declaration.spec(), declaration.specSpan() ?? Span.default());
}

/** `ModuleRecord.requestedModules`, grouped by specifier, in order of first appearance. */
export function requestedModules(file: File): Vec<[Name, Pinned<Vec<RequestedModule>>]> {
  const all = pinned(new Vec<[Name, Pinned<Vec<RequestedModule>>]>());
  const positions = pinned(HashMap.default2<Name, usize, typeof OfNameName>(OfNameName));
  for (const stmt of body(file).each(Stmt)) {
    const kind = stmt.kind();
    let name: Name | null;
    let isType: boolean;
    switch (kind.kind) {
      case StmtKindTag.Import: {
        const import_ = kind.value;
        name = import_.spec();
        isType = import_.isTypeOnly();
        break;
      }
      case StmtKindTag.ExportNamed: {
        const export_ = kind.value;
        const spec = export_.spec();
        name = spec !== null && export_.hasFrom() ? spec : null;
        isType = export_.isTypeOnly();
        break;
      }
      case StmtKindTag.ExportStar: {
        const spec = kind.spec;
        const typeOnly = kind.typeOnly;
        name = spec;
        isType = typeOnly;
        break;
      }
      default:
        continue;
    }
    const span = stmt.moduleSpecifierSpan();
    if (!(name !== null && span !== null)) continue;
    const at = positions.getOrInsertWith(name, () => {
      all.push([name, new Vec<RequestedModule>(64)]);

      return all.length - 1;
    });
    if (at < all.length) {
      const requests = all.room[at][1];
      requests.push(new RequestedModule(stmt.span(), span, isType, stmt.tag() === StmtTag.Import));
    }
  }
  return all.moved();
}

/**
 * Reorders `requested` from source order to the order in which oxlint iterates over its `requestedModules`. That's an
 * `FxHashMap` collected from another `FxHashMap`, which the parser fills one specifier at a time.
 */
export function inHashOrder<T>(requested: Pinned<Vec<[Name, T]>>): Vec<[Name, T]> {
  const parserMap = pinned(HashOrder.new<[u64, usize]>());
  const all = requested.all();
  for (let at = 0; at < all.length; at++) {
    const name = all[at][0];
    const hash = hashOfStr(name.bytes());
    parserMap.insert(hash, [hash, at]);
  }
  const collected = pinned(HashOrder.withCapacity<usize>(requested.length));
  let order: Pinned<Vec<u32>> = hashbrownTableOrder(parserMap.hashes.all(), parserMap.capacity);
  if (parserMap.wasInsertAgain && isFull(parserMap.items.length, parserMap.capacity)) {
    const moved = mappedList<u32, u32>(order.all(), item => (item < parserMap.hashes.length ? parserMap.hashes.room[item] : 0));
    const grown = pinned(hashbrownTableOrder(moved.all(), parserMap.items.length + 1));
    const all = grown.all();
    const vec = pinned(new Vec<u32>());
    for (const item of all) {
      if (item >= order.length) continue;
      vec.push(order.room[item]);
    }
    order = vec;
  }
  for (const item of order.all()) {
    if (item >= parserMap.items.length) continue;
    const parserMapItem = parserMap.items.room[item];
    const hash = parserMapItem[0];
    collected.insert(hash, parserMapItem[1]);
  }
  let order2: Pinned<Vec<u32>> = hashbrownTableOrder(collected.hashes.all(), collected.capacity);
  if (collected.wasInsertAgain && isFull(collected.items.length, collected.capacity)) {
    const moved = mappedList<u32, u32>(order2.all(), item => (item < collected.hashes.length ? collected.hashes.room[item] : 0));
    const grown = pinned(hashbrownTableOrder(moved.all(), collected.items.length + 1));
    const all = grown.all();
    const vec = pinned(new Vec<u32>());
    for (const item of all) {
      if (item >= order2.length) continue;
      vec.push(order2.room[item]);
    }
    order2 = vec;
  }
  const all2 = order2.all();
  const names = requested.all();
  const vec = pinned(new Vec<[Name, T] | null>());
  vec.reserve(names.length);
  for (const name of names) vec.push(name);
  const vec2 = pinned(new Vec<[Name, T]>());
  for (const item of all2) {
    if (item >= collected.items.length) continue;
    const f = (at: usize): [Name, T] | null => {
      if (at >= vec.length) return null;
      const old = vec.room[at];
      vec.room[at] = null;
      return old;
    };
    const name = f(collected.items.room[item]);
    if (name === null) continue;
    vec2.push(name);
  }
  return vec2.moved();
}

/**
 * Reorders `entries` from the order in which oxlint inserts their names into an `FxHashMap` to that map's iteration
 * order.
 */
export function inMapOrder(entries: Pinned<Vec<[Name, Pinned<Vec<Span>>]>>): Vec<[Name, Pinned<Vec<Span>>]> {
  const map = pinned(HashOrder.new<usize>());
  const all = entries.all();
  for (let at = 0; at < all.length; at++) {
    const name = all[at][0];
    map.insert(hashOfStr(name.bytes()), at);
  }
  let order: Pinned<Vec<u32>> = hashbrownTableOrder(map.hashes.all(), map.capacity);
  if (map.wasInsertAgain && isFull(map.items.length, map.capacity)) {
    const moved = mappedList<u32, u32>(order.all(), item => (item < map.hashes.length ? map.hashes.room[item] : 0));
    const grown = pinned(hashbrownTableOrder(moved.all(), map.items.length + 1));
    const all = grown.all();
    const vec = pinned(new Vec<u32>());
    for (const item of all) {
      if (item >= order.length) continue;
      vec.push(order.room[item]);
    }
    order = vec;
  }
  const orderAll = order.all();
  const names = entries.all();
  const vec = pinned(new Vec<[Name, Pinned<Vec<Span>>] | null>());
  vec.reserve(names.length);
  for (const name of names) vec.push(name);
  const vec2 = pinned(new Vec<[Name, Pinned<Vec<Span>>]>());
  for (const item of orderAll) {
    if (item >= map.items.length) continue;
    const f = (at: usize): [Name, Pinned<Vec<Span>>] | null => {
      if (at >= vec.length) return null;
      const old = vec.room[at];
      vec.room[at] = null;
      return old;
    };
    const names = f(map.items.room[item]);
    if (names === null) continue;
    vec2.push(names);
  }
  return vec2.moved();
}

function moduleRequestOf(entry: Import_ImportEntry): NameSpan {
  return moduleRequest(entry.declaration);
}

/**
 * oxlint's resolver strips a query and a fragment: `./a?raw` and `./a#b` resolve as `./a`. A `#` with no query before
 * it can also be part of a file name, so the first path returned keeps it, and the second is the fallback without it.
 */
function pathsOf(specifier: Bytes): [Bytes, Bytes | null] {
  const x = indexOfAny(1 <= specifier.length ? cut(specifier, 1) : NOTHING, letters("?#"));
  if (x !== null) {
    const at = x + 1;
    if (at < specifier.length && specifier[at] === ch("#")) return [specifier, at <= specifier.length ? cut(specifier, 0, at) : null];
  }
  if (x !== null) {
    const at = x + 1;
    return [at <= specifier.length ? cut(specifier, 0, at) : specifier, null];
  }
  return [specifier, null];
}

/**
 * A rule that needs other files calls this first. While the module graph is incomplete, it records the file's exports
 * and requests, and has the file linted again if it has any requests. In that case it returns true, and there's
 * nothing to report yet.
 */
export function isWaitingForModules(file: File): boolean {
  const fileModules = modules(file);
  if (!(fileModules !== null && !fileModules.isComplete())) return false;
  fileModules.recordExports(file, file => ModuleRecord.new(file).toRemote(file));
  const requests = pinned(requestsOf(file, Flavor.Oxlint));
  const withoutFragment = pinned(new Vec<Request>());
  const all = requests.all();
  for (let i = 0; i < all.length; i++) {
    const [first, second] = pathsOf(all[i].specifier);
    all[i] = all[i].withSpecifier(first);
    if (second !== null)
      withoutFragment.push(
        new Request(/* specifier */ second, all[i].span, all[i].line, all[i].kind, all[i].isOnlyImportingTypes, all[i].mayReexportItself),
      );
  }
  requests.add(withoutFragment.all());
  withoutFragment.length = 0;
  if (requests.length !== 0) fileModules.record(file.path, requests.all(), true, Flavor.Oxlint);
  return requests.length !== 0;
}

/** Another file and its record. */
export class Loaded implements Value {
  constructor(
    readonly modules: Modules,
    readonly module: ModuleId,
    readonly record: Pinned<ModulesRecord>,
  ) {}

  /** `resolvedAbsolutePath` */
  path(): Bytes {
    return this.modules.path(this.module);
  }

  getLoadedModule(specifier: Bytes): Loaded | null {
    return load(this.modules, this.path(), specifier);
  }

  /** `exportedBindings.containsKey(name)` */
  exports(name: Bytes): boolean {
    "use inline";
    return !(searchBy(this.record.exportedBindings, it => orderOfBytes(it, name)) instanceof ThrownUsize);
  }
}

/**
 * `moduleRecord.getLoadedModule(specifier)` for the linted file. `specifier` must appear in one of its `import`s or
 * `export .. from`s. `null` if there's no such file, if it isn't JavaScript or TypeScript, or if it can't be parsed.
 */
export function getLoadedModule(file: File, specifier: Bytes): Loaded | null {
  "use inline";
  const fileModules = modules(file);
  if (fileModules === null) return null;
  return load(fileModules, file.path, specifier);
}

function load(modules: Modules, from: Bytes, specifier: Bytes): Loaded | null {
  const [first, second] = pathsOf(specifier);
  const resolve = modules.resolve(from, first, false);
  let resolved: Resolved | null;
  if (resolve !== null) {
    resolved = resolve;
  } else {
    const f = (): Resolved | null => {
      if (second === null) return null;
      return modules.resolve(from, second, false);
    };
    resolved = f();
  }
  if (resolved === null) return null;
  const module = resolved.module;
  const record = modules.recordOf(module);
  if (record === null) return null;
  return new Loaded(modules, module, record);
}

export function starExportsContains(
  self: Pinned<HashMap<ModuleId, Pinned<HashSet<Bytes, typeof OfBytes4>>, typeof OfModulesModuleId>>,
  module: Loaded,
  name: Bytes,
): boolean {
  if (module.record.starExportEntries.length === 0) return false;
  const entry: Entry<
    ModuleId,
    Pinned<HashSet<Bytes, typeof OfBytes4>>,
    VacantEntry<ModuleId, Pinned<HashSet<Bytes, typeof OfBytes4>>>
  > = self.entry(module.module);
  let hashSet: Pinned<HashSet<Bytes, typeof OfBytes4>>;
  if (entry.kind === EntryKind.Occupied) {
    const it = entry.value;
    hashSet = it.rows.values.room[it.at];
  } else {
    const it = entry.value;
    const iter = module.module;
    const set = pinned(HashSet.default2<ModuleId, typeof OfModulesModuleId>(OfModulesModuleId));
    set.extend2_5<u32, typeof OfModulesModuleId>([iter]);
    const names = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
    const pending = pinned(vecOf([module]));
    while (pending.length > 0) {
      const at = pending.pop();
      for (const remote of at.record.starExportEntries) {
        const atRemote = at.getLoadedModule(remote);
        if (atRemote === null) continue;
        if (set.insert(atRemote.module)) {
          for (const exportedBinding of atRemote.record.exportedBindings) names.insert(exportedBinding);
          pending.push(atRemote);
        }
      }
    }
    hashSet = it.insert(names);
  }
  const names = hashSet;
  return names.has(name);
}

/** `{name:?}` in a message: double-quoted and escaped like Rust's `Debug` for strings. */
export function debug(name: Bytes): string {
  let text: string = "";
  const iterator: Pinned<Utf8Chunks> = new Utf8Chunks(name);
  for (let chunk = iterator.next(); chunk !== null; chunk = iterator.next()) {
    text += latin1(chunk.valid);
    if (chunk.invalid.length !== 0) text += utf8Of(65533);
  }
  return debugText(text);
}
