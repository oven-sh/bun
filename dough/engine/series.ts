"use dough";
// An ordinary object that is given elements keeps them in a list, so that its shape only has the names. The list is in the first slot,
// the object is `Virtual`, extensible, no prototype and no dictionary. What does not go with that has them spelled out first.
import { EMPTY, extend, isInside, isInt32, makeRoom, weak } from "dough";
import { ahead, arrayIndexOf, epochs, foresight, hasUsualOrder, imaging, indexOfKey, isOrdinary, JSArray, JSObject } from "./index.ts";
import { MOST_ELEMENTS, NO_SHAPE, noteLeft, O, observing, P, PlainObject, realm, rootShape, seriesShape, Shape, Summary } from "./index.ts";
import { findData, isSimpleArray, newArray, summaryOf, symSeries } from "./index.ts";
import type { JS, Key } from "./index.ts";

const NEAR = 64;
const FAR_OFF = 1024;
const MOST_IDLE = 100000;

/** Some object that is not made by a class has been. */
let areFilledFromBehind = false;

function countOf(all: (JS | Empty)[]): int {
  let count = 0;
  for (let i = 0; i < all.length; i++) if (all[i] !== EMPTY) count++;
  return count;
}

/** One more than the place of the last that is there */
export function endOf(all: (JS | Empty)[]): u32 {
  "use inline";
  let end = all.length;
  while (end > 0 && all[end - 1] === EMPTY) end--;
  return end;
}

/** No script gets hold of it, so its length tells nothing. */
export class Series extends JSArray {
  /** Since they have been counted */
  private lost: u32 = 0;
  /** It has been gone through for little. */
  private isTiring = false;

  constructor(
    elems: Own<(JS | Empty)[]>,
    private readonly goesFar: boolean,
  ) {
    "use inline";
    super(seriesShape, elems);
  }

  element(i: int): JS | Empty {
    "use inline";
    return isInside(i, this.elems.length) ? this.elems[i] : EMPTY;
  }

  /** False if that is too far. */
  put(i: u32, value: JS): boolean {
    const all = this.elems, size = all.length;
    if (i < size) return (all[i] = value), true;
    if (i >= MOST_ELEMENTS - NEAR) return false;
    if (i === size) return all.push(value), true;
    if (i >= FAR_OFF ? countOf(all) * 8 < i : !this.goesFar && !areFilledFromBehind && (countOf(all) + 1) * NEAR <= i) return false;
    extend(all, Math.min(Math.max(i + 1, size + (size >> 1)), MOST_ELEMENTS - NEAR), EMPTY);
    all[i] = value;
    return true;
  }

  /** Whether it is time to ask `isWorthIt` */
  lose(i: u32): boolean {
    "use inline";
    if (isInside(i, this.elems.length)) this.elems[i] = EMPTY;
    return ++this.lost >= 4 * NEAR && this.lost * 2 >= this.elems.length;
  }

  isWorthIt(): boolean {
    "use noinline";
    this.elems.length = endOf(this.elems);
    if ((this.isTiring || this.elems.length > MOST_IDLE) && countOf(this.elems) * 8 < this.elems.length) return false;
    this.lost = 0;
    return true;
  }

  noteListed(count: int): void {
    "use noinline";
    if (count * 8 >= this.elems.length) return;
    this.isTiring = true;
    this.lost = MOST_ELEMENTS;
  }

  indices(following: Key[]): Key[] {
    const all: Key[] = [], end = endOf(this.elems);
    makeRoom(all, end + following.length);
    for (let i: u32 = 0; i < end; i++) if (this.elems[i] !== EMPTY) all.push(i);
    noteListed(this, all.length);
    all.push(...following);
    return all;
  }

  /** False if it cannot have that length. */
  cutTo(length: int): boolean {
    if (length > this.elems.length || endOf(this.elems) > length) return false;
    this.elems.length = length;
    return true;
  }

  take(more: (JS | Empty)[]): void {
    extend(this.elems, more.length, EMPTY);
    for (let i = 0; i < more.length; i++) if (more[i] !== EMPTY) this.elems[i] = more[i];
  }

  copy(): Series {
    return new Series(this.elems.slice(), this.goesFar);
  }
}

/** To read from, for what has none */
export const NO_SERIES = new Series([], false);

const latest = weak<Series>(64);
let supplies: u8 = 0;

/** For objects that get that shape */
export class Supply {
  room: u32 = 4;
  /** After how many more it is time to see what has become of one */
  due: i32 = 0;
  private looks: u8 = 0;
  private readonly place: u8 = (supplies = (supplies + 1) & 63);

  private readonly goesFar: boolean;

  constructor(readonly shape: Shape) {
    this.goesFar = isFilledFromBehind(shape);
  }

  forFour(): Series {
    "use inline";
    return new Series([EMPTY, EMPTY, EMPTY, EMPTY], this.goesFar);
  }

  next(): Series {
    "use noinline";
    const made = this.room === 4 ? this.forFour() : new Series([], this.goesFar);
    extend(made.elems, this.room, EMPTY);
    if (--this.due < 0) this.lookInto(made);
    return made;
  }

  private lookInto(made: Series): void {
    const before = this.looks === 0 ? null : latest[this.place & 63];
    const used = before == null ? this.room : Math.min((endOf(before.elems) + 3) & ~3, NEAR);
    if (used > this.room || used * 2 < this.room) this.room = Math.max(used, (this.room >> 3) << 2, 4) >>> 0;
    latest[this.place & 63] = made;
    if (this.looks < 40) this.looks++;
    if (this.looks > 8) this.due = this.looks < 40 ? 15 : 127;
  }
}

const NO_SUPPLY = new Supply(NO_SHAPE);

export function seriesOf(o: JS | Empty): Series | null {
  "use inline";
  if (!(o instanceof PlainObject) || (o.flags & (O.Virtual | O.Exotic)) !== O.Virtual) return null;
  const first = o.slots[0];
  return first instanceof Series ? first : null;
}

/** What has them, if they are where they belong */
export function elementsOf(o: JSObject): JSArray | null {
  "use inline";
  return o instanceof JSArray ? (o.sparse ? null : o) : seriesOf(o);
}

/** What has just so many, with nothing inherited to fill the holes */
export function simpleList(o: JSObject, length: int): JSArray | null {
  if (isSimpleArray(o, length)) return o;
  const all = epochs.aboveSeries ? null : seriesOf(o);
  return all?.cutTo(length) === true ? all : null;
}

/** The same for all of its `length`, if it takes no script to read that */
export function listOfLike(o: JS): JSArray | null {
  const length = seriesOf(o) === null ? EMPTY : findData(o, "length");
  return isInt32(length) && length >= 0 ? simpleList(o as JSObject, length) : null;
}

export function elementNamed(o: JSObject, name: JS): JS | Empty {
  "use inline";
  const all = (o.flags & O.Virtual) !== 0 && typeof name === "string" ? elementsOf(o) : null;
  const i = all === null ? -1 : arrayIndexOf(name as string);
  return all !== null && isInside(i, all.elems.length) ? all.elems[i] : EMPTY;
}

/** What it has beside those, if the shape says so */
export function namesBeside(o: JSObject): Summary | null {
  "use inline";
  return (o.flags & (O.Exotic | O.Lazy | O.Guarded)) !== 0 ? null : (o.shape.rare.beside ?? findNamesBeside(o));
}

function findNamesBeside(o: JSObject): Summary | null {
  "use noinline";
  const shape = o.shape;
  if (shape.isDict || shape.isGrowing || hasUsualOrder(o)) return null;
  for (let i = 0; shape.hasIndices && i < shape.count; i++) if (indexOfKey(shape.table.keys[i] as Key) >= 0) return null;
  return (shape.more().beside = new Summary(shape));
}

/** To `for in` */
export function listsOnlyElements(o: JSObject): boolean {
  const it = (o.flags & O.Virtual) !== 0 ? namesBeside(o) : summaryOf(o);
  return it !== null && it.names.length === 0 && it.inheritsNothingEnumerable();
}

/** The place of the first that is there, or -1 if they do not follow each other */
export function firstInRow(list: JSArray): i32 {
  const all = list.elems, end = endOf(all);
  let first = 0;
  while (first < end && all[first] === EMPTY) first++;
  for (let i = first; i < end; i++) if (all[i] === EMPTY) return -1;
  noteListed(list, end - first);
  return first | 0;
}

export function placesIn(list: JSArray): JSArray {
  const all = list.elems, places = newArray([]);
  makeRoom(places.elems, countOf(all) >>> 0);
  for (let i = 0; i < all.length; i++) if (all[i] !== EMPTY) places.elems.push(i);
  noteListed(list, places.elems.length);
  return places;
}

export function noteListed(list: JSArray, count: int): void {
  "use inline";
  if (list.elems.length >= 4 * NEAR && list instanceof Series) list.noteListed(count);
}

export function spellOut(o: JS): void {
  if (seriesOf(o) !== null) (o as PlainObject).spellOut();
}

/** Of an `enum` */
export function leadsBackTo(o: JS, key: string): boolean {
  const all = seriesOf(o), value = all === null ? EMPTY : findData(o, key);
  return all !== null && isInt32(value) && all.element(value) === key;
}

/** From now on they have to tell if they get any. */
export function haveNoElements(proto: JSObject | null): boolean {
  for (let at = proto; at !== null && (at.flags & O.AboveArrays) === 0; at = at.shape.proto) {
    if (!isOrdinary(at) || at.shape.hasIndices || (at.flags & (O.Exotic | O.Virtual | O.Lazy | O.Guarded)) !== 0) return false;
    at.shape.table.isAboveSeries = true;
  }
  return true;
}

function isFilledFromBehind(shape: Shape): boolean {
  "use inline";
  return areFilledFromBehind || (shape.proto !== null && shape.proto.shape.proto !== null);
}

function supplyFor(before: Shape, size: int, mostNames: int): Supply {
  const names: int[] = [];
  for (let i = 0; i < before.count; i++) {
    const [key, flags] = [before.table.keys[i], before.flagsAt(i)];
    if (typeof key === "number" && (key >= size || flags !== P.All)) return NO_SUPPLY;
    if (typeof key === "number" || key === EMPTY) continue;
    if (names.push(i) > mostNames || indexOfKey(key as Key) >= 0 || (flags & (P.Watched | P.Declared)) !== 0) return NO_SUPPLY;
  }
  if (!haveNoElements(before.proto)) return NO_SUPPLY;
  let after = rootShape(before.proto).with(symSeries, P.Writable | P.Configurable);
  for (const i of names) after = after.with(before.table.keys[i] as Key, before.flagsAt(i));
  before.leave();
  return new Supply(after);
}

function give(o: PlainObject, made: Series, after: Shape): Series {
  const before = o.ownShape, count = before.count;
  if (before.hasIndices || before.isDict) {
    const names: JS[] = [];
    for (let i = 0; i < count; i++) {
      const key = before.table.keys[i];
      if (typeof key === "number") extend(made.elems, key + 1, EMPTY), (made.elems[key] = o.slots[i]);
      else if (key !== EMPTY) names.push(o.slots[i]);
    }
    o.slots.fill(undefined);
    o.takeFewSlots(after.count);
    for (let i = 0; i < names.length; i++) o.slots[i + 1] = names[i];
  } else {
    if (count >= o.slots.length) o.grow();
    for (let i = count; i > 0; i--) o.slots[i] = o.slots[i - 1];
  }
  o.slots[0] = made;
  o.flags |= O.Virtual;
  noteLeft(o);
  o.reshape(after);
  o.takeBadge();
  return made;
}

function isOutOfReach(shape: Shape, i: u32): boolean {
  "use inline";
  const count = shape.count;
  if (shape.isDict) return count < 16 || (count & (count - 1)) !== 0 || i >= 4 * count;
  return i >= NEAR && (i >= FAR_OFF || !isFilledFromBehind(shape));
}

/** If it can have a list, in which `i` is to have room */
function supplyOf(o: PlainObject, i: u32): Supply {
  const shape = o.ownShape, count = shape.count;
  if (isOutOfReach(shape, i) || o.flags !== O.Extensible || epochs.aboveSeries) return NO_SUPPLY;
  if (imaging.isOn || ahead.now !== null || foresight.isOn) return NO_SUPPLY;
  if (shape.isDict) return shape.deleted === 0 ? supplyFor(shape, 4 * count, 8) : NO_SUPPLY;
  if (shape.isGrowing || shape.isSpecial) return NO_SUPPLY;
  return shape.rare.supply ?? (shape.more().supply = supplyFor(shape, isFilledFromBehind(shape) ? FAR_OFF : NEAR, 64));
}

export const mayGetSeries = (o: PlainObject, i: u32): boolean => supplyOf(o, i) !== NO_SUPPLY;

/** What objects of that shape have been seen to have with a list */
export function withSeries(shape: Shape): Shape {
  return shape.rare.supply?.shape ?? NO_SHAPE;
}

/** Nothing that it inherits is in the way. False if it has done nothing. */
export function putInSeries(o: JSObject, i: u32, value: JS): boolean {
  "use inline";
  return ((o.flags & O.Virtual) !== 0 || !isOutOfReach(o.shape, i)) && putWithinReach(o, i, value);
}

function putWithinReach(o: JSObject, i: u32, value: JS): boolean {
  "use noinline";
  const known = seriesOf(o);
  if (known !== null || !(o instanceof PlainObject)) return known?.put(i, value) === true;
  const it = supplyOf(o, i);
  if (it === NO_SUPPLY) return false;
  const last = o.ownShape.isDict ? o.ownShape.table.keys[o.ownShape.count - 1] : EMPTY;
  areFilledFromBehind ||= typeof last === "number" && last > i;
  return give(o, it.next(), it.shape).put(i, value);
}

/** If no plait has to be dropped for it */
export function giveSeriesQuietly(o: PlainObject): Series | null {
  "use noinline";
  const [before, it] = [o.ownShape, o.ownShape.rare.supply];
  if (it === null || it === NO_SUPPLY || o.flags !== O.Extensible || before.hasIndices || ahead.now !== null) return null;
  return it.shape.hasSpread || (o.slots === o.inline && before.count < o.slots.length) ? give(o, it.next(), it.shape) : null;
}

/** Nothing that `to` inherits is in the way. False if it has done nothing. */
export function copiedElements(from: JSArray, to: JSObject): boolean {
  const known = seriesOf(to);
  if (known !== null) return known.take(from.elems), true;
  if (!(to instanceof PlainObject) || to.ownShape.hasIndices) return false;
  const it = supplyOf(to, 0);
  if (it !== NO_SUPPLY) give(to, new Series(from.elems.slice(), true), it.shape);
  return it !== NO_SUPPLY;
}

/** `{ ...from`, and `more` are to come. Null unless it is going to be alike. */
export function cloneWithSeries(from: JS, more: u16): PlainObject | null {
  const all = seriesOf(from), names = all === null ? null : namesBeside(from as PlainObject);
  if (all === null || names === null || !names.areAsInLiterals || observing.isClose || ahead.now !== null) return null;
  const { ownShape, slots } = from as PlainObject, count = ownShape.count;
  if (count + more > 62 || ownShape.proto !== realm.objectProto) return null;
  const made = new PlainObject(ownShape, (count + more + 2) & ~1);
  made.inline[0] = all.copy();
  for (let i = 1; i < count; i++) made.inline[i] = slots[i];
  made.flags |= O.Virtual;
  return made;
}
