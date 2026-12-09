"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { pinned, reversePart, vecOf } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { ThrownJsError } from "../../../bun-core/global.ts";
import { stateGetCached, stateSetCached } from "../../../codegen/generated-bindgen-bun-runtime.ts";
import { createUtf8ForJs } from "../../../jsc/bun-string-jsc.ts";
import { jsGlobalObjectThrow, jsGlobalObjectThrowInvalidArgumentTypeValue } from "../../../jsc/jsglobal-object.ts";
import { JSPropertyIteratorOptions } from "../../../jsc/jsproperty-iterator.ts";
import {
  jsValueCreateEmptyArray,
  jsValueCreateEmptyObject,
  jsValueFromBoolean,
  jsValueFromU32,
  jsValueIsUint32AsAnyInt,
  jsValuePut,
  jsValuePutMayBeIndex,
  jsValueToBoolean,
  jsValueToU32,
} from "../../../jsc/jsvalue.ts";
import type { Rc } from "../../../model/alloc/rcs/rc.ts";
import { JSPropertyIterator } from "../../../model/jsc/js-property-iterator.ts";
import { JSVALUE_NULL, JSVALUE_UNDEFINED, type JSValue } from "../../../model/jsc/js-value.ts";
import {
  type BunTest,
  type ExecutionEntry,
  type RefDataValue,
  bunTestCloneActiveStrong,
  callingIsVitest,
  refDataValueSequence,
} from "../bun-test.ts";
import { type ExecutionSequence, type ExpectAssertions, ExpectAssertionsKind } from "../execution.ts";
import { ExpectMatcherUtils } from "../expect.ts";

/** `withEmptyNames` keeps `describe("")` blocks in the name, which only Jest's snapshot format does. */
export function fullTestName(buntest: BunTest, entry: Pinned<ExecutionEntry>, separator: Bytes, withEmptyNames: boolean): Buf {
  const names = pinned(vecOf([entry.base.name ?? letters("(unnamed)")]));
  const iterator = buntest.scopesFrom(entry.base.parent);
  for (let scope = iterator.iteratorNext(); scope !== null; scope = iterator.iteratorNext()) {
    const name = scope.base.name;
    if (name !== null && (withEmptyNames || name.length !== 0)) names.push(name);
  }
  reversePart(names.room, 0, names.length);
  const all = pinned(new Buf());
  let isFirst = true;
  for (const name of names.all()) {
    if (!isFirst) all.add(separator);
    isFirst = false;
    all.add(name);
  }
  return all.moved();
}

/** Returns `null` outside a test, and in concurrent tests unless `test` names one. */
function withSequence<R>(test: RefDataValue | null, f: (a: BunTest, b: Pinned<ExecutionSequence>) => R): R | null {
  const buntest = bunTestCloneActiveStrong();
  if (buntest === null) return null;
  let xLives = true;
  try {
    const executionSequence = refDataValueSequence(test ?? buntest.it.value.getCurrentStateData(), buntest.it.value);
    return executionSequence !== null ? f(buntest.it.value, executionSequence) : null;
  } finally {
    if (xLives) buntest.drop();
  }
}

/** Returns `null` outside a test, and in concurrent tests unless `test` names one. */
function withSequence_OptionVecU8Fn(
  test: RefDataValue | null,
  f: (a: BunTest, b: Pinned<ExecutionSequence>) => Pinned<Buf> | null,
): Pinned<Buf> | null | undefined {
  const buntest = bunTestCloneActiveStrong();
  if (buntest === null) return undefined;
  let xLives = true;
  try {
    const executionSequence = refDataValueSequence(test ?? buntest.it.value.getCurrentStateData(), buntest.it.value);
    return executionSequence !== null ? f(buntest.it.value, executionSequence) : undefined;
  } finally {
    if (xLives) buntest.drop();
  }
}

/** Returns `null` outside a test, and in concurrent tests unless `test` names one. */
function withSequence_UnitFn(test: RefDataValue | null, f: (a: BunTest, b: Pinned<ExecutionSequence>) => void): true | null {
  const buntest = bunTestCloneActiveStrong();
  if (buntest === null) return null;
  let xLives = true;
  try {
    const executionSequence = refDataValueSequence(test ?? buntest.it.value.getCurrentStateData(), buntest.it.value);
    if (executionSequence !== null) {
      f(buntest.it.value, executionSequence);
      return true;
    }
    return null;
  } finally {
    if (xLives) buntest.drop();
  }
}

export function assertionCalls(test: RefDataValue | null): u32 {
  "use inline";
  return withSequence<u32>(test, (given, sequence) => sequence.expectCallCount) ?? 0;
}

export function expectedAssertionsNumber(test: RefDataValue | null): u32 | null {
  "use inline";
  const sequence = withSequence(test, (given, sequence) => sequence.expectAssertions);
  if (sequence !== null && sequence.kind === ExpectAssertionsKind.Exact) return sequence.value;
  return null;
}

export function isExpectingAssertions(test: RefDataValue | null): boolean {
  "use inline";
  const sequence = withSequence(test, (given, sequence) => sequence.expectAssertions);
  return sequence !== null && sequence.kind === ExpectAssertionsKind.AtLeastOne;
}

export function currentTestName(test: RefDataValue | null): JSValue {
  const name = withSequence_OptionVecU8Fn(test, (buntest, sequence) => {
    const entry = sequence.test(buntest);
    return entry !== null ? fullTestName(buntest, entry, callingIsVitest(entry.calling) ? letters(" > ") : letters(" "), false) : null;
  });
  const name2 = name !== undefined ? name : null;
  if (name2 !== null) return createUtf8ForJs(name2.bytes());
  return JSVALUE_UNDEFINED;
}

export function testPath(): JSValue {
  const buntest = bunTestCloneActiveStrong();
  if (buntest === null) return JSVALUE_UNDEFINED;
  using buntest2: Pinned<Rc<BunTest, BunTest>> = buntest;
  return createUtf8ForJs(buntest.it.value.file.path);
}

function toCount(name: string, value: JSValue): u32 {
  if (!jsValueIsUint32AsAnyInt(value))
    throw new ThrownJsError(jsGlobalObjectThrowInvalidArgumentTypeValue(name, "non-negative integer", value));
  return jsValueToU32(value);
}

/** One object per global, so properties that `setState` or a caller adds persist between calls. */
function stateObject(): JSValue {
  const utils = ExpectMatcherUtils.singleton();
  const getCached = stateGetCached(utils);
  if (getCached !== null) return getCached;
  const state = jsValueCreateEmptyObject(6);
  stateSetCached(utils, state);
  return state;
}

export function getState(): JSValue {
  return getStateIn(null);
}

export function getStateIn(test: RefDataValue | null): JSValue {
  const state = stateObject();
  jsValuePut<Bytes>(state, letters("assertionCalls"), jsValueFromU32(assertionCalls(test)));
  jsValuePut<Bytes>(state, letters("currentTestName"), currentTestName(test));
  const assertionsNumber = expectedAssertionsNumber(test);
  jsValuePut<Bytes>(
    state,
    letters("expectedAssertionsNumber"),
    assertionsNumber !== null ? jsValueFromU32(assertionsNumber) : JSVALUE_NULL,
  );
  jsValuePut<Bytes>(state, letters("isExpectingAssertions"), jsValueFromBoolean(isExpectingAssertions(test)));
  jsValuePut<Bytes>(state, letters("suppressedErrors"), jsValueCreateEmptyArray(0));
  jsValuePut<Bytes>(state, letters("testPath"), testPath());
  return state;
}

export function setState(state: JSValue): void {
  setStateIn(state, null);
}

export function setStateIn(partial: JSValue, test: RefDataValue | null): void {
  const partialObject = partial.getObject();
  if (partialObject === null) throw new ThrownJsError(jsGlobalObjectThrowInvalidArgumentTypeValue("state", "object", partial));
  const state = stateObject();
  let assertionCalls: u32 | null = null as u32 | null;
  let expectedAssertionsNumber: u32 | null | undefined = undefined as u32 | null | undefined;
  let isExpectingAssertions: boolean | null = null as boolean | null;
  const iter = pinned(JSPropertyIterator.init(partialObject, JSPropertyIteratorOptions.new(false, true)));
  for (let item = iter.next(); item !== null; item = iter.next()) {
    const [key, jsValue] = item;
    if (key.eqAscii(letters("assertionCalls"))) {
      assertionCalls = toCount("state.assertionCalls", jsValue);
    } else if (key.eqAscii(letters("expectedAssertionsNumber"))) {
      expectedAssertionsNumber = jsValue.isUndefinedOrNull() ? null : toCount("state.expectedAssertionsNumber", jsValue);
    } else if (key.eqAscii(letters("isExpectingAssertions"))) {
      isExpectingAssertions = jsValueToBoolean(jsValue);
    } else {
      jsValuePutMayBeIndex(state, key, jsValue);
    }
  }
  if (assertionCalls === null && expectedAssertionsNumber === undefined && isExpectingAssertions === null) return;
  const applied = withSequence_UnitFn(test, (given, sequence) => {
    const count = assertionCalls;
    if (count !== null) sequence.expectCallCount = count;
    const count2 = expectedAssertionsNumber;
    const expectAssertions = sequence.expectAssertions;
    if (count2 !== undefined && count2 !== null) {
      sequence.expectAssertions = { kind: ExpectAssertionsKind.Exact, value: count2 } as ExpectAssertions;
    } else if (count2 !== undefined && count2 === null && expectAssertions.kind === ExpectAssertionsKind.Exact) {
      sequence.expectAssertions = { kind: ExpectAssertionsKind.NotSet } as ExpectAssertions;
    }
    const sequenceExpectAssertions = sequence.expectAssertions;
    if (isExpectingAssertions !== null && isExpectingAssertions && sequenceExpectAssertions.kind === ExpectAssertionsKind.NotSet) {
      sequence.expectAssertions = { kind: ExpectAssertionsKind.AtLeastOne } as ExpectAssertions;
      return;
    }
    if (isExpectingAssertions !== null && !isExpectingAssertions && sequenceExpectAssertions.kind === ExpectAssertionsKind.AtLeastOne) {
      sequence.expectAssertions = { kind: ExpectAssertionsKind.NotSet } as ExpectAssertions;
      return;
    }
  });
  if (applied === null)
    throw new ThrownJsError(
      jsGlobalObjectThrow(
        "expect.setState() cannot set the assertion counters in the describe phase, in concurrent tests, between tests, or after test execution has completed",
      ),
    );
}
