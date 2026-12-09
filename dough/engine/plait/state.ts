"use dough";
// What is known while a graph is made: the values of registers, facts, and the ways that are still to be followed.
import { atom, EMPTY, fixed, flat, heldAsInt32, unitsOf } from "dough";
import * as E from "../index.ts";
import { Closure, JSArray, Loose, Op, opAt, Scope } from "../index.ts";
import type { JS, Key } from "../index.ts";
import { K, SHIFT_OF_HELD, Type } from "./cases.ts";
import { ALL_OF_HEAP, At, fits, g, givesUp, Heap, join, N, Pool, reads, Recipe, Rep, Unfit, writes } from "./graph.ts";
import { isKept, Kept, Outcome, Place, Plait, variableIn } from "./leave.ts";
import { familyOf, kindOf, overlooked, Why } from "./notes.ts";
import { sizeOf } from "./terrain.ts";
import { Frame } from "./frame.ts";

/** What is known of a value. */
export const enum Fact {
  Type = 1280,
  Shape,
  /** It has had shapes that no object has left. */
  Steady,
  AtMost,
  AtLeast,
  Below,
  Above,
  Kinds,
  Slot,
  Variable,
  /** What is in the slot, unless the object is one of the list `more` in `Places.crossed` */
  SlotUnless,
  /** It is that constant. */
  Is,
  /** 1 if it counts as true, 2 if it does not. */
  Truth,
  /** As `Jottings.typed` has it. */
  Typed,
  /** It has the shape of that stage, apart from `keysBeside`. */
  Stage,
  Stages,
  LastingStage,
  LastingStages,
  /** And by how much its place is beyond `b`, which may be less than 0 */
  Element = 1320,
}

const enum Entry {
  Op,
  A,
  B,
  Epoch,
  Value,
  More,
  Block,
  Next,
  Size,
}
const GUESSES = (1 << Why.Kind) | (1 << Why.Shape) | (1 << Why.Bounds) | (1 << Why.Callee) | (1 << Why.NoData);
const BUCKETS = 8192;

export const enum Way {
  Next,
  Block,
  Which,
  Epochs,
  Values = Epochs + Heap.Count,
}

export function typeOf(v: JS): Type {
  if (typeof v === "string") return Type.Text;
  if (v instanceof E.Roomy) return Type.Plain;
  if (v instanceof Loose) return v instanceof Closure ? Type.Closure : v instanceof E.DoubleArray ? Type.Doubles : v instanceof JSArray ? Type.Array : v instanceof E.TypedArray ? Type.Typed : Type.Loose;
  return v instanceof Scope ? Type.Scope : v instanceof E.Block ? Type.Block : Type.Value;
}

const leftBy = (shape: E.Shape): int => Heap.Left + (shape.hash & 3);

export const MOST_SHAPES = 4;
const MOST_STORED = 4;

export function union(a: Gc<E.Shape[]> | null, b: Gc<E.Shape[]> | null): Gc<E.Shape[]> | null {
  if (a === null || b === null) return null;
  const all: Gc<E.Shape[]> = a.concat(b.filter(it => !a.includes(it)));
  return all.length > MOST_SHAPES ? null : all;
}

function isBuiltOn(shape: E.Shape): boolean {
  for (let at = shape.proto; at !== null && at !== E.realm.objectProto; at = at.shape.proto) {
    const slot = at.shape.find("constructor");
    const isOrdinary = at instanceof E.PlainObject || at === E.realm.iteratorProto || (at instanceof E.Fitted && (at.flags & E.O.Declared) === 0);
    if (!isOrdinary || (slot >= 0 && at.slot(slot) instanceof E.NativeFunction)) return true;
  }
  return false;
}

const ASKED = 16;

/** Beyond all registers. */
const PART = 1 << 20;

const perishes = (realm: E.Realm, code: E.Code): boolean => (realm !== E.firstRealm && realm !== E.outlasting.realm) || code.isEval;

const LAST_ENTRY = 0x1ffff;
const facts = new Int32Array((LAST_ENTRY + 1) * Entry.Size);
const placeOfEntry = (entry: i32): int => (entry & LAST_ENTRY) * Entry.Size;
const buckets = new Int32Array(BUCKETS);
/** By node: a bit for each kind of entry that there may be. */
const noted = new Int32Array(65536);
/** The blocks above the current one */
const path = new Int32Array(65536);
const isOnPath = new Uint8Array(65536);
const NO_OPS = fixed<u16>(0, 0);
const NO_VALUES: Gc<Int32Array> = new Int32Array(0);

const marks = new Uint8Array(65536);

/** Some nodes of the graph that is being made */
export class Marked {
  constructor(private readonly bit: u8) {}

  has(n: i32): boolean {
    return (marks[n & 0xffff] & this.bit) !== 0;
  }

  add(n: i32): void {
    marks[n & 0xffff] |= this.bit;
  }

  delete(n: i32): void {
    marks[n & 0xffff] &= ~this.bit;
  }
}

export const isFit = (n: i32): boolean => g.op[n] === K.FittedFrom || g.op[n] === K.BornFitted;

export abstract class State {
  private plait: Plait | null = null;
  private current: Frame | null = null;
  pc: u32 = 0;
  /** Where nodes go, or -1 if nothing leads here. */
  block: i32 = -1;
  /** The first block of the innermost loop. */
  loop: i32 = -1;
  readonly epochs: Inline<Int32Array, 31> = new Int32Array(Heap.Count);
  private lastEpoch: i32 = 0;
  /** By epoch: the part of the heap */
  private readonly partsBy = new Pool();
  readonly ways = new Pool();
  readonly constants: Gc<JS[]> = [];
  private readonly sewn = new Map<JS, int>();
  private readonly nodes = new Map<JS, i32>();
  private entries: i32 = 1;
  private shift: int = 19;
  private none: i32 = 0;
  /** Of `path` */
  private depth: i32 = 0;
  private pinned: i32 = 0;
  /** What `exit` has made last, as long as it holds. */
  private lastExit: i32 = 0;
  private lastPlace: u32 = 0;
  /** It calls something that may want to know who is running. */
  isDeep = false;
  relies = false;
  isWrong = false;

  get it(): Plait {
    return this.plait!;
  }

  get frame(): Frame {
    return this.current!;
  }

  /** `at` has to follow. */
  set frame(it: Frame) {
    this.current = it;
    [this.ops, this.values, this.numbered] = [it.code.ops, it.values, it.number & 0xffff];
  }

  /** Of the frame */
  private ops: Fixed<u16> = NO_OPS;
  private values: Gc<Int32Array> = NO_VALUES;
  private numbered: u16 = 0;
  /** Of the instruction: why plaits have been left there, and where the next begins */
  op: E.Op = E.Op.Loop;
  private whys: u16 = 0;
  after: u32 = 0;

  begin(it: Plait): void {
    noted.fill(0, 0, g.count);
    marks.fill(0, 0, g.count);
    isOnPath.fill(0, 0, g.blocks);
    this.none = 0;
    this.asked.fill(E.NO_SHAPE);
    g.begin();
    this.drives = false;
    this.outstanding.length = this.meeting.length = this.stored.length = this.unborn = this.splits = this.choices.length = this.since.size = 0;
    this.plait = it;
    it.isStale = false;
    it.isPerishable = perishes(it.realm, it.code);
    it.codes.length = it.places.length = it.infos.length = it.compact.count = it.trusted.count = it.stems.count = it.blocks.length = it.hoped.length = 0;
    it.variables.clear();
    this.amongPlain.clear();
    this.constants.length = this.depth = 0;
    this.constants.push(undefined);
    this.sewn.clear();
    this.nodes.clear();
    this.shift = it.isRich || it.code.ops.length > 1000 ? 19 : it.code.ops.length > 200 ? 22 : 23;
    buckets.fill(0, 0, 1 << (32 - this.shift));
    this.entries = this.ways.size = 1;
    this.lastEpoch = 0;
    this.changeThese(ALL_OF_HEAP);
    this.lastTable = 0;
    this.loop = -1;
    this.isDeep = this.relies = this.isWrong = this.storesElement = this.overlaps = false;
    this.callsIn.length = 0;
    this.enter(g.newBlock(-1, -1));
  }

  /** Nothing of the program is kept alive from here. */
  letGo(): void {
    g.sample.length = 1;
    this.constants.length = this.choices.length = this.shapes.length = 0;
    this.sewn.clear();
    this.nodes.clear();
    this.plait = this.current = null;
    [this.ops, this.values] = [NO_OPS, NO_VALUES];
    this.asked.fill(E.NO_SHAPE);
    this.families.fill(E.NO_SHAPE);
  }

  at(pc: u32): void {
    this.lookAt(pc);
    this.lastExit = this.lastPlace = 0;
  }

  /** The way out still leads to the instruction before. */
  moveOn(pc: u32): void {
    this.exit();
    this.lookAt(pc);
  }

  private lookAt(pc: u32): void {
    const f = this.frame, op = opAt(f.code, pc);
    [this.pc, this.op, this.whys, this.after] = [pc, op, f.notes.whysAt(pc), (pc + sizeOf(op, this.ops, pc)) >>> 0];
    if (f.isBold || overlooked.pc >= 0) this.overlookOthers();
  }

  private overlookOthers(): void {
    [overlooked.pc, overlooked.of] = [this.frame.isBold && this.mayBeOtherHere ? this.pc : -1, this.frame.notes.serial];
    if (this.overlooks) this.whys &= ~GUESSES;
  }

  get overlooks(): boolean {
    return overlooked.pc >= 0;
  }

  unit(k: int): u16 {
    return this.ops[this.pc + k];
  }

  /** The value of the register that an operand names. */
  get(k: int): i32 {
    return this.values[this.unit(k)];
  }

  set(k: int, n: i32): void {
    this.put(this.unit(k), n);
  }

  /** What `exit` says is no longer so. */
  forgetExit(): void {
    this.lastExit = 0;
  }

  put(register: int, n: i32): void {
    this.values[register] = n;
    this.lastExit = 0;
  }

  /** What has gone wrong here for other callers need not hold for this one. */
  get mayBeOtherHere(): boolean {
    return this.frame.caller !== null && !this.it.code.notes!.wasLeftIn(this.frame.notes, this.pc);
  }

  /** The host's code does not see what scripts have done to built-in objects. */
  get isShielded(): boolean {
    const { source } = this.frame.code;
    return (source.isInternal && E.shielding.isNeeded) || (source.isNative && E.shielding.hides);
  }

  /** It has been wrong too often about what has not run. */
  get isWary(): boolean {
    return this.it.code.notes!.attempts > 3;
  }

  /** To guess what kind of value a test gets would gain little. */
  get isCareful(): boolean {
    return !this.it.isRich && this.loop < 0;
  }

  has(why: Why): boolean {
    return ((this.whys >> why) & 1) !== 0;
  }

  /** For what has another explanation, until the next instruction */
  overlook(why: Why): void {
    this.whys &= ~(1 << why);
  }

  reckonWith(why: Why): void {
    this.whys |= 1 << why;
  }

  blame(why: Why): void {
    this.frame.notes.blame(this.pc, why);
    this.whys |= 1 << why;
  }

  // ── constants ──

  /** Strings that are not very long are atoms there. */
  sew(v: JS): u16 {
    const isOdd = v === 0 && !heldAsInt32(v);
    let at = isOdd ? undefined : this.sewn.get(v);
    if (at === undefined) {
      at = this.constants.push(typeof v !== "string" ? v : v.length < 65536 ? atom(v) : unitsOf(v).length === v.length ? flat(v) : v) - 1;
      if (!isOdd) this.sewn.set(v, at);
    }
    if (at >= 1 << SHIFT_OF_HELD) throw new Unfit("too many constants");
    return at & 0xffff;
  }

  /** For nobody but the plait */
  ownList(items: Own<(JS | Empty)[]>): E.JSArray {
    const made = E.newArray(items).staying();
    this.it.owns(made);
    return made;
  }

  private made(v: JS, rep: Rep, type: Type): i32 {
    const n = g.makeConstant(v, rep, type);
    g.can[n] = kindOf(v);
    if (rep === Rep.Int || rep === Rep.Uint || rep === Rep.Bool) g.low[n] = g.high[n] = g.numberOf(n) | 0;
    return n;
  }

  /** Of what has `Rep.Long` */
  readonly unsigned = new Marked(1);
  abstract isSigned(n: i32): boolean;

  /** In the form that suits it best. */
  constant(v: JS): i32 {
    const isOdd = v === 0 && !heldAsInt32(v);
    let n = isOdd ? undefined : this.nodes.get(v);
    if (n !== undefined) return n;
    if (typeof v === "number") n = heldAsInt32(v) ? this.made(v, Rep.Int, Type.Int) : this.made(v, Rep.Real, Type.Real);
    else n = typeof v === "boolean" ? this.made(v, Rep.Bool, Type.Int) : this.made(v, Rep.Value, typeOf(v));
    if (!isOdd) this.nodes.set(v, n);
    if (v instanceof E.Closure && perishes(v.realm, v.code)) this.it.isPerishable = true;
    return n;
  }

  constantAs(n: i32, rep: Rep): i32 {
    if (g.rep[n] === rep) return n;
    const known = this.recall(N.Constant, n, rep, 0);
    if (known !== 0) return this.found(known);
    const type = rep === Rep.Value ? Type.Value : rep === Rep.Real ? Type.Real : rep === Rep.Long ? Type.Long : Type.Int;
    const made = this.made(rep === Rep.Value ? (g.constantIn(n)) : g.numberOf(n), rep, type);
    if (rep === Rep.Long) g.high[made] = 33;
    this.note(N.Constant, n, rep, 0, made, 0, 0);
    return made;
  }

  get nothing(): i32 {
    return (this.none ||= this.constant(undefined));
  }

  is(n: i32, v: JS): boolean {
    return g.isConstant(n) && g.sample[n] === v;
  }

  // ── facts ──

  private bucket(op: int, a: i32, b: i32, epoch: i32): int {
    return ((Math.imul(op + 2048 * epoch, 0x27d4eb2f) + Math.imul(a, 0x9e3779b1 | 0) + Math.imul(b, 0x85ebca6b | 0)) >>> this.shift) & (BUCKETS - 1);
  }

  note(op: int, a: i32, b: i32, epoch: i32, value: i32, more: i32 = 0, block: i32 = this.block): void {
    if (this.entries === LAST_ENTRY) throw new Unfit("too large");
    const [entry, bucket] = [this.entries++, this.bucket(op, a, b, epoch)], at = placeOfEntry(entry);
    facts[at + Entry.Op] = op;
    facts[at + Entry.A] = a;
    facts[at + Entry.B] = b;
    facts[at + Entry.Epoch] = epoch;
    facts[at + Entry.Value] = value;
    facts[at + Entry.More] = more;
    facts[at + Entry.Block] = block;
    facts[at + Entry.Next] = buckets[bucket];
    buckets[bucket] = entry;
    noted[a & 0xffff] |= 1 << (op & 31);
  }

  /** The entry that holds here, or 0. */
  recall(op: int, a: i32, b: i32, epoch: i32): i32 {
    "use inline";
    return (noted[a & 0xffff] & (1 << (op & 31))) === 0 ? 0 : this.entryFor(op, a, b, epoch);
  }

  /** If it has been noted since the loop has begun */
  recallOfRound(op: int, a: i32, b: i32, epoch: i32): i32 {
    const loop = this.loop;
    this.loop = -1;
    const known = this.recall(op, a, b, epoch);
    this.loop = loop;
    return known !== 0 && facts[placeOfEntry(known) + Entry.Block] >= loop ? known : 0;
  }

  private entryFor(op: int, a: i32, b: i32, epoch: i32): i32 {
    let passed = 0;
    for (let entry = buckets[this.bucket(op, a, b, epoch)]; entry !== 0; entry = facts[placeOfEntry(entry) + Entry.Next]) {
      const at = placeOfEntry(entry);
      if (facts[at + Entry.A] !== a || facts[at + Entry.B] !== b || facts[at + Entry.Op] !== op || facts[at + Entry.Epoch] !== epoch) continue;
      const block = facts[at + Entry.Block];
      if (isOnPath[block & 0xffff] === 0) {
        passed++;
        continue;
      }
      if (epoch !== 0 && block < this.loop) this.borrow(block, 1 << this.partsBy.all[epoch]);
      return entry;
    }
    if (passed > 8) this.weed(this.bucket(op, a, b, epoch));
    return 0;
  }

  /** Nothing comes of a block that is neither above this one nor ahead of a way that is still to be taken. */
  private weed(bucket: int): void {
    "use noinline";
    const newer = (most: i32, way: i32): i32 => Math.max(most, this.ways.all[way + Way.Block]);
    const newest = this.meeting.reduce<i32>(newer, this.outstanding.reduce<i32>(newer, -1));
    for (let [before, entry] = [0, buckets[bucket]]; entry !== 0; entry = facts[placeOfEntry(entry) + Entry.Next]) {
      const [block, next] = [facts[placeOfEntry(entry) + Entry.Block], facts[placeOfEntry(entry) + Entry.Next]];
      if (block <= newest || isOnPath[block] !== 0) before = entry;
      else if (before === 0) buckets[bucket] = next;
      else facts[placeOfEntry(before) + Entry.Next] = next;
    }
  }

  /** What has been found out in that block about these parts of the heap is made use of here. */
  abstract borrow(block: i32, parts: int): void;

  /** On the ways that have been noted since `from`, it is forgotten what was known then. */
  forgetOn(from: i32, parts: int, then: Int32Array): void {
    const now = this.epochs.slice();
    this.changeThese(parts);
    for (let left = parts; left !== 0; left &= left - 1) {
      const part = 31 - Math.clz32(left & -left);
      for (const way of this.outstanding) if (way >= from && this.ways.all[way + Way.Epochs + part] === then[part]) this.ways.all[way + Way.Epochs + part] = this.epochs[part];
      if (now[part] !== then[part]) this.epochs[part] = now[part];
    }
  }

  found(entry: i32): i32 {
    return facts[placeOfEntry(entry) + Entry.Value];
  }

  more(entry: i32): i32 {
    return facts[placeOfEntry(entry) + Entry.More];
  }

  change(heap: int): void {
    this.changeOnly(heap);
    if (heap === Heap.Elements) this.changeOnly(Heap.Rows);
  }

  /** The list that is being written to is none. */
  sparesTables = false;

  storesElement = false;
  /** What has been taken for two has been one. */
  overlaps = false;

  changeOnly(heap: int): void {
    this.partsBy.size = this.epochs[heap] = ++this.lastEpoch;
    this.partsBy.push(heap | 0);
    for (let loop = heap <= Heap.Bytes && !this.storesElement ? this.loop : -1; loop >= 0; loop = g.outer[loop]) g.wild[loop] |= 1 << heap;
    if ((heap === Heap.Elements || heap === Heap.Lengths) && this.it.isRich && !this.sparesTables) this.changeOnly(Heap.Tables);
  }

  changeThese(mask: int): void {
    let last = this.lastEpoch;
    this.partsBy.size = last + 1;
    this.partsBy.take(Heap.Count);
    const parts = this.partsBy.all;
    for (let left = mask & ALL_OF_HEAP; left !== 0; left &= left - 1) this.epochs[(parts[++last] = 31 - Math.clz32(left & -left))] = last;
    this.lastEpoch = last;
  }

  /** Call what it returns when they are over, with the block in which the last has begun. */
  beginRounds(): (last: i32) => void {
    const [before, since, ahead] = [this.block, this.lastEpoch, this.exit()];
    this.add(N.Goto, Rep.None);
    g.ways[before].push(-1);
    this.follow(before, 0);
    const head = this.block;
    return last => {
      let changes = 0;
      for (let it = since + 1; it <= this.lastEpoch; it++) changes |= 1 << this.partsBy.all[it];
      // The last block may go on with what follows.
      [g.input[4 * g.last[before] + 2], g.input[4 * g.last[before] + 1]] = [0 - g.count, 0 - last];
      [g.exitAhead[head], g.end[head], g.changes[head], g.calls[head]] = [ahead, g.blocks - 1, changes | 0, (changes | 0) === (ALL_OF_HEAP | 0)];
    };
  }

  epochOf(heap: int): i32 {
    return heap === Heap.Nothing ? 0 : this.epochs[heap];
  }

  /** What stands for all that it took to get here. */
  pin(): i32 {
    if (this.pinned === 0) g.append(this.block, (this.pinned = g.make(N.Pin, Rep.None, Type.Raw)));
    return this.pinned;
  }

  typeHere(n: i32): int {
    const known = g.rep[n] === Rep.Value ? this.recall(Fact.Type, n, 0, 0) : 0;
    return known === 0 ? g.type[n] : this.more(known);
  }

  kinds(n: i32): int {
    if (g.rep[n] !== Rep.Value || g.isConstant(n)) return g.can[n];
    const known = this.recall(Fact.Kinds, n, 0, 0);
    return known === 0 ? g.can[n] : this.found(known);
  }

  narrow(n: i32, to: int): void {
    if (g.rep[n] === Rep.Value && (this.kinds(n) & ~to) !== 0) this.note(Fact.Kinds, n, 0, 0, this.kinds(n) & to);
  }

  /** What has shown `shapesOf`. */
  shown: i32 = 0;
  private readonly choices: Gc<Gc<E.Shape[]>[]> = [];
  /** For each of them: when shapes were last left. */
  private readonly since = new Pool();

  abstract shapeToBe(n: i32): Gc<E.Shape[]> | null;

  /** It has one of these. */
  shapesOf(n: i32): Gc<E.Shape[]> | null {
    if (g.op[n] === N.Unborn) return this.shapeToBe(n);
    const known = this.recall(Fact.Shape, n, 0, this.epochs[Heap.Shapes]);
    if (known === 0) return this.trustedShapesOf(n);
    const [all, at] = [this.choices[this.more(known)], 4 * this.more(known) - Heap.Left];
    this.shown = this.found(known);
    for (const it of all) if (this.since.all[at + leftBy(it)] !== this.epochs[leftBy(it)]) return null;
    return all;
  }

  /** Shapes that have been asked about while this graph is made, and what has been found */
  private readonly asked: Gc<E.Shape[]> = new Array<E.Shape>(ASKED).fill(E.NO_SHAPE);
  private readonly families: Gc<E.Shape[]> = new Array<E.Shape>(ASKED).fill(E.NO_SHAPE);
  private readonly answers: Gc<Uint8Array> = new Uint8Array(ASKED);

  private askedAt(shape: E.Shape): int {
    const at = shape.hash & (ASKED - 1);
    if (this.asked[at] !== shape) [this.asked[at], this.families[at], this.answers[at]] = [shape, E.NO_SHAPE, 0];
    return at;
  }

  familyOf(shape: E.Shape): E.Shape {
    const at = this.askedAt(shape);
    if (this.families[at] === E.NO_SHAPE) this.families[at] = familyOf(shape);
    return this.families[at];
  }

  isBuiltOn(shape: E.Shape): boolean {
    const at = this.askedAt(shape);
    if ((this.answers[at] & 3) === 0) this.answers[at] |= isBuiltOn(shape) ? 1 : 2;
    return (this.answers[at] & 1) !== 0;
  }

  isCountedOn(shape: E.Shape): boolean {
    return (this.answers[this.askedAt(shape)] & 4) !== 0;
  }

  countOn(shapes: E.Shape[]): i32 {
    this.relies = true;
    for (const shape of shapes) {
      this.it.compact.add(shape);
      this.answers[this.askedAt(shape)] |= 4;
      for (let at: E.Shape | null = shape; at !== null && !at.isCountedOn; at = at.above) at.isCountedOn = true;
    }
    return -1;
  }

  /** Whatever has been called meanwhile */
  trustedShapesOf(n: i32): Gc<E.Shape[]> | null {
    const known = this.recall(Fact.Steady, n, 0, 0);
    if (known === 0) return null;
    const all = this.choices[this.more(known)];
    if (all.some(it => it.isLeft)) return null;
    this.relies = true;
    this.shown = this.found(known);
    for (const it of all) {
      it.isTrusted = true;
      this.it.trusted.add(it);
    }
    return all;
  }

  isSteady(n: i32, it: E.Shape): boolean {
    if (it.isLeft || it.isGrowing || E.tune[22] < (this.it.isRich ? 1 : 2)) return false;
    if (it.isSpecial) return it.isDict && g.isConstant(n) && g.sample[n] instanceof E.JSFunction;
    return it.isDict || !this.familyOf(it).hasDisappointed;
  }

  shapeOf(n: i32): E.Shape | null {
    const all = this.shapesOf(n);
    return all?.length === 1 ? all[0] : null;
  }

  /** Samples in whose place there are plain objects as well */
  private readonly amongPlain = new Set<JSArray>();

  /** What it is at the moment may not get here. */
  isAmongPlain(n: i32): boolean {
    const seen = g.sample[n];
    return this.amongPlain.size > 0 && seen instanceof JSArray && !g.isConstant(n) && this.amongPlain.has(seen) && this.frame.notes.timesAt(this.pc) === 0;
  }

  hasShapes(n: i32, shapes: Gc<E.Shape[]>, guard: i32): void {
    const seen = g.sample[n];
    if (shapes.length > 1 && seen instanceof JSArray && shapes.some(it => !it.isSpecial && !this.isBuiltOn(it))) this.amongPlain.add(seen);
    for (let k = 0; k < 4; k++) this.since.push(this.epochs[Heap.Left + k]);
    this.note(Fact.Shape, n, 0, this.epochs[Heap.Shapes], guard, (this.choices.push(shapes) - 1) | 0);
    if (shapes.every(it => this.isSteady(n, it))) this.note(Fact.Steady, n, 0, 0, guard, (this.choices.length - 1) | 0);
  }

  hasShape(n: i32, shape: E.Shape, guard: i32): void {
    this.hasShapes(n, [shape], guard);
  }

  noteStem(n: i32, stem: E.Shape, guard: i32): void {
    for (let k = 0; k < 4; k++) this.since.push(this.epochs[Heap.Left + k]);
    this.note(K.HasStem, n, 0, this.epochs[Heap.Shapes], guard, (this.choices.push([stem]) - 1) | 0);
  }

  /** What it has been shown to have grown from. `asItWas`: it cannot have grown since. */
  stemOf(n: i32, asItWas: boolean): E.Shape | null {
    const known = this.recall(K.HasStem, n, 0, this.epochs[Heap.Shapes]);
    if (known === 0) return null;
    for (let k = 0; asItWas && k < 4; k++) if (this.since.all[4 * this.more(known) + k] !== this.epochs[Heap.Left + k]) return null;
    this.shown = this.found(known);
    return this.choices[this.more(known)][0];
  }

  leaves(shape: E.Shape): void {
    this.change(leftBy(shape));
  }

  lowest(n: i32): i32 {
    const known = g.isConstant(n) ? 0 : this.recall(Fact.AtLeast, n, 0, 0);
    return known === 0 ? g.low[n] : this.found(known);
  }

  highest(n: i32): i32 {
    const known = g.isConstant(n) ? 0 : this.recall(Fact.AtMost, n, 0, 0);
    return known === 0 ? g.high[n] : this.found(known);
  }

  /** The last block in which its limits have been narrowed, or -1. */
  narrowedIn(n: i32): i32 {
    const [low, high] = [this.recall(Fact.AtLeast, n, 0, 0), this.recall(Fact.AtMost, n, 0, 0)];
    return Math.max(low === 0 ? -1 : facts[placeOfEntry(low) + Entry.Block], high === 0 ? -1 : facts[placeOfEntry(high) + Entry.Block]);
  }

  /** What a test has shown it not to exceed. */
  boundOf(n: i32): i32 {
    const known = this.recall(Fact.Below, n, 0, 0);
    return known === 0 ? 2147483647 : this.found(known);
  }

  isAbove(n: i32): boolean {
    return this.recall(Fact.Above, n, 0, 0) !== 0;
  }

  isBetween(n: i32, low: int, high: int): void {
    if (low > this.lowest(n) && low <= 2147483647) this.note(Fact.AtLeast, n, 0, 0, low | 0);
    if (high < this.highest(n) && high >= -2147483648) this.note(Fact.AtMost, n, 0, 0, high | 0);
  }

  // ── nodes ──

  /** How many there are. */
  unborn = 0;
  abstract bear(n: i32): void;
  hasFitted = false;
  /** It has been taken for an object with slots. */
  abstract fitAtOnce(n: i32): void;
  /** In front of `others`. */
  /** `values`: from `base` on as a frame has them, with `n` in that register. */
  abstract recipe(n: i32, values: Int32Array, base: int, register: int, others: i32): i32;
  /** Of what drives a generator: where its state is kept. Else 0. */
  abstract placeOfState(n: i32): int;

  /** In the place of a register of a generator that is not going to be read */
  get dead(): i32 {
    return this.constant(E.HANDED_OVER);
  }
  drives = false;

  /** The operands go by unit. */
  add(op: int, rep: Rep, a: i32 = 0, b: i32 = 0, c: i32 = 0, d: i32 = 0): i32 {
    if (this.unborn > 0) this.bearThese(a, b, c, d);
    if (this.hasFitted && op < N.Constant) for (const [k, it] of [a, b, c, d].entries()) if (isFit(it) && !fits(this.typeHere(it), reads[4 * op + k])) this.fitAtOnce(it);
    const n = g.make(op, rep, op < N.Constant ? writes[op] : Type.Raw, a, b, c, d);
    g.code[n] = this.numbered;
    g.pc[n] = this.pc;
    g.append(this.block, n);
    return n;
  }

  private bearThese(a: i32, b: i32, c: i32, d: i32): void {
    if (g.op[a] === N.Unborn) this.bear(a);
    if (g.op[b] === N.Unborn) this.bear(b);
    if (g.op[c] === N.Unborn) this.bear(c);
    if (g.op[d] === N.Unborn) this.bear(d);
  }

  /** It may give up. */
  try(op: K, why: Why, rep: Rep, a: i32 = 0, b: i32 = 0, c: i32 = 0, d: i32 = 0): i32 {
    const exit = givesUp[op] !== 0 || op === K.Add || op === K.Sub ? this.exit() : 0;
    const n = this.add(op, rep, a, b, c, d);
    g.exit[n] = exit;
    g.why[n] = why;
    return n;
  }

  /** The same operands give the same result, as long as that part of the heap has not changed. `x`: the fifth unit. */
  compute(op: K, rep: Rep, b: i32, c: i32 = 0, heap: int = Heap.Nothing, why: Why = Why.Kind, x: int = 0): i32 {
    const [key, epoch] = [c !== 0 ? c : 0 - x, this.epochOf(heap)];
    const known = this.recall(op, b, key, epoch);
    if (known !== 0) return this.found(known);
    const n = this.try(op, why, rep, 0, b, c);
    g.unit[8 * n + 5] = x;
    g.heap[n] = heap + 2;
    this.note(op, b, key, epoch, n);
    return n;
  }

  /** It only gives up. */
  demand(op: K, why: Why, a: i32, x: int = 0, heap: int = Heap.Nothing): i32 {
    const epoch = this.epochOf(heap);
    const known = this.recall(op, a, x, epoch);
    if (known !== 0) return this.found(known);
    const n = this.try(op, why, Rep.None, a);
    g.unit[8 * n + 5] = x;
    g.heap[n] = heap + 2;
    this.note(op, a, x, epoch, n);
    return n;
  }

  /** Returns the constant, which stands for it from here on. */
  demandThis(n: i32, v: JS, why: Why): i32 {
    const [it, values] = [this.constant(v), this.frame.values];
    if (n === it) return it;
    this.demand(K.IsThis, why, g.rep[n] === Rep.Value && g.op[n] !== N.Unborn ? n : this.escaped(n), this.sew(v));
    this.note(Fact.Is, n, 0, 0, it);
    for (let r = 0; r < values.length; r++) if (values[r] === n) this.exchange(r, it);
    return it;
  }

  /** By what is the same from here on */
  exchange(register: int, n: i32): void {
    this.frame.replaced.push(register | 0, this.values[register], n, this.block);
    this.put(register, n);
  }

  /** What an instruction has found on one of its ways does not hold on the others. */
  putBack(): void {
    const all = this.frame.replaced;
    for (let at = all.length - 4; at >= 0 && !this.isOnTheWay(all[at + 3]); at -= 4) {
      if (this.values[all[at]] === all[at + 2]) this.put(all[at], all[at + 1]);
      all.length = at;
    }
  }

  resolved(n: i32): i32 {
    const known = g.rep[n] === Rep.Value && !g.isConstant(n) ? this.recall(Fact.Is, n, 0, 0) : 0;
    return known === 0 ? n : this.found(known);
  }

  /** Only of what has just been made, since it may follow from what is only known here. */
  range(n: i32, low: number, high: number): i32 {
    if (n !== g.count - 1) return n;
    g.low[n] = Math.max(g.low[n], low) | 0;
    g.high[n] = Math.min(g.high[n], high) | 0;
    return n;
  }

  seen(n: i32, sample: JS | Empty): i32 {
    if (g.sample[n] === EMPTY) g.sample[n] = sample;
    return n;
  }

  // ── where the interpreter takes over ──

  /** With the registers that are read from `from` or from `other` on, but for one. */
  private describe(pc: u32, from: int, other: int, but: int, values: Gc<Int32Array>, offset: int): i32 {
    const f = this.frame, exits = g.exits, terrain = f.course.terrain, nothing = this.nothing;
    const given = f.code.needsArguments || f.isTrap ? f.given.length : 0;
    const at = exits.take(At.Size + 2 * (f.code.registers + 1 + given)), all = exits.all.subarray(at);
    let end: int = At.Size;
    const entry = (r: int, n: i32): void => {
      all[end + 1] = n;
      all[end] = r;
      end += 2;
    };
    for (let word = 0; word < terrain.words; word++) {
      let live = (from < 0 ? 0 : terrain.liveAt(from, word)) | (other < 0 ? 0 : terrain.liveAt(other, word));
      for (; live !== 0; live &= live - 1) {
        const r = word * 32 + 31 - Math.clz32(live & -live);
        if (r === but || values[offset + r] === nothing) continue;
        entry(r, f.saved.size > 0 && f.saved.get(r) === values[offset + r] ? this.constant(E.HANDED_OVER) : values[offset + r]);
      }
    }
    for (let i = 0; i < given; i++) entry(i - given, f.given[i]);
    exits.size = (at + end) | 0;
    all[At.Count] = (end - At.Size) >> 1;
    all[At.Into] = all[At.Outcome] = all[At.After] = all[At.Recipes] = all[At.Survey] = all[At.Sewn] = 0;
    all[At.Around] = f.around;
    all[At.Code] = f.number;
    all[At.Pc] = pc;
    all[At.Given] = given;
    all[At.Head] = f.callee;
    all[At.Head + 1] = terrain.asksForThis || f.target !== nothing || f.code.needsArguments ? f.self : nothing;
    all[At.Head + 2] = f.target;
    all[At.Head + 3] = values[offset + f.code.registers];
    all[At.Head + 4] = f.from || nothing;
    all[At.Head + 5] = f.count || nothing;
    return at;
  }

  private withRecipes(exit: i32): i32 {
    if (this.unborn === 0) return exit;
    let recipes = 0;
    const look = (k: int, values: Int32Array, base: int, register: int): void => {
      const n = g.exits.all[k];
      if (g.op[n] !== N.Unborn || g.recipeFor(exit, n) !== 0) return;
      const [it, state] = [(recipes = this.recipe(n, values, base, register, recipes)), this.placeOfState(n)];
      g.exits.all[exit + At.Recipes] = recipes;
      for (let part = 0; part < g.exits.all[it + Recipe.Count]; part++) look(it + Recipe.Size + part, values, base + state + 1, state === 0 ? -1 : part - Kept.Registers);
    };
    for (let at = exit, f: Frame | null = this.frame; at !== 0; at = g.exits.all[at], f = f!.caller) {
      if (f!.keptAt !== 0) look(at + At.Head + 2, f!.caller!.values, 0, f!.caller!.code.ops[f!.site + (opAt(f!.caller!.code, f!.site) === Op.IterClose ? 1 : 2)]);
      for (let k = at + At.Head; k < at + At.Count; k++) look(k, f!.values, 0, -1);
      for (let k = at + At.Size, end = k + 2 * g.exits.all[at + At.Count]; k < end; k += 2) look(k + 1, f!.values, 0, g.exits.all[k]);
    }
    return exit;
  }

  /** To do the current instruction over. */
  exit(): i32 {
    return (this.lastExit ||= this.exitTo(this.pc));
  }

  exitTo(pc: u32, values: Gc<Int32Array> = this.frame.values, offset: int = 0): i32 {
    return this.withRecipes(this.describe(pc, pc, -1, -1, values, offset));
  }

  get handler(): int {
    const code = this.frame.code;
    const at = code.handlers.length === 0 ? -1 : E.handlerFor(code, this.pc);
    return at < 0 ? -1 : code.handlers[at + 2];
  }

  get mayBeCaught(): boolean {
    return this.frame.isCaught || this.handler >= 0;
  }

  /** In the middle of a call. */
  during(outcome: Outcome, into: int): i32 {
    const handler = this.handler, isReplaced = isKept(outcome) && !(handler >= 0 && this.frame.course.terrain.isLive(handler, into));
    const at = this.describe(this.pc, outcome >= Outcome.Resumed ? this.pc : this.after, handler, isReplaced ? into : -1, this.frame.values, 0);
    g.exits.all[at + At.Into] = into;
    g.exits.all[at + At.Outcome] = outcome;
    g.exits.all[at + At.After] = this.after - this.pc;
    return at;
  }

  /** One more than the number of the current instruction among those that call. */
  place(): u32 {
    return (this.lastPlace ||= this.newPlace(0));
  }

  private newPlace(native: u32): u32 {
    const [f, places] = [this.frame, this.it.places];
    if (places.length >= Place.Size * 65535) throw new Unfit("too many calls");
    places.push(f.number, this.pc, f.place, g.isConstant(f.callee) ? this.sew(g.sample[f.callee] as JS) + 1 : 0, native);
    return Math.trunc(places.length / Place.Size) >>> 0;
  }

  private isAt(n: i32, place: u32): void {
    g.setWide(n, 6, E.IN_COPY + E.IN_PLAIT + this.it.id * 65536 + place - 1);
  }

  /** As in `Place.Native` */
  callsNative(n: i32, native: u32): i32 {
    this.isAt(n, this.newPlace(native));
    return n;
  }

  /** It says where it is, and may throw. */
  mayThrow(n: i32): i32 {
    this.isAt(n, this.place());
    if (this.mayBeCaught) g.rescue[n] = this.withRecipes(this.describe(this.pc, this.handler, -1, -1, this.frame.values, 0));
    this.isDeep = true;
    return n;
  }

  /** It may run any code. `settle` has to follow. */
  far(op: K, rep: Rep, a: i32 = 0, b: i32 = 0, c: i32 = 0, d: i32 = 0): i32 {
    const n = this.mayThrow(this.add(op, rep, a, b, c, d));
    this.changeThese(ALL_OF_HEAP);
    for (let loop = this.loop; loop >= 0; loop = g.outer[loop]) [g.calls[loop], g.wild[loop]] = [true, g.wild[loop] | (g.MAY_BE_BRIEF - 1)];
    if (this.loop >= 0) this.callsIn.push(this.block);
    this.noteFar();
    this.isUnsettled = true;
    return n;
  }

  readonly callsIn: Gc<i32[]> = [];
  abstract noteFar(): void;
  isUnsettled = false;
  /** The last call is to be counted. */
  owes = false;
  /** What it calls has calls that do not go in place. */
  passesOn = false;
  abstract noteCall(): void;

  /** Once the registers have what the instruction gives. */
  settle(next: u32 = this.after): void {
    if (!this.isUnsettled || this.block < 0) return;
    this.isUnsettled = false;
    const n = this.add(K.Doubt, Rep.None);
    g.exit[n] = this.exitTo(next);
    g.why[n] = Why.Doubt;
    if (this.owes) this.tally(g.exit[n]);
    if (!this.owes || this.passesOn) this.noteCall();
    this.owes = false;
  }

  /** A rich plait would have done better. */
  tally(exit: i32): void {
    const n = this.add(this.loop < 0 ? K.Tally : K.TallyRound, Rep.None);
    g.unit[8 * n + 5] = this.it.id;
    if (this.loop >= 0) [g.exit[n], g.why[n]] = [exit, Why.Doubt];
  }

  leave(why: Why, exit: i32 = this.exit()): void {
    const n = this.add(K.Leave, Rep.None);
    g.exit[n] = exit;
    g.why[n] = why;
    g.isAside[this.block] ||= g.from[this.block].length === 1 && why !== Why.Round;
    this.block = -1;
  }

  /** On what is found under that name from there on. */
  rely(key: Key, start: E.JSObject | null): void {
    this.relies = true;
    if (start !== null && key !== E.symAbove) E.consult(start, E.holderOf(start, key), key);
    E.relyOn(this.it, key, start);
  }

  /** On a variable, or else on that there is no other. */
  relyOnScope(info: E.ScopeInfo, i: int): void {
    this.relies = info.isRelied = true;
    if (i >= 0) (info.relied ??= new Set<int>()).add(i);
    if (!this.it.infos.includes(info)) this.it.infos.push(info);
    if (i >= 0) this.it.variables.add(variableIn(this.it.infos.indexOf(info), i));
  }

  // ── blocks ──

  enter(b: i32): void {
    let top = g.above[b];
    while (top >= 0 && isOnPath[top] === 0) top = g.above[top];
    for (let i = this.depth - 1; i >= 0 && path[i] !== top; i--) isOnPath[path[i]] = 0;
    this.depth = (g.level[b] + 1) | 0;
    for (let at = b; at !== top; at = g.above[at]) isOnPath[(path[g.level[at]] = at)] = 1;
    this.block = b;
    this.pinned = this.lastExit = 0;
  }

  /** All ways here go through it. */
  isOnTheWay(b: i32): boolean {
    return b >= 0 && isOnPath[b] !== 0;
  }

  private readonly outstanding: Gc<i32[]> = [];
  /** How many tests have a way that has not even been noted. */
  splits = 0;

  /** Whether all ways that have been noted from there on have met again. */
  haveMet(since: i32): boolean {
    return this.outstanding.every(way => way < since);
  }

  private isTaken(way: i32): void {
    const all = this.outstanding;
    let it = all.pop()!;
    for (let i = all.length - 1; it !== way; i--) [all[i], it] = [it, all[i]];
  }

  /** Notes a way out of a block, in front of `others`. */
  way(from: i32, which: int, values: Int32Array, others: i32): i32 {
    const at = this.ways.take(Way.Values + values.length);
    const all = this.ways.all;
    this.outstanding.push(at);
    all[at + Way.Next] = others;
    all[at + Way.Block] = from;
    all[at + Way.Which] = which;
    all.set(this.epochs, at + Way.Epochs);
    all.set(values, at + Way.Values);
    return at;
  }

  /** Ends the block. */
  go(values: Int32Array, others: i32): i32 {
    this.end();
    const it = this.way(this.block, 0, values, others);
    this.block = -1;
    return it;
  }

  private end(): void {
    const before = g.last[this.block];
    g.input[4 * this.add(N.Goto, Rep.None) + 3] = 0 - before;
    g.ways[this.block].push(-1);
  }

  link(from: i32, which: int, to: i32): void {
    g.ways[from][which] = to;
    g.from[to].push(from);
  }

  /** A block to which only that way leads. */
  follow(from: i32, which: int): void {
    const b = g.newBlock(from, this.loop);
    this.link(from, which, b);
    this.enter(b);
    this.putBack();
  }

  /** `n` in that form, at the end of the current block, if that takes no test. */
  abstract converted(n: i32, rep: Rep): i32;
  abstract takenOnTheWay(n: i32, rep: Rep): i32;
  /** How to hold what meets there, of which not all is known to be a number */
  abstract numbersAmong(all: i32[], r: int, pc: int): Rep;
  abstract origin(n: i32): i32;
  /** Something else may lead to it from now on. */
  abstract escaped(n: i32): i32;

  private common(all: i32[]): Rep {
    let rep: Rep = g.rep[all[0]];
    for (const n of all) {
      const its: Rep = g.rep[n];
      if (its === rep) continue;
      const areNumbers = rep !== Rep.Value && its !== Rep.Value && rep !== Rep.Bool && its !== Rep.Bool;
      rep = !areNumbers ? Rep.Value : rep === Rep.Real || its === Rep.Real ? Rep.Real : Rep.Long;
    }
    return rep;
  }

  anyOf(rep: Rep): i32 {
    return rep === Rep.Value ? this.nothing : this.constant(rep === Rep.Bool ? false : 0);
  }

  /** Reopens the end of a way. */
  private reopen(way: i32): void {
    const all = this.ways.all;
    const from = all[way + Way.Block];
    this.epochs.set(all.subarray(way + Way.Epochs, way + Way.Values));
    if (g.op[g.last[from]] !== N.Goto) {
      this.follow(from, all[way + Way.Which]);
      return;
    }
    const before = 0 - g.input[4 * g.last[from] + 3];
    if (before === 0) g.first[from] = 0;
    else g.next[before] = 0;
    g.last[from] = before;
    g.ways[from].length = 0;
    this.enter(from);
  }

  // Of `arrive`
  private readonly meeting: Gc<i32[]> = [];
  private readonly phis: Gc<i32[]> = [];
  private readonly registers: Gc<int[]> = [];
  private readonly options: Gc<i32[]> = [];
  private readonly ends: Gc<i32[]> = [];
  private readonly which: Gc<int[]> = [];
  private readonly shapes: Gc<(Gc<E.Shape[]> | null)[]> = [];

  /** Where those ways meet. False if there are none. `liveAt`: negative if all values matter. */
  arrive(first: i32, into: Int32Array, liveAt: int): boolean {
    if (first === 0) return false;
    if (liveAt >= 0) this.frame.replaced.length = 0;
    const from = (way: i32): i32 => this.ways.all[way + Way.Block];
    let count = 0;
    for (let at = first; at !== 0; at = this.ways.all[at + Way.Next], count++) this.isTaken(at);
    into.set(this.ways.all.subarray(first + Way.Values, first + Way.Values + into.length));
    if (count === 1 && (from(first) === g.blocks - 1 || g.op[g.last[from(first)]] !== N.Goto)) {
      this.reopen(first);
      this.putBack();
      this.renew(into, liveAt);
      return true;
    }
    const { meeting: ways, phis, registers, options: all } = this, terrain = this.frame.course.terrain;
    ways.length = phis.length = registers.length = 0;
    for (let at = first; at !== 0; at = this.ways.all[at + Way.Next]) ways.push(at);
    ways.reverse();
    const [waiting, parts] = [[] as int[], [] as i32[]];
    const newPhi = (all: i32[], register: int): i32 => {
      const rep = this.common(all), mayLeave = rep === Rep.Value && register >= 0 && liveAt >= 0;
      const phi = g.make(N.Phi, mayLeave ? this.numbersAmong(all, register, liveAt) : rep, Type.Raw);
      [g.low[phi], g.high[phi], g.can[phi]] = [2147483647, -2147483648, 0];
      phis.push(phi);
      registers.push(register);
      return phi;
    };
    const own = liveAt < 0 ? 0 : this.frame.code.registers, noted = this.ways.all, nothing = this.nothing;
    let live: u32 = 0;
    for (let r = 0; r < into.length; r++) {
      if ((r & 31) === 0 && r < own) live = terrain.liveAt(liveAt, r >> 5);
      if (r < own ? ((live >>> (r & 31)) & 1) === 0 : liveAt >= 0 && !terrain.matters(liveAt, r)) {
        into[r] = nothing;
        continue;
      }
      let differ = 0;
      for (const way of ways) differ |= noted[way + Way.Values + r] ^ into[r];
      if (differ === 0) continue;
      if (ways.every(way => this.origin(noted[way + Way.Values + r]) === this.origin(into[r]))) {
        into[r] = this.origin(into[r]);
        continue;
      }
      all.length = 0;
      for (const way of ways) all.push(noted[way + Way.Values + r]);
      if (this.drives && all.includes(this.dead)) {
        const rest = all.filter(n => n !== this.dead), isOne = g.isConstant(rest[0]) && rest.every(n => n === rest[0]);
        into[r] = isOne ? rest[0] : newPhi(rest, r);
        for (const [i, way] of ways.entries()) if (all[i] === this.dead) this.ways.all[way + Way.Values + r] = this.anyOf(g.rep[into[r]]);
        continue;
      }
      if (g.op[into[r]] !== N.Unborn || !this.canWait(all, ways, into.length, r, liveAt)) {
        into[r] = newPhi(all, r);
        continue;
      }
      waiting.push(r);
      for (let k = 0; this.partOfUnborn(into[r], k) !== 0; k++) {
        const these = all.map<i32>(n => this.partOfUnborn(n, k));
        parts.push(these.every(n => n === these[0]) ? these[0] : newPhi(these, r + (k + 1) * PART));
      }
    }
    const places = this.placesOn(ways), place = places.length === 0 ? 0 : newPhi(places, -1), stored = this.stored, numbers: i32[] = [];
    for (let k = 0; liveAt >= 0 && k < stored.length; k += 4) {
      const these = this.numbersOn(ways, k);
      numbers.push(these.length === 0 ? 0 : these.every(n => n === these[0]) ? these[0] : newPhi(these, -1 - Math.trunc(places.length / count)));
      if (g.op[numbers[k >> 2]] === N.Phi && g.block[numbers[k >> 2]] < 0) places.push(...these);
    }
    if (phis.length === 0) {
      const b = g.newBlock(ways.reduce<i32>((above, way) => g.commonlyAbove(above, from(way)), from(first)), this.loop);
      for (const way of ways) this.link(from(way), noted[way + Way.Which], b);
      this.meet(b, ways);
    } else this.meetWith(phis, registers, places, ways, into.length, liveAt);
    ways.length = 0;
    for (const r of waiting) into[r] = this.oneFor(into[r], parts);
    this.renew(into, liveAt);
    if (place !== 0) this.note(K.PlaceOfKey, this.lastTable, this.lastKey, this.epochs[Heap.Entries], place);
    for (const [k, n] of numbers.entries()) if (n !== 0) this.note(stored[4 * k], stored[4 * k + 1], stored[4 * k + 2], this.epochs[stored[4 * k + 3]], n);
    return true;
  }

  private meet(b: i32, ways: i32[]): void {
    const [noted, first] = [this.ways.all, ways[0] + Way.Epochs];
    let changed = 0;
    this.epochs.set(noted.subarray(first, first + Heap.Count));
    for (let i = 1; i < ways.length; i++) {
      const its = noted.subarray(ways[i] + Way.Epochs, ways[i] + Way.Values);
      for (let k = 0; k < Heap.Count; k++) if (its[k] !== this.epochs[k]) changed |= 1 << k;
    }
    this.changeThese(changed);
    this.enter(b);
    this.putBack();
  }

  private takenOn(way: i32, v: i32, rep: Rep, to: int): i32 {
    const [values, pc] = [this.frame.values, this.pc], met = values.slice();
    values.set(this.ways.all.subarray(way + Way.Values, way + Way.Values + values.length));
    this.at(to >>> 0);
    const n = this.takenOnTheWay(v, rep);
    values.set(met);
    this.at(pc);
    return n;
  }

  /** `count`: of the values of a way */
  private meetWith(phis: i32[], registers: int[], places: i32[], ways: i32[], count: int, liveAt: int): void {
    const from = (way: i32): i32 => this.ways.all[way + Way.Block], areOwn = count > 1;
    const { ends, which, shapes } = this, given: Gc<i32[]> = [];
    ends.length = which.length = shapes.length = 0;
    for (const [i, way] of ways.entries()) {
      const valueOf = (k: int): i32 => {
        if (registers[k] < 0) return places[(-1 - registers[k]) * ways.length + i];
        const n = this.ways.all[way + Way.Values + (registers[k] % PART)];
        return registers[k] < PART ? n : this.partOfUnborn(n, Math.trunc(registers[k] / PART) - 1);
      };
      const values: Gc<Int32Array> = areOwn && this.unborn > 0 ? this.ways.all.slice(way + Way.Values, way + Way.Values + count) : this.frame.values;
      const late = this.unborn === 0 ? [] : registers.map<boolean>((r, k) => r >= 0 && r < PART && this.isLeftOver(valueOf(k), values, areOwn ? r : -1, liveAt));
      const converts = late.includes(true) || phis.some((phi, k) => g.rep[phi] !== g.rep[valueOf(k)] && !g.isConstant(valueOf(k)));
      let isSplit = converts && g.op[g.last[from(way)]] !== N.Goto;
      if (converts) this.reopen(way);
      else {
        this.enter(from(way));
        this.epochs.set(this.ways.all.subarray(way + Way.Epochs, way + Way.Values));
      }
      for (const [k, phi] of phis.entries()) {
        const isTaken = g.rep[valueOf(k)] === Rep.Value && g.rep[phi] !== Rep.Value;
        isSplit &&= !isTaken;
        const n = isTaken ? this.takenOn(way, valueOf(k), g.rep[phi], liveAt) : late.at(k) === true ? this.anew(valueOf(k)) : this.converted(valueOf(k), g.rep[phi]);
        given.push(n);
        if (g.rep[n] === Rep.Value) this.escaped(n);
        g.type[phi] = i === 0 ? this.typeHere(n) : join(g.type[phi], this.typeHere(n));
        g.can[phi] |= this.kinds(n);
        g.low[phi] = Math.min(g.low[phi], this.lowest(n));
        g.high[phi] = Math.max(g.high[phi], g.rep[phi] === Rep.Long ? g.high[n] : this.highest(n));
        if (g.rep[phi] === Rep.Long && this.isSigned(valueOf(k))) this.unsigned.delete(phi);
        else if (g.rep[phi] === Rep.Long && i === 0) this.unsigned.add(phi);
        if (g.sample[n] != null && (g.rep[n] !== Rep.Value || (kindOf(g.constantIn(n)) & this.kinds(n)) !== 0)) this.seen(phi, g.sample[n]);
        const its = g.rep[phi] === Rep.Value ? this.shapesOf(n) : null;
        if (i === 0) shapes.push(its);
        else shapes[k] = union(shapes[k], its);
      }
      ends.push(converts ? this.block : from(way));
      which.push(converts ? 0 : this.ways.all[way + Way.Which]);
      if (!converts) continue;
      g.isAside[this.block] ||= isSplit;
      this.ways.all[way + Way.Block] = this.block;
      this.end();
    }
    const b = g.newBlock(ends.reduce<i32>((above, end) => g.commonlyAbove(above, end), ends[0]), this.loop);
    for (const [i, end] of ends.entries()) this.link(end, which[i], b);
    for (const phi of phis) g.block[phi] = b;
    [g.phis[b], g.given[b]] = [phis.slice(), given];
    this.meet(b, ways);
    for (const [k, phi] of phis.entries()) if (shapes[k] !== null) this.hasShapes(phi, shapes[k]!, phi);
  }

  /** It grows with all that may refer to a node. */
  get recorded(): int {
    return this.entries + g.exits.size;
  }

  /** The ways from `first` on, each with one value, have met in the current block, which is taken away again. */
  eachThatHasMet(first: i32, visit: (n: i32, converted: i32, isLast: boolean) => void): void {
    const [given, ways] = [g.given[this.block], [] as i32[]];
    for (let at = first; at !== 0; at = this.ways.all[at + Way.Next]) ways.push(at);
    g.dropBlock();
    for (let k = 0; ways.length > 0; k++) {
      const way = ways.pop()!;
      this.reopen(way);
      visit(this.ways.all[way + Way.Values], given[k], ways.length === 0);
    }
  }

  /** As `arrive` by the only way, which has just been come by, and not been noted */
  goOnIn(b: i32, values: Int32Array, liveAt: int): void {
    this.block = b;
    this.pinned = this.lastExit = 0;
    this.renew(values, liveAt);
  }

  private renew(values: Int32Array, liveAt: int): void {
    const f = this.frame;
    for (let r = 0; this.unborn > 0 && r < values.length; r++) {
      const matters = liveAt < 0 || f.course.terrain.matters(liveAt, r);
      if (matters && this.isLeftOver(values[r], f.values, values.length > 1 ? r : -1, liveAt)) values[r] = this.anew(values[r]);
    }
  }

  /** The table and the key of the last entry that has been put */
  lastTable: i32 = 0;
  lastKey: i32 = 0;

  /** By way, where that is, if it is known on all and some have changed tables */
  private placesOn(ways: i32[]): i32[] {
    const epochOn = (way: i32): i32 => this.ways.all[way + Way.Epochs + Heap.Entries];
    if (this.lastTable === 0 || ways.every(way => epochOn(way) === epochOn(ways[0]))) return [];
    const all = ways.map<i32>(way => {
      this.enter(this.ways.all[way + Way.Block]);
      const known = this.recall(K.PlaceOfKey, this.lastTable, this.lastKey, epochOn(way));
      return known === 0 ? 0 : this.found(known);
    });
    if (!all.includes(0)) return all;
    this.lastTable = 0;
    return [];
  }

  /** Of the last numbers that have been stored: the fact, what it is about, and the part of the heap */
  private readonly stored: Gc<i32[]> = [];

  noteStore(fact: int, o: i32, place: int, heap: int, value: i32, more: i32 = 0): void {
    const all = this.stored;
    this.note(fact, o, place, this.epochs[heap], value, more);
    if (g.rep[value] !== Rep.Int && g.rep[value] !== Rep.Real) return;
    for (let k = 0; k < all.length; k += 4) if (all[k] === fact && all[k + 1] === o && all[k + 2] === place) return;
    if (all.push(fact | 0, o, place | 0, heap | 0) > 4 * MOST_STORED) all.splice(0, 4);
  }

  /** By way, what is there, if that is known on all since the loop has begun and some have changed it */
  private numbersOn(ways: i32[], k: int): i32[] {
    const it = this.stored, epochOn = (way: i32): i32 => this.ways.all[way + Way.Epochs + it[k + 3]];
    if (ways.every(way => epochOn(way) === epochOn(ways[0]))) return [];
    const all: i32[] = [];
    for (const way of ways) {
      this.enter(this.ways.all[way + Way.Block]);
      const known = this.recallOfRound(it[k], it[k + 1], it[k + 2], epochOn(way));
      if (known === 0) break;
      const n = this.found(known), is = g.rep[n] === Rep.Value ? this.recall(Fact.Is, n, 0, 0) : 0;
      all.push(is === 0 ? n : this.found(is));
    }
    const rep = this.common(all.length === 0 ? [this.nothing] : all);
    return all.length === ways.length && (rep === Rep.Int || rep === Rep.Real) && all.every(n => g.rep[n] === rep || g.isConstant(n)) ? all : [];
  }

  /** Objects that are not made yet, one from each way, to which nothing else leads. */
  private canWait(all: i32[], ways: i32[], count: int, register: int, liveAt: int): boolean {
    const above = ways.reduce<i32>((it, way) => g.commonlyAbove(it, this.ways.all[way + Way.Block]), this.ways.all[ways[0] + Way.Block]);
    const isAlone = (n: i32, i: int): boolean => {
      const values = this.ways.all.subarray(ways[i] + Way.Values, ways[i] + Way.Values + count);
      return values.indexOf(n) === values.lastIndexOf(n) && values.every(it => it === n || !this.leadsToIt(it, n));
    };
    const isOwn = (n: i32, i: int): boolean => count > 1 && this.isOwnOf(n, this.ways.all.slice(ways[i] + Way.Values, ways[i] + Way.Values + count), register, liveAt);
    return all.every((n, i) => this.isLike(n, all[0]) && (this.isBelow(n, above) ? isAlone(n, i) : isOwn(n, i)));
  }

  /** Neither is made yet, and they would have the same shape. */
  abstract isLike(n: i32, other: i32): boolean;
  /** It has come up below that block. */
  abstract isBelow(n: i32, above: i32): boolean;
  /** It has come up in this loop, and only that register has it. */
  abstract isOwnOf(n: i32, values: Gc<Int32Array>, register: int, liveAt: int): boolean;
  abstract leadsToIt(from: i32, n: i32): boolean;
  /** It has been thought of in a loop that is over, and only that register has it. So it can be made later, if at all. */
  abstract isLeftOver(n: i32, values: Gc<Int32Array>, register: int, liveAt: int): boolean;
  abstract anew(n: i32): i32;
  /** Or 0. */
  abstract partOfUnborn(n: i32, k: int): i32;
  /** It takes its parts from the front. */
  abstract oneFor(like: i32, parts: i32[]): i32;
}
