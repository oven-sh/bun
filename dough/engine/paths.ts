"use dough";
import { JSFunction } from "./index.ts";
import { EMPTY, fixed, identityHash, isSameWord } from "dough";
import { Cache, dependOnProtos, getCached, getMissed, Gist, isCacheable, isCallable, Loose, observing, P, realm, Settled, sizeOfTable, Steady, TDZ } from "./index.ts";
import { hashOfName, JSObject, NOBODY, O } from "./index.ts";
import { Closure, isMadeAnew, isProbablyOneOfMany } from "./index.ts";
import type { JS, Key } from "./index.ts";

// Properties that seem to stay as they are, of objects that seem to be always the same.

class Path implements Value {
  constructor(
    /** Empty while it does not hold. */
    readonly holder: JS | Empty,
    /** `TDZ` if it has been given up. */
    readonly value: JS | Empty,
  ) {}
}

const MOST_CHANGES = 4;
const FEWEST_PROPERTIES = 3;
export const paths = fixed<Path>(sizeOfTable(Settled.Literal + 5), new Path(EMPTY, EMPTY));

export function leavePath(place: u32): void {
  paths[place] = new Path(EMPTY, paths[place].value);
}

export function forgetPaths(): void {
  for (let i = 0; i < paths.length; i++) if (paths[i].value !== EMPTY && paths[i].value !== TDZ) paths[i] = new Path(EMPTY, EMPTY);
}

export function getOnPath(v: JS, c: Cache, place: u32): JS {
  "use inline";
  if (isSameWord(v, paths[place].holder)) {
    const value = paths[place].value;
    if (value !== EMPTY) return value;
  }
  return getOffPath(v, c.gists, c.place, place);
}

function getOffPath(v: JS, gists: Fixed<Gist>, i: u32, place: u32): JS {
  "use noinline";
  if (paths[place].value !== TDZ) return follow(v, gists[i].cache, place);
  if (v instanceof Loose && v.ownShape === gists[i].shape) {
    const slot = gists[i].slot;
    if (slot < v.slots.length) return v.slots[slot];
  }
  return getMissed(v, gists, i);
}

/** Others lose nothing if it gets a shape of its own. */
function standsAlone(o: Loose, value: JS): boolean {
  const shape = o.ownShape;
  if (shape.isDict || shape.layout !== 0 || shape.stage !== 0) return shape.isDict && shape.layout === 0;
  return isCallable(o) || ((shape.proto === null || shape.proto === realm.objectProto) && (shape.count >= FEWEST_PROPERTIES || isCallable(value)) && !isProbablyOneOfMany(o));
}

/** From now on `c` hears of it if the property changes. Negative if that cannot be. */
export function steadySlot(v: JS, c: Cache): i32 {
  if (v instanceof JSFunction && v.ownShape.count > 0) v.materialize();
  if (!(v instanceof Loose) || !isCacheable(v, c.key)) return -1;
  const slot = v.ownShape.find(c.key);
  if (slot < 0) return -1;
  const flags = v.ownShape.flagsAt(slot);
  if ((flags & P.Accessor) !== 0 || ((flags & P.Watched) === 0 && !standsAlone(v, v.slots[slot]))) return -1;
  v.watch(slot);
  v.flags |= O.Promised;
  dependOnProtos(c);
  return slot;
}

/** The names of properties that have been given another value. */
export const restless = new Set<Key>();

export function noteReplaced(o: JSObject, key: Key): void {
  const slot = o.shape.find(key);
  if (slot < 0 || o.slot(slot) === undefined) return;
  restless.add(key);
  o.shape.hasChanged = true;
}

const steady = fixed<Steady | null>(4096, null);

/** They keep an object alive. */
const holding: Steady[] = [];

/** Who meets the object again has it `settle`. */
export function unsettle(c: Steady): void {
  [c.steady, c.holder, c.value] = [null, NOBODY, undefined];
}

export function unsettleAll(): void {
  for (const c of holding) unsettle(c);
  holding.length = 0;
}

export function forgetSteady(): void {
  unsettleAll();
  for (let i = 0; i < steady.length; i++) if (steady[i] !== null) steady[i] = null;
}

/** Whether `c` holds again. */
export function settle(c: Steady, o: Loose): boolean {
  const shape = o.ownShape;
  const slot = shape.find(c.key);
  if (slot < 0 || (shape.hasChanged && (!shape.isDict || restless.has(c.key))) || !isCacheable(o, c.key)) return false;
  const flags = shape.flagsAt(slot);
  if ((flags & P.Accessor) !== 0 || ((flags & P.Watched) === 0 && !standsAlone(o, o.slots[slot]))) return false;
  if ((flags & P.Watched) === 0) o.watchAll();
  o.flags |= O.Promised;
  dependOnProtos(c);
  if (c.steady === null) holding.push(c);
  [c.steady, c.holder, c.value] = [o, o, o.slots[slot]];
  return true;
}

/** For woven code. */
export function steadyCache(v: JS, key: Key): Steady | null {
  if (!(v instanceof Loose) || typeof key === "number" || observing.countsDetours) return null;
  const slot = v.ownShape.find(key), value = slot < 0 ? undefined : v.slots[slot];
  if (value instanceof Closure && isMadeAnew(value)) return null;
  const at = (identityHash(v) ^ hashOfName(key)) & 4095;
  const known = steady[at], c = known !== null && known.steady === v && known.key === key ? known : new Steady(key);
  return c.holder === v || settle(c, v) ? (steady[at] = c) : null;
}

function follow(v: JS, c: Cache, place: u32): JS {
  "use noinline";
  const value = getCached(v, c);
  if (observing.countsDetours) return value;
  const slot = steadySlot(v, c);
  if (slot < 0 || (paths[place].value !== EMPTY && !isSameWord(paths[place].value, value))) c.changes++;
  if (c.changes >= MOST_CHANGES) {
    paths[place] = new Path(EMPTY, TDZ);
  } else if (slot >= 0) {
    c.path = place;
    paths[place] = new Path(v, (v as Loose).slots[slot]);
  }
  return value;
}
