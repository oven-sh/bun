"use on demand";
import { Buf } from "../../../../../rust/buf.ts";
import { type Bytes, bytesOf, isAsciiDigit, isText, startsWith } from "../../../../../rust/bytes.ts";
import { caught, failureOf, orNull, orderOf } from "../../../../../rust/core.ts";
import { asUtf8 } from "../../../../../rust/highway.ts";
import { maxI64, saturatingSubU64 } from "../../../../../rust/integers.ts";
import { aimed } from "../../../../../rust/pointers.ts";
import { Vec, filled, pinned, roomy, vecOf } from "../../../../../rust/vec.ts";
import { bitOf, i64, int, letters, subarray, u64, wrapU64 } from "dough";
import { FromFrom } from "../../../../ast/loader.ts";
import { type CStringList, cStrListFromUnterminated } from "../../../../bun-core/c-str-list.ts";
import { CodeGenerationFromStrings, codeGenerationFromStringsByFlags } from "../../../../bun-core/code-generation.ts";
import { ThrownErrorError } from "../../../../bun-core/error.ts";
import { ThrownParseIntError, parseInt } from "../../../../bun-core/fmt.ts";
import { caStoreFlag } from "../../../../bun-core/global.ts";
import { Destination, enableAnsiColorsStderr, printTintedTo } from "../../../../bun-core/output.ts";
import { order, split } from "../../../../bun-core/string/immutable.ts";
import { Timespec, TimespecMockMode, fdCwd, fdFromCrt } from "../../../../bun-core/util.ts";
import { StringArrayHashMap } from "../../../../collections/array-hash-map.ts";
import { sortSliceBy } from "../../../../collections/index-sort.ts";
import { i64TryFromTryFrom, i64TryFromWide, u64TryFromTryFrom, u64TryFromWide } from "../../../../common/answers.ts";
import { dropPosixBufferedReader, dropProcessHandle, filled3U64 } from "../../../../common/members.ts";
import type { Loader as DotenvEnvLoaderLoader } from "../../../../dotenv/env-loader.ts";
import { eventLoopHandleInit } from "../../../../event-loop/any-event-loop.ts";
import { PosixBufferedReader } from "../../../../io/pipe-reader.ts";
import type { VirtualMachine } from "../../../../jsc/virtual-machine.ts";
import { exit } from "../../../../model/core.ts";
import { flush } from "../../../../model/core/output.ts";
import { selfExePath } from "../../../../model/core/util.ts";
import {
  virtualMachineRunWithApiLock,
  virtualMachineRunWithApiLock_FnNever,
  virtualMachineRunWithApiLock_FnU32,
} from "../../../../model/jsc/virtual-machine.ts";
import { install, tickUntil } from "../../../../model/runtime/cli/test/parallel.ts";
import {
  virtualMachineGlobalExit,
  virtualMachineOnExit,
  virtualMachineSwapGlobalForTestIsolation,
} from "../../../../model/runtime/test-runner.ts";
import { loaderFromApi } from "../../../../options-types/bundle-enums.ts";
import type { CodeCoverageOptions } from "../../../../options-types/code-coverage-options.ts";
import { type ContextData, MacroOptionsKind, testEnvironmentName, testGlobalsName } from "../../../../options-types/context.ts";
import { JsxRuntime } from "../../../../options-types/schema.ts";
import { cellWithTaken4 } from "../../../../ptr/index.ts";
import { FileSystem } from "../../../../resolver/index.ts";
import { cliDupeZ } from "../../index.ts";
import {
  graphDescriptor,
  graphFlagOfTestWorker,
  isChecked,
  logStepOfTestRun,
  logsAccounts,
  recordPeakRssKb,
  refusedChanges,
  runsCompiledCode,
  testFilesShareGlobal,
} from "../../run-compiled.ts";
import {
  CommandLineReporter,
  TestCaseReport,
  TestFailure,
  exitIsRequested,
  handleTopLevelTestErrorBeforeJavascriptStart,
  skipExitListeners,
  testCommandRun,
} from "../../test-command.ts";
import { replayTestRecords, writeCoverageReport } from "./aggregate.ts";
import { Channel } from "./channel.ts";
import { ChildrenOfWorkers, Coordinator, FileTestRecords } from "./coordinator.ts";
import { Frame, Kind, Reader, counters } from "./frame.ts";
import { SpawnContext, Worker } from "./worker.ts";
import type { Timings } from "../timings.ts";
import { ErrorKind, ThrownRuntimeErrorError } from "../../../error.ts";
import { FirstLast } from "../../../test-runner/bun-test.ts";
import { Result, resultFromRepr } from "../../../test-runner/execution.ts";
import { resetForTestIsolation } from "../../../test-runner/expect/add-equality-testers.ts";
import type { Summary } from "../../../test-runner/jest.ts";
import { snapshotsWriteInlineSnapshots, snapshotsWriteSnapshotFile } from "../../../test-runner/snapshot.ts";
import { encode } from "../../../../sourcemap-jsc/code-coverage.ts";
import { LARGEST_REAPED_CHILD } from "../../../../spawn-sys/posix-spawn.ts";
import { ThrownSysErrorError } from "../../../../sys/error.ts";
import { File } from "../../../../sys/file.ts";
import { O_CLOEXEC, WRONLY } from "../../../../sys/index.ts";
import { Schedule, type Steal, StealKind, TestFile } from "../../../../test-schedule/index.ts";

function dropWorkerWorker(worker: Worker): void {
  const workerProcess = worker.process;
  if (workerProcess !== null) dropProcessHandle(workerProcess);
  worker.ipc.drop();
  dropPosixBufferedReader(worker.out);
  dropPosixBufferedReader(worker.err);
}

/**
 * All workers are busy for at least this long before another is spawned.
 * Overridable via BUN_TEST_PARALLEL_SCALE_MS for tests, where debug-build
 * module load alone can exceed the production 5ms threshold.
 */
const DEFAULT_SCALE_UP_AFTER_MS: i64 = 5n;

/** All set to the worker's 1-based index. Vitest instead increments VITEST_WORKER_ID for every file. */
const WORKER_ID_VARIABLES: [Bytes, Bytes, Bytes, Bytes] = [
  letters("JEST_WORKER_ID"),
  letters("BUN_TEST_WORKER_ID"),
  letters("VITEST_POOL_ID"),
  letters("VITEST_WORKER_ID"),
];

/** Vitest sets these even without workers. JEST_WORKER_ID stays unset because libraries use it to detect Jest. */
export function setIdsWithoutWorkers(env: Pinned<DotenvEnvLoaderLoader>): void {
  "use inline";
  for (const name of [letters("VITEST_POOL_ID"), letters("VITEST_WORKER_ID")] as const) env.map.put(name, letters("1"));
}

/**
 * Returns true if files were actually run via the worker pool, false if it
 * left them to the caller to run sequentially (≤1 effective worker). The caller uses
 * this to decide whether to run the serial coverage/JUnit reporters.
 */
export function runAsCoordinator(
  reporter: Pinned<CommandLineReporter>,
  vm: VirtualMachine,
  files: Lasting<Bytes[]>,
  ctx: ContextData,
  coverageOpts: Pinned<CodeCoverageOptions>,
): boolean {
  const env = vm.transpiler.env!;
  const n = files.length;
  const k = Math.min(ctx.testOptions.parallel, n);
  if (k <= 1) {
    // Jest sets JEST_WORKER_ID=1 even with --maxWorkers=1; match that so
    // tests can rely on the var whenever --parallel is passed.
    for (const name of [WORKER_ID_VARIABLES[0], WORKER_ID_VARIABLES[1], WORKER_ID_VARIABLES[2], WORKER_ID_VARIABLES[3]] as const) {
      env.map.put(name, letters("1"));
    }
    return false;
  }
  // Workers' stderr is a pipe; have them format with ANSI when we will be
  // rendering to a color terminal so streamed lines match serial output.
  if (enableAnsiColorsStderr()) env.map.put(letters("FORCE_COLOR"), letters("1"));
  // Each worker gets a unique JEST_WORKER_ID / BUN_TEST_WORKER_ID (1-indexed,
  // matching Jest) so tests can pick distinct ports/databases. Serialize the
  // env map once per worker after .put() — appending after the fact would
  // create duplicate entries when the parent already has the variable set,
  // and POSIX getenv() returns the first match.
  const envps = pinned(roomy<CStringList>(k));
  for (let i = 0; i < k; i++) {
    const id = pinned(new Buf());
    id.addDigits((i + 1) >>> 0);
    for (const name of [WORKER_ID_VARIABLES[0], WORKER_ID_VARIABLES[1], WORKER_ID_VARIABLES[2], WORKER_ID_VARIABLES[3]] as const) {
      env.map.put(name, id.bytes());
    }
    envps.push(env.map.toEnvp());
  }
  const argv = pinned(buildWorkerArgv(ctx));
  const compiledCode = runsCompiledCode();
  const old = reporter.timings;
  reporter.timings = null as Pinned<Timings> | null;
  const timings = old;
  if (compiledCode) {
    if (timings !== null) timings.recordWorkers(ctx.testOptions.parallel);
  }
  const schedule = makeSchedule(files, k, timings, ctx.testOptions.randomize);
  const workers = pinned(roomy<Worker>(k));
  try {
    for (let idx = 0; idx < k; idx++) {
      const eventLoop = eventLoopHandleInit(vm.eventLoopPtr());
      const out = PosixBufferedReader.init();
      const err = PosixBufferedReader.init();
      const ipc = Channel.default();
      workers.push(
        new Worker(
          eventLoop,
          idx,
          /* process */ null,
          ipc,
          out.moved(),
          err.moved(),
          /* captured */ new Buf(),
          /* alive */ false,
          /* peakRssMb */ 0,
          /* startupFailures */ 0,
          /* firstLoads */ new Buf(),
        ),
      );
    }
    // Open until this process ends.
    const spawnContext = pinned(
      new SpawnContext(
        vm,
        /* cwd */ FileSystem.get().topLevelDir(),
        cStrListFromUnterminated(argv),
        envps.all(),
        /* compiledProgram */ graphDescriptor(),
      ),
    );
    const childrenOfWorkers = ctx.testOptions.updateTimings && compiledCode ? ChildrenOfWorkers.default() : null;
    const d = ctx.testOptions.parallelDelayMs;
    let scaleUpAfterMs: i64;
    if (d !== null) {
      scaleUpAfterMs = i64(d);
    } else {
      const s = env.get(letters("BUN_TEST_PARALLEL_SCALE_MS"));
      if (s !== null) {
        let result: i64;
        try {
          result = parseInt(s, 10, i64TryFromTryFrom, i64TryFromWide);
        } catch (e) {
          if (!(e instanceof ThrownParseIntError)) throw e;
          result = DEFAULT_SCALE_UP_AFTER_MS;
        }
        scaleUpAfterMs = maxI64(result, 0n);
      } else {
        scaleUpAfterMs = DEFAULT_SCALE_UP_AFTER_MS;
      }
    }
    let fileTestRecordss: Pinned<Vec<Pinned<FileTestRecords>>>;
    if (ctx.testOptions.reporters.junit) {
      const all = pinned(new Vec<Pinned<FileTestRecords>>());
      all.reserve(n);
      for (let i = 0; i < n; i++) all.push(FileTestRecords.default());
      fileTestRecordss = all;
    } else {
      fileTestRecordss = new Vec<Pinned<FileTestRecords>>();
    }
    const coord = pinned(
      new Coordinator(
        reporter,
        timings,
        schedule.moved(),
        spawnContext.moved(),
        workers.all(),
        fileTestRecordss.moved(),
        /* coverageFiles */ StringArrayHashMap.default2(),
        /* lastHeaderIdx */ null,
        Frame.default().moved(),
        childrenOfWorkers,
        /* maxWorkerPeakRssMb */ 0,
        scaleUpAfterMs,
        /* spawnedCount */ 0,
        /* aborted */ null,
        /* stopReason */ null,
      ),
    );
    const abortGuard = pinned(install());
    let abortGuardLives = true;
    try {
      logStepOfTestRun("the coordinator is set up");
      virtualMachineRunWithApiLock(vm, () => {
        coord.drive(abortGuard);
      });
      const old = coord.timings;
      coord.timings = null;
      reporter.timings = old;
      coord.endGroup();
      const all = coord.workers;
      let best: u32 | null = null;
      let top: u32 | null = null;
      for (const item of all) {
        const key = item.peakRssMb;
        if (top === null || orderOf(key, top) >= 0) {
          best = item.peakRssMb;
          top = key;
        }
      }
      replayTestRecords(coord);
      if (coverageOpts.enabled) writeCoverageReport(coord, coverageOpts);
      const code = coord.aborted;
      if (code !== null) {
        coord.reporter.writeJunitReportIfNeeded();
        coord.reporter.writeTimingsIfNeeded();
        flush();
        exit(code);
      }
      return true;
    } finally {
      if (abortGuardLives) abortGuard.drop();
    }
  } finally {
    for (const worker of workers.all()) dropWorkerWorker(worker);
  }
}

function makeSchedule(files: Lasting<Bytes[]>, k: u32, timings: Pinned<Timings> | null, randomize: boolean): Pinned<Schedule> {
  const sorted = pinned(vecOf(files.slice()));
  // Files of one directory share imports, so each worker gets neighbours. With --randomize the caller has shuffled them.
  if (!randomize) sortSliceBy<Bytes>(sorted.all(), (a, b) => order(a, b));
  const n = files.length;
  const compiledCode = runsCompiledCode();
  const timed = timings !== null && !timings.isEmpty() && !randomize ? timings : null;
  let queues: Pinned<Vec<[usize, usize]>>;
  if (timed !== null && compiledCode) {
    const queues2 = pinned(vecOf(filled<[usize, usize]>(k, [0, 0])));
    queues2.room[0] = [0, n];
    queues = queues2;
  } else if (timed !== null) {
    queues = timed.partition(sorted.all(), k);
  } else {
    const all = pinned(new Vec<[usize, usize]>());
    all.reserve(k);
    for (let i = 0; i < k; i++) all.push([Math.trunc((i * n) / k), Math.trunc(((i + 1) * n) / k)]);
    queues = all;
  }
  // What a worker has cached depends on which files it runs, not on their order.
  if (timed !== null) {
    for (const queue of queues.all()) timed.sortSlowestFirst(subarray(sorted.room, queue[0], queue[1]));
  }
  const measured = timings !== null && compiledCode ? timings : null;
  const all = sorted.all();
  const steal: Steal = timed !== null ? { kind: StealKind.Slowest, costs: timed.costs(sorted.all()) } : { kind: StealKind.BackHalf };
  const vec = pinned(new Vec<TestFile>());
  vec.reserve(all.length);
  for (const item of all) {
    const x = measured !== null ? measured.growthOf(item) : null;
    vec.push(new TestFile(item, x !== null ? u64(x) : 0n));
  }
  return Schedule.new(vec, queues, steal);
}

function argvPush(self: Pinned<Vec<Bytes | null>>, arg: Bytes): void {
  self.push(cliDupeZ(arg));
}

function argvFlag(self: Pinned<Vec<Bytes | null>>, name: string, isSet: boolean): void {
  "use inline";
  if (isSet) argvPush(self, bytesOf(name));
}

/** `name=value` */
function argvOption_BStr(self: Pinned<Vec<Bytes | null>>, name: string, value: Bytes | null): void {
  "use inline";
  if (value !== null) {
    argvPush(self, bytesOf(`${name}=${asUtf8(value)}`));
  }
}

/** `name=value` */
function argvOption<U>(self: Pinned<Vec<Bytes | null>>, name: string, value: U | null): void {
  "use inline";
  if (value !== null) {
    argvPush(self, bytesOf(`${name}=${value}`));
  }
}

/** `name value`, for each of `values` */
function argvPairs(self: Pinned<Vec<Bytes | null>>, name: string, values: Bytes | null): void {
  "use inline";
  const all: Lasting<Bytes[]> = values !== null ? [values] : [];
  for (const value of all) {
    argvPush(self, bytesOf(name));
    argvPush(self, value);
  }
}

/** `name value`, for each of `values` */
function argvPairs_U8ss1(self: Pinned<Vec<Bytes | null>>, name: string, values: [Bytes]): void {
  "use inline";
  for (const value of [values[0]] as const) {
    argvPush(self, bytesOf(name));
    argvPush(self, value);
  }
}

/**
 * Build the argv used for every worker (re)spawn. Forwards every `bun test`
 * flag that affects how tests *execute inside* a worker, plus `--dots` and
 * `--only-failures` since the worker formats result lines and the coordinator
 * prints them verbatim. `--reporter=junit` is forwarded (without the outfile)
 * so workers attach the per-test detail the coordinator's JunitReporter
 * needs. Coordinator-only concerns — file discovery
 * (`--path-ignore-patterns`, `--changed`), `--reporter-outfile`,
 * `--pass-with-no-tests`, `--parallel` itself — are intentionally not
 * forwarded.
 */
function buildWorkerArgv(ctx: ContextData): Vec<Bytes | null> {
  const { testOptions: opts, args, runtimeOptions: runtime } = ctx;
  const unlessZero = (count: u32): u32 | null => (count > 0 ? count : null);
  const argv = pinned(new Vec<Bytes | null>());
  let exe: Bytes;
  try {
    exe = selfExePath();
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    throw new ThrownRuntimeErrorError({ kind: ErrorKind.SelfExePathFailed });
  }
  argvPush(argv, exe);
  argvPush(argv, letters("test"));
  argvPush(argv, letters("--test-worker"));
  // Not everything in the file has a flag below.
  argvOption_BStr(argv, "--config", opts.configFile);
  argvPush(
    argv,
    opts.isolateModules
      ? letters("--isolate=modules")
      : !(opts.isolateModules as boolean) && (opts.isolate as boolean)
        ? letters("--isolate")
        : letters("--no-isolate"),
  );
  argvOption<u32>(argv, "--timeout", opts.defaultTimeoutMs);
  argvFlag(argv, "--todo", opts.runTodo);
  argvFlag(argv, "--only", opts.only);
  argvFlag(argv, "--dots", opts.reporters.dots);
  argvFlag(argv, "--only-failures", opts.reporters.onlyFailures);
  argvFlag(argv, "--reporter=junit", opts.reporters.junit);
  argvFlag(argv, "--update-snapshots", opts.updateSnapshots);
  argvFlag(argv, "--concurrent", opts.concurrent);
  argvFlag(argv, "--randomize", opts.randomize);
  argvOption<u32>(argv, "--seed", opts.seed);
  // No `--bail`: the coordinator counts the failures.
  argvOption<u32>(argv, "--rerun-each", unlessZero(opts.repeatCount));
  argvOption<u32>(argv, "--retry", unlessZero(opts.retry));
  argvOption<u32>(argv, "--max-concurrency", opts.maxConcurrency);
  argvPairs(argv, "-t", opts.testFilterPattern);
  // No `--cpu-prof-name` or `--heap-prof-name`: every worker writes a profile, and the default names have the pid in them.
  if (runtime.cpuProf.enabled) {
    argvFlag(argv, "--cpu-prof", runtime.cpuProf.jsonFormat);
    argvFlag(argv, "--cpu-prof-md", runtime.cpuProf.mdFormat);
    argvPairs(argv, "--cpu-prof-dir", unlessEmpty(runtime.cpuProf.dir));
    argvOption<u32>(argv, "--cpu-prof-interval", runtime.cpuProf.interval);
  }
  if (runtime.heapProf.enabled) {
    argvFlag(argv, "--heap-prof-md", runtime.heapProf.textFormat);
    argvFlag(argv, "--heap-prof", !runtime.heapProf.textFormat);
    argvPairs(argv, "--heap-prof-dir", unlessEmpty(runtime.heapProf.dir));
  }
  const x = "--preload";
  for (const preload of ctx.preloads.all()) {
    argvPush(argv, bytesOf(x));
    argvPush(argv, preload);
  }
  const define = args.define;
  if (define !== null) {
    const bytess = define.keys.all();
    const defineBytess = define.values.all();
    const count = Math.min(bytess.length, defineBytess.length);
    for (let i = 0; i < count; i++) {
      const key = bytess[i];
      const value = defineBytess[i];
      const define = `${asUtf8(key)}=${asUtf8(value)}`;
      argvPairs_U8ss1(argv, "--define", [bytesOf(define)]);
    }
  }
  const loaders = args.loaders;
  if (loaders !== null) {
    const bytess = loaders.extensions.all();
    const loaders2 = loaders.loaders.all();
    const count = Math.min(bytess.length, loaders2.length);
    for (let i = 0; i < count; i++) {
      const ext = bytess[i];
      const loader = loaders2[i];
      const name = FromFrom(loaderFromApi(loader));
      const loader2 = `${asUtf8(ext)}:${name}`;
      argvPairs_U8ss1(argv, "--loader", [bytesOf(loader2)]);
    }
  }
  argvPairs(argv, "--tsconfig-override", args.tsconfigOverride);
  // No `--env-file`: a worker loads no env file (see `TestCommand.exec`).
  const bytess: Lasting<[string, Pinned<Vec<Bytes>>][]> = [
    ["--conditions", args.conditions],
    ["--drop", args.drop],
    ["--main-fields", args.mainFields],
    ["--extension-order", args.extensionOrder],
    ["--feature", args.featureFlags],
  ];
  for (const [name, values] of bytess) {
    for (const value of values.all()) {
      argvPush(argv, bytesOf(name));
      argvPush(argv, value);
    }
  }
  argvFlag(argv, "--preserve-symlinks", args.preserveSymlinks === true);
  argvFlag(argv, "--aot-checked=-", isChecked());
  const flag = graphFlagOfTestWorker();
  if (flag !== null) argvPush(argv, flag.bytes());
  argvFlag(argv, "--smol", runtime.smol);
  argvFlag(argv, "--experimental-http2-fetch", runtime.experimentalHttp2Fetch);
  argvFlag(argv, "--experimental-http3-fetch", runtime.experimentalHttp3Fetch);
  const order = runtime.dnsResultOrder;
  argvOption_BStr(argv, "--dns-result-order", !isText(order, "verbatim") ? runtime.dnsResultOrder : null);
  argvFlag(argv, "--no-addons", args.allowAddons === false);
  argvFlag(argv, "--no-ffi-cc", args.allowFfiCc === false);
  switch (codeGenerationFromStringsByFlags()) {
    case CodeGenerationFromStrings.Allowed:
      break;
    case CodeGenerationFromStrings.DisallowedLikeNode:
      argvPush(argv, letters("--disallow-code-generation-from-strings"));
      break;
    default:
      argvPush(argv, letters("--disallow-code-generation-from-strings=strict"));
      break;
  }
  const flag2 = caStoreFlag();
  if (flag2 !== null) argvPush(argv, flag2);
  argvFlag(argv, "--no-macros", ctx.debug.macros.kind === MacroOptionsKind.Disable);
  const jsx = args.jsx;
  if (jsx !== null) {
    const bytess: Lasting<[string, Bytes][]> = [
      ["--jsx-factory", jsx.factory],
      ["--jsx-fragment", jsx.fragment],
      ["--jsx-import-source", jsx.importSource],
    ];
    for (const item of bytess) {
      const name = item[0];
      argvOption_BStr(argv, name, unlessEmpty(item[1]));
    }
    argvOption<string>(argv, "--jsx-runtime", jsxRuntimeTagName(jsx.runtime));
    argvFlag(argv, "--jsx-side-effects", jsx.sideEffects);
  }
  argvFlag(argv, "--coverage", opts.coverage.enabled);
  const testEnvironment = opts.environment;
  argvOption<string>(argv, "--environment", testEnvironment !== null ? testEnvironmentName(testEnvironment) : null);
  const testGlobals = opts.globals;
  argvOption<string>(argv, "--globals", testGlobals !== null ? testGlobalsName(testGlobals) : null);
  // Each worker reads `include` and `exclude` from bunfig.toml itself.
  argvFlag(argv, "--react-compiler", opts.reactCompiler !== null);
  return argv.moved();
}

function unlessEmpty(value: Bytes): Bytes | null {
  return value.length !== 0 ? value : null;
}

/** Local shim for `@tagName(jsx.runtime)`. */
function jsxRuntimeTagName(r: JsxRuntime): string {
  "use inline";
  switch (r) {
    case JsxRuntime.Automatic:
      return "automatic";
    case JsxRuntime.Classic:
      return "classic";
    default:
      return "_none";
  }
}

/**
 * Event-loop-driven coordinator ↔ worker channel. The worker pumps
 * `vm.eventLoop()` between files instead of sitting in a blocking read(), so
 * any post-swap cleanup the loop owns (timers the generation guard let
 * through, async dispose, etc.) gets to run, and on macOS — where there's no
 * PDEATHSIG — coordinator death surfaces as channel close. Same `Channel`
 * abstraction as the coordinator side: usockets over the socketpair on POSIX,
 * the inherited duplex pipe on Windows.
 */
export class CoordinatorLink implements Value {
  constructor(
    readonly channel: Channel,
    /** Reused across all worker → coordinator emits. */
    readonly frame: Inline<Pinned<Frame>>,
    /** The coordinator-assigned index of the file currently being executed. */
    public fileIdx: u32,
  ) {}

  static default(): Pinned<CoordinatorLink> {
    "use inline";
    return new CoordinatorLink(Channel.default(), Frame.default().moved(), 0);
  }

  /** Sends one frame of `kind`; `fill` writes its payload. */
  emit(this: Pinned<CoordinatorLink>, kind: Kind, fill: (a: Pinned<Frame>) => void): void {
    cellWithTaken4<Frame, Pinned<Frame>>(
      this.frame,
      frame => {
        frame.begin(kind);
        fill(frame);
        this.channel.send(frame.finish());
      },
      Frame.default,
    );
  }
}

/** What the coordinator has sent and this worker has yet to act on. */
class Commands implements Value {
  constructor(
    /** The payload of `Run`, or empty. The next one comes after `FileDone`. */
    readonly run: Inline<Pinned<Buf>>,
    public shutdown: boolean,
  ) {}

  static default(): Pinned<Commands> {
    return new Commands(new Buf(), false);
  }

  /** Returns whether the wait is over: a file to run, a shutdown or a closed channel. */
  read(this: Pinned<Commands>, channel: Channel): boolean {
    const incoming = channel.takeIncoming();
    if (incoming !== null) {
      for (let item = incoming.nextFrame(); item !== null; item = incoming.nextFrame()) {
        const [kind, rd] = item;
        if (kind === Kind.Run) {
          this.run.length = 0;
          this.run.add(rd.p);
        } else if (kind === Kind.Shutdown) {
          this.shutdown = true;
        }
      }
      channel.restoreIncoming(incoming);
    }
    return this.run.length !== 0 || this.shutdown || channel.done;
  }

  waitForRun(this: Pinned<Commands>, channel: Channel, vm: VirtualMachine): Pinned<Reader> | null {
    "use inline";
    // The channel holds no reference on the loop, and a loop that nothing holds polls without sleeping.
    this.run.length = 0;
    tickUntil(vm, () => this.read(channel));
    return this.run.length !== 0 ? new Reader(this.run.bytes()) : null;
  }
}

class RunningFile implements Value {
  constructor(
    readonly before: Inline<Pinned<Summary>>,
    readonly beforeUnhandled: u32,
    readonly startedNs: u64,
    readonly residentAtStart: ResidentAtStart | null,
  ) {}

  /** Says what the file has counted. */
  emitDone(this: Pinned<RunningFile>, link: Pinned<CoordinatorLink>, reporter: Pinned<CommandLineReporter>, vm: VirtualMachine): void {
    const atStart = this.residentAtStart;
    const growth2 = atStart !== null ? growthSince(atStart) : null;
    const growth = growth2 ?? Growth.default();
    if (this.residentAtStart === null && logsAccounts()) growth.peak = 0;
    const elapsedNs = saturatingSubU64(Timespec.now(TimespecMockMode.ForceRealTime).ns(), this.startedNs);
    const after = reporter.summary();
    // What the file printed goes out ahead of the word that it is done, so that it is printed under the file's name.
    flush();
    for (const refusal of refusedChanges().all()) {
      link.emit(Kind.RefusedChange, wf => {
        wf.str(refusal.bytes());
      });
    }
    const loads = pinned(firstLoads(vm));
    link.emit(Kind.FileDone, wf => {
      wf.u32(link.fileIdx);
      const before = counters(this.before);
      const afterCounters = counters(after);
      for (let i = 0; i < 8; i++) {
        const after = afterCounters[i];
        const before2 = before[i];
        wf.u32((aimed<u32>(after) - aimed<u32>(before2)) >>> 0);
      }
      wf.u32((reporter.jest.unhandledErrorsBetweenTests - this.beforeUnhandled) >>> 0);
      wf.u64(elapsedNs);
      wf.u32(growth.ofWorker);
      wf.u32(growth.largestChild);
      wf.u32(growth.peak);
      wf.str(loads.bytes());
    });
  }
}

/** Returns how many files it ran. */
function runFiles(reporter: Pinned<CommandLineReporter>, vm: VirtualMachine, link: Pinned<CoordinatorLink>): u32 {
  const end = pinned(File.fromFd(fdFromCrt(3)));
  let endLives = true;
  try {
    const x = link.channel;
    endLives = false;
    if (!Channel.adopt(x, vm, end)) {
      printTintedTo(Destination.Stderr, c => `${c.red}error${c.r}: test worker failed to adopt IPC fd\n`);
      exit(1);
    }
    // Test hook: a real failure to start cannot be staged. Not in release builds, where a stray variable would disable --parallel.
    link.emit(Kind.Ready, given => {});
    const commands = Commands.default();
    let filesRun: u32 = 0;
    for (;;) {
      const run = commands.waitForRun(link.channel, vm);
      if (run === null) break;
      const idx = run.u32();
      const path = run.str();
      run.str();
      const isGrowthWritten = run.u32() !== 0;
      filesRun = (filesRun + 1) >>> 0;
      link.fileIdx = idx;
      link.emit(Kind.FileStart, wf => {
        wf.u32(idx);
      });
      const running = pinned(
        new RunningFile(
          /* before */ reporter.summary().moved(),
          /* beforeUnhandled */ reporter.jest.unhandledErrorsBetweenTests,
          /* startedNs */ Timespec.now(TimespecMockMode.ForceRealTime).ns(),
          /* residentAtStart */ startMeasuringGrowth(vm, isGrowthWritten),
        ),
      );
      // A worker never knows which file is its last, so preload-level hooks wrap every file (with or without --isolate).
      const firstLast: FirstLast = new FirstLast(true, true);
      const result = failureOf(() => testCommandRun(reporter, vm, path, firstLast), ThrownRuntimeErrorError);
      if (result instanceof ThrownRuntimeErrorError) {
        const err = result.error;
        handleTopLevelTestErrorBeforeJavascriptStart(err);
      }
      if (vm.testIsolationEnabled) {
        virtualMachineSwapGlobalForTestIsolation(vm);
        reporter.jest.bunTestRoot.resetPreloadForTestIsolation();
        resetForTestIsolation();
      }
      reporter.jest.defaultTimeoutOverride = 0xffffffff;
      running.emitDone(link, reporter, vm);
    }
    return filesRun;
  } finally {
    if (endLives) end.drop();
  }
}

/** For each file of `compiledProgram::for_each_first_load`: u32, 1 where the load was synchronous, and str path. */
function firstLoads(vm: VirtualMachine): Buf {
  "use inline";
  return new Buf().moved();
}

/** Lines of /proc/self/status, in kilobytes. */
function readKilobytes(names: [Bytes, Bytes, Bytes]): Lasting<u64[]> | null {
  const status: Pinned<Buf> | null = orNull(() => File.readFromFd(fdCwd(), letters("/proc/self/status")), ThrownSysErrorError);
  if (status === null) return null;
  const values: Lasting<u64[]> = filled3U64(0n);
  const all: Lasting<Bytes[]> = [names[0], names[1], names[2]];
  for (let i = 0; i < 3; i++) {
    const name = all[i];
    const iterator = split(status.bytes(), letters("\n"));
    let line: Bytes | null = null;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (startsWith(next, name)) {
        line = next;
        break;
      }
    }
    if (line === null) return null;
    const digits = pinned(new Buf());
    for (const item of line) {
      if (!isAsciiDigit(item)) continue;
      digits.push(item);
    }
    const orNull2: u64 | null = orNull(() => parseInt<u64>(digits.bytes(), 10, u64TryFromTryFrom, u64TryFromWide), ThrownParseIntError);
    if (orNull2 === null) return null;
    values[i] = orNull2;
  }
  return values.slice();
}

/** Lines of /proc/self/status, in kilobytes. */
function readKilobytes_4(names: [Bytes, Bytes, Bytes, Bytes]): [u64, u64, u64, u64] | null {
  const status: Pinned<Buf> | null = orNull(() => File.readFromFd(fdCwd(), letters("/proc/self/status")), ThrownSysErrorError);
  if (status === null) return null;
  const values: Lasting<u64[]> = [0n, 0n, 0n, 0n];
  const all: Lasting<Bytes[]> = [names[0], names[1], names[2], names[3]];
  for (let i = 0; i < 4; i++) {
    const name = all[i];
    const iterator = split(status.bytes(), letters("\n"));
    let line: Bytes | null = null;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (startsWith(next, name)) {
        line = next;
        break;
      }
    }
    if (line === null) return null;
    const digits = pinned(new Buf());
    for (const item of line) {
      if (!isAsciiDigit(item)) continue;
      digits.push(item);
    }
    const orNull2: u64 | null = orNull(() => parseInt<u64>(digits.bytes(), 10, u64TryFromTryFrom, u64TryFromWide), ThrownParseIntError);
    if (orNull2 === null) return null;
    values[i] = orNull2;
  }
  return [values[0], values[1], values[2], values[3]];
}

/** In kilobytes, when a test file begins. */
class ResidentAtStart implements Value {
  constructor(
    readonly all: u64,
    /**
     * Pages of files and of memory that processes share: the images above all. The workers have them in common, and the kernel
     * drops those of files when it needs room.
     */
    readonly shared: u64,
  ) {}
}

/** In megabytes. */
class Growth implements Value {
  constructor(
    public ofWorker: u32,
    readonly largestChild: u32,
    /** The highest resident size of this process so far. */
    public peak: u32,
  ) {}

  static default(): Pinned<Growth> {
    return new Growth(0, 0, 0);
  }
}

/**
 * Sets the highest resident size that the kernel remembers back to the present one, and answers that. A compiled run asks; only
 * Linux can.
 *
 * What the file before left behind is still resident until a collection finds it. Counted at the start and freed while this file
 * grows, it would be taken off this file's growth. So where the growth is written the worker lets go of it first.
 */
function startMeasuringGrowth(vm: VirtualMachine, isWritten: boolean): ResidentAtStart | null {
  if (runsCompiledCode()) {
    if (isWritten) vm.garbageCollectFromJs(true);
    const kilobytes = readKilobytes_4([letters("VmHWM:"), letters("VmRSS:"), letters("RssFile:"), letters("RssShmem:")]);
    if (kilobytes === null) return null;
    const [peak, all, ofFiles, ofSharedMemory] = kilobytes;
    const flags = WRONLY | O_CLOEXEC;
    let result: true | null;
    try {
      const openat = pinned(File.openat(fdCwd(), letters("/proc/self/clear_refs"), flags, 0));
      const f = (marks: Pinned<File>): void => {
        try {
          marks.writeAll(letters("5"));
          return;
        } finally {
          marks.drop();
        }
      };
      f(openat);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      result = null;
    }
    if (result === null) return null;
    recordPeakRssKb(peak);
    LARGEST_REAPED_CHILD[0] = 0n;
    return new ResidentAtStart(all, wrapU64(ofFiles + ofSharedMemory));
  }
  return null;
}

/**
 * A build inside a test takes gigabytes for a few seconds and gives them back, so the highest size counts. The kernel remembers it
 * for all pages alike. What the file touched of the images is taken off: a file loads its modules first and grows then.
 */
function growthSince(atStart: ResidentAtStart): Pinned<Growth> {
  const kilobytes = readKilobytes([letters("VmHWM:"), letters("RssFile:"), letters("RssShmem:")]);
  if (kilobytes !== null) {
    const highest = kilobytes[0];
    const ofFiles = kilobytes[1];
    const ofSharedMemory = kilobytes[2];
    // A build that a test starts as a process of its own takes as much as one inside the worker. When a child starts its
    // program, the kernel sets the child's highest size to that of the process it came from, so a child says something about
    // itself only above the worker's.
    const child = LARGEST_REAPED_CHILD[0];
    const child2 = child > highest ? child : 0n;
    const megabytes = (kilobytes: u64): u32 => {
      const x = kilobytes / 0x400n;
      return x <= 0xffffffffn ? int(x) : 0xffffffff;
    };
    const moreShared = saturatingSubU64(wrapU64(ofFiles + ofSharedMemory), atStart.shared);
    return new Growth(
      megabytes(saturatingSubU64(highest, wrapU64(atStart.all + moreShared))),
      megabytes(child2),
      megabytes(recordPeakRssKb(highest)),
    );
  }
  return Growth.default();
}

/**
 * Worker side: read framed commands from the IPC channel via the event loop,
 * run each file with isolation, stream per-test events back. Never returns.
 */
export function runAsWorker(reporter: Pinned<CommandLineReporter>, vm: VirtualMachine, ctx: ContextData): never {
  vm.testIsolationEnabled = ctx.testOptions.isolate;
  vm.testIsolationState.sharesGlobal = testFilesShareGlobal(ctx);
  vm.autoKiller.enabled = ctx.testOptions.isolate;
  reporter.worker ??= CoordinatorLink.default();
  const link = reporter.worker;
  virtualMachineRunWithApiLock_FnU32(vm, () => runFiles(reporter, vm, link));
  // Test hook, like BUN_TEST_WORKER_EXIT_BEFORE_READY. A test can't otherwise reproduce a crash during exit.
  workerFlushAggregates(reporter, vm, ctx.testOptions.coverage, link);
  // Drain backpressure-buffered frames so the coordinator sees repeat_bufs / coverage_file.
  const channel = link.channel;
  virtualMachineRunWithApiLock(vm, () => {
    tickUntil(vm, () => !channel.hasPendingWrites() || channel.done);
  });
  // Mirror TestCommand::exec's exit path so BUN_DESTRUCT_VM_ON_EXIT teardown
  // (lastChanceToFinalize) runs; bypassing it leaks JSC-owned native state.
  vm.exitHandler.exitCode = 0;
  vm.exitHandler.skipExitListeners = skipExitListeners(reporter);
  vm.exitHandler.requested = exitIsRequested();
  virtualMachineRunWithApiLock_FnNever(vm, () => {
    virtualMachineOnExit(vm);
    virtualMachineGlobalExit(vm);
  });
}

function workerFlushAggregates(
  reporter: Pinned<CommandLineReporter>,
  vm: VirtualMachine,
  coverage: Pinned<CodeCoverageOptions>,
  link: Pinned<CoordinatorLink>,
): void {
  // Snapshots flush lazily when the next file opens its snapshot file; the
  // last file each worker ran has no successor to trigger that.
  const runner = reporter.jest;
  caught(() => runner.withSnapshots(snapshotsWriteInlineSnapshots), ThrownRuntimeErrorError);
  failureOf(() => runner.withSnapshotsASnapshotsVoid(snapshotsWriteSnapshotFile), ThrownRuntimeErrorError);
  link.emit(Kind.RepeatBufs, wf => {
    wf.str(reporter.failuresToRepeatBuf.taken().bytes());
    wf.str(reporter.skipsToRepeatBuf.taken().bytes());
    wf.str(reporter.todosToRepeatBuf.taken().bytes());
  });
  if (coverage.enabled) {
    const encoded = pinned(new Buf());
    CommandLineReporter.addCompiledFilesToCoverage(vm);
    CommandLineReporter.forEachCoverageReport(vm, coverage, report => {
      encoded.length = 0;
      encode(report, encoded);
      link.emit(Kind.CoverageFile, wf => {
        wf.str(encoded.bytes());
      });
    });
  }
}

/**
 * Called from `CommandLineReporter.handleTestCompleted` in the worker with the
 * fully-formatted status line (✓/✗ + scopes + name + duration, including ANSI
 * codes), which the coordinator prints verbatim so output matches serial, and,
 * when the coordinator asked for it (`--reporter`), the structured result it
 * replays into its own reporters.
 */
export function workerEmitTestDone(link: Pinned<CoordinatorLink>, formattedLine: Bytes, test: Pinned<TestCaseReport> | null): void {
  "use inline";
  link.emit(Kind.TestDone, wf => {
    wf.u32(link.fileIdx);
    wf.str(formattedLine);
    if (test !== null) {
      encodeTestCase(wf, test);
      return;
    }
  });
}

function encodeTestCase(wf: Pinned<Frame>, t: Pinned<TestCaseReport>): void {
  wf.u32(t.status);
  wf.u32(t.assertions);
  wf.u64(t.elapsedNs);
  wf.u32(t.lineNumber);
  wf.str(t.name);
  wf.u32(t.scopes.length);
  const all = t.scopes.all();
  for (const [name, line] of all) {
    wf.str(name);
    wf.u32(line);
  }
  // Earlier attempts' failures first, then the last attempt's if it failed.
  wf.u32(bitOf(t.failure !== null));
  wf.u32(t.earlierFailures.length);
  const testFailures = t.earlierFailures.all();
  const failure = t.failure;
  const testFailures2: Lasting<Pinned<TestFailure>[]> = failure !== null ? [failure] : [];
  for (const f of testFailures) {
    wf.str(f.name.bytes());
    wf.str(f.message.bytes());
    wf.str(f.body.bytes());
    wf.u32(bitOf(f.uncaught));
  }
  for (const f of testFailures2) {
    wf.str(f.name.bytes());
    wf.str(f.message.bytes());
    wf.str(f.body.bytes());
    wf.u32(bitOf(f.uncaught));
  }
}

/**
 * Inverse of `encodeTestCase`; strings borrow the frame payload. The file
 * isn't on the wire: the frame's `fileIdx` names it.
 */
export function decodeTestCase(rd: Pinned<Reader>, file: Bytes): Pinned<TestCaseReport> | null {
  const discriminant = rd.u32();
  if (discriminant > 255) return null;
  const status = resultFromRepr(discriminant);
  if (!(status !== null && status !== Result.Pending)) return null;
  const assertions = rd.u32();
  const elapsedNs = rd.u64();
  const lineNumber = rd.u32();
  const name = rd.str();
  const n = rd.u32();
  if (n > 64) return null;
  const scopes = pinned(roomy<[Bytes, u32]>(n));
  for (let i = 0; i < n; i++) scopes.push([rd.str(), rd.u32()]);
  const hasFailure = rd.u32() !== 0;
  const earlier = rd.u32();
  const readFailure = (): Pinned<TestFailure> =>
    new TestFailure(
      /* name */ Buf.of(rd.str()),
      /* message */ Buf.of(rd.str()),
      /* body */ Buf.of(rd.str()),
      /* uncaught */ rd.u32() !== 0,
    );
  const earlierFailures = pinned(new Vec<Pinned<TestFailure>>());
  earlierFailures.reserve(earlier);
  for (let i = 0; i < earlier; i++) earlierFailures.push(readFailure());
  const failure = hasFailure ? readFailure() : null;
  return new TestCaseReport(file, scopes.moved(), name, status, assertions, elapsedNs, lineNumber, failure, earlierFailures.moved());
}
