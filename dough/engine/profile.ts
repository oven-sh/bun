"use dough";
import { isLiteral, textPlus, writeNewFile } from "dough";
import { closeSync, openSync, readSync } from "node:fs";
import { unlessTooLong } from "./index.ts";
import { conceal, mendLoops, stampOf, compiledAs, eachFrame, framePositions, IN_COPY, shadowing, takeBack } from "./index.ts";
import { hasNothing, listedIn, Listing, listingAt, otherIn, shapeToFill, shapeToList } from "./index.ts";
import { EMPTY, weak, fixed, getenv, isInt32, latin1, originOf, originOfClass, placeOf, stackReady, takeUnusual } from "dough";
import { ftruncateSync, writeFileSync, writeSync } from "node:fs";
import { BoundFunction, Brief, generatorIn, NativeIter, sourceMet, holderOf, symIterator, GeneratorObject, lengthMet, orUndefined, ownAccessor, partOfAccessor, ProxyObject, proxyShape, UNCURRIED, VARIES } from "./index.ts";
import { Accessor, Args, ArrayIter, describeDoubts, describeUnready, Block, Closure, Code, compiled, Elem, JSArray, JSObject, JSSymbol, NativeFunction, Op, TypedArray } from "./index.ts";
import { canAdd, functionOf, hasPlainChain, inheritedFrom, isKeyed, defines, flagsAddedAt, isRead, isTag, isVirtualKey, isWrite, keyOfText, namesSymbol, withName, lineAndColumn, MOST_NAMED } from "./index.ts";
import { asksMethod, NO_SHAPE, O, Other, P, pathOf, rootOf, rootShape, setterAt, setterOf, Shape, shapeAt, sourcePosition, stack, Way, wayOf } from "./index.ts";
import { ArrayLiteral, canBeWatched, Import, TDZ, isLargeMap, isOfFirstRealm, kindOfSettled, leadsBackTo, spellOut, Met, metBy, patternsUsed, plainSlot, promises, realm, sameValue, scopeOf, Settled, Variable } from "./index.ts";
import { Born, DoubleArray, getIndex, INNER, isPacked, makesDoubles, OF_GUEST, SPARE } from "./index.ts";
import { Birth, births, unpackIfUnwanted, FieldSeen, firstLike, isOlder, isOneOfMany, formerlyUnfitting, holdingOlder, growths, noteAppending, noteEmptyArray, noteLengths, numberFor, makerOf, hasLeftStage, imitated, held, knownStages, losses, observing, shapeOfValue, textOfKey, isOrdinary, keyOfString, Loose, lost, missed, noteLeft, noteObject, noteProperty, unfitting, unitOf } from "./index.ts";
import { beCurious, curiosity, isCall, keyToValue, foresee, foresight, endSample, wakeUp, isServed, keepSample, looking, noteOccasion, noteOccasionsIn } from "./index.ts";
import { canWeave, givesBirth, Inner, newOutlines, declaredBy, discard, kindMet, Lessons, noteUnwoven, takeOffAll, fitsLine, guests, hasFacet, isOfGuest, originOfValue } from "./index.ts";
import { attempt, Deferred, digestOf, stepTo, loaded, WeakTable, ancestryOf, spellAncestry, digest, endTiers, isCallable, numberOfDigest, getterOf, Kind, knownFickle, nameOfFitted, nameOfFounded, Compiled, frames, vm, modules, MODULES_USED, isTiered, Source, watching } from "./index.ts";
import type { JS, Key } from "./index.ts";

/** All instructions are observed all the time. */
export const profilePath = getenv("DOUGH_PROFILE");
/** All that is asked is which instructions of the program run. */
export const isGlance = profilePath !== undefined && getenv("DOUGH_FORESEE") === "once";
observing.isOn = observing.isClose = profilePath !== undefined && !isGlance;

/** By bit. Those after the first six are classes. Each function goes on with the forms of strings and the other classes that it has seen. */
export const KINDS = "i32 f64 string undefined null boolean PlainObject JSArray Closure NativeFunction ArrayIter JSObject unknown JSSymbol Fitted".split(" ");
export const FORMS = 4;
export const MORE_KINDS = 14;
export const EXECUTED = 1 << 30;
export const EVENTFUL = 1 << 29;
/** A number that is no integer of up to 48 bits. */
export const FRACTION = 1 << 31;
/** Once in so many times does not count. */
export const HARDLY_EVER = 4096;
export const MANY = -1;
/** From here on, what has been called is built in. This one stands for those without an origin. */
export const NAMELESS = 0x3fffffff;
export const MOST_SHAPES = 64;

export function kindOf(v: JS): int {
  if (isInt32(v)) return 0;
  if (typeof v === "number") return 1;
  if (typeof v === "string") return 2;
  if (v == null) return v === undefined ? 3 : 4;
  if (typeof v === "boolean") return 5;
  if (isOrdinary(v)) return isOfGuest(v) ? 11 : 6;
  if (v instanceof JSArray) return 7;
  if (v instanceof Closure) return 8;
  if (v instanceof NativeFunction) return 9;
  if (v instanceof ArrayIter) return 10;
  return v instanceof JSObject ? 11 : v instanceof JSSymbol ? 13 : 12;
}

class Candidate {
  isWrong = false;
  /** It was not so when the function was first called. */
  isLate = false;
  constructor(
    readonly value: JS,
    readonly holder: JSObject | null,
    readonly key: Key,
    readonly variable: Variable | null,
    readonly vars: Fixed<JS> | null,
    /** What finds the holder. */
    readonly from: Candidate | null,
  ) {
    this.assignments = variable?.assignments ?? 0;
  }

  private readonly found: int = overwrites;
  private readonly assignments: int;
  getter: Closure | null = null;
  passedOn: Candidate | null = null;
  /** What finds the key, if it is a symbol. */
  named: Candidate | null = null;
  cell: Import | null = null;

  private hasChanged(): boolean {
    const { variable, vars, cell } = this;
    if (cell !== null) return changed.get(cell.vars)?.has(cell.index) === true;
    if (variable === null || vars === null) return false;
    return (variable.scope.info?.made ?? 0) > 1 || variable.values > 1 || (variable.assignments > 1 && variable.assignments !== this.assignments) || !sameValue(vars[variable.index], this.value) || changed.get(vars)?.has(variable.index) === true;
  }

  /** Emscripten has functions that put those of the module in their place when they are first called. */
  having(found: JS): Candidate {
    this.isWrong ||= !sameValue(this.value, found);
    if (!(this.value instanceof Closure && found instanceof Brief) || this.getter !== null || this.named !== null) return this;
    const next = new Candidate(found, this.holder, this.key, this.variable, this.vars, this.from);
    next.isLate = true;
    return next;
  }

  holds(): boolean {
    const o = this.holder;
    const slot = o === null ? -1 : o.shape.find(this.key);
    if ((this.isWrong && this.getter === null) || this.hasChanged() || this.from?.stays() === false || this.named?.stays() === false) return false;
    const isThere = this.getter !== null ? getterOf(o, this.key) === this.getter : slot >= 0 && sameValue(o!.slot(slot), this.value);
    const canBeTold = this.value instanceof Closure || this.value instanceof NativeFunction || this.value instanceof Brief || this.getter !== null || this.key === "prototype";
    if (o !== null && !canBeTold && rewritten.get(o, slot) !== 0) return false;
    return o === null || (isThere && !isOverwritten(o, slot, canBeTold ? this.found : 0) && !isOneOfMany(o));
  }

  private stays(): boolean {
    return this.holds() && (this.getter === null || (!this.isWrong && this.passedOn?.stays() === true));
  }

  /** The kind, and a number. */
  describe(): string {
    const v = this.value;
    const o = this.holder;
    if (!this.holds()) return "0 0";
    if (o instanceof Loose) noteLeft(o);
    if (this.key === "prototype" && isOrdinary(v)) return Settled.Object + " " + -numberOfDigest(digest(ancestryOf(rootShape(v), fickle)));
    if (this.getter !== null) return (this.stays() ? Settled.Forwarded : Settled.Getter) + " " + this.getter.code.serial;
    return kindOfSettled(v) + " " + (kindOfSettled(v) === Settled.Object ? classOf(v) : numberFor(v));
  }
}

const blocks = new Map<Block, int>();

const CLASSES = ",JSArray,Int8Elements,Uint8Elements,ClampedElements,Int16Elements,Uint16Elements,Int32Elements,Uint32Elements,TypedArray,Float32Elements,Float64Elements,RegExpObject,ExportedFunction";
export const NUMBERED_CLASSES = CLASSES.split(",");
export const NUMBER_OF_REGEXP = 12;
export const NUMBER_OF_BRIEF = 13;

export function numberOfClass(v: JS): int {
  return v instanceof TypedArray && v.kind <= Elem.F64 ? 2 + v.kind : v instanceof JSArray ? 1 : 0;
}

/** That, and 32 times a number for the block of which it is the whole. */
function classOf(v: JS): int {
  if (!(v instanceof TypedArray) || v.kind > Elem.F64 || v.whole !== v.block || v.block.isDetached) return numberOfClass(v);
  if (!blocks.has(v.block)) blocks.set(v.block, blocks.size + 1);
  return numberOfClass(v) + 32 * blocks.get(v.block)!;
}

/** The instruction that computes what the one at `starts[i]` has in `register`, if it is plain to see. */
export function sourceOf(code: Code, i: int, register: u16): int {
  let at = i - 1;
  if (at > 0 && opAt(code, code.starts[at]) === Op.CheckTDZ) at--;
  for (let k = at + 1; k <= i; k++) if (code.at.labels.has(code.starts[k])) return -1;
  return at >= 0 && code.ops[code.starts[at] + 1] === register ? code.starts[at] : -1;
}

/** The same for the object of a keyed read */
export function sourceBeforeKey(code: Code, i: int): int {
  const pc = code.starts[i];
  const key = sourceOf(code, i, code.ops[pc + 4]);
  return key < 0 || code.ops[pc + 2] === code.ops[pc + 4] ? -1 : sourceOf(code, code.starts.indexOf(key >>> 0), code.ops[pc + 2]);
}

export function opAt(code: Code, pc: int): Op {
  return ((code.ops[pc] & 255) === Op.Profile ? code.ops[pc] >> 8 : code.ops[pc]) as Op;
}

export function holdsCallee(code: Code, register: u16): boolean {
  return register < code.locals && code.starts.some(pc => opAt(code, pc) === Op.Callee && code.ops[pc + 1] === register);
}

/** The instruction whose result is returned, if nothing else happens, or -1. */
export function forwarded(code: Code): int {
  const end = code.starts.findIndex(pc => opAt(code, pc) === Op.Return);
  const goesOn = (pc: u32, i: int): boolean => (opAt(code, pc) === Op.CheckTDZ ? i === 1 : opAt(code, pc) === Op.GetProp && sourceOf(code, i, code.ops[pc + 2]) >= 0);
  const isPlain = (pc: u32, i: int): boolean => (i > 0 ? goesOn(pc, i) : [Op.GetScoped0, Op.GetScoped1, Op.GetScoped, Op.GetImport].includes(opAt(code, pc)));
  return end > 0 && code.kind === Kind.Normal && code.starts.slice(0, end).every(isPlain) ? sourceOf(code, end, code.ops[code.starts[end] + 1]) : -1;
}

let forwarders = 0;

function findGetter(o: Candidates, pc: int, from: Candidate, key: Key): void {
  const getter = getterOf(from.value, key);
  const its = getter?.code.observed ?? null;
  if (getter === null || its === null || forwarders > 8) return;
  forwarders++;
  if (its.settled.size === 0) findCandidates(getter, its);
  forwarders--;
  const result = its.settled.get(forwarded(getter.code)) ?? null;
  const candidate = new Candidate(result?.value, from.value as JSObject, key, null, null, from);
  candidate.getter = getter;
  candidate.passedOn = result;
  candidate.holder!.flags |= O.Promised;
  o.settled.set(pc, candidate);
}

function findBySymbol(o: Candidates, pc: int, from: Candidate | undefined, named: Candidate | undefined): void {
  const holder = from?.value;
  const key = named?.value;
  const slot = key instanceof JSSymbol ? plainSlot(holder, key) : -1;
  if (!(holder instanceof JSObject && key instanceof JSSymbol) || slot < 0 || kindOfSettled(holder.slot(slot)) === Settled.No) return;
  holder.flags |= O.Promised;
  const candidate = new Candidate(holder.slot(slot), holder, key, null, null, from ?? null);
  candidate.named = named ?? null;
  o.settled.set(pc, candidate);
}

/** By function that has been called, but not observed. */
const early = new Map<Code, Candidates>();

export function noteFirstCall(fn: Closure): void {
  "use noinline";
  fn.code.wasCalled = true;
  fn.code.reveal();
  if (fn.code.observed !== null || !isOfFirstRealm(fn)) return;
  const all = new Candidates();
  findCandidates(fn, all);
  early.set(fn.code, all);
}

function findCandidatesAgain(fn: Closure, o: Observed): void {
  findCandidates(fn, o);
  const before = early.get(fn.code);
  if (before === undefined) return;
  early.delete(fn.code);
  for (const [pc, candidate] of o.settled) candidate.isLate = before.settled.get(pc)?.holds() !== true;
}

class Candidates {
  /** By position: what would be promised. */
  readonly settled = new Map<int, Candidate>();
}

/** As things are. */
function findCandidates(fn: Closure, o: Candidates): void {
  const code = fn.code;
  for (let i = 0; i < code.starts.length; i++) {
    const pc = code.starts[i];
    const op = opAt(code, pc);
    const use = code.at.uses.get(pc);
    if (use !== undefined) {
      const vars = scopeOf(fn, use.hops);
      const v = vars[use.v.index];
      if (canBeWatched(use.v) && kindOfSettled(v) !== Settled.No) o.settled.set(pc, new Candidate(v, null, "", use.v, vars, null));
    } else if (op === Op.GetGlobal || op === Op.GetProp || (op === Op.GetSuperProp && (code.isSingle || code.around !== null) && holdsCallee(code, code.ops[pc + 2]))) {
      const key = code.caches[code.ops[pc + (op === Op.GetGlobal ? 2 : 3)]].key;
      const global = op !== Op.GetGlobal || realm.lexicals.hasOwn(key) ? undefined : realm.global;
      const from = op === Op.GetProp ? (o.settled.get(sourceOf(code, i, code.ops[pc + 2])) ?? null) : null;
      const holder = op === Op.GetProp ? from?.value : op === Op.GetSuperProp ? fn.home!.shape.proto : global;
      if (typeof key === "string" && leadsBackTo(holder, key)) spellOut(holder);
      const slot = isPlainText(key) ? plainSlot(holder, key) : -1;
      if (slot < 0 && from !== null && isPlainText(key)) findGetter(o, pc, from, key);
      if (!(holder instanceof JSObject) || slot < 0 || kindOfSettled(holder.slot(slot)) === Settled.No) continue;
      holder.flags |= O.Promised;
      o.settled.set(pc, new Candidate(holder.slot(slot), holder, key, null, null, from));
    } else if (op === Op.GetImport) {
      const cell = code.imports[code.ops[pc + 2]], v = cell.vars[cell.index];
      if (cell.scope !== null || v === TDZ || kindOfSettled(v) === Settled.No) continue;
      const candidate = new Candidate(v, null, "", null, null, null);
      candidate.cell = cell;
      o.settled.set(pc, candidate);
    } else if (op === Op.GetKeyed) {
      findBySymbol(o, pc, o.settled.get(sourceBeforeKey(code, i)), o.settled.get(sourceOf(code, i, code.ops[pc + 4])));
    }
  }
}

/** A number for some slots of objects, which it does not keep alive. */
class BySlot {
  private table = new WeakTable();
  private readonly all: Gc<Map<int, int>>[] = [];

  get(o: JSObject, slot: int): int {
    const i = this.table.get(o);
    return typeof i === "number" ? (this.all[i | 0].get(slot) ?? 0) : 0;
  }

  set(o: JSObject, slot: int, n: int): void {
    const isFull = (): void => {};
    if (this.table.get(o) === EMPTY) attempt(() => this.table.set(o, this.all.push(new Map<int, int>()) - 1), isFull);
    const i = this.table.get(o);
    if (typeof i === "number") this.all[i | 0].set(slot, n);
  }
}

/** What it has while things are set up cannot be mistaken for what it keeps, if that is of another kind. */
function noteAssigned(variable: Variable, value: JS): void {
  if (variable.values === 0 && value == null) return;
  variable.values = kindOfSettled(value) === variable.lastKind ? variable.values + 1 : 1;
  variable.lastKind = kindOfSettled(value);
  variable.assignments++;
}

/** When it happened last. */
const overwritten = new BySlot();
let overwrites = 0;

export function noteOverwritten(o: JSObject, slot: int): void {
  if (!watching.takesNotes || slot < 0 || (o.flags & (O.IsProto | O.Promised)) === 0) return;
  const key = o.shape.table.keys[slot];
  const before = o.slot(slot);
  if (before !== undefined) overwritten.set(o, slot, ++overwrites);
  if ((o.flags & O.IsProto) !== 0 && isPlainText(key) && !(before instanceof Accessor) && !isCallable(before)) fickle.add(key as string);
  const hasRun = (f: JS): boolean => f instanceof Closure && idIfRun(f.code) !== 0;
  if ((o.flags & O.IsProto) === 0 || !(before instanceof Accessor ? hasRun(before.getter) || hasRun(before.setter) : hasRun(before)) || !isPlainText(key)) return;
  fickle.add(key as string);
  if (!replaced.has(o)) replaced.set(o, new Set<Key>());
  replaced.get(o)!.add(key as Key);
}

/** By code that sets things up. It is not known when that is over. */
const rewritten = new BySlot();

/** Methods that have been replaced after they had run, and their names. */
const replaced = new Map<JSObject, Gc<Set<Key>>>();
export const fickle = new Set<string>();

function isReplaced(shape: Shape, key: Key): boolean {
  const holder = inheritedFrom(shape, key);
  return holder !== null && replaced.get(holder)?.has(key) === true;
}

const changed = new Map<Fixed<JS>, Gc<Set<int>>>();

export function noteChanged(vars: Fixed<JS>, i: int): void {
  if (!watching.isOn) return;
  if (!changed.has(vars)) changed.set(vars, new Set<int>());
  changed.get(vars)!.add(i);
}

function isOverwritten(o: JSObject, slot: int, since: int = 0): boolean {
  return overwritten.get(o, slot) > since;
}

export class Observed extends Candidates {
  /** By position: the kinds of an operand, or for an instruction, of its result. */
  readonly kinds: Int32Array;
  readonly sizes: Uint8Array;
  readonly isWoven: Uint8Array;
  /** By position and the next two: the functions that an instruction has called. For an access to an element: `Met`. For a jump: 0 if what it skips was run later each time. */
  readonly callees: Int32Array;
  /** The last position of a read of a property has the caller whose `this` is there, unless it has been nobody's. */
  readonly leadsOn: Uint8Array;
  /** By position: where the arrays were born. */
  readonly origins = new Map<u32, Gc<u16[]>>();
  /** How often it has been seen at first, and how often it has probably run since. */
  readonly counts: Int32Array;
  readonly samples: Float64Array;
  /** How often something unusual has been seen. */
  readonly events: Int32Array;
  isSeen = false;
  /** Of stretches of instructions that follow each other. */
  entrances: u32[] = [];
  /** What all instructions had come to when it was first seen, and when a copy took over, or 0. */
  since: number = 0;
  whole: number = 0;
  /** A closure that it has been seen with. */
  readonly sample: Weak<Closure> = weak<Closure>(1);
  /** Since the compiler has last been told: something has been noted, and how many instructions the interpreter has probably run for it. */
  isTouched = false;
  recent: number = 0;
  told = "";
  /** The compiler has more important things to read. */
  isWithheld = false;
  wasDescribed = false;
  /** What `summarize` said then, the instructions until then, and those since. */
  summary: i32 = 0;
  accountedFor: number = 0;
  untold: number = 0;
  /** What a copy would not save of `recent` */
  tolls: number = 0;
  looks = 0;
  looksTold = 0;
  /** What its copies have run since then, to go by samples. */
  sampled: number = 0;
  isSampled = false;
  /** Since it was last described. */
  hasHandedOver = false;
  /** By position: how often a copy has handed over. */
  readonly bails = new Map<u32, int>();
  /** By position. `NO_SHAPE` stands for all others. */
  readonly shapes = new Map<int, Gc<Shape[]>>();
  readonly meetsOlder = new Map<int, number>();
  /** By position: the symbol that has been the key each time */
  readonly symbols = new Map<int, JSSymbol | null>();
  /** The kinds of `this` and of the parameters. */
  readonly given: Int32Array;
  /** What `originOfClass` says of the kinds after `KINDS`. */
  readonly classes = new Uint32Array(MORE_KINDS);
  constructor(size: int, parameters: int) {
    super();
    this.given = new Int32Array(parameters + 2);
    this.kinds = new Int32Array(size);
    this.sizes = new Uint8Array(size);
    this.isWoven = new Uint8Array(size);
    this.callees = new Int32Array(size);
    this.leadsOn = new Uint8Array(size);
    this.counts = new Int32Array(size);
    this.samples = new Float64Array(size);
    this.events = new Int32Array(size);
  }

  leave(): void {
    this.whole ||= total;
  }

  /** It is likely to change with what has been noted. */
  summarize(): i32 {
    let sum: i32 = (this.shapes.size + 64 * this.symbols.size) | 0;
    for (let pc = 0; pc < this.kinds.length; pc++) {
      if (this.events[pc] * HARDLY_EVER > this.counts[pc]) this.kinds[pc] |= EVENTFUL;
      sum = (Math.imul(sum, 31) + (this.kinds[pc] ^ Math.imul(this.callees[pc], 0x9e3779b1 | 0))) | 0;
    }
    for (const kinds of this.given) sum = (Math.imul(sum, 31) + kinds) | 0;
    for (const list of this.shapes.values()) sum = (Math.imul(sum, 31) + list.length) | 0;
    for (const candidate of this.settled.values()) sum = (Math.imul(sum, 31) + Number(candidate.isWrong)) | 0;
    return sum;
  }

  bitsFor(v: JS): i32 {
    const kind = kindOf(v);
    const isText = kind === 2;
    const origin = isText || kind === 11 || kind === 12 ? originOfValue(v) : 0;
    for (let i = isText ? 0 : FORMS; origin !== 0 && i < (isText ? FORMS : MORE_KINDS); i++) {
      this.classes[i] ||= origin;
      if (this.classes[i] === origin) return (1 << (KINDS.length + i)) | (isText ? 4 : 0);
    }
    return (1 << kind) | (typeof v === "number" && !(Number.isInteger(v) && Math.abs(v) <= 2 ** 48) ? FRACTION : 0);
  }
}

export function arm(code: Code, pc: int): void {
  if ((code.ops[pc] & 255) !== Op.Profile) code.ops[pc] = Op.Profile | (code.ops[pc] << 8);
}

/** How many functions have been observed. */
export let newcomers = 0;

export function startObserving(code: Code): void {
  takeBack(code);
  code.reveal();
  const o = new Observed(code.ops.length, code.needsArguments ? Math.max(code.parameters, MOST_VALUES) : code.parameters);
  code.observed = o;
  discard(code);
  for (let i = 0; i < code.starts.length; i++) {
    const at = code.starts[i];
    o.sizes[at] = Math.min((i + 1 < code.starts.length ? code.starts[i + 1] : at + 1) - at, 255);
    arm(code, at);
  }
  o.entrances = code.starts.filter(pc => pc === 0 || code.at.labels.has(pc));
  effort.looks += code.starts.length;
  newcomers++;
}

let legible: int = 0;

/** What is taken for the number of a register may be anything. */
function makeLegible(): void {
  "use cold";
  const more = profilePath !== undefined && !isGlance ? stack.length : Math.min(vm.top + 69632, stack.length);
  stackReady(stack, legible, more);
  legible = more;
}

/** The instruction that runs as itself. */
let open: Code | null = null;
let openPc: u32 = 0;
let openDepth: u16 = 0;
/** By depth: the last instruction. */
const lastCode = fixed<Code | null>(profilePath !== undefined || isTiered ? 65536 : 0, null);
const lastPc = new Uint32Array(lastCode.length);
/** And where its `this` was */
const lastSelf = new Uint32Array(lastCode.length);

/** An instruction is observed so many times, and then only during windows. */
export let AT_FIRST = profilePath === undefined ? Number(getenv("DOUGH_AT_FIRST") ?? 8) | 0 : isGlance ? 1 : 2147483647;
const WINDOW = Number(getenv("DOUGH_WINDOW") ?? 2500) | 0;
let left = 0;
/** How many instructions are still to be observed after a copy has handed over. */
let closely = 0;
/** Of what `fuel` counts: how much there has been in the last windows, and in this one. */
let fuelPerWindow: number = WINDOW >> 3;
let fuelInWindow = 0;
/** How many instructions one in the window stands for. */
let weight: number = 1;
let total: number = 0;
const seen: Code[] = [];

export let windowOpenedAt: number = 0;

/** The last jump to the test of a loop that has been seen */
let jumpedIn: Code | null = null;
let jumpedAt: u32 = 0;
let jumpedDepth: u16 = 0;

/** What has happened since the last look is not known. */
function beginAfresh(): void {
  takeUnusual();
  jumpedIn = null;
}

function targetBefore(code: Code, pc: u32): int {
  return pc < 2 ? -1 : code.ops[pc - 2] + code.ops[pc - 1] * 65536;
}

/** Whether the loop ends with its first test. Only what has been seen counts: rounds can go by unseen. */
function followJump(code: Code, pc: u32, depth: u16): void {
  const first = jumpedAt + 3;
  if (jumpedIn !== code || depth !== jumpedDepth) return;
  const hasTested = lastCode[depth] === code && lastPc[depth] > targetBefore(code, first) && lastPc[depth] < pc;
  if (pc > first && hasTested && targetBefore(code, pc) === first) code.observed!.callees[jumpedAt] = 2;
  else if (pc !== first) return;
  jumpedIn = null;
}

export function openWindow(fuelSinceLast: int): void {
  weight = Math.max(fuelSinceLast / fuelPerWindow, 1);
  left = WINDOW;
  beginAfresh();
  fuelInWindow = 1;
  windowOpenedAt = performance.now();
  takeOffAll();
  noteLengths();
  for (const code of active.splice(0)) {
    code.isActive = false;
    noteOccasionsIn(code);
    for (const pc of code.observed!.entrances) arm(code, pc);
    effort.looks += code.observed!.entrances.length >> 4;
  }
}

/** The interpreter does for a while what copies would do. */
export const sample = { isOn: false };

export function openSample(instructionsSinceLast: number, most: i32): void {
  sample.isOn = true;
  takeOffAll();
  noteLengths();
  weight = Math.max(instructionsSinceLast / WINDOW, 1);
  left = Math.min(WINDOW, most);
  beginAfresh();
  windowOpenedAt = performance.now();
}

export function lookInto(code: Code): void {
  if (code.serial === 0) return;
  if (code.observed === null) startObserving(code);
  armAll(code);
}

function armAll(code: Code): void {
  effort.looks += code.starts.length >> 2;
  for (const pc of code.starts) arm(code, pc);
}

let oftenEnough = Number(getenv("DOUGH_OFTEN") ?? (getenv("DOUGH_TRIAL") === undefined ? 20 : 3)) | 0;

/** With 0 times, what is armed runs as itself from now on. */
export function observeAtFirst(times: i32, afterUses: i32 = oftenEnough): void {
  AT_FIRST = times;
  oftenEnough = afterUses;
  left = closely = 0;
}

/** What the interpreter has run since the last window. */
const active: Code[] = [];

/** What watching has cost, and how often a function has to have run to be worth it. */
export const effort = { hasGaps: false, looks: 0 as number, isTooMuch: false, leastUses: 0 as number };

export function noteActive(code: Code): void {
  "use noinline";
  if (!observing.isOn || code.serial === 0 || (code.observed === null && code.uses < Math.max(effort.leastUses, Math.min(oftenEnough, 2 + compiled.length / 32)))) return;
  if (code.observed === null) startObserving(code);
  code.isActive = true;
  active.push(code);
  lookOnInto(code);
}

/** The interpreter only runs it to watch it. */
function followInto(twin: Code, caller: Closure): void {
  if (twin.observed !== null) return armAll(twin);
  if (twin.serial !== 0 && isOfFirstRealm(caller)) startObserving(twin);
}

export const touched: Code[] = [];

export function touch(code: Code): void {
  code.observed!.isTouched = true;
  touched.push(code);
}

export let timesForgotten = 0;

/** It has been written down, and cloths learn nothing while it is there. What is running keeps its own. */
export function forgetObservations(): void {
  const running = new Set<Code>();
  eachFrame(fn => (running.add(fn.code), true), true);
  open = jumpedIn = null;
  lastCode.fill(null);
  for (const c of compiled) {
    const code = c.code;
    if (code.observed === null || running.has(code)) continue;
    for (const pc of code.starts) code.ops[pc] = opAt(code, pc);
    conceal(c);
    code.observed = null;
    code.isActive = false;
    code.lessons?.beginAnew();
    discard(code);
  }
  for (const list of [active, touched, seen]) list.push(...list.splice(0).filter(code => code.observed !== null));
  newcomers = 0;
  timesForgotten++;
}

export function charge(code: Code, instructions: number): void {
  const o = code.observed;
  if (o?.isSeen !== true) return;
  o.recent += instructions;
  o.hasHandedOver = true;
  if (!o.isTouched) touch(code);
}

export function countInWindow(fuel: i32): void {
  fuelInWindow += fuel;
}

/** Copies have run what so many instructions would have done. */
export function countCopies(instructions: number): void {
  total += instructions;
}

export function instructionsSoFar(): number {
  return total;
}

/** The interpreter is about to go on with what a copy did not expect. */
export function lookClosely(code: Code, pc: u32, depth: u16): void {
  const o = code.observed;
  if (o === null || effort.isTooMuch) return;
  const jump = targetBefore(code, pc) - 3;
  if (jump >= 0 && jump < pc && o.sizes[jump] === 3 && opAt(code, jump) === Op.Jump) o.callees[jump] = 2;
  if (opAt(code, pc) === Op.Loop) o.callees[pc] = 1;
  const times = (o.bails.get(pc) ?? 0) + 1;
  o.bails.set(pc, times);
  if ((times & (times - 1)) !== 0 && (times & 1023) !== 0) return;
  closely = 64;
  beginAfresh();
  takeOffAll();
  looking.isClose = true;
  armAll(code);
  const i = code.starts.indexOf(pc);
  const before = i > 0 && !code.at.labels.has(pc) ? code.starts[i - 1] : pc;
  const isUsed = code.ops.slice(pc + 1, pc + o.sizes[pc]).includes(code.ops[before + 1]);
  lastCode[depth] = before !== pc && isUsed ? code : null;
  lastPc[depth] = before;
}

/** Then it is for the interpreter, and not for a general copy. */
export function isBeingWatched(code: Code): boolean {
  return (code.ops[0] & 255) === Op.Profile && (left + closely > 0 || code.observed!.counts[0] < AT_FIRST);
}

export function isCalm(): boolean {
  return left + closely === 0 && !sample.isOn;
}

export function lookOnInto(code: Code): void {
  "use inline";
  if (closely > 0 || sample.isOn) armAll(code);
}

export const MOST_CALLEES = 5;

function noteCallee(o: Observed, pc: u32, id: u32): void {
  for (let i = pc; i < pc + Math.min(o.sizes[pc], MOST_CALLEES); i++) {
    if (o.callees[i] === 0) o.callees[i] = id;
    if (o.callees[i] === id) return;
  }
  o.callees[pc] = MANY;
}

/** Those that get at least so many calls from one instruction for each unit of their code. */
export function oftenCalledBy(code: Code, least: number): Code[] {
  const o = code.observed!, all: Code[] = [];
  for (const pc of code.starts) {
    const op = opAt(code, pc);
    if (op !== Op.Call && op !== Op.CallMethod && op !== Op.CallTwin && op !== Op.New && op !== Op.SuperCall && op !== Op.InitFields && op !== Op.CallApply && op !== Op.CallForward && op !== Op.ForwardRest) continue;
    for (let i = pc; i < pc + Math.min(o.sizes[pc], MOST_CALLEES); i++) {
      const callee = compiledAs(o.callees[i])?.code;
      if (callee !== undefined && o.counts[pc] + o.samples[pc] >= least * Math.max(callee.ops.length - 48, 0)) all.push(callee);
    }
  }
  return all;
}

/** What is noted from here to `NAMELESS` is a number of values. */
export const LENGTHS = NAMELESS - 256;

export const enum Meets {
  Proxies = 1,
  Accessors = 2,
}

export function placeOfLength(op: Op): int {
  return op === Op.ArraySpread || op === Op.IterRest ? 0 : op === Op.GetIter ? 2 : op === Op.Call ? 4 : (op >= Op.CallMethod && op <= Op.CallApply) || op === Op.IterNext || op === Op.IterNextPair ? 5 : -1;
}

function noteLength(o: Observed, pc: u32, op: Op, length: int): void {
  const at = pc + placeOfLength(op);
  if (o.callees[at] === 0) o.callees[at] = LENGTHS + length;
  else if (o.callees[at] > LENGTHS && o.callees[at] < NAMELESS && o.callees[at] !== LENGTHS + length) o.callees[at] = LENGTHS + VARIES;
}

const looksAtImitations = new Map<Shape, int>();

/** There are new prototypes all the time, so it is not worth finding out what they are. */
function isFleeting(root: Shape): boolean {
  const count = imitated.get(root) ?? 0;
  return count > 8 && (looksAtImitations.get(root) ?? 0) < count * 16;
}

export function noteShape(o: Observed, pc: int, given: Shape): void {
  const seen = firstLike(given), root = seen === given ? null : rootOf(seen);
  if (root !== null) looksAtImitations.set(root, (looksAtImitations.get(root) ?? 0) + 1);
  let known = o.shapes.get(pc);
  if (known === undefined) o.shapes.set(pc, (known = []));
  const shape = known.length >= MOST_SHAPES || seen.isDict ? NO_SHAPE : seen;
  if (!known.includes(seen) && !known.includes(shape)) known.push(shape);
}

/** The shapes that objects had of which copies have had properties watched. */
export const watchedLike = new Set<Shape>();

const plainFor = new Map<Shape, Shape>();

function beforeWatching(o: JS, shape: Shape): Shape {
  if (!shape.isDict || !(o instanceof JSObject) || (o.flags & (O.Promised | O.IsProto)) !== O.Promised || shape.deleted > 0 || shape.count > MOST_NAMED || o === realm.global) return shape;
  let isWatched = false;
  for (let i = 0; i < shape.count; i++) isWatched ||= (shape.flagsAt(i) & P.Watched) !== 0;
  if (!isWatched) return shape;
  const known = plainFor.get(shape);
  if (known?.count === shape.count) return known!;
  let plain = shape.isSpecial ? rootShape(shape.proto).twin() : rootShape(shape.proto);
  for (let i = 0; i < shape.count; i++) plain = plain.with(shape.table.keys[i] as Key, shape.flagsAt(i) & ~P.Watched);
  watchedLike.add(plain);
  plainFor.set(shape, plain);
  return plain;
}

function slotFor(o: JSObject, key: Key): int {
  const name = typeof key === "string" && isTag(key) ? keyOfText(key) : key;
  return name === null ? -1 : o.shape.find(name);
}

function keyFor(code: Code, pc: u32, op: Op, R: Window<JS>): Key {
  const k = isKeyed(op) ? R.get(code.ops[pc + 4]) : undefined;
  if (typeof k === "string") return keyOfString(k);
  return k instanceof JSSymbol ? k : code.caches[code.ops[pc + (isRead(op) ? 3 : 2)]].key;
}

function noteKey(o: Observed, pc: u32, object: JS, k: JS): void {
  const before = o.symbols.get(pc);
  o.symbols.set(pc, k instanceof JSSymbol && k.mark !== 0 && (before === undefined || before === k) ? k : null);
  if (k instanceof JSSymbol) o.callees[pc] |= Met.Other;
  else noteElement(o, pc, object, k);
}

export function noteWritten(code: Code, pc: u32, R: Window<JS>): void {
  const op = opAt(code, pc);
  const made = op === Op.NewArray || (op === Op.Inner && givesBirth(code.ops[pc + 2])) ? R.get(code.ops[pc + 1]) : undefined;
  if (made instanceof JSArray && (op === Op.NewArray ? code.ops[pc + 3] : made.length) === 0) noteEmptyArray(code, pc, made);
  const o = isWrite(op) || op === Op.SetElem || op === Op.New || op === Op.NewObject ? R.get(code.ops[pc + 1]) : undefined;
  if (!(o instanceof JSObject)) return;
  const name = op === Op.SetElem ? R.get(code.ops[pc + 2]) : undefined;
  const parent = typeof name === "string" && isOrdinary(o) ? o.shape.parent : null;
  if (parent !== null && o.shape.find(keyOfString(name as string)) === parent.count && canAdd(parent, keyOfString(name as string))) addedByName.add(firstLike(o.shape));
  noteProperty(o, isWrite(op) ? slotFor(o, keyFor(code, pc, op, R)) : typeof name === "string" ? o.shape.find(keyOfString(name)) : -1);
}

/** What was met, one more than the least length, and the kinds of the elements of ordinary arrays. */
function noteElement(o: Observed, pc: u32, list: JS, k: JS): void {
  unpackIfUnwanted(list);
  const met = metBy(list, k);
  noteArray(o, pc, list);
  const length = isPacked(list) ? list.doubles.length : list instanceof JSArray ? list.elems.length : list instanceof TypedArray ? Math.min(list.length, 1 << 30) : 0;
  o.callees[pc] |= met | inMap(list, k);
  o.callees[pc + 1] = Math.min(o.callees[pc + 1] || Infinity, length + 1);
  if (met === Met.Element || met === Met.Frozen) o.callees[pc + 2] |= o.bitsFor(getIndex(list as JSArray, k as i32));
}

function inMap(o: JS, k: JS): int {
  return typeof k === "string" && isLargeMap(o) ? Met.InMap : 0;
}

const MOST_ORIGINS = 8;

function noteArray(o: Observed, pc: u32, list: JS): void {
  if (!(list instanceof JSArray)) return;
  unpackIfUnwanted(list);
  const born = list instanceof DoubleArray && list.birth <= Born.Doubles && (list.birth < Born.Doubles || list.hasDoubles) ? list.birth : Born.Elsewhere;
  if (born !== Born.Elsewhere && born < Born.Doubles) births[born - Born.First].uses++;
  if (!o.origins.has(pc)) o.origins.set(pc, []);
  const all = o.origins.get(pc)!;
  if (all.includes(born)) return;
  if (all.length < MOST_ORIGINS || born === Born.Elsewhere || born === Born.Doubles) all.push(born);
  else births[born - Born.First].hasLeft = true;
  if (all.length >= MOST_ORIGINS && !all.includes(Born.Elsewhere)) all.push(Born.Elsewhere);
}

/** What is unusual only because an array is on trial is so if it passes. What cannot deal with it ends the trial beforehand. */
function judge(o: Observed, code: Code, pc: u32, op: Op, R: Window<JS>, f: JS): void {
  const isWhole = op === Op.GetIter || op === Op.GetAsyncIter || op === Op.PatternIter || op === Op.ArraySpread;
  const name = op === Op.Inner ? INNER[code.ops[pc + 2]] : op === Op.CallMethod && f instanceof NativeFunction ? f.name : "";
  if (!isWhole && (name === "" || name === "fill" || name === "$isKeyed" || name === "$isTyped" || name === "$array")) return;
  const self = R.get(code.ops[pc + (isWhole ? 2 : 3)]);
  if (name === "$has" || name === "$define") return noteArray(o, pc, self);
  const given: JS[] = [];
  for (let i = 0; (name === "slice" || name === "concat") && i < code.ops[pc + 5]; i++) given.push(R.get((code.ops[pc + 4] + i) & 0xffff));
  for (const list of name === "concat" ? [self, ...given] : [self]) {
    if (!(list instanceof DoubleArray) || !list.isOnTrial) continue;
    if (name === "slice") observing.excuses = given.every(v => isInt32(v));
    else if (name === "concat") observing.excuses = given.length === 1 && given[0] instanceof JSArray;
    else if (name === "push" || name === "pop" || name === "$create") observing.excuses = true;
    else observing.excuses = !list.unpack();
    if (list.isOnTrial) noteArray(o, pc, list);
  }
}

function lacksWhole(v: JS): boolean {
  if (v instanceof JSArray) return isPacked(v) ? v.doubles.length !== v.length : v.sparse;
  return v instanceof TypedArray && (v.wholeLength() === 0 || !v.isPlain());
}

/** The operand that is an object whose properties are gone through or chosen from, or 0. */
export function placeOfSubject(op: Op): int {
  return op === Op.SetElem ? 1 : op === Op.GetElem || op === Op.ForIn || op === Op.CopyProps ? 2 : op === Op.In ? 3 : 0;
}

export function noteGiven(o: Observed, i: int, v: JS): void {
  o.given[i] |= o.bitsFor(v) & ~FRACTION;
  if (!isOrdinary(v)) return;
  noteObject(v);
  if (isOlder(v)) o.meetsOlder.set(-1 - i, 0);
  noteShape(o, -1 - i, hasLeftStage(v) ? NO_SHAPE : (v as JSObject).shape);
}

/** From here down are the places for what `instanceof` has been asked about. */
export const ASKED = -1000;

/** Up to so many are passed as values. */
export const MOST_VALUES = 12;

function noteArguments(o: Observed, code: Code, self: JS, R: Window<JS>, args: Args): void {
  const last = o.given.length - 1;
  noteGiven(o, 0, self);
  for (let i = 1; i < last; i++) if (!code.needsArguments || i <= args.length) noteGiven(o, i, code.needsArguments ? args.at(i - 1) : R.get((i - 1) & 0xffff));
  o.given[last] |= 1 << Math.min(args.length, 30);
}

const FAR_UP = 4;

/** The caller that has had it for `this` each time */
function noteWhose(o: Observed, at: u32, v: JS, depth: u16): void {
  const noted = o.callees[at];
  if (noted === MANY || o.leadsOn[at] !== 0) return;
  const place = v instanceof JSObject ? placeOf(v) : -1;
  for (let d: int = depth - 1; d >= Math.max(depth - FAR_UP, 0) && (noted !== 0 || place >= 0); d--) {
    const caller = lastCode[d];
    if (caller === null || !isCall(opAt(caller, lastPc[d]))) return;
    if (noted === 0 ? lastSelf[d] !== place : noted !== caller.serial) continue;
    o.callees[at] = lastSelf[d] === place ? caller.serial : MANY;
    return;
  }
  if (noted === 0) o.leadsOn[at] = 1;
}

/** Added to where a copy hands over: what has been read there does not lead back. */
export const AMISS = 0x40000000;

export function noteAmiss(code: Code, pc: u32): u32 {
  if (code.observed !== null) code.observed.callees[pc + 3] = MANY;
  return pc;
}

export function observe(fn: Closure, pc: u32, R: Window<JS>, depth: u16, self: JS, args: Args): void {
  "use noinline";
  if (vm.top + 65536 > legible) makeLegible();
  const code = fn.code;
  const o = code.observed!;
  const op = code.ops[pc] >> 8;
  if (isGlance) return glanceAt(code, o, pc);
  const before = lastPc[depth];
  const isNext = lastCode[depth] === code && pc !== 0 && (profilePath !== undefined || pc === before + o.sizes[before]);
  const was = open;
  const isEventful = takeUnusual() && !observing.excuses;
  observing.excuses = false;
  if (was !== null) {
    if (isEventful && (profilePath !== undefined || left + closely > 0 || (isNext && openDepth === depth))) was.observed!.events[openPc]++;
    if (left + closely > 0 || was.observed!.counts[openPc] < AT_FIRST) arm(was, openPc);
  }
  if (isNext) o.kinds[before] |= o.bitsFor(R.get(code.ops[before + 1]));
  if (isNext && !goesByKinds(opAt(code, before))) noteWritten(code, before, R);
  if (isNext && opAt(code, before) === Op.GetProp) noteWhose(o, before + 3, R.get(code.ops[before + 1]), depth);
  const candidate = isNext && o.settled.size > 0 ? o.settled.get(before) : undefined;
  if (candidate !== undefined) o.settled.set(before, candidate.having(R.get(code.ops[before + 1])));
  if (left + closely === 0 && o.counts[pc] >= AT_FIRST) {
    followJump(code, pc, depth);
    lastCode[depth] = open = null;
    observing.isClose = false;
    code.ops[pc] = op;
    return;
  }
  if (!observing.isOn && o.counts[pc] === 0) wakeUp();
  look(fn, pc, R, depth, self, args);
  if (sample.isOn && left === 0) endSample();
  takeUnusual();
}

function glanceAt(code: Code, o: Observed, pc: u32): void {
  o.isSeen = true;
  o.counts[pc] = 1;
  code.ops[pc] = opAt(code, pc);
}

/** It runs as itself until `rearm` is called. */
export function disarm(code: Code, pc: u32): void {
  code.ops[pc] = opAt(code, pc);
  open = code;
  openPc = pc;
}

export function rearm(): void {
  if (open !== null) arm(open, openPc);
  open = null;
}

/** What `foresee` makes of the counts. */
export function countAgain(): void {
  total = seen.reduce<number>((sum, code) => code.starts.reduce<number>((part, pc) => part + code.observed!.counts[pc], sum), 0);
}

/** What it takes to get from the interpreter into a copy, in instructions */
const TOLL = Number(getenv("DOUGH_TOLL") ?? (getenv("DOUGH_TRIAL") === undefined ? 8 : 0));

/** At what an instruction is about to work on. */
export function look(fn: Closure, pc: u32, R: Window<JS>, depth: u16, self: JS, args: Args): void {
  const code = fn.code;
  const o = code.observed!;
  const op = code.ops[pc] >> 8;
  observing.isClose = true;
  if (!o.isSeen) {
    o.isSeen = true;
    o.since = sample.isOn ? Math.max(total - weight * WINDOW, 0) : total;
    keepSample(fn);
    seen.push(code);
    findCandidatesAgain(fn, o);
  }
  if (pc === 0 && !foresight.isOn) noteArguments(o, code, self, R, args);
  o.kinds[pc] |= EXECUTED;
  const standsFor = left > 0 ? weight : 1;
  if (o.counts[pc] >= AT_FIRST || sample.isOn) o.samples[pc] += standsFor;
  if (o.counts[pc] === 0) curiosity.reached++;
  if (curiosity.isOn) beCurious(code, pc, op as Op, R, op === Op.GetProp || op === Op.GetKeyed ? keyToValue(keyFor(code, pc, op, R)) : undefined);
  if (o.counts[pc] >= AT_FIRST) {
    if (o.isWoven[pc] === 0) noteUnwoven(code, false);
  } else {
    if (canWeave && profilePath === undefined) (code.more().lessons ??= new Lessons(code)).note(pc, kindMet(code.lessons!.text, pc, R));
    if (++o.counts[pc] === AT_FIRST && op === Op.Loop) noteUnwoven(code, true);
  }
  o.looks++;
  effort.looks++;
  if (sample.isOn) {
    o.sampled += standsFor;
    o.whole &&= total;
  } else {
    total += standsFor;
    o.recent += standsFor;
    if (pc === 0 && framePositions[(depth - 1) & 0xffff] < IN_COPY) o.tolls += TOLL * standsFor;
  }
  if (!o.isTouched) touch(code);
  if (closely > 0) closely--;
  if (pc === 0 || op === Op.Loop) fuelInWindow++;
  if (left > 0 && --left === 0 && !sample.isOn) fuelPerWindow = (fuelPerWindow + fuelInWindow) / 2;
  if (pc + o.sizes[pc] < code.ops.length && o.sizes[pc + o.sizes[pc]] !== 0) arm(code, pc + o.sizes[pc]);
  for (let k = 1; k < Math.min(o.sizes[pc], op === Op.CallSpread || op === Op.CallApply ? 5 : 6); k++) if (code.ops[pc + k] < code.registers) o.kinds[pc + k] |= o.bitsFor(R.get(code.ops[pc + k]));
  followJump(code, pc, depth);
  if (op === Op.Jump && opAt(code, targetBefore(code, pc + 3)) === Op.Loop) {
    jumpedIn = code;
    jumpedAt = pc;
    jumpedDepth = depth;
  }
  if (op === Op.CallTwin) followInto(code.functions[code.ops[pc + 6] + code.ops[pc + 7] * 65536], fn);
  if (!goesByKinds(op as Op)) lookFurther(o, code, pc, op, R);
  code.ops[pc] = op;
  lastCode[depth] = open = code;
  lastPc[depth] = openPc = pc;
  lastSelf[depth] = self instanceof JSObject ? placeOf(self) : 0;
  openDepth = depth;
}

const byKinds = new Uint8Array(256);
for (const [first, last] of [[Op.Mov, Op.GetGlobal], [Op.GetImport, Op.DerefImport], [Op.Add, Op.StrictNe], [Op.StrictEqI, Op.JNotTypeOf], [Op.JAnd, Op.Switch]]) byKinds.fill(1, first, last + 1);
for (const op of [Op.Return, Op.ReturnUndefined, Op.Loop, Op.NewClosure]) byKinds[op] = 1;

/** Those of the operands and of the result are all that there is to know. */
function goesByKinds(op: Op): boolean {
  return byKinds[op & 255] !== 0;
}

function lookFurther(o: Observed, code: Code, pc: u32, op: u16, R: Window<JS>): void {
  const f = op === Op.Call || op === Op.CallMethod || op === Op.CallTwin || op === Op.CallSpread || op === Op.CallApply || op === Op.New || op === Op.SuperCall ? R.get(code.ops[pc + 2]) : op === Op.InitFields ? (R.get(code.ops[pc + 1]) as Closure).fields : undefined;
  const named = op === Op.CallForward || op === Op.ForwardRest || (op === Op.CallApply && f === realm.apply) || (op === Op.CallMethod && f === realm.call) ? R.get(code.ops[pc + 3]) : op === Op.CallMethod && f === realm.reflectApply ? R.get(code.ops[pc + 4]) : f;
  const callee = !(named instanceof BoundFunction) ? named : named === f && named.isUncurried() ? named.self : named.target;
  if (callee instanceof Closure && callee.code.observed !== null && !callee.code.isNative) lookOnInto(callee.code);
  // Nobody has counted how often it has run in place of calls.
  else if (callee instanceof Closure && callee.code.hosts !== null && callee.code.reentry !== null && !callee.code.isNative && observing.isOn && !effort.isTooMuch) startObserving(callee.code);
  judge(o, code, pc, op as Op, R, f);
  if (op === Op.New || op === Op.NewObject) noteOccasion(code, pc);
  if (op === Op.ArraySpread || op === Op.IterRest) noteLength(o, pc, op, lengthMet(R.get(code.ops[pc + 2])));
  if (f instanceof BoundFunction && (op === Op.Call || op === Op.CallMethod)) noteLength(o, pc, op, f.isUncurried() ? UNCURRIED : Math.min(f.bound.length + 1, 200));
  if (f instanceof Brief && (op === Op.Call || op === Op.CallMethod)) noteLength(o, pc, op, f.kinds === 0 ? VARIES : f.kinds);
  const spread = op === Op.CallSpread || op === Op.CallApply ? R.get((code.ops[pc + 4] + (op === Op.CallApply ? 1 : 0)) & 0xffff) : undefined;
  if (spread instanceof DoubleArray && spread.isOnTrial && spread.length <= SPARE) observing.excuses = !spread.unpack();
  if (op === Op.CallSpread || op === Op.CallApply) noteLength(o, pc, op, lengthMet(spread));
  if (spread instanceof JSArray) for (let i = 0; i < Math.min(spread.elems.length, 8); i++) o.kinds[pc + 5] |= o.bitsFor(orUndefined(spread.elems[i]));
  const iter = op === Op.IterNext || op === Op.IterNextPair ? R.get(code.ops[pc + 2]) : null;
  if (iter instanceof NativeIter) noteLength(o, pc, op, sourceMet(iter));
  const over = op === Op.GetIter ? R.get(code.ops[pc + 2]) : null, method = isOrdinary(over) ? holderOf(over, symIterator)?.getOwn(symIterator).value : null;
  if (method instanceof Closure && method.code.serial !== 0) noteLength(o, pc, op, 1), noteCallee(o, pc, method.code.serial);
  const stepped = op === Op.IterNext || op === Op.StepInner ? generatorIn(R.get(code.ops[pc + 2])) : op === Op.CallMethod ? R.get(code.ops[pc + 3]) : null;
  const resumed = stepped instanceof GeneratorObject && !(callee instanceof Closure) ? stepped.codeToRun() : null;
  if (resumed !== null && resumed.serial !== 0) noteCallee(o, pc, resumed.serial);
  if (callee instanceof Closure && callee.code.serial !== 0) noteCallee(o, pc, callee.code.serial);
  const above = op === Op.SetSuper ? setterAt(R.get(code.ops[pc + 1]), code.caches[code.ops[pc + 6]]) : undefined;
  if (above instanceof Closure && above.code.serial !== 0) noteCallee(o, pc, above.code.serial);
  if (callee instanceof NativeFunction) noteCallee(o, pc, originOf(callee.body) || NAMELESS);
  if (op === Op.CallMethod && f === realm.stringify && code.ops[pc + 5] > 0) noteWalk(R.get(code.ops[pc + 4]), o.counts[pc] < AT_FIRST ? 1 : weight, 0);
  const given = f instanceof NativeFunction && f.serial >= OF_GUEST && (op === Op.Call || op === Op.CallMethod) ? pc + (op === Op.Call ? 3 : 4) : 0;
  for (let i = 0; given !== 0 && i < code.ops[given + 1]; i++) {
    const v = R.get((code.ops[given] + i) & 0xffff);
    if (v instanceof Closure && v.code.serial !== 0) noteCallee(o, pc, v.code.serial);
  }
  if (f instanceof NativeFunction && f !== callee && !(callee instanceof Closure)) noteCallee(o, pc, originOf(f.body) || NAMELESS);
  if ((op === Op.GetLength && knowsLength(R.get(code.ops[pc + 2]))) || asksMethod(code, op as Op, pc, R)) {
  } else if (isRead(op as Op) || isWrite(op as Op) || makerOf(op as Op) !== 0 || op === Op.NewObject) {
    const target = withName(op as Op) === Op.GetProp ? R.get(code.ops[pc + 2]) : withName(op as Op) === Op.SetProp ? R.get(code.ops[pc + 1]) : undefined;
    const accessed = makerOf(op as Op) !== 0 || op === Op.NewObject || op === Op.GetSuperProp ? undefined : R.get(code.ops[pc + (isRead(op as Op) ? 2 : 1)]);
    const isOdd = target instanceof JSObject && (target.flags & (isRead(op as Op) ? O.Exotic : O.Exotic | O.Lazy)) !== 0;
    noteShape(o, pc, isOdd || hasLeftStage(accessed) ? NO_SHAPE : beforeWatching(accessed, shapeAt(code, op as Op, pc, R)));
    if (isOlder(accessed)) o.meetsOlder.set(pc, (o.meetsOlder.get(pc) ?? 0) + (left > 0 && o.counts[pc] >= AT_FIRST ? weight : 1));
    if (accessed instanceof JSObject) noteProperty(accessed, slotFor(accessed, keyFor(code, pc, op as Op, R)));
    const isPlain = op === Op.GetProp || op === Op.SetProp;
    const trap = !isPlain ? undefined : target instanceof ProxyObject ? target.trapAtHand(op === Op.SetProp) : target instanceof JSObject ? partOfAccessor(ownAccessor(target, keyFor(code, pc, op as Op, R)), op === Op.SetProp) : undefined;
    if (trap instanceof Closure) o.callees[pc + 2] |= target instanceof ProxyObject ? Meets.Proxies : Meets.Accessors;
    if (trap instanceof Closure) o.callees[pc + 1] = o.callees[pc + 1] === 0 || o.callees[pc + 1] === trap.code.serial ? trap.code.serial : MANY;
  }
  const subject = placeOfSubject(op as Op) === 0 ? undefined : R.get(code.ops[pc + placeOfSubject(op as Op)]);
  if (isOrdinary(subject)) noteObject(subject);
  if (isOlder(subject)) o.meetsOlder.set(pc, 0);
  if (isOrdinary(subject)) noteShape(o, pc, subject.shape.isDict ? proxyShape : subject.shape);
  if (op === Op.Inner) o.callees[pc] |= metBy(R.get(code.ops[pc + 3]), R.get(code.ops[pc + 4]));
  const asked = op !== Op.New && makerOf(op as Op) !== 0 ? R.get(code.ops[pc + makerOf(op as Op) - 1]) : undefined;
  if (isOrdinary(asked) && !hasLeftStage(asked)) noteShape(o, ASKED - pc, (asked as JSObject).shape);
  const indexed = op === Op.GetElem ? R.get(code.ops[pc + 2]) : op === Op.SetElem ? R.get(code.ops[pc + 1]) : undefined;
  const name = isOrdinary(indexed) ? R.get(code.ops[pc + (op === Op.GetElem ? 3 : 2)]) : undefined;
  if (typeof name === "string" && !(op === Op.SetElem && getsField(indexed as JSObject, name))) noteComputed(firstLike((indexed as JSObject).shape), o.counts[pc] < AT_FIRST ? 1 : weight);
  const listing = listingAt(code, op as Op, pc);
  const isListed = listing !== Listing.No && !hasNothing(R.get(listedIn(code.ops, pc, listing)));
  if (isListed) noteShape(o, ASKED - pc, shapeToList(R.get(listedIn(code.ops, pc, listing))));
  if (isListed && listing <= Listing.Assign) noteShape(o, ASKED - pc - 1, shapeToFill(R.get(otherIn(code.ops, pc, listing)), R.get(listedIn(code.ops, pc, listing))));
  if (op === Op.GetProp && R.get(code.ops[pc + 2]) instanceof Closure) o.callees[pc] |= shapeAt(code, op, pc, R).other & Other.Call;
  const grown = op === Op.CallMethod ? R.get(code.ops[pc + 3]) : op === Op.SetElem ? R.get(code.ops[pc + 1]) : undefined;
  if (grown instanceof JSArray && (op === Op.SetElem ? R.get(code.ops[pc + 2]) === grown.length : code.at.calleeNames.get(pc) === "push")) noteAppending(grown);
  const filled = op === Op.Inner && code.ops[pc + 2] === Inner.Define ? R.get(code.ops[pc + 3]) : undefined;
  if (filled instanceof JSArray && R.get(code.ops[pc + 4]) === filled.length) noteAppending(filled);
  if (op === Op.GetElem) noteElement(o, pc, R.get(code.ops[pc + 2]), R.get(code.ops[pc + 3]));
  if (op === Op.GetLength && lacksWhole(R.get(code.ops[pc + 2]))) o.kinds[pc] |= EVENTFUL;
  if (op === Op.GetLength) noteArray(o, pc, R.get(code.ops[pc + 2]));
  if (op === Op.CopyArray && (code.constants[code.ops[pc + 2]] as ArrayLiteral).isNeeded) o.callees[pc] = 1;
  if (op === Op.In) noteArray(o, pc, R.get(code.ops[pc + 3]));
  if (op === Op.In) o.callees[pc] |= metBy(R.get(code.ops[pc + 3]), R.get(code.ops[pc + 2])) | inMap(R.get(code.ops[pc + 3]), R.get(code.ops[pc + 2]));
  if (op === Op.SetElem) noteElement(o, pc, R.get(code.ops[pc + 1]), R.get(code.ops[pc + 2]));
  if (isKeyed(op as Op)) noteKey(o, pc, R.get(code.ops[pc + (op === Op.GetKeyed ? 2 : 1)]), R.get(code.ops[pc + 4]));
  const variable = op === Op.Changes ? code.at.changes.get(pc) : undefined;
  if (variable !== undefined) noteAssigned(variable, R.get(code.ops[pc + 3]));
  const written = withName(op as Op) === Op.SetProp ? R.get(code.ops[pc + 1]) : op === Op.SetGlobal ? realm.global : undefined;
  const slot = written instanceof JSObject ? written.shape.find(op === Op.SetGlobal ? code.caches[code.ops[pc + 1]].key : keyFor(code, pc, op as Op, R)) : -1;
  if (slot >= 0) noteOverwritten(written as JSObject, slot);
  if (slot >= 0 && o.counts[pc] < 4 && (written as JSObject).slot(slot) !== undefined) rewritten.set(written as JSObject, slot, 1);
}

/** As from the helpers that compilers write for the fields of classes. */
function getsField(o: JSObject, name: string): boolean {
  return o.shape.proto !== null && o.shape.proto !== realm.objectProto && o.shape.count < 32 && o.shape.find(keyOfString(name)) < 0;
}

/** How often properties have been accessed by names that are computed. */
export const computed = new Map<Shape, number>();
export const addedByName = new Set<Shape>();
/** The same, whether or not somebody was looking */
export const improvised = new Set<Shape>();

export function noteImprovised(shape: Shape): void {
  if (foresight.isWanted && improvised.size < 65536) improvised.add(firstLike(shape));
}

function isImprovised(shape: Shape): boolean {
  for (let at: Shape | null = shape; at !== null; at = at.parent) if (improvised.has(at)) return true;
  return false;
}
/** Before a line that is about objects from before the program was watched */
export const FORMER = "~";

function noteComputed(shape: Shape, times: number): void {
  computed.set(shape, (computed.get(shape) ?? 0) + times);
}

/** Native code reads all that is in it. A few elements stand for the others. */
function noteWalk(v: JS, times: number, depth: int): void {
  if (depth > 4) return;
  if (v instanceof JSArray) for (let i = 0; i < Math.min(v.elems.length, 2); i++) noteWalk(orUndefined(v.elems[i]), times * Math.max(v.elems.length / 2, 1), depth + 1);
  if (!isOrdinary(v) || v.shape.isDict) return;
  noteComputed(firstLike(v.shape), times * v.shape.count);
  for (let i = 0; i < Math.min(v.shape.count, 16); i++) noteWalk(v.slot(i), times, depth + 1);
}

/** How often the native code of Dough modules has read a property. */
const visits = new Map<Shape, number>();

export function noteVisit(o: JSObject, key: Key): void {
  if (!observing.isOn || !isOrdinary(o) || hasLeftStage(o)) return;
  noteProperty(o, o.shape.find(key));
  visits.set(firstLike(o.shape), (visits.get(firstLike(o.shape)) ?? 0) + weight);
}

export function noteLent(list: JS): void {
  if (list instanceof DoubleArray && list.isOnTrial) births[list.birth - Born.First].uses++;
}

function knowsLength(v: JS): boolean {
  return v instanceof JSArray || typeof v === "string" || v instanceof TypedArray;
}

function idIfRun(code: Code): int {
  const o = code.observed;
  return (o?.isSeen === true && !o.isWithheld) || (isServed && code.isInProfile) ? code.serial : 0;
}

const inheritedClosures = new Map<Code, Gc<Closure[]>>();

/** Among those with the same code. */
function whichClosure(f: JS): int {
  if (!(f instanceof Closure)) return 0;
  if (!inheritedClosures.has(f.code)) inheritedClosures.set(f.code, []);
  const all = inheritedClosures.get(f.code)!;
  if (!all.includes(f) && all.length < 256) all.push(f);
  return all.indexOf(f);
}

class Inherited {
  constructor(
    readonly key: string,
    readonly way: Way,
    readonly f: JSObject,
  ) {}

  id(): int {
    return this.f instanceof Closure ? idIfRun(this.f.code) : (this.f as NativeFunction).serial;
  }
}

function functionsInheritedBy(root: Shape): Inherited[] {
  const all: Inherited[] = [];
  for (let o = root.proto; o !== null; o = o.shape.proto) {
    for (let i = 0; i < o.shape.count; i++) {
      const key = o.shape.table.keys[i];
      if (!isPlainText(key) || inheritedFrom(root, key as Key) !== o || isReplaced(root, key as Key)) continue;
      const f = functionOf(root, key as Key);
      if (!(f instanceof Closure || (f instanceof NativeFunction && key === "constructor"))) continue;
      if (wayOf(root, key as Key) !== Way.Other) all.push(new Inherited(key as string, wayOf(root, key as Key), f));
    }
  }
  return all;
}

function mixed(sum: i32, v: JS): i32 {
  const more = v instanceof Closure ? placeOf(v) : v instanceof NativeFunction ? v.serial : isCallable(v) ? -1 : unitOf(v);
  return (Math.imul(sum, 0x9e3779b1 | 0) + more) | 0;
}

/** It is likely to change with what a prototype adds to a signature. */
function stampOfPrototype(o: JSObject): i32 {
  let sum = (placeOf(o.shape) + 31 * o.shape.count + 961 * o.shape.deleted + (o.flags & O.Virtual) + 7 * (replaced.get(o)?.size ?? 0)) | 0;
  for (let i = 0; i < o.shape.count; i++) {
    const v = o.slot(i);
    sum = v instanceof Accessor ? mixed(mixed((sum + 1) | 0, v.getter), v.setter) : mixed(v instanceof Deferred ? ~sum : sum, v);
  }
  return sum;
}

/** While a profile is written. */
const nameable = new Map<Shape, boolean>();
const plainlyNamed = new Set<Shape>();

function hasPlainNames(shape: Shape): boolean {
  if (plainlyNamed.has(shape)) return true;
  const first = plainlyNamed.has(shape.parent ?? NO_SHAPE) ? shape.count - 1 : 0;
  for (let i = first; i < shape.count; i++) if (!isPlainText(shape.table.keys[i]) && !isTagged(shape.table.keys[i])) return false;
  plainlyNamed.add(shape);
  return true;
}

function isNameable(shape: Shape): boolean {
  let is = nameable.get(shape);
  if (is === undefined) nameable.set(shape, (is = shape !== NO_SHAPE && rootOf(shape) !== null && hasPlainNames(shape) && hasPlainChain(shape) && !isFleeting(rootOf(shape)!)));
  return is;
}

function isTagged(key: Key | Empty): boolean {
  return key instanceof JSSymbol && key.tag !== "";
}

function isPlainText(key: Key | Empty): boolean {
  return typeof key === "string" && key !== "" && !namesSymbol(key) && fitsLine(key);
}

class Root {
  readonly numbers = new Map<Shape, int>();
  untold: Inherited[] = [];
  called = "";
  stamp: i32 = 0;
  round = -1;

  constructor(
    readonly number: int,
    readonly name: string,
    readonly isAnother: boolean,
  ) {}

  /** Those that have run by now. */
  tell(): string {
    if (this.untold.every(each => each.id() === 0)) return "";
    const ran = this.untold.filter(each => each.id() !== 0);
    this.untold = this.untold.filter(each => each.id() === 0);
    return ran.map(each => "\0" + each.way + " " + each.id() + "," + whichClosure(each.f) + " " + each.key).join("");
  }
}

export const witness = { names: null as Set<string> | null };

export class ShapeNames {
  /** What the numbers stand for. */
  lines: string[] = [];
  private readonly roots = new Map<Shape, Root>();
  private readonly firsts = new Map<string, Shape>();
  several: int[] = [];
  count = 0;
  private round = 0;

  /** The reader remembers what it has been told, and it has made the layouts. */
  constructor(private readonly goesOn: boolean) {}

  private readonly stamps = new Map<JSObject, i32>();

  private stampOf(root: Shape): i32 {
    let sum = fickle.size | 0;
    for (let o = root.proto; o !== null; o = o.shape.proto) {
      if (!this.stamps.has(o)) this.stamps.set(o, stampOfPrototype(o));
      sum = (Math.imul(sum, 0x85ebca6b | 0) + this.stamps.get(o)!) | 0;
    }
    return sum;
  }

  next(): void {
    this.stamps.clear();
    this.numbered.clear();
    this.lines = [];
    this.several = [];
    this.round++;
  }

  /** It stands for all further ones. */
  private readonly seconds = new Map<string, int>();

  private rootFor(root: Shape): Root {
    let known = this.roots.get(root);
    if (known?.round === this.round) return known;
    const called = nameOfFitted(root) || (this.goesOn ? nameOfFounded(root) : "");
    const stamp = this.stampOf(root);
    if (known !== undefined && known.stamp === stamp && known.called === called) {
      const more = known.tell();
      if (more !== "") this.lines.push("R" + known.number + " " + more);
      known.round = this.round;
      return known;
    }
    const ancestry = ancestryOf(root, fickle) + "\x04" + spellAncestry(root, fickle);
    const name = root.isSpecial + (called || digest(ancestry)), second = this.goesOn ? undefined : this.seconds.get(name);
    if (second !== undefined) {
      this.roots.set(root, (known = new Root(second, name, true)));
      known.round = this.round;
      return known;
    }
    if (known?.name !== name) {
      if (!this.firsts.has(name)) this.firsts.set(name, root);
      this.roots.set(root, (known = new Root(++this.count, name, this.firsts.get(name) !== root)));
    }
    if (known.isAnother) this.seconds.set(name, known.number);
    known.untold = functionsInheritedBy(root);
    this.lines.push("r" + known.number + " " + called + "\x04" + ancestry + known.tell());
    known.called = called;
    known.stamp = stamp;
    known.round = this.round;
    return known;
  }

  private readonly numbered = new Map<Shape, int>();

  number(shape: Shape): int {
    if (!this.numbered.has(shape)) this.numbered.set(shape, this.giveNumber(shape));
    return this.numbered.get(shape)!;
  }

  private giveNumber(shape: Shape): int {
    const root = this.rootFor(rootOf(shape)!);
    let n = root.numbers.get(shape);
    if (n === undefined) {
      root.numbers.set(shape, (n = ++this.count));
      if (root.isAnother) this.several.push(n);
      const parent = root.numbers.get(shape.parent ?? NO_SHAPE);
      this.lines.push(parent === undefined ? "s" + n + " " + root.number + " " + pathOf(shape) : "S" + n + " " + parent + " " + stepTo(shape, shape.count - 1));
    }
    return n;
  }

  numberIfAny(shape: Shape): int {
    return isNameable(shape) ? this.number(shape) : 0;
  }

  private list(shapes: Shape[]): string {
    return shapes.map(s => this.numberIfAny(s)).join(" ");
  }

  birth(b: Birth, all: string[], mark: string = ""): void {
    if (b.former !== null) this.birth(b.former, all, FORMER);
    if (b.reached.size + b.left.size > 0 || b.hasLeft) all.push([mark + "b", b.code.serial, b.pc, Number(b.hasLeft), this.list([...b.reached])].join(" ").trim());
    if (b.left.size > 0) all.push([mark + "d", b.code.serial, b.pc, this.list([...b.left].map(shape => firstLike(rootShape(shape.proto))))].join(" "));
  }

  contents(shape: Shape, h: FieldSeen, all: string[]): void {
    if (isNameable(shape)) all.push(["h", this.number(shape), h.kinds, h.classes.length, ...h.classes, this.list(h.shapes)].join(" ").trim());
  }

  misfits(all: string[]): void {
    for (const [last, shapes] of missed) if (isNameable(last)) all.push("m " + this.list([last, ...shapes]));
    for (const [last, count] of losses) if (isNameable(last)) all.push("x " + this.number(last) + " " + count);
  }

  fitting(): string[] {
    const all: string[] = [];
    const list = (shapes: Shape[]): string => this.list(shapes);
    for (const b of births) this.birth(b, all);
    for (const g of growths) if (g.room() > 0) all.push(["g", g.code.serial, g.pc, g.room()].join(" "));
    for (const code of seen) for (const [pc, [root]] of code.observed!.shapes) if (pc >= 0 && opAt(code, pc) === Op.New) all.push(["g", code.serial, pc, root.room].join(" "));
    births.forEach((b, i) => void (b.uses > 0 && all.push(["p", i + Born.First, b.code.serial, b.pc, b.hasLeft || b.detours * 8 >= b.uses ? 0 : b.hasFraction ? 1 : 2].join(" "))));
    for (const code of seen) for (const pc of code.starts) if (makesDoubles(code, pc)) all.push(["p", 0, code.serial, pc, 1].join(" "));
    for (const code of seen) for (const [pc, from] of code.observed!.origins) if (from.some(born => born !== Born.Elsewhere)) all.push(["a", code.serial, pc, ...from].join(" "));
    for (const [shape, h] of held) this.contents(shape, h, all);
    for (const [shape, times] of computed) if (isNameable(shape)) all.push(["c", this.number(shape), Math.min(Math.round(times), 2147483647)].join(" "));
    for (const [shape, times] of visits) if (isNameable(shape)) all.push(["v", this.number(shape), Math.min(Math.round(times), 2147483647)].join(" "));
    for (const shape of addedByName) if (isNameable(shape) && shape.flagsAt(shape.count - 1) === P.All) all.push("n " + this.number(shape));
    if (improvised.size > 0) for (const [shape, n] of this.numbered) if (isImprovised(shape)) all.push("i " + n);
    all.push("u " + list([...unfitting]), "l " + list([...lost]));
    if (observing.tellsAge) all.push("I " + list([...holdingOlder]), FORMER + "u " + list([...formerlyUnfitting]));
    if (effort.hasGaps) all.push("G 1");
    this.misfits(all);
    for (const root of knownStages) if (root !== null && root.count === 0 && isNameable(root)) all.push("r " + this.number(root) + " " + root.stage);
    all.push("t " + list([...watchedLike]));
    all.push("s " + list([...imitated.keys()].filter(isNameable)));
    all.push("s " + this.several.join(" "));
    for (const key of this.passingNames()) all.push("e " + key);
    return all;
  }

  /** Another run of the same has not come across them. The next one will not either. */
  private passingNames(): Set<string> {
    const all = new Set<string>(), known = witness.names;
    if (known === null) return all;
    for (const shape of this.numbered.keys()) {
      for (let i = 0; i < shape.count && isNameable(shape); i++) {
        const key = shape.table.keys[i];
        if (typeof key === "string" && !known.has(key) && !isTag(key) && !isLiteral(key)) all.add(key);
      }
    }
    return all;
  }

  /** The shape, the way, and the slot or the function. Zeros if that cannot be told. */
  access(op: Op, shape: Shape, key: Key, adds: u8): string {
    if (declaredBy(shape) !== 0) return -declaredBy(shape) + " 0 0";
    if (shape.find(key) > 0 && hasFacet(shape, shape.find(key))) return "0 " + Way.Facet + " " + shape.find(key);
    if (!isNameable(shape) || !(isPlainText(key) || isTagged(key)) || (shape.isSpecial && isVirtualKey(key))) return "0 0 0";
    const slot = shape.find(key);
    if (slot >= 0) {
      if ((shape.flagsAt(slot) & P.Accessor) !== 0 && (op === Op.GetProp || op === Op.SetProp)) return this.number(shape) + " " + Way.OwnAccessor + " " + slot;
      const fits = op === Op.GetProp || op === Op.GetLength ? (shape.flagsAt(slot) & P.Accessor) === 0 : op === Op.InitProp ? shape.flagsAt(slot) === P.All : op === Op.SetProp && (shape.flagsAt(slot) & P.Writable) !== 0;
      return fits ? this.number(shape) + " " + Way.Own + " " + slot : "0 0 0";
    }
    if (!defines(op) && isReplaced(shape, key)) return "0 0 0";
    const setter = op === Op.SetProp ? setterOf(shape, key) : null;
    if (setter !== null) return setter.code.serial === 0 ? "0 0 0" : this.number(shape) + " " + Way.Setter + " " + setter.code.serial;
    if (!isRead(op)) return (defines(op) || canAdd(shape, key)) && shape.count < MOST_NAMED ? this.number(shape) + " " + Way.Add + " " + adds : "0 0 0";
    const way = wayOf(shape, key);
    const f = way === Way.Absent || way === Way.Other ? undefined : functionOf(shape, key);
    const id = way === Way.Value ? unitOf(f) : f instanceof Closure ? f.code.serial : f instanceof NativeFunction ? f.serial : 0;
    const holder = way === Way.Value ? inheritedFrom(shape, key) : null;
    const stays = holder !== null && !isOverwritten(holder, holder.shape.find(key));
    return (way === Way.Value ? stays : id !== 0 || way === Way.Absent) ? this.number(shape) + " " + way + " " + id : "0 0 0";
  }

  /** To add one, the flags. */
  privateAccess(code: Code, pc: int, op: Op, shape: Shape, name: Key | null): string {
    if (name === null || !isNameable(shape)) return "0 0 0";
    const slot = shape.find(name);
    const kind = op === Op.AddPrivate ? code.ops[pc + 5] : -1;
    if (kind >= 0) return slot < 0 && (kind === 0 || kind === 3) ? this.number(shape) + " " + Way.Add + " " + (kind === 0 ? P.Writable : 0) : "0 0 0";
    if (slot < 0) return op === Op.PrivateIn ? this.number(shape) + " " + Way.Absent + " 0" : "0 0 0";
    const fits = op === Op.PrivateIn || (op === Op.GetPrivate ? (shape.flagsAt(slot) & P.Accessor) === 0 : (shape.flagsAt(slot) & P.Writable) !== 0);
    return fits ? this.number(shape) + " " + Way.Own + " " + slot : "0 0 0";
  }

  sites(code: Code): string {
    const all: string[] = [];
    for (const [pc, shapes] of code.observed!.shapes) {
      const op = pc < 0 ? Op.New : opAt(code, pc);
      const makes = makerOf(op) !== 0 || op === Op.NewObject || placeOfSubject(op) !== 0;
      const key = makes ? "" : isKeyed(op) ? (code.observed!.symbols.get(pc) ?? "") : code.caches[code.ops[pc + (isRead(op) ? 3 : 2)]].key;
      const isPrivate = op === Op.PrivateIn || (op >= Op.GetPrivate && op <= Op.AddPrivate);
      const isLoose = (shape: Shape): boolean => placeOfSubject(op) !== 0 && shape !== NO_SHAPE && (shape === proxyShape || !isNameable(shape));
      for (const shape of shapes) all.push(pc + " " + (isLoose(shape) ? "0 1 0" : isPrivate ? this.privateAccess(code, pc, op, shape, keyOfText(key as string)) : !makes ? this.access(withName(op), shape, key, flagsAddedAt(code, pc)) : isNameable(shape) ? this.number(shape) + " 0 0" : "0 0 0"));
    }
    const { counts, samples, meetsOlder } = code.observed!;
    for (const [pc, times] of meetsOlder) all.push(pc + " 0 " + Way.Older + " " + (times === 0 ? 0 : Math.min(Math.round((100 * times) / (counts[pc] + samples[pc])), 100)));
    return all.join(" ");
  }
}

const handovers = getenv("DOUGH_HANDOVERS") === undefined ? null : new Map<string, int>();

observing.countsDetours = handovers !== null && getenv("DOUGH_DETOURS") !== "0";

export function noteDetour(what: string, v: JS, key: Key): void {
  const where = what + " " + textOfKey(key) + " of " + (v instanceof Loose ? "" : "fitted ") + (shapeOfValue(v).isDict ? "dictionary" : pathOf(shapeOfValue(v))).replaceAll("\0", " ").slice(0, 60);
  handovers!.set(where, (handovers!.get(where) ?? 0) + 1);
}

export function noteMisfit(key: Key, value: JS): void {
  noteSetback(() => "no room for " + textOfKey(key) + ", " + KINDS[kindOf(value)] + (value instanceof JSObject ? " at stage " + value.shape.stage + pathOf(value.shape).replaceAll("\0", " ").slice(0, 60) : ""));
}

export function noteUnknown(why: string, shape: Shape): void {
  if (handovers !== null) noteSetback(() => "not recognized by its " + why + ":" + pathOf(shape).replaceAll("\0", " ").slice(0, 60) + " (" + [shape.count, shape.isReplaced, shape.table.keys.slice(0, shape.count).filter((_, i) => (shape.flagsAt(i) & P.Watched) !== 0).length].join() + ")");
}

export function noteHandover(code: Code, pc: u32): void {
  if (handovers === null) return;
  const where = code.name + " " + lineAndColumn(code.source, sourcePosition(code, pc)) + " pc " + pc + " op " + code.ops[pc];
  handovers.set(where, (handovers.get(where) ?? 0) + 1);
}

export function noteSetback(what: () => string): void {
  if (handovers === null) return;
  const where = unlessTooLong(() => what() + " in " + (frames[vm.depth & 0xffff]?.name ?? "")).slice(0, 1000);
  handovers.set(where, (handovers.get(where) ?? 0) + 1);
  setbacks.add(textPlus("setback: ", where));
}

const setbacks = new Set<string>();

export function writeProfile(suffix: string, code: u8 | null = null): void {
  if (handovers !== null) for (const [where, count] of [...handovers].sort((a, b) => b[1] - a[1]).slice(0, Math.max(Number(getenv("DOUGH_HANDOVERS")) | 0, 40))) console.error(count, where);
  if (handovers !== null) for (const line of [...setbacks, ...describeDoubts(), ...describeUnready()]) console.error(line);
  if (isGlance) {
    const marks = (code: Code): string => code.starts.map(pc => Number(code.observed!.counts[pc] > 0)).join("");
    writeReport(profilePath + ".ops", newOutlines());
    return writeReport(profilePath!, compiled.filter(c => c.code.observed?.isSeen === true).map(c => c.brief + " " + marks(c.code)).join("\n"));
  }
  if (profilePath !== undefined) writeProfileTo(profilePath + suffix);
  if (profilePath !== undefined && foresight.isWanted) {
    foresee();
    writeProfileTo(profilePath + suffix);
  }
  endTiers(code);
}

/** They would keep much alive. */
export function forgetWrongCandidates(): void {
  for (const o of [...seen.map<Candidates>(code => code.observed!), ...early.values()]) for (const [pc, candidate] of [...o.settled]) if (!candidate.holds()) o.settled.delete(pc);
}

export const FITTING = "to fit objects";
export const MADE_UP = "made by new Function or eval";

export const enum PrintedAs {
  No,
  Script,
  Wrapped,
  Module,
  Watched,
}

/** What Bun's transpiler has made of files. The compiler cannot find it anywhere else. */
export const printedSources: Source[] = [];
let roomForPrints = 1 << 24;

export function notePrinted(source: Source, as: PrintedAs): void {
  if (!source.text.isWellFormed() || (roomForPrints -= source.length) < 0) return;
  source.isOnRecord = true;
  source.printedAs = (as | (source.isWatched ? PrintedAs.Watched : 0)) & 255;
  printedSources.push(source);
}

export function canBeDescribed(source: Source): boolean {
  return fitsLine(source.path + source.base);
}

export function isPrint(line: string): boolean {
  return line[0] === "P";
}

/** `site` is the stamp of the file. */
export function describePrint(s: Source, stamp: string): string {
  return ["P", s.base, stamp, s.printedAs + s.path, escaped(s.text)].join("\0");
}

export function stampOfPrint(line: string): string {
  return line.split("\0")[2];
}

export function printFrom(line: string): Source {
  const [, base, stamp, rest] = line.split("\0"), made = new Source(rest.slice(1), unescaped(line.slice(base.length + stamp.length + rest.length + 5)), base);
  made.printedAs = Number(rest[0]) & 255;
  made.isWatched = (made.printedAs & PrintedAs.Watched) !== 0;
  made.isAsWritten = made.isOnRecord = true;
  made.original = null;
  return made;
}

function escaped(text: string): string {
  return text.replaceAll("\\", "\\\\").replaceAll("\n", "\\n");
}

function unescaped(text: string): string {
  return text.split("\\\\").map(piece => piece.replaceAll("\\n", "\n")).join("\\");
}

function describeSource(s: Source): string {
  if (s.printedAs !== 0) return describePrint(s, stampOf(s.base));
  return s.head + "\0" + s.base + "\0" + s.site + "\0" + s.context + "\0" + s.text.replaceAll("\\", "\\\\").replaceAll("\n", "\\n");
}

export function sourceFrom(line: string): Source {
  const [head, base, site, context] = line.split("\0");
  const pieces = line.slice(head.length + base.length + site.length + context.length + 4).split("\\\\");
  const made = new Source("file://" + base, pieces.map(piece => piece.replaceAll("\\n", "\n")).join("\\"), base);
  made.head = Number(head) | 0;
  made.site = site;
  made.context = Number(context) & 0xffff;
  return made;
}

let spelling = new Uint8Array(0);

/** Like `join`, but zeros before a comma are left out. */
function joined(all: Int32Array): string {
  if (spelling.length < 12 * all.length) spelling = new Uint8Array(24 * all.length);
  let at = spelling.length;
  for (let i = all.length - 1; i >= 0; i--) {
    let rest = Math.abs(all[i]) >>> 0;
    for (; rest > 9; rest = (rest / 10) >>> 0) spelling[--at] = 48 + (rest % 10);
    if (all[i] !== 0 || i === all.length - 1) spelling[--at] = 48 + rest;
    if (all[i] < 0) spelling[--at] = 45;
    if (i > 0) spelling[--at] = 44;
  }
  return latin1(spelling.subarray(at));
}

/** The first line names it, and the fourth has the counts. It has just been summarized. */
export function describeCode(c: Compiled, shapes: ShapeNames, since: number, isForNextRun: boolean): string[] {
  const o = c.code.observed!;
  const counts = new Int32Array(o.counts.length);
  for (let i = 0; i < counts.length; i++) counts[i] = Math.min(o.counts[i] + Math.round(o.samples[i]), 2147483647);
  const whole = [Math.ceil(((o.whole || total) - since) / 1024), foresight.isOn ? 2 : o.whole === 0 ? 0 : 1].join();
  const comesSoon = (pc: int, candidate: Candidate): boolean => candidate.value instanceof Brief && 2 * counts[pc] >= counts[0];
  const settled = [...o.settled].filter(([pc, candidate]) => !(isForNextRun && candidate.isLate) || comesSoon(pc, candidate)).map(([pc, candidate]) => pc + " " + candidate.describe());
  return [c.code.serial + " " + c.fingerprint, o.classes.join() + ";" + joined(o.kinds), joined(o.callees), joined(counts) + "," + whole, o.given.join(), shapes.sites(c.code), settled.join(" ")];
}

/** Among those of properties */
export function nameOfText(source: Source): string {
  return "\x01" + digestOf(source);
}

export function isMadeUp(source: Source): boolean {
  return source.head >= 0 || source.site !== "";
}

const opened = new Map<string, i32>();

/** It can be written when no file can be made any more. */
export function wasOpened(path: string, fd: i32): void {
  opened.set(path, fd);
}

export function writeReport(path: string, text: string): void {
  const fd = opened.get(path);
  if (fd === undefined) return foresight.isWanted ? undefined : shadowing.isOn ? writeNewFile(path, text) : writeFileSync(path, text);
  const bytes = new TextEncoder().encode(text);
  ftruncateSync(fd, 0);
  for (let at = 1; at < bytes.length; ) at += writeSync(fd, bytes, at, bytes.length - at, at);
  writeSync(fd, bytes, 0, 1, 0);
}

/** The first byte of a report comes last. */
export function isComplete(path: string): boolean {
  const fd = openSync(path, 0), first = new Uint8Array(1);
  readSync(fd, first, 0, 1, 0);
  closeSync(fd);
  return first[0] !== 0;
}

export function writeParts(path: string, functions: string[], shapes: ShapeNames, fitting: string[], made: Source[], patterns: string[]): void {
  const general = [String(promises.broken), ...fickle].join("\0");
  nameable.clear();
  writeReport(path, [...functions, "", general, ...shapes.lines, MODULES_USED, ...modules.used(path), FITTING, ...fitting, MADE_UP, ...made.map(describeSource), ...patterns].join("\n"));
}

/** In instructions. */
export function workByFile(): Map<string, number> {
  const work = new Map<string, number>();
  for (const { source, observed: o, starts } of seen) work.set(source.base, starts.reduce<number>((sum, pc) => sum + o!.counts[pc] + o!.samples[pc], work.get(source.base) ?? 0));
  return work;
}

export function writeProfileTo(path: string): void {
  mendLoops();
  for (const c of compiled) c.code.reveal();
  for (const key of knownFickle) fickle.add(key);
  const shapes = new ShapeNames(false);
  for (const b of births) if (b.uses > 0 && b.pc >= 0 && opAt(b.code, b.pc) === Op.CopyArray) b.code.observed?.callees.fill(1, b.pc, b.pc + 1);
  const all = compiled.filter(c => c.code.observed?.isSeen === true && (!isMadeUp(c.code.source) || witness.names?.has(nameOfText(c.code.source)) !== false));
  for (const c of all) c.code.observed!.isWithheld = false;
  for (const c of all) c.code.observed!.summarize();
  const lines = all.flatMap(c => describeCode(c, shapes, 0, true));
  const fitting = shapes.fitting();
  for (const name of guests) fitting.push("G " + name);
  for (const file of loaded) if (fitsLine(file)) fitting.push("F " + file);
  for (const c of compiled) if (c.code.isInProfile && c.code.observed?.isSeen !== true) fitting.push("N " + c.code.serial + " " + c.fingerprint);
  for (const c of all) for (const [pc, s] of c.code.observed!.symbols) fitting.push("k " + c.code.serial + " " + pc + " " + (s?.tag ?? ""));
  for (const c of compiled) for (const [pc, info] of c.code.at.scopes) if (info.made > 0 && opAt(c.code, pc) === Op.PushScope) fitting.push(["o", info.made, pc, c.fingerprint].join(" "));
  writeParts(path, lines, shapes, fitting, [...printedSources.filter(canBeDescribed), ...[...new Set<Source>(all.map(c => c.code.source))].filter(isMadeUp)], patternsUsed(0));
}
