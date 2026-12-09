"use dough";
// Which stencils stand for an instruction.
import { EMPTY, fixed, getenv, heldAsInt32, isInside, isInt32, yarn } from "dough";
import { APART, Cache, Closure, Code, Elem, firstRealm, isPacked, isTiered, JSArray, JSObject, keepSample, NativeFunction, NO_CACHE, NO_COLUMN, NO_SHAPE } from "./index.ts";
import { lasting, Steady, unsettle } from "./index.ts";
import { Body, documentAll, Import, isMadeAnew, JSSymbol, keepKey, labelOf, Loose, NO_LABEL, noteSlots, Op, Order, P, realm, realms, Scope, ScopeInfo, ScopeKind, settle, Shape, steadyCache, Text, TypedArray, valueOf } from "./index.ts";
import { expectsPlait, isFrozenArray, MatchArray, noteFrozen, stack } from "./index.ts";
import { arrayIndexOf, elementsOf, mayGetSeries, PlainObject, seriesOf } from "./index.ts";
import { hasResult } from "./weave-plan.ts";
import type { JS, Key } from "./index.ts";

/** How much a stencil does of what is not usual. */
export const enum Cut {
  Nothing,
  WhatNeedsNoCall,
  All,
}

/** What an instruction has met. From one on: what each has to tell apart. */
const enum Met {
  Nothing,
  /** Text is to come. As all is ready for it, no miss tells otherwise. */
  Supposed = 253,
  Usual,
  Many,
}

const MOST_TIMES = 6;
/** An array has been given an element for which it had no place. */
const BEYOND = 2;
const FOR_A_MISS = Number(getenv("DOUGH_WEAVE_FOR_A_MISS") ?? 8);
const OFTEN = 4;
export const LAST_LEVEL = 2;

/** What is known of a function since it has first been woven. */
export class Lessons {
  // By position.
  private misses: Gc<Uint8Array>;
  levels: Gc<Uint8Array>;
  met: Gc<Uint8Array>;
  text: Text;
  times = 0;
  /** A loop has been reached there, whatever the caches on the way say. */
  passed: u32 = 0;
  private patience = 0;
  private size = 0;
  /** Since it has last been woven. */
  private missed = 0;
  private isUnfinished = false;
  expectsNews = false;
  /** When it was first woven */
  wasFirstCall = false;
  uses = 0;
  /** Of its cloth among all */
  number: u32 = 0;
  order: Order | null = null;
  /** When it has last been seen running */
  seenAt: u32 = 0;
  /** Of the last cloth */
  worn: Lists | null = null;
  /** The cloth is not to be worn again. */
  isUrgent = false;
  readonly steady = new Map<u32, Steady>();
  /** What woven code refers to. */
  readonly shapes: Fixed<Shape>[] = [];
  readonly caches: Fixed<Cache>[] = [];
  readonly objects: Fixed<Loose>[] = [];
  readonly scopes: Fixed<Scope>[] = [];

  constructor(code: Code) {
    this.text = new Text(code);
    this.misses = new Uint8Array(code.ops.length);
    this.levels = new Uint8Array(code.ops.length);
    this.met = new Uint8Array(code.ops.length);
  }

  /** What functions have learned holds where they are put in place of a call. */
  grow(): void {
    const [from, size] = [this.met.length, this.text.ops.length];
    if (size <= from) return;
    const longer = (old: Uint8Array): Gc<Uint8Array> => {
      const it: Gc<Uint8Array> = new Uint8Array(size);
      it.set(old);
      return it;
    };
    [this.misses, this.levels, this.met] = [longer(this.misses), longer(this.levels), longer(this.met)];
    for (let at = Math.max(from - 8, this.text.code.ops.length) >>> 0; at < size - 8; ) {
      const body = this.text.bodyAt(at)!;
      const its = body.fn.code.lessons;
      for (const end = Math.max(body.end, at + 1); at < end; at++) {
        this.levels[at] = its?.levels[body.origin(at)] ?? 0;
        this.met[at] = its?.met[body.origin(at)] ?? 0;
      }
    }
  }

  get hasWaste(): boolean {
    const isPassing = (it: Shape): boolean => {
      const slot = it.proto?.shape.find("constructor" as Key) ?? -1;
      const maker = slot < 0 ? undefined : it.proto!.slot(slot);
      return maker instanceof Closure && isMadeAnew(maker);
    };
    return this.text.hasWaste || this.shapes.some(all => all.some(isPassing));
  }

  /** But for the last cloth */
  trim(): void {
    if (this.worn === null) return;
    this.shapes.length = this.caches.length = this.objects.length = this.scopes.length = 0;
    this.text.forgetFormer();
    this.worn.keepIn(this);
  }

  /** What has been woven is not going to run any more. */
  forgetFormer(): void {
    const { code, hasWaste } = this.text;
    this.shapes.length = this.caches.length = this.objects.length = this.scopes.length = 0;
    this.steady.clear();
    this.order = this.worn = null;
    this.text.forgetFormer();
    if (!hasWaste) return;
    this.text = new Text(code);
    [this.misses, this.levels, this.met] = [this.misses.slice(0, code.ops.length), this.levels.slice(0, code.ops.length), this.met.slice(0, code.ops.length)];
  }

  /** It is not observed any more. */
  beginAnew(): void {
    for (const pc of this.text.code.starts) this.text.restore(pc);
    this.times = 0;
  }

  /** What it has met is not going to be met again. */
  unlearn(): void {
    for (const it of [this.misses, this.levels, this.met]) it.fill(0);
    this.times = 0;
  }

  get isFirst(): boolean {
    return this.times === 0;
  }

  get areOver(): boolean {
    return this.times >= MOST_TIMES;
  }

  get isLast(): boolean {
    return this.times + 1 >= MOST_TIMES;
  }

  /** Enough to weave again what is used often */
  get hasNews(): boolean {
    return this.isUnfinished || this.missed * FOR_A_MISS > this.size;
  }

  hasMissed(pc: u32): boolean {
    const op = this.text.opAt(pc);
    return op === Op.SetElem || op === Op.SetKeyed ? this.misses[pc + 1] !== 0 : this.misses[pc] + this.levels[pc] > 0;
  }

  /** It is no miss to speak of that the collector had to be told. */
  noteStore(pc: u32, R: Window<JS>): void {
    const [ops, op] = [this.text.ops, this.text.opAt(pc)];
    if (op !== Op.SetElem && op !== Op.SetKeyed) return;
    const [to, key] = [R.get(ops[pc + 1]), R.get(ops[pc + (op === Op.SetElem ? 2 : 4)])], o = seriesOf(to) ?? to;
    const k = typeof key === "string" ? arrayIndexOf(key) : key;
    if (o instanceof PlainObject) this.misses[pc + 2] = 1;
    if (isPacked(o) && isInt32(k) && isInside(k, o.doubles.length)) return;
    if (!(o instanceof JSArray && isInt32(k) && isInside(k, o.elems.length))) this.misses[pc + 1] = BEYOND;
    else if (o.elems[k] === EMPTY) this.misses[pc + 1] ||= 1;
  }

  /** It has stored to an object that had no `Series`. */
  hasBeenFirst(pc: u32): boolean {
    return this.misses[pc + 2] !== 0;
  }

  hasGoneBeyond(pc: u32): boolean {
    return this.misses[pc + 1] === BEYOND;
  }

  isOpen(pc: u32, op: u16): boolean {
    return !this.isLast && this.levels[pc] < LAST_LEVEL && op !== Op.Loop && op !== Op.Out && op !== Op.Return && op !== Op.ReturnUndefined;
  }

  begin(size: int): void {
    this.patience = (Math.max(size, 32) << (expectsPlait(this.text.code) ? 4 : 0)) << Math.min(this.times++, MOST_TIMES);
    this.size = size;
    this.missed = 0;
    this.isUnfinished = this.expectsNews;
    this.expectsNews = false;
  }

  note(pc: u32, kind: u8): void {
    const before = this.met[pc], areTexts = before === NAMED ? kind === WRITTEN_OUT : before === WRITTEN_OUT && kind === NAMED;
    this.met[pc] = before === Met.Nothing || before === kind ? kind : areTexts ? NAMED : Met.Many;
  }

  /** There is hardly anything left to learn from a miss there. One in eight is looked at all the same. */
  knowsOf(pc: u32): boolean {
    "use inline";
    if ((this.misses[pc] <= OFTEN && this.order === null) || (this.patience & 7) === 1) return false;
    this.patience--;
    this.missed++;
    return true;
  }

  /** Whether that has cost as much as to weave again. */
  miss(pc: u32, kind: u8): boolean {
    this.note(pc, kind);
    const op = this.text.opAt(pc), mayGoBeyond = (op === Op.SetElem || op === Op.SetKeyed) && !this.hasGoneBeyond(pc);
    if (this.misses[pc] < OFTEN + (mayGoBeyond ? 0 : 1)) this.misses[pc]++;
    return this.tires();
  }

  tires(): boolean {
    this.missed++;
    return --this.patience === 0;
  }

  /** Whether the object is the same, and only what was known of it has been forgotten. */
  recalls(pc: u32, R: Window<JS>): boolean {
    const c = this.steady.size > 0 && this.met[pc] === Met.Usual ? this.steady.get(pc) : undefined;
    if (c === undefined) return false;
    const o = R.get(this.text.ops[pc + 2]);
    if (o instanceof Loose && (c.steady ?? o) === o && settle(c, o)) return true;
    unsettle(c);
    this.steady.delete(pc);
    return false;
  }

  levelAt(pc: u32): u8 {
    if (this.misses[pc] < OFTEN) return this.levels[pc];
    this.misses[pc] = 0;
    return ++this.levels[pc] & 255;
  }
}

export function hasNotRun(ops: Fixed<u16>, caches: Fixed<Cache>, lessons: Lessons | null, pc: u32, op: u16): boolean {
  if (op === Op.GetGlobal) return caches[ops[pc + 2]].own === NO_SHAPE && lessons?.hasMissed(pc) !== true;
  if (op === Op.InitProp) return caches[ops[pc + 2]].other === NO_SHAPE && caches[ops[pc + 2]].own === NO_SHAPE && lessons?.hasMissed(pc) !== true;
  if (op !== Op.GetProp && op !== Op.SetProp) return false;
  const c = caches[ops[pc + (op === Op.GetProp ? 3 : 2)]];
  return !c.isUsed && c.column === NO_COLUMN;
}

const DOUBLES = 11;
const NAMED = 12;
const BYTES = 13;
const OTHER = 14;
const GROUP = 15;
const IN_SERIES = 16;
/** A text that stands for an index */
const WRITTEN_OUT = 17;

function kindOfElement(o: JS, k: JS): u8 {
  if (typeof k === "string") return o instanceof JSObject && elementsOf(o) !== null && arrayIndexOf(k) >= 0 ? WRITTEN_OUT : NAMED;
  if (!isInt32(k)) return OTHER;
  if (o instanceof TypedArray)
    return o.whole !== o.block ? (o.kind === Elem.U8 ? BYTES : OTHER) : o.kind <= Elem.F64 && o.kind !== Elem.F16 ? o.kind + 1 : OTHER;
  if (o instanceof MatchArray) return GROUP;
  if (seriesOf(o) !== null) return IN_SERIES;
  return isPacked(o) ? DOUBLES : o instanceof JSArray ? Met.Usual : typeof o === "string" ? NAMED : OTHER;
}

function kindOfPlace(o: JS, k: JS): u8 {
  const i = isInt32(k) ? k : typeof k === "string" ? arrayIndexOf(k) : -1;
  return o instanceof PlainObject && i >= 0 && mayGetSeries(o, i >>> 0) ? (k === i ? IN_SERIES : WRITTEN_OUT) : kindOfElement(o, k);
}

function kindOfNumbers(x: JS, y: JS): u8 {
  return heldAsInt32(x) && heldAsInt32(y) ? Met.Usual : typeof x === "number" && typeof y === "number" ? 1 : 2;
}

export function kindMet(text: Text, pc: u32, R: Window<JS>): u8 {
  const [ops, op] = [text.ops, text.opAt(pc)];
  const [x, y, z] = [R.get(ops[pc + 1]), R.get(ops[pc + 2]), R.get(ops[pc + 3])];
  if (op === Op.GetKeyed || op === Op.SetKeyed) {
    const key = R.get(ops[pc + 4]);
    return key instanceof JSSymbol ? Met.Nothing : op === Op.GetKeyed ? kindOfElement(y, key) : kindOfPlace(x, key);
  }
  if ((op === Op.GetElem || op === Op.GetLength) && isFrozenArray(y)) noteFrozen(text.code);
  if (op === Op.GetElem) return kindOfElement(y, z);
  if (op === Op.SetElem) return kindOfPlace(x, y);
  if (op === Op.GetLength) return y instanceof JSArray ? Met.Usual : typeof y === "string" ? 1 : y instanceof TypedArray ? 2 : 3;
  if (op >= Op.Add && op <= Op.Mul) return kindOfNumbers(y, z);
  if (op >= Op.JEq && op <= Op.JStrictNe && (x instanceof JSObject || x == null) && (y instanceof JSObject || y == null)) return 3;
  if (op >= Op.JLt && op <= Op.JStrictNe) return kindOfNumbers(x, y);
  if (op === Op.Call || op === Op.CallMethod || op === Op.CallTwin) return y instanceof Closure ? Met.Usual : y instanceof NativeFunction ? 1 : 2;
  if (op !== Op.JTrue && op !== Op.JFalse) return Met.Nothing;
  return typeof x === "boolean" ? Met.Usual : x instanceof JSObject || x == null ? 1 : heldAsInt32(x) ? 2 : 3;
}

/** To be tried one after the other. Each has the case, the cut, and up to three units that differ, with 65536 times their number. */
export const ways: u32[] = [];
export const WAY = 5;
const MOST_WAYS = 4;

let shapes: Shape[] = [];
let caches: Cache[] = [];
let objects: Loose[] = [];
let scopes: Scope[] = [];
/** By register: what it is likely to have. */
let likely: JS[] = [];

const unit = (which: u8, value: int): u32 => which * 65536 + (value & 0xffff);

export function unitBy(way: int, which: u32, otherwise: u16): u16 {
  for (let k = way + 2; k < way + WAY; k++) if (ways[k] >>> 16 === which) return ways[k] & 0xffff;
  return otherwise;
}

function go(op: u16, cut: Cut, a: u32 = 0, b: u32 = 0, c: u32 = 0): void {
  ways.push(op, cut, a, b, c);
}

/** By register: something of the same kind, going by the call that is running */
let like: (JS | Empty)[] = [];
let receiver: JS | Empty = EMPTY;
/** By register: it has got something else since, whatever that is */
let isOld: Gc<Uint8Array> = new Uint8Array(0);

/** `known`: so many of its registers have values. */
export function lookAtCall(registers: int, base: int, known: int, self: JS): void {
  like = new Array<JS | Empty>(registers).fill(EMPTY);
  isOld = new Uint8Array(registers);
  for (let r = 0; r < known; r++) like[r] = stack[base + r] ?? EMPTY;
  receiver = self ?? EMPTY;
}

const likeIn = (register: u16): JS | Empty => (register < like.length ? like[register] : EMPTY);
const ageOf = (register: u16): u8 => (register < isOld.length ? isOld[register] : 0);
const isFraction = (v: JS | Empty): boolean => typeof v === "number" && !heldAsInt32(v);

function resultLike(text: Text, pc: u32, op: u16): JS | Empty {
  const [x, y] = [likeIn(text.ops[pc + 2]), likeIn(text.ops[pc + 3])];
  if (op === Op.Mov || (op >= Op.AddI && op <= Op.MulI) || op === Op.Neg || op === Op.ToNumeric) return x;
  if (op === Op.This || op === Op.StrictThis) return receiver;
  if (op === Op.TypeOf || op === Op.Join || op === Op.ToStr || op === Op.ToText) return "";
  if (op === Op.Add && (typeof x === "string" || typeof y === "string")) return "";
  if (op >= Op.Add && op <= Op.Div) return op === Op.Div || isFraction(x) || isFraction(y) ? 0.5 : EMPTY;
  if (x === EMPTY) return EMPTY;
  if (op === Op.GetElem && x instanceof TypedArray) return x.kind === Elem.F32 || x.kind === Elem.F64 ? 0.5 : EMPTY;
  if (op === Op.GetElem && x instanceof JSArray) return isPacked(x) ? 0.5 : typeof y === "string" ? EMPTY : (x.elems.at(0) ?? EMPTY);
  if (op === Op.GetElem) return typeof x === "string" ? "" : EMPTY;
  if (op !== Op.GetProp || !(x instanceof Loose)) return EMPTY;
  const slot = x.ownShape.find(text.caches[text.ops[pc + 3]].key);
  return slot < 0 || (x.ownShape.flagsAt(slot) & P.Accessor) !== 0 ? EMPTY : (x.slots[slot] ?? EMPTY);
}

/** After `notePast` */
export function noteLike(text: Text, pc: u32, op: u16): void {
  const into = text.ops[pc + 1];
  if (into >= like.length || !hasResult(op)) return;
  const known = likelyIn(into), it = known ?? resultLike(text, pc, op), stays = it === EMPTY && into < text.code.locals;
  isOld[into] = stays ? 1 : known == null ? ageOf(text.ops[pc + 2]) | (op === Op.Add ? ageOf(text.ops[pc + 3]) : 0) : 0;
  if (!stays) like[into] = it;
}

/** What it is going to meet, if that is not the usual */
function kindToCome(text: Text, pc: u32, op: u16): u8 {
  const [x, y, z] = [likeIn(text.ops[pc + 1]), likeIn(text.ops[pc + 2]), likeIn(text.ops[pc + 3])];
  // No miss would take these back.
  const isOther = (v: JS | Empty, k: int): boolean => v !== EMPTY && typeof v !== "number" && ageOf(text.ops[pc + k]) === 0;
  if (op === Op.Add && ((typeof y === "string" && isOther(y, 2)) || (typeof z === "string" && isOther(z, 3)))) return Met.Supposed;
  if (op >= Op.Add && op <= Op.Mul) return isFraction(y) || isFraction(z) ? 1 : Met.Nothing;
  if (op >= Op.JLt && op <= Op.JStrictNe) return isOther(x, 1) || isOther(y, 2) ? 2 : isFraction(x) || isFraction(y) ? 1 : Met.Nothing;
  if (op === Op.GetLength) return typeof y === "string" ? 1 : y instanceof TypedArray ? 2 : Met.Nothing;
  if (op !== Op.GetElem && op !== Op.SetElem) return Met.Nothing;
  const [o, k] = op === Op.GetElem ? [y, z] : [x, y];
  if (typeof k === "string") return NAMED;
  const kind = o === EMPTY ? OTHER : kindOfElement(o, 0);
  return kind <= BYTES ? kind : Met.Nothing;
}

export function beginChoosing(registers: int): void {
  ways.length = 0;
  likely = new Array<JS>(registers).fill(undefined);
}

export function endChoosing(): void {
  likely = [];
  like = [];
  receiver = EMPTY;
}

export function likelyIn(register: u16): JS {
  return register < likely.length ? likely[register] : undefined;
}

export const NO_SHAPES = fixed<Shape>(0, NO_SHAPE);
export const NO_OBJECTS = fixed<Loose>(1, APART);
export const NO_SCOPES = fixed<Scope>(0, new Scope(null, new ScopeInfo(ScopeKind.Block), 0));

function listOf<T extends Copy>(first: Fixed<T>, more: T[], kept: Fixed<T>[]): Fixed<T> {
  if (more.length === 0) return first;
  const all = fixed<T>(first.length + more.length, more[0]);
  for (let i = 0; i < first.length; i++) all[i] = first[i];
  for (let i = 0; i < more.length; i++) all[first.length + i] = more[i];
  more.length = 0;
  kept.push(all);
  return all;
}

/** Those that go with what has just been chosen. */
export class Lists {
  readonly units: Fixed<u16>;
  private readonly constants: Fixed<JS>;
  private readonly caches: Fixed<Cache>;
  private readonly scopes: Fixed<Scope>;
  private readonly shapes: Fixed<Shape>;
  private readonly objects: Fixed<Loose>;

  constructor(lessons: Lessons) {
    lessons.text.keep();
    [this.units, this.constants] = [lessons.text.ops, lessons.text.constants];
    this.caches = listOf<Cache>(lessons.text.caches, caches, lessons.caches);
    this.scopes = listOf<Scope>(NO_SCOPES, scopes, lessons.scopes);
    this.shapes = listOf<Shape>(NO_SHAPES, shapes, lessons.shapes);
    this.objects = listOf<Loose>(NO_OBJECTS, objects, lessons.objects);
  }

  /** The cloth may still be running when the next one is put on. */
  keepIn(lessons: Lessons): void {
    lessons.text.keepWorn(this.units, this.constants);
    lessons.caches.push(this.caches);
    lessons.scopes.push(this.scopes);
    lessons.shapes.push(this.shapes);
    lessons.objects.push(this.objects);
  }

  name(): void {
    yarn(0, this.constants);
    yarn(1, this.caches);
    yarn(4, this.scopes);
    yarn(2, this.shapes);
    yarn(3, this.objects);
  }
}

/** False if that is too many, or none. */
function byCaches(code: Text, first: Cache, reads: boolean, cut: Cut, isLabelled: boolean): boolean {
  const from = ways.length;
  if (first.isFull || first.column !== NO_COLUMN || code.caches.length + caches.length + shapes.length > 65000) return false;
  for (const c of first.links) {
    if (c === first && c.own.isDict) go(reads ? Op.GetProp : Op.SetProp, Cut.WhatNeedsNoCall);
    else if (c.own !== NO_SHAPE && !(isLabelled && !c.own.isDict && (c.slot + 1 === first.usual || c.slot + 1 === first.second)))
      go(reads ? Op.GetOwn : Op.SetOwn, cut, unit(reads ? 4 : 5, shapes.push(c.own) - 1), unit(reads ? 5 : 6, c.slot));
    if (c.known === NO_SHAPE && c.other === NO_SHAPE) continue;
    const it = c === first ? 0 : unit(reads ? 3 : 2, code.caches.length + caches.push(lasting(first, c)) - 1);
    if (c.known !== NO_SHAPE && reads) go(c === first && c.known === realm.stringProto.shape ? Op.GetOfText : Op.GetKnown, cut, it);
    if (c.other !== NO_SHAPE) go(!reads ? Op.SetAdding : c.isAccessor ? Op.GetByGetter : Op.GetInherited, cut, it);
  }
  if (ways.length > from + MOST_WAYS * WAY) ways.length = from;
  return ways.length > from;
}


function property(lessons: Lessons, c: Cache, op: u16, level: u8, pc: u32): void {
  const [reads, cut] = [op === Op.GetProp, level === 0 ? Cut.WhatNeedsNoCall : Cut.All];
  const number = lessons.text.caches.length + caches.length;
  const steady = reads && lessons.met[pc] !== Met.Many && number < 65000 ? steadyCache(likelyIn(lessons.text.ops[pc + 2]), c.key) : null;
  if (steady !== null) {
    lessons.met[pc] = Met.Usual;
    lessons.steady.set(pc, steady);
    caches.push(steady);
    go(Op.GetSteady, Cut.All, unit(3, number));
    if (lessons.isOpen(pc, op)) return;
  }
  if (c.usual !== 0 || c.isFull || level > 0) noteSlots(c);
  const isVaried = c.usual !== 0 && c.column === NO_COLUMN && labelOf(c.key) !== NO_LABEL;
  for (const slot of isVaried ? [c.usual, c.second] : []) {
    if (slot !== 0) go(reads ? Op.GetLabelled : Op.SetLabelled, Cut.All, unit(reads ? 4 : 5, labelOf(c.key)), unit(reads ? 5 : 6, slot - 1));
  }
  const isKnown = level < LAST_LEVEL && byCaches(lessons.text, c, reads, cut, isVaried);
  if (isVaried) return go(reads ? Op.GetLabelling : Op.SetLabelling, Cut.All);
  const isFresh = !isKnown && !c.isFull && c.isUsed && c.own === NO_SHAPE;
  lessons.expectsNews ||= isFresh;
  if (level > 0 || lessons.isLast || isFresh || c.isFull || c.column !== NO_COLUMN) go(op === Op.GetProp ? Op.GetFar : Op.SetFar, Cut.All);
  else if (!isKnown) go(op, Cut.WhatNeedsNoCall);
}

/** The number of the cache whose key it has to be for `ways` to hold, or -1. */
export let keyed = -1;

function bySymbol(lessons: Lessons, c: Cache, op: u16, level: u8, pc: u32): void {
  const from = ways.length;
  keepKey(c);
  keyed = lessons.text.ops[pc + (op === Op.GetKeyed ? 3 : 2)];
  property(lessons, c, op === Op.GetKeyed ? Op.GetProp : Op.SetProp, level, pc);
  for (let at = from; op === Op.SetKeyed && at < ways.length; at += WAY) ways[ways.indexOf(0, at + 2)] = unit(4, lessons.text.ops[pc + 5]);
}

function byPrivateName(text: Text, c: Cache, reads: boolean): void {
  keyed = text.caches.length + caches.push(new Cache(c.name!)) - 1;
  go(reads ? Op.GetOwn : Op.SetOwn, Cut.All, unit(reads ? 4 : 5, shapes.push(c.own) - 1), unit(reads ? 5 : 6, c.slot));
}

function keyedBy(lessons: Lessons, pc: u32, op: u16, level: u8, met: u8): boolean {
  const text = lessons.text;
  const reads = op === Op.GetKeyed || op === Op.GetPrivate;
  const c = text.caches[text.ops[pc + (reads ? 3 : 2)]];
  if (level === LAST_LEVEL || text.caches.length + caches.length + shapes.length > 65000) return false;
  if (op === Op.GetPrivate || op === Op.SetPrivate) {
    if (c.own === NO_SHAPE || c.own.isDict || (!reads && (c.own.flagsAt(c.slot) & P.Writable) === 0)) return false;
    byPrivateName(text, c, reads);
  } else if (c.key instanceof JSSymbol) bySymbol(lessons, c, op, level, pc);
  else {
    const [plain, key] = [reads ? Op.GetElem : Op.SetElem, unit(reads ? 3 : 2, text.ops[pc + 4])];
    const special = met === Met.Nothing ? 0 : byKind(plain, met);
    go(special || plain, special !== 0 || level > 0 ? Cut.All : Cut.Nothing, key, reads ? 0 : unit(4, text.ops[pc + 5]));
  }
  return true;
}

function call(ops: Fixed<u16>, pc: u32, op: u16, f: NativeFunction, cut: Cut): void {
  const inPlace =
    op === Op.Call || ops[pc + 5] !== 1 || !f.isOfLanguage ? 0 : f.name === "charCodeAt" ? Op.CharCodeAt : f.name === "push" ? Op.Push : 0;
  if (inPlace !== 0) go(inPlace, Cut.All, unit(6, objects.push(f)));
  go(op === Op.Call ? Op.CallNative : Op.CallNativeMethod, cut);
}

const TYPES = ["string", "number", "function", "object"];

/** By a constant operand, or 0. */
function byConstant(code: Text, pc: u32, op: u16): u16 {
  if (op === Op.JStrictEqI || op === Op.JStrictNeI) return (code.ops[pc + 2] === 0 ? Op.JZero : Op.JInt) + op - Op.JStrictEqI;
  if (op === Op.JEqNull || op === Op.JNeNull) return documentAll.exists ? 0 : Op.JNullish + op - Op.JEqNull;
  if (op < Op.JStrictEqK || op > Op.JNotTypeOf) return 0;
  const k = code.constants[code.ops[pc + 2]];
  if (op >= Op.JTypeOf) return TYPES.includes(k as string) ? Op.JString + 2 * TYPES.indexOf(k as string) + op - Op.JTypeOf : 0;
  if (typeof k === "string") return k.length < 65536 ? Op.JText + op - Op.JStrictEqK : 0;
  return typeof k === "number" && k !== 0 && k === k ? Op.JWord + op - Op.JStrictEqK : 0;
}

/** By what has been met, or 0. */
function byKind(op: u16, met: u8): u16 {
  if (op === Op.JStrictEq || op === Op.JStrictNe) return met === Met.Usual || met === 1 ? 0 : Op.JSame + op - Op.JStrictEq;
  if (met >= Met.Usual) return 0;
  if (op === Op.GetElem || op === Op.SetElem) {
    if (met < DOUBLES) return (op === Op.GetElem ? Op.GetInt8 : Op.SetInt8) + met - (met > Elem.F16 ? 2 : 1);
    if (met === BYTES) return Op.GetByte + op - Op.GetElem;
    return met === DOUBLES ? Op.GetDouble + op - Op.GetElem : (met === NAMED || met === WRITTEN_OUT) && op === Op.GetElem ? Op.GetNamed : 0;
  }
  if (op === Op.GetLength) return met < 3 ? Op.LengthOfText + met - 1 : 0;
  if (op === Op.JTrue || op === Op.JFalse) return met === 2 || (met === 1 && !documentAll.exists) ? Op.JSomething + 2 * (met - 1) + op - Op.JTrue : 0;
  if (met !== 1) return 0;
  if (op >= Op.Add && op <= Op.Mul) return Op.AddDoubles + op - Op.Add;
  if (op >= Op.JLt && op <= Op.JNGe) return Op.JLtDoubles + ((op - Op.JLt) & 1) + (op >= Op.JNLt ? 2 : 0);
  return op === Op.Call ? Op.CallNative : op === Op.CallMethod ? Op.CallNativeMethod : 0;
}

/** It is hard to tell what is usual for them. */
const isVaried = new Uint8Array(256);
for (const op of [Op.JTrue, Op.JFalse, Op.Not, Op.JStrictEq, Op.JStrictNe, Op.StrictEq, Op.StrictNe, Op.JEq, Op.JNe, Op.Eq, Op.Ne])
  isVaried[op] = 1;
for (const op of [Op.GetLength, Op.TypeOf, Op.JTypeOf, Op.JNotTypeOf, Op.JEqNull, Op.JNeNull, Op.This]) isVaried[op] = 1;
for (const op of [Op.Changes, Op.Switch, Op.StrictEqI, Op.StrictNeI, Op.DerivedResult, Op.NewTarget]) isVaried[op] = 1;

function peek(text: Text, pc: u32, op: u16, own: int, outside: Scope | null): JS {
  const [ops, from] = [text.ops, likelyIn(text.ops[pc + 2])];
  if (op === Op.Mov) return from;
  if (op === Op.LoadK) return text.constants[ops[pc + 2]];
  if (op === Op.CheckTDZ) return likelyIn(ops[pc + 1]);
  if (op === Op.DerefImport) return ((it: JS) => (it instanceof Import ? valueOf(it) : undefined))(likelyIn(ops[pc + 1]));
  if ((op >= Op.GetScoped0 && op <= Op.GetScoped) || op === Op.GetFrom || op === Op.GetImport) return text.variableAt(pc, op, own, outside);
  if (op !== Op.GetProp && op !== Op.GetGlobal && op !== Op.GetKeyed) return undefined;
  const c = text.caches[ops[pc + (op === Op.GetGlobal ? 2 : 3)]];
  const holder = op === Op.GetGlobal ? c.holder : from;
  const slot = c.own !== NO_SHAPE && holder instanceof Loose ? holder.ownShape.find(c.key) : -1;
  if (slot >= 0 && ((holder as Loose).ownShape.flagsAt(slot) & P.Accessor) === 0) return (holder as Loose).slots[slot];
  if (c.known !== NO_SHAPE) return c.value;
  return c.other !== NO_SHAPE && op !== Op.GetGlobal && !c.isAccessor && c.otherSlot < c.holder.slots.length ? c.holder.slots[c.otherSlot] : undefined;
}

/** `own`: how many scopes the function has made by then, inside of `outside`. */
export function notePast(text: Text, pc: u32, op: u16, own: int, outside: Scope | null): void {
  if (text.ops[pc + 1] < likely.length) likely[text.ops[pc + 1]] = peek(text, pc, op, own, outside);
}

const COUNTS = getenv("DOUGH_COUNTS_CALLEES") !== undefined;

export function choose(lessons: Lessons, pc: u32, op: u16, guest: Body | null): void {
  const toCome = lessons.met[pc] + lessons.levels[pc] === 0 ? kindToCome(lessons.text, pc, op) : Met.Nothing;
  if (toCome !== Met.Nothing) [lessons.met[pc], lessons.levels[pc]] = [toCome, 1];
  else if (op >= Op.Eq && op <= Op.StrictNe && kindToCome(lessons.text, pc, Op.Add) === 2) lessons.levels[pc] ||= 1;
  const [code, level] = [lessons.text, lessons.levelAt(pc)];
  keyed = -1;
  const ops = code.ops;
  const met = level > 0 || code.code.observed !== null || pc >= code.code.ops.length ? lessons.met[pc] : Met.Nothing;
  const callee = (op === Op.Call || op === Op.CallMethod) && level === 0 ? likelyIn(ops[pc + 2]) : undefined;
  if (op === Op.GetProp || op === Op.SetProp) return property(lessons, code.caches[ops[pc + (op === Op.GetProp ? 3 : 2)]], op, level, pc);
  if ((op === Op.GetKeyed || op === Op.SetKeyed || op === Op.GetPrivate || op === Op.SetPrivate) && keyedBy(lessons, pc, op, level, met)) return;
  if (callee instanceof NativeFunction && guest === null) return call(ops, pc, op, callee, Cut.WhatNeedsNoCall);
  // Calls are the clock of the tiers. The one at which it strikes is made.
  const isCounted = COUNTS && isTiered && guest?.fn.code.reentry != null;
  if (isTiered && guest !== null && guest.fn.realm === firstRealm) keepSample(guest.fn);
  if (guest !== null && realms.count === 1 && !isCounted) go(Op.IsCallee, Cut.All, unit(6, objects.push(guest.fn)));
  else if (guest !== null) go(isCounted ? Op.IsCalleeCounted : Op.IsCalleeHere, Cut.All, unit(6, objects.push(guest.fn)), unit(7, objects.push(guest.fn.realm.global)));
  if (op === Op.GetFrom) return go(Op.GetKept, Cut.All, unit(2, scopes.push(code.constants[ops[pc + 2]] as Scope) - 1));
  if (op === Op.SetFrom) return go(Op.SetKept, Cut.All, unit(1, scopes.push(code.constants[ops[pc + 1]] as Scope) - 1));
  const c = op === Op.InitProp && level < LAST_LEVEL ? code.caches[ops[pc + 2]] : NO_CACHE;
  if (c.other !== NO_SHAPE && c.otherSlot < 65536 && shapes.length < 60000) {
    return go(
      Op.InitOwn,
      level === 0 ? Cut.WhatNeedsNoCall : Cut.All,
      unit(4, shapes.push(c.other) - 1),
      unit(5, shapes.push(c.after) - 1),
      unit(6, c.otherSlot),
    );
  }
  const special = byConstant(code, pc, op) || (met === Met.Nothing || level === LAST_LEVEL ? 0 : byKind(op, met));
  const isTurned = special >= Op.JLtDoubles && special <= Op.JNLeDoubles && ((op - Op.JLt) & 2) !== 0;
  if (isTurned) go(special, Cut.All, unit(1, ops[pc + 2]), unit(2, ops[pc + 1]));
  else if (special === Op.JText || special === Op.JNotText) go(special, Cut.All, unit(5, (code.constants[ops[pc + 2]] as string).length));
  else if (special !== 0) go(special, Cut.All);
  else if (level > 0 || met === Met.Many) go(op, Cut.All);
  else go(op, isVaried[op] !== 0 && met !== Met.Usual ? Cut.WhatNeedsNoCall : Cut.Nothing);
}
