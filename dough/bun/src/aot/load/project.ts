"use on demand";
"use among threads";
import { u64 } from "dough";
import type { BoundProject, LoadedProject } from "../compile.ts";
import { u32Hash } from "../../common/answers.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import type { FileId } from "../../sema/program.ts";

function projectIdHash(self: ProjectId, state: Pinned<FxHasher>): void {
  state.writeIsize(self);
}

export const enum ProjectId {
  Application,
  Runtime,
}

export class ProgramFile implements Value {
  constructor(
    readonly project: ProjectId,
    readonly file: FileId,
  ) {}

  equals(programFile: ProgramFile): boolean {
    return this.project === programFile.project && this.file === programFile.file;
  }

  eq(other: ProgramFile): boolean {
    return this.equals(other);
  }

  hash(other: Pinned<FxHasher>): void {
    this.hash2(other);
  }

  hashOne(): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash2(state);
    return state.finish();
  }

  hash2(state: Pinned<FxHasher>): void {
    "use inline";
    projectIdHash(this.project, state);
    u32Hash(this.file, state);
  }
}

export class PerProjectBoundProject implements Value {
  constructor(
    public application: BoundProject,
    readonly runtime: BoundProject,
  ) {}

  get(this: Pinned<PerProjectBoundProject>, project: ProjectId): BoundProject {
    "use inline";
    if (project === ProjectId.Application) return this.application;
    return this.runtime;
  }
}

export class PerProject<T> implements Value {
  constructor(
    readonly application: Inline<T>,
    readonly runtime: Inline<T>,
  ) {}

  moved(this: PerProject<Pinned<LoadedProject>>): PerProject<Pinned<LoadedProject>> {
    return new PerProject<Pinned<LoadedProject>>(this.application.moved(), this.runtime.moved());
  }

  get(this: Pinned<PerProject<T>>, project: ProjectId): T {
    "use inline";
    if (project === ProjectId.Application) return this.application;
    return this.runtime;
  }

  asRef(this: Pinned<PerProject<T>>): PerProject2<T> {
    return new PerProject2<T>(this.application, this.runtime);
  }

  map(this: Pinned<PerProject<T>>, convert: (a: ProjectId, b: T) => void): void {
    "use inline";
    convert(ProjectId.Application, this.application);
    convert(ProjectId.Runtime, this.runtime);
  }
}

export class PerProject2<T> implements Value {
  constructor(
    readonly application: T,
    readonly runtime: T,
  ) {}

  get(project: ProjectId): T {
    "use inline";
    if (project === ProjectId.Application) return this.application;
    return this.runtime;
  }

  map<U extends { moved(): U }>(convert: (a: ProjectId, b: T) => U): Pinned<PerProject<U>> {
    "use inline";
    return new PerProject<U>(convert(ProjectId.Application, this.application).moved(), convert(ProjectId.Runtime, this.runtime).moved());
  }

  map_2<U>(convert: (a: ProjectId, b: T) => U): PerProject2<U> {
    "use inline";
    return new PerProject2<U>(convert(ProjectId.Application, this.application), convert(ProjectId.Runtime, this.runtime));
  }
}

export class OfProjectProgramFile {
  static hashOne(self: ProgramFile): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(self: ProgramFile, other: ProgramFile): boolean {
    "use inline";
    return self.eq(other);
  }
}
