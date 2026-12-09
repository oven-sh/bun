"use dough";
import { atom, EMPTY, fixed, isAtom, isGeneral, isInt32, isSameWord, makeRoom } from "dough";
import * as E from "../index.ts";
import { Has, isEnumerable, JSObject, JSSymbol, method, P, realm, toKey, toObject } from "../index.ts";
import type { JS, Key } from "../index.ts";
import { TYPED_NAMES } from "./typed-array.ts";

function protoOrNull(message: string, v: JS): JSObject | null {
  if (!(v instanceof JSObject) && v !== null) E.throwType(message);
  return v;
}

function input(name: string, v: JS): JSObject {
  return toObject(v ?? E.throwType("Object." + name + " requires that input parameter not be null or undefined"));
}

function indicesAnd(names: (JS | Empty)[], a: E.JSArray): E.JSArray {
  const all = E.newArray([]), end = E.endOf(a.elems);
  makeRoom(all.elems, end + names.length);
  for (let i = 0; i < end; i++) if (a.elems[i] !== EMPTY) all.elems.push(String(i));
  E.noteListed(a, all.elems.length);
  for (let i = 0; i < names.length; i++) all.elems.push(names[i]);
  return all;
}

export function keysOf(o: JSObject): E.JSArray {
  const summary = E.summaryOf(o);
  if (summary !== null) return E.newArray(E.copyBetween(summary.names, 0, summary.names.length));
  const elements = E.elementsOf(o), beside = elements === null ? null : E.namesBeside(o);
  if (elements !== null && beside !== null) return indicesAnd(beside.names, elements);
  return E.newArray(E.enumerableKeys(o).map<JS | Empty>(E.keyToValue));
}

/** It may be there for others as well. */
export function keysToRead(o: JSObject): E.JSArray {
  const summary = E.summaryOf(o);
  return summary === null ? keysOf(o) : (summary.listed = E.newArray(summary.names.slice()));
}

function enumerable(o: JSObject, pick: (key: Key, value: JS) => JS): JSObject {
  const summary = E.summaryOf(o);
  if (summary !== null && summary.isData) return E.newArray(summary.names.map<JS | Empty>((_, i) => pick(summary.copies[i], o.slot(summary.slots[i]))));
  const result = E.newArray([]), all = E.elementsOf(o), beside = all === null ? null : E.namesBeside(o);
  if (all !== null && beside?.isData === true) {
    const end = E.endOf(all.elems);
    makeRoom(result.elems, end + beside.names.length);
    for (let i = 0; i < end; i++) if (all.elems[i] !== EMPTY) result.elems.push(pick(i as Key, all.elems[i] as JS));
    E.noteListed(all, result.elems.length);
    for (let i = 0; i < beside.names.length; i++) result.elems.push(pick(beside.copies[i], o.slot(beside.slots[i])));
    return result;
  }
  for (const key of o.ownKeys()) if (!(key instanceof JSSymbol) && isEnumerable(o, key)) result.elems.push(pick(key, o.getProp(key)));
  return result;
}

function takesQuietly(o: JSObject, key: Key): boolean {
  const slot = o.shape.find(key);
  if (slot >= 0) return (o.shape.flagsAt(slot) & (P.Writable | P.Accessor)) === P.Writable;
  return (o.flags & E.O.Extensible) !== 0 && E.isPlainChain(o) && E.canAdd(o.shape, key);
}

function assign(to: JSObject, from: JSObject): void {
  const summary = E.summaryOf(from);
  if (summary === null || !summary.isPlain) {
    if (summary?.copied(from, to, true) === true) return;
    const all = E.epochs.aboveSeries ? null : E.elementsOf(from), beside = all === null ? null : E.namesBeside(from);
    if (all !== null && beside !== null && all.elems.length > 0 && E.copiedElements(all, to)) {
      for (const key of from.keysInShape()) if (isEnumerable(from, key)) to.setProp(key, from.getProp(key));
      return;
    }
    const keys = E.keysToCopy(from), isQuiet = E.isOrdinary(to) && keys.every(key => takesQuietly(to, key));
    for (const key of isQuiet ? keys : from.ownKeys()) if (isEnumerable(from, key)) to.setProp(key, from.getProp(key));
  } else {
    E.assignFrom(to, from, summary.shape, 0);
  }
}

function defineProperties(o: JSObject, properties: JS): JSObject {
  const from = toObject(properties);
  const summary = E.summaryOf(from);
  if (summary !== null && summary.isPlain && summary.names.length === 1) {
    o.defineOrThrow(summary.names[0] as Atom, E.toDescriptor(from.slot(0)));
    return o;
  }
  const keys: Key[] = [];
  const descriptors: E.Desc[] = [];
  for (const key of from.ownKeys()) {
    if (!isEnumerable(from, key)) continue;
    keys.push(key);
    descriptors.push(E.toDescriptor(from.getProp(key)));
  }
  for (let i = 0; i < keys.length; i++) o.defineOrThrow(keys[i], descriptors[i]);
  return o;
}

function isPlainEntry(v: JS | Empty): boolean {
  return v instanceof E.JSArray && v.elems.length >= 2 && (typeof v.elems[0] === "string" || typeof v.elems[0] === "number") && v.elems[1] !== EMPTY;
}

function addEntry(o: E.PlainObject, key: JS, value: JS): void {
  if (!isInt32(key) || !E.addedElement(o, key, value)) E.initElem(o, key, value);
}

function descriptorOf(o: JSObject, key: Key): JS {
  const p = o.getOwn(key);
  return p.value === EMPTY ? undefined : E.fromDescriptor(E.descOf(p));
}

function hasLevel(v: JS, fixed: u8): boolean {
  return !(v instanceof JSObject) || isClosed(v, fixed);
}

export function isClosed(o: JSObject, fixed: u8): boolean {
  if (o.isExtensible() || E.isFrozenArray(o)) return E.isFrozenArray(o);
  if (E.isOrdinary(o) && (o.flags & E.O.Guarded) === 0) return !o.shape.hasAny(fixed);
  for (const key of o.ownKeys()) if ((o.getOwn(key).flags & fixed) !== 0) return false;
  return true;
}

function restrict(name: string, v: JS, how: (o: JSObject) => boolean): JS {
  if (v instanceof JSObject && !how(v)) E.throwType("Unable to prevent extension in Object." + name);
  return v;
}

function isUntagged(o: JSObject): boolean {
  return E.isPlainChain(o) && !E.hasNamed(o, E.symToStringTag);
}

export function objectToString(self: JS): string {
  "use noinline";
  if (self == null) return self === null ? "[object Null]" : "[object Undefined]";
  if (E.isOrdinary(self) && isUntagged(self)) return "[object Object]";
  if (typeof self === "string" && isUntagged(realm.stringProto)) return "[object String]";
  if (typeof self === "number" && isUntagged(realm.numberProto)) return "[object Number]";
  const o = toObject(self);
  const builtin = E.standsForArray(o, "Object.prototype.toString") ? "Array" : (o.flags & E.O.Callable) !== 0 ? "Function" : o.className();
  const custom = E.getNamed(o, E.symToStringTag);
  return tagWith(typeof custom === "string" ? custom : builtin);
}

/** Names and their tags, by the hash of the one and of the other. */
const byName = fixed<string>(256, ""), byTag = fixed<string>(256, "");

function tagWith(name: string): string {
  if (!isAtom(name) || name.length === 0) return E.concat(E.concat("[object ", name), "]");
  const at = (E.hashOfName(name) & 127) * 2;
  if (isSameWord(byName[at], name)) return byName[at + 1];
  const tag = atom("[object " + name + "]"), place = (E.hashOfName(tag) & 127) * 2;
  [byName[at], byName[at + 1], byTag[place], byTag[place + 1]] = [name, tag, tag, name];
  return tag;
}

export function nameInTag(tag: string): string {
  if (isSameWord(tag, "[object Object]")) return "Object";
  const at = (E.hashOfName(tag) & 127) * 2;
  return isSameWord(byTag[at], tag) ? byTag[at + 1] : tag.slice(8, -1);
}

/** Nothing if a script may have a say. */
export function tagAtHand(v: JS): string {
  if (v == null) return v === null ? "[object Null]" : "[object Undefined]";
  const custom = E.findData(v, E.symToStringTag);
  if (custom === EMPTY) return v instanceof E.TypedArray && v.inherits(E.symToStringTag, realm.typedTag) ? tagWith(TYPED_NAMES[v.kind]) : "";
  if (typeof custom === "string") return tagWith(custom);
  if (E.isOrdinary(v)) return "[object Object]";
  if (!(v instanceof JSObject)) return tagWith(typeof v === "string" ? "String" : typeof v === "number" ? "Number" : typeof v === "boolean" ? "Boolean" : "Object");
  return tagWith((v.flags & E.O.Callable) !== 0 ? "Function" : v.className());
}

/** `how`: what the description has, times 256, and the flags */
export function defineValue(v: JS, key: JS, value: JS, how: u16): void {
  const o = E.objectOr("Properties can only be defined on Objects.", v);
  o.defineOrThrow(toKey(key), new E.Desc(how >> 8, how & 255, value, undefined, undefined));
}

/** Calls `add` with the key of the group of each value. */
export function groupBy(name: string, items: JS, callback: JS, add: (key: JS, value: JS) => void): void {
  if (items == null) E.throwType(name + ".groupBy requires that the first argument not be null or undefined");
  if (!E.isCallable(callback)) E.throwType(name + ".groupBy requires that the second argument must be a function");
  const complaint = ".groupBy requires that the property of the first argument, items[Symbol.iterator] be a function";
  const isUsual = items instanceof E.JSArray && E.iteratesPlainly(items);
  let i = 0;
  const all = isUsual ? E.iterate(items) : E.iterFrom(items, E.callableOr(name + complaint, E.getV(items, E.symIterator)));
  E.forEachOf(all, value => add(E.call2(callback, undefined, value, i++), value));
}

function legacyAccessors(proto: JSObject, name: string, has: u8): void {
  method(proto, E.keyOfString("__define" + name + "__"), 2, (self, args) => {
    const o = toObject(self);
    const f = E.callableOr(has === Has.Get ? "invalid getter usage" : "invalid setter usage", args.at(1));
    const both = P.Enumerable | P.Configurable;
    o.defineOrThrow(toKey(args.at(0)), new E.Desc(has | both, both, undefined, has === Has.Get ? f : undefined, has === Has.Set ? f : undefined));
    return undefined;
  });
  method(proto, E.keyOfString("__lookup" + name + "__"), 1, (self, args) => {
    const start = toObject(self);
    const key = toKey(args.at(0));
    for (let o: JSObject | null = start; o !== null; o = o.getProto()) {
      const found = o.getOwn(key).value;
      if (found !== EMPTY) return found instanceof E.Accessor ? (has === Has.Get ? found.getter : found.setter) : undefined;
    }
    return undefined;
  });
}

function installStatics(c: JSObject): void {
  realm.assign = method(c, "assign", 2, (self, args) => {
    const to = input("assign", args.at(0));
    for (let i = 1; i < args.length; i++) if (args.at(i) != null) assign(to, toObject(args.at(i)));
    return to;
  });
  method(c, "create", 2, (self, args) => {
    const root = E.rootShape(protoOrNull("Object prototype may only be an Object or null.", args.at(0)));
    const o = root.room === 0 ? new E.PlainObject(root, 4) : E.withRoom(root);
    return args.at(1) === undefined ? o : defineProperties(o, args.at(1));
  });
  for (const name of E.DESCRIBING) realm.lackOfDescription.addLack(realm.objectProto, name);
  realm.defineProperty = method(c, "defineProperty", 3, (self, args) => {
    const o = E.objectOr("Properties can only be defined on Objects.", args.at(0));
    const key = toKey(args.at(1));
    o.defineOrThrow(key, E.toDescriptor(args.at(2)));
    return o;
  });
  method(c, "defineProperties", 2, (self, args) => defineProperties(E.objectOr("Properties can only be defined on Objects.", args.at(0)), args.at(1)));
  method(c, "entries", 1, (self, args) => enumerable(input("entries", args.at(0)), (key, value) => E.newArray([E.keyToValue(key), value])));
  method(c, "freeze", 1, (self, args) => restrict("freeze", args.at(0), o => E.freeze(o, true)));
  method(c, "fromEntries", 1, (self, args) => {
    const o = E.newObject();
    const list = args.at(0);
    if (list instanceof E.JSArray && E.iteratesPlainly(list) && list.elems.every(isPlainEntry)) {
      for (let i = 0; i < list.elems.length; i++) {
        const entry = list.elems[i] as E.JSArray;
        addEntry(o, entry.elems[0] as JS, entry.elems[1] as JS);
      }
      return o;
    }
    if (list == null) E.throwType(E.describe(list) + " is not an object");
    const all = E.getIterator(list, false), source = all instanceof E.NativeIter ? all.source : null;
    if (source instanceof E.KeyedIterator && source.gives === E.Gives.Entries && source.needsNoClosing()) {
      for (let e = source.stepEntry(); e.first !== EMPTY; e = source.stepEntry()) addEntry(o, e.first, e.second);
      return o;
    }
    E.forEachOf(all, entry => {
      const pair = E.objectOr("Object.fromEntries requires the first iterable parameter yields objects", entry);
      const key = E.getIndex(pair, 0);
      addEntry(o, key, E.getIndex(pair, 1));
    });
    return o;
  });
  method(c, "getOwnPropertyDescriptor", 2, (self, args) => {
    const o = toObject(args.at(0));
    return descriptorOf(o, toKey(args.at(1)));
  });
  method(c, "getOwnPropertyDescriptors", 1, (self, args) => {
    const o = toObject(args.at(0));
    const result = E.newObject();
    for (const key of o.ownKeys()) {
      const d = descriptorOf(o, key);
      if (d !== undefined) result.create(key, d);
    }
    return result;
  });
  const keysWhere = (v: JS, symbols: boolean): JS => {
    const o = toObject(v), summary = E.summaryOf(o);
    if (summary !== null) return E.newArray(summary.keys(!symbols, symbols));
    if (!symbols && E.hasOnlyNamedData(o)) return E.newArray(o.shape.table.keys.filter(k => typeof k === "string").map<JS | Empty>(k => k as Atom));
    return E.arrayOf(o.ownKeys().filter(k => k instanceof JSSymbol === symbols).map<JS>(E.keyToValue));
  };
  method(c, "getOwnPropertyNames", 1, (self, args) => keysWhere(args.at(0), false));
  method(c, "getOwnPropertySymbols", 1, (self, args) => {
    const o = args.at(0);
    return o instanceof E.JSArray || o instanceof E.TypedArray ? E.arrayOf(o.keysInShape().filter(k => k instanceof JSSymbol).map<JS>(E.keyToValue)) : keysWhere(o, true);
  });
  method(c, "getPrototypeOf", 1, (self, args) => {
    const o = toObject(args.at(0));
    return (o.flags & E.O.Exotic) === 0 && !E.isGenerator(o) ? o.shape.proto : o.getProto();
  });
  method(c, "groupBy", 2, (self, args) => {
    const groups = new E.PlainObject(E.rootShape(null), 4);
    groupBy("Object", args.at(0), args.at(1), (k, value) => {
      const key = toKey(k), group = groups.getOwn(key).value;
      if (group instanceof E.JSArray) group.elems.push(value);
      else groups.create(key, E.newArray([value]));
    });
    return groups;
  });
  method(c, "hasOwn", 2, (self, args) => {
    const o = toObject(args.at(0));
    const k = args.at(1);
    if (isGeneral()) return E.hasOwnProperty(o, k);
    return typeof k === "string" ? E.hasOwnNamed(o, k) : o.hasOwn(toKey(k));
  });
  method(c, "is", 2, (self, args) => E.sameValue(args.at(0), args.at(1)));
  method(c, "isExtensible", 1, (self, args) => {
    const o = args.at(0);
    return o instanceof JSObject && o.isExtensible();
  });
  method(c, "isFrozen", 1, (self, args) => hasLevel(args.at(0), P.Configurable | P.Writable));
  method(c, "isSealed", 1, (self, args) => hasLevel(args.at(0), P.Configurable));
  method(c, "keys", 1, (self, args) => keysOf(toObject(args.at(0))));
  method(c, "preventExtensions", 1, (self, args) => restrict("preventExtensions", args.at(0), o => o.preventExtensions()));
  method(c, "seal", 1, (self, args) => restrict("seal", args.at(0), o => E.freeze(o, false)));
  method(c, "setPrototypeOf", 2, (self, args) => {
    const o = args.at(0) ?? E.throwType("Cannot set prototype of undefined or null");
    const proto = protoOrNull("Prototype value can only be an object or null", args.at(1));
    if (o instanceof JSObject && !o.setProto(proto)) E.protoNotSet(o);
    return o;
  });
  method(c, "values", 1, (self, args) => enumerable(input("values", args.at(0)), (key, value) => value));
}

export function installObject(): void {
  const proto = realm.objectProto;
  const c = E.constructor("Object", 1, proto, (self, args, newTarget) => {
    if (newTarget !== undefined && newTarget !== realm.objectConstructor) return new E.PlainObject(E.shapeFor(newTarget, r => r.objectShape), 4);
    return args.at(0) == null ? E.newObject() : toObject(args.at(0));
  });
  E.global("Object", c);
  realm.objectConstructor = c;
  installStatics(c);
  method(proto, "hasOwnProperty", 1, (self, args) => {
    const k = args.at(0);
    if (isGeneral()) return E.hasOwnProperty(self, k);
    if (typeof k === "string") return E.hasOwnNamed(toObject(self), k);
    const key = toKey(k);
    return toObject(self).hasOwn(key);
  });
  method(proto, "isPrototypeOf", 1, (self, args) => {
    const v = args.at(0);
    if (!(v instanceof JSObject)) return false;
    const o = toObject(self);
    for (let p = v.getProto(); p !== null; p = p.getProto()) if (p === o) return true;
    return false;
  });
  method(proto, "propertyIsEnumerable", 1, (self, args) => {
    const key = toKey(args.at(0));
    return isEnumerable(toObject(self), key);
  });
  method(proto, "toLocaleString", 0, self => E.invoke0(self, "toString"));
  method(proto, "toString", 0, self => objectToString(self));
  method(proto, "valueOf", 0, self => toObject(self));
  realm.objectValue.add(proto, "valueOf");
  realm.objectText.add(proto, "toString");
  E.accessor(
    proto,
    "__proto__",
    self => toObject(self).getProto(),
    (self, args) => {
      if (self == null) E.throwType("Object.prototype.__proto__ called on null or undefined");
      const to = args.at(0);
      if ((to instanceof JSObject || to === null) && self instanceof JSObject && !self.setProto(to)) E.protoNotSet(self);
      return undefined;
    },
  );
  legacyAccessors(proto, "Getter", Has.Get);
  legacyAccessors(proto, "Setter", Has.Set);
}
