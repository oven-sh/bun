"use dough";
import { EMPTY } from "dough";
import { DateObject } from "../../engine/builtins/date.ts";
import { builtinMatch } from "../../engine/builtins/regexp-exec.ts";
import * as E from "../../engine/index.ts";
import { JSArray, JSBigInt, JSObject } from "../../engine/index.ts";
import type { JS } from "../../engine/index.ts";
import { typeError } from "../../engine/host/system.ts";
import { deepEquals, Mode } from "../equal/deep-equals.ts";
import { Match } from "../equal/deep-match.ts";
import { isString } from "./asymmetric.ts";
import { newError } from "./file.ts";
import { show } from "./format.ts";
import { Call, define, EXPECTED } from "./matcher.ts";
import { BOLD, bold, dim, green, red, RESET } from "./output.ts";

export function equals(a: JS, b: JS): boolean {
  return deepEquals(a, b, Mode.Matchers);
}

export function isAnyInt(v: JS): v is number {
  return typeof v === "number" && Number.isInteger(v) && Math.abs(v) <= 2 ** 51 && !Object.is(v, -0);
}

export function wrongType(name: string, field: string, type: string): never {
  throw typeError("Expected " + field + " to be a " + type + " for '" + name + "'.");
}

function member(of: JS | Empty, name: string): JS | Empty {
  if (of === EMPTY || of == null) return EMPTY;
  const o = E.toObject(of);
  const key = E.keyOfString(name);
  return o.has(key) ? o.getProp(key) : EMPTY;
}

function isSeparator(c: string): boolean {
  return c === "[" || c === "]" || c === ".";
}

/** `a.b[0]`, or a list of names. */
export function atPath(from: JS, path: JS): JS | Empty {
  let value: JS | Empty = from;
  if (typeof path !== "string") {
    if (!E.isArray(path)) return EMPTY;
    for (const name of E.listFrom(path)) value = typeof name === "string" || typeof name === "number" ? member(value, E.toStr(name)) : EMPTY;
    return value;
  }
  if (path === "" || path.startsWith(".")) value = member(value, "");
  let hasName = false;
  for (let i = 0; i < path.length; ) {
    if (isSeparator(path[i])) {
      const isLast = ++i === path.length;
      if (path[i - 1] === "." && (isLast || path[i] === ".")) value = member(value, "");
      else if (isLast && !hasName) return EMPTY;
      continue;
    }
    const start = i;
    while (i < path.length && !isSeparator(path[i])) i++;
    value = member(value, path.slice(start, i));
    hasName = true;
  }
  return value;
}

function defineEquality(): void {
  define("toBe", 1, EXPECTED, (m, args) => {
    const received = m.start();
    const expected = args.at(0);
    if (m.passes(E.sameValue(expected, received))) return undefined;
    if (m.isNot) m.fail("Expected: not " + green(show(expected)) + "\n");
    if (equals(received, expected) || deepEquals(received, expected, Mode.Matchers | Mode.Strict)) {
      const hint = m.expect.label === "" ? "" : dim('If this test should pass, replace "toBe" with "toEqual" or "toStrictEqual"') + "\n\n";
      m.fail(hint + "Expected: " + green(show(expected)) + "\nReceived: serializes to the same string\n");
    }
    return isString(expected) && isString(received) ? m.failDiff(expected, received) : m.failExpected(expected, received);
  });
  define("toEqual", 1, EXPECTED, (m, args) => {
    const received = m.start();
    return m.passes(equals(received, args.at(0))) ? undefined : m.failDiff(args.at(0), received);
  });
  define("toStrictEqual", 1, EXPECTED, (m, args) => {
    const received = m.start();
    return m.passes(deepEquals(received, args.at(0), Mode.Matchers | Mode.Strict)) ? undefined : m.failDiff(args.at(0), received);
  });
  define("toMatchObject", 1, EXPECTED, (m, args) => {
    const received = m.start();
    const expected = args.at(0);
    if (!(received instanceof JSObject)) return m.fail(bold("Matcher error") + ": " + red("received") + " value must be a non-null object\n");
    if (!(expected instanceof JSObject)) return m.failWith("", bold("Matcher error") + ": " + EXPECTED + " value must be a non-null object\n");
    const match = new Match(received, expected, true, false);
    return m.passes(match.isMatch) ? undefined : m.failDiff(expected, match.replaced());
  });
  define("toHaveProperty", 2, green("path") + dim(", ") + green("value"), (m, args) => {
    const received = m.countThenStart();
    const path = args.at(0);
    const expected = args.at(1);
    if (!isString(path) && !isIterable(path)) throw newError("Expected path must be a string or an array");
    const found = received == null ? EMPTY : atPath(received, path);
    if (m.passes(found !== EMPTY && (args.length < 2 || equals(found, expected)))) return undefined;
    const shown = green(show(path));
    if (args.length < 2 && found === EMPTY) m.failWith(green("path"), "Expected path: " + shown + "\n\nUnable to find property\n");
    if (args.length < 2) m.failWith(green("path"), "Expected path: not " + shown + "\n\nReceived value: " + red(show(found as JS)) + "\n");
    const start = "Expected path: " + shown + "\n\nExpected value: " + (found === EMPTY ? "" : m.not) + green(show(expected)) + "\n";
    if (found === EMPTY) m.fail(start + "\nUnable to find property\n");
    return m.isNot ? m.fail(start) : m.failDiff(expected, found);
  });
}

export function isIterable(v: JS): boolean {
  return v instanceof JSObject && v.getProp(E.symIterator) != null;
}

/** -1 if it is neither odd nor even. */
function parity(v: JS): number {
  const rest = v instanceof JSBigInt ? Number(E.asUintN(1, v).toString(10)) : typeof v === "number" ? Math.abs(v % 2) : -1;
  return rest === 0 || rest === 1 ? rest : -1;
}

function predicate(name: string, holds: Own<(v: JS) => boolean>): void {
  define(name, 0, "", m => {
    const received = m.start();
    return m.passes(holds(received)) ? undefined : m.failReceived(received);
  });
}

function isEmptyObject(v: JS): boolean {
  if (v instanceof E.Collection || v instanceof E.RegExpObject || v instanceof DateObject) return false;
  return v instanceof JSObject && E.enumerableKeys(v).length === 0;
}

function withMessage(m: Call, message: JS, otherwise: string): string {
  if (message !== undefined && !isString(message)) wrongType(m.name, "message", "string");
  m.count();
  return (message === undefined ? otherwise : E.toStr(message)) + "\n";
}

const TYPES = ["function", "object", "bigint", "boolean", "number", "string", "symbol", "undefined"];

function definePredicates(): void {
  predicate("toBeArray", v => v instanceof JSArray);
  predicate("toBeBoolean", v => typeof v === "boolean");
  predicate("toBeDate", v => v instanceof DateObject);
  predicate("toBeDefined", v => v !== undefined);
  predicate("toBeEven", v => parity(v) === 0);
  predicate("toBeFalse", v => v === false);
  predicate("toBeFalsy", v => !E.toBoolean(v));
  predicate("toBeFinite", v => typeof v === "number" && isFinite(v));
  predicate("toBeFunction", v => E.isCallable(v));
  predicate("toBeInteger", v => isAnyInt(v));
  predicate("toBeNaN", v => typeof v === "number" && v !== v);
  predicate("toBeNegative", v => typeof v === "number" && isFinite(v) && v <= -0.5);
  predicate("toBeNil", v => v == null);
  predicate("toBeNull", v => v === null);
  predicate("toBeNumber", v => typeof v === "number");
  predicate("toBeOdd", v => parity(v) === 1);
  predicate("toBePositive", v => typeof v === "number" && isFinite(v) && v >= 0.5);
  predicate("toBeString", isString);
  predicate("toBeSymbol", v => v instanceof E.JSSymbol);
  predicate("toBeTrue", v => v === true);
  predicate("toBeTruthy", v => E.toBoolean(v));
  predicate("toBeUndefined", v => v === undefined);
  define("toBeObject", 0, "", m => {
    const received = m.start();
    if (m.passes(received instanceof JSObject)) return m.expect;
    m.fail("Expected value " + (m.isNot ? bold("not") + " " : "") + "to be an object\n\nReceived: " + red(show(received)) + "\n");
  });
  define("toBeEmptyObject", 0, "", m => {
    const received = m.start();
    return m.passes(isEmptyObject(received)) ? m.expect : m.failReceived(received);
  });
  define("toBeValidDate", 0, "", m => {
    const received = m.start();
    return m.passes(received instanceof DateObject && !isNaN(received.time)) ? m.expect : m.failReceived(received);
  });
  define("toBeTypeOf", 1, "", (m, args) => {
    const received = m.start();
    if (!isString(args.at(0))) throw typeError("toBeTypeOf() requires a string argument");
    const expected = E.toStr(args.at(0));
    if (!TYPES.includes(expected)) throw typeError("toBeTypeOf() requires a valid type string argument ('" + TYPES.join("', '") + "')");
    if (m.passes(E.typeOf(received) === expected)) return undefined;
    const type = red('"' + E.typeOf(received) + '"');
    m.fail("Expected type: " + m.not + green(show(args.at(0))) + "\nReceived type: " + type + "\nReceived value: " + red(show(received)) + "\n");
  });
  define("toBeInstanceOf", 1, EXPECTED, (m, args) => {
    m.count();
    const expected = args.at(0);
    if (!E.isConstructor(expected)) throw newError("Expected value must be a function: " + show(expected));
    const received = m.received();
    if (m.passes(E.instanceOf(received, expected))) return undefined;
    m.fail("Expected constructor: " + m.not + green(show(expected)) + "\nReceived value: " + red(show(received)) + "\n");
  });
  define("toSatisfy", 1, EXPECTED, (m, args) => {
    m.count();
    const holds = args.at(0);
    if (!E.isCallable(holds)) throw newError("toSatisfy() argument must be a function");
    const received = m.received();
    if (m.passes(E.call1(holds, undefined, received) === true)) return undefined;
    return m.isNot ? m.fail("Expected: not " + green(show(holds)) + "\n") : m.failExpected(holds, received);
  });
  define("pass", 1, "", (m, args) => {
    const message = withMessage(m, args.at(0), "passes by .pass() assertion");
    return m.isNot ? m.fail(message) : undefined;
  });
  define("fail", 1, "", (m, args) => {
    const message = withMessage(m, args.at(0), "fails by .fail() assertion");
    m.showsNot = true;
    return m.isNot ? undefined : m.fail(message);
  });
}

function ordered(name: string, operator: string, holds: Own<(order: number) => boolean>): void {
  define(name, 1, EXPECTED, (m, args) => {
    const received = m.countThenStart();
    const expected = args.at(0);
    const isNumeric = (v: JS): boolean => typeof v === "number" || v instanceof JSBigInt;
    if (!isNumeric(received) || !isNumeric(expected)) throw newError("Expected and actual values must be numbers or bigints");
    if (m.passes(holds(E.compare(received, expected)))) return undefined;
    m.fail("Expected: " + m.not + operator + " " + green(show(expected)) + "\nReceived: " + red(show(received)) + "\n");
  });
}

/** Without an exponent. */
function plainNumber(x: number): string {
  const text = String(x).replace("Infinity", "inf");
  const e = text.indexOf("e-");
  return e < 0 ? text : "0." + "0".repeat((Number(text.slice(e + 2)) as int) - 1) + text.slice(0, e).replace(".", "");
}

function defineNumbers(): void {
  ordered("toBeGreaterThan", ">", order => order > 0);
  ordered("toBeGreaterThanOrEqual", ">=", order => order >= 0);
  ordered("toBeLessThan", "<", order => order < 0);
  ordered("toBeLessThanOrEqual", "<=", order => order <= 0);
  define("toBeCloseTo", 1, EXPECTED + ", precision", (m, args) => {
    m.count();
    const expected = args.at(0);
    const precision = args.at(1) === undefined ? 2 : args.at(1);
    if (typeof expected !== "number") wrongType("toBeCloseTo", "expected", "number");
    if (typeof precision !== "number") wrongType("toBeCloseTo", "precision", "number");
    const received = m.received();
    if (typeof received !== "number") wrongType("expect", "received", "number");
    const isSameInfinity = received === expected && !isFinite(received);
    const allowed = Math.pow(10, -precision) / 2;
    const difference = isSameInfinity ? 0 : Math.abs(received - expected);
    if (m.passes(isSameInfinity || difference < allowed)) return undefined;
    const values = "Expected: " + green(show(expected)) + "\nReceived: " + red(show(received)) + "\n\nExpected precision: " + precision;
    m.fail(values + "\nExpected difference: < " + green(plainNumber(allowed)) + "\nReceived difference: " + red(plainNumber(difference)) + "\n");
  });
  define("toBeWithin", 2, green("start") + dim(", ") + green("end"), (m, args) => {
    const received = m.start();
    const start = args.at(0);
    const end = args.at(1);
    if (typeof start !== "number") throw newError("toBeWithin() requires the first argument to be a number");
    if (typeof end !== "number") throw newError("toBeWithin() requires the second argument to be a number");
    if (m.passes(typeof received === "number" && received >= start && received < end)) return undefined;
    const range = green(show(start)) + " " + dim("(inclusive)") + " and " + green(show(end)) + " " + dim("(exclusive)");
    m.fail("Expected: " + m.not + "between " + range + "\nReceived: " + red(show(received)) + "\n");
  });
}

function substring(name: string, verb: string, has: Own<(text: string, part: string) => boolean>): void {
  define(name, 1, EXPECTED, (m, args) => {
    const expected = args.at(0);
    if (!isString(expected)) throw newError(name + "() requires the first argument to be a string");
    const received = m.start();
    return m.passes(isString(received) && has(E.toStr(received), E.toStr(expected))) ? undefined : m.failExpectedTo(verb, expected, received);
  });
}

function withoutSpace(v: JS): string {
  let text = E.toStr(v);
  for (const space of [" ", "\t", "\n", "\v", "\f", "\r"]) text = text.replaceAll(space, "");
  return text;
}

function defineTexts(): void {
  substring("toStartWith", "start with", (text, part) => text.startsWith(part));
  substring("toEndWith", "end with", (text, part) => text.endsWith(part));
  substring("toInclude", "include", (text, part) => text.includes(part));
  define("toIncludeRepeated", 2, EXPECTED, (m, args) => {
    m.count();
    const part = args.at(0);
    const times = args.at(1);
    if (!isString(part)) throw newError("toIncludeRepeated() requires the first argument to be a string");
    if (!isAnyInt(times)) throw newError("toIncludeRepeated() requires the second argument to be a number");
    const received = m.received();
    if (!isString(received)) throw newError("toIncludeRepeated() requires the expect(value) to be a string");
    if (E.toStr(part) === "") throw newError("toIncludeRepeated() requires the first argument to be a non-empty string");
    if (m.passes(E.toStr(received).split(E.toStr(part)).length - 1 === Math.max(times, 0))) return undefined;
    const verb = !m.isNot && times <= 0 ? "to not include" : m.isNot && times > 0 ? "not to include" : "to include";
    const rest = times > 1 ? " " + green(show(times)) + " times " : m.isNot ? " " : "";
    m.fail("Expected " + verb + ": " + green(show(part)) + rest + "\nReceived: " + red(show(received)) + "\n");
  });
  define("toMatch", 1, EXPECTED, (m, args) => {
    const received = m.start();
    const expected = args.at(0);
    if (!isString(expected) && !(expected instanceof E.RegExpObject)) throw newError("Expected value must be a string or regular expression: " + show(expected));
    if (!isString(received)) throw newError("Received value must be a string: " + show(received));
    const isMatch =
      expected instanceof E.RegExpObject ? typeof received === "string" && builtinMatch(expected, received) : E.toStr(received).includes(E.toStr(expected));
    if (m.passes(isMatch)) return undefined;
    m.fail("Expected substring or pattern: " + m.not + green(show(expected)) + "\nReceived: " + red(show(received)) + "\n");
  });
  define("toEqualIgnoringWhitespace", 1, EXPECTED, (m, args) => {
    const received = m.start();
    const expected = args.at(0);
    if (!isString(expected)) throw newError("toEqualIgnoringWhitespace() requires argument to be a string");
    return m.passes(isString(received) && withoutSpace(received) === withoutSpace(expected)) ? undefined : m.failExpected(expected, received);
  });
}

export const matcherError = (): string => BOLD + "Matcher error" + RESET + ": ";

export function defineValueMatchers(): void {
  defineEquality();
  definePredicates();
  defineNumbers();
  defineTexts();
}
