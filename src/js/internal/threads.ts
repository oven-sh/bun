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
  callOnThreadOf,
  leavesCallToItsThread,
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
  exemptFromOwnerCheck,
  guardListen,
  isThreadEnding,
  cutOff,
  reportCutOffResponse,
  failCutOff,
  wasCutOff,
  excuseIfQuiet,
  excuseIfThreadIsEnding,
  checkNotSpawned,
  captureCallSites,
};
