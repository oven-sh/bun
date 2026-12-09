"use dough";
import { EMPTY } from "dough";
import * as E from "../../engine/index.ts";
import { ErrorObject, JSObject, Loose, JSPromise, realm, State } from "../../engine/index.ts";
import type { JS } from "../../engine/index.ts";
import { AsymmetricMatcher, deepEquals, Mode } from "../equal/deep-equals.ts";
import { Any, Flag, isString } from "./asymmetric.ts";
import { Asked, once, waitFor } from "./deferred.ts";
import { adopted, newError } from "./file.ts";
import { classNameOf, show } from "./format.ts";
import { Call, define, EXPECTED } from "./matcher.ts";
import { green, red } from "./output.ts";

export class Outcome extends Loose {
  constructor(
    readonly value: JS,
    readonly wasThrown: boolean,
  ) {
    super(realm.objectShape);
  }
}

/** The first error that is reported meanwhile counts as thrown. */
function called(f: JS): Outcome {
  const outer = E.host.uncaught;
  const reported: Gc<JS[]> = [];
  E.host.uncaught = thrown => (reported.length === 0 ? void reported.push(thrown) : outer(thrown));
  const outcome = E.ignoringRejections(() =>
    E.attempt(
      () => new Outcome(E.call0(f, undefined), false),
      thrown => new Outcome(thrown, true),
    ),
  ) as Outcome;
  E.host.uncaught = outer;
  return reported.length > 0 ? new Outcome(reported[0], true) : outcome;
}

export function callToThrow(m: Call, f: JS): Outcome {
  if (!(f instanceof E.JSFunction)) {
    if (m.awaits) return new Outcome(f, true);
    throw newError("Expected value must be a function");
  }
  const outcome = once(Asked.Call, undefined, f, () => called(f)) as Outcome;
  const value = outcome.value;
  if (outcome.wasThrown || !(value instanceof JSPromise)) return value instanceof ErrorObject ? new Outcome(value, true) : outcome;
  value.handled = true;
  if (value.state === State.Pending) waitFor(adopted(value)!);
  return value.state === State.Rejected ? new Outcome(value.value, true) : outcome;
}

/** Empty if nothing is expected. */
function expectedArgument(v: JS): JS | Empty {
  if (v instanceof JSObject) return v instanceof Any ? v.type : v;
  if (v === undefined || v === "") return EMPTY;
  if (typeof v !== "string") throw newError("Expected value must be string or Error: " + show(v));
  return v;
}

function messageOf(thrown: JS): JS {
  return thrown instanceof JSObject ? thrown.getProp("message") : E.toStr(thrown);
}

function nounFor(expected: JS): string {
  if (isString(expected)) return "substring";
  return expected instanceof E.RegExpObject ? "pattern" : E.getV(expected, "message") !== undefined ? "message" : "constructor";
}

function compareText(m: Call, noun: string, expected: JS, thrown: JS): JS {
  const message = messageOf(thrown);
  const start = (): string => "Expected " + noun + ": " + m.not + green(show(expected));
  if (message === undefined && !m.isNot) m.fail(start() + "\nReceived value: " + red(show(thrown)) + (noun === "message" ? "\n" : ""));
  if (noun === "substring" && m.passes(E.toStr(message).includes(E.toStr(expected)))) return undefined;
  const test = noun === "pattern" ? E.getV(expected, "test") : undefined;
  if (test !== undefined && m.passes(E.toBoolean(E.call1(test, expected, message)))) return undefined;
  if (noun === "message" && m.passes(E.sameValue(message, expected))) return undefined;
  m.fail(start() + (m.isNot && noun === "message" ? "" : "\nReceived message: " + red(show(message))) + "\n");
}

function compareThrown(m: Call, expected: JS, thrown: JS): JS {
  if (!m.isNot && expected instanceof AsymmetricMatcher) {
    if (deepEquals(thrown, expected, Mode.Matchers | Mode.Strict)) return undefined;
    m.fail("Expected value: " + green(show(expected)) + "\nReceived value: " + red(show(thrown)) + "\n");
  }
  const noun = nounFor(expected);
  if (noun !== "constructor") return compareText(m, noun, noun === "message" ? E.getV(expected, "message") : expected, thrown);
  if (m.passes(E.isCallable(expected) && E.instanceOf(thrown, expected))) return undefined;
  const message = m.isNot && !(thrown instanceof JSObject) ? undefined : messageOf(thrown);
  const received = "\n\nReceived " + (message === undefined ? "value: " + red(show(thrown)) : "message: " + red(show(message))) + "\n";
  const other = m.isNot ? "" : "\nReceived constructor: " + red(classNameOf(thrown));
  m.fail("Expected constructor: " + m.not + green(classNameOf(expected)) + other + received);
}

function failThrew(m: Call, thrown: JS): never {
  if (!(thrown instanceof ErrorObject)) m.failWith("", "Thrown value: " + red(show(thrown)) + "\n");
  const truthy = (key: Atom): string => red(show(E.toBoolean(thrown.getProp(key)) ? thrown.getProp(key) : undefined));
  m.failWith("", "Error name: " + truthy("name") + "\nError message: " + truthy("message") + "\n");
}

function failDidNotThrow(m: Call, expected: JS | Empty, returned: JS): never {
  const end = "Received function did not throw\nReceived value: " + red(show(returned)) + "\n";
  if (expected === EMPTY) m.failWith("", end);
  const noun = nounFor(expected);
  const shown = noun === "constructor" ? classNameOf(expected) : show(noun === "message" ? E.getV(expected, "message") : expected);
  m.fail("Expected " + noun + ": " + green(shown) + "\n\n" + end);
}

export function defineThrowMatchers(): void {
  define("toThrow toThrowError", 1, EXPECTED, (m, args) => {
    m.count();
    const expected = expectedArgument(args.at(0));
    const received = m.received();
    const isJustAValue = (m.how & Flag.Resolves) !== 0 && !(received instanceof E.JSFunction) && !(received instanceof ErrorObject);
    const outcome = isJustAValue ? new Outcome(received, false) : callToThrow(m, received);
    if (!outcome.wasThrown) return m.isNot ? undefined : failDidNotThrow(m, expected, outcome.value);
    if (expected === EMPTY) return m.isNot ? failThrew(m, outcome.value) : undefined;
    return compareThrown(m, expected, outcome.value);
  });
}
