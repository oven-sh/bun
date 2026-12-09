"use on demand";
import { Buf, concat, orderOfBytes, stripPrefixBytes, zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isAsciiDigit, isSame, isText, kept, startsWith, startsWithText } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, orNull, orderOf, unfailing, unreachable } from "../../../rust/core.ts";
import { Formatter, displayed } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { maxU64 } from "../../../rust/integers.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { boxed } from "../../../rust/pointers.ts";
import { parseI32 } from "../../../rust/rare.ts";
import { absent } from "../../../rust/system.ts";
import { beginOnce, endOnce } from "../../../rust/threads.ts";
import { Vec, only, pinned, roomy, sortPart } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { Relaxed, addressOfElement, catchUp, ch, i64, int, latin1, letters, load32, u64, wrapI64 } from "dough";
import { bunAotFindImportersOutsideRun, bunAotListsLaidAnewBetweenTestFiles } from "../../aot/interface/linked.ts";
import { Kind0, LOC_EMPTY, Log, type Source } from "../../ast/index.ts";
import {
  BUN_AOT_WRITES_PROGRAM_ALONE,
  BUN_DEBUG_TEST_AOT_PROGRAM_FILE,
  BUN_DEBUG_TEST_AOT_WORDS,
  BUN_JSC_LOGAOTPHASETIMES,
  NODE_CHANNEL_FD,
} from "../../bun-core/env-var.ts";
import { ThrownErrorError } from "../../bun-core/error.ts";
import { ThrownParseIntError, parseInt } from "../../bun-core/fmt.ts";
import { handleOom2, startTime } from "../../bun-core/global.ts";
import { Destination, enableAnsiColorsStderr, enableAnsiColorsStdout, errGeneric, printTo } from "../../bun-core/output.ts";
import { contains, immutableIndexOfChar, indexOf, indexOfCharUsize, split } from "../../bun-core/string/immutable.ts";
import {
  type Fd,
  OfBridgeVecU8AsWrite_2,
  WriteWriteFmt,
  argv,
  argvIntoIter,
  bunOptionsArgc,
  fdCwd,
  fdFromNative,
  replaceRestartArguments,
  zBoxAsZstr,
  zBoxFromBytes,
  zStrFromSliceWithNul,
  zStrToZbox,
} from "../../bun-core/util.ts";
import { FileMap } from "../../bundler/bundle-v2.ts";
import type { MultiArrayListWatchItem } from "../../collections/index.ts";
import { u32TryFromTryFrom, u32TryFromWide, vecU8CmpOrd } from "../../common/answers.ts";
import type { OfBytes3 } from "../../common/manuals.ts";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import { buildId as buildIdBuildId, writeHexadecimal } from "../../crash-handler/build-id.ts";
import {
  DOT_ENV_BEHAVIOR_LoadAllWithoutInlining,
  type EnvLoaderMap,
  HAS_NO_CLEAR_SCREEN_CLI_FLAG,
  instance,
} from "../../dotenv/env-loader.ts";
import { ThrownSystemErrno } from "../../errno/linux-errno.ts";
import { JEST_GLOBALS, Jest } from "../../js-parser/parser.ts";
import type { VirtualMachine } from "../../jsc/virtual-machine.ts";
import { CowKind } from "../../model/alloc/borrow.ts";
import { BTreeSet } from "../../model/alloc/collections/btree/set.ts";
import { appendTo } from "../../model/ast.ts";
import { exit } from "../../model/core.ts";
import type { BoundedArrayAligned } from "../../model/core/bounded-array.ts";
import { flush, writer } from "../../model/core/output.ts";
import { RSplitN } from "../../model/core/slice/iter.ts";
import { execSelf, fastRandom, getenvZ, reloadProcess, selfExePath } from "../../model/core/util.ts";
import { nanoTimestamp } from "../../model/core/util/time.ts";
import { isCompiledModule } from "../../model/jsc/compiled-program.ts";
import { addToEnvironment, exitOrWaitForChange } from "../../model/runtime/cli/run-compiled.ts";
import { borrow } from "../../model/sys/file.ts";
import { newMmap } from "../../model/sys/mmap.ts";
import { start as watcherImplStart } from "../../model/watcher/watcher-impl.ts";
import { type ContextData, HotReload, TestGlobals } from "../../options-types/context.ts";
import { FileSystem as PathsFileSystem, bunPathsStripPrefix, withoutTrailingSep } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import { toPortable } from "../../paths/portable.ts";
import { FileSystem as ResolverFileSystem, RealFS } from "../../resolver/index.ts";
import { workingDirectory } from "./check-command.ts";
import { type CompileProduct, CompileProductKind, RequestOrigin } from "./compile-command.ts";
import { compileFromContext } from "./compile-command/command.ts";
import { type CompileFailure, ThrownCompileFailure } from "./compile-command/failure.ts";
import { exitWithFailure, printFailure, printLog } from "./compile-command/printing.ts";
import { ThrownRuntimeErrorError, errorName as runtimeErrorErrorName } from "../error.ts";
import { toNative } from "../../sema/driver/host.ts";
import { StandaloneModuleGraph } from "../../standalone-graph/compiled-program.ts";
import { ThrownStandaloneGraphErrorError, errorName as standaloneGraphErrorErrorName } from "../../standalone-graph/error.ts";
import { File as CloseOnForkFile } from "../../sys/close-on-fork.ts";
import { type SysErrorError, ThrownSysErrorError } from "../../sys/error.ts";
import { File as SysFileFile } from "../../sys/file.ts";
import {
  CREAT,
  EXCL,
  MemfdFlags,
  O_CLOEXEC,
  RDWR,
  TRUNC,
  WRONLY,
  canUseMemfd,
  chdir,
  close,
  isRegularFile,
  memfdCreate,
  openat,
  pread,
  pwrite,
  stat,
  unlinkat,
} from "../../sys/index.ts";
import { GuardedBy, GuardedBy2 } from "../../threading/guarded.ts";
import { runRemovableBody2 } from "../../trim/removable-features/index.ts";
import { ThrownWatcherErrorError, errorName as watcherErrorErrorName } from "../../watcher/error.ts";
import { type OwnedWatcher, type WatchEvent, WatcherContext, WatcherImplWatcher } from "../../watcher/watcher.ts";
import { hash as wyhashHash } from "../../wyhash/index.ts";

const BIN_SH_CASE: Bytes = letters('#!/bin/sh\ncase "$0" in /*) file="$0";; *) file="$PWD/$0";; esac\n');

const AOT_PROGRAM_FILE: Bytes = letters('\' --aot-program-file="$file" --aot-program-argv0="$0" "$@"\n');

const EXPORT_BUN_FEATURE: Bytes = letters(
  'export BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING="${BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING-launcher}"\n',
);

class RestartOnChangeAsWatcherContext extends WatcherContext {
  onFileUpdate(
    a: Lasting<WatchEvent[]>,
    b: Lasting<Bytes[]>,
    c: Pinned<MultiArrayListWatchItem>,
    d: Pinned<BoundedArrayAligned<u32, 8096>>,
  ): void {
    restartOnChangeOnFileUpdate(a, b, c, d);
  }
}

const IS_FROM_DESCRIPTOR: Lasting<boolean[]> = only<boolean>(false);

const GRAPH_DESCRIPTOR: Lasting<(i32 | null)[]> = only<i32 | null>(null);

const IS_CHECKED: Lasting<boolean[]> = only<boolean>(false);

const FILES_OF_CHECK: Lasting<(Pinned<Vec<Bytes>> | null)[]> = only<Pinned<Vec<Bytes>> | null>(null);

const CLEARS_TERMINAL: Lasting<boolean[]> = only<boolean>(false);

const RUNNING_TEST_FILE: Pinned<GuardedBy<Pinned<Buf>, Buf>> = GuardedBy.new<Pinned<Buf>, Buf>(pinned(new Buf()));

const REFUSED_CHANGES: Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>> = GuardedBy.new<
  Pinned<Vec<Pinned<Buf>>>,
  Vec<Pinned<Buf>>
>(pinned(new Vec<Pinned<Buf>>()));

const FILES_RUN_FROM_SOURCE: Pinned<GuardedBy<Pinned<BTreeSet<Pinned<Buf>>>, BTreeSet<Pinned<Buf>>>> = GuardedBy.new<
  Pinned<BTreeSet<Pinned<Buf>>>,
  BTreeSet<Pinned<Buf>>
>(pinned(new BTreeSet<Pinned<Buf>>(new Vec<Pinned<Vec<Pinned<Buf>>>>(), 0)));

const FILES_THAT_KEPT_THEIR_RUN: Pinned<GuardedBy<Pinned<BTreeSet<Pinned<Buf>>>, BTreeSet<Pinned<Buf>>>> = GuardedBy.new<
  Pinned<BTreeSet<Pinned<Buf>>>,
  BTreeSet<Pinned<Buf>>
>(pinned(new BTreeSet<Pinned<Buf>>(new Vec<Pinned<Vec<Pinned<Buf>>>>(), 0)));

/** The newest line of `REFUSED_CHANGES` that the running test file has made, without its end. It is kept also where the list is full or has the line. */
const NEWEST_REFUSAL_OF_RUNNING_TEST_FILE: Pinned<GuardedBy<Pinned<Buf>, Buf>> = GuardedBy.new<Pinned<Buf>, Buf>(pinned(new Buf()));

const MAX_LISTED_REFUSED_CHANGES: usize = 100;

const CRASH_REPORT: Lasting<(Bytes | null)[]> = only<Bytes | null>(null);

/** The entry points that stand in for what the runner does and no file of the run spells. */
const STAND_IN: Pinned<GuardedBy2<Pinned<FileMap> | null>> = GuardedBy2.new<Pinned<FileMap> | null>(null);

export const enum NonFileTargetKind {
  PackageScript,
  SeveralProcesses,
  Executable,
  ShellScript,
}
export type NonFileTarget =
  | { readonly kind: NonFileTargetKind.PackageScript; readonly value: Bytes }
  | { readonly kind: NonFileTargetKind.SeveralProcesses }
  | { readonly kind: NonFileTargetKind.Executable; readonly value: Bytes }
  | { readonly kind: NonFileTargetKind.ShellScript; readonly value: Bytes };

export function isRequested(ctx: ContextData): boolean {
  "use inline";
  return !runsCompiledCode() && !ctx.bundlerOptions.compile && ctx.bundlerOptions.aot !== null && ctx.bundlerOptions.aot.runsInPlace;
}

export function reject(ctx: ContextData, target: NonFileTarget): void {
  "use inline";
  if (isRequested(ctx)) exitNonFileTarget(target);
}

function exitNonFileTarget(target: NonFileTarget): never {
  "use cold";
  switch (target.kind) {
    case NonFileTargetKind.PackageScript: {
      const name = target.value;
      errGeneric("--aot does not apply to a package.json script ({}). It compiles a file: put --aot on the bun command inside the script", [
        asUtf8(name),
      ]);
      break;
    }
    case NonFileTargetKind.SeveralProcesses:
      errGeneric(
        "--aot does not apply to the processes that --filter, --workspaces, --parallel and --sequential start. Put --aot on the bun command inside the scripts",
      );
      break;
    case NonFileTargetKind.Executable: {
      const path = target.value;
      errGeneric("--aot does not apply to an executable ({}). It compiles a JavaScript or TypeScript file", [asUtf8(path)]);
      break;
    }
    case NonFileTargetKind.ShellScript: {
      const path = target.value;
      errGeneric("--aot does not apply to a shell script ({}). It compiles a JavaScript or TypeScript file", [asUtf8(path)]);
      break;
    }
  }
  exit(1);
}

/** The build reads the entry point at `path` from memory. A file on disk would be shared by every run in the folder. */
export function setStandIn(path: Bytes, text: Bytes): void {
  // The word `TestRunShowsStandIn:1`, for tests that read it.
  if (numberBehindWord(letters("TestRunShowsStandIn:")) === 1) {
    printTo(Destination.Stderr, `AOT stand-in | ${asUtf8(path)}\n${asUtf8(text)}AOT stand-in ends\n`);
  }
  const key = pinned(keyOfStandIn(path));
  const files = pinned(FileMap.default());
  {
    using made = STAND_IN.lock();
    const earlier = made.unsynchronizedValue;
    if (earlier !== null) {
      const iterator = pinned(earlier.map.inner.iter());
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        const [key, text] = next;
        files.map.put<typeof OfBytes3>(key, kept(text));
        handleOom2(true);
      }
    }
  }
  files.map.put<typeof OfBytes3>(key.bytes(), kept(text));
  handleOom2(true);
  // It lives as long as the build, which is the last thing the process does.
  using made = STAND_IN.lock();
  made.unsynchronizedValue = files;
}

function keyOfStandIn(path: Bytes): Buf {
  const key = FileMap.key(path);
  const buf: Pinned<Buf> = key.kind === CowKind.Borrowed ? Buf.of(key.value) : key.value;
  return buf.moved();
}

function makeStandInForGlobalsOfVitest(): Bytes {
  const text = pinned(Buf.ofText('const value = process.argv.at(-1)!;\nif (value === "\\0never") {\n'));
  for (const name of JEST_GLOBALS) {
    if (Jest.isOfBunOnly(name)) continue;
    text.addText("  (globalThis as any).");
    text.addText(name);
    text.addText(" = JSON.parse(value);\n");
  }
  text.addShort(0xa7dn, 2);
  // The name of the module. No file is there.
  const path = pinned(GenericPath.fromTopLevelDir());
  path.push(letters("node_modules/.cache/bun-test-globals-of-vitest.ts"));
  setStandIn(path.asSlice(), text.bytes());
  return kept(path.asSlice());
}

export function filesInMemory(): Pinned<FileMap> | null {
  using made = STAND_IN.lock();
  return made.unsynchronizedValue;
}

export function start(ctx: ContextData, entryPoints: Pinned<Vec<Bytes>>, testFileCount: usize): never {
  "use cold";
  const iterator = argvIntoIter(argv());
  const typed = pinned(new Vec<Bytes>());
  let count = 0;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (!(count++ >= 1 + bunOptionsArgc())) continue;
    typed.push(next);
  }
  const ownCount = Math.max(typed.length - ctx.passthrough.length, 0);
  const hasGlobalsOfVitest = ctx.testOptions.globals === TestGlobals.Vitest;
  const sharesProcess = ctx.testOptions.isolateModules;
  const aot = ctx.bundlerOptions.aot;
  if (aot !== null) {
    aot.hasGlobalsOfVitest = hasGlobalsOfVitest;
    if (sharesProcess) {
      const replaced = aot.replacedByTests.builtins;
      replaced.add(bunAotListsLaidAnewBetweenTestFiles().all());
      sortPart(replaced.room, 0, replaced.length, (x, y) => orderOf(x, y));
      replaced.dedup((x, y) => x === y);
    }
  }
  const aot2 = ctx.bundlerOptions.aot;
  const checksOnly = aot2 !== null && aot2.checksOnly;
  const watched = ctx.debug.hotReload === HotReload.Watch ? WatchedFiles.start(entryPoints.all()) : null;
  const aot3 = ctx.bundlerOptions.aot;
  if (watched !== null && aot3 !== null) {
    aot3.beforeRead = (path: Bytes): void => {
      watched.addReadFile(path);
    };
  }
  const saidBeforeTheBuild = Log.init();
  appendTo(ctx.logMut(), saidBeforeTheBuild);
  if (hasGlobalsOfVitest) entryPoints.push(makeStandInForGlobalsOfVitest());
  ctx.args.entryPoints.become(entryPoints);
  ctx.bundlerOptions.compile = true;
  ctx.bundlerOptions.inlineEntrypointImportMetaMain = true;
  ctx.bundlerOptions.outfile = letters("program");
  // `bun run` and `bun test` put no value in place of `process.env.NODE_ENV`: the program may store another.
  ctx.bundlerOptions.envBehavior = DOT_ENV_BEHAVIOR_LoadAllWithoutInlining;
  const product: CompileProduct = checksOnly ? { kind: CompileProductKind.ReportsOnly } : { kind: CompileProductKind.UnnamedFile };
  const result = caught(() => compileFromContext(ctx, product), ThrownRuntimeErrorError);
  if (result instanceof ThrownRuntimeErrorError) {
    const error = result.error;
    printLog(saidBeforeTheBuild);
    printLog(ctx.logRef());
    errGeneric("{}", [asUtf8(bytesOf(runtimeErrorErrorName(error)))]);
    exitOrWaitForChange(watched);
  }
  if (result instanceof ThrownCompileFailure) {
    const failure = result.error;
    const log = ctx.logMut();
    if (!log.hasErrors()) log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, "the build failed");
    const target = ctx.bundlerOptions.compileTarget;
    printLog(saidBeforeTheBuild);
    printFailure(ctx.logRef(), RequestOrigin.BuildFlag, target, failure);
    exitOrWaitForChange(watched);
  }
  if (!!(result instanceof ThrownCompileFailure)) unreachable();
  // A program forked this process, and what goes to its stderr is the program's to read. One that reads nothing would leave it waiting in write().
  if (NODE_CHANNEL_FD.get() !== null) {
    const log = ctx.logMut();
    const messages = log.msgs;
    messages.retain(message => message.kind === Kind0.Err);
  }
  printLog(ctx.logRef());
  // A run from the sources has no image to say which names the files add to built-in objects.
  const unnamedFile = result.unnamedFile;
  const program: Program | null = unnamedFile !== null ? { kind: ProgramKind.Written, value: unnamedFile } : null;
  const namesAdded: Lasting<[u32, Pinned<Buf>][]> = program !== null ? [] : result.namesAddedToBuiltins.all();
  const checkResult: Pinned<Buf> | null = watched !== null || namesAdded.length !== 0 ? writeCheckResult(watched, namesAdded) : null;
  const handover =
    program !== null
      ? new Handover(GRAPH_FLAG, program, checkResult !== null ? checkResult.bytes() : NOTHING)
      : new Handover(CHECKED_FLAG, checkResult !== null ? { kind: ProgramKind.Bytes, value: checkResult.bytes() } : null, OF_TEXT_TABLE);
  logWhatIsHandedOver(ctx, testFileCount, handover);
  const originalCwd = ctx.originalCwd;
  runCompiledHandOver(typed.all(), ownCount, handover, originalCwd);
}

/**
 * With a word of `BUN_DEBUG_TEST_AOT_WORDS` that begins with `TestRun`, or with `BUN_JSC_logAOTPhaseTimes`: what the build of a test
 * run hands over, in one line. The hash tells two programs apart.
 */
function logWhatIsHandedOver(ctx: ContextData, testFileCount: usize, handover: Handover): void {
  const words = BUN_DEBUG_TEST_AOT_WORDS.getNotEmpty();
  let isAsked: boolean;
  if (words !== null) {
    const iterator = split(words, letters(","));
    let found: boolean = false;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (startsWithText(next, "TestRun")) {
        found = true;
        break;
      }
    }
    isAsked = found;
  } else {
    isAsked = false;
  }
  const aot = ctx.bundlerOptions.aot;
  if (!(isAsked || BUN_JSC_LOGAOTPHASETIMES.get() === true) || !(aot !== null && aot.runsTests)) return;
  if (isSame(handover.flag, GRAPH_FLAG)) {
    printTo(Destination.Stderr, `AOT test run | one program | test files ${testFileCount}\n`);
  }
  if (isText(handover.flag, "--aot-graph-fd=")) {
    const runCompiledProgram = handover.program;
    const x = runCompiledProgram !== null ? programLengthAndHash(runCompiledProgram) : [0, 0n];
    const length = x[0];
    const hash = x[1];
    const how = Formatter.with(1761607712, 16, null);
    printTo(
      Destination.Stderr,
      `AOT test run | the program | test files compiled ${testFileCount} | ${length} bytes | hash ${how.number(hash.toString(16), "0x")}\n`,
    );
    return;
  }
  printTo(Destination.Stderr, `AOT test run | no program\n`);
}

/**
 * With `BUN_JSC_logAOTPhaseTimes`: how long after the process began it has come this far. The stages of the compiler time
 * themselves. This is for what lies in front of the build, and behind it up to the first result.
 */
export function logStepOfTestRun(step: string): void {
  if (BUN_JSC_LOGAOTPHASETIMES.get() === true) {
    const elapsed = nanoTimestamp().sub(startTime());
    printTo(Destination.Stderr, `AOT test run step | ${step} | at ${elapsed.sdiv(new Wide(0xf4240n, 0n)).signedText()} ms\n`);
  }
}

/** The same, the first time that the run reaches the step. */
export function logFirstTimeInTestRun(step: string): void {
  if (BUN_JSC_LOGAOTPHASETIMES.get() !== true) return;
  const reached = REACHED.lock();
  let reachedLives = true;
  try {
    if (reached.unsynchronizedValue.all().includes(step)) return;
    reached.unsynchronizedValue.push(step);
    reachedLives = false;
    reached.drop();
    logStepOfTestRun(`${step}`);
    return;
  } finally {
    if (reachedLives) reached.drop();
  }
}

const REACHED: Pinned<GuardedBy<Pinned<Vec<string>>, never>> = GuardedBy.new<Pinned<Vec<string>>, never>(pinned(new Vec<string>()));

/** Resetting the kernel's peak RSS loses it, so record it here first. Returns the peak so far. */
export function recordPeakRssKb(kilobytes: u64): u64 {
  "use inline";
  let was = PEAK_BEFORE_RESETS[0];
  let isDone = false;
  while (!isDone) {
    const old = Relaxed.compareExchange(PEAK_BEFORE_RESETS, 0, was, maxU64(was, kilobytes));
    isDone = old === was;
    was = old;
  }
  return maxU64(was, kilobytes);
}

const PEAK_BEFORE_RESETS: Lasting<u64[]> = only<u64>(0n);

export function logsAccounts(): boolean {
  return BUN_JSC_LOGAOTPHASETIMES.get() === true;
}

function numberBehindWord(prefix: Bytes): u32 | null {
  const words2 = BUN_DEBUG_TEST_AOT_WORDS.getNotEmpty();
  if (words2 === null) return null;
  const words = split(words2, letters(","));
  let found: Bytes | null = null;
  for (let next = words.iteratorNext(); next !== null; next = words.iteratorNext()) {
    const rest = stripPrefixBytes(next, prefix);
    if (rest !== null) {
      found = rest;
      break;
    }
  }
  const digits = found;
  if (digits === null) return null;
  return orNull(() => parseInt<u32>(digits, 10, u32TryFromTryFrom, u32TryFromWide), ThrownParseIntError);
}

function runCompiledHandOver(typed: Lasting<Bytes[]>, ownCount: usize, handover: Handover, originalCwd: Bytes | null): never {
  // `bun run`: the one loader of the process has read the files, for the run command where it looked for a script, else for the build.
  const loader = instance();
  if (loader !== undefined && !HAS_HANDED_ON_ENVIRONMENT[0]) handOnEnvironment(loader!.map);
  startSecondProcess(typed, ownCount, handover, originalCwd);
}

export class WatchedFiles implements Value {
  constructor(
    readonly watcher: Pinned<OwnedWatcher>,
    readonly workingDirectory: Pinned<Buf>,
    readonly paths: Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>>,
  ) {}

  static start(entryPoints: Lasting<Bytes[]>): WatchedFiles {
    "use cold";
    decideWhetherToClearTerminal();
    const workingDirectory2 = pinned(workingDirectory());
    const buffer = pinned(workingDirectory2.clone());
    const directory = buffer.bytes();
    let started2: Pinned<OwnedWatcher> | ThrownWatcherErrorError;
    try {
      const init = WatcherImplWatcher.init(new RestartOnChangeAsWatcherContext(), directory);
      const f = (watcher: Pinned<OwnedWatcher>): Pinned<OwnedWatcher> => {
        let watcherLives = true;
        try {
          watcherImplStart(watcher.value);
          watcherLives = false;
          return watcher;
        } finally {
          if (watcherLives) watcher.drop();
        }
      };
      started2 = f(init);
    } catch (e) {
      if (!(e instanceof ThrownWatcherErrorError)) throw e;
      started2 = e;
    }
    const started = started2;
    let resultLives = true;
    try {
      if (started2 instanceof ThrownWatcherErrorError) {
        const error = started2.error;
        errGeneric("--watch could not start: {}", [watcherErrorErrorName(error)]);
        exit(1);
      }
      resultLives = false;
      const watched = boxed(
        new WatchedFiles(started2, workingDirectory2, GuardedBy.new<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>(new Vec<Pinned<Buf>>())),
      ).value;
      // They are not read if the options are wrong.
      const inMemory = filesInMemory();
      for (const entryPoint of entryPoints) if (!(inMemory !== null && inMemory.contains(entryPoint))) watched.add(entryPoint);
      return watched;
    } finally {
      if (resultLives && !(started instanceof ThrownWatcherErrorError)) started.drop();
    }
  }

  addReadFile(path: Bytes): void {
    if (!contains(path, letters("/node_modules/"))) this.add(toNative(path));
  }

  add(path: Bytes): void {
    const path2 = pinned(GenericPath.resolve([this.workingDirectory.bytes(), path]));
    this.watcher.value.addFileByPathSlow(path2.asSlice());
    using made = this.paths.lock();
    made.unsynchronizedValue.push(Buf.of(path2.asSlice()));
  }
}

function restartOnChangeOnFileUpdate(
  events: Lasting<WatchEvent[]>,
  given: Lasting<Bytes[]>,
  given2: Pinned<MultiArrayListWatchItem>,
  given3: Pinned<BoundedArrayAligned<u32, 8096>>,
): void {
  if (events.length === 0) return;
  flush();
  runRemovableBody2(
    () => {
      reloadProcess(CLEARS_TERMINAL[0], false);
    },
    () => {
      absent("bun_removable_features::state::abort_for_removed_feature");
    },
    293,
  );
}

export function decideWhetherToClearTerminal(): void {
  const keepsByDefault = !enableAnsiColorsStdout();
  const loader = instance();
  let keeps: boolean;
  if (loader !== undefined) {
    keeps = loader!.hasSetNoClearTerminalOnReload(keepsByDefault);
  } else {
    const isSet = HAS_NO_CLEAR_SCREEN_CLI_FLAG[0] !== null;
    catchUp();
    keeps = isSet ? HAS_NO_CLEAR_SCREEN_CLI_FLAG[0]! : keepsByDefault;
  }
  const given = !keeps;
  CLEARS_TERMINAL[0] = given;
}

/**
 * The files that the build has read, each with a zero byte behind it, and one more zero byte. Then the names: the holder and the
 * length of the name, four bytes each, and the name, which may hold any byte.
 */
function writeCheckResult(watched: WatchedFiles | null, namesAdded: Lasting<[u32, Pinned<Buf>][]>): Buf {
  let paths: Pinned<Vec<Pinned<Buf>>>;
  if (watched !== null) {
    using made = watched.paths.lock();
    paths = pinned(made.unsynchronizedValue.taken());
  } else {
    paths = new Vec<Pinned<Buf>>();
  }
  sortPart(paths.room, 0, paths.length, (x, y) => orderOfBytes(x.bytes(), y.bytes()));
  paths.dedup((x, y) => isSame(x.bytes(), y.bytes()));
  const result = pinned(new Buf());
  for (const path of paths.all()) {
    result.add(path.bytes());
    result.push(0);
  }
  result.push(0);
  for (const [holder, name] of namesAdded) {
    result.add32(holder);
    result.add32(name.length >>> 0);
    result.add(name.bytes());
  }
  return result.moved();
}

/** `CompileProduct.UnnamedFile` */
export class WrittenProgram implements Value {
  constructor(
    readonly descriptor: Fd,
    readonly length: usize,
  ) {}
}

const enum ProgramKind {
  Bytes,
  Written,
}
type Program =
  { readonly kind: ProgramKind.Bytes; readonly value: Bytes } | { readonly kind: ProgramKind.Written; readonly value: WrittenProgram };

function programLengthAndHash(self: Program): [usize, u64] {
  if (self.kind === ProgramKind.Bytes) {
    const bytes = self.value;
    return [bytes.length, wyhashHash(bytes)];
  }
  const { descriptor, length } = self.value;
  const access = 1 as i32;
  const flags = 1 as i32;
  const mapped = caught(() => newMmap(length, access, flags, descriptor, 0n), ThrownSysErrorError);
  const hash = !(mapped instanceof ThrownSysErrorError) ? wyhashHash(mapped!) : 0n;
  return [length, hash];
}

class Handover implements Value {
  constructor(
    readonly flag: Bytes,
    readonly program: Program | null,
    /** The check result after a graph. */
    readonly bytesAfter: Bytes,
  ) {}
}

export const GRAPH_FLAG: Bytes = bytesOf("--aot-graph-fd=");

const CHECKED_FLAG: Bytes = bytesOf("--aot-checked=");

const NO_DESCRIPTOR: Bytes = bytesOf("-");

export function printFailureAndExit(ctx: ContextData, failure: CompileFailure): never {
  "use cold";
  exitWithFailure(ctx.logRef(), RequestOrigin.BuildFlag, ctx.bundlerOptions.compileTarget, failure);
}

function temporaryPath(directory: Bytes): Bytes {
  const nameBuffer = zeros(64);
  const name = unfailing(() => PathsFileSystem.tmpname(letters("bun-program"), nameBuffer, fastRandom()), ThrownSystemErrno);
  const self = pinned(GenericPath.fromParts([directory, name]));
  return zStrToZbox(self.asSlice());
}

function createDeletedFile(directory: Bytes): Pinned<SysFileFile> {
  const path = temporaryPath(directory);
  const file = pinned(SysFileFile.fromFd(openat(fdCwd(), zBoxAsZstr(path), RDWR | CREAT | EXCL | O_CLOEXEC, 448)));
  let fileLives = true;
  try {
    unlinkat(fdCwd(), zBoxAsZstr(path));
    fileLives = false;
    return file;
  } finally {
    if (fileLives) file.drop();
  }
}

function programFileCmp(self: ProgramFile, other: ProgramFile): int {
  return orderOf(self, other);
}

/** Where the compiled program waits for the process that runs it, best first. */
const enum ProgramFile {
  Memfd,
  /** Not on macOS, which maps shared memory neither executable nor private. */
  SharedMemory,
  Deleted,
}

function createUnnamedFile(first: ProgramFile): [Pinned<SysFileFile>, ProgramFile] {
  if (first === ProgramFile.Memfd && canUseMemfd()) {
    const result = caught(() => memfdCreate(letters("bun-compiled-program"), MemfdFlags.Executable), ThrownSysErrorError);
    if (!(result instanceof ThrownSysErrorError)) {
      const descriptor = result as i32;
      return [SysFileFile.fromFd(descriptor), ProgramFile.Memfd];
    }
  }
  if (programFileCmp(first, ProgramFile.SharedMemory) <= 0) {
  }
  const file = createDeletedFile(RealFS.tmpdirPath());
  return [file, ProgramFile.Deleted];
}

function writeToUnnamedFile(parts: Lasting<Bytes[]>, first: ProgramFile): Fd {
  const bytes = BUN_DEBUG_TEST_AOT_PROGRAM_FILE.get();
  let first2: ProgramFile =
    bytes !== null && isText(bytes, "shared-memory")
      ? ProgramFile.SharedMemory
      : bytes !== null && isText(bytes, "deleted")
        ? ProgramFile.Deleted
        : first;
  let isLastTry: boolean = false;
  for (;;) {
    let error: Pinned<SysErrorError>;
    let kind: ProgramFile;
    let result: [Pinned<SysFileFile>, ProgramFile] | ThrownSysErrorError;
    try {
      result = createUnnamedFile(first2);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      result = e;
    }
    if (!(result instanceof ThrownSysErrorError)) {
      const [file, kind2] = result;
      let fileLives = true;
      try {
        const result = failureOf(() => writeToEmptyFile(file.handle, parts), ThrownSysErrorError);
        if (!(result instanceof ThrownSysErrorError)) {
          fileLives = false;
          return file.intoRaw();
        }
        // The kinds before it are passed over where they cannot be made.
        error = result.error;
        kind = kind2;
      } finally {
        if (fileLives) file.drop();
      }
    } else {
      const error2 = result.error;
      error = error2;
      kind = ProgramFile.Deleted;
    }
    if (isLastTry) throw new ThrownSysErrorError(error);
    isLastTry = true;
    // Memory can be full where the disk is not, and the disk where memory is not.
    first2 = kind === ProgramFile.Deleted ? ProgramFile.Memfd : ProgramFile.Deleted;
  }
}

/** `parts`, one behind the other. */
function writeToEmptyFile(descriptor: Fd, parts: Lasting<Bytes[]>): void {
  writeFromPosition(descriptor, 0n, parts);
}

function writeFromPosition(descriptor: Fd, position: i64, parts: Lasting<Bytes[]>): void {
  "use inline";
  for (const bytes of parts) {
    let bytes2 = bytes;
    while (bytes2.length !== 0) {
      const count = pwrite(descriptor, bytes2, position);
      bytes2 = bytes2.subarray(count);
      position = wrapI64(position + i64(count));
    }
  }
}

export function writeProgramOrExit(parts: Lasting<Bytes[]>): WrittenProgram {
  const result = caught(() => writeToUnnamedFile(parts, ProgramFile.Memfd), ThrownSysErrorError);
  if (!(result instanceof ThrownSysErrorError)) {
    const descriptor = result as i32;
    let length: usize = 0;
    for (const part of parts) length += part.length;
    return new WrittenProgram(descriptor, length);
  }
  exitWriteFailed(result.error);
}

function exitWriteFailed(error: Pinned<SysErrorError>): never {
  "use cold";
  errGeneric("--aot could not write the compiled program to a temporary file: {}", [displayed(error)]);
  exit(1);
}

function secondProcessArguments(typed: Lasting<Bytes[]>, ownCount: usize, handoverFlag: Bytes): Vec<Pinned<Buf>> {
  const modeFlag = positionFrom(0, ownCount, i => {
    const token = typed[i];
    return isText(token, "--aot") || isText(token, "--debug-aot");
  });
  const arguments_ = pinned(roomy<Pinned<Buf>>(typed.length + 1));
  if (modeFlag === null) arguments_.push(Buf.of(handoverFlag));
  for (let index = 0; index < typed.length; index++) {
    const token = typed[index];
    if (modeFlag === index) arguments_.push(Buf.of(handoverFlag));
    else arguments_.push(Buf.of(token));
  }
  return arguments_.moved();
}

function startSecondProcess(typed: Lasting<Bytes[]>, ownCount: usize, handover: Handover, originalCwd: Bytes | null): never {
  const after = handover.bytesAfter;
  const program = handover.program;
  let written: Fd | ThrownSysErrorError | null;
  if (program !== null) {
    try {
      const program2 = program;
      if (program2.kind === ProgramKind.Bytes) {
        const bytes = program2.value;
        written = writeToUnnamedFile([bytes, after], ProgramFile.Memfd);
      } else {
        const descriptor = program2.value.descriptor;
        writeFromPosition(descriptor, i64(program2.value.length), [after]);
        written = descriptor;
      }
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      written = e;
    }
  } else {
    written = null;
  }
  let descriptor: Fd | null;
  if (written === null) {
    descriptor = null;
  } else if (written !== null && !(written instanceof ThrownSysErrorError)) {
    descriptor = written;
  } else {
    if (!(written !== null && written instanceof ThrownSysErrorError)) unreachable();
    const error = written.error;
    exitWriteFailed(error);
  }
  const descriptorText = descriptor !== null ? String(descriptor) : null;
  const descriptorText2 = descriptorText !== null ? bytesOf(descriptorText) : NO_DESCRIPTOR;
  const arguments_ = pinned(secondProcessArguments(typed, ownCount, concat(handover.flag, descriptorText2).bytes()));
  const all = arguments_.all();
  const arguments_2 = pinned(new Vec<Bytes>());
  arguments_2.reserve(all.length);
  for (const item of all) arguments_2.push(item.bytes());
  const x = originalCwd !== null ? failureOf(() => chdir(zBoxAsZstr(zBoxFromBytes(originalCwd))), ThrownSysErrorError) : null;
  if (x !== null && x instanceof ThrownSysErrorError) {
    errGeneric("--aot could not start bun again: {}", [displayed(x.error)]);
    exit(1);
  }
  flush();
  const errno = execSelf(arguments_2.all(), descriptor);
  errGeneric("--aot could not start bun again: errno {}", [`${errno}`]);
  exit(1);
}

function parseDescriptor(text: Bytes): Fd | null {
  if (text.length === 0 || !text.every(x => isAsciiDigit(x))) return null;
  if (!isUtf8(text)) return null;
  const text2 = latin1(text);
  const i322 = parseI32(text2, 10);
  return i322 !== null ? fdFromNative(i322) : null;
}

export function useGraphDescriptor(text: Bytes): void {
  "use cold";
  if (StandaloneModuleGraph.getRef() !== null) return;
  const descriptor = parseDescriptor(text);
  if (descriptor === null) {
    errGeneric('--aot-graph-fd: "{}" is not a file descriptor', [asUtf8(text)]);
    exit(1);
  }
  const result = caught(() => StandaloneModuleGraph.fromDescriptor(descriptor), ThrownStandaloneGraphErrorError);
  if (!(result instanceof ThrownStandaloneGraphErrorError) && result !== null) {
    IS_FROM_DESCRIPTOR[0] = true;
    let isSet = false;
    const turn = beginOnce(addressOfElement(GRAPH_DESCRIPTOR, 0));
    try {
      if (GRAPH_DESCRIPTOR[0] === null) {
        GRAPH_DESCRIPTOR[0] = descriptor as i32 | null;
        isSet = true;
      }
    } finally {
      endOnce(turn);
    }
    rememberCheckResult((StandaloneModuleGraph.readAfterGraph(descriptor) ?? pinned(new Buf())).bytes());
    return;
  }
  let failure: string;
  if (!(result instanceof ThrownStandaloneGraphErrorError) && result === null) {
    failure = "empty";
  } else {
    if (!(result instanceof ThrownStandaloneGraphErrorError)) unreachable();
    const error = result.error;
    failure = standaloneGraphErrorErrorName(error);
  }
  errGeneric("--aot-graph-fd: the compiled program could not be read ({})", [failure]);
  exit(1);
}

export function writesProgramAlone(): boolean {
  "use inline";
  return (
    getenvZ(zStrFromSliceWithNul(letters("BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING\u0000"))) !== null &&
    BUN_AOT_WRITES_PROGRAM_ALONE.get() === true
  );
}

/** The program begins behind it, at the head of a page of any machine. */
export const ROOM_OF_LAUNCHER: usize = 64 * 0x400;

/** The file can be started as the executable could: a shell script at its head starts this Bun with the file. */
export function writeProgramAlone(directory: Fd, path: Bytes, program: Bytes, buildId: Bytes): void {
  let bun: Bytes;
  try {
    bun = selfExePath();
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    bun = zStrFromSliceWithNul(letters("bun\u0000"));
  }
  const iterator = split(bun, letters("'"));
  const parts = pinned(new Vec<Bytes>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) parts.push(next);
  const quoted = pinned(new Buf());
  let isFirst = true;
  for (const part of parts.all()) {
    if (!isFirst) quoted.addShort(0x27275c27n, 4);
    isFirst = false;
    quoted.add(part);
  }
  const launcher = pinned(concat(BIN_SH_CASE, EXPORT_BUN_FEATURE, letters("exec '"), quoted.bytes(), AOT_PROGRAM_FILE));
  launcher.resize(ROOM_OF_LAUNCHER - 16, 10);
  launcher.add(buildId);
  const flags = WRONLY | CREAT | TRUNC | O_CLOEXEC;
  const path2 = zBoxFromBytes(path);
  using file = CloseOnForkFile.openat(directory, zBoxAsZstr(path2), flags, 493);
  borrow(file.value).writeAll(launcher.bytes());
  borrow(file.value).writeAll(program);
}

/** The first word of the command line, with the path of the file. Behind it may stand `--aot-program-argv0=` with what was typed to start the file. */
export const PROGRAM_FILE_FLAG: Bytes = bytesOf("--aot-program-file=");

export function graph(): Pinned<StandaloneModuleGraph> | null {
  "use inline";
  if (!runsCompiledCode()) return null;
  return StandaloneModuleGraph.getRef();
}

/** The compiled program, to pass on to the workers of `bun test --parallel`. */
export function graphDescriptor(): Fd | null {
  "use inline";
  const isSet = GRAPH_DESCRIPTOR[0] !== null;
  catchUp();
  return isSet ? GRAPH_DESCRIPTOR[0]! : null;
}

/** Tells a worker of `bun test --parallel` where the compiled program is. */
export function graphFlagOfTestWorker(): Pinned<Buf> | null {
  "use inline";
  const descriptor = graphDescriptor();
  if (descriptor === null) return null;
  // A worker inherits the handle, as this process did.
  // After stdio and the channel to the coordinator.
  const number = 4;
  return concat(GRAPH_FLAG, bytesOf(String(number)));
}

export function runsCompiledCode(): boolean {
  return IS_FROM_DESCRIPTOR[0];
}

/**
 * `--isolate=modules`: a module graph for each test file in one global object, whose properties are put back between files. What puts them back is a
 * module of Bun's own code that the runner loads for itself. A compiled program holds what its files name and refuses the text of the rest: there
 * each file gets a global object of its own, as under `--isolate`.
 */
export function testFilesShareGlobal(ctx: ContextData): boolean {
  return ctx.testOptions.isolateModules && !runsCompiledCode();
}

export function useCheckResult(text: Bytes): void {
  "use cold";
  IS_CHECKED[0] = true;
  replaceRestartArguments(argument => (startsWith(argument, CHECKED_FLAG) ? letters("--aot") : null));
  if (isSame(text, NO_DESCRIPTOR)) return;
  const descriptor = parseDescriptor(text);
  const buf: Pinned<Buf> | null = descriptor !== null ? orNull(() => readWholeFile(descriptor), ThrownSysErrorError) : null;
  if (buf === null) {
    errGeneric('--aot-checked: "{}" is not a file descriptor', [asUtf8(text)]);
    exit(1);
  }
  rememberCheckResult(buf.bytes());
}

function takeNumber(bytes: Ref<Bytes>): u32 | null {
  if (bytes.value.length < 4) return null;
  const number = bytes.value.subarray(0, 4);
  const rest = bytes.value.subarray(4);
  bytes.value = rest;
  return load32(number, 0);
}

/** `result`: `writeCheckResult`, or nothing. */
function rememberCheckResult(result: Bytes): void {
  let rest = result;
  const files = pinned(new Vec<Bytes>());
  for (;;) {
    const end = indexOfCharUsize(rest, 0);
    if (end === null) break;
    const path = rest.subarray(0, end);
    rest = rest.subarray(end + 1);
    if (path.length === 0) break;
    files.push(kept(path));
  }
  let isSet = false;
  const turn = beginOnce(addressOfElement(FILES_OF_CHECK, 0));
  try {
    if (FILES_OF_CHECK[0] === null) {
      FILES_OF_CHECK[0] = files;
      isSet = true;
    }
  } finally {
    endOnce(turn);
  }
  for (;;) {
    const ref = new Ref<Bytes>(rest);
    const holder = takeNumber(ref);
    rest = ref.value;
    const ref2 = new Ref<Bytes>(rest);
    const length = takeNumber(ref2);
    rest = ref2.value;
    if (!(holder !== null && length !== null)) break;
    if (length > rest.length) break;
    const behind = rest.subarray(length);
    rest = behind;
  }
}

export function watchFilesOfCheck(vm: VirtualMachine): void {
  const bytess = FILES_OF_CHECK[0];
  const all: Lasting<Pinned<Vec<Bytes>>[]> = bytess !== null ? [bytess] : [];
  for (const part of all) {
    for (const path of part.all()) vm.addToWatcherIfNeeded(path);
  }
}

function readWholeFile(descriptor: Fd): Buf {
  const bytes = pinned(new Buf());
  const chunk = zeros(4096);
  for (;;) {
    const count = pread(descriptor, chunk, i64(bytes.length));
    if (count === 0) break;
    bytes.add(chunk.subarray(0, count));
  }
  close(descriptor);
  return bytes.moved();
}

export function isChecked(): boolean {
  return IS_CHECKED[0];
}

export function willRunTestFile(title: Bytes): void {
  if (runsCompiledCode()) {
    const next = pinned(Buf.of(title));
    {
      using made = RUNNING_TEST_FILE.lock();
      made.unsynchronizedValue.become(next);
    }
    using made = NEWEST_REFUSAL_OF_RUNNING_TEST_FILE.lock();
    made.unsynchronizedValue.length = 0;
  }
}

export function refusedChanges(): Vec<Pinned<Buf>> {
  using refused = REFUSED_CHANGES.lock();
  {
    using made = FILES_RUN_FROM_SOURCE.lock();
    made.unsynchronizedValue.all.length = 0;
    made.unsynchronizedValue.len = 0;
  }
  {
    using made = FILES_THAT_KEPT_THEIR_RUN.lock();
    made.unsynchronizedValue.all.length = 0;
    made.unsynchronizedValue.len = 0;
  }
  return refused.unsynchronizedValue.taken().moved();
}

/** `bun test --aot --rerun-each`: the runner loads each test file several times in one realm. */
export const TEST_FILES_RUN_AGAIN: Lasting<boolean[]> = only<boolean>(false);

/** "Kept the run of <path>, while <test file> ran": the path. */
function fileThatKeptItsRun(line: Bytes): Bytes | null {
  "use inline";
  const rest = stripPrefixBytes(line, KEPT_RUN);
  if (rest === null) return null;
  const index = indexOf(rest, letters(", while "));
  if (index === null) return null;
  return rest.subarray(0, index);
}

/** "Ran from source <path>[?<query>]: <why>, while <test file> ran": the path. */
function fileRunFromSource(line: Bytes): Bytes | null {
  const rest = stripPrefixBytes(line, RAN_FROM_SOURCE);
  if (rest === null) return null;
  const index = indexOf(rest, letters(": "));
  if (index === null) return null;
  const path = rest.subarray(0, index);
  const end = immutableIndexOfChar(path, ch("?")) ?? path.length;
  return path.subarray(0, end);
}

/** Under the line of a test that failed. What was refused may have been caught, and the list at the end of the run stands far from the test. */
export function writeNoteOnRefusal(writer: Pinned<Buf>): void {
  if (!runsCompiledCode()) return;
  using refusal = NEWEST_REFUSAL_OF_RUNNING_TEST_FILE.lock();
  if (refusal.unsynchronizedValue.length === 0) return;
  const load = refusal.unsynchronizedValue.bytes();
  let what: string;
  let refusal2: Bytes;
  let wayOut: string;
  if (startsWith(load, REFUSED_LOAD)) {
    what = "--aot refused to load code that wasn't compiled";
    refusal2 = load;
    wayOut = ", or add --aot-allow-code-from-disk";
  } else {
    const file = refusal.unsynchronizedValue.bytes();
    if (startsWith(file, UNREACHED_FILE)) {
      what = "--aot refused a computed path that the build didn't see";
      refusal2 = file;
      wayOut = "";
    } else {
      const name = refusal.unsynchronizedValue.bytes();
      if (startsWith(name, MISSING_EXPORT)) {
        what = "code from disk imported a name that the build left out";
        refusal2 = name.subarray(MISSING_EXPORT.length);
        wayOut = "";
      } else {
        const write = refusal.unsynchronizedValue.bytes();
        what = "--aot refused a write to a read-only built-in";
        refusal2 = write;
        wayOut = "";
      }
    }
  }
  let x: true | ThrownErrorError;
  if (enableAnsiColorsStderr()) {
    try {
      WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
        writer,
        `  \u001b[2m^\u001b[0m \u001b[33mwhile this file ran, ${what}\u001b[0m\u001b[2m: ${asUtf8(refusal2)}. See the end of the run${wayOut}\u001b[0m\n`,
        OfBridgeVecU8AsWrite_2,
      );
      x = true;
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      x = e;
    }
  } else {
    try {
      WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
        writer,
        `  ^ while this file ran, ${what}: ${asUtf8(refusal2)}. See the end of the run${wayOut}\n`,
        OfBridgeVecU8AsWrite_2,
      );
      x = true;
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      x = e;
    }
  }
}

/** `refusals`: "Cannot load '<path>', at <file>:<line>:<column>, while <test file> ran". Each file that asked, once, with the file on disk that makes it the product's. */
export function findWhyAskersAreOfProduct(refusals: Lasting<Pinned<Buf>[]>): Vec<[Pinned<Buf>, Pinned<Buf>]> {
  const top = ResolverFileSystem.get().topLevelDir();
  const top2 = withoutTrailingSep(top);
  const askers = pinned(new Vec<Bytes>());
  for (const refusal of refusals) {
    const f = (refusal: Pinned<Buf>): Bytes | null => {
      const index = indexOf(refusal.bytes(), letters("', at "));
      if (index === null) return null;
      const place = refusal.room.subarray(index + 6, refusal.length);
      const placeIndexOf = indexOf(place, letters(", while "));
      if (placeIndexOf === null) return null;
      const place2 = place.subarray(0, placeIndexOf);
      const iterator = pinned(new RSplitN(place2, 3, given => given === ch(":")));
      let found: Bytes | null = null;
      let count = 0;
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        if (!(count++ >= 2)) continue;
        found = next;
        break;
      }
      return found;
    };
    const refusalF = f(refusal);
    if (refusalF === null) continue;
    askers.push(refusalF);
  }
  sortPart(askers.room, 0, askers.length, (x, y) => orderOfBytes(x, y));
  askers.dedup((x, y) => isSame(x, y));
  if (askers.length === 0) return new Vec<[Pinned<Buf>, Pinned<Buf>]>();
  const bytess = askers.all();
  const files = pinned(new Vec<Pinned<Buf>>());
  files.reserve(bytess.length);
  for (const item of bytess) {
    const self = pinned(GenericPath.fromParts([top2, item]));
    files.push(Buf.of(self.asSlice()));
  }
  const isCompiled = (path: Bytes): boolean => isCompiledModule(path);
  const importers = pinned(bunAotFindImportersOutsideRun(top2, files.all(), isCompiled));
  const askersBytess = askers.all();
  const bufs = importers.all();
  const count = Math.min(askersBytess.length, bufs.length);
  const vec = pinned(new Vec<[Pinned<Buf>, Pinned<Buf>]>());
  for (let i = 0; i < count; i++) {
    const f = ([asker, importer]: [Bytes, Pinned<Buf> | null]): [Pinned<Buf>, Pinned<Buf>] | null => {
      if (importer === null) return null;
      const path = bunPathsStripPrefix(importer.bytes(), top2);
      if (path === null) return null;
      const importer2 = toPortable(path);
      const x = pinned(Buf.of(asker));
      const buf: Pinned<Buf> = importer2.kind === CowKind.Borrowed ? Buf.of(importer2.value) : importer2.value;
      return [x, buf];
    };
    const buf = f([askersBytess[i], bufs[i]]);
    if (buf === null) continue;
    vec.push(buf);
  }
  return vec.moved();
}

export const MISSING_EXPORT: Bytes = bytesOf("Missing ");

export const REFUSED_LOAD: Bytes = bytesOf("Cannot load ");

export const LOADED_ADDON: Bytes = bytesOf("Loaded ");

export const UNREACHED_FILE: Bytes = bytesOf("Cannot reach ");

export const RAN_FROM_SOURCE: Bytes = bytesOf("Ran from source ");

export const KEPT_RUN: Bytes = bytesOf("Kept the run of ");

export const RAN_MORE_OFTEN: Bytes = bytesOf("Ran more often ");

/** In the process that prints the summary, and in a worker until the file is done. */
export function addRefusedChange(line: Pinned<Buf>): void {
  const refused = REFUSED_CHANGES.lock();
  try {
    // Each file once, with the test file under which it first ran so.
    const file = fileRunFromSource(line.bytes());
    if (file !== null) {
      const made = FILES_RUN_FROM_SOURCE.lock();
      let holds: boolean;
      try {
        holds = made.unsynchronizedValue.insert(Buf.of(file), vecU8CmpOrd);
      } finally {
        made.drop();
      }
      if (holds) refused.unsynchronizedValue.push(line);
      return;
    }
    // Each file once, with the test file that first asked for it again.
    const file2 = fileThatKeptItsRun(line.bytes());
    if (file2 !== null) {
      const made = FILES_THAT_KEPT_THEIR_RUN.lock();
      let holds: boolean;
      try {
        holds = made.unsynchronizedValue.insert(Buf.of(file2), vecU8CmpOrd);
      } finally {
        made.drop();
      }
      if (holds) refused.unsynchronizedValue.push(line);
      return;
    }
    let kept: Pinned<GuardedBy<Pinned<BTreeSet<Pinned<Buf>>>, BTreeSet<Pinned<Buf>>>> | null = null;
    let kept2: Pinned<GuardedBy<Pinned<BTreeSet<Pinned<Buf>>>, BTreeSet<Pinned<Buf>>>> | null = null;
    let listed: usize;
    try {
      const x = refused.unsynchronizedValue.length;
      const made = FILES_RUN_FROM_SOURCE.lock();
      kept = made;
      const x2 = x - made.unsynchronizedValue.len;
      const made2 = FILES_THAT_KEPT_THEIR_RUN.lock();
      kept2 = made2;
      listed = x2 - made2.unsynchronizedValue.len;
    } finally {
      if (kept2 !== null) kept2.drop();
      if (kept !== null) kept.drop();
    }
    if (listed < MAX_LISTED_REFUSED_CHANGES && !refused.unsynchronizedValue.all().some(other => isSame(other.bytes(), line.bytes()))) {
      refused.unsynchronizedValue.push(line);
      return;
    }
    return;
  } finally {
    refused.drop();
  }
}

export function isSecondProcess(): boolean {
  "use inline";
  return runsCompiledCode() || isChecked();
}

const NAMES_ENVIRONMENT_FILE_THAT_IS_NO_FILE: Lasting<boolean[]> = only<boolean>(false);

/** Asked where the flags are read, so every process of a run has the same answer. */
export function noteEnvironmentFiles(paths: Lasting<Bytes[]>): void {
  const isFile = (path: Bytes): boolean => {
    const caught2 = caught(() => stat(zBoxAsZstr(zBoxFromBytes(path))), ThrownSysErrorError);
    return !(caught2 instanceof ThrownSysErrorError) && isRegularFile(caught2.stMode);
  };
  const given = !paths.every(x => isFile(x));
  NAMES_ENVIRONMENT_FILE_THAT_IS_NO_FILE[0] = given;
}

/**
 * `--env-file` may name a pipe, which can be read once, and the first process has read it. Then the process that it starts finds the values in its
 * environment and reads no file, as a worker of `--parallel` does. Files are read by each process: an environment has a limit.
 */
export function hasEnvironmentOfFirstProcess(): boolean {
  return isSecondProcess() && NAMES_ENVIRONMENT_FILE_THAT_IS_NO_FILE[0];
}

export function readNoEnvironmentFileAgain(ctx: ContextData): void {
  "use inline";
  if (hasEnvironmentOfFirstProcess()) {
    ctx.args.envFiles.length = 0;
    ctx.args.disableDefaultEnvFiles = true;
  }
}

const HAS_HANDED_ON_ENVIRONMENT: Lasting<boolean[]> = only<boolean>(false);

export function handOnEnvironment(map: Pinned<EnvLoaderMap>): void {
  "use cold";
  HAS_HANDED_ON_ENVIRONMENT[0] = true;
  if (NAMES_ENVIRONMENT_FILE_THAT_IS_NO_FILE[0]) addToEnvironment(map);
}

export function printBuildIdAndExit(): never {
  "use cold";
  const id = buildIdBuildId();
  if (id === null) {
    errGeneric("--aot-build-id: this executable contains no compiled program");
    exit(1);
  }
  let result: true | ThrownErrorError;
  try {
    writer().writeAll(writeHexadecimal(id));
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    result = e;
  }
  let result2: true | ThrownErrorError;
  try {
    writer().writeAll(letters("\n"));
    result2 = true;
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    result2 = e;
  }
  flush();
  exit(0);
}

export function setCrashReport(report: Bytes): void {
  "use inline";
  let isSet = false;
  const turn = beginOnce(addressOfElement(CRASH_REPORT, 0));
  try {
    if (CRASH_REPORT[0] === null) {
      CRASH_REPORT[0] = report;
      isSet = true;
    }
  } finally {
    endOnce(turn);
  }
}

export function decodeRequestedCrashReport(): void {
  "use inline";
  const isSet = CRASH_REPORT[0] !== null;
  catchUp();
  if (isSet) absent("bun_runtime::cli::run_compiled::exit_with_decoded_report");
}
