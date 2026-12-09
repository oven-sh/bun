"use dough";
// The order in which a host lists the keys of its built-in objects.
import { textPlus } from "dough";
import { Closure, conventions, JSObject, JSSymbol, keyOfString, NativeFunction, P, realm, RealmGlobal, symToStringTag } from "./index.ts";
import type { JS, Key } from "./index.ts";

let lines: Map<string, string> | null = null;

function ownData(o: JSObject, key: Key): JS {
  const slot = o.shape.find(key);
  return slot >= 0 && (o.shape.flagsAt(slot) & P.Accessor) === 0 ? o.slot(slot) : undefined;
}

function isBuiltIn(f: JS): boolean {
  return f instanceof NativeFunction || (f instanceof Closure && f.code.source.isNative);
}

function titleOf(o: JSObject): JS {
  const c = ownData(o, "constructor");
  if (c instanceof JSObject && isBuiltIn(c) && ownData(c, "prototype") === o) {
    const name = ownData(c, "name");
    return typeof name === "string" ? textPlus(name.slice(0, 64), ".prototype") : undefined;
  }
  if (isBuiltIn(o)) return ownData(o, "name");
  if (!o.shape.isDict) return undefined;
  if (o instanceof RealmGlobal) return "globalThis";
  if (o === realm.iteratorProto || o === realm.asyncIteratorProto) return o === realm.iteratorProto ? "Iterator.prototype" : "AsyncIterator.prototype";
  const tag = ownData(o, symToStringTag);
  return typeof tag === "string" ? textPlus("@", tag.slice(0, 64)) : undefined;
}

/** Each line has a title and the keys. Those that are symbols begin with `@`. */
function read(): Map<string, string> {
  const all = new Map<string, string>();
  for (const line of conventions.orders.split("\n")) all.set(line.slice(0, line.indexOf(" ")), line.slice(line.indexOf(" ") + 1));
  return all;
}

function orderFor(o: JSObject): string | undefined {
  const title = titleOf(o);
  if (typeof title !== "string") return undefined;
  const all = (lines ??= read()), namesake = all.get(textPlus(title.slice(0, 64), "2"));
  return namesake !== undefined && o.shape.find(keyOfString(namesake.slice(0, namesake.indexOf(" ")))) >= 0 ? namesake : all.get(title);
}

export function hasUsualOrder(o: JSObject): boolean {
  return conventions.orders !== "" && orderFor(o) !== undefined;
}

/** Those that have been added follow. */
export function inUsualOrder(o: JSObject, keys: Own<Key[]>): Key[] {
  const order = conventions.orders === "" ? undefined : orderFor(o);
  if (order === undefined) return keys;
  const places = new Map<string, int>();
  for (const name of order.split(" ")) places.set(name, places.size);
  const placeOf = (key: Key): int => {
    if (typeof key === "number") return -1;
    return key instanceof JSSymbol ? places.size + 1 + (places.get(textPlus("@", (key.description ?? "").slice(0, 64))) ?? places.size) : (places.get(key) ?? places.size);
  };
  keys.sort((a, b) => placeOf(a) - placeOf(b));
  return keys;
}
