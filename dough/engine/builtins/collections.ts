"use dough";
import { EMPTY } from "dough";
import * as E from "../index.ts";
import { Args, Collection, CollectionIterator, Cursor, Gives, JSMap, JSObject, method, P, realm, Shape, Steps } from "../index.ts";
import type { JS } from "../index.ts";
import { groupBy } from "./object.ts";
import { installSet } from "./set.ts";
import { installWeak } from "./weak.ts";

/** The shape for what the constructor of that name makes. */
export function shapeOfNew(newTarget: JSObject | undefined, name: string): Shape {
  "use open";
  if (newTarget instanceof E.NativeFunction && newTarget.made !== E.NO_SHAPE) return newTarget.made;
  E.noteUnusual();
  return findShapeOfNew(newTarget, name);
}

function findShapeOfNew(newTarget: JSObject | undefined, name: string): Shape {
  "use noinline";
  if (newTarget === undefined) E.needsNew(name);
  return E.shapeFor(newTarget, r => E.rootShape(r.intrinsic(name + ".prototype")));
}

/** `AddEntriesFromIterable` */
export function addEntries(iterable: JS, complaint: string, add: (key: JS, value: JS) => void): void {
  E.forEachOf(E.iterate(iterable), item => {
    const pair = E.objectOr(complaint, item);
    const key = E.getIndex(pair, 0);
    add(key, E.getIndex(pair, 1));
  });
}

export function forEach(c: Collection, args: Args): JS {
  const f = E.expectCallback(c instanceof JSMap ? "Map.prototype.forEach" : "Set.prototype.forEach", args.at(0));
  const receiver = args.at(1);
  const cursor = new Cursor(c);
  for (let i = cursor.advance(); i >= 0; i = cursor.advance()) {
    const key = c.entries[i].key as JS;
    E.call3(f, receiver, c instanceof JSMap ? c.entries[i].value : key, key, c);
  }
  return undefined;
}

export function notA(kind: string, self: JS): never {
  "use cold";
  if (self == null || typeof self === "number" || typeof self === "boolean") E.throwAbout(E.About.Evaluating, E.describe(self) + " is not an object");
  E.throwType(kind + " operation called on non-" + kind + " object");
}

function thisMap(self: JS): JSMap {
  if (!(self instanceof JSMap)) notA("Map", self);
  return self;
}

function setAll(map: JSMap, from: JS): void {
  "use noinline";
  const isOwn = E.shielding.isNeeded && map.shape === realm.mapShape && E.isHostRunning();
  const adder = isOwn || (map.shape === realm.mapShape && map.iteratesPlainly()) ? realm.mapSet : E.callableOr("'set' property of a Map should be callable.", map.getProp("set"));
  if (adder !== realm.mapSet) addEntries(from, "Type error", (key, value) => void E.call2(adder, map, key, value));
  else if (from instanceof JSMap && from.iteratesPlainly()) map.copy(from);
  else {
    if (from instanceof E.JSArray) map.expect(from.elems.length);
    addEntries(from, "Type error", (key, value) => map.put(key, value));
  }
}

function installMap(): void {
  const proto = E.newProto(realm.objectProto);
  const set = E.newNative("set", 2, (self, args) => {
    thisMap(self).store(args.at(0), args.at(1));
    return self;
  });
  const c = E.constructor("Map", 0, proto, (self, args, newTarget) => {
    const map = new JSMap(shapeOfNew(newTarget, "Map"));
    if (args.at(0) != null) setAll(map, args.at(0));
    return map;
  });
  E.global("Map", c);
  realm.mapShape = c.made = E.rootShape(proto);
  method(c, "groupBy", 2, (self, args) => {
    const groups = new JSMap(realm.mapShape);
    groupBy("Map", args.at(0), args.at(1), (key, value) => {
      const group = groups.lookUp(key);
      if (group === EMPTY) groups.put(key, E.newArray([value]));
      else (group as E.JSArray).push(value);
    });
    return groups;
  });
  E.species(c);
  method(proto, "clear", 0, self => void thisMap(self).dropAll());
  method(proto, "delete", 1, (self, args) => thisMap(self).drop(args.at(0)));
  const entries = method(proto, "entries", 0, self => new CollectionIterator(thisMap(self), Gives.Entries));
  method(proto, "forEach", 1, (self, args) => forEach(thisMap(self instanceof JSObject ? self : proto), args));
  method(proto, "get", 1, (self, args) => {
    const found = thisMap(self).lookUp(args.at(0));
    return found === EMPTY ? undefined : found;
  });
  method(proto, "getOrInsert", 2, (self, args) => {
    const map = thisMap(self);
    const found = map.lookUp(args.at(0));
    if (found !== EMPTY) return found;
    map.store(args.at(0), args.at(1));
    return args.at(1);
  });
  method(proto, "getOrInsertComputed", 2, (self, args) => {
    const map = thisMap(self);
    const compute = E.callableOr("Map.prototype.getOrInsertComputed requires the callback argument to be callable.", args.at(1));
    const key = E.canonicalKey(args.at(0));
    const found = map.lookUp(key);
    if (found !== EMPTY) return found;
    const value = E.call1(compute, undefined, key);
    map.store(key, value);
    return value;
  });
  method(proto, "has", 1, (self, args) => thisMap(self).contains(args.at(0)));
  method(proto, "keys", 0, self => new CollectionIterator(thisMap(self), Gives.Keys));
  proto.append("set", (realm.mapSet = set), P.Hidden);
  E.accessor(proto, "size", self => thisMap(self).size, null);
  method(proto, "values", 0, self => new CollectionIterator(thisMap(self), Gives.Values));
  proto.append(E.symIterator, entries, P.Hidden);
  E.tag(proto, "Map");
  const iterators = E.newProto(realm.iteratorProto);
  E.installSteps(Steps.Map, iterators, "Map Iterator");
  realm.mapIteration.add(proto, "set");
  realm.mapIteration.add(proto, E.symIterator);
  realm.mapIteration.add(iterators, "next");
}

export function installCollections(): void {
  installMap();
  installSet();
  installWeak();
}
