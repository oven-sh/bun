"use on demand";
import { Ref, unreachable } from "../../../../rust/core.ts";
import { Formatter, displayed, formatted, tinted } from "../../../../rust/formatting.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { bitOf, int, letters } from "dough";
import { JsError, ThrownJsError } from "../../../bun-core/global.ts";
import { enableAnsiColorsStderr } from "../../../bun-core/output.ts";
import type { CoreString } from "../../../bun-core/string/index.ts";
import { JSMockFunctionGetReturns } from "../../../codegen/cpp.ts";
import { BUILTIN_NAME_Type } from "../../../jsc/index.ts";
import type { JSArrayIterator } from "../../../jsc/jsarray-iterator.ts";
import {
  jsValueArrayIterator,
  jsValueFastGet,
  jsValueGet2,
  jsValueGetDirectIndex,
  jsValueGetIndex,
  jsValueGetLength,
  jsValueIsArray,
  jsValueIsObject,
  jsValueIsString,
  jsValueJestDeepEquals,
  jsValueToBunString,
} from "../../../jsc/jsvalue.ts";
import { JSVALUE_UNDEFINED, type JSValue } from "../../../model/jsc/js-value.ts";
import { markedArgumentBufferAppend, newMarkedArgumentBuffer } from "../../../model/jsc/marked-argument-buffer.ts";
import { DiffFormatter } from "../diff-format.ts";
import type { Expect } from "../expect.ts";
import { EXPECTED, type Matcher, type MatcherCall, NO_PARAMS, type Params } from "./matcher.ts";
import { Rows, failCalledLess, failNotCalled, noArgument, nthArgument, stateArray, throwNotAMock, timesArgument } from "./mock.ts";

const NTH_EXPECTED: Params = ["n, expected", "\u001b[32mn\u001b[0m, \u001b[32mexpected\u001b[0m"];

/** `null` if script put something else than a `{ type: string }` in the array. */
function mockResultsTypeOf(entry: JSValue): CoreString | null {
  if (jsValueIsObject(entry)) {
    const name = jsValueFastGet(entry, BUILTIN_NAME_Type);
    if (name !== null && jsValueIsString(name)) return jsValueToBunString(name);
  }
  return null;
}

function valueOf(entry: JSValue): JSValue {
  return jsValueGet2(entry, "value") ?? JSVALUE_UNDEFINED;
}

/** The `type` of an entry of `mock.results`. */
const enum ResultType {
  Return,
  Throw,
  Incomplete,
}

function resultTypeOf(entry: JSValue): ResultType | null {
  const name = mockResultsTypeOf(entry);
  return name !== null && name.eqAscii(letters("return"))
    ? ResultType.Return
    : name !== null && name.eqAscii(letters("throw"))
      ? ResultType.Throw
      : name !== null && name.eqAscii(letters("incomplete"))
        ? ResultType.Incomplete
        : null;
}

function resultTypeOfValid(entry: JSValue): ResultType {
  "use inline";
  const resultType = resultTypeOf(entry);
  if (resultType === null) throw new ThrownJsError(throwNotAMock(" with returns", entry));
  return resultType;
}

const enum OutcomeKind {
  Value,
  Error,
  Pending,
}
type Outcome =
  | { readonly kind: OutcomeKind.Value; readonly value: JSValue }
  | { readonly kind: OutcomeKind.Error; readonly value: JSValue }
  | { readonly kind: OutcomeKind.Pending };

const enum Kind {
  /** `mock.results` */
  Returned,
  /** `mock.settledResults` */
  Resolved,
}

class Results implements Value {
  constructor(
    readonly kind: Kind,
    readonly entries: JSValue,
    readonly count: u32,
  ) {}

  static of(m: Pinned<Matcher>, mock: JSValue, kind: Kind): Results {
    let entries = JSMockFunctionGetReturns(mock);
    if (!jsValueIsArray(entries)) throw new ThrownJsError(throwNotAMock("", mock));
    if (kind === Kind.Resolved) entries = stateArray(mock, "settledResults", " with returns");
    return new Results(kind, entries, int(jsValueGetLength(entries) & 0xffffffffn));
  }

  outcome(index: u32): Outcome {
    if (this.kind === Kind.Returned) {
      const entry = jsValueGetDirectIndex(this.entries, index);
      const resultType = resultTypeOf(entry);
      return resultType !== null && resultType === ResultType.Return
        ? { kind: OutcomeKind.Value, value: valueOf(entry) }
        : resultType !== null && resultType === ResultType.Throw
          ? { kind: OutcomeKind.Error, value: valueOf(entry) }
          : { kind: OutcomeKind.Pending };
    }
    const entry = jsValueGetIndex(this.entries, index);
    const name = mockResultsTypeOf(entry);
    if (name === null) return { kind: OutcomeKind.Pending };
    const value = valueOf(entry);
    return name.eqAscii(letters("fulfilled"))
      ? { kind: OutcomeKind.Value, value }
      : name.eqAscii(letters("rejected"))
        ? { kind: OutcomeKind.Error, value }
        : { kind: OutcomeKind.Pending };
  }

  countValues(): u32 {
    let values: u32 = 0;
    if (this.kind === Kind.Returned) {
      const entries = jsValueArrayIterator(this.entries);
      for (let entry = entries.next(); entry !== null; entry = entries.next()) {
        const more = bitOf(resultTypeOfValid(entry) === ResultType.Return);
        values = (values + more) >>> 0;
      }
    } else {
      const end = this.count;
      for (let index = 0; index < end; index++) {
        const outcome = this.outcome(index);
        values = (values + bitOf(outcome.kind === OutcomeKind.Value)) >>> 0;
      }
    }
    return values;
  }
}

const enum Times {
  AtLeastOnce,
  Exactly,
}

function hasValues(m: Pinned<Matcher>, mock: JSValue, kind: Kind, times: Times, argument: JSValue): JSValue {
  const results = Results.of(m, mock, kind);
  let expected: u32;
  if (times === Times.AtLeastOnce) {
    noArgument(m, argument);
    expected = 1;
  } else if (times === Times.Exactly && kind === Kind.Returned) {
    expected = Math.min(timesArgument(m, argument), Math.abs(0x7fffffff));
  } else {
    expected = timesArgument(m, argument);
  }
  const values = results.countValues();
  const matched = times === Times.AtLeastOnce ? values >= expected : values === expected;
  if (m.passes(matched)) return m.pass();
  let noun: string;
  let calls: string;
  if (kind === Kind.Returned) {
    noun = "succesful returns: ";
    calls = "calls:             ";
  } else {
    noun = "resolved calls: ";
    calls = "calls:          ";
  }
  const not = m.not();
  let relation: string;
  let padding: string;
  if (times === Times.AtLeastOnce && !not) {
    relation = ">= ";
    padding = "   ";
  } else if (times === Times.AtLeastOnce && not) {
    relation = "< ";
    padding = "  ";
  } else if (times === Times.Exactly && !not) {
    relation = "== ";
    padding = "   ";
  } else {
    relation = "!= ";
    padding = "   ";
  }
  throw new ThrownJsError(
    enableAnsiColorsStderr()
      ? m.fail(
          `Expected number of ${noun}${relation}\u001b[32m${expected}\u001b[0m\nReceived number of ${noun}${padding}\u001b[31m${values}\u001b[0m\nReceived number of ${calls}${padding}\u001b[31m${results.count}\u001b[0m\n`,
        )
      : m.fail(
          `Expected number of ${noun}${relation}${expected}\nReceived number of ${noun}${padding}${values}\nReceived number of ${calls}${padding}${results.count}\n`,
        ),
  );
}

function failMismatch(m: Pinned<Matcher>, label: string, expected: JSValue, received: JSValue): JSValue {
  "use cold";
  if (jsValueIsString(expected) && jsValueIsString(received)) {
    const diff = DiffFormatter.new(received, expected, false);
    throw new ThrownJsError(m.fail(`${label}${displayed(diff)}\n`));
  }
  const error = m.fail(
    tinted(
      enableAnsiColorsStderr(),
      c =>
        `${label}Expected: ${c.green}${formatted(f => m.show(expected)(f))}${c.r}\nReceived: ${c.red}${formatted(f => m.show(received)(f))}${c.r}`,
    ),
  );
  throw new ThrownJsError(error);
}

const enum CallKind {
  Last,
  Nth,
}
type Call = { readonly kind: CallKind.Last } | { readonly kind: CallKind.Nth; readonly value: u32 };

function callNth(m: Pinned<Matcher>, nth: JSValue): Call {
  "use inline";
  return { kind: CallKind.Nth, value: nthArgument(m, nth, "first argument must be an integer", "n must be greater than 0") };
}

function callFmt(self: Call, f: Formatter): true | null {
  "use inline";
  if (self.kind === CallKind.Last) {
    f.add("The last call");
    return true;
  }
  const nth = self.value;
  f.add(`Call ${nth}`);
  return true;
}

function callHasValue(m: Pinned<Matcher>, results: Results, call: Call, expected: JSValue): JSValue {
  let outcome: Outcome | null;
  if (call.kind === CallKind.Last && results.count > 0) {
    outcome = results.outcome((results.count - 1) >>> 0);
  } else if (call.kind === CallKind.Nth && call.value <= results.count) {
    const nth = call.value;
    outcome = results.outcome((nth - 1) >>> 0);
  } else {
    outcome = null;
  }
  const matched = outcome !== null && outcome.kind === OutcomeKind.Value && jsValueJestDeepEquals(outcome.value, expected);
  if (m.passes(matched)) return m.pass();
  if (m.not()) {
    const kind = results.kind;
    if (kind === Kind.Returned && call.kind === CallKind.Last) {
      throw new ThrownJsError(
        m.fail(
          tinted(
            enableAnsiColorsStderr(),
            c => `Expected mock function not to have last returned: ${c.green}${formatted(f => m.show(expected)(f))}${c.r}\nBut it did.\n`,
          ),
        ),
      );
    }
    if (kind === Kind.Returned && call.kind === CallKind.Nth) {
      const nth = call.value;
      const error = m.fail(
        tinted(
          enableAnsiColorsStderr(),
          c =>
            `Expected mock function not to have returned on call ${nth}: ${c.green}${formatted(f => m.show(expected)(f))}${c.r}\nBut it did.\n`,
        ),
      );
      throw new ThrownJsError(error);
    }
    const error = m.fail(
      tinted(
        enableAnsiColorsStderr(),
        c =>
          `${formatted(f => callFmt(call, f))} was expected not to resolve with: ${c.green}${formatted(f => m.show(expected)(f))}${c.r}\nBut it did.\n`,
      ),
    );
    throw new ThrownJsError(error);
  }
  const kind = results.kind;
  let received: JSValue;
  if (outcome !== null && outcome.kind === OutcomeKind.Value) {
    received = outcome.value;
  } else if (outcome !== null && outcome.kind === OutcomeKind.Pending && kind === Kind.Returned) {
    received = JSVALUE_UNDEFINED;
  } else {
    if (outcome !== null && outcome.kind === OutcomeKind.Pending && kind === Kind.Resolved) {
      throw new ThrownJsError(m.fail(`${formatted(f => callFmt(call, f))} has not settled.\n`));
    }
    if (outcome !== null && outcome.kind === OutcomeKind.Error && kind === Kind.Returned) {
      const error = outcome.value;
      throw new ThrownJsError(
        m.fail(
          tinted(
            enableAnsiColorsStderr(),
            c => `${formatted(f => callFmt(call, f))} threw an error: ${c.red}${formatted(f => m.show(error)(f))}${c.r}\n`,
          ),
        ),
      );
    }
    if (outcome !== null && outcome.kind === OutcomeKind.Error && kind === Kind.Resolved) {
      const error = outcome.value;
      throw new ThrownJsError(
        m.fail(
          tinted(
            enableAnsiColorsStderr(),
            c => `${formatted(f => callFmt(call, f))} rejected with: ${c.red}${formatted(f => m.show(error)(f))}${c.r}\n`,
          ),
        ),
      );
    }
    if (call.kind === CallKind.Last) throw new ThrownJsError(m.fail("The mock function was not called."));
    const nth = call.value;
    return failCalledLess(m, results.count, nth, "\n");
  }
  if (results.kind === Kind.Returned && call.kind === CallKind.Last) return failMismatch(m, "", expected, received);
  return failMismatch(m, `${formatted(f => callFmt(call, f))}:\n`, expected, received);
}

/** `roots` keeps the returned values alive: `jest_deep_equals` can run script that clears `mock.results`. */
function returnedWith(m: Pinned<Matcher>, mock: JSValue, expected: JSValue, roots: Pinned<Vec<JSValue>>): JSValue {
  const x = Results.of(m, mock, Kind.Returned);
  const { entries, count } = x;
  let matched: boolean = false;
  let someThrew: boolean = false;
  const returned = pinned(new Vec<JSValue>());
  for (let index = 0; index < count; index++) {
    const entry = jsValueGetDirectIndex(entries, index);
    const resultType = resultTypeOf(entry);
    if (resultType !== null && resultType === ResultType.Return) {
      const jsValue = valueOf(entry);
      markedArgumentBufferAppend(roots, jsValue);
      returned.push(jsValue);
      matched = matched || jsValueJestDeepEquals(jsValue, expected);
    } else if (resultType !== null && resultType === ResultType.Throw) {
      someThrew = true;
    }
  }
  if (m.passes(matched)) return m.pass();
  if (m.not()) {
    throw new ThrownJsError(
      m.fail(
        tinted(
          enableAnsiColorsStderr(),
          c => `Expected mock function not to have returned: ${c.green}${formatted(f => m.show(expected)(f))}${c.r}\n`,
        ),
      ),
    );
  }
  if (count === 1 && returned.length === 1) {
    const received = returned.room[0];
    return failMismatch(m, "", expected, received);
  }
  if (!someThrew) {
    const list = (f: Formatter): true | null => {
      const rows = Rows.new(f, 4);
      return returned.all().every(item => rows.add("", item) !== null) ? true : null;
    };
    const error = m.fail(
      tinted(
        enableAnsiColorsStderr(),
        c =>
          `    ${c.green}Expected${c.r}: ${formatted(f => m.show(expected)(f))}\n    ${c.red}Received${c.r}:\n${formatted(f => list(f))}\n\n    Number of returns: ${returned.length}\n`,
      ),
    );
    throw new ThrownJsError(error);
  }
  const list = (f: Formatter): true | null => {
    const rows = Rows.new(f, 2);
    let entries2: Pinned<JSArrayIterator> | null;
    try {
      entries2 = jsValueArrayIterator(entries);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      const error = e.error;
      if (!(error === JsError.Thrown || error === JsError.Terminated)) unreachable();
      entries2 = null;
    }
    if (entries2 === null) return null;
    for (;;) {
      let entry: JSValue | null | undefined;
      try {
        entry = entries2.next();
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        const error = e.error;
        if (!(error === JsError.Thrown || error === JsError.Terminated)) unreachable();
        entry = undefined;
      }
      if (entry === undefined) return null;
      if (entry === null) break;
      let result3: JSValue | null;
      try {
        result3 = valueOf(entry);
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        const error = e.error;
        if (!(error === JsError.Thrown || error === JsError.Terminated)) unreachable();
        result3 = null;
      }
      if (result3 === null) return null;
      let resultType: ResultType | null;
      try {
        resultType = resultTypeOfValid(entry);
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        const error = e.error;
        if (!(error === JsError.Thrown || error === JsError.Terminated)) unreachable();
        resultType = null;
      }
      if (resultType === null) return null;
      switch (resultType) {
        case ResultType.Return:
          if (rows.add("", result3) === null) return null;
          break;
        case ResultType.Throw:
          if (rows.add("function call threw an error: ", result3) === null) return null;
          break;
        default:
          if (rows.add("<incomplete call>", null) === null) return null;
          break;
      }
    }
    return true;
  };
  throw new ThrownJsError(
    m.fail(
      `Some calls errored:\n\n    Expected: ${formatted(f => m.show(expected)(f))}\n    Received:\n${formatted(f => list(f))}\n\n    Number of returns: ${returned.length}\n    Number of calls:   ${count}\n`,
    ),
  );
}

export function toHaveReturned(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const [m, mock]: [Pinned<Matcher>, JSValue] = this_.start("toHaveReturned", EXPECTED);
  return hasValues(m, mock, Kind.Returned, Times.AtLeastOnce, expected);
}

export function toHaveReturnedTimes(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const [m, mock]: [Pinned<Matcher>, JSValue] = this_.start("toHaveReturnedTimes", EXPECTED);
  return hasValues(m, mock, Kind.Returned, Times.Exactly, expected);
}

export function toHaveResolved(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const [m, mock]: [Pinned<Matcher>, JSValue] = this_.start("toHaveResolved", NO_PARAMS);
  return hasValues(m, mock, Kind.Resolved, Times.AtLeastOnce, expected);
}

export function toHaveResolvedTimes(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const [m, mock]: [Pinned<Matcher>, JSValue] = this_.start("toHaveResolvedTimes", EXPECTED);
  return hasValues(m, mock, Kind.Resolved, Times.Exactly, expected);
}

export function toHaveLastReturnedWith(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const [m, mock]: [Pinned<Matcher>, JSValue] = this_.start("toHaveBeenLastReturnedWith", EXPECTED);
  return callHasValue(m, Results.of(m, mock, Kind.Returned), { kind: CallKind.Last }, expected);
}

export function toHaveLastResolvedWith(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const [m, mock]: [Pinned<Matcher>, JSValue] = this_.start("toHaveLastResolvedWith", EXPECTED);
  return callHasValue(m, Results.of(m, mock, Kind.Resolved), { kind: CallKind.Last }, expected);
}

export function toHaveNthReturnedWith(self: Expect, this_: MatcherCall, nth: JSValue, expected: JSValue): JSValue {
  const [m, mock]: [Pinned<Matcher>, JSValue] = this_.start("toHaveNthReturnedWith", NTH_EXPECTED);
  const results = Results.of(m, mock, Kind.Returned);
  return callHasValue(m, results, callNth(m, nth), expected);
}

export function toHaveNthResolvedWith(self: Expect, this_: MatcherCall, nth: JSValue, expected: JSValue): JSValue {
  const [m, mock]: [Pinned<Matcher>, JSValue] = this_.start("toHaveNthResolvedWith", NTH_EXPECTED);
  const results = Results.of(m, mock, Kind.Resolved);
  return callHasValue(m, results, callNth(m, nth), expected);
}

export function toHaveReturnedWith(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const [m, mock]: [Pinned<Matcher>, JSValue] = this_.start("toHaveReturnedWith", EXPECTED);
  return newMarkedArgumentBuffer<JSValue>(roots => returnedWith(m, mock, expected, roots));
}

export function toHaveResolvedWith(self: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const [m, mock]: [Pinned<Matcher>, JSValue] = this_.start("toHaveResolvedWith", EXPECTED);
  const results = Results.of(m, mock, Kind.Resolved);
  let matched: boolean = false;
  let resolved: u32 = 0;
  let last = JSVALUE_UNDEFINED;
  const end = results.count;
  for (let index = 0; index < end; index++) {
    const outcome = results.outcome(index);
    if (outcome.kind === OutcomeKind.Value) {
      const jsValue = outcome.value;
      resolved = (resolved + 1) >>> 0;
      last = jsValue;
      matched = matched || jsValueJestDeepEquals(jsValue, expected);
    }
  }
  if (m.passes(matched)) return m.pass();
  const list = (f: Formatter): true | null => {
    const rows = Rows.new(f, 4);
    const ref: Gc<Ref<[u32, u32]>> = new Ref<[u32, u32]>([0, results.count]);
    const from = ref.value[0];
    const end = ref.value[1];
    let found: boolean = true;
    for (let item = from; item < end; item++) {
      const f2 = (index: u32): true | null => {
        let result: Outcome | null;
        try {
          result = results.outcome(index);
        } catch (e) {
          if (!(e instanceof ThrownJsError)) throw e;
          const error = e.error;
          if (!(error === JsError.Thrown || error === JsError.Terminated)) unreachable();
          result = null;
        }
        if (result === null) return null;
        switch (result.kind) {
          case OutcomeKind.Value:
            return rows.add("", result.value);
          case OutcomeKind.Error: {
            const reason = result.value;
            return rows.add("function call rejected with: ", reason);
          }
          case OutcomeKind.Pending:
            return rows.add("<pending call>", null);
        }
        unreachable();
      };
      if (f2(item) === null) {
        found = false;
        break;
      }
    }
    return found ? true : null;
  };
  if (m.not()) {
    throw new ThrownJsError(
      m.fail(
        tinted(
          enableAnsiColorsStderr(),
          c => `Expected mock function not to have resolved with: ${c.green}${formatted(f => m.show(expected)(f))}${c.r}\n`,
        ),
      ),
    );
  }
  if (results.count === 0) return failNotCalled(m, expected);
  if (results.count === 1 && resolved === 1) return failMismatch(m, "", expected, last);
  const count = results.count;
  let error: JsError;
  if (enableAnsiColorsStderr()) {
    error = m.fail(
      `    \u001b[32mExpected\u001b[0m: ${formatted(f => m.show(expected)(f))}\n    \u001b[31mReceived\u001b[0m:\n${formatted(f => list(f))}\n\n    Number of resolved calls: ${resolved}\n    Number of calls:          ${count}\n`,
    );
  } else {
    error = m.fail(
      `    Expected: ${formatted(f => m.show(expected)(f))}\n    Received:\n${formatted(f => list(f))}\n\n    Number of resolved calls: ${resolved}\n    Number of calls:          ${count}\n`,
    );
  }
  throw new ThrownJsError(error);
}
