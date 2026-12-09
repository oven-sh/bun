"use dough";
import { award, isSpecialized } from "dough";
import { dropPlaits, dropPlaitsTrusting, dropPlaitsWithin, Hold, holdUp, learnOfReplacing, noteLetDown } from "./index.ts";
import { ahead, breakPromise, forgetAnswers, FUNCTIONS, INDEXED_PROTOS, INSTANCES } from "./index.ts";
import { restless } from "./index.ts";
import { copyFixed, EMPTY, fixed, hashIfKnown, heapMade, identityHash, isInside, isSameText, isSameWord, makeRoom, rarely, weak } from "dough";
import { Heritage, Steady } from "./index.ts";
import type { Stem } from "./stems.ts";
import { FieldSeen, noteLeft, noteProperty, roomInFitted, setSlotOfFitted, shapeOfFitted, slotOfFitted, unfit } from "./index.ts";
import { Args, call0, call1, indexOfKey, JSSymbol, keyText, keyToValue, LegacyAccessor, sameValue, Summary, summaryOf, throwType } from "./index.ts";
import { Cache, disband, leavePath, ofChains, Family, JSArray, JSFunction, lacks, noteOverwritten, promiseBroken, symHasInstance } from "./index.ts";
import { describe, notAConstructor, noteUnusual, notAssigned, notDefinable, notDeleted } from "./index.ts";
import { inUsualOrder, Lead, nameParts, ProxyObject } from "./index.ts";
import { addedAsField, asReported, defineDeclared, deletedFromFace, Facet, hasBeenGivenUp, isGone, isStiff, mouldOf, mustBeFreeToClose, mustBeHarmless, staysAsDeclared } from "./index.ts";
import { Era, firstRealm, isObjectPrototype, NativeFunction, NOBODY, notePassing, realm } from "./index.ts";
import { haveNoElements, putInSeries, seriesOf, spellOut, Supply } from "./index.ts";
import type { Index, JS, Key, Later } from "./index.ts";

/** The attributes of a property. */
export const enum P {
  Writable = 1,
  Enumerable = 2,
  Configurable = 4,
  /** The slot holds an `Accessor`. */
  Accessor = 8,
  /** A change of the property takes this away and starts a new epoch. */
  Watched = 16,
  /** A class of a Dough module says what it is. See declared.ts. */
  Declared = 32,
  /** The name of a function that nobody has looked for yet */
  Unseen = 64,
  All = 7,
  /** As the methods of the built-in objects are. */
  Hidden = 5,
}

/** The fields that a descriptor has. */
export const enum Has {
  Writable = 1,
  Enumerable = 2,
  Configurable = 4,
  Value = 8,
  Get = 16,
  Set = 32,
  Data = 15,
}

export const enum O {
  Extensible = 1,
  /** Some shape has it as its prototype. Its own is a dictionary. */
  IsProto = 2,
  /** `get`, `set` and `has` cannot go by the shape. */
  Exotic = 4,
  Callable = 8,
  Constructor = 16,
  /** A function whose `length`, `name` and `prototype` are not made yet. */
  Lazy = 32,
  /** `document.all` */
  HTMLDDA = 64,
  /** A family depends on what it has and does not have. */
  Relied = 256,
  /** Compiled code counts on its watched properties. */
  Promised = 512,
  /** Compiled code counts on its having the usual `Symbol.hasInstance`. */
  Asked = 4096,
  /** An instance of a class of a Dough module, its prototype or its constructor. */
  Declared = 8192,
  /** Native code has a copy. See originals.ts. */
  Pinned = 16384,
  Marked = 32768,
  Guarded = Declared | Pinned,
  /** Some properties are not in the shape, and `getOwn` has to be asked for them. */
  Virtual = 128,
  /** Some array inherits from it. */
  AboveArrays = 1024,
  /** Some function inherits from it, and gets something of `Function.prototype` that way. */
  AboveFunctions = 2048,
}

/** What a function does not have from `Function.prototype`. */
export const enum Other {
  Call = 1,
  HasInstance = 2,
  All = 3,
  DisplayName = 4,
}

export function otherBy(key: Key): u8 {
  return key === "call" || key === "apply" ? Other.Call : key === symHasInstance ? Other.HasInstance : key === "displayName" ? Other.DisplayName : 0;
}

/** Some function has a `displayName`. */
export const displays = { areSeen: false };

function noteOther(shape: Shape, key: Key): void {
  "use inline";
  shape.other |= otherBy(key);
  if (shape.other >= Other.DisplayName && shape.isSpecial && !displays.areSeen) beginToDisplay();
}

function beginToDisplay(): void {
  "use noinline";
  displays.areSeen = true;
  dropPlaits("a function has a display name");
}

function otherBelow(proto: JSObject | null): u8 {
  let other: u8 = 0;
  let o = proto;
  for (; !(o instanceof JSFunction && o === o.ownRealm().functionProto); o = o.shape.proto) {
    if (o === null || o.hidesProto() || (o.flags & O.Exotic) !== 0) return Other.All;
    other |= o.shape.other & Other.All;
  }
  for (let at = proto; at !== o && at !== null && other !== Other.All; at = at.shape.proto) at.flags |= O.AboveFunctions;
  return other;
}

function othersBelowChange(other: u8): void {
  if ((other & Other.Call) !== 0) breakPromise(FUNCTIONS);
  if ((other & Other.HasInstance) !== 0) breakPromise(INSTANCES);
}

export class Accessor {
  constructor(
    readonly getter: JS,
    readonly setter: JS,
  ) {}
}

/** It has no setter, and does not mind. */
export class Deaf extends Accessor {}

/** It stands for a data property, which the getter defines. */
export class Deferred extends Accessor {
  isWritable = true;
  /** Even if another value is defined */
  isMadeFirst = false;
  /** For images: what finds the value, if each process has its own */
  find: (() => JS) | null = null;
  sample: JS = undefined;
  /** What has made it ahead of time */
  ready: Later | null = null;

  takeReady(): boolean {
    const ready = this.ready;
    if (ahead.now === null) this.ready = null;
    return ready?.take(undefined) === true;
  }
}

/** One that the host goes on answering for. */
export class Answered extends Deferred {}

/** An own property. */
export class Prop implements Value {
  constructor(
    /** Empty if there is none. */
    readonly value: JS | Empty,
    readonly flags: u8,
  ) {}
}

export class Desc implements Value {
  constructor(
    readonly has: u8,
    readonly flags: u8,
    readonly value: JS,
    readonly getter: JS,
    readonly setter: JS,
  ) {}

  isAccessor(): boolean {
    return (this.has & (Has.Get | Has.Set)) !== 0;
  }

  isData(): boolean {
    return (this.has & (Has.Value | Has.Writable)) !== 0;
  }
}

export function dataDesc(value: JS, flags: u8): Desc {
  return new Desc(Has.Data, flags, value, undefined, undefined);
}

export function valueDesc(value: JS): Desc {
  return new Desc(Has.Value, 0, value, undefined, undefined);
}

export function missing(): Prop {
  return new Prop(EMPTY, 0);
}

export function hashOfKey(k: Key): u32 {
  return k instanceof JSSymbol ? k.hash : identityHash(k);
}

/** The keys by slot. A shape shares it with the shapes that add to it. */
class Table {
  keys: (Key | Empty)[] = [];
  flags: u8[] = [];
  /** One more than the slot, and above that the rest of the hash. Empty while there are few keys, or only dense ones. */
  index = new Uint32Array(0);
  /** In the table of a dictionary, by the keys that are small integers: one more than the slot, if it has the usual attributes. */
  dense = new Uint32Array(0);
  /** There are no other indices. */
  isAllDense = false;
  /** Nor other keys */
  private isOnlyDense = false;
  /** In the table of a dictionary: a bit for the keys of which caches know whether it has them. */
  consulted: u32 = 0;
  /** A bit for each key that it has had, and all for a number */
  names: u32 = 0;
  /** In the table of a dictionary: how many of the keys are gone */
  deleted: u32 = 0;
  /** In the table of a prototype: see `haveNoElements` */
  isAboveSeries = false;

  /** For all keys below `size`. */
  condense(size: int): void {
    this.dense = new Uint32Array(size);
    this.isAllDense = this.isOnlyDense = true;
    for (let i = 0; i < this.keys.length; i++) {
      const key = this.keys[i];
      if (typeof key === "number" && key < size && this.flags[i] === P.All) this.dense[key] = i + 1;
      else if (key !== EMPTY) {
        this.isOnlyDense = false;
        this.isAllDense &&= indexOfKey(key as Key) < 0;
      }
    }
    if (this.isOnlyDense) this.index = new Uint32Array(0);
  }

  /** With the usual attributes. False if it is there, or if that takes more. */
  addedDensely(key: u32): boolean {
    const count = this.keys.length;
    if (!this.isOnlyDense || key >= Math.max(this.dense.length, 64 + count * 8)) return false;
    if (key >= this.dense.length) {
      const wider = new Uint32Array(Math.max(key + 1, this.dense.length * 2));
      wider.set(this.dense);
      this.dense = wider;
    } else if (this.dense[key] !== 0) return false;
    this.keys.push(key as Key);
    this.flags.push(P.All);
    this.names = 0xffffffff;
    this.dense[key] = count + 1;
    return true;
  }

  /** The last key is an index. */
  addedIndex(index: int): void {
    const count = this.keys.length;
    if (index < this.dense.length && this.flags[count - 1] === P.All) this.dense[index] = count;
    else if (index >= this.dense.length && index < 64 + count * 8) this.condense(Math.max(index + 1, this.dense.length * 2, 16));
    else this.isAllDense = false;
  }

  /** It goes, or its attributes change. */
  forgetIndex(slot: int, isGone: boolean): void {
    const key = this.keys[slot];
    if (typeof key !== "number" || key >= this.dense.length) return;
    this.dense[key] = 0;
    this.isAllDense &&= isGone;
    if (isGone || !this.isOnlyDense) return;
    this.isOnlyDense = false;
    this.reindex();
  }

  find(key: Key): i32 {
    const keys = this.keys;
    if (this.index.length === 0) {
      if (this.isOnlyDense) return typeof key === "number" && key < this.dense.length ? (this.dense[key] - 1) | 0 : -1;
      for (let i = 0; i < keys.length; i++) if (keys[i] === key) return i;
      return -1;
    }
    return this.search(hashOfKey(key), k => k === key);
  }

  /** One more than the slot of that very text, or 0. Of few keys it finds none. */
  placeOfName(name: string, hash: u32): u32 {
    "use inline";
    const mask = this.index.length - 1;
    if (mask < 0) return rarely(), 0;
    for (let i = (hash & mask) >>> 0; ; i = ((i + 1) & mask) >>> 0) {
      const at = (this.index[i] & mask) >>> 0;
      if (!isInside(at - 1, this.keys.length)) return rarely(), 0;
      const key = this.keys[at - 1];
      if (typeof key !== "number" && isSameWord(key, name)) return at;
      rarely();
    }
  }

  placeOfIndex(index: Index): u32 {
    "use inline";
    const mask = this.index.length - 1;
    if (mask < 0) return rarely(), 0;
    for (let i = (identityHash(index) & mask) >>> 0; ; i = ((i + 1) & mask) >>> 0) {
      const at = (this.index[i] & mask) >>> 0;
      if (!isInside(at - 1, this.keys.length)) return rarely(), 0;
      if (this.keys[at - 1] === index) return at;
      rarely();
    }
  }

  /** False can also mean that it takes longer to tell. */
  hasNoneWith(hash: u32): boolean {
    "use inline";
    const mask = this.index.length - 1;
    if (mask < 0) return false;
    for (let i = (hash & mask) >>> 0; ; i = ((i + 1) & mask) >>> 0) {
      const at = this.index[i];
      if (at === 0 || (at ^ hash) >>> 0 <= mask) return at === 0;
    }
  }

  /** It need not be an atom. */
  findText(text: string): i32 {
    const hash = identityHash(text), isIt = (k: Key | Empty): boolean => typeof k === "string" && identityHash(k) === hash && isSameText(k, text);
    if ((this.names & bitOf(hash)) === 0 || this.isOnlyDense) return -1;
    return this.index.length === 0 ? this.keys.findIndex(isIt) : this.search(hash, isIt);
  }

  private search(hash: u32, isIt: (k: Key | Empty) => boolean): i32 {
    "use inline";
    const mask = this.index.length - 1;
    for (let i = hash & mask; ; i = (i + 1) & mask) {
      const at = this.index[i];
      if (at === 0) return -1;
      if ((at ^ hash) >>> 0 <= mask && isIt(this.keys[(at & mask) - 1])) return (at & mask) - 1;
    }
  }

  private enter(key: Key, slot: int): void {
    const mask = this.index.length - 1, hash = hashOfKey(key);
    let i = hash & mask;
    while (this.index[i] !== 0) i = (i + 1) & mask;
    this.index[i] = ((hash & ~mask) | (slot + 1)) >>> 0;
  }

  reindex(count: int = this.keys.length): void {
    if (this.isOnlyDense) return;
    let size = 32;
    while (size < count * 3) size *= 2;
    this.index = new Uint32Array(count > 8 ? size : 0);
    if (this.index.length === 0) return;
    for (let i = 0; i < this.keys.length; i++) {
      const k = this.keys[i];
      if (k !== EMPTY) this.enter(k as Key, i);
    }
  }

  noteNames(): void {
    this.names = 0;
    for (const key of this.keys) if (key !== EMPTY) this.noteName(key as Key);
  }

  private noteName(key: Key): void {
    "use inline";
    this.names = typeof key === "number" ? 0xffffffff : (this.names | bitOf(hashOfKey(key))) >>> 0;
  }

  add(key: Key, flags: u8): void {
    this.isOnlyDense = false;
    this.keys.push(key);
    this.flags.push(flags);
    this.noteName(key);
    if (this.keys.length * 2 > this.index.length) {
      if (this.keys.length > 8) this.reindex();
    } else {
      this.enter(key, this.keys.length - 1);
    }
  }

  expect(count: u32): void {
    makeRoom(this.keys, count);
    makeRoom(this.flags, count);
    this.reindex(count);
  }

  prefix(count: int): Table {
    const t = new Table();
    t.keys = this.keys.slice(0, count);
    t.flags = this.flags.slice(0, count);
    if (count > 8) t.names = this.names;
    else t.noteNames();
    t.reindex();
    return t;
  }
}

/** Shapes by the key that they add, for as long as they are in use. */
class Passing {
  private shapes: Weak<Shape> = weak<Shape>(8);
  private used: u32 = 0;

  /** `at`: the slot of the key that tells them apart */
  constructor(private readonly at: u32) {}

  /** Where it is, or would be */
  private placeOf(key: Key): u32 {
    const mask = this.shapes.length - 1;
    for (let i = hashOfKey(key) & mask; ; i = (i + 1) & mask) {
      const s = this.shapes[i];
      if (s === undefined || (s !== null && s.table.keys[this.at] === key)) return i >>> 0;
    }
  }

  find(key: Key): Shape | null {
    return this.shapes[this.placeOf(key)] ?? null;
  }

  /** In place of one with the same key */
  add(shape: Shape): void {
    if (++this.used * 2 > this.shapes.length) this.rebuild();
    this.shapes[this.placeOf(shape.table.keys[this.at] as Key)] = shape;
  }

  all(): Shape[] {
    const all: Shape[] = [];
    for (const s of this.shapes) if (s != null) all.push(s);
    return all;
  }

  private rebuild(): void {
    const all = this.all();
    let size = 8;
    while (size < all.length * 4) size *= 2;
    this.shapes = weak<Shape>(size);
    this.used = 1;
    for (const s of all) this.add(s);
  }
}

let shapesMade: u16 = 0;
let thousands: u32 = 1;
/** All have it that come after the numbers have run out. */
export const LAST_SERIAL = 0xffffffff;

function nextHash(): u16 {
  "use inline";
  shapesMade = (shapesMade + 1) & 0xffff;
  if ((shapesMade & 1023) === 0 && thousands < LAST_SERIAL) thousands++;
  return Math.imul(shapesMade, 0x79b1) & 0xffff;
}

export const observing = { isOn: false, isClose: false, countsDetours: false, excuses: false, tellsAge: false };
const NO_FIELDS = fixed<u16>(0, 0);
const NO_HEADS: Lasting<BigUint64Array> = new BigUint64Array(0);

/** Stands for a prototype with all that is above it. */
export class Lineage {
  /** From the top down to itself. */
  readonly line: Tail<Fixed<Lineage | null>>;
  constructor(
    readonly depth: u32,
    public isValid: boolean,
    size: u32,
  ) {
    this.line = fixed<Lineage | null>(size, null);
  }

  has(other: Lineage, depth: u32): boolean {
    "use inline";
    return depth < this.line.length && this.line[depth] === other;
  }
}

const NO_LINEAGE = new Lineage(0, false, 0);
export const NOTHING_ABOVE = new Lineage(0, true, 0);
let lineages = weak<Lineage>(64);
let lineageCount = 0;

/** That of a root is the latest. */
export function lineageOf(proto: JSObject): Lineage {
  const root = rootShape(proto);
  if (root.lineage.isValid || proto.hidesProto()) return root.lineage;
  const chain = [proto];
  for (let above = proto.shape.proto; above !== null; above = above.shape.proto) chain.push(above);
  if (chain.length > 64 || chain[chain.length - 1].hidesProto()) return NO_LINEAGE;
  const made = new Lineage(chain.length - 1, true, chain.length);
  if (chain.length > 1) copyFixed(made.line, 0, lineageOf(chain[1]).line, 0, made.depth);
  made.line[made.depth] = made;
  if (lineageCount === lineages.length) {
    const old = lineages;
    let left = 0;
    for (let i = 0; i < old.length; i++) if (old[i] != null) left++;
    lineages = weak<Lineage>(Math.max(64, left * 2));
    lineageCount = 0;
    for (let i = 0; i < old.length; i++) if (old[i] != null) lineages[lineageCount++] = old[i];
  }
  lineages[lineageCount++] = made;
  root.setLineage(made);
  return made;
}

/** Its own, and of all that are below it */
function forgetLineages(proto: JSObject): void {
  const its = rootShape(proto).lineage;
  if (!its.isValid) return;
  let left = 0;
  for (let i = 0; i < lineageCount; i++) {
    const l = lineages[i];
    if (l == null) continue;
    if (l.has(its, its.depth)) l.isValid = false;
    else lineages[left++] = l;
  }
  lineageCount = left;
}

/** What few shapes have */
class RareInShape {
  twin: Shape | null = null;
  /** For others, if `twin` is for errors */
  otherTwin: Shape | null = null;
  /** Of a prototype: `rootShape`, if that has been asked for. */
  below: Shape | null = null;
  /** Of a root: something inherits from an object that has begun with it. */
  hasHeirs = false;
  /** Of a root: see `leaveToProto`. */
  left: Set<Shape> | null = null;
  others: Passing | null = null;
  lastOther: Shape | null = null;
  /** The one among `others` that leads to it */
  elder: Shape | null = null;
  /** See series.ts */
  supply: Supply | null = null;
  beside: Summary | null = null;
  stem: Stem | null = null;
  refused: u32 = 0;
  /** What was `permitted` in the shapes that it replaces */
  written: u32 = 0;
  /** What JSON has before each value */
  heads: Lasting<BigUint64Array> = NO_HEADS;
  moved: Shape | null = null;
  /** How many properties they have been seen to get there */
  reachedBelow: u8 = 0;
  lessSlot: i32 = -1;
  lessShape: Shape | null = null;
  /** Of a root: the last stage of what `new` makes. */
  final: u16 = 0;
  /** Whether a `Fitted` can have its last property without a field. Null: it has not been asked. */
  isBeside: boolean | null = null;
  /** By slot: the numbers of the fields of a `Fitted`. */
  fields: Fixed<u16> = NO_FIELDS;
  /** For a `Fitted` at that stage which has properties beside its fields. By slot: one more than which of the fields has it, or 0. */
  placedFor: u16 = 0;
  places: Fixed<u16> = NO_FIELDS;
  /** The stage that the last property takes such an object to from that one, or 0. */
  comesFrom: u16 = 0;
  goesTo: u16 = 0;
  held: FieldSeen | null = null;
  like: Shape | null = null;
  lastBorn: u16 = 0;
  /** See `sortOf`. */
  sort: u32 = 0;
  /** See `leftOver`. */
  isLeftOver = false;
  witness: Weak<JSObject> | null = null;
  witnessedAt: number = 0;
  fitEpoch: u32 = 0;
  passed: u32 = 0;
  looks: u32 = 0;
  lookedAfter: u32 = 0;
  demand: Demand | null = null;
}

/** For more room than `new` gives */
class Demand {
  private often: u32 = 0;
  private last: u32;
  /** Plaits do not count what they make. */
  private uncounted: u32 = 0;
  private heap: number = 0;
  constructor(private since: u32) {
    this.last = since;
  }

  /** One object in so many has it, or it accounts for half that share of all that is allocated. */
  isHigh(begun: u32, oneIn: int): boolean {
    if (begun !== this.last) {
      this.last = begun;
      const made = (begun - this.since) >>> 0;
      if (made > 4096) [this.since, this.often] = [(begun - (made >> 1)) >>> 0, this.often >> 1];
      return ++this.often * oneIn >= Math.max(made, 24);
    }
    if ((++this.uncounted & 63) !== 0) return false;
    const more = heapMade() - this.heap;
    this.heap += more;
    return more < 64 * 96 * 2 * oneIn;
  }
}

const OFTEN_FULL = 32;
const USUAL_SHAPE = new RareInShape();

/** By the room for which they stand: how many have been given out */
const badges = new Uint16Array(32);
export const PINNED = 128;

export class Shape implements Alone {
  /** By slot: see labels.ts. */
  readonly labels: Inline<Uint16Array, 32> = new Uint16Array(32);
  lineage: Lineage = NO_LINEAGE;
  /** Belongs to one object, and grows in place. */
  isDict = false;
  /** It does so as well while the one object that has it is being made, and nothing else knows of either. */
  isGrowing = false;
  hasIndices = false;
  private spread: u8 = 0;
  private marks: u8 = 0;
  /** A property has been given another value. */
  hasChanged = false;
  /** It may have properties that are not configurable. */
  hasFixed = false;
  other: u8 = 0;
  /** For objects that have more to say about their properties than the shape does. Ordinary objects never get it. */
  isSpecial = false;
  /** It is what arrays start with, or has grown from that by nothing that iterating or copying looks up. */
  isKin = false;
  /** Its table belongs to another. */
  isReplaced = false;
  /** See stems.ts */
  stems: i32 = 0;
  /** By slot, modulo 32: somebody remembers that it is all right to write to it. */
  permitted: u32 = 0;
  /** When `length` and `Symbol.iterator` were last found to be what typed arrays come with. */
  typedEpoch: u32 = 0;
  /** When `instanceof` was last found to go by the slot of `prototype`. */
  instanceEpoch: u32 = 0;
  prototypeSlot: u16 = 0;
  /** No other has it. 0: none yet. */
  badge: u16 = 0;
  /** For those whose properties may be elsewhere */
  otherBadge: u16 = 0;
  private next: Shape | null = null;
  /** What storing to that name has led to, and when: see `keyEpochs`. */
  usualName: JS = null;
  usualNext: Shape | null = null;
  usualEpoch: u32 = 0;
  /** Of a root: how much its objects have needed, if they had to grow. Of others: how often that was with this shape. */
  room: u8 = 0;
  /** See `familyOf`: for how many members `hasSurprised` holds. */
  surprises: u8 = 0;
  /** How many objects have got a badge late, and `PINNED` if plaits make some that have it at once */
  awards: u8 = 0;
  /** Of a dictionary: how often its properties have been listed as they are. */
  listings: u8 = 0;
  /** The next shape that adds the same key to the same parent with other attributes. */
  private sibling: Shape | null = null;
  summary: Summary | null = null;
  lead: Lead | null = null;
  /** When nothing was last found to stand in the way of writing `heads`. */
  headsEpoch: u32 = 0;
  /** How code that was compiled ahead of time knows it. 0: it does not. */
  layout: u32 = 0;
  /** The stage of a `Fitted` that has this shape. 0: none. */
  stage: u16 = 0;
  /** Of a root: how many objects have been made that are not fitted. */
  begun: u32 = 0;
  /** By generation. */
  family1: Family | null = null;
  family2: Family | null = null;
  family3: Family | null = null;
  family4: Family | null = null;
  private aside: RareInShape = USUAL_SHAPE;
  readonly hash: u16 = nextHash();
  /** No other has this as well as the same ten low bits of the hash. So tables can know it without keeping it alive. */
  readonly serial: u32 = thousands;

  constructor(
    readonly proto: JSObject | null,
    /** The nearest of the shapes that lead to it. For what `with` has just returned that is `parent`, and stays so. */
    public above: Shape | null,
    public table: Table,
    /** The number of slots that are in use. */
    public count: u32,
  ) {}

  /** 0 if it cannot have one */
  askForBadge(): u16 {
    return (this.badge ||= this.newBadge(Math.min(this.count, 31)));
  }

  badgeToPin(): u16 {
    this.awards |= PINNED;
    return this.askForBadge();
  }

  askForOtherBadge(): u16 {
    return (this.otherBadge ||= this.newBadge(0));
  }

  private newBadge(room: Int<0, 31>): u16 {
    return this.isDict || this.isGrowing || this.isSpecial || badges[room] === 2047 ? 0 : ((++badges[room] << 5) | room) & 0xffff;
  }

  get isOutgrown(): boolean {
    return (this.marks & 1) !== 0;
  }

  set isOutgrown(is: boolean) {
    if (is) this.marks |= 1;
  }

  /** A plait that knows it has met an object with one more property. */
  get growsLate(): boolean {
    return (this.marks & 2) !== 0;
  }

  set growsLate(does: boolean) {
    if (does) this.marks |= 2;
  }

  /** A plait has not expected it. */
  get hasSurprised(): boolean {
    return (this.marks & 4) !== 0;
  }

  set hasSurprised(has: boolean) {
    if (has) this.marks |= 4;
  }

  /** An object that has had it may have another one now. */
  get isLeft(): boolean {
    return (this.marks & 8) !== 0;
  }

  set isLeft(is: boolean) {
    if (is) this.marks |= 8;
  }

  /** A plait counts on that not being so. */
  get stem(): Stem | null {
    return this.aside.stem;
  }

  set stem(it: Stem | null) {
    this.more().stem = it;
  }

  get isTrusted(): boolean {
    return (this.marks & 16) !== 0;
  }

  set isTrusted(is: boolean) {
    if (is) this.marks |= 16;
  }

  /** Nothing else has it. */
  get isOfErrors(): boolean {
    return (this.marks & 128) !== 0;
  }

  set isOfErrors(is: boolean) {
    if (is) this.marks |= 128;
  }

  /** Of a family: more than once. */
  get hasDisappointed(): boolean {
    return (this.marks & 64) !== 0;
  }

  disappoint(): void {
    this.marks |= 32 + ((this.marks & 32) << 1);
  }

  /** With one key less */
  get parent(): Shape | null {
    const above = this.above;
    return above === null || above.count + 1 === this.count ? above : this.split(this.count - 1);
  }

  /** What leads to it and has that many keys, or else the root. */
  upTo(count: int): Shape {
    let s: Shape = this;
    for (let up = s.above; up !== null && s.count > count; up = s.above) s = up.count < count ? s.split(count) : up;
    return s;
  }

  /** Makes the one that has been left out. */
  private split(count: int): Shape {
    "use noinline";
    const from = this.above!, made = from.grownTo(this.table, count), rare = from.aside, key = this.table.keys[from.count] as Key;
    for (let i = from.count; i < count; i++) made.note(this.table.keys[i] as Key, this.flagsAt(i));
    if (from.next === this) from.next = made;
    else if (rare.others?.find(key) === this) rare.others!.add(made);
    if (rare.lastOther === this) rare.lastOther = made;
    made.isCountedOn = this.isCountedOn;
    made.isLeft = true;
    made.next = this;
    return (this.above = made);
  }

  private grownTo(table: Table, count: int): Shape {
    "use inline";
    const made = new Shape(this.proto, this, table, count);
    made.hasIndices = this.hasIndices;
    made.hasFixed = this.hasFixed;
    made.other = this.other;
    made.isKin = this.isKin;
    made.isSpecial = this.isSpecial;
    made.isOfErrors = this.isOfErrors;
    made.hasChanged = this.hasChanged;
    made.lineage = this.lineage;
    return made;
  }

  private note(key: Key, flags: u8): void {
    "use inline";
    this.hasIndices ||= indexOfKey(key) >= 0 || key === symSeries;
    this.hasFixed ||= (flags & P.Configurable) === 0;
    noteOther(this, key);
    if (typeof key !== "string" || key === "constructor") this.isKin = false;
  }

  /** Who misses it has another look at once. */
  loseLayout(): void {
    if (this.layout !== 0 && this.rare.looks !== 0) this.more().looks = 0;
    this.layout = 0;
  }

  /** While it `isGrowing` */
  extend(key: Key, flags: u8): void {
    this.table.add(key, flags);
    this.count++;
    this.note(key, flags);
    this.layout = 0;
    this.summary = this.lead = null;
  }

  /** `with` has made it just now. */
  canGrow(): boolean {
    const above = this.above;
    return above !== null && (above.next === this || above.rare.others?.find(this.table.keys[above.count] as Key) === this);
  }

  get rare(): Readonly<RareInShape> {
    "use inline";
    return this.aside;
  }

  /** To write to */
  more(): RareInShape {
    if (this.aside === USUAL_SHAPE) this.aside = new RareInShape();
    return this.aside;
  }

  find(key: Key): i32 {
    const slot = this.table.find(key);
    return slot < this.count ? slot : -1;
  }

  findText(text: string): i32 {
    const slot = this.table.findText(text);
    return slot < this.count ? slot : -1;
  }

  flagsAt(slot: int): u8 {
    return this.table.flags[slot];
  }

  special(): Shape {
    "use open";
    if (this.isSpecial) return this;
    noteUnusual();
    return this.count > 0 ? this : this.twinOfOthers();
  }

  ofErrors(): Shape {
    if (this.isSpecial || this.count > 0) return this;
    const isNew = this.rare.twin === null, twin = this.twin();
    twin.isOfErrors = isNew;
    return twin;
  }

  /** The first that has been asked for */
  twin(): Shape {
    return this.rare.twin ?? (this.more().twin = this.newTwin());
  }

  private twinOfOthers(): Shape {
    "use noinline";
    const twin = this.twin();
    return twin.isOfErrors ? (this.more().otherTwin ??= this.newTwin()) : twin;
  }

  private newTwin(): Shape {
    const twin = new Shape(this.proto, null, new Table(), 0);
    twin.isSpecial = true;
    twin.lineage = this.lineage;
    twin.other = otherBelow(this.proto);
    return twin;
  }

  /** The shapes that have been made from it stay good, but they are not found again. */
  forgetSuccessors(): void {
    const all: Shape[] = [this];
    for (let s = all.pop(); s !== undefined; s = all.pop()) {
      const rare = s.aside;
      for (const made of [rare.twin, rare.otherTwin, s.next, s.sibling]) if (made !== null) all.push(made);
      if (rare.others !== null) all.push(...rare.others.all());
      s.next = s.sibling = s.usualNext = s.usualName = s.summary = s.lead = null;
      if (rare === USUAL_SHAPE) continue;
      rare.lastOther = rare.moved = rare.lessShape = rare.supply = rare.beside = rare.others = null;
      rare.lessSlot = -1;
    }
  }

  /** For who would like to keep it, but not what it leads to. False if that lasts. */
  leaveToProto(): boolean {
    const proto = this.proto;
    if (this.isDict) return true;
    if (proto === null || proto === firstRealm.objectProto || proto === firstRealm.arrayProto || proto === firstRealm.functionProto) return false;
    const slot = proto.shape.find(symRootShape);
    if (slot >= 0) return ((proto.slot(slot) as Shape).more().left ??= new Set<Shape>()).add(this), true;
    let last = proto;
    for (let at = proto.shape.proto; at !== null; at = at.shape.proto) last = at;
    return last !== firstRealm.objectProto;
  }

  ofArrays(): Shape {
    this.isKin = true;
    return this;
  }

  setLineage(l: Lineage): void {
    this.lineage = l;
    for (const twin of [this.rare.twin, this.rare.otherTwin]) if (twin !== null) twin.lineage = l;
  }

  get deleted(): u32 {
    return this.table.deleted;
  }

  /** An object has got it whose slots were not within it. */
  private get isSpread(): boolean {
    return (this.spread & 1) !== 0;
  }

  get hasSpread(): boolean {
    return this.isSpread;
  }

  /** See series.ts */
  get hasSeries(): boolean {
    return this.count > 0 && this.table.keys[0] === symSeries;
  }

  /** A plait counts on there being none, or has met one. */
  get isCountedOn(): boolean {
    return (this.spread & 2) !== 0;
  }

  set isCountedOn(is: boolean) {
    if (is) this.spread |= 2;
  }

  noteSpread(): void {
    if (this.isSpread) return;
    this.spread |= 1;
    if (this.isCountedOn) dropPlaitsWithin(this);
  }

  leave(): void {
    if (this.isLeft) return;
    this.isLeft = true;
    if (this.isTrusted) dropPlaitsTrusting(this);
  }

  /** Of a dictionary */
  hasOneMore(): void {
    "use inline";
    this.count++;
    this.layout = this.listings = 0;
    this.summary = null;
  }

  /** All objects with it that can have their slots within them do. */
  get isCompact(): boolean {
    for (let s: Shape | null = this; s !== null; s = s.above) if (s.isSpread || s.isDict) return false;
    return true;
  }

  get successor(): Shape | null {
    const next = this.next;
    return next === null ? null : this.stepTo(next);
  }

  /** Where all get to, if there is only one way */
  get end(): Shape | null {
    let at: Shape = this;
    for (let next = at.successor; next !== null; next = at.successor) {
      if (at.rare.others !== null || next.sibling !== null) return null;
      at = next;
    }
    return at;
  }

  get isLast(): boolean {
    return this.next === null && !this.isDict;
  }

  private firstWith(key: Key): Shape | null {
    "use inline";
    const first = this.next;
    if (first === null) return null;
    if (first.table.keys[this.count] === key) return this.stepTo(first);
    const rare = this.aside;
    if (rare.others === null) return null;
    if (rare.lastOther?.table.keys[this.count] !== key) rare.lastOther = rare.others.find(key);
    const other = rare.lastOther;
    return other !== null ? this.stepTo(other) : null;
  }

  private stepTo(next: Shape): Shape {
    "use inline";
    if (next.count !== this.count + 1) return next.split(this.count + 1);
    if (next.isGrowing) next.isGrowing = false;
    return next;
  }

  /** What `with` has made before. */
  followedBy(key: Key, flags: u8): Shape | null {
    let s = this.firstWith(key);
    while (s !== null && s.flagsAt(this.count) !== flags) s = s.sibling;
    return s;
  }

  with(key: Key, flags: u8): Shape {
    const first = this.firstWith(key);
    for (let s = first; s !== null; s = s.sibling) if (s.flagsAt(this.count) === flags) return s;
    this.leave();
    const table = this.table.keys.length === this.count ? this.table : this.table.prefix(this.count);
    table.add(key, flags);
    const made = this.grownTo(table, this.count + 1);
    made.note(key, flags);
    if (first !== null) {
      made.sibling = first.sibling;
      first.sibling = made;
      made.more().elder = first;
    } else if (this.next === null) {
      this.next = made;
    } else {
      (this.more().others ??= new Passing(this.count)).add(made);
    }
    return made;
  }

  /** Whether to keep an object that gets a computed name as a dictionary. The way is made once somebody else asks for it. */
  turnsAway(key: Key): boolean {
    if (this.isDict || this.firstWith(key) !== null) return false;
    const before = this.rare.refused;
    return (this.more().refused = (before | (1 << ((hashOfKey(key) >>> 10) & 31))) >>> 0) !== before;
  }

  /** For what is made with it, and would get that much */
  roomToGrow(planned: int): int {
    if (this.above === null) return 0;
    if (this.count === 1 || (this.room !== OFTEN_FULL && this.count < planned)) return this.successor?.roomToGrow(planned) ?? 0;
    return this.room === OFTEN_FULL ? Math.max(Math.min(this.table.keys.length, Math.max(this.count + 4, Math.min(2 * this.count, 16))), this.count + 1) : 0;
  }

  /** `had`: what the object has been made with. Negative if it has outgrown that before. */
  needs(room: u8, had: int): void {
    let root: Shape = this;
    while (root.above !== null) root = root.above;
    if (root !== this && had === this.count && this.room < OFTEN_FULL) this.room++;
    if (root.proto === null || root.room >= room) return;
    if (root.begun === 0) return void (root.room = room);
    if (had < root.room || (had >= 4 && !(root.more().demand ??= new Demand((root.begun - 1) >>> 0)).isHigh(root.begun, had < 8 ? 8 : 2))) return;
    root.room = had < 8 ? Math.max((had + 2) & 14, 4) : room;
    if (had >= 4) root.more().demand = new Demand(root.begun);
  }

  /** Objects tend to get a few more properties than their constructor gives them, which is `given`. */
  needsMoreThan(given: u32): void {
    const reached = this.table.keys.length;
    if (this.isDict || reached <= given || reached > 64 || 2 * reached > 3 * given) return;
    let root: Shape = this;
    while (root.above !== null) root = root.above;
    if (root.proto !== null && (root.room < given || (root.room === given && 4 * reached <= 5 * given))) root.room = reached;
  }

  /** What the other keys lead to. Null if that is not worth finding out. */
  less(slot: int): Shape | null {
    if (this.isDict) return null;
    if (slot === this.count - 1 && this.parent !== null) return this.parent;
    const isAgain = slot === this.rare.lessSlot;
    if (isAgain && (this.rare.lessShape !== null || this.count > 64)) return this.rare.lessShape;
    const from = this.count <= 16 || isAgain ? this.upTo(slot) : this;
    let made: Shape | null = from.count === slot ? from : null;
    for (let i = slot + 1; made !== null && i < this.count; i++) made = made.with(this.table.keys[i] as Key, this.flagsAt(i));
    this.more().lessSlot = slot | 0;
    return (this.more().lessShape = made);
  }

  /** Likewise, if that key had been added with these flags. */
  withFlags(slot: int, flags: u8): Shape | null {
    const from = this.count <= 32 && !this.isDict ? this.upTo(slot) : this;
    let made: Shape | null = from.count === slot ? from : null;
    for (let i = slot; made !== null && i < this.count; i++) made = made.with(this.table.keys[i] as Key, i === slot ? flags : this.flagsAt(i));
    return made;
  }

  /** Takes the property out of an object of this shape, if that is the last one, or the one that the last such object has lost. */
  losesAgain(o: Loose, key: JS): boolean {
    "use inline";
    const last = this.isLeft && this.above?.count === this.count - 1 ? this.table.keys[this.count - 1] : EMPTY;
    const isLast = typeof last === "string" && isSameWord(last, key);
    const less = isLast ? this.above : this.rare.lessShape, slot = isLast ? this.count - 1 : this.rare.lessSlot;
    if (less === null || this.table.consulted !== 0 || (this.flagsAt(slot) & P.Configurable) === 0) return false;
    const lost = this.table.keys[slot];
    if (typeof lost !== "string" || !isSameWord(lost, key)) return false;
    o.closeGap(slot, less);
    return true;
  }

  /** What is left without the last property, if that has the name and can go without further ado, or `NO_SHAPE` */
  withoutLast(o: Roomy, name: string): Shape {
    "use inline";
    const { above, table } = this, last = (this.count - 1) >>> 0;
    if (above === null || above.count !== last || !this.isLeft || table.consulted !== 0 || !isInside(last, table.keys.length)) return rarely(), NO_SHAPE;
    const key = table.keys[last];
    if (o.flags !== O.Extensible || this.hasFixed || (o.slots !== o.inline && !above.isSpread)) return rarely(), NO_SHAPE;
    return typeof key === "string" && isSameWord(key, name) ? above : (rarely(), NO_SHAPE);
  }

  /** The keys that are enumerable and no symbols, in order */
  names(): Key[] {
    const names: Key[] = [];
    for (let i = 0; i < this.count; i++) {
      const key = this.table.keys[i];
      if ((typeof key === "string" || typeof key === "number") && (this.table.flags[i] & P.Enumerable) !== 0) names.push(key);
    }
    return this.hasIndices ? sortedKeys(names) : names;
  }

  /** Some property that scripts can see has one of them. */
  hasAny(attributes: u8): boolean {
    for (let i = 0; i < this.count; i++) {
      const key = this.table.keys[i];
      if ((this.flagsAt(i) & attributes) !== 0 && key !== EMPTY && !(key instanceof JSSymbol && key.isPrivate)) return true;
    }
    return false;
  }

  /** A new shape that can be shared. */
  without(attributes: u8): Shape {
    const made = new Shape(this.proto, null, this.table.prefix(this.count), this.count);
    made.isSpecial = this.isSpecial;
    made.hasChanged = this.hasChanged;
    made.hasIndices = this.hasIndices;
    made.hasFixed = true;
    made.other = this.other;
    for (let i = 0; i < this.count; i++) {
      const key = made.table.keys[i];
      if (!(key instanceof JSSymbol && key.isPrivate)) made.table.flags[i] &= ~attributes;
    }
    return made;
  }

  /** A shape that no cache knows. */
  /** The same properties below another prototype. Null the first time, which may be the only one. */
  movedBelow(proto: JSObject | null): Shape | null {
    let s = this.rare.moved;
    if (s === null || s.proto !== proto) {
      this.more().moved = rootShape(proto);
      return null;
    }
    while (s.count < this.count) s = s.with(this.table.keys[s.count] as Key, this.flagsAt(s.count));
    const reached = Math.min(Math.max(s.table.keys.length, rootShape(proto).room), 65);
    if (reached > this.rare.reachedBelow) this.reachesBelow(reached);
    return (this.more().moved = s);
  }

  private reachesBelow(reached: u8): void {
    this.more().reachedBelow = reached;
    if (this.count <= 8 || reached > 64 || 2 * reached > 3 * this.count) return;
    let root: Shape = this;
    while (root.above !== null) root = root.above;
    if (root.proto !== null && root.room < reached) root.room = reached;
  }

  permit(slot: int): void {
    this.permitted = (this.permitted | (1 << slot)) >>> 0;
  }

  isWritten(slot: int): boolean {
    return (((this.permitted | this.rare.written) >>> slot) & 1) !== 0;
  }

  asDict(proto: JSObject | null): Shape {
    this.leave();
    const made = new Shape(proto, null, this.isDict ? this.table : this.table.prefix(this.count), this.count);
    if ((this.permitted | this.rare.written) !== 0) made.more().written = (this.permitted | this.rare.written) >>> 0;
    made.isDict = made.hasFixed = true;
    made.isSpecial = this.isSpecial;
    made.isOfErrors = this.isOfErrors;
    made.hasChanged = this.hasChanged;
    made.hasIndices = this.hasIndices;
    made.other = this.other;
    this.isReplaced = this.isDict;
    return made;
  }
}

export const NO_SLOTS: Fixed<JS> = fixed<JS>(0, undefined);
export const NO_SHAPE = new Shape(null, null, new Table(), 0);
export const nullProtoShape = new Shape(null, null, new Table(), 0);
export const proxyShape = new Shape(null, null, new Table(), 0);
export const seriesShape = new Shape(null, null, new Table(), 0);
seriesShape.isSpecial = true;
export const symSeries = new JSSymbol("series");
symSeries.isPrivate = true;
/** Where a prototype keeps the shape of the empty objects that inherit from it. */
const symRootShape = new JSSymbol("root shape");
symRootShape.isPrivate = true;
/** Who consults an object about this hears if it gets another prototype. */
export const symAbove = new JSSymbol("above");

export class Epochs {
  /** Changes when a prototype gains, loses or changes a property. */
  protos: u32 = 1;
  /** Some prototype may have an element, so a hole cannot be assumed to be undefined. */
  indexedProtos = false;
  /** The same for what has `Series` */
  aboveSeries = false;
}
export const epochs = new Epochs();

/** What a getter of the host may find at hand */
export const enum Peek {
  Nothing,
  Aborted,
  Hash,
  Host,
  Hostname,
  Href,
  Method,
  Ok,
  Pathname,
  Port,
  Protocol,
  Redirected,
  RequestHeaders,
  RequestUrl,
  ResponseHeaders,
  ResponseUrl,
  Search,
  SearchParams,
  Size,
  Status,
  StatusText,
  Type,
}

/** An object does not become a dictionary so soon by properties whose names are in the source. */
export const MOST_NAMED = 1024;
export const named: { key: Key } = { key: "" };

export function protosHaveElements(): void {
  if (!epochs.indexedProtos) dropPlaits("arrays inherit elements");
  epochs.indexedProtos = epochs.aboveSeries = shielding.hides = true;
  breakPromise(INDEXED_PROTOS);
}

export const KINDS_OF_KEYS = 1024;
/** By the hash of a key: it changes with what is inherited under such keys. */
export const keyEpochs = new Uint32Array(KINDS_OF_KEYS);
/** The caches that depend on that. */
const dependent = fixed<Cache | null>(KINDS_OF_KEYS, null);
let dependents = 0;

export function hashOfName(name: string | JSSymbol): u32 {
  "use inline";
  return typeof name === "string" ? hashIfKnown(name) : name.hash;
}

export function bitOf(hash: u32): u32 {
  "use inline";
  return (1 << ((hash >>> 10) & 31)) >>> 0;
}

function bitOfName(name: string | JSSymbol): u32 {
  return bitOf(hashOfName(name));
}

/** What has been found out about `key` from `start` up to `holder` is about to be remembered. */
export function consult(start: JSObject, holder: JSObject | null, key: Key): void {
  if (typeof key === "number") return;
  for (let at: JSObject | null = start; at !== null; at = at.shape.proto) {
    if (at.shape.isDict) at.shape.table.consulted = (at.shape.table.consulted | bitOfName(key)) >>> 0;
    if (at === holder) return;
  }
}

export function dependOnProtos(c: Cache): void {
  if (c.isDependent || typeof c.key === "number") return;
  if (++dependents > 1 << 18) forgetAllKeys();
  const kind = hashOfName(c.key) & (KINDS_OF_KEYS - 1);
  c.isDependent = true;
  c.nextDependent = dependent[kind];
  dependent[kind] = c;
}

/** Null: whichever. */
function forget(kind: Int<0, 1023>, key: Key | null, letsGo: boolean, of: JSObject | null): void {
  keyEpochs[kind]++;
  let c = dependent[kind];
  dependent[kind] = null;
  while (c !== null) {
    const next: Cache | null = c.nextDependent;
    c.isDependent = key !== null ? c.key !== key : letsGo && c.isRelied;
    if (!c.isDependent && c instanceof Heritage) c.clear(), (c.isDependent = true);
    c.nextDependent = c.isDependent ? dependent[kind] : null;
    if (c.isDependent) dependent[kind] = c;
    else (c.other = c.known = NO_SHAPE), c.more?.forget(false);
    if (!c.isDependent && c instanceof Steady) c.holder = NOBODY;
    if (letsGo && c.holder.ownShape !== c.own) (c.holder = NOBODY), (c.value = c.isCrowded ? c.key : undefined);
    if (letsGo && c instanceof Steady) c.steady = null;
    if (!c.isDependent) c.show();
    if (!c.isDependent && c.path !== 0) leavePath(c.path);
    if (!c.isDependent && c.isRelied) noteLetDown(c, of, key !== null);
    if (!c.isDependent && c.isInChain) ofChains.now = (ofChains.now + 1) >>> 0;
    c = next;
  }
}

/** Takes out those that nothing is going to ask. */
export function dropSpent(): void {
  for (let kind = 0; kind < KINDS_OF_KEYS; kind++) {
    let c = dependent[kind];
    dependent[kind] = null;
    while (c !== null) {
      const next: Cache | null = c.nextDependent;
      c.isDependent = !c.isSpent;
      c.nextDependent = c.isDependent ? dependent[kind] : null;
      if (c.isDependent) dependent[kind] = c;
      else c.empty();
      c = next;
    }
  }
}

export function forgetKey(key: Key, of: JSObject | null = null): void {
  if (typeof key !== "number") forget(hashOfName(key) & (KINDS_OF_KEYS - 1), key, false, of);
}

export function forgetAllKeys(letsGo = false, of: JSObject | null = null): void {
  for (let kind = 0; kind < KINDS_OF_KEYS; kind++) forget(kind, null, letsGo, of);
  dependents = 0;
}

export function markAsProto(o: JSObject): void {
  if ((o.flags & O.IsProto) === 0) {
    const above = o.shape.proto;
    if (above !== null && !rootShape(above).rare.hasHeirs) rootShape(above).more().hasHeirs = true;
    o.renewShape();
    notePassing(o);
  }
  o.flags |= o.isExoticAsProto() ? O.IsProto | O.Exotic : O.IsProto;
  o.becameProto();
}

function mayBeNegative(key: Key | Empty): boolean {
  return typeof key === "string" && key.startsWith("-");
}

export function arraysInheritFrom(proto: JSObject | null): void {
  for (let o = proto; o !== null && (o.flags & O.AboveArrays) === 0; o = o.shape.proto) {
    o.flags |= O.AboveArrays;
    if (o.shape.hasIndices || (o.flags & O.Exotic) !== 0 || o.mayHaveElements() || o.shape.table.keys.some(mayBeNegative)) protosHaveElements();
  }
}

export function rootShape(proto: JSObject | null): Shape {
  return proto === null ? nullProtoShape : (proto.shape.rare.below ?? findRootShape(proto));
}

function findRootShape(proto: JSObject): Shape {
  "use noinline";
  const slot = proto.shape.find(symRootShape);
  if (slot >= 0) return (proto.shape.more().below = proto.slot(slot) as Shape);
  const made = new Shape(proto, null, new Table(), 0);
  markAsProto(proto);
  proto.append(symRootShape, made, 0);
  return made;
}

function areSorted(keys: Key[]): boolean {
  let last = -1;
  for (const key of keys) {
    const index = indexOfKey(key), rank = index < 0 ? 4294967296 : index;
    if (rank < last) return false;
    last = rank;
  }
  return true;
}

function sortedKeys(keys: Own<Key[]>): Key[] {
  if (areSorted(keys)) return keys;
  const indices = keys.filter(k => indexOfKey(k) >= 0);
  indices.sort((a, b) => indexOfKey(a) - indexOfKey(b));
  for (const k of keys) if (indexOfKey(k) < 0) indices.push(k);
  return indices;
}

function isOneTooMany(slot: u32, key: Key): boolean {
  "use inline";
  return slot >= 128 ? slot >= MOST_NAMED || key !== named.key : slot >= 8 && typeof key === "number";
}

export abstract class JSObject implements Alone {
  flags: u16 = O.Extensible;

  // ── storage ──

  get shape(): Shape {
    "use inline";
    return this instanceof Loose ? this.ownShape : shapeOfFitted(this);
  }

  slot(i: int): JS {
    "use inline";
    return this instanceof Loose ? this.slots[i] : slotOfFitted(this, i);
  }

  setSlot(i: int, value: JS): void {
    "use inline";
    if (this instanceof Loose) this.slots[i] = value;
    else setSlotOfFitted(this, i, value);
  }

  /** For what a `Fitted` cannot do. */
  storage(): Loose {
    if (!(this instanceof Loose)) return unfit(this);
    noteLeft(this);
    return this;
  }

  /** Null: it may be any, or any of what has come `between` it and its prototype. */
  private changed(key: Key | null, between: Shape | null = null): void {
    if ((this.flags & O.IsProto) !== 0) epochs.protos = (epochs.protos + 1) >>> 0;
    if (between !== null) this.inheritsAlso(between);
    else if (key === null && (this.flags & O.IsProto) !== 0) forgetAllKeys(false, this);
    if (key !== null && typeof key !== "number" && (this.shape.table.consulted & bitOfName(key)) !== 0) forgetKey(key, this);
    if ((this.flags & O.Relied) !== 0) disband(this, key);
    if (!this.shape.table.isAboveSeries || epochs.aboveSeries) return;
    if (key === null ? haveNoElements(this.shape.proto) : typeof key !== "number") return;
    dropPlaits("objects inherit elements");
    epochs.aboveSeries = true;
  }

  /** `key` is not a key of the shape. */
  /** What a getter of the host gives, if that is at hand */
  atHand(what: Peek): JS | Empty {
    return EMPTY;
  }

  append(key: Key, value: JS, flags: u8): void {
    if ((this.flags & O.Virtual) !== 0 && (typeof key === "number" || isOneTooMany(this.shape.count, key))) spellOut(this);
    const s = this instanceof Loose ? this : roomInFitted(this, key, value, flags);
    if (s === null) return;
    const slot = s.ownShape.count;
    const isFull = slot >= s.slots.length;
    if (isFull) s.grow();
    if ((this.flags & O.AboveFunctions) !== 0) othersBelowChange(otherBy(key));
    else if ((this.flags & O.Asked) !== 0) othersBelowChange(otherBy(key) & Other.HasInstance);
    s.slots[slot] = value;
    if (isOneTooMany(slot, key) && !s.ownShape.isDict) s.ownShape = s.ownShape.asDict(s.ownShape.proto);
    const shape = s.ownShape;
    if (shape.isDict) {
      const index = indexOfKey(key), isDense = typeof key === "number" && flags === P.All && shape.table.addedDensely(key);
      if (!isDense) shape.table.add(key, flags);
      shape.hasOneMore();
      shape.hasIndices ||= index >= 0;
      if (!isDense && index >= 0 && ((this.flags & (O.Exotic | O.Virtual)) === 0 || this instanceof JSArray)) shape.table.addedIndex(index);
      noteOther(shape, key);
    } else {
      if (shape.isGrowing) shape.extend(key, flags);
      else s.ownShape = shape.with(key, flags);
      if (isFull) s.ownShape.noteSpread();
    }
    noteProperty(this, slot);
    if ((this.flags & O.IsProto) === 0) return shape.table.consulted !== 0 ? this.changed(key) : undefined;
    if ((this.flags & O.Promised) !== 0 && lacks.has(key)) promiseBroken(this, key);
    if (key !== symRootShape) this.changed(key);
    if ((this.flags & (O.AboveArrays | O.Callable)) !== 0 && (this.flags & O.Constructor) === 0) noteAssigned(this, key, value, flags);
    if ((this.flags & O.AboveArrays) !== 0 && (this.shape.hasIndices || mayBeNegative(key))) protosHaveElements();
  }

  /** To an ordinary object that nobody has seen. Until somebody does, it only gets what this adds, and `hasMore` is false the last time. */
  appendUnseen(key: Key, value: JS, hasMore: boolean): void {
    const before = this.shape;
    if (observing.isClose) before.isGrowing = false;
    const isNew = before.isGrowing || (hasMore && !observing.isClose && !before.isDict && before.followedBy(key, P.All) === null);
    this.append(key, value, P.All);
    if (isNew) this.shape.isGrowing = hasMore && this instanceof PlainObject && this.shape.canGrow();
  }

  setFlags(slot: int, flags: u8): void {
    if (this.shape.flagsAt(slot) === flags) return;
    this.unwatch(slot);
    const shared = (flags & ~(P.All | P.Accessor)) === 0 ? this.shape.withFlags(slot, flags) : null;
    if (shared !== null) {
      this.storage().reshape(shared);
    } else {
      this.renewShape();
      this.shape.table.forgetIndex(slot, false);
      this.shape.table.flags[slot] = flags;
    }
    this.changed(this.shape.table.keys[slot] as Key);
  }

  private unwatch(slot: int): void {
    if ((this.shape.flagsAt(slot) & P.Watched) === 0) return;
    epochs.protos = (epochs.protos + 1) >>> 0;
    const key = this.shape.table.keys[slot] as Key;
    shieldOf(this)?.keep(key, this.slot(slot));
    learnOfReplacing(this, key);
    holdUp(Hold.Methods);
    forgetKey(key, this);
    if ((this.flags & O.IsProto) === 0) restless.add(key);
    this.shape.hasChanged = true;
    if ((this.flags & O.Relied) !== 0) disband(this, key);
    if ((this.flags & O.Promised) !== 0) promiseBroken(this, key);
    noteOverwritten(this, slot);
  }

  /** From now on a write to it counts as a change of a prototype. */
  watch(slot: int): void {
    const shape = this.shape;
    if ((shape.flagsAt(slot) & P.Watched) !== 0) return;
    if (shape.isDict && this instanceof Loose && ((shape.permitted >>> slot) & 1) === 0) shape.loseLayout();
    else this.renewShape();
    this.shape.table.forgetIndex(slot, false);
    this.shape.table.flags[slot] |= P.Watched;
  }

  /** All that has not been seen to change. */
  watchAll(): void {
    this.renewShape();
    const { table, count, hasChanged } = this.shape;
    for (let slot = 0; slot < count; slot++) {
      const key = table.keys[slot];
      if (key === EMPTY || typeof key === "number" || (table.flags[slot] & P.Accessor) !== 0 || (hasChanged && restless.has(key as Key))) continue;
      table.flags[slot] |= P.Watched;
    }
  }

  remove(slot: int): void {
    this.unwatch(slot);
    this.removeUnwatched(slot);
  }

  protected removeUnwatched(slot: int): void {
    const s = this.storage();
    s.slots[slot] = undefined;
    this.changed(s.ownShape.table.keys[slot] as Key);
    const less = s.ownShape.less(slot);
    if (less !== null) s.ownShape.leave();
    if (less !== null) return s.closeGap(slot, less);
    spellOut(this);
    const shape = s.ownShape.asDict(s.ownShape.proto);
    s.ownShape = shape;
    shape.table.forgetIndex(slot, true);
    shape.table.keys[slot] = EMPTY;
    shape.table.deleted++;
    if (shape.deleted <= 8 || shape.deleted * 2 <= shape.count) return;
    const names = shape.table.names;
    s.compact();
    if ((this.flags & O.IsProto) !== 0) forgetAllKeys(false, this);
    else if (this.flags === O.Extensible && this instanceof PlainObject && shape.count <= 8) this.shareAgain(names);
  }

  /** But for what is private, and whatever the attributes are */
  removeAll(): void {
    const s = this.storage(), { count, table, proto, isSpecial } = s.ownShape, left = new Table(), values: JS[] = [];
    for (let i = 0; i < count; i++) {
      const key = table.keys[i];
      if (key instanceof JSSymbol && key.isPrivate) left.add(key, table.flags[i]), values.push(s.slots[i]);
      else if (key !== EMPTY) this.unwatch(i);
    }
    s.slots.fill(undefined);
    values.forEach((v, i) => void (s.slots[i] = v));
    s.ownShape = new Shape(proto, null, left, values.length);
    s.ownShape.isDict = s.ownShape.hasFixed = s.ownShape.hasChanged = true;
    s.ownShape.isSpecial = isSpecial;
    this.changed(null);
  }

  /** All at once */
  recast(shape: Shape, slots: Fixed<JS>): void {
    for (let i = 0; i < this.shape.count; i++) if (this.shape.table.keys[i] !== EMPTY) this.unwatch(i);
    if ((this.flags & O.Promised) !== 0) promiseBroken(this, null);
    this.changed(null);
    const s = this.storage();
    s.slots = slots;
    s.reshape(shape);
  }

  /** Makes the caches that know this object by its shape forget it. */
  renewShape(): void {
    spellOut(this);
    const s = this.storage();
    s.ownShape = s.ownShape.asDict(s.ownShape.proto);
  }

  isRevoked(): boolean {
    return false;
  }

  /** What an exotic object has under that name for as long as it has its shape. Empty if that cannot be said. */
  lasting(key: Key): JS | Empty {
    return EMPTY;
  }

  mayHaveElements(): boolean {
    return false;
  }

  becameProto(): void {}

  /** What inherits from it has to ask its `get`, `set` and `has`. */
  isExoticAsProto(): boolean {
    return false;
  }

  /** What `Object.prototype.toString` calls it. */
  className(): string {
    return "Object";
  }

  // ── the internal methods of the specification ──

  getProto(): JSObject | null {
    return this.shape.proto;
  }

  setProto(proto: JSObject | null): boolean {
    if (proto === this.shape.proto) return true;
    if ((this.flags & O.Guarded) !== 0) staysAsDeclared("its prototype", this);
    if ((this.flags & O.Extensible) === 0) return false;
    for (let p = proto; p !== null && !p.hidesProto(); p = p.shape.proto) if (p === this) return false;
    this.moveBelow(proto);
    return true;
  }

  moveBelow(proto: JSObject | null): void {
    spellOut(this);
    const s = this.storage();
    const other = s.ownShape.other, before = s.ownShape.proto;
    if ((s.ownShape.table.consulted & bitOfName(symAbove)) !== 0) forgetKey(symAbove, this);
    if (s.ownShape.count === 0 && (this.flags & O.IsProto) === 0) {
      s.reshape(s.ownShape.isSpecial ? rootShape(proto).special() : rootShape(proto));
    } else {
      if (proto !== null) markAsProto(proto);
      const isShared = !s.ownShape.isDict && !s.ownShape.isSpecial && (this.flags & O.IsProto) === 0;
      s.reshape((isShared ? s.ownShape.movedBelow(proto) : null) ?? s.ownShape.asDict(proto));
      if (s.ownShape.isSpecial) s.ownShape.other |= otherBelow(proto);
    }
    if ((this.flags & O.AboveFunctions) !== 0) othersBelowChange(otherBelow(proto) & ~other);
    else if ((this.flags & O.Asked) !== 0) othersBelowChange(otherBelow(proto) & Other.HasInstance);
    if (this instanceof JSArray || (this.flags & O.AboveArrays) !== 0) arraysInheritFrom(proto);
    if ((this.flags & O.Promised) !== 0) promiseBroken(this, null);
    if ((this.flags & O.IsProto) !== 0) forgetAnswers();
    if ((this.flags & O.IsProto) !== 0) forgetLineages(this);
    const isBetween = (this.flags & O.IsProto) !== 0 && proto instanceof PlainObject && proto.shape.proto === before && (proto.flags & (O.Exotic | O.Virtual)) === 0 && !proto.shape.isSpecial;
    this.changed(null, isBetween ? proto!.shape : null);
  }

  /** What has been found out further up holds for all other keys, and leads through `from` now. */
  private inheritsAlso(from: Shape): void {
    from.table.consulted = (from.table.consulted | this.shape.table.consulted) >>> 0;
    for (let i = 0; i < from.count; i++) {
      const key = from.table.keys[i];
      if (key !== EMPTY) this.changed(key as Key);
    }
    forget(hashOfName(symHasInstance) & (KINDS_OF_KEYS - 1), null, false, this);
  }

  /** `getProto` is not the ordinary one. */
  /** What is defined on it is kept by another object. */
  passesWritesOn(): boolean {
    return this.hidesProto();
  }

  hidesProto(): boolean {
    return false;
  }

  /** What a proxy stands for. Throws if it is revoked. */
  proxyTarget(): JSObject | null {
    return null;
  }

  /** Throws, if it has its own words for it. */
  explainRefusal(what: string): void {}

  isExtensible(): boolean {
    return (this.flags & O.Extensible) !== 0;
  }

  preventExtensions(): boolean {
    mustBeFreeToClose(this);
    if (!this.restrict(0)) this.renewShape();
    this.flags &= ~O.Extensible;
    return true;
  }

  /** Prevents extensions and clears attributes of all properties, if there is a short way to do it. */
  restrict(attributes: u8): boolean {
    const summary = summaryOf(this);
    if (summary === null || summary.shape.isDict || summary.shape.hasIndices || (this.flags & O.Guarded) !== 0) return false;
    this.storage().reshape(summary.without(attributes));
    this.flags &= ~O.Extensible;
    this.changed(null);
    return true;
  }

  getOwn(key: Key): Prop {
    const slot = this.shape.find(key);
    if (slot < 0) return isGone(this) ? hasBeenGivenUp() : missing();
    const flags = this.shape.flagsAt(slot);
    return (flags & P.Declared) === 0 ? new Prop(this.slot(slot), flags) : asReported(this, slot);
  }

  define(key: Key, desc: Desc): boolean {
    const slot = this.shape.find(key);
    if (slot < 0) {
      if ((this.flags & O.Extensible) === 0) return isGone(this) && hasBeenGivenUp();
      if ((this.flags & O.Guarded) !== 0) {
        if (addedAsField(this, key, desc)) return true;
        mustBeHarmless(this, key);
      }
      const made = fromDesc(desc);
      if (desc.isAccessor()) nameParts(key, desc);
      this.append(key, made.value as JS, made.flags);
      return true;
    }
    if ((this.shape.flagsAt(slot) & P.Declared) !== 0) return defineDeclared(this, slot, desc);
    const after = applyDesc(new Prop(this.slot(slot), this.shape.flagsAt(slot)), desc);
    if (after.value === EMPTY) return false;
    const wasLazy = (this.shape.flagsAt(slot) & P.Accessor) !== 0 && (this.flags & O.IsProto) === 0;
    if (after.value !== this.slot(slot) && !wasLazy) noteOverwritten(this, slot);
    if ((this.shape.flagsAt(slot) & P.Watched) !== 0) shieldOf(this)?.keep(key, this.slot(slot));
    this.setSlot(slot, after.value);
    noteProperty(this, slot);
    this.setFlags(slot, after.flags & ~P.Watched);
    return true;
  }

  /** `define`, after it has been refused */
  impose(key: Atom, value: JS, flags: u8): void {
    if ((this.flags & (O.Exotic | O.Guarded | O.Lazy)) !== 0) return;
    this.renewShape();
    const slot = this.shape.find(key);
    if (slot < 0) return this.append(key, value, flags);
    this.setFlags(slot, flags);
    this.overwrite(slot, value);
  }

  has(key: Key): boolean {
    for (let o: JSObject | null = this; o !== null; o = o.shape.proto) {
      if (o !== this && (o.flags & O.Exotic) !== 0) return o.has(key);
      if (o.hasOwn(key)) return true;
    }
    return false;
  }

  get(key: Key, receiver: JS): JS {
    for (let o: JSObject | null = this; o !== null; o = o.shape.proto) {
      if ((o.flags & (O.Exotic | O.Virtual | O.Lazy)) === 0) {
        const slot = o.shape.find(key);
        if (slot < 0) continue;
        const it = o.slot(slot);
        return (o.shape.flagsAt(slot) & P.Accessor) === 0 ? it : callGetter(it, it instanceof Facet ? o : receiver);
      }
      if (o !== this && (o.flags & O.Exotic) !== 0) return o.get(key, receiver);
      const p = o.getOwn(key);
      if (p.value !== EMPTY) return (p.flags & P.Accessor) === 0 ? p.value : callGetter(p.value, receiver);
    }
    return undefined;
  }

  overwrite(slot: int, value: JS): boolean {
    "use inline";
    const flags = this.shape.flagsAt(slot);
    if ((flags & P.Writable) === 0) return false;
    this.overrule(slot, flags, value);
    return true;
  }

  /** Whether `flags`, which are those of the slot, allow it or not */
  overrule(slot: int, flags: u8, value: JS): void {
    "use inline";
    if ((flags & P.Watched) !== 0) this.setFlags(slot, flags & ~P.Watched);
    noteOverwritten(this, slot);
    this.setSlot(slot, value);
    noteProperty(this, slot);
  }

  set(key: Key, value: JS, receiver: JS): boolean {
    const plain = (this.flags & (O.Exotic | O.Virtual | O.Lazy | O.Guarded)) === 0 && receiver === this;
    const slot = plain ? this.shape.find(key) : 0;
    if (plain && slot >= 0 && this.overwrite(slot, value)) return true;
    for (let o: JSObject | null = slot < 0 ? this.shape.proto : this; o !== null; o = o.shape.proto) {
      if (o !== this && (o.flags & O.Exotic) !== 0) return o.set(key, value, receiver);
      const p = o.getOwn(key);
      if (p.value === EMPTY) continue;
      if ((p.flags & P.Accessor) !== 0) return callSetter(p.value, receiver, value);
      if ((p.flags & P.Writable) === 0) return false;
      break;
    }
    if (!plain) return setOnReceiver(key, value, receiver);
    if ((this.flags & O.Extensible) === 0) return false;
    if (typeof key !== "number" || !putInSeries(this, key, value)) this.append(key, value, P.All);
    return true;
  }

  /** Also if it is not configurable */
  deleteByForce(key: Key): boolean {
    if (!(this instanceof GlobalObject)) this.getOwn(key);
    const slot = this.shape.find(key);
    if (slot >= 0) this.setFlags(slot, this.shape.flagsAt(slot) | P.Configurable);
    return this.delete(key);
  }

  delete(key: Key): boolean {
    const slot = this.shape.find(key);
    if (slot < 0) return !isGone(this) || hasBeenGivenUp();
    if ((this.shape.flagsAt(slot) & P.Declared) !== 0) return !isStiff(this.slot(slot)) && (deletedFromFace(this, key) || staysAsDeclared(describe(keyToValue(key)), this));
    if ((this.shape.flagsAt(slot) & P.Configurable) === 0) return false;
    this.remove(slot);
    return true;
  }

  ownKeys(): Key[] {
    return this.keysInShape();
  }

  /** Indices may be left out. */
  namedKeys(): Key[] {
    return this.ownKeys();
  }

  /** The shape tells what is enumerable, although the object is not an ordinary one. */
  isListedByShape(): boolean {
    return false;
  }

  /** No cache can do what `set` does. */
  storesByItself(): boolean {
    return false;
  }

  keysInShape(): Key[] {
    if (isGone(this)) hasBeenGivenUp();
    const shape = this.shape;
    const names: Key[] = [];
    let symbols = false;
    for (let i = 0; i < shape.count; i++) {
      const k = shape.table.keys[i];
      if (k instanceof JSSymbol) symbols = true;
      else if (k !== EMPTY) names.push(k as Key);
    }
    const keys = shape.hasIndices ? sortedKeys(names) : names.slice();
    for (let i = 0; symbols && i < shape.count; i++) {
      const k = shape.table.keys[i];
      if (k instanceof JSSymbol && !k.isPrivate) keys.push(k);
    }
    return inUsualOrder(this, keys);
  }

  call(self: JS, args: Args): JS {
    throwType(describe(this) + " is not a function");
  }

  construct(args: Args, newTarget: JSObject): JSObject {
    notAConstructor(this);
  }

  // ── shorthands ──

  getProp(key: Key): JS {
    return this.get(key, this);
  }

  /** `Set(O, P, V, true)` */
  setProp(key: Key, value: JS): void {
    if (!this.set(key, value, this)) notAssigned(this, key);
  }

  hasOwn(key: Key): boolean {
    return (this.flags & O.Declared) !== 0 ? this.shape.find(key) >= 0 : this.getOwn(key).value !== EMPTY;
  }

  /** `CreateDataProperty` */
  create(key: Key, value: JS): boolean {
    return this.define(key, dataDesc(value, P.All));
  }

  createOrThrow(key: Key, value: JS): void {
    this.defineOrThrow(key, dataDesc(value, P.All));
  }

  defineOrThrow(key: Key, desc: Desc): void {
    if (!this.define(key, desc)) notDefinable(this, key, desc);
  }

  deleteOrThrow(key: Key): void {
    if (!this.delete(key)) notDeleted();
  }
}

function slotsFor(room: u32): Fixed<JS> {
  "use inline";
  if (room > 9 || room < 3) return fixed<JS>(room, undefined);
  if (room > 5) return room > 7 ? fixed<JS>(9, undefined) : fixed<JS>(7, undefined);
  return room > 3 ? fixed<JS>(5, undefined) : fixed<JS>(3, undefined);
}

/** It can hold anything under any name. */
export class Loose extends JSObject {
  born: u16 = 0;
  slots: Sheds<Fixed<JS>> = NO_SLOTS;
  constructor(public ownShape: Sheds<Shape>) {
    "use open";
    super();
  }

  /** The first two at once, if nobody has taken notice of it yet */
  begin(first: Key, value: JS, second: Key, other: JS, flags: u8): void {
    const shape = this.ownShape;
    if (shape.count > 0 || shape.isDict || (this.flags & (O.IsProto | O.AboveFunctions | O.Asked)) !== 0 || observing.isClose) {
      this.append(first, value, flags);
      return this.append(second, other, flags);
    }
    const next = shape.with(first, flags).with(second, flags);
    if (this.slots.length < 2) this.growInto(next);
    this.slots[0] = value;
    this.slots[1] = other;
    this.ownShape = next;
  }

  /** No more than those have needed that went the same way. An odd number fills a cell. */
  private roomFor(shape: Shape): u32 {
    const has = this.slots.length, most = has < 4 ? 4 : has * 2, known = shape.table.keys.length;
    return ((known > has && known < most ? known : most) | 1) >>> 0;
  }

  /** The old slots may be part of the object, where the collector would go on seeing them. */
  grow(room: u32 = this.roomFor(this.ownShape)): void {
    if (this.slots.length === 0 && this.ownShape.isSpecial) return void (this.slots = fixed<JS>(room, undefined));
    const old = this.slots, usual = Math.max(room & ~1, old.length * 2, 4);
    const had = this instanceof Roomy && old === this.inline ? old.length : -1;
    if (usual <= 16) this.ownShape.needs(Math.min(usual, Math.max(old.length + 2, (this.ownShape.table.keys.length + 1) & ~1)), had);
    else if (this instanceof PlainObject && old === this.inline) this.ownShape.needsMoreThan(old.length);
    const larger = slotsFor(room);
    if (old.length > 12) copyFixed(larger, 0, old, 0, old.length);
    else for (let i = 0; i < old.length; i++) larger[i] = old[i];
    if (had >= 0) old.fill(undefined);
    this.slots = larger;
  }

  /** It becomes a dictionary with room for that many properties. */
  makeRoomFor(count: u32): void {
    if (!this.ownShape.isDict) this.renewShape();
    if (count <= this.slots.length) return;
    this.grow(count);
    this.ownShape.table.expect(count);
  }

  /** It is about to get that shape. */
  growInto(next: Shape, room: u32 = this.roomFor(next)): void {
    this.grow(room);
    next.noteSpread();
  }

  /** Other than by getting more properties */
  reshape(shape: Shape): void {
    this.ownShape.leave();
    this.ownShape = shape;
    if (this instanceof Roomy && this.slots !== this.inline) shape.noteSpread();
  }

  /** `less`: its shape, which `isLeft`, without that slot */
  closeGap(slot: int, less: Shape): void {
    "use inline";
    for (let i = slot; i < less.count; i++) this.slots[i] = this.slots[i + 1];
    this.slots[less.count] = undefined;
    this.ownShape = less;
    if (this instanceof Roomy && this.slots !== this.inline) less.noteSpread();
  }

  compact(): void {
    const table = this.ownShape.table;
    let kept = 0;
    for (let i = 0; i < table.keys.length; i++) {
      if (table.keys[i] === EMPTY) continue;
      table.keys[kept] = table.keys[i];
      table.flags[kept] = table.flags[i];
      this.slots[kept++] = this.slots[i];
    }
    for (let i = kept; i < table.keys.length; i++) this.slots[i] = undefined;
    table.keys.length = kept;
    table.flags.length = kept;
    table.noteNames();
    table.reindex();
    if (table.dense.length > 0) table.condense(table.dense.length);
    this.ownShape.count = kept;
    table.deleted = 0;
  }
}

/** An ordinary object, of a class that the compiler has made from what a profile says of such objects. Its properties are fields with types. */
export class Fitted extends JSObject implements Staged {
  /** It has the shape, and the properties that have no field. At stage 0 these are all. `born` says how many fields came first. */
  spill: Loose | null = null;

  isExoticAsProto(): boolean {
    return (this.flags & O.Guarded) !== 0 && mouldOf(this) === null;
  }
}

/** It has room for its first properties. */
export class Roomy extends Loose {
  readonly inline: Tail<Fixed<JS>, 2>;
  constructor(shape: Shape, room: u32) {
    "use open";
    super(shape);
    this.inline = fixed<JS>(room, undefined);
    this.slots = this.inline;
  }
}

/** An ordinary object. Nothing is derived from it, so that it takes one comparison to tell. */
export class PlainObject extends Roomy implements Badged {
  /** It says which shape the object has, and whether all properties are within. */
  takeBadge(): void {
    "use inline";
    if (!isSpecialized()) award(this, this.dueBadge());
  }

  dueBadge(): u16 {
    "use inline";
    return this.slots === this.inline ? this.ownShape.badge : this.ownShape.otherBadge;
  }

  withBadge(): PlainObject {
    "use inline";
    this.takeBadge();
    return this;
  }

  /** See series.ts */
  spellOut(): void {
    const all = seriesOf(this)!.emptied();
    this.flags &= ~O.Virtual;
    this.renewShape();
    this.removeUnwatched(0);
    for (let i: u32 = 0; i < all.length; i++) if (all[i] !== EMPTY) this.append(i, all[i] as JS, P.All);
  }

  /** What it has had is gone. */
  takeFewSlots(count: u32): void {
    this.slots = count <= this.inline.length ? this.inline : slotsFor(count);
  }

  getOwn(key: Key): Prop {
    const all = typeof key === "number" ? seriesOf(this) : null, own = all === null ? EMPTY : all.element(key as Index);
    return own !== EMPTY ? new Prop(own, P.All) : super.getOwn(key);
  }

  define(key: Key, desc: Desc): boolean {
    const all = typeof key === "number" ? seriesOf(this) : null;
    if (all === null) return super.define(key, desc);
    const old = all.element(key as Index), isUsual = old !== EMPTY ? keepsAll(desc) : (desc.flags & desc.has & P.All) === P.All;
    const value = old === EMPTY || (desc.has & Has.Value) !== 0 ? desc.value : old;
    if (isUsual && !desc.isAccessor() && all.put(key as Index, value)) return true;
    this.spellOut();
    return super.define(key, desc);
  }

  delete(key: Key): boolean {
    const all = typeof key === "number" ? seriesOf(this) : null;
    if (all === null) return super.delete(key);
    if (all.lose(key as Index) && !all.isWorthIt()) this.spellOut();
    return true;
  }

  ownKeys(): Key[] {
    return seriesOf(this)?.indices(this.keysInShape()) ?? this.keysInShape();
  }

  /** If the same few names come and go, as those of events do. `names`: see `Table`, with those that it has lost. */
  shareAgain(names: u32): void {
    const { table, count, proto, hasIndices, isSpecial } = this.ownShape;
    let gone = names & ~table.names;
    for (let i = 0; i < 4; i++) gone &= gone - 1;
    if (gone !== 0 || hasIndices || isSpecial || table.flags.some(flags => flags !== P.All)) return;
    let shape = rootShape(proto);
    for (let i = 0; i < count; i++) shape = shape.with(table.keys[i] as Key, P.All);
    this.reshape(shape);
  }
}

/** To a script it is an ordinary object. */
export abstract class Seeming extends Roomy {
  /** What waits goes on waiting. */
  peekOwn(key: Key): Prop {
    return super.getOwn(key);
  }

  hasOwn(key: Key): boolean {
    return super.getOwn(key).value !== EMPTY;
  }

  isListedByShape(): boolean {
    return true;
  }
}

/** Whether there are any of another kind. */
export const roomy = { areMixed: false };

export function withRoom(root: Shape): PlainObject {
  "use noinline";
  return new PlainObject(root, root.room).withBadge();
}

function keepsAll(desc: Desc): boolean {
  const lacks = (has: u8, flag: u8): boolean => (desc.has & has) !== 0 && (desc.flags & flag) === 0;
  return !lacks(Has.Writable, P.Writable) && !lacks(Has.Enumerable, P.Enumerable) && !lacks(Has.Configurable, P.Configurable);
}

/** Of a built-in object whose methods stay what they were for the code of the host */
export class Shield {
  private readonly originals = new Map<Key, JS>();
  private readonly added = new Set<Key>();
  readonly era: Era = realm.era;

  constructor(
    readonly of: JSObject,
    /** Not only for what stands for native code */
    readonly isForAll: boolean,
  ) {
    of.renewShape();
    const { table, count } = of.shape;
    for (let slot = 0; slot < count; slot++) if (isMethod(of.slot(slot))) table.flags[slot] |= P.Watched;
  }

  keep(key: Key, value: JS): void {
    if (this.originals.has(key) || !isMethod(value)) return;
    this.originals.set(key, value);
    if (!shielding.isNeeded) dropPlaits("a built-in is replaced");
    shielding.isNeeded = true;
  }

  /** What stands for native code does not find data that has been assigned: a careless parser may have let it in. */
  hide(key: Key): void {
    if (this.originals.has(key)) return;
    this.added.add(key);
    if (!shielding.hides) dropPlaits("a built-in prototype has got a property");
    shielding.hides = true;
  }

  isHidden(key: Key): boolean {
    const slot = this.added.has(key) ? this.of.shape.find(key) : -1;
    return slot >= 0 && !isCode(this.of.slot(slot));
  }

  get hides(): boolean {
    return this.added.size > 0;
  }

  original(key: Key): JS {
    return this.originals.get(key);
  }

  replaced(): Key[] {
    return [...this.originals.keys()];
  }

  get isUsed(): boolean {
    return this.originals.size > 0;
  }
}

export const shielding = {
  isNeeded: false,
  hides: false,
  /** For what Bun has made before any script has run */
  isTotal: false,
  all: [] as Shield[],
};

function isMethod(v: JS): boolean {
  return v instanceof NativeFunction || v instanceof Accessor;
}

export function isCode(v: JS | Empty): boolean {
  return v instanceof JSFunction || v instanceof Accessor;
}

/** Of what is shielded, the prototypes of objects, arrays and functions */
function mayHide(o: JSObject): boolean {
  "use inline";
  return isObjectPrototype(o) || o instanceof JSArray || o instanceof JSFunction;
}

function noteAssigned(o: JSObject, key: Key, value: JS, flags: u8): void {
  "use cold";
  if (mayHide(o) && (flags & P.Writable) !== 0 && !(key instanceof JSSymbol) && !isCode(value)) shieldOf(o)?.hide(key);
}

/** What is found there depends on who asks. */
export function isHiddenIn(holder: JSObject | null, key: Key): boolean {
  "use inline";
  return shielding.hides && holder !== null && mayHide(holder) && shieldOf(holder)?.isHidden(key) === true;
}

export function shieldOf(o: JSObject): Shield | undefined {
  return shielding.all.find(it => it.of === o);
}

export class GlobalObject extends Loose {
  getOwn(key: Key): Prop {
    const p = super.getOwn(key);
    if (!(p.value instanceof Deferred)) return p;
    const value = callGetter(p.value, this);
    return p.value instanceof Answered ? new Prop(value, P.All) : super.getOwn(key);
  }

  set(key: Key, value: JS, receiver: JS): boolean {
    const p = super.getOwn(key);
    if (p.value instanceof Deferred && p.value.isWritable && receiver === this) return callSetter(p.value, this, value);
    if (p.value instanceof Deferred && !(p.value instanceof Answered)) callGetter(p.value, this);
    return super.set(key, value, receiver);
  }

  define(key: Key, desc: Desc): boolean {
    const p = super.getOwn(key);
    if (p.value instanceof Answered) {
      const stays = !desc.isAccessor() && keepsAll(desc);
      if (stays) return (desc.has & Has.Value) === 0 || callSetter(p.value, this, desc.value);
      const value = callGetter(p.value, this);
      super.define(key, dataDesc(value, P.All));
      return super.define(key, desc);
    }
    if (p.value instanceof Deferred) callSetter(p.value, this, (desc.has & Has.Value) === 0 || p.value.isMadeFirst ? this.getProp(key) : undefined);
    return super.define(key, desc);
  }

  /** What is deferred stays so. */
  peekOwn(key: Key): Prop {
    return super.getOwn(key);
  }

  isMadeWhenAsked(key: Key): boolean {
    const own = super.getOwn(key).value;
    return own instanceof Deferred && own.isMadeFirst;
  }

  /** In the place of what was deferred. */
  settle(key: Key, desc: Desc): void {
    super.define(key, desc);
  }
}

export class RealmGlobal extends GlobalObject {
  /** It is empty, and no realm has it any more. */
  isRetired = false;
}

/** The global object of another realm */
export abstract class OtherGlobal extends Loose {}

export function callGetter(accessor: JS, receiver: JS): JS {
  if (accessor instanceof Facet) return accessor.mould.valueFor(receiver, accessor.at);
  if (accessor instanceof LegacyAccessor && accessor.appliesTo(receiver)) return accessor.valueFor(receiver);
  const getter = (accessor as Accessor).getter;
  return getter === undefined ? undefined : call0(getter, receiver);
}

export function callSetter(accessor: JS, receiver: JS, value: JS): boolean {
  if (accessor instanceof LegacyAccessor && accessor.appliesTo(receiver)) return false;
  const setter = (accessor as Accessor).setter;
  if (setter === undefined) return accessor instanceof Deaf;
  call1(setter, receiver, value);
  return true;
}

/** The end of `OrdinarySetWithOwnDescriptor`. */
export function setOnReceiver(key: Key, value: JS, receiver: JS): boolean {
  if (!(receiver instanceof JSObject)) return false;
  if (receiver instanceof ProxyObject && receiver.overwrote(key, value)) return true;
  const slot = (receiver.flags & (O.Exotic | O.Virtual | O.Lazy | O.Guarded)) === 0 ? receiver.shape.find(key) : -1;
  if (slot >= 0 && receiver.overwrite(slot, value)) return true;
  const p = receiver.getOwn(key);
  if (p.value === EMPTY) return receiver.create(key, value);
  return (p.flags & P.Writable) !== 0 && receiver.define(key, valueDesc(value));
}

export function fromDesc(desc: Desc): Prop {
  const flags = desc.flags & desc.has & P.All;
  return desc.isAccessor() ? new Prop(new Accessor(desc.getter, desc.setter), flags | P.Accessor) : new Prop(desc.value, flags);
}

/** `ValidateAndApplyPropertyDescriptor` for a property that exists: what it becomes, or `missing()` if it may not. */
export function applyDesc(current: Prop, desc: Desc): Prop {
  const wasAccessor = (current.flags & P.Accessor) !== 0;
  const old = current.value as JS;
  if ((current.flags & P.Configurable) === 0) {
    if ((desc.has & desc.flags & P.Configurable) !== 0) return missing();
    if ((desc.has & (desc.flags ^ current.flags) & P.Enumerable) !== 0) return missing();
    if (wasAccessor ? desc.isData() : desc.isAccessor()) return missing();
    if (old instanceof Accessor) {
      if ((desc.has & Has.Get) !== 0 && desc.getter !== old.getter) return missing();
      if ((desc.has & Has.Set) !== 0 && desc.setter !== old.setter) return missing();
    } else if ((current.flags & P.Writable) === 0) {
      if ((desc.has & desc.flags & P.Writable) !== 0) return missing();
      if ((desc.has & Has.Value) !== 0 && !sameValue(desc.value, old)) return missing();
    }
  }
  const flags = ((current.flags & ~desc.has) | (desc.flags & desc.has)) & P.All;
  if (desc.isAccessor()) {
    const getter = (desc.has & Has.Get) !== 0 ? desc.getter : old instanceof Accessor ? old.getter : undefined;
    const setter = (desc.has & Has.Set) !== 0 ? desc.setter : old instanceof Accessor ? old.setter : undefined;
    return new Prop(new Accessor(getter, setter), (flags & ~P.Writable) | P.Accessor);
  }
  if (!wasAccessor) return new Prop((desc.has & Has.Value) !== 0 ? desc.value : old, flags);
  return desc.isData() ? new Prop(desc.value, flags) : new Prop(old, flags | P.Accessor);
}
