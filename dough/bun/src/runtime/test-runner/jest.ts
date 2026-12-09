"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, bytesOf, isAsciiDigit, isSame, kept } from "../../../rust/bytes.ts";
import { caught, unreachable } from "../../../rust/core.ts";
import { numberIsSignNegative } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { i32OfFloat } from "../../../rust/integers.ts";
import { type Aim, Ptr, ToItem, aim, aimed } from "../../../rust/pointers.ts";
import { callInternal } from "../../../rust/script.ts";
import { Searcher } from "../../../rust/texts.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { bitOf, ch, floatOf, letters, subarray } from "dough";
import { bunAotImportsVitest } from "../../aot/interface/linked.ts";
import { parseDecimal } from "../../bun-core/fmt.ts";
import { JsError, SetOnDrop, ThrownJsError } from "../../bun-core/global.ts";
import { replaceOwned } from "../../bun-core/index.ts";
import { Destination, enableBufferingScope, printTintedTo, printTo } from "../../bun-core/output.ts";
import { contains, immutableCountChar, indexOf, indexOfCharUsize, split } from "../../bun-core/string/immutable.ts";
import { CoreString, charAndSize, endOfRun, utf8BytesSlice } from "../../bun-core/string/index.ts";
import { TIMESPEC_EPOCH, type Timespec, VecU8AsWrite, fdCwd } from "../../bun-core/util.ts";
import { Bun__JSBoundFunction__boundThis, JSC__JSGlobalObject__getCallerLineNumber } from "../../codegen/cpp.ts";
import { jsExpectGetConstructor, jsExpectTypeOfGetConstructor } from "../../codegen/generated-bindgen-bun-runtime.ts";
import { type ArrayHashMap, MapEntryKind } from "../../collections/array-hash-map.ts";
import { boxU8sEqPartialEq, boxU8sHash, usizeTryFromTryFrom, usizeTryFromWide } from "../../common/answers.ts";
import { State } from "../../event-loop/event-loop-timer.ts";
import type { Prepared } from "../../glob/index.ts";
import { isIdentifierContinue, isIdentifierStart } from "../../js-parser/lexer.ts";
import { JEST_GLOBALS, Jest } from "../../js-parser/parser.ts";
import { createUtf8ForJs, stringToJs } from "../../jsc/bun-string-jsc.ts";
import { fromJsHostCall } from "../../jsc/host-fn.ts";
import { CreateJSFunctionOptions, jsFunctionCreate } from "../../jsc/jsfunction.ts";
import { jsGlobalObjectTakeException, jsGlobalObjectThrow, jsGlobalObjectThrowValue } from "../../jsc/jsglobal-object.ts";
import { JSPropertyIteratorOptions } from "../../jsc/jsproperty-iterator.ts";
import {
  jsValueAsClassRef,
  jsValueAsNumber,
  jsValueCreateEmptyObject,
  jsValueGet2,
  jsValueGetDescription,
  jsValueGetIfPropertyExistsFromPath,
  jsValueGetName,
  jsValueGetOwn,
  jsValueGetPrototype,
  jsValueGetProxyTarget,
  jsValueHasOwnPropertyValue,
  jsValueIsAnyError,
  jsValueIsBigInt,
  jsValueIsCallable,
  jsValueIsFunction,
  jsValueIsObject,
  jsValueIsString,
  jsValueIsStringLiteral,
  jsValueIsSymbol,
  jsValuePut,
  jsValuePut_StringString,
  jsValueToBoolean,
  jsValueToBunString,
  jsValueToError,
  jsValueToNumber,
  jsValueToObject,
  jsValueToUtf8,
} from "../../jsc/jsvalue.ts";
import type { VirtualMachine } from "../../jsc/virtual-machine.ts";
import { parseFloat, parseInt } from "../../lint/utils/eslint-utils/js-number.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { Link, type Rc, RcWeakBunTest } from "../../model/alloc/rcs/rc.ts";
import { flush } from "../../model/core/output.ts";
import { Bun__Jest__returnUndefined, Bun__Jest__setDefaultTimeout } from "../../model/jsc/bindgen/made.ts";
import { isCompiledModule } from "../../model/jsc/compiled-program.ts";
import { bunVm, toJsValue } from "../../model/jsc/js-global-object.ts";
import { JSPropertyIterator } from "../../model/jsc/js-property-iterator.ts";
import { JSVALUE_UNDEFINED, JSVALUE_ZERO, JSValue } from "../../model/jsc/js-value.ts";
import { virtualMachineGet } from "../../model/jsc/virtual-machine.ts";
import { unitTaken } from "../../model/outside.ts";
import {
  JSMock__jsClearAllMocks,
  JSMock__jsMockFn,
  JSMock__jsModuleMock,
  JSMock__jsNow,
  JSMock__jsResetAllMocks,
  JSMock__jsRestoreAllMocks,
  JSMock__jsSetSystemTime,
  JSMock__jsSpyOn,
} from "../../model/runtime/test-runner.ts";
import { member } from "../../model/runtime/test-runner/pretty-format.ts";
import { putTimersFns, putVitestFns } from "../../model/runtime/test-runner/timers/fake-timers.ts";
import { LocalKey } from "../../model/std/thread/local.ts";
import type { TestEnvironment } from "../../options-types/context.ts";
import { isAbsolute } from "../../paths/index.ts";
import { cellWithTaken_ArrayHashMapU8sU32AutoContextJestFileFn } from "../../ptr/index.ts";
import type { ReportersConfig } from "../cli/test-command.ts";
import { tryRuntimeState } from "../jsc-hooks.ts";
import {
  BaseScopeCfg,
  BunTest,
  type BunTestRoot,
  ConcurrentMode,
  Flavor,
  FromFrom,
  GenericHookTag,
  Phase,
  type RefDataValue,
  RefDataValueKind,
  ScopeMode,
  ToIsReportingUncaughtOfBunTest,
  bunTestCloneActiveStrong,
  bunTestPrintError,
  createHook,
  refDataValueEntry,
  refDataValueSequence,
} from "./bun-test.ts";
import { DoneCallback } from "./done-callback.ts";
import { Result } from "./execution.ts";
import { makeFormatter } from "./expect.ts";
import {
  JEST_PRETTY_FORMAT_TRUNCATE,
  isObjectButNoArray,
  jestPrettyFormatInspect,
  matcherAsObject,
  memberByValue,
  toNumber,
  writeNameOfMatcher,
  writeNumber,
} from "./pretty-format.ts";
import { Mode, ScopeFunctions, createBound } from "./scope-functions.ts";
import type { Snapshots } from "./snapshot.ts";
import { createTestRunner } from "./test-context.ts";
import { type Config, putFns as testRunnerViUtilsPutFns } from "./vi-utils.ts";
import { putFns as testRunnerViWaitPutFns } from "./vi-wait.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File as SysFileFile } from "../../sys/file.ts";
import { runRemovableBody } from "../../trim/removable-features/index.ts";

const CREATE_TEST_MODULE_TABLE: Lasting<GenericHookTag[]> = [
  GenericHookTag.BeforeEach,
  GenericHookTag.BeforeAll,
  GenericHookTag.AfterAll,
  GenericHookTag.AfterEach,
  GenericHookTag.AroundEach,
  GenericHookTag.AroundAll,
  GenericHookTag.OnTestFinished,
];

let LAST_TEST_FILE_HERE: PerThread<Pinned<LocalKey<[Pinned<Buf>, boolean]>> | null> = null;
function LAST_TEST_FILE(): Pinned<LocalKey<[Pinned<Buf>, boolean]>> {
  return (LAST_TEST_FILE_HERE ??= pinned(new LocalKey<[Pinned<Buf>, boolean]>(__RUST_STD_INTERNAL_INIT())));
}

export class ToCurrentFileOfTestRunner extends Ptr<FileHeader | null> {
  constructor(private readonly it: Pinned<TestRunner>) {
    super();
  }

  get(): FileHeader | null {
    return this.it.currentFile;
  }

  set(x: FileHeader | null): void {
    this.it.currentFile = x;
  }
}

export class ToExpectationsOfSummary extends Ptr<u32> {
  constructor(private readonly it: Pinned<Summary>) {
    super();
  }

  get(): u32 {
    return this.it.expectations;
  }

  set(x: u32): void {
    this.it.expectations = x;
  }
}

export class ToFailOfSummary extends Ptr<u32> {
  constructor(private readonly it: Pinned<Summary>) {
    super();
  }

  get(): u32 {
    return this.it.fail;
  }

  set(x: u32): void {
    this.it.fail = x;
  }
}

export class ToFilesOfSummary extends Ptr<u32> {
  constructor(private readonly it: Pinned<Summary>) {
    super();
  }

  get(): u32 {
    return this.it.files;
  }

  set(x: u32): void {
    this.it.files = x;
  }
}

export class ToPassOfSummary extends Ptr<u32> {
  constructor(private readonly it: Pinned<Summary>) {
    super();
  }

  get(): u32 {
    return this.it.pass;
  }

  set(x: u32): void {
    this.it.pass = x;
  }
}

export class ToShuffledOfSummary extends Ptr<u32> {
  constructor(private readonly it: Pinned<Summary>) {
    super();
  }

  get(): u32 {
    return this.it.shuffled;
  }

  set(x: u32): void {
    this.it.shuffled = x;
  }
}

export class ToSkipOfSummary extends Ptr<u32> {
  constructor(private readonly it: Pinned<Summary>) {
    super();
  }

  get(): u32 {
    return this.it.skip;
  }

  set(x: u32): void {
    this.it.skip = x;
  }
}

export class ToSkippedBecauseLabelOfSummary extends Ptr<u32> {
  constructor(private readonly it: Pinned<Summary>) {
    super();
  }

  get(): u32 {
    return this.it.skippedBecauseLabel;
  }

  set(x: u32): void {
    this.it.skippedBecauseLabel = x;
  }
}

export class ToTodoOfSummary extends Ptr<u32> {
  constructor(private readonly it: Pinned<Summary>) {
    super();
  }

  get(): u32 {
    return this.it.todo;
  }

  set(x: u32): void {
    this.it.todo = x;
  }
}

class FileHeader implements Value {
  constructor(
    readonly title: Bytes,
    readonly prefix: Bytes,
    readonly repeatCount: u32,
    readonly repeatIndex: u32,
  ) {}
}

export function currentFileSet(
  self: Aim<FileHeader | null>,
  title: Bytes,
  prefix: Bytes,
  repeatCount: u32,
  repeatIndex: u32,
  isWorker: boolean,
  reporters: Pinned<ReportersConfig>,
): void {
  "use inline";
  if (isWorker) return;
  if (reporters.dots || reporters.onlyFailures) {
    aim<FileHeader | null>(self, new FileHeader(kept(title), prefix, repeatCount, repeatIndex));
    // Coordinator owns the terminal and prints its own per-test file
    // context; the worker should not emit a header to stderr.
    return;
  }
  currentFilePrint(title, prefix, repeatCount, repeatIndex);
}

function __RUST_STD_INTERNAL_INIT(): [Pinned<Buf>, boolean] {
  return [new Buf(), false];
}

export function currentFilePrint(title: Bytes, prefix: Bytes, repeatCount: u32, repeatIndex: u32): void {
  using enableBuffering = enableBufferingScope();
  printTintedTo(Destination.Stderr, c => `${c.r}\n`);
  if (repeatCount > 0) {
    if (repeatCount > 1) {
      const p = (repeatIndex + 1) >>> 0;
      printTintedTo(Destination.Stderr, c => `${asUtf8(prefix)}${asUtf8(title)}: ${c.d}(run #${p})${c.r}\n`);
    } else {
      printTo(Destination.Stderr, `${asUtf8(prefix)}${asUtf8(title)}:\n`);
    }
  } else {
    printTo(Destination.Stderr, `${asUtf8(prefix)}${asUtf8(title)}:\n`);
  }
  flush();
}

export class TestRunner implements Value {
  constructor(
    public currentFile: FileHeader | null,
    readonly fileIds: Inline<Pinned<ArrayHashMap<Bytes, u32>>>,
    readonly only: boolean,
    readonly runTodo: boolean,
    readonly concurrent: boolean,
    /** `concurrentTestGlob` in bunfig: files that match one of these run their tests concurrently. */
    readonly concurrentTestGlob: Pinned<Vec<Prepared<Bytes>>> | null,
    readonly bail: u32,
    readonly maxConcurrency: u32,
    readonly randomize: boolean,
    readonly seed: u32,
    readonly retry: u32,
    readonly resetsBeforeEachTest: [boolean | null, boolean | null, boolean | null, boolean | null, boolean | null],
    readonly environment: TestEnvironment | null,
    readonly coverageSkipsTestFiles: boolean,
    /** Also true in a `--parallel` worker, whose records the coordinator replays into its own `JunitReporter`. */
    readonly reportsToJunit: boolean,
    readonly snapshots: Inline<Pinned<Snapshots>>,
    readonly defaultTimeoutMs: u32,
    /** from `setDefaultTimeout() or jest.setTimeout()`. maxInt(u32) means override not set. */
    public defaultTimeoutOverride: u32,
    readonly viConfig: Inline<Pinned<Config>>,
    readonly viConfigOfPreload: Inline<Pinned<Config>>,
    /** Used for --test-name-pattern to reduce allocations. */
    readonly filterRegex: Searcher | null,
    public unhandledErrorsBetweenTests: u32,
    readonly summary: Inline<Pinned<Summary>>,
    /** Set once any `node:test` registration API is called; gates `process.on('exit')` dispatch at the end of the run. */
    public nodeTestUsed: boolean,
    /** Without `--isolate`: the last file's DOM is still on `globalThis`. See `left` in environment.ts. */
    public environmentIsLeft: boolean,
    readonly bunTestRoot: Inline<Pinned<BunTestRoot>>,
  ) {}

  moved(): TestRunner {
    return new TestRunner(
      this.currentFile,
      this.fileIds.moved(),
      this.only,
      this.runTodo,
      this.concurrent,
      this.concurrentTestGlob,
      this.bail,
      this.maxConcurrency,
      this.randomize,
      this.seed,
      this.retry,
      this.resetsBeforeEachTest,
      this.environment,
      this.coverageSkipsTestFiles,
      this.reportsToJunit,
      this.snapshots.moved(),
      this.defaultTimeoutMs,
      this.defaultTimeoutOverride,
      this.viConfig.copy(),
      this.viConfigOfPreload.copy(),
      this.filterRegex,
      this.unhandledErrorsBetweenTests,
      this.summary.copy(),
      this.nodeTestUsed,
      this.environmentIsLeft,
      this.bunTestRoot.moved(),
    );
  }

  /** `f` must not run script. */
  withSnapshots<U>(this: Pinned<TestRunner>, f: (a: Pinned<Snapshots>) => U): U {
    return f(this.snapshots);
  }

  /** `f` must not run script. */
  withSnapshotsASnapshotsVoid(this: Pinned<TestRunner>, f: (a: Pinned<Snapshots>) => void): void {
    f(this.snapshots);
  }

  getActiveTimeout(this: Pinned<TestRunner>): Timespec {
    const activeFile = this.bunTestRoot.cloneActiveFile();
    if (activeFile === null) return TIMESPEC_EPOCH;
    using activeFile2: Pinned<Rc<BunTest, BunTest>> = activeFile;
    // Per-entry deadline, not the (only-advances-sooner) file timer.
    // `onStack` pins the caller when still synchronously on stack;
    // else take the latest running entry so a sibling never terminates early.
    const onStack = activeFile.it.value.execution.onStack;
    const onStack2 = onStack !== null ? onStack.entry : null;
    if (onStack2 !== null) {
      const sequenceentry = activeFile.it.value.sequenceEntry(onStack2);
      return sequenceentry.timespec;
    }
    if (activeFile.it.value.phase === Phase.Execution) {
      const group = activeFile.it.value.execution.activeGroup();
      if (group !== null) {
        let latest: Timespec | null = null;
        for (const seq of group.sequences(activeFile.it.value.execution)) {
          const entry = seq.activeEntry;
          if (entry === null) continue;
          const sequenceentry = activeFile.it.value.sequenceEntry(entry);
          const ts = sequenceentry.timespec;
          if (latest === null || ts.order(latest) === 1) latest = ts;
        }
        if (latest !== null) return latest;
      }
    }
    activeFile.it.value.timer.owner = activeFile.it.value;
    activeFile.it.value.timer.value.owner = activeFile.it.value.timer;
    if (activeFile.it.value.timer.value.state !== State.ACTIVE) return TIMESPEC_EPOCH;
    activeFile.it.value.timer.owner = activeFile.it.value;
    activeFile.it.value.timer.value.owner = activeFile.it.value.timer;
    if (activeFile.it.value.timer.value.next.equals(TIMESPEC_EPOCH)) return TIMESPEC_EPOCH;
    activeFile.it.value.timer.owner = activeFile.it.value;
    activeFile.it.value.timer.value.owner = activeFile.it.value.timer;
    return activeFile.it.value.timer.value.next;
  }

  removeActiveTimeout(this: Pinned<TestRunner>): void {
    const activeFile = this.bunTestRoot.cloneActiveFile();
    if (activeFile === null) return;
    using activeFile2: Pinned<Rc<BunTest, BunTest>> = activeFile;
    activeFile.it.value.timer.owner = activeFile.it.value;
    activeFile.it.value.timer.value.owner = activeFile.it.value.timer;
    if (!activeFile.it.value.timer.value.next.equals(TIMESPEC_EPOCH)) {
      activeFile.it.value.timer.owner = activeFile.it.value;
      activeFile.it.value.timer.value.owner = activeFile.it.value.timer;
      activeFile.it.value.timer.value.disarm();
    }
  }

  shouldFileRunConcurrently(this: Pinned<TestRunner>, filePath: Bytes): boolean {
    // Check if global concurrent flag is set
    if (this.concurrent) return true;
    // If no glob patterns are set, don't run concurrently
    const globPatterns = this.concurrentTestGlob;
    if (globPatterns === null) return false;
    // Check if the file path matches any of the glob patterns
    for (const pattern of globPatterns.all()) if (pattern.match(filePath).matches) return true;
    return false;
  }

  getOrPutFile(this: Pinned<TestRunner>, path: Bytes): File {
    return cellWithTaken_ArrayHashMapU8sU32AutoContextJestFileFn(this.fileIds, fileIds => {
      const nextId = fileIds.count() >>> 0;
      const entryAutoContext = fileIds.entryAutoContext(path, boxU8sHash, boxU8sEqPartialEq);
      let x: Aim<u32>;
      if (entryAutoContext.kind === MapEntryKind.Occupied) {
        const o = entryAutoContext.value;
        const at = o.idx;
        x = new ToItem<u32>(o.map.values, at);
      } else {
        const v = entryAutoContext.value;
        const i = v.map.pushEntry(v.key, nextId, v.hash);
        x = new ToItem<u32>(v.map.values, i);
      }
      return new File(aimed(x), path);
    });
  }
}

export class Summary implements Value {
  constructor(
    public pass: u32,
    public expectations: u32,
    public skip: u32,
    public todo: u32,
    public fail: u32,
    public files: u32,
    public skippedBecauseLabel: u32,
    /** Files reordered by `describe.shuffle`. The seed is printed if there are any. */
    public shuffled: u32,
  ) {}

  moved(): Summary {
    return new Summary(this.pass, this.expectations, this.skip, this.todo, this.fail, this.files, this.skippedBecauseLabel, this.shuffled);
  }

  copy(): Summary {
    return new Summary(this.pass, this.expectations, this.skip, this.todo, this.fail, this.files, this.skippedBecauseLabel, this.shuffled);
  }

  become(this: Pinned<Summary>, other: Summary): void {
    this.pass = other.pass;
    this.expectations = other.expectations;
    this.skip = other.skip;
    this.todo = other.todo;
    this.fail = other.fail;
    this.files = other.files;
    this.skippedBecauseLabel = other.skippedBecauseLabel;
    this.shuffled = other.shuffled;
  }

  static default(): Pinned<Summary> {
    "use inline";
    return new Summary(
      /* pass */ 0,
      /* expectations */ 0,
      /* skip */ 0,
      /* todo */ 0,
      /* fail */ 0,
      /* files */ 0,
      /* skippedBecauseLabel */ 0,
      /* shuffled */ 0,
    );
  }

  didLabelFilterOutAllTests(this: Pinned<Summary>): boolean {
    "use inline";
    return (
      this.skippedBecauseLabel > 0 &&
      (((((((this.pass + this.skip) >>> 0) + this.todo) >>> 0) + this.fail) >>> 0) + this.expectations) >>> 0 === 0
    );
  }
}

export class File implements Value {
  constructor(
    readonly id: u32,
    readonly path: Bytes,
  ) {}
}

/** `null` outside `bun test` and on other threads: the runner belongs to the VM that runs the test files. */
export function JestRunner(): Pinned<TestRunner> | null {
  const runtimeState = tryRuntimeState();
  if (runtimeState === null) return null;
  return runtimeState.testRunner;
}

/** Computes `RuntimeFeatures::ownTestGlobals`. Call before the test file is loaded. */
export function ownGlobals(): u32 {
  let found: u32 = 0;
  for (let index = 0; index < JEST_GLOBALS.length; index++) {
    const name = JEST_GLOBALS[index];
    const name2 = stringToJs(CoreString.staticString(name));
    if (jsValueHasOwnPropertyValue(toJsValue(), name2)) found = (found | (1 << index)) >>> 0;
  }
  return found;
}

/** `globals = "vitest"`: as with Vitest's `globals: true`, the names are also properties of `globalThis`. Packages look for them there. */
export function defineVitestGlobals(): void {
  "use noinline";
  const module = fromJsHostCall(() => JSValue.taken(callInternal("Bun__Jest__vitestModuleObject", [])));
  for (const name of JEST_GLOBALS) {
    if (Jest.isOfBunOnly(name)) continue;
    const key = stringToJs(CoreString.staticString(name));
    if (!jsValueHasOwnPropertyValue(toJsValue(), key)) {
      const value = jsValueGet2(module, name);
      if (value !== null) jsValuePut<Bytes>(toJsValue(), bytesOf(name), value);
    }
  }
}

export function JestFileGeneration(): u32 {
  "use inline";
  const testRunner = JestRunner();
  return testRunner !== null ? testRunner.bunTestRoot.fileGeneration : 0;
}

export function Bun__Jest__createTestModuleObject(): JSValue {
  const result = caught(() => createTestModule(Flavor.Jest), ThrownJsError);
  if (!(result instanceof ThrownJsError)) return result;
  return JSVALUE_ZERO;
}

export function Bun__Jest__createVitestModuleObject(): JSValue {
  const result = caught(() => createTestModule(Flavor.Vitest), ThrownJsError);
  if (!(result instanceof ThrownJsError)) return result;
  return JSVALUE_ZERO;
}

function createTestModule(flavor: Flavor): JSValue {
  const module = jsValueCreateEmptyObject(32);
  const copyProperties = (from: JSValue, to: JSValue): void => {
    const properties = pinned(JSPropertyIterator.init(jsValueToObject(from), JSPropertyIteratorOptions.new(false, true)));
    for (let item = properties.next(); item !== null; item = properties.next()) {
      const name = item[0];
      jsValuePut_StringString(to, name, item[1]);
    }
  };
  // Start from "bun:test"'s exports, so whatever isn't overridden below is the same object in both modules.
  if (flavor === Flavor.Vitest) {
    const shared = fromJsHostCall(() => JSValue.taken(callInternal("Bun__Jest__testModuleObject", [])));
    copyProperties(shared, module);
  }
  const scopeFunctions = (kind: Mode, selfMode: ScopeMode, name: string): JSValue => {
    const cfg = pinned(
      new BaseScopeCfg(
        flavor,
        /* selfConcurrent */ ConcurrentMode.Inherit,
        selfMode,
        /* selfOnly */ false,
        /* selfShuffle */ false,
        /* testIdForDebugger */ 0,
        /* lineNo */ 0,
      ),
    );
    return createBound(ScopeFunctions.new(kind, cfg), name);
  };
  const testScopeFunctions = scopeFunctions(Mode.Test, ScopeMode.Normal, "test");
  jsValuePut<Bytes>(module, letters("test"), testScopeFunctions);
  jsValuePut<Bytes>(module, letters("it"), testScopeFunctions);
  const xtestScopeFunctions = scopeFunctions(Mode.Test, ScopeMode.Skip, "xtest");
  jsValuePut<Bytes>(module, letters("xtest"), xtestScopeFunctions);
  jsValuePut<Bytes>(module, letters("xit"), xtestScopeFunctions);
  const describeScopeFunctions = scopeFunctions(Mode.Describe, ScopeMode.Normal, "describe");
  jsValuePut<Bytes>(module, letters("describe"), describeScopeFunctions);
  const xdescribeScopeFunctions = scopeFunctions(Mode.Describe, ScopeMode.Skip, "xdescribe");
  jsValuePut<Bytes>(module, letters("xdescribe"), xdescribeScopeFunctions);
  for (const tag of CREATE_TEST_MODULE_TABLE) {
    const name = FromFrom(tag);
    jsValuePut(module, name, createHook(tag, flavor, JSVALUE_UNDEFINED));
  }
  if (flavor === Flavor.Jest) {
    jsValuePut<Bytes>(
      module,
      letters("setDefaultTimeout"),
      jsFunctionCreate("setDefaultTimeout", Bun__Jest__setDefaultTimeout, 1, CreateJSFunctionOptions.default()),
    );
    jsValuePut<Bytes>(module, letters("expect"), jsExpectGetConstructor());
    jsValuePut<Bytes>(module, letters("expectTypeOf"), jsExpectTypeOfGetConstructor());
    createMockObjects(module);
  } else {
    jsValuePut<Bytes>(module, letters("onTestFailed"), createHook(GenericHookTag.OnTestFailed, flavor, JSVALUE_UNDEFINED));
    jsValuePut<Bytes>(module, letters("suite"), describeScopeFunctions);
    jsValuePut<Bytes>(module, letters("TestRunner"), createTestRunner());
    const shared = jsValueGet2(module, "vi");
    if (shared !== null) {
      const vi = jsValueCreateEmptyObject(64);
      copyProperties(shared, vi);
      putVitestFns(vi);
      jsValuePut<Bytes>(module, letters("vi"), vi);
      jsValuePut<Bytes>(module, letters("vitest"), vi);
    }
    jsValuePut<Bytes>(
      module,
      letters("assertType"),
      jsFunctionCreate("assertType", Bun__Jest__returnUndefined, 1, CreateJSFunctionOptions.default()),
    );
    jsValuePut<Bytes>(
      module,
      letters("inject"),
      jsFunctionCreate("inject", Bun__Jest__returnUndefined, 1, CreateJSFunctionOptions.default()),
    );
  }
  return module;
}

function createMockObjects(module: JSValue): void {
  const setSystemTime = jsFunctionCreate("setSystemTime", JSMock__jsSetSystemTime, 0, CreateJSFunctionOptions.default());
  jsValuePut<Bytes>(module, letters("setSystemTime"), setSystemTime);
  const mockFn = jsFunctionCreate("fn", JSMock__jsMockFn, 1, CreateJSFunctionOptions.default());
  const spyOn = jsFunctionCreate("spyOn", JSMock__jsSpyOn, 2, CreateJSFunctionOptions.default());
  const restoreAllMocks = jsFunctionCreate("restoreAllMocks", JSMock__jsRestoreAllMocks, 2, CreateJSFunctionOptions.default());
  const clearAllMocks = jsFunctionCreate("clearAllMocks", JSMock__jsClearAllMocks, 2, CreateJSFunctionOptions.default());
  const resetAllMocks = jsFunctionCreate("resetAllMocks", JSMock__jsResetAllMocks, 2, CreateJSFunctionOptions.default());
  const mockModuleFn = jsFunctionCreate("module", JSMock__jsModuleMock, 2, CreateJSFunctionOptions.default());
  jsValuePut<Bytes>(module, letters("mock"), mockFn);
  jsValuePut<Bytes>(mockFn, letters("module"), mockModuleFn);
  jsValuePut<Bytes>(mockFn, letters("restore"), restoreAllMocks);
  jsValuePut<Bytes>(mockFn, letters("clearAllMocks"), clearAllMocks);
  const jest = jsValueCreateEmptyObject(64);
  jsValuePut<Bytes>(jest, letters("fn"), mockFn);
  jsValuePut<Bytes>(jest, letters("mock"), mockModuleFn);
  jsValuePut<Bytes>(jest, letters("spyOn"), spyOn);
  jsValuePut<Bytes>(jest, letters("restoreAllMocks"), restoreAllMocks);
  jsValuePut<Bytes>(jest, letters("clearAllMocks"), clearAllMocks);
  jsValuePut<Bytes>(jest, letters("resetAllMocks"), resetAllMocks);
  jsValuePut<Bytes>(jest, letters("setSystemTime"), setSystemTime);
  jsValuePut<Bytes>(jest, letters("now"), jsFunctionCreate("now", JSMock__jsNow, 0, CreateJSFunctionOptions.default()));
  jsValuePut<Bytes>(
    jest,
    letters("setTimeout"),
    jsFunctionCreate("setTimeout", Bun__Jest__setDefaultTimeout, 1, CreateJSFunctionOptions.default()),
  );
  jsValuePut<Bytes>(module, letters("jest"), jest);
  jsValuePut<Bytes>(module, letters("spyOn"), spyOn);
  jsValuePut<Bytes>(module, letters("expect"), jsExpectGetConstructor());
  const vi = jsValueCreateEmptyObject(64);
  jsValuePut<Bytes>(vi, letters("fn"), mockFn);
  jsValuePut<Bytes>(vi, letters("mock"), mockModuleFn);
  jsValuePut<Bytes>(vi, letters("spyOn"), spyOn);
  jsValuePut<Bytes>(vi, letters("restoreAllMocks"), restoreAllMocks);
  jsValuePut<Bytes>(vi, letters("resetAllMocks"), resetAllMocks);
  jsValuePut<Bytes>(vi, letters("clearAllMocks"), clearAllMocks);
  jsValuePut<Bytes>(vi, letters("setSystemTime"), setSystemTime);
  jsValuePut<Bytes>(module, letters("vi"), vi);
  putTimersFns(jest, vi);
  testRunnerViUtilsPutFns(jest, vi);
  testRunnerViWaitPutFns(jest, vi);
  unitTaken(callInternal("JSMock__putModuleMockFunctions", [mockFn.given(), jest.given(), vi.given()]));
  unitTaken(callInternal("JSMock__putMockFunctionUtilities", [mockFn.given(), jest.given(), vi.given()]));
}

/** Nothing transpiles a test file or a preload that is compiled, so nothing has looked at what it imports. */
export function compiledEntryPointImportsVitest(path: Bytes): boolean {
  return (
    isCompiledModule(path) &&
    runRemovableBody(
      (): boolean => {
        const buf = caught((): Pinned<Buf> => SysFileFile.readFromFd(fdCwd(), path), ThrownSysErrorError);
        return !(buf instanceof ThrownSysErrorError) && bunAotImportsVitest(path, buf.bytes());
      },
      () => false,
      3,
      135,
    )
  );
}

/** `VirtualMachine.hasGlobalsOfVitest` for a compiled file that loads now. */
function isLoadingUnderVitest(vm: VirtualMachine): boolean {
  if (vm.hasGlobalsOfVitest() || vm.isInPreload) return vm.hasGlobalsOfVitest();
  const main = vm.getMain();
  if (main === null) return false;
  const localkey = LAST_TEST_FILE();
  const path = localkey.value[0];
  if (!isSame(path.bytes(), main)) {
    const next = compiledEntryPointImportsVitest(main);
    localkey.value = [localkey.value[0], next];
    path.become(Buf.of(main));
  }
  return localkey.value[1];
}

/** `Bun.jest(path)` */
export function jest(path: Bytes | null): JSValue {
  const vm = bunVm();
  if (!(vm.isInPreload || JestRunner() === null)) {
    // in preload, no arguments needed
    if (path === null) throw new ThrownJsError(jsGlobalObjectThrow("Bun.jest() expects a string filename"));
    if (!isAbsolute(path)) {
      throw new ThrownJsError(jsGlobalObjectThrow(`Bun.jest() expects an absolute file path, got '${asUtf8(path)}'`));
    }
  }
  return fromJsHostCall(() => JSValue.taken(callInternal("Bun__Jest__testModuleObject", [])));
}

export function askedByCompiledTestFile(ownGlobals: boolean): u32 {
  "use inline";
  const vm = virtualMachineGet();
  if (ownGlobals) return vm.transpiler.options.ownTestGlobals;
  return bitOf(isLoadingUnderVitest(vm));
}

/** `setDefaultTimeout(milliseconds)` and `jest.setTimeout(milliseconds)` */
export function setDefaultTimeout(milliseconds: number): void {
  "use inline";
  const timeoutMs = Math.max(i32OfFloat(milliseconds), 0);
  const testRunner = JestRunner();
  if (testRunner !== null) testRunner.defaultTimeoutOverride = timeoutMs;
}

/**
 * Reached only from `node:test`, through `$bindgen` rather than the
 * public `bun:test` module object, whenever a node:test API registers something. Returns 0 outside `bun test`.
 */
export function jestFileGeneration(): u32 {
  "use inline";
  const testRunner = JestRunner();
  if (testRunner !== null) {
    testRunner.nodeTestUsed = true;
    return testRunner.bunTestRoot.fileGeneration;
  }
  return 0;
}

/**
 * Reached only from `node:test` (`t.skip()` / `t.todo()` at runtime): overrides
 * the running sequence's result so bun:test reports skip/todo instead of pass.
 * `done`'s bound `DoneCallback` names the intended sequence so a
 * late call after the watchdog moved on cannot mark the currently-running one.
 */
export function nodeTestMarkResult(todo: boolean, done: JSValue): void {
  const buntest = bunTestCloneActiveStrong();
  if (buntest === null) return;
  using buntest2: Pinned<Rc<BunTest, BunTest>> = buntest;
  // `done` is a JSBoundFunction whose bound-this is the DoneCallback wrapper.
  const wrapper = Bun__JSBoundFunction__boundThis(done);
  const dcb = jsValueAsClassRef<DoneCallback, typeof DoneCallback>(wrapper, DoneCallback);
  if (dcb === null) return;
  if (dcb.native.called) return;
  const sequence = dcb.native.runningSequence(buntest.it.value);
  if (sequence !== null) {
    sequence.setResultIfPending(todo ? Result.Todo : Result.Skip);
    // done() already ran and reported — nothing left to mark.
    return;
  }
}

export function onUnhandledRejection(jscVm: VirtualMachine, rejection: JSValue): void {
  let kept: Pinned<Rc<BunTest, BunTest>> | null | null = null;
  try {
    const buntest = bunTestCloneActiveStrong();
    kept = buntest;
    if (buntest !== null) {
      if (buntest.it.value.unclaimed.isEndedError(rejection)) return;
      // mark unhandled errors as belonging to the currently active test. note that this can be misleading.
      let currentStateData = buntest.it.value.getCurrentStateData();
      const entry = refDataValueEntry(currentStateData, buntest.it.value);
      if (entry !== null) {
        const mode = buntest.it.value.entryOf(entry).base.mode;
        const sequence = refDataValueSequence(currentStateData, buntest.it.value);
        if (sequence !== null) {
          if (sequence.testEntry !== entry || mode === ScopeMode.Failing || mode === ScopeMode.Fails) {
            // An expected failure has to come from the test's own callback, not from a stray rejection.
            // mark errors in hooks as 'unhandled error between tests'
            currentStateData = { kind: RefDataValueKind.Start } as RefDataValue;
          }
        }
      }
      const old = buntest.it.value.isReportingUncaught;
      buntest.it.value.isReportingUncaught = true;
      {
        using reporting = pinned(new SetOnDrop(new ToIsReportingUncaughtOfBunTest(buntest.it.value), old));
        buntest.it.value.onUncaughtException(rejection, true, currentStateData);
      }
      buntest.it.value.addResult(currentStateData);
      // The JS that reported the error may still be on the stack, so don't start the next test under it.
      if (buntest.it.link === null) buntest.it.link = new Link<BunTest, BunTest>(buntest.it);
      BunTest.runNextTick(new RcWeakBunTest(buntest.it.link), currentStateData);
      return;
    }
  } finally {
    if (kept !== null) {
      if (kept !== null) kept.drop();
    }
  }
  const p = jscVm.onUnhandledRejectionExceptionList;
  bunTestPrintError(jscVm, rejection, p);
}

function writeToString(value: JSValue, title: Pinned<Buf>): void {
  title.add(utf8BytesSlice(jsValueToUtf8(value)));
}

function writeInspected(value: JSValue, title: Pinned<Buf>): void {
  if (jsValueIsAnyError(value)) {
    title.push(ch("["));
    writeToString(value, title);
    title.push(ch("]"));
    return;
  }
  const formatter = makeFormatter();
  formatter.singleLine = true;
  formatter.formatValue(value, new VecU8AsWrite(title));
}

/** Vitest's `truncateString(value, taskTitleValueFormatTruncate)` */
function writeTruncated(value: JSValue, title: Pinned<Buf>): void {
  const string_ = jsValueToBunString(value);
  if (string_.getLength() <= MAX_UTF16_LENGTH) {
    title.add(utf8BytesSlice(string_.toUtf8()));
    return;
  }
  const x = string_.charAt(MAX_UTF16_LENGTH - 2);
  const isHighSurrogate = x >= 55296 && x <= 56319;
  const end = MAX_UTF16_LENGTH - 1 - bitOf(isHighSurrogate);
  title.add(utf8BytesSlice(string_.substringWithLen(0, end).toUtf82()));
  title.addShort(0xa680e2n, 3);
}

const MAX_UTF16_LENGTH: usize = JEST_PRETTY_FORMAT_TRUNCATE;

/** Node's `hasBuiltInToString`. `util.format("%s")` inspects such an object instead of calling its `toString`. */
function hasBuiltinToString(object: JSValue): boolean {
  // A Proxy's `getPrototypeOf` trap can make the chain endless.
  // Node checks a Proxy's target.
  const target = jsValueGetProxyTarget(object);
  const targetObject = target.isEmpty() ? object : target;
  let owner = targetObject;
  let prototypes: usize = 0;
  for (;;) {
    if (!jsValueIsObject(owner) || prototypes > MAX_PROTOTYPES) return true;
    const toString = jsValueGetOwn(owner, CoreString.staticString("toString"));
    if (toString !== null) {
      if (!jsValueIsCallable(toString)) return true;
      break;
    }
    owner = jsValueGetPrototype(owner);
    prototypes++;
  }
  if (owner.eq2(targetObject)) return false;
  const constructor_ = jsValueGetOwn(owner, CoreString.staticString("constructor"));
  if (constructor_ === null) return false;
  const name = jsValueGetName(constructor_);
  return BUILTINS.some(x => name.eqAscii(x));
}

const BUILTINS: Lasting<Bytes[]> = [
  letters("Object"),
  letters("Array"),
  letters("Date"),
  letters("RegExp"),
  letters("Boolean"),
  letters("Number"),
  letters("String"),
  letters("Symbol"),
  letters("BigInt"),
];

const MAX_PROTOTYPES: usize = 1000;

function writeJson(value: JSValue, title: Pinned<Buf>): void {
  const json = caught(() => value.jsonStringifyFast(), ThrownJsError);
  if (!(json instanceof ThrownJsError)) {
    if (json.isEmpty()) {
      title.addText("undefined");
      return;
    }
  }
  if (!(json instanceof ThrownJsError)) {
    title.add(utf8BytesSlice(json.toUtf8()));
    return;
  }
  if (!(json instanceof ThrownJsError && json.error === JsError.Thrown)) {
    if (!(json instanceof ThrownJsError)) unreachable();
    const err = json.error;
    throw new ThrownJsError(err);
  }
  const thrown = jsGlobalObjectTakeException(JsError.Thrown);
  const error = jsValueToError(thrown);
  if (error !== null) {
    const message = jsValueGet2(error, "message");
    if (message !== null) {
      const message2 = jsValueToBunString(message);
      if (message2.eqAscii(letters("JSON.stringify cannot serialize cyclic structures."))) {
        title.addText("[Circular]");
        return;
      }
      if (message2.eqAscii(letters("JSON.stringify cannot serialize BigInt."))) {
        writeInspected(value, title);
        return;
      }
    }
  }
  throw new ThrownJsError(jsGlobalObjectThrowValue(thrown));
}

function writePlaceholder(specifier: u8, value: JSValue, title: Pinned<Buf>): void {
  let number: number;
  matched: {
    arm: {
      switch (specifier) {
        case ch("s"):
          if (
            jsValueIsString(value) ||
            jsValueIsFunction(value) ||
            jsValueIsAnyError(value) ||
            (jsValueIsObject(value) && !hasBuiltinToString(value))
          ) {
            writeToString(value, title);
            return;
          }
          break;
        case ch("j"):
          writeJson(value, title);
          return;
        case ch("c"):
          return;
        case ch("d"):
          if (jsValueIsBigInt(value)) break arm;
          if (jsValueIsSymbol(value)) {
            number = floatOf(0x7ff8000000000000n);
            break matched;
          }
          number = jsValueToNumber(value);
          break matched;
        case ch("i"):
          if (jsValueIsBigInt(value)) break arm;
          if (jsValueIsSymbol(value)) {
            number = floatOf(0x7ff8000000000000n);
            break matched;
          }
          number = parseInt(utf8BytesSlice(jsValueToUtf8(value)), 0) ?? floatOf(0x7ff8000000000000n);
          break matched;
        case ch("f"):
          if (jsValueIsSymbol(value)) {
            number = floatOf(0x7ff8000000000000n);
            break matched;
          }
          number = parseFloat(utf8BytesSlice(jsValueToUtf8(value)));
          break matched;
      }
      writeInspected(value, title);
      return;
    }
    writeInspected(value, title);
    return;
  }
  writeInspected(JSValue.jsNumber(number), title);
}

/** Length of the `a.b.c` path or array index at the start of `text`. */
function propertyPathLen(text: Bytes): usize {
  if (!isIdentifierStart(charAndSize(text, 0)[0])) {
    let at = 0;
    for (const item of text) {
      if (!isAsciiDigit(item)) break;
      at++;
    }
    const isAll = endOfRun(text, at, isIdentifierContinue) === at;
    if (isAll) return at;
    return 0;
  }
  let end: usize = endOfRun(text, 0, isIdentifierContinue);
  for (;;) {
    if (!(end < text.length && text[end] === ch("."))) break;
    const next = endOfRun(text, end + 1, isIdentifierContinue);
    if (next === end + 1) break;
    end = next;
  }
  return end;
}

function getPropertyPath(object: JSValue, path: Bytes): JSValue | null {
  let jsValue = object;
  const iterator = split(path, letters("."));
  for (let key = iterator.iteratorNext(); key !== null; key = iterator.iteratorNext()) {
    if (key.length === 0 || jsValue.isUndefinedOrNull()) return null;
    jsValue = jsValueGetIfPropertyExistsFromPath(jsValue, createUtf8ForJs(key));
    if (jsValue.isEmpty()) return null;
  }
  return jsValue;
}

export function formatLabel(label: Bytes, functionArgs: Lasting<JSValue[]>, testIdx: usize): Bytes {
  const objectRow = functionArgs.length > 0 && jsValueIsObject(functionArgs[0]) ? functionArgs[0] : null;
  let args = functionArgs;
  const title = pinned(new Buf(label.length));
  let rest = label;
  while (rest.length > 0) {
    const char = rest[0];
    const after = rest.subarray(1);
    rest = after;
    if (char === ch("%") && after.length > 0 && after[0] === ch("%")) {
      title.push(ch("%"));
    } else if (
      (char === ch("%") && after.length > 0 && after[0] === ch("#")) ||
      (char === ch("$") && after.length > 0 && after[0] === ch("#") && objectRow !== null)
    ) {
      title.addDigits(testIdx);
    } else if (char === ch("%") && after.length > 0 && after[0] === ch("$")) {
      title.addDigits(testIdx + 1);
    } else if (
      char === ch("%") &&
      after.length > 0 &&
      (after[0] === ch("s") ||
        after[0] === ch("d") ||
        after[0] === ch("i") ||
        after[0] === ch("f") ||
        after[0] === ch("j") ||
        after[0] === ch("o") ||
        after[0] === ch("O") ||
        after[0] === ch("p") ||
        after[0] === ch("c"))
    ) {
      const specifier = after[0];
      const left = args;
      if (left.length > 0) args = subarray(left, 1);
      if (left.length === 0) {
        title.push(ch("%"));
        continue;
      }
      const arg = left[0];
      writePlaceholder(specifier, arg, title);
    } else {
      if (char === ch("$") && after.length > 0 && objectRow !== null) {
        const at = propertyPathLen(after);
        const path = after.subarray(0, at);
        const afterPath = after.subarray(at);
        rest = afterPath;
        const value = getPropertyPath(objectRow, path);
        if (value !== null && jsValueIsString(value)) {
          // https://github.com/jestjs/jest/issues/7689
          writeToString(value, title);
        } else if (value !== null) {
          writeInspected(value, title);
        } else {
          title.push(ch("$"));
          title.add(path);
        }
        continue;
      }
      title.push(char);
      continue;
    }
    rest = after.subarray(1);
  }
  return title.bytes();
}

/** `String(value)` */
function writeAsString(value: JSValue, title: Pinned<Buf>): void {
  if (!jsValueIsSymbol(value)) {
    writeToString(value, title);
    return;
  }
  title.addShort(0x286c6f626d7953n, 7);
  title.add(utf8BytesSlice(jsValueGetDescription(value).toUtf82()));
  title.push(ch(")"));
}

/** Vitest's `format([placeholder, value], { truncate })` */
function writeVitestPlaceholder(specifier: u8, value: JSValue, title: Pinned<Buf>): void {
  const isObject2 = jsValueIsObject(value) && !jsValueIsCallable(value);
  const asString = (value: JSValue): Pinned<Buf> => {
    const text = pinned(new Buf());
    writeAsString(value, text);
    return text;
  };
  let number: number;
  matched: {
    switch (specifier) {
      case ch("%"):
        // `formatTitle` passes an item for `%%` too, and `format` appends the unused argument.
        title.addShort(0x2025n, 2);
        if (isObject2) {
          jestPrettyFormatInspect(value, title);
          return;
        }
        writeAsString(value, title);
        return;
      case ch("c"):
        return;
      case ch("o"):
      case ch("O"):
        jestPrettyFormatInspect(value, title);
        return;
      case ch("s"):
        if (jsValueIsBigInt(value)) break;
        if (value.isNumber() && jsValueAsNumber(value) === 0 && numberIsSignNegative(+jsValueAsNumber(value))) {
          title.addShort(0x302dn, 2);
          return;
        }
        if (isObject2) {
          if (writeNameOfMatcher(value, title)) return;
          const toString = member(value, "toString");
          const ofObject = member(jsValueGetPrototype(jsValueCreateEmptyObject(0)), "toString");
          if (!jsValueIsCallable(toString) || toString.eq2(ofObject)) {
            jestPrettyFormatInspect(value, title);
            return;
          }
          writeToString(toString.withCall(value, []), title);
          return;
        }
        writeAsString(value, title);
        return;
      case ch("d"):
        if (jsValueIsBigInt(value)) break;
        if (jsValueIsSymbol(value)) {
          number = floatOf(0x7ff8000000000000n);
          break matched;
        }
        number = toNumber(value);
        break matched;
      case ch("i"):
        if (jsValueIsBigInt(value)) break;
        number = parseInt(asString(value).bytes(), 0) ?? floatOf(0x7ff8000000000000n);
        break matched;
      case ch("j"): {
        const value2 = matcherAsObject(value) ?? value;
        const json = caught(() => value2.jsonStringifyFast(), ThrownJsError);
        if (!(json instanceof ThrownJsError)) {
          if (json.isEmpty()) {
            title.addText("undefined");
            return;
          }
        }
        if (!(json instanceof ThrownJsError)) {
          title.add(utf8BytesSlice(json.toUtf8()));
          return;
        }
        if (!(json instanceof ThrownJsError && json.error === JsError.Thrown)) {
          if (!(json instanceof ThrownJsError)) unreachable();
          const err = json.error;
          throw new ThrownJsError(err);
        }
        const thrown = jsGlobalObjectTakeException(JsError.Thrown);
        const error = jsValueToError(thrown);
        if (error !== null) {
          const message = jsValueGet2(error, "message");
          if (message !== null && contains(utf8BytesSlice(jsValueToUtf8(message)), letters("cyclic structures"))) {
            title.addText("[Circular]");
            return;
          }
        }
        throw new ThrownJsError(jsGlobalObjectThrowValue(thrown));
      }
      default:
        number = parseFloat(asString(value).bytes());
        break matched;
    }
    writeToString(value, title);
    title.push(ch("n"));
    return;
  }
  writeNumber(title, number);
}

/** Vitest's `objectAttr(source, path, defaultValue)` */
function getVitestAttribute(source: JSValue, path: Bytes, defaultValue: JSValue): JSValue {
  let result = source;
  let rest: Bytes | null = path;
  for (;;) {
    const path: Bytes | null = rest;
    if (path === null) break;
    const dot = indexOfCharUsize(path, ch("."));
    let key: Bytes;
    if (dot !== null) {
      key = path.subarray(0, dot);
      rest = path.subarray(dot + 1);
    } else {
      key = path;
      rest = null;
    }
    // `new Object(result)[key]`
    const holder = result.isNull() ? jsValueCreateEmptyObject(0) : result;
    result = memberByValue(holder, createUtf8ForJs(key));
    if (result.isUndefined()) return defaultValue;
  }
  return result;
}

/** Vitest's `formatAttribute(text)` */
function writeVitestAttributes(text: Bytes, items: Lasting<JSValue[]>, isObjectItem: boolean, title: Pinned<Buf>): void {
  // `[$\p{ID_Continue}.]`
  const isOfKey = (c: i32): boolean => c === 46 || isIdentifierContinue(c);
  let rest = text;
  for (;;) {
    const dollar = indexOfCharUsize(rest, ch("$"));
    if (dollar === null) break;
    const end = endOfRun(rest, dollar + 1, isOfKey);
    const key = rest.subarray(dollar + 1, end);
    const isArrayKey = key.every(x => isAsciiDigit(x));
    if (key.length === 0 || (!isObjectItem && !isArrayKey)) {
      title.add(rest.subarray(0, end));
      rest = rest.subarray(end);
      continue;
    }
    title.add(rest.subarray(0, dollar));
    rest = rest.subarray(end);
    // `items["01"]` isn't an array index in JS.
    const isIndex = isArrayKey && (key.length === 1 || key[0] !== ch("0"));
    const index = parseDecimal<usize>(key, usizeTryFromTryFrom, usizeTryFromWide);
    const arrayElement = index !== null && isIndex ? (index < items.length ? items[index] : JSVALUE_UNDEFINED) : JSVALUE_UNDEFINED;
    const jsValue = isObjectItem ? getVitestAttribute(items[0], key, arrayElement) : arrayElement;
    if (jsValueIsStringLiteral(jsValue)) writeTruncated(jsValue, title);
    else jestPrettyFormatInspect(jsValue, title);
  }
  title.add(rest);
}

export function formatVitestName(name: JSValue): Buf {
  const text = pinned(new Buf());
  if (!jsValueIsCallable(name)) {
    writeAsString(name, text);
    return text.moved();
  }
  const name2 = member(name, "name");
  if (jsValueToBoolean(name2)) writeToString(name2, text);
  else text.addText("<anonymous>");
  return text.moved();
}

export function formatVitestTitle(template: Bytes, items: Lasting<JSValue[]>, index: usize): Buf {
  "use cold";
  let template2: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Borrowed, value: template } as Cow<Bytes, Pinned<Buf>>;
  if (contains(cowDeref_U8s(template2), letters("%#")) || contains(cowDeref_U8s(template2), letters("%$"))) {
    const text = pinned(replaceOwned(cowDeref_U8s(template2), letters("%%"), ESCAPED));
    const text2 = pinned(replaceOwned(text.bytes(), letters("%#"), bytesOf(String(index))));
    const text3 = pinned(replaceOwned(text2.bytes(), letters("%$"), bytesOf(String(index + 1))));
    template2 = { kind: CowKind.Owned, value: replaceOwned(text3.bytes(), ESCAPED, letters("%%")) } as Cow<Bytes, Pinned<Buf>>;
  }
  const count = immutableCountChar(cowDeref_U8s(template2), ch("%"));
  // As in Vitest, the n-th `%f` gets the n-th item's `-0` sign, even if another placeholder consumes that item.
  const isNegativeZero = (item: JSValue): boolean =>
    item.isNumber() && jsValueAsNumber(item) === 0 && numberIsSignNegative(+jsValueAsNumber(item));
  if (items.some(x => isNegativeZero(x)) && contains(cowDeref_U8s(template2), letters("%f"))) {
    const signed = pinned(new Buf(cowDeref_U8s(template2).length + items.length));
    let rest = cowDeref_U8s(template2);
    let occurrence: usize = 0;
    for (;;) {
      const i = indexOf(rest, letters("%f"));
      if (i === null) break;
      signed.add(rest.subarray(0, i));
      if (occurrence < items.length && isNegativeZero(items[occurrence])) signed.push(ch("-"));
      signed.addShort(0x6625n, 2);
      occurrence++;
      rest = rest.subarray(i + 2);
    }
    signed.add(rest);
    template2 = { kind: CowKind.Owned, value: signed } as Cow<Bytes, Pinned<Buf>>;
  }
  const isObjectItem = items.length > 0 && isObjectButNoArray(items[0]);
  const title = pinned(new Buf(cowDeref_U8s(template2).length));
  let taken: usize = 0;
  let rest = cowDeref_U8s(template2);
  let searched: usize = 0;
  for (;;) {
    const index = indexOfCharUsize(rest.subarray(searched), ch("%"));
    if (index === null) break;
    const percent = index + searched;
    const at = percent + 1;
    if (!(
      at < rest.length &&
      (rest[at] === 115 ||
        rest[at] === 100 ||
        rest[at] === 106 ||
        rest[at] === 105 ||
        rest[at] === 102 ||
        rest[at] === 111 ||
        rest[at] === 79 ||
        rest[at] === 99 ||
        rest[at] === 37)
    )) {
      searched = percent + 1;
      continue;
    }
    const specifier = rest[at];
    writeVitestAttributes(rest.subarray(0, percent), items, isObjectItem, title);
    if (taken < count) {
      const item = taken < items.length ? items[taken] : JSVALUE_UNDEFINED;
      taken++;
      writeVitestPlaceholder(specifier, item, title);
    } else {
      title.add(rest.subarray(percent, percent + 2));
    }
    rest = rest.subarray(percent + 2);
    searched = 0;
  }
  writeVitestAttributes(rest, items, isObjectItem, title);
  return title.moved();
}

const ESCAPED: Bytes = bytesOf("__vitest_escaped_%__");

export function captureTestLineNumber(): u32 {
  "use inline";
  const runner = JestRunner();
  if (runner !== null) {
    if (runner.reportsToJunit) return JSC__JSGlobalObject__getCallerLineNumber();
  }
  return 0;
}
