"use dough";
import { EMPTY, guessCode, isConstant, isProfiled } from "dough";
import * as E from "../index.ts";
import { JSObject, method, realm, toKey } from "../index.ts";
import type { JS } from "../index.ts";
import { reflected } from "./error.ts";

function noObject(name: string): never {
  E.throwType("Reflect." + name + " requires the first argument be an object");
}

function target(name: string, args: E.Args): JSObject {
  "use inline";
  const v = args.at(0);
  return v instanceof JSObject ? v : noObject(name);
}

function constructFor(f: JSObject, list: JSObject, newTarget: JSObject): JSObject {
  const before = reflected.newTarget;
  reflected.newTarget = newTarget;
  try {
    return E.constructFrom(f, list, newTarget);
  } finally {
    reflected.newTarget = before;
  }
}

export function installReflect(): void {
  const reflect = E.namespace("Reflect");
  realm.reflectApply = method(reflect, "apply", 3, (self, args) => {
    const known = args.at(0), list = args.at(2);
    if (isProfiled() && known instanceof E.Closure && list instanceof E.JSArray && isConstant(list.elems.length) && list.elems.length <= 3 && E.isFull(list, list.elems.length)) {
      guessCode(known, known.code);
      const at = (i: int): JS => E.orUndefined(list.elems[i]);
      if (list.elems.length < 2) return list.elems.length === 0 ? E.call0(known, args.at(1)) : E.call1(known, args.at(1), at(0));
      return list.elems.length === 2 ? E.call2(known, args.at(1), at(0), at(1)) : E.call3(known, args.at(1), at(0), at(1), at(2));
    }
    const f = E.callableOr("Reflect.apply requires the first argument be a function", args.at(0));
    return E.apply(f, args.at(1), E.objectOr("Reflect.apply requires the third argument be an object", args.at(2)));
  });
  method(reflect, "construct", 2, (self, args) => {
    const f = args.at(0);
    const newTarget = args.at(args.length > 2 ? 2 : 0);
    if (!E.isConstructor(f)) E.throwType("Reflect.construct requires the first argument be a constructor");
    if (!E.isConstructor(newTarget)) E.throwType("Reflect.construct requires the third argument be a constructor if present");
    const list = E.objectOr("Reflect.construct requires the second argument be an object", args.at(1));
    return E.bared(newTarget === f ? E.constructFrom(f, list, f) : constructFor(f, list, newTarget));
  });
  method(reflect, "defineProperty", 3, (self, args) => {
    const o = target("defineProperty", args);
    const key = toKey(args.at(1));
    return o.define(key, E.toDescriptor(args.at(2)));
  });
  method(reflect, "deleteProperty", 2, (self, args) => target("deleteProperty", args).delete(toKey(args.at(1))));
  method(reflect, "get", 2, (self, args) => {
    const o = target("get", args);
    const k = args.at(1);
    return typeof k === "string" && (args.length === 2 || args.at(2) === o) ? E.getNamed(o, k) : o.get(toKey(k), args.at(args.length > 2 ? 2 : 0));
  });
  method(reflect, "getOwnPropertyDescriptor", 2, (self, args) => {
    const p = target("getOwnPropertyDescriptor", args).getOwn(toKey(args.at(1)));
    return p.value === EMPTY ? undefined : E.fromDescriptor(E.descOf(p));
  });
  method(reflect, "getPrototypeOf", 1, (self, args) => target("getPrototypeOf", args).getProto());
  method(reflect, "has", 2, (self, args) => {
    const o = target("has", args);
    const k = args.at(1);
    return typeof k === "string" ? E.hasNamed(o, k) : o.has(toKey(k));
  });
  method(reflect, "isExtensible", 1, (self, args) => target("isExtensible", args).isExtensible());
  method(reflect, "ownKeys", 1, (self, args) => {
    const o = target("ownKeys", args), summary = E.summaryOf(o);
    return summary !== null ? E.newArray(summary.keys(true, true)) : E.arrayOf(o.ownKeys().map<JS>(E.keyToValue));
  });
  method(reflect, "preventExtensions", 1, (self, args) => target("preventExtensions", args).preventExtensions());
  method(reflect, "set", 3, (self, args) => target("set", args).set(toKey(args.at(1)), args.at(2), args.at(args.length > 3 ? 3 : 0)));
  method(reflect, "setPrototypeOf", 2, (self, args) => {
    const o = target("setPrototypeOf", args);
    const proto = args.at(1);
    if (!(proto instanceof JSObject) && proto !== null) E.throwType("Reflect.setPrototypeOf requires the second argument be either an object or null");
    return o.setProto(proto);
  });
  E.tag(reflect, "Reflect");
}
