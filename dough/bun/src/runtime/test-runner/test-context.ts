"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf } from "../../../rust/bytes.ts";
import { Ref, orderOf, unreachable } from "../../../rust/core.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { Vec, mappedList, pinned, reversePart } from "../../../rust/vec.ts";
import { int, letters } from "dough";
import { call_in } from "../../ahead.ts";
import { type JsError, ThrownJsError } from "../../bun-core/global.ts";
import { CoreString } from "../../bun-core/string/index.ts";
import { Bun__JSValue__setPrototypeDirect } from "../../codegen/cpp.ts";
import {
  type CallbackOrOptions,
  type DescriptionOrCallback,
  annotationsGetCached,
  annotationsSetCached,
  errorsGetCached,
  errorsSetCached,
  jsExpectGetConstructor,
  jsTestContextFromJs,
  resultGetCached,
  resultSetCached,
  signalGetCached,
  signalSetCached,
} from "../../codegen/generated-bindgen-bun-runtime.ts";
import { CommonAbortReason } from "../../http-types/mime-type.ts";
import { abortSignalCreate, abortSignalFromJs, abortSignalSignal } from "../../jsc/abort-signal.ts";
import { JS_LOCAL_UNDEFINED, intoJsWrapper, jsLocalAsClassRef, jsWrapperToJs } from "../../jsc/bindgen.ts";
import { createUtf8ForJs, stringIntoJs, stringToJs } from "../../jsc/bun-string-jsc.ts";
import type { WrapperGuard } from "../../jsc/index.ts";
import { CreateJSFunctionOptions, jsFunctionCreate } from "../../jsc/jsfunction.ts";
import { jsGlobalObjectCreateErrorInstance, jsGlobalObjectThrow, jsGlobalObjectThrowTypeError } from "../../jsc/jsglobal-object.ts";
import { jsPromiseRejectedPromise, jsPromiseResolvedPromiseValue, jsPromiseToJs } from "../../jsc/jspromise.ts";
import {
  jsValueCreateEmptyArray,
  jsValueCreateEmptyObject,
  jsValueCreateEmptyObjectWithNullPrototype,
  jsValueFromBoolean,
  jsValueFromU32,
  jsValueGet2,
  jsValueIsException,
  jsValueIsObject,
  jsValueIsString,
  jsValueIsSymbol,
  jsValuePush,
  jsValuePut,
  jsValuePutNonEnumerable,
  jsValueToBunString,
  jsValueToError,
} from "../../jsc/jsvalue.ts";
import { Strong } from "../../jsc/strong.ts";
import { Link, Rc, RcWeakBunTest } from "../../model/alloc/rcs/rc.ts";
import {
  Bun__Bindgen__TestContext__create,
  Bun__TestContext__annotate,
  Bun__TestContext__assertions,
  Bun__TestContext__deferHook,
  Bun__TestContext__expect,
  Bun__TestContext__getCurrentTest,
  Bun__TestContext__getState,
  Bun__TestContext__hasAssertions,
  Bun__TestContext__poll,
  Bun__TestContext__rejectWithThis,
  Bun__TestContext__setState,
  Bun__TestContext__skip,
  Bun__TestContext__soft,
} from "../../model/jsc/bindgen/made.ts";
import type { CallFrame } from "../../model/jsc/call-frame.ts";
import { JSVALUE_FALSE, JSVALUE_TRUE, JSVALUE_UNDEFINED, type JSValue } from "../../model/jsc/js-value.ts";
import { GenericPath } from "../../paths/path.ts";
import { cellWithTaken, cellWithTaken2 } from "../../ptr/index.ts";
import { FileSystem } from "../../resolver/index.ts";
import {
  type BaseScope,
  type BunTest,
  EntryData,
  Only,
  Phase,
  type RefDataValue,
  RefDataValueKind,
  SCOPE_ID_ROOT,
  type ScopeId,
  ScopeMode,
  SignatureKind,
  bunTestCloneActiveStrong,
} from "./bun-test.ts";
import { type ExecutionSequence, Result, resultIsTimeout } from "./execution.ts";
import { Expect } from "./expect.ts";
import { ExpectDeferred } from "./expect-deferred.ts";
import { getStateIn, setStateIn } from "./expect/get-state.ts";
import { CallbackMode, FunctionKind, InheritedOptions, ParseArgumentsCfg, parseArguments } from "./scope-functions.ts";
import { ContextParameterKind, TEXT_LEFT_OUT, contextParameterOf } from "./test-context-parameter.ts";

export function deferredCmp(self: Deferred, other: Deferred): int {
  return orderOf(self, other);
}

/** Runs after an attempt's hooks, in variant order. Within a kind, the last registered runs first. */
export const enum Deferred {
  /** A function `beforeEach` returned. */
  Teardown,
  Fixture,
  OnTestFinished,
  OnTestFailed,
  /** The rest of an `aroundEach` hook. Everything above runs before `runTest()` resolves. */
  Around,
  /** A fixture set up for an `aroundEach` hook. */
  AroundFixture,
}

export class TestContext {
  constructor(
    readonly buntest: RcWeakBunTest,
    readonly groupIndex: usize,
    readonly sequenceIndex: usize,
    readonly fixtures: Inline<Pinned<Vec<usize>>>,
  ) {}

  /** Vitest passes the context where Jest passes `done`, so a Jest-style `done()` call lands here. */
  callInstance(): JSValue {
    "use inline";
    throw new ThrownJsError(jsGlobalObjectThrow("done() callback is deprecated, use promise instead"));
  }

  static create(buntest: Pinned<Rc<BunTest, BunTest>>, groupIndex: usize, sequenceIndex: usize): JSValue {
    "use inline";
    if (buntest.it.link === null) buntest.it.link = new Link<BunTest, BunTest>(buntest.it);
    return new TestContext(new RcWeakBunTest(buntest.it.link), groupIndex, sequenceIndex, /* fixtures */ new Vec<usize>()).toJs();
  }

  hasFixture(definition: usize): boolean {
    return cellWithTaken2<boolean, usize>(this.fixtures, fixtures => fixtures.all().includes(definition));
  }

  addFixture(definition: usize): void {
    "use inline";
    cellWithTaken(this.fixtures, fixtures => {
      fixtures.push(definition);
    });
  }

  removeFixture(definition: usize): void {
    "use inline";
    cellWithTaken(this.fixtures, fixtures => {
      fixtures.retain(given => given !== definition);
    });
  }

  static ofCall(thisValue: JSValue): WrapperGuard<TestContext> {
    "use inline";
    const classRef = jsLocalAsClassRef<TestContext, typeof TestContext>(thisValue, TestContext);
    if (classRef === null) throw new ThrownJsError(jsGlobalObjectThrowTypeError("Expected this to be a test context"));
    return classRef;
  }

  /** `buntest` is `this.buntest`. */
  sequence(buntest: BunTest): Pinned<ExecutionSequence> | null {
    const execution = buntest.execution;
    const all = execution.groups();
    const at = this.groupIndex;
    if (at >= all.length) return null;
    const sequences = all[at].sequences(execution);
    const at2 = this.sequenceIndex;
    return at2 < sequences.length ? sequences[at2] : null;
  }

  running(buntest: BunTest, thisValue: JSValue): Pinned<ExecutionSequence> | null {
    const sequence = this.sequence(buntest);
    if (sequence === null) return null;
    let holds = buntest.phase === Phase.Execution;
    if (holds) {
      const context = sequence.context;
      sequence.context = null as Pinned<Strong> | null;
      const result = context !== null ? context.get() : null;
      sequence.context = context;
      holds = result !== null && result.eq2(thisValue);
    }
    return holds ? sequence : null;
  }

  /** `null` if the test has finished. */
  withRunning<R>(thisValue: JSValue, f: (a: BunTest, b: Pinned<ExecutionSequence>) => R): R | null {
    const shared = this.buntest.link.to;
    const buntest2 = shared !== null ? Rc.another(shared) : null;
    if (buntest2 === null) return null;
    using buntest: Pinned<Rc<BunTest, BunTest>> = buntest2;
    const running = this.running(buntest2.it.value, thisValue);
    if (running === null) return null;
    return f(buntest2.it.value, running);
  }

  /** `null` if the test has finished. */
  withRunning_2(thisValue: JSValue, f: (a: BunTest, b: Pinned<ExecutionSequence>) => void): true | ThrownJsError | null {
    const shared = this.buntest.link.to;
    const buntest2 = shared !== null ? Rc.another(shared) : null;
    if (buntest2 === null) return null;
    using buntest: Pinned<Rc<BunTest, BunTest>> = buntest2;
    try {
      const running = this.running(buntest2.it.value, thisValue);
      if (running === null) return null;
      f(buntest2.it.value, running);
      return true;
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      return e;
    }
  }

  /** `null` if the test has finished. */
  withRunning_3(thisValue: JSValue, f: (a: BunTest, b: Pinned<ExecutionSequence>) => void): true | null {
    const shared = this.buntest.link.to;
    const buntest2 = shared !== null ? Rc.another(shared) : null;
    if (buntest2 === null) return null;
    using buntest: Pinned<Rc<BunTest, BunTest>> = buntest2;
    const running = this.running(buntest2.it.value, thisValue);
    if (running === null) return null;
    f(buntest2.it.value, running);
    return true;
  }

  static throwFinished(name: string): JsError {
    "use inline";
    return jsGlobalObjectThrow(`Cannot call ${name}() after its test has finished`);
  }

  /** Lets `expect()` attribute a call to this test even when other tests run concurrently. */
  stateData(thisValue: JSValue): RefDataValue | null {
    "use inline";
    return this.withRunning(thisValue, (given, sequence) => ({
      kind: RefDataValueKind.Execution,
      groupIndex: this.groupIndex,
      entryData: new EntryData(this.sequenceIndex, sequence.activeEntry, sequence.attempt),
    }));
  }

  /** Returns false if the test has finished. */
  deferFixture(thisValue: JSValue, tearDown: JSValue, timeout: u32): boolean {
    "use inline";
    return (
      this.withRunning_3(thisValue, (buntest, sequence) => {
        const when = sequence.isBeforeRunTest(buntest) ? Deferred.AroundFixture : Deferred.Fixture;
        sequence.defer(buntest, when, tearDown, timeout);
      }) !== null
    );
  }

  static result(thisValue: JSValue): JSValue {
    const getCached = resultGetCached(thisValue);
    if (getCached !== null) return getCached;
    const result = jsValueCreateEmptyObject(4);
    resultSetCached(thisValue, result);
    return result;
  }

  static syncResult(thisValue: JSValue, buntest: BunTest, sequence: Pinned<ExecutionSequence>): void {
    const result = resultGetCached(thisValue);
    const test = sequence.test(buntest);
    if (!(result !== null && test !== null)) return;
    jsValuePut<Bytes>(result, letters("state"), ascii(sequence.state(buntest)));
    jsValuePut<Bytes>(result, letters("retryCount"), jsValueFromU32((test.retryCount - sequence.remainingRetryCount) >>> 0));
    jsValuePut<Bytes>(result, letters("repeatCount"), jsValueFromU32((test.repeatCount - sequence.remainingRepeatCount) >>> 0));
  }

  static recordError(thisValue: JSValue, thrown: JSValue): void {
    const errors2 = errorsGetCached(thisValue);
    let errors: JSValue;
    if (errors2 !== null) {
      errors = errors2;
    } else {
      const errors2 = jsValueCreateEmptyArray(0);
      errorsSetCached(thisValue, errors2);
      jsValuePut<Bytes>(TestContext.result(thisValue), letters("errors"), errors2);
      errors = errors2;
    }
    const thrown2 = jsValueToError(thrown);
    let thrown3: JSValue;
    if (thrown2 !== null) {
      thrown3 = thrown2;
    } else {
      if (thrown2 === null && jsValueIsException(thrown)) return;
      thrown3 = thrown;
    }
    if (jsValueIsObject(thrown3) || jsValueIsSymbol(thrown3)) {
      jsValuePush(errors, thrown3);
      return;
    }
    const error = jsValueCreateEmptyObject(1);
    jsValuePut<Bytes>(error, letters("message"), stringIntoJs(jsValueToBunString(thrown3)));
    jsValuePush(errors, error);
  }

  static abortSignal(thisValue: JSValue): void {
    const getCached = signalGetCached(thisValue);
    const signal = getCached !== null ? abortSignalFromJs(getCached) : null;
    if (signal !== null) abortSignalSignal(signal.native, CommonAbortReason.Timeout);
  }

  getTask(thisValue: unknown): JSValue {
    const thisValue2 = jsWrapperToJs(thisValue);
    const shared = this.buntest.link.to;
    const buntest = shared !== null ? Rc.another(shared) : null;
    if (buntest === null) return JSVALUE_UNDEFINED;
    using buntest2: Pinned<Rc<BunTest, BunTest>> = buntest;
    const buntest3 = buntest.it.value;
    const sequence = this.sequence(buntest3);
    if (sequence === null) return JSVALUE_UNDEFINED;
    const test = sequence.test(buntest3);
    if (test === null) return JSVALUE_UNDEFINED;
    const name = test.base.name ?? NOTHING;
    const task = jsValueCreateEmptyObject(16);
    const id = `${buntest3.file.id}_${this.groupIndex}_${this.sequenceIndex}`;
    jsValuePut<Bytes>(task, letters("id"), createUtf8ForJs(bytesOf(id)));
    jsValuePut<Bytes>(task, letters("type"), ascii("test"));
    jsValuePut<Bytes>(task, letters("name"), createUtf8ForJs(name));
    putFullNames(task, buntest3, test.base);
    jsValuePut<Bytes>(task, letters("mode"), ascii(mode(test.base)));
    jsValuePut<Bytes>(task, letters("file"), suiteTask(buntest3, SCOPE_ID_ROOT));
    const parent = test.base.parent;
    if (parent !== null && parent !== SCOPE_ID_ROOT) jsValuePut<Bytes>(task, letters("suite"), suiteTask(buntest3, parent));
    if (test.base.mode === ScopeMode.Fails) jsValuePut<Bytes>(task, letters("fails"), JSVALUE_TRUE);
    if (test.base.concurrent) jsValuePut<Bytes>(task, letters("concurrent"), JSVALUE_TRUE);
    jsValuePut<Bytes>(task, letters("timeout"), jsValueFromU32(test.timeout));
    jsValuePut<Bytes>(task, letters("retry"), jsValueFromU32(test.retryCount));
    jsValuePut<Bytes>(task, letters("repeats"), jsValueFromU32(test.repeatCount));
    jsValuePut<Bytes>(task, letters("meta"), jsValueCreateEmptyObjectWithNullPrototype());
    jsValuePut<Bytes>(task, letters("annotations"), TestContext.annotations(thisValue2));
    jsValuePut<Bytes>(task, letters("result"), TestContext.result(thisValue2));
    jsValuePutNonEnumerable(task, letters("context"), thisValue2);
    TestContext.syncResult(thisValue2, buntest3, sequence);
    return task;
  }

  static annotations(thisValue: JSValue): JSValue {
    const annotations = annotationsGetCached(thisValue);
    if (annotations !== null) return annotations;
    const annotations2 = jsValueCreateEmptyArray(0);
    annotationsSetCached(thisValue, annotations2);
    return annotations2;
  }

  getSignal(thisValue: unknown): JSValue {
    const thisValue2 = jsWrapperToJs(thisValue);
    const signal = abortSignalCreate();
    if (this.withRunning(thisValue2, (given, sequence) => resultIsTimeout(sequence.result)) === true) {
      signalSetCached(thisValue2, signal);
      TestContext.abortSignal(thisValue2);
    }
    return signal;
  }

  getExpect(thisValue: unknown): JSValue {
    const thisValue2 = jsWrapperToJs(thisValue);
    const expect = bound(thisValue2, "expect", 1, Bun__TestContext__expect);
    const constructor_ = jsExpectGetConstructor();
    Bun__JSValue__setPrototypeDirect(expect, constructor_);
    jsValuePut<Bytes>(expect, letters("assertions"), bound(thisValue2, "assertions", 1, Bun__TestContext__assertions));
    jsValuePut<Bytes>(expect, letters("hasAssertions"), bound(thisValue2, "hasAssertions", 0, Bun__TestContext__hasAssertions));
    jsValuePut<Bytes>(expect, letters("getState"), bound(thisValue2, "getState", 0, Bun__TestContext__getState));
    jsValuePut<Bytes>(expect, letters("setState"), bound(thisValue2, "setState", 1, Bun__TestContext__setState));
    jsValuePut<Bytes>(expect, letters("soft"), bound(thisValue2, "soft", 1, Bun__TestContext__soft));
    jsValuePut<Bytes>(expect, letters("poll"), bound(thisValue2, "poll", 1, Bun__TestContext__poll));
    return expect;
  }

  getSkip(thisValue: unknown): JSValue {
    return bound(jsWrapperToJs(thisValue), "skip", 2, Bun__TestContext__skip);
  }

  getOnTestFinished(thisValue: unknown): JSValue {
    return TestContext.deferHookFunction(jsWrapperToJs(thisValue), "onTestFinished", false);
  }

  getOnTestFailed(thisValue: unknown): JSValue {
    return TestContext.deferHookFunction(jsWrapperToJs(thisValue), "onTestFailed", true);
  }

  getAnnotate(thisValue: unknown): JSValue {
    return bound(jsWrapperToJs(thisValue), "annotate", 3, Bun__TestContext__annotate);
  }

  static deferHookFunction(thisValue: JSValue, name: string, onlyIfFailed: boolean): JSValue {
    return jsFunctionCreate(name, Bun__TestContext__deferHook, 2, CreateJSFunctionOptions.default()).withBind(
      thisValue,
      CoreString.staticString(name),
      2,
      [jsValueFromBoolean(onlyIfFailed)],
    );
  }

  static deferCall(
    thisValue: JSValue,
    given: [DescriptionOrCallback, CallbackOrOptions, CallbackOrOptions],
    when: Deferred,
    name: string,
    signature: Bytes,
  ): void {
    const [first, second, third] = given;
    const args = parseArguments(
      [first, JS_LOCAL_UNDEFINED],
      second,
      third,
      { kind: SignatureKind.Str, value: signature },
      new ParseArgumentsCfg(CallbackMode.Require, FunctionKind.VitestHook, InheritedOptions.default()),
    );
    const this_ = TestContext.ofCall(thisValue);
    const x = this_.native.withRunning_3(thisValue, (buntest, sequence) => {
      const callback = args.callback;
      if (callback !== null) {
        sequence.defer(buntest, when, callback, args.options.timeout);
        return;
      }
    });
    if (x === null) throw new ThrownJsError(TestContext.throwFinished(name));
  }

  static createCell(global: true | null, structure: unknown): unknown {
    return Bun__Bindgen__TestContext__create(global, structure);
  }

  toJs(): JSValue {
    return jsWrapperToJs(intoJsWrapper(this, TestContext));
  }

  static fromJs(value: JSValue): WrapperGuard<TestContext> | null {
    "use inline";
    return jsTestContextFromJs(value);
  }
}

export function bound(
  thisValue: JSValue,
  name: string,
  length: u32,
  function_: (a: true | null, b: Gc<Ref<CallFrame>> | null) => JSValue,
): JSValue {
  return jsFunctionCreate(name, function_, length, CreateJSFunctionOptions.default()).withBind(
    thisValue,
    CoreString.staticString(name),
    length,
    [],
  );
}

function ascii(text: string): JSValue {
  return stringToJs(CoreString.staticString(text));
}

export function expect(thisValue: JSValue, received: JSValue, message: JSValue): JSValue {
  const wrapperguard = TestContext.ofCall(thisValue);
  const state = wrapperguard.native.stateData(thisValue);
  return call_in(received, message, state);
}

export function soft(thisValue: JSValue, received: JSValue, message: JSValue): JSValue {
  const wrapperguard = TestContext.ofCall(thisValue);
  const state = wrapperguard.native.stateData(thisValue);
  return Expect.softIn(received, message, state);
}

export function poll(thisValue: JSValue, callback: JSValue, options: JSValue): JSValue {
  const wrapperguard = TestContext.ofCall(thisValue);
  const state = wrapperguard.native.stateData(thisValue);
  return Expect.pollIn(callback, options, state);
}

export function assertions(thisValue: JSValue, count: JSValue): void {
  const wrapperguard = TestContext.ofCall(thisValue);
  const state = wrapperguard.native.stateData(thisValue);
  Expect.assertionsIn(count, state);
}

export function hasAssertions(thisValue: JSValue): void {
  const wrapperguard = TestContext.ofCall(thisValue);
  const state = wrapperguard.native.stateData(thisValue);
  Expect.hasAssertionsIn(state);
}

export function getState(thisValue: JSValue): JSValue {
  const wrapperguard = TestContext.ofCall(thisValue);
  const state = wrapperguard.native.stateData(thisValue);
  return getStateIn(state);
}

export function setState(thisValue: JSValue, stateToMerge: JSValue): void {
  const wrapperguard = TestContext.ofCall(thisValue);
  const state = wrapperguard.native.stateData(thisValue);
  setStateIn(stateToMerge, state);
}

/** `skip(note?)` or `skip(condition, note?)`. As in Vitest, only a literal `false` condition doesn't skip. */
export function skip(thisValue: JSValue, condition: JSValue, note: JSValue): void {
  if (condition.eq2(JSVALUE_FALSE)) return;
  const this_ = TestContext.ofCall(thisValue);
  const x = this_.native.withRunning_2(thisValue, (buntest, sequence) => {
    sequence.result = Result.Skip;
    const result = TestContext.result(thisValue);
    jsValuePut<Bytes>(result, letters("pending"), JSVALUE_TRUE);
    const note2 = jsValueIsString(condition) ? condition : note;
    if (!note2.isUndefined()) jsValuePut<Bytes>(result, letters("note"), note2);
    TestContext.syncResult(thisValue, buntest, sequence);
    throw new ThrownJsError(jsGlobalObjectThrow("test is skipped; abort execution"));
  });
  if (x !== null) {
    if (x instanceof ThrownJsError) throw x;
  } else {
    throw new ThrownJsError(TestContext.throwFinished("skip"));
  }
}

export function deferHook(
  thisValue: JSValue,
  onlyIfFailed: boolean,
  first: DescriptionOrCallback,
  second: CallbackOrOptions,
  third: CallbackOrOptions,
): void {
  "use inline";
  if (onlyIfFailed) {
    TestContext.deferCall(thisValue, [first, second, third], Deferred.OnTestFailed, "onTestFailed", letters("onTestFailed()"));
    return;
  }
  TestContext.deferCall(thisValue, [first, second, third], Deferred.OnTestFinished, "onTestFinished", letters("onTestFinished()"));
}

export function annotate(thisValue: JSValue, message: JSValue, kind: JSValue, attachment: JSValue): JSValue {
  const this_ = TestContext.ofCall(thisValue);
  if (this_.native.withRunning_3(thisValue, (given, given2) => {}) === null) throw new ThrownJsError(TestContext.throwFinished("annotate"));
  let kind2: JSValue;
  let attachment2: JSValue;
  if (jsValueIsObject(kind)) {
    kind2 = JSVALUE_UNDEFINED;
    attachment2 = kind;
  } else {
    kind2 = kind;
    attachment2 = attachment;
  }
  const annotation = jsValueCreateEmptyObject(3);
  jsValuePut<Bytes>(annotation, letters("message"), message);
  jsValuePut<Bytes>(annotation, letters("type"), kind2.isUndefined() ? ascii("notice") : kind2);
  if (!attachment2.isUndefined()) jsValuePut<Bytes>(annotation, letters("attachment"), attachment2);
  jsValuePush(TestContext.annotations(thisValue), annotation);
  return jsPromiseResolvedPromiseValue(annotation);
}

/** `TestRunner.getCurrentTest()`: the running test's `task`. In a concurrent group, only while the test's callback is on the stack. */
export function getCurrentTest(): JSValue {
  const buntest = bunTestCloneActiveStrong();
  if (buntest === null) return JSVALUE_UNDEFINED;
  using buntest2: Pinned<Rc<BunTest, BunTest>> = buntest;
  const buntestRunning = buntest.it.value.getCurrentStateData();
  const running: RefDataValue =
    buntestRunning.kind === RefDataValueKind.Execution && buntestRunning.entryData === null
      ? { kind: RefDataValueKind.Execution, groupIndex: buntestRunning.groupIndex, entryData: buntest.it.value.execution.onStack }
      : buntestRunning;
  const currentAndValidExecutionSequence = buntest.it.value.execution.getCurrentAndValidExecutionSequence(running);
  if (!(running.kind === RefDataValueKind.Execution && running.entryData !== null && currentAndValidExecutionSequence !== null))
    return JSVALUE_UNDEFINED;
  const groupIndex = running.groupIndex;
  const entryData = running.entryData;
  const sequence = currentAndValidExecutionSequence[0];
  if (sequence.testEntry === null) return JSVALUE_UNDEFINED;
  const context = sequence.withContext(buntest, groupIndex, entryData.sequenceIndex);
  return jsValueGet2(context, "task") ?? JSVALUE_UNDEFINED;
}

/** Of Vitest's `TestRunner`, only what test code calls. */
export function createTestRunner(): JSValue {
  "use inline";
  const runner = jsValueCreateEmptyObject(1);
  jsValuePut<Bytes>(
    runner,
    letters("getCurrentTest"),
    jsFunctionCreate("getCurrentTest", Bun__TestContext__getCurrentTest, 0, CreateJSFunctionOptions.default()),
  );
  return runner;
}

function mode(base: Pinned<BaseScope>): string {
  "use inline";
  switch (base.mode) {
    case ScopeMode.Skip:
    case ScopeMode.FilteredOut:
      return "skip";
    case ScopeMode.Todo:
      return "todo";
    default:
      if (base.only === Only.Yes) return "only";
      return "run";
  }
}

function fileName(buntest: BunTest): Buf {
  const self = pinned(GenericPath.relative(FileSystem.instance().topLevelDir(), buntest.file.path).intoPortable());
  return Buf.of(self.asSlice());
}

function putFullNames(task: JSValue, buntest: BunTest, base: Pinned<BaseScope>): void {
  const names = pinned(new Vec<Bytes>());
  const name = base.name;
  if (name !== null) names.push(name);
  const iterator = buntest.scopesFrom(base.parent);
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    const name = next.base.name;
    if (name === null) continue;
    names.push(name);
  }
  reversePart(names.room, 0, names.length);
  const all = pinned(new Buf());
  let isFirst = true;
  for (const name of names.all()) {
    if (!isFirst) all.addShort(0x203e20n, 3);
    isFirst = false;
    all.add(name);
  }
  jsValuePut<Bytes>(task, letters("fullTestName"), createUtf8ForJs(all.bytes()));
  const buntestFileName = pinned(fileName(buntest));
  names.insert(0, buntestFileName.bytes());
  const buf = pinned(new Buf());
  let isFirst2 = true;
  for (const name of names.all()) {
    if (!isFirst2) buf.addShort(0x203e20n, 3);
    isFirst2 = false;
    buf.add(name);
  }
  jsValuePut<Bytes>(task, letters("fullName"), createUtf8ForJs(buf.bytes()));
}

/** Vitest's `Suite` for a describe block, or its `File` for the root scope. Cached in `DescribeScope.task`. */
export function suiteTask(buntest: BunTest, scope: ScopeId): JSValue {
  const preload = buntest.scope(scope);
  const scope2 = preload.base.parent === null ? buntest.scope(SCOPE_ID_ROOT) : preload;
  const task = scope2.task;
  if (task !== null) return task.get();
  scope2.task ??= Strong.create(jsValueCreateEmptyObject(10));
  const task2 = scope2.task.get();
  const base = scope2.base;
  jsValuePut<Bytes>(task2, letters("type"), ascii("suite"));
  jsValuePut<Bytes>(task2, letters("mode"), ascii(mode(base)));
  jsValuePut<Bytes>(task2, letters("meta"), jsValueCreateEmptyObjectWithNullPrototype());
  if (scope2.id === SCOPE_ID_ROOT) {
    const name = createUtf8ForJs(fileName(buntest).bytes());
    jsValuePut<Bytes>(task2, letters("name"), name);
    jsValuePut<Bytes>(task2, letters("fullName"), name);
    jsValuePut<Bytes>(task2, letters("filepath"), createUtf8ForJs(buntest.file.path));
    jsValuePut<Bytes>(task2, letters("file"), task2);
    return task2;
  }
  const name = base.name;
  jsValuePut<Bytes>(task2, letters("name"), createUtf8ForJs(name ?? NOTHING));
  putFullNames(task2, buntest, base);
  jsValuePut<Bytes>(task2, letters("file"), suiteTask(buntest, SCOPE_ID_ROOT));
  const parent = base.parent;
  if (parent !== null && parent !== SCOPE_ID_ROOT) jsValuePut<Bytes>(task2, letters("suite"), suiteTask(buntest, parent));
  return task2;
}

/** Rejects rather than throws, so the report shows the error's own stack and not the `throw` site's. */
export function rejectWithThis(thisValue: JSValue): JSValue {
  return jsPromiseToJs(jsPromiseRejectedPromise(thisValue));
}

/**
 * Only an extended `test`'s hooks have fixtures. Any other callback that destructures one fails when the hook runs.
 * `contextIndex` is 1 for `aroundAll`, whose first parameter is `runSuite`.
 */
export function suiteHook(name: string, callback: JSValue, contextIndex: usize, hasFixtures: boolean): JSValue {
  let ordinal: string;
  let hint: string;
  if (contextIndex === 0) {
    ordinal = "first";
    hint = `The suite is the second argument: ${name}(({}, suite) => {})`;
  } else {
    ordinal = "second";
    hint = `The suite is the third argument: ${name}((runSuite, {}, suite) => {})`;
  }
  const contextParameter = contextParameterOf(callback, contextIndex);
  let error: JSValue;
  switch (contextParameter.kind) {
    case ContextParameterKind.Absent:
      return callback;
    case ContextParameterKind.TextLeftOut:
      if (!hasFixtures) return callback;
      error = jsGlobalObjectCreateErrorInstance(`${name}(): ${TEXT_LEFT_OUT}`);
      break;
    case ContextParameterKind.Properties: {
      const names = contextParameter.value;
      if (hasFixtures || names.length === 0) return callback;
      const contextParameterNames = contextParameter.value;
      const names2 = mappedList<Bytes, string>(contextParameterNames.all(), item => `"${asUtf8(item)}"`);
      error = jsGlobalObjectCreateErrorInstance(
        `${name}() has no fixtures for its callback, which destructures ${names2.all().join(", ")}. ${hint}`,
      );
      break;
    }
    case ContextParameterKind.RestProperty:
      error = jsGlobalObjectCreateErrorInstance(`${name}() has no fixtures for its callback, which destructures a rest property. ${hint}`);
      break;
    case ContextParameterKind.Other:
      if (contextParameter.value !== null) {
        const parameter = contextParameter.value;
        error = jsGlobalObjectCreateErrorInstance(
          `${name}() expects the ${ordinal} parameter of its callback to be an object destructuring pattern, received "${asUtf8(parameter)}". ${hint}`,
        );
        break;
      }
      if (contextParameter.value === null) {
        error = jsGlobalObjectCreateErrorInstance(
          `${name}() expects the ${ordinal} parameter of its callback to be an object destructuring pattern. ${hint}`,
        );
        break;
      }
      unreachable();
  }
  return rejecting(error);
}

export function rejecting(error: JSValue): JSValue {
  // Never read. Holding the call site keeps GC from flattening `error`'s stack frames before it's reported.
  return jsFunctionCreate("", Bun__TestContext__rejectWithThis, 0, CreateJSFunctionOptions.default()).withBind(
    error,
    CoreString.staticString(""),
    0,
    [ExpectDeferred.captureCallSite()],
  );
}
