// Every thread of `new Thread()` runs the same instance of a built-in module. Use this module only behind USES_THREADS.

/** False on the thread that made the realm, which may be a Worker's. */
const onSpawnedThread: () => boolean = $newCppFunction("InternalThreads.cpp", "jsFunctionIsOnSpawnedThread", 0);
/** Without this, an object that is not native is of all Threads that share the VM that allocated it. */
const takeOwnership: (object: object) => void = $newCppFunction("InternalThreads.cpp", "jsFunctionTakeOwnership", 1);
/** `takeOwnership` of an object that `callOnThreadOf` may be given. */
const markAsOfThisThread: (object: object) => void = $newCppFunction(
  "InternalThreads.cpp",
  "jsFunctionMarkAsOfThisThread",
  1,
);
const isOfAnotherThread: (value: unknown) => boolean = $newCppFunction(
  "InternalThreads.cpp",
  "jsFunctionIsOfAnotherThread",
  1,
);
/** In a task of its event loop. */
const callOnThreadOf: (object: object, callback: () => void) => void = $newCppFunction(
  "InternalThreads.cpp",
  "jsFunctionCallOnThreadOf",
  2,
);
const throwConcurrentAccessError: (message: string) => never = $newCppFunction(
  "InternalThreads.cpp",
  "jsFunctionThrowConcurrentAccessError",
  1,
);
/** A JSNextTickQueue, whose field 1 is for this module. */
const tickQueueOfSpawnedThread: () => any = $newCppFunction(
  "InternalThreads.cpp",
  "jsFunctionTickQueueOfSpawnedThread",
  0,
);
/** In place of a change to Error.prepareStackTrace and Error.stackTraceLimit, which other threads would see. */
const captureCallSites: (limit: number, below: Function) => any[] = $newCppFunction(
  "FormatStackTraceForJS.cpp",
  "jsFunctionCaptureCallSites",
  2,
);
/** Many objects have the same lock. Until `unlock`: call nothing of the program, load no module, lock no other object. */
const lock: (object: unknown) => void = $newCppFunction("InternalThreads.cpp", "jsFunctionLockForBuiltinModule", 1);
const unlock: (object: unknown) => void = $newCppFunction("InternalThreads.cpp", "jsFunctionUnlockForBuiltinModule", 1);

const SafeWeakMap = WeakMap;
const WeakMapPrototypeGet = WeakMap.prototype.get;
const WeakMapPrototypeSet = WeakMap.prototype.set;

/** It is dropped when the thread ends. */
interface SpawnedThread {
  tickQueue: any;
  asyncContext: typeof $asyncContext;
  firstTick: import("./process/thread_ticks").QueuedTick | undefined;
  lastTick: import("./process/thread_ticks").QueuedTick | undefined;
  values: WeakMap<object, object>;
}

const valuesOfMainThread = new SafeWeakMap<object, object>();
const objectsOfEveryThread = new SafeWeakMap<object, true>();

function spawnedThread(): SpawnedThread | undefined {
  const tickQueue = tickQueueOfSpawnedThread();
  if (tickQueue === undefined) return undefined;
  let thread = $getInternalField(tickQueue, 1) as SpawnedThread | undefined;
  if (thread === undefined) {
    thread = {
      tickQueue,
      asyncContext: $asyncContext,
      firstTick: undefined,
      lastTick: undefined,
      values: new SafeWeakMap(),
    };
    $putInternalField(tickQueue, 1, thread);
  }
  return thread;
}

/** What `create` answered when this thread first asked with it. */
function ofThread<T extends object>(create: () => T): T {
  const values = spawnedThread()?.values ?? valuesOfMainThread;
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

/** For what goes on working from an event loop, where no Lock of the program can cover it. */
function checkOwner(object: unknown, what: string): void {
  if (isOfAnotherThread(object) && !WeakMapPrototypeGet.$call(objectsOfEveryThread, object as object))
    throwConcurrentAccessError(`${what} can only be used by the thread that created it`);
}

function exemptFromOwnerCheck(object: object): void {
  WeakMapPrototypeSet.$call(objectsOfEveryThread, object, true);
}

const threadsInListen = new SafeWeakMap<object, object | undefined>();

/** listen() finds that a server has no socket long before it stores one, and runs the program's code in between. */
function guardListen(prototype: { listen: (...args: any[]) => any }): void {
  const unguarded = prototype.listen;
  function listen(this: object, ...args: any[]) {
    const self = spawnedThread() ?? valuesOfMainThread;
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

export default {
  onSpawnedThread,
  takeOwnership,
  markAsOfThisThread,
  isOfAnotherThread,
  callOnThreadOf,
  leavesCallToItsThread,
  spawnedThread,
  ofThread,
  perThread,
  lock,
  unlock,
  exclusively,
  checkOwner,
  exemptFromOwnerCheck,
  guardListen,
  checkNotSpawned,
  captureCallSites,
};
