"use dough";
// `expect.extend()`, and what its matchers find in `this`.
import { EMPTY } from "dough";
import { DateObject } from "../../engine/builtins/date.ts";
import * as E from "../../engine/index.ts";
import { Args, JSArray, JSObject, Loose, JSPromise, P, State } from "../../engine/index.ts";
import type { JS } from "../../engine/index.ts";
import { printThrown } from "../../engine/host/console.ts";
import { expose, invalidArgument } from "../../engine/host/system.ts";
import { AsymmetricMatcher, deepEquals, Mode, testers } from "../equal/deep-equals.ts";
import { Flag, FlaggedMatcher, isString, shapeOfClass } from "./asymmetric.ts";
import { Asked, inPass, once, waitFor } from "./deferred.ts";
import { diffOfTexts } from "./diff.ts";
import { serializers } from "./format.ts";
import { current, newError, NOWHERE, Place } from "./file.ts";
import { forDiff, nameOfFunction, show } from "./format.ts";
import { addGetter, addMethod, Matcher, wrongThis } from "./matcher.ts";
import { Assertions, Sequence } from "./order.ts";
import { dim, GREEN, green, red, RESET } from "./output.ts";

class Context extends Loose {
  constructor(
    readonly how: u8,
    readonly place: Place,
  ) {
    super(shapeOfClass("ExpectMatcherContext"));
  }

  get sequence(): Sequence | null {
    return this.place.file === current.file && this.place.sequence !== null ? this.place.sequence : (current.file?.here().sequence ?? null);
  }
}

let activeTesters: JSArray | null = null;
let testersOfPreload: JSArray | null = null;

function useTesters(list: JSArray | null): void {
  activeTesters = list;
  testers.ask = list === null ? null : askTesters;
}

function askTesters(a: JS, b: JS): JS {
  const list = activeTesters!;
  const context = new Context(0, NOWHERE);
  for (let i = 0; i < list.length; i++) {
    const tester = E.getIndex(list, i);
    if (!E.isCallable(tester)) invalidArgument("customTesters[" + i + "]", "of type function", tester);
    const verdict = E.call3(tester, context, a, b, list);
    if (verdict !== undefined) return E.toBoolean(verdict);
  }
  return undefined;
}

export function addEqualityTesters(given: JS): void {
  if (!(given instanceof JSArray)) invalidArgument("testers", "of type array", given);
  const more = E.listFrom(given);
  for (let i = 0; i < more.length; i++) if (!E.isCallable(more[i])) invalidArgument("testers[" + i + "]", "of type function", more[i]);
  if (more.length === 0) return;
  const trace = E.captureTrace(undefined);
  const join = (list: JSArray | null): JSArray => E.arrayOf((list === null ? [] : E.listFrom(list)).concat(more));
  if (trace.length === 0 || trace.at(0).fn.code.source.path !== current.file?.path) testersOfPreload = join(testersOfPreload);
  useTesters(join(activeTesters));
}

export function forgetAllTesters(): void {
  useTesters((testersOfPreload = null));
  serializers.length = 0;
}

export function forgetTestersOfFile(): void {
  useTesters(testersOfPreload);
}

function equalsWith(args: Args): JS {
  const given = args.at(2);
  const outer = activeTesters;
  useTesters(given instanceof JSArray && given.length > 0 ? given : null);
  try {
    return inPass(true, () => deepEquals(args.at(0), args.at(1), E.toBoolean(args.at(3)) ? Mode.Matchers | Mode.Strict : Mode.Matchers));
  } finally {
    useTesters(outer);
  }
}

function printed(v: JS): string {
  return v instanceof E.ErrorObject ? "[" + E.toStr(v) + "]" : show(v);
}

function typeName(v: JS): string {
  if (v === null || v instanceof JSArray) return v === null ? "null" : "array";
  if (v instanceof E.Collection) return v instanceof E.JSMap ? "map" : "set";
  return v instanceof E.RegExpObject ? "regexp" : v instanceof DateObject ? "date" : E.typeOf(v);
}

function difference(expected: JS, received: JS): JS {
  const type = typeName(expected);
  const other = typeName(received);
  if (type === other && (type === "number" || type === "bigint" || type === "boolean")) return null;
  const same = dim("Compared values have no visual difference.");
  if (E.sameValue(expected, received)) return same;
  if (expected instanceof AsymmetricMatcher) return null;
  if (type !== other) return "  Comparing two different types of values. Expected " + green(type) + " but received " + red(other) + ".";
  const a = type === "string" ? E.toStr(expected) : forDiff(expected);
  const b = type === "string" ? E.toStr(received) : forDiff(received);
  return a === b ? same : diffOfTexts(b, a);
}

function matcherHint(args: Args): JS {
  if (!isString(args.at(0))) throw newError("matcherHint: the first argument (matcher name) must be a string");
  const label = (v: JS, otherwise: string): string => (v === undefined ? otherwise : E.toStr(v));
  const name = E.toStr(args.at(0));
  const received = label(args.at(1), "received");
  const expected = label(args.at(2), "expected");
  const options = args.at(3) ?? E.newObject();
  if (!(options instanceof JSObject)) throw newError("matcherHint: options must be an object (or undefined)");
  const painted = (text: string, option: Atom, isReceived: boolean): string => {
    const color = options.getProp(option);
    if (color === undefined) return isReceived ? red(text) : green(text);
    if (!E.isCallable(color)) E.throwType("matcherHint: options." + option + " must be a function");
    return E.toStr(E.call1(color, undefined, text));
  };
  const comment = label(options.getProp("comment"), "");
  const promise = label(options.getProp("promise"), "");
  const second = options.getProp("secondArgument");
  let hint = "";
  let faint = "expect";
  const add = (last: string, text: string): void => {
    hint += dim(faint + last) + text;
    faint = "";
  };
  if (!E.toBoolean(options.getProp("isDirectExpectCall")) && received !== "") {
    add("(", painted(received, "receivedColor", true));
    faint = ")";
  }
  if (promise !== "") add(".", promise);
  if (E.toBoolean(options.getProp("isNot"))) add(".", "not");
  if (name.includes(".")) faint += name;
  else add(".", name);
  if (expected !== "") add("(", painted(expected, "expectedColor", false));
  if (expected !== "" && E.toBoolean(second)) hint += dim(", ") + painted(E.toStr(second), "secondArgumentColor", false);
  return hint + dim(faint + (expected === "" ? "()" : ")") + (comment === "" ? "" : " // " + comment));
}

function newUtilities(): JSObject {
  const utils = new Loose(shapeOfClass("ExpectMatcherUtils"));
  const joined = (args: Args): string => args.toArray().map(E.toStr).join(" ");
  expose(utils, "stringify", 1, (self, args) => printed(args.at(0)));
  expose(utils, "printExpected", 1, (self, args) => green(printed(args.at(0))));
  expose(utils, "printReceived", 1, (self, args) => red(printed(args.at(0))));
  expose(utils, "EXPECTED_COLOR", 1, (self, args) => green(joined(args)));
  expose(utils, "RECEIVED_COLOR", 1, (self, args) => red(joined(args)));
  expose(utils, "matcherHint", 1, (self, args) => matcherHint(args));
  expose(utils, "printWithType", 3, (self, args) => {
    const name = E.toStr(args.at(0));
    if (!E.isCallable(args.at(2))) E.throwType("printWithType: the third argument (print) must be a function");
    const value = name + " has value: " + E.toStr(E.call1(args.at(2), undefined, args.at(1)));
    return args.at(1) == null ? value : name + " has type:  " + typeName(args.at(1)) + "\n" + value;
  });
  expose(utils, "diff", 2, (self, args) => difference(args.at(0), args.at(1)));
  return utils;
}

export function nameOfTest(s: Sequence | null): JS {
  return s?.test?.entry.names().join(" ");
}

export function defineContext(): void {
  const proto = shapeOfClass("ExpectMatcherContext").proto!;
  const utils = newUtilities();
  const equals = E.newNative("equals", 4, (self, args) => equalsWith(args));
  const add = (name: string, get: Own<(c: Context) => JS>): void =>
    addGetter(proto, name, self => (self instanceof Context ? get(self) : wrongThis("ExpectMatcherContext", self)));
  add("assertionCalls", c => c.sequence?.assertions ?? 0);
  add("currentTestName", c => nameOfTest(c.sequence));
  add("customTesters", () => activeTesters ?? E.newArray([]));
  add("equals", () => equals);
  add("expand", () => false);
  add("expectedAssertionsNumber", c => ((c.sequence?.expected ?? -1) >= 0 ? c.sequence!.expected : null));
  add("isExpectingAssertions", c => c.sequence?.expected === Assertions.AtLeastOne);
  add("isNot", c => (c.how & Flag.Not) !== 0);
  add("promise", c => ["", "resolves", "rejects", ""][c.how & Flag.Polls]);
  add("suppressedErrors", () => E.newArray([]));
  add("testPath", () => current.file?.path);
  add("utils", () => utils);
}

/** Empty if it passes, else the message or what makes it. */
function failureOf(f: JSObject, who: JS, values: JS[], how: u8, place: Place): JS | Empty {
  let result = once(Asked.Matcher, who, values[0], () => E.callWith(f, new Context(how, place), values));
  if (result instanceof JSPromise) {
    result.handled = true;
    if (result.state === State.Pending) waitFor(result);
    if (result.state === State.Rejected) {
      printThrown(result.value);
      throw newError("Matcher `" + nameOfFunction(f) + "` returned a promise that rejected");
    }
    result = result.value;
  }
  const pass = result instanceof JSObject ? result.getProp("pass") : undefined;
  const message = pass === undefined ? undefined : E.getV(result, "message");
  if (pass === undefined || (message !== undefined && !isString(message) && !E.isCallable(message))) {
    const format = "Matcher functions should return an object in the following format:\n  {message?: string | function, pass: boolean}\n";
    const e = newError("Unexpected return from matcher function `" + nameOfFunction(f) + "`.\n" + format + "'" + show(result) + "' was returned");
    e.append("name", "InvalidMatcherError", P.All);
    throw e;
  }
  return E.toBoolean(pass) !== ((how & Flag.Not) !== 0) ? EMPTY : message;
}

export class CustomAsymmetric extends FlaggedMatcher {
  constructor(
    how: u8,
    private readonly f: JSObject,
    private readonly given: JSArray,
  ) {
    super("ExpectCustomAsymmetricMatcher", how);
  }

  isNegatedFor(v: JS): boolean {
    return false;
  }

  holdsFor(v: JS): boolean {
    return failureOf(this.f, this, [v].concat(E.listFrom(this.given)), this.how, NOWHERE) === EMPTY;
  }

  label(): string {
    return ["", "promise resolved to ", "promise rejected to "][this.how & Flag.Polls] + (this.isNot ? "not " : "") + nameOfFunction(this.f) + " ";
  }

  sample(): JS | Empty {
    return this.given;
  }
}

export function defineAsymmetricMatch(): void {
  const proto = new CustomAsymmetric(0, E.newObject(), E.newArray([])).shape.proto!;
  addMethod(proto, "asymmetricMatch", 1, (self, args) =>
    self instanceof CustomAsymmetric ? inPass(true, () => self.holdsFor(args.at(0))) : wrongThis("ExpectCustomAsymmetricMatcher", self),
  );
}

function parametersOf(f: JSObject): string {
  const source = f instanceof E.Closure ? E.toStr(E.call0(E.realm.functionProto.getProp("toString"), f)) : "";
  const open = source.indexOf("(");
  const close = source.indexOf(")", open);
  if (open < 0 || close < 0) return green("...args");
  const parts = source.slice(open + 1, close).split(",");
  const names = parts.slice(1).map((name, i) => name.trim() || "arg" + i);
  return names.length === 0 ? "" : green(names.join(RESET + dim(", ") + GREEN));
}

export function customMatcher(f: JSObject): Matcher {
  return new Matcher(nameOfFunction(f), parametersOf(f), (m, args) => {
    const failure = failureOf(f, f, [m.start()].concat(args.toArray()), m.how, m.expect.place);
    if (failure === EMPTY) return m.expect;
    const message = E.isCallable(failure) ? E.call0(failure, E.realm.global) : failure;
    const text = E.toBoolean(message) ? E.toStr(message) : "No message was specified for this matcher.";
    throw newError(m.expect.label === "" ? text : m.expect.label + "\n\n" + text);
  });
}
