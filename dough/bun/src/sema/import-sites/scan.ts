"use on demand";
"use among threads";
import { Vec, pinned } from "../../../rust/vec.ts";
import type { SemaAtom } from "../atom.ts";
import { sliceIn } from "../fold.ts";
import { EXPR_ID_NONE } from "../hir.ts";
import { fileInHasTypescriptSemantics } from "../hir/runtime-syntax.ts";
import {
  ImportScan,
  ImportSite,
  type ImportSiteKind,
  ImportSiteKindTag,
  ImportSpecifierKind,
  type ScanInputs,
  equalsImportSiteKind,
  importSiteKindCmp,
} from "../import-sites.ts";
import { scanCalls } from "./call-sites.ts";
import { type ImportUses, computeImportUses } from "./import-uses.ts";
import {
  JSX_IMPORT_ALL,
  type JsxImportSet,
  type JsxMode,
  JsxModeKind,
  collectJsxImports,
  jsxImportSetContains,
  jsxImportSiteKind,
} from "./jsx.ts";
import { findPendingMacroCalls } from "./macro-calls.ts";
import { scanStatements } from "./statements.ts";
import { sharedSortUnstableByKey } from "../util.ts";

export function collectImportSites(inputs: Pinned<ScanInputs>): ImportScan {
  const { hir, bound, decisions, fold, file } = inputs;
  const trimsUnusedImports = fileInHasTypescriptSemantics(hir);
  const uses: Pinned<ImportUses> | null = trimsUnusedImports ? computeImportUses(hir, bound, decisions) : null;
  const dropsUnusedImports = trimsUnusedImports && !fold.preservesUnusedImports;
  const statementUses: Pinned<ImportUses> | null = uses !== null && dropsUnusedImports ? uses : null;
  const jsxImports = collectJsxImports(hir, bound, decisions, file.jsx);
  const jsxSites = pinned(createJsxSites(file.jsx, jsxImports));
  const statements = pinned(scanStatements(inputs, statementUses, jsxSites));
  const firstCallSite = statements.sites.length;
  const calls = pinned(scanCalls(inputs, statements.sites));
  const pendingMacroCalls = pinned(findPendingMacroCalls(hir, bound, decisions, file.hostValues));
  const sites = statements.sites;
  const end = sites.length;
  const sitesByKind = pinned(new Vec<u32>());
  sitesByKind.reserve(end);
  for (let item = 0; item < end; item++) sitesByKind.push(item);
  sharedSortUnstableByKey<u32, ImportSiteKind>(sitesByKind.all(), given => sites.room[given].kind, importSiteKindCmp);
  const importsUsedOnlyInDeadCode = uses !== null ? pinned(uses.symbolsUsedOnlyInDeadCode()) : pinned(new Vec<u32>());
  const importsUsedWithoutARead = uses !== null ? pinned(uses.symbolsUsedWithoutARead()) : pinned(new Vec<u32>());
  const unusedImportSymbols = uses !== null ? pinned(uses.unusedSymbols()) : pinned(new Vec<u32>());
  return new ImportScan(
    sliceIn(sites.all()),
    sliceIn(calls.alternatives.all()),
    sliceIn(calls.pathsFromOwnDirectory.all()),
    sliceIn(calls.answersOfResolvers.all()),
    sliceIn(calls.namesOfWorkers.all()),
    sliceIn(calls.pathsOfChangedFiles.all()),
    sliceIn(calls.moduleRelativeReads.all()),
    sliceIn(calls.moduleRelativePatterns.all()),
    sliceIn(calls.readsRuledOut.all()),
    sliceIn(calls.patternsRuledOut.all()),
    sliceIn(calls.callerRelativeReads.all()),
    sliceIn(calls.unknownPathReads.all()),
    sliceIn(calls.pathQueries.all()),
    sliceIn(calls.pathListings.all()),
    sliceIn(calls.foldersEntered.all()),
    sliceIn(calls.readsBelowWorkingFolder.all()),
    sliceIn(calls.namedPaths.all()),
    sliceIn(calls.pathsCreated.all()),
    sliceIn(calls.webAssemblyNames.all()),
    sliceIn(calls.readingFunctions.all()),
    sliceIn(calls.ownFolderArguments.all()),
    sliceIn(calls.knownLoadNames.all()),
    sliceIn(calls.ownUrlArguments.all()),
    sliceIn(calls.exportedFileChangers.all()),
    sliceIn(calls.otherFileQueries.all()),
    sliceIn(calls.dataFileQueries.all()),
    sliceIn(calls.ownPathQueries.all()),
    sliceIn(calls.ownExportQueries.all()),
    sliceIn(calls.namesFromDataFiles.all()),
    sliceIn(calls.namesResolvedFromListedFolders.all()),
    sliceIn(calls.optionsOfResolvesWithUnreadFolders.all()),
    sliceIn(calls.keysStoredInCaches.all()),
    firstCallSite,
    sliceIn(sitesByKind.all()),
    jsxImports,
    sliceIn(unusedImportSymbols.all()),
    sliceIn(importsUsedOnlyInDeadCode.all()),
    sliceIn(importsUsedWithoutARead.all()),
    sliceIn(calls.moduleRequireObjects.all()),
    sliceIn(calls.requiresOfOtherFiles.all()),
    sliceIn(pendingMacroCalls.all()),
    statements.firstRuntimeImport,
    statements.hasImportEqualsRequire,
    sliceIn(statements.errors.all()),
  );
}

function createJsxSites(mode: JsxMode, imports: JsxImportSet): Vec<ImportSite> {
  if (mode.kind === JsxModeKind.Classic) return new Vec<ImportSite>();
  const automatic = mode.value;
  const modules: [[ImportSiteKind, SemaAtom], [ImportSiteKind, SemaAtom]] = [
    [{ kind: ImportSiteKindTag.JsxRuntime }, automatic.runtimeSpecifier],
    [{ kind: ImportSiteKindTag.JsxPackage }, automatic.packageSpecifier],
  ];
  const all: Lasting<[ImportSiteKind, u32][]> = [modules[0], modules[1]];
  const vec = pinned(new Vec<ImportSite>());
  for (const item of all) {
    const kind = item[0];
    let found: boolean = false;
    for (const item of [JSX_IMPORT_ALL[0], JSX_IMPORT_ALL[1], JSX_IMPORT_ALL[2], JSX_IMPORT_ALL[3], JSX_IMPORT_ALL[4]] as const) {
      if (!jsxImportSetContains(imports, item)) continue;
      if (equalsImportSiteKind(jsxImportSiteKind(item), kind)) {
        found = true;
        break;
      }
    }
    if (!found) continue;
    vec.push(
      new ImportSite(
        /* kind */ item[0],
        { kind: ImportSpecifierKind.Constant, value: item[1] },
        /* specifierNode */ EXPR_ID_NONE,
        /* attributes */ EXPR_ID_NONE,
        /* isHostValue */ false,
      ),
    );
  }
  return vec.moved();
}
