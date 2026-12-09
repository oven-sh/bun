"use dough";
import { EMPTY, fieldInOrder, finalOf, fixed, leaveStage, stageOf } from "dough";
import { Born, Cache, Column, Fitted, fitByAncestry, fitByFinal, isGivenUp, JSObject, knownStages, Loose, lost, mayBeBeside, countBurden, countLoss, noteHeld, noteLoss, noteMisfit, noteUnknown, noteMissed, noteProperty, O, observing, P, PlainObject, Shape, watching } from "./index.ts";
import { besideDeclared, dataAbove, dataAmongMany, findData, NO_COLUMN, NO_SHAPE, shapeAfter, slotOfDeclared, successorIn, Under } from "./index.ts";
import type { JS, Key, Name } from "./index.ts";

// The compiler writes these four when it has made the classes. What they do until then tells it what they may do.

function newFitted(final: int): Fitted {
  "use replaceable";
  return new Fitted();
}

function writeFitted(o: Fitted, field: int, value: JS): boolean {
  "use replaceable";
  const spill = o.spill;
  if (spill !== null) (o.spill = spill).slots[field] = value;
  return spill !== null;
}

function advanceFitted(o: Fitted, stage: int, value: JS): boolean {
  "use replaceable";
  const spill = o.spill;
  if (spill !== null) (o.spill = spill).slots[stage] = value;
  return spill !== null;
}

export const MOST_FILLED = 8;

/** With so many of its first fields, up to that. Null if one of the values does not fit, or there is no such stage. */
function filledFitted(final: int, count: int, laid: Window<JS>): Fitted | null {
  "use replaceable";
  const made = newFitted(final);
  return advanceFitted(made, count, laid.get(0)) ? made : null;
}

export function fittedWith(final: u16, count: int, laid: Window<JS>): Fitted | null {
  "use inline";
  const made = filledFitted(final, count, laid);
  if (made !== null) made.flags = O.Extensible;
  return made;
}

/** For an instruction whose last operand says `Born.Fits`. */
export function fittedIfPossible(root: Shape, operand: u16, room: u32): JSObject {
  "use noinline";
  const final = operand === Born.Fits ? fitByAncestry(root) : fitByFinal(root, operand - Born.Fits);
  const made = final !== 0 && !isGivenUp(final) ? newFitted(final) : new PlainObject(root, room);
  if (made instanceof Loose) made.born = Born.Somewhere;
  made.flags = O.Extensible;
  return made;
}

export function hasLeftStage(v: JS): boolean {
  return v instanceof Fitted && stageOf(v) === 0;
}

export function shapeOfFitted(object: JSObject): Shape {
  "use open";
  const o = object as Fitted;
  const spill = o.spill;
  return spill === null ? knownStages[stageOf(o)]! : spill.ownShape;
}

export function shapeAtOnce(object: JSObject): Shape {
  "use inline";
  if (object instanceof Loose) return object.ownShape;
  const spill = (object as Fitted).spill;
  return spill === null ? knownStages[stageOf(object)]! : spill.ownShape;
}

/** Which of the fields that are set has the slot, or -1. */
function placeOf(o: Fitted, spill: Loose, i: int): int {
  if (i < spill.born) return i;
  const shape = spill.ownShape;
  if (shape.rare.placedFor !== stageOf(o) || i >= shape.rare.places.length) {
    if (stageOf(o) === 0 || knownStages[stageOf(o)]!.count === spill.born) return -1;
    findPlaces(shape, stageOf(o) & 0xffff);
  }
  return shape.rare.places[i] - 1;
}

function findPlaces(shape: Shape, stage: u16): void {
  "use noinline";
  const own = knownStages[stage]!;
  const places = (shape.more().places = fixed<u16>(shape.count, 0));
  for (let i = 0; i < shape.count; i++) places[i] = (own.find(shape.table.keys[i] as Key) + 1) & 0xffff;
  shape.more().placedFor = stage;
}

const columns = new Map<Key, Column>();

/** What `o` has under the key of the cache. Unknown: it takes the long way. */
export function fieldFor(o: Fitted, c: Cache): u32 {
  "use inline";
  const known = c.column.at(stageOf(o));
  return known !== Under.Unknown ? known : findField(o, c);
}

/** How far other code has gone out of its way because of copies */
export let friction: u32 = 0;
/** The same, of a kind that may pass as plaits come */
export let earlyFriction: u32 = 0;
/** How often it has met nothing fitted */
export let inVain: u32 = 0;

export function noteFriction(much: u32 = 2): void {
  "use inline";
  friction = (friction + much) >>> 0;
}

/** The same, for who may get a plait. */
export function fieldMet(o: Fitted, c: Cache): u32 {
  "use inline";
  earlyFriction = (earlyFriction + 2) >>> 0;
  if (c.stage === 0) c.stage = stageOf(o);
  else if (c.stage !== stageOf(o)) c.otherStage = stageOf(o);
  return fieldFor(o, c);
}

/** Of what has no such field */
export function shapeMet(o: Fitted, c: Cache): Shape {
  "use inline";
  if (o.spill !== null && (stageOf(o) !== 0 || c.beside === 0)) c.beside = stageOf(o) + 1;
  return shapeOfFitted(o);
}

function findField(o: Fitted, c: Cache): u32 {
  "use noinline";
  if ((o.flags & O.Declared) !== 0) return Under.Unknown;
  if (stageOf(o) === 0) return Under.NoField;
  if (c.column === NO_COLUMN) {
    if (!columns.has(c.key)) columns.set(c.key, new Column());
    c.column = columns.get(c.key)!;
  }
  const own = knownStages[stageOf(o)]!;
  const at = own.find(c.key);
  const flags = at < 0 ? 0 : own.flagsAt(at);
  const what = at < 0 ? Under.NoField : (flags & P.Accessor) !== 0 ? Under.Accessor : Under.Field + at + ((flags & P.Writable) !== 0 ? own.rare.fields[at] * 1024 : 0);
  c.column.note(stageOf(o), what);
  return what;
}

export function valueOfField(o: Fitted, what: u32): JS {
  "use inline";
  return fieldInOrder(o, (what & 1023) - Under.Field);
}

/** As `findData`. */
export function dataOfFitted(o: Fitted, c: Cache): JS | Empty {
  "use inline";
  const what = c.column.at(stageOf(o));
  return what >= Under.Field ? valueOfField(o, what) : what === Under.NoField ? dataAbove(o, c) : dataBesideFields(o, c);
}

/** `start`: see `dataAmongMany`. */
export function dataOfOther(start: Loose, v: JS, c: Cache): JS | Empty {
  "use inline";
  inVain = (inVain + 1) >>> 0;
  return dataAmongMany(start, v, c.key as Name, c.hash);
}

function dataBesideFields(o: Fitted, c: Cache): JS | Empty {
  "use noinline";
  noteFriction();
  const what = fieldFor(o, c);
  return what >= Under.Field ? valueOfField(o, what) : what === Under.NoField ? findData(o, c.key as Name) : EMPTY;
}

/** False if it has done nothing. */
export function storedInFitted(o: Fitted, first: Cache, value: JS, defines: boolean): boolean {
  earlyFriction = (earlyFriction + 1) >>> 0;
  const what = fieldFor(o, first);
  if (what !== Under.NoField) return what >= 1024 && !defines && wroteField(o, what, value);
  const after = first.isCrowded ? successorIn(shapeOfFitted(o), first) : shapeAfter(first, shapeOfFitted(o));
  return after !== NO_SHAPE && advancedTo(o, after, value);
}

/** False if it has done nothing. */
export function wroteField(o: Fitted, what: u32, value: JS): boolean {
  "use inline";
  return writeFitted(o, what >>> 10, value);
}

export function besideFields(o: Fitted, key: Key): JS | Empty {
  "use noinline";
  "use repeatable";
  const spill = o.spill!;
  const i = spill.ownShape.find(key);
  return i >= 0 && placeOf(o, spill, i) < 0 ? spill.slots[i] : EMPTY;
}

function slotOfBoth(o: Fitted, spill: Loose, i: int): JS {
  "use noinline";
  const at = placeOf(o, spill, i);
  if (at >= 0) return fieldInOrder(o, at);
  if (((detours = (detours + 1) >>> 0) & 255) === 0) noteDetour(o, spill.ownShape.table.keys[i] as Key);
  return spill.slots[i];
}

let detours: u32 = 0;

function noteDetour(o: Fitted, key: Key): void {
  "use cold";
  if (knownStages[finalOf(o)]!.find(key) >= 0) countBurden(finalOf(o), 1);
}

export function slotOfFitted(object: JSObject, i: int): JS {
  "use open";
  const o = object as Fitted;
  if ((o.flags & O.Declared) !== 0) return slotOfDeclared(o, i);
  const spill = o.spill;
  return spill === null ? fieldInOrder(o, i) : slotOfBoth(o, spill, i);
}

export function setSlotOfFitted(object: JSObject, i: int, value: JS): void {
  "use noinline";
  const o = object as Fitted;
  if ((o.flags & O.Declared) !== 0) return void (spillOf(o).slots[i] = value);
  const spill = o.spill;
  const at = spill === null ? i : placeOf(o, spill, i);
  if (at < 0) return void (spill!.slots[i] = value);
  const own = knownStages[stageOf(o)]!;
  if (writeFitted(o, own.rare.fields[at], value)) return;
  if (watching.isOn) noteHeld(own, at, value);
  countLoss(finalOf(o), value);
  if (observing.countsDetours) noteMisfit(own.table.keys[at] as Key, value);
  spillOf(o).slots[i] = value;
}

const MOST_BESIDE = 100;

/** Where a new property has to go. Null: it has become a field. */
export function roomInFitted(object: JSObject, key: Key, value: JS, flags: u8): Loose | null {
  "use noinline";
  const o = object as Fitted;
  if (stageOf(o) === 0) return o.spill!;
  const own = knownStages[stageOf(o)]!;
  const next = own.with(key, flags);
  if (next.stage !== 0 && advanceFitted(o, next.stage, value)) {
    if (o.spill !== null) hasAdvanced(o);
    noteProperty(o, o.shape.count - 1);
    return null;
  }
  if ((watching.takesNotes || (watching.isOn && next.stage !== 0)) && (o.flags & O.Declared) === 0) noteMissed(knownStages[finalOf(o)]!, next, value);
  if (next.stage !== 0) countLoss(finalOf(o), value);
  if (o.flags !== O.Extensible || (flags & P.Accessor) !== 0 || o.shape.count - own.count >= MOST_BESIDE || !(next.more().isBeside ??= mayBeBeside(own, key))) {
    if (observing.countsDetours) noteMisfit(key, value);
    return spillOf(o);
  }
  return o.spill ?? startSpill(o, own);
}

function startSpill(o: Fitted, own: Shape): Loose {
  const spill = new PlainObject(own, own.count + 4);
  spill.born = own.count & 0xffff;
  return (o.spill = spill);
}

/** It has properties beside its fields, and one more field. */
function hasAdvanced(o: Fitted): void {
  const own = knownStages[stageOf(o)]!;
  const spill = o.spill!;
  if (spill.ownShape.count >= spill.slots.length) spill.grow();
  spill.reshape(spill.ownShape.with(own.table.keys[own.count - 1] as Key, own.flagsAt(own.count - 1)));
}

/** `next` follows the shape that it has. */
export function advancedTo(o: JSObject, next: Shape, value: JS): boolean {
  if (!(o instanceof Fitted) || observing.isClose) return false;
  return next.stage !== 0 && o.spill === null ? advanceFitted(o, next.stage, value) : grownTo(o, next, value);
}

export function advancedFrom(o: JS, from: u16, to: u16, value: JS): boolean {
  "use noinline";
  return o instanceof Fitted && stageOf(o) === from && o.spill === null && advanceFitted(o, to, value);
}

/** False if that remains to be seen. */
function isKnownHow(next: Shape, stage: u16): boolean {
  "use noinline";
  const its = knownStages[stage]!.with(next.table.keys[next.count - 1] as Key, next.flagsAt(next.count - 1));
  if (its.stage === 0 && its.rare.isBeside !== true) return false;
  next.more().comesFrom = stage;
  next.more().goesTo = its.stage;
  return true;
}

function grownTo(o: Fitted, next: Shape, value: JS): boolean {
  const stage = stageOf(o) & 0xffff;
  if (o.flags !== O.Extensible || (stage !== 0 && next.rare.comesFrom !== stage && !isKnownHow(next, stage))) return false;
  const advances = stage !== 0 && next.rare.goesTo !== 0;
  if (advances ? !advanceFitted(o, next.rare.goesTo, value) : stage !== 0 && (watching.isOn || next.count > MOST_BESIDE)) return false;
  const spill = o.spill ?? startSpill(o, knownStages[stage]!);
  if (next.count > spill.slots.length) spill.growInto(next);
  if (!advances) spill.slots[next.count - 1] = value;
  spill.ownShape = next;
  return true;
}

function spillOf(o: Fitted): Loose {
  if (stageOf(o) === 0) return o.spill!;
  if ((o.flags & O.Declared) !== 0) {
    const beside = besideDeclared(o);
    leaveStage(o);
    return beside;
  }
  const shape = o.shape;
  const stage = stageOf(o);
  knownStages[stage]!.leave();
  const spill = new PlainObject(shape, shape.count + 2);
  for (let i = 0; i < shape.count; i++) spill.slots[i] = slotOfFitted(o, i);
  o.spill = spill;
  leaveStage(o);
  noteLoss(o, finalOf(o), stage & 0xffff);
  return spill;
}

export function unfit(object: JSObject): Loose {
  "use noinline";
  const o = object as Fitted;
  if (stageOf(o) !== 0 && watching.isOn && (o.flags & O.Declared) === 0) lost.add(knownStages[finalOf(o)]!);
  if (stageOf(o) !== 0 && observing.countsDetours) noteUnknown("fields, which it has left", o.shape);
  return spillOf(o);
}
