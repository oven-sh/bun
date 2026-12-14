// The steps of node:events that have to be atomic where threads share an emitter. emit() needs no lock: a list of listeners is replaced, never changed.
const {
  lock,
  unlock,
  exclusively,
  currentThread,
  markAsOfThisThread,
  leavesCallToItsThread,
} = require("internal/threads");
const { FixedQueue } = require("internal/fixed_queue");

// Every emitter has the same lock, so no code of the program may run under it: that can wait for a thread that wants the lock.
const keepsToData: (emitter: object, type: PropertyKey) => boolean = $newCppFunction(
  "InternalThreads.cpp",
  "jsKeepsListenersInPlainProperties",
  2,
);
const targetOfProxy: (object: object) => object = $newCppFunction("InternalThreads.cpp", "jsTargetOfProxy", 1);
const createLock: () => object = $newCppFunction("InternalThreads.cpp", "jsCreateLock", 0);
const ownKeys = Reflect.ownKeys;
const WeakSetPrototypeHas = WeakSet.prototype.has;
const WeakSetPrototypeAdd = WeakSet.prototype.add;
const hold: <T>(lock: object, fn: () => T) => T = $newCppFunction("InternalThreads.cpp", "jsHoldLock", 2);

type ListenerList = $Node.Listener[] & { warned?: boolean };
type Listeners = $Node.Listener | ListenerList | undefined;

/** The emitters that can run code of the program, each with the target if it is a Proxy. Added to under the lock of all. */
const emittersWithCode = new WeakSet<object>();
let lockOfCode: object | undefined;
let holderOfCode: object | undefined;

/** Asked under the lock of all. */
function runsNoCode(emitter: object, type: PropertyKey): boolean {
  if (lockOfCode !== undefined && WeakSetPrototypeHas.$call(emittersWithCode, emitter)) return false;
  return keepsToData(emitter, type);
}

/** Whoever waits for this lock lets others go on, the thread among them that the code waits for. From then on all calls on the emitter take it. */
function withCode<T>(emitter: object, steps: () => T): T {
  const target = targetOfProxy(emitter);
  lock(target);
  try {
    lockOfCode ??= createLock();
    WeakSetPrototypeAdd.$call(emittersWithCode, target);
  } finally {
    unlock(target);
  }
  const thread = currentThread();
  if (holderOfCode === thread) return steps();
  return hold(lockOfCode, () => {
    holderOfCode = thread;
    try {
      return steps();
    } finally {
      holderOfCode = undefined;
    }
  });
}

function keyOf(type: any): PropertyKey {
  return (typeof type === "object" && type !== null) || typeof type === "function"
    ? ownKeys({ __proto__: null, [type]: undefined })[0]
    : type;
}

// These read and store the same properties of an emitter, in the same order, as node:events does without threads: a Proxy can tell.

function reset(emitter: any): any {
  const events = (emitter._events = Object.$create(null));
  emitter._eventsCount = 0;
  return events;
}

function listWith(list: $Node.Listener[], listener: $Node.Listener, prepend: boolean): ListenerList {
  const count = list.length;
  const copy = $newArrayWithSize<$Node.Listener>(count + 1);
  const shift = prepend ? 1 : 0;
  copy[prepend ? 0 : count] = listener;
  for (let i = 0; i < count; i++) copy[i + shift] = list[i];
  if ((list as ListenerList).warned) (copy as ListenerList).warned = true;
  return copy;
}

/** Undefined if it is not in the list. */
function listWithout(list: $Node.Listener[], listener: $Node.Listener): Listeners {
  let position = list.length - 1;
  while (position >= 0 && list[position] !== listener && list[position].listener !== listener) position--;
  if (position < 0) return undefined;
  const count = list.length;
  // As ahead-of-time/node/events.ts does without threads.
  if (IS_COMPILED_AHEAD_OF_TIME && count === 2) return list[1 - position];
  const copy = $newArrayWithSize<$Node.Listener>(count - 1);
  for (let i = 0; i < position; i++) copy[i] = list[i];
  for (let i = position + 1; i < count; i++) copy[i - 1] = list[i];
  if ((list as ListenerList).warned) (copy as ListenerList).warned = true;
  return count === 2 ? copy[0] : copy;
}

function addUnlocked(
  emitter: any,
  type: any,
  listener: $Node.Listener,
  prepend: boolean,
  isAnnounced: boolean,
): ListenerList | undefined | false {
  let events = emitter._events;
  if (!events) events = reset(emitter);
  else if (!isAnnounced && events.newListener !== undefined) return false;
  const existing: Listeners = events[type];
  if (existing === undefined) {
    events[type] = listener;
    emitter._eventsCount++;
    return undefined;
  }
  if (typeof existing === "function") return (events[type] = prepend ? [listener, existing] : [existing, listener]);
  return (events[type] = listWith(existing, listener, prepend));
}

/** Answers the list of `type` if it has more than one listener now, or false if "newListener" has to be emitted first. */
function add(
  emitter: any,
  type: any,
  listener: $Node.Listener,
  prepend: boolean,
  isAnnounced: boolean,
): ListenerList | undefined | false {
  type = keyOf(type);
  if (IS_COMPILED_AHEAD_OF_TIME) $lockForLibrary(emitter);
  else lock(emitter);
  try {
    if (runsNoCode(emitter, type)) return addUnlocked(emitter, type, listener, prepend, isAnnounced);
  } finally {
    if (IS_COMPILED_AHEAD_OF_TIME) $unlockForLibrary(emitter);
    else unlock(emitter);
  }
  return withCode(emitter, () => addUnlocked(emitter, type, listener, prepend, isAnnounced));
}

/** `rest` is undefined if it was the only one. */
function storeRest(emitter: any, events: any, type: any, rest: Listeners, keepsKeys: (emitter: any) => unknown): void {
  if (rest !== undefined) {
    events[type] = rest;
    return;
  }
  emitter._eventsCount--;
  if (keepsKeys(emitter)) events[type] = undefined;
  else if (emitter._eventsCount === 0) emitter._events = Object.$create(null);
  else delete events[type];
}

/** Answers the listener for which "removeListener" has to be emitted, if it has to. */
function remove(
  emitter: any,
  type: any,
  listener: $Node.Listener,
  keepsKeys: (emitter: any) => unknown,
): Function | undefined {
  type = keyOf(type);
  // Other threads can change the list each time.
  for (let tries = 0; tries < 8; tries++) {
    let existing: Listeners;
    if (IS_COMPILED_AHEAD_OF_TIME) $lockForLibrary(emitter);
    else lock(emitter);
    try {
      if (!runsNoCode(emitter, type)) break;
      existing = emitter._events?.[type];
    } finally {
      if (IS_COMPILED_AHEAD_OF_TIME) $unlockForLibrary(emitter);
      else unlock(emitter);
    }
    if (existing === undefined) return undefined;
    // This can call an accessor or a Proxy of the program.
    const isOnly = typeof existing === "function";
    if (isOnly && existing !== listener && (existing as $Node.Listener).listener !== listener) return undefined;
    const rest = isOnly ? undefined : listWithout(existing as ListenerList, listener);
    if (!isOnly && rest === undefined) return undefined;
    let isHeard: boolean;
    if (IS_COMPILED_AHEAD_OF_TIME) $lockForLibrary(emitter);
    else lock(emitter);
    try {
      if (!runsNoCode(emitter, type)) break;
      const events = emitter._events;
      if (events?.[type] !== existing) continue;
      storeRest(emitter, events, type, rest, keepsKeys);
      isHeard = events.removeListener !== undefined;
    } finally {
      if (IS_COMPILED_AHEAD_OF_TIME) $unlockForLibrary(emitter);
      else unlock(emitter);
    }
    if (!isHeard) return undefined;
    return (isOnly ? (existing as $Node.Listener) : listener).listener ?? listener;
  }
  return withCode(emitter, () => {
    const events = emitter._events;
    if (events === undefined) return undefined;
    const existing: Listeners = events[type];
    if (existing === undefined) return undefined;
    if (typeof existing === "function") {
      if (existing !== listener && existing.listener !== listener) return undefined;
      storeRest(emitter, events, type, undefined, keepsKeys);
      return events.removeListener !== undefined ? (existing.listener ?? listener) : undefined;
    }
    const rest = listWithout(existing, listener);
    if (rest === undefined) return undefined;
    storeRest(emitter, events, type, rest, keepsKeys);
    return events.removeListener !== undefined ? (listener.listener ?? listener) : undefined;
  });
}

function atomically<T>(emitter: any, type: PropertyKey, steps: () => T): T {
  lock(emitter);
  try {
    if (runsNoCode(emitter, type)) return steps();
  } finally {
    unlock(emitter);
  }
  return withCode(emitter, steps);
}

/** Null if it has removed them. Otherwise `_events`, which is undefined or has a listener for "removeListener". */
function removeAllUnheard(emitter: any, ofEveryType: boolean, type: any): any {
  type = keyOf(type);
  return atomically(emitter, type, () => {
    const events = emitter._events;
    if (events === undefined || events.removeListener !== undefined) return events;
    if (ofEveryType) reset(emitter);
    else if (events[type] !== undefined) {
      if (--emitter._eventsCount === 0) emitter._events = Object.$create(null);
      else delete events[type];
    }
    return null;
  });
}

function clear(emitter: any): void {
  atomically(emitter, "error", () => reset(emitter));
}

/** A wait for events, which any thread can end, also before everything is there that it listens with. */
class Wait {
  isOver = false;
  #removeFromSignal: (() => void) | undefined;

  /** Only the thread that waits can remove its "abort" listener. */
  didListenToSignal(remove: () => void): void {
    markAsOfThisThread(remove);
    const isOver = exclusively(() => {
      this.#removeFromSignal = remove;
      return this.isOver;
    });
    if (isOver) remove();
  }

  hasEnded(): boolean {
    return exclusively(() => this.isOver);
  }

  end(): void {
    const remove = exclusively(() => {
      this.isOver = true;
      return this.#removeFromSignal;
    });
    if (remove !== undefined && !leavesCallToItsThread(remove)) remove();
  }
}

/** What the iterator of events.on() holds: events that nobody has asked for yet, or calls of next() that wait. */
class EventQueue extends Wait {
  size = 0;
  paused = false;
  #events = new FixedQueue<unknown>();
  #waiting = new FixedQueue<Promise<unknown>>();
  #error: unknown = null;
  #finished = false;

  next(emitter: any, lowWatermark: number): Promise<unknown> {
    let value: unknown;
    let error: unknown;
    let done = false;
    let resumes = false;
    lock(this);
    try {
      if (this.size !== 0) {
        value = this.#events.shift();
        resumes = --this.size < lowWatermark && this.paused;
        if (resumes) this.paused = false;
      } else if (this.#error) {
        error = this.#error;
        this.#error = null;
      } else if (this.#finished) {
        done = true;
      } else {
        const promise = $newPromise<unknown>();
        this.#waiting.push(promise);
        return promise;
      }
    } finally {
      unlock(this);
    }
    if (resumes) emitter.resume();
    return error ? Promise.$reject(error) : Promise.$resolve({ value, done });
  }

  push(value: unknown, emitter: any, highWatermark: number): void {
    let waiting: Promise<unknown> | null;
    let pauses = false;
    lock(this);
    try {
      waiting = this.#waiting.shift();
      if (waiting === null) {
        this.#events.push(value);
        pauses = ++this.size > highWatermark && !this.paused;
        if (pauses) this.paused = true;
      }
    } finally {
      unlock(this);
    }
    if (waiting !== null) $resolvePromiseWithFirstResolvingFunctionCallCheck(waiting, { value, done: false });
    if (!pauses) return;
    emitter.pause();
    // The resume() of another thread may have come before that.
    if (!this.paused && !this.#finished) emitter.resume();
  }

  fail(error: unknown): void {
    let waiting: Promise<unknown> | null;
    lock(this);
    try {
      waiting = this.#waiting.shift();
      if (waiting === null) this.#error = error;
    } finally {
      unlock(this);
    }
    if (waiting !== null) $rejectPromiseWithFirstResolvingFunctionCallCheck(waiting, error);
  }

  close(doneResult: IteratorResult<unknown>): void {
    for (;;) {
      let waiting: Promise<unknown> | null;
      lock(this);
      try {
        this.#finished = true;
        this.paused = false;
        waiting = this.#waiting.shift();
      } finally {
        unlock(this);
      }
      if (waiting === null) return;
      $resolvePromiseWithFirstResolvingFunctionCallCheck(waiting, doneResult);
    }
  }
}

export default { add, remove, removeAllUnheard, clear, Wait, EventQueue };
