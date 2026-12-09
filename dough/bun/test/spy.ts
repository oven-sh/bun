"use dough";
// `spyOn()`. From jsc/bindings/JSMockFunction.cpp
import { EMPTY } from "dough";
import { ProxyObject } from "../../engine/builtins/proxy.ts";
import { ContextGlobal } from "../../engine/host/contexts.ts";
import { newError } from "../../engine/host/system.ts";
import * as E from "../../engine/index.ts";
import { Accessor, Args, JSObject, P, Prop } from "../../engine/index.ts";
import type { JS, Key } from "../../engine/index.ts";
import { Opaque } from "../../engine/wasm/gc.ts";
import { answersFor, isOpaque, putOwn } from "./direct.ts";
import { ImportMetaEnv } from "./import-meta-env.ts";
import { boundTo, Does, isOrdinaryFunction, Mock, Spying } from "./mock.ts";
import { holderOfExport } from "./module-mock.ts";

function shown(key: Key): string {
  return key instanceof E.JSSymbol ? "Symbol(" + (key.description ?? "") + ")" : E.keyText(key);
}

class Found implements Value {
  constructor(
    readonly holder: JSObject | null,
    readonly p: Prop,
  ) {}
}

function find(o: JSObject, key: Key, asksProxies: boolean): Found {
  for (let holder: JSObject | null = o; holder !== null; holder = holder.getProto()) {
    if (!asksProxies && holder instanceof ProxyObject) return new Found(holder, new Prop(undefined, P.All));
    const p = holder.getOwn(key);
    if (p.value !== EMPTY) return new Found(holder, p);
  }
  return new Found(null, E.missing());
}

function refusePrototype(o: JSObject, key: Key): void {
  if (key === "prototype" && isOrdinaryFunction(o)) throw newError("Cannot spy on the `prototype` property because it is not a function");
}

function spyOnValue(o: JSObject, key: Key, exists: boolean, found: Found, isHidden: boolean, isVitest: boolean): JS {
  const value = exists ? o.getProp(key) : undefined;
  if (value instanceof Mock) return value;
  if (o instanceof E.Namespace && !exists) E.throwType("spyOn(target, prop) expects the module namespace object to export `" + shown(key) + "`");
  const m = new Mock(isVitest);
  const isOwn = found.holder === o;
  const had = found.holder !== null ? found.p.flags & P.All : P.All;
  const flags = isOwn ? had : had | P.Configurable;
  if (E.isCallable(value)) m.wrap(value);
  else refusePrototype(o, key), m.configure(Does.Return, value);
  if (o instanceof E.Namespace) o.override(key, m);
  else if (E.isCallable(value)) putOwn(o, key, new Prop(m, flags), isHidden);
  else putOwn(o, key, new Prop(new Accessor(m, m), (flags & ~P.Writable) | P.Accessor), isHidden);
  const spying = (o instanceof E.Namespace ? Spying.OnExport : 0) | (isHidden ? Spying.OnOpaque : 0);
  return m.didInstall(o, key, isOwn ? new Prop(value, had) : E.missing(), spying);
}

function spyOnAccessor(o: JSObject, key: Key, found: Prop, access: string, isHidden: boolean, isVitest: boolean): JS {
  const start = "Cannot spy on the " + (access === "set" ? "setter" : "getter") + " of the `" + shown(key) + "` ";
  if (o instanceof E.Namespace) E.throwType(start + "export because the exports of a module namespace object are not accessors");
  refusePrototype(o, key);
  const accessor = found.value instanceof Accessor ? found.value : null;
  let original = access === "set" ? accessor?.setter : accessor?.getter;
  if (access === "" && !(original instanceof Mock && original === accessor!.setter)) {
    original = o.getProp(key);
    const type = original === null ? "null" : E.typeOf(original);
    if (!E.isCallable(original)) E.throwType("Cannot spy on the `" + shown(key) + "` property because it is not a function; " + type + " given instead");
  }
  if (original instanceof Mock) return original;
  const own = o.getOwn(key);
  if (own.value !== EMPTY && !isHidden && answersFor(o, key)) E.throwType(start + "property because it cannot be redefined");
  const m = new Mock(isVitest);
  if (E.isCallable(original)) m.wrap(original);
  else if (access === "get" && accessor === null && found.value !== EMPTY) m.configure(Does.Return, E.orUndefined(found.value));
  if (access !== "") m.rename(access + " " + (key instanceof E.JSSymbol ? "[" + (key.description ?? "") + "]" : E.keyText(key)));
  const getter = access === "" ? boundTo(m, self => self) : access === "get" ? m : accessor?.getter;
  const instead = new Accessor(getter, access === "set" ? m : accessor?.setter);
  putOwn(o, key, new Prop(instead, (found.flags & P.Enumerable) | P.Configurable | P.Accessor), isHidden);
  return m.didInstall(o, key, own, Spying.OnAccessor | (isHidden ? Spying.OnOpaque : 0));
}

/** The object that scripts read the property from */
function whereToSpy(given: JSObject, key: Key): JSObject {
  let o = given;
  if (o instanceof Opaque) E.throwType("spyOn(target, prop) does not support WebAssembly GC objects");
  if (o instanceof ContextGlobal && !o.sandbox.hasOwn(key) && o.sandbox.has(key)) o = o.sandbox;
  if (o instanceof ImportMetaEnv) o = o.env();
  for (let holder = holderOfExport(o, key); holder !== null; holder = holderOfExport(o, key)) o = holder;
  return o;
}

/** What a built-in module exports may be an accessor until it is first read. */
function readIfLazy(o: JSObject, key: Key): void {
  const own = o instanceof ProxyObject || o instanceof E.Namespace || o instanceof ContextGlobal ? EMPTY : o.getOwn(key).value;
  const getter = own instanceof Accessor ? own.getter : undefined;
  if (getter instanceof E.Closure && getter.code.source.isInternal) o.getProp(key);
}

export function spyOn(args: Args, isVitest: boolean): JS {
  const given = args.at(0);
  if (args.length < 2 || !(given instanceof JSObject)) throw newError("spyOn(target, prop) expects a target object and a property key");
  const key = E.toKey(args.at(1));
  const access = E.toBoolean(args.at(2)) ? args.at(2) : "";
  if (access !== "" && access !== "get" && access !== "set") E.throwType('spyOn(target, prop, accessType) expects accessType to be "get" or "set"');
  const o = whereToSpy(given, key);
  if (access === "") readIfLazy(o, key);
  const exists = o.has(key);
  const isHidden = isOpaque(o, key);
  const found = exists ? find(o, key, isHidden || access !== "") : new Found(null, E.missing());
  const isValue = !exists || ((found.holder !== null || !isHidden) && (found.p.flags & P.Accessor) === 0);
  if (access === "" && isValue) return spyOnValue(o, key, exists, found, isHidden, isVitest);
  if (!exists) E.throwType("spyOn(target, prop, accessType) expects target to have the property `" + shown(key) + "`");
  return spyOnAccessor(o, key, found.p, E.toStr(access), isHidden, isVitest);
}
