"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { NOTHING } from "../../../../rust/bytes.ts";
import { Records } from "../../../../rust/records.ts";
import { nanoseconds } from "../../../../rust/system.ts";
import { Vec } from "../../../../rust/vec.ts";
import type { CompileRequest, FileWork, LoadedProgram } from "../compile.ts";
import { type Diagnostic, LoadedFiles, PlanOptions, Report, Request, TaskSize, checkLoadedFiles } from "../index.ts";
import type { FileId } from "../../program.ts";
import type { DynHost } from "../../resolve.ts";

export const ROLE_ROUNDS: u32 = 0;
export const LOWERING_ROUNDS: u32 = (1 << 31) >>> 0;

export function runQueue(
  loaded: Pinned<LoadedProgram>,
  host: DynHost,
  request: Pinned<CompileRequest>,
  toCheck: Pinned<Vec<FileId>>,
  work: Pinned<FileWork>,
): Report {
  const files = loaded.files;
  return checkLoadedFiles(
    new LoadedFiles(
      host,
      queueRequest(request),
      loaded.getProgram(),
      Report.default(),
      files.options.configPath.clone(),
      toCheck.moved(),
      /* withIncludeProblems */ new Vec<u32>(),
      request.threads,
      /* inRoom */ null,
      /* isReached */ null,
      /* explainsFiles */ false,
      /* explainFiles */ (given: boolean): Pinned<Vec<Pinned<Buf>>> => new Vec<Pinned<Buf>>(),
      /* listsFilesOnly */ false,
      /* aboutOptions */ new Records<Diagnostic>(),
      /* alwaysReported */ 0,
      /* checking */ nanoseconds(true),
      work,
      loaded.getFilesLeftToLoader(),
    ),
  );
}

function queueRequest(request: Pinned<CompileRequest>): Pinned<Request> {
  return new Request(
    /* cwd */ NOTHING,
    /* project */ null,
    /* listedProjects */ null,
    /* build */ false,
    /* errors */ [],
    /* paths */ [],
    /* areEntryPoints */ true,
    /* scriptKinds */ [],
    /* scriptKindsByExtension */ [],
    /* conditions */ [],
    /* compilerOptions */ [],
    request.threads,
    request.libs,
    request.progress,
    request.order,
    new PlanOptions(
      TaskSize.ByCostAndThreads,
      request.discardsFirstVisits,
      /* afterFileOnlyForCheckedFiles */ true,
      /* checksOnlyRequestedPaths */ false,
      /* reportsOnlyRequestedPaths */ false,
      /* timesFiles */ false,
      /* takesDefaultsOfTsc */ false,
      /* typeRootOfLastResort */ null,
      /* declarationsOfLastResort */ null,
      /* takesAotSourcesLast */ false,
      /* readsSourcesOfReferences */ false,
      /* usesProjectDirectoryAsCwd */ false,
      /* skipsFileDiagnostics */ false,
      /* staysInsidePackage */ false,
      /* requiresIncludingProject */ false,
      /* projectIsFallback */ false,
      /* rejectsBrokenConfigurations */ false,
      /* prefersProjectTypescriptLibs */ false,
      /* sharesEveryFile */ false,
      /* onlyGlobals */ false,
      /* memory */ 0,
    ),
    /* stopsLikeTsc */ false,
    /* usesTypescriptWording */ false,
    /* afterFile */ null,
  );
}
