"use on demand";
import { type Bytes, bytesOf } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, unreachable } from "../../../rust/core.ts";
import { u32OfFloat } from "../../../rust/formatting.ts";
import { Ptr } from "../../../rust/pointers.ts";
import { callInternal } from "../../../rust/script.ts";
import { i64 } from "dough";
import { JestRunner } from "../../ahead.ts";
import { JsError, ThrownJsError } from "../../bun-core/global.ts";
import { CoreString } from "../../bun-core/string/index.ts";
import { TIMESPEC_EPOCH, Timespec, TimespecMockMode } from "../../bun-core/util.ts";
import {
  callbackGetCached,
  callbackSetCached,
  jsViWaitFromJs,
  jsViWaitPromiseGetCached,
  jsViWaitPromiseSetCached,
  lastErrorGetCached,
  lastErrorSetCached,
  timeoutErrorGetCached,
  timeoutErrorSetCached,
} from "../../codegen/generated-bindgen-bun-runtime.ts";
import { EventLoopTimer, Tag } from "../../event-loop/event-loop-timer.ts";
import { Status, keepAliveRef, keepAliveUnref } from "../../io/keep-alive.ts";
import { intoJsWrapper, jsScopeJsThread, jsWrapperToJs } from "../../jsc/bindgen.ts";
import type { WrapperGuard } from "../../jsc/index.ts";
import { type JsThread, jsGlobalObjectJsThreadOfCaller } from "../../jsc/job.ts";
import { CreateJSFunctionOptions, jsFunctionCreate } from "../../jsc/jsfunction.ts";
import {
  jsGlobalObjectCreateErrorInstance,
  jsGlobalObjectHasPendingTerminationException,
  jsGlobalObjectTakeException,
  jsGlobalObjectThrowInvalidArgumentTypeValue,
  jsGlobalObjectThrowInvalidArgumentTypeValueOneOf,
  jsGlobalObjectThrowValue,
} from "../../jsc/jsglobal-object.ts";
import { jsPromiseCreate, jsPromiseReject, jsPromiseResolve, jsPromiseToJs } from "../../jsc/jspromise.ts";
import {
  jsValueGet2,
  jsValueIsCallable,
  jsValueIsObject,
  jsValuePut,
  jsValueToBoolean,
  jsValueToError,
  jsValueToNumber,
  jsValueWithAsyncContextIfNeeded,
} from "../../jsc/jsvalue.ts";
import type { AbortCause } from "../../jsc/script-execution-context.ts";
import { Strong } from "../../jsc/strong.ts";
import type { VirtualMachine } from "../../jsc/virtual-machine.ts";
import {
  Bun__Bindgen__ViWait__create,
  Bun__ViWait__onFulfilled,
  Bun__ViWait__onRejected,
  Bun__ViWait__waitFor,
  Bun__ViWait__waitUntil,
} from "../../model/jsc/bindgen/made.ts";
import type { CallFrame } from "../../model/jsc/call-frame.ts";
import { JSVALUE_UNDEFINED, JSValue, ThrownJSValue } from "../../model/jsc/js-value.ts";
import { AbortHandle } from "../../model/jsc/script-execution-context.ts";
import { callCheckSlow_UnitFn } from "../../model/jsc/top-exception-scope.ts";
import { virtualMachineGet, virtualMachineTimerInsert } from "../../model/jsc/virtual-machine.ts";
import { unitTaken } from "../../model/outside.ts";
import { advanceByMs } from "../../model/runtime/test-runner/timers/fake-timers.ts";
import { runtimeState } from "../jsc-hooks.ts";
import type { RunningEntry } from "./expect-deferred.ts";
import { StopKind, ThrownFakeTimersStop } from "./timers/fake-timers.ts";

class ToKeepAliveOfViWait extends Ptr<Status> {
  constructor(private readonly it: ViWait) {
    super();
  }

  get(): Status {
    return this.it.keepAlive;
  }

  set(x: Status): void {
    this.it.keepAlive = x;
  }
}

const enum Kind {
  For,
  Until,
  /** `expect.poll()`. Like `For`, but on timeout the last error gets the timeout error as its `cause`. */
  Poll,
}

function kindTimeoutMessage(self: Kind): string {
  "use inline";
  switch (self) {
    case Kind.For:
      return "Timed out in waitFor!";
    case Kind.Until:
      return "Timed out in waitUntil!";
    default:
      return "Matcher did not succeed in time.";
  }
}

export class ViWait {
  constructor(
    readonly kind: Kind,
    readonly intervalMs: u32,
    public deadline: Timespec,
    public callbackPending: boolean,
    /** The wait is dropped once the test file that started it ends. */
    readonly testFile: u32 | null,
    /** For `Kind.Poll`, the wait is also dropped once this test ends. */
    readonly test: Pinned<RunningEntry> | null,
    readonly timer: Inline<Pinned<EventLoopTimer>>,
    readonly abortHandle: Inline<Pinned<AbortHandle>>,
    public keepAlive: Status,
    /** Roots the wrapper until the wait settles or is cancelled. */
    public root: Pinned<Strong> | null,
  ) {}

  static start(callback: JSValue, options: JSValue, kind: Kind): JSValue {
    if (!jsValueIsCallable(callback))
      throw new ThrownJsError(jsGlobalObjectThrowInvalidArgumentTypeValue("callback", "function", callback));
    let interval: JSValue | null;
    let timeout: JSValue | null;
    if (options.isNumber()) {
      interval = null;
      timeout = options;
    } else if (jsValueIsObject(options)) {
      interval = jsValueGet2(options, "interval");
      timeout = jsValueGet2(options, "timeout");
    } else if (options.isUndefined()) {
      interval = null;
      timeout = null;
    } else {
      throw new ThrownJsError(jsGlobalObjectThrowInvalidArgumentTypeValueOneOf("options", "number or object", options));
    }
    const intervalMs2 = intervalMs(interval);
    const timeoutMs = delayMs(timeout, 1000);
    return ViWait.begin(jsScopeJsThread(), kind, callback, intervalMs2, timeoutMs, null);
  }

  static pollMatcher(attempt: JSValue, intervalMs: u32, timeoutMs: u32, test: Pinned<RunningEntry> | null): JSValue {
    return ViWait.begin(jsGlobalObjectJsThreadOfCaller(), Kind.Poll, attempt, intervalMs, timeoutMs, test);
  }

  static begin(cx: JsThread, kind: Kind, callback: JSValue, intervalMs: u32, timeoutMs: u32, test: Pinned<RunningEntry> | null): JSValue {
    const promise = jsPromiseToJs(jsPromiseCreate());
    const thisValue = new ViWait(
      kind,
      intervalMs,
      /* deadline */ TIMESPEC_EPOCH,
      /* callbackPending */ false,
      runningTestFile(),
      test,
      EventLoopTimer.initPaused(Tag.ViWait).moved(),
      AbortHandle.forOwner(),
      Status.Inactive,
      /* root */ null,
    ).toJs();
    callbackSetCached(thisValue, jsValueWithAsyncContextIfNeeded(callback));
    jsViWaitPromiseSetCached(thisValue, promise);
    timeoutErrorSetCached(thisValue, jsGlobalObjectCreateErrorInstance(kindTimeoutMessage(kind)));
    const this_ = ViWait.fromJs(thisValue)!;
    const root = Strong.create(thisValue);
    this_.native.root = root;
    keepAliveRef(new ToKeepAliveOfViWait(this_.native));
    AbortHandle.armOwner(this_.asPtr(), cx.context, ViWait);
    const result = failureOf(() => this_.native.poll(thisValue, true), ThrownJsError);
    if (result instanceof ThrownJsError) {
      const err = result.error;
      const error = caught(() => thrownValue(err), ThrownJsError);
      if (!(error instanceof ThrownJsError)) {
        this_.native.settle(thisValue, new ThrownJSValue(error));
      } else {
        const err = error.error;
        this_.native.finish();
        throw new ThrownJsError(err);
      }
    }
    if (this_.native.isPending()) {
      const now = Timespec.now(TimespecMockMode.ForceRealTime);
      this_.native.deadline = now.addMs(i64(timeoutMs));
      this_.native.arm(now);
    }
    return promise;
  }

  isPending(): boolean {
    "use inline";
    const root = this.root;
    this.root = null as Pinned<Strong> | null;
    const result = root !== null;
    this.root = root;
    return result;
  }

  arm(now: Timespec): void {
    const nextPoll = now.addMs(i64(Math.max(this.intervalMs, 1)));
    const deadline = this.deadline;
    const next = nextPoll.order(deadline) < 0 ? nextPoll : deadline;
    runtimeState();
    this.timer.owner = this;
    this.timer.next = next;
    virtualMachineTimerInsert(virtualMachineGet(), this.timer);
  }

  /** Idempotent. The wrapper may be collected afterwards. */
  finish(): void {
    this.timer.owner = this;
    this.timer.disarm();
    this.abortHandle.leave();
    keepAliveUnref(new ToKeepAliveOfViWait(this));
    this.root = null;
  }

  settle(thisValue: JSValue, outcome: JSValue | ThrownJSValue): void {
    if (!this.isPending()) return;
    this.finish();
    const promise = jsViWaitPromiseGetCached(thisValue) ?? JSValue.default();
    const promise2 = promise.asPromise();
    if (promise2 === null) return;
    if (!(outcome instanceof ThrownJSValue)) {
      jsPromiseResolve(promise2, outcome);
      return;
    }
    jsPromiseReject(promise2, outcome.error);
  }

  runCallback(thisValue: JSValue): JSValue | null {
    const callback = callbackGetCached(thisValue);
    if (callback === null) return null;
    const jsValue = callback.withCall(JSVALUE_UNDEFINED, []);
    if (!jsValueIsObject(jsValue) || jsValueIsCallable(jsValue)) return jsValue;
    const then = jsValueGet2(jsValue, "then");
    if (!(then !== null && jsValueIsCallable(then))) return jsValue;
    const bind = (hostFn: (a: true | null, b: Gc<Ref<CallFrame>> | null) => JSValue): JSValue =>
      jsFunctionCreate("", hostFn, 1, CreateJSFunctionOptions.default()).withBind(thisValue, CoreString.EMPTY(), 1, []);
    const reactions = bind(Bun__ViWait__onFulfilled);
    const reactions2 = bind(Bun__ViWait__onRejected);
    this.callbackPending = true;
    const result = caught(() => then.withCall(jsValue, [reactions, reactions2]), ThrownJsError);
    if (result instanceof ThrownJsError) {
      const err = result.error;
      this.callbackPending = false;
      throw new ThrownJsError(err);
    }
    return null;
  }

  poll(thisValue: JSValue, isFirst: boolean): void {
    // As in Vitest, `waitFor` and `waitUntil` advance a fake clock on every tick of theirs, and `expect.poll` between two attempts.
    if (this.kind !== Kind.Poll || !(isFirst || this.callbackPending)) {
      const result = caught(() => advanceByMs(this.intervalMs), ThrownFakeTimersStop);
      if (result instanceof ThrownFakeTimersStop || !result.isEmpty()) {
        if (!(result instanceof ThrownFakeTimersStop)) throw new ThrownJsError(jsGlobalObjectThrowValue(result));
        if (result instanceof ThrownFakeTimersStop && result.error.kind === StopKind.Vm) {
          const err = result.error.value;
          throw new ThrownJsError(err);
        }
        if (!(result instanceof ThrownFakeTimersStop && result.error.kind === StopKind.Ticks)) unreachable();
        const thrown = result.error.value;
        // Polling again wouldn't help, since at the loop limit the next advance stops on the same queued ticks.
        this.settle(thisValue, new ThrownJSValue(thrown));
        return;
      }
    }
    if (this.callbackPending || !this.isPending()) return;
    const result = caught(() => this.runCallback(thisValue), ThrownJsError);
    if (!(result instanceof ThrownJsError) && result !== null) {
      viWaitOnValue(this, thisValue, result);
      return;
    }
    if (!(result instanceof ThrownJsError) && result === null) return;
    if (!(result instanceof ThrownJsError)) unreachable();
    const err = result.error;
    viWaitOnError(this, thisValue, thrownValue(err));
  }

  static callbackSettled(thisValue: JSValue, settledWith: JSValue, report: (a: ViWait, b: JSValue, c: JSValue) => void): void {
    const this_ = ViWait.fromJs(thisValue);
    if (this_ === null) return;
    const old = this_.native.callbackPending;
    this_.native.callbackPending = false;
    if (old) report(this_.native, thisValue, settledWith);
  }

  timeOut(thisValue: JSValue): void {
    const timeoutError = timeoutErrorGetCached(thisValue) ?? JSVALUE_UNDEFINED;
    const error = lastErrorGetCached(thisValue);
    if (!(error !== null && jsValueToBoolean(error))) {
      this.settle(thisValue, new ThrownJSValue(timeoutError));
      return;
    }
    if (this.kind === Kind.Poll) {
      let result: true | ThrownJsError;
      try {
        callCheckSlow_UnitFn(() => {
          unitTaken(callInternal("ExpectDeferred__setCauseIfNone", [error.given(), timeoutError.given()]));
        });
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        result = e;
      }
      if (result instanceof ThrownJsError) {
        const terminated = result.error;
        this.finish();
        throw new ThrownJsError(terminated);
      }
    }
    this.settle(thisValue, new ThrownJSValue(error));
  }

  onTimerFire(now: Timespec, vm: VirtualMachine): void {
    const root = this.root;
    this.root = null as Pinned<Strong> | null;
    const result = root !== null ? root.get() : null;
    this.root = root;
    if (result === null) return;
    if (this.testFile !== runningTestFile() || (this.test !== null && !this.test.isRunning())) {
      this.finish();
      return;
    }
    using eventLoop = vm.enterEventLoopScope();
    let result2: true | ThrownJsError;
    if (this.timer.next.order(this.deadline) < 0) {
      const result3 = failureOf(() => this.poll(result, false), ThrownJsError);
      result2 = result3;
    } else {
      const result3 = failureOf(() => this.timeOut(result), ThrownJsError);
      result2 = result3;
    }
    if (this.isPending()) this.arm(now);
    if (result2 instanceof ThrownJsError) throw result2;
  }

  static onAbort(this_: ViWait | null, cause: AbortCause): void {
    this_!.finish();
  }

  static createCell(global: true | null, structure: unknown): unknown {
    return Bun__Bindgen__ViWait__create(global, structure);
  }

  toJs(): JSValue {
    return jsWrapperToJs(intoJsWrapper(this, ViWait));
  }

  static fromJs(value: JSValue): WrapperGuard<ViWait> | null {
    "use inline";
    return jsViWaitFromJs(value);
  }
}

function runningTestFile(): u32 | null {
  "use inline";
  const testRunner = JestRunner();
  if (testRunner === null) return null;
  const root = testRunner.bunTestRoot;
  return root.hasActiveFile() ? root.fileGeneration : null;
}

/** Like `setTimeout`, a delay outside `1..=i32::MAX` becomes 1 ms. */
export function delayMs(value: JSValue | null, default_: u32): u32 {
  if (value === null) return default_;
  return clampDelay(jsValueToNumber(value));
}

function clampDelay(ms: number): u32 {
  "use inline";
  if (ms >= 1 && ms <= (0x7fffffff as number)) return u32OfFloat(ms);
  return 1;
}

/** A fake clock moves by the interval as given, so 0 stays 0. The real timer between two calls then waits 1 ms. */
export function intervalMs(value: JSValue | null): u32 {
  if (value === null) return 50;
  const ms = jsValueToNumber(value);
  return ms === 0 ? 0 : clampDelay(ms);
}

function thrownValue(err: JsError): JSValue {
  if (err === JsError.Terminated || jsGlobalObjectHasPendingTerminationException()) throw new ThrownJsError(err);
  const exception = jsGlobalObjectTakeException(err);
  return jsValueToError(exception) ?? exception;
}

function viWaitOnValue(self: ViWait, thisValue: JSValue, value: JSValue): void {
  "use inline";
  if (self.kind === Kind.Until && !jsValueToBoolean(value)) return;
  self.settle(thisValue, value);
}

function viWaitOnError(self: ViWait, thisValue: JSValue, error: JSValue): void {
  const kind = self.kind;
  if (kind === Kind.For || kind === Kind.Poll) {
    lastErrorSetCached(thisValue, error);
    return;
  }
  self.settle(thisValue, new ThrownJSValue(error));
}

export function waitFor(callback: JSValue, options: JSValue): JSValue {
  return ViWait.start(callback, options, Kind.For);
}

export function waitUntil(callback: JSValue, options: JSValue): JSValue {
  return ViWait.start(callback, options, Kind.Until);
}

export function onFulfilled(thisValue: JSValue, value: JSValue): void {
  ViWait.callbackSettled(thisValue, value, viWaitOnValue);
}

export function onRejected(thisValue: JSValue, reason: JSValue): void {
  ViWait.callbackSettled(thisValue, reason, viWaitOnError);
}

const FNS: Lasting<[string, u32, (a: true | null, b: Gc<Ref<CallFrame>> | null) => JSValue][]> = [
  ["waitFor", 1, Bun__ViWait__waitFor],
  ["waitUntil", 1, Bun__ViWait__waitUntil],
];

export function putFns(jest: JSValue, vi: JSValue): void {
  for (const [name, arity, func] of FNS) {
    jsValuePut<Bytes>(vi, bytesOf(name), jsFunctionCreate(name, func, arity, CreateJSFunctionOptions.default()));
  }
}
