"use on demand";
import type { JSObject } from "../../../../bun/rust/script.ts";
import {
  Buf,
  concat,
  indexOfChar,
  listed,
  stripPrefix,
  stripPrefixBytes,
  stripSuffix,
  trimAscii,
  trimAsciiEnd,
  trimAsciiStart,
  twoBytes,
  zeros,
} from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesOf,
  endsWith,
  endsWithText,
  isAsciiAlphanumeric,
  isSame,
  isText,
  kept,
  startsWith,
  startsWithText,
} from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, orNull, unfailing, unreachable } from "../../../rust/core.ts";
import { Formatter, displayed, formatted, shownFloat64, tinted } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import {
  divCeil,
  divEuclidI64,
  maxU64,
  remEuclidI64,
  saturatingAddU32,
  saturatingAddU64,
  saturatingSubU64,
  u64OfFloat,
} from "../../../rust/integers.ts";
import { lastPositionFrom, positionFrom } from "../../../rust/lists.ts";
import { ToRef, aim, aimed } from "../../../rust/pointers.ts";
import { Vec, filled, mappedList, pinned, reversePart, roomy, vecOf } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { bitOf, ch, i64, int, letters, subarray, swap, u64, wrapI64, wrapU64 } from "dough";
import { JestRunner, Summary, TestRunner, ToCurrentFileOfTestRunner, currentFileSet, onUnhandledRejection } from "../../ahead.ts";
import { bunAotGlobalsThatAWindowReplaces } from "../../aot/interface/linked.ts";
import { ImportKind, Log } from "../../ast/index.ts";
import { Loader as LoaderLoader, loaderIsJavascriptLike } from "../../ast/loader.ts";
import { ReactCompilerMode } from "../../ast/runtime.ts";
import { boundedArrayAlignedAsSlice, boundedArrayAlignedDefault, boundedArrayAlignedPush } from "../../bun-core/bounded-array.ts";
import {
  BUN_TEST_DRAIN_EVENT_LOOP,
  CI_COMMIT_SHA,
  CI_JOB_URL,
  GITHUB_REPOSITORY,
  GITHUB_RUN_ID,
  GITHUB_SERVER_URL,
  GITHUB_SHA,
  GIT_SHA,
} from "../../bun-core/env-var.ts";
import { ThrownErrorError } from "../../bun-core/error.ts";
import { githubActionProperty, quote, trimmedPrecision } from "../../bun-core/fmt.ts";
import { ThrownJsError, startTime } from "../../bun-core/global.ts";
import { sliceToNul } from "../../bun-core/index.ts";
import {
  Destination,
  ElapsedFormatter,
  IS_GITHUB_ACTION,
  enableAnsiColorsStderr,
  enableAnsiColorsStdout,
  enableColorFor,
  err as outputErr,
  errGeneric,
  errSys,
  isAiAgent,
  isGithubAction,
  outputPrintError,
  printStartEnd,
  printTintedTo,
  printTo,
  strIntoPrettyBuf,
} from "../../bun-core/output.ts";
import {
  contains,
  containsChar,
  hasPrefixComptime,
  immutableEndsWith,
  immutableIndexOfChar,
  immutableLastIndexOfChar,
  indexOf,
  indexOfAny,
  indexOfCharUsize,
  order,
  split,
  splitOnceChar,
} from "../../bun-core/string/immutable.ts";
import { xmlEscapeEntity } from "../../bun-core/string/immutable/escape-html.ts";
import { type CoreString, encodedSliceFromBytes, stringViewFromBytes, utf8BytesSlice } from "../../bun-core/string/index.ts";
import {
  type DefaultPrng,
  type Fd,
  FileKind,
  MAX_PATH_BYTES,
  MS_PER_S,
  NS_PER_MS,
  NS_PER_S,
  NS_PER_US,
  OfBridgeVecU8AsWrite_2,
  Timespec,
  TimespecMockMode,
  WriteWriteFmt,
  defaultPrngInit,
  defaultPrngNextU64,
  fdCwd,
  milliTimestamp,
  ordinalIsValid,
  ordinalOneBased,
  vecWriteAll,
  writerWriteFmt,
  zStrLen,
} from "../../bun-core/util.ts";
import { ImportSuffixKind, importSuffixFind } from "../../bundler/options.ts";
import {
  BunEvictUnfinishedModules,
  JSMockClearPendingVitestPatches,
  JSMockForgetPendingModulePatches,
  JSMockHasHeldImports,
  JSMockHasModulesToEvict,
  JSMockHasPendingModulePatches,
  JSMockReleaseHeldImports,
  JSMock__undoModuleMocksOfTestFile,
} from "../../codegen/cpp.ts";
import { ArrayHashMap, AutoContext, StringHashMap } from "../../collections/array-hash-map.ts";
import { sortSliceBy } from "../../collections/index-sort.ts";
import { OfBytes3 } from "../../common/manuals.ts";
import { dropScanEntry, dropTmpfileZStrFd } from "../../common/members.ts";
import { ThrownBoxU8s, ThrownNameTooLong, ThrownOverflowError, ThrownSysErrorErrorAndTmpfileZStrFd } from "../../common/records.ts";
import { orderForConnect } from "../../dns/index.ts";
import { DOT_ENV_BEHAVIOR_LoadAllWithoutInlining, HashTableValue, Loader as DotenvEnvLoaderLoader } from "../../dotenv/env-loader.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import { State } from "../../event-loop/event-loop-timer.ts";
import { Prepared } from "../../glob/index.ts";
import { match } from "../../glob/matcher.ts";
import { InitOpts } from "../../http/httpthread.ts";
import { EXPERIMENTAL_HTTP2_CLIENT_FROM_CLI, EXPERIMENTAL_HTTP3_CLIENT_FROM_CLI } from "../../http/index.ts";
import { entryModuleKey } from "../../jsc/compiled-program.ts";
import { ThrownTopLevelWaitError, TopLevelWaitError, topLevelWaitErrorFmt } from "../../jsc/event-loop.ts";
import { enableHotModuleReloading } from "../../jsc/hot-reloader.ts";
import {
  jsGlobalObjectCreateErrorInstance,
  jsGlobalObjectDeleteModuleRegistryEntry,
  jsGlobalObjectHandleRejectedPromises,
} from "../../jsc/jsglobal-object.ts";
import {
  Status,
  jsPromiseRejectedPromise,
  jsPromiseResult,
  jsPromiseSetHandled,
  jsPromiseStatus,
  jsPromiseToJs,
} from "../../jsc/jspromise.ts";
import { pathLikeBorrowed } from "../../jsc/node-path.ts";
import { ProxyEnvSnapshot, ThrownProxyEnvSnapshot } from "../../jsc/rare-data.ts";
import { InitOptions, VirtualMachine, isBunTest } from "../../jsc/virtual-machine.ts";
import { vmEnableControlFlowProfiler } from "../../jsc/vm.ts";
import { ZigStackFrame } from "../../jsc/zig-stack-frame.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import type { VecDeque } from "../../model/alloc/collections/vec-deque.ts";
import { Link, RcWeakBunTest } from "../../model/alloc/rcs/rc.ts";
import { randBytes } from "../../model/boringssl-sys.ts";
import { resolveEntryPoint } from "../../model/bundler/transpiler.ts";
import { __AssertStr } from "../../model/const-format/pmr.ts";
import { exit } from "../../model/core.ts";
import { hexBytesFmt } from "../../model/core/fmt.ts";
import { errorWriter, flush, writer } from "../../model/core/output.ts";
import { fastRandom } from "../../model/core/util.ts";
import { nanoTimestamp } from "../../model/core/util/time.ts";
import { init } from "../../model/http/http-thread.ts";
import { JSGlobalObjectSetTimeZone } from "../../model/jsc/js-global-object.ts";
import { clear } from "../../model/jsc/process-auto-killer.ts";
import {
  syntheticAllocationLimit,
  virtualMachineGet,
  virtualMachineRunWithApiLock,
  virtualMachineRunWithApiLock_FnNever,
  virtualMachineUnhandledRejection,
} from "../../model/jsc/virtual-machine.ts";
import type { ZigException } from "../../model/jsc/zig-exception.ts";
import { forEachOnThreads } from "../../model/runtime/cli/run-compiled.ts";
import {
  JSMock__replaceModuleOfTestFile,
  virtualMachineEnsureDebugger,
  virtualMachineEnterModuleGraphForTestIsolation,
  virtualMachineGlobalExit,
  virtualMachineHasWorkLeft,
  virtualMachineIsEventLoopAlive,
  virtualMachineOnExit,
  virtualMachineSwapGlobalForTestIsolation,
} from "../../model/runtime/test-runner.ts";
import { exitFile } from "../../model/runtime/test-runner/bun-test.ts";
import { onTestFileEnd as fakeTimersOnTestFileEnd } from "../../model/runtime/test-runner/timers/fake-timers.ts";
import { borrow } from "../../model/sys/file.ts";
import { gethostname } from "../../model/sys/posix.ts";
import { ReplacedByTests } from "../../options-types/aot-options.ts";
import { type CodeCoverageOptions, Fraction } from "../../options-types/code-coverage-options.ts";
import {
  type ContextData,
  HotReload,
  JunitSuites,
  type ReactCompilerScope,
  type Shard,
  TestEnvironment,
  TestGlobals,
  debuggerDefault,
} from "../../options-types/context.ts";
import { GlobalCache } from "../../options-types/global-cache.ts";
import {
  ancestors,
  basename,
  bunPathsStripPrefix,
  dirname,
  dirnameOrRoot,
  extension,
  isAbsolute,
  withoutTrailingSep,
} from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import { fromPortable, toPortable } from "../../paths/portable.ts";
import { cellWithTaken3, cellWithTaken_JestSummaryUnitFn } from "../../ptr/index.ts";
import { ThrownResolverErrorError } from "../../resolver/error.ts";
import { FileSystem, filenameStoreAppendSlice } from "../../resolver/index.ts";
import { Resolver } from "../../resolver/resolver.ts";
import type { Result as ResolverResultResult } from "../../resolver/result.ts";
import { readsAsPathOfTests } from "./arguments.ts";
import { EntryPoint, checkBefore, watching } from "./check-command.ts";
import {
  KEPT_RUN,
  LOADED_ADDON,
  MISSING_EXPORT,
  RAN_FROM_SOURCE,
  RAN_MORE_OFTEN,
  REFUSED_LOAD,
  TEST_FILES_RUN_AGAIN,
  UNREACHED_FILE,
  findWhyAskersAreOfProduct,
  graph,
  handOnEnvironment,
  hasEnvironmentOfFirstProcess,
  isRequested,
  isSecondProcess,
  logStepOfTestRun,
  refusedChanges,
  runsCompiledCode,
  setStandIn,
  start,
  testFilesShareGlobal,
  watchFilesOfCheck,
  willRunTestFile,
  writeNoteOnRefusal,
} from "./run-compiled.ts";
import { refuseCodeTheCompilerDidNotSee } from "./startup-options.ts";
import {
  type Result as TestChangedFilesFilterResult,
  filter as testChangedFilesFilterFilter,
  initWatchTrigger,
} from "./test/changed-files-filter.ts";
import { type CoordinatorLink, runAsCoordinator, runAsWorker, setIdsWithoutWorkers, workerEmitTestDone } from "./test/parallel/runner.ts";
import { type ScanEntry, ScanError, Scanner, TEST_NAME_SUFFIXES, ThrownScannerScanError } from "./test/scanner.ts";
import { Costs, Reach, shardsByReachDeal } from "./test/shards-by-reach.ts";
import { Timings } from "./test/timings.ts";
import {
  ErrorKind,
  type RuntimeErrorError,
  ThrownRuntimeErrorError,
  errorErrNameName,
  errorFromErrorError,
  viaBundlerError,
  viaError,
  viaJsError,
  viaJscError,
} from "../error.ts";
import { runtimeState, runtimeStateOf, transpileAsLoaded } from "../jsc-hooks.ts";
import { dropMkdir } from "../members.ts";
import { MKDIR_DEFAULT_MODE, Mkdir, NodeFS, type StringOrUndefined } from "../node/node-fs.ts";
import {
  BunTest,
  BunTestRoot,
  type DescribeScope,
  type ExecutionEntry,
  FirstLast,
  Phase,
  type RefDataValue,
  RefDataValueKind,
  SCOPE_ID_ROOT,
  bunTestRecordPrintedError,
  equalsRefDataValue,
  scopeModeTagName,
} from "../test-runner/bun-test.ts";
import { Environment } from "../test-runner/environment.ts";
import {
  Basic,
  type ExecutionSequence,
  ExpectAssertionsKind,
  PendingIs,
  Result as TestRunnerExecutionResult,
  resultBasicResult,
  resultIsFail,
  resultIsPass,
  resultIsTimeout,
} from "../test-runner/execution.ts";
import { resetForTestIsolation } from "../test-runner/expect/add-equality-testers.ts";
import { Snapshots, snapshotsResetCounts, snapshotsWriteInlineSnapshots, snapshotsWriteSnapshotFile } from "../test-runner/snapshot.ts";
import { Config, onTestFileEnd as testRunnerViUtilsOnTestFileEnd } from "../test-runner/vi-utils.ts";
import { ByteRangeMapping, Report, lcovWriteFormat, textWriteFormat, writeFormatWithValues } from "../../sourcemap-jsc/code-coverage.ts";
import { Dir } from "../../sys/dir.ts";
import { SysErrorError, ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { CREAT, O_CLOEXEC, RDWR, TAG_open, TRUNC, Tmpfile, WRONLY, directoryExistsAt, iterate, realpath } from "../../sys/index.ts";

const CONST_NAME_PROCESS: Bytes = letters(
  'const name = process.argv.at(-1)!;\nif (name === "\\0never") (globalThis as any)[name] = require(name);\n',
);

const REACT_COMPILER_FILTER_TABLE: Lasting<Bytes[]> = [
  TEST_NAME_SUFFIXES[0],
  TEST_NAME_SUFFIXES[1],
  TEST_NAME_SUFFIXES[2],
  TEST_NAME_SUFFIXES[3],
];

function dropScannerScanner(scanner: Pinned<Scanner>): void {
  dropVecDequeScanEntry(scanner.dirsToScan);
  const currentDir = scanner.currentDir;
  if (currentDir !== null) currentDir.drop_3();
}

function dropVecDequeScanEntry(vecDeque: Pinned<VecDeque<ScanEntry>>): void {
  for (const item of vecDeque.all.all()) dropScanEntry(item);
}

function isIgnored(ignorePatterns: Lasting<Prepared<Bytes>[]>, relativeDir: Bytes, sourceUrl: Bytes): boolean {
  if (ignorePatterns.length === 0) return false;
  const self = pinned(GenericPath.relative(relativeDir, sourceUrl));
  const relativePath = self.asSlice();
  return ignorePatterns.some(x => x.match(relativePath).matches);
}

function endOfString(text: Bytes, at: usize, quote: u8): usize {
  while (at < text.length) {
    const found = indexOfAny(text.subarray(at), listed([quote, ch("\\"), 10]));
    if (found === null) break;
    at += found;
    if (text[at] === ch("\\")) at += 2;
    else return at + 1;
  }
  return text.length;
}

function endOfTemplatePart(text: Bytes, at: usize, openBraces: Pinned<Vec<u32>>): usize {
  while (at < text.length) {
    const found: usize | null = indexOfAny(text.subarray(at), letters("`\\$"));
    if (found === null) break;
    at += found;
    const c = text[at];
    if (c === ch("\\")) {
      at += 2;
    } else {
      if (c === ch("`")) return at + 1;
      const at2 = at + 1;
      if (at2 < text.length && text[at2] === ch("{")) {
        openBraces.push(0);
        return at + 2;
      }
      at++;
    }
  }
  return text.length;
}

const CONCAT_STR: string = "<r><b>bun test <r><d>v1.4.6-canary.1 (626d01310)<r>";

const EXEC_CONCAT_STR_1: string = "<r><b>bun test <r><d>v1.4.6-canary.1 (626d01310)<r>";

function endOfRegularExpression(text: Bytes, at: usize): usize {
  let isInClass: boolean = false;
  while (at < text.length) {
    const c = text[at];
    switch (c) {
      case ch("\\"):
        at++;
        break;
      case ch("["):
        isInClass = true;
        break;
      case ch("]"):
        isInClass = false;
        break;
      case ch("/"):
        if (!isInClass) return at + 1;
        break;
      case 10:
        return at;
    }
    at++;
  }
  return text.length;
}

function beginsRegularExpression(beforeSlash: Bytes): boolean {
  const before = trimAsciiEnd(beforeSlash);
  if (before.length === 0) return true;
  const last = before[before.length - 1];
  if (isIdentifierByte(last)) {
    const start = lastPositionFrom(0, before.length, i => !isIdentifierByte(before[i]));
    const from = start !== null ? start + 1 : 0;
    return WORDS.some(other => isSame(other, before.subarray(from)));
  }
  let holds: boolean;
  switch (last) {
    case 41:
    case 93:
    case 125:
    case 34:
    case 39:
    case 96:
      holds = true;
      break;
    default:
      holds = false;
  }
  return !holds;
}

const WORDS: Lasting<Bytes[]> = [
  letters("return"),
  letters("typeof"),
  letters("case"),
  letters("do"),
  letters("else"),
  letters("in"),
  letters("of"),
  letters("void"),
  letters("delete"),
  letters("throw"),
  letters("new"),
  letters("instanceof"),
  letters("yield"),
  letters("await"),
];

function blankComments(text: Bytes): void {
  const openBraces = pinned(new Vec<u32>());
  let from: usize = 0;
  while (from < text.length) {
    const found: usize | null = indexOfAny(text.subarray(from), letters("\"'`/{}"));
    if (found === null) break;
    from += found;
    const quote = text[from];
    switch (quote) {
      case ch('"'):
      case ch("'"):
        from = endOfString(text, from + 1, quote);
        break;
      case ch("`"):
        from = endOfTemplatePart(text, from + 1, openBraces);
        break;
      case ch("{"): {
        const last = openBraces.length - 1;
        if (openBraces.length > 0) openBraces.room[last] = (openBraces.room[last] + 1) >>> 0;
        from++;
        break;
      }
      case ch("}"): {
        const last = openBraces.length - 1;
        if (openBraces.length > 0 && openBraces.room[last] === 0) {
          if (openBraces.length > 0) openBraces.pop();
          from = endOfTemplatePart(text, from + 1, openBraces);
        } else if (openBraces.length > 0) {
          openBraces.room[last] = (openBraces.room[last] - 1) >>> 0;
          from++;
        } else {
          from++;
        }
        break;
      }
      default: {
        const at2 = from + 1;
        if (at2 < text.length && text[at2] === ch("/")) {
          const length = indexOfCharUsize(text.subarray(from), 10);
          const end = length !== null ? from + length : text.length;
          text.fill(ch(" "), from, end);
          from = end;
        } else if (at2 < text.length && text[at2] === ch("*")) {
          const length = indexOf(text.subarray(from + 2), letters("*/"));
          const end = length !== null ? from + length + 4 : text.length;
          for (let i = from; i < end; i++) {
            if (text[i] === 10) continue;
            text[i] = ch(" ");
          }
          from = end;
        } else if (beginsRegularExpression(text.subarray(0, from))) {
          from = endOfRegularExpression(text, from + 1);
        } else {
          from++;
        }
      }
    }
  }
}

function readCode(path: Bytes): Pinned<Buf> | null {
  const text: Pinned<Buf> | null = orNull(() => File.readFromFd(fdCwd(), path), ThrownSysErrorError);
  if (text === null) return null;
  blankComments(text.bytes());
  return text;
}

function findNamesAndSizesIn(
  files: Lasting<Bytes[]>,
  forEachName: (a: Bytes, b: (a: Bytes) => void) => void,
): [Pinned<Vec<Pinned<Vec<Bytes>>>>, Pinned<Vec<u64>>] {
  const names = pinned(new Vec<Pinned<Vec<Bytes>>>());
  const x = (): Pinned<Vec<Bytes>> => {
    return new Vec<Bytes>();
  };
  names.resizeWith(files.length, x);
  const sizes = pinned(vecOf(filled(files.length, 0n)));
  const share = Math.max(divCeil(files.length, MAX_READERS), MIN_FILES_OF_READER);
  const count = Math.trunc((files.length + share - 1) / share);
  const count2 = Math.trunc((names.length + share - 1) / share);
  const count3 = Math.min(count, count2);
  const count4 = Math.trunc((sizes.length + share - 1) / share);
  const count5 = Math.min(count3, count4);
  const tasks = pinned(new Vec<[[Lasting<Bytes[]>, Lasting<Pinned<Vec<Bytes>>[]>], Lasting<u64[]>]>());
  tasks.reserve(count5);
  for (let i = 0; i < count5; i++) {
    tasks.push([
      [
        subarray(files, i * share, Math.min(i * share + share, files.length)),
        subarray(names.room, i * share, Math.min(i * share + share, names.length)),
      ],
      subarray(sizes.room, i * share, Math.min(i * share + share, sizes.length)),
    ]);
  }
  forEachOnThreads(tasks, given => {
    const files = given[0][0];
    const names = given[0][1];
    const sizes = given[1];
    const count = Math.min(files.length, names.length);
    const count2 = Math.min(count, sizes.length);
    for (let i = 0; i < count2; i++) {
      const file = files[i];
      const names2 = names[i];
      const text = readCode(file);
      if (text !== null) {
        sizes[i] = u64(text.length);
        forEachName(text.bytes(), name => {
          names2.push(kept(name));
        });
      }
    }
  });
  return [names, sizes];
}

const MAX_READERS: usize = 64;

const MIN_FILES_OF_READER: usize = 16;

function forEachNameThatLoads(text: Bytes, visit: (a: Bytes) => void): void {
  forEachNameInStatement(text, visit);
  let at: usize = 0;
  for (;;) {
    const found = indexOfCharUsize(text.subarray(at), ch("("));
    if (found === null) break;
    const before = trimAsciiEnd(text.subarray(0, at + found));
    at += found + 1;
    if (!endsWithText(before, "import") && !endsWithText(before, "require")) continue;
    const textString: [Bytes, usize] | null = readString(text, skipSpace(text, at), letters("\"'`"));
    if (textString !== null) {
      const name: Bytes = textString[0];
      if (!contains(name, letters("${"))) visit(name);
    }
  }
}

function forEachNameThatBuildFollows(text: Bytes, visit: (a: Bytes) => void): void {
  forEachNameThatLoads(text, visit);
  forEachPatternThatLoads(text, visit);
  let at: usize = 0;
  for (;;) {
    const found = indexOf(text.subarray(at), letters("Worker("));
    if (found === null) break;
    at += found + 7;
    let start: usize = skipSpace(text, at);
    if (startsWith(text.subarray(start), URL)) start = skipSpace(text, start + URL.length);
    const textString: [Bytes, usize] | null = readString(text, start, letters("\"'`"));
    if (textString !== null) {
      const name: Bytes = textString[0];
      if (!contains(name, letters("${"))) visit(name);
    }
  }
}

const URL: Bytes = bytesOf("new URL(");

function forEachPatternThatLoads(text: Bytes, visit: (a: Bytes) => void): void {
  let at: usize = 0;
  for (;;) {
    const found = indexOfCharUsize(text.subarray(at), ch("("));
    if (found === null) break;
    const before = trimAsciiEnd(text.subarray(0, at + found));
    at += found + 1;
    if (!endsWithText(before, "import") && !endsWithText(before, "require")) continue;
    const textString: [Bytes, usize] | null = readString(text, skipSpace(text, at), letters("`"));
    if (textString === null) continue;
    const template: Bytes = textString[0];
    const first: usize | null = indexOf(template, letters("${"));
    const last: usize | null = immutableLastIndexOfChar(template, ch("}"));
    if (first !== null && last !== null && first < last)
      visit(concat(template.subarray(0, first), letters("\u0000"), template.subarray(last + 1)).bytes());
  }
}

function findFolderOfPackage(folder: Bytes, name: Bytes): Pinned<Buf> | null {
  const iterator = pinned(ancestors(folder));
  let found: Pinned<GenericPath<Pinned<HeapBackend>>> | null = null;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    const fromParts = pinned(GenericPath.fromParts([next, letters("node_modules"), name]));
    let result: boolean;
    try {
      result = directoryExistsAt(fdCwd(), fromParts.asSlice());
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      result = false;
    }
    if (result) {
      found = fromParts;
      break;
    }
  }
  const installed = found;
  if (installed === null) return null;
  const real = pinned(pathBufferPoolGet());
  try {
    const result = caught(() => realpath(installed.asSlice(), real.buf), ThrownSysErrorError);
    if (!(result instanceof ThrownSysErrorError)) {
      return Buf.of(result);
    }
    return Buf.of(installed.asSlice());
  } finally {
    real.drop();
  }
}

function holdsNamedManifest(folder: Bytes): boolean {
  const manifest = pinned(GenericPath.fromParts([folder, letters("package.json")]));
  const result = caught((): Pinned<Buf> => File.readFromFd(fdCwd(), manifest.asSlice()), ThrownSysErrorError);
  return !(result instanceof ThrownSysErrorError) && contains(result.bytes(), letters('"name"'));
}

function addFilesBelow(root: Bytes, start: Bytes, end: Bytes, found: Pinned<Vec<Bytes>>): void {
  const folders = pinned(vecOf<Pinned<Buf>>([new Buf()]));
  while (folders.length > 0) {
    const relative = folders.pop();
    const result = caught(() => Dir.open(concat(root, relative.bytes()).bytes()), ThrownSysErrorError);
    if (!!(result instanceof ThrownSysErrorError)) continue;
    using folder = result;
    const entries = iterate(folder.fd);
    for (;;) {
      const entry = caught(() => entries.next(), ThrownSysErrorError);
      if (!(!(entry instanceof ThrownSysErrorError) && entry !== null)) break;
      const name = entry.name;
      const below = pinned(concat(relative.bytes(), letters("/"), name));
      // Without the slash in front.
      const written = below.room.subarray(1, below.length);
      const mayMatch = startsWith(written, start) || startsWith(start, written);
      const kind = entry.kind;
      if (
        kind === FileKind.Directory &&
        !isText(name, "node_modules") &&
        !startsWithText(name, ".") &&
        mayMatch &&
        !holdsNamedManifest(concat(root, below.bytes()).bytes())
      ) {
        folders.push(below);
      } else if (
        kind === FileKind.File &&
        startsWith(written, start) &&
        written.length >= start.length + end.length &&
        endsWith(written, end) &&
        ADD_FILES_BELOW_EXTENSIONS.some(x => endsWith(name, x)) &&
        !endsWithText(name, ".d.ts")
      ) {
        const buffer = pinned(concat(root, below.bytes()));
        found.push(buffer.bytes());
      }
    }
  }
}

const ADD_FILES_BELOW_EXTENSIONS: Lasting<Bytes[]> = [
  letters(".ts"),
  letters(".tsx"),
  letters(".js"),
  letters(".jsx"),
  letters(".mjs"),
  letters(".cjs"),
  letters(".mts"),
  letters(".cts"),
];

function addFilesBehindPattern(folder: Bytes, prefix: Bytes, suffix: Bytes, found: Pinned<Vec<Bytes>>): void {
  const folder2 = withoutTrailingSep(folder);
  const slash = immutableLastIndexOfChar(prefix, ch("/"));
  if (slash === null) return;
  const writtenFolder = prefix.subarray(0, slash);
  const start = prefix.subarray(slash + 1);
  let root: Pinned<Buf> | null;
  if (prefix.length >= 1 && prefix[0] === ch("/")) {
    // `/` alone means nothing: a name that is made when the program runs.
    root = writtenFolder.length !== 0 ? Buf.of(writtenFolder) : null;
  } else if (prefix.length >= 1 && prefix[0] === ch(".")) {
    // As long as it stays in the package of the file.
    const self = pinned(GenericPath.resolve([folder2, writtenFolder]));
    const joined = pinned(Buf.of(self.asSlice()));
    let package_ = folder2;
    while (!holdsNamedManifest(package_)) {
      const parent = withoutTrailingSep(dirnameOrRoot(package_));
      if (parent.length >= package_.length || parent.length === 0) break;
      package_ = parent;
    }
    root = bunPathsStripPrefix(joined.bytes(), package_) !== null ? joined : null;
  } else {
    const partsOfName = startsWithText(prefix, "@") ? 2 : 1;
    const end = writtenFolder.length;
    const all: Lasting<usize[]> = [writtenFolder.length];
    let found: usize | null = null;
    let count = 0;
    outer: {
      for (let item = 0; item < end; item++) {
        if (writtenFolder[item] !== ch("/")) continue;
        if (!(count++ >= partsOfName - 1)) continue;
        found = item;
        break outer;
      }
      for (const item of all) {
        if (!(count++ >= partsOfName - 1)) continue;
        found = item;
        break outer;
      }
    }
    if (found !== null) {
      const f = (endOfName: usize): Pinned<Buf> | null => {
        const package_ = findFolderOfPackage(folder2, writtenFolder.subarray(0, endOfName));
        if (package_ === null) return null;
        return concat(package_.bytes(), writtenFolder.subarray(endOfName));
      };
      root = f(found);
    } else {
      root = null;
    }
  }
  if (root !== null) {
    addFilesBelow(withoutTrailingSep(root.bytes()), start, suffix, found);
  }
}

function findAllThatIsReachedFrom(
  vm: VirtualMachine,
  roots: Pinned<Vec<Bytes>>,
): [Pinned<Vec<Bytes>>, Pinned<Vec<Pinned<Vec<u32>>>>, Pinned<Vec<u64>>] {
  const unreadLog = Log.init();
  using logScope = pinned(Resolver.scopedLog(vm.transpiler.resolver, unreadLog));
  const positionOf2 = pinned(StringHashMap.default2<u32, typeof OfBytes3>(OfBytes3));
  const all = roots.all();
  for (let position = 0; position < all.length; position++) {
    const path = all[position];
    positionOf2.put<typeof OfBytes3>(path, position >>> 0);
  }
  const imports = pinned(new Vec<Pinned<Vec<u32>>>());
  const sizes = pinned(new Vec<u64>());
  // Files of one folder name the same files over and over. The folder, a zero byte, the name.
  const resolved = pinned(StringHashMap.default2<u32 | null, typeof OfBytes3>(OfBytes3));
  const asked = pinned(new Buf());
  while (imports.length < roots.length) {
    const first = imports.length;
    const [namesOfLevel, sizesOfLevel]: [Pinned<Vec<Pinned<Vec<Bytes>>>>, Pinned<Vec<u64>>] = findNamesAndSizesIn(
      subarray(roots.room, first, roots.length),
      first === 0 ? forEachNameThatLoads : forEachNameThatBuildFollows,
    );
    sizes.add(sizesOfLevel.all());
    sizesOfLevel.length = 0;
    const bytess = namesOfLevel.all();
    const count = bytess.length;
    for (let i = 0; i < count; i++) {
      const file = first + i;
      const names = bytess[i];
      const folder = pinned(Buf.of(dirnameOrRoot(roots.room[file])));
      const place = (path: Bytes): u32 => {
        const position = positionOf2.inner.get(path);
        if (position !== null) return position;
        const rootsPosition = roots.length;
        positionOf2.put<typeof OfBytes3>(path, rootsPosition);
        roots.push(path);
        return rootsPosition;
      };
      const loaded = pinned(new Vec<u32>());
      const behindPattern = pinned(new Vec<Bytes>());
      for (const name of names.all()) {
        const parts = splitOnceChar(name, 0);
        if (parts !== null) {
          const [prefix, suffix] = parts;
          addFilesBehindPattern(folder.bytes(), prefix, suffix, behindPattern);
          for (const item of behindPattern.drainFrom(0)) {
            loaded.push(place(item));
          }
          continue;
        }
        asked.length = 0;
        asked.add(folder.bytes());
        asked.push(0);
        asked.add(name);
        const position = resolved.inner.getBytes(asked.bytes());
        if (position !== undefined) {
          if (position !== null) loaded.push(position);
          continue;
        }
        const result: Pinned<ResolverResultResult> | null = orNull(
          () => vm.transpiler.resolver.resolve(folder.bytes(), name, ImportKind.Stmt),
          ThrownResolverErrorError,
        );
        const path: Bytes | null = result !== null ? result.pathPair.primary.text : null;
        const isCode = (path: Bytes): boolean => isAbsolute(path) && FIND_ALL_THAT_IS_REACHED_FROM_EXTENSIONS.some(x => endsWith(path, x));
        const path2 = path !== null && isCode(path) ? path : null;
        const position2: u32 | null = path2 !== null ? place(kept(path2)) : null;
        resolved.put<typeof OfBytes3>(asked.bytes(), position2);
        if (position2 !== null) loaded.push(position2);
      }
      const imported = pinned(new Vec<u32>());
      for (const position of loaded.all()) {
        if (position !== file && !imported.all().includes(position)) imported.push(position);
      }
      imports.push(imported);
    }
  }
  return [roots, imports, sizes];
}

const FIND_ALL_THAT_IS_REACHED_FROM_EXTENSIONS: Lasting<Bytes[]> = [
  letters(".ts"),
  letters(".tsx"),
  letters(".js"),
  letters(".jsx"),
  letters(".mjs"),
  letters(".cjs"),
  letters(".mts"),
  letters(".cts"),
];

/**
 * By how much a thousand bytes of source to build hold a shard up, in microseconds of the recorded times of test files, where as many
 * test files run at once as there are processors: both the build and the run take all of them. On a large application (16
 * processors, 24 workers): the first test comes 0.44 s later for a million bytes, and the run takes 0.0352 s for a second of recorded time.
 * Too low, a shard with much to build keeps some files too many, and still builds no more than where the files are dealt otherwise.
 */
const MICROSECONDS_OF_TEST_FILES_FOR_THOUSAND_BYTES_TO_BUILD: u64 = 8300n;

function selectShardByReach(
  vm: VirtualMachine,
  ctx: ContextData,
  testFiles: Lasting<Bytes[]>,
  shard: Shard,
  timings: Pinned<Timings> | null,
): usize {
  sortSliceBy<Bytes>(testFiles, (a, b) => order(a, b));
  const tests = testFiles.length;
  const shards = shard.count;
  // As without `--aot`.
  let otherwise: Pinned<Vec<u32>>;
  if (timings !== null) {
    const ranges = pinned(timings.partition(testFiles, shard.count));
    const shardOf = (test: u32): usize | null => {
      const all = ranges.all();
      return positionFrom(0, all.length, i => {
        const item = all[i];
        return test >= item[0] && test < item[1];
      });
    };
    const end = tests >>> 0;
    const all = pinned(new Vec<u32>());
    all.reserve(end);
    for (let i = 0; i < end; i++) {
      all.push((shardOf(i) ?? 0) >>> 0);
    }
    otherwise = all;
  } else {
    const all = pinned(new Vec<u32>());
    all.reserve(tests);
    for (let i = 0; i < tests; i++) {
      all.push((i % shards) >>> 0);
    }
    otherwise = all;
  }
  const roots = mappedList<Bytes, Bytes>(testFiles, item => kept(item));
  const preloads = pinned(new Vec<u32>());
  for (const path of findFilesOfPreloads(vm, ctx.preloads.all()).all()) {
    const bytess = roots.all();
    const position = positionFrom(0, bytess.length, i => isSame(bytess[i], path));
    preloads.push((position ?? roots.length) >>> 0);
    if (position === null) roots.push(path);
  }
  const [paths, imports, sizes]: [Pinned<Vec<Bytes>>, Pinned<Vec<Pinned<Vec<u32>>>>, Pinned<Vec<u64>>] = findAllThatIsReachedFrom(
    vm,
    roots,
  );
  logStepOfTestRun(`what the test files of all ${shards} shards reach is found: ${paths.length - tests} files`);
  // Every machine deals for itself, so nothing that may differ between them has a say: not this one's processors, and not its
  // `--parallel`, which may be written as their number. How many test files run at once is what the table of times says, which all
  // shards read. Where it says nothing, nobody knows how a build compares with a run, and the shards are made equal by their times.
  const atOnce = timings !== null ? u64(timings.workers) : 0n;
  const ofRun: Pinned<Vec<u64>> =
    timings !== null
      ? mappedList<u64, u64>(timings.costs(testFiles).all(), item => maxU64(wrapU64(item * 1000n), 1n))
      : vecOf<u64>(filled<u64>(tests, 1n));
  const ofHeavy = pinned(new Vec<u32>());
  ofHeavy.reserve(testFiles.length);
  for (const testFile of testFiles) {
    const heavy: Pinned<Timings> | null = timings !== null && timings.isHeavy(testFile) ? timings : null;
    const megabytes: u32 | null = heavy !== null ? heavy.growthOf(testFile) : null;
    ofHeavy.push(megabytes ?? 0);
  }
  const costs = new Costs(
    ofRun.all(),
    /* ofThousandBytes */ atOnce === 0n ? 0n : MICROSECONDS_OF_TEST_FILES_FOR_THOUSAND_BYTES_TO_BUILD,
    atOnce,
    ofHeavy.all(),
  );
  const reach = new Reach(/* testCount */ tests, imports.all(), sizes.all(), preloads.all());
  const dealt = shardsByReachDeal(reach, costs, shards, otherwise);
  const mine = (shard.index - 1) >>> 0;
  const x: u64 = dealt.bytesOf.room[mine] / 1000n;
  const all = dealt.bytesOf.all();
  const vec = pinned(new Vec<u64>());
  for (let item = 0; item < all.length; item++) {
    const allItem = all[item];
    if (item === mine) continue;
    vec.push(allItem / 1000n);
  }
  const shown: string[] = [];
  for (const item of vec.all()) {
    shown.push(String(item));
  }
  logStepOfTestRun(
    `the shards are dealt by what the test files reach: this one builds ${x} KB, the others ${`[${shown.join(", ")}]`} | the longest takes ${dealt.longest}`,
  );
  // Shards that were dealt otherwise leave files out, or run them twice, and none of them can tell by itself.
  if (!isSecondProcess()) {
    const mix = (hash: u64, given: u32): u64 => wrapU64((hash ^ u64(given)) * 0x100000001b3n);
    const all = dealt.shardOf.all();
    let sum: u64 = 0xcbf29ce484222325n;
    for (const item of all) {
      sum = mix(sum, item);
    }
    if (enableColorFor(Destination.Stderr)) {
      const how = Formatter.with(1761607712, 16, null);
      printTo(
        Destination.Stderr,
        `\u001b[0m\u001b[2m--shard: dealt by what the test files reach, the same on every shard: ${how.number(sum.toString(16), "0x")}\u001b[0m\n`,
      );
    } else {
      const how = Formatter.with(1761607712, 16, null);
      printTo(
        Destination.Stderr,
        `--shard: dealt by what the test files reach, the same on every shard: ${how.number(sum.toString(16), "0x")}\n`,
      );
    }
  }
  let write: usize = 0;
  for (let test = 0; test < tests; test++) {
    if (dealt.shardOf.room[test] === mine) {
      testFiles[write] = testFiles[test];
      write++;
    }
  }
  return write;
}

function findFilesOfPreloads(vm: VirtualMachine, preloads: Lasting<Bytes[]>): Vec<Bytes> {
  const unreadLog = Log.init();
  using logScope = pinned(Resolver.scopedLog(vm.transpiler.resolver, unreadLog));
  const top = FileSystem.get().topLevelDir();
  const fileOf2 = (name: Bytes): Bytes => {
    const result = caught(
      (): Pinned<ResolverResultResult> => vm.transpiler.resolver.resolve(top, name, ImportKind.Stmt),
      ThrownResolverErrorError,
    );
    if (!(result instanceof ThrownResolverErrorError)) {
      if (isAbsolute(result.pathPair.primary.text)) return kept(result.pathPair.primary.text);
    }
    // Whoever loads it says what is wrong with it.
    return kept(name);
  };
  return mappedList<Bytes, Bytes>(preloads, item => fileOf2(item)).moved();
}

function findWhatTestsReplace(hasFileWithWindow: boolean): Pinned<ReplacedByTests> {
  "use inline";
  // It stores the globals of a window for a test file that asks for a DOM.
  const builtins = hasFileWithWindow ? pinned(bunAotGlobalsThatAWindowReplaces()) : pinned(new Vec<u32>());
  return new ReplacedByTests(builtins.moved(), new Vec<Pinned<Buf>>(), new Vec<Pinned<Buf>>());
}

function isIdentifierByte(byte: u8): boolean {
  "use inline";
  return isAsciiAlphanumeric(byte) || byte === ch("_") || byte === ch("$");
}

function skipSpace(text: Bytes, at: usize): usize {
  "use inline";
  return text.length - trimAsciiStart(text.subarray(at)).length;
}

function readIdentifier(text: Bytes, at: usize): [Bytes, usize] | null {
  let count = 0;
  for (let i = at; i < text.length; i++) {
    if (!isIdentifierByte(text[i])) break;
    count++;
  }
  return count > 0 ? [text.subarray(at, at + count), at + count] : null;
}

function readString(text: Bytes, at: usize, quotes: Bytes): [Bytes, usize] | null {
  if (text.length - at <= 0) return null;
  const rest = text.subarray(at + 1);
  const quote = text[at];
  if (indexOfChar(quotes, quote) === null) return null;
  const end = indexOfAny(rest, twoBytes(quote, 10));
  if (end === null) return null;
  return end > 0 && rest[end] === quote ? [rest.subarray(0, end), at + end + 2] : null;
}

function readSpecifierOfDeclaration(text: Bytes, at: usize): Bytes | null {
  let at2: usize = skipSpace(text, at);
  const textString = readString(text, at2, letters("\"'"));
  if (textString !== null) {
    const specifier = textString[0];
    return specifier;
  }
  let takesAValue: boolean = false;
  const identifier = readIdentifier(text, at2);
  if (identifier !== null) {
    const word = identifier[0];
    at2 = skipSpace(text, identifier[1]);
    const isName = startsWithText(text.subarray(at2), ",") || startsWithText(text.subarray(at2), "from");
    if (isText(word, "type") && !isName) return null;
    takesAValue = true;
    if (startsWithText(text.subarray(at2), ",")) at2 = skipSpace(text, at2 + 1);
  }
  const at3 = at2;
  if (at3 < text.length && text[at3] === ch("{")) {
    const index = indexOfCharUsize(text.subarray(at2), ch("}"));
    if (index === null) return null;
    const end = at2 + index;
    const iterator = split(text.subarray(at2 + 1, end), letters(","));
    for (let part = iterator.iteratorNext(); part !== null; part = iterator.iteratorNext()) {
      const part2 = trimAscii(part);
      const name = readIdentifier(part2, 0) ?? readString(part2, 0, letters("\"'"));
      if (name === null) continue;
      const name2 = name[0];
      const rest = trimAsciiStart(part2.subarray(name[1]));
      takesAValue ||= !isText(name2, "type") || rest.length === 0 || startsWithText(rest, "as ");
    }
    at2 = end + 1;
  } else if (at3 < text.length && text[at3] === ch("*")) {
    at2 = skipSpace(text, at2 + 1);
    takesAValue = true;
    if (startsWithText(text.subarray(at2), "as")) {
      const bytes = readIdentifier(text, skipSpace(text, at2 + 2));
      if (bytes === null) return null;
      at2 = bytes[1];
    }
  }
  at2 = skipSpace(text, at2);
  if (!startsWithText(text.subarray(at2), "from")) return null;
  const bytes = readString(text, skipSpace(text, at2 + 4), letters("\"'"));
  if (bytes === null) return null;
  const specifier = bytes[0];
  return takesAValue ? specifier : null;
}

function forEachNameInStatement(text: Bytes, visit: (a: Bytes) => void): void {
  let at: usize = 0;
  for (;;) {
    const found = indexOfAny(text.subarray(at), letters("ie"));
    if (found === null) break;
    at += found;
    const blanks = trimAsciiEnd(text.subarray(0, at)).length;
    const beginsLine = blanks === 0 || containsChar(text.subarray(blanks, at), 10);
    const isWord = startsWithText(text.subarray(at), "import") || startsWithText(text.subarray(at), "export");
    at++;
    if (!beginsLine || !isWord) continue;
    const specifier = readSpecifierOfDeclaration(text, at + 5);
    if (specifier !== null) visit(specifier);
  }
}

function makeStandInForWindow(): Bytes {
  // The name of the module. No file is there.
  const path = pinned(GenericPath.fromTopLevelDir());
  path.push(letters("node_modules/.cache/bun-test-window.ts"));
  setStandIn(path.asSlice(), CONST_NAME_PROCESS);
  return kept(path.asSlice());
}

function escapeXml(str_: Bytes, writer: Pinned<Buf>): void {
  let last: usize = 0;
  let i: usize = 0;
  const len = str_.length;
  while (i < len) {
    const c = str_[i];
    matched: {
      switch (c) {
        case ch("&"):
        case ch("<"):
        case ch(">"):
        case ch('"'):
        case ch("'"):
          if (i > last) {
            try {
              vecWriteAll(writer, str_.subarray(last, i));
            } catch (e) {
              if (!(e instanceof ThrownErrorError)) throw e;
              throw new ThrownRuntimeErrorError(errorFromErrorError(e.error));
            }
          }
          viaError(() => vecWriteAll(writer, xmlEscapeEntity(c)!));
          last = i + 1;
          break matched;
        case 9:
        case 10:
        case 13:
          // Valid XML 1.0 Char. Emit as a numeric reference so the literal
          // byte survives attribute-value normalisation (XML 1.0 §3.3.3).
          if (i > last) {
            try {
              vecWriteAll(writer, str_.subarray(last, i));
            } catch (e) {
              if (!(e instanceof ThrownErrorError)) throw e;
              throw new ThrownRuntimeErrorError(errorFromErrorError(e.error));
            }
          }
          viaError(() => WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(writer, `&#${c};`, OfBridgeVecU8AsWrite_2));
          last = i + 1;
          break matched;
      }
      if (c <= 31) {
        // Any other C0 control character is not a valid XML 1.0 Char and
        // cannot be represented even as a numeric reference, so drop it.
        if (i > last) {
          try {
            vecWriteAll(writer, str_.subarray(last, i));
          } catch (e) {
            if (!(e instanceof ThrownErrorError)) throw e;
            throw new ThrownRuntimeErrorError(errorFromErrorError(e.error));
          }
        }
        last = i + 1;
        break matched;
      }
      switch (c) {
        case 239: {
          const x = str_.subarray(i);
          if (x.length >= 3 && x[1] === 191 && (x[2] === 190 || x[2] === 191)) {
            // U+FFFE and U+FFFF aren't valid XML 1.0 Chars either.
            if (i > last) {
              try {
                vecWriteAll(writer, str_.subarray(last, i));
              } catch (e) {
                if (!(e instanceof ThrownErrorError)) throw e;
                throw new ThrownRuntimeErrorError(errorFromErrorError(e.error));
              }
            }
            i += 2;
            last = i + 1;
            break matched;
          }
          break;
        }
      }
    }
    i++;
  }
  if (len > last) {
    try {
      vecWriteAll(writer, str_.subarray(last));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      throw new ThrownRuntimeErrorError(errorFromErrorError(e.error));
    }
  }
}

function fmtStatusTextLine(status: TestRunnerExecutionResult, emojiOrColor: boolean): Buf {
  // emoji and color might be split into two different options in the future
  // some terminals support color, but not emoji.
  // For now, they are the same.
  if (emojiOrColor) {
    switch (resultBasicResult(status)) {
      case Basic.Pending:
        return strIntoPrettyBuf("<r><d>\xe2\x80\xa6<r>", true);
      case Basic.Pass:
        return strIntoPrettyBuf("<r><green>\xe2\x9c\x93<r>", true);
      case Basic.Fail:
        return strIntoPrettyBuf("<r><red>\xe2\x9c\x97<r>", true);
      case Basic.Skip:
        return strIntoPrettyBuf("<r><yellow>\xc2\xbb<d>", true);
      default:
        return strIntoPrettyBuf("<r><magenta>\xe2\x9c\x8e<r>", true);
    }
  } else {
    switch (resultBasicResult(status)) {
      case Basic.Pending:
        return strIntoPrettyBuf("<r><d>(pending)<r>", false);
      case Basic.Pass:
        return strIntoPrettyBuf("<r><green>(pass)<r>", false);
      case Basic.Fail:
        return strIntoPrettyBuf("<r><red>(fail)<r>", false);
      case Basic.Skip:
        return strIntoPrettyBuf("<r><yellow>(skip)<d>", false);
      default:
        return strIntoPrettyBuf("<r><magenta>(todo)<r>", false);
    }
  }
}

/**
 * Name, message and stack of the error(s) thrown by the test that is
 * currently failing, captured as they are printed so structured reporters
 * get them without re-running the exception formatter.
 */
export class TestFailure implements Value {
  constructor(
    readonly name: Inline<Pinned<Buf>>,
    readonly message: Inline<Pinned<Buf>>,
    readonly body: Inline<Pinned<Buf>>,
    /** An uncaught exception or unhandled rejection while the test was running, not an error from the test function's own call. */
    public uncaught: boolean,
  ) {}

  static default(): Pinned<TestFailure> {
    "use inline";
    return new TestFailure(/* name */ new Buf(), /* message */ new Buf(), /* body */ new Buf(), /* uncaught */ false);
  }

  /** Returns the failure to report for a result that has no thrown error, like a timeout. */
  static fromResult(result: TestRunnerExecutionResult, assertions: u32): Pinned<TestFailure> | null {
    let message: Pinned<Buf>;
    matched: {
      if (resultIsTimeout(result)) {
        message = Buf.ofText("test timed out");
        break matched;
      }
      switch (result) {
        case TestRunnerExecutionResult.FailBecauseFailingTestPassed:
          message = Buf.ofText("test marked with .failing() did not throw");
          break matched;
        case TestRunnerExecutionResult.FailBecauseFailsTestPassed:
          message = Buf.ofText("test marked with .fails() did not fail");
          break matched;
        case TestRunnerExecutionResult.FailBecauseExpectedAssertionCount:
          message = Buf.ofText(`Expected more assertions, but only received ${assertions}`);
          break matched;
        case TestRunnerExecutionResult.FailBecauseTodoPassed:
          message = Buf.ofText("TODO passed");
          break matched;
        case TestRunnerExecutionResult.FailBecauseExpectedHasAssertions:
          message = Buf.ofText("Expected to have assertions, but none were run");
          break matched;
      }
      return null;
    }
    return new TestFailure(
      /* name */ resultIsTimeout(result) ? Buf.ofText("TimeoutError") : Buf.ofText("AssertionError"),
      message.moved(),
      /* body */ new Buf(),
      /* uncaught */ false,
    );
  }

  /**
   * Fold in a `ZigException` that `print_error_instance_body` has already
   * populated. A test can throw more than once (body, then `afterEach`);
   * the first name/message win and every stack is appended.
   */
  static record(slot: Pinned<TestFailure> | null, exception: Pinned<ZigException>): Pinned<TestFailure> | null {
    if (slot === null) slot = TestFailure.default();
    const name = exception.name.toUtf8();
    const rawMessage = exception.message.toUtf8();
    const message = pinned(new Buf(utf8BytesSlice(rawMessage).length));
    pushStrippingAnsi(message, utf8BytesSlice(rawMessage));
    const isAssertion =
      hasPrefixComptime(message.bytes(), letters("expect(")) &&
      (utf8BytesSlice(name).length === 0 || isSame(utf8BytesSlice(name), letters("Error")));
    if (slot.name.length === 0) {
      if (isAssertion) {
        slot.name.addText("AssertionError");
      } else {
        slot.name.add(utf8BytesSlice(name));
      }
    }
    if (slot.message.length === 0) slot.message.add(message.bytes());
    const body = slot.body;
    if (body.length !== 0) body.push(10);
    const header = isAssertion ? letters("AssertionError") : utf8BytesSlice(name);
    const x = header.length === 0;
    const messageX = message.length === 0;
    if (x && messageX) {
      body.addShort(0x726f727265n, 5);
    } else if (x && !messageX) {
      body.add(message.bytes());
    } else if (!x && messageX) {
      body.add(header);
    } else {
      body.add(header);
      body.addShort(0x203an, 2);
      body.add(message.bytes());
    }
    body.push(10);
    const dir = FileSystem.get().topLevelDir();
    for (const frame of exception.stack.frames) {
      const sourceUrl = frame.sourceUrl.toUtf8();
      const self = ZigStackFrame.relativeSourceUrl(dir, utf8BytesSlice(sourceUrl));
      const file = self.asSlice();
      const func = frame.functionName.toUtf8();
      if (file.length === 0 && utf8BytesSlice(func).length === 0) continue;
      body.addText("      at ");
      if (utf8BytesSlice(func).length !== 0) {
        failureOf(
          () =>
            WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
              body,
              `${displayed(frame.nameFormatter(false))} (`,
              OfBridgeVecU8AsWrite_2,
            ),
          ThrownErrorError,
        );
      }
      body.add(cowDeref_U8s(toPortable(file)));
      const pos = frame.position;
      if (ordinalIsValid(pos.line) && ordinalIsValid(pos.column)) {
        failureOf(
          () =>
            WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
              body,
              `:${ordinalOneBased(pos.line)}:${ordinalOneBased(pos.column)}`,
              OfBridgeVecU8AsWrite_2,
            ),
          ThrownErrorError,
        );
      } else if (ordinalIsValid(pos.line)) {
        failureOf(
          () => WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(body, `:${ordinalOneBased(pos.line)}`, OfBridgeVecU8AsWrite_2),
          ThrownErrorError,
        );
      }
      if (utf8BytesSlice(func).length !== 0) body.push(ch(")"));
      body.push(10);
    }
    return slot;
  }
}

/**
 * How a test file is named in the JUnit document: relative to the project
 * root when inside it, else as given.
 */
export function junitFileName(path: Bytes): Bytes {
  "use inline";
  return bunPathsStripPrefix(path, FileSystem.get().topLevelDir()) ?? path;
}

/** One finished test as structured reporters see it. */
export class TestCaseReport implements Value {
  constructor(
    /** Relative to the project root. */
    readonly file: Bytes,
    /** Enclosing named `describe` blocks, outermost first: (name, line). */
    readonly scopes: Inline<Pinned<Vec<[Bytes, u32]>>>,
    readonly name: Bytes,
    readonly status: TestRunnerExecutionResult,
    readonly assertions: u32,
    readonly elapsedNs: u64,
    readonly lineNumber: u32,
    readonly failure: Pinned<TestFailure> | null,
    /** Failures from earlier attempts of a retried test, oldest first. */
    readonly earlierFailures: Inline<Pinned<Vec<Pinned<TestFailure>>>>,
  ) {}
}

/**
 * Append `input` to `out`, dropping CSI sequences (`ESC '[' ... final`), so a
 * matcher message built with colour does not reach the report as SGR residue.
 */
function pushStrippingAnsi(out: Pinned<Buf>, input: Bytes): void {
  let i: usize = 0;
  while (i < input.length) {
    if (input[i] === 27 && i + 1 < input.length && input[i + 1] === ch("[")) {
      i += 2;
      while (i < input.length) {
        const c = input[i];
        if (!!(c >= 64 && c <= 126)) break;
        i++;
      }
      if (i < input.length) i++;
      continue;
    }
    out.push(input[i]);
    i++;
  }
}

/** Writes a Unix time in milliseconds the way `Date.prototype.toISOString` does. */
function writeIso8601(out: Pinned<Buf>, unixMs: i64): void {
  const days = divEuclidI64(unixMs, 0x5265c00n);
  const ms = remEuclidI64(unixMs, 0x5265c00n);
  // Days to a civil date: https://howardhinnant.github.io/date_algorithms.html#civil_from_days
  const z = wrapI64(days + 0xafa6cn);
  const era = divEuclidI64(z, 0x23ab1n);
  const dayOfEra = remEuclidI64(z, 0x23ab1n);
  const yearOfEra: i64 = wrapI64(wrapI64(wrapI64(dayOfEra - dayOfEra / 1460n) + dayOfEra / 36524n) - dayOfEra / 0x23ab0n) / 365n;
  const dayOfYear = wrapI64(dayOfEra - wrapI64(wrapI64(wrapI64(365n * yearOfEra) + yearOfEra / 4n) - yearOfEra / 100n));
  const shiftedMonth: i64 = wrapI64(wrapI64(5n * dayOfYear) + 2n) / 153n;
  const day = wrapI64(wrapI64(dayOfYear - wrapI64(wrapI64(153n * shiftedMonth) + 2n) / 5n) + 1n);
  const month: i64 = shiftedMonth < 10n ? wrapI64(shiftedMonth + 3n) : wrapI64(shiftedMonth - 9n);
  const year = wrapI64(wrapI64(yearOfEra + wrapI64(era * 400n)) + i64(bitOf(month <= 2n)));
  let result: true | ThrownErrorError;
  try {
    const how = Formatter.with(1761607712, 4, null);
    const how2 = Formatter.with(1761607712, 2, null);
    const how3 = Formatter.with(1761607712, 2, null);
    const how4 = Formatter.with(1761607712, 2, null);
    const how5 = Formatter.with(1761607712, 2, null);
    const how6 = Formatter.with(1761607712, 2, null);
    const how7 = Formatter.with(1761607712, 3, null);
    WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
      out,
      `${how.number(String(year))}-${how2.number(String(month))}-${how3.number(String(day))}T${how4.number(String(ms / 0x36ee80n))}:${how5.number(String((ms / 60000n) % 60n))}:${how6.number(String((ms / 1000n) % 60n))}.${how7.number(String(ms % 1000n))}Z`,
      OfBridgeVecU8AsWrite_2,
    );
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    result = e;
  }
}

export class JunitReporter implements Value {
  constructor(
    readonly contents: Inline<Pinned<Buf>>,
    readonly totalMetrics: Inline<Pinned<Metrics>>,
    public offsetOfTestsuitesValue: usize,
    public currentFile: Bytes,
    public fileStartNs: u64,
    /** Unix time in milliseconds. The `timestamp` of every suite in the file. */
    public fileStartUnixMs: i64,
    public propertiesListToRepeatInEveryTestSuite: Bytes | null,
    readonly suiteStack: Inline<Pinned<Vec<Pinned<SuiteInfo>>>>,
    public currentDepth: u32,
    readonly suites: JunitSuites,
    public hostnameValue: Bytes | null,
  ) {}

  getHostname(this: Pinned<JunitReporter>): Bytes | null {
    if (this.hostnameValue === null) {
      const nameBuffer = zeros(256);
      if (failureOf(() => gethostname(nameBuffer), ThrownSysErrorError) instanceof ThrownSysErrorError) {
        this.hostnameValue = NOTHING;
        return null;
      }
      const hostname = sliceToNul(nameBuffer);
      const arraylistWriter = pinned(new Buf());
      const result = failureOf(() => escapeXml(hostname, arraylistWriter), ThrownRuntimeErrorError);
      if (result instanceof ThrownRuntimeErrorError) {
        this.hostnameValue = NOTHING;
        return null;
      }
      this.hostnameValue = arraylistWriter.bytes();
    }
    const hostname = this.hostnameValue;
    if (hostname !== null) {
      if (hostname.length !== 0) return hostname;
    }
    return null;
  }

  static init(suites: JunitSuites): Pinned<JunitReporter> {
    "use inline";
    return new JunitReporter(
      /* contents */ new Buf(),
      Metrics.default().moved(),
      /* offsetOfTestsuitesValue */ 0,
      /* currentFile */ NOTHING,
      /* fileStartNs */ 0n,
      /* fileStartUnixMs */ 0n,
      /* propertiesListToRepeatInEveryTestSuite */ null,
      /* suiteStack */ new Vec<Pinned<SuiteInfo>>(),
      /* currentDepth */ 0,
      suites,
      /* hostnameValue */ null,
    );
  }

  generatePropertiesList(this: Pinned<JunitReporter>): void {
    let ciBuf: Pinned<Buf>;
    let ci: Bytes;
    block: {
      const githubRunId = GITHUB_RUN_ID.get();
      if (githubRunId !== null) {
        const githubServerUrl = GITHUB_SERVER_URL.get();
        if (githubServerUrl !== null) {
          const githubRepository = GITHUB_REPOSITORY.get();
          if (githubRepository !== null) {
            if (githubRunId.length !== 0 && githubServerUrl.length !== 0 && githubRepository.length !== 0) {
              const v = pinned(new Buf());
              failureOf(
                () =>
                  WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
                    v,
                    `${asUtf8(githubServerUrl)}/${asUtf8(githubRepository)}/actions/runs/${asUtf8(githubRunId)}`,
                    OfBridgeVecU8AsWrite_2,
                  ),
                ThrownErrorError,
              );
              // Std::io::Write removed; bun_io::Write (top-level) provides write_fmt.
              ciBuf = v;
              ci = ciBuf.bytes();
              break block;
            }
          }
        }
      }
      const ciJobUrl = CI_JOB_URL.get();
      if (ciJobUrl !== null) {
        if (ciJobUrl.length !== 0) {
          ci = ciJobUrl;
          break block;
        }
      }
      ci = NOTHING;
      break block;
    }
    const githubSha = GITHUB_SHA.get();
    let commit: Bytes;
    if (githubSha !== null && githubSha.length !== 0) {
      commit = githubSha;
    } else {
      const sha = CI_COMMIT_SHA.get();
      if (sha !== null && sha.length !== 0) {
        commit = sha;
      } else {
        const gitSha = GIT_SHA.get();
        if (gitSha !== null && gitSha.length !== 0) {
          commit = gitSha;
        } else {
          commit = NOTHING;
        }
      }
    }
    const properties = new PropertiesList(ci, commit);
    if (properties.ci.length === 0 && properties.commit.length === 0) {
      this.propertiesListToRepeatInEveryTestSuite = NOTHING;
      return;
    }
    const buffer = pinned(new Buf());
    viaError(() => vecWriteAll(buffer, letters("    <properties>\n")));
    if (properties.ci.length !== 0) {
      viaError(() => vecWriteAll(buffer, letters('      <property name="ci" value="')));
      escapeXml(properties.ci, buffer);
      viaError(() => vecWriteAll(buffer, letters('" />\n')));
    }
    if (properties.commit.length !== 0) {
      viaError(() => vecWriteAll(buffer, letters('      <property name="commit" value="')));
      escapeXml(properties.commit, buffer);
      viaError(() => vecWriteAll(buffer, letters('" />\n')));
    }
    viaError(() => vecWriteAll(buffer, letters("    </properties>\n")));
    this.propertiesListToRepeatInEveryTestSuite = buffer.bytes();
  }

  static getIndent(depth: u32): Bytes {
    "use inline";
    const totalSpaces = Math.imul((depth + 1) >>> 0, INDENT_SIZE) >>> 0;
    return SPACES.subarray(0, Math.min(totalSpaces, SPACES.length));
  }

  startDocument(this: Pinned<JunitReporter>): void {
    if (this.contents.length === 0) {
      this.contents.addText('<?xml version="1.0" encoding="UTF-8"?>\n');
      this.contents.addText('<testsuites name="bun test" ');
      this.offsetOfTestsuitesValue = this.contents.length;
      this.contents.addShort(0xa3en, 2);
    }
  }

  beginTestSuite(this: Pinned<JunitReporter>, name: Bytes): void {
    this.beginTestSuiteWithLine(name, 0, true);
  }

  beginTestSuiteWithLine(this: Pinned<JunitReporter>, name: Bytes, lineNumber: u32, isFileSuite: boolean): void {
    this.startDocument();
    const indent = JunitReporter.getIndent(this.currentDepth);
    this.contents.add(indent);
    this.contents.addText('<testsuite name="');
    escapeXml(name, this.contents);
    this.contents.push(ch('"'));
    if (isFileSuite) {
      this.contents.addShort(0x223d656c696620n, 7);
      escapeXml(name, this.contents);
      this.contents.push(ch('"'));
    } else if (this.currentFile.length !== 0) {
      this.contents.addShort(0x223d656c696620n, 7);
      // Reshaped for borrowck — clone current_file slice before mutable borrow of contents
      const cf = kept(this.currentFile);
      escapeXml(cf, this.contents);
      this.contents.push(ch('"'));
    }
    // Std::io::Write removed; bun_io::Write (top-level) provides write_fmt.
    if (lineNumber > 0) {
      failureOf(
        () => WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(this.contents, ` line="${lineNumber}"`, OfBridgeVecU8AsWrite_2),
        ThrownErrorError,
      );
    }
    this.contents.push(ch(" "));
    const offsetOfAttributes = this.contents.length;
    this.contents.addShort(0xa3en, 2);
    if (isFileSuite) {
      if (this.propertiesListToRepeatInEveryTestSuite === null) this.generatePropertiesList();
      const propertiesList = this.propertiesListToRepeatInEveryTestSuite;
      if (propertiesList !== null) {
        if (propertiesList.length !== 0) this.contents.add(propertiesList);
      }
    }
    this.suiteStack.push(
      new SuiteInfo(
        kept(name),
        offsetOfAttributes,
        Metrics.default().moved(),
        isFileSuite,
        /* startedNs */ isFileSuite ? this.fileStartNs : 0n,
      ),
    );
    this.currentDepth = (this.currentDepth + 1) >>> 0;
    if (isFileSuite) this.currentFile = kept(name);
  }

  /**
   * Close every suite still open for the current file. The file suite's
   * `time` is `elapsed_ns` when the caller measured it (the `--parallel`
   * coordinator replaying a worker's file), else now − `file_start_ns`.
   * A `file` with no test cases gets an empty suite, so the report lists every file that ran.
   */
  endFile(this: Pinned<JunitReporter>, file: Bytes | null, elapsedNs: u64 | null): void {
    "use inline";
    if (file !== null && !isSame(this.currentFile, file)) {
      this.endFile(null, null);
      this.beginTestSuite(file);
    }
    while (this.suiteStack.length !== 0) {
      this.endTestSuite(elapsedNs);
    }
    this.currentFile = NOTHING;
  }

  endTestSuite(this: Pinned<JunitReporter>, fileElapsedNs: u64 | null): void {
    if (this.suiteStack.length === 0) return;
    this.currentDepth = (this.currentDepth - 1) >>> 0;
    const suiteInfo = this.suiteStack.swapRemove(this.suiteStack.length - 1);
    const elapsedTimeSeconds =
      suiteInfo.isFileSuite && fileElapsedNs !== null
        ? Number(fileElapsedNs) / Number(NS_PER_S)
        : suiteInfo.isFileSuite && suiteInfo.startedNs > 0n
          ? Number(saturatingSubU64(Timespec.now(TimespecMockMode.ForceRealTime).ns(), suiteInfo.startedNs)) / Number(NS_PER_S)
          : Number(suiteInfo.metrics.elapsedTime) / Number(MS_PER_S);
    // Reshaped for borrowck — get hostname first
    const hostname2 = this.getHostname();
    const hostname = hostname2 !== null ? pinned(Buf.of(hostname2)) : pinned(new Buf());
    // Insert the summary attributes
    const summary = pinned(new Buf());
    failureOf(
      () =>
        WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
          summary,
          `tests="${suiteInfo.metrics.testCases}" assertions="${suiteInfo.metrics.assertions}" failures="${suiteInfo.metrics.failures}" skipped="${suiteInfo.metrics.skipped}" time="${shownFloat64(elapsedTimeSeconds, null)}" hostname="${asUtf8(hostname.bytes())}" timestamp="`,
          OfBridgeVecU8AsWrite_2,
        ),
      ThrownErrorError,
    );
    // Std::io::Write removed; bun_io::Write (top-level) provides write_fmt.
    writeIso8601(summary, this.fileStartUnixMs);
    summary.push(ch('"'));
    const all = pinned(new Buf());
    all.reserve(summary.length);
    for (const item of summary.bytes()) {
      all.push(item);
    }
    this.contents.splice(suiteInfo.offsetOfAttributes, suiteInfo.offsetOfAttributes, all);
    const indent = JunitReporter.getIndent(this.currentDepth);
    this.contents.add(indent);
    this.contents.addText("</testsuite>\n");
    if (this.suiteStack.length !== 0) {
      const last = this.suiteStack.length - 1;
      this.suiteStack.room[last].metrics.add(suiteInfo.metrics);
    } else {
      this.totalMetrics.add(suiteInfo.metrics);
    }
  }

  /**
   * Open/close `<testsuite>` elements so the stack matches `t.file` and
   * `t.scopes`, then write the `<testcase>`.
   */
  recordTestCase(this: Pinned<JunitReporter>, t: Pinned<TestCaseReport>): void {
    if (!isSame(this.currentFile, t.file)) {
      while (this.suiteStack.length > 0) {
        const top = this.suiteStack.room[this.suiteStack.length - 1];
        if (top.isFileSuite) break;
        this.endTestSuite(null);
      }
      if (this.currentFile.length !== 0) this.endTestSuite(null);
      this.beginTestSuite(t.file);
    }
    if (this.suites === JunitSuites.Flat) {
      const name = pinned(new Buf());
      const all = t.scopes.all();
      for (const [scope] of all) {
        name.add(scope);
        name.addShort(0x203e20n, 3);
      }
      name.add(t.name);
      this.writeTestCase(t, name.bytes(), t.file);
      return;
    }
    // Only the flat form includes describe blocks with an empty title, like Vitest.
    const scopes = pinned(t.scopes.clone());
    scopes.retain(([name]) => {
      return name.length !== 0;
    });
    // Keep the longest prefix of open describe suites that matches
    // `scopes`; close the rest, then open what is missing.
    const open = subarray(this.suiteStack.room, 1, this.suiteStack.length);
    const all = scopes.all();
    const count = Math.min(open.length, all.length);
    let count2 = 0;
    for (let i = 0; i < count; i++) {
      const suite = open[i];
      const name = all[i][0];
      if (!isSame(suite.name, name)) break;
      count2++;
    }
    const end = open.length;
    for (let i = count2; i < end; i++) {
      this.endTestSuite(null);
    }
    for (let i = count2; i < scopes.length; i++) {
      const [name, line] = scopes.room[i];
      this.beginTestSuiteWithLine(name, line, false);
    }
    // Innermost scope first, matching what the serial reporter always did.
    const className = pinned(new Buf());
    const bytess = scopes.all();
    const bytessCount = bytess.length;
    for (let i = 0; i < bytessCount; i++) {
      const name = bytess[bytess.length - 1 - i][0];
      if (i > 0) className.addShort(0x203e20n, 3);
      className.add(name);
    }
    this.writeTestCase(t, t.name, className.bytes());
  }

  /** Writes `<failure>`, or Surefire's `<flakyFailure>` / `<rerunFailure>` for a retried test. */
  writeFailure(this: Pinned<JunitReporter>, indent: Bytes, element: Bytes, failure: Pinned<TestFailure> | null): void {
    const typeName = failure !== null && failure.name.length !== 0 ? failure.name.bytes() : letters("Error");
    this.contents.add(indent);
    this.contents.addShort(0x3c2020n, 3);
    this.contents.add(element);
    this.contents.addShort(0x223d6570797420n, 7);
    escapeXml(typeName, this.contents);
    this.contents.push(ch('"'));
    if (failure !== null && failure.message.length !== 0) {
      this.contents.addText(' message="');
      escapeXml(failure.message.bytes(), this.contents);
      this.contents.push(ch('"'));
    }
    if (failure !== null && failure.uncaught) this.contents.addText(' uncaught="true"');
    if (failure !== null && failure.body.length !== 0) {
      this.contents.push(ch(">"));
      escapeXml(failure.body.bytes(), this.contents);
      this.contents.addShort(0x2f3cn, 2);
      this.contents.add(element);
      this.contents.addShort(0xa3en, 2);
    } else {
      this.contents.addShort(0xa3e2f20n, 4);
    }
  }

  writeTestCase(this: Pinned<JunitReporter>, t: Pinned<TestCaseReport>, name: Bytes, className: Bytes): void {
    const { file, status, assertions, elapsedNs, lineNumber, failure } = t;
    // Std::io::Write removed; bun_io::Write (top-level) provides write_fmt.
    const elapsedNsF64 = Number(elapsedNs);
    const elapsedMs: number = elapsedNsF64 / Number(NS_PER_MS);
    if (this.suiteStack.length !== 0) {
      const last = this.suiteStack.length - 1;
      const currentSuite = this.suiteStack.room[last];
      currentSuite.metrics.elapsedTime = saturatingAddU64(currentSuite.metrics.elapsedTime, u64OfFloat(elapsedMs));
      currentSuite.metrics.testCases = (currentSuite.metrics.testCases + 1) >>> 0;
      currentSuite.metrics.assertions = (currentSuite.metrics.assertions + assertions) >>> 0;
    }
    const indent = JunitReporter.getIndent(this.currentDepth);
    this.contents.add(indent);
    this.contents.addText("<testcase");
    this.contents.addShort(0x223d656d616e20n, 7);
    escapeXml(name, this.contents);
    this.contents.addText('" classname="');
    escapeXml(className, this.contents);
    this.contents.push(ch('"'));
    const elapsedSeconds: number = elapsedMs / Number(MS_PER_S);
    failureOf(
      () =>
        WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
          this.contents,
          ` time="${displayed(trimmedPrecision(elapsedSeconds))}"`,
          OfBridgeVecU8AsWrite_2,
        ),
      ThrownErrorError,
    );
    this.contents.addShort(0x223d656c696620n, 7);
    escapeXml(file, this.contents);
    this.contents.push(ch('"'));
    if (lineNumber > 0) {
      failureOf(
        () => WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(this.contents, ` line="${lineNumber}"`, OfBridgeVecU8AsWrite_2),
        ThrownErrorError,
      );
    }
    failureOf(
      () => WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(this.contents, ` assertions="${assertions}"`, OfBridgeVecU8AsWrite_2),
      ThrownErrorError,
    );
    switch (status) {
      case TestRunnerExecutionResult.Pass:
        if (t.earlierFailures.length === 0) {
          this.contents.addShort(0xa3e2f20n, 4);
          return;
        }
        this.contents.addShort(0xa3en, 2);
        for (const earlier of t.earlierFailures.all()) {
          this.writeFailure(indent, letters("flakyFailure"), earlier);
        }
        this.contents.add(indent);
        this.contents.addText("</testcase>\n");
        return;
    }
    if (resultIsFail(status)) {
      if (this.suiteStack.length !== 0) {
        const last = this.suiteStack.length - 1;
        this.suiteStack.room[last].metrics.failures = (this.suiteStack.room[last].metrics.failures + 1) >>> 0;
      }
      this.contents.addShort(0xa3en, 2);
      const described = TestFailure.fromResult(status, assertions);
      this.writeFailure(indent, letters("failure"), described ?? failure);
      for (const earlier of t.earlierFailures.all()) {
        this.writeFailure(indent, letters("rerunFailure"), earlier);
      }
      this.contents.add(indent);
      this.contents.addText("</testcase>\n");
      return;
    }
    switch (status) {
      case TestRunnerExecutionResult.SkippedBecauseLabel:
      case TestRunnerExecutionResult.Skip:
        if (this.suiteStack.length !== 0) {
          const last = this.suiteStack.length - 1;
          this.suiteStack.room[last].metrics.skipped = (this.suiteStack.room[last].metrics.skipped + 1) >>> 0;
        }
        this.contents.addShort(0xa3en, 2);
        this.contents.add(indent);
        this.contents.addText("  <skipped />\n");
        this.contents.add(indent);
        this.contents.addText("</testcase>\n");
        return;
      case TestRunnerExecutionResult.Todo:
        if (this.suiteStack.length !== 0) {
          const last = this.suiteStack.length - 1;
          this.suiteStack.room[last].metrics.skipped = (this.suiteStack.room[last].metrics.skipped + 1) >>> 0;
        }
        this.contents.addShort(0xa3en, 2);
        this.contents.add(indent);
        this.contents.addText('  <skipped message="TODO" />\n');
        this.contents.add(indent);
        this.contents.addText("</testcase>\n");
        return;
    }
    unreachable();
  }

  writeToFile(this: Pinned<JunitReporter>, path: Bytes): void {
    if (this.contents.length === 0) return;
    this.endFile(null, null);
    const metrics = pinned(this.totalMetrics.copy());
    const elapsedTime: number = nanoTimestamp().sub(startTime()).signedNumber() / Number(NS_PER_S);
    const summary = pinned(new Buf());
    // Std::io::Write removed; bun_io::Write (top-level) provides write_fmt.
    failureOf(
      () =>
        WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
          summary,
          `tests="${metrics.testCases}" assertions="${metrics.assertions}" failures="${metrics.failures}" skipped="${metrics.skipped}" time="${shownFloat64(elapsedTime, null)}"`,
          OfBridgeVecU8AsWrite_2,
        ),
      ThrownErrorError,
    );
    const all = pinned(new Buf());
    all.reserve(summary.length);
    for (const item of summary.bytes()) {
      all.push(item);
    }
    this.contents.splice(this.offsetOfTestsuitesValue, this.offsetOfTestsuitesValue, all);
    this.contents.addText("</testsuites>\n");
    const result = caught((): Pinned<File> => File.makeOpen(path, WRONLY | CREAT | TRUNC, 436), ThrownSysErrorError);
    if (result instanceof ThrownSysErrorError) {
      const err = result.error;
      outputErr(errorErrNameName({ kind: ErrorKind.JUnitReportFailed }), "Failed to write JUnit report to {}\n{}", [
        asUtf8(path),
        displayed(err),
      ]);
    } else {
      const fd = result;
      try {
        const result = failureOf(() => fd.writeAll(this.contents.bytes()), ThrownSysErrorError);
        if (!!(result instanceof ThrownSysErrorError)) {
          const err = result.error;
          outputErr(errorErrNameName({ kind: ErrorKind.JUnitReportFailed }), "Failed to write JUnit report to {}\n{}", [
            asUtf8(path),
            displayed(err),
          ]);
        }
      } finally {
        fd.drop();
      }
    }
  }
}

class SuiteInfo implements Value {
  constructor(
    readonly name: Bytes,
    readonly offsetOfAttributes: usize,
    readonly metrics: Inline<Pinned<Metrics>>,
    readonly isFileSuite: boolean,
    readonly startedNs: u64,
  ) {}
}

class Metrics implements Value {
  constructor(
    public testCases: u32,
    public assertions: u32,
    public failures: u32,
    public skipped: u32,
    public elapsedTime: u64,
  ) {}

  moved(): Metrics {
    return new Metrics(this.testCases, this.assertions, this.failures, this.skipped, this.elapsedTime);
  }

  copy(): Metrics {
    return new Metrics(this.testCases, this.assertions, this.failures, this.skipped, this.elapsedTime);
  }

  static default(): Pinned<Metrics> {
    return new Metrics(/* testCases */ 0, /* assertions */ 0, /* failures */ 0, /* skipped */ 0, /* elapsedTime */ 0n);
  }

  add(this: Pinned<Metrics>, other: Pinned<Metrics>): void {
    "use inline";
    this.testCases = (this.testCases + other.testCases) >>> 0;
    this.assertions = (this.assertions + other.assertions) >>> 0;
    this.failures = (this.failures + other.failures) >>> 0;
    this.skipped = (this.skipped + other.skipped) >>> 0;
  }
}

class PropertiesList implements Value {
  constructor(
    readonly ci: Bytes,
    readonly commit: Bytes,
  ) {}
}

const SPACES: Bytes = bytesOf("                                                                                ");

const INDENT_SIZE: u32 = 2;

/** An entry of `include` or `exclude`. */
class ReactCompilerEntry implements Value {
  constructor(
    /** As written. A pattern like "** /*.stories.tsx" is matched against the file's path relative to the run directory. */
    readonly written: Bytes,
    /** Resolved against the run directory, so that ".", "../../apps/web" and "../.." mean the folders they point to. */
    readonly absolute: Bytes,
  ) {}
}

/** Leaked on purpose: every thread's transpiler calls it until the process exits. */
export function reactCompilerFilter(scope: Pinned<ReactCompilerScope>, root: Bytes): (a: Bytes) => boolean {
  const entries = (written: Lasting<Bytes[]>): Pinned<Vec<ReactCompilerEntry>> => {
    const all = pinned(new Vec<ReactCompilerEntry>());
    all.reserve(written.length);
    for (const item of written) {
      const absolute = pinned(GenericPath.resolve([root, cowDeref_U8s(fromPortable(item))]).intoPortable());
      const written2 = stripPrefix(item, "./") ?? item;
      const bytes = kept(written2);
      const rest = stripSuffix(absolute.asSlice(), "/");
      const absoluteBytes = absolute.asSlice();
      all.push(new ReactCompilerEntry(bytes, kept(rest ?? absoluteBytes)));
    }
    return all;
  };
  const include = entries(scope.include.all());
  const exclude = entries(scope.exclude.all());
  return (path: Bytes): boolean => {
    // A `data:` URL is in no folder, and can be longer than the buffers `relative()` uses.
    if (!isAbsolute(path)) return false;
    // The original of a mocked module is loaded as "file.ts?actual".
    const path2 = path.subarray(0, immutableIndexOfChar(path, ch("?")) ?? path.length);
    const name = basename(path2);
    const stem = name.subarray(0, name.length - extension(name).length);
    if (REACT_COMPILER_FILTER_TABLE.some(x => endsWith(stem, x))) return false;
    const relative = pinned(GenericPath.relative(root, path2).intoPortable());
    const path3 = toPortable(path2);
    const matches = (entry: ReactCompilerEntry): boolean => {
      // A folder matches everything inside it.
      const rest = stripPrefixBytes(cowDeref_U8s(path3), entry.absolute);
      return (
        (rest !== null && (rest.length === 0 || rest[0] === ch("/"))) ||
        match(entry.written, relative.asSlice()).matches ||
        match(entry.absolute, cowDeref_U8s(path3)).matches
      );
    };
    return (include.length === 0 || include.all().some(x => matches(x))) && !exclude.all().some(x => matches(x));
  };
}

/**
 * Drain the event loop after a file's tests finish, like a node process
 * would before exiting; the vendored-node-test runner opts in via
 * `BUN_TEST_DRAIN_EVENT_LOOP=1` so mustCall()-style exit checks see
 * completed async work. Off by default: bun suites keep exit-after-tests.
 */
function shouldDrainEventLoop(): boolean {
  return BUN_TEST_DRAIN_EVENT_LOOP.get() ?? false;
}

/** jest and vitest never run a test file's `process.on('exit')` listeners; node's test harness asserts from them. */
export function skipExitListeners(reporter: Pinned<CommandLineReporter>): boolean {
  "use inline";
  return !(reporter.jest.nodeTestUsed || shouldDrainEventLoop());
}

/** `ExitHandler::requested` at the end of a run, which does not wait for the event loop to run dry. */
export function exitIsRequested(): boolean {
  return !shouldDrainEventLoop();
}

export class CommandLineReporter implements Value {
  constructor(
    readonly jest: Inline<Pinned<TestRunner>>,
    readonly repeatCount: u32,
    public lastPrintedDot: boolean,
    /** Set in a `--parallel` worker, which sends per-test output to the coordinator instead of to stderr. */
    public worker: Pinned<CoordinatorLink> | null,
    readonly failuresToRepeatBuf: Inline<Pinned<Buf>>,
    readonly skipsToRepeatBuf: Inline<Pinned<Buf>>,
    readonly todosToRepeatBuf: Inline<Pinned<Buf>>,
    readonly reporters: Inline<Pinned<ReportersConfig>>,
    readonly reporterOutfile: Bytes | null,
    /** `--timings`: loaded before the run, updated per file, written back under `--update-timings`. */
    public timings: Pinned<Timings> | null,
    readonly updateTimings: boolean,
    readonly isShard: boolean,
  ) {}

  static printTestLine<DIM extends Exact<boolean>>(
    status: TestRunnerExecutionResult,
    buntest: BunTest,
    sequence: Pinned<ExecutionSequence>,
    testEntry: Pinned<ExecutionEntry>,
    elapsedNs: u64,
    writer: Pinned<Buf>,
    dim: DIM,
  ): void {
    const initialRetryCount = testEntry.retryCount;
    const attempts = (((initialRetryCount - sequence.remainingRetryCount) >>> 0) + 1) >>> 0;
    const initialRepeatCount = testEntry.repeatCount;
    const repeats = (((initialRepeatCount - sequence.remainingRepeatCount) >>> 0) + 1) >>> 0;
    const scopesStack = boundedArrayAlignedDefault<Pinned<DescribeScope>, 64>(64);
    const iterator = buntest.scopesFrom(testEntry.base.parent);
    for (;;) {
      const scope = iterator.iteratorNext();
      if (scope === null) break;
      if (failureOf(() => boundedArrayAlignedPush(scopesStack, scope), ThrownOverflowError) instanceof ThrownOverflowError) break;
    }
    const scopes = boundedArrayAlignedAsSlice(scopesStack);
    const displayLabel = testEntry.base.name ?? letters("(unnamed)");
    // Quieter output when claude code is in use.
    if (!isAiAgent() || !resultIsPass(status, PendingIs.PendingIsFail)) {
      // `color_code`/`line_color_code` literals are inlined at use sites
      // below via `if DIM { ... } else { ... }` to avoid runtime `format!`.
      // `switch (Output.enable_ansi_colors_stderr) { inline else => |_| ... }` — the
      // captured bool was unused except for monomorphization; collapsed to runtime.
      switch (status) {
        case TestRunnerExecutionResult.FailBecauseExpectedAssertionCount: {
          // not sent to writer so it doesn't get printed twice
          const expectAssertions = sequence.expectAssertions;
          const expectedCount = expectAssertions.kind === ExpectAssertionsKind.Exact ? expectAssertions.value : 12345;
          outputErr(
            errorErrNameName({ kind: ErrorKind.AssertionError }),
            "expected <green>{} assertion{}<r>, but test ended with <red>{} assertion{}<r>\n",
            [`${expectedCount}`, expectedCount === 1 ? "" : "s", `${sequence.expectCallCount}`, sequence.expectCallCount === 1 ? "" : "s"],
          );
          flush();
          break;
        }
        case TestRunnerExecutionResult.FailBecauseExpectedHasAssertions:
          outputErr(
            errorErrNameName({ kind: ErrorKind.AssertionError }),
            "received <red>0 assertions<r>, but expected <green>at least one assertion<r> to be called\n",
          );
          flush();
          break;
        case TestRunnerExecutionResult.FailBecauseTimeout:
        case TestRunnerExecutionResult.FailBecauseHookTimeout:
        case TestRunnerExecutionResult.FailBecauseTimeoutWithDoneCallback:
        case TestRunnerExecutionResult.FailBecauseHookTimeoutWithDoneCallback:
          if (isGithubAction()) {
            outputPrintError(
              `::error title=error: Test "${displayed(githubActionProperty(displayLabel))}" timed out after ${testEntry.timeout}ms::\n`,
            );
            flush();
          }
          break;
      }
      if (enableAnsiColorsStderr()) {
        const end = scopes.length;
        for (let i = 0; i < end; i++) {
          const index = scopes.length - 1 - i;
          const name = scopes[index].base.name ?? NOTHING;
          if (name.length === 0) continue;
          failureOf(() => vecWriteAll(writer, letters(" ")), ThrownErrorError);
          const prefix = dim ? pinned(strIntoPrettyBuf("<r><d>", true)) : pinned(strIntoPrettyBuf("<r>", true));
          failureOf(() => vecWriteAll(writer, prefix.bytes()), ThrownErrorError);
          failureOf(() => vecWriteAll(writer, name), ThrownErrorError);
          failureOf(() => vecWriteAll(writer, strIntoPrettyBuf("<d>", true).bytes()), ThrownErrorError);
          failureOf(() => vecWriteAll(writer, letters(" >")), ThrownErrorError);
        }
      } else {
        const end = scopes.length;
        for (let i = 0; i < end; i++) {
          const index = scopes.length - 1 - i;
          const name = scopes[index].base.name ?? NOTHING;
          if (name.length === 0) continue;
          failureOf(() => vecWriteAll(writer, letters(" ")), ThrownErrorError);
          failureOf(() => vecWriteAll(writer, name), ThrownErrorError);
          failureOf(() => vecWriteAll(writer, letters(" >")), ThrownErrorError);
        }
      }
      if (enableAnsiColorsStderr()) {
        const labelPrefix = dim ? pinned(strIntoPrettyBuf("<r><d> ", true)) : pinned(strIntoPrettyBuf("<r><b> ", true));
        failureOf(() => vecWriteAll(writer, labelPrefix.bytes()), ThrownErrorError);
        failureOf(() => vecWriteAll(writer, displayLabel), ThrownErrorError);
        failureOf(() => vecWriteAll(writer, strIntoPrettyBuf("<r>", true).bytes()), ThrownErrorError);
      } else {
        failureOf(() => vecWriteAll(writer, letters(" ")), ThrownErrorError);
        failureOf(() => vecWriteAll(writer, displayLabel), ThrownErrorError);
      }
      // Print attempt count if test was retried (attempts > 1)
      if (attempts > 1) {
        failureOf(
          () =>
            WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
              writer,
              tinted(enableAnsiColorsStderr(), c => ` ${c.d}(attempt ${attempts})${c.r}`),
              OfBridgeVecU8AsWrite_2,
            ),
          ThrownErrorError,
        );
      }
      // Print repeat count if test failed on a repeat (repeats > 1)
      if (repeats > 1) {
        failureOf(
          () =>
            WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
              writer,
              tinted(enableAnsiColorsStderr(), c => ` ${c.d}(run ${repeats})${c.r}`),
              OfBridgeVecU8AsWrite_2,
            ),
          ThrownErrorError,
        );
      }
      if (elapsedNs > NS_PER_US * 10n) {
        failureOf(
          () =>
            WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
              writer,
              ` ${displayed(new ElapsedFormatter(enableAnsiColorsStderr(), elapsedNs))}`,
              OfBridgeVecU8AsWrite_2,
            ),
          ThrownErrorError,
        );
      }
      failureOf(() => vecWriteAll(writer, letters("\n")), ThrownErrorError);
      const colors = enableAnsiColorsStderr();
      switch (status) {
        case TestRunnerExecutionResult.Pending:
        case TestRunnerExecutionResult.Pass:
        case TestRunnerExecutionResult.Skip:
        case TestRunnerExecutionResult.SkippedBecauseLabel:
        case TestRunnerExecutionResult.Todo:
        case TestRunnerExecutionResult.Fail:
          return;
        case TestRunnerExecutionResult.FailBecauseFailingTestPassed:
        case TestRunnerExecutionResult.FailBecauseFailsTestPassed: {
          const result = failureOf(
            () =>
              WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
                writer,
                tinted(
                  colors,
                  c =>
                    `  ${c.d}^${c.r} ${c.red}this test is marked as failing but it passed.${c.r} ${c.d}Remove \`.${scopeModeTagName(testEntry.base.mode)}\` if tested behavior now works${c.r}\n`,
                ),
                OfBridgeVecU8AsWrite_2,
              ),
            ThrownErrorError,
          );
          // printed above
          return;
        }
        case TestRunnerExecutionResult.FailBecauseTodoPassed: {
          const result = failureOf(
            () =>
              WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
                writer,
                tinted(
                  colors,
                  c =>
                    `  ${c.d}^${c.r} ${c.red}this test is marked as todo but passes.${c.r} ${c.d}Remove \`.todo\` if tested behavior now works${c.r}\n`,
                ),
                OfBridgeVecU8AsWrite_2,
              ),
            ThrownErrorError,
          );
          return;
        }
        case TestRunnerExecutionResult.FailBecauseExpectedAssertionCount:
        case TestRunnerExecutionResult.FailBecauseExpectedHasAssertions:
          return;
        case TestRunnerExecutionResult.FailBecauseTimeout: {
          const result = failureOf(
            () =>
              WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
                writer,
                tinted(colors, c => `  ${c.d}^${c.r} ${c.red}this test timed out after ${testEntry.timeout}ms.${c.r}\n`),
                OfBridgeVecU8AsWrite_2,
              ),
            ThrownErrorError,
          );
          return;
        }
        case TestRunnerExecutionResult.FailBecauseHookTimeout: {
          const result = failureOf(
            () =>
              WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
                writer,
                tinted(colors, c => `  ${c.d}^${c.r} ${c.red}a beforeEach/afterEach hook timed out for this test.${c.r}\n`),
                OfBridgeVecU8AsWrite_2,
              ),
            ThrownErrorError,
          );
          return;
        }
        case TestRunnerExecutionResult.FailBecauseTimeoutWithDoneCallback: {
          const result = failureOf(
            () =>
              WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
                writer,
                tinted(
                  colors,
                  c =>
                    `  ${c.d}^${c.r} ${c.red}this test timed out after ${testEntry.timeout}ms, before its done callback was called.${c.r} ${c.d}If a done callback was not intended, remove the last parameter from the test callback function${c.r}\n`,
                ),
                OfBridgeVecU8AsWrite_2,
              ),
            ThrownErrorError,
          );
          return;
        }
        default: {
          const result = failureOf(
            () =>
              WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
                writer,
                tinted(
                  colors,
                  c =>
                    `  ${c.d}^${c.r} ${c.red}a beforeEach/afterEach hook timed out before its done callback was called.${c.r} ${c.d}If a done callback was not intended, remove the last parameter from the hook callback function${c.r}\n`,
                ),
                OfBridgeVecU8AsWrite_2,
              ),
            ThrownErrorError,
          );
          return;
        }
      }
    }
  }

  /**
   * Everything a structured reporter needs about one finished test. Built
   * once in `handle_test_completed`; the serial runner hands it straight
   * to `JunitReporter::record_test_case`, a `--parallel` worker encodes it
   * on its `TestDone` frame and the coordinator replays it.
   */
  static testCaseReport(
    status: TestRunnerExecutionResult,
    buntest: BunTest,
    sequence: Pinned<ExecutionSequence>,
    testEntry: Pinned<ExecutionEntry>,
    elapsedNs: u64,
    failure: Pinned<TestFailure> | null,
    earlierFailures: Pinned<Vec<Pinned<TestFailure>>>,
  ): Pinned<TestCaseReport> {
    const file = junitFileName(buntest.file.path);
    // Innermost first while walking up; reversed below.
    const scopes = pinned(new Vec<[Bytes, u32]>());
    const iterator = buntest.scopesFrom(testEntry.base.parent);
    for (let scope = iterator.iteratorNext(); scope !== null; scope = iterator.iteratorNext()) {
      if (scopes.length === 64) break;
      const name = scope.base.name;
      if (name !== null) {
        scopes.push([name, scope.base.lineNo]);
      }
    }
    reversePart(scopes.room, 0, scopes.length);
    const name = testEntry.base.name;
    return new TestCaseReport(
      file,
      scopes.moved(),
      name ?? letters("(unnamed)"),
      status,
      /* assertions */ sequence.expectCallCount,
      elapsedNs,
      /* lineNumber */ testEntry.base.lineNo,
      failure,
      earlierFailures.moved(),
    );
  }

  /** An error outside of any test fails the run, so structured reporters get it as a failed test case of its file. */
  recordUnhandledError(this: Pinned<CommandLineReporter>, filePath: Bytes, failure: Pinned<TestFailure>): void {
    const report = pinned(
      new TestCaseReport(
        junitFileName(filePath),
        /* scopes */ new Vec<[Bytes, u32]>(),
        /* name */ letters("(unhandled error)"),
        /* status */ TestRunnerExecutionResult.Fail,
        /* assertions */ 0,
        /* elapsedNs */ 0n,
        /* lineNumber */ 0,
        failure,
        /* earlierFailures */ new Vec<Pinned<TestFailure>>(),
      ),
    );
    const worker = this.worker;
    if (worker !== null) {
      workerEmitTestDone(worker, NOTHING, report);
      return;
    }
    this.withJunit(junit => {
      unfailing(() => junit.recordTestCase(report), ThrownRuntimeErrorError);
    });
  }

  summary(this: Pinned<CommandLineReporter>): Pinned<Summary> {
    return this.jest.summary.copy();
  }

  updateSummary(this: Pinned<CommandLineReporter>, update: (a: Pinned<Summary>) => void): void {
    "use inline";
    cellWithTaken_JestSummaryUnitFn(this.jest.summary, update);
  }

  countFailedFile(this: Pinned<CommandLineReporter>): void {
    this.updateSummary(summary => {
      summary.fail = (summary.fail + 1) >>> 0;
      summary.files = (summary.files + 1) >>> 0;
    });
  }

  withJunit(this: Pinned<CommandLineReporter>, f: (a: Pinned<JunitReporter>) => void): void {
    const junit = this.reporters.junit;
    this.reporters.junit = null as Pinned<JunitReporter> | null;
    let result: true | null;
    if (junit !== null) {
      f(junit);
      result = true;
    } else {
      result = null;
    }
    this.reporters.junit = junit;
  }

  recordTiming(this: Pinned<CommandLineReporter>, file: Bytes, startedMs: i64): void {
    const timings = this.timings;
    this.timings = null as Pinned<Timings> | null;
    if (timings !== null) timings.recordSince(file, startedMs);
    this.timings = timings;
  }

  static handleTestCompleted(
    buntest: BunTest,
    sequence: Pinned<ExecutionSequence>,
    testEntry: Pinned<ExecutionEntry>,
    elapsedNs: u64,
  ): void {
    const this_ = buntest.reporter;
    const outputBuf = pinned(new Buf());
    const initialLength = outputBuf.length;
    const executionResult = sequence.result;
    if (executionResult !== TestRunnerExecutionResult.SkippedBecauseLabel) {
      const basic = resultBasicResult(executionResult);
      const dotsBranch =
        this_.reporters.dots && (basic === Basic.Pass || basic === Basic.Skip || basic === Basic.Todo || basic === Basic.Pending);
      if (dotsBranch) {
        const colors = enableAnsiColorsStderr();
        switch (basic as Basic) {
          case Basic.Pass: {
            const result = failureOf(
              () =>
                WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
                  outputBuf,
                  tinted(colors, c => `${c.r}${c.green}.${c.r}`),
                  OfBridgeVecU8AsWrite_2,
                ),
              ThrownErrorError,
            );
            break;
          }
          case Basic.Skip: {
            const result = failureOf(
              () =>
                WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
                  outputBuf,
                  tinted(colors, c => `${c.r}${c.yellow}.${c.d}`),
                  OfBridgeVecU8AsWrite_2,
                ),
              ThrownErrorError,
            );
            break;
          }
          case Basic.Todo: {
            const result = failureOf(
              () =>
                WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
                  outputBuf,
                  tinted(colors, c => `${c.r}${c.magenta}.${c.r}`),
                  OfBridgeVecU8AsWrite_2,
                ),
              ThrownErrorError,
            );
            break;
          }
          case Basic.Pending: {
            const result = failureOf(
              () =>
                WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
                  outputBuf,
                  tinted(colors, c => `${c.r}${c.d}.${c.r}`),
                  OfBridgeVecU8AsWrite_2,
                ),
              ThrownErrorError,
            );
            break;
          }
          default: {
            const result = failureOf(
              () =>
                WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
                  outputBuf,
                  tinted(colors, c => `${c.r}${c.red}.${c.r}`),
                  OfBridgeVecU8AsWrite_2,
                ),
              ThrownErrorError,
            );
            break;
          }
        }
        this_.lastPrintedDot = true;
      } else if (!(basic !== Basic.Fail && this_.reporters.onlyFailures)) {
        // when using --only-failures, only print failures
        this_.jest.bunTestRoot.onBeforePrint();
        if (enableAnsiColorsStderr()) {
          failureOf(() => vecWriteAll(outputBuf, fmtStatusTextLine(executionResult, true).bytes()), ThrownErrorError);
        } else {
          failureOf(() => vecWriteAll(outputBuf, fmtStatusTextLine(executionResult, false).bytes()), ThrownErrorError);
        }
        let dim: boolean;
        switch (basic) {
          case Basic.Todo:
            dim = !this_.jest.runTodo;
            break;
          case Basic.Skip:
          case Basic.Pending:
            dim = true;
            break;
          default:
            dim = false;
            break;
        }
        if (dim) {
          CommandLineReporter.printTestLine(executionResult, buntest, sequence, testEntry, elapsedNs, outputBuf, true);
        } else {
          CommandLineReporter.printTestLine(executionResult, buntest, sequence, testEntry, elapsedNs, outputBuf, false);
        }
        if (basic === Basic.Fail) writeNoteOnRefusal(outputBuf);
      }
    }
    const formattedLine = outputBuf.room.subarray(initialLength, outputBuf.length);
    let report: Pinned<TestCaseReport> | null;
    if (this_.jest.reportsToJunit) {
      const failure = sequence.failure;
      sequence.failure = null;
      const earlier = pinned(sequence.earlierFailures.taken());
      report = CommandLineReporter.testCaseReport(executionResult, buntest, sequence, testEntry, elapsedNs, failure, earlier);
    } else {
      report = null;
    }
    const worker = this_.worker;
    if (worker !== null) {
      workerEmitTestDone(worker, formattedLine, report);
    } else {
      let result: true | ThrownErrorError;
      try {
        errorWriter().writeAll(formattedLine);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        result = e;
      }
      if (report !== null) {
        const report2 = report;
        this_.withJunit(junit => {
          unfailing(() => junit.recordTestCase(report2), ThrownRuntimeErrorError);
        });
      }
    }
    if (!this_.reporters.dots && !this_.reporters.onlyFailures) {
      const result = resultBasicResult(executionResult);
      let toRepeat: Pinned<Buf> | null;
      switch (result) {
        case Basic.Skip:
          toRepeat = this_.skipsToRepeatBuf;
          break;
        case Basic.Todo:
          toRepeat = this_.todosToRepeatBuf;
          break;
        case Basic.Fail:
          toRepeat = this_.failuresToRepeatBuf;
          break;
        default:
          toRepeat = null;
          break;
      }
      if (toRepeat !== null) {
        cellWithTaken3(toRepeat, buf => {
          buf.add(formattedLine);
        });
      }
    }
    switch (executionResult) {
      case TestRunnerExecutionResult.Pending:
        break;
      case TestRunnerExecutionResult.Pass:
        this_.updateSummary(summary => {
          summary.pass = (summary.pass + 1) >>> 0;
        });
        break;
      case TestRunnerExecutionResult.Skip:
        this_.updateSummary(summary => {
          summary.skip = (summary.skip + 1) >>> 0;
        });
        break;
      case TestRunnerExecutionResult.Todo:
        this_.updateSummary(summary => {
          summary.todo = (summary.todo + 1) >>> 0;
        });
        break;
      case TestRunnerExecutionResult.SkippedBecauseLabel:
        this_.updateSummary(summary => {
          summary.skippedBecauseLabel = (summary.skippedBecauseLabel + 1) >>> 0;
        });
        break;
      default:
        this_.updateSummary(summary => {
          summary.fail = (summary.fail + 1) >>> 0;
        });
        if (this_.summary().fail === this_.jest.bail) {
          this_.bailOut(virtualMachineGet());
        }
        break;
    }
    this_.updateSummary(summary => {
      summary.expectations = saturatingAddU32(summary.expectations, sequence.expectCallCount);
    });
  }

  printSummary(this: Pinned<CommandLineReporter>): void {
    const summary_ = this.summary();
    const tests = (((((summary_.fail + summary_.pass) >>> 0) + summary_.skip) >>> 0) + summary_.todo) >>> 0;
    const files = summary_.files;
    const p = tests === 1 ? "" : "s";
    const p2 = files === 1 ? "" : "s";
    printTo(Destination.Stderr, `Ran ${tests} test${p} across ${files} file${p2}. `);
    printStartEnd(startTime(), nanoTimestamp());
  }

  /**
   * Prints that `--bail` hit its failure count, then exits with code 1. Tears down the VM the same way `exec` does.
   * A `--parallel` worker never gets here: its `jest.bail` is 0, and the coordinator counts the failures.
   */
  bailOut(this: Pinned<CommandLineReporter>, vm: VirtualMachine): never {
    this.printSummary();
    const p = this.jest.bail === 1 ? "" : "s";
    const p2 = this.jest.bail;
    printTintedTo(Destination.Stderr, c => `\nBailed out after ${p2} failure${p}${c.r}\n`);
    flush();
    this.writeJunitReportIfNeeded();
    this.writeTimingsIfNeeded();
    vm.exitHandler.exitCode = 1;
    vm.exitHandler.skipExitListeners = skipExitListeners(this);
    vm.exitHandler.requested = true;
    virtualMachineRunWithApiLock(vm, () => {
      virtualMachineOnExit(vm);
    });
    // Exit listeners need the runner, so release the `bun:test` GC roots after they run.
    this.jest.bunTestRoot.deinitForExit();
    virtualMachineRunWithApiLock_FnNever(vm, () => {
      virtualMachineGlobalExit(vm);
    });
  }

  /** Like the JUnit report, called before every exit path (including bail) so measured durations aren't lost. */
  writeTimingsIfNeeded(this: Pinned<CommandLineReporter>): void {
    "use inline";
    if (this.updateTimings) {
      const timings = this.timings;
      this.timings = null;
      if (timings !== null) {
        timings.write(this.isShard);
      }
    }
  }

  /**
   * Writes the JUnit reporter output file if a JUnit reporter is active and
   * an outfile path was configured. This must be called before any early exit
   * (e.g. bail) so that the report is not lost.
   */
  writeJunitReportIfNeeded(this: Pinned<CommandLineReporter>): void {
    const outfile = this.reporterOutfile;
    if (outfile !== null) {
      this.withJunit(junit => {
        failureOf(() => junit.writeToFile(outfile), ThrownRuntimeErrorError);
      });
    }
  }

  /** `bun test --aot --coverage`: the files that ran as compiled code join those that JSC has counted. */
  static addCompiledFilesToCoverage(vm: VirtualMachine): void {
    const files = pinned(new Vec<[Pinned<Buf>, Pinned<Vec<u64>>]>());
    const all = files.all();
    for (const [description, counts] of all) {
      const endOfPath = indexOfCharUsize(description.bytes(), 10);
      if (endOfPath === null) continue;
      const path = description.room.subarray(0, endOfPath);
      const ranges = description.room.subarray(endOfPath + 1, description.length);
      if (!BunTest__shouldGenerateCodeCoverage(stringViewFromBytes(path))) continue;
      const text = caught((): Pinned<Buf> => File.readFromFd(fdCwd(), path), ThrownSysErrorError);
      if (!!(text instanceof ThrownSysErrorError)) continue;
      const transpiled = transpileAsLoaded(path, text.bytes());
      if (transpiled === null) continue;
      ByteRangeMapping.addCompiledFile(path, text.bytes(), transpiled.sourceCode, transpiled.alreadyBundled, ranges, counts.all());
    }
  }

  /**
   * This process's coverage, one `Report` per instrumented file, sorted by
   * path, with `coveragePathIgnorePatterns` applied.
   */
  static forEachCoverageReport(vm: VirtualMachine, opts: Pinned<CodeCoverageOptions>, each: (a: Pinned<Report>) => void): void {
    ByteRangeMapping.withMap_2(map => {
      if (map.isEmpty()) return;
      const relativeDir = FileSystem.get().topLevelDir();
      const ignorePatterns = mappedList<Bytes, Prepared<Bytes>>(opts.ignorePatterns.all(), item => Prepared.new(item));
      const byteRanges = pinned(roomy<Pinned<ByteRangeMapping>>(map.size));
      const iterator = pinned(map.values());
      for (let entry = iterator.next(); entry !== null; entry = iterator.next()) {
        if (!isIgnored(ignorePatterns.all(), relativeDir, utf8BytesSlice(entry.sourceUrl))) byteRanges.push(entry);
      }
      sortSliceBy(byteRanges.all(), (a, b) => order(utf8BytesSlice(a.sourceUrl), utf8BytesSlice(b.sourceUrl)));
      for (const entry of byteRanges.all()) {
        const report = Report.generate(entry, opts.ignoreSourcemap);
        if (report !== null) each(report);
      }
    });
  }

  /** Returns false if `lcov.info` could not be written. */
  generateCodeCoverage(this: Pinned<CommandLineReporter>, vm: VirtualMachine, opts: Pinned<CodeCoverageOptions>): boolean {
    CommandLineReporter.addCompiledFilesToCoverage(vm);
    if (ByteRangeMapping.withMap(map => map.isEmpty())) return true;
    const reports = pinned(new Vec<Pinned<Report>>());
    CommandLineReporter.forEachCoverageReport(vm, opts, report => {
      reports.push(report.intoOwned());
    });
    const result = failureOf(() => printCoverageReports(opts, reports.all()), ThrownSysErrorError);
    if (result instanceof ThrownSysErrorError) {
      const err = result.error;
      errSys(err, "Failed to write lcov.info");
      return false;
    }
    return true;
  }
}

export class ReportersConfig implements Value {
  constructor(
    public dots: boolean,
    readonly onlyFailures: boolean,
    public junit: Pinned<JunitReporter> | null,
  ) {}

  moved(): ReportersConfig {
    return new ReportersConfig(this.dots, this.onlyFailures, this.junit);
  }
}

/**
 * Write the `--coverage` text table to stderr and/or `lcov.info` for
 * `reports` (sorted by path), and set `opts.fractions.failing`. The serial
 * runner passes this process's reports; the `--parallel` coordinator passes
 * reports merged from every worker. Errors only from writing `lcov.info`.
 */
export function printCoverageReports(opts: Pinned<CodeCoverageOptions>, reports: Lasting<Pinned<Report>[]>): void {
  "use inline";
  if (enableAnsiColorsStderr()) {
    testCommandPrintCoverageReports(opts, reports, true);
    return;
  }
  testCommandPrintCoverageReports(opts, reports, false);
}

function testCommandPrintCoverageReports<COLORS extends Exact<boolean>>(
  opts: Pinned<CodeCoverageOptions>,
  reports: Lasting<Pinned<Report>[]>,
  colors: COLORS,
): void {
  const relativeDir = FileSystem.get().topLevelDir();
  const thresholds = opts.fractions;
  const fractions = pinned(new Vec<Fraction>());
  fractions.reserve(reports.length);
  for (const report of reports) {
    fractions.push(report.fraction(thresholds));
  }
  const failing = fractions.all().some(x => x.failing);
  opts.fractions = opts.fractions.withFailing(failing);
  if (opts.reporters.text) printCoverageTable(relativeDir, thresholds, reports, fractions.all(), failing, colors);
  if (opts.reporters.lcov) writeLcovReport(opts, relativeDir, reports);
}

function printCoverageTable<COLORS extends Exact<boolean>>(
  relativeDir: Bytes,
  thresholds: Fraction,
  reports: Lasting<Pinned<Report>[]>,
  fractions: Lasting<Fraction[]>,
  failing: boolean,
  colors: COLORS,
): void {
  let maxFilenameLength: usize = 9;
  for (const report of reports) {
    const self = pinned(GenericPath.relative(relativeDir, cowDeref_U8s(report.sourceUrl)));
    maxFilenameLength = Math.max(maxFilenameLength, zStrLen(self.asSlice()));
  }
  const zero = new Fraction(/* functions */ 0, /* lines */ 0, /* stmts */ 0, /* failing */ false);
  let avg = zero;
  for (const f of fractions) {
    avg = avg.withFunctions(avg.functions + f.functions);
    avg = avg.withLines(avg.lines + f.lines);
    avg = avg.withStmts(avg.stmts + f.stmts);
  }
  let avgThresholds: Fraction;
  if (fractions.length === 0) {
    avgThresholds = zero;
  } else {
    const n = fractions.length;
    avg = avg.withFunctions(avg.functions / n);
    avg = avg.withLines(avg.lines / n);
    avg = avg.withStmts(avg.stmts / n);
    avgThresholds = thresholds;
  }
  // Writes below target a Vec and cannot fail.
  const out = pinned(new Buf());
  const separator = (out: Pinned<Buf>): void => {
    failureOf(
      () =>
        WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
          out,
          tinted(colors, c => `${c.r}${c.d}`),
          OfBridgeVecU8AsWrite_2,
        ),
      ThrownErrorError,
    );
    out.resize(out.length + maxFilenameLength + 2, ch("-"));
    const failure = failureOf(
      () =>
        WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
          out,
          tinted(colors, c => `|---------|---------|-------------------${c.r}\n`),
          OfBridgeVecU8AsWrite_2,
        ),
      ThrownErrorError,
    );
  };
  separator(out);
  out.addShort(0x656c6946n, 4);
  out.resize(out.length + maxFilenameLength - 4 + 1, ch(" "));
  let x: true | ThrownErrorError;
  if (colors) {
    const result = failureOf(
      () =>
        WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
          out,
          " \u001b[2m|\u001b[0m % Funcs \u001b[2m|\u001b[0m % Lines \u001b[2m|\u001b[0m Uncovered Line #s\n",
          OfBridgeVecU8AsWrite_2,
        ),
      ThrownErrorError,
    );
    x = result;
  } else {
    x = failureOf(
      () =>
        WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
          out,
          " | % Funcs | % Lines | Uncovered Line #s\n",
          OfBridgeVecU8AsWrite_2,
        ),
      ThrownErrorError,
    );
  }
  separator(out);
  let result: true | ThrownErrorError;
  try {
    writeFormatWithValues(letters("All files"), maxFilenameLength, avg, avgThresholds, failing, out, false, colors);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    result = e;
  }
  const result3 = failureOf(
    () =>
      WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
        out,
        tinted(colors, c => `${c.r}${c.d} |${c.r}\n`),
        OfBridgeVecU8AsWrite_2,
      ),
    ThrownErrorError,
  );
  const count = Math.min(reports.length, fractions.length);
  for (let i = 0; i < count; i++) {
    const report = reports[i];
    const fraction = fractions[i];
    let result: true | ThrownErrorError;
    try {
      textWriteFormat(report, maxFilenameLength, fraction, thresholds, relativeDir, out, colors);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      result = e;
    }
    out.push(10);
  }
  separator(out);
  // A closed stderr is not a reason to fail the run.
  let result4: true | ThrownErrorError;
  try {
    errorWriter().writeAll(out.bytes());
    result4 = true;
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    result4 = e;
  }
  flush();
}

/**
 * Render to `<reports_directory>/.lcov.info.<hex>.tmp` and rename it over
 * `lcov.info`, so an interrupted run never leaves a truncated report.
 */
function writeLcovReport(opts: Pinned<CodeCoverageOptions>, relativeDir: Bytes, reports: Lasting<Pinned<Report>[]>): void {
  const contents = pinned(new Buf(0x10000));
  for (const report of reports) {
    // Writing into a Vec cannot fail.
    failureOf(() => lcovWriteFormat(report, relativeDir, contents), ThrownErrorError);
  }
  const rand = zeros(8);
  randBytes(rand);
  const tmpname = pinned(new Buf());
  failureOf(
    () =>
      WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
        tmpname,
        `.lcov.info.${formatted(f => hexBytesFmt(rand, f, true))}.tmp`,
        OfBridgeVecU8AsWrite_2,
      ),
    ThrownErrorError,
  );
  const tooLong = (): Pinned<SysErrorError> => SysErrorError.fromCode(SystemErrno.ENAMETOOLONG, TAG_open).withPath(opts.reportsDirectory);
  const inReports = (name: Bytes): Pinned<GenericPath<Pinned<HeapBackend>>> => {
    try {
      return GenericPath.resolve([relativeDir, opts.reportsDirectory, name]).checkLen();
    } catch (e) {
      if (!(e instanceof ThrownNameTooLong)) throw e;
      throw new ThrownSysErrorError(tooLong());
    }
  };
  const self = inReports(tmpname.bytes());
  const tmpPath = self.asSlice();
  const self2 = inReports(letters("lcov.info"));
  const path = self2.asSlice();
  const dir = dirname(path);
  if (dir !== null) {
    const fs = NodeFS.default();
    let kept: Mkdir | null = null;
    let stringOrUndefined: StringOrUndefined | ThrownSysErrorError;
    try {
      try {
        const made = new Mkdir(pathLikeBorrowed(dir), MKDIR_DEFAULT_MODE, true);
        kept = made;
        stringOrUndefined = fs.mkdirRecursive(made);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        stringOrUndefined = e;
      }
    } finally {
      if (kept !== null) dropMkdir(kept);
    }
  }
  const tmp = Tmpfile.open_4(fdCwd(), tmpPath, CREAT | RDWR | TRUNC | O_CLOEXEC, 420);
  let tmpLives = true;
  try {
    borrow(tmp.file.value).writeAll(contents.bytes());
    try {
      tmpLives = false;
      tmp.finish(path);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorErrorAndTmpfileZStrFd)) throw e;
      const f = (given: [Pinned<SysErrorError>, Tmpfile<Bytes, Fd>]): Pinned<SysErrorError> => {
        const err = given[0];
        try {
          return err;
        } finally {
          dropTmpfileZStrFd(given[1]);
        }
      };
      throw new ThrownSysErrorError(f(e.error));
    }
    return;
  } finally {
    if (tmpLives) dropTmpfileZStrFd(tmp);
  }
}

export function BunTest__shouldGenerateCodeCoverage(testNameStr: CoreString): boolean {
  const zigSlice = testNameStr.toUtf8();
  // In this particular case, we don't actually care about non-ascii latin1 characters.
  // so we skip the ascii check
  const slice = utf8BytesSlice(zigSlice);
  // always ignore node_modules.
  if (contains(slice, letters("/node_modules/"))) return false;
  const options = virtualMachineGet().transpiler.options;
  // Skip the wrapper modules Bun generates for these suffixes. Other queries (a plugin's `./a.vue?x`) are user code.
  const query = indexOfCharUsize(slice, ch("?"));
  if (query !== null) {
    const byExtension = options.loader(extension(slice.subarray(0, query)));
    const importSuffix = importSuffixFind(slice.subarray(query), byExtension);
    if (
      importSuffix !== null &&
      (importSuffix.kind === ImportSuffixKind.Inline ||
        importSuffix.kind === ImportSuffixKind.Init ||
        importSuffix.kind === ImportSuffixKind.Worker)
    )
      return false;
  }
  const ext = extension(slice);
  const loaderByExt = options.loader(ext);
  // allow file loader just incase they use a custom loader with a non-standard extension
  if (!(loaderIsJavascriptLike(loaderByExt) || loaderByExt === LoaderLoader.File)) return false;
  const runner = JestRunner();
  if (runner !== null) {
    if (runner.coverageSkipsTestFiles) {
      const nameWithoutExtension = slice.subarray(0, slice.length - ext.length);
      for (const suffix of [TEST_NAME_SUFFIXES[0], TEST_NAME_SUFFIXES[1], TEST_NAME_SUFFIXES[2], TEST_NAME_SUFFIXES[3]] as const) {
        if (immutableEndsWith(nameWithoutExtension, suffix)) return false;
      }
    }
  }
  return true;
}

export function testCommandExec(ctx: ContextData): void {
  "use tool";
  const given = isGithubAction();
  IS_GITHUB_ACTION[0] = given;
  if (!ctx.testOptions.testWorker && !isSecondProcess()) {
    // print the version so you know its doing stuff if it takes a sec
    const w = writer();
    const colors = enableAnsiColorsStdout();
    failureOf(
      () =>
        w.writeAll(
          (colors
            ? pinned(strIntoPrettyBuf(new __AssertStr(EXEC_CONCAT_STR_1).x, true))
            : pinned(strIntoPrettyBuf(new __AssertStr(CONCAT_STR).x, false))
          ).bytes(),
        ),
      ThrownErrorError,
    );
    if (ctx.testOptions.parallel > 0) {
      if (colors) {
        failureOf(() => writerWriteFmt(w, ` \u001b[1;2m${ctx.testOptions.parallel}\xc3\x97 PARALLEL\u001b[0m`), ThrownErrorError);
      } else {
        failureOf(() => writerWriteFmt(w, ` ${ctx.testOptions.parallel}x PARALLEL`), ThrownErrorError);
      }
    }
    failureOf(() => w.writeAll(letters("\n")), ThrownErrorError);
    flush();
  }
  // `exec()` never returns before process exit, so the heap allocation
  // outlives all observers.
  const envLoader = pinned(DotenvEnvLoaderLoader.init());
  refuseCodeTheCompilerDidNotSee();
  init(InitOpts.default());
  const enableRandom = ctx.testOptions.randomize;
  // `describe.shuffle` needs a seed even without --randomize.
  // @truncate
  const seed = ctx.testOptions.seed ?? int(fastRandom() & 0xffffffffn);
  // seed is limited to u32 so storing it in js doesn't lose precision
  // Persist the chosen seed so --parallel forwards it to every worker;
  // otherwise each worker would draw its own and the printed --seed=N
  // would not reproduce the run.
  ctx.testOptions.seed = seed;
  // `DefaultPrng` is `Copy`, so pass the prng by value to TestRunner
  // and keep a local copy for shuffling.
  const randomInstance: DefaultPrng | null = enableRandom ? defaultPrngInit(u64(seed)) : null;
  isBunTest[0] = true;
  const given2 = ctx.testOptions.repeatCount > 1;
  TEST_FILES_RUN_AGAIN[0] = given2;
  // The coordinator counts the failures for `--bail`.
  // only-failures defaults to true for ai agents
  const { defaultTimeoutMs: x, concurrent: x2, concurrentTestGlob: old } = ctx.testOptions;
  ctx.testOptions.concurrentTestGlob = null;
  const concurrentTestGlob: Pinned<Vec<Prepared<Bytes>>> | null =
    old !== null ? mappedList<Bytes, Prepared<Bytes>>(old.all(), item => Prepared.new(item)) : null;
  const { runTodo: x3, only: x4 } = ctx.testOptions;
  const bail = ctx.testOptions.testWorker ? 0 : ctx.testOptions.bail;
  const { maxConcurrency: x5, retry: x6 } = ctx.testOptions;
  const resetsBeforeEachTest: [boolean | null, boolean | null, boolean | null, boolean | null, boolean | null] = [
    ctx.testOptions.resetsBeforeEachTest[0],
    ctx.testOptions.resetsBeforeEachTest[1],
    ctx.testOptions.resetsBeforeEachTest[2],
    ctx.testOptions.resetsBeforeEachTest[3],
    ctx.testOptions.resetsBeforeEachTest[4],
  ];
  const environment = ctx.testOptions.environment;
  const coverageSkipsTestFiles = ctx.testOptions.coverage.skipTestFiles;
  const reportsToJunit = ctx.testOptions.reporters.junit;
  const oldTestFilterRegex = ctx.testOptions.testFilterRegex;
  ctx.testOptions.testFilterRegex = null;
  const testRunner = pinned(
    new TestRunner(
      /* currentFile */ null,
      /* fileIds */ ArrayHashMap.default2<Bytes, u32, AutoContext, typeof AutoContext>(AutoContext),
      /* only */ x4,
      /* runTodo */ x3,
      /* concurrent */ x2,
      concurrentTestGlob,
      bail,
      /* maxConcurrency */ x5,
      /* randomize */ enableRandom,
      seed,
      /* retry */ x6,
      resetsBeforeEachTest,
      environment,
      coverageSkipsTestFiles,
      reportsToJunit,
      Snapshots.init(ctx.testOptions.updateSnapshots).moved(),
      /* defaultTimeoutMs */ x,
      /* defaultTimeoutOverride */ 0xffffffff,
      /* viConfig */ Config.default().moved(),
      /* viConfigOfPreload */ Config.default().moved(),
      oldTestFilterRegex,
      /* unhandledErrorsBetweenTests */ 0,
      Summary.default().moved(),
      /* nodeTestUsed */ false,
      /* environmentIsLeft */ false,
      BunTestRoot.init().moved(),
    ),
  );
  const repeatCount = Math.max(ctx.testOptions.repeatCount, 1);
  const x7 = pinned(
    new ReportersConfig(
      ctx.testOptions.reporters.dots,
      ctx.testOptions.reporters.onlyFailures || isAiAgent(),
      ctx.testOptions.reporters.junit && !ctx.testOptions.testWorker
        ? JunitReporter.init(ctx.testOptions.reporters.junitSuites ?? JunitSuites.Nested)
        : null,
    ),
  );
  const oldReporterOutfile = ctx.testOptions.reporterOutfile;
  ctx.testOptions.reporterOutfile = null;
  const reporter = pinned(
    new CommandLineReporter(
      /* jest */ testRunner.moved(),
      repeatCount,
      /* lastPrintedDot */ false,
      /* worker */ null,
      new Buf(),
      new Buf(),
      new Buf(),
      /* reporters */ x7.moved(),
      oldReporterOutfile,
      ctx.testOptions.testWorker || ctx.testOptions.timingsFiles.length === 0 ? null : Timings.load(ctx.testOptions.timingsFiles.all()),
      ctx.testOptions.updateTimings,
      ctx.testOptions.shard !== null,
    ),
  );
  // The worker's environment already holds the coordinator's env file values, and `BUN_OPTIONS` in it can carry `--env-file`.
  if (ctx.testOptions.testWorker || hasEnvironmentOfFirstProcess()) {
    ctx.args.envFiles.length = 0;
    ctx.args.disableDefaultEnvFiles = true;
  }
  // Clone (not take): build_worker_argv reads ctx.args to forward them to workers.
  const x8 = pinned(ctx.args.clone());
  const x9 = pinned(ctx.passthrough.taken());
  const oldDebugger = ctx.runtimeOptions.debugger_;
  ctx.runtimeOptions.debugger_ = debuggerDefault();
  const options = pinned(
    new InitOptions(
      /* transformOptions */ x8.moved(),
      oldDebugger,
      envLoader,
      graph(),
      GlobalCache.disable,
      ctx.runtimeOptions.smol,
      /* evalMode */ false,
      /* isMainThread */ true,
      /* argv */ x9.all(),
      /* workerPtr */ null,
      /* contextId */ null,
      /* miniMode */ false,
    ),
  );
  const vm: VirtualMachine = viaJscError(() => VirtualMachine.init(ctx.log, options));
  const runtimestate = runtimeStateOf(vm);
  runtimestate.testRunner = reporter.jest;
  // Clone (not take): build_worker_argv reads ctx.preloads to forward --preload.
  const value = pinned(vecOf<Bytes>(ctx.preloads.all().map(x => kept(x))));
  vm.preload.become(value);
  vm.dnsResultOrder = orderForConnect();
  if (reporter.jest.reportsToJunit) vm.onPrintErrorZigException = bunTestRecordPrintedError;
  const t = vm.transpiler;
  t.options.rewriteJestForTests = true;
  t.options.vitestGlobals = ctx.testOptions.globals === TestGlobals.Vitest;
  const scope = ctx.testOptions.reactCompiler;
  if (scope !== null) {
    t.options.reactCompiler = ReactCompilerMode.Client;
    t.options.reactCompilerFilter = reactCompilerFilter(scope, FileSystem.instance().topLevelDir());
  }
  t.options.env.behavior = DOT_ENV_BEHAVIOR_LoadAllWithoutInlining;
  const given3 = ctx.runtimeOptions.experimentalHttp2Fetch;
  EXPERIMENTAL_HTTP2_CLIENT_FROM_CLI[0] = given3;
  const given4 = ctx.runtimeOptions.experimentalHttp3Fetch;
  EXPERIMENTAL_HTTP3_CLIENT_FROM_CLI[0] = given4;
  const nodeEnvEntry = pinned(envLoader.map.getOrPutWithoutValue(letters("NODE_ENV")));
  if (!nodeEnvEntry.foundExisting) {
    aim<Bytes>(nodeEnvEntry.keyPtr, kept(aimed<Bytes>(nodeEnvEntry.keyPtr)));
    nodeEnvEntry.valuePtr.become(new HashTableValue(letters("test")));
  }
  viaBundlerError(() => vm.transpiler.configureDefines());
  if (isRequested(ctx)) handOnEnvironment(envLoader.map);
  vm.loadExtraEnv();
  VirtualMachine.setIsMainThreadVm(true);
  if (ctx.testOptions.isolate) {
    vm.testIsolationEnabled = true;
    vm.autoKiller.enabled = true;
  }
  vm.testIsolationState.sharesGlobal = testFilesShareGlobal(ctx);
  const runtimestate2 = runtimeState();
  runtimestate2.timer = true;
  if (ctx.testOptions.coverage.enabled) {
    const t = vm.transpiler;
    t.options.codeCoverage = true;
    t.options.minifySyntax = false;
    t.options.minifyIdentifiers = false;
    t.options.minifyWhitespace = false;
    t.options.deadCodeElimination = false;
    vmEnableControlFlowProfiler();
  }
  // For tests, we default to UTC time zone
  // unless the user inputs TZ="", in which case we use local time zone
  // We use the string "Etc/UTC" instead of "UTC" so there is no normalization difference.
  let tzName: Bytes = letters("Etc/UTC");
  const tz = vm.transpiler.env!.get(letters("TZ"));
  if (tz !== null) tzName = tz;
  if (tzName.length !== 0) JSGlobalObjectSetTimeZone(encodedSliceFromBytes(tzName));
  let x10: true | ThrownBoxU8s;
  if (vm.testIsolationState.timeZone === null) {
    vm.testIsolationState.timeZone = kept(tzName);
    x10 = true;
  } else {
    x10 = new ThrownBoxU8s(kept(tzName));
  }
  if (vm.testIsolationEnabled) {
    const proxyEnv = ProxyEnvSnapshot.capture(vm.envLoader().map);
    let x: true | ThrownProxyEnvSnapshot;
    if (vm.testIsolationState.proxyEnv === null) {
      vm.testIsolationState.proxyEnv = proxyEnv;
      x = true;
    } else {
      x = new ThrownProxyEnvSnapshot(proxyEnv);
    }
    vm.testIsolationState.syntheticAllocationLimit = syntheticAllocationLimit();
  }
  if (ctx.testOptions.testWorker) {
    // Worker mode: skip discovery; files arrive over stdin and
    // results go out over fd 3. Never returns.
    runAsWorker(reporter, vm, ctx);
  }
  // Start the debugger before we scan for files
  // But, don't block the main thread waiting if they used --inspect-wait.
  viaJscError(() => virtualMachineEnsureDebugger(vm, false));
  // `scanner` borrows these, so they are declared before it.
  const pathIgnorePatterns = mappedList<Bytes, Prepared<Bytes>>(ctx.testOptions.pathIgnorePatterns.all(), item => Prepared.new(item));
  const scanner = Scanner.init(vm.transpiler, ctx.positionals.length);
  let scannerLives = true;
  try {
    scanner.pathIgnorePatterns = pathIgnorePatterns.all();
    if (ctx.positionals.all().some(x => readsAsPathOfTests(x))) {
      // One of the files is a filepath. Instead of treating the
      // arguments as filters, treat them as filepaths
      const fileOrDirnames = subarray(ctx.positionals.room, 1, ctx.positionals.length);
      for (const arg of fileOrDirnames) {
        const scanned = failureOf(() => scanner.scan(arg), ThrownScannerScanError);
        if (!!(scanned instanceof ThrownScannerScanError)) {
          if (scanned instanceof ThrownScannerScanError && scanned.error === ScanError.OutOfMemory) unreachable();
          // don't error if multiple are passed; one might fail
          // but the others may not
          if (fileOrDirnames.length === 1) {
            if (isAiAgent()) {
              const p = quote(arg);
              const p2 = quote(FileSystem.get().topLevelDir());
              printTintedTo(Destination.Stderr, c => `Test filter ${c.b}${displayed(p)}${c.r} had no matches in --cwd=${displayed(p2)}\n`);
            } else {
              const p = quote(arg);
              printTintedTo(Destination.Stderr, c => `Test filter ${c.b}${displayed(p)}${c.r} had no matches\n`);
            }
            vm.exitHandler.exitCode = 1;
            vm.isShuttingDown = true;
            virtualMachineRunWithApiLock_FnNever(vm, () => {
              virtualMachineGlobalExit(vm);
            });
          }
        }
      }
    } else {
      // Treat arguments as filters and scan the codebase
      const filters: Lasting<Bytes[]> = 1 <= ctx.positionals.length ? subarray(ctx.positionals.room, 1, ctx.positionals.length) : [];
      scanner.filterNames = filters;
      const topLevelDir = scanner.getFs().topLevelDir();
      const root = ctx.debug.testDirectory;
      const joined = pinned(GenericPath.resolve([topLevelDir, root]));
      joined.copyTrailingSepFrom(root);
      const dirToScan: Bytes = root.length === 0 ? topLevelDir : zStrLen(joined.asSlice()) < MAX_PATH_BYTES ? joined.asSlice() : root;
      const scanned = failureOf(() => scanner.scan(root.length === 0 ? topLevelDir : root), ThrownScannerScanError);
      if (!!(scanned instanceof ThrownScannerScanError)) {
        if (scanned instanceof ThrownScannerScanError && scanned.error === ScanError.OutOfMemory) unreachable();
        if (isAiAgent()) {
          const p = quote(dirToScan);
          const p2 = quote(FileSystem.get().topLevelDir());
          printTintedTo(
            Destination.Stderr,
            c => `${c.red}error${c.r}${c.d}:${c.r} the test root directory ${displayed(p)} does not exist in --cwd=${displayed(p2)}\n`,
          );
        } else {
          const p = quote(dirToScan);
          printTintedTo(
            Destination.Stderr,
            c => `${c.red}error${c.r}${c.d}:${c.r} the test root directory ${displayed(p)} does not exist\n`,
          );
        }
        vm.exitHandler.exitCode = 1;
        vm.isShuttingDown = true;
        virtualMachineRunWithApiLock_FnNever(vm, (): never => {
          virtualMachineGlobalExit(vm);
        });
      }
    }
    const allTestFiles = scanner.takeFoundTestFiles();
    logStepOfTestRun(`${allTestFiles.length} test files are found`);
    // Snapshot the count before `test_files` mutably borrows `all_test_files`
    // so the watcher-enable check below can read it without reborrowing.
    const allTestFilesCount = allTestFiles.length;
    const searchCount = scanner.searchCount;
    scannerLives = false;
    dropScannerScanner(scanner);
    // When --changed or --shard filters the discovered test files
    // down to zero, the "No tests found!" error path is suppressed
    // and the run exits 0 — an empty shard or an unchanged tree
    // is not a misconfiguration.
    let passWithNoTestsFromFilter: boolean = false;
    let changedModuleGraphFiles: Pinned<Vec<Bytes>> = new Vec<Bytes>();
    // Defer free handled by Drop.
    const changedSince = ctx.testOptions.changed;
    let bytess: Lasting<Bytes[]>;
    if (changedSince !== null) {
      // If the Scanner found nothing, fall through to the existing
      // "no tests found" error path rather than treating it as a
      // --changed success.
      if (allTestFiles.length === 0) {
        bytess = allTestFiles;
      } else {
        const r = caught(
          (): TestChangedFilesFilterResult => testChangedFilesFilterFilter(ctx, vm, allTestFiles, changedSince),
          ThrownRuntimeErrorError,
        );
        if (r instanceof ThrownRuntimeErrorError) {
          const err = r.error;
          outputErr(errorErrNameName(err), "--changed: unable to determine affected tests");
          exit(1);
        }
        changedModuleGraphFiles = r.moduleGraphFiles;
        if (r.testFiles.length === 0 && r.changedCount === 0) {
          printTintedTo(Destination.Stderr, c => `${c.r}${c.d}--changed:${c.r} no changed files, nothing to run\n`);
          // There were test files, but fewer than the shard count so
          // this shard got none. That's fine — not a "no tests
          // found" error.
          passWithNoTestsFromFilter = true;
        } else if (r.testFiles.length === 0) {
          const p = r.changedCount === 1 ? "" : "s";
          const p2 = r.changedCount;
          printTintedTo(Destination.Stderr, c => `${c.r}${c.d}--changed:${c.r} ${p2} changed file${p}, but no test files are affected\n`);
          passWithNoTestsFromFilter = true;
        } else if (!isSecondProcess()) {
          const p = r.changedCount === 1 ? "" : "s";
          const p2 = r.testFiles.length;
          const p3 = r.totalTests === 1 ? "" : "s";
          const p4 = r.changedCount;
          const p5 = r.totalTests;
          printTintedTo(
            Destination.Stderr,
            c => `${c.r}${c.d}--changed:${c.r} ${p4} changed file${p}, running ${p2}/${p5} test file${p3}\n`,
          );
        }
        flush();
        bytess = r.testFiles;
      }
    } else {
      bytess = allTestFiles;
    }
    let testFiles: Lasting<Bytes[]> = bytess;
    // --shard=M/N: sort the test files for determinism, then keep only
    // every Nth file starting at M-1. This round-robin distribution
    // keeps shards roughly balanced regardless of how many files there
    // are, and is stable across runs and machines as long as the set of
    // test files is the same.
    //
    // Only runs when there are files to shard — if the scanner or
    // --changed already produced an empty list, fall through to the
    // existing "No tests found!" / --changed messaging rather than
    // printing a confusing "running 0/0 test files".
    const shard = ctx.testOptions.shard;
    if (shard !== null) {
      if (testFiles.length !== 0) {
        let write: usize = 0;
        const loadedTimings = reporter.timings;
        reporter.timings = null as Pinned<Timings> | null;
        const timings: Pinned<Timings> | null = loadedTimings !== null && !loadedTimings.isEmpty() ? loadedTimings : null;
        // The process that runs what another has compiled finds the same files.
        const isCompiled = isRequested(ctx) || runsCompiledCode();
        if (isCompiled && shard.count > 1) {
          write = selectShardByReach(vm, ctx, testFiles, shard, timings);
        } else if (timings !== null) {
          write = timings.selectShard(testFiles, shard);
        } else {
          sortSliceBy<Bytes>(testFiles, (a: Bytes, b: Bytes): int => order(a, b));
          const total = testFiles.length;
          for (let i = 0; i < total; i++) {
            if (i % shard.count === shard.index - 1) {
              testFiles[write] = testFiles[i];
              write++;
            }
          }
        }
        reporter.timings = loadedTimings;
        if (!isSecondProcess()) {
          const p = testFiles.length;
          const p2 = testFiles.length === 1 ? "" : "s";
          const { index: p3, count: p4 } = shard;
          const p5 = write;
          printTintedTo(Destination.Stderr, c => `${c.r}${c.d}--shard=${p3}/${p4}:${c.r} running ${p5}/${p} test file${p2}\n`);
        }
        flush();
        if (write === 0) passWithNoTestsFromFilter = true;
        testFiles = subarray(testFiles, 0, write);
      }
    }
    // Normally the watcher is only enabled when there are test files to
    // run; `bun test --watch` with nothing matching should still exit.
    // With --changed we always want to keep watching as long as any test
    // files exist, since "nothing changed yet" is the common starting
    // state and editing a source file should kick off a run.
    if (testFiles.length !== 0 || (ctx.testOptions.changed !== null && allTestFilesCount !== 0)) {
      vm.hotReload = ctx.debug.hotReload;
      const hotReload = vm.hotReload;
      if (hotReload === HotReload.Hot) {
        enableHotModuleReloading(vm, null, null);
      } else if (hotReload === HotReload.Watch) {
        const triggerFile: Bytes | null = ctx.testOptions.changed !== null ? initWatchTrigger() : null;
        enableHotModuleReloading(vm, null, triggerFile);
        watchFilesOfCheck(vm);
      }
    }
    if (isRequested(ctx) && testFiles.length !== 0) {
      const entryPoints = mappedList<Bytes, Bytes>(testFiles, item => kept(item));
      const fileCount = entryPoints.length;
      for (const preload of ctx.preloads.all()) {
        entryPoints.push(kept(preload));
      }
      let testFiles2: Lasting<Bytes[]> = mappedList<Bytes, Bytes>(testFiles, item => item).all();
      const environment = ctx.testOptions.environment;
      let hasWindow: boolean = environment !== null && environment !== TestEnvironment.Node;
      if (!hasWindow) {
        let found: boolean = false;
        for (;;) {
          const left = testFiles2;
          if (left.length === 0) break;
          testFiles2 = subarray(left, 1);
          if (Environment.ofFile(left[0], null).hasWindow()) {
            found = true;
            break;
          }
        }
        hasWindow = found;
      }
      if (hasWindow) entryPoints.push(makeStandInForWindow());
      const preloads = pinned(findFilesOfPreloads(vm, ctx.preloads.all()));
      const aot = ctx.bundlerOptions.aot;
      if (aot !== null && !aot.checksOnly) {
        aot.replacedByTests.become(findWhatTestsReplace(hasWindow));
        const list = mappedList<Bytes, Pinned<Buf>>(testFiles, item => Buf.of(item));
        aot.replacedByTests.testFiles.become(list);
        const mappedList2 = mappedList<Bytes, Pinned<Buf>>(preloads.all(), item => Buf.of(item));
        aot.replacedByTests.preloads.become(mappedList2);
      }
      start(ctx, entryPoints, fileCount);
    }
    // After the file watcher is enabled: see `watching`.
    const hasTypeErrors2 =
      ctx.runtimeOptions.check_ &&
      !checkBefore(mappedList<Bytes, EntryPoint>(testFiles, item => EntryPoint.file(item)).all(), watching(vm));
    if (hasTypeErrors2) {
      // No test is run.
      if (!vm.isWatcherEnabled()) {
        exit(1);
      }
      virtualMachineRunWithApiLock(vm, (): void => {
        testCommandRunEventLoopForWatch(vm);
      });
    }
    const coverageOptions = pinned(ctx.testOptions.coverage.clone());
    let ranParallel: boolean = false;
    if (testFiles.length !== 0) {
      // Randomize the order of test files if --randomize flag is set
      if (randomInstance !== null) {
        let rand: DefaultPrng = randomInstance;
        // `std.Random.shuffle` → Fisher–Yates over `DefaultPrng::next_u64`.
        const n = testFiles.length;
        if (n > 1) {
          let i: usize = n - 1;
          while (i > 0) {
            // Unbiased range via 128-bit mul (Lemire).
            const ref = new Ref<[u64, u64, u64, u64]>(rand);
            const result = defaultPrngNextU64(ref);
            rand = ref.value;
            const j = int(new Wide(result, 0n).mul(new Wide(u64(i), 0n).add(new Wide(1n, 0n))).high);
            swap(testFiles, i, j);
            i--;
          }
        }
      }
      if (ctx.testOptions.parallel > 0) {
        logStepOfTestRun(`${testFiles.length} test files are to run`);
        ranParallel = runAsCoordinator(reporter, vm, testFiles, ctx, coverageOptions);
      } else {
        setIdsWithoutWorkers(vm.transpiler.env!);
      }
      if (!ranParallel) testCommandRunAllTests(reporter, vm, testFiles);
    }
    // With --changed, only a subset of test files (possibly none) runs,
    // so the module loader won't naturally add every source file to the
    // watcher. Seed it from the module graph so editing any local source
    // file — including files only reachable from tests that were
    // filtered out — still triggers a restart under --watch.
    //
    // This must happen AFTER runAllTests: during the run the module
    // loader registers loaded files with a readable fd, which
    // RuntimeTranspilerStore reuses on the next load. On macOS
    // addFileByPathSlow opens with O_EVTONLY (not readable); seeding
    // first would hand that fd to the transpiler. Seeding after means
    // loaded files are already present (indexOf early-returns) and only
    // the never-loaded filtered-out subgraph gets an O_EVTONLY entry,
    // which the transpiler never touches. The test harness syncs on the
    // "Ran N tests" summary (printed after this), so seeding completes
    // before the next file edit.
    if (ctx.testOptions.changed !== null && vm.isWatcherEnabled()) {
      for (const path of changedModuleGraphFiles.all()) {
        vm.addToWatcherIfNeeded(path);
      }
    }
    const runner = reporter.jest;
    const writeSnapshotsSuccess = runner.withSnapshots(snapshotsWriteInlineSnapshots);
    runner.withSnapshotsASnapshotsVoid(snapshotsWriteSnapshotFile);
    let writeCoverageSuccess: boolean = true;
    if (reporter.summary().pass > 20 && !isAiAgent() && !reporter.reporters.dots && !reporter.reporters.onlyFailures) {
      if (reporter.summary().skip > 0) {
        const p = reporter.summary().skip;
        printTintedTo(Destination.Stderr, c => `\n${c.r}${c.d}${p} tests skipped:${c.r}\n`);
        flush();
        const errorWriter2 = errorWriter();
        failureOf(() => errorWriter2.writeAll(reporter.skipsToRepeatBuf.taken().bytes()), ThrownErrorError);
      }
      if (reporter.summary().todo > 0) {
        if (reporter.summary().skip > 0) {
          printTo(Destination.Stderr, "\n");
        }
        const p = reporter.summary().todo;
        printTintedTo(Destination.Stderr, c => `\n${c.r}${c.d}${p} tests todo:${c.r}\n`);
        flush();
        const errorWriter2 = errorWriter();
        failureOf(() => errorWriter2.writeAll(reporter.todosToRepeatBuf.taken().bytes()), ThrownErrorError);
      }
      if (reporter.summary().fail > 0) {
        if (reporter.summary().skip > 0 || reporter.summary().todo > 0) {
          printTo(Destination.Stderr, "\n");
        }
        const p = reporter.summary().fail;
        printTintedTo(Destination.Stderr, c => `\n${c.r}${c.d}${p} tests failed:${c.r}\n`);
        flush();
        const errorWriter2 = errorWriter();
        failureOf(() => errorWriter2.writeAll(reporter.failuresToRepeatBuf.taken().bytes()), ThrownErrorError);
      }
    }
    flush();
    let failedToFindAnyTests: boolean = false;
    if (testFiles.length === 0 && !passWithNoTestsFromFilter) {
      failedToFindAnyTests = true;
      // "bun test" - positionals[0] == "test"
      // Therefore positionals starts at [1].
      if (ctx.positionals.length < 2) {
        // Be friendlier to humans.
        if (isAiAgent()) {
          // Be very clear to ai.
          errGeneric("0 test files matching **{{.test,.spec,_test_,_spec_}}.{{js,ts,jsx,tsx}} in --cwd={}", [
            displayed(quote(FileSystem.get().topLevelDir())),
          ]);
        } else if (enableColorFor(Destination.Stderr)) {
          printTo(
            Destination.Stderr,
            `\u001b[33mNo tests found!\u001b[0m\n\nTests need ".test", "_test_", ".spec" or "_spec_" in the filename \u001b[2m(ex: "MyApp.test.ts")\u001b[0m\n`,
          );
        } else {
          printTo(
            Destination.Stderr,
            `No tests found!\n\nTests need ".test", "_test_", ".spec" or "_spec_" in the filename (ex: "MyApp.test.ts")\n`,
          );
        }
      } else {
        if (isAiAgent()) {
          const p = quote(FileSystem.get().topLevelDir());
          printTintedTo(
            Destination.Stderr,
            c => `${c.yellow}The following filters did not match any test files in --cwd=${displayed(p)}:${c.r}\n`,
          );
        } else if (enableColorFor(Destination.Stderr)) {
          printTo(Destination.Stderr, `\u001b[33mThe following filters did not match any test files:\u001b[0m\n`);
        } else {
          printTo(Destination.Stderr, `The following filters did not match any test files:\n`);
        }
        let hasFileLike: usize | null = null;
        const count = ctx.positionals.length - 1;
        for (let i = 0; i < count; i++) {
          const i2 = i + 1;
          const filter = ctx.positionals.room[1 + i];
          printTo(Destination.Stderr, ` ${asUtf8(filter)}`);
          if (
            hasFileLike === null &&
            (immutableEndsWith(filter, letters(".ts")) ||
              immutableEndsWith(filter, letters(".tsx")) ||
              immutableEndsWith(filter, letters(".js")) ||
              immutableEndsWith(filter, letters(".jsx")))
          )
            hasFileLike = i2 as usize | null;
        }
        if (searchCount > 0) {
          printTo(Destination.Stderr, `\n${searchCount} files were searched `);
          printStartEnd(ctx.startTime, nanoTimestamp());
        }
        printTintedTo(
          Destination.Stderr,
          c =>
            `\n\n${c.blue}note${c.r}${c.d}:${c.r} Tests need ".test", "_test_", ".spec" or "_spec_" in the filename ${c.d}(ex: "MyApp.test.ts")${c.r}\n`,
        );
        // print a helpful note
        if (hasFileLike !== null) {
          const p0 = ctx.positionals.room[hasFileLike];
          const p1 = ctx.positionals.room[hasFileLike];
          printTintedTo(
            Destination.Stderr,
            c => `${c.blue}note${c.r}${c.d}:${c.r} To treat the "${asUtf8(p0)}" filter as a path, run "bun test ./${asUtf8(p1)}"${c.r}\n`,
          );
        }
      }
      if (!isAiAgent()) {
        printTintedTo(Destination.Stderr, c => `\nLearn more about bun test: ${c.magenta}https://bun.com/docs/cli/test${c.r}`);
      }
    } else {
      printTo(Destination.Stderr, "\n");
      if (coverageOptions.enabled && !ranParallel) writeCoverageSuccess = reporter.generateCodeCoverage(vm, coverageOptions);
      const summary = reporter.summary();
      const unhandledErrors = reporter.jest.unhandledErrorsBetweenTests;
      const didLabelFilterOutAllTests = summary.didLabelFilterOutAllTests() && unhandledErrors === 0;
      if (!didLabelFilterOutAllTests) {
        const indenter = new DotIndenter(!ctx.testOptions.reporters.dots);
        if (!indenter.indent) {
          printTo(Destination.Stderr, "\n");
        }
        // Display the random seed if tests were randomized
        if (randomInstance !== null || summary.shuffled > 0) {
          printTintedTo(Destination.Stderr, c => `${displayed(indenter)}${c.r}--seed=${seed}${c.r}\n`);
        }
        if (summary.pass > 0) {
          printTintedTo(Destination.Stderr, c => `${c.r}${c.green}`);
        }
        const p = summary.pass;
        const formatter = new Formatter();
        indenter.fmt(formatter);
        const how = Formatter.with(536870965, null, null);
        printTintedTo(Destination.Stderr, c => `${formatter.text}${how.number(String(p))} pass${c.r}\n`);
        if (summary.skip > 0) {
          const p12 = summary.skip;
          const formatter = new Formatter();
          indenter.fmt(formatter);
          const how = Formatter.with(536870965, null, null);
          printTintedTo(Destination.Stderr, c => `${formatter.text}${c.r}${c.yellow}${how.number(String(p12))} skip${c.r}\n`);
        } else if (summary.skippedBecauseLabel > 0) {
          const p12 = summary.skippedBecauseLabel;
          const formatter = new Formatter();
          indenter.fmt(formatter);
          const how = Formatter.with(536870965, null, null);
          printTintedTo(Destination.Stderr, c => `${formatter.text}${c.r}${c.d}${how.number(String(p12))} filtered out${c.r}\n`);
        }
        if (summary.todo > 0) {
          const p12 = summary.todo;
          const formatter = new Formatter();
          indenter.fmt(formatter);
          const how = Formatter.with(536870965, null, null);
          printTintedTo(Destination.Stderr, c => `${formatter.text}${c.r}${c.magenta}${how.number(String(p12))} todo${c.r}\n`);
        }
        if (summary.fail > 0) {
          printTintedTo(Destination.Stderr, c => `${c.r}${c.red}`);
        } else if (enableColorFor(Destination.Stderr)) {
          printTo(Destination.Stderr, "\u001b[0m\u001b[2m");
        } else {
          printTo(Destination.Stderr, "");
        }
        const p12 = summary.fail;
        const formatter2 = new Formatter();
        indenter.fmt(formatter2);
        const how2 = Formatter.with(536870965, null, null);
        printTintedTo(Destination.Stderr, c => `${formatter2.text}${how2.number(String(p12))} fail${c.r}\n`);
        if (unhandledErrors > 0) {
          const p = unhandledErrors > 1 ? "s" : "";
          const formatter = new Formatter();
          indenter.fmt(formatter);
          const how = Formatter.with(536870965, null, null);
          printTintedTo(Destination.Stderr, c => `${formatter.text}${c.r}${c.red}${how.number(String(unhandledErrors))} error${p}${c.r}\n`);
        }
        let printExpectCalls: boolean = summary.expectations > 0;
        const [total, passed, failed, added]: [usize, usize, usize, usize] = runner.withSnapshots<[usize, usize, usize, usize]>(
          (it: Pinned<Snapshots>): [usize, usize, usize, usize] => [it.total, it.passed, it.failed, it.added],
        );
        if (total > 0) {
          let first: boolean = true;
          if (printExpectCalls && added === 0 && failed === 0) {
            printExpectCalls = false;
            const p = summary.expectations;
            const formatter = new Formatter();
            indenter.fmt(formatter);
            const how = Formatter.with(536870965, null, null);
            const how2 = Formatter.with(536870965, null, null);
            printTo(
              Destination.Stderr,
              `${formatter.text}${how.number(String(total))} snapshots, ${how2.number(String(p))} expect() calls`,
            );
          } else {
            printTintedTo(Destination.Stderr, c => `${c.d}snapshots:${c.r} `);
            if (passed > 0) {
              printTintedTo(Destination.Stderr, c => `${c.d}${passed} passed${c.r}`);
              first = false;
            }
            if (added > 0) {
              if (first) {
                first = false;
                printTintedTo(Destination.Stderr, c => `${c.b}+${added} added${c.r}`);
              } else if (enableColorFor(Destination.Stderr)) {
                printTo(Destination.Stderr, `\u001b[1m, ${added} added\u001b[0m`);
              } else {
                printTo(Destination.Stderr, `, ${added} added`);
              }
            }
            if (failed > 0) {
              if (first) {
                printTintedTo(Destination.Stderr, c => `${c.red}${failed} failed${c.r}`);
              } else if (enableColorFor(Destination.Stderr)) {
                printTo(Destination.Stderr, `, \u001b[31m${failed} failed\u001b[0m`);
              } else {
                printTo(Destination.Stderr, `, ${failed} failed`);
              }
            }
          }
          printTo(Destination.Stderr, "\n");
        }
        if (printExpectCalls) {
          const p13 = summary.expectations;
          const formatter = new Formatter();
          indenter.fmt(formatter);
          const how = Formatter.with(536870965, null, null);
          printTo(Destination.Stderr, `${formatter.text}${how.number(String(p13))} expect() calls\n`);
        }
        reporter.printSummary();
      } else {
        const p = quote(ctx.testOptions.testFilterPattern!);
        const p2 = summary.files === 1 ? "" : "s";
        const p3 = summary.skippedBecauseLabel === 1 ? "" : "s";
        const summaryP = summary.files as u32;
        const p4 = summary.skippedBecauseLabel as u32;
        printTintedTo(
          Destination.Stderr,
          c =>
            `${c.red}error${c.r}${c.d}:${c.r} regex ${c.b}${displayed(p)}${c.r} matched 0 tests. Searched ${summaryP} file${p2} (skipping ${p4} test${p3}) `,
        );
        printStartEnd(ctx.startTime, nanoTimestamp());
      }
    }
    printTo(Destination.Stderr, "\n");
    const changes = refusedChanges().all();
    const yes = pinned(new Vec<Pinned<Buf>>());
    const no = pinned(new Vec<Pinned<Buf>>());
    for (const change of changes) {
      if (startsWith(change.bytes(), REFUSED_LOAD)) {
        yes.push(change);
      } else {
        no.push(change);
      }
    }
    if (yes.length !== 0) {
      const p = yes.length;
      const p2 = yes.length === 1 ? "" : "s";
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.yellow}${p} load${p2} of code that wasn't compiled${c.r} failed during this run, even where the error was caught. An executable refuses them too, unless the file is built into it. Import the file by a constant path, or add --aot-allow-code-from-disk:\n`,
      );
      for (const refusal of yes.all()) {
        const p02 = refusal.bytes();
        printTo(Destination.Stderr, `  ${asUtf8(p02)}\n`);
      }
      const whyAskersAreOfProduct = findWhyAskersAreOfProduct(yes.all()).all();
      for (const [asker, importer] of whyAskersAreOfProduct) {
        const p02 = asker.bytes();
        const p12 = importer.bytes();
        printTintedTo(
          Destination.Stderr,
          c => `  ${c.d}${asUtf8(p02)} is part of your program, not your tests: ${asUtf8(p12)} imports it.${c.r}\n`,
        );
      }
    }
    const bufs = no.all();
    const yes2 = pinned(new Vec<Pinned<Buf>>());
    const no2 = pinned(new Vec<Pinned<Buf>>());
    for (const buf of bufs) {
      if (startsWith(buf.bytes(), UNREACHED_FILE)) {
        yes2.push(buf);
      } else {
        no2.push(buf);
      }
    }
    if (yes2.length !== 0) {
      const p = yes2.length;
      const p2 = yes2.length === 1 ? "" : "s";
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.yellow}${p} load${p2} of a compiled file by a computed path${c.r} failed during this run, even where the error was caught. The build found no import() or require() of a computed path that can reach the file, and it can't see code in a string, as in eval() or new Function(). An executable refuses them too, unless you build it with the file as another entry point. Import the file by a constant path, or add --aot-allow-code-from-disk:\n`,
      );
      for (const refusal of yes2.all()) {
        const p02 = refusal.bytes();
        printTo(Destination.Stderr, `  ${asUtf8(p02)}\n`);
      }
    }
    const bufs2 = no2.all();
    const yes3 = pinned(new Vec<Pinned<Buf>>());
    const no3 = pinned(new Vec<Pinned<Buf>>());
    for (const item of bufs2) {
      if (startsWith(item.bytes(), RAN_FROM_SOURCE)) {
        yes3.push(item);
      } else {
        no3.push(item);
      }
    }
    if (yes3.length !== 0) {
      const p = yes3.length;
      const p2 = yes3.length === 1 ? "" : "s";
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.yellow}${p} compiled file${p2} ran from source${c.r} in the interpreter during this run, so the tests that used them didn't test the code your executable runs:\n`,
      );
      for (const line of yes3.all()) {
        const p02 = line.room.subarray(RAN_FROM_SOURCE.length, line.length);
        printTo(Destination.Stderr, `  ${asUtf8(p02)}\n`);
      }
    }
    const bufs3 = no3.all();
    const yes4 = pinned(new Vec<Pinned<Buf>>());
    const no4 = pinned(new Vec<Pinned<Buf>>());
    for (const item of bufs3) {
      if (startsWith(item.bytes(), KEPT_RUN)) {
        yes4.push(item);
      } else {
        no4.push(item);
      }
    }
    if (yes4.length !== 0) {
      const p = yes4.length;
      const p2 = yes4.length === 1 ? "" : "s";
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.yellow}${p} compiled file${p2} didn't run again${c.r} during this run where \`bun test\` would run it again, because a module mock that it imports started or ended. The values its top-level code computed were kept:\n`,
      );
      for (const line of yes4.all()) {
        const p02 = line.room.subarray(KEPT_RUN.length, line.length);
        printTo(Destination.Stderr, `  ${asUtf8(p02)}\n`);
      }
    }
    const bufs4 = no4.all();
    const yes5 = pinned(new Vec<Pinned<Buf>>());
    const no5 = pinned(new Vec<Pinned<Buf>>());
    for (const item of bufs4) {
      if (startsWith(item.bytes(), RAN_MORE_OFTEN)) {
        yes5.push(item);
      } else {
        no5.push(item);
      }
    }
    if (yes5.length !== 0) {
      const p = yes5.length;
      const p2 = yes5.length === 1 ? "" : "s";
      printTintedTo(
        Destination.Stderr,
        c => `${c.yellow}${p} mocked file${p2} may have run more often, or had other values,${c.r} during this run than without --aot:\n`,
      );
      for (const line of yes5.all()) {
        const p02 = line.room.subarray(RAN_MORE_OFTEN.length, line.length);
        printTo(Destination.Stderr, `  ${asUtf8(p02)}\n`);
      }
    }
    const bufs5 = no5.all();
    const yes6 = pinned(new Vec<Pinned<Buf>>());
    const no6 = pinned(new Vec<Pinned<Buf>>());
    for (const item of bufs5) {
      if (startsWith(item.bytes(), LOADED_ADDON)) {
        yes6.push(item);
      } else {
        no6.push(item);
      }
    }
    if (yes6.length !== 0) {
      const p = yes6.length;
      const p2 = yes6.length === 1 ? "" : "s";
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.yellow}${p} native addon${p2} that the build didn't find${c.r} loaded from disk during this run. An executable includes an addon only if the file is passed to the build as an entry point:\n`,
      );
      for (const addon of yes6.all()) {
        const p02 = addon.bytes();
        printTo(Destination.Stderr, `  ${asUtf8(p02)}\n`);
      }
    }
    const bufs6 = no6.all();
    const yes7 = pinned(new Vec<Pinned<Buf>>());
    const no7 = pinned(new Vec<Pinned<Buf>>());
    for (const item of bufs6) {
      if (startsWith(item.bytes(), MISSING_EXPORT)) {
        yes7.push(item);
      } else {
        no7.push(item);
      }
    }
    if (yes7.length !== 0) {
      const p = yes7.length;
      const p2 = yes7.length === 1 ? "" : "s";
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.yellow}${p} import${p2} of a name that the build left out${c.r} failed during this run, even where the error was caught. Code loaded from disk asked a compiled module for the name. Unless the name is misspelled, this is a bug in Bun:\n`,
      );
      for (const line of yes7.all()) {
        const p02 = line.room.subarray(MISSING_EXPORT.length, line.length);
        printTo(Destination.Stderr, `  ${asUtf8(p02)}\n`);
      }
    }
    if (no7.length !== 0) {
      const p = no7.length;
      const p2 = no7.length === 1 ? "" : "s";
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.yellow}${p} write${p2} to read-only built-ins${c.r} failed during this run, even where the error was caught. Code that continued after one may have left its work half done:\n`,
      );
      for (const refusal of no7.all()) {
        const p02 = refusal.bytes();
        printTo(Destination.Stderr, `  ${asUtf8(p02)}\n`);
      }
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.d}Only test code can replace a built-in: test files, preloads, and files that nothing else imports. To let a helper that your program also imports replace one, import from "bun:test" in it or load it as a preload.${c.r}\n`,
      );
    }
    flush();
    reporter.writeJunitReportIfNeeded();
    if (testFiles.length !== 0 || ctx.testOptions.shard !== null) reporter.writeTimingsIfNeeded();
    if (vm.hotReload === HotReload.Watch) {
      virtualMachineRunWithApiLock(vm, (): void => {
        testCommandRunEventLoopForWatch(vm);
      });
    }
    const summary = reporter.summary();
    const shouldFailOnNoTests = !ctx.testOptions.passWithNoTests && (failedToFindAnyTests || summary.didLabelFilterOutAllTests());
    if (
      shouldFailOnNoTests ||
      summary.fail > 0 ||
      ((coverageOptions.enabled as boolean) && coverageOptions.fractions.failing && coverageOptions.failOnLowCoverage) ||
      !writeSnapshotsSuccess ||
      !writeCoverageSuccess ||
      reporter.jest.unhandledErrorsBetweenTests > 0
    )
      vm.exitHandler.exitCode = 1;
    vm.exitHandler.skipExitListeners = skipExitListeners(reporter);
    vm.exitHandler.requested = exitIsRequested();
    // Must precede the GC-root release below: exit listeners are user JS and may touch still-live state.
    virtualMachineRunWithApiLock(vm, (): void => {
      virtualMachineOnExit(vm);
    });
    // on_exit() already set is_shutting_down; global_exit() asserts it.
    // Release `bun:test` GC roots before `global_exit()` so
    // `Zig__GlobalObject__destructOnExit()`'s `collectNow()` can reach the closures they pin
    // (preload hooks, per-file describe/test callbacks).
    reporter.jest.bunTestRoot.deinitForExit();
    // `global_exit()` does not return, so nothing is dropped after it.
    virtualMachineRunWithApiLock_FnNever(vm, (): never => {
      virtualMachineGlobalExit(vm);
    });
  } finally {
    if (scannerLives) dropScannerScanner(scanner);
  }
  unreachable();
}

class DotIndenter implements Value {
  constructor(readonly indent: boolean) {}

  fmt(f: Formatter): true | null {
    "use inline";
    if (this.indent) f.add(" ");
    return true;
  }
}

function testCommandRunEventLoopForWatch(vm: VirtualMachine): void {
  vm.eventLoop.tickPossiblyForever();
  for (;;) {
    while (virtualMachineIsEventLoopAlive(vm)) {
      vm.tick();
      vm.eventLoop.autoTickActive();
    }
    vm.eventLoop.tickPossiblyForever();
  }
}

function testCommandRunAllTests(reporter_: Pinned<CommandLineReporter>, vm_: VirtualMachine, files_: Lasting<Bytes[]>): void {
  "use inline";
  virtualMachineRunWithApiLock(vm_, () => {
    new Context(reporter_, vm_, files_).begin();
  });
}

class Context implements Value {
  constructor(
    readonly reporter: Pinned<CommandLineReporter>,
    readonly vm: VirtualMachine,
    readonly files: Lasting<Bytes[]>,
  ) {}

  begin(): void {
    const { reporter, vm } = this;
    const files = this.files;
    const isolate = vm.testIsolationEnabled;
    if (files.length > 1) {
      const to = files.length - 1;
      for (let i = 0; i < to; i++) {
        const fileName = files[i];
        const started = milliTimestamp();
        let result: true | ThrownRuntimeErrorError;
        try {
          testCommandRun(reporter, vm, fileName, new FirstLast(isolate || i === 0, isolate));
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownRuntimeErrorError)) throw e;
          result = e;
        }
        if (result instanceof ThrownRuntimeErrorError) {
          const err = result.error;
          handleTopLevelTestErrorBeforeJavascriptStart(err);
        }
        reporter.recordTiming(fileName, started);
        reporter.jest.defaultTimeoutOverride = 0xffffffff;
        if (isolate) {
          virtualMachineSwapGlobalForTestIsolation(vm);
          reporter.jest.bunTestRoot.resetPreloadForTestIsolation();
          resetForTestIsolation();
        }
      }
    }
    const last = files[files.length - 1];
    const started = milliTimestamp();
    const result = failureOf(
      () => testCommandRun(reporter, vm, last, new FirstLast(isolate || files.length === 1, true)),
      ThrownRuntimeErrorError,
    );
    if (result instanceof ThrownRuntimeErrorError) {
      const err = result.error;
      handleTopLevelTestErrorBeforeJavascriptStart(err);
    }
    reporter.recordTiming(last, started);
  }
}

function testCommandResolveTestFile(vm: VirtualMachine, fileName: Bytes): Bytes {
  "use noinline";
  const dotSlash: Gc<Ref<Pinned<Buf> | null>> = new Ref<Pinned<Buf> | null>(null);
  const resolution: Pinned<ResolverResultResult> = viaBundlerError(() =>
    resolveEntryPoint(vm.transpiler, fileName, new ToRef<Pinned<Buf> | null>(dotSlash)),
  );
  // `append_slice` interns into the process-static `FilenameStore` and
  // returns `&'static [u8]`.
  try {
    FileSystem.get().filenameStore;
    return filenameStoreAppendSlice(true, resolution.pathPair.primary.text);
  } catch (e) {
    if (!(e instanceof ThrownResolverErrorError)) throw e;
    unreachable();
  }
}

function testCommandNeverSettled(what: string, filePath: Bytes): JSObject {
  const rejected = jsPromiseRejectedPromise(
    jsGlobalObjectCreateErrorInstance(
      `${what} never settled in ${displayed(quote(filePath))}\nnote: ${formatted(f => topLevelWaitErrorFmt(TopLevelWaitError.NothingLeft, f))}`,
    ),
  );
  jsPromiseSetHandled(rejected);
  return rejected;
}

function testCommandUndoModuleMocks(vm: VirtualMachine, filePath: Bytes, nextLoadSharesGlobal: boolean, runsAgain: boolean): void {
  JSMockForgetPendingModulePatches();
  JSMock__undoModuleMocksOfTestFile(nextLoadSharesGlobal);
  if (!nextLoadSharesGlobal) return;
  if (runsAgain) stringViewFromBytes(filePath);
  // Wait for in-flight modules to load and be evicted, or the next file would get them with this file's mocks.
  // Uses the hook timeout. A leaked timer or server keeps the loop alive, so a load that never settles would
  // block here forever.
  const testRunner = JestRunner();
  const timeout = testRunner !== null ? testRunner.defaultTimeoutMs : 0;
  const deadline = Timespec.msFromNow(TimespecMockMode.ForceRealTime, i64(timeout));
  const waited = failureOf(
    () =>
      vm.eventLoop.waitAtTopLevel(
        () => !JSMockHasModulesToEvict() || (timeout !== 0 && Timespec.now(TimespecMockMode.ForceRealTime).greater(deadline)),
      ),
    ThrownTopLevelWaitError,
  );
  // The next file would hang on them and take the blame.
  const thrownTopLevelWaitError = new ThrownTopLevelWaitError(TopLevelWaitError.Stopped) as true | ThrownTopLevelWaitError;
  if (
    !(waited instanceof ThrownTopLevelWaitError
      ? thrownTopLevelWaitError instanceof ThrownTopLevelWaitError && waited.error === thrownTopLevelWaitError.error
      : !(thrownTopLevelWaitError instanceof ThrownTopLevelWaitError)) &&
    JSMockHasModulesToEvict()
  )
    BunEvictUnfinishedModules();
  // Also evict the test file: it holds its own copies of the mock's importers.
  JSMock__replaceModuleOfTestFile(stringViewFromBytes(filePath));
}

/** Returns a description for the error, and the step's identity so the caller can tell if the runner moved on. */
function testCommandWhatRunnerWaitsFor(buntest: BunTest): [string, RefDataValue | null] {
  const step = buntest.getCurrentStateData();
  switch (step.kind) {
    case RefDataValueKind.Collection:
      return ["A describe() callback", step];
    case RefDataValueKind.Execution:
      if (step.entryData !== null) return ["A test or hook with no timeout", step];
      break;
    case RefDataValueKind.Done:
      return ["An un-awaited matcher's promise", null];
  }
  return ["A test or hook with no timeout", null];
}

export function testCommandRun(reporter: Pinned<CommandLineReporter>, vm: VirtualMachine, fileName: Bytes, firstLast: FirstLast): void {
  using printLog = pinned(new PrintLogAfterFile(vm.log));
  const filePath = testCommandResolveTestFile(vm, fileName);
  viaJsError(() => vm.clearEntryPoint());
  viaJsError(() => virtualMachineEnterModuleGraphForTestIsolation(vm));
  const fileTitle = pinned(GenericPath.relative(FileSystem.get().topLevelDir(), filePath));
  willRunTestFile(fileTitle.asSlice());
  const file = reporter.jest.getOrPutFile(filePath);
  // In Github Actions, append a special prefix that will group
  // subsequent log lines into a collapsable group.
  // https://docs.github.com/en/actions/using-workflows/workflow-commands-for-github-actions#grouping-log-lines
  const filePrefix = isGithubAction() ? letters("::group::") : NOTHING;
  const repeatCount = reporter.repeatCount;
  let repeatIndex: u32 = 0;
  vm.onUnhandledRejectionCtx = null;
  vm.onUnhandledRejection = onUnhandledRejection;
  vm.isRunningVitestEntry = false;
  const environment = Environment.ofFile(filePath, reporter.jest.environment);
  while (repeatIndex < repeatCount) {
    // Clear the module cache before re-running (except for the first run)
    if (repeatIndex > 0) {
      viaJsError(() => vm.clearEntryPoint());
      const key = entryModuleKey(filePath);
      viaJsError(() => jsGlobalObjectDeleteModuleRegistryEntry(encodedSliceFromBytes(key)));
    }
    // Reset per-test snapshot counters so rerun N matches the same
    // snapshot keys as run 1 instead of looking for "test name 2", etc.
    if (repeatIndex > 0) reporter.jest.withSnapshotsASnapshotsVoid(snapshotsResetCounts);
    const bunTestRoot = reporter.jest.bunTestRoot;
    // Determine if this file should run tests concurrently based on glob pattern
    const shouldRunConcurrent = reporter.jest.shouldFileRunConcurrently(filePath);
    bunTestRoot.enterFile(file, reporter, shouldRunConcurrent, firstLast);
    // `--isolate` swaps the global after the last repeat.
    const nextLoadSharesGlobal = !vm.testIsolationEnabled || vm.testIsolationState.sharesGlobal || (repeatIndex + 1) >>> 0 < repeatCount;
    using enteredFile = pinned(new EnteredFile(bunTestRoot, nextLoadSharesGlobal));
    currentFileSet(
      new ToCurrentFileOfTestRunner(reporter.jest),
      fileTitle.asSlice(),
      filePrefix,
      repeatCount,
      repeatIndex,
      reporter.worker !== null,
      reporter.reporters,
    );
    // Bun.jsc.Jest.bun_test.debug.group.log → local declare_scope!(bun_test).
    reporter.withJunit(junit => {
      junit.fileStartNs = Timespec.now(TimespecMockMode.ForceRealTime).ns();
      junit.fileStartUnixMs = milliTimestamp();
    });
    // need to wake up so autoTick() doesn't wait for 16-100ms after loading the entrypoint
    vm.wakeup();
    let promise = environment.loadEntryPoint(vm, filePath);
    // Only count the file once, not once per repeat
    if (repeatIndex === 0) {
      reporter.updateSummary(summary => {
        summary.files = (summary.files + 1) >>> 0;
      });
    }
    if (jsPromiseStatus(promise) !== Status.Rejected) {
      vm.eventLoop.tick();
      // Tests start after top-level mock.module() calls with a pending factory have patched their module.
      const patched = failureOf(() => vm.eventLoop.waitAtTopLevel(() => !JSMockHasPendingModulePatches()), ThrownTopLevelWaitError);
      const thrownTopLevelWaitError = new ThrownTopLevelWaitError(TopLevelWaitError.NothingLeft) as true | ThrownTopLevelWaitError;
      if (
        patched instanceof ThrownTopLevelWaitError
          ? thrownTopLevelWaitError instanceof ThrownTopLevelWaitError && patched.error === thrownTopLevelWaitError.error
          : !(thrownTopLevelWaitError instanceof ThrownTopLevelWaitError)
      ) {
        // As in Vitest, a vi.mock() or vi.doMock() factory may wait for something a test does.
        JSMockClearPendingVitestPatches();
        if (JSMockHasPendingModulePatches()) promise = testCommandNeverSettled("A mock.module() factory", filePath);
      }
    }
    const failedToLoad = jsPromiseStatus(promise) === Status.Rejected;
    if (failedToLoad) virtualMachineUnhandledRejection(vm, jsPromiseResult(promise), jsPromiseToJs(promise));
    // Check if bun_test is available and has tests to run
    const buntest = bunTestRoot.cloneActiveFile();
    if (buntest !== null) {
      let buntestLives = true;
      try {
        buntest.it.value.isLoading = false;
        // Skips this file's tests, but preload hooks due with this file still run.
        if (failedToLoad) {
          const describescope = buntest.it.value.scope(SCOPE_ID_ROOT);
          describescope.failed = true;
        }
        // Automatically execute bun_test tests
        if (!buntest.it.value.hasQueuedResults()) {
          buntest.it.value.addResult({ kind: RefDataValueKind.Start });
        }
        viaJsError(() => BunTest.run(buntest));
        // Process event loop while bun_test tests are running
        vm.eventLoop.tick();
        let prevUnhandledCount: usize = vm.unhandledErrorCounter;
        while (buntest.it.value.phase !== Phase.Done) {
          // A step that throws ends `BunTest::run` with the other results still queued.
          if (buntest.it.value.hasQueuedResults()) {
            if (buntest.it.link === null) buntest.it.link = new Link<BunTest, BunTest>(buntest.it);
            BunTest.runNextTick(new RcWeakBunTest(buntest.it.link!), { kind: RefDataValueKind.Start });
          }
          const old = buntest.it.value.wantsWakeup;
          buntest.it.value.wantsWakeup = false;
          if (old) vm.wakeup();
          buntest.it.value.timer.owner = buntest.it.value;
          buntest.it.value.timer.value.owner = buntest.it.value.timer;
          if (buntest.it.value.timer.value.state !== State.ACTIVE && !virtualMachineHasWorkLeft(vm)) {
            const [what, waitsFor] = testCommandWhatRunnerWaitsFor(buntest.it.value);
            const p = testCommandNeverSettled(what, filePath);
            virtualMachineUnhandledRejection(vm, jsPromiseResult(p), jsPromiseToJs(p));
            vm.eventLoop.tick();
            // The error ends a describe() or a test. Anything else stays stuck, so abandon the file.
            if (waitsFor === null) break;
            const refDataValue = testCommandWhatRunnerWaitsFor(buntest.it.value)[1];
            if (
              waitsFor === null || refDataValue === null
                ? waitsFor === null && refDataValue === null
                : equalsRefDataValue(waitsFor, refDataValue)
            )
              break;
            continue;
          }
          vm.eventLoop.autoTickAsleep();
          vm.eventLoop.tick();
          while (prevUnhandledCount < vm.unhandledErrorCounter) {
            failureOf(() => jsGlobalObjectHandleRejectedPromises(), ThrownJsError);
            prevUnhandledCount = vm.unhandledErrorCounter;
          }
        }
        // Under --aot a call of import() that asks for a mocked file waits in the run time for its text, by a task that would be lost here.
        // `bun test` has a read under way in its place. A plain run holds no such call, so it does nothing here.
        if (JSMockHasHeldImports()) {
          JSMockReleaseHeldImports();
          failureOf(() => vm.eventLoop.waitAtTopLevel(() => !JSMockHasHeldImports()), ThrownTopLevelWaitError);
          while (prevUnhandledCount < vm.unhandledErrorCounter) {
            failureOf(() => jsGlobalObjectHandleRejectedPromises(), ThrownJsError);
            prevUnhandledCount = vm.unhandledErrorCounter;
          }
        }
        vm.eventLoop.tickImmediateTasks();
        // Node parity: a node test file exits only when its loop drains.
        // on_before_exit() drains and dispatches 'beforeExit' like `bun run`;
        // it early-returns when unhandled_error_counter > 0, which is fine
        // here since such a file already failed. Opt-in; one file per process.
        if (shouldDrainEventLoop()) vm.onBeforeExit();
        reporter.jest.withSnapshotsASnapshotsVoid(snapshots => {
          snapshots.removeObsolete(buntest.it.value);
        });
      } finally {
        if (buntestLives) buntest.drop();
      }
    }
    if (failedToLoad) {
      reporter.updateSummary(summary => {
        summary.fail = (summary.fail + 1) >>> 0;
      });
      // It has no test to list under "N tests failed:".
      if (!reporter.reporters.dots && !reporter.reporters.onlyFailures) {
        const failures = pinned(reporter.failuresToRepeatBuf.taken());
        failures.add(fmtStatusTextLine(TestRunnerExecutionResult.Fail, enableAnsiColorsStderr()).bytes());
        const topLevelDir = FileSystem.instance().topLevelDir();
        const title = pinned(GenericPath.relative(topLevelDir, filePath));
        failureOf(
          () =>
            WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(failures, ` ${asUtf8(title.asSlice())}\n`, OfBridgeVecU8AsWrite_2),
          ThrownErrorError,
        );
        reporter.failuresToRepeatBuf.become(failures);
      }
      if (reporter.jest.bail === reporter.summary().fail) {
        // This never returns, so `EnteredFile`'s `Drop` doesn't run.
        reporter.bailOut(vm);
      }
    }
    testRunnerViUtilsOnTestFileEnd(nextLoadSharesGlobal);
    if (nextLoadSharesGlobal) fakeTimersOnTestFileEnd();
    testCommandUndoModuleMocks(vm, filePath, nextLoadSharesGlobal, !failedToLoad && (repeatIndex + 1) >>> 0 < repeatCount);
    // Must run after the cleanup above, so rejections from JS it runs are reported in this file.
    failureOf(() => jsGlobalObjectHandleRejectedPromises(), ThrownJsError);
    if (isGithubAction() && reporter.worker === null) {
      printTintedTo(Destination.Stderr, c => `${c.r}\n::endgroup::\n`);
      flush();
    }
    if (!vm.testIsolationEnabled) {
      // Ensure these never linger across files. Under --isolate this
      // is done by swapGlobalForTestIsolation() (kill+clear) and we
      // need tracking to remain enabled and populated until then.
      clear(vm.autoKiller);
      vm.autoKiller.disable();
    }
    repeatIndex = failedToLoad ? repeatCount : (repeatIndex + 1) >>> 0;
    // Tear down before `EnteredFile` drops, so an error it throws is reported in this file.
    if (repeatIndex === repeatCount) environment.withTeardown(vm);
  }
  reporter.withJunit(junit => {
    failureOf(() => junit.endFile(junitFileName(filePath), null), ThrownRuntimeErrorError);
  });
}

class PrintLogAfterFile implements Value {
  unused: u8 = 0;

  constructor(readonly value: Log | null) {}

  drop(this: Pinned<PrintLogAfterFile>): void {
    const log = this.value;
    if (log !== null) {
      if (log.errors > 0) {
        log.print(errorWriter());
        log.msgs.length = 0;
        log.errors = 0;
      }
    }
    flush();
  }

  [Symbol.dispose](this: Pinned<PrintLogAfterFile>): void {
    "use inline";
    this.drop();
  }
}

class EnteredFile implements Value {
  constructor(
    public bunTestRoot: Pinned<BunTestRoot>,
    readonly nextLoadSharesGlobal: boolean,
  ) {}

  drop(this: Pinned<EnteredFile>): void {
    "use inline";
    exitFile(this.bunTestRoot);
    // A mock.module() patch still pending must not hold up the next file.
    JSMockForgetPendingModulePatches();
    JSMock__undoModuleMocksOfTestFile(this.nextLoadSharesGlobal);
  }

  [Symbol.dispose](this: Pinned<EnteredFile>): void {
    "use inline";
    this.drop();
  }
}

export function handleTopLevelTestErrorBeforeJavascriptStart(err: RuntimeErrorError): never {
  "use inline";
  exit(1);
}
