"use dough";
import { EMPTY, fixed, weak } from "dough";
import { Accessor, Args, Cache, Closure, consult, dependOnProtos, display, getCached, Gist, hashOfName, holderOf, isCacheable, isCallable } from "./index.ts";
import { isHiddenIn, isNumericKey, isPlainChain, keyEpochs, KINDS_OF_KEYS, LegacyAccessor, Loose, mayBeVirtual, NO_SHAPE, NOWHERE, observing, P, Shape, vm } from "./index.ts";
import { call1, JSSymbol, Knows, LAST_SERIAL, MoreLoads, MoreStores, setCached, spell, successorOf, writableIn } from "./index.ts";
import type { JS } from "./index.ts";

// What general copies have found where one shape is not all that they meet.

class Met implements Value {
  constructor(
    /** Of the shape, or 0 */
    readonly serial: u32,
    /** Empty if the object has it. */
    readonly value: JS | Empty,
    /** Of the name, and `GETS` or `SETS` more if `value` does that. */
    readonly number: u32,
    /** The slot, or the epoch of the name. */
    readonly more: u32,
  ) {}
}

class Put implements Value {
  constructor(
    readonly serial: u32,
    readonly number: u32,
    readonly slot: u32,
    readonly epoch: u32,
    /** The object gets the shape in `afters`. */
    readonly adds: boolean,
  ) {}
}

class Clock implements Value {
  ticks: u32 = 0;
}

const SIZE = 8192;
const GETS = 0x40000000;
const SETS = 0x20000000;
const MOST_NAMES = 1 << 19;
const MOST_CHANGES = 4;
// Zeros, which take no memory until they are written over
const crowd = fixed<Met>(SIZE, new Met(0, EMPTY, 0, 0));
const puts = fixed<Put>(SIZE, new Put(0, 0, 0, 0, false));
const afters = weak<Shape>(SIZE);
const numbers = new Map<string, u32>();
const clock = new Clock();

let isUsed = false;

export function forgetCrowd(): void {
  if (!isUsed) return;
  isUsed = false;
  for (let i = 0; i < SIZE; i++) {
    if (crowd[i].serial !== 0) crowd[i] = new Met(0, EMPTY, 0, 0);
    if (puts[i].serial !== 0) puts[i] = new Put(0, 0, 0, 0, false);
  }
}

/** It is too large for a slot, and ends with the kind of the name. */
function numberOf(name: Atom): u32 {
  let number = numbers.get(name);
  if (number !== undefined || numbers.size === MOST_NAMES) return number ?? NOWHERE;
  number = (0x80000000 + numbers.size * KINDS_OF_KEYS + (hashOfName(name) & (KINDS_OF_KEYS - 1))) >>> 0;
  numbers.set(name, number);
  return number;
}

function serialOf(shape: Shape): u32 {
  return shape.serial === LAST_SERIAL ? 0 : shape.serial;
}

function placeOf(shape: Shape, number: u32): Int<0, 8191> {
  "use inline";
  return (shape.hash + number) & 8191;
}

export function getMissed(v: JS, gists: Fixed<Gist>, i: u32): JS {
  "use noinline";
  if (!(v instanceof Loose)) return getCached(v, gists[i].cache);
  const number = gists[i].added;
  const at = placeOf(v.ownShape, number);
  if (crowd[at].serial !== v.ownShape.serial) return meet(v, gists[i].cache);
  const value = crowd[at].value;
  if (crowd[at].number === number) {
    if (value !== EMPTY && crowd[at].more !== keyEpochs[number & (KINDS_OF_KEYS - 1)]) return meet(v, gists[i].cache);
    if (((clock.ticks = (clock.ticks + 1) >>> 0) & 127) === 0) bringUp(gists[i].cache, at, v.ownShape);
    return value !== EMPTY ? value : v.slots[crowd[at].more];
  }
  if (crowd[at].number === (number | GETS) >>> 0 && value instanceof Closure && crowd[at].more === keyEpochs[number & (KINDS_OF_KEYS - 1)]) {
    spell(value.code);
    return value.code.call(value, v, new Args(vm.top, 0), undefined, null);
  }
  return meet(v, gists[i].cache);
}

function bringUp(c: Cache, at: Int<0, 8191>, shape: Shape): void {
  "use noinline";
  const met = crowd[at];
  if (met.value === EMPTY) {
    c.findsIn(shape, met.more);
  } else {
    if (c.isCrowded && (typeof met.value === "string" || met.value instanceof JSSymbol)) return;
    dependOnProtos(c);
    c.other = NO_SHAPE;
    c.known = shape;
    c.value = met.value;
  }
  display(c, met.value === EMPTY);
}

function enter(shape: Shape, number: u32, value: JS, gets: u32): JS {
  isUsed = true;
  crowd[placeOf(shape, number)] = new Met(serialOf(shape), value, (number | gets) >>> 0, keyEpochs[number & (KINDS_OF_KEYS - 1)]);
  return value;
}

function enterOwn(shape: Shape, number: u32, slot: u32): u32 {
  isUsed = true;
  crowd[placeOf(shape, number)] = new Met(serialOf(shape), EMPTY, number, slot);
  return slot;
}

/** From the second time on. */
function hasNumber(c: Cache): boolean {
  if (c.number !== NOWHERE) return true;
  if (typeof c.key !== "string" || observing.countsDetours || (c.own === NO_SHAPE && c.known === NO_SHAPE && c.other === NO_SHAPE)) return false;
  c.number = numberOf(c.key);
  c.show();
  return c.number !== NOWHERE;
}

function meet(o: Loose, c: Cache): JS {
  "use noinline";
  if (!hasNumber(c)) return getCached(o, c);
  const shape = o.ownShape, more = c.more;
  if (c.own === shape) return o.slots[enterOwn(shape, c.number, c.slot)];
  if (c.known === shape) return enter(shape, c.number, c.value, 0);
  if (more instanceof MoreLoads) {
    const i = more.find(shape);
    if (i >= 0 && more.hasOwn(i)) return o.slots[enterOwn(shape, c.number, more.whats[i] >> 3)];
    if (i >= 0 && more.whats[i] === Knows.Value) return enter(shape, c.number, more.found[i], 0);
  }
  if (c.changes < MOST_CHANGES) learn(o, c, c.key as Atom);
  return getCached(o, c);
}

function learn(o: Loose, c: Cache, key: Atom): void {
  if (!isCacheable(o, key)) return void c.changes++;
  const holder = holderOf(o, key);
  const slot = holder?.shape.find(key) ?? -1;
  const isAccessor = holder !== null && (holder.shape.flagsAt(slot) & P.Accessor) !== 0;
  if (holder === o && !isAccessor) return void enterOwn(o.ownShape, c.number, slot);
  if (holder === o || isNumericKey(key) || mayBeVirtual(o, key) || isHiddenIn(holder, key)) return void c.changes++;
  if (holder === null) {
    if (!isPlainChain(o)) return void c.changes++;
    consult(o, null, key);
    return void enter(o.ownShape, c.number, undefined, 0);
  }
  const found = holder.slot(slot);
  const value = !isAccessor ? found : found instanceof LegacyAccessor ? undefined : (found as Accessor).getter;
  if (isAccessor && !(value instanceof Closure)) return void c.changes++;
  if (!isAccessor && !isCallable(value) && (holder.shape.flagsAt(slot) & P.Watched) === 0) c.changes++;
  holder.watch(slot);
  consult(o, holder, key);
  enter(o.ownShape, c.number, value, isAccessor ? GETS : 0);
}

export function setMissed(v: JS, gists: Fixed<Gist>, i: u32, value: JS, strict: boolean): void {
  "use noinline";
  if (!(v instanceof Loose)) return setCached(v, gists[i].cache, value, strict);
  const number = gists[i].added >= 0x80000000 ? gists[i].added : gists[i].slot;
  const shape = v.ownShape, at = placeOf(shape, number), slot = puts[at].slot;
  if (puts[at].serial !== shape.serial || puts[at].number !== number || slot >= v.slots.length) return put(v, gists[i].cache, value, strict);
  if (puts[at].adds) {
    const after = afters[at];
    if (after == null || puts[at].epoch !== keyEpochs[number & (KINDS_OF_KEYS - 1)]) return put(v, gists[i].cache, value, strict);
    v.ownShape = after;
  }
  v.slots[slot] = value;
  if (((clock.ticks = (clock.ticks + 1) >>> 0) & 127) === 0) bringUpStore(gists[i].cache, shape, v.ownShape, slot);
}

function bringUpStore(c: Cache, shape: Shape, after: Shape, slot: u32): void {
  "use noinline";
  if (after === shape) {
    c.findsIn(shape, slot);
  } else {
    dependOnProtos(c);
    c.addsTo(shape, after, slot);
  }
  display(c, after === shape);
}

function enterStore(shape: Shape, after: Shape, number: u32, slot: u32): void {
  isUsed = true;
  const at = placeOf(shape, number);
  puts[at] = new Put(serialOf(shape), number, slot, keyEpochs[number & (KINDS_OF_KEYS - 1)], after !== shape);
  if (after !== shape) afters[at] = after;
}

function put(o: Loose, c: Cache, value: JS, strict: boolean): void {
  "use noinline";
  if (!hasNumber(c)) return setCached(o, c, value, strict);
  const shape = o.ownShape, number = c.number, met = crowd[placeOf(shape, (number + SIZE / 2) >>> 0)];
  if (met.serial === shape.serial && met.number === (number | SETS) >>> 0 && met.more === keyEpochs[number & (KINDS_OF_KEYS - 1)]) return void call1(met.value as JS, o, value);
  const more = c.more;
  if (c.own === shape) enterStore(shape, shape, number, c.slot);
  else if (c.other === shape) enterStore(shape, c.after, number, c.otherSlot);
  else if (c.known === shape && c.other === NO_SHAPE) learnSetter(o, c);
  else if (more instanceof MoreStores) {
    const i = more.find(shape);
    if (i >= 0 && (more.whats[i] & 7) === Knows.Setter) learnSetter(o, c);
    else if (i >= 0) enterStore(shape, more.hasOwn(i) ? shape : more.then[i], number, more.whats[i] >> 3);
  }
  setCached(o, c, value, strict);
  if (!c.isFull) return;
  const after = successorOf(shape, c.key as Atom), slot = writableIn(shape, c.key as Atom);
  if (slot !== NOWHERE) enterStore(shape, shape, number, slot);
  else if (after !== NO_SHAPE) enterStore(shape, after, number, shape.count);
}

function learnSetter(o: Loose, c: Cache): void {
  const holder = holderOf(o, c.key);
  if (holder === null) return;
  const slot = holder.shape.find(c.key), accessor = holder.slot(slot);
  if (accessor instanceof LegacyAccessor || !(accessor instanceof Accessor) || !(accessor.setter instanceof Closure)) return;
  holder.watch(slot);
  isUsed = true;
  crowd[placeOf(o.ownShape, (c.number + SIZE / 2) >>> 0)] = new Met(serialOf(o.ownShape), accessor.setter, (c.number | SETS) >>> 0, keyEpochs[c.number & (KINDS_OF_KEYS - 1)]);
}
