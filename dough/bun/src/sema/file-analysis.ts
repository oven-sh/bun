"use on demand";
"use among threads";
import type { Bytes } from "../../rust/bytes.ts";
import { orderOf } from "../../rust/core.ts";
import { orderOfOptions } from "../../rust/formatting.ts";
import { ThrownUsize } from "../../rust/lists.ts";
import { searchBy } from "../../rust/vec.ts";
import { subarray } from "dough";
import type { Interner, SemaAtom } from "./atom.ts";
import type { BindOptions, BoundInInArena, SymbolId } from "./bind/index.ts";
import { bind, run, runAgain } from "./file-analysis/analyze.ts";
import { Decisions, type FoldError } from "./fold.ts";
import type { FoldInputs } from "./fold/define-trie.ts";
import { type ExprId, type ImportedName, exprIdCmp } from "./hir.ts";
import type { HostValue } from "./hir-from-data.ts";
import {
  type CallerRelativeRead,
  type ChangedPath,
  type ExportedFileChanger,
  type ImportSite,
  type ImportSiteKind,
  type ImportSpecifier,
  ImportSpecifierKind,
  type NamedPath,
  type OwnUrlArgument,
  type ResolvedForm,
  type ResolvedFrom,
  type WorkerName,
  importSiteKindCall,
  importSiteKindCmp,
} from "./import-sites.ts";
import { JsxImport, type JsxImportSet, type JsxMode, jsxImportSetContains } from "./import-sites/jsx.ts";
import { type DeclaredModuleType, FormatByDeclaredType, ModuleFormat } from "./module-format.ts";
import type { FileInInArena } from "./node.ts";

export class FileInputs implements Value {
  constructor(
    readonly declaredModuleType: DeclaredModuleType,
    public importMetaMain: boolean | null,
    readonly isLibrary: boolean,
    public hostValues: Lasting<[ExprId, HostValue][]>,
    readonly jsx: JsxMode,
    readonly ownName: Bytes,
  ) {}

  copy(): FileInputs {
    return new FileInputs(this.declaredModuleType, this.importMetaMain, this.isLibrary, this.hostValues, this.jsx, this.ownName);
  }
}

export class FileAnalysis implements Value {
  constructor(
    public decisions: Pinned<Decisions>,
    readonly moduleFormat: ModuleFormat,
    readonly moduleFormats: FormatByDeclaredType,
    readonly hasEsmSyntax: boolean,
    readonly importSites: Lasting<ImportSite[]>,
    readonly alternatives: Lasting<ImportSpecifier[]>,
    readonly pathsFromOwnDirectory: Lasting<ExprId[]>,
    readonly answersOfResolvers: Lasting<[ExprId, ResolvedForm][]>,
    readonly namesOfWorkers: Lasting<WorkerName[]>,
    readonly pathsOfChangedFiles: Lasting<ChangedPath[]>,
    /** File reads with a path relative to this module, as in `fs.readFileSync(path.join(import.meta.dirname, "a.txt"))`: the operand and each path it can name. */
    readonly moduleRelativeReads: Lasting<[ExprId, SemaAtom][]>,
    /** The same of paths that are not known in between, as in `fs.readFileSync(path.join(import.meta.dirname, "lang", `${name}.json`))`: the operand, the start and the end. */
    readonly moduleRelativePatterns: Lasting<[ExprId, SemaAtom, SemaAtom][]>,
    /** What the order of the stores rules out, as far as that is followed. It is embedded too. */
    readonly readsRuledOut: Lasting<[ExprId, SemaAtom][]>,
    readonly patternsRuledOut: Lasting<[ExprId, SemaAtom, SemaAtom][]>,
    readonly callerRelativeReads: Lasting<CallerRelativeRead[]>,
    /** Path operands of file reads, queries and folder listings with a value that can't be resolved, as in `fs.existsSync(path.join(folder, "package.json"))`. */
    readonly unknownPathReads: Lasting<ExprId[]>,
    /** The operands in `moduleRelativeReads` of calls that ask about a file and don't read its contents, as in `fs.existsSync(..)`. Sorted. */
    readonly pathQueries: Lasting<ExprId[]>,
    /** The operands in `moduleRelativeReads` of calls that list or copy what lies in a folder, as in `fs.readdirSync(..)`. Sorted. */
    readonly pathListings: Lasting<ExprId[]>,
    /** The operands of `process.chdir(..)` that lead to the file's own folder, each with the path. */
    readonly foldersEntered: Lasting<[ExprId, SemaAtom][]>,
    /** The reads of paths that start at the working directory. */
    readonly readsBelowWorkingFolder: Lasting<[ExprId, SemaAtom][]>,
    readonly namedPaths: Lasting<NamedPath[]>,
    /** Files and folders that the file creates or writes to, relative to its own folder. */
    readonly pathsCreated: Lasting<SemaAtom[]>,
    /** Written names of WebAssembly files, as in `folder + "a.wasm"` where `folder` may be the file's own. */
    readonly webAssemblyNames: Lasting<[ExprId, SemaAtom][]>,
    /** Functions that read a file by a path that their callers give, whole or in part. Sorted. */
    readonly readingFunctions: Lasting<SymbolId[]>,
    /** What leads to the file's own folder and is passed to a function, as in `find(__dirname)`, each with the function, or is handed on otherwise, as in `{ cwd: __dirname }`. Not the operand of a read that is known, the text that such a read gives, or what a started process is passed. */
    readonly ownFolderArguments: Lasting<[ExprId, ExprId | null][]>,
    /** Loads whose name is partly unknown, as in `require(path.join(process.argv[2] ?? __dirname, "a.json"))`: the argument and each name it is known to take. Sorted by argument. */
    readonly knownLoadNames: Lasting<[ExprId, SemaAtom][]>,
    readonly ownUrlArguments: Lasting<OwnUrlArgument[]>,
    readonly exportedFileChangers: Lasting<ExportedFileChanger[]>,
    readonly otherFileQueries: Lasting<[SemaAtom, SemaAtom][]>,
    readonly dataFileQueries: Lasting<[SemaAtom, SemaAtom][]>,
    /** The exports of other files, each with its specifier, that a path of a file read may be made of. The members of an object are written with a NUL between them. */
    readonly ownPathQueries: Lasting<[SemaAtom, SemaAtom][]>,
    readonly ownExportQueries: Lasting<SemaAtom[]>,
    readonly namesFromDataFiles: Lasting<[SemaAtom, ExprId, boolean][]>,
    readonly namesResolvedFromListedFolders: Lasting<[SemaAtom, SemaAtom, ExprId][]>,
    readonly optionsOfResolvesWithUnreadFolders: Lasting<ExprId[]>,
    readonly keysStoredInCaches: Lasting<[ExprId, ImportSpecifier][]>,
    readonly jsxImports: JsxImportSet,
    readonly unusedImportSymbols: Lasting<SymbolId[]>,
    readonly importsUsedOnlyInDeadCode: Lasting<SymbolId[]>,
    readonly importsUsedWithoutARead: Lasting<SymbolId[]>,
    readonly pendingMacroCalls: Lasting<ExprId[]>,
    readonly hasLiveTopLevelAwait: boolean,
    readonly errors: Lasting<FoldError[]>,
    readonly foldErrorCount: u32,
    readonly asksForMainModule: boolean,
    readonly importedNames: Lasting<ImportedName[]>,
    readonly requiresOfOtherFiles: Lasting<[u32, ResolvedFrom][]>,
    readonly sitesByKind: Lasting<u32[]>,
    readonly firstCallSite: u32,
  ) {}

  static default(): Pinned<FileAnalysis> {
    "use inline";
    return new FileAnalysis(
      Decisions.default(),
      ModuleFormat.Esm,
      /* moduleFormats */ FormatByDeclaredType.default(),
      /* hasEsmSyntax */ false,
      /* importSites */ [],
      /* alternatives */ [],
      /* pathsFromOwnDirectory */ [],
      /* answersOfResolvers */ [],
      /* namesOfWorkers */ [],
      /* pathsOfChangedFiles */ [],
      /* moduleRelativeReads */ [],
      /* moduleRelativePatterns */ [],
      /* readsRuledOut */ [],
      /* patternsRuledOut */ [],
      /* callerRelativeReads */ [],
      /* unknownPathReads */ [],
      /* pathQueries */ [],
      /* pathListings */ [],
      /* foldersEntered */ [],
      /* readsBelowWorkingFolder */ [],
      /* namedPaths */ [],
      /* pathsCreated */ [],
      /* webAssemblyNames */ [],
      /* readingFunctions */ [],
      /* ownFolderArguments */ [],
      /* knownLoadNames */ [],
      /* ownUrlArguments */ [],
      /* exportedFileChangers */ [],
      /* otherFileQueries */ [],
      /* dataFileQueries */ [],
      /* ownPathQueries */ [],
      /* ownExportQueries */ [],
      /* namesFromDataFiles */ [],
      /* namesResolvedFromListedFolders */ [],
      /* optionsOfResolvesWithUnreadFolders */ [],
      /* keysStoredInCaches */ [],
      /* jsxImports */ 0,
      /* unusedImportSymbols */ [],
      /* importsUsedOnlyInDeadCode */ [],
      /* importsUsedWithoutARead */ [],
      /* pendingMacroCalls */ [],
      /* hasLiveTopLevelAwait */ false,
      /* errors */ [],
      /* foldErrorCount */ 0,
      /* asksForMainModule */ false,
      /* importedNames */ [],
      /* requiresOfOtherFiles */ [],
      /* sitesByKind */ [],
      /* firstCallSite */ 0,
    );
  }

  jsxTakesThis(this: Pinned<FileAnalysis>): boolean {
    return jsxImportSetContains(this.jsxImports, JsxImport.JsxDev);
  }

  alternativesOf(this: Pinned<FileAnalysis>, specifier: ImportSpecifier): Lasting<ImportSpecifier[]> {
    "use inline";
    if (specifier.kind === ImportSpecifierKind.OneOf) {
      const range = specifier.value;
      return subarray(this.alternatives, range.first, range.first + range.count);
    }
    return [specifier];
  }

  isPathFromOwnDirectory(this: Pinned<FileAnalysis>, argument: ExprId): boolean {
    return (
      this.decisions.isPathFromOwnDirectory(argument) ||
      !(searchBy(this.pathsFromOwnDirectory, x => exprIdCmp(x, argument)) instanceof ThrownUsize)
    );
  }

  findResolvedForm(this: Pinned<FileAnalysis>, argument: ExprId): ResolvedForm | null {
    const answers = this.answersOfResolvers;
    const index = searchBy(answers, x => exprIdCmp(x[0], argument));
    const result = index instanceof ThrownUsize ? null : index;
    return result !== null ? answers[result][1] : null;
  }

  findNameOfWorker(this: Pinned<FileAnalysis>, argument: ExprId): WorkerName | null {
    const names = this.namesOfWorkers;
    const index = searchBy(names, x => exprIdCmp(x.argument, argument));
    const result = index instanceof ThrownUsize ? null : index;
    return result !== null ? names[result] : null;
  }

  findKeyStoredInCache(this: Pinned<FileAnalysis>, key: ExprId): ImportSpecifier | null {
    const keys = this.keysStoredInCaches;
    const index = searchBy(keys, x => exprIdCmp(x[0], key));
    const result = index instanceof ThrownUsize ? null : index;
    return result !== null ? keys[result][1] : null;
  }

  namesEveryFileByAConstant(this: Pinned<FileAnalysis>): boolean {
    "use inline";
    return this.importSites.every(x => {
      return x.specifier.kind === ImportSpecifierKind.Constant;
    });
  }

  importSiteIndex(this: Pinned<FileAnalysis>, kind: ImportSiteKind): usize | null {
    "use inline";
    const sites = this.importSites;
    const found = searchBy(this.sitesByKind, given => importSiteKindCmp(sites[given].kind, kind));
    if (!!(found instanceof ThrownUsize)) return null;
    return this.sitesByKind[found];
  }

  pathToResolveFrom(this: Pinned<FileAnalysis>, site: usize): ResolvedFrom | null {
    const others = this.requiresOfOtherFiles;
    const key = site >>> 0;
    const found = searchBy(others, x => {
      return orderOf(x[0], key);
    });
    const result = found instanceof ThrownUsize ? null : found;
    if (result === null) return null;
    return others[result][1];
  }

  importSiteOfCall(this: Pinned<FileAnalysis>, call: ExprId): usize | null {
    const firstCallSite = this.firstCallSite;
    const found = searchBy(subarray(this.importSites, firstCallSite), x =>
      orderOfOptions(importSiteKindCall(x.kind), call, (x, y) => exprIdCmp(x, y)),
    );
    if (!!(found instanceof ThrownUsize)) return null;
    return firstCallSite + found;
  }
}

export function analyzeFile(
  hir: Pinned<FileInInArena>,
  options: BindOptions,
  inputs: Pinned<FoldInputs>,
  file: Pinned<FileInputs>,
  atoms: Pinned<Interner>,
): [Pinned<BoundInInArena>, Pinned<FileAnalysis>] {
  return run(hir, options, inputs, file, atoms);
}

/**
 * The bindings of a file that is neither folded nor scanned: those that `analyzeFile` returns, unless they depend on
 * sloppy mode.
 */
export function bindFile(
  hir: Pinned<FileInInArena>,
  options: BindOptions,
  inputs: Pinned<FoldInputs>,
  atoms: Pinned<Interner>,
): Pinned<BoundInInArena> {
  return bind(hir, options, inputs, atoms);
}

export class AnalyzedAgain implements Value {
  constructor(
    readonly analysis: Pinned<FileAnalysis>,
    readonly hasSameImportSites: boolean,
  ) {}
}

export const enum AnalyzedAgainFrom {
  Folding,
  ImportScan,
}

export function analyzeFileAgain(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  inputs: Pinned<FoldInputs>,
  file: Pinned<FileInputs>,
  previous: Pinned<FileAnalysis>,
  from: AnalyzedAgainFrom,
  atoms: Pinned<Interner>,
): AnalyzedAgain | null {
  return runAgain(hir, bound, inputs, file, previous, from, atoms);
}
