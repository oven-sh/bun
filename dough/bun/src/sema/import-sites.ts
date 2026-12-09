"use on demand";
"use among threads";
import { Buf, concat } from "../../rust/buf.ts";
import { type Bytes, bytesNear, bytesOf } from "../../rust/bytes.ts";
import { orderOf } from "../../rust/core.ts";
import { int } from "dough";
import type { FxHasher } from "../model/rustc-hash.ts";
import type { Interner, SemaAtom } from "./atom.ts";
import type { BoundInInArena, SymbolId } from "./bind/index.ts";
import type { FileInputs } from "./file-analysis.ts";
import type { Decisions, FoldError } from "./fold.ts";
import type { FoldInputs } from "./fold/define-trie.ts";
import {
  type ExportId,
  type ExprId,
  type ImportEqualsId,
  type ImportId,
  type StmtId,
  exportIdCmp,
  exprIdCmp,
  importEqualsIdCmp,
  importIdCmp,
  stmtIdCmp,
} from "./hir.ts";
import type { JsxImportSet } from "./import-sites/jsx.ts";
import type { FileInInArena } from "./node.ts";

export function equalsImportSiteKind(importSiteKind: ImportSiteKind, importSiteKind2: ImportSiteKind): boolean {
  switch (importSiteKind.kind) {
    case ImportSiteKindTag.JsxRuntime:
      return importSiteKind2.kind === ImportSiteKindTag.JsxRuntime;
    case ImportSiteKindTag.JsxPackage:
      return importSiteKind2.kind === ImportSiteKindTag.JsxPackage;
    case ImportSiteKindTag.Import:
      return importSiteKind2.kind === ImportSiteKindTag.Import && importSiteKind.value === importSiteKind2.value;
    case ImportSiteKindTag.ExportFrom:
      return importSiteKind2.kind === ImportSiteKindTag.ExportFrom && importSiteKind.value === importSiteKind2.value;
    case ImportSiteKindTag.ExportStar:
      return importSiteKind2.kind === ImportSiteKindTag.ExportStar && importSiteKind.value === importSiteKind2.value;
    case ImportSiteKindTag.ImportEquals:
      return importSiteKind2.kind === ImportSiteKindTag.ImportEquals && importSiteKind.value === importSiteKind2.value;
    case ImportSiteKindTag.ImportCall:
      return importSiteKind2.kind === ImportSiteKindTag.ImportCall && importSiteKind.value === importSiteKind2.value;
    case ImportSiteKindTag.Require:
      return importSiteKind2.kind === ImportSiteKindTag.Require && importSiteKind.value === importSiteKind2.value;
    case ImportSiteKindTag.RequireResolve:
      return importSiteKind2.kind === ImportSiteKindTag.RequireResolve && importSiteKind.value === importSiteKind2.value;
    case ImportSiteKindTag.ImportMetaRequire:
      return importSiteKind2.kind === ImportSiteKindTag.ImportMetaRequire && importSiteKind.value === importSiteKind2.value;
    case ImportSiteKindTag.ImportMetaResolve:
      return importSiteKind2.kind === ImportSiteKindTag.ImportMetaResolve && importSiteKind.value === importSiteKind2.value;
    case ImportSiteKindTag.GetBuiltinModule:
      return importSiteKind2.kind === ImportSiteKindTag.GetBuiltinModule && importSiteKind.value === importSiteKind2.value;
    case ImportSiteKindTag.MockModule:
      return importSiteKind2.kind === ImportSiteKindTag.MockModule && importSiteKind.value === importSiteKind2.value;
    case ImportSiteKindTag.ImportByTestRunner:
      return importSiteKind2.kind === ImportSiteKindTag.ImportByTestRunner && importSiteKind.value === importSiteKind2.value;
    case ImportSiteKindTag.RequireByTestRunner:
      return importSiteKind2.kind === ImportSiteKindTag.RequireByTestRunner && importSiteKind.value === importSiteKind2.value;
  }
}

export function equalsImportSpecifier(importSpecifier: ImportSpecifier, importSpecifier2: ImportSpecifier): boolean {
  switch (importSpecifier.kind) {
    case ImportSpecifierKind.Constant:
      return importSpecifier2.kind === ImportSpecifierKind.Constant && importSpecifier.value === importSpecifier2.value;
    case ImportSpecifierKind.Pattern:
      return (
        importSpecifier2.kind === ImportSpecifierKind.Pattern &&
        importSpecifier.prefix === importSpecifier2.prefix &&
        importSpecifier.suffix === importSpecifier2.suffix
      );
    case ImportSpecifierKind.OneOf:
      return importSpecifier2.kind === ImportSpecifierKind.OneOf && importSpecifier.value.equals(importSpecifier2.value);
    case ImportSpecifierKind.Unknown:
      return importSpecifier2.kind === ImportSpecifierKind.Unknown;
  }
}

export function importSiteKindCmp(self: ImportSiteKind, other: ImportSiteKind): int {
  switch (self.kind) {
    case ImportSiteKindTag.Import:
      if (other.kind === ImportSiteKindTag.Import) {
        const self0 = self.value;
        const arg10 = other.value;
        return importIdCmp(self0, arg10);
      }
      break;
    case ImportSiteKindTag.ExportFrom:
      if (other.kind === ImportSiteKindTag.ExportFrom) {
        const self0 = self.value;
        const arg10 = other.value;
        return exportIdCmp(self0, arg10);
      }
      break;
    case ImportSiteKindTag.ExportStar:
      if (other.kind === ImportSiteKindTag.ExportStar) {
        const self0 = self.value;
        const arg10 = other.value;
        return stmtIdCmp(self0, arg10);
      }
      break;
    case ImportSiteKindTag.ImportEquals:
      if (other.kind === ImportSiteKindTag.ImportEquals) {
        const self0 = self.value;
        const arg10 = other.value;
        return importEqualsIdCmp(self0, arg10);
      }
      break;
    case ImportSiteKindTag.ImportCall:
      if (other.kind === ImportSiteKindTag.ImportCall) {
        const self0 = self.value;
        const arg10 = other.value;
        return exprIdCmp(self0, arg10);
      }
      break;
    case ImportSiteKindTag.Require:
      if (other.kind === ImportSiteKindTag.Require) {
        const self0 = self.value;
        const arg10 = other.value;
        return exprIdCmp(self0, arg10);
      }
      break;
    case ImportSiteKindTag.RequireResolve:
      if (other.kind === ImportSiteKindTag.RequireResolve) {
        const self0 = self.value;
        const arg10 = other.value;
        return exprIdCmp(self0, arg10);
      }
      break;
    case ImportSiteKindTag.ImportMetaRequire:
      if (other.kind === ImportSiteKindTag.ImportMetaRequire) {
        const self0 = self.value;
        const arg10 = other.value;
        return exprIdCmp(self0, arg10);
      }
      break;
    case ImportSiteKindTag.ImportMetaResolve:
      if (other.kind === ImportSiteKindTag.ImportMetaResolve) {
        const self0 = self.value;
        const arg10 = other.value;
        return exprIdCmp(self0, arg10);
      }
      break;
    case ImportSiteKindTag.GetBuiltinModule:
      if (other.kind === ImportSiteKindTag.GetBuiltinModule) {
        const self0 = self.value;
        const arg10 = other.value;
        return exprIdCmp(self0, arg10);
      }
      break;
    case ImportSiteKindTag.MockModule:
      if (other.kind === ImportSiteKindTag.MockModule) {
        const self0 = self.value;
        const arg10 = other.value;
        return exprIdCmp(self0, arg10);
      }
      break;
    case ImportSiteKindTag.ImportByTestRunner:
      if (other.kind === ImportSiteKindTag.ImportByTestRunner) {
        const self0 = self.value;
        const arg10 = other.value;
        return exprIdCmp(self0, arg10);
      }
      break;
    case ImportSiteKindTag.RequireByTestRunner:
      if (other.kind === ImportSiteKindTag.RequireByTestRunner) {
        const self0 = self.value;
        const arg10 = other.value;
        return exprIdCmp(self0, arg10);
      }
      break;
  }
  return orderOf(self.kind, other.kind);
}

export const enum ImportSiteKindTag {
  JsxRuntime,
  JsxPackage,
  Import,
  ExportFrom,
  ExportStar,
  ImportEquals,
  ImportCall,
  Require,
  RequireResolve,
  ImportMetaRequire,
  ImportMetaResolve,
  GetBuiltinModule,
  MockModule,
  ImportByTestRunner,
  RequireByTestRunner,
}
export type ImportSiteKind =
  | { readonly kind: ImportSiteKindTag.JsxRuntime }
  | { readonly kind: ImportSiteKindTag.JsxPackage }
  | { readonly kind: ImportSiteKindTag.Import; readonly value: ImportId }
  | { readonly kind: ImportSiteKindTag.ExportFrom; readonly value: ExportId }
  | { readonly kind: ImportSiteKindTag.ExportStar; readonly value: StmtId }
  | { readonly kind: ImportSiteKindTag.ImportEquals; readonly value: ImportEqualsId }
  | { readonly kind: ImportSiteKindTag.ImportCall; readonly value: ExprId }
  | { readonly kind: ImportSiteKindTag.Require; readonly value: ExprId }
  | { readonly kind: ImportSiteKindTag.RequireResolve; readonly value: ExprId }
  | { readonly kind: ImportSiteKindTag.ImportMetaRequire; readonly value: ExprId }
  | { readonly kind: ImportSiteKindTag.ImportMetaResolve; readonly value: ExprId }
  | { readonly kind: ImportSiteKindTag.GetBuiltinModule; readonly value: ExprId }
  | { readonly kind: ImportSiteKindTag.MockModule; readonly value: ExprId }
  | { readonly kind: ImportSiteKindTag.ImportByTestRunner; readonly value: ExprId }
  | { readonly kind: ImportSiteKindTag.RequireByTestRunner; readonly value: ExprId };

export function importSiteKindLoadsModule(self: ImportSiteKind): boolean {
  "use inline";
  return !(
    self.kind === ImportSiteKindTag.RequireResolve ||
    self.kind === ImportSiteKindTag.ImportMetaResolve ||
    self.kind === ImportSiteKindTag.MockModule
  );
}

export function importSiteKindCall(self: ImportSiteKind): ExprId | null {
  switch (self.kind) {
    case ImportSiteKindTag.ImportCall:
      return self.value;
    case ImportSiteKindTag.Require:
      return self.value;
    case ImportSiteKindTag.RequireResolve:
      return self.value;
    case ImportSiteKindTag.ImportMetaRequire:
      return self.value;
    case ImportSiteKindTag.ImportMetaResolve:
      return self.value;
    case ImportSiteKindTag.GetBuiltinModule:
      return self.value;
    case ImportSiteKindTag.MockModule:
      return self.value;
    case ImportSiteKindTag.ImportByTestRunner:
      return self.value;
    case ImportSiteKindTag.RequireByTestRunner:
      return self.value;
    default:
      return null;
  }
}

export const enum ImportSpecifierKind {
  Constant,
  Pattern,
  OneOf,
  Unknown,
}
export type ImportSpecifier =
  | { readonly kind: ImportSpecifierKind.Constant; readonly value: SemaAtom }
  | { readonly kind: ImportSpecifierKind.Pattern; readonly prefix: SemaAtom; readonly suffix: SemaAtom }
  | { readonly kind: ImportSpecifierKind.OneOf; readonly value: Alternatives }
  | { readonly kind: ImportSpecifierKind.Unknown };

export class ChangedPath implements Value {
  constructor(
    readonly operand: ExprId,
    readonly path: ImportSpecifier,
    readonly reachesBelow: boolean,
  ) {}

  withPath(value: ImportSpecifier): ChangedPath {
    "use inline";
    return new ChangedPath(this.operand, value, this.reachesBelow);
  }
}

export class ExportedFileChanger implements Value {
  constructor(
    readonly export_: SemaAtom,
    readonly place: u32,
    readonly reachesBelow: boolean,
    readonly start: SemaAtom,
    readonly end: SemaAtom,
    readonly startsAtOwnDirectory: boolean,
  ) {}

  equals(exportedFileChanger: ExportedFileChanger): boolean {
    return (
      this.export_ === exportedFileChanger.export_ &&
      this.place === exportedFileChanger.place &&
      this.reachesBelow === exportedFileChanger.reachesBelow &&
      this.start === exportedFileChanger.start &&
      this.end === exportedFileChanger.end &&
      this.startsAtOwnDirectory === exportedFileChanger.startsAtOwnDirectory
    );
  }
}

/** `function` reads `path` relative to the module whose `import.meta.url` is passed as argument `place`, or as `property` of that argument. */
export class CallerRelativeRead implements Value {
  constructor(
    readonly function_: SymbolId,
    readonly place: u32,
    readonly property: SemaAtom | null,
    readonly path: SemaAtom,
    /** `FileAnalysis.pathQueries`. */
    readonly isQuery: boolean,
  ) {}

  equals(callerRelativeRead: CallerRelativeRead): boolean {
    return (
      this.function_ === callerRelativeRead.function_ &&
      this.place === callerRelativeRead.place &&
      this.property === callerRelativeRead.property &&
      this.path === callerRelativeRead.path &&
      this.isQuery === callerRelativeRead.isQuery
    );
  }
}

/** A path that the file names relative to its own folder, whoever reads it: `load(path.join(__dirname, "a.txt"))`, `load("a.txt", import.meta.url)`. */
export class NamedPath implements Value {
  constructor(
    readonly operand: ExprId,
    /** The function that is called with it. */
    readonly callee: ExprId | null,
    readonly path: SemaAtom,
    /** A function of an installed package is called with it: `express.static(path.join(__dirname, "public"))`. */
    readonly isPassedToPackage: boolean,
    /** Another program gets it, or is it, or it is found on the disk alone: `spawn("python3", [path.join(__dirname, "a.py")])`. */
    readonly isNeededOnDisk: boolean,
    /** A process starts in it. */
    readonly becomesWorkingFolder: boolean,
  ) {}
}

/** A call that passes the module's own URL: `function(import.meta.url)` or `function({ property: import.meta.url })`. */
export class OwnUrlArgument implements Value {
  constructor(
    readonly argument: ExprId,
    readonly function_: SymbolId,
    readonly place: u32,
    readonly property: SemaAtom | null,
  ) {}
}

export class ExportedText implements Value {
  constructor(
    readonly export_: SemaAtom,
    readonly text: SemaAtom,
    readonly startsAtOwnDirectory: boolean,
  ) {}
}

const WHERE_FILE_LIES: Bytes = bytesOf("\u0000\u0000");

export function writeQuestionWhereFileLies(call: ExprId): Buf {
  "use inline";
  return concat(WHERE_FILE_LIES, bytesNear(String(call)));
}

export function resolvedFormCmp(self: ResolvedForm, other: ResolvedForm): int {
  return orderOf(self, other);
}

export function resolvedFormHash(self: ResolvedForm, state: Pinned<FxHasher>): void {
  state.writeIsize(self);
}

export const enum ResolvedForm {
  Path,
  Url,
  UrlObject,
}

export class Alternatives implements Value {
  constructor(
    readonly first: u32,
    readonly count: u32,
  ) {}

  equals(alternatives: Alternatives): boolean {
    return this.first === alternatives.first && this.count === alternatives.count;
  }
}

export class ImportSite implements Value {
  constructor(
    readonly kind: ImportSiteKind,
    readonly specifier: ImportSpecifier,
    readonly specifierNode: ExprId,
    readonly attributes: ExprId,
    readonly isHostValue: boolean,
  ) {}

  withSpecifier(value: ImportSpecifier): ImportSite {
    "use inline";
    return new ImportSite(this.kind, /* specifier */ value, this.specifierNode, this.attributes, this.isHostValue);
  }

  withIsHostValue(value: boolean): ImportSite {
    "use inline";
    return new ImportSite(this.kind, this.specifier, this.specifierNode, this.attributes, value);
  }
}

export class ScanInputs implements Value {
  constructor(
    public hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly decisions: Pinned<Decisions>,
    readonly fold: Pinned<FoldInputs>,
    readonly file: Pinned<FileInputs>,
    readonly atoms: Pinned<Interner>,
  ) {}

  moved(): ScanInputs {
    return new ScanInputs(this.hir, this.bound, this.decisions, this.fold, this.file, this.atoms);
  }
}

export const enum ResolvedFromKind {
  File,
  PathFromOwnFolder,
}
export type ResolvedFrom =
  | { readonly kind: ResolvedFromKind.File; readonly value: SemaAtom }
  | { readonly kind: ResolvedFromKind.PathFromOwnFolder; readonly value: SemaAtom };

export class WorkerName implements Value {
  constructor(
    readonly argument: ExprId,
    readonly name: ImportSpecifier,
    /** Code out of sight of the analysis could change it: code that gets `import.meta`, an instance or a class. */
    readonly isOnTrust: boolean,
  ) {}
}

export class ImportScan implements Value {
  constructor(
    public sites: Lasting<ImportSite[]>,
    readonly alternatives: Lasting<ImportSpecifier[]>,
    readonly pathsFromOwnDirectory: Lasting<ExprId[]>,
    readonly answersOfResolvers: Lasting<[ExprId, ResolvedForm][]>,
    readonly namesOfWorkers: Lasting<WorkerName[]>,
    readonly pathsOfChangedFiles: Lasting<ChangedPath[]>,
    readonly moduleRelativeReads: Lasting<[ExprId, SemaAtom][]>,
    readonly moduleRelativePatterns: Lasting<[ExprId, SemaAtom, SemaAtom][]>,
    readonly readsRuledOut: Lasting<[ExprId, SemaAtom][]>,
    readonly patternsRuledOut: Lasting<[ExprId, SemaAtom, SemaAtom][]>,
    readonly callerRelativeReads: Lasting<CallerRelativeRead[]>,
    readonly unknownPathReads: Lasting<ExprId[]>,
    readonly pathQueries: Lasting<ExprId[]>,
    readonly pathListings: Lasting<ExprId[]>,
    readonly foldersEntered: Lasting<[ExprId, SemaAtom][]>,
    readonly readsBelowWorkingFolder: Lasting<[ExprId, SemaAtom][]>,
    readonly namedPaths: Lasting<NamedPath[]>,
    readonly pathsCreated: Lasting<SemaAtom[]>,
    readonly webAssemblyNames: Lasting<[ExprId, SemaAtom][]>,
    readonly readingFunctions: Lasting<SymbolId[]>,
    /** What leads to the file's own folder and is passed to a function, as in `find(__dirname)`, each with the function, or is handed on otherwise, as in `{ cwd: __dirname }`. Not the operand of a read that is known, the text that such a read gives, or what a started process is passed. */
    readonly ownFolderArguments: Lasting<[ExprId, ExprId | null][]>,
    readonly knownLoadNames: Lasting<[ExprId, SemaAtom][]>,
    readonly ownUrlArguments: Lasting<OwnUrlArgument[]>,
    readonly exportedFileChangers: Lasting<ExportedFileChanger[]>,
    readonly otherFileQueries: Lasting<[SemaAtom, SemaAtom][]>,
    readonly dataFileQueries: Lasting<[SemaAtom, SemaAtom][]>,
    readonly ownPathQueries: Lasting<[SemaAtom, SemaAtom][]>,
    readonly ownExportQueries: Lasting<SemaAtom[]>,
    readonly namesFromDataFiles: Lasting<[SemaAtom, ExprId, boolean][]>,
    readonly namesResolvedFromListedFolders: Lasting<[SemaAtom, SemaAtom, ExprId][]>,
    readonly optionsOfResolvesWithUnreadFolders: Lasting<ExprId[]>,
    readonly keysStoredInCaches: Lasting<[ExprId, ImportSpecifier][]>,
    readonly firstCallSite: u32,
    readonly sitesByKind: Lasting<u32[]>,
    readonly jsxImports: JsxImportSet,
    readonly unusedImportSymbols: Lasting<SymbolId[]>,
    readonly importsUsedOnlyInDeadCode: Lasting<SymbolId[]>,
    readonly importsUsedWithoutARead: Lasting<SymbolId[]>,
    readonly moduleRequireObjects: Lasting<ExprId[]>,
    readonly requiresOfOtherFiles: Lasting<[u32, ResolvedFrom][]>,
    readonly pendingMacroCalls: Lasting<ExprId[]>,
    readonly firstRuntimeImport: ImportId | null,
    readonly hasImportEqualsRequire: boolean,
    readonly errors: Lasting<FoldError[]>,
  ) {}
}
