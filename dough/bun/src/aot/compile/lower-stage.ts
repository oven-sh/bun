"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, isSame, kept, startsWith } from "../../../rust/bytes.ts";
import { Ref, holdsFor, orderOf } from "../../../rust/core.ts";
import { divCeil } from "../../../rust/integers.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { Records, recordsMade, recordsOver } from "../../../rust/records.ts";
import { Vec, only, partitionPoint, pinned, roomy, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import { bitOf, letters, subarray, u64 } from "dough";
import { DynCodeHostAsHost } from "../../ahead.ts";
import type { Platforms } from "../builtins/table/entries.ts";
import { type BoundBuild, type LoadedBuild, type LoadedProject, type StartedWorkers, buildParallelRunner } from "../compile.ts";
import { refuseGuessedFile } from "./guessed-workers.ts";
import type { ReachedRuntimeCode } from "./runtime-reach.ts";
import type { DiagnosticBuffer, DiagnosticsDiagnostic } from "../diagnostics.ts";
import { Diagnostics, describeFirstFoldError } from "../diagnostics/front-end.ts";
import { CodesCode, codeMessage } from "../diagnostic-codes.ts";
import { InternalError } from "../diagnostics/shared.ts";
import type { SourceProvider } from "../load/source-provider.ts";
import type { Options } from "../options.ts";
import { KeyContext } from "../link/program-keys.ts";
import { InstalledPackages } from "../load/installed-packages.ts";
import { type OfProjectProgramFile, PerProject, ProgramFile, ProjectId } from "../load/project.ts";
import { IN_ARCHIVE, PACKAGES, PROMISED_TYPES, PROMISED_TYPES_PATH, TYPE_ROOT } from "../load/runtime-types.ts";
import { type Sources, parsedSource } from "../load/sources.ts";
import type { KnownHelpersLowered } from "../lower/index.ts";
import {
  moduleGraphIsFoundByComputedNamesAlone,
  moduleGraphIsModuleForm,
  moduleGraphIsPlaceholder,
  moduleGraphKind,
} from "../modules/graph.ts";
import type { ModuleGraph } from "../modules/plan.ts";
import { countFiles } from "../report/file-counts.ts";
import type { Outline } from "../report/outline.ts";
import type { StageClock, Statistics } from "../statistics.ts";
import { Archive, bunBuiltinSourcesNameOf, bunBuiltinSourcesRecords } from "../../builtin-sources/index.ts";
import { Step } from "../../bun-core/current-work.ts";
import { split } from "../../bun-core/string/immutable.ts";
import { BuiltinId } from "../../codegen/aot-builtin-ids.ts";
import { ModuleKind } from "../../codegen/aot-schema.ts";
import { Stage, StatisticId } from "../../codegen/aot-schema-interface.ts";
import { u32Cmp } from "../../common/answers.ts";
import { OfBuf, OfBufAndU32AndBooleanAndBoolean, OfBytes4 } from "../../common/manuals.ts";
import { CowKind, cowDeref, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { findReachedLibraryCode, lowerProjects } from "../../model/aot/compile.ts";
import { lowerOrRefuse } from "../../model/aot/compile/lower-stage.ts";
import { extendFromBoxes_LinkUnit } from "../../model/aot/ir/parallel.ts";
import type { LinkUnit } from "../../model/aot/link/unit.ts";
import type { LoweringInputs } from "../../model/aot/lower/context.ts";
import { workingOn } from "../../model/core/current-work.ts";
import type { Send } from "../../model/core/marker.ts";
import { fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { HashMap, Keys, ValuesMut } from "../../model/std/collections/hash/map.ts";
import { HashSet, Iter } from "../../model/std/collections/hash/set.ts";
import { DependencyTypeErrors } from "../../options-types/aot-options.ts";
import { extension } from "../../paths/index.ts";
import { type OfU32, missing } from "../../sema/atom.ts";
import { symbolIdIsSome } from "../../sema/bind/index.ts";
import { BindingTag, CommonJsVariable } from "../../sema/bind/runtime.ts";
import { type FunctionRef, type OfFunctionRef, type QueryStatistics, functionRefCmp } from "../../sema/check/aot/answers.ts";
import { DiagnosticClass } from "../../sema/check/aot/diagnostic-class.ts";
import { Effect, FileOrigin } from "../../sema/check/aot/diagnostic-effect.ts";
import { firstEarlyError, foundEarlyError } from "../../sema/check/aot/early-errors/report.ts";
import { LeftOutBodies } from "../../sema/check/aot/left-out-bodies.ts";
import { neverCheckedRanges } from "../../sema/check/errors-statements.ts";
import type { Checker } from "../../sema/check/flow.ts";
import { ranOutOfStack } from "../../sema/check/index.ts";
import { BuildDiagnostic, type CheckedProgram, CompileRequest, type RoleDecision } from "../../sema/driver/compile.ts";
import { saysThatNameIsNotFound } from "../../sema/driver/compile/effects.ts";
import { TextLocator } from "../../sema/driver/compile/locator.ts";
import type { PartsOfVisit } from "../../sema/driver/compile/parts.ts";
import { decideRoles, keepVerifiedRoles } from "../../sema/driver/compile/roles.ts";
import { Provided, fromNative } from "../../sema/driver/host.ts";
import {
  type ChosenThreads,
  Diagnostic as DriverDiagnostic,
  Incomplete,
  PlanOptions,
  type Report,
  Request,
  TaskSize,
  type ThreadCaches,
  checkProvidedThen,
  checkProvidedThen_HashSetHashSetVecU8AndU32AndBoolAndBoolFxBui2m4hbk,
  checkProvidedThen_UnitFn,
} from "../../sema/driver/index.ts";
import { type Diagnostic as SemaHirDiagnostic, DiagnosticKind, fileInIsInJsdoc } from "../../sema/hir.ts";
import { ImportSiteKindTag } from "../../sema/import-sites.ts";
import { Category, format, message } from "../../sema/messages.ts";
import { type FileId, type Files, OfFileId, fileIdCmp } from "../../sema/program.ts";
import { FileRole, filesAnalysis } from "../../sema/program/code-graph.ts";
import { filesMatchesOwnProjectChecks } from "../../sema/program/projects.ts";
import { ScriptKind } from "../../sema/resolve.ts";
import type { Session } from "../../sema/session.ts";
import { sharedSortUnstable } from "../../sema/util.ts";
import { GuardedBy } from "../../threading/guarded.ts";

/**
 * The errors that a name repeats another. TypeScript's types keep the halves of a surrogate pair apart where constants
 * join them, so `bun check` may see two names.
 */
const REPEATED_NAME_CODES: [u32, u32, u32, u32] = [1117, 1118, 2300, 2717];

export class LoweredUnit implements Value {
  constructor(
    readonly unit: Gc<Ref<LinkUnit>>,
    readonly diagnostics: Inline<Pinned<DiagnosticBuffer>>,
    readonly queries: Inline<Pinned<QueryStatistics>>,
    readonly functionsLowered: u64,
    readonly valuesLowered: u64,
    readonly knownHelpers: KnownHelpersLowered,
    readonly functionSourcesReparsed: u64,
    readonly writtenFunctionNames: Inline<Pinned<Buf>>,
    readonly thrownAtLoad: Pinned<Buf> | null,
  ) {}
}

/** How the build and the project itself see the files of a program. */
class ViewsOfProject implements Value {
  constructor(
    readonly readTextsOfBuild: () => Pinned<HashMap<Pinned<Buf>, Pinned<Buf>, typeof OfBuf>>,
    /**
     * A file of the program itself that both take for a module, in a project for which the build brings Bun's declarations.
     * An error of the build's view in such a file can hide a mistake that `bun check` reports, there or in another of them.
     */
    readonly isOwnModule: (a: FileId) => boolean,
    readonly listOwnModules: () => Pinned<HashMap<Pinned<Buf>, FileId, typeof OfBuf>>,
    /** The position is not in code that the executable leaves out: a function that nothing calls, a branch that never runs. */
    readonly isCheckedByBuild: (a: FileId, b: u32) => boolean,
  ) {}
}

export class DecidedProject implements Value {
  constructor(
    readonly roles: Inline<Pinned<RoleDecision>>,
    readonly filesToLower: Inline<Pinned<Vec<FileId>>>,
    readonly leftOutBodies: LeftOutBodies,
    /** `Checker.neverCheckedRanges` of the program's own files, where the build brings Bun's declarations. */
    readonly uncheckedRanges: Pinned<GuardedBy<Pinned<Vec<[FileId, u32, u32]>>, never>> | null,
    readonly firstReportedEarlyErrors: Inline<Pinned<Vec<[FileId, u32]>>>,
    readonly filesNestedTooDeeply: Inline<Pinned<Vec<FileId>>>,
    /** The files that failed to load and that only a Worker may start, with what failed. */
    readonly refusedFiles: Inline<Pinned<Vec<[FileId, Pinned<Buf>]>>>,
  ) {}

  moved(): DecidedProject {
    return new DecidedProject(
      this.roles.moved(),
      this.filesToLower.moved(),
      this.leftOutBodies,
      this.uncheckedRanges,
      this.firstReportedEarlyErrors.moved(),
      this.filesNestedTooDeeply.moved(),
      this.refusedFiles.moved(),
    );
  }

  firstReportedEarlyError(this: Pinned<DecidedProject>, file: FileId): Pinned<DriverDiagnostic> | null {
    const first = this.firstReportedEarlyErrors;
    const at = searchBy(first.all(), x => fileIdCmp(x[0], file));
    if (!!(at instanceof ThrownUsize)) return null;
    return this.roles.diagnostics.room[first.room[at][1]].diagnostic;
  }

  refusalOf(this: Pinned<DecidedProject>, file: FileId): Bytes | null {
    const refused = this.refusedFiles;
    const at = searchBy(refused.all(), x => fileIdCmp(x[0], file));
    if (!!(at instanceof ThrownUsize)) return null;
    return refused.room[at][1].bytes();
  }
}

class LoweredApplication implements Value {
  constructor(
    readonly decided: Pinned<PerProject<Pinned<DecidedProject>>>,
    readonly checked: Pinned<PerProject<Pinned<CheckedProgram<Pinned<LoweredUnit> | null>>>>,
  ) {}
}

export class ProjectToLower implements Value {
  constructor(
    public loaded: Pinned<LoadedProject>,
    readonly decided: Pinned<DecidedProject>,
    readonly keys: KeyContext,
    readonly inputs: Pinned<LoweringInputs>,
  ) {}

  static new(
    loaded: Pinned<LoadedBuild>,
    bound: BoundBuild,
    decided: Pinned<PerProject<Pinned<DecidedProject>>>,
    project: ProjectId,
    inputs: Pinned<LoweringInputs>,
    threads: usize,
    countsInstructions: boolean,
  ): Pinned<ProjectToLower> {
    return new ProjectToLower(
      loaded.project(project),
      decided.get(project),
      /* keys */ new KeyContext(project, bound.projects.get(project).graph),
      inputs,
    );
  }

  lowerCheckedFile(
    this: Pinned<ProjectToLower>,
    checker: Checker,
    file: FileId,
    parts: PartsOfVisit,
  ): Pinned<LoweredUnit> | null | undefined {
    const ranges = this.decided.uncheckedRanges;
    if (ranges !== null && this.loaded.loaded.origin(file) === FileOrigin.ProgramSource) {
      const all = neverCheckedRanges(checker);
      using made = ranges.lock();
      for (const item of all) made.unsynchronizedValue.push([file, item[0], item[1]]);
    }
    const path = this.loaded.loaded.files.module(file).path.pretty;
    const lowered = workingOn<Pinned<LoweredUnit> | null | undefined>(Step.Lower, path, () => lowerOrRefuse(this, checker, file, parts));
    return lowered;
  }

  cannotBeLowered(this: Pinned<ProjectToLower>, checker: Checker, file: FileId): boolean {
    "use inline";
    return (
      !isWellFormed(this.loaded.loaded.files, file) ||
      foundEarlyError(checker, file) ||
      this.decided.firstReportedEarlyError(file) !== null ||
      this.decided.roles.hasEarlyError(file)
    );
  }

  isNestedTooDeeplyToCheck(this: Pinned<ProjectToLower>, checker: Checker, file: FileId): boolean {
    const files = this.loaded.loaded.files;
    const nestedTooDeeply = this.decided.filesNestedTooDeeply;
    return (
      !(searchBy(nestedTooDeeply.all(), x => fileIdCmp(x, file)) instanceof ThrownUsize) ||
      (ranOutOfStack(checker) && !isFaultOfCompiler(incompleteRecordOf(files, file)))
    );
  }

  isCommonjsFileThatFoldingRefuses(this: Pinned<ProjectToLower>, file: FileId): boolean {
    return (
      moduleGraphKind(this.keys.graph, file) === ModuleKind.CommonJs && filesAnalysis(this.loaded.loaded.files, file).errors.length !== 0
    );
  }

  describeFirstError(this: Pinned<ProjectToLower>, checker: Checker, file: FileId): Pinned<Buf> | null {
    const files = this.loaded.loaded.files;
    const hir = files.hir(file);
    if (hir.ranOutOfStack || this.isNestedTooDeeplyToCheck(checker, file)) {
      const path = this.loaded.sources.publicPath(file);
      return codeMessage(CodesCode.FileNestedTooDeeply, [path]);
    }
    const atOffset = (sentence: Pinned<Buf>, offset: u32): Pinned<Buf> => {
      const locator = TextLocator.new(files.module(file).path.pretty, cowDeref_U8s(hir.text));
      return withPosition(sentence, locator.lineAndColumn(offset));
    };
    const isNoJavascript = (it: Pinned<SemaHirDiagnostic>): boolean => it.kind === DiagnosticKind.Js;
    const diagnostics = cowDeref<SemaHirDiagnostic, Records<SemaHirDiagnostic>>(hir.diagnostics);
    const ofParser =
      diagnostics.find(
        item => item.kind === DiagnosticKind.Parse && item.class_ === DiagnosticClass.EarlyError && !fileInIsInJsdoc(hir, item.start),
      ) ?? null;
    const first =
      ofParser ?? cowDeref<SemaHirDiagnostic, Records<SemaHirDiagnostic>>(hir.diagnostics).find(item => isNoJavascript(item)) ?? null;
    if (first !== null) {
      const category = message(first.code);
      if (category === null) return null;
      const template = category[1];
      const sentence = pinned(new Buf());
      format(sentence, template, first.args);
      return atOffset(sentence, first.start);
    }
    const earlyError = firstEarlyError(checker, file);
    if (earlyError !== null) {
      const [sentence, start] = earlyError;
      return atOffset(pinned(Buf.of(sentence)), start);
    }
    const firstFirstReportedEarlyError = this.decided.firstReportedEarlyError(file);
    if (firstFirstReportedEarlyError !== null) {
      const sentence = split(firstFirstReportedEarlyError.text.bytes(), letters("\n")).next();
      if (sentence === null) return null;
      return withPosition(Buf.of(sentence), [firstFirstReportedEarlyError.line, firstFirstReportedEarlyError.column]);
    }
    return describeFirstFoldError(this.loaded.view(), file);
  }
}

export class OutlinesOfFiles implements Value {
  constructor(readonly byFile: Pinned<HashMap<FileId, Pinned<Outline> | null | undefined, typeof OfU32>>) {}
}

export class Build implements Value {
  constructor(
    readonly options: Pinned<Options>,
    readonly provider: SourceProvider,
    readonly caches: ThreadCaches,
    public threads: usize,
    public chosenThreads: Pinned<ChosenThreads> | null,
    readonly platform: Platforms,
    readonly diagnostics: Inline<Pinned<Diagnostics>>,
    readonly clock: Inline<Pinned<StageClock>>,
    readonly statistics: Inline<Pinned<Statistics>>,
    readonly retiredSessions: Inline<Pinned<Vec<Pinned<Session>>>>,
    readonly leftovers: Inline<Pinned<Vec<Send>>>,
    readonly unreachedRuntimeFiles: Inline<Pinned<Vec<FileId>>>,
    readonly circularRuntimeFiles: Inline<Pinned<Vec<[FileId, u32]>>>,
    readonly writtenFunctionNames: Inline<Pinned<Buf>>,
    readonly outlines: Inline<Pinned<HashMap<ProgramFile, Pinned<Outline>, typeof OfProjectProgramFile>>>,
    /** Found while the host of the load is there. Said once it is known which code is left out. */
    readonly resolvesThatMiss: Inline<Pinned<Vec<Pinned<DiagnosticsDiagnostic>>>>,
    readonly missingNodeWorkers: Inline<Pinned<Vec<Pinned<DiagnosticsDiagnostic>>>>,
    /** The files that are compiled only because a Worker may start from one of them. Sorted. */
    readonly filesOfGuesses: Inline<Pinned<Vec<FileId>>>,
    /** Those of them that failed to load, and what failed. Sorted. */
    readonly refusedGuessedFiles: Inline<Pinned<Vec<[FileId, Pinned<Buf>]>>>,
    readonly startedWorkers: Inline<Pinned<StartedWorkers>>,
    public staysInCompiledFiles: boolean,
  ) {}

  checkAndLower(this: Pinned<Build>, loaded: Pinned<LoadedBuild>, bound: BoundBuild): Vec<LinkUnit> {
    this.clock.start(Stage.Check);
    const reached = findReachedLibraryCode(this, loaded, bound);
    const lowered = this.lowerApplication(loaded, bound, reached);
    const inParallel = buildParallelRunner(this);
    for (const project of [ProjectId.Application, ProjectId.Runtime] as const) {
      loaded.project(project).loaded.freeTrees(inParallel);
      loaded.project(project).loaded.freeChecker(inParallel);
    }
    const { decided, checked } = lowered;
    const files = loaded.project(ProjectId.Application).loaded.files;
    dropReportsOnUnloadableModules(files, bound.projects.application.graph, checked.application);
    dropErrorsOfModulesThatThrow(files, decided.application.roles, checked.application);
    const view = loaded.project(ProjectId.Application).view();
    const loweredUnits = checked.application.lowered.all();
    for (const [file, unit] of loweredUnits) {
      const sentence = thrownAtLoad(unit);
      if (sentence !== null && !(searchBy(this.filesOfGuesses.all(), x => fileIdCmp(x, file)) instanceof ThrownUsize)) {
        const warning = refuseGuessedFile(view, this.options.load.projectRoot.bytes(), file, sentence);
        this.diagnostics.add(view, warning);
      }
    }
    const unitCount = checked.application.lowered.length + checked.runtime.lowered.length;
    const units = pinned(roomy<LinkUnit>(unitCount));
    checked.map((project, checked2) => {
      this.reportProject(loaded, project, decided, checked2, units);
    });
    return units.moved();
  }

  lowerApplication(this: Pinned<Build>, loaded: Pinned<LoadedBuild>, bound: BoundBuild, reached: ReachedRuntimeCode): LoweredApplication {
    this.clock.start(Stage.Check);
    const runsTests = this.options.load.runsTests;
    const decided = loaded.projects.asRef().map((id: ProjectId, project: Pinned<LoadedProject>): Pinned<DecidedProject> => {
      const allCompiledFiles = project.loaded.files.codeGraph.compiledFiles;
      const leftOut = bound.projects.get(id).leftOut;
      const iterator: Pinned<Iter<FunctionRef>> = new Iter<FunctionRef>(leftOut.functions.all.all(), 0);
      const functions = pinned(new Vec<FunctionRef>());
      for (let next = iterator.next(); next !== null; next = iterator.next()) functions.push(next);
      sharedSortUnstable(functions.all(), functionRefCmp);
      functions.dedup((x, y) => x.equals(y));
      const leftOutBodies2 = new LeftOutBodies(functions.all(), []);
      const files = pinned(vecOf<u32>(leftOut.files.all().slice()));
      sharedSortUnstable<FileId>(files.all(), u32Cmp);
      files.dedup((x, y) => x === y);
      const leftOutBodies = new LeftOutBodies(leftOutBodies2.functions, files.all());
      let roles: Pinned<RoleDecision>;
      if (id === ProjectId.Application) {
        const graph = bound.projects.get(id).graph;
        const vec = pinned(new Vec<u32>());
        for (const allCompiledFile of allCompiledFiles) {
          if (!moduleGraphIsFoundByComputedNamesAlone(graph, allCompiledFile)) continue;
          vec.push(allCompiledFile);
        }
        project.loaded.leaveFilesToLoader(vec);
        const request = pinned(
          new CompileRequest(
            project.request.entryPoints,
            project.request.code,
            project.request.fold,
            project.request.atoms,
            project.request.libs,
            project.request.projectOrigin,
            project.request.threads,
            project.request.progress,
            leftOutBodies,
            project.request.discardsFirstVisits,
            project.request.order,
          ),
        );
        roles = decideRoles(project.loaded, new DynCodeHostAsHost(project.host), request, allCompiledFiles);
      } else {
        roles = keepVerifiedRoles(project.loaded, allCompiledFiles);
      }
      const graph = bound.projects.get(id).graph;
      const filesToLower = pinned(
        findFilesToLower(
          allCompiledFiles,
          roles,
          (file: FileId): boolean =>
            mayFailWhereLoaded(id, runsTests, graph, file) || project.loaded.origin(file) === FileOrigin.EvaluatedText,
        ),
      );
      filesToLower.retain(
        (given: FileId): boolean =>
          searchBy(leftOut.files.all(), x => fileIdCmp(x, given)) instanceof ThrownUsize || moduleGraphIsPlaceholder(graph, given),
      );
      const keepsUncheckedRanges = id === ProjectId.Application;
      const uncheckedRanges = keepsUncheckedRanges
        ? GuardedBy.new<Pinned<Vec<[FileId, u32, u32]>>, never>(new Vec<[u32, u32, u32]>())
        : null;
      const firstReportedEarlyErrors = pinned(findFirstReportedEarlyErrors(roles));
      const filesNestedTooDeeply = pinned(findFilesNestedTooDeeply(project.loaded.files, roles));
      const refusedFiles =
        id === ProjectId.Application
          ? pinned(vecOf<[u32, Pinned<Buf>]>(this.refusedGuessedFiles.all().map(x => [x[0], pinned(x[1].clone())])))
          : pinned(new Vec<[u32, Pinned<Buf>]>());
      return new DecidedProject(
        roles.moved(),
        filesToLower.moved(),
        leftOutBodies,
        uncheckedRanges,
        firstReportedEarlyErrors.moved(),
        filesNestedTooDeeply.moved(),
        refusedFiles.moved(),
      );
    });
    const filesToLower = decided.runtime.filesToLower;
    const all = filesToLower.all();
    const vec = pinned(new Vec<u32>());
    for (const item of all) {
      if (reached.withIsFileReached(item)) continue;
      vec.push(item);
    }
    this.unreachedRuntimeFiles.become(vec);
    sortPart(this.unreachedRuntimeFiles.room, 0, this.unreachedRuntimeFiles.length, (x, y) => fileIdCmp(x, y));
    filesToLower.retain((given: FileId): boolean => reached.withIsFileReached(given));
    this.clock.start(Stage.Lower);
    const leftOut = pinned(
      new PerProject<Pinned<HashSet<FunctionRef, typeof OfFunctionRef>>>(
        bound.projects.application.leftOut.functions.clone(),
        reached.leftOutFunctions.clone(),
      ),
    );
    const outlines: OutlinesOfFiles | null = null as OutlinesOfFiles | null;
    const checked = pinned(lowerProjects(this, loaded, bound, decided, leftOut, outlines));
    const outlinesOfFiless: Lasting<OutlinesOfFiles[]> = outlines !== null ? [outlines] : [];
    for (const part of outlinesOfFiless) {
      const iterator = pinned(part.byFile.intoIter());
      for (let next = iterator.nextFileId(); next !== null; next = iterator.nextFileId()) {
        const file = next[0];
        const outline = only(next[1][0]);
        const outline2 = outline[0];
        const outline3 = outline2 !== undefined ? outline2 : null;
        this.outlines.extendOutline(outline3 !== null ? [new ProgramFile(ProjectId.Application, file), outline3] : null);
      }
    }
    return new LoweredApplication(decided, checked);
  }

  reportProject(
    this: Pinned<Build>,
    loaded: Pinned<LoadedBuild>,
    project: ProjectId,
    decided: Pinned<PerProject<Pinned<DecidedProject>>>,
    checked: Pinned<CheckedProgram<Pinned<LoweredUnit> | null>>,
    units: Pinned<Vec<LinkUnit>>,
  ): void {
    const roles = decided.get(project).roles;
    const view = loaded.project(project).view();
    const host = loaded.project(project).host;
    const packages = InstalledPackages.new(host, this.options.load.projectRoot.bytes());
    this.reportCheckDiagnostics(
      recordsOver(recordsMade(roles.diagnostics.length, i => pinned(roles.diagnostics.room[i].clone()))),
      roles.incomplete.all(),
      packages,
    );
    const inParallel = buildParallelRunner(this);
    countFiles(this.statistics, view, roles, inParallel);
    if (this.options.aot.dependencyTypeErrors !== DependencyTypeErrors.NotChecked) {
      const program = loaded.project(project).loaded;
      const all = program.files.codeGraph.compiledFiles;
      let count = 0;
      for (const item of all) {
        if (!(
          program.origin(item) === FileOrigin.DependencySource &&
          roles.role(item) === FileRole.Checked &&
          !filesMatchesOwnProjectChecks(program.files, item)
        ))
          continue;
        count++;
      }
      this.statistics.count(StatisticId.DependencyFilesNotVerified, u64(count));
    }
    const found = checked.diagnostics;
    // A project that has Bun's declarations installed is held to them, as by tsc. What differs there too: a file that is a
    // script for the project is a module for the build, and a package is read by its source for a build. A warning is as
    // the build sees it: in a run of tests each would ask anew.
    const files = loaded.project(project).loaded.files;
    const bringsDeclarations = files.bringsDeclarations();
    const typeErrorsWarn = this.options.aot.typeErrorsWarn;
    const heldInMemory = this.options.load.inMemoryFiles;
    const readTextsOfBuild = (): Pinned<HashMap<Pinned<Buf>, Pinned<Buf>, typeof OfBuf>> => {
      const all = heldInMemory.all();
      const compiledFiles = files.codeGraph.compiledFiles;
      const map = pinned(HashMap.default2<Pinned<Buf>, Pinned<Buf>, typeof OfBuf>(OfBuf));
      for (const [path, text] of all) {
        const k = pinned(fromNative(path.bytes()));
        const v = pinned(text.clone());
        map.insert_4<Pinned<Buf>>(k, v);
      }
      for (const compiledFile of compiledFiles) {
        const path = files.module(compiledFile).path.pretty;
        const source = parsedSource(files, compiledFile);
        const isFileOnDisk = source !== null && source.pluginModule === null;
        let buf: [Pinned<Buf>, Pinned<Buf>] | null;
        if (isFileOnDisk && host.isPluginSource(path)) {
          const x = pinned(Buf.of(path));
          const source = host.readSource(path);
          const sourceBuf: Pinned<Buf> = source.kind === CowKind.Borrowed ? Buf.of(source.value) : source.value;
          buf = [x, sourceBuf];
        } else {
          buf = null;
        }
        if (buf === null) continue;
        const [k, v] = buf;
        map.insert_4<Pinned<Buf>>(k, v);
      }
      return map;
    };
    const x = decided.get(project);
    const { leftOutBodies, uncheckedRanges } = x;
    let uncheckedRanges2: Pinned<Vec<[FileId, u32, u32]>>;
    if (uncheckedRanges !== null) {
      using made = uncheckedRanges.lock();
      uncheckedRanges2 = pinned(made.unsynchronizedValue.taken());
    } else {
      uncheckedRanges2 = new Vec<[u32, u32, u32]>();
    }
    const uncheckedRanges22 = uncheckedRanges2;
    const program = loaded.project(project).loaded;
    const isOwnModule = (file: FileId): boolean => {
      if (!(
        program.origin(file) === FileOrigin.ProgramSource &&
        roles.role(file) === FileRole.Checked &&
        !files.hir(file).isScriptForProject &&
        !leftOutBodies.containsFile(file)
      ))
        return false;
      const source = parsedSource(files, file);
      return source !== null && source.pluginModule === null;
    };
    const listOwnModules = (): Pinned<HashMap<Pinned<Buf>, FileId, typeof OfBuf>> => {
      const all = files.codeGraph.compiledFiles;
      const map = pinned(HashMap.default2<Pinned<Buf>, FileId, typeof OfBuf>(OfBuf));
      for (const item of all) {
        if (!isOwnModule(item)) continue;
        const k = pinned(Buf.of(files.module(item).path.pretty));
        map.insert(k, item);
      }
      return map;
    };
    const isCheckedByBuild = (file: FileId, position: u32): boolean => {
      return !uncheckedRanges22.all().some(x => x[0] === file && position >= x[1] && position < x[2]);
    };
    const views = new ViewsOfProject(readTextsOfBuild, isOwnModule, listOwnModules, isCheckedByBuild);
    this.keepWhatProjectItselfReports(found, views, (it: Pinned<BuildDiagnostic>): boolean => {
      const file = it.diagnostic.file;
      const holds =
        bringsDeclarations ||
        (it.effect === Effect.StopsBuild && !typeErrorsWarn) ||
        holdsFor(
          it.diagnostic.code,
          code =>
            code === REPEATED_NAME_CODES[0] ||
            code === REPEATED_NAME_CODES[1] ||
            code === REPEATED_NAME_CODES[2] ||
            code === REPEATED_NAME_CODES[3],
        );
      return holds || (file !== null && files.hir(file).isScriptForProject);
    });
    this.reportCheckDiagnostics(found, checked.incomplete.all(), packages);
    this.diagnostics.addLoadMessages(loaded.messages);
    const loweredUnits = pinned(roomy<Gc<Ref<LinkUnit>>>(checked.lowered.length));
    const all = checked.lowered.all();
    for (const [file, lowered] of all) {
      if (lowered === null) {
        if (!this.diagnostics.hasErrors())
          this.diagnostics.addInternalError(new InternalError(Stage.Lower, Buf.ofText("a file was not lowered and has no error")));
        continue;
      }
      this.diagnostics.addBuffer(view, lowered.diagnostics.moved());
      if (project === ProjectId.Runtime && lowered.queries.closedCycles !== 0)
        this.circularRuntimeFiles.push([file, lowered.queries.closedCycles]);
      const statistics = this.statistics;
      statistics.count(StatisticId.FunctionsLowered, lowered.functionsLowered);
      statistics.count(StatisticId.ValuesLowered, lowered.valuesLowered);
      const knownHelpers = lowered.knownHelpers;
      statistics.count(StatisticId.KnownHelperFunctions, knownHelpers.functions);
      statistics.count(StatisticId.KnownHelperCalls, knownHelpers.calls);
      statistics.count(StatisticId.FunctionSourcesReparsed, lowered.functionSourcesReparsed);
      this.writtenFunctionNames.add(lowered.writtenFunctionNames.bytes());
      loweredUnits.push(lowered.unit);
    }
    extendFromBoxes_LinkUnit(units, loweredUnits, inParallel);
  }

  threadsToLower(this: Pinned<Build>, files: Files, filesToLower: Lasting<FileId[]>): usize {
    let sum: usize = 0;
    for (const item of filesToLower) sum += cowDeref_U8s(files.hir(item).text).length;
    const useful = divCeil(sum, SOURCE_BYTES_PER_THREAD);
    const useful2 = useful !== 0 ? useful : 1;
    if (this.options.aot.threadCount !== null) return this.threads;
    const threads = this.threads;
    return orderOf(useful2, threads) < 0 ? useful2 : threads;
  }

  /**
   * A build checks under a view of its own: with Bun's declarations where the project names none, with options that it
   * forces, with every file a module. What it finds there is the program's mistake only if `bun check` finds it too,
   * under the project's own configuration and the types that it has installed: an error at the same place.
   * Nothing is asked where the build has found nothing, so a build without an error loads and parses nothing twice.
   *
   * An error that only the build's view has can hide a mistake: of two wrong arguments only the first is reported, and a
   * member that isn't found has a type that fits everywhere, in the files that import it too. So where such an error is
   * dropped, what `bun check` reports in the program's own modules is reported in its place. Without Bun's declarations
   * `bun check` also reports what only comes of their absence, so only an error that it still reports once it is given
   * them counts.
   */
  keepWhatProjectItselfReports(
    this: Pinned<Build>,
    diagnostics: Pinned<Records<BuildDiagnostic>>,
    views: ViewsOfProject,
    isSeenOtherwiseByProject: (a: Pinned<BuildDiagnostic>) => boolean,
  ): void {
    const readTextsOfBuild = views.readTextsOfBuild;
    const isAsked = (it: Pinned<BuildDiagnostic>): boolean => {
      const class2 = it.diagnostic.class_;
      let isAboutTypes: boolean;
      if (class2 === DiagnosticClass.Semantic || class2 === DiagnosticClass.MissingDeclaration || class2 === DiagnosticClass.Style) {
        isAboutTypes = true;
      } else if (class2 === DiagnosticClass.TypeScriptGrammar) {
        const code = it.diagnostic.code;
        isAboutTypes =
          code === REPEATED_NAME_CODES[0] ||
          code === REPEATED_NAME_CODES[1] ||
          code === REPEATED_NAME_CODES[2] ||
          code === REPEATED_NAME_CODES[3];
      } else {
        isAboutTypes = false;
      }
      const holds = isAboutTypes && (it.effect === Effect.StopsBuild || it.effect === Effect.Warns);
      return holds && it.diagnostic.path.length !== 0 && isSeenOtherwiseByProject(it);
    };
    const all = diagnostics.all();
    const paths = pinned(new Vec<Pinned<Buf>>());
    for (const item of all) {
      if (!isAsked(item)) continue;
      paths.push(item.diagnostic.path.clone());
    }
    if (paths.length === 0) return;
    sortPart(paths.room, 0, paths.length, (x, y) => orderOfBytes(x.bytes(), y.bytes()));
    paths.dedup((x, y) => isSame(x.bytes(), y.bytes()));
    const hasNoExtension = (path: Pinned<Buf>): boolean => extension(path.bytes()).length === 0;
    const bufs = paths.all();
    const scriptKinds = pinned(new Vec<[Pinned<Buf>, ScriptKind]>());
    for (const buf of bufs) {
      if (!hasNoExtension(buf)) continue;
      scriptKinds.push([buf.clone(), ScriptKind.Ts]);
    }
    // tsc knows no condition "aot": of a package that offers its source to a build it reads the declarations. A package that
    // has none is `any` to tsc, so nothing could be asked about a use of it: its source is read there too.
    const bufs2 = this.options.code.customConditions.all();
    const conditions = pinned(new Vec<Bytes>());
    conditions.reserve(bufs2.length);
    for (const item of bufs2) conditions.push(kept(item.bytes()));
    const promisedTypes = (): [Pinned<Buf>, Pinned<Buf>] => {
      const path = pinned(Buf.of(PROMISED_TYPES_PATH));
      return [path, Buf.of(PROMISED_TYPES)];
    };
    const readTextsOfBuild2 = (): Pinned<HashMap<Pinned<Buf>, Pinned<Buf>, typeof OfBuf>> => {
      const texts = readTextsOfBuild();
      texts.extendBuf([promisedTypes()]);
      return texts;
    };
    const tsconfigOverride = this.options.code.tsconfigOverride;
    const request = pinned(
      new Request(
        /* cwd */ this.options.code.workingDirectory.bytes(),
        /* project */ tsconfigOverride !== null ? tsconfigOverride.bytes() : null,
        /* listedProjects */ null,
        /* build */ false,
        /* errors */ [],
        paths.all(),
        /* areEntryPoints */ false,
        scriptKinds.all(),
        /* scriptKindsByExtension */ [],
        conditions.all(),
        /* compilerOptions */ [],
        this.threads,
        this.options.typescriptLibs,
        /* progress */ null,
        /* order */ 1,
        new PlanOptions(
          TaskSize.ByCost,
          /* discardsFirstVisits */ false,
          /* afterFileOnlyForCheckedFiles */ false,
          /* checksOnlyRequestedPaths */ true,
          /* reportsOnlyRequestedPaths */ false,
          /* timesFiles */ false,
          /* takesDefaultsOfTsc */ true,
          /* typeRootOfLastResort */ null,
          /* declarationsOfLastResort */ PROMISED_TYPES_PATH,
          /* takesAotSourcesLast */ true,
          /* readsSourcesOfReferences */ false,
          /* usesProjectDirectoryAsCwd */ false,
          /* skipsFileDiagnostics */ false,
          /* staysInsidePackage */ false,
          /* requiresIncludingProject */ false,
          /* projectIsFallback */ false,
          /* rejectsBrokenConfigurations */ false,
          /* prefersProjectTypescriptLibs */ false,
          /* sharesEveryFile */ true,
          /* onlyGlobals */ false,
          /* memory */ 0,
        ),
        /* stopsLikeTsc */ false,
        /* usesTypescriptWording */ false,
        /* afterFile */ null,
      ),
    );
    // Which error a mistake gets depends on the types in sight (a suggestion, the number of overloads), and the two views
    // differ in those. That a name is not found says nothing of another error at its place.
    const placeOf2 = (it: Pinned<DriverDiagnostic>): [Pinned<Buf>, u32, boolean, boolean] => {
      const isAboutName = saysThatNameIsNotFound(it.code);
      const isStyle = it.class_ === DiagnosticClass.Style;
      return [it.path.clone(), it.start, isAboutName, isStyle];
    };
    // Nothing can be asked about a file that `bun check` does not find (a plugin may have made it), nor about one where an
    // import of the program's own file fails for want of its extension, under `node16`: what that brings is `any` there,
    // and tsc refuses such a program.
    const needsExtension = (it: Pinned<DriverDiagnostic>): boolean => {
      if (it.code === 2834 || it.code === 2835) return true;
      return false;
    };
    // What a dropped error can hide is a mistake in the types. What `bun check` says of the project's files and of tsc's output is none.
    const canBeMistake = (it: Pinned<DriverDiagnostic>): boolean => {
      if (it.class_ !== DiagnosticClass.Semantic) return false;
      const place = placeOf2(it);
      return !place[2] && !place[3];
    };
    // By file: where an error about something other than a name starts, and the furthest end of those up to it.
    const spans = pinned(HashMap.default2<Pinned<Buf>, Pinned<Vec<[u32, u32]>>, typeof OfBuf>(OfBuf));
    const reportedByProject = pinned(new Records<DriverDiagnostic>());
    const alreadyRead = readTextsOfBuild2();
    const provided = pinned(
      new Provided(
        alreadyRead.moved(),
        /* beforeRead */ null,
        /* scriptsOfPage */ null,
        /* keepsByteOrderMarks */ false,
        /* endsTheProcess */ false,
      ),
    );
    const hashSet: [
      Pinned<HashSet<[Pinned<Buf>, u32, boolean, boolean], typeof OfBufAndU32AndBooleanAndBoolean>>,
      Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>,
    ] = checkProvidedThen<
      [
        Pinned<HashSet<[Pinned<Buf>, u32, boolean, boolean], typeof OfBufAndU32AndBooleanAndBoolean>>,
        Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>,
      ]
    >(
      request,
      provided,
      (
        report: Pinned<Report>,
      ): [
        Pinned<HashSet<[Pinned<Buf>, u32, boolean, boolean], typeof OfBufAndU32AndBooleanAndBoolean>>,
        Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>,
      ] => {
        const diagnostics = report.diagnostics.all();
        for (const diagnostic of diagnostics) {
          if (diagnostic.category !== Category.Error) continue;
          const place = placeOf2(diagnostic);
          if (!place[2] && !place[3]) {
            const path = place[0];
            const x = spans.getOrInsertWith(path, () => new Vec<[u32, u32]>());
            x.push([diagnostic.start, diagnostic.end]);
          }
        }
        for (const diagnostic of diagnostics) {
          if (diagnostic.category !== Category.Error) continue;
          if (!canBeMistake(diagnostic)) continue;
          reportedByProject.push(diagnostic.clone());
        }
        const notFound = report.filesChecked < paths.length ? paths : null;
        const bufs: Lasting<Pinned<Vec<Pinned<Buf>>>[]> = notFound !== null ? [notFound] : [];
        const set = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
        for (const diagnostic of diagnostics) {
          if (diagnostic.category !== Category.Error) continue;
          if (!needsExtension(diagnostic)) continue;
          const value = pinned(diagnostic.path.clone());
          set.insert(value);
        }
        for (const part of bufs) {
          for (const value of part.all()) {
            const value2 = pinned(value.clone());
            set.insert(value2);
          }
        }
        const set2 = pinned(
          HashSet.default2<[Pinned<Buf>, u32, boolean, boolean], typeof OfBufAndU32AndBooleanAndBoolean>(OfBufAndU32AndBooleanAndBoolean),
        );
        for (const diagnostic of diagnostics) {
          if (diagnostic.category !== Category.Error) continue;
          const value = placeOf2(diagnostic);
          set2.insert(value);
        }
        return [set2, set];
      },
    );
    const [reported, unasked] = hashSet;
    const spansAll = spans.rows.values.all();
    const iterator: Pinned<ValuesMut<Pinned<Buf>, Pinned<Vec<[u32, u32]>>, Pinned<Vec<[u32, u32]>>>> = new ValuesMut<
      Pinned<Buf>,
      Pinned<Vec<[u32, u32]>>,
      Pinned<Vec<[u32, u32]>>
    >(spansAll);
    for (;;) {
      const left = iterator.inner;
      if (left.length > 0) iterator.inner = subarray(left, 1);
      if (left.length === 0) break;
      const spans = left[0];
      sortPart(spans.room, 0, spans.length, (x, y) => {
        const x2 = x[0];
        const x3 = y[0];
        const x4 = x[1];
        const x5 = y[1];
        return orderOf(x2, x3) || orderOf(x4, x5);
      });
      let furthest: u32 = 0;
      const all = spans.all();
      for (let i = 0; i < all.length; i++) {
        const item = all[i];
        furthest = Math.max(furthest, all[i][1]);
        all[i] = [all[i][0], furthest];
      }
    }
    // In a build every file is a module, so it does not find a name that scripts of the project share. `bun check` finds it
    // and says what is wrong with its use: an error that holds the name.
    const isHeld = (found: Pinned<DriverDiagnostic>): boolean => {
      const spans2 = spans.lookUp(found.path);
      if (spans2 === undefined) return false;
      const until = partitionPoint(spans2.room, 0, spans2.length, ([start]) => {
        return start <= found.start;
      });
      return until > 0 && found.end <= spans2.room[until - 1][1];
    };
    let hasDroppedError: boolean = false;
    diagnostics.retain(it => {
      const found = it.diagnostic;
      let isAsked2 = !isAsked(it);
      if (!isAsked2) {
        isAsked2 = unasked.has(found.path);
      }
      let holds = isAsked2;
      if (!holds) {
        const value = placeOf2(found);
        const state = fxBuildHasherBuildHasher();
        const buffer = value[0];
        state.writeUsize(buffer.length);
        state.write(buffer.bytes());
        state.writeU32(value[1]);
        state.writeU8(bitOf(value[2]));
        state.writeU8(bitOf(value[3]));
        holds =
          reported.places.find(state.finish(), i => {
            const item = reported.all.room[i];
            const buffer = item[0];
            const buffer2 = value[0];
            return isSame(buffer.bytes(), buffer2.bytes()) && item[1] === value[1] && item[2] === value[2] && item[3] === value[3];
          }) !== null;
      }
      const isKept = holds || (placeOf2(found)[2] && isHeld(found));
      // A name that the build doesn't find and the project does is one that only the DOM declares. The build knows nothing
      // of its type, so it misses a wrong use of one.
      const holds2 =
        !isKept && it.effect === Effect.StopsBuild && !placeOf2(found)[2] && found.file !== null && views.isOwnModule(found.file);
      hasDroppedError ||= holds2;
      return isKept;
    });
    if (!hasDroppedError) return;
    const ownModules = views.listOwnModules();
    const keys: Pinned<Keys<Pinned<Buf>, FileId, u32>> = new Keys<Pinned<Buf>, FileId, u32>(ownModules.iter<u32, u32>());
    const others = pinned(new Vec<Pinned<Buf>>());
    for (let next = keys.next(); next !== null; next = keys.next()) others.push(next.clone());
    others.retain(path => searchBy(paths.all(), x => orderOfBytes(x.bytes(), path.bytes())) instanceof ThrownUsize);
    sortPart(others.room, 0, others.length, (x, y) => orderOfBytes(x.bytes(), y.bytes()));
    if (others.length !== 0) {
      const alreadyRead = readTextsOfBuild2();
      const provided = pinned(
        new Provided(
          alreadyRead.moved(),
          /* beforeRead */ null,
          /* scriptsOfPage */ null,
          /* keepsByteOrderMarks */ false,
          /* endsTheProcess */ false,
        ),
      );
      const request2 = pinned(
        new Request(
          request.cwd,
          request.project,
          request.listedProjects,
          request.build,
          request.errors,
          /* paths */ others.all(),
          request.areEntryPoints,
          request.scriptKinds,
          request.scriptKindsByExtension,
          request.conditions,
          request.compilerOptions,
          request.threads,
          request.libs,
          request.progress,
          request.order,
          request.planOptions,
          request.stopsLikeTsc,
          request.usesTypescriptWording,
          request.afterFile,
        ),
      );
      checkProvidedThen_UnitFn(request2, provided, report => {
        for (const diagnostic of report.diagnostics.all()) {
          if (diagnostic.category !== Category.Error) continue;
          if (!canBeMistake(diagnostic)) continue;
          reportedByProject.push(diagnostic.clone());
        }
      });
    }
    const reportedByProjectDiagnostics = reportedByProject.all();
    const set = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
    for (const reportedByProjectDiagnostic of reportedByProjectDiagnostics) {
      if (!needsExtension(reportedByProjectDiagnostic)) continue;
      const value = pinned(reportedByProjectDiagnostic.path.clone());
      set.insert(value);
    }
    const buildDiagnostics = diagnostics.all();
    const set2 = pinned(
      HashSet.default2<[Pinned<Buf>, u32, boolean, boolean], typeof OfBufAndU32AndBooleanAndBoolean>(OfBufAndU32AndBooleanAndBoolean),
    );
    for (const buildDiagnostic of buildDiagnostics) {
      const value = placeOf2(buildDiagnostic.diagnostic);
      set2.insert(value);
    }
    reportedByProject.retain(it => {
      const value = placeOf2(it);
      const state = fxBuildHasherBuildHasher();
      const buffer = value[0];
      state.writeUsize(buffer.length);
      state.write(buffer.bytes());
      state.writeU32(value[1]);
      state.writeU8(bitOf(value[2]));
      state.writeU8(bitOf(value[3]));
      let holds = !(
        set2.places.find(state.finish(), i => {
          const item = set2.all.room[i];
          const buffer = item[0];
          const buffer2 = value[0];
          return isSame(buffer.bytes(), buffer2.bytes()) && item[1] === value[1] && item[2] === value[2] && item[3] === value[3];
        }) !== null
      );
      if (holds) {
        holds = !unasked.has(it.path);
      }
      if (!holds) return false;
      if (set.has(it.path)) return false;
      const ownModulesIsSame = ownModules.lookUp(it.path);
      return ownModulesIsSame !== undefined && views.isCheckedByBuild(ownModulesIsSame, it.start);
    });
    if (reportedByProject.length === 0) return;
    const diagnostics2 = reportedByProject.all();
    const candidates = pinned(new Vec<Pinned<Buf>>());
    candidates.reserve(diagnostics2.length);
    for (const item of diagnostics2) candidates.push(item.path.clone());
    sortPart(candidates.room, 0, candidates.length, (x, y) => orderOfBytes(x.bytes(), y.bytes()));
    candidates.dedup((x, y) => isSame(x.bytes(), y.bytes()));
    const alreadyRead2 = readTextsOfBuild2();
    const records = bunBuiltinSourcesRecords();
    const first = partitionPoint(records, 0, records.length, record => orderOfBytes(bunBuiltinSourcesNameOf(record), IN_ARCHIVE) < 0);
    for (let i = first; i < records.length; i++) {
      const name = bunBuiltinSourcesNameOf(records[i]);
      if (!startsWith(name, IN_ARCHIVE)) break;
      const f = (name: Bytes): [Pinned<Buf>, Pinned<Buf>] | null => {
        const path = pinned(concat(PACKAGES, name.subarray(IN_ARCHIVE.length)));
        const read = Archive.read(name);
        if (read === null) return null;
        return [path, read];
      };
      const buf = f(name);
      if (buf === null) continue;
      const [k, v] = buf;
      alreadyRead2.insert_4<Pinned<Buf>>(k, v);
    }
    const provided2 = pinned(
      new Provided(
        alreadyRead2.moved(),
        /* beforeRead */ null,
        /* scriptsOfPage */ null,
        /* keepsByteOrderMarks */ false,
        /* endsTheProcess */ false,
      ),
    );
    // The libraries are the build's: without a configuration file they don't have the DOM.
    const request2 = pinned(
      new Request(
        request.cwd,
        request.project,
        request.listedProjects,
        request.build,
        request.errors,
        /* paths */ candidates.all(),
        request.areEntryPoints,
        request.scriptKinds,
        request.scriptKindsByExtension,
        request.conditions,
        request.compilerOptions,
        request.threads,
        request.libs,
        request.progress,
        request.order,
        new PlanOptions(
          request.planOptions.taskSize,
          request.planOptions.discardsFirstVisits,
          request.planOptions.afterFileOnlyForCheckedFiles,
          request.planOptions.checksOnlyRequestedPaths,
          request.planOptions.reportsOnlyRequestedPaths,
          request.planOptions.timesFiles,
          /* takesDefaultsOfTsc */ false,
          TYPE_ROOT,
          request.planOptions.declarationsOfLastResort,
          request.planOptions.takesAotSourcesLast,
          request.planOptions.readsSourcesOfReferences,
          request.planOptions.usesProjectDirectoryAsCwd,
          request.planOptions.skipsFileDiagnostics,
          request.planOptions.staysInsidePackage,
          request.planOptions.requiresIncludingProject,
          request.planOptions.projectIsFallback,
          request.planOptions.rejectsBrokenConfigurations,
          request.planOptions.prefersProjectTypescriptLibs,
          request.planOptions.sharesEveryFile,
          request.planOptions.onlyGlobals,
          request.planOptions.memory,
        ),
        request.stopsLikeTsc,
        request.usesTypescriptWording,
        request.afterFile,
      ),
    );
    const reportedWithBunTypes: Pinned<HashSet<[Pinned<Buf>, u32, boolean, boolean], typeof OfBufAndU32AndBooleanAndBoolean>> =
      checkProvidedThen_HashSetHashSetVecU8AndU32AndBoolAndBoolFxBui2m4hbk(request2, provided2, report => {
        const diagnostics = report.diagnostics.all();
        const set2 = pinned(
          HashSet.default2<[Pinned<Buf>, u32, boolean, boolean], typeof OfBufAndU32AndBooleanAndBoolean>(OfBufAndU32AndBooleanAndBoolean),
        );
        for (const diagnostic of diagnostics) {
          if (diagnostic.category !== Category.Error) continue;
          const value = placeOf2(diagnostic);
          set2.insert(value);
        }
        return set2;
      });
    for (const item of reportedByProject.all()) {
      const value = placeOf2(item);
      const state = fxBuildHasherBuildHasher();
      const buffer = value[0];
      state.writeUsize(buffer.length);
      state.write(buffer.bytes());
      state.writeU32(value[1]);
      state.writeU8(bitOf(value[2]));
      state.writeU8(bitOf(value[3]));
      if (
        reportedWithBunTypes.places.find(state.finish(), i => {
          const item = reportedWithBunTypes.all.room[i];
          const buffer = item[0];
          const buffer2 = value[0];
          return isSame(buffer.bytes(), buffer2.bytes()) && item[1] === value[1] && item[2] === value[2] && item[3] === value[3];
        }) !== null
      ) {
        const file = ownModules.get(item.path);
        diagnostics.push(
          new BuildDiagnostic(
            new DriverDiagnostic(
              item.path.moved(),
              item.start,
              item.end,
              item.hasUndefinedRange,
              item.line,
              item.column,
              item.endLine,
              item.endColumn,
              item.code,
              item.category,
              item.text.moved(),
              item.args,
              item.messageChain.moved(),
              item.source.moved(),
              item.sourceLine,
              item.related.moved(),
              item.project,
              item.class_,
              item.subject,
              file,
            ),
            Effect.StopsBuild,
          ),
        );
      }
    }
  }

  reportCheckDiagnostics(
    this: Pinned<Build>,
    diagnostics: Pinned<Records<BuildDiagnostic>>,
    incomplete: Lasting<Incomplete[]>,
    packages: InstalledPackages,
  ): void {
    if (this.options.aot.typeErrorsWarn) {
      for (const diagnostic of diagnostics.all()) {
        if (diagnostic.effect === Effect.StopsBuild && diagnostic.diagnostic.class_ !== DiagnosticClass.EarlyError)
          diagnostic.effect = Effect.Warns;
      }
    }
    const isOfDependency = (reported: Pinned<BuildDiagnostic>): boolean => reported.effect === Effect.WithdrawsTrust;
    switch (this.options.aot.dependencyTypeErrors) {
      case DependencyTypeErrors.NotChecked:
        break;
      case DependencyTypeErrors.Listed:
        for (const diagnostic of diagnostics.all()) {
          if (!isOfDependency(diagnostic)) continue;
          diagnostic.effect = Effect.StopsBuild;
        }
        break;
      default: {
        const all = diagnostics.all();
        const yes = pinned(new Records<BuildDiagnostic>());
        const no = pinned(new Records<BuildDiagnostic>());
        for (const item of all) {
          if (isOfDependency(item)) yes.push(item);
          else no.push(item);
        }
        diagnostics = no;
        const fileCount = this.diagnostics.addDependencyTypeErrors(yes.all(), packages);
        this.statistics.count(StatisticId.DependencyFilesNotVerified, u64(fileCount));
        break;
      }
    }
    this.diagnostics.addBuildDiagnostics(Stage.Check, diagnostics);
    this.diagnostics.addIncompleteFiles(incomplete);
  }
}

const SOURCE_BYTES_PER_THREAD: usize = 0x100 << 10;

export function readsSourcePaths(files: Files, sources: Pinned<Sources>, inParallel: (a: usize, b: (a: usize) => void) => void): boolean {
  const readsSourcePath = (file: FileId): boolean => {
    if (!sources.hasSourcePath(file)) return false;
    const decisions = filesAnalysis(files, file).decisions;
    const asksForFileNames = parsedSource(files, file)?.builtins.mentioned.includes(BuiltinId.NodeModule_resolveFilename) === true;
    const all = files.bound(file).identBindings();
    const importSites = filesAnalysis(files, file).importSites;
    let holds: boolean =
      asksForFileNames ||
      all.some(([name, binding]) => {
        return (
          binding.kind === BindingTag.CommonJs &&
          (binding.value === CommonJsVariable.Filename || binding.value === CommonJsVariable.Dirname) &&
          !decisions.isDeadExpr(name)
        );
      });
    if (!holds) {
      const found = importSites.some(item => {
        const kind = item.kind;
        return kind.kind === ImportSiteKindTag.RequireResolve && !decisions.isDeadExpr(kind.value);
      });
      holds = found;
    }
    return holds;
  };
  const isFound = only(false);
  const count = Math.trunc((files.codeGraph.compiledFiles.length + 0x100 - 1) / 0x100);
  const chunks = pinned(new Vec<Lasting<u32[]>>());
  chunks.reserve(count);
  for (let i = 0; i < count; i++) {
    chunks.push(subarray(files.codeGraph.compiledFiles, i * 0x100, Math.min(i * 0x100 + 0x100, files.codeGraph.compiledFiles.length)));
  }
  inParallel(chunks.length, chunk => {
    const chunksChunk = chunks.room[chunk];
    if (!isFound[0] && chunksChunk.some(x => readsSourcePath(x))) {
      isFound[0] = true;
      return;
    }
  });
  return isFound[0];
}

export function mayFailWhereLoaded(project: ProjectId, runsTests: boolean, graph: ModuleGraph, file: FileId): boolean {
  "use inline";
  return (
    project === ProjectId.Application &&
    (runsTests || moduleGraphIsFoundByComputedNamesAlone(graph, file) || moduleGraphIsModuleForm(graph, file))
  );
}

function findFilesToLower(
  compiledFiles: Lasting<FileId[]>,
  roles: Pinned<RoleDecision>,
  mayFailWhereLoaded: (a: FileId) => boolean,
): Vec<FileId> {
  "use inline";
  const all = pinned(new Vec<u32>());
  for (const compiledFile of compiledFiles) {
    if (!(!roles.hasEarlyError(compiledFile) || mayFailWhereLoaded(compiledFile))) continue;
    all.push(compiledFile);
  }
  return all.moved();
}

function findFirstReportedEarlyErrors(roles: Pinned<RoleDecision>): Vec<[FileId, u32]> {
  const all = roles.diagnostics.all();
  const count = all.length;
  const first = pinned(new Vec<[u32, u32]>());
  for (let item = 0; item < count; item++) {
    const it = all[item];
    if (it.diagnostic.class_ !== DiagnosticClass.EarlyError) continue;
    const f = (given: [u32, Pinned<BuildDiagnostic>]): [FileId, u32] | null => {
      const at = given[0];
      const file = given[1].diagnostic.file;
      if (file === null) return null;
      return [file, at];
    };
    const fileId = f([item, it]);
    if (fileId === null) continue;
    first.push(fileId);
  }
  sortPart(first.room, 0, first.length, (x, y) => {
    const x2 = x[1];
    const x3 = y[1];
    return fileIdCmp(x[0], y[0]) || orderOf(x2, x3);
  });
  first.dedup((x, y) => x[0] === y[0]);
  return first.moved();
}

function findFilesNestedTooDeeply(files: Files, roles: Pinned<RoleDecision>): Vec<FileId> {
  const all = roles.incomplete.all();
  const set = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
  for (const value of all) {
    if (isFaultOfCompiler(value)) continue;
    set.insert(value.path.bytes());
  }
  if (set.all.length === 0) return new Vec<u32>();
  const compiledFiles = files.codeGraph.compiledFiles;
  const found = pinned(new Vec<u32>());
  for (const compiledFile of compiledFiles) {
    const value = files.module(compiledFile).path.pretty;
    if (!set.has(value)) continue;
    found.push(compiledFile);
  }
  sortPart(found.room, 0, found.length, (x, y) => fileIdCmp(x, y));
  return found.moved();
}

function dropReportsOnUnloadableModules(
  files: Files,
  graph: ModuleGraph,
  checked: Pinned<CheckedProgram<Pinned<LoweredUnit> | null>>,
): void {
  const isLowered = (file: FileId): boolean => {
    const found = searchBy(checked.lowered.all(), x => fileIdCmp(x[0], file));
    return !(found instanceof ThrownUsize) && checked.lowered.room[found][1] !== null;
  };
  const all = graph.loadFailures.all();
  const set = pinned(HashSet.default2<FileId, typeof OfFileId>(OfFileId));
  for (const [value] of all) {
    if (!isLowered(value)) continue;
    set.insert(value);
  }
  const iterator: Pinned<Iter<FileId>> = new Iter<FileId>(set.all.all(), 0);
  const set2 = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
  for (let next: FileId | null = iterator.next(); next !== null; next = iterator.next()) set2.insert(files.module(next).path.pretty);
  if (set2.all.length !== 0) {
    checked.diagnostics.retain(reported => {
      const file = reported.diagnostic.file;
      if (file !== null) {
        return !set.has(file);
      }
      return !set2.has(reported.diagnostic.path.bytes());
    });
  }
}

function thrownAtLoad(unit: Pinned<LoweredUnit> | null): Bytes | null {
  "use inline";
  if (unit === null) return null;
  const unitThrownAtLoad = unit.thrownAtLoad;
  return unitThrownAtLoad !== null ? unitThrownAtLoad.bytes() : null;
}

function dropErrorsOfModulesThatThrow(
  files: Files,
  roles: Pinned<RoleDecision>,
  checked: Pinned<CheckedProgram<Pinned<LoweredUnit> | null>>,
): void {
  const all = checked.lowered.all();
  const throwing = pinned(new Vec<u32>());
  for (const item of all) {
    const unit = item[1];
    if (thrownAtLoad(unit) === null) continue;
    throwing.push(item[0]);
  }
  if (throwing.length === 0) return;
  const throws = (file: FileId): boolean => !(searchBy(throwing.all(), x => fileIdCmp(x, file)) instanceof ThrownUsize);
  const isKept = (reported: Pinned<BuildDiagnostic>): boolean => {
    return reported.effect !== Effect.StopsBuild || !(reported.diagnostic.file !== null && throws(reported.diagnostic.file));
  };
  roles.diagnostics.retain(isKept);
  checked.diagnostics.retain(isKept);
  const throwingAll = throwing.all();
  const set = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
  for (const item of throwingAll) set.insert(files.module(item).path.pretty);
  const isKept2 = (file: Incomplete): boolean => !set.has(file.path.bytes()) || isFaultOfCompiler(file);
  roles.incomplete.retain(isKept2);
  checked.incomplete.retain(isKept2);
}

function isFaultOfCompiler(file: Incomplete): boolean {
  "use inline";
  const reported = Diagnostics.new();
  reported.addIncompleteFiles([file]);
  return reported.hasInternalErrors();
}

function incompleteRecordOf(files: Files, file: FileId): Incomplete {
  const hir = files.hir(file);
  return new Incomplete(
    Buf.of(files.module(file).path.pretty),
    /* isNestedTooDeeply */ hir.ranOutOfStack,
    hir.ranOutOfStack ? 0 : hir.deepestNesting(),
    /* nestedTooDeeplyAt */ null,
  );
}

function isWellFormed(files: Files, file: FileId): boolean {
  const hir = files.hir(file);
  const bound = files.bound(file);
  const all = bound.classSymbol;
  const diagnostics = cowDeref<SemaHirDiagnostic, Records<SemaHirDiagnostic>>(hir.diagnostics);
  const found =
    diagnostics.find(
      item => item.kind === DiagnosticKind.Parse && item.class_ === DiagnosticClass.EarlyError && !fileInIsInJsdoc(hir, item.start),
    ) ?? null;
  return found === null && !hir.ranOutOfStack && !all.some(x => symbolIdIsSome(x) && bound.symbol(x).name === missing);
}

function withPosition(sentence: Pinned<Buf>, given: [u32, u32]): Buf {
  "use inline";
  const [line, column] = given;
  sentence.addText(` (${line}:${column})`);
  return sentence.moved();
}
