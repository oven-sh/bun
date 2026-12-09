"use dough";
import { EMPTY, finalOf, fixed, originOfClass, takesAdditions } from "dough";
import { Accessor, Cache, call0, call1, Desc, describe, Fitted, Has, JSObject, JSSymbol, keyToValue, knownNatives, knownStages, Loose, NativeFunction } from "./index.ts";
import { applyDesc, Collection, definedBeside, Facet, JSArray, mouldOf, O, P, PlainObject, Prop, decline, rootShape, Shape, throwType } from "./index.ts";
import type { JS, Key } from "./index.ts";

// The instances of the classes of Dough modules. The shape has their fields as read-only, so that all that writes comes here.

/** Empty if it takes more than a load. */
export type FieldReader = (o: JSObject, field: u32) => JS | Empty;
export type FieldWriter = (o: JSObject, field: u32, value: JS) => void;

/** It stands for a data property. */
export class Wide extends Accessor {}

export class Declared {
  constructor(
    readonly read: FieldReader,
    readonly write: FieldWriter,
    readonly wide: Fixed<Wide | null>,
    /** Native code goes by what an instance does not have. */
    readonly isClosed: boolean,
  ) {}
}

export const FIRST_DECLARED = 12288;
export const OF_GUEST = 0x7fff0000;
/** From here on `knownNatives` has doors, by the number of their class. */
export const DOORS = 8000;
/** What has been loaded, without the extension. */
export const guests: string[] = [];
const all = fixed<Declared | null>(takesAdditions() ? 4096 : 0, null);

function classOf(o: Fitted): Declared {
  "use inline";
  return all[finalOf(o) - FIRST_DECLARED]!;
}

export function isOfGuest(v: JS): boolean {
  return v instanceof Fitted && (v.flags & O.Declared) !== 0;
}

export function originOfValue(v: JS): u32 {
  return v instanceof Fitted && (v.flags & O.Declared) !== 0 ? OF_GUEST + finalOf(v) : originOfClass(v);
}

/** The last stage of the instances that have this shape, or 0. */
export function declaredBy(shape: Shape): int {
  let first = shape;
  for (let up = first.parent; up !== null; up = first.parent) first = up;
  return first.stage >= FIRST_DECLARED ? first.stage : 0;
}

export function enterDoor(f: NativeFunction): NativeFunction {
  const place = DOORS + f.serial - OF_GUEST;
  if (place >= DOORS && place < knownNatives.length) knownNatives[place] ??= f;
  return f;
}

/** A shape that nothing else gets. */
function shapeWith(proto: JSObject, keys: Key[], wide: Fixed<Wide | null>): Shape {
  let shape = rootShape(proto);
  for (let i = 0; i < keys.length; i++) shape = shape.with(keys[i], P.Declared | P.Enumerable | (wide[i] === null ? 0 : P.Accessor));
  return shape.without(0);
}

export function declare(nth: Int<0, 4095>, proto: JSObject, keys: Key[], c: Declared): void {
  const shape = shapeWith(proto, keys, c.wide);
  shape.stage = FIRST_DECLARED + nth;
  knownStages[FIRST_DECLARED + nth] = shape;
  all[nth] = c;
}

export function slotOfDeclared(o: Fitted, i: int): JS {
  "use noinline";
  const c = classOf(o);
  if (i >= c.wide.length) return o.spill!.slots[i];
  const value = c.read(o, i);
  return value === EMPTY ? c.wide[i] : value;
}

/** Where a field has its place, it has what stands for the field. After these come the properties that have been added. */
export function besideDeclared(o: Fitted): Loose {
  return (o.spill ??= new PlainObject(o.shape, o.shape.count + 2));
}

export function storedInField(c: Cache, o: Fitted, value: JS): boolean {
  const shape = o.shape;
  if (c.own !== shape) {
    const slot = shape.find(c.key);
    if (slot < 0 || (shape.flagsAt(slot) & P.Declared) === 0) return false;
    if (!shape.isDict) c.findsIn(shape, slot);
    classOf(o).write(o, slot, value);
    return true;
  }
  if (c.slot >= classOf(o).wide.length) return false;
  classOf(o).write(o, c.slot, value);
  return true;
}

export function staysAsDeclared(what: string, o: JSObject | null = null): never {
  decline("Cannot change " + what + ": a Dough module counts on it", o);
}

/** Of a face that is frozen */
export function isStiff(v: JS): boolean {
  return v instanceof Facet && v.setter === undefined;
}

/** What the property would be if the module ran as TypeScript. */
export function asReported(o: JSObject, slot: int): Prop {
  const value = o.slot(slot);
  if (value instanceof Wide) return new Prop(call0(value.getter, o), isStiff(value) ? P.Enumerable : P.All);
  const flags = o.shape.flagsAt(slot) & ~P.Declared;
  return new Prop(value, flags | P.Configurable | ((flags & P.Accessor) === 0 ? P.Writable : 0));
}

export function defineDeclared(o: JSObject, slot: int, desc: Desc): boolean {
  if (definedBeside(o, slot, desc)) return true;
  const value = o.slot(slot);
  if (isStiff(value)) return applyDesc(asReported(o, slot), desc).value !== EMPTY;
  const isField = value instanceof Wide || ((o.flags & O.Declared) !== 0 && o instanceof Fitted);
  if (!isField || desc.isAccessor() || (desc.has & ~desc.flags & P.All) !== 0) staysAsDeclared(describe(keyToValue(o.shape.table.keys[slot] as Key)), o);
  if ((desc.has & Has.Value) === 0) return true;
  if (o instanceof Fitted && (o.flags & O.Declared) !== 0) classOf(o).write(o, slot, desc.value);
  else call1((value as Wide).setter, o, desc.value);
  return true;
}

/** For who does nothing with it but look. What has one owner is copied then. */
export function seen(o: JSObject, key: Key): JS {
  const slot = (o.flags & O.Declared) === 0 ? -1 : o.shape.find(key);
  const value = slot < 0 ? undefined : o.slot(slot);
  return value instanceof Wide ? call1(value.getter, o, true) : o.getProp(key);
}

export function changesMeaning(key: Key): boolean {
  return key instanceof JSSymbol ? !key.isPrivate && key.description?.startsWith("Symbol.") === true : key === "then" || key === "toString" || key === "valueOf";
}

export function mustBeHarmless(o: JSObject, key: Key): void {
  const isClosed = mouldOf(o)?.isClosed ?? (!(o instanceof Fitted) || (o.flags & O.Pinned) !== 0 || classOf(o).isClosed);
  if (isClosed || changesMeaning(key) || ((o instanceof JSArray || o instanceof Collection) && o.shape.proto?.hasOwn(key) === true)) staysAsDeclared("what it has", o);
  for (let at = o.shape.proto; at !== null; at = at.shape.proto) {
    const slot = (at.flags & O.Declared) === 0 ? -1 : at.shape.find(key);
    if (slot >= 0 && (at.shape.flagsAt(slot) & P.Declared) !== 0) staysAsDeclared(describe(keyToValue(key)), o);
  }
}
