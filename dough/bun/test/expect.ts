"use dough";
import * as E from "../../engine/index.ts";
import { Args, JSObject, Loose, P } from "../../engine/index.ts";
import type { JS } from "../../engine/index.ts";
import { invalidArgument, typeError } from "../../engine/host/system.ts";
import { enumerated } from "../equal/deep-equals.ts";
import { defineAsymmetric, Flag, isString, misused, shapeOfClass } from "./asymmetric.ts";
import { addEqualityTesters, CustomAsymmetric, customMatcher, defineAsymmetricMatch, defineContext, nameOfTest } from "./custom.ts";
import { current, newError, NOWHERE } from "./file.ts";
import { serializers } from "./format.ts";
import { addGetter, addMethod, Expect, wrongThis } from "./matcher.ts";
import { defineCollectionMatchers, nonNegativeInteger } from "./matchers-collections.ts";
import { defineMockMatchers } from "./matchers-mocks.ts";
import { defineSnapshotMatchers } from "./matchers-snapshots.ts";
import { defineThrowMatchers } from "./matchers-throw.ts";
import { defineValueMatchers, isAnyInt } from "./matchers-values.ts";
import { Assertions, Sequence } from "./order.ts";
import { dim } from "./output.ts";

/** `expect.not`, `expect.resolvesTo`, `expect.rejectsTo` */
class Static extends Loose {
  constructor(readonly how: u8) {
    super(shapeOfClass("ExpectStatic"));
  }

  awaiting(name: string, flag: Flag): Static {
    if ((this.how & Flag.Polls) === 0) return new Static(this.how | flag);
    throw newError("expect." + name + ": already called expect." + ((this.how & Flag.Resolves) !== 0 ? "resolvesTo" : "rejectsTo") + " on this chain");
  }
}

function newExpect(value: JS, message: JS, how: u8): Expect {
  const hasLabel = typeof message === "string" || (message instanceof JSObject && E.isCallable(message.getProp("toString")));
  const e = new Expect(value, hasLabel ? E.toStr(message) : "", current.file?.here() ?? NOWHERE);
  e.how = how;
  return e;
}

function defineModifiers(proto: JSObject): void {
  const add = (name: string, change: Own<(e: Expect) => void>): void =>
    addGetter(proto, name, self => (self instanceof Expect ? (change(self), self) : wrongThis("Expect", self)));
  const awaiting = (name: string, flag: Flag, other: string): void =>
    add(name, e => {
      const kind = e.how & Flag.Polls;
      if (kind === Flag.Polls) throw newError("expect.poll() does not support ." + name);
      if (kind !== 0 && kind !== flag) throw newError("Cannot chain ." + name + "() after ." + other + "()");
      e.how |= flag;
    });
  add("not", e => {
    e.how = e.hasRun ? e.how | Flag.Not : e.how ^ Flag.Not;
    e.hasRun = false;
  });
  awaiting("rejects", Flag.Rejects, "resolves");
  awaiting("resolves", Flag.Resolves, "rejects");
}

function extend(expect: JSObject, matchers: JS): void {
  if (!(matchers instanceof JSObject)) misused("extend", "matchers", "Expected an object containing matchers\n");
  for (const key of enumerated(matchers)) {
    if (key instanceof E.JSSymbol) continue;
    const f = matchers.getProp(key);
    if (!(f instanceof E.JSFunction)) {
      if (key === "default" || key === "__esModule") continue;
      throw typeError("expect.extend: `" + E.keyInMessage(key) + '` is not a valid matcher. Must be a function, is "' + (f === null ? "null" : E.typeOf(f)) + '"');
    }
    const matcher = customMatcher(f);
    const wrapper = E.newNative(E.keyText(key), 0, (self, args) =>
      self instanceof Expect ? matcher.run(self, args) : new CustomAsymmetric(self instanceof Static ? self.how : 0, f, E.arrayOf(args.toArray())),
    );
    for (const on of [shapeOfClass("Expect").proto!, expect, shapeOfClass("ExpectStatic").proto!]) on.setProp(key, wrapper);
  }
}

const NOT_NOW = " in the describe phase, in concurrent tests, between tests, or after test execution has completed";

function runningTest(): Sequence {
  if (current.file === null) throw newError("expect.assertions() must be called within a test");
  const s = current.file.here().sequence;
  if (s === null) throw newError("expect.assertions() is not supported" + NOT_NOW);
  return s;
}

function getState(state: JSObject): JS {
  const s = current.file?.here().sequence ?? null;
  state.create("assertionCalls", s?.assertions ?? 0);
  state.create("currentTestName", nameOfTest(s));
  state.create("expectedAssertionsNumber", s !== null && s.expected >= 0 ? s.expected : null);
  state.create("isExpectingAssertions", s?.expected === Assertions.AtLeastOne);
  state.create("suppressedErrors", E.newArray([]));
  state.create("testPath", current.file?.path);
  return state;
}

function setState(state: JSObject, given: JS): void {
  if (!(given instanceof JSObject)) invalidArgument("state", "of type object", given);
  const count = (key: string, v: JS): int => (isAnyInt(v) && v >= 0 ? 0 + (v as int) : invalidArgument("state." + key, "of type non-negative integer", v));
  for (const key of E.enumerableKeys(given)) {
    const v = given.getProp(key);
    if (key !== "assertionCalls" && key !== "expectedAssertionsNumber" && key !== "isExpectingAssertions") {
      state.create(key, v);
      continue;
    }
    const n = key === "isExpectingAssertions" || (v == null && key !== "assertionCalls") ? -1 : count(key, v);
    const s = current.file?.here().sequence ?? null;
    if (s === null) throw newError("expect.setState() cannot set the assertion counters" + NOT_NOW);
    if (key === "assertionCalls") s.assertions = n;
    else if (key === "expectedAssertionsNumber") s.expected = n >= 0 ? n : s.expected >= 0 ? Assertions.Any : s.expected;
    else if (s.expected < 0) s.expected = E.toBoolean(v) ? Assertions.AtLeastOne : Assertions.Any;
  }
}

function unreachable(message: JS): never {
  if (message != null && !isString(message)) throw message;
  const e = newError(message == null ? "reached unreachable code" : E.toStr(message));
  e.append("name", "UnreachableError", P.All);
  throw e;
}

function poll(f: JS, options: JS): JS {
  if (!E.isCallable(f)) invalidArgument("fn", "of type function", f);
  if (options !== undefined && !(options instanceof JSObject)) invalidArgument("options", "of type object", options);
  const option = (key: Atom): JS => (options === undefined ? undefined : options.getProp(key));
  const e = newExpect(f, option("message"), Flag.Polls);
  e.interval = option("interval") ?? e.interval;
  e.timeout = option("timeout") ?? e.timeout;
  return e;
}

function defineStatics(expect: JSObject): void {
  const proto = shapeOfClass("ExpectStatic").proto!;
  const onBoth = (name: Atom, body: Own<(how: u8, args: Args) => JS>): void => {
    addMethod(expect, name, 1, (self, args) => body(0, args));
    addMethod(proto, name, 1, (self, args) => (self instanceof Static ? body(self.how, args) : wrongThis("ExpectStatic", self)));
  };
  const step = (name: string, next: Own<(from: Static) => Static>): void => {
    addGetter(expect, name, () => next(new Static(0)));
    addGetter(proto, name, self => (self instanceof Static ? next(self) : wrongThis("ExpectStatic", self)));
  };
  const satisfies = E.newNative("toSatisfy", 2, (self, args) => E.objectWith("pass", E.toBoolean(E.call1(args.at(1), undefined, args.at(0)))));
  const state = E.newObject();
  defineAsymmetric(onBoth);
  onBoth("toSatisfy", (how, args) =>
    E.isCallable(args.at(0))
      ? new CustomAsymmetric(how, satisfies, E.arrayOf(args.toArray()))
      : misused("toSatisfy", "predicate" + dim(", message?"), "Expected a function\n"),
  );
  step("not", from => new Static(from.how ^ Flag.Not));
  step("rejectsTo", from => from.awaiting("rejectsTo", Flag.Rejects));
  step("resolvesTo", from => from.awaiting("resolvesTo", Flag.Resolves));
  addMethod(expect, "addEqualityTesters", 1, (self, args) => void addEqualityTesters(args.at(0)));
  addMethod(expect, "addSnapshotSerializer", 1, (self, args) => void serializers.push(E.toObject(args.at(0))));
  addMethod(expect, "assertions", 1, (self, args) => {
    const count = nonNegativeInteger(args.at(0), 4294967295);
    runningTest().expected = (count + 0) as int;
    return undefined;
  });
  addMethod(expect, "extend", 1, (self, args) => void extend(expect, args.at(0)));
  addMethod(expect, "getState", 0, () => getState(state));
  addMethod(expect, "hasAssertions", 1, () => {
    const s = runningTest();
    if (s.expected < 0) s.expected = Assertions.AtLeastOne;
    return undefined;
  });
  addMethod(expect, "poll", 1, (self, args) => poll(args.at(0), args.at(1)));
  addMethod(expect, "setState", 1, (self, args) => void setState(state, args.at(0)));
  addMethod(expect, "soft", 1, (self, args) => newExpect(args.at(0), args.at(1), Flag.Soft));
  addMethod(expect, "unreachable", 1, (self, args) => unreachable(args.at(0)));
}

export function makeExpect(): JSObject {
  const proto = shapeOfClass("Expect").proto!;
  const expect = E.constructor("Expect", 0, proto, (self, args, newTarget) => {
    if (newTarget !== undefined) throw newError("expect() cannot be called with new");
    return newExpect(args.at(0), args.at(1), 0);
  });
  defineModifiers(proto);
  defineValueMatchers();
  defineCollectionMatchers();
  defineThrowMatchers();
  defineMockMatchers();
  defineSnapshotMatchers();
  defineContext();
  defineAsymmetricMatch();
  defineStatics(expect);
  return expect;
}

const TYPE_PROPERTIES = "asserts branded constructorParameters guards instance items not parameters resolves returns thisParameter";
const TYPE_STEPS = "exclude extract map omit parameter pick toBeCallableWith toHaveProperty";
const TYPE_ASSERTIONS =
  "toBeAny toBeArray toBeBigInt toBeBoolean toBeConstructibleWith toBeFunction toBeNever toBeNull toBeNullable toBeNumber toBeObject toBeString " +
  "toBeSymbol toBeUndefined toBeUnknown toBeVoid toEqualTypeOf toExtend toMatchObjectType toMatchTypeOf";

/** Only the type checker looks at it. */
export function makeExpectTypeOf(): JSObject {
  const shape = shapeOfClass("ExpectTypeOf");
  for (const name of TYPE_PROPERTIES.split(" ")) addGetter(shape.proto!, name, () => new Loose(shape));
  for (const name of TYPE_STEPS.split(" ")) addMethod(shape.proto!, name, 1, () => new Loose(shape));
  for (const name of TYPE_ASSERTIONS.split(" ")) addMethod(shape.proto!, name, 1, () => undefined);
  return E.constructor("ExpectTypeOf", 0, shape.proto!, (self, args, newTarget) => {
    if (newTarget !== undefined) throw newError("expectTypeOf() cannot be called with new");
    return new Loose(shape);
  });
}
