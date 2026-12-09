"use dough";
// Variables, properties and elements.
import { badgeOf, EMPTY, entryInOrder, heldAsInt32, stageOf } from "dough";
import * as E from "../index.ts";
import { Cache, Closure, JSObject, Loose, NO_SHAPE, O, P, realm, Scope, Shape, TDZ, Assigned } from "../index.ts";
import type { JS, Key } from "../index.ts";
import { Adding, AMONG_ANYTHING, Asked, K, Type } from "./cases.ts";
import { ALL_OF_HEAP, At, fits, g, Heap, MAY_PAIR, N, Recipe, Rep, STAYS, Staged, Unfit } from "./graph.ts";
import { Kept, Outcome } from "./leave.ts";
import { Nest } from "./natives.ts";
import { kindOf, LARGE, Seen, slotOf, strayed, Why } from "./notes.ts";
import { Frame } from "./frame.ts";
import { fieldOf, markOf, writtenField } from "./fields.ts";
import { Fact, isFit, Marked, MOST_SHAPES } from "./state.ts";
import { sizeAt } from "./terrain.ts";
import { Tests } from "./tests.ts";

export const MOST_STAGED = 4;

export const enum How {
  Own,
  Constant,
  Inherited,
  Accessor,
  OwnAccessor,
  Adds,
  /** A constant, for objects that may have no slots. */
  Method,
}

/** What an access comes to for objects of some shapes. */
export class Case {
  readonly shapes: Gc<Shape[]>;
  /** It holds for what has grown from the shape as well. */
  isStem = false;
  /** It is for fitted objects at the stages of the shapes. If they own it: what `entryInOrder` says. */
  isStaged = false;
  entry: u32 = 0;
  /** What the shapes say at `slot` that inherit it, or 0 */
  mark: u16 = 0;
  constructor(
    readonly shape: Shape,
    readonly how: How,
    readonly slot: int,
    /** The value, the holder, the function, or the next shape. */
    readonly what: JS,
  ) {
    this.shapes = [shape];
  }

  /** A value, an integer, a boolean, a number */
  get form(): int {
    return Math.max((this.entry & 15) - 10, 0);
  }

  /** There is room for three. */
  stage(k: int): u16 {
    return this.shapes[Math.min(k, this.shapes.length - 1)].stage;
  }
}

/** Those that come to the same are taken together. */
/** What stands for arrays that a plait makes has none. */
export const shapeLike = (seen: Loose): Shape => (seen.ownShape === NO_SHAPE ? realm.arrayShape : seen.ownShape);

export const isLoose = (shape: Shape): boolean => shape !== NO_SHAPE && shape.stage === 0;

function grouped(all: Case[]): Case[] {
  const groups: Case[] = [];
  for (const it of all) {
    if (groups.some(other => other.shapes.includes(it.shape))) continue;
    const like = groups.find(other => other.how === it.how && other.slot === it.slot && other.what === it.what && it.how !== How.Adds);
    if (like === undefined || like.shapes.length === MOST_SHAPES) groups.push(it);
    else like.shapes.push(it.shape);
  }
  return groups.length === 1 ? groups : groups.flatMap(it => (it.shapes.length < MOST_SHAPES ? [it] : [it, new Case(it.shapes.pop()!, it.how, it.slot, it.what)]));
}

class Alone {
  usedIn: i32 = -1;
  constructor(
    readonly site: number,
    readonly trail: i32,
  ) {}
}

export class Birth {
  /** As long as it is not made: what it consists of, and after what it would have to be. */
  readonly parts: Gc<i32[]> = [];
  readonly keys: Gc<Key[]> = [];
  shapes: Gc<Shape[]> | null = null;
  awaited: E.Awaited | null = null;
  block: i32 = 0;
  after: i32 = 0;
  /** The outermost loop in which it has been read, if it was there ahead of it, or -1. */
  readIn: i32 = -1;
  isShared = false;
  /** How often it gets something under a name that is computed */
  filledIn: int = 0;
  /** Of a typed array: the way out ahead of its last change */
  way: i32 = 0;
  /** See `modelOf`. */
  model: i32 = 0;
  /** Of an iterator: which register has it, and where the frame keeps how far it has got. */
  register: int = -1;
  place: int = 0;
  /** Of a scope: the closures and scopes that have been thought of in it. */
  readonly inside: Gc<i32[]> = [];
  /** Of a match: where the groups are, as far as it has been asked */
  readonly places: Gc<i32[]> = [];
  constructor(
    readonly site: number,
    readonly trail: i32,
    readonly loop: i32,
    readonly splits: int,
    readonly ways: i32,
    readonly began: i32,
    public room: int,
  ) {}
}

// As in weave-ways.ts
const ROOMS = [2, 4, 6, 8, 12, 16];

const MANY_SURPRISES = 6;
export const MOST_LISTED = 16;
function isNowhere(key: Key, from: E.JSObject): boolean {
  for (let at: E.JSObject | null = from; at !== null; at = at.shape.proto) if (!E.isCacheable(at, key) || at.shape.find(key) >= 0) return false;
  return true;
}

/** On those ways on which it is known to be no object */
function primitivesIn(phi: i32): int {
  if (g.op[phi] !== N.Phi) return 0;
  const [phis, given] = [g.phis[g.block[phi]], g.given[g.block[phi]]];
  let all = 0;
  for (let k = phis.indexOf(phi); k >= 0 && k < given.length; k += phis.length) if ((g.can[given[k]] & Seen.Object) === 0) all |= g.can[given[k]];
  return all;
}

const MOST_TOUCHED = 24;
const MOST_NUMBERS = 16;

export const isNew = (scope: i32): boolean => g.op[scope] === N.Unborn || (g.op[scope] >= K.NewScope && g.op[scope] <= K.Scope6);

/** By node: one more than its place among them */
const born = new Uint16Array(65536);

class Births {
  private readonly all: Gc<Birth[]> = [];
  private readonly nodes: Gc<i32[]> = [];

  has(n: i32): boolean {
    return born[n & 0xffff] !== 0;
  }

  get(n: i32): Birth | undefined {
    return this.has(n) ? this.all[born[n & 0xffff] - 1] : undefined;
  }

  set(n: i32, it: Birth): void {
    this.nodes.push(n);
    born[n & 0xffff] = this.all.push(it);
  }

  hold(n: i32): boolean {
    return this.all.some(it => it.parts.includes(n));
  }

  clear(): void {
    for (const n of this.nodes) born[n & 0xffff] = 0;
    this.all.length = this.nodes.length = 0;
  }
}

const mindsNoShape = (op: int): boolean =>
  (op >= K.AsInt && op <= K.FloorAsInt) || (op >= K.GetSlot && op <= K.SetWithinUndefined) || (op >= K.New2 && op <= K.With16) ||
  (op >= K.NewEmpty && op <= K.SetFourth) || (op >= K.JLt && op <= K.JNothing) || op >= N.Constant ||
  [K.NewClosure, K.NewMap, K.NewSet, K.NewDate, K.GetVar, K.GetKept, K.SlotsOf, K.Move].includes(op);

const MANY_AWARDS = 16;
const HUGE = 64;
/** What has that shape is likely to have no badge yet. */
function comesWithout(shape: Shape, seen: JS | Empty): boolean {
  return (shape.awards & ~E.PINNED) > MANY_AWARDS || (seen instanceof E.PlainObject ? badgeOf(seen) === 0 : shape.awards < E.PINNED);
}

export abstract class Places extends Tests {
  /** 0 if it does not return. */
  abstract callKnown(f: i32, self: i32, given: i32[], outcome: Outcome, into: int, isGetter?: boolean): i32;
  abstract callFound(f: i32, self: i32, given: i32[], outcome: Outcome, into: int, isSame: boolean): i32;

  // ── variables ──

  private up(from: i32, hops: int): i32 {
    let s = from;
    for (let i = 0; i <= hops; i++) {
      const seen = g.sample[s];
      if (!g.isConstant(s) && seen instanceof Scope && seen.info.made === 1 && seen.info.writes !== null && !isNew(s)) {
        this.relyOnScope(seen.info, -1);
        s = this.constant(seen);
      }
      if (i === hops) break;
      const parent = seen instanceof Scope ? (seen.parent ?? EMPTY) : EMPTY;
      if (g.isConstant(s)) s = this.constant(parent as JS);
      else if (isNew(s)) s = g.input[4 * s + 1];
      else s = this.seen(this.above(s, this.scopeIn(s)), parent);
    }
    return s;
  }

  private above(s: i32, isScope: i32): i32 {
    return this.guarded(this.compute(K.Parent, Rep.Value, s), isScope);
  }

  parentOf(s: i32): i32 {
    return this.up(s, 1);
  }

  scopeIn(s: i32): i32 {
    return this.as(s, Type.Scope, K.AsScope);
  }

  getVariable(hops: int, i: int): i32 {
    const s = this.up(this.frame.scope, hops);
    return g.op[s] === N.Unborn ? this.partNow(s, i + 1) : this.variableIn(s, i);
  }

  variableIn(s: i32, i: int): i32 {
    const seen = g.sample[s];
    const now = seen instanceof Scope && i < seen.vars.length ? seen.vars[i] : EMPTY;
    if (g.isConstant(s) && now !== TDZ) {
      const info = (seen as Scope).info;
      const isConst = info.kinds[i] === E.BindingKind.Const, isFixed = isConst && !info.isExported;
      const most = isConst || (now instanceof JSObject && !E.hasCopies()) ? Assigned.Alike : Assigned.Once;
      if (isFixed || (info.writes !== null && info.writes[i] !== Assigned.Never && now !== undefined && (info.writes[i] <= most || this.isDoneWith(info, i)))) {
        if (!isFixed) this.relyOnScope(info, i);
        return this.constant(now as JS);
      }
    }
    const heap = fieldOf(i);
    const known = this.recall(K.GetVar, s, i, 0) || this.recall(Fact.Variable, s, i, this.epochs[heap]);
    if (known !== 0) return this.found(known);
    const n = g.isConstant(s) ? this.add(K.GetKept, Rep.Value) : this.guarded(this.addAfter(this.scopeIn(s), K.GetVar, s), this.scopeIn(s));
    if (g.isConstant(s)) g.unit[8 * n + 6] = this.sew(seen as JS);
    g.unit[8 * n + 5] = i;
    g.heap[n] = heap + 2;
    if (g.op[n] === K.GetVar && now !== EMPTY && now !== undefined && now !== TDZ && this.lasts(n, (seen as Scope).info, i)) return this.seen(n, now);
    if (g.op[n] === K.GetKept && now instanceof JSObject && this.seemsToStay((seen as Scope).info, i)) {
      this.relyOnScope((seen as Scope).info, i);
      const it = this.demandThis(n, now, Why.Callee);
      this.note(Fact.Variable, s, i, this.epochs[heap], it);
      return it;
    }
    this.note(Fact.Variable, s, i, this.epochs[heap], n);
    this.touch(s, i, -1 - i);
    this.noteRead(Fact.Variable, s, i, i);
    if (this.births.has(s)) return this.seen(n, this.likeIn(s, i, i + 1));
    return now === undefined || now === TDZ ? n : this.seen(n, now);
  }

  /** Copies do not say what they assign. */
  private seemsToStay(info: E.ScopeInfo, i: int): boolean {
    if (this.op < E.Op.GetScoped0 || this.op > E.Op.GetScoped || this.has(Why.Callee) || this.it.code.notes!.isWary) return false;
    return info.writes !== null && info.writes[i] !== Assigned.Often && (E.hasCopies() || info.writes[i] === Assigned.Somewhere);
  }

  /** What `n` has read stays there, once it is there. */
  private lasts(n: i32, info: E.ScopeInfo, i: int): boolean {
    const isFixed = info.kinds[i] === E.BindingKind.Const && !info.isExported;
    if (this.loop < 0 || this.op < E.Op.GetScoped0 || this.op > E.Op.GetScoped || this.has(Why.Label) || (!isFixed && info.writes?.[i] !== Assigned.Once)) return false;
    if (!isFixed) this.relyOnScope(info, i);
    g.heap[n] = Heap.Nothing + 2;
    this.demand(K.IsNot, info.initial[i] === TDZ ? Why.NotRun : Why.Label, n, this.sew(info.initial[i]));
    this.note(K.GetVar, g.input[4 * n + 1], i, 0, n);
    return true;
  }

  private readonly underWay = new Set<E.ScopeInfo>();

  /** What alone assigns it has come to its end. */
  private isDoneWith(info: E.ScopeInfo, i: int): boolean {
    if (info.writes![i] > Assigned.ByOwner || info.byOthers?.[i] !== 0 || info.made !== 1 || E.hasCopies()) return false;
    const owner = info.owner;
    if (info.isOver || owner === null || owner.isResumable || this.underWay.has(info)) return info.isOver;
    info.isOver = owner !== this.it.code && !E.hasFrame(owner);
    if (!info.isOver) this.underWay.add(info);
    return info.isOver;
  }

  /** It comes from a variable that has been given a value. */
  isInitialized(n: i32): boolean {
    return g.op[n] === K.GetKept && (this.constants[g.unit[8 * n + 6]] as Scope).vars[g.unit[8 * n + 5]] !== TDZ;
  }

  /** What follows assigns that variable. */
  announce(hops: int, i: int, value: i32): void {
    const s = this.up(this.frame.scope, hops);
    const seen = g.sample[s];
    if (!(seen instanceof Scope)) throw new Unfit("an unknown scope");
    const info = seen.info;
    const mayMatter = E.hasCopies() || this.frame.code.source.isInternal;
    if (mayMatter && g.isConstant(s) && E.needsNoWord(seen, i)) this.relies = true;
    else if (mayMatter) {
      const [v, isScope] = [this.escaped(value), this.scopeIn(this.escaped(s))];
      g.unit[8 * this.guarded(this.add(K.Changes, Rep.None, s, v), isScope) + 5] = i;
    }
    if (info.writes?.[i] === Assigned.Somewhere) E.noteChanging(info, i);
    if (info.writes?.[i] !== Assigned.Alike) return;
    if (seen.vars[i] !== undefined && seen.vars[i] !== TDZ && !this.has(Why.NotRun)) return this.leave(Why.NotRun);
    E.noteChanging(info, i, true);
  }

  private addAfter(guard: i32, op: K, b: i32): i32 {
    return this.guarded(this.add(op, Rep.Value, 0, b), guard);
  }

  private lastKept: i32 = 0;

  /** The store before it is of no use if there has only been arithmetic since. */
  private overwrite(n: i32): void {
    const last = this.lastKept;
    this.lastKept = n;
    if (last >= n || g.op[last] !== K.SetKeptInt || g.block[last] !== this.block) return;
    if (g.unit[8 * last + 5] !== g.unit[8 * n + 5] || g.unit[8 * last + 6] !== g.unit[8 * n + 6]) return;
    let at = g.next[last];
    while (at !== n && at !== 0 && g.op[at] >= K.IntToReal && g.op[at] <= K.FloorAsInt && g.exit[at] === 0) at = g.next[at];
    if (at === n) [g.op[last], g.input[4 * last]] = [N.Gone, 0];
  }

  /** Which of the four stores */
  private storedAs(value: i32): int {
    return g.rep[value] === Rep.Int ? 1 : g.rep[value] === Rep.Real ? this.boxesBy(value, K.SetVarReal, K.SetVarFraction) - K.SetVar : 0;
  }

  setVariable(hops: int, i: int, value: i32): void {
    this.setVariableIn(this.up(this.frame.scope, hops), i, value);
  }

  /** By what has been made here and the place in it: what has last been put there */
  private readonly lastPut = new Map<int, i32>();

  private notePut(o: i32, place: int, value: i32): void {
    if (place < 64 && this.births.has(o) && g.sample[value] !== EMPTY && g.sample[value] != null) this.lastPut.set(o * 64 + place, value);
  }

  private likeIn(o: i32, place: int, part: int): JS | Empty {
    const n = this.lastPut.get(o * 64 + place) ?? this.births.get(o)!.parts.at(part) ?? 0;
    return n === 0 || place >= 64 || g.sample[n] == null || g.sample[n] === TDZ ? EMPTY : g.sample[n];
  }

  private setVariableIn(s: i32, i: int, value: i32): void {
    if (g.rep[value] === Rep.Value) this.escaped(value);
    if (g.op[s] === N.Unborn && this.isPrivate(s)) {
      this.births.get(s)!.parts[i + 1] = value;
      return this.hasGrown(s, this.births.get(s)!);
    }
    const how = this.storedAs(value), v = how > 0 ? value : this.escaped(value);
    if (!g.isConstant(s)) this.scopeIn(this.escaped(s));
    const n = g.isConstant(s) ? this.add(K.SetKept + how, Rep.None, v) : this.add(K.SetVar + how, Rep.None, s, v);
    if (g.isConstant(s)) g.unit[8 * n + 6] = this.sew(g.constantIn(s));
    g.unit[8 * n + 5] = i;
    if (g.op[n] === K.SetKeptInt) this.overwrite(n);
    this.changeField(s, i, -1 - i, writtenField(i));
    this.touch(s, i, -1 - i);
    this.noteStore(Fact.Variable, s, i, fieldOf(i), value);
    this.notePut(s, i, value);
  }

  /** The value of a property that is watched from now on. */
  steady(it: JS, key: Key): JS | Empty {
    const o = it instanceof E.Fitted && E.hasLeftStage(it) && (it.flags & O.Guarded) === 0 ? it.spill : it;
    if (!(o instanceof Loose) || (o.ownShape.hasChanged && E.isUnsteady(key)) || typeof key === "number") return EMPTY;
    if (this.isShielded && E.shieldOf(o)?.original(key) !== undefined) return EMPTY;
    if (o instanceof E.JSFunction && o.ownShape.count > 0 && o.ownShape.layout === 0) o.materialize();
    const slot = o.ownShape.find(key);
    if (slot < 0 || !E.isCacheable(o, key) || (o.flags & O.Guarded) !== 0) return EMPTY;
    const [flags, value] = [o.ownShape.flagsAt(slot), o.slots[slot]];
    if ((flags & P.Accessor) !== 0 || value === TDZ) return EMPTY;
    if ((flags & (P.Writable | P.Configurable)) === 0) return value;
    const isOnItsOwn = o.ownShape.isDict || o.ownShape.proto === realm.objectProto || E.isCallable(o) || E.isCallable(value);
    const standsAlone = (flags & P.Watched) !== 0 || ((o.ownShape.layout === 0 || E.areKeptBack) && isOnItsOwn);
    if (standsAlone && !o.ownShape.isDict && E.isCallable(o)) o.renewShape();
    const mayStay = value instanceof JSObject || (flags & P.Watched) !== 0 || (E.isCallable(o) && !o.ownShape.isWritten(slot));
    const renews = (flags & P.Watched) === 0 && ((o.ownShape.permitted >>> slot) & 1) !== 0;
    if (!standsAlone || value == null || !mayStay || (renews && this.areShaped.has(this.constant(it)))) return EMPTY;
    o.watch(slot);
    this.rely(key, it as JSObject);
    return value;
  }

  /** Likewise, of what has just one object */
  steadyAccessor(n: i32, key: Key, isSetter: boolean): JS {
    const isGuessed = !g.isConstant(n) && E.isCallable(g.constantIn(n)) && !this.has(Why.Shape) && !this.it.code.notes!.isWary;
    const o = isGuessed || (g.isConstant(n) && !this.haveTheirShape.has(n)) ? g.constantIn(n) : undefined;
    if (!(o instanceof Loose) || E.isUnsteady(key) || typeof key === "number" || key === "call" || key === "apply") return undefined;
    const slot = o.ownShape.find(key);
    if (slot < 0 || (o.ownShape.flagsAt(slot) & P.Accessor) === 0 || !E.isCacheable(o, key) || (o.flags & O.Guarded) !== 0) return undefined;
    const part = E.partOfAccessor(o.slots[slot], isSetter);
    if (part === undefined || !(o.ownShape.isDict || o.ownShape.proto === realm.objectProto || E.isCallable(o))) return undefined;
    if (!o.ownShape.isDict && o.ownShape.layout !== 0) return undefined;
    if (isGuessed) this.demandThis(n, o, Why.Shape);
    o.watch(slot);
    this.rely(key, o);
    return part;
  }

  private findAgain(c: Cache): void {
    const [shape, slot] = [c.holder.ownShape, c.holder.ownShape.find(c.key)];
    const isHidden = c.holder === realm.global && realm.lexicals.ownShape.find(c.key) >= 0;
    if (shape !== c.own && slot >= 0 && (shape.flagsAt(slot) & P.Accessor) === 0 && !isHidden) E.rememberGlobal(c, c.holder, slot);
  }

  getGlobal(c: Cache, mayBeMissing: u16): i32 {
    if (c.holder === realm.originals) return this.constant(c.holder.slots[c.slot]);
    this.findAgain(c);
    const isPlain = c.holder === realm.lexicals || (c.holder === realm.global && realm.lexicals.ownShape.find(c.key) < 0);
    const value = isPlain && c.holder.ownShape === c.own ? this.steady(c.holder, c.key) : EMPTY;
    if (value !== EMPTY) return this.constant(value);
    this.findAgain(c);
    if (c.holder.ownShape !== c.own || this.has(Why.Shape)) {
      const n = this.far(K.GetGlobal, Rep.Value);
      g.unit[8 * n + 2] = mayBeMissing;
      return this.withCache(n, c);
    }
    return this.held(c);
  }

  /** What the holder that the cache knows has, while it has that shape */
  held(c: Cache): i32 {
    const [key, epoch] = [this.sew(c.key), this.epochs[fieldOf(c.key)]];
    const known = this.recall(K.GetHeld, 0, key, epoch);
    if (known !== 0) return this.found(known);
    this.noteRead(K.GetHeld, this.constant(c), c.key, key);
    const n = this.withCache(this.try(K.GetHeld, Why.Shape, Rep.Value), c);
    g.heap[n] = fieldOf(c.key) + 2;
    this.note(K.GetHeld, 0, key, epoch, n);
    return this.seen(n, c.holder.slots[c.slot]);
  }

  /** If it seems to be, it has to. */
  isHeld(c: Cache): boolean {
    return c.holder.ownShape === c.own && !this.has(Why.Shape) && this.held(c) !== 0;
  }

  setGlobal(c: Cache, value: i32, strict: u16): void {
    const isHeld = c.holder.ownShape === c.own && !this.has(Why.Shape);
    const how = isHeld ? this.storedAs(value) : 0, v = how > 0 ? value : this.escaped(value);
    const n = this.withCache(isHeld ? this.try(K.SetHeld + how, Why.Shape, Rep.None, v) : this.far(K.SetGlobal, Rep.None, v), c);
    g.unit[8 * n + 2] = strict;
    if (!isHeld) return;
    this.change(writtenField(c.key));
    this.noteStore(K.GetHeld, 0, this.sew(c.key), fieldOf(c.key), value);
  }

  withCache(n: i32, c: Cache): i32 {
    g.unit[8 * n + 5] = this.sew(c);
    return n;
  }

  // ── objects ──

  /** By node. */
  readonly births = new Births();

  override letGo(): void {
    super.letGo();
    this.births.clear();
  }

  /** Where it does not do to wait. */
  readonly atOnce = new Set<number>();

  /** By node: the epochs, then what it has been made of. */
  private readonly lists = new Map<i32, Gc<i32[]>>();
  /** What `bind` has been called on, and with */
  readonly bound = new Map<i32, Gc<i32[]>>();

  private epochsOfLists(): i32[] {
    return [Heap.Elements, Heap.OwnElements, Heap.Lengths, Heap.Slots, fieldOf("length" as Key)].map<i32>(it => this.epochs[it]);
  }

  madeOf(list: i32, items: i32[]): i32 {
    this.lists.set(list, [...this.epochsOfLists(), ...items]);
    return list;
  }

  /** If it is as it has been made */
  itemsOf(list: i32): i32[] | null {
    if (this.isListToBe(list)) return this.partsOf(list).includes(this.hole) ? null : this.partsOf(list);
    if (this.isArgumentsToBe(list)) return this.births.get(list)!.parts.slice(2).map<i32>((_, k) => this.argumentIn(list, k));
    const known = this.lists.get(list);
    if (known === undefined || !this.epochsOfLists().every((it, i) => it === known[i])) return null;
    this.borrow(g.block[list], ALL_OF_HEAP);
    return known.slice(5);
  }

  forgetObjects(isFirst: boolean): void {
    this.births.clear();
    this.ofLists = [realm.arrayShape];
    this.lists.clear();
    this.bound.clear();
    this.lastPut.clear();
    [this.roomAsked, this.shapeSet, this.tight] = [0, 0, -1];
    this.models.clear();
    this.alone.clear();
    if (isFirst) this.atOnce.clear();
    this.hasFitted = false;
    if (isFirst) this.inCompany.clear();
    if (isFirst) this.trails.clear();
    if (isFirst) this.underWay.clear();
  }

  /** Of the sites of `atOnce` that a loop has put there, and of `inCompany` */
  private readonly trails = new Map<number, i32>();

  /** The same in the next plait of this kind for the function */
  private get trail(): i32 {
    return (this.frame.trail + 4 * this.pc + (this.it.isRich ? 2 : 0)) | 0;
  }

  noteLessons(): void {
    for (const [site, trail] of this.trails) if (site < 0 || this.atOnce.has(site)) this.it.code.notes!.hasty.add(trail);
  }

  private wasHasty(trail: i32): boolean {
    return this.it.code.notes!.hasty.size > 0 && this.it.code.notes!.hasty.has(trail);
  }

  escaped(n: i32): i32 {
    if (g.op[n] === N.Unborn) this.bear(n);
    if (g.op[n] === N.Phi || this.births.has(n)) this.haveEscaped.add(n);
    if (g.rep[n] === Rep.Value && this.births.has(n)) this.births.get(n)!.isShared = true;
    if (this.alone.size > 0 && this.alone.has(n)) this.getsCompany(n);
    return this.value(n);
  }

  readonly haveEscaped = new Marked(2);
  /** Arrays that have been made here, to which nothing else refers so far. */
  private readonly alone = new Map<i32, Alone>();
  /** Where those are made of which that only holds in the first round of a loop. */
  private readonly inCompany = new Set<number>();

  madeAlone(n: i32): i32 {
    const site = this.frame.context * 0x100000 + this.pc;
    const trail = (this.trail + 1) | 0;
    if (!this.inCompany.has(site) && !this.wasHasty(trail)) this.alone.set(n, new Alone(site, trail));
    return n;
  }

  /** The outermost that has begun since it was made, or -1. */
  private loopSince(n: i32): i32 {
    let found = -1;
    for (let loop = this.loop; loop > g.block[n]; loop = g.outer[loop]) found = loop;
    return found;
  }

  private getsCompany(n: i32): void {
    const it = this.alone.get(n)!;
    this.alone.delete(n);
    if (it.usedIn < 0 || it.usedIn !== this.loopSince(n)) return;
    this.inCompany.add(it.site);
    this.trails.set(-1 - it.site, it.trail);
    this.isWrong = true;
  }

  /** The part of the heap that they are. */
  elementsIn(array: i32): int {
    const it = this.alone.get(array);
    if (it === undefined) return Heap.Elements;
    it.usedIn = this.loopSince(array);
    return Heap.OwnElements;
  }

  isMadeHere(o: i32): boolean {
    return this.births.has(o);
  }

  /** What is done to it now is done on all ways on which it is known. */
  isPrivate(o: i32): boolean {
    const it = this.births.get(o);
    return it !== undefined && !it.isShared && it.loop === this.loop && it.splits === this.splits && this.haveMet(it.ways);
  }

  private conceive(op: int, type: Type, room: int, parts: i32[]): i32 {
    const n = g.make(N.Unborn, Rep.Value, type, 0, parts.at(0) ?? 0);
    const it = new Birth(this.frame.context * 0x100000 + this.pc, this.trail, this.loop, this.splits, this.ways.size, this.block, room);
    g.unit[8 * n] = op;
    g.code[n] = this.frame.number;
    g.pc[n] = this.pc;
    it.parts.push(...parts);
    this.births.set(n, it);
    this.unborn++;
    this.hasGrown(n, it);
    return n;
  }

  private hasGrown(n: i32, it: Birth): void {
    g.low[n]++;
    it.model = 0;
    [it.block, it.after] = [this.block, g.last[this.block]];
    g.block[n] = this.block;
    this.forgetExit();
    for (const each of it.inside) if (g.op[each] === N.Unborn) this.hasGrown(each, this.births.get(each)!);
  }

  private partNow(n: i32, k: int): i32 {
    const it = this.births.get(n)!;
    for (let loop = this.loop; loop !== it.loop && loop >= 0; loop = g.outer[loop]) it.readIn = loop;
    return it.parts[k];
  }

  private unlessItWaits(n: i32): i32 {
    const it = this.births.get(n)!;
    if ((this.atOnce.size > 0 && this.atOnce.has(it.site)) || this.wasHasty(it.trail)) this.bear(n);
    return n;
  }

  shapeToBe(n: i32): Gc<Shape[]> | null {
    this.shown = n;
    return g.type[n] === Type.Array ? this.ofLists : this.births.get(n)!.shapes;
  }

  recipe(n: i32, values: Int32Array, base: int, register: int, others: i32): i32 {
    const [it, op] = [this.births.get(n)!, g.unit[8 * n]];
    if (it.place !== 0 && it.register !== register) throw new Unfit("an iterator has moved");
    const more = op === N.Driver ? it.room : it.place !== 0 ? 1 : 0;
    const at = g.exits.take(Recipe.Size + it.parts.length + more);
    const all = g.exits.all;
    all[at + Recipe.Next] = others;
    all[at + Recipe.For] = n;
    all[at + Recipe.Version] = g.low[n];
    all[at + Recipe.What] = it.shapes !== null ? this.sew(it.shapes[0]) : op === K.NewArguments ? 0 : g.unit[8 * n + 5];
    all[at + Recipe.Count] = it.parts.length + more;
    for (const [k, part] of it.parts.entries()) all[at + Recipe.Size + k] = part;
    for (let k = 0; k < more; k++) {
      const kept = values[base + it.place + k];
      all[at + Recipe.Size + it.parts.length + k] = op === N.Driver && kept === this.dead ? this.nothing : kept;
    }
    return at;
  }

  placeOfState(n: i32): int {
    return g.op[n] === N.Unborn && g.unit[8 * n] === N.Driver ? this.births.get(n)!.place : 0;
  }

  /** `parts`: see `Kept` */
  newGenerator(shape: Shape, parts: i32[]): i32 {
    const n = this.conceive(K.GeneratorOf, Type.Generator, 0, parts);
    for (const part of parts) if (g.op[part] === N.Unborn) this.births.get(part)!.inside.push(n);
    [g.unit[8 * n + 5], g.can[n]] = [this.sew(shape), Seen.Loose | Seen.OtherObject];
    return this.seen(n, new E.GeneratorObject(shape, null));
  }

  /** It is not made yet, and has the methods that generators come with. */
  generatesPlainly(n: i32): boolean {
    if (g.op[n] !== N.Unborn || g.type[n] !== Type.Generator) return false;
    const shape = (g.sample[n] as E.GeneratorObject).ownShape;
    if (!E.isOfPlainGenerators(shape) || !realm.returnOfGenerators.areIntact()) return false;
    for (const key of [E.symIterator, "next", "return"] as Key[]) this.rely(key, shape.proto);
    return true;
  }

  private fillGenerator(n: i32, it: Birth): void {
    const [fn, state] = [g.constantIn(it.parts[0]) as Closure, g.low[it.parts[Kept.State]]];
    const [count, scope] = [fn.code.registers, it.parts[it.parts.length - 1]];
    const co = this.add(count <= 8 ? K.NewResumable : K.NewWideResumable, Rep.Value, 0, it.parts[0], this.boxed(it.parts[Kept.This]));
    g.unit[8 * co + 5] = count;
    for (let r = count - 1; r >= 0; r--) {
      const v = it.parts[Kept.Registers + r], isInt = g.rep[v] === Rep.Int;
      if (v !== this.nothing) g.unit[8 * this.add(isInt ? K.SetSavedInt : K.SetSaved, Rep.None, co, isInt ? v : this.boxed(v)) + 5] = r;
    }
    if (!this.is(scope, fn.scope)) this.add(K.SetScopeOf, Rep.None, co, scope);
    const pause = this.add(K.Pause, Rep.None, co);
    [g.unit[8 * pause + 2], g.unit[8 * pause + 3]] = [E.Suspension.InitialYield, count];
    [g.unit[8 * pause + 4], g.unit[8 * pause + 5]] = [E.gateToResume(fn.code, state >>> 0), count];
    g.setWide(pause, 6, state >>> 0);
    g.input[4 * n + 1] = co;
    g.append(this.block, n);
  }

  /** What a generator consists of that is not made, and to which nothing leads but that register and those that are not read again. Else null. */
  partsIfAlone(n: i32, register: int): i32[] | null {
    if (this.atOnce.has(this.frame.context * 0x100000 + this.pc) || !this.generatesPlainly(n)) return null;
    const it = this.births.get(n)!;
    return !it.inside.some(each => g.op[each] === N.Unborn) && this.isAlone(n, register) ? it.parts.slice() : null;
  }

  private isAlone(n: i32, register: int): boolean {
    const [f, all, handler] = [this.frame, g.exits.all, this.handler];
    const isRead = (r: int): boolean => f.course.terrain.matters(this.after, r) || (handler >= 0 && f.course.terrain.matters(handler, r));
    if (f.values.some((v, r) => v === n && r !== register && isRead(r))) return false;
    for (let each: Frame | null = f; each !== null; each = each.caller) {
      if (each.self === n || ((each.code.needsArguments || each.isTrap) && each.given.includes(n))) return false;
      if (each !== f && each.values.some((v, r) => v === n && r > each!.code.registers)) return false;
    }
    for (let at = f.around; at !== 0; at = all[at + At.Around]) {
      for (let k = at + At.Size + 1, end = k + 2 * all[at + At.Count]; k < end; k += 2) if (all[k] === n) return false;
    }
    return true;
  }

  /** It is not made, or a built-in iterator that has been made here, and nothing but this instruction gets it. */
  isFresh(n: i32): boolean {
    const isMade = g.op[n] === K.NewWalker || g.op[n] === K.NewTextWalker;
    if (isMade ? g.count - n > 64 || this.loopSince(n) >= 0 || g.input.subarray(4 * n + 4, 4 * g.count).includes(n) : g.op[n] !== N.Unborn) return false;
    return !this.births.hold(n) && this.isAlone(n, this.unit(1));
  }

  /** `room`: for the state, the registers and the scope. */
  newDriver(generator: i32, register: int, place: int, room: int): i32 {
    const parts = this.births.get(generator)!.parts.slice(0, Kept.State);
    const n = this.conceive(N.Driver, Type.Value, room, parts), it = this.births.get(n)!;
    for (const part of parts) if (g.op[part] === N.Unborn) this.births.get(part)!.inside.push(n);
    [it.register, it.place, g.unit[8 * n + 5], g.can[n]] = [register, place, g.unit[8 * generator + 5], Seen.Other];
    return n;
  }

  /** Where it has last been changed. */
  bear(n: i32): void {
    const [it, op, now] = [this.births.get(n)!, g.unit[8 * n], this.block];
    const [isList, isGiven, isTyped] = [op === K.NewArray, op === K.NewArguments, op === K.NewTyped];
    const [hasTwo, steps] = [op === K.NewAccessor || op === K.NewScripted, op === K.NewStepper || op === K.NewScripted];
    for (const part of isList || isGiven || it.shapes !== null || op === K.GeneratorOf || hasTwo ? it.parts.slice() : []) if (g.op[part] === N.Unborn || this.births.has(part)) this.escaped(part);
    if (it.shapes === null && op !== K.Wrap && !isList && !isTyped) this.escaped(it.parts[0]);
    if (op === K.NewPattern) this.hasShape(n, realm.regexp.shape, n);
    let isStale = op === N.Driver || (steps && !this.atOnce.has(it.site));
    for (let loop = this.loop; loop >= 0; loop = g.outer[loop]) isStale ||= loop === it.readIn || ((it.shapes !== null || isGiven || isTyped || g.type[n] === Type.Array) && loop > it.block);
    if (isStale && op !== N.Driver && !steps) this.trails.set(it.site, it.trail);
    if (isStale) this.atOnce.add(it.site);
    this.isWrong ||= isStale;
    this.unborn--;
    const [b, last] = [it.block, g.last[it.block]], rest = this.cutAt(it);
    g.op[n] = op;
    const offset = op === K.MatchFound && g.unit[8 * n + 6] !== 0 ? this.add(K.OffsetOf, Rep.Int, 0, it.parts[0]) : 0;
    for (let r = 0; offset !== 0 && r < it.places.length; r++) g.unit[8 * this.add(K.SetPlace, Rep.None, it.places[r], offset) + 5] = r;
    if (op === K.MatchFound) g.input[4 * n + 2] = it.parts[1];
    if (op === K.Wrap) g.input[4 * n + 1] = this.boxed(it.parts[0]);
    if (hasTwo) g.input[4 * n + 2] = it.parts[1];
    for (let k = 2; isGiven && k < it.parts.length; k++) g.unit[8 * this.add(K.Put, Rep.None, this.boxed(it.parts[k])) + 5] = k - 2;
    if (isGiven) g.input[4 * n + 2] = it.parts[1];
    if (op === K.CopyArray) this.spellOut(n, it);
    if (isList || (op === K.CopyArray && it.parts.length > 1)) this.fillList(n, it);
    else if (isTyped) this.fillTyped(n, it);
    else if (op === K.GeneratorOf) this.fillGenerator(n, it);
    else if (it.shapes === null) g.append(b, n);
    else this.fillIn(n, it);
    if (op === K.NewClosure && it.parts.length > 1) g.unit[8 * this.add(K.Rename, Rep.None, n) + 5] = this.sew(g.constantIn(it.parts[1]));
    for (let k = 1; g.type[n] === Type.Scope && k < it.parts.length; k++) {
      const part = it.parts[k];
      if (part !== this.nothing) g.unit[8 * this.add(g.rep[part] === Rep.Int ? K.SetVarInt : K.SetVar, Rep.None, n, g.rep[part] === Rep.Int ? part : this.boxed(part)) + 5] = k - 1;
    }
    const end = g.last[b];
    this.moveBehind(end, it, it);
    this.mend(rest, last, now);
    for (let k = 1; g.type[n] === Type.Scope && this.loop <= b && k < it.parts.length; k++) this.note(Fact.Variable, n, k - 1, this.epochs[fieldOf(k - 1)], it.parts[k]);
    if (isList && !it.parts.includes(this.hole)) this.madeOf(n, it.parts);
    if (isGiven && it.parts[1] === this.nothing) this.madeOf(n, it.parts.slice(2));
    if (op === K.CopyArray) [g.can[n], g.sample[n]] = [Seen.Array | Seen.OtherObject | Seen.Doubles, EMPTY];
    if (g.type[n] === Type.Array) this.hasShape(n, realm.arrayShape, n);
    for (let k = 0; isTyped && k < it.parts.length; k++) this.note(Fact.Element, n, this.constant(k), this.epochs[Heap.Bytes], it.parts[k]);
    if (it.shapes === null) return;
    if (isFit(n)) {
      this.hasGotTo(n, it.shapes[0], n);
      if (g.op[n] !== K.FittedFrom) this.note(K.HasNoSpill, n, 0, this.epochs[Heap.Slots], n);
      for (const [slot, part] of it.parts.entries()) this.note(K.GetData, n, this.sewKey(it.keys[slot]), this.epochs[fieldOf(it.keys[slot])], part);
      return;
    }
    this.hasShapes(n, it.shapes, n);
    this.note(K.HasAllWithin, n, 0, this.epochs[Heap.Slots], n);
    for (const [slot, part] of it.parts.entries()) this.note(Fact.Slot, n, slot, this.epochs[fieldOf(it.keys[slot])], part);
  }

  /** What is added from now on goes where it would be born. Returns what is to follow. */
  private cutAt(it: Birth): i32 {
    const rest = it.after === 0 ? g.first[it.block] : g.next[it.after];
    if (it.after === 0) g.first[it.block] = 0;
    g.last[it.block] = it.after;
    this.block = it.block;
    return rest;
  }

  private mend(rest: i32, last: i32, now: i32): void {
    const end = g.last[this.block];
    g.next[end] = rest;
    if (rest !== 0) g.last[this.block] = last;
    if (g.op[rest] === N.Goto) g.input[4 * rest + 3] = 0 - end;
    this.block = now;
  }

  /** What is inside `around` and would have been born where `it` has been. */
  private moveBehind(end: i32, it: Birth, around: Birth): void {
    for (const each of around.inside) {
      const other = this.births.get(each)!;
      if (other.block === it.block && other.after === it.after) other.after = end;
      this.moveBehind(end, it, other);
    }
  }

  private fillTyped(n: i32, it: Birth): void {
    const kind = (g.unit[8 * n + 5] = g.unit[8 * n + 6]), put = kind === E.Elem.U8 ? K.Set8 : kind === E.Elem.I32 ? K.Set32 : kind === E.Elem.F32 ? K.SetFloat32 : K.SetFloat64;
    const surely = (made: i32): i32 => {
      [g.exit[made], g.why[made]] = [it.way, Why.Bounds];
      return made;
    };
    g.append(this.block, n);
    let block = 0;
    for (const [k, part] of it.parts.entries()) {
      if (g.isConstant(part) && Object.is(g.numberOf(part), 0)) continue;
      block ||= surely(this.add(K.WholeInt8 + kind - (kind > E.Elem.F16 ? 1 : 0), Rep.Part, 0, n));
      surely(this.add(put, Rep.None, block, this.constant(k), part));
    }
  }

  /** Or 0 */
  typedToBe(kind: int, length: i32): i32 {
    const isFloat = kind === E.Elem.F32 || kind === E.Elem.F64, count = g.low[length], shape = realm.typedShapes[kind];
    if (!g.isConstant(length) || count < 1 || count > MOST_NUMBERS || !(isFloat || kind === E.Elem.I32 || kind === E.Elem.U8)) return 0;
    const n = this.conceive(K.NewTyped, Type.Typed, 0, new Array<i32>(count).fill(isFloat ? this.real(this.constant(0)) : this.constant(0)));
    [g.input[4 * n + 1], g.unit[8 * n + 5], g.unit[8 * n + 6], g.can[n]] = [length, this.sew(shape), kind, Seen.Typed];
    return this.unlessItWaits(this.seen(n, E.newTypedArray(kind as E.Elem, shape, count)));
  }

  isTypedToBe(n: i32): boolean {
    return g.op[n] === N.Unborn && g.unit[8 * n] === K.NewTyped;
  }

  /** What is going to be read from there. The array is private and not made. */
  putInTyped(n: i32, at: int, number: i32): void {
    const it = this.births.get(n)!;
    it.way = this.exit();
    it.parts[at] = number;
    // What the way out counts on is made ahead of this.
    g.append(this.block, g.make(N.Pin, Rep.None, Type.Raw));
    this.hasGrown(n, it);
  }

  private spellOut(n: i32, it: Birth): void {
    const literal = this.constants[g.unit[8 * n + 5]] as E.ArrayLiteral;
    if (!literal.isNeeded || literal.length > 12 || g.unit[8 * n + 6] >= E.Born.First || g.unit[8 * n + 7] !== 0) return;
    it.parts.length = 0;
    it.parts.push(...literal.elems.map<i32>(v => this.constant(v as JS)));
  }

  private fillList(n: i32, it: Birth): void {
    const hasHoles = it.parts.includes(this.hole);
    const values = hasHoles ? [] : it.parts.map<i32>(part => this.boxed(part)), isShort = values.length <= 4;
    if (hasHoles) {
      [g.op[n], g.input[4 * n + 1]] = it.parts.length <= 4 ? [K.FewHoles, 0] : [K.NewHoles, this.constant(it.parts.length)];
      [g.unit[8 * n + 5], g.unit[8 * n + 6]] = [this.sew(realm.arrayShape), it.parts.length];
    } else {
      for (let k = 3; !isShort && k < values.length; k++) g.unit[8 * this.add(K.Put, Rep.None, values[k]) + 5] = k - 3;
      for (let k = 0; k < 3; k++) g.input[4 * n + 1 + k] = values.at(k) ?? 0;
      g.op[n] = values.length === 0 ? K.NewEmpty : isShort ? K.List1 + values.length - 1 : K.List5 + values.length - 5;
      [g.unit[8 * n + 5], g.unit[8 * n + 6]] = [this.sew(values.length === 0 ? new Nest(realm.arrayShape) : realm.arrayShape), 0];
    }
    g.can[n] = Seen.Array | Seen.OtherObject | Seen.Doubles;
    g.append(this.block, n);
    if (values.length === 4) this.add(K.SetFourth, Rep.None, n, values[3]);
    for (const [k, part] of it.parts.entries()) if (hasHoles && part !== this.hole) g.unit[8 * this.add(K.SetNth, Rep.None, n, this.boxed(part)) + 5] = k;
  }

  private fillIn(n: i32, it: Birth): void {
    if (g.unit[8 * n + 6] >= E.Born.Fits) return this.fit(n, it);
    if (it.shapes![0].isLast) it.room = it.awaited?.mayCome() === true ? Math.max(it.room, it.parts.length) : it.parts.length;
    else it.room = Math.max(it.room, it.shapes![0].roomToGrow(ROOMS.find(each => each >= it.room) ?? 0));
    const [size, isLarge] = [ROOMS.findIndex(each => each >= it.room), it.room > 16 && it.room <= 28];
    const first = size < 0 ? 0 : Math.min(it.parts.length, size === 0 ? 2 : 3);
    if (isLarge) it.room = (it.room + 3) & ~3;
    g.op[n] = isLarge ? K.New20 + (it.room >> 2) - 5 : size < 0 ? K.NewRoomy : first === 0 ? K.New2 + size : K.With2 + size;
    for (let k = 0; first > 0 && k < (size === 0 ? 2 : 3); k++) g.input[4 * n + 1 + k] = k < first ? this.boxed(it.parts[k]) : this.nothing;
    g.unit[8 * n + 5] = this.sew(it.shapes![0]);
    const badge = it.shapes![0].badgeToPin();
    g.unit[8 * n + 7] = size < 0 && !isLarge ? it.room : badge;
    if (size >= 0) it.room = ROOMS[size];
    g.append(this.block, n);
    for (let slot = first; slot < it.parts.length; slot++) if (it.parts[slot] !== this.nothing) this.store(n, slot, it.parts[slot], false, it.parts.length & 255);
  }

  /** `Object.defineProperty` with a value, if the description need not be made. Else 0. */
  defineLike(o: i32, key: i32, like: i32): i32 {
    const it = this.births.get(like);
    if (g.op[like] !== N.Unborn || it!.shapes?.[0].proto !== realm.objectProto || !realm.lackOfDescription.areIntact() || this.isShielded) return 0;
    let [how, value] = [0, this.nothing];
    for (const [k, name] of it!.keys.entries()) {
      const [at, part] = [["writable", "enumerable", "configurable", "value"].indexOf(name as string), this.partNow(like, k)];
      if (at < 0 || (it!.shapes![0].flagsAt(k) & P.Accessor) !== 0 || (at < 3 && !this.is(part, true) && !this.is(part, false))) return 0;
      how |= (256 + Number(at < 3 && this.is(part, true))) << at;
      if (at === 3) value = part;
    }
    for (const name of E.DESCRIBING) this.rely(name, realm.objectProto);
    const n = this.far(K.Define, Rep.None, this.escaped(o), this.escaped(key), this.escaped(value));
    g.unit[8 * this.callsNative(n, this.sew(realm.defineProperty) + 1) + 5] = how;
    this.narrow(o, Seen.Object);
    return o;
  }

  shapeAtBirth(o: i32): Shape | null {
    return this.births.get(o)?.shapes?.[0] ?? null;
  }

  /** If it is made here, with room for that many properties. */
  private widen(o: i32, it: Birth, count: int): void {
    const size = ROOMS.findIndex(each => each >= count);
    if (it.shapes === null || count <= it.room || size < 0 || isFit(o)) return;
    if (g.op[o] === K.With2) g.input[4 * o + 3] = this.nothing;
    if (g.op[o] !== N.Unborn) g.op[o] = (g.op[o] >= K.With2 ? K.With2 : K.New2) + size;
    it.room = ROOMS[size];
  }

  /** If it is not made, it is now, with a list of elements. Returns that, or 0. */
  bearWithSeries(o: i32, after: Shape): i32 {
    if (g.op[o] !== N.Unborn || g.unit[8 * o] !== K.New2 || g.unit[8 * o + 6] >= E.Born.First || !this.isPrivate(o)) return 0;
    const [it, n] = [this.births.get(o)!, this.add(K.NewSeries, Rep.Value)];
    g.unit[8 * n + 5] = this.sew(new E.Supply(after));
    it.parts.unshift(n);
    it.keys.unshift(E.symSeries);
    it.shapes = [after];
    it.room = Math.max(it.room, it.parts.length);
    this.hasGrown(o, it);
    this.bear(o);
    this.add(K.HasSeriesNow, Rep.None, o);
    return n;
  }

  getsRoomFor(o: i32, count: int): void {
    const it = this.births.get(o);
    if (it !== undefined) this.widen(o, it, count);
  }

  /** From which object `for in` has the name. 0 if that is not known, -1 if the name is from elsewhere. */
  listerOf(key: i32): i32 {
    const names = g.input[4 * key + 1];
    if (g.op[key] !== K.StepName && g.op[key] !== K.NameAt) return -1;
    return g.op[names] === K.Unary || g.op[names] === K.NamesIn || g.op[names] === K.ListingOf ? g.input[4 * names + 1] : 0;
  }

  /** Something is added to it, under names like that one. */
  isFilledIn(o: i32, key: i32): void {
    const [it, word] = [this.births.get(o), g.sample[key]];
    if (it === undefined || it.shapes === null) return;
    if (it.loop === this.loop) return this.widen(o, it, Math.min(it.parts.length + ++it.filledIn, 16));
    const source = this.listerOf(key) > 0 ? g.sample[this.listerOf(key)] : EMPTY;
    const next = typeof word === "string" ? it.shapes[0].followedBy(E.keyOfString(word), P.All) : null;
    this.widen(o, it, Math.min(source instanceof Loose ? it.parts.length + source.ownShape.count : Math.max(next?.table.keys.length ?? 8, 6), 16));
  }

  newObject(shape: Shape, room: int, born: u16): i32 {
    const n = this.conceive(K.New2, Type.Plain, room, []);
    this.births.get(n)!.awaited = this.frame.code.more().awaited?.get(this.pc) ?? null;
    g.unit[8 * n + 6] = born;
    g.can[n] = Seen.Plain;
    this.births.get(n)!.shapes = [shape];
    return this.unlessItWaits(n);
  }

  private ofLists: Gc<Shape[]> = [];

  newList(items: i32[]): i32 {
    const n = this.madeAlone(this.conceive(K.NewArray, Type.Array, 0, items));
    for (const it of items) this.takesIn(n, it);
    this.hasGrown(n, this.births.get(n)!);
    g.input[4 * n + 1] = 0;
    g.can[n] = Seen.Array;
    return this.unlessItWaits(this.seen(n, this.listLike(items)));
  }

  /** See `argumentsFor`. */
  newArguments(callee: i32, scope: i32, given: i32[]): i32 {
    const n = this.conceive(K.NewArguments, Type.Loose, 0, [callee, scope, ...given]);
    for (const it of [callee, ...given]) this.takesIn(n, it);
    if (g.op[scope] === N.Unborn) this.births.get(scope)!.inside.push(n);
    this.hasGrown(n, this.births.get(n)!);
    [g.unit[8 * n + 5], g.can[n]] = [given.length, Seen.Loose];
    return this.unlessItWaits(this.seen(n, E.argumentsLike(callee === this.nothing, scope !== this.nothing, given.length)));
  }

  /** See `Matching`. */
  newMatch(text: i32, pattern: i32, places: i32[], arePlaced: boolean): i32 {
    const n = this.conceive(K.MatchFound, Type.Loose, 0, [text, pattern, places[0], places[1]]);
    this.births.get(n)!.places.push(...places);
    [g.unit[8 * n + 6], g.can[n]] = [Number(arePlaced), Seen.Array];
    return this.unlessItWaits(this.seen(n, new E.MatchArray(3, [], "", null)));
  }

  isMatchToBe(n: i32): boolean {
    return g.op[n] === N.Unborn && g.unit[8 * n] === K.MatchFound;
  }

  /** If it is known */
  patternOfMatch(n: i32): E.Pattern | null {
    const it = this.partNow(n, 1);
    return g.isConstant(it) ? (g.constantIn(it) as E.Pattern) : null;
  }

  /** In the text. Less than 0 for a group that has taken no part. */
  placeInMatch(n: i32, r: int): i32 {
    const it = this.births.get(n)!, [now, last] = [this.block, g.last[it.block]];
    while (it.places.length <= r) it.places.push(0);
    if (it.places[r] !== 0) return it.places[r];
    const rest = this.cutAt(it), isThere = (r & 1) !== 0 || g.isConstant(it.parts[1]);
    const at = isThere ? this.add(K.Place, Rep.Int, 0, it.parts[2]) : this.add(K.PlaceIfAny, Rep.Int, 0, it.parts[2], it.parts[1]);
    [g.unit[8 * at + 5], g.heap[at]] = [r, STAYS];
    this.mend(rest, last, now);
    return (it.places[r] = at);
  }

  /** What it has under that name, or 0 */
  namedInMatch(n: i32, key: Key): i32 {
    if (key === "groups") return this.patternOfMatch(n)?.names.length === 0 ? this.nothing : 0;
    return key === "index" ? this.partNow(n, 2) : key === "input" ? this.partNow(n, 0) : 0;
  }

  /** Which variable it is, or -1 */
  private tiedTo(n: i32, at: int): int {
    return this.births.get(n)!.parts[1] === this.nothing ? -1 : (this.it.codes[g.code[n]].mapToShare().at(at) ?? -1);
  }

  /** 0 if there is none */
  argumentIn(n: i32, at: int): i32 {
    if (at < 0 || at >= g.unit[8 * n + 5]) return 0;
    const [i, scope] = [this.tiedTo(n, at), this.partNow(n, 1)];
    return i < 0 ? this.partNow(n, at + 2) : g.op[scope] === N.Unborn ? this.partNow(scope, i + 1) : this.variableIn(scope, i);
  }

  isArgumentsToBe(n: i32): boolean {
    return g.op[n] === N.Unborn && g.unit[8 * n] === K.NewArguments;
  }

  /** False if it has done nothing. */
  putInArguments(n: i32, at: int, value: i32): boolean {
    if (!this.isArgumentsToBe(n) || at < 0 || at >= g.unit[8 * n + 5] || value === n) return false;
    if (this.tiedTo(n, at) >= 0) return this.setVariableIn(this.partNow(n, 1), this.tiedTo(n, at), value), true;
    if (!this.isPrivate(n)) return false;
    this.takesIn(n, value);
    if (!this.isArgumentsToBe(n)) return false;
    this.births.get(n)!.parts[at + 2] = value;
    this.hasGrown(n, this.births.get(n)!);
    return true;
  }

  /** This function has thought of it, and is not going to look at it again. */
  isLeftBehind(n: i32): boolean {
    const [f, it] = [this.frame, this.births.get(n)!];
    const isRead = (r: int): boolean => r >= f.code.registers || f.course.terrain.matters(this.after, r);
    if (Math.floor(it.site / 0x100000) !== f.context || this.handler >= 0) return false;
    if (it.inside.length > 0 || (this.isArgumentsToBe(n) && it.parts[1] !== this.nothing)) return false;
    return !f.values.some((v, r) => r !== this.unit(1) && isRead(r) && this.leadsToIt(v, n));
  }

  /** It is not made as long as it is only read. */
  newCopy(literal: E.ArrayLiteral, born: u16): i32 {
    const model = this.modelWith(literal.elems.map<JS>(it => it as JS));
    const n = this.madeAlone(this.conceive(K.CopyArray, Type.Array, 0, [model]));
    g.input[4 * n + 1] = 0;
    [g.unit[8 * n + 5], g.unit[8 * n + 6], g.can[n]] = [this.sew(literal), born, Seen.Array];
    return this.unlessItWaits(this.seen(n, g.sample[model]));
  }

  isCopyToBe(n: i32): boolean {
    return g.op[n] === N.Unborn && g.unit[8 * n] === K.CopyArray;
  }

  /** The kinds of their elements */
  readonly models = new Map<i32, int>();

  modelWith(items: JS[]): i32 {
    const n = this.constant(this.ownList(items.map<JS | Empty>(it => it)));
    this.models.set(n, items.reduce<int>((all, it) => all | (it instanceof JSObject ? Seen.Object : kindOf(it)), 0));
    return n;
  }

  /** What stays like it for good, if it is not made and has only constants. No script may get hold of that. Else `n`. */
  modelOf(n: i32): i32 {
    if (this.isCopyToBe(n)) return this.partNow(n, 0);
    if (!this.isJustData(n)) return n;
    const [it, all] = [this.births.get(n)!, this.partsOf(n).map<JS>(part => g.constantIn(part))];
    if (it.shapes === null) return (it.model ||= this.modelWith(all));
    if (it.model === 0) {
      const like = new E.PlainObject(it.shapes[0], Math.max(all.length, 2));
      for (const [slot, v] of all.entries()) like.slots[slot] = v;
      it.model = this.constant(like);
    }
    this.hasShape(it.model, it.shapes[0], it.model);
    return it.model;
  }

  private isJustData(n: i32): boolean {
    if (g.op[n] !== N.Unborn || (g.unit[8 * n] !== K.New2 && g.unit[8 * n] !== K.NewArray)) return false;
    const { parts, shapes } = this.births.get(n)!;
    if (shapes !== null && (shapes.length !== 1 || shapes[0].stage !== 0 || shapes[0].count !== parts.length)) return false;
    if (shapes !== null && g.unit[8 * n + 6] >= E.Born.Fits) return false;
    return parts.length > 0 && parts.every(it => g.isConstant(it) && it !== this.hole && !(g.constantIn(it) instanceof E.Accessor));
  }

  private listLike(items: i32[]): E.JSArray {
    return new E.JSArray(NO_SHAPE, items.map(it => (it === this.hole ? EMPTY : g.sample[it])));
  }

  /** What such a list has where it has nothing */
  get hole(): i32 {
    return this.constant(TDZ);
  }

  appendTo(n: i32, items: i32[]): boolean {
    return this.roomInList(n) >= 0 && this.putInList(n, this.births.get(n)!.parts.length, items);
  }

  isListToBe(n: i32): boolean {
    return g.op[n] === N.Unborn && g.unit[8 * n] === K.NewArray;
  }

  /** How many more it can take before it is made */
  roomInList(n: i32): int {
    return this.isListToBe(n) && this.isPrivate(n) ? MOST_LISTED - this.births.get(n)!.parts.length : -1;
  }

  /** From that place on. False if it has done nothing. */
  putInList(n: i32, at: int, items: i32[]): boolean {
    const parts = this.births.get(n)?.parts;
    if (parts === undefined || this.roomInList(n) < 0 || at < 0 || at > parts.length || at + items.length > MOST_LISTED || items.includes(n)) return false;
    for (const it of items) this.takesIn(n, it);
    if (!this.isListToBe(n)) return false;
    for (const [k, it] of items.entries()) parts.splice(at + k, 1, it);
    g.sample[n] = this.listLike(parts);
    this.hasGrown(n, this.births.get(n)!);
    return true;
  }

  /** Some of what it has, in another order. There has to be `roomInList`. */
  relist(n: i32, items: i32[]): void {
    const it = this.births.get(n)!;
    it.parts.length = 0;
    it.parts.push(...items);
    g.sample[n] = this.listLike(items);
    this.hasGrown(n, it);
  }

  isTableToBe(n: i32): boolean {
    return this.isListToBe(n) && this.births.get(n)!.parts.every(it => g.isConstant(it) || this.isTableToBe(it));
  }

  /** A loop begins that may get at it. */
  bearList(n: i32, isOnlyRead = false): void {
    if (this.isListToBe(n) || this.isTypedToBe(n) || (this.isCopyToBe(n) && !isOnlyRead)) return this.bear(n);
    const mayHaveOne = g.type[n] === Type.Stepper || g.type[n] === Type.Plain || g.unit[8 * n] === N.Driver || this.isArgumentsToBe(n) || this.isScripted(n);
    if (g.op[n] !== N.Unborn || !mayHaveOne) return;
    for (const it of this.births.get(n)!.parts.slice()) this.bearList(it, g.type[n] === Type.Stepper);
  }

  /** `value` becomes a part of what is not made yet. */
  private takesIn(o: i32, value: i32): void {
    if (g.rep[value] !== Rep.Value) return;
    const isSimple = g.type[value] === Type.Plain || g.type[value] === Type.Array || g.type[value] === Type.Closure || this.isAccessorToBe(value);
    const canWait = g.op[value] === N.Unborn && isSimple && this.isPrivate(value);
    if (canWait && !this.leadsToIt(value, o)) this.births.get(value)!.inside.push(o);
    else this.escaped(value);
  }

  leadsToIt(from: i32, n: i32): boolean {
    return from === n || (g.op[from] === N.Unborn && this.births.get(from)!.parts.some(it => this.leadsToIt(it, n)));
  }

  /** It is not going to have what is in that slot. False if it has been made. */
  dropsSlot(o: i32, slot: int, less: Shape): boolean {
    if (g.op[o] !== N.Unborn || !this.isPrivate(o) || g.type[o] !== Type.Plain) return false;
    const it = this.births.get(o)!;
    it.parts.splice(slot, 1);
    it.keys.splice(slot, 1);
    it.shapes = [less];
    this.hasGrown(o, it);
    return true;
  }

  isLike(n: i32, other: i32): boolean {
    return this.isJustParts(n) && this.isMadeLike(n, other);
  }

  isBelow(n: i32, above: i32): boolean {
    const began = this.births.get(n)!.began;
    return g.commonlyAbove(began, above) !== began;
  }

  isOwnOf(n: i32, values: Gc<Int32Array>, register: int, liveAt: int): boolean {
    return this.loopOf(n) === this.loop && this.isOnlyIn(n, register, liveAt, values);
  }

  /** An object or a list that is not made yet, and that is in no other */
  private isJustParts(n: i32): boolean {
    if (g.op[n] !== N.Unborn || (g.unit[8 * n] !== K.New2 && g.unit[8 * n] !== K.NewArray)) return false;
    const it = this.births.get(n)!;
    return it.inside.length === 0 && !it.parts.includes(this.hole);
  }

  isMadeLike(n: i32, other: i32): boolean {
    const [it, like] = [this.births.get(n)!, this.births.get(other)!];
    return it.shapes?.[0] === like.shapes?.[0] && it.parts.length === like.parts.length;
  }

  /** In which it has been thought of */
  loopOf(n: i32): i32 {
    return this.births.get(n)!.loop;
  }

  /** The next time */
  letWait(n: i32, waits: boolean): void {
    if (waits) this.atOnce.delete(this.births.get(n)!.site);
    else this.atOnce.add(this.births.get(n)!.site);
  }

  isListMade(n: i32): boolean {
    return this.births.get(n)!.shapes === null;
  }

  fieldOfPart(n: i32, k: int): int {
    return fieldOf(this.births.get(n)!.keys[k]);
  }

  partsOf(n: i32): i32[] {
    return this.births.get(n)!.parts.map<i32>((_, k) => this.partNow(n, k));
  }

  /** `part` is what `o` has where `like` has its part `k`. */
  isPartOf(part: i32, o: i32, like: i32, k: int): boolean {
    const key = this.births.get(like)!.keys.at(k), known = key === undefined ? 0 : this.recall(Fact.Slot, o, k, this.epochs[fieldOf(key)]);
    return known !== 0 && this.origin(this.found(known)) === this.origin(part);
  }

  /** It is not made yet, and nothing leads to it but that register. `liveAt`: negative if all values matter. */
  isOnlyIn(n: i32, register: int, liveAt: int, values: Gc<Int32Array>): boolean {
    if (!this.isJustParts(n) || this.births.get(n)!.parts.length > MOST_LISTED) return false;
    const [f, all] = [this.frame, g.exits.all], leads = (it: i32): boolean => this.leadsToIt(it, n);
    if (values.length > 0x1000 || values.some((it, r) => r !== register && leads(it) && (liveAt < 0 || f.course.terrain.matters(liveAt, r)))) return false;
    if ([f.self, f.callee, f.target].some(leads) || ((f.code.needsArguments || f.isTrap) && f.given.some(leads))) return false;
    for (let at = f.around, around = f.caller; at !== 0 && around !== null; at = all[at + At.Around], around = around.caller) {
      if (all.subarray(at + At.Head, at + At.Count).some(leads) || around.values.subarray(around.code.registers).some(leads)) return false;
      for (let k = 0; k < all[at + At.Count]; k++) if (leads(all[at + At.Size + 2 * k + 1])) return false;
      if ((around.code.needsArguments || around.isTrap) && around.given.some(leads)) return false;
    }
    return true;
  }

  isLeftOver(n: i32, values: Gc<Int32Array>, register: int, liveAt: int): boolean {
    if (g.op[n] !== N.Unborn) return false;
    let loop = this.loop;
    while (loop >= 0 && loop !== this.births.get(n)!.loop) loop = g.outer[loop];
    return loop !== this.births.get(n)!.loop && this.isOnlyIn(n, register, liveAt, values);
  }

  anew(n: i32): i32 {
    return this.oneFor(n, this.births.get(n)!.parts.slice());
  }

  partOfUnborn(n: i32, k: int): i32 {
    return this.births.get(n)!.parts.at(k) ?? 0;
  }

  oneFor(like: i32, parts: i32[]): i32 {
    const it = this.births.get(like)!;
    if (it.shapes === null) return this.newList(parts.splice(0, it.parts.length));
    const n = this.conceive(K.New2, Type.Plain, it.room, parts.splice(0, it.parts.length));
    for (const part of this.births.get(n)!.parts.slice()) if (g.op[part] === N.Unborn) this.births.get(part)!.inside.push(n);
    g.input[4 * n + 1] = 0;
    g.unit[8 * n + 6] = g.unit[8 * like + 6];
    g.can[n] = Seen.Plain;
    this.births.get(n)!.keys.push(...it.keys);
    [this.births.get(n)!.shapes, this.births.get(n)!.awaited] = [it.shapes, it.awaited];
    return this.unlessItWaits(n);
  }

  newClosure(code: E.Code, scope: i32): i32 {
    const n = this.conceive(K.NewClosure, Type.Closure, 0, [scope]);
    if (g.op[scope] === N.Unborn) this.births.get(scope)!.inside.push(n);
    g.unit[8 * n + 5] = this.sew(code);
    g.unit[8 * n + 6] = this.sew(realm.closureShapes[code.kind]);
    return n;
  }

  private isAccessorToBe(n: i32): boolean {
    return g.op[n] === N.Unborn && g.unit[8 * n] === K.NewAccessor;
  }

  /** In a literal. False if it takes more. */
  defineMethod(o: i32, name: i32, f: i32, how: int): boolean {
    const [seen, kind] = [g.constantIn(name), how & 3];
    if (g.op[o] !== N.Unborn || g.type[o] !== Type.Plain || !this.isPrivate(o) || !g.isConstant(name) || how < 4) return false;
    if (typeof seen !== "string" && !(seen instanceof E.JSSymbol)) return false;
    const [key, it] = [E.toKey(seen), this.births.get(o)!];
    if (typeof key === "number" || E.isNumericKey(key)) return false;
    const [shape, slot] = [it.shapes![0], it.keys.indexOf(key)];
    const after = slot >= 0 ? null : shape.followedBy(key, kind === 0 ? P.All : P.Configurable | P.Enumerable | P.Accessor);
    const other = slot < 0 || kind === 0 || !this.isAccessorToBe(it.parts[slot]) ? this.nothing : this.partNow(it.parts[slot], 2 - kind);
    if (slot < 0 ? after === null || after.isDict || shape.isGrowing || after.isGrowing : other === this.nothing) return false;
    let value = f;
    if (kind !== 0) {
      value = this.conceive(K.NewAccessor, Type.Value, 0, kind === 1 ? [f, other] : [other, f]);
      for (const part of [f, other]) this.takesIn(value, part);
      this.hasGrown(value, this.births.get(value)!);
      g.can[value] = Seen.Other;
    }
    if (slot < 0) return this.addSlot(o, key, new Case(shape, How.Adds, it.parts.length, after), value, 0), true;
    this.takesIn(o, value);
    it.parts[slot] = value;
    this.hasGrown(o, it);
    return true;
  }

  /** False if it has been made, or the name takes more than a look. */
  nameByKey(f: i32, name: i32, how: int): boolean {
    const [code, seen] = [this.codeMadeFor(f), g.constantIn(name)];
    if (g.op[f] !== N.Unborn || code === null || !this.isPrivate(f) || !g.isConstant(name) || !(typeof seen === "string" || seen instanceof E.JSSymbol)) return false;
    const text = E.functionName(E.toKey(seen), how === 0 ? "" : how === 1 ? "get " : "set ");
    if (text !== code.nameByKey) return false;
    this.births.get(f)!.parts.splice(1, 1, this.constant(code.nameByKey));
    this.hasGrown(f, this.births.get(f)!);
    return true;
  }

  newPattern(pattern: E.Pattern): i32 {
    const n = this.conceive(K.NewPattern, Type.Loose, 0, [this.nothing]);
    g.input[4 * n + 1] = 0;
    g.unit[8 * n + 5] = this.sew(pattern);
    g.can[n] = Seen.OtherObject;
    return this.unlessItWaits(this.seen(n, (pattern.standIn ??= E.newRegExp(pattern))));
  }

  wrapper(number: i32): i32 {
    const n = this.conceive(K.Wrap, Type.Loose, 0, [number]);
    g.can[n] = Seen.Loose;
    return this.unlessItWaits(n);
  }

  /** What arithmetic takes it for. */
  unwrapped(n: i32): i32 {
    if (g.op[n] !== N.Unborn || g.unit[8 * n] !== K.Wrap || E.isUnsteady(E.symToPrimitive)) return n;
    const proto = realm.numberProto;
    if (proto.shape.proto !== realm.objectProto || E.holderOf(proto, E.symToPrimitive) !== null || this.steady(proto, "valueOf") !== realm.numberValueOf) return n;
    E.consult(proto, null, E.symToPrimitive);
    this.rely(E.symToPrimitive, proto);
    return g.input[4 * n + 1];
  }

  isPatternToBe(n: i32): boolean {
    return g.op[n] === N.Unborn && g.unit[8 * n] === K.NewPattern;
  }

  /** `info`: the constant */
  newScope(parent: i32, info: u16, values: i32[]): i32 {
    const n = this.conceive(K.Scope1 + values.length - 1, Type.Scope, 0, [parent, ...values]);
    if (g.op[parent] === N.Unborn) this.births.get(parent)!.inside.push(n);
    g.unit[8 * n + 5] = info;
    g.can[n] = Seen.Other;
    return this.unlessItWaits(n);
  }

  copyOfScope(s: i32): i32 {
    const made = g.op[s] === N.Unborn || g.type[s] !== Type.Scope ? undefined : this.births.get(s)?.parts;
    const now = made?.slice(1).map<i32>((_, k) => this.recall(Fact.Variable, s, k, this.epochs[fieldOf(k)]) && this.found(this.recall(Fact.Variable, s, k, this.epochs[fieldOf(k)])));
    if (now?.includes(0) === false) return this.newScope(made![0], g.unit[8 * s + 5], now);
    const seen = g.sample[s], isLarger = seen instanceof E.Scope && seen.vars.length > 1;
    if (g.op[s] !== N.Unborn) return this.scopeIn(s), this.add(isLarger ? K.CopyScope : K.CopySmallScope, Rep.Value, 0, s);
    return this.newScope(this.partNow(s, 0), g.unit[8 * s + 5], this.births.get(s)!.parts.slice(1));
  }

  resultOf(value: i32, isDone: i32): i32 {
    const n = this.conceive(K.New2, Type.Plain, 2, [value, isDone]);
    g.input[4 * n + 1] = 0;
    g.can[n] = Seen.Plain;
    this.births.get(n)!.keys.push("value" as Key, "done" as Key);
    this.births.get(n)!.shapes = [realm.iterResultShape];
    return this.unlessItWaits(n);
  }

  /** The code of a closure that is made here, or null. */
  codeMadeFor(f: i32): E.Code | null {
    return g.op[f] === K.NewClosure || (g.op[f] === N.Unborn && g.unit[8 * f] === K.NewClosure) ? (this.constants[g.unit[8 * f + 5]] as E.Code) : null;
  }

  /** `how`: one more than what the iterator `Gives` by which it goes, or 0 for the elements of an array or a text */
  newStepper(parts: i32[], how: int, register: int, place: int): i32 {
    const n = this.conceive(K.NewStepper, Type.Stepper, 0, parts);
    g.unit[8 * n + 6] = how;
    [this.births.get(n)!.register, this.births.get(n)!.place] = [register, place];
    if (g.op[parts[0]] === N.Unborn) this.births.get(parts[0])!.inside.push(n);
    return this.unlessItWaits(n);
  }

  /** `place`: where it is noted whether it is done, or 0 if that is not noted */
  newRecord(iterator: i32, next: i32, register: int, place: int): i32 {
    const n = this.conceive(K.NewScripted, Type.Value, 0, place === 0 ? [iterator, next, this.constant(0)] : [iterator, next]);
    [g.unit[8 * n + 6], g.can[n]] = [E.OVER_SCRIPT, Seen.Other];
    [this.births.get(n)!.register, this.births.get(n)!.place] = [register, place];
    for (const it of [iterator, next]) this.takesIn(n, it);
    return n;
  }

  isScripted(n: i32): boolean {
    return (g.op[n] === N.Unborn ? g.unit[8 * n] : g.op[n]) === K.NewScripted;
  }

  partOfRecord(n: i32, k: int): i32 {
    return g.op[n] === N.Unborn ? this.partNow(n, k) : g.input[4 * n + 1 + k];
  }

  /** What is made here need not be made at once. */
  get mayWait(): boolean {
    return !this.atOnce.has(this.frame.context * 0x100000 + this.pc);
  }

  newWalker(over: i32, gives: E.Gives): i32 {
    const n = this.conceive(K.NewWalker, Type.Loose, 0, [over]);
    g.unit[8 * n + 6] = gives;
    g.can[n] = Seen.Loose;
    return this.unlessItWaits(n);
  }

  loose(o: i32, shapes: Shape[]): i32 {
    return this.seemsOrdinary(o, shapes) ? this.as(o, Type.Plain, K.AsPlain) : this.as(o, Type.Loose, K.AsLoose);
  }

  private seemsOrdinary(o: i32, shapes: Shape[]): boolean {
    const isPlain = (this.likely(o, 0) & ~(Seen.Plain | Seen.Nullish)) === 0 && !this.has(Why.Kind) && shapes.every(it => !it.isSpecial && !this.isBuiltOn(it));
    return isPlain && this.mayBe(o, Type.Plain);
  }

  shaped(o: i32, shape: Shape): i32 {
    return this.shapedAs(o, [shape]);
  }

  sewAll(n: i32, shapes: Shape[]): i32 {
    for (const [k, it] of shapes.entries()) g.unit[8 * n + 4 + ((k + 1) & 3)] = this.sew(it);
    return n;
  }

  /** Constants that are not to get another by being watched */
  private readonly haveTheirShape = new Marked(4);
  /** Dictionaries too */
  private readonly areShaped = new Marked(8);

  keepsProto(o: Loose): void {
    const n = this.constant(o);
    if (E.isUnsteady(E.symAbove) || (!o.ownShape.isDict && (this.haveTheirShape.has(n) || o.ownShape.layout !== 0))) return void this.shaped(n, o.ownShape);
    if (!o.ownShape.isDict) o.renewShape();
    E.consult(o, o, E.symAbove);
    this.rely(E.symAbove, o);
  }

  /** Returns what has shown it. */
  shapedAs(o: i32, shapes: Gc<Shape[]>): i32 {
    const known = this.shapesOf(o);
    if (known?.every(it => shapes.includes(it)) === true) return this.shown;
    const isLoose = this.loose(o, shapes);
    if (g.isConstant(o)) this.areShaped.add(o);
    if (g.isConstant(o) && !shapes[0].isDict) this.haveTheirShape.add(o);
    const isPassing = (it: Shape): boolean => it.growsLate && shapes.length === 2 && shapes.some(other => other === it.successor);
    const ordered: Gc<Shape[]> = isPassing(shapes[0]) ? shapes.toReversed() : shapes;
    const n = this.sewAll(this.try(K.HasShape + shapes.length - 1, Why.Shape, Rep.None, o), ordered);
    g.unit[8 * n + 2] = Number(shapes.some(isPassing));
    g.heap[n] = Heap.Shapes + 2;
    this.hasShapes(o, shapes, this.guarded(n, isLoose));
    if (!fits(this.typeHere(o), Type.Plain)) return n;
    const badges = this.badgesFor(o, ordered);
    if (badges.length !== 0) this.byBadges(n, badges);
    if (badges.length !== 0) g.unit[8 * n + 1] = Number(shapes.some(it => comesWithout(it, g.sample[o])));
    if (badges.length !== 0 && this.sayWithin(ordered, badges)) this.hasShown(o, n);
    return n;
  }

  private shownFor(o: i32, it: Case): i32 {
    if (!it.isStem) return this.shapedAs(o, it.shapes);
    if (this.stemOf(o, it.how !== How.Own) === it.shape) return this.shown;
    if (g.isConstant(o)) this.areShaped.add(o), this.haveTheirShape.add(o);
    const isLoose = this.loose(o, it.shapes), bit = it.shape.stem!.bit;
    const n = this.guarded(this.try(K.HasStem, Why.Shape, Rep.None, o), isLoose);
    [g.unit[8 * n + 5], g.unit[8 * n + 6], g.unit[8 * n + 7]] = [this.sew(it.shape), bit & 0xffff, bit >>> 16];
    g.heap[n] = Heap.Shapes + 2;
    this.noteStem(o, it.shape, n);
    return n;
  }

  private caseFrom(root: Shape | null, key: Key, reads: boolean): Case | null {
    if (root === null || (root.find(key) < 0 && (!reads || root.stem?.added.has(key) === true))) return null;
    const it = this.lookUp(root, key, reads);
    if (it === null || it.slot >= 65536 || it.how === How.OwnAccessor) return null;
    const stem = E.stemAt(root);
    if (stem === null) return null;
    if (it.how !== How.Own) stem.missed.add(key), this.it.stems.add(it.shape);
    if (!reads) it.shape.permit(it.slot);
    it.isStem = true;
    return it;
  }

  /** There are few such objects, and those that have grown in another way may be gone. */
  private caseOfLatest(seen: JS | Empty, fork: Shape, key: Key, reads: boolean): Case | null {
    if (!(seen instanceof Loose) || seen.ownShape.isDict || this.frame.notes.timesAt(this.pc) > 2 || E.forkOf(fork, seen.ownShape) !== fork) return null;
    return seen.ownShape.find(key) < 0 ? null : this.caseFrom(seen.ownShape, key, reads);
  }

  /** If they are large, and all have grown from one shape */
  private caseOfAll(all: Case[], seen: JS | Empty, key: Key, reads: boolean, surprises: int): Case | null {
    if (all.length === 0 || surprises >= 6 || this.frame.notes.timesAt(this.pc) > 5 || this.has(Why.Kind)) return null;
    let fork: Shape | null = all[0].shape;
    for (const it of all) fork = fork === null || it.shape.isDict ? null : E.forkOf(fork, it.shape);
    if (fork === null || fork.count < LARGE) return null;
    const slot = fork.find(key);
    if (slot < 0 && all.some(it => it.shape.find(key) >= 0)) return fork.count < HUGE ? null : this.caseOfLatest(seen, fork, key, reads);
    let used: Shape | null = fork;
    while (used !== null && used.stem === null) used = used.above;
    return this.caseFrom(used !== null && used.count > slot ? used : fork, key, reads);
  }

  /** In the place of the shapes */
  private byBadges(n: i32, badges: u16[]): void {
    for (const [k, it] of badges.entries()) g.unit[8 * n + 5 + k] = it;
    g.unit[8 * n + 3] = badges.length;
  }

  private sayWithin(shapes: Shape[], badges: u16[]): boolean {
    return badges.length === shapes.length && shapes.every((it, k) => it.badge === badges[k]);
  }

  private hasShown(o: i32, by: i32): void {
    this.note(K.HasAllWithin, o, 0, this.epochs[Heap.Slots], by);
    if (this.trustedShapesOf(o) !== null) this.note(K.HasAllWithin, o, 1, 0, by);
  }

  /** None if they do not tell it. */
  private badgesFor(o: i32, shapes: Shape[]): Gc<u16[]> {
    const all: Gc<u16[]> = [];
    if (g.isConstant(o) || this.isMadeHere(o) || g.op[o] === K.CloneAny || this.has(Why.Kind) || shapes.length > 3 || E.roomy.areMixed) return all;
    for (const it of shapes) {
      const isWithin = this.seemsWithin(o, [it]);
      all.push(isWithin ? it.askForBadge() : it.askForOtherBadge());
      if (!isWithin || this.has(Why.Grown)) all.push(isWithin ? it.askForOtherBadge() : it.askForBadge());
    }
    if (all.includes(0) || all.length > 3) all.length = 0;
    return all;
  }

  private seemsWithin(o: i32, shapes: Shape[]): boolean {
    const roomFor = (it: Shape): int => (it.above === null ? it.room : roomFor(it.above));
    const seen = g.sample[o], one = seen instanceof E.Roomy ? seen : null;
    const seemsSo = (it: Shape): boolean => (one !== null && one.ownShape === it ? one.slots === one.inline : it.isCompact || roomFor(it) >= it.count);
    return shapes.every(it => !it.isOutgrown && (!it.isDict || g.isConstant(o)) && seemsSo(it));
  }

  private slotsOf(o: i32, guard: i32): i32 {
    return this.guarded(this.compute(K.SlotsOf, Rep.Part, o, 0, Heap.Slots), guard);
  }

  /** What has shown that its properties are in the object itself, -1 if the shape does, or 0. */
  private within(o: i32, guard: i32): i32 {
    const known = this.recall(K.HasAllWithin, o, 0, this.epochs[Heap.Slots]);
    if (known !== 0) return this.found(known);
    const shapes = this.shapesOf(o);
    if (!fits(this.typeHere(o), Type.Plain) || shapes === null) return 0;
    if (shapes.every(it => this.isCountedOn(it))) return -1;
    if (shapes.every(it => it.isCompact)) return this.countOn(shapes);
    const before = this.recall(K.HasAllWithin, o, 1, 0);
    if (before !== 0) return this.found(before);
    if (this.has(Why.Grown) || !this.seemsWithin(o, shapes)) return 0;
    const n = this.guarded(this.demand(K.HasAllWithin, Why.Grown, o, 0, Heap.Slots), guard);
    if (this.trustedShapesOf(o)?.every(it => !it.isDict) === true) this.note(K.HasAllWithin, o, 1, 0, n);
    return n;
  }

  /** At least. */
  private slotsInUse(o: i32): u16 {
    const shapes = fits(this.typeHere(o), Type.Plain) ? this.shapesOf(o) : null;
    if (shapes === null) return fits(this.typeHere(o), Type.Plain) ? Math.min(this.stemOf(o, false)?.count ?? 0, 1000) & 1023 : 0;
    return shapes.reduce<int>((least, it) => Math.min(least, it.isDict ? 0 : it.count), 1000) & 1023;
  }

  /** Where what it has been seen to be has that, or -1 */
  private seenAt(o: i32, key: Key, slot: int): int {
    const seen = g.sample[o];
    if (!(seen instanceof Loose)) return -1;
    return slot < seen.ownShape.count && seen.ownShape.table.keys[slot] === key ? slot : seen.ownShape.find(key);
  }

  /** For `unbox`, which needs a way out. */
  private seemsNumber(o: i32, at: int): boolean {
    const it = at < 0 ? EMPTY : (g.sample[o] as Loose).slots[at];
    const isUsual = this.frame.hasFractions || this.frame.notes.hasMixtures || this.it.code.notes!.mixture !== 0;
    return at < 0 ? isUsual : typeof it === "number" && (!heldAsInt32(it) || isUsual);
  }

  /** The last fields that have been read or written: the object, the slot (`-1 - i` for a variable), and the part of the heap */
  readonly touched: Gc<i32[]> = [];

  private touch(o: i32, key: Key, slot: int): void {
    const [all, heap] = [this.touched, fieldOf(key)];
    for (let k = 0; k < all.length; k += 3) if (all[k] === o && all[k + 1] === slot && all[k + 2] === heap) return;
    if (all.push(o, slot | 0, heap | 0) > 3 * MOST_TOUCHED) all.splice(0, 3);
  }

  private changeField(o: i32, key: Key, at: int, heap: int): void {
    const [all, before] = [this.touched, this.epochs[heap]];
    this.change(heap);
    for (let k = 0; k < all.length; k += 3) {
      const [other, slot] = [all[k], all[k + 1]];
      if (all[k + 2] !== heap || (slot === at && (other === o || at < 0))) continue;
      const kept = slot < 0 ? this.recallOfRound(Fact.Variable, other, -1 - slot, before) : 0;
      if (kept !== 0) this.note(Fact.Variable, other, -1 - slot, this.epochs[heap], this.found(kept));
      if (slot < 0) continue;
      const [known, unless] = [this.recallOfRound(Fact.Slot, other, slot, before), this.recallOfRound(Fact.SlotUnless, other, slot, before)];
      if (known + unless === 0) continue;
      const [isSpared, its] = [at < 0 || other === o || this.areDifferent(o, other), this.more(known || unless)], value = this.found(known || unless);
      if (known !== 0 && (isSpared || (its !== 0 && its !== markOf(key)))) this.note(Fact.Slot, other, slot, this.epochs[heap], value, its);
      else this.note(Fact.SlotUnless, other, slot, this.epochs[heap], value, isSpared ? its : (this.crossed.push(o, known !== 0 ? 0 : its) - 2) | 0);
    }
  }

  /** Lists: an object, and where it goes on. None begins at 0. */
  readonly crossed: Gc<i32[]> = [0, 0];

  private areDifferent(a: i32, b: i32): boolean {
    if (g.isConstant(a) && g.isConstant(b)) return g.sample[a] !== g.sample[b];
    return this.recall(K.AreTwo, Math.min(a, b), Math.max(a, b), 0) !== 0;
  }

  /** What has been known, once it is shown that what has been written to since are others. Or 0. */
  private isAsBefore(o: i32, slot: int, heap: int): i32 {
    const known = this.recall(Fact.SlotUnless, o, slot, this.epochs[heap]), asked = new Set<i32>();
    if (known === 0 || !(g.sample[o] instanceof Loose) || this.op !== E.Op.GetProp || this.has(Why.Overflow)) return 0;
    for (let at = this.more(known); at !== 0; at = this.crossed[at + 1]) if (!this.areDifferent(o, this.crossed[at])) asked.add(this.crossed[at]);
    const each = [...asked], inRounds = each.filter(it => Math.max(g.block[o], g.block[it]) >= this.loop);
    if (each.length > 4 || inRounds.length > 2 || each.some(it => !(g.sample[it] instanceof Loose) || g.sample[it] === g.sample[o])) return 0;
    for (const it of each) {
      const n = this.try(K.AreTwo, Why.Overflow, Rep.None, Math.min(o, it), Math.max(o, it));
      g.heap[n] = Heap.Nothing + 2;
      this.note(K.AreTwo, Math.min(o, it), Math.max(o, it), 0, n);
    }
    this.note(Fact.Slot, o, slot, this.epochs[heap], this.found(known));
    return known;
  }

  getSlot(o: i32, key: Key, slot: int, guard: i32): i32 {
    if (g.op[o] === N.Unborn) {
      return this.partNow(o, slot);
    }
    const heap = fieldOf(key);
    const known = this.recall(Fact.Slot, o, slot, this.epochs[heap]) || this.isAsBefore(o, slot, heap);
    if (known !== 0) return this.found(known);
    this.touch(o, key, slot);
    const [isWithin, at] = [this.within(o, guard), this.seenAt(o, key, slot)];
    const exit = this.op === E.Op.GetProp && !this.has(Why.Unboxed) && this.seemsNumber(o, at) ? this.exit() : 0;
    const n = this.guarded(this.guarded(isWithin !== 0 ? this.add(K.GetWithin, Rep.Value, 0, o) : this.add(K.GetSlot, Rep.Value, 0, this.slotsOf(o, guard)), guard), isWithin);
    [g.unit[8 * n + 5], g.unit[8 * n + 7]] = [slot, this.slotsInUse(o)];
    [g.heap[n], g.exit[n], g.why[n]] = [heap + 2, exit, Why.Unboxed];
    this.note(Fact.Slot, o, slot, this.epochs[heap], n, markOf(key));
    this.noteRead(Fact.Slot, o, key, slot);
    this.keysRead.set(n, key);
    if (at < 0) return (this.births.get(o)?.shapes ?? null) !== null ? this.seen(n, this.likeIn(o, slot, slot)) : n;
    const seen = g.sample[o] as Loose;
    const isLike = this.shapesOf(o)?.includes(seen.ownShape) !== false;
    return isLike && (seen.ownShape.flagsAt(at) & P.Accessor) === 0 ? this.seen(n, seen.slots[at]) : n;
  }

  readonly keysRead = new Map<i32, Key>();

  /** The loop around may know what is there from the round before. */
  abstract noteRead(fact: int, o: i32, key: Key, slot: int): void;

  /** `shapes`: none for a variable. */
  readAhead(o: i32, key: Key, slot: int, shapes: Gc<Shape[]> | null): i32 {
    return shapes === null ? this.variableIn(o, slot) : this.getSlot(o, key, slot, this.shapedAs(o, shapes));
  }

  /** `slots`: or the object itself. */
  private store(slots: i32, slot: int, value: i32, isHere: boolean, room: u16): void {
    const rep = g.rep[value];
    const isReal = rep === Rep.Real && this.origin(value) === value && !g.isConstant(value);
    const isNothing = g.isConstant(value) && (g.sample[value] === null || g.sample[value] === undefined);
    const isKnown = rep === Rep.Bool && g.isConstant(value);
    const v = isNothing || isKnown ? 0 : rep === Rep.Int || rep === Rep.Bool || isReal ? value : isHere ? this.value(value) : this.boxed(value);
    const truth = isKnown ? K.SetSlotFalse + g.low[value] : K.SetSlotBool;
    const plain = rep === Rep.Bool ? truth : !isNothing ? K.SetSlot : g.sample[value] === null ? K.SetSlotNull : K.SetSlotUndefined;
    const op = rep === Rep.Int ? K.SetSlotInt : isReal ? this.boxesBy(value, K.SetSlotReal, this.mayLeave ? K.SetSlotSoFar : K.SetSlotFraction) : plain;
    this.exitBefore = op === K.SetSlotReal && this.mayLeave && !this.has(Why.Round) ? this.exit() : 0;
    const n = this.try(g.rep[slots] === Rep.Part ? op : op + K.SetWithin - K.SetSlot, Why.Unboxed, Rep.None, slots, v);
    [g.unit[8 * n + 5], g.unit[8 * n + 7]] = [slot, room];
    if (isReal && this.mayLeave && !this.has(Why.Round)) [g.exit[n], g.unit[8 * n]] = [g.exit[n] || this.exitBefore, MAY_PAIR];
  }

  private exitBefore: i32 = 0;

  setSlot(o: i32, key: Key, slot: int, value: i32, guard: i32, mayHaveMoved = false, isNew = false): void {
    if (g.op[o] === N.Unborn && this.isPrivate(o) && g.type[o] !== Type.Array) this.takesIn(o, value);
    else if (g.rep[value] === Rep.Value) this.escaped(value);
    if (g.op[o] === N.Unborn && this.isPrivate(o) && g.type[o] !== Type.Array) {
      const it = this.births.get(o)!;
      [it.parts[slot], it.keys[slot]] = [this.madeToFit(o, it.shapes![0], slot, value), key];
      return this.hasGrown(o, it);
    }
    if (g.op[o] === N.Unborn) this.bear(o);
    const slots = !mayHaveMoved && this.within(o, guard) !== 0 ? o : this.slotsOf(o, guard);
    this.mayLeave = !isNew && !mayHaveMoved && g.rep[value] === Rep.Real && this.op === E.Op.SetProp;
    if (this.mayLeave) this.noteWhence(o, slot, 0);
    this.store(slots, slot, value, true, this.slotsInUse(o));
    this.mayLeave = false;
    if (!this.isPrivate(o)) this.changeField(o, key, slot, isNew ? fieldOf(key) : writtenField(key));
    this.touch(o, key, slot);
    this.noteStore(Fact.Slot, o, slot, fieldOf(key), value, markOf(key));
    this.notePut(o, slot, value);
  }

  /** The last of these, and for what room is asked one by one */
  private roomAsked: i32 = 0;
  private roomAskedAt: i32 = 0;
  private shapeSet: i32 = 0;
  /** For each of the two: the loop, the splits and the ways by then */
  private readonly whence: Gc<Int32Array> = new Int32Array(6);
  private tight: i32 = -1;

  private seemsToHaveRoom(o: i32, after: Shape): boolean {
    const [seen, rootOf] = [g.sample[o], (it: Shape): Shape => (it.above === null ? it : rootOf(it.above))];
    if (!fits(this.typeHere(o), Type.Plain)) return false;
    if (!(seen instanceof E.Roomy) || rootOf(seen.ownShape) !== rootOf(after)) return rootOf(after).room >= after.count;
    return seen.slots === seen.inline && seen.slots.length >= after.count;
  }

  /** For all that is added in one go */
  private askForRoom(o: i32, slot: int): void {
    const [last, epoch] = [this.roomAsked, this.epochs[Heap.Slots]];
    const isAsked = g.op[last] === K.HasRoom && g.input[4 * last] === o && g.code[last] === this.frame.number && this.leadsHere(last, 0);
    if (!isAsked || g.commonlyAbove(g.block[last], this.block) !== g.block[last] || this.roomAskedAt !== epoch || this.tight === o) {
      [this.roomAsked, this.roomAskedAt] = [this.try(K.HasRoom, Why.Grown, Rep.None, o), epoch];
      this.whence.set([this.loop, this.splits, this.ways.size], 0);
      g.unit[8 * this.roomAsked + 5] = slot;
      return;
    }
    this.frame.notes.runs.add(g.pc[last]);
    g.unit[8 * last + 5] = Math.max(g.unit[8 * last + 5], slot);
    for (let n = last + 1; n < g.count; n++) {
      if (g.op[n] >= K.SetWithin && g.op[n] <= K.SetWithinUndefined && g.input[4 * n] === o) g.unit[8 * n + 7] = g.unit[8 * last + 5] + 1;
    }
  }

  /** Nothing has looked at the shape that it gives to `o`. */
  private isUnseen(last: i32, o: i32): boolean {
    if (g.op[last] !== K.SetShape || g.input[4 * last] !== o || !this.leadsHere(last, 3)) return false;
    for (let n = last + 1; n < g.count; n++) if (g.exit[n] !== 0 || g.rescue[n] !== 0 || !mindsNoShape(g.op[n])) return false;
    return true;
  }

  /** And nowhere else */
  private leadsHere(n: i32, at: int): boolean {
    if (this.whence[at] !== this.loop || this.whence[at + 1] !== this.splits || !this.haveMet(this.whence[at + 2])) return false;
    for (let b = g.block[n]; b < g.blocks; b++) if (b !== this.block && g.ways[b].some(to => to <= g.block[n])) return false;
    return true;
  }

  private addSlot(o: i32, key: Key, it: Case, value: i32, guard: i32): void {
    const birth = this.births.get(o);
    if (g.op[o] === N.Unborn && this.isPrivate(o) && it.slot === birth!.parts.length && g.type[o] !== Type.Array) this.takesIn(o, value);
    else if (g.rep[value] === Rep.Value) this.escaped(value);
    if (g.op[o] === N.Unborn && this.isPrivate(o) && it.slot === birth!.parts.length && g.type[o] !== Type.Array) {
      birth!.parts.push(this.madeToFit(o, it.what as Shape, it.slot, value));
      birth!.keys.push(key);
      birth!.shapes = [it.what as Shape];
      birth!.room = Math.max(birth!.room, it.slot + 1);
      return this.hasGrown(o, birth!);
    }
    if (g.op[o] === N.Unborn) this.bear(o);
    if (birth !== undefined) this.widen(o, birth, it.slot + 1);
    const [mayBeFull, after] = [(birth?.room ?? 0) <= it.slot, it.what as Shape];
    const wasForAll = this.frame.notes.runs.has(this.pc) && this.frame.notes.timesAt(this.pc) <= 1;
    if (mayBeFull && this.has(Why.Grown)) this.tight = o;
    if (mayBeFull && this.has(Why.Grown) && !wasForAll) after.noteSpread();
    const grows = mayBeFull && !after.isCompact && (this.tight === o || !this.seemsToHaveRoom(o, after));
    if (mayBeFull && !grows) this.askForRoom(o, it.slot);
    if (grows) {
      const n = this.add(it.slot === 0 && (it.shape.isSpecial || g.op[o] === K.NewMap || g.op[o] === K.NewSet) ? K.GrowFirst : K.Grow, Rep.None, o);
      [g.unit[8 * n + 5], g.unit[8 * n + 6]] = [it.slot, it.slot === 0 ? Math.min(after.table.keys.length, 5) : 0];
      this.change(Heap.Slots);
      this.note(K.HasAllWithin, o, 0, this.epochs[Heap.Slots], 0);
    }
    const shown = grows ? 0 : this.within(o, guard), isWithin = shown !== 0, other = isWithin ? 0 : after.askForOtherBadge();
    if (isWithin) this.note(K.HasAllWithin, o, 0, this.epochs[Heap.Slots], shown);
    this.setSlot(o, key, it.slot, value, guard, grows, true);
    if (this.isUnseen(this.shapeSet, o)) [g.op[this.shapeSet], g.input[4 * this.shapeSet]] = [N.Gone, 0];
    const n = (this.shapeSet = this.add(K.SetShape, Rep.None, o));
    this.whence.set([this.loop, this.splits, this.ways.size], 3);
    g.unit[8 * n + 5] = this.sew(it.what);
    if (isWithin || other !== 0) [g.unit[8 * n + 6], g.unit[8 * n + 7]] = [other, after.badgeToPin()];
    if (!this.isPrivate(o)) this.leaves(it.shape);
    this.hasShape(o, it.what as Shape, n);
  }

  /** What objects of that shape have under that name, if the shapes say it all. */
  /** `goesByShape`: one that has the shape does. */
  lookUp(shape: Shape, key: Key, reads: boolean, goesByShape = false): Case | null {
    const isUsual = reads && (shape === realm.arrayShape || shape === realm.mapShape || shape === realm.setShape);
    if (typeof key === "number" || E.isVirtualKey(key) || E.isNumericKey(key)) return null;
    if (!isUsual && (shape.isSpecial || shape === E.proxyShape || (!goesByShape && this.isBuiltOn(shape)))) return null;
    if (this.isShielded && E.shielding.all.some(it => it.of.shape === shape)) return null;
    const own = shape.find(key);
    const flags = own >= 0 ? shape.flagsAt(own) : P.Accessor;
    if (own >= 0 && (flags & P.Accessor) !== 0) return this.isShielded ? null : this.ownAccessor(shape, own);
    if (!reads && own < 0) return shape.isDict || this.isShielded ? null : this.storeOfNew(shape, key);
    if (!reads) return (flags & (P.Accessor | P.Watched | P.Writable)) === P.Writable && !shape.isDict ? new Case(shape, How.Own, own, undefined) : null;
    if (own >= 0 || shape.isDict) return (flags & P.Accessor) === 0 ? new Case(shape, How.Own, own, undefined) : null;
    const holder = E.holderOf(shape.proto, key);
    if (this.isShielded) return null;
    if (shape.proto !== null) E.consult(shape.proto, holder, key);
    if (holder === null) return E.isUnsteady(key) ? null : new Case(shape, How.Constant, 0, undefined);
    return this.inherited(shape, key, holder.storage(), holder.shape.find(key));
  }

  private ownAccessor(shape: Shape, slot: int): Case | null {
    return this.has(Why.Kind) ? null : new Case(shape, How.OwnAccessor, slot, E.hasFacet(shape, slot) ? (shape.table.keys[0] as E.Mould) : undefined);
  }

  private partOfOwn(o: i32, key: Key, it: Case, guard: i32, isSetter: boolean): i32 {
    const both = this.getSlot(o, key, it.slot, guard);
    if (this.isAccessorToBe(both)) return this.partNow(both, isSetter ? 1 : 0);
    const n = this.compute(K.PartOfAccessor, Rep.Value, this.value(both), 0, Heap.Nothing, Why.Kind, isSetter ? 1 : 0);
    const seen = g.sample[o];
    return seen instanceof Loose && it.shapes.includes(seen.ownShape) ? this.seen(n, E.partOfAccessor(seen.slots[it.slot], isSetter)) : n;
  }

  private storeOfNew(shape: Shape, key: Key): Case | null {
    const holder = E.holderOf(shape.proto, key);
    const slot = holder?.shape.find(key) ?? 0;
    const flags = holder?.shape.flagsAt(slot) ?? P.All;
    if (shape.proto !== null) E.consult(shape.proto, null, key);
    if ((flags & P.Accessor) === 0) {
      const after = (flags & P.Writable) !== 0 ? shape.followedBy(key, P.All) : null;
      return after === null ? null : new Case(shape, How.Adds, shape.count, after);
    }
    const setter = E.isUnsteady(key) ? undefined : E.partOfAccessor(holder!.slot(slot), true);
    if (!(setter instanceof Closure)) return null;
    holder!.watch(slot);
    return new Case(shape, How.Accessor, 0, setter);
  }

  private inherited(shape: Shape, key: Key, holder: Loose, slot: int): Case | null {
    const value = holder.slots[slot];
    const isAccessor = (holder.ownShape.flagsAt(slot) & P.Accessor) !== 0;
    if (E.isUnsteady(key)) return isAccessor ? null : new Case(shape, How.Inherited, slot, holder);
    const getter = isAccessor ? E.partOfAccessor(value, false) : undefined;
    if (isAccessor && !(getter instanceof Closure || getter instanceof E.NativeFunction)) return null;
    holder.watch(slot);
    return isAccessor ? new Case(shape, How.Accessor, 0, getter) : new Case(shape, How.Constant, 0, value);
  }

  /** It has been shown to have the shape that the cache has. */
  isKnownToOwn(o: i32, c: Cache): boolean {
    const seen = g.sample[o];
    if (c.own === NO_SHAPE || c.own.isDict || c.column !== E.NO_COLUMN || c.slot >= 65536) return false;
    return g.op[o] !== N.Unborn && !g.isConstant(o) && (seen === EMPTY || seen instanceof E.Roomy) && this.shapeOf(o) === c.own;
  }

  getOwn(o: i32, c: Cache): i32 {
    return this.orReceiver(this.getSlot(o, c.key, c.slot, this.shown), o, c.key, c.slot);
  }

  /** What `casesOf` comes to if the cache has one shape, and nothing speaks of others */
  private onlyCase(c: Cache, o: i32, known: Gc<Shape[]> | null, reads: boolean): Case | null {
    const isOwn = c.known === NO_SHAPE, shape = isOwn ? c.own : c.known, notes = this.frame.notes;
    if (c.more !== null || c.other !== NO_SHAPE || shape === NO_SHAPE || shape.isDict || g.isConstant(o)) return null;
    if (isOwn ? c.slot >= 65536 : !reads || c.own !== NO_SHAPE) return null;
    if (known === null) {
      if (c.isFull || c.isCrowded || c.column !== E.NO_COLUMN || notes.timesAt(this.pc) > 1 || notes.shapes.has(this.pc)) return null;
      if (shape.growsLate || shape.parent?.growsLate === true) return null;
      if (this.familyOf(shape).surprises >= MANY_SURPRISES || !this.mayBe(o, Type.Loose)) return null;
    } else if (known.length !== 1 || known[0] !== shape) return null;
    return isOwn ? new Case(shape, How.Own, c.slot, undefined) : new Case(shape, How.Constant, 0, c.value);
  }

  /** `casesOf` has not told all. */
  isOpen = false;

  /** None if the caches do not say. */
  casesOf(first: Cache, o: i32, reads: boolean, areLoose = false): Case[] {
    const known = this.shapesOf(o);
    this.areFew = false;
    if (!areLoose && this.mayBeFitted(o, first)) return this.casesByStage(first, o, reads);
    const only = (known === null ? this.caseFrom(this.stemOf(o, false), first.key, reads) : null) ?? this.onlyCase(first, o, known, reads);
    this.isOpen = false;
    if (only !== null) return [only];
    const all: Case[] = [];
    const surprises = this.frame.notes.shapes.get(this.pc)?.count ?? 0;
    const isOpen = first.isFull || (first.column !== E.NO_COLUMN && !areLoose) || this.frame.notes.timesAt(this.pc) > 1 || surprises > 2;
    for (const c of first.links) {
      if (c.own !== NO_SHAPE) all.push(new Case(c.own, How.Own, c.slot, undefined));
      if (areLoose && c.known.stage + c.other.stage !== 0 && g.op[o] !== K.SpillOf) continue;
      if (c.known !== NO_SHAPE && reads) all.push(new Case(c.known, How.Constant, 0, c.value));
      if (c.other !== NO_SHAPE && !reads) all.push(new Case(c.other, How.Adds, c.otherSlot, c.after));
      const sets = c.known !== NO_SHAPE && c.other === NO_SHAPE && !reads;
      const setter = sets && !E.isUnsteady(c.key) ? E.partOfAccessor(c.holder.slots[c.otherSlot], true) : undefined;
      if (setter instanceof Closure) c.holder.watch(c.otherSlot);
      if (sets) all.push(new Case(setter instanceof Closure ? c.known : NO_SHAPE, How.Accessor, 0, setter));
      if (c.other === NO_SHAPE || !reads) continue;
      all.push((c.isOwnAccessor ? this.ownAccessor(c.other, c.otherSlot) : this.inherited(c.other, c.key, c.holder, c.otherSlot)) ?? new Case(NO_SHAPE, How.Own, 0, undefined));
    }
    const isPast = (it: Case): boolean => all.some(other => other.shape === E.withSeries(it.shape) && other.shape !== NO_SHAPE);
    const hasSeries = known === null && this.frame.notes.timesAt(this.pc) === 0 && E.seriesOf(g.sample[o]) !== null;
    for (let at = hasSeries ? all.findIndex(isPast) : -1; at >= 0; at = all.findIndex(isPast)) all.splice(at, 1);
    const heirs = known === null && isOpen && !areLoose ? this.heirsOf(first, all, o, reads) : [];
    if (heirs.length > 0) return (this.areFew = true), (this.isOpen = heirs.length > 1 || heirs[0].what === undefined || this.isInDoubt(first)), heirs;
    const few = known === null ? this.fewThatDiffer(first, all, o) : [];
    if (few.length > 0) return (this.isOpen = this.areFew = true), few;
    const seen = g.sample[o];
    const setter = !reads && known === null && all.length === 0 && seen instanceof Loose ? this.lookUp(seen.ownShape, first.key, false) : null;
    if (setter?.how === How.OwnAccessor) all.push(setter);
    const isUnheard = areLoose ? seen instanceof Loose && !all.some(it => it.shape === seen.ownShape) : this.frame.code.isNative && !first.isUsed && all.length === 0;
    const unseen = isUnheard && known === null && seen instanceof Loose ? this.lookUp(seen.ownShape, first.key, reads) : null;
    if (unseen !== null) all.push(unseen);
    this.frame.notes.shapes.get(this.pc)?.left.forEach(({ shape }) => {
      const it = known !== null || all.some(other => other.shape === shape) ? null : this.lookUp(shape, first.key, reads);
      if (it !== null) all.push(it);
    });
    for (const it of known === null ? all.slice() : []) {
      const other = it.shape.growsLate ? it.shape.successor : it.shape.parent?.growsLate === true ? it.shape.parent : null;
      const more = other === null || all.length >= MOST_SHAPES || all.some(each => each.shape === other) ? null : this.lookUp(other, first.key, reads);
      if (more !== null) all.push(more);
    }
    const isHeard = (it: Case): boolean => it.how === How.Own || it.how === How.OwnAccessor || (it.how === How.Constant && known === null && this.isMethod(it));
    const isToBe = (it: Case): boolean => g.op[o] === N.Unborn && this.isAccessorToBe(this.partOfUnborn(o, it.slot)) && this.partOfUnborn(this.partOfUnborn(o, it.slot), reads ? 0 : 1) !== this.nothing;
    const isScripted = (it: Case): boolean => isToBe(it) || (seen instanceof Loose && seen.ownShape === it.shape && E.partOfAccessor(seen.slots[it.slot], !reads) instanceof Closure);
    const isOdd = (it: Case | null): boolean => it === null || it.shape === NO_SHAPE || (it.how === How.OwnAccessor && !isScripted(it) && !(E.hasFacet(it.shape, it.slot) && (reads || E.spotIn(it.shape, first.key) !== null))) || (it.shape.isDict && !isHeard(it)) || it.slot >= 65536;
    const isVaried = (it: Case): boolean => this.familyOf(it.shape).surprises >= MANY_SURPRISES;
    const itself = g.isConstant(o) && this.frame.notes.timesAt(this.pc) <= 2 ? g.constantIn(o) : undefined;
    const hasMovedOn = itself instanceof Loose && known === null && !itself.ownShape.isDict && all.length > 0 && !all.some(it => it.shape === itself.ownShape);
    const isFresh = this.frame.notes.timesAt(this.pc) === 0 || this.mayBeOtherHere;
    const stays = itself instanceof Loose && known === null && all.length > 1 && isFresh && !itself.ownShape.growsLate && !itself.ownShape.isDict;
    const own = stays ? all.find(it => it.shape === (itself as Loose).ownShape && it.how !== How.Adds) : undefined;
    const now = hasMovedOn ? this.lookUp((itself as Loose).ownShape, first.key, reads) : (own ?? null);
    const renewed = now !== null && !isOdd(now) ? now : itself instanceof Loose ? this.asItIs(itself, first.key, reads, known) : null;
    this.isOpen = known === null && renewed === null && (isOpen || all.some(isOdd) || all.some(isVaried));
    if (renewed !== null) return grouped([renewed]);
    const common = this.isOpen && itself === undefined && this.mayBe(o, Type.Loose) ? this.caseOfAll(all, seen, first.key, reads, surprises) : null;
    if (common !== null) return (this.isOpen = false), [common];
    if (known === null) return first.isCrowded || !this.mayBe(o, Type.Loose) || (this.isOpen && this.has(Why.Kind)) ? [] : grouped(all.filter(it => !isOdd(it)));
    const these = known.map(shape => all.find(it => it.shape === shape) ?? this.lookUp(shape, first.key, reads));
    if (these.some(isOdd)) return [];
    const having = these.filter(it => it!.how !== How.Constant || it!.what !== undefined || all.includes(it!));
    const isToldApart = all.length > 0 && having.length > 0 && !isOpen && this.frame.notes.timesAt(this.pc) === 0;
    return grouped((isToldApart ? having : these).map(it => it!));
  }

  /** There are more than a cache has room for, but it has seen all. */
  areFew = false;

  /** One for each of the few things that all have inherited so far, however many shapes there are */
  private heirsOf(first: Cache, cached: Case[], o: i32, reads: boolean): Case[] {
    const [key, seen] = [first.key, g.sample[o]];
    if (typeof key !== "string" || first.column !== E.NO_COLUMN || g.isConstant(o) || this.has(Why.Kind) || !this.mayBe(o, reads ? Type.Loose : Type.Plain)) return [];
    if (cached.some(it => it.how !== How.Constant && it.how !== How.Accessor) || (this.isInDoubt(first) && !this.it.isRich)) return [];
    const left = this.frame.notes.shapes.get(this.pc)?.left.map(it => it.shape) ?? [];
    const shapes = [...cached.map(it => it.shape), ...(first.more instanceof E.MostLoads ? first.more.missed : []), ...left, ...(seen instanceof Loose ? [shapeLike(seen)] : [])];
    const cases = shapes.map(it => (it.isDict ? null : this.lookUp(it, key, reads)));
    const isHeir = (it: Case | null): boolean => it !== null && (it.how === How.Accessor || (it.how === How.Constant && (it.what === undefined || E.isCallable(it.what))));
    if (cases.length < 2 || !cases.every(isHeir)) return [];
    const kinds = cases.map(it => it!).filter((it, i) => cases.findIndex(other => other!.what === it.what && other!.how === it.how) === i), of = E.heritageOf(key);
    if (kinds.length > (this.it.isRich ? MOST_SHAPES : 1) || shapes.some(it => it.count > of.at)) return [];
    const heirs = kinds.map(it => {
      const [holder, made] = [E.holderOf(it.shape.proto, key), new Case(NO_SHAPE, it.how, of.at, it.what)];
      made.mark = of.markFor(holder?.slot(holder.shape.find(key)));
      return made;
    });
    if (heirs.some(it => it.mark === 0)) return [];
    if (!reads) this.as(this.escaped(o), Type.Plain, K.AsPlain);
    return heirs;
  }

  private isInDoubt(first: Cache): boolean {
    return this.has(Why.Label) || !(first.more instanceof E.MostLoads);
  }

  private heirShown(o: i32, it: Case): i32 {
    return this.recall(K.HasLabel, o, it.mark * 32 + it.slot, this.epochs[Heap.Shapes]);
  }

  private isHeir(o: i32, it: Case): i32 {
    if (this.heirShown(o, it) !== 0) return this.found(this.heirShown(o, it));
    const isLoose = this.as(o, Type.Loose, K.AsLoose), n = this.guarded(this.try(K.HasLabel, Why.Label, Rep.None, o), isLoose);
    [g.unit[8 * n + 5], g.unit[8 * n + 6], g.heap[n]] = [it.slot, it.mark, Heap.Shapes + 2];
    this.note(K.HasLabel, o, it.mark * 32 + it.slot, this.epochs[Heap.Shapes], n);
    return n;
  }

  private eachHeir(o: i32, cases: Case[], visit: (it: Case, guard: i32) => void, meet: () => void, otherwise: () => void): void {
    const known = cases.find(it => this.heirShown(o, it) !== 0);
    if (known !== undefined) return visit(known, this.isHeir(o, known)), meet();
    this.as(o, Type.Loose, K.AsLoose);
    const [values, epochs, pc] = [this.frame.values.slice(), this.epochs.slice(), this.pc];
    this.splits++;
    for (const it of cases) {
      this.asks(K.JLabel, o);
      const from = this.branch();
      [g.unit[8 * g.last[from] + 5], g.unit[8 * g.last[from] + 6]] = [it.slot, it.mark];
      this.follow(from, 0);
      this.note(K.HasLabel, o, it.mark * 32 + it.slot, this.epochs[Heap.Shapes], this.pin());
      visit(it, this.pin());
      this.frame.values.set(values);
      this.epochs.set(epochs);
      this.at(pc);
      this.follow(from, 1);
    }
    otherwise();
    this.splits--;
    meet();
  }

  private fewThatDiffer(first: Cache, cached: Case[], o: i32): Case[] {
    const missed = first.more instanceof E.MostLoads && !first.more.isOver && !g.isConstant(o) && !this.has(Why.Kind) && this.mayBe(o, Type.Loose) ? first.more.missed : [];
    const all = [...cached, ...missed.filter(shape => !cached.some(it => it.shape === shape)).map(shape => this.lookUp(shape, first.key, true))];
    const isCalled = (it: Case | null): boolean => it !== null && !it.shape.isDict && (it.how === How.Constant || it.how === How.Accessor) && it.what instanceof Closure;
    if (missed.length === 0 || all.length > E.MOST_OTHERS || !all.every(isCalled) || all.every(it => it!.what === all[0]!.what)) return [];
    if (this.it.isRich) return grouped(all.map(it => it!));
    this.it.passedOver += 32 * all.length;
    this.owes = true;
    return [];
  }

  /** It does not get a shape back that it has had. */
  private asItIs(o: Loose, key: Key, reads: boolean, known: Gc<Shape[]> | null): Case | null {
    if (!o.ownShape.isDict || known?.every(it => it === o.ownShape) === false) return null;
    const [shape, slot] = [o.ownShape, typeof key === "number" || !E.isCacheable(o, key) || (o.flags & O.Guarded) !== 0 ? -1 : o.ownShape.find(key)];
    if (slot < 0 || slot >= 65536 || (shape.flagsAt(slot) & (reads ? P.Accessor : P.Accessor | P.Watched)) !== 0) return null;
    if (!reads && ((shape.flagsAt(slot) & P.Writable) === 0 || (o.flags & O.IsProto) !== 0 || o.storesByItself())) return null;
    if (!reads) shape.permit(slot);
    return new Case(shape, How.Own, slot, undefined);
  }

  sewKey(key: Key): u16 {
    return this.sew(typeof key === "number" ? 0 + key : key);
  }

  get lastLeft(): i32 {
    return Math.max(this.epochs[Heap.Left], this.epochs[Heap.Left + 1], this.epochs[Heap.Left + 2], this.epochs[Heap.Left + 3]) | 0;
  }

  private eachStage(o: i32, cases: Case[], visit: (it: Case, guard: i32) => void, meet: () => void, otherwise: (() => void) | null): void {
    const v = this.escaped(o), [values, epochs, pc] = [this.frame.values.slice(), this.epochs.slice(), this.pc];
    this.splits++;
    const [loose, notes] = [cases.filter(it => !it.isStaged), this.frame.notes];
    for (const it of cases) {
      if (!it.isStaged) break;
      if (otherwise === null && it === cases[cases.length - 1]) {
        const shown = this.pin();
        visit(it, this.guarded(this.atStage(v, it), shown) || shown);
        break;
      }
      this.asks(K.JStage, v);
      const from = this.branch(), at = 8 * g.last[from], isObject = (this.kinds(v) & ~Seen.Object) === 0 || (otherwise === null && !this.has(Why.Kind) && notes.timesAt(pc) <= MOST_STAGED);
      [g.unit[at], g.unit[at + 3], g.unit[at + 4], g.unit[at + 6]] = [this.staysAt(v, it) | (isObject ? Staged.IsObject : 0), it.stage(1), it.stage(2), it.stage(0)];
      this.follow(from, 0);
      this.narrow(v, Seen.OtherObject);
      this.isAtOneOf(v, it, this.pin(), g.last[from]);
      visit(it, this.pin());
      this.frame.values.set(values);
      this.epochs.set(epochs);
      this.at(pc);
      this.follow(from, 1);
    }
    if (loose.length > 0) this.eachCase(o, null, loose, visit, () => {}, otherwise, true);
    else if (otherwise !== null) otherwise();
    if (otherwise === null) this.frame.values.set(values), this.at(pc);
    this.splits--;
    meet();
  }

  methodsOf(first: Cache, reads: boolean): Case[] {
    const all: Case[] = [];
    this.isOpen = true;
    for (const c of reads && !this.has(Why.Kind) ? first.links : []) {
      if (c.known !== NO_SHAPE && !c.known.isDict && E.isCallable(c.value)) all.push(new Case(c.known, How.Method, 0, c.value));
    }
    return first.isFull ? [] : grouped(all);
  }

  /** It may pay to have the loop around once for each. */
  abstract noteVariety(o: i32, cases: Case[]): void;

  /** One after the other, with the object known to have such a shape. `meet`: where they have come together. */
  eachCase(o: i32, key: Key | null, cases: Case[], visit: (it: Case, guard: i32) => void, meet: () => void, otherwise: (() => void) | null = null, areLeft = false): void {
    if (cases[0].mark !== 0) return otherwise === null ? visit(cases[0], this.isHeir(o, cases[0])) : this.eachHeir(o, cases, visit, meet, otherwise);
    if (key !== null) for (const it of cases) this.relyFor(it, key);
    if (cases.length === 1 && otherwise === null) return visit(cases[0], cases[0].isStaged ? this.atStage(o, cases[0]) : this.shownFor(o, cases[0]));
    if (cases[0].isStaged && otherwise === null) this.noteVariety(o, cases);
    if (cases[0].isStaged) return this.eachStage(o, cases, visit, meet, otherwise);
    if (cases[0].shapes.length === MOST_SHAPES) cases[0].shapes.pop();
    if (otherwise === null && !areLeft) this.noteVariety(o, cases);
    const all: Gc<Shape[]> = cases.flatMap(it => it.shapes.slice());
    const known = this.shapesOf(o);
    const isKnown = known?.every(it => all.includes(it)) === true;
    const isAny = cases[0].how === How.Method;
    const isPlain = fits(this.typeHere(o), Type.Plain) || (g.rep[o] === Rep.Value && this.seemsOrdinary(o, all));
    const badges: Gc<u16[]>[] = [];
    for (const it of cases) if (isPlain && (otherwise === null || all.every(each => each.isCompact))) badges.push(this.badgesFor(o, it.shapes));
    const shows = badges.length !== 0 && badges.every(it => it.length !== 0);
    if (shows && otherwise !== null) this.countOn(all);
    const isLoose = isAny || shows ? 0 : this.loose(o, all);
    const shape = shows ? this.escaped(o) : isAny ? this.try(K.ShapeOfAny, Why.Kind, Rep.Part, 0, o) : this.guarded(this.add(K.ShapeOf, Rep.Part, 0, o), isLoose);
    let first = 0;
    const [values, epochs, pc] = [this.frame.values.slice(), this.epochs.slice(), this.pc];
    this.splits++;
    for (const [k, it] of cases.entries()) {
      const isLeft = isKnown && !shows && it === cases[cases.length - 1];
      if (!isLeft) this.asks(K.JShape + 2 * (it.shapes.length - 1), shape);
      const from = isLeft ? -1 : this.branch();
      if (shows) first ||= g.last[from], this.byBadges(g.last[from], badges[k]);
      else if (!isLeft) this.sewAll(g.last[from], it.shapes);
      if (!isLeft) this.follow(from, 0);
      if (shows) this.isPlainHere(o);
      if (!isAny || shows) this.hasShapes(o, it.shapes, this.pin());
      else this.narrow(o, Seen.Object);
      if (shows && this.sayWithin(it.shapes, badges[k])) this.hasShown(o, this.pin());
      visit(it, this.pin());
      this.frame.values.set(values);
      this.epochs.set(epochs);
      this.at(pc);
      if (!isLeft) this.follow(from, 1);
    }
    if (shows) {
      g.unit[8 * first + 4] = 1;
      if (!isAny) this.as(o, Type.Plain, K.AsPlain);
      this.award(o, otherwise !== null ? Asked.InPassing : this.has(Why.Grown) ? Asked.Both : Asked.Within, first);
    }
    if (otherwise !== null && (!isKnown || shows)) otherwise();
    else if (!isKnown || shows) this.leave(Why.Shape);
    this.splits--;
    meet();
    if (this.block >= 0 && shows && (!isAny || otherwise === null)) this.isPlainHere(o);
    const isSame = [Heap.Shapes, Heap.Left, Heap.Left + 1, Heap.Left + 2, Heap.Left + 3].every(k => this.epochs[k] === epochs[k]);
    if (this.block >= 0 && isSame && all.length <= MOST_SHAPES && otherwise === null) this.hasShapes(o, all, this.pin());
  }

  private isPlainHere(o: i32): void {
    if (!fits(this.typeHere(o), Type.Plain)) this.note(Fact.Type, o, 0, 0, this.pin(), Type.Plain);
    this.narrow(o, Seen.Plain);
  }

  private relyFor(it: Case, key: Key): void {
    if (it.how !== How.Own && it.how !== How.OwnAccessor) for (const shape of it.shapes) this.rely(key, shape.isDict || shape.find(key) >= 0 ? null : shape.proto);
  }

  read(o: i32, key: Key, it: Case, guard: i32, holder: i32 = o): i32 {
    if (it.how === How.Own) return this.orReceiver(it.isStaged ? this.getField(holder, key, it, guard) : this.getSlot(holder, key, it.slot, guard), holder, key, it.slot);
    if (it.how === How.Constant || it.how === How.Method) return this.constant(it.what);
    if (it.how === How.Inherited) return this.getSlot(this.constant(it.what), key, it.slot, 0);
    if (it.how === How.OwnAccessor && E.hasFacet(it.shape, it.slot)) {
      const spot = E.spotIn(it.shape, key), behind = this.getSlot(o, it.shape.table.keys[0] as Key, 0, guard);
      if (spot !== null) return this.compute(K.ReadSpot, Rep.Real, behind, 0, fieldOf(key), Why.Kind, this.sew(spot));
      return this.compute(K.ReadFacet, Rep.Value, this.getSlot(o, key, it.slot, guard), behind, Heap.Shapes);
    }
    if (it.how === How.OwnAccessor) return this.callFound(this.partOfOwn(o, key, it, guard, false), o, [], Outcome.Result, this.unit(1), g.isConstant(o));
    return this.callKnown(this.constant(it.what), o, [], Outcome.Result, this.unit(1), true);
  }

  /** What a caller has for `this`, if it seems to point back to that */
  private orReceiver(n: i32, o: i32, key: Key, slot: int): i32 {
    const isField = g.op[n] === K.ValueInField || g.op[n] === K.ValueInFields;
    if ((g.op[n] !== K.GetWithin && g.op[n] !== K.GetSlot && !isField) || g.last[this.block] !== n || this.op !== E.Op.GetProp || this.has(Why.Callee)) return n;
    const [seen, holder] = [g.sample[n], g.sample[o]];
    const at = holder instanceof Loose ? holder.ownShape.find(key) : -1, there = at < 0 ? EMPTY : slotOf(holder, at);
    const isIt = (it: JSObject): boolean => it === seen || (it === there && (seen === EMPTY || (seen instanceof Loose && seen.ownShape === it.shape)));
    for (let f = this.frame.caller; f !== null; f = f.caller) {
      const [self, like] = [f.self, g.sample[f.self]];
      if (g.isConstant(self) || g.op[self] === N.Unborn || !(like instanceof JSObject) || !isIt(like)) continue;
      this.asks(K.JSame, n, self);
      const from = this.branch();
      this.follow(from, 1);
      this.leave(Why.Callee);
      this.follow(from, 0);
      if (isField) this.note(K.GetData, this.escaped(o), this.sewKey(key), this.epochs[fieldOf(key)], self);
      else this.note(Fact.Slot, o, slot, this.epochs[fieldOf(key)], self);
      return self;
    }
    return n;
  }

  isMethod(it: Case): boolean {
    return it.how === How.Method || (it.how === How.Constant && E.isCallable(it.what));
  }

  private ofPrimitive(o: i32, c: Cache): i32 {
    if (c.more !== null || c.own !== NO_SHAPE) return 0;
    // What has no properties does not get here, whatever a sample says.
    const likely = this.likely(o, 2) & (this.has(Why.Kind) ? -1 : ~(Seen.Undefined | Seen.Null));
    const isText = c.known === realm.stringProto.ownShape && this.mayBe(o, Type.Text) && (likely & ~Seen.Text) === 0;
    const isNumber = c.known === realm.numberProto.ownShape && (this.kinds(o) & ~Seen.Number) === 0;
    if (!isText && !isNumber) return 0;
    if (isText) this.text(o);
    this.rely(c.key, isText ? realm.stringProto : realm.numberProto);
    return this.constant(c.value);
  }

  /** If numbers, texts or truths come that have nothing by that name, or else -1. */
  lackedBy(o: i32, c: Cache): i32 {
    const [key, likely] = [c.key, (this.likely(o, 2) || primitivesIn(o)) & ~Seen.Nullish];
    const kinds = [Seen.Bool, Seen.Number, Seen.Text].filter(it => (likely & it) !== 0);
    if (kinds.length === 0 || typeof key !== "string" || this.isShielded || E.isUnsteady(key) || E.isVirtualKey(key) || E.isNumericKey(key)) return -1;
    const protos = kinds.map<E.JSObject>(it => (it === Seen.Bool ? realm.booleanProto : it === Seen.Text ? realm.stringProto : realm.numberProto));
    if (!protos.every(it => isNowhere(key, it)) || this.frame.notes.timesAt(this.pc) > 2) return -1;
    const [cases, isOpen] = [this.casesOf(c, o, true), this.isOpen];
    if (cases.length > 0 && (this.kinds(o) & Seen.Object) !== 0 && (this.frame.notes.seen[this.pc + 2] & ~(Seen.Object | Seen.Nullish)) === 0) return -1;
    for (const it of protos) E.consult(it, null, key), this.rely(key, it);
    return this.gathered((give, meet) => {
      for (const it of kinds) {
        if ((this.kinds(o) & ~it) === 0) return give(this.nothing), meet();
        this.asks(it === Seen.Bool ? K.JBoolean : it === Seen.Text ? K.JString : K.JNumber, o);
        const [from, values] = [this.branch(), this.frame.values.slice()];
        this.follow(from, 0);
        give(this.nothing);
        this.frame.values.set(values);
        this.forgetExit();
        this.follow(from, 1);
        this.narrow(o, ~it);
      }
      if ((likely & (Seen.Object | Seen.Other)) === 0 && cases.length === 0 && !this.has(Why.Kind)) this.leave(Why.Kind);
      else give(this.getBy(o, c, cases, isOpen));
      meet();
    });
  }

  /** It has a shape of its own, which does not tell. */
  private goesWithout(o: JS, key: Key): boolean {
    if (!(o instanceof E.PlainObject) || !o.ownShape.isDict || typeof key !== "string" || E.isUnsteady(key) || E.isVirtualKey(key) || E.isNumericKey(key)) return false;
    if (this.isShielded || o.ownShape.proto !== realm.objectProto || E.holderOf(o, key) !== null || !E.isCacheable(o, key) || (o.flags & O.Guarded) !== 0) return false;
    this.keepsProto(o);
    E.consult(o, null, key);
    this.rely(key, o);
    return true;
  }

  /** What takes no test of the shape, or 0. */
  getSimply(o: i32, c: Cache): i32 {
    const held = g.isConstant(o) || g.rep[o] !== Rep.Value || g.op[o] === N.Unborn || this.has(Why.Shape) || this.shapesOf(o) !== null ? undefined : this.frame.heldAt(this.pc);
    const steady = held !== undefined && this.it.code.notes!.isWary ? EMPTY : this.steady(held ?? (g.isConstant(o) && !this.haveTheirShape.has(o) ? g.constantIn(o) : undefined), c.key);
    if (steady !== EMPTY && held !== undefined) this.demandThis(o, held, Why.Shape);
    if (steady === EMPTY && g.isConstant(o) && this.goesWithout(g.constantIn(o), c.key)) return this.nothing;
    return steady !== EMPTY ? this.constant(steady) : this.ofPrimitive(o, c);
  }

  /** The slots in which to look for it, whatever the shape. */
  private usualSlots(o: i32, c: Cache, cases: Case[], isOpen: boolean): int[] {
    if ((cases.length > 0 && !isOpen) || this.mayBeFitted(o, c) || this.shapesOf(o) !== null || this.has(Why.Kind) || !this.mayBe(o, Type.Loose)) return [];
    if (cases.some(it => it.how !== How.Own) || E.labelOf(c.key) === E.NO_LABEL || this.isShielded) return [];
    E.noteSlots(c);
    return [c.usual - 1, c.second - 1].filter(slot => slot >= 0);
  }

  /** The slot differs a lot. */
  private isAnywhere(o: i32, c: Cache, slots: int[]): boolean {
    const [label, met] = [E.labelOf(c.key), [...c.links.map(it => it.own), ...this.shapesMet(o)].map(it => it.find(c.key))];
    if (slots.length < 2 || !(this.has(Why.Label) || strayed.has(c.key)) || this.has(Why.Overflow) || met.some(it => it > 15)) return false;
    if (slots.some(it => this.recall(K.HasLabel, o, label * 32 + it, this.epochs[Heap.Shapes]) !== 0)) return false;
    return new Set<int>(met.filter(it => it >= 0)).size > 2;
  }

  private byLabel(op: K, rep: Rep, o: i32, key: Key, value: i32): i32 {
    const isLoose = this.as(this.escaped(o), Type.Loose, K.AsLoose);
    const n = this.guarded(value === 0 ? this.try(op, Why.Overflow, rep, 0, o) : this.try(op, Why.Overflow, rep, o, value), isLoose);
    [g.unit[8 * n + 5], g.unit[8 * n + 6], g.unit[8 * n + 7]] = [this.sewKey(key), E.labelOf(key), E.labelOf(key)];
    return n;
  }

  private getByLabel(o: i32, key: Key): i32 {
    const [name, heap, seen] = [this.sewKey(key), fieldOf(key), g.sample[o]];
    const known = this.recall(K.GetData, o, name, this.epochs[heap]);
    if (known !== 0) return this.found(known);
    const n = this.byLabel(K.GetByLabel, Rep.Value, o, key, 0);
    g.heap[n] = heap + 2;
    this.note(K.GetData, o, name, this.epochs[heap], n);
    return seen instanceof Loose ? this.seen(n, E.findData(seen, key as E.Name)) : n;
  }

  private setByLabel(o: i32, key: Key, value: i32): void {
    const isInt = g.rep[value] === Rep.Int;
    this.byLabel(isInt ? K.SetIntByLabel : K.SetByLabel, Rep.None, o, key, isInt ? value : this.escaped(value));
    this.change(writtenField(key));
  }

  /** False if it takes more */
  private putAmongMany(o: i32, c: Cache, value: i32, how: int): boolean {
    const seemsSo = (this.likely(o, 1) & ~Seen.Plain) === 0 && !c.links.some(it => it.own.isSpecial || it.other.isSpecial);
    const isPlain = fits(this.typeHere(o), Type.Plain) || (seemsSo && !this.has(Why.Kind) && this.mayBe(o, Type.Plain));
    if (!c.isFull || typeof c.key !== "string" || E.isNumericKey(c.key) || !isPlain || this.isShielded || c.links.some(it => it.known !== NO_SHAPE && it.other === NO_SHAPE)) return false;
    const [adds, v] = [c.links.some(it => it.other !== NO_SHAPE), this.escaped(value)];
    if (how === Adding.Defines && !adds && g.op[o] !== K.CloneAny) return false;
    this.as(this.escaped(o), Type.Plain, K.AsPlain);
    c.hash = E.hashOfName(c.key) & 0xffff;
    const next = adds ? this.add(K.UsualNext, Rep.Part, 0, o) : 0;
    if (adds) [g.unit[8 * next + 5], g.unit[8 * next + 6]] = [this.sewKey(c.key), c.hash];
    if (adds) this.add(K.PutNext, Rep.None, o, v, next);
    const n = this.withCache(this.far(adds ? K.AddAmongMany : K.StoreAmongMany, Rep.None, o, v, next), c);
    if (!adds) g.unit[8 * n + 3] = c.hash;
    g.unit[8 * n + 4] = how;
    return true;
  }

  private eachSlot(o: i32, key: Key, slots: int[], visit: (it: Case, guard: i32) => void, meet: () => void, otherwise: () => void, strays = strayed.has(key)): void {
    const [label, isLoose, isOpen] = [E.labelOf(key), this.as(o, Type.Loose, K.AsLoose), this.has(Why.Label) || strays];
    const shown = (slot: int): i32 => this.recall(K.HasLabel, o, label * 32 + slot, this.epochs[Heap.Shapes]);
    const known = slots.find(slot => shown(slot) !== 0);
    const [values, epochs, pc] = [this.frame.values.slice(), this.epochs.slice(), this.pc];
    this.splits++;
    for (const slot of known === undefined ? slots : [known]) {
      const isLast = known !== undefined || (!isOpen && slot === slots[slots.length - 1]);
      if (!isLast) this.asks(K.JLabel, o);
      const from = isLast ? -1 : this.branch();
      if (known === undefined) {
        const test = isLast ? this.guarded(this.try(K.HasLabel, Why.Label, Rep.None, o), isLoose) : g.last[from];
        [g.unit[8 * test + 5], g.unit[8 * test + 6]] = [slot, label];
        if (isLast) g.heap[test] = Heap.Shapes + 2;
        else this.follow(from, 0);
        this.note(K.HasLabel, o, label * 32 + slot, this.epochs[Heap.Shapes], isLast ? test : this.pin());
      }
      visit(new Case(NO_SHAPE, How.Own, slot, undefined), this.found(shown(slot)));
      this.frame.values.set(values);
      this.epochs.set(epochs);
      this.at(pc);
      if (!isLast) this.follow(from, 1);
    }
    if (known === undefined && isOpen) otherwise();
    this.splits--;
    meet();
  }

  private seemsData(c: Cache): boolean {
    if (this.has(Why.NoData) || typeof c.key === "number" || E.isNumericKey(c.key) || this.isShielded) return false;
    return !c.links.some(it => it.isAccessor);
  }

  private dataOf(o: i32, c: Cache): i32 {
    const [v, key, heap] = [this.value(this.escaped(o)), this.sew(c.key), fieldOf(c.key)];
    const known = this.recall(K.GetData, v, key, this.epochs[heap]);
    if (known !== 0) return this.found(known);
    c.hash = E.hashOfName(c.key as E.Name) & 0xffff;
    const n = this.try(this.mayBeFitted(o, c) ? K.GetField : K.GetData, Why.NoData, Rep.Value, 0, v);
    if (g.op[n] === K.GetField) this.withCache(n, c);
    else [g.unit[8 * n + 5], g.unit[8 * n + 6]] = [key, c.hash];
    g.heap[n] = heap + 2;
    this.note(K.GetData, v, key, this.epochs[heap], n);
    const seen = g.sample[o];
    return seen instanceof E.Fitted ? this.seen(n, E.findData(seen, c.key as E.Name)) : n;
  }

  /** Copies make objects that have no slots. */
  mayBeFitted(o: i32, c: Cache): boolean {
    if (isFit(o) || this.stageHere(o) !== 0) return true;
    return (c.column !== E.NO_COLUMN || E.isStageInUse(c.stage) || g.sample[o] instanceof E.Fitted) && (this.kinds(o) & Seen.OtherObject) !== 0 && !fits(this.typeHere(o), Type.Loose);
  }

  getAnyhow(o: i32, c: Cache): i32 {
    if (this.seemsMethod(o, c)) return this.calleeAmong(o, c, E.Inherits.Method, Why.Callee);
    if (this.seemsData(c)) return this.dataOf(o, c);
    const getter = this.usualAccessor(o, c, false);
    if (getter === null) return this.withCache(this.far(K.GetAny, Rep.Value, 0, this.escaped(o)), c);
    return this.callFound(this.accessorLike(getter, o, c, false), o, [], Outcome.Result, this.unit(1), false);
  }

  private accessorLike(it: Closure, o: i32, c: Cache, isSetter: boolean): i32 {
    return this.seen(this.calleeAmong(o, c, isSetter ? E.Inherits.Setter : E.Inherits.Getter, Why.Kind), it);
  }

  /** All objects so far have inherited a script. */
  private seemsMethod(o: i32, c: Cache): boolean {
    if (this.has(Why.Callee) || !this.seemsData(c) || g.rep[o] !== Rep.Value || !(this.mayBe(o, Type.Loose) || this.mayBeFitted(o, c)) || E.isUnsteady(c.key)) return false;
    const all = c.links, known = all.filter(it => it.known !== NO_SHAPE);
    return known.length > 0 && known.every(it => it.value instanceof Closure) && all.every(it => it.own === NO_SHAPE && it.other === NO_SHAPE);
  }

  private calleeAmong(o: i32, c: Cache, what: E.Inherits, why: Why): i32 {
    const isAny = this.mayBeFitted(o, c);
    if (!isAny) this.as(this.escaped(o), Type.Loose, K.AsLoose, why);
    const n = this.try(isAny ? K.CalleeOfAny : K.CalleeAmong, why, Rep.Value, 0, isAny ? this.value(this.escaped(o)) : o), mask = E.maskFor(what);
    [g.unit[8 * n + 5], g.unit[8 * n + 6], g.unit[8 * n + 7]] = [this.sew(c.key), (E.hashOfName(c.key as E.Name) & mask) + what, mask];
    g.can[n] = Seen.Closure;
    this.change(Heap.Shapes);
    return n;
  }

  /** One of them, if all objects so far have inherited one. */
  private usualAccessor(o: i32, c: Cache, isSetter: boolean): Closure | null {
    if (this.has(Why.Kind) || typeof c.key === "number" || this.isShielded || g.rep[o] !== Rep.Value || !this.mayBe(o, Type.Loose) || this.mayBeFitted(o, c)) return null;
    if (E.isUnsteady(c.key)) return null;
    const gets = (it: Cache): boolean => it.isAccessor && !it.isOwnAccessor && it.other !== NO_SHAPE && it.known === NO_SHAPE;
    if (!c.links.every(it => it.own === NO_SHAPE && (isSetter ? it.known !== NO_SHAPE && it.other === NO_SHAPE : gets(it)))) return null;
    const part = E.partOfAccessor(c.holder.slots[c.otherSlot], isSetter);
    return part instanceof Closure ? part : null;
  }

  getBy(o: i32, c: Cache, cases: Case[], isOpen: boolean, holder: i32 = o): i32 {
    if (cases.length === 1 && !isOpen) {
      if (cases[0].mark !== 0) return this.read(o, c.key, cases[0], this.isHeir(holder, cases[0]), holder);
      this.relyFor(cases[0], c.key);
      return this.read(o, c.key, cases[0], cases[0].isStaged ? this.atStage(holder, cases[0]) : this.shownFor(holder, cases[0]), holder);
    }
    const anyhow = (): i32 => this.getAnyhow(o, c);
    const slots = this.usualSlots(holder, c, cases, isOpen);
    if (cases.length + slots.length === 0) return anyhow();
    if (this.isAnywhere(holder, c, slots)) return this.getByLabel(holder, c.key);
    const isClosed = !isOpen && slots.length === 0, callsNothing = isClosed || (this.seemsData(c) && !this.seemsMethod(o, c) && !this.mayBeFitted(o, c));
    const isData = callsNothing && holder === o && cases.every(it => it.how <= How.Inherited && !it.isStaged), name = isData ? this.sewKey(c.key) : 0;
    const known = isData ? this.recall(K.GetData, this.escaped(o), name, this.epochs[fieldOf(c.key)]) : 0;
    if (known !== 0) return this.found(known);
    const n = this.gathered((give, meet) => {
      const one = (it: Case, guard: i32): void => give(this.read(o, c.key, it, guard, holder));
      if (slots.length > 0) this.eachSlot(holder, c.key, slots, one, meet, () => give(anyhow()));
      else this.eachCase(holder, c.key, cases, one, meet, isOpen ? () => give(anyhow()) : null);
    });
    if (isData && n !== 0) this.note(K.GetData, o, name, this.epochs[fieldOf(c.key)], n);
    return n;
  }

  private gathered(split: (give: (n: i32) => void, meet: () => void) => void): i32 {
    let [ways, result] = [0, 0];
    const give = (n: i32): void => {
      if (n === 0) return;
      this.set(1, n);
      this.settle();
      ways = this.give(n, ways);
    };
    split(give, () => void (result = this.take(ways)));
    return result;
  }

  tellBy(o: i32, key: Key, shapes: Shape[], answers: boolean[]): i32 {
    const cases = grouped(shapes.map((it, i) => new Case(it, How.Constant, 0, answers[i])));
    return this.gathered((give, meet) => this.eachCase(o, key, cases, it => give(this.constant(it.what)), meet));
  }

  /** `o[key]`, or 0. */
  /** Of the first objects in the array from which it has been read */
  shapesBeside(o: i32): Shape[] {
    const list = g.op[o] === K.GetAt ? g.sample[g.input[4 * o + 1]] : undefined;
    const all = list instanceof E.JSArray ? list.elems.slice(0, 8) : [];
    return all.every(it => it instanceof E.PlainObject) ? all.map(it => (it as Loose).ownShape) : [];
  }

  getKnown(o: i32, key: Key, mayCall = false): i32 {
    const seen = g.sample[o], goesByCaller = typeof key === "string" || g.isConstant(o) || seen instanceof E.JSArray || seen instanceof E.Collection;
    const isWorthATry = this.frame.notes.timesAt(this.pc) === 0 || (goesByCaller && this.mayBeOtherHere);
    const isSecondTry = !isWorthATry && this.frame.notes.timesAt(this.pc) === 1 && this.has(Why.Shape) && !this.has(Why.Kind) && this.mayBe(o, Type.Loose);
    const met = isSecondTry && this.shapesOf(o) === null ? this.shapesMet(o) : [];
    const likely = seen instanceof Loose && isWorthATry ? [...new Set<Shape>([shapeLike(seen), ...this.shapesBeside(o)])] : met;
    const shapes = this.shapesOf(o) ?? (likely.length < MOST_SHAPES ? likely : []);
    if (seen instanceof Loose && isWorthATry) this.frame.notes.noteExpected(this.pc, shapeLike(seen));
    const cases = shapes.map(it => this.lookUp(it, key, true, seen instanceof Loose && seen.ownShape === it && E.isCacheable(seen, key)));
    if (cases.length === 0 || cases.some(it => it === null || it.how >= (mayCall ? How.OwnAccessor : How.Accessor))) return 0;
    return this.getBy(o, new Cache(key), grouped(cases.map(it => it!)), false);
  }

  /** It gives up unless that is data or nothing. */
  dataNamed(o: i32, key: Key): i32 {
    return (this.shapesOf(o) === null ? 0 : this.getKnown(o, key)) || this.dataOf(o, new Cache(key));
  }

  /** The object of a `with` that has the name, as its shape tells. Else 0. */
  holderInScope(name: Atom): i32 {
    let s = g.sample[this.frame.scope];
    for (let hops = 0; s instanceof Scope && !s.info.names.includes(name) && !this.has(Why.Shape); hops++, s = s.parent) {
      if (s.info.kind === E.ScopeKind.Block) continue;
      if (s.info.kind !== E.ScopeKind.With) break;
      const o = this.getVariable(hops, 0), shape = this.soleShape(o);
      if (shape === null || (shape.find(name) < 0 && E.holderOf(shape.proto, name) === null)) break;
      const [found, hidden] = [this.lookUp(shape, name, true), this.lookUp(shape, E.symUnscopables, true)];
      if (found === null || hidden === null || hidden.how !== How.Constant || hidden.what !== undefined) break;
      this.as(o, Type.Plain, K.AsPlain, Why.Shape);
      this.shaped(o, shape);
      this.relyFor(found, name);
      this.relyFor(hidden, E.symUnscopables);
      return o;
    }
    return 0;
  }

  /** As far as is known here */
  hasForSure(o: i32, key: Key): boolean {
    const shape = g.type[o] === Type.Scope ? null : this.shapeOf(o);
    return shape !== null && !shape.isSpecial && !shape.isDict && (shape.find(key) >= 0 || E.holderOf(shape.proto, key) !== null);
  }

  /** Where no cache tells */
  shapesMet(o: i32): Shape[] {
    const [seen, notes] = [g.sample[o], this.frame.notes];
    if (seen instanceof Loose && (seen.flags & O.Exotic) === 0) notes.noteExpected(this.pc, shapeLike(seen));
    const all = [...(notes.expected.get(this.pc)?.left ?? []), ...(notes.shapes.get(this.pc)?.left ?? [])].map(it => it.shape);
    return all.filter((it, i) => !it.isDict && all.indexOf(it) === i);
  }

  /** The function that all have had under that name, or 0 */
  usualMethod(o: i32, key: Key): i32 {
    if (this.has(Why.Callee) || this.has(Why.NoData) || g.rep[o] !== Rep.Value) return 0;
    const cases = this.shapesMet(o).map(it => this.lookUp(it, key, true)), f = cases.at(0)?.what;
    if (!(f instanceof Closure) || cases.some(it => it?.how !== How.Constant || it.what !== f)) return 0;
    return this.demandThis(this.dataOf(o, new Cache(key)), f, Why.Callee);
  }

  /** Of an object that is not there yet. 0 if it would take a test. */
  partNamed(o: i32, key: Key): i32 {
    const shape = g.op[o] === N.Unborn ? this.shapeOf(o) : null, how = shape === null ? undefined : this.lookUp(shape, key, true)?.how;
    return how === How.Own || how === How.Constant ? this.getKnown(o, key) : 0;
  }

  /** The shape of a constant that has one of its own, with a summary */
  private ownDict(o: i32): Shape | null {
    const seen = g.isConstant(o) ? g.sample[o] : null;
    if (!(seen instanceof E.PlainObject) || !seen.ownShape.isDict || seen.ownShape.count > 32 || this.frame.notes.timesAt(this.pc) > 1) return null;
    return this.shapesOf(o)?.includes(seen.ownShape) !== false && E.summaryAhead(seen) !== null ? seen.ownShape : null;
  }

  /** It has the properties that the shape has now, and no more. */
  listedBy(o: i32, shape: Shape): i32 {
    const guard = this.shaped(o, shape);
    if (shape.isDict) this.guarded(this.demand(K.HasSoMany, Why.Shape, o, shape.count, Heap.Shapes), guard);
    return guard;
  }

  /** The one that it has or seems to have, if that is of the kind that has a summary */
  soleShape(o: i32): Shape | null {
    const seen = g.sample[o], own = this.ownDict(o);
    if (own !== null) return own;
    const shapes = this.shapesOf(o) ?? (seen instanceof E.Roomy && !this.has(Why.Shape) ? [seen.ownShape] : []), shape = shapes.at(0);
    if (shape === undefined || shapes.length > 1 || g.rep[o] !== Rep.Value) return null;
    return shape.isDict || shape.isSpecial || shape.hasIndices || shape.isGrowing || this.isBuiltOn(shape) ? null : shape;
  }

  /** `{ ...from }` without those names. False if too little is known. */
  copyProperties(o: i32, from: i32, omitted: i32[]): boolean {
    if ((this.kinds(from) & ~(Seen.Nullish | Seen.Bool | Seen.Number)) === 0) return true;
    const [seen, noted] = [g.sample[from], this.frame.notes.shapes.get(this.pc)?.left.at(0)];
    const own = this.ownDict(from), shape = own ?? this.shapeOf(from) ?? (noted !== undefined ? noted.shape : seen instanceof E.PlainObject ? seen.ownShape : null);
    const names = omitted.map<JS>(n => (g.isConstant(n) ? g.constantIn(n) : undefined));
    if (g.op[o] !== N.Unborn || !this.isPrivate(o) || o === from || !this.mayBe(from, Type.Plain) || this.frame.notes.timesAt(this.pc) > 1 || E.areStillFitted()) return false;
    if (shape === null || (shape.isDict && own === null) || shape.isSpecial || shape.hasIndices || shape.summary?.isData !== true || names.some(it => typeof it !== "string")) return false;
    const [steps, keys] = [[this.shapeOf(o)!], shape.table.keys.slice(0, shape.count).map<Key>(key => (key === EMPTY ? 0 : (key as Key)))];
    const slots = shape.summary!.slots.filter(slot => !names.includes(E.keyToValue(keys[slot])));
    if (steps[0].count + slots.length > ROOMS[ROOMS.length - 1]) return false;
    for (const slot of slots) {
      const [last, at] = [steps[steps.length - 1], steps[steps.length - 1].find(keys[slot])];
      if (at >= 0 && last.flagsAt(at) !== P.All) return false;
      steps.push(at >= 0 ? last : last.with(keys[slot], P.All));
    }
    const guard = this.listedBy(from, shape);
    for (const [i, value] of slots.map(slot => this.getSlot(from, keys[slot], slot, guard)).entries()) {
      const key = keys[slots[i]];
      if (steps[i] === steps[i + 1]) this.setSlot(o, key, steps[i].find(key), value, 0);
      else this.addSlot(o, key, new Case(steps[i], How.Adds, steps[i].count, steps[i + 1]), value, 0);
    }
    return true;
  }

  /** `{ ...from`, whatever that is */
  becomesClone(o: i32, from: i32): boolean {
    const birth = this.births.get(o);
    if (g.op[o] !== N.Unborn || !this.isPrivate(o) || o === from || this.shapeOf(o) !== realm.objectShape || E.areStillFitted()) return false;
    const n = this.far(K.CloneAny, Rep.Value, 0, this.escaped(from));
    [g.unit[8 * n + 3], g.unit[8 * n + 5]] = [g.unit[8 * o + 6], Math.max(birth!.room - 4, 0)];
    g.can[n] = Seen.Plain;
    this.set(1, n);
    return true;
  }

  /** What gives an object of that shape a property like those of literals, if some has got it before. */
  private definitionIn(shape: Shape, key: Key): Case | null {
    const slot = shape.find(key);
    if (slot >= 0) return shape.flagsAt(slot) === P.All ? new Case(shape, How.Own, slot, undefined) : null;
    const after = shape.followedBy(key, P.All);
    return after === null || after.isGrowing ? null : new Case(shape, How.Adds, shape.count, after);
  }

  /** In a literal that is not made. False if it has done nothing. */
  definesIndex(o: i32, key: i32, value: i32): boolean {
    if (g.op[o] !== N.Unborn || g.unit[8 * o] !== K.New2 || g.unit[8 * o + 6] >= E.Born.Fits || !this.isPrivate(o)) return false;
    const [shape, i] = [this.shapeOf(o), g.isConstant(key) && g.rep[key] === Rep.Int ? g.low[key] | 0 : -1];
    if (shape === null || i < 0 || shape.isDict || shape.isGrowing || shape.stage !== 0) return false;
    if (shape.count >= 127 || shape.find(i) >= 0) return false;
    this.addSlot(o, i, new Case(shape, How.Adds, shape.count, shape.with(i, P.All)), value, 0);
    return true;
  }

  private definitionOf(o: i32, c: Cache): Case[] {
    const toBe = g.op[o] === N.Unborn ? this.shapeOf(o) : null;
    const known = toBe === null || toBe === c.other || toBe.isDict ? null : this.definitionIn(toBe, c.key);
    this.isOpen = false;
    if (known?.how === How.Own) return [known];
    if (this.mayBeFitted(o, c)) return [];
    if (g.op[o] !== N.Unborn && (c.more !== null || this.has(Why.Shape))) return this.definitionsMet(o, c);
    if (this.has(Why.Shape)) return [];
    if (known !== null && (c.own !== NO_SHAPE || c.other !== NO_SHAPE)) return [known];
    const own = c.own === NO_SHAPE ? [] : [new Case(c.own, How.Own, c.slot, undefined)];
    if (c.other !== NO_SHAPE) return [new Case(c.other, How.Adds, c.otherSlot, c.after), ...own];
    if (own.length > 0) return own;
    const shape = g.op[o] === N.Unborn && !c.isUsed ? this.shapeOf(o) : null;
    const isUsual = shape !== null && shape.proto === realm.objectProto && !shape.isDict && shape.count < 8 && typeof c.key === "string" && !E.isNumericKey(c.key) && shape.find(c.key) < 0;
    const after = isUsual ? shape!.followedBy(c.key, P.All) : null;
    return after === null ? [] : [new Case(shape!, How.Adds, shape!.count, after)];
  }

  private definitionsMet(o: i32, c: Cache): Case[] {
    const [known, notes] = [this.shapesOf(o), this.frame.notes];
    const remembered = c.links.flatMap(it => [it.other, it.own]).filter(it => it !== NO_SHAPE);
    const isUsual = (it: Shape): boolean => remembered.includes(it) || (remembered.length > 0 && !it.isSpecial && it !== E.proxyShape && !this.isBuiltOn(it));
    const shapes = known ?? [...remembered, ...(notes.shapes.get(this.pc)?.left.map(it => it.shape) ?? [])];
    const cases = shapes.map(it => (it.isDict || it.isGrowing || !isUsual(it) ? null : this.definitionIn(it, c.key)));
    this.isOpen = known === null && (c.isFull || this.has(Why.Shape) || cases.includes(null));
    if (known !== null ? cases.includes(null) : this.has(Why.Kind)) return [];
    return grouped(cases.filter(it => it !== null).map(it => it!)).slice(0, MOST_SHAPES);
  }

  /** `own`: for what is left to the time when it runs. */
  setProperty(o: i32, c: Cache, value: i32, strict: u16, defines: boolean, own: Cache = c): void {
    this.fitIfShared(o);
    const isKnown = !defines && this.isKnownToOwn(o, c) && this.mayBe(o, Type.Loose);
    if (isKnown) return this.setSlot(o, c.key, c.slot, value, this.shown), this.settle();
    if (g.op[o] === K.CloneAny && !defines) g.unit[8 * o + 5]++;
    const setter = defines ? undefined : this.steadyAccessor(o, c.key, true);
    if (setter instanceof Closure) return void this.callKnown(this.constant(setter), o, [value], Outcome.None, 0);
    const cases = defines ? this.definitionOf(o, c) : this.casesBeside(c, o, false);
    const [isOpen, areStaged, holder] = [this.isOpen, cases.at(0)?.isStaged === true, defines ? o : this.holder];
    if (areStaged && g.rep[value] === Rep.Value) this.escaped(value);
    const anyhow = (): void => {
      if (this.mayBeFitted(o, c) && !this.has(Why.NoData) && (this.stageHere(o) !== 0 || !this.meetsLoose(o, c))) return this.setField(o, own, value, defines);
      if (this.putAmongMany(o, own, value, defines ? Adding.Defines : strict !== 0 ? 1 : 0)) return;
      const usual = defines ? null : this.usualAccessor(o, c, true);
      if (usual !== null) return void this.callFound(this.accessorLike(usual, o, c, true), o, [value], Outcome.None, 0, false);
      const n = this.far(defines ? K.InitAny : own.isCrowded && typeof c.key !== "number" ? K.SetMany : K.SetAny, Rep.None, this.escaped(o), this.escaped(value));
      g.unit[8 * this.withCache(n, own) + 3] = strict;
    };
    const slots = defines ? [] : this.usualSlots(holder, own, cases, isOpen);
    if (cases.length + slots.length === 0 || !(areStaged || this.mayBe(holder, Type.Loose))) return anyhow();
    if (this.isAnywhere(holder, own, slots)) return this.setByLabel(holder, c.key, value);
    let ways = 0;
    const give = (): void => {
      this.settle();
      if ((cases.length > 1 || isOpen || slots.length > 0) && this.block >= 0) ways = this.give(this.nothing, ways);
    };
    const one = (it: Case, guard: i32): void => {
      if (it.entry !== 0 && this.putField(holder, c.key, it, value)) return give();
      if (it.isStaged && it.how === How.Adds && this.toNextStage(holder, c.key, it.shape, it.what as Shape, value)) return give();
      if (it.isStaged && it.how !== How.Accessor) this.setFitted(o, own, value, strict);
      else if (it.how === How.Own) this.setSlot(holder, c.key, it.slot, value, guard);
      else if (it.how === How.Adds) this.addSlot(o, c.key, it, value, guard);
      else if (it.how === How.OwnAccessor && E.hasFacet(it.shape, it.slot)) this.writeSpot(o, c.key, it.shape, value, guard);
      else if (it.how === How.OwnAccessor) this.callFound(this.partOfOwn(o, c.key, it, guard, true), o, [value], Outcome.None, 0, g.isConstant(o));
      else this.callKnown(this.constant(it.what), o, [value], Outcome.None, 0);
      give();
    };
    const [meet, otherwise] = [(): void => void this.take(ways), (): void => (anyhow(), give())];
    if (slots.length > 0) this.eachSlot(holder, c.key, slots, one, meet, otherwise);
    else this.eachCase(holder, defines ? null : c.key, cases, one, meet, isOpen ? otherwise : null);
  }

  private writeSpot(o: i32, key: Key, shape: Shape, value: i32, guard: i32): void {
    const n = this.try(K.WriteSpot, Why.Kind, Rep.None, this.getSlot(o, shape.table.keys[0] as Key, 0, guard), this.real(value));
    g.unit[8 * n + 5] = this.sew(E.spotIn(shape, key));
    this.change(writtenField(key));
  }

  /** The private name that it is, or has been */
  private nameIn(c: Cache, name: i32): E.JSSymbol | null {
    const it = g.isConstant(name) ? g.constantIn(name) : this.has(Why.Callee) ? null : c.name;
    return it instanceof E.JSSymbol ? it : null;
  }

  private isNamed(name: i32, it: E.JSSymbol): void {
    if (!g.isConstant(name)) this.demand(K.IsThis, Why.Callee, name, this.sew(it));
  }

  /** As `casesOf` */
  private privateCases(o: i32, c: Cache, name: i32, tell: (shape: Shape, slot: int, it: E.JSSymbol) => Case | null): Case[] {
    const [it, known, seen, notes] = [this.nameIn(c, name), this.shapesOf(o), g.sample[o], this.frame.notes];
    if (it === null || !this.mayBe(o, Type.Loose) || this.mayBeFitted(o, c) || this.seemsFitted(o, c) || (known === null && this.has(Why.Kind))) return [];
    const remembered = c.name === it ? c.links.flatMap(link => [link.own, link.other]).filter(shape => shape !== NO_SHAPE) : [];
    const met = [...remembered, ...(notes.shapes.get(this.pc)?.left.map(each => each.shape) ?? [])];
    const isLike = seen instanceof Loose && (g.isConstant(o) || met.length === 0) && notes.timesAt(this.pc) <= 1;
    const caseOf = (shape: Shape | null): Case | null => (shape === null || shape.isGrowing || shape.count > 65535 ? null : tell(shape, shape.find(it), it));
    const shapes = known ?? (isLike ? [(seen as Loose).ownShape] : met.filter((shape, i) => met.indexOf(shape) === i)), cases = shapes.map(caseOf);
    this.isOpen = known === null && !isLike && (c.isFull || notes.timesAt(this.pc) > 1 || cases.length > MOST_SHAPES || cases.includes(null));
    for (const shape of shapes.slice()) {
      if (known === null && !g.isConstant(o) && cases.length < MOST_SHAPES) cases.push(caseOf(shape.growsLate ? shape.successor : shape.parent?.growsLate === true ? shape.parent : null) ?? cases[0]);
    }
    const all = known !== null && cases.includes(null) ? [] : cases.filter(each => each !== null && !(this.isOpen && each.shape.isDict)).map(each => each!);
    if (all.length > 0) this.isNamed(name, it);
    return grouped(all.slice(0, MOST_SHAPES));
  }

  private eachPrivate(o: i32, it: E.JSSymbol, cases: Case[], visit: (it: Case, guard: i32) => void, meet: () => void, otherwise: () => void): void {
    const places = cases.flatMap(each => each.shapes.map(shape => (shape.isDict || each.how === How.Adds ? -1 : shape.find(it))));
    const slots = places.filter((slot, i) => slot >= 0 && slot < 32 && places.indexOf(slot) === i).slice(0, 2);
    const usual = cases.find(each => each.shape.find(it) >= 0);
    if (!this.isOpen || slots.length === 0 || E.labelOf(it) === E.NO_LABEL) return this.eachCase(o, null, cases, visit, meet, this.isOpen ? otherwise : null);
    this.eachSlot(o, it, slots, (own, guard) => visit(usual!.how === How.Own ? own : usual!, guard), meet, otherwise, places.some(slot => !slots.includes(slot)));
  }

  private readPrivate(o: i32, it: E.JSSymbol | null, cases: Case[], anyhow: () => i32, otherwise = anyhow): i32 {
    if (it === null || cases.length === 0) return anyhow();
    const staysSo = g.isConstant(o) && cases[0].how !== How.Own && cases[0].what !== false;
    if (cases.length === 1 && !this.isOpen) return this.read(o, it, cases[0], staysSo ? 0 : this.shapedAs(o, cases[0].shapes));
    return this.gathered((give, meet) => this.eachPrivate(o, it, cases, (each, guard) => give(this.read(o, it, each, guard)), meet, () => give(otherwise())));
  }

  private privateAccessor(shape: Shape, it: E.JSSymbol, isSetter: boolean): Case | null {
    const part = E.partOfAccessor(it.held, isSetter);
    return part instanceof Closure ? new Case(shape, How.Accessor, 0, part) : null;
  }

  private privateField(o: i32, c: Cache, name: i32, wanted: int): Case | null {
    if (!this.seemsFitted(o, c) || this.nameIn(c, name) !== c.name) return null;
    const seen = g.sample[o], stage = this.stageHere(o) || (seen instanceof E.Fitted && !this.has(Why.Shape) ? stageOf(seen) : c.stage);
    const shape = E.shapeAtStage(stage), slot = c.name === null ? -1 : (shape?.find(c.name!) ?? -1);
    if (slot < 0 || shape!.stage !== stage || (shape!.flagsAt(slot) & (P.Accessor | wanted)) !== wanted || this.frame.notes.timesAt(this.pc) > 2) return null;
    const it = new Case(shape!, How.Own, slot, undefined);
    [it.isStaged, it.entry] = [true, entryInOrder(stage >>> 0, slot >>> 0)];
    if (it.entry !== 0) this.isNamed(name, c.name!);
    return it.entry !== 0 ? it : null;
  }

  getPrivate(o: i32, c: Cache, name: i32): i32 {
    const field = this.privateField(o, c, name, 0);
    if (field !== null) return this.getField(o, c.name!, field, 0);
    const cases = this.privateCases(o, c, name, (shape, slot, it) => {
      if (slot < 0) return null;
      if ((shape.flagsAt(slot) & P.Accessor) !== 0) return this.privateAccessor(shape, it, false);
      return it.held !== undefined ? new Case(shape, How.Constant, 0, it.held) : new Case(shape, How.Own, slot, undefined);
    });
    return this.readPrivate(o, this.nameIn(c, name), cases, () => this.withCache(this.far(K.GetPrivate, Rep.Value, 0, this.escaped(o), this.value(name)), c));
  }

  hasPrivate(o: i32, c: Cache, name: i32, otherwise: () => i32): i32 {
    const cases = this.privateCases(o, c, name, (shape, slot) => (slot < 0 && shape.isDict ? null : new Case(shape, How.Constant, 0, slot >= 0)));
    const it = this.nameIn(c, name);
    return this.readPrivate(o, it, cases, otherwise, () => this.range(this.compute(K.HasPrivate, Rep.Bool, o, 0, Heap.Shapes, Why.Kind, this.sew(it)), 0, 1));
  }

  private storeOfPrivate(shape: Shape, slot: int, it: E.JSSymbol, kind: int): Case | null {
    const after = kind < 0 || shape.isDict || (kind !== 0 && kind !== 3 && it.held === undefined) ? null : shape.followedBy(it, E.flagsOfPrivate(kind));
    if (kind >= 0) return after === null ? null : new Case(shape, How.Adds, shape.count, after);
    const flags = slot < 0 ? 0 : shape.flagsAt(slot);
    if ((flags & P.Accessor) !== 0) return this.privateAccessor(shape, it, true);
    if ((flags & P.Writable) === 0) return null;
    shape.permit(slot);
    return new Case(shape, How.Own, slot, undefined);
  }

  setPrivate(o: i32, c: Cache, value: i32, name: i32, kind: int): void {
    this.fitIfShared(o);
    const field = kind < 0 ? this.privateField(o, c, name, P.Writable) : null;
    if (field !== null && g.rep[value] === Rep.Value) this.escaped(value);
    if (field !== null && this.putField(o, c.name!, field, value)) return;
    const it = this.nameIn(c, name);
    if (kind >= 4 && it !== null && E.partOfAccessor(it.held, kind === 6) !== undefined) return this.isNamed(name, it);
    const cases = kind >= 4 ? [] : this.privateCases(o, c, name, (shape, slot, it) => this.storeOfPrivate(shape, slot, it, kind));
    const anyhow = (): void => {
      const n = this.far(kind < 0 ? K.SetPrivate : K.AddPrivate, Rep.None, this.escaped(o), this.escaped(value), this.value(name));
      g.unit[8 * this.withCache(n, c) + 4] = kind;
    };
    if (it === null || cases.length === 0) return anyhow();
    const splits = cases.length > 1 || this.isOpen;
    let ways = 0;
    const give = (): void => {
      this.settle();
      if (splits && this.block >= 0) ways = this.give(this.nothing, ways);
    };
    const one = (each: Case, guard: i32): void => {
      if (each.how === How.Own) this.setSlot(o, it, each.slot, value, guard);
      else if (each.how === How.Adds) this.addSlot(o, it, each, kind === 1 || kind === 2 ? this.constant(it.held) : value, guard);
      else this.callKnown(this.constant(each.what), o, [value], Outcome.None, 0);
      give();
    };
    this.eachPrivate(o, it, cases, one, () => void this.take(ways), () => (anyhow(), give()));
  }

  /** The shape of what `new` makes, or null. */
  instanceShape(f: Closure): Shape | null {
    const shape = f.instanceShape();
    return shape === f.usualShape() && this.steady(f, "prototype") === shape.proto ? shape : null;
  }

  /** How many stages `asksAlong` means */
  along = 0;

  /** `k`: the operand that `v` is, which is the first of a jump */
  isInstance(v: i32, c: i32, k: int): boolean {
    const root = this.has(E.areSomeFitted ? Why.NoData : Why.Shape) ? null : this.rootFor(c);
    if (root === null) return false;
    const known = this.shapeOf(v) ?? E.shapeAtStage(this.stageHere(v));
    if (known !== null || (this.kinds(v) & Seen.Object) === 0) {
      let at = known?.proto ?? null;
      while (at !== null && at !== root.proto && (at.flags & O.Exotic) === 0) at = at.shape.proto;
      if (at !== null && at !== root.proto) return false;
      if (known?.proto != null) this.rely(E.symHasInstance, known.proto);
      this.knows(at !== null);
      return true;
    }
    const [its, likely] = [E.lineageOf(root.proto!), this.likely(v, k)];
    const whatever = (): i32 => this.range(this.compute(K.InheritsAny, Rep.Bool, this.value(v), 0, Heap.Shapes, Why.NoData, this.sew(root)), 0, 1);
    const any = (): boolean => (this.asks(K.JNotNought, whatever()), true);
    if (g.op[g.last[g.from[this.block].at(0) ?? 0]] === K.JAlong) return any();
    if (this.asksAlong(v, c)) {
      const from = this.branchAlong();
      this.follow(from, 0);
      const yes = this.give(this.constant(true), 0);
      this.follow(from, 1);
      this.asks(K.JNotNought, this.take(this.give(whatever(), yes)));
      return true;
    }
    const isMixed = (likely & ~Seen.Object) !== 0 || this.has(Why.Kind);
    if (k === 1 && its.isValid && likely !== 0 && (!isMixed || this.isInChain(v)) && !g.isConstant(v) && this.mayBe(v, Type.Loose)) {
      const isLoose = isMixed || (likely & Seen.OtherObject) !== 0 ? 0 : this.as(v, Type.Loose, K.AsLoose);
      const op = isMixed ? K.ShapeOrNone : isLoose === 0 ? K.ShapeOfAny : K.ShapeOf;
      const shape = this.guarded(this.compute(op, Rep.Part, isMixed ? this.value(v) : v, 0, Heap.Shapes), isLoose);
      this.demand(K.HasLineage, isMixed ? Why.Bounds : Why.Kind, shape, 0, Heap.Shapes);
      this.rely(E.symHasInstance, root.proto);
      this.asks(K.JInherits, shape, 0, this.sew(its));
      return true;
    }
    if (E.areSomeFitted && (this.has(Why.Shape) || (likely & Seen.OtherObject) !== 0)) return any();
    return this.asksIfObject(v, () => this.compute(K.Inherits, Rep.Bool, v, 0, Heap.Shapes, Why.Shape, this.sew(root)));
  }

  /** Of a class whose objects are all alike. It goes on with those that show it. Returns from where, or -1. */
  followShown(v: i32, c: i32, k: int): i32 {
    const isOpen = !E.areStillFitted() && g.rep[v] === Rep.Value && g.op[v] !== N.Unborn && this.shapeOf(v) === null && !this.has(Why.Bounds) && !this.has(Why.Shape);
    const root = isOpen && this.mayBe(v, Type.Plain) ? this.rootFor(c) : null, seen = g.sample[v];
    if (root === null || root.rare.hasHeirs) return -1;
    const [isOne, isMixed] = [seen instanceof Loose && seen.ownShape.proto === root.proto, this.has(Why.Kind) || (this.likely(v, k) & ~Seen.Object) !== 0];
    const shape = isOne ? shapeLike(seen as Loose) : isMixed ? root.end : null;
    if (shape === null || shape.count === 0 || shape.isDict || shape.isSpecial || this.isBuiltOn(shape)) return -1;
    this.overlook(Why.Kind);
    const badges = this.badgesFor(v, [shape]);
    if (isMixed || badges.length !== 0) this.reckonWith(Why.Kind);
    if (badges.length === 0) return -1;
    this.asks(K.JShape, this.escaped(v));
    const from = this.branch();
    this.byBadges(g.last[from], badges);
    g.unit[8 * g.last[from] + 4] = AMONG_ANYTHING;
    this.follow(from, 0);
    this.isPlainHere(v);
    this.hasShapes(v, [shape], this.pin());
    if (this.sayWithin([shape], badges)) this.hasShown(v, this.pin());
    return from;
  }

  /** `first`: the test to make again if it gets one */
  award(o: i32, asked: Asked, first: i32): void {
    const n = this.add(K.Award, Rep.None, o);
    [g.unit[8 * n + 5], g.unit[8 * n + 6], g.unit[8 * n + 7]] = [asked, first & 0xffff, first >>> 16];
  }

  /** Of tests for classes */
  private isInChain(v: i32): boolean {
    if (this.has(Why.Bounds)) return false;
    if (this.recall(K.ShapeOrNone, this.value(v), 0, this.epochOf(Heap.Shapes)) !== 0) return true;
    const { code } = this.frame;
    for (let pc = this.after, left = 8; left > 0 && pc < code.ops.length; pc += sizeAt(code, pc), left--) {
      const op = E.opAt(code, pc);
      if ((op === E.Op.JInstanceOf || op === E.Op.JNotInstanceOf) && code.ops[pc + 1] === this.unit(1)) return true;
    }
    return false;
  }

  /** What is kept somewhere tends to stay. */
  usualMaker(c: i32): i32 {
    const [seen, op] = [g.sample[c], g.op[c]], isKept = op === K.GetVar || op === K.GetSlot || op === K.GetWithin || op === K.GetKept || (op === K.GetAt && g.isConstant(g.input[4 * c + 2]));
    return isKept && seen instanceof Closure && !E.isMadeAnew(seen) && !this.has(Why.Callee) ? this.demandThis(c, seen, Why.Callee) : c;
  }

  /** Of a function that has made objects */
  isInstanceOfAny(v: i32, c: i32, k: int): boolean {
    if (g.isConstant(c) || g.rep[c] !== Rep.Value || g.rep[v] !== Rep.Value || this.has(Why.NoData)) return false;
    const isAny = E.areSomeFitted && (this.has(Why.Shape) || (this.likely(v, k) & Seen.OtherObject) !== 0);
    if (this.likely(c, k + 1) !== Seen.Closure || !this.mayBe(c, Type.Closure) || (!isAny && (this.has(Why.Shape) || !this.mayBe(v, Type.Loose)))) return false;
    this.as(this.escaped(c), Type.Closure, K.AsClosure, Why.NoData);
    const root = this.try(K.RootOf, Why.NoData, Rep.Part, 0, c);
    if (isAny) return this.asks(K.JNotNought, this.range(this.try(K.AnyInheritsFrom, Why.NoData, Rep.Bool, 0, this.value(this.escaped(v)), root), 0, 1)), true;
    return this.asksIfObject(this.escaped(v), () => this.try(K.InheritsFrom, Why.NoData, Rep.Bool, 0, v, root));
  }

  private asksIfObject(v: i32, test: () => i32): boolean {
    const inherits = (): i32 => {
      const isLoose = this.as(v, Type.Loose, K.AsLoose, Why.Shape);
      return this.range(this.guarded(test(), isLoose), 0, 1);
    };
    if ((this.kinds(v) & ~Seen.Object) === 0) this.asks(K.JNotNought, inherits());
    else {
      this.asks(K.JObject, v);
      const from = this.branch();
      this.follow(from, 0);
      const yes = this.give(inherits(), 0);
      this.follow(from, 1);
      this.asks(K.JNotNought, this.take(this.give(this.constant(false), yes)));
    }
    return true;
  }

  abstract madeToFit(o: i32, shape: Shape, slot: int, value: i32): i32;
  abstract fit(n: i32, it: Birth): void;
  abstract fitIfShared(o: i32): void;
  abstract hasGotTo(o: i32, shape: Shape, guard: i32): void;
  abstract stageHere(o: i32): int;
  abstract casesByStage(c: Cache, o: i32, reads: boolean): Case[];
  abstract casesBeside(c: Cache, o: i32, reads: boolean): Case[];
  /** What these are about: the object, or what has the properties that are beside its fields. Nobody else is to get that. */
  holder: i32 = 0;
  abstract atStage(o: i32, it: Case): i32;
  abstract isAtOneOf(v: i32, it: Case, guard: i32, n: i32): void;
  abstract staysAt(v: i32, it: Case): int;
  abstract getField(o: i32, key: Key, it: Case, guard: i32): i32;
  abstract putField(o: i32, key: Key, it: Case, value: i32): boolean;
  abstract meetsLoose(o: i32, c: Cache): boolean;
  abstract setFitted(o: i32, c: Cache, value: i32, strict: u16): void;
  abstract toNextStage(o: i32, key: Key, from: Shape, to: Shape, value: i32): boolean;
  abstract setField(o: i32, c: Cache, value: i32, defines: boolean): void;
  abstract seemsFitted(o: i32, c: Cache): boolean;
  abstract rootFor(c: i32): Shape | null;
  abstract asksAlong(v: i32, c: i32): boolean;
  abstract branchAlong(): i32;
}
