// The steps of node:events that have to be atomic where threads share an emitter. emit() needs no lock: a list of listeners is replaced, never changed.
const { lock, unlock } = require("internal/threads");
const { FixedQueue } = require("internal/fixed_queue");

type ListenerList = $Node.Listener[] & { warned?: boolean };
type Listeners = $Node.Listener | ListenerList | undefined;

function reset(emitter: any): void {
  emitter._eventsCount = 0;
  emitter._events = Object.$create(null);
}

function deleteKey(emitter: any, type: any): void {
  if (--emitter._eventsCount === 0) reset(emitter);
  else delete emitter._events[type];
}

/** Answers the list of `type`, if it has more than one listener now. */
function add(emitter: any, type: any, listener: $Node.Listener, prepend: boolean): ListenerList | undefined {
  lock(emitter);
  try {
    if (!emitter._events) reset(emitter);
    const events = emitter._events;
    const existing: Listeners = events[type];
    if (existing === undefined) {
      events[type] = listener;
      emitter._eventsCount++;
      return undefined;
    }
    const list: ListenerList = prepend ? [listener] : [];
    if (typeof existing === "function") $arrayPush(list, existing);
    else {
      for (let i = 0; i < existing.length; i++) $arrayPush(list, existing[i]);
      if (existing.warned) list.warned = true;
    }
    if (!prepend) $arrayPush(list, listener);
    return (events[type] = list);
  } finally {
    unlock(emitter);
  }
}

/** Answers what the "removeListener" event is about, if the listener was there. */
function remove(emitter: any, type: any, listener: $Node.Listener, keepsKey: boolean): Function | undefined {
  lock(emitter);
  try {
    const events = emitter._events;
    const existing: Listeners = events[type];
    if (existing === undefined) return undefined;
    if (typeof existing === "function") {
      if (existing !== listener && existing.listener !== listener) return undefined;
      if (keepsKey) {
        emitter._eventsCount--;
        events[type] = undefined;
      } else deleteKey(emitter, type);
      return existing.listener ?? listener;
    }
    let position = existing.length - 1;
    while (position >= 0 && existing[position] !== listener && existing[position].listener !== listener) position--;
    if (position < 0) return undefined;
    const list: ListenerList = [];
    for (let i = 0; i < existing.length; i++) if (i !== position) $arrayPush(list, existing[i]);
    if (existing.warned) list.warned = true;
    events[type] = list.length === 1 ? list[0] : list;
    return listener.listener ?? listener;
  } finally {
    unlock(emitter);
  }
}

function removeAll(emitter: any, ofEveryType: boolean, type: any): void {
  lock(emitter);
  try {
    if (ofEveryType) reset(emitter);
    else if (emitter._events[type] !== undefined) deleteKey(emitter, type);
  } finally {
    unlock(emitter);
  }
}

/** What the iterator of events.on() holds: events that nobody has asked for yet, or calls of next() that wait. */
class EventQueue {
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

export default { add, remove, removeAll, EventQueue };
