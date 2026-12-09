"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isText, kept, startsWith, startsWithText, upper } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, isSomeAnd, orNull, unreachable } from "../../../rust/core.ts";
import { Formatter, displayed, formatted } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { maxI64, usizeOf } from "../../../rust/integers.ts";
import { with2 } from "../../../rust/lists.ts";
import { mappedBytes } from "../../../rust/rare.ts";
import { absent } from "../../../rust/system.ts";
import { beginOnce, endOnce, makeOnce } from "../../../rust/threads.ts";
import { Vec, filled, mappedList, only, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { addressOfElement, bitOf, catchUp, ch, letters, subarray, u64, wrapU64 } from "dough";
import { Log } from "../../ast/index.ts";
import { trim } from "../../bun-alloc/index.ts";
import { cStrRefFromSliceWithNul } from "../../bun-core/c-str-list.ts";
import { ENABLE_LOGS, IS_LINUX } from "../../bun-core/env.ts";
import { BUN_BE_BUN } from "../../bun-core/env-var.ts";
import { ThrownErrorError } from "../../bun-core/error.ts";
import { enumTagListFormatterFmt, quote } from "../../bun-core/fmt.ts";
import {
  caStoreFlag,
  crash,
  package_json_version_nl,
  package_json_version_with_revision,
  setStartTime,
  signalCodeFromName,
  startTime as globalStartTime,
} from "../../bun-core/global.ts";
import { Destination, enableColorFor, errSys, printErrorln, printTintedTo, printTo } from "../../bun-core/output.ts";
import {
  contains,
  containsChar,
  hasPrefix,
  immutableEndsWith,
  immutableIndexOfChar,
  splitOnceChar,
  startsWithChar,
} from "../../bun-core/string/immutable.ts";
import { exactSizeMatcherCase, exactSizeMatcherMatch } from "../../bun-core/string/immutable/exact-size-matcher.ts";
import {
  appendOptionsEnv,
  argv as bunCoreUtilArgv,
  argvGet,
  argvIter,
  argvLen,
  argvToVec,
  bunOptionsArgc,
  defaultPrngInit,
  defaultPrngNextU64,
  fdCwd,
  getcwd as bunCoreUtilGetcwd,
  milliTimestamp,
  newRacyCell,
  setArgv,
  setAutoReloadOnCrash,
  spawnStatusIsOk,
  spawnSyncInherit,
  zBoxAsZstr,
  zStrFromSliceWithNul,
} from "../../bun-core/util.ts";
import { ClapErrorError, ThrownClapErrorError } from "../../clap/error.ts";
import { type Diagnostic, type ParamHelp, simpleHelp, simpleHelpBunTopLevel } from "../../clap/index.ts";
import { WARN_ON_UNRECOGNIZED_FLAG } from "../../clap/streaming.ts";
import { OfBytes2 } from "../../common/manuals.ts";
import { handleRootError, setCmdChar, setMainThreadId } from "../../crash-handler/index.ts";
import { HAS_NO_CLEAR_SCREEN_CLI_FLAG } from "../../dotenv/env-loader.ts";
import { ThrownInstallErrorError } from "../../install/error.ts";
import { PRETEND_TO_BE_NODE } from "../../install/index.ts";
import { Printer } from "../../install/lockfile.ts";
import { Subcommand, init as installPackageManagerInit } from "../../install/package-manager.ts";
import { CommandLineArguments } from "../../install/package-manager/command-line-arguments.ts";
import { isBunxTree } from "../../install/package-manager/run-tasks.ts";
import type { Help } from "../../lint/driver/args.ts";
import { HELP as DRIVER_CLI_HELP } from "../../lint/driver/cli.ts";
import { HELP as FMT_CLI_HELP } from "../../lint/driver/fmt/cli.ts";
import { type Cow, CowKind } from "../../model/alloc/borrow.ts";
import { allocSliceCopy2, allocSliceFillDefault_U8 } from "../../model/alloc/mimalloc-arena.ts";
import { exit } from "../../model/core.ts";
import { errorWriter, flush, writer } from "../../model/core/output.ts";
import { newOnce, selfExePath } from "../../model/core/util.ts";
import { nanoTimestamp } from "../../model/core/util/time.ts";
import { isRemoved } from "../../model/removable-features/state.ts";
import { execBuild, execRepl, execTest } from "../../model/runtime/cli/command.ts";
import { loadProgramFile } from "../../model/runtime/cli/run-compiled.ts";
import { fromExecutable } from "../../model/standalone-graph.ts";
import { Tag, USES_GLOBAL_OPTIONS, tagChar } from "../../options-types/command-tag.ts";
import { ContextData, HotReload, globalPtr, setGlobal } from "../../options-types/context.ts";
import { GlobalCache } from "../../options-types/global-cache.ts";
import { type Loader, TARGET_Bun } from "../../options-types/schema.ts";
import { basename, dirname, extension as pathsExtension, isPackagePath } from "../../paths/index.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import { addCommandExec } from "./add-command.ts";
import { FirstLetter, getPackages, init as cliAddCompletionsInit } from "./add-completions.ts";
import {
  AUTO_PARAMS,
  BUILD_ONLY_PARAMS,
  COMPILE_HELP_PARAMS,
  TEST_ONLY_PARAMS,
  disallowCodeGenerationFromStringsAsCompiled,
  loaderResolver,
  parse,
} from "./arguments.ts";
import { auditCommandExec } from "./audit-command.ts";
import { bunxCommandAddCreatePrefix, bunxCommandExec } from "./bunx-command.ts";
import { PARAMS, checkCommandExec, checkCommandExecWithoutArguments, checkProjectBefore } from "./check-command.ts";
import { compileCommandExecCommand } from "./compile-command/command.ts";
import { ExampleTag, createCommandExec, createCommandExtractInfo } from "./create-command.ts";
import { dedupeCommandExec } from "./dedupe-command.ts";
import { discordCommandExec } from "./discord-command.ts";
import { execCommandExec } from "./exec-command.ts";
import { runScriptsWithFilter } from "./filter-run.ts";
import { formatCommandExec, formatCommandHasFlag } from "./format-command.ts";
import { initCommandExec } from "./init-command.ts";
import { installCommandExec } from "./install-command.ts";
import { installCompletionsCommandExec } from "./install-completions-command.ts";
import { linkCommandExec } from "./link-command.ts";
import { lintCommandExec, lintCommandHasFlag, readProgramFromStdin } from "./lint-command.ts";
import { run } from "./multi-run.ts";
import { outdatedCommandExec } from "./outdated-command.ts";
import { packageManagerCommandExec, packageManagerCommandPrintHash } from "./package-manager-command.ts";
import { patchCommandExec } from "./patch-command.ts";
import { patchCommitCommandExec } from "./patch-commit-command.ts";
import { view } from "./pm-view-command.ts";
import { pruneCommandExec } from "./prune-command.ts";
import { publishCommandExec } from "./publish-command.ts";
import { ThrownUnparsable } from "./records.ts";
import { removeCommandExec } from "./remove-command.ts";
import {
  ExecCfg,
  Filter,
  runCommandBootStandalone,
  runCommandCompletions,
  runCommandExecAsIfNode,
  runCommandExecEval,
  runCommandExecNodeRepl,
  runCommandExecWithCfg,
  runCommandPrintHelp,
} from "./run-command.ts";
import { NonFileTargetKind, PROGRAM_FILE_FLAG, reject } from "./run-compiled.ts";
import {
  Runs,
  argumentsBefore,
  commandAfterFlags,
  commandThatReadsLikeBuild,
  isOfTheProject,
  placeOfCommand,
  scriptOrCommandRuns,
} from "./script-or-command.ts";
import { ShellCompletions } from "./shell-completions.ts";
import { refuseCodeWithoutInterpreter } from "./startup-options.ts";
import { unlinkCommandExec } from "./unlink-command.ts";
import { updateCommandExec } from "./update-command.ts";
import { updateInteractiveCommandExec } from "./update-interactive-command.ts";
import { upgradeCommandExec_490 } from "./upgrade-command.ts";
import { whyCommandExec } from "./why-command.ts";
import {
  ErrorKind,
  type RuntimeErrorError,
  ThrownRuntimeErrorError,
  errorErrNameName,
  errorFromInstallErrorError,
  errorFromStandaloneGraphErrorError,
  errorName,
  viaStandaloneGraphError,
} from "../error.ts";
import { StandaloneModuleGraph } from "../../standalone-graph/compiled-program.ts";
import { ThrownStandaloneGraphErrorError } from "../../standalone-graph/error.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { RDONLY, getcwd as sysGetcwd } from "../../sys/index.ts";
import { GuardedBy2 } from "../../threading/guarded.ts";
import { currentThreadId } from "../../threading/index.ts";
import { Feature } from "../../trim/removable-features/index.ts";

const DEFAULT_COMPLETIONS_LIST_TABLE: Lasting<Bytes[]> = [
  letters("build"),
  letters("install"),
  letters("add"),
  letters("run"),
  letters("update"),
  letters("link"),
  letters("unlink"),
  letters("remove"),
  letters("create"),
  letters("bun"),
  letters("upgrade"),
  letters("discord"),
  letters("test"),
  letters("pm"),
  letters("x"),
  letters("repl"),
  letters("info"),
];

const REJECT_LIST_TABLE: Lasting<Bytes[]> = [
  letters("build"),
  letters("install"),
  letters("add"),
  letters("run"),
  letters("update"),
  letters("link"),
  letters("unlink"),
  letters("remove"),
  letters("create"),
  letters("bun"),
  letters("upgrade"),
  letters("discord"),
  letters("test"),
  letters("pm"),
  letters("x"),
  letters("repl"),
  letters("info"),
  letters("build"),
  letters("completions"),
  letters("help"),
];

const USES_GLOBAL_OPTIONS_AT_HAND: Inline<Lasting<boolean[]>, 38> = USES_GLOBAL_OPTIONS.slice();

export function u8sISLOADER(): false {
  return false;
}

export class ColonListType<T_> implements Value {
  constructor(
    readonly keys: Inline<Pinned<Vec<Bytes>>>,
    readonly values: Inline<Pinned<Vec<T_>>>,
  ) {}

  static init<T_>(count: usize): Pinned<ColonListType<T_>> {
    "use inline";
    // `Vec.withCapacity` + `push`, which is infallible here.
    const keys = pinned(roomy<Bytes>(count));
    const values = pinned(roomy<T_>(count));
    return new ColonListType<T_>(keys.moved(), values.moved());
  }

  load<U>(this: Pinned<ColonListType<T_>>, input: Lasting<Bytes[]>, isLoader: () => U, resolveValue: (input: Bytes) => T_): void {
    for (const str of input) {
      // Support either ":" or "=" as the separator, preferring whichever is first.
      // ":" is less confusing IMO because that syntax is used with flags
      // but "=" is what esbuild uses and I want this to be somewhat familiar for people using esbuild
      const midpoint = Math.min(immutableIndexOfChar(str, ch(":")) ?? 0xffffffff, immutableIndexOfChar(str, ch("=")) ?? 0xffffffff);
      if (midpoint === 0xffffffff) {
        if (isLoader()) {
          const p = quote(str);
          printTintedTo(
            Destination.Stderr,
            c =>
              `${c.r}${c.red}error${c.r}${c.d}:${c.r} ${c.b}--loader ${displayed(p)}${c.r} is missing a ":" separator. Expected ${c.cyan}--loader .ext:loader${c.r}, for example ${c.cyan}--loader .md:text${c.r}\n`,
          );
        } else {
          const p = quote(str);
          printTintedTo(
            Destination.Stderr,
            c =>
              `${c.r}${c.red}error${c.r}${c.d}:${c.r} ${c.b}--define ${displayed(p)}${c.r} is missing a ":" or "=" separator. Expected ${c.cyan}--define key=value${c.r}, for example ${c.cyan}--define process.env.NODE_ENV='"production"'${c.r}\n`,
          );
        }
        exit(1);
      }
      if (isLoader()) {
        if (0 !== midpoint && str[0] !== ch(".")) {
          const p = quote(str);
          printTintedTo(
            Destination.Stderr,
            c =>
              `${c.r}${c.red}error${c.r}${c.d}:${c.r} ${c.b}file extension must start with a '.'${c.r} ${c.d}(while mapping loader ${displayed(p)})${c.r}\n`,
          );
          exit(1);
        }
      }
      this.keys.push(str.subarray(0, midpoint));
      const result = caught(() => resolveValue(str.subarray(midpoint + 1)), ThrownRuntimeErrorError);
      if (result instanceof ThrownRuntimeErrorError) {
        if (result instanceof ThrownRuntimeErrorError && result.error.kind === ErrorKind.InvalidLoader) {
          const p = quote(str.subarray(midpoint + 1));
          printTintedTo(
            Destination.Stderr,
            c =>
              `${c.r}${c.red}error${c.r}${c.d}:${c.r} ${c.b}invalid loader ${displayed(p)}${c.r}, expected one of:${formatted(f => enumTagListFormatterFmt(f))}\n`,
          );
          exit(1);
        }
        if (!(result instanceof ThrownRuntimeErrorError)) unreachable();
        throw new ThrownRuntimeErrorError(result.error);
      }
      this.values.push(result);
    }
  }

  static resolve<T_, U>(input: Lasting<Bytes[]>, isLoader: () => U, resolveValue: (input: Bytes) => T_): Pinned<ColonListType<T_>> {
    "use inline";
    const list = ColonListType.init<T_>(input.length);
    list.load(input, isLoader, resolveValue);
    return list;
  }
}

export const OPENER: Bytes = bytesOf("xdg-open");

function fallback(url: Bytes): void {
  printTo(Destination.Stdout, `- ${asUtf8(url)}\n`);
  flush();
}

/**
 * Spawn `OPENER url` with inherited stdio and fall back to printing the
 * URL when the spawn fails or the opener exits non-zero (e.g. headless/CI
 * environments).
 */
export function openUrl(url: Bytes): void {
  const status = caught(() => spawnSyncInherit([OPENER, url]), ThrownErrorError);
  if (!(status instanceof ThrownErrorError)) {
    if (spawnStatusIsOk(status)) return;
  }
  fallback(url);
}

function hardcodednonbunxlistContains(key: Bytes): boolean {
  "use inline";
  switch (key.length) {
    case 5:
      if (isText(key, "stric")) return true;
      return false;
    case 6:
      if (isText(key, "elysia")) return true;
      return false;
    case 13:
      if (isText(key, "elysia-buchta")) return true;
      return false;
    default:
      return false;
  }
}

/**
 * Written once in `Cli.start`
 * during single-threaded startup, read freely after init. The backing
 * `OnceLock` lives in `bun_core` (single source of truth); this accessor
 * remains so existing `startTime()` callers don't churn.
 */
export function startTime(): Wide {
  "use inline";
  return globalStartTime();
}

export const Bun__Node__ProcessTitle: Pinned<GuardedBy2<Bytes | null>> = GuardedBy2.new<Bytes | null>(null);

/**
 * `--redirect-warnings=<path>` — process warnings are appended to this file
 * instead of stderr (Node's flag; NODE_REDIRECT_WARNINGS is handled by the
 * C++ consumer as the fallback). Set once during CLI parse.
 */
export const Bun__Node__RedirectWarnings: Lasting<(Bytes | null)[]> = only<Bytes | null>(null);

/**
 * `--disable-warning=<code-or-type>` (repeatable) — warnings whose `code`
 * or `name` matches an entry are suppressed. Set once during CLI parse.
 */
export const Bun__Node__DisabledWarnings: Lasting<(Pinned<Vec<Bytes>> | null)[]> = only<Pinned<Vec<Bytes>> | null>(null);

/** The executable's directory if the working directory is gone, like Node's `Environment.GetCwd`. */
export function getcwdOrExeDir(buf: Bytes): Bytes {
  const cwd = caught(() => bunCoreUtilGetcwd(buf), ThrownErrorError);
  if (!(cwd instanceof ThrownErrorError)) return cwd;
  const path: Bytes | null = orNull(() => selfExePath(), ThrownErrorError);
  const exeDir = path !== null ? dirname(path) : null;
  return exeDir ?? letters("/");
}

/**
 * Dupe `s` into the process-lifetime CLI arena. Replaces ad-hoc
 * `s.toVec().into_boxed_slice()` leaks at CLI sites. Main-thread only
 * (see `cli_arena`).
 */
export function cliDupe(s: Bytes): Bytes {
  return allocSliceCopy2(s);
}

/** Dupe `s` into the process-lifetime CLI arena with a trailing NUL. */
export function cliDupeZ(s: Bytes): Bytes {
  "use inline";
  const buf = allocSliceFillDefault_U8(s.length + 1);
  buf.set(s);
  // buf[s.len()] is already 0 (Default for u8).
  return cStrRefFromSliceWithNul(buf);
}

/** This is set `true` during `Command.which()` if argv0 is "bunx" */
const IS_BUNX_EXE: Lasting<boolean[]> = only<boolean>(false);

export const LOADER_IS_LOADER: boolean = true;

export function loaderResolveValue(input: Bytes): Loader {
  "use inline";
  return loaderResolver(input);
}

export function resolveValue(input: Bytes): Bytes {
  return input;
}

export function invalidTarget(diag: Pinned<Diagnostic>, target: Bytes): never {
  "use cold";
  failureOf(() => diag.report(errorWriter(), ClapErrorError.InvalidArgument), ThrownClapErrorError);
  exit(1);
}

export const LOG: Gc<Ref<Log | null>> = new Ref<Log | null>(newRacyCell<Log | null>(null));

/**
 * `#[inline(never)]`: this is the first Rust call after `main()` (see
 * `src/runtime/bin_entry/mod.rs`) and the head of the `bun <file>` / `bun run`
 * startup chain. It must stay a concrete symbol so lld's
 * `--symbol-ordering-file` (`src/startup.order`) can cluster it — and the
 * callees it walks (`Command.start` → `which` → `createContextData` →
 * `Arguments.parse` → …) — into one contiguous front-loaded `.text` run.
 * Without that, fat-LTO + `codegen-units=1` lay these out in
 * crate-alphabetical order, scattering the cold-start path across pages
 * shared with bundler/install/css/panic-format bodies.
 */
export function cliStart(): void {
  "use noinline";
  // `isMainThread()` (used to print the
  // `panic(main thread): …` header) compares against a stored OS tid.
  setMainThreadId(currentThreadId());
  setStartTime(nanoTimestamp());
  LOG.value = Log.init();
  const log = LOG.value;
  // Init the process-lifetime CLI arena here (not via `LazyLock` on first
  // use) — see `CLI_ARENA`. The write happens before any worker
  // thread is spawned and before `Command.start` (the first
  // `cli_arena()` caller), so a plain `RacyCell` is sound.
  const result = failureOf(() => commandStart(log), ThrownRuntimeErrorError);
  if (result instanceof ThrownRuntimeErrorError) {
    const err = result.error;
    // Print accumulated diagnostics BEFORE the
    // generic `handleRootError` "An internal error occurred (..)"
    // message. The bake production path returns `error.BuildFailed`
    // with the actual parse/link errors sitting in `ctx.log` (== this
    // `log`); without this print, users see only the opaque error name.
    log.print(errorWriter());
    handleRootError<RuntimeErrorError>(err, errorErrNameName);
  }
}

const enum Reason {
  Explicit,
  InvalidCommand,
}

function helpCommandExec(): void {
  "use tool";
  execWithReason(Reason.Explicit);
}

const PACKAGES_TO_REMOVE_FILLER: Lasting<string[]> = [
  "moment",
  "underscore",
  "jquery",
  "backbone",
  "redux",
  "browserify",
  "webpack",
  "left-pad",
  "is-array",
  "babel-core",
  "@parcel/core",
];

const PACKAGES_TO_ADD_FILLER: Lasting<string[]> = [
  "elysia",
  "@shumai/shumai",
  "hono",
  "react",
  "lyra",
  "@remix-run/dev",
  "@evan/duckdb",
  "@zarfjs/zarf",
  "zod",
  "tailwindcss",
];

const PACKAGES_TO_X_FILLER: Lasting<string[]> = ["bun-repl", "next", "vite", "prisma", "nuxi", "prettier", "eslint"];

const PACKAGES_TO_CREATE_FILLER: Lasting<string[]> = ["next-app", "vite", "astro", "svelte", "elysia"];

function printWithReason(reason: Reason, showAllFlags: boolean): void {
  "use noinline";
  let rand = defaultPrngInit(wrapU64(maxI64(milliTimestamp(), 0n)));
  // xoshiro256++ next_u64() % len is close
  // enough for filler-word selection (no rejection sampling needed here).
  const pick = (n: usize): usize => {
    const ref = new Ref<[u64, u64, u64, u64]>(rand);
    const result = defaultPrngNextU64(ref);
    rand = ref.value;
    return usizeOf(result) % n;
  };
  const packageXI = pick(PACKAGES_TO_X_FILLER.length);
  const packageAddI = pick(PACKAGES_TO_ADD_FILLER.length);
  const packageRemoveI = pick(PACKAGES_TO_REMOVE_FILLER.length);
  const packageCreateI = pick(PACKAGES_TO_CREATE_FILLER.length);
  // The filler tables are `&str` (not `&[u8]`) so the `{:<16}`
  // width spec actually pads — `Display for BStr` writes raw bytes and
  // ignores formatter width/alignment.
  const args = PACKAGES_TO_X_FILLER[packageXI];
  const args2 = PACKAGES_TO_ADD_FILLER[packageAddI];
  const args3 = PACKAGES_TO_REMOVE_FILLER[packageRemoveI];
  const args4 = PACKAGES_TO_ADD_FILLER[(packageAddI + 1) % PACKAGES_TO_ADD_FILLER.length];
  const args5 = PACKAGES_TO_ADD_FILLER[(packageAddI + 2) % PACKAGES_TO_ADD_FILLER.length];
  const args6 = PACKAGES_TO_ADD_FILLER[(packageAddI + 3) % PACKAGES_TO_ADD_FILLER.length];
  const args7 = PACKAGES_TO_CREATE_FILLER[packageCreateI];
  if (reason === Reason.Explicit) {
    //bun.com/discord<r>\n"
    const p = package_json_version_with_revision;
    const how = Formatter.with(134217760, 16, null);
    const how2 = Formatter.with(134217760, 16, null);
    const how3 = Formatter.with(134217760, 16, null);
    const how4 = Formatter.with(134217760, 16, null);
    const how5 = Formatter.with(134217760, 16, null);
    const how6 = Formatter.with(134217760, 16, null);
    const how7 = Formatter.with(134217760, 16, null);
    printTintedTo(
      Destination.Stdout,
      c =>
        `${c.r}${c.b}${c.magenta}Bun${c.r} is a fast JavaScript runtime, package manager, bundler, and test runner. ${c.d}(${p})${c.r}\n\n${c.b}Usage:${c.r} ${c.b}bun <command> ${c.cyan}[...flags]${c.r} ${c.b}[...args]${c.r}\n\n${c.b}Commands:${c.r}\n  ${c.b}${c.magenta}run${c.r}       ${c.d}./my-script.ts${c.r}       Execute a file with Bun\n            ${c.d}dev${c.r}                  Run a package.json script\n  ${c.b}${c.magenta}test${c.r}                           Run unit tests with Bun\n  ${c.b}${c.magenta}check${c.r}                          Type check a TypeScript project\n  ${c.b}${c.magenta}lint${c.r}                           Lint JavaScript and TypeScript, like ESLint\n  ${c.b}${c.magenta}fmt${c.r}                            Format JavaScript and TypeScript, like Prettier\n  ${c.b}${c.magenta}x${c.r}         ${c.d}${how.padded(args)}${c.r}     Execute a package binary (CLI), installing if needed ${c.d}(bunx)${c.r}\n  ${c.b}${c.magenta}repl${c.r}                           Start a REPL session with Bun\n  ${c.b}${c.magenta}exec${c.r}                           Run a shell script directly with Bun\n\n  ${c.b}${c.blue}install${c.r}                        Install dependencies for a package.json ${c.d}(bun i)${c.r}\n  ${c.b}${c.blue}add${c.r}       ${c.d}${how2.padded(args2)}${c.r}     Add a dependency to package.json ${c.d}(bun a)${c.r}\n  ${c.b}${c.blue}remove${c.r}    ${c.d}${how3.padded(args3)}${c.r}     Remove a dependency from package.json ${c.d}(bun rm)${c.r}\n  ${c.b}${c.blue}update${c.r}    ${c.d}${how4.padded(args4)}${c.r}     Update outdated dependencies\n  ${c.b}${c.blue}audit${c.r}                          Check installed packages for vulnerabilities\n  ${c.b}${c.blue}dedupe${c.r}                         Remove duplicate versions from the lockfile\n  ${c.b}${c.blue}prune${c.r}                          Remove packages that are not in the lockfile from node_modules\n  ${c.b}${c.blue}outdated${c.r}                       Display latest versions of outdated dependencies\n  ${c.b}${c.blue}link${c.r}      ${c.d}[<package>]${c.r}          Register or link a local npm package\n  ${c.b}${c.blue}unlink${c.r}                         Unregister a local npm package\n  ${c.b}${c.blue}publish${c.r}                        Publish a package to the npm registry\n  ${c.b}${c.blue}patch ${c.d}<pkg>${c.r}                    Prepare a package for patching\n  ${c.b}${c.blue}pm ${c.d}<subcommand>${c.r}                Additional package management utilities\n  ${c.b}${c.blue}info${c.r}      ${c.d}${how5.padded(args5)}${c.r}     Display package metadata from the registry\n  ${c.b}${c.blue}why${c.r}       ${c.d}${how6.padded(args6)}${c.r}     Explain why a package is installed\n\n  ${c.b}${c.yellow}build${c.r}     ${c.d}./a.ts ./b.jsx${c.r}       Bundle TypeScript & JavaScript into a single file\n  ${c.b}${c.yellow}compile${c.r}   ${c.d}./cli.ts${c.r}             Compile TypeScript & JavaScript into a standalone executable\n\n  ${c.b}${c.cyan}init${c.r}                           Start an empty Bun project from a built-in template\n  ${c.b}${c.cyan}create${c.r}    ${c.d}${how7.padded(args7)}${c.r}     Create a new project from a template ${c.d}(bun c)${c.r}\n  ${c.b}${c.cyan}upgrade${c.r}                        Upgrade to latest version of Bun.\n\n  ${c.d}<command>${c.r} ${c.b}${c.cyan}--help${c.r}               Print help text for command.\n`,
    );
    if (showAllFlags) {
      printTintedTo(Destination.Stdout, c => `\n${c.b}Flags:${c.r}`);
      simpleHelpBunTopLevel(AUTO_PARAMS);
      printTintedTo(
        Destination.Stdout,
        c => `\n\n(more flags in ${c.b}bun install --help${c.r}, ${c.b}bun test --help${c.r}, and ${c.b}bun build --help${c.r})\n`,
      );
    }
    printTintedTo(
      Destination.Stdout,
      c =>
        `\nLearn more about Bun:            ${c.magenta}https://bun.com/docs${c.r}\nJoin our Discord community:      ${c.blue}https://bun.com/discord${c.r}\n`,
    );
  } else if (enableColorFor(Destination.Stderr)) {
    const how = Formatter.with(134217760, 16, null);
    const how2 = Formatter.with(134217760, 16, null);
    const how3 = Formatter.with(134217760, 16, null);
    const how4 = Formatter.with(134217760, 16, null);
    const how5 = Formatter.with(134217760, 16, null);
    const how6 = Formatter.with(134217760, 16, null);
    const how7 = Formatter.with(134217760, 16, null);
    printTo(
      Destination.Stderr,
      `\u001b[0m\u001b[31mUh-oh\u001b[0m not sure what to do with that command.\n\n\u001b[1mUsage:\u001b[0m \u001b[1mbun <command> \u001b[36m[...flags]\u001b[0m \u001b[1m[...args]\u001b[0m\n\n\u001b[1mCommands:\u001b[0m\n  \u001b[1m\u001b[35mrun\u001b[0m       \u001b[2m./my-script.ts\u001b[0m       Execute a file with Bun\n            \u001b[2mdev\u001b[0m                  Run a package.json script\n  \u001b[1m\u001b[35mtest\u001b[0m                           Run unit tests with Bun\n  \u001b[1m\u001b[35mcheck\u001b[0m                          Type check a TypeScript project\n  \u001b[1m\u001b[35mlint\u001b[0m                           Lint JavaScript and TypeScript, like ESLint\n  \u001b[1m\u001b[35mfmt\u001b[0m                            Format JavaScript and TypeScript, like Prettier\n  \u001b[1m\u001b[35mx\u001b[0m         \u001b[2m${how.padded(args)}\u001b[0m     Execute a package binary (CLI), installing if needed \u001b[2m(bunx)\u001b[0m\n  \u001b[1m\u001b[35mrepl\u001b[0m                           Start a REPL session with Bun\n  \u001b[1m\u001b[35mexec\u001b[0m                           Run a shell script directly with Bun\n\n  \u001b[1m\u001b[34minstall\u001b[0m                        Install dependencies for a package.json \u001b[2m(bun i)\u001b[0m\n  \u001b[1m\u001b[34madd\u001b[0m       \u001b[2m${how2.padded(args2)}\u001b[0m     Add a dependency to package.json \u001b[2m(bun a)\u001b[0m\n  \u001b[1m\u001b[34mremove\u001b[0m    \u001b[2m${how3.padded(args3)}\u001b[0m     Remove a dependency from package.json \u001b[2m(bun rm)\u001b[0m\n  \u001b[1m\u001b[34mupdate\u001b[0m    \u001b[2m${how4.padded(args4)}\u001b[0m     Update outdated dependencies\n  \u001b[1m\u001b[34maudit\u001b[0m                          Check installed packages for vulnerabilities\n  \u001b[1m\u001b[34mdedupe\u001b[0m                         Remove duplicate versions from the lockfile\n  \u001b[1m\u001b[34mprune\u001b[0m                          Remove packages that are not in the lockfile from node_modules\n  \u001b[1m\u001b[34moutdated\u001b[0m                       Display latest versions of outdated dependencies\n  \u001b[1m\u001b[34mlink\u001b[0m      \u001b[2m[<package>]\u001b[0m          Register or link a local npm package\n  \u001b[1m\u001b[34munlink\u001b[0m                         Unregister a local npm package\n  \u001b[1m\u001b[34mpublish\u001b[0m                        Publish a package to the npm registry\n  \u001b[1m\u001b[34mpatch \u001b[2m<pkg>\u001b[0m                    Prepare a package for patching\n  \u001b[1m\u001b[34mpm \u001b[2m<subcommand>\u001b[0m                Additional package management utilities\n  \u001b[1m\u001b[34minfo\u001b[0m      \u001b[2m${how5.padded(args5)}\u001b[0m     Display package metadata from the registry\n  \u001b[1m\u001b[34mwhy\u001b[0m       \u001b[2m${how6.padded(args6)}\u001b[0m     Explain why a package is installed\n\n  \u001b[1m\u001b[33mbuild\u001b[0m     \u001b[2m./a.ts ./b.jsx\u001b[0m       Bundle TypeScript & JavaScript into a single file\n  \u001b[1m\u001b[33mcompile\u001b[0m   \u001b[2m./cli.ts\u001b[0m             Compile TypeScript & JavaScript into a standalone executable\n\n  \u001b[1m\u001b[36minit\u001b[0m                           Start an empty Bun project from a built-in template\n  \u001b[1m\u001b[36mcreate\u001b[0m    \u001b[2m${how7.padded(args7)}\u001b[0m     Create a new project from a template \u001b[2m(bun c)\u001b[0m\n  \u001b[1m\u001b[36mupgrade\u001b[0m                        Upgrade to latest version of Bun.\n\n  \u001b[2m<command>\u001b[0m \u001b[1m\u001b[36m--help\u001b[0m               Print help text for command.\n`,
    );
  } else {
    const how = Formatter.with(134217760, 16, null);
    const how2 = Formatter.with(134217760, 16, null);
    const how3 = Formatter.with(134217760, 16, null);
    const how4 = Formatter.with(134217760, 16, null);
    const how5 = Formatter.with(134217760, 16, null);
    const how6 = Formatter.with(134217760, 16, null);
    const how7 = Formatter.with(134217760, 16, null);
    printTo(
      Destination.Stderr,
      `Uh-oh not sure what to do with that command.\n\nUsage: bun <command> [...flags] [...args]\n\nCommands:\n  run       ./my-script.ts       Execute a file with Bun\n            dev                  Run a package.json script\n  test                           Run unit tests with Bun\n  check                          Type check a TypeScript project\n  lint                           Lint JavaScript and TypeScript, like ESLint\n  fmt                            Format JavaScript and TypeScript, like Prettier\n  x         ${how.padded(args)}     Execute a package binary (CLI), installing if needed (bunx)\n  repl                           Start a REPL session with Bun\n  exec                           Run a shell script directly with Bun\n\n  install                        Install dependencies for a package.json (bun i)\n  add       ${how2.padded(args2)}     Add a dependency to package.json (bun a)\n  remove    ${how3.padded(args3)}     Remove a dependency from package.json (bun rm)\n  update    ${how4.padded(args4)}     Update outdated dependencies\n  audit                          Check installed packages for vulnerabilities\n  dedupe                         Remove duplicate versions from the lockfile\n  prune                          Remove packages that are not in the lockfile from node_modules\n  outdated                       Display latest versions of outdated dependencies\n  link      [<package>]          Register or link a local npm package\n  unlink                         Unregister a local npm package\n  publish                        Publish a package to the npm registry\n  patch <pkg>                    Prepare a package for patching\n  pm <subcommand>                Additional package management utilities\n  info      ${how5.padded(args5)}     Display package metadata from the registry\n  why       ${how6.padded(args6)}     Explain why a package is installed\n\n  build     ./a.ts ./b.jsx       Bundle TypeScript & JavaScript into a single file\n  compile   ./cli.ts             Compile TypeScript & JavaScript into a standalone executable\n\n  init                           Start an empty Bun project from a built-in template\n  create    ${how7.padded(args7)}     Create a new project from a template (bun c)\n  upgrade                        Upgrade to latest version of Bun.\n\n  <command> --help               Print help text for command.\n`,
    );
  }
  flush();
}

function execWithReason(reason: Reason): never {
  "use cold";
  printWithReason(reason, false);
  if (reason === Reason.InvalidCommand) exit(1);
  exit(0);
}

function reservedCommandExec(): void {
  "use tool";
  let commandName: Bytes = NOTHING;
  const iterator = argvIter(bunCoreUtilArgv());
  let count = 0;
  for (let arg: Bytes | null = iterator.next(); arg !== null; arg = iterator.next()) {
    const i = count++;
    if (i === 0) continue;
    if (arg.length > 1 && arg[0] === ch("-")) continue;
    commandName = arg as Bytes;
    break;
  }
  if (commandName.length === 0) commandName = argvGet(bunCoreUtilArgv(), 1) ?? NOTHING;
  const p = commandName;
  printTintedTo(
    Destination.Stderr,
    c =>
      `${c.r}${c.red}Uh-oh${c.r}. ${c.b}${c.yellow}bun ${asUtf8(p)}${c.r} is a subcommand reserved for future use by Bun.\n\nIf you were trying to run a package.json script called ${asUtf8(p)}, use ${c.b}${c.magenta}bun run ${asUtf8(p)}${c.r}.\n`,
  );
  flush();
  exit(1);
}

/**
 * Collect `bun::argv()` into an indexable slice of `&'static ZStr`.
 * `Argv` only exposes `.get(i)` / `.iter() -> &[u8]`; several call
 * sites need a sliceable `&[&ZStr]`.
 */
function argvZslice(): Vec<Bytes> {
  "use inline";
  const a = bunCoreUtilArgv();
  const end = argvLen(a);
  const all = pinned(new Vec<Bytes>());
  all.reserve(end);
  for (let i = 0; i < end; i++) all.push(argvGet(a, i)!);
  return all.moved();
}

const CONTEXT_DATA: Gc<Ref<ContextData | null>> = new Ref<ContextData | null>(newRacyCell<ContextData | null>(null));

/** Process-global CLI context handle. */
export function commandGet(): ContextData {
  return globalPtr()!;
}

function isBunX(argv: Bytes): boolean {
  return immutableEndsWith(argv, letters("bunx"));
}

function isNode(argv: Bytes): boolean {
  return immutableEndsWith(argv, letters("node"));
}

/**
 * Cheap argv prescan for the dominant `bun <path>` / `bun .` shape.
 *
 * `which()` classifies any first positional that isn't one of the ~40
 * subcommand keywords as `Tag.AutoCommand` — but it pays for the
 * `RootCommandMatcher` packed-u96 keyword table (and its rodata) to find
 * that out, and `start()` then walks the full per-tag dispatch `match`.
 * For a first positional that *looks* like a path — `.`/`..`, a `./`,
 * `../`, `/` (or, on Windows, `\`, `.\`, `..\`, `X:\`) prefix, or
 * anything whose basename carries a `.` (a file extension) — none of
 * which can ever spell a subcommand keyword, so it is unambiguously
 * `AutoCommand` and we can jump straight to the run path. Anything
 * ambiguous (bare name like `run`/`x`, a leading `-flag`, a `node`/`bunx`
 * shim, no args at all) falls through to `which()` unchanged.
 */
function looksLikeRunEntrypoint(arg: Bytes): boolean {
  "use inline";
  // Empty or option-like: let `which()`'s leading-flag skip loop handle it.
  if (arg.length === 0) return false;
  const first = arg[0];
  if (first === ch("-")) return false;
  // No subcommand keyword contains a `.`.
  return !isPackagePath(arg) || containsChar(basename(arg), ch("."));
}

/**
 * `#[inline(never)]`: argv→`Tag` classification, called once from
 * `Cli.start` on every `bun` invocation. Kept a concrete symbol so
 * `src/startup.order` can place it next to `Cli.start` /
 * `createContextData` (and the `RootCommandMatcher` helpers it pulls
 * in) in the front-loaded startup window, rather than letting fat-LTO
 * inline-and-scatter it through cold code.
 */
function which(): Tag {
  "use tool";
  const argv = bunCoreUtilArgv();
  const iter = argvIter(argv);
  const iterArgv = iter.next();
  if (iterArgv === null) return Tag.HelpCommand;
  if (isBunX(iterArgv)) {
    const next = argvGet(argv, 1);
    if (next !== null) {
      // To install a package, `bunx` runs its own executable again as `bunx add`, with
      // the directory it installs into as the working directory.
      if (isText(next, "add")) {
        const cwd = pinned(pathBufferPoolGet());
        let cwdLives = true;
        try {
          const result = caught((): usize => sysGetcwd(cwd.buf), ThrownSysErrorError);
          if (!(result instanceof ThrownSysErrorError) && isBunxTree(cwd.buf.subarray(0, result))) return Tag.AddCommand;
        } finally {
          if (cwdLives) cwd.drop();
        }
      }
      // Without a POSIX shell, that install runs each lifecycle script by running this
      // executable again as `bunx exec --no-env-file`. See `ScriptArgv`.
      if (isText(next, "exec")) {
        const bytes = argvGet(argv, 2);
        if (bytes !== null && isText(bytes, "--no-env-file")) return Tag.ExecCommand;
      }
    }
    IS_BUNX_EXE[0] = true;
    return Tag.BunxCommand;
  }
  if (isNode(iterArgv)) {
    // Node-mode must not warn on flags Bun doesn't know.
    WARN_ON_UNRECOGNIZED_FLAG[0] = false;
    PRETEND_TO_BE_NODE[0] = true;
    return Tag.RunAsNodeCommand;
  }
  const firstArgName = iter.next();
  if (firstArgName === null) return Tag.AutoCommand;
  let firstArgName2: Bytes = firstArgName as Bytes;
  while (firstArgName2.length !== 0 && firstArgName2[0] === ch("-") && !(firstArgName2.length > 1 && firstArgName2[1] === ch("e"))) {
    // `--interactive` stays on AutoCommand: Arguments.rs parses it and the no-target check
    // routes to RunCommand::exec_node_repl. An early ReplCommand return here would bypass
    // that and boot the legacy `bun repl` implementation instead.
    const n = iter.next();
    if (n !== null) firstArgName2 = n as Bytes;
    else return Tag.AutoCommand;
  }
  // `bun --cwd <dir> lint`: `<dir>` is the value of a flag.
  const bytes = argvGet(argv, 1);
  const startsWithFlag = bytes !== null && startsWithText(bytes, "-");
  if (startsWithFlag) {
    const it = commandAfterFlags();
    if (it !== null) firstArgName2 = it;
  }
  const match2 = exactSizeMatcherMatch(firstArgName2);
  // PERF: `if x == const` is a chain of compares rather than a jump
  // table on the packed u96 — profile if it shows up on a hot path.
  if (match2.equals(exactSizeMatcherCase(letters("init")))) return Tag.InitCommand;
  if (match2.equals(exactSizeMatcherCase(letters("build"))) || match2.equals(exactSizeMatcherCase(letters("bun")))) {
    if (startsWithFlag) return commandThatReadsLikeBuild();
    return Tag.BuildCommand;
  }
  if (match2.equals(exactSizeMatcherCase(letters("discord")))) return Tag.DiscordCommand;
  if (match2.equals(exactSizeMatcherCase(letters("upgrade")))) return Tag.UpgradeCommand;
  if (match2.equals(exactSizeMatcherCase(letters("completions")))) return Tag.InstallCompletionsCommand;
  if (match2.equals(exactSizeMatcherCase(letters("getcompletes")))) return Tag.GetCompletionsCommand;
  if (match2.equals(exactSizeMatcherCase(letters("link")))) return Tag.LinkCommand;
  if (match2.equals(exactSizeMatcherCase(letters("unlink")))) return Tag.UnlinkCommand;
  if (match2.equals(exactSizeMatcherCase(letters("x")))) return Tag.BunxCommand;
  if (match2.equals(exactSizeMatcherCase(letters("repl")))) return Tag.ReplCommand;
  if (match2.equals(exactSizeMatcherCase(letters("i"))) || match2.equals(exactSizeMatcherCase(letters("install")))) {
    const iterator = argvIter(argv);
    for (let arg: Bytes | null = iterator.next(); arg !== null; arg = iterator.next()) {
      if (isText(arg, "-g") || isText(arg, "--global")) return Tag.AddCommand;
    }
    return Tag.InstallCommand;
  }
  if (match2.equals(exactSizeMatcherCase(letters("ci")))) return Tag.InstallCommand;
  if (match2.equals(exactSizeMatcherCase(letters("c"))) || match2.equals(exactSizeMatcherCase(letters("create")))) return Tag.CreateCommand;
  if (match2.equals(exactSizeMatcherCase(letters("test")))) return Tag.TestCommand;
  if (match2.equals(exactSizeMatcherCase(letters("pm")))) return Tag.PackageManagerCommand;
  if (match2.equals(exactSizeMatcherCase(letters("add"))) || match2.equals(exactSizeMatcherCase(letters("a")))) return Tag.AddCommand;
  if (match2.equals(exactSizeMatcherCase(letters("update"))) || match2.equals(exactSizeMatcherCase(letters("up"))))
    return Tag.UpdateCommand;
  if (match2.equals(exactSizeMatcherCase(letters("patch")))) return Tag.PatchCommand;
  if (match2.equals(exactSizeMatcherCase(letters("patch-commit")))) return Tag.PatchCommitCommand;
  if (
    match2.equals(exactSizeMatcherCase(letters("r"))) ||
    match2.equals(exactSizeMatcherCase(letters("remove"))) ||
    match2.equals(exactSizeMatcherCase(letters("rm"))) ||
    match2.equals(exactSizeMatcherCase(letters("uninstall")))
  )
    return Tag.RemoveCommand;
  if (match2.equals(exactSizeMatcherCase(letters("run")))) return Tag.RunCommand;
  if (match2.equals(exactSizeMatcherCase(letters("help")))) return Tag.HelpCommand;
  if (match2.equals(exactSizeMatcherCase(letters("exec")))) return Tag.ExecCommand;
  if (match2.equals(exactSizeMatcherCase(letters("outdated")))) return Tag.OutdatedCommand;
  if (match2.equals(exactSizeMatcherCase(letters("publish")))) return Tag.PublishCommand;
  if (match2.equals(exactSizeMatcherCase(letters("audit")))) return Tag.AuditCommand;
  if (match2.equals(exactSizeMatcherCase(letters("compile")))) {
    if (isOfTheProject(letters("compile"))) return Tag.AutoCommand;
    return Tag.CompileCommand;
  }
  if (match2.equals(exactSizeMatcherCase(letters("check")))) {
    if (isOfTheProject(letters("check"))) return Tag.AutoCommand;
    return Tag.CheckCommand;
  }
  if (match2.equals(exactSizeMatcherCase(letters("lint")))) {
    if (isOfTheProject(letters("lint"))) return Tag.AutoCommand;
    return Tag.LintCommand;
  }
  if (match2.equals(exactSizeMatcherCase(letters("fmt")))) {
    if (isOfTheProject(letters("fmt"))) return Tag.AutoCommand;
    return Tag.FormatCommand;
  }
  if (match2.equals(exactSizeMatcherCase(letters("info")))) return Tag.InfoCommand;
  if (match2.equals(exactSizeMatcherCase(letters("dedupe")))) return Tag.DedupeCommand;
  if (match2.equals(exactSizeMatcherCase(letters("prune")))) return Tag.PruneCommand;
  // reserved
  if (
    match2.equals(exactSizeMatcherCase(letters("deploy"))) ||
    match2.equals(exactSizeMatcherCase(letters("cloud"))) ||
    match2.equals(exactSizeMatcherCase(letters("config"))) ||
    match2.equals(exactSizeMatcherCase(letters("use"))) ||
    match2.equals(exactSizeMatcherCase(letters("auth"))) ||
    match2.equals(exactSizeMatcherCase(letters("login"))) ||
    match2.equals(exactSizeMatcherCase(letters("logout")))
  )
    return Tag.ReservedCommand;
  if (match2.equals(exactSizeMatcherCase(letters("whoami"))) || match2.equals(exactSizeMatcherCase(letters("list"))))
    return Tag.PackageManagerCommand;
  if (match2.equals(exactSizeMatcherCase(letters("why")))) return Tag.WhyCommand;
  if (match2.equals(exactSizeMatcherCase(letters("fuzzilli")))) {
    if (ENABLE_LOGS) return Tag.FuzzilliCommand;
    return Tag.AutoCommand;
  }
  if (match2.equals(exactSizeMatcherCase(letters("-e")))) return Tag.AutoCommand;
  return Tag.AutoCommand;
}

/**
 * Initialize the process-global `CONTEXT_DATA` and publish it via
 * `Context.setGlobal`. Shared by `createContextData` and the
 * standalone-graph fast path in `start()`.
 */
function writeContextNoParse(log: Log): ContextData {
  CONTEXT_DATA.value = ContextData.default();
  const ctx = CONTEXT_DATA.value;
  ctx.log = log;
  ctx.startTime = globalStartTime();
  setGlobal(ctx);
  return ctx;
}

/**
 * `ContextData.create` — populates the global ctx and runs `Arguments.parse`.
 *
 * `Tag` lacks `ConstParamTy` (lower-tier crate), so `cmd` is a runtime
 * arg; the runtime `USES_GLOBAL_OPTIONS` set covers per-command gating.
 * Returns `&'static mut` to the process-global `CONTEXT_DATA`. Sound
 * because CLI dispatch is single-threaded and this is the sole live
 * borrow at the time of return; callers thread it down via the `ctx`
 * parameter rather than re-deriving.
 *
 * `#[inline(never)]`: this is the `init` step of the `bun run <script>`
 * dispatch chain (`exec_auto_or_run → init → RunCommand::exec_with_cfg`)
 * and must stay a concrete symbol so `src/startup.order` can place it —
 * and the argv→Context parsing it pulls in — contiguously. `#[track_caller]`
 * would otherwise make it an inlining candidate, scattering those callees.
 */
export function createContextData(cmd: Tag, log: Log): ContextData {
  "use noinline";
  setCmdChar(tagChar(cmd));
  const ctx = writeContextNoParse(log);
  if (USES_GLOBAL_OPTIONS_AT_HAND[cmd]) ctx.args.become(parse(cmd, ctx));
  return ctx;
}

/**
 * Full subcommand dispatch.
 *
 * Kept deliberately tiny: every arm is a single call into a
 * `#[cold] #[inline(never)]` helper so this compiles to a <1-page jump
 * table. Previously this was a single 20 KB function and the
 * `AutoCommand` arm body (the `bun --version` / `bun foo.js` hot path)
 * sat at byte offset +0x142d behind ~5 KB of inlined standalone-graph
 * setup and per-tag bodies — see perf sample 0x3d628fd. With the bodies
 * out-lined, `start` is just `which()` + a `match` of tail calls.
 *
 * `#[inline(never)]`: the dispatch root must stay a concrete symbol so
 * `src/startup.order`'s `--symbol-ordering-file` can anchor the `bun
 * <file>` startup cluster on it (and keep `which` / `create_context_data`
 * / `execAutoOrRun` adjacent), instead of fat-LTO inlining it into
 * `Cli.start` and re-scattering the per-tag tail calls.
 */
function commandStart(log: Log): void {
  "use noinline";
  refuseCodeWithoutInterpreter();
  // WebView host subprocess entry. Must be before StandaloneModuleGraph,
  // before JSC init, before anything that touches a JS engine. The child
  // runs CFRunLoopRun() as its real main loop — no Bun runtime past this.
  // Parse base-10 directly
  // from bytes; env var values are `&[u8]`, not assumed UTF-8.
  // By-value `i32` only; noreturn entry point — no preconditions.
  // bun build --compile entry point
  if (!(BUN_BE_BUN.get() ?? false)) {
    const graph = fromExecutable();
    if (graph !== null) {
      // Never taken for a plain `bun` binary; ~2 KB of argv-splice
      // and ctx-setup code lives behind this cold call.
      let standaloneModuleGraph: Pinned<StandaloneModuleGraph>;
      try {
        const result = graph;
        if (result instanceof ThrownStandaloneGraphErrorError) throw result;
        standaloneModuleGraph = result;
      } catch (e) {
        if (!(e instanceof ThrownStandaloneGraphErrorError)) throw e;
        throw new ThrownRuntimeErrorError(errorFromStandaloneGraphErrorError(e.error));
      }
      bootStandalone(standaloneModuleGraph, log);
      return;
    }
    // Only `bun build --compile` removes the command line, so this file had a program.
    if (isRemoved(Feature.Tools)) StandaloneModuleGraph.exitWithoutProgram();
  }
  const first = argvGet(bunCoreUtilArgv(), 1 + bunOptionsArgc());
  if (first !== null && startsWith(first, PROGRAM_FILE_FLAG)) {
    const via$runtimeErrorErrorFromStandaloneGraphErrorError$ThrownStandaloneGraphErrorError2: Pinned<StandaloneModuleGraph> | null =
      viaStandaloneGraphError(() => loadProgramFile());
    if (via$runtimeErrorErrorFromStandaloneGraphErrorError$ThrownStandaloneGraphErrorError2 !== null) {
      const graph = via$runtimeErrorErrorFromStandaloneGraphErrorError$ThrownStandaloneGraphErrorError2;
      bootStandalone(graph, log);
      return;
    }
  }
  // Fast path: `bun -v` / `bun --version` / `bun --revision`, the
  // empty-eval forms `bun -e ''` / `bun -p ''` (and the `--eval=` /
  // `--print=` spellings), and the dominant `bun <path>` / `bun .` run
  // shape. Hoisted ABOVE `which()` and the per-tag `match` so these
  // common invocations never decode the subcommand-name classifier
  // (`which()` + its `RootCommandMatcher` name table / rodata) or walk
  // the per-tag dispatch `match`. `bun --version` also skips
  // `createContextData` entirely (`arguments::parse` builds-and-drops
  // a full `api::TransformOptions` and forces two `LazyLock`s for what
  // is a no-op). Keeps `command::which`'s code/rodata and `arguments`'s
  // clap tables out of the `--version` / `bun <file>` working set.
  //
  // Correctness guards:
  //  * argv0 must be a plain `bun` invocation — a `node` / `bunx` shim
  //    must still fall through to `which()` so `node --version` reports
  //    Node's version, `bunx --version` is parsed by bunx, etc. Only
  //    the *predicates* are read here; `which()` performs the matching
  //    `PRETEND_TO_BE_NODE` / `IS_BUNX_EXE` side effects.
  //  * the standalone-graph probe above already ran, so a compiled
  //    executable's `--version` / `-e ''` is still passed through to
  //    user code (it returned via `bootStandalone`).
  //  * the version check is exact-argv-shape (`len == 2`) so it cannot
  //    intercept `bun <bin> --version`, where the flag belongs to
  //    `<bin>` (the bug the old argv-scan shim had — see the
  //    NOTE below). The empty-eval check is likewise exact-shape, falling
  //    through to `HelpCommand.exec`.
  const argv = bunCoreUtilArgv();
  const argv2 = argvGet(argv, 0) ?? NOTHING;
  if (!isNode(argv2) && !isBunX(argv2)) {
    if (argvLen(argv) === 2) {
      const bytes = argvGet(argv, 1);
      if (bytes !== null && (isText(bytes, "-v") || isText(bytes, "--version"))) printVersionAndExit();
      if (bytes !== null && isText(bytes, "--revision")) printRevisionAndExit();
    }
    const len2 = argvLen(argv);
    let emptyEval: boolean;
    if (len2 === 2) {
      const bytes = argvGet(argv, 1);
      if (bytes !== null && (isText(bytes, "-e=") || isText(bytes, "-p=") || isText(bytes, "--eval=") || isText(bytes, "--print="))) {
        emptyEval = true;
      } else {
        emptyEval = false;
      }
    } else if (len2 === 3) {
      const bytes = argvGet(argv, 2);
      emptyEval =
        bytes !== null &&
        bytes.length === 0 &&
        isSomeAnd(
          argvGet(argv, 1),
          bytes => isText(bytes, "-e") || isText(bytes, "-p") || isText(bytes, "--eval") || isText(bytes, "--print"),
        );
    } else {
      emptyEval = false;
    }
    if (emptyEval) {
      flush();
      helpCommandExec();
      return;
    }
    // `bun <path>` / `bun .` — the dominant run shape. argv[1] is
    // path-shaped (`looksLikeRunEntrypoint`), which no
    // subcommand keyword can be, so `which()` would unambiguously
    // return `Tag.AutoCommand`; short-circuit straight to that
    // arm so a plain `bun <file>` never decodes the subcommand
    // classifier (`which()` + its `RootCommandMatcher` keyword
    // table / rodata) or walks the per-tag dispatch `match` below.
    // Dispatches to exactly the arm `which()` would have selected,
    // so config loading / arg parsing / passthrough are unchanged.
    const arg = argvGet(argv, 1);
    if (arg !== null && looksLikeRunEntrypoint(arg)) {
      execAutoOrRun(Tag.AutoCommand, log);
      return;
    }
  }
  const tag = which();
  // NOTE: an earlier shim used to scan all of `argv` here for
  // `--version`/`--help`/`--revision` and short-circuit, because
  // `Arguments.parse` was gated. That shim is removed now that
  // `arguments::parse` (called via `init` → `createContextData`) is
  // live and honours `stop_after_positional_at = 1` — the shim broke
  // `bun <bin> --version` by intercepting the flag meant for `<bin>`.
  switch (tag) {
    case Tag.AutoCommand:
    case Tag.RunCommand:
      execAutoOrRun(tag, log);
      return;
    case Tag.HelpCommand:
      helpCommandExec();
      return;
    case Tag.ReservedCommand:
      reservedCommandExec();
      return;
    case Tag.DiscordCommand:
      discordCommandExec();
      return;
    case Tag.InitCommand:
      execInit();
      return;
    case Tag.InstallCompletionsCommand:
      execInstallCompletions();
      return;
    case Tag.PackageManagerCommand:
      execPm(log);
      return;
    case Tag.RunAsNodeCommand:
      execRunAsNode(log);
      return;
    case Tag.InfoCommand:
      bunInfo(log);
      return;
    case Tag.BuildCommand:
      execBuild(log);
      return;
    case Tag.CompileCommand:
      execCompile(log);
      return;
    case Tag.InstallCommand:
      execInstall(log);
      return;
    case Tag.AddCommand:
      execAdd(log);
      return;
    case Tag.UpdateCommand:
      execUpdate(log);
      return;
    case Tag.PatchCommand:
      execPatch(log);
      return;
    case Tag.PatchCommitCommand:
      execPatchCommit(log);
      return;
    case Tag.OutdatedCommand:
      execOutdated(log);
      return;
    case Tag.UpdateInteractiveCommand:
      execUpdateInteractive(log);
      return;
    case Tag.PublishCommand:
      execPublish(log);
      return;
    case Tag.AuditCommand:
      execAudit(log);
      return;
    case Tag.CheckCommand:
      execCheck(log);
      return;
    case Tag.LintCommand:
      execLint(log);
      return;
    case Tag.FormatCommand:
      execFormat(log);
      return;
    case Tag.DedupeCommand:
      execDedupe(log);
      return;
    case Tag.PruneCommand:
      execPrune(log);
      return;
    case Tag.WhyCommand:
      execWhy(log);
      return;
    case Tag.BunxCommand:
      execBunx(log);
      return;
    case Tag.ReplCommand:
      execRepl(log);
      return;
    case Tag.RemoveCommand:
      execRemove(log);
      return;
    case Tag.LinkCommand:
      execLink(log);
      return;
    case Tag.UnlinkCommand:
      execUnlink(log);
      return;
    case Tag.TestCommand:
      execTest(log);
      return;
    case Tag.GetCompletionsCommand:
      bunGetcompletes(log);
      return;
    case Tag.CreateCommand:
      bunCreate(log);
      return;
    case Tag.UpgradeCommand:
      execUpgrade(log);
      return;
    case Tag.ExecCommand:
      execExec(log);
      return;
    default:
      absent("bun_runtime::cli::command::exec_fuzzilli");
  }
}

/**
 * `bun build --compile` standalone-executable boot. Never taken for a
 * plain `bun` binary; out-lined so the ~2 KB of argv-splice / ctx-setup
 * code is not decoded on the `bun --version` path.
 */
function bootStandalone(graph: Pinned<StandaloneModuleGraph>, log: Log): void {
  "use cold";
  // The entry point (`bin_entry::main`) defers argv
  // init to `argv()`'s lazy `Once`, so force that init
  // now — otherwise `bunOptionsArgc()` reads 0 here and the
  // standalone executable silently drops `BUN_OPTIONS` flags.
  const originalArgvLen = argvLen(bunCoreUtilArgv());
  const optionsArgc = bunOptionsArgc();
  let offsetForPassthrough: usize;
  let ctx: ContextData;
  if (graph.compileExecArgv.length !== 0 || optionsArgc > 0) {
    const argvList = pinned(argvToVec(bunCoreUtilArgv()));
    if (graph.compileExecArgv.length !== 0) {
      appendOptionsEnv(graph.compileExecArgv, argvList, OfBytes2);
      // Inserted from index 1.
      disallowCodeGenerationFromStringsAsCompiled(subarray(argvList.room, 1, 1 + (argvList.length - originalArgvLen)));
    }
    // Store the full argv including user arguments
    const fullArgv = argvList.all();
    const numExecArgvOptions = Math.max(fullArgv.length - originalArgvLen, 0);
    // Calculate offset: skip executable name + all exec argv options + BUN_OPTIONS args
    const numParsedOptions = numExecArgvOptions + optionsArgc;
    offsetForPassthrough = fullArgv.length > 1 ? 1 + numParsedOptions : 0;
    // Temporarily set bun.argv to only include executable name + exec_argv options + BUN_OPTIONS args.
    // This prevents user arguments like --version/--help from being intercepted
    // by Bun's argument parser (they should be passed through to user code).
    makeOnce(VIEWS, 0, () => {
      const optionsLen = Math.min(1 + numParsedOptions, fullArgv.length);
      return [subarray(fullArgv, 0, optionsLen), fullArgv];
    });
    catchUp();
    const [optionsArgv, fullArgv2] = VIEWS[0]!;
    setArgv(optionsArgv);
    // Handle actual options to parse.
    const result = createContextData(Tag.AutoCommand, log);
    // Restore full argv so passthrough calculation works correctly
    setArgv(fullArgv2);
    ctx = result;
  } else {
    // If no compile_exec_argv, skip executable name if present
    offsetForPassthrough = Math.min(1, argvLen(bunCoreUtilArgv()));
    ctx = writeContextNoParse(log);
  }
  ctx.args.target = TARGET_Bun;
  if (ctx.debug.globalCache === GlobalCache.auto) ctx.debug.globalCache = GlobalCache.disable;
  const iterator = argvIter(bunCoreUtilArgv());
  const all = pinned(new Vec<Bytes>());
  let count = 0;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (!(count++ >= offsetForPassthrough)) continue;
    const buffer = pinned(Buf.of(next));
    all.push(buffer.bytes());
  }
  ctx.passthrough.become(all);
  const buffer = pinned(Buf.of(graph.mainModulePath()));
  const entryName = buffer.bytes();
  runCommandBootStandalone(ctx, entryName, graph);
}

const VIEWS: Lasting<([Lasting<Bytes[]>, Lasting<Bytes[]>] | null)[]> = only<[Lasting<Bytes[]>, Lasting<Bytes[]>] | null>(
  newOnce<[Lasting<Bytes[]>, Lasting<Bytes[]>]>(),
);

/**
 * `bun [run] <script>` / `bun --version` / bare `bun`. The dominant tag
 * pair — kept out-of-line so `start` is a jump table, but *not* `#[cold]`.
 */
function execAutoOrRun(tag: Tag, log: Log): void {
  "use tool";
  // Bare `bun` help is served by the empty-positionals fallthrough.
  const ctx = createContextData(tag, log);
  ctx.args.target = TARGET_Bun;
  // Scripts have no entry point to start from: the project is checked, as by `bun check`.
  const runsSeveral = ctx.parallel || ctx.sequential || ctx.filters.length !== 0 || ctx.workspaces;
  if (runsSeveral) reject(ctx, { kind: NonFileTargetKind.SeveralProcesses });
  if (runsSeveral && ctx.runtimeOptions.check_ && !checkProjectBefore(null)) exit(1);
  if (ctx.parallel || ctx.sequential) {
    // Result<Infallible, _>: if this returns at all, it's Err.
    const err = caught((): never => run(ctx), ThrownRuntimeErrorError).error;
    const p = errorName(err);
    printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: ${p}\n`);
    exit(1);
  }
  if (ctx.filters.length !== 0 || ctx.workspaces) {
    // Result<Infallible, _>: if this returns at all, it's Err.
    const err: RuntimeErrorError = caught((): never => runScriptsWithFilter(ctx), ThrownRuntimeErrorError).error;
    const p = errorName(err);
    printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: ${p}\n`);
    exit(1);
  }
  // Node: `-i foo.js` runs the script; `-i -e code` evals then enters the
  // REPL (via process._eval). `-i -p` is not yet threaded through the
  // bootstrap (Node prints AND enters the REPL), so `-p` currently
  // bypasses the REPL. RunCommand's positionals carry a leading "run".
  let noTarget: boolean;
  if (tag === Tag.AutoCommand) {
    noTarget = ctx.positionals.length === 0;
  } else if (tag === Tag.RunCommand) {
    if (ctx.positionals.length === 0) {
      noTarget = true;
    } else if (ctx.positionals.length === 1) {
      const r = ctx.positionals.room[0];
      noTarget = isText(r, "run");
    } else {
      noTarget = false;
    }
  } else {
    noTarget = false;
  }
  if (ctx.runtimeOptions.interactive && !ctx.runtimeOptions.eval_.evalAndPrint && noTarget) {
    runCommandExecNodeRepl(ctx);
    return;
  }
  if (tag === Tag.AutoCommand && ctx.runtimeOptions.eval_.script.length !== 0) {
    readProgramFromStdin(ctx);
    runCommandExecEval(ctx);
    return;
  }
  if (tag === Tag.AutoCommand && ctx.args.entryPoints.length === 1) {
    const extension = pathsExtension(ctx.args.entryPoints.room[0]);
    if (isText(extension, ".lockb")) {
      bunLockb(ctx);
      return;
    }
  }
  // `bun --check` and `bun run --check` are `bun check`, also where that is a script.
  if (noTarget && ctx.runtimeOptions.check_ && ctx.runtimeOptions.eval_.script.length === 0) checkCommandExecWithoutArguments();
  if (ctx.positionals.length !== 0) {
    const cfg = new ExecCfg(tag === Tag.AutoCommand, tag !== Tag.AutoCommand || !ctx.runtimeOptions.ifPresent, tag === Tag.AutoCommand);
    if (runCommandExecWithCfg(ctx, cfg)) return;
    if (tag === Tag.RunCommand) exit(1);
    return;
  }
  if (tag === Tag.AutoCommand) {
    flush();
    helpCommandExec();
  }
}

function execInit(): void {
  "use tool";
  // InitCommand parses its own argv (no Context).
  const argv = pinned(argvZslice());
  initCommandExec(subarray(argv.room, Math.min(2, argv.length), argv.length));
}

function execInstallCompletions(): void {
  "use tool";
  // The full
  // exec handles both the non-tty path (dump the embedded completion
  // script to stdout) and the tty install path (bunx symlink, fpath/XDG
  // dir search, profile patching).
  const iterator = argvIter(bunCoreUtilArgv());
  let count = 0;
  for (let a: Bytes | null = iterator.next(); a !== null; a = iterator.next()) {
    if (!(count++ >= 2)) continue;
    if (isText(a, "--help") || isText(a, "-h")) {
      tagPrintHelp(Tag.InstallCompletionsCommand, true);
      exit(0);
    }
  }
  installCompletionsCommandExec();
  exit(0);
}

function execRunAsNode(log: Log): void {
  "use tool";
  const ctx = createContextData(Tag.RunAsNodeCommand, log);
  runCommandExecAsIfNode(ctx);
}

function execBunx(log: Log): void {
  "use tool";
  const ctx = createContextData(Tag.BunxCommand, log);
  const startIdx = IS_BUNX_EXE[0] ? 0 : 1;
  const argv = pinned(argvZslice());
  bunxCommandExec(ctx, subarray(argv.room, startIdx, argv.length));
}

function execCompile(log: Log): void {
  "use tool";
  const ctx = createContextData(Tag.CompileCommand, log);
  compileCommandExecCommand(ctx);
}

function execCheck(log: Log): void {
  "use tool";
  // CheckCommand parses its own argv.
  createContextData(Tag.CheckCommand, log);
  const argv = pinned(argvZslice());
  checkCommandExec(afterCommand(argv.all(), letters("check")));
}

/** What follows `command`, which stands after the flags of `bun` and those of `BUN_OPTIONS`. */
function afterCommand(argv: Lasting<Bytes[]>, command: Bytes): Lasting<Bytes[]> {
  const at = placeOfCommand(command);
  let bytess: Lasting<Bytes[]> | null;
  if (at !== null) {
    const from = at + 1;
    bytess = from <= argv.length ? subarray(argv, from) : null;
  } else {
    bytess = null;
  }
  return bytess !== null ? bytess : [];
}

/**
 * The flags of `command` that stand before it, as in `bun --check format` or `bun -c format`, and then what follows it. If
 * they were dropped, `--check` would write. `knows` tells whether `command` has a flag. The others are for `bun`, or come
 * from `BUN_OPTIONS`.
 */
function withOwnFlagsBefore(argv: Lasting<Bytes[]>, command: Bytes, knows: (a: Bytes) => boolean): Vec<Bytes> {
  // `bun -c=bunfig.toml lint`. Without a value it's `--check` of `bun fmt`.
  const isOfBun = (arg: Bytes): boolean => {
    const parts = splitOnceChar(arg, ch("="));
    if (parts !== null) {
      const name = parts[0];
      if (isText(name, "--config") || isText(name, "-c") || isText(name, "--cwd")) return true;
      return false;
    }
    if (isText(arg, "--config") || isText(arg, "--cwd") || isText(arg, "--help") || isText(arg, "--silent")) return true;
    return false;
  };
  // `command` says what is wrong with the value.
  const knows2 = (arg: Bytes): boolean => startsWithText(arg, "--no-script=") || knows(arg);
  const at = placeOfCommand(command) ?? argv.length;
  const count = Math.min(argv.length, at);
  const args = pinned(new Vec<Bytes>());
  for (let i = 1; i < count; i++) {
    const arg = argv[i];
    if (!startsWithText(arg, "-")) continue;
    if (!(!isOfBun(arg) && knows2(arg))) continue;
    args.push(arg);
  }
  args.add(afterCommand(argv, command));
  return args.moved();
}

/** `bun --help lint`: prints the help of `command` and exits if `--help` or `-h` is among the flags of `bun`, which precede it. */
function printHelpIfAskedBefore(command: Bytes, tag: Tag): void {
  "use inline";
  const before = pinned(argumentsBefore(command));
  if (before.all().some(x => isText(x, "--help") || isText(x, "-h"))) {
    tagPrintHelp(tag, false);
    exit(0);
  }
}

function execLint(log: Log): void {
  "use tool";
  // LintCommand parses its own argv.
  const ctx = createContextData(Tag.LintCommand, log);
  const argv = pinned(argvZslice());
  printHelpIfAskedBefore(letters("lint"), Tag.LintCommand);
  lintCommandExec(ctx, withOwnFlagsBefore(argv.all(), letters("lint"), lintCommandHasFlag).all());
}

function execFormat(log: Log): void {
  "use tool";
  // FormatCommand parses its own argv.
  const ctx = createContextData(Tag.FormatCommand, log);
  const argv = pinned(argvZslice());
  printHelpIfAskedBefore(letters("fmt"), Tag.FormatCommand);
  formatCommandExec(ctx, withOwnFlagsBefore(argv.all(), letters("fmt"), formatCommandHasFlag).all());
}

function execAudit(log: Log): void {
  "use tool";
  const ctx = createContextData(Tag.AuditCommand, log);
  auditCommandExec(ctx);
}

function execExec(log: Log): void {
  "use tool";
  const ctx = createContextData(Tag.ExecCommand, log);
  if (ctx.positionals.length > 1) execCommandExec(ctx);
  else tagPrintHelp(Tag.ExecCommand, true);
}

function execAdd(log: Log): void {
  "use tool";
  const ctx = createContextData(Tag.AddCommand, log);
  addCommandExec(ctx);
}

function execDedupe(log: Log): void {
  "use tool";
  const ctx = createContextData(Tag.DedupeCommand, log);
  dedupeCommandExec(ctx);
}

function execInstall(log: Log): void {
  "use tool";
  const ctx = createContextData(Tag.InstallCommand, log);
  installCommandExec(ctx);
}

function execLink(log: Log): void {
  "use tool";
  const ctx = createContextData(Tag.LinkCommand, log);
  linkCommandExec(ctx);
}

function execOutdated(log: Log): void {
  "use tool";
  const ctx = createContextData(Tag.OutdatedCommand, log);
  outdatedCommandExec(ctx);
}

function execPatch(log: Log): void {
  "use tool";
  const ctx = createContextData(Tag.PatchCommand, log);
  patchCommandExec(ctx);
}

function execPatchCommit(log: Log): void {
  "use tool";
  const ctx = createContextData(Tag.PatchCommitCommand, log);
  patchCommitCommandExec(ctx);
}

function execPm(log: Log): void {
  "use tool";
  const ctx = createContextData(Tag.PackageManagerCommand, log);
  packageManagerCommandExec(ctx);
}

function execPrune(log: Log): void {
  "use tool";
  const ctx = createContextData(Tag.PruneCommand, log);
  pruneCommandExec(ctx);
}

function execPublish(log: Log): void {
  "use tool";
  const ctx = createContextData(Tag.PublishCommand, log);
  publishCommandExec(ctx);
}

function execRemove(log: Log): void {
  "use tool";
  const ctx = createContextData(Tag.RemoveCommand, log);
  removeCommandExec(ctx);
}

function execUnlink(log: Log): void {
  "use tool";
  const ctx = createContextData(Tag.UnlinkCommand, log);
  unlinkCommandExec(ctx);
}

function execUpdate(log: Log): void {
  "use tool";
  const ctx = createContextData(Tag.UpdateCommand, log);
  updateCommandExec(ctx);
}

function execUpdateInteractive(log: Log): void {
  "use tool";
  const ctx = createContextData(Tag.UpdateInteractiveCommand, log);
  updateInteractiveCommandExec(ctx);
}

function execUpgrade(log: Log): void {
  "use tool";
  const ctx = createContextData(Tag.UpgradeCommand, log);
  upgradeCommandExec_490(ctx);
}

function execWhy(log: Log): void {
  "use tool";
  const ctx = createContextData(Tag.WhyCommand, log);
  whyCommandExec(ctx);
}

const DEFAULT_COMPLETIONS_LIST: Lasting<Bytes[]> = DEFAULT_COMPLETIONS_LIST_TABLE;

const REJECT_LIST: Lasting<Bytes[]> = REJECT_LIST_TABLE;

function bunGetcompletes(log: Log): void {
  "use cold";
  const ctx = createContextData(Tag.GetCompletionsCommand, log);
  // `ctx.positionals` is `Vec<Box<[u8]>>`; clone into a local
  // owned vec so `filter` doesn't borrow `ctx` (passed `&mut` below).
  const positionals = pinned(vecOf(ctx.positionals.all().map(x => kept(x))));
  const positionalsRefs = mappedList<Bytes, Bytes>(positionals.all(), item => item);
  let filter = positionalsRefs.all();
  for (let i = 0; i < filter.length; i++) {
    if (isText(filter[i], "getcompletes")) {
      filter = i + 1 < filter.length ? subarray(filter, i + 1) : [];
      break;
    }
  }
  const prefilledCompletions = filled(1034, NOTHING);
  let completions = ShellCompletions.default();
  if (filter.length === 0) {
    completions = runCommandCompletions(ctx, DEFAULT_COMPLETIONS_LIST, REJECT_LIST, Filter.All);
  } else if (isText(filter[0], "s")) {
    completions = runCommandCompletions(ctx, null, REJECT_LIST, Filter.Script);
  } else if (isText(filter[0], "i")) {
    completions = runCommandCompletions(ctx, DEFAULT_COMPLETIONS_LIST, REJECT_LIST, Filter.ScriptExclude);
  } else if (isText(filter[0], "b")) {
    completions = runCommandCompletions(ctx, null, REJECT_LIST, Filter.Bin);
  } else if (isText(filter[0], "r")) {
    completions = runCommandCompletions(ctx, null, REJECT_LIST, Filter.All);
  } else if (isText(filter[0], "g")) {
    completions = runCommandCompletions(ctx, null, REJECT_LIST, Filter.AllPlusBunJs);
  } else if (isText(filter[0], "j")) {
    completions = runCommandCompletions(ctx, null, REJECT_LIST, Filter.BunJs);
  } else if (isText(filter[0], "z")) {
    completions = runCommandCompletions(ctx, null, REJECT_LIST, Filter.ScriptAndDescriptions);
  } else if (isText(filter[0], "a")) {
    block: {
      if (filter.length > 1 && filter[1].length !== 0) {
        const x = filter[1][0];
        let firstLetter: FirstLetter;
        switch (x) {
          case ch("a"):
            firstLetter = FirstLetter.A;
            break;
          case ch("b"):
            firstLetter = FirstLetter.B;
            break;
          case ch("c"):
            firstLetter = FirstLetter.C;
            break;
          case ch("d"):
            firstLetter = FirstLetter.D;
            break;
          case ch("e"):
            firstLetter = FirstLetter.E;
            break;
          case ch("f"):
            firstLetter = FirstLetter.F;
            break;
          case ch("g"):
            firstLetter = FirstLetter.G;
            break;
          case ch("h"):
            firstLetter = FirstLetter.H;
            break;
          case ch("i"):
            firstLetter = FirstLetter.I;
            break;
          case ch("j"):
            firstLetter = FirstLetter.J;
            break;
          case ch("k"):
            firstLetter = FirstLetter.K;
            break;
          case ch("l"):
            firstLetter = FirstLetter.L;
            break;
          case ch("m"):
            firstLetter = FirstLetter.M;
            break;
          case ch("n"):
            firstLetter = FirstLetter.N;
            break;
          case ch("o"):
            firstLetter = FirstLetter.O;
            break;
          case ch("p"):
            firstLetter = FirstLetter.P;
            break;
          case ch("q"):
            firstLetter = FirstLetter.Q;
            break;
          case ch("r"):
            firstLetter = FirstLetter.R;
            break;
          case ch("s"):
            firstLetter = FirstLetter.S;
            break;
          case ch("t"):
            firstLetter = FirstLetter.T;
            break;
          case ch("u"):
            firstLetter = FirstLetter.U;
            break;
          case ch("v"):
            firstLetter = FirstLetter.V;
            break;
          case ch("w"):
            firstLetter = FirstLetter.W;
            break;
          case ch("x"):
            firstLetter = FirstLetter.X;
            break;
          case ch("y"):
            firstLetter = FirstLetter.Y;
            break;
          case ch("z"):
            firstLetter = FirstLetter.Z;
            break;
          default:
            break block;
        }
        cliAddCompletionsInit();
        const results = getPackages(firstLetter);
        let prefilledI: usize = 0;
        for (const cur of results) {
          if (cur.length === 0 || !hasPrefix(cur, filter[1])) continue;
          prefilledCompletions[prefilledI] = cur;
          prefilledI++;
          if (prefilledI >= 1034) break;
        }
        completions.commands = {
          kind: CowKind.Owned,
          value: pinned(vecOf(subarray(prefilledCompletions, 0, prefilledI).slice())),
        } as Cow<Lasting<Bytes[]>, Pinned<Vec<Bytes>>>;
      }
    }
  }
  completions.print();
}

function bunCreate(log: Log): void {
  "use cold";
  // These are templates from the legacy `bun create`
  // most of them aren't useful but these few are kinda nice.
  // Create command wraps bunx
  const ctx = createContextData(Tag.CreateCommand, log);
  const args = pinned(argvZslice());
  if (args.length <= 2) {
    tagPrintHelp(Tag.CreateCommand, false);
    exit(1);
  }
  let templateNameStart: usize = 0;
  let positionals: [Bytes, Bytes] = [NOTHING, NOTHING];
  let positionalI: usize = 0;
  let dashDashBun: boolean = false;
  let printHelp: boolean = false;
  if (args.length > 2) {
    const remainder = subarray(args.room, 1, args.length);
    let remainderI: usize = 0;
    while (remainderI < remainder.length && positionalI < 2) {
      const slice = trim(remainder[remainderI], letters(" \t\n"));
      if (slice.length !== 0) {
        if (!hasPrefix(slice, letters("--"))) {
          if (positionalI === 1) templateNameStart = remainderI + 2;
          positionals = with2(positionals, positionalI, slice);
          positionalI++;
        }
        if (slice[0] === ch("-")) {
          if (isText(slice, "--bun")) dashDashBun = true;
          else if (isText(slice, "--help") || isText(slice, "-h")) printHelp = true;
        }
      }
      remainderI++;
    }
  }
  if (printHelp || positionalI === 0 || positionals[1].length === 0) {
    // "bun create --" / "bun create -abc --"
    tagPrintHelp(Tag.CreateCommand, true);
    exit(0);
  }
  const templateName = positionals[1];
  // if template_name is "react" — deprecated; redirect to react-app/vite.
  if (isText(templateName, "react")) {
    printTintedTo(
      Destination.Stderr,
      c =>
        `The "react" template has been deprecated.\nIt is recommended to use "react-app" or "vite" instead.\n\nTo create a project using Create React App, run\n\n  ${c.d}bun create react-app${c.r}\n\nTo create a React project using Vite, run\n\n  ${c.d}bun create vite${c.r}\n\nThen select "React" from the list of frameworks.\n`,
    );
    exit(1);
  }
  // if template_name is "next" — redirect to next-app.
  if (isText(templateName, "next")) {
    printTintedTo(
      Destination.Stderr,
      c =>
        `${c.yellow}warn: No template ${c.b}create-next${c.r} found.\nTo create a project with the official Next.js scaffolding tool, run\n  ${c.b}bun create next-app ${c.cyan}[destination]${c.r}\n`,
    );
    exit(1);
  }
  const createCommandInfo = createCommandExtractInfo();
  const { template, exampleTag } = createCommandInfo;
  const useBunx =
    !hardcodednonbunxlistContains(templateName) &&
    (!contains(templateName, letters("/")) || startsWithChar(templateName, ch("@"))) &&
    exampleTag !== ExampleTag.LocalFolder;
  if (useBunx) {
    const bunxArgs = pinned(roomy<Bytes>(3 + args.length - templateNameStart + bitOf(dashDashBun)));
    bunxArgs.push(zStrFromSliceWithNul(letters("bunx\u0000")));
    if (dashDashBun) bunxArgs.push(zStrFromSliceWithNul(letters("--bun\u0000")));
    const storeFlag = caStoreFlag();
    if (storeFlag !== null) bunxArgs.push(storeFlag);
    // `add_create_prefix` returns an owned NUL-terminated buffer.
    // `bun create` is a one-shot CLI subcommand (ends in exec/exit), so
    // the prefixed package name is a process singleton — park the owning
    // `ZBox` in a `OnceLock` so the `&'static ZStr` borrow is sound
    // without leaking (PORTING.md §Forbidden patterns).
    const prefixed = bunxCommandAddCreatePrefix(templateName);
    makeOnce(CREATE_PREFIX, 0, () => prefixed);
    catchUp();
    bunxArgs.push(zBoxAsZstr(CREATE_PREFIX[0]!));
    for (let i = templateNameStart; i < args.length; i++) {
      const src = args.room[i];
      bunxArgs.push(src);
    }
    bunxCommandExec(ctx, bunxArgs.all());
    return;
  }
  createCommandExec(ctx, exampleTag, template);
}

const CREATE_PREFIX: Lasting<(Bytes | null)[]> = only<Bytes | null>(null);

/** `bun ./bun.lockb` — print lockfile as yarn.lock (or its hash with `--hash`). */
function bunLockb(ctx: ContextData): void {
  "use cold";
  const log = ctx.logMut();
  const entry = ctx.args.entryPoints.room[0];
  for (const arg of bunCoreUtilArgv()) {
    if (isText(arg, "--hash")) {
      const file = caught((): Pinned<File> => File.openat(fdCwd(), entry, RDONLY, 0), ThrownSysErrorError);
      if (file instanceof ThrownSysErrorError) {
        const err = file.error;
        errSys(err, "failed to open lockfile");
        crash();
      }
      using file2: Pinned<File> = file;
      packageManagerCommandPrintHash(log, file);
      return;
    }
  }
  const print = Printer.print(log, entry);
  let e: ThrownInstallErrorError;
  if (print instanceof ThrownInstallErrorError) {
    e = print;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
  }
}

function bunInfo(log: Log): void {
  "use tool";
  const cli = CommandLineArguments.parse(Subcommand.Info);
  let e: ThrownInstallErrorError;
  if (cli instanceof ThrownInstallErrorError) {
    e = cli;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
  }
  const ctx = createContextData(Tag.InfoCommand, log);
  const result = installPackageManagerInit(ctx, cli, Subcommand.Info);
  let e2: ThrownInstallErrorError;
  if (result instanceof ThrownInstallErrorError) {
    e2 = result;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e2.error));
  }
  const pm = result[0];
  // `["info", "<spec>", "<field>"...]`
  let positionals: Lasting<Bytes[]> = pm.options.positionals;
  if (positionals.length > 0 && isText(positionals[0], "info")) positionals = subarray(positionals, 1);
  const packageName = positionals.length > 0 ? positionals[0] : NOTHING;
  const fields: Lasting<Bytes[]> = 1 <= positionals.length ? subarray(positionals, 1) : [];
  view(pm, packageName, fields, cli.jsonOutput);
}

/** Prints the flags for `bun lint --help` and `bun fmt --help`: the common ones, or with `all`, every flag by group. */
function printFlags(help: Help, all: boolean): void {
  if (all) {
    for (const group of help.groups) {
      const p = group.title;
      printTintedTo(Destination.Stdout, c => `\n${c.b}${p}:${c.r}`);
      simpleHelp(group.params);
      printTo(Destination.Stdout, "\n");
    }
    return;
  }
  printTintedTo(Destination.Stdout, c => `\n${c.b}Flags:${c.r}`);
  simpleHelp(help.getCommon().all());
  printTo(Destination.Stdout, "\n");
}

/** Printed at the end of `bun <command> --help` if the project has a script with the same name. */
function printNoteAboutScript(command: string): void {
  const result = caught(() => scriptOrCommandRuns(bytesOf(command)), ThrownUnparsable);
  if (!(result instanceof ThrownUnparsable) && result === Runs.Script) {
    printTintedTo(
      Destination.Stdout,
      c =>
        `\n${c.blue}note${c.r}${c.d}:${c.r} package.json has a "${command}" script, so ${c.b}bun ${command}${c.r} runs that script\n  Change the script to ${c.b}"bun ${command}"${c.r} to use the built-in command, or pass ${c.b}--no-script${c.r}\n`,
    );
  }
}

export function tagPrintHelp(cmd: Tag, showAllFlags: boolean): void {
  printCommandHelp(cmd, showAllFlags);
}

function printCommandHelp(cmd: Tag, showAllFlags: boolean): void {
  "use cold";
  // the output of --help uses the following syntax highlighting
  // template: <b>Usage<r>: <b><green>bun <command><r> <cyan>[flags]<r> <blue>[arguments]<r>
  // use [foo] for multiple arguments or flags for foo.
  // use <bar> to emphasize 'bar'
  //
  // Every help block here must pass its template as a *string
  // literal* to `pretty!()` so the `prettyFmt!` proc-macro can rewrite
  // the `<tag>` markers at compile time. Passing a `const &str` through
  // `{}` prints the raw markup.
  switch (cmd) {
    case Tag.AutoCommand:
    case Tag.HelpCommand:
      printWithReason(Reason.Explicit, showAllFlags);
      return;
    case Tag.RunCommand:
    case Tag.RunAsNodeCommand:
      runCommandPrintHelp(null);
      return;
    case Tag.BunxCommand:
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.b}Usage${c.r}: ${c.b}${c.green}bunx${c.r} ${c.cyan}[flags]${c.r} ${c.blue}<package>${c.r}${c.d}<@version>${c.r} [flags and arguments for the package]${c.r}\nExecute an npm package executable (CLI), automatically installing into a global shared cache if not installed in node_modules.\n\nFlags:\n  ${c.cyan}--bun${c.r}                  Force the command to run with Bun instead of Node.js\n  ${c.cyan}-p, --package ${c.blue}<package>${c.r}    Specify package to install when binary name differs from package name\n  ${c.cyan}--no-install${c.r}           Skip installation if package is not already installed\n  ${c.cyan}--cwd ${c.blue}<path>${c.r}            Set the working directory\n  ${c.cyan}--env-file ${c.blue}<file>${c.r}       Load environment variables from the specified file(s)\n  ${c.cyan}--minimum-release-age ${c.blue}<seconds>${c.r}  Only install packages published at least N seconds ago (security feature)\n  ${c.cyan}--registry ${c.blue}<url>${c.r}        Install from a specific registry\n  ${c.cyan}--ca ${c.blue}<cert>${c.r}, ${c.cyan}--cafile ${c.blue}<path>${c.r}  Trust a Certificate Authority signing certificate during installation\n  ${c.cyan}--use-system-ca${c.r}, ${c.cyan}--use-openssl-ca${c.r}, ${c.cyan}--use-bundled-ca${c.r}  Choose the CA store to trust during installation\n  ${c.cyan}--trust${c.r}                Run the lifecycle scripts of the package and of ALL of its dependencies during installation\n  ${c.cyan}--ignore-scripts${c.r}       Run no lifecycle scripts during installation\n  ${c.cyan}--verbose${c.r}              Enable verbose output during installation\n  ${c.cyan}--silent${c.r}               Suppress output during installation\n\nExamples${c.d}:${c.r}\n  ${c.b}${c.green}bunx${c.r} ${c.blue}prisma${c.r} migrate${c.r}\n  ${c.b}${c.green}bunx${c.r} ${c.blue}prettier${c.r} foo.js${c.r}\n  ${c.b}${c.green}bunx${c.r} ${c.cyan}-p @angular/cli${c.r} ${c.blue}ng${c.r} new my-app\n  ${c.b}${c.green}bunx${c.r} ${c.cyan}--bun${c.r} ${c.blue}vite${c.r} dev foo.js${c.r}\n`,
      );
      flush();
      return;
    case Tag.BuildCommand:
      //bun.com/docs/compiler/executables)<r>
      //bun.com/docs/bundler<r>
      printTintedTo(
        Destination.Stdout,
        c =>
          `${c.b}Usage${c.r}:\n  Transpile and bundle one or more files.\n  ${c.b}${c.green}bun build${c.r} ${c.cyan}[flags]${c.r} ${c.blue}<entrypoint>${c.r}\n\n`,
      );
      flush();
      printTintedTo(Destination.Stdout, c => `${c.b}Flags:${c.r}`);
      flush();
      simpleHelp(BUILD_ONLY_PARAMS);
      printTintedTo(
        Destination.Stdout,
        c =>
          `\n\n${c.b}Examples:${c.r}\n  ${c.d}Frontend web apps:${c.r}\n  ${c.b}${c.green}bun build${c.r} ${c.cyan}--outfile=bundle.js${c.r} ${c.blue}./src/index.ts${c.r}\n  ${c.b}${c.green}bun build${c.r} ${c.cyan}--minify --splitting --outdir=out${c.r} ${c.blue}./index.jsx ./lib/worker.ts${c.r}\n\n  ${c.d}Bundle code to be run in Bun (reduces server startup time)${c.r}\n  ${c.b}${c.green}bun build${c.r} ${c.cyan}--target=bun --outfile=server.js${c.r} ${c.blue}./server.ts${c.r}\n\n  ${c.d}Creating a standalone executable (see https://bun.com/docs/compiler/executables)${c.r}\n  ${c.b}${c.green}bun build${c.r} ${c.cyan}--compile --outfile=my-app${c.r} ${c.blue}./cli.ts${c.r}\n\n  ${c.d}Build a package to publish: JavaScript, .d.ts files and a package.json in ./dist${c.r}\n  ${c.b}${c.green}bun build${c.r} ${c.cyan}--library${c.r} ${c.blue}./src/index.ts${c.r}\n\nA full list of flags is available at ${c.magenta}https://bun.com/docs/bundler${c.r}\n`,
      );
      flush();
      return;
    case Tag.CompileCommand: {
      //bun.com/docs/compiler/aot<r>
      printTintedTo(
        Destination.Stdout,
        c =>
          `${c.b}Usage${c.r}: ${c.b}${c.green}bun compile${c.r} ${c.cyan}[flags]${c.r} ${c.blue}[<entrypoint>]${c.r}\n  Compile TypeScript & JavaScript into a standalone executable, ahead of time.\n\n  Short for ${c.b}bun build --compile --aot${c.r}. Without an entry point, it compiles the file that "bin" in\n  ${c.b}package.json${c.r} points to, then "module", then "main", then index.ts, index.tsx, index.mts or index.js.\n  The entry point can be the name of an executable of an installed package, as in ${c.b}bun run${c.r}.\n\n${c.b}Flags:${c.r}`,
      );
      flush();
      const params = pinned(new Vec<Pinned<ParamHelp>>());
      for (const item of COMPILE_HELP_PARAMS) {
        if (item.names.matchesLong(letters("library"))) continue;
        params.push(item);
      }
      simpleHelp(params.all());
      printTintedTo(
        Destination.Stdout,
        c =>
          `\n\n${c.b}Examples:${c.r}\n  ${c.d}Compile a program into a standalone executable${c.r}\n  ${c.b}${c.green}bun compile${c.r} ${c.blue}./cli.ts${c.r}\n\n  ${c.d}Choose the name of the executable${c.r}\n  ${c.b}${c.green}bun compile${c.r} ${c.cyan}--outfile=my-app${c.r} ${c.blue}./cli.ts${c.r}\n\n  ${c.d}Compile the command-line tool of an installed package${c.r}\n  ${c.b}${c.green}bun compile${c.r} ${c.blue}rollup${c.r}\n\n  ${c.d}List the code that compiled to a slow path${c.r}\n  ${c.b}${c.green}bun compile${c.r} ${c.cyan}--explain${c.r} ${c.blue}./server.ts${c.r}\n\n  ${c.d}Remove the Bun and Node.js APIs your code never calls${c.r}\n  ${c.b}${c.green}bun compile${c.r} ${c.cyan}--trim${c.r} ${c.blue}./server.ts${c.r}\n\nFull documentation is available at ${c.magenta}https://bun.com/docs/compiler/aot${c.r}\n`,
      );
      printNoteAboutScript("compile");
      flush();
      return;
    }
    case Tag.TestCommand:
      //bun.com/docs/cli/test<r>
      printTintedTo(
        Destination.Stdout,
        c =>
          `${c.b}Usage${c.r}: ${c.b}${c.green}bun test${c.r} ${c.cyan}[flags]${c.r} ${c.blue}[<patterns>]${c.r}\n  Run all matching test files and print the results to stdout`,
      );
      flush();
      printTintedTo(Destination.Stdout, c => `\n\n${c.b}Flags:${c.r}`);
      flush();
      simpleHelp(TEST_ONLY_PARAMS);
      printTintedTo(
        Destination.Stdout,
        c =>
          `\n\n${c.b}Examples:${c.r}\n  ${c.d}Run all test files${c.r}\n  ${c.b}${c.green}bun test${c.r}\n\n  ${c.d}Run all test files with "foo" or "bar" in the file name${c.r}\n  ${c.b}${c.green}bun test${c.r} ${c.blue}foo bar${c.r}\n\n  ${c.d}Run all test files, only including tests whose names includes "baz"${c.r}\n  ${c.b}${c.green}bun test${c.r} ${c.cyan}--test-name-pattern${c.r} ${c.blue}baz${c.r}\n\n  ${c.d}Type check the test files and what they import, then run them${c.r}\n  ${c.b}${c.green}bun test${c.r} ${c.cyan}--check${c.r}\n\n  ${c.d}Compile the test files ahead of time, then run them${c.r}\n  ${c.b}${c.green}bun test${c.r} ${c.cyan}--aot${c.r}\n\nFull documentation is available at ${c.magenta}https://bun.com/docs/cli/test${c.r}\n`,
      );
      flush();
      return;
    case Tag.CreateCommand:
      //bun.com/docs/cli/bun-create<r>
      printTintedTo(
        Destination.Stdout,
        c =>
          `${c.b}Usage${c.r}${c.d}:${c.r}\n  ${c.b}${c.green}bun create${c.r} ${c.magenta}<MyReactComponent.(jsx|tsx)>${c.r}\n  ${c.b}${c.green}bun create${c.r} ${c.magenta}<template>${c.r} ${c.cyan}[...flags]${c.r} ${c.blue}dest${c.r}\n  ${c.b}${c.green}bun create${c.r} ${c.magenta}<github-org/repo>${c.r} ${c.cyan}[...flags]${c.r} ${c.blue}dest${c.r}\n\n${c.b}Environment variables${c.r}${c.d}:${c.r}\n  ${c.cyan}GITHUB_TOKEN${c.r}         ${c.d}Supply a token to download code from GitHub with a higher rate limit${c.r}\n  ${c.cyan}GITHUB_API_DOMAIN${c.r}    ${c.d}Configure custom/enterprise GitHub domain. Default "api.github.com"${c.r}\n  ${c.cyan}NPM_CLIENT${c.r}           ${c.d}Absolute path to the npm client executable${c.r}\n  ${c.cyan}BUN_CREATE_DIR${c.r}       ${c.d}Custom path for global templates (default: $HOME/.bun-create)${c.r}\n\n${c.b}React Component Projects${c.r}${c.d}:${c.r}\n  \xe2\x80\xa2 Turn an existing React component into a complete frontend dev environment\n  \xe2\x80\xa2 Automatically starts a hot-reloading dev server\n  \xe2\x80\xa2 Auto-detects & configures TailwindCSS and shadcn/ui\n\n  ${c.b}${c.magenta}bun create <MyReactComponent.(jsx|tsx)>${c.r}\n\n${c.b}Templates${c.r}${c.d}:${c.r}\n  \xe2\x80\xa2 NPM: Runs ${c.b}${c.magenta}bunx create-<template>${c.r} with given arguments\n  \xe2\x80\xa2 GitHub: Downloads repository contents as template\n  \xe2\x80\xa2 Local: Uses templates from $HOME/.bun-create/<name> or ./.bun-create/<name>\n\nLearn more: ${c.magenta}https://bun.com/docs/cli/bun-create${c.r}\n`,
      );
      flush();
      return;
    case Tag.UpgradeCommand: {
      //bun.com/docs/installation#upgrading<r>
      let latest: string;
      let switchDesc: string;
      let switchFlag: string;
      if (IS_LINUX) {
        latest = "canary";
        switchDesc = "Switch from the canary version back to the latest stable release";
        switchFlag = "stable";
      } else {
        latest = "stable";
        switchDesc = "Install the most recent canary version of Bun";
        switchFlag = "canary";
      }
      if (enableColorFor(Destination.Stdout)) {
        printTo(
          Destination.Stdout,
          `\u001b[1mUsage\u001b[0m: \u001b[1m\u001b[32mbun upgrade\u001b[0m \u001b[36m[flags]\u001b[0m\n  Upgrade Bun\n\n\u001b[1mExamples:\u001b[0m\n  \u001b[2mInstall the latest ${latest} version\u001b[0m\n  \u001b[1m\u001b[32mbun upgrade\u001b[0m\n\n  \u001b[2m${switchDesc}\u001b[0m\n  \u001b[1m\u001b[32mbun upgrade\u001b[0m \u001b[36m--${switchFlag}\u001b[0m\n\nFull documentation is available at \u001b[35mhttps://bun.com/docs/installation#upgrading\u001b[0m\n`,
        );
      } else {
        printTo(
          Destination.Stdout,
          `Usage: bun upgrade [flags]\n  Upgrade Bun\n\nExamples:\n  Install the latest ${latest} version\n  bun upgrade\n\n  ${switchDesc}\n  bun upgrade --${switchFlag}\n\nFull documentation is available at https://bun.com/docs/installation#upgrading\n`,
        );
      }
      flush();
      return;
    }
    case Tag.ReplCommand:
      printTintedTo(
        Destination.Stdout,
        c => `${c.b}Usage${c.r}: ${c.b}${c.green}bun repl${c.r} ${c.cyan}[flags]${c.r}\n  Open a Bun REPL\n`,
      );
      flush();
      return;
    case Tag.ExecCommand:
      printTintedTo(
        Destination.Stdout,
        c =>
          `${c.b}Usage: bun exec ${c.r}${c.cyan}<script>${c.r}\n\nExecute a shell script directly from Bun.\n\n${c.b}${c.red}Note${c.r}: If executing this from a shell, make sure to escape the string!\n\n${c.b}Examples${c.d}:${c.r}\n  ${c.b}bun exec "echo hi"${c.r}\n  ${c.b}bun exec "echo \\"hey friends\\"!"${c.r}\n`,
      );
      flush();
      return;
    case Tag.GetCompletionsCommand:
      printTintedTo(Destination.Stdout, c => `${c.b}Usage${c.r}: ${c.b}${c.green}bun getcompletes${c.r}`);
      flush();
      return;
    case Tag.PatchCommand:
      pmPrintHelp(Subcommand.Patch);
      return;
    case Tag.PatchCommitCommand:
      pmPrintHelp(Subcommand.PatchCommit);
      return;
    case Tag.OutdatedCommand:
      pmPrintHelp(Subcommand.Outdated);
      return;
    case Tag.UpdateInteractiveCommand:
      pmPrintHelp(Subcommand.Update);
      return;
    case Tag.PublishCommand:
      pmPrintHelp(Subcommand.Publish);
      return;
    case Tag.AuditCommand:
      pmPrintHelp(Subcommand.Audit);
      return;
    case Tag.CheckCommand:
      //bun.com/docs/runtime/check<r>
      printTintedTo(
        Destination.Stdout,
        c =>
          `${c.b}Usage${c.r}: ${c.b}${c.green}bun check${c.r} ${c.cyan}[flags]${c.r} ${c.blue}[...files or directories]${c.r}\n  Type check a TypeScript project.\n\n  Uses the nearest ${c.b}tsconfig.json${c.r} and reports the same errors as ${c.b}tsc${c.r}, using all CPU cores.\n  Pass files or directories to check only those and their imports.\n  Project ${c.b}references${c.r} are followed, like ${c.b}tsc -b${c.r}, and nothing has to be built first.\n\n${c.b}Flags:${c.r}`,
      );
      flush();
      simpleHelp(PARAMS);
      printTintedTo(
        Destination.Stdout,
        c =>
          `\n      ${c.cyan}--strict${c.r}, ${c.cyan}--target${c.r}${c.d}${c.cyan}=<val>${c.r}, ...  Any compiler option, as for ${c.b}tsc${c.r}. Overrides tsconfig.json\n\n${c.b}Examples:${c.r}\n  ${c.d}Check the current project${c.r}\n  ${c.b}${c.green}bun check${c.r}\n\n  ${c.d}Check one file and everything it imports${c.r}\n  ${c.b}${c.green}bun check${c.r} ${c.blue}src/index.ts${c.r}\n\n  ${c.d}Check another project${c.r}\n  ${c.b}${c.green}bun check${c.r} ${c.cyan}-p${c.r} ${c.blue}packages/server${c.r}\n\n  ${c.d}Try a stricter option without editing tsconfig.json${c.r}\n  ${c.b}${c.green}bun check${c.r} ${c.cyan}--noUncheckedIndexedAccess${c.r}\n\n  ${c.d}Check a file, then run it${c.r}\n  ${c.b}${c.green}bun${c.r} ${c.cyan}--check${c.r} ${c.blue}src/index.ts${c.r}\n\n  ${c.d}Also report the errors bun compile would report${c.r}\n  ${c.b}${c.green}bun check${c.r} ${c.cyan}--aot${c.r} ${c.blue}src/index.ts${c.r}\n\nFull documentation is available at ${c.magenta}https://bun.com/docs/runtime/check${c.r}\n`,
      );
      printNoteAboutScript("check");
      flush();
      return;
    case Tag.FormatCommand:
      //bun.com/docs/format<r>
      printTintedTo(
        Destination.Stdout,
        c =>
          `${c.b}Usage${c.r}: ${c.b}${c.green}bun fmt${c.r} ${c.cyan}[flags]${c.r} ${c.blue}[...files, directories or patterns]${c.r}\n  Format JavaScript, TypeScript, CSS, HTML, JSON, YAML, Markdown and more.\n`,
      );
      printFlags(FMT_CLI_HELP, showAllFlags);
      printTintedTo(
        Destination.Stdout,
        c =>
          `\n${c.b}Examples:${c.r}\n  ${c.b}${c.green}bun fmt${c.r}\n  ${c.b}${c.green}bun fmt${c.r} ${c.blue}src test/a.test.ts${c.r}\n  ${c.b}${c.green}bun fmt${c.r} ${c.cyan}--check${c.r}\n\nFull documentation is available at ${c.magenta}https://bun.com/docs/format${c.r}\n`,
      );
      if (!showAllFlags) {
        printTintedTo(Destination.Stdout, c => `See every flag with ${c.b}${c.green}bun fmt${c.r} ${c.cyan}--help --all${c.r}\n`);
      }
      printNoteAboutScript("fmt");
      flush();
      return;
    case Tag.LintCommand:
      //bun.com/docs/lint<r>
      printTintedTo(
        Destination.Stdout,
        c =>
          `${c.b}Usage${c.r}: ${c.b}${c.green}bun lint${c.r} ${c.cyan}[flags]${c.r} ${c.blue}[...files, directories or patterns]${c.r}\n  Find and fix problems in JavaScript and TypeScript.\n`,
      );
      printFlags(DRIVER_CLI_HELP, showAllFlags);
      printTintedTo(
        Destination.Stdout,
        c =>
          `\n${c.b}Examples:${c.r}\n  ${c.b}${c.green}bun lint${c.r}\n  ${c.b}${c.green}bun lint${c.r} ${c.cyan}--fix${c.r} ${c.blue}src${c.r}\n  ${c.b}${c.green}bun lint${c.r} ${c.cyan}--rule${c.r} ${c.blue}'no-console: error'${c.r}\n\nFull documentation is available at ${c.magenta}https://bun.com/docs/lint${c.r}\n`,
      );
      if (!showAllFlags) {
        printTintedTo(Destination.Stdout, c => `See every flag with ${c.b}${c.green}bun lint${c.r} ${c.cyan}--help --all${c.r}\n`);
      }
      printNoteAboutScript("lint");
      flush();
      return;
    case Tag.DedupeCommand:
      pmPrintHelp(Subcommand.Dedupe);
      return;
    case Tag.PruneCommand:
      pmPrintHelp(Subcommand.Prune);
      return;
    case Tag.InfoCommand:
      pmPrintHelp(Subcommand.Info);
      return;
    case Tag.WhyCommand:
      pmPrintHelp(Subcommand.Why);
      return;
    case Tag.InitCommand:
      printTintedTo(
        Destination.Stdout,
        c =>
          `${c.b}Usage${c.r}: ${c.b}${c.green}bun init${c.r} ${c.cyan}[flags]${c.r} ${c.blue}[<folder>]${c.r}\n  Initialize a Bun project in the current directory.\n  Creates a package.json, tsconfig.json, and bunfig.toml if they don't exist.\n\n${c.b}Flags${c.r}:\n      ${c.cyan}--help${c.r}             Print this menu\n  ${c.cyan}-y, --yes${c.r}              Accept all default options\n  ${c.cyan}-m, --minimal${c.r}          Only initialize type definitions\n  ${c.cyan}-r, --react${c.r}            Initialize a React project\n      ${c.cyan}--react=tailwind${c.r}   Initialize a React project with TailwindCSS\n      ${c.cyan}--react=shadcn${c.r}     Initialize a React project with @shadcn/ui and TailwindCSS\n      ${c.cyan}--use-system-ca${c.r}    Use the system's trusted certificate authorities during installation\n      ${c.cyan}--use-openssl-ca${c.r}   Use OpenSSL's default CA store instead of the bundled one during installation\n      ${c.cyan}--use-bundled-ca${c.r}   Use bundled CA store during installation\n\n${c.b}Examples:${c.r}\n  ${c.b}${c.green}bun init${c.r}\n  ${c.b}${c.green}bun init${c.r} ${c.cyan}--yes${c.r}\n  ${c.b}${c.green}bun init${c.r} ${c.cyan}--react${c.r}\n  ${c.b}${c.green}bun init${c.r} ${c.cyan}--react=tailwind${c.r} ${c.blue}my-app${c.r}\n`,
      );
      flush();
      return;
    case Tag.DiscordCommand:
      printTintedTo(Destination.Stdout, c => `${c.b}Usage${c.r}: ${c.b}${c.green}bun discord${c.r}\n  Open Bun's Discord server.\n`);
      flush();
      return;
    case Tag.InstallCompletionsCommand:
      printTintedTo(Destination.Stdout, c => `${c.b}Usage${c.r}: ${c.b}${c.green}bun completions${c.r}\n`);
      flush();
      return;
    case Tag.PackageManagerCommand:
      pmPrintHelp(Subcommand.Pm);
      return;
    default:
      printWithReason(Reason.Explicit, false);
      return;
  }
}

/** Forward to `bunInstall::PackageManager.CommandLineArguments.printHelp`. */
function pmPrintHelp(subcommand: Subcommand): void {
  CommandLineArguments.printHelp(subcommand);
}

export function printVersionAndExit(): never {
  // The version string is plain ASCII (no `<tag>` markup), so bypass
  // `Output.pretty(format_args!(..))` — that path renders the `Arguments`
  // into a heap `String`, then runs the runtime `<tag>` rewriter into a
  // second `Vec<u8>`, all to print a ~10-byte constant. Write the bytes
  // straight to the buffered stdout writer instead. One `writeAll` (the
  // `\n` is baked into the constant) → one syscall.
  const w = writer();
  failureOf(() => w.writeAll(bytesOf(package_json_version_nl)), ThrownErrorError);
  flush();
  exit(0);
}

export function printRevisionAndExit(): never {
  "use cold";
  // See `printVersionAndExit` — plain bytes, no `<tag>` rewrite needed.
  const w = writer();
  failureOf(() => w.writeAll(bytesOf(package_json_version_with_revision)), ThrownErrorError);
  failureOf(() => w.writeAll(letters("\n")), ThrownErrorError);
  flush();
  exit(0);
}

/**
 * `--check` or `--aot` with `--hot`: nothing runs unchecked, so the process starts again, as under `--watch`.
 * Call it before `set_up_watch_restarts`.
 */
export function watchInsteadOfHotForCheck(ctx: ContextData): void {
  "use inline";
  if (ctx.debug.hotReload === HotReload.Hot) {
    ctx.debug.hotReload = HotReload.Watch;
    setAutoReloadOnCrash(true);
  }
}

/**
 * `--no-clear-screen` and `--watch-kill-signal`, once the watch mode is final. Node reads
 * `--watch-kill-signal` only in watch mode; elsewhere it is accepted and ignored. Matching is
 * case-insensitive (node uppercases).
 *
 * `restarts`: the process can start again on a change, so the kill signal applies. True in watch
 * mode, and for `bun bake`, which starts again when `bake.config.ts` changes.
 */
export function applyWatchModeFlags(ctx: ContextData, restarts: boolean): void {
  if (ctx.debug.noClearScreen && ctx.debug.hotReload !== HotReload.None) {
    let isSet = false;
    const turn = beginOnce(addressOfElement(HAS_NO_CLEAR_SCREEN_CLI_FLAG, 0));
    try {
      if (HAS_NO_CLEAR_SCREEN_CLI_FLAG[0] === null) {
        HAS_NO_CLEAR_SCREEN_CLI_FLAG[0] = true as boolean | null;
        isSet = true;
      }
    } finally {
      endOnce(turn);
    }
  }
  if (!restarts) return;
  const killSignal = ctx.debug.watchKillSignalArg;
  if (killSignal === null) return;
  const upper2 = pinned(mappedBytes(killSignal, upper));
  const sig = signalCodeFromName(upper2.bytes());
  if (sig !== null) {
    ctx.debug.watchKillSignal = sig;
    return;
  }
  printErrorln(`TypeError [ERR_UNKNOWN_SIGNAL]: Unknown signal: ${asUtf8(killSignal)}`);
  flush();
  exit(1);
}
