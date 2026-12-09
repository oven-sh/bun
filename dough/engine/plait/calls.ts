"use dough";
// Calls: in place, through a gate, or the long way.
import { atom, EMPTY, hashIfKnown, heldAsInt32, isAtom, isInParts, Narrow, unitsOf, Wide } from "dough";
import { DateObject, isOfClock, MASKS, SHIFTS } from "../builtins/date.ts";
import { Sort } from "../builtins/sorts.ts";
import { isAboutToRetire } from "../builtins/words.ts";
import * as E from "../index.ts";
import { Born, Closure, Code, Inner, JSObject, NativeFunction, Op, opAt, realm } from "../index.ts";
import { Handed, K, One, Two, Type } from "./cases.ts";
import { Takes } from "./cases.ts";
import { howToTake } from "./notes.ts";
import { Ear, Heard, MOST_HEARINGS, NEARLY_ALL, Post, shareOf } from "./ears.ts";
import { INNER } from "./far.ts";
import { ANYTHING, fits, g, Heap, N, Rep, STAYS, Unfit } from "./graph.ts";
import { NOTED, ON_STACK, Outcome } from "./leave.ts";
import { fitsInPlace, Matching, testInPlace, Wants } from "./straight.ts";
import { Direct, Does, Foreigner, foreigners, isBrief, Nest, Passed, Reading } from "./natives.ts";
import { asksForIterator, kindOf, lasts, littleOf, longestIfStraight, MOST_CALLEES, notesOf, Seen, Why } from "./notes.ts";
import { CHANGE_LISTS } from "./terrain.ts";
import { MOST } from "./numbers.ts";
import { MOST_LISTED, How } from "./places.ts";
import { Frame } from "./frame.ts";
import { fieldOf, writtenField } from "./fields.ts";
import { Fact } from "./state.ts";
import { sizeAt, wide } from "./terrain.ts";
import { Elements } from "./elements.ts";

const MADE_FOR_EACH_OTHER = 700;
const FEW_MOVED = 5;
const TINY = 48;
const SLIGHT = 30;
const MOST_LEVELS = 7;
const IN_SPOOLS = 4;
const MOST_ARGUMENTS = 64;

const NO_ELEMENTS = new E.JSArray(E.NO_SHAPE, []);

function iteratorLike(f: NativeFunction, over: E.JS): E.JS | Empty {
  const gives = f.name === "entries" ? E.Gives.Entries : f.name === "keys" || over instanceof E.JSSet ? E.Gives.Keys : E.Gives.Values;
  if (!(over instanceof E.Collection)) return over instanceof E.JSArray || over instanceof E.TypedArray ? new E.ArrayIterator(over, gives) : EMPTY;
  return new E.CollectionIterator(over, gives);
}

const MOST_KEPT = 32;
const MOST_HALTS = 7;


const LEVELS = ["isExtensible", "isSealed", "isFrozen"];

export abstract class Calls extends Elements {
  /** Follows the ways of `frame`. */
  abstract run(): void;
  abstract jump(pc: u32): void;

  /** How many units are in place of calls. */
  inPlace = 0;
  private isForHere = false;
  private readonly contexts = new Map<number, int>();

  forgetContexts(): void {
    this.contexts.clear();
  }

  contextFor(around: int, pc: int, which: int): int {
    const key = (around * 0x100000 + pc) * 0x10000 + (which & 0xffff);
    const known = this.contexts.get(key);
    if (known === undefined) this.contexts.set(key, this.contexts.size + 1);
    return known ?? this.contexts.size;
  }

  numberOf(code: Code): int {
    const at = this.it.codes.indexOf(code);
    notesOf(code).isUsed = true;
    return at >= 0 ? at : this.it.codes.push(code) - 1;
  }

  given(first: int, count: int): i32[] {
    if (count > MOST_ARGUMENTS) throw new Unfit("too many arguments");
    const all: i32[] = [];
    for (let i = 0; i < count; i++) all.push(this.frame.values[first + i]);
    return all;
  }

  lay(given: i32[], from: int = 0, behind: int = 0): void {
    const values = given.map((n, i) => (i < from ? 0 : this.escaped(n)));
    for (let i = from; i < given.length; i++) g.unit[8 * this.add(K.Put, Rep.None, values[i]) + 5] = behind + i;
  }

  /** A trace could not tell which closure it is. */
  private mayHaveBeenNamed(f: i32): boolean {
    return !g.isConstant(f) && g.op[f] !== N.Unborn;
  }

  /** `isForHere`: it has been made here and is called in a loop, or it has loops and gets a function that has been made here. */
  private fitsHere(code: Code, callee: i32, isForHere = false): boolean {
    this.isForHere = isForHere;
    if (code.pending !== null || code.notesArguments || code.isEval) return false;
    if ((code.isResumable || code.kind !== E.Kind.Normal) && !this.mayBeDriven(code, callee)) return false;
    if (code.isNative && code.source.isInternal) return false;
    const notes = code.notes;
    if (code.ops.length > this.longestHere(code) && (notes?.size ?? Infinity) === Infinity && !code.source.isInternal) return this.hopeFor(code), false;
    if (notes?.isAwkward === true || (code.isNamedApart && this.mayHaveBeenNamed(callee))) return false;
    let [levels, room, inItself] = [0, code.registers, 0];
    for (let f: Frame | null = this.frame; f !== null; f = f.caller) {
      if (f.code === code && (f.callee === callee || !g.isConstant(f.callee) || !g.isConstant(callee))) inItself++;
      levels++;
      room += f.code.registers + f.given.length + 8;
    }
    if (levels > MOST_LEVELS || room > E.ROOM - 2 * MOST_ARGUMENTS || notes?.isRefused === true) return false;
    if (inItself > 2 || (inItself === 2 && code.ops.length > TINY)) return false;
    if ((inItself === 0 || this.it.isRich) && this.isWorthRoom(code, this.it.isRich)) return notesOf(code).course.isRegular;
    this.owes = !this.it.isRich && this.isWorthRoom(code, true);
    this.passesOn = notes?.callsOut === true;
    if (this.owes) this.it.passedOver += code.ops.length + ((notes?.size ?? Infinity) === Infinity ? code.ops.length : notes!.bulk);
    return false;
  }

  /** It is large, but little of it may run. */
  private hopeFor(code: Code): void {
    if (this.loop >= 0) return void notesOf(code).passedOverBy.push(this.it.id, this.it.serial);
    if (this.it.isRich || !((code.notes?.attempts ?? 0) === 0 || code.notes!.isOrdered)) return;
    this.it.hoped.push(code);
    this.owes = this.passesOn = true;
  }

  private mayBeDriven(code: Code, callee: i32): boolean {
    if (code.kind !== E.Kind.Generator || code.needsArguments || code.registers > MOST_KEPT || !g.isConstant(callee)) return false;
    const [terrain, fn] = [notesOf(code).terrain, g.constantIn(callee) as Closure];
    if (terrain.delegates || terrain.isNotDriven || terrain.halts.length > MOST_HALTS || this.frame.course.terrain.delegates) return false;
    for (let f: Frame | null = this.frame; f !== null; f = f.caller) if (f.code === code) return false;
    return fn.usualShape() !== E.NO_SHAPE && E.isOfPlainGenerators(fn.usualShape());
  }

  /** What a rich plait has in place. A loop that does little else has room for more, and any for what is hardly called elsewhere. */
  private longestHere(code: Code): int {
    const isLittle = this.loop >= 0 && this.frame.caller === null && this.inPlace + this.frame.code.ops.length <= E.tune[2];
    if (this.isForHere && !code.source.isInternal) return MADE_FOR_EACH_OTHER;
    const isOwn = code.notes?.calledFrom.every(place => Math.trunc(place / 0x10000) === this.frame.notes.serial) === true && !code.notes!.callsOut;
    return Math.max(this.loop >= 0 || isOwn ? longestIfStraight(code) : 0, isLittle && !code.source.isInternal ? 2 * E.tune[2] : E.tune[2]);
  }

  private isWorthRoom(code: Code, isRich: boolean): boolean {
    const [small, most] = isRich ? [this.longestHere(code), this.inPlace * 2 > E.tune[3] && this.isBusierAhead() ? 0 : E.tune[3]] : [E.tune[15], E.tune[16]];
    const little = code.source.isInternal ? (isRich ? E.tune[14] : small) : isRich ? littleOf(code) : 0;
    const [runsLittle, attempts] = [(code.notes?.size ?? Infinity) <= little, code.notes?.attempts ?? 0];
    const size = runsLittle ? Math.min(code.ops.length, small) : code.ops.length;
    const isWarm = E.isEager || code.hosts !== null || code.hasBeenBusy || attempts > 0 || E.callsOf(code) * E.tune[4] >= Math.max(this.it.code.calls, E.tune[13]);
    if (isRich && size > small && code.source.isInternal && (attempts === 0 || notesOf(code).isOrdered)) notesOf(code).passedOverBy.push(this.it.id, this.it.serial);
    if (size > small || (size > TINY && (this.inPlace + size > most || code.entryInUse !== null))) return false;
    if (size > TINY && !isWarm) return !this.it.isRich ? isRich : notesOf(code).passedOverBy.push(this.it.id, this.it.serial) === 0;
    return this.inPlace < 2 * (isRich ? E.tune[3] : most);
  }

  /** A loop is to come that is within more loops than this is, and calls. */
  private isBusierAhead(): boolean {
    let below = 0;
    for (let [f, pc]: [Frame | null, int] = [this.frame, this.pc]; f !== null; pc = f.calledAt, f = f.caller) {
      below += f.course.terrain.depthAt(pc);
      if (f.course.terrain.deepestAfter(pc) > below) return true;
    }
    return false;
  }

  private whoTests(frame: Frame, into: int): Frame | null {
    const { code, course, tested } = this.frame, now = opAt(code, this.pc);
    if (now !== Op.Call && now !== Op.CallMethod && now !== Op.CallTwin) return null;
    let next = this.after;
    const isTurned = opAt(code, next) === Op.Not && code.ops[next + 2] === into && opAt(code, next + 3) === Op.Return && code.ops[next + 4] === code.ops[next + 1];
    const isHandedOn = isTurned || (opAt(code, next) === Op.Return && code.ops[next + 1] === into);
    if (isHandedOn) frame.nots = this.frame.nots + (isTurned ? 1 : 0);
    if (isHandedOn || opAt(code, next) === Op.Return) return isHandedOn ? tested : null;
    if (opAt(code, next) === Op.RequireObject && code.ops[next + 1] === into) next = (next + 2) >>> 0;
    for (let has = true; has && opAt(code, next) === Op.GetProp && code.ops[next + 2] === into; next = (next + sizeAt(code, next)) >>> 0) {
      frame.reads.push(next);
      has = code.ops[next + 1] !== into;
    }
    for (let pc = this.after; pc <= next; pc++) if (course.terrain.isLabel[pc] !== 0) return null;
    const [op, r] = [opAt(code, next), code.ops[next + 1]];
    const isRead = next === this.after ? r === into : frame.reads.some(pc => code.ops[pc + 1] === r);
    [frame.test, frame.into] = [next, into];
    return op >= Op.JTrue && op <= Op.JNeNull && isRead ? frame : null;
  }

  private putInPlace(code: Code, f: i32, self: i32, target: i32, given: i32[], outcome: Outcome, into: int): i32 {
    const [caller, pc] = [this.frame, this.pc];
    if (E.displays.areSeen && this.mayHaveBeenNamed(f) && !code.source.isInternal) {
      const isClosure = this.as(f, Type.Closure, K.AsClosure);
      this.guarded(this.demand(K.HasNoDisplayName, Why.Callee, f, 0, Heap.Shapes), isClosure);
    }
    const context = this.contextFor(caller.context, pc, 4 + (notesOf(code).serial % 65000));
    const [around, place] = [this.during(outcome, into), this.place()];
    const frame = new Frame(code, notesOf(code).course, this.numberOf(code), f, self, target, given.slice(), caller, around, context, this.mayBeCaught);
    frame.isCalledAt(pc);
    frame.place = place;
    frame.tested = outcome === Outcome.Result ? this.whoTests(frame, into) : null;
    frame.wanted = outcome === Outcome.Result && this.loop >= 0 ? this.wantedAs(into, this.after) : 0;
    frame.isTrap = outcome >= Outcome.Got;
    frame.sorts = outcome === Outcome.Step || outcome === Outcome.Pair;
    frame.feeds = outcome === Outcome.Result ? this.whoSteps(into) : outcome !== Outcome.Iterator ? 0 : this.op === Op.GetIter ? Op.GetIter : Op.IterStep;
    frame.isBold = this.helps(code, f);
    this.it.isBold ||= frame.isBold;
    frame.values.fill(this.nothing);
    for (let i = 0; i < code.parameters && i < given.length; i++) frame.values[i] = given[i];
    frame.scope = this.scopeOf(f, code);
    this.inPlace += code.ops.length;
    this.frame = frame;
    this.run();
    this.frame = caller;
    this.at(pc);
    if (frame.sorts) return (this.sorted = frame), this.take(frame.open);
    if (frame.endsIn >= 0) return this.takeIn(frame.endsIn, frame.result);
    if (frame.tested !== frame) return this.take(frame.returns);
    const values = caller.values.slice();
    for (const [k, ways] of [frame.returns, frame.otherwise].entries()) {
      caller.values.set(values);
      caller.values[into] = this.take(ways);
      if (caller.values[into] === 0) continue;
      if (frame.asksForTruth && g.op[caller.values[into]] === N.Phi) this.note(Fact.Truth, caller.values[into], 0, 0, frame.truthIf(k === 0) ? 1 : 2);
      const to = k === 0 ? wide(caller.code.ops, frame.test + 2) : (frame.test + 4) >>> 0;
      const reads = frame.reads.some(read => caller.course.terrain.isLive(to, caller.code.ops[read + 1]));
      for (let at = reads ? frame.reads[0] : frame.test; at < frame.test && this.block >= 0; at = this.instruction()) this.at(at);
      if (this.block >= 0) this.jump(to);
    }
    caller.values.set(values);
    this.at(pc);
    return this.take(frame.open);
  }

  /** The last that `sorts` */
  sorted: Frame | null = null;

  /** Returns the position of the next. */
  abstract instruction(): u32;

  /** Of what is taken to have that code */
  scopeOf(f: i32, code: Code): i32 {
    const seen = g.sample[f], like = seen instanceof Closure && seen.code === code ? seen.scope : null;
    if (g.isConstant(f) && like === null) throw new Unfit("an unknown scope");
    if (g.isConstant(f)) return this.constant(like);
    if (this.codeMadeFor(f) !== null) return g.input[4 * f + 1];
    const isClosure = this.as(f, Type.Closure, K.AsClosure), isIt = this.showsCode(f, code), n = this.compute(K.ScopeOf, Rep.Value, f);
    return this.seen(this.guarded(n < isIt ? this.add(K.ScopeOf, Rep.Value, 0, f) : n, Math.max(isClosure, isIt)), like ?? EMPTY);
  }

  /** It is known here to have that code. */
  private showsCode(f: i32, code: Code): i32 {
    const op = E.realms.count > 1 ? K.HasCodeIn : K.HasCode, known = this.found(this.recall(op, f, this.sew(code), 0));
    if (known === 0) this.note(op, f, this.sew(code), 0, this.pin());
    return known || this.pin();
  }

  hasCode(f: i32, code: Code, why: Why): i32 {
    const isClosure = this.as(f, Type.Closure, K.AsClosure, why);
    return this.guarded(this.demand(E.realms.count > 1 ? K.HasCodeIn : K.HasCode, Why.Callee, f, this.sew(code)), isClosure);
  }

  private throughGate(op: K, f: i32, self: i32, given: i32[], count: int, handed: int): i32 {
    const all = given.slice(0, count);
    while (all.length < Math.max(count, IN_SPOOLS)) all.push(this.nothing);
    this.lay(all, IN_SPOOLS);
    const now = this.op;
    this.mayLeave = now === Op.Call || now === Op.CallMethod;
    const first = all.slice(0, IN_SPOOLS).map(n => (g.rep[n] === Rep.Real ? this.value(n) : n));
    this.mayLeave = false;
    const values = [self, f, ...first].map(n => this.escaped(n));
    for (const [i, n] of values.entries()) {
      const it = this.add(N.Argument, Rep.None, 0, n);
      [g.unit[8 * it + 1], g.unit[8 * it + 2]] = [i, Number(op === K.Call && i >= 2 + count)];
    }
    const n = this.far(op, Rep.Value);
    g.unit[8 * n + 5] = (count > IN_SPOOLS ? count : Math.min(given.length, count)) + handed;
    return n;
  }

  /** What it yields or returns. `by`: see `callsNative`, or 0. `it`: the record that is done if it throws, and `Stepped` follows, or 0. */
  advance(generator: i32, sent: i32, by: u32, it: i32 = 0): i32 {
    const v = this.escaped(sent);
    const told = (n: i32): i32 => (by === 0 ? n : this.callsNative(n, by));
    let ways = 0;
    const seldom = (op: K): void => {
      const [from, epochs] = [this.branch(), this.epochs.slice()];
      this.follow(from, 0);
      g.isAside[this.block] = true;
      if (it !== 0) g.unit[8 * this.add(K.SetDone, Rep.None, it) + 5] = 1;
      const n = told(this.far(op, Rep.Value, 0, generator, op === K.Advance ? v : 0));
      if (it !== 0) this.add(K.SetDone, Rep.None, it);
      ways = this.give(n, ways);
      this.epochs.set(epochs);
      this.follow(from, 1);
    };
    const begun = this.add(K.Begin, Rep.Value, 0, generator);
    this.asks(K.JNull, begun);
    seldom(K.Advance);
    const co = this.add(K.AsResumable, Rep.Value, 0, begun);
    g.exit[co] = -1;
    const [self, fn, scope] = [K.ReceiverOf, K.FunctionOf, K.ScopeKept].map(op => this.add(op, Rep.Value, 0, co));
    for (const [i, n] of [self, fn, this.nothing, scope, co, v].entries()) g.unit[8 * this.add(N.Argument, Rep.None, 0, n) + 1] = i;
    const result = told(this.far(K.Resume, Rep.Value, 0, 0, generator, it));
    this.asks(K.JThis, result, 0, this.sew(E.HANDED_OVER));
    seldom(K.TakenOver);
    if (it === 0) this.add(K.HasStopped, Rep.None, generator);
    return this.take(this.give(result, ways));
  }

  private resumeByHand(f: NativeFunction, self: i32, sent: i32, into: int): i32 {
    const generator = g.isConstant(self) ? this.compute(K.AsGenerator, Rep.Value, self) : self;
    if (generator === self) this.as(this.escaped(self), Type.Generator, K.AsGenerator);
    const [v, next] = [this.advance(generator, sent, this.sew(f) + 1), this.after];
    const isPlain = this.op === Op.CallMethod && this.unit(1) === into && !this.frame.notes.has(next, Why.NoData);
    if (!isPlain) return this.add(K.ResultOf, Rep.Value, 0, generator, v);
    this.set(1, v);
    const isOver = this.range(this.add(K.IsOver, Rep.Bool, 0, generator), 0, 1);
    [g.exit[isOver], g.why[isOver]] = [this.exitTo(next), Why.NoData];
    return this.resultOf(v, isOver);
  }

  /** On a deep stack, the call is made by who waits for the result. */
  beforeLast(count: int): void {
    const isPlain = count < E.Instead.OfArguments;
    this.isDeep = true;
    if (!isPlain || !this.has(Why.Bounds)) return void this.try(K.IsShallow, isPlain ? Why.Bounds : Why.Round, Rep.None);
    const self = this.unit(2) === E.Instead.NoThis ? this.nothing : this.get(2);
    const [callee, receiver, ...given] = [this.get(1), self, ...this.given(this.unit(3), count)].map<i32>(n => this.escaped(n));
    this.asks(K.JNotNought, this.range(this.add(K.IsDeep, Rep.Bool), 0, 1));
    const [from, epochs, pc] = [this.branch(), this.epochs.slice(), this.pc];
    this.follow(from, 0);
    if (g.type[callee] !== Type.Closure) this.demand(K.IsCallable, Why.Round, callee);
    if (this.block >= 0) {
      this.lay(given);
      this.at(pc + 5);
      const n = this.far(K.CallLast, Rep.Value, 0, callee, receiver);
      g.unit[8 * n + 5] = count;
      this.isUnsettled = false;
      this.add(K.Return, Rep.None, n);
      this.at(pc);
    }
    this.epochs.set(epochs);
    this.follow(from, 1);
  }

  private callAny(f: i32, self: i32, given: i32[]): i32 {
    const [callee, receiver] = [this.escaped(f), this.escaped(self)];
    if (g.type[callee] !== Type.Closure && !this.has(Why.Kind) && !g.isConstant(callee)) this.demand(K.IsCallable, Why.Kind, callee);
    this.lay(given, 0, NOTED);
    const n = this.callsNative(this.far(K.CallAny, Rep.Value, 0, callee, receiver), ON_STACK + given.length);
    g.unit[8 * n + 5] = given.length;
    return n;
  }

  /** It goes round in much code, which is better there once, or has room enough by itself but not here, and learns nothing from what it is given. */
  private standsByItself(code: Code, self: i32, given: i32[]): boolean {
    if (code.ops.length <= TINY || code.ops.length > MADE_FOR_EACH_OTHER || code.isResumable || code.pending !== null || code.source.isTwin) return false;
    const notes = notesOf(code), [places, place] = [notes.calledFrom, this.frame.notes.serial * 0x10000 + (this.pc & 0xffff)];
    if (places.length < 4 && !places.includes(place)) places.push(place);
    const all = code.ops.length + notes.bulk, hasNoRoom = this.inPlace + all > E.tune[3] && all <= E.tune[3];
    if (!this.it.isRich || (places.length < 2 && (this.loop >= 0 || !hasNoRoom)) || notes.size === Infinity || notes.terrain.rounds.length === 0 || code.ops.length + notes.bulk <= 2 * E.tune[2]) return false;
    const tells = (n: i32): boolean => g.op[n] === N.Unborn || g.sample[n] instanceof Closure;
    return !tells(self) && !given.some(tells);
  }

  private helps(code: Code, f: i32): boolean {
    if (!this.it.isRich || this.it.code.notes!.isTimid || code.pending !== null || code.ops.length > MADE_FOR_EACH_OTHER) return false;
    return asksForIterator(code) || (code.notes?.isOfHelper === true && this.codeMadeFor(f) !== null);
  }

  /** `f` is a closure with that code. */
  private runs(code: Code, f: i32, self: i32, target: i32, given: i32[], outcome: Outcome, into: int, mayBeInPlace = true): i32 {
    const mayNeedIt = code.ops.length > E.tune[2] && code.ops.length <= MADE_FOR_EACH_OTHER && code.pending === null;
    const getsOne = mayNeedIt && given.some(n => this.codeMadeFor(n) !== null) && notesOf(code).terrain.rounds.length > 0;
    const helps = this.helps(code, f), isForHere = getsOne || helps || (this.loop >= 0 && this.codeMadeFor(f) !== null);
    if (mayBeInPlace && (helps || !this.standsByItself(code, self, given)) && this.fitsHere(code, f, isForHere)) return this.putInPlace(code, f, self, target, given, outcome, into);
    const gate = E.gateOf(code, g.isConstant(f) ? (g.constantIn(f) as Closure) : null);
    const isMade = target !== this.nothing;
    if (isMade && target !== f) this.add(K.Pass, Rep.None, this.value(target));
    const count = code.needsArguments ? Math.max(given.length, IN_SPOOLS) : code.parameters;
    if (code.pending !== null) return isMade || !this.has(Why.NotRun) ? this.notYet() : this.callAny(f, self, given);
    if (code.isNative && !isMade) return this.callCopy(f, self, given);
    const handed = !isMade ? 0 : target === f ? Handed.ForCallee : Handed.ForTarget;
    const areLaid = code.needsArguments && howToTake(code, given.length) === Takes.Laid;
    if (areLaid && gate < 8 << 16 && code.kind === E.Kind.Normal) return this.callLaid(gate, f, self, given, handed);
    const n = this.throughGate(K.Call, f, self, given, count, handed);
    g.setWide(n, 2, gate);
    const seen = g.sample[f];
    const shape = code.kind === E.Kind.Generator && seen instanceof Closure ? seen.usualShape() : E.NO_SHAPE;
    if (!isMade && code.kind === E.Kind.Normal && code.notes?.returned === Seen.Bool) return this.seen(n, true);
    if (!isMade && code.kind === E.Kind.Normal && code.notes?.returned === Seen.Array) return this.seen(n, NO_ELEMENTS);
    return shape === E.NO_SHAPE ? n : this.seen(n, new E.GeneratorObject(shape, null));
  }

  /** -1 if it does not go in place */
  callInPlace(f: i32, self: i32, outcome: Outcome, into: int): i32 {
    const seen = g.isConstant(f) ? g.constantIn(f) : undefined;
    const code = this.codeMadeFor(f) ?? (seen instanceof Closure && seen.realm === realm ? seen.code : null);
    return code !== null && code.isPlain && this.fitsHere(code, f) ? this.putInPlace(code, f, self, this.nothing, [], outcome, into) : -1;
  }

  private callLaid(gate: u32, f: i32, self: i32, given: i32[], handed: int): i32 {
    const [callee, receiver] = [this.escaped(f), this.escaped(self)];
    this.lay(given);
    const n = this.far(K.CallLaid, Rep.Value, 0, callee, receiver);
    [g.unit[8 * n + 4], g.unit[8 * n + 5]] = [gate >> 3, given.length + handed];
    return n;
  }

  private callCopy(f: i32, self: i32, given: i32[]): i32 {
    const [callee, receiver] = [this.escaped(f), this.escaped(self)];
    this.lay(given);
    const n = this.far(K.CallCopy, Rep.Value, 0, callee, receiver);
    g.unit[8 * n + 5] = given.length;
    return n;
  }

  private notYet(): i32 {
    this.leave(Why.NotRun);
    return 0;
  }

  /** What it is a copy of, if nothing gets it but the method that is being called, which only reads. */
  private originalOf(v: i32): i32 {
    const { values, course, code } = this.frame, at = values.indexOf(v);
    if (g.op[v] !== K.CopyOf || opAt(code, this.pc) !== Op.CallMethod || at !== this.unit(3) || at !== values.lastIndexOf(v)) return v;
    if (g.last[this.block] !== v || (at !== this.unit(1) && course.terrain.isLive(this.after, at))) return v;
    this.put(at, this.constant(this.constants[g.unit[8 * v + 5]]));
    return values[at];
  }

  callKnown(f: i32, holder: i32, given: i32[], outcome: Outcome, into: int, isGetter = false): i32 {
    const it = g.sample[f];
    const self = it instanceof NativeFunction && it.does > Does.ReadsArray && it.does <= Does.SearchesArray ? this.originalOf(holder) : holder;
    if (it instanceof Closure && it.code.isPlain && it.realm === realm) return this.runs(it.code, f, self, this.nothing, given, outcome, into);
    if (it instanceof E.Brief && it.realm === realm) return this.callForeign(it, it.forPlaits(), given) || this.callAny(f, self, given);
    if (!(it instanceof NativeFunction) || it.realm !== realm) return this.callAny(f, self, given);
    const takesAll = it.does === Does.Min || it.does === Does.Max || it.does === Does.Hypot;
    if (given.length > it.arity && isBrief(it.does) && !takesAll) return this.callKnown(f, holder, given.slice(0, it.arity), outcome, into, isGetter);
    if (g.sample[self] instanceof E.JSArray && CHANGE_LISTS.includes(it.name)) this.isNoTable(self);
    if (it.does === Does.Foreign) return this.callForeign(it, foreigners[it.gives], given) || this.callAny(f, self, given);
    if (it.peeks !== E.Peek.Nothing && !this.has(Why.Bounds) && fits(this.typeHere(self), Type.Loose)) return this.peek(self, it.peeks);
    if (it.does === Does.IsOfSort) return this.isOfSort(given.at(0) ?? this.nothing, it.gives);
    const maker = it.does === Does.IsBuffer ? this.constant(realm.bufferConstructor) : 0;
    if (maker !== 0 && this.isInstance(given.at(0) ?? this.nothing, maker, 0)) return this.outcome();
    if (it === realm.iteratorSelf) return self;
    if (it.does === Does.Call) return this.call(self, given.at(0) ?? this.nothing, given.slice(1), into);
    const collected = outcome === Outcome.Result && given.length === 1 ? this.listFrom(it, self, given, into) : -1;
    if (collected >= 0) return collected;
    const lent = outcome === Outcome.Result && realm.twinned.get(it.name)?.[0] === it.serial ? this.callLent(f, it, self, given, into) : -1;
    if (lent >= 0) return lent;
    const isReflected = it === realm.reflectApply && given.length === 3 && g.isConstant(given[0]) && E.isCallable(g.constantIn(given[0]));
    const reflected = isReflected ? this.itemsOf(given[2]) : null;
    if (reflected !== null) return this.call(given[0], given[1], reflected, into, true);
    const isToBe = given.length === 2 && (this.isListToBe(given[1]) || this.isArgumentsToBe(given[1]));
    const isWritten = isToBe && this.isCallOfMethod && g.rep[self] === Rep.Value && !this.has(Why.Bounds);
    const isApplied = it.does === Does.Apply && given.length === 2 && (g.isConstant(self) ? E.isCallable(g.constantIn(self)) : isWritten);
    if (isApplied && !g.isConstant(self) && g.type[self] !== Type.Closure) this.demand(K.IsCallable, Why.Bounds, this.escaped(self));
    const items = isApplied ? (this.namedBy(self, given[1]) ?? this.fewElements(given[1], MOST_LISTED)) : it.does === Does.Construct ? this.itemsOf(given.at(1) ?? 0) : null;
    if (items !== null && isApplied) return this.call(self, given[0], items, into, true);
    if (it.does === Does.Apply) return this.callAny(f, self, given);
    if (it.does === Does.Bind && given.length > 0 && this.likely(self, 0) === Seen.Closure && !this.has(Why.Kind)) return this.bind(self, given);
    if (it.does === Does.Bind && given.length < 2 && this.seemsUntouched(self)) return this.bindNative(self, given.at(0) ?? this.nothing);
    if (items !== null && it.does === Does.Construct && this.isMadeInPlace(given[0], given.at(2) ?? given[0])) return this.madeFor(given[0], given.at(2) ?? given[0], items, into);
    if (it.does === Does.Next && g.sample[self] instanceof E.GeneratorObject && !this.has(Why.Kind) && (g.isConstant(self) || this.mayBe(self, Type.Generator))) {
      return this.resumeByHand(it, self, given.at(0) ?? this.nothing, into);
    }
    const level = it.does === Does.Something && given.length === 1 && it.isOfLanguage ? LEVELS.indexOf(it.name) : -1;
    if (level >= 0 && g.rep[given[0]] === Rep.Value && !this.has(Why.NoData) && (level > 0 || (this.likely(given[0], 0) & ~Seen.Object) === 0)) return this.levelOf(given[0], level);
    const sum = it.does === Does.LittleWithText && it.name === "concat" ? this.sumOf([self, ...given]) : 0;
    if (sum !== 0) return sum;
    const parts = it.does === Does.LittleWithText && it.name === "split" && given.length === 1 ? this.partsKnown(self, given[0]) : 0;
    if (parts !== 0) return parts;
    const unit = it.does === Does.LittleWithText && it.name === "at" ? this.unitFromEitherEnd(self, given.at(0) ?? 0) : this.steppedOver(it, self);
    if (unit !== 0) return unit;
    if (it === realm.arraySlice && this.isArgumentsToBe(self) && given.every(n => g.isConstant(n) && g.rep[n] === Rep.Int)) {
      const [from, to] = [given.length > 0 ? g.low[given[0]] : 0, given.length > 1 ? g.low[given[1]] : MOST_LISTED];
      return this.newList(this.itemsOf(self)!.slice(from, to));
    }
    const longer = it === realm.arrayConcat ? this.joinedLists(self, given) : 0;
    if (longer !== 0) return longer;
    const listed = this.isListToBe(self) ? this.ofListToBe(it, self, given) : it.does === Does.Join ? this.joinedModel(self, given) : 0;
    if (listed !== 0) return listed;
    const found = it.does === Does.SearchesArray && given.length === 1 && it.name !== "lastIndexOf" ? this.searchAmong(self, given[0], it.name === "includes") || this.searchWords(self, given[0], it.name === "includes") : 0;
    if (found !== 0) return found;
    const model = g.type[self] === Type.Array && this.onlyReads(it, given) ? this.modelOf(self) : self;
    if (model !== self) return this.callKnown(f, model, given, outcome, into, isGetter);
    const mayWait = (it.does === Does.Exec || it.does === Does.Match) && given.length === 1 && outcome === Outcome.Result;
    const done = (mayWait ? this.matchToBe(it.does === Does.Exec, self, given[0], into) : 0) || this.inPlaceOf(it.does, self, given);
    if (done !== 0) return done;
    const walker = it.does === Does.Walks ? this.walkerForLoop(it, self, into) : 0;
    if (walker !== 0) return walker;
    if (it.does === Does.MakesTime && given.length > 0 && !isGetter && given.every(n => this.willBeNumber(n))) return this.makeTime(it, this.escaped(self), given);
    const isOfText = (it.does >= Does.LittleWithText && it.does < Does.ReadsArray) || it.does === Does.CodePointAt;
    const isLittle = (it.does >= Does.Little && it.does < Does.LittleWithText) || (isOfText && [self, ...given].every(n => this.isPrimitive(n))) || this.isLittleTo(self, it.does, given);
    const receiver = this.escaped(self);
    if (isLittle && it.does === Does.SearchesArray && given.length === 1 && it.name !== "lastIndexOf") return this.search(self, given[0], it.name === "includes");
    if (isLittle && it === realm.arraySlice && given.length <= 2 && given.every(n => g.rep[n] === Rep.Int || this.likely(n, 0) === Seen.Int)) return this.partOfArray(self, given);
    if (isLittle && it.does === Does.ChangesArray && it.name === "reverse") return this.turnRound(self);
    if (isLittle && it.name === "unshift" && given.length === 1 && this.lengthSeen(self) < 32) return this.putFirst(self, given[0]);
    if (it.does === Does.ChangesWeak && it.name === "set" && given.length === 2 && this.isHeldAsUsual(self, given[0])) return this.putWeakly(receiver, given);
    if (it.does === Does.Get && given.length === 2 && this.isByName(given[0], given[1], 0, 0)) return this.callsNative(this.byName(given[0], given[1]), this.sew(it) + 1);
    if (it === realm.arrayValues && this.shapeOf(self) === realm.arrayShape && this.mayBe(self, Type.Array)) {
      this.array(self);
      const made = this.seen(this.add(K.NewWalker, Rep.Value, 0, self), iteratorLike(it, g.constantIn(self)));
      g.unit[8 * made + 6] = E.Gives.Values;
      this.hasShape(made, realm.iteratorShapes[E.Steps.Array], made);
      return made;
    }
    if (this.typeHere(self) === Type.Text && it === realm.stringProto.getOwn(E.symIterator).value && realm.stringIteration.areIntact()) {
      const made = this.seen(this.add(K.NewTextWalker, Rep.Value, 0, self), new E.StringIterator("", 0));
      this.hasShape(made, realm.iteratorShapes[E.Steps.String], made);
      return made;
    }
    const reader = it.does === Does.Walks ? this.readerOf(it, self) : 0;
    if (reader !== 0) return reader;
    const mayBeNative = (n: i32): boolean => g.type[n] !== Type.Closure && (this.kinds(n) & Seen.Object) !== 0;
    const isNoted = !isLittle && given.slice(0, 2).some(mayBeNative) && mayBeNative(given.at(E.argumentCalledBy(it)) ?? this.nothing);
    const n = isNoted ? this.callAny(f, receiver, given) : this.callNative(it, receiver, given, isLittle);
    const target = it.does === Does.Bind && given.length > 0 && g.isConstant(self) ? g.constantIn(self) : undefined;
    const isKept = target instanceof NativeFunction && target.realm === realm && (isBrief(target.does) || realm.nextMethods.includes(target));
    if (isKept) this.bound.set(n, [self, ...given]);
    if (isLittle && it.does >= Does.ChangesArray) this.isRearranged();
    if (isLittle && it.name === "split") this.hasShape(n, realm.arrayShape, n);
    if (it.does === Does.ChangesWeak || (it.does >= Does.MapPut && it.does < Does.MapSize)) this.change(Heap.Entries);
    if (it.does === Does.Walks) this.seen(n, iteratorLike(it, g.constantIn(self)));
    const list = it.does >= Does.ReadsArray && it.does <= Does.Splice && g.sample[self] instanceof E.JSArray ? g.sample[self] : NO_ELEMENTS;
    if (it.gives === Seen.Typed) this.seen(n, g.sample[self] instanceof E.TypedArray ? g.sample[self] : EMPTY);
    else if (it.gives !== 0) this.seen(n, it.gives === Seen.Text ? "?" : it.gives === Seen.Int ? 1 : it.gives === Seen.Array ? list : new E.MatchArray(3, [], "", null));
    const isInTraces = !isGetter || (it.isOfLanguage && this.op === Op.GetProp);
    return isInTraces && !isNoted ? this.callsNative(n, g.unit[8 * n + 5] + 1) : n;
  }

  /** As many elements as the function has names for, if it does not ask for the others */
  private namedBy(f: i32, list: i32): i32[] | null {
    const it = g.isConstant(f) ? g.constantIn(f) : undefined, seen = g.sample[list];
    if (!(it instanceof Closure) || it.code.pending !== null || it.code.needsArguments || it.code.parameters > 4 || this.itemsOf(list) !== null) return null;
    if (this.likely(list, 0) !== Seen.Array || !this.mayBe(list, Type.Array) || this.has(Why.Bounds) || this.has(Why.Kind) || E.epochs.indexedProtos) return null;
    this.relies = true;
    const isArray = this.array(this.escaped(list)), all: i32[] = [];
    this.try(K.IsBelow, Why.Bounds, Rep.None, this.lengthOfArray(list), this.constant(4096));
    for (let k = 0; k < it.code.parameters; k++) {
      const n = this.guarded(this.compute(K.GetAtOrNothing, Rep.Value, list, this.constant(k), this.elementsIn(list), Why.Bounds), isArray);
      all.push(this.seen(n, seen instanceof E.JSArray && k < seen.elems.length ? seen.elems[k] : EMPTY));
    }
    return all;
  }

  private callNative(it: NativeFunction, receiver: i32, given: i32[], isLittle: boolean): i32 {
    this.lay(given);
    const n = isLittle ? this.mayThrow(this.add(K.CallNative, Rep.Value, 0, receiver)) : this.far(K.CallNative, Rep.Value, 0, receiver);
    g.unit[8 * n + 3] = given.length;
    g.unit[8 * n + 5] = this.sew(it);
    return n;
  }

  /** Where `next` is called on what is in that register, if that follows. Else -1. */
  private callOfNext(holder: int): int {
    const [code, next] = [this.frame.code, this.after];
    if (opAt(code, next) !== Op.GetProp || code.caches[code.ops[next + 3]].key !== "next") return -1;
    const call = (next + sizeAt(code, next)) >>> 0;
    const isIt = opAt(code, call) === Op.CallMethod && code.ops[call + 2] === code.ops[next + 1] && code.ops[call + 3] === holder;
    return isIt && code.ops[call + 5] === 0 ? call : -1;
  }

  /** The instruction that goes through the result, here or in a caller, if nothing else gets it. Else 0. */
  private whoSteps(into: int): int {
    const { code, course, notes, feeds } = this.frame, next = this.after, op = opAt(code, next);
    if (this.unit(1) !== into || op === Op.Return) return this.unit(1) === into && code.ops[next + 1] === into ? feeds : 0;
    if (op !== Op.GetIter && op !== Op.PatternIter && (op !== Op.ArraySpread || notes.timesAt(next) > 0)) return 0;
    return code.ops[next + 2] === into && (code.ops[next + 1] === into || !course.terrain.isLive(next + sizeAt(code, next), into)) ? op : 0;
  }

  /** If nothing but the loop that follows gets it, or one call of `next`. Else 0. */
  private walkerForLoop(f: NativeFunction, self: i32, into: int): i32 {
    const { code, course, notes } = this.frame, next = this.after, seen = g.sample[self];
    if (opAt(code, this.pc) !== Op.CallMethod || this.unit(1) !== into) return 0;
    const isSingle = seen instanceof E.Collection && f.name !== "entries", op = this.whoSteps(into);
    const isSpread = op === Op.ArraySpread && (isSingle || seen instanceof E.JSMap);
    const isConsumed = opAt(code, next) === Op.GetProp && code.ops[next + 2] === into && E.isConsumer(code.caches[code.ops[next + 3]].value);
    if (op !== Op.GetIter && !isSpread && !isConsumed && !(isSingle && op === Op.PatternIter) && !(op === Op.IterStep && (isSingle || f === realm.arrayValues))) {
      const last = isSingle && code.ops[next + 2] === into ? this.callOfNext(into) : -1;
      if (last < 0 || notes.timesAt(last) > 0 || (code.ops[last + 1] !== into && course.terrain.isLive(last + sizeAt(code, last), into))) return 0;
    }
    const like = iteratorLike(f, g.constantIn(self));
    if (!(like instanceof E.KeyedIterator) || !this.mayWait || this.has(Why.Kind) || g.rep[self] !== Rep.Value) return 0;
    const ofLists = seen instanceof E.TypedArray ? realm.typedShapes[0].proto!.shape.proto! : realm.arrayProto;
    const holder = seen instanceof E.JSMap ? realm.mapShape.proto! : seen instanceof E.JSSet ? realm.setShape.proto! : ofLists;
    if (holder.getOwn(E.keyOfString(f.name)).value !== f) return 0;
    const inner = seen instanceof E.JSArray && seen.isFrozen ? this.thawed(self, 0) : 0;
    if (inner !== 0) return this.seen(this.newWalker(inner, like.gives), like);
    const isPacked = seen instanceof E.JSArray && this.isPackedHere(self, 0, true);
    if (seen instanceof E.JSArray && !isPacked && (seen.sparse || !this.mayBe(self, Type.Array))) return 0;
    if (seen instanceof E.TypedArray && (this.has(Why.Bounds) || !this.mayBe(self, Type.Typed) || this.kindOfTyped(self) === 0)) return 0;
    if (isPacked) this.lengthOfDoubles(this.escaped(self));
    else if (seen instanceof E.TypedArray) this.lengthOfTyped(this.escaped(self));
    else if (seen instanceof E.JSArray) this.array(this.escaped(self));
    else this.compute(seen instanceof E.JSMap ? K.AsMap : K.AsSet, Rep.Part, this.escaped(self));
    const walker = this.newWalker(self, like.gives);
    g.unit[8 * walker + 7] = isPacked ? 1 : 0;
    return this.seen(walker, like);
  }

  /** What goes over a map or a set, or 0 */
  private readerOf(f: NativeFunction, self: i32): i32 {
    const like = iteratorLike(f, g.constantIn(self));
    if (!(like instanceof E.CollectionIterator) || this.has(Why.Kind)) return 0;
    const shape = like.steps === E.Steps.Map ? realm.mapShape : realm.setShape;
    if (this.shapeOf(self) !== shape || shape.proto!.getOwn(E.keyOfString(f.name)).value !== f) return 0;
    this.compute(shape === realm.mapShape ? K.AsMap : K.AsSet, Rep.Part, self);
    const made = this.seen(this.add(K.NewWalker, Rep.Value, 0, self), like);
    g.unit[8 * made + 6] = like.gives;
    this.hasShape(made, realm.iteratorShapes[like.steps], made);
    return made;
  }

  private isOfSort(v: i32, sort: int): i32 {
    const op = sort === Sort.View ? K.IsView : K.IsOfSort;
    return this.range(this.compute(op, Rep.Bool, this.value(v), 0, Heap.Nothing, Why.Kind, sort + 1), 0, 1);
  }

  private peek(self: i32, what: E.Peek): i32 {
    const [n, seen] = [this.add(K.Peek, Rep.Value, 0, this.escaped(self)), g.sample[self]];
    g.unit[8 * n + 5] = what;
    this.try(K.IsSomething, Why.Bounds, Rep.None, n);
    return seen instanceof E.JSObject ? this.seen(n, seen.atHand(what)) : n;
  }

  private bind(f: i32, given: i32[]): i32 {
    const isClosure = this.as(this.escaped(f), Type.Closure, K.AsClosure);
    this.guarded(this.demand(K.IsAsMade, Why.Kind, f, 0, Heap.Shapes), isClosure);
    const [self, isOne] = [this.escaped(given[0]), given.length === 2];
    if (given.length > 2) this.lay(given.slice(1));
    const n = isOne ? this.add(K.BindOne, Rep.Value, 0, f, self, this.escaped(given[1])) : this.add(given.length > 2 ? K.Bind : K.BindThis, Rep.Value, 0, f, self);
    if (given.length === 1) this.hasShape(n, realm.functionShape, n);
    g.unit[8 * n + 5] = given.length - 1;
    g.can[n] = Seen.Object;
    this.note(K.IsCallable, n, 0, this.epochOf(Heap.Nothing), n);
    this.bound.set(n, [f, ...given]);
    return n;
  }

  private seemsUntouched(f: i32): boolean {
    const it = g.isConstant(f) ? g.constantIn(f) : undefined;
    return it instanceof NativeFunction && it.realm === realm && E.isAsInstalled(it) && !this.has(Why.Kind);
  }

  private bindNative(f: i32, self: i32): i32 {
    this.demand(K.IsUntouched, Why.Kind, 0, this.sew(g.constantIn(f)), Heap.Shapes);
    const n = this.add(K.BindNative, Rep.Value, 0, this.escaped(self));
    g.unit[8 * n + 5] = this.sew(g.constantIn(f));
    this.hasShape(n, realm.functionShape, n);
    g.can[n] = Seen.Object;
    this.note(K.IsCallable, n, 0, this.epochOf(Heap.Nothing), n);
    this.bound.set(n, [f, self]);
    return n;
  }

  private newPromise(executor: i32, into: int): i32 {
    this.as(executor, Type.Closure, K.AsClosure);
    return this.runTwin(E.Errand.Promise, this.nothing, [executor], into);
  }

  /** There is a script for the instruction. */
  mayRunTwin(step: E.Errand): boolean {
    return (this.frame.notes.twins.get(this.pc * 8 + step)?.realm ?? realm) === realm;
  }

  runTwin(step: E.Errand, self: i32, given: i32[], into: int): i32 {
    const all = this.frame.notes.twins, key = this.pc * 8 + step;
    if (!all.has(key)) {
      const twin = E.twinOfStep(step, this.frame.code.source, this.pc);
      E.compile(twin, twin.pending!);
      all.set(key, E.newClosure(twin, realm.globalScope));
    }
    return this.runs(all.get(key)!.code, this.constant(all.get(key)!), self, this.nothing, given, step === E.Errand.Spread ? Outcome.None : Outcome.Result, into);
  }

  /** This and those that follow: 0 if it is left to the function. */
  private inPlaceOf(does: Does, self: i32, given: i32[]): i32 {
    if (does === Does.At || (does === Does.TypedAt && g.sample[self] instanceof E.TypedArray)) return this.elementFromEitherEnd(self, given);
    if (does === Does.TypedAt) return 0;
    if (does >= Does.MapHas && does <= Does.LookUp) return this.ofCollection(does, self, given);
    if (does >= Does.Slice && does <= Does.TrimEnd) return this.ofText(does, self, given);
    if (does !== Does.Something && does < Does.Little) return this.doInPlace(does, self, given);
    const known = this.aboutNumber(does, given), asks = does >= Does.IsOwnNaN && does <= Does.IsSafeInteger && given.length > 0;
    if (known === 0 && asks && g.rep[given[0]] === Rep.Real && does === Does.IsSafeInteger) return this.range(this.compute(K.IsSafeReal, Rep.Bool, given[0]), 0, 1);
    return known !== 0 || !asks ? known : this.range(this.compute(K.IsNotANumber + does - Does.IsOwnNaN, Rep.Bool, this.escaped(given[0])), 0, 1);
  }

  private ofText(does: Does, self: i32, given: i32[]): i32 {
    const seems = (n: i32, kind: int, type: Type): boolean => (this.likely(n, 0) & ~kind) === 0 && (this.kinds(n) & kind) !== 0 && (g.rep[n] !== Rep.Value || this.mayBe(n, type));
    const op = K.Slice + does - Does.Slice, cuts = does < Does.IndexInText, numbers = given.slice(cuts ? 0 : 1);
    if (this.has(Why.Kind) || !seems(self, Seen.Text, Type.Text)) return 0;
    if (does >= Does.LowerCase) return this.text(self), this.givesText(this.add(op, Rep.Value, 0, self));
    if (given.length < 1 || given.length > 2 || !numbers.every(n => g.rep[n] !== Rep.Bool && seems(n, Seen.Int, Type.Value)) || !(cuts || seems(given[0], Seen.Text, Type.Text))) return 0;
    this.text(self);
    if (!cuts) this.text(given[0]);
    const [first, last] = [cuts ? this.int(given[0]) : given[0], given.length > 1 ? this.int(given[1]) : this.constant(cuts || does >= Does.EndsWith - 1 ? 2147483647 : 0)];
    const isName = does === Does.Slice && this.is(first, 8) && this.is(last, -1);
    if (isName && this.is(self, "[object Object]")) return this.constant("Object");
    if (isName && g.op[self] === K.TagOfAny) return this.givesText(this.add(K.NameInTag, Rep.Value, 0, self));
    const only = cuts ? this.placeOfOnlyUnit(op, self, first, last) : 0;
    if (cuts) return only !== 0 ? this.charAt(self, only, K.CharOrNone) : this.cut(op, self, first, last);
    const unit = given.length === 1 && g.isConstant(first) ? g.constantIn(first) : undefined;
    if (typeof unit === "string" && unit.length === 1 && (op === K.StartsWith || op === K.EndsWith)) {
      return this.range(this.compute(op === K.EndsWith ? K.EndsIn : K.BeginsWith, Rep.Bool, self, 0, Heap.Nothing, Why.Kind, unit.charCodeAt(0)), 0, 1);
    }
    if (typeof unit === "string" && unit.length === 1 && op === K.LastIndexInText) {
      return this.range(this.compute(K.LastPlaceOf, Rep.Int, self, 0, Heap.Nothing, Why.Kind, unit.charCodeAt(0)), -1, E.MAX_STRING_LENGTH);
    }
    const [what, like] = [g.isConstant(first) ? g.constantIn(first) : undefined, g.sample[self]];
    const seemsWide = typeof like === "string" && !isInParts(like) && unitsOf(like) instanceof Wide;
    if (typeof what === "string" && what.length >= 2 && what.length <= 16 && unitsOf(atom(what)) instanceof Narrow && !seemsWide) {
      if (op === K.StartsWith && g.low[last] >= 0) return this.hasAt(self, last, what);
      if (op === K.EndsWith && given.length === 1) return this.hasAt(self, this.add(K.SubWrap, Rep.Int, 0, this.lengthOfText(self), this.constant(what.length)), what);
    }
    const isPlace = op === K.IndexInText || op === K.LastIndexInText;
    return this.range(this.add(op, isPlace ? Rep.Int : Rep.Bool, 0, self, first, last), isPlace ? -1 : 0, isPlace ? E.MAX_STRING_LENGTH : 1);
  }

  private partsKnown(self: i32, separator: i32): i32 {
    const [text, by] = [g.constantIn(self), g.constantIn(separator)];
    if (!g.isConstant(self) || !g.isConstant(separator) || typeof text !== "string" || typeof by !== "string" || text.length > 1024) return 0;
    const all = text.split(by);
    if (all.length <= 8) return this.newList(all.map<i32>(it => this.constant(atom(it))));
    const literal = new E.ArrayLiteral(all.map<E.JS | Empty>(it => atom(it)), all.length);
    literal.isNeeded = true;
    return this.newCopy(literal, Born.Elsewhere);
  }

  /** If they seem to be narrow, else 0 */
  private fromFewUnits(given: i32[]): i32 {
    const isNarrow = (n: i32): boolean => this.likely(n, 0) === Seen.Int && g.rep[n] !== Rep.Bool && g.low[n] < 256 && !(g.numberOf(n) >= 256);
    if (given.length < 2 || given.length > 3 || !given.every(isNarrow)) return 0;
    const all = given.map<i32>(n => this.compute(K.FromCharCode, Rep.Value, this.unitIn(this.int(n))));
    return this.givesText(all.length === 2 ? this.concat(all[0], all[1]) : this.concat3(all[0], all[1], all[2]));
  }

  private sumOf(parts: i32[]): i32 {
    const isText = (n: i32): boolean => this.likely(n, 0) === Seen.Text && g.rep[n] === Rep.Value && this.mayBe(n, Type.Text);
    const isBrief = (n: i32): boolean => this.likely(n, 0) !== 0 && (this.likely(n, 0) & ~(Seen.Number | Seen.Bool | Seen.Nullish)) === 0;
    if (parts.length < 2 || parts.length > 8 || this.has(Why.Kind) || !isText(parts[0]) || !parts.every(n => isText(n) || isBrief(n))) return 0;
    const texts = parts.map<i32>(n => (isText(n) ? (this.text(n), n) : this.stringOf(n)));
    return texts.includes(0) ? 0 : this.joinAll(this.fewer(texts));
  }

  /** Texts that are known and follow each other are one. */
  fewer(texts: i32[]): i32[] {
    const all: i32[] = [];
    for (const it of texts) {
      const [word, before] = [g.isConstant(it) ? g.constantIn(it) : undefined, all.length > 0 && g.isConstant(all.at(-1)!) ? g.constantIn(all.at(-1)!) : undefined];
      if (typeof word === "string" && typeof before === "string" && word.length + before.length < 256) all[all.length - 1] = this.constant(before + word);
      else if (word !== "") all.push(it);
    }
    return all;
  }

  /** Of up to eight */
  joinAll(texts: i32[]): i32 {
    if (texts.length < 2) return texts.at(0) ?? this.constant("");
    if (texts.length <= 3) return texts.length === 2 ? this.concat(texts[0], texts[1]) : this.concat3(texts[0], texts[1], texts[2]);
    this.lay(texts);
    const n = this.mayThrow(this.add(K.Join, Rep.Value));
    g.unit[8 * n + 5] = texts.length;
    return n;
  }

  private joinedBy(items: i32[], between: i32): i32 {
    const isNothing = (n: i32): boolean => (this.kinds(n) & ~Seen.Nullish) === 0, seems = (n: i32): int => (g.rep[n] === Rep.Value ? this.likely(n, 0) : Seen.Int);
    const isEasy = (n: i32): boolean => isNothing(n) || (seems(n) === Seen.Text && this.mayBe(n, Type.Text)) || (seems(n) === Seen.Int && (this.kinds(n) & ~Seen.Object) !== 0);
    const isEmpty = g.isConstant(between) && g.constantIn(between) === "";
    if (this.has(Why.Kind) || this.kinds(between) !== Seen.Text || items.length > (isEmpty ? 8 : 4) || !items.every(isEasy)) return 0;
    const all: i32[] = [];
    for (const it of items) {
      if (all.length > 0) all.push(between);
      if (isNothing(it)) all.push(this.constant(""));
      else if (g.rep[it] !== Rep.Value) all.push(this.textOf(it, 0));
      else all.push(seems(it) === Seen.Int ? this.textOfInt(this.int(it)) : (this.text(it), it));
    }
    return this.joinAll(this.fewer(all));
  }

  /** What a method of arrays comes to on a list that is not made, or 0 */
  private ofListToBe(f: NativeFunction, list: i32, given: i32[]): i32 {
    const count = g.low[this.lengthOfArray(list)], items = this.itemsOf(list)?.slice() ?? null, room = this.roomInList(list);
    if (E.epochs.indexedProtos) return 0;
    this.relies = true;
    if (f.does === Does.Fill) return given.length === 1 && this.putInList(list, 0, new Array<i32>(count).fill(given[0])) ? list : 0;
    if (items === null) return 0;
    if (f.does === Does.Join) return this.joinedBy(items, given.at(0) ?? this.constant(","));
    if (f === realm.arraySlice && given.every(n => g.isConstant(n) && g.rep[n] === Rep.Int) && this.isLittleTo(list, f.does, given)) {
      return this.newList(items.slice(given.length > 0 ? g.low[given[0]] : 0, given.length > 1 ? g.low[given[1]] : count));
    }
    if (room < 0) return 0;
    if (f.does === Does.Pop || f.does === Does.Shift) return this.relist(list, f.does === Does.Pop ? items.slice(0, -1) : items.slice(1)), items.at(f.does === Does.Pop ? -1 : 0) ?? this.nothing;
    if (f.does !== Does.ChangesArray) return 0;
    if (f.name === "reverse") return this.relist(list, items.toReversed()), list;
    if (!this.appendTo(list, given)) return 0;
    this.relist(list, [...given, ...items]);
    return this.constant(count + given.length);
  }

  /** Whether that text of 2 to 16 narrow units is there */
  private hasAt(text: i32, at: i32, what: string): i32 {
    const n = this.add(what.length < 4 ? K.HasHalvesAt : what.length < 8 ? K.HasWordsAt : K.HasEightsAt, Rep.Bool, 0, text, at);
    [g.unit[8 * n + 5], g.unit[8 * n + 6]] = [this.sew(what), what.length];
    return this.range(n, 0, 1);
  }

  private cut(op: K, text: i32, first: i32, last: i32): i32 {
    const by = (op: int) => (): i32 => this.givesText(this.add(op, Rep.Value, 0, text, first, last)), s = g.sample[text];
    if (first === last && op !== K.Substr) return this.constant("");
    if (op === K.Substr || this.highest(first) < 0 || (typeof s === "string" && isInParts(s))) return by(op)();
    const [any, few] = [by(op), by((typeof s === "string" && unitsOf(s) instanceof Wide ? K.SliceWide : K.SliceFew) + op - K.Slice)];
    const isSum = (g.op[last] === K.Add || g.op[last] === K.AddWrap) && g.input[4 * last + 1] === first && g.isConstant(g.input[4 * last + 2]);
    if (isSum) return g.low[g.input[4 * last + 2]] <= 16 ? few() : any();
    if (this.lowest(last) >= 0 && this.highest(last) - this.lowest(first) <= 16) return few();
    const isFromEnd = this.highest(last) < 0 || this.is(last, 2147483647);
    if (!isFromEnd && this.lowest(last) - this.highest(first) > 16) return any();
    const count = this.compute(K.SubWrap, Rep.Int, isFromEnd ? this.lengthOfText(text) : last, first);
    return this.givesText(this.either(K.JLt, count, this.constant(this.is(last, 2147483647) || !isFromEnd ? 17 : 18), few, any));
  }

  /** If the part is that unit or nothing. Else 0. */
  private placeOfOnlyUnit(op: K, text: i32, first: i32, last: i32): i32 {
    if (op !== K.Substring && this.is(first, -1) && this.is(last, 2147483647)) {
      return this.compute(K.AddWrap, Rep.Int, this.lengthOfText(text), first);
    }
    const isSum = (g.op[last] === K.Add || g.op[last] === K.AddWrap) && g.input[4 * last + 1] === first && this.is(g.input[4 * last + 2], 1);
    const isOne = op === K.Substr ? this.is(last, 1) : isSum || (g.isConstant(first) && this.is(last, g.low[first] + 1));
    return isOne && (this.lowest(first) >= 0 || (this.highest(first) >= 0 && !this.has(Why.Bounds))) ? first : 0;
  }

  private stringOf(v: i32): i32 {
    if ((this.likely(v, 0) & Seen.Object) !== 0) return 0;
    if ((this.kinds(v) & Seen.Other) !== 0 && this.likely(v, 0) !== Seen.Text) this.demand(K.IsNoSymbol, Why.Kind, v);
    return this.textOf(v, 0);
  }

  /** Of what is no object, else 0. */
  textOf(v: i32, k: int): i32 {
    if (this.kinds(v) === Seen.Text) return v;
    if (g.rep[v] === Rep.Int) return this.textOfInt(v);
    const likely = this.likely(v, k), mayBeObject = (this.kinds(v) & Seen.Object) !== 0;
    if (mayBeObject && (this.frame.notes.timesAt(this.pc) > 1 || (likely & Seen.Object) !== 0)) return 0;
    if ((likely & ~Seen.Text) === 0 && !this.has(Why.Kind) && this.frame.notes.timesAt(this.pc) === 0 && this.mayBe(v, Type.Text)) return this.text(v), v;
    if (mayBeObject) this.demand(K.IsPrimitive, Why.Kind, v);
    return this.textOfPrimitive(v);
  }

  textOfPrimitive(v: i32): i32 {
    return this.givesText(this.mayThrow(this.add(K.TextOf, Rep.Value, 0, this.value(v))));
  }

  private givesText(n: i32): i32 {
    g.can[n] = Seen.Text;
    return this.seen(n, "?");
  }

  private passing(n: i32, takes: Passed): Passed {
    if (takes < Passed.Whole) return takes;
    const likely = this.has(Why.Bounds) ? 0 : this.likely(n, 0);
    if (likely === Seen.Typed) return takes !== Passed.Whole && this.mayBe(n, Type.Typed) ? Passed.Place : Passed.Otherwise;
    if (likely === 0 || takes === Passed.Place) return Passed.Otherwise;
    return (likely & ~(Seen.Number | Seen.Other)) === 0 ? Passed.Whole : Passed.Otherwise;
  }

  private wordFrom(n: i32, way: Passed): i32 {
    if (way === Passed.Int) return this.long(n);
    if (way === Passed.Whole) return this.allOf(n);
    const isTyped = this.as(n, Type.Typed, K.AsTyped, Why.Bounds);
    return this.guarded(this.try(K.PlaceOf, Why.Bounds, Rep.Long, 0, n), isTyped);
  }

  private pass(n: i32, way: Passed): i32 {
    if (way === Passed.Otherwise) return this.mayThrow(this.try(K.PassOtherwise, Why.Kind, Rep.None, n));
    return way < Passed.Whole ? this.add(way === Passed.Real ? K.PassReal : K.PassInt, Rep.None, n) : this.add(K.PassWord, Rep.None, this.wordFrom(n, way));
  }

  private callDirect(f: E.JSObject, it: Direct, words: i32[]): i32 {
    const [b, c] = [0, 1].map(i => words.at(i) ?? this.long(this.constant(0)));
    const rep = it.bits === 32 ? Rep.Uint : it.bits !== 0 || it.gives === Passed.Nothing ? Rep.Int : Rep.Value;
    const n = it.isLeaf && rep !== Rep.Value ? this.leaf(it, K.LeafForInt, rep, b, c) : this.callsNative(this.far(rep === Rep.Value ? K.CallForValue : K.CallForInt, rep, 0, b, c), this.sew(f) + 1);
    g.unit[8 * n + 5] = this.sew(it);
    return it.gives === Passed.Nothing ? this.nothing : this.cutTo(n, it.bits);
  }

  /** What makes it cease to be one changes all of the heap. */
  private leaf(it: Direct, op: K, rep: Rep, b: i32 = 0, c: i32 = 0): i32 {
    this.demand(K.IsLeaf, Why.Grown, 0, this.sew(it), Heap.Entries);
    const n = this.add(op, rep, 0, b, c);
    g.unit[8 * n + 5] = this.sew(it);
    this.change(Heap.Bytes);
    return n;
  }

  private readForeign(it: Reading, given: i32[]): i32 {
    if (given.length === 0 || this.has(Why.Bounds) || given.slice(0, 2).some(n => (this.likely(n, 0) & ~Seen.Number) !== 0)) return 0;
    const [address, offset] = [this.number(given[0]), given.length > 1 ? this.int(given[1], 0, Why.Bounds) : this.constant(0)];
    if (address === 0 || offset === 0) return 0;
    const n = this.try(it.bits === 0 ? K.RealAt : K.IntAt, Why.Bounds, it.bits === 0 ? Rep.Real : it.bits === 32 ? Rep.Uint : Rep.Int, 0, this.allOf(address), offset);
    g.unit[8 * n + 5] = this.sew(it);
    return this.cutTo(n, it.bits);
  }

  private callForeign(f: E.JSObject, it: Foreigner | null, given: i32[]): i32 {
    if (it === null || this.has(Why.Kind)) return 0;
    if (it instanceof Reading) return this.readForeign(it, given);
    if (given.length !== it.places.length) return 0;
    const sewn = this.sew(it), ways = given.map<Passed>((n, i) => this.passing(n, it.takes[i]));
    const numbers = given.map((n, i) => (ways[i] === Passed.Whole ? n : ways[i] === Passed.Int || ways[i] === Passed.Real ? this.number(n) : this.escaped(n)));
    if (numbers.includes(0)) return 0;
    const all = numbers.map((each, k) => (ways[k] === Passed.Int ? this.bits(each) : ways[k] === Passed.Real ? this.real(each) : each));
    if (it instanceof Direct && it.isLeaf && it.isOfReals) return this.leaf(it, K.LeafForReal, Rep.Real, all[0], all[all.length - 1]);
    const direct = it instanceof Direct && it.isBrief && !ways.slice(0, 2).includes(Passed.Otherwise) ? it : null;
    for (const [i, n] of all.entries()) {
      if (direct !== null && i < 2) continue;
      const put = this.pass(n, ways[i]);
      g.unit[8 * put + 5] = ways[i] !== Passed.Otherwise ? it.places[i] : sewn;
      if (ways[i] === Passed.Otherwise) g.unit[8 * put + 3] = i;
    }
    if (direct !== null) return this.callDirect(f, direct, all.slice(0, 2).map((n, i) => this.wordFrom(n, ways[i])));
    if (it instanceof Direct && it.isLeaf) this.leaf(it, K.CallLeaf, Rep.None);
    else g.unit[8 * this.callsNative(this.far(it instanceof Direct ? K.CallDirect : K.CallForeign, Rep.None), this.sew(f) + 1) + 5] = sewn;
    if (it.gives === Passed.Nothing) return this.nothing;
    if (it.gives !== Passed.Otherwise) return it.gives === Passed.Int ? this.add(K.GotInt, Rep.Int) : this.add(K.GotReal, Rep.Real);
    const n = this.mayThrow(this.add(K.GotOtherwise, Rep.Value));
    g.unit[8 * n + 5] = sewn;
    return n;
  }

  /** And it lets nobody have the array */
  private onlyReads(f: NativeFunction, given: i32[]): boolean {
    if (f.does === Does.Join || f.does === Does.At || f.does === Does.SearchesArray) return true;
    if (f !== realm.arraySlice || !realm.arraySpecies.areIntact() || !given.every(n => this.isPrimitive(n))) return false;
    this.rely("constructor" as E.Key, realm.arrayProto);
    return true;
  }

  private joinedModel(list: i32, given: i32[]): i32 {
    const by = given.length === 0 ? "," : g.isConstant(given[0]) ? g.constantIn(given[0]) : null;
    const kinds = this.models.get(list) ?? Seen.Object;
    if (typeof by !== "string" || (kinds & ~(Seen.Text | Seen.Number | Seen.Bool | Seen.Nullish)) !== 0) return 0;
    const text = (g.sample[list] as E.JSArray).elems.slice().map(it => (it == null ? "" : E.toStr(it as E.JS))).join(by);
    return text.length > 65536 ? 0 : this.constant(text);
  }

  less(i: i32, least: int): i32 {
    return least === 0 ? i : this.compute(K.SubWrap, Rep.Int, i, this.constant(least));
  }

  wholeOrLeast(x: i32, k: int): i32 {
    const isInt = (this.likely(x, k) & ~Seen.Int) === 0 && (this.kinds(x) & Seen.Int) !== 0 && !this.has(Why.Kind);
    return isInt ? this.int(x, k) : this.compute(K.IntOrLeast, Rep.Int, this.value(x));
  }

  numberOfRow(i: i32, numbers: int[], rep: Rep): i32 {
    const n = this.compute(K.NumberOfRow, rep, i, 0, Heap.Nothing, Why.Kind, this.sew(E.numberingOf(numbers)));
    g.unit[8 * n + 6] = numbers.length - 1;
    return n;
  }

  /** `numbers`: one for each of them, and one for all else */
  numberOfText(given: i32, k: int, texts: E.Texts, numbers: int[], rep: Rep): i32 {
    const isPart = this.isPart(given), isText = this.likely(given, k) === Seen.Text && !this.has(Why.Kind);
    const isHeld = isText && (isPart || this.canBeReplaced(given)) && texts.haveTwin(g.sample[given], isPart);
    const own = texts.standingFor(numbers);
    const n = this.compute(K.Pick, rep, this.asName(given, isHeld), 0, Heap.Nothing, Why.Kind, this.sew(own));
    [g.unit[8 * n + 6], g.unit[8 * n + 7]] = [numbers[texts.all.length], own.factor];
    return n;
  }

  /** Without a search, or 0 */
  placeInModel(model: i32, v: i32, asks: boolean): i32 {
    const all = (g.sample[model] as E.JSArray).elems.slice(), kinds = this.models.get(model) ?? 0, { texts } = this.frame.notes;
    if (all.length > E.MOST_CASES || g.rep[v] === Rep.Bool) return 0;
    const [rep, number] = [asks ? Rep.Bool : Rep.Int, (at: int): int => (asks && at >= 0 ? 1 : at + 1)];
    let n = 0;
    if (kinds === Seen.Text && g.rep[v] === Rep.Value && all.every(it => (it as string).length <= 64 && !(it as string).includes("\n"))) {
      const isKept = texts.get(this.pc)?.all.every((it, k) => it === all.at(k)) === true && texts.get(this.pc)!.all.length === all.length;
      if (!isKept) texts.set(this.pc, new E.Texts(all.map(it => it as string)));
      n = this.numberOfText(this.escaped(v), 0, texts.get(this.pc)!, [...all.map<int>((_, k) => number(k)), 0], rep);
    } else if (kinds === Seen.Int) {
      const whole = all.map<int>(it => it as i32), [least, most] = [Math.min(...whole) | 0, Math.max(...whole) | 0], rows: int[] = [];
      if (most - least > 1000 || least < -0x40000000) return 0;
      for (let key = least; key <= most + 1; key++) rows.push(number(whole.indexOf(key)));
      n = this.numberOfRow(this.less(this.wholeOrLeast(v, 0), least), rows, rep);
    }
    if (n === 0 || asks) return n === 0 ? 0 : this.range(n, 0, 1);
    return this.range(this.compute(K.SubWrap, Rep.Int, this.range(n, 0, all.length), this.constant(1)), -1, all.length - 1);
  }

  /** In a list of constants that is not made, or 0. */
  private searchAmong(list: i32, v: i32, asks: boolean): i32 {
    if (this.models.has(list)) return this.placeInModel(list, v, asks);
    const all = this.isListToBe(list) ? this.itemsOf(list) : null;
    if (all === null || all.length > 8 || all.some(it => !g.isConstant(it) || g.constantIn(it) !== g.constantIn(it))) return 0;
    let ways = 0;
    for (const [k, it] of all.entries()) {
      this.strictly(v, it, 0, 0);
      if (this.test === 0 && this.holds) return this.take(this.give(this.constant(asks || k), ways));
      if (this.test === 0) continue;
      const from = this.branch();
      this.follow(from, 0);
      ways = this.give(this.constant(asks || k), ways);
      this.follow(from, 1);
    }
    return this.take(this.give(this.constant(asks ? false : -1), ways));
  }

  /** 0 if it does not look like that */
  private searchWords(list: i32, v: i32, asks: boolean): i32 {
    const all = g.sample[list];
    if (!(all instanceof E.JSArray) || (all.glossary === null && !isAboutToRetire(all)) || g.op[list] === N.Unborn || !this.mayBe(list, Type.Array)) return 0;
    if ((this.likely(v, 0) & Seen.Text) === 0 || g.rep[v] !== Rep.Value || this.has(Why.Kind) || this.has(Why.Bounds)) return 0;
    const isArray = this.array(this.escaped(list));
    const n = this.range(this.guarded(this.try(K.IndexOfText, Why.Bounds, Rep.Int, 0, list, this.escaped(v)), isArray), -1, 0xffff00);
    g.unit[8 * n + 5] = Number(asks);
    for (const it of [Heap.Lengths, Heap.Elements, this.elementsIn(list)]) this.change(it);
    if (!asks) return n;
    this.asks(K.JGe, n, this.constant(0));
    return this.outcome();
  }

  private partOfArray(array: i32, given: i32[]): i32 {
    const [from, to] = [0, 2147483647].map<i32>((usual, k) => (k < given.length ? this.int(given[k]) : this.constant(usual)));
    const n = this.seen(this.madeAlone(this.add(K.PartOf, Rep.Value, 0, array, from, to)), g.sample[array]);
    this.hasShape(n, realm.arrayShape, n);
    return n;
  }

  private joinedLists(first: i32, given: i32[]): i32 {
    if (given.length < 1 || this.likely(first, 0) !== Seen.Array || !this.mayBe(first, Type.Array) || E.epochs.indexedProtos) return 0;
    if (this.has(Why.Bounds) || !realm.arraySpecies.areIntact() || !realm.arraySpreading.areIntact()) return 0;
    const all: i32[] = [], isKnown = (n: i32): boolean => this.isListToBe(n) && this.itemsOf(n) !== null;
    for (const n of [first, ...given]) all.push(...(isKnown(n) ? this.itemsOf(n)! : [n]));
    if ([first, ...given].every(n => isKnown(n) || this.isPrimitive(n)) && all.length <= MOST_LISTED) {
      for (const key of ["constructor" as E.Key, E.symIsConcatSpreadable]) this.rely(key, realm.arrayProto);
      this.rely(E.symSpecies, realm.arrayConstructor);
      return this.newList(all);
    }
    if (given.length > 2 || given.some(n => (this.likely(n, 0) & (Seen.Doubles | Seen.OtherObject)) !== 0)) return 0;
    const [a, ...more] = [isKnown(first) && this.itemsOf(first)!.length === 0 ? this.constant(E.newArray([])) : first, ...given].map<i32>(n => this.escaped(n));
    const n = this.madeAlone(this.try(given.length > 1 ? K.JoinThreeLists : K.JoinTwoLists, Why.Bounds, Rep.Value, 0, a, more[0], more.at(1) ?? 0));
    this.hasShape(n, realm.arrayShape, n);
    return this.seen(n, [a, ...more].map(it => g.sample[it]).find(it => it instanceof E.JSArray && it.elems.length > 0) ?? NO_ELEMENTS);
  }

  lengthSeen(array: i32): int {
    const seen = g.sample[array];
    return seen instanceof E.JSArray ? seen.length : 0;
  }

  private levelOf(v: i32, level: int): i32 {
    if (level === 0) this.demand(K.IsObject, Why.NoData, this.escaped(v));
    const fixed = level === 0 ? 0 : level === 1 ? E.P.Configurable : E.P.Configurable | E.P.Writable;
    const n = this.range(this.compute(K.IsClosed, Rep.Bool, this.escaped(v), 0, Heap.Shapes, Why.NoData, fixed), 0, 1);
    return level === 0 ? this.range(this.compute(K.Eq, Rep.Bool, n, this.constant(0)), 0, 1) : n;
  }

  private turnRound(array: i32): i32 {
    this.add(K.Reverse, Rep.None, array);
    this.change(Heap.Elements);
    this.change(this.elementsIn(array));
    return array;
  }

  private putFirst(array: i32, v: i32): i32 {
    this.getsMore(array);
    this.try(K.PutFirst, Why.Bounds, Rep.None, array, this.escaped(v));
    this.change(Heap.Lengths);
    this.change(Heap.Elements);
    this.change(this.elementsIn(array));
    return this.lengthOfArray(array);
  }

  private search(array: i32, v: i32, asks: boolean): i32 {
    const [all, like, kind] = [g.sample[array], g.sample[v], this.likely(v, 0)];
    const isShort = all instanceof E.JSArray && all.elems.length <= 8, isAtomic = (it: E.JS | Empty): boolean => typeof it !== "string" || isAtom(it);
    const byWord = isShort && kind !== 0 && ((kind & ~Seen.Object) === 0 || (kind === Seen.Int && like !== 0));
    const byAtom = isShort && kind === Seen.Text && typeof like === "string" && isAtom(like) && (all as E.JSArray).elems.every(isAtomic);
    const op = byWord ? K.IndexOfWord : byAtom ? K.IndexOfAtom : asks ? K.Includes : K.IndexOf;
    const n = this.add(asks && (byWord || byAtom) ? op + 2 : op, asks ? Rep.Bool : Rep.Int, 0, array, this.escaped(v));
    return asks ? this.range(n, 0, 1) : this.range(n, -1, 0xffff00);
  }

  private ofCollection(does: Does, self: i32, given: i32[]): i32 {
    const isOfSet = ((does - Does.MapHas) & 1) !== 0, which = does - Number(isOfSet);
    if (this.has(Why.Kind) || g.rep[self] !== Rep.Value || given.length !== (which === Does.MapSize ? 0 : does === Does.MapPut ? 2 : 1)) return 0;
    const it = this.compute(isOfSet ? K.AsSet : K.AsMap, Rep.Part, this.escaped(self));
    if (which === Does.MapSize) return this.range(this.compute(K.SizeOf, Rep.Int, it, 0, Heap.Entries), 0, 2147483647);
    const own = which === Does.MapPut || which === Does.MapTake ? this.compute(K.AsOwnTable, Rep.Part, it, 0, Heap.Shapes) : 0;
    if (which === Does.MapTake) return this.change(Heap.Entries), this.range(this.add(K.TakeOut, Rep.Bool, 0, own, this.escaped(given[0])), 0, 1);
    const key = this.keyFrom(given[0]), [table, seen] = [g.sample[self], g.sample[key]];
    const at = this.placeOfKey(it, key, which === Does.MapPut && !(table instanceof E.Collection && seen !== EMPTY && table.placeOf(seen) !== 0));
    if (which === Does.LookUp) {
      const like = table instanceof E.Collection && table.entries.length > 0 ? table.entries[0].value : undefined;
      const n = this.compute(K.ValueIn, Rep.Value, it, this.oneLess(at), Heap.Entries);
      return like instanceof JSObject && g.op[n] === K.ValueIn && g.sample[n] === EMPTY ? this.seen(n, like) : n;
    }
    if (which === Does.MapHas) return this.range(this.compute(K.Ne, Rep.Bool, at, this.constant(0)), 0, 1);
    const [boxed, value] = [this.value(key), this.escaped(given.at(1) ?? this.nothing)];
    const put = (): i32 => this.range(this.mayThrow(this.add(this.lowest(at) < 0 ? K.PutIn : K.PutNew, Rep.Int, 0, own, boxed, value)), 1, MOST);
    const set = (): i32 => (isOfSet ? 0 : this.add(K.SetValueIn, Rep.None, own, this.oneLess(at), value), at);
    const now = this.lowest(at) > 0 ? set() : this.highest(at) <= 0 ? put() : this.either(K.JGt, at, this.constant(0), set, put);
    this.change(Heap.Entries);
    this.note(K.PlaceOfKey, it, key, this.epochs[Heap.Entries], now);
    [this.lastTable, this.lastKey] = [it, key];
    if (!isOfSet && !g.isConstant(value) && value === given[1]) this.note(K.ValueIn, it, this.oneLess(now), this.epochs[Heap.Entries], value);
    return self;
  }

  private isHeldAsUsual(map: i32, key: i32): boolean {
    const kind = this.likely(key, 0);
    return !this.has(Why.Kind) && g.rep[map] === Rep.Value && g.rep[key] === Rep.Value && kind !== 0 && (kind & ~Seen.Object) === 0 && this.mayBe(key, Type.Loose);
  }

  weakPlace(map: i32, key: i32): i32 {
    return this.range(this.compute(K.WeakPlace, Rep.Int, map, key, Heap.Entries), 0, MOST);
  }

  private putWeakly(map: i32, given: i32[]): i32 {
    const [key, value] = [this.escaped(given[0]), this.escaped(given[1])];
    this.as(key, Type.Loose, K.AsLoose);
    const at = this.weakPlace(map, key);
    this.mayThrow(this.add(K.WeakPut, Rep.None, map, key, value, at));
    this.change(Heap.Entries);
    if (this.lowest(at) > 0) this.note(K.WeakPlace, map, key, this.epochs[Heap.Entries], at);
    return map;
  }

  private oneLess(n: i32): i32 {
    return this.compute(K.AddWrap, Rep.Int, n, this.constant(-1));
  }

  /** `mayPass`: with -1, if it is not known. */
  private placeOfKey(it: i32, key: i32, mayPass: boolean): i32 {
    const known = this.recall(K.PlaceOfKey, it, key, this.epochs[Heap.Entries]), seen = g.sample[key];
    if (known !== 0) return this.found(known);
    if (mayPass) return this.constant(-1);
    const among = fits(this.typeHere(key), Type.Text) ? g.sample[g.input[4 * it + 1]] : EMPTY, isPart = this.isPart(key);
    const pays = among instanceof E.Collection && (isPart ? among.hasNames() : this.canBeReplaced(key) && among.hasTwinOf(seen));
    const name = this.asName(key, pays);
    if (name !== key) {
      const at = this.placeOfKey(it, name, false);
      this.note(K.PlaceOfKey, it, key, this.epochs[Heap.Entries], at);
      return at;
    }
    const by = (op: K, least: int = 0): i32 => this.range(this.compute(op, Rep.Int, it, key, Heap.Entries), least, MOST);
    const isNew = g.op[key] === K.Concat || g.op[key] === K.Join || g.op[key] === K.AddPlain || (typeof seen === "string" && (hashIfKnown(seen) === 0 || (isPart && !pays)));
    const isReal = this.likely(key, 0) === Seen.Real;
    const [isText, table] = [fits(this.typeHere(key), Type.Text), g.sample[g.input[4 * it + 1]]], slowly = isText ? K.PlaceOfEqual : K.PlaceOfKey;
    const isCopy = table instanceof E.Collection && typeof seen === "string" && table.hasBuckets && table.placeOfText(seen) < 0;
    const op = g.rep[key] === Rep.Int ? K.PlaceOfInt : fits(this.typeHere(key), Type.Loose) ? K.PlaceOfObject : isNew || isCopy || !(isReal || isText) ? slowly : 0;
    if (op !== 0) {
      const found = by(op);
      this.note(K.PlaceOfKey, it, key, this.epochs[Heap.Entries], found);
      return found;
    }
    const quick = by(isReal ? K.PlaceOfFraction : K.PlaceOfText, -1), at = this.either(K.JLt, quick, this.constant(0), () => by(slowly), () => quick);
    this.isBetween(at, 0, MOST);
    this.note(K.PlaceOfKey, it, key, this.epochs[Heap.Entries], at);
    return at;
  }

  private keyFrom(given: i32): i32 {
    const likely = g.rep[given] !== Rep.Value ? 0 : this.has(Why.Overflow) ? this.kinds(given) : this.likely(given, 0);
    if (g.rep[given] === Rep.Int || likely === Seen.Int) return this.int(given, 0, Why.Overflow);
    if (likely === Seen.Text && this.mayBe(given, Type.Text)) this.as(given, Type.Text, K.AsText, Why.Overflow);
    const isLoose = likely !== 0 && (likely & ~(Seen.Plain | Seen.Loose | Seen.Closure)) === 0 && this.mayBe(given, Type.Loose);
    if (isLoose) this.as(this.escaped(given), Type.Loose, K.AsLoose, Why.Overflow);
    return this.escaped(given);
  }

  /** It is about to be matched against that text. */
  private isPlainPattern(re: i32, text: i32): boolean {
    if (text === 0 || this.has(Why.Kind) || this.has(Why.Shape) || !realm.regexpMethods.areIntact() || this.shapeOf(re) !== realm.regexp.shape) return false;
    if ((this.likely(text, 0) & ~Seen.Text) !== 0 || g.rep[text] !== Rep.Value || !this.mayBe(text, Type.Text)) return false;
    this.text(text);
    this.rely("exec" as E.Key, realm.regexp.shape.proto);
    this.escaped(re);
    return true;
  }

  private isHidden(re: i32): boolean {
    const seen = g.sample[re];
    return g.isConstant(re) && seen instanceof E.RegExpObject && seen === seen.pattern.standIn;
  }

  private hasUsualIndex(re: i32): void {
    if (!this.isHidden(re)) this.demand(K.IsPattern, Why.Kind, re, 0, fieldOf("lastIndex" as E.Key));
  }

  /** It is got at by names, from something that lasts. */
  private isKept(n: i32, depth: int): boolean {
    const holder = this.holderOf(n);
    return holder !== 0 ? this.isKept(holder, depth + 1) : g.isConstant(n) || (depth > 1 && n === this.frame.self);
  }

  /** With the pattern, if that is likely to be always the same */
  private matching(re: i32, text: i32, wanted: Wants, isFromStart = false): Matching {
    const seen = g.sample[re], isSteady = g.op[re] === K.NewPattern || this.isKept(re, 0);
    const isUsual = this.isHidden(re) || (isSteady && !this.has(Why.Overflow));
    if (!(seen instanceof E.RegExpObject) || !isUsual) return new Matching(this, text, null, 0, wanted);
    const [follows, last] = [!isFromStart && !this.isHidden(re) && seen.pattern.has(E.Flag.Global | E.Flag.Sticky), seen.slots[0]];
    return new Matching(this, text, seen.pattern, !follows ? -1 : heldAsInt32(last) ? Math.max(last, 0) : 0, wanted);
  }

  private hasPattern(re: i32, pattern: E.Pattern): void {
    if (!this.isHidden(re)) this.demand(K.HasPattern, Why.Overflow, re, this.sew(pattern), Heap.Shapes);
  }

  /** It goes on where nothing is found, if that can be. The other way is noted, with `won`. */
  private seek(re: i32, it: Matching, won: i32): void {
    const [pattern, key] = [it.pattern, "lastIndex" as E.Key];
    if (pattern !== null) this.hasPattern(re, pattern);
    const guard = pattern?.has(E.Flag.Global | E.Flag.Sticky) === true && !this.isHidden(re) ? this.shaped(re, realm.regexp.shape) : -1;
    if (guard < 0) this.hasUsualIndex(re);
    if (pattern === null) this.change(writtenField(key)), it.findBy(re);
    else if (guard < 0) it.find(this.constant(0));
    else {
      const last = this.int(this.getSlot(re, key, 0, guard));
      it.find(this.lowest(last) >= 0 ? last : this.compute(K.Max, Rep.Int, last, this.constant(0)));
      this.setSlot(re, key, 0, it.found[1], guard);
    }
    it.won = this.give(won, 0);
    if (this.take(it.lost) !== 0 && guard >= 0) this.setSlot(re, key, 0, this.constant(0), guard);
  }

  /** Where the code goes on if the result is null, for which it tests at once. Else 0. `having`: the registers that have it by then */
  private whereIfNull(having: int[]): u32 {
    const { code, course } = this.frame, ops = code.ops;
    let next = this.after;
    if (opAt(code, next) === Op.Mov && ops[next + 2] === having[0]) having.push(ops[next + 1]), (next = (next + 3) >>> 0);
    if (opAt(code, next) === Op.Return && next === this.after && ops[next + 1] === having[0] && this.frame.tested !== null) return next;
    for (let pc = this.after; pc <= next; pc++) if (course.terrain.isLabel[pc] !== 0) return 0;
    const op = opAt(code, next);
    if (!having.includes(ops[next + 1])) return 0;
    if (op === Op.JFalse || op === Op.JNullish || op === Op.JEqNull) return wide(ops, next + 2);
    if (op === Op.JTrue || op === Op.JNotNullish || op === Op.JNeNull) return (next + 4) >>> 0;
    if ((op !== Op.JStrictEqK && op !== Op.JStrictNeK) || code.constants[ops[next + 2]] !== null) return 0;
    return op === Op.JStrictEqK ? wide(ops, next + 3) : (next + 5) >>> 0;
  }

  private isReadAtOnce(r: int): boolean {
    const code = this.frame.code, after = this.after;
    const next = opAt(code, after) === Op.LoadI ? (after + sizeAt(code, after)) >>> 0 : after, op = opAt(code, next);
    return (op === Op.GetElem || op === Op.GetProp || op === Op.GetLength || op === Op.PatternIter) && code.ops[next + 2] === r;
  }

  /** Which elements the pattern of names that begins there needs. Null if it takes the rest. */
  neededBy(pc: u32): boolean[] | null {
    const { code, course } = this.frame, [ops, all] = [code.ops, [] as boolean[]];
    for (let [at, left] = [pc, 60]; left > 0; left--) {
      at = (at + sizeAt(code, at)) >>> 0;
      const op = opAt(code, at);
      if (op === Op.IterClose && ops[at + 1] === ops[pc + 1]) return all;
      if ((op !== Op.IterStep && op !== Op.IterRest) || ops[at + 2] !== ops[pc + 1]) continue;
      if (op === Op.IterRest || ops[at + 3] >= 16) return null;
      while (all.length <= ops[at + 3]) all.push(false);
      all[ops[at + 3]] = course.terrain.matters(at + sizeAt(code, at), ops[at + 1]);
    }
    return null;
  }

  groupsIn(match: i32, wanted: boolean[]): i32[] {
    return wanted.length > 16 ? [] : wanted.map<i32>((it, i) => (it ? this.groupIn(match, i) : this.nothing));
  }

  /** `|| []` follows, and nothing gets that but what reads these elements. Else none. */
  private readOrEmpty(r: int): boolean[] {
    const { code, course } = this.frame, ops = code.ops, [test, list] = [this.after, (this.after + 4) >>> 0], op = opAt(code, test);
    if ((op !== Op.JTrue && op !== Op.JNotNullish) || ops[test + 1] !== r || course.terrain.isLabel[test] !== 0) return [];
    const both = (list + sizeAt(code, list)) >>> 0, next = (both + sizeAt(code, both)) >>> 0;
    if (opAt(code, list) !== Op.NewArray || ops[list + 1] !== r || ops[list + 3] !== 0 || wide(ops, test + 2) !== both) return [];
    const isApart = opAt(code, both) === Op.PatternIter && ops[both + 2] === r && !course.terrain.matters(next, r);
    if (E.epochs.indexedProtos || isApart) return E.epochs.indexedProtos ? [] : (this.neededBy(both) ?? []);
    const isRead = opAt(code, next) === Op.GetElem && ops[next + 2] === r && ops[next + 3] === ops[both + 1];
    if (opAt(code, both) !== Op.LoadI || !isRead) return [];
    const isLast = ops[next + 1] === r || !course.terrain.matters(next + sizeAt(code, next), r);
    return isLast && ops[both + 2] < 16 ? [...new Array<boolean>(ops[both + 2]).fill(false), true] : [];
  }

  /** `exec`, or `match` of a pattern that is not global, without the array as long as nobody needs it. Else 0. */
  private matchToBe(isExec: boolean, self: i32, given: i32, into: int): i32 {
    const [f, pc, having] = [this.frame, this.pc, [into]], [holder, text] = isExec ? [self, given] : [given, self];
    if ((this.op !== Op.Call && this.op !== Op.CallMethod) || this.unit(1) !== into || f.notes.timesAt(pc) > 2) return 0;
    if (!isExec && !this.isPatternFor(text, holder, E.Flag.Global)) return 0;
    const re = this.standInOnce(holder);
    if (isExec && !this.isPlainPattern(re, text)) return 0;
    if (isExec && !f.course.terrain.matters(this.after, into)) return this.tested(re, text);
    const [to, wanted, it] = [this.whereIfNull(having), this.readOrEmpty(into), this.matching(re, text, Wants.Groups)];
    const parts = to !== 0 || (!this.has(Why.NoData) && this.isReadAtOnce(into));
    if (!parts && !it.pays) return 0;
    if (!isExec) this.text(text), this.try(K.IsPristine, Why.Kind, Rep.None, this.escaped(re));
    if (!isExec && it.pattern === null) this.try(K.IsForOne, Why.Kind, Rep.None, re);
    const its = it.pattern !== null ? this.constant(it.pattern) : this.try(K.PatternOf, Why.Kind, Rep.Value, 0, re);
    const [values, isUnsettled, found] = [f.values.slice(), this.isUnsettled, (): i32 => this.newMatch(text, its, it.found, it.arePlaced)];
    this.seek(re, it, this.nothing);
    if (wanted.length > 0) {
      const items = new Int32Array(wanted.length);
      items.fill(this.nothing);
      const none = this.block < 0 ? 0 : this.go(items, 0);
      this.take(it.won);
      items.set(this.groupsIn(found(), wanted));
      this.arrive(this.go(items, none), items, -1);
      this.relies = true;
      return this.newList([...items]);
    }
    if (!parts) {
      const none = this.block < 0 ? 0 : this.give(this.constant(null), 0);
      this.take(it.won);
      return this.take(this.give(this.escaped(found()), none));
    }
    for (const r of to === 0 ? [into] : having) this.put(r, this.constant(null));
    if (this.block >= 0 && to === 0) this.leave(Why.NoData, this.exitTo(this.after));
    else if (this.block >= 0) this.settle(to), this.jump(to);
    f.values.set(values);
    this.isUnsettled = isUnsettled;
    this.at(pc);
    this.take(it.won);
    return found();
  }

  private isPatternFor(text: i32, re: i32, but: u8): boolean {
    const seen = g.sample[re];
    return this.seemsText(text) && seen instanceof E.RegExpObject && !seen.pattern.has(but) && !this.has(Why.Kind);
  }

  private searched(text: i32, pattern: i32): i32 {
    if (!this.isPatternFor(text, pattern, 0)) return 0;
    const re = this.standIn(pattern, 0), it = this.matching(re, text, Wants.End, true);
    if (it.pattern === null) return 0;
    this.text(text);
    this.try(K.IsPristine, Why.Kind, Rep.None, this.escaped(re));
    this.hasPattern(re, it.pattern);
    it.find(this.constant(0));
    const won = this.give(it.found[0], 0);
    return this.take(this.take(it.lost) === 0 ? won : this.give(this.constant(-1), won));
  }

  /** The first match, by a text that is known. Else 0. */
  private replacedOnce(text: i32, re: i32, by: i32): i32 {
    const [word, it] = [g.constantIn(by), this.matching(re, text, Wants.Groups)];
    if (!g.isConstant(by) || typeof word !== "string" || !it.pays || it.pattern!.has(E.Flag.Global | E.Flag.Sticky)) return 0;
    const [pieces, groups] = [word.split("$"), it.pattern!.groups];
    const numberIn = (piece: string): int => (piece.startsWith("&") ? 0 : piece.charCodeAt(0) > 48 ? piece.charCodeAt(0) - 48 : 99);
    if (pieces.length > 3 || groups > 9 || pieces.some((piece, i) => i > 0 && (piece === "" || numberIn(piece) >= groups))) return 0;
    this.hasPattern(re, it.pattern!);
    it.find(this.constant(0));
    const [match, zero] = [this.newMatch(text, this.constant(it.pattern), it.found, it.arePlaced), this.constant(0)];
    const all: i32[] = [this.cut(K.Slice, text, zero, it.found[0])];
    for (const [i, piece] of pieces.entries()) {
      if (i > 0) all.push(this.groupIn(match, numberIn(piece), this.constant("")));
      all.push(this.constant(i > 0 ? piece.slice(1) : piece));
    }
    if (it.found[1] !== this.lengthOfText(text)) all.push(this.cut(K.Slice, text, it.found[1], this.constant(2147483647)));
    const won = this.give(this.joinAll(this.fewer(all)), 0);
    return this.givesText(this.take(this.take(it.lost) === 0 ? won : this.give(text, won)));
  }

  /** `new RegExp` of texts, or 0 */
  private patternFrom(given: i32[]): i32 {
    if (given.length < 1 || given.length > 2 || this.has(Why.Kind) || !given.every(n => this.seemsText(n))) return 0;
    const [source, flags] = [given[0], given.at(1) ?? this.constant("")], [text, how] = [g.constantIn(source), g.constantIn(flags)];
    if (g.isConstant(source) && g.isConstant(flags) && typeof text === "string" && typeof how === "string" && text.length < 200) {
      if (E.checkRegExp(text, how) === null) return this.newPattern(E.patternOf(text, how));
    }
    for (const it of given) this.text(it);
    const its = this.mayThrow(this.add(K.PatternFor, Rep.Value, 0, source, flags));
    const n = this.add(K.NewPatternBy, Rep.Value, 0, this.callsNative(its, this.sew(realm.intrinsic("RegExp")) + 1));
    g.can[n] = Seen.OtherObject;
    this.hasShape(n, realm.regexp.shape, n);
    return n;
  }

  private seemsText(n: i32): boolean {
    return (this.likely(n, 0) & ~Seen.Text) === 0 && g.rep[n] === Rep.Value && this.mayBe(n, Type.Text);
  }

  /** For a pattern that nobody else gets to see, unless it would keep its place. */
  private standIn(re: i32, keeping: u8): i32 {
    if (!this.isPatternToBe(re) || this.has(Why.Kind) || this.has(Why.Shape) || E.realms.count > 1 || (g.sample[re] as E.RegExpObject).pattern.has(keeping)) return re;
    const it = this.constant(g.constantIn(re));
    this.hasShape(it, realm.regexp.shape, it);
    return it;
  }

  /** It need not keep its place if it is not used again. See `seek`. */
  private standInOnce(re: i32): i32 {
    return this.standIn(re, this.isPatternToBe(re) && this.isLeftBehind(re) ? 0 : E.Flag.Global | E.Flag.Sticky);
  }

  /** `replace`, or without `by` `match` */
  private byPattern(text: i32, pattern: i32, by: i32): i32 {
    const [seen, isText] = [g.sample[pattern], (n: i32): boolean => this.seemsText(n)];
    if (!isText(text) || (by !== 0 && (this.likely(by, 0) !== Seen.Text || !isText(by))) || !(seen instanceof E.RegExpObject) || this.has(Why.Kind)) return 0;
    const re = this.standIn(pattern, E.Flag.Sticky);
    this.text(text);
    if (by !== 0) this.text(by);
    this.try(K.IsPristine, Why.Kind, Rep.None, this.escaped(re));
    const once = by === 0 ? 0 : this.replacedOnce(text, re, by);
    if (once !== 0) return once;
    this.change(writtenField("lastIndex" as E.Key));
    if (by !== 0) return this.givesText(this.mayThrow(this.add(K.Replace, Rep.Value, 0, re, text, by)));
    const found = this.matched(K.Match, re, text);
    return seen.pattern.has(E.Flag.Global) ? this.seen(found, NO_ELEMENTS) : found;
  }

  private matched(op: K, re: i32, text: i32): i32 {
    this.change(writtenField("lastIndex" as E.Key));
    const n = this.mayThrow(this.add(op, Rep.Value, 0, re, text));
    g.can[n] = Seen.Object | Seen.Null;
    return this.seen(n, new E.MatchArray(3, [], "", null));
  }

  private tested(re: i32, text: i32): i32 {
    const [seen, like] = [g.sample[re], g.sample[text]];
    const isFew = typeof like !== "string" || (like.length <= 64 && (isInParts(like) || unitsOf(like) instanceof Narrow));
    const it = this.matching(re, text, Wants.Whether), pattern = it.pattern, follows = pattern?.has(E.Flag.Global | E.Flag.Sticky) === true;
    const hasOther = seen instanceof E.RegExpObject && ((isFew && seen.pattern.hasTable()) || seen.pattern.sieve !== E.NO_SIEVE);
    const straight = isFew && !this.has(Why.Bounds) && (!follows || this.isHidden(re)) ? (pattern?.outline()?.enough ?? null) : null;
    const fits = straight !== null && fitsInPlace(straight) && !(it.isInPlace && straight.begins === E.Begins.AtStart);
    if (fits) return this.hasPattern(re, pattern!), this.hasUsualIndex(re), testInPlace(this, pattern!, straight!, text);
    if (follows || it.staysInPlace || (it.pays && !hasOther)) {
      this.seek(re, it, this.constant(true));
      return this.take(this.block < 0 ? it.won : this.give(this.constant(false), it.won));
    }
    this.hasUsualIndex(re);
    this.change(writtenField("lastIndex" as E.Key));
    if (seen instanceof E.RegExpObject && isFew && seen.pattern.hasTable()) {
      const told = this.add(K.LookInTable, Rep.Int, 0, re, text);
      this.add(K.NoteItsPattern, Rep.None, told, re);
      return this.range(this.mayThrow(this.add(K.MatchesAsTold, Rep.Bool, 0, re, text, told)), 0, 1);
    }
    const isOfWords = seen instanceof E.RegExpObject && seen.pattern.sieve !== E.NO_SIEVE;
    return this.range(this.mayThrow(this.add(isOfWords ? K.IsListedWord : K.Matches, Rep.Bool, 0, re, text)), 0, 1);
  }

  /** What `next` gives, or 0. */
  private stepped(it: i32): i32 {
    const seen = g.sample[it];
    if (g.rep[it] !== Rep.Value || this.has(Why.Bounds) || E.epochs.indexedProtos || (seen instanceof E.ArrayIterator && seen.gives !== E.Gives.Values)) return 0;
    this.relies = true;
    const by = this.compute(K.AsWalker, Rep.Part, this.escaped(it));
    const i = this.try(K.WalkArray, Why.Bounds, Rep.Int, 0, by);
    const isDone = this.range(this.add(K.UShr, Rep.Bool, 0, i, this.constant(31)), 0, 1);
    const value = this.add(K.ElementIfAny, Rep.Value, 0, by, i);
    const elements = seen instanceof E.ArrayIterator && seen.array instanceof E.JSArray ? seen.array.elems : [];
    return this.resultOf(this.seen(value, elements.at(0) ?? EMPTY), isDone);
  }

  /** Likewise, of what goes over a map or a set */
  private steppedOver(f: NativeFunction, it: i32): i32 {
    const seen = g.sample[it];
    if (f === realm.nextMethods[E.Steps.String]) return this.steppedAlong(it);
    if (!(seen instanceof E.CollectionIterator) || f !== realm.nextMethods[seen.steps]) return 0;
    const isMade = g.op[it] !== N.Unborn, isPair = seen.gives === E.Gives.Entries;
    if (isPair && (!isMade || seen.steps !== E.Steps.Map)) return 0;
    if (g.rep[it] !== Rep.Value || this.has(Why.Kind) || this.has(Why.Bounds)) return 0;
    const by = isMade
      ? this.compute(K.ReaderOf, Rep.Part, this.escaped(it), 0, Heap.Nothing, Why.Kind, seen.gives)
      : this.compute(seen.steps === E.Steps.Map ? K.AsMap : K.AsSet, Rep.Part, g.input[4 * it + 1]);
    if (isMade) g.unit[8 * by + 6] = seen.steps;
    const i = isMade
      ? this.try(K.WalkEntries, Why.Bounds, Rep.Int, 0, by)
      : this.add(K.EntryFrom, Rep.Int, 0, by, this.add(K.FirstEntry, Rep.Int, 0, by));
    const isDone = this.range(this.add(K.UShr, Rep.Bool, 0, i, this.constant(31)), 0, 1);
    this.asks(K.JLt, i, this.constant(0));
    const from = this.branch();
    this.follow(from, 0);
    const ways = this.give(this.nothing, 0);
    this.follow(from, 1);
    const isKey = seen.gives === E.Gives.Keys || seen.steps === E.Steps.Set;
    const found = this.add(isMade ? (isKey ? K.KeyThere : K.ValueThere) : isKey ? K.KeyAt : K.ValueIn, Rep.Value, 0, by, i);
    const value = isPair ? this.escaped(this.newList([this.add(K.KeyThere, Rep.Value, 0, by, i), found])) : found;
    return this.resultOf(this.take(this.give(value, ways)), isDone);
  }

  /** And over a text */
  private steppedAlong(it: i32): i32 {
    if (g.rep[it] !== Rep.Value || this.has(Why.Kind)) return 0;
    const text = this.seen(this.compute(K.TextWalked, Rep.Value, this.escaped(it)), "?");
    if (this.has(Why.Bounds)) {
      const value = this.seen(this.guarded(this.add(K.WalkText, Rep.Value, 0, it), text), "?");
      g.can[value] = Seen.Text | Seen.Undefined;
      return this.resultOf(value, this.range(this.add(K.Same, Rep.Bool, 0, value, this.nothing), 0, 1));
    }
    const i = this.range(this.try(K.UnitsWalked, Why.Kind, Rep.Int, 0, it), 0, E.MAX_STRING_LENGTH);
    const next = this.add(K.AddWrap, Rep.Int, 0, i, this.constant(1)), left = this.add(K.SubWrap, Rep.Int, 0, this.lengthOfText(text), next);
    const isDone = this.range(this.add(K.UShr, Rep.Bool, 0, left, this.constant(31)), 0, 1);
    this.asks(K.JLt, left, this.constant(0));
    const from = this.branch();
    this.follow(from, 0);
    const ways = this.give(this.nothing, 0);
    this.follow(from, 1);
    const unit = this.range(this.compute(K.CharCodeAt, Rep.Int, text, i, Heap.Nothing, Why.Bounds), 0, 0xffff);
    this.try(K.IsBelow, Why.Bounds, Rep.None, unit, this.constant(0xd800));
    this.add(K.MoveInText, Rep.None, it, next);
    return this.resultOf(this.take(this.give(this.compute(K.FromCharCode, Rep.Value, unit), ways)), isDone);
  }

  private isRearranged(): void {
    for (const it of [Heap.Lengths, Heap.Elements, Heap.Slots]) this.change(it);
    this.leaves(realm.arrayShape);
  }

  private isLittleTo(array: i32, does: Does, given: i32[]): boolean {
    if (does < Does.ReadsArray || does > Does.Splice || this.likely(array, 0) !== Seen.Array || !this.mayBe(array, Type.Array) || E.epochs.indexedProtos) return false;
    if (this.has(Why.Kind) || this.has(Why.Shape) || this.has(Why.Bounds) || !realm.arraySpecies.areIntact()) return false;
    const places = does <= Does.At ? given : does === Does.SearchesArray ? given.slice(1) : given.slice(0, does === Does.Splice ? 2 : 0);
    if (!places.every(n => this.isPrimitive(n))) return false;
    this.relies = true;
    this.shaped(array, realm.arrayShape);
    const isArray = this.array(array);
    const isMade = !this.isListToBe(array) && !this.models.has(array);
    if (isMade) this.guarded(this.demand(K.CanGrow, Why.Bounds, array, 0, Heap.Lengths), isArray);
    this.rely("constructor" as E.Key, realm.arrayProto);
    this.rely(E.symSpecies, realm.arrayConstructor);
    return true;
  }

  /** `f` is in no register. `isSame`: it is likely to be the one that has been seen. */
  callFound(f: i32, self: i32, given: i32[], outcome: Outcome, into: int, isSame: boolean): i32 {
    if (g.isConstant(f)) return this.callKnown(f, self, given, outcome, into);
    const [seen, made] = [g.sample[f], this.codeMadeFor(f)];
    if (made !== null && made.isPlain) return this.runs(made, f, self, this.nothing, given, outcome, into);
    this.as(f, Type.Closure, K.AsClosure);
    if (!(seen instanceof Closure) || !seen.code.isPlain || seen.realm !== realm || this.has(Why.Callee)) return this.callBlindly(f, self, given);
    if (isSame || lasts(seen)) return this.callKnown(this.demandThis(f, seen, Why.Callee), self, given, outcome, into);
    this.hasCode(f, seen.code, Why.Kind);
    return this.runs(seen.code, f, self, this.nothing, given, outcome, into);
  }

  byNameOrGetter(o: i32, key: i32): i32 {
    const seen = g.sample[o];
    let like: E.JS = undefined;
    for (let k = 0; seen instanceof E.PlainObject && k < Math.min(seen.ownShape.count, 8); k++) like ??= E.partOfAccessor(seen.slots[k], false);
    if (!(like instanceof Closure)) return this.byName(o, key);
    this.as(this.escaped(o), Type.Plain, K.AsPlain);
    this.text(key);
    const name = this.asName(key), getter = this.seen(this.add(K.GetterByName, Rep.Value, 0, o, name), like);
    this.asks(K.JClosure, getter);
    const [from, values, epochs, pc] = [this.branch(), this.frame.values.slice(), this.epochs.slice(), this.pc];
    this.follow(from, 0);
    this.as(getter, Type.Closure, K.AsClosure);
    const got = lasts(like) ? this.callBlindly(getter, o, []) : this.callFound(getter, o, [], Outcome.Result, this.unit(1), false);
    const ways = this.block < 0 ? 0 : this.give(got, 0);
    this.frame.values.set(values);
    this.epochs.set(epochs);
    this.at(pc);
    this.follow(from, 1);
    return this.take(this.give(this.far(K.GetByName, Rep.Value, 0, o, name), ways));
  }

  /** 0 if it is left to the function. */
  abstract aboutObject(does: Does, self: i32, given: i32[]): i32;
  abstract newArray(items: i32[], born: u16): i32;
  abstract aboutPlain(which: Inner, o: i32): i32;

  private isPrimitive(n: i32): boolean {
    if ((this.kinds(n) & Seen.Object) === 0) return true;
    const likely = this.likely(n, 0);
    if (this.has(Why.Kind) || (likely & Seen.Object) !== 0 || likely === 0) return false;
    if (likely === Seen.Text) this.text(n);
    else this.demand(K.IsPrimitive, Why.Kind, n);
    this.narrow(n, ~Seen.Object);
    return true;
  }

  private tagOf(o: i32): i32 {
    const [key, top] = [E.symToStringTag, realm.objectProto];
    if (this.isShielded) return 0;
    if (this.is(o, top) && !E.isUnsteady(key) && !top.hasOwn(key)) return this.rely(key, top), this.constant("[object Object]");
    if (this.likely(o, 0) === Seen.Plain && !this.has(Why.Kind)) {
      this.demand(K.LacksTag, Why.Kind, this.escaped(o), 0, fieldOf(key));
      return this.constant("[object Object]");
    }
    return this.has(Why.NoData) ? 0 : this.givesText(this.try(K.TagOfAny, Why.NoData, Rep.Value, 0, this.value(this.escaped(o))));
  }

  /** The name that it always is, or 0 */
  keyIn(n: i32): E.Key {
    const v = g.isConstant(n) ? g.constantIn(n) : undefined;
    return typeof v === "string" ? E.keyOfString(v) : v instanceof E.JSSymbol ? v : 0;
  }

  /** 0 if it takes another way. */
  hasAmong(op: K, o: i32, key: E.Key): i32 {
    if (typeof key === "number" || E.isNumericKey(key) || this.isShielded || E.areStillFitted() || this.has(Why.NoData)) return 0;
    if (g.rep[o] !== Rep.Value || (this.likely(o, 0) & ~Seen.Object) !== 0) return 0;
    const n = this.compute(op, Rep.Bool, this.escaped(o), 0, fieldOf(key), Why.NoData, this.sew(key));
    g.unit[8 * n + 6] = E.hashOfName(key) & 0xffff;
    return this.range(n, 0, 1);
  }

  /** What does as well as `Object(v)` for the next instruction, which is the last to see it. Or 0. */
  private forWrapper(v: i32): i32 {
    const [f, next, r] = [this.frame, this.after, this.unit(1)], [op, ops] = [opAt(f.code, next), f.code.ops];
    const jumps = op === Op.JStrictEq || op === Op.JStrictNe, at = next + (jumps ? 1 : 2), beyond = next + sizeAt(f.code, next);
    if (this.op !== Op.Call || g.rep[v] !== Rep.Value || !(jumps || op === Op.StrictEq || op === Op.StrictNe || op === Op.In)) return 0;
    const other = ops[at] === r ? ops[at + 1] : ops[at], isGone = (pc: int): boolean => !f.course.terrain.isLive(pc, r);
    if (other === r || other >= f.code.registers || (ops[at] !== r && ops[at + 1] !== r)) return 0;
    if (jumps ? !isGone(beyond) || !isGone(wide(ops, next + 3)) : ops[next + 1] !== r && !isGone(beyond)) return 0;
    const it = f.values[other];
    if (op !== Op.In) return it !== v ? 0 : this.either(K.JObject, this.escaped(v), 0, () => v, () => this.constant(E.APART));
    if (ops[at + 1] !== r || !g.isConstant(it) || !(g.constantIn(it) instanceof E.JSSymbol)) return 0;
    const n = this.compute(K.StartOf, Rep.Value, this.escaped(v));
    g.can[n] = Seen.Object;
    return n;
  }

  private isTakenForObject(n: i32): boolean {
    if ((this.kinds(n) & ~Seen.Object) === 0) return true;
    const likely = this.likely(n, 0);
    if (this.has(Why.Kind) || (likely & ~Seen.Object) !== 0 || likely === 0 || g.rep[n] !== Rep.Value) return false;
    this.demand(K.IsObject, Why.Kind, n);
    this.narrow(n, Seen.Object);
    return true;
  }

  another(op: int, a: i32, b: i32 = this.nothing, c: i32 = this.nothing): i32 {
    const n = this.far(K.Another, Rep.Value, 0, this.escaped(a), this.escaped(b), this.escaped(c));
    g.unit[8 * n + 5] = op;
    return n;
  }

  private isLending = false;

  /** See `twinOfLent`. -1 if it is left to the function. */
  private callLent(f: i32, it: NativeFunction, self: i32, given: i32[], into: int): i32 {
    if (given.length === 0 || !g.isConstant(f) || it.serial === 0 || this.frame.code.source.isTwin || this.has(Why.Overflow)) return -1;
    const [first, likely] = [given[0], this.likely(self, 0)], seen = g.sample[first], made = this.codeMadeFor(first);
    if (g.rep[self] !== Rep.Value || likely === 0 || (likely & ~Seen.Object) !== 0) return -1;
    if ((made === null && !(seen instanceof Closure)) || !this.mayBe(first, Type.Closure)) return -1;
    const isOfArray = likely !== Seen.Plain && ((likely & (Seen.Array | Seen.Doubles)) !== 0 || g.sample[self] instanceof E.JSArray);
    if (isOfArray && (this.op === Op.CallTwin || this.has(Why.Kind) || this.has(Why.Bounds))) return -1;
    const code = made ?? (g.isConstant(first) ? (seen as Closure).code : null);
    const [notes, place] = [code === null ? this.frame.notes : notesOf(code), code === null ? this.pc + 1 : 0];
    const key = -1 - ((place * 0x10000 + (it.serial & 0xffff)) * 4 + (isOfArray ? 2 : 0) + (given.length === 1 ? 1 : 0));
    const twin = notes.twins.get(key)?.code ?? E.twinOfLent(it, given.length, isOfArray, this.frame.code.source, key);
    if (twin === null) return -1;
    if (twin.pending !== null) E.compile(twin, twin.pending);
    const only = (notesOf(twin).only ??= E.newClosure(twin, realm.globalScope));
    notes.twins.set(key, only);
    if (only.realm !== realm) return -1;
    if (isOfArray) {
      this.isLending = true;
      return this.callTwin(f, self, given, twin, into);
    }
    this.as(first, Type.Closure, K.AsClosure, Why.Overflow);
    if (likely === Seen.Plain && this.mayBe(self, Type.Plain)) this.as(self, Type.Plain, K.AsPlain, Why.Overflow);
    else if (!this.isArgumentsToBe(self)) {
      this.demand(K.IsObject, Why.Overflow, this.escaped(self));
      this.demand(K.IsCount, Why.Overflow, this.compute(K.IsArray, Rep.Bool, self, 0, Heap.Nothing, Why.Overflow), 0);
    }
    return this.runs(twin, this.constant(only), self, this.nothing, given, Outcome.Result, into);
  }

  abstract scriptFor(v: i32, k: int, step: E.Errand): i32;

  /** `Array.from` of what a script goes through, or -1 */
  private listFrom(it: NativeFunction, self: i32, given: i32[], into: int): i32 {
    const step = given.length === 1 ? E.Errand.From : E.Errand.FromMapped, f = given.at(1) ?? 0;
    if (!E.isArrayFrom(it) || !this.is(self, realm.arrayConstructor) || (f !== 0 && this.likely(f, 0) !== Seen.Closure)) return -1;
    const method = this.scriptFor(given[0], 0, step);
    if (method === 0) return -1;
    for (const n of [method, f]) if (n > 0 && !g.isConstant(n)) this.as(n, Type.Closure, K.AsClosure, Why.Shape);
    return this.runTwin(step, self, given, into);
  }

  abstract isForLoops(iterator: i32): boolean;

  /** See `twinOfConsumer`. -1 if it is left to the function. */
  private consume(it: NativeFunction, self: i32, given: i32[], into: int): i32 {
    const first = given[0];
    if (!E.isConsumer(it) || this.has(Why.Overflow) || this.has(Why.Shape) || !this.mayBe(first, Type.Closure)) return -1;
    if ((this.codeMadeFor(first) === null && !(g.sample[first] instanceof Closure)) || !this.isForLoops(self)) return -1;
    const key = -1 - (((this.pc + 1) * 0x10000 + (it.serial & 0xffff)) * 4 + (given.length === 1 ? 1 : 0));
    const all = this.frame.notes.twins;
    if (!all.has(key)) {
      const twin = E.twinOfConsumer(it, given.length, this.frame.code.source, key);
      E.compile(twin, twin.pending!);
      all.set(key, E.newClosure(twin, realm.globalScope));
    }
    const only = all.get(key)!;
    if (only.realm !== realm) return -1;
    this.as(first, Type.Closure, K.AsClosure, Why.Overflow);
    return this.runs(only.code, this.constant(only), this.nothing, this.nothing, [self, ...given.slice(0, 2)], Outcome.Result, into);
  }

  /** A built-in method that there is a script for. */
  callTwin(f: i32, self: i32, given: i32[], twin: Code, into: int): i32 {
    const known = this.isLending ? f : this.guess(f);
    const it = known !== 0 && g.isConstant(known) ? g.constantIn(known) : undefined;
    this.isLending = false;
    const collected = it instanceof NativeFunction && it.realm === realm && given.length > 1 ? this.listFrom(it, self, given, into) : -1;
    if (collected >= 0) return collected;
    const consumed = it instanceof NativeFunction && it.realm === realm ? this.consume(it, self, given, into) : -1;
    if (consumed >= 0) return consumed;
    if (!(it instanceof NativeFunction) || it.serial === 0 || !twin.twinOf.includes(it.serial) || it.realm !== realm || this.has(Why.Kind) || this.has(Why.Bounds)) {
      return this.call(known || f, self, given, into);
    }
    const isBorrowed = it.serial === twin.twinOf[0] && (this.likely(self, 0) === Seen.Plain || g.sample[self] instanceof E.ArgumentsObject);
    if (isBorrowed) return this.call(known, self, given, into);
    const [first, second] = [given[0], given.at(1) ?? this.nothing];
    const by = g.isConstant(first) ? g.constantIn(first) : undefined;
    const converts = by instanceof NativeFunction && by.realm === realm && isBrief(by.does);
    const mayBeOfArray = it.serial === twin.twinOf[0] && !twin.needsElement && this.mayBe(self, Type.Array);
    const isToNative = converts || g.sample[this.bound.get(first)?.[0] ?? 0] instanceof NativeFunction;
    const isNoScript = mayBeOfArray && (twin.takesNatives || !isToNative) && (converts || this.isTakenForBound(first));
    if (by !== undefined && !isNoScript && !(by instanceof Closure) && it.serial === twin.twinOf[0]) return this.call(known, self, given, into);
    const isOfArray = mayBeOfArray && (isNoScript || this.mayBe(first, Type.Closure));
    if (CHANGE_LISTS.includes(twin.name) && this.isCopyToBe(self)) this.bear(self);
    if (isOfArray) this.array(self);
    if (isOfArray && !isNoScript) this.as(first, Type.Closure, K.AsClosure);
    if (twin.pending !== null) E.compile(twin, twin.pending);
    const only = (notesOf(twin).only ??= E.newClosure(twin, realm.globalScope)), isFrom = twin.name === "from";
    const seen = g.sample[self], isKeyed = seen instanceof E.Collection && E.canStandIn(twin, it, seen, only, undefined) && this.mayBe(first, Type.Closure);
    if (isKeyed) this.compute(seen instanceof E.JSMap ? K.AsMap : K.AsSet, Rep.Part, this.escaped(self));
    if (isKeyed && !this.isTakenForBound(first)) this.as(first, Type.Closure, K.AsClosure);
    if (!isOfArray && !isKeyed && !(isFrom && this.is(self, realm.arrayConstructor) && E.isOfArrayConstructor(twin, it) && this.isPlainSource(first, second))) {
      const callback = fits(this.typeHere(isFrom ? second : first), Type.Closure) ? this.constant(only) : this.value(isFrom ? second : first);
      const n = this.try(K.StandsIn, Why.Kind, Rep.None, this.value(self), isFrom ? this.value(first) : callback, isFrom ? callback : this.nothing);
      g.unit[8 * n + 5] = this.sew(twin);
      g.unit[8 * n + 6] = this.sew(it);
    }
    const few = isOfArray && twin.name === "sort" && this.isListToBe(self) ? (this.itemsOf(self)?.length ?? 0) : 0;
    const step = few === 2 ? E.Errand.SortTwo : E.Errand.SortThree;
    if (isOfArray && twin.name === "sort" && this.sortFew(self, first)) return self;
    if ((few === 2 || few === 3) && this.mayRunTwin(step)) return this.runTwin(step, self, [first], into);
    const like = g.sample[first], order = isOfArray && twin.name === "sort" ? (this.codeMadeFor(first) ?? (like instanceof Closure ? like.code : null)) : null;
    const areFew = order !== null && !order.ordersMany && order.keySign === 0 && !(seen instanceof E.JSArray && seen.sparse);
    if (areFew && !this.has(Why.NoData) && !E.epochs.indexedProtos && this.mayRunTwin(E.Errand.SortFew)) {
      this.relies = true;
      this.try(K.IsBelow, Why.NoData, Rep.None, this.lengthOfArray(this.escaped(self)), this.constant(E.FEW_TO_SORT));
      const room = this.seen(this.madeAlone(this.add(K.TakeRoom, Rep.Value)), seen);
      return this.runTwin(E.Errand.SortFew, self, [first, room], into);
    }
    return only.realm === realm ? this.runs(twin, this.constant(only), self, this.nothing, given, Outcome.Result, into) : this.callKnown(known, self, given, Outcome.Result, into);
  }

  /** False unless they seem to be numbers that go by their difference */
  private sortFew(list: i32, order: i32): boolean {
    const [seen, items] = [g.sample[list], this.isListToBe(list) ? this.itemsOf(list) : null];
    const by = g.isConstant(order) ? g.constantIn(order) : undefined, code = by instanceof Closure ? by.code : this.codeMadeFor(order);
    const sign = code === null ? 0 : E.signOfDifference(code);
    const seem = (all: (E.JS | Empty)[]): boolean => all.length > 3 && all.length <= E.MOST_RANKED && all.every(it => typeof it === "number");
    if (sign === 0 || this.has(Why.NoData) || !(items !== null ? seem(items.map(n => g.sample[n])) : seen instanceof E.JSArray && seem(seen.elems))) return false;
    this.showIsNoTable(this.escaped(list));
    g.unit[8 * this.try(K.SortFew, Why.NoData, Rep.None, list) + 5] = sign > 0 ? 1 : 0;
    this.hasChangedIn(list, this.elementsIn(list), true);
    return true;
  }

  /** To a script */
  private isTakenForBound(f: i32): boolean {
    if (this.bound.has(f)) return true;
    const like = g.sample[f];
    if (!(like instanceof E.BoundFunction) || !(like.target instanceof Closure) || g.rep[f] !== Rep.Value) return false;
    if (!g.isConstant(f)) this.as(this.compute(K.BoundTo, Rep.Value, this.escaped(f)), Type.Closure, K.AsClosure);
    return true;
  }

  /** What `canStandIn` asks of the arguments of `Array.from`, if it takes no call to see to it. */
  private isPlainSource(o: i32, callback: i32): boolean {
    if (g.rep[o] !== Rep.Value || !this.mayBe(callback, Type.Closure)) return false;
    const shape = fits(this.typeHere(o), Type.Plain) ? this.shapeOf(o) : null;
    if (shape !== null) {
      if (shape.isDict || shape.proto !== realm.objectProto || shape.find(E.symIterator) >= 0 || realm.objectProto.shape.find(E.symIterator) >= 0) return false;
      this.rely(E.symIterator, realm.objectProto);
    } else {
      const seen = g.sample[o];
      if (!(seen instanceof E.JSArray) || seen.sparse || seen.ownShape !== realm.arrayShape || !this.mayBe(o, Type.Array) || !this.iteratesPlainly()) return false;
      const isArray = this.array(this.escaped(o));
      this.guarded(this.demand(K.IsPlainArray, Why.Kind, o, this.sew(realm.arrayShape), Heap.Shapes), isArray);
    }
    if (!this.isTakenForBound(callback)) this.as(callback, Type.Closure, K.AsClosure);
    return true;
  }

  private isNoGenerator(a: i32): boolean {
    const seen = g.sample[a];
    if (g.isConstant(a)) return !(seen instanceof E.GeneratorObject);
    if (g.op[a] === N.Unborn || g.op[a] === K.NewWalker || g.op[a] === K.NewTextWalker || !this.mayBe(a, Type.Generator)) return g.type[a] !== Type.Generator;
    if (this.has(Why.Kind)) return false;
    if (seen instanceof E.Collection) return this.compute(seen instanceof E.JSMap ? K.AsMap : K.AsSet, Rep.Part, a) !== 0;
    return this.likely(a, 3) === Seen.Plain && this.mayBe(a, Type.Plain) && this.as(a, Type.Plain, K.AsPlain) >= 0;
  }

  /** What such scripts have instead of calls. */
  inner(which: Inner, a: i32, b: i32, c: i32): i32 {
    const [isArray, isTyped] = [fits(this.typeHere(a), Type.Array), fits(this.typeHere(a), Type.Typed)];
    if ((isArray || isTyped) && (which === Inner.IsKeyed || which === Inner.IsTyped || which === Inner.IsArray || which === Inner.IsIterator)) {
      return this.constant(which === Inner.IsTyped ? isTyped : which === Inner.IsArray && isArray);
    }
    if (which >= Inner.Promise && which <= Inner.Rejecter) {
      const n = which === Inner.Promise ? this.add(K.NewPromise, Rep.Value) : this.add(which === Inner.Resolver ? K.NewResolve : K.NewReject, Rep.Value, 0, a);
      [g.heap[n], g.can[n]] = [STAYS, Seen.Object];
      return n;
    }
    if (which === Inner.IsGenerator && this.generatesPlainly(a)) return this.constant(true);
    if (which === Inner.IsArray && (this.kinds(a) & Seen.Object) === 0) return this.constant(false);
    if (which === Inner.IsArray && !this.has(Why.Kind)) return this.isArray(a);
    const all = (which === Inner.LengthOf || which === Inner.Create) && !this.has(Why.Bounds) ? this.thawed(a, 3) || a : a;
    const seemsArray = isArray || ((this.likely(a, 3) & ~Seen.Array) === 0 && !this.has(Why.Kind) && g.rep[a] === Rep.Value && this.mayBe(a, Type.Array));
    if (which === Inner.IsGenerator && this.isNoGenerator(a)) return this.constant(false);
    if (which === Inner.IsGenerator && seemsArray && this.likely(a, 3) !== 0) return this.array(a), this.constant(false);
    if (which === Inner.LengthOf && (all !== a || seemsArray) && !this.has(Why.Bounds)) return this.lengthAsked(all);
    const count = which === Inner.LengthOf ? this.lengthOfLike(a) : 0;
    if (count !== 0) return count;
    const seemsTyped = which === Inner.Has && !isTyped && this.likely(a, 3) === Seen.Typed && !this.has(Why.Kind) && this.mayBe(a, Type.Typed);
    if (seemsTyped) this.as(a, Type.Typed, K.AsTyped);
    if (which === Inner.Has && (isTyped || seemsTyped || (seemsArray && !this.has(Why.Bounds) && this.getElement(a, b, 0, 0, true) !== 0))) return this.constant(true);
    const place = which === Inner.Has && seemsArray && !this.has(Why.NoData) && !E.epochs.indexedProtos ? this.index(b, 0) : 0;
    if (place !== 0) {
      const isArray = this.array(a);
      this.relies = true;
      return this.range(this.guarded(this.compute(K.IsThere, Rep.Bool, a, place, this.elementsIn(a), Why.NoData), isArray), 0, 1);
    }
    if (which === Inner.Define && this.likely(a, 3) === Seen.Array && this.define(a, b, c)) return this.nothing;
    if (which === Inner.Create && isArray && !this.has(Why.Shape) && !this.has(Why.Bounds) && g.rep[b] === Rep.Int && realm.arraySpecies.areIntact()) {
      const seen = g.sample[all];
      this.shaped(all, seen instanceof E.JSArray && E.isOfArrays(seen.ownShape) ? seen.ownShape : realm.arrayShape);
      this.rely("constructor" as E.Key, realm.arrayProto);
      this.rely(E.symSpecies, realm.arrayConstructor);
      return this.withObject(Does.Array, this.nothing, this.is(b, 0) ? [] : [b]);
    }
    if (which === Inner.IsTyped && g.isConstant(a)) return this.constant(E.inner(which, g.constantIn(a), undefined, undefined, 0, 0));
    const made = which === Inner.Array && g.numberOf(c) < Born.First ? this.withObject(Does.Array, this.nothing, this.is(a, 0) ? [] : [a]) : 0;
    const known = made || (fits(this.typeHere(a), Type.Plain) ? this.aboutPlain(which, a) : 0);
    if (known !== 0) return known;
    if (which === Inner.IsPlain && isArray) return this.constant(false);
    const asked = which === Inner.IsBare ? K.IsBare : which === Inner.IsPlain ? K.IsPlainObject : which === Inner.IsKeyed ? K.IsKeyed : 0;
    if (asked !== 0) return this.range(this.compute(asked, Rep.Bool, this.escaped(a), 0, Heap.Shapes), 0, 1);
    if (which === Inner.GoesOn) return this.change(Heap.Bytes), this.range(this.add(K.HasEntry, Rep.Bool, 0, a), 0, 1);
    if (which === Inner.LastKey || which === Inner.LastValue) return this.compute(which === Inner.LastKey ? K.LastKey : K.LastValue, Rep.Value, a, 0, Heap.Bytes);
    if (which === Inner.Assigns && g.isConstant(a)) return this.constant(g.constantIn(a) === realm.assign);
    const [first, second] = [which === Inner.Applies ? realm.apply : realm.call, which === Inner.Slices ? realm.arraySlice : null];
    const isWay = (which === Inner.Applies || which === Inner.Slices) && !this.has(Why.Callee) && g.sample[a] === first;
    if (isWay && (second === null || g.sample[b] === second)) {
      this.demandThis(a, first, Why.Callee);
      if (second !== null) this.demandThis(b, second, Why.Callee);
      return this.constant(true);
    }
    if (which === Inner.NoteKeys) return this.add(K.NoteKeys, Rep.None, this.value(a), this.value(b)), this.nothing;
    if (which === Inner.HasKeys && (this.has(Why.Kind) || this.bound.has(a) || g.sample[a] instanceof E.BoundFunction)) return this.constant(false);
    if (which === Inner.TakeKeys || which === Inner.HasKeys) this.as(this.escaped(a), Type.Closure, K.AsClosure);
    if (which === Inner.TakeKeys) return this.add(K.TakeKeys, Rep.None, a, this.int(b)), this.nothing;
    if (which === Inner.HasKeys) return this.array(this.escaped(b)), this.range(this.add(K.HasKeys, Rep.Bool, 0, a, b), 0, 1);
    if (which === Inner.Copy || which === Inner.Entries || which === Inner.IsTyped || which === Inner.IsGenerator || which === Inner.IsIterator) {
      const quiet = this.mayThrow(this.add(K.Another, Rep.Value, 0, this.escaped(a), this.nothing, this.nothing));
      g.unit[8 * quiet + 5] = INNER + which;
      g.can[quiet] = which === Inner.Copy ? Seen.Array : which === Inner.Entries ? ANYTHING : Seen.Bool;
      return quiet;
    }
    const like = which === Inner.ToSort && isArray && !this.has(Why.NoData) && !E.epochs.indexedProtos ? g.sample[a] : undefined;
    if (like instanceof E.JSArray && !like.sparse && like.elems.length < 64) {
      this.relies = true;
      return this.seen(this.madeAlone(this.try(K.ToSort, Why.NoData, Rep.Value, 0, this.escaped(a))), like);
    }
    if (which === Inner.PutSorted && g.op[b] === K.TakeRoom) return this.add(K.GiveRoom, Rep.None, this.escaped(b)), a;
    if (which === Inner.PutSorted && isArray && g.op[b] === K.ToSort && !this.has(Why.Bounds)) {
      this.try(K.PutSorted, Why.Bounds, Rep.None, this.escaped(a), this.escaped(b));
      for (const list of [a, b]) this.hasChangedIn(list, this.elementsIn(list));
      return a;
    }
    const n = this.another(INNER + which, a, b, c);
    if (which === Inner.Has) g.can[n] = Seen.Bool;
    return n;
  }

  private surprise: i32 = 0;

  /** What has been called so far says nothing about it. */
  unforeseen(f: i32): i32 {
    return (this.surprise = f);
  }

  /** The constant that it has to be, the same value if only its code is known, or 0. */
  private guess(f: i32): i32 {
    if (g.isConstant(f)) return f;
    if (this.codeMadeFor(f) !== null) return f;
    if (f === this.surprise) return 0;
    const notes = this.frame.notes;
    const isElement = g.op[f] === K.GetAt || g.op[f] === K.GetAtOrNothing || g.op[f] === K.GetAtOrBeside;
    const isWay = g.sample[f] === realm.call || (g.sample[f] === realm.apply && this.isCallOfMethod);
    if (g.sample[f] !== EMPTY && !isElement && !isWay) notes.noteCallee(this.pc, g.constantIn(f));
    const called = isWay ? undefined : notes.called.get(this.pc);
    const isUntold = called === undefined ? isElement : !called.hasSameCode && !called.isSame;
    const isFirst = called === undefined && isElement && notes.timesAt(this.pc) === 0;
    if ((isFirst || ((isUntold || notes.timesAt(this.pc) > 2) && this.mayBeOtherHere)) && g.rep[f] === Rep.Value) return this.guessHere(f, isElement);
    const seen = called?.first ?? (isElement ? undefined : g.sample[f]);
    if (g.rep[f] !== Rep.Value || !(seen instanceof JSObject) || !E.isCallable(seen) || notes.timesAt(this.pc) > 2) return 0;
    const isMaker = this.op === Op.New && E.hasCopies() && !this.has(Why.Callee) && !this.it.code.notes!.isWary;
    const isAlone = !(seen instanceof Closure) || isMaker || !this.hasOthers(seen);
    if (isAlone && seen instanceof Closure && this.isDoubtful(f, seen.code)) return this.leaveOpen(f, seen);
    if (isAlone && called?.isSame !== false) return this.demandThis(f, seen, Why.Callee);
    return !(seen instanceof Closure) || called?.hasSameCode === false ? 0 : this.byCode(f, seen);
  }

  /** It comes from one of many scopes: what one of them has says little about the others. */
  private isCaptured(f: i32): boolean {
    let n = f;
    for (let steps = 0; steps < 3 && n !== 0 && g.op[n] !== K.GetVar; steps++) n = g.input[4 * n + 1];
    const scope = g.op[n] === K.GetVar ? g.sample[g.input[4 * n + 1]] : undefined;
    return scope instanceof E.Scope && scope.info.made > 1 && !g.isConstant(g.input[4 * n + 1]);
  }

  private get isCallOfMethod(): boolean {
    return this.op === Op.CallApply || this.op === Op.CallMethod;
  }

  /** One such guess in three is wrong, and little is gained by the others. */
  private isDoubtful(f: i32, code: Code): boolean {
    if (this.it.isRich || this.frame.notes.timesAt(this.pc) > 0 || code.ops.length <= SLIGHT) return false;
    return g.op[f] === N.Given || g.op[f] === K.Take || g.op[f] === N.Phi || g.op[f] === K.GetData || g.op[f] === K.CalleeAmong || g.op[f] === K.CalleeOfAny || g.op[f] === K.GetVar;
  }

  private leaveOpen(f: i32, seen: Closure): i32 {
    if (g.op[f] === K.GetVar && E.isMadeAnew(seen)) return this.byCode(f, seen);
    this.isForHere = false;
    this.owes = this.isWorthRoom(seen.code, true);
    this.passesOn = true;
    if (this.owes) this.it.passedOver += 2 * seen.code.ops.length;
    return 0;
  }

  private hasOthers(f: Closure): boolean {
    return f.code.notes?.isShared === true || (this.it.code.notes!.isWary && E.isMadeAnew(f));
  }

  /** By what this caller has brought along. */
  private guessHere(f: i32, isElement: boolean): i32 {
    const [seen, all] = [g.sample[f], isElement ? g.sample[g.input[4 * f + 1]] : undefined];
    if (seen instanceof NativeFunction && !isElement) return this.demandThis(f, seen, Why.Callee);
    if (!(seen instanceof Closure)) return 0;
    if (!isElement) return this.hasOthers(seen) || seen.scope.info.made > 1 ? this.byCode(f, seen) : this.demandThis(f, seen, Why.Callee);
    if (!(all instanceof E.JSArray) || all.elems.length === 0 || all.elems.length > 16) return 0;
    if (all.elems.every(it => it === seen)) return this.demandThis(f, seen, Why.Callee);
    return all.elems.every(it => it instanceof Closure && it.code === seen.code) ? this.byCode(f, seen) : 0;
  }

  private byCode(f: i32, seen: Closure): i32 {
    if (seen.realm !== realm || !this.mayBe(f, Type.Closure)) return 0;
    this.hasCode(f, seen.code, Why.Callee);
    g.sample[f] = seen;
    return f;
  }

  private codeOf(f: i32): Code {
    return this.codeMadeFor(f) ?? (g.sample[f] as Closure).code;
  }

  /** One like it, if it is taken for a bound function */
  private boundLike(f: i32, count: int): E.BoundFunction | null {
    const isKnown = g.isConstant(f), notes = this.frame.notes, isElement = g.op[f] === K.GetAt || g.op[f] === K.GetAtOrNothing || g.op[f] === K.GetAtOrBeside;
    const all = isElement && !notes.called.has(this.pc) ? g.sample[g.input[4 * f + 1]] : undefined;
    if (all instanceof E.JSArray && all.elems.length <= 16 && all.elems.every(e => e instanceof E.BoundFunction)) for (const e of all.elems) notes.noteCallee(this.pc, E.orUndefined(e));
    const called = isKnown ? undefined : notes.called.get(this.pc), it = called?.first ?? (isElement ? undefined : g.sample[f]);
    if (!(it instanceof E.BoundFunction) || it.target instanceof E.BoundFunction || it.bound.length + count > 8) return null;
    if (isKnown) return it;
    if (g.rep[f] !== Rep.Value || f === this.surprise || called?.isBoundAlike === false || notes.timesAt(this.pc) > 2 || !(it.target instanceof Closure)) return null;
    if (g.sample[f] !== EMPTY && !isElement) notes.noteCallee(this.pc, g.constantIn(f));
    return notes.called.get(this.pc)?.isBoundAlike === false ? null : it;
  }

  private callBound(f: i32, like: E.BoundFunction, given: i32[], into: int): i32 {
    const isKnown = g.isConstant(f), all: i32[] = [];
    const isAlike = !isKnown && this.frame.notes.called.get(this.pc)?.hasSameTarget === false;
    const target = isAlike ? this.byCode(this.compute(K.BoundTo, Rep.Value, f, 0, Heap.Nothing, Why.Callee), like.target as Closure) : 0;
    if (!isKnown && target === 0) this.demand(K.IsBoundTo, Why.Callee, f, this.sew(like.target));
    if (!isKnown) this.demand(K.BindsSoMany, Why.Callee, f, like.bound.length);
    for (let i = 0; i <= like.bound.length; i++) {
      all.push(isKnown ? this.constant(i === 0 ? like.self : like.bound[i - 1]) : this.compute(K.BoundAt, Rep.Value, f, 0, Heap.Nothing, Why.Callee, i));
    }
    return this.callKnown(target || this.constant(like.target), all[0], [...all.slice(1), ...given], Outcome.Result, into);
  }

  /** 0 if it does not return. */
  call(f: i32, self: i32, given: i32[], into: int, isUnheard: boolean = false): i32 {
    if (this.bound.has(f)) {
      const [target, receiver, ...first] = this.bound.get(f)!, all = [...first, ...given];
      return this.has(Why.Kind) && !g.isConstant(target) ? this.callBlindly(target, receiver, all) : this.callFound(target, receiver, all, Outcome.Result, into, false);
    }
    const bound = this.boundLike(f, given.length);
    if (bound !== null) return this.callBound(f, bound, given, into);
    const known = this.guess(f);
    const same = known !== 0 && known !== f && g.isConstant(known) ? this.boundLike(known, given.length) : null;
    if (same !== null) return this.callBound(known, same, given, into);
    if (known !== 0 && g.isConstant(known)) return this.callKnown(known, self, given, Outcome.Result, into);
    if (known !== 0 && this.codeOf(known).isPlain) return this.runs(this.codeOf(known), known, self, this.nothing, given, Outcome.Result, into);
    if (!this.mayBe(f, Type.Closure) || (this.met === 1 && !isUnheard && !this.has(Why.Kind))) return this.callAny(f, self, given);
    const isUsual = !this.has(Why.Kind) && (this.likely(f, 2) & ~Seen.Closure) === 0 && ((this.met === 0 && !this.isWary) || this.met === 254);
    const blindly = (): i32 => this.callBlindly(f, self, given);
    const few = this.has(Why.Kind) ? [] : this.fewLike(f);
    const inPlace = (it: Closure, n: i32): i32 => this.runs(it.code, n, self, this.nothing, given, Outcome.Result, into);
    if (few.length > 1 && this.it.isRich) return this.callOneOf(few, f, [self, ...given], inPlace, blindly, into);
    if (few.length > 1) [this.owes, this.passesOn, this.it.passedOver] = [true, false, this.it.passedOver + few.length * TINY];
    const directly = (): i32 => (few.length > 1 ? blindly() : this.callAsHeard(f, self, given, into, blindly));
    if (isUsual || fits(this.typeHere(f), Type.Closure)) return directly();
    for (const n of [f, self, ...given]) this.escaped(n);
    this.asks(K.JClosure, f);
    const [from, epochs] = [this.branch(), this.epochs.slice()];
    this.follow(from, 0);
    const result = directly(), ways = this.block < 0 ? 0 : this.give(result, 0);
    this.epochs.set(epochs);
    this.follow(from, 1);
    return this.take(this.give(this.callAny(f, self, given), ways));
  }

  private callBlindly(f: i32, self: i32, given: i32[]): i32 {
    this.as(f, Type.Closure, K.AsClosure);
    if (this.isHardToGuess(f)) this.add(K.Spell, Rep.None, f);
    return this.throughGate(K.CallClosure, f, self, given, given.length, 0);
  }

  /** It goes by the class of an object, or it is one of several that look alike. */
  private isHardToGuess(f: i32): boolean {
    if (g.op[f] === K.CalleeAmong || g.op[f] === K.CalleeOfAny || g.op[f] === K.GetData || g.op[f] === K.GetField) return true;
    const lengths = this.frame.notes.called.get(this.pc)?.closures().map(it => it.code.ops.length) ?? [];
    return lengths.length > 2 && 2 * new Set<int>(lengths).size <= lengths.length;
  }

  private callAsHeard(f: i32, self: i32, given: i32[], into: int, blindly: () => i32): i32 {
    if (E.realms.count > 1 || g.rep[f] !== Rep.Value) return blindly();
    const [notes, key, isCaptured] = [this.it.code.notes!, (this.frame.trail + 4 * this.pc) | 0, this.isCaptured(f)];
    if (isCaptured && notes.attempts > 1) return blindly();
    const own = notes.ears.get(key) ?? null, usual = this.frame.notes.ears.get((4 * this.pc) | 0) ?? null;
    const [seen, elsewhere] = [g.sample[f], usual?.hasEnough === true ? usual : (usual?.before ?? null)];
    const holdsHere = !(seen instanceof Closure) || elsewhere?.leading().some(it => it.closure.code === seen.code) === true;
    const known = own?.hasEnough === true ? own : (own?.before ?? (holdsHere ? elsewhere : null));
    const some: Heard[] = [];
    const owed = this.owes;
    let [share, owes] = [0 as number, owed];
    for (let ear = known; ear !== null; ear = ear.before) {
      const fit = ear.leading().filter(it => this.takesAsHeard(it, f) || ((owes ||= this.owes), this.isCalledAsHeard(it)));
      if (ear === known) share = shareOf(fit);
      for (const [i, it] of fit.entries()) some.splice(i, 0, it);
    }
    const [isMost, isOwn] = [share >= NEARLY_ALL, known === own && own !== null];
    const isBehind = own !== null && own.before !== null, mayListen = !this.it.isResumed && notes.hearings < MOST_HEARINGS;
    const goesByIt = some.length > 0 && some.length <= 2 * MOST_CALLEES && (isMost || isBehind || (isOwn && own!.isDone));
    const listening = (ear: Ear): i32 => {
      const n = blindly();
      notes.ears.set(key, ear);
      ear.noteInPlace(goesByIt ? some : []);
      [g.op[n], g.unit[8 * n + 4]] = [K.CallHeard, this.sew(new Post(ear, this.it, this.loop >= 0))];
      this.it.hasEars = true;
      return n;
    };
    this.owes = owes && !goesByIt;
    if (!goesByIt) return mayListen && own?.isDone !== true ? listening(own ?? new Ear(null)) : blindly();
    const otherwise = (): i32 => (mayListen && (isMost || !isOwn) ? listening(isBehind && !isOwn ? own! : new Ear(known)) : blindly());
    const isSure = isOwn && !isBehind && own!.isSure && !this.isWary && !isCaptured;
    const run = (it: Closure, n: i32): i32 => this.runs(it.code, n, self, this.nothing, given, Outcome.Result, into, some.some(other => other.closure === it && other.isSmall));
    const n = this.callOneOf(some.map(it => it.closure), f, [self, ...given], run, otherwise, into, some, isSure ? share : Math.min(isBehind ? 1 : share, 0.9));
    this.owes ||= owed && this.isUnsettled;
    return n;
  }

  private takesAsHeard(it: Heard, f: i32): boolean {
    this.owes = false;
    return it.isSmall && it.closure.realm === realm && this.fitsHere(it.closure.code, it.varies ? f : this.constant(it.closure));
  }

  private isCalledAsHeard({ closure, share, varies }: Heard): boolean {
    return share >= 1 / 2 && !varies && closure.realm === realm && closure.code.isPlain && closure.code.pending === null;
  }

  /** What it has been, or what is in the list from which it comes, if that is little. */
  private fewLike(f: i32): Closure[] {
    if (this.loop < 0 || E.realms.count > 1 || g.rep[f] !== Rep.Value) return [];
    const all = this.frame.notes.called.get(this.pc)?.closures() ?? [];
    const around = this.neighboursOf(f);
    for (const it of around) {
      if (!(it instanceof Closure)) return [];
      if (!all.some(other => other.code === it.code)) all.push(it);
    }
    const isSlight = (it: Code): boolean => it.isPlain && it.pending === null && it.ops.length <= TINY && notesOf(it).terrain.callsNothing;
    return all.length <= MOST_CALLEES * (around.length > 0 ? 2 : 1) && all.every(it => isSlight(it.code) && it.realm === realm) ? all : [];
  }

  private neighboursOf(f: i32): (E.JS | Empty)[] {
    const [from, all] = [g.sample[g.input[4 * f + 1]], [] as (E.JS | Empty)[]];
    const isElement = g.op[f] === K.GetAt || g.op[f] === K.GetAtOrNothing || g.op[f] === K.GetAtOrBeside;
    if (isElement && from instanceof E.JSArray && from.elems.length <= 16) all.push(...from.elems);
    if ((g.op[f] !== K.GetNamed && g.op[f] !== K.GetAmongFew) || !(from instanceof E.PlainObject) || from.ownShape.count > 16) return all;
    for (let i = 0; i < from.ownShape.count; i++) all.push(from.slots[i]);
    return all;
  }

  /** `given`: `this` comes first. `into`: where the instruction puts the result as it is, or -1. */
  private callOneOf(few: Closure[], f: i32, given: i32[], run: (it: Closure, f: i32) => i32, otherwise: () => i32, into: int = -1, heard: Heard[] = [], share: number = 1): i32 {
    for (const n of [f, ...given]) if (g.rep[n] === Rep.Value) this.escaped(n);
    const [values, epochs, pc, was, seen] = [this.frame.values.slice(), this.epochs.slice(), this.pc, this.isUnsettled, g.sample[f]];
    const around = heard.length === 0 ? this.neighboursOf(f) : [], areMost = share >= 3 / 4;
    const areAll = (around.length > 0 || (heard.length > 0 && share > 0.99)) && !this.has(Why.NoData);
    const got = given.slice(0, 2), samples = got.map<E.JS | Empty>(n => g.sample[n]);
    const isPlain = !was && (this.op === Op.Call || this.op === Op.CallMethod || this.op === Op.CallTwin) && this.unit(1) === into;
    let ways = 0, isUnsettled = was, areInts = areMost && !this.frame.notes.has(this.after, Why.Callee);
    this.splits++;
    for (const [k, it] of few.entries()) {
      const isAlone = !this.hasOthers(it) && !around.some(other => other !== it && (other as Closure).code === it.code) && heard.at(k)?.varies !== true;
      for (const [i, n] of got.entries()) if (!g.isConstant(n) && g.rep[n] === Rep.Value) g.sample[n] = heard.at(k)?.given(i) ?? samples[i];
      if (!isAlone) this.as(f, Type.Closure, K.AsClosure);
      this.asks(isAlone ? K.JThis : K.JCode, f, 0, this.sew(isAlone ? it : it.code));
      const from = this.branch();
      this.follow(from, 0);
      g.sample[f] = it;
      const result = run(it, isAlone ? this.constant(it) : f);
      if (result !== 0 && this.block >= 0) ways = this.give(result, ways);
      areInts &&= g.rep[result] === Rep.Int;
      this.frame.values.set(values);
      this.epochs.set(epochs);
      isUnsettled ||= this.isUnsettled;
      this.isUnsettled = was;
      this.at(pc);
      this.follow(from, 1);
    }
    g.sample[f] = seen;
    for (const [i, n] of got.entries()) g.sample[n] = samples[i];
    g.isAside[this.block] = areMost;
    if (areAll) this.leave(Why.NoData);
    else ways = this.give(isPlain ? this.settled(otherwise(), areInts) : otherwise(), ways);
    this.frame.values.set(values);
    this.isUnsettled ||= isUnsettled;
    this.splits--;
    return this.take(ways);
  }

  private settled(result: i32, isInt: boolean): i32 {
    this.set(1, result);
    this.settle();
    if (!isInt) return result;
    const n = this.add(K.AsInt, Rep.Int, 0, result);
    [g.exit[n], g.why[n]] = [this.exitTo(this.after), Why.Callee];
    return n;
  }

  effect(op: Op, a: i32, b: i32 = this.nothing, c: i32 = this.nothing, number: int = 0): void {
    const n = this.far(K.Effect, Rep.None, this.escaped(a), this.escaped(b), this.escaped(c));
    g.unit[8 * n + 4] = number;
    g.unit[8 * n + 5] = op;
  }

  /** What `new` comes to. */
  /** `f`: null for one that is not derived */
  private resultOfNew(f: Closure | null, result: i32, made: i32): i32 {
    if (result === 0) return 0;
    const kinds = this.kinds(result);
    if ((kinds & ~Seen.Object) === 0) return result;
    if (f?.code.isDerived !== true && (kinds & Seen.Object) === 0) return made;
    if (f !== null && f.code.isDerived) {
      this.asks(K.JObject, result);
      const from = this.branch();
      this.follow(from, 1);
      this.effect(Op.DerivedResult, result, this.constant(f));
      this.add(K.Never, Rep.None);
      g.isAside[this.block] = true;
      this.follow(from, 0);
      this.narrow(result, Seen.Object);
      return result;
    }
    this.asks(K.JObject, result);
    const from = this.branch();
    this.follow(from, 0);
    g.isAside[this.block] = true;
    const ways = this.give(result, 0);
    this.follow(from, 1);
    return this.take(this.give(made, ways));
  }

  construct(f: i32, given: i32[], born: u16, into: int): i32 {
    const isMaker = E.isMaker(this.frame.code);
    const known = isMaker ? this.demandThis(f, g.constantIn(f) as E.JS, Why.Callee) : this.guess(f);
    const it = known !== 0 && g.isConstant(known) ? g.sample[known] : undefined;
    if (it instanceof NativeFunction && it.does === Does.Array && it.realm === realm && born < (E.trials.areOn ? Born.First : Born.Doubles)) {
      const done = this.doInPlace(Does.Array, this.nothing, given);
      if (done !== 0) return done;
    }
    const isPacked = it === realm.arrayConstructor && born === Born.Doubles && given.length === 1 && this.likely(given[0], 0) === Seen.Int && !this.has(Why.Kind) && !this.has(Why.Bounds);
    if (isPacked) {
      const n = this.try(K.NewPacked, Why.Bounds, Rep.Value, 0, this.int(given[0]));
      g.can[n] = Seen.Array | Seen.OtherObject | Seen.Doubles;
      return n;
    }
    const promises = it === realm.promiseConstructor && given.length === 1 && this.likely(given[0], 0) === Seen.Closure && !this.has(Why.Kind);
    if (promises && this.mayRunTwin(E.Errand.Promise)) return this.newPromise(given[0], into);
    if (this.makesEmptyTable(it, given)) return this.newTable(it, (it as NativeFunction).made);
    if (it === realm.intrinsic("Date") && given.length === 1) {
      const time = this.timeOfDate(given[0]), shape = E.rootShape(realm.intrinsic("Date.prototype"));
      const made = this.willBeNumber(time) ? this.add(K.NewDate, Rep.Value, 0, this.real(time, 0)) : 0;
      if (made !== 0) {
        [g.unit[8 * made + 5], g.can[made]] = [this.sew(shape), Seen.Loose];
        this.hasShape(made, shape, made);
        return this.seen(made, new DateObject(shape, 0));
      }
    }
    if (it === realm.objectConstructor && given.length === 0) return this.newObject(realm.objectShape, 4, 0);
    const pattern = it === realm.intrinsic("RegExp") ? this.patternFrom(given) : 0;
    if (pattern !== 0) return pattern;
    const typed = it instanceof NativeFunction && given.length === 1 ? this.newTyped(realm.typedConstructors.indexOf(it), given[0]) : 0;
    if (typed !== 0) return typed;
    const isTyped = it instanceof NativeFunction && realm.typedConstructors.includes(it);
    const fills = isTyped && g.type[given.at(0) ?? 0] === Type.Array && this.iteratesPlainly();
    if (fills && this.modelOf(given[0]) !== given[0]) return this.construct(known, [this.modelOf(given[0])], born, into);
    if (it instanceof Closure && it.realm === realm && born < Born.Fits && it.code.isDerived && !it.hasPlainBase()) return this.leftToBase(it, known, known, given, into);
    const isUsual = it instanceof Closure && it.realm === realm && (born < Born.Fits || !it.code.isNative || this.fitsHere(it.code, known)) && (it.code.isBase || (it.code.isDerived && it.hasPlainBase() && this.keepsBase(it)));
    const shape = isUsual ? this.instanceShape(it as Closure) : null;
    const few = it === undefined && born < Born.Fits ? this.fewMakers(f) : [];
    if (few.length > 0 && this.it.isRich) return this.callOneOf(few, f, given, (one, n) => this.construct(n, given, born, into), () => this.construct(this.unforeseen(f), given, born, into));
    if (few.length > 0) [this.owes, this.passesOn, this.it.passedOver] = [true, false, this.it.passedOver + few.length * TINY];
    if (shape === null) {
      if (isMaker) throw new Unfit("there is nothing to foresee");
      if (it === undefined && born < Born.Fits && E.realms.count === 1 && !this.has(Why.Kind) && (this.likely(f, 2) & ~Seen.Closure) === 0 && this.mayBe(f, Type.Closure)) return this.newBlindly(f, given, born);
      const n = this.newAny(f, given, born);
      const kind = it instanceof NativeFunction && given.length > 0 ? realm.typedConstructors.indexOf(it) : -1;
      if (kind < 0) return n;
      const [all, like] = [E.newTypedArray(kind as E.Elem, realm.typedShapes[kind], given.length), realm.typedShapes[kind]];
      return this.seen(n, given.length === 1 ? all : E.newView(kind as E.Elem, like, all.block, realm, 0, all.size));
    }
    const fn = it as Closure;
    const object = this.newObject(shape, Math.max(fn.code.room, shape.room), born);
    return this.resultOfNew(fn, this.runs(fn.code, known, object, known, given, Outcome.Made, into), object);
  }

  private newAny(f: i32, given: i32[], born: u16, isBlind = false): i32 {
    const callee = this.escaped(f);
    this.lay(given, 0, NOTED);
    const n = this.callsNative(this.far(K.NewAny, Rep.Value, 0, callee), ON_STACK);
    [g.unit[8 * n + 3], g.unit[8 * n + 4], g.unit[8 * n + 5]] = [born, Number(isBlind), given.length];
    g.can[n] = Seen.Object;
    return n;
  }

  private newBlindly(f: i32, given: i32[], born: u16): i32 {
    for (const n of [f, ...given]) this.escaped(n);
    this.as(f, Type.Closure, K.AsClosure);
    const epochs = this.epochs.slice();
    let [ways, mayHaveMaker] = [0, given.length <= IN_SPOOLS];
    if (mayHaveMaker) {
      const maker = this.add(K.MakerOf, Rep.Value, 0, f);
      g.unit[8 * maker + 5] = 1 << given.length;
      this.asks(K.JClosure, maker);
      const has = this.branch();
      this.follow(has, 0);
      this.as(maker, Type.Closure, K.AsClosure);
      this.add(K.Spell, Rep.None, maker);
      ways = this.give(this.throughGate(K.CallClosure, maker, f, given, given.length, 0), 0);
      this.epochs.set(epochs);
      this.follow(has, 1);
    }
    this.add(K.Spell, Rep.None, f);
    const made = this.add(K.BornFor, Rep.Value, 0, f);
    g.unit[8 * made + 5] = born;
    this.asks(K.JUndefined, made);
    const from = this.branch();
    this.follow(from, 0);
    g.isAside[this.block] = true;
    ways = this.give(this.newAny(f, given, born, mayHaveMaker), ways);
    this.epochs.set(epochs);
    this.follow(from, 1);
    const n = this.take(this.give(this.resultOfNew(null, this.throughGate(K.CallMaker, f, made, given, given.length, Handed.ForCallee), made), ways));
    this.narrow(n, Seen.Object);
    return n;
  }

  /** What `new` has been used with there, if each is the only one of its code */
  private fewMakers(f: i32): Closure[] {
    if (f === this.surprise || this.has(Why.Kind) || E.realms.count > 1 || g.rep[f] !== Rep.Value || !this.mayBe(f, Type.Closure)) return [];
    const all = this.frame.notes.called.get(this.pc)?.closures() ?? [], around = this.neighboursOf(f);
    for (const it of around) {
      if (!(it instanceof Closure)) return [];
      if (!all.includes(it)) all.push(it);
    }
    const isUsual = (it: Closure): boolean => it.code.isConstructor && it.code.pending === null && it.realm === realm && !this.hasOthers(it) && all.every(other => other === it || other.code !== it.code);
    return all.length <= MOST_CALLEES * (around.length > 0 ? 2 : 1) && all.every(isUsual) ? all : [];
  }

  private typedOf(kind: int, items: i32[]): i32 {
    const n = this.typedToBe(kind, this.constant(items.length));
    return n !== 0 && items.every((it, k) => this.putNumber(n, k, it, 0)) ? n : 0;
  }

  /** A short one, or 0 */
  private newTyped(kind: int, length: i32): i32 {
    const items = kind >= 0 && this.isListToBe(length) && !this.has(Why.Kind) ? this.itemsOf(length) : null;
    if (items !== null) return items.every(it => this.comesAsNumber(it, 0)) && this.iteratesPlainly() ? this.typedOf(kind, items) : 0;
    if (kind < 0 || g.rep[length] !== Rep.Int || g.low[length] < 0 || g.high[length] > 1023) return 0;
    const waits = this.typedToBe(kind, length);
    if (waits !== 0) return waits;
    const n = this.add(K.NewTyped, Rep.Value, 0, length);
    g.unit[8 * n + 5] = kind;
    g.can[n] = Seen.Typed;
    return this.seen(n, E.newTypedArray(kind as E.Elem, realm.typedShapes[kind], 1));
  }

  private isMadeInPlace(f: i32, target: i32): boolean {
    const [it, like] = [g.sample[f], g.sample[target]];
    if (!g.isConstant(f) || !g.isConstant(target) || !(it instanceof Closure) || !(like instanceof Closure) || it.realm !== realm || like.realm !== realm) return false;
    return E.isWrittenInPlace(this.frame.code, this.pc) && it.code.isBase && like.code.isConstructor && like.code.born < Born.Fits && this.instanceShape(like) !== null;
  }

  private madeFor(f: i32, target: i32, given: i32[], into: int): i32 {
    const [it, like] = [g.sample[f] as Closure, g.sample[target] as Closure];
    const shape = like.instanceShape();
    (this.frame.notes.makesAt ??= new Set<u32>()).add(this.pc);
    const object = this.newObject(shape, Math.max(like.code.room, it.code.room, shape.room), like.code.born);
    return this.resultOfNew(it, this.runs(it.code, f, object, target, given, Outcome.Made, into), object);
  }

  /** Where there is no object yet. 0 if nothing is known. */
  private madeByBase(parent: i32, target: i32, given: i32[], into: int): i32 {
    const it = g.sample[parent], sole = this.it.sole;
    if (it instanceof Closure && it.realm === realm && it.code.isDerived && !it.hasPlainBase()) return this.leftToBase(it, parent, target, given, into) || -1;
    const [isTable, isList, isBare] = [this.makesEmptyTable(it, given), it === realm.arrayConstructor && given.length < 2, it === realm.intrinsic("Iterator")];
    if (!(isTable || isList || isBare) || this.has(Why.Kind) || this.has(Why.Bounds) || this.has(Why.Callee)) return 0;
    const length = given.at(0) ?? this.constant(0);
    if (isList && g.rep[length] !== Rep.Int && this.likely(length, 0) !== Seen.Int) return 0;
    const seen = g.sample[g.op[target] === K.Target && sole !== null ? this.demandThis(target, sole, Why.Callee) : this.resolved(target)];
    const shape = g.isConstant(this.resolved(target)) && seen instanceof Closure && seen.realm === realm ? this.instanceShape(seen) : null;
    if (shape === null) return 0;
    if (isTable) return this.newTable(it, shape);
    if (isBare) return this.newObject(shape, Math.max((seen as Closure).code.room, shape.room), 0);
    E.arraysInheritFrom(shape.proto);
    if (!g.isConstant(length) || g.low[length] > 4) this.try(K.IsBelow, Why.Bounds, Rep.None, this.int(length), this.constant(0x10000001));
    return this.newHoles(length, shape.special());
  }

  private makesEmptyTable(it: E.JS | Empty, given: i32[]): boolean {
    return it instanceof NativeFunction && given.every(n => n === this.nothing) && (it.made === realm.mapShape || it.made === realm.setShape);
  }

  private newTable(by: E.JS | Empty, shape: E.Shape): i32 {
    const isMap = (by as NativeFunction).made === realm.mapShape, made = this.add(isMap ? K.NewMap : K.NewSet, Rep.Value);
    g.unit[8 * made + 5] = this.sew(shape);
    g.can[made] = Seen.Loose;
    this.hasShape(made, shape, made);
    return this.seen(made, isMap ? new E.JSMap(shape) : new E.JSSet(shape));
  }

  private familyHere(): u16 {
    let [f, pc] = [this.frame, this.pc];
    for (; f.code.source.isTwin && f.caller !== null; f = f.caller) pc = f.calledAt;
    const family = f.code.source.isTwin ? E.familyOfCaller() : E.familyAt(f.code, pc);
    return E.mayGrow(family) ? family : 0;
  }

  private newHoles(length: i32, shape: E.Shape): i32 {
    const count = this.int(length);
    if (this.lowest(count) < 0) this.demand(K.IsPositive, Why.Bounds, count);
    const isFew = g.isConstant(count) && g.low[count] <= 4;
    const n = this.madeAlone(isFew ? this.add(K.FewHoles, Rep.Value) : this.add(K.NewHoles, Rep.Value, 0, count));
    [g.unit[8 * n + 5], g.unit[8 * n + 6]] = [this.sew(shape), isFew ? g.low[count] : 0];
    if (!isFew && shape === realm.arrayShape) g.unit[8 * n + 7] = this.familyHere();
    return this.seen(n, shape === realm.arrayShape ? NO_ELEMENTS : new E.JSArray(shape, []));
  }

  /** The object is made further up. */
  private leftToBase(it: Closure, f: i32, target: i32, given: i32[], into: int): i32 {
    return this.resultOfNew(it, this.runs(it.code, f, this.nothing, target, given, Outcome.Made, into), this.nothing);
  }

  private keepsBase(f: Closure): boolean {
    for (let at: JSObject | null = f; at instanceof Closure && !at.code.isBase; at = at.shape.proto) this.keepsProto(at);
    return true;
  }

  superCall(parent: i32, target: i32, made: i32, given: i32[], into: int): i32 {
    const it = g.isConstant(parent) ? g.sample[parent] : undefined;
    if (made === this.nothing && it instanceof Closure && it.code.isDerived && it.realm === realm) return this.leftToBase(it, parent, target, given, into);
    const isMade = (this.kinds(made) & ~Seen.Object) === 0 || (this.likely(made, 6) & ~Seen.Object) === 0;
    if (it !== undefined && (made === this.nothing || (this.likely(made, 6) === Seen.Undefined && !this.has(Why.Kind)))) {
      this.demandThis(made, undefined, Why.Kind);
      const done = this.madeByBase(parent, target, given, into);
      if (done !== 0) return Math.max(done, 0) | 0;
    }
    if (!isMade || this.has(Why.Kind) || !(it === realm.objectConstructor || (it instanceof Closure && it.code.isConstructor && it.realm === realm))) {
      const values = [parent, made, target].map(n => this.escaped(n));
      this.lay(given, 0, NOTED);
      this.set(6, this.nothing);
      const n = this.callsNative(this.far(K.CallSuper, Rep.Value, 0, values[0], values[1], values[2]), ON_STACK);
      g.unit[8 * n + 5] = given.length;
      g.can[n] = Seen.Object;
      return n;
    }
    if ((this.kinds(made) & ~Seen.Object) !== 0) this.demand(K.IsObject, Why.Kind, made);
    this.narrow(made, Seen.Object);
    const sole = g.op[target] === K.Target && g.op[made] === N.Given && !this.has(Why.Shape) && !E.areStillFitted() ? this.it.sole : null, seen = g.sample[made];
    const usual = sole === null || this.shapesOf(made) !== null ? null : this.instanceShape(sole);
    if (usual !== null && seen instanceof E.PlainObject && seen.ownShape.proto === usual.proto) this.shaped(made, usual);
    this.set(6, this.nothing);
    return it instanceof Closure ? this.resultOfNew(it, this.runs(it.code, parent, made, target, given, Outcome.Made, into), made) : made;
  }

  /** As `Math.hypot` of three has it. That is no number if they are all nought or one is not finite. */
  private diagonal(all: i32[]): i32 {
    const of = (op: K, a: i32, b: i32 = 0): i32 => this.compute(op, Rep.Real, a, b), sides = all.map<i32>(n => of(K.AbsReal, n));
    const most = of(K.Greater, sides[0], of(K.Greater, sides[1], sides[2])), [a, b, c] = sides.map<i32>(n => of(K.DivReal, n, most)).map<i32>(n => of(K.MulReal, n, n));
    const half = (n: i32): i32 => of(K.MulReal, n, this.constant(0.5));
    const it = of(K.MulReal, most, of(K.Sqrt, of(K.AddReal, of(K.AddReal, a, b), c)));
    return this.either(K.JEqReal, it, it, () => it, () => this.ofTwo(Two.Hypot, this.ofTwo(Two.Hypot, half(all[0]), half(all[1])), all[2]));
  }

  /** 0 if it is left to the function. */
  private doInPlace(does: Does, self: i32, given: i32[]): i32 {
    const isAsked = does >= Does.ProtoOf && does <= Does.ProtoOfThis && this.mayBeOtherHere;
    if (this.frame.notes.timesAt(this.pc) > 2 && !isAsked) return 0;
    if (does >= Does.CharCodeAt) return this.withObject(does, self, given);
    if (does === Does.Random) return this.add(K.Random, Rep.Real);
    const all = given.map(n => this.coerced(n));
    if (all.length === 0 || all.includes(0)) return 0;
    const [x, y] = [all[0], all.at(1) ?? 0];
    const isInt = (n: i32): boolean => g.rep[n] === Rep.Int;
    const real = (op: K): i32 => this.compute(op, Rep.Real, this.real(x));
    switch (does) {
      case Does.Abs:
        return isInt(x) && !this.has(Why.Overflow) ? this.range(this.compute(K.Abs, Rep.Int, x, 0, Heap.Nothing, Why.Overflow), 0, 2147483647) : real(K.AbsReal);
      case Does.Floor:
        if (this.floorOfWhole(x) !== 0) return this.floorOfWhole(x);
        if (g.rep[x] === Rep.Real && !this.has(Why.Overflow) && !this.isOnlyDivided()) return this.flooredQuotient(x) || this.range(this.compute(K.FloorAsInt, Rep.Int, x, 0, Heap.Nothing, Why.Overflow), 0, 2147483647);
        if (g.rep[x] !== Rep.Real) return this.asCount(x);
        return this.frame.notes.timesAt(this.pc) > 1 || !this.isCountedWith() || !(Math.abs(g.numberOf(x)) < MOST) ? real(K.Floor) : this.compute(K.RealAsInt, Rep.Int, real(K.Floor), 0, Heap.Nothing, Why.NoData);
      case Does.Ceil:
      case Does.Trunc:
        if (g.rep[x] !== Rep.Real) return this.asCount(x);
        return (does === Does.Trunc && this.flooredQuotient(x)) || this.perhapsInt(real(does === Does.Ceil ? K.Ceil : K.Trunc));
      case Does.Sqrt:
        return real(K.Sqrt);
      case Does.Fround:
        if (g.isConstant(x) && typeof g.sample[x] === "number") return this.real(this.constant(Math.fround(g.numberOf(x))));
        return g.op[x] === K.Fround || g.op[x] === K.GetFloat32 ? x : real(K.Fround);
      case Does.Min:
      case Does.Max: {
        const [forInts, forReals] = does === Does.Min ? [K.Min, K.MinReal] : [K.Max, K.MaxReal];
        const isPlain = (n: i32): boolean => g.isConstant(n) && (Math.abs(g.numberOf(n)) > 0 || (g.numberOf(n) === 0 && Object.is(g.numberOf(n), -0) !== (does === Does.Min)));
        const besides = (known: i32, n: i32): i32 => this.compute(does === Does.Min ? K.Lesser : K.Greater, Rep.Real, known, n);
        const ofReals = (a: i32, b: i32): i32 => (isPlain(a) ? besides(a, b) : isPlain(b) ? besides(b, a) : this.compute(forReals, Rep.Real, a, b));
        if (!all.every(isInt)) return all.map(n => this.real(n)).reduce<i32>((a, b) => (a === 0 ? b : ofReals(a, b)), 0);
        const pick = (a: int, b: int): int => (does === Does.Min ? Math.min(a, b) : Math.max(a, b));
        const ofTwo = (a: i32, b: i32): i32 => this.range(this.compute(forInts, Rep.Int, a, b), pick(g.low[a], g.low[b]), pick(g.high[a], g.high[b]));
        return all.reduce<i32>((a, b) => (a === 0 ? b : g.isConstant(a) && !g.isConstant(b) ? ofTwo(b, a) : ofTwo(a, b)), 0);
      }
      case Does.Imul:
        return y === 0 ? 0 : this.compute(K.MulWrap, Rep.Int, this.bits(x), this.bits(y));
      case Does.Clz32:
        return this.range(this.compute(K.Clz, Rep.Int, this.bits(x)), 0, 32);
      case Does.Pow:
        return y === 0 ? 0 : this.power(this.real(x), y);
      case Does.Atan2:
        return y === 0 ? 0 : this.ofTwo(Two.Atan2, this.real(x), this.real(y));
      case Does.Hypot:
        return all.length === 2 ? this.ofTwo(Two.Hypot, this.real(x), this.real(y)) : all.length === 3 ? this.diagonal(all.map(n => this.real(n))) : 0;
    }
    if (does === Does.CharCodeAt - 1) return isInt(x) ? this.range(this.compute(K.Sign, Rep.Int, x), -1, 1) : real(K.SignOfReal);
    if (does <= Does.Sin + One.Log1p) return this.add(K.Sin + does - Does.Sin, Rep.Real, 0, this.real(x));
    if (does === Does.CharCodeAt - 2) return g.rep[x] !== Rep.Real ? this.asCount(x) : this.perhapsInt(real(K.Round));
    if (does === Does.CharCodeAt - 3) return real(K.RoundToHalf);
    const n = this.add(K.OfOne, Rep.Real, 0, this.real(x));
    g.unit[8 * n + 5] = does - Does.Sin;
    return n;
  }

  /** What takes anything, if it is given a number. */
  private aboutNumber(does: Does, given: i32[]): i32 {
    if (does < Does.IsOwnNaN || (does >= Does.LittleWithText && does <= Does.TrimEnd) || does > Does.Number || given.length === 0 || this.frame.notes.timesAt(this.pc) > 2) return 0;
    if (does === Does.ParseInt && given.length > 1 && !this.is(given[1], 10) && given[1] !== this.nothing) return 0;
    if (does === Does.Number && this.areTakenForBig(given[0], given[0], 0, 0)) return this.perhapsInt(this.compute(K.RealOfBig, Rep.Real, given[0]));
    const isUntold = g.rep[given[0]] === Rep.Value && this.likely(given[0], 0) === 0, coerces = does === Does.IsNaN || does === Does.IsFinite || does === Does.Number;
    const read = does >= Does.ParseInt ? this.digitIn(given[0]) || given[0] : coerces ? this.readOut(given[0], 0) : given[0];
    const x = read !== given[0] ? read : (g.rep[given[0]] === Rep.Bool && !coerces) || isUntold ? 0 : coerces ? this.coerced(given[0]) : this.number(given[0]);
    const isReal = g.rep[x] === Rep.Real, asksForNaN = does === Does.IsNaN || does === Does.IsOwnNaN;
    if (x === 0 || (does === Does.IsSafeInteger && (isReal || g.rep[x] === Rep.Long))) return 0;
    if (does === Does.Number || !isReal) return does >= Does.ParseInt ? x : this.constant(!asksForNaN);
    if (does === Does.ParseInt) return this.perhapsInt(this.compute(K.BeforePoint, Rep.Real, x, 0, Heap.Nothing, Why.Bounds));
    const zero = this.real(this.constant(0));
    if (does === Does.ParseFloat) return this.compute(K.AddReal, Rep.Real, x, zero);
    if (asksForNaN) return this.range(this.compute(K.NeReal, Rep.Bool, x, x), 0, 1);
    const rest = this.compute(K.SubReal, Rep.Real, does === Does.IsInteger ? this.compute(K.Trunc, Rep.Real, x) : x, x);
    return this.range(this.compute(K.EqReal, Rep.Bool, rest, zero), 0, 1);
  }

  private perhapsInt(n: i32): i32 {
    return this.has(Why.Overflow) || this.isOnlyDivided() ? n : this.compute(K.RealAsInt, Rep.Int, n, 0, Heap.Nothing, Why.Overflow);
  }

  newEmpty(): i32 {
    const n = this.madeAlone(this.add(K.NewEmpty, Rep.Value));
    g.unit[8 * n + 5] = this.sew(new Nest(realm.arrayShape));
    g.can[n] = Seen.Array | Seen.OtherObject | Seen.Doubles;
    this.hasShape(n, realm.arrayShape, n);
    return this.seen(n, NO_ELEMENTS);
  }

  private withObject(does: Does, self: i32, given: i32[]): i32 {
    const isOfText = does === Does.CharCodeAt || does === Does.CharAt;
    const isByPattern = [Does.Test, Does.Exec, Does.Replace, Does.Match, Does.Search].includes(does);
    if (does >= Does.ProtoOf && does <= Does.ProtoOfThis) return this.aboutObject(does, self, given);
    if (does === Does.Object) return given.length !== 1 ? 0 : this.isTakenForObject(given[0]) ? given[0] : this.forWrapper(given[0]);
    if (does === Does.Tag) return this.tagOf(self);
    const about = does === Does.HasOwnProperty ? (given.at(0) ?? 0) : does === Does.HasOwn ? (given.at(1) ?? 0) : 0;
    if (about !== 0 && typeof this.keyIn(about) !== "number") return this.hasOwn(does === Does.HasOwn ? given[0] : self, about);
    if ((this.has(Why.Bounds) && !isOfText && !isByPattern) || this.has(Why.Kind)) return 0;
    if (does >= Does.AmongBytes) return this.amongBytes(does - Does.AmongBytes, self, given);
    const first = given.at(0) ?? 0;
    const isInt = first !== 0 && (this.likely(first, 0) & ~Seen.Int) === 0 && (this.kinds(first) & Seen.Int) !== 0 && g.rep[first] !== Rep.Bool;
    if (does === Does.Array) {
      if (given.length === 0) return this.newList([]);
      if (given.length === 1 && isInt && g.isConstant(first) && g.low[first] >= 0 && g.low[first] <= 8) return this.newList(new Array<i32>(g.low[first]).fill(this.hole));
      return given.length > 1 || !isInt ? 0 : this.newHoles(first, realm.arrayShape);
    }
    const kind = does === Does.TypedOf && g.isConstant(self) ? realm.typedConstructors.findIndex(it => it === g.constantIn(self)) : -1;
    if (does === Does.TypedOf) return kind >= 0 && given.every(it => this.comesAsNumber(it, 0)) ? this.typedOf(kind, given) : 0;
    if (does === Does.ArrayOf) return g.isConstant(self) && g.constantIn(self) === realm.arrayConstructor ? this.newArray(given, Born.Elsewhere) : 0;
    if (does === Does.TextOfNumber) return given.length === 0 && g.rep[self] === Rep.Int ? this.textOfInt(self) : 0;
    if (does === Does.Keys || does === Does.Names) return given.length === 1 ? this.keysOf(first, does === Does.Names) : 0;
    if (does === Does.Symbols) return given.length === 1 ? this.symbolsOf(first) : 0;
    if (does === Does.OwnKeys) return given.length === 1 ? this.ownKeysOf(first) : 0;
    if (does === Does.FromEntries) return this.isListToBe(first) && this.iteratesPlainly() ? this.fromPairs(this.itemsOf(first) ?? [0]) : 0;
    if (does === Does.Values || does === Does.Entries) return given.length === 1 ? this.valuesOf(first, does === Does.Entries) : 0;
    if (does === Does.IsArray) return given.length === 1 ? this.isArray(first) : 0;
    if (does === Does.FromCharCode) return given.length === 1 && isInt ? this.compute(K.FromCharCode, Rep.Value, this.unitIn(this.int(first))) : this.fromFewUnits(given);
    if (does === Does.Order) {
      if (given.length !== 1 || !this.mayBe(self, Type.Text) || !this.mayBe(first, Type.Text)) return 0;
      this.text(self);
      this.text(first);
      return this.range(this.compute(K.Order, Rep.Int, self, first), -1, 1);
    }
    if (does === Does.HasOwnProperty) return given.length === 1 ? this.hasOwn(self, first) : 0;
    if (does === Does.Create) return given.length === 1 && g.isConstant(first) ? this.create(g.constantIn(first)) : 0;
    if (does === Does.Is) return given.length !== 2 ? 0 : first === given[1] ? this.constant(true) : this.range(this.areTheSame(first, given[1]), 0, 1);
    if (does === Does.Test || does === Does.Exec) {
      const re = does === Does.Test ? this.standInOnce(self) : this.standIn(self, E.Flag.Global | E.Flag.Sticky);
      if (!this.isPlainPattern(re, first)) return 0;
      return does === Does.Test ? this.tested(re, first) : (this.hasUsualIndex(re), this.matched(K.Exec, re, first));
    }
    if (does === Does.Search) return given.length === 1 ? this.searched(self, first) : 0;
    if (does === Does.Replace || does === Does.Match) return given.length === (does === Does.Match ? 1 : 2) ? this.byPattern(self, first, given.at(1) ?? 0) : 0;
    if (does === Does.Step) return this.stepped(self);
    if (does === Does.Boolean) return this.truth(first || this.nothing, 0), this.outcome();
    if (does === Does.Define) return given.length === 3 ? this.defineLike(first, given[1], given[2]) : 0;
    if (does === Does.FromCodePoint) return given.length === 1 && isInt ? this.givesText(this.compute(K.FromCodePoint, Rep.Value, this.int(first), 0, Heap.Nothing, Why.Bounds)) : 0;
    if (does === Does.String) return given.length > 0 && this.likely(first, 0) !== 0 && (this.likely(first, 0) & Seen.Other) === 0 ? this.stringOf(first) : 0;
    if (does === Does.GetContext) return this.add(K.GetContext, Rep.Value);
    if (does === Does.SetContext) return this.add(K.SetContext, Rep.None, this.escaped(given.at(0) ?? this.nothing)), this.nothing;
    if (does >= Does.Get && does <= Does.WeakSetHas) return this.aboutObject(does, self, given);
    if (does === Does.Resolve) {
      const isUsual = g.isConstant(self) && g.constantIn(self) === realm.promiseConstructor && (first === 0 || this.isPrimitive(first));
      return isUsual ? this.add(K.Fulfilled, Rep.Value, 0, this.value(first || this.nothing)) : 0;
    }
    if (does === Does.Time) return this.compute(K.TimeOf, Rep.Real, this.value(self), 0, Heap.Bytes);
    if (does === Does.BytesInView || does === Does.OffsetOfView) {
      if (g.rep[self] !== Rep.Value || this.likely(self, 0) !== Seen.Typed || !this.mayBe(self, Type.Typed)) return 0;
      const isTyped = this.as(self, Type.Typed, K.AsTyped);
      return this.range(this.guarded(this.compute(K.BytesInView + does - Does.BytesInView, Rep.Int, self, 0, Heap.Shapes, Why.Bounds), isTyped), 0, E.MOST_QUICK);
    }
    if (does >= Does.PartOfDate) return this.partOfDate(this.value(self), (does - Does.PartOfDate) & 7, (does - Does.PartOfDate) >> 3);
    if (does >= Does.AtomicLoad) return this.atomically(does - Does.AtomicLoad, given);
    if (does === Does.Fill || does === Does.FillTyped) return this.fillWith(self, given, does === Does.FillTyped) ? self : 0;
    if (does === Does.SetTyped || does === Does.CopyWithin) return !this.copyInto(self, given, does === Does.CopyWithin) ? 0 : does === Does.SetTyped ? this.nothing : self;
    if (does > Does.Array) return 0;
    if (does <= Does.CodePointAt) {
      if (!isInt || !this.mayBe(self, Type.Text)) return 0;
      if (does === Does.CodePointAt) return this.codePointAt(self, this.int(first));
      return does === Does.CharAt ? this.charAt(self, this.int(first), K.CharOrNone) : this.codeAt(self, this.int(first));
    }
    const isNumber = given.length === 1 && g.rep[first] !== Rep.Bool && (this.likely(first, 0) & ~Seen.Number) === 0 && (this.kinds(first) & Seen.Number) !== 0;
    if (this.isPackedHere(self, 0, does === Does.Pop || (does === Does.Push && isNumber))) return this.atEndOfPacked(self, does === Does.Pop ? 0 : this.real(first));
    const isQueue = does === Does.Push && given.length === 1 && this.seemsQueue(self, 0);
    const odd = isQueue || (does === Does.Shift && g.sample[self] instanceof E.JSArray) ? Seen.OtherObject : 0;
    if (E.epochs.indexedProtos || !this.mayBe(self, Type.Array) || (this.likely(self, 0) & ~(Seen.Array | odd)) !== 0 || (does === Does.Push && first === 0)) return 0;
    this.relies = true;
    if (does === Does.Push && this.appendTo(self, given)) return this.lengthOfArray(self);
    this.showIsNoTable(self);
    if (does === Does.Push) this.getsMore(self);
    if (does === Does.Push && given.length > 1) return this.pushAll(self, given.map(n => this.escaped(n)));
    this.mayLeave = does === Does.Push && g.rep[first] === Rep.Real && this.op === Op.CallMethod;
    const pushed = does === Does.Push ? this.escaped(first) : 0;
    this.mayLeave = false;
    if (g.op[pushed] === K.OfFractionSoFar && g.pc[pushed] === this.pc) g.why[pushed] = Why.Bounds;
    const n = does === Does.Shift ? this.takeFirst(self) : does === Does.Pop ? this.try(K.Pop, Why.Bounds, Rep.Value, 0, self) : this.range(this.try(isQueue ? K.PushOnQueue : K.Push, Why.Bounds, Rep.Int, 0, self, pushed), 1, 0x1000000);
    this.hasChangedIn(self, Heap.Lengths);
    this.hasChangedIn(self, this.elementsIn(self));
    return n;
  }

  /** Without anything to be `pushed`, it is `pop`. */
  private atEndOfPacked(all: i32, pushed: i32): i32 {
    this.relies = true;
    this.as(all, Type.Doubles, K.AsDoubles);
    const n = pushed === 0 ? this.try(K.PopDouble, Why.Bounds, Rep.Real, 0, all) : this.range(this.try(K.PushDouble, Why.Bounds, Rep.Int, 0, all, pushed), 1, 0x1000000);
    this.hasChangedIn(all, Heap.Lengths);
    this.hasChangedIn(all, this.elementsIn(all), true);
    return n;
  }

  private takeFirst(all: i32): i32 {
    const ofTwo = (): i32 => {
      const first = this.add(K.LastForFirst, Rep.Value, 0, all);
      this.add(K.DropLast, Rep.None, all);
      return first;
    };
    const ofFew = (): i32 => {
      const first = this.add(K.FirstOf, Rep.Value, 0, all);
      for (let k = 0; k < FEW_MOVED; k++) g.unit[8 * this.add(K.MoveDown, Rep.None, all) + 5] = k;
      this.add(K.DropLast, Rep.None, all);
      return first;
    };
    const [seen, length] = [g.sample[all], this.add(K.LengthIfDense, Rep.Int, 0, all)];
    const ofMany = (): i32 => this.try(K.Shift, Why.Bounds, Rep.Value, 0, all);
    const seemsShort = this.loop >= 0 && !(seen instanceof E.JSArray && seen.length > 2 * FEW_MOVED);
    return this.either(K.JGt, length, this.constant(2), seemsShort ? () => this.either(K.JGt, length, this.constant(FEW_MOVED + 1), ofMany, ofFew) : ofMany, ofTwo);
  }

  private areTheSame(x: i32, y: i32): i32 {
    const likely = this.likely(x, 0) | this.likely(y, 0) | this.kindsBeside(x) | this.kindsBeside(y), op = likely === Seen.Int ? K.SameInt : (likely & ~Seen.Number) === 0 ? K.SameNumber : K.SameValue;
    if ([x, y].some(n => g.rep[n] === Rep.Value || g.rep[n] === Rep.Bool)) return this.add(op, Rep.Bool, 0, this.escaped(x), this.escaped(y));
    return g.rep[x] === Rep.Int && g.rep[y] === Rep.Int ? this.compute(K.Eq, Rep.Bool, x, y) : this.compute(K.SameReal, Rep.Bool, this.real(x), this.real(y));
  }

  /** Of the first elements of the array from which it has been read */
  private kindsBeside(n: i32): int {
    const seen = g.op[n] === K.GetAt ? g.sample[g.input[4 * n + 1]] : undefined;
    let all = 0;
    for (const it of seen instanceof E.JSArray ? seen.elems.slice(0, 8) : []) if (it !== EMPTY) all |= kindOf(it);
    return all;
  }

  private willBeNumber(n: i32): boolean {
    const likely = this.likely(n, 0);
    return (this.kinds(n) & ~Seen.Number) === 0 || (likely !== 0 && (likely & ~Seen.Number) === 0 && !this.has(Why.Kind));
  }

  private makeTime(it: NativeFunction, self: i32, given: i32[]): i32 {
    const isSet = it.name === "setTime" && !this.has(Why.Kind);
    const n = isSet ? this.try(K.SetTime, Why.Kind, Rep.Real, 0, this.value(self), this.real(given[0], 0)) : this.callNative(it, self, given.map(it => this.number(it)), true);
    this.change(Heap.Bytes);
    if (isSet) return n;
    g.can[n] = Seen.Number;
    return this.callsNative(n, g.unit[8 * n + 5] + 1);
  }

  private timeOfDate(n: i32): i32 {
    const isDate = g.rep[n] === Rep.Value && g.sample[n] instanceof DateObject && !this.has(Why.Kind);
    return isDate ? this.compute(K.TimeOf, Rep.Real, this.escaped(n), 0, Heap.Bytes) : n;
  }

  timeIn(n: i32): i32 {
    const [seen, shape] = [g.sample[n], E.rootShape(realm.intrinsic("Date.prototype"))];
    if (!(seen instanceof DateObject) || seen.ownShape !== shape || this.has(Why.Shape) || this.has(Why.Kind) || !this.mayBe(n, Type.Loose)) return n;
    const [exotic, usual] = [this.lookUp(shape, E.symToPrimitive, true, true)?.what, this.lookUp(shape, "valueOf" as E.Key, true, true)];
    const isUsual = usual?.how === How.Constant && usual.what instanceof NativeFunction && usual.what.does === Does.Time;
    if (exotic !== realm.intrinsic("Date.toPrimitive") || !isUsual) return n;
    for (const key of [E.symToPrimitive, "valueOf" as E.Key]) this.rely(key, shape.proto);
    const isShaped = this.shaped(this.escaped(n), shape);
    return this.guarded(this.compute(K.TimeOf, Rep.Real, n, 0, Heap.Bytes), isShaped);
  }

  private partOfDate(date: i32, part: int, inUTC: int): i32 {
    const all = this.compute(isOfClock(part) ? K.ClockOf : K.DayOf, Rep.Int, date, 0, Heap.Bytes, Why.Kind, inUTC);
    const moved = SHIFTS[part] === 0 ? all : this.compute(K.Shr, Rep.Int, all, this.constant(SHIFTS[part]));
    if (MASKS[part] < 0) return this.range(moved, -0x80000, 0x7ffff);
    return this.range(this.compute(K.And, Rep.Int, moved, this.constant(MASKS[part])), 0, MASKS[part]);
  }

  private create(proto: E.JS): i32 {
    if (proto !== null && !(proto instanceof JSObject && (proto.flags & E.O.IsProto) !== 0)) return 0;
    const root = E.rootShape(proto);
    return this.newObject(root, Math.max(root.room, 4), 0);
  }

  /** The result is counted or gone over, and that is all. */
  private isOnlyGoneOver(): boolean {
    const [code, next, r] = [this.frame.code, this.after, this.unit(1)], op = opAt(code, next);
    if (this.op !== Op.CallMethod || (op !== Op.GetLength && op !== Op.GetIter) || code.ops[next + 2] !== r) return false;
    if (code.ops[next + 1] !== r && this.frame.course.terrain.isLive(next + sizeAt(code, next), r)) return false;
    return op === Op.GetLength || this.iteratesPlainly();
  }

  private keysOf(o: i32, withHidden: boolean): i32 {
    if (this.likely(o, 0) !== Seen.Plain || !this.mayBe(o, Type.Plain) || this.isShielded) return 0;
    const shape = this.soleShape(o), names = withHidden ? shape?.summary?.keys(true, false) : shape?.summary?.names.slice();
    if (withHidden && names === undefined) return 0;
    this.as(names === undefined ? this.escaped(o) : o, Type.Plain, K.AsPlain);
    if (shape !== null && names !== undefined) this.listedBy(o, shape);
    if (names !== undefined && names.length <= 8 && this.mayWait) return this.newList(names.map<i32>(name => this.constant(name as string)));
    const n = this.madeAlone(names === undefined ? this.add(this.isOnlyGoneOver() ? K.KeysToRead : K.KeysOf, Rep.Value, 0, o) : this.add(K.CopyOf, Rep.Value));
    if (names === undefined) g.unit[8 * n + 5] = this.sew(realm.arrayShape);
    g.can[n] = Seen.Array | Seen.OtherObject | Seen.Doubles;
    this.hasShape(n, realm.arrayShape, n);
    if (names === undefined) return this.seen(n, new E.JSArray(E.NO_SHAPE, [E.seriesOf(g.sample[o]) === null ? "?" : "0"]));
    g.unit[8 * n + 5] = this.sew(this.ownList(names.slice()));
    return this.madeOf(this.seen(n, new E.JSArray(E.NO_SHAPE, names.slice())), names.map<i32>(name => this.constant(name as string)));
  }

  /** If all names are known, else 0 */
  private fromPairs(pairs: i32[]): i32 {
    const [names, values] = [[] as string[], [] as i32[]];
    let shape: E.Shape | null = realm.objectShape;
    for (const it of pairs) {
      const both = this.isListToBe(it) ? this.itemsOf(it) : null, word = both !== null && both.length === 2 && g.isConstant(both[0]) ? g.constantIn(both[0]) : undefined;
      const name = typeof word === "string" ? E.keyOfString(word) : 0;
      if (typeof name !== "string" || E.isNumericKey(name)) return 0;
      if (shape.find(name) < 0) shape = shape.followedBy(name, E.P.All);
      if (shape === null || shape.isDict) return 0;
      names.push(name);
      values.push(both![1]);
    }
    if (names.length > 8 || !this.mayWait || this.has(Why.Shape) || E.areStillFitted()) return 0;
    const made = this.create(realm.objectProto);
    for (const [k, name] of names.entries()) this.setProperty(made, new E.Cache(atom(name)), values[k], 0, true);
    return made;
  }

  /** If there are none */
  private symbolsOf(o: i32): i32 {
    const seen = g.sample[o];
    if (this.likely(o, 0) !== Seen.Plain || !this.mayBe(o, Type.Plain) || this.isShielded || this.has(Why.Shape)) return 0;
    if (seen instanceof JSObject && seen.shape.summary?.hasSymbols === true) return 0;
    this.as(this.escaped(o), Type.Plain, K.AsPlain);
    this.demand(K.HasNoSymbols, Why.Shape, o, 0, Heap.Shapes);
    return this.newList([]);
  }

  private ownKeysOf(o: i32): i32 {
    if (this.likely(o, 0) !== Seen.Plain || !this.mayBe(o, Type.Plain) || this.isShielded) return 0;
    const shape = this.soleShape(o), summary = shape === null || shape.isDict || shape.count > 8 ? null : shape.summary;
    if (summary === null) return 0;
    this.as(o, Type.Plain, K.AsPlain);
    this.shaped(o, summary.shape);
    return this.newList(summary.keys(true, true).map<i32>(key => (key instanceof E.JSSymbol ? this.constant(key) : this.constant(key as string))));
  }

  /** Of few properties that are known, or 0 */
  private valuesOf(o: i32, isEntries: boolean): i32 {
    if (this.likely(o, 0) !== Seen.Plain || !this.mayBe(o, Type.Plain) || this.isShielded) return 0;
    const shape = this.soleShape(o);
    if (shape === null || shape.isDict || shape.summary?.isPlain !== true || shape.count > 8) return 0;
    const names = shape.summary.names.map(name => atom(name as string));
    if (names.some(name => this.lookUp(shape, name, true)?.how !== How.Own)) return 0;
    this.as(o, Type.Plain, K.AsPlain);
    this.shaped(o, shape);
    return this.newList(names.map<i32>(name => (isEntries ? this.newList([this.constant(name), this.getKnown(o, name)]) : this.getKnown(o, name))));
  }

  private isArray(v: i32): i32 {
    if (fits(this.typeHere(v), Type.Array) || (this.kinds(v) & Seen.Object) === 0) return this.inner(Inner.IsArray, v, v, v);
    return this.range(this.compute(K.IsArray, Rep.Bool, this.escaped(v)), 0, 1);
  }

  /** `array.push(...list)`, or 0 */
  pushList(f: i32, array: i32, list: i32): i32 {
    const it = g.isConstant(f) ? g.sample[f] : undefined;
    if (!(it instanceof NativeFunction) || it.does !== Does.Push || it.realm !== realm || E.epochs.indexedProtos || this.has(Why.Bounds)) return 0;
    if (this.likely(array, 0) !== Seen.Array || this.has(Why.Kind) || !this.mayBe(array, Type.Array) || !fits(this.typeHere(list), Type.Array)) return 0;
    this.relies = true;
    this.array(array);
    this.getsMore(array);
    this.try(K.IsBelow, Why.Bounds, Rep.None, this.lengthOfArray(list), this.constant(256));
    this.try(K.CanGrow, Why.Bounds, Rep.None, array);
    this.mayThrow(this.add(K.AppendAll, Rep.None, array, list));
    this.change(Heap.Lengths);
    this.change(Heap.Elements);
    this.change(this.elementsIn(array));
    return this.lengthOfArray(array);
  }

  getsMore(list: i32): void {
    if (this.isCopyToBe(list)) g.unit[8 * list + 7] = 8;
    if (g.op[list] === N.Unborn && g.type[list] === Type.Array) this.bear(list);
    if (g.op[list] >= K.List5 && g.op[list] <= K.List16) [g.unit[8 * list + 5], g.op[list]] = [g.op[list] - K.List5 + 2, K.BegunWithMany];
    if (g.op[list] === K.NewArray || g.op[list] === K.CopyArray) g.unit[8 * list + 7] = 8;
    if (g.op[list] >= K.List1 && g.op[list] <= K.List3) {
      g.op[list] += K.Begun1 - K.List1;
      g.unit[8 * list + 5] = this.sew(new Nest(realm.arrayShape));
    } else if (g.op[list] !== K.NewEmpty) return;
    const nest = this.constants[g.unit[8 * list + 5]] as Nest;
    nest.room = nest.least = 4;
  }

  private pushAll(array: i32, values: i32[]): i32 {
    this.try(K.CanGrow, Why.Bounds, Rep.None, array);
    for (const n of values) this.add(K.Append, Rep.None, array, n);
    this.change(Heap.Lengths);
    this.change(this.elementsIn(array));
    return this.lengthOfArray(array);
  }

  hasOwn(o: i32, key: i32): i32 {
    const there = this.hasElement(o, key, 0, 0), text = g.isConstant(o) && g.isConstant(key) ? g.constantIn(key) : undefined;
    if (there !== 0) return there;
    if (typeof text === "string" && this.steady(g.constantIn(o), E.keyOfString(text)) !== EMPTY) return this.constant(true);
    const isPlain = (this.likely(o, 0) & ~Seen.Plain) === 0 || (this.isListed(key, o) && this.isAmongPlain(o));
    const isOdd = !isPlain || this.has(Why.Bounds) || (this.likely(key, 0) & ~Seen.Text) !== 0;
    if (isOdd) return this.hasAmong(K.HasOwnAmong, o, this.keyIn(key));
    if (g.rep[o] !== Rep.Value) return 0;
    if (this.isListed(key, o)) return this.hasListed(this.escaped(o), key), this.constant(true);
    if (!this.mayBe(o, Type.Plain) || !this.mayBe(key, Type.Text)) return 0;
    const [word, shape] = [g.isConstant(key) ? g.constantIn(key) : undefined, fits(this.typeHere(o), Type.Plain) ? this.shapeOf(o) : null];
    const name = typeof word === "string" ? E.keyOfString(word) : 0;
    if (typeof name === "string" && shape !== null && !shape.isDict && !shape.isSpecial) return this.constant(shape.find(name) >= 0);
    this.as(this.escaped(o), Type.Plain, K.AsPlain, Why.Bounds);
    this.text(key);
    return this.foundInMap(o, key, () => this.constant(true), name => this.range(this.add(K.HasOwn, Rep.Bool, 0, o, name), 0, 1));
  }

  /** What is made of all the arguments. */
  ofGiven(how: int, v: i32, more: i32 = 0): i32 {
    const f = this.frame;
    const value = this.escaped(v);
    this.lay([more || this.nothing, ...f.given], more === 0 ? 1 : 0);
    const [from, count] = [f.from || this.constant(-1), f.count || this.constant(f.given.length)];
    const n = (how & 255) === Op.CallForward || how === Op.NoteArguments ? this.far(K.OfGiven, Rep.Value, 0, value, from, count) : this.mayThrow(this.add(K.OfGiven, Rep.Value, 0, value, from, count));
    g.unit[8 * n + 5] = how;
    if ((how & 255) !== Op.CallForward) g.can[n] = Seen.Object;
    return n;
  }

  /** `f.apply(self, arguments)`, but for the first few */
  /** `count`: of the arguments but for those that it skips. */
  forward(apply: i32, f: i32, self: i32, into: int, skip: int, count: i32): i32 {
    this.demandThis(this.value(apply), realm.apply, Why.Unknown);
    if (this.frame.isGivenAll) return this.call(f, self, this.frame.given.slice(skip), into, true);
    const anyhow = (): i32 => this.ofGiven(Op.CallForward | (skip << 8), f, self);
    if (this.has(Why.Kind) || !this.mayBe(f, Type.Closure)) return anyhow();
    this.as(this.escaped(f), Type.Closure, K.AsClosure);
    this.escaped(self);
    return this.byCount(skip, count, given => this.throughGate(K.CallClosure, f, self, given, given.length, 0), anyhow);
  }

  /** For each number of arguments that there may be, but for those that it skips */
  byCount(skip: int, count: i32, few: (given: i32[]) => i32, many: () => i32): i32 {
    const f = this.frame, most = f.from === 0 ? Math.max(IN_SPOOLS - skip, 0) : IN_SPOOLS;
    const first = (k: int): i32[] => {
      const given = f.given.slice(skip, skip + k);
      while (given.length < k) given.push(this.add(K.GetGiven, Rep.Value, 0, f.from, this.constant(skip + given.length)));
      return given;
    };
    if (g.isConstant(count) && g.low[count] <= most) return few(first(g.low[count]));
    this.add(K.Table, Rep.None, count);
    const [from, epochs] = [this.block, this.epochs.slice()];
    let ways = 0;
    for (let k = 0; k <= most + Number(f.from !== 0); k++) {
      g.ways[from].push(-1);
      this.epochs.set(epochs);
      this.follow(from, k);
      ways = this.give(k <= most ? this.escaped(few(first(k))) : many(), ways);
    }
    return this.take(ways);
  }
}
