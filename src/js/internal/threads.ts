// Every thread of `new Thread()` runs the same instance of a built-in module. Use this module only behind USES_THREADS.

/** False on the thread that made the realm, which may be a Worker's. */
const onSpawnedThread: () => boolean = $newCppFunction("InternalThreads.cpp", "jsIsOnSpawnedThread", 0);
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
/** In a task of its event loop. */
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

/** Whether another thread made and marked `fn`, which then calls it. An event of process.stdout reaches the pipes of every thread. */
function leavesCallToItsThread(fn: (argument?: any) => void, argument?: unknown): boolean {
  if (!isOfAnotherThread(fn)) return false;
  callOnThreadOf(fn, () => fn(argument));
  return true;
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

/** To await. A promise could be settled before the `await`, which would then go on where it is. */
function returnToThreadOf(marked: object) {
  return { then: (resolve: () => void) => callOnThreadOf(marked, resolve) };
}

/** Whether it has an `$owningThread` for which `checkOwner` would throw. */
function refusesThisThread(stream: any): boolean {
  const owner = stream.$owningThread;
  if (owner === undefined || owner === currentThread().owner) return false;
  return isOfAnotherThread(stream, owner) && !WeakMapPrototypeGet.$call(objectsOfEveryThread, stream);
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
  if (isOfAnotherThread(object, owner) && !WeakMapPrototypeGet.$call(objectsOfEveryThread, object as object))
    throwConcurrentAccessError(`${what} can only be used by the thread that created it`);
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

function checkNotSpawned(what: string): void {
  if (onSpawnedThread()) throwConcurrentAccessError(`${what} can only be used on the main thread`);
}

export type { ThreadState };

export default {
  onSpawnedThread,
  takeOwnership,
  markAsOfThisThread,
  isOfAnotherThread,
  callOnThreadOf,
  leavesCallToItsThread,
  onThisThread,
  withHandlersOnThisThread,
  returnToThreadOf,
  refusesThisThread,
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
  checkOwner,
  checkSecureContext,
  refusalOfSecureContext,
  failsForSecureContext,
  checkContextsOfServerNames,
  exemptFromOwnerCheck,
  guardListen,
  checkNotSpawned,
  captureCallSites,
};
