"use on demand";
import type { JSObject } from "../../../../bun/rust/script.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { failureOf } from "../../../rust/core.ts";
import { letters } from "dough";
import { ThrownJsError } from "../../bun-core/global.ts";
import { CoreString } from "../../bun-core/string/index.ts";
import {
  asyncContextGetCached,
  asyncContextSetCached,
  doneGetCached,
  doneSetCached,
  jsAroundHookContextGetCached,
  jsAroundHookContextSetCached,
  jsAroundHookFromJs,
  jsAroundHookReadyGetCached,
  jsAroundHookReadySetCached,
  jsAroundHookReleaseGetCached,
  jsAroundHookReleaseSetCached,
  outerAsyncContextGetCached,
  outerAsyncContextSetCached,
} from "../../codegen/generated-bindgen-bun-runtime.ts";
import { intoJsWrapper, jsLocalAsClassRef, jsWrapperToJs } from "../../jsc/bindgen.ts";
import { stringToJs } from "../../jsc/bun-string-jsc.ts";
import type { WrapperGuard } from "../../jsc/index.ts";
import { CreateJSFunctionOptions, jsFunctionCreate } from "../../jsc/jsfunction.ts";
import { jsGlobalObjectCreateErrorInstance, jsGlobalObjectTakeException, jsGlobalObjectThrowTypeError } from "../../jsc/jsglobal-object.ts";
import {
  Status,
  jsPromiseCreate,
  jsPromiseReject,
  jsPromiseRejectedPromise,
  jsPromiseResolve,
  jsPromiseSetHandled,
  jsPromiseStatus,
  jsPromiseToJs,
} from "../../jsc/jspromise.ts";
import {
  jsValueGet2,
  jsValueIsCallable,
  jsValueIsObject,
  jsValuePut,
  jsValueWithAsyncContextIfNeeded,
  jsValueWithoutAsyncContext,
} from "../../jsc/jsvalue.ts";
import type { Strong } from "../../jsc/strong.ts";
import { Link, Rc, RcWeakBunTest } from "../../model/alloc/rcs/rc.ts";
import {
  Bun__AroundHook__adoptAsyncContext,
  Bun__AroundHook__onFulfilled,
  Bun__AroundHook__onRejected,
  Bun__AroundHook__run,
  Bun__AroundHook__setUp,
  Bun__AroundHook__tearDown,
  Bun__Bindgen__AroundHook__create,
} from "../../model/jsc/bindgen/made.ts";
import { JSVALUE_UNDEFINED, JSValue, ThrownJSValue } from "../../model/jsc/js-value.ts";
import { AroundPhase, type BunTest, type RefDataValue, type ScopeChain, refDataValueSequence } from "./bun-test.ts";
import type { ExecutionSequence } from "./execution.ts";
import { Deferred, bound } from "./test-context.ts";

const enum State {
  SettingUp,
  /** The hook called `runTest()`. */
  Called,
  /** The setup entry ended before the hook called `runTest()`. */
  Abandoned,
}

/** One call of a hook: each attempt of a test has its own. */
export class AroundHook {
  constructor(
    readonly buntest: RcWeakBunTest,
    readonly setUpEntry: RefDataValue,
    readonly around: Around,
    readonly timeout: u32,
    public state: State,
  ) {}

  static create(buntest: Pinned<Rc<BunTest, BunTest>>, setUpEntry: RefDataValue, around: Around, timeout: u32): JSValue {
    "use inline";
    if (buntest.it.link === null) buntest.it.link = new Link<BunTest, BunTest>(buntest.it);
    return new AroundHook(new RcWeakBunTest(buntest.it.link), setUpEntry, around, timeout, State.SettingUp).toJs();
  }

  /** The setup entry's callback. Its arguments are what `create()` returned, the hook, and the hook's last two arguments. */
  static setUpFunction(): JSValue {
    return jsFunctionCreate("", Bun__AroundHook__setUp, 4, CreateJSFunctionOptions.default());
  }

  static ofCall(thisValue: JSValue): WrapperGuard<AroundHook> {
    "use inline";
    const classRef = jsLocalAsClassRef<AroundHook, typeof AroundHook>(thisValue, AroundHook);
    if (classRef === null) throw new ThrownJsError(jsGlobalObjectThrowTypeError("Expected this to be an around hook"));
    return classRef;
  }

  /** The setup entry's file, while that entry waits for `runTest()`. */
  settingUp(): Pinned<Rc<BunTest, BunTest>> | null {
    if (this.state !== State.SettingUp) return null;
    const shared = this.buntest.link.to;
    const rc = shared !== null ? Rc.another(shared) : null;
    let waiting: Pinned<Rc<BunTest, BunTest>> | null;
    if (rc !== null) {
      if (rc.it.value.execution.getCurrentAndValidExecutionSequence(this.setUpEntry) !== null) {
        waiting = rc;
      } else {
        rc.drop();
        waiting = null;
      }
    } else {
      waiting = null;
    }
    let x3Lives = true;
    try {
      // The entry timed out, or its file is over.
      if (waiting === null) this.state = State.Abandoned as State;
      x3Lives = false;
      return waiting;
    } finally {
      if (x3Lives && waiting !== null) waiting.drop();
    }
  }

  start(thisValue: JSValue, hook: JSValue, context: JSValue, suite: JSValue): void {
    const run = bound(thisValue, aroundCallbackName(this.around), 0, Bun__AroundHook__run);
    const returned = hook.withCall(JSVALUE_UNDEFINED, [run, context, suite]);
    if (jsValueIsObject(returned)) {
      const jsValue = jsValueGet2(returned, "then");
      const then = jsValue !== null && jsValueIsCallable(jsValue) ? jsValue : null;
      if (then !== null) {
        const reactions = bound(thisValue, "", 1, Bun__AroundHook__onFulfilled);
        const reactions2 = bound(thisValue, "", 1, Bun__AroundHook__onRejected);
        then.withCall(returned, [reactions, reactions2]);
        return;
      }
    }
    this.onSettled(thisValue, true);
  }

  /** The hook returned or threw, or the promise it returned settled. */
  onSettled(thisValue: JSValue, result: true | ThrownJSValue): void {
    let kept: Pinned<Rc<BunTest, BunTest>> | null | null = null;
    let holds: boolean;
    try {
      const made = this.settingUp();
      kept = made;
      holds = made !== null;
    } finally {
      if (kept !== null && kept !== null) kept.drop();
    }
    if (holds) {
      this.state = State.Abandoned;
      let error: JSValue;
      if (result instanceof ThrownJSValue) {
        error = result.error;
      } else {
        const name = aroundCallbackName(this.around);
        error = namedError(
          "AroundHookSetupError",
          `The \`${name}()\` callback was not called in the \`${aroundHookName(this.around)}\` hook. Make sure to call \`${name}()\` to run the ${this.around === Around.Each ? "test" : "suite"}.`,
        );
      }
      const promise = jsAroundHookReadyGetCached(thisValue);
      const ready = promise !== null ? pending(promise) : null;
      if (ready !== null) {
        jsPromiseReject(ready, error);
        return;
      }
      return;
    }
    // Only set once the hook has called `runTest()`.
    const done = doneGetCached(thisValue);
    const done2 = done !== null ? pending(done) : null;
    if (done2 === null) return;
    if (!(result instanceof ThrownJSValue)) {
      jsPromiseResolve(done2, JSVALUE_UNDEFINED);
      return;
    }
    const error = result.error;
    // The teardown entry reports it.
    jsPromiseSetHandled(done2);
    jsPromiseReject(done2, error);
  }

  static createCell(global: true | null, structure: unknown): unknown {
    return Bun__Bindgen__AroundHook__create(global, structure);
  }

  toJs(): JSValue {
    return jsWrapperToJs(intoJsWrapper(this, AroundHook));
  }

  static fromJs(value: JSValue): WrapperGuard<AroundHook> | null {
    "use inline";
    return jsAroundHookFromJs(value);
  }
}

function aroundHookName(self: Around): string {
  "use inline";
  if (self === Around.Each) return "aroundEach";
  return "aroundAll";
}

function aroundCallbackName(self: Around): string {
  "use inline";
  if (self === Around.Each) return "runTest";
  return "runSuite";
}

/** Vitest's `makeAroundHookTimeoutError` */
export function aroundTimeoutError(self: Around, phase: AroundPhase, timeout: u32): JSValue {
  let name: string;
  let phase2: string;
  if (phase === AroundPhase.SetUp) {
    name = "AroundHookSetupError";
    phase2 = "setup";
  } else {
    name = "AroundHookTeardownError";
    phase2 = "teardown";
  }
  return namedError(name, `The ${phase2} phase of "${aroundHookName(self)}" hook timed out after ${timeout}ms.`);
}

function namedError(name: string, message: string): JSValue {
  const error = jsGlobalObjectCreateErrorInstance(message);
  jsValuePut<Bytes>(error, letters("name"), stringToJs(CoreString.staticString(name)));
  return error;
}

function pending(promise: JSValue): JSObject | null {
  "use inline";
  const promise2 = promise.asPromise();
  if (promise2 === null) return null;
  return jsPromiseStatus(promise2) === Status.Pending ? promise2 : null;
}

export function setUp(aroundHook: JSValue, hook: JSValue, context: JSValue, suite: JSValue): JSValue {
  const this_ = AroundHook.fromJs(aroundHook);
  if (this_ === null) throw new ThrownJsError(jsGlobalObjectThrowTypeError("Expected the first argument to be an around hook"));
  const ready = jsPromiseToJs(jsPromiseCreate());
  jsAroundHookReadySetCached(aroundHook, ready);
  const result = failureOf(() => this_.native.start(aroundHook, hook, context, suite), ThrownJsError);
  if (result instanceof ThrownJsError) {
    const err = result.error;
    this_.native.onSettled(aroundHook, new ThrownJSValue(jsGlobalObjectTakeException(err)));
  }
  return ready;
}

export function onFulfilled(thisValue: JSValue): void {
  "use inline";
  const wrapperguard = AroundHook.ofCall(thisValue);
  wrapperguard.native.onSettled(thisValue, true);
}

export function onRejected(thisValue: JSValue, reason: JSValue): void {
  const wrapperguard = AroundHook.ofCall(thisValue);
  wrapperguard.native.onSettled(thisValue, new ThrownJSValue(reason));
}

/** `runTest()` or `runSuite()` */
export function run(thisValue: JSValue): JSValue {
  const this_ = AroundHook.ofCall(thisValue);
  const hookName = aroundHookName(this_.native.around);
  const callbackName = aroundCallbackName(this_.native.around);
  const buntest = this_.native.settingUp();
  try {
    let rc: [Pinned<Rc<BunTest, BunTest>>, Pinned<ExecutionSequence>] | null;
    if (buntest !== null) {
      const f = (buntest: Pinned<Rc<BunTest, BunTest>>): [Pinned<Rc<BunTest, BunTest>>, Pinned<ExecutionSequence>] | null => {
        const executionSequence = refDataValueSequence(this_.native.setUpEntry, buntest.it.value);
        if (executionSequence === null) return null;
        return [buntest, executionSequence];
      };
      rc = f(buntest);
    } else {
      rc = null;
    }
    if (rc === null) {
      const error =
        this_.native.state === State.Abandoned
          ? jsGlobalObjectCreateErrorInstance(`Cannot call ${callbackName}() after the setup phase of the ${hookName} hook has ended`)
          : namedError(
              "AroundHookMultipleCallsError",
              `The \`${callbackName}()\` callback was called multiple times in the \`${hookName}\` hook. The callback can only be called once per hook.`,
            );
      return jsPromiseToJs(jsPromiseRejectedPromise(error));
    }
    const [rcBuntest, sequence] = rc;
    const tearDown = bound(thisValue, "", 0, Bun__AroundHook__tearDown);
    const asyncContext = captureAsyncContext();
    if (this_.native.around === Around.Each) {
      const context = sequence.context;
      sequence.context = null as Pinned<Strong> | null;
      const result = context !== null ? context.get() : null;
      sequence.context = context;
      if (result !== null) {
        const outer = asyncContextGetCached(result) ?? JSValue.default();
        jsAroundHookContextSetCached(thisValue, result);
        outerAsyncContextSetCached(thisValue, outer);
        asyncContextSetCached(result, asyncContext);
        sequence.defer(rcBuntest.it.value, Deferred.Around, tearDown, this_.native.timeout);
      }
    } else {
      const entry = sequence.activeEntry;
      if (entry !== null) rcBuntest.it.value.enterAroundAll(rcBuntest.it.value.entryOf(entry), tearDown, asyncContext);
    }
    this_.native.state = State.Called;
    const release = jsPromiseToJs(jsPromiseCreate());
    jsAroundHookReleaseSetCached(thisValue, release);
    doneSetCached(thisValue, jsPromiseToJs(jsPromiseCreate()));
    const promise = jsAroundHookReadyGetCached(thisValue);
    const ready = promise !== null ? pending(promise) : null;
    if (ready !== null) jsPromiseResolve(ready, JSVALUE_UNDEFINED);
    return release;
  } finally {
    if (buntest !== null) buntest.drop();
  }
}

/** The teardown entry's callback. */
export function tearDown(thisValue: JSValue): JSValue {
  AroundHook.ofCall(thisValue);
  const context = jsAroundHookContextGetCached(thisValue);
  if (context !== null) {
    const outer = outerAsyncContextGetCached(thisValue) ?? JSValue.default();
    asyncContextSetCached(context, outer);
  }
  const promise = jsAroundHookReleaseGetCached(thisValue);
  const release = promise !== null ? pending(promise) : null;
  if (release !== null) jsPromiseResolve(release, JSVALUE_UNDEFINED);
  return doneGetCached(thisValue) ?? JSVALUE_UNDEFINED;
}

/** Returns its argument, bound to the async context it's called in. */
export function adoptAsyncContext(callback: JSValue): JSValue {
  "use inline";
  return jsValueWithAsyncContextIfNeeded(callback);
}

/** Remembers the current async context, for `inAsyncContext()`. */
function captureAsyncContext(): JSValue {
  "use inline";
  return jsValueWithAsyncContextIfNeeded(jsFunctionCreate("", Bun__AroundHook__adoptAsyncContext, 1, CreateJSFunctionOptions.default()));
}

/** `callback`, bound to the async context that `captured` remembers instead of the one it was registered in. */
export function inAsyncContext(captured: JSValue, callback: JSValue): JSValue {
  return captured.withCall(JSVALUE_UNDEFINED, [jsValueWithoutAsyncContext(callback)]);
}

/** The async context of the innermost `runTest()` or `runSuite()` call that a callback runs inside of. */
export function capturedAsyncContext(context: JSValue | null, scopes: Pinned<ScopeChain>): JSValue | null {
  const x = context !== null ? asyncContextGetCached(context) : null;
  if (x !== null) return x;
  let found: JSValue | null = null;
  for (let next = scopes.iteratorNext(); next !== null; next = scopes.iteratorNext()) {
    const asyncContext = next.asyncContext;
    next.asyncContext = null as Pinned<Strong> | null;
    const result = asyncContext !== null ? asyncContext.get() : null;
    next.asyncContext = asyncContext;
    if (result !== null) {
      found = result;
      break;
    }
  }
  return found;
}

export const enum Around {
  Each,
  All,
}
