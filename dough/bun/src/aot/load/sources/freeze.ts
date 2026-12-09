"use on demand";
"use among threads";
import { concat, stripPrefixBytes } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, kept, startsWithText } from "../../../../rust/bytes.ts";
import { orderOf, unreachable } from "../../../../rust/core.ts";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { Vec, mappedList, only, pinned, searchBy, vecOf } from "../../../../rust/vec.ts";
import { letters, subarray, u64 } from "dough";
import { DiagnosticBuffer } from "../../diagnostics.ts";
import { InternalError, ThrownInternalError } from "../../diagnostics/shared.ts";
import { loaderByName } from "../../module-keys.ts";
import type { Options, PathOptions } from "../../options.ts";
import { forEachMut } from "../../ir/parallel.ts";
import { FoundBecause, type FoundEntryPoint } from "../contents/entry-points.ts";
import { BY_NAME } from "../loaders.ts";
import {
  FileMaps,
  PathContext,
  PathInput,
  checkUniquePublicPathsOf,
  collectEntryPointPaths,
  computeNameOfModuleHeldInPart,
  computeNameOfThirdPartyFile,
  computePublicPath,
  computeRelativePath,
  countLevelsAbove,
  findFolderNamedAsParentIsSpelled,
  isLinkable,
} from "../module-paths.ts";
import { type PerProject2, ProjectId } from "../project.ts";
import {
  EntryPoint,
  EntryPointKind,
  type ModulePaths,
  type ParsedSource,
  SourceEntry,
  type SourceKind,
  SourceKindTag,
  Sources,
  parsedSource,
  parsedSourceIn,
} from "../sources.ts";
import type { Manifest } from "../../../builtin-sources/index.ts";
import {
  type RuntimeModule,
  runtimeModuleCmp,
  runtimeModuleFromRegistryId,
  runtimeModuleRegistryId,
} from "../../../codegen/aot-builtin-ids.ts";
import { Stage } from "../../../codegen/aot-schema-interface.ts";
import { entryPointKindAndFileIdCmpOrd2, u32Cmp } from "../../../common/answers.ts";
import { OfBytes4 } from "../../../common/manuals.ts";
import { type Cow, CowKind, cowDeref2 } from "../../../model/alloc/borrow.ts";
import "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { toNative } from "../../../sema/driver/host.ts";
import { ImportSiteKindTag } from "../../../sema/import-sites.ts";
import { type FileId, type Files, OfFileId } from "../../../sema/program.ts";
import { CodeAnswerKind, type CodeView, ComputedTargetsKind, FilesAsCodeView, filesCompiled } from "../../../sema/program/code-graph.ts";
import { sharedSortUnstable, sharedSortUnstableByKey } from "../../../sema/util.ts";

export class FreezeInput implements Value {
  constructor(
    readonly project: ProjectId,
    readonly files: Files,
    public options: Pinned<Options>,
    readonly manifest: Pinned<Manifest>,
    readonly hostLoadedModules: Lasting<RuntimeModule[]>,
    readonly foundEntryPoints: Lasting<Pinned<FoundEntryPoint>[]>,
    public levelsAboveRoot: usize | null,
  ) {}
}

export class FrozenSources implements Value {
  constructor(
    readonly sources: Pinned<Sources>,
    readonly diagnostics: Pinned<DiagnosticBuffer>,
  ) {}
}

const FILES_FROZEN_IN_A_RUN: usize = 64;

function withNamesOfFoundEntryPoints(
  paths: PathOptions,
  foundEntryPoints: Lasting<Pinned<FoundEntryPoint>[]>,
): Cow<PathOptions, PathOptions> {
  if (foundEntryPoints.length === 0) return { kind: CowKind.Borrowed, value: paths };
  const paths2 = paths.clone();
  for (const foundEntryPoint of foundEntryPoints) paths2.entryPointNames.push(foundEntryPoint.name.clone());
  return { kind: CowKind.Owned, value: paths2 };
}

function findLevelAboveRoot(code: CodeView, rootDirectory: Bytes, file: FileId): usize | null {
  const source = parsedSourceIn(code, file);
  if (source === null) return null;
  const kind = source.kind;
  const isOfProgram = (kind.kind === SourceKindTag.Program || kind.kind === SourceKindTag.Data) && source.pluginModule === null;
  const withQuery = source.fileWithQuery;
  const fileName = withQuery !== null ? withQuery.file : code.fileName(file);
  const nativePath = toNative(fileName);
  const belowRoot = stripPrefixBytes(nativePath, rootDirectory);
  if (!isOfProgram || (belowRoot !== null && startsWithText(belowRoot, "/"))) return null;
  const relativePath = computeRelativePath(rootDirectory, nativePath);
  if (relativePath === null) return null;
  return countLevelsAbove(relativePath.bytes());
}

export function countLevelsAboveRoot(code: CodeView, paths: PathOptions): usize {
  const levelOf2 = (given: FileId): usize | null => findLevelAboveRoot(code, paths.rootDirectory.bytes(), given);
  const all = code.compiledFiles();
  const bufs = paths.entryPointNames.all();
  let best: usize | null = null;
  let top: usize | null = null;
  for (const item of all) {
    const level = levelOf2(item);
    if (level === null) continue;
    if (top === null || orderOf(level, top) >= 0) {
      best = level;
      top = level;
    }
  }
  for (const buf of bufs) {
    const levelsAbove = countLevelsAbove(buf.bytes());
    if (top === null || orderOf(levelsAbove, top) >= 0) {
      best = levelsAbove;
      top = levelsAbove;
    }
  }
  if (best === null || (best !== null && best === 0)) return 0;
  return best + 1;
}

export function freezeSources(input: Pinned<FreezeInput>, inParallel: (a: usize, b: (a: usize) => void) => void): FrozenSources {
  const files = input.files;
  const fileCount = files.modules.length;
  const runsInPlace = input.options.aot.runsInPlace;
  const paths = withNamesOfFoundEntryPoints(input.options.paths, input.foundEntryPoints);
  const paths2 = cowDeref2<PathOptions>(paths);
  const levelsAboveRoot =
    input.project === ProjectId.Application && !runsInPlace
      ? (input.levelsAboveRoot ?? countLevelsAboveRoot(new FilesAsCodeView(files), paths2))
      : 0;
  const entryPointPaths = collectEntryPointPaths(runsInPlace, paths2, levelsAboveRoot);
  const maps = FileMaps.collect(files, entryPointPaths);
  const context = pinned(new PathContext(runsInPlace, paths2, levelsAboveRoot, input.options.load.loaders.all(), input.manifest, maps));
  const runs = pinned(new Vec<[[usize, usize], Pinned<FrozenRun> | ThrownInternalError | null]>());
  for (let i = 0; i < fileCount; i += FILES_FROZEN_IN_A_RUN) runs.push([[i, Math.min(fileCount, i + FILES_FROZEN_IN_A_RUN)], null]);
  forEachMut<[[usize, usize], Pinned<FrozenRun> | ThrownInternalError | null]>(runs.all(), inParallel, given => {
    const run = FrozenRun.default();
    const [from, end]: [usize, usize] = given.value[0];
    let result: true | ThrownInternalError;
    try {
      for (let i = from; i < end; i++) {
        const file = i >>> 0;
        freezeFile(input, context, file, run);
      }
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownInternalError)) throw e;
      result = e;
    }
    let frozenRun: Pinned<FrozenRun> | ThrownInternalError;
    try {
      if (result instanceof ThrownInternalError) throw result;
      frozenRun = run;
    } catch (e) {
      if (!(e instanceof ThrownInternalError)) throw e;
      frozenRun = e;
    }
    given.value = [given.value[0], frozenRun];
  });
  const all = FrozenRun.default();
  all.entries.reserve(fileCount);
  const frozenRuns = runs.all();
  for (const [, frozen] of frozenRuns) {
    const result = frozen!;
    if (result instanceof ThrownInternalError) throw result;
    all.append(result);
  }
  const modules = all.runtimeModuleFiles;
  sharedSortUnstableByKey<[RuntimeModule, FileId], u32>(modules.all(), entry => runtimeModuleRegistryId(entry[0]), u32Cmp);
  const entryPoints = pinned(collectEntryPoints(input, all.entries.all()));
  const entries = all.entries;
  const projectRoot = kept(input.options.load.projectRoot.bytes());
  const rootOfExecutable = !runsInPlace ? kept(paths2.modulePrefix.bytes()) : null;
  const runtimeModuleFiles = all.runtimeModuleFiles;
  const entryPointsFoundByComputedNames = pinned(findEntryPointsFoundByComputedNames(input));
  const hidesSourcePaths = input.options.aot.hidesNames();
  const holdsSourcePaths = only(false);
  const sources = pinned(
    new Sources(
      entries.moved(),
      projectRoot,
      rootOfExecutable,
      levelsAboveRoot,
      entryPoints.moved(),
      runtimeModuleFiles.moved(),
      entryPointsFoundByComputedNames.moved(),
      hidesSourcePaths,
      holdsSourcePaths,
    ),
  );
  const linkableFiles = (): Lasting<FileId[]> => {
    const vec: Pinned<Vec<FileId>> = new Vec<u32>();
    for (let i = 0; i < fileCount; i++) {
      const file = i >>> 0;
      if (!isLinkable(files, file)) continue;
      vec.push(file);
    }
    return vec.all();
  };
  let paths3 = mappedList<u32, Bytes>(linkableFiles(), item => sources.publicPath(item)).all();
  const seen = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
  let found: boolean = true;
  for (;;) {
    const left = paths3;
    if (left.length === 0) break;
    paths3 = subarray(left, 1);
    const path = left[0];
    if (!seen.insert(path)) {
      found = false;
      break;
    }
  }
  if (!found) {
    const paths = (): Lasting<[FileId, ModulePaths][]> => {
      const left = linkableFiles();
      return mappedList<u32, [u32, ModulePaths]>(left, item => [item, sources.modulePaths(item)]).all();
    };
    const diagnostic = findFolderNamedAsParentIsSpelled(paths());
    if (diagnostic !== null) {
      all.diagnostics.push(diagnostic);
    } else {
      const left = paths();
      checkUniquePublicPathsOf(vecOf(left.slice()));
    }
  }
  const fixed = input.levelsAboveRoot;
  if (fixed !== null) {
    const levelOf2 = (file: FileId): usize | null => findLevelAboveRoot(new FilesAsCodeView(files), paths2.rootDirectory.bytes(), file);
    const liesTooHigh = (file: FileId): boolean => {
      const level = levelOf2(file);
      return level !== null && level >= Math.max(fixed, 1);
    };
    const file = files.codeGraph.compiledFiles.find(item => liesTooHigh(item)) ?? null;
    if (file !== null)
      throw new ThrownInternalError(
        createLoadError(letters("the folders of the executable end below this file: "), files.module(file).path.pretty),
      );
  }
  return new FrozenSources(sources, all.diagnostics);
}

export function checkUniquePathsAcrossProjects(projects: PerProject2<[Files, Pinned<Sources>]>): void {
  const projects2 = projects.application;
  const projects3 = projects.runtime;
  const [files, sources] = projects2;
  const all = files.codeGraph.compiledFiles;
  const [files2, sources2] = projects3;
  const compiledFiles = files2.codeGraph.compiledFiles;
  const vec = pinned(new Vec<Bytes>());
  for (const item of all) vec.push(sources.publicPath(item));
  for (const compiledFile of compiledFiles) vec.push(sources2.publicPath(compiledFile));
  let paths = vec.all();
  const seen = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
  let found: boolean = true;
  for (;;) {
    const left = paths;
    if (left.length === 0) break;
    paths = subarray(left, 1);
    const path = left[0];
    if (!seen.insert(path)) {
      found = false;
      break;
    }
  }
  if (found) return;
  const [files3, sources3] = projects2;
  const compiledFiles2 = files3.codeGraph.compiledFiles;
  const [files4, sources4] = projects3;
  const compiledFiles3 = files4.codeGraph.compiledFiles;
  const modules = pinned(new Vec<[u32, ModulePaths]>());
  for (const item of compiledFiles2) modules.push([item, sources3.modulePaths(item)]);
  for (const item of compiledFiles3) modules.push([item, sources4.modulePaths(item)]);
  checkUniquePublicPathsOf(modules);
}

function createLoadError(message: Bytes, fileName: Bytes): Pinned<InternalError> {
  return new InternalError(Stage.Load, concat(message, toNative(fileName)));
}

function runtimeModuleOf(kind: SourceKind): RuntimeModule | null {
  "use inline";
  if (kind.kind === SourceKindTag.RuntimeModule) return kind.value;
  return null;
}

class FrozenRun implements Value {
  constructor(
    readonly entries: Inline<Pinned<Vec<Pinned<SourceEntry>>>>,
    readonly diagnostics: Inline<Pinned<DiagnosticBuffer>>,
    readonly runtimeModuleFiles: Inline<Pinned<Vec<[RuntimeModule, FileId]>>>,
    readonly webAssemblyFiles: Inline<Pinned<Vec<FileId>>>,
  ) {}

  static default(): Pinned<FrozenRun> {
    "use inline";
    return new FrozenRun(
      /* entries */ new Vec<Pinned<SourceEntry>>(),
      /* diagnostics */ DiagnosticBuffer.default().moved(),
      new Vec<[RuntimeModule, u32]>(),
      /* webAssemblyFiles */ new Vec<u32>(),
    );
  }

  append(this: Pinned<FrozenRun>, following: Pinned<FrozenRun>): void {
    this.entries.add(following.entries.all());
    following.entries.length = 0;
    this.diagnostics.append(following.diagnostics);
    this.runtimeModuleFiles.add(following.runtimeModuleFiles.all());
    following.runtimeModuleFiles.length = 0;
    this.webAssemblyFiles.add(following.webAssemblyFiles.all());
    following.webAssemblyFiles.length = 0;
  }

  addCompiledFile(this: Pinned<FrozenRun>, file: FileId, payload: ParsedSource): void {
    const module = runtimeModuleOf(payload.kind);
    if (module !== null) this.runtimeModuleFiles.push([module, file]);
    if (payload.webAssembly !== null) this.webAssemblyFiles.push(file);
    for (const diagnostic of payload.diagnostics.all()) {
      const diagnostic2 = diagnostic.clone().intoDiagnostic(file);
      this.diagnostics.push(diagnostic2);
    }
  }
}

function freezeFile(input: Pinned<FreezeInput>, context: Pinned<PathContext>, file: FileId, run: Pinned<FrozenRun>): void {
  const files = input.files;
  const module = files.module(file);
  const compiled = filesCompiled(files, file);
  const payload = parsedSource(files, file);
  if (compiled !== null && payload === null) throw new ThrownInternalError(createLoadError(letters("no payload for "), module.path.pretty));
  const kind: SourceKind = payload !== null ? payload.kind : { kind: SourceKindTag.TypesOnly };
  const loader = payload !== null ? payload.loader : loaderByName(module.path.pretty);
  const pluginModule = payload !== null ? payload.pluginModule : null;
  const withQuery = payload !== null ? payload.fileWithQuery : null;
  const fileName = withQuery !== null ? withQuery.file : module.path.pretty;
  const query = withQuery !== null ? withQuery.query : NOTHING;
  const publicPath = computePublicPath(
    context,
    new PathInput(
      file,
      kind,
      pluginModule,
      fileName,
      query,
      module.path.text,
      compiled !== null ? compiled.loader : BY_NAME,
      isLinkable(files, file),
      /* isDefaultLibrary */ module.isLib,
    ),
  );
  let bytess: [Bytes, Lasting<(Bytes | null)[]>];
  matched: {
    arm: {
      switch (kind.kind) {
        case SourceKindTag.Program:
        case SourceKindTag.Data:
        case SourceKindTag.TypesOnly:
          if (pluginModule === null) {
            bytess = [kept(toNative(fileName)), only(null)];
            break matched;
          }
          if (pluginModule !== null) break arm;
          unreachable();
        case SourceKindTag.RuntimeModule:
        case SourceKindTag.RuntimeFunctions:
          if (pluginModule !== null || pluginModule === null) break arm;
          unreachable();
      }
      unreachable();
    }
    const shown =
      computeNameOfThirdPartyFile(context.manifest, kind) ?? computeNameOfModuleHeldInPart(context.manifest, kind) ?? kept(publicPath);
    bytess = [kept(publicPath), only(shown)];
  }
  const diagnosticPath = bytess[0];
  const displayPath: Lasting<(Bytes | null)[]> = only(bytess[1][0]);
  if (compiled !== null && payload !== null) run.addCompiledFile(file, payload);
  run.entries.push(
    new SourceEntry(
      kind,
      loader,
      payload !== null ? u64(payload.byteCount) : 0n,
      context.maps.isSecondForm(file, module.path.text),
      publicPath,
      displayPath[0],
      diagnosticPath,
    ),
  );
}

function findEntryPointsFoundByComputedNames(input: Pinned<FreezeInput>): Vec<FileId> {
  if (input.project !== ProjectId.Application) return new Vec<u32>();
  const entryPoints = input.files.codeGraph.entryPoints;
  const writtenCount = Math.max(entryPoints.length - input.foundEntryPoints.length, 0);
  const all = input.foundEntryPoints;
  const count = Math.min(entryPoints.length - writtenCount, all.length);
  const vec = pinned(new Vec<u32>());
  for (let i = 0; i < count; i++) {
    const entryPoint = entryPoints[writtenCount + i];
    const found = all[i];
    const because = found.because;
    if (!(
      because === FoundBecause.NamedByData ||
      because === FoundBecause.MayStartWorker ||
      because === FoundBecause.PassedForParameter ||
      because === FoundBecause.WrittenInArm
    ))
      continue;
    vec.push(entryPoint);
  }
  return vec.moved();
}

function collectEntryPoints(input: Pinned<FreezeInput>, entries: Lasting<Pinned<SourceEntry>[]>): Vec<EntryPoint> {
  const files = input.files;
  if (input.project === ProjectId.Application) {
    const namedFiles = pinned(HashSet.default2<FileId, typeof OfFileId>(OfFileId));
    const all = files.codeGraph.entryPoints;
    const entryPoints = pinned(new Vec<EntryPoint>());
    for (let item = 0; item < all.length; item++) {
      const file = all[item];
      if (!namedFiles.insert(file)) continue;
      const kind = item === 0 ? EntryPointKind.Main : EntryPointKind.Additional;
      entryPoints.push(new EntryPoint(file, kind));
    }
    for (const compiled of files.codeGraph.compiledFiles) {
      const compiledModule = filesCompiled(files, compiled);
      if (compiledModule === null) continue;
      const importSites = compiledModule.analysis.importSites;
      const codeAnswers = compiledModule.codeAnswers;
      const count = Math.min(importSites.length, codeAnswers.length);
      for (let i = 0; i < count; i++) {
        const site = importSites[i];
        const answer = codeAnswers[i];
        const kind = site.kind;
        const isLoadedByRunner = kind.kind === ImportSiteKindTag.ImportByTestRunner || kind.kind === ImportSiteKindTag.RequireByTestRunner;
        let named: Lasting<FileId[]>;
        matched: {
          if (!isLoadedByRunner) {
            named = [];
            break matched;
          }
          switch (answer.kind) {
            case CodeAnswerKind.File: {
              const answerNamed = answer.value;
              named = [answerNamed];
              break matched;
            }
            case CodeAnswerKind.Computed:
              if (answer.value.kind === ComputedTargetsKind.Modules) {
                const files = answer.value.files;
                named = files;
                break matched;
              }
              if (answer.value.kind === ComputedTargetsKind.All) {
                named = files.codeGraph.compiledFiles;
                break matched;
              }
              break;
          }
          named = [];
        }
        for (const named2 of named) {
          const kind = entries[named2].kind;
          if ((kind.kind === SourceKindTag.Program || kind.kind === SourceKindTag.Data) && namedFiles.insert(named2))
            entryPoints.push(new EntryPoint(named2, EntryPointKind.LoadedByTestRunner));
        }
      }
    }
    const compiledFiles = files.codeGraph.compiledFiles;
    const set = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
    for (const part of compiledFiles) {
      const source = parsedSource(files, part);
      if (source === null) continue;
      for (const manualMock of source.manualMocks.all()) set.insert(manualMock.bytes());
    }
    for (const file of files.codeGraph.compiledFiles) {
      const value = files.module(file).path.pretty;
      if (set.has(value) && entries[file].kind.kind === SourceKindTag.Program && namedFiles.insert(file))
        entryPoints.push(new EntryPoint(file, EntryPointKind.LoadedByTestRunner));
    }
    return entryPoints.moved();
  }
  const hostLoadedModules = pinned(collectHostLoadedModules(input, entries));
  const kindOf2 = (file: FileId): EntryPointKind | null => {
    const kind = entries[file].kind;
    if (kind.kind === SourceKindTag.RuntimeModule) {
      const module = kind.value;
      if (!(searchBy(hostLoadedModules.all(), x => runtimeModuleCmp(x, module)) instanceof ThrownUsize))
        return EntryPointKind.HostLoadedModule;
      return EntryPointKind.ImportedModule;
    }
    if (kind.kind === SourceKindTag.RuntimeFunctions) return EntryPointKind.Library;
    return null;
  };
  const all = files.codeGraph.compiledFiles;
  const entryPoints = pinned(new Vec<EntryPoint>());
  for (const item of all) {
    const kind = kindOf2(item);
    if (kind === null) continue;
    entryPoints.push(new EntryPoint(item, kind));
  }
  sharedSortUnstableByKey(
    entryPoints.all(),
    (entry: EntryPoint): [EntryPointKind, FileId] => [entry.kind, entry.file],
    entryPointKindAndFileIdCmpOrd2,
  );
  return entryPoints.moved();
}

function collectHostLoadedModules(input: Pinned<FreezeInput>, entries: Lasting<Pinned<SourceEntry>[]>): Vec<RuntimeModule> {
  const files = input.files;
  const all = files.codeGraph.compiledFiles;
  const modules = pinned(vecOf(input.hostLoadedModules.slice()));
  for (const part of all) {
    const compiledModule = filesCompiled(files, part);
    if (compiledModule === null) continue;
    for (const impliedAnswer of compiledModule.impliedAnswers) {
      const runtimeModule =
        impliedAnswer.kind === CodeAnswerKind.File
          ? runtimeModuleOf(entries[impliedAnswer.value].kind)
          : impliedAnswer.kind === CodeAnswerKind.HostModule
            ? runtimeModuleFromRegistryId(impliedAnswer.value)
            : null;
      if (runtimeModule === null) continue;
      modules.push(runtimeModule);
    }
  }
  sharedSortUnstable<RuntimeModule>(modules.all(), runtimeModuleCmp);
  modules.dedup((x, y) => x === y);
  return modules.moved();
}
