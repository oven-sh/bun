// Every thread of `new Thread()` runs the same instance of a built-in module. Use this module only behind USES_THREADS.

/** False on the thread that made the realm, which may be a Worker's. */
const onSpawnedThread: () => boolean = $newCppFunction("InternalThreads.cpp", "jsIsOnSpawnedThread", 0);
/** While it closes what did not keep it alive. */
const isThreadEnding: () => boolean = $newCppFunction("InternalThreads.cpp", "jsIsThreadEnding", 0);
/** This Thread does not report it as uncaught or unhandled. It must be new. */
const excuseError: (error: object) => void = $newCppFunction("InternalThreads.cpp", "jsExcuseError", 1);
const ownerOfNewObjects: () => number = $newCppFunction("InternalThreads.cpp", "jsBecomeOwner", 0);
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
/** Before reading `aborted` of the program's signal. Otherwise a `true` counts as told to the program, whose next listener gets no event. */
const followSignal: (signal: unknown) => void = $newCppFunction("InternalThreads.cpp", "jsFollowSignal", 1);
/** In a task of its event loop. If it is a `resolve` function, what is awaiting that goes on there. */
const callOnThreadOf: (object: object, callback: () => void) => void = $newCppFunction(
  "InternalThreads.cpp",
  "jsCallOnThreadOf",
  2,
);
const throwConcurrentAccessError: (message: string) => never = $newCppFunction(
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
const objectsOfEveryThread = new SafeWeakMap<object, true>();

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

/** Whether the Thread that marked it has ended, in whose name `method` is then called. One that is alive may be waiting for this one. */
function leavesCallToHeir(marked: object, method: () => void, receiver: object): boolean {
  if (!isOfAnotherThread(marked) || !isOfEndedThread(marked)) return false;
  // Once the caller has added its handlers, or a failure could be reported as unhandled.
  Promise.$resolve().$then(() => callOnThreadOf(marked, () => method.$call(receiver)));
  return true;
}

/** For `checkOwnerOrCancel`. */
function keepToThisThread(object: any): void {
  markAsOfThisThread(object);
  object.$owningThread = becomeOwner();
}

const newWatchForEnd = (): { hasBegunToEnd?: () => boolean } => ({ hasBegunToEnd: undefined });

/** A task revives a Thread that is ending, but not the unref'd timers that it has canceled, such as that of a socket. */
function watchForEnd(): () => boolean {
  const watch = ofThread(newWatchForEnd);
  if (watch.hasBegunToEnd === undefined || watch.hasBegunToEnd()) {
    let timer: any = setTimeout(() => (timer = watch.hasBegunToEnd = undefined), 2 ** 31 - 1);
    timer.unref?.();
    watch.hasBegunToEnd = () => timer?._destroyed === true;
  }
  return watch.hasBegunToEnd;
}

type Answer = (error: unknown, result?: any, family?: unknown) => void;

/**
 * Calls `deliver` on this thread. Another thread that calls claims the answer, or a later call here would overtake its task.
 * Only an error can follow that, and cancels a result that has not arrived. Until then every call counts, as without threads.
 */
function answerHere(deliver: Answer, hasBegunToEnd?: () => boolean): Answer {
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
      if (!hasAskerAnswered) arrive(refusal);
      return;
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
function answeringHere<Lookup extends Function>(lookup: Lookup, connection?: () => unknown): Lookup {
  return function (host: string, options: any, callback: Answer) {
    const { all } = options;
    const askedFor = connection?.();
    const hasBegunToEnd = connection && onSpawnedThread() ? watchForEnd() : undefined;
    const answer = answerHere((error, result, family) => {
      if (connection?.() === askedFor) callback(error, result, family);
    }, hasBegunToEnd);
    return lookup(host, options, (error: unknown, result: any, family: unknown) =>
      answer(error, all && !error && $isObject(result) ? copyAddresses(result as any) : result, family),
    );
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

function checkOtherOwner(object: unknown, owner: number | undefined, what: string): void {
  if (isKeptToAnotherThread(object, owner))
    throwConcurrentAccessError(`${what} can only be used by the thread that created it`);
}

function isKeptToAnotherThread(object: unknown, owner: number | undefined): boolean {
  return isOfAnotherThread(object, owner) && !WeakMapPrototypeGet.$call(objectsOfEveryThread, object as object);
}

/** `checkOwner`, with a sentence that tells the program what to do instead. */
function refuseOtherThreads(object: any, what: string, instead: string): void {
  const owner = object?.$owningThread;
  if (owner !== currentThread().owner && isKeptToAnotherThread(object, owner))
    throwConcurrentAccessError(`${what} can only be used by the thread that created it. ${instead}`);
}

/** Keeps a generator to this thread, or to that of `owned`. A refusal from inside would finish it, and its owner would see a clean end. */
function keepGenerator<T extends Generator | AsyncGenerator>(
  generator: T,
  what: string,
  instead: string,
  owned: object = { $owningThread: becomeOwner() },
): T {
  return {
    __proto__: Object.$getPrototypeOf(generator),
    next(value: unknown) {
      refuseOtherThreads(owned, what, instead);
      return generator.next(value);
    },
    return(value: unknown) {
      refuseOtherThreads(owned, what, instead);
      return generator.return(value);
    },
    throw(error: unknown) {
      refuseOtherThreads(owned, what, instead);
      return generator.throw(error);
    },
  } as unknown as T;
}

/** To put in place of a generator method without parameters, whose body cannot refuse the call. */
function keepGeneratorsOf<T extends Generator | AsyncGenerator>(method: () => T, what: string, instead: string) {
  function kept(this: object): T {
    refuseOtherThreads(this, what, instead);
    return keepGenerator(method.$call(this), what, instead, this);
  }
  return Object.$defineProperty(kept, "name", { __proto__: null, value: method.name } as PropertyDescriptor);
}

/** Throws what native code would throw for this native SecureContext when it is too late. */
function checkSecureContext(context: unknown): void {
  if (isOfAnotherThread(context)) throwConcurrentAccessError("This SecureContext belongs to another thread");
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

function exemptFromOwnerCheck(object: object): void {
  WeakMapPrototypeSet.$call(objectsOfEveryThread, object, true);
}

const methodsThatCheckOwner = new SafeWeakMap<object, true>();

/** What a program puts in its place may work on any thread. */
function markAsCheckingOwner(method: object): void {
  WeakMapPrototypeSet.$call(methodsThatCheckOwner, method, true);
}

function checksOwner(method: object): boolean {
  return WeakMapPrototypeHas.$call(methodsThatCheckOwner, method);
}

/** Throws if the first chunk would be refused, which happens in an event, where nothing can catch it. */
function checkDestination(stream: any): void {
  if (!stream || !refusesThisThread(stream) || !checksOwner(stream.write)) return;
  // The sink of a tty.WriteStream for one of these is shared.
  if (stream.fd !== 1 && stream.fd !== 2) checkCaller(stream, "A stream");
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
    checkOwner(stream, "A stream");
}

function checkPipeline(streams: unknown[]): void {
  for (let i = 1; i < streams.length; i++) {
    const stream = streams[i];
    checkSource(streams[i - 1]);
    if ($inheritsWritableStream(stream) || $inheritsTransformStream(stream)) checkOwner(stream, "A stream");
    else checkDestination(stream);
  }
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

function warnOfCutOff(): void {
  process.emitWarning("A connection was cut off because its thread has ended", { code: "ECONNRESET" });
}

/** The reads of the socket are over because its thread is ending, and not because its peer has finished. */
function cutOff(socket: any, isUnrefed: boolean, onlyWarns: boolean): void {
  if (wasCutOff(socket)) return;
  WeakMapPrototypeSet.$call(socketsCutOff, socket, isUnrefed || onlyWarns);
  if (!isUnrefed && onlyWarns && !socket.destroyed) warnOfCutOff();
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
  if (isQuiet || !(isBeingRead || socket.listenerCount("data") + socket.listenerCount("readable") !== 0)) {
    if (!isQuiet) warnOfCutOff();
    socket.once("error", () => {});
  }
  socket.destroy(error);
}

/** A response emits no 'error' without a listener, so pipe() would just stop. */
function reportCutOffResponse(request: any, response: any, error: Error): void {
  if (response.destroyed || response.listenerCount("error") + response.listenerCount("aborted") !== 0) return;
  if (request.listenerCount("error") === 0) return process.nextTick(() => request.emit("error", error));
  // That listener is often the `reject` of a promise for the response.
  warnOfCutOff();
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

function checkNotSpawned(what: string): void {
  if (onSpawnedThread()) throwConcurrentAccessError(`${what} can only be used on the main thread`);
}

export type { ThreadState };

export default {
  onSpawnedThread,
  takeOwnership,
  markAsOfThisThread,
  isOfAnotherThread,
  followSignal,
  callOnThreadOf,
  leavesCallToItsThread,
  leavesCallToHeir,
  keepToThisThread,
  firstAnswerHere,
  answeringHere,
  checkOwnerOrCancel,
  onThisThread,
  withHandlersOnThisThread,
  here,
  iterateHere,
  thenHere,
  returnToThreadOf,
  refusesThisThread,
  cannotIterate,
  isEventOfOwnStream,
  synchronize,
  mainThread,
  asyncContextOfMainThread,
  currentThread,
  noTickWaits,
  becomeOwner,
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
  checkSecureContext,
  refusalOfSecureContext,
  failsForSecureContext,
  failsForWrappedStream,
  checkContextsOfServerNames,
  exemptFromOwnerCheck,
  markAsCheckingOwner,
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
  cutOff,
  reportCutOffResponse,
  failCutOff,
  wasCutOff,
  excuseIfQuiet,
  excuseIfThreadIsEnding,
  checkNotSpawned,
  throwConcurrentAccessError,
  captureCallSites,
};
