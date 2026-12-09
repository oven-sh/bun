"use dough";
import { copyFixed, fixed } from "dough";
import { copyBetween } from "./index.ts";
import { Args, ArgumentsObject, epochs, JSArray, JSObject, Loose, JSSymbol, NO_SHAPE, O, P, PlainObject, pinnedShape, rootShape, Shape } from "./index.ts";
import { advancedTo, Closure, copyDataProperties, indexOfKey, inUsualOrder, keyToValue, MOST_NAMED, Has, hasUsualOrder, isEnumerable, observing, realm } from "./index.ts";
import type { JS, Key } from "./index.ts";

/** Where an object has what a property descriptor consists of. */
export class DescriptorSlots {
  readonly enumerable: i32;
  readonly configurable: i32;
  readonly value: i32;
  readonly writable: i32;
  readonly getter: i32;
  readonly setter: i32;
  readonly has: u8;
  /** When the prototypes were last seen to have nothing to add. */
  checkedAt: int = -1;

  constructor(shape: Shape) {
    const bit = (slot: i32, has: u8): u8 => (slot < 0 ? 0 : has);
    this.enumerable = shape.find("enumerable");
    this.configurable = shape.find("configurable");
    this.value = shape.find("value");
    this.writable = shape.find("writable");
    this.getter = shape.find("get");
    this.setter = shape.find("set");
    const flags = bit(this.enumerable, Has.Enumerable) | bit(this.configurable, Has.Configurable) | bit(this.writable, Has.Writable);
    this.has = (flags | bit(this.value, Has.Value) | bit(this.getter, Has.Get) | bit(this.setter, Has.Set)) & 255;
  }
}

export const DESCRIBING: Atom[] = ["enumerable", "configurable", "value", "writable", "get", "set"];

/** What is left if some names are taken away. */
class Rest {
  constructor(
    readonly excluded: JS[],
    readonly slots: u32[],
    readonly before: Shape,
    readonly after: Shape,
  ) {}

  isFor(excluded: Args, before: Shape): boolean {
    if (excluded.length !== this.excluded.length || before !== this.before) return false;
    for (let i = 0; i < excluded.length; i++) if (excluded.at(i) !== this.excluded[i]) return false;
    return true;
  }
}

/** What comes of giving some names to an object of the shape `before` */
class Addition {
  readonly steps: Shape[] = [];
  readonly slots: u32[] = [];
  after: Shape;
  /** It has some of them. */
  overlaps = false;
  /** When the prototypes of `before` were last seen to have no say in that. */
  assignableAt: int = -1;

  constructor(readonly before: Shape) {
    this.after = before;
  }

  add(name: Key): void {
    const slot = this.before.find(name);
    this.slots.push(slot >= 0 ? slot : this.after.count);
    if (slot >= 0) this.overlaps = true;
    else this.after = this.after.with(name, P.All);
    this.steps.push(this.after);
  }
}

/** The slots, but for what is private */
function inOrder(shape: Shape): u32[] {
  const indices: u32[] = [], names: u32[] = [], symbols: u32[] = [];
  for (let i: u32 = 0; i < shape.count; i++) {
    const key = shape.table.keys[i];
    if (typeof key === "number") indices.push(i);
    else if (typeof key === "string") names.push(i);
    else if (key instanceof JSSymbol && !key.isPrivate) symbols.push(i);
  }
  indices.sort((a, b) => indexOfKey(shape.table.keys[a] as Key) - indexOfKey(shape.table.keys[b] as Key));
  return [...indices, ...names, ...symbols];
}

function listsIndices(shape: Shape): boolean {
  for (let i = 0; shape.hasIndices && i < shape.count; i++) if (typeof shape.table.keys[i] === "number" && (shape.flagsAt(i) & P.Enumerable) !== 0) return true;
  return false;
}

/** What is worth remembering about a shape. A dictionary drops it when it grows. */
export class Summary {
  /** Those that are enumerable and no symbols. */
  readonly names: (JS | Empty)[] = [];
  /** The same as keys, then the symbols that are enumerable, and where each is */
  readonly copies: Key[] = [];
  readonly slots: u32[] = [];
  /** None of these is an accessor. */
  readonly isData: boolean;
  /** And `names` are all the keys, one for each slot. */
  readonly isPlain: boolean;
  readonly hasSymbols: boolean;
  /** All but the series are data with the usual attributes, and come in the order of a copy. */
  readonly areAsInLiterals: boolean;
  private readonly hasLength: boolean;
  readonly ifData: Shape;
  /** When `inherited` was last found to be so */
  checkedAt: int = -1;
  /** What `for in` goes on with, if the prototypes have anything to add */
  inherited: Summary | null = null;
  /** Of that: the first of them */
  private from: JSObject | null = null;
  private added: Addition | null = null;
  private addedBefore: Addition | null = null;
  /** What `{}` has to have for a copy to get `alike`, slot for slot */
  private empty: Shape = NO_SHAPE;
  private alike: Shape = NO_SHAPE;
  private rest: Rest | null = null;
  private forPinned: Shape | null = null;
  /** By the attributes that are cleared. */
  private readonly restricted: Fixed<Shape | null> = fixed<Shape | null>(8, null);

  constructor(readonly shape: Shape) {
    let accessors = false, symbols = false;
    for (const slot of inOrder(shape)) {
      const key = shape.table.keys[slot] as Key, flags = shape.flagsAt(slot);
      symbols ||= key instanceof JSSymbol;
      if ((flags & P.Enumerable) === 0) continue;
      if (!(key instanceof JSSymbol)) this.names.push(keyToValue(key));
      this.copies.push(key);
      this.slots.push(slot);
      accessors ||= (flags & P.Accessor) !== 0;
    }
    this.hasLength = shape.find("length") >= 0;
    this.hasSymbols = symbols;
    this.isData = !accessors;
    this.isPlain = !accessors && !shape.hasIndices && this.names.length === shape.count;
    this.areAsInLiterals = this.names.length + 1 === shape.count && this.slots.every(slot => shape.flagsAt(slot) === P.All);
    this.ifData = this.isData ? shape : NO_SHAPE;
  }

  /** `names`, for who only reads them */
  listed: JSArray | null = null;
  private all: (JS | Empty)[] | null = null;
  private texts: int = 0;

  /** A new list of the keys that are strings, or symbols, or both. */
  keys(texts: boolean, symbols: boolean): (JS | Empty)[] {
    const all = (this.all ??= this.listKeys());
    return copyBetween(all, texts ? 0 : this.texts, symbols ? all.length : this.texts);
  }

  private listKeys(): (JS | Empty)[] {
    const all = inOrder(this.shape).map<JS | Empty>(slot => keyToValue(this.shape.table.keys[slot] as Key));
    this.texts = all.findLastIndex(key => typeof key === "string") + 1;
    return all;
  }

  /** False if the shapes of the prototypes do not say what they add. */
  knowsInherited(): boolean {
    if (this.checkedAt === epochs.protos) return true;
    let more: Summary | null = null;
    for (let o = this.shape.proto, isOdd = false; o !== null; o = o.shape.proto) {
      if ((o.flags & O.Exotic) !== 0 || o.mayHaveElements() || listsIndices(o.shape)) return false;
      const names = o.shape.names();
      if (names.length > 0 && (isOdd || o.shape.hasIndices)) return false;
      isOdd ||= (o.flags & (O.Virtual | O.Lazy)) !== 0;
      for (const name of names.length > 1 ? inUsualOrder(o, names) : names) if (this.comesFrom(o, name)) (more ??= new Summary(NO_SHAPE)).names.push(name as Atom);
    }
    this.inherited = more;
    if (more !== null) (more.checkedAt = epochs.protos), (more.from = this.shape.proto);
    this.checkedAt = epochs.protos;
    return true;
  }

  /** Of what is inherited */
  holdsFor(o: JSObject): boolean {
    return this.checkedAt === epochs.protos && this.from === o.shape.proto;
  }

  private comesFrom(holder: JSObject, name: Key): boolean {
    let at = this.shape;
    while (at.find(name) < 0) at = at.proto!.shape;
    return at === holder.shape;
  }

  inheritsNothingEnumerable(): boolean {
    return this.knowsInherited() && this.inherited === null;
  }

  private descriptor: DescriptorSlots | null = null;

  /** Null unless reading them is all there is to it. */
  asDescriptor(): DescriptorSlots | null {
    if (!this.isPlain) return null;
    const slots = (this.descriptor ??= new DescriptorSlots(this.shape));
    if (slots.checkedAt === epochs.protos) return slots;
    for (let o = this.shape.proto; o !== null; o = o.shape.proto) {
      const above = o.shape;
      if ((o.flags & (O.Exotic | O.Virtual | O.Lazy)) !== 0 || DESCRIBING.some(name => above.find(name) >= 0)) return null;
    }
    slots.checkedAt = epochs.protos;
    return slots;
  }

  private additionTo(before: Shape): Addition | null {
    if (this.added?.before === before) return this.added;
    if (this.addedBefore?.before === before) return this.addedBefore;
    if (before.isDict || before.count + this.copies.length > (this.shape.hasIndices ? 8 : MOST_NAMED)) return null;
    const isInTheWay = (slot: int): boolean => slot >= 0 && before.flagsAt(slot) !== P.All;
    if (this.copies.some(name => isInTheWay(before.find(name)))) return null;
    const made = new Addition(before);
    for (const name of this.copies) made.add(name);
    this.addedBefore = this.added;
    return (this.added = made);
  }

  private goByShapeOf(o: JSObject): boolean {
    const odd = o.flags & (O.Exotic | O.Virtual | O.Lazy);
    return odd === 0 || (odd === O.Virtual && o instanceof JSArray && !this.hasLength && !this.shape.hasIndices);
  }

  private canBeAssigned(it: Addition): boolean {
    if (it.assignableAt === epochs.protos) return true;
    for (let o = it.before.proto; o !== null; o = o.shape.proto) {
      if (!this.goByShapeOf(o)) return false;
      for (const name of this.copies) {
        const slot = o.shape.find(name);
        if (slot >= 0 && (o.shape.flagsAt(slot) & P.Writable) === 0) return false;
      }
    }
    it.assignableAt = epochs.protos;
    return true;
  }

  /** Gives `target` the properties of `from`, which has this shape, if nothing can get in the way. */
  copied(from: JSObject, target: JSObject, assigns: boolean): boolean {
    if (observing.isClose) return false;
    const ordinary = (target.flags & (O.IsProto | O.Extensible | O.Guarded)) === O.Extensible && this.goByShapeOf(target);
    const it = this.isData && ordinary ? this.additionTo(target.shape) : null;
    if (it === null || (assigns && !this.canBeAssigned(it))) return false;
    if (it.overlaps && !(target instanceof Loose)) return false;
    if (!(target instanceof Loose)) {
      for (let i = 0; i < it.steps.length; i++) if (!advancedTo(target, it.steps[i], from.slot(this.slots[i]))) target.append(this.copies[i], from.slot(this.slots[i]), P.All);
      return true;
    }
    if (it.after.count > target.slots.length) target.growInto(it.after, it.after.count + 1);
    if (from instanceof Loose && !it.overlaps && this.isPlain) copyFixed(target.slots, it.before.count, from.slots, 0, this.names.length);
    else for (let i = 0; i < this.copies.length; i++) target.slots[it.slots[i]] = from.slot(this.slots[i]);
    target.ownShape = it.after;
    return true;
  }

  /** `{ ...from`, and `more` are to come */
  cloned(from: JSObject, more: u16): PlainObject {
    "use inline";
    const count = this.copies.length, room = Math.min((count + more + 2) & ~1, 64);
    if (this.empty !== realm.objectShape || !(from instanceof Loose) || observing.isClose) return this.clonedSlowly(from, room);
    const made = new PlainObject(this.alike, room);
    for (let i = 0; i < count; i++) made.inline[i] = from.slots[i];
    return made;
  }

  private clonedSlowly(from: JSObject, room: Int<2, 64>): PlainObject {
    "use noinline";
    const made = new PlainObject(realm.objectShape, room);
    if (!this.copied(from, made, false)) copyDataProperties(made, from, []);
    else if (this.isPlain && made.slots === made.inline) [this.empty, this.alike] = [realm.objectShape, made.ownShape];
    return made;
  }

  private findRest(excluded: Args, before: Shape): Rest {
    const names = excluded.toArray();
    const slots: u32[] = [];
    let after = before;
    for (let i = 0; i < this.copies.length; i++) {
      if (names.includes(keyToValue(this.copies[i]))) continue;
      slots.push(this.slots[i]);
      after = after.with(this.copies[i], P.All);
    }
    return new Rest(names, slots, before, after);
  }

  /** Likewise, with some left out. `target` is new. */
  copiedBut(excluded: Args, from: JSObject, target: JSObject): boolean {
    if (!this.isData || this.copies.length > (this.shape.hasIndices ? 8 : MOST_NAMED) || !(target instanceof Loose) || observing.isClose) return false;
    for (let i = 0; i < excluded.length; i++) if (typeof excluded.at(i) !== "string") return false;
    let rest = this.rest;
    if (rest === null || !rest.isFor(excluded, target.ownShape)) this.rest = rest = this.findRest(excluded, target.ownShape);
    if (rest.slots.length > target.slots.length) target.growInto(rest.after, rest.slots.length);
    for (let i = 0; i < rest.slots.length; i++) target.slots[i] = from.slot(rest.slots[i]);
    target.ownShape = rest.after;
    return true;
  }

  pinned(): Shape {
    return (this.forPinned ??= pinnedShape(this.shape));
  }

  /** For objects that are not extensible. */
  without(attributes: u8): Shape {
    return (this.restricted[attributes & 7] ??= this.shape.without(attributes));
  }
}

/** Null unless the shape says all there is to say about the properties and their order. */
export function summaryOf(o: JSObject): Summary | null {
  const shape = o.shape;
  if ((o.flags & (O.Exotic | O.Virtual | O.Lazy)) !== 0) return null;
  return shape.summary ?? newSummary(o, shape);
}

export function isSeenWithoutSymbols(o: Loose): boolean {
  "use inline";
  return (o.flags & (O.Exotic | O.Virtual | O.Lazy)) === 0 && o.ownShape.summary?.hasSymbols === false;
}

function newSummary(o: JSObject, shape: Shape): Summary | null {
  if (o instanceof ArgumentsObject || (shape.hasIndices && shape.table.keys.some(key => typeof key === "string" && indexOfKey(key) >= 0))) return null;
  if (shape.isDict && !((o instanceof PlainObject || (o instanceof Closure && shape.deleted === 0 && shape.find("length") === 0)) && (o.flags & O.Guarded) === 0 && shape.count < 65536)) return null;
  if (shape.isDict && shape.listings < 2) return shape.listings++, null;
  return hasUsualOrder(o) ? null : (shape.summary = new Summary(shape));
}

/** Of a dictionary that is going to be listed often */
export function summaryAhead(o: JSObject): Summary | null {
  o.shape.listings = 2;
  return summaryOf(o);
}

/** The rest of `Object.assign`. `from` had this shape at first. */
export function assignFrom(to: JSObject, from: JSObject, shape: Shape, start: int): JSObject {
  "use noinline";
  if (start === 0 && summaryOf(from)?.copied(from, to, true) === true) return to;
  const names = (shape.summary ??= new Summary(shape)).names;
  for (let i = start; i < names.length; i++) {
    const key = names[i] as Atom;
    if (isEnumerable(from, key)) to.setProp(key, from.getProp(key));
  }
  return to;
}

export function inheritsNothingEnumerable(proto: JSObject): boolean {
  const shape = rootShape(proto);
  return (shape.summary ??= new Summary(shape)).inheritsNothingEnumerable();
}
