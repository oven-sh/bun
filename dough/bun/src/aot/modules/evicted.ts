"use on demand";
"use among threads";
import { Ref, isSomeAnd, orderOf } from "../../../rust/core.ts";
import { ThrownUsize, allFrom, anyFrom, at2, with2 } from "../../../rust/lists.ts";
import { type Aim, ToItem, ToRef, aim, aimed } from "../../../rust/pointers.ts";
import { Vec, filled, madeTimes, mappedList, partitionPoint, pinned, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import { bitOf, int, subarray } from "dough";
import { mapEach2 } from "../ir/parallel.ts";
import { findLibraryModulesStoredInCache } from "../load/contents/load-names.ts";
import { isInNodeModules } from "../load/index.ts";
import { EntryPointKind, type ParsedSource, SourceKindTag, parsedSource } from "../load/sources.ts";
import type { BindInput } from "./index.ts";
import type { ModuleSet } from "./module-set.ts";
import { FileText } from "./order.ts";
import { type ModuleRef, ModuleRefKind } from "./plan.ts";
import { ScannedSiteKind, type Scans } from "./requests.ts";
import { type TextThatSpellsFile, listTextsThatSpellFiles } from "./spelled-files.ts";
import { findFilesThatLeave, isAmong } from "./test-run-evictions.ts";
import { isClosedBundle as wrappedIsClosedBundle } from "./wrapped.ts";
import { sayFilesThatMayRunAgain } from "../test-run-report/index.ts";
import { runsUnseenCode, runsUnseenCodeWithoutRequire } from "../test-runs/index.ts";
import type { RuntimeModule } from "../../codegen/aot-builtin-ids.ts";
import { ModuleKind } from "../../codegen/aot-schema.ts";
import { type BoundInInArena, FnOwnerKind, ParentKind, scopeIdIsSome } from "../../sema/bind/index.ts";
import { CodeUnitKind } from "../../sema/bind/runtime.ts";
import { stronglyConnectedComponents } from "../../sema/components.ts";
import type { Decisions } from "../../sema/fold.ts";
import {
  type ExprId,
  ExprKindTag,
  type FnId,
  type PatId,
  PatKindTag,
  type PropId,
  PropKeyKind,
  type StmtId,
  StmtKindTag,
  exprIdCmp,
  exprIdFrom,
  exprIdIsSome,
  patElemIdFrom,
  patPropIdFrom,
  stmtIdFrom,
  stmtIdIsNone,
  stmtIdIsSome,
  varDeclIdFrom,
} from "../../sema/hir.ts";
import { type ImportSite, ImportSiteKindTag, importSiteKindCall } from "../../sema/import-sites.ts";
import type { FileInInArena } from "../../sema/node.ts";
import { type FileId, fileIdCmp } from "../../sema/program.ts";
import { filesAnalysis, filesIsImportedAsEsModule } from "../../sema/program/code-graph.ts";

export class EvictedModules implements Value {
  constructor(
    readonly isEveryModule: boolean,
    readonly isAnyModuleTakenOut: boolean,
    readonly modules: Pinned<Vec<ModuleRef>>,
    readonly isTableReached: boolean,
    readonly libraryModulesStoredInCache: Pinned<Vec<RuntimeModule>>,
  ) {}

  contains(module: ModuleRef): boolean {
    "use inline";
    return this.isEveryModule || isAmong(this.modules.all(), module);
  }

  leaves(module: ModuleRef): boolean {
    "use inline";
    return this.isAnyModuleTakenOut || isAmong(this.modules.all(), module);
  }

  getModules(): Lasting<ModuleRef[]> {
    return this.modules.all();
  }

  isStoredInCache(module: ModuleRef): boolean {
    "use inline";
    if (module.kind === ModuleRefKind.Runtime) {
      const module2 = module.value;
      if (this.libraryModulesStoredInCache.all().includes(module2)) return true;
    }
    return false;
  }

  getLibraryModulesStoredInCache(): Lasting<RuntimeModule[]> {
    return this.libraryModulesStoredInCache.all();
  }
}

export function findEvictedModules(input: Pinned<BindInput>, scans: Pinned<Scans>): EvictedModules {
  const all = input.files.codeGraph.compiledFiles;
  const libraryModulesStoredInCache = pinned(new Vec<RuntimeModule>());
  for (const part of all) {
    if (input.sources.kind(part).kind !== SourceKindTag.Program) continue;
    for (const item of findLibraryModulesStoredInCache(input.files, part).all()) libraryModulesStoredInCache.push(item);
  }
  if (!input.runsTests)
    return new EvictedModules(
      /* isEveryModule */ false,
      /* isAnyModuleTakenOut */ false,
      /* modules */ new Vec<ModuleRef>(),
      /* isTableReached */ false,
      libraryModulesStoredInCache,
    );
  if (input.runnerStartsEntryPoints) {
    const unspelled = input.run.loads.libraryModulesThatEntriesMayAnswer;
    libraryModulesStoredInCache.add(unspelled.all());
  }
  const reachesModuleCache = (given: FileId): boolean => {
    if (input.sources.kind(given).kind !== SourceKindTag.Program) return false;
    const source = parsedSource(input.files, given);
    return source !== null && source.builtins.reachesModuleCache;
  };
  const isEveryModule = input.anyModuleLoadsAgain;
  const compiledFiles = input.files.codeGraph.compiledFiles;
  return new EvictedModules(
    isEveryModule,
    /* isAnyModuleTakenOut */ isEveryModule && input.run.loads.isAnyFileTakenOut,
    /* modules */ findFilesThatLeave(input, scans),
    /* isTableReached */ isEveryModule || compiledFiles.some(x => reachesModuleCache(x)),
    libraryModulesStoredInCache,
  );
}

export function findFilesThatRunAgain(
  input: Pinned<BindInput>,
  scans: Pinned<Scans>,
  modules: Pinned<ModuleSet>,
  evicted: EvictedModules,
): [Pinned<Vec<ModuleRef>>, Pinned<Vec<TextThatSpellsFile>> | null | undefined] {
  const kindOf2 = (file: FileId): ModuleKind => modules.interop({ kind: ModuleRefKind.File, value: file }).kind;
  const all = modules.compiledFiles.all();
  const mayLoadAgain = (file: FileId): boolean => {
    if (!evicted.leaves({ kind: ModuleRefKind.File, value: file })) return false;
    const kind = input.sources.kind(file);
    let holds: boolean;
    switch (kind.kind) {
      case SourceKindTag.Program: {
        const kind = kindOf2(file);
        if (kind === ModuleKind.SourceText || kind === ModuleKind.CommonJs) holds = true;
        else holds = false;
        break;
      }
      case SourceKindTag.Data:
        holds = true;
        break;
      case SourceKindTag.RuntimeModule:
      case SourceKindTag.RuntimeFunctions:
      case SourceKindTag.TypesOnly:
        holds = false;
        break;
    }
    return holds;
  };
  const isCommonjs = (file: FileId): boolean => kindOf2(file) === ModuleKind.CommonJs;
  if (evicted.isAnyModuleTakenOut || !all.some(x => isCommonjs(x))) {
    sayFilesThatMayRunAgain(0);
    const runAgain = pinned(new Vec<ModuleRef>());
    for (const item of all) {
      if (!mayLoadAgain(item)) continue;
      runAgain.push({ kind: ModuleRefKind.File, value: item });
    }
    return [runAgain, undefined];
  }
  const closedBundles = pinned(findClosedBundles(input, modules));
  const loads = collectLoads(input, scans, modules, closedBundles.all());
  const isFoundByLoad = pinned(vecOf<boolean>(filled(input.files.modules.length, false)));
  const entryPoints = input.files.codeGraph.entryPoints;
  for (let i = input.writtenEntryPointCount; i < entryPoints.length; i++) {
    const file = entryPoints[i];
    isFoundByLoad.room[file] = true;
  }
  let loadsOutOfSight: boolean = false;
  let mayAskForAnyFile: boolean = false;
  for (const file of modules.compiledFiles.all()) {
    const source = parsedSource(input.files, file);
    if (source === null) continue;
    if (input.sources.kind(file).kind !== SourceKindTag.Program) continue;
    const letsLoaderOut =
      (source.builtins.getLoadsUnknownModules() || source.builtins.mentionsEvaluator() || runsUnseenCode(source)) &&
      !closedBundles.all().includes(file);
    loadsOutOfSight ||= letsLoaderOut;
    const more = letsLoaderOut && !isInNodeModules(input.files.module(file).path.pretty);
    mayAskForAnyFile ||= more;
  }
  const started = pinned(new Vec<u32>());
  const possibleLoads = pinned(new Vec<PossibleLoad>());
  if (input.runsTests && mayAskForAnyFile) possibleLoads.push(new PossibleLoad(0, { kind: LoadTargetKind.AnyFile }, true));
  for (const entryPoint of input.sources.getEntryPoints()) {
    const kind = entryPoint.kind;
    let isStarted: boolean;
    switch (kind) {
      case EntryPointKind.Main:
        isStarted = true;
        break;
      case EntryPointKind.Additional:
        isStarted = input.runnerStartsEntryPoints && !isFoundByLoad.room[entryPoint.file];
        break;
      default:
        isStarted = false;
        break;
    }
    const isStarted2 = isStarted && !input.entryPointsRunAgain;
    if (!isStarted2) {
      possibleLoads.push(
        new PossibleLoad(0, { kind: LoadTargetKind.File, value: entryPoint.file }, input.entryPointsRunAgain || loadsOutOfSight),
      );
    }
    if (isStarted2) started.push(entryPoint.file);
  }
  const [startTimes, settledTimes]: [Pinned<Vec<u32>>, Pinned<Vec<u32>>] = walkStartup(loads, started.all(), isCommonjs, possibleLoads);
  addCyclicImportLoads(loads, modules.compiledFiles.all(), startTimes.all(), isCommonjs, possibleLoads);
  const mayBeLoadedBehindThrow = pinned(
    findFilesThatMayBeLoadedBehindThrow(loads, modules.compiledFiles.all(), settledTimes.all(), possibleLoads),
  );
  const mayBeHandedToLoaderOfPackage = (file: FileId): boolean =>
    input.runsTests &&
    loadsOutOfSight &&
    input.sources.kind(file).kind === SourceKindTag.Program &&
    !isInNodeModules(input.files.module(file).path.pretty);
  const isReachedBySeveralStartedFiles = pinned(findFilesThatSeveralStartedFilesReach(loads, modules.compiledFiles.all(), started.all()));
  let afterThrowAlone: usize = 0;
  const runAgain = pinned(new Vec<ModuleRef>());
  for (const item of all) {
    const leaves = mayLoadAgain(item);
    const runsAfterThrow =
      isCommonjs(item) &&
      (mayBeLoadedBehindThrow.room[item] || isReachedBySeveralStartedFiles.room[item] || mayBeHandedToLoaderOfPackage(item));
    afterThrowAlone += bitOf(runsAfterThrow && !leaves);
    if (!(leaves || runsAfterThrow)) continue;
    runAgain.push({ kind: ModuleRefKind.File, value: item });
  }
  sayFilesThatMayRunAgain(afterThrowAlone);
  return [runAgain, loads.textsThatSpellFiles];
}

const NEVER: u32 = 0xffffffff;

function loadTimingCmp(self: LoadTiming, other: LoadTiming): int {
  return orderOf(self, other);
}

const enum LoadTiming {
  Unconditional,
  Conditional,
  Guarded,
  Deferred,
}

const enum LoadTargetKind {
  File,
  FileFoundByName,
  AnyFile,
}
type LoadTarget =
  | { readonly kind: LoadTargetKind.File; readonly value: FileId }
  | { readonly kind: LoadTargetKind.FileFoundByName }
  | { readonly kind: LoadTargetKind.AnyFile };

const enum RequestedBy {
  StatementOrRequire,
  AwaitedImportCall,
  Job,
}

const enum RequestKind {
  File,
  FileFoundByName,
  AnyFile,
}
type Request =
  | { readonly kind: RequestKind.File; readonly file: FileId; readonly requestedBy: RequestedBy }
  | { readonly kind: RequestKind.FileFoundByName }
  | { readonly kind: RequestKind.AnyFile };

function requestTarget_263(self: Request): LoadTarget {
  switch (self.kind) {
    case RequestKind.File:
      return { kind: LoadTargetKind.File, value: self.file };
    case RequestKind.FileFoundByName:
      return { kind: LoadTargetKind.FileFoundByName };
    case RequestKind.AnyFile:
      return { kind: LoadTargetKind.AnyFile };
  }
}

function requestFile(self: Request): FileId | null {
  "use inline";
  if (self.kind === RequestKind.File) return self.file;
  return null;
}

class Load implements Value {
  constructor(
    readonly request: Request,
    readonly timing: LoadTiming,
    readonly isHoisted: boolean,
    readonly position: u32,
  ) {}
}

class FileLoads implements Value {
  constructor(
    readonly first: u32,
    readonly end: u32,
    readonly firstEffectPosition: u32,
  ) {}

  static default(): FileLoads {
    return new FileLoads(0, 0, 0);
  }
}

class Loads implements Value {
  constructor(
    readonly all: Inline<Pinned<Vec<Load>>>,
    readonly byFile: Inline<Pinned<Vec<FileLoads>>>,
    public someBodyAwaits: boolean,
    public textsThatSpellFiles: Pinned<Vec<TextThatSpellsFile>> | null,
    readonly filesFoundByName: Inline<Pinned<Vec<FileId>>>,
  ) {}

  filesBehind(this: Pinned<Loads>, target: LoadTarget, allFiles: Lasting<FileId[]>): Lasting<FileId[]> {
    "use inline";
    switch (target.kind) {
      case LoadTargetKind.File: {
        const file = target.value;
        return [file];
      }
      case LoadTargetKind.FileFoundByName:
        return this.filesFoundByName.all();
      case LoadTargetKind.AnyFile:
        return allFiles;
    }
  }

  of(this: Pinned<Loads>, file: FileId): Lasting<Load[]> {
    "use inline";
    const range = this.byFile.room[file];
    return subarray(this.all.room, range.first, range.end);
  }
}

function findClosedBundles(input: Pinned<BindInput>, modules: Pinned<ModuleSet>): Vec<FileId> {
  const all = modules.compiledFiles.all();
  const isClosed = (given: FileId): boolean => {
    const loadsUnseenFiles = (source: ParsedSource): boolean =>
      source.builtins.getLoadsUnknownModules() && !source.builtins.mentionsEvaluator() && !runsUnseenCodeWithoutRequire(source);
    const holds =
      input.sources.kind(given).kind === SourceKindTag.Program &&
      modules.interop({ kind: ModuleRefKind.File, value: given }).kind === ModuleKind.CommonJs &&
      isSomeAnd(parsedSource(input.files, given), parsedSource2 => loadsUnseenFiles(parsedSource2));
    return (
      holds &&
      wrappedIsClosedBundle(
        input.files,
        input.knownHelpers,
        name => input.everyObjectHas(name),
        input.replacedBuiltins,
        given,
        input.platform,
      )
    );
  };
  const vec = pinned(new Vec<u32>());
  for (const item of all) {
    if (!isClosed(item)) continue;
    vec.push(item);
  }
  return vec.moved();
}

function collectLoads(
  input: Pinned<BindInput>,
  scans: Pinned<Scans>,
  modules: Pinned<ModuleSet>,
  closedBundles: Lasting<FileId[]>,
): Pinned<Loads> {
  const files = input.files;
  const loads = pinned(
    new Loads(
      /* all */ new Vec<Load>(),
      /* byFile */ vecOf<FileLoads>(filled<FileLoads>(files.modules.length, FileLoads.default())),
      /* someBodyAwaits */ false,
      /* textsThatSpellFiles */ null,
      /* filesFoundByName */ new Vec<u32>(),
    ),
  );
  const listed = listTextsThatSpellFiles(input);
  const textsThatSpellFiles: Lasting<TextThatSpellsFile[]> = listed !== null ? listed.all() : [];
  const findsByNameAlone = listed !== null && !input.runsTests && !input.runsInPlace && !input.filesAreNamedOutOfSight;
  if (findsByNameAlone) loads.filesFoundByName.become(findFilesFoundByName(textsThatSpellFiles, scans, modules));
  const compiledFiles = pinned(modules.compiledFiles.clone());
  const ofFiles: Pinned<Vec<[Pinned<Vec<Load>>, u32] | null>> = mapEach2(compiledFiles, input.inParallel, file => {
    const analysis = filesAnalysis(files, file);
    const scan = scans.of(file);
    const firstText = partitionPoint(textsThatSpellFiles, 0, textsThatSpellFiles.length, text => fileIdCmp(text.writtenIn, file) < 0);
    const textsOfFile = subarray(textsThatSpellFiles, firstText);
    const textCount = partitionPoint(textsOfFile, 0, textsOfFile.length, text => text.writtenIn === file);
    const textsOfFile2 = subarray(textsOfFile, 0, textCount);
    const isClosedBundle = closedBundles.includes(file);
    let loadsByUnseenName: boolean = findsByNameAlone && !isClosedBundle && input.sources.kind(file).kind === SourceKindTag.Program;
    if (loadsByUnseenName) {
      const source = parsedSource(files, file);
      loadsByUnseenName = source === null || source.builtins.getLoadsUnknownModules();
    }
    if ((analysis.importSites.length === 0 || isClosedBundle) && textsOfFile2.length === 0 && !loadsByUnseenName) return null;
    const text = new BodyText(
      files.hir(file),
      files.bound(file),
      analysis.decisions,
      FileText.new(files, modules.wrapped, file),
      findMovedStatements(files.hir(file)),
    );
    const hir = text.hir;
    const ofFile = pinned(new Vec<Load>());
    const calls = pinned(new Vec<u32>());
    let firstReturn: u32 | null = null;
    const all: Lasting<ImportSite[]> = analysis.importSites;
    const scannedSites = scan.sites.all();
    const count = Math.min(all.length, scannedSites.length);
    for (let i = 0; i < count; i++) {
      const site = all[i];
      const answer = scannedSites[i];
      if (isClosedBundle) continue;
      const call = importSiteKindCall(site.kind);
      if (call !== null) {
        if (text.decisions.isDeadExpr(call)) continue;
        calls.push(call);
      }
      let requestedBy = RequestedBy.StatementOrRequire;
      const kind = site.kind;
      let timing: LoadTiming;
      let isHoisted: boolean;
      let position: u32;
      matched: {
        let call2: ExprId;
        let call3: ExprId;
        arm2: {
          switch (kind.kind) {
            case ImportSiteKindTag.Require:
              call2 = kind.value;
              break;
            case ImportSiteKindTag.ImportMetaRequire:
              call2 = kind.value;
              break;
            case ImportSiteKindTag.RequireByTestRunner:
              call2 = kind.value;
              break;
            case ImportSiteKindTag.ImportCall:
              call3 = kind.value;
              break arm2;
            case ImportSiteKindTag.ImportByTestRunner:
              call3 = kind.value;
              break arm2;
            case ImportSiteKindTag.ImportEquals: {
              const import_ = kind.value;
              const list = hir.importEquals;
              const id = (list !== null ? list.all() : [])[import_].stmt;
              const textPosition = text.placeOf(hir.stmts[id].start);
              timing = LoadTiming.Unconditional;
              isHoisted = false;
              position = textPosition;
              break matched;
            }
            case ImportSiteKindTag.Import: {
              const import_ = kind.value;
              if (hir.imports[import_].isDeferred) {
                timing = LoadTiming.Deferred;
                isHoisted = true;
                position = 0;
                break matched;
              }
              timing = LoadTiming.Unconditional;
              isHoisted = true;
              position = 0;
              break matched;
            }
            case ImportSiteKindTag.JsxRuntime:
            case ImportSiteKindTag.JsxPackage:
            case ImportSiteKindTag.ExportFrom:
            case ImportSiteKindTag.ExportStar:
              timing = LoadTiming.Unconditional;
              isHoisted = true;
              position = 0;
              break matched;
            case ImportSiteKindTag.RequireResolve:
            case ImportSiteKindTag.ImportMetaResolve:
            case ImportSiteKindTag.GetBuiltinModule:
            case ImportSiteKindTag.MockModule:
              continue;
          }
          timing = text.findTimingOfCall(call2);
          isHoisted = false;
          position = text.placeOf(hir.exprs[call2].pos);
          break matched;
        }
        let textTiming = text.findTimingOfCall(call3);
        if (text.isAwaitedAtOnce(call3)) {
          requestedBy = RequestedBy.AwaitedImportCall;
        } else {
          requestedBy = RequestedBy.Job;
          textTiming = loadTimingCmp(LoadTiming.Guarded, textTiming) < 0 ? textTiming : LoadTiming.Guarded;
        }
        timing = textTiming;
        isHoisted = false;
        position = text.placeOf(hir.exprs[call3].pos);
      }
      let timing2 = timing;
      const isHoisted2 = isHoisted;
      const position2 = position;
      const isOneOfSeveral = answer.kind === ScannedSiteKind.Candidates && (answer.value[1] - answer.value[0]) >>> 0 > 1;
      if (timing2 === LoadTiming.Unconditional && !isHoisted2) {
        let holds = isOneOfSeveral;
        if (!holds) {
          if (firstReturn === null) firstReturn = text.findFirstReturnOfBody();
          holds = position2 > firstReturn;
        }
        if (holds) timing2 = LoadTiming.Conditional as LoadTiming;
      }
      const isLinkedWithImporter = isHoisted2 && scan.interop.kind !== ModuleKind.CommonJs;
      const loadOf2 = (request: Request): Load => {
        const target = requestFile(request);
        let timing: LoadTiming;
        if (target !== null && isLinkedWithImporter && filesIsImportedAsEsModule(files, target)) {
          const other = timing2;
          timing = loadTimingCmp(LoadTiming.Conditional, other) < 0 ? other : LoadTiming.Conditional;
        } else {
          timing = timing2;
        }
        return new Load(request, timing, isHoisted2, position2);
      };
      const loadOfFile = (file2: FileId): Load => loadOf2({ kind: RequestKind.File, file: file2, requestedBy });
      switch (answer.kind) {
        case ScannedSiteKind.Module:
          if (answer.value.kind === ModuleRefKind.File) {
            const target = answer.value.value;
            ofFile.push(loadOfFile(target));
            break;
          }
          break;
        case ScannedSiteKind.Candidates: {
          const range = answer.value;
          const spelled = subarray(scan.spellings.room, range[0], range[1]);
          for (const item of spelled) {
            const module = item.module;
            if (module.kind === ModuleRefKind.File) {
              const target = module.value;
              ofFile.push(loadOfFile(target));
            }
          }
          break;
        }
        case ScannedSiteKind.AllModules:
          ofFile.push(loadOf2({ kind: RequestKind.AnyFile }));
          break;
        case ScannedSiteKind.Unresolved:
        case ScannedSiteKind.Erased:
          break;
      }
    }
    if (loadsByUnseenName) {
      ofFile.push(new Load({ kind: RequestKind.FileFoundByName }, LoadTiming.Deferred, /* isHoisted */ false, /* position */ 0));
    }
    for (const item of textsOfFile2) {
      const request: Request = { kind: RequestKind.File, file: item.spelled, requestedBy: RequestedBy.Job };
      const other = text.findTimingOfCall(item.text);
      ofFile.push(
        new Load(
          request,
          loadTimingCmp(LoadTiming.Guarded, other) < 0 ? other : LoadTiming.Guarded,
          /* isHoisted */ false,
          text.placeOf(hir.exprs[item.text].pos),
        ),
      );
    }
    sortPart(ofFile.room, 0, ofFile.length, (x, y) => {
      const isHoisted = !x.isHoisted;
      const isHoisted2 = !y.isHoisted;
      return bitOf(isHoisted) - bitOf(isHoisted2) || orderOf(x.position, y.position);
    });
    const hasDeferredLoad = ofFile.all().some(x => x.timing === LoadTiming.Deferred);
    let firstEffectPosition: u32;
    if (hasDeferredLoad) {
      sortPart(calls.room, 0, calls.length, (x, y) => exprIdCmp(x, y));
      firstEffectPosition = text.findFirstEffectOfBody(calls.all());
    } else {
      firstEffectPosition = 0;
    }
    return [ofFile, firstEffectPosition];
  });
  const all: Lasting<u32[]> = modules.compiledFiles.all();
  const ofFilesLoads: Lasting<([Pinned<Vec<Load>>, u32] | null)[]> = ofFiles.all();
  const count = Math.min(all.length, ofFilesLoads.length);
  for (let i = 0; i < count; i++) {
    const file = all[i];
    const ofFile = ofFilesLoads[i];
    const more = filesAnalysis(files, file).hasLiveTopLevelAwait;
    loads.someBodyAwaits ||= more;
    if (ofFile === null) continue;
    const [ofFile2, firstEffectPosition] = ofFile;
    const first = loads.all.length;
    loads.all.add(ofFile2.all());
    loads.byFile.room[file] = new FileLoads(first, loads.all.length, firstEffectPosition);
  }
  loads.textsThatSpellFiles = listed;
  return loads;
}

function findFilesFoundByName(
  textsThatSpellFiles: Lasting<TextThatSpellsFile[]>,
  scans: Pinned<Scans>,
  modules: Pinned<ModuleSet>,
): Vec<FileId> {
  const found = mappedList<TextThatSpellsFile, u32>(textsThatSpellFiles, item => item.spelled);
  for (const file of modules.compiledFiles.all()) {
    const scan = scans.of(file);
    for (const site of scan.sites.all()) {
      if (site.kind === ScannedSiteKind.Candidates) {
        const range = site.value;
        const spelled = subarray(scan.spellings.room, range[0], range[1]);
        for (const item of spelled) {
          const module = item.module;
          const fileId = module.kind === ModuleRefKind.File ? module.value : null;
          if (fileId === null) continue;
          found.push(fileId);
        }
      }
    }
  }
  sortPart(found.room, 0, found.length, (x, y) => fileIdCmp(x, y));
  found.dedup((x, y) => x === y);
  return found.moved();
}

class BodyText implements Value {
  constructor(
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly decisions: Pinned<Decisions>,
    readonly fileText: Pinned<FileText>,
    readonly movedStatements: Pinned<Vec<[u32, u32]>>,
  ) {}

  placeOf(position: u32): u32 {
    const behind = partitionPoint(this.movedStatements.room, 0, this.movedStatements.length, ([start]) => {
      return start <= position;
    });
    if (behind >= 1) {
      const start = this.movedStatements.room[behind - 1][0];
      const place = this.movedStatements.room[behind - 1][1];
      return (place + ((position - start) >>> 0)) >>> 0;
    }
    return position;
  }

  findTimingOfCall(call: ExprId): LoadTiming {
    const { hir, bound } = this;
    let timing = LoadTiming.Unconditional;
    let expression: ExprId = call;
    for (;;) {
      let stmtId: StmtId;
      outer2: for (;;) {
        const parentOfExpr = bound.parentOfExpr(expression);
        let property: PropId;
        switch (parentOfExpr.kind) {
          case ParentKind.Expr: {
            const parent = parentOfExpr.value;
            if (exprIdIsSome(parent)) {
              if (!this.fileText.alwaysEvaluates(parent, expression)) {
                timing = loadTimingCmp(LoadTiming.Conditional, timing) < 0 ? timing : LoadTiming.Conditional;
              }
              expression = parent;
              continue;
            }
            return LoadTiming.Deferred;
          }
          case ParentKind.Prop:
            property = parentOfExpr.value;
            break;
          case ParentKind.PropKey:
            property = parentOfExpr.value;
            break;
          case ParentKind.VarInit: {
            const declaration = parentOfExpr.value;
            stmtId = bound.varStmt[declaration];
            break outer2;
          }
          case ParentKind.Stmt: {
            const statement = parentOfExpr.value;
            if (stmtIdIsSome(statement)) {
              if (!alwaysEvaluatesOperand(hir, statement, expression)) {
                timing = loadTimingCmp(LoadTiming.Conditional, timing) < 0 ? timing : LoadTiming.Conditional;
              }
              stmtId = statement;
              break outer2;
            }
            return LoadTiming.Deferred;
          }
          case ParentKind.FnBody: {
            const function_ = parentOfExpr.value;
            const written = this.findFunctionCalledInPlace(function_);
            if (written !== null) {
              timing = loadTimingCmp(LoadTiming.Conditional, timing) < 0 ? timing : LoadTiming.Conditional;
              expression = written;
            } else {
              return LoadTiming.Deferred;
            }
            continue;
          }
          case ParentKind.File:
            return timing;
          default:
            return LoadTiming.Deferred;
        }
        expression = bound.propOwner[property];
      }
      let statement: StmtId = stmtId;
      let exprId: ExprId;
      outer2: for (;;) {
        if (stmtIdIsNone(statement)) return LoadTiming.Deferred;
        const parentOfStmt = bound.parentOfStmt(statement);
        switch (parentOfStmt.kind) {
          case ParentKind.File:
            return timing;
          case ParentKind.Stmt: {
            const parent = parentOfStmt.value;
            if (stmtIdIsSome(parent)) {
              const kind = hir.stmts[parent].kind;
              let loadTiming: LoadTiming;
              switch (kind.kind) {
                case StmtKindTag.Block:
                  loadTiming = LoadTiming.Unconditional;
                  break;
                case StmtKindTag.Try: {
                  if (kind.block === statement) {
                    loadTiming = LoadTiming.Guarded;
                    break;
                  }
                  if (kind.finalizer === statement) {
                    loadTiming = LoadTiming.Unconditional;
                    break;
                  }
                  const handler = kind.handler;
                  const finalizer = kind.finalizer;
                  if (handler === statement && stmtIdIsSome(finalizer)) {
                    loadTiming = LoadTiming.Guarded;
                    break;
                  }
                  loadTiming = LoadTiming.Conditional;
                  break;
                }
                default:
                  loadTiming = LoadTiming.Conditional;
              }
              timing = loadTimingCmp(loadTiming, timing) < 0 ? timing : loadTiming;
              statement = parent;
              continue;
            }
            break;
          }
          case ParentKind.FnBody: {
            const function_ = parentOfStmt.value;
            const written = this.findFunctionCalledInPlace(function_);
            if (written !== null) {
              timing = loadTimingCmp(LoadTiming.Conditional, timing) < 0 ? timing : LoadTiming.Conditional;
              exprId = written;
              break outer2;
            }
            return LoadTiming.Deferred;
          }
        }
        return LoadTiming.Deferred;
      }
      expression = exprId;
    }
  }

  findFunctionCalledInPlace(function_: FnId): ExprId | null {
    "use inline";
    const owner = this.bound.fns[function_].owner;
    if (owner.kind === FnOwnerKind.Expr) {
      const written = owner.value;
      if (this.fileText.isCalledWhereWritten(function_)) return written;
    }
    return null;
  }

  isAwaitedAtOnce(call: ExprId): boolean {
    let inner: ExprId = call;
    for (;;) {
      const parentOfExpr = this.bound.parentOfExpr(inner);
      if (parentOfExpr.kind !== ParentKind.Expr) break;
      const outer = parentOfExpr.value;
      switch (this.hir.exprs[outer].kind.kind) {
        case ExprKindTag.Await:
          return true;
        case ExprKindTag.As:
        case ExprKindTag.Satisfies:
        case ExprKindTag.AsConst:
        case ExprKindTag.NonNull:
          inner = outer;
          break;
        default:
          return false;
      }
    }
    return false;
  }

  findFirstReturnOfBody(): u32 {
    const { hir, bound } = this;
    let first: u32 = 0xffffffff;
    const end = hir.stmts.length;
    for (let statement = 0; statement < end; statement++) {
      if (hir.stmts[statement].kind.kind !== StmtKindTag.Return || this.decisions.isDeadStmt(statement)) continue;
      const scope = bound.scopeOfStmt(statement);
      if (scopeIdIsSome(scope) && bound.codeUnit(scope).kind === CodeUnitKind.File)
        first = Math.min(first, this.placeOf(hir.stmts[statement].start));
    }
    return first;
  }

  findFirstEffectOfBody(loadingCalls: Lasting<ExprId[]>): u32 {
    const hir = this.hir;
    const hasEffect = (given: StmtId): boolean => {
      const kind = hir.stmts[given].kind;
      if (this.decisions.isDeadStmt(given)) return false;
      switch (kind.kind) {
        case StmtKindTag.Empty:
        case StmtKindTag.Directive:
        case StmtKindTag.Fn:
        case StmtKindTag.Interface:
        case StmtKindTag.TypeAlias:
        case StmtKindTag.Import:
        case StmtKindTag.ImportEquals:
        case StmtKindTag.ExportNamed:
        case StmtKindTag.ExportStar:
          return false;
        case StmtKindTag.Expr:
          return !this.onlyLoads(loadingCalls, kind.value);
        case StmtKindTag.Var: {
          const declarations = kind.value;
          const from = declarations.start;
          const end = (declarations.start + declarations.len) >>> 0;
          return anyFrom(from, end, i => {
            const it = hir.varDecls[varDeclIdFrom(i)];
            return !this.onlyDestructures(it.pat) || (exprIdIsSome(it.init) && !this.onlyLoads(loadingCalls, it.init));
          });
        }
      }
      return true;
    };
    const range = hir.body.range();
    const all = hir.ids;
    const [from, to] = range;
    let first: u32 | null = null;
    for (let i = from; i < to; i++) {
      const item = stmtIdFrom(all[i]);
      if (hasEffect(item)) {
        first = item;
        break;
      }
    }
    return first !== null ? this.placeOf(hir.stmts[first].start) : 0xffffffff;
  }

  onlyLoads(loadingCalls: Lasting<ExprId[]>, value: ExprId): boolean {
    const hir = this.hir;
    const isConstant = (argument: ExprId): boolean => {
      switch (hir.exprs[argument].kind.kind) {
        case ExprKindTag.String:
        case ExprKindTag.Number:
        case ExprKindTag.True:
        case ExprKindTag.False:
        case ExprKindTag.Null:
          return true;
        default:
          return false;
      }
    };
    let value2: ExprId = value;
    for (;;) {
      const kind = hir.exprs[value2].kind;
      if (kind.kind === ExprKindTag.Dot) {
        value2 = kind.obj;
      } else {
        if (kind.kind === ExprKindTag.Call) {
          const site = kind.value;
          const range = hir.calls[site].args.range();
          const all = hir.ids;
          const [from, to] = range;
          if (allFrom(from, to, i => isConstant(exprIdFrom(all[i])))) {
            const key = value2;
            if (!(searchBy(loadingCalls, x => exprIdCmp(x, key)) instanceof ThrownUsize)) return true;
            value2 = hir.calls[site].callee;
            continue;
          }
        }
        return false;
      }
    }
  }

  onlyDestructures(pattern: PatId): boolean {
    const hir = this.hir;
    const toVisit = pinned(vecOf<u32>([pattern]));
    while (toVisit.length > 0) {
      const pattern = toVisit.pop();
      const kind = hir.pats[pattern].kind;
      switch (kind.kind) {
        case PatKindTag.Missing:
        case PatKindTag.Ident:
          break;
        case PatKindTag.Object: {
          const properties = kind.value;
          const from = properties.start;
          const end = (properties.start + properties.len) >>> 0;
          for (let i = from; i < end; i++) {
            const property = hir.patProps[patPropIdFrom(i)];
            if (exprIdIsSome(property.default_) || property.key.kind === PropKeyKind.Computed) return false;
            toVisit.push(property.value);
          }
          break;
        }
        case PatKindTag.Array: {
          const elements = kind.value;
          const from = elements.start;
          const end = (elements.start + elements.len) >>> 0;
          for (let i = from; i < end; i++) {
            const element = hir.patElems[patElemIdFrom(i)];
            if (exprIdIsSome(element.default_)) return false;
            toVisit.push(element.pat);
          }
          break;
        }
      }
    }
    return true;
  }
}

function findMovedStatements(hir: Pinned<FileInInArena>): Vec<[u32, u32]> {
  const range = hir.body.range();
  const all = hir.ids;
  const [from, to] = range;
  const vec = pinned(new Vec<u32>());
  vec.reserve(Math.max(to - from, 0));
  for (let i = from; i < to; i++) vec.push(hir.stmts[stmtIdFrom(all[i])].start);
  const vecAll = vec.all();
  if (
    allFrom(1, vecAll.length, i => {
      return orderOf(vecAll[i - 1], vecAll[i]) <= 0;
    })
  ) {
    return new Vec<[u32, u32]>();
  }
  let place: u32 = 0;
  const range2 = hir.body.range();
  const ids = hir.ids;
  const [from2, to2] = range2;
  const moved = pinned(new Vec<[u32, u32]>());
  moved.reserve(Math.max(to2 - from2, 0));
  for (let i = from2; i < to2; i++) {
    const statement = stmtIdFrom(ids[i]);
    const start = hir.stmts[statement].start;
    const end = hir.stmts[statement].loc.end;
    const moved2 = place;
    place = (place + ((Math.max(end - start, 0) + 1) >>> 0)) >>> 0;
    moved.push([start, moved2]);
  }
  sortPart(moved.room, 0, moved.length, (x, y) => {
    return orderOf(x[0], y[0]);
  });
  return moved.moved();
}

function alwaysEvaluatesOperand(hir: Pinned<FileInInArena>, statement: StmtId, operand: ExprId): boolean {
  const kind = hir.stmts[statement].kind;
  switch (kind.kind) {
    case StmtKindTag.Expr:
    case StmtKindTag.Return:
    case StmtKindTag.Throw:
    case StmtKindTag.ExportDefault:
    case StmtKindTag.ExportAssign:
      return true;
    case StmtKindTag.If:
      return kind.test === operand;
    case StmtKindTag.Switch:
      return kind.expr === operand;
    default:
      return false;
  }
}

class PossibleLoad implements Value {
  constructor(
    readonly earliestTime: u32,
    readonly target: LoadTarget,
    readonly mayBeCaught: boolean,
  ) {}
}

class StartingFile implements Value {
  constructor(
    public file: FileId,
    public filesRunAtLink: [u32, u32],
    public nextLoad: usize,
    public hasStartedBody: boolean,
    public functionsCallableFrom: u32,
    public isSynchronousWindow: boolean,
  ) {}
}

class SynchronousWindow implements Value {
  constructor(
    public openingTime: u32,
    public startTimeOfLastFile: u32,
  ) {}
}

class StartupWalk implements Value {
  constructor(
    readonly loads: Pinned<Loads>,
    readonly isCommonjs: (a: FileId) => boolean,
    readonly possibleLoads: Pinned<Vec<PossibleLoad>>,
    public time: u32,
    readonly startTimes: Inline<Pinned<Vec<u32>>>,
    readonly settledTimes: Inline<Pinned<Vec<u32>>>,
    readonly depthOfStartingFile: Inline<Pinned<Vec<u32>>>,
    readonly stack: Inline<Pinned<Vec<Pinned<StartingFile>>>>,
    readonly filesRunAtLink: Inline<Pinned<Vec<FileId>>>,
    public filesYetToRunAtLink: u32,
    readonly windows: Inline<Pinned<Vec<Pinned<SynchronousWindow>>>>,
    readonly filesStartedInWindows: Inline<Pinned<Vec<FileId>>>,
    readonly importers: Inline<Pinned<Vec<FileId>>>,
    readonly lastGraphOfFile: Inline<Pinned<Vec<u32>>>,
    public graphCount: u32,
  ) {}

  start(this: Pinned<StartupWalk>, file: FileId, depth: u32, startedBy: StartedBy): void {
    this.time = (this.time + 1) >>> 0;
    this.startTimes.room[file] = this.time;
    if (this.windows.length !== 0 && this.isCommonjs(file)) this.filesStartedInWindows.push(file);
    else if (startedBy !== StartedBy.Require) this.settledTimes.room[file] = this.time;
    this.depthOfStartingFile.room[file] = depth;
    const filesRunAtLink: [u32, u32] =
      startedBy === StartedBy.LoaderAsRootOfGraph || startedBy === StartedBy.LoaderAsRootOfSynchronousGraph
        ? this.collectFilesRunAtLink(file)
        : [0, 0];
    this.filesYetToRunAtLink = (this.filesYetToRunAtLink + (Math.max(filesRunAtLink[1] - filesRunAtLink[0], 0) >>> 0)) >>> 0;
    const isSynchronousWindow =
      startedBy === StartedBy.LoaderAsRootOfSynchronousGraph && Math.max(filesRunAtLink[1] - filesRunAtLink[0], 0) > 1;
    if (isSynchronousWindow) this.windows.push(new SynchronousWindow(this.time, this.time));
    this.stack.push(
      new StartingFile(
        file,
        filesRunAtLink,
        /* nextLoad */ 0,
        /* hasStartedBody */ false,
        /* functionsCallableFrom */ NEVER,
        isSynchronousWindow,
      ),
    );
  }

  closeWindow(this: Pinned<StartupWalk>): void {
    if (this.windows.length > 0) this.windows.pop();
    if (this.windows.length !== 0) return;
    this.time = (this.time + 1) >>> 0;
    for (const file of this.filesStartedInWindows.drainFrom(0)) this.settledTimes.room[file] = this.time;
  }

  mayHaveThrownInWindow(this: Pinned<StartupWalk>, file: FileId): boolean {
    const time = this.startTimes.room[file];
    return time !== NEVER && this.isCommonjs(file) && this.windows.all().some(x => x.openingTime < time && time < x.startTimeOfLastFile);
  }

  addPossibleLoad(this: Pinned<StartupWalk>, target: LoadTarget, mayBeCaught: boolean): void {
    this.possibleLoads.push(new PossibleLoad(this.time, target, mayBeCaught));
  }

  collectFilesRunAtLink(this: Pinned<StartupWalk>, root: FileId): [u32, u32] {
    const loads = this.loads;
    const first = this.filesRunAtLink.length;
    const isOuterGraphBeingLoaded = this.filesYetToRunAtLink !== 0;
    this.graphCount = (this.graphCount + 1) >>> 0;
    const graph = this.graphCount;
    this.lastGraphOfFile.room[root] = graph;
    this.importers.length = 0;
    this.importers.push(root);
    let next: usize = 0;
    for (;;) {
      if (next >= this.importers.length) break;
      const importer = this.importers.room[next];
      next++;
      for (const load of loads.of(importer)) {
        if (!load.isHoisted) break;
        const target = requestFile(load.request);
        if (target === null) continue;
        switch (load.timing) {
          case LoadTiming.Unconditional:
            break;
          case LoadTiming.Conditional: {
            const mayBeCaught = this.mayHaveThrownInWindow(target);
            this.addPossibleLoad({ kind: LoadTargetKind.File, value: target }, mayBeCaught);
            continue;
          }
          default:
            continue;
        }
        const old = this.lastGraphOfFile.room[target];
        this.lastGraphOfFile.room[target] = graph;
        if (old === graph) continue;
        const hasStarted = this.startTimes.room[target] !== NEVER;
        const isStarting = this.depthOfStartingFile.room[target] !== NEVER;
        if (this.isCommonjs(target)) {
          if (!hasStarted) this.filesRunAtLink.push(target);
          else if (this.mayHaveThrownInWindow(target)) this.addPossibleLoad({ kind: LoadTargetKind.File, value: target }, true);
        } else if (!hasStarted || isStarting || isOuterGraphBeingLoaded) {
          this.importers.push(target);
        }
      }
    }
    return [first, this.filesRunAtLink.length];
  }

  startEntryPoint(this: Pinned<StartupWalk>, entryPoint: FileId): void {
    if (this.startTimes.room[entryPoint] !== NEVER) return;
    const loads = this.loads;
    let cycleDepth: u32 = NEVER;
    let cycleTime: u32 = NEVER;
    const startedBy = this.isCommonjs(entryPoint) ? StartedBy.Loader : StartedBy.LoaderAsRootOfGraph;
    this.start(entryPoint, 0, startedBy);
    for (;;) {
      const last = this.stack.length - 1;
      if (this.stack.length === 0) break;
      const top = this.stack.room[last];
      const file = top.file;
      const depth = this.depthOfStartingFile.room[file];
      const range = top.filesRunAtLink;
      if (range[0] < range[1]) {
        top.filesRunAtLink = [range[0] + 1, range[1]];
        const index: u32 | null = range[0];
        if (index !== null) {
          this.filesYetToRunAtLink = (this.filesYetToRunAtLink - 1) >>> 0;
          const imported = this.filesRunAtLink.room[index];
          if (top.isSynchronousWindow) {
            const last = this.windows.length - 1;
            if (this.windows.length > 0) {
              const window = this.windows.room[last];
              window.startTimeOfLastFile = (this.time + 1) >>> 0;
            }
          }
          if (this.startTimes.room[imported] === NEVER) this.start(imported, (depth + 1) >>> 0, StartedBy.Loader);
          else if (this.mayHaveThrownInWindow(imported)) this.addPossibleLoad({ kind: LoadTargetKind.File, value: imported }, true);
          continue;
        }
      }
      const old = top.isSynchronousWindow;
      top.isSynchronousWindow = false;
      if (old) {
        this.closeWindow();
        continue;
      }
      const all = loads.of(file);
      const at = top.nextLoad;
      const load = at < all.length ? all[at] : null;
      top.nextLoad++;
      if (!top.hasStartedBody && !(load !== null && load.isHoisted)) {
        this.time = (this.time + 1) >>> 0;
        top.hasStartedBody = true;
      }
      const firstEffectPosition = loads.byFile.room[file].firstEffectPosition;
      if (top.hasStartedBody && top.functionsCallableFrom === NEVER && !(load !== null && load.position < firstEffectPosition))
        top.functionsCallableFrom = this.time;
      const isImporterCommonjs = this.isCommonjs(file);
      if (load === null) {
        const isCallableAheadOfBody = depth >= cycleDepth && !isImporterCommonjs;
        const earliestTime = isCallableAheadOfBody ? Math.min(this.startTimes.room[file], cycleTime) : top.functionsCallableFrom;
        if (depth <= cycleDepth) {
          cycleDepth = NEVER;
          cycleTime = NEVER;
        }
        for (const item of loads.of(file)) {
          if (item.timing !== LoadTiming.Deferred) continue;
          this.possibleLoads.push(new PossibleLoad(item.isHoisted ? 0 : earliestTime, requestTarget_263(item.request), true));
        }
        this.depthOfStartingFile.room[file] = NEVER;
        this.time = (this.time + 1) >>> 0;
        const isInWindow = this.windows.length !== 0 && isImporterCommonjs;
        if (this.settledTimes.room[file] === NEVER && !isInWindow) this.settledTimes.room[file] = this.time;
        if (this.stack.length > 0) this.stack.pop();
        continue;
      }
      if (load.timing === LoadTiming.Deferred) continue;
      const isInOrder =
        (load.timing as LoadTiming) === LoadTiming.Unconditional &&
        (load.isHoisted || depth === 0 || !loads.someBodyAwaits || isImporterCommonjs);
      const request = load.request;
      switch (request.kind) {
        case RequestKind.File: {
          const { file: target, requestedBy } = request;
          if (this.depthOfStartingFile.room[target] !== NEVER) {
            cycleDepth = Math.min(cycleDepth, this.depthOfStartingFile.room[target]);
            cycleTime = Math.min(cycleTime, this.time);
            if (requestedBy === RequestedBy.Job) this.addPossibleLoad({ kind: LoadTargetKind.File, value: target }, true);
            break;
          }
          const { file: target2, requestedBy: requestedBy2 } = request;
          if (isInOrder) {
            if (this.startTimes.room[target2] === NEVER) {
              const isLinkedWithImporter = load.isHoisted && !isImporterCommonjs;
              const isCommonjs = this.isCommonjs(target2);
              const isImportCall = requestedBy2 === RequestedBy.AwaitedImportCall;
              const startedBy = isLinkedWithImporter
                ? StartedBy.Loader
                : !isLinkedWithImporter && !isCommonjs && isImportCall
                  ? StartedBy.LoaderAsRootOfGraph
                  : !isLinkedWithImporter && !isCommonjs
                    ? StartedBy.LoaderAsRootOfSynchronousGraph
                    : StartedBy.Require;
              this.start(target2, (depth + 1) >>> 0, startedBy);
            } else if (this.mayHaveThrownInWindow(target2)) {
              this.addPossibleLoad({ kind: LoadTargetKind.File, value: target2 }, true);
            }
            break;
          }
          const requestTarget = request.file;
          const mayBeCaught = (load.timing as LoadTiming) === LoadTiming.Guarded || this.mayHaveThrownInWindow(requestTarget);
          this.addPossibleLoad({ kind: LoadTargetKind.File, value: requestTarget }, mayBeCaught);
          break;
        }
        case RequestKind.FileFoundByName:
        case RequestKind.AnyFile: {
          const mayBeCaught = (load.timing as LoadTiming) === LoadTiming.Guarded;
          this.addPossibleLoad(requestTarget_263(load.request), mayBeCaught);
          const all = this.filesStartedInWindows.all();
          const isFoundByName = load.request.kind === RequestKind.FileFoundByName;
          const threw = pinned(new Vec<u32>());
          for (const item of all) {
            if (!this.mayHaveThrownInWindow(item)) continue;
            if (!(!isFoundByName || !(searchBy(loads.filesFoundByName.all(), x => fileIdCmp(x, item)) instanceof ThrownUsize))) continue;
            threw.push(item);
          }
          for (const file of threw.all()) this.addPossibleLoad({ kind: LoadTargetKind.File, value: file }, true);
          break;
        }
      }
    }
  }
}

function walkStartup(
  loads: Pinned<Loads>,
  started: Lasting<FileId[]>,
  isCommonjs: (a: FileId) => boolean,
  possibleLoads: Pinned<Vec<PossibleLoad>>,
): [Pinned<Vec<u32>>, Pinned<Vec<u32>>] {
  const fileCount = loads.byFile.length;
  const walk = pinned(
    new StartupWalk(
      loads,
      isCommonjs,
      possibleLoads,
      /* time */ 0,
      /* startTimes */ vecOf<u32>(filled<u32>(fileCount, NEVER)),
      /* settledTimes */ vecOf<u32>(filled<u32>(fileCount, NEVER)),
      /* depthOfStartingFile */ vecOf<u32>(filled<u32>(fileCount, NEVER)),
      /* stack */ new Vec<Pinned<StartingFile>>(),
      /* filesRunAtLink */ new Vec<u32>(),
      /* filesYetToRunAtLink */ 0,
      /* windows */ new Vec<Pinned<SynchronousWindow>>(),
      /* filesStartedInWindows */ new Vec<u32>(),
      /* importers */ new Vec<u32>(),
      /* lastGraphOfFile */ vecOf<u32>(filled<u32>(fileCount, 0)),
      /* graphCount */ 0,
    ),
  );
  for (const entryPoint of started) walk.startEntryPoint(entryPoint);
  return [walk.startTimes, walk.settledTimes];
}

/** An import cycle swallows the error of a CommonJS file that an ES module on the cycle imports. What the file loads may be loaded again after the throw. */
function addCyclicImportLoads(
  loads: Pinned<Loads>,
  allFiles: Lasting<FileId[]>,
  startTimes: Lasting<u32[]>,
  isCommonjs: (a: FileId) => boolean,
  possibleLoads: Pinned<Vec<PossibleLoad>>,
): void {
  const each = pinned(new Vec<u32>());
  const edges = pinned(vecOf(madeTimes(loads.byFile.length, (): Pinned<Vec<u32>> => each.clone())));
  for (const file of allFiles) {
    const all = loads.of(file);
    const list = edges.room[file];
    for (const item of all) {
      if (item.timing === LoadTiming.Deferred) continue;
      const f = (load: Load): u32 | null => {
        const fileId = requestFile(load.request);
        if (fileId === null) return null;
        return fileId;
      };
      const f2 = f(item);
      if (f2 === null) continue;
      list.push(f2);
    }
  }
  const componentOf = stronglyConnectedComponents(edges.all())[0];
  const isAdded = pinned(vecOf(filled(loads.byFile.length, false)));
  for (const importer of allFiles) {
    if (isCommonjs(importer)) continue;
    for (const target of loads.of(importer)) {
      if (!target.isHoisted) break;
      const target2 = requestFile(target.request);
      if (target2 === null) continue;
      if (!isCommonjs(target2) || componentOf.room[target2] !== componentOf.room[importer]) continue;
      const old = isAdded.room[target2];
      isAdded.room[target2] = true;
      if (old) continue;
      const time = startTimes[target2];
      const earliestTime = time === NEVER ? 0 : time;
      for (const item of loads.of(target2)) possibleLoads.push(new PossibleLoad(earliestTime, requestTarget_263(item.request), true));
    }
  }
}

const enum StartedBy {
  LoaderAsRootOfGraph,
  LoaderAsRootOfSynchronousGraph,
  Loader,
  Require,
}

function findFilesThatSeveralStartedFilesReach(
  loads: Pinned<Loads>,
  allFiles: Lasting<FileId[]>,
  started: Lasting<FileId[]>,
): Vec<boolean> {
  const firstToReach = pinned(vecOf<u32>(filled<u32>(loads.byFile.length, NOBODY)));
  const isReachedBySeveral = pinned(vecOf(filled(loads.byFile.length, false)));
  const toFollow = pinned(new Vec<u32>());
  const reachedAgain = pinned(new Vec<u32>());
  for (let number = 0; number < started.length; number++) {
    const entryPoint = started[number];
    const number2 = number >>> 0;
    toFollow.push(entryPoint);
    while (toFollow.length > 0) {
      const file = toFollow.pop();
      if (firstToReach.room[file] === number2) continue;
      if (firstToReach.room[file] !== NOBODY) {
        reachedAgain.push(file);
        continue;
      }
      firstToReach.room[file] = number2;
      for (const load of loads.of(file)) toFollow.add(loads.filesBehind(requestTarget_263(load.request), allFiles));
    }
    while (reachedAgain.length > 0) {
      const file = reachedAgain.pop();
      const old = isReachedBySeveral.room[file];
      isReachedBySeveral.room[file] = true;
      if (old) continue;
      for (const load of loads.of(file)) reachedAgain.add(loads.filesBehind(requestTarget_263(load.request), allFiles));
    }
  }
  return isReachedBySeveral.moved();
}

const NOBODY: u32 = 0xffffffff;

function findFilesThatMayBeLoadedBehindThrow(
  loads: Pinned<Loads>,
  allFiles: Lasting<FileId[]>,
  settledTimes: Lasting<u32[]>,
  possibleLoads: Pinned<Vec<PossibleLoad>>,
): Vec<boolean> {
  sortPart(possibleLoads.room, 0, possibleLoads.length, (x, y) => orderOf(x.earliestTime, y.earliestTime));
  const isFollowed = pinned(vecOf(filled<[boolean, boolean]>(settledTimes.length, [false, false])));
  const isAnyFileFollowed: Gc<Ref<[boolean, boolean]>> = new Ref<[boolean, boolean]>([false, false]);
  const isFileFoundByNameFollowed: Gc<Ref<[boolean, boolean]>> = new Ref<[boolean, boolean]>([false, false]);
  const toFollow = pinned(new Vec<[LoadTarget, boolean]>());
  for (const possible of possibleLoads.all()) {
    toFollow.push([possible.target, possible.mayBeCaught]);
    while (toFollow.length > 0) {
      const [target, mayBeCaught] = toFollow.pop();
      let seen: Aim<[boolean, boolean]>;
      switch (target.kind) {
        case LoadTargetKind.File: {
          const target2 = target.value;
          if (settledTimes[target2] <= possible.earliestTime) continue;
          const target3 = target.value;
          seen = new ToItem<[boolean, boolean]>(isFollowed, target3);
          break;
        }
        case LoadTargetKind.FileFoundByName:
          seen = new ToRef<[boolean, boolean]>(isFileFoundByNameFollowed);
          break;
        case LoadTargetKind.AnyFile:
          seen = new ToRef<[boolean, boolean]>(isAnyFileFollowed);
          break;
      }
      if (aimed<[boolean, boolean]>(seen)[1]) continue;
      const at = bitOf(mayBeCaught);
      const old = at2(aimed<[boolean, boolean]>(seen), at);
      aim<[boolean, boolean]>(seen, with2(aimed(seen), at, true));
      if (old) continue;
      if (target.kind === LoadTargetKind.File) {
        const target2 = target.value;
        for (const item of loads.of(target2)) {
          const timing = item.timing;
          const catches = timing === LoadTiming.Guarded || timing === LoadTiming.Deferred;
          toFollow.push([requestTarget_263(item.request), mayBeCaught || catches]);
        }
      } else {
        for (const allFile of loads.filesBehind(target, allFiles)) {
          toFollow.push([{ kind: LoadTargetKind.File, value: allFile }, mayBeCaught]);
        }
      }
    }
  }
  const all = isFollowed.all();
  const vec = pinned(new Vec<boolean>());
  vec.reserve(all.length);
  for (const item of all) vec.push(item[1]);
  return vec.moved();
}
