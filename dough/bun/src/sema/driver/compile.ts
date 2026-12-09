"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { Records } from "../../../rust/records.ts";
import { beginOnce, endOnce } from "../../../rust/threads.ts";
import { Vec, partitionPoint, pinned, searchBy, sortPart } from "../../../rust/vec.ts";
import { Relaxed, addressOfElement, catchUp } from "dough";
import { u32AndU32AndUsizeCmpOrd2 } from "../../common/answers.ts";
import type { Interner } from "../atom.ts";
import { type Effect, FileOrigin } from "../check/aot/diagnostic-effect.ts";
import type { LeftOutBodies } from "../check/aot/left-out-bodies.ts";
import { cyclesEnteredAppend, cyclesEnteredIsEmpty } from "../check/commit.ts";
import type { Checker } from "../check/flow.ts";
import { Program, type ProgramInputs, type Query, Requested } from "../check/index.ts";
import { ProgramOrigins } from "./compile/effects.ts";
import type { PartsOfVisit } from "./compile/parts.ts";
import type { Diagnostic, Incomplete, Libs, Progress } from "./index.ts";
import type { FoldInputs } from "../fold/define-trie.ts";
import { type Json, jsonClone } from "../json.ts";
import { type FileId, type Files, IN_CONFIGURATION, type Sym, fileIdCmp } from "../program.ts";
import type { CodeView, EntryPointsFound, FileRole } from "../program/code-graph.ts";
import type { CodeFailure } from "../resolve/code.ts";
import type { CodeOptions } from "../resolve/code/options.ts";
import type { Session } from "../session.ts";
import { sharedSortByKey } from "../util.ts";
import type { GuardedBy } from "../../threading/guarded.ts";

export const enum EntryPointsKind {
  Written,
  WrittenAndFound,
  Resolved,
}
export type EntryPoints =
  | { readonly kind: EntryPointsKind.Written; readonly value: Lasting<Pinned<Buf>[]> }
  | {
      readonly kind: EntryPointsKind.WrittenAndFound;
      readonly first: Lasting<Pinned<Buf>[]>;
      readonly second: (a: CodeView) => Pinned<EntryPointsFound>;
    }
  | { readonly kind: EntryPointsKind.Resolved; readonly value: Lasting<Pinned<Buf>[]> };

export class CompileRequest implements Value {
  constructor(
    readonly entryPoints: EntryPoints,
    public code: Pinned<CodeOptions>,
    readonly fold: Pinned<FoldInputs>,
    readonly atoms: Pinned<Interner>,
    readonly libs: Libs,
    readonly projectOrigin: FileOrigin,
    readonly threads: usize,
    readonly progress: Pinned<Progress> | null,
    readonly leftOutBodies: LeftOutBodies | null,
    readonly discardsFirstVisits: boolean,
    /** `Request.order` */
    readonly order: u32,
  ) {}
}

export class LoadedProgram implements Value {
  readonly isCheckerFreedAt: Inline<Lasting<boolean[]>, 1>;

  get isCheckerFreed(): boolean {
    return this.isCheckerFreedAt[0];
  }

  set isCheckerFreed(x: boolean) {
    this.isCheckerFreedAt[0] = x;
  }

  readonly originsBehindReachAt: Inline<Lasting<(Pinned<Vec<FileOrigin>> | null)[]>, 1>;

  get originsBehindReach(): Pinned<Vec<FileOrigin>> | null {
    return this.originsBehindReachAt[0];
  }

  set originsBehindReach(x: Pinned<Vec<FileOrigin>> | null) {
    this.originsBehindReachAt[0] = x;
  }

  readonly filesLeftToLoaderAt: Inline<Lasting<(Lasting<u32[]> | null)[]>, 1>;

  get filesLeftToLoader(): Lasting<FileId[]> | null {
    return this.filesLeftToLoaderAt[0];
  }

  set filesLeftToLoader(x: Lasting<FileId[]> | null) {
    this.filesLeftToLoaderAt[0] = x;
  }

  constructor(
    readonly program: Program,
    readonly files: Files,
    readonly checkerSession: Pinned<Session>,
    readonly programInputs: Inline<Pinned<ProgramInputs>>,
    isCheckerFreed: boolean,
    readonly cyclesEntered: Inline<
      Pinned<GuardedBy<Pinned<Vec<[u32, u32, usize, Pinned<Vec<Query>>]>>, Vec<[u32, u32, usize, Pinned<Vec<Query>>]>>>
    >,
    readonly origins: Inline<Pinned<Vec<FileOrigin>>>,
    originsBehindReach: Pinned<Vec<FileOrigin>> | null,
    readonly projectOrigin: FileOrigin,
    readonly diagnostics: Inline<Pinned<Records<BuildDiagnostic>>>,
    readonly bunTypes: BunTypes,
    readonly hasConfigurationFile: boolean,
    readonly filesThatProjectExcludes: Inline<Pinned<Vec<FileId>>>,
    filesLeftToLoader: Lasting<FileId[]> | null,
  ) {
    this.isCheckerFreedAt = [isCheckerFreed];
    this.originsBehindReachAt = [originsBehindReach];
    this.filesLeftToLoaderAt = [filesLeftToLoader];
  }

  getProgram(this: Pinned<LoadedProgram>): Program {
    return this.program;
  }

  origin(this: Pinned<LoadedProgram>, file: FileId): FileOrigin {
    return this.getOrigins()[file];
  }

  getOrigins(this: Pinned<LoadedProgram>): Lasting<FileOrigin[]> {
    return (this.originsBehindReachAt[0] ?? this.origins).all();
  }

  /**
   * `texts` are in the program only through entry points that are evaluated text: the code of the program that names
   * them is reached by nothing. `guessed` are in it only because a Worker may start from one of them, so no error in them
   * stops the build.
   */
  settleOrigins(this: Pinned<LoadedProgram>, texts: Lasting<FileId[]>, guessed: Lasting<FileId[]>): void {
    const guessed2 = pinned(new Vec<u32>());
    for (const item of guessed) {
      if (this.origins.room[item] !== FileOrigin.ProgramSource) continue;
      guessed2.push(item);
    }
    if (texts.length === 0 && guessed2.length === 0) return;
    const origins = pinned(this.origins.clone());
    for (const file of guessed2.all()) origins.room[file] = FileOrigin.TestedSource;
    for (const file of texts) origins.room[file] = FileOrigin.EvaluatedText;
    let isSet = false;
    const turn = beginOnce(addressOfElement(this.originsBehindReachAt, 0));
    try {
      if (this.originsBehindReachAt[0] === null) {
        this.originsBehindReachAt[0] = origins;
        isSet = true;
      }
    } finally {
      endOnce(turn);
    }
  }

  leaveFilesToLoader(this: Pinned<LoadedProgram>, files: Pinned<Vec<FileId>>): void {
    sortPart(files.room, 0, files.length, (x, y) => fileIdCmp(x, y));
    const given = files.all();
    let isSet = false;
    const turn = beginOnce(addressOfElement(this.filesLeftToLoaderAt, 0));
    try {
      if (this.filesLeftToLoaderAt[0] === null) {
        this.filesLeftToLoaderAt[0] = given;
        isSet = true;
      }
    } finally {
      endOnce(turn);
    }
  }

  getFilesLeftToLoader(this: Pinned<LoadedProgram>): Lasting<FileId[]> {
    "use inline";
    const isSet = this.filesLeftToLoaderAt[0] !== null;
    catchUp();
    return isSet ? this.filesLeftToLoaderAt[0]! : [];
  }

  freeTrees(this: Pinned<LoadedProgram>, inParallel: (a: usize, b: (a: usize) => void) => void): void {
    "use inline";
    const files = this.files;
    inParallel(files.modules.length, index => {
      files.freeLongLists(index);
    });
  }

  freeChecker(this: Pinned<LoadedProgram>, inParallel: (a: usize, b: (a: usize) => void) => void): void {
    "use inline";
    if (Relaxed.exchange(this.isCheckerFreedAt, 0, true)) return;
    this.program.release();
    this.checkerSession.empty();
  }

  renewChecker(this: Pinned<LoadedProgram>, inParallel: (a: usize, b: (a: usize) => void) => void): void {
    if (this.isCheckerFreedAt[0]) return;
    this.program.release();
    this.checkerSession.empty();
    const session = this.checkerSession.session();
    const program = Program.withInputs(session, this.files, this.programInputs);
    this.program.become(program);
  }

  noteCyclesEntered(this: Pinned<LoadedProgram>, firstRound: u32, file: FileId, cycles: Pinned<Vec<Query>>): void {
    if (!cyclesEnteredIsEmpty(cycles)) {
      using noted = this.cyclesEntered.lock();
      const notedBefore = noted.unsynchronizedValue.length;
      noted.unsynchronizedValue.push([firstRound, this.files.rankOfFile(file), notedBefore, cycles]);
    }
  }

  getCyclesEntered(this: Pinned<LoadedProgram>): Vec<Query> {
    using noted = this.cyclesEntered.lock();
    sharedSortByKey(
      noted.unsynchronizedValue.all(),
      ([stage, rank, notedBefore]: [u32, u32, usize, Pinned<Vec<Query>>]): [u32, u32, usize] => {
        return [stage, rank, notedBefore];
      },
      u32AndU32AndUsizeCmpOrd2,
    );
    const all = pinned(new Vec<Query>());
    const querys = noted.unsynchronizedValue.all();
    for (const [, , , cycles] of querys) cyclesEnteredAppend(all, cycles.clone());
    return all.moved();
  }

  /** `tsc -p` does not check the file: it is only reachable from an entry point that the project's `exclude` lists. */
  isExcludedByProject(this: Pinned<LoadedProgram>, file: FileId): boolean {
    "use inline";
    return !(searchBy(this.filesThatProjectExcludes.all(), x => fileIdCmp(x, file)) instanceof ThrownUsize);
  }

  programOrigins(this: Pinned<LoadedProgram>): ProgramOrigins {
    "use inline";
    return new ProgramOrigins(this.files, this.getOrigins(), this.projectOrigin, this.bunTypes, this.hasConfigurationFile);
  }

  drop(this: Pinned<LoadedProgram>): void {
    "use inline";
    if (!this.isCheckerFreedAt[0]) this.program.release();
  }

  [Symbol.dispose](this: Pinned<LoadedProgram>): void {
    "use inline";
    this.drop();
  }
}

export const enum BunTypesKind {
  Installed,
  /** Installed, and the project's `types` don't name them: `tsc` doesn't read them. */
  InstalledAndNotNamed,
  Brought,
  Missing,
}
export type BunTypes =
  | { readonly kind: BunTypesKind.Installed }
  | { readonly kind: BunTypesKind.InstalledAndNotNamed }
  | { readonly kind: BunTypesKind.Brought }
  | { readonly kind: BunTypesKind.Missing; readonly value: WithoutBunTypes };

export class WithoutBunTypes implements Value {
  constructor(
    readonly incompleteContainers: [Sym | null, Sym | null, Sym | null, Sym | null],
    readonly errorsWithBunTypes: Pinned<Vec<[Pinned<Buf>, u32]>> | null,
  ) {}
}

export const enum EntryPointFailureKind {
  NotFound,
  BuiltinModule,
  External,
}
export type EntryPointFailure =
  | { readonly kind: EntryPointFailureKind.NotFound; readonly value: CodeFailure }
  | { readonly kind: EntryPointFailureKind.BuiltinModule }
  | { readonly kind: EntryPointFailureKind.External };

export class LoadFailure implements Value {
  constructor(
    readonly unresolvedEntryPoints: Pinned<Vec<[usize, EntryPointFailure]>>,
    readonly diagnostics: Pinned<Records<BuildDiagnostic>>,
  ) {}
}

export class BuildDiagnostic implements Value {
  constructor(
    readonly diagnostic: Inline<Pinned<Diagnostic>>,
    public effect: Effect,
  ) {}

  moved(): BuildDiagnostic {
    return new BuildDiagnostic(this.diagnostic.moved(), this.effect);
  }

  become(this: Pinned<BuildDiagnostic>, other: BuildDiagnostic): void {
    this.diagnostic.become(other.diagnostic);
    this.effect = other.effect;
  }

  clone(this: Pinned<BuildDiagnostic>): BuildDiagnostic {
    return new BuildDiagnostic(this.diagnostic.clone(), this.effect);
  }
}

export const enum DemotionCause {
  UnverifiedTypes,
  EarlyError,
}

export class Demotion implements Value {
  constructor(
    readonly file: FileId,
    readonly cause: DemotionCause,
  ) {}
}

export class RoleDecision implements Value {
  constructor(
    readonly roles: Inline<Pinned<Vec<FileRole>>>,
    readonly demoted: Inline<Pinned<Vec<Demotion>>>,
    readonly checked: Inline<Pinned<Vec<FileId>>>,
    readonly diagnostics: Inline<Pinned<Records<BuildDiagnostic>>>,
    readonly incomplete: Inline<Pinned<Vec<Incomplete>>>,
  ) {}

  moved(): RoleDecision {
    return new RoleDecision(
      this.roles.moved(),
      this.demoted.moved(),
      this.checked.moved(),
      this.diagnostics.moved(),
      this.incomplete.moved(),
    );
  }

  role(this: Pinned<RoleDecision>, file: FileId): FileRole {
    return this.roles.room[file];
  }

  isChecked(this: Pinned<RoleDecision>, file: FileId): boolean {
    "use inline";
    return !(searchBy(this.checked.all(), x => fileIdCmp(x, file)) instanceof ThrownUsize);
  }

  hasEarlyError(this: Pinned<RoleDecision>, file: FileId): boolean {
    const first = partitionPoint(this.demoted.room, 0, this.demoted.length, demotion => fileIdCmp(demotion.file, file) < 0);
    let found: boolean = false;
    for (let i = first; i < this.demoted.length; i++) {
      const item = this.demoted.room[i];
      if (item.file !== file) break;
      if (item.cause === DemotionCause.EarlyError) {
        found = true;
        break;
      }
    }
    return found;
  }
}

export class CheckedProgram<T> implements Value {
  constructor(
    readonly lowered: Inline<Pinned<Vec<[FileId, T]>>>,
    readonly diagnostics: Inline<Pinned<Records<BuildDiagnostic>>>,
    readonly incomplete: Inline<Pinned<Vec<Incomplete>>>,
  ) {}

  moved(): CheckedProgram<T> {
    return new CheckedProgram<T>(this.lowered.moved(), this.diagnostics.moved(), this.incomplete.moved());
  }
}

export class FileWork implements Value {
  constructor(
    readonly requested: (a: FileId) => Requested,
    readonly afterFile: ((a: Checker, b: FileId, c: PartsOfVisit) => void) | null,
    readonly afterCommit: (a: FileId) => void,
    readonly freesTree: (a: FileId) => boolean,
    readonly isLastPass: () => boolean,
    readonly noteCyclesEntered: ((a: FileId, b: Pinned<Vec<Query>>) => void) | null,
    readonly cyclesEnteredBefore: () => Pinned<Vec<Query>>,
    public firstRound: u32,
    readonly leftOutBodies: LeftOutBodies | null,
  ) {}

  requestedWhileAsked(this: Pinned<FileWork>, files: Files, file: FileId): Requested {
    if (files.bound(file).hasTypesThatDependOnOrder()) return this.requested(file);
    return Requested.Types;
  }
}

export function fileOfRelated(at: [FileId, u32, u32] | null): FileId | null {
  "use inline";
  if (at === null) return null;
  const file = at[0];
  return file !== IN_CONFIGURATION ? file : null;
}

/** A command-line compiler option and its value. `null` unsets the option. */
export class CompilerOption implements Value {
  constructor(
    readonly first: Pinned<Buf>,
    readonly second: Json,
  ) {}

  clone(): CompilerOption {
    return new CompilerOption(this.first.clone(), jsonClone(this.second));
  }

  getName(): Bytes {
    return this.first.bytes();
  }
}

export class ThrownLoadFailure {
  constructor(readonly error: LoadFailure) {}
}
