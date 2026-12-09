"use dough";
import { EMPTY } from "dough";
import * as E from "../index.ts";
import { ErrorObject, JSObject, method, P, realm } from "../index.ts";
import type { JS } from "../index.ts";

export function errorToString(self: JS): string {
  const o = E.objectOr("Type error", self);
  const givenName = o.getProp("name");
  const name = givenName === undefined ? "Error" : E.toStr(givenName);
  const givenMessage = o.getProp("message");
  const message = givenMessage === undefined ? "" : E.toStr(givenMessage);
  return name === "" ? message : message === "" ? name : E.concat(name + ": ", message);
}

function isError(v: JS): boolean {
  return v instanceof ErrorObject && (!E.conventions.goesByBun || v.internal("name") === null);
}

/** For which `Reflect.construct` makes something */
export const reflected = { newTarget: null as JSObject | null };

function traceBelow(newTarget: JSObject): E.Trace {
  const below = newTarget instanceof E.Closure || newTarget.hidesProto() ? E.captureTrace(newTarget, false, null, 0, true) : null;
  if (below !== null && !below.hasMissed) return below;
  return newTarget === reflected.newTarget ? noTrace() : E.captureTrace(undefined, false, null, 0, true);
}

function make(name: string, newTarget: JSObject | undefined, message: JS, options: JS): ErrorObject {
  const e = new ErrorObject(E.shapeFor(newTarget ?? realm.intrinsic(name), r => E.rootShape(r.intrinsic(name + ".prototype"))));
  e.trace = name === "Error" && newTarget !== undefined ? traceBelow(newTarget) : E.captureTrace(undefined, false, null, 0, true);
  if (name === "SyntaxError") e.isAboutSyntax();
  if (message !== undefined) e.append("message", E.toStr(message), P.Hidden);
  if (options instanceof JSObject && options.has("cause")) e.append("cause", options.getProp("cause"), P.Hidden);
  return e;
}

export function noTrace(): E.Trace {
  const trace = new E.Trace("", E.NO_SLOTS, 0);
  trace.isDisabled = true;
  return trace;
}

/** Leaves out the call of `above` and what it has called. */
export function captureStackTrace(o: JSObject, above: JS, otherwise = E.foresight.isOn ? 0 : 10): JS {
  if (o.passesWritesOn()) E.throwType("invalid_argument");
  const trace = E.captureTrace(E.isCallable(above) ? above : undefined, false, null, otherwise, true);
  if (o instanceof E.OtherGlobal) return undefined;
  if (o instanceof ErrorObject && o.shape.find("stack") < 0 && o.shape.find("line") < 0) {
    o.trace = trace;
    o.stack = EMPTY;
    o.flags |= E.O.Virtual;
    o.beforeStack = o.shape.count;
    if ((realm.errorConstructor.getProp("prepareStackTrace") ?? null) !== realm.prepareStackTrace) o.getProp("stack");
  } else {
    const text = E.prepared(o, trace);
    if (E.conventions.errorsOwnStacks) E.tellOrigin(o, trace);
    E.giveHidden(o, "stack", text);
  }
  return undefined;
}

/** Moves the frames, unless it is too late to show them. */
function appendStackTrace(from: JS, to: JS): JS {
  if (!(from instanceof ErrorObject && to instanceof ErrorObject)) return E.throwType("First & second argument must be an Error object");
  if (from === to || (to.flags & E.O.Virtual) === 0) return undefined;
  const own = (to.trace ??= E.captureTrace(undefined, false, null, 0, true));
  if (from.trace === null || (from.flags & E.O.Virtual) === 0) return undefined;
  to.trace = own.with(from.trace);
  from.trace = noTrace();
  return undefined;
}

function define(name: Atom, arity: u8, proto: JSObject, body: Own<E.Native>): JSObject {
  const c = E.constructor(name, arity, proto, body);
  if (name !== "Error") c.setProto(realm.intrinsic("Error"));
  proto.append("name", name, P.Hidden);
  proto.append("message", "", P.Hidden);
  E.global(name, c);
  return c;
}

function plain(name: Atom, proto: JSObject): JSObject {
  return define(name, 1, proto, (self, args, newTarget) => make(name, newTarget, args.at(0), args.at(1)));
}

/** One that is no global. `key` is what it is known by among the intrinsic objects. */
export function defineError(key: string, name: Atom): JSObject {
  const proto = E.newProto(realm.errorProto);
  proto.append("name", name, P.Hidden);
  proto.append("message", "", P.Hidden);
  const c = E.constructor(name, 1, proto, (self, args, newTarget) => make(key, newTarget, args.at(0), args.at(1)));
  c.setProto(realm.intrinsic("Error"));
  realm.intrinsics.set(key, c);
  realm.intrinsics.set(key + ".prototype", proto);
  return c;
}

function installDefaultPreparation(c: JSObject): void {
  const prepare = E.newNative("ErrorPrepareStackTrace", 2, (self, args) => {
    const e = args.at(0);
    const sites = args.at(1);
    if (!(e instanceof E.ErrorObject)) return E.throwType("First argument must be an Error object");
    return E.stackOfSites(e, sites instanceof E.JSArray ? sites : E.arrayOf([]), false);
  });
  method(c, "appendStackTrace", 2, (self, args) => appendStackTrace(args.at(0), args.at(1)));
  c.append("prepareStackTrace", prepare, P.Hidden);
  realm.prepareStackTrace = prepare;
}

function installStackAccessor(): void {
  E.accessor(
    realm.errorProto,
    "stack",
    self => {
      const o = E.expectObject(self, "An error");
      return o instanceof ErrorObject ? o.stackValue() : undefined;
    },
    (self, args) => {
      const o = E.expectObject(self, "An error");
      if (typeof args.at(0) !== "string") E.throwType("The stack must be a string");
      if (o === realm.errorProto) E.throwType(E.READ_ONLY);
      if (o.hasOwn("stack")) o.setProp("stack", args.at(0));
      else o.createOrThrow("stack", args.at(0));
      return undefined;
    },
  );
}

export function installErrors(): void {
  const c = plain("Error", realm.errorProto);
  c.append("stackTraceLimit", 10, P.All);
  method(c, "captureStackTrace", 2, (self, args) => captureStackTrace(E.objectOr("invalid_argument", args.at(0)), args.at(1)));
  method(c, "isError", 1, (self, args) => isError(args.at(0)));
  realm.errorConstructor = c;
  method(realm.errorProto, "toString", 0, self => errorToString(self));
  if (E.conventions.errorsOwnStacks) installDefaultPreparation(c);
  else installStackAccessor();
  plain("EvalError", realm.evalErrorProto);
  plain("RangeError", realm.rangeErrorProto);
  plain("ReferenceError", realm.referenceErrorProto);
  plain("SyntaxError", realm.syntaxErrorProto);
  plain("TypeError", realm.typeErrorProto);
  plain("URIError", realm.uriErrorProto);
  define("AggregateError", 2, realm.aggregateErrorProto, (self, args, newTarget) => {
    const e = make("AggregateError", newTarget, args.at(1), args.at(2));
    e.append("errors", E.arrayOf(E.iterableToList(args.at(0))), P.Hidden);
    return e;
  });
  define("SuppressedError", 3, realm.suppressedErrorProto, (self, args, newTarget) => {
    const e = make("SuppressedError", newTarget, args.at(2), undefined);
    e.append("error", args.at(0), P.Hidden);
    e.append("suppressed", args.at(1), P.Hidden);
    return e;
  });
}
