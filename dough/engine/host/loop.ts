"use dough";
import { isMainThread } from "node:worker_threads";
import { contact, excused, nanoseconds, u64, whenResumed, wipeNativeStack, wrapU64 } from "dough";
import { carryOut, countOfTasks, currentOwner, Except, hasTasks, Leaves, loop, Possession, rightAfter, runTasks, soon, takeTurn, Task, wait } from "../../bun/net/poller.ts";
import type { Owner } from "../../bun/net/poller.ts";
import { clock } from "../builtins/date.ts";
import { registeredSymbol } from "../builtins/symbol.ts";
import * as E from "../index.ts";
import { Args, JSObject, Loose, realm } from "../index.ts";
import type { JS } from "../index.ts";
import { origin } from "./clocks.ts";
import type { Printer } from "./inspect.ts";
import { Printable } from "./printable.ts";
import { callback, errorWithCode, expose, integer } from "./system.ts";
import { eachGlobal, former, withGlobal } from "./renewal.ts";

function kept(args: Args): JS[] | null {
  return args.length === 0 ? null : args.toArray();
}

export class Call {
  protected readonly context: JS = E.asyncContext.current;
  /** What it throws goes there, and is not reported. */
  catcher: E.JSArray | null = null;
  constructor(
    public f: JS,
    private values: JS[] | null = null,
  ) {}

  outlastsScripts(): boolean {
    return false;
  }

  forget(): void {
    this.f = undefined;
    this.values = null;
  }

  run(self: JS): void {
    const values = this.values;
    E.asyncContext.current = this.context;
    E.attempt(
      () => void (values === null ? E.call0(this.f, self) : E.callWith(this.f, self, values)),
      thrown => (this.catcher === null ? ((hasThrown = true), E.placeLate(thrown), E.launch(thrown), E.host.report(thrown)) : void this.catcher.elems.push(thrown)),
    );
  }
}

let hasThrown = false;

/** `f` is a function for up to two arguments, or else a `Call` or a `Task`. */
class Tick implements Value {
  constructor(
    readonly f: JS,
    readonly count: u32,
    readonly a: JS,
    readonly b: JS,
    readonly context: JS,
  ) {}
}

export class Ticks {
  readonly all: Tick[] = [];
  next: Ticks | null = null;
}

/** Empty only if none is waiting */
let ticks = new Ticks();
let lastTicks = ticks;
let nextTick = 0;
/** It says whether it has seen to the tick. */
let tickHook: JS = undefined;

let isQueueOpen = false;
let ownProcess: JSObject | null = null;
let exiting = new E.Cache("_exiting");
let wasAskedFor = false;
withGlobal(() => void (isQueueOpen = false));
eachGlobal<boolean>(it => former(wasAskedFor, (wasAskedFor = it)), () => false);
eachGlobal<JSObject | null>(it => former(ownProcess, (ownProcess = it)), () => null);
eachGlobal<E.Cache>(it => former(exiting, (exiting = it)), () => new E.Cache("_exiting"));

/** The first ticks do not wait for all jobs. */
function openQueue(): void {
  if (isQueueOpen) return;
  isQueueOpen = true;
  E.interlude.todo = runTicksAndJobs;
  E.interlude.beforeJobs = runAllTicks;
  E.holdUp(E.Hold.Interlude);
}

function queue(f: JS, count: u32, a: JS, b: JS, context: JS): void {
  "use inline";
  openQueue();
  if (lastTicks.all.length === 1024) lastTicks = lastTicks.next = new Ticks();
  lastTicks.all.push(new Tick(f, count, a, b, context));
}

function isExiting(): boolean {
  "use inline";
  const p = ownProcess;
  if (p instanceof E.Loose && p.ownShape === exiting.own && p.slots[exiting.slot] === false) return false;
  return p !== null && E.toBoolean(E.getCached(p, exiting));
}

function forgetPastTicks(): void {
  const past = ticks;
  nextTick = 0;
  ticks = past.next ?? past;
  past.next = null;
  past.all.length = 0;
}

export function onNextTick(task: Task): void {
  queue(task, 3, undefined, undefined, E.asyncContext.current);
}

/** By what a script has put in the place of `process.nextTick`, if that had not been asked for before */
export function callOnNextTick(f: JS, value: JS): void {
  const how = wasAskedFor ? undefined : E.getV(realm.global.getProp("process"), "nextTick");
  if (wasAskedFor || !E.isCallable(how)) queue(f, 1, value, undefined, E.asyncContext.current);
  else E.call2(how, undefined, f, value);
}

function runTicks(): void {
  while (nextTick < ticks.all.length) {
    const { f, count, a, b, context } = ticks.all[nextTick++];
    if (nextTick === ticks.all.length) forgetPastTicks();
    E.asyncContext.current = context;
    if (count === 0) E.call0(f, undefined);
    else if (count === 1) E.call1(f, undefined, a);
    else if (count === 2) E.call2(f, undefined, a, b);
    else if (f instanceof Task) f.run();
    else if (f instanceof Call) f.run(undefined);
  }
}

const deferred: Task[] = [];

/** When the jobs have been run */
export function afterJobs(task: Task): void {
  deferred.push(task);
}

function runAllTicks(): void {
  while (ticks.all.length > 0) E.attempt(runTicks, thrown => E.host.report(thrown));
}

/** What has to wait until no script is running */
export const owed = { end: null as (() => void) | null };

function runTicksAndJobs(): void {
  if (owed.end !== null && E.vm.depth === 0) owed.end();
  E.bottom.isTicks = ticks.all.length > 0;
  runAllTicks();
  E.drainJobs();
  E.bottom.isTicks = false;
}

/** What they ask for meanwhile waits for the next time. */
export function runDeferred(): void {
  if (deferred.length > 0) for (const task of deferred.splice(0)) task.run();
}

function settleOrThrow(reports: boolean): boolean {
  do {
    runTicksAndJobs();
    if (ticks.all.length === 0) E.runJobs(reports);
  } while (ticks.all.length > 0);
  return true;
}

let hasScripts = false;
const mayHaveJobs = (): boolean => hasScripts || E.hasJobs();

export const hasTicksOrJobs = (): boolean => ticks.all.length > 0 || E.hasJobs();

/** Runs what is due before the next turn of the loop. */
export function settle(reports: boolean = true): void {
  settleJobs(reports);
  if (loop.driver?.afterJobs() === true) settleJobs(reports);
}

/** Listeners have asked for tasks, which go before their jobs. */
let haveAsked = false;

/** What the listeners leave to be done waits for the end of the next call. */
export function reportRejections(): void {
  if (E.countOfUnreported() === 0) return;
  const before = countOfTasks();
  E.attempt(E.reportUnhandled, thrown => E.host.report(thrown));
  haveAsked ||= countOfTasks() > before;
  wipeNativeStack();
}

function settleThenReport(): void {
  settle(false);
  reportRejections();
}

function settleJobs(reports: boolean): void {
  for (let isFirst = true; ; isFirst = false) {
    while (mayHaveJobs() && !E.attempt(() => settleOrThrow(reports), thrown => (E.host.report(thrown), false)));
    if (deferred.length === 0 || !isFirst) return E.endFlight(), E.forgetThrown();
    runDeferred();
  }
}

/** How many calls of scripts are under way since the loop has begun to wait. */
let entered = 1;

export function enter(): void {
  entered++;
}

export function leave(): void {
  entered--;
}

/** What it settles by way of the host is followed up at once. */
export function outsideOfLoop(run: () => JS): JS {
  const before = entered;
  entered = 0;
  try {
    return run();
  } finally {
    entered = before;
  }
}

/** The next test or hook does not wait for other callbacks. It says whether there was one. */
export const steps = { take: null as (() => boolean) | null };

function takeSteps(): void {
  for (; E.vm.depth === 0; settle(false)) {
    entered = 0;
    E.asyncContext.current = undefined;
    const hasTaken = steps.take?.() === true;
    entered = 1;
    if (!hasTaken) return;
  }
}

/** `settle`, unless a script is in the middle of something. Rejections wait for the loop to come round. */
export function checkpoint(): void {
  if (entered !== 0) return;
  const context = loop.owners === null ? undefined : E.asyncContext.current;
  entered = 1;
  if (!mayHaveJobs()) runDeferred();
  if (mayHaveJobs()) E.attempt(() => settle(false), thrown => E.host.report(thrown));
  if (steps.take !== null) E.attempt(takeSteps, thrown => E.host.report(thrown));
  entered = 0;
  E.asyncContext.current = context;
}

/** Just ticks and jobs */
export function drain(): void {
  if (entered !== 0) return;
  const context = loop.owners === null ? undefined : E.asyncContext.current;
  entered = 1;
  for (drainNow(); deferred.length > 0; drainNow()) runDeferred();
  entered = 0;
  E.asyncContext.current = context;
}

export function drainNow(): void {
  do E.attempt(runTicksAndJobs, thrown => E.host.report(thrown));
  while (ticks.all.length > 0);
}

class Posted extends Task {
  constructor(readonly f: JS) {
    super();
  }

  run(): void {
    enter();
    E.attempt(
      () => void E.call0(this.f, undefined),
      thrown => E.host.report(thrown),
    );
    leave();
  }
}

class Checkpoint extends Task {
  run(): void {
    checkpoint();
  }
}
loop.afterEvent = new Checkpoint();

class Reporting extends Task {
  run(): void {
    reportRejections();
  }
}

loop.afterRound = new Reporting();

class Excess extends Task {
  run(): void {
    E.host.report(E.asThrown(new RangeError("Out of memory")));
  }
}

loop.afterExcess = new Excess();

let lastId: int = 0;
/** How many of those that wait keep the process alive. */
let alive = 0;
let aliveFakes = 0;

const fakeClock = { isOn: false, now: 0 as number, era: 0, hasTimeouts: false, isForLibraries: false };

class Claim extends Possession {
  timer: Timer | null = null;

  abandon(): void {
    clear(this.timer, this.timer!.isImmediate);
  }
}

class Timer extends Printable {
  readonly id: int = ++lastId;
  /** Null if it belongs to the program itself */
  readonly claim: Claim | null = currentOwner() === null ? null : new Claim();
  /** 0 if it does not wait. */
  turn = 0;
  due: number = 0;
  place = 0;
  isReferenced = true;
  isCleared = false;
  isRunning = false;
  isDueWhenIdle = false;
  repeats = false;
  /** A script knows its number. */
  isNumbered = false;
  /** No script has set it. */
  isInner = false;
  started: JS = 0;
  idleTimeout: JS;
  repeat: JS = null;
  /** It goes by the clock of the tests. */
  isFake = false;
  readonly era: int = fakeClock.era;

  constructor(
    shape: E.Shape,
    readonly todo: Call,
    readonly isImmediate: boolean,
    public delay: number,
  ) {
    super(shape);
    this.idleTimeout = delay;
  }

  print(to: Printer): void {
    const name = this.isImmediate ? "Immediate" : "Timeout";
    const digits = String(this.id).length;
    to.column += name.length + 5 + digits + (E.toBoolean(this.repeat) ? 8 + digits : 0);
    to.pretty("<r><blue>" + name + "<r> <d>(#<yellow>" + this.id + "<r><d>" + (E.toBoolean(this.repeat) ? ", repeats)<r>" : ")<r>"));
  }

  get heap(): Heap | null {
    return this.turn === 0 ? null : this.isFake ? fakeHeap : this.isImmediate ? null : heap;
  }

  stop(): void {
    this.heap?.remove(this);
    if (this.turn !== 0 && this.isReferenced) this.count(-1);
    this.turn = 0;
    this.claim?.delist();
  }

  count(more: int): void {
    if (this.isFake) aliveFakes += more;
    else alive += more;
  }

  get isLive(): boolean {
    return this.turn !== 0 || (this.isRunning && !this.isCleared);
  }

  get mayStart(): boolean {
    return !(this.repeats && this.repeat === null) && this.idleTimeout !== -1;
  }

  /** Among those that are due at the same time */
  get rank(): number {
    return this.isImmediate ? this.turn - 2 ** 52 : this.turn;
  }

  reference(yes: boolean): void {
    if (this.turn !== 0 && yes !== this.isReferenced) this.count(yes ? 1 : -1);
    this.isReferenced = yes;
  }
}

class Heap {
  /** Null where one has been taken out */
  private readonly timers: (Timer | null)[] = [];
  /** What the places go by. A timer may have been put off since. */
  private readonly dues: number[] = [];
  private readonly ranks: number[] = [];
  /** As long as they have come in order, the first one is here, and nothing has to be moved. Else -1. */
  private head = 0;
  count = 0;

  get all(): Timer[] {
    const all: Timer[] = [];
    for (const t of this.timers) if (t !== null) all.push(t);
    return all;
  }

  some(is: (t: Timer) => boolean): boolean {
    return this.timers.some(t => t !== null && is(t));
  }

  dueOf(t: Timer): number {
    return this.dues[t.place];
  }

  putOff(ms: number): void {
    for (let i = 0; i < this.dues.length; i++) this.dues[i] += ms;
  }

  private put(t: Timer | null, due: number, rank: number, at: int): void {
    this.timers[at] = t;
    this.dues[at] = due;
    this.ranks[at] = rank;
    if (t !== null) t.place = at;
  }

  private move(from: int, to: int): void {
    this.put(this.timers[from], this.dues[from], this.ranks[from], to);
  }

  private precedes(at: int, due: number, rank: number): boolean {
    return this.dues[at] !== due ? this.dues[at] < due : this.ranks[at] < rank;
  }

  private rise(t: Timer, due: number, rank: number, from: int): void {
    let at = from;
    for (; at > 0 && !this.precedes((at - 1) >> 1, due, rank); at = (at - 1) >> 1) this.move((at - 1) >> 1, at);
    this.put(t, due, rank, at);
  }

  private sink(t: Timer | null, due: number, rank: number): void {
    const { length } = this.timers;
    let at = 0;
    for (let child = 1; child < length; child = 2 * at + 1) {
      if (child + 1 < length && this.precedes(child + 1, this.dues[child], this.ranks[child])) child++;
      if (!this.precedes(child, due, rank)) break;
      this.move(child, at);
      at = child;
    }
    this.put(t, due, rank, at);
  }

  private cut(length: int): void {
    this.timers.length = this.dues.length = this.ranks.length = length;
  }

  private dropFirst(): void {
    const last = this.timers.length - 1, t = this.timers[last], due = this.dues[last], rank = this.ranks[last];
    this.cut(last);
    if (last > 0) this.sink(t, due, rank);
  }

  private closeGaps(): void {
    let kept = 0;
    for (let i = 0; i < this.timers.length; i++) {
      const t = this.timers[i];
      if (t !== null) this.rise(t, this.dues[i], this.ranks[i], kept++);
    }
    this.cut(kept);
    this.head = Math.min(this.head, 0);
  }

  add(t: Timer): void {
    const due = Math.floor(t.due), rank = t.rank, last = this.timers.length - 1;
    if (this.head >= 0 && last >= this.head && !this.precedes(last, due, rank)) {
      if (this.head > 0) this.closeGaps();
      this.head = -1;
    }
    this.count++;
    this.dues.push(due);
    this.ranks.push(rank);
    t.place = this.timers.push(t) - 1;
    if (this.head < 0) this.rise(t, due, rank, t.place);
  }

  remove(t: Timer): void {
    this.timers[t.place] = null;
    if (--this.count === 0) this.cut((this.head = 0));
    else if (t.place === this.timers.length - 1) this.cut(t.place);
    else if (this.timers.length > 2 * this.count + 32) this.closeGaps();
  }

  firstImmediate(): Timer | null {
    let first: Timer | null = null;
    for (const t of this.timers) if (t !== null && t.isImmediate && (first === null || t.turn < first.turn)) first = t;
    return first;
  }

  first(): Timer | null {
    while (this.count > 0) {
      const at = Math.max(this.head, 0), t = this.timers[at];
      if (t !== null && this.ranks[at] === t.rank) return t;
      if (this.head < 0) t === null ? this.dropFirst() : this.sink(t, Math.floor(t.due), t.rank);
      else if (t === null) this.head++;
      else this.remove(t), this.add(t);
    }
    return null;
  }
}

const heap = new Heap();
const fakeHeap = new Heap();
const immediates: Timer[] = [];
const byId = new Map<int, Timer | null>();
let lastTurn = 0;

/** A map holds on to what it has deleted for a while. */
function forgetId(t: Timer): void {
  if (byId.has(t.id)) byId.set(t.id, null).delete(t.id);
}

let standsStill = false;
/** By how much the clock that scripts are shown for timers is ahead: it is that of the system. */
const leadNow = (): number => Math.round(Number(nanoseconds() / 1000000n) - performance.now());
let lead = excused(leadNow);
whenResumed(() => void (lead = leadNow()));
const leadFor = (t: Timer): number => (t.isFake && fakeClock.isOn ? 0 : lead);

function timeInImage(): number {
  if (standsStill) return 0;
  standsStill = true;
  E.deed(() => {
    const now = performance.now();
    for (const t of heap.all) (t.started = Math.floor(now) + leadNow()), (t.due += Math.ceil(now));
    heap.putOff(Math.ceil(now));
    return undefined;
  });
  return 0;
}

function timeFor(t: Timer): number {
  return t.isFake && fakeClock.isOn ? fakeClock.now : t.isImmediate ? 0 : E.imaging.isOn ? timeInImage() : performance.now() + loop.skipped;
}

function start(t: Timer): void {
  const now = timeFor(t);
  t.started = Math.floor(now) + leadFor(t);
  schedule(t, now);
}

function schedule(t: Timer, now: number): void {
  if (t.isFake && t.era !== fakeClock.era) return;
  if (t.claim?.isForsaken === true) return void (t.isCleared = true);
  const isFake = t.isFake && fakeClock.isOn;
  const keepsPlace = t.heap === heap && now + t.delay >= heap.dueOf(t);
  if (!keepsPlace) t.stop();
  t.turn = ++lastTurn;
  t.isFake = isFake;
  t.isCleared = false;
  t.due = now + t.delay;
  if (t.isNumbered) byId.set(t.id, t);
  if (keepsPlace) return;
  if (t.isReferenced) t.count(1);
  if (t.claim !== null) (t.claim.timer = t), t.claim.enlist();
  const into = t.heap;
  if (into === null) immediates.push(t);
  else into.add(t);
}

let fired = 0;

/** A timeout that has been given a `_repeat` */
function promote(t: Timer): void {
  const ms = t.repeat;
  if (ms === null || typeof t.idleTimeout !== "number" || t.idleTimeout === -1) return;
  t.idleTimeout = ms;
  t.repeats = true;
  t.isDueWhenIdle = false;
  t.delay = typeof ms !== "number" || ms < 1 || ms > 2147483647 ? 1 : Math.trunc(ms) || 0;
  if (ms !== -1) start(t);
}

function fire(t: Timer): void {
  fired++;
  const isFake = t.isFake;
  t.stop();
  if (!E.toBoolean(t.todo.f)) return void clear(t, false);
  const { repeats } = t;
  const now = repeats ? timeFor(t) : 0;
  const f = t.todo.f;
  t.isRunning = true;
  hasThrown = false;
  if (f instanceof E.JSPromise) pending(f)?.resolve(undefined);
  else (E.bottom.called = f), t.todo.run(t), (E.bottom.called = undefined);
  t.isRunning = false;
  if (!repeats) promote(t);
  else if (!t.isCleared && t.mayStart) schedule(t, now);
  else if (t.turn !== 0) t.reference(false);
  if (t.isImmediate) t.todo.forget(), (t.isCleared = true);
  if (t.turn === 0) forgetId(t);
  if (isFake || (hasThrown && t.isImmediate)) return;
  settle(false);
  if (steps.take !== null && entered === 1) takeSteps();
}

let nextImmediate = 0;

export function runImmediates(): void {
  hasThrown = false;
  for (const last = lastTurn; nextImmediate < immediates.length && immediates[nextImmediate].turn <= last; ) {
    const t = immediates[nextImmediate++];
    if (t.turn === 0) continue;
    if (t.isReferenced || isAlive()) fire(t);
    else t.stop();
  }
  immediates.splice(0, nextImmediate);
  nextImmediate = 0;
  if (hasThrown) settle(false);
}

class Entering extends Task {
  constructor(private readonly todo: Call) {
    super();
  }

  run(): void {
    enter();
    this.todo.run(undefined);
    leave();
  }
}

class Yielded {
  constructor(
    readonly task: Task,
    readonly owner: Owner | null,
  ) {}
}

const yielded: Yielded[] = [];

/** It waits for the immediates. */
export function afterYield(task: Task, owner: Owner | null = currentOwner()): void {
  "use alone";
  "use first";
  yielded.push(new Yielded(task, owner));
}

/** Tests do not wait for a delay of 0 to become one of 1 ms if nothing else is under way. */
export const haste = { isOn: false };

function mayHurry(): boolean {
  return haste.isOn && immediates.length + yielded.length + deferred.length + loop.alive === 0 && !hasTasks();
}

/** Native code throws if a text gets too long. */
function turn(isWanted: () => boolean, deadline: number, isAwaited: boolean): void {
  giveWay();
  const before = entered;
  E.attempt(
    () => turnOnce(isWanted, deadline, isAwaited),
    thrown => ((entered = before), E.host.report(thrown)),
  );
}

function endOfLastWait(): number {
  loop.isEnding = true;
  return performance.now() + (loop.isWoken ? 0 : 100);
}

function turnOnce(isWanted: () => boolean, deadline: number, isAwaited: boolean): void {
  runTasksAndReport();
  if (isAwaited && !isWanted()) return;
  runImmediatesAndYield();
  if (isWanted()) waitAndFire(verdict.hasFailed && !isAwaited ? endOfLastWait() : deadline);
  if (isAwaited) reportRejections();
}

/** What has been posted has had its rounds, and the immediates are next. */
let hadRounds = false;

function runTasksAtTop(except: Except = hadRounds ? Except.WhatIsPosted : Except.Nothing): void {
  const before = entered;
  entered = 0;
  haveAsked = hadRounds = false;
  runTasks(except);
  entered = before;
}

/** The program is run in a turn for tasks. What it has asked of this thread goes before its failures. */
export function endFirstTurn(): void {
  settle(false);
  const { isEarly } = verdict;
  verdict.isEarly = false;
  if (countOfTasks() > 0) runTasksAtTop(Except.WhatIsSoon);
  verdict.isEarly = isEarly;
  settleThenReport();
}

function reportAfterTasks(): void {
  "use noinline";
  reportRejections();
  for (let rounds = 8; haveAsked && rounds > 0; rounds--) runTasksAtTop(), reportRejections();
  settleThenReport();
}

function runTasksAndReport(): void {
  wipeNativeStack();
  const hadTasks = hasTasks();
  runTasksAtTop();
  if (hadTasks) reportAfterTasks();
  else settleThenReport();
  if (lengthy !== null) runLengthy(lengthy);
}

let lengthy: Task | null = null;

/** For a task that glances at the loop: none is left standing behind it. It takes the place of one that is still waiting. */
export function whenFree(task: Task): void {
  lengthy = task;
  takeTurn();
}

function runLengthy(task: Task): void {
  const before = entered;
  lengthy = null;
  entered = 0;
  carryOut(task);
  entered = before;
  reportAfterTasks();
}

let hasDelivered = false;
let lastBeforeTask = -1;

/** What runs now is a task in Bun, so the timers that it starts wait for the immediates. */
export function standForTask(): void {
  if (lastBeforeTask < 0) lastBeforeTask = lastTurn;
}

/** It goes as an immediate. */
class Delivery extends Call {
  run(self: JS): void {
    hasDelivered = loop.isWoken = true;
    standForTask();
    super.run(self);
  }
}

/** What calls that are over have left behind keeps nothing alive. */
function forgetPastCalls(): void {
  wipeNativeStack();
  E.complete(E.vm.top, Math.min(E.vm.top + 96, E.ready));
}

/** What has arrived since the last wait and does not let immediates go first */
export const urgent = { look: null as Task | null };

function runImmediatesAndYield(): void {
  "use noinline";
  if (immediates.length > 0) urgent.look?.run(), forgetPastCalls();
  runImmediates();
  if (hasDelivered) (hasDelivered = false), reportAfterTasks();
  for (const { task, owner } of yielded.splice(0)) soon(task, owner);
}

function waitAndFire(deadline: number): void {
  "use noinline";
  const before = entered;
  const unreported = E.countOfUnreported();
  entered = 0;
  const isDue = beside.neighbour?.beforePoll() === true || immediates.length + deferred.length > 0 || (heap.first()?.isDueWhenIdle === true && mayHurry());
  const due = Math.min((heap.first()?.due ?? Infinity) - loop.skipped, deadline);
  const ms = isDue ? 0 : due === Infinity ? due : due - performance.now();
  const runsTasks = countOfTasks() > 0 && (heap.count === 0 || nextDue() > performance.now());
  if (ms > 0) E.letGoWhileIdle();
  if (stage.prompter !== null) carryOn(stage.prompter, ms);
  else wait(Math.min(ms, 1000), runsTasks ? Leaves.New : Leaves.All);
  beside.neighbour?.afterPoll();
  entered = before;
  const fence = lastBeforeTask;
  lastBeforeTask = -1;
  if ((runsTasks || fence >= 0 || stage.prompter !== null) && E.countOfUnreported() > unreported) reportAfterTasks();
  if (runsTasks && immediates.length > 0) return void (hadRounds = true);
  let now = heap.count === 0 ? 0 : performance.now() + loop.skipped;
  const soonest = mayHurry() ? now + 1 : now;
  if ((heap.first()?.due ?? Infinity) <= soonest) forgetPastCalls();
  for (let t = heap.first(), last = fence >= 0 && immediates.length > 0 ? fence : lastTurn; t !== null && t.turn <= last; t = heap.first()) {
    if (t.due > Math.max(now, t.isDueWhenIdle ? soonest : 0)) break;
    now = Math.max(now, t.due);
    fire(t);
  }
}

/** In a rehearsal nothing comes from outside. */
export abstract class Prompter {
  /** Nothing is going to happen for `ms`. Whether it has seen to it that something does. */
  abstract prompt(ms: number): boolean;
}

export const stage = { prompter: null as Prompter | null, hasBegun: false, isWaiting: false, isOver: false, isInWorker: false };
/** What does not seem to come to an end is not waited for. */
const restless = { isSo: false, turns: 0 };

/** What goes wrong now has been provoked. */
export function isOnStage(): boolean {
  return stage.hasBegun && !stage.isOver;
}

function carryOn(prompter: Prompter, ms: number): void {
  wait(stage.isWaiting && mayBeHeardOf.some(may => may()) ? Math.min(ms, 50) : 0);
  stage.isWaiting = false;
  if (stage.hasBegun) E.pace.turnEnds = E.pace.steps + 1e7;
  const isBusy = hasTasks() || immediates.length + deferred.length > 0;
  restless.isSo = isBusy && (restless.isSo || ++restless.turns > 2000);
  if (!restless.isSo && (isBusy || ms <= 0)) return;
  restless.turns = 0;
  stage.hasBegun = true;
  stage.isOver = !prompter.prompt(ms);
}

export function skipTime(ms: number): void {
  const whole = Math.ceil(ms) >>> 0;
  loop.skipped += whole;
  clock.skipped += whole;
  origin.at = wrapU64(origin.at - u64(whole) * 1000000n);
}

/** An error has been reported that nobody takes. The turn goes on to its end, and immediates still get theirs. */
export const verdict = { isEarly: true, hasFailed: false };

/** What addons have left with the loop */
export abstract class Neighbour {
  abstract hasNews(): boolean;
  /** Whether the loop must not wait */
  abstract beforePoll(): boolean;
  abstract afterPoll(): void;
}

export const beside = { neighbour: null as Neighbour | null };

function isBusy(): boolean {
  if (beside.neighbour?.hasNews() === true) return true;
  return alive + loop.alive + yielded.length + deferred.length > 0 || hasTasks();
}

const isActive = (): boolean => aliveFakes > 0 || isBusy();

export function isAlive(): boolean {
  return !verdict.hasFailed && !E.farewell.isSaid && isActive();
}

export function goesOn(): boolean {
  return isAlive() || (immediates.length > 0 && !E.farewell.isSaid);
}

/** For what may have happened while nobody looked. They tell whether it has. */
export const lastLooks: (() => boolean)[] = [];

/** Until nothing is left to wait for. `isAwaited` is given the first time: the program has not got to its end. */
export function runLoop(isAwaited: (() => boolean) | null): void {
  wipeNativeStack();
  keepTurning(isAwaited);
}

/** Its frame lasts, so it is laid where nothing has been left behind. */
function keepTurning(isAwaited: (() => boolean) | null): void {
  "use noinline";
  const start = E.foresight.isWanted ? performance.now() : 0;
  const end = (): number => (!E.foresight.isWanted ? Infinity : start + (stage.prompter === null && !stage.isInWorker ? 2000 : 120000));
  const isInTime = (): boolean => !stage.isOver && !E.farewell.isSaid && (end() === Infinity || performance.now() < end());
  if (isAwaited !== null) {
    const isWanted = (): boolean => isAwaited() && (isMainThread || isBusy() || immediates.length > 0);
    endFirstTurn();
    verdict.isEarly = false;
    while (isWanted() && isInTime()) turn(isWanted, end(), true);
    if (goesOn() ? haveAsked : countOfTasks() > 0 && !E.farewell.isSaid) runTasksAndReport();
    else if (goesOn()) endFirstTurn();
  }
  do while (goesOn() && isInTime()) turn(isActive, end(), false);
  while (!verdict.hasFailed && isInTime() && lastLooks.some(look => look()));
  stage.isOver = stage.hasBegun;
  E.pace.turnEnds = Infinity;
}

/** Whether one of the bystanders of the loop can still run a script */
export const mayBeHeardOf: (() => boolean)[] = [];

export function hasWorkLeft(): boolean {
  return isBusy() || heap.some(t => !(t.todo instanceof Alarm && t.todo.keepsHouse)) || loop.watching > loop.bystanders || mayBeHeardOf.some(may => may());
}

/** Also from the middle of a turn. Without a deadline it gives up if nothing can happen any more. */
export function runUntil(isDone: () => boolean, deadline: number = Infinity): void {
  const context = E.asyncContext.current;
  turnUntil(isDone, deadline);
  E.asyncContext.current = context;
}

/** The host may be there, but it takes no part. Threads that work ahead go on. */
export function withoutScripts(run: () => void): void {
  if (!hasScripts) return run();
  hasScripts = false;
  try {
    run();
  } finally {
    hasScripts = true;
  }
}

export function turnUntil(isDone: () => boolean, deadline: number = Infinity): void {
  E.leaveToJobs();
  if (!isDone()) settle();
  while (!isDone() && !stage.isOver && !E.farewell.isSaid && (deadline === Infinity ? hasWorkLeft() : performance.now() < deadline)) turn(() => !isDone(), deadline, true);
}

/** When the next timer is due */
export const nextDue = (): number => (heap.first()?.due ?? Infinity) - loop.skipped;

/** What is queued, for who turns the loop by hand. No script is running. */
export function runQueued(): void {
  checkpoint();
  for (let rounds = 8; rounds > 0 && countOfTasks() > 0; rounds--) runTasks();
  reportRejections();
}

/** The same. It does not wait once something has happened. */
export function turnByHand(longestWait: number): void {
  E.leaveToJobs();
  wipeNativeStack();
  turnWithin(longestWait);
}

function turnWithin(longestWait: number): void {
  "use noinline";
  giveWay();
  const before = fired;
  enter();
  runTasksAndReport();
  runImmediatesAndYield();
  waitAndFire(fired === before ? performance.now() + longestWait : 0);
  reportRejections();
  if (countOfTasks() > 0) runTasksAndReport();
  leave();
}

/** It does not wait. */
export function runOnce(): void {
  settle();
  turn(() => true, 0, true);
  if (countOfTasks() > 0) runTasksAndReport();
}

let interrupted: Task | null = null;

function giveWay(): void {
  const it = interrupted;
  interrupted = null;
  it?.run();
}

/** The same for who is in the middle of something. `ifKept` is run if a script has the loop turned meanwhile. */
export function glance(ifKept: Task): void {
  const before = entered, context = E.asyncContext.current;
  interrupted = ifKept;
  E.attempt(
    () => {
      settle();
      turnOnce(() => true, 0, true);
      if (countOfTasks() > 0) runTasksAndReport();
    },
    thrown => ((entered = before), E.host.report(thrown)),
  );
  interrupted = null;
  E.asyncContext.current = context;
}

export function hasTimers(): boolean {
  return heap.count > 0;
}

export function countOfPending(): int {
  return ticks.all.length + deferred.length + immediates.length + heap.count + loop.alive + (hasTasks() ? 1 : 0);
}

function numberIn(v: JS): number {
  return typeof v === "number" ? v : typeof v === "string" && String(Number(v)) === v ? Number(v) : NaN;
}

/** By its number */
function mayClear(who: Owner | null, t: Timer): boolean {
  return who === null || t.claim === null || t.claim.ownedBy === who;
}

function clear(v: JS, isImmediate: boolean): JS {
  const id = numberIn(v);
  const t = v instanceof Timer ? v : Number.isSafeInteger(id) ? byId.get((id + 0) as int) : undefined;
  if (t == null || (t === v ? t.isImmediate !== isImmediate : !mayClear(currentOwner(), t))) return undefined;
  t.isCleared = true;
  t.stop();
  forgetId(t);
  return undefined;
}

function setStart(t: Timer, v: JS): void {
  contact();
  if (t.turn !== 0 && typeof v === "number" && Number.isFinite(v)) {
    t.stop();
    t.isDueWhenIdle = false;
    schedule(t, Math.max(Math.trunc(v) - leadFor(t), -t.delay));
  }
  t.started = v;
}

export function cancelTimers(): void {
  for (const t of [...heap.all, ...fakeHeap.all, ...immediates]) if (!t.todo.outlastsScripts()) clear(t, t.isImmediate);
  immediates.length = 0;
  fakeClock.isOn = false;
  fakeClock.era++;
}

let firstOfRun = 0;

/** What a run that has failed leaves behind is cancelled: what repeats, or everything. */
export function endRun(cancelsRepeated: boolean, cancelsAll: boolean): void {
  const first = firstOfRun;
  firstOfRun = lastId;
  const isOfRun = (t: Timer): boolean => t.id > first && !t.isInner && !(t.todo instanceof Delivery);
  const isCancelled = (t: Timer): boolean => isOfRun(t) && (cancelsAll || (cancelsRepeated && t.repeats));
  for (const t of [...heap.all, ...immediates].filter(isCancelled)) clear(t, t.isImmediate);
}

function timerShape(name: string): E.Shape {
  const proto = E.newProto(realm.objectProto);
  const act = (key: E.Key, how: Own<(t: Timer) => JS>): void => {
    const f = E.newNative(typeof key === "string" ? key : "", 0, self => (self instanceof Timer ? how(self) : undefined));
    proto.append(key, f, typeof key === "string" ? E.P.Writable | E.P.Enumerable : E.P.Hidden);
  };
  const field = (key: Atom, get: Own<(t: Timer) => JS>, set: Own<((t: Timer, v: JS) => void) | null>): void => {
    const of = (self: JS, what: string): Timer =>
      self instanceof Timer ? self : E.throwType("The " + name + "." + key + " " + what + " can only be used on instances of " + name);
    const getter = E.newNative("get " + key, 0, self => get(of(self, "getter")));
    const setter = set === null ? undefined : E.newNative("set " + key, 1, (self, args) => void set(of(self, "setter"), args.at(0)));
    proto.append(key, new E.Accessor(getter, setter), E.P.Enumerable | E.P.Accessor);
  };
  field("_destroyed", t => (t.isImmediate ? t.isCleared : !t.isLive), null);
  if (name === "Timeout") {
    field("_idleStart", t => (contact(), t.started), setStart);
    field("_idleTimeout", t => t.idleTimeout, (t, v) => void (t.idleTimeout = v));
    field("_onTimeout", t => t.todo.f, (t, v) => void (t.todo.f = v));
    field("_repeat", t => t.repeat, (t, v) => void (t.repeat = v));
    act("close", t => (clear(t, false), t));
  }
  act("hasRef", t => t.isReferenced && (t.isImmediate ? t.turn !== 0 || (t.isRunning && t.isFake) : t.isLive));
  act("ref", t => (t.reference(true), t));
  if (name === "Timeout") act("refresh", t => (t.isCleared || !t.mayStart ? undefined : start(t), t));
  act("unref", t => (t.reference(false), t));
  E.constructor(name, 0, proto, (self, args, newTarget) => {
    const complaint = newTarget === undefined ? name + " constructor cannot be invoked without 'new'" : "Illegal constructor";
    throw errorWithCode(realm.typeErrorProto, "ERR_ILLEGAL_CONSTRUCTOR", complaint);
  });
  act(E.symDispose, t => clear(t, t.isImmediate));
  act(E.symToPrimitive, t => {
    t.isNumbered = !t.isImmediate;
    if (t.isNumbered && t.isLive) byId.set(t.id, t);
    return t.id;
  });
  proto.append(E.symToStringTag, name, E.P.Configurable);
  return E.rootShape(proto);
}

const warned = new Set<string>();
export const warnings = { emit: (warning: JS, type: JS): void => {} };

function warn(name: string, complaint: string): void {
  if (name !== "TimeoutOverflowWarning" && warned.has(name)) return;
  warned.add(name);
  warnings.emit(complaint + ".\nTimeout duration was set to 1.", name);
}

function delayOf(v: JS, least: number): number {
  const n = E.toNumber(v);
  if (n >= 1 && n <= 2147483647) return Math.trunc(n);
  if (n > 1) warn("TimeoutOverflowWarning", n + " does not fit into a 32-bit signed integer");
  else if (n < 0) warn("TimeoutNegativeWarning", n + " is a negative number");
  else if (n !== n && typeof v === "number") warn("TimeoutNaNWarning", "NaN is not a number");
  return n > 1 ? 1 : least;
}

let firing = 0;

function starter(on: JSObject, name: Atom, shape: E.Shape): void {
  const isImmediate = name === "setImmediate";
  const isReplacement = on !== realm.global;
  expose(on, name, 1, (self, args) => {
    const isFake = isReplacement || (fakeClock.isForLibraries && fakeClock.hasTimeouts && name === "setTimeout");
    const complaint = args.length === 0 ? " requires 1 argument (a function)" : " expects a function";
    if (!E.isCallable(args.at(0))) throw errorWithCode(realm.typeErrorProto, "ERR_INVALID_ARG_TYPE", name + complaint);
    const todo = new Call(args.at(0), kept(args.from(isImmediate ? 1 : 2)));
    const isPretended = isFake && fakeClock.isOn;
    const delay = isImmediate ? 0 : delayOf(args.at(1), name === "setTimeout" ? 0 : 1);
    const least = isImmediate ? (isFake && firing > 0 ? 1 : 0) : isPretended && firing === 0 ? 0 : 1;
    const t = new Timer(shape, todo, isImmediate, Math.max(delay, least));
    t.isDueWhenIdle = delay === 0 && !isImmediate && !isPretended;
    t.isFake = isFake;
    t.repeats = name === "setInterval";
    if (t.repeats) t.repeat = t.delay;
    start(t);
    return t;
  });
}

let shapes: Gc<E.Shape[]> = [];
withGlobal(() => warned.clear());
eachGlobal<JS>(it => former(tickHook, (tickHook = it)), () => undefined);
eachGlobal<Gc<E.Shape[]>>(it => former(shapes, (shapes = it)), () => []);

/** If there is something else to go on for */
export function later(delay: number, todo: Own<() => void>): void {
  const t = new Timer(shapes.at(0) ?? realm.objectShape, new Call(E.newNative("", 0, () => void todo())), false, Math.ceil(delay) + 1);
  t.isInner = true;
  t.reference(false);
  start(t);
}

export abstract class Alarm extends Call {
  private timer: Timer | null = null;
  /** It settles nothing that the program waits for. */
  keepsHouse = false;

  constructor() {
    super(true);
  }

  abstract ring(): void;

  run(self: JS): void {
    E.asyncContext.current = this.context;
    E.attempt(
      () => this.ring(),
      thrown => E.host.report(thrown),
    );
  }

  set(delay: number, keepsAlive = false): void {
    const t = (this.timer = new Timer(E.nullProtoShape, this, false, delay));
    t.isInner = true;
    t.isReferenced = keepsAlive;
    start(t);
  }

  /** It is forgotten if the clock of the tests is. */
  setLikeTimeout(delay: number): void {
    const t = (this.timer = new Timer(shapes[0], this, false, delay));
    t.isReferenced = false;
    t.isFake = fakeClock.hasTimeouts;
    start(t);
  }

  silence(): void {
    clear(this.timer, false);
    this.timer = null;
  }
}

class Sleep extends Alarm {
  readonly promise: E.JSPromise = E.newPromise();

  ring(): void {
    this.promise.fulfill(undefined);
  }
}

function exposeTimers(on: JSObject): void {
  starter(on, "setTimeout", shapes[0]);
  starter(on, "setInterval", shapes[0]);
  starter(on, "setImmediate", shapes[1]);
  for (const name of ["clearTimeout", "clearInterval", "clearImmediate"]) expose(on, name, 1, (self, args) => clear(args.at(0), name === "clearImmediate"));
}

/** The first that is due by then. False if there is none, else a list with what it has thrown. */
function fireFake(until: number, isImmediate: boolean): JS {
  const first = isImmediate ? fakeHeap.firstImmediate() : fakeHeap.first();
  if (first === null || first.due > until) return false;
  const thrown = E.newArray([]);
  const context = E.asyncContext.current;
  first.todo.catcher = thrown;
  firing++;
  fire(first);
  firing--;
  first.todo.catcher = null;
  E.asyncContext.current = context;
  return thrown;
}

function newFakeTimers(): JSObject {
  const fakes = E.newObject();
  exposeTimers(fakes);
  expose(fakes, "set", 2, (self, args) => void ((fakeClock.isOn = args.at(0) === true), (fakeClock.now = E.toNumber(args.at(1)))));
  expose(fakes, "includeTimeouts", 1, (self, args) => void (fakeClock.hasTimeouts = args.at(0) === true));
  expose(fakes, "fire", 2, (self, args) => fireFake(E.toNumber(args.at(0)), args.at(1) === true));
  expose(fakes, "sleep", 1, (self, args) => {
    const promise = E.newPromise();
    const t = new Timer(shapes[0], new Call(promise, kept(args.from(1))), false, Math.max(delayOf(args.at(0), 0), firing === 0 ? 0 : 1));
    t.isFake = true;
    start(t);
    return promise;
  });
  expose(fakes, "countFiring", 1, (self, args) => void (firing += E.toInt32(args.at(0))));
  expose(fakes, "count", 0, () => fakeHeap.count);
  expose(fakes, "firstDue", 0, () => fakeHeap.first()?.due ?? Infinity);
  expose(fakes, "lastDue", 0, () => fakeHeap.all.reduce<number>((last, t) => Math.max(last, t.due), -Infinity));
  expose(fakes, "clear", 0, () => {
    for (const t of fakeHeap.all) {
      clear(t, t.isImmediate);
      if (t.todo instanceof Alarm) t.todo.forget();
    }
    return void fakeClock.era++;
  });
  return fakes;
}

const originals = { setImmediate: undefined as JS };
eachGlobal<JS>(it => former(originals.setImmediate, (originals.setImmediate = it)), () => undefined);

export function installTimers(promises: Own<() => JS>): void {
  const global = realm.global;
  hasScripts = true;
  shapes.push(timerShape("Timeout"));
  shapes.push(timerShape("Immediate"));
  exposeTimers(global);
  originals.setImmediate = global.getProp("setImmediate");
  const custom = registeredSymbol("nodejs.util.promisify.custom");
  for (const name of ["setTimeout", "setInterval", "setImmediate"]) {
    const key = E.keyOfString(name);
    const getter = E.newNative("get", 0, () => E.getV(promises(), key));
    (global.getProp(key) as JSObject).define(custom, new E.Desc(E.Has.Get | E.Has.Enumerable, E.P.Enumerable, undefined, getter, undefined));
  }
}

function pending(v: JS): E.JSPromise | null {
  return v instanceof E.JSPromise && v.state === E.State.Pending ? v : null;
}

export function exposeLoop(binding: JSObject): void {
  expose(binding, "originalSetImmediate", 0, () => originals.setImmediate);
  expose(binding, "fakeTimers", 0, () => newFakeTimers());
  expose(binding, "fakeLibraryTimers", 1, (self, args) => void (fakeClock.isForLibraries = E.toBoolean(args.at(0))));
  expose(binding, "turnFor", 1, (self, args) => void runUntil(() => false, performance.now() + Math.min(E.toNumber(args.at(0)) || 0, 1000)));
  expose(binding, "afterYield", 1, (self, args) => void afterYield(new Entering(new Call(args.at(0)))));
  expose(binding, "deliver", 1, (self, args) => {
    if (!E.isCallable(args.at(0))) throw errorWithCode(realm.typeErrorProto, "ERR_INVALID_ARG_TYPE", "setImmediate expects a function");
    start(new Timer(shapes[1], new Delivery(args.at(0), kept(args.from(1))), true, 0));
    return undefined;
  });
  expose(binding, "drainJobs", 0, () => void E.drainJobs());
  expose(binding, "drainTicksAndJobs", 0, () => void drainNow());
  expose(binding, "soon", 1, (self, args) => void rightAfter(new Posted(args.at(0))));
  expose(binding, "timerClock", 0, () => Math.floor(fakeClock.isOn ? fakeClock.now : performance.now() + loop.skipped + lead));
  expose(binding, "setNextTimerId", 1, (self, args) => void (lastId = integer(args.at(0), "id", lastId + 1, 9007199254740991) - 1));
  expose(binding, "tickFor", 1, (self, args) => void (ownProcess = E.toObject(args.at(0))));
  expose(binding, "drainJobsAndTicks", 0, () => void (E.drainJobs(), runTicksAndJobs()));
  expose(binding, "newPromise", 0, () => E.newPromise());
  expose(binding, "resolvePromise", 2, (self, args) => void pending(args.at(0))?.resolve(args.at(1)));
  expose(binding, "rejectPromise", 2, (self, args) => void pending(args.at(0))?.reject(args.at(1)));
  expose(binding, "asyncContext", 0, () => {
    "use open";
    "use name asyncContext";
    return E.asyncContext.current;
  });
  expose(binding, "setAsyncContext", 1, (self, args) => {
    "use open";
    "use name setAsyncContext";
    return void E.setContext(args.at(0));
  });
  E.markContext(binding);
  expose(binding, "openQueueOfTicks", 0, () => {
    const isReplaced = ownProcess instanceof E.GlobalObject && !(ownProcess.peekOwn("nextTick").value instanceof E.Deferred);
    if (!isReplaced) openQueue(), (wasAskedFor = true);
    return undefined;
  });
  expose(binding, "showTicksTo", 1, (self, args) => void (tickHook = args.at(0)));
  expose(binding, "queueTick", 2, (self, args) => void queue(args.at(0), 1, args.at(1), undefined, undefined));
  expose(binding, "nextTick", 1, (self, args, newTarget) => {
    const f = callback(args.at(0), "callback"), result = newTarget === undefined ? undefined : E.newObject();
    if (isExiting()) return result;
    if (tickHook !== undefined && E.call2(tickHook, undefined, f, args.length > 1 ? E.arrayOf(args.from(1).toArray()) : undefined) === true) return result;
    queue(args.length <= 3 ? f : new Call(f, kept(args.from(1))), args.length - 1, args.at(1), args.at(2), E.asyncContext.current);
    return result;
  });
  E.toObject(binding.getProp("nextTick")).flags |= E.O.Constructor;
  expose(binding, "sleep", 1, (self, args) => {
    const sleep = new Sleep();
    sleep.set(Math.min(Math.max(Math.trunc(E.toNumber(args.at(0))) || 0, 0), 2147483647), true);
    return sleep.promise;
  });
}
