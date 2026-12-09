"use dough";
// What is known of a function beside what its caches say.
import { EMPTY, entryInOrder, finalOf, heldAsInt32, isInside, isTakenBy, stageOf, weak } from "dough";
import { Takes } from "./cases.ts";
import type { Ear } from "./ears.ts";
import * as E from "../index.ts";
import { Closure, Code, JSArray, Loose, Op, opAt, stack } from "../index.ts";
import type { JS } from "../index.ts";
import type { Carried, Variety } from "./carried.ts";
import { Head, newestSerial, Plait } from "./leave.ts";
import { Course, isOfRest, placeOfLate, Terrain } from "./terrain.ts";

/** Why a plait is left. Nothing is wrong up to `Doubt`. */
export const enum Why {
  Thrown,
  Asked,
  Round,
  Doubt,
  NotRun,
  Unknown,
  Kind,
  Overflow,
  Shape,
  Bounds,
  Callee,
  /** It has been tested ahead of its loop. */
  Early,
  Unboxed,
  Grown,
  Label,
  NoData,
  /** On the way there. It has no bit in `whys`. */
  Met,
}

const placeFor = (key: JS): int => (heldAsInt32(key) ? key : typeof key === "string" ? E.arrayIndexOf(key) : -1);

export const enum Seen {
  Int = 1,
  Real = 2,
  Text = 4,
  Bool = 8,
  Undefined = 16,
  Null = 32,
  Plain = 64,
  Array = 128,
  Doubles = 256,
  Typed = 512,
  Closure = 1024,
  Loose = 2048,
  OtherObject = 4096,
  /** Symbols, big integers, and what scripts never see. */
  Other = 8192,
  Number = Int | Real,
  Nullish = Undefined | Null,
  Object = Plain | Array | Doubles | Typed | Closure | Loose | OtherObject,
}

/** What a plait has often met where it expected the other */
export const enum Mixture {
  Integers = 1,
  Fractions = 2,
  /** Short ones where it has made a fraction */
  Results = 4,
  /** Hardly anything but integers, as it seems */
  Whole = 8,
}

/** Beside these */
export const NOT_LONG = 0x4000;
export const isLong = (v: JS | Empty): boolean => typeof v === "number" && Number.isSafeInteger(v) && !Object.is(v, -0);

export function kindOf(v: JS): Seen {
  if (typeof v === "number") return heldAsInt32(v) ? Seen.Int : Seen.Real;
  if (typeof v === "string") return Seen.Text;
  if (typeof v === "boolean") return Seen.Bool;
  if (v == null) return v === null ? Seen.Null : Seen.Undefined;
  if (v instanceof E.Roomy) return Seen.Plain;
  if (v instanceof JSArray) return !v.sparse ? Seen.Array : E.isPacked(v) ? Seen.Doubles : Seen.OtherObject;
  if (v instanceof E.TypedArray) return Seen.Typed;
  return v instanceof Closure ? Seen.Closure : v instanceof Loose ? Seen.Loose : v instanceof E.JSObject ? Seen.OtherObject : Seen.Other;
}

/** What would do if it is called with so many as well */
export function howToTake(code: E.Code, count: int): int {
  if (code.notesArguments) return Takes.Laid;
  const counts = (code.counts | (1 << Math.min(count, 31))) >>> 0;
  return (counts & (counts - 1)) === 0 && count <= 16 ? count : counts < 32 ? Takes.Few : Takes.Laid;
}

export const BITS_OF_PAGE = 6;

export const lasts = (f: Closure): boolean => f.code.isSingle || f.code.source.isTwin;

/** What shapes have in common that are likely to turn up in the same places. */
export function familyOf(shape: E.Shape): E.Shape {
  const least = shape.proto === null || shape.proto === E.realm.objectProto ? 1 : 0;
  return shape.upTo(least);
}

/** Names that have not been in their usual slots. */
export const strayed = new Set<E.Key>();

/** What a call has called. */
export const MOST_CALLEES = 4;

export const slotOf = (o: JS | Empty, slot: int): JS | Empty => (o instanceof Loose && slot < o.slots.length ? o.slots[slot] : EMPTY);

function needsWhatIsLate(op: Op, operand: (k: int) => JS): boolean {
  if (!isOfRest(op) && (op < Op.ArgumentsObject || op > Op.CallForward)) return false;
  if (operand(placeOfLate(op)) !== undefined) return true;
  if (op === Op.SliceArguments) return operand(2) !== E.realm.call || operand(3) !== E.realm.arraySlice;
  if (op === Op.CallForward || op === Op.ForwardRest) return operand(2) !== E.realm.apply;
  const key = op === Op.RestAt ? operand(3) : op === Op.ArgumentAt ? operand(2) : 0;
  return !heldAsInt32(key) || key < 0;
}

/** Where the like of a number is: in the elements of a list, or in objects that these have. */
export class Whence {
  readonly list: Weak<JSArray> = weak<JSArray>(1);
  looks: int = 0;

  constructor(list: JSArray, private readonly outer: int, private readonly slot: int) {
    this.list[0] = list;
  }

  within(element: JS | Empty): JS | Empty {
    return slotOf(this.outer < 0 ? element : slotOf(element, this.outer), this.slot);
  }
}

export class Called {
  private wasSame = true;
  hasSameCode = true;
  isBoundAlike = true;
  hasSameTarget = true;
  private readonly code: Code | null;
  private readonly seen: Weak<E.JSObject> = weak<E.JSObject>(1);
  /** One for each code, and one more than are of use */
  private readonly some: Weak<Closure> = weak<Closure>(MOST_CALLEES + 1);

  constructor(f: JS) {
    this.code = f instanceof Closure ? f.code : null;
    if (f instanceof E.JSObject) this.seen[0] = f;
    if (f instanceof Closure) this.some[0] = f;
  }

  closures(): Closure[] {
    const all: Closure[] = [];
    for (let i = 0; i <= MOST_CALLEES; i++) if (this.some[i] != null) all.push(this.some[i]!);
    return all;
  }

  /** Of those that are still there */
  get first(): JS {
    return this.seen[0];
  }

  get isSame(): boolean {
    return this.wasSame && this.first != null;
  }

  note(f: JS): void {
    this.wasSame &&= f === this.first;
    this.hasSameCode &&= f instanceof Closure && f.code === this.code;
    if (f instanceof E.JSObject) this.seen[0] ??= f;
    for (let i = 0; i <= MOST_CALLEES && f instanceof Closure; i++) if ((this.some[i] ??= f).code === f.code) break;
    const first = this.first;
    if (!(f instanceof E.BoundFunction && first instanceof E.BoundFunction)) return void (this.isBoundAlike = false);
    const [one, other] = [f.target, first.target];
    this.hasSameTarget &&= one === other;
    this.isBoundAlike &&= f.bound.length === first.bound.length && (one === other || (one instanceof Closure && other instanceof Closure && one.code === other.code));
  }
}

/** From so many properties on, an object is likely to be around for long. */
export const LARGE = 12;

function noteLate(shape: E.Shape, by: Plait): void {
  const before = shape.above;
  if (before === null || before.count < LARGE || !by.knows(before) || by.knows(shape) || before.successor !== shape) return;
  before.growsLate = by.isOutdated = true;
}

export const WHICHEVER = 255;
/** Its length has to be asked for. */
export const FOLLOWS = 32;

/** As `Jottings.typed` has it */
export function typedAs(o: E.TypedArray, mayBeWhole: boolean): int {
  return o.kind + (o.followsBlock ? 17 + FOLLOWS : mayBeWhole && o.whole === o.block && o.kind !== E.Elem.F16 ? 1 : 17);
}
const OFTEN = 6;

/** What has had the elements. */
export class Holder {
  constructor(
    readonly shape: E.Shape,
    /** As in `Jottings.typed`, or 0 for an array. */
    readonly typed: int,
  ) {}
}

export const NO_CELL = Seen.Number | Seen.Bool | Seen.Nullish;
const MOST_SURPRISES = 6;

/** The shapes that have come by */
class Met {
  /** With those that are gone */
  count: u8 = 0;
  private readonly shapes: Weak<E.Shape> = weak<E.Shape>(MOST_SURPRISES);
  private readonly kept: Gc<E.Shape[]> = [];
  private readonly typed: Gc<Uint8Array> = new Uint8Array(MOST_SURPRISES);

  note(shape: E.Shape, typed: int): void {
    let room = -1;
    for (let i = 0; i < MOST_SURPRISES; i++) {
      if (this.shapes[i] === shape) return void (this.typed[i] |= typed);
      if (room < 0 && this.shapes[i] == null) room = i;
    }
    if (room < 0) return;
    this.shapes[room] = shape;
    this.typed[room] = typed;
    if (this.count < MOST_SURPRISES) this.count++;
    if (!shape.leaveToProto()) this.kept.push(shape);
  }

  get left(): Holder[] {
    const all: Holder[] = [];
    for (let i = 0; i < MOST_SURPRISES; i++) {
      const shape = this.shapes[i];
      if (shape != null) all.push(new Holder(shape, this.typed[i]));
    }
    return all;
  }
}

function metAt(all: Map<u32, Met>, pc: u32): Met {
  if (!all.has(pc)) all.set(pc, new Met());
  return all.get(pc)!;
}

let made = 0;

export class Jottings {
  readonly serial: int = ++made;
  private land: Terrain | null = null;
  private whole: Course | null = null;
  // By position.
  private whys: Gc<Uint16Array> = new Uint16Array(0);
  private times: Gc<Uint8Array> = new Uint8Array(0);
  private exits: Gc<Uint8Array> = new Uint8Array(0);
  /** At the place of an operand. */
  seen: Gc<Uint16Array> = new Uint16Array(0);
  /** One more than the `Elem` of the typed arrays, with 16 if they have a part of their block. */
  typed: Gc<Uint8Array> = new Uint8Array(0);
  readonly holders = new Map<u32, Met>();
  private readonly lastLeft = new Map<u32, int>();
  readonly called = new Map<u32, Called>();
  /** By trail and position, for its own plaits */
  readonly ears = new Map<i32, Ear>();
  /** How often it has been plaited anew for their sake */
  hearings = 0;
  /** Those that have come as a surprise. */
  readonly shapes = new Map<u32, Met>();
  /** Where a plait has gone by stages: those that have come as a surprise, and 0 for anything else. */
  readonly stages = new Map<u32, Gc<int[]>>();
  /** By where a loop begins: what it has been found to change. */
  readonly changes = new Map<i32, i32>();
  /** A rich plait would call too, and the loops in which it would. */
  callsOut = false;
  readonly callOut = new Set<int>();
  /** By loop and register: what it has had when it was not as expected. Behind all registers: when that was last news. */
  private readonly beginnings = new Map<number, int>();
  /** Of the numbers by which it says so, or -1. */
  edition = -1;
  gate: u32 = 0;
  ownGate: u32 = 0;
  readonly owner: Weak<Closure> = weak<Closure>(1);
  plait: Plait | null = null;
  /** Of the last such, also when it has been given up: its stitches, and the units that it has or would have in place */
  size: number = Infinity;
  bulk: int = 0;
  readonly atLoops = new Map<i32, Plait | null>();
  /** By `Resumable.pc`, and how often it has gone on from there without. */
  resumptions: Gc<(Plait | null)[]> = [];
  resumed: Gc<Uint8Array> = new Uint8Array(0);
  readonly begun = new Set<i32>();
  /** Of copies that hand over. */
  readonly arrivals = new Map<u32, int>();
  /** It has more than one closure. */
  isShared = false;
  isRefused = false;
  /** It has met fitted objects and others in one place. */
  isMixed = false;
  /** A plait has kept something alive for nothing. */
  isWary = false;
  /** It is worth large plaits. */
  isRich = false;
  /** It does what plaits leave to the interpreter. Some of its loops may not. */
  isAwkward = false;
  /** The last plait that did not know that it reads frozen arrays, or -1. */
  thawsAfter: int = -1;
  /** Of a twin: how many elements long calls have been about. */
  rounds: number = 0;
  readonly whence = new Map<int, Whence>();
  /** A round is to come ahead of one of its loops. */
  leadsUp = false;
  /** By loop and register: which of them have not held. */
  readonly bounds = new Map<number, int>();
  /** The same: what it gets the remainder by, or 0 if it gets more. */
  readonly divisors = new Map<number, int>();
  /** By where the loop begins */
  readonly carried = new Map<int, Gc<Carried[]>>();
  readonly varieties = new Map<int, Variety>();
  /** Of a twin: the closure for all calls. */
  only: Closure | null = null;
  readonly gates = new Map<i32, u32>();
  /** It is in some plait. */
  isUsed = false;
  readonly begunAt: number = performance.now();
  /** How often it has been plaited, and how often it is still to be found busy until it is again. */
  attempts = 0;
  wait = 0;
  strangers = 0;
  /** Calls with another number of arguments than the plait takes */
  misfits = 0;
  /** Those that call it because it has not been busy enough to be put in place: `id` and `serial`. */
  readonly passedOverBy: Gc<int[]> = [];
  /** Some of the places that call it */
  readonly calledFrom: Gc<number[]> = [];
  hasReconsidered = false;
  /** What its plaits could not leave unmade, or by itself, over a loop */
  readonly hasty = new Set<i32>();
  /** Where its plaits have been left in what they have in place. */
  private readonly leftIn = new Set<number>();

  noteLeftIn(other: Jottings, pc: u32): void {
    this.leftIn.add(other.serial * 0x1000000 + pc);
  }

  wasLeftIn(other: Jottings, pc: int): boolean {
    return this.leftIn.size > 0 && this.leftIn.has(other.serial * 0x1000000 + pc);
  }

  constructor(readonly code: Code) {}

  /** It may not have been compiled yet the last time. */
  fit(): Jottings {
    const size = this.code.ops.length;
    if (this.whys.length === size) return this;
    [this.whys, this.seen] = [new Uint16Array(size), new Uint16Array(size)];
    [this.times, this.exits, this.typed] = [new Uint8Array(size), new Uint8Array(size), new Uint8Array(size)];
    return this;
  }

  /** The loop to be plaited when it is next reached. */
  wanted: i32 = -1;
  /** What has been taken for an integer has turned out to be none. */
  hasFractions = false;
  /** The loop for whose sake all of it has been plaited. */
  cause: i32 = -1;
  /** How many rounds it has to last once that has been left. */
  patience = 0;
  isDue = false;
  /** Where a call has been turned into a construction */
  makesAt: Gc<Set<u32>> | null = null;
  /** Another thread plans the one for its calls. */
  isOrdered = false;
  dueThen: i32 = 0;

  get terrain(): Terrain {
    return (this.land ??= new Terrain(this.code));
  }

  get course(): Course {
    return (this.whole ??= new Course(this.terrain, 0));
  }

  /** Whether courses lead to that handler from now on */
  landsAt(handler: int): boolean {
    this.terrain.landings.add(handler);
    const course = new Course(this.terrain, 0);
    if (course.isRegular) return (this.whole = course), true;
    this.terrain.landings.delete(handler);
    this.terrain.barred.add(handler);
    return false;
  }

  has(pc: int, why: Why): boolean {
    return ((this.whys[pc] >> why) & 1) !== 0;
  }

  whysAt(pc: int): u16 {
    return this.whys[pc];
  }

  /** How many plaits have been left there. */
  timesAt(pc: int): int {
    return pc === overlooked.pc && this.serial === overlooked.of ? 0 : this.times[pc];
  }

  isOftenLeft(pc: int): boolean {
    return this.exits[pc] >= OFTEN;
  }

  blame(pc: u32, why: Why): void {
    this.whys[pc] |= 1 << why;
  }

  /** By position: `Mixture`, and sixteen times the newest plait that could not know. */
  private readonly mixtures = new Map<number, int>();
  /** How often its plaits have been made again for integers, and what holds for all that is in them. */
  private remixed = 0;
  mixture = 0;

  get hasMixtures(): boolean {
    return this.mixtures.size > 0;
  }

  mixtureAt(pc: int): int {
    return this.mixtures.size === 0 ? 0 : (this.mixtures.get(pc) ?? 0) & 15;
  }

  addMixture(pc: u32, which: int): void {
    this.mixtures.set(pc, ((this.mixtureAt(pc) | which) & 15) + 16 * newestSerial());
  }

  /** How often one of its plaits has been found out by its spots */
  misjudged = 0;

  noteMixture(pc: u32, which: Mixture, by: Plait): void {
    const [known, home] = [this.mixtures.get(pc) ?? 0, by.code.notes!];
    if ((known & which) === 0) this.mixtures.set(pc, ((known | which) & 15) + 16 * newestSerial());
    if ((known & which) === 0 ? which === Mixture.Integers && ++home.remixed > 4 : by.serial * 16 > known) home.mixture |= which;
  }

  /** See borrowed.ts. */
  awaitsItems(pc: u32, base: u32): boolean {
    const op = opAt(this.code, pc), r = this.code.ops[pc + (op === Op.SetElem || op === Op.SetKeyed || op === Op.SetProp ? 1 : op === Op.CallMethod || op === Op.Inner ? 3 : 2)];
    return r < this.code.registers && E.isSoonBorrowed(stack[base + r]);
  }

  /** Where packed lists are expected, and where that will not do. See kin.ts. */
  readonly packs = new Set<int>();
  readonly wantsValues = new Set<int>();

  /** Who fills what has just been made stands in nobody's way. */
  private doesWithout(o: E.DoubleArray, op: int, pc: u32, by: Plait): boolean {
    if (op !== Op.SetElem || !E.isLastBorn(o)) E.releaseKin(o);
    this.wantsValues.add(pc);
    return (by.isOutdated = true);
  }

  /** Whether it has been left because a list is packed, or is not */
  meetsKin(pc: u32, why: Why, base: u32, by: Plait): boolean {
    const [ops, op] = [this.code.ops, opAt(this.code, pc)];
    const operand = (k: int): JS => (ops[pc + k] < this.code.registers ? stack[base + ops[pc + k]] : undefined);
    const k = op === Op.SetElem || op === Op.SetKeyed || op === Op.SetProp ? 1 : op === Op.CallMethod || op === Op.Inner ? 3 : 2;
    const [isElement, wasExpected] = [op === Op.GetElem || op === Op.SetElem, by.kin !== 0 && this.packs.has(pc) && !this.wantsValues.has(pc)];
    const isAsked = isElement || op === Op.GetLength, o = isAsked ? operand(k) : E.listBehind(operand(k));
    const wantValues = (): boolean => (this.wantsValues.add(pc), (by.isOutdated = true));
    if (!E.isKin(o)) return o instanceof JSArray && why === Why.Kind && wasExpected && wantValues();
    if (!isAsked && o.hasDoubles) return (why === Why.Bounds || why === Why.Kind) && (by.serial < E.kin.packedIn ? (by.isOutdated = true) : (E.releaseKin(o), true));
    const key = isElement ? operand(k + 1) : 0;
    if (isElement && !(heldAsInt32(key) && isInside(key, o.hasDoubles ? o.doubles.length : o.elems.length))) return false;
    if (!o.hasDoubles) return !o.sparse && why === Why.Bounds && by.kin !== 0 && this.packs.has(pc) && ((wasExpected && E.takeStray(o)) || this.doesWithout(o, op, pc, by));
    if (why !== Why.Bounds && why !== Why.Callee && (why !== Why.Unboxed || this.noteBeginning(pc, base, by))) return false;
    if (o.doubles.length < o.length) return E.releaseKin(o), true;
    const isNews = !this.wantsValues.has(pc) && !E.hasLeft(o) && (by.serial < E.kin.packedIn || !this.packs.has(pc));
    if (isNews) return this.packs.add(pc), (by.isOutdated = true);
    if (!E.hasLeft(o)) this.wantsValues.add(pc);
    return E.releaseKin(o), true;
  }

  /** By instruction and step */
  readonly twins = new Map<int, Closure>();
  /** By loop: where the stretches begin that call, if that is seldom. Null if it is not. */
  readonly seldom: Gc<Map<int, Gc<Set<int>> | null>> = new Map<int, Gc<Set<int>> | null>();
  /** Loops that are not to be written out round by round */
  readonly goRound = new Set<int>();
  /** Loops that count through a short list that stays as it is */
  /** What its plaits can return */
  returned = 0;
  readonly overTables = new Set<int>();
  hasTables = false;
  /** By position: which short list has been there, or -1 if several have */
  readonly lists: Gc<Map<int, number>> = new Map<int, number>();
  /** Or that is not made: where they begin, or where they ask for its length */
  readonly overLists = new Set<int>();
  /** Where room has been asked for what follows as well */
  readonly runs = new Set<int>();
  /** By position: what is compared with from there on */
  readonly texts = new Map<int, E.Texts>();
  /** What it compares with a text need not be an atom. */
  doubtsAtoms = false;
  /** It is made by what `asksForIterator`. */
  isOfHelper = false;
  /** What it gives to such a function is not always of a kind. */
  isTimid = false;
  /** It has not been seen to be called again. */
  mayRunOnce = false;
  /** The last plait that has done without `arguments` or the rest parameter, if that has failed */
  makesAfter: number = -1;

  private readonly early = new Set<number>();

  /** The upper bits tell which test it was. */
  blameEarly(told: u32): void {
    this.blame(told & ((0x10000 << BITS_OF_PAGE) - 1), Why.Early);
    this.early.add(told);
  }

  hasBeenEarly(pc: int, op: int): boolean {
    return this.has(pc, Why.Early) && (this.early.has(pc) || this.early.has(pc + (op & 1023) * (0x10000 << BITS_OF_PAGE)));
  }

  /** The last plait that has not known of queues */
  queuesAfter = -1;
  /** Where more than numbers meet */
  readonly crossings = new Set<int>();

  look(pc: u32, why: Why, base: u32, by: Plait): void {
    const [code, op] = [this.code, opAt(this.code, pc)];
    if (why === Why.Met) return void this.crossings.add(pc);
    if (why === Why.Unboxed && this.noteBeginning(pc, base, by) && op !== Op.GetElem) return;
    const operand = (k: int): JS => (code.ops[pc + k] < code.registers ? stack[base + code.ops[pc + k]] : undefined);
    let isBack = false;
    this.terrain.eachOperand(pc, k => {
      const it = operand(k);
      isBack = (it instanceof JSArray && (why === Why.Bounds || why === Why.Unboxed) && it.comesBack()) || isBack;
    });
    if (isBack) return;
    const reads = op === Op.GetLength || op === Op.GetElem || op === Op.GetIter || op === Op.PatternIter || op === Op.ArraySpread || op === Op.Inner;
    if (reads && E.isFrozenArray(operand(op === Op.Inner ? 3 : 2))) {
      if (this.thawsAfter < 0) this.thawsAfter = newestSerial();
      if (by.serial <= this.thawsAfter) return void (by.isOutdated = true);
    }
    const list = op === Op.GetLength ? operand(2) : op === Op.CallMethod && why === Why.Bounds ? operand(3) : undefined;
    if (list instanceof JSArray && list.hasBeenShifted) {
      if (this.queuesAfter < 0) this.queuesAfter = newestSerial();
      if (by.serial <= this.queuesAfter) return void (by.isOutdated = true);
    }
    if (why === Why.Unknown && needsWhatIsLate(op, operand)) {
      if (this.makesAfter < 0) this.makesAfter = newestSerial();
      if (by.serial <= this.makesAfter) return void (by.isOutdated = true);
    }
    const holder = op === Op.GetElem ? 2 : op === Op.SetElem ? 1 : 0;
    if (why === Why.Bounds && holder !== 0 && this.meetsPart(pc, holder, operand(holder), operand(holder + 1), by)) return void (by.isOutdated = true);
    if (why === Why.Unboxed && op === Op.GetElem) {
      const [o, k] = [E.seriesOf(operand(2)) ?? operand(2), placeFor(operand(3))];
      if (!(o instanceof JSArray) || E.isPacked(o)) return;
      const v = isInside(k, o.elems.length) ? o.elems[k] : EMPTY;
      if (v === EMPTY) return this.look(pc, Why.Bounds, base, by);
      this.seen[pc + 1] |= kindOf(v);
      const some = typeof v === "number" && v === 0 && this.mixtureAt(pc) === 0 ? o.elems.slice(0, 32) : [];
      if (2 * some.filter(it => heldAsInt32(it) && it !== 0).length > some.length) this.mixtures.set(pc, Mixture.Whole + 16 * newestSerial());
    }
    if (why === Why.Callee && op === Op.SetElem) {
      const [o, k] = [E.seriesOf(operand(1)) ?? operand(1), placeFor(operand(2))];
      if (o instanceof JSArray && !isInside(k, o.elems.length)) return this.look(pc, Why.Bounds, base, by);
    }
    if (why === Why.Callee && op >= Op.GetScoped0 && op <= Op.GetScoped) {
      let s = stack[base + code.registers + Head.Scope] as E.Scope;
      for (let hops = op === Op.GetScoped ? code.ops[pc + 2] : op - Op.GetScoped0; hops > 0; hops--) s = s.parent!;
      E.noteChanging(s.info, code.ops[pc + (op === Op.GetScoped ? 3 : 2)]);
    }
    this.blame(pc, why);
    if (why === Why.Callee && op === Op.Loop) [this.mayRunOnce, by.isOutdated] = [false, true];
    this.doubtsAtoms ||= why === Why.Label && op !== Op.GetProp && op !== Op.SetProp && op !== Op.IterNext && op !== Op.GetPrivate && op !== Op.SetPrivate && op !== Op.PrivateIn && !reads;
    if (why === Why.Unboxed && (op === Op.GetElem || op === Op.IterNext || op === Op.GetProp)) return;
    if (this.exits[pc] < OFTEN) this.exits[pc]++;
    // What has been made before the last time could not know better.
    if (this.times[pc] < 255 && by.serial > (this.lastLeft.get(pc) ?? 0)) {
      this.times[pc]++;
      this.lastLeft.set(pc, newestSerial());
    }
    this.noteSurprise(pc, why, operand(op === Op.SetProp ? 1 : 2));
    this.terrain.eachOperand(pc, k => void (this.seen[pc + k] |= kindOf(operand(k))));
    if (why === Why.Kind && op >= Op.Add && op <= Op.Mul) this.hasFractions ||= ((kindOf(operand(2)) | kindOf(operand(3))) & ~Seen.Int) === Seen.Real;
    const o = operand(op === Op.SetElem || op === Op.SetKeyed || op === Op.SetProp || op === Op.SetPrivate || op === Op.AddPrivate || op === Op.InitProp ? 1 : 2);
    if (why === Why.Grown && o instanceof Loose) o.ownShape.isOutgrown = true;
    const [stages, stage] = [this.stages.get(pc), o instanceof E.Fitted ? stageOf(o) : 0];
    if (o instanceof E.Fitted && stage === 0) E.forsaken.add(finalOf(o));
    this.isMixed ||= o instanceof E.Fitted && (stage === 0 || !E.isStageInUse(stage));
    const like = why === Why.Shape && o instanceof Loose && stages?.includes(0) === false ? o.ownShape.stage : 0;
    if (like !== 0) E.mingled.set(like, (E.mingled.get(like) ?? 0) + 1);
    if ((why === Why.Shape || (why === Why.Kind && stage !== 0)) && stages !== undefined && !stages.includes(stage)) stages.push(stage);
    if (why === Why.Shape && stage !== 0 && op === Op.SetProp && (kindOf(operand(3)) & NO_CELL) === 0) {
      const at = E.knownStages[stage]!.find(code.caches[code.ops[pc + 2]].key);
      if (at >= 0 && !isTakenBy(entryInOrder(stage, at >>> 0), operand(3))) this.blame(pc, Why.Bounds);
    }
    const subject = op === Op.In ? operand(3) : op === Op.SuperCall ? operand(6) : o;
    if (why === Why.Shape && subject instanceof Loose && (subject.flags & E.O.Exotic) === 0) {
      metAt(this.shapes, pc).note(subject.ownShape, 0);
      noteLate(subject.ownShape, by);
    }
    const isWay = op === Op.CallApply || (op === Op.CallMethod && (o === E.realm.call || o === E.realm.apply));
    if (op === Op.CallForward || op === Op.ForwardRest || isWay) this.noteCallee(pc, operand(3));
    else if (op === Op.Call || op === Op.CallMethod || op === Op.CallTwin || op === Op.New || op === Op.SuperCall || op === Op.CallSpread || op === Op.NewSpread) this.noteCallee(pc, o);
    this.note(pc, op === Op.SetElem || op === Op.SetKeyed ? 1 : 2, o);
    if (op === Op.GetLength && o instanceof E.TypedArray) this.noteAround(pc, o);
  }

  /** By register, as `typed`: what has been there when a plait was made */
  readonly views: Gc<Map<int, int>> = new Map<int, int>();
  /** By position: the last plait that has only known views of whole buffers */
  private readonly partsAfter = new Map<int, number>();

  /** Whether that is news to the plait */
  private meetsPart(pc: u32, k: int, o: JS, key: JS, by: Plait): boolean {
    if (!(o instanceof E.TypedArray) || o.whole === o.block || !heldAsInt32(key) || !isInside(key, o.length)) return false;
    const isKnown = this.partsAfter.has(pc);
    for (const at of this.terrain.starts) {
      const its = opAt(this.code, at) === Op.GetElem ? 2 : opAt(this.code, at) === Op.SetElem ? 1 : 0;
      if (isKnown || its === 0 || this.code.ops[at + its] !== this.code.ops[pc + k] || this.partsAfter.has(at)) continue;
      this.partsAfter.set(at, newestSerial());
      this.note(at >>> 0, its, o);
    }
    return by.serial <= this.partsAfter.get(pc)!;
  }

  /** As others have */
  meetsLooseAt(pc: u32, stage: int): void {
    const [stages, shape] = [this.stages.get(pc)!, E.knownStages[stage]!];
    if (!stages.includes(0)) stages.push(0);
    if (!metAt(this.shapes, pc).left.some(it => it.shape === shape)) metAt(this.shapes, pc).note(shape, 0);
  }

  /** So that it is not forgotten when others turn up */
  noteExpected(pc: u32, shape: E.Shape): void {
    metAt(this.expected, pc).note(shape, 0);
  }

  readonly expected = new Map<u32, Met>();

  /** For what has to do with its elements in that loop, and has not met anything yet */
  private noteAround(pc: u32, o: E.TypedArray): void {
    const [ops, round] = [this.code.ops, this.terrain.rounds.findLast(it => it.from <= pc && pc < it.to)];
    for (const at of this.terrain.starts) {
      const k = opAt(this.code, at) === Op.GetElem ? 2 : opAt(this.code, at) === Op.SetElem ? 1 : 0;
      if (k !== 0 && round !== undefined && at >= round.from && at < round.to && ops[at + k] === ops[pc + 2] && this.typed[at] === 0) this.note(at >>> 0, k, o);
    }
  }

  /** If a loop begins there. Whether it is news to that plait. */
  private noteBeginning(pc: u32, base: u32, by: Plait): boolean {
    const round = this.terrain.rounds.find(it => it.from === pc || it.test === pc);
    let isNews = false;
    for (let r = 0; round !== undefined && r < this.code.registers; r++) {
      if (!this.terrain.changesIn(round, r) || !this.terrain.isLive(pc, r)) continue;
      const [v, known] = [stack[base + r], this.begunWith(pc, r)];
      const now = known | kindOf(v) | (isLong(v) ? 0 : NOT_LONG);
      isNews ||= now !== known;
      this.beginnings.set(pc * 0x10000 + r, now);
    }
    if (isNews) this.beginnings.set(pc * 0x10000 + 0xffff, newestSerial());
    return by.serial <= this.begunWith(pc, 0xffff);
  }

  begunWith(pc: int, register: int): int {
    return this.beginnings.get(pc * 0x10000 + register) ?? 0;
  }

  private noteSurprise(pc: u32, why: Why, o: JS): void {
    const op = opAt(this.code, pc);
    if (!(o instanceof Loose) || (op !== Op.GetProp && op !== Op.SetProp)) return;
    if (why === Why.Label) strayed.add(this.code.caches[this.code.ops[pc + (op === Op.GetProp ? 3 : 2)]].key);
    if (why !== Why.Shape || o.ownShape.hasSurprised) return;
    o.ownShape.hasSurprised = true;
    if (familyOf(o.ownShape).surprises < 255) familyOf(o.ownShape).surprises++;
  }

  /** What has the elements. */
  note(pc: u32, k: int, o: JS): void {
    if (!(o instanceof JSArray || o instanceof E.TypedArray)) return;
    this.seen[pc + k] |= kindOf(o);
    const [kind, was] = [this.noteHolder(pc, o), this.typed[pc]];
    if (kind !== 0) this.typed[pc] = was === 0 || was === kind ? kind : (was & 15) === (kind & 15) ? kind | was | 16 : WHICHEVER;
  }

  noteHolder(pc: u32, o: JSArray | E.TypedArray): int {
    const kind = o instanceof JSArray ? 0 : typedAs(o, true);
    metAt(this.holders, pc).note(o.ownShape, kind);
    return kind;
  }

  noteCallee(pc: u32, f: JS): void {
    if (f instanceof Closure && f.ownShape.other >= E.Other.DisplayName) f.code.isNamedApart = true;
    const known = this.called.get(pc);
    if (known !== undefined) return known.note(f);
    this.called.set(pc, new Called(f));
  }
}

/** Up to how many stitches a plait of it is worth having in place */
const OF_FEW_PLACES = 700;

/** The units up to which a loop has it in place, if it has been plaited and has no loop itself, or 0 */
export function longestIfStraight(code: Code): int {
  const notes = code.notes;
  if (notes === null || notes.size === Infinity || notes.terrain.rounds.length > 0) return 0;
  return notes.calledFrom.length <= 2 ? OF_FEW_PLACES : notes.callsOut ? 0 : 2 * E.tune[2];
}

export function littleOf(code: Code): int {
  return E.tune[20] << Number(code.needsArguments);
}

/** Where what has happened has happened to other callers */
export const overlooked = { pc: -1, of: -1 };

/** What compilers for older engines call in place of a loop or a pattern */
export const asksForIterator = (code: Code): boolean => !code.source.isInternal && code.caches.some(it => it.key === "iterator");

export function notesOf(code: Code): Jottings {
  return (code.notes ??= new Jottings(code)).fit();
}
