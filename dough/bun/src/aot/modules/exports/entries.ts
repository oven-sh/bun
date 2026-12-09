"use on demand";
"use among threads";
import { Vec, mappedList, partitionPoint, pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { forEachMut2 } from "../../ir/parallel.ts";
import { ExportStatement } from "../bindings.ts";
import { CommonJsImport } from "../commonjs-exports.ts";
import { type SitePart, SitePartKind, WrittenPart } from "../failures.ts";
import { type ImportedItem, ImportedItemKind, findImportedValueSite, mayNameValue } from "../imports.ts";
import { type BindInput, findLibraryFiles } from "../index.ts";
import type { ModuleSet } from "../module-set.ts";
import { ModuleRefKind } from "../plan.ts";
import { type FileScan, ScannedSiteKind, type Scans, importPhase, isReplacedByObject } from "../requests.ts";
import type { ImportPhase } from "../../../codegen/aot-schema.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { KNOWN_default, type SemaAtom, atomIsSome, export_equals } from "../../../sema/atom.ts";
import {
  type BoundInInArena,
  type Decl,
  DeclKind,
  type Redeclaration,
  type SymbolId,
  equalsDecl,
  scopeIdSome,
  symbolIdCmp,
  symbolIdIsSome,
} from "../../../sema/bind/index.ts";
import { BindingKind, BindingTag } from "../../../sema/bind/runtime.ts";
import type { FileAnalysis } from "../../../sema/file-analysis.ts";
import {
  type ExportSpecId,
  FLAGS_AMBIENT,
  type Flags,
  FnBodyKind,
  type ImportId,
  type StmtId,
  importSpecIdFrom,
} from "../../../sema/hir.ts";
import { type ImportSiteKind, ImportSiteKindTag, ImportSpecifierKind } from "../../../sema/import-sites.ts";
import type { FileInInArena } from "../../../sema/node.ts";
import { type FileId, type Files, Sym } from "../../../sema/program.ts";
import { FileRole, filesAnalysis, filesRole } from "../../../sema/program/code-graph.ts";
import { sharedSortByKey } from "../../../sema/util.ts";

export const enum ExportEntryKind {
  Local,
  ImportedNamespace,
  Namespace,
  Indirect,
}
export type ExportEntry =
  | { readonly kind: ExportEntryKind.Local; readonly value: SymbolId }
  | { readonly kind: ExportEntryKind.ImportedNamespace; readonly site: u32; readonly phase: ImportPhase }
  | { readonly kind: ExportEntryKind.Namespace; readonly site: u32 }
  | { readonly kind: ExportEntryKind.Indirect; readonly site: u32; readonly name: SemaAtom; readonly written: WrittenPart | null };

export class ExportEntries implements Value {
  constructor(
    readonly file: FileId,
    readonly own: Inline<Pinned<Vec<[SemaAtom, ExportEntry]>>>,
    readonly stars: Inline<Pinned<Vec<u32>>>,
    readonly commonjsImports: Inline<Pinned<Vec<Pinned<WrittenImport>>>>,
    readonly dropsAbsentExports: boolean,
  ) {}
}

export class WrittenImport implements Value {
  constructor(
    readonly imported: CommonJsImport,
    readonly written: WrittenPart,
    public askedBy: ExportStatement | null,
    public isDroppedIfAbsent: boolean,
  ) {}

  copy(): WrittenImport {
    return new WrittenImport(this.imported, this.written, this.askedBy, this.isDroppedIfAbsent);
  }
}

export class CollectedEntries implements Value {
  constructor(
    readonly tables: Pinned<Vec<Pinned<ExportEntries>>>,
    readonly commonjsImports: Pinned<Vec<Pinned<WrittenImport>>>,
    readonly commonjsNamespaceLoads: Pinned<Vec<FileId>>,
  ) {}
}

function collectNamespaceLoads(input: Pinned<BindInput>, scans: Pinned<Scans>, modules: Pinned<ModuleSet>): Vec<FileId> {
  const loads = pinned(new Vec<u32>());
  for (const file of modules.compiledFiles.all()) {
    const scan = scans.of(file);
    const importSites = filesAnalysis(input.files, file).importSites;
    const scannedSites = scan.sites.all();
    const count = Math.min(importSites.length, scannedSites.length);
    for (let i = 0; i < count; i++) {
      const site = importSites[i];
      const scanned = scannedSites[i];
      const kind = site.kind;
      if (!(kind.kind === ImportSiteKindTag.ImportCall || kind.kind === ImportSiteKindTag.ExportStar)) continue;
      switch (scanned.kind) {
        case ScannedSiteKind.Module: {
          const module = scanned.value;
          const commonjsFile = modules.findCommonjsFile(module);
          if (commonjsFile !== null) loads.push(commonjsFile);
          break;
        }
        case ScannedSiteKind.Candidates: {
          const range = scanned.value;
          const spelled = subarray(scan.spellings.room, range[0], range[1]);
          for (const item of spelled) {
            const commonjsFile = modules.findCommonjsFile(item.module);
            if (commonjsFile === null) continue;
            loads.push(commonjsFile);
          }
          break;
        }
        case ScannedSiteKind.Unresolved:
        case ScannedSiteKind.AllModules:
        case ScannedSiteKind.Erased:
          break;
      }
    }
  }
  return loads.moved();
}

export function collectExportEntries(input: Pinned<BindInput>, scans: Pinned<Scans>, modules: Pinned<ModuleSet>): CollectedEntries {
  const files = input.files;
  const isLibrary = pinned(findLibraryFiles(input));
  const createEntries = (given: FileId): Pinned<ExportEntries> | null => {
    const file = modules.tableFile({ kind: ModuleRefKind.File, value: given });
    if (file === null) return null;
    return new ExportEntries(
      file,
      /* own */ new Vec<[u32, ExportEntry]>(),
      /* stars */ new Vec<u32>(),
      /* commonjsImports */ new Vec<Pinned<WrittenImport>>(),
      input.typescriptDropsAbsentExports && !files.hir(file).isJs,
    );
  };
  const all = modules.recordFiles.all();
  const entries = pinned(new Vec<Pinned<ExportEntries>>());
  for (const item of all) {
    const exportEntries = createEntries(item);
    if (exportEntries === null) continue;
    entries.push(exportEntries);
  }
  forEachMut2(entries.all(), input.inParallel, module => {
    const file = module.file;
    if (filesRole(files, file) === FileRole.TypesOnly || isLibrary.room[file]) return;
    const collector = new EntryCollector(
      files,
      file,
      files.hir(file),
      files.bound(file),
      filesAnalysis(files, file),
      scans.of(file),
      modules,
      module.dropsAbsentExports,
    );
    module.own.become(collector.collectOwnEntries());
    module.stars.become(collector.collectStars());
    const hasStars = module.stars.length !== 0;
    module.commonjsImports.become(collector.collectCommonjsImports(module.own.all(), hasStars));
  });
  const exportEntriess = entries.all();
  const commonjsImports = pinned(new Vec<Pinned<WrittenImport>>());
  for (const part of exportEntriess) {
    for (const item of part.commonjsImports.drainFrom(0)) commonjsImports.push(item.copy());
  }
  const commonjsNamespaceLoads = pinned(collectNamespaceLoads(input, scans, modules));
  return new CollectedEntries(entries, commonjsImports, commonjsNamespaceLoads);
}

const enum ImportedNameKind {
  Name,
  Namespace,
}
type ImportedName = { readonly kind: ImportedNameKind.Name; readonly value: SemaAtom } | { readonly kind: ImportedNameKind.Namespace };

class EntryCollector implements Value {
  constructor(
    readonly files: Files,
    readonly file: FileId,
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly analysis: Pinned<FileAnalysis>,
    readonly scan: Pinned<FileScan>,
    readonly modules: Pinned<ModuleSet>,
    readonly dropsAbsentExports: boolean,
  ) {}

  exportingFileAt(site: usize): FileId | null {
    const site2 = this.scan.sites.room[site];
    if (site2.kind === ScannedSiteKind.Module) {
      const module = site2.value;
      return this.modules.findCommonjsFile(module) ?? this.modules.tableFile(module);
    }
    return null;
  }

  addNamesOfImport(id: ImportId, imports: Pinned<Vec<Pinned<WrittenImport>>>): void {
    const siteKind: ImportSiteKind = { kind: ImportSiteKindTag.Import, value: id };
    const site = this.analysis.importSiteIndex(siteKind);
    if (site === null) return;
    const exporter = this.exportingFileAt(site);
    if (exporter === null) return;
    const import_ = this.hir.imports[id];
    let default_: [Decl, ImportedItem] | null;
    if (atomIsSome(import_.default_)) {
      const start = import_.defaultPos;
      const importedItem: ImportedItem = {
        kind: ImportedItemKind.Name,
        name: KNOWN_default,
        part: { kind: SitePartKind.Name, value: 0 },
        range: [start, (start + (this.files.atoms.bytes(import_.default_).length >>> 0)) >>> 0],
      };
      default_ = [{ kind: DeclKind.ImportDefault, value: id }, importedItem];
    } else {
      default_ = null;
    }
    let namespace: [Decl, ImportedItem] | null;
    if (atomIsSome(import_.namespace)) {
      const importedItem: ImportedItem = { kind: ImportedItemKind.Namespace, value: importPhase(this.hir, id) };
      namespace = [{ kind: DeclKind.ImportNamespace, value: id }, importedItem];
    } else {
      namespace = null;
    }
    const from = import_.named.start;
    const end = (import_.named.start + import_.named.len) >>> 0;
    const count = end - from;
    const all: Lasting<[Decl, ImportedItem][]> = default_ !== null ? [default_] : [];
    const decls: Lasting<[Decl, ImportedItem][]> = namespace !== null ? [namespace] : [];
    const vec = pinned(new Vec<[Decl, ImportedItem]>());
    vec.add(all);
    vec.add(decls);
    for (let i = 0; i < count; i++) {
      const position = 1 + i;
      const specifierId = importSpecIdFrom(from + i);
      const specifier = this.hir.importSpecs[specifierId];
      const importedItem: ImportedItem = {
        kind: ImportedItemKind.Name,
        name: specifier.imported,
        part: { kind: SitePartKind.Name, value: position },
        range: [specifier.start, specifier.end],
      };
      vec.push([{ kind: DeclKind.ImportSpec, value: specifierId }, importedItem]);
    }
    const vecDecls = vec.all();
    for (const [declaration, item] of vecDecls) {
      if (item.kind !== ImportedItemKind.Name) continue;
      const { name: name2, part: part2, range: range2 } = item;
      const symbol = this.bound.declaredSymbol(declaration);
      const isValue = symbolIdIsSome(symbol) && findImportedValueSite(this.files, this.file, this.scan, id, symbol) !== null;
      if (isValue)
        imports.push(
          new WrittenImport(
            /* imported */ new CommonJsImport(this.file, exporter, name2),
            WrittenPart.new(site, part2, siteKind, range2),
            /* askedBy */ null,
            /* isDroppedIfAbsent */ false,
          ),
        );
    }
  }

  collectCommonjsImports(own: Lasting<[SemaAtom, ExportEntry][]>, hasStars: boolean): Vec<Pinned<WrittenImport>> {
    const imports = pinned(new Vec<Pinned<WrittenImport>>());
    const end = this.hir.imports.length;
    for (let index = 0; index < end; index++) this.addNamesOfImport(index, imports);
    for (const [exportName, entry] of own) {
      if (entry.kind !== ExportEntryKind.Indirect) continue;
      const { site, name, written } = entry;
      const specifier = this.analysis.importSites[site].specifier;
      const askedBy = specifier.kind === ImportSpecifierKind.Constant ? new ExportStatement(exportName, specifier.value) : null;
      if (written === null) {
        const import_ =
          imports.all().find(item => item.written.order.site === site && item.imported.name === name && item.askedBy === null) ?? null;
        if (import_ !== null) {
          import_.askedBy = askedBy;
          import_.isDroppedIfAbsent = this.dropsAbsentExports;
        }
        continue;
      }
      const exporter = this.exportingFileAt(site);
      if (exporter !== null)
        imports.push(
          new WrittenImport(
            /* imported */ new CommonJsImport(this.file, exporter, name),
            written,
            askedBy,
            /* isDroppedIfAbsent */ this.dropsAbsentExports || hasStars,
          ),
        );
    }
    return imports.moved();
  }

  collectOwnEntries(): Vec<[SemaAtom, ExportEntry]> {
    const bound = this.bound;
    const list = bound.redeclarations;
    const all: Lasting<Redeclaration[]> = list !== null ? list.all() : [];
    const rejected = mappedList<Redeclaration, [u32, Decl]>(all, item => [item.symbol, item.decl]);
    sharedSortByKey(rejected.all(), it => it[0], u32Cmp);
    // A type that conflicts with a value of the same name may hold the place in the table.
    const rejectedEntry = (symbol: SymbolId): ExportEntry | null => {
      const first = partitionPoint(rejected.room, 0, rejected.length, it => symbolIdCmp(it[0], symbol) < 0);
      let found: ExportEntry | null = null;
      for (let i = first; i < rejected.length; i++) {
        const item = rejected.room[i];
        if (item[0] !== symbol) break;
        const declarationEntry = this.declarationEntry(symbol, item[1]);
        if (declarationEntry !== null) {
          found = declarationEntry;
          break;
        }
      }
      return found;
    };
    const entryOf = ([name, symbol]: [SemaAtom, SymbolId]): [SemaAtom, ExportEntry] | null => {
      const decls = bound.symbol(symbol).decls;
      let found: ExportEntry | null = null;
      for (const decl of decls) {
        const declarationEntry = this.declarationEntry(symbol, decl);
        if (declarationEntry !== null) {
          found = declarationEntry;
          break;
        }
      }
      const entry = found ?? rejectedEntry(symbol);
      if (entry === null) return null;
      return name !== export_equals ? [name, entry] : null;
    };
    const table = bound.table(bound.symbol(bound.fileSymbol).exports);
    const vec = pinned(new Vec<[u32, ExportEntry]>());
    for (const item of table) {
      const entry = entryOf(item);
      if (entry === null) continue;
      vec.push(entry);
    }
    return vec.moved();
  }

  collectStars(): Vec<u32> {
    const siteOf2 = ([container, statement]: [SymbolId, StmtId]): u32 | null => {
      const kind: ImportSiteKind = { kind: ImportSiteKindTag.ExportStar, value: statement };
      const site = this.analysis.importSiteIndex(kind);
      if (site === null) return null;
      const isLoaded = this.scan.sites.room[site].kind === ScannedSiteKind.Module;
      return isLoaded && container === this.bound.fileSymbol ? site >>> 0 : null;
    };
    const list = this.bound.exportStars;
    const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
    const vec = pinned(new Vec<u32>());
    for (const item of all) {
      const site = siteOf2(item);
      if (site === null) continue;
      vec.push(site);
    }
    return vec.moved();
  }

  declarationEntry(symbol: SymbolId, declaration: Decl): ExportEntry | null {
    switch (declaration.kind) {
      case DeclKind.ExportSpec: {
        const specifier = declaration.value;
        return this.specifierEntry(symbol, specifier);
      }
      case DeclKind.ExportStarAs: {
        const statement = declaration.value;
        const site = this.findValueSite({ kind: ImportSiteKindTag.ExportStar, value: statement }, symbol);
        if (site === null) return null;
        return { kind: ExportEntryKind.Namespace, site };
      }
      case DeclKind.Enum:
      case DeclKind.Module:
        if (!this.decidesItsExport(declaration)) return null;
        break;
      case DeclKind.Var:
      case DeclKind.Fn:
      case DeclKind.Class:
      case DeclKind.ImportEquals:
      case DeclKind.ExportExpr:
        break;
      default:
        return null;
    }
    const local = this.bound.exportedVariable(declaration);
    if (local === null) return null;
    return { kind: ExportEntryKind.Local, value: local };
  }

  decidesItsExport(declaration: Decl): boolean {
    const bound = this.bound;
    const binding = bound.declaredSymbol(declaration);
    const scope = scopeIdSome(bound.symbolScope(binding));
    if (scope === null) return true;
    const locals = bound.scopes[scope].locals;
    const local = bound.lookup(locals, bound.symbol(binding).name);
    const local2 = local ?? binding;
    // `bun run` exports the object of an enum as the enum says, whatever a namespace in front of it says.
    const isEnum = (it: Decl): boolean => it.kind === DeclKind.Enum && this.producesCode(it);
    const first: Decl | null =
      bound.firstDeclaration(this.hir, local2, isEnum) ?? bound.firstDeclaration(this.hir, local2, it => this.producesCode(it));
    return first === null || equalsDecl(first, declaration);
  }

  producesCode(declaration: Decl): boolean {
    const isAmbient = (flags: Flags): boolean => (flags & FLAGS_AMBIENT) !== 0;
    switch (declaration.kind) {
      case DeclKind.Class: {
        const it = declaration.value;
        return !isAmbient(this.hir.classes[it].flags);
      }
      case DeclKind.Fn: {
        const it = declaration.value;
        return !isAmbient(this.hir.fns[it].flags) && this.hir.fns[it].body.kind !== FnBodyKind.None;
      }
      case DeclKind.Enum: {
        const it = declaration.value;
        const list = this.hir.enums;
        return !isAmbient((list !== null ? list.all() : [])[it].flags);
      }
      case DeclKind.Module: {
        const it = declaration.value;
        return this.bound.makesNamespaceObject(this.hir, it);
      }
      default:
        return false;
    }
  }

  specifierEntry(alias: SymbolId, specifier: ExportSpecId): ExportEntry | null {
    const exportSpec = this.hir.exportSpecs[specifier];
    const export_ = this.hir.exports[exportSpec.export_];
    if (exportSpec.typeOnly || export_.typeOnly) return null;
    if (!export_.hasModuleSpecifier) {
      const exportedBinding = this.bound.exportedBinding(specifier);
      if (exportedBinding.kind === BindingTag.Symbol) {
        const local = exportedBinding.value;
        return this.localEntry(local);
      }
      return null;
    }
    const siteKind: ImportSiteKind = { kind: ImportSiteKindTag.ExportFrom, value: exportSpec.export_ };
    const site = this.findValueSite(siteKind, alias);
    if (site === null) return null;
    const part: SitePart = { kind: SitePartKind.Name, value: (specifier - export_.items.start) >>> 0 };
    const written = WrittenPart.new(site, part, siteKind, [exportSpec.start, exportSpec.end]);
    return { kind: ExportEntryKind.Indirect, site, name: exportSpec.local, written };
  }

  findImportDeclaration(local: SymbolId): [ImportId, ImportedName] | null {
    if (this.bound.bindingKind(local) !== BindingKind.Import) return null;
    const all = this.bound.symbol(local).decls;
    let found: [u32, ImportedName] | null = null;
    for (const item of all) {
      const f = (given: Decl): [ImportId, ImportedName] | null => {
        let import_: [ImportId, ImportedName];
        switch (given.kind) {
          case DeclKind.ImportDefault: {
            const givenImport = given.value;
            import_ = [givenImport, { kind: ImportedNameKind.Name, value: KNOWN_default }];
            break;
          }
          case DeclKind.ImportNamespace: {
            const givenImport = given.value;
            import_ = [givenImport, { kind: ImportedNameKind.Namespace }];
            break;
          }
          case DeclKind.ImportSpec: {
            const specifier = given.value;
            const specifier2 = this.hir.importSpecs[specifier];
            import_ = [specifier2.import_, { kind: ImportedNameKind.Name, value: specifier2.imported }];
            break;
          }
          default:
            return null;
        }
        return this.bound.declaredSymbol(given) === local ? import_ : null;
      };
      const importId = f(item);
      if (importId !== null) {
        found = importId;
        break;
      }
    }
    return found;
  }

  localEntry(local: SymbolId): ExportEntry | null {
    const importDeclaration = this.findImportDeclaration(local);
    if (importDeclaration === null) {
      const hasValue = this.bound.hasRuntimeValue(local);
      return hasValue ? { kind: ExportEntryKind.Local, value: local } : null;
    }
    const [import_, imported] = importDeclaration;
    const site2 = findImportedValueSite(this.files, this.file, this.scan, import_, local);
    if (site2 === null) return null;
    const site3 = this.scan.sites.room[site2];
    const isCopy = site3.kind === ScannedSiteKind.Module && isReplacedByObject(site3.value);
    if (isCopy) return { kind: ExportEntryKind.Local, value: local };
    const site = site2 >>> 0;
    const exportEntry: ExportEntry =
      imported.kind === ImportedNameKind.Namespace
        ? { kind: ExportEntryKind.ImportedNamespace, site, phase: importPhase(this.hir, import_) }
        : { kind: ExportEntryKind.Indirect, site, name: imported.value, written: null };
    return exportEntry;
  }

  findValueSite(kind: ImportSiteKind, alias: SymbolId): u32 | null {
    const site = this.analysis.importSiteIndex(kind);
    if (site === null) return null;
    const file = this.file;
    const hasValue = (): boolean => mayNameValue(this.files, new Sym(file, alias));
    const isType = filesRole(this.files, file) === FileRole.Checked && !hasValue();
    const isErased = isType || this.scan.sites.room[site].kind === ScannedSiteKind.Erased;
    return !isErased ? site >>> 0 : null;
  }
}
