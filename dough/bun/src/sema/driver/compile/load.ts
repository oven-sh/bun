"use on demand";
"use among threads";
import { Buf, concat, stripPrefixBytes, stripSuffix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, endsWithText, isSame, isText } from "../../../../rust/bytes.ts";
import { Ref, USIZE_MAX, orderOf, unreachable } from "../../../../rust/core.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { type Aim, aimed, oneOf } from "../../../../rust/pointers.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, filled, isSameList, pinned, roomy, vecOf } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { DynCodeHostAsHost } from "../../../ahead.ts";
import { contains } from "../../../bun-core/string/immutable.ts";
import { vecU32AndU32AndUsizeAndCyclesEnteredDefault } from "../../../common/answers.ts";
import { OfBuf, OfBytes4 } from "../../../common/manuals.ts";
import { dropCheckProgram } from "../../../common/members.ts";
import { ThrownVecConfigError } from "../../../common/records.ts";
import { type Cow, CowKind, OfCowU8s, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { alloc } from "../../../model/alloc/mimalloc-arena.ts";
import "../../../model/rustc-hash.ts";
import { type Entry, EntryKind, HashMap, type VacantEntry } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { FileOrigin } from "../../check/aot/diagnostic-effect.ts";
import { containersCompletedByBunTypes } from "../../check/aot/diagnostic-subject.ts";
import { Program, ProgramInputs, type Query } from "../../check/index.ts";
import {
  ConfigError,
  type Project as SemaConfigProject,
  type RootFileSpecs,
  type Roots,
  SplitFilePath,
  findConfig,
  findConfigIn,
  mergeCompilerOptions,
  withoutConfig,
} from "../../config.ts";
import {
  compileBuildOverrides,
  loadForBuild,
  loadForBuildWithUnlistedFiles,
  loadOptionsForBuild,
  loadReferencedProjectsForBuild,
} from "../../config/build-options.ts";
import {
  type BuildDiagnostic,
  type BunTypes,
  BunTypesKind,
  type CompileRequest,
  type EntryPointFailure,
  EntryPointFailureKind,
  EntryPointsKind,
  LoadFailure,
  LoadedProgram,
  ThrownLoadFailure,
  WithoutBunTypes,
} from "../compile.ts";
import { ProgramOrigins, computeOrigins } from "./effects.ts";
import { BUNDLED_LIBS, fromNative } from "../host.ts";
import { type Diagnostic, type Libs, LibsKind, defaultCompilerOptions, diagnosticFromConfigError, usePoolForLowering } from "../index.ts";
import { FileKind } from "../../hir.ts";
import { type Json, JsonKind } from "../../json.ts";
import { type FileId, type Files, LoggedSteps, type RootFileNames, RootFileNamesKind } from "../../program.ts";
import { type CodeView, EntryPointsFound, filesIsCompiled } from "../../program/code-graph.ts";
import { CompileInputs, filesLoadForCompile } from "../../program/code-load.ts";
import { type DynHost, Options, type Resolver, isJavascript, isSamePath, join } from "../../resolve.ts";
import {
  CodeFailure,
  CodeImportForm,
  CodeImportKind,
  CodeRequest,
  CodeResolutionKind,
  ComputedCandidateKind,
  ComputedCodeRequest,
  ComputedResolutionKind,
  ExternalKind,
  SiteOfComputedLoad,
  isTypescriptFileName,
  resolverForCompile,
} from "../../resolve/code.ts";
import { type CodeHost, HostResolutionKind } from "../../resolve/code-host.ts";
import { resolverResolveAlternativeCode } from "../../resolve/code/computed.ts";
import { JsxRuntime, JsxSettings } from "../../resolve/code/config.ts";
import type { CodeOptions } from "../../resolve/code/options.ts";
import { resolverResolveCode } from "../../resolve/code/search.ts";
import { Session } from "../../session.ts";
import { GuardedBy } from "../../../threading/guarded.ts";

const FILES_FREED_IN_A_RUN: usize = 32;

export function loadProgram(session: Pinned<Session>, host: CodeHost, request: Pinned<CompileRequest>): LoadedProgram {
  usePoolForLowering("Bun Compile");
  const steps = pinned(LoggedSteps.begin<CodeHost>(host));
  const entryPoints = request.entryPoints;
  let entryPaths: Pinned<Vec<Pinned<Buf>>>;
  if (entryPoints.kind === EntryPointsKind.Written || entryPoints.kind === EntryPointsKind.WrittenAndFound) {
    const specifiers =
      entryPoints.kind === EntryPointsKind.Written
        ? entryPoints.value
        : entryPoints.kind === EntryPointsKind.WrittenAndFound
          ? entryPoints.first
          : unreachable();
    entryPaths = resolveEntryPoints(host, request.code, specifiers);
  } else {
    const paths = entryPoints.value;
    entryPaths = vecOf<Pinned<Buf>>(paths.map(x => pinned(x.clone())));
  }
  const entryPaths2 = entryPaths;
  const project = pinned(findProject(host, request, entryPaths2.all()));
  if (request.code.tsconfigOverride === null) addFilesOfOtherProjects(host, project, entryPaths2.all());
  if (request.code.transpilesByWorkingDirectory && request.code.tsconfigOverride === null)
    project.options.transpileAs(optionsOfWorkingDirectory(host, request.code));
  if (project.options.emitDecoratorMetadata && !project.options.experimentalDecorators) {
    project.options.experimentalDecorators = true;
    project.errors.retain(error => {
      const option: Bytes | null = error.args.length > 0 ? error.args.room[0].bytes() : null;
      return error.code !== 5052 || !(option !== null && isText(option, "emitDecoratorMetadata"));
    });
  }
  project.errors.retain(error => error.code !== 18003 && error.code !== 18002);
  const rootsWithAndWithoutWhatIsExcluded: [Pinned<Roots>, Pinned<Roots>] | null =
    project.configPath.length !== 0
      ? [project.rootsWithWhatIsExcluded(new DynCodeHostAsHost(host)), project.roots(new DynCodeHostAsHost(host))]
      : null;
  const unlistedFiles = project.unlistedFiles;
  project.unlistedFiles = null as RootFileSpecs | null;
  const firstFiles = host.compilerDeclarations();
  const lastFiles = pinned(new Vec<Pinned<Buf>>());
  const options = project.options;
  options.allowsEsModuleMark = request.code.allowsEsModuleMark;
  options.buildsExecutable = request.code.buildsExecutable;
  options.currentDirectory.become(request.code.workingDirectory.clone());
  for (const customCondition of request.code.customConditions.all()) options.customConditions.push(customCondition.clone());
  const hasBunTypesInstalled = chooseLibraries(new DynCodeHostAsHost(host), options, request.libs);
  const isApplication = request.projectOrigin !== FileOrigin.Runtime;
  const bringsBunTypes = isApplication && !hasBunTypesInstalled && takeBunTypesOfHost(host, options);
  const hasBunTypes = hasBunTypesInstalled || bringsBunTypes;
  // A folder without a tsconfig.json is read as under the one that `bun init` writes. With the library of the DOM in sight
  // Bun's declarations leave to it what they declare themselves otherwise, the `text()` of a stream among it.
  const isReadAsAfterBunInit = isApplication && hasBunTypes && project.configPath.length === 0;
  if (isReadAsAfterBunInit && !options.specifiesLib) options.libs.become(vecOf<Pinned<Buf>>([Buf.ofText("esnext")]));
  options.ordersFilesAsListed = !isApplication;
  if (isApplication && hasBunTypes) {
    const room = host.declarationsBesideBunTypes(hasBunTypesInstalled);
    lastFiles.add(room.all());
    room.length = 0;
  }
  if (isApplication && !hasBunTypesInstalled) {
    const path = host.declarationsInPlaceOfBunTypes();
    if (path !== null) {
      options.declarationsOfLastResort.become(path.clone());
      lastFiles.push(path);
    }
  }
  const listFiles = (onMatch: (a: Bytes) => void): Pinned<Vec<Pinned<Buf>>> => {
    const files =
      unlistedFiles !== null ? pinned(unlistedFiles.list(new DynCodeHostAsHost(host), onMatch)) : pinned(new Vec<Pinned<Buf>>());
    const vec = pinned(new Vec<Pinned<Buf>>());
    for (const firstFile of firstFiles.all()) vec.push(firstFile.clone());
    for (const file of files.all()) vec.push(file.clone());
    for (const lastFile of lastFiles.all()) vec.push(lastFile.clone());
    return vec;
  };
  const x = pinned(project.files.taken());
  const vec = pinned(new Vec<Pinned<Buf>>());
  for (const firstFile of firstFiles.all()) vec.push(firstFile.clone());
  for (const item of x.all()) vec.push(item.clone());
  for (const lastFile of lastFiles.all()) vec.push(lastFile.clone());
  const listedFiles = vec;
  const findsEntryPoints = request.entryPoints.kind === EntryPointsKind.WrittenAndFound;
  const configPath = pinned(project.configPath.clone());
  const foundEntryPaths = GuardedBy.new<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>(new Vec<Pinned<Buf>>());
  const guessedEntryPaths = GuardedBy.new<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>, HashSet<Pinned<Buf>, typeof OfBuf>>(
    HashSet.default2(OfBuf),
  );
  const listWithFound = (): Pinned<Vec<Pinned<Buf>>> | null => {
    using found = foundEntryPaths.lock();
    if (configPath.length !== 0 || !found.unsynchronizedValue.all().some(x => isTypescriptFileName(x.bytes()))) return null;
    const all = pinned(new Vec<Pinned<Buf>>());
    for (const item of entryPaths2.all()) all.push(item.clone());
    for (const item of found.unsynchronizedValue.all()) all.push(item.clone());
    const files = pinned(defaultProject(new DynCodeHostAsHost(host), request.code, all.all())).files;
    const vec = pinned(new Vec<Pinned<Buf>>());
    for (const firstFile of firstFiles.all()) vec.push(firstFile.clone());
    for (const file of files.all()) vec.push(file.clone());
    for (const lastFile of lastFiles.all()) vec.push(lastFile.clone());
    return vec;
  };
  let rootFiles: RootFileNames;
  if (unlistedFiles !== null) {
    options.ownRoots = USIZE_MAX;
    rootFiles = { kind: RootFileNamesKind.Unlisted, value: listFiles };
  } else if (unlistedFiles === null && findsEntryPoints) {
    options.ownRoots = USIZE_MAX;
    options.files.become(vecOf<Pinned<Buf>>(listedFiles.all().map(x => pinned(x.clone()))));
    rootFiles = { kind: RootFileNamesKind.ListedAndFound, first: listedFiles.all(), second: listWithFound };
  } else {
    options.ownRoots = listedFiles.length;
    options.files.become(vecOf<Pinned<Buf>>(listedFiles.all().map(x => pinned(x.clone()))));
    rootFiles = { kind: RootFileNamesKind.Listed, value: listedFiles.all() };
  }
  options.emitsDeclarations = false;
  steps.end("entry points, project, libraries");
  const files = filesLoadForCompile(
    session,
    host,
    project.options.moved(),
    rootFiles,
    new CompileInputs(
      /* entryPoints */ entryPaths2.all(),
      findsEntryPoints
        ? (code: CodeView): Pinned<EntryPointsFound> => {
            const entryPoints = request.entryPoints;
            if (entryPoints.kind === EntryPointsKind.WrittenAndFound) {
              const find = entryPoints.second;
              const found = find(code);
              const bufs = found.namedBy.all();
              const set = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
              for (const value of bufs) {
                const load = value[1];
                if (!!(load !== null && load.mayBeLeftOut)) continue;
                const path = value[0];
                set.insert(path.bytes());
              }
              const foundBufs = found.namedBy.all();
              const set2 = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
              for (const foundBuf of foundBufs) set2.insert(foundBuf[0].bytes());
              const paths = foundEntryPaths.lock();
              let pathsLives = true;
              try {
                const guessed = guessedEntryPaths.lock();
                let guessedLives = true;
                try {
                  paths.unsynchronizedValue.retain(path => !found.dropped.all().some(other => isSame(other.bytes(), path.bytes())));
                  for (const path of found.paths.all()) {
                    let isSame2: boolean = set2.has(path.bytes());
                    if (isSame2) {
                      isSame2 = !set.has(path.bytes());
                    }
                    if (isSame2) guessed.unsynchronizedValue.insert(path.clone());
                    else paths.unsynchronizedValue.push(path.clone());
                  }
                  const bufs = found.namedBy.all();
                  for (const [path] of bufs) {
                    if (set.has(path.bytes()) && guessed.unsynchronizedValue.remove_10(path)) paths.unsynchronizedValue.push(path.clone());
                  }
                  guessedLives = false;
                  guessed.drop();
                  pathsLives = false;
                  paths.drop();
                  return found;
                } finally {
                  if (guessedLives) guessed.drop();
                }
              } finally {
                if (pathsLives) paths.drop();
              }
            }
            return EntryPointsFound.default();
          }
        : null,
      request.code,
      request.fold,
      request.atoms,
    ),
  );
  files.noteTypesThatProgramLeadsTo(path => {
    if (rootsWithAndWithoutWhatIsExcluded !== null) {
      const kept = rootsWithAndWithoutWhatIsExcluded[1];
      return kept.has(SplitFilePath.new(path), it => host.isFile(it));
    }
    return entryPaths2.all().some(x => isSame(x.bytes(), path));
  });
  steps.end("the files: the sum of the lines above, from the walk on");
  host.loaded();
  const files2 = alloc<Files>(files);
  freeUnreadLeaves(files2, host);
  steps.end("free the leaves that nothing reads, settle the texts");
  const checkerSession = pinned(Session.new());
  const programInputs = pinned(ProgramInputs.read(files2));
  const program = makeChecker(session, checkerSession, files2, programInputs);
  steps.end("count nodes, make the checker");
  const projectConfigPath = project.configPath;
  const problems = pinned(ConfigError.fromProblems(new DynCodeHostAsHost(host), session, projectConfigPath.bytes(), files2.programErrors));
  const configErrors = project.errors.all();
  const problemsConfigErrors = problems.all();
  const origins = pinned(computeOrigins(files2, host, request.projectOrigin));
  steps.end("origins of the files");
  let bunTypes: BunTypes;
  if (hasBunTypesInstalled && files2.bringsDeclarations() && isApplication) {
    bunTypes = { kind: BunTypesKind.InstalledAndNotNamed };
  } else if (!isApplication || hasBunTypesInstalled) {
    bunTypes = { kind: BunTypesKind.Installed };
  } else if (bringsBunTypes) {
    bunTypes = { kind: BunTypesKind.Brought };
  } else {
    const incompleteContainers = containersCompletedByBunTypes(files2);
    const errorsWithBunTypes = host.errorsWithBunTypes();
    bunTypes = {
      kind: BunTypesKind.Missing,
      value: new WithoutBunTypes(
        incompleteContainers,
        errorsWithBunTypes !== null ? vecOf<[Pinned<Buf>, u32]>(errorsWithBunTypes.map(x => [pinned(x[0].clone()), x[1]])) : null,
      ),
    };
  }
  const hasConfigurationFile = projectConfigPath.length !== 0;
  let filesThatProjectExcludes: Pinned<Vec<FileId>>;
  if (rootsWithAndWithoutWhatIsExcluded !== null) {
    const [all, kept] = rootsWithAndWithoutWhatIsExcluded;
    const isFile = (path: Bytes): boolean => host.isFile(path);
    const vec = pinned(new Vec<Pinned<Buf>>());
    for (const item of entryPaths2.all()) vec.push(item.clone());
    const made = foundEntryPaths.lock();
    let excluded: Pinned<Vec<Pinned<Buf>>>;
    try {
      for (const item of made.unsynchronizedValue.all()) vec.push(item.clone());
      excluded = vec;
    } finally {
      made.drop();
    }
    excluded.retain(path => {
      const path2 = SplitFilePath.new(path.bytes());
      return !kept.has(path2, isFile) && all.has(path2, isFile);
    });
    filesThatProjectExcludes = findFilesThatOnlyLeadFrom(files2, excluded.all());
  } else {
    filesThatProjectExcludes = new Vec<u32>();
  }
  const programOrigins = pinned(new ProgramOrigins(files2, origins.all(), request.projectOrigin, bunTypes, hasConfigurationFile));
  const host2: DynHost = new DynCodeHostAsHost(host);
  let last: [Pinned<Buf>, Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] | null = null as
    [Pinned<Buf>, Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] | null;
  const records = pinned(new Records<Diagnostic>());
  for (const configError of configErrors) {
    const ref = new Ref<[Pinned<Buf>, Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] | null>(last);
    const result = pinned(diagnosticFromConfigError(host2, projectConfigPath.bytes(), configError, ref));
    last = ref.value;
    records.push(result);
  }
  for (const problemsConfigError of problemsConfigErrors) {
    const ref = new Ref<[Pinned<Buf>, Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] | null>(last);
    const result = pinned(diagnosticFromConfigError(host2, projectConfigPath.bytes(), problemsConfigError, ref));
    last = ref.value;
    records.push(result);
  }
  const diagnostics = pinned(programOrigins.applyEffects(records));
  return new LoadedProgram(
    program,
    files2,
    checkerSession,
    programInputs.moved(),
    /* isCheckerFreed */ false,
    GuardedBy.default_2<Pinned<Vec<[u32, u32, usize, Pinned<Vec<Query>>]>>, Vec<[u32, u32, usize, Pinned<Vec<Query>>]>>(
      vecU32AndU32AndUsizeAndCyclesEnteredDefault,
    ).moved(),
    origins.moved(),
    /* originsBehindReach */ null,
    request.projectOrigin,
    diagnostics.moved(),
    bunTypes,
    hasConfigurationFile,
    filesThatProjectExcludes.moved(),
    /* filesLeftToLoader */ null,
  );
}

/**
 * Makes the checker's program in a frame of its own. The program is large and is moved into the
 * arena once, so nothing of it lies on the stack under the rest of `loadProgram`.
 */
function makeChecker(session: Pinned<Session>, checkerSession: Pinned<Session>, files: Files, inputs: Pinned<ProgramInputs>): Program {
  "use noinline";
  const program = Program.withInputs(checkerSession.session(), files, inputs);
  let programLives = true;
  try {
    programLives = false;
    return program;
  } finally {
    if (programLives) dropCheckProgram(program);
  }
}

function findFilesThatOnlyLeadFrom(files: Files, excluded: Lasting<Pinned<Buf>[]>): Vec<FileId> {
  if (excluded.length === 0) return new Vec<u32>();
  const end = files.modules.length;
  const pending = pinned(new Vec<u32>());
  for (let i = 0; i < end; i++) {
    const file = i >>> 0;
    const name = files.module(file).path.pretty;
    if (!excluded.some(x => isSame(x.bytes(), name))) continue;
    pending.push(file);
  }
  const isReached = pinned(vecOf(filled(files.modules.length, false)));
  while (pending.length > 0) {
    const file = pending.pop();
    const old = isReached.room[file];
    isReached.room[file] = true;
    if (!old) {
      const iterator = pinned(files.module(file).imports.getValues());
      for (let next: FileId | null = iterator.next(); next !== null; next = iterator.next()) pending.push(next);
    }
  }
  const filesEnd = files.modules.length;
  const pending2 = pinned(new Vec<u32>());
  for (let i = 0; i < filesEnd; i++) {
    const file = i >>> 0;
    if (!!isReached.room[file]) continue;
    pending2.push(file);
  }
  const isReached2 = pinned(vecOf(filled(files.modules.length, false)));
  while (pending2.length > 0) {
    const file = pending2.pop();
    const old = isReached2.room[file];
    isReached2.room[file] = true;
    if (!old) {
      const iterator = pinned(files.module(file).imports.getValues());
      for (let next: FileId | null = iterator.next(); next !== null; next = iterator.next()) pending2.push(next);
    }
  }
  const end2 = files.modules.length;
  const vec = pinned(new Vec<u32>());
  for (let i = 0; i < end2; i++) {
    const file = i >>> 0;
    if (!(isReached.room[file] && !isReached2.room[file])) continue;
    vec.push(file);
  }
  return vec.moved();
}

function freeUnreadLeaves(files: Files, host: CodeHost): void {
  const end = files.modules.length;
  const fileIds = pinned(new Vec<u32>());
  fileIds.reserve(end);
  for (let i = 0; i < end; i++) fileIds.push(i >>> 0);
  const count = Math.trunc((fileIds.length + FILES_FREED_IN_A_RUN - 1) / FILES_FREED_IN_A_RUN);
  const runs = pinned(new Vec<Lasting<u32[]>>());
  runs.reserve(count);
  for (let i = 0; i < count; i++) {
    runs.push(subarray(fileIds.room, i * FILES_FREED_IN_A_RUN, Math.min(i * FILES_FREED_IN_A_RUN + FILES_FREED_IN_A_RUN, fileIds.length)));
  }
  host.parallel(runs.length, run => {
    for (const file of runs.room[run]) {
      const module = files.module(file);
      const kind = module.facts.kind;
      const isSource = kind === FileKind.Ts || kind === FileKind.Tsx;
      const isUnread = module.isLeaf && isSource && !filesIsCompiled(files, file);
      if (isUnread) files.freeTree(file);
      files.settleText(file, !isUnread);
    }
  });
}

export class FileFinderTables implements Value {
  constructor(
    readonly session: Pinned<Session>,
    readonly options: Pinned<Options>,
  ) {}

  static default(): FileFinderTables {
    "use inline";
    return new FileFinderTables(Session.new(), Options.default());
  }
}

export class FileFinder implements Value {
  constructor(
    readonly resolver: Pinned<Resolver>,
    readonly host: CodeHost,
    readonly code: Pinned<CodeOptions>,
  ) {}

  static new(tables: FileFinderTables, host: CodeHost, code: Pinned<CodeOptions>): FileFinder {
    "use inline";
    const resolver = pinned(resolverForCompile(tables.session, host, tables.options, code));
    return new FileFinder(resolver, host, code);
  }

  findEntryPoint(specifier: Bytes): Pinned<Buf> | null {
    return this.findEntryPointAs(specifier, CodeImportForm.Static);
  }

  /** No plugin is asked. */
  findEntryPointOnDisk(specifier: Bytes): Pinned<Buf> | null {
    return this.findEntryPointAs(specifier, CodeImportForm.Macro);
  }

  /** A plugin that fails stops no build: the file is left out. */
  findGuessedEntryPoint(specifier: Bytes): Pinned<Buf> | null {
    return this.findEntryPointAs(specifier, CodeImportForm.Guess);
  }

  findEntryPointAs(specifier: Bytes, form: CodeImportForm): Pinned<Buf> | null {
    const resolution = resolverResolveCode(
      this.resolver,
      new CodeRequest(specifier, /* importer */ NOTHING, this.code.workingDirectory.bytes(), CodeImportKind.EntryPoint, form),
    );
    if (resolution.kind === CodeResolutionKind.File) {
      const file = resolution.value;
      if (file.hostModule === null) return Buf.of(file.path);
    }
    return null;
  }

  findImport(importer: Bytes, specifier: Bytes): Pinned<Buf> | null {
    return this.findLoaded(importer, specifier, CodeImportKind.Import);
  }

  findRequired(importer: Bytes, specifier: Bytes): Pinned<Buf> | null {
    return this.findLoaded(importer, specifier, CodeImportKind.Require);
  }

  findLoaded(importer: Bytes, specifier: Bytes, kind: CodeImportKind): Pinned<Buf> | null {
    const resolution = resolverResolveCode(
      this.resolver,
      new CodeRequest(specifier, importer, cowDeref_U8s(this.host.directoryOf(importer)), kind, CodeImportForm.Macro),
    );
    if (resolution.kind === CodeResolutionKind.File) {
      const file = resolution.value;
      if (file.hostModule === null) return Buf.of(file.path);
    }
    if (resolution.kind === CodeResolutionKind.External && resolution.what === ExternalKind.UncompiledCode) {
      const path = resolution.specifier;
      return Buf.of(path);
    }
    return null;
  }
}

export function resolveNamesKnownInPart(
  host: CodeHost,
  code: Pinned<CodeOptions>,
  directory: Bytes,
  names: Lasting<[Bytes, Bytes | null][]>,
): Pinned<Vec<Pinned<Buf>>> | null {
  using session = pinned(Session.new());
  const options = pinned(Options.default());
  const resolver = pinned(resolverForCompile(session, host, options, code));
  const request = pinned(
    new ComputedCodeRequest(
      /* prefix */ NOTHING,
      /* suffix */ NOTHING,
      /* importer */ NOTHING,
      directory,
      CodeImportKind.EntryPoint,
      CodeImportForm.Static,
      SiteOfComputedLoad.default(),
    ),
  );
  const alternativeCode = resolverResolveAlternativeCode(resolver, request, names);
  if (alternativeCode.kind !== ComputedResolutionKind.Candidates) return null;
  const candidates = alternativeCode.candidates;
  const all = pinned(new Vec<Pinned<Buf>>());
  for (const candidate of candidates) {
    const buf: Pinned<Buf> | null =
      candidate.kind === ComputedCandidateKind.File && candidate.value.hostModule === null ? Buf.of(candidate.value.path) : null;
    if (buf === null) continue;
    all.push(buf);
  }
  return all;
}

function resolveEntryPoints(host: CodeHost, code: Pinned<CodeOptions>, specifiers: Lasting<Pinned<Buf>[]>): Vec<Pinned<Buf>> {
  using session = pinned(Session.new());
  const options = pinned(Options.default());
  const resolver = pinned(resolverForCompile(session, host, options, code));
  const paths = pinned(roomy<Pinned<Buf>>(specifiers.length));
  const unresolvedEntryPoints = pinned(new Vec<[usize, EntryPointFailure]>());
  for (let index = 0; index < specifiers.length; index++) {
    const specifier = specifiers[index];
    const resolution = resolverResolveCode(
      resolver,
      new CodeRequest(
        specifier.bytes(),
        /* importer */ NOTHING,
        code.workingDirectory.bytes(),
        CodeImportKind.EntryPoint,
        CodeImportForm.Static,
      ),
    );
    let failure: EntryPointFailure;
    switch (resolution.kind) {
      case CodeResolutionKind.File: {
        const file = resolution.value;
        if (file.hostModule === null) {
          paths.push(Buf.of(file.path));
          continue;
        }
        failure = { kind: EntryPointFailureKind.BuiltinModule };
        break;
      }
      case CodeResolutionKind.HostModule:
        failure = { kind: EntryPointFailureKind.BuiltinModule };
        break;
      case CodeResolutionKind.External:
        failure = { kind: EntryPointFailureKind.External };
        break;
      case CodeResolutionKind.NotFound: {
        if (host.resolveRuntimeModule(specifier.bytes()).kind !== HostResolutionKind.Unclaimed) {
          failure = { kind: EntryPointFailureKind.BuiltinModule };
          break;
        }
        const resolutionFailure = resolution.value;
        failure = { kind: EntryPointFailureKind.NotFound, value: resolutionFailure };
        break;
      }
      case CodeResolutionKind.Erased:
        failure = { kind: EntryPointFailureKind.NotFound, value: CodeFailure.ModuleNotFound };
        break;
    }
    unresolvedEntryPoints.push([index, failure]);
  }
  if (unresolvedEntryPoints.length === 0) return paths.moved();
  throw new ThrownLoadFailure(new LoadFailure(unresolvedEntryPoints, new Records<BuildDiagnostic>()));
}

function findConfigOfProgram(host: CodeHost, code: Pinned<CodeOptions>, directory: Bytes): Pinned<Buf> | null {
  const found = findConfig(new DynCodeHostAsHost(host), directory);
  if (found === null) return null;
  const below = stripPrefixBytes(code.workingDirectory.bytes(), cowDeref_U8s(host.directoryOf(found.bytes())));
  const isOfProject = below !== null && (below.length === 0 || below[0] === ch("/"));
  const isOfDependency = !isOfProject && contains(found.bytes(), letters("/node_modules/"));
  return !isOfDependency ? found : null;
}

function findProject(host: CodeHost, request: Pinned<CompileRequest>, entryPaths: Lasting<Pinned<Buf>[]>): SemaConfigProject {
  const code = request.code;
  const firstOfProject = code.tsconfigOverride !== null ? 0 : firstEntryPointOfLargestProject(host, code, entryPaths);
  const ofProject = subarray(entryPaths, firstOfProject);
  const path = code.tsconfigOverride;
  let configPath: Pinned<Buf> | null;
  if (path !== null && host.isDir(path.bytes())) {
    configPath = join(path.bytes(), letters("tsconfig.json"));
  } else if (path !== null) {
    configPath = path.clone();
  } else {
    let directory: Cow<Bytes, Pinned<Buf>>;
    if (ofProject.length > 0) {
      const path = ofProject[0];
      directory = host.directoryOf(path.bytes());
    } else {
      directory = { kind: CowKind.Borrowed, value: code.workingDirectory.bytes() };
    }
    configPath = findConfigOfProgram(host, code, cowDeref_U8s(directory));
  }
  if (configPath === null) return defaultProject(new DynCodeHostAsHost(host), code, entryPaths);
  if (code.tsconfigOverride !== null && !code.buildsExecutable && !host.isFile(configPath.bytes()))
    return defaultProject(new DynCodeHostAsHost(host), code, entryPaths);
  let kept: Pinned<Session> | null = null as Pinned<Session> | null;
  let project: Pinned<SemaConfigProject> | ThrownVecConfigError;
  try {
    try {
      const dynCodeHostAsHost: DynHost = new DynCodeHostAsHost(host);
      const session = pinned(Session.new());
      kept = session;
      project = loadForBuildWithUnlistedFiles(dynCodeHostAsHost, session, configPath.bytes());
    } catch (e) {
      if (!(e instanceof ThrownVecConfigError)) throw e;
      project = e;
    }
  } finally {
    if (kept !== null) kept.drop();
  }
  let project2: Pinned<SemaConfigProject> | ThrownVecConfigError;
  try {
    if (project instanceof ThrownVecConfigError) throw project;
    project2 = code.tsconfigOverride !== null ? project : findProjectOfFirstEntryPoint(host, project, ofProject);
  } catch (e) {
    if (!(e instanceof ThrownVecConfigError)) throw e;
    project2 = e;
  }
  let project3: Pinned<SemaConfigProject>;
  try {
    if (project2 instanceof ThrownVecConfigError) throw project2;
    project3 = project2;
  } catch (e) {
    if (!(e instanceof ThrownVecConfigError)) throw e;
    const rest = pinned(withoutFiles(request.projectOrigin));
    const dynCodeHostAsHost: DynHost = new DynCodeHostAsHost(host);
    const all = e.error.all();
    let last: [Pinned<Buf>, Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] | null = null as
      [Pinned<Buf>, Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] | null;
    const records = pinned(new Records<Diagnostic>());
    records.reserve(all.length);
    for (const item of all) {
      const ref = new Ref<[Pinned<Buf>, Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] | null>(last);
      const diagnostic = pinned(diagnosticFromConfigError(dynCodeHostAsHost, configPath.bytes(), item, ref));
      last = ref.value;
      records.push(diagnostic);
    }
    throw new ThrownLoadFailure(new LoadFailure(new Vec<[usize, EntryPointFailure]>(), rest.applyEffects(records)));
  }
  return project3.moved();
}

function firstEntryPointOfLargestProject(host: CodeHost, code: Pinned<CodeOptions>, entryPaths: Lasting<Pinned<Buf>[]>): usize {
  const projects = pinned(new Records<Project>());
  const ofFolder = pinned(HashMap.default2<Cow<Bytes, Pinned<Buf>>, usize, typeof OfCowU8s>(OfCowU8s));
  for (let position = 0; position < entryPaths.length; position++) {
    const path = entryPaths[position];
    const folder = ofFolder.entry(host.directoryOf(path.bytes()));
    let x: Aim<usize>;
    if (folder.kind === EntryKind.Occupied) {
      const it = folder.value;
      const at = it.at;
      x = oneOf(it.rows.values.room, at);
    } else {
      const it = folder.value;
      const folder2 = it.key;
      const configPath = findConfigOfProgram(host, code, cowDeref_U8s(folder2));
      const all = projects.all();
      const known = positionFrom(0, all.length, i => {
        const allConfigPath = all[i].configPath;
        return allConfigPath === null || configPath === null
          ? allConfigPath === null && configPath === null
          : isSame(allConfigPath.bytes(), configPath.bytes());
      });
      let value: usize;
      if (known !== null) {
        value = known;
      } else {
        projects.push(new Project(configPath, position, 0));
        value = projects.length - 1;
      }
      const at = it.rows.add(it.hash, it.key, value);
      x = oneOf(it.rows.values.room, at);
    }
    const index = aimed<usize>(x);
    projects.room[index].count++;
  }
  const all = projects.all();
  let best: Pinned<Project> | null = null;
  let top: usize | null = null;
  for (let i = all.length - 1; i >= 0; i--) {
    const item = all[i];
    if (item.configPath === null) continue;
    const key = item.count;
    if (top === null || orderOf(key, top) >= 0) {
      best = item;
      top = key;
    }
  }
  return best !== null ? best.first : 0;
}

class Project implements Value {
  constructor(
    public configPath: Pinned<Buf> | null,
    public first: usize,
    public count: usize,
  ) {}

  moved(): Project {
    return new Project(this.configPath, this.first, this.count);
  }

  become(this: Pinned<Project>, other: Project): void {
    this.configPath = other.configPath;
    this.first = other.first;
    this.count = other.count;
  }
}

function optionsOfWorkingDirectory(host: CodeHost, code: Pinned<CodeOptions>): Options {
  const configPath = findConfigIn(new DynCodeHostAsHost(host), code.workingDirectory.bytes());
  let stated: Pinned<SemaConfigProject> | null;
  if (configPath !== null) {
    let kept: Pinned<Session> | null = null;
    try {
      try {
        const dynCodeHostAsHost: DynHost = new DynCodeHostAsHost(host);
        const session = pinned(Session.new());
        kept = session;
        stated = loadOptionsForBuild(dynCodeHostAsHost, session, configPath.bytes());
      } catch (e) {
        if (!(e instanceof ThrownVecConfigError)) throw e;
        stated = null;
      }
    } finally {
      if (kept !== null) kept.drop();
    }
  } else {
    stated = null;
  }
  return (stated ?? pinned(defaultProject(new DynCodeHostAsHost(host), code, []))).options.moved();
}

function findProjectOfFirstEntryPoint(
  host: CodeHost,
  nearest: Pinned<SemaConfigProject>,
  entryPaths: Lasting<Pinned<Buf>[]>,
): SemaConfigProject {
  if (!(entryPaths.length > 0 && nearest.onlyHasReferences())) return nearest.moved();
  const entryPath = entryPaths[0];
  const referenced = pinned(loadReferencedProjectsForBuild(new DynCodeHostAsHost(host), nearest));
  return (
    referenced.all().find(item => item.files.all().some(x => isSamePath(x.bytes(), entryPath.bytes(), host.isCaseSensitive()))) ?? nearest
  ).moved();
}

function addFilesOfOtherProjects(host: CodeHost, program: Pinned<SemaConfigProject>, entryPaths: Lasting<Pinned<Buf>[]>): void {
  const configOfFolder = pinned(HashMap.default2<Cow<Bytes, Pinned<Buf>>, Pinned<Buf> | null, typeof OfCowU8s>(OfCowU8s));
  const referencedBy = pinned(HashMap.default2_2<Pinned<Buf>, Pinned<ReferencedProjects>, typeof OfBuf>(OfBuf));
  const added = pinned(vecOf<Pinned<Buf>>([program.configPath.clone()]));
  let files: Pinned<HashSet<Pinned<Buf>, typeof OfBuf>> | null = null as Pinned<HashSet<Pinned<Buf>, typeof OfBuf>> | null;
  const { allowJs: allowsJs, resolveJsonModule: resolvesJson } = program.options;
  for (let i = 1; i < entryPaths.length; i++) {
    const entryPath = entryPaths[i];
    const folder = host.directoryOf(entryPath.bytes());
    const entry: Entry<
      Cow<Bytes, Pinned<Buf>>,
      Pinned<Buf> | null,
      VacantEntry<Cow<Bytes, Pinned<Buf>>, Pinned<Buf> | null>
    > = configOfFolder.entry(folder);
    let buf: Aim<Pinned<Buf> | null>;
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      buf = oneOf(it.rows.values.room, at);
    } else {
      const it = entry.value;
      const value = findConfig(new DynCodeHostAsHost(host), cowDeref_U8s(it.key));
      const at = it.rows.add(it.hash, it.key, value);
      buf = oneOf(it.rows.values.room, at);
    }
    const configPath = aimed<Pinned<Buf> | null>(buf);
    if (configPath === null) continue;
    if (!referencedBy.has(configPath)) {
      if (added.all().some(other => isSame(other.bytes(), configPath.bytes()))) continue;
      let kept: Pinned<Session> | null = null;
      let project: Pinned<SemaConfigProject> | ThrownVecConfigError;
      try {
        try {
          const dynCodeHostAsHost: DynHost = new DynCodeHostAsHost(host);
          const session = pinned(Session.new());
          kept = session;
          project = loadForBuild(dynCodeHostAsHost, session, configPath.bytes());
        } catch (e) {
          if (!(e instanceof ThrownVecConfigError)) throw e;
          project = e;
        }
      } finally {
        if (kept !== null) kept.drop();
      }
      if (!!(project instanceof ThrownVecConfigError)) {
        added.push(configPath.clone());
        continue;
      }
      if (!project.onlyHasReferences()) {
        const x = pinned(project.configPath.moved());
        if (!added.all().some(other => isSame(other.bytes(), x.bytes()))) {
          added.push(project.configPath.moved());
          program.listFiles(new DynCodeHostAsHost(host));
          if (files === null) {
            const all = program.files.all();
            const set = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
            for (const item of all) {
              const value = pinned(item.clone());
              set.insert(value);
            }
            files = set;
          }
          for (const file of project.files.all()) {
            const path = file.bytes();
            if (!((allowsJs || !isJavascript(path)) && (resolvesJson || !endsWithText(path, ".json")))) continue;
            if (!files.insert(file.clone())) continue;
            program.files.push(file);
          }
        }
        continue;
      }
      const projects = pinned(loadReferencedProjectsForBuild(new DynCodeHostAsHost(host), project));
      referencedBy.insertRecords(configPath.clone(), ReferencedProjects.new(projects));
    }
    const referenced = referencedBy.get(configPath);
    const project = referenced !== null ? referenced.takeProjectOf(entryPath.bytes()) : null;
    if (project !== null) {
      const x = pinned(project.configPath.moved());
      if (!added.all().some(other => isSame(other.bytes(), x.bytes()))) {
        added.push(project.configPath.moved());
        program.listFiles(new DynCodeHostAsHost(host));
        if (files === null) {
          const all = program.files.all();
          const set = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
          for (const item of all) {
            const value = pinned(item.clone());
            set.insert(value);
          }
          files = set;
        }
        for (const file of project.files.all()) {
          const path = file.bytes();
          if (!((allowsJs || !isJavascript(path)) && (resolvesJson || !endsWithText(path, ".json")))) continue;
          if (!files.insert(file.clone())) continue;
          program.files.push(file);
        }
      }
    }
  }
}

class ReferencedProjects implements Value {
  constructor(
    readonly projects: Inline<Pinned<Vec<Pinned<SemaConfigProject> | null>>>,
    readonly projectOfFile: Inline<Pinned<HashMap<Pinned<Buf>, usize, typeof OfBuf>>>,
  ) {}

  moved(): ReferencedProjects {
    return new ReferencedProjects(this.projects.moved(), this.projectOfFile.moved());
  }

  become(this: Pinned<ReferencedProjects>, other: ReferencedProjects): void {
    this.projects.become(other.projects);
    this.projectOfFile.become(other.projectOfFile);
  }

  swapWith(this: Pinned<ReferencedProjects>, other: Pinned<ReferencedProjects>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  static new(projects: Pinned<Vec<Pinned<SemaConfigProject>>>): ReferencedProjects {
    const projectOfFile = pinned(HashMap.default2<Pinned<Buf>, usize, typeof OfBuf>(OfBuf));
    const all = projects.all();
    for (let index = 0; index < all.length; index++) {
      const project = all[index];
      for (const path of project.files.all()) {
        projectOfFile.findOrInsert(path.clone(), index);
      }
    }
    const projects2 = projects.all();
    const vec = pinned(new Vec<Pinned<SemaConfigProject> | null>());
    vec.reserve(projects2.length);
    for (const item of projects2) vec.push(item);
    return new ReferencedProjects(vec.moved(), projectOfFile.moved());
  }

  takeProjectOf(this: Pinned<ReferencedProjects>, path: Bytes): Pinned<SemaConfigProject> | null {
    const at = this.projectOfFile.lookUpBytes(path);
    if (at === undefined) return null;
    const old = this.projects.room[at];
    this.projects.room[at] = null;
    return old;
  }
}

function withoutFiles(projectOrigin: FileOrigin): ProgramOrigins {
  return new ProgramOrigins(
    /* files */ null,
    /* origins */ [],
    projectOrigin,
    { kind: BunTypesKind.Installed },
    /* hasConfigurationFile */ true,
  );
}

function defaultProject(host: DynHost, code: Pinned<CodeOptions>, entryPaths: Lasting<Pinned<Buf>[]>): SemaConfigProject {
  const options = defaultCompilerOptions();
  if (options.kind === JsonKind.Object) {
    const options2 = options.value;
    mergeCompilerOptions(options2, compileBuildOverrides(), []);
    options2.retain(option => !isText(option[0].bytes(), "verbatimModuleSyntax") && !isText(option[0].bytes(), "lib"));
    const settings = pinned(optionsOfJsx(code.jsx));
    options2.retain(option => {
      return settings.all().every(x => !isSame(option[0].bytes(), x[0].bytes()));
    });
    options2.add(settings.all());
  }
  const directory = code.workingDirectory;
  const project = pinned(withoutConfig(host, directory.bytes(), options, vecOf(entryPaths.map(x => pinned(x.clone())))));
  project.files.retain(path => isTypescriptFileName(path.bytes()));
  return project.moved();
}

function optionsOfJsx(settings: JsxSettings): Vec<[Pinned<Buf>, Json]> {
  const default_ = JsxSettings.default();
  const options = pinned(new Vec<[Pinned<Buf>, Json]>());
  if (settings.runtime === JsxRuntime.Automatic) {
    if (!isSame(settings.importSource.bytes(), default_.importSource.bytes())) {
      options.push([Buf.ofText("jsxImportSource"), { kind: JsonKind.String, value: pinned(settings.importSource.clone()) }]);
    }
  } else {
    options.push([Buf.ofText("jsx"), { kind: JsonKind.String, value: Buf.ofText("react") }]);
    if (
      !isSameList(settings.factory.all(), default_.factory.all(), (x, y) => isSame(x.bytes(), y.bytes())) ||
      !isSameList(settings.fragment.all(), default_.fragment.all(), (x, y) => isSame(x.bytes(), y.bytes()))
    ) {
      const all = pinned(new Buf());
      let isFirst = true;
      for (const item of settings.factory.all()) {
        if (!isFirst) all.push(ch("."));
        isFirst = false;
        all.add(item.bytes());
      }
      options.push([Buf.ofText("jsxFactory"), { kind: JsonKind.String, value: all }]);
      const buf = pinned(new Buf());
      let isFirst2 = true;
      for (const item of settings.fragment.all()) {
        if (!isFirst2) buf.push(ch("."));
        isFirst2 = false;
        buf.add(item.bytes());
      }
      options.push([Buf.ofText("jsxFragmentFactory"), { kind: JsonKind.String, value: buf }]);
    }
  }
  return options.moved();
}

function chooseLibraries(host: DynHost, options: Pinned<Options>, libs: Libs): boolean {
  const buf: Pinned<Buf> = libs.kind === LibsKind.Bundled ? Buf.of(BUNDLED_LIBS) : fromNative(libs.value);
  options.libDir.become(buf);
  const hasBunTypesInstalled = options
    .effectiveTypeRoots()
    .all()
    .some(x => host.isFile(concat(x.bytes(), letters("/bun/package.json")).bytes()));
  if (hasBunTypesInstalled) nameBunTypes(options);
  return hasBunTypesInstalled;
}

function nameBunTypes(options: Pinned<Options>): void {
  if (options.types === null) options.types = new Vec<Pinned<Buf>>();
  const types = options.types;
  const isNamed = types
    .all()
    .some(x => isText(x.bytes(), "bun") || isText(x.bytes(), "bun-types") || (x.length === 1 && x.room[0] === ch("*")));
  if (!isNamed) {
    types.push(Buf.ofText("bun"));
    options.namesBunTypesByItself = true;
  }
}

function takeBunTypesOfHost(host: CodeHost, options: Pinned<Options>): boolean {
  "use inline";
  const root = host.typeRootInPlaceOfBunTypes();
  if (root === null) return false;
  takeBunTypesBelow(root, path => host.isFile(path), options);
  return true;
}

export function takeBunTypesBelow(root: Pinned<Buf>, isFile: (a: Bytes) => boolean, options: Pinned<Options>): void {
  const roots = pinned(options.effectiveTypeRoots());
  const all = roots.all();
  let found: boolean = false;
  for (const item of all) {
    const directories = stripSuffix(item.bytes(), "/@types");
    const bytess: Lasting<(Bytes | null)[]> = [item.bytes(), directories];
    const bytessFound = bytess.some(item => {
      if (item === null) return false;
      return isFile(concat(item, letters("/bun-types/package.json")).bytes());
    });
    if (bytessFound) {
      found = true;
      break;
    }
  }
  options.typeRootOfLastResort = root;
  let named: Bytes;
  let other: Bytes;
  if (found) {
    named = letters("bun-types");
    other = letters("bun");
  } else {
    named = letters("bun");
    other = letters("bun-types");
  }
  const other2 = other;
  if (options.types === null) options.types = new Vec<Pinned<Buf>>();
  const types = options.types!;
  types.retain(name => !isSame(name.bytes(), other2));
  if (!types.all().some(x => isSame(x.bytes(), named))) types.push(Buf.of(named));
}
