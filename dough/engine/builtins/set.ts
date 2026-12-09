"use dough";
import { EMPTY } from "dough";
import * as E from "../index.ts";
import { CollectionIterator, Cursor, Gives, Iter, JSObject, JSSet, method, P, realm, Steps } from "../index.ts";
import type { JS } from "../index.ts";
import { forEach, notA, shapeOfNew } from "./collections.ts";

function thisSet(self: JS): JSSet {
  if (!(self instanceof JSSet)) notA("Set", self);
  return self;
}

function methodOf(other: JSObject, name: Atom, asker: string): JSObject {
  const f = other.getProp(name);
  return E.isCallable(f) ? f : E.throwType("Set.prototype." + asker + " expects other." + name + " to be callable");
}

/** A Set Record. */
class Other {
  readonly object: JSObject;
  readonly size: number;
  private readonly hasMethod: JSObject;
  private readonly keysMethod: JSObject;
  /** The object, if `has` would only look into it. */
  private readonly plain: JSSet | null;

  constructor(v: JS, ordinaryHas: JSObject, asker: string) {
    const o = E.objectOr("Set operation expects first argument to be an object", v);
    const size = E.toNumber(o.getProp("size"));
    if (size !== size) E.throwType("Set operation expects first argument to have non-NaN 'size' property");
    if (size <= -1) E.throwRange("Set operation expects first argument to have non-negative 'size' property");
    const has = methodOf(o, "has", asker);
    this.keysMethod = methodOf(o, "keys", asker);
    this.object = o;
    this.size = Math.trunc(size);
    this.hasMethod = has;
    this.plain = o instanceof JSSet && has === ordinaryHas ? o : null;
  }

  has(v: JS): boolean {
    return this.plain !== null ? this.plain.contains(v) : E.toBoolean(E.call1(this.hasMethod, this.object, v));
  }

  keys(complaint = "Type error"): Iter {
    const keys = E.iterDirect(E.objectOr("Type error", E.call0(this.keysMethod, this.object)));
    E.callableOr(complaint, keys.next);
    return keys;
  }
}

function copyOf(set: JSSet): JSSet {
  const made = new JSSet(realm.setShape);
  made.copy(set);
  return made;
}

function someOf(set: JSSet, test: (v: JS) => boolean): boolean {
  const cursor = new Cursor(set);
  for (let v = cursor.nextKey(); v !== EMPTY; v = cursor.nextKey()) if (test(v)) return true;
  return false;
}

function someKey(keys: Iter, test: (v: JS) => boolean): boolean {
  for (let v = keys.step(); v !== EMPTY; v = keys.step()) {
    if (!test(v)) continue;
    keys.close();
    return true;
  }
  return false;
}

function union(set: JSSet, other: Other): JS {
  const keys = other.keys();
  const result = copyOf(set);
  for (let v = keys.step(); v !== EMPTY; v = keys.step()) result.put(v, undefined);
  return result;
}

function intersection(set: JSSet, other: Other): JS {
  const result = new JSSet(realm.setShape);
  if (set.size <= other.size) {
    const cursor = new Cursor(set);
    for (let v = cursor.nextKey(); v !== EMPTY; v = cursor.nextKey()) if (other.has(v)) result.put(v, undefined);
    return result;
  }
  const keys = other.keys();
  for (let v = keys.step(); v !== EMPTY; v = keys.step()) if (set.contains(v)) result.put(v, undefined);
  return result;
}

function difference(set: JSSet, other: Other): JS {
  const result = copyOf(set);
  if (set.size <= other.size) {
    const cursor = new Cursor(result);
    for (let v = cursor.nextKey(); v !== EMPTY; v = cursor.nextKey()) if (other.has(v)) result.take(v);
    return result;
  }
  const keys = other.keys();
  for (let v = keys.step(); v !== EMPTY; v = keys.step()) result.take(v);
  return result;
}

function symmetricDifference(set: JSSet, other: Other): JS {
  const keys = other.keys();
  const result = copyOf(set);
  for (let v = keys.step(); v !== EMPTY; v = keys.step()) {
    if (set.contains(v)) result.take(v);
    else result.put(v, undefined);
  }
  return result;
}

function isDisjointFrom(set: JSSet, other: Other): JS {
  return set.size <= other.size ? !someOf(set, v => other.has(v)) : !someKey(other.keys(), v => set.contains(v));
}

function addAll(set: JSSet, from: JS): void {
  "use noinline";
  const isOwn = E.shielding.isNeeded && set.shape === realm.setShape && E.isHostRunning();
  const adder = isOwn || (set.shape === realm.setShape && set.iteratesPlainly()) ? realm.setAdd : E.callableOr("'add' property of a Set should be callable.", set.getProp("add"));
  if (adder !== realm.setAdd) E.forEachOf(E.iterate(from), v => void E.call1(adder, set, v));
  else if (from instanceof JSSet && from.iteratesPlainly()) set.copy(from);
  else if (from instanceof E.JSArray && E.iteratesPlainly(from)) set.putAll(from);
  else E.forEachOf(E.iterate(from), v => set.put(v, undefined));
}

export function installSet(): void {
  const proto = E.newProto(realm.objectProto);
  const add = E.newNative("add", 1, (self, args) => {
    thisSet(self).store(args.at(0), undefined);
    return self;
  });
  const c = E.constructor("Set", 0, proto, (self, args, newTarget) => {
    const set = new JSSet(shapeOfNew(newTarget, "Set"));
    if (args.at(0) != null) addAll(set, args.at(0));
    return set;
  });
  E.global("Set", c);
  realm.setShape = c.made = E.rootShape(proto);
  E.species(c);
  proto.append("add", (realm.setAdd = add), P.Hidden);
  method(proto, "clear", 0, self => void thisSet(self).dropAll());
  method(proto, "delete", 1, (self, args) => thisSet(self).drop(args.at(0)));
  method(proto, "entries", 0, self => new CollectionIterator(thisSet(self), Gives.Entries));
  method(proto, "forEach", 1, (self, args) => forEach(thisSet(self instanceof JSObject ? self : proto), args));
  const has = method(proto, "has", 1, (self, args) => thisSet(self).contains(args.at(0)));
  const withOther = (name: Atom, body: Own<(set: JSSet, other: Other) => JS>): void => {
    method(proto, name, 1, (self, args) => {
      const set = thisSet(self);
      return body(set, new Other(args.at(0), has, name));
    });
  };
  withOther("difference", difference);
  withOther("intersection", intersection);
  withOther("isDisjointFrom", isDisjointFrom);
  withOther("isSubsetOf", (set, other) => set.size <= other.size && !someOf(set, v => !other.has(v)));
  withOther("isSupersetOf", (set, other) => set.size >= other.size && !someKey(other.keys("Set.prototype.isSupersetOf expects other.keys().next to be callable"), v => !set.contains(v)));
  withOther("symmetricDifference", symmetricDifference);
  withOther("union", union);
  E.accessor(proto, "size", self => thisSet(self).size, null);
  const values = method(proto, "values", 0, self => new CollectionIterator(thisSet(self), Gives.Keys));
  proto.append("keys", values, P.Hidden);
  proto.append(E.symIterator, values, P.Hidden);
  E.tag(proto, "Set");
  const iterators = E.newProto(realm.iteratorProto);
  E.installSteps(Steps.Set, iterators, "Set Iterator");
  realm.setIteration.add(proto, "add");
  realm.setIteration.add(proto, E.symIterator);
  realm.setIteration.add(iterators, "next");
}
