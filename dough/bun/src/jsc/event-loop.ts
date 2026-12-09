"use on demand";
import { caught, failureOf, unreachable } from "../../rust/core.ts";
import { Formatter } from "../../rust/formatting.ts";
import { JsError, ThrownJsError } from "../bun-core/global.ts";
import { JSC__JSGlobalObject__throwTerminationException } from "../codegen/cpp.ts";
import { ThrownStopped } from "../common/records.ts";
import { CONTEXT_ID_NONE, type ContextId } from "../event-loop/concurrent-task.ts";
import { jsGlobalObjectHasException } from "./jsglobal-object.ts";
import { reportErrorOrTerminate } from "./task.ts";
import { vmIsEntered } from "./vm.ts";
import { bunVm } from "../model/jsc/js-global-object.ts";
import { JSVALUE_ZERO, type JSValue } from "../model/jsc/js-value.ts";
import type { EventLoop } from "../model/runtime/test-runner.ts";

/**
 * Cross into a `JsResult` function. Beneath script (a microtask drain inside a host function),
 * throw the VM's TerminationException for real — what `VMTraps` does on trap — so JSC unwinds the
 * script above and `Err(Thrown)` keeps meaning "an exception is pending". Outside script there is
 * nothing to unwind: `Terminated`, nothing pending.
 */
export function stoppedThrow(): JsError {
  "use cold";
  if (!vmIsEntered()) return JsError.Terminated;
  const result = failureOf(() => JSC__JSGlobalObject__throwTerminationException(), ThrownJsError);
  if (result instanceof ThrownJsError) return result.error;
  unreachable();
}

export function topLevelWaitErrorFmt(self: TopLevelWaitError, formatter: Formatter): true | null {
  "use inline";
  if (self === TopLevelWaitError.Stopped) {
    formatter.add("Stopped");
    return true;
  }
  formatter.add("the event loop is empty, so nothing can settle it anymore");
  return true;
}

export const enum TopLevelWaitError {
  Stopped,
  NothingLeft,
}

/**
 * RAII pairing for `EventLoop.enter` / `EventLoop.exit`.
 * Construct via `EventLoop.enterScope`.
 */
export class EventLoopEnterGuard implements Value {
  unused: u8 = 0;

  constructor(readonly loop_: EventLoop) {}

  drop(this: Pinned<EventLoopEnterGuard>): void {
    this.loop_.exit();
  }

  [Symbol.dispose](this: Pinned<EventLoopEnterGuard>): void {
    "use inline";
    this.drop();
  }
}

/**
 * RAII pairing for `EventLoop.enter` / `EventLoop.exitWithoutCheckpoint`.
 * Construct via `EventLoop.enter_scope_without_checkpoint`.
 */
export class EventLoopEnterNoCheckpointGuard implements Value {
  unused: u8 = 0;

  constructor(readonly loop_: EventLoop) {}

  drop(this: Pinned<EventLoopEnterNoCheckpointGuard>): void {
    this.loop_.exitWithoutCheckpoint();
  }

  [Symbol.dispose](this: Pinned<EventLoopEnterNoCheckpointGuard>): void {
    "use inline";
    this.drop();
  }
}

/** What `EventLoop.enter_js` found. */
const enum EnterJsKind {
  /** The callback may be called, inside this scope (none for `ContextId.NONE`). */
  Entered,
  /** The callback must not be called now. */
  CannotEnter,
}
type EnterJs = { readonly kind: EnterJsKind.Entered; readonly value: true | null } | { readonly kind: EnterJsKind.CannotEnter };

/** `enter()` now, `exit()` on drop. */
export function eventLoopEnterScope(self: EventLoop): Pinned<EventLoopEnterGuard> {
  "use inline";
  self.enter();
  return new EventLoopEnterGuard(self);
}

/**
 * `enter()` now, `exitWithoutCheckpoint`
 * on drop.
 *
 * For a dispatcher that runs the checkpoint itself once the callback has
 * returned, at points of its own choosing: the HTTP request paths drain
 * explicitly so that they can look at a returned promise that the drain
 * settled (`RequestContext::on_response`, the node:http dispatch), and a
 * checkpoint on exit would add an empty one per request.
 *
 * What the scope is for is the count. Only while it is above zero is the
 * callback's frame safe from a checkpoint in the middle of it: a native
 * call made from inside the callback that dispatches another callback
 * through `enter()`/`exit()` (`server.upgrade()` running `open()`,
 * `ws.close()` running `close()`) is then a nested pair, not the outermost
 * one, so its exit does not run the nextTicks and promise reactions the
 * callback queued before its next statement. The dispatcher's explicit
 * drains are unconditional, so the held count does not skip them, and the
 * continuations they run are covered by it as well.
 */
export function eventLoopEnterScopeWithoutCheckpoint(self: EventLoop): Pinned<EventLoopEnterNoCheckpointGuard> {
  "use inline";
  self.enter();
  return new EventLoopEnterNoCheckpointGuard(self);
}

/**
 * `run_callback*`'s way in: whether a callback may be called at all, and if so the scope it
 * is called inside of. Not with an exception pending. `context` is entered for
 * the call; `ContextId.NONE` enters nothing.
 */
function eventLoopEnterJs(context: ContextId): EnterJs {
  "use inline";
  if (jsGlobalObjectHasException()) return { kind: EnterJsKind.CannotEnter };
  let x: true | null;
  if (context !== CONTEXT_ID_NONE) {
    bunVm();
    x = true;
  } else {
    x = null;
  }
  return { kind: EnterJsKind.Entered, value: x };
}

/**
 * When you call a JavaScript function from outside the event loop task
 * queue, it has to be wrapped in `runCallback` to ensure that microtasks
 * are drained and errors are handled.
 *
 * `context`: whose script `callback` continues, as a task says it. The call is made inside
 * that context (a stopped one is called for nobody: `JSValue.call`). `ContextId.NONE`: no context of
 * the caller's to enter (nothing owns the callback, or it carries its own: one stored with
 * `with_async_context_if_needed`).
 */
export function eventLoopRunCallback(
  self: EventLoop,
  context: ContextId,
  callback: JSValue,
  thisValue: JSValue,
  arguments_: Lasting<JSValue[]>,
): void {
  // The gate for native code entering user JS from outside the task
  // queue (all 50+ callers funnel through here): not once teardown has
  // forbidden script (Node's `can_call_into_js`), and not with an
  // exception already pending — a prior callback's microtasks can request
  // termination (worker.terminate()), and entering JS then would trip
  // executeCallImpl's `assertNoException`.
  if (eventLoopEnterJs(context).kind !== EnterJsKind.Entered) return;
  using entered = eventLoopEnterScope(self);
  const result = caught(() => callback.withCall(thisValue, arguments_), ThrownJsError);
  if (result instanceof ThrownJsError) {
    const err = result.error;
    // A top-level call: reported (or, for the VM's termination, taken) here; the caller reads
    // the gate, not a pending exception, to know the VM has stopped.
    failureOf(() => reportErrorOrTerminate(err), ThrownStopped);
  }
}

/** `context`: as for `runCallback`. */
export function eventLoopRunCallbackWithResult(
  self: EventLoop,
  context: ContextId,
  callback: JSValue,
  thisValue: JSValue,
  arguments_: Lasting<JSValue[]>,
): JSValue {
  if (eventLoopEnterJs(context).kind !== EnterJsKind.Entered) return JSVALUE_ZERO;
  using entered = eventLoopEnterScope(self);
  const result = caught(() => callback.withCall(thisValue, arguments_), ThrownJsError);
  if (!(result instanceof ThrownJsError)) return result;
  const err = result.error;
  failureOf(() => reportErrorOrTerminate(err), ThrownStopped);
  return JSVALUE_ZERO;
}

/**
 * Prefer `runCallbackWithResult` unless you really need to make sure that microtasks are drained.
 * `context`: as for `runCallback`.
 * `afterCall` runs after `callback` returns and before microtasks drain.
 */
export function eventLoopRunCallbackWithResultAndForcefullyDrainMicrotasks(
  self: EventLoop,
  context: ContextId,
  callback: JSValue,
  thisValue: JSValue,
  arguments_: Lasting<JSValue[]>,
  afterCall: () => void,
): JSValue {
  // An exception is already pending and `callback` never ran, so don't pretend it returned undefined.
  if (eventLoopEnterJs(context).kind !== EnterJsKind.Entered) throw new ThrownJsError(JsError.Thrown);
  const entered = eventLoopEnterScopeWithoutCheckpoint(self);
  let result2: JSValue | ThrownJsError;
  try {
    result2 = caught((): JSValue => callback.withCall(thisValue, arguments_), ThrownJsError);
  } finally {
    entered.drop();
  }
  afterCall();
  if (result2 instanceof ThrownJsError) throw result2;
  try {
    self.drainMicrotasksWithGlobal();
  } catch (e) {
    if (!(e instanceof ThrownStopped)) throw e;
    throw new ThrownJsError(stoppedThrow());
  }
  return result2;
}

export class ThrownTopLevelWaitError {
  constructor(readonly error: TopLevelWaitError) {}
}
