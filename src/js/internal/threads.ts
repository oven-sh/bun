// Every thread of `new Thread()` runs the same instance of a built-in module. Use this module only behind USES_THREADS.

/** False on the thread that made the realm, which may be a Worker's. */
const onSpawnedThread: () => boolean = $newCppFunction("InternalThreads.cpp", "jsIsOnSpawnedThread", 0);
/** While it closes what did not keep it alive. */
const isThreadEnding: () => boolean = $newCppFunction("InternalThreads.cpp", "jsIsThreadEnding", 0);
/** Once, before this Thread closes its sockets. It keeps nothing alive, and is not called if the process or the Worker ends first. */
const callWhenThreadIsEnding: (callback: () => void) => void = $newCppFunction(
  "InternalThreads.cpp",
  "jsCallWhenThreadIsEnding",
  1,
);
/** This Thread does not report it as uncaught or unhandled. It must be new. */
const excuseError: (error: object) => void = $newCppFunction("InternalThreads.cpp", "jsExcuseError", 1);
const ownerOfNewObjects: () => number = $newCppFunction("InternalThreads.cpp", "jsBecomeOwner", 0);
/** `becomeOwner` for an object that may never be checked. That function and every check keep a Thread on its VM. */
const becomeOwnerThatMayMove: () => number = $newCppFunction("InternalThreads.cpp", "jsBecomeOwnerThatMayMove", 0);
/** Without this or `$owningThread`, an object that is not native is of all Threads that share the VM that allocated it. */
const takeOwnership: (object: object) => void = $newCppFunction("InternalThreads.cpp", "jsTakeOwnership", 1);
/** `takeOwnership` of an object that `callOnThreadOf` may be given. */
const markAsOfThisThread: (object: object) => void = $newCppFunction("InternalThreads.cpp", "jsMarkAsOfThisThread", 1);
const isOfAnotherThread: (value: unknown, owningThread?: number) => boolean = $newCppFunction(
  "InternalThreads.cpp",
  "jsIsOfAnotherThread",
  1,
);
const isOfEndedThread: (marked: object) => boolean = $newCppFunction("InternalThreads.cpp", "jsIsOfEndedThread", 1);
/**
 * Before reading `aborted` of the program's signal. Otherwise a `true` counts as told to the program, whose next listener gets no event.
 * `inner` is a signal that a listener of this one is to abort, so that an abort is due for both.
 */
const followSignal: (signal: unknown, inner?: unknown) => void = $newCppFunction(
  "InternalThreads.cpp",
  "jsFollowSignal",
  2,
);
/** Another thread has aborted it, and a task is about to call the listener that the caller has, on this thread or on another. */
const isAbortDue: (signal: unknown, onAnotherThread?: boolean) => boolean = $newCppFunction(
  "InternalThreads.cpp",
  "jsIsAbortDue",
  2,
);
/** In a task of its event loop. If it is a `resolve` function, what is awaiting that goes on there. */
const callOnThreadOf: (object: object, callback: () => void) => void = $newCppFunction(
  "InternalThreads.cpp",
  "jsCallOnThreadOf",
  2,
);
/** If a Thread owns `object`, the error also tells how to keep that from ending. */
const throwConcurrentAccessError: (message: string, object?: unknown, owningThread?: number) => never = $newCppFunction(
  "InternalThreads.cpp",
  "jsThrowConcurrentAccessError",
  1,
);
/** A JSNextTickQueue, whose field 1 is for this module. */
const createTickQueue: () => any = $newCppFunction("InternalThreads.cpp", "jsCreateTickQueue", 0);
/** In place of a change to Error.prepareStackTrace and Error.stackTraceLimit, which all threads share once they are redefined. */
const captureCallSites: (limit: number, below: Function) => any[] = $newCppFunction(
  "FormatStackTraceForJS.cpp",
  "jsFunctionCaptureCallSites",
  2,
);
const callLock: (object: unknown) => void = $newCppFunction("InternalThreads.cpp", "jsLockForBuiltinModule", 1);
const callUnlock: typeof callLock = $newCppFunction("InternalThreads.cpp", "jsUnlockForBuiltinModule", 1);
const asyncContextOfMainThread: typeof $asyncContext = $newCppFunction(
  "InternalThreads.cpp",
  "jsAsyncContextOfMainThread",
  0,
)();

/** Many objects have the same lock. Until `unlock`: call nothing of the program, load no module, lock no other object. */
const lock = IS_COMPILED_AHEAD_OF_TIME ? (object: unknown): void => $lockForLibrary(object) : callLock;
const unlock = IS_COMPILED_AHEAD_OF_TIME ? (object: unknown): void => $unlockForLibrary(object) : callUnlock;

const SafeWeakMap = WeakMap;
const WeakMapPrototypeGet = WeakMap.prototype.get;
const WeakMapPrototypeHas = WeakMap.prototype.has;
const WeakMapPrototypeSet = WeakMap.prototype.set;

const kOwnsNothing = -1;

/** Only its thread uses it, and it is dropped when that ends. What is not needed for each tick or request goes into `values`. */
class ThreadState {
  /** The main thread gets its own with the first tick. */
  tickQueue: any;
  ring: import("./process/tick_ring").Ring;
  owner: number;
  values: WeakMap<object, object> | undefined;
  ofHttpOutgoing: object | undefined;
  ofHttpServer: object | undefined;

  constructor(tickQueue: any) {
    this.tickQueue = tickQueue;
    this.ring = {
      read: undefined,
      write: undefined,
      spare: 0,
      willDropFreeTicks: false,
      beforeRead: undefined,
      pushWithInitHooks: undefined,
    };
    this.owner = kOwnsNothing;
    this.values = undefined;
    this.ofHttpOutgoing = undefined;
    this.ofHttpServer = undefined;
  }
}

const mainThread = new ThreadState(undefined);
const objectsOfEveryThread = new SafeWeakMap<object, true | ((takes: boolean) => void)>();

function currentThread(): ThreadState {
  const context: any = $asyncContext;
  if (context === asyncContextOfMainThread) return mainThread;
  const tickQueue: any = $getInternalField(context, 1);
  if (tickQueue === undefined) {
    ("unlikely");
    return createStateOfThread();
  }
  return $getInternalField(tickQueue, 1) as ThreadState;
}

function createStateOfThread(): ThreadState {
  const tickQueue = createTickQueue();
  const thread = new ThreadState(tickQueue);
  $putInternalField(tickQueue, 1, thread);
  // The scheduler sets this field aside with its Thread, and native code finds the queue there.
  $putInternalField($asyncContext as any, 1, tickQueue);
  return thread;
}

function noTickWaits(): boolean {
  const { ring } = currentThread();
  return ring.read === ring.write;
}

/** For `$owningThread` of a new object, which `checkOwner` tests faster than what `takeOwnership` notes. */
function becomeOwner(): number {
  const thread = currentThread();
  const { owner } = thread;
  return owner !== kOwnsNothing ? owner : (thread.owner = ownerOfNewObjects());
}

/** What `create` answered when this thread first asked with it. */
function ofThread<T extends object>(create: () => T): T {
  const values = (currentThread().values ??= new SafeWeakMap());
  let value = WeakMapPrototypeGet.$call(values, create);
  if (value === undefined) WeakMapPrototypeSet.$call(values, create, (value = create()));
  return value;
}

/** The descriptor of a property that has a value of its own on each thread, which starts as what `create` answers. */
function perThread(create: () => unknown): PropertyDescriptor {
  const newSlot = () => ({ value: create() });
  return {
    __proto__: null,
    get: () => ofThread(newSlot).value,
    set: (value: unknown) => void (ofThread(newSlot).value = value),
    enumerable: true,
    configurable: true,
  } as PropertyDescriptor;
}

/** One lock for rare changes to what a module shares. `fn` must not load a module: the thread that is loading it may wait here. */
function exclusively<T>(fn: () => T): T {
  lock(undefined);
  try {
    return fn();
  } finally {
    unlock(undefined);
  }
}

let callStoreIfEmpty: typeof storeIfEmpty | undefined;

/** `object[key] = value`, unless another thread has replaced `empty`, which the caller has read there. Then it returns that thread's value. */
function storeIfEmpty<T>(object: object, key: symbol, empty: unknown, value: T): T {
  // At module scope, its access by key would make every compiled program with threads much larger.
  callStoreIfEmpty ??= $newCppFunction("InternalThreads.cpp", "jsStoreIfEmpty", 4);
  return callStoreIfEmpty!(object, key, empty, value);
}

/** Calls `store` under the lock of `object`. Only for private fields: the program can make any other an accessor. */
function storeUnderLock<O extends object, T, R>(object: O, value: T, store: (value: T, object: O) => R): R {
  lock(object);
  try {
    return store(value, object);
  } finally {
    unlock(object);
  }
}

const ArrayPrototypePush = Array.prototype.push;

/** `$arrayPush` reads the length and then stores, so two threads can overwrite each other. */
function pushAtomically<T>(list: T[], value: T) {
  ArrayPrototypePush.$call(list, value);
}

const nextNumbers = new SafeWeakMap<object, number>();

/** For a counter in a property of the program's object, which cannot be read under a lock: `seen`, or the next one that is free. */
function claimNumber(object: object, seen: number): number {
  // A Proxy can answer with anything, and to convert that would call the program.
  if (typeof seen !== "number") return seen;
  return exclusively(() => {
    const next = WeakMapPrototypeGet.$call(nextNumbers, object);
    const number = next > seen ? next : seen;
    WeakMapPrototypeSet.$call(nextNumbers, object, number + 1);
    return number;
  });
}

const givenWarnings: Record<string, true | null> = { __proto__: null };

/** False for only one of the threads that have found a module's own flag unset. */
function hasWarned(name: string): boolean {
  return exclusively(() => {
    const found = givenWarnings[name] === true;
    givenWarnings[name] = true;
    return found;
  });
}

/** Whether another thread made and marked `fn`, which then calls it. An event of process.stdout reaches the pipes of every thread. */
function leavesCallToItsThread(fn: (argument?: any) => void, argument?: unknown): boolean {
  if (!isOfAnotherThread(fn)) return false;
  callOnThreadOf(fn, () => fn(argument));
  return true;
}

/** Whether the other Thread that marked it has ended, in whose name `method` is then called. One that is alive may be waiting for this one. */
function leavesCallToHeir(marked: object, method: () => void, receiver: object): boolean {
  if (!isOfEndedThread(marked)) return false;
  // Once the caller has added its handlers, or a failure could be reported as unhandled.
  Promise.$resolve().$then(() => callOnThreadOf(marked, () => method.$call(receiver)));
  return true;
}

/** For `checkOwnerOrCancel`. */
function keepToThisThread(object: any): void {
  markAsOfThisThread(object);
  object.$owningThread = becomeOwner();
}

const SafeWeakRef = WeakRef;
const WeakRefPrototypeDeref = WeakRef.prototype.deref;
type Visits = { visitors: WeakMap<object, (object: any) => void>; refs: WeakRef<object>[]; limit: number };
const newSlotOfVisits = (): { visits?: Visits; rounds: number } => ({ visits: undefined, rounds: 0 });

/** Calls `visit(object)` once when this Thread ends, unless the object has been collected. */
function visitWhenThreadIsEnding<T extends object>(object: T, visit: (object: T) => void): void {
  if (!onSpawnedThread()) return;
  const slot = ofThread(newSlotOfVisits);
  if (slot.visits === undefined) {
    // Limited, because a listener can start the work again each time that a visit fails it.
    if (isThreadEnding() && ++slot.rounds > 8) return;
    slot.visits = { visitors: new SafeWeakMap(), refs: [], limit: 16 };
    callWhenThreadIsEnding(makeVisits);
  }
  const { visits } = slot;
  const { visitors, refs } = visits;
  if (WeakMapPrototypeHas.$call(visitors, object)) return;
  WeakMapPrototypeSet.$call(visitors, object, visit);
  $arrayPush(refs, new SafeWeakRef(object));
  if (refs.length < visits.limit) return;
  let alive = 0;
  for (let i = 0; i < refs.length; i++) if (WeakRefPrototypeDeref.$call(refs[i])) refs[alive++] = refs[i];
  refs.length = alive;
  visits.limit = 16 + 2 * alive;
}

function makeVisits(): void {
  const slot = ofThread(newSlotOfVisits);
  const { visits } = slot;
  // What an earlier Thread asked for after its last round of closing.
  if (visits === undefined) return;
  slot.visits = undefined;
  for (let i = 0; i < visits.refs.length; i++) {
    const object = WeakRefPrototypeDeref.$call(visits.refs[i]);
    if (object !== undefined) WeakMapPrototypeGet.$call(visits.visitors, object)(object);
  }
}

type WatchForEnd = { timer: any; users: number };
const newSlotOfWatch = (): { watch?: WatchForEnd } => ({ watch: undefined });
function doNothing() {}

/** A task revives a Thread that is ending, but not the unref'd timers that it has canceled, such as that of a socket. */
function watchForEnd(): WatchForEnd {
  const slot = ofThread(newSlotOfWatch);
  let { watch } = slot;
  if (watch === undefined || watch.timer._destroyed)
    watch = slot.watch = { timer: setInterval(doNothing, 2 ** 31 - 1).unref(), users: 0 };
  watch.users++;
  return watch;
}

/** No deadlock is reported while a Thread has a timer. */
function stopWatching(watch: WatchForEnd): void {
  if (--watch.users === 0) clearInterval(watch.timer);
}

type Answer = (error: unknown, result?: any, family?: unknown) => void;

/**
 * Calls `deliver` on this thread. Another thread that calls claims the answer, or a later call here would overtake its task.
 * Only an error can follow that, and cancels a result that has not arrived. Until then every call counts, as without threads.
 */
function answerHere(deliver: Answer, hasBegunToEnd?: () => boolean, isNeeded?: () => boolean): Answer {
  const asker = currentThread();
  let isClaimed = false;
  let isDenied = false;
  let hasDeliveredError = false;
  let hasAskerAnswered = false;
  const arrive: Answer = (error, result, family) => {
    synchronize(answer);
    if (error ? hasDeliveredError : isDenied) return;
    try {
      if (!error && (currentThread() !== asker || hasBegunToEnd?.()))
        throwConcurrentAccessError(
          "The thread of this socket ended before the callback was called. Await the socket there",
        );
    } catch (refusal) {
      if (hasAskerAnswered) return;
      if (isNeeded?.()) warnOnceOfCutOff("A connection that was waiting for its lookup");
      return arrive(refusal);
    }
    if (error) hasDeliveredError = true;
    deliver(error, result, family);
  };
  const answer: Answer = (error, result, family) => {
    const isAsker = currentThread() === asker;
    lock(answer);
    const isLate = isClaimed;
    if (!isAsker) isClaimed = true;
    if (error) isDenied = true;
    unlock(answer);
    if (isAsker && !isLate) {
      if (error) hasDeliveredError = true;
      deliver(error, result, family);
      hasAskerAnswered = true;
      return;
    }
    if (isLate && !error) return;
    if (isOfAnotherThread(answer)) callOnThreadOf(answer, () => process.nextTick(arrive, error, result, family));
    else arrive(error, result, family);
  };
  markAsOfThisThread(answer);
  return answer;
}

function firstAnswerHere(deliver: Answer): Answer {
  return require("internal/shared").once(answerHere(deliver));
}

function copyAddresses(addresses: ArrayLike<{ address: unknown; family: unknown }>) {
  const copy: object[] = [];
  for (let i = 0, { length } = addresses; i < length; i++) {
    const entry = addresses[i];
    $arrayPush(copy, { address: entry?.address, family: entry?.family });
  }
  return copy;
}

/** A cache that threads share can answer on any of them. An answer is dropped if `connection()` has changed since the question. */
function answeringHere<Lookup extends Function>(
  lookup: Lookup,
  connection?: () => unknown,
  isNeeded?: () => boolean,
): Lookup {
  return function (host: string, options: any, callback: Answer) {
    const { all } = options;
    const askedFor = connection?.();
    let watch: WatchForEnd | undefined;
    let isAnswered = false;
    const deliver: Answer = (error, result, family) => {
      if (connection?.() === askedFor) callback(error, result, family);
      isAnswered = true;
      if (watch !== undefined) stopWatching(watch);
      watch = undefined;
    };
    const answer = answerHere(
      deliver,
      () => watch?.timer._destroyed === true,
      () => connection?.() === askedFor && isNeeded?.() === true,
    );
    const returned = lookup(host, options, (error: unknown, result: any, family: unknown) =>
      answer(error, all && !error && $isObject(result) ? copyAddresses(result as any) : result, family),
    );
    if (!isAnswered && connection && onSpawnedThread()) watch = watchForEnd();
    return returned;
  } as Function as Lookup;
}

/** Its other users get the error too, as they could be waiting for the one that is refused. */
function checkOwnerOrCancel(object: { cancel(reason: unknown): void }, what: string): void {
  try {
    checkOwner(object, what);
  } catch (error) {
    callOnThreadOf(object, () => object.cancel(error));
    throw error;
  }
}

/** A function that any thread may call, and that calls `fn` on this one. */
function onThisThread(fn: (argument?: any) => unknown): (argument?: any) => void {
  const kept = (argument?: unknown) => void (leavesCallToItsThread(kept, argument) || fn(argument));
  markAsOfThisThread(kept);
  return kept;
}

/** Like `eos`, but the callback runs on this thread. `checkWriter` lets some streams of other threads pass. */
function eosHere<S>(eos: (stream: S, callback: $Node.ErrorCallback) => () => void): typeof eos {
  return (stream, callback) => eos(stream, onThisThread(callback));
}

/** Like `then`, but the handlers run on the thread that adds them. */
function withHandlersOnThisThread<Then extends (...args: any[]) => unknown>(then: Then): Then {
  return function (this: unknown, onFulfilled: () => unknown, onRejected: () => unknown) {
    return then.$call(this, onThisThread(onFulfilled), onThisThread(onRejected));
  } as Function as Then;
}

/**
 * To await in place of a value of the program, in order to go on in this thread.
 * Only where an object of this thread is used next: the program may have made objects on the other one.
 * With `mustReturn`, which must not throw, only if that says so on the thread that has settled it.
 */
function here<T>(value: T, mustReturn?: (result: any, isFulfilled: boolean) => boolean): T {
  if (!$isObject(value)) return value;
  const promise = Promise.$resolve(value);
  if ($peekPromiseStatus(promise) !== 0) return promise as T;
  return new Promise((resolve, reject) => {
    markAsOfThisThread(resolve);
    const react = (settle: (result: unknown) => void) => (result: unknown) =>
      isOfAnotherThread(resolve) && (!mustReturn || mustReturn(result, settle === resolve))
        ? callOnThreadOf(resolve, () => settle(result))
        : settle(result);
    promise.$then(react(resolve), react(reject));
  }) as T;
}

/** `withHandlersOnThisThread`, where the promise that it gives has to wait for the handlers. */
function thenHere<Then extends (...args: any[]) => unknown>(then: Then): Then {
  return function (this: unknown, onFulfilled: () => unknown, onRejected: () => unknown) {
    return here(new Promise((resolve, reject) => then.$call(this, resolve, reject))).$then(onFulfilled, onRejected);
  } as Function as Then;
}

/** `here` for every step of a `for await`. */
function iterateHere<T>(iterable: AsyncIterable<T> | Iterable<T>): AsyncIterable<T> {
  const iterator: AsyncIterator<T> =
    (iterable as AsyncIterable<T>)[Symbol.asyncIterator]?.() ??
    (async function* () {
      yield* iterable;
    })();
  const { next } = iterator;
  const steps = { next: () => here(next.$call(iterator)), return: iterator.return && (() => here(iterator.return!())) };
  return { [Symbol.asyncIterator]: () => steps };
}

/** To await. A promise could be settled before the `await`, which would then go on where it is. */
function returnToThreadOf(marked: object) {
  return { then: (resolve: () => void) => callOnThreadOf(marked, resolve) };
}

/** Whether it has an `$owningThread` for which `checkOwner` would throw. */
function refusesThisThread(stream: any): boolean {
  const owner = stream.$owningThread;
  if (owner === undefined || owner === currentThread().owner) return false;
  return isKeptToAnotherThread(stream, owner);
}

/** Whether the iterator of a Readable would throw on this thread, if another one has begun it. Any thread can read the end. */
function cannotIterate(stream: any): boolean {
  try {
    // process.stdin has a check of its own.
    if (WeakMapPrototypeGet.$call(objectsOfEveryThread, stream)) return !stream.destroyed;
    return refusesThisThread(stream) && !(stream.closed && stream._readableState.autoDestroy);
  } catch {
    // It is restricted.
    return true;
  }
}

/** Whether a stream of this thread emits it, or a server emits it with such a stream. */
function isEventOfOwnStream(emitter: object, argument: unknown): boolean {
  const stream: any = WeakMapPrototypeHas.$call(threadsInListen, emitter) ? argument : emitter;
  try {
    const owner = stream?.$owningThread;
    return (
      owner !== undefined &&
      !isOfAnotherThread(stream, owner) &&
      !WeakMapPrototypeGet.$call(objectsOfEveryThread, stream)
    );
  } catch {
    // It is restricted, or a revoked Proxy.
    return false;
  }
}

/** Of two threads that each write, call this and read, at least one sees the other's write. */
function synchronize(object: object): void {
  lock(object);
  unlock(object);
}

/** For what goes on working from an event loop, where no Lock of the program can cover it. */
function checkOwner(object: any, what: string): void {
  const owner = object?.$owningThread;
  if (owner !== currentThread().owner) {
    ("unlikely");
    checkOtherOwner(object, owner, what);
  }
}

/** Its thread emits lines from the start, so a listener or an iterator of another would miss some. */
function checkReaderOfLines(lines: object): void {
  if (isOfAnotherThread(lines))
    throwConcurrentAccessError(
      "This readline interface belongs to another thread. Create it on the thread that reads its lines",
    );
}

function guardIteratorOfLines(iterator: AsyncIterator<unknown>, lines: object): void {
  const guarded = (method: Function) =>
    function (this: unknown, argument?: unknown) {
      // A loop that its Thread doesn't wait for goes on elsewhere once that has ended.
      if (isOfAnotherThread(lines) && !isOfEndedThread(lines)) checkReaderOfLines(lines);
      return method.$call(this, argument);
    };
  iterator.next = guarded(iterator.next);
  iterator.return = guarded(iterator.return!);
  iterator.throw = guarded(iterator.throw!);
}

function checkOtherOwner(object: unknown, owner: number | undefined, what: string): void {
  if (isKeptToAnotherThread(object, owner))
    throwConcurrentAccessError(`${what} can only be used by the thread that created it`, object, owner);
}

function isKeptToAnotherThread(object: unknown, owner: number | undefined): boolean {
  return isOfAnotherThread(object, owner) && !WeakMapPrototypeGet.$call(objectsOfEveryThread, object as object);
}

/** `checkOwner`, with a sentence that tells the program what to do instead. */
function refuseOtherThreads(object: any, what: string, instead: string): void {
  const owner = object?.$owningThread;
  if (owner !== currentThread().owner && isKeptToAnotherThread(object, owner))
    throwConcurrentAccessError(`${what} can only be used by the thread that created it. ${instead}`, object, owner);
}

/** Keeps a generator to this thread, or to that of `owned`. A refusal from inside would finish it, and its owner would see a clean end. */
function keepGenerator<T extends Generator | AsyncGenerator>(
  generator: T,
  what: string,
  instead: string,
  owned: object = { $owningThread: becomeOwner() },
): T {
  const checked = (method: Function) =>
    ({
      __proto__: null,
      writable: true,
      configurable: true,
      value(argument: unknown) {
        refuseOtherThreads(owned, what, instead);
        return method.$call(generator, argument);
      },
    }) as PropertyDescriptor;
  Object.$defineProperty(generator, "next", checked(generator.next));
  Object.$defineProperty(generator, "return", checked(generator.return));
  Object.$defineProperty(generator, "throw", checked(generator.throw));
  return generator;
}

/** To put in place of a generator method without parameters, whose body cannot refuse the call. */
function keepGeneratorsOf<T extends Generator | AsyncGenerator>(method: () => T, what: string, instead: string) {
  function kept(this: object): T {
    refuseOtherThreads(this, what, instead);
    return keepGenerator(method.$call(this), what, instead, this);
  }
  return Object.$defineProperty(kept, "name", { __proto__: null, value: method.name } as PropertyDescriptor);
}

/** Before `destroy()` sets its flag. Others can then hand their late callbacks to this thread, which gets an event loop for them. */
function takeLateCalls(stream: any): void {
  if (stream.$owningThread === undefined) return;
  // The heir of a Thread may not have owned anything yet.
  const owner = becomeOwner();
  if (stream.$owningThread !== owner) return;
  const marked = { owner };
  markAsOfThisThread(marked);
  try {
    stream.$takesLateCalls = marked;
  } catch {
    // It is frozen, and goes on refusing them.
  }
}

/** True for a stream of another thread that is destroyed. Otherwise as `checkOwner`. */
function checkOwnerUnlessDestroyed(stream: any): boolean {
  const owner = stream?.$owningThread;
  if (owner !== undefined) {
    if (owner === currentThread().owner) return false;
    if ((stream._writableState || stream._readableState)?.destroyed === true && refusesThisThread(stream)) return true;
  }
  checkOwner(stream, "A stream");
  return false;
}

/**
 * In place of `checkOwner`, where the program calls back a stream. If the stream has been destroyed, its own thread calls `method`.
 * Such a call has no data for the stream: it ends what that thread has begun, as a write that was in flight when a pipeline() failed.
 * By then that Thread has often ended, and the promise behind the call settles on any other.
 */
function checkOwnerOrLeaveCallToIt(
  stream: any,
  method: ((...args: any[]) => unknown) | undefined,
  a?: unknown,
  b?: unknown,
  c?: unknown,
): boolean {
  if (!checkOwnerUnlessDestroyed(stream)) return false;
  if (method === undefined) return true;
  const marked = stream.$takesLateCalls;
  // Its prototype can be a stream of yet another thread.
  if (marked?.owner !== stream.$owningThread) checkOwner(stream, "A stream");
  const asyncContext = $getInternalField($asyncContext as any, 0);
  const call = () => method.$call(stream, a, b, c);
  callOnThreadOf(marked, () => {
    const contextOfTask = $getInternalField($asyncContext as any, 0);
    $putInternalField($asyncContext as any, 0, asyncContext);
    process.nextTick(call);
    $putInternalField($asyncContext as any, 0, contextOfTask);
  });
  return true;
}

/** Called on a stream whose write was in flight when it was destroyed. A net.Socket may have connected again, and still counts that write. */
function finishLateWrite(this: any, error: any, callback: $Node.ErrorCallback): void {
  const state = this._writableState;
  if (state.destroyed) return callback(error);
  if (!state.writing) return;
  const { writecb } = state;
  // The error is not one of the new connection.
  if (error && writecb) state.writecb = () => writecb(error);
  callback();
}

function finishLateFinal(
  this: any,
  onFinish: (stream: any, state: any, error: unknown) => void,
  state: any,
  error: unknown,
): void {
  if (state.destroyed) onFinish(this, state, error);
  else state.pendingcb--;
}

/** Throws what native code would throw for this native SecureContext when it is too late. */
function checkSecureContext(context: unknown): void {
  if (isOfAnotherThread(context)) throwConcurrentAccessError("This SecureContext belongs to another thread", context);
}

function refusalOfSecureContext(context: unknown): Error | undefined {
  try {
    checkSecureContext(context);
  } catch (error) {
    return error as Error;
  }
}

/** If so, the socket is destroyed in a tick, when its user has added an 'error' listener. */
function failsForSecureContext(socket: any, context: unknown): boolean {
  const refusal = refusalOfSecureContext(context);
  if (refusal) process.nextTick(() => socket.destroy(refusal));
  return refusal !== undefined;
}

/** Before a server listens: one that fails to add a name afterwards serves it with the default context. */
function checkContextsOfServerNames(contexts: Map<string, any> | null | undefined): void {
  contexts?.$forEach(({ context }) => checkSecureContext(context));
}

/** Its reader is whoever comes first. For finished() and Bun.spawn(), whose refusals must not depend on that, it is the main thread's. */
function shareStandardInput(stream: any, checkIsReader: (takes: boolean) => void): void {
  exemptFromOwnerCheck(stream, checkIsReader);
  stream.$owningThread = 0;
}

function exemptFromOwnerCheck(object: object, checkIsReader?: (takes: boolean) => void): void {
  WeakMapPrototypeSet.$call(objectsOfEveryThread, object, checkIsReader ?? true);
}

/** Before an adapter adds a listener, which would stay after a later refusal and run on the stream's thread. */
function checkWrapped(stream: any, takesStdin = false): void {
  if (!stream) return;
  if (refusesThisThread(stream))
    throwConcurrentAccessError(
      "This stream belongs to another thread. Wrap it there, and pass the data between the threads",
      stream,
      stream.$owningThread,
    );
  const checkIsReader = WeakMapPrototypeGet.$call(objectsOfEveryThread, stream);
  if (typeof checkIsReader === "function") checkIsReader(takesStdin);
}

function checkWriter(stream: any): void {
  if (refusesWrites(stream)) checkWrapped(stream);
}

/** This takes a process.stdin that nobody reads yet, so validate the arguments first. */
function checkReader(stream: any): void {
  checkWrapped(stream, true);
}

const methodsThatCheckOwner = new SafeWeakMap<object, boolean>();

/** What a program puts in its place may work on any thread. */
function markAsCheckingOwner(method: object, exceptForStdio = false): void {
  WeakMapPrototypeSet.$call(methodsThatCheckOwner, method, exceptForStdio);
}

function checksOwner(method: object): boolean {
  return WeakMapPrototypeHas.$call(methodsThatCheckOwner, method);
}

/** Throws if the first chunk would be refused, which happens in an event, where nothing can catch it. */
function checkDestination(stream: any): void {
  if (refusesWrites(stream)) checkEndOfPipe(stream);
}

function refusesWrites(stream: any): boolean {
  if (!stream || !refusesThisThread(stream) || !checksOwner(stream.write)) return false;
  // The sink of a tty.WriteStream for one of these is shared.
  return !(WeakMapPrototypeGet.$call(methodsThatCheckOwner, stream.write) && (stream.fd === 1 || stream.fd === 2));
}

function checkEndOfPipe(stream: any): void {
  const isHashOrCipher = typeof stream.update === "function";
  refuseOtherThreads(
    stream,
    "A stream",
    isHashOrCipher ? "Create it here, or call update()" : "Create it on the thread that pipes it",
  );
}

/** process.stdout or process.stderr. */
function isSharedOutput(stream: any): boolean {
  return WeakMapPrototypeGet.$call(standardOutputs, stream._writableState) === true;
}

/** Like `failsForSecureContext`. */
function failsForWrappedStream(socket: any, stream: unknown): boolean {
  try {
    checkDestination(stream);
    return false;
  } catch (refusal) {
    process.nextTick(() => socket.destroy(refusal));
    return true;
  }
}

const kPassTheData = "Make this call there, and pass only the data between threads";

/** For the methods of a stream or a socket, and of what is built on one. */
function checkCaller(object: any, what: string): void {
  if (object?.$owningThread !== currentThread().owner) {
    ("unlikely");
    refuseOtherThreads(object, what, kPassTheData);
  }
}

/** A stream of a package has no thread, and neither has a mock that only borrows a prototype. */
function checkCallerIfOwned(object: any, what: string): void {
  const owner = object?.$owningThread;
  if (owner !== currentThread().owner) {
    ("unlikely");
    if (owner !== undefined) refuseOtherThreads(object, what, kPassTheData);
  }
}

function checkGivenStream(stream: any): void {
  checkCallerIfOwned(stream, "A stream");
}

/** A `once` that a refused call does not use up. It takes the `$owningThread` of a request, which it must not keep alive. */
function onceOnThread(owner: number | undefined): Function {
  const token = { $owningThread: owner };
  return (callback: (...args: unknown[]) => unknown) => {
    const callOnce = require("internal/shared").once(callback);
    let isUsed = false;
    return (...args: unknown[]) => {
      if (isUsed) return;
      checkCallerIfOwned(token, "An HTTP message");
      isUsed = true;
      callOnce.$apply(undefined, args);
    };
  };
}

/** A getter, because `for await` is only fast with the original `next`. */
function methodOfIterator(name: string, original: () => Function) {
  function checked(this: any, value: unknown) {
    const { stream } = this;
    // Only a clean end leaves nothing for its owner to miss.
    if (stream?.$owningThread !== undefined && (cannotIterate(stream) || !stream.readableEnded || stream.errored))
      checkCaller(this, "The iterator of a stream");
    return original().$call(this, value);
  }
  return {
    __proto__: null,
    get(this: any) {
      return this.$owningThread === currentThread().owner ? original() : checked;
    },
    set(this: object, value: unknown) {
      const descriptor = { __proto__: null, value, writable: true, enumerable: true, configurable: true };
      Object.$defineProperty(this, name, descriptor);
    },
    configurable: true,
  };
}

const ObjectIsExtensible = Object.isExtensible;
const ObjectSetPrototypeOf = Object.setPrototypeOf;
let prototypeOfIterators: object | undefined;

function createPrototypeOfIterators(inherited: AsyncGenerator): object {
  const prototype = { __proto__: inherited };
  Object.$defineProperty(
    prototype,
    "next",
    methodOfIterator("next", () => inherited.next),
  );
  Object.$defineProperty(
    prototype,
    "return",
    methodOfIterator("return", () => inherited.return),
  );
  Object.$defineProperty(
    prototype,
    "throw",
    methodOfIterator("throw", () => inherited.throw),
  );
  return exclusively(() => (prototypeOfIterators ??= prototype));
}

/** To this thread, because process.stdin has no `$owningThread` that tells its reader. See `keepGenerator`. */
function keepIteratorOf<T extends AsyncGenerator>(stream: unknown, generator: T): T {
  checkGivenStream(stream);
  ObjectSetPrototypeOf(
    generator,
    prototypeOfIterators ?? createPrototypeOfIterators(Object.$getPrototypeOf(generator)),
  );
  (generator as any).$owningThread = becomeOwner();
  return generator;
}

function checkSource(stream: any): void {
  if (stream && refusesThisThread(stream) && checksOwner(stream.pipe) && checksOwner(stream[Symbol.asyncIterator]))
    checkEndOfPipe(stream);
}

function checkPipeline(streams: unknown[]): void {
  for (let i = 1; i < streams.length; i++) {
    const stream = streams[i];
    checkSource(streams[i - 1]);
    if ($inheritsWritableStream(stream) || $inheritsTransformStream(stream)) checkEndOfPipe(stream);
    else checkDestination(stream);
  }
  // Last, because it can make this thread the reader of process.stdin.
  const checkIsReader = WeakMapPrototypeGet.$call(objectsOfEveryThread, streams[0] as object);
  if (typeof checkIsReader !== "function") return;
  // An ordinary function may leave the reading to another thread.
  const next: any = streams[1];
  checkIsReader(
    typeof next?.write === "function" ||
      $inheritsWritableStream(next) ||
      $inheritsTransformStream(next) ||
      require("node:util/types").isGeneratorFunction(next),
  );
}

const threadsInListen = new SafeWeakMap<object, object | undefined>();

/** listen() finds that a server has no socket long before it stores one, and runs the program's code in between. */
function guardListen(prototype: { listen: (...args: any[]) => any }): void {
  const unguarded = prototype.listen;
  function listen(this: object, ...args: any[]) {
    const self = currentThread();
    const earlier = exclusively(() => {
      const found = WeakMapPrototypeGet.$call(threadsInListen, this);
      if (found === undefined) WeakMapPrototypeSet.$call(threadsInListen, this, self);
      return found;
    });
    if (earlier !== undefined && earlier !== self) throw $ERR_SERVER_ALREADY_LISTEN();
    try {
      return unguarded.$apply(this, args);
    } finally {
      WeakMapPrototypeSet.$call(threadsInListen, this, earlier);
    }
  }
  prototype.listen = listen;
}

const socketsCutOff = new SafeWeakMap<object, boolean>();

function warnOfCutOff(what: string): void {
  process.emitWarning(
    `${what} was cut off because its thread has ended. Return or await the promise of that work in the thread's function`,
    { code: "ECONNRESET" },
  );
}

/** For work that also gets an error, which a package can drop, or whose peer sees a normal end. */
function warnOnceOfCutOff(what: string): void {
  // On an ending thread, a "warning" listener could use neither its own streams nor new connections.
  if (!hasWarned(what)) callOnThreadOf(asyncContextOfMainThread as any, () => warnOfCutOff(what));
}

function hasReader(socket: any): boolean {
  return socket.listenerCount("data") + socket.listenerCount("readable") !== 0;
}

/** The reads of the socket are over because its thread is ending, and not because its peer has finished. */
function cutOff(socket: any, isUnrefed: boolean, onlyWarns: boolean, carriesTLS: boolean): void {
  if (wasCutOff(socket)) return;
  WeakMapPrototypeSet.$call(socketsCutOff, socket, isUnrefed || onlyWarns);
  if (isUnrefed || socket.destroyed) return;
  if (onlyWarns) return warnOfCutOff("A connection");
  // It is common to leave the body of a response unread.
  if (!socket._httpMessage && !carriesTLS && hasReader(socket)) warnOnceOfCutOff("A paused connection");
}

function failCutOff(socket: any, error: Error, isBeingRead: boolean): void {
  const isQuiet = excuseIfQuiet(socket, error);
  // A stream around the socket passes the error on.
  WeakMapPrototypeSet.$call(socketsCutOff, error, isQuiet);
  if (socket._httpMessage) {
    // node:http reports a 'close' itself. finished() passes this on in place of an error of its own.
    socket._readableState.errored ??= error;
    socket._writableState.errored ??= error;
    return void socket.destroy();
  }
  if (isQuiet || !(isBeingRead || hasReader(socket))) {
    if (!isQuiet) warnOfCutOff("A connection");
    socket.once("error", () => {});
  }
  socket.destroy(error);
}

/** A response emits no 'error' without a listener, so pipe() would just stop. */
function reportCutOffResponse(request: any, response: any, error: Error): void {
  if (response.destroyed || response.listenerCount("error") + response.listenerCount("aborted") !== 0) return;
  if (request.listenerCount("error") === 0) return process.nextTick(() => request.emit("error", error));
  // That listener is often the `reject` of a promise for the response.
  warnOfCutOff("A connection");
  request.emit("error", error);
}

function wasCutOff(socket: unknown): boolean {
  return WeakMapPrototypeGet.$call(socketsCutOff, socket as object) !== undefined;
}

/** For an error about the closing of `socket`. True if that was unref'd when its thread ended, or has warned. */
function excuseIfQuiet(socket: unknown, error: object): boolean {
  if (WeakMapPrototypeGet.$call(socketsCutOff, socket as object) !== true) return false;
  excuseError(error);
  return true;
}

function excuseIfThreadIsEnding(error: object): void {
  if (isThreadEnding()) excuseError(error);
}

type Signals = {
  signal: AbortSignal;
  next: Signals | undefined;
  /** The thread that has the listener. */
  owner: number;
  /** What waits for the abort to reach this thread. */
  calls: (() => void)[] | undefined;
  /** Not the stdin of a child, which gets no error from the abort. */
  isFailedByAbort: boolean;
  /** Of the writable side. */
  isEndWithheld: boolean;
};

/** Reads what `isNodeStream` reads, whose compiled text gives only a boolean. True for a stream that has no state. */
function stateOfNodeStream(stream: any): unknown {
  return (
    stream._readableState ||
    stream._writableState ||
    (typeof stream.write === "function" && typeof stream.on === "function") ||
    (typeof stream.pipe === "function" && typeof stream.on === "function")
  );
}

function behindProxies(value: any): any {
  while ($isProxyObject(value)) value = $getProxyInternalField(value, $proxyFieldTarget);
  return value;
}

/**
 * For `putsOff`, once a listener of the signal is there to stop `work`.
 * Given the `state` of a stream, it calls no trap of a Proxy.
 */
function stopsWithSignal(work: any, signal: AbortSignal, isFailedByAbort = true, state?: any): void {
  const entry = {
    signal,
    next: work.$abortSignals,
    owner: becomeOwner(),
    calls: undefined,
    isFailedByAbort,
    isEndWithheld: false,
  };
  const isStdio = state ? WeakMapPrototypeGet.$call(objectsOfEveryThread, behindProxies(state)) : work._isStdio;
  const isShared = isStdio || WeakMapPrototypeGet.$call(objectsOfEveryThread, work);
  if (!isShared && ObjectIsExtensible(behindProxies(work))) work.$abortSignals = entry;
}

/** Also while the listeners run, if calls are waiting, which later ones must not overtake. */
function findDueAbort(work: any): Signals | undefined {
  for (let entry: Signals | undefined = work.$abortSignals; entry !== undefined; entry = entry.next) {
    if (!isOfAnotherThread(entry, entry.owner) && (entry.calls !== undefined || isAbortDue(entry.signal))) return entry;
  }
}

function callAfterAbort(entry: Signals, call: () => void): void {
  const earlier = entry.calls;
  if (earlier !== undefined) return void $arrayPush(earlier, call);
  const calls = (entry.calls = [call]);
  const callAll = () => {
    entry.calls = undefined;
    for (let i = 0; i < calls.length; i++) {
      try {
        calls[i]();
      } catch (error) {
        reportError(error);
      }
    }
  };
  const options = require("internal/shared").resistStopPropagation({ __proto__: null, once: true });
  entry.signal.addEventListener("abort", callAll, options);
}

/**
 * Before `work` ends well. Its input may have been cut short because of an abort that has not reached this thread yet.
 * Then `method` is called after that listener, which can't run here: the caller may be in the middle of something, or hold a Lock.
 */
function putsOff(work: object, method: Function, a?: unknown, b?: unknown): boolean {
  const entry = findDueAbort(work);
  if (entry === undefined) return false;
  callAfterAbort(entry, () => void method.$call(work, a, b));
  return true;
}

/** The same for `_final()` and "finish" of a Writable, or for an end that would go with its last write. */
function withholdsFinal(stream: any, state: any, finishMaybe?: Function): boolean {
  const entry = findDueAbort(stream);
  if (entry === undefined || state.finalCalled) return false;
  callAfterAbort(entry, () => {
    entry.isEndWithheld = false;
    if (state.errored) destroyForAbort(stream, entry);
    else finishMaybe?.(stream, state, true);
  });
  return (entry.isEndWithheld = true);
}

/**
 * The same for `end()` of an HTTP message, which counts as ended from now on, and never as finished.
 * As for a destroyed one, its callback is not called: programs take that for success.
 */
function withholdsEndOfMessage(message: any, chunk: unknown): boolean {
  const entry = findDueAbort(message);
  if (entry === undefined || message.finished || message.destroyed) return false;
  const { isAnyArrayBuffer, isArrayBufferView } = require("node:util/types");
  const isBytes = isArrayBufferView(chunk) || isAnyArrayBuffer(chunk);
  if (chunk && typeof chunk !== "string" && typeof chunk !== "function" && !isBytes) return false;
  if (!message.headersSent) message._implicitHeader();
  callAfterAbort(entry, () => {
    destroyForAbort(message, entry);
    // This fails the corked writes. Any earlier it would send them, which can complete the message.
    for (let corks = message.writableCorked; corks > 0; corks--) message.uncork();
  });
  return (entry.isEndWithheld = message.finished = true);
}

/** An "error" meanwhile, such as that of a write after the end, has removed the listener that would do this. */
function destroyForAbort(work: any, entry: Signals): void {
  if (!work.destroyed) work.destroy($makeAbortError(undefined, { cause: entry.signal.reason }));
}

function isEndWithheld(work: any): boolean {
  let entry: Signals | undefined = work.$abortSignals;
  while (entry !== undefined && !entry.isEndWithheld) entry = entry.next;
  return entry !== undefined;
}

/** For `destroy()` without an error, after which a stream whose end is put off would neither end nor fail. */
function errorForWithheldEnd(stream: any): Error | undefined {
  const state = stream._readableState;
  if (!isEndWithheld(stream) && !(state?.ended && !state.endEmitted && state.length === 0)) return;
  const entry = findDueAbort(stream);
  if (!entry?.isFailedByAbort) return;
  // The error of an abort is never uncaught.
  stream.once("error", () => {});
  return $makeAbortError(undefined, { cause: entry.signal.reason });
}

/** `putsOff` for a listener of the socket of `request`, whose peer may be a thread that has seen the abort. */
function putsOffInput(request: any, listener: Function, socket: object, data?: unknown): boolean {
  return putsOff(request, () => request.destroyed || listener.$call(socket, data));
}

/** `putsOff` for an async function, which awaits the result if there is one. */
function dueAbortOf(work: object): Promise<void> | undefined {
  const entry = findDueAbort(work);
  return entry && new Promise(resolve => callAfterAbort(entry, resolve));
}

/** Only if `isAbortDue`. It is resolved once this thread's listeners have run. */
function waitForDueAbort(signal: AbortSignal): Promise<unknown> {
  const { promise, resolve } = Promise.withResolvers();
  signal.addEventListener(
    "abort",
    resolve,
    require("internal/shared").resistStopPropagation({ __proto__: null, once: true }),
  );
  return promise;
}

/** For a callback that a listener of the signal, which this thread has added, calls with an error. It ignores a success until then. */
function unlessAbortIsDue(signal: AbortSignal, callback: Function): (...args: any[]) => void {
  function wrapper(this: unknown, ...args: unknown[]) {
    if (args[0] || !isAbortDue(signal, isOfAnotherThread(wrapper))) callback.$apply(this, args);
  }
  markAsOfThisThread(wrapper);
  return wrapper;
}

/** By their state, which a Proxy or an heir of one has too. */
const standardOutputs = new SafeWeakMap<object, true>();

function markAsStandardOutput(stream: any): void {
  WeakMapPrototypeSet.$call(standardOutputs, stream._writableState, true);
  // Not those of a Worker, which can end.
  if (WeakMapPrototypeGet.$call(objectsOfEveryThread, stream)) exemptFromOwnerCheck(stream._writableState);
}

/** finished() tests a stream's state and then listens, so it would miss what the stream's thread does in between. */
function checkForFinished(stream: any): void {
  const owner = stream?.$owningThread;
  if (owner === undefined && !$inheritsReadableStream(stream) && !$inheritsWritableStream(stream)) return;
  if (owner === currentThread().owner || !isOfAnotherThread(stream, owner)) return;
  if (isSharedOutput(stream)) return;
  throwConcurrentAccessError(
    WeakMapPrototypeGet.$call(objectsOfEveryThread, stream)
      ? "finished() can't wait for process.stdin on a Thread. Use pipeline() on the thread that reads it"
      : "finished() can't wait for a stream of another thread. Call it on the stream's thread, and share the promise",
  );
}

/** Not in eos() itself, which pipeline() and others call halfway through their work. */
function withCheckForFinished<Eos extends Function>(unchecked: Eos): Eos {
  function eos(stream: unknown, options: unknown, callback: unknown) {
    checkForFinished(stream);
    return arguments.length === 2 ? unchecked(stream, options) : unchecked(stream, options, callback);
  }
  return Object.assign(eos, unchecked);
}

function checkHandleToSend(handle: object): void {
  refuseOtherThreads(handle, "A server or socket", "Create it on the thread that calls send()");
}

function checkNotSpawned(what: string, instead?: string): void {
  if (onSpawnedThread())
    throwConcurrentAccessError(`${what} can only be used on the main thread${instead ? ". " + instead : ""}`);
}

export type { ThreadState };

export default {
  onSpawnedThread,
  takeOwnership,
  markAsOfThisThread,
  isOfAnotherThread,
  followSignal,
  isAbortDue,
  stateOfNodeStream,
  stopsWithSignal,
  putsOff,
  putsOffInput,
  findDueAbort,
  withholdsFinal,
  withholdsEndOfMessage,
  isEndWithheld,
  errorForWithheldEnd,
  dueAbortOf,
  waitForDueAbort,
  unlessAbortIsDue,
  callOnThreadOf,
  leavesCallToItsThread,
  leavesCallToHeir,
  keepToThisThread,
  firstAnswerHere,
  answeringHere,
  checkOwnerOrCancel,
  onThisThread,
  eosHere,
  withHandlersOnThisThread,
  here,
  iterateHere,
  thenHere,
  returnToThreadOf,
  refusesThisThread,
  markAsStandardOutput,
  checkForFinished,
  withCheckForFinished,
  cannotIterate,
  isEventOfOwnStream,
  synchronize,
  checkReaderOfLines,
  guardIteratorOfLines,
  mainThread,
  asyncContextOfMainThread,
  currentThread,
  noTickWaits,
  becomeOwner,
  becomeOwnerThatMayMove,
  ofThread,
  perThread,
  lock,
  unlock,
  exclusively,
  storeIfEmpty,
  storeUnderLock,
  pushAtomically,
  claimNumber,
  hasWarned,
  checkOwner,
  refuseOtherThreads,
  keepGenerator,
  keepGeneratorsOf,
  isSharedOutput,
  checkOwnerUnlessDestroyed,
  checkOwnerOrLeaveCallToIt,
  takeLateCalls,
  finishLateWrite,
  finishLateFinal,
  checkSecureContext,
  refusalOfSecureContext,
  failsForSecureContext,
  failsForWrappedStream,
  checkContextsOfServerNames,
  exemptFromOwnerCheck,
  shareStandardInput,
  markAsCheckingOwner,
  checkWrapped,
  checkWriter,
  checkReader,
  kPassTheData,
  checkCaller,
  checkCallerIfOwned,
  checkGivenStream,
  keepIteratorOf,
  onceOnThread,
  checkDestination,
  checkPipeline,
  guardListen,
  isThreadEnding,
  isOfEndedThread,
  visitWhenThreadIsEnding,
  cutOff,
  warnOnceOfCutOff,
  reportCutOffResponse,
  failCutOff,
  wasCutOff,
  excuseIfQuiet,
  excuseIfThreadIsEnding,
  checkHandleToSend,
  checkNotSpawned,
  throwConcurrentAccessError,
  captureCallSites,
};
