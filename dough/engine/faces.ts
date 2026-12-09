"use dough";
import { EMPTY, fixed } from "dough";
import type { Spot } from "dough";
import { changesMeaning, Collection, Desc, Has, hasAll, isCallable, isOrdinary, isOrdinaryObject, isUntouched, JSArray, JSMap, JSObject, JSSet, JSSymbol } from "./index.ts";
import { isUnseen, Custody, keptWhileBorrowed, keyToValue, loans, Loose, noteAgreement, symKept, newArray, newNative, O, P, PlainObject, realm, rootShape, setOnReceiver, Shape, staysAsDeclared, throwType, Wide } from "./index.ts";
import { decline } from "./index.ts";
import type { JS, Key } from "./index.ts";

// What JavaScript sees of an object, array, map or set that native code has in the heap. The first property has it, and the key of that says how to get at it.

/** A field or an item. Empty if there is none, or if it takes more than a load. */
export type CellReader = (cell: JS, at: u32) => JS | Empty;
export type CellHandler = (cell: JS, how: u8, at: u32, a: JS, b: JS) => JS;

export const enum Deed {
  Give,
  /** `a`, or `b` under the key `a` */
  Put,
  /** The items of `b` in the place of `a` items */
  Splice,
  /** The key `a`, or all items from there on */
  Take,
  Clear,
  Freeze,
  /** A new array with all items */
  List,
  /** The items of `a` in the place of all */
  Refill,
}
/** In the place of an index */
export const LENGTH = 0xffffffff;
/** In the place of a field: a unit for each that is there, if the type does not tell */
const KEYS = 0xfffffffe;

export const enum Kin {
  Object,
  Array,
  Map,
  Set,
  /** An object of which any name is a field. It has them as well, like a map. The reader says whether it has no prototype. */
  Record,
}

const enum Is {
  Optional = 1,
  Readonly = 2,
  /** Native code does not assign to it. */
  Steady = 4,
  Data = Readonly | Steady,
}

/** How what has one shape is turned into a face */
class Plan {
  constructor(
    readonly before: Shape,
    readonly after: Shape,
    /** By the place afterwards */
    readonly parts: (Facet | null)[],
  ) {}
}

export class Mould extends JSSymbol {
  readonly parts: Facet[] = [];
  /** See `isDue`. */
  patience: int = 4;
  private readonly plans = new Map<Shape, Plan>();
  private lastPlan: Plan | null = null;
  private first: Shape | null = null;
  private lastShape: Shape | null = null;
  private lastShown: int = -1;
  hasKeys = false;

  constructor(
    readonly of: Kin,
    readonly read: CellReader,
    readonly handle: CellHandler,
    /** Native code goes by what it does not have. */
    readonly isClosed: boolean,
    /** See `SORTS`. */
    readonly sort: Int<0, 15>,
  ) {
    super("cell");
    this.isPrivate = true;
  }

  add(key: Key, is: u8, unit: u16): void {
    const at = this.parts.length;
    const getter = newNative("", 0, self => this.valueFor(self, at));
    const setter = newNative("", 1, (self, args) => {
      if (self instanceof JSObject && mouldOf(self) === this) this.handle(self.slot(0), Deed.Put, at, args.at(0), undefined);
      else setOnReceiver(key, args.at(0), self);
      return undefined;
    });
    this.parts.push(new Facet(getter, setter, this, key, at, is, unit));
    this.hasKeys = unit !== 0;
  }

  valueFor(self: JS, at: u32): JS {
    for (let o = self instanceof JSObject ? self : null; o !== null; o = o.shape.proto) if (mouldOf(o) === this) return this.give(o.slot(0), at);
    decline("This property of what a Dough module has cannot be got for another object");
  }

  give(cell: JS, at: u32): JS {
    const value = this.read(cell, at);
    return value !== EMPTY ? value : this.handle(cell, Deed.Give, at, undefined, undefined);
  }

  partFor(key: Key): Facet | undefined {
    return this.parts.find(it => it.key === key);
  }

  has(is: Is): boolean {
    return this.parts.some(it => (it.is & is) !== 0);
  }

  root(): Shape {
    return (this.first ??= rootShape(realm.objectProto).with(this, 0));
  }

  /** With two bits for each part: whether it goes, and whether it stays */
  shapeShowing(shown: int): Shape {
    if (shown === this.lastShown) return this.lastShape!;
    let shape = this.root();
    for (let i = 0; i < this.parts.length; i++) if (((shown >> (2 * i)) & 3) !== 0) shape = shape.with(this.parts[i].key, ((shown >> (2 * i)) & 1) !== 0 ? GOES : STAYS);
    this.lastShown = shown;
    return (this.lastShape = shape);
  }

  knownPlan(old: Shape): Plan | null {
    return this.lastPlan?.before === old ? this.lastPlan : (this.lastPlan = this.plans.get(old) ?? null);
  }

  /** What native code does not change stays where it is. */
  planFor(old: Shape, isFrozen: boolean): Plan {
    const known = this.knownPlan(old), parts: (Facet | null)[] = this.of === Kin.Array ? [null, null] : [null];
    if (known !== null) return known;
    let after = (old.isSpecial ? rootShape(old.proto).special() : rootShape(old.proto)).with(this, 0);
    if (this.of === Kin.Array) after = after.with(symKept, 0);
    for (let i = 0; i < old.count; i++) {
      const key = old.table.keys[i];
      if (key === EMPTY) continue;
      const part = isFrozen ? undefined : this.partFor(key as Key), goes = part !== undefined && (part.is & Is.Data) === 0;
      after = after.with(key as Key, part === undefined ? old.flagsAt(i) & ~P.Watched : goes ? GOES : STAYS);
      parts.push(goes ? part! : null);
    }
    const made = new Plan(old, after, parts);
    if (this.plans.size === 64) this.plans.clear();
    if (!old.isDict && !old.isGrowing) this.plans.set(old, made);
    return made;
  }
}

export class Facet extends Wide {
  spot: Spot | null = null;

  constructor(
    getter: JS,
    setter: JS,
    readonly mould: Mould,
    readonly key: Key,
    readonly at: u32,
    readonly is: u8,
    readonly unit: u16,
  ) {
    super(getter, setter);
  }
}

const STAYS = P.Declared | P.Enumerable;
const GOES = STAYS | P.Accessor;

export function mouldOf(o: JSObject): Mould | null {
  if ((o.flags & O.Pinned) === 0) return null;
  const first = o.shape.count === 0 ? EMPTY : o.shape.table.keys[0];
  return first instanceof Mould ? first : (keptWhileBorrowed(o)?.mould ?? null);
}

export function hasFacet(shape: Shape, slot: int): boolean {
  return shape.flagsAt(slot) === GOES && shape.table.keys[0] instanceof Mould;
}

// ── making one ──

function newRecord(mould: Mould, cell: JS): JSObject {
  const keys = mould.hasKeys ? (mould.read(cell, KEYS) as string) : "", count = mould.hasKeys ? keys.length : mould.parts.length, varies = mould.hasKeys || count > 15;
  const o = new PlainObject(mould.root(), count + 1);
  let filled = 0, shown = 0;
  o.slots[0] = cell;
  for (let i = 0; i < count; i++) {
    const unit = mould.hasKeys ? keys.charCodeAt(i) : 0, part = mould.hasKeys ? mould.parts.find(it => it.unit === unit) : mould.parts[i];
    if (part === undefined) continue;
    const value = part.is === 0 ? null : mould.read(cell, part.at), kept = value !== EMPTY && (part.is & Is.Data) !== 0 ? value : part, goes = kept === part;
    if (value === undefined && (part.is & Is.Optional) !== 0 && !mould.hasKeys) continue;
    o.slots[++filled] = kept;
    if (varies) o.ownShape = o.ownShape.with(part.key, goes ? GOES : STAYS);
    else shown |= (goes ? 1 : 2) << (2 * i);
  }
  if (!varies) o.ownShape = mould.shapeShowing(shown);
  o.flags |= O.Pinned;
  return o;
}

export function newFace(mould: Mould, cell: JS): JSObject {
  if (mould.of === Kin.Object) return newRecord(mould, cell);
  const o: Loose = mould.of === Kin.Record ? new PlainObject(rootShape(mould.read(cell, 0) === true ? null : realm.objectProto), 4) : mould.of === Kin.Array ? newArray([]) : mould.of === Kin.Map ? new JSMap(realm.mapShape) : new JSSet(realm.setShape);
  turn(o, mould, cell);
  return o;
}

// ── making one of what JavaScript has ──

class Adoption implements Value {
  constructor(
    readonly of: JSObject,
    readonly mould: Mould,
    /** Undefined while it is being made */
    readonly cell: JS,
  ) {}
}
/** They are marked. */
const underWay: Adoption[] = [];
/** The places of the first of them, once somebody asks */
const places = new Map<JSObject, int>();

export function isAdopting(): boolean {
  return underWay.length !== 0;
}

export function isUnderWay(o: JSObject): boolean {
  return (o.flags & O.Marked) !== 0;
}

function cellUnderWay(o: JSObject): JS {
  "use noinline";
  for (let i = places.size; i < underWay.length; i++) places.set(underWay[i].of, i);
  return underWay[places.get(o)!].cell;
}

function isFrozen(o: JSObject): boolean {
  return (o.flags & O.Extensible) === 0;
}

function isName(key: Key | Empty): boolean {
  return key !== EMPTY && !(key instanceof JSSymbol);
}

function fitsRecord(key: Key, value: JS): boolean {
  return !changesMeaning(key) || (isName(key) && !isCallable(value));
}

function canBeRecord(o: JSObject): boolean {
  const isKept = isFrozen(o) ? (o.flags & (O.IsProto | O.Guarded)) === 0 && hasAll(o, P.Enumerable, P.All | P.Accessor) : isUntouched(o);
  const shape = o.shape;
  if (!isOrdinary(o) || !isKept || (shape.proto !== null && shape.proto !== realm.objectProto)) return false;
  for (let i = 0; i < shape.count; i++) if (shape.table.keys[i] !== EMPTY && !fitsRecord(shape.table.keys[i] as Key, o.slot(i))) return false;
  return shape.proto === null || shape.find("__proto__") < 0;
}

function turnToRecord(o: JSObject, mould: Mould, cell: JS): void {
  const old = o.shape, values: JS[] = [], keys = old.table.keys.slice(0, old.count), flags = old.table.flags.slice(0, old.count);
  for (let i = 0; i < old.count; i++) values.push(o.slot(i));
  o.recast(rootShape(old.proto).with(mould, 0), fixed<JS>(old.count + 1, cell));
  for (let i = 0; i < keys.length; i++) if (keys[i] !== EMPTY) o.append(keys[i] as Key, values[i], isName(keys[i]) && !isFrozen(o) ? STAYS : flags[i] & ~P.Watched);
  o.flags |= O.Pinned;
}

function canBeTurned(o: JSObject, mould: Mould): boolean {
  if (mould.of === Kin.Record) return canBeRecord(o);
  if (o.shape.count > 120 || o.shape.hasIndices) return false;
  if (o instanceof JSArray) return mould.of === Kin.Array && (o.isSimple() || !o.sparse) && o.flags === (O.Extensible | O.Virtual);
  if (mould.of !== Kin.Object) return isUntouched(o);
  if (!isOrdinaryObject(o) || o instanceof Collection || (o.flags & (O.IsProto | O.Guarded)) !== 0) return false;
  const wanted = isFrozen(o) ? P.Enumerable : P.All, shape = o.shape;
  if (mould.knownPlan(shape) !== null) return true;
  if (shape.proto !== null && shape.proto !== realm.objectProto) return false;
  for (let i = 0; i < shape.count; i++) {
    const key = shape.table.keys[i];
    if (key !== EMPTY && changesMeaning(key as Key) && mould.partFor(key as Key) === undefined) return false;
  }
  const suits = (part: Facet, slot: int): boolean => slot < 0 || (shape.flagsAt(slot) & (P.All | P.Accessor)) === wanted;
  return mould.parts.every(part => suits(part, shape.find(part.key)));
}

export function turn(o: JSObject, mould: Mould, cell: JS, kept: Custody | null = null): void {
  if (mould.of === Kin.Record) return turnToRecord(o, mould, cell);
  const old = o.shape, plan = mould.planFor(old, isFrozen(o)), slots = fixed<JS>(plan.after.count, cell);
  if (o instanceof JSArray) slots[1] = kept ?? new Custody(mould, cell);
  for (let i = 0, to = o instanceof JSArray ? 2 : 1; i < old.count; i++) {
    if (old.table.keys[i] === EMPTY) continue;
    slots[to] = plan.parts[to] ?? o.slot(i);
    to++;
  }
  o.recast(plan.after, slots);
  o.flags |= O.Pinned;
  if (o instanceof JSArray) (slots[1] as Custody).twin = o.leaveToNative();
}

/** Its number, or -1 if it cannot be, or if it takes itself to make it */
export function beginAdoption(o: JSObject, mould: Mould, isFirst: boolean): int {
  if (isFirst) giveUpAdoption();
  if (isUnderWay(o) || (loans.length !== 0 && loans.some(it => it.of === o)) || !canBeTurned(o, mould)) return -1;
  o.flags |= O.Marked;
  return underWay.push(new Adoption(o, mould, undefined)) - 1;
}

export function noteAdoption(o: JSObject, number: int, cell: JS): void {
  if (underWay.at(number)?.of === o) underWay[number] = new Adoption(o, underWay[number].mould, cell);
}

export function endAdoption(): void {
  for (let i = 0; i < underWay.length; i++) {
    const { of, mould, cell } = underWay[i];
    turn(of, mould, cell);
    if (of instanceof JSArray) noteAgreement(of);
  }
  giveUpAdoption();
}

/** An error ends it. */
export function giveUpAdoption(): void {
  for (const it of underWay) it.of.flags &= ~O.Marked;
  underWay.length = 0;
  if (places.size !== 0) places.clear();
}

export function cellOf(v: JS, mayBeUnderWay: boolean): JS {
  "use inline";
  if (!(v instanceof Loose)) return v instanceof JSObject && mouldOf(v) !== null ? v.slot(0) : mayBeUnderWay && v instanceof JSObject && isUnderWay(v) ? cellUnderWay(v) : undefined;
  if ((v.flags & O.Pinned) === 0) return mayBeUnderWay && isUnderWay(v) ? cellUnderWay(v) : undefined;
  return v.ownShape.count !== 0 && v.ownShape.table.keys[0] instanceof Mould ? v.slots[0] : keptWhileBorrowed(v)?.cell;
}

// ── using one ──

/** Native code has assigned to an optional field. */
export function appears(o: JSObject, key: Key): void {
  const part = mouldOf(o)?.partFor(key);
  if (part !== undefined && o.shape.find(key) < 0) o.append(key, part, GOES);
}

export function isPlain(desc: Desc, isNew: boolean): boolean {
  const stated = desc.has & P.All;
  return !desc.isAccessor() && (desc.flags & stated) === stated && (!isNew || stated === P.All);
}

/** Where it has the value itself. False if that cannot be assigned. */
function storedBeside(o: JSObject, slot: int, value: JS): boolean {
  const mould = mouldOf(o), key = o.shape.table.keys[slot] as Key, part = mould?.partFor(key);
  if (mould?.of === Kin.Record ? !fitsRecord(key, value) : part === undefined || (part.is & Is.Readonly) !== 0) return false;
  mould!.handle(o.slot(0), Deed.Put, part?.at ?? 0, part === undefined ? keyToValue(key) : value, value);
  if (part !== undefined) putInRecord(o, key, value);
  return true;
}

export function storedInFacet(o: JSObject, key: Key, value: JS): boolean {
  const slot = o.shape.find(key), flags = slot > 0 ? o.shape.flagsAt(slot) : 0, it = flags === GOES ? o.slot(slot) : undefined;
  if (flags === STAYS) return storedBeside(o, slot, value);
  if (!(it instanceof Facet) || it.setter === undefined) return false;
  it.mould.handle(o.slot(0), Deed.Put, it.at, value, undefined);
  return true;
}

/** Of what has that shape, for which `hasFacet` holds */
export function spotIn(shape: Shape, key: Key): Spot | null {
  return shape.isDict ? null : ((shape.table.keys[0] as Mould).partFor(key)?.spot ?? null);
}

/** If that is the place of a facet for that key */
export function readThrough(o: Loose, slot: u8, key: Key): JS | Empty {
  "use inline";
  const it = slot < o.slots.length ? o.slots[slot] : undefined;
  if (!(it instanceof Facet) || it.key !== key) return EMPTY;
  const spot = it.spot, behind = o.slots[0];
  if (spot !== null && spot.isIn(behind)) return spot.read(behind);
  return slot < o.ownShape.count ? it.mould.read(behind, it.at) : EMPTY;
}

export function wroteThrough(o: Loose, slot: u8, key: Key, value: JS): boolean {
  "use inline";
  const it = slot < o.slots.length ? o.slots[slot] : undefined;
  if (!(it instanceof Facet) || it.key !== key || typeof value !== "number") return false;
  const spot = it.spot, behind = o.slots[0];
  if (spot === null || !spot.isIn(behind)) return false;
  spot.write(behind, value);
  return true;
}

/** It does not have the property. False if that is no field. */
export function addedAsField(o: JSObject, key: Key, desc: Desc): boolean {
  const mould = mouldOf(o), part = mould?.partFor(key);
  if (mould?.of === Kin.Record && isName(key)) return addedToRecord(o, key, desc);
  if (part === undefined) return false;
  if (!isPlain(desc, true)) staysAsDeclared("what it has");
  mould!.handle(o.slot(0), Deed.Put, part.at, desc.value, undefined);
  return true;
}

/** False if the property has to stay */
export function deletedFromFace(o: JSObject, key: Key): boolean {
  const mould = mouldOf(o), part = mould?.partFor(key);
  if (mould?.of !== Kin.Record && ((part?.is ?? 0) & (Is.Optional | Is.Readonly)) !== Is.Optional) return false;
  mould!.handle(o.slot(0), Deed.Take, part?.at ?? 0, keyToValue(key), undefined);
  disappears(o, key);
  return true;
}

/** False if it does not have the value itself, or if that has to stay */
export function definedBeside(o: JSObject, slot: int, desc: Desc): boolean {
  if (mouldOf(o) === null || (o.shape.flagsAt(slot) & ~P.Watched) !== STAYS || !isPlain(desc, false)) return false;
  return storedBeside(o, slot, (desc.has & Has.Value) !== 0 ? desc.value : o.slot(slot));
}

function addedToRecord(o: JSObject, key: Key, desc: Desc): boolean {
  if (!isPlain(desc, true) || !fitsRecord(key, desc.value) || (key === "__proto__" && o.shape.proto !== null)) staysAsDeclared("what it has");
  mouldOf(o)!.handle(o.slot(0), Deed.Put, 0, keyToValue(key), desc.value);
  return true;
}

/** Native code has it by now. */
export function putInRecord(o: JSObject, key: Key, value: JS): void {
  const slot = o.shape.find(key);
  if (slot < 0) o.append(key, value, STAYS);
  else o.overrule(slot, o.shape.flagsAt(slot), value);
}

export function disappears(o: JSObject, key: Key): void {
  const slot = o.shape.find(key);
  if (slot > 0) o.remove(slot);
}

/** Native code has frozen it. */
export function stiffens(o: JSObject): void {
  o.renewShape();
  for (let i = 1; i < o.shape.count; i++) {
    const flags = o.shape.flagsAt(i), it = o.slot(i);
    if (isUnseen(o.shape.table.keys[i])) continue;
    const value = it instanceof Facet ? it.mould.read(o.slot(0), it.at) : EMPTY;
    if (it instanceof Facet) o.overrule(i, flags, value !== EMPTY ? value : new Facet(it.getter, undefined, it.mould, it.key, it.at, Is.Readonly, it.unit));
    o.setFlags(i, !(it instanceof Facet) ? flags & (P.Enumerable | P.Accessor) : value !== EMPTY ? P.Enumerable : GOES);
  }
  o.flags &= ~O.Extensible;
}

/** False if that is not for native code to do */
export function frozenByNative(o: JSObject): boolean {
  const mould = mouldOf(o);
  if (mould === null || (mould.of !== Kin.Object && mould.of !== Kin.Record)) return false;
  if (!isFrozen(o) || !hasAll(o, 0, P.Declared)) mould.handle(o.slot(0), Deed.Freeze, 0, undefined, undefined);
  stiffens(o);
  return true;
}

export function mustBeFreeToClose(o: JSObject): void {
  const mould = isFrozen(o) ? null : mouldOf(o);
  if (mould !== null && (mould.of === Kin.Array || mould.of === Kin.Record || mould.has(Is.Optional))) staysAsDeclared("what it can have");
}

export function isMirror(table: Collection): boolean {
  "use inline";
  return (table.flags & O.Pinned) !== 0;
}

/** It has what native code has, which tells it of all changes. False if there is nothing to take. */
export function changeNative(table: Collection, how: Deed, key: JS, value: JS): boolean {
  "use noinline";
  const mould = mouldOf(table);
  if (mould === null) staysAsDeclared("it");
  if (how === Deed.Take && !table.contains(key)) return false;
  mould.handle(table.slots[0], how, 0, key, value);
  return true;
}
