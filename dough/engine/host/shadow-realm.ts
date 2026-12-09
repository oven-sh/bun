"use dough";
import { EMPTY, stackGuard } from "dough";
import * as E from "../index.ts";
import { Args, JSObject, Loose, P, realm } from "../index.ts";
import type { JS } from "../index.ts";
import { compiled } from "./compiled.ts";
import { Space } from "./graphs.ts";
import { lazy, shareHost } from "./builtins.ts";
import { inRealm } from "./contexts.ts";
import { newError } from "./system.ts";

function typeError(message: string): JSObject {
  return newError(message, realm.typeErrorProto);
}

/** Nothing of what was thrown gets across but its text. */
function across(thrown: JS): JSObject {
  if (!(thrown instanceof JSObject)) return typeError(thrown instanceof E.JSSymbol ? E.symbolText(thrown) : E.toStr(thrown));
  const message = thrown instanceof E.ErrorObject ? thrown.getOwn("message").value : EMPTY;
  return typeError(typeof message === "string" ? message : "Error encountered during evaluation");
}

function passOn(thrown: JS): never {
  throw E.ending.isOn ? thrown : across(thrown);
}

function callAtHome(f: E.Closure, args: Args): JS {
  const before = realm;
  E.setRealm(f.realm);
  const result = f.call(undefined, args);
  E.setRealm(before);
  return result;
}

class Wrapped extends E.Builtin {
  constructor(
    private readonly target: JSObject,
    private readonly arity: number,
    private readonly name: string,
  ) {
    super(realm.functionShape, realm);
  }

  addOwnProperties(): void {
    this.append("length", this.arity, P.Configurable);
    this.append("name", this.name, P.Configurable);
  }

  call(self: JS, args: Args): JS {
    stackGuard();
    const { target } = this;
    let isPlain = realm === this.realm;
    for (let i = 0; isPlain && i < args.length; i++) isPlain = !(args.at(i) instanceof JSObject);
    if (isPlain && target instanceof E.Closure) return wrap(E.attempt(() => callAtHome(target, args), passOn), this.realm);
    const there = E.realmOf(target);
    const values = args.toArray();
    return inRealm(this.realm, () => {
      const wrapped = values.map<JS>(v => wrap(v, there));
      return wrap(E.attempt(() => E.callWith(target, undefined, wrapped), passOn), realm);
    });
  }
}

function lengthOf(f: JSObject): number {
  const length = f.hasOwn("length") ? f.getProp("length") : 0;
  return typeof length === "number" ? Math.max(E.toInteger(length), 0) : 0;
}

function wrap(v: JS, to: E.Realm): JS {
  if (!(v instanceof JSObject)) return v;
  if (!E.isCallable(v)) E.throwType("value passing between realms must be callable or primitive");
  return E.attempt<JS>(
    () => {
      const length = lengthOf(v);
      const name = v.getProp("name");
      return inRealm(to, () => new Wrapped(v, length, typeof name === "string" ? name : ""));
    },
    () => E.throwType("wrapping returned function throws an error"),
  );
}

export class ShadowRealm extends Loose {
  readonly inner: E.Realm = new E.Realm();
  /** It remembers what has been evaluated. */
  caller: E.Code | undefined = undefined;
}

function expectRealm(self: JS, method: string): ShadowRealm {
  if (!(self instanceof ShadowRealm)) E.throwType("`%ShadowRealm%." + method + " requires that |this| be a ShadowRealm instance");
  return self;
}

function evaluate(self: JS, args: Args): JS {
  const it = expectRealm(self, "evaluate");
  const text = args.at(0);
  if (typeof text !== "string") E.throwType("`%ShadowRealm%.evaluate requires that the |sourceText| argument be a string");
  E.expectPermission();
  if (it.caller?.evaluated?.has(text) !== true) {
    const { code } = E.checkScript(text, "");
    it.caller ??= code;
  }
  const run = (): JS => inRealm(it.inner, () => E.evaluate(text, it.inner.globalScope, 0, it.caller, -1));
  return wrap(E.attempt(run, passOn), realm);
}

function importValue(self: JS, args: Args): JS {
  const { inner } = expectRealm(self, "importValue");
  const specifier = E.toStr(args.at(0));
  const name = args.at(1);
  if (typeof name !== "string") E.throwType("`%ShadowRealm%.importValue requires that the |exportName| argument be a string");
  const from = new E.Source(E.runningFunction()?.code.source.base ?? "", "");
  const outer = realm;
  const promise = E.newPromise();
  const pick = (namespace: JS): JS => {
    const key = E.keyOfString(name);
    if (!E.toObject(namespace).hasOwn(key)) E.throwType("%ShadowRealm%.importValue requires |exportName| to exist in the |specifier|");
    return wrap(E.getV(namespace, key), outer);
  };
  const reject = (reason: JS): void => promise.reject(reason);
  const imported = inRealm(inner, () => E.importDynamically(from, specifier, undefined, E.Phase.Evaluation));
  E.toPromise(imported).whenSettled(
    namespace => E.attempt(() => promise.resolve(inRealm(outer, () => pick(namespace))), reject),
    reason => E.attempt(() => reject(inRealm(outer, () => typeError(E.toStr(reason)))), reject),
  );
  return promise;
}

function newConstructor(): JSObject {
  const proto = E.newObject();
  E.method(proto, "evaluate", 1, evaluate);
  E.method(proto, "importValue", 2, importValue);
  E.tag(proto, "ShadowRealm");
  return E.constructor("ShadowRealm", 0, proto, (self, args, newTarget) => {
    if (newTarget === undefined) E.throwType("calling ShadowRealm constructor without new is invalid");
    const made = new ShadowRealm(E.shapeFor(newTarget, () => E.rootShape(proto)));
    E.tag(made, "ShadowRealm");
    E.installBuiltins(made.inner);
    made.inner.compilesStrings = realm.compilesStrings;
    made.inner.modules = new Space(null, made.inner);
    inRealm(made.inner, shareHost);
    return made;
  });
}

export function installShadowRealm(): void {
  if (compiled.main === "") lazy("ShadowRealm", P.Hidden, newConstructor);
}
