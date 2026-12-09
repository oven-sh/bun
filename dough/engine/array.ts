"use dough";
import { contact, EMPTY, extend, fixed, hasRoomFor, heldAsInt32, hiddenAt, hide, isClear, isProfiled, isSpecialized, makeRoom, pushHidden, reveal } from "dough";
import { appendStretch, lodge, weak } from "dough";
import { applyDesc, Args, Desc, epochs, Has, indexOfKey, JSObject, Loose, keyOfInt, missing, NO_SHAPE, NO_SLOTS, O, P, Prop, Shape } from "./index.ts";
import { DoubleArray, INDEXED_PROTOS, isOrdinary, JSSymbol, noteUnusual, promises, realm, rootShape, throwRange, toNumber, toUint32 } from "./index.ts";
import { askedFor, conventions, hasBeenGivenUp, isGone, loans, staysAsDeclared, symIterator } from "./index.ts";
import { READ_ONLY, shapeForArguments, throwType } from "./index.ts";
import { borrowForWalk, definedInNative, isNativeArray, itemOfNative, LENGTH, lengthOfNative, mustBeFreeToClose, mustSuitList, resizedNative } from "./index.ts";
import { seriesOf, setInCrowd, TypedArray } from "./index.ts";
import { Glossary } from "./builtins/words.ts";
import type { JS, Key } from "./index.ts";

const MOST_HOLES = 1 << 25;
export const MOST_ELEMENTS = 1 << 28;

/** Before `elems` gets that long. */
export function checkRoom(length: int): void {
  if (length > 1 << 20) checkRoomForMany(length);
}

function checkRoomForMany(length: int): void {
  "use noinline";
  if (length > MOST_ELEMENTS || !hasRoomFor(length * 12)) throwRange("Out of memory");
}

/** The elements of a long array whose front is changing, which would have to be moved each time. */
class Queue {
  head: u32 = 0;
  readsSinceShift: u32 = 0;
  constructor(public items: (JS | Empty)[]) {}

  makeRoomInFront(room: u32): void {
    const end = this.items.length;
    extend(this.items, end + room, EMPTY);
    this.items.copyWithin(this.head + room, this.head, end);
    this.items.fill(EMPTY, this.head, this.head + room);
    this.head += room;
  }
}

const MOST_SHIFTED = 4095;
const symQueue = new JSSymbol("queue");
const symThawed = new JSSymbol("thawed");
symQueue.isPrivate = symThawed.isPrivate = true;

/** The arrays that it makes get their own elements when they need them, until one has. */
export class ArrayLiteral {
  isNeeded = false;
  glossary: Glossary | null = null;
  private wait: u8;
  private number: u16 = 0;

  constructor(
    private readonly items: (JS | Empty)[],
    readonly length: u32,
    /** Gives the elements, if they are not there yet. */
    private unread: ((i: u32) => JS) | null = null,
  ) {
    this.wait = unread !== null || this.items.every(v => typeof v === "string") ? 1 : 16;
  }

  get elems(): View<(JS | Empty)[]> {
    "use inline";
    if (this.unread !== null) this.read();
    return this.items;
  }

  private read(): void {
    "use noinline";
    for (let i = 0; i < this.length; i++) this.items.push(this.unread!(i));
    this.unread = null;
  }

  make(): JSArray {
    "use inline";
    return this.isNeeded || (this.number === 0 && !this.isListed()) ? arrayLike(this.elems) : newArray([]).standFor(this.number, this.length);
  }

  withRoom(more: u16): JSArray {
    const made = newArray([]);
    makeRoom(made.elems, this.length + more);
    appendStretch(made.elems, this.elems, 0, this.length);
    return made;
  }

  /** What `make` gives only stands for it. */
  get isSpared(): boolean {
    "use inline";
    return !this.isNeeded && this.number !== 0;
  }

  standIn(shape: Shape): JSArray {
    "use inline";
    return new JSArray(shape, []).standFor(this.number, this.length);
  }

  /** For one array that has had the elements. `number`: of one that is no longer needed, or 0. */
  standInFor(it: JSArray, number: u16): u16 {
    this.glossary = new Glossary(this.items);
    if (number !== 0) literals[number - 1] = this;
    it.standFor((this.number = number || literals.push(this) & 0xffff), this.length);
    return this.number;
  }

  private isListed(): boolean {
    "use noinline";
    if (--this.wait > 0) return false;
    this.isNeeded = literals.length === 65535;
    if (!this.isNeeded) this.number = literals.push(this) & 0xffff;
    return !this.isNeeded;
  }
}

const literals: ArrayLiteral[] = [];
const retired = weak<JSArray>(256), homes = new Uint16Array(256);
let lastRetired: u8 = 0;

const enum Held {
  Plainly,
  InQueue,
  /** After those that have been shifted out. `pause` has how many, and above that how often it has been read since. */
  Hidden,
  InLiteral,
  InMatch,
  InDoubles,
  /** See originals.ts. */
  Aside,
  /** See image.ts. */
  Unknown,
  /** See borrowed.ts. */
  Natively,
  /** And the length is fixed. */
  Fast,
  /** In an array without holes that is the first property, and that no script gets hold of. */
  Frozen,
}

/** Arrays inherit no elements. */
export function haveNothingAbove(): boolean {
  "use inline";
  return (isProfiled() && isClear(promises.broken, INDEXED_PROTOS)) || !epochs.indexedProtos;
}

export const MOST_LODGED = 6;

export class JSArray extends Loose {
  /** `elems` is empty. The elements are properties like any other, unless they are held elsewhere. A prototype is always so. */
  sparse = false;
  private held: Held = Held.Plainly;
  /** How often it does without a queue, so that going to and fro costs little. Or the number of the literal. */
  private pause: u16 = 2;
  sparseLength: u32 = 0;

  /** `shape` is `special()`. */
  constructor(
    /** A special one. */
    shape: Shape,
    public elems: Lodging<(JS | Empty)[]>,
  ) {
    "use inline";
    "use open";
    super(shape);
    this.flags = O.Extensible | O.Virtual;
  }

  get length(): u32 {
    return this.sparse ? this.lengthAside() : this.elems.length;
  }

  private lengthAside(): u32 {
    "use inline";
    if (!isSpecialized() && this.isUnknown) contact();
    return this.sparseLength === LENGTH && this.isNative ? lengthOfNative(this) : this.sparseLength;
  }

  get isNative(): boolean {
    return this.held === Held.Natively;
  }

  /** It is simple. */
  leaveToNative(): (JS | Empty)[] {
    this.sparseLength = LENGTH;
    this.held = Held.Natively;
    this.sparse = true;
    return this.emptied();
  }

  emptied(): (JS | Empty)[] {
    if (this.elems.length <= MOST_LODGED) {
      const few = this.elems.slice();
      this.elems = [];
      return few;
    }
    const items = this.elems;
    this.elems = [];
    return items;
  }

  takeFromNative(items: Own<(JS | Empty)[]>): void {
    this.elems = items;
    this.sparseLength = 0;
    this.held = Held.Plainly;
    this.sparse = false;
  }

  get isUnknown(): boolean {
    return this.held === Held.Unknown;
  }

  /** It is empty. */
  setUnknown(yes: boolean): void {
    this.held = yes ? Held.Unknown : Held.Plainly;
    this.sparse = yes;
  }

  /** For a script. */
  get shownLength(): u32 {
    "use inline";
    if (!this.sparse) return this.elems.length;
    return isGone(this) ? hasBeenGivenUp() : this.lengthAside();
  }

  get lengthIsFixed(): boolean {
    return this.held >= Held.Fast;
  }

  get isFrozen(): boolean {
    "use inline";
    return this.held === Held.Frozen;
  }

  /** It is frozen. */
  thawed(): JSArray {
    "use inline";
    return this.slots[0] as JSArray;
  }

  /** False if that takes the general procedure. */
  freeze(): boolean {
    if (this.isFrozen) return true;
    if (this.ownShape !== realm.arrayShape || (this.flags & (O.IsProto | O.Guarded | O.Pinned)) !== 0 || !this.isSimple() || this.elems.includes(EMPTY)) return false;
    const items = this.emptied();
    this.sparseLength = items.length;
    this.slots = fixed<JS>(1, newArray(items).staying());
    this.ownShape.leave();
    this.ownShape = realm.frozenShape ??= realm.arrayShape.with(symThawed, 0).without(0);
    this.flags &= ~O.Extensible;
    this.held = Held.Frozen;
    this.sparse = true;
    return true;
  }

  private spellOut(): boolean {
    const all = this.thawed();
    this.held = Held.Fast;
    this.renewShape();
    this.removeUnwatched(0);
    for (let i = 0; i < all.elems.length; i++) this.append(keyOfInt(i), orUndefined(all.elems[i]), P.Enumerable);
    return false;
  }

  get hasDoubles(): boolean {
    return this.held === Held.InDoubles;
  }

  holdDoubles(does: boolean): void {
    this.held = does ? Held.InDoubles : Held.Plainly;
    this.sparse = does;
  }

  standFor(literal: u16, length: u32): JSArray {
    "use inline";
    "use open";
    this.sparse = true;
    this.held = Held.InLiteral;
    this.pause = literal;
    this.sparseLength = length;
    return this;
  }

  protected standForMatch(length: u32): void {
    "use inline";
    this.sparse = true;
    this.held = Held.InMatch;
    this.sparseLength = length;
  }

  protected standsForMatch(): boolean {
    "use inline";
    return this.held === Held.InMatch;
  }

  protected groups(): (JS | Empty)[] {
    return [];
  }

  get mayRetire(): boolean {
    return !this.sparse && this.pause === 2 && this.flags === (O.Extensible | O.Virtual) && this.ownShape === realm.arrayShape && literals.length < 65535;
  }

  staying(): JSArray {
    this.pause = 3;
    return this;
  }

  /** It gets its elements back when they are needed. */
  retire(): void {
    const length = this.elems.length, at = (lastRetired = (lastRetired + 1) & 255);
    if ((retired[at]?.glossary ?? null) !== null) return;
    retired[at] = this;
    homes[at] = new ArrayLiteral(this.emptied(), length).standInFor(this, homes[at]);
  }

  get glossary(): Glossary | null {
    "use inline";
    return this.held === Held.InLiteral ? literals[this.pause - 1].glossary : null;
  }

  comesBack(): boolean {
    return this.glossary !== null && this.copyLiteral();
  }

  /** What has its elements, if it has yet to copy them. */
  literal(): ArrayLiteral | null {
    return this.held === Held.InLiteral && !epochs.indexedProtos ? literals[this.pause - 1] : null;
  }

  /** Reading, writing and appending elements cannot run code or fail. */
  isSimple(): boolean {
    "use inline";
    if (!this.sparse) return haveNothingAbove();
    noteUnusual();
    return !this.isFrozen && this.endQueue() && !epochs.indexedProtos;
  }

  private isElsewhere(): boolean {
    return this.held !== Held.Plainly && this.held !== Held.Fast;
  }

  goesByShape(): boolean {
    return this.sparse && !this.isElsewhere();
  }

  get hasBeenShifted(): boolean {
    return this.held === Held.InQueue || this.held === Held.Hidden;
  }

  get isAside(): boolean {
    return this.held === Held.Aside;
  }

  /** It is simple. */
  putAside(loan: u16): void {
    const items = this.emptied();
    this.sparseLength = items.length;
    loans[loan].items = items;
    this.held = Held.Aside;
    this.sparse = true;
    this.pause = loan;
  }

  private takeBack(): boolean {
    const loan = loans[this.pause];
    askedFor(loan);
    const items = loan.items;
    loan.items = [];
    this.elems = items;
    this.held = Held.Plainly;
    this.sparse = false;
    this.pause = 0;
    return true;
  }

  fixLength(): void {
    this.makeSparse();
    this.held = Held.Fast;
  }

  /** Whatever goes through it finds something to ask for. */
  empty(): void {
    this.sparseLength = this.elems.length + 1;
    this.elems = [];
    this.sparse = true;
    this.held = Held.Fast;
  }

  /** Null if it is none, or if the prototypes have a say. */
  private queue(): Queue | null {
    if (epochs.indexedProtos) this.endQueue();
    if (this.held !== Held.InQueue) return null;
    const last = this.slots[this.ownShape.count - 1];
    return last instanceof Queue ? last : (this.slots[this.ownShape.find(symQueue)] as Queue);
  }

  private startQueue(): Queue {
    const items = this.emptied();
    const queue = new Queue(items);
    this.append(symQueue, queue, 0);
    this.held = Held.InQueue;
    this.sparse = true;
    this.sparseLength = queue.items.length;
    return queue;
  }

  private copyLiteral(): boolean {
    const literal = literals[this.pause - 1];
    literal.isNeeded = true;
    this.elems = literal.elems.slice();
    this.held = Held.Plainly;
    this.sparse = false;
    this.pause = literal.glossary === null ? 2 : 3;
    return true;
  }

  private makeGroups(): boolean {
    this.elems = this.groups();
    this.held = Held.Plainly;
    this.sparse = false;
    return true;
  }

  /** False if the elements were not held elsewhere. */
  private endQueue(): boolean {
    "use noinline";
    if (this.isUnknown) contact();
    if (this.held === Held.InLiteral) return this.copyLiteral();
    if (this.held === Held.Aside) return this.takeBack();
    if (this.held === Held.InMatch) return this.makeGroups();
    if (this.held === Held.Hidden) return this.reveal();
    if (this.isFrozen) return this.spellOut();
    if (isPacked(this)) return this.unpack();
    if (this.held !== Held.InQueue) return false;
    const slot = this.shape.find(symQueue);
    const queue = this.slots[slot] as Queue;
    this.removeUnwatched(slot);
    const items = queue.items;
    queue.items = [];
    items.copyWithin(0, queue.head);
    items.length = this.sparseLength;
    this.elems = items;
    this.held = Held.Plainly;
    this.sparse = false;
    this.pause = 16;
    return true;
  }

  private reveal(): boolean {
    const head = this.pause & MOST_SHIFTED;
    reveal(this.elems, (head + this.sparseLength) >>> 0);
    this.elems.copyWithin(0, head);
    this.elems.length = this.sparseLength;
    this.held = Held.Plainly;
    this.sparse = false;
    this.pause = 16;
    return true;
  }

  private hidden(i: u32): Prop {
    const found = new Prop(i < this.sparseLength ? hiddenAt(this.elems, ((this.pause & MOST_SHIFTED) + i) >>> 0, false) : EMPTY, P.All);
    if (this.pause > MOST_SHIFTED * 8) this.reveal();
    else this.pause += MOST_SHIFTED + 1;
    return found;
  }

  private queued(queue: Queue, i: u32): Prop {
    const found = new Prop(i < this.sparseLength ? queue.items[queue.head + i] : EMPTY, P.All);
    if (++queue.readsSinceShift > 8 + (this.sparseLength >>> 5)) this.endQueue();
    return found;
  }

  /** Empty if that takes the general procedure. */
  shift(): JS | Empty {
    "use inline";
    return !this.sparse && this.elems.length < 128 && this.isSimple() ? this.shiftFew() : this.shiftMany();
  }

  /** Empty if more than its elements would change. */
  shiftQuietly(): JS | Empty {
    return (!this.sparse || this.held === Held.Hidden) && this.length < MOST_SHIFTED * 2 ? this.shift() : EMPTY;
  }

  private shiftFew(): JS {
    "use noinline";
    if (this.elems.length >= 40 && this.pause === 0) return this.shiftMany() as JS;
    if (this.elems.length >= 40) this.pause--;
    return orUndefined(this.elems.shift());
  }

  private shiftMany(): JS | Empty {
    "use noinline";
    const head = this.pause & MOST_SHIFTED;
    if (this.held !== Held.Hidden || epochs.indexedProtos || this.sparseLength <= 8 + (head >> 1) || head === MOST_SHIFTED) {
      return this.shiftSlowly();
    }
    this.pause = head + 1;
    this.sparseLength--;
    return orUndefined(hiddenAt(this.elems, head, true));
  }

  private hide(): JS | Empty {
    this.sparseLength = this.elems.length;
    hide(this.elems);
    this.held = Held.Hidden;
    this.sparse = true;
    this.pause = 0;
    return this.shiftMany();
  }

  private shiftSlowly(): JS | Empty {
    "use noinline";
    let queue = this.queue();
    if (queue === null) {
      if (!this.isSimple()) return EMPTY;
      if (this.elems.length < 40) return orUndefined(this.elems.shift());
      if (this.elems.length < MOST_SHIFTED * 2) return this.hide();
      queue = this.startQueue();
    }
    const first = queue.items[queue.head];
    queue.items[queue.head++] = EMPTY;
    queue.readsSinceShift = 0;
    if (--this.sparseLength < Math.max(queue.head, 16)) this.endQueue();
    return orUndefined(first);
  }

  /** `splice(0, count)`. Null if that takes moving the elements. */
  takeFront(count: u32): JSArray | null {
    let queue = this.queue();
    if (queue === null) {
      if (!this.isSimple()) return null;
      if (count >= 16 && count * 2 >= this.elems.length) return this.handOverFront(count);
      if (this.elems.length < count + 128) return null;
      queue = this.startQueue();
    }
    const end = queue.head + count;
    const taken = newArray(queue.items.slice(queue.head, end));
    queue.items.fill(EMPTY, queue.head, end);
    queue.head = end;
    queue.readsSinceShift = 0;
    this.sparseLength -= count;
    if (this.sparseLength < Math.max(end, 32)) this.endQueue();
    return taken;
  }

  private handOverFront(count: u32): JSArray {
    const items = this.emptied();
    this.elems = items.slice(count);
    items.length = count;
    return newArray(items);
  }

  /** False if that takes moving the elements. */
  unshift(values: Args): boolean {
    let queue = this.queue();
    if (queue === null) {
      if (!this.isSimple() || this.elems.length < 128) return false;
      if (this.pause > 0) {
        this.pause--;
        return false;
      }
      queue = this.startQueue();
    }
    checkRoom(this.sparseLength + values.length);
    if (queue.head < values.length) queue.makeRoomInFront(values.length + Math.min(this.sparseLength >> 1, 1 << 22));
    queue.head -= values.length;
    for (let i = 0; i < values.length; i++) queue.items[queue.head + i] = values.at(i);
    queue.readsSinceShift = 0;
    this.sparseLength += values.length;
    return true;
  }

  /** `splice` by moving what is in front. Null if that is not much less. */
  spliceNearFront(start: u32, count: u32, items: Args): JSArray | null {
    if (this.length < 4096 || (start + count) * 16 > this.length) return null;
    let queue = this.queue();
    if (queue === null) {
      if (!this.isSimple()) return null;
      if (this.pause > 0) {
        this.pause--;
        return null;
      }
      queue = this.startQueue();
    }
    const more = items.length - count;
    checkRoom(this.sparseLength + more);
    if (queue.head < more) queue.makeRoomInFront(more + Math.min(this.sparseLength >> 1, 1 << 22));
    const from = queue.head, to = from - more;
    const taken = newArray(queue.items.slice(from + start, from + start + count));
    queue.items.copyWithin(to, from, from + start);
    if (to > from) queue.items.fill(EMPTY, from, to);
    for (let i = 0; i < items.length; i++) queue.items[to + start + i] = items.at(i);
    queue.head = to;
    queue.readsSinceShift = 0;
    this.sparseLength += more;
    if (this.sparseLength < to) this.endQueue();
    return taken;
  }

  /** Empty if it is no queue. */
  popOffQueue(): JS | Empty {
    const queue = this.queue();
    if (queue === null) return EMPTY;
    const last = queue.items.pop();
    if (--this.sparseLength < 32) this.endQueue();
    return orUndefined(last);
  }

  /** False if it is no queue, or a long one. */
  pushQuietly(value: JS): boolean {
    if (this.held === Held.Hidden && this.sparseLength < MOST_SHIFTED * 4 && !epochs.indexedProtos) {
      pushHidden(this.elems, ((this.pause & MOST_SHIFTED) + this.sparseLength++) >>> 0, value);
      return true;
    }
    const queue = this.queue();
    if (queue === null || queue.items.length >= 0x1000000) return false;
    queue.items.push(value);
    this.sparseLength++;
    return true;
  }

  /** False if it is no queue. */
  pushOnQueue(values: Args): boolean {
    if (values.length === 1 && this.pushQuietly(values.at(0))) return true;
    const queue = this.queue();
    if (queue === null) return false;
    checkRoom(queue.items.length + values.length);
    for (let i = 0; i < values.length; i++) queue.items.push(values.at(i));
    this.sparseLength += values.length;
    return true;
  }

  makeSparse(): void {
    if (this.sparse && !this.endQueue()) return;
    this.sparse = true;
    this.sparseLength = this.elems.length;
    this.renewShape();
    for (let i = 0; i < this.elems.length; i++) {
      const v = this.elems[i];
      if (v !== EMPTY) this.append(keyOfInt(i), v, P.All);
    }
    this.elems = [];
  }

  becameProto(): void {
    this.makeSparse();
  }

  mayHaveElements(): boolean {
    return this.isNative;
  }

  /** How many of the `most` places after `i`, going by `step`, are holes, as is known without running code. */
  private mayInheritElements(): boolean {
    for (let o = this.shape.proto; o !== null; o = o.shape.proto) if ((o.flags & O.Exotic) !== 0 || o.shape.hasIndices || o.mayHaveElements()) return true;
    return false;
  }

  holesAfter(i: int, step: Int<-1, 1>, most: int): int {
    if (!this.sparse || this.isElsewhere() || (epochs.indexedProtos && this.mayInheritElements())) return 0;
    const shape = this.shape;
    for (let k = 1; k <= Math.min(most, shape.count); k++) if (shape.find(keyOfInt(i + k * step)) >= 0) return k - 1;
    let least = most;
    for (let slot = 0; slot < shape.count; slot++) {
      const key = shape.table.keys[slot];
      const at = key === EMPTY ? -1 : indexOfKey(key as Key);
      if (at >= 0 && (at - i) * step > 0) least = Math.min(least, (at - i) * step - 1);
    }
    return least;
  }

  /** Undoes `makeSparse` if it can. */
  makeDense(): void {
    if (!this.sparse || this.endQueue()) return;
    if (this.lengthIsFixed || (this.flags & (O.Extensible | O.IsProto)) !== O.Extensible || this.sparseLength > MOST_ELEMENTS) return;
    const old = this.shape;
    const slots = this.slots;
    const isElement = (slot: int): boolean => old.table.keys[slot] !== EMPTY && indexOfKey(old.table.keys[slot] as Key) >= 0;
    for (let i = 0; i < old.count; i++) if (isElement(i) && old.flagsAt(i) !== P.All) return;
    checkRoom(this.sparseLength);
    extend(this.elems, this.sparseLength, EMPTY);
    this.sparse = false;
    this.ownShape.leave();
    this.ownShape = rootShape(old.proto).special();
    this.slots = NO_SLOTS;
    for (let i = 0; i < old.count; i++) {
      const key = old.table.keys[i];
      if (isElement(i)) this.elems[indexOfKey(key as Key)] = slots[i];
      else if (key !== EMPTY) this.append(key as Key, slots[i], old.flagsAt(i));
    }
  }

  className(): string {
    return "Array";
  }

  preventExtensions(): boolean {
    mustBeFreeToClose(this);
    this.makeSparse();
    return super.preventExtensions();
  }

  getOwn(key: Key): Prop {
    if (typeof key === "number" && !this.sparse) return key < this.elems.length ? new Prop(this.elems[key], P.All) : missing();
    if (key === "length" && !isGone(this)) return new Prop(this.length, this.lengthIsFixed && (this.flags & O.Pinned) === 0 ? 0 : P.Writable);
    if (typeof key !== "number" || !this.isElsewhere()) return super.getOwn(key);
    if (this.isNative) return new Prop(itemOfNative(this, key), P.All);
    if (this.isFrozen) return new Prop(this.thawed().getOwn(key).value, P.Enumerable);
    if (this.held === Held.Hidden && !epochs.indexedProtos) return this.hidden(key);
    if (this.isAside && key < this.sparseLength) return new Prop(loans[this.pause].items[key], P.All);
    const queue = this.queue();
    if (queue !== null) return this.queued(queue, key);
    this.endQueue();
    return this.getOwn(key);
  }

  /** There are enough elements at the end to make up for that many holes after them. */
  private outweighs(holes: int): boolean {
    let found = 0;
    for (let i = Math.max(this.elems.length - holes, 0); i < this.elems.length; i++) if (this.elems[i] !== EMPTY) found++;
    return found * 8 >= holes;
  }

  /** False if an element could not be deleted. */
  resize(length: u32): boolean {
    if (this.sparse) this.endQueue();
    const holes = length - this.elems.length;
    if (length > MOST_ELEMENTS || (holes > MOST_HOLES && !this.outweighs(holes))) this.makeSparse();
    if (!this.sparse) {
      if (length < this.elems.length) this.elems.length = length;
      else checkRoom(length), extend(this.elems, length, EMPTY);
      return true;
    }
    if (this.sparseLength - length <= this.shape.count) {
      while (this.sparseLength > length) {
        if (!super.delete(keyOfInt(this.sparseLength - 1))) return false;
        this.sparseLength--;
      }
    } else {
      for (const k of super.ownKeys().reverse()) {
        const i = indexOfKey(k);
        if (i < length || super.delete(k)) continue;
        this.sparseLength = i + 1;
        return false;
      }
    }
    this.sparseLength = length;
    if (length <= 1024 && this.held === Held.Plainly && this.flags === (O.Extensible | O.Virtual) && this.shape.proto === realm.arrayProto) this.closeUp();
    return true;
  }

  /** If it has nothing but elements */
  private closeUp(): void {
    const { count, table } = this.ownShape, elems: (JS | Empty)[] = [];
    for (let i = 0; i < count; i++) if (table.keys[i] !== EMPTY && (typeof table.keys[i] !== "number" || table.flags[i] !== P.All)) return;
    extend(elems, this.sparseLength, EMPTY);
    for (let i = 0; i < count; i++) if (table.keys[i] !== EMPTY) elems[indexOfKey(table.keys[i] as Key)] = this.slots[i];
    this.recast(realm.arrayShape, NO_SLOTS);
    this.elems = elems;
    this.sparse = false;
  }

  private defineLength(desc: Desc): boolean {
    let length = this.length;
    if ((desc.has & Has.Value) !== 0) {
      length = toUint32(desc.value);
      if (length !== toNumber(desc.value)) throwRange("Invalid array length");
    }
    const after = applyDesc(this.getOwn("length"), new Desc(desc.has, desc.flags, length, desc.getter, desc.setter));
    if (after.value === EMPTY) return false;
    if (this.isNative && resizedNative(this, length)) return true;
    const done = this.resize(length);
    if ((after.flags & P.Writable) === 0) this.fixLength();
    return done;
  }

  define(key: Key, desc: Desc): boolean {
    if ((this.flags & O.Pinned) !== 0) mustSuitList(this, key, desc);
    if (key === "length") return this.defineLength(desc);
    const i = indexOfKey(key);
    if (i < 0) return super.define(key, desc);
    if (this.isNative && definedInNative(this, i as u32, desc)) return true;
    if (!this.sparse || this.endQueue()) {
      const n = this.elems.length;
      const exists = i < n && this.elems[i] !== EMPTY;
      const stated = desc.has & P.All;
      const plain = !desc.isAccessor() && (desc.flags & stated) === stated && (exists || stated === P.All);
      if (plain && i < n) {
        if ((desc.has & Has.Value) !== 0 || !exists) this.elems[i] = desc.value;
        return true;
      }
      if (plain && (i - n <= 1024 || i < 65536 || (i < MOST_ELEMENTS && this.outweighs(i - n)))) {
        checkRoom(i);
        extend(this.elems, i, EMPTY);
        this.elems.push(desc.value);
        return true;
      }
      this.makeSparse();
    }
    if (i >= this.sparseLength && this.lengthIsFixed) return false;
    if (!super.define(key, desc)) return false;
    if (i >= this.sparseLength) this.sparseLength = i + 1;
    const count = this.shape.count;
    const isFilling = count * 8 >= this.sparseLength || (count >= 4096 && count === i + 1);
    if ((count & (count - 1)) === 0 && count >= 64 && isFilling) this.makeDense();
    return true;
  }

  delete(key: Key): boolean {
    if (this.isNative && indexOfKey(key) >= 0) return indexOfKey(key) >= this.length || staysAsDeclared("this array in that way");
    if (typeof key !== "number" || (this.sparse && !this.endQueue())) return key !== "length" && super.delete(key);
    if (key < this.elems.length) this.elems[key] = EMPTY;
    return true;
  }

  namedKeys(): Key[] {
    const keys = super.ownKeys();
    keys.unshift("length");
    return keys;
  }

  ownKeys(): Key[] {
    if (!this.isFrozen) this.endQueue();
    const holder = readable(this);
    const keys: Key[] = [];
    for (let i = 0; i < holder.elems.length; i++) if (holder.elems[i] !== EMPTY) keys.push(keyOfInt(i));
    for (let i = 0; this.isNative && i < this.length; i++) keys.push(keyOfInt(i));
    let done = false;
    for (const k of super.ownKeys()) {
      if (!done && indexOfKey(k) < 0) {
        keys.push("length");
        done = true;
      }
      keys.push(k);
    }
    if (!done) keys.push("length");
    return keys;
  }

  push(value: JS): void {
    "use inline";
    if (!this.sparse && this.elems.length < MOST_ELEMENTS) this.elems.push(value);
    else createIndex(this, this.length, value);
  }
}

/** To read its elements from. */
export function readable(a: JSArray): JSArray {
  "use inline";
  return a.isFrozen ? a.thawed() : a;
}

export function isFrozenArray(v: JS): v is JSArray {
  "use inline";
  return v instanceof JSArray && v.isFrozen;
}

export function isPacked(o: JS): o is DoubleArray {
  return o instanceof DoubleArray && o.hasDoubles;
}

export function orUndefined(v: JS | Empty): JS {
  return v === EMPTY ? undefined : v;
}

/** They begin with their elements inside. */
export class ArrayOf2 extends JSArray implements Lodges {
  private readonly room: Inline<Lasting<(JS | Empty)[]>, 2>;
  constructor(shape: Shape, length: u32, a: JS | Empty, b: JS | Empty) {
    "use inline";
    super(shape, []);
    this.room = [a, b];
    lodge(this.elems, this.room, length);
  }
}

export class ArrayOf4 extends JSArray implements Lodges {
  private readonly room: Inline<Lasting<(JS | Empty)[]>, 4>;
  constructor(shape: Shape, length: u32, a: JS | Empty, b: JS | Empty, c: JS | Empty, d: JS | Empty) {
    "use inline";
    super(shape, []);
    this.room = [a, b, c, d];
    lodge(this.elems, this.room, length);
  }
}

export class ArrayOf6 extends JSArray implements Lodges {
  private readonly room: Inline<Lasting<(JS | Empty)[]>, 6>;
  constructor(shape: Shape, length: u32, a: JS | Empty, b: JS | Empty, c: JS | Empty, d: JS | Empty, e: JS | Empty, f: JS | Empty) {
    "use inline";
    super(shape, []);
    this.room = [a, b, c, d, e, f];
    lodge(this.elems, this.room, length);
  }
}

export function newArray(elems: Own<(JS | Empty)[]>): JSArray {
  "use open";
  return new JSArray(realm.arrayShape, elems);
}

/** If that is few */
export function withRoomFor(count: int, shape: Shape = realm.arrayShape): JSArray {
  "use inline";
  return isSpecialized() || count === 0 || count > MOST_LODGED ? new JSArray(shape, []) : lodged(shape, count, 0);
}

function lodged(shape: Shape, room: int, holes: u32): JSArray {
  "use inline";
  if (room <= 2) return new ArrayOf2(shape, holes, EMPTY, EMPTY);
  return room <= 4 ? new ArrayOf4(shape, holes, EMPTY, EMPTY, EMPTY, EMPTY) : new ArrayOf6(shape, holes, EMPTY, EMPTY, EMPTY, EMPTY, EMPTY, EMPTY);
}

export function arrayLike(items: (JS | Empty)[], from: int = 0, to: int = items.length): JSArray {
  "use inline";
  if (isSpecialized() || from < 0 || to <= from || to > items.length || to - from > MOST_LODGED) return newArray(items.slice(from, to));
  return lodgedLike(items, from, to);
}

function lodgedLike(items: (JS | Empty)[], from: int, to: int): JSArray {
  const count = (to - from) >>> 0, at = (i: int): JS | Empty => (from + i < to ? items[from + i] : EMPTY);
  if (count <= 2) return new ArrayOf2(realm.arrayShape, count, items[from], at(1));
  if (count <= 4) return new ArrayOf4(realm.arrayShape, count, items[from], items[from + 1], items[from + 2], at(3));
  return new ArrayOf6(realm.arrayShape, Math.min(count, 6), items[from], items[from + 1], items[from + 2], items[from + 3], items[from + 4], at(5));
}

export function newPair(first: JS | Empty, second: JS | Empty): JSArray {
  "use open";
  if (!isSpecialized()) return new ArrayOf2(realm.arrayShape, 2, first, second);
  const pair = newArray([]);
  makeRoom(pair.elems, 2);
  pair.elems.push(first);
  pair.elems.push(second);
  return pair;
}

/** In what has just been copied from that stretch. They are looked for there: a wide load would have to wait for the stores. */
export function closeHoles(elems: (JS | Empty)[], first: u32, source: (JS | Empty)[], from: u32 = 0, to: int = source.length): void {
  const end = Math.min(to, source.length);
  let holes = 0;
  for (let i = from; i < end; i++) holes |= source[i] === EMPTY ? 1 : 0;
  if (holes !== 0) for (let i = first; i < elems.length; i++) if (elems[i] === EMPTY) elems[i] = undefined;
}

/** `to` is not beyond the end. */
export function copyBetween(all: (JS | Empty)[], from: int, to: int): (JS | Empty)[] {
  "use inline";
  if (from >= to || to - from > 4) return all.slice(from, to);
  const last = to - 1, some = [all[from], all[Math.min(from + 1, last)], all[Math.min(from + 2, last)], all[last]];
  for (let left = 4 + from - to; left > 0; left--) some.pop();
  return some;
}

export function withoutHoles(a: JSArray): JSArray {
  const elems = copyBetween(a.elems, 0, a.elems.length);
  closeHoles(elems, 0, a.elems);
  return newArray(elems);
}

export function arrayOf(values: JS[]): JSArray {
  const a = newArray([]);
  for (const v of values) a.elems.push(v);
  return a;
}

/** `ArrayCreate` */
export function newArrayOfLength(length: number, shape: Shape): JSArray {
  if (length > 4294967295) throwRange("Array length must be a positive integer of safe magnitude.");
  return holes((0 + length) as u32, shape.special());
}

export function holes(length: u32, shape: Shape): JSArray {
  "use inline";
  if (!isSpecialized() && length !== 0 && length <= MOST_LODGED) return lodged(shape, length, length);
  return length <= 32 ? new JSArray(shape, new Array<JS | Empty>(length).fill(EMPTY)) : manyHoles(length, shape);
}

function manyHoles(length: u32, shape: Shape): JSArray {
  "use noinline";
  if (length <= MOST_HOLES) return checkRoom(length), new JSArray(shape, new Array<JS | Empty>(length).fill(EMPTY));
  const a = new JSArray(shape, []);
  a.resize(length);
  return a;
}

/** `o` has `length` places for elements, and using them cannot run code or fail. */
export function isSimpleArray(o: JS, length: int): o is JSArray {
  borrowForWalk(o);
  return o instanceof JSArray && o.isSimple() && o.elems.length === length;
}

function inheritedElement(o: JSObject, i: int): JS | Empty {
  if (o instanceof DoubleArray && i < o.doubles.length) return o.doubles[i];
  if (isPacked(o) && !epochs.indexedProtos) return EMPTY;
  if (isFrozenArray(o) && i < o.sparseLength) return o.thawed().elems[i];
  if (o instanceof JSArray && o.isSimple()) return i < o.elems.length ? o.elems[i] : EMPTY;
  const all = epochs.aboveSeries ? null : seriesOf(o);
  if (all !== null && i >= 0 && i < MOST_ELEMENTS) return all.element(i);
  const key = keyOfInt(i), own = isNativeArray(o) && i >= 0 && i < LENGTH ? itemOfNative(o, i) : elementAsProperty(o, key);
  return own !== EMPTY ? own : o.has(key) ? o.getProp(key) : EMPTY;
}

/** Empty unless its shape has it, with a value. */
export function elementAsProperty(o: JSObject, key: Key): JS | Empty {
  if (o instanceof ArgumentsObject) return o.element(key);
  const all = typeof key === "number" ? seriesOf(o) : null;
  if (all !== null) return all.element(key as u32);
  if (typeof key === "number" && o instanceof TypedArray) return o.reaches(key) ? o.at(key) : EMPTY;
  if (typeof key === "number" && o instanceof StringObject) return key < o.value.length ? o.value[key] : EMPTY;
  if (!(o instanceof JSArray ? o.goesByShape() : isOrdinary(o))) return EMPTY;
  const slot = o.shape.find(key);
  return slot >= 0 && (o.shape.flagsAt(slot) & (P.Accessor | P.Declared)) === 0 ? o.slot(slot) : EMPTY;
}

/** `HasProperty`, then `Get`. Empty if there is no such element. */
export function elementAt(o: JSObject, i: int): JS | Empty {
  if (o instanceof JSArray && i < o.elems.length) {
    const v = o.elems[i];
    if (v !== EMPTY) return v;
  }
  return inheritedElement(o, i);
}

export function holesAfter(o: JSObject, i: int, step: Int<-1, 1>, most: int): int {
  return o instanceof JSArray ? o.holesAfter(i, step, most) : 0;
}

/** Calls `visit` for the elements that there are when it gets to them, until it returns true. Returns where that was, or -1. */
export function findElement(o: JSObject, from: int, count: int, step: Int<-1, 1>, visit: (value: JS, i: int) => boolean): int {
  "use inline";
  for (let k = 0; k < count; k++) {
    const i = 0 + from + k * step;
    const v = elementAt(o, i);
    if (v === EMPTY) k += holesAfter(o, i, step, count - 1 - k);
    else if (visit(v, i)) return i;
  }
  return -1;
}

export function eachElement(o: JSObject, from: int, count: int, visit: (value: JS, i: int) => void): void {
  "use inline";
  findElement(o, from, count, 1, (value, i) => {
    visit(value, i);
    return false;
  });
}

/** `CreateDataPropertyOrThrow` */
export function createIndex(o: JSObject, i: int, value: JS): void {
  if (o instanceof JSArray && i < o.elems.length) o.elems[i] = value;
  else if (o instanceof JSArray && i === o.elems.length && !o.sparse && i < MOST_ELEMENTS) o.elems.push(value);
  else o.createOrThrow(keyOfInt(i), value);
}

export function setLength(o: JSObject, length: int): void {
  if (o instanceof JSArray && !o.sparse && length <= o.elems.length) o.elems.length = length;
  else if (o instanceof JSArray && o.lengthIsFixed) throwType(READ_ONLY);
  else if (seriesOf(o) !== null) setInCrowd(o, "length", length, true);
  else o.setProp("length", length);
}

export class StringObject extends Loose {
  constructor(
    shape: Shape,
    readonly value: string,
  ) {
    super(shape.special());
    this.flags = O.Extensible | O.Virtual;
  }

  mayHaveElements(): boolean {
    return this.value.length > 0;
  }

  className(): string {
    return "String";
  }

  private virtual(key: Key): Prop {
    if (typeof key === "number") return key < this.value.length ? new Prop(this.value[key], P.Enumerable) : missing();
    return key === "length" ? new Prop(this.value.length, 0) : missing();
  }

  getOwn(key: Key): Prop {
    const p = this.virtual(key);
    return p.value !== EMPTY ? p : super.getOwn(key);
  }

  define(key: Key, desc: Desc): boolean {
    const p = this.virtual(key);
    return p.value !== EMPTY ? applyDesc(p, desc).value !== EMPTY : super.define(key, desc);
  }

  delete(key: Key): boolean {
    return this.virtual(key).value === EMPTY && super.delete(key);
  }

  ownKeys(): Key[] {
    const keys: Key[] = [];
    for (let i = 0; i < this.value.length; i++) keys.push(i);
    const rest = super.ownKeys();
    for (const k of rest) if (indexOfKey(k) >= 0) keys.push(k);
    keys.push("length");
    for (const k of rest) if (indexOfKey(k) < 0) keys.push(k);
    return keys;
  }
}

/** `new Number(1)`, `Object(Symbol())` and the like. */
export class PrimitiveObject extends Loose {
  constructor(
    shape: Shape,
    readonly value: JS,
  ) {
    super(shape);
  }

  className(): string {
    return typeof this.value === "number" ? "Number" : typeof this.value === "boolean" ? "Boolean" : "Object";
  }
}

export abstract class ArgumentsObject extends Loose {
  /** While it has that shape, the elements come after `length` and the iterator, and `callee` is the last. */
  asMade: Shape = NO_SHAPE;
  /** So many may be somewhere else. */
  tied: u32 = 0;
  private isComplete = false;

  /** Its length, if there is an element in place for all of it. Else -1. */
  usualLength(): i32 {
    "use inline";
    const length = this.ownShape === this.asMade ? this.slots[0] : undefined;
    return heldAsInt32(length) && length >>> 0 <= this.asMade.count - 3 ? length : -1;
  }

  /** The slots have the elements then, until a script runs. */
  isAsMade(): boolean {
    for (let i = 0; i < this.tied && this.ownShape === this.asMade; i++) this.slots[i + 2] = this.parameter(i);
    return this.usualLength() >= 0;
  }

  hasInPlace(i: int): boolean {
    "use inline";
    return this.ownShape === this.asMade && i >= 0 && i + 3 < this.asMade.count;
  }

  inPlace(i: int): JS {
    "use inline";
    return i < this.tied ? this.parameter(i) : this.slots[i + 2];
  }

  /** False if it has done nothing. */
  putInPlace(i: int, value: JS): boolean {
    const isNext = i + 3 === this.asMade.count && !epochs.indexedProtos;
    if (!this.isUnnoticed() || !(this.hasInPlace(i) || (isNext && this.resized(i + 1)))) return false;
    this.slots[i + 2] = value;
    return true;
  }

  private isUnnoticed(): boolean {
    return this.ownShape === this.asMade && (this.flags & ~O.Virtual) === O.Extensible;
  }

  /** Like one that has been made with so many. False if it has done nothing. */
  private resized(count: int): boolean {
    const last = this.asMade.count - 1, [shape, callee] = [shapeForArguments(count, this.asMade.flagsAt(last)), this.slots[last]];
    if (shape.count !== count + 3 || shape.proto !== this.asMade.proto) return false;
    if (shape.count > this.slots.length) this.grow((shape.count + 2) >>> 0);
    this.slots[last] = undefined;
    this.slots[count + 2] = callee;
    this.ownShape = this.asMade = shape;
    this.tied = Math.min(this.tied, count) >>> 0;
    return true;
  }

  protected parameter(i: int): JS {
    return this.slots[i + 2];
  }

  /** Empty if that is not easy to tell. */
  element(key: Key): JS | Empty {
    return typeof key === "number" && this.hasInPlace(key) ? this.inPlace(key) : EMPTY;
  }

  className(): string {
    return "Arguments";
  }

  /** What Bun makes when it is first looked for comes after what has been added by then. */
  private makeLate(): void {
    if (this.isComplete || !conventions.goesByBun) return;
    this.isComplete = true;
    if (this.ownShape === this.asMade) return;
    for (const key of (this.isStrict() ? ["callee", symIterator] : ["length", "callee", symIterator]) as Key[]) {
      const slot = this.shape.find(key);
      if (slot < 0) continue;
      const [value, flags] = [this.slot(slot), (this.shape.flagsAt(slot) & ~P.Watched) as u8];
      this.remove(slot);
      this.append(key, value, flags);
    }
  }

  private isStrict(): boolean {
    const slot = this.ownShape === this.asMade ? this.asMade.count - 1 : Math.max(this.shape.find("callee"), 0);
    return (this.shape.flagsAt(slot) & P.Configurable) === 0;
  }

  private isLate(key: Key): boolean {
    return key === "callee" || key === symIterator || (key === "length" && !this.isStrict());
  }

  define(key: Key, desc: Desc): boolean {
    if (this.isLate(key)) this.makeLate();
    return super.define(key, desc);
  }

  delete(key: Key): boolean {
    if (typeof key === "number" && key + 4 === this.asMade.count && this.isUnnoticed() && this.resized(key)) return true;
    if (this.isLate(key)) this.makeLate();
    return super.delete(key);
  }

  set(key: Key, value: JS, receiver: JS): boolean {
    if (receiver === this && typeof key === "number" && this.putInPlace(key, value)) return true;
    if (receiver === this && this.isLate(key)) this.makeLate();
    if (receiver === this && key === "length" && this.isUnnoticed()) return this.overwrite(0, value);
    return super.set(key, value, receiver);
  }

  storesByItself(): boolean {
    return true;
  }

  preventExtensions(): boolean {
    if (this.isStrict()) this.makeLate();
    return super.preventExtensions();
  }

  ownKeys(): Key[] {
    if (this.isStrict()) this.makeLate();
    const keys = super.ownKeys(), at = keys.indexOf(symIterator);
    if (!this.isComplete && conventions.goesByBun && at > 0) keys.splice(keys.indexOf("callee") + 1, 0, keys.splice(at, 1)[0]);
    return keys;
  }

  namedKeys(): Key[] {
    return super.ownKeys();
  }
}

export class UnmappedArguments extends ArgumentsObject {
  readonly inline: Tail<Fixed<JS>>;
  constructor(shape: Shape, room: u32) {
    "use inline";
    super(shape);
    this.inline = fixed<JS>(room, undefined);
    this.slots = this.inline;
  }
}

/** The arguments of a sloppy function, whose elements are its parameters. */
export class MappedArguments extends ArgumentsObject {
  readonly inline: Tail<Fixed<JS>>;
  constructor(
    shape: Shape,
    room: u32,
    readonly vars: Fixed<JS>,
    /** By argument: where in `vars` the parameter is, or -1. Others may have the same. */
    public map: Gc<i32[]>,
    count: u32,
  ) {
    "use inline";
    super(shape);
    this.inline = fixed<JS>(room, undefined);
    this.slots = this.inline;
    this.flags = O.Extensible | O.Virtual;
    this.tied = Math.min(count, map.length) >>> 0;
  }

  private mapped(key: Key): i32 {
    return typeof key === "number" && key < this.tied ? this.map[key] : -1;
  }

  private cut(key: Key): void {
    this.map = this.map.slice();
    this.map[key as i32] = -1;
  }

  protected parameter(i: int): JS {
    return this.map[i] < 0 ? this.slots[i + 2] : this.vars[this.map[i]];
  }

  putInPlace(i: int, value: JS): boolean {
    if (!super.putInPlace(i, value)) return false;
    if (this.mapped(i | 0) >= 0) this.vars[this.map[i]] = value;
    return true;
  }

  getOwn(key: Key): Prop {
    const p = super.getOwn(key);
    const at = this.mapped(key);
    return at < 0 ? p : new Prop(this.vars[at], p.flags);
  }

  define(key: Key, desc: Desc): boolean {
    const at = this.mapped(key);
    if (at < 0) return super.define(key, desc);
    const freezes = (desc.has & Has.Writable) !== 0 && (desc.flags & P.Writable) === 0;
    const keeps = freezes && (desc.has & Has.Value) === 0;
    if (!super.define(key, keeps ? new Desc(desc.has | Has.Value, desc.flags, this.vars[at], undefined, undefined) : desc)) return false;
    if ((desc.has & Has.Value) !== 0) this.vars[at] = desc.value;
    if (freezes || desc.isAccessor()) this.cut(key);
    return true;
  }

  delete(key: Key): boolean {
    if (!super.delete(key)) return false;
    if (this.mapped(key) >= 0) this.cut(key);
    return true;
  }
}
