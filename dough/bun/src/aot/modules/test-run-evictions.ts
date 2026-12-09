"use on demand";
"use among threads";
import { Buf, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, isSame, isText } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { Vec, filled, madeTimes, mappedList, partitionPoint, pinned, searchBy, vecOf } from "../../../rust/vec.ts";
import { ch, int, letters, subarray } from "dough";
import { isInNodeModules } from "../load/index.ts";
import { EntryPointKind, SourceKindTag } from "../load/sources.ts";
import type { EvictedModules } from "./evicted.ts";
import type { MockedModules } from "./imports.ts";
import type { BindInput } from "./index.ts";
import type { ModuleSet } from "./module-set.ts";
import { type ModuleRef, ModuleRefKind, OfModuleRef, type Plan, equalsModuleRef } from "./plan.ts";
import { ScannedSiteKind, type Scans } from "./requests.ts";
import { sayEsPackagesThatMocksName, sayReloadableFiles } from "../test-run-report/index.ts";
import { contains, immutableLastIndexOfChar } from "../../bun-core/string/immutable.ts";
import { type RuntimeModule, runtimeModuleRegistryId } from "../../codegen/aot-builtin-ids.ts";
import { ModuleKind } from "../../codegen/aot-schema.ts";
import { u32Cmp } from "../../common/answers.ts";
import { OfBuf } from "../../common/manuals.ts";
import { Split } from "../../model/core/slice/iter.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet, Iter } from "../../model/std/collections/hash/set.ts";
import { isAbsolute, isPackagePath } from "../../paths/index.ts";
import type { SemaAtom } from "../../sema/atom.ts";
import { stronglyConnectedComponents } from "../../sema/components.ts";
import { type ExprId, ExprKindTag } from "../../sema/hir.ts";
import { type ImportSiteKind, ImportSiteKindTag, ImportSpecifierKind } from "../../sema/import-sites.ts";
import type { FileInInArena } from "../../sema/node.ts";
import { type FileId, fileIdCmp } from "../../sema/program.ts";
import { filesAnalysis } from "../../sema/program/code-graph.ts";
import { sharedSortUnstable, sharedSortUnstable2, sharedSortUnstableByKey, sharedSortUnstable_U8sAndFileId } from "../../sema/util.ts";

export function isMarked(set: Lasting<boolean[]>, module: ModuleRef): boolean {
  let file: FileId;
  switch (module.kind) {
    case ModuleRefKind.File:
      file = module.value;
      break;
    case ModuleRefKind.Facade:
      file = module.value;
      break;
    case ModuleRefKind.Check:
      file = module.value;
      break;
    case ModuleRefKind.Inner:
    case ModuleRefKind.Runtime:
    case ModuleRefKind.External:
      return false;
  }
  return file < set.length && set[file];
}

export function isAmong(leaving: Lasting<ModuleRef[]>, module: ModuleRef): boolean {
  if (module.kind !== ModuleRefKind.File) return false;
  const file = module.value;
  const compare = (listed: ModuleRef): int => {
    if (listed.kind === ModuleRefKind.File) {
      const listed2 = listed.value;
      return fileIdCmp(listed2, file);
    }
    unreachable();
  };
  return !(searchBy(leaving, compare) instanceof ThrownUsize);
}

function findForms(input: Pinned<BindInput>, scans: Pinned<Scans>): Vec<[Bytes, FileId]> {
  const isData = (form: FileId): boolean => scans.of(form).interop.kind === ModuleKind.Data;
  const all = input.files.codeGraph.compiledFiles;
  const forms = pinned(new Vec<[Bytes, u32]>());
  for (const item of all) {
    if (!isData(item)) continue;
    const f = (given: FileId): [Bytes, FileId] | null => {
      const path = input.sources.publicPath(given);
      const mark = immutableLastIndexOfChar(path, ch("?"));
      if (mark === null) return null;
      return [path.subarray(0, mark), given];
    };
    const f2 = f(item);
    if (f2 === null) continue;
    forms.push(f2);
  }
  sharedSortUnstable_U8sAndFileId(forms.all());
  return forms.moved();
}

function findImportersByStatements(input: Pinned<BindInput>, scans: Pinned<Scans>): Vec<[FileId, FileId]> {
  const files = input.files;
  const importers = pinned(new Vec<[u32, u32]>());
  for (const file of files.codeGraph.compiledFiles) {
    const analysis = filesAnalysis(files, file);
    const importSites = analysis.importSites;
    const scannedSites = scans.of(file).sites.all();
    const count = Math.min(importSites.length, scannedSites.length);
    for (let i = 0; i < count; i++) {
      const site = importSites[i];
      const answer = scannedSites[i];
      if (!(answer.kind === ScannedSiteKind.Module && answer.value.kind === ModuleRefKind.File)) continue;
      const named = answer.value.value;
      switch (site.kind.kind) {
        case ImportSiteKindTag.JsxRuntime:
        case ImportSiteKindTag.JsxPackage:
        case ImportSiteKindTag.Import:
        case ImportSiteKindTag.ExportFrom:
        case ImportSiteKindTag.ExportStar:
        case ImportSiteKindTag.ImportEquals:
          importers.push([named, file]);
          break;
        case ImportSiteKindTag.Require:
        case ImportSiteKindTag.ImportMetaRequire:
        case ImportSiteKindTag.RequireByTestRunner:
        case ImportSiteKindTag.ImportCall:
        case ImportSiteKindTag.ImportByTestRunner:
        case ImportSiteKindTag.RequireResolve:
        case ImportSiteKindTag.ImportMetaResolve:
        case ImportSiteKindTag.GetBuiltinModule:
        case ImportSiteKindTag.MockModule:
          break;
      }
    }
  }
  return importers.moved();
}

/**
 * Each test file of an isolated run has a realm of its own, where its statements are bound before its body runs. They ask the loader only where a file that makes a plugin, a loader of
 * `Module._extensions` or a copy under a query may run before: below a preload, below a CommonJS file of the graph, or below a factory of a mock. `null`: every statement asks.
 */
export function findStatementCheckingFiles(input: Pinned<BindInput>, scans: Pinned<Scans>): Pinned<Vec<boolean>> | null {
  const loads = input.run.loads;
  if (!input.runsInSeveralRealms || input.entryPointsRunAgain || loads.isAnyFileTakenOut || loads.whyEveryFile.length === 0) return null;
  const files = input.files;
  const count = files.modules.length;
  const each = pinned(new Vec<u32>());
  const loaders = pinned(vecOf(madeTimes(count, (): Pinned<Vec<u32>> => each.clone())));
  const each2 = pinned(new Vec<u32>());
  const importers = pinned(vecOf(madeTimes(count, (): Pinned<Vec<u32>> => each2.clone())));
  const laysMocks = pinned(vecOf(filled(count, false)));
  for (const file of files.codeGraph.compiledFiles) {
    const scan = scans.find(file);
    if (scan === null) continue;
    const add = (above: Lasting<Pinned<Vec<FileId>>[]>, module: ModuleRef): void => {
      if (module.kind === ModuleRefKind.File || module.kind === ModuleRefKind.Facade) {
        const below = module.value;
        above[below].push(file);
        return;
      }
    };
    for (const request of scan.requests.all()) {
      add(importers.all(), request.target);
      add(loaders.all(), request.target);
    }
    for (const candidate of scan.candidates.all()) add(loaders.all(), candidate);
    const importSites = filesAnalysis(files, file).importSites;
    const scannedSites = scan.sites.all();
    const count = Math.min(importSites.length, scannedSites.length);
    for (let i = 0; i < count; i++) {
      const site = importSites[i];
      const answer = scannedSites[i];
      const kind = site.kind;
      laysMocks.room[file] ||= kind.kind === ImportSiteKindTag.MockModule;
      if (answer.kind === ScannedSiteKind.Module) {
        const module = answer.value;
        add(loaders.all(), module);
      }
    }
  }
  const findAbove = (above: Lasting<Pinned<Vec<FileId>>[]>, pending: Pinned<Vec<FileId>>): Pinned<Vec<boolean>> => {
    const isFound = pinned(vecOf(filled(count, false)));
    while (pending.length > 0) {
      const file = pending.pop();
      const old = isFound.room[file];
      isFound.room[file] = true;
      if (!old) pending.add(above[file].all());
    }
    return isFound;
  };
  const whyEveryFiles = loads.whyEveryFile.all();
  const makers = pinned(new Vec<u32>());
  makers.reserve(whyEveryFiles.length);
  for (const whyEveryFile of whyEveryFiles) makers.push(whyEveryFile[0]);
  const reachesCreator = findAbove(loaders.all(), makers);
  if (input.run.preloads.all().some(x => reachesCreator.room[x])) return null;
  const runsBeforeStatements = (file: FileId): boolean => {
    if (!reachesCreator.room[file]) return false;
    const fileScan = scans.find(file);
    return fileScan !== null && fileScan.interop.kind === ModuleKind.CommonJs;
  };
  const compiledFiles = files.codeGraph.compiledFiles;
  const vec = pinned(new Vec<u32>());
  for (const compiledFile of compiledFiles) {
    if (!runsBeforeStatements(compiledFile)) continue;
    vec.push(compiledFile);
  }
  const asks = findAbove(importers.all(), vec);
  for (const file of files.codeGraph.compiledFiles) asks.room[file] ||= laysMocks.room[file] && reachesCreator.room[file];
  const each3 = pinned(new Vec<u32>());
  const loadedBy = pinned(vecOf(madeTimes(count, (): Pinned<Vec<u32>> => each3.clone())));
  const all = loaders.all();
  for (let loaded = 0; loaded < all.length; loaded++) {
    const loaders = all[loaded];
    for (const loader of loaders.all()) loadedBy.room[loader].push(loaded >>> 0);
  }
  const entryPoints = files.codeGraph.entryPoints;
  const vec2 = pinned(new Vec<u32>());
  for (const entryPoint of entryPoints) {
    if (!asks.room[entryPoint]) continue;
    vec2.push(entryPoint);
  }
  const isLoadedBeside = findAbove(loadedBy.all(), vec2);
  const asksAll = asks.all();
  const isLoadedBesideAll = isLoadedBeside.all();
  const count2 = Math.min(asksAll.length, isLoadedBesideAll.length);
  for (let i = 0; i < count2; i++) {
    const isLoadedBeside = isLoadedBesideAll[i];
    asksAll[i] ||= isLoadedBeside;
  }
  return asks;
}

export function findEsPackagesThatMocksName(input: Pinned<BindInput>, scans: Pinned<Scans>): Vec<ModuleRef> {
  if (!input.runnerStartsEntryPoints) return new Vec<ModuleRef>();
  const files = input.files;
  const isEsPackage = (named: FileId): boolean => {
    const scan = scans.find(named);
    return scan !== null && scan.interop.kind === ModuleKind.SourceText && isInNodeModules(files.module(named).path.pretty);
  };
  const found = pinned(new Vec<u32>());
  for (const file of files.codeGraph.compiledFiles) {
    const importSites = filesAnalysis(files, file).importSites;
    const scannedSites = scans.of(file).sites.all();
    const count = Math.min(importSites.length, scannedSites.length);
    for (let i = 0; i < count; i++) {
      const site = importSites[i];
      const answer = scannedSites[i];
      if (!(answer.kind === ScannedSiteKind.Module && answer.value.kind === ModuleRefKind.File)) continue;
      const named = answer.value.value;
      if (site.kind.kind === ImportSiteKindTag.MockModule && isEsPackage(named)) found.push(named);
    }
  }
  sharedSortUnstable<FileId>(found.all(), u32Cmp);
  found.dedup((x, y) => x === y);
  sayEsPackagesThatMocksName(found.length);
  return mappedList<u32, ModuleRef>(found.all(), item => ({ kind: ModuleRefKind.File, value: item })).moved();
}

export function findModulesNamedByMocks(
  input: Pinned<BindInput>,
  scans: Pinned<Scans>,
): Pinned<HashSet<ModuleRef, typeof OfModuleRef>> | null {
  const named = pinned(HashSet.default2<ModuleRef, typeof OfModuleRef>(OfModuleRef));
  for (const file of input.files.codeGraph.compiledFiles) {
    const path = input.files.module(file).path.pretty;
    if (input.run.isReplacedInText(input.files.atoms, path)) named.insert({ kind: ModuleRefKind.File, value: file });
    const analysis = filesAnalysis(input.files, file);
    const scan = scans.of(file);
    const importSites = analysis.importSites;
    const scannedSites = scan.sites.all();
    const count = Math.min(importSites.length, scannedSites.length);
    for (let i = 0; i < count; i++) {
      const site = importSites[i];
      const answer = scannedSites[i];
      const kind = site.kind;
      if (kind.kind !== ImportSiteKindTag.MockModule) continue;
      const call = kind.value;
      if (analysis.decisions.isDeadExpr(call)) continue;
      switch (answer.kind) {
        case ScannedSiteKind.Module: {
          const module = answer.value;
          named.insert(module);
          break;
        }
        case ScannedSiteKind.Candidates: {
          const range = answer.value;
          const spelled = subarray(scan.spellings.room, range[0], range[1]);
          for (const item of spelled) named.insert(item.module);
          break;
        }
        case ScannedSiteKind.AllModules:
          return null;
        case ScannedSiteKind.Unresolved:
        case ScannedSiteKind.Erased:
          break;
      }
    }
  }
  return named;
}

/** What a name that no file or package has leads to: a relative name is a path. */
function absentModuleKey(input: Pinned<BindInput>, file: FileId, specifier: SemaAtom): Buf {
  const inputSpecifier = input.files.atoms.bytes(specifier);
  if (isPackagePath(inputSpecifier) || isAbsolute(inputSpecifier)) return Buf.of(inputSpecifier);
  const isSeparator = (given: u8): boolean => {
    if (given === 47 || given === 92) return true;
    return false;
  };
  const iterator: Pinned<Split<u8, Bytes>> = new Split<u8, Bytes>(input.files.module(file).path.pretty, isSeparator, false);
  const parts = pinned(new Vec<Bytes>());
  for (let next = iterator.next_2(); next !== null; next = iterator.next_2()) parts.push(next);
  if (parts.length > 0) parts.pop();
  const split: Pinned<Split<u8, Bytes>> = new Split<u8, Bytes>(inputSpecifier, isSeparator, false);
  for (let part = split.next_2(); part !== null; part = split.next_2()) {
    if (!(part.length === 0 || (part.length === 1 && part[0] === ch(".")))) {
      if (isText(part, "..")) {
        if (parts.length > 0) parts.pop();
      } else {
        parts.push(part);
      }
    }
  }
  const buf = pinned(new Buf());
  let isFirst = true;
  for (const part of parts.all()) {
    if (!isFirst) buf.push(ch("/"));
    isFirst = false;
    buf.add(part);
  }
  return buf.moved();
}

/** The requests of modules that no file or package provides and that mocks name. */
export function findAbsentModulesNamedByMocks(input: Pinned<BindInput>, scans: Pinned<Scans>): Vec<ModuleRef> {
  if (!input.runnerStartsEntryPoints) return new Vec<ModuleRef>();
  const named = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
  for (const file of input.files.codeGraph.compiledFiles) {
    const analysis = filesAnalysis(input.files, file);
    const scan = scans.of(file);
    const importSites = analysis.importSites;
    const scannedSites = scan.sites.all();
    const count = Math.min(importSites.length, scannedSites.length);
    for (let i = 0; i < count; i++) {
      const site = importSites[i];
      const answer = scannedSites[i];
      const { kind: x, specifier: x2 } = site;
      if (x.kind === ImportSiteKindTag.MockModule && x2.kind === ImportSpecifierKind.Constant) {
        const call = x.value;
        const name = x2.value;
        if (
          (answer.kind === ScannedSiteKind.Unresolved ||
            answer.kind === ScannedSiteKind.Erased ||
            (answer.kind === ScannedSiteKind.Module && answer.value.kind === ModuleRefKind.External)) &&
          !analysis.decisions.isDeadExpr(call)
        )
          named.insert(absentModuleKey(input, file, name));
      }
    }
  }
  const absent = pinned(new Vec<ModuleRef>());
  if (named.all.length === 0) return absent.moved();
  for (const file of input.files.codeGraph.compiledFiles) {
    const importSites = filesAnalysis(input.files, file).importSites;
    const scannedSites = scans.of(file).sites.all();
    const count = Math.min(importSites.length, scannedSites.length);
    for (let i = 0; i < count; i++) {
      const site = importSites[i];
      const answer = scannedSites[i];
      if (answer.kind !== ScannedSiteKind.Module) continue;
      const module = answer.value;
      if (module.kind === ModuleRefKind.External && module.typeAttribute === null) {
        const specifier = module.specifier;
        if (bindsImporterToModule(site.kind) && !absent.all().some(other => equalsModuleRef(other, module))) {
          const value = pinned(absentModuleKey(input, file, specifier));
          if (named.has(value)) absent.push(module);
        }
      }
    }
  }
  return absent.moved();
}

function bindsImporterToModule(kind: ImportSiteKind): boolean {
  switch (kind.kind) {
    case ImportSiteKindTag.JsxRuntime:
    case ImportSiteKindTag.JsxPackage:
    case ImportSiteKindTag.Import:
    case ImportSiteKindTag.ExportFrom:
    case ImportSiteKindTag.ExportStar:
    case ImportSiteKindTag.ImportEquals:
    case ImportSiteKindTag.Require:
    case ImportSiteKindTag.ImportMetaRequire:
      return true;
    case ImportSiteKindTag.RequireByTestRunner:
    case ImportSiteKindTag.ImportCall:
    case ImportSiteKindTag.ImportByTestRunner:
    case ImportSiteKindTag.RequireResolve:
    case ImportSiteKindTag.ImportMetaResolve:
    case ImportSiteKindTag.GetBuiltinModule:
    case ImportSiteKindTag.MockModule:
      return false;
  }
}

function hasFactory(hir: Pinned<FileInInArena>, call: ExprId): boolean {
  "use inline";
  const kind = hir.exprs[call].kind;
  if (kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    return hir.calls[call].args.len >= 2;
  }
  return false;
}

/**
 * What the files of a test run load, and which of the loads are calls: those may run when the file that they load has
 * run before, and may run again.
 */
class LoadsOfFiles implements Value {
  constructor(
    readonly targets: Pinned<Vec<Pinned<Vec<FileId>>>>,
    readonly called: Pinned<Vec<[FileId, Pinned<Vec<FileId>>]>>,
    readonly mocked: Pinned<Vec<[FileId, Pinned<Vec<ModuleRef>>]>>,
    readonly importersOfOtherModules: Pinned<HashMap<ModuleRef, Pinned<Vec<FileId>>, typeof OfModuleRef>>,
    readonly callsUnknownModule: Pinned<Vec<FileId>>,
  ) {}

  static collect(input: Pinned<BindInput>, scans: Pinned<Scans>): LoadsOfFiles {
    const files = input.files;
    const each = pinned(new Vec<u32>());
    const loads = new LoadsOfFiles(
      /* targets */ vecOf<Pinned<Vec<u32>>>(madeTimes(files.modules.length, (): Pinned<Vec<u32>> => each.clone())),
      /* called */ new Vec<[u32, Pinned<Vec<u32>>]>(),
      /* mocked */ new Vec<[u32, Pinned<Vec<ModuleRef>>]>(),
      /* importersOfOtherModules */ HashMap.default2(OfModuleRef),
      /* callsUnknownModule */ new Vec<u32>(),
    );
    for (const file of files.codeGraph.compiledFiles) {
      const analysis = filesAnalysis(files, file);
      const scan = scans.of(file);
      const called = pinned(new Vec<u32>());
      const mocked = pinned(new Vec<ModuleRef>());
      const importSites = analysis.importSites;
      const scannedSites = scan.sites.all();
      const count = Math.min(importSites.length, scannedSites.length);
      for (let i = 0; i < count; i++) {
        const site = importSites[i];
        const answer = scannedSites[i];
        let named: Pinned<Vec<ModuleRef>>;
        switch (answer.kind) {
          case ScannedSiteKind.Module: {
            const module = answer.value;
            named = vecOf([module]);
            break;
          }
          case ScannedSiteKind.Candidates: {
            const range = answer.value;
            const spelled = subarray(scan.spellings.room, range[0], range[1]);
            const vec = pinned(new Vec<ModuleRef>());
            vec.reserve(spelled.length);
            for (const item of spelled) vec.push(item.module);
            named = vec;
            break;
          }
          case ScannedSiteKind.AllModules:
            loads.callsUnknownModule.push(file);
            continue;
          case ScannedSiteKind.Unresolved:
          case ScannedSiteKind.Erased:
            continue;
        }
        if (site.kind.kind === ImportSiteKindTag.MockModule) mocked.add(named.all());
        const binds = bindsImporterToModule(site.kind);
        for (const module of named.all()) {
          if (!binds) continue;
          if (module.kind !== ModuleRefKind.File) {
            const fileIds = loads.importersOfOtherModules.getOrInsertWith(module, () => new Vec<u32>());
            fileIds.push(file);
          }
        }
        const moduleRefs = named.all();
        const kind = site.kind;
        switch (kind.kind) {
          case ImportSiteKindTag.MockModule: {
            const call = kind.value;
            const named = pinned(new Vec<u32>());
            for (const moduleRef of moduleRefs) {
              const fileId = moduleRef.kind === ModuleRefKind.File ? moduleRef.value : null;
              if (fileId === null) continue;
              named.push(fileId);
            }
            if (!hasFactory(files.hir(file), call)) {
              called.add(named.all());
              loads.targets.room[file].add(named.all());
            }
            break;
          }
          case ImportSiteKindTag.ImportCall:
          case ImportSiteKindTag.Require:
          case ImportSiteKindTag.ImportMetaRequire:
          case ImportSiteKindTag.ImportByTestRunner:
          case ImportSiteKindTag.RequireByTestRunner: {
            const named = pinned(new Vec<u32>());
            for (const moduleRef of moduleRefs) {
              const fileId = moduleRef.kind === ModuleRefKind.File ? moduleRef.value : null;
              if (fileId === null) continue;
              named.push(fileId);
            }
            called.add(named.all());
            loads.targets.room[file].add(named.all());
            break;
          }
          case ImportSiteKindTag.JsxRuntime:
          case ImportSiteKindTag.JsxPackage:
          case ImportSiteKindTag.Import:
          case ImportSiteKindTag.ExportFrom:
          case ImportSiteKindTag.ExportStar:
          case ImportSiteKindTag.ImportEquals: {
            const list = loads.targets.room[file];
            for (const moduleRef of moduleRefs) {
              const fileId = moduleRef.kind === ModuleRefKind.File ? moduleRef.value : null;
              if (fileId === null) continue;
              list.push(fileId);
            }
            break;
          }
          case ImportSiteKindTag.RequireResolve:
          case ImportSiteKindTag.ImportMetaResolve:
          case ImportSiteKindTag.GetBuiltinModule:
            break;
        }
      }
      if (called.length !== 0) loads.called.push([file, called]);
      if (mocked.length !== 0) loads.mocked.push([file, mocked]);
    }
    return loads;
  }

  findLoaded(pending: Pinned<Vec<FileId>>, isLoaded: Lasting<boolean[]>): Vec<FileId> {
    pending.retain(file => {
      const old = isLoaded[file];
      isLoaded[file] = true;
      return !old;
    });
    let place: usize = 0;
    while (place < pending.length) {
      for (const target of this.targets.room[pending.room[place]].all()) {
        const old = isLoaded[target];
        isLoaded[target] = true;
        if (!old) pending.push(target);
      }
      place++;
    }
    return pending.moved();
  }
}

/**
 * Under `--isolate` each test file runs in a realm of its own. A file is loaded twice in one realm only if code of
 * that realm replaces a module below it, and only by a call or, with preloads, by the test file after them.
 */
function limitReloadableFiles(
  input: Pinned<BindInput>,
  scans: Pinned<Scans>,
  absent: Lasting<ModuleRef[]>,
  importers: Lasting<[FileId, FileId][]>,
  isReloadable: Lasting<boolean[]>,
): void {
  const files = input.files;
  const loads = LoadsOfFiles.collect(input, scans);
  const importersOf = (file: FileId): Lasting<FileId[]> => {
    const first = partitionPoint(importers, 0, importers.length, import_ => fileIdCmp(import_[0], file) < 0);
    const all: Pinned<Vec<FileId>> = new Vec<u32>();
    for (let i = first; i < importers.length; i++) {
      const importer = importers[i];
      if (importer[0] !== file) break;
      all.push(importer[1]);
    }
    return all.all();
  };
  const isReplacedInEveryRealm = (file: FileId): boolean => {
    const path = files.module(file).path.pretty;
    return input.run.isReplacedInText(files.atoms, path);
  };
  const all = files.codeGraph.compiledFiles;
  const replacedEverywhere = pinned(new Vec<u32>());
  for (const item of all) {
    if (!isReplacedInEveryRealm(item)) continue;
    replacedEverywhere.push(item);
  }
  const count = files.modules.length;
  const isLoaded = pinned(vecOf(filled(count, false)));
  const isCalled = pinned(vecOf(filled(count, false)));
  const isAffected = pinned(vecOf(filled(count, false)));
  const isKept = pinned(vecOf(filled(count, false)));
  const kept = pinned(new Vec<u32>());
  for (const testFile of input.run.testFiles.all()) {
    const roots = pinned(new Vec<u32>());
    roots.add(input.run.preloads.all());
    roots.pushAll(testFile);
    const loaded = pinned(loads.findLoaded(roots, isLoaded.all()));
    const isInRealm = (file: FileId): boolean => isLoaded.room[file];
    const pending = pinned(replacedEverywhere.clone());
    for (const module of absent) {
      if (module.kind === ModuleRefKind.External) {
        const importer = module.importer;
        if (isInRealm(importer)) pending.push(importer);
      }
    }
    for (const item of loads.mocked.all()) {
      if (!isInRealm(item[0])) continue;
      const mocked = item[1];
      for (const module of mocked.all()) {
        const moduleRef = module;
        if (moduleRef.kind === ModuleRefKind.File) {
          const file = moduleRef.value;
          pending.push(file);
        } else {
          const found = loads.importersOfOtherModules.get(module);
          const all: Lasting<Pinned<Vec<u32>>[]> = found !== null ? [found] : [];
          for (const part of all) {
            for (const item of part.all()) {
              if (!isInRealm(item)) continue;
              pending.push(item);
            }
          }
        }
      }
    }
    const all = loads.called.all();
    const called = pinned(new Vec<u32>());
    for (const part of all) {
      if (!isInRealm(part[0])) continue;
      for (const item of part[1].all()) called.push(item);
    }
    called.add(input.run.preloads.all());
    if (loads.callsUnknownModule.all().some(x => isInRealm(x))) called.add(loaded.all());
    const affected = pinned(new Vec<u32>());
    let calledFiles: Pinned<Vec<FileId>> = new Vec<u32>();
    if (pending.length !== 0 && called.length !== 0) {
      calledFiles = loads.findLoaded(called, isCalled.all());
      while (pending.length > 0) {
        const file = pending.pop();
        const old = isAffected.room[file];
        isAffected.room[file] = true;
        if (old) continue;
        affected.push(file);
        for (const item of importersOf(file)) {
          if (!isInRealm(item)) continue;
          pending.push(item);
        }
      }
      for (const file of affected.all()) {
        if (isCalled.room[file]) {
          const old = isKept.room[file];
          isKept.room[file] = true;
          if (!old) kept.push(file);
        }
      }
    }
    for (const file of loaded.all()) isLoaded.room[file] = false;
    for (const file of calledFiles.all()) isCalled.room[file] = false;
    for (const file of affected.all()) isAffected.room[file] = false;
  }
  while (kept.length > 0) {
    const file = kept.pop();
    for (const importer of importersOf(file)) {
      const old = isKept.room[importer];
      isKept.room[importer] = true;
      if (!old) kept.push(importer);
    }
  }
  const isKeptAll = isKept.all();
  const count2 = Math.min(isReloadable.length, isKeptAll.length);
  for (let i = 0; i < count2; i++) {
    const isKept = isKeptAll[i];
    isReloadable[i] &&= isKept;
  }
}

/**
 * A reloadable file is one that `bun test` may load again in the same realm: a file that a module mock names, a file
 * other than an entry point that mocks a module, or a file that imports or requires one of those or another mocked
 * module, directly or through other files.
 */
export function findReloadableFiles(
  input: Pinned<BindInput>,
  scans: Pinned<Scans>,
  absent: Lasting<ModuleRef[]>,
  testFilesThatAskLoader: Lasting<FileId[]>,
): Vec<boolean> {
  const files = input.files;
  const isReloadable = pinned(vecOf(filled(files.modules.length, false)));
  if (!input.runnerStartsEntryPoints) return isReloadable.moved();
  const isProgram = (file: FileId): boolean => input.sources.kind(file).kind === SourceKindTag.Program;
  const named = input.mocksAnyModule ? null : findModulesNamedByMocks(input, scans);
  if (named === null) {
    for (const file of files.codeGraph.compiledFiles) {
      if (!isProgram(file)) continue;
      isReloadable.room[file] = true;
    }
    return isReloadable.moved();
  }
  if (named.all.length === 0 && absent.length === 0 && testFilesThatAskLoader.length === 0) return isReloadable.moved();
  const importers = pinned(new Vec<[u32, u32]>());
  const toFollow = pinned(new Vec<u32>());
  const iterator: Pinned<Iter<ModuleRef>> = new Iter<ModuleRef>(named.all.all(), 0);
  for (let module = iterator.next(); module !== null; module = iterator.next()) {
    if (module.kind === ModuleRefKind.File) {
      const file = module.value;
      toFollow.push(file);
    }
  }
  const entryPoints = pinned(new Vec<u32>());
  entryPoints.add(input.run.preloads.all());
  entryPoints.add(input.run.testFiles.all());
  for (const file of files.codeGraph.compiledFiles) {
    const importSites = filesAnalysis(files, file).importSites;
    let left = importSites;
    let found: boolean = false;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const kind = left2[0].kind;
      if (kind.kind === ImportSiteKindTag.MockModule) {
        found = true;
        break;
      }
    }
    if (found && !entryPoints.all().includes(file)) toFollow.push(file);
    const scannedSites = scans.of(file).sites.all();
    const count = Math.min(importSites.length, scannedSites.length);
    for (let i = 0; i < count; i++) {
      const site = importSites[i];
      const answer = scannedSites[i];
      if (answer.kind !== ScannedSiteKind.Module) continue;
      const target = answer.value;
      if (!bindsImporterToModule(site.kind)) continue;
      if (target.kind === ModuleRefKind.File) {
        const target2 = target.value;
        importers.push([target2, file]);
      } else {
        if (named.has(target) || absent.some(other => equalsModuleRef(other, target))) toFollow.push(file);
      }
    }
  }
  sharedSortUnstable2<u32, u32>(importers.all(), u32Cmp, u32Cmp);
  importers.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
  const isImported = (file: FileId): boolean => {
    const first = partitionPoint(importers.room, 0, importers.length, import_ => fileIdCmp(import_[0], file) < 0);
    return first < importers.length && importers.room[first][0] === file;
  };
  for (const item of testFilesThatAskLoader) {
    if (isImported(item)) continue;
    toFollow.push(item);
  }
  while (toFollow.length > 0) {
    const file = toFollow.pop();
    const old = isReloadable.room[file];
    isReloadable.room[file] = true;
    if (old) continue;
    const first = partitionPoint(importers.room, 0, importers.length, import_ => fileIdCmp(import_[0], file) < 0);
    for (let i = first; i < importers.length; i++) {
      const importer = importers.room[i];
      if (importer[0] !== file) break;
      toFollow.push(importer[1]);
    }
  }
  if (input.runsInSeveralRealms && !input.entryPointsRunAgain)
    limitReloadableFiles(input, scans, absent, importers.all(), isReloadable.all());
  return isReloadable.moved();
}

export function isAnyModuleMocked(input: Pinned<BindInput>): boolean {
  const mocksModules = (file: FileId): boolean => {
    return filesAnalysis(input.files, file).importSites.some(x => {
      return x.kind.kind === ImportSiteKindTag.MockModule;
    });
  };
  return input.files.codeGraph.compiledFiles.some(x => mocksModules(x));
}

export function findTestFilesThatAskLoader(input: Pinned<BindInput>, scans: Pinned<Scans>, runAgain2: Pinned<Vec<ModuleRef>>): Vec<FileId> {
  const asking = pinned(new Vec<u32>());
  for (const file of input.run.testFiles.all()) {
    const scan = scans.find(file);
    if (scan === null) continue;
    if (
      filesAnalysis(input.files, file).importSites.some(x => {
        return x.kind.kind === ImportSiteKindTag.MockModule;
      })
    ) {
      continue;
    }
    const kind = scan.interop.kind;
    if (kind === ModuleKind.CommonJs) runAgain2.push({ kind: ModuleRefKind.File, value: file });
    else if (kind === ModuleKind.SourceText && scan.leftToLoader.length !== 0) asking.push(file);
  }
  sharedSortUnstable<FileId>(asking.all(), u32Cmp);
  return asking.moved();
}

/**
 * The CommonJS files that `bun test` may evict with a mocked module: the files that a mock names, and those that import
 * or require one of them or an absent module that a mock names, directly or through other files. The requirer of a mocked
 * built-in module stays loaded.
 */
export function findReloadableCommonjsFiles(
  input: Pinned<BindInput>,
  scans: Pinned<Scans>,
  absent: Lasting<ModuleRef[]>,
  isReloadable: Lasting<boolean[]>,
): Vec<FileId> {
  const files = input.files;
  const isStarted = pinned(vecOf(filled(files.modules.length, false)));
  for (const entryPoint of input.sources.getEntryPoints()) {
    isStarted.room[entryPoint.file] = entryPoint.kind !== EntryPointKind.LoadedByTestRunner;
  }
  const entryPoints = files.codeGraph.entryPoints;
  for (let i = input.writtenEntryPointCount; i < entryPoints.length; i++) {
    const file = entryPoints[i];
    isStarted.room[file] = false;
  }
  const all = input.run.preloads.all();
  const inputAll = input.run.testFiles.all();
  for (const file of all) isStarted.room[file] = true;
  for (const file of inputAll) isStarted.room[file] = true;
  const isMarked = (file: FileId): boolean =>
    isReloadable[file] &&
    !isStarted.room[file] &&
    scans.of(file).interop.kind === ModuleKind.CommonJs &&
    input.sources.kind(file).kind === SourceKindTag.Program;
  const marked = pinned(vecOf(files.codeGraph.compiledFiles.slice()));
  marked.retain(given => isMarked(given));
  sharedSortUnstable<FileId>(marked.all(), u32Cmp);
  const named = input.mocksAnyModule ? null : findModulesNamedByMocks(input, scans);
  if (!(named !== null && marked.length !== 0)) return marked.moved();
  const importers = pinned(new Vec<[u32, u32]>());
  const toFollow = pinned(new Vec<u32>());
  const iterator: Pinned<Iter<ModuleRef>> = new Iter<ModuleRef>(named.all.all(), 0);
  for (let module = iterator.next(); module !== null; module = iterator.next()) {
    if (module.kind === ModuleRefKind.File) {
      const file = module.value;
      toFollow.push(file);
    }
  }
  for (const file of files.codeGraph.compiledFiles) {
    const importSites = filesAnalysis(files, file).importSites;
    let left = importSites;
    let found: boolean = false;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const kind = left2[0].kind;
      if (kind.kind === ImportSiteKindTag.MockModule) {
        found = true;
        break;
      }
    }
    if (found) toFollow.push(file);
    const isEsModule = scans.of(file).interop.kind === ModuleKind.SourceText;
    const scannedSites = scans.of(file).sites.all();
    const count = Math.min(importSites.length, scannedSites.length);
    for (let i = 0; i < count; i++) {
      const site = importSites[i];
      const answer = scannedSites[i];
      if (answer.kind !== ScannedSiteKind.Module) continue;
      const target = answer.value;
      if (bindsImporterToModule(site.kind)) {
        if (target.kind === ModuleRefKind.File) {
          const target2 = target.value;
          importers.push([target2, file]);
        } else {
          let some = absent.some(other => equalsModuleRef(other, target));
          if (!some) {
            some = isEsModule;
            if (some) {
              some = named.has(target);
            }
          }
          if (some) toFollow.push(file);
        }
      }
    }
  }
  sharedSortUnstable2<u32, u32>(importers.all(), u32Cmp, u32Cmp);
  importers.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
  const isEvicted = pinned(vecOf(filled(files.modules.length, false)));
  while (toFollow.length > 0) {
    const file = toFollow.pop();
    const old = isEvicted.room[file];
    isEvicted.room[file] = true;
    if (old) continue;
    const first = partitionPoint(importers.room, 0, importers.length, import_ => fileIdCmp(import_[0], file) < 0);
    for (let i = first; i < importers.length; i++) {
      const importer = importers.room[i];
      if (importer[0] !== file) break;
      toFollow.push(importer[1]);
    }
  }
  marked.retain(file => isEvicted.room[file]);
  return marked.moved();
}

export function fillPlanOfReloads(
  input: Pinned<BindInput>,
  scans: Pinned<Scans>,
  isReloadable: Pinned<Vec<boolean>>,
  reloadableCommonjsFiles: Lasting<FileId[]>,
  plan: Pinned<Plan>,
): void {
  const isReloadableCommonjs = pinned(vecOf(filled(input.files.modules.length, false)));
  for (const file of reloadableCommonjsFiles) isReloadableCommonjs.room[file] = true;
  plan.testRun.isReloadable.become(isReloadable);
  const planIsReloadable = plan.testRun.isReloadable;
  const countOfKind = (kind: ModuleKind): usize => {
    const all = input.files.codeGraph.compiledFiles;
    let count = 0;
    for (const item of all) {
      if (!planIsReloadable.room[item]) continue;
      if (scans.of(item).interop.kind !== kind) continue;
      count++;
    }
    return count;
  };
  sayReloadableFiles(countOfKind(ModuleKind.SourceText), countOfKind(ModuleKind.CommonJs), input.files.codeGraph.compiledFiles.length);
}

export function findFilesThatLeave(input: Pinned<BindInput>, scans: Pinned<Scans>): Vec<ModuleRef> {
  const loads = input.run.loads;
  if (!input.runnerStartsEntryPoints || (input.anyModuleLoadsAgain && loads.isAnyFileTakenOut)) return new Vec<ModuleRef>();
  const importers = pinned(findImportersByStatements(input, scans));
  const toFollow = pinned(new Vec<u32>());
  toFollow.add(loads.filesTakenOut.all());
  toFollow.add(loads.filesChangedOnDisk.all());
  if (toFollow.length === 0) return new Vec<ModuleRef>();
  sharedSortUnstable2<u32, u32>(importers.all(), u32Cmp, u32Cmp);
  importers.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
  const forms = pinned(findForms(input, scans));
  const leaves = pinned(vecOf(filled(input.files.modules.length, false)));
  while (toFollow.length > 0) {
    const file = toFollow.pop();
    const old = leaves.room[file];
    leaves.room[file] = true;
    if (old) continue;
    const path = input.sources.publicPath(file);
    const first = partitionPoint(forms.room, 0, forms.length, form => orderOfBytes(form[0], path) < 0);
    for (let i = first; i < forms.length; i++) {
      const form = forms.room[i];
      if (!isSame(form[0], path)) break;
      toFollow.push(form[1]);
    }
    const first2 = partitionPoint(importers.room, 0, importers.length, import_ => fileIdCmp(import_[0], file) < 0);
    for (let i = first2; i < importers.length; i++) {
      const importer = importers.room[i];
      if (importer[0] !== file) break;
      toFollow.push(importer[1]);
    }
  }
  const end = leaves.length;
  const vec = pinned(new Vec<ModuleRef>());
  for (let item = 0; item < end; item++) {
    if (!leaves.room[item]) continue;
    vec.push({ kind: ModuleRefKind.File, value: item });
  }
  return vec.moved();
}

export function fillPlanOfLoads(input: Pinned<BindInput>, leaving: Lasting<ModuleRef[]>, plan: Pinned<Plan>): void {
  if (!input.runnerStartsEntryPoints) return;
  const fileCount = input.files.modules.length;
  const mayBeEvicted = pinned(vecOf(filled(fileCount, false)));
  for (const module of leaving) {
    if (module.kind === ModuleRefKind.File) {
      const file = module.value;
      mayBeEvicted.room[file] = true;
    }
  }
  const isChangedOnDiskByRun = pinned(vecOf(filled(fileCount, false)));
  for (const file of input.run.loads.filesChangedOnDisk.all()) {
    isChangedOnDiskByRun.room[file] = input.sources.kind(file).kind === SourceKindTag.Program;
  }
  plan.testRun.mayBeEvicted.become(mayBeEvicted);
}

function findMockedImportCycles(input: Pinned<BindInput>, scans: Pinned<Scans>, mocked: Pinned<MockedModules>): Vec<ModuleRef> {
  const each = pinned(new Vec<u32>());
  const imports = pinned(vecOf(madeTimes(input.files.modules.length, (): Pinned<Vec<u32>> => each.clone())));
  const all = findImportersByStatements(input, scans).all();
  for (const [named, importer] of all) imports.room[importer].push(named);
  const [componentOf, components]: [Pinned<Vec<u32>>, Pinned<Vec<Pinned<Vec<usize>>>>] = stronglyConnectedComponents(imports.all());
  const hasMockedFile = pinned(vecOf(filled(components.length, false)));
  const iterator = mocked.iter();
  for (let module = iterator.next(); module !== null; module = iterator.next()) {
    if (module.kind === ModuleRefKind.File) {
      const file = module.value;
      hasMockedFile.room[componentOf.room[file]] = true;
    }
  }
  const componentsAll = components.all();
  const hasMockedFileAll = hasMockedFile.all();
  const count = Math.min(componentsAll.length, hasMockedFileAll.length);
  const vec = pinned(new Vec<ModuleRef>());
  for (let i = 0; i < count; i++) {
    const files = componentsAll[i];
    const hasMockedFile = hasMockedFileAll[i];
    if (!(hasMockedFile && files.length > 1)) continue;
    for (const file of files.all()) vec.push({ kind: ModuleRefKind.File, value: file >>> 0 });
  }
  return vec.moved();
}

export class NamedByCopies implements Value {
  constructor(
    readonly isEveryFile: boolean,
    readonly isNamed: Pinned<Vec<boolean>>,
  ) {}

  static default(): NamedByCopies {
    return new NamedByCopies(false, new Vec<boolean>());
  }

  contains(module: ModuleRef): boolean {
    "use inline";
    return this.isEveryFile || isMarked(this.isNamed.all(), module);
  }
}

export function fillPlanOfCopies(
  input: Pinned<BindInput>,
  scans: Pinned<Scans>,
  modules: Pinned<ModuleSet>,
  evicted: EvictedModules,
  mocked: Pinned<MockedModules>,
  plan: Pinned<Plan>,
): void {
  if (!input.runnerStartsEntryPoints || evicted.isEveryModule) return;
  const isAnyModuleMocked = mocked.isEveryModule || mocked.iter().next() !== null;
  const copiedUnderQueries = mappedList<u32, ModuleRef>(input.run.loads.filesCopiedUnderQueries.all(), item => ({
    kind: ModuleRefKind.File,
    value: item,
  }));
  if (evicted.getModules().length === 0 && !isAnyModuleMocked && copiedUnderQueries.length === 0) return;
  const isCodeChanged = input.run.loads.filesChangedOnDisk.all().some(x => input.sources.kind(x).kind !== SourceKindTag.Data);
  let isEveryFile: boolean = isCodeChanged || mocked.isEveryModule;
  isEveryFile ||= evicted.getModules().length !== 0;
  const named = pinned(new Vec<ModuleRef>());
  const askedOfTestRunner = pinned(new Vec<ModuleRef>());
  for (const file of modules.compiledFiles.all()) {
    if (!isAnyModuleMocked) continue;
    const scan = scans.find(file);
    if (scan === null) continue;
    const importSites = filesAnalysis(input.files, file).importSites;
    const scannedSites = scan.sites.all();
    const count = Math.min(importSites.length, scannedSites.length);
    for (let i = 0; i < count; i++) {
      const site = importSites[i];
      const answer = scannedSites[i];
      const kind = site.kind;
      const isAsked = kind.kind === ImportSiteKindTag.ImportByTestRunner || kind.kind === ImportSiteKindTag.RequireByTestRunner;
      if (isAsked) {
        switch (answer.kind) {
          case ScannedSiteKind.Module: {
            const module = answer.value;
            askedOfTestRunner.push(module);
            break;
          }
          case ScannedSiteKind.Candidates: {
            const range = answer.value;
            const spelled = subarray(scan.spellings.room, range[0], range[1]);
            for (const item of spelled) askedOfTestRunner.push(item.module);
            break;
          }
          case ScannedSiteKind.AllModules:
            isEveryFile = true;
            break;
          case ScannedSiteKind.Unresolved:
          case ScannedSiteKind.Erased:
            break;
        }
      }
    }
  }
  const inCycles = isEveryFile || !isAnyModuleMocked ? pinned(new Vec<ModuleRef>()) : pinned(findMockedImportCycles(input, scans, mocked));
  const evictedModules = evicted.getModules();
  const iterator = mocked.iter();
  const moduleRefs = copiedUnderQueries.all();
  const inCyclesModuleRefs = inCycles.all();
  const askedOfTestRunnerModuleRefs = askedOfTestRunner.all();
  const vec = pinned(new Vec<ModuleRef>());
  for (const evictedModule of evictedModules) vec.push(evictedModule);
  for (let module = iterator.next(); module !== null; module = iterator.next()) vec.push(module);
  for (const moduleRef of moduleRefs) vec.push(moduleRef);
  for (const inCyclesModuleRef of inCyclesModuleRefs) vec.push(inCyclesModuleRef);
  for (const askedOfTestRunnerModuleRef of askedOfTestRunnerModuleRefs) vec.push(askedOfTestRunnerModuleRef);
  for (const module of vec.all()) {
    if (module.kind !== ModuleRefKind.File) continue;
    const file = module.value;
    const scan = scans.find(file);
    if (scan === null) continue;
    for (const answer of scan.sites.all()) {
      switch (answer.kind) {
        case ScannedSiteKind.Module: {
          const module = answer.value;
          named.push(module);
          break;
        }
        case ScannedSiteKind.Candidates: {
          const range = answer.value;
          const spelled = subarray(scan.spellings.room, range[0], range[1]);
          for (const item of spelled) named.push(item.module);
          break;
        }
        case ScannedSiteKind.AllModules:
          isEveryFile = true;
          break;
        case ScannedSiteKind.Unresolved:
        case ScannedSiteKind.Erased:
          break;
      }
    }
  }
  if (isAnyModuleMocked) {
    const isManualMock = (file: FileId): boolean => contains(input.files.module(file).path.pretty, letters("/__mocks__/"));
    for (const compiledFile of modules.compiledFiles.all()) {
      if (!isManualMock(compiledFile)) continue;
      named.push({ kind: ModuleRefKind.File, value: compiledFile });
    }
  }
  const isNamed = pinned(vecOf(filled(input.files.modules.length, false)));
  const libraryModules = pinned(new Vec<RuntimeModule>());
  while (named.length > 0) {
    const module = named.pop();
    let file: FileId;
    switch (module.kind) {
      case ModuleRefKind.File:
        file = module.value;
        break;
      case ModuleRefKind.Runtime: {
        const module2 = module.value;
        libraryModules.push(module2);
        continue;
      }
      case ModuleRefKind.Inner:
      case ModuleRefKind.Facade:
      case ModuleRefKind.Check:
      case ModuleRefKind.External:
        continue;
    }
    const old = isNamed.room[file];
    isNamed.room[file] = true;
    if (old) continue;
    let forms: Lasting<[FileId, FileId][]>;
    if (module.kind === ModuleRefKind.File) {
      const file = module.value;
      const start = partitionPoint(modules.forms.room, 0, modules.forms.length, entry => fileIdCmp(entry[0], file) < 0);
      const count = partitionPoint(modules.forms.room, start, modules.forms.length, entry => entry[0] === file);
      forms = subarray(modules.forms.room, start, start + count);
    } else {
      forms = [];
    }
    for (const form of forms) named.push({ kind: ModuleRefKind.File, value: form[1] });
    const scan = scans.find(file);
    if (scan === null) continue;
    const importSites = filesAnalysis(input.files, file).importSites;
    const scannedSites = scan.sites.all();
    const count = Math.min(importSites.length, scannedSites.length);
    for (let i = 0; i < count; i++) {
      const site = importSites[i];
      const answer = scannedSites[i];
      const kind = site.kind;
      const handsOn = kind.kind === ImportSiteKindTag.ExportFrom || kind.kind === ImportSiteKindTag.ExportStar;
      if (handsOn && answer.kind === ScannedSiteKind.Module) {
        const source = answer.value;
        named.push(source);
      }
    }
  }
  sharedSortUnstableByKey<RuntimeModule, u32>(libraryModules.all(), module => runtimeModuleRegistryId(module), u32Cmp);
  libraryModules.dedup((x, y) => x === y);
  for (const module of libraryModules.all()) plan.exposeRuntimeModule(module);
  plan.namedByCopies = new NamedByCopies(isEveryFile, isNamed);
}
