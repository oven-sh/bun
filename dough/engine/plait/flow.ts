"use dough";
// The order in which instructions are followed.
import { EMPTY, heldAsInt32 } from "dough";
import * as E from "../index.ts";
import { Args, Closure, Op, opAt, Scope } from "../index.ts";
import type { JS } from "../index.ts";
import { Carried, Figure, Held, Variety } from "./carried.ts";
import { Exotics } from "./exotics.ts";
import { K, Type } from "./cases.ts";
import { Takes } from "./cases.ts";
import { howToTake } from "./notes.ts";
import { views } from "./chance.ts";
import { fieldOf, noteWritten, renumber } from "./fields.ts";
import { ALL_OF_HEAP, At, fits, g, Heap, N, Rep, Unfit } from "./graph.ts";
import { ENTRY, OF_ENTRIES, Plait, SELDOM, tallies } from "./leave.ts";
import { isLong, kindOf, NOT_LONG, notesOf, Seen, Why } from "./notes.ts";
import { MOST, WIDEST } from "./numbers.ts";
import { Case, How } from "./places.ts";
import { Frame } from "./frame.ts";
import { Fact, union } from "./state.ts";
import { hasStayed } from "./tables.ts";
import { Course, cuts, Leg, Round, sizeAt, Wanted, wide } from "./terrain.ts";

const MOST_HELD = 24;

/** What has been found out about a value that goes round a loop. */
const enum Hint {
  Rep = 7,
  AnyType = 8,
  AnyShape = 16,
  AnyKind = 32,
  AnyLow = 64,
  Higher = 128,
  AnyHigh = 256,
  NotLong = 512,
  NotUint = 1024,
  WasSmall = 2048,
  AnySign = 4096,
  /** Of the state of a generator: it changes, and what it is once it is anything. */
  Moves = 8192,
  GetsInt = 16384,
  GetsReal = 32768,
  /** What would change it has not been come by. `Moves` overrules it. */
  Stays = 65536,
  WasReal = 131072,
  /** An object that is replaced in each round is not made, and its parts go round. If it is there already, one round comes first. `IsMade` overrules both. */
  InParts = 262144,
  IsLedUpTo = 524288,
  IsMade = 1048576,
}

/** So many times one more than the number of a part, added to the register */
const PART = 0x1000;

/** What woven arithmetic has met */
const NUMBERS = 1;

/** What a register seems to get in a loop */
const enum Gets {
  Fractions = 1,
  Anything = 2,
  /** What has nothing to do with what it has had */
  Leaps = 4,
  More = 8,
  IsTested = 16,
  /** A sum of integers that is none */
  Much = 32,
  /** Nothing is known of it when it comes back. */
  IsUnseen = 64,
  /** Than true or false */
  Else = 128,
}

/** What a loop is made for, one after the other. */
function waysAt(code: E.Code, pc: u32): int {
  const op = code.pending === null ? opAt(code, pc) : Op.Mov;
  return op === Op.GetProp || op === Op.SetProp ? code.caches[code.ops[pc + (op === Op.GetProp ? 3 : 2)]].links.length : 0;
}

function caseOf(group: E.Shape[], isStaged: boolean): Case {
  const it = new Case(group[0], isStaged ? How.Method : How.Own, 0, undefined);
  it.isStaged = isStaged;
  it.shapes.push(...group.slice(1));
  return it;
}

class Offer {
  constructor(
    readonly key: number,
    readonly carried: Gc<Carried[]>,
    readonly size: int,
    readonly isBusy: boolean,
  ) {}
}

const enum Half {
  None,
  Outer,
  Inner,
}

/** Of the rounds, with the ways as likely as each other */
const [MAY_BE_SELDOM, SEEMS_SELDOM] = [0.6, 0.2];
const ENOUGH_ROUNDS = 1000;

class Loop {
  readonly reads: Gc<Carried[]> = [];
  readonly carried: Gc<Carried[]> = [];
  readonly registers: Gc<int[]> = [];
  /** Those that are taken to stay what they are, each followed by that */
  readonly steady: Gc<i32[]> = [];
  /** Elements that it has written so far: the array, and what `countedFrom` has said */
  readonly stored: Gc<i32[]> = [];
  /** What these have ahead of it. */
  readonly entries: Gc<i32[]> = [];
  /** Those that come back as something else than a short integer */
  readonly needLong = new Set<int>();
  /** By register: what goes round in parts, and what has come back that could. 0 if something cannot. */
  readonly apart = new Map<int, i32>();
  readonly back = new Map<int, i32>();
  /** What is changed in it, and could go round in parts as well */
  readonly altered = new Map<int, i32>();
  /** The parts of what could have, ahead of it */
  readonly ahead = new Map<int, Gc<i32[]>>();
  readonly shapes: Gc<(Gc<E.Shape[]> | null)[]> = [];
  readonly epochs: Gc<Int32Array>;
  readonly scope: i32;
  changes = 0;
  /** The parts of the heap of which it takes something for granted that was found out ahead of it */
  borrowed = 0;
  readonly began: i32 = g.count;
  hasInner = false;
  isDeaf = false;
  isOwed = false;
  readonly context: int;
  /** By position: the blocks with which the legs begin that call */
  readonly far = new Map<int, i32>();
  /** Of the two in which it has been split */
  half = Half.None;
  /** What may be taken for tables */
  readonly tables = new Set<i32>();
  constructor(
    readonly leg: Leg,
    readonly head: i32,
    readonly assumed: int,
    readonly frame: Frame,
    readonly key: number,
    readonly around: Loop | null,
    epochs: Int32Array,
    readonly firstWay: i32,
  ) {
    this.epochs = epochs.slice();
    this.scope = frame.scope;
    this.context = frame.context;
  }
}

const MOST_VARIED = 200;
const MOST_SUMMED = 24;
const MOST_CARRIED = 4;
/** Nodes of a round, for each */
const MOST_FOR_CARRIED = 60;
/** Added to `Fact.Element`: it has been read. */
const NOTED = 100;
/** What may follow the loop at which a plait is entered. */
const SHORT_REST = 160;
const MOST_WRITTEN_OUT = 8;
const LONGEST_ROUND = 72;
const LONGEST_OVER_LIST = 200;
const MOST_STEPS = 4;

/** The case that gives the same or gives up, or 0 */
function strictly(op: int): int {
  if (op === K.AddWrap || op === K.SubWrap) return op === K.AddWrap ? K.Add : K.Sub;
  if (op === K.Mul || op === K.MulWrap) return K.MulAnySign;
  return op === K.Add || op === K.Sub || op === K.MulAnySign || op === K.And || op === K.Shl || op === K.AsInt ? op : 0;
}

const LONGEST_OVER_TABLE = 320;
const NODES_WRITTEN_OUT = 400;
const NODES_OVER_TABLE = 600;
const NEWLY = 0x10000;

const ELEMENTS = (1 << Heap.Elements) | (1 << Heap.OwnElements) | (1 << Heap.Bytes);

/** What a short function that has run changes, by itself and by the methods that it gets */
function storesOf(code: E.Code, depth: int): int {
  if (code.pending !== null || code.ops.length > MOST_VARIED || code.kind !== E.Kind.Normal) return 0;
  let all = 0;
  for (let pc = 0; pc < code.ops.length; pc += sizeAt(code, pc)) {
    const op = opAt(code, pc), method = op === Op.GetProp && depth > 1 ? code.caches[code.ops[pc + 3]].value : undefined;
    if (method instanceof Closure) all |= storesOf(method.code, depth - 1);
    else if (op === Op.SetProp && code.caches[code.ops[pc + 2]].isUsed) all |= 1 << fieldOf(code.caches[code.ops[pc + 2]].key);
    else if (op === Op.SetElem) all |= ELEMENTS | (code.lessons?.hasGoneBeyond(pc >>> 0) === true ? 1 << Heap.Lengths : 0);
  }
  return all;
}

const mayBeTable = (n: i32): boolean => !(g.sample[n] instanceof E.JSArray) || hasStayed(g.sample[n] as E.JSArray, true);

/** A register that has it all through that loop, or -1 */
function keeperOf(o: i32, loop: Loop): int {
  const { values, course } = loop.frame;
  for (let r = 0; r < values.length; r++) if (values[r] === o && !course.terrain.changesIn(loop.leg.round!, r)) return r;
  return -1;
}

const FEW_ROWS = 4;

const [FEW_WAYS, MANY_WAYS] = [17, 255];

export abstract class Flow extends Exotics {
  private readonly hints = new Map<number, int>();
  /** The shapes that it may come back with. */
  private readonly others = new Map<number, Gc<E.Shape[]>>();
  private readonly varieties = new Map<number, Variety>();
  private readonly carried = new Map<number, Gc<Carried[]>>();
  /** By loop: the register for whose sake the first round goes ahead of it, or -1 if that is of no use. */
  private readonly peeled = new Map<number, int>();
  private attempts = 0;
  private isVaried = false;
  /** Of the fractions that go round loops, with their hints. */
  private readonly mayTurnLong = new Map<i32, number>();
  /** Where the loop ends at which it is entered. */
  private until = 0;
  private innermost: Loop | null = null;
  leg: Leg = new Leg(0, null);
  /** Of the current frame: those that are open. */
  loops: Gc<Loop[]> = [];

  override letGo(): void {
    super.letGo();
    this.others.clear();
    this.carried.clear();
    this.offers.length = 0;
    this.innermost = this.gapIn = null;
    this.loops.length = 0;
  }

  abstract forgetPatterns(): void;
  abstract takeApartStepper(register: int): void;

  /** False if it has taken too much for granted, and is to be done again. */
  build(it: Plait, fn: Closure, self: JS, given: Args, scope: Scope, isFirst: boolean): boolean {
    if (isFirst) this.hints.clear();
    if (isFirst) this.others.clear();
    if (isFirst) this.varieties.clear();
    if (isFirst) this.lengthy.clear();
    if (isFirst) this.peeled.clear();
    this.attempts = isFirst ? 0 : this.attempts + 1;
    [this.innermost, this.isVaried, this.isTried, this.fallen, this.taken] = [null, false, false, -1, 0];
    this.mayTurnLong.clear();
    this.readAt.clear();
    this.keysRead.clear();
    views.clear();
    [this.keepsRows, this.hasRows] = [false, -1];
    this.rests.clear();
    this.lately.length = this.touched.length = 0;
    this.crossed.length = 2;
    this.forgetPatterns();
    if (isFirst) this.forgetContexts();
    this.begin(it);
    this.forgetObjects(isFirst);
    this.inPlace = it.passedOver = this.unforeseen(0);
    it.forSplits = it.counters.length = it.mereRounds.length = 0;
    this.owes = false;
    this.loops = [];
    const [code, notes] = [fn.code, notesOf(fn.code)];
    if (isFirst && notes.edition < 0) noteWritten(code, notes.terrain);
    if (isFirst) renumber();
    const course = it.loop < 0 ? notes.course : new Course(notes.terrain, it.loop);
    if (!course.isRegular) throw new Unfit("odd loops");
    this.until = it.isResumed ? code.ops.length : notes.terrain.rounds.find(round => round.test === it.loop)?.to ?? code.ops.length;
    const arrives = (spool: int, sample: JS | Empty): i32 => {
      const n = g.make(N.Given, Rep.Value, Type.Value);
      g.unit[8 * n + 1] = spool;
      g.append(0, n);
      return this.seen(n, sample);
    };
    const [receiver, callee] = [arrives(0, self), arrives(1, fn)];
    const four = [2, 3, 4, 5].map(k => arrives(k, it.loop >= 0 ? (k === 3 ? scope : EMPTY) : k - 2 < given.length ? given.at(k - 2) : EMPTY));
    const asksForTarget = notes.terrain.asksForTarget;
    const known = it.sole !== null ? this.constant(fn) : callee;
    const target = it.isResumed ? four[2] : !asksForTarget ? this.nothing : it.loop >= 0 ? four[0] : g.make(K.Target, Rep.Value, Type.Value, 0, callee);
    const frame = (this.frame = new Frame(code, course, this.numberOf(code), known, receiver, target, [], null, 0, 0, false));
    frame.values.fill(this.nothing);
    this.at(Math.max(it.loop, 0) >>> 0);
    it.takes = code.needsArguments && it.loop < 0 && !it.isResumed ? howToTake(code, given.length) : Takes.Laid;
    if ((asksForTarget && it.loop < 0) || it.takes === Takes.Few) this.add(K.Handed, Rep.None);
    const enter = this.add(K.Enter, Rep.None, callee);
    if (it.sole !== null) g.unit[8 * enter + 5] = this.sew(fn);
    if (asksForTarget && it.loop < 0) g.append(0, target);
    if (code.needsArguments && it.isResumed) frame.from = frame.count = this.constant(0);
    else if (it.takes === Takes.Few) {
      frame.count = this.seen(this.range(this.add(K.CountHanded, Rep.Int), 0, 4), given.length);
      frame.given.push(...four);
    } else if (it.takes >= 0) {
      frame.given.push(...four.slice(0, it.takes));
      for (let r = 4; r < it.takes; r++) {
        frame.given.push(this.seen(this.add(K.Take, Rep.Value), given.at(r)));
        g.unit[8 * frame.given[r] + 5] = r;
      }
    } else if (code.needsArguments) {
      frame.from = this.add(K.From, Rep.Int);
      frame.count = this.seen(this.range(this.add(K.Count, Rep.Int), 0, 0x1000000), it.loop < 0 ? given.length : EMPTY);
    }
    if (it.sole === null) g.exit[this.add(K.AsClosure, Rep.None, 0, callee)] = -1;
    if (it.sole === null) g.type[callee] = Type.Closure;
    if (it.sole === null) this.add(K.Note, Rep.None, callee);
    if (it.loop >= 0 && code.isResumable) g.exit[this.add(K.AsResumable, Rep.None, 0, (frame.co = four[2]))] = -1;
    if (frame.co !== 0) g.type[frame.co] = Type.Resumable;
    if (it.isResumed) this.takeSaved(given, four[3]);
    for (let r = 0; r < (it.isResumed ? 0 : it.loop < 0 ? code.parameters : code.registers); r++) {
      if (!notes.terrain.isLive(this.pc, r)) continue;
      if (it.takes !== Takes.Laid) frame.values[r] = frame.given.at(r) ?? this.nothing;
      else if (it.loop < 0 && r < 4) frame.values[r] = four[r];
      else g.unit[8 * (frame.values[r] = this.seen(this.add(K.Take, Rep.Value), r < given.length ? given.at(r) : EMPTY)) + 5] = r;
    }
    const taken = frame.values.slice();
    frame.first = frame.scope = it.loop < 0 ? this.scopeOf(known, code) : scope === fn.scope && it.sole !== null && !this.makesScopes() ? this.constant(scope) : four[1];
    if (it.loop >= 0 && !it.isResumed && notes.mayRunOnce && !this.has(Why.Callee)) this.takeForGood(taken);
    if (it.loop >= 0 && !code.isResumable) for (const r of notes.terrain.iterators) this.takeApartStepper(r);
    if (it.loop < 0 && !it.isResumed) this.expectNew(receiver);
    this.offers.length = 0;
    this.run();
    this.isWrong ||= this.offers.some(it => it.isBusy || (this.it.isRich && 3 * it.size >= g.count));
    if (this.isWrong) for (const it of this.offers) this.carried.set(it.key, it.carried);
    else this.noteLessons();
    return !this.isWrong && !it.isStale;
  }

  /** Whether there has been something */
  givesUpCarrying(): boolean {
    const keys = [...this.carried].filter(([, all]) => all.length > 0).map(([key]) => key);
    for (const key of keys) this.carried.set(key, []);
    return keys.length > 0;
  }

  /** What could be carried round if all were done again */
  private readonly offers: Offer[] = [];

  /** In what runs once, a register that no loop around writes stays what it is. */
  private takeForGood(taken: Int32Array): void {
    const [it, terrain] = [this.it, this.frame.course.terrain];
    const around = terrain.rounds.filter(round => round.from <= it.loop && it.loop <= round.to);
    it.held.length = 0;
    for (let r = 0; r < it.code.registers && it.held.length < MOST_HELD; r++) {
      const v = g.op[taken[r]] === K.Take ? g.constantIn(taken[r]) : undefined;
      if (!(heldAsInt32(v) || v instanceof E.JSObject) || terrain.iterators.includes(r) || around.some(round => terrain.changesIn(round, r))) continue;
      this.demand(K.IsThis, Why.Callee, taken[r], this.sew(v));
      this.put(r, this.constant(v));
      if (v instanceof E.JSObject) it.held.push(r);
    }
  }

  private takeSaved(given: Args, sent: i32): void {
    const [f, code, terrain] = [this.frame, this.frame.code, this.frame.course.terrain];
    const stop = terrain.before(this.pc);
    const into = opAt(code, stop) === Op.InitialYield ? code.registers : code.ops[stop + 1];
    for (let r = 0; r < code.registers; r++) {
      if (!terrain.isLive(this.pc, r)) continue;
      if (r === into || r === into + 1) f.values[r] = r === into ? this.seen(sent, given.at(r)) : this.constant(E.Mode.Next);
      else if (opAt(code, stop) === Op.Wait && r === code.ops[stop + 3] + 1) f.saved.set(r, (f.values[r] = f.co));
      else {
        const n = this.seen(this.add(K.TakeSaved, Rep.Value, 0, f.co), given.at(r));
        [g.unit[8 * n + 5], g.unit[8 * n + 7], g.heap[n]] = [r, Math.min(code.registers, 255), Heap.Nothing + 2];
        f.saved.set(r, (f.values[r] = n));
      }
    }
  }

  /** Each of the loops in which it has begun, from the innermost on. */
  private runLater(): void {
    const f = this.frame;
    const size = (test: i32): int => f.course.terrain.rounds.reduce<int>((all, it) => (it.test === test ? it.to - it.from : all), 0);
    for (let left = 12; f.later.size > 0; left--) {
      if (left === 0) throw new Unfit("odd loops");
      const test = [...f.later.keys()].sort((a, b) => size(a) - size(b))[0];
      f.course = new Course(f.course.terrain, test, f.course.halts);
      if (!f.course.isRegular) throw new Unfit("odd loops");
      f.arriving = new Int32Array(f.course.legs.length);
      f.arriving[f.course.first.order] = f.later.get(test)!;
      f.later.delete(test);
      f.context = this.contextFor(f.context, test >>> 0, 3);
      this.goThrough(0, f.course.legs.length - 1, false);
    }
  }

  private makesScopes(): boolean {
    return this.frame.course.terrain.starts.some(pc => opAt(this.frame.code, pc) >= Op.PushScope && opAt(this.frame.code, pc) <= Op.RestoreScope);
  }

  run(): void {
    const [f, outerLeg, outerLoops] = [this.frame, this.leg, this.loops];
    if (f.caller !== null) f.caller.leg = outerLeg;
    this.loops = [];
    if (f.course.first.order === 0 && this.block === g.blocks - 1) [this.fallen, this.block] = [this.block, -1];
    else f.arriving[f.course.first.order] = this.go(f.values, 0);
    this.goThrough(0, f.course.legs.length - 1, false, true, true);
    this.runLater();
    [this.leg, this.loops] = [outerLeg, outerLoops];
    this.block = -1;
  }

  /** `isThere`: the first has been arrived at. */
  private goThrough(first: int, last: int, isThere: boolean, goesRound = true, isOnce = false, late: Set<int> | null = null): void {
    const [f, loops, open, outerLast, wasOnce] = [this.frame, this.loops, this.loops.length, this.lastLeg, this.isOnce];
    for (let order = first; order <= last; order++) {
      const leg = f.course.legs[order];
      while (loops.length > open && loops[loops.length - 1].leg.last < order) this.close(loops.pop()!);
      this.at(leg.pc >>> 0);
      const [ways, fallen] = [f.arriving[order], this.fallen];
      [f.arriving[order], this.fallen] = [0, -1];
      if (fallen >= 0) this.goOnIn(fallen, f.values, leg.pc);
      if (late?.has(leg.pc) === true && order !== first && loops.length === open + 1) {
        f.arriving[order] = fallen >= 0 ? this.go(f.values, 0) : ways;
        continue;
      }
      if (fallen < 0 && !(isThere && order === first) && !this.arrive(ways, f.values, leg.pc)) continue;
      this.leg = leg;
      if (!(isThere && order === first)) f.begun.set(leg.pc, this.block);
      const variety = leg.round === null || (isThere && order === first) ? undefined : this.varieties.get(this.keyFor(leg, 0)) ?? this.variedAsBefore(leg);
      if (variety !== undefined) {
        this.onceForEach(leg, variety);
        order = leg.last;
        continue;
      }
      if (leg.round !== null && !(isThere && order === first) && this.endsSoon(leg, MOST_WRITTEN_OUT + 2)) {
        this.writeOut(leg);
        order = leg.last;
        continue;
      }
      if (leg.round !== null && !(isThere && order === first) && ((this.peeled.get(this.keyFor(leg, 0)) ?? -1) >= 0 || this.isLedUpTo(leg))) {
        this.peel(leg, this.peeled.get(this.keyFor(leg, 0)) ?? -1);
        order = leg.last;
        continue;
      }
      const seldom = leg.round !== null && (goesRound || order !== first) && this.it.isRich && !(late !== null && order === first) ? f.notes.seldom.get(leg.pc) : null;
      if (seldom != null) {
        this.split(leg, seldom);
        order = leg.last;
        continue;
      }
      if (leg.round !== null && (goesRound || order !== first)) this.open(leg, late !== null && order === first ? Half.Inner : Half.None);
      [this.lastLeg, this.isOnce] = [loops.length > open ? loops[loops.length - 1].leg.last : last, isOnce];
      for (let pc: u32 = leg.pc >>> 0; ; ) {
        this.at(pc);
        pc = this.instruction();
        if (this.block < 0) break;
        if (f.course.terrain.isLabel[pc] === 0) continue;
        this.jump(pc, true);
        break;
      }
    }
    while (loops.length > open) this.close(loops.pop()!);
    [this.lastLeg, this.isOnce] = [outerLast, wasOnce];
  }

  /** Of those that are being gone through, or of the loop, and whether that is the only time */
  private lastLeg = 0;
  private isOnce = false;
  /** The block that goes on with the next leg, or -1 */
  private fallen: i32 = -1;

  /** Its test has just come out in favour of another round, and leaves fewer than that. */
  private endsSoon(leg: Leg, rounds: int): boolean {
    const [round, at, steps] = [leg.round!, this.gapIn === this.frame ? this.gapAt : -1, leg.round!.test === leg.pc ? this.stepsLeft(leg.pc) : -1];
    this.gapAt = -1;
    if (steps >= 0) this.gap = steps + 1;
    const { notes } = this.frame, isOverList = notes.overLists.has(leg.pc) || notes.overLists.has(round.test + sizeAt(this.frame.code, round.test));
    const longest = this.isOverTable(leg) ? LONGEST_OVER_TABLE : isOverList ? LONGEST_OVER_LIST : LONGEST_ROUND;
    return (steps >= 0 || (at >= round.test && at < round.to)) && this.gap < rounds && round.to - round.from <= longest && !notes.goRound.has(leg.pc);
  }

  private isOverTable(leg: Leg): boolean {
    return this.it.isRich && this.frame.notes.overTables.has(leg.pc);
  }

  /** Of a loop over a list that is not made, or -1 */
  abstract stepsLeft(test: int): int;

  private writeOut(leg: Leg): void {
    const [f, context] = [this.frame, this.frame.context];
    const end = this.gap > 1 && f.course.terrain.forksIn(leg.round!) ? this.beginRounds() : null;
    let isLong = false;
    for (let left = this.gap; ; left = this.gap) {
      const [began, first, loops] = [g.count, this.block, f.opened];
      f.context = this.contextFor(context, leg.pc, 0xffff - left);
      this.goThrough(leg.order, leg.last, true, false);
      f.context = context;
      end?.(first);
      const ways = f.arriving[leg.order];
      f.arriving[leg.order] = 0;
      this.at(leg.pc >>> 0);
      if (!this.arrive(ways, f.values, leg.pc)) return;
      const goesOn = this.endsSoon(leg, left);
      isLong = (g.count - began) * (goesOn ? this.gap : 1) > (this.isOverTable(leg) ? NODES_OVER_TABLE : NODES_WRITTEN_OUT);
      isLong ||= goesOn && f.opened > loops;
      if (!goesOn || isLong) break;
    }
    const step = leg.pc + sizeAt(f.code, leg.pc), isStep = opAt(f.code, step) === Op.IterNext || opAt(f.code, step) === Op.IterNextPair;
    if (isLong || !isStep || this.placeOfState(f.values[f.code.ops[step + 2]]) === 0) f.notes.goRound.add(leg.pc);
    this.goThrough(leg.order, leg.last, true);
  }

  private isLedUpTo(leg: Leg): boolean {
    const f = this.frame;
    return f.notes.leadsUp && f.values.some((n, r) => (this.hintFor(leg, r) & (Hint.IsLedUpTo | Hint.IsMade)) === Hint.IsLedUpTo && !this.isOnlyIn(n, r, leg.pc, f.values));
  }

  /** `noted`: see `peeled`. */
  private peel(leg: Leg, noted: int): void {
    const [f, context, register] = [this.frame, this.frame.context, Math.max(noted, 0) & (NEWLY - 1)], nothing = f.values[register];
    for (let r = 0; noted >= NEWLY && r < f.values.length; r++) {
      this.hints.delete(this.keyFor(leg, r));
      f.notes.bounds.set(leg.pc * 0x10000 + r, this.hintFor(leg, r) & ~(Hint.AnyLow - 1));
    }
    if (noted >= 0) this.peeled.set(this.keyFor(leg, 0), register);
    f.context = this.contextFor(context, leg.pc, 0xff00);
    this.goThrough(leg.order, leg.last, true, false);
    f.context = context;
    const ways = f.arriving[leg.order];
    f.arriving[leg.order] = 0;
    this.at(leg.pc >>> 0);
    if (!this.arrive(ways, f.values, leg.pc)) return;
    const now = f.values[register];
    const isStill = now === nothing || (g.op[now] === N.Phi && g.block[now] === this.block && g.given[this.block].includes(nothing));
    if (noted >= 0 && isStill) this.peeled.set(this.keyFor(leg, 0), -1), (this.isWrong = true);
    this.goThrough(leg.order, leg.last, true);
  }

  /** `late`: what is left to the outer one, with all that follows */
  private split(leg: Leg, late: Set<int>): void {
    const [f, context] = [this.frame, this.frame.context], outer = this.contextFor(context, leg.pc, 0xfe00);
    const hints = [...f.values].map<int>((_, r) => this.hints.get(this.keyFor(leg, r)) ?? -1);
    f.context = outer;
    for (const [r, it] of hints.entries()) if (it >= 0 && !this.hints.has(this.keyFor(leg, r))) this.hints.set(this.keyFor(leg, r), it);
    this.open(leg, Half.Outer);
    const loop = this.loops.pop()!;
    f.context = context;
    this.goThrough(leg.order, leg.last, true, true, false, late);
    f.context = outer;
    this.loops.push(loop);
    this.goThrough(leg.order + 1, leg.last, false);
    this.close(this.loops.pop()!);
    f.context = context;
  }

  noteFar(): void {
    let [f, leg] = [this.frame, this.leg];
    for (let loop = this.innermost; loop !== null; loop = loop.around) {
      for (; f !== loop.frame; f = f.caller!) leg = f.caller!.leg!;
      const [legs, at] = [f.course.legs, leg.order];
      for (let k = loop.leg.order + 1; k < at; k++) if (legs[k].round !== null && legs[k].last >= at) [leg, k] = [legs[k], at];
      if (!loop.far.has(leg.pc)) loop.far.set(leg.pc, f.begun.get(leg.pc) ?? loop.head);
      leg = loop.leg;
    }
  }

  /** The share of the rounds that get there */
  private shareOf(block: i32, head: i32): number {
    let share: number = 1;
    for (let b = block; b > head; b = g.above[b]) {
      if (g.isAside[b]) return 0;
      if (g.from[b].length === 1) share /= new Set<i32>(g.ways[g.from[b][0]].filter(it => it < 0 || !g.isAside[it])).size;
    }
    return share;
  }

  private guessedShare(loop: Loop): number {
    return loop.far.has(loop.leg.pc) ? 1 : [...loop.far.values()].reduce<number>((all, b) => all + this.shareOf(b, loop.head), 0);
  }

  private mayBeSplit(loop: Loop): boolean {
    const { code, notes, keptAt } = loop.frame;
    return loop.far.size > 0 && loop.half === Half.None && !code.isResumable && keptAt === 0 && !notes.seldom.has(loop.leg.pc) && this.guessedShare(loop) <= MAY_BE_SELDOM;
  }

  hasSplit = false;

  private lookForSeldomCalls(loop: Loop): void {
    const { notes } = loop.frame, counter = (pc: int): int => 0xf000 + ((notes.serial * 97 + pc) & 0xfff);
    if (loop.half === Half.Inner && loop.far.size > 0) {
      const late = notes.seldom.get(loop.leg.pc);
      if (loop.far.has(loop.leg.pc)) notes.seldom.set(loop.leg.pc, null);
      else for (const pc of loop.far.keys()) late?.add(pc);
      return void (this.isWrong = this.hasSplit = true);
    }
    if ((this.isWrong && !this.hasSplit) || !this.mayBeSplit(loop)) return;
    const [first, entry] = [this.it.counters.length, loop.leg.pc + 1];
    for (const [pc, b] of loop.far.set(loop.leg.pc, loop.head).set(entry, g.from[loop.head][0])) {
      if (this.it.isRich) break;
      const n = g.make(K.Tally, Rep.None, Type.Raw);
      [g.unit[8 * n + 5], tallies[counter(pc)]] = [counter(pc), 0];
      g.insert(b, n);
      if (b === loop.head && !loop.isOwed) this.it.mereRounds.push(counter(pc));
      if (b === loop.head) this.it.counters.splice(first, 0, 0 - counter(pc));
      else this.it.counters.push(counter(pc) + (pc === entry ? OF_ENTRIES : 0));
    }
    loop.far.delete(loop.leg.pc);
    loop.far.delete(entry);
    if (!this.it.isRich) return;
    const [rounds, calls] = [0 - tallies[counter(loop.leg.pc)], [...loop.far.keys()].reduce<number>((all, pc) => all - tallies[counter(pc)], 0 - tallies[counter(entry)] * ENTRY)];
    const isSeldom = rounds >= ENOUGH_ROUNDS ? calls <= SELDOM * rounds : this.guessedShare(loop) <= (E.isEager ? MAY_BE_SELDOM : SEEMS_SELDOM);
    notes.seldom.set(loop.leg.pc, isSeldom ? new Set<int>(loop.far.keys()) : null);
    if (isSeldom) this.isWrong = this.hasSplit = true;
  }

  /** It is nothing at first, and then a number. */
  private turnsNumber(loop: Loop, k: int, now: i32): boolean {
    const [entry, round] = [loop.entries[k], loop.leg.round!];
    if (!g.isConstant(entry) || g.rep[entry] !== Rep.Value || g.constantIn(entry) != null || this.peeled.has(loop.key) || loop.hasInner || this.attempts > 3) return false;
    const likely = this.likely(now, 0) || this.kinds(now);
    return (likely & Seen.Number) !== 0 && (likely & ~(Seen.Number | Seen.Nullish)) === 0 && round.to - round.from <= 2 * LONGEST_ROUND && loop.registers[k] < loop.frame.code.registers;
  }

  private onceForEach(leg: Leg, it: Variety): void {
    const [f, context, cases] = [this.frame, this.frame.context, it.groups.map<Case>((group, k) => caseOf(group, k < it.staged))];
    const one = (which: Case): void => {
      f.context = this.contextFor(context, leg.pc, cases.indexOf(which));
      this.goThrough(leg.order, leg.last, true);
    };
    this.isVaried = true;
    this.eachCase(it.register < 0 ? f.self : f.values[it.register], null, cases.slice(), one, () => {});
    this.isVaried = false;
    f.context = context;
    this.block = -1;
  }

  noteVariety(o: i32, cases: Case[]): void {
    if (this.isVaried || cases.length > 4 || g.isConstant(o) || this.frame.notes.has(this.pc, Why.Early)) return;
    let found: Loop | null = null;
    for (let loop = this.innermost; loop !== null && g.block[o] < loop.head; loop = loop.around) {
      const isNamed = o === loop.frame.self || keeperOf(o, loop) >= 0;
      if (isNamed && loop.half !== Half.Outer && loop.leg.round!.to - loop.leg.round!.from <= MOST_VARIED && loop.frame.notes.timesAt(loop.leg.pc) === 0) found = loop;
    }
    if (found === null) return;
    const [code, groups] = [this.frame.code, cases.map<Gc<E.Shape[]>>(it => it.shapes.slice())];
    const it = new Variety(o === found.frame.self ? -1 : keeperOf(o, found), groups, cases.filter(each => each.isStaged).length, code, this.pc, waysAt(code, this.pc));
    this.varieties.set(found.key, it);
    found.frame.notes.varieties.set(found.leg.pc, it);
    this.isWrong ||= this.it.isRich || this.isBusy(found);
  }

  private variedAsBefore(leg: Leg): Variety | undefined {
    const [f, it] = [this.frame, this.frame.notes.varieties.get(leg.pc)];
    if (it === undefined || this.isVaried || f.notes.timesAt(leg.pc) !== 0 || waysAt(it.code, it.pc) !== it.ways) return undefined;
    const o = it.register < 0 ? f.self : f.values[it.register], [known, seen] = [this.shapesOf(o), g.sample[o]];
    const isAmong = (shape: E.Shape): boolean => it.groups.some(group => group.includes(shape));
    if (g.rep[o] !== Rep.Value || g.isConstant(o) || this.stageHere(o) !== 0 || (known !== null && (known.length < 2 || !known.every(isAmong)))) return undefined;
    return (seen === EMPTY ? (this.kinds(o) & Seen.Object) !== 0 : seen instanceof E.JSObject && isAmong(seen.shape)) ? it : undefined;
  }

  private isBusy(loop: Loop): boolean {
    const [notes, test] = [loop.frame.notes, loop.leg.round!.test];
    return E.isEager || test === notes.cause || notes.begun.has(test);
  }

  // ── loops ──

  private keyFor(leg: Leg, register: int): number {
    return (this.frame.context * 0x10000 + leg.order) * 0x10000 + register;
  }

  private open(leg: Leg, half: Half): void {
    const [f, round] = [this.frame, leg.round!];
    const [apart, could] = [[] as int[], new Map<int, Gc<i32[]>>()];
    for (const pc of round.stores) {
      const r = f.code.ops[pc + 1], isElement = half !== Half.Outer && opAt(f.code, pc) === Op.SetElem;
      if (isElement && !f.course.terrain.changesIn(round, r)) this.fillsAhead(f.values[r], pc >>> 0);
    }
    for (let r = 0; this.unborn > 0 && r < f.code.registers; r++) {
      if (g.op[f.values[r]] !== N.Unborn) continue;
      const told = this.hintFor(leg, r) & (Hint.InParts | Hint.IsMade);
      if (told >= Hint.IsMade || !f.course.terrain.matters(leg.pc, r) || !this.isOnlyIn(f.values[r], r, leg.pc, f.values)) continue;
      if (!f.course.terrain.changesIn(round, r) && (told === 0 || this.loopOf(f.values[r]) !== this.loop)) continue;
      if (told !== 0) apart.push(r);
      else could.set(r, [f.values[r], ...this.partsOf(f.values[r])]);
    }
    for (let r = 0; this.unborn > 0 && r < f.values.length; r++) {
      if (this.isTableToBe(f.values[r]) && f.course.terrain.isGoneThrough(round, r, LONGEST_OVER_LIST)) continue;
      const isOnlyRead = this.isCopyToBe(f.values[r]) && (f.code.source.isTwin || f.course.terrain.isOnlyRead(round, r));
      if (f.course.terrain.matters(leg.pc, r)) for (const it of apart.includes(r) ? this.partsOf(f.values[r]) : [f.values[r]]) this.bearList(it, isOnlyRead);
    }
    for (const it of f.given) if (!apart.some(r => f.values[r] === it)) this.bearList(it, !f.code.needsArguments);
    const ahead = this.exit();
    let gets: Uint8Array | null = null;
    const [entries, steady] = [[] as i32[], [] as i32[]];
    const [phis, given, registers, shapes] = [[] as i32[], [] as i32[], [] as int[], [] as (Gc<E.Shape[]> | null)[]];
    const changed: int[] = [];
    for (let r = 0; r < f.values.length; r++) {
      if (apart.includes(r)) changed.push(...this.partsOf(f.values[r]).map<int>((_, k) => r + (k + 1) * PART));
      else if (f.course.terrain.changesIn(round, r) && f.course.terrain.matters(leg.pc, r)) changed.push(r);
    }
    for (const r of changed) {
      const [isSpare, told, now] = [r < PART && f.course.terrain.isSpare(r), this.hintFor(leg, r), this.valueAt(r)];
      const isPutOff = r === f.course.terrain.putOff && now === this.nothing;
      const stays = (told & Hint.Moves) === 0 && (isSpare || isPutOff || (told & Hint.Stays) !== 0);
      if (stays) steady.push(r | 0, now);
      if (stays || (!isSpare && r < PART && r > f.code.registers && now === this.nothing)) continue;
      const isDead = isSpare && now === this.dead;
      const was = !isDead ? now : this.constant((told & Hint.GetsReal) !== 0 ? 0.5 : (told & Hint.GetsInt) !== 0 ? 0 : undefined);
      if (!this.hints.has(this.keyFor(leg, r))) this.hints.set(this.keyFor(leg, r), this.hintFor(leg, r) | (r < f.code.registers ? this.firstHint(leg, r, (gets ??= this.writtenIn(round))[r]) : r >= PART ? Hint.AnyLow | Hint.AnyHigh : 0));
      const hint = this.hints.get(this.keyFor(leg, r))!;
      const wanted: Rep = (hint & Hint.Rep) === Rep.Int && g.rep[was] === Rep.Long ? Rep.Long : hint & Hint.Rep || g.rep[was];
      const canBe = wanted === Rep.Long ? this.mayBeLong(leg, r, was) : wanted !== Rep.Uint || this.mayBeUint(leg, was);
      const isOther = g.rep[was] !== Rep.Value && (g.rep[was] === Rep.Bool) !== (wanted === Rep.Bool), rep = isOther ? Rep.Value : canBe ? wanted : Rep.Real;
      const isChecked = g.rep[was] === Rep.Value || g.rep[was] === Rep.Real ? rep !== Rep.Value && rep !== g.rep[was] : g.rep[was] === Rep.Uint && rep === Rep.Int;
      const n = isChecked ? this.takenAs(was, rep) : this.converted(was, rep);
      const isVague = rep === Rep.Value && ((hint & Hint.AnyType) !== 0 || g.isConstant(n));
      const its = (hint & Hint.AnyShape) !== 0 || rep !== Rep.Value ? null : union(this.shapesOf(n), this.others.get(this.keyFor(leg, r)) ?? []);
      const type = !isVague ? this.typeHere(n) : its !== null && fits(this.typeHere(n), Type.Loose) ? Type.Loose : Type.Value;
      const phi = this.seen(g.make(N.Phi, rep, type), g.sample[n] == null ? EMPTY : g.sample[n]);
      if ((hint & Hint.AnyKind) === 0 && !isVague && rep !== Rep.Real && rep !== Rep.Long) g.can[phi] = this.kinds(n);
      const [counts, countsDown] = [this.boundOf(n) < 2147483647, this.lowest(n) > g.low[n] || this.isAbove(n)];
      if (rep === Rep.Int && (hint & Hint.AnyLow) === 0 && (countsDown ? this.lowest(n) >= 0 : counts)) g.low[phi] = countsDown ? 0 : this.lowest(n);
      if (rep === Rep.Int && (hint & Hint.AnyHigh) === 0 && (counts || countsDown)) {
        g.high[phi] = (hint & Hint.Higher) !== 0 ? 2147483646 : Math.max(this.highest(n), counts ? this.boundOf(n) : 0);
      }
      const by = f.notes.divisors.get(leg.pc * 0x10000 + r) ?? 0;
      if (rep === Rep.Int && by > 0 && this.startsBelow(n, by)) [g.low[phi], g.high[phi]] = [0, by - 1];
      if (rep === Rep.Bool) [g.low[phi], g.high[phi]] = [0, 1];
      if (rep === Rep.Long) g.high[phi] = (hint & Hint.AnyHigh) !== 0 ? WIDEST : Math.max(this.bitsIn(n), 33);
      if (rep === Rep.Long && (hint & Hint.AnySign) === 0 && g.rep[was] !== Rep.Value && !this.isSigned(g.rep[was] === Rep.Real ? n : was)) this.unsigned.add(phi);
      if (rep === Rep.Real && (g.rep[was] === Rep.Real ? (hint & Hint.NotLong) === 0 : this.mayBeLong(leg, r, was))) this.mayTurnLong.set(phi, this.keyFor(leg, r));
      entries.push(was);
      shapes.push(fits(type, Type.Loose) ? its : null);
      phis.push(phi);
      given.push(rep === Rep.Value ? this.escaped(n) : n);
      registers.push(r);
    }
    if (!this.carried.has(this.keyFor(leg, 0)) && half !== Half.Outer) this.carryAsBefore(leg);
    const carried = this.carried.get(this.keyFor(leg, 0))?.filter(it => this.canBeFound(it) && (it.counter < 0 || this.canCount(it, given.at(registers.indexOf(it.counter) >>> 0) ?? 0))) ?? [];
    for (const it of carried) {
      const n = this.readEarly(it, it.counter < 0 ? 0 : given[registers.indexOf(it.counter)]);
      if (it.counter >= 0) it.slot = phis[registers.indexOf(it.counter)];
      given.push(n);
      phis.push(this.seen(g.make(N.Phi, it.rep, g.type[n]), g.sample[n]));
      if (it.rep === Rep.Long) g.high[phis[phis.length - 1]] = it.bits;
    }
    const before = this.block;
    this.add(N.Goto, Rep.None);
    g.ways[before].push(-1);
    const head = g.newBlock(before, -1);
    [g.loop[head], g.outer[head], g.exitAhead[head]] = [head, this.loop, ahead];
    this.link(before, 0, head);
    for (const phi of phis) g.block[phi] = head;
    [g.phis[head], g.given[head]] = [phis.slice(), given.slice()];
    this.loop = head;
    this.enter(head);
    const assumed = half === Half.Outer ? ALL_OF_HEAP : (f.notes.changes.get(this.changesAt(leg, half)) ?? this.likelyChanges(leg, half));
    this.changeThese(assumed);
    for (const [k, r] of registers.entries()) {
      if (r < PART) this.put(r, phis[k]);
      if (shapes[k] !== null) this.hasShapes(phis[k], shapes[k]!, phis[k]);
    }
    const likes = apart.map<i32>(r => f.values[r]);
    for (const r of apart) this.put(r, this.oneFor(f.values[r], this.partsOf(f.values[r]).map<i32>((it, k) => phis.at(registers.indexOf(r + (k + 1) * PART) >>> 0) ?? it)));
    for (const [k, it] of carried.entries()) {
      if (it.staysPut) this.remember(it.holder, it.slot | 0, it.fact - Fact.Element, this.heapOf(it), phis[registers.length + k]);
      else this.note(it.fact, it.holder, it.slot, this.epochs[this.heapOf(it)], phis[registers.length + k]);
    }
    if (this.innermost !== null) this.innermost.hasInner = true;
    const loop = (this.innermost = new Loop(leg, head, assumed, f, this.keyFor(leg, 0), this.innermost, this.epochs, this.ways.size));
    loop.half = half;
    for (const [k, r] of apart.entries()) loop.apart.set(r, likes[k]);
    for (const [r, parts] of could) loop.ahead.set(r, parts);
    loop.registers.push(...registers);
    loop.steady.push(...steady);
    loop.entries.push(...entries);
    loop.shapes.push(...shapes);
    loop.carried.push(...carried);
    f.opened++;
    this.loops.push(loop);
  }

  /** Of a register, or of a part of what it has */
  private valueAt(r: int): i32 {
    return r < PART ? this.frame.values[r] : this.partsOf(this.frame.values[r % PART])[Math.trunc(r / PART) - 1];
  }

  /** Whether what goes round in parts can. */
  private comesBackInParts(loop: Loop): boolean {
    let can = true;
    for (const [r, like] of loop.apart) {
      if (this.isOnlyIn(this.frame.values[r], r, loop.leg.pc, this.frame.values) && this.isMadeLike(this.frame.values[r], like)) continue;
      this.hint(loop.leg, r, this.hintFor(loop.leg, r) | Hint.IsMade);
      if (!this.frame.course.terrain.changesIn(loop.leg.round!, r)) this.letWait(like, false);
      can = false;
    }
    return can;
  }

  /** What is not made yet, and is known on other ways too, is going to be changed on this one. */
  detach(register: int): void {
    const [f, n] = [this.frame, this.frame.values[register]];
    if (g.op[n] !== N.Unborn || this.isPrivate(n) || !this.isOnlyIn(n, register, this.pc, f.values)) return;
    if (this.loopOf(n) === this.loop) return this.put(register, this.anew(n));
    for (let loop = this.innermost; loop !== null && loop.frame === f && loop.head > this.loopOf(n) && !this.isListMade(n); loop = loop.around) {
      loop.altered.set(register, n);
      loop.ahead.set(register, [n, ...this.partsOf(n)]);
    }
  }

  /** `o` stands for what could have gone round in parts. */
  private noteAltered(loop: Loop, r: int, o: i32): void {
    const [like, ...parts] = loop.ahead.get(r)!;
    for (const [k, was] of parts.entries()) {
      const [key, field] = [this.keyFor(loop.leg, r + (k + 1) * PART), this.fieldOfPart(like, k)];
      const known = this.recall(Fact.Slot, o, k, this.epochs[field]), turns = known !== 0 && g.rep[was] === Rep.Int && g.rep[this.found(known)] === Rep.Real;
      const stays = this.epochs[field] === loop.epochs[field] && ((this.hints.get(key) ?? Hint.Stays) & Hint.Stays) !== 0;
      this.hints.set(key, Hint.AnyLow | Hint.AnyHigh | (stays ? Hint.Stays : 0) | (turns ? Rep.Real : 0));
    }
  }

  private noteWhatComesBack(loop: Loop, r: int, phi: i32, n: i32): void {
    if (n === phi && loop.ahead.has(r) && !loop.back.has(r) && !this.isListMade(loop.ahead.get(r)![0])) return void loop.altered.set(r, phi);
    const other = loop.altered.has(r) ? 0 : loop.back.get(r) ?? n;
    const could = other !== 0 && this.isOnlyIn(n, r, loop.leg.pc, this.frame.values) && this.isMadeLike(n, other) && !this.partsOf(n).includes(phi);
    loop.back.set(r, could ? n : 0);
    if (!could) return;
    const [parts, ahead] = [this.partsOf(n), loop.ahead.get(r)];
    for (const [k, part] of parts.entries()) {
      const [key, was] = [this.keyFor(loop.leg, r + (k + 1) * PART), ahead?.at(k + 1) ?? part];
      const stays = (other === n || ((this.hints.get(key) ?? 0) & Hint.Stays) !== 0) && (this.isPartOf(part, phi, n, k) || (was === part && g.isConstant(part)));
      const rep = g.rep[was] === g.rep[part] ? 0 : g.rep[was] === Rep.Int && g.rep[part] === Rep.Real ? Rep.Real : g.rep[part] === Rep.Value ? Rep.Value : 0;
      this.hints.set(key, Hint.AnyLow | Hint.AnyHigh | (stays ? Hint.Stays : 0) | rep | (rep === Rep.Value ? Hint.AnyType | Hint.AnyShape | Hint.AnyKind : 0));
    }
  }

  private lookForParts(loop: Loop): void {
    const round = loop.leg.round!, isShort = round.to - round.from <= LONGEST_ROUND && !loop.hasInner && g.count - loop.began <= NODES_WRITTEN_OUT / 2;
    for (const [r, n] of loop.altered) {
      const [told, ahead] = [this.hintFor(loop.leg, r), loop.ahead.get(r)!];
      const moves = ahead.some((_, k) => k > 0 && ((this.hints.get(this.keyFor(loop.leg, r + k * PART)) ?? Hint.Stays) & Hint.Stays) === 0);
      if (told >= Hint.InParts || this.attempts > 5 || loop.back.has(r) || this.haveEscaped.has(n) || !moves) continue;
      this.hint(loop.leg, r, told | Hint.InParts);
      this.letWait(ahead[0], true);
    }
    for (const [r, n] of loop.back) {
      const [told, ahead] = [this.hintFor(loop.leg, r), loop.ahead.get(r)];
      if (n === 0 || told >= Hint.InParts || this.attempts > 5 || this.haveEscaped.has(g.phis[loop.head][loop.registers.indexOf(r)])) continue;
      const isReady = ahead !== undefined && this.isMadeLike(n, ahead[0]);
      if (isReady || isShort) this.hint(loop.leg, r, told | Hint.InParts | (isReady ? 0 : Hint.IsLedUpTo));
    }
  }

  private startsBelow(n: i32, by: int): boolean {
    const seen = g.sample[n];
    if (this.lowest(n) >= 0 && this.highest(n) < by) return true;
    if (typeof seen !== "number" || seen < 0 || seen >= by || g.isConstant(n) || this.has(Why.Bounds)) return false;
    this.try(K.IsBelow, Why.Bounds, Rep.None, n, this.constant(by));
    this.isBetween(n, 0, by - 1);
    return true;
  }

  private noteDivisor(loop: Loop, k: int, n: i32): void {
    const [phi, notes, key] = [g.phis[loop.head][k], this.frame.notes, loop.leg.pc * 0x10000 + loop.registers[k]];
    const [by, isBeyond] = [notes.divisors.get(key) ?? -1, this.lowest(n) < g.low[phi] || this.highest(n) > g.high[phi]];
    if (by >= 0 ? by === 0 || !isBeyond : !this.isRestOf(n, phi)) return;
    notes.divisors.set(key, by > 0 ? 0 : g.high[n] + 1);
    this.isWrong = true;
  }

  /** By register */
  private writtenIn(round: Round): Uint8Array {
    const f = this.frame, all = new Uint8Array(f.values.length), isFraction = new Uint8Array(f.values.length), { tested, fetched } = f.course.terrain.usesIn(round);
    for (let r = 0; r < all.length; r++) if (g.rep[f.values[r]] === Rep.Real) isFraction[r] = 1;
    f.course.terrain.eachResultIn(round, (pc, op, r) => {
      const met = f.metAt(pc >>> 0), isSum = (op >= Op.Add && op <= Op.Mul) || (op >= Op.AddI && op <= Op.MulI) || op === Op.Inc || op === Op.Dec;
      if (op !== Op.LoadTrue && op !== Op.LoadFalse && op !== Op.Not && (op < Op.Lt || op > Op.StrictNe)) all[r] |= Gets.Else;
      if (cuts(op) && f.code.ops[pc + 2] === r) all[r] &= ~Gets.Fractions;
      isFraction[r] = op === Op.Mov && f.code.ops[pc + 2] < all.length ? isFraction[f.code.ops[pc + 2]] : op === Op.Div || (isSum && met === NUMBERS) ? 1 : 0;
      if (op === Op.Mov && isFraction[r] !== 0) all[r] |= Gets.Fractions;
      if (isSum) all[r] |= (met === NUMBERS ? Gets.Fractions : 0) | (op === Op.Dec || op === Op.SubI ? 0 : Gets.More) | (f.notes.has(pc, Why.Overflow) ? Gets.Much : 0);
      else if (op === Op.Div) all[r] |= Gets.Fractions;
      else if (op === Op.Mov || op === Op.Mod || (cuts(op) && op !== Op.UShr && op !== Op.UShrI) || (op === Op.GetElem && met > 0 && met <= E.Elem.F64 + 1)) all[r] |= op === Op.And || op === Op.AndI ? 0 : Gets.Leaps;
      else if (op !== Op.LoadI) all[r] |= Gets.Anything | Gets.Leaps;
    });
    for (const r of tested) all[r] |= Gets.IsTested;
    for (const r of fetched) all[r] |= Gets.IsUnseen;
    return all;
  }

  private firstHint(leg: Leg, r: int, gets: int): int {
    const was = this.frame.values[r];
    const range = ((gets & Gets.Leaps) !== 0 ? Hint.AnyLow | Hint.AnyHigh : 0) | ((gets & (Gets.More | Gets.IsTested)) === Gets.More ? Hint.AnyHigh : 0);
    if ((gets & Gets.IsUnseen) !== 0 && (this.likely(was, 0) & Seen.Number) === 0) return Hint.AnyType | Hint.AnyShape | Hint.AnyKind | Rep.Value;
    if (g.rep[was] === Rep.Real && this.mayBeLong(leg, r, was) && this.frame.course.terrain.wants(Wanted.Integer, leg.pc, r)) return range | Hint.AnyHigh | Rep.Long;
    if ((gets & Gets.Else) === 0 && g.rep[was] === Rep.Value && !g.isConstant(was) && this.likelyAt(leg, r, was) === Seen.Bool) return Rep.Bool;
    const wasReal = (this.hintFor(leg, r) & Hint.WasReal) !== 0;
    if (wasReal) gets = (gets & ~Gets.Anything) | Gets.Fractions;
    const seen = (gets & Gets.Anything) !== 0 ? 0 : this.likelyAt(leg, r, was);
    if (seen === 0 || (seen & ~Seen.Number) !== 0 || (g.rep[was] !== Rep.Value && g.rep[was] !== Rep.Int)) return range;
    if (seen === Seen.Int && (gets & (Gets.Fractions | Gets.Much)) === 0) return range | (g.rep[was] === Rep.Value && !g.isConstant(was) ? Rep.Int : 0);
    const seemsWhole = (g.rep[was] === Rep.Value && isLong(g.sample[was]) && Math.abs(g.numberOf(was)) > MOST) || (gets & Gets.Much) !== 0 || this.frame.course.terrain.wants(Wanted.Integer, leg.pc, r);
    return seemsWhole && this.mayBeLong(leg, r, was) ? range | Hint.AnyHigh | Rep.Long : range | Rep.Real;
  }

  private likelyAt(leg: Leg, r: int, was: i32): int {
    const before = this.peeled.get(this.keyFor(leg, 0)) === r ? Seen.Nullish : 0;
    return this.likely(was, 0) | (g.rep[was] === Rep.Value ? this.frame.notes.begunWith(leg.pc, r) & ~(NOT_LONG | before) : 0);
  }

  private mayBeLong(leg: Leg, r: int, was: i32): boolean {
    if (((this.hints.get(this.keyFor(leg, r)) ?? 0) & Hint.NotLong) !== 0) return false;
    if (g.rep[was] !== Rep.Value && g.rep[was] !== Rep.Real) return this.isWhole(was) && g.rep[was] !== Rep.Bool;
    const seemsSo = isLong(g.sample[was]) && (this.frame.notes.begunWith(leg.pc, r) & NOT_LONG) === 0;
    return seemsSo && (g.rep[was] === Rep.Value || (g.numberOf(was) > MOST && !this.frame.notes.has(leg.pc, Why.Unboxed)));
  }

  /** It is only a fraction since it has been taken for one. `seen` gets what it comes from. */
  private isWholeAllAlong(n: i32, loop: Loop, seen: i32[]): boolean {
    const op = g.op[n];
    if (op === K.IntToReal || op === K.UintToReal || op === K.LongToReal || op === K.AsNumber || seen.includes(n)) return true;
    if (g.isConstant(n)) return Object.is(g.numberOf(n), g.numberOf(n) | 0);
    if (op === K.AsFraction) return isLong(g.sample[n]);
    if (seen.push(n) > MOST_SUMMED) return false;
    if (op === K.AddReal || op === K.SubReal) return this.isWholeAllAlong(g.input[4 * n + 1], loop, seen) && this.isWholeAllAlong(g.input[4 * n + 2], loop, seen);
    const b = g.block[n], phis = g.phis[b];
    if (op !== N.Phi || b < loop.head || (g.loop[b] === b && !this.mayTurnLong.has(n))) return false;
    if (b === loop.head && g.rep[loop.entries[phis.indexOf(n)]] === Rep.Real) return false;
    return g.given[b].every((it, k) => phis[k % phis.length] !== n || this.isWholeAllAlong(it, loop, seen));
  }

  private lookForLongs(loop: Loop): void {
    for (const [k, phi] of g.phis[loop.head].slice(0, loop.registers.length).entries()) {
      const [seen, entry, own] = [[] as i32[], loop.entries[k], this.keyFor(loop.leg, loop.registers[k])];
      const isShort = g.rep[entry] === Rep.Value ? this.likelyAt(loop.leg, loop.registers[k], entry) === Seen.Int : g.rep[entry] === Rep.Int;
      if (g.rep[phi] === Rep.Long && isShort && !loop.needLong.has(k) && (this.hints.get(own)! & Hint.NotLong) === 0) this.hint(loop.leg, loop.registers[k], Hint.AnyLow | Hint.AnyHigh | Hint.NotLong | Rep.Int);
      if (!this.mayTurnLong.has(phi) || !this.isWholeAllAlong(phi, loop, seen) || seen.every(n => g.op[n] === N.Phi)) continue;
      for (const key of seen.map(n => this.mayTurnLong.get(n) ?? -1)) {
        if (key < 0 || (this.hints.get(key)! & Hint.Rep) === Rep.Long) continue;
        const staysSmall = key === own && isShort && (this.hints.get(key)! & Hint.WasSmall) === 0 && this.seemsSmall(phi) && (this.writtenIn(loop.leg.round!)[loop.registers[k] % PART] & Gets.Much) === 0;
        this.hints.set(key, (this.hints.get(key)! & ~Hint.Rep) | Hint.AnyHigh | (staysSmall ? Hint.WasSmall | Hint.AnyLow | Rep.Int : Rep.Long));
        this.isWrong = true;
      }
    }
  }

  takesTable(list: i32): boolean {
    const [loop, home] = [this.innermost, this.it.code.notes!];
    loop?.tables.add(list);
    this.isWrong ||= this.it.isRich && loop !== null && !home.hasTables;
    home.hasTables = true;
    if (loop?.frame === this.frame && opAt(this.frame.code, this.pc) === Op.GetLength && this.pc >= loop.leg.round!.test && this.pc < loop.leg.round!.to) this.goesOverTable(list);
    return this.it.isRich;
  }

  goesOverTable(list: i32): void {
    const loop = this.innermost!, notes = loop.frame.notes, size = loop.leg.round!.to - loop.leg.round!.from;
    if (size > LONGEST_OVER_TABLE) return;
    loop.tables.add(list);
    if (notes.overTables.has(loop.leg.pc)) return;
    notes.overTables.add(loop.leg.pc);
    this.isWrong ||= this.it.isRich && size > LONGEST_ROUND;
  }

  changesInLoops(part: int): boolean {
    for (let loop = this.innermost; loop !== null; loop = loop.around) if (((loop.assumed >> part) & 1) !== 0) return true;
    return false;
  }

  /** `isSure`: not merely for want of knowing better */
  changesInLoop(part: int, isSure: boolean): boolean {
    const assumed = this.innermost?.assumed ?? 0;
    return ((assumed >> part) & 1) !== 0 && !(isSure && assumed === ALL_OF_HEAP);
  }

  /** Which is in another */
  endsShortLoop(): boolean {
    const round = this.frame.course.terrain.rounds.find(it => this.pc >= it.test && this.pc < it.to && it.test > it.from);
    return round !== undefined && round.to - round.from <= LONGEST_OVER_LIST && (this.innermost?.leg.round !== round || this.innermost.around !== null);
  }

  private isTried = false;

  isBetterWrittenOut(): boolean {
    const loop = this.innermost!, notes = loop.frame.notes, size = loop.leg.round!.to - loop.leg.round!.from;
    if (size <= LONGEST_ROUND || size > LONGEST_OVER_LIST || notes.goRound.has(loop.leg.pc) || (notes.overLists.has(loop.leg.pc) && !this.isTried)) return false;
    notes.overLists.add(loop.leg.pc);
    return (this.isWrong = this.isTried = true);
  }

  noteCall(): void {
    if (this.it.isRich) return;
    for (let f: Frame | null = this.frame; f !== null; f = f.caller) f.notes.callsOut = true;
    for (let loop = this.innermost; loop !== null; loop = loop.around) loop.frame.notes.callOut.add(loop.leg.pc);
  }

  private mayBeUint(leg: Leg, n: i32): boolean {
    if (g.rep[n] === Rep.Value) return !this.frame.notes.has(leg.pc, Why.Unboxed);
    return g.rep[n] === Rep.Uint || (g.rep[n] === Rep.Int && this.lowest(n) >= 0);
  }

  private takenAs(n: i32, rep: Rep): i32 {
    if (rep === Rep.Uint || rep === Rep.Bool) return this.compute(rep === Rep.Uint ? K.AsUint : K.AsBool, rep, n, 0, Heap.Nothing, Why.Unboxed);
    return rep === Rep.Int ? this.int(n, 0, Why.Unboxed) : rep === Rep.Long ? this.asLong(n, WIDEST, Why.Unboxed) : this.real(n, 0, Why.Unboxed);
  }

  private isCrossing(pc: int): boolean {
    const notes = this.frame.notes;
    return notes.crossings.has(pc) || notes.hasBeenEarly(pc, K.AsInt) || notes.hasBeenEarly(pc, K.AsMixed);
  }

  private mayBeTaken(n: i32): boolean {
    const seen = g.sample[n];
    return g.rep[n] === Rep.Value && !g.isConstant(n) && g.op[n] !== N.Unborn && (g.can[n] & Seen.Number) !== 0 && (seen === EMPTY || typeof seen === "number");
  }

  numbersAmong(all: i32[], r: int, pc: int): Rep {
    const f = this.frame;
    if (this.innermost === null || this.drives || r >= f.code.registers || !all.some(n => (g.rep[n] === Rep.Int || g.rep[n] === Rep.Real) && !g.isConstant(n))) return Rep.Value;
    if (this.isCrossing(pc)) return Rep.Value;
    let [areWhole, areSeen] = [true, true];
    for (const n of all) {
      const [rep, seen] = [g.rep[n], g.sample[n]];
      if (rep === Rep.Int || rep === Rep.Real) continue;
      if (!this.mayBeTaken(n)) return Rep.Value;
      areSeen &&= seen !== EMPTY;
      areWhole &&= seen === EMPTY || kindOf(g.constantIn(n)) === Seen.Int;
    }
    const [wanted, rep] = [this.wantedAs(r, pc), all.some(n => g.rep[n] === Rep.Real) ? Rep.Real : areWhole ? Rep.Int : Rep.Value];
    if (wanted !== Rep.Value) return rep === Rep.Real || rep === wanted ? rep : Rep.Value;
    let loop = areSeen ? this.innermost : null;
    while (loop !== null && !(loop.frame === f && loop.registers.includes(r))) loop = loop.around;
    return loop === null ? Rep.Value : rep;
  }

  noteElement(o: i32, from: i32, sort: int, typed: int): void {
    const [loop, fact, part] = [this.innermost, Fact.Element + this.beyond, this.partWith(o, sort)];
    const k = loop === null ? -1 : g.phis[loop.head].indexOf(from), before = loop?.reads.length;
    if (loop === null || k >= loop.registers.length || (k >= 0 && loop.registers[k] >= PART)) return;
    const stored = loop.stored, beyond = this.beyond;
    const isUntouched = k < 0 && stored.every((it, at) => at % 3 !== 0 || this.areOtherPlaces(it, stored[at + 1], stored[at + 2], o, from, beyond));
    this.noteRead(fact, o, 0, from, part, isUntouched);
    if (loop.reads.length === before) return;
    const it = loop.reads[loop.reads.length - 1];
    [it.counter, it.staysPut, it.sort, it.typed] = [k < 0 ? -1 : loop.registers[k], k < 0, sort, typed];
    this.note(fact + NOTED, o, from, loop.epochs[part], o);
  }

  noteElementStored(o: i32, from: i32, beyond: int): void {
    for (let loop = this.innermost; loop !== null; loop = loop.around) loop.stored.push(o, from, beyond | 0);
  }

  override seeToLists(): boolean {
    const isDone = super.seeToLists();
    if (isDone) this.carried.clear();
    return isDone;
  }

  private carryAsBefore(leg: Leg): void {
    const [f, all] = [this.frame, this.frame.notes.carried.get(leg.pc)];
    const isThere = (it: Carried): boolean => {
      const o = it.register < 0 ? f.self : f.values[it.register], seen = g.sample[o];
      const shapes = g.op[o] === N.Unborn ? [] : this.shapesOf(o) ?? (seen instanceof E.Loose ? [seen.ownShape] : []);
      return shapes.length > 0 && shapes.every(shape => it.shapes!.includes(shape));
    };
    if (all !== undefined && !f.notes.hasBeenEarly(leg.pc, 0) && all.every(isThere)) this.carried.set(this.keyFor(leg, 0), all.map(it => it.again()));
  }

  private canCount(it: Carried, from: i32): boolean {
    return from !== 0 && g.rep[from] === Rep.Int && (!g.isConstant(from) || g.low[from] + it.fact - Fact.Element >= 0);
  }

  private heapOf(it: Carried): int {
    return it.counter < 0 && !it.staysPut ? fieldOf(it.key) : this.partWith(it.holder, it.sort);
  }

  noteRead(fact: int, o: i32, key: E.Key, slot: int, heap: int = fieldOf(key), isUntouched = false): void {
    const loop = this.innermost;
    if (loop === null || (this.epochs[heap] !== loop.epochs[heap] && !isUntouched) || this.carried.has(loop.key)) return;
    if (this.attempts > 5 || loop.frame.notes.hasBeenEarly(loop.leg.pc, 0)) return;
    const it = this.nameFor(fact, o, key, slot, loop);
    if (it !== null) loop.reads.push(it);
  }

  private nameFor(fact: int, o: i32, key: E.Key, slot: int, loop: Loop): Carried | null {
    const [f, isConstant] = [loop.frame, g.isConstant(o)];
    const isCaptured = g.op[o] === K.ScopeOf && g.block[o] >= loop.head, named = isCaptured ? g.input[4 * o + 1] : o;
    const at = f.values.indexOf(named), seen = g.sample[o];
    const isEarlier = at < 0 && !isCaptured && g.op[o] < N.Constant && (fact !== Fact.Variable || seen instanceof E.Scope);
    const r = isConstant ? Held.Constant : o === loop.scope ? Held.Scope : o === f.self ? Held.Self : isEarlier ? Held.Earlier : at;
    const isNamed = r >= 0 ? !f.course.terrain.changesIn(loop.leg.round!, r) : isConstant || o === loop.scope || o === f.self || isEarlier;
    const shapes = fact === Fact.Slot ? this.shapesOf(o) : null;
    let captor = isCaptured ? this.frame : null;
    while (captor !== null && captor.callee !== named) captor = captor.caller;
    const isInside = !isConstant && g.block[named] >= loop.head;
    if ((isInside ? isCaptured : !isNamed) || (fact === Fact.Slot && shapes === null) || (isCaptured && captor === null)) return null;
    const it = new Carried(fact, fact === K.GetHeld ? 0 : o, r, isConstant ? (g.constantIn(o) as JS) : undefined, key, slot, shapes);
    [it.captor, it.isInside] = [captor?.code ?? null, isInside];
    if (r !== Held.Earlier || isInside) return it;
    [it.givenIn, it.givenAt, it.givenBy] = [this.it.codes[g.code[o]], g.pc[o], g.op[o]];
    it.info = fact === Fact.Variable ? (seen as E.Scope).info : null;
    return it;
  }

  /** At the end of a round: whether the next is going to come to the same place, and how */
  private isTraced(it: Carried, loop: Loop, steps: int): boolean {
    it.via = it.isInside ? this.readThatGave(it.holder, loop, steps) : null;
    it.place = it.staysPut ? this.figureOf(it.slot | 0, loop, steps) : null;
    return (it.via !== null) === it.isInside && (it.place !== null) === it.staysPut;
  }

  /** If what has been read is what it was when the loop began */
  private readThatGave(n: i32, loop: Loop, steps: int): Carried | null {
    const [op, first] = [g.op[n], g.input[4 * n + 1]];
    const [isRow, isVariable] = [op === K.GetAt && g.heap[n] === Heap.Rows + 2, op === K.GetVar];
    const key: E.Key | undefined = isRow ? 0 : isVariable ? g.unit[8 * n + 5] : op === K.GetWithin || op === K.GetSlot ? this.keysRead.get(n) : undefined;
    if (key === undefined || steps === 0) return null;
    const heap = isRow ? Heap.Rows : fieldOf(key), fact: int = isRow ? K.GetAt : isVariable ? Fact.Variable : Fact.Slot;
    const [from, slot] = [op === K.GetSlot ? g.input[4 * first + 1] : first, isRow ? g.input[4 * n + 2] : g.unit[8 * n + 5]];
    const known = (isVariable ? this.recall(K.GetVar, from, slot, 0) : 0) || this.recall(fact, from, slot, this.epochs[heap]);
    if (this.epochs[heap] !== loop.epochs[heap] || known === 0 || this.found(known) !== n) return null;
    const it = this.nameFor(fact, from, key, slot, loop);
    if (it !== null) it.staysPut = isRow;
    return it !== null && this.isTraced(it, loop, steps - 1) ? it : null;
  }

  private figureOf(n: i32, loop: Loop, steps: int): Figure | null {
    const f = loop.frame, op = strictly(g.op[n]);
    if (g.isConstant(n)) return g.rep[n] === Rep.Int ? new Figure(null, -1, 0, null, null, g.low[n]) : null;
    for (let r = 0; g.block[n] < loop.head && r < f.code.registers; r++) if ((f.values[r] === n || this.origin(f.values[r]) === n) && !f.course.terrain.changesIn(loop.leg.round!, r)) return new Figure(null, r);
    if (op === 0 || steps === 0) {
      const read = this.readThatGave(n, loop, steps);
      return read === null ? null : new Figure(read, -1);
    }
    const left = this.figureOf(g.input[4 * n + 1], loop, steps - 1), right = op === K.AsInt || left === null ? null : this.figureOf(g.input[4 * n + 2], loop, steps - 1);
    return left === null || (right === null && op !== K.AsInt) ? null : new Figure(null, -1, op, left, right);
  }

  private canBeFound(it: Carried): boolean {
    if (it.place !== null && !this.canBeWorkedOut(it.place, false)) return false;
    return it.via !== null ? this.canBeFound(it.via) : it.register !== Held.Earlier || this.givenEarlier(it) !== 0;
  }

  private canBeWorkedOut(it: Figure, isAsked: boolean): boolean {
    if (it.read !== null) return isAsked && this.canBeFound(it.read);
    if (it.register < 0) return it.left === null || (this.canBeWorkedOut(it.left, it.right === null) && (it.right === null || this.canBeWorkedOut(it.right, false)));
    const n = this.frame.values[it.register];
    return n > 0 && (g.rep[n] === Rep.Int || (isAsked && g.rep[n] === Rep.Value && !g.isConstant(n) && g.op[n] !== N.Unborn && (this.kinds(n) & Seen.Int) !== 0));
  }

  private holderAhead(it: Carried): i32 {
    const [f, r] = [this.frame, it.register];
    if (it.via !== null) return this.valueAhead(it.via);
    return r >= 0 ? f.values[r] : r === Held.Self ? f.self : r === Held.Scope ? f.scope : r === Held.Earlier ? this.givenEarlier(it) : this.constant(it.constant);
  }

  private valueAhead(it: Carried): i32 {
    const o = this.holderAhead(it);
    return it.place === null ? this.readAhead(o, it.key, it.slot, it.shapes) : this.rowOf(o, this.workedOut(it.place), this.array(this.escaped(o)));
  }

  private workedOut(it: Figure): i32 {
    if (it.read !== null) return this.valueAhead(it.read);
    if (it.left === null) return it.register >= 0 ? this.frame.values[it.register] : this.constant(it.known);
    const [op, a] = [it.op as K, this.workedOut(it.left)];
    if (it.right === null) return this.int(a, 0, Why.Early);
    const b = this.workedOut(it.right), n = this.compute(op, Rep.Int, a, b, Heap.Nothing, Why.Early);
    if (op === K.MulAnySign) this.note(K.Mul, a, b, 0, n), this.note(K.MulWrap, a, b, 0, n);
    if (op === K.And && g.low[b] >= 0) return this.range(n, 0, g.high[b]);
    return g.low[a] >= 0 && g.low[b] >= 0 && (op === K.Add || op === K.MulAnySign) ? this.range(n, 0, 0x7fffffff) : n;
  }

  /** The last one that fits, or 0 */
  private givenEarlier(it: Carried): i32 {
    for (let n = g.count - 1; n > 0; n--) {
      if (g.op[n] !== it.givenBy || g.pc[n] !== it.givenAt || this.it.codes[g.code[n]] !== it.givenIn || !this.isOnTheWay(g.block[n])) continue;
      const seen = g.sample[n];
      return it.info === null || (seen instanceof E.Scope && seen.info === it.info) ? n : 0;
    }
    return 0;
  }

  private readEarly(it: Carried, counted: i32): i32 {
    const first = g.count;
    it.holder = this.holderAhead(it);
    const from = it.place === null ? counted : this.workedOut(it.place);
    if (it.place !== null) it.slot = from;
    if (it.captor !== null) this.hasCode(it.holder, it.captor, Why.Early), (it.holder = this.scopeOf(it.holder, it.captor));
    const step = it.fact - Fact.Element;
    const at = from === 0 || step === 0 ? from : g.isConstant(from) ? this.constant((g.low[from] + step) | 0) : this.compute(K.AddWrap, Rep.Int, from, this.constant(step));
    if (it.fact === K.GetHeld) [it.holder, it.slot] = [0, this.sew((it.constant as E.Cache).key)];
    const v = it.holder === 0 ? this.held(it.constant as E.Cache) : from === 0 ? this.readAhead(it.holder, it.key, it.slot, it.shapes) : this.elementOf(it.holder, at, it.sort, it.typed, false);
    if (it.isDoubted && g.rep[v] === Rep.Int) it.rep = Rep.Int;
    const n = it.rep === Rep.Uint ? this.bits(v) : it.rep === Rep.Int ? this.int(v, 0, Why.Early) : it.rep === Rep.Real ? this.real(v, 0, Why.Early) : this.asLong(this.value(v), it.bits, Why.Early);
    if (it.rep === Rep.Long) it.bits = Math.max(it.bits, this.bitsIn(n));
    for (let made = first; made < g.count; made++) if (g.exit[made] !== 0 && g.why[made] !== Why.Unboxed) g.why[made] = Why.Early;
    return n;
  }

  /** What this round has put there, or 0. */
  private putIn(it: Carried, loop: Loop): i32 {
    const isCounted = it.counter >= 0;
    if ((isCounted || it.staysPut) && this.epochs[Heap.Lengths] !== loop.epochs[Heap.Lengths]) return 0;
    if (isCounted && this.countedFrom(this.frame.values[it.counter]) !== it.slot) return 0;
    const known = this.recall(it.fact + (isCounted ? this.beyond : 0), it.holder, it.slot, this.epochs[this.heapOf(it)]);
    return known === 0 ? 0 : this.found(known);
  }

  private carryRound(loop: Loop): void {
    for (const [k, it] of loop.carried.slice().entries()) {
      const n = this.putIn(it, loop);
      const isSo = n !== 0 && (it.rep === Rep.Uint ? g.rep[n] !== Rep.Value : it.rep === Rep.Long ? this.isWhole(n) && g.rep[n] !== Rep.Bool && this.bitsIn(n) <= it.bits : g.rep[n] === it.rep || (it.rep === Rep.Real && g.rep[n] === Rep.Int));
      g.given[loop.head].push(isSo ? (it.rep === Rep.Uint ? this.bits(n) : this.converted(n, it.rep)) : g.phis[loop.head][loop.registers.length + k]);
      if (isSo) continue;
      this.carried.set(loop.key, []);
      loop.frame.notes.carried.delete(loop.leg.pc);
      this.isWrong = true;
    }
    if (this.epochs[Heap.Shapes] !== loop.epochs[Heap.Shapes]) return;
    for (const it of loop.reads) {
      const [heap, n] = [this.heapOf(it), this.putIn(it, loop)];
      if (n === 0 || this.epochs[heap] === loop.epochs[heap] || this.recall(it.fact + (it.counter < 0 && !it.staysPut ? 0 : NOTED), it.holder, it.slot, loop.epochs[heap]) === 0) continue;
      if (!this.isTraced(it, loop, MOST_STEPS)) continue;
      const isMore = g.rep[n] === Rep.Int && loop.frame.notes.hasBeenEarly(loop.leg.pc, K.AsInt), isWord = it.sort === Seen.Typed && ((it.typed - 1) & 15) === E.Elem.U32;
      const rep = isWord ? Rep.Uint : g.rep[n] === Rep.Uint ? Rep.Long : isMore && it.sort !== Seen.Typed ? Rep.Real : g.rep[n];
      if (g.rep[n] === Rep.Long) it.bits = WIDEST;
      if ((rep === Rep.Int || rep === Rep.Real || rep === Rep.Long || isWord) && (it.rep === Rep.None || it.rep === rep)) [it.rep, it.rounds, it.isDoubted] = [rep, it.rounds + 1, isMore && it.sort !== Seen.Typed];
    }
  }

  /** So that it need not be done again. */
  private likelyChanges(leg: Leg, half: Half): i32 {
    const [round, isWhole] = [leg.round!, half === Half.None];
    if (isWhole && this.it.isRich && round.calls && this.frame.notes.callOut.has(leg.pc)) return ALL_OF_HEAP;
    if (isWhole && (this.it.isRich ? round.calls && this.it.code.ops.length > E.tune[11] : round.callsScripts)) return ALL_OF_HEAP;
    const [f, code] = [this.frame, this.frame.code];
    let all = 0;
    for (const pc of f.course.terrain.starts) {
      const method = pc >= round.from && pc < round.to && opAt(code, pc) === Op.GetProp ? f.cacheAt(pc >>> 0, 3).value : undefined;
      if (method instanceof Closure) all |= storesOf(method.code, 2);
    }
    for (const pc of round.stores) {
      const op = opAt(code, pc);
      if (op === Op.GetProp && f.cacheAt(pc >>> 0, 3).value instanceof Closure) continue;
      if (op === Op.SetProp) all |= 1 << fieldOf(code.caches[code.ops[pc + 2]].key);
      else if (op === Op.SetElem) all |= ELEMENTS | (this.frame.notes.has(pc, Why.Bounds) || this.frame.hasGoneBeyond(pc >>> 0) ? 1 << Heap.Lengths : 0);
      else if (op === Op.GetProp && code.caches[code.ops[pc + 3]].key !== "push" && code.caches[code.ops[pc + 3]].key !== "pop") all |= 1 << Heap.Entries;
      else if (op === Op.GetProp) all |= (1 << Heap.Elements) | (1 << Heap.OwnElements) | (1 << Heap.Lengths);
      else all |= 1 << fieldOf(code.ops[pc + (op === Op.SetScoped ? 2 : 1)]);
    }
    const { terrain } = this.frame.course, isRow = (pc: int): boolean => pc >= round.from && pc < round.to && opAt(code, pc) === Op.GetElem && terrain.holderUse(pc) !== 0;
    return (((all >> Heap.Elements) & 1) !== 0 && (((all >> Heap.Lengths) & 1) !== 0 || !terrain.starts.some(isRow)) ? all | (1 << Heap.Rows) : all) | 0;
  }

  /** What is called may change anything, unless it is in place. */
  private changesAt(leg: Leg, half: Half): i32 {
    return half !== Half.None ? leg.pc + 0x40000000 : leg.round!.calls && !this.it.isRich ? ~leg.pc : leg.pc;
  }

  private hintFor(leg: Leg, register: int): int {
    return this.hints.get(this.keyFor(leg, register)) ?? this.frame.notes.bounds.get(leg.pc * 0x10000 + register) ?? 0;
  }

  private hint(leg: Leg, register: int, more: int): void {
    this.hints.set(this.keyFor(leg, register), more);
    this.frame.notes.leadsUp ||= (more & Hint.IsLedUpTo) !== 0;
    const turnsReal = (more & Hint.Rep) === Rep.Real && (more & (Hint.NotLong | Hint.NotUint)) === 0;
    const lasting = more & ~((this.frame.notes.callOut.has(leg.pc) ? Hint.AnyLow : Hint.AnyType) - 1);
    if (lasting !== 0 || turnsReal) this.frame.notes.bounds.set(leg.pc * 0x10000 + register, lasting | (turnsReal ? Hint.WasReal : 0));
    this.isWrong = true;
  }

  private wanted(loop: Loop, k: int, n: i32): Rep {
    const [has, gets, entry] = [g.rep[g.phis[loop.head][k]], g.rep[n], loop.entries[k]];
    if (has === Rep.Value && loop.registers[k] >= PART && this.frame.notes.has(loop.leg.pc, Why.Unboxed)) return has;
    const seen = this.likelyAt(loop.leg, loop.registers[k], entry);
    if (has === Rep.Value && (g.rep[entry] !== Rep.Value || g.isConstant(entry) || (this.kinds(entry) & Seen.Number) === 0 || (seen & ~Seen.Number) !== 0)) return has;
    if (gets === Rep.Value || has === Rep.Bool || gets === Rep.Bool) return has === gets ? has : Rep.Value;
    if (has === Rep.Value && gets === Rep.Int && (seen & ~Seen.Int) === 0) return gets;
    const begun = g.sample[entry], seemsUint = g.rep[entry] !== Rep.Value || (typeof begun === "number" && Object.is(begun, begun >>> 0));
    const mayNarrow = has === Rep.Long ? (this.hintFor(loop.leg, loop.registers[k]) & Hint.NotUint) === 0 : has !== Rep.Real && g.rep[entry] === Rep.Value;
    if (gets === Rep.Uint && mayNarrow && seemsUint && this.mayBeUint(loop.leg, entry)) return gets;
    if (has === gets || has === Rep.Real || (has === Rep.Long && gets !== Rep.Real)) return has;
    if (has === Rep.Uint && gets === Rep.Int && this.lowest(n) >= 0) return has;
    if (has === Rep.Int && gets === Rep.Uint && this.lowest(g.given[loop.head][k]) >= 0) return gets;
    const mayCheck = (this.frame.notes.begunWith(loop.leg.pc, loop.registers[k]) & Seen.Real) === 0;
    if (has === Rep.Uint && gets !== Rep.Real && mayCheck && g.op[entry] === K.GetInt32) return Rep.Int;
    return gets !== Rep.Real && this.mayBeLong(loop.leg, loop.registers[k], entry) ? Rep.Long : Rep.Real;
  }

  borrow(block: i32, parts: int): void {
    const all = parts | (parts === 1 << Heap.Shapes ? 15 << Heap.Left : parts === 1 << Heap.Rows ? 1 << Heap.Elements : 0);
    for (let loop = this.innermost; loop !== null && block < loop.head; loop = loop.around) loop.borrowed |= all;
  }

  /** Back to the beginning of a loop. */
  private goRound(loop: Loop): void {
    for (let inner = this.innermost; inner !== null && inner !== loop; inner = inner.around) inner.borrowed = ALL_OF_HEAP;
    const [f, head, context] = [this.frame, loop.head, this.frame.context];
    f.context = loop.context;
    const isWhole = this.comesBackInParts(loop);
    for (const [k, phi] of g.phis[head].slice(0, loop.registers.length).entries()) {
      const isLost = !isWhole && loop.registers[k] >= PART;
      const [key, was] = [this.keyFor(loop.leg, loop.registers[k]), isLost ? phi : this.valueAt(loop.registers[k])];
      let hint = this.hintFor(loop.leg, loop.registers[k]);
      if (loop.registers[k] < f.code.registers && g.rep[phi] === Rep.Value && hint < Hint.InParts) this.noteWhatComesBack(loop, loop.registers[k], phi, was);
      if (isLost || (this.drives && was === this.dead)) {
        g.given[head].push(phi);
        continue;
      }
      if (this.turnsNumber(loop, k, was)) this.peeled.set(loop.key, loop.registers[k] + NEWLY), (this.isWrong = true);
      const rep = (hint & Hint.Rep) === Rep.Value ? Rep.Value : this.wanted(loop, k, was);
      if (rep !== g.rep[phi]) {
        this.hint(loop.leg, loop.registers[k], (hint & ~Hint.Rep) | rep | (g.rep[phi] === Rep.Uint ? Hint.NotUint : 0) | (rep === Rep.Uint ? 0 : g.rep[phi] === Rep.Long ? Hint.NotLong : g.rep[was] === Rep.Long ? Hint.AnyHigh : 0));
        g.given[head].push(phi);
        continue;
      }
      const n = this.converted(was, rep);
      g.given[head].push(rep === Rep.Value ? this.escaped(n) : n);
      const before = hint;
      if (!fits(this.typeHere(n), g.type[phi])) hint |= Hint.AnyType | (g.type[phi] === Type.Loose ? Hint.AnyShape : 0);
      if ((this.kinds(n) & ~g.can[phi]) !== 0) hint |= Hint.AnyKind;
      const shapes = union(loop.shapes[k], this.shapesOf(n));
      if (shapes === null) hint |= loop.shapes[k] === null ? 0 : Hint.AnyShape;
      else if (shapes.length > loop.shapes[k]!.length) this.others.set(key, shapes), (this.isWrong = true);
      if (rep === Rep.Int) this.noteDivisor(loop, k, n);
      if (rep === Rep.Int && this.lowest(n) < g.low[phi]) hint |= Hint.AnyLow;
      if (rep === Rep.Int && this.highest(n) > g.high[phi]) hint |= this.boundOf(n) < 2147483647 && (hint & Hint.Higher) === 0 ? Hint.Higher : Hint.AnyHigh;
      if (rep === Rep.Long && this.bitsIn(n) > g.high[phi]) hint |= Hint.AnyHigh;
      if (rep === Rep.Long && !this.isSigned(phi) && this.isSigned(was)) hint |= Hint.AnySign;
      if (g.rep[was] !== Rep.Int) loop.needLong.add(k);
      if (hint !== before) this.hint(loop.leg, loop.registers[k], hint);
    }
    for (const [r, o] of loop.altered) if (this.hintFor(loop.leg, r) < Hint.InParts) this.noteAltered(loop, r, o);
    for (let k = 0; isWhole && k < loop.steady.length; k += 2) this.hasStayed(loop.leg, loop.steady[k], loop.steady[k + 1]);
    this.carryRound(loop);
    f.context = context;
    for (let i = 0; i < Heap.Count; i++) if (this.epochs[i] !== loop.epochs[i]) loop.changes |= 1 << i;
    const isOwed = !this.it.isRich && (this.mayPack || [...loop.tables].some(mayBeTable) || (loop.assumed === ALL_OF_HEAP && (loop.changes & (1 << Heap.Shapes)) === 0));
    if (isOwed || (!this.it.isRich && this.mayBeSplit(loop))) {
      if (isOwed) loop.isOwed = true;
      else this.it.forSplits++;
      this.it.passedOver++;
      this.tally(this.exitTo(loop.leg.pc >>> 0));
    }
    this.mayPack = false;
    this.add(N.Goto, Rep.None);
    g.ways[this.block].push(-1);
    this.link(this.block, 0, head);
    this.block = -1;
  }

  /** For the next time */
  private noteWhatStays(loop: Loop): void {
    const [phis, given] = [g.phis[loop.head], g.given[loop.head]];
    if (this.isWrong || given.length === phis.length) return;
    for (const [k, r] of loop.registers.entries()) {
      if (given.some((n, i) => i >= phis.length && i % phis.length === k && n !== phis[k])) continue;
      const key = loop.leg.pc * 0x10000 + r;
      this.frame.notes.bounds.set(key, (this.frame.notes.bounds.get(key) ?? 0) | Hint.Stays);
    }
  }

  private hasStayed(leg: Leg, r: int, was: i32): void {
    const n = this.valueAt(r);
    if (this.origin(n) === this.origin(was) || n === this.dead) return;
    for (const it of [n, was]) if (g.op[it] === N.Unborn) this.escaped(it);
    const gets = g.rep[n] === Rep.Int ? Hint.GetsInt : g.rep[n] === Rep.Value || g.rep[n] === Rep.Bool ? 0 : Hint.GetsReal;
    if (r >= PART || !this.frame.course.terrain.isSpare(r)) return this.hints.delete(this.keyFor(leg, r)), this.moves(leg, r);
    const isInt = g.rep[n] === Rep.Int && g.rep[was] === Rep.Int;
    const low = isInt && this.lowest(n) >= this.lowest(was) ? 0 : Hint.AnyLow, high = isInt && this.boundOf(n) < 2147483647 ? Hint.Higher : Hint.AnyHigh;
    this.hint(leg, r, this.hintFor(leg, r) | Hint.Moves | gets | low | high);
  }

  private moves(leg: Leg, r: int): void {
    this.frame.notes.bounds.set(leg.pc * 0x10000 + r, this.hintFor(leg, r) | Hint.Moves);
    this.isWrong = true;
  }

  /** What follows the last way back belongs to the loop around. */
  private confine(head: i32): void {
    let last = g.from[head].reduce<i32>((most, b) => Math.max(most, b), head);
    for (let inner = g.loop[last]; inner > head; inner = g.outer[inner]) last = Math.max(last, g.end[inner]);
    for (let b = last + 1; b < g.blocks; b++) {
      if (g.loop[b] === head) g.loop[b] = g.outer[head];
      else if (g.loop[b] === b && g.outer[b] === head) g.outer[b] = g.outer[head];
    }
    g.end[head] = last;
  }

  private readonly lengthy = new Set<number>();

  /** That would be a good part of a brief round, and a copy would hardly do better there. */
  looksUp(): boolean {
    const loop = this.loops.find(it => it.leg.round!.test === this.pc);
    if (loop === undefined || E.ending.isExpected) return loop !== undefined;
    if (!E.isTiered || (loop.half === Half.Inner ? loop.around!.around : loop.around) !== null || this.it.loop < 0) return false;
    loop.isDeaf = !E.plaiting.isWatched && loop.leg.round!.to - loop.leg.round!.from <= 80 && !this.lengthy.has(loop.key);
    return !loop.isDeaf;
  }

  private close(loop: Loop): void {
    const calls = (): boolean => g.op.subarray(loop.began, g.count).some(op => op === K.Call || op === K.CallClosure || op === K.CallHeard || op === K.CallMaker || op === K.CallForeign || op === K.Resume);
    if (loop.isDeaf && (loop.hasInner || g.count - loop.began > 80 || calls())) this.lengthy.add(loop.key), (this.isWrong = true);
    this.confine(loop.head);
    const round = g.calls[loop.head] ? g.onTheWay(loop.head) : null;
    g.calls[loop.head] = round !== null && this.callsIn.some(b => round.has(b));
    g.changes[loop.head] = loop.changes;
    if (!this.isBusy(loop)) g.wild[loop.head] |= g.MAY_BE_BRIEF;
    this.loop = g.outer[loop.head];
    this.innermost = loop.around;
    this.lookForLongs(loop);
    this.lookForParts(loop);
    if (loop.half === Half.Outer) return;
    if (loop.half === Half.None) this.noteWhatStays(loop);
    this.lookForSeldomCalls(loop);
    const [notes, key] = [this.frame.notes, this.changesAt(loop.leg, loop.half)];
    const carried = loop.reads.filter(it => it.rounds > 0 && it.rounds === g.from[loop.head].length - 1).slice(0, MOST_CARRIED);
    if (carried.length > 0 && carried.every(it => it.fact === Fact.Slot && it.register >= Held.Self && !it.isInside)) notes.carried.set(loop.leg.pc, carried.map(it => it.again()));
    const size = g.count - loop.began;
    if (size <= MOST_FOR_CARRIED * carried.length || (E.isEager && carried.length > 0)) this.offers.push(new Offer(loop.key, carried, size, this.isBusy(loop)));
    else if (carried.length > 0) this.offers.push(new Offer(loop.key, carried, 0, false));
    if (this.it.isRich && notes.callOut.delete(key)) this.isWrong ||= !notes.changes.has(key) && (loop.changes & (1 << Heap.Shapes)) === 0;
    if (!notes.changes.has(key)) notes.changes.set(key, loop.changes);
    const unforeseen = loop.changes & ~loop.assumed;
    if (unforeseen === 0) return;
    notes.changes.set(key, loop.changes | loop.assumed);
    if ((unforeseen & loop.borrowed) !== 0) this.isWrong = true;
    else this.forgetOn(loop.firstWay, unforeseen, loop.epochs);
  }

  // ── ways ──

  /** `isLast`: nothing else is done in this leg. */
  jump(pc: u32, isLast = false, from: Leg = this.leg): void {
    const [f, op] = [this.frame, opAt(this.frame.code, pc)];
    if (f.tested !== null && op === Op.Return) return this.decide(f.values[f.code.ops[pc + 1]], f.tested);
    const to = f.course.next(from, pc | 0);
    if (op >= Op.JTrue && op <= Op.JNeNull && to !== null && to.round === null && to.order > from.order) {
      const jumps = this.foreseen(op, f.values[f.code.ops[pc + 1]]);
      if (jumps >= 0) return this.jump(jumps === 1 ? wide(f.code.ops, pc + 2) : (pc + 4) >>> 0, isLast, to);
    }
    const isBeyond = f.caller === null && this.it.loop >= 0 && pc >= this.until && (f.code.ops.length - this.until > SHORT_REST || this.isUntried(pc));
    if (to === null && (this.it.isResumed || f.keptAt !== 0) && (this.loops.length === 0 || !f.course.terrain.restarts.has(pc))) return void f.later.set(pc | 0, this.go(f.values, f.later.get(pc | 0) ?? 0));
    if (to === null || isBeyond) return this.leave(Why.Round, this.exitTo(pc));
    const loop = to.order <= from.order ? this.loops.find(it => it.leg === to) : undefined;
    if (loop !== undefined) return this.goRound(loop);
    const isNext = isLast && to.order === this.leg.order + 1 && to.order <= this.lastLeg && this.block === g.blocks - 1;
    if (isNext && f.arriving[to.order] === 0) [this.fallen, this.block] = [this.block, -1];
    else f.arriving[to.order] = this.go(f.values, f.arriving[to.order]);
  }

  /** To the `catch` that gets it, if that is at hand. */
  throws(v: i32): void {
    const [frame, leg, here] = [this.frame, this.leg, this.pc];
    let [f, pc] = [frame, here];
    for (; E.handlerFor(f.code, pc) < 0; f = f.caller) {
      if (f.caller === null) return this.leave(Why.Round);
      pc = g.exits.all[f.around + At.Pc] >>> 0;
    }
    const [terrain, at] = [f.course.terrain, f.course.terrain.catcherAt(pc)];
    const [to, into] = at < 0 ? [0, 0] : [f.code.handlers[at + 2], f.code.handlers[at + 3] & 0xffff];
    if (at < 0 || terrain.barred.has(to) || this.has(Why.Kind)) return this.leave(Why.Round);
    if (!this.has(Why.NotRun)) return this.leave(Why.NotRun);
    if (!terrain.landings.has(to)) this.isWrong = this.hasMadeRoom = f.notes.landsAt(to) || this.isWrong;
    if (this.hasMadeRoom || terrain.barred.has(to)) return this.leave(Why.Round);
    this.try(K.Lands, Why.Kind, Rep.None, g.op[v] === N.Unborn || g.rep[v] !== Rep.Value ? this.nothing : v);
    const was = f.values[into];
    [this.frame, this.leg, f.values[into]] = [f, f === frame ? leg : f.leg!, v];
    this.at(pc);
    this.jump(to);
    [this.frame, this.leg, f.values[into]] = [frame, leg, was];
    this.at(here);
  }

  /** It is only to be done again since a terrain has changed. */
  hasMadeRoom = false;

  /** A loop is still to come for the first time. */
  private isUntried(pc: u32): boolean {
    const rounds = this.frame.course.terrain.rounds;
    return this.frame.notes.mayRunOnce && rounds.some(it => it.from >= pc) && !rounds.some(it => it.from <= pc && pc < it.to);
  }

  wayTo(from: i32, which: int, pc: u32): void {
    this.follow(from, which);
    this.settle(pc);
    this.jump(pc);
  }

  /** To the position in that operand, if the test comes out so. */
  jumpIf(holds: boolean, operand: int): u32 {
    const [target, next] = [wide(this.frame.code.ops, this.pc + operand), this.after];
    if (!holds) this.turn();
    if (this.test === 0) {
      this.settle(this.holds ? target : next);
      if (this.holds) this.jump(target, true);
      return next;
    }
    const meeting = this.spliced(target, next);
    if (meeting !== 0) return this.jump(meeting, true), next;
    const isTold = this.op <= Op.JFalse && this.op >= Op.JTrue && g.rep[this.get(1)] === Rep.Bool && g.block[this.get(1)] >= this.loop;
    this.part(target, next, isTold, this.op === Op.JTrue);
    return next;
  }

  /** To the first if the test holds. `isTold`: the register of the first operand then has `truth`, or else the opposite. */
  private part(yes: u32, no: u32, isTold: boolean, truth: boolean): void {
    const r = this.unit(1);
    this.eachWay((holds, isLast) => {
      if (isTold) this.put(r, this.constant(holds === truth));
      this.settle(holds ? yes : no);
      this.jump(holds ? yes : no, isLast);
    });
  }

  /** Of an instruction that puts it into a register. The next may just ask for it. */
  resultOfTest(): u32 {
    const [f, next] = [this.frame, this.after], op = f.code.ops[next + 1] === this.unit(1) ? opAt(f.code, next) : Op.Mov;
    if (op === Op.Return && f.tested !== null && this.test !== 0) return this.part(next, next, true, true), next;
    const flag = this.flag();
    if (flag !== 0 || (op !== Op.JTrue && op !== Op.JFalse) || f.course.terrain.isLabel[next] !== 0) return this.result(flag || this.outcome());
    if (op === Op.JFalse) this.turn();
    this.part(wide(f.code.ops, next + 2), (next + 4) >>> 0, true, op === Op.JTrue);
    return next;
  }

  abstract result(n: i32): u32;

  private chooseAmong(i: i32, values: int[], targets: u32[], otherwise: u32): void {
    const epochs = this.epochs.slice();
    const test = (which: K, value: int, to: u32): void => {
      this.asks(which, i, this.constant(value));
      const from = this.branch();
      this.wayTo(from, 0, to);
      this.epochs.set(epochs);
      this.follow(from, 1);
    };
    if (values.length > 2) test(K.JGt, values[values.length - 1], otherwise);
    for (const [k, value] of values.entries()) test(K.JEq, value, targets[k]);
    this.settle(otherwise);
    this.jump(otherwise);
  }

  choose(): void {
    const [ops, pc, x] = [this.frame.code.ops, this.pc, this.get(1)];
    if ((this.kinds(x) & Seen.Number) === 0) return this.jump(wide(ops, pc + 4));
    const [i, least, count] = [this.wholeOrLeast(x, 1), ops[pc + 2], ops[pc + 3]];
    const row = (k: int): u32 => wide(ops, k >= 0 && k < count ? pc + 6 + 2 * k : pc + 4);
    if (g.isConstant(i)) return this.jump(row(g.low[i] - least));
    const few: int[] = [];
    for (let k = 0; k < count && few.length <= FEW_ROWS; k++) if (row(k) !== row(count)) few.push(k);
    const rows: u32[] = [];
    for (let k = 0; k <= count; k++) rows.push(row(k));
    if (this.goByRow(() => this.less(i, least), rows, few.length > FEW_ROWS)) return;
    this.chooseAmong(i, few.map(k => least + k), few.map(row), row(count));
  }

  /** By position: what leads there, if not the current one */
  private readonly origins = new Map<u32, Leg>();

  /** The last is also for all beyond it. False if it takes tests, and `mayTest` is false. */
  private goByRow(i: () => i32, rows: u32[], mayTest: boolean, wereTests = false): boolean {
    const numbered = (numbers: int[], rep: Rep = Rep.Int): i32 => this.numberOfRow(i(), numbers, rep);
    const [all, turns] = [[...new Set<u32>(rows)], rows.filter((to, k) => k > 0 && to !== rows[k - 1]).length];
    if (turns > 2 && this.isInTable(rows, numbered)) return true;
    if (!mayTest) return false;
    const most = wereTests || rows.length > 4 * rows.filter(to => to !== rows.at(-1)).length ? MANY_WAYS : FEW_WAYS;
    const areFew = turns > 4 && turns >= 2 * all.length && all.length <= most;
    this.goByTests(areFew ? numbered(rows.map<int>(to => all.indexOf(to))) : i(), areFew ? all : rows, most, () => {});
    return true;
  }

  /** `most`: of ways that are told apart by tests */
  private goByTests(i: i32, rows: u32[], most: u16, enter: (to: u32) => void): void {
    g.unit[8 * this.add(K.Table, Rep.None, i) + 5] = most;
    const [from, leg, epochs, blocks] = [this.block, this.leg, this.epochs.slice(), new Map<u32, i32>()];
    for (const [k, to] of rows.entries()) {
      g.ways[from].push(blocks.get(to) ?? -1);
      if (blocks.has(to)) continue;
      blocks.set(to, g.blocks);
      this.epochs.set(epochs);
      this.leg = this.origins.get(to) ?? leg;
      enter(to);
      this.wayTo(from, k, to);
    }
    this.leg = leg;
  }

  private legAhead(from: Leg, to: u32): Leg | null {
    const it = this.frame.course.next(from, to | 0);
    return it !== null && it.round === null && it.order > from.order ? it : null;
  }

  /** Comparisons of a register with constants, each where the one before has failed. False if there are too few. */
  goesByChain(areInts: boolean): boolean {
    const { code, course, notes } = this.frame, ops = code.ops;
    const [r, x, first] = [this.unit(1), this.get(1), areInts ? Op.JStrictEqI : Op.JStrictEqK];
    const isLink = (at: u32): boolean => (opAt(code, at) === first || opAt(code, at) === first + 1) && ops[at + 1] === r;
    const missed = (at: u32): u32 => (opAt(code, at) === first ? at + 5 : wide(ops, at + 3)) >>> 0;
    if (!isLink(missed(this.pc)) || !this.isOpenAmong(x, areInts ? Seen.Number : Seen.Text)) return false;
    const [numbers, texts, rows]: [int[], string[], u32[]] = [[], [], []];
    let [at, leg] = [this.pc, this.leg];
    this.origins.clear();
    const leadsTo = (to: u32): boolean => course.next(this.origins.get(to) ?? leg, to | 0) === course.next(leg, to | 0);
    while (isLink(at) && rows.length < E.MOST_CASES) {
      const key = areInts ? "" : code.constants[ops[at + 2]], hit = opAt(code, at) === first ? wide(ops, at + 3) : (at + 5) >>> 0;
      const next = this.legAhead(leg, missed(at));
      if (next === null || !leadsTo(hit) || !leadsTo(missed(at)) || typeof key !== "string" || key.length > 64 || key.includes("\n")) break;
      numbers.push((ops[at + 2] << 16) >> 16);
      texts.push(key);
      rows.push(hit);
      this.origins.set(hit, leg).set(missed(at), leg);
      [at, leg] = [missed(at), next];
    }
    rows.push(at);
    const count = numbers.length;
    if (!areInts && count >= 5 && notes.texts.get(this.pc)?.all.length !== count) notes.texts.set(this.pc, new E.Texts(texts));
    const isDone = areInts
      ? count >= 4 && this.goByNumber(() => this.wholeOrLeast(x, 1), numbers, rows, 6)
      : count >= 5 && this.goByText(notes.texts.get(this.pc)!, rows, 8);
    this.origins.clear();
    return isDone;
  }

  private isOpenAmong(x: i32, kinds: int): boolean {
    return !g.isConstant(x) && g.op[x] !== K.TypeOf && (g.rep[x] === Rep.Value || g.rep[x] === Rep.Int) && (this.kinds(x) & kinds) !== 0;
  }

  /** `targets`: one for each key, and one for all else */
  private goByNumber(i: () => i32, keys: int[], targets: u32[], fewest: int): boolean {
    const [least, most, rows] = [Math.min(...keys) | 0, Math.max(...keys) | 0, [] as u32[]];
    if (keys.length === 0 || most - least > Math.min(24 * keys.length + 128, 1000)) return false;
    for (let key = least; key <= most + 1; key++) rows.push(keys.includes(key) ? targets[keys.indexOf(key)] : targets[targets.length - 1]);
    return this.goByRow(() => this.less(i(), least), rows, keys.length >= fewest, fewest > 0);
  }

  private goByText(texts: E.Texts, rows: u32[], fewest: int): boolean {
    const [given, count, r] = [this.get(1), texts.all.length, this.unit(1)], unit = this.onlyUnit(given);
    if (unit !== 0) {
      const single = texts.all.map<int>((it, k) => (it.length === 1 ? k : -1)).filter(k => k >= 0);
      const targets = [...single, count].map<u32>(k => rows[k]);
      return this.goByNumber(() => unit, single.map<int>(k => texts.all[k].charCodeAt(0)), targets, fewest);
    }
    const numbered = (numbers: int[], rep: Rep = Rep.Int): i32 => this.numberOfText(given, 1, texts, numbers, rep);
    if (this.isInTable(rows, numbered)) return true;
    if (count < fewest) return false;
    const all = [...new Set<u32>(rows)], isOnly = (to: u32): boolean => rows.indexOf(to) === rows.lastIndexOf(to) && to !== rows[count];
    const enter = (to: u32): void => this.put(r, isOnly(to) ? this.constant(texts.all[rows.indexOf(to)]) : given);
    this.goByTests(numbered(rows.map<int>(to => all.indexOf(to))), all, MANY_WAYS, enter);
    return true;
  }

  /** What the instruction loads, if that is all it does. Else 0. */
  private constantLoaded(pc: u32): i32 {
    const { code } = this.frame, op = opAt(code, pc), unit = code.ops[pc + 2];
    if (op === Op.LoadI || op === Op.LoadK) return this.constant(op === Op.LoadI ? (unit << 16) >> 16 : code.constants[unit]);
    if (op === Op.LoadTrue || op === Op.LoadFalse) return this.constant(op === Op.LoadTrue);
    return op === Op.LoadUndefined ? this.nothing : op === Op.LoadNull ? this.constant(null) : 0;
  }

  /** The ways only differ in a constant that is returned, or with which they meet again. False if that is not so. */
  private isInTable(rows: u32[], numbered: (numbers: int[], rep: Rep) => i32): boolean {
    const f = this.frame, { code, course } = f, ops = code.ops, [loaded, leg] = [new Map<u32, i32>(), this.leg];
    let [into, meeting, via, lands]: [int, int, Leg | null, Leg | null] = [-1, -2, null, null];
    for (const to of new Set<u32>(rows)) {
      let [at, it] = [to, this.legAhead(this.origins.get(to) ?? leg, to)];
      while (it !== null && opAt(code, at) === Op.Jump) it = this.legAhead(it, (at = wide(ops, at + 1)));
      if (it === null) return false;
      const first = at === meeting ? 0 : this.constantLoaded(at);
      const next = first === 0 ? at : (at + sizeAt(code, at)) >>> 0, op = opAt(code, next);
      const isGiven = op === Op.Return && (first !== 0 ? ops[next + 1] === ops[at + 1] : g.isConstant(f.values[ops[next + 1]]));
      const where = at === meeting ? at : isGiven || op === Op.ReturnUndefined ? -1 : op === Op.Jump ? wide(ops, next + 1) : next;
      if ((meeting !== -2 && where !== meeting) || (where >= 0 && course.terrain.isLabel[where] === 0)) return false;
      meeting = where;
      loaded.set(to, where >= 0 ? first : !isGiven ? this.nothing : first || f.values[ops[next + 1]]);
      if (where < 0) continue;
      const there = first === 0 ? it : course.next(it, where | 0);
      if (there === null || there !== (lands ??= there) || (first !== 0 && into >= 0 && into !== ops[at + 1])) return false;
      if (first !== 0) [into, via] = [ops[at + 1], it];
    }
    if (meeting >= 0 && via === null) return false;
    const values = rows.map<i32>(to => loaded.get(to)! || f.values[into]), all = [...new Set<i32>(values)];
    if (all.length > 255 || !all.every(n => g.isConstant(n) && !this.is(n, E.TDZ))) return false;
    this.settle(this.pc);
    const n = all.length === 1 ? all[0] : this.oneOf(values, all, numbered);
    if (meeting < 0) return this.finish(n), true;
    this.put(into, n);
    this.leg = via!;
    this.jump(meeting >>> 0);
    this.leg = leg;
    return true;
  }

  private oneOf(values: i32[], all: i32[], numbered: (numbers: int[], rep: Rep) => i32): i32 {
    const [least, most] = [Math.min(...all.map<number>(n => g.low[n])), Math.max(...all.map<number>(n => g.low[n]))];
    if (all.every(n => g.rep[n] === Rep.Bool)) return this.range(numbered(values.map<int>(n => g.low[n]), Rep.Bool), 0, 1);
    if (all.every(n => g.rep[n] === Rep.Int) && most - least < 256) {
      const by = least >= 0 && most < 256 ? 0 : least | 0;
      const n = this.range(numbered(values.map<int>(it => g.low[it] - by), Rep.Int), least - by, most - by);
      return by === 0 ? n : this.range(this.compute(K.AddWrap, Rep.Int, n, this.constant(by)), least, most);
    }
    const list = all.map<JS>(n => g.constantIn(n));
    const i = this.range(numbered(values.map<int>(n => all.indexOf(n)), Rep.Int), 0, all.length - 1);
    const n = this.compute(K.GetAt, Rep.Value, this.constant(this.ownList(list.map<JS | Empty>(v => v))), i, Heap.Nothing, Why.Bounds);
    g.can[n] = list.reduce<int>((kinds, v) => kinds | (v instanceof E.JSObject ? Seen.Object : kindOf(v)), 0);
    return this.seen(n, list[0]);
  }

  /** In place of the tests that follow. False if these are as good. */
  pick(c: E.Cache): boolean {
    const [code, pc, given, count] = [this.frame.code, this.pc, this.get(1), this.unit(3)];
    if (!this.isOpenAmong(given, Seen.Text)) return false;
    this.wantsAtom(given);
    const rows: u32[] = [];
    for (let k = 0; k <= count; k++) rows.push(k < count ? wide(code.ops, pc + 7 + 5 * k) : (pc + 4 + 5 * k) >>> 0);
    return this.goByText(E.casesIn(c).of, rows, 0);
  }

  /** What the instructions from `JTrue` to `JNeNull` ask. Whether they jump if it holds. */
  asksAbout(op: Op, n: i32): boolean {
    if (op <= Op.JFalse) this.truth(n, 1);
    else if (op <= Op.JNotNullish) this.nullish(n);
    else if (op <= Op.JNotUndefined) this.strictly(n, this.nothing, 1, 0);
    else this.equalsNull(n);
    return ((op - Op.JTrue) & 1) === 0;
  }

  private sortOut(n: i32): void {
    const f = this.frame, parts: i32[] = [];
    for (const key of !this.isUnsettled && this.op === Op.Return ? ["done", "value"] : []) {
      parts.push(this.getKnown(n, key as E.Key));
      this.set(1, n);
    }
    const [done, value] = [parts.at(0) ?? 0, parts.at(1) ?? 0];
    if (done === 0 || value === 0) return void (f.open = this.give(n, f.open));
    this.truth(done, 0);
    this.eachWay(holds => void (holds ? (f.otherwise = this.give(this.nothing, f.otherwise)) : (f.returns = this.give(value, f.returns))));
  }

  private decide(n: i32, by: Frame): void {
    const nots = this.frame.nots;
    if (nots === 0) return this.decideBy(n, by);
    this.truth(n, 0);
    if ((nots & 1) !== 0) this.turn();
    this.eachWay(holds => this.decideBy(this.constant(holds), by));
  }

  private decideBy(n: i32, by: Frame): void {
    const [f, pc, caller] = [this.frame, this.pc, by.caller!];
    const [ops, terrain] = [caller.code.ops, caller.course.terrain];
    const parts = by.reads.map<i32>(read => (this.isUnsettled ? 0 : this.partNamed(n, caller.code.caches[ops[read + 3]].key)));
    if (parts.includes(0)) return void (by.open = this.give(n, by.open));
    const give = (jumps: boolean, result: i32): void => {
      const to = jumps ? wide(ops, by.test + 2) : by.test + 4;
      const isNeeded = terrain.isLive(to, by.into) || by.reads.some(read => terrain.isLive(to, ops[read + 1]));
      const it = !isNeeded ? this.nothing : g.rep[n] === Rep.Bool && by.asksForTruth ? this.constant(by.truthIf(jumps)) : result;
      if (jumps) by.returns = this.give(it, by.returns);
      else by.otherwise = this.give(it, by.otherwise);
    };
    const registers = [by.into, ...by.reads.map<int>(read => ops[read + 1])], were = registers.map<i32>(r => caller.values[r]);
    this.frame = caller;
    for (const [i, r] of registers.entries()) caller.values[r] = i === 0 ? n : parts[i - 1];
    this.at(by.test);
    if (!this.asksAbout(opAt(caller.code, by.test), caller.values[ops[by.test + 1]])) this.turn();
    for (const [i, r] of registers.entries()) caller.values[r] = were[i];
    this.frame = f;
    this.at(pc);
    const asked = this.test === 0 ? 0 : this.left;
    this.eachWay((jumps, _, left) => give(jumps, asked === n ? left : n));
  }

  private asWanted(n: i32): i32 {
    const [wanted, seen] = [this.frame.wanted, g.sample[n]];
    if (wanted <= Rep.Value || this.op !== Op.Return || !this.mayBeTaken(n) || this.isCrossing(this.pc)) return n;
    if (typeof seen === "number" && !Number.isInteger(seen)) return this.takenOnTheWay(n, Rep.Real);
    return wanted === Rep.Int && (seen === EMPTY || kindOf(g.constantIn(n)) === Seen.Int) ? this.takenOnTheWay(n, Rep.Int) : n;
  }

  finish(n: i32, isLast = false): void {
    const f = this.frame;
    if (f.tested !== null) return this.decide(n, f.tested);
    if (f.sorts) return this.sortOut(n);
    const isAtEnd = isLast && this.isOnce && this.leg.order === this.lastLeg && this.block === g.blocks - 1;
    if (f.caller !== null && isAtEnd && f.returns + f.keptAt + f.later.size + this.loops.length === 0) {
      [f.endsIn, f.result, this.block] = [this.block, n, -1];
      return;
    }
    if (f.caller !== null) return void (f.returns = this.give(f.keptAt === 0 ? this.asWanted(n) : this.nothing, f.returns));
    this.mayLeave = opAt(f.code, this.pc) === Op.Return;
    f.notes.returned |= this.kinds(n);
    const value = this.value(n);
    this.mayLeave = false;
    this.add(K.Return, Rep.None, value);
    this.block = -1;
  }
}
