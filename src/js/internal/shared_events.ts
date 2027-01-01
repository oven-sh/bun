// The steps of node:events that have to be atomic where threads share an emitter. emit() needs no lock: a list of listeners is replaced, never changed.
const {
  lock,
  unlock,
  exclusively,
  markAsOfThisThread,
  leavesCallToItsThread,
  becomeOwner,
  refuseOtherThreads,
  isSharedOutput,
  ofThread,
  isOfAnotherThread,
  isAbortDue,
} = require("internal/threads");
const { FixedQueue } = require("internal/fixed_queue");

type ListenerList = $Node.Listener[] & { warned?: boolean };
type Listeners = $Node.Listener | ListenerList | undefined;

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

/** Answers the list of `type` if it has more than one listener now, or false if "newListener" has to be emitted first. */
function add(
  emitter: any,
  type: any,
  listener: $Node.Listener,
  prepend: boolean,
  isAnnounced: boolean,
): ListenerList | undefined | false {
  if (IS_COMPILED_AHEAD_OF_TIME) $lockForLibrary(emitter);
  else lock(emitter);
  try {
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
  } finally {
    if (IS_COMPILED_AHEAD_OF_TIME) $unlockForLibrary(emitter);
    else unlock(emitter);
  }
}

/** Answers the listener for which "removeListener" has to be emitted, if it has to. */
function remove(
  emitter: any,
  type: any,
  listener: $Node.Listener,
  keepsKeys: (emitter: any) => unknown,
): Function | undefined {
  if (IS_COMPILED_AHEAD_OF_TIME) $lockForLibrary(emitter);
  else lock(emitter);
  try {
    const events = emitter._events;
    if (events === undefined) return undefined;
    const existing: Listeners = events[type];
    if (existing === undefined) return undefined;
    if (typeof existing === "function") {
      if (existing !== listener && existing.listener !== listener) return undefined;
      emitter._eventsCount--;
      if (keepsKeys(emitter)) events[type] = undefined;
      else if (emitter._eventsCount === 0) emitter._events = Object.$create(null);
      else delete events[type];
      return events.removeListener !== undefined ? (existing.listener ?? listener) : undefined;
    }
    const rest = listWithout(existing, listener);
    if (rest === undefined) return undefined;
    events[type] = rest;
    return events.removeListener !== undefined ? (listener.listener ?? listener) : undefined;
  } finally {
    if (IS_COMPILED_AHEAD_OF_TIME) $unlockForLibrary(emitter);
    else unlock(emitter);
  }
}

/** Null if it has removed them. Otherwise `_events`, which is undefined or has a listener for "removeListener". */
function removeAllUnheard(emitter: any, ofEveryType: boolean, type: any): any {
  lock(emitter);
  try {
    const events = emitter._events;
    if (events === undefined || events.removeListener !== undefined) return events;
    if (ofEveryType) reset(emitter);
    else if (events[type] !== undefined) {
      if (--emitter._eventsCount === 0) emitter._events = Object.$create(null);
      else delete events[type];
    }
    return null;
  } finally {
    unlock(emitter);
  }
}

function clear(emitter: any): void {
  lock(emitter);
  try {
    reset(emitter);
  } finally {
    unlock(emitter);
  }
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

  /** Then the abort is to end it, since the source may have stopped early because of that. */
  isAbortDue(signal: unknown): boolean {
    const remove = this.#removeFromSignal;
    return remove !== undefined && isAbortDue(signal, isOfAnotherThread(remove));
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

const kForwardEvents = "Forward the events to an EventEmitter, which any thread can iterate";

/** What the iterator of events.on() holds: events that nobody has asked for yet, or calls of next() that wait. */
class EventQueue extends Wait {
  size = 0;
  paused = false;
  #events = new FixedQueue<unknown>();
  #waiting = new FixedQueue<Promise<unknown>>();
  #error: unknown = null;
  #finished = false;
  #isOfEventTarget = false;
  declare $owningThread: number | undefined;

  /** The iterator resumes its source and removes its listeners, which some sources allow only on their own thread. */
  constructor(source: any) {
    super();
    const hasOwner = source?.$owningThread !== undefined && !isSharedOutput(source);
    if (hasOwner) refuseOtherThreads(source, "This emitter", kForwardEvents);
    this.$owningThread = hasOwner ? becomeOwner() : undefined;
  }

  /** Only this thread can remove them. */
  didListenToEventTarget(removeAll: () => void): void {
    markAsOfThisThread(removeAll);
    this.#isOfEventTarget = true;
  }

  removeListeners(removeAll: () => void): void {
    if (!this.#isOfEventTarget || !leavesCallToItsThread(removeAll)) removeAll();
  }

  checkThread(): void {
    if (this.$owningThread !== undefined) refuseOtherThreads(this, "This iterator", kForwardEvents);
  }

  next(emitter: any, lowWatermark: number): Promise<unknown> {
    this.checkThread();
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

const newRejectionState = () => ({ emitter: undefined as unknown });

/** In place of turning off the emitter's `kCapture` for a while, which other threads would see. */
function emitRejection(emitter: any, error: unknown): void {
  const state = ofThread(newRejectionState);
  state.emitter = emitter;
  try {
    emitter.emit("error", error);
  } finally {
    state.emitter = undefined;
  }
}

function isEmittingRejection(emitter: unknown): boolean {
  return ofThread(newRejectionState).emitter === emitter;
}

export default { add, remove, removeAllUnheard, clear, emitRejection, isEmittingRejection, Wait, EventQueue };
