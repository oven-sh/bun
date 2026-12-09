"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, filled, pinned, sortPart, vecOf } from "../../../rust/vec.ts";
import { DynCodeHostAsHost } from "../../ahead.ts";
import { type BoundBuild, type LoadedBuild, buildParallelRunner } from "../../aot/compile.ts";
import {
  type Build,
  type DecidedProject,
  type LoweredUnit,
  type OutlinesOfFiles,
  ProjectToLower,
  readsSourcePaths,
} from "../../aot/compile/lower-stage.ts";
import { ReachedRuntimeCode } from "../../aot/compile/runtime-reach.ts";
import { PerProject, ProjectId } from "../../aot/load/project.ts";
import { moduleGraphIsPlaceholder } from "../../aot/modules/graph.ts";
import { LinkUnit } from "./link/unit.ts";
import { LoweringInputs } from "./lower/context.ts";
import { isAsWritten, isDough, loweredSo, stubs } from "./texts.ts";
import { HashSet } from "../std/collections/hash/set.ts";
import { type FunctionRef, OfFunctionRef } from "../../sema/check/aot/answers.ts";
import type { Checker } from "../../sema/check/flow.ts";
import { type BuildDiagnostic, CheckedProgram, CompileRequest } from "../../sema/driver/compile.ts";
import { PassCountKind, Passes, checkAndLowerNotingCommits } from "../../sema/driver/compile/check.ts";
import type { PartsOfVisit } from "../../sema/driver/compile/parts.ts";
import type { Incomplete } from "../../sema/driver/index.ts";
import { type FileId, fileIdCmp } from "../../sema/program.ts";

export function findReachedLibraryCode(given: Pinned<Build>, loaded: Pinned<LoadedBuild>, given2: BoundBuild): ReachedRuntimeCode {
  const count = loaded.projects.runtime.loaded.files.modules.length;
  return new ReachedRuntimeCode(vecOf(filled(count, false)), HashSet.default2(OfFunctionRef));
}

export function lowerProjects(
  it: Pinned<Build>,
  loaded: Pinned<LoadedBuild>,
  bound: BoundBuild,
  decided: Pinned<PerProject<Pinned<DecidedProject>>>,
  given: Pinned<PerProject<Pinned<HashSet<FunctionRef, typeof OfFunctionRef>>>>,
  given2: OutlinesOfFiles | null,
): PerProject<Pinned<CheckedProgram<Pinned<LoweredUnit> | null>>> {
  const project = loaded.projects.application;
  const decision = decided.application;
  const boundProject = bound.projects.application;
  const files = project.loaded.files;
  if (readsSourcePaths(files, project.sources, buildParallelRunner(it))) project.sources.noteSourcePathsAtRunTime();
  const all = stubs(files, boundProject.graph, boundProject.leftOut.files.all()).all();
  const stubs2 = pinned(new Vec<LinkUnit>());
  stubs2.reserve(all.length);
  for (const item of all) {
    const file = item[0];
    const filesIsAsWritten = isAsWritten(files, file, project.sources.diagnosticPath(file));
    stubs2.push(
      new LinkUnit(file, /* text */ item[1], /* cuts */ new Buf(), /* isLeftOut */ true, /* isRefused */ false, filesIsAsWritten),
    );
  }
  const showsFunctions = it.options.aot.embedsFunctionSource && !it.options.aot.checksOnly;
  const inputs = pinned(
    new LoweringInputs(
      it.options.load.runsTests,
      showsFunctions,
      it.options.removable,
      boundProject.pageManifests.all(),
      boundProject.leftOut,
      boundProject.knownHelpers,
    ),
  );
  const threads = it.threadsToLower(files, decision.filesToLower.all());
  const toLower = ProjectToLower.new(loaded, bound, decided, ProjectId.Application, inputs, threads, false);
  const request = pinned(
    new CompileRequest(
      project.request.entryPoints,
      project.request.code,
      project.request.fold,
      project.request.atoms,
      project.request.libs,
      project.request.projectOrigin,
      threads,
      project.request.progress,
      decision.leftOutBodies,
      project.request.discardsFirstVisits,
      project.request.order,
    ),
  );
  const decisionAll = decision.filesToLower.all();
  const toCheck = pinned(new Vec<u32>());
  for (const item of decisionAll) {
    if (moduleGraphIsPlaceholder(boundProject.graph, item)) continue;
    toCheck.push(item);
  }
  const toCheckAll = toCheck.all();
  const ofDough = pinned(new Vec<u32>());
  for (const item of toCheckAll) {
    if (!isDough(files, item)) continue;
    ofDough.push(item);
  }
  const application = pinned(
    checkAndLowerNotingCommits(
      project.loaded,
      new DynCodeHostAsHost(project.host),
      request,
      decision.roles,
      toCheck.all(),
      (checker: Checker, file: FileId, parts: PartsOfVisit): Pinned<LoweredUnit> | null | undefined =>
        toLower.lowerCheckedFile(checker, file, parts),
      (given: FileId, given2: Pinned<LoweredUnit> | null): void => {},
      new Passes({ kind: PassCountKind.Exactly, value: 1 }, (): void => {}),
    ),
  );
  // Dough has types of its own, and a checker.
  const isLowered = (file: FileId): boolean => {
    return application.lowered.all().some(x => x[0] === file && x[1] !== null);
  };
  application.diagnostics.retain((it: Pinned<BuildDiagnostic>): boolean => {
    const file = it.diagnostic.file;
    return !(file !== null && ofDough.all().includes(file) && isLowered(file));
  });
  for (const item of stubs2.all()) application.lowered.push([item.file, loweredSo(item)]);
  sortPart(application.lowered.room, 0, application.lowered.length, (x, y) => fileIdCmp(x[0], y[0]));
  return new PerProject<Pinned<CheckedProgram<Pinned<LoweredUnit> | null>>>(
    application.moved(),
    new CheckedProgram<Pinned<LoweredUnit> | null>(
      new Vec<[u32, Pinned<LoweredUnit> | null]>(),
      new Records<BuildDiagnostic>(),
      new Vec<Incomplete>(),
    ),
  );
}
