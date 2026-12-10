// Every thread of `new Thread()` runs the same instance of a built-in module. Use this module only behind USES_THREADS.

/** A JSNextTickQueue, whose field 1 is for this module. Undefined on the thread that made the realm. */
const tickQueueOfSpawnedThread: () => any = $newCppFunction(
  "JSNextTickQueue.cpp",
  "jsFunctionTickQueueOfSpawnedThread",
  0,
);
const callExclusively: (fn: () => void) => void = $newCppFunction(
  "JSNextTickQueue.cpp",
  "jsFunctionCallExclusively",
  1,
);

const SafeWeakMap = WeakMap;
const WeakMapPrototypeGet = WeakMap.prototype.get;
const WeakMapPrototypeSet = WeakMap.prototype.set;

const valuesOfMainThread = new SafeWeakMap<object, object>();

function onSpawnedThread(): boolean {
  return tickQueueOfSpawnedThread() !== undefined;
}

/** What `create` answered when this thread first asked with it. It is dropped when the thread ends. */
function ofThread<T extends object>(create: () => T): T {
  const queue = tickQueueOfSpawnedThread();
  let values = queue === undefined ? valuesOfMainThread : $getInternalField(queue, 1);
  if (values === undefined) $putInternalField(queue, 1, (values = new SafeWeakMap()));
  let value = WeakMapPrototypeGet.$call(values, create);
  if (value === undefined) WeakMapPrototypeSet.$call(values, create, (value = create()));
  return value;
}

/** Gives `object` the properties of what `create` answers, each with a value of its own for each thread. */
function definePerThread(object: object, create: () => Record<string, unknown>): void {
  const createForThisObject = () => create();
  const names = Object.$keys(ofThread(createForThisObject));
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    Object.$defineProperty(object, name, {
      __proto__: null,
      get: () => ofThread(createForThisObject)[name],
      set: (value: unknown) => void (ofThread(createForThisObject)[name] = value),
      enumerable: true,
      configurable: true,
    });
  }
}

/** One lock for rare changes to what a module shares. `fn` must not load a module: the thread that is loading it may wait here. */
function exclusively<T>(fn: () => T): T {
  let result!: T;
  callExclusively(() => void (result = fn()));
  return result;
}

export default { tickQueueOfSpawnedThread, onSpawnedThread, ofThread, definePerThread, exclusively };
