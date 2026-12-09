"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, startsWithText } from "../../rust/bytes.ts";
import { Vec } from "../../rust/vec.ts";
import type { BuiltinNames } from "./builtins/names.ts";
import { PLATFORMS_DARWIN, PLATFORMS_LINUX, PLATFORMS_WINDOWS } from "./builtins/table/entries.ts";
import { Build } from "./compile/lower-stage.ts";
import type { LeftOutCode } from "./compile/program-reach.ts";
import { type DiagnosticsDiagnostic, type LoadMessages, ProgramView } from "./diagnostics.ts";
import { Diagnostics } from "./diagnostics/front-end.ts";
import type { EntryPointPaths, FollowedName } from "./compile/paths.ts";
import type { SourceProvider } from "./load/source-provider.ts";
import type { Options } from "./options.ts";
import type { LimitValues } from "./statistics/limit-values.ts";
import type { KnownHelpers } from "./known-helpers.ts";
import { runOneAfterTheOther } from "./link/beside.ts";
import type { ProgramContents } from "./load/contents.ts";
import type { NameOfLoad } from "./load/contents/entry-points.ts";
import { hostPlatform } from "./load/index.ts";
import { OfProjectProgramFile, type PerProject, type PerProjectBoundProject, type ProjectId } from "./load/project.ts";
import type { Sources } from "./load/sources.ts";
import type { ModuleGraph } from "./modules/plan.ts";
import { StageClock, Statistics } from "./statistics.ts";
import type { Log } from "../ast/index.ts";
import { type Stage, ThrownLimitsStage } from "../codegen/aot-schema-interface.ts";
import { dropBuild } from "../common/members.ts";
import type { Written } from "../model/aot/table.ts";
import type { Send } from "../model/core/marker.ts";
import { forEachParallelInRuns } from "../model/sema-driver.ts";
import { HashMap } from "../model/std/collections/hash/map.ts";
import { TargetPlatform } from "../options-types/aot-options.ts";
import type { Interner } from "../sema/atom.ts";
import type { CompileRequest, LoadedProgram } from "../sema/driver/compile.ts";
import { runOnOneThreadWhile } from "../sema/driver/compile/threads.ts";
import type { ThreadCaches } from "../sema/driver/index.ts";
import type { FileId } from "../sema/program.ts";
import type { CodeHost } from "../sema/resolve/code-host.ts";
import type { Session } from "../sema/session.ts";

export const enum CodeOfWorkers {
  NoneNamed,
  Compiled,
  Unseen,
}

export class StartedWorkers implements Value {
  constructor(
    readonly rootFoldersSpelled: Inline<Pinned<Buf>>,
    public levelsAboveRoot: usize,
    readonly programFiles: Inline<Pinned<Vec<Pinned<EntryPointPaths>>>>,
    /** What `encodePrefixedForm` makes of each. */
    readonly prefixedForms: Inline<Pinned<Buf>>,
    public code: CodeOfWorkers,
    readonly names: Inline<Pinned<Vec<Pinned<EntryPointPaths>>>>,
    readonly followedAt: Inline<Pinned<Vec<[Pinned<Buf>, u32]>>>,
    readonly namedAt: Inline<Pinned<Vec<[Pinned<Buf>, u32]>>>,
    readonly namesOfLoads: Inline<Pinned<Vec<NameOfLoad>>>,
    readonly namesFollowed: Inline<Pinned<Vec<Pinned<FollowedName>>>>,
    public namesPlugin: boolean,
    /** What a warning says of names that lead out of the root directory. */
    readonly namesLeftOut: Inline<Pinned<Buf>>,
  ) {}

  moved(): StartedWorkers {
    return new StartedWorkers(
      this.rootFoldersSpelled.moved(),
      this.levelsAboveRoot,
      this.programFiles.moved(),
      this.prefixedForms.moved(),
      this.code,
      this.names.moved(),
      this.followedAt.moved(),
      this.namedAt.moved(),
      this.namesOfLoads.moved(),
      this.namesFollowed.moved(),
      this.namesPlugin,
      this.namesLeftOut.moved(),
    );
  }

  become(this: Pinned<StartedWorkers>, other: StartedWorkers): void {
    this.rootFoldersSpelled.become(other.rootFoldersSpelled);
    this.levelsAboveRoot = other.levelsAboveRoot;
    this.programFiles.become(other.programFiles);
    this.prefixedForms.become(other.prefixedForms);
    this.code = other.code;
    this.names.become(other.names);
    this.followedAt.become(other.followedAt);
    this.namedAt.become(other.namedAt);
    this.namesOfLoads.become(other.namesOfLoads);
    this.namesFollowed.become(other.namesFollowed);
    this.namesPlugin = other.namesPlugin;
    this.namesLeftOut.become(other.namesLeftOut);
  }

  static default(): Pinned<StartedWorkers> {
    "use inline";
    return new StartedWorkers(
      /* rootFoldersSpelled */ new Buf(),
      /* levelsAboveRoot */ 0,
      /* programFiles */ new Vec<Pinned<EntryPointPaths>>(),
      /* prefixedForms */ new Buf(),
      CodeOfWorkers.NoneNamed,
      /* names */ new Vec<Pinned<EntryPointPaths>>(),
      /* followedAt */ new Vec<[Pinned<Buf>, u32]>(),
      /* namedAt */ new Vec<[Pinned<Buf>, u32]>(),
      /* namesOfLoads */ new Vec<NameOfLoad>(),
      /* namesFollowed */ new Vec<Pinned<FollowedName>>(),
      /* namesPlugin */ false,
      /* namesLeftOut */ new Buf(),
    );
  }
}

export class BuildFailed implements Value {
  constructor(
    readonly stage: Stage,
    readonly isInternalError: boolean,
    readonly statistics: Pinned<Statistics>,
  ) {}
}

export class LoadedProject implements Value {
  constructor(
    readonly loaded: Pinned<LoadedProgram>,
    readonly host: CodeHost,
    readonly request: Pinned<CompileRequest>,
    readonly sources: Inline<Pinned<Sources>>,
  ) {}

  moved(): LoadedProject {
    return new LoadedProject(this.loaded, this.host, this.request, this.sources.moved());
  }

  view(this: Pinned<LoadedProject>): ProgramView {
    return new ProgramView(this.loaded, this.sources);
  }
}

export class LoadedBuild implements Value {
  constructor(
    readonly projects: Inline<Pinned<PerProject<Pinned<LoadedProject>>>>,
    readonly atoms: Pinned<Interner>,
    readonly messages: LoadMessages,
    readonly builtinNames: Pinned<BuiltinNames>,
    readonly contents: Pinned<ProgramContents>,
    readonly canLoadCodeAtRunTime: boolean,
    readonly finishAssetReads: () => void,
  ) {}

  project(this: Pinned<LoadedBuild>, project: ProjectId): Pinned<LoadedProject> {
    return this.projects.get(project);
  }
}

export class BoundProject implements Value {
  constructor(
    readonly graph: ModuleGraph,
    readonly leftOut: Pinned<LeftOutCode>,
    readonly knownHelpers: Pinned<KnownHelpers>,
    readonly pageManifests: Pinned<Vec<[FileId, Pinned<Buf>]>>,
  ) {}
}

export class BoundBuild implements Value {
  constructor(readonly projects: Pinned<PerProjectBoundProject>) {}
}

export function isRelativePath(path: Bytes): boolean {
  "use inline";
  return startsWithText(path, "./") || startsWithText(path, "../");
}

function fail(stage: Stage, diagnostics: Pinned<Diagnostics>, statistics: Pinned<Statistics>, log: Log): BuildFailed {
  "use inline";
  const isInternalError = diagnostics.hasInternalErrors();
  diagnostics.writeTo(log);
  return new BuildFailed(stage, isInternalError, statistics);
}

export function newBuild(
  options: Pinned<Options>,
  provider: SourceProvider,
  caches: ThreadCaches,
  limits: Pinned<LimitValues>,
): Pinned<Build> {
  options.debugAssertValid();
  const threads = options.threadCount();
  const platform = options.aot.platform;
  return new Build(
    options,
    provider,
    caches,
    threads,
    /* chosenThreads */ null,
    platform === null
      ? hostPlatform()
      : platform !== null && platform === TargetPlatform.Darwin
        ? PLATFORMS_DARWIN
        : platform !== null && platform === TargetPlatform.Linux
          ? PLATFORMS_LINUX
          : PLATFORMS_WINDOWS,
    Diagnostics.new().moved(),
    StageClock.new().moved(),
    Statistics.default().moved(),
    new Vec<Pinned<Session>>(),
    /* leftovers */ new Vec<Send>(),
    /* unreachedRuntimeFiles */ new Vec<u32>(),
    /* circularRuntimeFiles */ new Vec<[u32, u32]>(),
    /* writtenFunctionNames */ new Buf(),
    /* outlines */ HashMap.default2(OfProjectProgramFile),
    /* resolvesThatMiss */ new Vec<Pinned<DiagnosticsDiagnostic>>(),
    /* missingNodeWorkers */ new Vec<Pinned<DiagnosticsDiagnostic>>(),
    /* filesOfGuesses */ new Vec<u32>(),
    /* refusedGuessedFiles */ new Vec<[u32, Pinned<Buf>]>(),
    StartedWorkers.default().moved(),
    /* staysInCompiledFiles */ false,
  );
}

export function buildParallelRunner(self: Pinned<Build>): (a: usize, b: (a: usize) => void) => void {
  "use inline";
  const { caches, threads } = self;
  return (count: usize, work: (a: usize) => void): void => {
    forEachParallelInRuns(caches, threads, count, 1, work);
  };
}

export function buildBesideRunner(self: Pinned<Build>): (a: () => void, b: () => void) => void {
  "use inline";
  const { caches, threads } = self;
  return (onAnotherThread: () => void, onThisThread: () => void): void => {
    if (threads === 1) {
      runOneAfterTheOther(onAnotherThread, onThisThread);
      return;
    }
    runOnOneThreadWhile(caches, onAnotherThread, onThisThread);
  };
}

export function buildStopIfErrors(self: Pinned<Build>, stage: Stage): void {
  "use inline";
  if (self.diagnostics.hasErrors()) throw new ThrownLimitsStage(stage);
}

export function buildFinish(
  self: Pinned<Build>,
  result: Pinned<Written> | ThrownLimitsStage,
  log: Log,
): [Pinned<Written>, Pinned<Statistics>] {
  try {
    self.clock.addTo(self.statistics);
    if (!(result instanceof ThrownLimitsStage)) {
      self.diagnostics.writeTo(log);
      return [result, self.statistics];
    }
    const stage = result.error;
    throw new ThrownCompileBuildFailed(fail(stage, self.diagnostics, self.statistics, log));
  } finally {
    dropBuild(self);
  }
}

export class ThrownCompileBuildFailed {
  constructor(readonly error: BuildFailed) {}
}
