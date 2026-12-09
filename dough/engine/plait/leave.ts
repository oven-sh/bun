"use dough";
// How the interpreter goes on with what a plait cannot go on with.
import { EMPTY, fixed, guard, heldAsInt32, isSameWord, stackPlaceHere, takeThrown, weak } from "dough";
import { listening, MOST_HEARINGS } from "./ears.ts";
import * as E from "../index.ts";
import { Args, Closure, Code, doubt, frameBases, framePositions, frames, JSObject, Scope, setTop, stack, vm } from "../index.ts";
import type { JS } from "../index.ts";
import { K } from "./cases.ts";
import { arrayLike, fittedOf, hasManyDigits, isInt, orDone } from "./far.ts";
import { Fitting } from "./natives.ts";
import { asksForIterator, BITS_OF_PAGE, Jottings, Mixture, notesOf, Whence, Why } from "./notes.ts";
import { countSpots } from "./spots.ts";
import { sizeAt, wide } from "./terrain.ts";
import { canAfford } from "./worth.ts";

/** What becomes of the result of a function that stands in the place of a call. */
export const enum Outcome {
  Result,
  Made,
  None,
  /** It is what `Symbol.iterator` has given. */
  Iterator,
  /** It is what `next` has given to a pattern. */
  Step,
  /** It is what a trap of a proxy has returned. */
  Got,
  Has,
  Stored,
  StoredStrictly,
  /** It is what a generator yields or returns to a loop. */
  Resumed,
  /** It is what `next` has given to a loop that takes pairs. */
  Pair,
}

export const isKept = (outcome: Outcome): boolean => outcome !== Outcome.None && outcome < Outcome.Stored;

export function sprung(outcome: Outcome, result: JS, target: JS, name: JS, value: JS): JS {
  const [o, key] = [target as E.JSObject, E.toKey(name)];
  if (outcome === Outcome.Got) return E.allowedResult(o, key, result);
  if (outcome === Outcome.Has) return E.toBoolean(result) || E.mayBeHidden(o, key);
  if (E.toBoolean(result)) E.requireStorable(o, key, value);
  else if (outcome === Outcome.StoredStrictly) E.notSetByTrap(key);
  return undefined;
}

// An exit begins with these, and each frame with those. Then comes what goes where, and from where.
export const enum Exit {
  Count,
  Why,
  Frames,
  /** The first frame has no depth of its own yet. */
  IsShallow,
  Room,
  /** What is to blame, if that is not the instruction that it goes on with: one more than the number of the code, and the position. */
  Blamed,
  Size = 8,
}
export const enum Framed {
  Code,
  Pc,
  Base = 3,
  /** For the call that it is in the middle of. */
  Into,
  Outcome,
  After,
  Given,
  Size,
}
/** At the end: how many units follow, and what `Made` has for each object that is not there yet, with the places that get it. */
export const enum Kind {
  Object,
  Closure,
  Stepper,
  Walker,
  Scope,
  Pattern,
  Wrapper,
  List,
  Typed,
  Copy,
  Accessor,
  Arguments,
  Match,
  Sum,
  Generator,
  Driver,
}
/** The parts of these two. The scope follows the registers. */
export const enum Kept {
  Function,
  This,
  /** One more than where it has stopped, or one of those below. */
  State,
  Registers,
  Runs = -1,
  IsDone = -2,
}
const enum Made {
  Kind,
  What,
  Born,
  Parts,
  Count,
  Places,
  Size,
}
/** What follows the registers of a frame. */
export const enum Head {
  Callee,
  This,
  Target,
  Scope,
  /** Of the first frame: where its arguments are, if it needs them. */
  From,
  Count,
  Size,
}

export const enum Place {
  Code,
  Pc,
  // One more than the call around it, the constant that is the closure, and the one that is called if that has no frame.
  Around,
  Closure,
  Native,
  Size,
}
/** What is called is where `frameBases` says, and then the receiver. The number of arguments is added. */
export const ON_STACK = 0xffff0000;
/** So many places are left for that ahead of the arguments. */
export const NOTED = 2;

let made = 0;
export const newestSerial = (): int => made;

type Lent = JSObject | Scope | E.Shape;

/** A list that does not keep alive what is in it */
class Noted<T> {
  private all: Weak<T> = weak<T>(0);
  count: u32 = 0;

  /** Where it is */
  add(it: T): u32 {
    for (let i = 0; i < this.count; i++) if (this.all[i] === it) return i;
    if (this.count === this.all.length) {
      const more = weak<T>(2 * this.count + 4);
      for (let i = 0; i < this.count; i++) more[i] = this.all[i];
      this.all = more;
    }
    this.all[this.count] = it;
    return this.count++;
  }

  at(i: u32): T | null {
    return this.all[i] ?? null;
  }

  some(holds: (it: T) => boolean): boolean {
    for (let i = 0; i < this.count; i++) {
      const it = this.all[i];
      if (it != null && holds(it)) return true;
    }
    return false;
  }
}

/** Of the rounds of a loop */
export const SELDOM = 0.1;
/** To enter the loop counts for so many calls. */
export const ENTRY = 0.5;
export const OF_ENTRIES = 0x10000;

export class Plait {
  readonly serial: int = ++made;
  id: u16 = 0;
  bolt: u32 = 0;
  exits: Gc<Uint16Array> = new Uint16Array(0);
  private constants: Fixed<JS> = fixed<JS>(0, undefined);
  /** Those of them that are the program's, in their place. `sole` is the last. */
  private lent: Weak<Lent> = weak<Lent>(2);
  /** Of all that is in it. */
  readonly codes: Gc<Code[]> = [];
  /** By call: see `Place`. */
  readonly places: Gc<u32[]> = [];
  /** What it counts on. */
  readonly infos: Gc<E.ScopeInfo[]> = [];
  /** See `variableIn`. */
  readonly variables = new Set<int>();
  /** See `Shape.isCompact`. */
  readonly compact = new Noted<E.Shape>();
  /** See `Stem.missed`. */
  readonly stems = new Noted<E.Shape>();
  /** Their bytes stay where they are. */
  readonly blocks: Gc<E.Block[]> = [];
  /** Shapes that it takes objects to keep. */
  readonly trusted = new Noted<E.Shape>();
  /** See `relyOn`. */
  readonly starts = new Noted<JSObject>();
  /** It takes exports that are just values to stay. */
  hasSupplies = false;
  /** The marks of the families of packed lists that it has been made for */
  kin: i32 = 0;
  /** See `Takes`. */
  takes: int = 0;
  gate: u32 = 0;
  ownGate: u32 = 0;
  left = 0;
  /** At a loop. */
  entered = 0;
  /** In stitches. */
  size = 0;
  /** In milliseconds. */
  cost: number = 0;
  isVoid = false;
  /** It keeps alive what may not be needed any more. */
  isPerishable = false;
  isRich = false;
  /** See `Frame`. */
  isBold = false;
  /** Units of what it has in place, and of what it calls and would have in place if it were rich. */
  inPlace: int = 0;
  passedOver: int = 0;
  /** How much of that is for loops that may call seldom. Of each, the tallies of its rounds, negative, and then those of its calls. */
  forSplits: int = 0;
  readonly counters: Gc<int[]> = [];

  /** Of the rounds of loops that are tallied for nothing else */
  readonly mereRounds: Gc<int[]> = [];

  get roundsForSplits(): number {
    return this.mereRounds.reduce<number>((all, it) => all - tallies[it], 0);
  }

  /** All that it has left for later are calls, which have not been seldom. */
  get hasCalledOften(): boolean {
    let [rounds, isSeldom] = [0, false];
    for (const it of [...this.counters, -1]) {
      if (it < 0) isSeldom ||= rounds > 0;
      rounds = it < 0 ? (0 - tallies[0 - it]) * SELDOM : rounds + (it < OF_ENTRIES ? tallies[it] : tallies[it - OF_ENTRIES] * ENTRY);
    }
    return this.forSplits > 0 && this.forSplits === this.passedOver && this.hoped.length === 0 && !isSeldom && !E.isEager;
  }
  /** What it may come to have in place */
  readonly hoped: Gc<Code[]> = [];
  /** The registers whose objects it takes for constants. */
  readonly held: Gc<int[]> = [];
  /** How far below 0 its tally gets until it leaves a loop, in 64s. */
  overdue: u16 = 0;
  /** How often its tally has run out, and when it has last. */
  looks: int = 0;
  lookedAt: number = 0;
  hasEars = false;
  /** How often they have said that it is to be made anew */
  heard: int = 0;
  /** It is going to be left time and again, through no fault of its own. */
  isOutdated = false;
  /** It is right, but slower than it could be. */
  isMisjudged = false;
  hasTally = false;
  /** See spots.ts. */
  readonly spots: Gc<i32[]> = [];
  calledAt: int = 0;
  countsCalls = false;
  hasLoops = false;
  hasLearned = false;
  /** In ms. Negative once its successor has been counted. */
  startledFor: number = 0;
  /** How often it has been left to look at surprises, by `Mixture`, code and position */
  readonly surprisedAt = new Map<number, int>();
  /** While it is being made, that is reason to begin anew. */
  isStale = false;
  constructor(
    readonly code: Code,
    readonly realm: E.Realm,
    /** Where the loop goes round at which it is entered, or -1. */
    readonly loop: i32,
    sole: Closure | null,
    /** `loop` is where it goes on after a stop. */
    readonly isResumed: boolean,
  ) {
    this.lent[1] = sole;
  }

  /** The only closure that it is for. */
  get sole(): Closure | null {
    return this.lent[this.lent.length - 1] as Closure | null;
  }

  constant(i: int): JS {
    return this.lent[i] ?? this.constants[i];
  }

  /** Lists that have been made for it. Those with objects last as long as the first of these. */
  private readonly own: Gc<Set<JS>> = new Set<JS>();
  private ownBy: E.WeakTable = new E.WeakTable();

  owns(list: E.JSArray): void {
    const first = list.elems.find(it => it instanceof JSObject);
    if (!(first instanceof JSObject)) return void this.own.add(list);
    try {
      this.ownBy.set(first, E.newPair(list, this.ownBy.get(first)));
    } catch {}
  }

  /** What has been sewn in */
  keep(all: Fixed<JS>): void {
    const lent = weak<Lent>((Math.max(all.length, 1) + 1) >>> 0);
    guard<Lent>(lent, Math.max(this.id, 1));
    for (let i = 0; i < all.length; i++) {
      const it = all[i];
      if (this.own.has(it) || !(it instanceof JSObject || it instanceof Scope || (it instanceof E.Shape && it.leaveToProto()))) continue;
      lent[i] = it;
      all[i] = undefined;
    }
    lent[lent.length - 1] = this.sole;
    this.own.clear();
    this.lent = lent;
    this.constants = all;
  }

  /** It will not run again, whoever still has it. */
  giveBack(): void {
    this.constants = fixed<JS>(0, undefined);
    this.ownBy = new E.WeakTable();
    this.lent = weak<Lent>(2);
  }

  knows(shape: E.Shape): boolean {
    for (let i = 0; i < this.constants.length; i++) if (isSameWord(this.constant(i), shape)) return true;
    return false;
  }
}

/** `info`: which of `infos`. */
export const variableIn = (info: int, i: int): int => info * (1 << 24) + i;

export const plaits: (Plait | null)[] = [null];

export function plaitBy(id: u16): Plait {
  return plaits[id]!;
}

/** By plait: after how many more of the calls that it might do without it turns its callers away. */
export const tallies = new Int32Array(65536);

const SURPRISES: i32 = 16384;
/** Milliseconds from one to the next, below which they are worth it to be ready for them everywhere */
const CLOSELY = 30e-6;
/** After how many more a plait is left, in the order of `Mixture`. */
export const surprises = new Int32Array([SURPRISES, SURPRISES, SURPRISES]);

class Watch {
  lookedAt: number = 0;
  /** From where they are counted down. It takes time to look. */
  span: i32 = SURPRISES;
  /** For how long they have come thick */
  thick: i32 = 0;
  /** By how many milliseconds they have been worth more than the time that has passed */
  lost: number = 0;
  /** Which elements of a short list have been surprises */
  pattern: i32 = 0;
}

const [overMet, overMade] = [new Watch(), new Watch()];

/** What has just been made is looked at soon. */
export function hear(f: Closure, self: JS, first: JS): void {
  "use noinline";
  const post = listening.at!, { ear, plait: it } = post, before = ear.units;
  listening.at = null;
  const missed = ear.hear(f, self, first), isOver = it.isVoid || it.code.notes!.hearings >= MOST_HEARINGS;
  post.due = isOver ? 0x7fffffff : ear.nextPause();
  if (isOver) return;
  if (ear.paysFor(it.size, it.isRich) && (E.isEager || canAfford(1))) tallies[it.id] = ++it.heard > 8 || it.loop >= 0 ? -0x40000000 : -1;
  else if (!it.isRich) [tallies[it.id], it.passedOver] = [tallies[it.id] - missed, Math.max(it.passedOver + 2 * (ear.units - before), 0)];
  if (!post.isInLoop || tallies[it.id] + it.overdue * 64 >= 0) return;
  E.noteOverdue(it);
  if (it.isVoid) doubt[0] = stackPlaceHere();
}

export function watchClosely(): void {
  for (const [watch, from, to] of [[overMet, 0, 2], [overMade, 2, 3]] as [Watch, int, int][]) {
    if (watch.span <= SURPRISES) continue;
    [watch.span, watch.lookedAt] = [SURPRISES, performance.now()];
    surprises.fill(SURPRISES, from, to);
  }
}

/** If it is not what the exit says: `Why`, and above that one more than the number of the code. */
export const reason = { it: 0 as i32, pc: 0 as i32, exactly: Why.Shape as Why };

let thrown: JS | Empty = EMPTY;

function noteThrower(depth: u16): void {
  const it = (E.rescue.thrower = E.nativeInCopy(framePositions[depth], depth, null));
  E.rescue.further = it === null ? null : E.nativeInCopy(framePositions[depth], depth, it);
}

/** Where the list begins of what goes where. */
export function clearFor(it: Plait, at: u32, base: u32, place: u64, depth: u16): u32 {
  const exits = it.exits;
  if (exits[at + Exit.Why] === Why.Thrown) thrown = takeThrown();
  if (thrown !== EMPTY && exits[at + Exit.Frames] > 0) noteThrower(depth);
  if (place >= doubt[0]) doubt[0] = place + 8n;
  for (let i = base + exits[at + Exit.Room] - 1; i >= base; i--) stack[i] = undefined;
  return at + Exit.Size + Framed.Size * exits[at + Exit.Frames];
}

const wideIn = (exits: Uint16Array, at: int): u32 => exits[at] + exits[at + 1] * 65536;

function isInOrder(kinds: Uint8Array): boolean {
  for (let apart = 1; apart <= 16; apart++) {
    let differ = 0;
    for (let i = apart; i < 64; i++) differ += kinds[i] ^ kinds[i - apart];
    if (differ * 10 <= 64 - apart) return true;
  }
  return false;
}

const around = new Uint8Array(64);

/** How many of the elements from about there on are surprises. `around` tells which. */
function countAround(list: E.JSArray, at: int, whence: Whence | null, areMade: boolean): int {
  const from = Math.max(Math.min(at, list.elems.length - 64), 0);
  let all = 0;
  for (let i = 0; i < 64 && i < list.elems.length; i++) {
    const v = whence === null ? list.elems[from + i] : whence.within(list.elems[from + i]);
    around[i] = (areMade ? typeof v === "number" && !hasManyDigits(v) : isInt(v)) ? 1 : 0;
    all += around[i];
  }
  return all;
}

/** It only matters if they follow each other closely, for some time. */
function noteSurprises(it: Plait, why: Why, number: int, pc: u32, base: u32): void {
  const code = it.codes[number];
  const [which, now] = [surprises[0] < 0 ? Mixture.Integers : surprises[1] < 0 ? Mixture.Fractions : Mixture.Results, performance.now()];
  const isStuck = it.isMisjudged && (!it.hasTally || tallies[it.id] < 0), isFound = countSpots(now);
  const [areMade, op, terrain] = [which === Mixture.Results, E.opAt(code, pc), notesOf(code).terrain], watch = areMade ? overMade : overMet;
  const [took, count] = [now - watch.lookedAt, areMade ? watch.span - surprises[2] : 2 * watch.span - surprises[0] - surprises[1]];
  const isCall = (it: E.Op): boolean => it === E.Op.Call || it === E.Op.CallMethod;
  let passes = why === Why.Kind && (isCall(op) || op === E.Op.Return || (pc > 0 && isCall(E.opAt(code, terrain.before(pc)))));
  if (why === Why.Kind) terrain.eachOperand(pc, k => void (passes ||= code.ops[pc + k] < code.parameters));
  // Beside a call it takes little to be ready, and a wrong guess spoils the one about where it leads.
  let worth = count * CLOSELY * (passes ? 3 : 1);
  watch.lookedAt = now;
  const operand = (k: int): JS => (code.ops[pc + k] < code.registers ? stack[base + code.ops[pc + k]] : undefined);
  const whence = notesOf(code).whence.get(pc) ?? null;
  const list = whence !== null ? whence.list[0] : op === E.Op.GetElem ? operand(2) : op === E.Op.SetElem ? operand(1) : op === E.Op.CallMethod && why === Why.Bounds ? operand(3) : undefined;
  const at = whence !== null ? 32 : op === E.Op.GetElem ? operand(3) : op === E.Op.SetElem ? operand(2) : 0x7fffffff;
  const isLong = list instanceof E.JSArray && list.elems.length >= 2048;
  let misses: number = 1, enough = 8, isMingled = false, whole: number = 0.5, isThick = which === Mixture.Fractions ? took <= worth : took * 4 < count * CLOSELY;
  if (list instanceof E.JSArray && list.elems.length >= 64 && heldAsInt32(at)) {
    const so = countAround(list, whence !== null ? (whence.looks++ * 977) % list.elems.length : at - (areMade ? 64 : 32), whence, areMade);
    whole = so / 64;
    if (so > 0 || whence === null) {
      isMingled = so > (areMade ? 5 : 10) && !isInOrder(around);
      // How many wrong guesses of the processor one means
      [misses, enough] = [isMingled && !areMade ? Math.min(64 / so - 1, 1) : 0, 5];
      if (which !== Mixture.Fractions) isThick = areMade ? took < 3 * worth && (so > 21 || isMingled) : took <= worth && so > 5;
      if (isLong && !passes) worth *= 3;
    }
  }
  if (list instanceof E.JSArray && list.elems.length >= 2 && list.elems.length < 64) whole = countAround(list, 0, whence, areMade) / list.elems.length;
  if (list instanceof E.JSArray && list.elems.length >= 4 && list.elems.length < 64 && which !== Mixture.Fractions) {
    const share = (whole * list.elems.length - Number(!areMade || op === E.Op.SetElem)) / (list.elems.length - 1);
    let pattern: i32 = pc | 0;
    for (let i = 0; i < list.elems.length; i++) pattern = (Math.imul(pattern, 31) + around[i]) | 0;
    if (share < 1 / 6 || (!areMade && pattern === watch.pattern)) misses = 0;
    isThick &&= share > (areMade ? 1 / 3 : 1 / 12);
    watch.pattern = pattern;
  }
  // It learns short lists by heart: then they go by faster.
  const costs = misses > 0 && took > (count * CLOSELY * misses) / 5;
  // It may have had to wait for the processor.
  const isLongAgo = took > 64;
  watch.thick = isThick ? Math.min(watch.thick + 1, 4) : isLongAgo ? 0 : Math.max(watch.thick - 1, 0);
  watch.lost = Math.min(Math.max(watch.lost + (costs ? worth : 0) - (isLongAgo ? took : Math.min(took, 2 * worth)), 0), 8);
  watch.span = E.isEager ? 64 : watch.lost > 1 || watch.thick > 0 || isFound ? SURPRISES : Math.min(watch.span * 2, SURPRISES * 64);
  surprises.fill(watch.span, areMade ? 2 : 0, areMade ? 3 : 2);
  const matters = watch.thick === 4 || (which !== Mixture.Fractions && costs && watch.lost >= enough);
  if (it.code.notes === null) return;
  if (it.isMisjudged && (isStuck || !it.hasTally)) return (it.isOutdated = true), E.noteLeaving(it, why, code);
  if (why === Why.Early || it.isMisjudged || (it.spots.length > 0 && !it.hasLoops && list === undefined)) return;
  const key = (number * 0x1000000 + pc) * 8 + which;
  if (misses > 0) it.surprisedAt.set(key, (it.surprisedAt.get(key) ?? 0) + 1);
  if (!matters && !E.isEager) return;
  [watch.thick, watch.lost] = [Math.min(watch.thick, 2), Math.min(watch.lost, enough - 1)];
  let place = pc;
  if (why === Why.Kind) terrain.eachOperand(pc, k => void (place = heldAsInt32(operand(k)) ? (pc + k) >>> 0 : place));
  const seemWhole = which === Mixture.Integers && (E.isEager ? (it.serial & 1) === 0 : watch.thick === 4 && !isMingled && (whole > 0.6 || list === undefined)) && notesOf(code).mixtureAt(place) === 0;
  const isBoth = which === Mixture.Fractions && isMingled && isLong;
  notesOf(code).noteMixture(seemWhole ? place : pc, seemWhole ? Mixture.Whole : isBoth ? Mixture.Integers : which, it);
  for (const [other, times] of it.surprisedAt) {
    if (other !== key && other % 8 === which && which !== Mixture.Fractions && times > 1) notesOf(it.codes[Math.trunc(other / 0x8000000)]).noteMixture(((other % 0x8000000) >> 3) >>> 0, which, it);
  }
  E.noteMisjudged(it);
  if (!it.hasTally) (it.isOutdated = true), E.noteLeaving(it, why, code);
}

const isHelper = (code: E.Code): boolean => notesOf(code).isOfHelper || asksForIterator(code);

function isAboutPacking(it: Plait, why: Why, notes: Jottings, pc: u32, base: u32): boolean {
  if (why !== Why.Early) return notes.meetsKin(pc, why, base, it);
  const unit = 0x10000 << BITS_OF_PAGE;
  if (Math.trunc(pc / unit) === K.AsDoubles && notes.packs.has(pc % unit)) return notes.wantsValues.add(pc % unit), (it.isOutdated = true);
  return it.serial < E.kin.packedIn ? (it.isOutdated = true) : it.kin !== 0 && E.takeStrays();
}

function learn(it: Plait, at: u32, base: u32): void {
  "use gate";
  const exits = it.exits;
  const told = reason.it;
  const [said, last] = [told === 0 ? exits[at + Exit.Why] : told & 0xffff, at + Exit.Size + Framed.Size * (exits[at + Exit.Frames] - 1)];
  const why = said === Why.Shape ? reason.exactly : said;
  [reason.it, reason.exactly] = [0, Why.Shape];
  // What is fetched with its neighbour
  const [blamed, pc] = told === 0 ? [exits[at + Exit.Blamed], wideIn(exits, at + Exit.Blamed + 1)] : [told >>> 16, reason.pc >>> 0], goesOn = wideIn(exits, last + Framed.Pc);
  const isStore = E.opAt(it.codes[exits[last]], goesOn) === E.Op.SetProp, mayBeAhead = why === Why.Unboxed || (why === Why.Kind && isStore);
  const here = mayBeAhead && blamed === exits[last] + 1 ? (pc & ((0x10000 << BITS_OF_PAGE) - 1)) >>> 0 : goesOn;
  E.tellLeaving(it, why, it.codes[exits[last]], here);
  if ((surprises[0] | surprises[1] | surprises[2]) < 0) return noteSurprises(it, why, exits[last], here, base + exits[last + Framed.Base]);
  if (why === Why.Doubt && tallies[it.id] + it.overdue * 64 < 0) E.noteOverdue(it);
  if (why <= Why.Doubt || it.code.notes === null || notesOf(it.codes[exits[last]]).awaitsItems(wideIn(exits, last + Framed.Pc), base + exits[last + Framed.Base])) return;
  if (here !== goesOn && (isStore || E.opAt(it.codes[exits[last]], here) === E.Op.GetElem)) return notesOf(it.codes[exits[last]]).blame(goesOn, Why.Round), E.noteLeaving(it, why, it.codes[exits[last]]);
  if (E.kin.hasPacked && isAboutPacking(it, why, notesOf(it.codes[why === Why.Early ? blamed - 1 : exits[last]]), why === Why.Early ? pc : here, base + exits[last + Framed.Base])) {
    it.left--;
    return E.noteLeaving(it, why, it.codes[exits[last]]);
  }
  if (why === Why.Early) notesOf(it.codes[blamed - 1]).blameEarly(pc);
  else notesOf(it.codes[exits[last]]).look(here, why, base + exits[last + Framed.Base], it);
  it.code.notes!.isTimid ||= it.isBold && (why === Why.Kind || why === Why.Shape || why === Why.Callee) && isHelper(it.codes[exits[last]]);
  if (exits[at + Exit.Frames] > 1) it.code.notes!.noteLeftIn(it.codes[exits[last]].notes!, wideIn(exits, last + Framed.Pc));
  E.noteLeaving(it, why, it.codes[exits[last]]);
}

function generatorFrom(shape: E.Shape, parts: u32, isDriven: boolean): JS {
  const [fn, state] = [stack[parts] as Closure, stack[parts + Kept.State] as int];
  const [code, co] = [fn.code, new E.Resumable(fn, stack[parts + Kept.This], fn.code.registers)];
  const [isBegun, from] = [state > 0 && E.opAt(code, state - 1) === E.Op.Yield, parts + Kept.Registers];
  const scope = state > 0 ? (stack[from + code.registers] as Scope) : fn.scope;
  if (isBegun) co.suspend(E.Suspension.Yield, from, (state + 2) >>> 0, scope, code.ops[state], code.registers);
  else if (state > 0) co.suspend(E.Suspension.InitialYield, from, state >>> 0, scope, code.registers & 0xffff, code.registers);
  const made = new E.GeneratorObject(shape, state === Kept.IsDone ? null : co);
  if (!isDriven) return made;
  const it = new E.NativeIter(made);
  it.done = state < 0;
  return it;
}

/** The generator has stopped with that. Returns where the loop goes on. */
function afterStep(code: Code, pc: u32, own: u32, result: JS, second: JS): u32 {
  const [op, ops] = [E.opAt(code, pc), code.ops];
  if (op === E.Op.IterClose) return pc + sizeAt(code, pc);
  if (result === E.TDZ) return wide(ops, pc + (op === E.Op.IterNext ? 3 : 4));
  stack[own + ops[pc + 1]] = result;
  if (op === E.Op.IterNext) return wide(ops, pc + 5);
  stack[own + ops[pc + 1] + 1] = second;
  return pc + sizeAt(code, pc);
}

function makeUpFor(it: Plait, at: u32, base: u32): void {
  const exits = it.exits;
  const begin = at + Exit.Size + Framed.Size * exits[at + Exit.Frames] + 2 * exits[at + Exit.Count] + 1;
  for (let i = begin; i < begin + exits[begin - 1]; i += Made.Size + exits[i + Made.Places]) {
    const [what, parts, count] = [it.constant(exits[i + Made.What]), base + exits[i + Made.Parts], exits[i + Made.Count]];
    let made: JS;
    if (exits[i] === Kind.Stepper) {
      const [at, by] = [(stack[parts + count - 1] as int) >>> 0, stack[parts + 1]];
      made = by instanceof E.Shape ? new E.NameEnumerator(stack[parts] as JSObject, by.summary ?? new E.Summary(by), at) : E.recordAt(stack[parts], exits[i + Made.Born], at, by);
    } else if (exits[i] === Kind.Walker) made = E.newWalker(stack[parts], exits[i + Made.Born] as E.Gives);
    else if (exits[i] === Kind.Closure) {
      const f = (made = E.newClosure(what as Code, stack[parts] as Scope));
      if (count > 1) f.name = stack[parts + 1] as string;
    } else if (exits[i] === Kind.Accessor) made = new E.Accessor(stack[parts], stack[parts + 1]);
    else if (exits[i] === Kind.Wrapper) made = E.toObject(stack[parts]);
    else if (exits[i] === Kind.Pattern) made = E.newRegExp(what as E.Pattern);
    else if (exits[i] === Kind.List) made = E.newArray(new Args(parts, count).toArray().map<JS | Empty>(v => (v === E.TDZ ? EMPTY : v)));
    else if (exits[i] === Kind.Copy) made = arrayLike(what as E.ArrayLiteral, exits[i + Made.Born]);
    else if (exits[i] === Kind.Arguments) made = E.argumentsFor(stack[parts], stack[parts + 1], new Args(parts + 2, count - 2));
    else if (exits[i] === Kind.Typed) {
      const all = (made = E.newTypedArray(exits[i + Made.Born] as E.Elem, what as E.Shape, count));
      for (let k = 0; k < count; k++) all.put(k, stack[parts + k], false);
    } else if (exits[i] === Kind.Match) {
      const [from, to] = [(stack[parts + 2] as int) >>> 0, (stack[parts + 3] as int) >>> 0];
      made = E.matchAgain(stack[parts + 1] as E.Pattern, stack[parts] as string, from, to);
    } else if (exits[i] === Kind.Sum) {
      const [x, y, how] = [stack[parts] as number, stack[parts + 1] as number, exits[i + Made.Born]];
      made = how === 0 ? x + y : how === 1 ? x - y : how === 2 ? x * y : how === 3 ? Math.imul(x, y) : x << y;
    } else if (exits[i] >= Kind.Generator) made = generatorFrom(what as E.Shape, parts, exits[i] === Kind.Driver);
    else if (exits[i] === Kind.Scope) {
      const s = new Scope(stack[parts] as Scope, what as E.ScopeInfo, count - 1);
      for (let k = 1; k < count; k++) s.vars[k - 1] = stack[parts + k];
      made = s;
    } else if (exits[i + Made.Born] >= E.Born.Fits) made = fittedOf(new Fitting(what as E.Shape, exits[i + Made.Born]), exits[i + Made.Born], parts, null);
    else {
      const o = new E.PlainObject(what as E.Shape, Math.max(count, 4));
      for (let k = 0; k < count; k++) o.slots[k] = stack[parts + k];
      o.born = exits[i + Made.Born];
      o.takeBadge();
      made = o;
    }
    for (let k = 0; k < exits[i + Made.Places]; k++) stack[base + exits[i + Made.Size + k]] = made;
  }
}

function fetchSaved(co: E.Resumable, base: u32): void {
  for (let i = 0; i < co.fn.code.registers; i++) if (stack[base + i] === E.HANDED_OVER) stack[base + i] = co.registers[i];
}

/** For the one that has entered a plait at a loop. */
export const rest = { pc: 0 as u32, scope: null as Scope | null };

export function leave(it: Plait, at: u32, base: u32, from: u16): JS {
  const exits = it.exits;
  const [count, depth] = [exits[at + Exit.Frames], from + exits[at + Exit.IsShallow]];
  let pending = thrown;
  thrown = EMPTY;
  if (count === 0 && pending !== EMPTY) throw E.caughtIn(pending, it.realm, null, from, E.IN_COPY, false);
  setTop(base + exits[at + Exit.Room]);
  makeUpFor(it, at, base);
  if (it.isResumed) fetchSaved(stack[base + it.code.registers + Head.Target] as E.Resumable, base);
  learn(it, at, base);
  for (let k = 0, f = at + Exit.Size; k < count; k++, f += Framed.Size) {
    const i = (depth + k) & 0xffff;
    frameBases[i] = base + exits[f + Framed.Base];
    frames[i] = stack[frameBases[i] + it.codes[exits[f]].registers + Head.Callee] as Closure;
    framePositions[i] = wideIn(exits, f + Framed.Pc);
  }
  let [result, paired]: [JS, JS] = [undefined, undefined];
  for (let k = count - 1; k >= 0; k--) {
    const f = at + Exit.Size + Framed.Size * k;
    const [code, own] = [it.codes[exits[f]], base + exits[f + Framed.Base]];
    const head = own + code.registers;
    const [fn, self, target, scope] = [stack[head] as Closure, stack[head + Head.This], stack[head + Head.Target], stack[head + Head.Scope] as Scope];
    let pc = wideIn(exits, f + Framed.Pc);
    if (pending !== EMPTY) {
      setTop(head + Head.Size);
      const handler = E.handlerFor(code, pc);
      pending = E.caughtAt(pending, fn, (depth + k) & 0xffff, pc, handler >= 0 && code.handlers[handler + 3] >= E.IGNORED);
      E.rescue.thrower = E.rescue.further = null;
      if (handler < 0 || E.ending.isOn) continue;
      E.flight.hasLanded = true;
      stack[own + (code.handlers[handler + 3] & 0xffff)] = pending;
      pending = EMPTY;
      pc = code.handlers[handler + 2];
    } else if (k < count - 1 && exits[f + Framed.Outcome] >= Outcome.Resumed) pc = afterStep(code, pc, own, result, paired);
    else if (k < count - 1) {
      const isOver = exits[f + Framed.Outcome] === Outcome.Step && result === E.TDZ;
      if (isOver) stack[own + code.ops[pc + 2]] = null;
      if (isKept(exits[f + Framed.Outcome])) stack[own + exits[f + Framed.Into]] = isOver ? undefined : result;
      pc += exits[f + Framed.After];
    }
    setTop(own);
    vm.depth = (depth + k - 1) & 0xffff;
    if (k === 0 && it.loop >= 0) {
      [rest.pc, rest.scope] = [pc, scope];
      return E.HANDED_OVER;
    }
    try {
      const [at, given] = [stack[head + Head.From], exits[f + Framed.Given]];
      const args = new Args(at === undefined ? own - given : (at as int) >>> 0, ((stack[head + Head.Count] ?? given) as int) >>> 0);
      if (k > 0 && exits[f - Framed.Size + Framed.Outcome] >= Outcome.Resumed) {
        const isScript = exits[f - Framed.Size + Framed.Outcome] === Outcome.Pair;
        result = orDone(isScript ? E.valueOfResult(E.expectResult(E.takeOver(fn, self, args, undefined, scope, pc))) : (target as E.NativeIter).stepFrom(args, scope, pc));
        const [around, site] = [it.codes[exits[f - Framed.Size]], wideIn(exits, f - Framed.Size + Framed.Pc)];
        if (result === E.TDZ || E.opAt(around, site) !== E.Op.IterNextPair) continue;
        if (isScript) (stack[base + exits[f - Framed.Size + Framed.Base] + around.ops[site + 2]] as E.Iter).done = false;
        vm.depth = (depth + k - 1) & 0xffff;
        const pair = E.unpack(result, around.ops[site + 3]);
        [result, paired] = [orDone(pair.first), pair.second];
        continue;
      }
      const [first, second, third] = [args.at(0), args.at(1), args.at(2)];
      result = E.takeOver(fn, self, args, target as JSObject | undefined, scope, pc);
      if (k > 0 && exits[f - Framed.Size + Framed.Outcome] >= Outcome.Got) result = sprung(exits[f - Framed.Size + Framed.Outcome], result, first, second, third);
      if (k > 0 && exits[f - Framed.Size + Framed.Outcome] === Outcome.Made) result = E.outcome(fn, result, self instanceof JSObject ? self : fn);
      if (k > 0 && exits[f - Framed.Size + Framed.Outcome] === Outcome.Iterator) result = E.iterGiven(result, true);
      if (k > 0 && exits[f - Framed.Size + Framed.Outcome] === Outcome.Step) result = orDone(E.valueOfResult(E.expectResult(result)));
    } catch (e) {
      pending = e;
    }
  }
  setTop(base);
  if (pending !== EMPTY) throw pending;
  return result;
}
