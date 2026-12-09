"use dough";
// Properties, whatever their attributes say
import { EMPTY } from "dough";
import { ProxyObject } from "../../engine/builtins/proxy.ts";
import { ContextGlobal } from "../../engine/host/contexts.ts";
import * as E from "../../engine/index.ts";
import { JSArray, JSObject, O, P, Prop } from "../../engine/index.ts";
import type { JS, Key } from "../../engine/index.ts";

/** Only the object itself can change what scripts see. */
export function isOpaque(o: JSObject, key: Key): boolean {
  return o instanceof ContextGlobal ? o.sandbox.hasOwn(key) : o instanceof ProxyObject;
}

/** It has the property, and not where `putDirect` stores. */
export function answersFor(o: JSObject, key: Key): boolean {
  if (E.indexOfKey(key) >= 0) return o instanceof E.TypedArray || o instanceof E.StringObject;
  return (o instanceof E.RegExpObject && key === "lastIndex") || ((o.flags & O.Exotic) === 0 && o.shape.find(key) < 0);
}

function store(o: JSObject, key: Key, value: JS, flags: u8): void {
  if (typeof key === "number") E.spellOut(o);
  const slot = o.shape.find(key);
  if (slot < 0) return o.append(key, value, flags);
  o.setFlags(slot, o.shape.flagsAt(slot) & ~P.Watched);
  E.noteOverwritten(o, slot);
  o.setSlot(slot, value);
  E.noteProperty(o, slot);
  o.setFlags(slot, flags & ~P.Watched);
}

export function putDirect(to: JSObject, key: Key, value: JS, flags: u8): void {
  const o = to instanceof ContextGlobal ? to.builtins : to;
  if (o instanceof E.UnknownNames) return o.ownKeys(), store(o, key, value, flags & ~P.Writable);
  if (E.indexOfKey(key) >= 0 || (o.flags & (O.Exotic | O.Guarded)) !== 0) return void o.define(key, E.descOf(new Prop(value, flags)));
  if (o instanceof E.JSFunction) o.materialize();
  if (o.getOwn(key).value === EMPTY || !answersFor(o, key)) store(o, key, value, flags);
}

export function putOwn(o: JSObject, key: Key, p: Prop, isOpaque: boolean): void {
  const flags = p.flags & (P.All | P.Accessor);
  if (isOpaque) o.defineOrThrow(key, E.descOf(new Prop(p.value, flags)));
  else putDirect(o, key, p.value as JS, flags);
}

/** Where the length can be huge, only of the elements that exist */
export function eachIndex(o: JSObject, length: int, visit: (i: int) => void): void {
  if (o instanceof JSArray && !o.sparse) for (let i = 0; i < length; i++) visit(i);
  else for (const key of o.ownKeys()) if (E.indexOfKey(key) >= 0 && E.indexOfKey(key) < length) visit(E.indexOfKey(key));
}

/** The first error is thrown when all have been visited. */
export function eachDespiteErrors<T>(all: T[], visit: (it: T) => void): void {
  const errors: JS[] = [];
  for (const it of all) {
    E.attempt(
      () => visit(it),
      thrown => void errors.push(thrown),
    );
  }
  if (errors.length > 0) throw errors[0];
}
