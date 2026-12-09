"use on demand";
import type { Any, JSObject } from "../../../../bun/rust/script.ts";
import { NOTHING, cut } from "../../../rust/bytes.ts";
import { handleSignal } from "../../../rust/calls.ts";
import { Ref, failureOf } from "../../../rust/core.ts";
import { formatted, tinted, usizeOfFloat } from "../../../rust/formatting.ts";
import { i32OfFloat } from "../../../rust/integers.ts";
import {
  callInternal,
  functionOf,
  isEmpty,
  isTrue,
  item,
  itemsOf,
  laterForAll,
  numberOf,
  setException,
  takeException,
} from "../../../rust/script.ts";
import { enterScript, leaveScript } from "../../../rust/sockets.ts";
import {
  collectAll,
  drainJobs,
  forgetModules,
  hasWork,
  isLoopAlive,
  loadMain,
  printError,
  reportRejections,
  setInPreload,
  setMain,
  tickImmediates,
  tickLoop,
  turnLoop,
  waitForEvents,
  wakeLoop,
} from "../../../rust/testing.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { latin1, letters, subarray } from "dough";
import { BasicBlockRange, IS_WORKER, jsValueToError, virtualMachineGet, virtualMachineOutlivesErrors } from "../../ahead.ts";
import { SetOnDrop, ThrownJsError } from "../../bun-core/global.ts";
import { CoreString, STRING_OR_VIEW_EMPTY, utf8BytesSlice } from "../../bun-core/string/index.ts";
import { type Ordinal, type Write, ordinalFromOneBased } from "../../bun-core/util.ts";
import { LinearFifo } from "../../collections/index.ts";
import { OfMaybeVoids } from "../../common/manuals.ts";
import { DeferredTaskQueue } from "../../event-loop/deferred-task-queue.ts";
import { ErrorDisplayLevel, type JscFormatter } from "../../jsc/console-object.ts";
import { ErrorKind, ThrownJscErrorError, viaError } from "../../jsc/error.ts";
import { ThrownTopLevelWaitError, TopLevelWaitError } from "../../jsc/event-loop.ts";
import type { JsException } from "../../jsc/index.ts";
import type { ImplementationVisibility, Intrinsic } from "../../jsc/jsfunction.ts";
import { ToIsHandlingUncaughtExceptionOfVirtualMachine, VirtualMachine, isBunTest } from "../../jsc/virtual-machine.ts";
import { ZigStackFrame } from "../../jsc/zig-stack-frame.ts";
import { ZigStackFramePosition } from "../../jsc/zig-stack-frame-position.ts";
import { exit } from "../core.ts";
import { flush } from "../core/output.ts";
import type { EncodedSlice } from "../core/string.ts";
import { followDirectory } from "../entry.ts";
import type { CallFrame } from "../jsc/call-frame.ts";
import { willRunPreloads } from "../jsc/compiled-program.ts";
import { JSVALUE_ZERO, type JSValue, jsValueAny, jsValueOf } from "../jsc/js-value.ts";
import { clear } from "../jsc/process-auto-killer.ts";
import { callCheckSlow_UnitFn } from "../jsc/top-exception-scope.ts";
import { ZigException } from "../jsc/zig-exception.ts";
import { ZigStackTrace } from "../jsc/zig-stack-trace.ts";
import { encodedSliceGiven, i32Taken, optionTaken2, modelOutsideStringGiven, stringTaken, u8Taken, unitTaken } from "../outside.ts";
import { Loop } from "../uws-sys/loop-.ts";
import { GenericPath } from "../../paths/path.ts";
import { newJsCell } from "../../ptr/index.ts";
import type { CodeCoverageGenerator } from "../../sourcemap-jsc/code-coverage.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";

/** What it throws leaves the script that calls it. */
export function callable(each: (a: JSValue, b: JSValue) => void): Any {
  const each2: ((a: JSValue, b: JSValue) => void) | null = each;
  return functionOf(given => {
    failureOf(() => each2!(jsValueOf(given[0]), jsValueOf(given[1])), ThrownJsError);
    return undefined;
  });
}

function described(error: Any): ZigException {
  const text = (of: Any, i: u32): CoreString => CoreString.from(stringTaken(item(of, i)));
  const place = (of: Any, i: u32): Ordinal => ordinalFromOneBased(i32Taken(item(of, i)));
  const frame = (it: Any): Pinned<ZigStackFrame> =>
    new ZigStackFrame(
      /* functionName */ text(it, 3),
      /* sourceUrl */ text(it, 0),
      new ZigStackFramePosition(place(it, 1), place(it, 2), -1),
      /* codeType */ u8Taken(item(it, 4)),
      /* isAsync */ false,
      /* remapped */ true,
    );
  const all = itemsOf(item(error, 2));
  const vec = pinned(new Vec<Pinned<ZigStackFrame>>());
  vec.reserve(all.length);
  for (const item2 of all) vec.push(frame(item2));
  const stack = ZigStackTrace.fromFrames(vec.all());
  return new ZigException(/* name */ text(error, 0), /* message */ text(error, 1), stack, /* browserUrl */ STRING_OR_VIEW_EMPTY());
}

export function virtualMachineAutoTick(self: VirtualMachine): void {
  turnLoop(false);
}

export function virtualMachineAutoTickActive(self: VirtualMachine): void {
  turnLoop(false);
}

export function virtualMachineHasWorkLeft(self: VirtualMachine): boolean {
  return hasWork();
}

export function virtualMachineIsEventLoopAlive(self: VirtualMachine): boolean {
  "use inline";
  return (self.unhandledErrorCounter === 0 || !virtualMachineOutlivesErrors(self)) && isLoopAlive();
}

export function virtualMachineGarbageCollect(self: VirtualMachine, given: boolean): usize {
  return collectAll();
}

export function virtualMachineRunErrorHandler(self: VirtualMachine, error: JSValue, given: Pinned<Vec<JsException>> | null): void {
  flush();
  const error2 = callInternal("thrownIn", [jsValueAny(error)]);
  const record: ((a: Pinned<ZigException>) => void) | null = self.onPrintErrorZigException;
  if (record !== null) {
    const hear = functionOf(all => {
      record(pinned(described(all[0])));
      return undefined;
    });
    callInternal("tellOfErrors", [error2, hear]);
  }
  printError(error2);
}

export function virtualMachinePrintErrorLikeObjectToConsole(self: VirtualMachine, error: JSValue): void {
  "use inline";
  flush();
  printError(jsValueAny(error));
}

export function virtualMachinePrintExternallyRemappedZigException(
  self: VirtualMachine,
  it: Pinned<ZigException>,
  given: Pinned<JscFormatter> | null,
  to: Write,
  given2: boolean,
  hasColors: boolean,
): void {
  const isOfBrowser = !it.browserUrl.isEmpty();
  VirtualMachine.printErrorNameAndMessage(it.name, it.message, isOfBrowser, null, to, hasColors, ErrorDisplayLevel.Full);
  VirtualMachine.printStackTrace(to, it.stack, hasColors);
  if (!isOfBrowser) return;
  const dim = tinted(hasColors, c => c.d);
  const magenta = tinted(hasColors, c => c.magenta);
  const reset = tinted(hasColors, c => c.r);
  viaError(() => to.writeFmt(`    ${dim}from ${reset}browser tab ${magenta}${formatted(f => it.browserUrl.fmt2(f))}${reset}\n`));
}

export function virtualMachineOnExit(self: VirtualMachine): void {
  "use inline";
  callInternal("writeProfiles", []);
  if (self.exitHandler.exitCode === 0) self.exitHandler.exitCode = u8Taken(callInternal("codeSoFar", []));
  if (!self.exitHandler.skipExitListeners)
    self.exitHandler.exitCode = u8Taken(callInternal("dispatchOnExit", [self.exitHandler.exitCode, isBunTest[0]]));
  callInternal("unloadAddons", [self.exitHandler.requested]);
}

export function virtualMachineGlobalExit(self: VirtualMachine): never {
  "use inline";
  exit(self.exitHandler.exitCode);
}

export function virtualMachineEndPreloads(self: VirtualMachine): boolean {
  "use inline";
  self.isInPreload = false;
  setInPreload(false);
  const old = self.preloadsKeptForReload;
  self.preloadsKeptForReload = false;
  return old;
}

/** It comes between `setMain` and the preloads. */
export function virtualMachineEnsureDebugger(self: VirtualMachine, waits: boolean): void {
  const debugger_ = self.debugger_;
  if (debugger_ !== null && waits) {
    debugger_.mustBlockUntilConnected = true;
    callInternal("awaitDebugger", []);
    debugger_.mustBlockUntilConnected = false;
  }
  const main = self.getMain();
  if (main !== null && self.transpiler.options.rewriteJestForTests) setMain(main);
}

export function virtualMachineWorkerRef(self: VirtualMachine): true | null {
  "use inline";
  const localkey = IS_WORKER();
  return localkey.value ? true : null;
}

export function virtualMachineLoadMain(self: VirtualMachine): JSObject {
  const promise = optionTaken2(loadMain(self.getMain() ?? NOTHING));
  self.setPendingInternalPromise(promise);
  if (promise === null) throw new ThrownJscErrorError({ kind: ErrorKind.JSError });
  return promise;
}

export function virtualMachineLoadMainAfterPreloads(self: VirtualMachine): JSObject {
  return virtualMachineLoadMain(self);
}

export function virtualMachineEnterModuleGraphForTestIsolation(self: VirtualMachine): void {
  const isVitest = self.transpiler.options.vitestGlobals;
  const given = self.testIsolationEnabled as Any;
  const given2 = self.testIsolationState.sharesGlobal as Any;
  const given3 = isVitest as Any;
  callCheckSlow_UnitFn(() => {
    unitTaken(callInternal("enterTestFile", [given, given2, given3]));
  });
}

export function virtualMachineSwapGlobalForTestIsolation(virtualMachineVirtualMachine: VirtualMachine): void {
  const cwd = virtualMachineVirtualMachine.testIsolationState.savedCwd;
  virtualMachineVirtualMachine.testIsolationState.savedCwd = null;
  if (cwd !== null) {
    let result: true | ThrownSysErrorError;
    try {
      const self = pinned(GenericPath.fromU8(cwd));
      virtualMachineVirtualMachine.setProcessCwd(self.asSlice());
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      result = e;
    }
  }
  callInternal("closeWhatTestFileOpened", []);
  followDirectory();
  virtualMachineVirtualMachine.autoKiller.kill();
  clear(virtualMachineVirtualMachine.autoKiller);
  callInternal("leaveTestFile", []);
  virtualMachineVirtualMachine.macros.clear();
  const value = pinned(new Vec<() => void>());
  const slot = virtualMachineVirtualMachine.testIsolationState.atRetirement;
  const old = pinned(slot.moved());
  slot.become(value);
  for (const release of old.all()) release();
  virtualMachineVirtualMachine.testIsolationGeneration = (virtualMachineVirtualMachine.testIsolationGeneration + 1) >>> 0;
  virtualMachineVirtualMachine.setPendingInternalPromise(null);
  virtualMachineVirtualMachine.setMain(null);
  virtualMachineVirtualMachine.unhandledErrorCounter = 0;
}

export function virtualMachineFailsTest(self: VirtualMachine, error: JSValue, handler: string, more: Any): void {
  if (self.isRunningVitestEntry && !self.isHandlingUncaughtException) {
    self.isHandlingUncaughtException = true;
    using handling = pinned(new SetOnDrop(new ToIsHandlingUncaughtExceptionOfVirtualMachine(self), false));
    if (u8Taken(callInternal(handler, [jsValueAny(jsValueToError(error) ?? error), more])) > 0) return;
  }
  self.unhandledErrorCounter += 1;
  self.onUnhandledRejection(self, error);
}

export function JSC__VM__enableControlFlowProfiler(): void {
  callInternal("enableCoverage", []);
}

export function CodeCoverage__withBlocksAndFunctions(id: i32, generator: unknown): boolean {
  const generator2 = (generator as CodeCoverageGenerator | null)!;
  const all = itemsOf(callInternal("blocksAndFunctions", [id]));
  const vec = pinned(new Vec<number>());
  vec.reserve(all.length);
  for (const item of all) vec.push(numberOf(item));
  const blocks = vec.length > 0 ? usizeOfFloat(vec.room[0]) : 0;
  if (blocks > 0) {
    const count = Math.trunc((vec.length - 1) / 3);
    for (let i = 0; i < count; i++) {
      const from = 1 + i * 3;
      const to = from + 3;
      const it = subarray(vec.room, from, to);
      const range: BasicBlockRange = new BasicBlockRange(
        /* startOffset */ i32OfFloat(it[0]),
        /* endOffset */ i32OfFloat(it[1]),
        /* hasExecuted */ it[2] > 0,
        /* executionCount */ usizeOfFloat(it[2]),
      );
      if (i < blocks) generator2.blocks.push(range);
      else generator2.functionBlocks.push(range);
    }
    generator2.loads++;
  }
  return true;
}

export function JSC__JSGlobalObject__reload(): void {
  forgetModules();
}

export function JSC__VM__drainMicrotasks(): void {
  drainJobs();
}

export function Bun__installWatchModeSignalHandler(signal: i32): void {
  "use inline";
  handleSignal(signal, signal2 => {
    if (!isTrue(callInternal("emitSignal", [signal2]))) exit(0);
  });
}

export function Bun__onSignalForJS(signal: i32): boolean {
  "use inline";
  return isTrue(callInternal("emitSignal", [signal]));
}

export function Bun__Process__resetArgv(): void {
  callInternal("Bun__Process__resetArgv", []);
}

export function JSMock__clearAllMocks(): void {
  callInternal("JSMock__clearAllMocks", []);
}

export function JSMock__clearPendingVitestPatches(): void {
  callInternal("JSMock__clearPendingVitestPatches", []);
}

export function JSMock__didBeginTestFile(): void {
  callInternal("JSMock__didBeginTestFile", []);
}

export function JSMock__didFinishTestFile(): void {
  callInternal("JSMock__didFinishTestFile", []);
}

export function JSMock__forgetPendingModulePatches(): void {
  callInternal("JSMock__forgetPendingModulePatches", []);
}

export function JSMock__resetAllMocks(): void {
  callInternal("JSMock__resetAllMocks", []);
}

export function JSMock__restoreAllMocks(): void {
  callInternal("JSMock__restoreAllMocks", []);
}

export function JSMockWillRunTest(): void {
  callInternal("JSMock__willRunTest", []);
}

export function ViUtils__forgetDynamicImports(): void {
  callInternal("ViUtils__forgetDynamicImports", []);
}

export function ViUtils__stubWhatPreloadStubbed(): void {
  callInternal("ViUtils__stubWhatPreloadStubbed", []);
}

export function ViUtils__unstubAllEnvs(): void {
  callInternal("ViUtils__unstubAllEnvs", []);
}

export function ViUtils__unstubAllGlobals(): void {
  callInternal("ViUtils__unstubAllGlobals", []);
}

export function JSMock__hasModulesToEvict(): boolean {
  return isTrue(callInternal("JSMock__hasModulesToEvict", []));
}

export function JSMock__hasPendingModulePatches(): boolean {
  return isTrue(callInternal("JSMock__hasPendingModulePatches", []));
}

export function JSMock__jsClearAllMocks(given: true | null, given2: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  return jsValueOf(latin1(cut(letters("JSMock__jsClearAllMocks"), "JSMock__".length, 23)));
}

export function JSMock__jsMockFn(given: true | null, given2: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  return jsValueOf(latin1(cut(letters("JSMock__jsMockFn"), "JSMock__".length, 16)));
}

export function JSMock__jsModuleMock(given: true | null, given2: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  return jsValueOf(latin1(cut(letters("JSMock__jsModuleMock"), "JSMock__".length, 20)));
}

export function JSMock__jsNow(given: true | null, given2: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  return jsValueOf(latin1(cut(letters("JSMock__jsNow"), "JSMock__".length, 13)));
}

export function JSMock__jsResetAllMocks(given: true | null, given2: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  return jsValueOf(latin1(cut(letters("JSMock__jsResetAllMocks"), "JSMock__".length, 23)));
}

export function JSMock__jsRestoreAllMocks(given: true | null, given2: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  return jsValueOf(latin1(cut(letters("JSMock__jsRestoreAllMocks"), "JSMock__".length, 25)));
}

export function JSMock__jsSetSystemTime(given: true | null, given2: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  return jsValueOf(latin1(cut(letters("JSMock__jsSetSystemTime"), "JSMock__".length, 23)));
}

export function JSMock__jsSpyOn(given: true | null, given2: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  return jsValueOf(latin1(cut(letters("JSMock__jsSpyOn"), "JSMock__".length, 15)));
}

function testRunnerNameOf(host: (a: true | null, b: Gc<Ref<CallFrame>> | null) => JSValue): Any {
  return jsValueAny(host(true, null));
}

export function JSFunction__createFromZig(
  name: CoreString,
  host: (a: true | null, b: Gc<Ref<CallFrame>> | null) => JSValue,
  length: u32,
  given: ImplementationVisibility,
  given2: Intrinsic,
  given3: ((a: true | null, b: Gc<Ref<CallFrame>> | null) => JSValue) | null,
): JSValue {
  "use inline";
  return jsValueOf(callInternal("hostFunction", [testRunnerNameOf(host), modelOutsideStringGiven(name), length]));
}

export function Bun__JSWrappingFunction__create(
  name: CoreString,
  host: (a: true | null, b: Gc<Ref<CallFrame>> | null) => JSValue,
  wrapped: JSValue,
): JSValue {
  "use inline";
  return jsValueOf(callInternal("wrapping", [testRunnerNameOf(host), modelOutsideStringGiven(name), jsValueAny(wrapped)]));
}

export function ExpectDeferred__takeThrown(): JSValue {
  "use inline";
  const thrown = takeException();
  if (isEmpty(thrown) || isTrue(callInternal("isDeferred", [thrown]))) return jsValueOf(thrown);
  setException(thrown);
  return JSVALUE_ZERO;
}

export function JSC__JSGlobalObject__handleRejectedPromises(): void {
  reportRejections();
}

export function JSModuleLoader__import(name: CoreString): JSObject | null {
  "use inline";
  setInPreload(true);
  return optionTaken2(callInternal("importEntry", [modelOutsideStringGiven(name), true]));
}

export function JSC__JSModuleLoader__resolveAndLoadAndEvaluateModule(name: CoreString): JSObject | null {
  setMain(utf8BytesSlice(name.toUtf8()));
  const promise = callInternal("importEntry", [modelOutsideStringGiven(name), false]);
  callInternal("JSC__JSPromise__setHandled", [promise]);
  return optionTaken2(promise);
}

export function JSC__JSModuleLoader__loadAndEvaluateModule(name: CoreString): JSObject | null {
  "use inline";
  willRunPreloads();
  return optionTaken2(callInternal("BakeLoadModuleByKey", [modelOutsideStringGiven(name)]));
}

export function JSC__JSGlobalObject__deleteModuleRegistryEntry(name: EncodedSlice): void {
  callInternal("forgetModule", [encodedSliceGiven(name)]);
}

export function Bun__evictUnfinishedModules(): CoreString {
  return stringTaken(callInternal("Bun__evictUnfinishedModules", []));
}

export function JSMock__replaceModuleOfTestFile(path: CoreString): void {
  callInternal("JSMock__replaceModuleOfTestFile", [modelOutsideStringGiven(path)]);
}

export function Process__dispatchOnBeforeExit(given: u8): void {
  "use inline";
  callInternal("dispatchOnBeforeExit", [virtualMachineGet().isWatcherEnabled()]);
}

export class EventLoop {
  constructor(
    readonly deferredTasks: Inline<Pinned<DeferredTaskQueue>>,
    readonly tasks: Inline<Pinned<LinearFifo<() => void, Lasting<((() => void) | null)[]>, typeof OfMaybeVoids>>>,
  ) {}

  become(other: EventLoop): void {
    this.deferredTasks.become(other.deferredTasks);
    this.tasks.become(other.tasks);
  }

  tick(): void {
    tickLoop();
  }

  autoTick(): void {
    turnLoop(false);
  }

  autoTickActive(): void {
    turnLoop(false);
  }

  autoTickAsleep(): void {
    turnLoop(true);
  }

  tickPossiblyForever(): void {
    "use inline";
    waitForEvents();
    tickLoop();
  }

  tickImmediateTasks(): void {
    tickImmediates();
  }

  wakeup(): void {
    wakeLoop();
  }

  usocketsLoop(): Pinned<Loop> {
    return Loop.get();
  }

  drainMicrotasksWithGlobal(): void {
    drainJobs();
  }

  waitAtTopLevel(isDone: () => boolean): void {
    "use inline";
    while (!isDone()) {
      this.tick();
      if (isDone()) break;
      if (!hasWork()) throw new ThrownTopLevelWaitError(TopLevelWaitError.NothingLeft);
      this.autoTickAsleep();
    }
  }

  static new(given: VirtualMachine): EventLoop {
    return new EventLoop(
      DeferredTaskQueue.default().moved(),
      newJsCell<Pinned<LinearFifo<() => void, Lasting<((() => void) | null)[]>, typeof OfMaybeVoids>>>(
        LinearFifo.init2<() => void, typeof OfMaybeVoids, (() => void) | null>(OfMaybeVoids),
      ).moved(),
    );
  }

  enqueueTask(task: () => void): void {
    laterForAll(task);
  }

  drainMicrotasks(): void {
    "use inline";
    if (isBunTest[0]) {
      drainJobs();
      return;
    }
    this.maybeDrainMicrotasks();
  }

  enter(): void {
    enterScript();
  }

  exit(): void {
    leaveScript(true);
  }

  exitWithoutCheckpoint(): void {
    leaveScript(false);
  }

  maybeDrainMicrotasks(): void {
    "use inline";
    this.enter();
    this.exit();
  }
}
