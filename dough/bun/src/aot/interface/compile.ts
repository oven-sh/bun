"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { Vec } from "../../../rust/vec.ts";
import type { EntryPointPaths, FolderPaths, FollowedName } from "../compile/paths.ts";
import type { ModuleList } from "../module-list.ts";
import type { Stage } from "../../codegen/aot-schema-interface.ts";
import type { DynAny_3 } from "../../model/core/any.ts";

export class ProgramSummary implements Value {
  constructor(
    readonly entryPoints: Inline<Pinned<Vec<Pinned<EntryPointPaths>>>>,
    readonly folders: Inline<Pinned<Vec<FolderPaths>>>,
    readonly texts: DynAny_3,
    readonly statistics: DynAny_3,
    readonly modules: ModuleList | null,
  ) {}

  moved(): ProgramSummary {
    return new ProgramSummary(this.entryPoints.moved(), this.folders.moved(), this.texts, this.statistics, this.modules);
  }
}

export class Compilation implements Value {
  constructor(
    readonly engine: DynAny_3,
    readonly summary: Inline<Pinned<ProgramSummary>>,
    readonly startsWorkersFromUnseenCode: boolean,
    readonly namesOfWorkerFiles: Inline<Pinned<Vec<Pinned<EntryPointPaths>>>>,
    readonly namesFollowed: Inline<Pinned<Vec<Pinned<FollowedName>>>>,
    readonly namesPlugin: boolean,
    readonly rootFoldersSpelled: Inline<Pinned<Buf>>,
    readonly levelsAboveRoot: usize,
    readonly holdsSourcePaths: boolean,
    readonly programFiles: Inline<Pinned<Vec<Pinned<EntryPointPaths>>>>,
    readonly prefixedForms: Inline<Pinned<Buf>>,
    readonly namesAddedToBuiltins: Inline<Pinned<Vec<[u32, Pinned<Buf>]>>>,
  ) {}

  moved(): Compilation {
    return new Compilation(
      this.engine,
      this.summary.moved(),
      this.startsWorkersFromUnseenCode,
      this.namesOfWorkerFiles.moved(),
      this.namesFollowed.moved(),
      this.namesPlugin,
      this.rootFoldersSpelled.moved(),
      this.levelsAboveRoot,
      this.holdsSourcePaths,
      this.programFiles.moved(),
      this.prefixedForms.moved(),
      this.namesAddedToBuiltins.moved(),
    );
  }
}

export class BuildFailed implements Value {
  constructor(
    readonly stage: Stage,
    readonly isInternalError: boolean,
    readonly statistics: DynAny_3,
  ) {}
}

export class ThrownBuildFailed {
  constructor(readonly error: BuildFailed) {}
}
