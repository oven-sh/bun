"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, kept } from "../../rust/bytes.ts";
import { Vec, pinned, vecOf } from "../../rust/vec.ts";
import type { CodeGenerationFromStrings } from "../bun-core/code-generation.ts";
import type { TrimRequest } from "./trim.ts";
import type { Feature } from "../trim/removable-features/index.ts";

export type ExplainSet = u16;

/** For a process that builds many programs: it is called back right before a build looks at its entry points. */
export class Preload implements Value {
  constructor(
    /** Called on the thread that builds. The build reads its entry points after this returns. */
    readonly onLoaded: () => void,
    /** Set before `onLoaded` is called, so only the first build calls it. */
    readonly isLoaded: Lasting<boolean[]>,
  ) {}

  clone(): Preload {
    return new Preload(this.onLoaded, this.isLoaded);
  }
}

export class AotOptions implements Value {
  constructor(
    readonly embedsFunctionSource: boolean,
    readonly explain: ExplainSet,
    readonly trim: Inline<Pinned<TrimRequest>>,
    /** For a test: the library is compiled from the texts that `bun run` evaluates. */
    public takesFirstTexts: boolean,
    public emitsSymbols: boolean,
    public omitsBuiltinModules: boolean,
    readonly obfuscates: boolean,
    /** With `obfuscates`: `--sourcemap=external` without `--obfuscate`. What the program itself reads stays in the executable: `name` of a function or a class, and the names that messages of errors quote. */
    readonly keepsNames: boolean,
    public codeGenerationFromStrings: CodeGenerationFromStrings,
    readonly admitsInspector: boolean,
    /** What the options that are written into the executable need (`--compile-exec-argv=--sql-preconnect`). The start reads `Bun.sql` for that one by itself, whatever the program says. */
    readonly featuresOfEmbeddedOptions: Inline<Pinned<Vec<Feature>>>,
    /** `--unhandled-rejections` is written into the executable: the run time prints a warning for some rejections, with Bun's own JavaScript. */
    readonly warnsOfRejections: boolean,
    /** `--aot-allow-code-from-disk`: a path that is known only at run time may name a file with code that the build has not seen. Bun interprets it. */
    public loadsCodeFromDisk: boolean,
    /** `--aot-testing=IsolatedCodeFromDisk`, with `loadsCodeFromDisk`: such a file finds no file of the program. What it names lies on disk. */
    public isolatesCodeFromDisk: boolean,
    /** `bun test --aot` without `--aot-allow-code-from-disk`: `loadsCodeFromDisk` holds for the files of the tests. A file that an executable would hold too finds what it finds there. */
    readonly onlyTestsLoadCodeFromDisk: boolean,
    readonly orderFiles: Inline<Pinned<Buf>>,
    public recordsOrder: boolean,
    /** The absolute paths of what the build writes besides the executable: the metafiles, the map of `--sourcemap=external`. What an earlier build left there is not what a computed path means. */
    readonly otherProducts: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** `--aot-testing=NoExecutable`: the build runs as always and writes no executable. */
    public writesNoExecutable: boolean,
    /** `--aot-testing=DiscardsFirstVisits`: the first visit of every file is thrown away, as one is that ends with an invalid commit, and the file is visited again. The program is the same. */
    public discardsFirstVisits: boolean,
    /** `--aot-testing=CheckOrder=<odd number>`: the order in which the checker's threads take the files. 1: as always. 4294967295: the last file first. Any other number: a fixed permutation. The program and its type errors are the same. */
    public checkOrder: u32,
    /** `--aot-testing=TypeErrorsWarn`: a type error is printed as `bun test --aot` prints it, and the executable is built. What is compiled is the same. */
    public typeErrorsWarn: boolean,
    readonly runsInPlace: boolean,
    public missingTsconfigOverride: Bytes | null,
    readonly checksOnly: boolean,
    /** `bun check --aot`: the program's own TypeScript is checked file by file, as `bun check` checks it. */
    readonly looksForTypeErrors: boolean,
    readonly dependencyTypeErrors: DependencyTypeErrors,
    /** `bun test --aot`: `@jest/globals` and `vitest` are `bun:test`, as in `bun test`. */
    readonly runsTests: boolean,
    /** `bun test --globals=vitest`. */
    public hasGlobalsOfVitest: boolean,
    /** `bun test --aot --coverage`: the files that the report is about count how often their parts run. */
    readonly countsExecutions: boolean,
    /** `--watch` starts to watch each file here. */
    public beforeRead: ((a: Bytes) => void) | null,
    /** `bun test --aot --rerun-each`: the runner loads each test file several times in one realm, and what the file imports stays as it is. */
    readonly entryPointsRunAgain: boolean,
    /** `bun test --aot --isolate` or `--parallel`: a TypeScript module that exports a name of another module is linked without the export where that module lacks the name, as under plain `bun test` with those flags. */
    readonly typescriptDropsAbsentExports: boolean,
    /**
     * `bun test --aot --isolate` or `--parallel`: the runner gives each test file a fresh realm of one VM, and each realm runs an instance of the program of its own.
     * `Bun.s3` and the environments of native addons are carried from one realm to the next, so a later file may call a function of an earlier one.
     */
    readonly runsInSeveralRealms: boolean,
    readonly replacedByTests: Inline<Pinned<ReplacedByTests>>,
    /** Only a build of Bun with Fuzzilli looks at it. */
    readonly preload: Preload | null,
    public threadCount: u32 | null,
    /** Whose built-ins and code of the run time the program gets. `null`: those of the platform that the compiler runs on. No flag sets it. */
    readonly platform: TargetPlatform | null,
    /** What `--define` or bunfig.toml names, without what the build defines by itself. `bun run` replaces these too. */
    readonly userDefinedNames: Inline<Pinned<Vec<Bytes>>>,
    readonly optionWords: Inline<Pinned<Vec<Bytes>>>,
    readonly hardeningNames: Inline<Pinned<Vec<Bytes>>>,
    /** Option words that only `hardeningNames` ask for. */
    readonly hardeningWords: Inline<Pinned<Vec<Bytes>>>,
  ) {}

  clone(this: Pinned<AotOptions>): AotOptions {
    const missingTsconfigOverride = this.missingTsconfigOverride;
    const preload = this.preload;
    return new AotOptions(
      this.embedsFunctionSource,
      this.explain,
      this.trim.clone(),
      this.takesFirstTexts,
      this.emitsSymbols,
      this.omitsBuiltinModules,
      this.obfuscates,
      this.keepsNames,
      this.codeGenerationFromStrings,
      this.admitsInspector,
      this.featuresOfEmbeddedOptions.clone(),
      this.warnsOfRejections,
      this.loadsCodeFromDisk,
      this.isolatesCodeFromDisk,
      this.onlyTestsLoadCodeFromDisk,
      this.orderFiles.clone(),
      this.recordsOrder,
      vecOf(this.otherProducts.all().map(x => pinned(x.clone()))),
      this.writesNoExecutable,
      this.discardsFirstVisits,
      this.checkOrder,
      this.typeErrorsWarn,
      this.runsInPlace,
      missingTsconfigOverride !== null ? kept(missingTsconfigOverride) : null,
      this.checksOnly,
      this.looksForTypeErrors,
      this.dependencyTypeErrors,
      this.runsTests,
      this.hasGlobalsOfVitest,
      this.countsExecutions,
      this.beforeRead,
      this.entryPointsRunAgain,
      this.typescriptDropsAbsentExports,
      this.runsInSeveralRealms,
      this.replacedByTests.clone(),
      preload !== null ? preload.clone() : null,
      this.threadCount,
      this.platform,
      vecOf(this.userDefinedNames.all().map(x => kept(x))),
      vecOf(this.optionWords.all().map(x => kept(x))),
      vecOf(this.hardeningNames.all().map(x => kept(x))),
      vecOf(this.hardeningWords.all().map(x => kept(x))),
    );
  }

  hidesNames(this: Pinned<AotOptions>): boolean {
    return this.obfuscates && !this.keepsNames;
  }
}

/** `bun test --aot`: what the runner tells the build, because no file of the run spells it. The build itself finds what the files replace. */
export class ReplacedByTests implements Value {
  constructor(
    /** Members of built-in objects, by their numbers in the table of this Bun: the globals of a window, which the runner defines for a test file that asks for a DOM, and under `--isolate=modules` `process.argv` and `Bun.argv`, which it sets again between test files. */
    readonly builtins: Inline<Pinned<Vec<u32>>>,
    /** The test files, as the runner has found them. */
    readonly testFiles: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** The file of each `--preload`. One that nothing resolves: as it is written. */
    readonly preloads: Inline<Pinned<Vec<Pinned<Buf>>>>,
  ) {}

  become(this: Pinned<ReplacedByTests>, other: ReplacedByTests): void {
    this.builtins.become(other.builtins);
    this.testFiles.become(other.testFiles);
    this.preloads.become(other.preloads);
  }

  moved(): ReplacedByTests {
    return new ReplacedByTests(this.builtins.moved(), this.testFiles.moved(), this.preloads.moved());
  }

  clone(this: Pinned<ReplacedByTests>): ReplacedByTests {
    return new ReplacedByTests(
      this.builtins.clone(),
      vecOf(this.testFiles.all().map(x => pinned(x.clone()))),
      vecOf(this.preloads.all().map(x => pinned(x.clone()))),
    );
  }

  static default(): Pinned<ReplacedByTests> {
    "use inline";
    return new ReplacedByTests(new Vec<u32>(), new Vec<Pinned<Buf>>(), new Vec<Pinned<Buf>>());
  }
}

/** `bun check --aot`: type errors in the TypeScript sources of dependencies. */
export const enum DependencyTypeErrors {
  NotChecked,
  /** One warning for each package. */
  Counted,
  /** `--all`: each is an error, like one in the program's own files. */
  Listed,
}

export const enum TargetPlatform {
  Darwin,
  Linux,
  Windows,
}

export const EXPLAIN_SET_ALLOCATIONS: ExplainSet = 1 << 5;
export const EXPLAIN_SET_CHECKS: ExplainSet = 1 << 2;
export const EXPLAIN_SET_CHECKS_JSON: ExplainSet = 1 << 3;
export const EXPLAIN_SET_FORMS: ExplainSet = 1 << 6;
export const EXPLAIN_SET_JSON: ExplainSet = 1 << 1;
export const EXPLAIN_SET_RUNTIME_USE: ExplainSet = 1 << 4;
export const EXPLAIN_SET_STATISTICS: ExplainSet = 1 << 7;
export const EXPLAIN_SET_TEXT: ExplainSet = 1 << 0;
