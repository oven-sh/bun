"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, endsWithText, isSame, isText, kept, startsWithText } from "../../../rust/bytes.ts";
import { caught, failureOf, unreachable } from "../../../rust/core.ts";
import { Formatter, shownFloat64 } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { Records } from "../../../rust/records.ts";
import { Pulled, Vec, mappedList, pinned, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, letters, subarray } from "dough";
import { checkCommandRun_SemaDriverReportFn as run, run_U8AndSemaDriverReportFn } from "../../ahead.ts";
import type { ImportRecord } from "../../ast/import-record.ts";
import { Data, Kind0, LOC_EMPTY, Location, Log, Msg, Source } from "../../ast/index.ts";
import { Loader, loaderFromString, loaderIsJavascriptLike } from "../../ast/loader.ts";
import { Target } from "../../ast/target.ts";
import { ThrownErrorError } from "../../bun-core/error.ts";
import { parseDecimal } from "../../bun-core/fmt.ts";
import {
  Destination as OutputDestination,
  enableAnsiColorsStderr,
  enableAnsiColorsStdout,
  err as outputErr,
  errGeneric,
  errSys,
  errorName,
  fileFrom,
  isAiAgent,
  isGithubAction,
  isStderrTty,
  isStdoutTty,
  printTintedTo,
} from "../../bun-core/output.ts";
import { fileWinsize } from "../../bun-core/progress.ts";
import { contains, containsAny, withoutUtf8Bom } from "../../bun-core/string/immutable.ts";
import { type Fd, fdCwd, fdStderr, fdStdout, getcwd } from "../../bun-core/util.ts";
import { ThrownBundlerErrorError } from "../../bundler/error.ts";
import { scanImportRecords } from "../../bundler/index.ts";
import { type TypeChecked, loadersFromTransformOptions } from "../../bundler/options.ts";
import {
  ConvertedTable,
  type LongEntry,
  buildLongIndex_Help17,
  convertParamsArray_Help17,
  countFlags,
  countMulti,
  countSingle,
} from "../../clap/comptime.ts";
import { ThrownClapErrorError } from "../../clap/error.ts";
import {
  Diagnostic as ClapDiagnostic,
  Help,
  IgnoredLongFlags,
  Names,
  ParamHelp,
  type ParamUsize,
  ParseOptions,
  Values,
  paramSlicesConcat_17,
  paramSlicesConcat_18,
  parseWithTable,
} from "../../clap/index.ts";
import type { StringArrayHashMap } from "../../collections/array-hash-map.ts";
import { usizeTryFromTryFrom, usizeTryFromWide } from "../../common/answers.ts";
import { OfBuf } from "../../common/manuals.ts";
import { dropGlobWalkerIteratorSyscallAccessorFalse, dropGlobWalkerSyscallAccessorFalse } from "../../common/members.ts";
import {
  GlobWalker,
  GlobWalkerIteratorDirEntryAccessorFalse,
  type SyscallAccessor,
  type SyscallDirIter,
  type WorkItem,
} from "../../glob/glob-walker.ts";
import type { VirtualMachine } from "../../jsc/virtual-machine.ts";
import { type Cow, CowKind } from "../../model/alloc/borrow.ts";
import { exit } from "../../model/core.ts";
import { errorWriter, flush } from "../../model/core/output.ts";
import { printIfAsked } from "../../model/hints.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { Tag } from "../../options-types/command-tag.ts";
import { tryGet } from "../../options-types/context.ts";
import { NODE_MODULES_NEEDLE, dirnameOrRoot, extension as pathsExtension } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import { ThrownResolverErrorError } from "../../resolver/error.ts";
import { FileSystem } from "../../resolver/index.ts";
import { checkArguments, exec, rejectFlagsRequiringAot } from "./check-command/compile-check.ts";
import { tagPrintHelp } from "./index.ts";
import { print } from "./lint-command.ts";
import { directoryOfCwd } from "./script-or-command.ts";
import { expectManyThreads } from "./short-run.ts";
import { BUNDLED } from "./typescript-libs.ts";
import { runFromCommandLine } from "../../sema/baselines/index.ts";
import type { CompilerOption } from "../../sema/driver/compile.ts";
import { Layout, Style, metadataOf, writeDiagnostics, writeSlowestFiles, writeSummary } from "../../sema/driver/format.ts";
import { Provided, checkEntryPointDirs, fromNative, isBelowBackslash, toNative } from "../../sema/driver/host.ts";
import {
  CommandLine,
  type Diagnostic as DriverDiagnostic,
  FlagErrorKind,
  LibsKind,
  MAX_SHOWN_LINE,
  PlanOptions,
  type Progress,
  type RejectedFlag,
  type Report,
  Request,
  SHORT_OPTION_NAMES,
  TaskSize,
  checkProvidedThen,
  checkProvidedThen_SemaDriverReportFn,
  parseCommandLine,
  tristate,
} from "../../sema/driver/index.ts";
import { Category } from "../../sema/messages.ts";
import { ScriptKind, scriptKindDiffersFromName } from "../../sema/resolve.ts";
import type { Dir } from "../../sys/dir.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { chdir, existsZ } from "../../sys/index.ts";
import { GuardedBy2 } from "../../threading/guarded.ts";

const BYTES_ALSO_REPORT_THE_ERRORS_B_BUN_20: Bytes = letters(
  "Also report the errors <b>bun compile<r> would report for these entry points",
);

const BYTES_ALSO_REPORT_THE_ERRORS_BUN_COM: Bytes = letters("Also report the errors bun compile would report for these entry points");

const BYTES_ONE_LINE_PER_ERROR_LIKE_B_TS: Bytes = letters("One line per error, like <b>tsc --pretty false<r> <d>(default when piped)<r>");

const BYTES_ONE_LINE_PER_ERROR_LIKE_TSC_2D: Bytes = letters("One line per error, like tsc --pretty false (default when piped)");

const REPORT_ONLY_THE: Bytes = letters("Report only the errors of the files you name, not of the files they import");

const RUN_THE_TYPE: Bytes = letters("Run the type checker even if the project has a <b>check<r> script");

const SHOW_EVERY_ERROR: Bytes = letters("Show every error <d>(above 50, identical errors are grouped)<r>");

const SHOW_SOURCE_CODE: Bytes = letters("Show source code around each error <d>(default in a terminal)<r>");

const BYTES_WITH_AOT_LIST_THE_CODE_THAT_2: Bytes = letters(
  "With --aot: list the code that would compile to a slow path and how to fix it, worst first. Other reports: <b>guards<r>, <b>json<r>, <b>trim<r>",
);

const BYTES_WITH_AOT_LIST_THE_CODE_THAT_3: Bytes = letters(
  "With --aot: list the code that would compile to a slow path and how to fix it, worst first. Other reports: guards, json, trim",
);

const BYTES_WITH_AOT_SUBSTITUTE_K_WITH_20: Bytes = letters(
  "With --aot: substitute k with v while parsing, like <b>bun compile --define<r>",
);

const BYTES_WITH_AOT_SUBSTITUTE_K_WITH_2: Bytes = letters("With --aot: substitute k with v while parsing, like bun compile --define");

const PROJECT: Lasting<Pinned<ParamHelp>[]> = [
  pinned(
    new ParamHelp(
      new Help(letters("Path to a tsconfig.json or its directory"), letters("Path to a tsconfig.json or its directory"), letters("path")),
      new Names(112, letters("project"), [letters("tsconfig-override")]),
      Values.One,
    ),
  ),
];

/** Only listed for `--help`. It's parsed as a compiler option. */
const PRETTY: Lasting<Pinned<ParamHelp>[]> = [
  pinned(
    new ParamHelp(
      new Help(SHOW_SOURCE_CODE, letters("Show source code around each error (default in a terminal)"), letters("bool")),
      new Names(null, letters("pretty"), []),
      Values.OneOptional,
    ),
  ),
];

const OTHERS: Lasting<Pinned<ParamHelp>[]> = [
  pinned(
    new ParamHelp(
      new Help(
        letters("Check the projects in <b>references<r> too, like <b>tsc -b<r>"),
        letters("Check the projects in references too, like tsc -b"),
        NOTHING,
      ),
      new Names(98, letters("build"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(BYTES_ONE_LINE_PER_ERROR_LIKE_B_TS, BYTES_ONE_LINE_PER_ERROR_LIKE_TSC_2D, NOTHING),
      new Names(null, letters("no-pretty"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(SHOW_EVERY_ERROR, letters("Show every error (above 50, identical errors are grouped)"), NOTHING),
      new Names(null, letters("all"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Number of threads <d>(default: one per CPU core)<r>"),
        letters("Number of threads (default: one per CPU core)"),
        letters("n"),
      ),
      new Names(null, letters("threads"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(new Help(REPORT_ONLY_THE, REPORT_ONLY_THE, NOTHING), new Names(null, letters("no-follow-imports"), []), Values.None),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Print load and check times, and the slowest files"),
        letters("Print load and check times, and the slowest files"),
        NOTHING,
      ),
      new Names(null, letters("timing"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(BYTES_ALSO_REPORT_THE_ERRORS_B_BUN_20, BYTES_ALSO_REPORT_THE_ERRORS_BUN_COM, NOTHING),
      new Names(null, letters("aot"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(BYTES_WITH_AOT_LIST_THE_CODE_THAT_2, BYTES_WITH_AOT_LIST_THE_CODE_THAT_3, letters("report")),
      new Names(null, letters("explain"), []),
      Values.ManyOptional,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(BYTES_WITH_AOT_SUBSTITUTE_K_WITH_20, BYTES_WITH_AOT_SUBSTITUTE_K_WITH_2, letters("k=v")),
      new Names(null, letters("define"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(NOTHING, NOTHING, letters("level")),
      new Names(null, letters("disallow-code-generation-from-strings"), []),
      Values.OneOptional,
    ),
  ),
  pinned(new ParamHelp(new Help(NOTHING, NOTHING, NOTHING), new Names(null, letters("trim"), []), Values.None)),
  pinned(
    new ParamHelp(
      new Help(letters("Set the working directory"), letters("Set the working directory"), letters("path")),
      new Names(null, letters("cwd"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(RUN_THE_TYPE, letters("Run the type checker even if the project has a check script"), NOTHING),
      new Names(null, letters("no-script"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Print this help menu"), letters("Print this help menu"), NOTHING),
      new Names(104, letters("help"), []),
      Values.None,
    ),
  ),
  pinned(new ParamHelp(new Help(NOTHING, NOTHING, NOTHING), new Names(null, letters("no-emit"), []), Values.None)),
  pinned(new ParamHelp(new Help(NOTHING, NOTHING, letters("POS")), new Names(null, null, []), Values.Many)),
];

export class Options implements Value {
  constructor(
    /** The paths, `--project`, `--build`, `--strict`, `--target es2022` and so on. */
    readonly commandLine: Inline<Pinned<CommandLine>>,
    public threads: usize,
    /** `--pretty`, `--no-pretty`. If neither is given, it depends on the output destination. */
    public pretty: boolean | null,
    /** `--all`: never group identical errors. */
    readonly all: boolean,
    readonly timing: boolean,
    /** `--no-follow-imports` */
    readonly onlyNamedFiles: boolean,
    readonly aot: boolean,
    readonly explain: Inline<Pinned<Vec<Bytes>>>,
    readonly codeGenerationFlag: Bytes | null,
    readonly defines: Inline<Pinned<Vec<Bytes>>>,
    readonly trim: boolean,
  ) {}

  moved(): Options {
    return new Options(
      this.commandLine.moved(),
      this.threads,
      this.pretty,
      this.all,
      this.timing,
      this.onlyNamedFiles,
      this.aot,
      this.explain.moved(),
      this.codeGenerationFlag,
      this.defines.moved(),
      this.trim,
    );
  }
}

const PARAMS_PARTS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [PROJECT, PRETTY, OTHERS];

const P_PARTS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [PROJECT, OTHERS];

export function usageError(args: string): never {
  errGeneric("{}", [args]);
  printTintedTo(OutputDestination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} run 'bun check --help' for more information\n`);
  exit(1);
}

export const PARAMS: Lasting<Pinned<ParamHelp>[]> = paramSlicesConcat_18(PARAMS_PARTS);

const P: Lasting<Pinned<ParamHelp>[]> = paramSlicesConcat_17(P_PARTS);

const CONV: Lasting<Pinned<ParamUsize>[]> = convertParamsArray_Help17(P);

const LONG: Lasting<LongEntry[]> = buildLongIndex_Help17(P);

/** Compiler options aren't in the table. See `unknownLongFlagsArePositional`. */
const TABLE: Pinned<ConvertedTable> = ConvertedTable.fromConst(CONV, countFlags(P), countSingle(P), countMulti(P), LONG);

/**
 * True if `args` has `--build` in any form `clap` accepts: `--build`, `-b`, or a `b` in a group of
 * short flags before `p`, which takes a value.
 */
function hasBuildFlag(args: Lasting<Bytes[]>): boolean {
  let found: boolean = false;
  for (const arg of args) {
    if (isText(arg, "--")) break;
    let holds: boolean;
    if (isText(arg, "--build")) {
      holds = true;
    } else {
      done2: {
        if (arg.length >= 1 && arg[0] === ch("-")) {
          const shorts = arg.subarray(1);
          if (!startsWithText(shorts, "-")) {
            let holds2: boolean = false;
            for (const short of shorts) {
              if (short === ch("p")) break;
              if (short === ch("b")) {
                holds2 = true;
                break;
              }
            }
            holds = holds2;
            break done2;
          }
        }
        holds = false;
      }
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

/** `args` is everything after `check`. */
function parse(args: Lasting<Bytes[]>): Options {
  const diagnostic = ClapDiagnostic.default();
  const parsed = caught(
    () =>
      parseWithTable(
        TABLE,
        new ParseOptions(
          diagnostic,
          /* stopAfterPositionalAt */ 0,
          /* shortAliases */ SHORT_OPTION_NAMES,
          /* unknownLongFlagsArePositional */ true,
          /* unknownLongFlagsAreErrors */ false,
          IgnoredLongFlags.default(),
          /* unknownLongFlags */ null,
        ),
      ),
    ThrownClapErrorError,
  );
  if (parsed instanceof ThrownClapErrorError) {
    const err = parsed.error;
    failureOf(() => diagnostic.report(errorWriter(), err), ThrownClapErrorError);
    printTintedTo(OutputDestination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} run 'bun check --help' for more information\n`);
    exit(1);
  }
  if (parsed.flag(letters("--help"))) {
    tagPrintHelp(Tag.CheckCommand, true);
    exit(0);
  }
  const cwd = parsed.option(letters("--cwd"));
  if (cwd !== null) {
    // The path is a temporary so that it's freed before `exit`, which never returns.
    let changed: true | ThrownSysErrorError;
    try {
      const self = directoryOfCwd(cwd);
      chdir(self.asSlice());
      changed = true;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      changed = e;
    }
    if (changed instanceof ThrownSysErrorError) {
      const err = changed.error;
      errSys(err, 'Could not change directory to "{}"', [asUtf8(cwd)]);
      exit(1);
    }
  }
  const all = parsed.flag(letters("--all"));
  const timing = parsed.flag(letters("--timing"));
  const onlyNamedFiles = parsed.flag(letters("--no-follow-imports"));
  const aot = parsed.flag(letters("--aot"));
  const explain = pinned(vecOf(parsed.options(letters("--explain")).slice()));
  const codeGenerationFlag = parsed.option(letters("--disallow-code-generation-from-strings"));
  const defines = pinned(vecOf(parsed.options(letters("--define")).slice()));
  const trim = parsed.flag(letters("--trim"));
  const options = pinned(
    new Options(
      CommandLine.default(),
      /* threads */ 0,
      /* pretty */ null,
      all,
      timing,
      onlyNamedFiles,
      aot,
      explain.moved(),
      codeGenerationFlag,
      defines.moved(),
      trim,
    ),
  );
  if (!options.aot) rejectFlagsRequiringAot(options);
  const threads = parsed.option(letters("--threads"));
  if (threads !== null) {
    const n = parseDecimal<usize>(threads, usizeTryFromTryFrom, usizeTryFromWide);
    if (n !== null && n > 0) {
      options.threads = n;
    } else {
      usageError(`--threads takes a number above zero, not "${asUtf8(threads)}"`);
    }
  }
  // Arguments before `check` belong to `bun`, like those from `BUN_OPTIONS`. Unknown flags there
  // are skipped, as in every other command.
  const positionals = parsed.positionals();
  const check_ = positionFrom(0, positionals.length, i => isText(positionals[i], "check"));
  const positionals2 = subarray(positionals, check_ !== null ? check_ + 1 : 0);
  // Everything after `--` is a path, even if it looks like a flag.
  const position = positionFrom(0, args.length, i => isText(args[i], "--"));
  const afterDashes = position !== null ? args.length - position - 1 : 0;
  const at = Math.max(positionals2.length - afterDashes, 0);
  const flags = subarray(positionals2, 0, at);
  const paths = subarray(positionals2, at);
  const commandLine = pinned(parseCommandLine(flags, workingDirectory().bytes()));
  if (commandLine.rejected.length > 0) {
    const rejected = commandLine.rejected.room[0];
    reject(rejected);
  }
  for (const path of paths) commandLine.paths.push(Buf.of(path));
  const project = parsed.option(letters("--project"));
  if (project !== null) commandLine.project = Buf.of(project);
  // Before `check`, `-b` is `--bun`.
  const more = parsed.flag(letters("--build")) && hasBuildFlag(args);
  commandLine.build ||= more;
  const projects = bitOf(commandLine.project !== null) + commandLine.paths.length;
  if (commandLine.build && projects > 1) usageError("--build takes one project");
  if (options.onlyNamedFiles) {
    const all: Lasting<[boolean, string][]> = [
      [commandLine.build, "--build"],
      [options.aot, "--aot"],
    ];
    for (const [isGiven, flag] of all) {
      if (isGiven) {
        usageError(`--no-follow-imports does not work with ${flag}`);
      }
    }
    // No path means the whole project. An `@file` without a line gives none.
    if (commandLine.paths.length === 0 && commandLine.errors.length === 0) usageError("--no-follow-imports needs the files to check");
  }
  options.pretty = !parsed.flag(letters("--no-pretty")) && tristate(commandLine.compilerOptions.all(), letters("pretty"));
  if (options.aot) checkArguments(commandLine);
  options.commandLine.become(commandLine);
  return options.moved();
}

export function reject(rejected: RejectedFlag): never {
  const flag = rejected.flag.bytes();
  const error = rejected.error;
  switch (error.kind) {
    case FlagErrorKind.Unknown:
      usageError(`Unknown flag "${asUtf8(flag)}"`);
    case FlagErrorKind.NeedsValue:
      usageError(`${asUtf8(flag)} needs a value`);
    case FlagErrorKind.BadValue: {
      const allowed = error.value;
      if (allowed.length === 0) {
        const buf = rejected.value;
        usageError(`${asUtf8(flag)} does not take "${asUtf8(buf !== null ? buf.bytes() : NOTHING)}"`);
      }
      const errorAllowed = error.value;
      const all = pinned(new Buf());
      let isFirst = true;
      for (const item of errorAllowed.all()) {
        if (!isFirst) all.addShort(0x202cn, 2);
        isFirst = false;
        all.add(item);
      }
      usageError(`${asUtf8(flag)} must be one of: ${asUtf8(all.bytes())}`);
    }
  }
}

export function workingDirectory(): Buf {
  const buf = pinned(pathBufferPoolGet());
  try {
    const cwd = caught(() => getcwd(buf.buf), ThrownErrorError);
    if (!(cwd instanceof ThrownErrorError)) return Buf.of(cwd);
    const err = cwd.error;
    outputErr(errorName(err), "Could not read the working directory");
    exit(1);
  } finally {
    buf.drop();
  }
  unreachable();
}

/** The paths to check. */
export const enum PathsKind {
  /** `bun check`'s arguments. */
  Arguments,
  /** See `Request.areEntryPoints`. */
  EntryPoints,
}
export type Paths =
  | { readonly kind: PathsKind.Arguments; readonly value: Pinned<Options> }
  | { readonly kind: PathsKind.EntryPoints; readonly value: Entries };

/** See the `Request` fields with the same names. */
export class Entries implements Value {
  constructor(
    readonly paths: Lasting<Pinned<Buf>[]>,
    readonly scriptKinds: Lasting<[Pinned<Buf>, ScriptKind][]>,
    readonly scriptKindsByExtension: Lasting<[Pinned<Buf>, ScriptKind][]>,
    readonly conditions: Lasting<Bytes[]>,
  ) {}

  static default(): Entries {
    return new Entries(/* paths */ [], /* scriptKinds */ [], /* scriptKindsByExtension */ [], /* conditions */ []);
  }
}

export function runQuietly(
  cwd: Bytes,
  project: Bytes | null,
  paths: Paths,
  compilerOptions: Lasting<CompilerOption[]>,
  threads: usize,
  progress: Pinned<Progress> | null,
  provided: Pinned<Provided>,
  then: (a: Pinned<Report>) => Pinned<Report>,
): Report {
  "use inline";
  const request = checkCommandRequest(cwd, project, paths, compilerOptions, threads, progress);
  return checkProvidedThen_SemaDriverReportFn(request, withPages(cwd, provided), then);
}

export function runQuietly_U8AndSemaDriverReportFn(
  cwd: Bytes,
  project: Bytes | null,
  paths: Paths,
  compilerOptions: Lasting<CompilerOption[]>,
  threads: usize,
  progress: Pinned<Progress> | null,
  provided: Pinned<Provided>,
  then: (a: Pinned<Report>) => [u8, Pinned<Report>],
): [u8, Pinned<Report>] {
  "use inline";
  const request = checkCommandRequest(cwd, project, paths, compilerOptions, threads, progress);
  return checkProvidedThen<[u8, Pinned<Report>]>(request, withPages(cwd, provided), then);
}

/** Returns `provided` with `Provided.scriptsOfPage` set. */
export function withPages(cwd: Bytes, provided: Pinned<Provided>): Provided {
  // One thread at a time, because the first call initializes the `FileSystem` that the scanner
  // reads.
  const cwd2 = pinned(Buf.of(cwd));
  const turn = GuardedBy2.new<true>(true);
  return new Provided(
    provided.alreadyRead.moved(),
    provided.beforeRead,
    page => {
      using turn2 = turn.lock();
      const all = importsOfPage(cwd2.bytes(), toNative(page)).all();
      const vec = pinned(new Vec<Pinned<Buf>>());
      for (const item of all) {
        if (!hasTypes(item.bytes())) continue;
        vec.push(fromNative(item.bytes()));
      }
      return vec;
    },
    provided.keepsByteOrderMarks,
    provided.endsTheProcess,
  );
}

export function checkCommandRequest(
  cwd: Bytes,
  project: Bytes | null,
  paths: Paths,
  compilerOptions: Lasting<CompilerOption[]>,
  threads: usize,
  progress: Pinned<Progress> | null,
): Pinned<Request> {
  let entries: Entries;
  let commandLine: Pinned<CommandLine> | null;
  let planOptions: Pinned<PlanOptions>;
  if (paths.kind === PathsKind.Arguments) {
    const options = paths.value;
    const optionsCommandLine = options.commandLine;
    const paths2 = new Entries(optionsCommandLine.paths.all(), /* scriptKinds */ [], /* scriptKindsByExtension */ [], /* conditions */ []);
    const planOptions2 = pinned(
      new PlanOptions(
        TaskSize.ByCost,
        /* discardsFirstVisits */ false,
        /* afterFileOnlyForCheckedFiles */ false,
        /* checksOnlyRequestedPaths */ false,
        /* reportsOnlyRequestedPaths */ options.onlyNamedFiles,
        /* timesFiles */ options.timing,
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
    );
    entries = paths2;
    commandLine = optionsCommandLine;
    planOptions = planOptions2;
  } else {
    entries = paths.value;
    commandLine = null;
    planOptions = PlanOptions.default();
  }
  return new Request(
    cwd,
    project,
    /* listedProjects */ null,
    commandLine !== null && commandLine.build,
    commandLine !== null ? commandLine.errors.all() : [],
    entries.paths,
    /* areEntryPoints */ commandLine === null,
    entries.scriptKinds,
    entries.scriptKindsByExtension,
    entries.conditions,
    compilerOptions,
    threads,
    { kind: LibsKind.Bundled, value: BUNDLED },
    progress,
    /* order */ 1,
    planOptions,
    /* stopsLikeTsc */ true,
    /* usesTypescriptWording */ false,
    /* afterFile */ null,
  );
}

/** Where a report is printed. */
export class Destination implements Value {
  constructor(
    readonly fd: Fd,
    readonly isTty: boolean,
    readonly colors: boolean,
  ) {}

  static stdout(): Destination {
    "use inline";
    return new Destination(fdStdout(), isStdoutTty(), enableAnsiColorsStdout());
  }

  static stderr(): Destination {
    "use inline";
    return new Destination(fdStderr(), isStderrTty(), enableAnsiColorsStderr());
  }
}

/**
 * A terminal user gets a source excerpt around each error, and so does an agent, in tags and
 * without colors, which saves it from opening the files. A pipe or continuous integration gets one
 * line per error.
 */
export function styleFor(cwd: Bytes, pretty: boolean | null, to: Destination, showAll: boolean): Style {
  const layout =
    pretty !== null && pretty
      ? Layout.Pretty
      : pretty !== null && !pretty
        ? Layout.Plain
        : pretty === null && isAiAgent()
          ? Layout.Agent
          : pretty === null && to.isTty
            ? Layout.Pretty
            : Layout.Plain;
  const color = (layout as Layout) === Layout.Pretty && to.colors;
  const githubAnnotations = isGithubAction();
  let width: usize;
  if (to.isTty) {
    // Callers that print a report override this with `Report.isCaseSensitive`.
    const winsize2 = fileWinsize(fileFrom(to.fd));
    width = winsize2 !== null ? winsize2.col : 0;
  } else {
    width = 0;
  }
  return new Style(layout, color, cwd, /* isCaseSensitive */ true, githubAnnotations, width, showAll);
}

/**
 * True if `bun check --run-typescript-tests` exists. `test/cli/check/typescript-go/conformance.ts`
 * uses it. Release builds don't include it.
 */
const HAS_TYPESCRIPT_TEST_RUNNER: boolean = true;

export function checkCommandExec(args: Lasting<Bytes[]>): never {
  printIfAsked(args);
  ("use tool");
  if (HAS_TYPESCRIPT_TEST_RUNNER && args.length >= 1) {
    const first = args[0];
    const rest: Lasting<Bytes[]> = subarray(args, 1);
    if (isText(first, "--run-typescript-tests")) {
      const rest2 = mappedList<Bytes, Bytes>(rest, item => item);
      const passed = runFromCommandLine(rest2.all());
      exit(bitOf(!passed));
    }
  }
  checkCommandExecWith(parse(args));
}

/**
 * `bun --check` without an entry point behaves like `bun check` without arguments. `bun` has
 * already parsed its own arguments.
 */
export function checkCommandExecWithoutArguments(): never {
  const override = tsconfigOverride();
  checkCommandExecWith(
    new Options(
      new CommandLine(
        /* paths */ new Vec<Pinned<Buf>>(),
        /* project */ override !== null ? Buf.of(override) : null,
        /* build */ false,
        /* compilerOptions */ new Vec<CompilerOption>(),
        /* errors */ new Records<DriverDiagnostic>(),
        new Vec<RejectedFlag>(),
      ),
      /* threads */ 0,
      /* pretty */ null,
      /* all */ false,
      /* timing */ false,
      /* onlyNamedFiles */ false,
      /* aot */ false,
      /* explain */ new Vec<Bytes>(),
      /* codeGenerationFlag */ null,
      /* defines */ new Vec<Bytes>(),
      /* trim */ false,
    ),
  );
}

function checkCommandExecWith(options: Pinned<Options>): never {
  if (options.aot) exec(options);
  expectManyThreads();
  const cwd = pinned(workingDirectory());
  const commandLine = options.commandLine;
  // The closure returns the report so that it's never dropped. The process exits instead.
  // Only set here, because this function never returns.
  const project = commandLine.project;
  const [exitCode, report]: [u8, Pinned<Report>] = run_U8AndSemaDriverReportFn(
    cwd.bytes(),
    project !== null ? project.bytes() : null,
    { kind: PathsKind.Arguments, value: options },
    commandLine.compilerOptions.all(),
    options.threads,
    new Provided(
      /* alreadyRead */ HashMap.default2(OfBuf),
      /* beforeRead */ null,
      /* scriptsOfPage */ null,
      /* keepsByteOrderMarks */ false,
      /* endsTheProcess */ true,
    ),
    report => [printReport(report, options, cwd.bytes()), report],
  );
  exit(exitCode);
}

/** Prints the report. Returns the exit code. */
function printReport(report: Pinned<Report>, options: Pinned<Options>, cwd: Bytes): u8 {
  const displayCwd = pinned(fromNative(cwd));
  const base = styleFor(displayCwd.bytes(), options.pretty, Destination.stderr(), options.all);
  const summaryStyle = new Style(
    base.layout,
    enableAnsiColorsStderr(),
    base.cwd,
    report.isCaseSensitive,
    base.githubAnnotations,
    base.width,
    base.showAll,
  );
  // Errors go to stdout, like `tsc`'s. The summary goes to stderr.
  const out = pinned(new Buf());
  const base2 = styleFor(displayCwd.bytes(), options.pretty, Destination.stdout(), options.all);
  writeDiagnostics(
    out,
    report,
    new Style(base2.layout, base2.color, base2.cwd, report.isCaseSensitive, base2.githubAnnotations, base2.width, base2.showAll),
  );
  const summary = pinned(new Buf());
  writeSummary(summary, report, summaryStyle);
  if (options.timing) {
    const how = Formatter.with(1879048224, null, 1);
    const how2 = Formatter.with(1879048224, null, 1);
    summary.addShort(0x2020n, 2);
    summary.addDigits(report.filesLoaded);
    summary.addText(" files loaded in ");
    summary.addText(how.number(shownFloat64((Number(report.loadTime) / 1000000000) * 1000, how.precision)));
    summary.addShort(0x202c736dn, 4);
    summary.addDigits(report.filesChecked);
    summary.addText(" checked in ");
    summary.addText(how2.number(shownFloat64((Number(report.checkTime) / 1000000000) * 1000, how2.precision)));
    summary.addShort(0x202c736dn, 4);
    summary.addDigits(report.queries);
    summary.addText(" queries, ");
    summary.addDigits(Math.trunc(report.deepestStack / 0x400));
    summary.addText(" KB of stack at the most\n");
    if (report.sharedParses > 0) {
      summary.addShort(0x2020n, 2);
      summary.addDigits(report.sharedParses);
      summary.addText(" files parsed for all projects\n");
    }
    writeSlowestFiles(summary, report, summaryStyle);
  }
  return print(out.bytes(), summary.bytes(), bitOf(!report.isOk()));
}

/** A file or snippet that's about to run. */
export class EntryPoint implements Value {
  constructor(
    readonly path: Bytes,
    /** The loader to use. `null` picks one from the file extension. */
    readonly loader: Loader | null,
    /** The source text if it isn't in a file (`-e` or stdin). */
    readonly text: Bytes | null,
  ) {}

  static file(path: Bytes): EntryPoint {
    return new EntryPoint(path, null, null);
  }
}

/**
 * Type-checks `entryPoints` and everything they import before they run. Returns true if there are
 * no errors. Errors go to stderr, so stdout stays the program's.
 */
export function checkBefore(entryPoints: Lasting<EntryPoint[]>, beforeRead: ((a: Bytes) => void) | null): boolean {
  const cwd = pinned(workingDirectory());
  // `--loader`, `--conditions`
  const contextData = tryGet();
  const args = contextData !== null ? contextData.args : null;
  const loaders = args !== null ? args.loaders : null;
  const loaders2 = pinned(loadersFromTransformOptions(loaders, Target.Bun));
  const byExtension = pinned(scriptKindsByExtension(loaders2));
  const bufs = pathsToCheck(cwd.bytes(), entryPoints, byExtension.all());
  if (bufs === null) return true;
  const [paths, scriptKinds] = bufs;
  const onDisk = pinned(vecOf(paths.all().map(x => pinned(x.clone()))));
  onDisk.retain(path => {
    let found: boolean = false;
    for (const entryPoint of entryPoints) {
      const f = (it: EntryPoint): [Bytes, Bytes] | null => {
        const text = it.text;
        if (text === null) return null;
        return [it.path, text];
      };
      const entryPointF = f(entryPoint);
      if (entryPointF === null) continue;
      if (isSame(entryPointF[0], path.bytes())) {
        found = true;
        break;
      }
    }
    return !found;
  });
  if (onDisk.length !== 0 && !canCheck(cwd.bytes(), onDisk.all())) return false;
  const read = pinned(
    alreadyRead(
      cwd.bytes(),
      new Pulled<[Bytes, Bytes]>(
        [],
        (function* (): Generator<[Bytes, Bytes]> {
          for (const entryPoint of entryPoints) {
            const f = (it: EntryPoint): [Bytes, Bytes] | null => {
              const text = it.text;
              if (text === null) return null;
              return [it.path, text];
            };
            const entryPointF = f(entryPoint);
            if (entryPointF === null) continue;
            yield entryPointF;
          }
        })(),
      ),
    ),
  );
  const provided = pinned(
    new Provided(read.moved(), beforeRead, /* scriptsOfPage */ null, /* keepsByteOrderMarks */ false, /* endsTheProcess */ false),
  );
  const entries: Entries = new Entries(paths.all(), scriptKinds.all(), byExtension.all(), args !== null ? args.conditions.all() : []);
  return checkAndReport({ kind: PathsKind.EntryPoints, value: entries }, provided);
}

function canCheck(cwd: Bytes, entryPoints: Lasting<Pinned<Buf>[]>): boolean {
  const log = Log.init();
  const canCheck2 = checkEntryPointDirs(cwd, entryPoints, log);
  log.print(errorWriter());
  flush();
  return canCheck2;
}

export function scriptKindOf(loader: Loader): ScriptKind | null {
  switch (loader) {
    case Loader.Js:
      return ScriptKind.Js;
    case Loader.Jsx:
      return ScriptKind.Jsx;
    case Loader.Ts:
      return ScriptKind.Ts;
    case Loader.Tsx:
      return ScriptKind.Tsx;
    default:
      return null;
  }
}

/**
 * Builds `Request.scriptKindsByExtension`: the extensions in `loaders` (which includes Bun's
 * defaults) whose loader differs from the language TypeScript infers from the extension.
 */
export function scriptKindsByExtension(loaders: Pinned<StringArrayHashMap<Loader>>): Vec<[Pinned<Buf>, ScriptKind]> {
  const all = loaders.inner.keys.all();
  const loaders2 = loaders.inner.values.all();
  const count = Math.min(all.length, loaders2.length);
  const vec = pinned(new Vec<[Pinned<Buf>, ScriptKind]>());
  for (let i = 0; i < count; i++) {
    const f = ([extension, loader]: [Bytes, Loader]): [Bytes, ScriptKind] | null => {
      const scriptKind = scriptKindOf(loader);
      if (scriptKind === null) return null;
      return [extension, scriptKind];
    };
    const f2 = f([all[i], loaders2[i]]);
    if (f2 === null) continue;
    const [extension, scriptKind] = f2;
    if (!scriptKindDiffersFromName(scriptKind, extension)) continue;
    vec.push([Buf.of(f2[0]), f2[1]]);
  }
  return vec.moved();
}

/** True if `hasTypes`, or if `byExtension` lists the path's extension. */
export function hasTypesWith(byExtension: Lasting<[Pinned<Buf>, ScriptKind][]>, path: Bytes): boolean {
  const extension = pathsExtension(path);
  return hasTypes(path) || byExtension.some(x => isSame(x[0].bytes(), extension));
}

/**
 * `checkBefore`'s `beforeRead` under `--watch`. Registers each file with `vm`'s file watcher
 * before the check reads it, so a change during the check restarts the process just like a later
 * change. This covers every file outside `node_modules`, including type-only files and
 * configuration files. Returns `null` if there's no file watcher.
 */
export function watching(vm: VirtualMachine): ((a: Bytes) => void) | null {
  const bunWatcher = vm.bunWatcher;
  if (bunWatcher === null) return null;
  const watcher = bunWatcher.value;
  const cwd = pinned(workingDirectory());
  return (path: Bytes): void => {
    if (!contains(path, letters("/node_modules/"))) {
      // The watcher keys files by their native path.
      const self = pinned(GenericPath.resolve([cwd.bytes(), toNative(path)]));
      watcher.addFileByPathSlow(self.asSlice());
      return;
    }
  };
}

/**
 * Converts `TypeChecked.sources`. A key in `Bun.build`'s `files` may be relative, and its value
 * may start with a byte order mark.
 */
export function alreadyRead(cwd: Bytes, sources: Pulled<[Bytes, Bytes]>): HashMap<Pinned<Buf>, Pinned<Buf>, typeof OfBuf> {
  // The checker would take `a\b/c.ts` for `a/b/c.ts`.
  const map = pinned(HashMap.default2<Pinned<Buf>, Pinned<Buf>, typeof OfBuf>(OfBuf));
  while (!!sources.has()) {
    const i = sources.take();
    const path = pinned(GenericPath.resolve([cwd, i[0]]));
    const bytes = i[1];
    if (!(!isBelowBackslash(path.asSlice()) || !existsZ(path.asSlice()))) continue;
    const k = pinned(fromNative(path.asSlice()));
    const v = pinned(Buf.of(withoutUtf8Bom(bytes)));
    map.insert_4<Pinned<Buf>>(k, v);
  }
  return map.moved();
}

/** `BundleOptions.typeCheck` for `bun build --check`. */
export function checkForBuildCommand(checked: Pinned<TypeChecked>, log: Log): boolean {
  return checkForBuild(checked, log, true);
}

/** `BundleOptions.typeCheck` for `Bun.build({ check: true })`. Prints nothing. */
export function checkForBunBuild(checked: Pinned<TypeChecked>, log: Log): boolean {
  "use tool";
  return checkForBuild(checked, log, false);
}

/**
 * Doesn't reread the bundle's files (`sources`). Adds the errors to `log`, which the build reports
 * like its own. Runs on the bundler's thread.
 */
function checkForBuild(checked: Pinned<TypeChecked>, log: Log, showsProgress: boolean): boolean {
  "use tool";
  const { cwd, tsconfig } = checked;
  const conditions = checked.conditions;
  const { loaders, entryPoints, sources } = checked;
  const byExtension = pinned(scriptKindsByExtension(loaders));
  // The bundler knows each file's loader. Files in `node_modules` always go by their extension.
  const scriptKinds = pinned(new Vec<[Pinned<Buf>, ScriptKind]>());
  const read = pinned(
    alreadyRead(
      cwd,
      new Pulled<[Bytes, Bytes]>(
        [],
        (function* (): Generator<[Bytes, Bytes]> {
          while (!!sources.has()) {
            const [path, text, loader] = sources.take();
            const kindOf = scriptKindOf(loader);
            const scriptKind: ScriptKind | null = kindOf !== null && scriptKindDiffersFromName(kindOf, path) ? kindOf : null;
            if (!contains(path, NODE_MODULES_NEEDLE)) {
              if (scriptKind !== null) scriptKinds.push([Buf.of(path), scriptKind]);
            }
            yield [path, text];
          }
        })(),
      ),
    ),
  );
  const provided = pinned(
    new Provided(
      read.moved(),
      /* beforeRead */ null,
      /* scriptsOfPage */ null,
      /* keepsByteOrderMarks */ false,
      /* endsTheProcess */ false,
    ),
  );
  // Excludes files like `App.svelte`, which a plugin turns into TypeScript.
  const isSource = (path: Bytes): boolean => {
    return hasTypesWith(byExtension.all(), path) || scriptKinds.all().some(x => isSame(x[0].bytes(), path));
  };
  const paths2 = pinned(new Vec<Pinned<Buf>>());
  while (!!entryPoints.has()) {
    const item = entryPoints.take();
    if (!isSource(item)) continue;
    paths2.push(Buf.of(item));
  }
  // Only stylesheets and the like.
  if (paths2.length === 0) return true;
  if (!checkEntryPointDirs(cwd, paths2.all(), log)) return false;
  const paths: Paths = {
    kind: PathsKind.EntryPoints,
    value: new Entries(paths2.all(), scriptKinds.all(), byExtension.all(), conditions),
  };
  const then = (report: Pinned<Report>): Pinned<Report> => report;
  const report = showsProgress
    ? pinned(run(cwd, tsconfig, paths, [], 0, provided, then))
    : pinned(runQuietly(cwd, tsconfig, paths, [], 0, null, provided, then));
  for (const diagnostic of report.diagnostics.all()) {
    const category = diagnostic.category;
    let kind: Kind0;
    switch (category) {
      case Category.Error:
        kind = Kind0.Err;
        break;
      case Category.Warning:
        kind = Kind0.Warn;
        break;
      default:
        continue;
    }
    if ((kind as Kind0) === Kind0.Err) log.errors = (log.errors + 1) >>> 0;
    else log.warnings = (log.warnings + 1) >>> 0;
    const data = logDataOf(diagnostic);
    const metadata = metadataOf(diagnostic);
    const diagnostics = diagnostic.related.all();
    const vec = pinned(new Vec<Data>());
    vec.reserve(diagnostics.length);
    for (const diagnostic of diagnostics) vec.push(logDataOf(diagnostic));
    const notes = vec.all();
    log.addMsg(new Msg(kind, data, metadata, notes, /* redactSensitiveInformation */ false));
  }
  for (const file of report.incomplete.all()) {
    const path = toNative(file.path.bytes());
    log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, asUtf8(file.message(path).bytes()));
  }
  return report.isOk();
}

/**
 * The message, like `TS2322: Type 'string' is not assignable to type 'number'.`, with its
 * location.
 */
export function logDataOf(reported: Pinned<DriverDiagnostic>): Data {
  const text = pinned(new Buf(reported.text.length + 8));
  if (reported.code !== 0) {
    text.addShort(0x5354n, 2);
    text.addDigits(reported.code);
    text.addShort(0x203an, 2);
  }
  text.add(reported.text.bytes());
  const lineText = (): Bytes | null => {
    if (reported.line < reported.sourceLine) return null;
    const index = reported.line - reported.sourceLine;
    if (index >= reported.source.length) return null;
    const line = reported.source.room[index];
    // A longer line is truncated, so the column may be past its end.
    return line.length <= MAX_SHOWN_LINE ? kept(line) : null;
  };
  const cow: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Owned, value: text };
  let location: Location | null;
  if (reported.path.length !== 0) {
    const file = kept(toNative(reported.path.bytes()));
    const text = lineText();
    const length = Math.max(reported.end - reported.start, 0);
    const offset = reported.start;
    const line = reported.line | 0;
    const column = reported.column | 0;
    location = new Location(file, /* namespace */ letters("file"), text, length, offset, line, column);
  } else {
    location = null;
  }
  return new Data(cow, location);
}

/**
 * Decides by the extension. Files that are neither TypeScript nor JavaScript, like stylesheets and
 * HTML pages, have no types to check.
 */
function hasTypes(path: Bytes): boolean {
  const loader = loaderFromString(pathsExtension(path));
  return loader !== null && loaderIsJavascriptLike(loader);
}

/**
 * Returns the paths to check for `entryPoints` (relative to `cwd`) and `Request.scriptKinds`,
 * or `null` if no entry point has types to check.
 */
function pathsToCheck(
  cwd: Bytes,
  entryPoints: Lasting<EntryPoint[]>,
  byExtension: Lasting<[Pinned<Buf>, ScriptKind][]>,
): [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<[Pinned<Buf>, ScriptKind]>>] | null {
  const hasTypes = (path: Bytes): boolean => hasTypesWith(byExtension, path);
  const paths = pinned(new Vec<Pinned<Buf>>());
  const scriptKinds = pinned(new Vec<[Pinned<Buf>, ScriptKind]>());
  for (const entryPoint of entryPoints) {
    const path = entryPoint.path;
    if (endsWithText(path, ".html")) {
      for (const page of pagesOf(cwd, path).all()) {
        const scripts = pinned(importsOfPage(cwd, page.bytes()));
        for (const script of scripts.all()) {
          if (!hasTypes(script.bytes())) continue;
          paths.push(script);
        }
      }
    } else {
      const loader = entryPoint.loader;
      if (loader !== null) {
        // An explicit loader overrides the extension.
        const scriptKind = scriptKindOf(loader);
        if (scriptKind === null) continue;
        paths.push(Buf.of(path));
        if (scriptKindDiffersFromName(scriptKind, path)) scriptKinds.push([Buf.of(path), scriptKind]);
      } else if (hasTypes(path)) {
        paths.push(Buf.of(path));
      }
    }
  }
  return paths.length !== 0 ? [paths, scriptKinds] : null;
}

/**
 * The pages `bun` serves for the argument `page`. If `page` may be a glob, src/js/internal/html.ts
 * expands it with `new Bun.Glob(page).scanSync(cwd)`. Pages in `node_modules` are excluded.
 */
function pagesOf(cwd: Bytes, page: Bytes): Vec<Pinned<Buf>> {
  const pages = pinned(new Vec<Pinned<Buf>>());
  if (!containsAny(page, letters("*{"))) {
    pages.push(Buf.of(page));
  } else {
    // `scanSync`'s defaults: files only.
    const held = caught(() => GlobWalker.initWithCwdSyscallAccessor(page, cwd, false, false, false, false, true, null), ThrownErrorError);
    const held2:
      Pinned<GlobWalker<SyscallAccessor, Vec<Pinned<WorkItem<SyscallAccessor, Pinned<Dir>>>>>> | ThrownSysErrorError | ThrownErrorError =
      held;
    let resultLives = true;
    try {
      if (!(held instanceof ThrownErrorError) && !(held instanceof ThrownSysErrorError)) {
        resultLives = false;
        try {
          const matches = pinned(
            GlobWalkerIteratorDirEntryAccessorFalse.new<
              SyscallAccessor,
              Vec<Pinned<WorkItem<SyscallAccessor, Pinned<Dir>>>>,
              Pinned<Dir>,
              SyscallDirIter
            >(held),
          );
          try {
            const result = caught(() => matches.initDir(), ThrownErrorError);
            if (!(result instanceof ThrownErrorError) && !(result instanceof ThrownSysErrorError)) {
              for (;;) {
                const path = caught(() => matches.next_2(), ThrownErrorError);
                if (!(!(path instanceof ThrownErrorError) && !(path instanceof ThrownSysErrorError) && path !== null)) break;
                pages.push(Buf.of(path));
              }
            }
          } finally {
            dropGlobWalkerIteratorSyscallAccessorFalse(matches);
          }
        } finally {
          dropGlobWalkerSyscallAccessorFalse(held);
        }
      }
    } finally {
      if (resultLives) {
        if (!(held2 instanceof ThrownErrorError)) {
          if (!(held2 instanceof ThrownSysErrorError)) dropGlobWalkerSyscallAccessorFalse(held2);
        }
      }
    }
  }
  pages.retain(page => {
    const page2 = pinned(GenericPath.resolve([cwd, page.bytes()]));
    return !contains(page2.asSlice(), NODE_MODULES_NEEDLE);
  });
  return pages.moved();
}

/**
 * Absolute paths of the local files that the HTML entry point `page` imports, found with the
 * bundler's HTML scanner. Empty if the page can't be read or parsed. The bundler reports that.
 */
function importsOfPage(cwd: Bytes, page: Bytes): Vec<Pinned<Buf>> {
  const page2 = pinned(GenericPath.resolve([cwd, page]));
  const contents = caught((): Pinned<Buf> => File.readFromFd(fdCwd(), page2.asSlice()), ThrownSysErrorError);
  if (!!(contents instanceof ThrownSysErrorError)) return new Vec<Pinned<Buf>>();
  const source = pinned(Source.initPathString(page2.asSlice(), contents.bytes()));
  const log = Log.init();
  // The scanner resolves `/src/main.tsx` against `FileSystem`'s top-level directory, which
  // `bun ./index.html` hasn't initialized yet.
  const result2 = caught((): Pinned<FileSystem> | null => FileSystem.init(null), ThrownResolverErrorError);
  if (result2 instanceof ThrownResolverErrorError) return new Vec<Pinned<Buf>>();
  const records = caught((): Pinned<Vec<Pinned<ImportRecord>>> => scanImportRecords(log, source), ThrownBundlerErrorError);
  const directory = dirnameOrRoot(page2.asSlice());
  const isUrl = (path: Bytes): boolean => startsWithText(path, "//") || contains(path, letters("://"));
  let importRecords: Pinned<Vec<Pinned<ImportRecord>>>;
  try {
    if (records instanceof ThrownBundlerErrorError) throw records;
    importRecords = records;
  } catch (e) {
    if (!(e instanceof ThrownBundlerErrorError)) throw e;
    importRecords = new Vec<Pinned<ImportRecord>>();
  }
  const all = importRecords.all();
  const vec = pinned(new Vec<Pinned<Buf>>());
  for (const item of all) {
    if (isUrl(item.path.text)) continue;
    const self = pinned(GenericPath.resolve([directory, item.path.text]));
    vec.push(Buf.of(self.asSlice()));
  }
  return vec.moved();
}

/**
 * Type-checks the project containing the working directory, like `bun check`, before running one
 * of its scripts or `bun bake`'s app. For `beforeRead`, see `watching`.
 */
export function checkProjectBefore(beforeRead: ((a: Bytes) => void) | null): boolean {
  "use tool";
  const provided = pinned(
    new Provided(
      /* alreadyRead */ HashMap.default2(OfBuf),
      beforeRead,
      /* scriptsOfPage */ null,
      /* keepsByteOrderMarks */ false,
      /* endsTheProcess */ false,
    ),
  );
  return canCheck(workingDirectory().bytes(), []) && checkAndReport({ kind: PathsKind.EntryPoints, value: Entries.default() }, provided);
}

/** `bun`'s `--tsconfig-override`. The runtime resolves with this tsconfig instead of any other. */
function tsconfigOverride(): Bytes | null {
  const contextData = tryGet();
  if (contextData === null) return null;
  return contextData.args.tsconfigOverride;
}

/** Returns true if there are no errors. */
function checkAndReport(paths: Paths, provided: Pinned<Provided>): boolean {
  "use tool";
  const cwd = pinned(workingDirectory());
  const then = (report: Pinned<Report>): Pinned<Report> => report;
  const report = pinned(run(cwd.bytes(), tsconfigOverride(), paths, [], 0, provided, then));
  if (report.diagnostics.length === 0 && report.incomplete.length === 0) return report.isOk();
  const displayCwd = pinned(fromNative(cwd.bytes()));
  const base = styleFor(displayCwd.bytes(), null, Destination.stderr(), false);
  const style = new Style(base.layout, base.color, base.cwd, report.isCaseSensitive, base.githubAnnotations, base.width, base.showAll);
  const out = pinned(new Buf());
  writeDiagnostics(out, report, style);
  if (!report.isOk()) writeSummary(out, report, style);
  let result: true | ThrownErrorError;
  try {
    errorWriter().writeAll(out.bytes());
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    result = e;
  }
  flush();
  return report.isOk();
}
