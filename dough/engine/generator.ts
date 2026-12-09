"use dough";
import { copyFixed, EMPTY, fixed, getenv, guessCode, isAsked, isBeyondGuard, isSameWord, isSpecialized, makeRoom, rarely, stackGuard, windowAt, wipeNativeStack } from "dough";
import * as E from "./index.ts";
import { Args, attempt, Closure, Iter, JSObject, Loose, JSPromise, Kind, Mode, Reaction, realm, resultObject, Scope, stack, vm } from "./index.ts";
import { NativeIterator } from "./index.ts";
import type { JS } from "./index.ts";

export const enum Suspension {
  /** It is running, or it has returned. */
  None,
  InitialYield,
  Yield,
  YieldResult,
  Await,
}

export function newResumable(fn: Closure, self: JS, size: u32): Resumable {
  "use inline";
  const made = new Resumable(fn, self, size);
  if (!isSpecialized() && E.imaging.isOn) E.mayHoldUnknowns(made.registers);
  return made;
}

/** A function that can stop and go on. */
export class Resumable extends Reaction {
  readonly fn: Closure;
  readonly self: JS;
  scope: Scope;
  /** One more than the position to go on from. */
  pc: u32 = 0;
  /** The registers are on the stack already. */
  isInPlace = false;
  into: u16 = 0;
  sent: JS = undefined;
  mode: Mode = Mode.Next;
  how: Suspension = Suspension.None;
  /** Who is told when it yields, returns or throws after an `await`. */
  owner: JSPromise | AsyncGenerator | null = null;
  /** Once it stops to wait, the next job begins. */
  isJob = false;
  /** Of the plait that goes on, if one has stopped. As long as it is there, all is as `pauseWith` has left it, but for `how`. */
  gate: u32 = 0;
  private saved: u32 = 0;
  /** There may be more than the code has. */
  readonly registers: Tail<Fixed<JS>>;

  constructor(fn: Closure, self: JS, size: u32) {
    "use inline";
    "use open";
    super();
    this.fn = fn;
    this.self = self;
    this.scope = fn.scope;
    this.registers = fixed<JS>(size, undefined);
  }

  /** What is beyond the first `live` registers has been left there by others, and must not be kept alive. */
  suspend(how: Suspension, base: u32, pc: u32, scope: Scope, into: u16, live: u32): void {
    const registers = this.registers;
    copyFixed(registers, 0, stack, base, live);
    for (let i = live; i < this.saved && i < registers.length; i++) registers[i] = undefined;
    this.saved = live;
    this.pause(how, pc, scope, into);
  }

  /** The first `live` registers and the scope have been seen to. */
  pauseWith(how: Suspension, pc: u32, into: u16, live: u16, gate: u32): void {
    "use inline";
    if (this.saved > live) this.forgetFrom(live);
    this.sent = undefined;
    this.saved = live;
    this.gate = gate;
    this.mode = Mode.Next;
    this.isInPlace = false;
    this.how = how;
    this.pc = pc + 1;
    this.into = into;
  }

  /** If it is told to. In `yield*`, something else follows the first test of the mode. */
  onlyReturns(): boolean {
    const code = this.fn.code;
    return this.how === Suspension.Yield && code.handlers.length === 0 && E.opAt(code, this.pc + 4) === E.Op.JStrictEqI && code.ops[this.pc + 6] === Mode.Return;
  }

  private forgetFrom(live: u16): void {
    "use noinline";
    for (let i = live; i < this.saved && i < this.registers.length; i++) this.registers[i] = undefined;
  }

  pause(how: Suspension, pc: u32, scope: Scope, into: u16): void {
    "use inline";
    this.gate = 0;
    this.isInPlace = false;
    this.sent = undefined;
    this.how = how;
    this.pc = pc + 1;
    this.scope = scope;
    this.into = into;
  }

  resume(mode: Mode, value: JS): JS {
    "use inline";
    this.how = Suspension.None;
    this.mode = mode;
    this.sent = value;
    const fn = this.fn;
    guessCode(fn, fn.code);
    return fn.code.resumed(fn, this.self, new Args(vm.top, 0), undefined, this);
  }

  /** Runs it up to the next thing that has to be waited for. */
  drive(mode: Mode, value: JS, isJob: boolean): void {
    let threw = false;
    this.isJob = isJob;
    const result = attempt(
      () => this.resume(mode, value),
      thrown => {
        threw = true;
        return thrown;
      },
    );
    this.stoppedWith(result, threw);
  }

  stoppedWith(result: JS, threw: boolean): void {
    "use inline";
    const owner = this.owner;
    if (!threw && this.how === Suspension.Await) waitFor(result, this, vm.depth + 1);
    else if (owner instanceof AsyncGenerator) owner.stopped(result, threw);
    else if (threw) owner!.rejectAsTold(result);
    else owner!.resolve(result);
  }

  settled(value: JS, rejected: boolean): void {
    if (this.owner === null) this.resume(rejected ? Mode.Throw : Mode.Next, value);
    else this.drive(rejected ? Mode.Throw : Mode.Next, value, true);
  }

  failedAtOnce(reason: JS): void {
    this.drive(Mode.Throw, reason, this.isJob);
  }

  /** A copy only saves what it is going to read. */
  noteOwn(at: u16, promise: JS): void {
    this.registers[at] = promise;
    this.registers[at + 1] = this;
  }

  /** An async function keeps its promise in the register before this. */
  leadsTo(): JS {
    for (let i = 1; i < this.registers.length; i++) if (this.registers[i] === this) return this.registers[i - 1];
    return undefined;
  }
}

/** The function that is about to be called by a job that waits for the result, or by `yield*`. */
let awaited: JS = undefined;
let delegated: JS = undefined;
E.asCache(() => announce(undefined, undefined));

export function announce(toAwait: JS, toDelegate: JS): void {
  "use inline";
  awaited = toAwait;
  delegated = toDelegate;
}

export function mayGoOnAbove(depth: u32): boolean {
  "use inline";
  return depth < E.MOST_ABOVE && E.realm.promiseMethods.areIntact();
}

export function isAwaited(f: JS): boolean {
  "use inline";
  if (!isSameWord(awaited, f)) return false;
  awaited = undefined;
  return true;
}

export function isDelegated(f: JS): boolean {
  "use inline";
  if (!isSameWord(delegated, f)) return false;
  delegated = undefined;
  return true;
}

let handover: Resumable | null = null;
E.asCache(() => void (handover = null));
export const HANDED_OVER = new E.JSSymbol("handed over");

function firstHandover(fn: Closure): Resumable {
  const top = vm.top;
  E.setTop(top + fn.code.registers);
  const made = new Resumable(fn, undefined, 0);
  E.setTop(top);
  return made;
}

function lookAt(fn: Closure, from: Resumable): void {
  "use noinline";
  const top = vm.top;
  E.setTop(top + fn.code.registers);
  E.lookAgain(fn, from.pc - 1, windowAt(stack, top));
  E.setTop(top);
}

function takesSample(fn: Closure, co: Resumable): boolean {
  "use noinline";
  const top = vm.top;
  E.setTop(top + fn.code.registers);
  const does = E.takesSample(fn, co);
  E.setTop(top);
  return does;
}

function getsReady(fn: Closure): boolean {
  "use noinline";
  const top = vm.top;
  E.setTop(top + fn.code.registers);
  const does = fn.code.needs !== null && E.isReady(fn);
  if (E.isTimeForHeld()) E.tryHeldAgain();
  E.setTop(top);
  return does;
}

let asksBack = false;
/** Milliseconds in a copy that were not worth the way there. */
const IN_VAIN = 0.0002;
const IN_VAIN_BESIDE_PLAITS = 0.002;
/** So many make up for one outside. */
const FOR_A_LAP = 0.005;

export function wantsBack(code: E.Code, pc: u32): boolean {
  if (code.wait !== 0) code.wait--;
  else if (E.sample.isOn) return false;
  else if (code.reentry !== E.countedCall && (code.refusedAt !== pc + 1 || isTimeToAsk(code))) return (asksBack = true);
  else E.countRounds(code);
  return false;
}

function isTimeToAsk(code: E.Code): boolean {
  code.unasked = (code.unasked + 1) >>> 0;
  return (code.unasked & (code.unasked - 1)) === 0;
}

/** So many rounds are not worth the way. */
const SHORT_LOOP = 8;

/** From a general copy. If it has been at it for long, the interpreter has a look. */
export function wantsOut(code: E.Code, pc: u32): boolean {
  if (wantsBack(code, pc)) {
    code.wait = SHORT_LOOP;
    return true;
  }
  if (code.wait !== E.ROUNDS || (code.reentry !== E.countedCall && E.isListenedTo())) return false;
  code.laps = (code.laps + 1) >>> 0;
  if (!E.isListenedTo()) return code.laps * 256 >= E.MUCH_FOR_A_GENERAL && E.outgrowsGeneral(code);
  return code.laps >= E.MANY_LAPS && (code.laps & (code.laps - 1)) === 0;
}

/** The registers are at the top of the stack, and another form of the code goes on with them. */
export function handOver(fn: Closure, self: JS, args: Args, newTarget: JSObject | undefined, co: Resumable | null, scope: Scope, pc: u32, isGeneral: boolean): JS {
  "use noinline";
  if (pc === 0 && co === null && !isGeneral && fn.code.former !== null && args.base + args.length <= vm.top && !isAsked() && E.mayFallBack()) return E.fallBack(fn, self, args, newTarget);
  // The frame of `goOn` may stay for long, and has words that it never writes.
  if ((E.entering.plait?.entered ?? 16) < 16) wipeNativeStack();
  return goOn(fn, self, args, newTarget, co, scope, pc, isGeneral);
}

/** Its registers are where the arguments begin. */
export function goOnAt(fn: Closure, self: JS, args: Args, pc: u32): JS {
  const top = vm.top;
  E.setTop(args.base);
  const result = goOn(fn, self, args, undefined, null, fn.scope, pc, true);
  E.setTop(top);
  return result;
}

/** In ms for 256 times. Direct calls are not counted. */
const OFTEN = Number(getenv("DOUGH_OFTEN_ASIDE") ?? (getenv("DOUGH_TRIAL") === undefined ? 10 : Infinity));

/** The same, if a general copy goes on */
const VERY_OFTEN = Number(getenv("DOUGH_VERY_OFTEN") ?? OFTEN / 10);

/** One stranger among the objects is soon done with. */
const IN_A_ROW = Number(getenv("DOUGH_IN_A_ROW") ?? (getenv("DOUGH_TRIAL") === undefined ? 8 : 1)) | 0;

/** A copy that hands over most of the time is only in the way. */
function stepAside(code: E.Code): void {
  const now = Math.trunc(performance.now() * 16) >>> 0, isOften = (now - code.lookedAt) >>> 0 < 16 * (code.general === E.interpret ? OFTEN : VERY_OFTEN);
  code.lookedAt = now;
  code.oftenInARow = isOften && code.arrivals < (code.cuts.length > 0 ? 800 : 400) ? (code.oftenInARow + 1) & 0xffff : 0;
  const isInUse = code.entry === code.entryInUse;
  if (code.oftenInARow >= (isInUse || !E.isTiered ? 1 : 2) * IN_A_ROW && (isInUse || E.isTiered)) {
    const top = vm.top;
    E.setTop(top + code.registers);
    if (E.clearUp()) code.oftenInARow = 0;
    else if (!isInUse) E.dropCopy(code);
    else if (E.isTiered) E.putAside(code);
    else if (E.mayBePlaited(code) && !code.isResumable) leaveToPlaits(code);
    else if (code.general !== E.interpret) E.setEntry(code, code.general);
    E.setTop(top);
  }
  code.arrivals = 0;
}

export function leaveToPlaits(code: E.Code): void {
  code.entryInUse = null;
  code.reentry = E.isTiered ? E.countedCall : null;
  code.general = code.resumed = E.interpret;
  code.isNative = false;
  code.beginsAnew = !code.isResumable && !code.at.labels.has(0) && E.opAt(code, 0) !== E.Op.Loop;
  E.setEntry(code, E.interpret);
}

let begunAnew: i32 = 0;

/** The arguments are in the first registers, unless it needs them all. A direct call leaves out the target if nobody asks for it. */
function beginAnew(fn: Closure, self: JS, args: Args, given: JSObject | undefined): JS {
  const [code, top] = [fn.code, vm.top], newTarget = given ?? (fn.code.isClass ? fn : undefined);
  if (code.needsArguments) return code.entry(fn, self, args, newTarget, null);
  E.setTop(top + code.parameters);
  if (((begunAnew = (begunAnew + 1) | 0) & 63) === 0 && E.isTiered) E.blameCaller();
  const result = code.entry(fn, self, new Args(top, code.parameters), newTarget, null);
  E.setTop(top);
  return result;
}

/** From a plait. */
export function takeOver(fn: Closure, self: JS, args: Args, newTarget: JSObject | undefined, scope: Scope, pc: u32, co: Resumable | null = null): JS {
  return goOn(fn, self, args, newTarget, co, scope, pc, true, true);
}

function after(from: Resumable, co: Resumable | null, result: JS): JS {
  if (co === null) from.scope = from.fn.scope;
  return result;
}

/** What the clock writes to would be words in the frame of `goOn` that keep what others have left there. */
function now(): number {
  "use noinline";
  return performance.now();
}

function goOn(fn: Closure, self: JS, args: Args, newTarget: JSObject | undefined, co: Resumable | null, given: Scope, at: u32, isGeneral: boolean, isPlain = false): JS {
  "use noinline";
  let pc = at < E.AMISS ? at : E.noteAmiss(fn.code, at - E.AMISS), scope = given;
  if (pc === 0 && co === null && fn.code.beginsAnew && !isGeneral) return beginAnew(fn, self, args, newTarget);
  // A copy that can be asked has no guard of its own.
  if (pc === 0 && co === null && isBeyondGuard()) stackGuard();
  const from = co ?? (handover ??= firstHandover(fn));
  from.scope = scope;
  from.pc = pc + 1;
  if (co !== null && co.isInPlace) return HANDED_OVER;
  from.isInPlace = true;
  from.gate = 0;
  const code = fn.code;
  let isSample = isAsked() && takesSample(fn, from);
  const wasEarly = (E.isTimeForHeld() || code.needs !== null) && getsReady(fn) && pc === 0;
  if (code.reentry === inPieces && !isGeneral && !isSample) {
    code.arrivals = (code.arrivals + 1) >>> 0;
    const result = inPieces(fn, self, args, newTarget, from);
    if (result !== HANDED_OVER) return after(from, co, result);
    [pc, scope, isSample] = [(from.pc - 1) >>> 0, from.scope, isAsked() && takesSample(fn, from)];
  }
  let isCopy = isGeneral && asksBack;
  if (!isCopy && !isSample && !wasEarly && !isPlain && E.entering.plait === null && ((code.handed = (code.handed + 1) >>> 0) < code.looksUpTo || Math.imul(code.handed, 0x9e3779b1 | 0) >>> 27 === 0 || E.looking.isDue)) lookAt(fn, from);
  E.noteFriction(code.general === E.interpret ? 32 : 8);
  if (pc === 0 && !isGeneral && (code.handed & 31) === 31 && code.arrivals <= (code.handed & 255) + 16) passBy(code);
  if (!isGeneral && !isCopy && (code.handed & 255) === 255) stepAside(code);
  let isStuck = isGeneral || isSample || E.looking.isClose;
  E.looking.isClose = false;
  if (!isStuck && !isCopy && (!E.isTiered || code.reentry === E.countedCall) && code.general === E.interpret) E.goOnInPlait(fn, self, pc, scope);
  for (;;) {
    const plaited = E.entering.plait === null ? HANDED_OVER : E.enterAtLoop(fn, self, args, newTarget, from);
    if (plaited !== HANDED_OVER) return after(from, co, plaited);
    const entered = from.pc;
    const since = isCopy ? now() : 0;
    asksBack = false;
    const result = (isCopy ? code.reentry! : isStuck ? E.interpret : code.general)(fn, self, args, newTarget, from);
    if (result !== HANDED_OVER) return after(from, co, result);
    isStuck = !isCopy || (isAsked() && (takesSample(fn, from) || E.sample.isOn));
    isCopy = !isCopy && asksBack;
    if (isStuck) continue;
    lookAt(fn, from);
    const hasPlaits = E.isTiered && E.mayBePlaited(code), stayed = now() - since, isInVain = stayed < (hasPlaits ? IN_VAIN_BESIDE_PLAITS : IN_VAIN);
    code.laps = Math.max(code.laps - Math.trunc(stayed / FOR_A_LAP), 0) >>> 0;
    code.patience = from.pc === entered || isInVain ? Math.min(code.patience * 2 + 1, 4096) : 0;
    code.wait = code.patience;
    if (code.patience < 7 || !E.isTiered || (from.pc !== entered && !hasPlaits)) continue;
    if (code.refusedAt !== entered) code.unasked = 1;
    code.refusedAt = entered;
    code.wait = 0;
    if ((code.laps = (code.laps + 1) >>> 0) * 256 >= E.MUCH_FOR_A_GENERAL) outgrow(code);
  }
}

function passBy(code: E.Code): void {
  "use noinline";
  const top = vm.top;
  E.setTop(top + code.registers);
  E.passBy(code);
  E.setTop(top);
}

function outgrow(code: E.Code): void {
  const top = vm.top;
  E.setTop(top + code.registers);
  E.outgrowsGeneral(code);
  E.setTop(top);
}

function pieceAt(cuts: u32[], pc: u32): int {
  let low = -1;
  for (let high = cuts.length; high - low > 1; ) {
    const middle = (low + high) >> 1;
    if (cuts[middle] <= pc) low = middle;
    else high = middle;
  }
  return low;
}

/** Until one cannot go on with what is its own. */
export function inPieces(fn: Closure, self: JS, args: Args, newTarget: JSObject | undefined, co: Resumable | null): JS {
  const code = fn.code;
  const top = vm.top;
  if (top + code.registers > E.ready) E.makeReady(top + code.registers);
  for (let last = -1; ; ) {
    const i = pieceAt(code.cuts, co!.pc - 1);
    const piece = i === last || i < 0 ? null : code.pieces[i];
    if (piece === null) return HANDED_OVER;
    code.arrivals = (code.arrivals - 1) >>> 0;
    const result = piece(fn, self, args, newTarget, co);
    E.setTop(top);
    if (result !== HANDED_OVER) return result;
    last = i;
  }
}

/** The arguments are at the top of the stack, and then the registers. */
export function handOverWith(fn: Closure, self: JS, count: u32, newTarget: JSObject | undefined, co: Resumable | null, scope: Scope, pc: u32): JS {
  "use noinline";
  const base = vm.top;
  E.setTop(base + count);
  const result = goOn(fn, self, new Args(base, count), newTarget, co, scope, pc, false);
  E.setTop(base);
  return result;
}

export function handOverFrom(from: Stack, fn: Closure, self: JS, newTarget: JSObject | undefined, co: Resumable | null, scope: Scope, pc: u32): JS {
  "use noinline";
  const count = Math.min(fn.code.registers + 2, from.length);
  copyFixed(stack, vm.top, from, 0, count);
  for (let i = 0; i < count; i++) from[i] = undefined;
  return handOverWith(fn, self, 0, newTarget, co, scope, pc);
}

/** Nothing has been done yet. */
export function handOverAtOnce(fn: Closure, self: JS, args: Args, newTarget: JSObject | undefined, co: Resumable | null): JS {
  "use noinline";
  const given = Math.min(args.length, fn.code.parameters), top = vm.top;
  copyFixed(stack, top, stack, args.base, given);
  for (let i = given; i < fn.code.locals; i++) stack[top + i] = undefined;
  return handOver(fn, self, args, newTarget, co, fn.scope, 0, false);
}

export function awaitFor(value: JS, then: Reaction): void {
  if (!(value instanceof JSObject)) return E.enqueue(E.inThisContext(then), value, false);
  if (value instanceof JSPromise && value.isPristine()) return value.react(then);
  let failure: JS = undefined;
  const before = E.asyncContext.current;
  const promise = attempt<JSPromise | null>(
    () => E.toRelay(value),
    thrown => {
      failure = thrown;
      return null;
    },
  );
  const entered = E.asyncContext.current;
  E.asyncContext.current = before;
  if (promise !== null) promise.react(then);
  else then.failedAtOnce(failure);
  if (entered !== before) E.asyncContext.current = entered;
}

/** A primitive, or the promise to wait for. */
export function toAwaited(value: JS, depth: u32): JS {
  "use inline";
  if (!(value instanceof JSObject) || (value instanceof JSPromise && value.isPristine())) return value;
  return isWaitedFor(value, depth) ? value : relayFor(value);
}

function relayFor(value: JSObject): JSPromise {
  "use noinline";
  const before = E.asyncContext.current;
  const promise = E.toRelay(value);
  E.stayIn(before);
  return promise;
}

/** As far as the program can tell, by what runs at that depth. */
const isWaitedFor = (value: JS, depth: u32): boolean => depth < E.wentOnAt && value instanceof JSPromise;

/** `value`: for a function, what `toAwaited` has given. */
export function waitFor(value: JS, then: Resumable, depth: u32): void {
  "use noinline";
  E.recallContext(depth, value);
  if (then.owner !== null && !isWaitedFor(value, depth)) return awaitFor(value, then);
  if (value instanceof JSPromise) value.react(then);
  else E.enqueue(E.inThisContext(then), value, false);
  const entered = E.takeEntered();
  if (entered !== EMPTY) E.asyncContext.current = entered;
}

/** See `isHeir`. */
const OF_GENERATORS = 0x20000000;

/** What has this shape and is a generator is its own iterator and has the `next` that it came with. */
export function isKnownAsPlain(shape: E.Shape): boolean {
  "use inline";
  return shape.typedEpoch === (E.epochs.protos + OF_GENERATORS) >>> 0;
}

export function isOfPlainGenerators(shape: E.Shape): boolean {
  "use inline";
  return isKnownAsPlain(shape) || examine(shape);
}

function examine(shape: E.Shape): boolean {
  "use noinline";
  "use repeatable";
  const between = shape.proto;
  if (shape.count > 0 || shape.isDict || !(between instanceof E.PlainObject)) return false;
  // All that it has is the shape of what inherits from it.
  if (between.shape.count !== 1 || between.shape.proto !== realm.generatorProto || !realm.iteratorMethods.areIntact()) return false;
  shape.typedEpoch = (E.epochs.protos + OF_GENERATORS) >>> 0;
  return true;
}

export function canRunAtOnce(f: JS): boolean {
  "use inline";
  return f instanceof Closure && f.code.neverYields && f.realm === realm && isOfPlainGenerators(f.usualShape());
}

export class GeneratorObject extends NativeIterator {
  putOff: E.Rare | null = null;

  constructor(
    shape: E.Shape,
    /** Null once it is done. */
    private co: Resumable | null,
  ) {
    "use open";
    super(E.Steps.Generator, shape);
  }

  getProto(): JSObject | null {
    this.putOff?.protoOfGenerators(Kind.Generator);
    this.putOff = null;
    return super.getProto();
  }

  setProto(proto: JSObject | null): boolean {
    this.getProto();
    return super.setProto(proto);
  }

  iteratesPlainly(): boolean {
    "use inline";
    return isOfPlainGenerators(this.ownShape);
  }

  private goOn(co: Resumable, mode: Mode, value: JS): JS {
    "use inline";
    try {
      return !isSpecialized() && mode === Mode.Next && E.goesOnStraight(co) ? E.resumeStraight(co, value) : co.resume(mode, value);
    } finally {
      if (co.how === Suspension.None && !E.ending.isOn) this.co = null;
    }
  }

  /** For who resumes it by himself, and says `hasStopped` then. Null unless a plait goes on. */
  begin(): Resumable | null {
    "use inline";
    const co = this.co;
    if (co === null || co.gate === 0 || co.how === Suspension.None) {
      rarely();
      return null;
    }
    co.how = Suspension.None;
    return co;
  }

  hasStopped(): void {
    "use inline";
    const co = this.co;
    if (co === null) return rarely();
    if (co.how !== Suspension.None) return;
    rarely();
    if (!E.ending.isOn) this.co = null;
  }

  hasYielded(): boolean {
    "use inline";
    const co = this.co;
    return co !== null && co.how === Suspension.Yield;
  }

  /** What it yields or returns. */
  private run(mode: Mode, value: JS): JS {
    "use noinline";
    if (this.co?.how === Suspension.None) E.throwType("Generator is executing");
    if (mode !== Mode.Next && (this.co?.how === Suspension.InitialYield || (mode === Mode.Return && this.co?.onlyReturns() === true))) this.co = null;
    const co = this.co;
    if (co !== null) return this.goOn(co, mode, value);
    if (mode === Mode.Throw) throw value;
    return mode === Mode.Return ? value : undefined;
  }

  advance(value: JS): JS {
    "use open";
    const co = this.co;
    if (co !== null && co.how !== Suspension.None) return this.goOn(co, Mode.Next, value);
    E.noteUnusual();
    return this.run(Mode.Next, value);
  }

  /** Its plait has been left. */
  goOnWithout(): JS {
    try {
      return E.goOnWithout(this.co!);
    } finally {
      this.hasStopped();
    }
  }

  goOnFrom(args: Args, scope: Scope, pc: u32): JS {
    const co = this.co!;
    try {
      return takeOver(co.fn, co.self, args, undefined, scope, pc, co);
    } finally {
      this.hasStopped();
    }
  }

  /** If nothing is there to notice that it is given up */
  needsNoClosing(): boolean {
    const co = this.co;
    if (!isOfPlainGenerators(this.ownShape) || !realm.returnOfGenerators.areIntact()) return false;
    if (co !== null && co.how !== Suspension.InitialYield && !co.onlyReturns()) return false;
    this.co = null;
    return true;
  }

  isDone(): boolean {
    "use inline";
    return this.co === null;
  }

  passesOn(): boolean {
    "use inline";
    const co = this.co;
    if (co === null) return rarely(), false;
    if (co.how !== Suspension.YieldResult) return false;
    E.noteUnusual();
    return true;
  }

  /** What it has just been resumed for is run by this. */
  codeToRun(): E.Code | null {
    return this.co?.fn.code ?? null;
  }

  next(value: JS): JS {
    "use inline";
    const result = this.advance(value);
    return this.passesOn() ? result : resultObject(result, this.co === null);
  }

  resume(mode: Mode, value: JS): JS {
    const result = this.run(mode, value);
    return this.passesOn() ? result : resultObject(result, this.co === null);
  }

  step(): JS | Empty {
    "use open";
    const result = this.advance(undefined);
    return this.passesOn() ? E.valueOfResult(result as JSObject) : this.co === null ? EMPTY : result;
  }

  drain(into: E.JSArray): void {
    makeRoom(into.elems, 8);
    for (let v = this.step(); v !== EMPTY; v = this.step()) into.push(v);
  }

  skip(): boolean {
    const result = this.run(Mode.Next, undefined);
    return this.passesOn() ? !E.toBoolean(E.getV(result, "done")) : this.co !== null;
  }
}

/** Null unless `it` goes by the `next` of generators. */
export function generatorIn(it: JS): GeneratorObject | null {
  "use inline";
  if (!(it instanceof E.NativeIter)) return null;
  const source = it.source;
  return source instanceof GeneratorObject ? source : null;
}

class Request {
  next: Request | null = null;
  constructor(
    readonly mode: Mode,
    readonly value: JS,
    readonly promise: JSPromise,
    /** By `for await` or `yield*` */
    readonly isDriven: boolean,
  ) {}
}

class AwaitedReturn extends Reaction {
  constructor(readonly generator: AsyncGenerator) {
    super();
  }

  settled(value: JS, rejected: boolean): void {
    this.generator.stopped(value, rejected);
  }
}

/** It has not waited, and others must not be answered first. */
class StoppedEarly extends Reaction {
  constructor(
    private readonly generator: AsyncGenerator,
    private readonly value: JS,
    private readonly threw: boolean,
  ) {
    super();
  }

  settled(): void {
    this.generator.stopped(this.value, this.threw);
  }
}

export class AsyncGenerator extends Loose {
  putOff: E.Rare | null = null;
  private first: Request | null = null;
  private last: Request | null = null;
  /** The first request is being seen to. */
  private busy = false;
  private serving = false;
  /** The depth of who has yet to wait for the first request, or -1 */
  private askedAt = -1;
  private readonly realm: E.Realm;

  constructor(
    shape: E.Shape,
    private co: Resumable | null,
  ) {
    super(shape);
    this.realm = co!.fn.realm;
  }

  getProto(): JSObject | null {
    this.putOff?.protoOfGenerators(Kind.AsyncGenerator);
    this.putOff = null;
    return super.getProto();
  }

  setProto(proto: JSObject | null): boolean {
    this.getProto();
    return super.setProto(proto);
  }

  /** `isJob`: what is returned is awaited at once by what is a job. */
  request(mode: Mode, value: JS, isJob: boolean, isDriven: boolean): JSPromise {
    const promise = E.newPromise();
    if (!this.busy && mode !== Mode.Next && this.co?.how === Suspension.InitialYield) this.co = null;
    if (!this.busy && this.co === null && mode !== Mode.Return) {
      this.settle(promise, mode === Mode.Throw ? value : undefined, mode === Mode.Throw);
      return promise;
    }
    const made = new Request(mode, value, promise, isDriven);
    if (this.first === null) this.first = made;
    else this.last!.next = made;
    this.last = made;
    const isEarly = isJob && this.first === made;
    if (isEarly) this.askedAt = vm.depth;
    this.serve(isEarly);
    if (isEarly) this.askedAt = -1;
    return promise;
  }

  private serve(isJob: boolean): void {
    if (this.serving) return;
    this.serving = true;
    for (let next = this.first; next !== null && !this.busy; next = this.first) {
      const co = this.co;
      this.busy = true;
      if (co !== null) co.drive(next.mode, next.value, isJob && next.next === null);
      else if (next.mode === Mode.Return) awaitFor(next.value, new AwaitedReturn(this));
      else this.stopped(next.mode === Mode.Throw ? next.value : undefined, next.mode === Mode.Throw);
    }
    this.serving = false;
  }

  /** It has yielded, returned or thrown. */
  stopped(value: JS, threw: boolean): void {
    if (this.askedAt >= 0 && E.wentOnAt > this.askedAt && this.first!.next !== null) return awaitFor(undefined, new StoppedEarly(this, value, threw));
    if (threw || this.co?.how === Suspension.None) this.co = null;
    const answered = this.first!;
    this.first = answered.next;
    if (answered.isDriven) answered.promise.passContext();
    this.settle(answered.promise, value, threw);
    this.busy = false;
    this.serve(false);
  }

  private settle(promise: JSPromise, value: JS, threw: boolean): void {
    const before = realm;
    E.setRealm(this.realm);
    if (threw) promise.rejectAsTold(value);
    else promise.resolve(resultObject(value, this.co === null));
    E.setRealm(before);
  }
}

function shapeOfGenerator(fn: Closure): E.Shape {
  const shape = fn.instanceShape();
  if (shape !== fn.realm.objectShape || fn.getProp("prototype") instanceof JSObject) return shape;
  return E.rootShape(fn.code.kind === Kind.Generator ? fn.realm.generatorProto : fn.realm.asyncGeneratorProto);
}

/** Its shape may not tell what it inherits from. */
export function isGenerator(o: JSObject): boolean {
  "use inline";
  return o instanceof GeneratorObject || o instanceof AsyncGenerator;
}

function generatorWith(shape: E.Shape, co: Resumable, kind: Kind): GeneratorObject | AsyncGenerator {
  "use inline";
  return kind === Kind.Generator ? new GeneratorObject(shape, co) : (co.owner = new AsyncGenerator(shape, co));
}

/** Many a function is made for one call. */
function unusualGenerator(fn: Closure, co: Resumable, kind: Kind): JSObject {
  "use noinline";
  if (isSpecialized() || E.watching.isOn || E.imaging.isOn || E.hasCopies() || !fn.mayPutOffPrototype()) return generatorWith(shapeOfGenerator(fn), co, kind);
  const { generatorProto, asyncGeneratorProto, shapesWithoutProto } = fn.realm;
  const above = kind === Kind.Generator ? generatorProto : asyncGeneratorProto;
  const made = generatorWith((shapesWithoutProto[kind] ??= E.rootShape(new E.PlainObject(E.rootShape(above), 2))), co, kind);
  made.putOff = fn.putOffPrototype(made);
  return made;
}

export function newGenerator(fn: Closure, co: Resumable, kind: Kind): JSObject {
  "use inline";
  const shape = fn.usualShape();
  if (shape !== E.NO_SHAPE) return generatorWith(shape, co, kind);
  E.noteUnusual();
  return unusualGenerator(fn, co, kind);
}

class AsyncFromSync extends Loose {
  constructor(
    readonly sync: Iter,
    readonly isDriven: boolean,
  ) {
    super(E.rootShape(realm.asyncFromSyncProto));
  }
}

export function asyncFromSync(sync: Iter, isDriven = false): Iter {
  return E.iterDirect(new AsyncFromSync(sync, isDriven));
}

/** For `for await` and `yield*` over `v` */
export function driven(v: JS, it: Iter): Iter {
  return it.iterator === v && it.next === realm.asyncNext && v instanceof AsyncGenerator ? new Iter(v, realm.drivenNext) : it;
}

class Unwrapping extends Reaction {
  constructor(
    private readonly promise: JSPromise,
    private readonly done: boolean,
    private readonly toClose: Iter | null,
    private readonly isDriven: boolean,
  ) {
    super();
  }

  holdsUp(): JS {
    return this.promise;
  }

  settled(value: JS, rejected: boolean): void {
    if (rejected) this.toClose?.closeQuietly();
    if (this.isDriven) this.promise.passContext();
    if (rejected) this.promise.reject(value);
    else this.promise.resolve(resultObject(value, this.done));
  }
}

function continuation(sync: Iter, promise: JSPromise, result: JS, closes: boolean, isDriven = false): void {
  const o = E.expectResult(result);
  const done = E.toBoolean(o.getProp("done"));
  awaitFor(o.getProp("value"), new Unwrapping(promise, done, closes && !done ? sync : null, isDriven));
}

/** `isJob`: as for `request` */
function stepNatively(sync: E.NativeIter, promise: JSPromise, isJob: boolean, isDriven: boolean): void {
  const step = sync.source.step();
  const value = step === EMPTY ? undefined : step;
  if (isJob && !(value instanceof JSObject) && E.isLastJob()) promise.resolve(resultObject(value, step === EMPTY));
  else awaitFor(value, new Unwrapping(promise, step === EMPTY, step === EMPTY ? null : sync, isDriven));
}

function asyncStep(self: JS, step: (sync: Iter, promise: JSPromise) => void): JS {
  const promise = E.newPromise();
  attempt(
    () => step((self as AsyncFromSync).sync, promise),
    thrown => promise.reject(thrown),
  );
  return promise;
}

function installAsyncFromSync(proto: JSObject): void {
  E.method(proto, "next", 1, (self, args) => {
    const isJob = isAwaited(proto.slot(0)), isDriven = (self as AsyncFromSync).isDriven;
    return asyncStep(self, (sync, promise) => {
      if (sync instanceof E.NativeIter && sync.source.steps !== E.Steps.Generator) return stepNatively(sync, promise, isJob, isDriven);
      E.callableOr("Iterator method is not callable.", sync.next);
      continuation(sync, promise, args.length > 0 ? E.call1(sync.next, sync.iterator, args.at(0)) : E.call0(sync.next, sync.iterator), true, isDriven);
    });
  });
  E.method(proto, "return", 1, (self, args) =>
    asyncStep(self, (sync, promise) => {
      const method = E.methodOr("Iterator method is not callable.", sync.iterator, "return");
      if (method === undefined) promise.resolve(resultObject(args.at(0), true));
      else continuation(sync, promise, E.callWith(method, sync.iterator, args.toArray().slice(0, 1)), false);
    }),
  );
  E.method(proto, "throw", 1, (self, args) =>
    asyncStep(self, (sync, promise) => {
      const method = E.methodOr("Iterator method is not callable.", sync.iterator, "throw");
      if (method !== undefined) return continuation(sync, promise, E.callWith(method, sync.iterator, args.toArray().slice(0, 1)), true);
      const close = E.methodOr("Iterator return method is not callable.", sync.iterator, "return");
      if (close !== undefined) E.expectResult(E.call0(close, sync.iterator));
      E.throwType("Iterator does not provide a throw method.");
    }),
  );
}

function functionKind(name: string, prefix: string, kind: Kind, instances: JSObject | null): void {
  const proto = realm.intrinsic(name + ".prototype");
  const c: JSObject = E.constructor(name, 1, proto, (self, args, newTarget) =>
    E.createFunction(prefix, kind, args, newTarget ?? realm.intrinsic(name)),
  );
  c.setProto(realm.intrinsic("Function"));
  proto.setFlags(proto.shape.find("constructor"), E.P.Configurable);
  if (instances !== null) {
    proto.append("prototype", instances, E.P.Configurable);
    instances.append("constructor", proto, E.P.Configurable);
  }
  E.tag(proto, name);
}

/** `step` is given the mode and the value. */
export class GeneratorOfGuest extends Loose {
  constructor(
    shape: E.Shape,
    readonly step: JSObject,
  ) {
    super(shape);
  }
}

function resumeOther(self: JS, mode: Mode, value: JS): JS {
  if (!(self instanceof GeneratorOfGuest)) E.throwType("|this| should be a generator");
  return E.call2(self.step, self, mode as number, value);
}

function requester(name: Atom, mode: Mode): JSObject {
  return E.method(realm.asyncGeneratorProto, name, 1, (self, args) => {
    const isJob = mode === Mode.Next && isAwaited(realm.asyncNext);
    if (self instanceof AsyncGenerator) return self.request(mode, args.at(0), isJob, false);
    const promise = E.newPromise();
    promise.reject(realm.newError(realm.typeErrorProto, "|this| should be an async generator"));
    return promise;
  });
}

export function installGenerators(): void {
  functionKind("GeneratorFunction", "function*", Kind.Generator, realm.generatorProto);
  functionKind("AsyncFunction", "async function", Kind.Async, null);
  functionKind("AsyncGeneratorFunction", "async function*", Kind.AsyncGenerator, realm.asyncGeneratorProto);
  E.method(realm.generatorProto, "next", 1, (self, args) => (self instanceof GeneratorObject ? self.next(args.at(0)) : resumeOther(self, Mode.Next, args.at(0))));
  E.method(realm.generatorProto, "return", 1, (self, args) => (self instanceof GeneratorObject ? self.resume(Mode.Return, args.at(0)) : resumeOther(self, Mode.Return, args.at(0))));
  realm.returnOfGenerators.add(realm.generatorProto, "return");
  E.method(realm.generatorProto, "throw", 1, (self, args) => (self instanceof GeneratorObject ? self.resume(Mode.Throw, args.at(0)) : resumeOther(self, Mode.Throw, args.at(0))));
  realm.asyncNext = requester("next", Mode.Next);
  realm.drivenNext = E.newNative("next", 1, (self, args) => (self as AsyncGenerator).request(Mode.Next, args.at(0), isAwaited(realm.drivenNext), true));
  requester("return", Mode.Return);
  requester("throw", Mode.Throw);
  E.setNextMethod(E.Steps.Generator, realm.generatorProto);
  E.tag(realm.generatorProto, "Generator");
  E.tag(realm.asyncGeneratorProto, "AsyncGenerator");
  installAsyncFromSync(realm.asyncFromSyncProto);
}
