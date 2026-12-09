"use dough";
import { lap } from "./clock.ts";
import { getenv } from "dough";
import { Tracer } from "./habits.ts";
import { ENTRY, Head, OTHER_CASES, Step, SURE } from "./flow.ts";
import { B, Block, Fn, Ins, Op, Place, PK, Proj, Var } from "./ir.ts";
import { GROWS, IS_BETWEEN, Loaded, Memory, rememberAtMost, Unmade, time } from "./memory.ts";
import { Abs, Answer } from "./residual.ts";
import { MARKED } from "./stages.ts";
import { areBorneOut, Claim, knowsLess, unsteady } from "./steady.ts";
import { Anchor, doubts, Evaluator, FORM, Form, Shortage, Site, State, tightenCopies, Way, World } from "./specialize.ts";
import { Subject } from "./template.ts";
import { ClassInfo, TK, Type, Types } from "./types.ts";
import { areMoved, excess, How, isSameValue, misfit, misnomer, recallsLess, Turn } from "./waiting.ts";

let MOST_VERSIONS: int = 4;
/** In instructions of the program, of all the copies of a loop. */
const ROOM_FOR_FORMS = Number(getenv("DOUGH_FORMS") ?? 120) | 0;
/** What has been written so far: functions, instructions of the program, and those up to the last time that a function was begun. */
export const effort = { passes: 0, steps: 0, before: 0 };

const MOST_THRIFT = 5;
let MOST_FORGOTTEN: int = Number(getenv("DOUGH_FORGOTTEN") ?? 10) | 0;
let MOST_APART: int = Number(getenv("DOUGH_APART") ?? 12) | 0;
let DETOURS: int = Number(getenv("DOUGH_DETOURS") ?? 150) | 0;
let BUDGET: int = Number(getenv("DOUGH_BUDGET") ?? 4000) | 0;
let MOST_PASSES: int = 12;
/** Of single loops. */
let MOST_RETRIES: int = 40;
/** All that is left in the blocks of a failed attempt. */
const VOID = new Ins(Op.Nop, 0);

/** What holds them all. The first two kinds are the numbers. */
export function typeOfKinds(ts: Types, kinds: Type[], seen: int): Type {
  if (seen === 3) return ts.f64;
  const all = kinds.filter((_, i) => (seen & (1 << i)) !== 0);
  if (all.length === 1) return all[0].isSingleton() ? ts.any : all[0];
  for (let c = all.at(0)?.cls ?? null; c !== null; c = c.base) {
    const above = c;
    if (all.every(t => t.cls?.extendsClass(above) === true)) return c.type!;
  }
  return ts.any;
}

/** So many values live on for the sake of an `Anchor`. */
let MOST_KEPT: int = 4;

/** For tests: small programs get to the limits. Each digit of `choice` to the base of 3 is for one of them. */
export function tighten(choice: int): void {
  let left = Math.abs(choice) * 3;
  const less = (usual: int, small: int, least: int): int => [usual, small, least][0 + ((left = 0 + Math.trunc(left / 3)) % 3)];
  MOST_VERSIONS = less(MOST_VERSIONS, 2, 1);
  MOST_FORGOTTEN = less(MOST_FORGOTTEN, 100, 1);
  MOST_APART = less(MOST_APART, 100, 1);
  DETOURS = less(DETOURS, 2000, 0);
  BUDGET = less(BUDGET, 40000, 400);
  MOST_PASSES = less(MOST_PASSES, 3, 1);
  MOST_RETRIES = less(MOST_RETRIES, 3, 0);
  MOST_KEPT = less(MOST_KEPT, 40, 0);
  rememberAtMost(less(100, 12, 3));
  tightenCopies(less);
}

class Arrival {
  constructor(
    readonly from: Block,
    readonly registers: Gc<(Abs | null)[]>,
    readonly memory: Memory,
    /** From the interpreter. */
    readonly isForeign: boolean,
    readonly anchor: Anchor | null = null,
  ) {}

  /** Before objects got other names */
  was: Arrival | null = null;
  /** It has come a way that the profile does not know. */
  isAstray = false;
  /** How many instructions of the usual way it has gone through by itself. */
  apart = 0;

  uses(v: Var): boolean {
    const is = (a: Abs | null): boolean => a?.v === v || a?.origin === v;
    return this.registers.some(is) || this.memory.unmade.some(u => u.parts.some(is)) || this.memory.loaded.some(l => l.origin === v || is(l.value));
  }

  copy(): Arrival {
    const a = new Arrival(this.from, this.registers.slice(), this.memory.copy(), this.isForeign, this.anchor);
    a.isAstray = this.isAstray;
    a.apart = this.apart;
    return a;
  }
}

/** As it was before a loop was written. */
class Kept {
  private readonly arrival: Arrival;
  private readonly size: int;
  private readonly noted: int;
  private readonly isCold: boolean;
  constructor(
    private readonly point: Point,
    a: Arrival,
    private readonly isLate: boolean,
    private readonly turns: Gc<Turn[]>,
  ) {
    this.arrival = a.copy();
    this.size = a.from.ins.length;
    this.noted = turns.length;
    this.isCold = a.from.cold;
  }

  restore(): void {
    this.arrival.from.ins.length = this.size;
    this.turns.length = this.noted;
    this.arrival.from.cold = this.isCold;
    if (this.isLate) this.point.late.push(this.arrival.copy());
    else this.point.waiting.push(this.arrival.copy());
  }
}

/** A loop that is being written, and what it takes to begin it anew. */
class Attempt {
  readonly kept: Kept[] = [];
  /** What has come round the loops around it. */
  readonly rounds: Gc<(Type | null)[]>[] = [];
  /** See `sizes`. */
  sizes: int[] = [];
  constructor(
    readonly point: Point,
    readonly first: int,
    readonly last: int,
  ) {}
}

/** A part of an object that is not made yet, which is not the same all ways in. */
class Carried {
  constructor(
    readonly object: Var,
    readonly part: int,
    readonly home: Var,
  ) {}
}

/** A number in memory that depends on the way. */
class Held {
  constructor(
    readonly note: Loaded,
    readonly home: Var,
  ) {}
}

const MOST_HELD = 8;

class Version {
  readonly held: Held[] = [];
  /** The registers in which a loop puts one object that is not made in the place of another. */
  replaced: int[] = [];
  large: boolean[] = [];
  readonly carried: Carried[] = [];
  /** Of the objects that are not made yet. */
  readonly names = new Map<Var, string>();
  /** Under which the loop has taken them for granted. */
  readonly namesOfLoads = new Map<Loaded, string>();
  readonly namesOfMarks = new Map<Var, string>();
  constructor(
    readonly block: Block,
    /** Null for what is dead. */
    readonly types: (Type | null)[],
    /** The values that are the same whichever way it is entered. */
    readonly kept: (Abs | null)[],
    readonly memory: Memory,
    readonly point: Point,
  ) {}
}

const VARIANTS = 4;

/** An instruction of the program, in one world. */
class Point {
  waiting: Arrival[] = [];
  /** Those that have gone astray in the copy of the loop that is sure of its indices. They have no say in what the other copy assumes. */
  late: Arrival[] = [];
  versions: Version[] = [];
  isDone = false;
  /** There is an `Attempt` for it, which has taken too much for granted, or too little. */
  isTried = false;
  hasFailed = false;
  index = 0;
  /** What comes round the loop. */
  round: (Type | null)[] = [];
  // These last from pass to pass.
  assumed: (Type | null)[] = [];
  readonly settled = new Set<int>();
  /** They get remainders. True while they are taken to start like that. */
  readonly rests = new Map<int, boolean>();
  /** What is known of memory before the loop, but not after a round. */
  readonly lost = new Set<string>();
  /** The parts of objects that change from round to round. */
  readonly changing = new Map<string, Type>();
  /** The numbers in memory that do. */
  readonly turning = new Map<string, Type>();
  isShared = false;
  /** The loop tests the promises, and does nothing that could break them. */
  asksFirst = false;
  hasAsked = false;
  /** The loop is so long that it takes more time to try it again than what is known at its start is worth. */
  isLong = false;
  begunAt: int = 0;

  begin(): void {
    this.waiting = [];
    this.late = [];
    this.versions = [];
    this.round = [];
    this.isDone = this.isTried = this.hasFailed = false;
  }
}

/** Decides what is known of the registers where paths meet. */
export class Specializer extends Evaluator {
  /** By world and slot, those that have been needed. */
  private readonly points = new Map<int, Point>();
  private cursor = 0;
  private again = false;
  private givesUp = false;
  private isFirstRound = false;
  private round = 0;
  private otherCase = 0;
  private first: Block | null = null;
  private readonly found = new Set<int>();
  private readonly unseen: int[] = [];
  /** By bit of what a profile has seen. */
  private readonly kinds: Gc<Type[]> = this.subject.kindsOfValues();
  /** The built-in functions that can be run in place, by name. */
  builtins: Gc<Map<string, Gc<ClassInfo[]>>> = new Map<string, Gc<ClassInfo[]>>();
  private readonly parts = new Map<string, Specializer>();

  closuresNamed(name: string): ClassInfo[] {
    return this.builtins.get(name)?.slice() ?? [];
  }

  classOfKinds(kinds: int): Type | null {
    const t = kinds === 0 || (kinds & (kinds - 1)) !== 0 ? null : this.kinds[31 - Math.clz32(kinds)];
    return t !== null && t.kind === TK.Class && (t.cls!.subs.length === 0 || kinds >> this.subject.firstExactKind() !== 0) ? t : null;
  }

  typeOfResult(pc: int): Type {
    return typeOfKinds(this.ts, this.kinds.slice(), this.subject.usual(pc));
  }

  typeForKinds(kinds: int): Type {
    return (kinds & (kinds - 1)) === 0 ? this.kinds[31 - Math.clz32(kinds)] : typeOfKinds(this.ts, this.kinds.slice(), kinds);
  }

  kindsIn(kinds: int, type: Type): int {
    let found = 0;
    for (let i = 0; i < this.kinds.length; i++) if ((kinds & (1 << i)) !== 0 && this.decide(this.kinds[i], type) === Answer.Yes) found |= 1 << i;
    return found;
  }

  private another(subject: Subject): Specializer {
    const made = new Specializer(this.p, this.facts, this.t, subject);
    made.builtins = this.builtins;
    return made;
  }

  private study(callee: Subject): void {
    if (callee.flow === null) this.another(callee).discover(new Fn(-1, "", this.fn.module, 0));
  }

  headOf(callee: Subject): Head | null {
    if (callee.field("isPlain") === 0) return null;
    this.study(callee);
    return callee.flow!.head();
  }

  inline(callee: Subject, site: Site, form: Form): Block {
    this.study(callee);
    const key = this.s.start + ":" + callee.field("id") + (site.head === null ? ":" : "/") + form + ":" + [...site.params, ...site.given].map(a => this.widened(a.v.type).id).join();
    let part = this.parts.get(key);
    if (part === undefined) {
      part = this.another(callee);
      this.parts.set(key, part);
    }
    part.site = site;
    part.form = form;
    part.converge(this.fn);
    this.included.push(part);
    return part.entry;
  }

  private included: Specializer[] = [];

  /** All whose code is in the copy. */
  subjects(into: Set<Subject>): void {
    into.add(this.subject);
    for (const part of this.included) part.subjects(into);
  }

  private announce(): void {
    if (this.form !== Form.General) for (const pc of this.handovers) this.subject.handovers.add(pc);
    for (const part of this.included) part.announce();
  }

  expected(kinds: int, type: Type): Answer {
    let all = kinds !== 0;
    let none = true;
    for (let i = 0; i < this.kinds.length; i++) {
      if ((kinds & (1 << i)) === 0) continue;
      const answer = this.kinds[i].kind === TK.F64 && type.kind === TK.Int && this.fitsI32(type) ? Answer.No : this.decide(this.kinds[i], type);
      all &&= answer === Answer.Yes;
      none &&= answer === Answer.No || (answer === Answer.Maybe && (i >= this.subject.firstExactKind() || this.kinds.includes(type)));
    }
    return all ? Answer.Yes : none ? Answer.No : Answer.Maybe;
  }

  private pointAt(index: int): Point {
    let p = this.points.get(index);
    if (p === undefined) this.points.set(index, (p = new Point()));
    p.index = index;
    return p;
  }

  /** `round` is -1 for the loop itself. */
  private indexOf(world: World, pc: int, round: int, otherCase: int): int {
    const step = this.flow.step(pc);
    return (world + this.variant) * this.flow.slots.length + (round >= 0 ? step.firstSlots[round] : otherCase > 0 ? step.otherSlots[otherCase - 1] : step.slot);
  }

  arrive(s: State, pc: int, isAgain: boolean = false): void {
    if (this.discovers) {
      if (s.start >= ENTRY) this.flow.link(s.start, pc, s.written.slice());
      if (s.start >= 0) this.tracer!.goes(s.pc.v, s.writtenAs);
      this.find(pc);
      return this.trap("");
    }
    if (this.form === Form.Wrapper) return this.passOn(s);
    if (s.start === ENTRY && !isAgain && this.site === null && (this.form === Form.Whole || this.form === Form.Direct) && this.subject.field("isSampled") !== 0) this.giveWayIfAsked(s);
    if (s.start === ENTRY && !isAgain && this.site === null && this.form === Form.Direct && !this.subject.isGivenUp) this.askForNeeds(s);
    if (this.decides(s, pc)) return this.byKind(s, pc);
    const live = this.flow.step(pc).live;
    if (s.start >= 0 && s.registers.some((a, r) => a === null && live[r] !== 0 && !this.isResident(r))) throw new Error(`Register ${s.registers.findIndex((a, r) => a === null && live[r] !== 0)} of ${this.fn.name} was taken to be written from ${s.start} to ${pc} by ${this.subject.unit(s.start) & 0xff}`);
    if (this.piece !== null) this.writeThrough(s, pc);
    const isCold = this.subject.isGivenUp || (this.subject.isProfiled() && !this.subject.wasExecuted(pc)) || this.piece?.has(pc) === false || this.skips(s, pc);
    if (this.mayStray(s, pc, isCold)) return pc === s.start && !s.hasActed ? this.tryLater(s, pc) : this.stray(s, pc);
    const head = isCold || s.world === World.Anything ? null : (this.site?.head ?? null);
    if (head !== null && !head.last.has(pc) && s.start >= 0 && s.hasEffects) {
      if (this.cur.cold) return this.handOver(s, pc);
      this.flow.dropHead();
      (this.root() as Specializer).again = true;
      return this.trap("");
    }
    if (head !== null && !head.steps.has(pc)) return this.callAfterAll(s, pc);
    if (this.subject.isProfiled() && !this.root().ways.has(this.cur)) this.root().ways.set(this.cur, new Way(this.flow.step(s.start), pc, this.flow.share(this.flow.step(s.start), pc)));
    if (!isCold && s.world !== World.Anything && s.start === ENTRY && pc === 0) this.cutGiven(s);
    if (!isCold && s.world !== World.Anything) this.narrowFor(s, pc);
    const registers: Gc<(Abs | null)[]> = s.registers.map((a, r) => (live[r] === 0 ? null : this.isResident(r) ? a : (a ?? this.only(this.ts.undef))));
    if (s.memory.hasObjects()) s.memory.prune(registers.slice(), v => this.isOuter(v));
    const isForeign = (this.form === Form.Reentry || ((this.form === Form.Resumed || this.form === Form.General) && pc !== 0)) && s.start === ENTRY;
    if (this.form !== Form.General && (isCold || s.world === World.Anything)) return this.handOver(s, pc);
    const loop = s.world === World.Integers ? this.flow.step(pc).peeled : null;
    const round = isForeign && loop !== null ? loop.firstSlots.length - 1 : this.roundAt(s, loop, pc);
    if (loop?.pc === pc && loop!.otherSlots.length === SURE && s.isFirstRound && round < 0) {
      const [sure, unsure] = [this.block(false), this.block(false)];
      const choice = this.emit(Op.Prim, this.ts.bool, null, null);
      choice.name = "staysInside";
      this.branch(choice.dst!, sure, unsure);
      this.reach(new Arrival(sure, registers, s.memory.copy(), false), s.world, pc, -1, SURE);
      this.cur = unsure;
    }
    const a = new Arrival(this.cur, registers, s.memory, isForeign, s.anchor);
    this.reach(isForeign && loop !== null ? this.askedForLarge(a, loop.pc, pc) : a, s.world, pc, round, loop === null ? 0 : s.otherCase);
  }

  private askedForLarge(a: Arrival, loop: int, pc: int): Arrival {
    const types = a.registers.map((v, r) => (v?.v.type.kind === TK.Any && !this.givesUp && this.goesRoundLarge(loop, r) ? this.large() : null));
    if (types.every(t => t === null)) return a;
    const sure = this.checked(a, types, false, World.Anything, pc);
    for (const [r, t] of types.entries()) if (t !== null) sure.registers[r]!.isLarge = true;
    return new Arrival(sure.from, sure.registers, sure.memory, true, a.anchor);
  }

  /** A loop in a loop ends with its first test, which it has never done. The copy that the interpreter comes back to does not count on that. */
  private skips(s: State, pc: int): boolean {
    const matters = (this.flow.step(pc).isInLoop || this.site?.isInLoop === true) && this.root().form !== Form.Reentry && this.form !== Form.Resumed;
    const from = s.start < 0 || s.from >= 0 || !matters ? null : this.flow.step(s.start).peeled;
    if (from === null || !s.isFirstRound || s.round !== 0 || s.start < from.pc || this.flow.step(pc).peeled === from) return false;
    return from.before.some(b => b.peeled === from && b.pc < from.pc) && from.before.every(b => b.peeled === from || this.subject.comesBackAfter(b.pc));
  }

  private mayStray(s: State, pc: int, isCold: boolean): boolean {
    if (!(isCold || s.isAstray || s.world === World.Anything) || !(this.root() as Specializer).isLenient || this.form === Form.General || this.form === Form.Resumed) return false;
    const startsOver = pc === s.start && !s.hasActed;
    return s.start >= 0 && (!startsOver || (!s.isTriedAgain && this.subject.onlyTests(pc))) && this.piece === null && this.site?.head == null && this.subject.isProfiled() && !this.subject.isGivenUp && !this.givesUp && (!isCold || this.subject.isCheap(pc));
  }

  private stray(s: State, pc: int): void {
    const step = this.flow.step(pc);
    s.world = World.Integers;
    this.cur.cold = true;
    this.narrowFor(s, pc);
    const registers: Gc<(Abs | null)[]> = s.registers.map((a, r) => (step.live[r] === 0 ? null : (a ?? this.only(this.ts.undef))));
    if (s.memory.hasObjects()) s.memory.prune(registers.slice(), v => this.isOuter(v));
    const round = this.roundAt(s, step.peeled, pc);
    const a = new Arrival(this.cur, registers, s.memory, false, s.anchor);
    const changesCopy = step.peeled === step && round < 0 && s.otherCase > OTHER_CASES;
    const p = this.pointAt(this.indexOf(s.world, pc, round, step.peeled === null ? 0 : changesCopy ? (s.otherCase - OTHER_CASES) % (SURE - OTHER_CASES) : s.otherCase));
    a.isAstray = true;
    a.apart = s.apart;
    if (p.isDone) this.comeBack(a, p, pc);
    else if (changesCopy && p.waiting.length > 0) this.delay(a, p);
    else if (step.isHeader && round < 0) this.turnAway(a, pc);
    else this.reach(a, s.world, pc, round, step.peeled === null ? 0 : s.otherCase);
  }

  private delay(a: Arrival, p: Point): void {
    p.late.push(a);
    if (this.attempts.length > 0) this.delayed.push(p);
  }

  /** Where the instruction that is being written has not found what it expected. */
  private failures: Arrival[] = [];

  private tryLater(s: State, pc: int): void {
    const live = this.flow.step(pc).live;
    const registers: Gc<(Abs | null)[]> = s.registers.map((a, r) => (live[r] === 0 ? null : (a ?? this.only(this.ts.undef))));
    if (s.memory.hasObjects()) s.memory.prune(registers.slice(), v => this.isOuter(v));
    const a = new Arrival(this.cur, registers, s.memory, false, s.anchor);
    a.apart = s.apart;
    this.failures.push(a);
  }

  private turnAway(a: Arrival, pc: int): void {
    this.handOverFrom(a.from, a, pc);
  }

  private canBe(a: Arrival, types: (Type | null)[]): boolean {
    return types.every((t, r) => t === null || this.fits(this.typeOf(a, r)!, t) || this.canAsk(this.typeOf(a, r)!, t));
  }

  /** The usual ways through the loop leave alone what it knows. */
  isInCalmLoop(pc: int): boolean {
    const header = this.flow.loopsAround(pc).at(-1);
    if (header === undefined) return this.site?.isCalm === true;
    return this.points.get(this.indexOf(World.Integers, header, -1, this.flow.step(header).peeled === null ? 0 : this.otherCase))?.lost.has("clear") !== true;
  }

  /** It has called something, so the loop would have to forget what it knows. */
  private disturbs(astray: Arrival, since: int, pc: int): boolean {
    return astray.memory.calledAt > since && this.subject.isHot(pc, this.site?.share ?? 1) && this.isInCalmLoop(pc);
  }

  /** Into a loop, if that goes on as it is. */
  private comeBack(astray: Arrival, p: Point, pc: int): void {
    const v = this.flow.step(pc).isHeader ? p.versions.find(each => this.canBe(astray, each.types)) : undefined;
    if (v === undefined || this.disturbs(astray, p.begunAt, pc)) return this.turnAway(astray, pc);
    const a = this.unified(this.checked(astray, v.types.slice(), v.memory.clear !== 0, World.Anything, pc), v.kept.slice(), v.memory);
    const trial = new Point();
    if (this.holdsAgain(trial, v, a)) this.enter(a, v);
    else this.turnAway(a.was ?? a, pc);
  }

  /** The types with which it can go on together with `group`, or null if these would lose too much by it. */
  private typesWith(a: Arrival, group: Arrival[], types: (Type | null)[]): (Type | null)[] | null {
    const first = group[0];
    const knows = (x: Abs, y: Abs): boolean => x.lore.callee === y.lore.callee && x.lore.code === y.lore.code && x.lore.native === y.lore.native && x.lore.serial === y.lore.serial && x.lore.number === y.lore.number;
    const nothing = new Abs(first.registers.find(x => x !== null)?.v ?? this.s.pc.v);
    for (let r = 0; r < types.length; r++) {
      const x = first.registers[r];
      if (x !== null && !knows(x, nothing) && group.every(each => knows(each.registers[r]!, x)) && !(knows(a.registers[r]!, x) && a.registers[r]!.origin === x.origin)) return null;
    }
    if (group.some(each => each.memory.unmade.some(u => a.memory.unmadeAs(u.v) === null))) return null;
    const common = this.commonMemory(group);
    const missing = common.loaded.filter(l => a.memory.find(l.origin, l.field, l.index, l.by)?.origin !== l.value.origin).length;
    if (Math.min(missing, a.memory.losses - common.losses) > MOST_FORGOTTEN) return null;
    const wider = types.map((t, r) => {
      if (t?.kind === TK.Class && t.lo > 0 && t.lo < MARKED) return this.withoutMark(t);
      const both = t === null ? null : this.join(t, this.typeOf(a, r)!, true);
      const isAlike = both !== null && (t!.kind === TK.Class ? false : both.kind === t!.kind && (t!.kind !== TK.Int || this.fitsI32(both)));
      if (isAlike || (t?.isNullish() === true && this.isNullable(both!))) return both;
      return t?.kind === TK.Int && this.fitsI32(t) && !this.fits(this.typeOf(a, r)!, t) ? this.ts.i32 : t;
    });
    return this.canBe(a, wider) && wider.every((t, r) => t?.isSingleton() !== true || this.fits(this.typeOf(a, r)!, t)) ? wider : null;
  }

  /** Where the others have an integer, for longer than it could stay apart. */
  private keepsDouble(a: Arrival, types: (Type | null)[], pc: int): boolean {
    return types.some((t, r) => t?.kind === TK.Int && this.typeOf(a, r)!.kind === TK.F64 && !this.flow.endsWithin(pc, r, MOST_APART - a.apart));
  }

  private goOnApart(p: Point, astray: Arrival[], pc: int): void {
    const root = this.root() as Specializer;
    const apart = astray.reduce<int>((most, a) => Math.max(most, a.apart), 0) + (this.subject.wasExecuted(pc) ? 1 : 0);
    if (!this.subject.isCheap(pc) || p.isShared || apart > MOST_APART || --root.detours < 0) {
      for (const a of astray) this.turnAway(a, pc);
      return;
    }
    this.apart = apart;
    this.startAside(astray, World.Integers, pc);
  }

  private startAside(astray: Arrival[], world: World, pc: int): void {
    this.isAstray = true;
    if (astray.length === 1) {
      this.start(astray[0].registers, astray[0].memory, world, pc, astray[0].from, astray[0].anchor);
    } else {
      const group = this.allUnified(astray);
      const types: (Type | null)[] = [];
      for (const a of group) this.merge(types, a, World.Integers);
      this.isAstray = false;
      const v = this.version(new Point(), types, group, () => true, this.commonMemory(group));
      this.commonObjects(group, v, () => null);
      for (const a of group) this.enter(a, v);
      v.block.cold = this.isAstray = true;
      this.startVersion(v, world, pc);
    }
    this.isAstray = false;
  }

  /** How many more instructions may be written for ways that the profile does not know. */
  private detours = 0;
  private apart = 0;

  /** The loops that may have ended by now. */
  private readonly left = new Set<string>();

  private roundAt(s: State, loop: Step | null, pc: int): int {
    const from = this.flow.step(s.from >= 0 ? s.from : s.start).peeled;
    if (from !== loop && from !== null) this.left.add(this.variant + ":" + from.pc);
    if (loop === null || from !== loop) return loop === null ? -1 : 0;
    if (!s.isFirstRound || loop.pc !== pc) return s.isFirstRound ? s.round : -1;
    return s.round + 1 < loop.firstSlots.length && !this.left.has(this.variant + ":" + pc) ? s.round + 1 : -1;
  }

  /** The registers that decide which copy of the rest runs, and their kinds. These copies take the place of the later worlds, which a profile makes needless. */
  private decisive = new Map<int, int>();
  /** The loop before which that is decided. */
  private decidesAt = ENTRY;

  private findDecisive(): void {
    const parameter = this.subject.dependsOn();
    if (parameter >= 0) return void this.decisive.set(parameter, this.subject.wasGiven(parameter));
    for (const [pc, kinds] of this.subject.wavers()) {
      const r = this.subject.unit(pc + 2), loop = this.flow.loopsAround(pc).at(0) ?? pc;
      if (loop === pc || this.flow.step(loop).peeled !== null || this.flow.writtenIn(loop).has(r) || this.decisive.size === 2) continue;
      if (this.decisive.size === 0) this.decidesAt = loop;
      if (loop === this.decidesAt) this.decisive.set(r, kinds);
    }
  }

  private decides(s: State, pc: int): boolean {
    if (this.decisive.size === 0 || s.world !== World.Integers) return false;
    return this.decidesAt === ENTRY ? s.start === ENTRY : pc === this.decidesAt && !this.flow.loopsAround(s.start).includes(pc);
  }

  private byKind(s: State, pc: int): void {
    const all = new Map<int, int>(this.decisive);
    this.decisive.clear();
    this.byKindOf([...all], 0, s, pc);
    this.variant = 0;
    this.decisive = all;
  }

  private byKindOf(left: [int, int][], variant: int, s: State, pc: int): void {
    this.variant = variant;
    if (left.length === 0) return this.arrive(s, pc, true);
    const [r, kinds] = left[0], given = s.registers[r], types = this.kinds.filter((_, i) => (kinds & (1 << i)) !== 0);
    if (given === null) return this.byKindOf(left.slice(1), variant * types.length, s, pc);
    for (let i = 0; i < types.length; i++) {
      const answer = this.decide(given.v.type, types[i]), mine = s.copy();
      if (answer === Answer.Yes) return this.byKindOf(left.slice(1), variant * types.length + i, mine, pc);
      if (answer === Answer.No) continue;
      const test = this.emit(Op.Is, this.ts.bool, given.v, null);
      const [yes, no] = [this.block(false), this.block(false)];
      test.ty = types[i];
      this.branch(test.dst!, yes, no);
      this.cur = yes;
      mine.registers[r] = this.narrowed(given, types[i]).inRegister(r);
      this.byKindOf(left.slice(1), variant * types.length + i, mine, pc);
      this.cur = no;
    }
    this.handOver(s, pc);
  }

  /** Where paths meet, each finds them in memory. */
  private forgetResidents(a: Arrival): void {
    if (this.piece === null) return;
    for (const r of this.piece.resident) a.registers[r] = null;
    if (a.memory.hasObjects()) a.memory.prune(a.registers.slice(), v => this.isOuter(v));
  }

  private find(pc: int): void {
    if (!this.found.has(pc)) this.unseen.push(pc);
    this.found.add(pc);
  }

  private typeOf(a: Arrival, r: int): Type | null {
    const value = a.registers[r];
    return value === null ? null : value.v.type === this.ts.whole ? this.ts.f64 : this.markedType(value, a.memory);
  }

  private merge(into: (Type | null)[], a: Arrival, world: World): void {
    for (let r = 0; r < a.registers.length; r++) {
      const t = this.typeOf(a, r);
      if (into.length <= r) into.push(t);
      else if (t !== null) into[r] = this.givesUp ? this.widest(r) : this.join(into[r]!, t, this.unboxes(into[r]!, t, r, world));
    }
  }

  private unboxes(a: Type, b: Type, r: int, world: World): boolean {
    return world !== World.Anything || (this.form === Form.General && a.isNumber() && b.isNumber() && this.subject.holdsDoubles(r));
  }

  /** What a general copy asks for before it goes into a loop. */
  private expectedIn(p: Point, loop: int, r: int, t: Type, waiting: Arrival[]): Type {
    if (this.form !== Form.General || this.givesUp || p.settled.has(r) || waiting.some(a => a.isForeign) || !this.subject.isBrisk(loop, true)) return t;
    if (t.isNumber()) return this.subject.holdsDoubles(r) ? this.ts.f64 : t;
    const held = t.kind === TK.Any ? this.subject.heldIn(loop, r) : 0;
    return held === 0 ? t : held === 1 ? this.ts.i32 : this.ts.f64;
  }

  private accepts(v: Version, a: Arrival): boolean {
    return v.types.every((t, r) => t === null || this.fits(this.typeOf(a, r)!, t));
  }

  private at(a: Arrival): void {
    this.cur = a.from;
    this.s = new State(this.s.pc, a.memory);
  }

  private enter(a: Arrival, v: Version, door: Block = v.block): void {
    this.at(a);
    if (a.was !== null) for (const u of a.memory.unmade) this.note(u.was, u, u.was!.v === u.v ? How.Restates : How.Changes);
    const read = v.memory.loaded.map(l => (a.memory.loaded.includes(l) ? l.value : a.memory.again(l))), from = a.from.ins.length, homes: Var[] = [], values: Abs[] = [];
    let lacks = recallsLess(a.memory, v.memory, read);
    let why = excess(a.memory, v.memory, read, v.held.map(h => h.home));
    if (a.was !== null) why ||= misnomer(a.was.registers.slice(), a.was.memory, a.registers.slice(), a.memory, v.kept, x => this.isOuter(x));
    if (v.types.some((t, r) => t !== null && (t.isSingleton() || t !== this.withoutMark(t)) && !this.fits(this.typeOf(a, r)!, t))) why = "a type";
    const move = (home: Var, value: Abs): void => {
      this.put(value, home);
      homes.push(home);
      values.push(value);
    };
    for (const h of v.held) move(h.home, a.memory.again(h.note)!);
    for (const c of v.carried) {
      const part = a.memory.unmadeAs(c.object)?.parts[c.part] ?? null;
      if (part !== null) move(c.home, part);
      const u = a.memory.unmadeAs(c.object);
      if (u !== null) this.change(u.with(c.part, new Abs(c.home)), How.Restates);
    }
    for (let r = 0; r < v.types.length; r++) {
      const t = v.types[r];
      if (t !== null && !t.isSingleton() && v.kept[r] === null) move(this.home(r, this.withoutMark(t)), a.registers[r]!);
    }
    this.pin(object => v.memory.unmadeAs(object) === null && v.memory.madeFor(object) === null);
    if (!doubts.recalls && (this.cur !== a.from || !areMoved(this.cur.ins.slice(from), homes, values, this.root().records.standsFor))) why = "a move";
    for (let r = 0; doubts.recalls && r < v.kept.length; r++) {
      const kept = v.kept[r], given = a.registers[r];
      if (kept !== null && given!.v !== kept.v && a.memory.unmadeAs(kept.v) === null && a.memory.unmadeAs(given!.v) === null) this.isStill(this.as(kept, this.widest(r)), given!);
    }
    this.jump(door);
    if (a.memory.hasObjects() || v.memory.hasObjects()) why ||= misfit(a.registers.slice(), a.memory, v.kept, v.memory);
    this.root().trail.doubt(this.cur, why);
    const claims = this.root().records.claims, withdraw = (): boolean => v.point.lost.size < v.point.lost.add("one way in").size;
    lacks ||= v.memory.hasFrame && !a.memory.hasFrame;
    for (let r = 0; r < v.kept.length; r++) {
      const kept = v.kept[r], given = a.registers[r];
      if (kept === null || v.replaced.includes(r)) continue;
      lacks ||= knowsLess(given!, kept);
      if (!isSameValue(given!, kept)) claims.push(new Claim(this.cur, given!.v, kept.v, withdraw));
    }
    if (lacks) claims.push(new Claim(this.cur, null, null, withdraw));
  }

  /** Objects that are not made yet and are where `registers` have such an object go by the name of that. */
  private unified(a: Arrival, registers: (Abs | null)[], first: Memory): Arrival {
    if (a.memory.unmade.length === 0 || first.unmade.length === 0 || a.was !== null || (this.root() as Specializer).makesAll) return a;
    const names = new Map<Var, Abs>();
    const taken = new Set<Var>();
    const work: (Abs | null)[] = [];
    for (let r = 0; r < registers.length; r++) work.push(registers[r], a.registers[r]);
    while (work.length > 0) {
      const y = work.pop() ?? null;
      const x = work.pop() ?? null;
      if (x === null || y === null) continue;
      if (x.lore.tailOf !== null && y.lore.tailOf !== null && names.get(y.lore.tailOf)?.v === x.lore.tailOf) names.set(y.v, x);
      const u = first.unmadeAs(x.v);
      const w = a.memory.unmadeAs(y.v);
      if (u === null || w === null || (u.isSum() && !u.isCall()) || taken.has(x.v) || names.has(y.v)) continue;
      if (x.v !== y.v && (!u.isLike(w) || a.memory.knows(x.v) || a.uses(x.v) || first.knows(y.v) || this.isOuter(x.v) || this.isOuter(y.v))) continue;
      taken.add(x.v);
      if (x.v !== y.v) names.set(y.v, x);
      for (let i = 0; i < u.parts.length && i < w.parts.length; i++) work.push(u.parts[i], w.parts[i]);
    }
    if (names.size === 0) return a;
    const renamed = new Arrival(a.from, a.registers.map(x => x?.renamed(names) ?? null), a.memory.renamed(names), a.isForeign);
    renamed.was = a;
    return renamed;
  }

  private allUnified(group: Arrival[]): Arrival[] {
    return group.map((a, i) => (i === 0 ? a : this.unified(a, group[0].registers.slice(), group[0].memory)));
  }

  /** Decides which objects can wait longer, and which of their parts need a variable. */
  private commonObjects(group: Arrival[], v: Version, typeFor: (u: Unmade, part: int) => Type | null, areAll: boolean = true): void {
    if (!areAll || (this.root() as Specializer).makesAll) return;
    const first = group[0].memory;
    for (let i = 0; i < first.made.length; i += 2) if (group.every(a => a.memory.madeFor(first.made[i]) === first.made[i + 1])) v.memory.made.push(first.made[i], first.made[i + 1]);
    const isStored = (object: Var): boolean => group.some(a => a.registers.some((x, r) => x?.v === object && v.kept[r] === null));
    let waiting = first.unmade.filter(u => !isStored(u.v) && typeFor(u, -1) === null);
    const canWait = (u: Unmade): boolean =>
      group.every(a => {
        const other = a.memory.unmadeAs(u.v);
        const isHeld = a.memory.unmade.some(holder => holder.parts.some((part, i) => part?.v === u.v && (!waiting.some(w => w.v === holder.v) || typeFor(holder, i) !== null)));
        const isApart = (x: Abs): boolean => x.lore.tailOf === null && x.listOf === null && !waiting.some(w => w.v === x.v);
        const agrees = (x: Abs | null, y: Abs | null): boolean => (x === null || y === null ? x === y : x.v === y.v || (isApart(x) && isApart(y)));
        return other !== null && other.isLike(u) && !isHeld && u.parts.every((part, i) => (u.isSum() && !u.isCall() ? part === other.parts[i] : agrees(part, other.parts[i])));
      });
    for (let count = -1; count !== waiting.length; ) {
      count = waiting.length;
      waiting = waiting.filter(canWait);
    }
    for (const u of waiting) {
      const parts = u.parts.map((part, i) => {
        if (part === null) return null;
        const all = group.map(a => a.memory.unmadeAs(u.v)!.parts[i]!);
        const forced = typeFor(u, i);
        if (forced === null && all.every(x => x.v === part.v || (x.isConst() && this.isSame(x, part)))) return all.some(x => knowsLess(x, part)) ? part.untold() : part;
        const home = this.temp(all.reduce<Type>((t, x) => this.joinPart(t, x.v.type, u.typeOf(i)), forced ?? part.v.type));
        home.isSetAgain = true;
        v.carried.push(new Carried(u.v, i, home));
        return new Abs(home);
      });
      v.memory.unmade.push(new Unmade(u.v, u.made, u.site, u.size, parts, u.stage, u.final));
    }
  }

  /** The numbers that loops know where they begin. */
  private readonly holding: Loaded[] = [];

  private bothNumbers(a: Type, b: Type): Type | null {
    const both = a.isNumber() && a.kind === b.kind ? this.join(a, b, true) : null;
    return both?.kind === a.kind ? both : null;
  }

  private canHold(l: Loaded): boolean {
    const declared = l.field === null || l.index < -1 ? null : l.index < 0 ? l.field.type : l.field.type.elem;
    return !l.isStable && l.value.v.type.isNumber() && declared !== null && (declared.isBoxed() || declared === this.ts.i32 || declared === this.ts.f64);
  }

  private hold(group: Arrival[], v: Version, typeFor: (l: Loaded, common: Type) => Type | null): void {
    for (const l of group[0].memory.loaded.filter(each => this.canHold(each))) {
      const common = group.reduce<Type | null>((t, a) => (t === null || a.memory.again(l) === null ? null : this.bothNumbers(t, a.memory.again(l)!.v.type)), l.value.v.type);
      const type = common === null || v.held.length === MOST_HELD ? null : typeFor(l, common);
      if (type === null) continue;
      const note = l.with(new Abs(this.temp(type)));
      note.value.v.isSetAgain = true;
      v.namesOfLoads.set(note, v.namesOfLoads.get(l) ?? "");
      v.memory.loaded = [...v.memory.loaded.filter(each => !each.isWhere(l)), note];
      v.held.push(new Held(note, note.value.v));
    }
  }

  private joinPart(a: Type, b: Type, declared: Type): Type {
    if (!declared.has(TK.Any) || a.has(TK.Empty) || b.has(TK.Empty)) return declared;
    if (a === b || [a, b].every(t => this.isPlain(t) || this.isNullable(t))) return this.join(a, b, true);
    return this.isPlain(a) && !b.isBoxed() ? b : this.isPlain(b) && !a.isBoxed() ? a : this.ts.any;
  }

  private field(of: Var, i: int): Var {
    const f = this.t.path[i];
    const object = this.real(of);
    const ins = this.emit(Op.Load, f.type, null, null);
    ins.place = new Place(object, true, [new Proj(PK.Field, f, null, of.type, f.type)], f.type);
    return ins.dst!;
  }

  /** Into a loop that takes more for granted than is known here. */
  private checked(a: Arrival, types: (Type | null)[], asksFirst: boolean, otherwise: World, pc: int): Arrival {
    this.cur = a.from;
    this.s = new State(this.number(pc), a.memory.copy());
    this.s.memory.keepsMarks = true;
    const known = a.registers.slice();
    let failed: Block | null = null;
    const require = (c: Var): void => {
      const passed = this.block(false);
      this.branch(c, passed, (failed ??= this.block(true)));
      this.cur = passed;
    };
    for (let r = 0; r < known.length; r++) {
      const t = types[r];
      let value = known[r];
      if (t === null || value === null || this.fits(this.typeOf(a, r)!, t)) continue;
      if (t.lo >= MARKED && t !== this.withoutMark(t)) {
        value = known[r] = this.stageRequired(value, t, require).inRegister(r);
        continue;
      }
      if (!this.fits(value.v.type, this.withoutMark(t))) {
        const test = this.emit(Op.Is, this.ts.bool, value.v, null);
        test.ty = this.withoutMark(t);
        require(test.dst!);
        const boxed = value;
        value = known[r] = this.narrowed(value, test.ty).inRegister(r);
        if (t.kind === TK.Int && !this.fitsI32(t)) this.requireNoSign(boxed, value, require);
      }
      if (t === this.withoutMark(t)) continue;
      const after = this.isNullable(value.v.type) ? this.block(false) : null;
      const c = this.isMarked(value, this.field(this.field(after === null ? value.v : this.unlessNothing(value.v, after), 0), 1), t.lo, t.hi);
      if (c.v.type !== this.ts.yes) require(c.v);
      if (after !== null) this.jump(after);
      this.cur = after ?? this.cur;
      this.s.memory.mark(value.origin, t.lo, t.hi);
    }
    if (asksFirst && this.s.memory.clear === 0) require(this.isClear(0, true).v);
    if (asksFirst) this.s.memory.clear = -1;
    this.s.memory.keepsMarks = false;
    const result = new Arrival(this.cur, known, this.s.memory, false);
    if (failed === null) return result;
    if (otherwise !== World.Anything) this.reach(new Arrival(failed, a.registers, a.memory.copy(), false), otherwise, pc, -1, 0);
    else this.handOverFrom(failed, a, pc);
    return result;
  }

  /** -0 has passed for 0. */
  private requireNoSign(boxed: Abs, whole: Abs, require: (c: Var) => void): void {
    const [after, other] = [this.block(false), this.block(false)];
    const test = this.emit(Op.Is, this.ts.bool, boxed.v, null);
    test.ty = this.ts.i32;
    this.branch(test.dst!, after, other);
    this.cur = other;
    require(this.integers(B.Ne, whole.v, this.number(0).v, this.ts.bool, false).v);
    this.jump(after);
    this.cur = after;
  }

  private unlessNothing(v: Var, otherwise: Block): Var {
    const test = this.emit(Op.Is, this.ts.bool, v, null);
    const there = this.block(false);
    test.ty = this.cellIn(v.type);
    this.branch(test.dst!, there, otherwise);
    this.cur = there;
    return this.emit(Op.Conv, test.ty, v, null).dst!;
  }

  /** The value, if it is the same one in all. */
  private common(values: Abs[]): Abs | null {
    const first = values[0];
    if (!values.every(a => a.origin === first.origin) || first.v === first.home) return null;
    const isSame = values.every(a => a.v === first.v);
    const kept = new Abs(isSame ? first.v : first.origin);
    kept.origin = first.origin;
    kept.isBare = true;
    if (isSame && values.every(a => a.boxed === first.boxed && a.whole === first.whole)) {
      kept.boxed = first.boxed;
      kept.whole = first.whole;
      kept.quotientOf = first.quotientOf;
    }
    if (values.every(a => a.lore.callee === first.lore.callee && a.lore.code === first.lore.code && a.lore.native === first.lore.native && a.lore.serial === first.lore.serial && a.lore.number === first.lore.number && a.lore.thing === first.lore.thing)) kept.knowsAs(first);
    return kept;
  }

  private commonMemory(group: Arrival[]): Memory {
    const m = new Memory();
    if (group.every(a => a.memory.position === group[0].memory.position)) m.position = group[0].memory.position;
    m.losses = group.reduce<int>((most, a) => Math.max(most, a.memory.losses), 0);
    m.calledAt = group.reduce<int>((last, a) => Math.max(last, a.memory.calledAt), 0);
    m.hasFrame = group.every(a => a.memory.hasFrame);
    m.isInnermost = group.every(a => a.memory.isInnermost);
    m.isUntouched = group.every(a => a.memory.isUntouched);
    m.clear = group.reduce<int>((bits, a) => bits & a.memory.clear, -1);
    m.upsetAt = group.reduce<int>((last, a) => (a.memory.clear === 0 ? Math.max(last, a.memory.upsetAt) : last), 0);
    const fetched = group[0].memory.fetched;
    for (let i = 0; i < fetched.length; i += 2) if (group.every(a => a.memory.fetchedFor(fetched[i]) === fetched[i + 1])) m.fetched.push(fetched[i], fetched[i + 1]);
    const typed = group[0].memory.typed;
    for (let i = 0; i < typed.length; i += 2) if (group.every(a => a.memory.typedFor(typed[i]) === typed[i + 1])) m.typed.push(typed[i], typed[i + 1]);
    for (const mark of group[0].memory.marks.slice()) {
      const all = group.map(a => a.memory.markOf(mark.origin));
      if (all.includes(null)) continue;
      const low = Math.min(...all.map(x => x!.low));
      const high = Math.max(...all.map(x => x!.high));
      const isDoubtful = all.some(x => x!.isDoubtful);
      if (high < MARKED || (low >= MARKED && (!isDoubtful || this.canDoubt(low, high)))) m.mark(mark.origin, low, high, isDoubtful);
    }
    const places = group.map<int>(() => 0);
    const has = (a: Arrival, i: int, l: Loaded): boolean => {
      const at = a.memory.loaded.indexOf(l, places[i]);
      if (at >= 0) places[i] = at + 1;
      return at >= 0;
    };
    for (const l of group[0].memory.loaded.slice()) {
      if (l.value.isBare && group.every((a, i) => has(a, i, l))) {
        m.note(l);
        continue;
      }
      const all: Abs[] = [];
      for (const a of group) {
        const found = a.memory.find(l.origin, l.field, l.index, l.by);
        if (found === null) break;
        all.push(found);
      }
      const value = all.length < group.length ? null : this.common(all);
      if (value !== null) m.note(l.with(value));
    }
    return m;
  }

  /** The objects that are not made yet. */
  private candidates: Unmade[] = [];

  /** A name that is the same in the next pass, or "". */
  private nameOf(origin: Var, v: Version, depth: int = 0): string {
    const r = v.kept.findIndex(a => a?.origin === origin);
    const holder = r >= 0 || depth > 8 ? undefined : this.candidates.find(u => u.parts.some(part => part?.v === origin && part.lore.tailOf === null));
    const above = holder === undefined ? "" : this.nameOf(holder.v, v, depth + 1);
    if (above !== "") return above + "!" + holder!.parts.findIndex(part => part?.v === origin);
    const from = r >= 0 ? undefined : v.memory.loaded.find(l => l.value.origin === origin && l.origin !== origin);
    return r >= 0 ? "r" + r : from !== undefined ? this.nameOfLoaded(from, v, depth + 1) : this.lastingName(origin);
  }

  private nameOfLoaded(l: Loaded, v: Version, depth: int = 0): string {
    if (depth > 8) return "";
    const name = this.nameOf(l.origin, v, depth);
    const index = l.by === null ? String(l.index) : this.nameOf(l.by, v, depth);
    return name === "" || index === "" ? "" : name + "." + (l.field?.key ?? -1) + "." + index;
  }

  private isSame(a: Abs, b: Abs): boolean {
    return a.origin === b.origin || (a.v.type === b.v.type && a.v.type.isSingleton());
  }

  /** False if the loop took something for granted that it undoes. */
  private holdsAgain(p: Point, v: Version, a: Arrival): boolean {
    let holds = true;
    const lose = (name: string): void => {
      p.lost.add(name);
      holds = false;
    };
    if ((a.memory.clear & v.memory.clear) !== v.memory.clear) lose("clear");
    if (v.memory.isUntouched && !a.memory.isUntouched) lose("untouched");
    for (const mark of v.memory.marks) {
      const now = a.memory.markOf(mark.origin);
      if (now === null || now.low < mark.low || now.high > mark.high || (now.isDoubtful && !mark.isDoubtful)) lose(v.namesOfMarks.get(mark.origin) ?? "");
    }
    for (const l of v.memory.loaded.filter(each => !each.isStable)) {
      const now = a.memory.again(l), isHeld = v.held.some(h => h.note === l);
      if (now !== null && (isHeld ? this.fits(now.v.type, l.value.v.type) : now.origin === l.value.origin)) continue;
      const both = now === null || !this.canHold(l) || (!isHeld && v.held.length === MOST_HELD) ? null : this.bothNumbers(l.value.v.type, now.v.type);
      const name = v.namesOfLoads.get(l) ?? "", wider = both === null ? null : this.bothNumbers(both, this.widened(both));
      if (wider === null || wider === p.turning.get(name)) p.lost.add(name);
      else p.turning.set(name, wider);
      holds = false;
    }
    for (const r of v.replaced) if (a.registers[r]!.v !== v.kept[r]!.v || a.registers[r]!.lore.callee !== v.kept[r]!.lore.callee) lose("r" + r + "=");
    const isAnother = (kept: Abs | null, r: int): boolean => kept !== null && !v.replaced.includes(r) && a.registers[r]!.origin !== kept.origin && !this.isSame(kept, a.registers[r]!);
    if (this.form === Form.Reentry && this.isFirstRound && v.kept.some(isAnother)) lose("one way in");
    const others = a.memory.unmade.filter(u => v.memory.unmadeAs(u.v) === null).map(u => new Abs(u.v));
    const needed = a.memory.reachedFrom(v.memory.unmade.length === 0 ? [] : [...a.registers.filter((x, r) => v.kept[r] === null && v.types[r] !== null), ...others]);
    for (const u of v.memory.unmade) {
      const now = a.memory.unmadeAs(u.v);
      const name = v.names.get(u.v) ?? "";
      let waits = now !== null && now.isLike(u) && !needed.has(u.v);
      for (let i = 0; now?.parts.length === u.parts.length && i < u.parts.length; i++) {
        const before = u.parts[i];
        const after = now.parts[i];
        const isCarried = v.carried.some(c => c.object === u.v && c.part === i);
        if (before === null || after === null || a.memory.unmadeAs(after.v) !== null || after.lore.tailOf !== null) {
          waits &&= before?.v === after?.v && (before === null || !knowsLess(after!, before));
        } else if (isCarried ? u.typeOf(i).has(TK.Any) && before.v.type !== u.typeOf(i) && !this.fits(after.v.type, before.v.type) : !this.isSame(before, after)) {
          p.changing.set(name + "!" + i, this.widened(this.joinPart(before.v.type, after.v.type, u.typeOf(i))));
          holds = false;
        }
      }
      if (!waits) lose(name + "!");
    }
    return holds;
  }

  private next(world: World): World {
    return world === World.Integers && !this.subject.isProfiled() ? World.Numbers : World.Anything;
  }

  private reach(a: Arrival, world: World, pc: int, round: int, otherCase: int): void {
    const index = this.indexOf(world, pc, round, otherCase);
    const p = this.pointAt(index);
    const isHeader = this.flow.step(pc).isHeader && round < 0;
    if (!p.isDone) {
      p.waiting.push(a);
      if (this.attempts.length > 0) this.reached.push(p);
      this.cursor = Math.min(this.cursor, index - 1);
      return;
    }
    this.forgetResidents(a);
    if (isHeader) this.merge(p.round, a, world);
    const fitting = isHeader || p.isShared ? p.versions.find(v => this.accepts(v, a)) : undefined;
    if (isHeader && world === World.Integers && !p.asksFirst && fitting?.memory.clear === 0) {
      p.hasAsked ||= a.memory.clear !== 0;
      if (a.memory.clear === 0 && Math.max(a.memory.upsetAt, time.ofLoop) > p.begunAt) p.lost.add("clear");
      if (p.lost.has("clear")) time.ofLoop = ++time.now;
    }
    const again = fitting === undefined ? a : this.unified(a, fitting.kept.slice(), fitting.memory);
    if (fitting !== undefined && this.holdsAgain(p, fitting, again)) return this.enter(again, fitting);
    if (fitting !== undefined) {
      this.fail(p);
      this.cur = a.from;
      return this.trap("");
    }
    const before = p.assumed.slice();
    this.merge(p.assumed, a, world);
    for (let r = 0; r < before.length; r++) if (before[r] !== p.assumed[r]) p.settled.add(r);
    p.isShared = true;
    this.fail(p);
    this.cur = a.from;
    this.trap("");
  }

  private start(registers: (Abs | null)[], memory: Memory, world: World, pc: int, into: Block, anchor: Anchor | null = null): void {
    effort.steps++;
    const wrong = this.discovers ? "" : unsteady(registers, memory);
    if (wrong !== "") throw new Error(`In ${this.fn.name}, the ${wrong} goes by a variable that is set again`);
    const s = new State(this.number(pc), memory.copy());
    const isLost = (a: Abs, r: int): boolean => registers[r]?.origin !== a.origin && !a.isConst() && registers.every(b => b?.origin !== a.origin);
    const lost = anchor?.registers.reduce<int>((n, a, r) => (a !== null && isLost(a, r) ? n + 1 : n), 0) ?? Infinity;
    if (!this.discovers && !this.subject.isLoop(pc)) s.anchor = lost <= MOST_KEPT ? anchor : new Anchor(pc, registers.slice(), memory);
    this.tracer?.start(s.pc.v);
    s.registers = registers.slice();
    s.given = registers.slice();
    this.recall(s.memory);
    s.atStart = memory;
    s.start = pc;
    s.world = world;
    s.isAstray = this.isAstray;
    s.isTriedAgain = this.isAstray && world === World.Anything;
    s.apart = this.isAstray ? this.apart : 0;
    s.isFirstRound = this.isFirstRound;
    s.round = this.round;
    s.otherCase = this.otherCase;
    this.run((this.first ??= this.firstBlock()), s, this.form === Form.General && !this.discovers ? this.beginning(into, pc) : into);
    if (this.failures.length === 0) return;
    const wasAstray = this.isAstray;
    this.apart = s.apart;
    this.startAside(this.failures.splice(0), World.Anything, pc);
    this.isAstray = wasAstray;
  }

  /** It is as rare as the instruction, whatever has led here. */
  private beginning(from: Block, pc: int): Block {
    const b = from.ins.length > 0 ? this.block(false) : from;
    this.cur = from;
    if (b !== from) this.jump(b);
    b.cold = this.subject.isOutOfTheWay(pc);
    this.beginnings.add(b);
    return b;
  }

  private version(p: Point, types: (Type | null)[], group: Arrival[], keeps: (r: int) => boolean, memory: Memory): Version {
    const kept = types.map((t, r) => (t === null || !keeps(r) ? null : this.common(group.map(a => a.registers[r]!))));
    const v = new Version(this.block(false), types.slice(), kept, memory, p);
    v.large = types.map((t, r) => t === this.large() || group.some(a => a.registers[r]?.isLarge === true));
    p.versions.push(v);
    return v;
  }

  private startVersion(v: Version, world: World, pc: int): void {
    const a = this.arrivalIn(v, v.block);
    this.start(a.registers, a.memory, world, pc, v.block);
  }

  private arrivalIn(v: Version, b: Block): Arrival {
    const memory = v.memory.copy();
    memory.marks = memory.marks.filter(m => !m.origin.isSetAgain);
    memory.forgetTyped(origin => origin.isSetAgain);
    this.cur = b;
    this.s = new State(this.s.pc, memory);
    for (const c of v.carried) this.change(memory.unmadeAs(c.object)!.with(c.part, new Abs(this.emit(Op.Mov, c.home.type, c.home, null).dst!)), How.Restates);
    for (const h of v.held) memory.replace(h.home, new Abs(this.emit(Op.Mov, h.home.type, h.home, null).dst!));
    const registers = v.types.map((t, r) => {
      if (t === null) return null;
      const plain = this.withoutMark(t);
      const kept = v.kept[r];
      const a = kept === null ? (t.isSingleton() ? this.only(t) : this.atHome(r, plain)) : this.fits(kept.v.type, plain) ? kept : this.narrowed(kept, plain);
      if (kept !== null && a !== kept && plain.kind === TK.Class) this.cur.last().checked = true;
      const isKnown = kept !== null && memory.markOf(a.origin) !== null && t.lo >= MARKED;
      if (plain !== t && !isKnown) memory.mark(a.origin, t.lo, t.hi, this.canDoubt(t.lo, t.hi));
      const held = kept === null && !t.isSingleton() ? a : a.inRegister(r);
      held.isLarge = v.large[r];
      return held;
    });
    return new Arrival(b, registers, memory, false);
  }

  private isEnteredAtTheTop(header: int): boolean {
    if (this.form !== Form.Reentry) return false;
    const around = this.flow.loopsAround(header).filter(loop => this.piece?.has(loop) !== false);
    return this.entries().every(pc => this.flow.loopsAround(pc).every(loop => loop === pc || !around.includes(loop)));
  }

  private growingIn(a: Arrival, registers: int[]): Arrival {
    this.at(a);
    for (const r of registers) if (a.memory.unmadeAs(a.registers[r]!.v)?.final !== GROWS) a.registers[r] = this.startsToGrow(new Abs(this.steady(this.as(a.registers[r]!, this.ts.str)))).inRegister(r);
    return a;
  }

  private widenedIn(header: int, r: int, t: Type): Type {
    const isLarge = t.kind === TK.Int && this.widened(t) === this.ts.f64 && this.fits(t, this.large()) && !this.givesUp;
    return isLarge && this.goesRoundWhole(header, r) ? this.large() : this.widened(t);
  }

  private header(p: Point, waiting: Arrival[], world: World, pc: int): void {
    const isNew = p.assumed.length === 0;
    waiting.sort((a, b) => Number(a.isForeign) - Number(b.isForeign));
    for (const a of waiting) {
      if (isNew && (!a.isForeign || p.assumed.length === 0)) this.merge(p.assumed, a, world);
      for (let r = 0; r < p.assumed.length; r++) {
        if (p.assumed[r] === null) continue;
        const given = this.typeOf(a, r)!;
        if (p.rests.get(r) === true && !a.isForeign && !this.fits(given, p.assumed[r]!)) {
          p.rests.set(r, false);
          p.assumed[r] = this.ts.i32;
        }
        const isWord = this.isWord(p.assumed[r]!), asksForWord = isWord && world === World.Integers && given.kind === TK.Any && this.goesRoundWhole(pc, r);
        const t = asksForWord && !a.isForeign ? this.large() : isWord && given.kind !== TK.Int && !asksForWord ? this.ts.f64 : p.assumed[r]!;
        const isAsked = this.form === Form.General && !isNew && !a.isForeign && t.isNumber() && !p.settled.has(r);
        const isFine = this.fits(given, t) || asksForWord || ((world !== World.Anything || isAsked) && this.canAsk(given, t));
        if (!isFine && !isNew) p.settled.add(r);
        const both = isFine ? t : this.join(t, given, this.unboxes(t, given, r, world));
        const isNatural = both.kind === TK.Int && both.lo >= 0 && this.fitsI32(both) && world === World.Integers && this.flow.onlyGrowsIn(pc, r);
        const wider = isNatural ? this.ts.range(0, 2147483647) : world === World.Integers ? this.widenedIn(pc, r, both) : this.widened(both);
        p.assumed[r] = p.rests.get(r) === true && !p.settled.has(r) ? t : wider;
      }
    }
    for (let r = 0; isNew && r < p.assumed.length; r++) if (p.assumed[r] !== null) p.assumed[r] = this.expectedIn(p, pc, r, p.assumed[r]!, waiting);
    if (isNew && world === World.Integers) p.isLong ||= this.isLong(pc);
    if (p.isLong) p.assumed = p.assumed.map(t => (t === null ? null : this.withoutMark(t)));
    const types = p.assumed.slice();
    const isPeeled = this.flow.step(pc).peeled !== null;
    if (isPeeled && this.site?.isFirstRound !== true) this.root().lent = 0;
    const isResumed = this.form === Form.Resumed;
    const hasOneWayIn = world === World.Integers && !p.lost.has("one way in") && (isResumed ? !this.flow.isEnteredElsewhere(pc) : isPeeled || this.site !== null || this.form === Form.Whole || this.form === Form.Direct || this.isEnteredAtTheTop(pc));
    if (p.isLong || !hasOneWayIn) p.lost.add("clear");
    const written = this.flow.writtenIn(pc);
    const grown = hasOneWayIn && !this.givesUp ? this.flow.appendedToIn(pc).filter(r => types[r]?.kind === TK.Str && !p.lost.has("r" + r + "=")) : [];
    const ready = this.allUnified(waiting.map(a => this.growingIn(this.checked(a, types, p.asksFirst && !p.lost.has("clear"), this.next(world), pc), grown)));
    const waits = (r: int): boolean => !p.lost.has("r" + r + "=") && !this.givesUp && (grown.includes(r) || (!p.isLong && ready[0].memory.unmadeAs(ready[0].registers[r]!.v)?.isSum() === false));
    const v = this.version(p, types, ready, r => hasOneWayIn && (!written.has(r) || waits(r)), hasOneWayIn && !this.givesUp ? this.commonMemory(ready) : new Memory());
    if (p.isLong) v.memory.loaded = v.memory.loaded.filter(l => l.isStable);
    if (p.isLong) v.memory.marks = [];
    this.candidates = ready[0].memory.unmade.slice();
    const lasts = (name: string): boolean => name !== "" && !p.lost.has(name);
    for (let count = -1; count !== v.memory.loaded.length; ) {
      count = v.memory.loaded.length;
      for (const l of v.memory.loaded) v.namesOfLoads.set(l, this.nameOfLoaded(l, v));
      v.memory.loaded = v.memory.loaded.filter(l => lasts(v.namesOfLoads.get(l)!));
    }
    if (hasOneWayIn && !this.givesUp) {
      this.hold(ready, v, (l, common) => {
        const name = v.namesOfLoads.get(l) ?? this.nameOfLoaded(l, v), changes = p.turning.has(name) || v.memory.again(l) === null;
        v.namesOfLoads.set(l, name);
        return lasts(name) && changes ? this.bothNumbers(common, this.widened(p.turning.get(name) ?? common)) : null;
      });
      (this.root() as Specializer).holding.push(...v.memory.loaded.filter(l => this.canHold(l)));
    }
    for (const m of v.memory.marks) v.namesOfMarks.set(m.origin, this.nameOf(m.origin, v));
    v.memory.marks = v.memory.marks.filter(m => v.kept.every(a => a?.origin !== m.origin) && lasts(v.namesOfMarks.get(m.origin)!));
    v.memory.marks = v.memory.marks.map(m => (this.canDoubt(m.low, m.high) ? v.memory.later(m, this.p.stages!, true) : m)).filter(m => !m.isDoubtful || this.canDoubt(m.low, m.high));
    if (p.lost.has("clear")) v.memory.clear = 0;
    if (p.lost.has("clear")) v.memory.upsetAt = ++time.now;
    p.begunAt = time.now;
    v.memory.position = -1;
    v.memory.isInnermost = false;
    v.memory.isUntouched &&= !p.lost.has("untouched");
    this.commonObjects(ready, v, (u, part) => {
      const name = this.nameOf(u.v, v);
      v.names.set(u.v, name);
      if (part >= 0) return p.changing.get(name + "!" + part) ?? null;
      return !this.givesUp && (!p.isLong || u.isSum()) && lasts(name === "" ? "" : name + "!") ? null : this.ts.any;
    }, hasOneWayIn);
    for (const r of written) if (r < v.kept.length && v.kept[r] !== null) v.replaced.push(r);
    for (const r of v.replaced) if (v.memory.unmadeAs(v.kept[r]!.v) === null) p.lost.add("r" + r + "=");
    this.fail(p, v.replaced.some(r => p.lost.has("r" + r + "=")));
    const hasGoneRound = isPeeled && this.round < 0 && this.flow.step(pc).otherSlots.length !== SURE && this.subject.isHot(pc, 1) && !this.subject.wasLeftAt(pc);
    const asksAhead = hasOneWayIn && this.piece === null && !isResumed && (hasGoneRound || (!isPeeled && this.root().form !== Form.Reentry && this.hasRounds(pc)));
    const door = asksAhead ? this.doorTo(v, pc) : v.block;
    for (const a of ready) this.enter(a, v, door);
    for (const a of p.late.splice(0)) this.comeBack(a, p, pc);
    this.startVersion(v, world, pc);
  }

  /** The loop takes time, and has never ended with its first test. */
  private hasRounds(pc: int): boolean {
    return this.subject.isHot(pc, 1) && !this.subject.wasLeftAt(pc) && this.flow.step(pc).before.every(b => this.flow.loopsAround(b.pc).includes(pc) || this.subject.comesBackAfter(b.pc) || this.subject.fallsFrom(b.pc));
  }

  /** See `askAhead`. */
  private doorTo(v: Version, pc: int): Block {
    const [door, sure, unsure] = [this.block(false), this.block(false), this.block(true)];
    this.cur = door;
    const choice = this.emit(Op.Prim, this.ts.bool, null, null);
    choice.name = "staysTheSame";
    this.branch(choice.dst!, sure, unsure);
    this.cur = sure;
    this.jump(v.block);
    this.handOverFrom(unsure, this.arrivalIn(v, unsure), pc);
    return door;
  }

  private handOverFrom(b: Block, a: Arrival, pc: int): void {
    this.s = new State(this.number(pc), a.memory.copy());
    this.s.registers = a.registers.slice();
    this.s.anchor = a.anchor;
    this.cur = b;
    this.handOver(this.s, pc);
  }

  /** Tells what a value has turned out to be, from the least to the most. 0 if that is not known. */
  private caseOf(a: Arrival, r: int, isMost: boolean): number {
    const value = a.registers[r];
    if (value === null) return 0;
    const mark = a.memory.markOf(value.origin);
    if (mark === null && value.lore.callee === null && a.memory.unmadeAs(value.v)?.isSum() === false) return -value.v.type.id - 0.25;
    return value.lore.callee !== null ? -value.lore.callee.field("id") : value.lore.serial !== 0 ? -value.lore.serial - 0.5 : mark === null ? 0 : isMost ? mark.high : mark.low;
  }

  /** The first rounds have found that something is one thing or another, and the loop does not change it. */
  private setApart(index: int, pc: int): void {
    const usual = this.pointAt(this.indexOf(World.Integers, pc, -1, this.otherCase > OTHER_CASES ? SURE : 0));
    const written = this.flow.writtenIn(pc);
    for (let r = 0; usual.waiting.length > 1 && r < usual.waiting[0].registers.length; r++) {
      const known = written.has(r) ? [] : usual.waiting.filter(a => this.caseOf(a, r, false) !== 0);
      const end = Math.min(...known.map(a => this.caseOf(a, r, true)));
      const first = known.filter(a => this.caseOf(a, r, false) <= end);
      if (first.length === known.length) continue;
      this.pointAt(index).waiting = first.slice();
      usual.waiting = usual.waiting.filter(a => !first.includes(a));
      return;
    }
    const forms = this.formsOf(usual.waiting, this.flow.step(pc));
    const first = usual.waiting.filter((_, i) => forms[i] === forms[0]);
    if (first.length === forms.length) return;
    this.pointAt(index).waiting = first.slice();
    usual.waiting = usual.waiting.filter(a => !first.includes(a));
  }

  /** Of what a short loop goes on using: the classes and the forms of strings, the forms, whether they are narrow and flat, or nothing, so that there are few cases. */
  private formsOf(all: Arrival[], loop: Step): string[] {
    const size = (loop.extentOfCopy + 1) * (loop.otherSlots.length === SURE ? 2 : 1);
    if (all.length < 2 || size * 2 > ROOM_FOR_FORMS || loop.firstSlots.length > 2 || this.givesUp) return all.map(() => "");
    const written = this.flow.writtenIn(loop.pc);
    const heads = [loop.slot, ...loop.otherSlots].map(slot => this.points.get(this.variant * this.flow.slots.length + slot));
    const known = all.map(a => {
      const v = new Version(a.from, [], a.registers.map((x, r) => (written.has(r) ? null : x)), a.memory, this.pointAt(this.cursor));
      const lasts = (l: Loaded): boolean => this.nameOfLoaded(l, v) !== "" && heads.every(p => p?.lost.has(this.nameOfLoaded(l, v)) !== true);
      const stays = (origin: Var): boolean => v.kept.some(x => x?.origin === origin) || a.memory.loaded.some(l => l.value.origin === origin && l.origin !== origin && lasts(l));
      return a.memory.loaded.filter(l => l.index === FORM && l.field === null && l.value.v.type.cls?.module?.isLib === true && stays(l.origin)).map(l => l.value.v.type.cls!.name);
    });
    const classes = all.map(a => a.registers.map((x, r) => (written.has(r) || x?.v.type.kind !== TK.Class ? "" : x!.v.type.cls!.name)).join());
    const withClasses = known.map((forms, i) => forms.join() + classes[i]), cases = new Set<string>(withClasses).size;
    if (cases <= MOST_VERSIONS && size * cases <= ROOM_FOR_FORMS) return withClasses;
    const inDetail = known.map(forms => forms.join()), count = new Set<string>(inDetail).size;
    return count <= MOST_VERSIONS && size * count <= ROOM_FOR_FORMS ? inDetail : known.map(forms => String(forms.length > 0 && forms.every(name => name === "Str8")));
  }

  /** The higher the level, the less counts. */
  private signature(a: Arrival, level: int, optional: int[]): string {
    let key = "";
    for (const r of level < 1 ? optional : level < 2 ? optional.slice(-1) : []) key += a.memory.unmadeAs(a.registers[r]!.v) === null ? "-" : "u";
    for (const r of a.registers) if (r !== null && level < 1) key += a.memory.markOf(r.origin)?.low ?? "";
    for (const r of a.registers) if (r !== null && level < 1 && a.memory.unmadeAs(r.v)?.final === IS_BETWEEN && r.v.type.kind === TK.Str) key += "b";
    for (const r of a.registers) if (r !== null) key += r.v.type.kind === TK.Int && level < 3 ? "i" : r.v.type.kind === TK.F64 && level < 3 ? (r.quotientOf === null || level > 0 ? "f" : "q") : r.lore.callee !== null ? "c" + r.lore.callee.field("id") : r.lore.serial !== 0 ? "n" + r.lore.serial : "-";
    return key;
  }

  /** The registers that have nothing or an object that is not made, the latest last. */
  private optionals(waiting: Arrival[]): int[] {
    const latest = new Map<int, int>();
    for (let r = 0; waiting.length > 1 && r < waiting[0].registers.length; r++) {
      if (waiting.some(a => a.registers[r] === null) || !waiting.some(a => [this.ts.nul, this.ts.undef].includes(a.registers[r]!.v.type))) continue;
      for (const a of waiting) if (a.memory.unmadeAs(a.registers[r]!.v)?.isSum() === false) latest.set(r, Math.max(latest.get(r) ?? 0, a.registers[r]!.v.id));
    }
    const found = [...latest.keys()];
    found.sort((a, b) => latest.get(a)! - latest.get(b)!);
    return found;
  }

  private plain(p: Point, all: Arrival[], world: World, pc: int): void {
    const first = all[0];
    if (all.length > 1 || first.isAstray || p.isShared) this.inGroups(p, all, world, pc);
    else this.start(first.registers, first.memory, world, pc, first.from, first.anchor);
    this.catchUp();
  }

  private inGroups(p: Point, all: Arrival[], world: World, pc: int): void {
    const waiting = all.filter(a => !a.isAstray);
    let astray = all.filter(a => a.isAstray);
    const groups = new Map<string, Gc<Arrival[]>>();
    const optional = this.optionals(waiting);
    let level = 0;
    while (level < 3 && waiting.length > MOST_VERSIONS && new Set<string>(waiting.map(a => this.signature(a, level, optional))).size > MOST_VERSIONS) level++;
    const loop = this.isFirstRound && level === 0 && world === World.Integers ? this.flow.step(pc).peeled : null;
    const forms = loop === null ? [] : this.formsOf(waiting, loop).map((each, i) => each + this.signature(waiting[i], 0, optional));
    const goesByForms = loop !== null && new Set<string>(forms).size <= MOST_VERSIONS;
    for (const [i, a] of waiting.entries()) {
      const key = world === World.Anything || p.isShared || waiting.length === 1 ? "" : goesByForms ? forms[i] : this.signature(a, level, optional);
      if (groups.has(key)) groups.get(key)!.push(a);
      else if (groups.size < MOST_VERSIONS) groups.set(key, [a]);
      else [...groups.values()][MOST_VERSIONS - 1].push(a);
    }
    for (const apart of [...groups.values()]) {
      let group = this.allUnified(apart.slice());
      let types = p.assumed.slice();
      for (const a of group) this.merge(types, a, world);
      const usual = group.slice();
      const joining: Arrival[] = [];
      const calledAt = usual.reduce<int>((last, a) => Math.max(last, a.memory.calledAt), 0);
      for (const a of p.isShared || this.otherCase > OTHER_CASES ? [] : astray.slice()) {
        const wider = this.disturbs(a, calledAt, pc) ? null : this.typesWith(a, usual, types);
        if (wider === null) continue;
        types = wider.slice();
        joining.push(a);
      }
      const hopeless = astray.filter(a => !joining.includes(a) && (this.disturbs(a, calledAt, pc) || this.keepsDouble(a, types, pc)));
      for (const a of hopeless) this.turnAway(a, pc);
      astray = astray.filter(a => !joining.includes(a) && !hopeless.includes(a));
      const isClear = usual.every(a => a.memory.clear !== 0);
      group = this.allUnified([...usual, ...joining.map(a => this.checked(a, types, isClear, World.Anything, pc))]);
      if (group.length === 1 && !p.isShared) {
        this.start(group[0].registers, group[0].memory, world, pc, group[0].from, group[0].anchor);
        continue;
      }
      if (p.isShared) p.assumed = types.slice();
      const v = this.version(p, types, group.slice(), () => !p.isShared, p.isShared ? new Memory() : this.commonMemory(group.slice()));
      if (!p.isShared) this.commonObjects(group.slice(), v, () => null);
      const isInShortLoop = world === World.Integers && this.flow.step(pc).peeled !== null && !this.givesUp;
      const isWanted = (l: Loaded): boolean => isInShortLoop || (this.root() as Specializer).holding.some(each => each.isWhere(l));
      if (!p.isShared) this.hold(group.slice(), v, (l, common) => (v.memory.again(l) === null && isWanted(l) ? common : null));
      for (const a of group) this.enter(a, v);
      this.startVersion(v, world, pc);
    }
    if (astray.length > 0) this.goOnApart(p, astray, pc);
  }

  /** In units: from there on a loop is long. */
  patience: number = Infinity;

  private isLong(header: int): boolean {
    const most = (this.root() as Specializer).patience, { slot, extent } = this.flow.step(header);
    if (most === Infinity) return false;
    const body = new Set<int>(this.flow.slots.slice(slot, slot + extent + 1).map(step => step.pc).filter(pc => this.subject.wasExecuted(pc)));
    let size: number = 3 * body.size;
    for (const pc of this.subject.callsAt().filter(at => body.has(at))) {
      for (const callee of this.subject.callees(pc).filter(each => size <= most && this.isWorthIt(this.subject, pc, each, true, 1))) {
        size += callee.weight() + this.foreseen([this.subject, callee], this.subject.shareOf(pc, callee, 1), most);
      }
    }
    return size > most;
  }

  private askFirst(p: Point): void {
    if (p.hasAsked && !p.asksFirst) this.fail(p, !p.lost.has("clear"));
    p.asksFirst ||= p.hasAsked;
  }

  /** What the loop finds out in its first round can be asked before it starts. */
  private sharpen(p: Point, pc: int): void {
    for (let r = 0; r < p.round.length && !p.isLong; r++) {
      const t = p.assumed[r];
      const round = p.round[r];
      if (t === null || round === null || p.settled.has(r)) continue;
      const wasLarge = this.site === null && r < this.subject.field("parameters") && (this.subject.wasGiven(r) & 2) !== 0;
      if (this.root().rests.has(round) && !p.rests.has(r) && !round.isSingleton() && this.fits(round, t) && (t.kind === TK.Int || t.kind === TK.Any)) {
        p.rests.set(r, true);
        p.assumed[r] = round;
        this.fail(p);
        continue;
      }
      if (p.rests.get(r) === true) continue;
      const staysWord = this.isWord(round) && t.kind === TK.Any && this.goesRoundWhole(pc, r);
      const better = !staysWord && ((wasLarge && round.kind === TK.Int) || this.isWord(round)) ? this.ts.f64 : this.widenedIn(pc, r, round);
      if (better === t || better.isSingleton() || !(staysWord || this.canAsk(t, better)) || !this.fits(better, t)) continue;
      if (!better.isNumber() && this.flow.writtenIn(pc).has(r) && this.flow.step(pc).peeled === null) continue;
      p.assumed[r] = better;
      this.fail(p);
    }
  }

  /** From the outermost loop on. */
  private readonly attempts: Attempt[] = [];
  /** Where something has arrived since the first of them began. */
  private readonly reached: Point[] = [];
  private readonly delayed: Point[] = [];
  private retries = 0;

  private fail(p: Point, does: boolean = true): void {
    if (p.isTried) p.hasFailed ||= does;
    else this.again ||= does;
  }

  private sizes(): int[] {
    const root = this.root() as Specializer;
    const mine = [this.reached.length, this.handovers.size, this.included.length, this.site?.returns.length ?? 0, this.sharedSoFar(), this.left.size, this.delayed.length];
    return [...mine, this.fn.blocks.length, root.relied.size, root.budget, root.lent, root.detours, this.fn.vars.length - root.wasted];
  }

  private attempt(p: Point, extent: int): void {
    if (this.again || this.givesUp || this.retries >= MOST_RETRIES || (this.root() as Specializer).isWary) return;
    const made = new Attempt(p, p.index, p.index + extent), root = this.root();
    for (let i = made.first; i <= made.last; i++) if (this.points.get(i)?.isDone === true) return;
    for (let i = made.first; i <= made.last; i++) this.points.get(i)?.waiting.forEach(a => void made.kept.push(new Kept(this.pointAt(i), a, false, root.trail.turnsIn(a.from))));
    for (let i = made.first; i <= made.last; i++) this.points.get(i)?.late.forEach(a => void made.kept.push(new Kept(this.pointAt(i), a, true, root.trail.turnsIn(a.from))));
    for (const around of this.attempts) made.rounds.push(around.point.round.slice());
    made.sizes = this.sizes();
    p.isTried = true;
    this.attempts.push(made);
  }

  private beginAnew(failed: Attempt): void {
    const root = this.root() as Specializer;
    const [reached, handovers, included, returns, shared, left, delayed, blocks, relied, budget, lent, detours, variables] = failed.sizes;
    for (const p of this.reached.splice(reached)) if (p.index > failed.last) p.waiting.pop();
    for (const p of this.delayed.splice(delayed)) if (p.index > failed.last) p.late.pop();
    for (let i = failed.first; i <= failed.last; i++) this.points.get(i)?.begin();
    for (const k of failed.kept) k.restore();
    for (let i = 0; i < failed.rounds.length; i++) this.attempts[i].point.round = failed.rounds[i].slice();
    for (const pc of [...this.handovers].slice(handovers)) this.handovers.delete(pc);
    for (const promise of [...root.relied].slice(relied)) root.relied.delete(promise);
    for (const loop of [...this.left].slice(left)) this.left.delete(loop);
    this.forgetShared(shared);
    for (const b of this.fn.blocks.slice(blocks)) if (b.slot >= this.level()) b.ins = [VOID];
    this.included.length = included;
    if (this.site !== null) this.site.returns.length = returns;
    root.budget = budget;
    root.lent = lent;
    root.detours = detours;
    root.wasted = this.fn.vars.length - variables;
    failed.point.isTried = true;
    this.cursor = failed.first;
    this.retries++;
  }

  /** Of the loops that the cursor has left. True if one has to be written again. */
  private conclude(sharpens: int): boolean {
    for (let last = this.attempts.at(-1); last !== undefined && (this.cursor > last.last || this.cursor < last.first); last = this.attempts.at(-1)) {
      const isOver = this.cursor > last.last && !this.again;
      if (isOver) this.askFirst(last.point);
      if (isOver && last.first < sharpens && !this.attempts.some(a => a.point.hasFailed)) this.sharpen(last.point, this.flow.slots[last.first % this.flow.slots.length].pc);
      if (isOver && last.point.hasFailed && this.retries < MOST_RETRIES) {
        this.beginAnew(last);
        return true;
      }
      this.again ||= last.point.hasFailed;
      last.point.isTried = false;
      this.attempts.pop();
    }
    return false;
  }

  private pass(fn: Fn): void {
    this.relied.clear();
    this.left.clear();
    this.beginnings.clear();
    if (this.site === null) effort.passes++;
    if (this.site === null) effort.before = effort.steps;
    const count = this.flow.slots.length;
    for (const p of this.points.values()) p.begin();
    this.attempts.length = this.reached.length = this.delayed.length = this.failures.length = this.wasted = 0;
    this.again = this.isAstray = false;
    this.cursor = -1;
    this.budget = this.subject.isProfiled() ? BUDGET : 300;
    this.lent = 0;
    this.detours = DETOURS + (this.subject.size() >> 2);
    this.isShort = false;
    this.included = [];
    this.variant = 0;
    this.decisive.clear();
    if (this.form === Form.Direct && this.site === null && !this.subject.isGivenUp) this.findDecisive();
    const isSplit = this.decisive.size > 0;
    this.begin(fn, this.form === Form.General ? World.Anything : World.Integers);
    const sharpens = count * (isSplit ? VARIANTS : World.Anything);
    for (this.cursor = 0; ; this.cursor++) {
      const isRepeated = this.attempts.length > 0 && this.conclude(sharpens);
      if (this.cursor === count * (isSplit ? VARIANTS : 3)) break;
      const step = this.flow.slots[this.cursor % count];
      const world = isSplit ? World.Integers : (Math.trunc(this.cursor / count) as World);
      this.variant = Math.trunc(this.cursor / count) - world;
      this.otherCase = world === World.Integers ? step.otherSlots.indexOf(this.cursor % count) + 1 : 0;
      if (!isRepeated && this.otherCase % SURE > 0 && step.isHeader && this.points.get(this.cursor)?.isDone !== true && !this.givesUp) this.setApart(this.cursor, step.pc);
      const p = this.points.get(this.cursor);
      if (p === undefined || p.waiting.length === 0) continue;
      this.round = step.firstSlots.indexOf(this.cursor % count);
      this.isFirstRound = this.round >= 0;
      if (step.isHeader && !this.isFirstRound && !isRepeated) this.attempt(p, step.slot === this.cursor % count ? step.extent : step.extentOfCopy);
      const waiting = p.waiting;
      p.waiting = [];
      p.isDone = true;
      if (waiting.length > 1 || p.isShared || (step.isHeader && !this.isFirstRound)) for (const a of waiting) this.forgetResidents(a);
      if (step.isHeader && !this.isFirstRound) this.header(p, waiting, world, step.pc);
      else this.plain(p, waiting, world, step.pc);
    }
    for (const p of this.points.values()) this.askFirst(p);
    if (!this.again && !this.givesUp) for (const [i, p] of this.points) if (i < sharpens) this.sharpen(p, this.flow.slots[i % count].pc);
  }

  discover(fn: Fn): void {
    const tracer = new Tracer(this.t.habits);
    this.tracer = tracer;
    this.tellsApart = true;
    this.begin(fn, World.Anything);
    const nothing = this.s.registers.map<Abs | null>(() => null);
    const more = (): void => {
      while (this.unseen.length > 0) {
        const pc = this.unseen.pop()!;
        const places = this.t.habits.apply(this.subject, pc, this.flow);
        for (const place of places ?? []) this.find(place);
        if (places !== null) continue;
        this.start(nothing, new Memory(), World.Anything, pc, this.block(false));
        tracer.end(this.subject, pc);
      }
    };
    for (let done = 0; ; done++) {
      more();
      if (done === this.flow.resumes.length) break;
      const pc = this.flow.resumes[done];
      this.flow.enterAt(pc);
      this.find(pc);
    }
    this.tracer = null;
    this.tellsApart = false;
    this.discovers = false;
    this.flow.alsoRead(pc => 0 + ((this.subject.element("listers", pc) - 1) as int));
    this.flow.finish();
  }

  specialize(fn: Fn): void {
    lap("between");
    if (this.discovers) this.discover(fn);
    lap("discover");
    while (!this.isLenient && this.canSave() && this.foreseen([this.subject], 1, BUDGET) * 2 > BUDGET) this.thrift++;
    do this.convergeUnlessShort(fn);
    while (this.hasToSave() || this.makesTooOften() || this.leadsNowhere() || !areBorneOut(fn, this.records) || this.isDoubted(fn));
    this.announce();
    lap("specialize");
    this.finish();
    lap("tidy");
  }

  private convergeUnlessShort(fn: Fn): void {
    try {
      this.converge(fn);
    } catch (e) {
      if (!(e instanceof Shortage)) throw e;
    }
  }

  /** Where ways meet */
  private makesAll = false;

  private isDoubted(fn: Fn): boolean {
    const why = this.trail.mistakeIn(fn, this.records.standsFor);
    if (why === "") return false;
    console.error("DOUBTED " + fn.name + ": " + why);
    if (this.makesAll) throw new Error(`What ${fn.name} takes for granted is not borne out`);
    return (this.makesAll = true);
  }

  /** It only begins anew with all. */
  private isWary = false;

  private leadsNowhere(): boolean {
    return !this.isWary && (this.isWary = this.fn.blocks.some(b => b.ins.includes(VOID)));
  }

  canSave(): boolean {
    return this.thrift < MOST_THRIFT && this.subject.isProfiled();
  }

  /** The budget is not for who comes first. */
  private hasToSave(): boolean {
    if (!this.isShort || !this.canSave()) return false;
    this.thrift = this.alike + 1;
    this.points.clear();
    this.parts.clear();
    this.givesUp = false;
    return true;
  }

  converge(fn: Fn): void {
    for (const p of this.points.values()) {
      for (const name of [...p.lost]) if (name.startsWith("v")) p.lost.delete(name);
      for (const name of [...p.changing.keys()]) if (name.startsWith("v")) p.changing.delete(name);
    }
    this.retries = 0;
    this.alike = MOST_THRIFT - 1;
    for (let passes = 1; ; passes++) {
      this.pass(fn);
      if (!this.again) break;
      if (passes !== MOST_PASSES) continue;
      this.givesUp = true;
      for (const p of this.points.values()) p.assumed = p.assumed.map((t, r) => (t === null ? null : this.widest(r)));
    }
  }
}
