"use on demand";
import { Ref, unreachable } from "../../../../rust/core.ts";
import { Formatter, displayed, formatted, shownFloat64, tinted } from "../../../../rust/formatting.ts";
import { int, u64 } from "dough";
import { JsError, ThrownJsError } from "../../../bun-core/global.ts";
import { enableAnsiColorsStderr } from "../../../bun-core/output.ts";
import { JSMockFunctionGetCalls } from "../../../codegen/cpp.ts";
import { jsGlobalObjectThrow } from "../../../jsc/jsglobal-object.ts";
import {
  jsValueArrayIterator,
  jsValueCreateArrayFromSlice,
  jsValueGetIndex,
  jsValueGetLength,
  jsValueIsArray,
  jsValueJestDeepEquals,
  jsValueToBoolean,
  jsValueToNumber,
} from "../../../jsc/jsvalue.ts";
import type { JSValue } from "../../../model/jsc/js-value.ts";
import { DiffFormatter } from "../diff-format.ts";
import type { Expect } from "../expect.ts";
import { EXPECTED, type Matcher, type MatcherCall, NO_PARAMS, type Params } from "./matcher.ts";
import { Rows, failCalledLess, failNotCalled, noArgument, nthArgument, stateArray, throwNotAMock, timesArgument } from "./mock.ts";

const ARGUMENTS: Params = ["...expected", "\u001b[32m...expected\u001b[0m"];

function numberOfCalls(m: Pinned<Matcher>, mock: JSValue): u64 {
  const calls = JSMockFunctionGetCalls(mock);
  if (jsValueIsArray(calls)) return jsValueGetLength(calls);
  throw new ThrownJsError(throwNotAMock("", mock));
}

function mockCallsCalls(m: Pinned<Matcher>, mock: JSValue): [JSValue, u32] {
  const calls = JSMockFunctionGetCalls(mock);
  if (!jsValueIsArray(calls)) {
    const error = m
      .withSignedNot(false)
      .fail(
        tinted(
          enableAnsiColorsStderr(),
          c => `Matcher error: ${c.red}received${c.r} value must be a mock function\nReceived: ${formatted(f => m.show(mock)(f))}`,
        ),
      );
    throw new ThrownJsError(error);
  }
  return [calls, int(jsValueGetLength(calls) & 0xffffffffn)];
}

/** `notACall`: script put something else than an array in `mock.calls`. */
function hasArguments(call: JSValue | null, expected: Lasting<JSValue[]>, notACall: () => JsError): boolean {
  if (call === null) return false;
  if (!jsValueIsArray(call)) throw new ThrownJsError(notACall());
  const arguments_ = jsValueArrayIterator(call);
  if (arguments_.len !== expected.length) return false;
  for (const expected2 of expected) {
    const argument = arguments_.next();
    if (argument !== null && !jsValueJestDeepEquals(argument, expected2)) return false;
  }
  return true;
}

function throwNotACall(): JsError {
  "use cold";
  return jsGlobalObjectThrow("Internal error: expected mock call item to be an array of arguments.");
}

function listCalls(calls: JSValue): (a: Formatter) => true | null {
  return (f: Formatter): true | null => {
    let result: u64 | null;
    try {
      result = jsValueGetLength(calls);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      const error = e.error;
      if (!(error === JsError.Thrown || error === JsError.Terminated)) unreachable();
      result = null;
    }
    const result2 = result;
    if (result2 === null) return null;
    const count = int(result2 & 0xffffffffn);
    if (count === 0) {
      f.add("(no calls)");
      return true;
    }
    const rows = Rows.new(f, 4);
    const ref: Gc<Ref<[u32, u32]>> = new Ref<[u32, u32]>([0, count]);
    const from = ref.value[0];
    const end = ref.value[1];
    let found: boolean = true;
    for (let item = from; item < end; item++) {
      const f2 = (index: u32): true | null => {
        const x = "";
        let result: JSValue | null;
        try {
          result = jsValueGetIndex(calls, index);
        } catch (e) {
          if (!(e instanceof ThrownJsError)) throw e;
          const error = e.error;
          if (!(error === JsError.Thrown || error === JsError.Terminated)) unreachable();
          result = null;
        }
        if (result === null) return null;
        return rows.add(x, result);
      };
      if (f2(item) === null) {
        found = false;
        break;
      }
    }
    return found ? true : null;
  };
}

function failNumberOfCalls(m: Pinned<Matcher>, relation: string, expected: u32, count: u64): JSValue {
  "use cold";
  throw new ThrownJsError(
    enableAnsiColorsStderr()
      ? m.fail(
          `Expected number of calls: ${relation}\u001b[32m${expected}\u001b[0m\nReceived number of calls: \u001b[31m${count}\u001b[0m\n`,
        )
      : m.fail(`Expected number of calls: ${relation}${expected}\nReceived number of calls: ${count}\n`),
  );
}

function calledTimes(m: Pinned<Matcher>, count: u64, times: u32): JSValue {
  if (m.passes(count === u64(times))) return m.pass();
  return failNumberOfCalls(m, m.notWord(), times, count);
}

export function toHaveBeenCalled(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const [m, mock]: [Pinned<Matcher>, JSValue] = this_.start("toHaveBeenCalled", NO_PARAMS);
  const count = numberOfCalls(m, mock);
  noArgument(m, expected);
  if (m.passes(count > 0n)) return m.pass();
  if (m.not()) return failNumberOfCalls(m, "", 0, count);
  return failNumberOfCalls(m, ">= ", 1, count);
}

export function toHaveBeenCalledOnce(self: Expect, this_: MatcherCall): JSValue {
  const [m, mock]: [Pinned<Matcher>, JSValue] = this_.start("toHaveBeenCalledOnce", EXPECTED);
  return calledTimes(m, numberOfCalls(m, mock), 1);
}

export function toHaveBeenCalledTimes(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const [m, mock]: [Pinned<Matcher>, JSValue] = this_.start("toHaveBeenCalledTimes", EXPECTED);
  const count = numberOfCalls(m, mock);
  return calledTimes(m, count, timesArgument(m, expected));
}

export function toHaveBeenCalledWith(self: Expect, this_: MatcherCall, expected: Lasting<JSValue[]>): JSValue {
  const [m, mock]: [Pinned<Matcher>, JSValue] = this_.start("toHaveBeenCalledWith", ARGUMENTS);
  const expected2 = expected;
  const [calls, count]: [JSValue, u32] = mockCallsCalls(m, mock);
  let matched: boolean = false;
  const items = jsValueArrayIterator(calls);
  while (!matched) {
    const call = items.next();
    if (call === null) break;
    matched = hasArguments(call, expected2, () => throwNotACall());
  }
  if (m.passes(matched)) return m.pass();
  const expected3 = jsValueCreateArrayFromSlice(expected2);
  if (m.not()) {
    throw new ThrownJsError(
      m.fail(
        tinted(
          enableAnsiColorsStderr(),
          c => `Expected mock function not to have been called with: ${c.green}${formatted(f => m.show(expected3)(f))}${c.r}\nBut it was.`,
        ),
      ),
    );
  }
  if (count === 0) return failNotCalled(m, expected3);
  if (count === 1) return m.failDiff(expected3, jsValueGetIndex(calls, 0));
  const error = m.fail(
    tinted(
      enableAnsiColorsStderr(),
      c =>
        `    ${c.green}Expected${c.r}: ${formatted(f => m.show(expected3)(f))}\n    ${c.red}Received${c.r}:\n${formatted(f => listCalls(calls)(f))}\n\n    Number of calls: ${count}\n`,
    ),
  );
  throw new ThrownJsError(error);
}

export function toHaveBeenCalledExactlyOnceWith(self: Expect, this_: MatcherCall, expected: Lasting<JSValue[]>): JSValue {
  const [m, mock]: [Pinned<Matcher>, JSValue] = this_.start("toHaveBeenCalledExactlyOnceWith", ARGUMENTS);
  const expected2 = expected;
  const [calls, count]: [JSValue, u32] = mockCallsCalls(m, mock);
  const call = count === 1 ? jsValueGetIndex(calls, 0) : null;
  const matched = hasArguments(call, expected2, () => throwNotACall());
  if (m.passes(matched)) return m.pass();
  const expected3 = jsValueCreateArrayFromSlice(expected2);
  if (m.not()) {
    const error = m.fail(
      tinted(
        enableAnsiColorsStderr(),
        c =>
          `Expected mock function not to have been called exactly once with: ${c.green}${formatted(f => m.show(expected3)(f))}${c.r}\nBut it was.`,
      ),
    );
    throw new ThrownJsError(error);
  }
  if (call !== null) return m.failDiff(expected3, call);
  if (call === null && count === 0) return failNotCalled(m, expected3);
  const error = m.fail(
    tinted(
      enableAnsiColorsStderr(),
      c =>
        `    ${c.green}Expected${c.r}: ${formatted(f => m.show(expected3)(f))}\n    ${c.red}Received${c.r}:\n${formatted(f => listCalls(calls)(f))}\n\n    Expected number of calls: ${c.green}1${c.r}\n    Received number of calls: ${c.red}${count}${c.r}\n`,
    ),
  );
  throw new ThrownJsError(error);
}

export function toHaveBeenLastCalledWith(self: Expect, this_: MatcherCall, expected: Lasting<JSValue[]>): JSValue {
  const [m, mock]: [Pinned<Matcher>, JSValue] = this_.start("toHaveBeenLastCalledWith", ARGUMENTS);
  const expected2 = expected;
  const [calls, count]: [JSValue, u32] = mockCallsCalls(m, mock);
  const call = count > 0 ? jsValueGetIndex(calls, (count - 1) >>> 0) : null;
  const matched = hasArguments(call, expected2, () => throwNotAMock(" with calls", mock));
  if (m.passes(matched)) return m.pass();
  const expected3 = jsValueCreateArrayFromSlice(expected2);
  if (m.not()) {
    throw new ThrownJsError(
      m.fail(
        tinted(
          enableAnsiColorsStderr(),
          c => `Expected last call not to be with: ${c.green}${formatted(f => m.show(expected3)(f))}${c.r}\nBut it was.`,
        ),
      ),
    );
  }
  if (call !== null) return m.failDiff(expected3, call);
  return failNotCalled(m, expected3);
}

export function toHaveBeenNthCalledWith(self: Expect, this_: MatcherCall, nth: JSValue, expected: Lasting<JSValue[]>): JSValue {
  const [m, mock]: [Pinned<Matcher>, JSValue] = this_.start("toHaveBeenNthCalledWith", [
    "n, ...expected",
    "\u001b[32mn\u001b[0m, \u001b[32m...expected\u001b[0m",
  ]);
  const expected2 = expected;
  const [calls, count]: [JSValue, u32] = mockCallsCalls(m, mock);
  const nth2 = nthArgument(m, nth, "requires a positive integer as the first argument", "first argument must be a positive integer");
  const call = nth2 <= count ? jsValueGetIndex(calls, (nth2 - 1) >>> 0) : null;
  const matched = hasArguments(call, expected2, () => throwNotACall());
  if (m.passes(matched)) return m.pass();
  const expected3 = jsValueCreateArrayFromSlice(expected2);
  if (m.not()) {
    throw new ThrownJsError(
      m.fail(
        tinted(
          enableAnsiColorsStderr(),
          c => `Expected call #${nth2} not to be with: ${c.green}${formatted(f => m.show(expected3)(f))}${c.r}\nBut it was.`,
        ),
      ),
    );
  }
  if (call !== null) {
    const diff = DiffFormatter.new(call, expected3, false);
    throw new ThrownJsError(m.fail(`Call #${nth2}:\n${displayed(diff)}\n`));
  }
  return failCalledLess(m, count, nth2, "");
}

export function toHaveBeenCalledBefore(self: Expect, this_: MatcherCall, other: JSValue, mustBeCalled: JSValue): JSValue {
  const [m, mock]: [Pinned<Matcher>, JSValue] = this_.start("toHaveBeenCalledBefore", EXPECTED);
  return calledInOrder(m, mock, other, mustBeCalled, Order.Before);
}

export function toHaveBeenCalledAfter(self: Expect, this_: MatcherCall, other: JSValue, mustBeCalled: JSValue): JSValue {
  const [m, mock]: [Pinned<Matcher>, JSValue] = this_.start("toHaveBeenCalledAfter", EXPECTED);
  return calledInOrder(m, mock, other, mustBeCalled, Order.After);
}

const enum Order {
  Before,
  After,
}

function firstInvocation(mock: JSValue): number | null {
  const order = stateArray(mock, "invocationCallOrder", " with calls");
  if (jsValueGetLength(order) === 0n) return null;
  return jsValueToNumber(jsValueGetIndex(order, 0));
}

function calledInOrder(m: Pinned<Matcher>, mock: JSValue, other: JSValue, mustBeCalled: JSValue, order: Order): JSValue {
  mockCallsCalls(m, mock);
  if (!jsValueIsArray(JSMockFunctionGetCalls(other))) {
    throw new ThrownJsError(
      m.fail(
        tinted(
          enableAnsiColorsStderr(),
          c => `Matcher error: ${c.green}expected${c.r} value must be a mock function\nExpected: ${formatted(f => m.show(other)(f))}`,
        ),
      ),
    );
  }
  const received = firstInvocation(mock);
  const expected = firstInvocation(other);
  let word: string;
  let first: number | null;
  let second: number | null;
  if (order === Order.Before) {
    word = "before";
    first = received;
    second = expected;
  } else {
    word = "after";
    first = expected;
    second = received;
  }
  let matched: boolean;
  if (first === null) {
    matched = !mustBeCalled.isUndefined() && !jsValueToBoolean(mustBeCalled);
  } else if (first !== null && second === null) {
    matched = false;
  } else {
    if (!(first !== null && second !== null)) unreachable();
    matched = first < second;
  }
  if (m.passes(matched)) return m.pass();
  const show =
    (invocation: number | null): ((a: Formatter) => true | null) =>
    (f: Formatter): true | null => {
      if (invocation !== null) {
        f.add(`invocation ${shownFloat64(invocation, null)}`);
        return true;
      }
      f.add("(no calls)");
      return true;
    };
  let error: JsError;
  if (enableAnsiColorsStderr()) {
    error = m.fail(
      `Expected the first call of \u001b[31mreceived\u001b[0m ${m.notWord()}to be ${word} the first call of \u001b[32mexpected\u001b[0m\n\nFirst call of received: \u001b[31m${formatted(f => show(received)(f))}\u001b[0m\nFirst call of expected: \u001b[32m${formatted(f => show(expected)(f))}\u001b[0m\n`,
    );
  } else {
    error = m.fail(
      `Expected the first call of received ${m.notWord()}to be ${word} the first call of expected\n\nFirst call of received: ${formatted(f => show(received)(f))}\nFirst call of expected: ${formatted(f => show(expected)(f))}\n`,
    );
  }
  throw new ThrownJsError(error);
}
