"use on demand";
"use among threads";
import { Vec, pinned } from "../../../rust/vec.ts";
import { subarray } from "dough";
import { allocSliceCopy } from "../../model/alloc/mimalloc-arena.ts";
import { AtomInternerAsIntern, type Interner } from "../atom.ts";
import { type BindOptions, type BoundInInArena, bindBelowDefines } from "../bind/index.ts";
import { AnalyzedAgain, AnalyzedAgainFrom, FileAnalysis, type FileInputs } from "../file-analysis.ts";
import { hasLiveTopLevelAwait } from "./top-level-await.ts";
import { type FoldError, FoldResult, foldFile } from "../fold.ts";
import type { FoldInputs } from "../fold/define-trie.ts";
import { fileInMakesSloppyFunctions, fileInResetStrict, fileInSetStrict } from "../hir/runtime-syntax.ts";
import { type ImportScan, ScanInputs } from "../import-sites.ts";
import { collectImportSites } from "../import-sites/scan.ts";
import { EsmSyntax, type FormatDecision, ModuleFormat } from "../module-format.ts";
import { decideModuleFormat } from "../module-format/decide.ts";
import { fileEsmSyntax } from "../module-format/esm-syntax.ts";
import type { FileInInArena } from "../node.ts";

export function bind(
  hir: Pinned<FileInInArena>,
  options: BindOptions,
  inputs: Pinned<FoldInputs>,
  atoms: Pinned<Interner>,
): Pinned<BoundInInArena> {
  fileInResetStrict(hir);
  return bindBelowDefines(hir, options, inputs.namesInPlace, new AtomInternerAsIntern(atoms));
}

export function run(
  hir: Pinned<FileInInArena>,
  options: BindOptions,
  inputs: Pinned<FoldInputs>,
  file: Pinned<FileInputs>,
  atoms: Pinned<Interner>,
): [Pinned<BoundInInArena>, Pinned<FileAnalysis>] {
  const namesInPlace = inputs.namesInPlace;
  let bound: Pinned<BoundInInArena> = bind(hir, options, inputs, atoms);
  if (bound.ranOutOfStack) return [bound, FileAnalysis.default()];
  const boundFile = foldBoundFile(hir, bound, inputs, file, atoms);
  let folded = boundFile[0];
  let scan = boundFile[1];
  const decision = pinned(decideFormat(hir, bound, folded, scan));
  const isModule = decision.formats.get(file.declaredModuleType) === ModuleFormat.Esm;
  const hasSloppyFunctions = fileInMakesSloppyFunctions(hir);
  if (isModule && !hir.isStrictBySyntax) {
    fileInSetStrict(hir);
    if (hasSloppyFunctions || bound.runtime.dependsOnSloppyMode()) {
      bound = bindBelowDefines(hir, options, namesInPlace, new AtomInternerAsIntern(atoms));
      if (bound.ranOutOfStack) return [bound, FileAnalysis.default()];
      const [lhs, lhs2]: [FoldResult, Pinned<ImportScan>] = foldBoundFile(hir, bound, inputs, file, atoms);
      folded = lhs;
      scan = lhs2;
    }
  }
  bound.runtime.setModuleGoal(isModule, hasSloppyFunctions);
  const analysis = createAnalysis(hir, folded, scan, decision, file);
  return [bound, analysis];
}

export function runAgain(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  inputs: Pinned<FoldInputs>,
  file: Pinned<FileInputs>,
  previous: Pinned<FileAnalysis>,
  from: AnalyzedAgainFrom,
  atoms: Pinned<Interner>,
): AnalyzedAgain | null {
  const folded =
    from === AnalyzedAgainFrom.Folding
      ? foldFile(hir, bound, inputs, file, atoms)
      : new FoldResult(
          previous.decisions,
          subarray(previous.errors, 0, previous.foldErrorCount),
          previous.asksForMainModule,
          previous.importedNames,
        );
  const hasSameImportSites =
    from === AnalyzedAgainFrom.Folding &&
    previous.errors.length === 0 &&
    folded.errors.length === 0 &&
    previous.pendingMacroCalls.length === 0 &&
    previous.namesEveryFileByAConstant() &&
    folded.decisions.hasSameCodeAndSpecifiers(previous.decisions);
  if (hasSameImportSites) {
    const analysis = pinned(
      new FileAnalysis(
        folded.decisions,
        previous.moduleFormat,
        previous.moduleFormats,
        previous.hasEsmSyntax,
        previous.importSites,
        previous.alternatives,
        previous.pathsFromOwnDirectory,
        previous.answersOfResolvers,
        previous.namesOfWorkers,
        previous.pathsOfChangedFiles,
        previous.moduleRelativeReads,
        previous.moduleRelativePatterns,
        previous.readsRuledOut,
        previous.patternsRuledOut,
        previous.callerRelativeReads,
        previous.unknownPathReads,
        previous.pathQueries,
        previous.pathListings,
        previous.foldersEntered,
        previous.readsBelowWorkingFolder,
        previous.namedPaths,
        previous.pathsCreated,
        previous.webAssemblyNames,
        previous.readingFunctions,
        previous.ownFolderArguments,
        previous.knownLoadNames,
        previous.ownUrlArguments,
        previous.exportedFileChangers,
        previous.otherFileQueries,
        previous.dataFileQueries,
        previous.ownPathQueries,
        previous.ownExportQueries,
        previous.namesFromDataFiles,
        previous.namesResolvedFromListedFolders,
        previous.optionsOfResolvesWithUnreadFolders,
        previous.keysStoredInCaches,
        previous.jsxImports,
        previous.unusedImportSymbols,
        previous.importsUsedOnlyInDeadCode,
        previous.importsUsedWithoutARead,
        previous.pendingMacroCalls,
        previous.hasLiveTopLevelAwait,
        previous.errors,
        previous.foldErrorCount,
        previous.asksForMainModule,
        folded.importedNames,
        previous.requiresOfOtherFiles,
        previous.sitesByKind,
        previous.firstCallSite,
      ),
    );
    return new AnalyzedAgain(analysis, hasSameImportSites);
  }
  const scan = pinned(scanFoldedFile(hir, bound, inputs, file, folded, atoms));
  const decision = pinned(decideFormat(hir, bound, folded, scan));
  const isSameTree = decision.formats.get(file.declaredModuleType) === previous.moduleFormat && scan.pendingMacroCalls.length === 0;
  return isSameTree ? new AnalyzedAgain(createAnalysis(hir, folded, scan, decision, file), hasSameImportSites) : null;
}

function decideFormat(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  folded: FoldResult,
  scan: Pinned<ImportScan>,
): FormatDecision {
  "use inline";
  const decisionsOfBunRun = folded.decisions.asFoldedUnderMinifySyntax();
  const decision = pinned(decideModuleFormat(hir, bound, decisionsOfBunRun, scan));
  if (decision.error !== null) return decideModuleFormat(hir, bound, folded.decisions, scan);
  return decision.moved();
}

function createAnalysis(
  hir: Pinned<FileInInArena>,
  folded: FoldResult,
  scan: Pinned<ImportScan>,
  decision: Pinned<FormatDecision>,
  file: Pinned<FileInputs>,
): Pinned<FileAnalysis> {
  return new FileAnalysis(
    folded.decisions,
    /* moduleFormat */ decision.formats.get(file.declaredModuleType),
    decision.formats,
    fileEsmSyntax(hir) !== EsmSyntax.None,
    scan.sites,
    scan.alternatives,
    scan.pathsFromOwnDirectory,
    scan.answersOfResolvers,
    scan.namesOfWorkers,
    scan.pathsOfChangedFiles,
    scan.moduleRelativeReads,
    scan.moduleRelativePatterns,
    scan.readsRuledOut,
    scan.patternsRuledOut,
    scan.callerRelativeReads,
    scan.unknownPathReads,
    scan.pathQueries,
    scan.pathListings,
    scan.foldersEntered,
    scan.readsBelowWorkingFolder,
    scan.namedPaths,
    scan.pathsCreated,
    scan.webAssemblyNames,
    scan.readingFunctions,
    scan.ownFolderArguments,
    scan.knownLoadNames,
    scan.ownUrlArguments,
    scan.exportedFileChangers,
    scan.otherFileQueries,
    scan.dataFileQueries,
    scan.ownPathQueries,
    scan.ownExportQueries,
    scan.namesFromDataFiles,
    scan.namesResolvedFromListedFolders,
    scan.optionsOfResolvesWithUnreadFolders,
    scan.keysStoredInCaches,
    scan.jsxImports,
    scan.unusedImportSymbols,
    scan.importsUsedOnlyInDeadCode,
    scan.importsUsedWithoutARead,
    scan.pendingMacroCalls,
    hasLiveTopLevelAwait(hir, folded.decisions.asFoldedUnderMinifySyntax()),
    joinErrors(folded.errors, scan.errors, decision.error),
    /* foldErrorCount */ folded.errors.length,
    folded.asksForMainModule,
    folded.importedNames,
    scan.requiresOfOtherFiles,
    scan.sitesByKind,
    scan.firstCallSite,
  );
}

function foldBoundFile(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  inputs: Pinned<FoldInputs>,
  file: Pinned<FileInputs>,
  atoms: Pinned<Interner>,
): [FoldResult, Pinned<ImportScan>] {
  "use inline";
  const folded = foldFile(hir, bound, inputs, file, atoms);
  const scan = pinned(scanFoldedFile(hir, bound, inputs, file, folded, atoms));
  return [folded, scan];
}

function scanFoldedFile(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  inputs: Pinned<FoldInputs>,
  file: Pinned<FileInputs>,
  folded: FoldResult,
  atoms: Pinned<Interner>,
): ImportScan {
  "use noinline";
  const scanInputs = pinned(new ScanInputs(hir, bound, folded.decisions, /* fold */ inputs, file, atoms));
  return collectImportSites(scanInputs);
}

function joinErrors(
  foldErrors: Lasting<FoldError[]>,
  scanErrors: Lasting<FoldError[]>,
  formatError: FoldError | null,
): Lasting<FoldError[]> {
  if (scanErrors.length === 0 && formatError === null) return foldErrors;
  const all: Lasting<FoldError[]> = formatError !== null ? [formatError] : [];
  const errors = pinned(new Vec<FoldError>());
  errors.add(foldErrors);
  errors.add(scanErrors);
  errors.add(all);
  return allocSliceCopy(errors.all());
}
