"use dough";
import { atom, EMPTY, fieldAt, fixed, hashIfKnown, identityHash, isAtom, isInside, isProfiled, isSameWord, isUneventful, planFor, rarely, stageOf, weak } from "dough";
import { hashIfFew, ifNarrowOnce, isSameText, knownPartIfFew, Narrow } from "dough";
import { bitOf, callGetter, callSetter, consult, mayBeVirtual, hashOfName, keyEpochs, KINDS_OF_KEYS, LAST_SERIAL } from "./index.ts";
import { Closure, holderOf, shapeAtOnce } from "./index.ts";
import { ArgumentsObject, fieldByPlan, Fitted, GlobalObject, isHiddenIn, isKeptBack, shielding, NO_CACHE, Namespace, storedByPlan } from "./index.ts";
import { epochs, isCacheable, isNumericKey, isOrdinary, isPlainChain, isVirtualKey, JSObject, JSSymbol, keyOfString, Loose, PlainObject, Roomy } from "./index.ts";
import { advancedTo, Cache, elementAsProperty, isLiteral, JSArray, named, NO_SHAPE, NOBODY, noteImprovised, noteUnusual, NOWHERE, O, observing, P, partOfAccessor, protoOfPrimitive, setV, Shape, stopAt, toKey, toObject, nameOfNegative } from "./index.ts";
import { arrayIndexOf, elementNamed, haveNoElements, NO_SERIES, putInSeries, seriesOf, TypedArray } from "./index.ts";
import type { JS, Key } from "./index.ts";

// Where properties have been found whose names are computed, or that are looked for in objects of many shapes.

export type Name = string | JSSymbol;

const enum Found {
  Writable,
  Own,
  /** What follows holds until a prototype changes. */
  Inherited,
  Absent,
  Unknown,
  Accessor,
  OwnAccessor,
}

class Recent implements Value {
  constructor(
    /** Of the shape, or 0. It takes the place as well to tell which: look only where `name` leads. */
    readonly serial: u32,
    /** The place in `keyEpochs` */
    readonly kind: Int<0, 1023>,
    readonly name: JS | Empty,
    /** The last string with that text that is not the atom. */
    readonly other: JS | Empty,
    /** Eight times the slot, and what has been found. */
    readonly what: u32,
    readonly epoch: u32,
  ) {}
}

const SIZE = 4096;
const recent = fixed<Recent>(SIZE, new Recent(0, 0, EMPTY, EMPTY, 0, 0));
/** The shape leads to it. */
const holders = weak<Loose>(SIZE);
/** What adding it leads to. */
const successors = weak<Shape>(SIZE);

/** By their hash: names that have been asked for with another string that has their text */
const twins = fixed<string>(1024, "");
/** And one such string for each */
const others = fixed<string>(1024, "");
let hasTwins = false;

export function noteTwin(name: string): void {
  twins[hashIfKnown(name) & 1023] = others[hashIfKnown(name) & 1023] = name;
  hasTwins = true;
}

/** The atom, if it is among them. Else `s`. */
export function twinBy(s: string, hash: u32): string {
  "use inline";
  const known = twins[hash & 1023];
  return isSameWord(others[hash & 1023], s) || ((hashIfKnown(known) & 0x7fffffff) === hash && isSameText(s, known)) ? known : s;
}

export function twinOf(s: string): string {
  "use inline";
  return twinBy(s, hashIfFew(s));
}

/** Null if it takes longer */
export function nameInText(s: string, from: int, to: int): string | null {
  "use inline";
  const among = (units: Narrow, at: int): string | null => {
    "use inline";
    return knownPartIfFew(units, at + from, at + to, hash => twins[hash & 1023]);
  };
  return from < 0 ? null : ifNarrowOnce<string | null>(s, among, () => null);
}

function noteOther(name: string, other: string): void {
  if (!isSameWord(twins[hashIfKnown(name) & 1023], name)) noteTwin(name);
  others[hashIfKnown(name) & 1023] = other;
}

/** `like`: what has been seen in that place, if anything */
export function mayHaveTwin(like: JS | Empty): boolean {
  return hasTwins && (typeof like !== "string" || like === "?" || !isAtom(like) || isSameWord(twins[hashIfKnown(like) & 1023], like));
}

/** What `for in` has come up with last, and where objects of that shape have its value. */
class Enumerated implements Value {
  shape: Shape = NO_SHAPE;
  name: JS = undefined;
  slot: u32 = 0;
}
export const enumerated = new Enumerated();

export function isEnumerated(o: JS, k: JS): o is Loose {
  "use inline";
  return isSameWord(k, enumerated.name) && o instanceof Loose && o.ownShape === enumerated.shape;
}

/** At first an entry is likely to cost three pages, which is much for what may be asked once. */
let toPassOver: int = 32;

export function passOverAtFirst(): void {
  toPassOver = 32;
}

export function forgetRecent(): void {
  enumerated.shape = NO_SHAPE;
  for (let i = 0; i < SIZE; i++) if (recent[i].name !== EMPTY) recent[i] = new Recent(0, 0, EMPTY, EMPTY, 0, 0);
  for (let i = 0; i < 1024; i++) if (former[i].name !== EMPTY) former[i] = new Recent(0, 0, EMPTY, EMPTY, 0, 0);
  for (let i = 0; i < 4096; i++) if (heirs[i].name !== EMPTY) heirs[i] = new Heir(0, 0, EMPTY);
  for (let i = 0; hasTwins && i < 1024; i++) twins[i] = others[i] = "";
}

/** So that a copy has nothing to write there */
export function leaveBlank(): void {
  forgetRecent();
  passOverAtFirst();
  for (let i = 0; i < SIZE; i++) holders[i] = successors[i] = callees[i] = undefined;
  for (let i = 0; i < 1024; i++) formerHolders[i] = undefined;
}

function placeOf(shape: Shape, name: Name): Int<0, 4095> {
  "use inline";
  return (shape.hash ^ hashOfName(name)) & 4095;
}

function isKnownAs(at: Int<0, 4095>, name: Name): boolean {
  "use inline";
  return isSameWord(recent[at].name, name) || isSameWord(recent[at].other, name);
}

/** It misses a string that is new to it. */
function glance(at: Int<0, 4095>, shape: Shape, name: Name): u32 {
  "use inline";
  return recent[at].serial === shape.serial && isKnownAs(at, name) ? recent[at].what : Found.Unknown;
}

function recall(at: Int<0, 4095>, shape: Shape, name: Name): u32 {
  "use inline";
  const known = recent[at];
  if (known.serial !== shape.serial || known.name !== name || placeOf(shape, known.name as Name) !== at) return Found.Unknown;
  if (isKnownAs(at, name) || ((hashOfName(name) ^ hashOfName(known.name as Name)) & 0x7fffffff) !== 0) return known.what;
  recent[at] = new Recent(known.serial, known.kind, known.name, name, known.what, known.epoch);
  noteOther(known.name as string, name as string);
  return known.what;
}

function isOwn(what: u32): boolean {
  "use inline";
  return (what & 6) === 0;
}

function isCurrent(at: Int<0, 4095>): boolean {
  "use inline";
  return recent[at].epoch === keyEpochs[recent[at].kind];
}

function holds(at: Int<0, 4095>, what: u32, found: Found): boolean {
  "use inline";
  return (what & 7) === found && isCurrent(at);
}

function keyOf(name: Name): Key {
  return typeof name === "string" ? keyOfString(name) : name;
}

function enter(shape: Shape, key: Name, what: u32, holder: Loose, other: Name = key): u32 {
  "use inline";
  const at = placeOf(shape, key);
  if ((what & 7) === Found.Writable) shape.permit(what >>> 3);
  if (toPassOver > 0 && holder === NOBODY) return toPassOver--, what;
  const kind = hashOfName(key) & (KINDS_OF_KEYS - 1);
  if (recent[at].serial !== 0 && (recent[at].serial !== shape.serial || !isSameWord(recent[at].name, key))) giveWay(at);
  recent[at] = new Recent(shape.serial === LAST_SERIAL ? 0 : shape.serial, kind, key, ((hashOfName(other) ^ hashOfName(key)) & 0x7fffffff) === 0 ? other : key, what, keyEpochs[kind]);
  holders[at] = holder;
  successors[at] = NO_SHAPE;
  return what;
}

function giveWay(at: Int<0, 4095>): void {
  former[at & 1023] = recent[at];
  formerHolders[at & 1023] = holders[at] ?? NOBODY;
}

function ownIn(shape: Shape, slot: u32): u32 {
  "use inline";
  const flags = shape.flagsAt(slot);
  return slot * 8 + ((flags & P.Accessor) !== 0 ? Found.OwnAccessor : (flags & (P.Writable | P.Watched)) === P.Writable ? Found.Writable : Found.Own);
}

/** Returns what it has found. */
function note(o: JSObject, key: Key): u32 {
  const shape = o.shape;
  if (typeof key === "number" || shape === NO_SHAPE || !isReadable(o, key)) return Found.Unknown;
  let slot = shape.find(key);
  if (slot >= 0) return o instanceof ArgumentsObject ? Found.Unknown : enter(shape, key, ownIn(shape, slot), NOBODY);
  if (mayBeVirtual(o, key) || isNumericKey(key)) return Found.Unknown;
  let holder = shape.proto;
  for (; holder !== null; holder = holder.shape.proto) {
    if ((holder.flags & O.Exotic) !== 0) return Found.Unknown;
    if ((slot = holder.shape.find(key)) >= 0) break;
  }
  if (isHiddenIn(holder, key)) return Found.Unknown;
  consult(o, holder, key);
  if (holder === null || slot < 0) return enter(shape, key, Found.Absent, NOBODY);
  const isAccessor = (holder.shape.flagsAt(slot) & P.Accessor) !== 0;
  return isAccessor && o.storesByItself() ? Found.Unknown : enter(shape, key, slot * 8 + (isAccessor ? Found.Accessor : Found.Inherited), holder.storage());
}

const ODD = O.Exotic | O.Virtual | O.Lazy | O.Guarded;

function isMap(o: JSObject): o is PlainObject {
  "use inline";
  return o instanceof PlainObject && o.ownShape.isDict && (o.flags & ODD) === 0;
}

/** One more than the slot, if it has the usual attributes and is found at once. Else 0. */
export function placeOfName(o: Roomy, name: string): u32 {
  "use inline";
  if (!(o instanceof PlainObject) || !o.ownShape.isDict || (o.flags & ODD) !== 0) return rarely(), 0;
  return ifUsual(o.ownShape, o.ownShape.table.placeOfName(name, hashIfKnown(name) & 0x7fffffff));
}

export function placeOfEqualName(o: Roomy, name: string): u32 {
  return isMap(o) ? ifUsual(o.ownShape, (o.ownShape.findText(name) + 1) >>> 0) : 0;
}

export function placeOfText(o: Roomy, name: string): u32 {
  "use inline";
  return isAtom(name) ? placeOfName(o, name) : placeOfEqualName(o, name);
}

/** Its names are too many to be remembered. */
export function isLargeMap(o: JS): boolean {
  return o instanceof PlainObject && isMap(o) && o.ownShape.count >= 128;
}

export function placeOfNumber(o: Roomy, i: i32): u32 {
  "use inline";
  if (!(o instanceof PlainObject) || !o.ownShape.isDict || (o.flags & ODD) !== 0 || i < 0) return rarely(), 0;
  return ifUsual(o.ownShape, o.ownShape.table.placeOfIndex(i));
}

function ifUsual(shape: Shape, at: u32): u32 {
  "use inline";
  return isInside(at - 1, shape.table.flags.length) && shape.table.flags[at - 1] === P.All ? at : (rarely(), 0);
}

/** What it lacks is often added next, and large ones would push everything else out. */
function inMap(o: PlainObject, key: Key): u32 {
  const shape = o.ownShape;
  const slot = shape.find(key);
  if (slot < 0) return Found.Absent;
  return typeof key === "number" || shape.count > 512 ? ownIn(shape, slot) : enter(shape, key, ownIn(shape, slot), NOBODY);
}

/** The same without making an atom of it. Unknown if it is no such object, or if the name may be an index. */
function textInMap(o: JSObject, name: Name): u32 {
  "use inline";
  if (typeof name !== "string" || !isMap(o) || name.length === 0 || name.charCodeAt(0) <= 57) return Found.Unknown;
  const shape = o.ownShape, slot = shape.findText(name);
  if (slot < 0) return Found.Absent;
  if (shape.count > 512) return ownIn(shape, slot);
  const key = shape.table.keys[slot] as Atom;
  if (!isAtom(name)) noteOther(key, name);
  return enter(shape, key, ownIn(shape, slot), NOBODY, name);
}

function inheritsNo(o: JSObject, name: string): boolean {
  for (let at = o.shape.proto; at !== null; at = at.shape.proto) if ((at.flags & (O.Exotic | O.Virtual | O.Lazy)) !== 0 || at.shape.findText(name) >= 0) return false;
  return true;
}

/** It has nothing of its own under that name, as the hash shows. */
function lacks(o: JSObject, name: Name): boolean {
  "use inline";
  const hash = hashOfName(name);
  if (hash === 0 || !isMap(o)) return false;
  const { table, hasIndices } = o.ownShape;
  return (table.names & bitOf(hash)) === 0 || (typeof name === "string" && !hasIndices && table.hasNoneWith(hash & 0x7fffffff));
}

function hasNever(o: JSObject, name: Name): boolean {
  "use inline";
  const shape = o.shape, hash = hashOfName(name), above = shape.proto;
  if (!lacks(o, name)) return false;
  return above === null || (above.shape.proto === null && (above.flags & (O.Exotic | O.Virtual | O.Lazy)) === 0 && (above.shape.table.names & bitOf(hash)) === 0);
}

function isReadable(o: JSObject, key: Key): boolean {
  return isCacheable(o, key) || ((o.flags & O.Exotic) === 0 && !isVirtualKey(key));
}

/** Another may have taken its place in the table, which is no reason to leave a copy. */
function glanceAgain(o: JSObject, name: Name): u32 {
  "use noinline";
  "use repeatable";
  if (o instanceof GlobalObject) return Found.Unknown;
  if (isMap(o)) inMap(o, keyOf(name));
  else note(o, keyOf(name));
  const at = placeOf(o.shape, name), what = recall(at, o.shape, name);
  return isOwn(what) || isCurrent(at) ? what : Found.Unknown;
}

export function getNamed(o: JSObject, name: Name): JS {
  "use inline";
  const field = isProfiled() ? fieldByPlan(o, planFor(name, false, NO_CACHE)) : 0;
  if (field !== 0) return fieldAt(o, field);
  const shape = o.shape;
  const at = placeOf(shape, name);
  const what = glance(at, shape, name);
  if (isOwn(what)) return o.slot(what >>> 3);
  const again = isUneventful() ? glanceAgain(o, name) : Found.Unknown;
  if (isOwn(again)) return o.slot(again >>> 3);
  noteUnusual();
  if (holds(at, what, Found.Absent) || (!isProfiled() && hasNever(o, name))) return undefined;
  return findNamed(o, name, at, what);
}

/** If `o` has one of its own under that name. */
export function ownAccessor(o: JSObject, name: Key): JS {
  "use inline";
  if (typeof name === "number") return undefined;
  const shape = o.shape;
  const what = glance(placeOf(shape, name), shape, name);
  return (what & 7) === Found.OwnAccessor ? o.slot(what >>> 3) : what === Found.Unknown ? findAccessor(o, name) : undefined;
}

/** Undefined unless it is at hand */
export function getterByName(o: Loose, name: string): JS {
  "use inline";
  const what = glance(placeOf(o.ownShape, name), o.ownShape, name);
  return (what & 7) !== Found.OwnAccessor ? (rarely(), undefined) : partOfAccessor(o.slots[what >>> 3], false);
}

function findAccessor(o: JSObject, name: Key): JS {
  "use noinline";
  "use repeatable";
  const what = note(o, name);
  return (what & 7) === Found.OwnAccessor ? o.slot(what >>> 3) : undefined;
}

/** `name` is an atom. */
export function getInCrowd(o: JSObject, name: Name): JS {
  "use noinline";
  const shape = o.shape;
  const at = placeOf(shape, name);
  const what = glance(at, shape, name);
  if (isOwn(what)) return o.slot(what >>> 3);
  if (holds(at, what, Found.Inherited)) return holders[at]!.slots[what >>> 3];
  if (holds(at, what, Found.Absent)) return undefined;
  return getOtherwise(o, name, at, what, false);
}

/** For a cache that `isCrowded`. */
export function getAmongMany(o: Loose, c: Cache): JS {
  "use inline";
  const at = (o.ownShape.hash ^ c.hash) & 4095;
  const known = recent[at];
  if (known.serial === o.ownShape.serial && isSameWord(known.name, c.value)) {
    if (isOwn(known.what)) return o.slots[known.what >>> 3];
    if (known.epoch === keyEpochs[c.hash & (KINDS_OF_KEYS - 1)]) {
      if ((known.what & 7) === Found.Inherited) return holders[at]!.slots[known.what >>> 3];
      if (known.what === Found.Absent) return undefined;
    }
  }
  stopAt(c);
  return getInCrowd(o, c.key as Name);
}

/** The same, if it is data that takes no effect to find. `start`: `v`, its prototype if it is primitive, or a stranger. */
export function dataAmongMany(start: Loose, v: JS, name: JS, hash: u16): JS | Empty {
  "use inline";
  const at = (start.ownShape.hash ^ hash) & 4095;
  const known = recent[at];
  if (known.serial !== start.ownShape.serial || !isSameWord(known.name, name)) return findData(v, name as Name);
  if (isOwn(known.what)) return start.slots[known.what >>> 3];
  rarely();
  if (known.epoch !== keyEpochs[hash & (KINDS_OF_KEYS - 1)]) return findData(v, name as Name);
  return (known.what & 7) === Found.Inherited ? holders[at]!.slots[known.what >>> 3] : known.what === Found.Absent ? undefined : EMPTY;
}

/** Of what has no field for it */
export function dataAbove(o: Fitted, c: Cache): JS | Empty {
  "use inline";
  const shape = shapeAtOnce(o), at = (shape.hash ^ c.hash) & 4095, known = recent[at];
  if (known.serial !== shape.serial || !isSameWord(known.name, c.key as Name) || known.epoch !== keyEpochs[c.hash & (KINDS_OF_KEYS - 1)]) return findData(o, c.key as Name);
  return (known.what & 7) === Found.Inherited ? holders[at]!.slots[known.what >>> 3] : known.what === Found.Absent ? undefined : findData(o, c.key as Name);
}

class Heir implements Value {
  constructor(
    readonly serial: u32,
    readonly epoch: u32,
    readonly name: JS | Empty,
  ) {}
}

/** Where the part of the table begins */
export const enum Inherits {
  Method = 0,
  Getter = 2048,
  Setter = 3072,
}

const heirs = fixed<Heir>(4096, new Heir(0, 0, EMPTY));
const callees = weak<Closure>(4096);

/** The size of the part, less one */
export const maskFor = (what: Inherits): u16 => (what === Inherits.Method ? 2047 : 1023);

/** The script that it inherits, if that is at hand. `hash`: that of the name, within the part. */
export function calleeAmongMany(shape: Shape, name: JS, hash: u16, mask: u16): Closure | null | undefined {
  "use inline";
  const at = ((shape.hash & mask) ^ hash) & 4095;
  if (heirs[at].serial !== shape.serial || !isSameWord(heirs[at].name, name)) return undefined;
  return heirs[at].epoch === keyEpochs[hash & (KINDS_OF_KEYS - 1)] ? callees[at] : undefined;
}

/** It may give a prototype another shape. */
export function findCallee(o: JSObject, name: Name, hash: u16, mask: u16): Closure | undefined {
  "use noinline";
  const shape = o.shape, at = placeOf(shape, name), isMethod = hash < Inherits.Getter;
  const what = recent[at].serial === shape.serial && isSameWord(recent[at].name, name) && isCurrent(at) ? recent[at].what : note(o, name as Key);
  if (what === Found.Unknown || (what & 7) !== (isMethod ? Found.Inherited : Found.Accessor)) return undefined;
  const [holder, slot] = [holders[at]!, what >>> 3];
  const f = isMethod ? holder.slots[slot] : partOfAccessor(holder.slots[slot], hash >= Inherits.Setter);
  if (!(f instanceof Closure)) return undefined;
  if ((holder.ownShape.flagsAt(slot) & P.Watched) === 0) holderOf(shape.proto, name as Key)?.watch(slot);
  if ((holder.ownShape.flagsAt(slot) & P.Watched) === 0 || shape.serial === LAST_SERIAL) return f;
  heirs[((shape.hash & mask) ^ hash) & 4095] = new Heir(shape.serial, keyEpochs[hash & (KINDS_OF_KEYS - 1)], name);
  return (callees[((shape.hash & mask) ^ hash) & 4095] = f);
}

/** What has lost its place, so that two do not take turns in it for ever. */
const former = fixed<Recent>(1024, new Recent(0, 0, EMPTY, EMPTY, 0, 0));
const formerHolders = weak<Loose>(1024);

function dataIn(o: JSObject, what: u32, holder: Loose): JS | Empty {
  "use inline";
  return isOwn(what) ? o.slot(what >>> 3) : (what & 7) === Found.Inherited ? holder.slots[what >>> 3] : what === Found.Absent ? undefined : EMPTY;
}

export function findData(v: JS, name: Name): JS | Empty {
  "use noinline";
  const o = v instanceof JSObject ? v : protoOfPrimitive(v);
  if (o === null) return EMPTY;
  const [shape, epoch] = [o.shape, keyEpochs[hashOfName(name) & (KINDS_OF_KEYS - 1)]];
  const at = placeOf(shape, name);
  const holdsStill = (it: Recent): boolean => it.serial === shape.serial && isSameWord(it.name, name) && (isOwn(it.what) || it.epoch === epoch);
  if (holdsStill(former[at & 1023])) return dataIn(o, former[at & 1023].what, formerHolders[at & 1023] ?? NOBODY);
  if (holdsStill(recent[at])) return dataIn(o, recent[at].what, holders[at] ?? NOBODY);
  return dataIn(o, note(o, name as Key), holders[at] ?? NOBODY);
}

export function dataByName(o: Roomy, name: string): JS | Empty {
  "use inline";
  const at = placeOf(o.ownShape, name);
  const what = glance(at, o.ownShape, name);
  if (isOwn(what)) return o.slots[what >>> 3];
  rarely();
  if (holds(at, what, Found.Inherited)) return (holders[at] ?? NOBODY).slots[what >>> 3];
  return holds(at, what, Found.Absent) || hasNever(o, name) ? undefined : findDataByName(o, name, at);
}

function findDataByName(o: Roomy, name: string, first: Int<0, 4095>): JS | Empty {
  "use noinline";
  const own = textInMap(o, name);
  if (isOwn(own)) return o.slots[own >>> 3];
  if (own === Found.Absent && inheritsNo(o, name)) return undefined;
  const element = elementNamed(o, name);
  if (element !== EMPTY) return element;
  const at = placeAgain(o.ownShape, name, first);
  const what = recall(at, o.ownShape, name);
  if (isOwn(what) || (what !== Found.Unknown && isCurrent(at))) return dataIn(o, what, holders[at] ?? NOBODY);
  const key = keyOfString(name);
  if (typeof key === "number") return key <= 2147483647 ? dataIndexed(o, key | 0) : EMPTY;
  if (!isMap(o)) return findData(o, key);
  const inIt = inMap(o, key);
  return inIt !== Found.Absent ? dataIn(o, inIt, NOBODY) : o.ownShape.proto === null ? undefined : findData(o.ownShape.proto, key);
}

export function dataIndexed(o: Roomy, i: i32): JS | Empty {
  "use inline";
  const at = placeOfIndex(o, i >>> 0);
  if (at !== 0) return o.slots[at - 1];
  const own = inSeries(o, i);
  return own !== EMPTY ? own : findDataIndexed(o, i);
}

function findDataIndexed(o: Roomy, i: i32): JS | Empty {
  "use noinline";
  if (i < 0) return dataByName(o, nameOfNegative(i));
  if (!o.ownShape.hasIndices && lacksIndex(o, i)) return undefined;
  const own = o.ownShape.table.isAllDense ? EMPTY : elementAsProperty(o, i);
  return own === EMPTY && lacksIndex(o, i) ? undefined : own;
}

/** False if it has done nothing. */
export function storedAtOnce(o: Loose, name: Name, value: JS): boolean {
  "use inline";
  const shape = o.ownShape;
  const at = placeOf(shape, name);
  const what = glance(at, shape, name);
  if ((what & 7) === Found.Writable) o.slots[what >>> 3] = value;
  return (what & 7) === Found.Writable;
}

/** One more than the slot of data, or 0 */
export function placeAtHand(shape: Shape, name: string, writes: boolean): u32 {
  "use inline";
  const what = glance(placeOf(shape, name), shape, name);
  return (writes ? (what & 7) === Found.Writable : isOwn(what)) ? (what >>> 3) + 1 : 0;
}

export function placeIn(shape: Shape, name: string, writes: boolean): u32 {
  const key = keyOfString(name);
  if (typeof key === "number" || shape.isDict || shape.isSpecial || shape.isGrowing || shape.find(key) < 0) return 0;
  const what = enter(shape, key, ownIn(shape, shape.find(key)), NOBODY, name);
  return (writes ? (what & 7) === Found.Writable : isOwn(what)) ? (what >>> 3) + 1 : 0;
}

/** What a store to that name is known to lead to, if that adds it. */
export function successorBy(shape: Shape, name: string): Shape {
  "use inline";
  const at = placeOf(shape, name);
  if (recent[at].serial !== shape.serial) return rarely(), NO_SHAPE;
  if (!isCurrent(at)) return rarely(), NO_SHAPE;
  if (!isSameWord(recent[at].name, name) && (rarely(), !isSameWord(recent[at].other, name))) return NO_SHAPE;
  return successors[at] ?? (rarely(), NO_SHAPE);
}

export function isKnownToLack(shape: Shape, name: Name): boolean {
  "use inline";
  const at = placeOf(shape, name);
  return recent[at].serial === shape.serial && isSameWord(recent[at].name, name) && holds(at, recent[at].what, Found.Absent);
}

export function ownByName(o: Loose, name: string): JS | Empty {
  "use inline";
  const what = glance(placeOf(o.ownShape, name), o.ownShape, name);
  return isOwn(what) ? o.slots[what >>> 3] : EMPTY;
}

/** `NO_SHAPE` unless there is room */
export function usualNext(o: Loose, name: JS, hash: u16): Shape {
  "use inline";
  const shape = o.ownShape;
  if (!isSameWord(shape.usualName, name) || shape.usualEpoch !== keyEpochs[hash & (KINDS_OF_KEYS - 1)]) return rarely(), NO_SHAPE;
  return shape.count < o.slots.length ? shape.usualNext! : (rarely(), NO_SHAPE);
}

export function addedAsUsual(o: Loose, c: Cache, value: JS): boolean {
  "use inline";
  const next = usualNext(o, c.key as Name, c.hash);
  if (next === NO_SHAPE) return false;
  o.slots[o.ownShape.count] = value;
  o.ownShape = next;
  return true;
}

export function storedAmongMany(o: Loose, c: Cache, hash: u16, value: JS): boolean {
  "use inline";
  const known = recent[(o.ownShape.hash ^ hash) & 4095];
  if (known.serial !== o.ownShape.serial || !isSameWord(known.name, c.key) || (known.what & 7) !== Found.Writable) return false;
  o.slots[known.what >>> 3] = value;
  return true;
}

/** `how`: whether it is strict, or 2 if it defines */
export function putAmongMany(o: Loose, c: Cache, value: JS, how: u16): void {
  const before = o.ownShape;
  if (how === 2) initNamed(o, c.key as Name, value);
  else setAmongMany(o, c, value, how !== 0);
  if (o.ownShape === before || successorOf(before, c.key as Name) !== o.ownShape) return;
  [before.usualName, before.usualNext, before.usualEpoch] = [c.key as Name, o.ownShape, keyEpochs[c.hash & (KINDS_OF_KEYS - 1)]];
}

export function setAmongMany(o: Loose, c: Cache, value: JS, strict: boolean): void {
  "use inline";
  const shape = o.ownShape;
  const at = (shape.hash ^ c.hash) & 4095;
  const known = recent[at];
  if (known.serial === shape.serial && isSameWord(known.name, c.key)) {
    if ((known.what & 7) === Found.Writable) return void (o.slots[known.what >>> 3] = value);
    const next = successors[at] ?? NO_SHAPE;
    if (next !== NO_SHAPE && shape.count < o.slots.length && known.epoch === keyEpochs[c.hash & (KINDS_OF_KEYS - 1)]) {
      o.slots[shape.count] = value;
      o.ownShape = shape.usualNext = next;
      shape.usualName = c.key as Name;
      shape.usualEpoch = known.epoch;
      return;
    }
  }
  stopAt(c);
  setInCrowd(o, (named.key = c.key) as Name, value, strict);
}

/** For a crowded store */
export function successorIn(shape: Shape, c: Cache): Shape {
  const at = (shape.hash ^ c.hash) & 4095, known = recent[at];
  const holds = known.serial === shape.serial && isSameWord(known.name, c.value) && known.epoch === keyEpochs[c.hash & (KINDS_OF_KEYS - 1)];
  return holds && (known.what & 7) !== Found.Writable ? (successors[at] ?? NO_SHAPE) : NO_SHAPE;
}

function getOtherwise(o: JSObject, name: Name, at: Int<0, 4095>, what: u32, isComputed: boolean): JS {
  "use noinline";
  if ((what & 7) === Found.OwnAccessor) return callGetter(o.slot(what >>> 3), o);
  if (holds(at, what, Found.Accessor)) return callGetter(holders[at]!.slots[what >>> 3], o);
  if (o instanceof JSArray && name === "length") return o.shownLength;
  const key = keyOf(name);
  if ((o.flags & O.Lazy) !== 0 && isVirtualKey(key)) o.getOwn(key);
  if (isKeptBack(o, key)) return undefined;
  if (isComputed && isMap(o)) {
    const own = inMap(o, key);
    if (own === Found.Absent) return o.ownShape.proto?.get(key, o);
    return isOwn(own) ? o.slots[own >>> 3] : callGetter(o.slots[own >>> 3], o);
  }
  const found = note(o, key);
  if (isOwn(found)) return o.slot(found >>> 3);
  return found === Found.Absent ? undefined : o.get(key, o);
}

/** It may have been looked for in the wrong place. */
/** A string may have had no hash yet. */
function placeAgain(shape: Shape, name: Name, at: Int<0, 4095>): Int<0, 4095> {
  "use inline";
  return typeof name === "string" ? (shape.hash ^ identityHash(name)) & 4095 : at;
}

function findNamed(o: JSObject, name: Name, first: Int<0, 4095>, seen: u32): JS {
  "use noinline";
  if (holds(first, seen, Found.Inherited)) return holders[first]!.slots[seen >>> 3];
  if ((seen & 7) === Found.OwnAccessor) return callGetter(o.slot(seen >>> 3), o);
  if (hasNever(o, name)) return undefined;
  if (o instanceof Namespace) return o.get(keyOf(name), o);
  const own = textInMap(o, name);
  if (isOwn(own)) return o.slot(own >>> 3);
  if (own === Found.Absent && inheritsNo(o, name as string)) return undefined;
  const element = elementNamed(o, name);
  if (element !== EMPTY) return element;
  const at = placeAgain(o.shape, name, first);
  const what = recall(at, o.shape, name);
  if (isOwn(what)) return o.slot(what >>> 3);
  if (holds(at, what, Found.Absent)) return undefined;
  if (holds(at, what, Found.Inherited)) return holders[at]!.slots[what >>> 3];
  return getOtherwise(o, name, at, what, true);
}

export function hasNamed(o: JSObject, name: Name): boolean {
  "use inline";
  if (isProfiled() && fieldByPlan(o, planFor(name, false, NO_CACHE)) !== 0) return true;
  const shape = o.shape;
  const at = placeOf(shape, name);
  const what = glance(at, shape, name);
  if (isOwn(what)) return true;
  if (what !== Found.Unknown && isCurrent(at)) return (what & 7) !== Found.Absent;
  const again = isUneventful() ? glanceAgain(o, name) : Found.Unknown;
  if (again !== Found.Unknown) return (again & 7) !== Found.Absent;
  noteUnusual();
  return lookFor(o, name, at);
}

function lookFor(o: JSObject, name: Name, first: Int<0, 4095>): boolean {
  "use noinline";
  const own = textInMap(o, name);
  if (own !== Found.Unknown && (own !== Found.Absent || inheritsNo(o, name as string))) return own !== Found.Absent;
  if (elementNamed(o, name) !== EMPTY) return true;
  const at = placeAgain(o.shape, name, first);
  const what = recall(at, o.shape, name);
  if (isOwn(what) || (what & 7) === Found.OwnAccessor) return true;
  if (what !== Found.Unknown && isCurrent(at)) return (what & 7) !== Found.Absent;
  const key = keyOf(name);
  if (isKeptBack(o, key)) return false;
  if (isMap(o)) return inMap(o, key) !== Found.Absent || o.ownShape.proto?.has(key) === true;
  if (o instanceof GlobalObject && o.isMadeWhenAsked(key)) return o.has(key);
  const found = note(o, key);
  return found === Found.Unknown ? o.has(key) : found !== Found.Absent;
}

/** 1 or 0, or -1 if code may have a say. */
export function hasByName(o: Roomy, name: string): i32 {
  "use inline";
  const at = placeOf(o.ownShape, name);
  const what = glance(at, o.ownShape, name);
  if (isOwn(what)) return 1;
  rarely();
  if ((what & 7) === Found.OwnAccessor) return 1;
  if (what !== Found.Unknown && isCurrent(at)) return (what & 7) === Found.Absent ? 0 : 1;
  return hasNever(o, name) ? 0 : lookForQuietly(o, name, at);
}

function lookForQuietly(o: Roomy, name: string, first: Int<0, 4095>): i32 {
  "use noinline";
  return !isPlainChain(o) || (shielding.hides && isHiddenIn(holderOf(o, keyOf(name)), keyOf(name))) ? -1 : lookFor(o, name, first) ? 1 : 0;
}

/** 1 or 0, or -1 if it is not known. */
export function hasAmongMany(o: Loose, name: JS, hash: u16, isOwnOnly: boolean): i32 {
  "use inline";
  return saysOf(recent[(o.ownShape.hash ^ hash) & 4095], o.ownShape, name, hash, isOwnOnly);
}

const OWN = (1 << Found.Writable) | (1 << Found.Own) | (1 << Found.OwnAccessor);

function saysOf(known: Recent, shape: Shape, name: JS, hash: u32, isOwnOnly: boolean): i32 {
  "use inline";
  if (known.serial !== shape.serial || !isSameWord(known.name, name)) return -1;
  const kind = known.what & 7, unlessOwn = (0 - (kind >>> 1)) >> 31;
  if (((known.epoch ^ keyEpochs[hash & (KINDS_OF_KEYS - 1)]) & unlessOwn) !== 0) return -1;
  return ((isOwnOnly ? OWN : ~(1 << Found.Absent)) >>> kind) & 1;
}

/** 1 or 0, or -1 if code may have a say, or if it is refused. */
export function hasQuietly(v: JS, name: Name, isOwnOnly: boolean): i32 {
  if (v instanceof JSArray && name === "length") return 1;
  if (!(v instanceof JSObject) || ((v.flags & O.Exotic) !== 0 && !(v instanceof TypedArray)) || !(isOwnOnly || isPlainChain(v))) return -1;
  const at = placeOf(v.shape, name), before = saysOf(former[at & 1023], v.shape, name, hashOfName(name), isOwnOnly);
  if (before >= 0) return before;
  return (isOwnOnly ? lookForOwn(v, name, at) : lookFor(v, name, at)) ? 1 : 0;
}

export function hasOwnNamed(o: JSObject, name: Name): boolean {
  "use inline";
  if (isProfiled()) {
    const plan = planFor(name, false, NO_CACHE);
    if (fieldByPlan(o, plan) !== 0) return true;
    if (!plan.isOpen && o instanceof Fitted && o.spill === null && (o.flags & O.Declared) === 0) return false;
  }
  const shape = o.shape;
  if (isProfiled() && !isLiteral(name) && isSameWord(name, enumerated.name) && shape === enumerated.shape) return true;
  const at = placeOf(shape, name);
  const what = glance(at, shape, name);
  if (isOwn(what)) return true;
  if (holds(at, what, Found.Absent)) return false;
  const again = isUneventful() ? glanceAgain(o, name) : Found.Unknown;
  if (isOwn(again) || (again & 7) === Found.Absent) return isOwn(again);
  noteUnusual();
  return lookForOwn(o, name, at);
}

export function hasOwnByName(o: Roomy, name: string): boolean {
  "use inline";
  const at = placeOf(o.ownShape, name);
  const what = glance(at, o.ownShape, name);
  if (isOwn(what)) return true;
  rarely();
  return !holds(at, what, Found.Absent) && !lacks(o, name) && lookForOwn(o, name, at);
}

export function hasOwnProperty(v: JS, k: JS): boolean {
  "use noinline";
  if (isEnumerated(v, k)) return true;
  if (typeof k === "string" && v instanceof JSObject) return hasOwnNamed(v, k);
  const key = toKey(k);
  return toObject(v).hasOwn(key);
}

function lookForOwn(o: JSObject, name: Name, first: Int<0, 4095>): boolean {
  "use noinline";
  const own = textInMap(o, name);
  if (own !== Found.Unknown) return own !== Found.Absent;
  if (elementNamed(o, name) !== EMPTY) return true;
  const at = placeAgain(o.shape, name, first);
  const what = recall(at, o.shape, name);
  if (isOwn(what) || (what & 7) === Found.OwnAccessor) return true;
  if (what !== Found.Unknown && isCurrent(at)) return false;
  const key = keyOf(name);
  if (isMap(o)) return inMap(o, key) !== Found.Absent;
  const found = note(o, key);
  return found === Found.Unknown ? o.hasOwn(key) : isOwn(found) || (found & 7) === Found.OwnAccessor;
}

function added(o: JSObject, at: Int<0, 4095>, what: u32, value: JS): boolean {
  "use inline";
  const next = successors[at] ?? NO_SHAPE;
  if (what === Found.Unknown || next === NO_SHAPE || !isCurrent(at)) return false;
  if (!(o instanceof Loose)) return advancedTo(o, next, value);
  const slot = o.ownShape.count;
  if (slot >= o.slots.length) o.growInto(next);
  o.slots[slot] = value;
  o.ownShape = next;
  return true;
}

export function writableIn(shape: Shape, name: Name): u32 {
  const what = glance(placeOf(shape, name), shape, name);
  return (what & 7) === Found.Writable ? what >>> 3 : NOWHERE;
}

export function successorOf(shape: Shape, name: Name): Shape {
  const at = placeOf(shape, name);
  return glance(at, shape, name) !== Found.Unknown && isCurrent(at) ? (successors[at] ?? NO_SHAPE) : NO_SHAPE;
}

function noteAdded(o: JSObject, before: Shape, key: Key): void {
  if (typeof key === "number" || o.shape.above !== before || (o.flags & (O.IsProto | O.Guarded)) !== 0 || !isCacheable(o, key) || observing.isClose) return;
  const at = placeOf(before, key);
  const what = recall(at, before, key);
  const shadows = holds(at, what, Found.Inherited) && (holders[at]!.ownShape.flagsAt(what >>> 3) & P.Writable) !== 0;
  if (shadows || holds(at, what, Found.Absent)) successors[at] = o.shape;
}

export function setNamed(o: JSObject, name: Name, value: JS, strict: boolean): void {
  "use inline";
  if (isProfiled() && storedByPlan(o, planFor(name, true, NO_CACHE), value)) return;
  const shape = o.shape;
  const at = placeOf(shape, name);
  const what = glance(at, shape, name);
  if ((what & 7) === Found.Writable) return o.setSlot(what >>> 3, value);
  const again = isUneventful() ? glanceAgain(o, name) : Found.Unknown;
  if ((again & 7) === Found.Writable) return o.setSlot(again >>> 3, value);
  noteUnusual();
  storeNamed(o, name, value, strict, at, what);
}

function storeNamed(o: JSObject, name: Name, value: JS, strict: boolean, first: Int<0, 4095>, seen: u32): void {
  "use noinline";
  if (added(o, first, seen, value)) return;
  const own = textInMap(o, name);
  if ((own & 7) === Found.Writable) return o.setSlot(own >>> 3, value);
  if (own === Found.Absent && (o.flags & O.Extensible) !== 0 && inheritsNo(o, name as string)) return o.append(atom(name as string), value, P.All);
  const i = typeof name === "string" && o instanceof PlainObject ? arrayIndexOf(name) : -1;
  if (i >= 0 && i <= 2147483647) return setIndexed(o as PlainObject, i, value, strict);
  const before = o.shape;
  const at = placeAgain(before, name, first);
  const what = recall(at, before, name);
  if ((what & 7) === Found.Writable) return o.setSlot(what >>> 3, value);
  if (!added(o, at, what, value)) storeOtherwise(o, name, value, strict, at, what, true);
}

/** `name` is an atom. */
export function setInCrowd(o: JSObject, name: Name, value: JS, strict: boolean): void {
  "use noinline";
  const shape = o.shape;
  const at = placeOf(shape, name);
  const what = glance(at, shape, name);
  if ((what & 7) === Found.Writable) return o.setSlot(what >>> 3, value);
  if (!added(o, at, what, value)) storeOtherwise(o, name, value, strict, at, what, false);
}

function storeOtherwise(o: JSObject, name: Name, value: JS, strict: boolean, at: Int<0, 4095>, what: u32, isComputed: boolean): void {
  "use noinline";
  if (holds(at, what, Found.Accessor) && !o.storesByItself() && callSetter(holders[at]!.slots[what >>> 3], o, value)) return;
  const before = o.shape;
  const key = keyOf(name);
  if (isComputed && isMap(o)) {
    const count = before.count;
    setV(o, key, value, strict);
    if (before.count === count) inMap(o, key);
    return;
  }
  const found = note(o, key);
  if (found !== Found.Absent || !isOrdinary(o) || (o.flags & (O.Extensible | O.Guarded | O.Exotic)) !== O.Extensible) {
    setV(o, key, value, strict);
  } else {
    if (isComputed && before.proto === null && (o.flags & O.IsProto) === 0 && o instanceof PlainObject && before.turnsAway(key)) o.renewShape();
    o.append(key, value, P.All);
  }
  noteAdded(o, before, key);
  if (isComputed && o.shape.above === before) noteImprovised(o.shape);
}

/** In an object literal. */
export function initNamed(o: JSObject, name: Name, value: JS): void {
  "use noinline";
  const before = o.shape;
  const at = placeOf(before, name), what = recall(at, before, name);
  if (added(o, at, what, value)) return;
  if ((what & 7) === Found.Writable && before.flagsAt(what >>> 3) === P.All) return o.setSlot(what >>> 3, value);
  const key = keyOf(name);
  if (typeof key === "number" && key <= 2147483647 && o instanceof PlainObject && addedElement(o, key, value)) return;
  if (before.isGrowing) before.isGrowing = false;
  if (!isMap(o)) note(o, key);
  o.createOrThrow(key, value);
  noteAdded(o, before, key);
}

// ── integers as the keys of ordinary objects ──

function placeOfIndex(o: Loose, i: u32): u32 {
  "use inline";
  const table = o.ownShape.table;
  return i < table.dense.length ? table.dense[i] : 0;
}

function inSeries(o: Loose, i: int): JS | Empty {
  "use inline";
  const all = seriesOf(o);
  return all === null ? EMPTY : all.element(i);
}

/** It is not among the dense ones. */
function lacksIndex(o: Loose, i: Int<0, 2147483647>): boolean {
  const shape = o.ownShape;
  if (inSeries(o, i) !== EMPTY) return false;
  if (!(o instanceof JSArray ? o.goesByShape() : isOrdinary(o)) || (o.flags & O.Pinned) !== 0 || !inheritsNoIndex(shape)) return false;
  return shape.table.isAllDense || !shape.hasIndices || shape.find(i) < 0;
}

/** It is a table that lasts. */
export function expectIndices(o: PlainObject): void {
  if (!o.ownShape.hasIndices || o.ownShape.count > 256 || (o.flags & (O.Exotic | O.Virtual | O.Lazy | O.Guarded)) !== 0) return;
  if (!o.ownShape.isDict) o.renewShape();
  const table = o.ownShape.table;
  const size = table.keys.reduce<int>((most, key) => (typeof key === "number" && key < 1024 ? Math.max(most, key + 1) : most), 0);
  if (size > table.dense.length) table.condense(size);
}

export function hasNoIndices(o: JSObject): boolean {
  return isOrdinary(o) && (o.flags & O.Pinned) === 0 && !o.shape.hasIndices && inheritsNoIndex(o.shape);
}

function inheritsNoIndex(shape: Shape): boolean {
  for (let above = shape.proto; above !== null; above = above.shape.proto) {
    if ((above.flags & O.AboveArrays) !== 0) return !epochs.indexedProtos;
    if (!isOrdinary(above) || above.shape.hasIndices) return false;
  }
  return true;
}

export function getIndexed(o: Loose, i: Int<0, 2147483647>): JS {
  "use inline";
  const at = placeOfIndex(o, i);
  if (at !== 0) return o.slots[at - 1];
  const own = inSeries(o, i);
  if (own !== EMPTY) return own;
  noteUnusual();
  return findIndexed(o, i);
}

function findIndexed(o: Loose, i: Int<0, 2147483647>): JS {
  "use noinline";
  if (!o.ownShape.hasIndices && lacksIndex(o, i)) return undefined;
  const own = o.ownShape.table.isAllDense ? EMPTY : elementAsProperty(o, i);
  return own !== EMPTY ? own : lacksIndex(o, i) || isKeptBack(o, i) ? undefined : o.get(i, o);
}

export function hasIndexed(o: Loose, i: Int<0, 2147483647>): boolean {
  "use inline";
  return placeOfIndex(o, i) !== 0 || inSeries(o, i) !== EMPTY || lookForIndex(o, i);
}

export function isAmongDense(o: Roomy, i: i32): boolean {
  "use inline";
  return placeOfIndex(o, i >>> 0) !== 0 || inSeries(o, i) !== EMPTY;
}

export function isBareOfIndices(o: Roomy): boolean {
  "use inline";
  const above = o.ownShape.proto;
  if (o.ownShape.hasIndices || !(o instanceof PlainObject) || (o.flags & O.Pinned) !== 0) return false;
  return above !== null && (above.flags & O.AboveArrays) !== 0 && !epochs.indexedProtos;
}

/** What has its elements, if nothing that it inherits has any. */
export function listIn(o: JS): JSArray | null {
  "use inline";
  const all = seriesOf(o);
  if (all !== null) return all;
  rarely();
  return o instanceof JSArray ? o : o instanceof PlainObject && getsNoElements(o) ? NO_SERIES : null;
}

function getsNoElements(o: PlainObject): boolean {
  "use noinline";
  return !o.ownShape.hasIndices && (o.flags & O.Pinned) === 0 && haveNoElements(o.ownShape.proto);
}

/** 1 or 0, or -1 if it may take a script to tell */
export function hasIndexQuietly(o: Roomy, i: i32): i32 {
  return i < 0 ? hasByName(o, nameOfNegative(i)) : lacksIndex(o, i) ? 0 : !isPlainChain(o) ? -1 : o.has(i) ? 1 : 0;
}

function lookForIndex(o: Loose, i: Int<0, 2147483647>): boolean {
  "use noinline";
  return !lacksIndex(o, i) && !isKeptBack(o, i) && o.has(i);
}

export function setIndexed(o: Loose, i: Int<0, 2147483647>, value: JS, strict: boolean): void {
  "use inline";
  const at = placeOfIndex(o, i);
  if (at !== 0) return void (o.slots[at - 1] = value);
  if (replacedInSeries(o, i, value)) return;
  noteUnusual();
  storeIndexed(o, i, value, strict);
}

function replacedInSeries(o: Loose, i: int, value: JS): boolean {
  "use inline";
  const all = seriesOf(o);
  if (all === null || all.element(i) === EMPTY) return false;
  all.elems[i] = value;
  return true;
}

/** False if it has done nothing. */
export function storedIndexed(o: Roomy, i: i32, value: JS): boolean {
  "use inline";
  const at = placeOfIndex(o, i >>> 0);
  if (at !== 0) o.slots[at - 1] = value;
  return at !== 0 || replacedInSeries(o, i, value);
}

export function addedElement(o: Roomy, i: i32, value: JS): boolean {
  return (i >= 0 && !epochs.aboveSeries && putInSeries(o, i, value)) || addedIndexed(o, i, value);
}

export function addedIndexed(o: Roomy, i: i32, value: JS): boolean {
  const shape = o.ownShape, slot = shape.count;
  if (i < 0 || o.flags !== O.Extensible || observing.isClose || !inheritsNoIndex(shape)) return false;
  if (shape.isDict) {
    if (slot >= o.slots.length) o.grow();
    if (shape.table.consulted !== 0 || !shape.table.addedDensely(i)) return false;
    o.slots[slot] = value;
    shape.hasIndices = true;
    shape.hasOneMore();
    return true;
  }
  const next = slot < 8 ? shape.followedBy(i, P.All) : null;
  if (next === null) return false;
  if (slot >= o.slots.length) o.growInto(next);
  o.slots[slot] = value;
  o.ownShape = next;
  return true;
}

function storeIndexed(o: Loose, i: Int<0, 2147483647>, value: JS, strict: boolean): void {
  "use noinline";
  const shape = o.ownShape;
  if (!epochs.aboveSeries && seriesOf(o)?.put(i, value) === true) return;
  if (!isOrdinary(o) || (o.flags & (O.Pinned | O.Extensible)) !== O.Extensible || !inheritsNoIndex(shape)) return setV(o, i, value, strict);
  if (o instanceof Roomy && addedElement(o, i, value)) return;
  const slot = shape.table.isAllDense || !shape.hasIndices ? -1 : shape.find(i);
  if (slot < 0) o.append(i, value, P.All);
  else if (!o.overwrite(slot, value)) setV(o, i, value, strict);
}
