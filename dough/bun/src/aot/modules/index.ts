"use on demand";
"use among threads";
import { Buf, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, isAsciiDigit, isSame, kept } from "../../../rust/bytes.ts";
import { holdsFor, orderOf, unreachable } from "../../../rust/core.ts";
import { orderOfOptions } from "../../../rust/formatting.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { Vec, filled, partitionPoint, pinned, roomy, searchBy, vecOf } from "../../../rust/vec.ts";
import { int, subarray } from "dough";
import type { BuiltinNames } from "../builtins/names.ts";
import type { Platforms } from "../builtins/table/entries.ts";
import { mapEach } from "../ir/parallel.ts";
import type { KnownHelpers } from "../known-helpers.ts";
import { runStepsBeside, runStepsBeside_UnitModuleGraphFnFn } from "../link/beside.ts";
import { EntryPointKind, SourceKindTag, type Sources, parsedSource } from "../load/sources.ts";
import type { ModuleExport, ModuleRequest, SpelledModule } from "./bindings.ts";
import { CommonJsExports, CommonJsInput, type CommonJsTexts, scanCommonjsModules } from "./commonjs-exports.ts";
import type { DeferredExports } from "./deferred-exports.ts";
import { type EvictedModules, findEvictedModules, findFilesThatRunAgain } from "./evicted.ts";
import {
  type BegunExports,
  type ExportTables,
  type ImportsFoundInCommonJs,
  type ImportsFromCommonJs,
  type Resolution,
  ResolutionKind,
  beginExports,
  findAmbiguousNames,
  finishExports,
  resolveBegunExports,
} from "./exports.ts";
import { collectExportEntries } from "./exports/entries.ts";
import { FailureEffect, type ModuleFailure, type PendingFailure, numberFailures } from "./failures.ts";
import { FileRow, StarNamesLeftOut, type StoredSiteAnswer, find, moduleGraphFinish } from "./graph.ts";
import {
  FileImports,
  type MockedModules,
  type PendingBinding,
  type PendingJsxImport,
  bindImports,
  findMockedModules,
  finishBindings,
  finishNamedMembers,
} from "./imports.ts";
import type { InstanceLayout } from "./instances.ts";
import { fileInterop } from "./interop.ts";
import { type ImportTypeKind, ModuleSet, collectModules } from "./module-set.ts";
import { type EvaluationOrder, type PlannedSites, type SiteKey, SitePosition, computeOrder, siteKeyCmp } from "./order.ts";
import { ModuleGraph, type ModuleRef, ModuleRefKind, OfModuleRef, Plan, StoredSite } from "./plan.ts";
import {
  type FinishedRequests,
  type ScannedSite,
  ScannedSiteKind,
  type Scans,
  findFilesThatLoadThemselves,
  findSpelling,
  finishRequests,
  finishSiteAnswers,
  leaveImportsOfTestFilesToLoader,
  requestFoldersOfDatabasesFirst,
  scanFiles,
} from "./requests.ts";
import { isDeclaredFreeOfSideEffects } from "./side-effects.ts";
import { ReplacedNames, numberSyntheticExports } from "./synthetic-exports.ts";
import { asksForOriginalBesideMock } from "./test-replacements.ts";
import {
  fillPlanOfCopies,
  fillPlanOfLoads,
  fillPlanOfReloads,
  findAbsentModulesNamedByMocks,
  findEsPackagesThatMocksName,
  findModulesNamedByMocks,
  findReloadableCommonjsFiles,
  findReloadableFiles,
  findStatementCheckingFiles,
  findTestFilesThatAskLoader,
  isAnyModuleMocked,
} from "./test-run-evictions.ts";
import { NamesHandedOn } from "./test-run-names-handed-on.ts";
import {
  NamedByMocksKind,
  type UnloadableModule,
  dropErrorsOfUnloadableModules,
  findFilesThatSitesName,
  findUnloadableModules,
  letLateCommonjsFilesFailAtLoad,
  letUnlinkableModulesFailAtLoad,
} from "./unloadable.ts";
import { StepClock } from "../statistics.ts";
import { sayWhatTestsReplace } from "../test-run-report/index.ts";
import type { RunContents } from "../test-runs/index.ts";
import { endsWithModuleInText } from "../test-runs/texts.ts";
import { BuiltinId, RuntimeModule, builtinIdCmp, builtinIdFromWire, runtimeModuleCmp } from "../../codegen/aot-builtin-ids.ts";
import { isEsModule, lookupEntry, ownMember, textOfName } from "../../codegen/aot-builtin-table.ts";
import { ModuleKind } from "../../codegen/aot-schema.ts";
import { Stage } from "../../codegen/aot-schema-interface.ts";
import { u32Cmp } from "../../common/answers.ts";
import { OfFileIdAndAtomAtom } from "../../common/manuals.ts";
import { extendFromBoxes } from "../../model/aot/ir/parallel.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet, Iter } from "../../model/std/collections/hash/set.ts";
import { type Interner, OfU32, type SemaAtom, __proto__ } from "../../sema/atom.ts";
import type { MemberStores } from "../../sema/bind/static-referent.ts";
import { type ExprId, type ImportedRequire, type StmtId, fnIdCmp, stmtIdFrom, stmtIdSome } from "../../sema/hir.ts";
import { type ImportSiteKind, ImportSiteKindTag, ImportSpecifierKind } from "../../sema/import-sites.ts";
import type { JsxImport } from "../../sema/import-sites/jsx.ts";
import { type FileId, type Files, OfFileId, type Sym, fileIdCmp } from "../../sema/program.ts";
import { filesAnalysis, filesDeclaredSideEffects } from "../../sema/program/code-graph.ts";
import {
  sharedSortUnstable,
  sharedSortUnstable2,
  sharedSortUnstable4,
  sharedSortUnstableBy,
  sharedSortUnstableByKey,
} from "../../sema/util.ts";

export class BindInput implements Value {
  constructor(
    readonly files: Files,
    public sources: Pinned<Sources>,
    readonly builtinNames: Pinned<BuiltinNames>,
    readonly deferredExports: DeferredExports,
    readonly knownHelpers: Pinned<KnownHelpers>,
    readonly platform: Platforms,
    readonly externalPackages: Lasting<Pinned<Buf>[]>,
    readonly replacedBuiltins: Lasting<u32[]>,
    readonly namesAddedToBuiltins: Lasting<[BuiltinId, SemaAtom][]>,
    readonly runsInPlace: boolean,
    readonly ignoresDeclaredSideEffects: boolean,
    readonly mocksAnyModule: boolean,
    readonly mockedLibraryModules: Lasting<RuntimeModule[]>,
    readonly handsOnAnyModule: boolean,
    readonly anyModuleLoadsAgain: boolean,
    readonly runsTests: boolean,
    readonly runnerStartsEntryPoints: boolean,
    readonly writtenEntryPointCount: usize,
    readonly entryPointsRunAgain: boolean,
    readonly typescriptDropsAbsentExports: boolean,
    readonly runsInSeveralRealms: boolean,
    readonly filesAreNamedOutOfSight: boolean,
    readonly helpersOfTestsNameFiles: boolean,
    readonly run: Pinned<RunContents>,
    readonly inParallel: (a: usize, b: (a: usize) => void) => void,
    readonly beside: (a: () => void, b: () => void) => void,
  ) {}

  isPlainName(this: Pinned<BindInput>, name: SemaAtom): boolean {
    "use inline";
    const all = this.files.atoms.bytes(name);
    const isIndex = all.length > 0 && isAsciiDigit(all[0]);
    return !isIndex && !this.everyObjectHas(name);
  }

  everyObjectHas(this: Pinned<BindInput>, name: SemaAtom): boolean {
    const atoms = this.files.atoms;
    const listed = this.builtinNames.get(name);
    const isMember = listed !== null && ownMember(BuiltinId.ObjectPrototype, listed) !== null;
    const sought = atoms.bytes(name);
    const added = this.namesAddedToBuiltins;
    const isAdded = !(
      searchBy(added, ([holder, laid]) => {
        const all = atoms.bytes(laid);
        return builtinIdCmp(holder, BuiltinId.ObjectPrototype) || orderOfBytes(all, sought);
      }) instanceof ThrownUsize
    );
    return isMember || isAdded || name === __proto__;
  }
}

class BoundModules implements Value {
  constructor(readonly graph: ModuleGraph) {}
}

class ScannedModules implements Value {
  constructor(
    readonly scans: Inline<Pinned<Scans>>,
    readonly unloadable: Inline<Pinned<Vec<UnloadableModule>>>,
    readonly evicted: EvictedModules,
    readonly modules: Inline<Pinned<ModuleSet>>,
    readonly runAgain: Inline<Pinned<Vec<ModuleRef>>>,
    readonly reloadableEsModules: Inline<Pinned<Vec<ModuleRef>>>,
    readonly isReloadable: Inline<Pinned<Vec<boolean>>>,
    readonly absentModules: Inline<Pinned<Vec<ModuleRef>>>,
    readonly testFilesThatAskLoader: Inline<Pinned<Vec<FileId>>>,
    readonly bindsSkippableStatements: boolean,
  ) {}
}

const enum StatementsLeft {
  StatementCheckers,
  All,
}

export function bindModules(input: Pinned<BindInput>): BoundModules {
  const scanned = scanModules(input, StatementsLeft.StatementCheckers);
  const scannedModules = bindScannedModules(input, scanned);
  if (scannedModules !== null) return scannedModules;
  const scanned2 = scanModules(input, StatementsLeft.All);
  return bindScannedModules(input, scanned2)!;
}

function scanModules(input: Pinned<BindInput>, left: StatementsLeft): Pinned<ScannedModules> {
  const steps = StepClock.new(Stage.BindModules);
  const scans = scanFiles(input);
  const foldersOfDatabases = pinned(requestFoldersOfDatabasesFirst(input, scans));
  steps.end("bind: scan files");
  letLateCommonjsFilesFailAtLoad(input, scans);
  const unloadable = pinned(findUnloadableModules(input, scans));
  const evicted = findEvictedModules(input, scans);
  steps.end("bind: unloadable and evicted modules");
  const checksStatements =
    left === StatementsLeft.StatementCheckers && evicted.isEveryModule ? findStatementCheckingFiles(input, scans) : null;
  const asksLoader = (importer: FileId, imported: FileId): boolean => {
    const all: Lasting<Pinned<Vec<boolean>>[]> = checksStatements !== null ? [checksStatements] : [];
    const isBoundAtRunTime =
      evicted.leaves({ kind: ModuleRefKind.File, value: imported }) || (evicted.isEveryModule && all.every(x => x.room[importer]));
    if (!isBoundAtRunTime) return false;
    const kind = input.sources.kind(imported);
    if (kind.kind === SourceKindTag.Program) {
      const kind2 = fileInterop(input.files, input.sources, imported).kind;
      if (kind2 === ModuleKind.SourceText || kind2 === ModuleKind.CommonJs) return true;
      return false;
    }
    if (kind.kind === SourceKindTag.Data) return true;
    return false;
  };
  leaveImportsOfTestFilesToLoader(input, scans, asksLoader);
  const moduleRefs = runStepsBeside(
    input.beside,
    steps,
    ["bind: collect modules: files that run again", "the modules"],
    () => {
      const kinds = ModuleSet.withKindsAlone(input, scans);
      return findFilesThatRunAgain(input, scans, kinds, evicted);
    },
    () => collectModules(input, scans),
  );
  const runAgain2 = moduleRefs[0][0];
  const textsListedAhead = moduleRefs[0][1];
  const modules = moduleRefs[1];
  modules.textsListedAhead = textsListedAhead;
  modules.foldersOfDatabases.become(foldersOfDatabases);
  if (input.entryPointsRunAgain) {
    for (const item of input.sources.getEntryPoints()) runAgain2.push({ kind: ModuleRefKind.File, value: item.file });
  }
  runAgain2.add(findEsPackagesThatMocksName(input, scans).all());
  const absentModules = pinned(findAbsentModulesNamedByMocks(input, scans));
  let testFilesThatAskLoader: Pinned<Vec<FileId>> = new Vec<u32>();
  const takesModulesOut = evicted.isAnyModuleTakenOut || (evicted.getModules().length !== 0 && !isAnyModuleMocked(input));
  if (takesModulesOut) testFilesThatAskLoader = findTestFilesThatAskLoader(input, scans, runAgain2);
  const isReloadable = pinned(findReloadableFiles(input, scans, absentModules.all(), testFilesThatAskLoader.all()));
  // What the loader finds by itself has the loader's module records.
  const all = modules.leftToLoader.all();
  for (const [, file] of all) isReloadable.room[file] = false;
  modules.reloadableCommonjsFiles.become(findReloadableCommonjsFiles(input, scans, absentModules.all(), isReloadable.all()));
  for (const reloadableCommonjsFile of modules.reloadableCommonjsFiles.all()) {
    runAgain2.push({ kind: ModuleRefKind.File, value: reloadableCommonjsFile });
  }
  const compiledFiles = input.files.codeGraph.compiledFiles;
  const reloadableEsModules = pinned(new Vec<ModuleRef>());
  for (const compiledFile of compiledFiles) {
    if (!(isReloadable.room[compiledFile] && scans.of(compiledFile).interop.kind === ModuleKind.SourceText)) continue;
    reloadableEsModules.push({ kind: ModuleRefKind.File, value: compiledFile });
  }
  return new ScannedModules(
    scans.moved(),
    unloadable.moved(),
    evicted,
    modules.moved(),
    runAgain2.moved(),
    reloadableEsModules.moved(),
    isReloadable.moved(),
    absentModules.moved(),
    testFilesThatAskLoader.moved(),
    /* bindsSkippableStatements */ checksStatements !== null,
  );
}

/** `null` where statements that may be left to the loader close a cycle that the loader alone can load. */
function bindScannedModules(input: Pinned<BindInput>, scanned: Pinned<ScannedModules>): BoundModules | null {
  const {
    scans,
    unloadable,
    evicted,
    modules,
    runAgain: runAgain2,
    reloadableEsModules,
    isReloadable,
    absentModules,
    testFilesThatAskLoader,
    bindsSkippableStatements,
  } = scanned;
  const fileCount = input.files.modules.length;
  const steps = StepClock.new(Stage.BindModules);
  const reevaluatedModules = pinned(new Vec<ModuleRef>());
  reevaluatedModules.add(runAgain2.all());
  reevaluatedModules.add(reloadableEsModules.all());
  modules.findInnerModules(input, reevaluatedModules.all());
  steps.end("bind: collect modules: modules inside files");
  const evaluationOrder = runStepsBeside(
    input.beside,
    steps,
    ["bind: order, CommonJS modules", "entries of exports, stars, nodes"],
    (): [EvaluationOrder, Pinned<PlannedSites>, Pinned<CommonJsTexts>] => {
      const [order, sites]: [EvaluationOrder, Pinned<PlannedSites>] = computeOrder(input, scans, modules);
      const texts = scanCommonjsModules(
        new CommonJsInput(
          /* bind */ input,
          scans,
          modules,
          (module: ModuleRef): boolean => order.half(module),
          (module: ModuleRef): boolean => order.halfAtLink(module),
          (file: FileId): boolean => order.isPrefixRoot(file),
        ),
      );
      return [order, sites, texts];
    },
    (): [Pinned<MockedModules>, BegunExports] => {
      const entries = collectExportEntries(input, scans, modules);
      const mocked = findMockedModules(input, scans, modules);
      const begun = beginExports(input, scans, modules, entries, mocked);
      return [mocked, begun];
    },
  );
  const order = evaluationOrder[0][0];
  const sites = evaluationOrder[0][1];
  const texts = evaluationOrder[0][2];
  const mocked = evaluationOrder[1][0];
  const begun = evaluationOrder[1][1];
  if (bindsSkippableStatements && order.defersCyclesToLoader) return null;
  const commonjsInput = pinned(
    new CommonJsInput(
      /* bind */ input,
      scans,
      modules,
      (module: ModuleRef): boolean => order.half(module),
      (module: ModuleRef): boolean => order.halfAtLink(module),
      (file: FileId): boolean => order.isPrefixRoot(file),
    ),
  );
  const markersStoredFromOutside = pinned(texts.markersStoredFromOutside()).all();
  const set = pinned(HashSet.default2<ModuleRef, typeof OfModuleRef>(OfModuleRef));
  for (const value of markersStoredFromOutside) {
    set.insert(value);
  }
  const namesWithoutCode = pinned(mocked.namesWithoutCode.clone());
  const [tables, importsFromCommonjs]: [Pinned<ExportTables>, ImportsFromCommonJs] = resolveBegunExports(
    input.files,
    scans,
    modules,
    begun,
    texts,
    mocked,
  );
  sites.settle(input.files, modules, tables);
  steps.end("bind: resolve exports");
  const findMarker = (module: ModuleRef): boolean | null => {
    const kind = modules.interop(module).kind;
    if (set.has(module)) return null;
    if (kind === ModuleKind.SourceText) return true;
    if (kind === ModuleKind.CommonJs) return texts.marker(module);
    return null;
  };
  const isRequiredByStar = (file: FileId, required: ExprId): boolean => texts.isRequiredByStar(file, required);
  const isHolderInErasedGetter = (file: FileId, holder: ExprId): boolean => texts.isHolderInErasedGetter(file, holder);
  const [foundInCommonjs, imports]: [ImportsFoundInCommonJs, Pinned<Vec<Pinned<FileImports>>>] = runStepsBeside(
    input.beside,
    steps,
    ["bind: imports from CommonJS modules", "imports"],
    (): ImportsFoundInCommonJs => tables.findImportsFromCommonjsModules(modules, importsFromCommonjs),
    (): Pinned<Vec<Pinned<FileImports>>> =>
      bindImports(input, scans, modules, tables, order, sites, findMarker, isRequiredByStar, isHolderInErasedGetter, evicted),
  );
  tables.keepImportsFromCommonjsModules(foundInCommonjs);
  for (const file of imports.all()) {
    const moduleRefs: Lasting<Pinned<Vec<ModuleRef>>[]> = [file.importedNamespaces, file.namespacesHandedOut, file.namespacesSpiedOnWhole];
    for (const part of moduleRefs) {
      const partModuleRefs = part.all();
      for (let i = 0; i < partModuleRefs.length; i++) {
        const next = modules.moduleBehind(partModuleRefs[i]);
        partModuleRefs[i] = next;
      }
    }
  }
  const fileImportss = imports.all();
  const importedNamespaces = pinned(new Vec<ModuleRef>());
  for (const part of fileImportss) {
    for (const importedNamespace of part.importedNamespaces.all()) {
      importedNamespaces.push(importedNamespace);
    }
  }
  const fileImportss2 = imports.all();
  const replacedVariables = pinned(new Vec<Sym>());
  for (const part of fileImportss2) {
    for (const replacedVariable of part.replacedVariables.all()) {
      replacedVariables.push(replacedVariable);
    }
  }
  const fileImportss3 = imports.all();
  const replacedNames = pinned(new Vec<[ModuleRef, u32]>());
  for (const part of fileImportss3) {
    for (const replacedName of part.replacedNames.all()) {
      replacedNames.push(replacedName);
    }
  }
  const replacedResolutions = pinned(new Vec<Resolution>());
  const replace = (resolution: Resolution): void => {
    replacedResolutions.push(resolution);
  };
  const fileImportss4 = imports.all();
  const set2 = pinned(HashSet.default2<ModuleRef, typeof OfModuleRef>(OfModuleRef));
  for (const part of fileImportss4) {
    for (const value of part.mockedModules.all()) {
      set2.insert(value);
    }
  }
  if (input.run.modulesReplacedInText.length !== 0) {
    for (const file of modules.compiledFiles.all()) {
      const path = input.files.module(file).path.pretty;
      if (input.run.isReplacedInText(input.files.atoms, path)) {
        set2.insert({ kind: ModuleRefKind.File, value: file });
      }
    }
  }
  // The importers of these files read them as they read a file that a mock names.
  for (const reloadableCommonjsFile of modules.reloadableCommonjsFiles.all()) {
    const value: ModuleRef = { kind: ModuleRefKind.File, value: reloadableCommonjsFile } as ModuleRef;
    set2.insert(value);
  }
  const namedByMocks = pinned(set2.clone());
  const iterator: Pinned<Iter<ModuleRef>> = new Iter<ModuleRef>(namedByMocks.all.all(), 0);
  const mockedLibraryModules = input.mockedLibraryModules;
  const mockedEsModulesOfLibrary = pinned(new Vec<RuntimeModule>());
  {
    for (let module = iterator.next(); module !== null; module = iterator.next()) {
      const runtimeModule = module.kind === ModuleRefKind.Runtime ? module.value : null;
      if (runtimeModule === null) continue;
      if (!isEsModule(runtimeModule)) continue;
      mockedEsModulesOfLibrary.push(runtimeModule);
    }
    for (const mockedLibraryModule of mockedLibraryModules) {
      if (!isEsModule(mockedLibraryModule)) continue;
      mockedEsModulesOfLibrary.push(mockedLibraryModule);
    }
  }
  if (mockedEsModulesOfLibrary.length !== 0) {
    for (const file of modules.compiledFiles.all()) {
      const kind = input.sources.kind(file);
      if (kind.kind === SourceKindTag.RuntimeModule) {
        const module = kind.value;
        if (mockedEsModulesOfLibrary.all().includes(module)) {
          set2.insert({ kind: ModuleRefKind.File, value: file });
        }
      }
    }
  }
  const iterator2: Pinned<Iter<ModuleRef>> = new Iter<ModuleRef>(set2.all.all(), 0);
  const mockedFilesWithStars = pinned(new Vec<u32>());
  for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
    const f = (given: ModuleRef): FileId | null => {
      const file = modules.tableFile(given);
      if (file === null) return null;
      return tables.hasDynamicNames(given) ? file : null;
    };
    const fileId = f(next);
    if (fileId === null) continue;
    mockedFilesWithStars.push(fileId);
  }
  for (const file of mockedFilesWithStars.all()) {
    set2.extend2Vec<Pinned<Vec<ModuleRef>>>(findModulesBehindStars(input, scans, modules, file));
  }
  if (input.runsTests) {
    for (const file of modules.compiledFiles.all()) {
      if (scans.of(file).failures.length === 0) continue;
      const names = tables.names(file);
      for (const [, resolved] of names) {
        replace(resolved.resolution);
      }
    }
  }
  let spyMayReachAnyModule: boolean = false;
  const fileImportss5 = imports.all();
  const all = input.run.namesSpied.all();
  const set3 = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
  {
    for (const item of fileImportss5) {
      for (const value of item.spiesOnUnknownObjects.names.all()) {
        set3.insert(value);
      }
    }
    for (const value of all) {
      set3.insert(value);
    }
  }
  const isAnyNameSpiedOn = input.run.spiesUnderAnyName || fileImportss5.some(x => x.spiesOnUnknownObjects.isAnyName);
  if ((input.runsTests as boolean) && (isAnyNameSpiedOn || set3.all.length !== 0)) {
    const fileImportss = imports.all();
    const set4 = pinned(HashSet.default2<ModuleRef, typeof OfModuleRef>(OfModuleRef));
    for (const part of fileImportss) {
      for (const value of part.namespacesHandedOut.all()) {
        set4.insert(value);
      }
    }
    for (const file of modules.compiledFiles.all()) {
      for (const value of tables.names(file)) {
        const resolved = value[1];
        const resolution = resolved.resolution;
        const moduleRef = resolution.kind === ResolutionKind.Namespace ? resolution.module : null;
        if (moduleRef === null) continue;
        set4.insert(moduleRef as ModuleRef);
      }
    }
    if (input.handsOnAnyModule) {
      spyMayReachAnyModule = true;
      for (const compiledFile of modules.compiledFiles.all()) {
        const value: ModuleRef = { kind: ModuleRefKind.File, value: compiledFile } as ModuleRef;
        set4.insert(value);
      }
    }
    const iterator: Pinned<Iter<ModuleRef>> = new Iter<ModuleRef>(set4.all.all(), 0);
    for (let module = iterator.next(); module !== null; module = iterator.next()) {
      const file = modules.tableFile(module);
      if (file === null) {
        set2.insert(module);
        continue;
      }
      const isSourceText = modules.interop(module).kind === ModuleKind.SourceText;
      const names = tables.names(file);
      for (const [name, resolved] of names) {
        let holds: boolean = isAnyNameSpiedOn || !isSourceText;
        if (!holds) {
          holds = set3.has(name);
        }
        if (holds) replace(resolved.resolution);
      }
      if (!tables.hasDynamicNames(module)) continue;
      for (const behind of pinned(findModulesBehindStars(input, scans, modules, file)).all()) {
        if (isAnyNameSpiedOn) {
          set2.insert(behind);
          continue;
        }
        const iterator: Pinned<Iter<SemaAtom>> = new Iter<SemaAtom>(set3.all.all(), 0);
        for (let name: SemaAtom | null = iterator.next(); name !== null; name = iterator.next()) {
          replace(tables.resolveIn(modules, behind, name).resolution);
        }
      }
    }
    for (const file of modules.compiledFiles.all()) {
      if (scans.of(file).interop.kind === ModuleKind.Data) {
        const names = tables.names(file);
        for (const [, resolved] of names) {
          replace(resolved.resolution);
        }
      }
    }
  }
  if (input.run.exportsSpiedInText.length !== 0) {
    for (const file of modules.compiledFiles.all()) {
      const path = input.files.module(file).path.pretty;
      for (const name of input.run.exportsSpiedInText.all()) {
        if (!endsWithModuleInText(path, input.files.atoms.bytes(name[0]))) continue;
        const name2 = name[1];
        replace(tables.resolveIn(modules, { kind: ModuleRefKind.File, value: file }, name2).resolution);
      }
    }
  }
  for (const part of imports.all()) {
    for (const module of part.namespacesSpiedOnWhole.all()) {
      const file = modules.tableFile(module);
      if (file !== null && !tables.hasDynamicNames(module)) {
        const names = tables.names(file);
        for (const [, resolved] of names) {
          replace(resolved.resolution);
        }
      } else if (file !== null) {
        set2.insert(module);
        set2.extend2Vec<Pinned<Vec<ModuleRef>>>(findModulesBehindStars(input, scans, modules, file));
      } else {
        set2.insert(module);
      }
    }
  }
  if (modules.hasSiblingForms()) {
    for (const file of modules.compiledFiles.all()) {
      const hasSiblings = (): boolean => {
        const moduleRef: ModuleRef = { kind: ModuleRefKind.File, value: file } as ModuleRef;
        let siblings: Lasting<[FileId, FileId, ImportTypeKind][]>;
        if (moduleRef.kind === ModuleRefKind.File) {
          const file = moduleRef.value;
          const start = partitionPoint(
            modules.siblingForms.room,
            0,
            modules.siblingForms.length,
            (entry: [FileId, FileId, ImportTypeKind]): boolean => fileIdCmp(entry[0], file) < 0,
          );
          const count = partitionPoint(
            modules.siblingForms.room,
            start,
            modules.siblingForms.length,
            (entry: [FileId, FileId, ImportTypeKind]): boolean => entry[0] === file,
          );
          siblings = subarray(modules.siblingForms.room, start, start + count);
        } else {
          siblings = [];
        }
        const siblings2: Lasting<[FileId, FileId, ImportTypeKind][]> = siblings;
        let count = 0;
        for (const item of siblings2) {
          count++;
        }
        return count !== 0;
      };
      if (scans.of(file).interop.kind === ModuleKind.Data && hasSiblings()) {
        const names = tables.names(file);
        for (const [, resolved] of names) {
          replace(resolved.resolution);
        }
      }
    }
  }
  const mocksAnyModule = input.mocksAnyModule || imports.all().some(x => x.mocksAnyModule);
  if (mocksAnyModule) {
    for (const compiledFile of modules.compiledFiles.all()) {
      const value: ModuleRef = { kind: ModuleRefKind.File, value: compiledFile } as ModuleRef;
      set2.insert(value);
    }
  }
  const mockedFiles = pinned(new Iter<ModuleRef>(set2.all.all(), 0));
  const iterator3 = mockedFiles;
  for (let module = iterator3.next(); module !== null; module = iterator3.next()) {
    const file = modules.tableFile(module);
    if (file === null) continue;
    const names = tables.names(file);
    for (const [, resolved] of names) {
      replace(resolved.resolution);
    }
  }
  const namesFoundInRun = pinned(HashSet.default2<[FileId, SemaAtom], typeof OfFileIdAndAtomAtom>(OfFileIdAndAtomAtom));
  const searchedFiles = pinned(HashSet.default2<FileId, typeof OfFileId>(OfFileId));
  for (;;) {
    const resolution: Resolution | null = replacedResolutions.length > 0 ? replacedResolutions.pop() : null;
    if (resolution === null) break;
    matched: {
      let file: FileId;
      let name: SemaAtom;
      arm: {
        switch (resolution.kind) {
          case ResolutionKind.Variable: {
            const variable = resolution.value;
            replacedVariables.push(variable);
            break matched;
          }
          case ResolutionKind.Synthetic:
            replacedNames.push([resolution.module, resolution.name]);
            break matched;
          case ResolutionKind.RuntimeMember:
            replacedNames.push([{ kind: ModuleRefKind.Runtime, value: resolution.module }, resolution.name]);
            break matched;
          case ResolutionKind.LiveName:
            if (resolution.module.kind === ModuleRefKind.File) {
              const resolutionFile = resolution.module.value;
              const resolutionName = resolution.name;
              file = resolutionFile;
              name = resolutionName;
              break arm;
            }
            break matched;
          case ResolutionKind.DynamicStar: {
            const resolutionFile = resolution.module;
            const resolutionName = resolution.name;
            file = resolutionFile;
            name = resolutionName;
            break arm;
          }
          case ResolutionKind.Namespace:
          case ResolutionKind.Unloadable:
          case ResolutionKind.NotFound:
          case ResolutionKind.Ambiguous:
            break matched;
        }
        unreachable();
      }
      if (modules.tableFile({ kind: ModuleRefKind.File, value: file }) === null || !namesFoundInRun.insert([file, name])) continue;
      for (const item of pinned(tables.namesBehind(scans, file, name)).all()) {
        const statementOrResult = tables.findStatementOrResult(item[0], item[1]);
        if (statementOrResult === null) continue;
        replacedResolutions.push(statementOrResult);
      }
      if (tables.hasDynamicNames({ kind: ModuleRefKind.File, value: file }) && searchedFiles.insert(file))
        set2.extend2Vec<Pinned<Vec<ModuleRef>>>(findModulesBehindStars(input, scans, modules, file));
    }
  }
  const ofLibrary = (given: ModuleRef): RuntimeModule | null => {
    if (given.kind === ModuleRefKind.Runtime) {
      return given.value;
    }
    return null;
  };
  const iterator4: Pinned<Iter<ModuleRef>> = new Iter<ModuleRef>(set2.all.all(), 0);
  const mockedLibraryModules2 = pinned(new Vec<RuntimeModule>());
  for (let next = iterator4.next(); next !== null; next = iterator4.next()) {
    const library = ofLibrary(next);
    if (library === null) continue;
    mockedLibraryModules2.push(library);
  }
  sharedSortUnstable<RuntimeModule>(mockedLibraryModules2.all(), runtimeModuleCmp);
  for (const part of imports.all()) {
    for (const value of part.libraryModulesAnsweredFor.all()) {
      const value2: ModuleRef = { kind: ModuleRefKind.Runtime, value } as ModuleRef;
      set2.insert(value2);
    }
  }
  const replaced = new ReplacedNames(replacedNames.all(), set2, mocksAnyModule || spyMayReachAnyModule);
  if (input.runsTests as boolean)
    sayWhatTestsReplace(
      replacedVariables.length,
      modules.compiledFiles.length,
      set2.all.length,
      isAnyNameSpiedOn,
      set3.all.length,
      spyMayReachAnyModule,
    );
  steps.end("bind: what mocks and spies replace");
  const synthetic = numberSyntheticExports(input, modules, tables, imports.all(), texts, replaced);
  steps.end("bind: number synthetic exports");
  const stepsBeside: [
    [Pinned<Vec<[FileId, Pinned<Vec<Pinned<PendingFailure>>>]>>, Pinned<FinishedRequests>, Pinned<Vec<boolean>>, Pinned<Vec<boolean>>],
    Pinned<CommonJsExports>,
  ] = runStepsBeside(
    input.beside,
    steps,
    ["bind: failures, requests", "exports of CommonJS modules"],
    (): [
      Pinned<Vec<[FileId, Pinned<Vec<Pinned<PendingFailure>>>]>>,
      Pinned<FinishedRequests>,
      Pinned<Vec<boolean>>,
      Pinned<Vec<boolean>>,
    ] => [
      collectPendingFailures(scans, modules, tables, imports.all()),
      finishRequests(scans, modules, tables, order, sites, set2),
      findLibraryFiles(input),
      findFilesThatSitesName(input, scans),
    ],
    (): Pinned<CommonJsExports> => CommonJsExports.finish(commonjsInput, texts, tables, imports.all(), synthetic),
  );
  const pending = stepsBeside[0][0];
  const requests = stepsBeside[0][1];
  const isLibrary = stepsBeside[0][2];
  const filesThatSitesName = stepsBeside[0][3];
  const commonjsExports = stepsBeside[1];
  for (const fileImports of imports.all()) {
    for (const module of fileImports.exportsValues.all()) {
      commonjsExports.lookAt(module);
    }
    const moduleRefs = fileImports.calledMembers.all();
    for (const [accessed, owner, name] of moduleRefs) {
      if (!commonjsExports.ignoresThis(owner, name)) commonjsExports.lookAt(accessed);
    }
  }
  const moduleRefs = replacedNames.all();
  for (const [module] of moduleRefs) {
    commonjsExports.lookAt(module);
  }
  for (const fileImports of imports.all()) {
    const moduleRefs = fileImports.calledNamespaceMembers.all();
    for (const [module, name] of moduleRefs) {
      commonjsExports.callThroughNamespace(module, name);
    }
  }
  letUnlinkableModulesFailAtLoad(
    input,
    scans,
    filesThatSitesName.all(),
    pending.all(),
    imports.all(),
    mocksAnyModule ? { kind: NamedByMocksKind.AnyFile } : { kind: NamedByMocksKind.Files, value: namedByMocks },
    unloadable,
  );
  dropErrorsOfUnloadableModules(pending.all(), unloadable.all());
  const failures = numberFailures(fileCount, pending);
  commonjsExports.numberChecks(failures);
  const loadFailures = pinned(roomy<[u32, u32]>(unloadable.length));
  const erasedStatements = pinned(findStatementsOfInnerModules(modules));
  for (const module of unloadable.all()) {
    loadFailures.push([module.file, failures.idOf(module.importer, module.order)]);
    const hir = input.files.hir(module.file);
    const range: [usize, usize] = hir.body.range();
    const ids = hir.ids;
    const from = range[0];
    const to = range[1];
    for (let i = from; i < to; i++) {
      erasedStatements.push([module.file, stmtIdFrom(ids[i])]);
    }
  }
  const modulesAll = modules.compiledFiles.all();
  const fileImportss6 = imports.all();
  const count = Math.min(modulesAll.length, fileImportss6.length);
  const vec: Pinned<Vec<[FileId, Pinned<FileImports>]>> = new Vec<[u32, Pinned<FileImports>]>();
  vec.reserve(count);
  for (let i = 0; i < count; i++) {
    vec.push([modulesAll[i], fileImportss6[i]]);
  }
  let compiledFiles = vec.all();
  const all2 = modules.recordFiles.all();
  const moduleRequests = requests.files.all();
  const count2 = Math.min(all2.length, moduleRequests.length);
  const drafts = pinned(new Vec<[u32, Pinned<Vec<Pinned<ModuleRequest>>>, Pinned<FileImports> | null]>());
  drafts.reserve(count2);
  for (let i = 0; i < count2; i++) {
    const file = all2[i];
    const requests = moduleRequests[i];
    const left = compiledFiles;
    const x = left.length > 0 && left[0][0] === file;
    let compiled: [FileId, Pinned<FileImports>] | null;
    if (x) {
      compiledFiles = subarray(left, 1);
      compiled = left[0];
    } else {
      compiled = null;
    }
    drafts.push([file, requests, compiled !== null ? compiled[1] : null]);
  }
  const reachesMock = findFilesThatReachMocks(drafts.all(), requests.innerModules.all(), namedByMocks);
  const namesHandedOn = NamesHandedOn.find(scans, tables, modules, mocked, namedByMocks, mocksAnyModule);
  const isLeftToLoader = pinned(vecOf(filled<boolean>(fileCount, false)));
  const loaders = modules.leftToLoader.all();
  for (const [, file] of loaders) {
    isLeftToLoader.room[file] = true as boolean;
  }
  steps.end("bind: what follows for the rows");
  const finishRow = (given: [FileId, Pinned<Vec<Pinned<ModuleRequest>>>, Pinned<FileImports> | null]): Pinned<FileRow> => {
    const file = given[0];
    const requests = given[1];
    const imports = given[2];
    const { files, sources } = input;
    const interop = modules.interop({ kind: ModuleRefKind.File, value: file });
    const kind = sources.kind(file);
    const runtimeModule = kind.kind === SourceKindTag.RuntimeModule && interop.kind === ModuleKind.RuntimeSource ? kind.value : null;
    const runtimeModule2: RuntimeModule | null = runtimeModule;
    const isCompiled = imports !== null;
    const isCodeOfProgram =
      sources.kind(file).kind === SourceKindTag.Program &&
      holdsFor(interop.kind as ModuleKind, kind => kind === ModuleKind.SourceText || kind === ModuleKind.CommonJs);
    let siteAnswers: Pinned<Vec<[ImportSiteKind, StoredSiteAnswer]>>;
    let exports: Pinned<Vec<Pinned<ModuleExport>>>;
    let imports2: Pinned<FileImports>;
    if (imports !== null) {
      const filesFinishSiteAnswers = pinned(finishSiteAnswers(files, scans, file, failures));
      const filesFinishExports = pinned(finishExports(files, tables, scans, synthetic, file));
      const old = pinned(imports.moved());
      imports.become(FileImports.default());
      siteAnswers = filesFinishSiteAnswers;
      exports = filesFinishExports;
      imports2 = old;
    } else {
      siteAnswers = new Vec<[ImportSiteKind, StoredSiteAnswer]>();
      exports = new Vec<Pinned<ModuleExport>>();
      imports2 = FileImports.default();
    }
    const siteAnswers2: Pinned<Vec<[ImportSiteKind, StoredSiteAnswer]>> = siteAnswers;
    const exports2: Pinned<Vec<Pinned<ModuleExport>>> = exports;
    const imports32: Pinned<FileImports> = imports2;
    const plannedSites = sites.of(file);
    const evaluatingSites = pinned(new Vec<[SiteKey, Pinned<StoredSite>]>());
    for (const plannedSite of plannedSites) {
      if (!plannedSite.evaluates) continue;
      const isBare =
        plannedSite.position === SitePosition.InOrder && plannedSite.isProven && !commonjsExports.needsWrappedBody(plannedSite.referrer);
      const stored = pinned(new StoredSite(plannedSite.referrer, plannedSite.target));
      evaluatingSites.push([plannedSite.key, stored]);
    }
    sharedSortUnstableByKey(
      evaluatingSites.all(),
      (given): SiteKey => {
        const key = given[0];
        return key;
      },
      siteKeyCmp,
    );
    const item = isLibrary.room[file];
    const hasDynamicNames = tables.hasDynamicNames({ kind: ModuleRefKind.File, value: file });
    isCompiled && (interop.kind as ModuleKind) === ModuleKind.SourceText && filesAnalysis(files, file).hasLiveTopLevelAwait;
    const hasNoSideEffects =
      isCodeOfProgram &&
      !input.ignoresDeclaredSideEffects &&
      !isLibrary.room[file] &&
      find(loadFailures.all(), file, u32Cmp) === null &&
      isDeclaredFreeOfSideEffects(filesDeclaredSideEffects(files, file), files.module(file).path.pretty);
    const x = isCompiled
      ? pinned(
          vecOf(
            scans
              .of(file)
              .spellings.all()
              .map(x => pinned(x.copy())),
          ),
        )
      : pinned(new Vec<Pinned<SpelledModule>>());
    const bindings = pinned(finishBindings(imports32.bindings, synthetic));
    const finishBindings2 = pinned(finishBindings(imports32.members, synthetic));
    const { accessed: x2, fixedMembers: x3 } = imports32;
    const namedMembers = pinned(finishNamedMembers(imports32.namedMembers, synthetic));
    const pendingJsxImports: Lasting<Pinned<PendingJsxImport>[]> = imports32.jsx.all();
    const bindings2 = pinned(new Vec<[JsxImport, PendingBinding]>());
    bindings2.reserve(pendingJsxImports.length);
    for (const pendingJsxImport of pendingJsxImports) {
      bindings2.push([pendingJsxImport.import_, pendingJsxImport.binding]);
    }
    const finishBindings3 = pinned(finishBindings(bindings2, synthetic));
    const {
      namespaceValues: x4,
      unreadSites: x5,
      destructuredHolders: x6,
      patternsOfImportCalls: x7,
      membersOfImportCalls: x8,
      holders: x9,
      answerMembers: x10,
      namesReadOnAnswers: x11,
    } = imports32;
    const x12 = isCompiled ? pinned(findAmbiguousNames(files, tables, file)) : pinned(new Vec<u32>());
    const isLeftToLoaderItem = isLeftToLoader.room[file];
    const { requiredNames: x13, namesSearchedBehindStars: x14 } = imports32;
    const namesOf = pinned(namesHandedOn.namesOf(file, isCompiled));
    const filesNamedByStars = pinned(namesHandedOn.filesNamedByStars(file, isCompiled));
    const namesFromStars = pinned(namesHandedOn.namesFromStars(file, isCompiled));
    const namesOfUnlistedStars = pinned(namesHandedOn.namesOfUnlistedStars(file, isCompiled));
    isReloadable.room[file] ? pinned(namesHandedOn.nameStars(file)) : pinned(new Vec<[u32, u32]>());
    return new FileRow(
      file,
      interop,
      /* isLibrary */ item,
      hasDynamicNames,
      hasNoSideEffects,
      requests.moved(),
      /* sites */ siteAnswers2.moved(),
      /* spellings */ x.moved(),
      /* imports */ bindings.moved(),
      /* members */ finishBindings2.moved(),
      /* accessed */ x2.moved(),
      /* fixedMembers */ x3.moved(),
      namedMembers.moved(),
      /* jsx */ finishBindings3.moved(),
      /* namespaceValues */ x4.moved(),
      evaluatingSites.moved(),
      /* unreadSites */ x5.moved(),
      /* destructuredHolders */ x6.moved(),
      /* patternsOfImportCalls */ x7.moved(),
      /* membersOfImportCalls */ x8.moved(),
      /* holders */ x9.moved(),
      /* holdersByCall */ null,
      /* answerMembers */ x10.moved(),
      /* namesReadOnAnswers */ x11.moved(),
      exports2.moved(),
      /* ambiguousNames */ x12.moved(),
      /* unreadExports */ new Vec<u32>(),
      /* namesLeftOut */ new Vec<u32>(),
      isLeftToLoaderItem,
      /* requiredNames */ x13.moved(),
      /* namesSearchedBehindStars */ x14.moved(),
      /* handedOn */ namesOf.moved(),
      filesNamedByStars.moved(),
      namesFromStars.moved(),
      namesOfUnlistedStars.moved(),
      reachesMock.has(file),
    );
  };
  const { innerModules: innerRequests, filesWithLateStars } = requests;
  const createPlan = (): Pinned<Plan> => {
    const plan = Plan.new(order.parts, erasedStatements);
    const iterator: Pinned<Iter<ModuleRef>> = new Iter<ModuleRef>(set.all.all(), 0);
    for (let module = iterator.next(); module !== null; module = iterator.next()) {
      plan.setMarkerIsStored(module);
    }
    for (const module of importedNamespaces.all()) {
      plan.setIsImportedAsNamespace(module);
    }
    plan.setReplacedVariables(replacedVariables);
    const all = modules.compiledFiles.all();
    const vec = pinned(new Vec<u32>());
    for (const part of all) {
      const list = input.files.hir(part).importedRequires;
      const importedRequires: Lasting<ImportedRequire[]> = list !== null ? list.all() : [];
      for (const importedRequire of importedRequires) {
        if (!importedRequire.isMade) continue;
        const fileId = input.files.byPath.get(input.files.atoms.bytes(importedRequire.path));
        if (fileId === null) continue;
        vec.push(fileId);
      }
    }
    plan.setMakersOfImportedRequires(vec);
    plan.setNamesWithoutCodeThatMocksGive(namesWithoutCode);
    plan.setFilesWithLateStars(filesWithLateStars);
    plan.testRun.become(input.run.planOfFiles());
    fillPlanOfLoads(input, evicted.getModules(), plan);
    fillPlanOfReloads(input, scans, isReloadable.clone(), modules.reloadableCommonjsFiles.all(), plan);
    const iterator2: Pinned<Iter<ModuleRef>> = new Iter<ModuleRef>(set2.all.all(), 0);
    for (let module = iterator2.next(); module !== null; module = iterator2.next()) {
      plan.setMayBeMocked(module);
    }
    const iterator3: Pinned<Iter<ModuleRef>> = new Iter<ModuleRef>(namedByMocks.all.all(), 0);
    const namedInOrder = pinned(new Vec<ModuleRef>());
    for (let next = iterator3.next(); next !== null; next = iterator3.next()) {
      namedInOrder.push(next);
    }
    sharedSortUnstableBy<ModuleRef>(namedInOrder.all(), (given: ModuleRef, given2: ModuleRef): int =>
      compareModules(given, given2, input.files.atoms),
    );
    for (const module of namedInOrder.all()) {
      plan.setIsNamedByMock(module);
    }
    plan.setAbsentModules(absentModules);
    plan.setTestFilesThatAskLoader(testFilesThatAskLoader);
    plan.setNamesOfMocks(mocked);
    if (mocksAnyModule) plan.setEveryModuleMayBeMocked();
    const asksForOriginal = (given: FileId): boolean => {
      const source = parsedSource(input.files, given);
      if (source === null) return false;
      return asksForOriginalBesideMock(
        input.files.hir(given),
        input.files.bound(given),
        filesAnalysis(input.files, given),
        source.builtins,
        input.files.atoms,
        (site: usize): boolean => {
          const x = scans.of(given).sites.room[site];
          if (x.kind === ScannedSiteKind.Module && x.value.kind === ModuleRefKind.Runtime && x.value.value === RuntimeModule.BunTest)
            return true;
          return false;
        },
      );
    };
    const isAnyModuleNamedByMock = mocksAnyModule || namedByMocks.all.length !== 0;
    if (
      isAnyModuleNamedByMock &&
      (mocksAnyModule || input.filesAreNamedOutOfSight || modules.compiledFiles.all().some(x => asksForOriginal(x)))
    ) {
      const named = mocksAnyModule ? null : findModulesNamedByMocks(input, scans);
      const isNamed = (file: usize): boolean => {
        const module: ModuleRef = { kind: ModuleRefKind.File, value: file >>> 0 } as ModuleRef;
        if (named === null) return true;
        return named.has(module);
      };
      const filesThatLoadThemselves = pinned(findFilesThatLoadThemselves(input, scans)).all();
      const vec = pinned(new Vec<boolean>());
      vec.reserve(filesThatLoadThemselves.length);
      for (let i = 0; i < filesThatLoadThemselves.length; i++) {
        vec.push(!filesThatLoadThemselves[i] && isNamed(i));
      }
      plan.setOriginalsBesideMocksMayRun(vec);
    }
    if ((input.runsTests as boolean) && (mocksAnyModule || input.run.loaderFunctionsAnswerRequires)) plan.exposeAllRuntimeModules();
    for (const file of modules.compiledFiles.all()) {
      if (!input.runsTests) continue;
      const importSites = filesAnalysis(input.files, file).importSites;
      const scannedSites = scans.of(file).sites.all();
      const count = Math.min(importSites.length, scannedSites.length);
      for (let i = 0; i < count; i++) {
        const site = importSites[i];
        const answer = scannedSites[i];
        const kind = site.kind;
        const isAskedOfTestRunner =
          kind.kind === ImportSiteKindTag.MockModule ||
          kind.kind === ImportSiteKindTag.ImportByTestRunner ||
          kind.kind === ImportSiteKindTag.RequireByTestRunner;
        const siteKind = site.kind as ImportSiteKind;
        let loads: boolean;
        switch (siteKind.kind) {
          case ImportSiteKindTag.Import:
          case ImportSiteKindTag.ExportFrom:
          case ImportSiteKindTag.ExportStar:
          case ImportSiteKindTag.ImportCall:
          case ImportSiteKindTag.Require:
          case ImportSiteKindTag.ImportMetaRequire:
            loads = true;
            break;
          default:
            loads = false;
        }
        const loads2: boolean = loads;
        const specifier = site.specifier;
        if (loads2 && specifier.kind === ImportSpecifierKind.Constant && answer.kind === ScannedSiteKind.Module) {
          const written = specifier.value;
          const module = answer.value;
          if (module.kind === ModuleRefKind.File) {
            const target = module.value;
            const inputWritten = input.files.atoms.bytes(written);
            const spelling = findSpelling(input.sources, file, inputWritten, target);
            if (spelling !== null) plan.setIsImportedByAlias(module, spelling);
          }
        }
        const scannedSite = answer as ScannedSite;
        if (isAskedOfTestRunner) {
          switch (scannedSite.kind) {
            case ScannedSiteKind.Module:
              if (scannedSite.value.kind === ModuleRefKind.Runtime) {
                const module = scannedSite.value.value;
                plan.exposeRuntimeModule(module);
                break;
              }
              break;
            case ScannedSiteKind.Unresolved:
            case ScannedSiteKind.Erased:
              break;
            case ScannedSiteKind.AllModules:
            case ScannedSiteKind.Candidates:
              plan.exposeAllRuntimeModules();
              break;
          }
        }
      }
    }
    if (input.runsTests as boolean) plan.setRunsTests();
    for (const module of runAgain2.all()) {
      const modulesIsEsModule = modules.interop(module).kind === ModuleKind.SourceText;
      plan.setMayBeReevaluated(module, modulesIsEsModule);
    }
    for (const module of reloadableEsModules.all()) {
      plan.setMayBeReevaluated(module, false);
    }
    fillPlanOfCopies(input, scans, modules, evicted, mocked, plan);
    if (evicted.isEveryModule) plan.setEveryModuleMayBeEvicted();
    if (input.runsTests as boolean) plan.setReachesEntriesOfCache(evicted.isTableReached);
    plan.setLibraryModulesStoredInCache(evicted.getLibraryModulesStoredInCache());
    const moduleRefs = innerRequests.all();
    const vec2 = pinned(new Vec<Pinned<Vec<Pinned<ModuleRequest>>>>());
    vec2.reserve(moduleRefs.length);
    for (const moduleRef of moduleRefs) {
      vec2.push(moduleRef[1]);
    }
    plan.innerRequests.become(vec2);
    return plan;
  };
  const fileRows = runStepsBeside(
    input.beside,
    steps,
    ["bind: rows", "plan"],
    (): Pinned<Vec<Pinned<FileRow>>> => {
      const boxes = pinned(mapEach(drafts, input.inParallel, finishRow));
      const rows = pinned(new Vec<Pinned<FileRow>>());
      extendFromBoxes(rows, boxes, input.inParallel);
      return rows;
    },
    createPlan,
  );
  const rows = fileRows[0];
  const plan = fileRows[1];
  const [errors, failures2]: [Pinned<Vec<Pinned<ModuleFailure>>>, Pinned<Vec<Pinned<ModuleFailure>>>] = failures.intoLists();
  const leavesOutNames = (file: FileId): boolean => tables.leavesOutNames(file);
  const names = pinned(tables.namesLeftOut.clone());
  const all3 = modules.recordFiles.all();
  const files = pinned(new Vec<u32>());
  for (const item of all3) {
    if (!leavesOutNames(item)) continue;
    files.push(item);
  }
  const starNamesLeftOut = new StarNamesLeftOut(names, files);
  const namesAddedToBuiltins = input.namesAddedToBuiltins;
  const replacedBuiltins = input.replacedBuiltins;
  const namesLaidOnObjectPrototype = pinned(new Vec<Bytes>());
  for (const namesAddedToBuiltin of namesAddedToBuiltins) {
    if (namesAddedToBuiltin[0] !== BuiltinId.ObjectPrototype) continue;
    namesLaidOnObjectPrototype.push(kept(input.files.atoms.bytes(namesAddedToBuiltin[1])));
  }
  for (const replacedBuiltin of replacedBuiltins) {
    const id = builtinIdFromWire(replacedBuiltin);
    if (id === null) continue;
    const idEntry = lookupEntry(id);
    if (idEntry.holder !== BuiltinId.ObjectPrototype) continue;
    namesLaidOnObjectPrototype.push(kept(textOfName(idEntry.name)));
  }
  sharedSortUnstable4(namesLaidOnObjectPrototype.all());
  namesLaidOnObjectPrototype.dedup((x, y) => isSame(x, y));
  const x = pinned(vecOf(filled<u32 | null>(fileCount, null)));
  const modulesX = pinned(modules.otherModules.moved());
  const x2 = pinned(modules.externalKinds.moved());
  const runsCodeOutOfSight = modules.runsCodeOutOfSight;
  const list = synthetic.list;
  const wrapped = modules.wrapped;
  const vec2 = pinned(new Vec<Pinned<MemberStores> | null>());
  vec2.reserve(fileCount);
  for (let i = 0; i < fileCount; i++) {
    vec2.push(null);
  }
  const vec3 = pinned(new Vec<InstanceLayout | null>());
  vec3.reserve(fileCount);
  for (let i = 0; i < fileCount; i++) {
    vec3.push(null);
  }
  const graph = new ModuleGraph(
    /* rowByFile */ x.moved(),
    rows.moved(),
    /* recordFiles */ new Vec<u32>(),
    /* leftOutFiles */ new Vec<u32>(),
    /* placeholderFiles */ new Vec<u32>(),
    /* leftOutInnerModules */ new Vec<[u32, u32]>(),
    /* otherModules */ modulesX.moved(),
    /* externalKinds */ x2.moved(),
    runsCodeOutOfSight,
    /* syntheticExports */ list.moved(),
    errors.moved(),
    failures2.moved(),
    loadFailures.moved(),
    filesThatSitesName.moved(),
    mockedLibraryModules2.moved(),
    wrapped,
    commonjsExports.moved(),
    plan.moved(),
    /* memberStores */ vec2.moved(),
    /* dataLinkedByNamesAlone */ [],
    modules.formsRequireChecksFirst.moved(),
    /* moduleForms */ [],
    modules.foldersOfDatabases.moved(),
    starNamesLeftOut,
    namesLaidOnObjectPrototype.moved(),
    /* enumsStoredInto */ null,
  );
  const moduleGraph = runStepsBeside_UnitModuleGraphFnFn(
    input.beside,
    steps,
    ["bind: drop what was scanned", "graph"],
    (): void => {},
    (): ModuleGraph => moduleGraphFinish(graph),
  );
  const moduleGraphGraph = moduleGraph[1];
  return new BoundModules(moduleGraphGraph);
}

function findModulesBehindStars(input: Pinned<BindInput>, scans: Pinned<Scans>, modules: Pinned<ModuleSet>, file: FileId): Vec<ModuleRef> {
  const found = pinned(new Vec<ModuleRef>());
  const seen = pinned(HashSet.default2<FileId, typeof OfFileId>(OfFileId));
  const pending = pinned(vecOf<u32>([file]));
  while (pending.length > 0) {
    const file = pending.pop();
    if (!seen.insert(file)) continue;
    const scan = scans.find(file);
    if (scan === null) continue;
    const all = filesAnalysis(input.files, file).importSites;
    const scannedSites = scan.sites.all();
    const count = Math.min(all.length, scannedSites.length);
    for (let i = 0; i < count; i++) {
      const site = all[i];
      const scanned = scannedSites[i];
      if (!(site.kind.kind === ImportSiteKindTag.ExportStar && scanned.kind === ScannedSiteKind.Module)) continue;
      const target = scanned.value;
      const passedOn = modules.tableFile(target);
      if (passedOn !== null) pending.push(passedOn);
      else found.push(target);
    }
  }
  return found.moved();
}

function findFilesThatReachMocks(
  drafts: Lasting<[FileId, Pinned<Vec<Pinned<ModuleRequest>>>, Pinned<FileImports> | null][]>,
  requestsOfInnerModules: Lasting<[ModuleRef, Pinned<Vec<Pinned<ModuleRequest>>>][]>,
  namedByMocks: Pinned<HashSet<ModuleRef, typeof OfModuleRef>>,
): Pinned<HashSet<FileId, typeof OfFileId>> {
  const iterator: Pinned<Iter<ModuleRef>> = new Iter<ModuleRef>(namedByMocks.all.all(), 0);
  const set = pinned(HashSet.default2<FileId, typeof OfFileId>(OfFileId));
  for (let module = iterator.next(); module !== null; module = iterator.next()) {
    const fileId = module.kind === ModuleRefKind.File || module.kind === ModuleRefKind.Facade ? module.value : null;
    if (fileId === null) continue;
    set.insert(fileId);
  }
  if (set.all.length === 0) return set;
  const requestedBy = pinned(HashMap.default2<FileId, Pinned<Vec<FileId>>, typeof OfFileId>(OfFileId));
  for (const [file, requests] of drafts) {
    for (const request of requests.all()) {
      const requestTarget = request.target;
      if (!(
        requestTarget.kind === ModuleRefKind.File ||
        requestTarget.kind === ModuleRefKind.Facade ||
        requestTarget.kind === ModuleRefKind.Check ||
        requestTarget.kind === ModuleRefKind.Inner
      ))
        continue;
      const target =
        requestTarget.kind === ModuleRefKind.File
          ? requestTarget.value
          : requestTarget.kind === ModuleRefKind.Facade
            ? requestTarget.value
            : requestTarget.kind === ModuleRefKind.Check
              ? requestTarget.value
              : requestTarget.kind === ModuleRefKind.Inner
                ? requestTarget.file
                : unreachable();
      const fileIds = requestedBy.getOrInsertWith(target, () => new Vec<u32>());
      fileIds.push(file);
    }
  }
  for (const [module, requests] of requestsOfInnerModules) {
    const fileIds: [FileId, Pinned<Vec<Pinned<ModuleRequest>>>] | null =
      module.kind === ModuleRefKind.Inner ? [module.file, requests] : null;
    if (fileIds === null) continue;
    const [file, fileIdsRequests] = fileIds;
    for (const request of fileIdsRequests.all()) {
      const requestTarget = request.target;
      if (!(
        requestTarget.kind === ModuleRefKind.File ||
        requestTarget.kind === ModuleRefKind.Facade ||
        requestTarget.kind === ModuleRefKind.Check ||
        requestTarget.kind === ModuleRefKind.Inner
      ))
        continue;
      const target =
        requestTarget.kind === ModuleRefKind.File
          ? requestTarget.value
          : requestTarget.kind === ModuleRefKind.Facade
            ? requestTarget.value
            : requestTarget.kind === ModuleRefKind.Check
              ? requestTarget.value
              : requestTarget.kind === ModuleRefKind.Inner
                ? requestTarget.file
                : unreachable();
      const fileIds = requestedBy.getOrInsertWith(target, () => new Vec<u32>());
      fileIds.push(file);
    }
  }
  const iterator2: Pinned<Iter<FileId>> = new Iter<FileId>(set.all.all(), 0);
  const pending = pinned(new Vec<u32>());
  for (let next: FileId | null = iterator2.next(); next !== null; next = iterator2.next()) pending.push(next);
  while (pending.length > 0) {
    const file = pending.pop();
    const finish = requestedBy.lookUp(file);
    const all: Lasting<Pinned<Vec<u32>>[]> = finish !== undefined ? [finish] : [];
    for (const part of all) {
      for (const from of part.all()) if (set.insert(from)) pending.push(from);
    }
  }
  return set;
}

function findStatementsOfInnerModules(modules: Pinned<ModuleSet>): Vec<[FileId, StmtId]> {
  const statements = pinned(new Vec<[u32, u32]>());
  for (const file of modules.compiledFiles.all()) {
    for (const item of modules.wrapped.ofFile(file)) {
      const stmtId = stmtIdSome(item.statement);
      if (stmtId === null) continue;
      statements.push([file, stmtId]);
    }
  }
  sharedSortUnstable2<u32, u32>(statements.all(), u32Cmp, u32Cmp);
  statements.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
  return statements.moved();
}

function rankOfModule(module: ModuleRef): u8 {
  return module.kind as int as u8;
}

export function compareModules(a: ModuleRef, b: ModuleRef, atoms: Pinned<Interner>): int {
  switch (a.kind) {
    case ModuleRefKind.File:
      if (b.kind === ModuleRefKind.File) return fileIdCmp(a.value, b.value);
      break;
    case ModuleRefKind.Facade:
      if (b.kind === ModuleRefKind.Facade) return fileIdCmp(a.value, b.value);
      break;
    case ModuleRefKind.Check:
      if (b.kind === ModuleRefKind.Check) return fileIdCmp(a.value, b.value);
      break;
    case ModuleRefKind.Inner:
      if (b.kind === ModuleRefKind.Inner) {
        const { file: aFile, callback: aCallback } = a;
        const { file: bFile, callback: bCallback } = b;
        return fileIdCmp(aFile, bFile) || fnIdCmp(aCallback, bCallback);
      }
      break;
    case ModuleRefKind.Runtime:
      if (b.kind === ModuleRefKind.Runtime) return runtimeModuleCmp(a.value, b.value);
      break;
    case ModuleRefKind.External:
      if (b.kind === ModuleRefKind.External) {
        const { importer: aImporter, specifier: aSpecifier, typeAttribute: aType } = a;
        const { importer: bImporter, specifier: bSpecifier, typeAttribute: bType } = b;
        const order = fileIdCmp(aImporter, bImporter);
        const order2 = order !== 0 ? order : orderOfBytes(atoms.bytes(aSpecifier), atoms.bytes(bSpecifier));
        return order2 !== 0
          ? order2
          : orderOfOptions(aType !== null ? aType : null, bType !== null ? bType : null, (x, y) => orderOf(x, y));
      }
      break;
  }
  return orderOf(rankOfModule(a), rankOfModule(b));
}

export function findLibraryFiles(input: Pinned<BindInput>): Vec<boolean> {
  const isLibrary = pinned(vecOf(filled(input.files.modules.length, false)));
  for (const entryPoint of input.sources.getEntryPoints()) isLibrary.room[entryPoint.file] ||= entryPoint.kind === EntryPointKind.Library;
  return isLibrary.moved();
}

function collectPendingFailures(
  scans: Pinned<Scans>,
  modules: Pinned<ModuleSet>,
  tables: Pinned<ExportTables>,
  imports: Lasting<Pinned<FileImports>[]>,
): Vec<[FileId, Pinned<Vec<Pinned<PendingFailure>>>]> {
  const all = modules.compiledFiles.all();
  const count = Math.min(all.length, imports.length);
  const vec = pinned(new Vec<[u32, Pinned<Vec<Pinned<PendingFailure>>>]>());
  vec.reserve(count);
  for (let i = 0; i < count; i++) {
    const file = all[i];
    const imports2 = imports[i];
    const failures = scans.of(file).failures;
    const failuresOf = tables.failuresOf(file);
    const failures2 = pinned(new Vec<Pinned<PendingFailure>>());
    const pendingFailures: Lasting<Lasting<Pinned<PendingFailure>[]>[]> = [failures.all(), failuresOf, imports2.failures.all()];
    for (const pendingFailure of pendingFailures) {
      for (const item of pendingFailure) failures2.push(item.copy());
    }
    if (imports2.failsWhereItIsLinked)
      failures2.retain(pending => pending.failure.exporter() === null || pending.failure.effect() !== FailureEffect.StopsBuild);
    vec.push([file, failures2]);
  }
  return vec.moved();
}
