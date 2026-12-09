"use dough";
// `expect.any(Number)` and the like.
import { EMPTY } from "dough";
import { builtinMatch } from "../../engine/builtins/regexp-exec.ts";
import { withGlobal } from "../../engine/host/renewal.ts";
import * as E from "../../engine/index.ts";
import { JSArray, JSObject, JSPromise, realm, State } from "../../engine/index.ts";
import type { JS } from "../../engine/index.ts";
import { symPrintAs } from "../../engine/host/inspect.ts";
import { deepEquals, Mode } from "../equal/deep-equals.ts";
import { Match } from "../equal/deep-match.ts";
import { Asked, once, waitFor } from "./deferred.ts";
import { adopted, newError } from "./file.ts";
import { classNameOf, show, ShownMatcher } from "./format.ts";
import { dim } from "./output.ts";

export const enum Flag {
  Resolves = 1,
  Rejects = 2,
  /** Both. */
  Polls = 3,
  Not = 4,
  Soft = 8,
}

export function isString(v: JS): boolean {
  return typeof v === "string" || v instanceof E.StringObject;
}

/** Null if there is nothing to wait for. */
export function promiseToAwait(v: JS): JSPromise | null {
  if (v instanceof JSPromise) v.handled = true;
  return v instanceof JSPromise && v.state !== State.Pending ? v : adopted(v);
}

const shapes = new Map<string, E.Shape>();
withGlobal(() => shapes.clear());

export function shapeOfClass(name: string): E.Shape {
  let shape = shapes.get(name);
  if (shape === undefined) {
    const proto = E.newProto(realm.objectProto);
    E.tag(proto, name);
    shapes.set(name, (shape = E.rootShape(proto)));
  }
  return shape;
}

function shapeOfMatcher(name: string): E.Shape {
  if (shapes.has(name) || name === "ExpectArrayContaining") return shapeOfClass(name);
  const print = (m: ShownMatcher): JS => {
    const sample = m.sample();
    return m.label() + (sample === EMPTY ? "" : show(sample));
  };
  E.method(shapeOfClass(name).proto!, symPrintAs, 0, self => print(self as ShownMatcher));
  return shapeOfClass(name);
}

export abstract class FlaggedMatcher extends ShownMatcher {
  constructor(
    name: string,
    readonly how: u8,
  ) {
    super(shapeOfMatcher(name));
  }

  abstract holdsFor(v: JS): boolean;

  get isNot(): boolean {
    return (this.how & Flag.Not) !== 0;
  }

  named(before: string, after: string): string {
    const promise = ["", "promise resolved to ", "promise rejected to "][this.how & Flag.Polls];
    return promise + before + (this.isNot ? "Not" : "") + after;
  }

  /** Whether `not` is left to this class. */
  isNegatedFor(v: JS): boolean {
    return this.isNot;
  }

  matches(other: JS): boolean {
    if ((this.how & Flag.Polls) === 0) return this.holdsFor(other) !== this.isNegatedFor(other);
    const promise = once(Asked.Promise, undefined, other, () => promiseToAwait(other));
    if (!(promise instanceof JSPromise)) return this.isNot;
    if (promise.state === State.Pending) waitFor(promise);
    if ((promise.state === State.Fulfilled) !== ((this.how & Flag.Resolves) !== 0)) return this.isNot;
    return this.holdsFor(promise.value) !== this.isNegatedFor(promise.value);
  }
}

class Anything extends FlaggedMatcher {
  holdsFor(v: JS): boolean {
    return v != null;
  }

  label(): string {
    return this.named("", "Anything");
  }
}

export class Any extends FlaggedMatcher {
  constructor(
    how: u8,
    readonly type: JSObject,
  ) {
    super("ExpectAny", how);
  }

  holdsFor(v: JS): boolean {
    const is = (name: string): boolean => this.type === realm.intrinsics.get(name);
    if (is("Object")) return v === null || (v instanceof JSObject && !E.isCallable(v));
    const primitive = v instanceof E.PrimitiveObject && v.className() !== "Object" ? v.value : v;
    if (is("String") ? isString(v) : is("Number") ? typeof primitive === "number" : is("Boolean") && typeof primitive === "boolean") return true;
    if (is("Symbol") ? v instanceof E.JSSymbol : is("BigInt") ? v instanceof E.JSBigInt : is("Array") && E.isArray(v)) return true;
    return (is("Promise") && v instanceof JSPromise) || E.instanceOf(v, this.type);
  }

  label(): string {
    return this.named("", "Any<" + classNameOf(this.type) + ">");
  }
}

class CloseTo extends FlaggedMatcher {
  constructor(
    how: u8,
    private readonly number: number,
    private readonly digits: i32,
  ) {
    super("ExpectCloseTo", how);
  }

  isNegatedFor(v: JS): boolean {
    return this.isNot && typeof v === "number";
  }

  holdsFor(v: JS): boolean {
    if (typeof v !== "number") return false;
    return (v === this.number && !isFinite(v)) || Math.abs(this.number - v) < 0.5 * Math.pow(10, 0 - this.digits);
  }

  label(): string {
    return this.named("Number", this.isNot ? "CloseTo" : "CloseTo ") + (this.number | 0) + " (" + this.digits + " digit" + (this.digits === 1 ? ")" : "s)");
  }
}

abstract class WithSample extends FlaggedMatcher {
  constructor(
    name: string,
    how: u8,
    readonly given: JS,
  ) {
    super(name, how);
  }

  sample(): JS | Empty {
    return this.given;
  }
}

class ObjectContaining extends WithSample {
  holdsFor(v: JS): boolean {
    return v instanceof JSObject && new Match(v, this.given as JSObject, true, true).isMatch;
  }

  label(): string {
    return this.named("Object", "Containing ");
  }
}

class ArrayContaining extends WithSample {
  holdsFor(v: JS): boolean {
    return v instanceof JSArray && E.listFrom(this.given).every(wanted => E.listFrom(v).some(item => deepEquals(wanted, item, Mode.Matchers)));
  }

  label(): string {
    return "ExpectArrayContaining {}";
  }

  sample(): JS | Empty {
    return EMPTY;
  }
}

class StringContaining extends WithSample {
  holdsFor(v: JS): boolean {
    return typeof v === "string" && v.includes(E.toStr(this.given));
  }

  label(): string {
    return this.named("String", "Containing ");
  }
}

class StringMatching extends WithSample {
  private readonly pattern: E.RegExpObject;
  constructor(how: u8, given: JS) {
    super("ExpectStringMatching", how, given);
    this.pattern = given instanceof E.RegExpObject ? given : (E.construct(realm.intrinsics.get("RegExp")!, [given]) as E.RegExpObject);
  }

  holdsFor(v: JS): boolean {
    return typeof v === "string" && builtinMatch(this.pattern, v);
  }

  label(): string {
    return this.named("String", "Matching ");
  }
}

export function misused(name: string, parameters: string, complaint: string): never {
  throw newError(dim("expect.") + name + dim("(") + parameters + dim(")") + "\n\n" + complaint);
}

/** `define` makes a method, whose body is told the flags. */
export function defineAsymmetric(define: (name: Atom, body: Own<(how: u8, args: E.Args) => JS>) => void): void {
  define("any", (how, args) => {
    const type = args.at(0);
    if (type === undefined) throw newError("any() expects to be passed a constructor function. Please pass one or use anything() to match any object.");
    return E.isConstructor(type) ? new Any(how, type) : misused("any", "constructor", "Expected a constructor\n");
  });
  define("anything", how => new Anything("ExpectAnything", how));
  define("arrayContaining", (how, args) =>
    args.at(0) instanceof JSArray ? new ArrayContaining("ExpectArrayContaining", how, args.at(0)) : misused("arrayContaining", "array", "Expected a array\n"),
  );
  define("closeTo", (how, args) => {
    const number = args.at(0);
    const digits = args.at(1) === undefined ? 2 : args.at(1);
    if (typeof number !== "number") misused("closeTo", "number" + dim(", precision?"), "Expected a number value");
    if (typeof digits !== "number") misused("closeTo", dim("number, ") + "precision?", "Precision must be a number or undefined");
    return new CloseTo(how, number, digits | 0);
  });
  define("objectContaining", (how, args) =>
    args.at(0) instanceof JSObject
      ? new ObjectContaining("ExpectObjectContaining", how, args.at(0))
      : misused("objectContaining", "object", "Expected an object\n"),
  );
  define("stringContaining", (how, args) =>
    isString(args.at(0)) ? new StringContaining("ExpectStringContaining", how, args.at(0)) : misused("stringContaining", "string", "Expected a string\n"),
  );
  define("stringMatching", (how, args) =>
    isString(args.at(0)) || args.at(0) instanceof E.RegExpObject
      ? new StringMatching(how, args.at(0))
      : misused("stringMatching", "string", "Expected a string or regular expression\n"),
  );
}
