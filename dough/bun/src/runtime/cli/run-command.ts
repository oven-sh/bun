"use on demand";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, endsWith, endsWithText, isSame, isText, kept, startsWithText } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, orNull, unreachable } from "../../../rust/core.ts";
import { displayed, formatted } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { boxed, defined } from "../../../rust/pointers.ts";
import { absent } from "../../../rust/system.ts";
import { beginOnce, endOnce, makeOnce } from "../../../rust/threads.ts";
import { Vec, mappedList, only, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { Relaxed, addressOfElement, catchUp, ch, letters, storeLatin1, subarray } from "dough";
import { cross_compiled_bytecode } from "../../analytics/index.ts";
import { ImportKind, Source } from "../../ast/index.ts";
import { FromFrom, Loader as LoaderLoader, loaderCanBeRunByBun, loaderIsJavascriptLikeOrJson } from "../../ast/loader.ts";
import { Target } from "../../ast/target.ts";
import { SEP_STR, trim } from "../../bun-alloc/index.ts";
import {
  BUN_INTERNAL_SUPPRESS_CRASH_IN_BUN_RUN,
  NODE_CHANNEL_FD,
  NODE_CHANNEL_SERIALIZATION_MODE,
  NODE_PRESERVE_SYMLINKS_MAIN,
} from "../../bun-core/env-var.ts";
import { ThrownErrorError } from "../../bun-core/error.ts";
import { QuotedFormatter, ThrownParseIntError, escapeControlCharsFmt_BStr, parseInt, quote } from "../../bun-core/fmt.ts";
import { STANDALONE_EXECUTABLE, resultUnwrapOrOom_UnitAllocError, unhandled_error_bun_version_string } from "../../bun-core/global.ts";
import {
  CommandArgvKind,
  Destination,
  command,
  enableAnsiColorsStderr,
  enableAnsiColorsStdout,
  enableColorFor,
  err as outputErr,
  errGeneric,
  fileFrom,
  isStdinTty,
  isStdoutTty,
  printTintedTo,
  printTo,
} from "../../bun-core/output.ts";
import { fileWinsize } from "../../bun-core/progress.ts";
import {
  contains,
  containsAny,
  containsChar,
  eqlAnyComptime,
  hasSuffixComptime,
  immutableConcat,
  immutableIndexOfChar,
  sortAsc,
} from "../../bun-core/string/immutable.ts";
import { encodedSliceFromBytes } from "../../bun-core/string/index.ts";
import {
  type Fd,
  ISDIR,
  type StringPointer,
  fdCwd,
  fdFromNative,
  fdStdin,
  fdStdout,
  getcwd,
  zBoxAsZstr,
  zStrFromSliceWithNul,
  zStrToZbox,
} from "../../bun-core/util.ts";
import { ThrownBundlerErrorError } from "../../bundler/error.ts";
import { defaultLoadersGet, loadersFromTransformOptions } from "../../bundler/options.ts";
import { Transpiler } from "../../bundler/transpiler.ts";
import { loadConfigPath } from "../../bunfig/arguments.ts";
import { ThrownBunfigErrorError } from "../../bunfig/error.ts";
import { simpleHelp } from "../../clap/index.ts";
import { ArrayHashMap, AutoContext, StringArrayHashMap, StringHashMap } from "../../collections/array-hash-map.ts";
import { MultiArrayListHeaderEntry } from "../../collections/index.ts";
import {
  u16TryFromTryFrom,
  u16TryFromWide,
  u32TryFromTryFrom,
  u32TryFromWide,
  usizeTryFromTryFrom,
  usizeTryFromWide,
} from "../../common/answers.ts";
import { OfBytes3 } from "../../common/manuals.ts";
import { dropAsyncHTTP, dropSyncResultSlot, dropTmpfileGenericPathHeapBackendU8StyleFalseFd } from "../../common/members.ts";
import { ThrownNameTooLong } from "../../common/records.ts";
import { SHELLS_TO_SEARCH_TABLE } from "../../common/tables.ts";
import { ownDrop } from "../../common/traits.ts";
import { suppressReporting } from "../../crash-handler/index.ts";
import { orderFromStringOrDie } from "../../dns/index.ts";
import {
  DOT_ENV_BEHAVIOR_LoadAll,
  DOT_ENV_BEHAVIOR_LoadAllWithoutInlining,
  type Loader as DotenvEnvLoaderLoader,
} from "../../dotenv/env-loader.ts";
import { ThrownDotenvErrorError } from "../../dotenv/error.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import { initGlobal } from "../../event-loop/event-loop-timer.ts";
import { Method } from "../../http-types/method.ts";
import { FetchRedirect } from "../../http-types/mime-type.ts";
import {
  AsyncHTTP,
  SyncResultSlot,
  loadEnv,
  preconnect as httpAsyncHttpPreconnect,
  syncResultSlotOnResult,
} from "../../http/async-http.ts";
import { INBOX, InitOpts, isInitialized } from "../../http/httpthread.ts";
import { EXPERIMENTAL_HTTP2_CLIENT_FROM_CLI, EXPERIMENTAL_HTTP3_CLIENT_FROM_CLI, type HTTPClientResult } from "../../http/index.ts";
import { ThrownInstallErrorError } from "../../install/error.ts";
import {
  runCommandBunNodeDir,
  runCommandCreateFakeTemporaryNodeExecutable as installRunCommandCreateFakeTemporaryNodeExecutable,
  runCommandSeedScriptEnv,
  shellFromEnv,
} from "../../install/index.ts";
import { replacePackageManagerRun, stripBinDirs } from "../../install/lifecycle-script-runner.ts";
import {
  IS_MAIN_THREAD_VM,
  InitOptions,
  MainEntryPoint,
  Options as JscVirtualMachineOptions,
  VirtualMachine,
} from "../../jsc/virtual-machine.ts";
import { ImageUrlCollector, Theme, detectKittyGraphics, detectLightBackground, renderToAnsi } from "../../md/ansi-renderer.ts";
import { ParserError, ThrownParserParserError } from "../../md/parser.ts";
import { OPTIONS_TERMINAL, type Options as MdRootOptions, renderWithRenderer } from "../../md/root.ts";
import { type Cow, CowKind } from "../../model/alloc/borrow.ts";
import { alloc, allocSliceCopy, allocSliceCopy2 } from "../../model/alloc/mimalloc-arena.ts";
import { __AssertStr } from "../../model/const-format/pmr.ts";
import { exit, raiseIgnoringPanicHandlerRaw } from "../../model/core.ts";
import { errorWriter, errorWriterBuffered, flush, writer } from "../../model/core/output.ts";
import { fastRandom, getenvZ, newOnce, newOnce2 } from "../../model/core/util.ts";
import { HTTPClientResultCallback } from "../../model/http.ts";
import { wait } from "../../model/http/async-http.ts";
import { init, wakeup } from "../../model/http/http-thread.ts";
import { JSGlobalObjectSetTimeZone } from "../../model/jsc/js-global-object.ts";
import { virtualMachineGet } from "../../model/jsc/virtual-machine.ts";
import type { Stat } from "../../model/libc/unix/linux-like/linux.ts";
import { boot, start as runCommandStart } from "../../model/runtime/cli/run-command.ts";
import { virtualMachineGlobalExit, virtualMachineOnExit } from "../../model/runtime/test-runner.ts";
import { borrow } from "../../model/sys/file.ts";
import { isExecutableFilePath } from "../../model/sys/posix-impl.ts";
import { unboundedQueuePush_BoxAsyncHTTP } from "../../model/threading/unbounded-queue.ts";
import { Tag } from "../../options-types/command-tag.ts";
import { type ContextData, HotReload, MacroOptionsKind, debuggerDefault } from "../../options-types/context.ts";
import { OfflineMode } from "../../options-types/offline-mode.ts";
import { TARGET_Bun } from "../../options-types/schema.ts";
import {
  DELIMITER,
  FileSystem as PathsFileSystem,
  Path,
  ancestors,
  basename as pathsBasename,
  dirname,
  dirnameOrRoot,
  extension,
  isAbsolute,
  withoutTrailingSep,
} from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import type { BackRef } from "../../ptr/index.ts";
import type { DirInfo } from "../../resolver/dir-info.ts";
import { ThrownResolverErrorError, errorName as resolverErrorErrorName } from "../../resolver/error.ts";
import { EntryKind } from "../../resolver/fs.ts";
import {
  FileSystem as ResolverFileSystem,
  RealFS,
  dirnameStoreAppendSlice,
  filenameStoreAppendSlice,
  filenameStoreInstance,
} from "../../resolver/index.ts";
import type { PackageJSON } from "../../resolver/package-json.ts";
import { Resolver } from "../../resolver/resolver.ts";
import type { Result as ResolverResultResult } from "../../resolver/result.ts";
import { failWithBuildError } from "../../bun.js.ts";
import { markRestart } from "../bake/config/plugins.ts";
import { RUN_PARAMS } from "./arguments.ts";
import { EntryPoint, checkBefore, checkProjectBefore } from "./check-command.ts";
import { applyWatchModeFlags, getcwdOrExeDir, watchInsteadOfHotForCheck } from "./index.ts";
import {
  NonFileTargetKind,
  decodeRequestedCrashReport,
  graph,
  isRequested,
  readNoEnvironmentFileAgain,
  reject,
  start as cliRunCompiledStart,
} from "./run-compiled.ts";
import { noteFileOrExecutable, notePackageScript } from "./script-or-command.ts";
import { ShellCompletions } from "./shell-completions.ts";
import { refuseCodeTheCompilerDidNotSee, rejectUnusableBunfigSettings } from "./startup-options.ts";
import {
  ErrorKind,
  type RuntimeErrorError,
  ThrownRuntimeErrorError,
  errorErrNameName,
  errorFromBunfigErrorError,
  errorFromInstallErrorError,
  errorFromResolverErrorError,
  errorName as runtimeErrorErrorName,
  viaBundlerError,
  viaJscError,
  viaResolverError,
  viaSysError,
} from "../error.ts";
import { loaderForPath } from "../jsc-hooks.ts";
import { interpreterInitAndRunFromFile, interpreterInitAndRunFromSource } from "../shell/interpreter.ts";
import { escape8bit, needsEscapeUtf8AsciiLatin1 } from "../../shell-parser/parse.ts";
import { print } from "../../sourcemap/index.ts";
import { ThrownSpawnErrorError, errorName as spawnErrorErrorName } from "../../spawn/error.ts";
import {
  Options as ProcessOptions,
  type Result as ProcessResult,
  StatusKind,
  SyncStdioKind,
  spawn,
  statusSignal,
} from "../../spawn/process.ts";
import type { StandaloneModuleGraph } from "../../standalone-graph/compiled-program.ts";
import {
  FLAGS_CROSS_COMPILED_BYTECODE,
  FLAGS_DISABLE_AUTOLOAD_BUNFIG,
  applyStandaloneRuntimeFlags,
} from "../../standalone-graph/standalone-module-graph.ts";
import { type SysErrorError, ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { CREAT, CloseOnDrop, EXCL, NOFOLLOW, O_CLOEXEC, RDONLY, Tmpfile, WRONLY, getcwdZ, open, stat as sysStat } from "../../sys/index.ts";
import { SIGNAL_CODE_SIGINT, signalCodeFmt } from "../../sys/signal-code.ts";
import { mutexGuardDrop } from "../../threading/mutex.ts";
import { runRemovableBody2 } from "../../trim/removable-features/index.ts";
import { URL } from "../../url/index.ts";
import { which } from "../../which/index.ts";

import FILE_EVAL_NODE_REPL_TS from "../../text/eval/node-repl.ts.txt" with { type: "text" };

const HARDCODED_POPULAR_ONES_TABLE: Lasting<Bytes[]> = [
  zStrFromSliceWithNul(letters("/bin/bash\u0000")),
  zStrFromSliceWithNul(letters("/usr/bin/bash\u0000")),
  zStrFromSliceWithNul(letters("/usr/local/bin/bash\u0000")),
  zStrFromSliceWithNul(letters("/bin/sh\u0000")),
  zStrFromSliceWithNul(letters("/usr/bin/sh\u0000")),
  zStrFromSliceWithNul(letters("/usr/bin/zsh\u0000")),
  zStrFromSliceWithNul(letters("/usr/local/bin/zsh\u0000")),
  zStrFromSliceWithNul(letters("/system/bin/sh\u0000")),
];

const RUN_BINARY_WITHOUT_BUNX_PATH_TABLE: Lasting<Bytes[]> = [letters("install"), letters("kill"), letters("link")];

const NPM_ARGS_PACKAGE_NAME: Bytes = bytesOf("npm_package_name");

const NPM_ARGS_PACKAGE_VERSION: Bytes = bytesOf("npm_package_version");

/**
 * Runtime knobs `Command.start` passes through to select the per-tag exec
 * behavior.
 */
export class ExecCfg implements Value {
  constructor(
    readonly binDirsOnly: boolean,
    readonly logErrors: boolean,
    readonly allowFastRunForExtensions: boolean,
  ) {}
}

/**
 * Per-caller knobs for `RunCommand.configure_env_for_run` and
 * `RunCommand.configure_env_for_run_without_linker`.
 */
export class ConfigureEnvOptions implements Value {
  constructor(
    /**
     * Report a current directory that cannot be read on stderr. When `false`
     * it is only returned, as `Error.CouldntReadCurrentDirectory`.
     */
    readonly logErrors: boolean,
    /**
     * Keep the current directory's fd open on the returned `DirInfo` (only
     * that one: the resolver's `storeFd` is turned back off right after),
     * for callers that go on to read files through it, like `bunx` resolving
     * a package's `bin`.
     */
    readonly storeRootFd: boolean,
  ) {}
}

/** What `RunCommand.boot_main` starts the VM with. */
export const enum BootMainKind {
  /** The file at `path`. An `.html` file is served by `src/js/internal/html.ts`. */
  File,
  /**
   * `bun bake`: `src/js/internal/bake.ts` serves the app in the working directory. There is no
   * entry module.
   */
  Bake,
}
export type BootMain =
  { readonly kind: BootMainKind.File; readonly path: Bytes; readonly loader: LoaderLoader | null } | { readonly kind: BootMainKind.Bake };

const BASENAME_OR_BUN_CONCAT_STR_1: string = "/bun-node/node";

/** `bun run --help` body. */
export function runCommandPrintHelp(packageJson: Pinned<PackageJSON> | null): void {
  printTintedTo(Destination.Stdout, c => `${c.b}Usage${c.r}: ${c.b}${c.green}bun run${c.r} ${c.cyan}[flags]${c.r} <file or script>\n\n`);
  printTintedTo(Destination.Stdout, c => `${c.b}Flags:${c.r}`);
  // templates are passed as *string literals* so the
  // `prettyFmt!` proc-macro rewrites the `<tag>` color markup at compile
  // time. Routing them through a `const &str` + `{}` prints the raw
  // `<b>`/`<r>` tags verbatim.
  simpleHelp(RUN_PARAMS);
  printTintedTo(
    Destination.Stdout,
    c =>
      `\n\n${c.b}Examples:${c.r}\n  ${c.d}Run a JavaScript or TypeScript file${c.r}\n  ${c.b}${c.green}bun run${c.r} ${c.blue}./index.js${c.r}\n  ${c.b}${c.green}bun run${c.r} ${c.blue}./index.tsx${c.r}\n\n  ${c.d}Run a package.json script${c.r}\n  ${c.b}${c.green}bun run${c.r} ${c.blue}dev${c.r}\n  ${c.b}${c.green}bun run${c.r} ${c.blue}lint${c.r}\n\nFull documentation is available at ${c.magenta}https://bun.com/docs/cli/run${c.r}\n`,
  );
  //bun.com/docs/cli/run<r>
  if (packageJson !== null) {
    const scripts = packageJson.scripts;
    if (scripts !== null) {
      let displayName = packageJson.name;
      if (displayName.length === 0) displayName = pathsBasename(packageJson.source.path.getName().dir);
      if (scripts.inner.count() > 0) {
        const p = scripts.inner.count();
        printTintedTo(Destination.Stdout, c => `\n${c.b}package.json scripts (${p} found):${c.r}`);
        const all = scripts.inner.getKeys();
        const values = scripts.inner.getValues<Bytes, Vec<Bytes>, Bytes>();
        const count = Math.min(all.length, values.length);
        for (let i = 0; i < count; i++) {
          const key = all[i];
          const text = values[i];
          printTo(Destination.Stdout, `\n`);
          const p02 = key;
          printTintedTo(
            Destination.Stdout,
            c => `  ${c.d}$${c.r} bun run${c.r} ${c.blue}${formatted(f => escapeControlCharsFmt_BStr(p02, f))}${c.r}\n`,
          );
          const p03 = text;
          printTintedTo(Destination.Stdout, c => `  ${c.d}  ${formatted(f => escapeControlCharsFmt_BStr(p03, f))}${c.r}\n`);
        }
        printTo(Destination.Stdout, `\n`);
      } else if (enableColorFor(Destination.Stdout)) {
        printTo(Destination.Stdout, `\n\u001b[0m\u001b[33mNo "scripts" found in package.json.\u001b[0m\n`);
      } else {
        printTo(Destination.Stdout, `\nNo "scripts" found in package.json.\n`);
      }
    } else if (enableColorFor(Destination.Stdout)) {
      printTo(Destination.Stdout, `\n\u001b[0m\u001b[33mNo "scripts" found in package.json.\u001b[0m\n`);
    } else {
      printTo(Destination.Stdout, `\nNo "scripts" found in package.json.\n`);
    }
  }
  flush();
}

const RUN_COMMAND_SHELLS_TO_SEARCH: Lasting<Bytes[]> = SHELLS_TO_SEARCH_TABLE;

/** Locates a POSIX shell on `$PATH`, falling back to a hardcoded list. */
function runCommandFindShellImpl(path: Bytes, cwd: Bytes): Bytes | null {
  for (const shell of RUN_COMMAND_SHELLS_TO_SEARCH) {
    const found = which(path, cwd, shell);
    if (found !== null) return zStrToZbox(found.asSlice());
  }
  let zStr: Bytes | null = null;
  for (const item of HARDCODED_POPULAR_ONES) {
    if (isExecutableFilePath(item)) {
      zStr = item;
      break;
    }
  }
  return zStr !== null ? zStrToZbox(zStr) : null;
}

const HARDCODED_POPULAR_ONES: Lasting<Bytes[]> = HARDCODED_POPULAR_ONES_TABLE;

/** Find the "best" shell to use. Cached to only run once. */
export function runCommandFindShell(path: Bytes, cwd: Bytes): Bytes | null {
  if (SHELL[0] === undefined) {
    const turn = beginOnce(addressOfElement(SHELL, 0));
    try {
      if (SHELL[0] === undefined) {
        SHELL[0] = undefined as Bytes | null | undefined;
        const path2 = pinned(stripBinDirs(path));
        SHELL[0] = runCommandFindShellImpl(path2.bytes(), cwd);
      }
    } finally {
      endOnce(turn);
    }
  }
  catchUp();
  const zBox = defined(SHELL[0]);
  return zBox !== null ? zBoxAsZstr(zBox) : null;
}

const SHELL: Lasting<(Bytes | null | undefined)[]> = only<Bytes | null | undefined>(newOnce2<Bytes | null>());

export function runCommandReplacePackageManagerRun(copyScript: Pinned<Buf>, script: Bytes): void {
  "use inline";
  const result = replacePackageManagerRun(copyScript, script);
  let e: ThrownInstallErrorError;
  if (result instanceof ThrownInstallErrorError) {
    e = result;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
  }
}

/**
 * Spawns the script body via the bun-shell or system shell and exits on
 * non-zero.
 *
 * `passthrough` is `&[Box<[u8]>]` to match `ctx.passthrough` directly.
 */
export function runCommandRunPackageScriptForeground(
  ctx: ContextData,
  originalScript: Bytes,
  name: Bytes,
  cwd: Bytes,
  env: Pinned<DotenvEnvLoaderLoader>,
  passthrough: Lasting<Bytes[]>,
  silent: boolean,
  useSystemShell: boolean,
): void {
  "use inline";
  runCommandRunPackageScriptForegroundWithShellPath(ctx, originalScript, name, cwd, env, passthrough, silent, useSystemShell, null);
}

/**
 * Like `run_package_script_foreground`, but puts the `node_modules/.bin` of `cwd` and
 * of its parents at the front of `PATH` while the script runs.
 */
export function runCommandRunLifecycleScriptForeground(
  ctx: ContextData,
  script: Bytes,
  name: Bytes,
  cwd: Bytes,
  env: Pinned<DotenvEnvLoaderLoader>,
  silent: boolean,
): void {
  const originalPath = pinned(new Buf());
  const path = pinned(runCommandPathForRun(env, NOTHING, originalPath, cwd, ctx.debug.runInBun));
  env.map.put(letters("PATH"), path.bytes());
  const useSystemShell = ctx.debug.useSystemShell;
  const result = failureOf(
    () => runCommandRunPackageScriptForegroundWithShellPath(ctx, script, name, cwd, env, [], silent, useSystemShell, originalPath.bytes()),
    ThrownRuntimeErrorError,
  );
  env.map.put(letters("PATH"), originalPath.bytes());
  if (result instanceof ThrownRuntimeErrorError) throw result;
}

/**
 * Like `run_package_script_foreground`, but resolves the shell
 * interpreter from `shellPath` instead of the loader's `PATH`.
 */
function runCommandRunPackageScriptForegroundWithShellPath(
  ctx: ContextData,
  originalScript: Bytes,
  name: Bytes,
  cwd: Bytes,
  env: Pinned<DotenvEnvLoaderLoader>,
  passthrough: Lasting<Bytes[]>,
  silent: boolean,
  useSystemShell: boolean,
  shellPath: Bytes | null,
): void {
  const shellSearchPath = shellPath ?? env.get(letters("PATH")) ?? NOTHING;
  const shellBin = runCommandFindShell(shellSearchPath, cwd);
  if (shellBin === null) throw new ThrownRuntimeErrorError({ kind: ErrorKind.MissingShell });
  env.map.put(letters("npm_lifecycle_event"), name);
  env.map.put(letters("npm_lifecycle_script"), originalScript);
  notePackageScript(env, name, cwd);
  let copyScriptCapacity: usize = originalScript.length;
  for (const part of passthrough) copyScriptCapacity += 1 + part.length;
  const copyScript = pinned(new Buf(copyScriptCapacity));
  // We're going to do this slowly.
  // Find exact matches of yarn, pnpm, npm
  runCommandReplacePackageManagerRun(copyScript, originalScript);
  for (const part of passthrough) {
    copyScript.push(ch(" "));
    if (needsEscapeUtf8AsciiLatin1(part)) {
      escape8bit(part, copyScript);
      resultUnwrapOrOom_UnitAllocError(true);
      continue;
    }
    copyScript.add(part);
  }
  if (!silent) {
    command({ kind: CommandArgvKind.Single, value: copyScript.bytes() });
    flush();
  }
  if (!useSystemShell) {
    const mini = initGlobal(env);
    const result = caught(() => interpreterInitAndRunFromSource(ctx, mini, name, copyScript.bytes(), cwd), ThrownRuntimeErrorError);
    if (result instanceof ThrownRuntimeErrorError) {
      const err = result.error;
      if (!silent) {
        const all = runtimeErrorErrorName(err);
        const p = name;
        printTintedTo(
          Destination.Stderr,
          c => `${c.r}${c.red}error${c.r}: Failed to run script ${c.b}${asUtf8(p)}${c.r}: ${c.b}${all}${c.r}\n`,
        );
      }
      exit(1);
    }
    const c = result as u16;
    const code = c;
    if (code > 0) {
      if (code !== 2 && !silent) {
        const p = name;
        printTintedTo(
          Destination.Stderr,
          c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} script ${c.b}"${asUtf8(p)}"${c.r} exited with code ${code}${c.r}\n`,
        );
        flush();
      }
      exit(code);
    }
    return;
  }
  const buffer = pinned(Buf.of(shellBin));
  const buffer2 = pinned(Buf.of(letters("-c")));
  const copyScriptBuffer = pinned(copyScript.clone());
  const argv = pinned(vecOf([buffer.bytes(), buffer2.bytes(), copyScriptBuffer.bytes()]));
  const s = NODE_CHANNEL_FD.get();
  let ipcFd: Fd | null;
  if (s !== null) {
    const result: u32 | null = orNull(() => parseInt<u32>(s, 10, u32TryFromTryFrom, u32TryFromWide), ThrownParseIntError);
    ipcFd = result !== null ? (result <= 0x7fffffff ? fdFromNative(result) : null) : null;
  } else {
    ipcFd = null;
  }
  // TODO: implement on Windows
  // `Loader.loadProcess` drops these, but a package script inherits `ipcFd` and needs them.
  if (ipcFd !== null) {
    const fdS = NODE_CHANNEL_FD.get();
    if (fdS !== null) env.map.put(letters("NODE_CHANNEL_FD"), fdS);
    const mode = NODE_CHANNEL_SERIALIZATION_MODE.get();
    if (mode !== null) env.map.put(letters("NODE_CHANNEL_SERIALIZATION_MODE"), mode);
  }
  // TODO: remember to free this when we add --filter or --concurrent
  // in the meantime we don't need to free it.
  const envp = env.map.toEnvp();
  let result: Pinned<ProcessResult> | ThrownSysErrorError | ThrownSpawnErrorError;
  try {
    const buffer = pinned(Buf.of(cwd));
    result = spawn(
      new ProcessOptions(
        /* stdin */ { kind: SyncStdioKind.Inherit },
        /* stdout */ { kind: SyncStdioKind.Inherit },
        /* stderr */ { kind: SyncStdioKind.Inherit },
        ipcFd,
        /* cwd */ buffer.bytes(),
        /* detached */ false,
        argv.moved(),
        envp.asList(),
        /* argv0 */ shellBin,
      ),
    );
  } catch (e) {
    if (!(e instanceof ThrownSpawnErrorError)) throw e;
    result = e;
  }
  if (result instanceof ThrownSpawnErrorError) {
    const err = result.error;
    if (!silent) {
      const all = spawnErrorErrorName(err);
      const p = name;
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}: Failed to run script ${c.b}${asUtf8(p)}${c.r}: ${c.b}${all}${c.r}\n`,
      );
    }
    flush();
    return;
  }
  if (result instanceof ThrownSysErrorError) {
    const err = result.error;
    if (!silent) {
      const p = name;
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}: Failed to run script ${c.b}${asUtf8(p)}${c.r}:\n${displayed(err)}\n`,
      );
    }
    flush();
    return;
  }
  if (!!(result instanceof ThrownSysErrorError)) unreachable();
  const pinned2 = result as Pinned<ProcessResult>;
  const status = pinned2.status;
  switch (status.kind) {
    case StatusKind.Exited: {
      const exitCode = status.value;
      const signal = statusSignal(pinned2.status);
      if (signal !== null) {
        if (signal !== SIGNAL_CODE_SIGINT && !silent) {
          const p = signalCodeFmt(signal, enableAnsiColorsStderr());
          const p2 = name;
          printTintedTo(
            Destination.Stderr,
            c =>
              `${c.r}${c.red}error${c.r}${c.d}:${c.r} script ${c.b}"${asUtf8(p2)}"${c.r} was terminated by signal ${displayed(p)}${c.r}\n`,
          );
          flush();
          if (BUN_INTERNAL_SUPPRESS_CRASH_IN_BUN_RUN.get() === true) suppressReporting();
          raiseIgnoringPanicHandlerRaw(signal);
        }
      }
      // cmd.exe exits 0 after abandoning a line whose command was Ctrl+C'd.
      if (exitCode.code !== 0) {
        if ((exitCode.code as u8) !== 2 && !silent) {
          const p = name;
          const exitCodeP = exitCode.code as u8;
          printTintedTo(
            Destination.Stderr,
            c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} script ${c.b}"${asUtf8(p)}"${c.r} exited with code ${exitCodeP}${c.r}\n`,
          );
          flush();
        }
        exit(exitCode.code);
      }
      break;
    }
    case StatusKind.Signaled: {
      const rawSignal = status.value;
      if (rawSignal !== SIGNAL_CODE_SIGINT && !silent) {
        const p = signalCodeFmt(rawSignal, enableAnsiColorsStderr());
        const p2 = name;
        printTintedTo(
          Destination.Stderr,
          c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} script ${c.b}"${asUtf8(p2)}"${c.r} was terminated by signal ${displayed(p)}${c.r}\n`,
        );
        flush();
      }
      if (BUN_INTERNAL_SUPPRESS_CRASH_IN_BUN_RUN.get() === true) suppressReporting();
      raiseIgnoringPanicHandlerRaw(rawSignal);
    }
    case StatusKind.Err: {
      const err = status.value;
      if (!silent) {
        const p = name;
        printTintedTo(
          Destination.Stderr,
          c => `${c.r}${c.red}error${c.r}: Failed to run script ${c.b}${asUtf8(p)}${c.r}:\n${displayed(err)}\n`,
        );
      }
      flush();
      return;
    }
  }
}

/**
 * Puts a `Transpiler` in `thisTranspiler`, primes its resolver/env, reads the
 * top-level `DirInfo`, configures the bundler linker / JSX runtime, and
 * seeds the `npm_*` env vars.
 *
 * Returns the initialized `Transpiler` and a `DirInfo` borrowed from the
 * resolver's directory cache (process-lifetime).
 *
 * Hot-path note: the common `bun run <package.json script>` case never
 * transpiles anything through this `Transpiler` (it shells out / boots a
 * fresh VM with its own transpiler), so it should call
 * `configure_env_for_run_without_linker` instead — that skips the
 * `configureLinker()` + `loadTsconfigJson` work, which is the single
 * largest block of bundler/linker code otherwise faulted in by `bun run`.
 */
export function runCommandConfigureEnvForRun(
  ctx: ContextData,
  thisTranspiler: Ref<Transpiler | null>,
  env: Pinned<DotenvEnvLoaderLoader> | null | undefined,
  opts: ConfigureEnvOptions,
): [Transpiler, BackRef<Pinned<DirInfo>, Pinned<DirInfo>>] {
  return runCommandConfigureEnvForRunImpl(ctx, thisTranspiler, env, opts, true);
}

/**
 * Like `configure_env_for_run` but does **not** construct the
 * bundler linker or enable `loadTsconfigJson` — for callers that only
 * use the returned `Transpiler` for module resolution / env / `$PATH`
 * lookup (the `bun run <script>` dispatch path), never for transpiling.
 */
function runCommandConfigureEnvForRunWithoutLinker(
  ctx: ContextData,
  thisTranspiler: Ref<Transpiler | null>,
  env: Pinned<DotenvEnvLoaderLoader> | null | undefined,
  opts: ConfigureEnvOptions,
): [Transpiler, BackRef<Pinned<DirInfo>, Pinned<DirInfo>>] {
  return runCommandConfigureEnvForRunImpl(ctx, thisTranspiler, env, opts, false);
}

/**
 * `configureLinker()` + `loadTsconfigJson` setup, factored into a
 * `#[cold]` callee so the bundler-linker/JSX-runtime code it pulls in does
 * not share `.text` pages with the hot `bun run <script>` dispatch path.
 */
function runCommandConfigureRunTranspilerLinker(thisTranspiler: Transpiler): void {
  "use cold";
  thisTranspiler.resolver.opts.loadTsconfigJson = true;
  thisTranspiler.options.loadTsconfigJson = true;
  thisTranspiler.configureLinker();
}

function runCommandConfigureEnvForRunImpl(
  ctx: ContextData,
  thisTranspiler: Ref<Transpiler | null>,
  env: Pinned<DotenvEnvLoaderLoader> | null | undefined,
  opts: ConfigureEnvOptions,
  withLinker: boolean,
): [Transpiler, BackRef<Pinned<DirInfo>, Pinned<DirInfo>>] {
  const args = pinned(ctx.args.clone());
  const envIsNone = env === undefined;
  // Process-lifetime arena singleton for the runner's transpiler;
  // threads an `&'static Arena` per PORTING.md §AST crates.
  thisTranspiler.value = viaBundlerError(() => Transpiler.init(ctx.log, args, env));
  const thisTranspiler2 = thisTranspiler.value!;
  thisTranspiler2.options.env.behavior = DOT_ENV_BEHAVIOR_LoadAll;
  const envLoader = thisTranspiler2.env!;
  envLoader.quiet = true;
  thisTranspiler2.options.env.prefix = NOTHING;
  thisTranspiler2.resolver.careAboutBinFolder = true;
  thisTranspiler2.resolver.careAboutScripts = true;
  thisTranspiler2.resolver.storeFd = opts.storeRootFd;
  // The VM inherits this dir cache; only an auto-installing resolver records version ranges.
  thisTranspiler2.options.globalCache = ctx.debug.globalCache;
  thisTranspiler2.resolver.opts.globalCache = ctx.debug.globalCache;
  // Bundler-linker + JSX-runtime config: only callers that actually
  // transpile through this `Transpiler` need it. `configureLinker`'s
  // auto-JSX step reads the cwd `DirInfo` (and, with `loadTsconfigJson`
  // on, its `tsconfig.json`) — keep it ahead of the `readDirInfo` below
  // so that read populates/uses the same cache entry.
  if (withLinker) runCommandConfigureRunTranspilerLinker(thisTranspiler2);
  const topLevelDir = ResolverFileSystem.get().topLevelDir();
  const result = caught(() => thisTranspiler2.resolver.readDirInfo(topLevelDir), ThrownResolverErrorError);
  if (result instanceof ThrownResolverErrorError) {
    const err = result.error;
    if (!opts.logErrors) throw new ThrownRuntimeErrorError({ kind: ErrorKind.CouldntReadCurrentDirectory });
    ctx.getLog().print(errorWriter());
    const p = new QuotedFormatter(topLevelDir);
    const all = resolverErrorErrorName(err);
    printTintedTo(
      Destination.Stderr,
      c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} could not read the directory ${displayed(p)}: ${c.b}${all}${c.r}\n`,
    );
    flush();
    throw new ThrownRuntimeErrorError(errorFromResolverErrorError(err));
  }
  if (result === null) {
    ctx.getLog().print(errorWriter());
    printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} could not read the current directory\n`);
    flush();
    throw new ThrownRuntimeErrorError({ kind: ErrorKind.CouldntReadCurrentDirectory });
  }
  if (result === null) unreachable();
  const info = result as BackRef<Pinned<DirInfo>, Pinned<DirInfo>>;
  thisTranspiler2.resolver.storeFd = false;
  if (envIsNone) {
    const envLoader = thisTranspiler2.env!;
    envLoader.loadProcess();
    const nodeEnv = envLoader.get(letters("NODE_ENV"));
    if (nodeEnv !== null) {
      if (isText(nodeEnv, "production")) thisTranspiler2.options.production = true;
    }
    // Always skip default .env files for package.json script runner
    // (the script's own bun instance loads .env)
    failureOf(() => thisTranspiler2.runEnvLoader(true), ThrownBundlerErrorError);
  }
  // Re-derive after `runEnvLoader` — that call creates its own
  // `envMut()` borrow, which under Stacked Borrows invalidates any
  // `&mut Loader` derived before it. Take a fresh borrow here for the
  // remaining env-var seeding.
  const envLoader2 = thisTranspiler2.env!;
  // This and `npm_package_*` describe this run, over whatever an outer `bun run` exported.
  envLoader2.map.put(letters("npm_config_local_prefix"), topLevelDir);
  runCommandSeedScriptEnv(envLoader2);
  const packageJson = info.get<Pinned<DirInfo>>().enclosingPackageJson;
  if (packageJson !== null) {
    if (packageJson.name.length !== 0) envLoader2.map.put(NPM_ARGS_PACKAGE_NAME, packageJson.name);
    envLoader2.map.put(letters("npm_package_json"), packageJson.source.path.text);
    if (packageJson.version.length !== 0) envLoader2.map.put(NPM_ARGS_PACKAGE_VERSION, packageJson.version);
    const config = packageJson.config;
    if (config !== null) {
      envLoader2.map.ensureUnusedCapacity(config.inner.count());
      const all = config.inner.getKeys();
      const values = config.inner.getValues<Bytes, Vec<Bytes>, Bytes>();
      const count = Math.min(all.length, values.length);
      for (let i = 0; i < count; i++) {
        const k = all[i];
        const v = values[i];
        const key = immutableConcat([letters("npm_package_config_"), k]);
        envLoader2.map.putAssumeCapacity(key, v);
      }
    }
  }
  return [thisTranspiler2, info];
}

/**
 * Best-effort default-loader lookup by file extension. Thin forwarder to
 * `DEFAULT_LOADERS` (the *file-extension*→Loader map
 * — NOT `Loader.NAMES`, which is the *loader-name*
 * table and has different membership, e.g. `.sh` is unconditional there
 * but Windows-only in `DEFAULT_LOADERS`). Single source of truth.
 */
export function runCommandDefaultLoaderFor(target: Bytes): LoaderLoader | null {
  "use inline";
  return defaultLoadersGet(extension(target));
}

/**
 * `--check`: whether the main module at `path` and what it imports have no type errors.
 * `loader`: that of `boot`. `arguments`: those of the program.
 */
export function runCommandCheckMain(
  ctx: ContextData,
  path: Bytes,
  loader: LoaderLoader | null,
  arguments_: Lasting<Bytes[]>,
  beforeRead: ((a: Bytes) => void) | null,
): boolean {
  "use tool";
  // `[eval]`, `[stdin]`
  const main = new EntryPoint(
    path,
    runCommandLoaderOfMain(ctx, path, loader),
    ctx.runtimeOptions.eval_.script.length !== 0 ? ctx.runtimeOptions.eval_.script : null,
  );
  // src/js/internal/html.ts serves every argument that is a page.
  const isPage = (path: Bytes): boolean => endsWithText(path, ".html");
  const entryPoints = pinned(new Vec<EntryPoint>());
  for (const item of [main] as const) entryPoints.push(item);
  for (const item of arguments_) {
    if (!isPage(item)) continue;
    if (!isPage(path)) continue;
    entryPoints.push(EntryPoint.file(item));
  }
  return checkBefore(entryPoints.all(), beforeRead);
}

/** What the module loader loads the main module at `path` with, where `boot` is given `loader`. */
function runCommandLoaderOfMain(ctx: ContextData, path: Bytes, loader: LoaderLoader | null): LoaderLoader {
  const byName = (): LoaderLoader | null => {
    const loaders = pinned(loadersFromTransformOptions(ctx.args.loaders, Target.Bun));
    return loaderForPath(Path.init(path), loaders);
  };
  const isInMemory = ctx.runtimeOptions.eval_.script.length !== 0;
  const loader2 = !isInMemory ? (loader ?? byName()) : undefined;
  const named = loader2 !== undefined ? loader2 : null;
  // `[eval]`, `[stdin]`, and a name that says nothing.
  return named ?? LoaderLoader.Tsx;
}

/**
 * Shared ctx→transpiler/resolver option projection used by `boot` and
 * `bootStandalone`.
 */
function runCommandWireTranspilerFromCtx(b: Transpiler, ctx: ContextData): void {
  // `BundleOptions.install` is a raw `NonNull` backref into
  // the CLI's `Box<BunInstall>` (process-lifetime).
  // `as_deref` yields `&BunInstall`, which
  // `NonNull.from` converts without the lifetime tie.
  const installPtr = ctx.install;
  b.options.install = installPtr;
  b.resolver.opts.install = installPtr;
  b.resolver.opts.globalCache = ctx.debug.globalCache;
  const offline = ctx.debug.offlineModeSetting ?? OfflineMode.Online;
  b.resolver.opts.installPreference = offline;
  b.options.globalCache = ctx.debug.globalCache;
  b.options.installPreference = offline;
  b.resolver.envLoader = b.env;
  if (ctx.runtimeOptions.eval_.readsConfiguration) b.resolver.opts.packagesRequireLikeNode();
  b.options.minifyIdentifiers = ctx.bundlerOptions.minifyIdentifiers;
  b.options.minifyWhitespace = ctx.bundlerOptions.minifyWhitespace;
  b.options.ignoreDceAnnotations = ctx.bundlerOptions.ignoreDceAnnotations;
  // resolver's forward-decl `BundleOptions` does not project
  // `minify_*` (resolver never reads them).
  const macros = ctx.debug.macros;
  switch (macros.kind) {
    case MacroOptionsKind.Disable:
      b.options.noMacros = true;
      return;
    case MacroOptionsKind.Map: {
      const macros2 = macros.value;
      // `ContextData.MacroMap` and
      // `BundleOptions.macroRemap` are both
      // `ArrayHashMap<Box<[u8]>, ArrayHashMap<Box<[u8]>, Box<[u8]>>>`
      // but with different hasher contexts (`Auto` vs
      // `BoxedSliceContext`), so re-seat by iterating instead of move.
      // Cold path (only hit when bunfig declares `[macros]`).
      const all = macros2.keys.all();
      const arrayHashMaps = macros2.values.all();
      const count = Math.min(all.length, arrayHashMaps.length);
      for (let i = 0; i < count; i++) {
        const k = all[i];
        const v = arrayHashMaps[i];
        const inner = pinned(StringArrayHashMap.default2<Bytes>());
        const bytess = v.keys.all();
        const bytess2 = v.values.all();
        const count2 = Math.min(bytess.length, bytess2.length);
        for (let i2 = 0; i2 < count2; i2++) {
          const ik = bytess[i2];
          const iv = bytess2[i2];
          inner.put(ik, kept(iv));
          resultUnwrapOrOom_UnitAllocError(true);
        }
        b.options.macroRemap.put(k, inner);
        resultUnwrapOrOom_UnitAllocError(true);
      }
      return;
    }
    case MacroOptionsKind.Unspecified:
      return;
  }
}

/**
 * Kick off TCP preconnects for
 * `--preconnect <url>` before the entry module loads.
 */
function runCommandDoPreconnect(preconnect: Lasting<Bytes[]>): void {
  if (preconnect.length === 0) return;
  runRemovableBody2(
    () => {
      // `--fetch-preconnect` is refused at start where `--trim` removed `fetch`.
      init(InitOpts.default());
      for (const urlStr of preconnect) {
        const url = pinned(URL.parse(urlStr));
        if (!url.isHttp() && !url.isHttps()) {
          const p = quote(urlStr);
          printTintedTo(
            Destination.Stderr,
            c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} preconnect URL must be HTTP or HTTPS: ${displayed(p)}\n`,
          );
          exit(1);
        }
        if (url.hostname.length === 0) {
          const p = quote(urlStr);
          printTintedTo(
            Destination.Stderr,
            c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} preconnect URL must have a hostname: ${displayed(p)}\n`,
          );
          exit(1);
        }
        if (!url.hasValidPort()) {
          const p = quote(urlStr);
          printTintedTo(
            Destination.Stderr,
            c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} preconnect URL must have a valid port: ${displayed(p)}\n`,
          );
          exit(1);
        }
        // A request to an origin the environment proxies never dials it.
        if (virtualMachineGet().envLoader().getHttpProxyFor(url) !== null) continue;
        httpAsyncHttpPreconnect({ kind: CowKind.Borrowed, value: urlStr }, null);
      }
    },
    () => {
      absent("bun_removable_features::state::abort_for_removed_feature");
    },
    265,
  );
}

/**
 * Run a `.sh`
 * entry point through the bun-shell on a `MiniEventLoop` without ever
 * initializing JSC.
 */
function runCommandBootBunShell(ctx: ContextData, entryPath: Bytes): u16 {
  "use cold";
  // Dummy transpiler so we can load .env.
  const args = pinned(ctx.args.clone());
  args.target = TARGET_Bun;
  const bundle = viaBundlerError(() => Transpiler.init(ctx.log, args, undefined));
  viaBundlerError(() => bundle.runEnvLoader(bundle.options.env.disableDefaultEnvFiles));
  const mini = initGlobal(bundle.env!);
  // `initAndRunFromFile`: read source then hand off to the interpreter.
  const src: Pinned<Buf> = viaSysError(() => File.readFromFd(fdCwd(), entryPath));
  return interpreterInitAndRunFromFile(ctx, mini, entryPath, src.bytes());
}

export function runCommandBootMain(ctx: ContextData, main: BootMain): void {
  if (!ctx.debug.loadedBunfig) {
    const result = loadConfigPath(Tag.RunCommand, true, zStrFromSliceWithNul(letters("bunfig.toml\u0000")), ctx);
    let e: ThrownBunfigErrorError;
    if (result instanceof ThrownBunfigErrorError) {
      e = result;
      throw new ThrownRuntimeErrorError(errorFromBunfigErrorError(e.error));
    }
  }
  // The shell does not need to initialize JSC (saves 1-3ms).
  if (main.kind === BootMainKind.File) {
    const entryPath = main.path;
    if (hasSuffixComptime(entryPath, letters(".sh"))) {
      reject(ctx, { kind: NonFileTargetKind.ShellScript, value: entryPath });
      // It has no entry point to start from, like a script of a package.json.
      if (ctx.runtimeOptions.check_ && !checkProjectBefore(null)) exit(1);
      const exitCode = runCommandBootBunShell(ctx, entryPath);
      exit(exitCode);
    }
  }
  // The code of the REPL is not the user's.
  const isChecked = (ctx.runtimeOptions.check_ as boolean) && ctx.runtimeOptions.eval_.interactiveScript === null;
  // `Run.start` does it then, once there is a file watcher.
  const watches = ctx.debug.hotReload !== HotReload.None;
  if (isChecked && !watches) {
    // `bun bake` always watches, so it checks in `Run.start`.
    if (main.kind !== BootMainKind.File) unreachable();
    const hasTypeErrors = !runCommandCheckMain(ctx, main.path, main.loader, ctx.passthrough.all(), null);
    if (hasTypeErrors) exit(1);
  }
  if (isRequested(ctx)) {
    if (main.kind !== BootMainKind.File) {
      errGeneric("--aot does not apply to bun bake. It compiles a JavaScript or TypeScript file");
      exit(1);
    }
    const entryPoints = pinned(vecOf([main.path]));
    for (const preload of ctx.preloads.all()) entryPoints.push(kept(preload));
    cliRunCompiledStart(ctx, entryPoints, 0);
  }
  readNoEnvironmentFileAgain(ctx);
  // `initialize`
  // is real (calls `JSCInitialize` over `environ()`); the
  // dispatch hooks (`jsc_hooks::install_jsc_hooks`) are installed by
  // `main.rs` before `Cli.start`, so `VirtualMachine.init` already sees
  // a populated `RuntimeHooks` table.
  refuseCodeTheCompilerDidNotSee();
  const x = pinned(ctx.args.clone());
  const x2 = pinned(ctx.passthrough.taken());
  const old = ctx.runtimeOptions.debugger_;
  ctx.runtimeOptions.debugger_ = debuggerDefault();
  const options = pinned(
    new InitOptions(
      /* transformOptions */ x.moved(),
      /* debugger_ */ old,
      /* envLoader */ null,
      graph(),
      ctx.debug.globalCache,
      ctx.runtimeOptions.smol,
      ctx.runtimeOptions.eval_.evalAndPrint,
      /* isMainThread */ true,
      /* argv */ x2.all(),
      /* workerPtr */ null,
      /* contextId */ null,
      /* miniMode */ ctx.runtimeOptions.smol,
    ),
  );
  const vm = viaJscError(() => VirtualMachine.init(ctx.log, options));
  decodeRequestedCrashReport();
  const x3 = pinned(ctx.preloads.taken());
  vm.preload.become(x3);
  // `vm.dnsResultOrder` is a `u8` until the b2-cycle widens
  // it to `Order`; the enum is `#[repr(u8)]` so `as u8` is exact.
  vm.dnsResultOrder = orderFromStringOrDie(ctx.runtimeOptions.dnsResultOrder);
  // `vm.main` is a BACKREF into these bytes and the runner never returns,
  // so the allocation is process-lifetime by construction.
  let entry: Bytes | null;
  let loader: LoaderLoader | null;
  if (main.kind === BootMainKind.File) {
    const { path, loader: loader2 } = main;
    entry = path;
    loader = loader2;
  } else {
    entry = null;
    loader = null;
  }
  // What `Run.start` passes to `vm.loadEntryPoint`; `mut` because the
  // cron-execution branch below may swap in a synthetic `cwd/[eval]` path
  // while `entry` stays the user's path for the loader check further down.
  let runEntry = entry;
  vm.setMain(entry);
  if (entry !== null && ctx.runtimeOptions.eval_.script.length !== 0) {
    const source = pinned(Source.initPathString(entry, ctx.runtimeOptions.eval_.script));
    let x: true | ThrownBoxAstSource;
    if (vm.moduleLoader.evalSource === null) {
      vm.moduleLoader.evalSource = source;
      x = true;
    } else {
      x = new ThrownBoxAstSource(source);
    }
    const old = ctx.runtimeOptions.eval_.interactiveScript;
    ctx.runtimeOptions.eval_.interactiveScript = null;
    vm.moduleLoader.interactiveEvalScript = old;
    if (ctx.runtimeOptions.eval_.evalAndPrint) vm.transpiler.options.deadCodeElimination = false;
  } else if (entry !== null && ctx.runtimeOptions.cronTitle.length !== 0 && ctx.runtimeOptions.cronPeriod.length !== 0) {
    // Cron execution mode: wrap the entry point in
    // a script that imports the module and calls
    // `default.scheduled(controller)`. The synthetic source is keyed at
    // `cwd/[eval]` so the module loader serves it from `evalSource`.
    const escapedPath = pinned(escapeForJsString(entry));
    const escapedPeriod = pinned(escapeForJsString(ctx.runtimeOptions.cronPeriod));
    const cronScript = `const mod = await import("${asUtf8(escapedPath.bytes())}");\nconst scheduled = (mod.default || mod).scheduled;\nif (typeof scheduled !== "function") throw new Error("Module does not export default.scheduled()");\nconst controller = { cron: "${asUtf8(escapedPeriod.bytes())}", type: "scheduled", scheduledTime: Date.now() };\nawait scheduled(controller);\n`;
    // process-lifetime (runner never returns) — store both
    // the script bytes and the synthetic entry path in `cli_arena()`
    // so the `Source` stored in the VM can backref into them.
    const cronScript2 = allocSliceCopy2(bytesOf(cronScript));
    // entry_path must end with /[eval] for the transpiler to use eval_source
    const heapEntry = allocSliceCopy2(syntheticEntryPoint(letters("[eval]")));
    const source = pinned(Source.initPathString(heapEntry, cronScript2));
    let x: true | ThrownBoxAstSource;
    if (vm.moduleLoader.evalSource === null) {
      vm.moduleLoader.evalSource = source;
      x = true;
    } else {
      x = new ThrownBoxAstSource(source);
    }
    // Override what
    // `Run.start` will pass to `vm.loadEntryPoint`.
    runEntry = heapEntry;
    vm.setMain(heapEntry);
  }
  // ctx → transpiler/resolver option mapping.
  const b = vm.transpiler;
  runCommandWireTranspilerFromCtx(b, ctx);
  b.options.env.behavior = DOT_ENV_BEHAVIOR_LoadAllWithoutInlining;
  const definesOk = !(failureOf(() => b.configureDefines(), ThrownBundlerErrorError) instanceof ThrownBundlerErrorError);
  if (!definesOk) failWithBuildError(vm);
  runCommandSetTimeZoneFromEnv(vm);
  loadEnv(vm.log!, vm.envLoader());
  vm.loadExtraEnv();
  const mine = IS_MAIN_THREAD_VM();
  mine.value = true;
  const given = ctx.runtimeOptions.experimentalHttp2Fetch;
  EXPERIMENTAL_HTTP2_CLIENT_FROM_CLI[0] = given;
  const given2 = ctx.runtimeOptions.experimentalHttp3Fetch;
  EXPERIMENTAL_HTTP3_CLIENT_FROM_CLI[0] = given2;
  runCommandDoPreconnect(ctx.runtimeOptions.preconnect.all());
  // Only `bun bake` boots with no entry module.
  vm.mainEntryPoint =
    entry === null
      ? MainEntryPoint.Bake
      : entry !== null && (loader ?? vm.transpiler.options.loader(extension(entry))) === LoaderLoader.Html
        ? MainEntryPoint.Html
        : MainEntryPoint.File;
  // `ctx.debug.hotReload` → `vm.hotReload` (a `u8` until the
  // b2-cycle widens it to `cli::HotReload`); `Run.start` re-reads it
  // from `this.ctx` to drive the hot-reloader enable.
  vm.hotReload = ctx.debug.hotReload as HotReload;
  runCommandStart(
    new RunCommandRun(
      ctx,
      vm,
      /* entryPath */ runEntry,
      isChecked && watches ? (entry !== null ? { kind: UncheckedKind.Main, value: loader } : { kind: UncheckedKind.Project }) : null,
    ),
  );
}

/**
 * Allow setting a custom timezone. Without `$TZ`, JSC/ICU lazily
 * auto-detects the host zone the first time a `Date` is constructed —
 * matching upstream Bun. `.env` files are loaded by
 * `configureDefines`, so `$TZ` set in one is honored.
 */
function runCommandSetTimeZoneFromEnv(vm: VirtualMachine): void {
  const tz = vm.envLoader().get(letters("TZ"));
  if (tz !== null) {
    if (tz.length !== 0) JSGlobalObjectSetTimeZone(encodedSliceFromBytes(tz));
  }
}

/**
 * Entry point for
 * `bun build --compile` executables. Mirrors `boot` but routes through
 * `VirtualMachine.initWithModuleGraph` and applies the standalone
 * runtime flags from the embedded graph before entering `Run.start`.
 */
export function runCommandBootStandalone(ctx: ContextData, entryPath: Bytes, graph: Pinned<StandaloneModuleGraph>): void {
  refuseCodeTheCompilerDidNotSee();
  const program = graph.standaloneModuleGraphCompiledProgram();
  const runsCompiledCode = program !== null;
  // argv belongs to the compiled program, so a `-e` or `-p` in it is not ours.
  let was: usize = STANDALONE_EXECUTABLE[0];
  let isDone = false;
  while (!isDone) {
    const old = Relaxed.compareExchange(STANDALONE_EXECUTABLE, 0, was, was + 1);
    isDone = old === was;
    was = old;
  }
  if ((graph.flags & FLAGS_CROSS_COMPILED_BYTECODE) !== 0) {
    let was: usize = cross_compiled_bytecode[0];
    let isDone = false;
    while (!isDone) {
      const old = Relaxed.compareExchange(cross_compiled_bytecode, 0, was, was + 1);
      isDone = old === was;
      was = old;
    }
  }
  // Load bunfig.toml unless disabled by compile flags. Config loading
  // with execArgv is handled earlier in `Command.start` via `init()`.
  if (!ctx.debug.loadedBunfig && (graph.flags & FLAGS_DISABLE_AUTOLOAD_BUNFIG) === 0) {
    const result = loadConfigPath(Tag.RunCommand, true, zStrFromSliceWithNul(letters("bunfig.toml\u0000")), ctx);
    let e: ThrownBunfigErrorError;
    if (result instanceof ThrownBunfigErrorError) {
      e = result;
      throw new ThrownRuntimeErrorError(errorFromBunfigErrorError(e.error));
    }
    rejectUnusableBunfigSettings(ctx, null);
  }
  // `Options.dnsResultOrder` is `u8` until the
  // b2-cycle widens it to `Order`; the enum is
  // `#[repr(u8)]` so `as u8` is exact.
  const x = pinned(ctx.args.clone());
  const x2 = pinned(ctx.passthrough.taken());
  const smol = ctx.runtimeOptions.smol;
  orderFromStringOrDie(ctx.runtimeOptions.dnsResultOrder);
  const options = pinned(
    new JscVirtualMachineOptions(/* args */ x.moved(), /* envLoader */ null, smol, graph, /* isMainThread */ true, /* argv */ x2.all()),
  );
  const vm = viaJscError(() => VirtualMachine.initWithModuleGraph(ctx.log, options));
  decodeRequestedCrashReport();
  const x3 = pinned(ctx.preloads.taken());
  vm.preload.become(x3);
  // `vm.main` is a BACKREF (`*const [u8]`) into `entryPath`'s heap
  // buffer and the runner never returns, so the allocation is
  // process-lifetime by construction.
  vm.setMain(entryPath);
  const b = vm.transpiler;
  runCommandWireTranspilerFromCtx(b, ctx);
  // `servePlugins` / `bunfigPath` (standalone-only).
  const old = ctx.args.servePlugins;
  ctx.args.servePlugins = null;
  b.options.servePlugins = old !== null ? old.all() : null;
  const oldBunfigPath = ctx.args.bunfigPath;
  ctx.args.bunfigPath = NOTHING;
  b.options.bunfigPath = oldBunfigPath;
  applyStandaloneRuntimeFlags(b, graph);
  const definesOk = !(failureOf(() => b.configureDefines(), ThrownBundlerErrorError) instanceof ThrownBundlerErrorError);
  if (!definesOk) failWithBuildError(vm);
  if (runsCompiledCode) runCommandSetTimeZoneFromEnv(vm);
  loadEnv(vm.log!, vm.envLoader());
  vm.loadExtraEnv();
  const mine = IS_MAIN_THREAD_VM();
  mine.value = true;
  const given = ctx.runtimeOptions.experimentalHttp2Fetch;
  EXPERIMENTAL_HTTP2_CLIENT_FROM_CLI[0] = given;
  const given2 = ctx.runtimeOptions.experimentalHttp3Fetch;
  EXPERIMENTAL_HTTP3_CLIENT_FROM_CLI[0] = given2;
  runCommandDoPreconnect(ctx.runtimeOptions.preconnect.all());
  runCommandStart(new RunCommandRun(ctx, vm, entryPath, /* unchecked */ null));
}

/**
 * Everything `Run.start` needs; built on the stack at the end of
 * `RunCommand.boot` / `bootStandalone`.
 */
export class RunCommandRun implements Value {
  constructor(
    readonly ctx: ContextData,
    readonly vm: VirtualMachine,
    /**
     * `vm.main` already points into these bytes; `'static` because the hot
     * reloader stores them too (`boot` leaks the `Box<[u8]>`, cron mode uses
     * `cli_arena()`). `null` for `bun bake`, which has no entry module.
     */
    public entryPath: Bytes | null,
    /**
     * `--check` under `--watch`: what to type check before the program runs. With errors the
     * program is not run, and the process waits for a change.
     */
    readonly unchecked: Unchecked | null,
  ) {}
}

/** What `Run.start` type checks under `--check --watch`. */
export const enum UncheckedKind {
  /** The main module and what it imports. `loader` of `boot`. */
  Main,
  /** The project that contains the working directory, for `bun bake`. */
  Project,
}
export type Unchecked =
  { readonly kind: UncheckedKind.Main; readonly value: LoaderLoader | null } | { readonly kind: UncheckedKind.Project };

const ANY_UNHANDLED: Lasting<boolean[]> = only<boolean>(false);

function logHasMsgs(vm: VirtualMachine): boolean {
  "use inline";
  const p = vm.log;
  if (p !== null) return p.msgs.length !== 0;
  return false;
}

function logClearMsgs(vm: VirtualMachine): void {
  "use inline";
  const p = vm.log;
  if (p !== null) p.msgs.length = 0;
}

export function dumpBuildError(vm: VirtualMachine): void {
  "use cold";
  flush();
  const log = vm.log;
  if (log !== null) log.print(errorWriterBuffered());
  flush();
}

/**
 * Cold tail shared by the rejected-entry-point and load-failure paths in
 * `Run.start`: flag the exit code, run `onExit`, optionally print the
 * "unhandled error" sourcemap note + version string, then hard-exit. Hoisted
 * out (and parked in `.text.unlikely` on linux) so the linker keeps it off the
 * `.text.hot` fault-around window the `require('fs')` startup path pulls in.
 */
function exitWithUnhandledNote(vm: VirtualMachine): never {
  "use cold";
  vm.exitHandler.exitCode = 1;
  vm.exitHandler.requested = true;
  virtualMachineOnExit(vm);
  if (ANY_UNHANDLED[0]) {
    print();
    const p = unhandled_error_bun_version_string;
    printTintedTo(Destination.Stderr, c => `${c.r}\n${c.d}${p}${c.r}\n`);
  }
  virtualMachineGlobalExit(vm);
}

/** Cold `Err(err)` arm of `vm.loadEntryPoint` in `Run.start`. */
export function entryPointLoadFailed(vm: VirtualMachine, err: RuntimeErrorError): never {
  "use cold";
  if (logHasMsgs(vm)) {
    dumpBuildError(vm);
    logClearMsgs(vm);
  } else {
    const all = runtimeErrorErrorName(err);
    printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} could not load the entry point: ${all}\n`);
    flush();
  }
  exitWithUnhandledNote(vm);
}

/**
 * Duplicate `path` to a process-lifetime buffer, boot the VM, and on
 * failure print the formatted error + `exit(1)`.
 */
function runCommandBootAndHandleError(ctx: ContextData, path: Bytes, loader: LoaderLoader | null): boolean {
  const defaultLoaderFor2 = loader ?? runCommandDefaultLoaderFor(path);
  if (defaultLoaderFor2 !== null && defaultLoaderFor2 === LoaderLoader.Md) runCommandRenderMarkdownFileAndExit(path);
  // `entryPath` must outlive the VM (it's stored in `vm.main`); pass an
  // owned copy by value.
  const buffer = pinned(Buf.of(path));
  const owned = buffer.bytes();
  const result = failureOf(() => boot(ctx, owned, loader), ThrownRuntimeErrorError);
  if (result instanceof ThrownRuntimeErrorError) {
    const err = result.error;
    runCommandBootFailedExit(ctx, pathsBasename(path), err);
  }
  return true;
}

/**
 * Cold tail of the `bun <file>` / `bun run -` boot path: flush the parse
 * log, print `Failed to run <name> due to error <err>`, and `exit(1)`.
 * Hoisted into its own `#[cold] #[inline(never)]` (and parked in
 * `.text.unlikely` on linux) so PGO + the linker keep it out of the
 * `.text.hot` fault-around window the `require('fs')` startup path pulls in.
 */
function runCommandBootFailedExit(ctx: ContextData, displayName: Bytes, err: RuntimeErrorError): never {
  "use cold";
  ctx.getLog().print(errorWriter());
  const all = runtimeErrorErrorName(err);
  printTintedTo(
    Destination.Stderr,
    c => `${c.r}${c.red}error${c.r}: Failed to run ${c.b}${asUtf8(displayName)}${c.r}: ${c.b}${all}${c.r}\n`,
  );
  exit(1);
}

/**
 * Returns the path to the
 * fake `node` shim that points back at the running `bun` binary.
 */
function runCommandBunNodeFileUtf8(): Bytes {
  return runCommandBunNodeDir();
}

/**
 * Creates
 * `<tmp>/bun-node* /node` and `<tmp>/bun-node* /bun` symlinks (or hard
 * links on Windows) pointing at the running `bun` binary, then appends
 * that directory to `path` so child processes resolve `node` to bun.
 *
 * Implementation lives in `bunInstall::RunCommand` (lower tier) so the
 * package manager can call it without depending on `bun_runtime`; this is
 * a thin delegate so existing `` callers keep compiling.
 */
function runCommandCreateFakeTemporaryNodeExecutable(path: Pinned<Buf>, optionalBunPath: Ref<Bytes>): void {
  "use inline";
  const result = installRunCommandCreateFakeTemporaryNodeExecutable(path, optionalBunPath);
  let e: ThrownInstallErrorError;
  if (result instanceof ThrownInstallErrorError) {
    e = result;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
  }
}

/**
 * Prepends workspace
 * `.bin` dirs + the bun-node shim dir to `PATH` and writes the original
 * PATH back through `originalPath`.
 */
export function runCommandConfigurePathForRun(
  rootDirInfo: BackRef<Pinned<DirInfo>, Pinned<DirInfo>>,
  thisTranspiler: Transpiler,
  originalPath: Pinned<Buf> | null,
  cwd: Bytes,
  forceUsingBun: boolean,
): void {
  let packageJsonDir = NOTHING;
  const packageJson = rootDirInfo.get<Pinned<DirInfo>>().enclosingPackageJson;
  if (packageJson !== null) {
    if (rootDirInfo.get<Pinned<DirInfo>>().packageJson === null) {
      // nothing for `/`
      const dir = dirnameOrRoot(packageJson.source.path.text);
      packageJsonDir = dir.length === 1 && dir[0] === ch("/") ? NOTHING : withoutTrailingSep(dir);
    }
  }
  const newPath = pinned(runCommandPathForRun(thisTranspiler.env!, packageJsonDir, originalPath, cwd, forceUsingBun));
  thisTranspiler.env!.map.put(letters("PATH"), newPath.bytes());
  resultUnwrapOrOom_UnitAllocError(true);
}

/**
 * Builds a new PATH with `node_modules/.bin` for each ancestor of `cwd`
 * (plus `packageJsonDir` and the bun-node shim dir) prepended, returns
 * it as an owned buffer, and writes the original PATH out via
 * `originalPath`.
 */
export function runCommandPathForRun(
  envLoader: Pinned<DotenvEnvLoaderLoader>,
  packageJsonDir: Bytes,
  originalPath: Pinned<Buf> | null,
  cwd: Bytes,
  forceUsingBun: boolean,
): Buf {
  // Snapshot PATH up front. The env
  // map owns `Box<[u8]>` values, so a borrow would dangle once the
  // caller (`configure_path_for_run`) overwrites PATH. Own a copy instead.
  const envLoaderLetters = envLoader.get(letters("PATH"));
  const path: Pinned<Buf> = envLoaderLetters !== null ? Buf.of(envLoaderLetters) : new Buf();
  if (originalPath !== null) originalPath.become(path.clone());
  const bunNodeExe = runCommandBunNodeFileUtf8();
  const bunNodeDirWin = dirname(bunNodeExe);
  if (bunNodeDirWin === null) throw new ThrownRuntimeErrorError({ kind: ErrorKind.FailedToGetTempPath });
  const result = envLoader.loadNodeJsConfig(PathsFileSystem.instance(), forceUsingBun ? bunNodeExe : NOTHING);
  const foundNode = result instanceof ThrownDotenvErrorError ? false : result;
  let needsToForceBun: boolean = forceUsingBun || !foundNode;
  let optionalBunSelfPath = NOTHING;
  let newPathLen: usize = path.length + 2;
  if (packageJsonDir.length !== 0) newPathLen += packageJsonDir.length + 1;
  const iterator = pinned(ancestors(cwd));
  for (let dir = iterator.iteratorNext(); dir !== null; dir = iterator.iteratorNext()) newPathLen += dir.length + 19;
  if (needsToForceBun) newPathLen += bunNodeDirWin.length + 1;
  const newPath = pinned(new Buf(newPathLen));
  if (needsToForceBun) {
    let result: true | ThrownRuntimeErrorError;
    try {
      const ref = new Ref<Bytes>(optionalBunSelfPath);
      try {
        runCommandCreateFakeTemporaryNodeExecutable(newPath, ref);
      } finally {
        optionalBunSelfPath = ref.value;
      }
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownRuntimeErrorError)) throw e;
      result = e;
    }
    if (!!(result instanceof ThrownRuntimeErrorError)) {
      if (result instanceof ThrownRuntimeErrorError && result.error.kind === ErrorKind.Alloc) unreachable();
      if (!(result instanceof ThrownRuntimeErrorError)) unreachable();
      unreachable();
    }
    if (!forceUsingBun) {
      envLoader.map.put(letters("NODE"), bunNodeExe);
      resultUnwrapOrOom_UnitAllocError(true);
      envLoader.map.put(letters("npm_node_execpath"), bunNodeExe);
      resultUnwrapOrOom_UnitAllocError(true);
      envLoader.map.put(letters("npm_execpath"), optionalBunSelfPath);
      resultUnwrapOrOom_UnitAllocError(true);
    }
    needsToForceBun = false;
  }
  if (packageJsonDir.length !== 0) {
    newPath.add(packageJsonDir);
    newPath.push(DELIMITER);
  }
  const iterator2 = pinned(ancestors(cwd));
  for (let dir = iterator2.iteratorNext(); dir !== null; dir = iterator2.iteratorNext()) {
    const self = pinned(GenericPath.fromParts([dir, letters("node_modules/.bin")]));
    newPath.add(self.asSlice());
    newPath.push(DELIMITER);
  }
  newPath.add(path.bytes());
  return newPath.moved();
}

function runCommandBasenameOrBun(str: Bytes): Bytes {
  "use inline";
  // The full path is not used here, because on windows it is dependant on the
  // username. Before windows we checked bun_node_dir, but this is not allowed on Windows.
  const suffixPosix = bytesOf(new __AssertStr(BASENAME_OR_BUN_CONCAT_STR_1).x);
  if (endsWith(str, suffixPosix)) return letters("bun");
  return pathsBasename(str);
}

/**
 * On Windows this first probes for
 * a sibling `.bunx` shim and direct-launches it via `BunXFastPath` to
 * skip the wrapper exe; otherwise (or if the fast path declines) it falls
 * through to `run_binary_without_bunx_path`.
 *
 * This function only returns if an error starting the process is
 * encountered; most other errors are handled by printing and exiting.
 */
export function runCommandRunBinary(
  ctx: ContextData,
  executable: Bytes,
  executableZ: Bytes,
  cwd: Bytes,
  env: Pinned<DotenvEnvLoaderLoader>,
  passthrough: Lasting<Bytes[]>,
  originalScriptForBunRun: Bytes | null,
): never {
  "use inline";
  // Attempt to find a ".bunx" file on disk, and run it, skipping the
  // wrapper exe.  we build the full exe path even though we could do
  // a relative lookup, because in the case we do find it, we have to
  // generate this full path anyways.
  return runCommandRunBinaryWithoutBunxPath(ctx, executable, executableZ, cwd, env, passthrough, originalScriptForBunRun);
}

function runCommandRunBinaryGenericError(executable: Bytes, silent: boolean, err: Pinned<SysErrorError>): never {
  if (!silent) {
    const all = runCommandBasenameOrBun(executable);
    const p = err.withPath(executable);
    printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: Failed to run "${c.b}${asUtf8(all)}${c.r}":\n${displayed(p)}\n`);
  }
  exit(1);
}

/** `executableZ` is the NUL-terminated form of `executable`. */
function runCommandRunBinaryWithoutBunxPath(
  ctx: ContextData,
  executable: Bytes,
  executableZ: Bytes,
  cwd: Bytes,
  env: Pinned<DotenvEnvLoaderLoader>,
  passthrough: Lasting<Bytes[]>,
  originalScriptForBunRun: Bytes | null,
): never {
  const argv = pinned(roomy<Bytes>(1 + passthrough.length));
  const buffer = pinned(Buf.of(executable));
  argv.push(buffer.bytes());
  for (const p of passthrough) argv.push(kept(p));
  const silent = ctx.debug.silent;
  // TODO: remember to free this when we add --filter or --concurrent
  // in the meantime we don't need to free it.
  const envp = env.map.toEnvp();
  // POSIX forwards signals inside `sync::spawn`; on Windows the child shares
  // our console and gets Ctrl+C itself, we just have to outlive it.
  let result: Pinned<ProcessResult> | ThrownSysErrorError | ThrownSpawnErrorError;
  try {
    const buffer = pinned(Buf.of(cwd));
    result = spawn(
      new ProcessOptions(
        /* stdin */ { kind: SyncStdioKind.Inherit },
        /* stdout */ { kind: SyncStdioKind.Inherit },
        /* stderr */ { kind: SyncStdioKind.Inherit },
        /* ipc */ null,
        /* cwd */ buffer.bytes(),
        /* detached */ false,
        argv.moved(),
        envp.asList(),
        /* argv0 */ executableZ,
      ),
    );
  } catch (e) {
    if (!(e instanceof ThrownSpawnErrorError)) throw e;
    result = e;
  }
  if (result instanceof ThrownSpawnErrorError) {
    const err = result.error;
    // an error occurred before the process was spawned
    block: {
      if (!silent) {
        const result = caught(() => sysStat(executableZ), ThrownSysErrorError);
        if (!(result instanceof ThrownSysErrorError)) {
          const stat = pinned(result.copy());
          if (ISDIR(stat.stMode)) {
            const p = runCommandBasenameOrBun(executable);
            printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: Failed to run directory "${c.b}${asUtf8(p)}${c.r}"\n`);
            break block;
          }
        } else {
          const err = result.error;
          const errno = err.getErrno();
          if (errno === SystemErrno.ENOENT || errno === SystemErrno.EPERM || errno === SystemErrno.ENOTDIR) {
            const p = runCommandBasenameOrBun(executable);
            printTintedTo(
              Destination.Stderr,
              c => `${c.r}${c.red}error${c.r}: Failed to run "${c.b}${asUtf8(p)}${c.r}":\n${displayed(err)}\n`,
            );
            break block;
          }
        }
        const all = runCommandBasenameOrBun(executable);
        const errName = spawnErrorErrorName(err);
        printTintedTo(
          Destination.Stderr,
          c => `${c.r}${c.red}error${c.r}: Failed to run "${c.b}${asUtf8(all)}${c.r}": ${c.r}${c.red}${errName}${c.r}\n`,
        );
      }
    }
    exit(1);
  }
  const r = result as Pinned<ProcessResult> | ThrownSysErrorError;
  if (r instanceof ThrownSysErrorError) {
    const err = r.error;
    // an error occurred while spawning the process
    runCommandRunBinaryGenericError(executable, silent, err);
  }
  const pinned2 = r as Pinned<ProcessResult>;
  const status = pinned2.status;
  switch (status.kind) {
    case StatusKind.Err: {
      const err = status.value;
      // An error occurred after the process was spawned.
      runCommandRunBinaryGenericError(executable, silent, err);
    }
    case StatusKind.Signaled: {
      const rawSignal = status.value;
      if (rawSignal !== SIGNAL_CODE_SIGINT && !silent) {
        const all = runCommandBasenameOrBun(executable);
        const p = signalCodeFmt(rawSignal, enableAnsiColorsStderr());
        printTintedTo(
          Destination.Stderr,
          c => `${c.r}${c.red}error${c.r}: "${c.b}${asUtf8(all)}${c.r}" was terminated by signal ${c.b}${displayed(p)}${c.r}\n`,
        );
      }
      if (BUN_INTERNAL_SUPPRESS_CRASH_IN_BUN_RUN.get() === true) suppressReporting();
      raiseIgnoringPanicHandlerRaw(rawSignal);
    }
    case StatusKind.Exited: {
      const exitCode = status.value;
      // A process can be both signaled and exited.
      const signal = statusSignal(pinned2.status);
      if (signal !== null) {
        if (!silent) {
          const all = runCommandBasenameOrBun(executable);
          const p = signalCodeFmt(signal, enableAnsiColorsStderr());
          printTintedTo(
            Destination.Stderr,
            c => `${c.r}${c.red}error${c.r}: "${c.b}${asUtf8(all)}${c.r}" exited with signal ${c.b}${displayed(p)}${c.r}\n`,
          );
        }
        if (BUN_INTERNAL_SUPPRESS_CRASH_IN_BUN_RUN.get() === true) suppressReporting();
        raiseIgnoringPanicHandlerRaw(signal);
      }
      const code = exitCode.code;
      if (code !== 0) {
        if (!silent) {
          const isProbablyTryingToRunAPkgScript =
            originalScriptForBunRun !== null &&
            ((code === 1 && isText(originalScriptForBunRun!, "test")) ||
              (code === 2 && eqlAnyComptime(originalScriptForBunRun!, RUN_BINARY_WITHOUT_BUNX_PATH_TABLE) && ctx.positionals.length === 1));
          if (isProbablyTryingToRunAPkgScript) {
            // if you run something like `bun run test`,
            // you get a confusing message because you
            // don't usually think about your global
            // path, let alone "/bin/test"
            //
            // test exits with code 1, the other ones i
            // listed exit with code 2
            //
            // so for these script names, print the
            // entire exe name.
            // 128 + 2 is the exit code of a process killed
            // by SIGINT, which is caused by CTRL + C
            errGeneric('"<b>{}<r>" exited with code {}', [asUtf8(executable), `${code}`]);
            const p = originalScriptForBunRun!;
            printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} a package.json script "${asUtf8(p)}" was not found\n`);
          } else if (code > 0 && code !== 130) {
            errGeneric('"<b>{}<r>" exited with code {}', [asUtf8(runCommandBasenameOrBun(executable)), `${code}`]);
          } else {
            const p = runCommandBasenameOrBun(executable);
            printTintedTo(
              Destination.Stderr,
              c => `${c.r}${c.red}error${c.r}: "${c.b}${asUtf8(p)}${c.r}" exited with code ${c.b}${code}${c.r}\n`,
            );
          }
        }
      }
      exit(code);
    }
    case StatusKind.Running:
      unreachable();
  }
}

/** Dispatch `bun run <target>`: classify as file path vs. package.json */
export function runCommandExecWithCfg(ctx: ContextData, cfg: ExecCfg): boolean {
  readNoEnvironmentFileAgain(ctx);
  const { binDirsOnly, logErrors } = cfg;
  // ── find what to run ────────────────────────────────────────────────
  let positionals = ctx.positionals.all();
  if (positionals.length !== 0 && isText(positionals[0], "run")) positionals = subarray(positionals, 1);
  // `targetName` borrows `ctx.positionals`, but the boot path
  // mutates `ctx` (takes `preloads`/`passthrough`). Dupe up-front to
  // dodge the borrowck split; the string is short and `exec` is cold.
  const targetName = positionals.length !== 0 ? kept(positionals[0]) : NOTHING;
  // unclear why passthrough is an escaped string, it should probably be
  // []const []const u8 and allow its users to escape it.
  let tryFastRun: boolean = false;
  let skipScriptCheck: boolean = false;
  if ((targetName.length !== 0 && targetName[0] === ch(".")) || isAbsolute(targetName)) {
    tryFastRun = true;
    skipScriptCheck = true;
  } else if (cfg.allowFastRunForExtensions) {
    const l = runCommandDefaultLoaderFor(targetName);
    if (l !== null) {
      if (loaderCanBeRunByBun(l) || (l as LoaderLoader) === LoaderLoader.Md) tryFastRun = true;
    }
  }
  if (!ctx.debug.loadedBunfig) {
    // `Arguments.loadConfigPath` — loads global bunfig (if the
    // command opts in via `read_global_config`) then `bunfig.toml`.
    loadConfigPath(Tag.RunCommand, true, zStrFromSliceWithNul(letters("bunfig.toml\u0000")), ctx);
  }
  // ── try fast run (file exists & not a dir → boot VM) ────────────────
  if (tryFastRun && runCommandMaybeOpenWithBunJs(ctx, targetName)) return true;
  // ── setup (unconditional) ────────────────────────────────────────────
  // Use the `_without_linker` variant: nothing reached from here
  // transpiles through `thisTranspiler` — the script-string path shells
  // out, and the file-entry-point path boots a fresh VM with its own
  // transpiler — so the bundler-linker / `tsconfig.json` / JSX-runtime
  // setup would be dead weight (and the largest block of bundler code
  // otherwise faulted in for a plain `bun run <script>`).
  const box: Gc<Ref<Transpiler | null>> = boxed(null);
  const [thisTranspiler, rootDirInfo]: [Transpiler, BackRef<Pinned<DirInfo>, Pinned<DirInfo>>] = runCommandConfigureEnvForRunWithoutLinker(
    ctx,
    box,
    undefined,
    new ConfigureEnvOptions(logErrors, false),
  );
  const forceUsingBun = ctx.debug.runInBun;
  const originalPath = pinned(new Buf());
  runCommandConfigurePathForRun(rootDirInfo, thisTranspiler, originalPath, rootDirInfo.get<Pinned<DirInfo>>().absPath, forceUsingBun);
  const envLoader = thisTranspiler.env!;
  envLoader.map.put(letters("npm_command"), letters("run-script"));
  // ── empty command → print help ──────────────────────────────────────
  if (targetName.length === 0) {
    const packageJson = rootDirInfo.get<Pinned<DirInfo>>().enclosingPackageJson;
    if (packageJson !== null) {
      runCommandPrintHelp(packageJson);
    } else {
      runCommandPrintHelp(null);
      printTintedTo(Destination.Stdout, c => `\n${c.r}${c.yellow}No package.json found.${c.r}\n`);
      flush();
    }
    return true;
  }
  // ── stdin (`bun run -`) ─────────────────────────────────────────────
  if (targetName.length === 1 && targetName[0] === ch("-")) return runCommandExecStdin(ctx);
  // ── package.json script lookup ──────────────────────────────────────
  if (!skipScriptCheck) {
    const packageJson = rootDirInfo.get<Pinned<DirInfo>>().enclosingPackageJson;
    if (packageJson !== null) {
      const scripts = packageJson.scripts;
      if (scripts !== null) {
        const scriptContent = scripts.get(targetName);
        if (scriptContent !== null) {
          envLoader.map.put(letters("npm_lifecycle_event"), targetName);
          // allocate enough to hold "post${scriptname}"
          // byte 0 is a placeholder so the "pre" slice
          // (`[1..]`) and the in-place "post" overwrite share one
          // buffer.
          const tempScriptBuffer = pinned(new Buf(4 + targetName.length));
          tempScriptBuffer.addShort(0x65727000n, 4);
          tempScriptBuffer.add(targetName);
          const packageJsonDir = withoutTrailingSep(dirnameOrRoot(packageJson.source.path.text));
          const passthrough = pinned(vecOf(ctx.passthrough.all().map(x => kept(x))));
          const { silent, useSystemShell } = ctx.debug;
          reject(ctx, { kind: NonFileTargetKind.PackageScript, value: targetName });
          // A script has no entry point to start from: the project is checked, as by `bun check`.
          if (ctx.runtimeOptions.check_ && !checkProjectBefore(null)) exit(1);
          const prescript = scripts.get(tempScriptBuffer.room.subarray(1, tempScriptBuffer.length));
          if (prescript !== null)
            runCommandRunPackageScriptForegroundWithShellPath(
              ctx,
              prescript,
              tempScriptBuffer.room.subarray(1, tempScriptBuffer.length),
              packageJsonDir,
              envLoader,
              [],
              silent,
              useSystemShell,
              originalPath.bytes(),
            );
          runCommandRunPackageScriptForegroundWithShellPath(
            ctx,
            scriptContent,
            targetName,
            packageJsonDir,
            envLoader,
            passthrough.all(),
            silent,
            useSystemShell,
            originalPath.bytes(),
          );
          storeLatin1(tempScriptBuffer.room, 0, "post");
          const postscript = scripts.get(tempScriptBuffer.bytes());
          if (postscript !== null)
            runCommandRunPackageScriptForegroundWithShellPath(
              ctx,
              postscript,
              tempScriptBuffer.bytes(),
              packageJsonDir,
              envLoader,
              [],
              silent,
              useSystemShell,
              originalPath.bytes(),
            );
          return true;
        }
      }
    }
  }
  // ── module resolution fallback ───────────────────────────────────────
  // load module and run that module
  // TODO: run module resolution here - try the next condition if the module can't be found
  const fsTopLevelDir = ResolverFileSystem.get().topLevelDir();
  noteFileOrExecutable(envLoader, targetName, fsTopLevelDir);
  // Temporarily honor `--preserve-symlinks-main` / NODE_PRESERVE_SYMLINKS_MAIN
  // for this one resolve.
  const savedPreserve = thisTranspiler.resolver.opts.preserveSymlinks;
  thisTranspiler.resolver.opts.preserveSymlinks = ctx.runtimeOptions.preserveSymlinksMain || (NODE_PRESERVE_SYMLINKS_MAIN.get() ?? false);
  const topLevelDir = ResolverFileSystem.get().topLevelDir();
  const result = caught(
    (): Pinned<ResolverResultResult> => thisTranspiler.resolver.resolve(topLevelDir, targetName, ImportKind.EntryPointRun),
    ThrownResolverErrorError,
  );
  let prefixed: Pinned<Buf>;
  let resolved: Pinned<ResolverResultResult> | ThrownResolverErrorError;
  if (!(result instanceof ThrownResolverErrorError)) {
    resolved = result;
  } else {
    // Retry with explicit `./` prefix.
    prefixed = concat(letters("./"), targetName);
    try {
      resolved = thisTranspiler.resolver.resolve(topLevelDir, prefixed.bytes(), ImportKind.EntryPointRun);
    } catch (e) {
      if (!(e instanceof ThrownResolverErrorError)) throw e;
      resolved = e;
    }
  }
  thisTranspiler.resolver.opts.preserveSymlinks = savedPreserve;
  // (path, loader) — captured if the resolve hit a real file whose
  // loader Bun cannot execute (e.g. `.css`); used by the `logErrors`
  // tail to print "Cannot run … / Bun cannot run {loader} files".
  let resolvedToUnrunnableFile: [Bytes, LoaderLoader] | null = null as [Bytes, LoaderLoader] | null;
  if (!(resolved instanceof ThrownResolverErrorError)) {
    const resolved2 = resolved as Pinned<ResolverResultResult>;
    const path = resolved2.path()!;
    const ext = path.getName().ext;
    const thisTranspilerLoader = thisTranspiler.options.loaders.get(ext);
    let loader2: LoaderLoader | null;
    if (thisTranspilerLoader !== null) {
      loader2 = thisTranspilerLoader;
    } else {
      const loader = defaultLoadersGet(ext);
      loader2 = loader !== null ? loader : null;
    }
    const loader = loader2 ?? LoaderLoader.Tsx;
    if (loaderCanBeRunByBun(loader) || loader === LoaderLoader.Html || (loader as LoaderLoader) === LoaderLoader.Md) {
      const buffer = pinned(Buf.of(path.text));
      const text = buffer.bytes();
      return runCommandBootAndHandleError(ctx, text, loader);
    }
    const buffer = pinned(Buf.of(path.text));
    resolvedToUnrunnableFile = [buffer.bytes(), loader];
  } else if (hasSuffixComptime(targetName, letters(".html")) && containsChar(targetName, ch("*"))) {
    // Support globs for HTML entry points.
    return runCommandBootAndHandleError(ctx, targetName, LoaderLoader.Html);
  }
  // ── Windows .bunx fast-path ──────────────────────────────────────────
  // With `--check` the way below is taken, on which the project is checked.
  // ── node_modules/.bin / system $PATH fallback ───────────────────────
  // Search the prepended `.bin` dirs
  // (PATH minus ORIGINAL_PATH) unless `--bun` was passed, in which case
  // search the whole stitched PATH.
  const fs = ResolverFileSystem.get();
  const topLevelDir2 = fs.topLevelDir();
  const path = envLoader.get(letters("PATH")) ?? NOTHING;
  let pathForWhich = path;
  if (binDirsOnly) {
    if (originalPath.length < path.length) pathForWhich = path.subarray(0, path.length - (originalPath.length + 1));
    else pathForWhich = NOTHING;
  }
  if (pathForWhich.length !== 0) {
    const destination = which(pathForWhich, topLevelDir2, targetName);
    if (destination !== null) {
      reject(ctx, { kind: NonFileTargetKind.Executable, value: destination.asSlice() });
      // It has no entry point to start from, like a script of a package.json.
      if ((ctx.runtimeOptions.check_ as boolean) && !checkProjectBefore(null)) exit(1);
      const out = destination.asSlice();
      const stored = viaResolverError(() => dirnameStoreAppendSlice(true, out));
      const passthrough = pinned(vecOf(ctx.passthrough.all().map(x => kept(x))));
      runCommandRunBinaryWithoutBunxPath(ctx, stored, destination.asSlice(), topLevelDir2, envLoader, passthrough.all(), targetName);
    }
  }
  // ── failure ─────────────────────────────────────────────────────────
  if (ctx.runtimeOptions.ifPresent) return true;
  // `bun bake` in a project with no `bake` script, file or binary of its own.
  if (isText(targetName, "bake")) {
    // These flags of `bun` mean the same after `bake` as before it: `bun bake --check` is
    // `bun --check bake`.
    const takeFlag = (flag: Bytes): boolean => {
      const all = ctx.passthrough.all();
      const i = positionFrom(0, all.length, i => isSame(all[i], flag));
      if (i !== null) {
        ctx.passthrough.remove(i);
        return true;
      }
      return false;
    };
    const check_ = takeFlag(letters("--check"));
    const noClearScreen = takeFlag(letters("--no-clear-screen"));
    if (check_) ctx.runtimeOptions.check_ = true;
    if (noClearScreen) ctx.debug.noClearScreen = true;
    if (ctx.debug.watchFlag) {
      printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: "bun bake" reloads app/server.ts on its own. Remove --watch.\n`);
      flush();
      exit(1);
      unreachable();
    }
    // `bun bake` reloads `app/server.ts` in place on a change, as `--hot` does. With
    // `--check`, it starts again instead, to type check again.
    ctx.debug.hotReload = HotReload.Hot as HotReload;
    if (ctx.runtimeOptions.check_ as boolean) watchInsteadOfHotForCheck(ctx);
    // Flags before `bake` that only apply in watch mode, which may only be on now.
    applyWatchModeFlags(ctx, true);
    // A change to `bake.config.ts` starts `bun bake` again, also when it reloads in place
    // otherwise. On Windows, that needs the watcher-manager parent in every mode.
    // Before the type check: a first start with type errors never runs `internal/bake.ts`.
    // Only `--check` restarts on every change. A restart for `bake.config.ts` is a first
    // start: it watches no file yet that could fix an error at the start.
    if (ctx.debug.hotReload === HotReload.Watch) markRestart();
    const result = failureOf(() => runCommandBootMain(ctx, { kind: BootMainKind.Bake }), ThrownRuntimeErrorError);
    if (result instanceof ThrownRuntimeErrorError) {
      const err = result.error;
      runCommandBootFailedExit(ctx, letters("bake"), err);
      unreachable();
    }
    return true;
  }
  if (logErrors) {
    if (resolvedToUnrunnableFile !== null) {
      const [path, loader] = resolvedToUnrunnableFile;
      printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} ${c.b}Cannot run "${asUtf8(path)}"${c.r}\n`);
      const p02 = FromFrom(loader);
      printTintedTo(Destination.Stderr, c => `${c.r}${c.d}note${c.r}${c.d}:${c.r} Bun cannot run ${p02} files directly\n`);
    } else {
      const defaultLoader = runCommandDefaultLoaderFor(targetName);
      if (
        (defaultLoader !== null && loaderIsJavascriptLikeOrJson(defaultLoader)) ||
        (targetName.length !== 0 && (targetName[0] === ch(".") || targetName[0] === ch("/") || isAbsolute(targetName)))
      ) {
        printTintedTo(
          Destination.Stderr,
          c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} ${c.b}Module not found "${c.b}${asUtf8(targetName)}${c.r}"\n`,
        );
      } else if (extension(targetName).length !== 0) {
        printTintedTo(
          Destination.Stderr,
          c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} ${c.b}File not found "${c.b}${asUtf8(targetName)}${c.r}"\n`,
        );
      } else {
        printTintedTo(
          Destination.Stderr,
          c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} ${c.b}Script not found "${c.b}${asUtf8(targetName)}${c.r}"\n`,
        );
        if (isText(targetName, "format")) {
          printTintedTo(Destination.Stderr, c => `${c.r}${c.d}note${c.r}${c.d}:${c.r} The formatter is ${c.b}bun fmt${c.r}\n`);
        }
      }
    }
    exit(1);
    unreachable();
  }
  return false;
}

const CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());

/**
 * Fast-path file probe: if `target` resolves to an existing regular file,
 * duplicate its absolute path and boot the VM. Returns `false` if the
 * path does not exist / is a directory, so the caller can fall through to
 * script lookup.
 *
 * `Arguments.parse` does not populate `entryPoints` yet, so we
 * take the target slice explicitly.
 */
function runCommandMaybeOpenWithBunJs(ctx: ContextData, target: Bytes): boolean {
  if (target.length === 0) return false;
  // We OPEN the file (rather than
  // just stat()ing the path), fstat() the fd, then derive the canonical
  // absolute path via `getFdPath` before booting. The
  // get_fd_path step matters: it resolves symlinks so module-relative
  // resolution sees the real location.
  // Build a NUL-terminated path to open (branching for
  // absolute vs. simple-relative vs. `..`/`~`-prefixed).
  let toOpen: Pinned<GenericPath<Pinned<HeapBackend>>>;
  if (isAbsolute(target)) {
    const path = pinned(GenericPath.fromU8(target));
    path.addCurrentDrive();
    toOpen = path;
  } else if (!startsWithText(target, "..") && target[0] !== ch("~")) {
    toOpen = GenericPath.fromU8(target);
  } else {
    const cwdBuf = pinned(pathBufferPoolGet());
    try {
      const result = caught(() => getcwd(cwdBuf.buf), ThrownErrorError);
      if (!!(result instanceof ThrownErrorError)) return false;
      const cwd = result as Bytes;
      const path = pinned(GenericPath.resolve([cwd, target]));
      path.copyTrailingSepFrom(target);
      toOpen = path;
    } finally {
      cwdBuf.drop();
    }
  }
  let result: Pinned<CloseOnDrop> | ThrownSysErrorError;
  try {
    result = CloseOnDrop.new(open(toOpen.asSlice(), RDONLY, 0));
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    result = e;
  }
  if (!!(result instanceof ThrownSysErrorError)) return false;
  const file = result as Pinned<CloseOnDrop>;
  let absoluteScriptPath: Bytes;
  try {
    let stat2: Pinned<Stat> | ThrownSysErrorError;
    try {
      stat2 = borrow(file.value).stat();
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      stat2 = e;
    }
    done: {
      if (!(stat2 instanceof ThrownSysErrorError)) {
        const stat = pinned(stat2.copy());
        if (!ISDIR(stat.stMode)) break done;
      }
      return false;
    }
    // With symlinks resolved.
    using scriptNameBuf = pinned(pathBufferPoolGet());
    let bytes: Bytes | ThrownSysErrorError;
    try {
      bytes = borrow(file.value).getPath(scriptNameBuf.buf);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      bytes = e;
    }
    if (!!(bytes instanceof ThrownSysErrorError)) return false;
    const resolved = bytes as Bytes;
    absoluteScriptPath = kept(resolved);
  } finally {
    file.drop();
  }
  return runCommandBootAndHandleError(ctx, absoluteScriptPath, null);
}

/**
 * `bun run -` — read script from stdin into `ctx.runtimeOptions.eval`
 * and boot the VM with the synthetic `[stdin]` path.
 */
function runCommandExecStdin(ctx: ContextData): boolean {
  // read from stdin
  // PERF: could swap to
  // `SmallVec<[u8; 2048]>` if profiled hot; cold CLI path here.
  // `readToEndInto` is the cursor-relative streaming reader
  // (stdin is a pipe/tty, not seekable; `readToEnd` would `pread(0)`).
  const list = pinned(new Buf());
  let result: usize | ThrownSysErrorError;
  try {
    result = borrow(fdStdin()).readToEndInto(list);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    result = e;
  }
  if (result instanceof ThrownSysErrorError) return false;
  ctx.runtimeOptions.eval_.script = list.bytes();
  // Prepend "-" to `ctx.passthrough` so `process.argv[1]` matches
  // Node's `node -` semantics.
  const passthroughList = pinned(roomy<Bytes>(ctx.passthrough.length + 1));
  const buffer = pinned(Buf.ofText("-"));
  passthroughList.push(buffer.bytes());
  passthroughList.add(ctx.passthrough.all());
  ctx.passthrough.length = 0;
  ctx.passthrough.become(passthroughList);
  // NOT routed through `boot_and_handle_error` — the
  // stdin path skips the
  // `configure_allocator(long_running=true)` / `.md` checks and prints
  // `basename(targetName)` (= "-"), not `basename(entryPath)`
  // (= "[stdin]"), in the error message.
  const result2 = failureOf(() => boot(ctx, syntheticEntryPoint(letters("[stdin]")), null), ThrownRuntimeErrorError);
  if (result2 instanceof ThrownRuntimeErrorError) {
    const err = result2.error;
    runCommandBootFailedExit(ctx, letters("-"), err);
  }
  return true;
}

/**
 * `bun --interactive` — boots the embedded `eval/node-repl.ts` script,
 * the Node.js-compatible REPL (node:repl). Distinct from `bun repl`,
 * which is Bun's own native REPL.
 */
export function runCommandExecNodeRepl(ctx: ContextData): void {
  // Every caller has already established there's no user script target;
  // any remaining positionals are dispatch artifacts (e.g. RunCommand's
  // leading "run"), not user data — keep them out of `process.argv`.
  ctx.positionals.length = 0;
  makeOnce(CELL, 0, () => FILE_EVAL_NODE_REPL_TS);
  const s = CELL[0]!;
  // Stash the user's `-e` (so `process._eval` is correct) and boot the
  // bootstrap via `[eval]`; it runs `process._eval` like Node's
  // internal/main/repl.js — no source splicing.
  ctx.runtimeOptions.eval_.interactiveScript = ctx.runtimeOptions.eval_.script;
  ctx.runtimeOptions.eval_.script = bytesOf(s);
  runCommandExecEval(ctx);
}

/**
 * Synthetic `cwd/[eval]`
 * entry point + boot. `Arguments.parse` has already stashed the script
 * in `ctx.runtimeOptions.eval.script`. Public so `Command.start` can
 * route the `-e`/`-p` AutoCommand path here without re-implementing the
 * path-buffer dance.
 */
export function runCommandExecEval(ctx: ContextData): void {
  // prepend positionals into the existing passthrough vec
  // (cold path, single allocation).
  if (ctx.positionals.length !== 0) {
    const merged = pinned(roomy<Bytes>(ctx.positionals.length + ctx.passthrough.length));
    for (const positional of ctx.positionals.all()) merged.push(kept(positional));
    merged.add(ctx.passthrough.all());
    ctx.passthrough.length = 0;
    ctx.passthrough.become(merged);
  }
  boot(ctx, syntheticEntryPoint(letters("[eval]")), null);
}

/** `node` argv0 emulation. Port of `execAsIfNode`. */
export function runCommandExecAsIfNode(ctx: ContextData): void {
  // Node.js does not auto-load `.env` files; match that here so tools with
  // their own `.env.{mode}` resolution (Vite etc.) don't see pre-populated
  // values. Explicit `--env-file` is still honored. #6338
  ctx.args.disableDefaultEnvFiles = true;
  // `node --interactive [-e code]`: same gate as AutoCommand — a script
  // positional wins, and `-p` currently bypasses the REPL (see mod.rs).
  if (ctx.runtimeOptions.interactive && !ctx.runtimeOptions.eval_.evalAndPrint && ctx.positionals.length === 0) {
    runCommandExecNodeRepl(ctx);
    return;
  }
  if (ctx.runtimeOptions.eval_.script.length !== 0) {
    boot(ctx, syntheticEntryPoint(letters("[eval]")), null);
    return;
  }
  if (ctx.positionals.length === 0) {
    // Node: bare `node` on a TTY starts the REPL. Only in emulation
    // mode; bun's own `bun` with no args stays the help text. Use
    // Output's cached stdio flag, as `bun update --interactive` does.
    if (isStdinTty()) {
      runCommandExecNodeRepl(ctx);
      return;
    }
    runCommandExecAsIfNodeMissingScript();
  }
  const filename = kept(ctx.positionals.room[0]);
  let normalized: Bytes;
  if (isAbsolute(filename)) {
    normalized = filename;
  } else {
    using cwdBuf = pinned(pathBufferPoolGet());
    const cwd = getcwdOrExeDir(cwdBuf.buf);
    const joined = pinned(GenericPath.resolve([cwd, filename]));
    joined.copyTrailingSepFrom(filename);
    normalized = kept(joined.asSlice());
  }
  // This arm calls `Run.boot`
  // directly — NOT `boot_and_handle_error` — so it (a) does not call
  // `Global.configure_allocator` and (b) uses the
  // `Output.err(err, "Failed to run script \"...\"")` form.
  const buffer = pinned(Buf.of(pathsBasename(normalized)));
  const basename = buffer.bytes();
  let result: true | ThrownRuntimeErrorError;
  try {
    boot(ctx, normalized, null);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownRuntimeErrorError)) throw e;
    result = e;
  }
  if (result instanceof ThrownRuntimeErrorError) {
    const err = result.error;
    runCommandExecAsIfNodeBootFailed(ctx, basename, err);
  }
}

function runCommandExecAsIfNodeMissingScript(): never {
  "use cold";
  errGeneric("Missing script to execute. Pass --interactive to start the Node.js-compatible REPL.");
  exit(1);
}

function runCommandExecAsIfNodeBootFailed(ctx: ContextData, basename: Bytes, err: RuntimeErrorError): never {
  "use cold";
  ctx.getLog().print(errorWriter());
  outputErr(errorErrNameName(err), 'Failed to run script "<b>{}<r>"', [asUtf8(basename)]);
  exit(1);
}

/** `name` in the working directory. In `/` that is `//[eval]`, whose `__dirname` is `/`. */
function syntheticEntryPoint(name: Bytes): Bytes {
  "use inline";
  using cwdBuf = pinned(pathBufferPoolGet());
  const cwd = getcwdOrExeDir(cwdBuf.buf);
  return immutableConcat([cwd, bytesOf(SEP_STR), name]);
}

/**
 * Escape `\ " \n \r \t` for
 * embedding in a double-quoted JS string literal. Used by the cron-execution
 * wrapper script to inline the entry path and cron period.
 */
function escapeForJsString(input: Bytes): Buf {
  if (!containsAny(input, letters('\\"\n\r\t'))) return Buf.of(input);
  const result = pinned(new Buf(input.length + 16));
  for (const c of input) {
    switch (c) {
      case ch("\\"):
        result.addShort(0x5c5cn, 2);
        break;
      case ch('"'):
        result.addShort(0x225cn, 2);
        break;
      case 10:
        result.addShort(0x6e5cn, 2);
        break;
      case 13:
        result.addShort(0x725cn, 2);
        break;
      case 9:
        result.addShort(0x745cn, 2);
        break;
      default:
        result.push(c);
    }
  }
  return result.moved();
}

export const enum Filter {
  Script,
  Bin,
  BunJs,
  All,
  AllPlusBunJs,
  ScriptExclude,
  ScriptAndDescriptions,
}

/**
 * Parse `contents` once with an ImageUrlCollector, download every
 * http(s) image URL it finds to a temp file, and populate `outMap`
 * with url → temp-path entries. Failures are silent — an image that
 * can't be downloaded just falls back to alt-text rendering.
 */
function runCommandPrefetchRemoteImages(
  contents: Bytes,
  mdOpts: Pinned<MdRootOptions>,
  outMap: Pinned<StringHashMap<Bytes, Vec<Bytes>, typeof OfBytes3>>,
): void {
  const collector = pinned(ImageUrlCollector.init());
  if (renderWithRenderer(contents, mdOpts, collector.renderer()) instanceof ThrownParserParserError) return;
  if (collector.urls.length === 0) return;
  // Walk the collected URLs once, deduping and picking out the
  // http(s) ones. If there are no remote URLs we never spawn the
  // HTTP worker.
  const seen = pinned(StringHashMap.default2<true, typeof OfBytes3>(OfBytes3));
  const remoteUrls = pinned(new Vec<Bytes>());
  for (const u of collector.urls.all()) {
    if (!startsWithText(u, "http://") && !startsWithText(u, "https://")) continue;
    const gop = seen.getOrPutTrue(u);
    if (gop.foundExisting) continue;
    remoteUrls.reserve(1);
    remoteUrls.push(u);
  }
  if (remoteUrls.length === 0) return;
  const bytess = remoteUrls.all();
  const end = bytess.length;
  const slots = pinned(new Vec<Pinned<SyncResultSlot>>());
  slots.reserve(end);
  for (let i = 0; i < end; i++) slots.push(SyncResultSlot.new());
  let all3Lives = true;
  let results: Lasting<Pinned<HTTPClientResult>[]>;
  try {
    init(InitOpts.default());
    const syncResultSlots = slots.all();
    const count = Math.min(syncResultSlots.length, bytess.length);
    let any_: boolean = false;
    for (let i = 0; i < count; i++) {
      const f = ([slot, request]: [Pinned<SyncResultSlot>, AsyncHTTP]): AsyncHTTP => {
        let requestLives = true;
        try {
          request.client.resultCallback = HTTPClientResultCallback.new<Pinned<SyncResultSlot>>(slot, syncResultSlotOnResult);
          requestLives = false;
          return request;
        } finally {
          if (requestLives) dropAsyncHTTP(request);
        }
      };
      const http = f([
        syncResultSlots[i],
        AsyncHTTP.initSync(
          Method.GET,
          URL.parse(bytess[i]),
          new MultiArrayListHeaderEntry(new Vec<StringPointer>(), new Vec<StringPointer>(), 0),
          NOTHING,
          NOTHING,
          null,
          null,
          FetchRedirect.Follow,
        ),
      ]);
      unboundedQueuePush_BoxAsyncHTTP(INBOX.tasks, http);
      any_ = true;
    }
    if (any_) {
      if (!isInitialized()) unreachable();
      wakeup();
    }
    for (const item of slots.all()) wait(item);
    all3Lives = false;
    const syncResultSlots2 = slots.all();
    const vec = pinned(new Vec<Pinned<HTTPClientResult>>());
    vec.reserve(syncResultSlots2.length);
    for (const item of syncResultSlots2) {
      const f = (slot: Pinned<SyncResultSlot>): Pinned<HTTPClientResult> => {
        const whole = slot.intoInner();
        dropAsyncHTTP(whole[0]);
        return whole[1];
      };
      vec.push(f(item));
    }
    results = vec.all();
  } finally {
    if (all3Lives) {
      for (const slot of slots.all()) dropSyncResultSlot(slot);
    }
  }
  // Second pass: walk completed downloads, write successful
  // bodies to temp files, populate out_map. All disk I/O is done
  // AFTER every network request has settled.
  const tmpdir = RealFS.tmpdirPath();
  const remoteUrlsBytess = remoteUrls.all();
  const count = Math.min(remoteUrlsBytess.length, results.length);
  for (let i = 0; i < count; i++) {
    const result = results[i];
    const url = remoteUrlsBytess[i];
    const metadata = result.metadata;
    if (!result.isSuccess() || metadata === null || metadata.response.statusCode !== 200) continue;
    const bytes = result.bodyBytes();
    if (bytes.length === 0) continue;
    // Extension is best-effort from the URL path; Kitty inspects
    // the file's magic bytes regardless.
    const ext = endsWithText(url, ".png")
      ? letters(".png")
      : endsWithText(url, ".jpg") || endsWithText(url, ".jpeg")
        ? letters(".jpg")
        : endsWithText(url, ".gif")
          ? letters(".gif")
          : endsWithText(url, ".webp")
            ? letters(".webp")
            : letters(".bin");
    const path = pinned(GenericPath.fromU8(tmpdir));
    path.pushFmt(`bun-md-${fastRandom().toString(16)}`);
    path.extendFromSlice(ext);
    const result2 = caught(() => Tmpfile.open(fdCwd(), path, WRONLY | CREAT | EXCL | O_CLOEXEC | NOFOLLOW, 0x180), ThrownSysErrorError);
    if (!!(result2 instanceof ThrownSysErrorError)) continue;
    const image = result2 as Tmpfile<Pinned<GenericPath<Pinned<HeapBackend>>>, Fd>;
    let imageLives = true;
    try {
      let result: true | ThrownSysErrorError;
      try {
        borrow(image.file.value).writeAll(bytes);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
      if (result instanceof ThrownSysErrorError) continue;
      outMap.inner.tryReserve(1);
      imageLives = false;
      const self = image.keep(ownDrop);
      outMap.putAssumeCapacity<typeof OfBytes3>(url, kept(self.asSlice()));
    } finally {
      if (imageLives) dropTmpfileGenericPathHeapBackendU8StyleFalseFd(image);
    }
  }
}

function runCommandRenderMarkdownFileAndExit(path: Bytes): never {
  "use inline";
  // Render in a function that returns so its pooled buffers are dropped
  // before `exit`; LeakSanitizer reports them otherwise.
  const code = runCommandRenderMarkdownFile(path);
  exit(code);
}

/** Width of stdout's terminal in columns. Uses `COLUMNS` if it's set, then asks the terminal, then falls back to 80. */
export function runCommandColumnsOfStdout(): u16 {
  // Honor COLUMNS so piped output and tests can pin a width.
  const env = getenvZ(zStrFromSliceWithNul(letters("COLUMNS\u0000")));
  if (env !== null) {
    const result = caught((): u16 => parseInt(env, 10, u16TryFromTryFrom, u16TryFromWide), ThrownParseIntError);
    if (!(result instanceof ThrownParseIntError)) {
      const n = result as u16;
      if (n > 0) return n;
    }
  }
  const size = fileWinsize(fileFrom(fdStdout()));
  if (size !== null && size.col > 0) return size.col;
  return 80;
}

/** Renders `path` to stdout. Returns the process exit code. */
function runCommandRenderMarkdownFile(path: Bytes): u32 {
  const result = caught((): Pinned<Buf> => File.readFromFd(fdCwd(), path), ThrownSysErrorError);
  if (result instanceof ThrownSysErrorError) {
    const err = result.error;
    printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: ${displayed(err)}\n`);
    flush();
    return 1;
  }
  const bytes = result as Pinned<Buf>;
  const contents = bytes;
  // Theme selection: colors when stdout is a TTY (or forced on),
  // hyperlinks when colors are on. Light/dark detected from env.
  const colors = enableAnsiColorsStdout();
  const columns = runCommandColumnsOfStdout();
  const isTty = isStdoutTty();
  const kittyGraphics = colors && isTty && detectKittyGraphics();
  const mdOpts = pinned(OPTIONS_TERMINAL.copy());
  // Pre-scan for http(s) image URLs so Kitty can display them
  // inline. Only runs when kitty_graphics is on and the document
  // actually contains an image marker — otherwise the whole block
  // is a no-op.
  const remoteMap = pinned(StringHashMap.default2<Bytes, typeof OfBytes3>(OfBytes3));
  if (kittyGraphics && contains(contents.bytes(), letters("!["))) runCommandPrefetchRemoteImages(contents.bytes(), mdOpts, remoteMap);
  // Relative image paths in the markdown should resolve against
  // the document's directory, not the process cwd — otherwise
  // `bun ./docs/README.md` from `/home/user` can't find `./img.png`
  // that sits next to README.md.
  const cwdBuf = pinned(pathBufferPoolGet());
  try {
    const orNull2: Bytes | null = orNull(() => getcwdZ(cwdBuf.buf), ThrownSysErrorError);
    let resolved: Pinned<GenericPath<Pinned<HeapBackend>>> | null;
    if (orNull2 !== null) {
      try {
        resolved = GenericPath.resolve([orNull2, path]).checkLen();
      } catch (e) {
        if (!(e instanceof ThrownNameTooLong)) throw e;
        resolved = null;
      }
    } else {
      resolved = null;
    }
    // If the absolute path is too long, the relative path can still be opened.
    const bytes = resolved !== null ? resolved.asSlice() : null;
    const absMdPath = bytes ?? path;
    const dir = dirnameOrRoot(absMdPath);
    const imageBaseDir = dir.length !== 0 ? dir : letters(".");
    const theme = pinned(
      new Theme(
        detectLightBackground(),
        columns,
        colors,
        /* hyperlinks */ colors && isTty,
        kittyGraphics,
        /* remoteImagePaths */ remoteMap.count() > 0 ? remoteMap : null,
        imageBaseDir,
      ),
    );
    const render = renderToAnsi(contents.bytes(), mdOpts, theme);
    if (render instanceof ThrownParserParserError && render.error === ParserError.OutOfMemory) unreachable();
    if (render instanceof ThrownParserParserError && render.error === ParserError.StackOverflow) {
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}: markdown rendering exceeded the stack \xe2\x80\x94 input is too deeply nested\n`,
      );
      flush();
      return 1;
    }
    if (render instanceof ThrownParserParserError || render === null) {
      printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: failed to render markdown\n`);
      flush();
      return 1;
    }
    if (!(!(render instanceof ThrownParserParserError) && render !== null)) unreachable();
    const r = render as Bytes;
    let result: true | ThrownErrorError;
    try {
      writer().writeAll(r);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      result = e;
    }
    flush();
    // Temp files prefetchRemoteImages() wrote are deliberately NOT
    // unlinked here. Output.flush() only guarantees the APC bytes
    // reached the terminal's PTY ring buffer — Kitty reads the file
    // asynchronously from its own event loop, so unlinking inside
    // this process races Kitty's open() and typically drops images
    // silently (q=2 suppresses the error). System tmp cleanup
    // (systemd-tmpfiles, /tmp reboot wipe) eventually removes the
    // bun-md-*.png files, which are small (~100KB each) and rare.
    return 0;
  } finally {
    cwdBuf.drop();
  }
}

/**
 * Shell-completion entries for `bun run`. Called from
 * `cli_body::bunGetcompletes`.
 */
export function runCommandCompletions<KIND extends Exact<Filter>>(
  ctx: ContextData,
  defaultCompletions: Lasting<Bytes[]> | null,
  rejectList: Lasting<Bytes[]>,
  kind: KIND,
): Pinned<ShellCompletions> {
  const shellOut = ShellCompletions.default();
  if (kind !== Filter.ScriptExclude) {
    if (defaultCompletions !== null) {
      shellOut.commands = { kind: CowKind.Borrowed, value: defaultCompletions } as Cow<Lasting<Bytes[]>, Pinned<Vec<Bytes>>>;
    }
  }
  const args = pinned(ctx.args.clone());
  const result = caught(() => Transpiler.init(ctx.log, args, undefined), ThrownBundlerErrorError);
  if (!!(result instanceof ThrownBundlerErrorError)) return shellOut;
  const thisTranspiler = result as Transpiler;
  thisTranspiler.options.env.behavior = DOT_ENV_BEHAVIOR_LoadAll;
  thisTranspiler.options.env.prefix = NOTHING;
  thisTranspiler.env!.quiet = true;
  thisTranspiler.resolver.careAboutBinFolder = true;
  thisTranspiler.resolver.careAboutScripts = true;
  thisTranspiler.resolver.storeFd = true;
  thisTranspiler.configureLinker();
  const topLevelDir = ResolverFileSystem.get().topLevelDir();
  let backRef: BackRef<Pinned<DirInfo>, Pinned<DirInfo>> | null | undefined;
  try {
    backRef = thisTranspiler.resolver.readDirInfo(topLevelDir);
  } catch (e) {
    if (!(e instanceof ThrownResolverErrorError)) throw e;
    backRef = undefined;
  }
  const rootDirInfo = backRef !== undefined ? backRef : null;
  if (rootDirInfo === null) {
    thisTranspiler.resolver.careAboutBinFolder = false;
    thisTranspiler.resolver.careAboutScripts = false;
    return shellOut;
  }
  thisTranspiler.env!.loadProcess();
  const nodeEnv = thisTranspiler.env!.get(letters("NODE_ENV"));
  if (nodeEnv !== null) {
    if (isText(nodeEnv, "production")) thisTranspiler.options.production = true;
  }
  const shell = thisTranspiler.env!.get(letters("SHELL"));
  if (shell !== null) shellOut.shell = shellFromEnv(shell);
  const results = pinned(ArrayHashMap.new<Bytes, true, AutoContext, typeof AutoContext>(AutoContext));
  const descriptions = pinned(new Vec<Bytes>());
  if ((kind as Filter) !== Filter.ScriptExclude) {
    if (defaultCompletions !== null) {
      results.ensureUnusedCapacity(defaultCompletions.length);
      for (const defaultCompletion of defaultCompletions) pinned(results.getOrPutTrue(kept(defaultCompletion)));
    }
  }
  if ((kind as Filter) === Filter.Bin || (kind as Filter) === Filter.All || (kind as Filter) === Filter.AllPlusBunJs) {
    for (const binPath of Resolver.binDirs().all()) {
      let backRef: BackRef<Pinned<DirInfo>, Pinned<DirInfo>> | null | undefined;
      try {
        backRef = thisTranspiler.resolver.readDirInfo(binPath);
      } catch (e) {
        if (!(e instanceof ThrownResolverErrorError)) throw e;
        backRef = undefined;
      }
      const binDir = backRef !== undefined ? backRef : null;
      if (binDir !== null) {
        const entries = binDir.get<Pinned<DirInfo>>().getEntriesConst();
        if (entries !== null) {
          // `.data` iteration must hold `entriesMutex`
          // (uncontended on this single-threaded CLI path).
          const entriesLock = ResolverFileSystem.get().fs.entriesMutex.lockGuard();
          try {
            const iterator = pinned(entries.filled().data.values());
            for (let value = iterator.next(); value !== null; value = iterator.next()) {
              if (value.kind(ResolverFileSystem.get().fs, true) === EntryKind.File) {
                const base = value.base();
                const path = pinned(GenericPath.fromParts([value.dir, base]));
                if (!isExecutableFilePath(path.asSlice())) continue;
                // we need to dupe because the string may point to a pointer that only exists in the current scope
                let bytes: Bytes | ThrownResolverErrorError;
                try {
                  filenameStoreInstance();
                  bytes = filenameStoreAppendSlice(true, base);
                } catch (e) {
                  if (!(e instanceof ThrownResolverErrorError)) throw e;
                  bytes = e;
                }
                if (!!(bytes instanceof ThrownResolverErrorError)) continue;
                const appended = bytes as Bytes;
                pinned(results.getOrPutTrue(kept(appended)));
              }
            }
          } finally {
            mutexGuardDrop(entriesLock);
          }
        }
      }
    }
  }
  if ((kind as Filter) === Filter.AllPlusBunJs || (kind as Filter) === Filter.BunJs) {
    let backRef: BackRef<Pinned<DirInfo>, Pinned<DirInfo>> | null | undefined;
    try {
      backRef = thisTranspiler.resolver.readDirInfo(topLevelDir);
    } catch (e) {
      if (!(e instanceof ThrownResolverErrorError)) throw e;
      backRef = undefined;
    }
    const dirInfo = backRef !== undefined ? backRef : null;
    if (dirInfo !== null) {
      const entries = dirInfo.get<Pinned<DirInfo>>().getEntriesConst();
      if (entries !== null) {
        // `.data` iteration must hold `entriesMutex`
        // (uncontended on this single-threaded CLI path).
        const entriesLock = ResolverFileSystem.get().fs.entriesMutex.lockGuard();
        try {
          const iterator = pinned(entries.filled().data.values());
          for (let value = iterator.next(); value !== null; value = iterator.next()) {
            const name = value.base();
            if (
              name[0] !== ch(".") &&
              loaderCanBeRunByBun(thisTranspiler.options.loader(extension(name))) &&
              !contains(name, letters(".config")) &&
              !contains(name, letters(".d.ts")) &&
              !contains(name, letters(".d.mts")) &&
              !contains(name, letters(".d.cts")) &&
              value.kind(ResolverFileSystem.get().fs, true) === EntryKind.File
            ) {
              let bytes: Bytes | ThrownResolverErrorError;
              try {
                filenameStoreInstance();
                bytes = filenameStoreAppendSlice(true, name);
              } catch (e) {
                if (!(e instanceof ThrownResolverErrorError)) throw e;
                bytes = e;
              }
              if (!!(bytes instanceof ThrownResolverErrorError)) continue;
              const appended = bytes as Bytes;
              pinned(results.getOrPutTrue(kept(appended)));
            }
          }
        } finally {
          mutexGuardDrop(entriesLock);
        }
      }
    }
  }
  if (
    (kind as Filter) === Filter.ScriptExclude ||
    (kind as Filter) === Filter.Script ||
    (kind as Filter) === Filter.All ||
    (kind as Filter) === Filter.AllPlusBunJs ||
    (kind as Filter) === Filter.ScriptAndDescriptions
  ) {
    const packageJson = rootDirInfo.get<Pinned<DirInfo>>().enclosingPackageJson;
    if (packageJson !== null) {
      const scripts = packageJson.scripts;
      if (scripts !== null) {
        results.ensureUnusedCapacity(scripts.inner.count());
        if ((kind as Filter) === Filter.ScriptAndDescriptions) descriptions.reserve(scripts.inner.count());
        let maxDescriptionLen: usize = 20;
        const max = thisTranspiler.env!.get(letters("MAX_DESCRIPTION_LEN"));
        if (max !== null) {
          const result = caught((): usize => parseInt(max, 10, usizeTryFromTryFrom, usizeTryFromWide), ThrownParseIntError);
          if (!(result instanceof ThrownParseIntError)) {
            const maxLen = result as usize;
            maxDescriptionLen = maxLen;
          }
        }
        const keys = scripts.inner.getKeys();
        let keyI: usize = 0;
        outer: while (keyI < keys.length) {
          const key = keys[keyI];
          keyI++;
          if ((kind as Filter) === Filter.ScriptExclude) {
            for (const default_ of rejectList) if (isSame(default_, key)) continue outer;
          }
          // npm-style lifecycle hooks: a script named `pre<X>` or `post<X>` runs
          // automatically around `<X>`, so there's no reason to list it as a
          // completion target. But `prettier`, `prebuild`-with-no-`build`,
          // `postgres`, etc. are standalone scripts — keep them.
          if (startsWithText(key, "pre")) {
            if (scripts.contains(key.subarray(3))) continue;
          } else if (startsWithText(key, "post")) {
            if (scripts.contains(key.subarray(4))) continue;
          }
          // Capacity reserved by `ensureUnusedCapacity`
          // above; `assume_capacity` skips the grow check and
          // avoids a redundant alloc when the key is a duplicate.
          const entryItem = pinned(results.getOrPutAssumeCapacity(kept(key)));
          if ((kind as Filter) === Filter.ScriptAndDescriptions && maxDescriptionLen > 0) {
            let description = scripts.get(key)!;
            // When the command starts with something like
            // NODE_OPTIONS='--max-heap-size foo' bar
            // ^--------------------------------^ trim that
            // that way, you can see the real command that's being run
            if (description.length !== 0) {
              if (description.length !== 0 && startsWithText(description, "NODE_OPTIONS=")) {
                const i = immutableIndexOfChar(description, ch("="));
                if (i !== null) {
                  let delimiter: u8;
                  if (description.length > i + 1) {
                    const item = description[i + 1];
                    if (item === ch("'")) delimiter = ch("'");
                    else if (item === ch('"')) delimiter = ch('"');
                    else delimiter = ch(" ");
                    const delimiterOffset = delimiter === ch(" ") ? 1 : 2;
                    if (description.length > delimiterOffset + i) {
                      const j = immutableIndexOfChar(description.subarray(delimiterOffset + i), delimiter);
                      if (j !== null) description = trim(description.subarray(delimiterOffset + i + (j + 1)), letters(" "));
                    }
                  }
                }
              }
              if (description.length > maxDescriptionLen) description = description.subarray(0, maxDescriptionLen);
            }
            descriptions.insert(entryItem.index, description);
          }
        }
      }
    }
  }
  thisTranspiler.resolver.careAboutBinFolder = false;
  thisTranspiler.resolver.careAboutScripts = false;
  // `ShellCompletions` borrows the keys for `'static`: the arena never runs `Drop`.
  const results2 = alloc(results);
  const allKeys = mappedList<Bytes, Bytes>(results2.getKeys(), item => item);
  sortAsc(allKeys.all());
  shellOut.commands = { kind: CowKind.Borrowed, value: allocSliceCopy<Bytes>(allKeys.all()) } as Cow<Lasting<Bytes[]>, Pinned<Vec<Bytes>>>;
  shellOut.descriptions = { kind: CowKind.Borrowed, value: allocSliceCopy<Bytes>(descriptions.all()) } as Cow<
    Lasting<Bytes[]>,
    Pinned<Vec<Bytes>>
  >;
  return shellOut;
}

class ThrownBoxAstSource {
  constructor(readonly error: Pinned<Source>) {}
}
