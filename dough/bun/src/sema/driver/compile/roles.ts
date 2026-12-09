"use on demand";
"use among threads";
import { Records } from "../../../../rust/records.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { Effect, FileOrigin } from "../../check/aot/diagnostic-effect.ts";
import type { Query } from "../../check/index.ts";
import {
  type BuildDiagnostic,
  type CompileRequest,
  Demotion,
  DemotionCause,
  FileWork,
  type LoadedProgram,
  RoleDecision,
} from "../compile.ts";
import { canLoseTrust, requestedDiagnostics } from "./effects.ts";
import { ROLE_ROUNDS, runQueue } from "./queue.ts";
import type { Incomplete } from "../index.ts";
import type { FileId, Files } from "../../program.ts";
import { FileRole, filesCompiled, filesRole } from "../../program/code-graph.ts";
import { filesNeedsAnotherProgram } from "../../program/projects.ts";
import type { DynHost } from "../../resolve.ts";
import { sharedSortByKey, sharedSortUnstable } from "../../util.ts";

export function decideRoles(
  loaded: Pinned<LoadedProgram>,
  host: DynHost,
  request: Pinned<CompileRequest>,
  filesToLower: Lasting<FileId[]>,
): RoleDecision {
  const files = loaded.files;
  const end = files.modules.length;
  const roles = pinned(new Vec<FileRole>());
  roles.reserve(end);
  for (let i = 0; i < end; i++) roles.push(filesRole(files, i >>> 0));
  const demoted = pinned(findUnverifiedFiles(files));
  for (const demotion of demoted.all()) roles.room[demotion.file] = FileRole.Inferred;
  // Its semantic errors are dropped, so its types are not held to be true.
  for (const file of files.codeGraph.compiledFiles) {
    const isTrusted = roles.room[file] === FileRole.Checked;
    if (isTrusted && loaded.origin(file) === FileOrigin.EvaluatedText) {
      roles.room[file] = FileRole.Inferred;
      demoted.push(new Demotion(file, DemotionCause.UnverifiedTypes));
    }
  }
  const candidates = pinned(new Vec<u32>());
  for (const item of filesToLower) {
    if (!canLoseTrust(loaded.origin(item))) continue;
    const leftOutBodies = request.leftOutBodies;
    if (!!(leftOutBodies !== null && leftOutBodies.containsFile(item))) continue;
    candidates.push(item);
  }
  if (candidates.length === 0) {
    sharedSortByKey(demoted.all(), demotion => demotion.file, u32Cmp);
    return new RoleDecision(
      roles.moved(),
      demoted.moved(),
      /* checked */ new Vec<u32>(),
      /* diagnostics */ new Records<BuildDiagnostic>(),
      new Vec<Incomplete>(),
    );
  }
  sharedSortByKey<FileId, u32>(candidates.all(), given => files.rankOfFile(given), u32Cmp);
  const report = pinned(
    runQueue(
      loaded,
      host,
      request,
      candidates.clone(),
      new FileWork(
        file => requestedDiagnostics(loaded.origin(file), false),
        /* afterFile */ null,
        /* afterCommit */ (given: FileId): void => {},
        /* freesTree */ (given: FileId): boolean => false,
        /* isLastPass */ (): boolean => false,
        /* noteCyclesEntered */ null,
        /* cyclesEnteredBefore */ (): Pinned<Vec<Query>> => {
          return new Vec<Query>();
        },
        /* firstRound */ ROLE_ROUNDS,
        request.leftOutBodies,
      ),
    ),
  );
  const diagnostics = pinned(loaded.programOrigins().applyEffects(report.diagnostics.moved()));
  for (const demotion of findFilesWithEarlyErrors(diagnostics.all()).all()) {
    roles.room[demotion.file] = FileRole.Inferred;
    demoted.push(demotion);
  }
  diagnostics.retain(reported => !withdrawsTrust(reported));
  sharedSortByKey(demoted.all(), demotion => demotion.file, u32Cmp);
  sharedSortUnstable<FileId>(candidates.all(), u32Cmp);
  return new RoleDecision(roles.moved(), demoted.moved(), /* checked */ candidates.moved(), diagnostics.moved(), report.incomplete.moved());
}

export function keepVerifiedRoles(loaded: Pinned<LoadedProgram>, filesToLower: Lasting<FileId[]>): RoleDecision {
  const files = loaded.files;
  const end = files.modules.length;
  const roles = pinned(new Vec<FileRole>());
  roles.reserve(end);
  for (let i = 0; i < end; i++) roles.push(filesRole(files, i >>> 0));
  const demoted = pinned(findUnverifiedFiles(files));
  for (const demotion of demoted.all()) roles.room[demotion.file] = FileRole.Inferred;
  sharedSortByKey(demoted.all(), demotion => demotion.file, u32Cmp);
  const checked = pinned(new Vec<u32>());
  for (const item of filesToLower) {
    if (roles.room[item] !== FileRole.Checked) continue;
    checked.push(item);
  }
  sharedSortUnstable<FileId>(checked.all(), u32Cmp);
  return new RoleDecision(
    roles.moved(),
    demoted.moved(),
    checked.moved(),
    /* diagnostics */ new Records<BuildDiagnostic>(),
    new Vec<Incomplete>(),
  );
}

function withdrawsTrust(reported: Pinned<BuildDiagnostic>): boolean {
  "use inline";
  if (reported.effect === Effect.WithdrawsTrust) return true;
  return false;
}

function findFilesWithEarlyErrors(diagnostics: Lasting<BuildDiagnostic[]>): Vec<Demotion> {
  const demotions = pinned(new Vec<Demotion>());
  for (const diagnostic of diagnostics) {
    if (!withdrawsTrust(diagnostic)) continue;
    const f = (reported: Pinned<BuildDiagnostic>): Demotion | null => {
      const file = reported.diagnostic.file;
      if (file === null) return null;
      return new Demotion(file, DemotionCause.EarlyError);
    };
    const demotion = f(diagnostic);
    if (demotion === null) continue;
    demotions.push(demotion);
  }
  sharedSortByKey(demotions.all(), demotion => demotion.file, u32Cmp);
  demotions.dedup((x, y) => x.file === y.file);
  return demotions.moved();
}

function findUnverifiedFiles(files: Files): Vec<Demotion> {
  const end = files.modules.length;
  const all = pinned(new Vec<Demotion>());
  for (let i = 0; i < end; i++) {
    const file = i >>> 0;
    if (filesRole(files, file) !== FileRole.Checked) continue;
    if (files.hir(file).checkDirective !== false) {
      if (!filesNeedsAnotherProgram(files, file)) continue;
      const compiledModule = filesCompiled(files, file);
      if (!!(compiledModule !== null && compiledModule.isAotSource)) continue;
    }
    all.push(new Demotion(file, DemotionCause.UnverifiedTypes));
  }
  return all.moved();
}
