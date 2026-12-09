"use on demand";
import { Buf, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, isSame, isText, kept } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, unreachable } from "../../../rust/core.ts";
import { Pulled, Vec, mappedList, pinned, vecOf } from "../../../rust/vec.ts";
import { bitOf, letters, subarray, u64 } from "dough";
import type { Expr } from "../../ast/expr.ts";
import { CodeGenerationFromStrings, codeGenerationFromStrings } from "../../bun-core/code-generation.ts";
import { PATH } from "../../bun-core/env-var.ts";
import { ThrownErrorError } from "../../bun-core/error.ts";
import { package_json_version } from "../../bun-core/global.ts";
import {
  Destination,
  enableAnsiColorsStderr,
  enableAnsiColorsStdout,
  err as outputErr,
  errGeneric,
  isAiAgent,
  isGithubAction,
  isStderrTty,
  isStdoutTty,
  printTintedTo,
} from "../../bun-core/output.ts";
import { contains } from "../../bun-core/string/immutable.ts";
import { argv as bunCoreUtilArgv, argvIter, argvToVec, fdStdin, fdStdout } from "../../bun-core/util.ts";
import { Above, loadConfigAboveForTool, loadConfigForTool } from "../../bunfig/arguments.ts";
import { ThrownBunfigErrorError, errorErrNameName } from "../../bunfig/error.ts";
import { ThrownLocAndVecU8, ThrownUsageError, ThrownVecU8 } from "../../common/records.ts";
import type { EnvLoaderMap } from "../../dotenv/env-loader.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import { ThrownBunfigError, format, lint } from "../../lint/driver/bunfig.ts";
import { Options as DriverCliOptions } from "../../lint/driver/cli.ts";
import { partText } from "../../lint/driver/evaluate.ts";
import type { Options as DriverFmtCliOptions } from "../../lint/driver/fmt/cli.ts";
import { printMarkdownTrees, runEslintTests, runPathTests } from "../../lint/driver/for-tests.ts";
import { COMMAND_VARIABLES, type Command, Finished, NotRunKind, ThrownNotRun } from "../../lint/driver/git.ts";
import {
  Environment,
  Outcome,
  SCRIPT_MARKER,
  SCRIPT_NOT_INHERITED,
  type Script,
  Stream,
  rejectCommandLine,
  runRun,
} from "../../lint/driver/run.ts";
import { type DynWork, Engine, type Vm, sizes } from "../../lint/js-plugin/engine.ts";
import { fromNative } from "../../lint/paths.ts";
import { exit } from "../../model/core.ts";
import { errorWriter, flush } from "../../model/core/output.ts";
import { selfExePath } from "../../model/core/util.ts";
import { changeDirectory, runToEnd } from "../../model/runtime/cli/lint-command.ts";
import { Engines, enginesWithVmHere, isRealm } from "../../model/runtime/cli/lint-js.ts";
import { borrow } from "../../model/sys/file.ts";
import { Tag } from "../../options-types/command-tag.ts";
import { type ContextData, tryGet } from "../../options-types/context.ts";
import { FileSystem } from "../../paths/index.ts";
import { disallowCodeGenerationFromStringsAsCompiled } from "./arguments.ts";
import { workingDirectory } from "./check-command.ts";
import { tagPrintHelp } from "./index.ts";
import { memory } from "./lint-js.ts";
import { runCommandColumnsOfStdout } from "./run-command.ts";
import { argumentsBefore, placeOfCommand } from "./script-or-command.ts";
import { expectManyThreads } from "./short-run.ts";
import { BUNDLED } from "./typescript-libs.ts";
import { LibsKind } from "../../sema/driver/index.ts";
import type { Result } from "../../spawn/process.ts";
import { type SysErrorError, ThrownSysErrorError } from "../../sys/error.ts";
import { writeAllToStdio } from "../../sys/index.ts";
import { GuardedBy2 } from "../../threading/guarded.ts";
import { which } from "../../which/index.ts";
import { asUtf8 } from "../../../rust/highway.ts";

class EnginesAsEngine extends Engine {
  constructor(readonly it: Pinned<Engines>) {
    super();
  }

  threadHasRealm(): boolean {
    return true;
  }

  withVmHere(a: usize, b: (a: Vm) => void): void {
    enginesWithVmHere(this.it, a, b);
  }

  withVm(a: usize, b: (a: Vm) => void): void {
    this.it.withVm(a, b);
  }

  workOff(a: DynWork, b: () => void): void {
    this.it.workOff(a, b);
  }

  realmsThatFit(): usize {
    return this.it.realmsThatFit();
  }

  busy(): usize {
    return this.it.engineBusy();
  }

  expect(a: usize, b: u64, c: usize): void {
    this.it.expect(a, b, c);
  }

  expectModules(a: Pinned<Vec<Pinned<Buf>>>, b: boolean): void {}

  allowExtraRealm(): void {
    this.it.allowExtraRealm();
  }

  mayNeedRealm(a: u64): void {
    this.it.mayNeedRealm(a);
  }

  needsRealm(a: u64): void {
    this.it.needsRealm(a);
  }

  reportRealmNeed(a: u64, b: boolean): void {
    this.it.reportRealmNeed(a, b);
  }

  sizes(): [usize, usize] {
    return sizes(this.it);
  }
}

const RUN_SCRIPT_TABLE: Lasting<Bytes[]> = [letters("TypeError: "), letters("ReferenceError: "), letters("Cannot find ")];

/**
 * True if `bun lint --run-eslint-tests` exists, for `test/cli/lint/conformance.test.ts`. A release build doesn't have
 * it.
 */
const HAS_TEST_RUNNER: boolean = true;

/** Returns `--cwd` from `bun`'s own flags, which precede `command`. */
function cwdBefore(command: Bytes): Bytes | null {
  let found: Bytes | null = null;
  const args = new Pulled<Bytes>(argumentsBefore(command).all());
  for (;;) {
    const arg = args.has() ? args.take() : null;
    if (arg === null) break;
    const rest = stripPrefix(arg, "--cwd");
    const given = rest !== null && rest.length === 0 ? (args.has() ? args.take() : null) : rest !== null ? stripPrefix(rest, "=") : null;
    found = given ?? found;
  }
  return found;
}

/**
 * Returns `--config=<path>` from `bun`'s own flags, which precede `command`. Without the `=`, the path is parsed as
 * the command.
 */
function bunfigBefore(command: Bytes): Bytes | null {
  const all = argumentsBefore(command).all();
  const before = argumentsBefore(command).all();
  let found: Bytes | null = null;
  for (let i = before.length - 1; i >= 0; i--) {
    const arg = before[i];
    const rest = stripPrefix(arg, "--config=") ?? stripPrefix(arg, "-c=");
    if (rest === null) continue;
    found = rest;
    break;
  }
  return found;
}

/**
 * Calls `read` with each bunfig.toml that can apply to `command`, its path relative to the working directory, and
 * whether `--config` specified it. It starts with the file in the working directory and continues with the parent
 * directories, nearest first, until `read` doesn't want the next one. With `--config` it only reads that file. Call
 * this after applying `--cwd`.
 */
export function readBunfigs(ctx: ContextData, tag: Tag, command: Bytes, read: (a: Expr, b: Bytes, c: boolean) => Above): void {
  const configPath = bunfigBefore(command);
  const read2 = (file: Expr, path: Bytes): Above => {
    try {
      return read(file, path, configPath !== null);
    } catch (e) {
      if (!(e instanceof ThrownBunfigError)) throw e;
      const rejection = e.error;
      throw new ThrownLocAndVecU8([rejection.at, rejection.message.moved()]);
    }
  };
  let above = Above.Needed as Above;
  const here = (file: Expr): void => {
    above = read2(file, configPath ?? letters("bunfig.toml"));
  };
  const loadConfig = loadConfigForTool(tag, configPath, ctx, here) as true | ThrownBunfigErrorError;
  if (loadConfig instanceof ThrownBunfigErrorError) {
    const err = loadConfig.error;
    outputErr(errorErrNameName(err), "failed to load bunfig");
    exit(2);
  }
  if (configPath === null && above !== Above.Unwanted) loadConfigAboveForTool(tag, ctx, above, read2);
}

/**
 * Applies `--disallow-code-generation-from-strings` from `bun`'s own flags, which precede `command`. It also covers
 * the plugins and the configuration files.
 */
function disallowCodeGenerationBefore(command: Bytes): void {
  const argv = pinned(argvToVec(bunCoreUtilArgv()));
  const all = argv.all();
  const count = Math.min(all.length, placeOfCommand(command) ?? argv.length);
  const vec = pinned(new Vec<Bytes>());
  vec.reserve(count);
  for (let i = 0; i < count; i++) vec.push(all[i]);
  disallowCodeGenerationFromStringsAsCompiled(vec.all());
}

/** The `-e` argument of a process that `runScript` starts. */
const PROGRAM_IS_ON_STDIN: Bytes = bytesOf("\u001e--bun-lint-program--\u001e");

/** In such a process, reads the program from stdin. */
export function readProgramFromStdin(ctx: ContextData): void {
  const program = pinned(new Buf());
  if (isSame(ctx.runtimeOptions.eval_.script, PROGRAM_IS_ON_STDIN)) {
    let result: usize | ThrownSysErrorError;
    try {
      result = borrow(fdStdin()).readToEndInto(program);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      result = e;
    }
    if (!(result instanceof ThrownSysErrorError)) {
      ctx.runtimeOptions.eval_.script = program.bytes();
      ctx.runtimeOptions.eval_.readsConfiguration = true;
    }
  }
}

/** Runs `script` with this executable and waits for it to exit. */
function runScript(script: Script): Buf {
  const exe = caught(() => selfExePath(), ThrownErrorError);
  if (!!(exe instanceof ThrownErrorError)) throw new ThrownVecU8(Buf.ofText("Could not find the path of the running executable."));
  const argv = pinned(vecOf([kept(exe), letters("--no-install"), letters("--no-orphans"), letters("--no-env-file")]));
  // A package that isn't installed is simply missing. Reading a configuration never downloads anything.
  // The child exits with this process no matter how this process ends, because a configuration can wait or spin
  // forever.
  // ESLint, Prettier and oxlint read a configuration in Node, which doesn't read `.env`.
  switch (codeGenerationFromStrings()) {
    case CodeGenerationFromStrings.Allowed:
      break;
    case CodeGenerationFromStrings.DisallowedLikeNode:
      argv.push(letters("--disallow-code-generation-from-strings"));
      break;
    default:
      argv.push(letters("--disallow-code-generation-from-strings=strict"));
      break;
  }
  // Node doesn't read a bunfig.toml either, and its `preload` would run before the configuration. Windows has no path
  // that's always an empty file.
  argv.push(letters("--config=/dev/null"));
  // The program isn't passed as an argument, because a command line is limited to 32,767 characters on Windows, and a
  // single argument to 128 KB on Linux.
  argv.push(letters("-e"));
  argv.push(kept(PROGRAM_IS_ON_STDIN));
  const all = script.source;
  const bytess: Lasting<Bytes[]> = [script.head];
  const input = pinned(new Vec<Bytes>());
  for (const item of bytess) input.push(item);
  for (const item of all) input.push(partText(item));
  const run = (loadsAll: boolean): Pinned<Result> => {
    const adapt = (variables: Pinned<EnvLoaderMap>): boolean => {
      for (const item of SCRIPT_NOT_INHERITED) variables.remove(item);
      if (!loadsAll) return true;
      variables.put(letters("BUN_FEATURE_FLAG_DISABLE_DEFERRED_REQUIRE"), letters("1"));
      return true;
    };
    return runToEnd(vecOf(argv.all().map(x => kept(x))), script.cwd, adapt, input.all());
  };
  let run2 = run(script.loadsAll);
  // It may have failed for want of what loading a module does.
  if (!run2.isOk() && contains(run2.stdout.bytes(), SCRIPT_MARKER) && RUN_SCRIPT_TABLE.some(x => contains(run2.stderr.bytes(), x)))
    run2 = run(true);
  const result2 = run2;
  if (result2.isOk()) return result2.stdout.moved();
  throw new ThrownVecU8(run2.stderr);
}

/** Runs git and waits for it to exit. */
function lintCommandRunGit(command: Command): Finished {
  const path = PATH.get() ?? NOTHING;
  const found = which(path, command.cwd, letters("git"));
  if (found === null) throw new ThrownNotRun({ kind: NotRunKind.NotFound });
  const all: Lasting<Bytes[]> = [found.asSlice()];
  const args = command.args;
  const argv = pinned(new Vec<Bytes>());
  for (const item of all) argv.push(kept(item));
  for (const arg of args) argv.push(kept(arg));
  const adapt = (variables: Pinned<EnvLoaderMap>): boolean => {
    const holds: boolean = true;
    for (const item of [COMMAND_VARIABLES[0]] as const) {
      const name = item[0];
      variables.put(name, item[1]);
    }
    return holds;
  };
  const pinned2 = caught((): Pinned<Result> => runToEnd(argv, command.cwd, adapt, [command.input]), ThrownVecU8);
  if (!(pinned2 instanceof ThrownVecU8)) return new Finished(pinned2.isOk(), pinned2.stdout, pinned2.stderr);
  const why = pinned2.error;
  throw new ThrownNotRun({ kind: NotRunKind.Failed, value: why });
}

/** Reports an invalid `bun <command>` command line. */
export function usageError(command: string, message: Bytes): never {
  errGeneric("{}", [asUtf8(message)]);
  printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} run 'bun ${command} --help' for more information\n`);
  // Like ESLint.
  exit(2);
}

/**
 * Prints the output of `bun lint`, `bun fmt` or `bun check` and returns the exit code. `stdout` is the requested
 * output: the formatted text, the report, a list. `Output` drops write errors, and with exit code 0 a script like
 * `bun fmt --stdin-filepath f < f > f.tmp && mv f.tmp f` would then lose `f` on a full disk. So that's an error here.
 * A reader that has gone away (`| head`) isn't.
 */
export function print(stdout: Bytes, stderr: Bytes, exitCode: u8): u8 {
  const writeResult = failureOf(() => writeAllToStdio(fdStdout(), stdout), ThrownSysErrorError);
  let result: true | ThrownErrorError;
  try {
    errorWriter().writeAll(stderr);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    result = e;
  }
  const readerIsGone = (error: Pinned<SysErrorError>): boolean => {
    const errno = error.getErrno();
    if (errno === SystemErrno.EPIPE || errno === SystemErrno.ENOTCONN || errno === SystemErrno.ECONNRESET) return true;
    return false;
  };
  let exitCode2: u8;
  done: {
    if (writeResult instanceof ThrownSysErrorError) {
      const error = writeResult.error;
      if (!readerIsGone(error)) {
        const why = error.msg() ?? letters("unknown error");
        errGeneric("Cannot write standard output: {}: {}", [asUtf8(error.getName()), asUtf8(why)]);
        exitCode2 = 2;
        break done;
      }
    }
    exitCode2 = exitCode;
  }
  flush();
  return exitCode2;
}

/**
 * Calls `run` with what it needs from this process, prints what it returns, and exits. `command` is `lint` or
 * `format`, and `cwd` is its `--cwd`.
 */
export function runAndExit(command: Bytes, cwd: Bytes | null, run: (a: Pinned<Environment>) => Pinned<Outcome>): never {
  disallowCodeGenerationBefore(command);
  expectManyThreads();
  const cwd2 = cwdBefore(command);
  if (cwd2 !== null) changeDirectory(cwd2);
  if (cwd !== null) changeDirectory(cwd);
  // Start one process at a time, because spawning uses state that threads share.
  const spawnLock = GuardedBy2.new<true>(true);
  const runScript2 = (script: Script): Pinned<Buf> => {
    using spawnGuard = spawnLock.lock();
    return runScript(script);
  };
  const runGit = (command: Command): Finished => {
    using spawnGuard = spawnLock.lock();
    return lintCommandRunGit(command);
  };
  const iterator = argvIter(bunCoreUtilArgv());
  const commandLine = pinned(new Vec<Bytes>());
  let count = 0;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (!(count++ >= 1)) continue;
    commandLine.push(next);
  }
  // For the macros of plugins. The realms besides the first are processes.
  if (isRealm()) loadConfigForTool(Tag.LintCommand, bunfigBefore(command), tryGet()!, null);
  const jsEngine: Gc<Ref<Pinned<Engines>>> = new Ref<Pinned<Engines>>(Engines.default());
  // `path.win32.resolve` needs it when a path is on a different drive than its base.
  FileSystem.init(workingDirectory().bytes());
  const environment = pinned(
    new Environment(
      /* cwd */ fromNative(workingDirectory().bytes()),
      new Stream(isStdoutTty(), enableAnsiColorsStdout()),
      new Stream(isStderrTty(), enableAnsiColorsStderr()),
      runCommandColumnsOfStdout,
      isAiAgent(),
      isGithubAction(),
      { kind: LibsKind.Bundled, value: BUNDLED },
      runScript2,
      runGit,
      commandLine.all(),
      new EnginesAsEngine(jsEngine.value),
      bytesNear(package_json_version),
      memory(),
    ),
  );
  const outcome = run(environment);
  // The report is the output. Everything else is printed separately.
  const exitCode = print(outcome.stdout.bytes(), outcome.stderr.bytes(), outcome.exitCode);
  jsEngine.value.endAll();
  exit(exitCode);
}

/** True if `bun lint <flag>` is a valid command line. */
export function lintCommandHasFlag(flag: Bytes): boolean {
  "use inline";
  return !(caught((): Pinned<DriverCliOptions> => DriverCliOptions.parse([flag]), ThrownUsageError) instanceof ThrownUsageError);
}

/** `args` is what follows `lint`. */
export function lintCommandExec(ctx: ContextData, args: Lasting<Bytes[]>): never {
  "use tool";
  const args2 = mappedList<Bytes, Bytes>(args, item => item);
  if (HAS_TEST_RUNNER && args2.length >= 1 && isText(args2.room[0], "--run-eslint-tests")) {
    const rest = subarray(args2.room, 1, args2.length);
    runAndExit(letters("lint"), null, environment => {
      const exitCode = bitOf(!runEslintTests(rest, environment));
      return new Outcome(new Buf(), new Buf(), exitCode);
    });
  }
  if (HAS_TEST_RUNNER && args2.length >= 1 && isText(args2.room[0], "--print-markdown-trees")) {
    const rest = subarray(args2.room, 1, args2.length);
    runAndExit(letters("lint"), null, given => {
      const trees = printMarkdownTrees(rest);
      return new Outcome((trees ?? pinned(new Buf())).moved(), new Buf(), bitOf(trees === null));
    });
  }
  if (HAS_TEST_RUNNER && args2.length >= 1 && isText(args2.room[0], "--run-path-tests")) {
    const rest = subarray(args2.room, 1, args2.length);
    runAndExit(letters("lint"), null, (given): Pinned<Outcome> => {
      const answers = runPathTests(rest);
      return new Outcome((answers ?? pinned(new Buf())).moved(), new Buf(), bitOf(answers === null));
    });
  }
  const result = caught((): Pinned<DriverCliOptions> => DriverCliOptions.parse(args2.all()), ThrownUsageError);
  if (result instanceof ThrownUsageError) {
    const message = result.error;
    runAndExit(letters("lint"), null, (environment: Pinned<Environment>): Pinned<Outcome> =>
      rejectCommandLine(message.bytes(), environment),
    );
  }
  const options2 = result as Pinned<DriverCliOptions>;
  const options = options2;
  const options3 = options;
  if (options3.help) {
    tagPrintHelp(Tag.LintCommand, options3.all);
    exit(0);
  }
  const cwd = options3.cwd;
  runAndExit(letters("lint"), cwd !== null ? cwd.bytes() : null, (environment: Pinned<Environment>): Pinned<Outcome> => {
    // `[fmt]` is for the rule that compares a file with `bun fmt`'s output. It's the same `[fmt]` that
    // `bun fmt` would read.
    let defaults: Pinned<DriverCliOptions> | null = null as Pinned<DriverCliOptions> | null;
    let bunFormatDefaults: Pinned<DriverFmtCliOptions> | null = null as Pinned<DriverFmtCliOptions> | null;
    readBunfigs(ctx, Tag.LintCommand, letters("lint"), (file: Expr, path: Bytes, isNamed: boolean): Above => {
      if (defaults === null) {
        const options = lint(file);
        defaults = options !== null ? options.fromBunfigAt(path, isNamed, environment.cwd.bytes()) : null;
      }
      if (bunFormatDefaults === null) {
        const options = format(file);
        bunFormatDefaults = options !== null ? options.fromBunfigAt(path, isNamed) : null;
      }
      const it = defaults;
      return it !== null && bunFormatDefaults !== null
        ? Above.Unwanted
        : it !== null && bunFormatDefaults === null && it.mentionsFormatRule()
          ? Above.Needed
          : it !== null && bunFormatDefaults === null && options3.mentionsFormatRule()
            ? Above.Needed
            : it !== null && bunFormatDefaults === null
              ? Above.Optional
              : Above.Needed;
    });
    const bunFormatDefaults2 = bunFormatDefaults;
    if (bunFormatDefaults2 !== null) {
      if (defaults === null) defaults = DriverCliOptions.default();
      defaults!.bunFormatDefaults = bunFormatDefaults2 as Pinned<DriverFmtCliOptions> | null;
    }
    const options = defaults;
    let options2: Pinned<DriverCliOptions> | ThrownUsageError | null;
    if (options !== null) {
      const result = caught((): Pinned<DriverCliOptions> => DriverCliOptions.parseWithDefaults(options, args2.all()), ThrownUsageError);
      options2 = result;
    } else {
      options2 = null;
    }
    if (options2 === null) return runRun(options3, environment);
    if (options2 !== null && !(options2 instanceof ThrownUsageError)) {
      const options = options2 as Pinned<DriverCliOptions>;
      return runRun(options, environment);
    }
    if (!(options2 !== null && options2 instanceof ThrownUsageError)) unreachable();
    const message = options2.error;
    return rejectCommandLine(message.bytes(), environment);
  });
}
