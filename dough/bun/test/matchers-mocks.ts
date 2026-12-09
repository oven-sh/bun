"use dough";
"use on demand";
import * as E from "../../engine/index.ts";
import { Args, JSArray, JSObject } from "../../engine/index.ts";
import type { JS } from "../../engine/index.ts";
import { typeError } from "../../engine/host/system.ts";
import { isString } from "./asymmetric.ts";
import { newError } from "./file.ts";
import { show } from "./format.ts";
import { Call, define, diffOf, EXPECTED } from "./matcher.ts";
import { equals, isAnyInt } from "./matchers-values.ts";
import { Mock } from "./mock.ts";
import { green, red } from "./output.ts";

function notAMock(having: string, v: JS): never {
  throw newError("Expected value must be a mock function" + having + ": " + show(v));
}

function mockOf(v: JS): Mock {
  return v instanceof Mock ? v : notAMock("", v);
}

function callsOf(m: Call, v: JS): JS[] {
  if (v instanceof Mock) return E.listFrom(v.record.calls);
  m.showsNot = false;
  m.fail("Matcher error: " + red("received") + " value must be a mock function\nReceived: " + show(v));
}

function nthArgument(m: Call, nth: JS, notWhole: string, notPositive: string): int {
  if (!isAnyInt(nth)) throw typeError(m.name + "() " + notWhole);
  if (nth < 1) throw typeError(m.name + "() " + notPositive);
  return Math.min(nth, 2147483647) as int;
}

function noArgument(m: Call, v: JS): void {
  if (v !== undefined) throw typeError(m.name + "() must not have an argument");
}

function timesArgument(m: Call, v: JS): number {
  if (isAnyInt(v) && v >= 0 && v <= 4294967295) return v;
  throw typeError(m.name + "() requires 1 non-negative integer argument");
}

function rows(texts: string[], width: int): string {
  return texts.map((text, i) => "           " + String(i + 1).padStart(width) + ": " + text).join("\n");
}

function listing(expected: JS, received: string[]): string {
  return "    " + green("Expected") + ": " + show(expected) + "\n    " + red("Received") + ":\n" + rows(received, 4) + "\n\n";
}

function failNotCalled(m: Call, expected: JS): never {
  m.fail("Expected: " + green(show(expected)) + "\nBut it was not called.");
}

function failCalledLess(m: Call, count: int, nth: int, end: string): never {
  m.fail("The mock function was called " + count + " time" + (count === 1 ? "" : "s") + ", but call " + nth + " was requested." + end);
}

function failCount(m: Call, relation: string, expected: number, count: int): never {
  m.fail("Expected number of calls: " + relation + green(String(expected)) + "\nReceived number of calls: " + red(String(count)) + "\n");
}

function hasArguments(call: JS, expected: Args): boolean {
  if (!(call instanceof JSArray)) throw newError("Internal error: expected mock call item to be an array of arguments.");
  return call.length === expected.length && E.listFrom(call).every((argument, i) => equals(argument, expected.at(i)));
}

function butItWas(m: Call, start: string, expected: JS): never {
  m.fail(start + ": " + green(show(expected)) + "\nBut it was.");
}

function calledInOrder(name: string, word: string): void {
  define(name, 1, EXPECTED, (m, args) => {
    const mock = m.start();
    const other = args.at(0);
    callsOf(m, mock);
    if (!(other instanceof Mock)) return m.fail("Matcher error: " + EXPECTED + " value must be a mock function\nExpected: " + show(other));
    const received = E.toNumber(E.getIndex(mockOf(mock).record.order, 0));
    const expected = E.toNumber(E.getIndex(other.record.order, 0));
    const first = word === "before" ? received : expected;
    if (m.passes(isNaN(first) ? args.at(1) !== undefined && !E.toBoolean(args.at(1)) : first < (word === "before" ? expected : received))) return undefined;
    const shown = (id: number): string => (isNaN(id) ? "(no calls)" : "invocation " + id);
    const wanted = "Expected the first call of " + red("received") + " " + m.not + "to be " + word + " the first call of " + EXPECTED;
    m.fail(wanted + "\n\nFirst call of received: " + red(shown(received)) + "\nFirst call of expected: " + green(shown(expected)) + "\n");
  });
}

function defineCalls(): void {
  const rest = green("...expected");
  define("toHaveBeenCalled toBeCalled", 0, "", (m, args) => {
    const count = mockOf(m.start()).record.calls.length;
    noArgument(m, args.at(0));
    return m.passes(count > 0) ? undefined : m.isNot ? failCount(m, "", 0, count) : failCount(m, ">= ", 1, count);
  });
  define("toHaveBeenCalledOnce", 0, EXPECTED, m => {
    const count = mockOf(m.start()).record.calls.length;
    return m.passes(count === 1) ? undefined : failCount(m, m.not, 1, count);
  });
  define("toHaveBeenCalledTimes toBeCalledTimes", 1, EXPECTED, (m, args) => {
    const count = mockOf(m.start()).record.calls.length;
    const times = timesArgument(m, args.at(0));
    return m.passes(count === times) ? undefined : failCount(m, m.not, times, count);
  });
  define("toHaveBeenCalledWith toBeCalledWith", 0, rest, (m, args) => {
    const calls = callsOf(m, m.start());
    if (m.passes(calls.some(call => hasArguments(call, args)))) return undefined;
    const expected = E.arrayOf(args.toArray());
    if (m.isNot) butItWas(m, "Expected mock function not to have been called with", expected);
    if (calls.length < 2) return calls.length === 0 ? failNotCalled(m, expected) : m.failDiff(expected, calls[0]);
    m.fail(listing(expected, calls.map(show)) + "    Number of calls: " + calls.length + "\n");
  });
  define("toHaveBeenCalledExactlyOnceWith", 0, rest, (m, args) => {
    const calls = callsOf(m, m.start());
    if (m.passes(calls.length === 1 && hasArguments(calls[0], args))) return undefined;
    const expected = E.arrayOf(args.toArray());
    if (m.isNot) butItWas(m, "Expected mock function not to have been called exactly once with", expected);
    if (calls.length < 2) return calls.length === 0 ? failNotCalled(m, expected) : m.failDiff(expected, calls[0]);
    const counts = "    Expected number of calls: " + green("1") + "\n    Received number of calls: " + red(String(calls.length)) + "\n";
    m.fail(listing(expected, calls.map(show)) + counts);
  });
  define("toHaveBeenLastCalledWith lastCalledWith", 0, rest, (m, args) => {
    const calls = callsOf(m, m.start());
    if (m.passes(calls.length > 0 && hasArguments(calls.at(-1), args))) return undefined;
    const expected = E.arrayOf(args.toArray());
    if (m.isNot) butItWas(m, "Expected last call not to be with", expected);
    return calls.length === 0 ? failNotCalled(m, expected) : m.failDiff(expected, calls.at(-1));
  });
  define("toHaveBeenNthCalledWith nthCalledWith", 0, green("n") + ", " + rest, (m, args) => {
    const calls = callsOf(m, m.start());
    const nth = nthArgument(m, args.at(0), "requires a positive integer as the first argument", "first argument must be a positive integer");
    if (m.passes(nth <= calls.length && hasArguments(calls[nth - 1], args.from(1)))) return undefined;
    const expected = E.arrayOf(args.from(1).toArray());
    if (m.isNot) butItWas(m, "Expected call #" + nth + " not to be with", expected);
    if (nth > calls.length) failCalledLess(m, calls.length, nth, "");
    m.fail("Call #" + nth + ":\n" + diffOf(expected, calls[nth - 1], false) + "\n");
  });
  calledInOrder("toHaveBeenCalledBefore", "before");
  calledInOrder("toHaveBeenCalledAfter", "after");
}

/** How the matchers of returned values differ from those of resolved values. */
class Kind {
  constructor(
    readonly isResolved: boolean,
    readonly good: string,
    readonly bad: string,
  ) {}

  entries(mock: JS): JS[] {
    const m = mockOf(mock);
    return E.listFrom(this.isResolved ? m.recordAsObject().getProp("settledResults") : m.record.results);
  }
}
const RETURNED = new Kind(false, "return", "throw");
const RESOLVED = new Kind(true, "fulfilled", "rejected");

function typeOf(entry: JS): JS {
  return entry instanceof JSObject ? entry.getProp("type") : undefined;
}

function validTypeOf(entry: JS): JS {
  const type = typeOf(entry);
  return type === "return" || type === "throw" || type === "incomplete" ? type : notAMock(" with returns", entry);
}

function valueOf(entry: JS): JS {
  return E.getV(entry, "value");
}

function hasValues(names: string, parameters: string, kind: Kind, isExact: boolean): void {
  define(names, 1, parameters, (m, args) => {
    const entries = kind.entries(m.start());
    if (!isExact) noArgument(m, args.at(0));
    const expected = isExact ? timesArgument(m, args.at(0)) : 1;
    const count = entries.filter(entry => (kind.isResolved ? typeOf(entry) : validTypeOf(entry)) === kind.good).length;
    if (m.passes(isExact ? count === expected : count >= expected)) return undefined;
    const noun = kind.isResolved ? "resolved calls: " : "succesful returns: ";
    const relation = isExact ? (m.isNot ? "!= " : "== ") : m.isNot ? "< " : ">= ";
    const received = (what: string, n: int): string => "\nReceived number of " + what.padEnd(noun.length + relation.length) + red(String(n));
    m.fail("Expected number of " + noun + relation + green(String(expected)) + received(noun, count) + received("calls:", entries.length) + "\n");
  });
}

function failMismatch(m: Call, label: string, expected: JS, received: JS): never {
  if (isString(expected) && isString(received)) m.fail(label + diffOf(expected, received, false) + "\n");
  m.fail(label + "Expected: " + green(show(expected)) + "\nReceived: " + red(show(received)));
}

/** `nth` is 0 for the last. */
function callHasValue(m: Call, kind: Kind, entries: JS[], nth: int, expected: JS): JS {
  const at = (nth === 0 ? entries.length : nth) - 1;
  const entry = at >= 0 && at < entries.length ? entries[at] : undefined;
  const type = typeOf(entry);
  if (m.passes(type === kind.good && equals(valueOf(entry), expected))) return undefined;
  const call = nth === 0 ? "The last call" : "Call " + nth;
  const returned = "Expected mock function not to have " + (nth === 0 ? "last returned" : "returned on call " + nth);
  if (m.isNot) m.fail((kind.isResolved ? call + " was expected not to resolve with" : returned) + ": " + green(show(expected)) + "\nBut it did.\n");
  if (at < 0) m.fail("The mock function was not called.");
  if (at >= entries.length) failCalledLess(m, entries.length, nth, "\n");
  if (type === kind.bad) m.fail(call + (kind.isResolved ? " rejected with: " : " threw an error: ") + red(show(valueOf(entry))) + "\n");
  if (type !== kind.good && kind.isResolved) m.fail(call + " has not settled.\n");
  failMismatch(m, nth === 0 && !kind.isResolved ? "" : call + ":\n", expected, type === kind.good ? valueOf(entry) : undefined);
}

function withValueOfCall(last: string, nth: string, kind: Kind): void {
  define(last, 1, EXPECTED, (m, args) => callHasValue(m, kind, kind.entries(m.start()), 0, args.at(0)));
  define(nth, 1, green("n") + ", " + EXPECTED, (m, args) => {
    const entries = kind.entries(m.start());
    return callHasValue(m, kind, entries, nthArgument(m, args.at(0), "first argument must be an integer", "n must be greater than 0"), args.at(1));
  });
}

function described(entries: JS[], kind: Kind, bad: string, pending: string): string[] {
  return entries.map(entry => (typeOf(entry) === kind.good ? show(valueOf(entry)) : typeOf(entry) === kind.bad ? bad + show(valueOf(entry)) : pending));
}

function defineResults(): void {
  hasValues("toHaveReturned toReturn", EXPECTED, RETURNED, false);
  hasValues("toHaveReturnedTimes", EXPECTED, RETURNED, true);
  hasValues("toHaveResolved", "", RESOLVED, false);
  hasValues("toHaveResolvedTimes", EXPECTED, RESOLVED, true);
  withValueOfCall("toHaveBeenLastReturnedWith toHaveLastReturnedWith lastReturnedWith", "toHaveNthReturnedWith nthReturnedWith", RETURNED);
  withValueOfCall("toHaveLastResolvedWith", "toHaveNthResolvedWith", RESOLVED);
  define("toHaveReturnedWith", 1, EXPECTED, (m, args) => {
    const entries = RETURNED.entries(m.start());
    const expected = args.at(0);
    const values = entries.filter(entry => typeOf(entry) === "return").map<JS>(valueOf);
    if (m.passes(values.some(value => equals(value, expected)))) return undefined;
    if (m.isNot) m.fail("Expected mock function not to have returned: " + green(show(expected)) + "\n");
    if (entries.length === 1 && values.length === 1) failMismatch(m, "", expected, values[0]);
    const count = "    Number of returns: " + values.length + "\n";
    if (!entries.some(entry => typeOf(entry) === "throw")) m.fail(listing(expected, values.map(show)) + count);
    const list = rows(described(entries, RETURNED, "function call threw an error: ", "<incomplete call>"), 2);
    m.fail("Some calls errored:\n\n    Expected: " + show(expected) + "\n    Received:\n" + list + "\n\n" + count + "    Number of calls:   " + entries.length + "\n");
  });
  define("toHaveResolvedWith", 1, EXPECTED, (m, args) => {
    const entries = RESOLVED.entries(m.start());
    const expected = args.at(0);
    const values = entries.filter(entry => typeOf(entry) === "fulfilled").map<JS>(valueOf);
    if (m.passes(values.some(value => equals(value, expected)))) return undefined;
    if (m.isNot) m.fail("Expected mock function not to have resolved with: " + green(show(expected)) + "\n");
    if (entries.length === 0) failNotCalled(m, expected);
    if (entries.length === 1 && values.length === 1) failMismatch(m, "", expected, values[0]);
    const counts = "    Number of resolved calls: " + values.length + "\n    Number of calls:          " + entries.length + "\n";
    m.fail(listing(expected, described(entries, RESOLVED, "function call rejected with: ", "<pending call>")) + counts);
  });
}

export function defineMockMatchers(): void {
  defineCalls();
  defineResults();
}
