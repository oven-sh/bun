"use dough";
import { EMPTY } from "dough";
import * as E from "../index.ts";
import { canBeHeldWeakly, JSObject, Loose, JSWeakRef, method, realm, Registry, WeakTable } from "../index.ts";
import type { Held, JS } from "../index.ts";
import { addEntries, shapeOfNew } from "./collections.ts";

export class JSWeakMap extends Loose {
  readonly table = new WeakTable();
}

export class JSWeakSet extends Loose {
  readonly table = new WeakTable();
}

function notA(kind: string, self: JS): never {
  "use cold";
  E.throwType("Called " + kind + " function on " + (self instanceof JSObject ? "a non-" + kind + " object" : "non-object"));
}

function thisWeakMap(self: JS): JSWeakMap {
  if (!(self instanceof JSWeakMap)) notA("WeakMap", self);
  return self;
}

function thisWeakSet(self: JS): JSWeakSet {
  if (!(self instanceof JSWeakSet)) notA("WeakSet", self);
  return self;
}

function thisRegistry(self: JS): Registry {
  if (!(self instanceof Registry)) notA("FinalizationRegistry", self);
  return self;
}

const BAD_TOKEN = "register requires an object or a non-registered symbol as the unregistration token";
const BAD_KEY = "WeakMap keys must be objects or non-registered symbols";

function expectHeld(message: string, v: JS): Held {
  if (!canBeHeldWeakly(v)) E.throwType(message);
  return v;
}

function installWeakMap(): void {
  const proto = E.newProto(realm.objectProto);
  const c = E.constructor("WeakMap", 0, proto, (self, args, newTarget) => {
    const map = new JSWeakMap(shapeOfNew(newTarget, "WeakMap"));
    if (args.at(0) == null) return map;
    const adder = E.callableOr("'set' property of a WeakMap should be callable.", map.getProp("set"));
    addEntries(args.at(0), "WeakMap requires that an entry be an Object.", (key, value) => void E.call2(adder, map, key, value));
    return map;
  });
  E.global("WeakMap", c);
  const lookUp = (self: JS, key: JS): JS | Empty => thisWeakMap(self).table.lookUp(key);
  method(proto, "delete", 1, (self, args) => {
    const map = thisWeakMap(self);
    const key = args.at(0);
    return canBeHeldWeakly(key) && map.table.delete(key);
  });
  method(proto, "get", 1, (self, args) => {
    const found = lookUp(self, args.at(0));
    return found === EMPTY ? undefined : found;
  });
  method(proto, "getOrInsert", 2, (self, args) => {
    const map = thisWeakMap(self);
    const key = expectHeld(BAD_KEY, args.at(0));
    const found = map.table.get(key);
    if (found !== EMPTY) return found;
    map.table.set(key, args.at(1));
    return args.at(1);
  });
  method(proto, "getOrInsertComputed", 2, (self, args) => {
    const map = thisWeakMap(self);
    const key = expectHeld(BAD_KEY, args.at(0));
    const compute = E.callableOr("WeakMap.prototype.getOrInsertComputed requires the callback argument to be callable.", args.at(1));
    const found = map.table.get(key);
    if (found !== EMPTY) return found;
    const value = E.call1(compute, undefined, key);
    map.table.set(key, value);
    return value;
  });
  method(proto, "has", 1, (self, args) => lookUp(self, args.at(0)) !== EMPTY);
  method(proto, "set", 2, (self, args) => {
    thisWeakMap(self).table.set(expectHeld(BAD_KEY, args.at(0)), args.at(1));
    return self;
  });
  E.tag(proto, "WeakMap");
}

function installWeakSet(): void {
  const proto = E.newProto(realm.objectProto);
  const c = E.constructor("WeakSet", 0, proto, (self, args, newTarget) => {
    const set = new JSWeakSet(shapeOfNew(newTarget, "WeakSet"));
    if (args.at(0) == null) return set;
    const adder = E.callableOr("'add' property of a WeakSet should be callable.", set.getProp("add"));
    E.forEachOf(E.iterate(args.at(0)), v => void E.call1(adder, set, v));
    return set;
  });
  E.global("WeakSet", c);
  method(proto, "add", 1, (self, args) => {
    thisWeakSet(self).table.set(expectHeld("WeakSet values must be objects or non-registered symbols", args.at(0)), true);
    return self;
  });
  method(proto, "delete", 1, (self, args) => {
    const set = thisWeakSet(self);
    const key = args.at(0);
    return canBeHeldWeakly(key) && set.table.delete(key);
  });
  method(proto, "has", 1, (self, args) => thisWeakSet(self).table.contains(args.at(0)));
  E.tag(proto, "WeakSet");
}

function installWeakRef(): void {
  const proto = E.newProto(realm.objectProto);
  const c = E.constructor("WeakRef", 1, proto, (self, args, newTarget) => {
    if (newTarget === undefined) E.needsNew("WeakRef");
    const target = expectHeld("First argument to WeakRef should be an object or a non-registered symbol", args.at(0));
    return new JSWeakRef(shapeOfNew(newTarget, "WeakRef"), target);
  });
  E.global("WeakRef", c);
  method(proto, "deref", 0, self => {
    if (!(self instanceof JSWeakRef)) notA("WeakRef", self);
    return self.deref();
  });
  E.tag(proto, "WeakRef");
}

function installRegistry(): void {
  const proto = E.newProto(realm.objectProto);
  const c = E.constructor("FinalizationRegistry", 1, proto, (self, args, newTarget) => {
    if (newTarget === undefined) E.needsNew("FinalizationRegistry");
    const cleanup = E.callableOr("First argument to FinalizationRegistry should be a function", args.at(0));
    return new Registry(shapeOfNew(newTarget, "FinalizationRegistry"), cleanup, realm);
  });
  E.global("FinalizationRegistry", c);
  method(proto, "register", 2, (self, args) => {
    const registry = thisRegistry(self);
    const target = expectHeld("register requires an object or a non-registered symbol as the target", args.at(0));
    if (args.at(1) === target) E.throwType("register expects the target object and the holdings parameter are not the same. Otherwise, the target can never be collected");
    registry.register(target, args.at(1), args.at(2) === undefined ? undefined : expectHeld(BAD_TOKEN, args.at(2)));
    return undefined;
  });
  method(proto, "unregister", 1, (self, args) => thisRegistry(self).unregister(expectHeld("un" + BAD_TOKEN, args.at(0))));
  E.tag(proto, "FinalizationRegistry");
}

export function installWeak(): void {
  installWeakMap();
  installWeakSet();
  installWeakRef();
  installRegistry();
}
