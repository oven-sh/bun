"use dough";
import { EMPTY, stackGuard } from "dough";
import { Builtin, ending } from "./index.ts";
import { Args, attempt, call1, call2, callableOr, construct, conventions, expectCallable, getNamed, host, isCallable, isConstructor, JSObject, Loose } from "./index.ts";
import { captureTrace, Closure, ErrorObject, flight, newNative, O, P, placeLate, Realm, realm, referToWaiting, runningFunction } from "./index.ts";
import { outlasting, turnTo } from "./index.ts";
import { collectWhatHasPassed, setRealm, settleWeakReferences, speciesConstructor, sweepPlaits, throwType, vm } from "./index.ts";
import type { JS } from "./index.ts";

export const enum State {
  Pending,
  Fulfilled,
  Rejected,
}

export abstract class Reaction implements Alone {
  abstract settled(value: JS, rejected: boolean): void;

  failedAtOnce(reason: JS): void {
    this.settled(reason, true);
  }

  /** For stack traces: what it wraps */
  inner(): Reaction {
    return this;
  }

  /** For stack traces: what those wait for who wait for this */
  leadsTo(): JS {
    return undefined;
  }

  /** For stack traces: what it calls, if no frame tells */
  calls(): JS {
    return undefined;
  }

  /** The promise that cannot settle before it has been told, as far as Bun sees that */
  holdsUp(): JS {
    return this.leadsTo();
  }
}

class Job implements Value {
  constructor(
    readonly reaction: Reaction,
    readonly value: JS,
    readonly rejected: boolean,
    readonly realm: Realm,
  ) {}
}

const jobs: Job[] = [];
let nextJob = 0;
let unhandled: JSPromise[] = [];
let sweepsAt = 64;

function forgetHandled(): void {
  "use cold";
  unhandled = unhandled.filter(promise => !promise.handled);
  sweepsAt = Math.max(64, 2 * unhandled.length);
}

/** The jobs that wait while those of another queue are run */
export class Queue {
  readonly parked: Job[] = [];
}
const common = new Queue();
/** Whose jobs are in `jobs`. Null stands for `common`. */
let inUse: Queue | null = null;

function park(job: Job): void {
  "use cold";
  (realm.queue ?? common).parked.push(job);
}

export function enqueue(reaction: Reaction, value: JS, rejected: boolean): void {
  if (realm.queue === inUse) jobs.push(new Job(reaction, value, rejected, realm));
  else park(new Job(reaction, value, rejected, realm));
}

function use(queue: Queue | null): void {
  forgetPastJobs();
  for (const job of jobs) (inUse ?? common).parked.push(job);
  jobs.length = 0;
  inUse = queue;
  for (const job of (queue ?? common).parked) jobs.push(job);
  (queue ?? common).parked.length = 0;
}

export function drainQueue(queue: Queue): void {
  const before = inUse;
  const context = asyncContext.current;
  use(queue);
  try {
    drainJobs();
  } finally {
    if (ending.isOn) jobs.length = nextJob = 0;
    use(before);
    asyncContext.current = context;
  }
}

export function countOfJobs(): int {
  return jobs.length + unhandled.length;
}

/** To be asked by a job. */
export function isLastJob(): boolean {
  "use inline";
  return (jobs.length | holds) === 0;
}

/** Why what waits has to wait in earnest, until the job is over. */
export const enum Hold {
  Interlude = 1,
  Context = 2,
  Methods = 4,
  Entered = 8,
}
let holds: u32 = 0;

export function holdUp(why: Hold): void {
  holds = (holds | why) >>> 0;
}

/** What the host wants passed on from the code that waits to the code that goes on. */
export const asyncContext = { current: undefined as JS, tellsOwner: false };

class InContext extends Reaction {
  constructor(
    private readonly reaction: Reaction,
    private readonly context: JS,
  ) {
    super();
  }

  settled(value: JS, rejected: boolean): void {
    asyncContext.current = this.context;
    this.reaction.settled(value, rejected);
  }

  inner(): Reaction {
    return this.reaction;
  }
}

function boundTo(context: JS, reaction: Reaction): Reaction {
  return context === undefined ? reaction : new InContext(reaction, context);
}

export function inThisContext(reaction: Reaction): Reaction {
  return boundTo(asyncContext.current, reaction);
}

/** Of those that have not been reported yet, if they were rejected in one */
const contexts = new Map<JSPromise, JS>();
let isMuted = false;

function noteContext(promise: JSPromise): void {
  "use cold";
  if (asyncContext.tellsOwner) contexts.set(promise, asyncContext.current);
}

/** The exception that is on its way, and where it has come from */
const inFlight = { value: undefined as JS, context: undefined as JS, isKnown: false };

export function noteThrown(value: JS, isNew: boolean): void {
  "use cold";
  if (!isNew && inFlight.isKnown && inFlight.value === value) return;
  inFlight.value = value;
  inFlight.context = asyncContext.current;
  inFlight.isKnown = true;
}

export function contextOfThrown(value: JS): JS {
  const context = inFlight.isKnown && inFlight.value === value ? inFlight.context : asyncContext.current;
  forgetThrown();
  return context;
}

export function forgetThrown(): void {
  inFlight.value = inFlight.context = undefined;
  inFlight.isKnown = false;
}

export function inContext<T>(context: JS, body: () => T): T {
  const before = asyncContext.current;
  asyncContext.current = context;
  const result = attempt<T>(body, thrown => {
    asyncContext.current = before;
    throw thrown;
  });
  asyncContext.current = before;
  return result;
}

function reportByContext(rejected: JSPromise[]): void {
  "use cold";
  const where = rejected.map<JS>(promise => contexts.get(promise));
  contexts.clear();
  for (const [i, promise] of rejected.entries()) {
    if (!promise.handled && !host.isTakenIn(where[i], promise.value, "unhandledRejection")) host.unhandled([promise]);
  }
}

export function reportUnhandled(): void {
  while (unhandled.length + contexts.size > 0) {
    const rejected = unhandled;
    unhandled = [];
    sweepsAt = 64;
    if (contexts.size > 0) reportByContext(rejected);
    else inContext<void>(undefined, () => host.unhandled(rejected));
  }
}

export function countOfUnreported(): int {
  return unhandled.length;
}

/** Nobody hears of the promises that `body` settles. It runs no script. */
export function muted(body: () => void): void {
  const [before, waiting] = [isMuted, jobs.length - nextJob];
  isMuted = true;
  try {
    body();
  } finally {
    isMuted = before;
    jobs.length = Math.min(nextJob + waiting, jobs.length);
  }
}

export function isHeard(): boolean {
  return !isMuted;
}

/** Those that `body` rejects are not reported. */
export function ignoringRejections(body: () => JS): JS {
  const earlier = unhandled;
  unhandled = [];
  const result = body();
  unhandled = earlier;
  return result;
}

const held: JSPromise[] = [];

/** Sets aside those that have yet to be reported. */
export function holdRejections(): int {
  const mark = held.length;
  held.push(...unhandled.splice(0));
  return mark;
}

export function releaseRejections(mark: int): void {
  unhandled = held.splice(mark).concat(unhandled);
}

function forgetPastJobs(): void {
  jobs.copyWithin(0, nextJob);
  jobs.length -= nextJob;
  nextJob = 0;
}

export let runningJob: Reaction | null = null;
/** The functions below that depth have been left waiting, as far as the program can tell. */
export let wentOnAt: u32 = 0;

export function noteWentOn(depth: u32): void {
  "use inline";
  wentOnAt = depth;
}

/** So have those into which a copy has put the function with this number. */
export let wentOnIn: u32 = 0;

export function noteWentOnIn(id: u32): void {
  "use inline";
  wentOnIn = id;
}

/** Up to that depth a function may go on above the one that waits for it. */
export const MOST_ABOVE = 256;

/** The context of those that have been left waiting, with `Hold.Context`. */
let contextLeft: JS = undefined;

/** For scripts. */
export function setContext(context: JS): void {
  if (wentOnAt !== 0 && (holds & Hold.Context) === 0) {
    contextLeft = asyncContext.current;
    holdUp(Hold.Context);
  } else if (wentOnAt !== 0 && context === contextLeft) holds = (holds & ~Hold.Context) >>> 0;
  asyncContext.current = context;
}

/** Who waits for it stays in the context in which it has been settled. */
let spared: JSPromise | null = null;

/** What runs at that depth is about to wait for `value`. */
export function recallContext(depth: u32, value: JS): void {
  "use inline";
  if ((holds & Hold.Context) === 0) return;
  if (depth < wentOnAt && value !== spared) asyncContext.current = contextLeft;
  spared = null;
}

/** By what is awaited while it has been asked. That is for the callers of who waits. */
let entered: JS = undefined;

export function stayIn(context: JS): void {
  "use inline";
  if (asyncContext.current === context) return;
  entered = asyncContext.current;
  asyncContext.current = context;
  holdUp(Hold.Entered);
}

/** What `stayIn` has put aside, or Empty */
export function takeEntered(): JS | Empty {
  "use inline";
  if ((holds & Hold.Entered) === 0) return EMPTY;
  holds = (holds & ~Hold.Entered) >>> 0;
  return entered;
}

export const hasJobs = (): boolean => jobs.length > 0;

/** What is to run once, when the next job is over */
export const interlude = { todo: null as (() => void) | null, beforeJobs: null as (() => void) | null };

function runInterlude(todo: () => void): void {
  "use cold";
  interlude.todo = null;
  asyncContext.current = undefined;
  todo();
}

/** What Bun runs in a job: but for the first ticks, the other jobs follow. */
export function asJob(isMain: boolean, run: () => void): void {
  if (runningJob !== null) return run();
  const areFirst = interlude.beforeJobs === null;
  run();
  interlude.todo = null;
  if (!areFirst && (isMain || vm.depth === 0)) drainJobs();
}

/** After what Bun runs in a job, if what follows here has been waiting in others */
export function pauseAsAfterJob(): void {
  if (interlude.todo === null) return;
  const context = asyncContext.current;
  interlude.todo = null;
  interlude.beforeJobs?.();
  asyncContext.current = context;
}

export function drainJobs(): void {
  const before = realm, wasLasting = outlasting.other !== null;
  if (wasLasting) turnTo(false);
  const [outer, depth, held, context] = [runningJob, wentOnAt, holds, contextLeft];
  while (nextJob < jobs.length && !ending.isOn) {
    const { reaction, value, rejected, realm } = jobs[nextJob++];
    if (nextJob === jobs.length) jobs.length = nextJob = 0;
    else if (nextJob >= 16 && nextJob * 2 >= jobs.length) forgetPastJobs();
    if (realm.era.isOver) continue;
    setRealm(realm);
    asyncContext.current = undefined;
    runningJob = reaction;
    wentOnAt = 0;
    if (holds !== 0) holds = interlude.todo === null ? 0 : Hold.Interlude;
    reaction.settled(value, rejected);
    if (interlude.todo !== null) runInterlude(interlude.todo);
  }
  [runningJob, wentOnAt, holds, contextLeft] = [outer, depth, (held | (holds & ~Hold.Context)) >>> 0, context];
  forgetPastJobs();
  if (wasLasting) turnTo(true);
  setRealm(before);
}

export const turns = { count: 0 };

export function runJobs(reports: boolean = true): void {
  turns.count++;
  if (vm.depth === 0) sweepPlaits(), collectWhatHasPassed();
  do {
    drainJobs();
    if (reports) reportUnhandled();
    settleWeakReferences(thrown => host.uncaught(thrown));
  } while (jobs.length > 0);
}

class Several {
  constructor(readonly all: Reaction[]) {}
}

class Callbacks extends Reaction {
  constructor(
    readonly fulfilled: (value: JS) => void,
    readonly rejected: (reason: JS) => void,
  ) {
    super();
  }

  settled(value: JS, rejected: boolean): void {
    if (rejected) this.rejected(value);
    else this.fulfilled(value);
  }
}

/** `NewPromiseResolveThenableJob` */
class Follow extends Reaction {
  constructor(
    readonly promise: JSPromise,
    readonly then: JS,
  ) {
    super();
  }

  settled(thenable: JS, rejected: boolean): void {
    if (thenable instanceof JSPromise && this.then === realm.promiseThen && thenable.isPristine()) {
      return thenable.react(this.promise.handOver() ?? new Then(undefined, undefined, this.promise));
    }
    const c = resolvingFunctions(this.promise);
    attempt(
      () => call2(this.then, thenable, c.resolve, c.reject),
      thrown => call1(c.reject, undefined, thrown),
    );
  }
}

function tell(waiting: Reaction | Several, value: JS, rejected: boolean): void {
  "use noinline";
  if (waiting instanceof Several) for (const r of waiting.all) enqueue(r, value, rejected);
  else enqueue(waiting, value, rejected);
}

export class JSPromise extends Loose {
  state: State = State.Pending;
  value: JS = undefined;
  handled = false;
  wasReported = false;
  /** No script has it, and one waits for it. */
  isRelay = false;
  private waiting: Reaction | Several | null = null;

  /** Its `constructor`, the species of that and its `then` are the ordinary ones, and getting them runs no code. */
  isPristine(): boolean {
    "use inline";
    return this.ownShape === realm.promiseShape && realm.promiseMethods.areIntact();
  }

  private settle(state: State, value: JS): void {
    "use inline";
    this.state = state;
    this.value = value;
    const waiting = this.waiting;
    this.waiting = null;
    if (waiting !== null) tell(waiting, value, state === State.Rejected);
  }

  fulfill(value: JS): void {
    "use open";
    this.settle(State.Fulfilled, value);
  }

  reject(reason: JS): void {
    if (reason instanceof ErrorObject) {
      reason.isFromHost = true;
      if ((reason.flags & O.Virtual) !== 0) reason.trace ??= captureTrace(undefined);
    }
    this.rejectAsTold(reason);
  }

  /** The same, for what a script has brought about */
  rejectAsTold(reason: JS): void {
    if (isMuted || ending.isOn) return;
    if (reason === flight.value) flight.hasLanded = true;
    if (!this.handled && unhandled.push(this) >= sweepsAt) forgetHandled();
    else if (reason instanceof ErrorObject && reason.isFromHost) referToWaiting(reason, this);
    if (!this.handled && asyncContext.current !== undefined) noteContext(this);
    this.settle(State.Rejected, reason);
  }

  resolve(value: JS): void {
    "use open";
    if (value instanceof JSObject) this.resolveWith(value, EMPTY);
    else this.fulfill(value);
  }

  /** `context`: in which to call `then`, if that is settled */
  resolveWith(value: JSObject, context: JS | Empty): void {
    "use noinline";
    if (value === this) return this.reject(realm.newError(realm.typeErrorProto, "Cannot resolve a promise with itself"));
    if (value instanceof JSPromise && value.isPristine()) return enqueue(inThisContext(new Follow(this, realm.promiseThen)), value, false);
    const isCommon = value.shape === realm.iterResultShape || value.shape === realm.arrayShape;
    if (isCommon && realm.lackOfThen.areIntact()) return this.fulfill(value);
    attempt(
      () => {
        const then = getNamed(value, "then");
        if (!isCallable(then)) return this.fulfill(value);
        const usual = value instanceof JSPromise && then === realm.promiseThen ? undefined : asyncContext.current;
        enqueue(boundTo(context === EMPTY ? usual : context, new Follow(this, then)), value, false);
      },
      thrown => this.rejectAsTold(thrown),
    );
  }

  private wait(wanted: Reaction): void {
    "use inline";
    const reaction = inThisContext(wanted);
    const waiting = this.waiting;
    if (this.state !== State.Pending) enqueue(reaction, this.value, this.state === State.Rejected);
    else if (waiting instanceof Several) waiting.all.push(reaction);
    else this.waiting = waiting === null ? reaction : new Several([waiting, reaction]);
  }

  react(wanted: Reaction): void {
    this.wait(wanted);
    this.noteHandled();
  }

  /** To the only one who waits for it, as it is about to be settled */
  passContext(): void {
    "use inline";
    const waiting = this.waiting;
    if (waiting === null) spared = (holds & Hold.Context) !== 0 ? this : null;
    else if (waiting instanceof InContext) this.waiting = inThisContext(waiting.inner());
    else if (asyncContext.current !== undefined && !(waiting instanceof Several)) this.waiting = inThisContext(waiting);
  }

  /** Who may as well wait for what this would follow */
  handOver(): Reaction | null {
    const waiting = this.waiting;
    return this.isRelay && conventions.goesByBun && !(waiting instanceof Several) ? waiting : null;
  }

  firstWaiting(): Reaction | null {
    const waiting = this.waiting;
    return (waiting instanceof Several ? waiting.all[0] : waiting)?.inner() ?? null;
  }

  allWaiting(): Reaction[] {
    const waiting = this.waiting;
    return waiting === null ? [] : waiting instanceof Several ? waiting.all.map(it => it.inner()) : [waiting.inner()];
  }

  /** `whenSettled`, which does not count as handling it */
  observe(fulfilled: Own<(value: JS) => void>, rejected: Own<(reason: JS) => void>): void {
    this.wait(new Callbacks(fulfilled, rejected));
  }

  noteHandled(): void {
    if (this.state === State.Rejected && unhandled.at(-1) === this) unhandled.pop();
    if (this.wasReported && !this.handled) host.handledLate(this);
    this.handled = true;
  }

  /** The callbacks must not throw. */
  whenSettled(fulfilled: Own<(value: JS) => void>, rejected: Own<(reason: JS) => void>): void {
    this.react(new Callbacks(fulfilled, rejected));
  }
}

export function newPromise(): JSPromise {
  return new JSPromise(realm.promiseShape);
}

export class Capability {
  constructor(
    readonly promise: JSObject,
    readonly resolve: JS,
    readonly reject: JS,
  ) {}
}

export abstract class Resolving extends Builtin {
  constructor() {
    "use inline";
    "use open";
    super(realm.functionShape, realm);
  }

  addOwnProperties(): void {
    this.append("length", 1, P.Configurable);
    this.append("name", "", P.Configurable);
  }
}

export class Resolve extends Resolving {
  constructor(
    /** Null once it or its `Reject` has been called. */
    public promise: JSPromise | null,
  ) {
    "use inline";
    "use open";
    super();
  }

  take(): JSPromise | null {
    "use inline";
    const promise = this.promise;
    this.promise = null;
    return promise;
  }

  call(self: JS, args: Args): JS {
    "use open";
    const before = realm;
    setRealm(this.realm);
    this.take()?.resolve(args.at(0));
    setRealm(before);
    return undefined;
  }
}

function standsForNative(f: JS): boolean {
  return f instanceof Closure && f.code.source.isNative;
}

export class Reject extends Resolving {
  constructor(private readonly resolve: Resolve) {
    "use inline";
    "use open";
    super();
  }

  call(self: JS, args: Args): JS {
    const reason = args.at(0);
    if (reason instanceof ErrorObject && reason.trace?.isEmpty === true) reason.isFromHost ||= standsForNative(runningFunction());
    this.resolve.take()?.rejectAsTold(reason);
    return undefined;
  }
}

function expectRoomForCalls(count: int): void {
  stackGuard();
  if (count > 0) expectRoomForCalls(count - 1);
}

/** The executor has thrown. */
export function rejectForThrow(reject: Reject, thrown: JS): JS {
  expectRoomForCalls(128);
  return call1(reject, undefined, thrown);
}

export function resolvingFunctions(promise: JSPromise): Capability {
  const resolve = new Resolve(promise);
  return new Capability(promise, resolve, new Reject(resolve));
}

export function newCapability(c: JS): Capability {
  if (c === realm.promiseConstructor) return resolvingFunctions(newPromise());
  if (!isConstructor(c)) throwType("argument is not a constructor");
  let resolve: JS = undefined;
  let reject: JS = undefined;
  const executor = newNative("", 2, (self, args) => {
    if (resolve !== undefined || reject !== undefined) throwType((resolve !== undefined ? "resolve" : "reject") + " function is already set");
    resolve = args.at(0);
    reject = args.at(1);
    return undefined;
  });
  const promise = construct(c, [executor]);
  return new Capability(promise, callableOr("executor did not take a resolve function", resolve), callableOr("executor did not take a reject function", reject));
}

export function promiseResolve(c: JSObject, value: JS): JSObject {
  if (c === realm.promiseConstructor) return toPromise(value);
  if (value instanceof JSPromise && value.getProp("constructor") === c) return value;
  const capability = newCapability(c);
  call1(capability.resolve, undefined, value);
  return capability.promise;
}

/** `PromiseResolve(%Promise%, value)` */
export function toPromise(value: JS): JSPromise {
  if (value instanceof JSPromise && (value.isPristine() || value.getProp("constructor") === realm.promiseConstructor)) return value;
  const promise = newPromise();
  promise.resolve(value);
  return promise;
}

/** `toPromise`, for no script to see */
export function toRelay(value: JS): JSPromise {
  const before = asyncContext.current;
  if (value instanceof JSPromise && (value.isPristine() || value.getProp("constructor") === realm.promiseConstructor)) return value;
  const promise = newPromise();
  promise.isRelay = true;
  if (value instanceof JSObject) promise.resolveWith(value, before);
  else promise.resolve(value);
  return promise;
}

class Then extends Reaction {
  constructor(
    readonly fulfilled: JS,
    readonly rejected: JS,
    readonly next: JSPromise | Capability,
  ) {
    super();
  }

  holdsUp(): JS {
    return this.next instanceof Capability ? undefined : this.next;
  }

  calls(): JS {
    return this.fulfilled instanceof JSObject && !(this.fulfilled instanceof Closure) ? this.fulfilled : this.rejected;
  }

  private pass(value: JS, rejected: boolean): void {
    const next = this.next;
    if (next instanceof Capability) call1(rejected ? next.reject : next.resolve, undefined, value);
    else if (rejected) next.rejectAsTold(value);
    else next.resolve(value);
  }

  settled(value: JS, rejected: boolean): void {
    const handler = rejected ? this.rejected : this.fulfilled;
    let failed = rejected;
    let result = value;
    if (isCallable(handler)) {
      failed = false;
      result = attempt(
        () => call1(handler, undefined, value),
        thrown => {
          failed = true;
          placeLate(thrown);
          if (thrown instanceof ErrorObject) thrown.isFromHost ||= standsForNative(handler);
          return thrown;
        },
      );
    }
    attempt(
      () => this.pass(result, failed),
      () => {},
    );
  }
}

/** `then`, whatever the promise says of itself */
export function chain(promise: JSPromise, fulfilled: JS, rejected: JS): JSPromise {
  const next = newPromise();
  promise.react(new Then(fulfilled, rejected, next));
  return next;
}

/** `Promise.prototype.then` */
export function then(promise: JSPromise, fulfilled: JS, rejected: JS): JSObject {
  const c = promise.isPristine() ? realm.promiseConstructor : speciesConstructor(promise, realm.promiseConstructor);
  const next = c === realm.promiseConstructor ? newPromise() : newCapability(c);
  promise.react(new Then(fulfilled, rejected, next));
  return next instanceof Capability ? next.promise : next;
}
