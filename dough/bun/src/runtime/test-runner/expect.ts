"use on demand";
import type { JSObject } from "../../../../bun/rust/script.ts";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isSame, kept } from "../../../rust/bytes.ts";
import { AsymmetricMatcherConstructorType__fromJS } from "../../../rust/comparing.ts";
import { Ref, caught, failureOf, unreachable } from "../../../rust/core.ts";
import { Formatter, displayed, formatted, numberRound, saturatingAddUsize, tinted, u32OfFloat } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { saturatingAddSignedU32, usizeOf } from "../../../rust/integers.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { boxed } from "../../../rust/pointers.ts";
import { callInternal } from "../../../rust/script.ts";
import { debugText } from "../../../rust/texts.ts";
import { Vec, filled, pinned, roomy } from "../../../rust/vec.ts";
import { bitOf, ch, latin1, letters, subarray, u64 } from "dough";
import { JestRunner, addToExpectCallCounter, call_in, isVitest } from "../../ahead.ts";
import { trim } from "../../bun-alloc/index.ts";
import { isCi } from "../../bun-core/ci-info.ts";
import { JsError, ThrownJsError } from "../../bun-core/global.ts";
import { enableAnsiColorsStderr, prettyBufAsRef_1473, strIntoPrettyBuf } from "../../bun-core/output.ts";
import { immutableLastIndexOfChar, indexOf, indexOfCharPos, indexOfCharUsize, split } from "../../bun-core/string/immutable.ts";
import { CoreString, StringStringAsDisplay, stringViewStatic, utf8BytesSlice } from "../../bun-core/string/index.ts";
import { MutableString, MutableStringAsWrite } from "../../bun-core/string/mutable-string.ts";
import { ANSI_GREEN, ANSI_RESET } from "../../bun-output-tags/index.ts";
import {
  arrayValueSetCached,
  capturedArgsGetCached,
  capturedArgsSetCached,
  capturedValueSetCached,
  constructorValueSetCached,
  digitsValueSetCached,
  equalsGetCached,
  equalsSetCached,
  expectFromJs,
  expectToJs,
  fromJsDirect,
  jsExpectAnyFromJs,
  jsExpectAnythingFromJs,
  jsExpectArrayContainingFromJs,
  jsExpectCloseToFromJs,
  jsExpectCustomAsymmetricMatcherFromJs,
  jsExpectGetConstructor,
  jsExpectMatcherUtilsFromJs,
  jsExpectObjectContainingFromJs,
  jsExpectStaticFromJs,
  jsExpectStringContainingFromJs,
  jsExpectStringMatchingFromJs,
  matcherFnGetCached,
  matcherFnSetCached,
  numberValueSetCached,
  objectValueSetCached,
  patternSetCached,
  resultValueSetCached,
  stringValueSetCached,
  testValueSetCached,
  toSatisfyGetCached,
  toSatisfySetCached,
} from "../../codegen/generated-bindgen-bun-runtime.ts";
import { vecBoolDefault } from "../../common/answers.ts";
import { ThrownBindgenError } from "../../common/records.ts";
import { anyPromiseAsValue, anyPromiseResult, anyPromiseSetHandled, anyPromiseStatus, anyPromiseUnwrap } from "../../jsc/any-promise.ts";
import {
  type ErrorState,
  intoJs,
  intoJsWrapper,
  intoJsWrapper_ExpectMatcherContext,
  jsHeapError,
  jsWrapperToJs,
} from "../../jsc/bindgen.ts";
import { createUtf8ForJs, stringToErrorInstance, stringToJs } from "../../jsc/bun-string-jsc.ts";
import { jsGlobalObjectGetCallerSrcLoc } from "../../jsc/call-frame.ts";
import { JscFormatter } from "../../jsc/console-object.ts";
import { BUILTIN_NAME_Message, type WrapperGuard } from "../../jsc/index.ts";
import { CreateJSFunctionOptions, jsFunctionCreate, jsFunctionGetSourceCode } from "../../jsc/jsfunction.ts";
import {
  jsGlobalObjectClearException,
  jsGlobalObjectClearExceptionExceptTermination,
  jsGlobalObjectCreateErrorInstance,
  jsGlobalObjectHandleRejectedPromises,
  jsGlobalObjectTakeException,
  jsGlobalObjectThrow,
  jsGlobalObjectThrowInvalidArgumentTypeValue,
  jsGlobalObjectThrowInvalidArguments,
  jsGlobalObjectThrowTypeError,
  jsGlobalObjectThrowValue,
} from "../../jsc/jsglobal-object.ts";
import {
  Status,
  UnwrapMode,
  UnwrappedKind,
  jsPromiseCreate,
  jsPromiseResolve,
  jsPromiseSetHandled,
  jsPromiseStatus,
} from "../../jsc/jspromise.ts";
import { JSPropertyIteratorOptions } from "../../jsc/jsproperty-iterator.ts";
import { JSTYPE_JSDate, JSTYPE_Map, JSTYPE_RegExpObject, JSTYPE_Set, jsTypeIsArray, jsTypeIsFunction } from "../../jsc/jstype.ts";
import {
  jsValueArrayIterator,
  jsValueAsAnyPromise,
  jsValueAsClassRef,
  jsValueCallWithGlobalThis,
  jsValueCreateArrayFromSlice,
  jsValueCreateEmptyArray,
  jsValueCreateEmptyObject,
  jsValueFastGet,
  jsValueFromBoolean,
  jsValueGet2,
  jsValueGetIndex,
  jsValueGetLength,
  jsValueGetName,
  jsValueGetNumber,
  jsValueGetTruthy,
  jsValueImplementsToString,
  jsValueIsAnyError,
  jsValueIsArray,
  jsValueIsBigInt,
  jsValueIsCallable,
  jsValueIsConstructor,
  jsValueIsError,
  jsValueIsObject,
  jsValueIsSameValue,
  jsValueIsString,
  jsValueIsStringLiteral,
  jsValueIsSymbol,
  jsValueJestDeepEquals,
  jsValueJestStrictDeepEquals,
  jsValuePut,
  jsValuePutMayBeIndex,
  jsValueToBoolean,
  jsValueToBunString,
  jsValueToError,
  jsValueToFmt,
} from "../../jsc/jsvalue.ts";
import type { UnhandledRejectionScope, VirtualMachine } from "../../jsc/virtual-machine.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import type { Rc } from "../../model/alloc/rcs/rc.ts";
import { Display } from "../../model/core/fmt.ts";
import {
  Bun__Bindgen__ExpectAny__create,
  Bun__Bindgen__ExpectAnything__create,
  Bun__Bindgen__ExpectArrayContaining__create,
  Bun__Bindgen__ExpectCloseTo__create,
  Bun__Bindgen__ExpectCustomAsymmetricMatcher__create,
  Bun__Bindgen__ExpectMatcherContext__create,
  Bun__Bindgen__ExpectMatcherUtils__create,
  Bun__Bindgen__ExpectObjectContaining__create,
  Bun__Bindgen__ExpectStatic__create,
  Bun__Bindgen__ExpectStringContaining__create,
  Bun__Bindgen__ExpectStringMatching__create,
  Bun__Bindgen__ExpectTypeOf__create,
  Bun__ExpectMatcherContext__equals,
  Bun__ExpectMatcherUtils__diff,
  Bun__ExpectMatcherUtils__expectedColor,
  Bun__ExpectMatcherUtils__matcherHint,
  Bun__ExpectMatcherUtils__printExpected,
  Bun__ExpectMatcherUtils__printReceived,
  Bun__ExpectMatcherUtils__printWithType,
  Bun__ExpectMatcherUtils__receivedColor,
  Bun__ExpectMatcherUtils__stringify,
  Bun__Expect__applyCustomMatcher,
  Bun__Expect__toSatisfyAsCustomMatcher,
} from "../../model/jsc/bindgen/made.ts";
import type { CallFrame } from "../../model/jsc/call-frame.ts";
import { bunVm } from "../../model/jsc/js-global-object.ts";
import { JSPropertyIterator } from "../../model/jsc/js-property-iterator.ts";
import { JSVALUE_NULL, JSVALUE_UNDEFINED, JSVALUE_ZERO, JSValue } from "../../model/jsc/js-value.ts";
import { markedArgumentBufferAppend, newMarkedArgumentBuffer } from "../../model/jsc/marked-argument-buffer.ts";
import { callZeroIsThrow } from "../../model/jsc/top-exception-scope.ts";
import { virtualMachineGet } from "../../model/jsc/virtual-machine.ts";
import { i8Taken, unitTaken, usizeGiven, usizeTaken } from "../../model/outside.ts";
import { Bun__JSWrappingFunction__create } from "../../model/runtime/test-runner.ts";
import { type RefPtr, jsCellDefault2, refCountRcAssertValid_RefData2, refCountRcRef_RefData2 } from "../../ptr/index.ts";
import { ErrorKind, type RuntimeErrorError, ThrownRuntimeErrorError, jsErrorFrom, viaError } from "../error.ts";
import {
  BunTest,
  type RefData,
  type RefDataValue,
  RefDataValueKind,
  bunTestCloneActiveStrong,
  bunTestPrintError,
  callingIsVitest,
  refDataValueEntry,
  refDataValueSequence,
} from "./bun-test.ts";
import { DiffFormatter } from "./diff-format.ts";
import { printInMessage } from "./dom-format.ts";
import { type ExpectAssertions, ExpectAssertionsKind } from "./execution.ts";
import { Asked, ExpectDeferred, Pass, Question, type Settled, SettledKind, getValueOfSettled, runMatcher } from "./expect-deferred.ts";
import { EqualityTestersScope, equalityTesters } from "./expect/add-equality-testers.ts";
import { assertionCalls, currentTestName, expectedAssertionsNumber, isExpectingAssertions, testPath } from "./expect/get-state.ts";
import { EXPECTED, type Matcher, MatcherCall, NO_PARAMS } from "./expect/matcher.ts";
import { failOutsideOfATest } from "./expect/snapshots.ts";
import { jestPrettyFormatAddSnapshotSerializer, jestPrettyFormatDidOlderBunPrint, jestPrettyFormatPrintSnapshot } from "./pretty-format.ts";
import { Format, InlineSnapshotToWrite, OutcomeKind, formatIsPrettyFormat, formatMatches } from "./snapshot.ts";
import { delayMs, intervalMs } from "./vi-wait.ts";

class CustomMatcherParamsFormatterAsDisplay extends Display {
  constructor(readonly it: Gc<Ref<CustomMatcherParamsFormatter>>) {
    super();
  }

  fmt(a: Formatter): true | null {
    return this.it.value.fmt(a);
  }
}

export function jsValueIsRegExp(self: JSValue): boolean {
  return self.jsType() === JSTYPE_RegExpObject;
}

/** Prints values for the message of an error. */
export function makeFormatter(): Pinned<JscFormatter> {
  "use cold";
  const formatter = JscFormatter.new();
  formatter.quoteStrings = true;
  formatter.domPrinter = printInMessage;
  formatter.callOwnGetters = true;
  return formatter;
}

export function show(value: JSValue): (a: Formatter) => true | null {
  return (f: Formatter): true | null => {
    return jsValueToFmt(value, makeFormatter()).fmt(f);
  };
}

export function showUnquoted(value: JSValue): (a: Formatter) => true | null {
  return (f: Formatter): true | null => {
    const formatter = makeFormatter();
    formatter.quoteStrings = false;
    return jsValueToFmt(value, formatter).fmt(f);
  };
}

/** https://jestjs.io/docs/expect */
export class Expect {
  constructor(
    public flags: u8,
    /** A matcher has run since `.not` was last read, so the next `.not` is a new chain on a kept `expect()`, not `.not.not`. */
    public matcherRan: boolean,
    readonly parent: Pinned<RefPtr<RefData>> | null,
    readonly customLabel: CoreString,
  ) {}

  /** R-2 helper: read-modify-write the packed `Cell<Flags>` through `&self`. */
  updateFlags(f: (a: Ref<Flags>) => void): void {
    "use inline";
    let v: Flags = this.flags;
    const ref = new Ref<u8>(v);
    f(ref);
    v = ref.value;
    this.flags = v;
  }

  incrementExpectCallCounter(): void {
    addToExpectCallCounter(this, 1);
  }

  addToExpectCallCounter(count: i32): void {
    // not in bun:test
    const parent = this.parent;
    if (parent === null) return;
    // the test file this expect() call was for is no longer
    const buntest = parent.value.bunTest();
    if (buntest === null) return;
    using buntest2: Pinned<Rc<BunTest, BunTest>> = buntest;
    const sequence = refDataValueSequence(parent.value.phase, buntest.it.value);
    if (sequence !== null) {
      // found active sequence
      sequence.expectCallCount = saturatingAddSignedU32(sequence.expectCallCount, count);
      return;
    }
    // in concurrent group or otherwise failed to get the sequence; increment the expect call count in the reporter directly
    buntest.it.value.reporter.updateSummary(s => {
      s.expectations = saturatingAddSignedU32(s.expectations, count);
    });
  }

  bunTest(): Pinned<Rc<BunTest, BunTest>> | null {
    const parent = this.parent;
    if (parent === null) return null;
    return parent.value.bunTest();
  }

  getNot(thisValue: unknown): unknown {
    const isNewChain = this.matcherRan;
    this.matcherRan = false;
    // Vitest's `.not` only turns negation on, so its `.not.not` is still negated.
    const not = !flagsNot(this.flags) || isNewChain || isVitest(this);
    this.updateFlags(f => {
      f.value = flagsSetNot(f.value, not);
    });
    return thisValue;
  }

  getResolves(thisValue: unknown): unknown {
    if (flagsPoll(this.flags)) throw new ThrownBindgenError(jsHeapError("expect.poll() does not support .resolves"));
    const promise2 = flagsPromise_189(this.flags);
    if (promise2 === ExpectPromise.Resolves || promise2 === ExpectPromise.None) {
      this.updateFlags(f => {
        f.value = flagsSetPromise(f.value, ExpectPromise.Resolves);
      });
    } else {
      throw new ThrownBindgenError(jsHeapError("Cannot chain .resolves() after .rejects()"));
    }
    return thisValue;
  }

  getRejects(thisValue: unknown): unknown {
    if (flagsPoll(this.flags)) throw new ThrownBindgenError(jsHeapError("expect.poll() does not support .rejects"));
    const promise2 = flagsPromise_189(this.flags);
    if (promise2 === ExpectPromise.None || promise2 === ExpectPromise.Rejects) {
      this.updateFlags(f => {
        f.value = flagsSetPromise(f.value, ExpectPromise.Rejects);
      });
    } else {
      throw new ThrownBindgenError(jsHeapError("Cannot chain .rejects() after .resolves()"));
    }
    return thisValue;
  }

  /** A promise that settles the way `await value` would, or `null` if `value` isn't thenable. */
  static promiseToAwait(value: JSValue): JSObject | null {
    const promise = jsValueAsAnyPromise(value);
    if (promise !== null) {
      anyPromiseSetHandled(promise);
      if (anyPromiseStatus(promise) !== Status.Pending) return promise;
    }
    const adopted = jsPromiseCreate();
    jsPromiseSetHandled(adopted);
    jsPromiseResolve(adopted, value);
    // A thenable's `then` only runs in a microtask, so `adopted` is already fulfilled only if `value` isn't thenable.
    return jsPromiseStatus(adopted) !== Status.Fulfilled ? adopted : null;
  }

  static isAsymmetricMatcher(value: JSValue): boolean {
    if (value.isExpectCustomAsymmetricMatcher()) return true;
    if (value.isExpectAny()) return true;
    if (value.isExpectAnything()) return true;
    if (value.isExpectStringMatching()) return true;
    if (value.isExpectCloseTo()) return true;
    if (value.isExpectObjectContaining()) return true;
    if (value.isExpectStringContaining()) return true;
    if (value.isExpectArrayContaining()) return true;
    return false;
  }

  /** Called by C++ when matching with asymmetric matchers */
  static ExpectReadFlagsAndProcessPromise(
    instanceValue: JSValue,
    outFlags: Ref<u8>,
    value: Ref<JSValue>,
    anyConstructorType: Ref<u8>,
  ): boolean {
    const instance = jsValueAsClassRef<ExpectCustomAsymmetricMatcher, typeof ExpectCustomAsymmetricMatcher>(
      instanceValue,
      ExpectCustomAsymmetricMatcher,
    );
    let flags: Flags;
    if (instance !== null) {
      flags = instance.native.flags;
    } else {
      const instance = jsValueAsClassRef<ExpectAny, typeof ExpectAny>(instanceValue, ExpectAny);
      if (instance !== null) {
        anyConstructorType.value = flagsAsymmetricMatcherConstructorType(instance.native.flags);
        flags = instance.native.flags;
      } else {
        const instance = jsValueAsClassRef<ExpectAnything, typeof ExpectAnything>(instanceValue, ExpectAnything);
        if (instance !== null) {
          flags = instance.native.flags;
        } else {
          const instance = jsValueAsClassRef<ExpectStringMatching, typeof ExpectStringMatching>(instanceValue, ExpectStringMatching);
          if (instance !== null) {
            flags = instance.native.flags;
          } else {
            const instance = jsValueAsClassRef<ExpectCloseTo, typeof ExpectCloseTo>(instanceValue, ExpectCloseTo);
            if (instance !== null) {
              flags = instance.native.flags;
            } else {
              const instance = jsValueAsClassRef<ExpectObjectContaining, typeof ExpectObjectContaining>(
                instanceValue,
                ExpectObjectContaining,
              );
              if (instance !== null) {
                flags = instance.native.flags;
              } else {
                const instance = jsValueAsClassRef<ExpectStringContaining, typeof ExpectStringContaining>(
                  instanceValue,
                  ExpectStringContaining,
                );
                if (instance !== null) {
                  flags = instance.native.flags;
                } else {
                  const instance = jsValueAsClassRef<ExpectArrayContaining, typeof ExpectArrayContaining>(
                    instanceValue,
                    ExpectArrayContaining,
                  );
                  if (instance !== null) flags = instance.native.flags;
                  else flags = 0;
                }
              }
            }
          }
        }
      }
    }
    outFlags.value = flags;
    if (flagsPromise_189(flags) === ExpectPromise.None) return true;
    const received = value.value;
    const question = new Question(Asked.Promise, JSVALUE_UNDEFINED, received);
    let settled: Settled | ThrownJsError;
    try {
      settled = Pass.settled(question, () => {
        const anyPromise = Expect.promiseToAwait(received);
        return anyPromise !== null ? anyPromiseAsValue(anyPromise) : JSVALUE_UNDEFINED;
      });
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      settled = e;
    }
    const flagsPromise = flagsPromise_189(flags);
    if (
      (!(settled instanceof ThrownJsError) && settled.kind === SettledKind.Fulfilled && flagsPromise === ExpectPromise.Resolves) ||
      (!(settled instanceof ThrownJsError) && settled.kind === SettledKind.Rejected && flagsPromise === ExpectPromise.Rejects)
    ) {
      const settled2 = getValueOfSettled(settled);
      value.value = settled2;
      return true;
    }
    return false;
  }

  isInVitestTest(buntest: BunTest): boolean {
    const parent = this.parent;
    if (parent === null) return false;
    const executionSequence = refDataValueSequence(parent.value.phase, buntest);
    const test = executionSequence !== null ? executionSequence.testEntry : null;
    const entry = test ?? refDataValueEntry(parent.value.phase, buntest);
    return entry !== null && callingIsVitest(buntest.entryOf(entry).calling);
  }

  /** Whether to side with Vitest where it and Jest disagree: the running test was registered through `"vitest"`. */
  isVitest(): boolean {
    const bunTest = this.bunTest();
    if (bunTest === null) return false;
    const f = (buntest: Pinned<Rc<BunTest, BunTest>>): boolean => {
      try {
        return this.isInVitestTest(buntest.it.value);
      } finally {
        buntest.drop();
      }
    };
    return f(bunTest);
  }

  static withCall(value: JSValue, message: JSValue): JSValue {
    return call_in(value, message, null);
  }

  /** `state` is the test this `expect()` belongs to (a test context's bound `expect`). `null` means the running test. */
  static callIn(value: JSValue, message: JSValue, state: RefDataValue | null): JSValue {
    let customLabel = CoreString.EMPTY();
    if (jsValueIsString(message) || jsValueImplementsToString(message)) customLabel = jsValueToBunString(message);
    const buntest = bunTestCloneActiveStrong();
    let activeExecutionEntryRef: Pinned<RefPtr<RefData>> | null;
    if (buntest !== null) {
      let buntestLives = true;
      try {
        const currentStateData = state ?? buntest.it.value.getCurrentStateData();
        activeExecutionEntryRef = BunTest.ref(buntest, currentStateData);
      } finally {
        if (buntestLives) buntest.drop();
      }
    } else {
      activeExecutionEntryRef = null;
    }
    // The ref moves into `Expect` below and `toJs()` is infallible, so
    // there is no error path between ref creation and the wrapper taking
    // ownership.
    const expect = new Expect(/* flags */ 0, /* matcherRan */ false, /* parent */ activeExecutionEntryRef, /* customLabel */ customLabel);
    const expectJsValue = expectToJs(expect);
    capturedValueSetCached(expectJsValue, value);
    bunVm().autoGarbageCollect();
    return expectJsValue;
  }

  static callWithFlags(value: JSValue, message: JSValue, state: RefDataValue | null, flags: u8): JSValue {
    const expectJsValue = call_in(value, message, state);
    const expect = jsValueAsClassRef<Expect, typeof OfExpect>(expectJsValue, OfExpect);
    if (expect !== null) {
      expect.native.updateFlags(f => {
        f.value |= flags;
      });
    }
    return expectJsValue;
  }

  static soft(value: JSValue, message: JSValue): JSValue {
    return Expect.softIn(value, message, null);
  }

  static softIn(value: JSValue, message: JSValue, state: RefDataValue | null): JSValue {
    return Expect.callWithFlags(value, message, state, FLAGS_SOFT_MASK);
  }

  static poll(fn: JSValue, options: JSValue): JSValue {
    return Expect.pollIn(fn, options, null);
  }

  static pollIn(function_: JSValue, options: JSValue, state: RefDataValue | null): JSValue {
    if (!jsValueIsCallable(function_)) throw new ThrownJsError(jsGlobalObjectThrowInvalidArgumentTypeValue("fn", "function", function_));
    let interval: JSValue | null;
    let timeout: JSValue | null;
    let message: JSValue | null;
    if (jsValueIsObject(options)) {
      interval = jsValueGet2(options, "interval");
      timeout = jsValueGet2(options, "timeout");
      message = jsValueGet2(options, "message");
    } else if (options.isUndefined()) {
      interval = null;
      timeout = null;
      message = null;
    } else {
      throw new ThrownJsError(jsGlobalObjectThrowInvalidArgumentTypeValue("options", "object", options));
    }
    const times = JSValue.jsNumberFromInt32(intervalMs(interval) | 0);
    const times2 = JSValue.jsNumberFromInt32(delayMs(timeout, 1000) | 0);
    const expectJsValue = Expect.callWithFlags(function_, message ?? JSVALUE_UNDEFINED, state, FLAGS_PROMISE_MASK);
    resultValueSetCached(expectJsValue, jsValueCreateArrayFromSlice([times, times2]));
    return expectJsValue;
  }

  static getConstructor(): Expect {
    "use inline";
    throw new ThrownBindgenError(jsHeapError("expect() cannot be called with new"));
  }

  static callToThrow(m: Pinned<Matcher>, value: JSValue): Received {
    const vm = bunVm();
    if (!jsTypeIsFunction(value.jsType())) {
      if (m.promise() !== ExpectPromise.None) return { kind: ReceivedKind.Thrown, value };
      throw new ThrownJsError(jsGlobalObjectThrow("Expected value must be a function"));
    }
    const reported = new FirstReport(JSVALUE_ZERO, true, vm.unhandledRejectionScope());
    const question = new Question(Asked.Call, JSVALUE_UNDEFINED, value);
    const returnValueFromFunction = Pass.once(question, () => {
      using earlier = EarlierRejections.hold();
      reported.outer = vm.unhandledRejectionScope();
      vm.onUnhandledRejectionCtx = reported;
      vm.onUnhandledRejection = firstReportTake;
      const caught2 = caught(() => value.withCall(JSVALUE_UNDEFINED, []), ThrownJsError);
      let returned: JSValue;
      if (!(caught2 instanceof ThrownJsError)) {
        returned = caught2;
      } else {
        const err = caught2.error;
        returned = jsGlobalObjectTakeException(err);
      }
      reported.isCalling = false;
      failureOf(() => jsGlobalObjectHandleRejectedPromises(), ThrownJsError);
      reported.outer.withApply(vm);
      return returned;
    });
    const returnValue = Pass.once(question, () => (reported.value.isEmpty() ? returnValueFromFunction : reported.value));
    const promise = jsValueAsAnyPromise(returnValue);
    if (promise !== null) {
      const unwrapped = anyPromiseUnwrap(promise, UnwrapMode.MarkHandled);
      switch (unwrapped.kind) {
        case UnwrappedKind.Fulfilled:
          return { kind: ReceivedKind.Value, value: returnValueFromFunction };
        case UnwrappedKind.Rejected: {
          const rejected = unwrapped.value;
          // since we know for sure it rejected, we should always return the error
          return { kind: ReceivedKind.Thrown, value: jsValueToError(rejected) ?? rejected };
        }
        case UnwrappedKind.Pending: {
          // A Promise subclass can start its work in `then()`, as a `Bun.sql` query does.
          const awaited = Expect.promiseToAwait(returnValue) ?? promise;
          throw new ThrownJsError(Pass.waitFor(awaited));
        }
      }
      unreachable();
    }
    if (!returnValue.eq2(returnValueFromFunction)) {
      const existing = jsValueAsAnyPromise(returnValueFromFunction);
      if (existing !== null) anyPromiseSetHandled(existing);
    }
    const thrown = jsValueToError(returnValue) ?? jsValueToError(returnValueFromFunction);
    return thrown !== null ? { kind: ReceivedKind.Thrown, value: thrown } : { kind: ReceivedKind.Value, value: returnValueFromFunction };
  }

  static valueToSnapshot(received: Received, format: Format): JSValue {
    if (received.kind === ReceivedKind.Value) return received.value;
    const thrown = received.value;
    switch (format) {
      case Format.Vitest:
        return thrown;
      case Format.Bun:
        if (!jsValueIsAnyError(thrown)) return JSVALUE_UNDEFINED;
        return jsValueGetTruthy(thrown, "message") ?? JSVALUE_UNDEFINED;
      default:
        return Expect.messageWithCauses(thrown);
    }
  }

  /** Mirrors `_toThrowErrorMatchingSnapshot` in jest-snapshot. */
  static messageWithCauses(thrown: JSValue): JSValue {
    "use cold";
    if (!jsValueIsObject(thrown)) return JSVALUE_UNDEFINED;
    const message = jsValueGet2(thrown, "message") ?? JSVALUE_UNDEFINED;
    const cause = jsValueGet2(thrown, "cause");
    if (cause === null) return message;
    let cause2 = cause;
    const text = pinned(jsValueToBunString(message).toOwnedSlice());
    // Jest follows a `cause` cycle until the string overflows. Stop at the first repeat instead.
    const seen = filled(101, thrown);
    let count: usize = 1;
    for (;;) {
      const x = cause2;
      if (!(!subarray(seen, 0, count).some(other => other.eq2(x)) && count <= MAX_CAUSES)) break;
      let line: JSValue;
      if (jsValueIsAnyError(cause2)) line = jsValueGet2(cause2, "message") ?? JSVALUE_UNDEFINED;
      else if (jsValueIsString(cause2)) line = cause2;
      else break;
      text.addShort(0x203a65737561430an, 8);
      text.add(jsValueToBunString(line).toOwnedSlice().bytes());
      seen[count] = cause2;
      count++;
      const next = jsValueIsObject(cause2) ? jsValueGet2(cause2, "cause") : null;
      if (next !== null) cause2 = next;
      else break;
    }
    return createUtf8ForJs(text.bytes());
  }

  static trimLeadingWhitespaceForInlineSnapshot(strIn: Bytes, trimmedBuf: Bytes): TrimResult {
    let src = strIn;
    const trimmedBufLen = trimmedBuf.length;
    let dstIdx: usize = 0;
    const giveUp = new TrimResult(strIn, null, null);
    // if the line is all whitespace, trim fully
    // the first line containing a character determines the max trim count
    // read first line (should be all-whitespace)
    const firstNewline = indexOf(src, letters("\n"));
    if (firstNewline === null) return giveUp;
    for (let i = 0; i < firstNewline; i++) {
      const ch_ = src[i];
      if (ch_ !== ch(" ") && ch_ !== 9) return giveUp;
    }
    src = src.subarray(firstNewline + 1);
    // read first real line and get indent
    const indentLen =
      positionFrom(0, src.length, i => {
        const ch_ = src[i];
        return ch_ !== ch(" ") && ch_ !== 9;
      }) ?? src.length;
    const indentStr = src.subarray(0, indentLen);
    // no indent to trim; save time
    if (indentLen === 0) return new TrimResult(strIn, indentStr, indentStr);
    // we're committed now
    trimmedBuf[dstIdx] = 10;
    dstIdx++;
    src = src.subarray(indentLen);
    const nl = indexOf(src, letters("\n"));
    if (nl === null) return new TrimResult(strIn, indentStr, indentStr);
    const secondNewline = nl + 1;
    trimmedBuf.set(src.subarray(0, secondNewline), dstIdx);
    src = src.subarray(secondNewline);
    dstIdx += secondNewline;
    while (src.length !== 0) {
      // try read indent
      const maxIndentLen = Math.min(src.length, indentLen);
      const lineIndentLen =
        positionFrom(0, maxIndentLen, i => {
          const ch_ = src[i];
          return ch_ !== ch(" ") && ch_ !== 9;
        }) ?? maxIndentLen;
      src = src.subarray(lineIndentLen);
      if (lineIndentLen < maxIndentLen) {
        if (src.length === 0) break;
        if (src[0] === 10) {
          // this line has less indentation than the first line, but it's empty so that's okay.
          trimmedBuf[dstIdx] = 10;
          src = src.subarray(1);
          dstIdx++;
          continue;
        }
        // this line had less indentation than the first line, but wasn't empty. give up.
        return new TrimResult(strIn, indentStr, indentStr);
      }
      // this line has the same or more indentation than the first line. copy it.
      const n = indexOf(src, letters("\n"));
      if (n === null) {
        // this is the last line. if it's not all whitespace, give up
        for (const ch_ of src) if (ch_ !== ch(" ") && ch_ !== 9) return new TrimResult(strIn, indentStr, indentStr);
        // perfect; done
        break;
      }
      const lineNewline: usize = n + 1;
      trimmedBuf.set(src.subarray(0, lineNewline), dstIdx);
      src = src.subarray(lineNewline);
      dstIdx += lineNewline;
    }
    // there has to have been at least a single newline to get here
    const c = immutableLastIndexOfChar(strIn, 10);
    if (c === null) return new TrimResult(strIn, indentStr, indentStr);
    const endIndent = c + 1;
    for (let i = endIndent; i < strIn.length; i++) {
      const c = strIn[i];
      // we already checked, but the last line is not all whitespace again
      if (c !== ch(" ") && c !== 9) return new TrimResult(strIn, indentStr, indentStr);
    }
    // done
    // equivalent to trimmed_buf[0 .. trimmed_buf.len - dst.len]; with index tracking dst.len == trimmed_buf_len - dst_idx
    return new TrimResult(trimmedBuf.subarray(0, trimmedBufLen - (trimmedBufLen - dstIdx)), indentStr, strIn.subarray(endIndent));
  }

  static inlineSnapshot(m: Pinned<Matcher>, received: Received, propertyMatchers: JSValue | null, result: Bytes | null): JSValue {
    const this_ = m.call.expect;
    // jest counts inline snapshots towards the snapshot counter for some reason
    const runner = JestRunner();
    if (runner === null) return failOutsideOfATest(m, false);
    const update = runner.withSnapshots(snapshots => snapshots.updateSnapshots);
    // An inline snapshot has no file header naming its format, so go by the module the test was registered through.
    const vitest = isVitest(this_);
    const format = vitest ? Format.Vitest : Format.Bun;
    const prettyValue = pinned(new Buf());
    const [shown, sameAsOlderBun]: [JSValue, boolean] = Expect.matchAndFmtSnapshot(
      m,
      Expect.valueToSnapshot(received, format),
      propertyMatchers,
      prettyValue,
      format,
    );
    let kept2: Pinned<Rc<BunTest, BunTest>> | null | null = null;
    let holds: boolean;
    try {
      const made = this_.bunTest();
      kept2 = made;
      holds = made !== null;
    } finally {
      if (kept2 !== null) {
        if (kept2 !== null) kept2.drop();
      }
    }
    if (holds) {
      let buf: [Pinned<Buf>, usize] | ThrownRuntimeErrorError;
      try {
        buf = runner.withSnapshots<[Pinned<Buf>, usize]>(snapshots => {
          const format = snapshots.formatOf(this_);
          return snapshots.addCount(this_, format, NOTHING);
        });
      } catch (e) {
        if (!(e instanceof ThrownRuntimeErrorError)) throw e;
        buf = e;
      }
      if (!!(buf instanceof ThrownRuntimeErrorError)) {
        if (!(
          buf instanceof ThrownRuntimeErrorError &&
          (buf.error.kind === ErrorKind.NoTest ||
            buf.error.kind === ErrorKind.SnapshotInConcurrentGroup ||
            buf.error.kind === ErrorKind.TestNotActive)
        )) {
          if (!(
            buf instanceof ThrownRuntimeErrorError &&
            (buf.error.kind === ErrorKind.FailedToOpenSnapshotFile || buf.error.kind === ErrorKind.ParseError)
          )) {
            if (!(buf instanceof ThrownRuntimeErrorError)) unreachable();
            const err: RuntimeErrorError = buf.error;
            // Inline snapshots don't need the snapshot file, so leave these errors to a matcher that does.
            throw new ThrownJsError(this_.throwSnapshotError(err, NOTHING));
          }
        }
      }
    }
    let startIndent: Bytes | null = null;
    let endIndent: Bytes | null = null;
    if (result !== null) {
      const buf = pinned(Buf.filled(result.length, 0));
      const trimRes = Expect.trimLeadingWhitespaceForInlineSnapshot(result, buf.bytes());
      if (formatMatches(format, trimRes.trimmed, prettyValue.bytes())) {
        runner.withSnapshotsASnapshotsVoid(snapshots => {
          snapshots.passed++;
        });
        return m.pass();
      }
      if (update) {
        runner.withSnapshotsASnapshotsVoid(snapshots => {
          snapshots.passed++;
        });
        const trimResStartIndent = trimRes.startIndent;
        startIndent = trimResStartIndent !== null ? kept(trimResStartIndent) : null;
        // Jest and Vitest print a plain value identically, so trying one covers both.
        const trimResEndIndent = trimRes.endIndent;
        endIndent = trimResEndIndent !== null ? kept(trimResEndIndent) : null;
      } else {
        if (
          Expect.wasWrittenByAnother(
            received.kind === ReceivedKind.Value && vitest
              ? []
              : (received.kind === ReceivedKind.Value && !vitest) || (received.kind === ReceivedKind.Thrown && vitest)
                ? [Format.Jest]
                : [Format.Jest, Format.Vitest],
            !sameAsOlderBun || propertyMatchers !== null,
            received,
            shown,
            propertyMatchers,
            trimRes.trimmed,
          )
        ) {
          runner.withSnapshotsASnapshotsVoid(snapshots => {
            snapshots.passed++;
          });
          return m.pass();
        }
        runner.withSnapshotsASnapshotsVoid(snapshots => {
          snapshots.failed++;
        });
        const diff = DiffFormatter.fromStrings(prettyValue.bytes(), trimRes.trimmed, false);
        throw new ThrownJsError(m.withParams(EXPECTED).fail(`${displayed(diff)}\n`));
      }
    }
    if (isCi() && !update) {
      // Only creating new snapshots can reach here (updating with mismatches errors earlier with diff)
      throw new ThrownJsError(
        enableAnsiColorsStderr()
          ? m
              .withParams(NO_PARAMS)
              .fail(
                `\u001b[1mMatcher error\u001b[0m: Inline snapshot creation is disabled in CI environments unless --update-snapshots is used.\nTo override, set the environment variable CI=false.\n\nReceived: ${asUtf8(prettyValue.bytes())}`,
              )
          : m
              .withParams(NO_PARAMS)
              .fail(
                `Matcher error: Inline snapshot creation is disabled in CI environments unless --update-snapshots is used.\nTo override, set the environment variable CI=false.\n\nReceived: ${asUtf8(prettyValue.bytes())}`,
              ),
      );
    }
    const buntest = this_.bunTest();
    if (buntest === null) return failOutsideOfATest(m, false);
    let buntestLives = true;
    try {
      const srcloc = ExpectDeferred.callSite(m.call.this_) ?? jsGlobalObjectGetCallerSrcLoc();
      const path = buntest.it.value.file.path;
      if (!srcloc.str.eqlUtf8(path)) {
        throw new ThrownJsError(
          enableAnsiColorsStderr()
            ? m
                .withParams(NO_PARAMS)
                .fail(
                  `\u001b[1mMatcher error\u001b[0m: Inline snapshot matchers must be called from the test file:\n  Expected to be called from file: \u001b[32m${debugText(latin1(path))}\u001b[0m\n  ${m.name} called from file: \u001b[31m${debugText(latin1(utf8BytesSlice(srcloc.str.toUtf8())))}\u001b[0m\n`,
                )
            : m
                .withParams(NO_PARAMS)
                .fail(
                  `Matcher error: Inline snapshot matchers must be called from the test file:\n  Expected to be called from file: ${debugText(latin1(path))}\n  ${m.name} called from file: ${debugText(latin1(utf8BytesSlice(srcloc.str.toUtf8())))}\n`,
                ),
        );
      }
      const toWrite = pinned(
        new InlineSnapshotToWrite(
          u64(srcloc.line),
          u64(srcloc.column),
          prettyValue.bytes(),
          /* hasMatchers */ propertyMatchers !== null,
          /* isAdded */ result === null,
          /* kind */ bytesOf(m.name),
          startIndent,
          endIndent,
          vitest,
        ),
      );
      try {
        runner.withSnapshotsASnapshotsVoid(snapshots => {
          snapshots.addInlineSnapshotToWrite(buntest.it.value.file, toWrite);
        });
      } catch (e) {
        if (!(e instanceof ThrownRuntimeErrorError)) throw e;
        throw new ThrownJsError(jsErrorFrom(e.error));
      }
      return m.pass();
    } finally {
      if (buntestLives) buntest.drop();
    }
  }

  static wasWrittenByAnother(
    formats: Lasting<Format[]>,
    orOlderBun: boolean,
    received: Received,
    withMatchers: JSValue,
    propertyMatchers: JSValue | null,
    saved: Bytes,
  ): boolean {
    "use cold";
    const all: Lasting<(Format | null)[]> = orOlderBun ? [null] : [];
    for (const format of all) {
      let isIt: boolean | ThrownJsError;
      try {
        const f = (): boolean => {
          const value = Expect.valueToSnapshot(received, format ?? Format.Bun);
          // Older Bun wrote the matchers into the object in place, which didn't stick for getters or frozen objects.
          if (format === null)
            return (
              (propertyMatchers !== null && jestPrettyFormatDidOlderBunPrint(withMatchers, saved)) ||
              jestPrettyFormatDidOlderBunPrint(value, saved)
            );
          const printed = pinned(new Buf());
          jestPrettyFormatPrintSnapshot(value, propertyMatchers, printed, format);
          return isSame(printed.bytes(), saved);
        };
        isIt = f();
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        isIt = e;
      }
      if (!(isIt instanceof ThrownJsError) && isIt) return true;
      if (!(!(isIt instanceof ThrownJsError) && !isIt)) {
        if (!(isIt instanceof ThrownJsError && isIt.error === JsError.Thrown && jsGlobalObjectClearExceptionExceptTermination())) {
          if (!(isIt instanceof ThrownJsError)) unreachable();
          const err = isIt.error;
          throw new ThrownJsError(err);
        }
      }
    }
    for (const format of formats) {
      const format2: Format | null = format;
      let isIt: boolean | ThrownJsError;
      try {
        const f = (): boolean => {
          const value = Expect.valueToSnapshot(received, format2 ?? Format.Bun);
          if (format2 === null)
            return (
              (propertyMatchers !== null && jestPrettyFormatDidOlderBunPrint(withMatchers, saved)) ||
              jestPrettyFormatDidOlderBunPrint(value, saved)
            );
          const printed = pinned(new Buf());
          jestPrettyFormatPrintSnapshot(value, propertyMatchers, printed, format2);
          return isSame(printed.bytes(), saved);
        };
        isIt = f();
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        isIt = e;
      }
      if (!(isIt instanceof ThrownJsError) && isIt) return true;
      if (!(!(isIt instanceof ThrownJsError) && !isIt)) {
        if (!(isIt instanceof ThrownJsError && isIt.error === JsError.Thrown && jsGlobalObjectClearExceptionExceptTermination())) {
          if (!(isIt instanceof ThrownJsError)) unreachable();
          const err = isIt.error;
          throw new ThrownJsError(err);
        }
      }
    }
    return false;
  }

  /** Returns `value` with `propertyMatchers` substituted in, and `print_snapshot`'s result. */
  static matchAndFmtSnapshot(
    m: Pinned<Matcher>,
    value: JSValue,
    propertyMatchers: JSValue | null,
    prettyValue: Pinned<Buf>,
    format: Format,
  ): [JSValue, boolean] {
    let shown = value;
    if (propertyMatchers !== null) {
      if (!jsValueIsObject(value))
        throw new ThrownJsError(
          enableAnsiColorsStderr()
            ? m.fail(
                "\u001b[1mMatcher error: \u001b[31mreceived\u001b[0m values must be an object when the matcher has \u001b[32mproperties\u001b[0m\n",
              )
            : m.fail("Matcher error: received values must be an object when the matcher has properties\n"),
        );
      const [matched, withMatchers]: [boolean, JSValue] = value.jestDeepMatch(propertyMatchers, true);
      if (!matched) {
        // TODO: print diff with properties from propertyMatchers
        let error: JsError;
        const withParams = m.withParams(["propertyMatchers", "\u001b[32mpropertyMatchers\u001b[0m"]);
        error = withParams.fail(
          tinted(
            enableAnsiColorsStderr(),
            c =>
              `Expected ${c.green}propertyMatchers${c.r} to match properties from received object\n\nReceived: ${formatted(f => showUnquoted(value)(f))}\n`,
          ),
        );
        throw new ThrownJsError(error);
      }
      shown = withMatchers;
    }
    const printed = formatIsPrettyFormat(format) ? value : shown;
    const sameAsOlderBun = jestPrettyFormatPrintSnapshot(printed, propertyMatchers, prettyValue, format);
    return [shown, sameAsOlderBun];
  }

  static snapshot(m: Pinned<Matcher>, received: Received, propertyMatchers: JSValue | null, hint: Bytes): JSValue {
    const this_ = m.call.expect;
    const runner = JestRunner();
    if (runner === null) return failOutsideOfATest(m, true);
    const prettyValue = pinned(new Buf());
    const format = caught(() => runner.withSnapshots(snapshots => snapshots.formatOf(this_)), ThrownRuntimeErrorError);
    if (format instanceof ThrownRuntimeErrorError) {
      const err = format.error;
      throw new ThrownJsError(this_.throwSnapshotError(err, prettyValue.bytes()));
    }
    const [shown, sameAsOlderBun]: [JSValue, boolean] = Expect.matchAndFmtSnapshot(
      m,
      Expect.valueToSnapshot(received, format),
      propertyMatchers,
      prettyValue,
      format,
    );
    const result2 = caught(
      () => runner.withSnapshots(snapshots => snapshots.matchOrWrite(this_, prettyValue.bytes(), hint)),
      ThrownRuntimeErrorError,
    );
    if (!(result2 instanceof ThrownRuntimeErrorError) && (result2.kind === OutcomeKind.Passed || result2.kind === OutcomeKind.Written))
      return m.pass();
    if (!(result2 instanceof ThrownRuntimeErrorError) && result2.kind === OutcomeKind.Mismatch) {
      const saved = result2.saved;
      if (
        runner.withSnapshots(snapshots => snapshots.mayHoldEntriesOfBun()) &&
        Expect.wasWrittenByAnother([], !sameAsOlderBun || propertyMatchers !== null, received, shown, propertyMatchers, saved)
      ) {
        runner.withSnapshotsASnapshotsVoid(snapshots => {
          snapshots.passed++;
        });
        return m.pass();
      }
      runner.withSnapshotsASnapshotsVoid(snapshots => {
        snapshots.failed++;
      });
      const diff = DiffFormatter.fromStrings(prettyValue.bytes(), saved, false);
      throw new ThrownJsError(m.withParams(EXPECTED).fail(`${displayed(diff)}\n`));
    }
    if (!(result2 instanceof ThrownRuntimeErrorError)) unreachable();
    const err = result2.error;
    throw new ThrownJsError(this_.throwSnapshotError(err, prettyValue.bytes()));
  }

  throwSnapshotError(err: RuntimeErrorError, prettyValue: Bytes): JsError {
    "use cold";
    const buntest = this.bunTest();
    if (buntest === null) return jsGlobalObjectThrow("Snapshot matchers cannot be used outside of a test");
    using buntest2: Pinned<Rc<BunTest, BunTest>> = buntest;
    const testFilePath = buntest.it.value.file.path;
    switch (err.kind) {
      case ErrorKind.FailedToOpenSnapshotFile:
        return jsGlobalObjectThrow(`Failed to open snapshot file for test file: ${asUtf8(testFilePath)}`);
      case ErrorKind.FailedToMakeSnapshotDirectory:
        return jsGlobalObjectThrow(`Failed to make snapshot directory for test file: ${asUtf8(testFilePath)}`);
      case ErrorKind.FailedToWriteSnapshotFile:
        return jsGlobalObjectThrow(`Failed write to snapshot file: ${asUtf8(testFilePath)}`);
      case ErrorKind.SyntaxError:
      case ErrorKind.ParseError:
        return jsGlobalObjectThrow(`Failed to parse snapshot file for: ${asUtf8(testFilePath)}`);
      case ErrorKind.SnapshotCreationNotAllowedInCI: {
        const snapshotName = buntest.it.value.reporter.jest.withSnapshots(snapshots => {
          const old = snapshots.lastErrorSnapshotName;
          snapshots.lastErrorSnapshotName = null;
          return old;
        });
        if (snapshotName !== null) {
          return jsGlobalObjectThrow(
            `Snapshot creation is disabled in CI environments unless --update-snapshots is used\nTo override, set the environment variable CI=false.\n\nSnapshot name: "${asUtf8(snapshotName)}"\nReceived: ${asUtf8(prettyValue)}`,
          );
        }
        return jsGlobalObjectThrow(
          `Snapshot creation is disabled in CI environments unless --update-snapshots is used\nTo override, set the environment variable CI=false.\n\nReceived: ${asUtf8(prettyValue)}`,
        );
      }
      case ErrorKind.SnapshotInConcurrentGroup:
        return jsGlobalObjectThrow("Snapshot matchers are not supported in concurrent tests");
      case ErrorKind.TestNotActive:
        return jsGlobalObjectThrow("Snapshot matchers are not supported after the test has finished executing");
      default:
        return jsGlobalObjectThrow(`Failed to snapshot value: ${asUtf8(prettyValue)}`);
    }
  }

  static getStaticNot(): unknown {
    let flags: Flags = 0;
    flags = flagsSetNot(flags, true);
    return intoJs(new ExpectStatic(flags), ExpectStatic);
  }

  static getStaticResolvesTo(): unknown {
    let flags: Flags = 0;
    flags = flagsSetPromise(flags, ExpectPromise.Resolves);
    return intoJs(new ExpectStatic(flags), ExpectStatic);
  }

  static getStaticRejectsTo(): unknown {
    let flags: Flags = 0;
    flags = flagsSetPromise(flags, ExpectPromise.Rejects);
    return intoJs(new ExpectStatic(flags), ExpectStatic);
  }

  static any(constructor_: JSValue): JSValue {
    return ExpectAny.create(0, constructor_);
  }

  static anything(): JSValue {
    return ExpectAnything.create(0);
  }

  static closeTo(number: JSValue, precision: JSValue): JSValue {
    return ExpectCloseTo.create(0, number, precision);
  }

  static objectContaining(object: JSValue): JSValue {
    return ExpectObjectContaining.create(0, object);
  }

  static stringContaining(string_: JSValue): JSValue {
    return ExpectStringContaining.create(0, string_);
  }

  static stringMatching(test: JSValue): JSValue {
    return ExpectStringMatching.create(0, test);
  }

  static arrayContaining(array: JSValue): JSValue {
    return ExpectArrayContaining.create(0, array);
  }

  /** `expect.toSatisfy(predicate, message?)`. As in Vitest, it's what `expect.extend({ toSatisfy })` would add. */
  static staticToSatisfy(args: Lasting<JSValue[]>): JSValue {
    return Expect.toSatisfyMatcher(0, args);
  }

  static toSatisfyMatcher(flags: Flags, args: Lasting<JSValue[]>): JSValue {
    if (!(args.length > 0 && jsValueIsCallable(args[0])))
      throw new ThrownJsError(
        enableAnsiColorsStderr()
          ? jsGlobalObjectThrow(
              "\u001b[2mexpect.\u001b[0mtoSatisfy\u001b[2m(\u001b[0mpredicate\u001b[2m, message?)\u001b[0m\n\nExpected a function\n",
            )
          : jsGlobalObjectThrow("expect.toSatisfy(predicate, message?)\n\nExpected a function\n"),
      );
    const utils = ExpectMatcherUtils.singleton();
    const satisfyGetCached = toSatisfyGetCached(utils);
    let matcherFn: JSValue;
    if (satisfyGetCached !== null) {
      matcherFn = satisfyGetCached;
    } else {
      const matcherFn2 = jsFunctionCreate("toSatisfy", Bun__Expect__toSatisfyAsCustomMatcher, 2, CreateJSFunctionOptions.default());
      toSatisfySetCached(utils, matcherFn2);
      matcherFn = matcherFn2;
    }
    return ExpectCustomAsymmetricMatcher.createWith(flags, args, matcherFn);
  }

  static toSatisfyAsCustomMatcher(received: JSValue, predicate: JSValue): JSValue {
    const pass = jsValueToBoolean(predicate.withCall(JSVALUE_UNDEFINED, [received]));
    const result = jsValueCreateEmptyObject(1);
    jsValuePut<Bytes>(result, letters("pass"), jsValueFromBoolean(pass));
    return result;
  }

  /** Implements `expect.extend({ ... })` */
  static extend(matchers: JSValue): void {
    const matchersToRegister = matchers.getObject();
    if (matchersToRegister === null)
      throw new ThrownJsError(
        enableAnsiColorsStderr()
          ? jsGlobalObjectThrow(
              "\u001b[2mexpect.\u001b[0mextend\u001b[2m(\u001b[0mmatchers\u001b[2m)\u001b[0m\n\nExpected an object containing matchers\n",
            )
          : jsGlobalObjectThrow("expect.extend(matchers)\n\nExpected an object containing matchers\n"),
      );
    const expectProto = JSValue.taken(callInternal("Expect__getPrototype", []));
    const expectConstructor = jsExpectGetConstructor();
    const expectStaticProto = JSValue.taken(callInternal("ExpectStatic__getPrototype", []));
    const iter = pinned(
      JSPropertyIterator.init(
        matchersToRegister,
        new JSPropertyIteratorOptions(
          /* skipEmptyName */ false,
          /* includeValue */ true,
          /* ownPropertiesOnly */ false,
          /* onlyNonIndexProperties */ false,
        ),
      ),
    );
    for (let item = iter.next(); item !== null; item = iter.next()) {
      const [matcherName, matcherFn] = item;
      if (!jsTypeIsFunction(matcherFn.jsType())) {
        // `import * as matchers` from a CommonJS package adds these two keys.
        if (matcherName.eqAscii(letters("default")) || matcherName.eqAscii(letters("__esModule"))) continue;
        const typeName = matcherFn.isNull() ? stringViewStatic("null") : matcherFn.jsTypeString();
        throw new ThrownJsError(
          jsGlobalObjectThrowInvalidArguments(
            `expect.extend: \`${displayed(matcherName)}\` is not a valid matcher. Must be a function, is "${displayed(typeName)}"`,
          ),
        );
      }
      // Mutate the Expect/ExpectStatic prototypes/constructor with new instances of JSCustomExpectMatcherFunction.
      // Even though they point to the same native functions for all matchers,
      // multiple instances are created because each instance will hold the matcher_fn as a property
      const wrapperFn = Bun__JSWrappingFunction__create(matcherName, Bun__Expect__applyCustomMatcher, matcherFn);
      jsValuePutMayBeIndex(expectProto, matcherName, wrapperFn);
      jsValuePutMayBeIndex(expectConstructor, matcherName, wrapperFn);
      jsValuePutMayBeIndex(expectStaticProto, matcherName, wrapperFn);
    }
    bunVm().autoGarbageCollect();
  }

  static throwInvalidMatcherError(matcherName: CoreString, result: JSValue): JsError {
    "use cold";
    const err = jsGlobalObjectCreateErrorInstance(
      `Unexpected return from matcher function \`${formatted(f => matcherName.fmt2(f))}\`.\nMatcher functions should return an object in the following format:\n  {message?: string | function, pass: boolean}\n'${formatted(f => show(result)(f))}' was returned`,
    );
    const name = caught(() => stringToJs(CoreString.staticString("InvalidMatcherError")), ThrownJsError);
    if (!(name instanceof ThrownJsError)) {
      jsValuePut<Bytes>(err, letters("name"), name);
    } else {
      // An exception (e.g. OOM) is already pending from to_js; propagate it
      // instead of throwing the partially-constructed error.
      return name.error;
    }
    return jsGlobalObjectThrowValue(err);
  }

  /** Runs `call(&[received, ...rest])` with the args visible to the GC, since a `Vec` alone wouldn't root them. */
  static withMatcherArgs(
    received: JSValue,
    restLen: usize,
    rest: (a: usize) => JSValue,
    call: (a: Lasting<JSValue[]>) => boolean,
  ): boolean {
    if (restLen < ON_STACK) {
      const args = filled(8, JSVALUE_UNDEFINED);
      args[0] = received;
      const to = restLen + 1;
      const count = to - 1;
      for (let index = 0; index < count; index++) {
        const next = rest(index);
        args[1 + index] = next;
      }
      return call(subarray(args, 0, restLen + 1));
    }
    return newMarkedArgumentBuffer<boolean>(roots => {
      const args = pinned(roomy<JSValue>(saturatingAddUsize(restLen, 1)));
      markedArgumentBufferAppend(roots, received);
      args.push(received);
      for (let index = 0; index < restLen; index++) {
        const arg = rest(index);
        markedArgumentBufferAppend(roots, arg);
        args.push(arg);
      }
      return call(args.all());
    });
  }

  /**
   * Execute the custom matcher for the given args (the left value + the args passed to the matcher call).
   * This function is called both for symmetric and asymmetric matching.
   * If silent=false, throws an exception in JS if the matcher result didn't result in a pass (or if the matcher result is invalid).
   */
  static executeCustomMatcher(
    customLabel: CoreString,
    matcherName: CoreString,
    matcherFn: JSValue,
    who: JSValue,
    args: Lasting<JSValue[]>,
    flags: Flags,
    parent: Pinned<RefPtr<RefData>> | null,
    silent: boolean,
  ): boolean {
    // call the custom matcher implementation
    const what = args.length > 0 ? args[0] : JSVALUE_UNDEFINED;
    const returned = Pass.onceInline(new Question(Asked.Matcher, who, what), () =>
      matcherFn.withCall(
        new ExpectMatcherContext(
          flags,
          parent !== null ? parent.clone_2(refCountRcAssertValid_RefData2, refCountRcRef_RefData2) : null,
        ).toJs(),
        args,
      ),
    );
    let error = returned;
    // support for async matcher results
    const promise = jsValueAsAnyPromise(returned);
    if (promise !== null) {
      anyPromiseSetHandled(promise);
      if (anyPromiseStatus(promise) === Status.Pending) throw new ThrownJsError(Pass.waitFor(promise));
      error = anyPromiseResult(promise);
      switch (anyPromiseStatus(promise)) {
        case Status.Pending:
          unreachable();
        case Status.Fulfilled:
          break;
        default:
          bunTestPrintError(virtualMachineGet(), error, null);
          throw new ThrownJsError(
            jsGlobalObjectThrow(`Matcher \`${formatted(f => matcherName.fmt2(f))}\` returned a promise that rejected`),
          );
      }
    }
    let pass: boolean = false;
    let message = JSVALUE_UNDEFINED;
    // Parse and validate the custom matcher result, which should conform to: { pass: boolean, message?: () => string }
    let isValid: boolean;
    block: {
      if (jsValueIsObject(error)) {
        const passValue = jsValueGet2(error, "pass");
        if (passValue !== null) {
          pass = jsValueToBoolean(passValue);
          const messageValue = jsValueFastGet(error, BUILTIN_NAME_Message);
          if (messageValue !== null) {
            if (!jsValueIsString(messageValue) && !jsValueIsCallable(messageValue)) {
              isValid = false;
              break block;
            }
            message = messageValue;
          }
          isValid = true;
          break block;
        }
      }
      isValid = false;
    }
    if (!isValid) throw new ThrownJsError(Expect.throwInvalidMatcherError(matcherName, error));
    if (flagsNot(flags)) pass = !pass;
    if (pass || silent) return pass;
    // handle failure
    // Pass the global object itself as `this`.
    if (jsValueIsCallable(message)) message = jsValueCallWithGlobalThis(message, []);
    const messageText = jsValueToBoolean(message)
      ? jsValueToBunString(message)
      : CoreString.staticString("No message was specified for this matcher.");
    // Like Jest and Vitest, don't prepend a signature. Matchers add their own with `this.utils.matcherHint()`.
    const jsError = customLabel.isEmpty()
      ? jsGlobalObjectThrow(formatted(f => messageText.fmt2(f)))
      : jsGlobalObjectThrow(`${formatted(f => customLabel.fmt2(f))}\n\n${formatted(f => messageText.fmt2(f))}`);
    throw new ThrownJsError(jsError);
  }

  /**
   * Function that is run for either `expect.myMatcher()` call or `expect().myMatcher` call,
   * and we can known which case it is based on if the `this` value is an instance of Expect
   */
  static applyCustomMatcher(thisValue: JSValue, callee: JSValue, args: Lasting<JSValue[]>): JSValue {
    bunVm().autoGcOnDrop();
    const arguments_ = args;
    // try to retrieve the Expect instance
    const expect = jsValueAsClassRef<Expect, typeof OfExpect>(thisValue, OfExpect);
    if (expect === null) {
      // if no Expect instance, assume it is a static call (`expect.myMatcher()`), so create an ExpectCustomAsymmetricMatcher instance
      const matcherFn = Expect.customMatcherFn(callee);
      return ExpectCustomAsymmetricMatcher.create(thisValue, arguments_, matcherFn);
    }
    // if we got an Expect instance, then it's a non-static call (`expect().myMatcher`),
    // so now execute the symmetric matching
    const call = MatcherCall.new(expect.native, thisValue, callee, arguments_);
    return runMatcher(expect.native, call, call => Expect.customMatcher(call));
  }

  static customMatcherFn(func: JSValue): JSValue {
    const matcherFn = getCustomMatcherFn(func) ?? JSVALUE_UNDEFINED;
    if (!jsTypeIsFunction(matcherFn.jsType()))
      throw new ThrownJsError(
        jsGlobalObjectThrow("Internal consistency error: failed to retrieve the matcher function for a custom matcher!"),
      );
    return matcherFn;
  }

  static customMatcher(call: MatcherCall): JSValue {
    const expect = call.expect;
    const matcherFn = Expect.customMatcherFn(call.callee);
    // retrieve the matcher name
    const matcherName = jsValueGetName(matcherFn);
    const matcherParams = new CustomMatcherParamsFormatter(enableAnsiColorsStderr(), matcherFn);
    const value = call.received(new StringStringAsDisplay(matcherName), new CustomMatcherParamsFormatterAsDisplay(boxed(matcherParams)));
    expect.incrementExpectCallCounter();
    const args = call.arguments_;
    Expect.withMatcherArgs(
      value,
      args.length,
      index => args[index],
      matcherArgs =>
        Expect.executeCustomMatcher(expect.customLabel, matcherName, matcherFn, matcherFn, matcherArgs, call.flags, expect.parent, false),
    );
    return call.this_;
  }

  static addSnapshotSerializer(serializer: JSValue): void {
    jestPrettyFormatAddSnapshotSerializer(serializer);
  }

  static hasAssertions(): void {
    Expect.hasAssertionsIn(null);
  }

  static hasAssertionsIn(state: RefDataValue | null): void {
    bunVm().autoGcOnDrop();
    const buntest = bunTestCloneActiveStrong();
    if (buntest === null) throw new ThrownJsError(jsGlobalObjectThrow("expect.assertions() must be called within a test"));
    let buntestLives = true;
    try {
      const stateData = state ?? buntest.it.value.getCurrentStateData();
      const execution = refDataValueSequence(stateData, buntest.it.value);
      if (execution === null)
        throw new ThrownJsError(
          jsGlobalObjectThrow(
            "expect.assertions() is not supported in the describe phase, in concurrent tests, between tests, or after test execution has completed",
          ),
        );
      if (execution.expectAssertions.kind !== ExpectAssertionsKind.Exact) {
        execution.expectAssertions = { kind: ExpectAssertionsKind.AtLeastOne } as ExpectAssertions;
      }
      return;
    } finally {
      if (buntestLives) buntest.drop();
    }
  }

  static assertions(expected: JSValue): void {
    Expect.assertionsIn(expected, null);
  }

  static assertionsIn(expected: JSValue, state: RefDataValue | null): void {
    bunVm().autoGcOnDrop();
    const expected2 = u32OfFloat(Expect.nonNegativeInteger(expected, 0xffffffff));
    const buntest = bunTestCloneActiveStrong();
    if (buntest === null) throw new ThrownJsError(jsGlobalObjectThrow("expect.assertions() must be called within a test"));
    let buntestLives = true;
    try {
      const stateData = state ?? buntest.it.value.getCurrentStateData();
      const execution = refDataValueSequence(stateData, buntest.it.value);
      if (execution === null)
        throw new ThrownJsError(
          jsGlobalObjectThrow(
            "expect.assertions() is not supported in the describe phase, in concurrent tests, between tests, or after test execution has completed",
          ),
        );
      execution.expectAssertions = { kind: ExpectAssertionsKind.Exact, value: expected2 } as ExpectAssertions;
      return;
    } finally {
      if (buntestLives) buntest.drop();
    }
  }

  static nonNegativeInteger(value: JSValue, max: number): number {
    const number = jsValueGetNumber(value);
    if (number !== null && numberRound(+number) === number && number >= 0 && number <= max) return number;
    throw new ThrownJsError(jsGlobalObjectThrow(`Expected value must be a non-negative integer: ${formatted(f => show(value)(f))}`));
  }

  static unreachable(message: JSValue): void {
    if (message.isUndefinedOrNull()) {
      const errorValue = jsGlobalObjectCreateErrorInstance("reached unreachable code");
      jsValuePut<Bytes>(errorValue, letters("name"), stringToJs(CoreString.staticString("UnreachableError")));
      throw new ThrownJsError(jsGlobalObjectThrowValue(errorValue));
    }
    if (jsValueIsString(message)) {
      const errorValue = stringToErrorInstance(jsValueToBunString(message));
      jsValuePut<Bytes>(errorValue, letters("name"), stringToJs(CoreString.staticString("UnreachableError")));
      throw new ThrownJsError(jsGlobalObjectThrowValue(errorValue));
    }
    throw new ThrownJsError(jsGlobalObjectThrowValue(message));
  }
}

export const enum ExpectPromise {
  None,
  Resolves,
  Rejects,
}

const enum AsymmetricMatcherConstructorType {
  None,
  Symbol,
  String,
  Object,
  Array,
  BigInt,
  Boolean,
  Number,
  Promise,
  InstanceOf,
}

function asymmetricMatcherConstructorTypeFromJs(value: JSValue): AsymmetricMatcherConstructorType {
  // C++ side opens `DECLARE_THROW_SCOPE` and returns -1 ⟺ threw; under
  // `BUN_JSC_validateExceptionChecks=1` its dtor sets `m_needExceptionCheck`, so
  // open a validation scope here and assert the sentinel/exception biconditional
  // (`AsymmetricMatcherConstructorType__fromJS` is `zero_is_throw`-shaped
  // with -1 as the sentinel).
  switch (i8Taken(AsymmetricMatcherConstructorType__fromJS(value.given()))) {
    case -1:
      throw new ThrownJsError(JsError.Thrown);
    case 1:
      return AsymmetricMatcherConstructorType.Symbol;
    case 2:
      return AsymmetricMatcherConstructorType.String;
    case 3:
      return AsymmetricMatcherConstructorType.Object;
    case 4:
      return AsymmetricMatcherConstructorType.Array;
    case 5:
      return AsymmetricMatcherConstructorType.BigInt;
    case 6:
      return AsymmetricMatcherConstructorType.Boolean;
    case 7:
      return AsymmetricMatcherConstructorType.Number;
    case 8:
      return AsymmetricMatcherConstructorType.Promise;
    case 9:
      return AsymmetricMatcherConstructorType.InstanceOf;
    default:
      // C++ contract: any non-(-1) value is one of the above; treat
      // 0 (and any future unknown) as `null` rather than UB.
      return AsymmetricMatcherConstructorType.None;
  }
}

/** note: keep this struct in sync with C++ implementation (at bindings.cpp) */
export type Flags = u8;

const FLAGS_PROMISE_MASK: u8 = 3;

export const FLAGS_NOT_MASK: u8 = 4;

const FLAGS_AMCT_MASK: u8 = 120;

const FLAGS_AMCT_SHIFT: u8 = 3;

const FLAGS_SOFT_MASK: u8 = 128;

export function flagsPromise_189(self: Flags): ExpectPromise {
  "use inline";
  // The bit pattern 3 is representable in the packed bits but
  // is not a valid discriminant — transmuting it would be instant UB. `Flags` is fed from C++ via
  // `from_bitset`/`decode`, so the bits are not statically constrained.
  const x = self & FLAGS_PROMISE_MASK;
  if (x === 1) return ExpectPromise.Resolves;
  if (x === 2) return ExpectPromise.Rejects;
  // 3 is `poll()`.
  return ExpectPromise.None;
}

function flagsSetPromise(self: Flags, p: ExpectPromise): Flags {
  "use inline";
  self = (self & (~FLAGS_PROMISE_MASK & 255)) | p;
  return self;
}

export function flagsNot(self: Flags): boolean {
  return (self & FLAGS_NOT_MASK) !== 0;
}

function flagsSetNot(self: Flags, v: boolean): Flags {
  "use inline";
  self = (self & (~FLAGS_NOT_MASK & 255)) | (bitOf(v) << 2);
  return self;
}

export function flagsAsymmetricMatcherConstructorType(self: Flags): AsymmetricMatcherConstructorType {
  // Values 10..=15 are representable in the packed bits but are not
  // valid discriminants, and `Flags` arrives from C++ via `from_bitset`, so
  // a checked match is required (transmute would be UB).
  switch ((self & FLAGS_AMCT_MASK) >> FLAGS_AMCT_SHIFT) {
    case 0:
      return AsymmetricMatcherConstructorType.None;
    case 1:
      return AsymmetricMatcherConstructorType.Symbol;
    case 2:
      return AsymmetricMatcherConstructorType.String;
    case 3:
      return AsymmetricMatcherConstructorType.Object;
    case 4:
      return AsymmetricMatcherConstructorType.Array;
    case 5:
      return AsymmetricMatcherConstructorType.BigInt;
    case 6:
      return AsymmetricMatcherConstructorType.Boolean;
    case 7:
      return AsymmetricMatcherConstructorType.Number;
    case 8:
      return AsymmetricMatcherConstructorType.Promise;
    case 9:
      return AsymmetricMatcherConstructorType.InstanceOf;
    default:
      return AsymmetricMatcherConstructorType.None;
  }
}

function flagsSetAsymmetricMatcherConstructorType(self: Flags, t: AsymmetricMatcherConstructorType): Flags {
  "use inline";
  self = (self & (~FLAGS_AMCT_MASK & 255)) | ((t << FLAGS_AMCT_SHIFT) & 255);
  return self;
}

/** `expect.poll()` can't be combined with `.resolves` / `.rejects`, so it reuses the spare promise bit pattern. */
export function flagsPoll(self: Flags): boolean {
  return (self & FLAGS_PROMISE_MASK) === FLAGS_PROMISE_MASK;
}

export function flagsSoft(self: Flags): boolean {
  return (self & FLAGS_SOFT_MASK) !== 0;
}

/** No `.resolves`, `.rejects`, `poll` or `soft`, so `callMatcher` can take its fast path. */
export function flagsIsPlain(self: Flags): boolean {
  "use inline";
  return (self & (FLAGS_PROMISE_MASK | FLAGS_SOFT_MASK)) === 0;
}

export const enum ReceivedKind {
  Value,
  Thrown,
}
export type Received =
  { readonly kind: ReceivedKind.Value; readonly value: JSValue } | { readonly kind: ReceivedKind.Thrown; readonly value: JSValue };

/**
 * `toThrow()` takes a rejection that nothing handles during the call for what the function threw. What was rejected
 * before the call isn't the function's, and can still get its handler, so it waits here until the call is over.
 */
class EarlierRejections implements Value {
  constructor(public mark: usize) {}

  static hold(): Pinned<EarlierRejections> {
    "use inline";
    return new EarlierRejections(usizeTaken(callInternal("Bun__holdRejectedPromises", [])));
  }

  drop(this: Pinned<EarlierRejections>): void {
    "use inline";
    unitTaken(callInternal("Bun__releaseRejectedPromises", [usizeGiven(this.mark)]));
  }

  [Symbol.dispose](this: Pinned<EarlierRejections>): void {
    "use inline";
    this.drop();
  }
}

class TrimResult implements Value {
  constructor(
    readonly trimmed: Bytes,
    readonly startIndent: Bytes | null,
    readonly endIndent: Bytes | null,
  ) {}
}

const MAX_CAUSES: usize = 100;

const ON_STACK: usize = 8;

class CustomMatcherParamsFormatter implements Value {
  constructor(
    readonly colors: boolean,
    readonly matcherFn: JSValue,
  ) {}

  fmt(writer: Formatter): true | null {
    // try to detect param names from matcher_fn (user function) source code
    const sourceStr = jsFunctionGetSourceCode(this.matcherFn);
    if (sourceStr !== null) {
      const sourceSlice = sourceStr.toUtf8();
      const source = utf8BytesSlice(sourceSlice);
      const lparen = indexOfCharUsize(source, ch("("));
      if (lparen !== null) {
        const rparen = indexOfCharPos(source, ch(")"), lparen);
        if (rparen !== null) {
          const paramsStr = source.subarray(lparen + 1, rparen);
          let paramIndex: usize = 0;
          const iterator = split(paramsStr, letters(","));
          for (let paramName = iterator.iteratorNext(); paramName !== null; paramName = iterator.iteratorNext()) {
            if (paramIndex > 0) {
              // skip the first param from the matcher_fn, which is the received value
              if (paramIndex > 1) {
                writer.add(tinted(this.colors, c => `${c.r}${c.d}, ${c.r}${c.green}`));
              } else if (this.colors) {
                writer.add(ANSI_GREEN);
              }
              const paramNameTrimmed = trim(paramName, letters(" "));
              if (paramNameTrimmed.length !== 0) {
                writer.add(asUtf8(paramNameTrimmed));
              } else {
                writer.add(`arg${paramIndex - 1}`);
              }
            }
            paramIndex++;
          }
          if (paramIndex > 1 && this.colors) writer.add(ANSI_RESET);
          // don't do fallback
          // fallback
          return true;
        }
      }
    }
    if (this.colors) {
      writer.add("\u001b[32m...args\u001b[0m");
      return true;
    }
    writer.add("...args");
    return true;
  }
}

/**
 * Static instance of expect, holding a set of flags.
 * Returned for example when executing `expect.not`
 */
export class ExpectStatic {
  constructor(readonly flags: Flags) {}

  getNot(): unknown {
    let flags: Flags = this.flags;
    flags = flagsSetNot(flags, !flagsNot(this.flags));
    return intoJs(new ExpectStatic(flags), ExpectStatic);
  }

  getResolvesTo(): unknown {
    let flags: Flags = this.flags;
    if (flagsPromise_189(flags) !== ExpectPromise.None) throw new ThrownBindgenError(ExpectStatic.asyncChainingError(flags, "resolvesTo"));
    flags = flagsSetPromise(flags, ExpectPromise.Resolves);
    return intoJs(new ExpectStatic(flags), ExpectStatic);
  }

  getRejectsTo(): unknown {
    let flags: Flags = this.flags;
    if (flagsPromise_189(flags) !== ExpectPromise.None) throw new ThrownBindgenError(ExpectStatic.asyncChainingError(flags, "rejectsTo"));
    flags = flagsSetPromise(flags, ExpectPromise.Rejects);
    return intoJs(new ExpectStatic(flags), ExpectStatic);
  }

  static asyncChainingError(flags: Flags, name: string): ErrorState {
    "use cold";
    const flagsPromise = flagsPromise_189(flags);
    let str: string;
    if (flagsPromise === ExpectPromise.Resolves) str = "resolvesTo";
    else if (flagsPromise === ExpectPromise.Rejects) str = "rejectsTo";
    else unreachable();
    return jsHeapError(`expect.${name}: already called expect.${str} on this chain`);
  }

  anything(): JSValue {
    return ExpectAnything.create(this.flags);
  }

  any(constructor_: JSValue): JSValue {
    return ExpectAny.create(this.flags, constructor_);
  }

  arrayContaining(array: JSValue): JSValue {
    return ExpectArrayContaining.create(this.flags, array);
  }

  closeTo(number: JSValue, precision: JSValue): JSValue {
    return ExpectCloseTo.create(this.flags, number, precision);
  }

  objectContaining(object: JSValue): JSValue {
    return ExpectObjectContaining.create(this.flags, object);
  }

  stringContaining(string_: JSValue): JSValue {
    return ExpectStringContaining.create(this.flags, string_);
  }

  stringMatching(test: JSValue): JSValue {
    return ExpectStringMatching.create(this.flags, test);
  }

  toSatisfy(args: Lasting<JSValue[]>): JSValue {
    return Expect.toSatisfyMatcher(this.flags, args);
  }

  static createCell(global: true | null, structure: unknown): unknown {
    return Bun__Bindgen__ExpectStatic__create(global, structure);
  }

  static fromJs(value: JSValue): WrapperGuard<ExpectStatic> | null {
    "use inline";
    return jsExpectStaticFromJs(value);
  }
}

export class ExpectAnything {
  constructor(readonly flags: Flags) {}

  static create(flags: Flags): JSValue {
    const anythingJsValue = new ExpectAnything(flags).toJs();
    bunVm().autoGarbageCollect();
    return anythingJsValue;
  }

  static createCell(global: true | null, structure: unknown): unknown {
    return Bun__Bindgen__ExpectAnything__create(global, structure);
  }

  toJs(): JSValue {
    return jsWrapperToJs(intoJsWrapper(this, ExpectAnything));
  }

  static fromJs(value: JSValue): WrapperGuard<ExpectAnything> | null {
    "use inline";
    return jsExpectAnythingFromJs(value);
  }
}

export class ExpectStringMatching {
  constructor(readonly flags: Flags) {}

  static create(flags: Flags, testValue: JSValue): JSValue {
    if (!jsValueIsString(testValue) && !jsValueIsRegExp(testValue))
      throw new ThrownJsError(
        enableAnsiColorsStderr()
          ? jsGlobalObjectThrow(
              "\u001b[2mexpect.\u001b[0mstringMatching\u001b[2m(\u001b[0mstring\u001b[2m)\u001b[0m\n\nExpected a string or regular expression\n",
            )
          : jsGlobalObjectThrow("expect.stringMatching(string)\n\nExpected a string or regular expression\n"),
      );
    // Like in Jest and Vitest, a string is the source of a regular expression.
    const pattern = jsValueIsRegExp(testValue)
      ? testValue
      : callZeroIsThrow(() => JSValue.taken(callInternal("ExpectStringMatching__compile", [testValue.given()])));
    const stringMatchingJsValue = new ExpectStringMatching(flags).toJs();
    testValueSetCached(stringMatchingJsValue, testValue);
    patternSetCached(stringMatchingJsValue, pattern);
    bunVm().autoGarbageCollect();
    return stringMatchingJsValue;
  }

  static createCell(global: true | null, structure: unknown): unknown {
    return Bun__Bindgen__ExpectStringMatching__create(global, structure);
  }

  toJs(): JSValue {
    return jsWrapperToJs(intoJsWrapper(this, ExpectStringMatching));
  }

  static fromJs(value: JSValue): WrapperGuard<ExpectStringMatching> | null {
    "use inline";
    return jsExpectStringMatchingFromJs(value);
  }
}

export class ExpectCloseTo {
  constructor(readonly flags: Flags) {}

  static create(flags: Flags, numberValue: JSValue, precisionValue: JSValue): JSValue {
    if (!numberValue.isNumber())
      throw new ThrownJsError(
        enableAnsiColorsStderr()
          ? jsGlobalObjectThrow(
              "\u001b[2mexpect.\u001b[0mcloseTo\u001b[2m(\u001b[0mnumber\u001b[2m, precision?)\u001b[0m\n\nExpected a number value",
            )
          : jsGlobalObjectThrow("expect.closeTo(number, precision?)\n\nExpected a number value"),
      );
    // default value from jest
    if (precisionValue.isUndefined()) precisionValue = JSValue.jsNumberFromInt32(2);
    if (!precisionValue.isNumber())
      throw new ThrownJsError(
        enableAnsiColorsStderr()
          ? jsGlobalObjectThrow(
              "\u001b[2mexpect.\u001b[0mcloseTo\u001b[2m(number, \u001b[0mprecision?\u001b[2m)\u001b[0m\n\nPrecision must be a number or undefined",
            )
          : jsGlobalObjectThrow("expect.closeTo(number, precision?)\n\nPrecision must be a number or undefined"),
      );
    const instanceJsvalue = new ExpectCloseTo(flags).toJs();
    numberValueSetCached(instanceJsvalue, numberValue);
    digitsValueSetCached(instanceJsvalue, precisionValue);
    bunVm().autoGarbageCollect();
    return instanceJsvalue;
  }

  static createCell(global: true | null, structure: unknown): unknown {
    return Bun__Bindgen__ExpectCloseTo__create(global, structure);
  }

  toJs(): JSValue {
    return jsWrapperToJs(intoJsWrapper(this, ExpectCloseTo));
  }

  static fromJs(value: JSValue): WrapperGuard<ExpectCloseTo> | null {
    "use inline";
    return jsExpectCloseToFromJs(value);
  }
}

export class ExpectObjectContaining {
  constructor(readonly flags: Flags) {}

  static create(flags: Flags, objectValue: JSValue): JSValue {
    if (!jsValueIsObject(objectValue))
      throw new ThrownJsError(
        enableAnsiColorsStderr()
          ? jsGlobalObjectThrow(
              "\u001b[2mexpect.\u001b[0mobjectContaining\u001b[2m(\u001b[0mobject\u001b[2m)\u001b[0m\n\nExpected an object\n",
            )
          : jsGlobalObjectThrow("expect.objectContaining(object)\n\nExpected an object\n"),
      );
    const instanceJsvalue = new ExpectObjectContaining(flags).toJs();
    objectValueSetCached(instanceJsvalue, objectValue);
    bunVm().autoGarbageCollect();
    return instanceJsvalue;
  }

  static createCell(global: true | null, structure: unknown): unknown {
    return Bun__Bindgen__ExpectObjectContaining__create(global, structure);
  }

  toJs(): JSValue {
    return jsWrapperToJs(intoJsWrapper(this, ExpectObjectContaining));
  }

  static fromJs(value: JSValue): WrapperGuard<ExpectObjectContaining> | null {
    "use inline";
    return jsExpectObjectContainingFromJs(value);
  }
}

export class ExpectStringContaining {
  constructor(readonly flags: Flags) {}

  static create(flags: Flags, stringValue: JSValue): JSValue {
    if (!jsValueIsString(stringValue))
      throw new ThrownJsError(
        enableAnsiColorsStderr()
          ? jsGlobalObjectThrow(
              "\u001b[2mexpect.\u001b[0mstringContaining\u001b[2m(\u001b[0mstring\u001b[2m)\u001b[0m\n\nExpected a string\n",
            )
          : jsGlobalObjectThrow("expect.stringContaining(string)\n\nExpected a string\n"),
      );
    const stringContainingJsValue = new ExpectStringContaining(flags).toJs();
    stringValueSetCached(stringContainingJsValue, stringValue);
    bunVm().autoGarbageCollect();
    return stringContainingJsValue;
  }

  static createCell(global: true | null, structure: unknown): unknown {
    return Bun__Bindgen__ExpectStringContaining__create(global, structure);
  }

  toJs(): JSValue {
    return jsWrapperToJs(intoJsWrapper(this, ExpectStringContaining));
  }

  static fromJs(value: JSValue): WrapperGuard<ExpectStringContaining> | null {
    "use inline";
    return jsExpectStringContainingFromJs(value);
  }
}

export class ExpectAny {
  constructor(readonly flags: Flags) {}

  static create(flags: Flags, constructor_: JSValue): JSValue {
    if (constructor_.isUndefined())
      throw new ThrownJsError(
        jsGlobalObjectThrow("any() expects to be passed a constructor function. Please pass one or use anything() to match any object."),
      );
    if (!jsValueIsConstructor(constructor_))
      throw new ThrownJsError(
        enableAnsiColorsStderr()
          ? jsGlobalObjectThrow("\u001b[2mexpect.\u001b[0many\u001b[2m(\u001b[0mconstructor\u001b[2m)\u001b[0m\n\nExpected a constructor\n")
          : jsGlobalObjectThrow("expect.any(constructor)\n\nExpected a constructor\n"),
      );
    const asymmetricMatcherConstructorType = asymmetricMatcherConstructorTypeFromJs(constructor_);
    flags = flagsSetAsymmetricMatcherConstructorType(flags, asymmetricMatcherConstructorType);
    const anyJsValue = new ExpectAny(flags).toJs();
    constructorValueSetCached(anyJsValue, constructor_);
    bunVm().autoGarbageCollect();
    return anyJsValue;
  }

  static createCell(global: true | null, structure: unknown): unknown {
    return Bun__Bindgen__ExpectAny__create(global, structure);
  }

  toJs(): JSValue {
    return jsWrapperToJs(intoJsWrapper(this, ExpectAny));
  }

  static fromJs(value: JSValue): WrapperGuard<ExpectAny> | null {
    "use inline";
    return jsExpectAnyFromJs(value);
  }

  static fromJsDirect(value: JSValue): WrapperGuard<ExpectAny> | null {
    "use inline";
    return fromJsDirect(value);
  }
}

export class ExpectArrayContaining {
  constructor(readonly flags: Flags) {}

  static create(flags: Flags, arrayValue: JSValue): JSValue {
    if (!jsTypeIsArray(arrayValue.jsType()))
      throw new ThrownJsError(
        enableAnsiColorsStderr()
          ? jsGlobalObjectThrow("\u001b[2mexpect.\u001b[0marrayContaining\u001b[2m(\u001b[0marray\u001b[2m)\u001b[0m\n\nExpected a array\n")
          : jsGlobalObjectThrow("expect.arrayContaining(array)\n\nExpected a array\n"),
      );
    const arrayContainingJsValue = new ExpectArrayContaining(flags).toJs();
    arrayValueSetCached(arrayContainingJsValue, arrayValue);
    bunVm().autoGarbageCollect();
    return arrayContainingJsValue;
  }

  static createCell(global: true | null, structure: unknown): unknown {
    return Bun__Bindgen__ExpectArrayContaining__create(global, structure);
  }

  toJs(): JSValue {
    return jsWrapperToJs(intoJsWrapper(this, ExpectArrayContaining));
  }

  static fromJs(value: JSValue): WrapperGuard<ExpectArrayContaining> | null {
    "use inline";
    return jsExpectArrayContainingFromJs(value);
  }
}

/**
 * An instantiated asymmetric custom matcher, returned from calls to `expect.toCustomMatch(...)`
 *
 * Reference: `AsymmetricMatcher` in https://github.com/jestjs/jest/blob/main/packages/expect/src/types.ts
 * (but only created for *custom* matchers, as built-ins have their own classes)
 */
export class ExpectCustomAsymmetricMatcher {
  constructor(readonly flags: Flags) {}

  /**
   * Implements the static call of the custom matcher (`expect.myCustomMatcher(<args>)`),
   * which creates an asymmetric matcher instance (`ExpectCustomAsymmetricMatcher`).
   * This will not run the matcher, but just capture the args etc.
   */
  static create(thisValue: JSValue, args: Lasting<JSValue[]>, matcherFn: JSValue): JSValue {
    // try to retrieve the ExpectStatic instance (to get the flags)
    // if it's not an ExpectStatic instance, assume it was called from the Expect constructor, so use the default flags
    const expectStatic = jsValueAsClassRef<ExpectStatic, typeof ExpectStatic>(thisValue, ExpectStatic);
    const flags = expectStatic !== null ? expectStatic.native.flags : 0;
    return ExpectCustomAsymmetricMatcher.createWith(flags, args, matcherFn);
  }

  static createWith(flags: Flags, args: Lasting<JSValue[]>, matcherFn: JSValue): JSValue {
    // create the matcher instance (flags stored upfront)
    const instanceJsvalue = new ExpectCustomAsymmetricMatcher(flags).toJs();
    // store the user-provided matcher function into the instance
    matcherFnSetCached(instanceJsvalue, matcherFn);
    // capture the args as a JS array saved in the instance, so the matcher can be executed later on with them
    const array = jsValueCreateArrayFromSlice(args);
    capturedArgsSetCached(instanceJsvalue, array);
    // return the same instance, now fully initialized including the captured args (previously it was incomplete)
    return instanceJsvalue;
  }

  executeImpl(thisValue: JSValue, received: JSValue): boolean {
    // retrieve the user-provided matcher implementation function (the function passed to expect.extend({ ... }))
    const matcherFn = matcherFnGetCached(thisValue);
    if (matcherFn === null)
      throw new ThrownJsError(
        jsGlobalObjectThrow(
          "Internal consistency error: the ExpectCustomAsymmetricMatcher(matcherFn) was garbage collected but it should not have been!",
        ),
      );
    if (!jsTypeIsFunction(matcherFn.jsType()))
      throw new ThrownJsError(jsGlobalObjectThrow("Internal consistency error: the ExpectCustomMatcher(matcherFn) is not a function!"));
    // retrieve the matcher name
    const matcherName = jsValueGetName(matcherFn);
    // retrieve the asymmetric matcher args
    // if null, it means the function has not yet been called to capture the args, which is a misuse of the matcher
    const capturedArgs = capturedArgsGetCached(thisValue);
    if (capturedArgs === null) {
      throw new ThrownJsError(
        jsGlobalObjectThrow(
          `expect.${formatted(f => matcherName.fmt2(f))} misused, it needs to be instantiated by calling it with 0 or more arguments`,
        ),
      );
    }
    // prepare the args array as `[received, ...captured_args]`
    const argsCount = usizeOf(jsValueGetLength(capturedArgs));
    return Expect.withMatcherArgs(
      received,
      argsCount,
      index => jsValueGetIndex(capturedArgs, index >>> 0),
      matcherArgs =>
        Expect.executeCustomMatcher(CoreString.EMPTY(), matcherName, matcherFn, thisValue, matcherArgs, this.flags, null, true),
    );
  }

  /** Function called by c++ function "matchAsymmetricMatcher" to execute the custom matcher against the provided leftValue */
  static ExpectCustomAsymmetricMatcherExecute(this_: ExpectCustomAsymmetricMatcher, thisValue: JSValue, received: JSValue): boolean {
    "use inline";
    try {
      return this_.executeImpl(thisValue, received);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      return false;
    }
  }

  asymmetricMatch(thisValue: unknown, received: JSValue): boolean {
    const pass = Pass.barrier();
    using entered = pass.enter();
    return this.executeImpl(jsWrapperToJs(thisValue), received);
  }

  static maybeClear(err: JsError, dontThrow: boolean): boolean {
    "use inline";
    if (dontThrow) {
      jsGlobalObjectClearException();
      return false;
    }
    if (err === JsError.OutOfMemory) throw new ThrownRuntimeErrorError({ kind: ErrorKind.Alloc });
    throw new ThrownRuntimeErrorError({ kind: ErrorKind.Unexpected });
  }

  /** Calls a custom implementation (if provided) to stringify this asymmetric matcher, and returns true if it was provided and it succeed */
  customPrint<U>(
    thisValue: JSValue,
    writer: U,
    dontThrow: boolean,
    writeAll: (self: U, other: Bytes) => void,
    writeFmt: (self: U, args: string) => void,
  ): boolean {
    const matcherFn = matcherFnGetCached(thisValue);
    if (matcherFn === null) return false;
    // `expect.toSatisfy()` prints like in Vitest everywhere: `toSatisfy<[Function isOdd], "is odd">`.
    const utils = ExpectMatcherUtils.singleton();
    if (toSatisfyGetCached(utils)?.eq2(matcherFn) === true) {
      const printed = pinned(new Buf());
      const result = caught(() => jestPrettyFormatPrintSnapshot(thisValue, null, printed, Format.Vitest), ThrownJsError);
      if (result instanceof ThrownJsError) return ExpectCustomAsymmetricMatcher.maybeClear(result.error, dontThrow);
      viaError(() => writeAll(writer, printed.bytes()));
      return true;
    }
    const result = caught(() => jsValueGet2(matcherFn, "toAsymmetricMatcher"), ThrownJsError);
    if (result instanceof ThrownJsError) return ExpectCustomAsymmetricMatcher.maybeClear(result.error, dontThrow);
    const fnValue = result;
    if (fnValue !== null) {
      if (jsTypeIsFunction(fnValue.jsType())) {
        const capturedArgs = capturedArgsGetCached(thisValue);
        if (capturedArgs === null) return false;
        const argsLen = caught(() => jsValueGetLength(capturedArgs), ThrownJsError);
        if (argsLen instanceof ThrownJsError) return ExpectCustomAsymmetricMatcher.maybeClear(argsLen.error, dontThrow);
        const args = pinned(roomy<JSValue>(usizeOf(argsLen)));
        const iter = caught(() => jsValueArrayIterator(capturedArgs), ThrownJsError);
        if (iter instanceof ThrownJsError) return ExpectCustomAsymmetricMatcher.maybeClear(iter.error, dontThrow);
        for (;;) {
          const arg = caught(() => iter.next(), ThrownJsError);
          if (!(arg instanceof ThrownJsError) && arg !== null) {
            args.push(arg);
          } else {
            if (!(arg instanceof ThrownJsError) && arg === null) break;
            if (!(arg instanceof ThrownJsError)) unreachable();
            return ExpectCustomAsymmetricMatcher.maybeClear(arg.error, dontThrow);
          }
        }
        const r = caught(() => matcherFn.withCall(thisValue, args.all()), ThrownJsError);
        if (r instanceof ThrownJsError) return ExpectCustomAsymmetricMatcher.maybeClear(r.error, dontThrow);
        const s = caught(() => jsValueToBunString(r), ThrownJsError);
        if (s instanceof ThrownJsError) return ExpectCustomAsymmetricMatcher.maybeClear(s.error, dontThrow);
        viaError(() =>
          writeFmt(
            writer,
            formatted(f => s.fmt2(f)),
          ),
        );
      }
    }
    return false;
  }

  static createCell(global: true | null, structure: unknown): unknown {
    return Bun__Bindgen__ExpectCustomAsymmetricMatcher__create(global, structure);
  }

  toJs(): JSValue {
    return jsWrapperToJs(intoJsWrapper(this, ExpectCustomAsymmetricMatcher));
  }

  static fromJs(value: JSValue): WrapperGuard<ExpectCustomAsymmetricMatcher> | null {
    "use inline";
    return jsExpectCustomAsymmetricMatcherFromJs(value);
  }
}

/** Reference: `MatcherContext` in https://github.com/jestjs/jest/blob/main/packages/expect/src/types.ts */
export class ExpectMatcherContext {
  constructor(
    readonly flags: Flags,
    readonly parent: Pinned<RefPtr<RefData>> | null,
  ) {}

  getCustomTesters(): JSValue {
    const testers = equalityTesters();
    if (testers !== null) return testers;
    return jsValueCreateEmptyArray(0);
  }

  /** The test that called `expect()`. A test context's `expect` knows it even among concurrent tests. */
  test(): RefDataValue | null {
    const parent = this.parent;
    if (parent === null) return null;
    const phase = parent.value.phase;
    const namesATest = phase.kind === RefDataValueKind.Execution && phase.entryData !== null;
    let kept: Pinned<Rc<BunTest, BunTest>> | null = null;
    let kept2: Pinned<Rc<BunTest, BunTest>> | null = null;
    try {
      let holds = namesATest;
      if (holds) {
        const bunTest = parent.value.bunTest();
        if (bunTest === null) return null;
        kept = bunTest;
        const activeStrong = bunTestCloneActiveStrong();
        if (activeStrong === null) return null;
        kept2 = activeStrong;
        holds = bunTest.it === activeStrong.it;
      }
      return holds ? parent.value.phase : null;
    } finally {
      if (kept2 !== null) kept2.drop();
      if (kept !== null) kept.drop();
    }
  }

  getAssertionCalls(): u32 {
    return assertionCalls(this.test());
  }

  getCurrentTestName(): JSValue {
    return currentTestName(this.test());
  }

  getExpectedAssertionsNumber(): u32 | null {
    return expectedAssertionsNumber(this.test());
  }

  getIsExpectingAssertions(): boolean {
    return isExpectingAssertions(this.test());
  }

  getSuppressedErrors(): JSValue {
    return jsValueCreateEmptyArray(0);
  }

  getTestPath(): JSValue {
    return testPath();
  }

  getUtils(): JSValue {
    return ExpectMatcherUtils.singleton();
  }

  getIsNot(): boolean {
    return flagsNot(this.flags);
  }

  getPromise(): CoreString {
    const promise2 = flagsPromise_189(this.flags);
    if (promise2 === ExpectPromise.Rejects) return CoreString.staticString("rejects");
    if (promise2 === ExpectPromise.Resolves) return CoreString.staticString("resolves");
    return CoreString.EMPTY();
  }

  getExpand(): boolean {
    "use inline";
    // TODO: this should return whether running tests in verbose mode or not (jest flag --expand), but bun currently doesn't have this switch
    return false;
  }

  getEquals(): JSValue {
    const utils = ExpectMatcherUtils.singleton();
    const getCached = equalsGetCached(utils);
    if (getCached !== null) return getCached;
    const equals = jsFunctionCreate("equals", Bun__ExpectMatcherContext__equals, 4, CreateJSFunctionOptions.default());
    equalsSetCached(utils, equals);
    return equals;
  }

  static equals(a: JSValue, b: JSValue, customTesters: JSValue, strictCheck: boolean): boolean {
    // Only an array has testers: `null` is an empty list in Jest and Vitest, and Bun used to ignore this argument.
    const customTesters2 = !jsTypeIsArray(customTesters.jsType()) || jsValueGetLength(customTesters) === 0n ? JSVALUE_ZERO : customTesters;
    using testers = EqualityTestersScope.enter(customTesters2);
    const pass = Pass.barrier();
    using entered = pass.enter();
    if (strictCheck) return jsValueJestStrictDeepEquals(a, b);
    return jsValueJestDeepEquals(a, b);
  }

  static createCell(global: true | null, structure: unknown): unknown {
    return Bun__Bindgen__ExpectMatcherContext__create(global, structure);
  }

  toJs(): JSValue {
    "use inline";
    return jsWrapperToJs(intoJsWrapper_ExpectMatcherContext(this));
  }
}

const NO_VISUAL_DIFFERENCE: Bytes = bytesOf("Compared values have no visual difference.");

const enum HintColor {
  Dim,
  Expected,
  Received,
}

function hintColorPaint(self: HintColor, out: Pinned<Buf>, text: Bytes): void {
  if (text.length === 0) return;
  if (!enableAnsiColorsStderr()) {
    out.add(text);
    return;
  }
  let open: string;
  switch (self) {
    case HintColor.Dim:
      open = "\u001b[2m";
      break;
    case HintColor.Expected:
      open = "\u001b[32m";
      break;
    default:
      open = "\u001b[31m";
      break;
  }
  out.addText(open);
  out.add(text);
  out.addShort(0x6d305b1bn, 4);
}

/**
 * Catches errors that `toThrow()`'s function reports instead of throwing, e.g. from a native emitter's listener.
 * The first one counts as thrown and the rest go to the outer handler.
 */
class FirstReport {
  constructor(
    public value: JSValue,
    /** False while draining the rejections the call left behind, which are dropped. */
    public isCalling: boolean,
    public outer: UnhandledRejectionScope,
  ) {}
}

function firstReportTake(vm: VirtualMachine, value: JSValue): void {
  const this_ = vm.onUnhandledRejectionCtx;
  if (this_ === null) return;
  const this2 = (this_ as FirstReport | null)!;
  if (!this2.isCalling) return;
  if (this2.value.isEmpty()) {
    this2.value = value;
    return;
  }
  const inner = vm.unhandledRejectionScope();
  this2.outer.withApply(vm);
  vm.onUnhandledRejection(vm, value);
  inner.withApply(vm);
}

/**
 * Reference: `MatcherUtils` in https://github.com/jestjs/jest/blob/main/packages/expect/src/types.ts
 *
 * It's the only `expect` cell that each global roots, so `expect`'s per-global state lives here too.
 */
export class ExpectMatcherUtils {
  constructor(
    /**
     * Per equality tester, whether the test file's own code registered it. Those don't carry over to the next file.
     * Testers from preloads and imported modules stay, because those modules are only evaluated once.
     */
    readonly testersOfFile: Inline<Pinned<Vec<boolean>>>,
    /** `BunTestRoot.fileGeneration` of that test file. */
    public testersFile: u32,
    readonly serializersOfFile: Inline<Pinned<Vec<boolean>>>,
    public serializersFile: u32,
  ) {}

  static default(): ExpectMatcherUtils {
    "use inline";
    return new ExpectMatcherUtils(
      /* testersOfFile */ jsCellDefault2<Pinned<Vec<boolean>>>(vecBoolDefault),
      /* testersFile */ 0,
      /* serializersOfFile */ jsCellDefault2<Pinned<Vec<boolean>>>(vecBoolDefault),
      /* serializersFile */ 0,
    );
  }

  static ExpectMatcherUtilsCreateSigleton(): JSValue {
    const utils = ExpectMatcherUtils.default().toJs();
    const functions: Lasting<[string, (a: true | null, b: Gc<Ref<CallFrame>> | null) => JSValue, u32][]> = [
      ["stringify", Bun__ExpectMatcherUtils__stringify, 1],
      ["printExpected", Bun__ExpectMatcherUtils__printExpected, 1],
      ["printReceived", Bun__ExpectMatcherUtils__printReceived, 1],
      ["EXPECTED_COLOR", Bun__ExpectMatcherUtils__expectedColor, 1],
      ["RECEIVED_COLOR", Bun__ExpectMatcherUtils__receivedColor, 1],
      ["matcherHint", Bun__ExpectMatcherUtils__matcherHint, 1],
      ["printWithType", Bun__ExpectMatcherUtils__printWithType, 3],
      ["diff", Bun__ExpectMatcherUtils__diff, 2],
    ];
    for (const [name, function_, length] of functions) {
      const function2 = jsFunctionCreate(name, function_, length, CreateJSFunctionOptions.default());
      jsValuePut<Bytes>(utils, bytesOf(name), function2);
    }
    return utils;
  }

  static singleton(): JSValue {
    return JSValue.taken(callInternal("ExpectMatcherUtils__getSingleton", []));
  }

  static printValue(value: JSValue, colorOrNull: string | null): JSValue {
    const mutableString = MutableString.init20482();
    if (colorOrNull !== null) {
      if (enableAnsiColorsStderr()) mutableString.writeAll(prettyBufAsRef_1473(pinned(strIntoPrettyBuf(colorOrNull, true))));
    }
    if (jsValueIsError(value)) {
      // Like Jest, print `[Error: message]` without the source frame and stack.
      mutableString.writeAll(letters("["));
      mutableString.writeAll(utf8BytesSlice(jsValueToBunString(value).toUtf8()));
      mutableString.writeAll(letters("]"));
    } else {
      makeFormatter().formatValue(value, new MutableStringAsWrite(mutableString));
    }
    if (colorOrNull !== null) {
      if (enableAnsiColorsStderr()) mutableString.writeAll(prettyBufAsRef_1473(pinned(strIntoPrettyBuf("<r>", true))));
    }
    return createUtf8ForJs(mutableString.slice());
  }

  static stringify(value: JSValue): JSValue {
    return ExpectMatcherUtils.printValue(value, null);
  }

  static printExpected(value: JSValue): JSValue {
    return ExpectMatcherUtils.printValue(value, "<green>");
  }

  static printReceived(value: JSValue): JSValue {
    return ExpectMatcherUtils.printValue(value, "<red>");
  }

  static colorText(texts: Lasting<JSValue[]>, color: HintColor): JSValue {
    const text = pinned(new Buf());
    for (let i = 0; i < texts.length; i++) {
      const argument = texts[i];
      if (i > 0) text.push(ch(" "));
      text.add(utf8BytesSlice(jsValueToBunString(argument).toUtf8()));
    }
    const out = pinned(new Buf());
    hintColorPaint(color, out, text.bytes());
    return createUtf8ForJs(out.bytes());
  }

  static expectedColor(texts: Lasting<JSValue[]>): JSValue {
    return ExpectMatcherUtils.colorText(texts, HintColor.Expected);
  }

  static receivedColor(texts: Lasting<JSValue[]>): JSValue {
    return ExpectMatcherUtils.colorText(texts, HintColor.Received);
  }

  /** Mirrors `getType` in @jest/get-type. */
  static typeName(value: JSValue): string {
    if (value.isUndefined()) return "undefined";
    if (value.isNull()) return "null";
    if (jsValueIsArray(value)) return "array";
    if (value.isBoolean()) return "boolean";
    if (jsValueIsCallable(value)) return "function";
    if (value.isNumber()) return "number";
    if (jsValueIsStringLiteral(value)) return "string";
    if (jsValueIsBigInt(value)) return "bigint";
    if (jsValueIsSymbol(value)) return "symbol";
    const jsType = value.jsType();
    switch (jsType) {
      case JSTYPE_RegExpObject:
        return "regexp";
      case JSTYPE_Map:
        return "map";
      case JSTYPE_Set:
        return "set";
      case JSTYPE_JSDate:
        return "date";
    }
    return "object";
  }

  static printWithType(name: JSValue, value: JSValue, print: JSValue): JSValue {
    const name2 = jsValueToBunString(name);
    if (!jsValueIsCallable(print))
      throw new ThrownJsError(jsGlobalObjectThrowTypeError("printWithType: the third argument (print) must be a function"));
    const printed = jsValueToBunString(print.withCall(JSVALUE_UNDEFINED, [value]));
    let text: string;
    if (value.isUndefinedOrNull()) {
      text = `${formatted(f => name2.fmt2(f))} has value: ${formatted(f => printed.fmt2(f))}`;
    } else {
      text = `${formatted(f => name2.fmt2(f))} has type:  ${ExpectMatcherUtils.typeName(value)}\n${formatted(f => name2.fmt2(f))} has value: ${formatted(f => printed.fmt2(f))}`;
    }
    return createUtf8ForJs(bytesOf(text));
  }

  /** Like `diff` in jest-matcher-utils, returns `null` when a diff would add nothing to printing the two values. */
  static diff(expected: JSValue, received: JSValue): JSValue {
    if (
      (expected.isNumber() && received.isNumber()) ||
      (jsValueIsBigInt(expected) && jsValueIsBigInt(received)) ||
      (expected.isBoolean() && received.isBoolean())
    )
      return JSVALUE_NULL;
    const out = pinned(new Buf());
    if (jsValueIsSameValue(expected, received)) {
      hintColorPaint(HintColor.Dim, out, NO_VISUAL_DIFFERENCE);
      return createUtf8ForJs(out.bytes());
    }
    if (Expect.isAsymmetricMatcher(expected)) return JSVALUE_NULL;
    const expectedType = ExpectMatcherUtils.typeName(expected);
    const receivedType = ExpectMatcherUtils.typeName(received);
    if (expectedType !== receivedType) {
      out.addText("  Comparing two different types of values. Expected ");
      hintColorPaint(HintColor.Expected, out, bytesOf(expectedType));
      out.addText(" but received ");
      hintColorPaint(HintColor.Received, out, bytesOf(receivedType));
      out.push(ch("."));
      return createUtf8ForJs(out.bytes());
    }
    if (expectedType !== "string") return ExpectMatcherUtils.diffText(DiffFormatter.new(received, expected, false));
    const expected2 = jsValueToBunString(expected);
    const received2 = jsValueToBunString(received);
    const expected3 = expected2.toUtf8();
    const received3 = received2.toUtf8();
    return ExpectMatcherUtils.diffText(DiffFormatter.fromStrings(utf8BytesSlice(received3), utf8BytesSlice(expected3), false));
  }

  static diffText(formatter: DiffFormatter): JSValue {
    if (isSame(cowDeref_U8s(formatter.receivedString), cowDeref_U8s(formatter.expectedString))) {
      const out = pinned(new Buf());
      hintColorPaint(HintColor.Dim, out, NO_VISUAL_DIFFERENCE);
      return createUtf8ForJs(out.bytes());
    }
    return createUtf8ForJs(bytesOf(displayed(formatter)));
  }

  static paintLabel(out: Pinned<Buf>, label: CoreString, defaultColor: HintColor, optionName: string, color: JSValue | null): void {
    if (color === null) {
      hintColorPaint(defaultColor, out, utf8BytesSlice(label.toUtf8()));
      return;
    }
    if (!jsValueIsCallable(color)) {
      throw new ThrownJsError(jsGlobalObjectThrowTypeError(`matcherHint: options.${optionName} must be a function`));
    }
    const painted = color.withCall(JSVALUE_UNDEFINED, [stringToJs(label)]);
    out.add(utf8BytesSlice(jsValueToBunString(painted).toUtf8()));
  }

  static matcherHint(arguments_: Lasting<JSValue[]>): JSValue {
    const argument = (i: usize): JSValue | null => (i < arguments_.length && !arguments_[i].isUndefined() ? arguments_[i] : null);
    const label = (value: JSValue | null, default_: string): CoreString => {
      if (value !== null) return jsValueToBunString(value);
      return CoreString.staticString(default_);
    };
    const matcherName2 = argument(0);
    if (!(matcherName2 !== null && jsValueIsString(matcherName2)))
      throw new ThrownJsError(jsGlobalObjectThrow("matcherHint: the first argument (matcher name) must be a string"));
    const matcherName = jsValueToBunString(matcherName2);
    const received = label(argument(1), "received");
    const expected = label(argument(2), "expected");
    const argument2 = argument(3);
    const options = argument2 !== null && !argument2.isNull() ? argument2 : null;
    if (options !== null && !jsValueIsObject(options))
      throw new ThrownJsError(jsGlobalObjectThrow("matcherHint: options must be an object (or undefined)"));
    const option = (name: string): JSValue | null => {
      if (options !== null) return jsValueGet2(options, name);
      return null;
    };
    const comment = label(option("comment"), "");
    const expectedColor = option("expectedColor");
    const jsValue = option("isDirectExpectCall");
    const isDirectExpectCall = jsValue !== null && jsValueToBoolean(jsValue);
    const option2 = option("isNot");
    const isNot = option2 !== null && jsValueToBoolean(option2);
    const promise = label(option("promise"), "");
    const receivedColor = option("receivedColor");
    const option3 = option("secondArgument");
    const secondArgument = label(option3 !== null && jsValueToBoolean(option3) ? option3 : null, "");
    const secondArgumentColor = option("secondArgumentColor");
    const hint = pinned(new Buf());
    // Like Jest, buffer adjacent dim text and paint it as one span.
    const dim = pinned(Buf.ofText("expect"));
    const paintDim = (hint: Pinned<Buf>, dim: Pinned<Buf>, last: Bytes): void => {
      dim.add(last);
      hintColorPaint(HintColor.Dim, hint, dim.bytes());
      dim.length = 0;
    };
    if (!isDirectExpectCall && !received.isEmpty()) {
      paintDim(hint, dim, letters("("));
      ExpectMatcherUtils.paintLabel(hint, received, HintColor.Received, "receivedColor", receivedColor);
      dim.push(ch(")"));
    }
    if (!promise.isEmpty()) {
      paintDim(hint, dim, letters("."));
      hint.add(utf8BytesSlice(promise.toUtf8()));
    }
    if (isNot) {
      paintDim(hint, dim, letters("."));
      hint.addShort(0x746f6en, 3);
    }
    if (matcherName.indexOfAsciiChar(ch(".")) !== null) {
      // Jest's old format, where the name includes its own dots, e.g. ".not.toBeFoo".
      dim.add(utf8BytesSlice(matcherName.toUtf8()));
    } else {
      paintDim(hint, dim, letters("."));
      hint.add(utf8BytesSlice(matcherName.toUtf8()));
    }
    if (expected.isEmpty()) {
      dim.addShort(0x2928n, 2);
    } else {
      paintDim(hint, dim, letters("("));
      ExpectMatcherUtils.paintLabel(hint, expected, HintColor.Expected, "expectedColor", expectedColor);
      if (!secondArgument.isEmpty()) {
        hintColorPaint(HintColor.Dim, hint, letters(", "));
        ExpectMatcherUtils.paintLabel(hint, secondArgument, HintColor.Expected, "secondArgumentColor", secondArgumentColor);
      }
      dim.push(ch(")"));
    }
    if (!comment.isEmpty()) {
      dim.addShort(0x202f2f20n, 4);
      dim.add(utf8BytesSlice(comment.toUtf8()));
    }
    hintColorPaint(HintColor.Dim, hint, dim.bytes());
    return createUtf8ForJs(hint.bytes());
  }

  static createCell(global: true | null, structure: unknown): unknown {
    return Bun__Bindgen__ExpectMatcherUtils__create(global, structure);
  }

  toJs(): JSValue {
    return jsWrapperToJs(intoJsWrapper(this, ExpectMatcherUtils));
  }

  static fromJs(value: JSValue): WrapperGuard<ExpectMatcherUtils> | null {
    "use inline";
    return jsExpectMatcherUtilsFromJs(value);
  }
}

export class ExpectTypeOf {
  typeStep(): unknown {
    return intoJs(new ExpectTypeOf(), ExpectTypeOf);
  }

  getTypeProperty(): unknown {
    return intoJs(new ExpectTypeOf(), ExpectTypeOf);
  }

  static getConstructor(): ExpectTypeOf {
    "use inline";
    throw new ThrownBindgenError(jsHeapError("expectTypeOf() cannot be called with new"));
  }

  static getCall(): unknown {
    return intoJs(new ExpectTypeOf(), ExpectTypeOf);
  }

  static createCell(global: true | null, structure: unknown): unknown {
    return Bun__Bindgen__ExpectTypeOf__create(global, structure);
  }
}

function getCustomMatcherFn(thisValue: JSValue): JSValue | null {
  "use inline";
  const matcherFn = JSValue.taken(callInternal("Bun__JSWrappingFunction__getWrappedFunction", [thisValue.given()]));
  if (matcherFn.isEmpty()) return null;
  return matcherFn;
}

class OfExpect {
  static fromJs(value2: JSValue): WrapperGuard<Expect> | null {
    "use inline";
    return expectFromJs(value2);
  }
}
