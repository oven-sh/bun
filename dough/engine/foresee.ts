"use dough";
// Extends a profile to code that has not run. The interpreter carries out one instruction at a time, on samples of what its operands may be.
// Nothing depends on the outcome but speed.
import { isGlance, noteWay, isTakingTooLong, recallOutlines, turns } from "./index.ts";
import { askAfter, confine, EMPTY, getenv, heapLeft, isInt32, takeUnusual, windowAt } from "dough";
import { Accessor, Args, attempt, BoundFunction, Closure, Code, Collection, CollectionIterator, compile, countAgain, disarm, Elem, EVENTFUL, EXECUTED, generatorIn, GeneratorObject, HANDED_OVER } from "./index.ts";
import { ArrayIter, births, Born, callWith, importAtOnce, newPromise, wasOpened, writeProfile, writeReport, kindOf, throwRange, DoubleArray, getIndex, Enumerator, firstLike, held, imitated, rootShape, Gives, JSMap, KeyedIterator, NativeIter, Import, Iter, NameEnumerator, inheritedFrom, Inner, interpreter, isKeyed, defines, isRead, isVirtualKey, isWrite, JSArray, JSObject, JSPromise, JSSymbol, keyOfString, KINDS, look, Loose, makeReady, MANY, MatchArray, Met, metBy, NativeFunction, growths } from "./index.ts";
import { newGenerator, newResumable, NO_SHAPE, noteGiven, noteLeft, noteShape, noteWritten, O, observing, Op, opAt, P, pathOf, RegExpObject, PlainObject, profilePath, realm, rearm, Resumable, Scope, ScopeInfo, setTop, stack } from "./index.ts";
import { compiled, frames, resultObject, lineAndColumn, sourcePosition, STACK_LIMIT, tally, TDZ, TypedArray, vm } from "./index.ts";
import { AsyncGenerator, canRunAtOnce, Deferred, handlerFor, Mode, Resolve, Resolving, Steps } from "./index.ts";
import { noteLengthOf, settleLengths } from "./foresee-lengths.ts";
import { modesOf, returnedBy } from "./foresee-samples.ts";
import { NativeIterator } from "./index.ts";
import type { JS, Key } from "./index.ts";
import { Census } from "./foresee-counts.ts";
import { position, Spot } from "./foresee-spots.ts";
import { isNumeric, isRegister, othersWritten, Path, positionAt, registersRead, Terrain, terrainOf, THIS, Use, writesFirst } from "./foresee-forms.ts";
import { answerOfSystem, closeGaps, plausibleArguments, plausibleView, provideMatch, resultFor, resultOfBuiltin, resultOfUnknown, someBuffer, awaited } from "./foresee-builtins.ts";
import { absorb, advanced, allIn, asFound, assign, assignGlobal, BLANK, bornAlike, BOOLEANS, canBeCopied, contentsOf, copyOf, Crowd, crowdAmong, decorate, descends, Doubt, enter, gather, hasHoles, hasKnownNames, globalNamed, isAlike, INTEGERS, isKnown, Core, endRound, hasHad } from "./foresee-samples.ts";
import { isDecoration, isMadeUpText, isReallyHeld, namesInput, suitableFor, isInMemory, isMadeAgain, isOnlyAssignedBy, isInfinite, withinBounds, keepOld, keysOf, LARGE, literals, load, Lookup, looksDifferentEnough, NONE, noteAllHeld, NOTHING, NUMBERS, HUGE_NUMBERS, one, PART, Pool, progress, stamp, union, watch, reborn, refill, remains, rememberObject, replaces, renew, unite, rememberVariable, Samples, shareFates, sortOf, sortsHaveChanged, store, TEXT, TEXTS, traitsOf, UNKNOWN, variable, WHOLE, WHOLE_NUMBERS, isYoung, numbersNamed, numbersOfInstances, stepOf } from "./foresee-samples.ts";

export const foresight = { isWanted: profilePath !== undefined && getenv("DOUGH_FORESEE") !== undefined, isOn: false, isUnsure: false, result: undefined as JS };

export const enum Then {
  Observe,
  GoOn,
  Stop,
}

const MOST_ROUNDS = 10;
const TELLS = getenv("DOUGH_FORESEE");
/** `0`: it is only rehearsed. `once`: just to see where it gets to. */
const IMAGINES = TELLS !== "0" && TELLS !== "once";
const ROOM_FOR_CASES = 6000;
const MOST_NESTED = 80;
/** In one round. */
const MOST_EXTENDED = 16;
const MOST_NAMES = 160;
const MOST_STEPS = Number(getenv("DOUGH_STEPS") ?? 16e6);
let looksAtClock: i32 = 0;
let endsAt: number = Infinity;
const MOST_BYTES = 5e9;
const TOO_LARGE = 4e6;
/** An array of which nothing else is known has what a byte can ask for. */
const LONG = 256;
const ALL_KINDS = (1 << KINDS.length) - 1;

let round = 0;
let notes = false;
/** What remains to be seen is waited for. */
let waits = true;
let nested = 0;
let steps: number = 0;
let runs = 0;
const byOp = new Int32Array(256);
let lookups = 1;
/** All is gone through again in this round, not only what is behind. */
let isFull = true;
const allCases: Case[] = [];
const census = new Census();

/** What is in a register depends on which of several values another one holds. */
class Derived {
  constructor(
    readonly register: int,
    readonly source: int,
    readonly path: Path | undefined,
    readonly from: Samples,
    /** For each of these. */
    readonly each: Gc<Samples[]>,
    readonly parent: Derived | undefined,
  ) {}
}

class Narrowed {
  constructor(
    readonly path: Path,
    readonly value: Samples,
  ) {}
}

class Unchanged {
  constructor(
    readonly given: Samples,
    readonly becomes: Samples,
    readonly stamp: number,
  ) {}
}

const NO_ADVANCES: Gc<Map<JS, Samples>> = new Map<JS, Samples>();
const NOT_DERIVED: Gc<Derived[]> = [];
const NOT_NARROWED: Gc<Narrowed[]> = [];

class Frame {
  constructor(
    readonly registers: Samples[],
    /** What has become of `this` and the arguments. */
    readonly given: Samples[],
    public scope: Scope,
  ) {}

  /** What it has last assigned to variables in scopes. */
  readonly cells: Samples[] = [];

  copy(): Frame {
    const made = new Frame(this.registers.slice(), this.given.slice(), this.scope);
    made.cells.push(...this.cells);
    made.derived = this.derived;
    made.narrowed = this.narrowed;
    return made;
  }

  derived: Gc<Derived[]> = NOT_DERIVED;
  narrowed: Gc<Narrowed[]> = NOT_NARROWED;

  derivedIn(r: int): Derived | undefined {
    return this.derived.find(d => d.register === r);
  }

  derive(d: Derived): void {
    this.derived = [d, ...this.derived.filter(other => other.register !== d.register).slice(0, 5)];
  }

  overwrite(r: int): void {
    if (this.derived.some(d => d.register === r)) this.derived = this.derived.filter(d => d.register !== r);
    if (this.narrowed.some(n => n.path.from.includes(r))) this.narrowed = this.narrowed.filter(n => !n.path.from.includes(r));
  }

  /** The result is one of `now`. */
  narrow(d: Derived, now: Samples): void {
    const fits = (each: Samples): boolean => each !== NONE && (!each.isExact || each.isFull || each.values.some(v => now.has(v)));
    const left = d.from.only((_, i) => fits(d.each[i]));
    if (left === d.from || left.isUnknown) return;
    for (const r of [d.source, d.path?.register ?? -1]) if (r >= 0 && this.registers[r] === d.from) this.registers[r] = left;
    for (let i = 0; i < this.given.length; i++) if (this.given[i] === d.from && d.path?.register === (i === 0 ? THIS : i - 1)) this.given[i] = left;
    const path = d.path;
    if (path !== undefined && path.register === -1) this.narrowed = [new Narrowed(path, left), ...this.narrowed.filter(n => n.path !== path).slice(0, 5)];
    if (this.derived.includes(d)) this.derive(new Derived(d.register, d.source, d.path, left, d.each.filter(fits), d.parent));
    if (d.parent !== undefined) this.narrow(d.parent, left);
  }

  /** True if that is news. */
  absorb(other: Frame): boolean {
    if (this.derived !== other.derived) this.derived = this.derived.filter(d => other.derived.includes(d));
    let isNews = this.narrowed !== other.narrowed && this.widen(other);
    for (let r = 0; r < this.registers.length; r++) {
      const all = this.registers[r].or(other.registers[r]);
      isNews ||= all !== this.registers[r];
      this.registers[r] = all;
    }
    for (let i = 0; i < this.given.length; i++) {
      const all = this.given[i].or(other.given[i]);
      isNews ||= all !== this.given[i];
      this.given[i] = all;
    }
    for (let i = 0; i < other.cells.length; i++) {
      if (i === this.cells.length) this.cells.push(NONE);
      const all = this.cells[i].or(other.cells[i]);
      isNews ||= all !== this.cells[i];
      this.cells[i] = all;
    }
    return isNews;
  }

  private widen(other: Frame): boolean {
    const old = this.narrowed;
    const both: Gc<Narrowed[]> = [];
    for (const n of old) {
      const value = other.narrowed.find(m => m.path === n.path)?.value;
      if (value !== undefined) both.push(n.value.or(value) === n.value ? n : new Narrowed(n.path, n.value.or(value)));
    }
    this.narrowed = both;
    return old.some((n, i) => both.at(i) !== n);
  }

  /** By the current instruction. */
  readonly replaced: Gc<Map<JS, Samples>>[] = [];

  replaceAll(by: Gc<Map<JS, Samples>>): void {
    if (by.size === 0) return;
    this.replaced.push(by);
    const done = new Map<Samples, Samples>();
    const now = (old: Samples): Samples => {
      if (old.values.length > 3 && !done.has(old)) done.set(old, old.replaceAll(by));
      return done.get(old) ?? old.replaceAll(by);
    };
    if (this.narrowed.length > 0) this.narrowed = this.narrowed.map(n => (now(n.value) === n.value ? n : new Narrowed(n.path, now(n.value))));
    for (let r = 0; r < this.registers.length; r++) this.registers[r] = now(this.registers[r]);
    for (let i = 0; i < this.given.length; i++) this.given[i] = now(this.given[i]);
    for (let i = 0; i < this.cells.length; i++) this.cells[i] = now(this.cells[i]);
  }
}

class Call {
  constructor(
    readonly to: Case,
    readonly given: Samples[],
  ) {}
}

/** One instruction, carried out once. */
class Step {
  hasBegun = false;
  hasThrown = false;
  isEventful = false;
  next = -1;
  /** Which of the results a call returns. */
  choice = 0;
  scope: Scope | null = null;
  readonly calls: Call[] = [];
  /** The first call again, with other values. */
  readonly more: Call[] = [];
  /** If it is plain to see: what is called, with `this` and the arguments. */
  callee: JS = undefined;
  given: Gc<Samples[]> = [];

  constructor(
    readonly of: Case,
    readonly frame: Frame,
    readonly pc: int,
    readonly depth: u16,
    readonly reads: Gc<int[]>,
  ) {}

  samplesOf(v: JS): Samples {
    const { of, frame } = this;
    for (const r of this.reads) if (of.get(r) === v && frame.registers[r].has(v)) return v instanceof JSObject ? frame.registers[r].only(other => sortOf(other) === sortOf(v)) : frame.registers[r];
    for (const r of this.reads) if (of.get(r) instanceof JSArray && contentsOf(of.get(r)).sorts.includes(sortOf(v))) return contentsOf(of.get(r));
    for (const given of frame.given) if (given.has(v)) return given;
    return v instanceof JSObject ? one(of.standIn(this.pc, v)) : one(v).vague();
  }
}

let current: Step | null = null;

class Untaken {
  constructor(
    readonly from: int,
    readonly to: int,
    readonly frame: Frame,
  ) {}
}

function isBetween(op: Op, first: Op, last: Op): boolean {
  return op >= first && op <= last;
}

function isValue(v: JS): boolean {
  return typeof v === "number" || typeof v === "string" || typeof v === "bigint" || (v instanceof JSSymbol && v !== TDZ);
}

function isBitwise(op: Op): boolean {
  return isBetween(op, Op.Shl, Op.Xor) || isBetween(op, Op.ShlI, Op.OrI) || op === Op.BitNot;
}

function goesByOrder(op: Op): boolean {
  return isBetween(op, Op.Lt, Op.Ge) || isBetween(op, Op.JLt, Op.JNGe) || isBetween(op, Op.JLtI, Op.JNGeI);
}

/** It takes long to go through. */
function isBulky(v: JS): boolean {
  return typeof v === "string" ? v.length > 1000 : (v instanceof JSArray || v instanceof TypedArray) && v.length > 200;
}

function isEndless(v: JS): boolean {
  const length = v instanceof JSArray ? v.length : v instanceof PlainObject && v.shape.find("length") >= 0 ? v.slot(v.shape.find("length")) : 0;
  return typeof length === "number" && length > 1000000;
}

export function isCall(op: Op): boolean {
  return isBetween(op, Op.Call, Op.SuperCall) || op === Op.CallTwin || op === Op.CallForward || op === Op.ForwardRest;
}

function makes(op: Op): boolean {
  return op === Op.New || op === Op.NewSpread || op === Op.SuperCall;
}

const ONLY_COMPUTE = ["TextEncoder", "TextDecoder", "kindOf", "encode", "encodeInto", "decode", "utf8Length", "compareBytes", "findBytes", "isUtf8", "isAscii", "now"];

function placeIn(list: JSArray, i: int): Samples {
  const { byIndex, isLost } = traitsOf(list).contents();
  return byIndex?.has(i) === true && !isLost ? asFound(byIndex!.get(i)!.samples) : contentsOf(list);
}

function isHarmless(f: JS): boolean {
  if (f instanceof BoundFunction) return isHarmless(f.target);
  return !(f instanceof NativeFunction) || f.onlyComputes || ONLY_COMPUTE.includes(f.name) || (f.isOfLanguage && f !== realm.eval && !["Function", "wait", "waitAsync", "import"].includes(f.name));
}

/** Compiled code takes what it has for granted. */
/** It does not look like a table. */
function isInstance(v: JS): v is PlainObject {
  return v instanceof PlainObject && !v.shape.isDict && v.shape.proto !== null && v.shape.proto !== realm.objectProto;
}

function isPlainlyWritable(o: PlainObject, key: Key): boolean {
  const slot = o.shape.isDict ? -1 : o.shape.find(key);
  return slot >= 0 && o.shape.flagsAt(slot) === P.All && (o.flags & (O.IsProto | O.Promised)) === 0;
}

/** What is found without running anything. */
function plainValue(o: PlainObject, key: Key): JS {
  const holder = o.shape.find(key) >= 0 ? o : inheritedFrom(o.shape, key);
  if (holder === null || (holder.flags & O.Exotic) !== 0) return BLANK;
  const v = holder.slot(holder.shape.find(key));
  return v instanceof Accessor ? BLANK : v;
}

/** If there are classes whose objects have that property, it is one of these. */
function likelyToGet(all: Samples, key: Key): Samples {
  const protos = new Set<JSObject | null>();
  for (const v of all.values) if (v instanceof JSObject && !lacks(v, key)) protos.add(v.shape.proto);
  const isOdd = (v: JS): boolean => (v instanceof JSArray || v instanceof Closure) && !protos.has(v.shape.proto) && all.values.some(other => other instanceof PlainObject);
  return all.only(v => !isOdd(v) && (protos.size === 0 || !isInstance(v) || protos.has(v.shape.proto)));
}

function placedIn(list: JSArray, index: int): Samples | null {
  const there = traitsOf(list).isImagined && !traitsOf(list).contents().isLost ? traitsOf(list).contents().byIndex?.get(index) : undefined;
  return there === undefined ? null : asFound(there.samples);
}

function isBuiltIn(o: JS): boolean {
  if (o instanceof NativeFunction) return true;
  if (!(o instanceof Loose) || !o.shape.isDict || o === realm.global) return false;
  for (let i = 0; i < Math.min(o.shape.count, 4); i++) {
    const v = o.slot(i);
    if (v instanceof NativeFunction && v.isOfLanguage && (o.flags & O.IsProto) !== 0) return true;
  }
  return false;
}

const extensions = new Map<JSObject, Gc<Set<Key>>>();

/** Something of the program, under a name that was free. */
function isExtension(o: JSObject, key: Key | null, value: Samples): boolean {
  if (typeof key !== "string" || value.isUnknown) return false;
  if (!extensions.has(o)) extensions.set(o, new Set<Key>());
  if (!o.has(key)) extensions.get(o)!.add(key);
  return extensions.get(o)!.has(key);
}

function up(scope: Scope, hops: int): Scope {
  let s = scope;
  for (let i = 0; i < hops; i++) s = s.parent!;
  return s;
}

/** By position: what holds whatever the samples say. */
class Remarks {
  readonly noted = new Map<int, Samples>();
  readonly extended = new Map<int, Gc<Set<string>>>();
  readonly recursive = new Set<int>();
  builds = false;
  yielded: Gc<Map<int, Gc<JS[]>>> | undefined = undefined;
  readonly stepsAt = new Map<int, int>();
  readonly told = new Set<int>();
  readonly released = new Set<int>();
  steps = 0;
  readonly met = new Map<int, int>();
  readonly shortest = new Map<int, int>();
  readonly elements = new Map<int, int>();
  /** Where a property is read before the constructor has got to it. */
  readonly premature = new Set<int>();
  /** Where arrays get properties. */
  readonly adds = new Set<int>();
  /** Sums that go to who only looks at their bits. */
  readonly cut = new Set<int>();
  /** Where elements are put beyond the end. */
  readonly skips = new Set<int>();
  readonly blind = new Set<int>();
  readonly carriedOut = new Set<int>();
  readonly hasWorked = new Set<int>();
  /** Places in `kinds`, and from -1 down in `given`. */
  readonly gaps = new Set<int>();
  readonly returning = new Set<int>();
  readonly endless = new Set<int>();
  readonly cases = new Map<string, Case>();
  /** By the call that they have been made for. */
  readonly madeFor = new Map<string, Case>();
  readonly running: int[] = [];
}

const remarks = new Map<Code, Remarks>();

/** The outermost function that has been called, of those around it. */
const makers = new Map<Code, Code>();

function noteMaker(maker: Code, code: Code, depth: int): void {
  for (const inner of code.functions) {
    makers.set(inner, maker);
    if (depth > 0) noteMaker(maker, inner, depth - 1);
  }
}

function remarksOn(code: Code): Remarks {
  if (!remarks.has(code)) for (const k of code.constants) if (typeof k === "string" && k.length < 40) literals.add(k);
  if (!remarks.has(code)) remarks.set(code, new Remarks());
  return remarks.get(code)!;
}

/** A function, and what it is given. */
let running: Case | null = null;

function isBeingBuilt(v: JS): boolean {
  if (!(v instanceof PlainObject)) return false;
  const { builder, reached, outgrown } = traitsOf(v);
  return builder instanceof Case && builder.isRunning && reached.has(v.shape) && !outgrown.has(v.shape);
}

position.now = () => running?.here() ?? null;

class Case {
  readonly code: Code;
  readonly terrain: Terrain;
  private readonly remarks: Remarks;
  readonly number: int = ++cases;
  given: Samples[] = [];
  private counts = 0;
  readonly result = new Pool(false);
  /** By place among what is given: what has become of it, and what of it is returned. */
  private readonly becomes: Pool[] = [];
  private readonly passes: Pool[] = [];
  returns = false;
  private throws = false;
  private changesShapes = false;
  private isPending = false;
  isRunning = false;
  /** It takes a callback to get there, or it would have happened in place of what has. */
  isDoubtful = false;
  wasCutShort = false;
  private turn = 0;
  private hasJustRun = false;
  /** By position: what has been found there before it was ready. */
  private readonly early = new Map<int, Samples>();
  at = 0;
  private caller: Spot | null = null;
  /** It is called with one name after the other. */
  isInSequence = false;
  comesAfter: Key | null = null;
  private lastRound = -1;
  private runs = 0;
  /** For what takes up where the program has been. */
  start = 0;
  first: Frame | null = null;
  private readonly made = new Map<number, JS>();
  private readonly scopes = new Map<int, Scope>();
  private readonly co: Resumable;
  private base: u32 = 0;
  private count: u32 = 0;
  private waiting: Gc<Map<int, Frame>> = new Map<int, Frame>();
  private due: Gc<Set<int>> = new Set<int>();
  private hasReturned = false;
  private budget = 0;
  /** The loop that is gone through round by round, what has come round, and what has left it. */
  /** Up to where it does again what has really happened. */
  repeats = -1;
  private unrolled = -1;
  private cameRound: Frame | null = null;
  private wentOut: Gc<Untaken[]> = [];
  private readonly untaken: Untaken[] = [];
  private readonly left = new Set<int>();
  private readonly gone = new Map<int, Samples>();

  constructor(
    readonly fn: Closure,
    readonly isOnce: boolean,
    private readonly newTarget: JSObject | undefined,
  ) {
    this.code = fn.code;
    this.terrain = terrainOf(fn.code);
    allCases.push(this);
    this.remarks = remarksOn(fn.code);
    this.remarks.yielded = yielded.get(fn.code);
    this.co = new Resumable(fn, undefined, 0);
    this.co.isInPlace = true;
  }

  get(r: int): JS {
    return stack[this.base + r];
  }

  private put(r: int, v: JS): void {
    stack[this.base + r] = v;
  }

  here(): Spot {
    return new Spot(this.turn, this.at, this.terrain, this.caller);
  }

  happensOnce(pc: int): boolean {
    return this.isOnce && this.terrain.loop[pc] < 0;
  }

  /** What an instruction makes is the same object every time. */
  standIn(pc: int, v: JS): JS {
    if (v == null || isValue(v) || typeof v === "boolean" || v instanceof JSSymbol || isKnown(v)) return v;
    const isList = (v instanceof JSArray && !(v instanceof MatchArray)) || v instanceof Collection;
    const key = pc * 2 ** 24 + (isList ? 0 : v instanceof MatchArray ? 1 : sortOf(v));
    const before = this.made.get(key);
    if (before === undefined) {
      this.made.set(key, v);
      const t = traitsOf(v);
      t.isImagined = true;
      t.maker = this;
      isMadeAgain(v);
      t.isAlone = this.happensOnce(pc) && !makes(opAt(this.code, pc)) && v instanceof PlainObject;
      t.contents().grows = v instanceof JSArray && v.length === 0;
      t.hadHoles = v instanceof JSArray && v.length > 0 && metBy(v, 0) === Met.Hole;
      return v;
    }
    isMadeAgain(before);
    if (isList) {
      absorb(v, before);
    } else if (!(v instanceof PlainObject) && !(v instanceof Closure) && !(v instanceof TypedArray)) {
      if (v instanceof JSObject || v instanceof Iter) renew(before, v);
      else traitsOf(before).newest = v;
    }
    return before;
  }

  update(given: Samples[]): void {
    let isNews = (isFull && !notes ? this.lastRound !== round : this.lastRound < 0) || (this.counts & (1 << Math.min(given.length - 1, 30))) === 0;
    this.counts |= 1 << Math.min(given.length - 1, 30);
    for (let i = 0; i < Math.max(given.length, this.given.length); i++) {
      if (i < given.length && this.lastGiven.at(i) === given[i]) continue;
      const more = (i < given.length ? given[i] : NOTHING).givenTo(this, i);
      const isDiscerned = this.terrain.discerned.has(i);
      if (isDiscerned && i < given.length && given[i].owner === running) running?.terrain.discerned.add(given[i].place);
      if (i === this.given.length) {
        this.given.push(more.isWild ? UNKNOWN : this.lastRound < 0 || this.code.needsArguments ? more : more.or(NOTHING.givenTo(this, i)));
        this.becomes.push(new Pool(false));
        this.passes.push(new Pool(false));
      }
      const all = isDiscerned ? this.given[i].orButFunctions(more) : this.given[i].orTame(more);
      isNews ||= all !== this.given[i];
      this.given[i] = all;
    }
    this.hasJustRun = false;
    this.lastGiven = given.slice();
    this.calledIn = round;
    if (!isNews || (notes && this.lastRound >= 0)) return;
    if (this.lastRound === round && this.runs >= 2) return void (this.isDue = true);
    if (this.isRunning || nested > MOST_NESTED) putOff.add(this);
    else this.run();
  }

  private countedOn: Gc<Pool[]> = [];
  private lastGiven: Gc<Samples[]> = [];
  key = "";
  /** Of the one call that leads to it, or -1. */
  site: number = -1;

  isMoreOrLess(given: Samples[]): boolean {
    const last = this.lastGiven;
    return last.length === given.length && (given.every((g, i) => g.includes(last[i])) || given.every((g, i) => last[i].includes(g)));
  }

  private readonly unchanged: Unchanged[] = [];
  private ranAt = 0;
  private isDue = false;
  private calledIn = 0;
  private readonly stuck = new Set<int>();

  isInUse(since: int): boolean {
    return this.calledIn >= since && this.lastRound !== round;
  }

  breadth(): int {
    return this.given.reduce<int>((n, each) => n + each.values.length, 0);
  }

  isNew(): boolean {
    return this.lastRound < 0;
  }

  /** Something that it has counted on has changed. */
  isBehind(since: int): boolean {
    return Math.max(this.calledIn, this.lastRound) >= since && this.lastRound !== round && (this.isDue || this.countedOn.some(pool => pool.changedAt > this.ranAt));
  }

  /** False if it was not stuck. */
  release(since: int): boolean {
    if (this.stuck.size === 0 || this.lastRound < since) return false;
    for (const pc of this.stuck) this.remarks.released.add(pc);
    if (TELLS === "steps") for (const pc of this.stuck) console.error("released", round, this.code.name, lineAndColumn(this.code.source, sourcePosition(this.code, pc)), opAt(this.code, pc));
    return (this.isDue = true);
  }

  run(): void {
    const top = vm.top;
    this.count = Math.max(this.given.length - 1, 0);
    this.base = top + this.count;
    if (this.base + this.code.registers + 1024 > STACK_LIMIT) return;
    makeReady(this.base + this.code.registers + 64);
    setTop(this.base + this.code.registers);
    this.isRunning = true;
    this.runs = this.lastRound === round ? this.runs + 1 : 1;
    this.lastRound = round;
    nested++;
    this.remarks.running.push(familyOf(this.fn));
    const caller = running;
    if (caller !== null || this.turn === 0) [this.turn, this.caller] = [runs + 1, caller?.here() ?? null];
    running = this;
    const [outer, readByOuter, wasCutShort, changed] = [watch.run, watch.read, this.wasCutShort, this.changesShapes];
    watch.run = ++runs;
    watch.read = this.countedOn = [];
    this.ranAt = watch.clock;
    this.isDue = false;
    if (this.isPending) this.result.touch();
    this.isPending = false;
    this.stuck.clear();
    this.goThrough();
    if (this.wasCutShort !== wasCutShort || this.changesShapes !== changed) this.result.touch();
    this.remarks.builds ||= this.changesShapes;
    watch.run = outer;
    watch.read = readByOuter;
    running = caller;
    this.hasJustRun = true;
    nested--;
    this.remarks.running.pop();
    this.isRunning = false;
    setTop(top);
  }

  /** The call that it was in the middle of. */
  waitsFor: Case | null = null;
  calledAt = -1;
  /** Its loops were going when the input was read. The next round is like the first. */
  isOutermost = false;

  private goesOn(frame: Frame): Frame {
    if (this.calledAt < 0) return frame;
    const really = this.remarks.yielded?.get(this.calledAt);
    const all = (this.waitsFor?.result.samples ?? NONE).or(really === undefined ? NONE : gather(really.slice(), false));
    frame.registers[this.operand(this.calledAt, 1)] = all.isUnknown ? resultOfUnknown(this.code.at.calleeNames.get(this.calledAt) ?? "") : asFound(all);
    return frame;
  }

  private entry(): Frame {
    if (this.first !== null) return this.goesOn(this.first.copy());
    const code = this.code;
    const registers: Samples[] = [];
    for (let r = 0; r < code.registers + 4; r++) registers.push(r < code.parameters && r + 1 < this.given.length ? this.asUsed(-1 - r, this.given[r + 1]) : r < code.locals ? NOTHING : UNKNOWN);
    if (notes) {
      const o = code.observed!;
      const last = o.given.length - 1;
      for (let i = 0; i < last; i++) {
        if (code.needsArguments && i >= this.given.length) break;
        const samples = i >= this.given.length ? NOTHING : i > 0 && i <= code.parameters ? registers[i - 1] : this.given[i];
        for (const v of samples.values) noteGiven(o, i, v);
        if (samples.doubt === Doubt.Missing) noteGiven(o, i, undefined);
        if (samples.isUnknown) this.remarks.gaps.add(-1 - i);
        if (samples.isFull) noteShape(o, -1 - i, NO_SHAPE);
      }
      o.given[last] |= this.counts;
    }
    return new Frame(registers, this.given.slice(0, this.count + 1), this.fn.scope);
  }

  private goThrough(): void {
    this.waiting.clear();
    this.due.clear();
    this.left.clear();
    this.gone.clear();
    this.justChanged.clear();
    this.untaken.length = 0;
    this.wasCutShort = false;
    this.budget = 40 * this.code.starts.length + 200;
    this.hasReturned = false;
    this.waiting.set(this.start, this.entry());
    this.due.add(this.start);
    for (;;) {
      this.drain();
      const isWayOut = (u: Untaken): boolean => this.terrain.loop[u.from] >= 0 && !this.left.has(this.terrain.loop[u.from]) && !this.terrain.isIn(u.to, this.terrain.loop[u.from]);
      let at = this.untaken.findIndex(isWayOut);
      if (at < 0 && !this.hasReturned && this.first === null && !this.wasCutShort) at = this.untaken.findIndex(u => !this.waiting.has(u.to));
      if (at < 0 || this.budget <= 0) break;
      const [forced] = this.untaken.splice(at, 1);
      this.reach(forced.from, forced.to, forced.frame);
    }
    this.returns ||= this.budget <= 0;
  }

  private drain(): void {
    while (this.due.size > 0) {
      let pc = [...this.due].reduce<int>((least, each) => Math.min(least, each), 2147483647);
      this.due.delete(pc);
      const frame = this.waiting.get(pc)!.copy();
      while (pc >= 0 && this.budget-- > 0 && (notes ? heapLeft() < MOST_BYTES : steps < MOST_STEPS && heapLeft() < MOST_BYTES * 0.7)) {
        const next = this.visit(frame, (this.at = pc));
        this.hasReturned ||= next === RETURNED;
        if (next >= 0 && this.terrain.isTarget[next] !== 0) this.reach(pc, next, frame);
        pc = next >= 0 && this.terrain.isTarget[next] === 0 && !this.hasBeenHere(next) ? next : -1;
      }
    }
  }

  /** Properties are copied one by one. */
  private unroll(frame: Frame, pc: int, names: JS[], got: int, done: int): void {
    const { waiting, due } = this;
    const budget = this.budget;
    let at = frame;
    this.unrolled = this.terrain.loop[pc];
    this.wentOut = [];
    for (const name of names) {
      this.waiting = new Map<int, Frame>();
      this.due = new Set<int>();
      this.cameRound = null;
      this.set(at, pc, one(name));
      this.waiting.set(got, at.copy());
      this.due.add(got);
      this.drain();
      at = this.cameRound ?? at;
    }
    this.waiting = waiting;
    this.due = due;
    this.budget = budget;
    this.unrolled = -1;
    for (const out of this.wentOut) if (out.to !== done || out.from !== this.terrain.ends.get(this.terrain.loop[pc])) this.reach(out.from, out.to, out.frame);
    this.reach(pc, done, at);
  }

  private goesThroughNames(frame: Frame, pc: int, reads: Gc<int[]>): boolean {
    const loop = this.terrain.loop[pc];
    const lists = frame.registers[reads[0]].values;
    const names = lists.length === 1 && loop >= 0 && this.unrolled < 0 ? listed.get(lists[0]) : undefined;
    if (names === undefined || names.length === 0 || !this.terrain.copiesByName(pc)) return false;
    const end = this.terrain.ends.get(loop)!;
    if (notes) this.tryOut(frame.copy(), pc, Op.GetElem, reads);
    this.left.add(loop);
    this.unroll(frame, pc, names, this.terrain.after[pc], this.terrain.after[end]);
    return true;
  }

  /** What has happened once and for all does not happen again. */
  private hasBeenHere(pc: int): boolean {
    if (this.first === null || pc <= this.repeats || census.realCounts(this.code)[pc] === 0) return false;
    for (let loop = this.terrain.loop[this.start]; loop >= 0; loop = this.terrain.around(loop)) if (this.terrain.isIn(pc, loop)) return false;
    return true;
  }

  private reach(from: int, to: int, frame: Frame): void {
    if (to === this.unrolled) return void (this.cameRound === null ? (this.cameRound = frame.copy()) : this.cameRound.absorb(frame));
    if (this.unrolled >= 0 && !this.terrain.isIn(to, this.unrolled)) return void this.wentOut.push(new Untaken(from, to, frame.copy()));
    for (let loop = this.terrain.loop[from]; loop >= 0 && !this.terrain.isIn(to, loop); loop = this.terrain.around(loop)) this.left.add(loop);
    if (this.hasBeenHere(to) || (this.isOutermost && to <= from && to <= this.start && this.terrain.isIn(this.start, to))) return;
    this.terrain.noteWay(from, to);
    const known = this.waiting.get(to);
    if (known === undefined) this.waiting.set(to, frame.copy());
    if (known === undefined || known.absorb(frame)) this.due.add(to);
  }

  private leave(frame: Frame, value: Samples): int {
    if (!this.returns) progress.news++;
    if (!this.returns) this.result.touch();
    this.returns = true;
    for (let i = 0; i < Math.min(frame.given.length, this.becomes.length); i++) this.becomes[i].add(frame.given[i]);
    if (value.owner === this && value.place < this.passes.length) this.passes[value.place].add(value);
    else this.result.add(value);
    return RETURNED;
  }

  /** So many calls further out somebody is prepared for it to throw. */
  private caught = 0;
  private readonly thrown = new Pool(false);

  private caughtAt(pc: int): int {
    return this.code.handlers.length > 0 && !this.happensOnce(pc) && this.terrain.catches(pc) ? CALLS_TO_CATCH : this.caught;
  }

  private hurl(frame: Frame, pc: int, value: Samples): void {
    const handler = handlerFor(this.code, pc);
    if (handler < 0) return this.thrown.add(value);
    const there = frame.copy();
    there.registers[this.code.handlers[handler + 3] & 0xffff] = value;
    this.reach(pc, this.code.handlers[handler + 2], there);
  }

  private passOn(frame: Frame, pc: int, calls: Call[]): void {
    const caught = this.caughtAt(pc);
    if (caught === 0) return;
    let all = NONE;
    for (const { to } of calls) {
      if (to.caught < caught - 1) progress.news++;
      to.caught = Math.max(to.caught, caught - 1);
      all = all.or(to.thrown.samples);
    }
    if (all === NONE && (waits || caught < CALLS_TO_CATCH)) return;
    this.hurl(frame, pc, all === NONE ? someError() : all);
  }

  /** Only what is bound to be thrown is followed. */
  private raise(frame: Frame, pc: int, isBound: boolean): int {
    const { handlers } = this.code;
    const handler = handlerFor(this.code, pc);
    let from = handler < 0 ? this.start : Math.max(handlers[handler], this.start);
    for (let i = 2; i < handlers.length; i += 4) if (handlers[i] > from && handlers[i] <= pc && this.waiting.has(handlers[i])) from = handlers[i];
    if (!isBound && this.terrain.canBeAvoided(pc, from)) return -1;
    if (handler < 0) {
      if (!this.throws) this.result.touch();
      this.throws = true;
      return -1;
    }
    const caught = frame.copy();
    caught.registers[handlers[handler + 3] & 0xffff] = someError();
    this.reach(pc, handlers[handler + 2], caught);
    return -1;
  }

  /** What happens to the object here has happened by the time that somebody else finds it, or else the caller finds out. */
  private getsReady(frame: Frame, o: JS): boolean {
    return o instanceof PlainObject && isYoung(o, frame.given.some(g => g.values.includes(o)) ? -1 : 0);
  }

  /** What a generator returns is among its keys. */
  private finish(frame: Frame, value: Samples): int {
    if (!this.made.has(-1)) return this.leave(frame, value);
    traitsOf(this.made.get(-1)).contents().keys.add(value);
    return this.leave(frame, one(this.made.get(-1)));
  }

  /** What `v` is like afterwards, or null if it has not changed. */
  /** Nobody knows so far what it would make of one of these objects. */
  hasYetToSee(given: Samples[]): boolean {
    if (this.isPending && !this.returns) return true;
    if (!this.changesShapes || !(this.isDue || this.isPending || putOff.has(this))) return false;
    const isSeen = (v: JS, i: int): boolean => !canBeCopied(v) || this.becomes[i].samples.values.some(m => m instanceof PlainObject && descends(m.shape, v.shape));
    return given.some((g, i) => i < this.becomes.length && !g.isFound && g.values.length <= 8 && !g.values.every(v => isSeen(v, i)));
  }

  private fateOf(place: int, v: JS, isFound: boolean, isLate: boolean): Samples | null {
    if (place >= this.becomes.length || !this.changesShapes || !canBeCopied(v)) return null;
    const like = this.becomes[place].samples.core.descendantsOf(v.shape);
    if (like.length === 0 || (like.length === 1 && like[0].shape === v.shape)) return null;
    const own: Gc<PlainObject[]> = like.filter(m => traitsOf(m) === traitsOf(v));
    const models = own.length > 0 ? own : like;
    if (models.every(m => m.shape === v.shape)) return null;
    const stays = models.some(m => m.shape === v.shape);
    if (isFound && (isLate || stays)) remains(v);
    const isCertain = (m: JS): boolean => own.length === 0 || (!this.hasJustRun && !this.given[place].values.includes(m));
    return gather(
      models.map<JS>(m => (m.shape === v.shape ? v : advanced(v, reborn(m, v), isLate || stays, isFound, isCertain(m)))),
      true,
    );
  }

  /** Brings the frame of the caller up to date. */
  conclude(caller: Case, given: Samples[], frame: Frame, constructs: boolean): Samples {
    const after = given.slice();
    for (let i = 0; i < given.length; i++) {
      if (!this.changesShapes || i >= this.becomes.length) continue;
      const since = this.becomes[i].samples;
      if (this.unchanged.at(i)?.given === given[i] && this.unchanged[i].becomes === since && this.unchanged[i].stamp === stamp()) continue;
      const fates: Gc<Map<JS, Samples>> = new Map<JS, Samples>();
      for (const v of given[i].values) {
        const fate = this.fateOf(i, v, given[i].isFound, given[i].isFound && this.changesShapes && !caller.getsReady(frame, v));
        if (fate !== null) fates.set(v, fate);
      }
      frame.replaceAll(fates);
      caller.changesShapes ||= fates.size > 0;
      for (let k = 0; k < after.length && fates.size > 0; k++) after[k] = after[k].replaceAll(fates);
      while (this.unchanged.length <= i) this.unchanged.push(new Unchanged(NONE, NONE, 0));
      if (fates.size === 0 && given[i].values.length > 5) this.unchanged[i] = new Unchanged(given[i], since, stamp());
    }
    let result = this.result.samples;
    for (let i = 0; i < Math.min(after.length, this.passes.length); i++) {
      const passed = this.passes[i].samples;
      if (!passed.isUnknown) result = result.or(after[i].only(v => v instanceof JSObject || passed.sorts.includes(sortOf(v))));
    }
    if (!constructs) return result;
    const objects = result.only(v => v instanceof JSObject);
    return objects.values.length === result.values.length && !result.isUnknown ? objects : objects.or(after[0].only(v => v instanceof JSObject));
  }

  resultFor(given: Samples[]): Samples {
    let result = this.result.samples;
    for (let i = 0; i < Math.min(given.length, this.passes.length); i++) if (!this.passes[i].samples.isUnknown) result = result.or(given[i]);
    return result;
  }

  // ── instructions ──

  private readonly excerpts: Frame[] = [];

  /** It only has these registers right. */
  private excerpt(which: int, frame: Frame, reads: int[]): Frame {
    while (this.excerpts.length <= which) this.excerpts.push(frame.copy());
    const made = this.excerpts[which];
    for (const r of reads) made.registers[r] = frame.registers[r];
    made.given.length = 0;
    made.given.push(...frame.given);
    made.scope = frame.scope;
    return made;
  }

  private operand(pc: int, k: int): int {
    return this.code.ops[pc + k];
  }

  private choose(frame: Frame, reads: int[], i: int): void {
    const first = reads.length === 2 ? frame.registers[reads[0]].values.length : 0;
    const isProduct = first > 0 && first * frame.registers[reads[1]].values.length <= 16;
    for (let k = 0; k < reads.length; k++) this.put(reads[k], frame.registers[reads[k]].at(isProduct && k === 1 ? Math.floor(i / first) : i));
    for (let k = 0; k < this.count; k++) stack[this.base - this.count + k] = frame.given[k + 1].at(i);
  }

  private combinations(frame: Frame, reads: int[]): int {
    const sizes = reads.map<int>(r => Math.max(frame.registers[r].values.length, 1));
    return sizes.length === 2 && sizes[0] * sizes[1] <= 16 ? sizes[0] * sizes[1] : Math.max(1, ...sizes);
  }

  private triesAll(frame: Frame, reads: int[]): boolean {
    const R = frame.registers;
    return reads.filter(r => !R[r].isConstant).length <= 1 || (reads.length === 2 && this.combinations(frame, reads) === R[reads[0]].values.length * R[reads[1]].values.length);
  }

  private lookAt(frame: Frame, pc: int): void {
    look(this.fn, pc, windowAt(stack, this.base), (vm.depth + 1) & 0xffff, frame.given[0].at(0), new Args(this.base - this.count, this.count));
    rearm();
  }

  /** Without carrying it out. */
  private note(frame: Frame, pc: int, reads: int[]): void {
    if (!notes) return;
    for (let i = 0; i < this.combinations(frame, reads); i++) {
      this.choose(frame, reads, i);
      this.lookAt(frame, pc);
    }
    this.noteGaps(frame, pc);
  }

  private noteGaps(frame: Frame, pc: int): void {
    const o = this.code.observed!;
    for (let k = 1; k < Math.min(o.sizes[pc], 6); k++) {
      const there = isRegister(opAt(this.code, pc), k) ? frame.registers.at(this.operand(pc, k)) : undefined;
      if (there?.isUnknown === true) this.remarks.gaps.add(pc + k);
      if (there?.doubt === Doubt.Missing && (k > 1 || !writesFirst(opAt(this.code, pc)))) o.kinds[pc + k] |= o.bitsFor(undefined);
    }
  }

  private carryOut(step: Step): JS {
    const outer = current;
    current = step;
    if ((looksAtClock = (looksAtClock + 1) & 1023) === 0 && performance.now() > endsAt) steps = MOST_STEPS;
    steps++;
    this.remarks.steps++;
    byOp[opAt(this.code, step.pc)]++;
    if (TELLS !== "1") this.remarks.stepsAt.set(step.pc, (this.remarks.stepsAt.get(step.pc) ?? 0) + 1);
    if (TELLS === "trace") console.error(this.code.name, lineAndColumn(this.code.source, sourcePosition(this.code, step.pc & 0xfffffff)), step.pc, opAt(this.code, step.pc));
    this.co.scope = step.frame.scope;
    this.co.pc = step.pc + 1;
    takeUnusual();
    foresight.isUnsure = !notes || step.reads.some(r => isOneOfSeveral(this.get(r), step.frame.registers[r]));
    const result = attempt<JS>(
      () => {
        if (isCall(opAt(this.code, step.pc)) && step.reads.some(r => isEndless(this.get(r)))) throwRange("");
        const self = step.frame.given[0].at(0);
        setTop(this.base);
        const value = interpreter.run(this.fn, self, new Args(this.base - this.count, this.count), this.newTarget, this.co);
        setTop(this.base + this.code.registers);
        return value;
      },
      () => void (step.hasThrown = true),
    );
    rearm();
    current = outer;
    step.isEventful ||= takeUnusual() && !observing.excuses;
    observing.excuses = false;
    step.hasThrown ||= step.next >= 0 && !this.terrain.successors(step.pc).includes(step.next);
    if (!step.hasThrown) this.remarks.hasWorked.add(step.pc);
    if (notes && !step.hasThrown) this.remarks.carriedOut.add(step.pc);
    if (notes && !step.hasThrown && step.isEventful) this.code.observed!.kinds[step.pc] |= EVENTFUL;
    return result;
  }

  private stepAt(frame: Frame, pc: int, reads: Gc<int[]>): Step {
    return new Step(this, frame, pc, (vm.depth + 1) & 0xffff, reads);
  }

  private withEarly(pc: int, found: Samples): Samples {
    const young = notes ? NONE : found.only(v => v instanceof PlainObject && isYoung(v));
    if (!young.isUnknown) this.early.set(pc, (this.early.get(pc) ?? NONE).or(young));
    return young.isUnknown && this.early.has(pc) ? found.or(this.early.get(pc)!) : found;
  }

  /** What is computed from a property that is not there yet is no number. Otherwise it is there, in spite of appearances. */
  private asNumber(pc: int, found: Samples): Samples {
    if (!this.remarks.premature.has(pc)) return found.values.every(v => v === undefined) ? numbersNamed(this.code.caches[this.operand(pc, 3)].key, found) : found;
    if (notes) this.code.observed!.kinds[pc] |= this.code.observed!.bitsFor(undefined);
    return found.only(v => v !== undefined).or(NUMBERS);
  }

  /** The program knows better. */
  private asUsed(pc: int, value: Samples): Samples {
    if (value.has(PART) && value.has(WHOLE) && this.terrain.isIndex(pc)) return this.asUsed(pc, value.only(v => v !== PART));
    if (value.has(LARGE) && value.has(WHOLE) && pc >= 0 && !isBetween(opAt(this.code, pc), Op.Add, Op.Dec) && this.terrain.isIndex(pc)) return this.asUsed(pc, value.only(v => v !== LARGE));
    if (value.doubt === Doubt.Undefined && pc >= 0 && isCall(opAt(this.code, pc)) && this.isTested(pc)) return value.withDoubt(Doubt.None).or(NOTHING);
    if (value === NONE || (!value.isUnknown && value.values.every(v => typeof v === "number"))) return value;
    const use = this.terrain.useOf(pc);
    if (use === Use.Adds && value.values.some(isValue)) return value.only(v => v != null);
    if (!isNumeric(use)) return value;
    if (value.isUnknown) return (use & Use.Computes) === 0 || (use & Use.Counts) !== 0 ? INTEGERS : value;
    if (!value.values.some(v => typeof v === "number")) return value;
    const next = pc >= 0 && isCall(opAt(this.code, pc)) ? this.terrain.after[pc] : -1;
    if (next >= 0 && opAt(this.code, next) === Op.OrI && this.operand(next, 2) === this.operand(pc, 1)) return value.only(v => typeof v === "number" || v === undefined);
    return value.only(v => typeof v === "number" || typeof v === "bigint" || (typeof v === "string" && pc >= 0 && opAt(this.code, pc) === Op.GetProp) || ((use & Use.Tests) !== 0 && (v == null || typeof v === "boolean")));
  }

  private set(frame: Frame, pc: int, found: Samples): int {
    const really = found.isUnknown ? this.remarks.yielded?.get(pc) : undefined;
    const value = really !== undefined ? asFound(gather(really.slice(), false)) : this.asUsed(pc, found.isFound ? this.withEarly(pc, found) : found);
    if (TELLS?.includes(":") === true && TELLS === lineAndColumn(this.code.source, sourcePosition(this.code, pc & 0xfffffff))) console.error("round", round, "case", this.number, "pc", pc, value.describe());
    if (TELLS === "wild" && value.isWild && !frame.registers.some(r => r.isWild) && !this.remarks.told.has(pc)) {
      this.remarks.told.add(pc);
      console.error("wild", round, this.code.name, lineAndColumn(this.code.source, sourcePosition(this.code, pc & 0xfffffff)), opAt(this.code, pc), value.describe().slice(0, 200));
    }
    if (value === NONE && this.waitsAt(pc)) return this.cutShort();
    frame.overwrite(this.operand(pc, 1));
    frame.registers[this.operand(pc, 1)] = value === NONE && !this.isOnlyStored(pc) ? UNKNOWN : value.values.length > 8 && this.remarks.steps > 200000 + 800 * this.code.starts.length ? value.vague() : value;
    if (!notes) return this.terrain.after[pc];
    const o = this.code.observed!;
    const kinds = value.values.reduce<int>((all, v) => all | o.bitsFor(v), value.doubt === Doubt.Missing ? o.bitsFor(undefined) : 0);
    o.kinds[pc] |= kinds;
    if (opAt(this.code, pc) === Op.GetElem) this.remarks.elements.set(pc, (this.remarks.elements.get(pc) ?? 0) | kinds);
    if (value.isUnknown) this.remarks.gaps.add(pc);
    const candidate = o.settled.get(pc);
    if (candidate !== undefined) candidate.isWrong ||= !value.isExact || value.values.length !== 1 || value.values[0] !== candidate.value;
    return this.terrain.after[pc];
  }

  /** An element, which goes into a property. */
  private isOnlyStored(pc: int): boolean {
    const next = this.terrain.after[pc];
    return opAt(this.code, pc) === Op.GetElem && opAt(this.code, next) === Op.SetProp && this.operand(next, 3) === this.operand(pc, 1) && this.operand(pc, 1) >= this.code.locals;
  }

  /** For what may yet turn up. */
  private waitsAt(pc: int): boolean {
    if (!waits || this.remarks.released.has(pc)) return false;
    this.stuck.add(pc);
    return true;
  }

  private cutShort(): int {
    this.wasCutShort = true;
    return -1;
  }

  private visit(frame: Frame, pc: int): int {
    const code = this.code;
    const op = opAt(code, pc);
    const reads = this.terrain.reads(pc);
    const R = frame.registers;
    for (let k = 0; k < reads.length; k++) if (op >= Op.InitProp || op === Op.RestoreScope || op === Op.DerefImport || op === Op.PrivateIn) R[reads[k]] = R[reads[k]].only(v => suits(op, k, v));
    if (notes && (op === Op.ArraySpread || op === Op.IterRest || op === Op.CallApply)) noteLengthOf(code, pc, R[reads.at(-1)!]);
    if (isBetween(op, Op.JTrue, Op.Switch) || op === Op.JNotRest || op === Op.JNotCount) return this.branch(frame, pc, op, reads);
    if (notes && !writesFirst(op) && reads.at(0) === this.operand(pc, 1) && isRegister(op, 1)) for (const v of R[reads[0]].values) code.observed!.kinds[pc] |= code.observed!.bitsFor(v);
    if (!isCall(op) && op !== Op.SetProp) return this.visitOther(frame, pc, op, reads);
    const objects = reads.slice(0, 7).map(r => R[r]);
    frame.replaced.length = 0;
    const next = isCall(op) ? this.call(frame, pc, op, reads) : this.tryOut(frame, pc, op, reads);
    for (let k = 0; k < objects.length && frame.replaced.length > 0; k++) {
      const path = this.terrain.source.get(pc * 8 + k);
      const now = frame.replaced.reduce<Samples>((all, by) => all.replaceAll(by), objects[k]);
      if (path?.register === -1 && now !== objects[k]) frame.narrowed = [new Narrowed(path, now), ...frame.narrowed.filter(n => n.path !== path).slice(0, 5)];
    }
    return next;
  }

  private visitOther(frame: Frame, pc: int, op: Op, reads: Gc<int[]>): int {
    const code = this.code;
    const a = this.operand(pc, 1);
    const after = this.terrain.after[pc];
    const R = frame.registers;
    if (op === Op.ForInNext || op === Op.IterNext || op === Op.IterNextPair) return this.advance(frame, pc, op, reads);
    if (op === Op.Inner) return this.inner(frame, pc, this.operand(pc, 2) as Inner, reads);
    if (isBetween(op, Op.Add, Op.Ge)) this.guessOperands(frame, op, reads);
    this.guessIntegers(frame, pc, op, reads);
    if (op === Op.GetProp && R[reads[0]].values.length > 5) return this.lookUp(frame, pc, reads);
    if (op === Op.GetElem && this.goesThroughNames(frame, pc, reads)) return -1;
    if (!this.needsNoTrial(op)) return this.tryOut(frame, pc, op, reads);
    this.note(frame, pc, reads);
    switch (op) {
      case Op.Mov: {
        const d = frame.derivedIn(reads[0]);
        const next = this.set(frame, pc, R[reads[0]]);
        if (d !== undefined) frame.derive(new Derived(a, d.source, d.path, d.from, d.each, d.parent));
        return next;
      }
      case Op.StrictThis:
        return this.set(frame, pc, frame.given[0]);
      case Op.This:
        return this.set(frame, pc, frame.given[0].values.some(v => v == null) ? frame.given[0].only(v => v != null).or(one(realm.global)) : frame.given[0]);
      case Op.Callee:
        return this.set(frame, pc, one(this.fn));
      case Op.CheckTDZ:
        R[a] = R[a].only(v => v !== TDZ);
        return after;
      case Op.RequireCoercible:
        R[a] = R[a].only(v => v != null);
        return after;
      case Op.GetScoped0:
        return this.set(frame, pc, this.narrowedAt(frame, pc) ?? this.read(frame, pc, 0, this.operand(pc, 2)));
      case Op.GetScoped1:
        return this.set(frame, pc, this.narrowedAt(frame, pc) ?? this.read(frame, pc, 1, this.operand(pc, 2)));
      case Op.GetScoped:
        return this.set(frame, pc, this.narrowedAt(frame, pc) ?? this.read(frame, pc, this.operand(pc, 2), this.operand(pc, 3)));
      case Op.GetScopedWide:
        return this.set(frame, pc, this.read(frame, pc, this.operand(pc, 2), positionAt(code, pc + 3)));
      case Op.GetImport: {
        const it = code.imports[this.operand(pc, 2)];
        return this.set(frame, pc, variable(scopesByVariables.get(it.vars) ?? null, it.vars[it.index], it.index, waits && !this.remarks.released.has(pc)));
      }
      case Op.ImportCall: {
        const promise = this.standIn(pc, newPromise());
        traitsOf(promise).contents().add(this.load(R[reads[0]], name => importAtOnce(code.source, name)));
        return this.set(frame, pc, one(promise));
      }
      case Op.SetScoped0:
        this.write(frame, 0, a, R[reads[0]]);
        return after;
      case Op.SetScoped:
        this.write(frame, a, this.operand(pc, 2), R[reads[0]]);
        return after;
      case Op.SetScopedWide:
        this.write(frame, this.operand(pc, 2), positionAt(code, pc + 3), R[a]);
        return after;
      case Op.Changes:
        if (!this.happensOnce(pc) || !R[reads[0]].isConstant) for (let i = 0; i < 2; i++) this.note(frame, pc, reads);
        return after;
      case Op.PushScope:
        frame.scope = this.scopeAt(frame, pc);
        return after;
      case Op.PopScope:
        frame.scope = frame.scope.parent!;
        return after;
      case Op.SaveScope:
        return this.set(frame, pc, one(frame.scope));
      case Op.RestoreScope:
        if (!R[a].isUnknown) frame.scope = R[a].values[0] as Scope;
        return after;
      case Op.Jump: {
        const to = positionAt(code, pc + 1);
        if (to > pc && this.terrain.loop[to] === after && !this.hasBeenHere(to)) return this.enterLoop(frame, to);
        this.reach(pc, to, frame);
        return -1;
      }
      case Op.DerivedResult:
        return this.set(frame, pc, R[reads[0]].has(undefined) ? R[reads[0]].only(v => v !== undefined).or(R[reads[1]]) : R[reads[0]]);
      case Op.Return:
        return this.finish(frame, R[a]);
      case Op.ReturnUndefined:
        return this.finish(frame, NOTHING);
      case Op.Throw:
      case Op.ThrowError:
        this.hurl(frame, pc, op === Op.Throw ? R[a] : someError());
        return this.raise(frame, pc, false);
      case Op.Fail:
        return -1;
      case Op.ArgumentCount:
        return this.set(frame, pc, one(this.count));
      case Op.RestLength:
        return this.set(frame, pc, R[reads[0]].has(undefined) ? one(Math.max(this.count - code.parameters, 0)) : INTEGERS);
      case Op.ArgumentAt:
        return this.set(frame, pc, this.argumentsAt(frame, R[reads[0]], R[reads[0]].isConstant ? 0 : this.terrain.leastIndex(pc, reads[0])));
      case Op.RestAt:
        return this.set(frame, pc, R[reads[0]].has(undefined) ? this.argumentsAt(frame, R[reads[1]], code.parameters) : contentsOf(R[reads[0]].at(0)));
      case Op.RestInto:
        for (let i = 0; i < this.operand(pc, 2); i++) R[a + i] = frame.given.at(1 + code.parameters + i) ?? NOTHING;
        return this.set(frame, pc, R[a]);
      case Op.InitialYield:
        if (code.isProgram) return after;
        if (notes && !code.neverYields) code.observed!.kinds[pc] |= EVENTFUL;
        if (!this.made.has(-1)) this.made.set(-1, newGenerator(this.fn, newResumable(this.fn, undefined, code.registers), code.kind));
        this.leave(frame, one(this.made.get(-1)));
        return after;
      case Op.Yield:
      case Op.YieldResult:
        if (this.made.has(-1)) traitsOf(this.made.get(-1)).contents().add(R[reads[0]]);
        R[a + 1] = this.made.has(-1) ? modesOf(this.made.get(-1)).samples : one(0);
        return this.set(frame, pc, NOTHING);
      case Op.IterClose:
        for (const it of R[a].values) if (generatorIn(it) !== null) modesOf(generatorIn(it)).add(one(Mode.Return));
        return after;
      case Op.Delegates:
        for (const f of R[reads[0]].values) if (f instanceof Closure && f.code.pending !== null) compile(f.code, f.code.pending);
        return this.set(frame, pc, gather(R[reads[0]].values.map<JS>(canRunAtOnce), true));
      case Op.StepInner:
        return this.stepInner(frame, pc, reads);
      case Op.Await:
      case Op.Wait:
        if (notes) code.observed!.kinds[pc] |= EVENTFUL;
        R[a + 1] = this.caughtAt(pc) === CALLS_TO_CATCH ? gather([Mode.Next, Mode.Throw], true) : one(0);
        return this.set(frame, pc, awaited(R[reads[0]]));
      case Op.Fulfil:
        for (const promise of R[a].values) traitsOf(promise).contents().add(awaited(R[reads[1]]));
        return this.leave(frame, R[a]);
      default:
        return writesFirst(op) ? this.set(frame, pc, UNKNOWN) : after;
    }
  }

  /** It goes round once at least. */
  private enterLoop(frame: Frame, test: int): int {
    const outer = this.entered;
    this.entered = this.terrain.loop[test];
    let pc = test;
    do {
      const from = pc;
      pc = this.visit(frame, pc);
      if (pc >= 0 && this.terrain.isTarget[pc] !== 0) this.reach(from, pc, frame);
    } while (pc >= 0 && this.terrain.isTarget[pc] === 0);
    this.entered = outer;
    return pc === RETURNED ? pc : -1;
  }

  private entered = -1;
  private readonly costly = new Map<int, Samples>();
  private readonly justChanged = new Set<JSObject>();

  private needsNoTrial(op: Op): boolean {
    if (op === Op.Mov || op === Op.Jump || op === Op.GetImport || op === Op.BindThis || op === Op.DerivedResult || op === Op.ImportCall) return true;
    if (isBetween(op, Op.CheckTDZ, Op.Callee) || (isBetween(op, Op.GetScoped0, Op.RestoreScope) && op !== Op.PushWith)) return true;
    if (isBetween(op, Op.RestLength, Op.RestInto) || op === Op.ArgumentCount || op === Op.ArgumentAt || isBetween(op, Op.Return, Op.RequireObject)) return true;
    if (op === Op.IterClose || op === Op.IterCloseQuietly || (isBetween(op, Op.Yield, Op.YieldResult) && op !== Op.Async)) return true;
    return op >= Op.Debugger;
  }

  private read(frame: Frame, pc: int, hops: int, i: int): Samples {
    const scope = up(frame.scope, hops);
    const own = frame.cells.at(this.cellOf(scope, i)) ?? NONE;
    if (own !== NONE && isOnlyAssignedBy(this, scope, i)) return own;
    return variable(scope, scope.vars[i], i, waits && !this.remarks.released.has(pc));
  }

  private narrowedAt(frame: Frame, pc: int): Samples | undefined {
    const path = frame.narrowed.length === 0 ? undefined : this.terrain.yielded.get(pc);
    return frame.narrowed.find(n => n.path === path)?.value;
  }

  /** After the result has been set. */
  private relate(frame: Frame, pc: int, reads: int[], k: int, from: Samples, each: Gc<Samples[]>, parent: Derived | undefined): void {
    if (each.length === from.values.length && each.some(other => other !== each[0])) frame.derive(new Derived(this.operand(pc, 1), reads[k], this.terrain.source.get(pc * 8 + k), from, each, parent));
  }

  private write(frame: Frame, hops: int, i: int, value: Samples): void {
    frame.narrowed = NOT_NARROWED;
    const scope = up(frame.scope, hops);
    assign(this, scope, i, value);
    scopesByVariables.set(scope.vars, scope);
    if ([...this.scopes.values()].includes(scope)) {
      while (frame.cells.length <= this.cellOf(scope, i)) frame.cells.push(NONE);
      frame.cells[this.cellOf(scope, i)] = value;
    }
    if (!value.isUnknown) scope.vars[i] = value.values[0];
    else if (scope.vars[i] === TDZ) scope.vars[i] = BLANK;
  }

  private readonly cells = new Map<number, int>();

  private cellOf(scope: Scope, i: int): int {
    const key = sortOf(scope) * 65536 + i;
    if (!this.cells.has(key)) this.cells.set(key, this.cells.size);
    return this.cells.get(key)!;
  }

  private scopeAt(frame: Frame, pc: int): Scope {
    if (!this.scopes.has(pc)) {
      const step = this.stepAt(frame, pc, []);
      this.carryOut(step);
      this.scopes.set(pc, step.scope!);
      traitsOf(step.scope).isImagined = true;
      const info = this.code.constants[this.operand(pc, 1)] as ScopeInfo;
      if (!this.happensOnce(pc) && info.made < 2) tally(info);
    }
    return this.scopes.get(pc)!;
  }

  private argumentsAt(frame: Frame, index: Samples, from: int): Samples {
    const i = index.at(0);
    if (index.isConstant && isInt32(i)) return frame.given.at(1 + from + Math.max(i, 0)) ?? NOTHING;
    return frame.given.slice(1 + from).reduce<Samples>((all, each) => all.or(each), NONE).or(this.count > from ? NONE : NOTHING);
  }

  /** What is computed with is a number. */
  private guessOperands(frame: Frame, op: Op, reads: int[]): void {
    const R = frame.registers;
    const goesByOther = op === Op.Add || op >= Op.Lt;
    for (let k = 0; k < reads.length; k++) {
      const r = reads[k];
      if (op <= Op.BitNot) R[r] = withinBounds(R[r]);
      if (!goesByOther && op <= Op.BitNot) R[r] = R[r].only(v => !(v instanceof JSArray));
      if (!goesByOther && op <= Op.BitNot && R[r].values.some(v => typeof v === "number")) R[r] = R[r].only(v => typeof v === "number" || typeof v === "bigint" || (typeof v === "boolean" && isBitwise(op)) || (v === undefined && op === Op.OrI));
      if (!R[r].isUnknown || (op >= Op.Not && op !== Op.ToNumber && op !== Op.ToNumeric && op < Op.Lt)) continue;
      R[r] = goesByOther ? R[reads[1 - k]].only(isValue).vague() : isBitwise(op) || isBetween(op, Op.AddI, Op.Dec) || op === Op.ToNumeric ? INTEGERS : NUMBERS;
    }
  }

  /** What an index is computed from is an integer. */
  private guessIntegers(frame: Frame, pc: int, op: Op, reads: int[]): void {
    const R = frame.registers;
    const isNumber = (s: Samples): boolean => s.values.some(v => isInt32(v)) && s.values.every(v => typeof v === "number" || v == null);
    if (!(isBetween(op, Op.Add, Op.Mul) || isBetween(op, Op.AddI, Op.MulI)) || !reads.every(r => isNumber(R[r])) || !this.terrain.isIndex(pc)) return;
    for (const r of reads) R[r] = R[r].only(v => isInt32(v)).withDoubt(Doubt.None);
  }

  private isUndecided(op: Op, x: JS, y: JS, isExact: boolean, isFull: boolean): boolean {
    if (op === Op.JInstanceOf || op === Op.JNotInstanceOf || op === Op.InstanceOf) return isFull;
    if (op === Op.In && typeof x === "string" && y instanceof JSArray) return false;
    if (x instanceof JSObject && y instanceof JSObject && !isBetween(op, Op.In, Op.PrivateIn)) return isFull || (traitsOf(x) === traitsOf(y) && standsForMany(x)) || (x !== y && isAlike(x, y));
    if (isExact || isBetween(op, Op.JNullish, Op.JNeNull) || op === Op.JTypeOf || op === Op.JNotTypeOf) return false;
    if (op === Op.JTrue || op === Op.JFalse || op === Op.Not) return isValue(x) && !(x instanceof JSSymbol);
    const asksForSame = isBetween(op, Op.JEq, Op.JStrictNe) || isBetween(op, Op.JStrictEqI, Op.JStrictNeK) || isBetween(op, Op.Eq, Op.StrictNe) || op === Op.StrictEqI || op === Op.StrictNeI;
    if (!asksForSame) return true;
    if (x instanceof JSObject && y instanceof JSObject) return false;
    return isValue(x) && isValue(y) && (typeof x === typeof y || op === Op.JEq || op === Op.JNe || op === Op.Eq || op === Op.Ne);
  }

  private otherSide(pc: int, op: Op, reads: int[]): JS {
    if (op === Op.JStrictEqK || op === Op.JStrictNeK) return this.code.constants[this.operand(pc, 2)];
    return reads.length > 1 ? this.get(reads[1]) : (this.operand(pc, op === Op.StrictEqI || op === Op.StrictNeI ? 3 : 2) << 16) >> 16;
  }

  private branch(frame: Frame, pc: int, op: Op, reads: Gc<int[]>): int {
    const R = frame.registers;
    if (isBetween(op, Op.JLt, Op.JNGe)) this.guessOperands(frame, Op.Lt, reads);
    if ((isBetween(op, Op.JLtI, Op.JNGeI) || isBetween(op, Op.JAnd, Op.Switch)) && R[reads[0]].isUnknown) R[reads[0]] = INTEGERS;
    const ways = this.terrain.successors(pc);
    const going = ways.map<Gc<JS[]>>(() => []);
    const size = reads.length > 0 ? R[reads[0]].values.length : 1;
    const goes = new Uint8Array(ways.length * size);
    const isBlind = reads.some(r => R[r].isUnknown);
    const isExact = reads.every(r => R[r].isExact && !(R[r].isFound && goesByOrder(op))) && this.triesAll(frame, reads);
    const isFull = reads.some(r => R[r].isFull);
    const mayBeOther = reads.some(r => R[r].doubt === Doubt.Anything);
    if (isBlind) this.note(frame, pc, reads);
    const alike = new Map<JS, int>();
    const goesByClass = (op === Op.JInstanceOf || op === Op.JNotInstanceOf) && R[reads[1]].values.length === 1;
    for (let i = 0; !isBlind && i < this.combinations(frame, reads); i++) {
      this.choose(frame, reads, i);
      const x = reads.length > 0 ? this.get(reads[0]) : undefined;
      const isOpen = reads.length > 0 && op !== Op.JNotRest && this.isUndecided(op, x, this.otherSide(pc, op, reads), isExact, isFull);
      const step = this.stepAt(frame, pc, reads);
      const likeness: JS = !(x instanceof PlainObject) ? undefined : reads.length === 1 ? null : goesByClass ? x.shape.proto : undefined;
      if (goesByOrder(op) && reads.some(r => this.get(r) instanceof JSArray)) continue;
      if (!notes && !isOpen && (op === Op.JStrictEqK || op === Op.JStrictNeK)) step.next = (x === this.otherSide(pc, op, reads)) === (op === Op.JStrictEqK) ? this.terrain.targets(pc)[0] : this.terrain.after[pc];
      else if (!notes && !isOpen && (op === Op.JTrue || op === Op.JFalse) && x instanceof PlainObject) step.next = op === Op.JTrue ? this.terrain.targets(pc)[0] : this.terrain.after[pc];
      else if (!isOpen && alike.has(likeness)) step.next = alike.get(likeness)!;
      else if (notes || !isOpen) this.carryOut(step);
      if (likeness !== undefined) alike.set(likeness, step.next);
      for (let w = 0; w < ways.length; w++) if (isOpen ? op !== Op.Switch || typeof x === "number" || w === 0 : ways[w] === step.next) goes[w * size + (i % size)] = going[w].push(x) > 0 ? 1 : 0;
    }
    const isGood = (w: int): boolean => !this.isDoomed(ways[w]);
    const isStuck = isBlind || !going.some((values, w) => values.length > 0 && isGood(w));
    const equal = op === Op.JStrictEqK || op === Op.JStrictEqI ? ways[0] : op === Op.JStrictNeK || op === Op.JStrictNeI ? ways.at(-1)! : -1;
    const all = reads.length > 0 ? R[reads[0]] : UNKNOWN;
    const derived = reads.length > 0 && !isStuck ? frame.derivedIn(reads[0]) : undefined;
    for (let w = 0; w < ways.length; w++) {
      if (!isGood(w) && going[w].length > 0 && isExact && all.isFound && all.has(true) && all.has(false)) this.raise(frame, ways[w], true);
      if (!isGood(w)) continue;
      if (reads.length > 0) R[reads[0]] = isBlind ? all : isStuck || (mayBeOther && going[w].length === 0) ? UNKNOWN : all.only((_, i) => goes[w * size + i] !== 0);
      if (reads.length === 1 && isBetween(op, Op.JTrue, Op.JNeNull) && all.doubt !== Doubt.Anything && going[w].some(v => v != null)) R[reads[0]] = R[reads[0]].withDoubt(Doubt.None);
      if (op === Op.JTypeOf ? w === 0 : op === Op.JNotTypeOf && w === 1) R[reads[0]] = R[reads[0]].withDoubt(Doubt.None);
      if (ways[w] === equal && ways.length > 1 && (isStuck || mayBeOther || going[w].length > 0)) R[reads[0]] = one(this.otherSide(pc, op, reads));
      const isTooEarly = this.entered >= 0 && !this.terrain.isIn(ways[w], this.entered) && (isStuck || (going[1 - w].length > 0 && !this.terrain.searches(this.entered)));
      if (derived !== undefined && going[w].length > 0 && !isTooEarly) {
        const narrower = frame.copy();
        if (all.isExact || ways[w] === equal) narrower.narrow(derived, R[reads[0]]);
        this.reach(pc, ways[w], narrower);
      } else if ((isStuck || mayBeOther || going[w].length > 0) && !isTooEarly) this.reach(pc, ways[w], frame);
      else if (this.untaken.length < 64) this.untaken.push(new Untaken(pc, ways[w], frame.copy()));
    }
    return -1;
  }

  private isDoomed(pc: int): boolean {
    if (this.caughtAt(pc) > 0) return false;
    if (this.terrain.isDoomed[pc] !== 0) return true;
    for (let at = pc, i = 0; at >= 0 && i < 24; at = this.terrain.after[at], i++) {
      if (this.remarks.endless.has(at) && !this.remarks.returning.has(at)) return true;
      if (this.terrain.targets(at).length > 0 || isBetween(opAt(this.code, at), Op.Return, Op.ThrowError)) return false;
    }
    return false;
  }

  /** The registers with enumerators of what has no properties and gets none. */
  private readonly overNothing = new Set<int>();
  private readonly overTables = new Map<int, Samples>();

  private advance(frame: Frame, pc: int, op: Op, reads: Gc<int[]>): int {
    const done = this.terrain.targets(pc)[0];
    const got = this.terrain.targets(pc).at(-1)!;
    const a = this.operand(pc, 1);
    const iterators = frame.registers[reads[0]];
    let first = this.gone.get(pc) ?? NONE;
    let second = this.gone.get(-1 - pc) ?? NONE;
    first = first.or(this.overTables.get(reads[0]) ?? NONE);
    let isScripted = false;
    const names: JS[] = [];
    for (let i = 0; i < iterators.values.length; i++) {
      const generator = generatorIn(iterators.at(i));
      const it = iterators.at(i);
      const over = it instanceof NativeIter && it.source instanceof KeyedIterator ? it.source : null;
      if (generator !== null) first = first.or(contentsOf(generator));
      if (it instanceof ArrayIter && op === Op.IterNext) first = first.or(contentsOf(it.array));
      for (const pair of it instanceof ArrayIter && op === Op.IterNextPair ? contentsOf(it.array).values.slice() : []) {
        if (!(pair instanceof JSArray)) continue;
        first = first.or(placeIn(pair, 0));
        second = second.or(placeIn(pair, 1));
      }
      const isOfMap = over instanceof CollectionIterator && over.over instanceof JSMap;
      if (over !== null && over.gives !== Gives.Entries && op === Op.IterNext) first = first.or(contentsOf(over));
      if (over instanceof CollectionIterator && over.gives !== Gives.Entries && op === Op.IterNext) first = first.or(isOfMap && over.gives === Gives.Values ? contentsOf(over.over) : keysOf(over.over));
      if (over?.gives === Gives.Entries && op === Op.IterNextPair) {
        first = first.or(over instanceof CollectionIterator ? keysOf(over).or(keysOf(over.over)) : INTEGERS);
        second = second.or(contentsOf(over)).or(isOfMap ? contentsOf((over as CollectionIterator).over) : NONE);
      }
      if (generator !== null) this.note(frame, pc, reads);
      for (let k = 0; generator === null && k < (names.length === k ? MOST_NAMES : 12); k++) {
        this.choose(frame, reads, i);
        const step = this.stepAt(frame, pc, reads);
        this.carryOut(step);
        isScripted ||= op === Op.IterNext && step.next === pc + 7 && got !== pc + 7;
        if (step.hasThrown || step.next === done || isScripted) break;
        if (typeof this.get(a) === "string") names.push(this.get(a));
        first = first.or(asFound(one(this.standIn(pc, this.get(a)))));
        if (op === Op.IterNextPair) second = second.or(asFound(one(this.standIn(pc + 1, this.get(a + 1)))));
      }
    }
    const loop = this.terrain.loop[pc];
    if (op === Op.ForInNext && names.length > 0 && names.length < MOST_NAMES && !this.overTables.has(reads[0]) && this.unrolled < 0 && this.terrain.ends.get(loop)! - loop < 200) {
      this.unroll(frame, pc, names, this.terrain.after[pc], done);
      return -1;
    }
    if (iterators.isUnknown) this.blind(frame, pc, reads);
    this.gone.set(pc, first);
    this.gone.set(-1 - pc, second);
    if (isScripted) return pc + 7;
    this.reach(pc, done, frame);
    if (first.isUnknown && !iterators.isUnknown && (this.overNothing.has(reads[0]) || iterators.values.every(it => it instanceof ArrayIter && allIn(it.array) === NONE) || this.waitsAt(pc))) return -1;
    if (op === Op.IterNextPair) frame.registers[a + 1] = second.isUnknown ? UNKNOWN : second.vague();
    this.set(frame, pc, op === Op.ForInNext && first.isUnknown ? TEXTS : first.isUnknown ? UNKNOWN : first.values.some(v => typeof v === "number") ? first.vague() : first);
    this.reach(pc, op === Op.IterNext ? got : this.terrain.after[pc], frame);
    return -1;
  }

  private stepInner(frame: Frame, pc: int, reads: Gc<int[]>): int {
    const [done, yields] = this.terrain.targets(pc);
    const a = this.operand(pc, 1);
    const sources = frame.registers[reads[0]].values.map(it => (it instanceof NativeIter && (it.source instanceof GeneratorObject || it.source.steps <= Steps.RegExpString) ? it.source : null));
    let yielded = NONE;
    let returned = NONE;
    for (const source of sources) {
      if (source === null) continue;
      yielded = yielded.or(contentsOf(source));
      returned = returned.or(source instanceof GeneratorObject ? returnedBy(source) : NOTHING);
    }
    const before = frame.copy();
    frame.registers[a + 1] = one(false);
    if (this.set(frame, pc, returned) >= 0) this.reach(pc, done, frame);
    if (this.set(frame, pc, yielded) >= 0) this.reach(pc, yields, frame);
    if (sources.length === 0 || sources.includes(null)) this.reach(pc, this.terrain.after[pc], before);
    return -1;
  }

  private inner(frame: Frame, pc: int, which: Inner, reads: Gc<int[]>): int {
    const R = frame.registers;
    let result = NONE;
    if (which === Inner.Array && R[reads[0]].isUnknown) R[reads[0]] = INTEGERS;
    for (let i = 0; i < this.combinations(frame, reads); i++) {
      this.choose(frame, reads, i);
      const x = this.get(reads[0]);
      if (which === Inner.Create || which === Inner.Define || which === Inner.Has) this.put(reads[1], which === Inner.Create ? 1 : 0);
      if (!suitsInner(which, x)) continue;
      refill(x);
      const step = this.stepAt(frame, pc, reads);
      if (which !== Inner.LastValue && which !== Inner.PutSorted && which < Inner.LastKey) this.carryOut(step);
      else if (notes) this.lookAt(frame, pc);
      if (step.hasThrown) continue;
      if (which === Inner.ToSort && notes) this.code.observed!.kinds[pc] |= EVENTFUL;
      const found = which === Inner.Create ? this.standIn(pc, this.get(this.operand(pc, 1))) : this.get(this.operand(pc, 1));
      if (which === Inner.Create) traitsOf(found).contents().length = R[reads[1]].isConstant ? -1 : traitsOf(x).contents().grows ? -1 : traitsOf(x).contents().length;
      if (which === Inner.Create) traitsOf(found).hadHoles = false;
      if (which === Inner.ToSort || which === Inner.Copy) traitsOf(this.standIn(pc, found)).contents().add(contentsOf(x as JSObject));
      if (which === Inner.ToSort || which === Inner.Copy) traitsOf(this.standIn(pc, found)).contents().length = -1;
      if (which === Inner.Define && x instanceof JSArray) traitsOf(x).contents().add(R[reads[2]]);
      if (which === Inner.GoesOn) result = BOOLEANS;
      else if (which === Inner.LastKey) result = result.or(keysOf((x as CollectionIterator).over));
      else if (which === Inner.LastValue) result = result.or(contentsOf((x as CollectionIterator).over));
      else if (which === Inner.LengthOf) result = INTEGERS;
      else if (which === Inner.Has) result = one(true);
      else if (which === Inner.PutSorted) result = R[reads[0]];
      else if (which === Inner.HasKeys) result = result.or((x as Closure).code.keySign === 0 ? one(false) : BOOLEANS);
      else if (which === Inner.Defines) result = result.or(one(x === realm.defineProperty && this.get(reads[1]) instanceof JSObject));
      else if (which === Inner.IsGenerator) result = result.or(one(x instanceof GeneratorObject));
      else if (which === Inner.IsIterator) result = result.or(one(x instanceof NativeIterator));
      else if (which === Inner.Assigns) result = result.or(one(x === realm.assign));
      else if (which === Inner.Applies) result = result.or(one(x === realm.apply));
      else if (which === Inner.Slices) result = result.or(one(x === realm.call && this.get(reads[1]) === realm.arraySlice));
      else if (which >= Inner.NoteKeys) result = which === Inner.SortByKeys ? BOOLEANS : NOTHING;
      else result = result.or(one(this.standIn(pc, found)));
    }
    if (result.isUnknown) this.blind(frame, pc, reads);
    return this.set(frame, pc, result.isUnknown ? UNKNOWN : result);
  }

  private blind(frame: Frame, pc: int, reads: int[]): void {
    if (notes) this.remarks.blind.add(pc);
    if (isCall(opAt(this.code, pc))) for (const r of reads) for (const v of frame.registers[r].values) if (v instanceof JSArray) traitsOf(v).contents().isLost = true;
    for (const r of reads) for (const v of frame.registers[r].values) if (v instanceof Closure && isCall(opAt(this.code, pc))) willBeCalled(v);
  }

  private knowsCallee(pc: int): void {
    if (!notes) return;
    this.remarks.carriedOut.add(pc);
    this.code.observed!.kinds[pc] |= EVENTFUL;
  }

  /** The register with the object that may get another shape, or -1. */
  private subjectOf(pc: int, op: Op): int {
    const changes = isWrite(op) || op === Op.SetElem || op === Op.InitElem || op === Op.DefineMethod || op === Op.CopyProps || op === Op.SetProtoOf;
    return changes ? this.operand(pc, 1) : op === Op.Delete ? this.operand(pc, 2) : -1;
  }

  /** Null if it is not certain. */
  private keyAt(frame: Frame, pc: int, op: Op): Key | null {
    const at = isKeyed(op) || op === Op.GetPrivate || op === Op.SetPrivate || op === Op.AddPrivate ? 4 : op === Op.GetElem ? 3 : op === Op.SetElem || op === Op.InitElem || op === Op.DefineMethod ? 2 : 0;
    if (at === 0) return isRead(op) || isWrite(op) ? this.code.caches[this.operand(pc, isRead(op) ? 3 : 2)].key : null;
    const k = this.get(this.operand(pc, at));
    if (!frame.registers[this.operand(pc, at)].isExact) return null;
    return typeof k === "string" ? keyOfString(k) : k instanceof JSSymbol ? k : isInt32(k) && k >= 0 ? k : null;
  }

  /** An element is at the index that the program names. */
  private isAsSpelt = false;

  /** An index that is made up had better be in range. */
  private makePlausible(frame: Frame, pc: int, op: Op): boolean {
    const isGet = op === Op.GetElem;
    const list = this.get(this.operand(pc, isGet ? 2 : 1));
    const at = this.operand(pc, isGet ? 3 : 2);
    const k = this.get(at);
    const isExact = frame.registers[at].isExact;
    if (k instanceof JSArray) return false;
    if ((typeof list === "string" || list instanceof TypedArray) && typeof k === "number" && !(isExact && k >= 0 && k < list.length)) this.put(at, 0);
    if (list instanceof PlainObject && isGet && !isExact && typeof k === "string") {
      const names = list.shape.table.keys.slice(0, list.shape.count).filter(key => typeof key === "string");
      if (names.length > 0) this.put(at, names[0] as string);
    }
    if (list instanceof TypedArray) this.noteLength(pc, traitsOf(list).isImagined && list.length < 8 ? LONG : list.length);
    if (!(list instanceof JSArray) || typeof k !== "number") return true;
    const t = traitsOf(list);
    t.contents().grows ||= list.length === 0;
    this.isAsSpelt = isExact && isInt32(k) && metBy(list, k) === Met.Element;
    if (this.isAsSpelt && (!t.isImagined || t.isCopy)) t.contents().findAt(k as int, getIndex(list, k as int));
    const mayGrow = t.contents().grows || (t.isImagined && !t.hadHoles);
    this.noteLength(pc, t.isImagined || mayGrow ? LONG : list.length);
    if (isGet && t.isImagined && this.gathersBits(pc, list)) {
      t.contents().isPatchy = true;
      t.contents().add(INTEGERS);
    }
    if (!isGet && t.isImagined && !t.hadHoles && this.leavesGap(pc, list, at)) this.remarks.skips.add(pc);
    if (notes && this.remarks.skips.has(pc)) this.noteQueue(pc, op);
    if (isGet) refill(list);
    else if (list instanceof DoubleArray && list.isOnTrial) this.tryPacked(frame, pc, list, isExact);
    const first = isGet && metBy(list, 0) === Met.Hole ? Math.max(list.elems.slice(0, 256).findIndex(v => v !== EMPTY), 0) : 0;
    if (isGet && metBy(list, first) !== Met.Element && metBy(list, 0) !== Met.Group) return this.isTested(pc) || (!t.isImagined && isExact);
    if (!isExact || metBy(list, k) !== Met.Element) this.put(at, first);
    if (!isGet) absorb(list);
    if (!isGet && !t.isImagined && !this.isAsSpelt) t.contents().scatter();
    if (!isGet && !isExact && mayGrow && t.maker === this && list.born !== 0 && typeof this.get(this.operand(pc, 3)) === "number") growths[list.born - 1].areFilled = true;
    if (!isGet) this.remark(pc, (metBy(list, 0) & ~Met.End) | (!mayGrow ? 0 : t.maker === this ? Met.End : Met.MayEnd) | (t.contents().hasGaps ? Met.Hole : 0));
    return true;
  }

  private leavesGap(pc: int, list: JSArray, at: int): boolean {
    const { grows, byIndex } = traitsOf(list).contents();
    if (!grows) return false;
    const k = this.get(at);
    return this.terrain.isSpelt(pc, at) ? isInt32(k) && k > list.length && byIndex?.has(k - 1) === false : list.length === 0 && traitsOf(list).maker === this && this.terrain.goesDown(pc, at);
  }

  private tryPacked(frame: Frame, pc: int, list: DoubleArray, isExact: boolean): void {
    const at = this.operand(pc, 2), value = this.operand(pc, 3);
    const number = frame.registers[value].values.find(v => typeof v === "number");
    if (frame.registers[value].isUnknown || (this.get(value) === undefined && number !== undefined)) this.put(value, number ?? 0);
    const skips = this.terrain.isSpelt(pc, at) ? (this.get(at) as number) > list.doubles.length : list.doubles.length === 0 && this.terrain.goesDown(pc, at);
    const contents = traitsOf(list).contents();
    if (skips || (isExact && !contents.isFilled && (this.get(at) as number) > list.doubles.length + 1)) list.unpack();
    contents.isFilled ||= !isExact;
  }

  /** The program reckons with there being no result. */
  private isTested(pc: int): boolean {
    let r = this.operand(pc, 1);
    let at = this.terrain.after[pc];
    for (let i = 0; at >= 0 && i < 8; i++) {
      const op = opAt(this.code, at);
      const reads = registersRead(this.code, at);
      if (op === Op.Mov && reads[0] === r) r = this.operand(at, 1);
      else if (reads.includes(r)) return isBetween(op, Op.JTrue, Op.JNeNull) || isBetween(op, Op.JStrictEqI, Op.JNotInstanceOf) || op === Op.Not || op === Op.TypeOf || (isBetween(op, Op.Eq, Op.StrictNe) && i > 0);
      else if (op !== Op.Jump && op !== Op.Loop && op !== Op.LoadNull && op !== Op.LoadUndefined) return false;
      at = op === Op.Jump ? positionAt(this.code, at + 1) : this.terrain.after[at];
    }
    return false;
  }

  private isComputedWith(pc: int): boolean {
    const next = this.terrain.after[pc];
    return next >= 0 && isBetween(opAt(this.code, next), Op.Add, Op.OrI) && registersRead(this.code, next).includes(this.operand(pc, 1));
  }

  /** The program reckons with the result being large. */
  private isCutOff(pc: int, depth: int): boolean {
    const op = opAt(this.code, pc);
    const r = this.operand(pc, 1);
    if (this.remarks.cut.has(pc)) return true;
    if (r < this.code.locals || depth > 8 || !(isBetween(op, Op.Add, Op.Mul) || isBetween(op, Op.AddI, Op.MulI))) return false;
    for (let at = this.terrain.after[pc], i = 0; at >= 0 && i < 24; at = this.terrain.after[at], i++) {
      if (!registersRead(this.code, at).includes(r)) continue;
      const by = opAt(this.code, at);
      if (op === Op.SubI && by === Op.And) return false;
      return isBitwise(by) || (by === Op.Mod && (op === Op.Mul || op === Op.MulI || depth > 0)) || this.isCutOff(at, depth + 1);
    }
    return false;
  }

  /** If it is long. */
  private noteQueue(pc: int, op: Op): void {
    this.code.observed!.kinds[pc] |= EVENTFUL;
    if (op !== Op.GetLength) this.remark(pc, Met.Other);
  }

  private noteLength(pc: int, length: int): void {
    this.remarks.shortest.set(pc, Math.min(this.remarks.shortest.get(pc) ?? length, length));
  }

  private remark(pc: int, met: int): void {
    this.remarks.met.set(pc, (this.remarks.met.get(pc) ?? 0) | met);
  }

  private entersInTable(o: JS, key: Key, among: Samples): boolean {
    if (!(o instanceof PlainObject) || o.shape.isDict || !lacks(o, key) || !canBeCopied(o)) return false;
    const t = traitsOf(o);
    const isInOrder = (this.isInSequence || this.unrolled >= 0 || this.remarks.cases.size === 1) && among.values.length <= 8;
    if (!isInOrder && !t.isTable) t.isTable = t.entered.add(o.shape).size > MOST_EXTENDED;
    return t.isTable;
  }

  /** It gives the property to all kinds of objects. There is no end to what comes of that. */
  private decorates(frame: Frame, pc: int, o: JS, key: Key, among: Samples): boolean {
    if (!(o instanceof PlainObject) || o.shape.find(key) >= 0 || !canBeCopied(o)) return false;
    if (hasHad(o, key) || (among.isFound && among.values.length <= 4 * MOST_EXTENDED && isYoung(o))) return false;
    if (looksDifferentEnough(o) && this.isLate(frame, o, among)) return true;
    if (!among.isFound || !lacks(o, key)) return false;
    if (among.values.length > 2 * MOST_EXTENDED) return true;
    if (!this.remarks.extended.has(pc)) this.remarks.extended.set(pc, new Set<string>());
    const paths = this.remarks.extended.get(pc)!;
    const path = pathOf(o.shape);
    if (paths.size < MOST_EXTENDED) paths.add(path);
    return !paths.has(path);
  }

  private lookUp(frame: Frame, pc: int, reads: Gc<int[]>): int {
    const R = frame.registers;
    const all = R[reads[0]];
    const key = this.code.caches[this.operand(pc, 3)].key;
    const manner = all.manner * 2 + +this.isTested(pc);
    const known = all.core.lookups?.get(key)?.find(each => each.manner === manner);
    if (known !== undefined && (!notes || this.remarks.noted.get(pc)?.core === all.core) && known.holds()) {
      const subject = (R[reads[0]] = known.subject.givenTo(all.owner, all.place));
      const parent = frame.derivedIn(reads[0]);
      this.remarks.hasWorked.add(pc);
      steps++;
      if (this.set(frame, pc, this.narrowedAt(frame, pc) ?? known.result) < 0) return -1;
      this.lastLookup = known;
      this.relate(frame, pc, reads, 0, subject, known.each, parent);
      return this.terrain.after[pc];
    }
    const [run, read] = [watch.run, watch.read];
    const countedOn: Gc<Pool[]> = [];
    watch.run = ++lookups * -1;
    watch.read = countedOn;
    this.looked = null;
    this.remembers = countedOn;
    this.manner = manner;
    const next = this.tryOut(frame, pc, Op.GetProp, reads);
    this.remembers = null;
    watch.run = run;
    watch.read = read;
    for (const pool of countedOn) pool.note();
    const made = this.justLookedUp();
    const byKey = (all.core.lookups ??= new Map<Key, Gc<Lookup[]>>());
    if (made !== null) byKey.set(key, [(this.lastLookup = made), ...(byKey.get(key)?.filter(each => each.manner !== manner) ?? [])]);
    if (notes) this.remarks.noted.set(pc, all);
    return next;
  }

  private remembers: Gc<Pool[]> | null = null;
  private looked: Lookup | null = null;
  private manner = 0;
  private lastLookup: Lookup | null = null;

  private justLookedUp(): Lookup | null {
    return this.looked;
  }

  private tryOut(frame: Frame, pc: int, op: Op, reads: Gc<int[]>): int {
    const R = frame.registers;
    let isPure = this.remembers !== null;
    const subject = this.subjectOf(pc, op);
    const accessed = isRead(op) && op !== Op.GetSuperProp ? reads[0] : op === Op.GetElem ? reads[0] : subject;
    const value = isWrite(op) ? reads[1] : op === Op.SetElem || op === Op.InitElem || op === Op.DefineMethod ? reads[2] : op === Op.ArrayPush ? reads[1] : -1;
    if (accessed >= 0) {
      const usable = R[accessed].only(v => v != null).withDoubt(R[accessed].doubt === Doubt.Anything ? Doubt.Anything : Doubt.None);
      if (usable.isUnknown && !R[accessed].isUnknown && (this.remarks.hasWorked.has(pc) || this.waitsAt(pc))) return this.cutShort();
      R[accessed] = usable;
    }
    if (op === Op.SetProp && R[accessed].isFound && R[accessed].values.length > 1) R[accessed] = likelyToGet(R[accessed], this.code.caches[this.operand(pc, 2)].key);
    const previous = this.comesAfter;
    if (op === Op.SetElem && previous !== null && R[accessed].values.some(v => !lacks(v, previous))) R[accessed] = R[accessed].only(v => !lacks(v, previous));
    let doubt = Doubt.None;
    if (op === Op.GetProp && !this.isTested(pc)) {
      const key = this.code.caches[this.operand(pc, 3)].key;
      const lacking = R[accessed].values.filter(v => lacks(v, key));
      if (R[accessed].isFull || lacking.length > 0) doubt = !R[accessed].isFull && lacking.length < R[accessed].values.length && lacking.every(isInstance) ? Doubt.TooEarly : Doubt.Undefined;
      const unfinished = doubt === Doubt.None ? NONE : R[accessed].only(isBeingBuilt);
      if (!unfinished.isUnknown && unfinished.values.every(v => lacks(v, key))) this.remarks.premature.add(pc);
      if (R[accessed].values.some(v => v instanceof PlainObject && !v.shape.isDict && !lacks(v, key))) R[accessed] = R[accessed].only(v => !(v instanceof PlainObject && v.shape.isDict) || v.shape.find(key) >= 0 || inheritedFrom(v.shape, key) !== null);
      const isOptional = lacking.some(v => v instanceof JSArray) && this.isCompared(pc);
      const isRecord = (v: JS): boolean => v instanceof PlainObject && !v.shape.isDict && v.shape.proto === realm.objectProto && traitsOf(v).isImagined;
      const mayLack = R[accessed].values.length <= 8 && R[accessed].values.every(isRecord) && this.isHeldAgainst(pc);
      if (isOptional) this.remarks.premature.add(pc);
      if (R[accessed].values.some(v => !lacks(v, key))) R[accessed] = R[accessed].only(v => mayLack || !lacks(v, key) || (isOptional && v instanceof JSArray) || (v instanceof PlainObject && traitsOf(v).isImagined && !isInMemory(v)));
      else if (R[accessed].isFound && this.waitsAt(pc)) return this.cutShort();
    }
    if (op === Op.GetElem || op === Op.SetElem) R[reads[1]] = withinBounds(R[reads[1]]);
    if ((op === Op.GetElem || op === Op.SetElem) && R[reads[1]].isUnknown) R[reads[1]] = R[reads[0]].values.some(v => v instanceof PlainObject) ? TEXTS : INTEGERS;
    if ((op === Op.GetElem || op === Op.SetElem) && (!R[reads[1]].isExact || R[reads[1]].values.every(v => typeof v === "number")) && R[reads[0]].values.some(v => !isInstance(v))) R[reads[0]] = R[reads[0]].only(v => !isInstance(v) || (!hasKnownNames(v) && !R[reads[1]].values.every(k => typeof k === "number")));
    if (op === Op.ForIn && !R[reads[0]].isFull && !R[reads[0]].isUnknown && R[reads[0]].values.every(v => v == null || (v instanceof JSObject && hasKnownNames(v)))) this.overNothing.add(this.operand(pc, 1));
    else if (op === Op.ForIn) this.overNothing.delete(this.operand(pc, 1));
    if (op === Op.ForIn && R[reads[0]].values.some(v => v instanceof JSObject && traitsOf(v).isTable)) this.overTables.set(this.operand(pc, 1), R[reads[0]].values.reduce<Samples>((all, v) => all.or(traitsOf(v).contents().keys.samples), NONE));
    const mayBeUnknown = (r: int): boolean => r === value || op === Op.NewArray || op === Op.SetGlobal || op === Op.InitGlobalLexical || op === Op.SetVar;
    if (reads.some(r => R[r].isUnknown && !mayBeUnknown(r))) {
      this.blind(frame, pc, reads);
      for (const r of othersWritten(this.code, pc)) R[r] = UNKNOWN;
      if (op === Op.GetProp) return this.set(frame, pc, numbersOfInstances(this.code.caches[this.operand(pc, 3)].key));
      return writesFirst(op) ? this.set(frame, pc, this.resultWithoutOperands(op)) : this.terrain.after[pc];
    }
    if (op === Op.GetGlobal || (op === Op.GetProp && R[reads[0]].has(realm.global))) makeForReal(this.code.caches[this.operand(pc, op === Op.GetGlobal ? 2 : 3)].key);
    const isExact = reads.every(r => R[r].isExact && !(R[r].isFound && (goesByOrder(op) || isBetween(op, Op.Add, Op.Neg)))) && this.triesAll(frame, reads);
    const others = othersWritten(this.code, pc);
    const more = others.map(() => NONE);
    const before = this.excerpt(0, frame, reads);
    const outcomes: Samples[] = [];
    const isQuick = !notes;
    const advances: Gc<Map<JS, Samples>> = subject < 0 ? NO_ADVANCES : new Map<JS, Samples>();
    let isEmpty = false;
    let next = this.terrain.after[pc];
    const varying = writesFirst(op) && reads.length <= 2 && reads.filter(r => R[r].values.length > 1).length === 1 ? reads.findIndex(r => R[r].values.length > 1) : -1;
    const results: Gc<Samples[]> = varying < 0 ? [] : R[reads[varying]].values.map(() => NONE);
    if (isWrite(op) || op === Op.SetElem) frame.narrowed = frame.narrowed.filter(n => n.path.key !== (op === Op.SetElem ? null : this.code.caches[this.operand(pc, 2)].key));
    const isValueAside = isQuick && (op === Op.SetProp || defines(op) || op === Op.ArrayPush);
    const tries = isQuick && op === Op.NewArray ? 1 : isValueAside ? Math.max(before.registers[reads[0]].values.length, 1) : this.combinations(before, reads);
    const converts = isQuick && varying >= 0 && tries > 12 && (isBetween(op, Op.Add, Op.Ge) || op === Op.ToText || op === Op.TypeOf || op === Op.Not || op === Op.GetLength);
    const byClass: Gc<Map<JS, Samples>> | null = converts ? new Map<JS, Samples>() : null;
    for (let i = 0; i < tries; i++) {
      if (isValueAside) for (const r of reads) this.put(r, before.registers[r].at(i));
      else this.choose(before, reads, i);
      const varies = byClass === null ? undefined : this.get(reads[varying]);
      const like = varies instanceof PlainObject && op !== Op.GetLength ? varies.shape.proto : varies instanceof JSArray && op === Op.GetLength && allIn(varies) !== NONE ? realm.arrayProto : undefined;
      if (like !== undefined && byClass!.has(like)) {
        results[i] = byClass!.get(like)!;
        continue;
      }
      if ((op === Op.GetElem || op === Op.SetElem) && !this.makePlausible(before, pc, op)) {
        isEmpty = true;
        continue;
      }
      if (((isBetween(op, Op.Add, Op.StrictNe) && op !== Op.Not && op !== Op.TypeOf && op < Op.StrictEq) || op === Op.ToKey || op === Op.Join) && !this.makesText(op, reads) && reads.some(r => this.get(r) instanceof JSArray)) continue;
      const o = accessed >= 0 ? this.get(accessed) : undefined;
      const key = accessed >= 0 ? this.keyAt(before, pc, op) : null;
      if (notes && o instanceof JSArray && traitsOf(o).contents().isQueue && (op === Op.GetLength || (op === Op.GetElem && key === 0 && before.registers[reads[1]].isConstant))) this.noteQueue(pc, op);
      if (subject >= 0 && ((isBuiltIn(o) && !(op === Op.SetProp && isExtension(o as JSObject, key, before.registers[value]))) || (op === Op.SetElem && (key === null || (typeof key === "number" && before.registers[subject].isFound)) && isInstance(o) && o.shape.count > 0))) {
        if (notes) this.lookAt(before, pc);
        if (isInstance(o) && key === null && before.registers[subject].values.every(v => v instanceof JSObject && (v.shape.isDict || v.shape.proto === o.shape.proto))) traitsOf(o).contents().add(before.registers[value]);
        continue;
      }
      if (isQuick && (op === Op.StrictEq || op === Op.StrictNe)) {
        const [p, q] = [this.get(reads[0]), this.get(reads[1])];
        const each = this.resultOf(before, pc, op, (p === q) === (op === Op.StrictEq), p, q, null, isExact);
        outcomes.push(each);
        if (varying >= 0) results[i] = each;
        steps += 0.1;
        continue;
      }
      const plain = isQuick && op === Op.GetProp && o instanceof PlainObject ? plainValue(o, key!) : BLANK;
      if (plain !== BLANK) {
        const each = this.resultOf(before, pc, op, plain, o, undefined, key, isExact);
        outcomes.push(each);
        if (varying >= 0) results[i] = each;
        this.remarks.hasWorked.add(pc);
        steps += 0.25;
        this.remarks.steps++;
        continue;
      }
      if (isQuick && op === Op.SetProp && o instanceof PlainObject && isPlainlyWritable(o, key!)) {
        keepOld(o, key!);
        if (traitsOf(o).isImagined) replaces(o, key!);
        store(o, key!, before.registers[value], false);
        steps += 0.25;
        continue;
      }
      if (op === Op.ArraySpread || op === Op.GetIter || op === Op.PatternIter) refill(this.get(reads.at(-1)!));
      if (op === Op.SetProp && this.decorates(frame, pc, o, key!, before.registers[subject])) {
        decorate(key!, before.registers[value]);
        this.blind(before, pc, reads);
        if (notes) noteShape(this.code.observed!, pc, NO_SHAPE);
        continue;
      }
      if (op === Op.SetElem && key !== null && this.entersInTable(o, key, before.registers[subject])) {
        enter(o as JSObject, key, before.registers[value]);
        if (notes) this.lookAt(before, pc);
        if (notes && o instanceof Loose) noteLeft(o);
        continue;
      }
      const isCopied = subject >= 0 && canBeCopied(o) && (key === null ? op !== Op.SetElem : o.shape.find(key) < 0);
      const trial = isCopied ? copyOf(o as PlainObject) : o;
      if (isCopied) for (const r of reads) if (this.get(r) === o) this.put(r, trial);
      if (subject >= 0 && o instanceof JSObject && key !== null) keepOld(o, key);
      const shape = o instanceof JSObject ? o.shape : null;
      const former = notes && o instanceof JSObject && isKnown(o) ? traitsOf(o).former : null;
      if (former !== null && key !== null && (isRead(op) || isWrite(op)) && (former.find(key) >= 0 || shape!.find(key) < 0)) noteShape(this.code.observed!, pc, former);
      if (former !== null && key !== null && (isRead(op) || isWrite(op)) && o instanceof PlainObject) noteShape(this.code.observed!, pc, NO_SHAPE);
      const old = op === Op.SetGlobal ? realm.global.getProp(this.code.caches[this.operand(pc, 1)].key as Atom) : undefined;
      const x = reads.length > 0 ? this.get(reads[0]) : undefined;
      const y = reads.length > 0 ? this.otherSide(pc, op, reads) : undefined;
      if (op === Op.ArrayPush && (x as JSArray).length > 8) (x as JSArray).elems.length = 0;
      const step = this.stepAt(before, pc, reads);
      const named = op === Op.GetProp ? x : op === Op.SetProp ? o : undefined;
      if (notes && named instanceof JSArray && traitsOf(named).contents().isExtended && named.shape.find(key!) >= 0) noteShape(this.code.observed!, pc, NO_SHAPE);
      const addsAgain = notes && o instanceof JSArray && this.remarks.adds.has(pc) && shape!.find(key!) >= 0 && !shape!.isDict;
      if (addsAgain) (o as JSArray).ownShape = stepOf(shape!, shape!.find(key!)).parent!;
      step.isEventful = this.looksUp(before, op, reads);
      this.carryOut(step);
      if (addsAgain) (o as JSArray).ownShape = shape!;
      if (step.hasThrown) continue;
      if (shape !== null && (o as JSObject).shape !== shape) {
        if (op === Op.SetProp && o instanceof JSArray) this.remarks.adds.add(pc);
        if (op === Op.SetProp && o instanceof JSArray && this.newTarget === undefined && traitsOf(o).maker !== this) traitsOf(o).contents().isExtended = true;
        sortsHaveChanged();
        if (subject >= 0 && !traitsOf(o).isImagined && !shape.isDict) traitsOf(o).former ??= shape;
      }
      next = step.next;
      frame.scope = step.scope!;
      const answers = step.calls.map(c => c.to.conclude(this, c.given, frame, false));
      isPure &&= answers.length === 0;
      if (op === Op.SetGlobal) assignGlobal(this.code.caches[this.operand(pc, 1)].key, old, R[reads[0]]);
      if (op === Op.InitGlobalLexical || op === Op.SetVar) assignGlobal(this.code.constants[this.operand(pc, 1)] as Atom, undefined, R[reads[0]]);
      if (subject >= 0 && trial instanceof JSObject) this.hasWritten(frame, advances, step, op, o as JSObject, trial, key, value < 0 ? UNKNOWN : before.registers[value], before.registers[subject]);
      const places = op === Op.ArraySpread && this.terrain.isFirstPart(pc) && before.registers[reads[1]].values.length === 1 ? traitsOf(y).contents().byIndex : null;
      for (const [at, pool] of places === null ? [] : [...places]) traitsOf(x).contents().addAt(at, pool.samples);
      if (places !== null) continue;
      if (op === Op.ArrayPush || op === Op.ArraySpread) traitsOf(x).contents().scatter();
      if (op === Op.ArrayPush) traitsOf(x).contents().add(R[value]);
      if (op === Op.ArraySpread) absorb(x);
      const exposed = op === Op.IterExpose ? this.get(reads[0]) : undefined;
      if (exposed instanceof NativeIter && x instanceof ArrayIter) traitsOf(exposed.source).contents().add(contentsOf(x.array));
      if (notes && op === Op.NewClass && !this.happensOnce(pc)) willBeImitated(this.standIn(pc + 2, this.get(others[1])) as JSObject);
      for (let k = 0; k < others.length; k++) more[k] = more[k].or(one(this.standIn(pc + 1 + k, this.get(others[k]))));
      if (!writesFirst(op) || (op === Op.IterStep && x === undefined)) continue;
      const found = this.get(this.operand(pc, 1));
      const each = answers.length > 0 && accessed >= 0 ? answers.at(-1)! : this.resultOf(before, pc, op, found, x, y, key, isExact);
      outcomes.push(each);
      if (like !== undefined) byClass!.set(like, each);
      if (varying >= 0) results[i] = each;
      for (let k = 1; op === Op.GetIter && k < (answers.at(0)?.values.length ?? 0); k++) {
        const again = this.stepAt(before, pc, reads);
        again.choice = k;
        this.put(reads[0], x);
        this.carryOut(again);
        if (!again.hasThrown) outcomes.push(one(this.standIn(pc + Math.min(k, 2), this.get(this.operand(pc, 1)))));
      }
    }
    frame.replaceAll(advances);
    let result = union(outcomes);
    if (notes) this.noteGaps(before, pc);
    if (notes && accessed >= 0 && before.registers[accessed].isFull && (isRead(op) || isWrite(op))) noteShape(this.code.observed!, pc, NO_SHAPE);
    for (let k = 0; k < others.length; k++) R[others[k]] = more[k] === NONE ? UNKNOWN : more[k];
    if (op === Op.SetProp && R[value].values.some(v => v instanceof PlainObject)) frame.narrowed = [new Narrowed(this.terrain.yielded.get(pc)!, R[value]), ...frame.narrowed.slice(0, 5)];
    if (!writesFirst(op) || (op === Op.IterStep && result.isUnknown && before.registers[reads[0]].has(undefined))) return next;
    if (notes && op === Op.GetProp && opAt(this.code, this.terrain.after[pc]) === Op.Return && result.has(undefined)) this.code.observed!.kinds[pc] |= this.code.observed!.bitsFor(undefined);
    if ((op === Op.GetElem ? this.isComputedWith(pc) : op === Op.GetProp && !this.isTested(pc)) && result.values.length > 1 && result.values.some(isValue) && result.has(undefined)) result = result.only(v => v !== undefined).doubted(Doubt.Undefined);
    if (op === Op.GetProp && isNumeric(this.terrain.useOf(pc))) result = this.asNumber(pc, result);
    if (op === Op.GetGlobal && result === NONE && round > 0) return this.raise(frame, pc, false);
    if (result.isUnknown && !isEmpty) this.blind(before, pc, reads);
    const parent = varying < 0 ? undefined : frame.derivedIn(reads[varying]);
    if (!result.isUnknown) result = result.doubted(doubt);
    if (accessed >= 0) result = result.partOf(before.registers[accessed]);
    if (isPure && varying === 0 && !result.isUnknown) this.looked = new Lookup(this.manner, before.registers[reads[0]], result, results, this.remembers!);
    if (this.set(frame, pc, this.narrowedAt(frame, pc) ?? (!result.isUnknown ? result : isEmpty ? NONE : UNKNOWN)) < 0) return -1;
    if (varying >= 0) this.relate(frame, pc, reads, varying, before.registers[reads[varying]], results, parent);
    return next;
  }

  private isLate(frame: Frame, o: JSObject, among: Samples): boolean {
    return among.isFound && !this.justChanged.has(o) && !this.isInSequence && !this.getsReady(frame, o) && !(this.unrolled >= 0 && traitsOf(o).maker === this && opAt(this.code, this.at) === Op.SetElem);
  }

  private hasWritten(frame: Frame, advances: Map<JS, Samples>, step: Step, op: Op, o: JSObject, trial: JSObject, key: Key | null, value: Samples, among: Samples): void {
    let now = o;
    if (trial !== o && trial.shape !== o.shape && !(op === Op.Delete && trial.shape.isDict)) {
      now = advanced(o as PlainObject, trial as PlainObject, this.isLate(frame, o, among), among.isFound && !this.justChanged.has(o) && !this.isInSequence);
      if (TELLS === "steps" && now === trial) console.error("step", round, this.number, lineAndColumn(this.code.source, sourcePosition(this.code, step.pc)), among.isFound, among.values.length, pathOf(trial.shape).replaceAll("\0", " ").slice(-90));
      this.justChanged.add(now);
      advances.set(o, advances.get(o)?.or(one(now)) ?? one(now));
      this.changesShapes = true;
    }
    if (op === Op.Delete) return;
    if (notes) {
      this.put(this.operand(step.pc, 1), now);
      noteWritten(this.code, step.pc, windowAt(stack, this.base));
    }
    if (op === Op.SetProp && now === o && canBeCopied(o) && traitsOf(o).isImagined) replaces(o, key!);
    if (now instanceof JSArray && key === null) traitsOf(now).contents().scatter();
    if (now instanceof JSArray && typeof key === "number") traitsOf(now).contents().addAt(key, value);
    else if (now instanceof JSArray && typeof key !== "string") traitsOf(now).contents().add(value);
    else if (key !== null) store(now, key, op === Op.SetElem && now === o && !frame.registers[this.operand(step.pc, 2)].isConstant ? suitableFor(o, key, value) : value, notes, o.shape);
    else if (op === Op.SetElem || op === Op.InitElem) traitsOf(now).contents().add(value);
    else if (op === Op.CopyProps) this.takeOverFrom(this.get(this.operand(step.pc, 2)), now, trial, o.shape.count);
    else takeStock(now, trial, o.shape.count);
  }

  private takeOverFrom(source: JS, o: JSObject, trial: JSObject, had: int): void {
    takeStock(o, trial, had);
    for (let i = 0; source instanceof PlainObject && i < Math.min(source.shape.count, 64); i++) {
      const key = source.shape.table.keys[i];
      if (typeof key === "string" && o.shape.find(key as Key) >= 0 && !(source.slot(i) instanceof Accessor)) store(o, key as Key, load(source, key as Key, source.slot(i)), notes);
    }
  }

  private resultWithoutOperands(op: Op): Samples {
    if (op === Op.GetLength) return INTEGERS;
    if (op === Op.Not || isBetween(op, Op.Lt, Op.StrictNeI) || op === Op.Delete || op === Op.IterDone) return BOOLEANS;
    return op === Op.ToStr || op === Op.ToText || op === Op.TypeOf || op === Op.Join ? TEXTS : UNKNOWN;
  }

  private resultOf(frame: Frame, pc: int, op: Op, found: JS, x: JS, y: JS, key: Key | null, isExact: boolean): Samples {
    const R = frame.registers;
    if (op === Op.Not || isBetween(op, Op.Lt, Op.StrictNeI)) return this.isUndecided(op, x, y, isExact, R[this.operand(pc, 2)].isFull) ? BOOLEANS : one(found);
    if (op === Op.TypeOf) return one(found);
    if (isBetween(op, Op.Add, Op.ToText) || op === Op.Join) {
      if (typeof found === "string" && found.length > 200) return TEXTS;
      if (op === Op.Div && isInt32(x) && isInt32(y) && !(isExact && isInt32(found)) && (this.terrain.isIndex(pc) || this.terrain.isCounted(pc) || this.terrain.dividesEvenly(pc))) return INTEGERS;
      if (isExact && found === found) return one(found).computed(typeof found === "number");
      if (typeof found !== "number") return typeof found === "string" ? one(found).or(TEXTS) : one(found).vague();
      if (isBitwise(op)) return op === Op.UShrI && this.operand(pc, 3) === 0 ? WHOLE_NUMBERS : INTEGERS;
      if (found !== found) return typeof x === "string" ? NUMBERS : NONE;
      if (op === Op.Div || x === PART || (y === PART && op <= Op.Pow)) return NUMBERS;
      if (isInfinite(found) && (isInfinite(x) || isInfinite(y))) return one(found).vague();
      if (Math.abs(found) > 2 ** 48 || this.isLongProduct(frame, pc, op)) return HUGE_NUMBERS;
      return !Number.isInteger(found) ? NUMBERS : isInt32(found === 0 ? 0 : found) && !this.isCutOff(pc, 0) && !this.mayBeLarge(pc, op, x, y) ? INTEGERS : WHOLE_NUMBERS;
    }
    if (op === Op.GetLength && (x instanceof Closure || x instanceof NativeFunction)) return one(found);
    if (op === Op.GetLength && allIn(x) === NONE) return ZERO;
    if (op === Op.GetLength && (x instanceof JSArray || x instanceof TypedArray || typeof x === "string")) return typeof x === "string" && isExact ? one(found) : INTEGERS;
    if (op === Op.GetGlobal) return globalNamed(this.code.caches[this.operand(pc, 2)].key, found);
    if (op === Op.IterDone) return BOOLEANS;
    if (op === Op.IterStep) return x instanceof JSArray && (traitsOf(x).isImagined || !isExact) ? (placedIn(x, this.operand(pc, 3)) ?? contentsOf(x)) : asFound(one(found));
    if (op === Op.GetSuperProp) return one(found);
    if (isRead(op) || op === Op.GetElem) {
      if (x instanceof TypedArray && op === Op.GetElem && this.expectsNothing(pc, INTEGERS)) {
        if (notes) this.code.observed!.kinds[pc] |= EVENTFUL;
        return (x.kind === Elem.F32 || x.kind === Elem.F64 ? NUMBERS : one(found).vague()).or(NOTHING);
      }
      if (x instanceof TypedArray && op === Op.GetElem && (x.kind === Elem.F32 || x.kind === Elem.F64)) return NUMBERS;
      if (x instanceof TypedArray && op === Op.GetElem && x.kind === Elem.U32 && !this.terrain.isIndex(pc)) return WHOLE_NUMBERS;
      if (x instanceof TypedArray && key === "byteOffset" && x.whole === x.block) return ZERO;
      if (!(x instanceof JSObject) || x instanceof TypedArray) return isValue(found) ? one(found).vague() : one(found);
      if (x instanceof JSArray && typeof key !== "string" && !(key instanceof JSSymbol)) return isExact && !traitsOf(x).isImagined && traitsOf(x).contents().samples.isUnknown ? asFound(one(found)) : this.elementOf(pc, x, found, key);
      if (key === null) return anyPropertyOf(x, typeof y === "number");
      if (notes && found === undefined && isDecoration(key)) noteShape(this.code.observed!, pc, NO_SHAPE);
      const all = this.asCounter(pc, x, key, load(x, key, isReallyHeld(x, key, found) ? found : this.standIn(pc, found)));
      if (notes) noteAllHeld(x, key, all.only(v => v instanceof PlainObject));
      if ((x.flags & O.Exotic) !== 0 || (isValue(found) && !(x instanceof PlainObject) && (x.shape.find(key) < 0 || (x.shape.flagsAt(x.shape.find(key)) & P.Accessor) !== 0))) return all.vague();
      return found === undefined && !(op === Op.GetProp && isInstance(x)) && !traitsOf(x).contents().samples.isUnknown ? all.or(contentsOf(x)) : all;
    }
    const made = this.standIn(pc, found);
    if (op === Op.CopyArray) traitsOf(made).isCopy = true;
    if (op === Op.NewArray) for (let i = 0; i < this.operand(pc, 3); i++) traitsOf(made).contents().addAt(i, R[this.operand(pc, 2) + i]);
    if (isBetween(op, Op.Arguments, Op.Rest) && made instanceof JSObject) frame.given.slice(1 + (op === Op.RestArray || op === Op.Rest ? this.code.parameters : 0)).forEach((given, i) => traitsOf(made).contents().addAt(i, given));
    if (notes && (op === Op.NewArray || op === Op.NewObject)) {
      this.put(this.operand(pc, 1), op === Op.NewArray ? made : found);
      noteWritten(this.code, pc, windowAt(stack, this.base));
    }
    return one(made);
  }

  private makesText(op: Op, reads: int[]): boolean {
    return op === Op.ToText || op === Op.ToStr || (op === Op.Add && reads.some(r => typeof this.get(r) === "string"));
  }

  private isLongProduct(frame: Frame, pc: int, op: Op): boolean {
    if (op !== Op.Mul && op !== Op.MulI) return false;
    const isSmall = (r: int): boolean => frame.registers[r].isConstant && frame.registers[r].values.every(v => isInt32(v) && Math.abs(v) < 16);
    if (op === Op.MulI ? this.operand(pc, 3) < 16 : this.terrain.reads(pc).some(isSmall)) return false;
    const isPiece = (k: int): boolean => this.terrain.isPiece(pc, this.operand(pc, k));
    const goesWith = (k: int): boolean => isPiece(k) || this.terrain.isSetting(pc, this.operand(pc, k));
    return !(op === Op.MulI ? isPiece(2) : (isPiece(2) && goesWith(3)) || (isPiece(3) && goesWith(2))) && this.terrain.isReduced(pc);
  }

  private mayBeLarge(pc: int, op: Op, x: JS, y: JS): boolean {
    if (op === Op.Mul) return [x, y].some(v => typeof v === "number" && Math.abs(v) > 65535);
    return op === Op.Pow || (op === Op.Add && this.terrain.accumulates(pc));
  }

  private asCounter(pc: int, holder: JS, key: Key, all: Samples): Samples {
    const { counters } = traitsOf(holder);
    let at = this.terrain.after[pc];
    while (opAt(this.code, at) === Op.ToNumeric || opAt(this.code, at) === Op.Mov) at = this.terrain.after[at];
    if (isBetween(opAt(this.code, at), Op.Inc, Op.Dec) && this.operand(at, 1) === this.operand(pc, 1)) counters.add(key);
    return counters.has(key) && all.values.some(v => isInt32(v)) ? all.only(v => v == null || (typeof v === "number" && Number.isInteger(v))) : all;
  }

  private isCompared(pc: int): boolean {
    const reader = this.code.starts.find(at => at > pc && registersRead(this.code, at).includes(this.operand(pc, 1)));
    return reader !== undefined && goesByOrder(opAt(this.code, reader));
  }

  private isHeldAgainst(pc: int): boolean {
    const next = this.terrain.after[pc];
    return isBetween(opAt(this.code, next), Op.JEq, Op.JStrictNe) && registersRead(this.code, next).includes(this.operand(pc, 1));
  }

  /** The test of the result makes no sense otherwise. */
  private expectsNothing(pc: int, found: Samples): boolean {
    const next = this.terrain.after[pc], op = opAt(this.code, next), r = this.operand(pc, 1);
    if (!registersRead(this.code, next).includes(r)) return false;
    if (isBetween(op, Op.JNullish, Op.JNeNull)) return !found.has(null);
    if ((op === Op.JTrue || op === Op.JFalse) && !found.isUnknown && found.values.every(v => v instanceof JSObject || typeof v === "string")) return true;
    const otherwise = this.terrain.after[next];
    return op === Op.JTrue && opAt(this.code, otherwise) === Op.LoadI && this.operand(otherwise, 1) === r && this.operand(otherwise, 2) === 0;
  }

  /** `list[i] |= bits`, and nothing else has put anything there. */
  private gathersBits(pc: int, list: JSArray): boolean {
    const store = this.code.starts.find(at => at > pc && opAt(this.code, at) === Op.SetElem);
    const reader = this.code.starts.find(at => at > pc && registersRead(this.code, at).includes(this.operand(pc, 1)));
    return store !== undefined && reader !== undefined && opAt(this.code, reader) === Op.Or && this.terrain.after[reader] === store && list.length === 0 && traitsOf(list).contents().peeked.isUnknown;
  }

  /** By a key that changes, in what is not a list. */
  private looksUp(frame: Frame, op: Op, reads: int[]): boolean {
    if (op !== Op.GetElem && op !== Op.SetElem && op !== Op.In) return false;
    const [o, key] = op === Op.In ? [reads[1], reads[0]] : [reads[0], reads[1]];
    return (typeof this.get(key) === "string" ? this.get(o) instanceof JSObject : this.get(o) instanceof PlainObject) && !frame.registers[key].isConstant;
  }

  private elementOf(pc: int, list: JSArray, found: JS, key: Key | null): Samples {
    const there = typeof key === "number" && (traitsOf(list).isImagined || this.isAsSpelt) && !traitsOf(list).contents().isLost ? traitsOf(list).contents().byIndex?.get(key) : undefined;
    if (there !== undefined) return asFound(there.samples);
    const any = contentsOf(list).or(one(found));
    const all = any.values.some(v => typeof v === "number") && !this.isTested(pc) ? any.only(v => v != null) : any;
    const { isPatchy } = traitsOf(list).contents();
    if (isPatchy || this.expectsNothing(pc, all)) {
      if (!(list instanceof MatchArray)) this.remark(pc, Met.End);
      return isPatchy ? all.doubted(Doubt.Missing) : all.or(NOTHING);
    }
    if (!hasHoles(list)) return all;
    traitsOf(list).contents().hasGaps ||= this.isTested(pc) && (!traitsOf(list).isImagined || !all.values.some(isValue));
    if (!traitsOf(list).contents().hasGaps) return all;
    this.remark(pc, Met.Hole);
    return all.or(NOTHING);
  }

  // ── calls ──

  /** In bad company only the name counts. */
  private calleesAmong(pc: int, all: Samples): Samples {
    const name = all.values.length >= 6 && all.values.some(v => typeof v === "string" || typeof v === "number") ? this.code.at.calleeNames.get(pc) : undefined;
    const named = name === undefined ? NONE : all.only(v => (v instanceof NativeFunction ? v.name : v instanceof Closure ? v.code.name : undefined) === name);
    return named.isUnknown ? all.only(v => v instanceof JSObject) : named;
  }

  private call(frame: Frame, pc: int, op: Op, reads: Gc<int[]>): int {
    const R = frame.registers;
    const callees = this.calleesAmong(pc, R[reads[0]]);
    const hasSelf = op === Op.CallMethod || op === Op.CallTwin;
    const isPlain = hasSelf || op === Op.Call || op === Op.New || op === Op.SuperCall;
    const firstArgument = op === Op.Call || op === Op.New ? 1 : 2;
    const args = isPlain ? reads.slice(firstArgument, op === Op.SuperCall ? -1 : reads.length) : [];
    if (callees.isUnknown && !R[reads[0]].isUnknown && (this.remarks.hasWorked.has(pc) || this.waitsAt(pc))) return this.cutShort();
    if (callees.isUnknown || op === Op.CallEval) {
      this.passOn(frame, pc, []);
      this.blind(frame, pc, reads);
      const called = this.code.at.calleeNames.get(pc) ?? "";
      return this.set(frame, pc, called === "split" ? answerOfSystem("readdir", []) : resultOfUnknown(called));
    }
    if (hasSelf && R[reads[1]].values.some(v => v != null)) R[reads[1]] = R[reads[1]].only(v => v != null);
    const crowd = op === Op.Call || op === Op.CallMethod ? crowdAmong(callees) : null;
    if (crowd !== null) return this.callOneOf(crowd, frame, pc, reads, [hasSelf ? R[reads[1]] : NOTHING, ...args.map(r => R[r])]);
    const before = this.excerpt(0, frame, reads);
    const name = this.code.at.calleeNames.get(pc);
    const lookup = hasSelf && this.lastLookup?.subject.core === R[reads[1]].core && this.lastLookup.result.core === R[reads[0]].core ? this.lastLookup : null;
    const returned: Samples[] = [];
    let returns = false;
    frame.narrowed = NOT_NARROWED;
    this.sortedOut = null;
    const wasCutShort = this.wasCutShort;
    this.wasCutShort = false;
    const isWide = callees.values.length >= WIDE && (op === Op.Call || op === Op.CallMethod) && (lookup !== null || !hasSelf) && reads.slice(1).every(r => R[r].isFound || !R[r].values.some(canBeCopied));
    const together = isWide ? this.callTogether(frame, pc, callees, lookup, args.map(r => R[r])) : null;
    if (together !== null) returned.push(together);
    returns = together !== null;
    for (const f of callees.values) {
      if (isWide && isOrdinaryFunction(f)) continue;
      const isItsOwn = (v: JS): boolean => name !== undefined && hasMethod(v, keyOfString(name), f);
      const trial = this.excerpt(1, before, reads);
      trial.registers[reads[0]] = one(f);
      if (lookup !== null && !lookup.ownersOf(f).isUnknown) trial.registers[reads[1]] = lookup.ownersOf(f).givenTo(R[reads[1]].owner, R[reads[1]].place);
      else if (hasSelf && before.registers[reads[1]].values.some(isItsOwn)) trial.registers[reads[1]] = before.registers[reads[1]].only(isItsOwn);
      const self = hasSelf ? trial.registers[reads[1]] : op === Op.SuperCall ? trial.registers[reads.at(-1)!] : NOTHING;
      const given: Gc<Samples[]> = [self, ...args.map(r => trial.registers[r])];
      const each = f instanceof Closure && isPlain ? this.callClosure(frame, trial, pc, op, reads, f, given) : this.callOther(frame, trial, pc, op, reads, f, given);
      returns ||= each !== null;
      if (each !== null) returned.push(each);
    }
    const result = union(returned);
    if (notes) this.noteGaps(before, pc);
    if (notes && callees.isFull) this.code.observed!.callees[pc] = MANY;
    if (returns) this.remarks.returning.add(pc);
    else if (!this.wasCutShort) this.remarks.endless.add(pc);
    this.wasCutShort ||= wasCutShort;
    if (!returns && !callees.isFull) return -1;
    for (const r of othersWritten(this.code, pc)) if (op === Op.SuperCall) R[r] = NOTHING;
    if (notes && op === Op.New) {
      for (const v of result.values) {
        this.put(this.operand(pc, 1), v);
        noteWritten(this.code, pc, windowAt(stack, this.base));
      }
    }
    const outcomes = callees.values.length === 1 && callees.values[0] instanceof Closure && isPlain && !makes(op) ? this.outcomes() : null;
    const k = firstArgument + this.sortedPlace - 1;
    const from = outcomes === null ? UNKNOWN : R[reads[k]];
    const parent = outcomes === null ? undefined : frame.derivedIn(reads[k]);
    const next = this.set(frame, pc, result);
    if (outcomes !== null && next >= 0) this.relate(frame, pc, reads, k, from, from.values.map(v => outcomes.get(v instanceof PlainObject ? sortOf(v) : -1) ?? UNKNOWN), parent);
    return next;
  }

  /** By the sort of an argument. */
  private sortedOut: Gc<Map<int, Samples>> | null = null;
  private sortedPlace = 0;

  private outcomes(): Gc<Map<int, Samples>> | null {
    return this.sortedOut;
  }

  private callOneOf(crowd: Crowd, frame: Frame, pc: int, reads: Gc<int[]>, given: Samples[]): int {
    crowd.take(given);
    wanted.add(crowd);
    census.noteCallOfAny(this.code, pc, crowd.members);
    this.note(frame, pc, reads);
    if (notes) this.code.observed!.callees[pc] = MANY;
    if (!crowd.returns && waits) return this.cutShort();
    this.remarks.returning.add(pc);
    return this.set(frame, pc, crowd.result.samples.isUnknown ? UNKNOWN : crowd.result.samples);
  }

  /** A module that is loaded when it is needed is part of the start. */
  private load(names: Samples, how: (name: string) => JS): Samples {
    if (!names.isExact || names.values.length > 16) return UNKNOWN;
    let all = NONE;
    for (const name of names.values) {
      if (typeof name !== "string") continue;
      const key = this.code.source.path + "\0" + name;
      if (!loaded.has(key)) loaded.set(key, forReal(() => how(name)));
      all = all.or(one(loaded.get(key)));
    }
    return all === NONE ? UNKNOWN : all;
  }

  /** Where so many functions are in question, it hardly matters who calls them. Null if none returns. */
  private callTogether(frame: Frame, pc: int, callees: Samples, lookup: Lookup | null, args: Samples[]): Samples | null {
    const key = callees.core.number * 32 + Math.min(args.length, 31);
    if (!families.has(key)) families.set(key, new Family(callees.values.filter(isOrdinaryFunction).map(f => f as Closure)));
    const family = families.get(key)!;
    family.take(lookup, args);
    family.update(this);
    for (const f of this.remarks.told.has(-1 - pc) && !notes ? NO_FUNCTIONS : family.members) census.noteCall(this.code, pc, f.code);
    this.remarks.told.add(-1 - pc);
    if (notes) this.code.observed!.callees[pc] = MANY;
    if (notes) this.code.observed!.kinds[pc] |= EXECUTED;
    if (notes) this.remarks.carriedOut.add(pc);
    if (this.caughtAt(pc) !== 0) this.passOn(frame, pc, family.calls);
    this.wasCutShort ||= family.isOpen;
    return family.result;
  }

  /** What is in files is input. */
  private askSystem(pc: int, f: Closure, given: Samples[]): Samples {
    const name = f.code.name.replace("Sync", "");
    const answer = answerOfSystem(name, given);
    if (notes) this.remarks.blind.add(pc);
    if (name !== f.code.name) return answer;
    for (const callback of given.at(-1)!.values) if (callback instanceof Closure) willBeCalled(callback, [NOTHING, one(null), answer]);
    if (given.at(-1)!.values.some(v => v instanceof Closure)) return NOTHING;
    const promise = this.standIn(pc, newPromise());
    traitsOf(promise).contents().add(answer);
    return one(promise);
  }

  /** Null if it does not return. */
  private callClosure(frame: Frame, trial: Frame, pc: int, op: Op, reads: Gc<int[]>, f: Closure, given: Gc<Samples[]>): Samples | null {
    this.note(trial, pc, reads);
    if (isOfHost(f) && !this.code.source.isInternal && f.code.source.path.includes("fs")) return this.askSystem(pc, f, given);
    if (f.code.pending !== null) compile(f.code, f.code.pending);
    if (!notes && op !== Op.New && !isTooLarge(f.code) && terrainOf(f.code).remembers) setUpForReal(f, given);
    this.choose(trial, reads, 0);
    const step = this.stepAt(trial, pc, reads);
    step.callee = f;
    step.given = given;
    this.carryOut(step);
    const call = step.calls.at(0);
    if (call === undefined) return UNKNOWN;
    const { maker, isMerged } = traitsOf(f), proto = notes && op === Op.New && !f.code.isClass ? f.instanceShape().proto : null;
    if (proto !== null && maker instanceof Case && !maker.isOnce && !isMerged) willBeImitated(proto);
    if (op === Op.Call || op === Op.CallMethod) this.noteCuts(pc, reads.slice(op === Op.Call ? 1 : 2), call.to.terrain);
    this.passOn(frame, pc, [call, ...step.more]);
    let outcome = this.outcomeOfAll(step, frame, makes(op));
    const isDelegated = this.terrain.delegated.has(pc) && canRunAtOnce(f);
    if (isDelegated && outcome !== null) return outcome.values.reduce<Samples>((all, v) => all.or(returnedBy(v)), NONE);
    if (notes && f.code.neverYields) f.code.observed!.kinds[f.code.starts.find(at => opAt(f.code, at) === Op.InitialYield)!] |= EVENTFUL;
    for (const v of outcome?.values.slice() ?? []) if (v instanceof PlainObject && call.to !== this && call.to.hasJustMade(v)) outcome = outcome!.replace(v, one(this.takeOver(pc, v)));
    return outcome;
  }

  private noteCuts(pc: int, args: int[], callee: Terrain): void {
    for (let i = 0; i < Math.min(args.length, callee.code.parameters); i++) {
      const sum = callee.useOf(-1 - i) === Use.Cuts ? this.terrain.lastWrite(pc, args[i]) : undefined;
      if (sum === undefined || opAt(this.code, sum) !== Op.Add || this.remarks.cut.has(sum)) continue;
      this.remarks.cut.add(sum);
      progress.news++;
    }
  }

  private hasJustMade(v: PlainObject): boolean {
    const t = traitsOf(v);
    return t.maker === this && !isInMemory(v) && !t.isMerged && canBeCopied(v);
  }

  private takeOver(pc: int, v: PlainObject): PlainObject {
    const key = -pc * 2 ** 24 - sortOf(v) - 2;
    if (!this.made.has(key)) {
      const own = copyOf(v);
      this.made.set(key, own);
      traitsOf(own).isImagined = true;
      traitsOf(own).maker = this;
    }
    const own = this.made.get(key) as PlainObject;
    isMadeAgain(own);
    for (const [name, pool] of traitsOf(v).fields) store(own, name, pool.at(v.shape, traitsOf(v)), false);
    return own;
  }

  private outcomeOfAll(step: Step, frame: Frame, constructs: boolean): Samples | null {
    let all: Samples | null = null;
    const place = terrainOf(step.calls[0].to.code).sorted + 1;
    const bySort: Gc<Map<int, Samples>> = new Map<int, Samples>();
    for (const call of [step.calls[0], ...step.more]) {
      const outcome = this.outcomeOf(call, frame, constructs);
      if (outcome !== null) all = (all ?? NONE).or(outcome);
      if (step.more.length > 0 && place > 0) for (const v of call.given[place].values) bySort.set(v instanceof PlainObject ? sortOf(v) : -1, outcome ?? NONE);
    }
    this.sortedPlace = place;
    this.sortedOut = step.more.length > 0 && place > 0 && !step.calls[0].to.isInSequence && step.more[0].given[place] !== step.calls[0].given[place] ? bySort : null;
    return all;
  }

  private outcomeOf(call: Call, frame: Frame, constructs: boolean): Samples | null {
    const isOpen = call.to.result.samples === NONE && (call.to.isRunning || call.to.wasCutShort || putOff.has(call.to));
    if (call.to.throws) this.raise(frame, this.at, false);
    if (!notes && call.to.hasYetToSee(call.given)) {
      this.wasCutShort = this.isPending = true;
      return null;
    }
    if (call.to.returns || (isOpen && !waits && !call.to.isNew())) return call.to.conclude(this, call.given, frame, constructs);
    this.wasCutShort ||= isOpen;
    return null;
  }

  /** `this` and the arguments of what is really called, if they are plain to see. */
  private passedOn(frame: Frame, trial: Frame, op: Op, reads: int[], f: JS, given: Gc<Samples[]>): Gc<Samples[]> | null {
    const R = trial.registers;
    if (op === Op.CallTwin) return given;
    if (f === realm.call && op === Op.CallMethod) return given.length > 1 ? given.slice(1) : [NOTHING];
    const spreads = op === Op.CallSpread && f instanceof Closure;
    if (!spreads && (f !== realm.apply || !R[reads[1]].values.every(v => v instanceof Closure))) return null;
    if (op === Op.CallForward) return R[reads[3]].has(undefined) ? [R[reads[2]], ...frame.given.slice(1)] : null;
    if (op === Op.ForwardRest) return [R[reads[2]], ...frame.given.slice(1 + this.code.parameters)];
    const lists = spreads ? R[reads[2]] : op === Op.CallApply ? R[reads[3]].only(v => v != null) : UNKNOWN;
    if (lists.isUnknown || !lists.values.every(v => v instanceof JSArray)) return null;
    for (const list of lists.values) refill(list);
    const length = Math.min(Math.max(...lists.values.map<int>(v => (v as JSArray).length)), 12);
    const all: Gc<Samples[]> = [R[reads[spreads ? 1 : 2]]];
    for (let i = 0; i < length; i++) all.push(union(lists.values.map(v => placedIn(v as JSArray, i) ?? contentsOf(v))));
    return all.some(each => each === NONE) ? null : all;
  }

  /** There is nothing to be learned from trying it with these. */
  private isLikeBefore(tried: Set<number>, reads: int[], name: string): boolean {
    if (tried.size < 8) return tried.add(-1 - tried.size).size < 0;
    let hash = 0;
    const isAbstract = KNOWN_EFFECTS.includes(name);
    for (const r of reads) {
      const v = this.get(r);
      hash = (Math.imul(hash, 31) + (isAbstract && v instanceof JSObject ? kindOf(v) : v instanceof PlainObject && !LOOK_CLOSELY.includes(name) ? 0 : sortOf(v))) >>> 0;
    }
    return tried.size === tried.add(hash).size;
  }

  private callOther(frame: Frame, trial: Frame, pc: int, op: Op, reads: Gc<int[]>, f: JS, given: Gc<Samples[]>): Samples | null {
    if (isRequire(f) && given.length > 1) return this.note(trial, pc, reads), this.load(given[1], name => callWith(f, undefined, [name]));
    const passesOn = (f === realm.call || f === realm.apply) && reads.length > 1;
    const name = f instanceof NativeFunction ? f.name : "";
    const targets = passesOn ? trial.registers[reads[1]] : one(f);
    if (!isHarmless(f) || !targets.values.every(isHarmless) || targets.isUnknown) {
      this.note(trial, pc, reads);
      this.blind(trial, pc, reads.slice(1));
      if (!passesOn) this.knowsCallee(pc);
      this.passOn(frame, pc, []);
      return name.endsWith("Sync") ? answerOfSystem(name.slice(0, -4), given) : resultOfUnknown(name);
    }
    const passed = this.passedOn(frame, trial, op, reads, f, given);
    if (passed !== null) {
      let all: Samples | null = null;
      for (const target of op === Op.CallTwin ? [f] : targets.values.slice()) {
        if (op !== Op.CallTwin) trial.registers[reads[1]] = one(target);
        this.choose(trial, reads, 0);
        const step = this.stepAt(trial, pc, reads);
        step.callee = op === Op.CallTwin ? this.code.functions[positionAt(this.code, pc + 6)] : target;
        step.given = passed;
        this.carryOut(step);
        const call = step.calls.at(0);
        if (call !== undefined && (op === Op.CallTwin ? call.to.code === step.callee : call.to.fn === target)) {
          this.passOn(frame, pc, [call]);
          const outcome = this.outcomeOfAll(step, frame, false);
          if (outcome !== null) all = (all ?? NONE).or(outcome);
          continue;
        }
        all = (all ?? NONE).or(step.hasThrown ? NONE : this.builtinResult(pc, target, step.given, this.get(this.operand(pc, 1))));
        const tried = new Set<number>();
        for (let i = 1; target instanceof NativeFunction && i < this.combinations(trial, reads); i++) {
          this.choose(trial, reads, i);
          if (this.isLikeBefore(tried, reads, target.name)) continue;
          const next = this.stepAt(trial, pc, reads);
          this.carryOut(next);
          if (!next.hasThrown) all = all.or(this.builtinResult(pc, target, step.given, this.get(this.operand(pc, 1))));
        }
        if (all === NONE) all = UNKNOWN;
      }
      this.note(trial, pc, reads);
      return all;
    }
    const makesBytes = makes(op) && f instanceof NativeFunction && f.isOfLanguage && name.endsWith("ArrayBuffer");
    if (makesBytes || (makes(op) && f instanceof NativeFunction && realm.typedConstructors.includes(f))) {
      const isSize = (s: Samples): boolean => s.isUnknown || (!s.isExact && s.values.every(v => typeof v === "number"));
      for (const r of reads) if (isSize(trial.registers[r])) trial.registers[r] = INTEGERS;
      for (let i = 1; i < given.length; i++) if (given[i].isUnknown) given[i] = INTEGERS;
      if (!given.slice(1).every(each => each.isConstant)) this.knowsCallee(pc);
    }
    const stepped = given[0].values.filter(v => v instanceof GeneratorObject || v instanceof AsyncGenerator);
    if (f instanceof Resolve && given.length > 1) traitsOf(f.promise).contents().add(awaited(given[1]));
    if (stepped.length > 0 || f instanceof Resolving || given.some(g => g.isUnknown) || reads.some(r => trial.registers[r].isUnknown)) {
      this.note(trial, pc, reads);
      this.blind(trial, pc, reads.slice(1));
      if (!passesOn && !(f instanceof Closure) && !(f instanceof BoundFunction)) this.knowsCallee(pc);
      this.passOn(frame, pc, []);
      const made = f instanceof NativeFunction && f.onlyComputes && !given[0].isUnknown ? someBuffer(name, given[0].values.at(0)) : BLANK;
      return f instanceof Resolving ? NOTHING : made !== BLANK ? one(this.standIn(pc, made)) : resultOfBuiltin(name, given, BLANK);
    }
    let result = NONE;
    const changes = ["assign", "defineProperty", "defineProperties", "setPrototypeOf", "freeze", "seal", "preventExtensions"].includes(name) && given.length > 1;
    const first = op === Op.Call || op === Op.New ? 1 : 2;
    const combinations = this.combinations(trial, reads);
    const tried = new Set<number>();
    const looksForMatch = given.some(each => each.values.some(v => v instanceof RegExpObject));
    for (let i = 0; i < (looksForMatch ? 3 : 1) * combinations; i++) {
      this.choose(trial, reads, i);
      if (i >= combinations && !(op === Op.CallMethod && reads.length > 2 && provideMatch(name, this.get(reads[1]), this.get(reads[2]), i < 2 * combinations, (k, v) => this.put(reads[k + 1], v)))) continue;
      if (i < combinations && f instanceof NativeFunction && !passesOn && this.isLikeBefore(tried, reads, name)) continue;
      const isCostly = reads.some(r => isBulky(this.get(r)));
      if (isCostly && this.costly.has(notes ? -pc : pc)) {
        result = result.or(this.costly.get(notes ? -pc : pc)!);
        continue;
      }
      for (const r of reads) refill(this.get(r));
      const o = changes ? this.get(reads[first]) : undefined;
      if (isBuiltIn(o)) continue;
      const copy = canBeCopied(o) ? copyOf(o) : o;
      if (changes) this.put(reads[first], copy);
      if (op === Op.CallMethod) plausibleArguments(name, given, this.get(reads[1]), (k, v) => this.put(reads[k + 1], v));
      if (makesBytes && op === Op.New && given.length > 1 && !given[1].isExact) this.put(reads[1], 64);
      if (op === Op.New && given.length > 1) plausibleView(given, this.get(reads[1]), (k, v) => this.put(reads[k], v));
      const lists = reads.map(r => this.get(r)).filter(v => v instanceof JSArray || v instanceof Collection);
      const step = this.stepAt(trial, pc, reads);
      this.carryOut(step);
      for (const list of lists) absorb(list);
      if (step.hasThrown || step.calls.length > 0 || name === "parse") this.passOn(frame, pc, step.calls);
      if (REARRANGE.includes(name)) for (const list of lists) traitsOf(list).contents().scatter();
      if (step.hasThrown) continue;
      const answers = step.calls.map(c => c.to.conclude(this, c.given, frame, makes(op) || name === "construct"));
      let found = this.get(this.operand(pc, 1));
      if (o instanceof JSObject && copy instanceof JSObject) {
        const now = copy !== o && copy.shape !== o.shape ? advanced(o as PlainObject, copy as PlainObject, given[1].isFound) : o;
        if (now !== o) frame.replaceAll(new Map<JS, Samples>([[o, one(now)]]));
        this.changesShapes ||= now !== o;
        takeStock(now, copy, 0);
        if (found === copy) found = now;
      }
      const isPassedOn = answers.length === 1 && (passesOn || f instanceof Closure || f instanceof BoundFunction || name === "apply" || name === "construct");
      result = result.or(isPassedOn ? answers[0] : this.builtinResult(pc, f, given, found));
      if (found instanceof JSPromise && given[0].values.some(v => v instanceof JSPromise)) this.react(step, name, given, this.standIn(pc, found));
      if (isCostly) this.costly.set(notes ? -pc : pc, (result = found instanceof JSObject ? result : result.or(resultFor(name, given[0])).vague()));
    }
    const made = result === NONE && f instanceof NativeFunction && f.onlyComputes ? someBuffer(name, given[0].values.at(0)) : BLANK;
    return made !== BLANK ? one(this.standIn(pc, made)) : result === NONE ? resultFor(name, given[0]) : result;
  }

  /** `then`, `catch` or `finally` */
  private react(step: Step, name: string, given: Samples[], promise: JS): void {
    const value = awaited(given[0]);
    if (name !== "then" || !given.at(1)?.values.some(f => f instanceof Closure)) traitsOf(promise).contents().add(value);
    for (let i = 1; i < given.length; i++) {
      const gets = name === "finally" ? NOTHING : name === "then" && i === 1 ? value : someError();
      if (gets === NONE && waits) continue;
      for (const f of given[i].values) {
        if (!(f instanceof Closure)) continue;
        if (f.code.pending !== null) compile(f.code, f.code.pending);
        if (isTooLarge(f.code)) continue;
        const args = [NOTHING, gets === NONE ? UNKNOWN : gets].slice(0, f.code.parameters + 1);
        const to = caseFor(step, f, args, undefined, false);
        census.noteCall(this.code, step.pc, f.code);
        to.update(args);
        if (name !== "finally") traitsOf(promise).contents().add(awaited(to.resultFor(args)));
      }
    }
  }

  private builtinResult(pc: int, f: JS, given: Samples[], found: JS): Samples {
    if (f instanceof NativeFunction && f.name === "parse" && !given.every(each => each.isConstant)) closeGaps(found);
    if (f instanceof NativeFunction && f.name === "pow" && !given.every(each => each.isConstant)) return given.slice(1).every(each => each.values.every(v => isInt32(v))) && !this.terrain.scales(pc) && !this.terrain.endsNegated(pc) ? INTEGERS : NUMBERS;
    if (f instanceof NativeFunction && (f.name === "hasOwnProperty" || f.name === "hasOwn") && !given.at(-1)!.isConstant) this.knowsCallee(pc);
    const isNew = found instanceof JSObject && !isKnown(found);
    if (found instanceof JSArray && f instanceof NativeFunction && (f.name === "keys" || f.name === "getOwnPropertyNames")) for (const name of found.elems) if (typeof name === "string") literals.add(name);
    const parent = isNew && found instanceof PlainObject && f instanceof NativeFunction && f.name === "create" ? found.shape.proto : null;
    if (parent !== null && traitsOf(parent).generation >= 2) return asFound(one(parent));
    const made = this.standIn(pc, found);
    if (found instanceof JSArray && f instanceof NativeFunction && f.name === "keys" && given.length > 1) listed.set(made, given[1].values.length === 1 && given[1].values[0] instanceof PlainObject && found.length < MOST_NAMES ? found.elems.map<JS>(name => name as JS) : []);
    if (f === realm.arrayConstructor && given.length > 2) for (let i = 1; i < given.length; i++) traitsOf(made).contents().addAt(i - 1, given[i]);
    if (parent !== null) traitsOf(made).generation = traitsOf(parent).generation + 1;
    if (isNew && found instanceof PlainObject && made instanceof PlainObject) takeStock(made, found, 0);
    return resultOfBuiltin(f instanceof NativeFunction ? f.name : "", given, made);
  }
}

/** The names that `Object.keys` has found, if they are those of one object. */
const listed = new Map<JS, Gc<JS[]>>();
const RETURNED = -2;
const CALLS_TO_CATCH = 3;
let errors: Samples | null = null;

function someError(): Samples {
  return (errors ??= new Samples(new Core([realm.newError(realm.typeErrorProto, TEXT)]), true, true));
}

const LOOK_CLOSELY = ["assign", "defineProperty", "defineProperties", "setPrototypeOf", "getPrototypeOf", "create", "keys", "values", "entries", "freeze", "String", "stringify", "getOwnPropertyNames", "getOwnPropertyDescriptor"];
const KNOWN_EFFECTS = ["push", "unshift", "pop", "shift", "at", "indexOf", "lastIndexOf", "includes", "join", "slice", "concat", "splice", "reverse", "isArray", "test"];
const REARRANGE = ["push", "shift", "unshift", "splice", "sort", "reverse", "fill", "copyWithin", "call", "apply"];
const ZERO = one(0);
let cases = 0;
const scopesByVariables = new Map<Fixed<JS>, Scope>();
const putOff = new Set<Case>();
const roots: Case[] = [];
const callbacks = new Set<Code>();

/** Some operands are not up to the program. */
function suits(op: Op, k: int, v: JS): boolean {
  if (op === Op.Join) return typeof v === "string";
  if (op === Op.GetPrivate || op === Op.PrivateIn || op === Op.SetPrivate || op === Op.AddPrivate) return k === (isRead(op) ? 1 : 2) ? v instanceof JSSymbol : k > 0 || op !== Op.AddPrivate || v instanceof JSObject;
  if (op === Op.CallSpread || op === Op.NewSpread || op === Op.CallEval) return k === 2 ? v instanceof JSArray : k === 0 || op !== Op.NewSpread || v instanceof JSObject;
  if (k === 1) return op === Op.SetFields ? v instanceof Closure : (op !== Op.SetHome && op !== Op.SuperCall) || v instanceof JSObject;
  if (k > 0) return true;
  if (defines(op) || op === Op.InitElem || op === Op.InitKeyed || op === Op.DefineMethod || op === Op.CopyProps || op === Op.SetProtoOf) return v instanceof JSObject;
  if (isBetween(op, Op.ArrayPush, Op.ArraySpread)) return v instanceof JSArray;
  if (isBetween(op, Op.SetName, Op.SetFields) || op === Op.InitFields || op === Op.SuperHome || op === Op.SuperBase || op === Op.GetSuperProp) return v instanceof Closure;
  if (op === Op.IterNext || op === Op.IterNextPair || isBetween(op, Op.IterExpose, Op.IterSetDone)) return v instanceof Iter;
  if (op === Op.ForInNext) return v instanceof NameEnumerator || v instanceof Enumerator;
  if (op === Op.IterStep || op === Op.IterRest) return v == null || v instanceof Iter || v instanceof JSArray;
  return op === Op.RestoreScope ? v instanceof Scope : op !== Op.DerefImport || v instanceof Import;
}

function suitsInner(which: Inner, x: JS): boolean {
  if (which === Inner.IsKeyed || which === Inner.IsPlain || which === Inner.IsTyped || which === Inner.IsArray || which === Inner.NoteKeys || which === Inner.IsGenerator || which === Inner.IsIterator) return x !== BLANK;
  if (which === Inner.Create || which === Inner.ToSort) return x instanceof JSArray || x instanceof TypedArray;
  if (which === Inner.Entries) return x instanceof Collection;
  if (which === Inner.GoesOn || which === Inner.LastValue || which === Inner.LastKey) return x instanceof CollectionIterator;
  if (which === Inner.Copy) return x instanceof JSArray;
  if (which === Inner.Array) return isInt32(x) && x >= 0 && x < 64;
  return which === Inner.HasKeys ? x instanceof Closure : x instanceof JSObject;
}

function hasMethod(v: JS, key: Key, f: JS): boolean {
  const o = v instanceof JSObject ? v : typeof v === "string" ? realm.stringProto : typeof v === "number" ? realm.numberProto : realm.objectProto;
  const holder = o.shape.find(key) >= 0 ? o : inheritedFrom(o.shape, key);
  return holder !== null && load(holder, key, holder.slot(holder.shape.find(key))).sorts.includes(sortOf(f));
}

function lacks(v: JS, key: Key): boolean {
  if (v instanceof PlainObject || v instanceof JSArray) return !v.shape.isDict && v.shape.find(key) < 0 && inheritedFrom(v.shape, key) === null && !isVirtualKey(key);
  const proto = typeof v === "string" ? realm.stringProto : typeof v === "number" ? realm.numberProto : typeof v === "boolean" ? realm.booleanProto : null;
  return proto !== null && proto.shape.find(key) < 0 && inheritedFrom(proto.shape, key) === null;
}

function isOneOfSeveral(o: JS, all: Samples): boolean {
  return o instanceof PlainObject && all.values.some(v => v instanceof JSObject && v !== o && !(v instanceof PlainObject && v.born === o.born && o.born >= Born.First));
}

function willBeImitated(proto: JSObject): void {
  imitated.set(firstLike(rootShape(proto)), 1);
}

function standsForMany(o: JSObject): boolean {
  const t = traitsOf(o);
  return t.isMerged || (t.isImagined && !t.isAlone);
}

function takeStock(o: JSObject, like: JSObject, from: int): void {
  for (let i = from; i < Math.min(like.shape.count, from + 64); i++) {
    const key = like.shape.table.keys[i];
    if (key !== EMPTY) store(o, key as Key, one(like.slot(i)), notes);
  }
}

function anyPropertyOf(o: JSObject, isByNumber: boolean): Samples {
  let all = contentsOf(o);
  for (let i = 0; i < Math.min(o.shape.count, 128); i++) {
    const key = o.shape.table.keys[i];
    if (key !== EMPTY && (!isByNumber || typeof key === "number") && o instanceof PlainObject && !(o.slot(i) instanceof Accessor)) all = all.or(load(o, key as Key, o.slot(i)));
  }
  return all.or(NOTHING).vague();
}

function isTooLarge(code: Code): boolean {
  return code.at.labels.size * code.registers > TOO_LARGE || code.observed === null;
}

function willBeCalled(f: Closure, given: Samples[] = []): void {
  const pending = f.code.pending;
  if (callbacks.has(f.code) || f.code.isClass) return;
  callbacks.add(f.code);
  if (pending !== null) compile(f.code, pending);
  if (isTooLarge(f.code)) return;
  if (TELLS === "reach") console.error("reach", f.code.start, f.code.name, lineAndColumn(f.code.source, sourcePosition(f.code, 0)), "from", running?.code.start ?? -1, "blind", running === null ? "0:0" : lineAndColumn(running.code.source, sourcePosition(running.code, running.at & 0xfffffff)));
  const root = new Case(f, false, undefined);
  root.isDoubtful = true;
  for (let i = 0; i <= f.code.parameters; i++) root.given.push(given.at(i) ?? UNKNOWN);
  roots.push(root);
}

const wanted = new Set<Crowd>();

function callAll(crowd: Crowd): void {
  for (const f of [...crowd.members.values()]) {
    const pending = f.code.pending;
    if (pending !== null) compile(f.code, pending);
    if (isTooLarge(f.code) || f.code.isClass) continue;
    const all = remarksOn(f.code).cases;
    if (TELLS === "reach" && all.size === 0) console.error("reach", f.code.start, f.code.name, lineAndColumn(f.code.source, sourcePosition(f.code, 0)), "from", running?.code.start ?? -1, "crowd", running === null ? "0:0" : lineAndColumn(running.code.source, sourcePosition(running.code, running.at & 0xfffffff)));
    if (!all.has("crowd")) all.set("crowd", new Case(f, false, undefined));
    const it = all.get("crowd")!;
    const given = crowd.given.slice(0, f.code.needsArguments ? crowd.given.length : f.code.parameters + 1).map(pool => pool.samples);
    it.update(given);
    if (it.returns) crowd.result.add(it.conclude(it, given, new Frame([], [], f.scope), false));
    crowd.returns ||= it.returns;
  }
}

/** There are only so many closures that the program has really made. */
function familyOf(fn: Closure): int {
  return traitsOf(fn.scope).isImagined ? 0 : traitsOf(fn.scope).number;
}

function caseFor(step: Step, fn: Closure, given: Samples[], newTarget: JSObject | undefined, isSorted: boolean): Case {
  const all = remarksOn(fn.code).cases;
  const { recursive, running } = remarksOn(fn.code);
  const family = familyOf(fn);
  if (running.includes(family)) recursive.add(family);
  const isRecursive = recursive.has(family);
  const feedsOnItself = given.some(g => g.values.some(v => v instanceof Closure && v.scope.parent !== null && makers.get(v.code) === fn.code));
  const isCostly = remarksOn(fn.code).steps > 100000 + 400 * fn.code.starts.length;
  if (isRecursive || isCostly) for (let i = 0; i < given.length; i++) given[i] = given[i].vague();
  const isLoaded = fn === step.callee && step.of.get(step.reads[0]) === realm.call && census.realCounts(step.of.code)[0] > 3;
  const setsUp = isLoaded && fn.code.functions.length > 0 && fn.code.parameters >= 2 && (all.size === 0 || all.has("")) && census.realCounts(fn.code)[0] === 0;
  const isOnce = setsUp || step.of.happensOnce(step.pc);
  const count = fn.code.needsArguments ? given.length + "#" : "";
  const which = one(fn).spell(!isRecursive || family !== 0) + (newTarget === undefined ? "" : one(newTarget).spell(true));
  let names = "";
  for (const r of terrainOf(fn.code).naming) {
    const name = given.at(r + 1)?.isConstant === true ? given[r + 1].values[0] : undefined;
    if (typeof name === "string" && name.length < 40) names += name + "\0";
  }
  const isNamed = names !== "";
  const isYoung = remarksOn(fn.code).builds && !given[0].isFound && given[0].values.length === 1 && canBeCopied(given[0].values[0]);
  let callbacks = "";
  for (let i = 1; i < given.length; i++) {
    const functions = given[i].values.filter(v => v != null);
    const only = functions.length === 1 ? functions[0] : undefined;
    if (only instanceof Closure) callbacks += "," + sortOf(only) + "." + familyOf(only);
  }
  const rest = names + count + family + (newTarget === undefined ? "" : one(newTarget).spell(true)) + callbacks + (isYoung ? ":" + given[0].sorts[0] : "") + (isSorted && terrainOf(fn.code).lists ? given[terrainOf(fn.code).sorted + 1].spell(false) : "") + "*";
  let key = setsUp ? "" : names + (isOnce && !isSorted ? step.of.number + ":" + step.pc + ":" + which : count + which + callbacks + (isSorted ? given[terrainOf(fn.code).sorted + 1].spell(false) : given.map(g => g.spell(!isRecursive && !isNamed && !feedsOnItself)).join("")));
  if (!all.has(key) && all.size >= Math.max(ROOM_FOR_CASES / (1 + cases / 3000) / fn.code.starts.length, isNamed || isSorted ? 100 + 8000 / fn.code.starts.length : 6)) key = rest;
  if (isCostly && !setsUp) key = rest;
  if (all.size === 0 && !makers.has(fn.code) && !setsUp) noteMaker(fn.code, fn.code, 1);
  const site = step.of.number * 2 ** 24 + step.pc;
  const call = all.has(key) || isSorted || isOnce || key === rest ? "" : site + ":" + which + rest;
  const former = remarksOn(fn.code).madeFor.get(call);
  if (former?.site === site && former.isMoreOrLess(given)) {
    all.delete(former.key);
    all.set((former.key = key), former);
  }
  const isNew = !all.has(key);
  if (TELLS === "reach" && all.size === 0) console.error("reach", fn.code.start, fn.code.name, lineAndColumn(fn.code.source, sourcePosition(fn.code, 0)), "from", step.of.code.start, step.of.code.name, lineAndColumn(step.of.code.source, sourcePosition(step.of.code, step.pc & 0xfffffff)));
  if (isNew) all.set(key, new Case(fn, isOnce && !key.endsWith("*"), newTarget));
  if (isNew && call !== "") remarksOn(fn.code).madeFor.set(call, all.get(key)!);
  all.get(key)!.key = key;
  all.get(key)!.site = isNew || all.get(key)!.site === site ? site : -1;
  all.get(key)!.isDoubtful = step.of.isDoubtful && (isNew || all.get(key)!.isDoubtful);
  if (!isAlike(all.get(key)!.fn, fn)) unite(all.get(key)!.fn, fn);
  return all.get(key)!;
}

function answer(step: Step, fn: Closure, self: JS, args: Args, newTarget: JSObject | undefined): JS {
  "use gate";
  const hasSetUp = fn.code.parameters === 0 && newTarget === undefined && census.realCounts(fn.code)[0] === 1;
  if (hasSetUp && step.of.isDoubtful) return undefined;
  const isPlain = (step.callee === fn || step.callee === fn.code) && step.calls.length === 0;
  const isBeingMade = newTarget !== undefined && self instanceof PlainObject && !isKnown(self);
  const given = isPlain ? step.given.slice() : [isBeingMade ? NOTHING : step.samplesOf(self)];
  if (isBeingMade) given[0] = one(step.of.standIn(step.pc, self));
  for (let i = 0; !isPlain && i < Math.min(args.length, fn.code.needsArguments ? 16 : fn.code.parameters); i++) given.push(step.samplesOf(args.at(i)));
  if (!fn.code.needsArguments && given.length > fn.code.parameters + 1) given.length = fn.code.parameters + 1;
  step.isEventful ||= takeUnusual();
  census.noteCall(step.of.code, step.pc, fn.code);
  const assigned = terrainOf(fn.code).assigned + 1;
  const names = isPlain && assigned > 0 && assigned < given.length && given[assigned].isExact && given[assigned].values.every(v => typeof v === "string") ? given[assigned].values.slice() : [];
  for (let i = 0; names.length > 1 && i < names.length; i++) {
    const some = given.slice();
    some[assigned] = one(names[i]);
    const each = caseFor(step, fn, some, newTarget, false);
    each.isInSequence = true;
    if (i > 0) each.comesAfter = keyOfString(names[i - 1] as string);
    each.update(some);
    (i === 0 ? step.calls : step.more).push(new Call(each, some));
  }
  if (names.length > 1) return undefined;
  const called = terrainOf(fn.code).called + 1;
  const functions = isPlain && called > 0 && called < given.length && given[called].values.length <= 40 ? given[called].values.filter(v => v instanceof Closure) : [];
  for (const f of functions.slice(1)) {
    const some = given.slice();
    some[called] = one(f);
    const each = caseFor(step, fn, some, newTarget, false);
    each.update(some);
    step.more.push(new Call(each, some));
  }
  if (functions.length > 1) given[called] = given[called].only(v => v === functions[0] || !(v instanceof Closure));
  const place = terrainOf(fn.code).sorted + 1;
  const sorted = isPlain && functions.length < 2 && remarksOn(fn.code).steps <= (terrainOf(fn.code).lists ? 1000000 : 100000) && (place > 0 || terrainOf(fn.code).listsItself) && place < given.length ? [...new Set<int>(given[place].values.filter(v => v instanceof PlainObject).map(sortOf))] : [];
  for (const sort of sorted.slice(1)) {
    const some = given.slice();
    some[place] = given[place].only(v => sortOf(v) === sort);
    const each = caseFor(step, fn, some, newTarget, true);
    each.update(some);
    step.more.push(new Call(each, some));
  }
  if (sorted.length > 0 && given[place].values.some(v => !(v instanceof PlainObject))) {
    const some = given.slice();
    some[place] = given[place].only(v => !(v instanceof PlainObject));
    const each = caseFor(step, fn, some, newTarget, true);
    each.update(some);
    step.more.push(new Call(each, some));
  }
  if (sorted.length > 0) given[place] = given[place].only(v => sortOf(v) === sorted[0]);
  const to = caseFor(step, fn.code.source.isTwin ? (step.of.standIn(step.pc + 1, fn) as Closure) : fn, given, newTarget, sorted.length > 0);
  if (isBeingMade) traitsOf(given[0].at(0)).builder = to;
  to.update(given);
  takeUnusual();
  const result = to.resultFor(given);
  step.calls.push(new Call(to, given));
  if (step.calls.length > 300000) throwRange("");
  if (step.calls.length > 4 && result.values.some(v => v instanceof PlainObject && v.shape.find("done") >= 0)) return resultObject(undefined, true);
  return result.isUnknown ? undefined : result.at(step.choice);
}

// ── what really happens ──

class Snapshot {
  constructor(
    readonly fn: Closure,
    readonly pc: int,
    readonly frame: Frame,
    readonly newTarget: JSObject | undefined,
  ) {}

  readonly loadsBefore: int = loads;
}

/** What a module finds out while others are yet to be loaded will not come out differently. */
let loads = 0;
const loading = new Set<Code>();

function noteLoad(fn: Closure, depth: u16): void {
  const caller = frames[(depth - 1) & 0xffff]?.code.observed ?? null;
  if (!fn.code.isProgram && !(fn.code.parameters >= 2 && fn.code.name === "" && caller !== null && caller.counts[0] > 3 && fn.code.functions.length > 0)) return;
  loads++;
  loading.clear();
  for (let d = 1; d < depth; d++) loading.add(frames[d & 0xffff]!.code);
}

/** The call that a function has made last. */
class Attempt {
  constructor(
    readonly fn: Closure,
    readonly pc: int,
    readonly registers: Gc<JS[]>,
    readonly given: Gc<JS[]>,
    readonly scope: Scope,
    readonly newTarget: JSObject | undefined,
  ) {}
}

const attempts = new Map<Code, Attempt>();
const MOST_REAL = Number(getenv("DOUGH_REHEARSAL") ?? 1e9);
const LONG_ENOUGH = Number(getenv("DOUGH_LONG_ENOUGH") ?? 8000) >>> 0;
/** With a turn of the event loop. */
const PATIENCE = Number(getenv("DOUGH_PATIENCE") ?? 0) >>> 0;
let really = 0;
let mostReal: number = 0;
let mostAtAll = MOST_REAL;

const NEEDED = "/dev/null /dev/zero /dev/urandom /etc/localtime /etc/services /etc/ssl/certs/ca-certificates.crt /proc/self/status /proc/self/statm".split(" ")
  .concat(["/usr/lib/x86_64-linux-gnu/libicudata.so.74"])
  .concat("cpuinfo loadavg meminfo stat uptime sys/kernel/osrelease sys/kernel/version".split(" ").map(name => "/proc/" + name));

/** What the program does while it is being built stays in the process. */
export function beginRehearsal(): void {
  "use gate";
  const reports = TELLS === "1" ? [profilePath!] : [profilePath!, profilePath + ".ops"], trees = ["/usr/share/zoneinfo", "/usr/lib/x86_64-linux-gnu/libicudata.so.74", ...(getenv("DOUGH_READS")?.split(":") ?? [])];
  reports.forEach((path, i) => wasOpened(path, (3 + i) | 0));
  if (trees.length === 1 && getenv("DOUGH_CONFINED") === undefined) console.error("Without DOUGH_READS the program can only read its arguments: see tools/readable.ts");
  if (confine([...NEEDED, ...process.argv.slice(2)], trees, reports, Number(getenv("DOUGH_SECONDS") ?? 600) >>> 0, Number(getenv("DOUGH_BYTES") ?? 16e9) as int)) {
    if (getenv("DOUGH_OUTLINES") !== undefined) recallOutlines(getenv("DOUGH_OUTLINES")!);
    return askAfter(PATIENCE || (TELLS === "once" ? LONG_ENOUGH : 0));
  }
  console.error("The program cannot be rehearsed: the system does not confine it");
  process.exit(1);
}

let hasInput = false;
/** What was under way then. */
const underWay: Attempt[] = [];
const calledWith = new Map<Code, Gc<Attempt[]>>();
const yielded = new Map<Code, Gc<Map<int, Gc<JS[]>>>>();
const lastAt = new Int32Array(65536);

function turnToInput(depth: u16): void {
  hasInput = true;
  mostAtAll = Math.min(really + 3e8, MOST_REAL);
  for (let d = 1; d <= depth; d++) {
    const code = frames[d & 0xffff]?.code;
    if (code === undefined || !attempts.has(code)) continue;
    underWay.push(attempts.get(code)!);
    byDepth.set(d, attempts.get(code)!);
  }
}

/** Until the program looks at what it has read, it does what it would do with any input. */
const byDepth = new Map<int, Attempt>();
const asleep = new Map<Code, Attempt>();
/** From the innermost. */
const looking: Attempt[] = [];

function looksAtInput(code: Code, pc: u32, R: Window<JS>): boolean {
  const op = opAt(code, pc);
  if (op === Op.GetProp || op === Op.GetLength || op === Op.GetElem || op === Op.GetIter) return isMadeUpText(R.get(code.ops[pc + 2]));
  return isCall(op) && R.get(code.ops[pc + 2]) instanceof NativeFunction && registersRead(code, pc).some(r => isMadeUpText(R.get(r & 0xffff)));
}

function awaitLook(fn: Closure, pc: u32, R: Window<JS>, depth: u16, self: JS, args: Args, newTarget: JSObject | undefined, scope: Scope): void {
  const code = fn.code;
  const op = opAt(code, pc);
  const looks = !code.source.isInternal && looksAtInput(code, pc, R);
  if (pc === 0 || (!looks && !isCall(op) && op !== Op.Await) || code.registers > 20000) return;
  const registers: Gc<JS[]> = [];
  for (let r = 0; r < code.registers; r++) registers.push(R.get(r & 0xffff));
  const now = new Attempt(fn, pc, registers, [self, ...(code.needsArguments ? args.toArray() : [])], scope, newTarget);
  if (op === Op.Await) return void asleep.set(code, now);
  asleep.delete(code);
  byDepth.set(depth, now);
  for (let d: int = depth; looks && d >= 1; d--) if (byDepth.get(d)?.fn === frames[d & 0xffff]) looking.push(byDepth.get(d)!);
}

function rootAt(a: Attempt, start: int): Case {
  const root = new Case(a.fn, true, a.newTarget);
  root.start = start;
  root.repeats = a.fn.code.ops.length;
  root.given = a.given.map(one);
  root.first = new Frame([...a.registers.map(v => asFound(one(v))), UNKNOWN, UNKNOWN, UNKNOWN, UNKNOWN], root.given.slice(), a.scope);
  root.isOutermost = underWay.some(other => other.fn === a.fn);
  roots.push(root);
  return root;
}

function goOnFromFirstLook(): void {
  let inner: Case | null = null;
  for (const a of looking) {
    const code = a.fn.code;
    if (code.source.isInternal && !code.source.isTwin) continue;
    const root = rootAt(a, inner === null ? a.pc : terrainOf(code).after[a.pc]);
    root.calledAt = inner === null ? -1 : a.pc;
    root.waitsFor = makes(opAt(code, a.pc)) ? null : inner;
    inner = root;
  }
  for (const a of asleep.values()) if (!a.fn.code.source.isInternal) rootAt(a, a.pc);
}

/** What functions get and find when there is nothing in the input, which is all that does not depend on it. */
function takeSamples(fn: Closure, pc: u32, R: Window<JS>, depth: u16, self: JS, args: Args, newTarget: JSObject | undefined): void {
  const code = fn.code;
  const before = lastAt[depth];
  lastAt[depth] = pc;
  if (pc === 0) {
    if (!calledWith.has(code)) calledWith.set(code, []);
    const all = calledWith.get(code)!;
    if (all.length >= 2 || looking.length === 0 || newTarget !== undefined || code.source.isInternal || code.isProgram) return;
    const given: Gc<JS[]> = [self];
    for (let i = 0; i < (code.needsArguments ? args.length : code.parameters); i++) given.push(code.needsArguments ? args.at(i) : R.get(i & 0xffff));
    all.push(new Attempt(fn, 0, [], given, fn.scope, undefined));
    return;
  }
  if (before >= pc || pc - before > 8 || code.observed!.counts[before] > 3 || !code.starts.includes(before)) return;
  const op = opAt(code, before);
  if (!(isCall(op) || op === Op.GetProp || op === Op.GetElem || op === Op.Await)) return;
  const v = R.get(code.ops[before + 1]);
  if (!(v instanceof JSObject) || v instanceof Resolve) return;
  if (!yielded.has(code)) yielded.set(code, new Map<int, Gc<JS[]>>());
  const all = yielded.get(code)!;
  if (!all.has(before)) all.set(before, []);
  all.get(before)!.push(v);
}

function seed(call: Attempt): void {
  if (isTooLarge(call.fn.code)) return;
  const root = new Case(call.fn, false, undefined);
  root.given = call.given.map(v => (typeof v === "number" ? one(v).vague() : asFound(one(v))));
  roots.push(root);
}

let isEnding = false;

let lastTurn = 0;
let timesAsked = 0;

export function losePatience(): void {
  if (PATIENCE === 0 || ++timesAsked > 30) endRehearsal();
  askAfter(PATIENCE);
  if (lastTurn > 0 && lastTurn === turns.count) throwRange("The rehearsal does not get on");
  lastTurn = turns.count;
}

function endRehearsal(): never {
  isEnding = true;
  writeProfile("");
  process.exit(0);
}

function asksSystem(f: JS): boolean {
  return isOfHost(f) ? f.code.source.path.includes("fs") : !isHarmless(f);
}

const snapshots = new Map<Code, Gc<Map<int, Snapshot>>>();
const handedOut = new Set<Closure>();
const made = new Set<PlainObject>();

function record(fn: Closure, pc: u32, R: Window<JS>, depth: u16, self: JS, args: Args, newTarget: JSObject | undefined, scope: Scope): void {
  "use gate";
  const code = fn.code;
  const op = opAt(code, pc);
  const counts = code.observed!.counts;
  if (++really > mostReal && cases > 0) throwRange("");
  if (really > mostAtAll && cases === 0) endRehearsal();
  if (isTakingTooLong()) throwRange("The rehearsal goes on");
  if (!IMAGINES) return isGlance ? undefined : noteWay(code, op, pc);
  if (pc === 0 && counts[0] === 0 && !code.source.isInternal) noteLoad(fn, depth);
  if (isCall(op) && !isEnding && counts[0] <= 1 && counts[pc] <= 1 && code.registers <= 20000 && !code.source.isInternal) {
    const registers: Gc<JS[]> = [];
    for (let r = 0; r < code.registers; r++) registers.push(R.get(r & 0xffff));
    attempts.set(code, new Attempt(fn, pc, registers, [self, ...(code.needsArguments ? args.toArray() : [])], scope, newTarget));
  }
  if (isCall(op) && cases === 0 && !isEnding && !code.source.isInternal && asksSystem(R.get(code.ops[pc + 2])) && !hasInput && registersRead(code, pc).some(r => namesInput(R.get(r & 0xffff)))) turnToInput(depth);
  if (hasInput && cases === 0) takeSamples(fn, pc, R, depth, self, args, newTarget);
  if (hasInput && cases === 0 && looking.length === 0) awaitLook(fn, pc, R, depth, self, args, newTarget, scope);
  if (op === Op.SetScoped0) rememberVariable(scope.info, code.ops[pc + 1], R.get(code.ops[pc + 2]));
  if (op === Op.SetScoped) rememberVariable(up(scope, code.ops[pc + 1]).info, code.ops[pc + 2], R.get(code.ops[pc + 3]));
  if ((op === Op.Call || op === Op.CallMethod || op === Op.New) && counts[pc] < 4 && (!isHarmless(R.get(code.ops[pc + 2])) || (isOfHost(R.get(code.ops[pc + 2])) && !code.source.isInternal))) {
    for (const r of registersRead(code, pc).slice(1)) {
      const v = R.get(r & 0xffff);
      if (v instanceof Closure) handedOut.add(v);
    }
  }
  if ((op === Op.SetProp || defines(op)) && (counts[pc] < 256 || (counts[pc] & 63) === 0)) {
    const o = R.get(code.ops[pc + 1]);
    if (o instanceof PlainObject && made.size < 100000) made.add(o);
  }
  const isFork = isBetween(op, Op.JTrue, Op.Switch) || op === Op.ForInNext || op === Op.IterNext || op === Op.IterNextPair;
  if (!isFork || hasInput || counts[0] > 1 || counts[pc] > 1 || code.registers > 20000 || code.source.isInternal) return;
  const registers: Samples[] = [];
  for (let r = 0; r < code.registers + 4; r++) registers.push(r < code.registers ? one(R.get(r & 0xffff)) : UNKNOWN);
  if (!snapshots.has(code)) snapshots.set(code, new Map<int, Snapshot>());
  snapshots.get(code)!.set(pc, new Snapshot(fn, pc, new Frame(registers, [one(self), ...(code.needsArguments ? args.toArray().map(one) : [])], scope), newTarget));
}

const loaded = new Map<string, JS>();

function forReal(run: () => JS): JS {
  const [step, wasUnsure, top] = [current, foresight.isUnsure, vm.top];
  rearm();
  foresight.isOn = foresight.isUnsure = false;
  made.clear();
  mostReal = Math.min(really + 1e8, MOST_REAL);
  const result = attempt<JS>(run, () => BLANK);
  rearm();
  setTop(top);
  foresight.isOn = true;
  foresight.isUnsure = wasUnsure;
  current = step;
  for (const o of made) if (!isKnown(o)) rememberObject(o);
  sortsHaveChanged();
  progress.news++;
  return result;
}

const asked = new Set<Key>();

/** The host makes some globals when they are first asked for. */
function makeForReal(name: Key): void {
  const at = realm.global.shape.find(name);
  if (at < 0 || !(realm.global.slot(at) instanceof Deferred) || asked.has(name)) return;
  asked.add(name);
  forReal(() => realm.global.getProp(name));
}

const setUp = new Map<Closure, Gc<Set<string>>>();

/** What is set up when it is first needed is part of the start too. */
function setUpForReal(f: Closure, given: Samples[]): void {
  const several = given.findIndex((g, i) => i > 0 && i <= f.code.parameters && g.isExact && g.values.length > 1 && g.values.length <= 16 && g.values.every(v => typeof v === "string"));
  if (several > 0) {
    const isAlone = given.every((g, i) => i === 0 || i === several || i > f.code.parameters || g.isConstant);
    for (const name of isAlone ? given[several].values.slice() : []) setUpForReal(f, given.map((g, i) => (i === several ? one(name) : g)));
    return;
  }
  const isReal = (g: Samples): boolean => g.isConstant && !traitsOf(g.values[0]).isImagined;
  if (traitsOf(f.scope).isImagined || traitsOf(f.scope).isMerged || !given.slice(1, f.code.parameters + 1).every(g => g.isConstant && !(g.values[0] instanceof JSObject))) return;
  const args: Gc<JS[]> = given.slice(1, f.code.parameters + 1).map<JS>(g => g.values[0]);
  const key = args.map(v => (v instanceof JSSymbol ? "" : String(v))).join();
  if (!setUp.has(f)) setUp.set(f, new Set<string>());
  if (setUp.get(f)!.has(key) || setUp.get(f)!.size >= 4096) return;
  setUp.get(f)!.add(key);
  if (TELLS === "reach") console.error("really", f.code.name, lineAndColumn(f.code.source, sourcePosition(f.code, 0)), key);
  forReal(() => callWith(f, isReal(given[0]) ? given[0].values[0] : undefined, args));
}

const WIDE = 16;
const NO_FUNCTIONS: Gc<Closure[]> = [];
const families = new Map<int, Family>();

function isOrdinaryFunction(f: JS): f is Closure {
  return f instanceof Closure && !f.code.isClass && !f.code.source.isInternal;
}

class Family {
  private readonly selves: Samples[];
  private readonly args: Samples[] = [];
  private readonly taken = new Set<Lookup>();
  private isNews = true;
  private round = -1;
  private clock = -1;
  private countedOn: Gc<Pool[]> = [];
  private isRunning = false;
  calls: Gc<Call[]> = [];
  result: Samples | null = null;
  isOpen = false;

  constructor(readonly members: Gc<Closure[]>) {
    this.selves = members.map(() => NONE);
  }

  take(lookup: Lookup | null, args: Samples[]): void {
    for (let i = 0; i < args.length; i++) {
      const all = i < this.args.length ? this.args[i].orTame(args[i].givenTo(undefined, 0)) : args[i].isWild ? UNKNOWN : args[i].givenTo(undefined, 0);
      this.isNews ||= all !== this.args.at(i);
      if (i < this.args.length) this.args[i] = all;
      else this.args.push(all);
    }
    if (lookup === null || this.taken.has(lookup)) return;
    this.taken.add(lookup);
    for (let i = 0; i < this.members.length; i++) {
      const all = this.selves[i].or(lookup.ownersOf(this.members[i]).givenTo(undefined, 0));
      this.isNews ||= all !== this.selves[i];
      this.selves[i] = all;
    }
  }

  update(caller: Case): void {
    steps++;
    if (!this.isRunning && (this.isNews || (isFull && this.round !== round) || this.countedOn.some(pool => pool.changedAt > this.clock))) this.callAll(caller);
    for (const pool of this.countedOn) pool.note();
  }

  private callAll(caller: Case): void {
    this.isNews = false;
    this.isRunning = true;
    this.round = round;
    const calls: Gc<Call[]> = [];
    for (let i = 0; i < this.members.length; i++) {
      const f = this.members[i];
      if (f.code.pending !== null) compile(f.code, f.code.pending);
      if (isTooLarge(f.code)) continue;
      const given: Samples[] = [this.selves[i] === NONE ? NOTHING : this.selves[i], ...this.args.slice(0, f.code.needsArguments ? 16 : f.code.parameters)];
      const all = remarksOn(f.code).cases;
      const key = "family " + familyOf(f) + (f.code.needsArguments ? "#" + given.length : "");
      if (TELLS === "reach" && all.size === 0) console.error("reach", f.code.start, f.code.name, lineAndColumn(f.code.source, sourcePosition(f.code, 0)), "from", caller.code.start, caller.code.name, lineAndColumn(caller.code.source, sourcePosition(caller.code, caller.at)));
      if (!all.has(key)) all.set(key, new Case(f, false, undefined));
      const to = all.get(key)!;
      if (!isAlike(to.fn, f)) unite(to.fn, f);
      to.update(given);
      steps += 0.25;
      calls.push(new Call(to, given));
    }
    const [run, read] = [watch.run, watch.read];
    watch.run = ++lookups * -1;
    watch.read = this.countedOn = [];
    this.clock = watch.clock;
    const nowhere = new Frame([], [], caller.fn.scope);
    const returning = calls.filter(c => c.to.result.samples !== NONE || c.to.returns);
    this.result = returning.length === 0 && waits ? null : union(returning.map(c => c.to.conclude(c.to, c.given, nowhere, false)));
    this.isOpen = returning.length < calls.length;
    watch.run = run;
    watch.read = read;
    this.calls = calls;
    this.isRunning = false;
  }
}

function isRequire(f: JS): boolean {
  return f instanceof BoundFunction && f.target instanceof NativeFunction && !f.target.isOfLanguage && f.target.name === "require";
}

function isOfHost(f: JS): f is Closure {
  return f instanceof Closure && f.code.source.isInternal && !f.code.source.isTwin;
}

/** With other input it would have come back. */
function resume(a: Attempt, isRepeated: boolean): void {
  const code = a.fn.code;
  const { after } = terrainOf(code);
  const counts = census.realCounts(code);
  let last = a.pc;
  for (let pc = after[last]; counts[pc] > 0 && (opAt(code, pc) === Op.Mov || opAt(code, pc) === Op.Await); pc = after[pc]) last = pc;
  if (counts[0] !== 1 || after[last] >= code.ops.length || (counts[after[last]] > 0 && !isRepeated)) return;
  const callee = a.registers[code.ops[a.pc + 2]];
  const isLoad = isRequire(callee);
  const root = new Case(a.fn, true, a.newTarget);
  root.start = isLoad ? after[a.pc] : a.pc;
  if (isLoad && isRepeated) return;
  root.repeats = isRepeated ? code.ops.length : last;
  root.given = a.given.map(one);
  root.first = new Frame([...a.registers.map(one), UNKNOWN, UNKNOWN, UNKNOWN, UNKNOWN], root.given.slice(), a.scope);
  if (isLoad) root.first.registers[code.ops[a.pc + 1]] = UNKNOWN;
  roots.push(root);
}

/** Where it might as well have gone another way. */
function takeUp(s: Snapshot): void {
  const code = s.fn.code;
  const terrain = terrainOf(code);
  const op = opAt(code, s.pc);
  const reads = registersRead(code, s.pc);
  const goesByValue = (isBetween(op, Op.JLt, Op.JStrictNeK) || isBetween(op, Op.JAnd, Op.Switch)) && reads.every(r => isValue(s.frame.registers[r].at(0)));
  for (const to of terrain.successors(s.pc)) {
    const staysInLoop = terrain.loop[s.pc] >= 0 && terrain.loop[to] === terrain.loop[s.pc] && terrain.successors(s.pc).some(other => !terrain.isIn(other, terrain.loop[s.pc]));
    if (census.realCounts(code)[to] > 0 || terrain.isDoomed[to] !== 0 || !(goesByValue || staysInLoop)) continue;
    const root = new Case(s.fn, true, s.newTarget);
    root.start = to;
    root.isDoubtful = !staysInLoop;
    root.first = s.frame.copy();
    for (const r of reads) root.first.registers[r] = op > Op.Switch ? UNKNOWN : root.first.registers[r].vague();
    if (op > Op.Switch) root.first.registers[code.ops[s.pc + 1]] = UNKNOWN;
    root.given = s.frame.given.slice();
    roots.push(root);
  }
}

export function intervene(fn: Closure, pc: u32, R: Window<JS>, depth: u16, self: JS, args: Args, newTarget: JSObject | undefined, scope: Scope): Then {
  "use noinline";
  if (!foresight.isOn) {
    record(fn, pc, R, depth, self, args, newTarget, scope);
    return Then.Observe;
  }
  rearm();
  const step = current;
  if (step === null || depth !== step.depth) {
    foresight.result = step === null || pc !== 0 || isTooLarge(fn.code) ? undefined : answer(step, fn, self, args, newTarget);
    return Then.Stop;
  }
  if (step.hasBegun) {
    step.next = pc;
    step.scope = scope;
    foresight.result = HANDED_OVER;
    return Then.Stop;
  }
  step.hasBegun = true;
  if (notes) look(fn, pc, R, depth, self, args);
  else disarm(fn.code, pc);
  return Then.GoOn;
}

/** Nothing is known of what it works on. */
function noteBlindness(code: Code, pc: int): void {
  const o = code.observed!;
  const op = opAt(code, pc);
  o.kinds[pc] |= EXECUTED | EVENTFUL | ALL_KINDS;
  for (let k = 1; k < Math.min(o.sizes[pc], 6); k++) o.kinds[pc + k] |= ALL_KINDS;
  if (isRead(op) || isWrite(op) || op === Op.New) noteShape(o, pc, NO_SHAPE);
  if (isCall(op)) o.callees[pc] = MANY;
  if (op === Op.GetElem || op === Op.SetElem || op === Op.In || op === Op.Inner || isKeyed(op)) o.callees[pc] |= Met.Other;
}

/** Those that have been given most come first. */
function noteAll(since: int): void {
  for (const [code, r] of [...remarks]) {
    const most = r.steps + 30000 + 300 * code.starts.length;
    for (const c of [...r.cases.values()].filter(each => each.isInUse(since)).sort((a, b) => b.breadth() - a.breadth())) if (r.steps < most) c.run();
  }
}

function tellCosts(): void {
  if (TELLS === "1") return;
  console.error("by op", [...byOp].map((n, op) => (n * 100 > steps ? op + ":" + (n >> 10) : "")).filter(s => s !== "").join(" "));
  const dear: string[] = [];
  for (const [code, r] of remarks) for (const [pc, n] of r.stepsAt) if (n * 150 > steps) dear.push(String(n).padStart(9) + " " + code.name + " " + lineAndColumn(code.source, sourcePosition(code, pc)) + " op " + opAt(code, pc));
  for (const line of dear.sort().reverse()) console.error("dear", line);
  for (const [code, r] of [...remarks].sort((a, b) => b[1].steps - a[1].steps).slice(0, 24)) console.error("costs", r.steps, "cases", r.cases.size, "size", code.starts.length, code.name, lineAndColumn(code.source, sourcePosition(code, 0)));
}

export function foresee(): void {
  "use gate";
  if (!IMAGINES) return;
  endsAt = performance.now() + LONG_ENOUGH;
  rearm();
  foresight.isOn = true;
  for (const o of made) rememberObject(o);
  for (const [code, all] of snapshots) if (census.realCounts(code)[0] === 1) for (const s of all.values()) if (s.loadsBefore === loads || loading.has(code)) takeUp(s);
  goOnFromFirstLook();
  if (looking.length === 0) for (const a of underWay) resume(a, true);
  for (const a of attempts.values()) if (!underWay.some(other => other.fn === a.fn)) resume(a, false);
  for (const calls of calledWith.values()) for (const call of calls) seed(call);
  for (const f of handedOut) if (f.code.pending !== null || census.realCounts(f.code)[0] === 0) willBeCalled(f);
  let former = Infinity;
  let full = 0;
  let lastFull = 0;
  let trickle = -1;
  /** For how many rounds it has been going in circles. */
  let stale = 0;
  let least = 0;
  for (let isLast = false; !notes; round++) {
    notes = position.isLastRound = isLast;
    isFull ||= notes;
    endRound();
    position.isInOrder = isFull && !notes;
    if (notes) for (const code of remarks.keys()) census.realCounts(code);
    if (isFull && !notes) lastFull = round;
    progress.news = 0;
    progress.isTold = TELLS === "news" + round;
    const [before, ran, known] = [steps, runs, remarks.size];
    for (let i = 0; i < roots.length; i++) if (isFull || roots[i].isNew()) roots[i].run();
    if (notes) noteAll(lastFull);
    for (let i = allCases.length - 1; !isFull && i >= 0; i--) if (allCases[i].isBehind(lastFull)) allCases[i].run();
    for (const crowd of wanted) callAll(crowd);
    for (const late of putOff) {
      putOff.delete(late);
      late.run();
    }
    if (TELLS !== "1") console.error("round", round, isFull ? "full" : "some", "news", progress.news, "steps", steps, "cases", cases, "functions", remarks.size, "MB", Math.round(heapLeft() / 1e6));
    if (round === 0) tellCosts();
    stale = remarks.size === known && progress.news <= 2 * least ? stale + 1 : 0;
    least = stale === 0 ? progress.news : Math.min(least, progress.news);
    const isSettled: boolean = isFull && (stale >= 8 || progress.news * 1000 <= steps - before || (progress.news * 100 <= steps - before && progress.news * 1.1 >= former));
    if (isFull) former = progress.news;
    if (isFull && steps - before > 20000) full++;
    isLast = (isSettled && !waits) || full >= MOST_ROUNDS || round === 50 * MOST_ROUNDS || steps > MOST_STEPS * 0.8 || heapLeft() > MOST_BYTES * 0.5;
    const isQuiet = !isFull && (runs === ran || (stale > 0 && stale % 8 === 0) || (progress.news <= trickle && progress.news < 20 && runs - ran < 40));
    trickle = isFull ? -1 : progress.news + 1;
    const isIdle = isQuiet || (!isFull && round - lastFull >= 24);
    const isReleased = waits && (isSettled || isQuiet) && allCases.filter(c => c.release(lastFull)).length > 0;
    const waited = waits;
    waits &&= (!isSettled || isReleased) && full < MOST_ROUNDS * 0.7 && steps < MOST_STEPS / 3;
    isFull = (isIdle && !isReleased) || waits !== waited;
  }
  tellCosts();
  for (const [code, r] of remarks) {
    for (const pc of r.blind) if (!r.carriedOut.has(pc)) noteBlindness(code, pc);
    const o = code.observed!;
    for (const at of r.gaps) {
      if (at < 0 && o.given[-1 - at] === 0) o.given[-1 - at] = ALL_KINDS;
      if (at >= 0 && (o.kinds[at] & ~(EXECUTED | EVENTFUL)) === 0) o.kinds[at] |= ALL_KINDS;
    }
    for (const [pc, met] of r.met) code.observed!.callees[pc] |= met;
    for (const loop of terrainOf(code).ends.keys()) if (census.realCounts(code)[0] === 0 && terrainOf(code).searches(loop)) o.callees[loop - 3] = 3;
    for (const [pc, kinds] of r.elements) if ((o.callees[pc] & Met.Element) !== 0) o.callees[pc + 2] = kinds | (census.realCounts(code)[pc] > 0 ? o.callees[pc + 2] : 0);
    for (const pc of code.starts) if ((opAt(code, pc) === Op.GetElem || opAt(code, pc) === Op.SetElem) && r.carriedOut.has(pc)) code.observed!.callees[pc + 1] = Math.max(r.shortest.get(pc) ?? 0, 1) + 1;
    if (TELLS !== "1" && r.blind.size > 0) console.error("blind in", code.name, [...r.blind].filter(pc => !r.carriedOut.has(pc)).join());
  }
  if (TELLS !== "1") {
    const where = (code: Code, pc: u32): string => pc + " " + opAt(code, pc) + " " + lineAndColumn(code.source, sourcePosition(code, pc));
    writeReport(profilePath + ".ops", compiled.map(c => [c.fingerprint, c.code.name, ...c.code.starts.map(pc => where(c.code, pc))].join("\t")).join("\n"));
  }
  foresight.isUnsure = false;
  settleLengths();
  shareFates();
  for (const h of held.values()) {
    if ((h.kinds & 1) !== 0 && (h.kinds & ~3) !== 0) h.kinds |= 2;
    if (h.kinds === 1 << KINDS.indexOf("boolean")) h.kinds |= 1 << KINDS.indexOf("undefined");
  }
  for (const b of births) b.detours = 0;
  const alike = bornAlike();
  for (const code of remarks.keys()) {
    for (const from of code.observed!.origins.values()) for (const born of from.filter(each => alike.has(each))) for (const other of alike.get(born)!) if (!from.includes(other as u16)) from.push(other as u16);
  }
  for (const root of roots) census.noteStart(root.code, root.start);
  census.estimate();
  countAgain();
}
