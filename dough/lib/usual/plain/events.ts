"use dough";
const kShapeMode = Symbol("shapeMode"), kCapture = Symbol("kCapture"), captureRejectionSymbol = Symbol.for("nodejs.rejection"), errorMonitor = Symbol.for("events.errorMonitor");
let defaultMaxListeners = 10;

function mustBeListener(f) {
  if (typeof f !== "function") $$mustBe("listener", "of type function", f);
}

function mustBeCount(n, name) {
  if (typeof n !== "number") $$mustBe(name, "of type number", n);
  if (n !== n || n < 0) $$isOutOfRange(name, ">= 0", n);
}

function EventEmitter(options) {
  if (this._events === undefined || this._events === Object.getPrototypeOf(this)._events) {
    this._events = Object.create(null);
    this._eventsCount = 0;
    this[kShapeMode] = false;
  } else {
    this[kShapeMode] = true;
  }
  this._maxListeners ??= undefined;
  $$check(!options?.captureRejections || options.captureRejections === true);
  this[kCapture] = options?.captureRejections ? true : EventEmitter.prototype[kCapture];
}

function failLater(emitter, reason, name, args) {
  if (typeof emitter[captureRejectionSymbol] === "function") return emitter[captureRejectionSymbol](reason, name, ...args);
  const old = emitter[kCapture];
  try {
    emitter[kCapture] = false;
    emitter.emit("error", reason);
  } finally {
    emitter[kCapture] = old;
  }
}

function run(emitter, f, name, args) {
  const result = f.apply(emitter, args);
  if (emitter[kCapture] && name !== "error" && result instanceof Promise) result.then(undefined, reason => process.nextTick(failLater, emitter, reason, name, args));
}

function add(emitter, name, f, isFirst) {
  mustBeListener(f);
  if (!emitter._events) (emitter._events = Object.create(null)), (emitter._eventsCount = 0);
  else if (emitter._events.newListener) emitter.emit("newListener", name, f.listener ?? f);
  const events = emitter._events, old = events[name];
  if (!old) {
    events[name] = f;
    emitter._eventsCount = (emitter._eventsCount ?? 0) + 1;
    return emitter;
  }
  const rest = typeof old === "function" ? [old] : old, all = (events[name] = isFirst ? [f, ...rest] : [...rest, f]), most = emitter._maxListeners ?? defaultMaxListeners;
  if (warned.has(old)) warned.add(all);
  if (most > 0 && all.length > most && !warned.has(all)) {
    warned.add(all);
    const message = `Possible EventEmitter memory leak detected. ${all.length} ${String(name)} listeners added to [${emitter.constructor.name}]. MaxListeners is ${most}. Use emitter.setMaxListeners() to increase limit`;
    $$warn(Object.assign(new Error(message), { name: "MaxListenersExceededWarning", emitter, type: name, count: all.length }));
  }
  return emitter;
}

const warned = new WeakSet();

function wrap(emitter, name, f) {
  let hasRun = false;
  function onceWrapper(...args) {
    if (hasRun) return;
    hasRun = true;
    emitter.removeListener(name, onceWrapper);
    return f.apply(emitter, args);
  }
  onceWrapper.listener = f;
  return onceWrapper;
}

function forget(emitter, name) {
  emitter._eventsCount--;
  if (emitter[kShapeMode]) emitter._events[name] = undefined;
  else if (emitter._eventsCount === 0) emitter._events = Object.create(null);
  else delete emitter._events[name];
}

function listed(emitter, name) {
  const found = emitter._events?.[name];
  return !found ? [] : typeof found === "function" ? [found] : found.slice();
}

const proto = (EventEmitter.prototype = {});
proto.setMaxListeners = function setMaxListeners(n) {
  mustBeCount(n, "setMaxListeners");
  this._maxListeners = n;
  return this;
};
proto.constructor = EventEmitter;
proto.getMaxListeners = function getMaxListeners() {
  return this._maxListeners ?? defaultMaxListeners;
};
proto.emit = function emit(name, ...args) {
  const events = this._events;
  if (name === "error") {
    if (events?.[errorMonitor]) this.emit(errorMonitor, ...args);
    if (!events?.error) throw args[0] instanceof Error ? args[0] : $$unhandled(args[0]);
  }
  const found = events?.[name];
  if (found === undefined) return false;
  if (typeof found === "function") run(this, found, name, args);
  else for (const f of found) run(this, f, name, args);
  return true;
};
proto.addListener = function addListener(name, f) {
  return add(this, name, f, false);
};
proto.on = proto.addListener;
proto.prependListener = function prependListener(name, f) {
  return add(this, name, f, true);
};
proto.once = function once(name, f) {
  mustBeListener(f);
  this.on(name, wrap(this, name, f));
  return this;
};
proto.prependOnceListener = function prependOnceListener(name, f) {
  mustBeListener(f);
  this.prependListener(name, wrap(this, name, f));
  return this;
};
proto.removeListener = function removeListener(name, f) {
  mustBeListener(f);
  const old = this._events?.[name];
  if (!old) return this;
  if (typeof old === "function") {
    if (old !== f && old.listener !== f) return this;
    forget(this, name);
    if (this._events.removeListener) this.emit("removeListener", name, old.listener ?? f);
    return this;
  }
  const at = old.findLastIndex(it => it === f || it.listener === f);
  if (at < 0) return this;
  const rest = old.toSpliced(at, 1);
  if (warned.has(old) && rest.length > 1) warned.add(rest);
  this._events[name] = rest.length === 1 ? rest[0] : rest;
  if (this._events.removeListener) this.emit("removeListener", name, f.listener ?? f);
  return this;
};
proto.off = proto.removeListener;
proto.removeAllListeners = function removeAllListeners(...given) {
  const events = this._events, [name] = given;
  if (!events) return this;
  if (given.length > 0) {
    if (events.removeListener) for (const f of listed(this, name).reverse()) this.removeListener(name, f);
    else if (events[name]) forget(this, name);
    return this;
  }
  if (events.removeListener) {
    for (const key of Reflect.ownKeys(events)) if (key !== "removeListener") this.removeAllListeners(key);
    this.removeAllListeners("removeListener");
  }
  this._events = Object.create(null);
  this._eventsCount = 0;
  return this;
};
proto.listeners = function listeners(name) {
  return listed(this, name).map(f => f.listener ?? f);
};
proto.rawListeners = function rawListeners(name) {
  return listed(this, name);
};
proto.listenerCount = function listenerCount(name, f) {
  const found = this._events?.[name];
  if (f != null) return listed(this, name).filter(it => it === f || it.listener === f).length;
  return !found ? 0 : typeof found === "function" ? 1 : found.length;
};
proto.eventNames = function eventNames() {
  return this._eventsCount > 0 ? Reflect.ownKeys(this._events) : [];
};
proto._eventsCount = 0;
Object.defineProperty(proto, kCapture, { value: false, writable: true });

function listen(emitter, name, f, isOnce) {
  if (typeof emitter?.on === "function") isOnce ? emitter.once(name, f) : emitter.on(name, f);
  else if (emitter instanceof EventTarget) emitter.addEventListener(name, f, { once: isOnce });
  else $$mustBe("emitter", "of type EventEmitter", emitter);
}

function leave(emitter, name, f) {
  if (emitter instanceof EventTarget) emitter.removeEventListener(name, f);
  else emitter.removeListener(name, f);
}

export async function once(emitter, name, options) {
  const signal = options?.signal;
  $$check(signal === undefined || signal instanceof AbortSignal);
  if (signal?.aborted) throw $$abortError(signal.reason);
  const { promise, resolve, reject } = Promise.withResolvers();
  const errorListener = reason => (leave(emitter, name, resolver), signal?.removeEventListener("abort", abortListener), reject(reason));
  const resolver = (...args) => (emitter instanceof EventTarget || emitter.removeListener("error", errorListener), signal?.removeEventListener("abort", abortListener), resolve(args));
  const abortListener = () => (leave(emitter, name, resolver), leave(emitter, "error", errorListener), reject($$abortError(signal.reason)));
  listen(emitter, name, resolver, true);
  if (name !== "error" && !(emitter instanceof EventTarget)) emitter.once("error", errorListener);
  signal?.addEventListener("abort", abortListener, { once: true });
  return promise;
}

export function on(emitter, name, options) {
  const signal = options?.signal, events = [], waiting = [], undo = [], high = options?.highWaterMark ?? options?.highWatermark ?? Infinity, low = options?.lowWaterMark ?? options?.lowWatermark ?? 1;
  $$check(signal === undefined || signal instanceof AbortSignal);
  if (signal?.aborted) throw $$abortError(signal.reason);
  let failure = null, isOver = false, isPaused = false;
  const close = () => {
    for (const each of undo.splice(0).reverse()) each();
    isOver = true;
    for (const each of waiting.splice(0)) each.resolve({ value: undefined, done: true });
    return Promise.resolve({ value: undefined, done: true });
  };
  const fail = reason => {
    if (waiting.length === 0) failure = reason;
    else waiting.shift().reject(reason);
    close();
  };
  const hear = (what, f) => (undo.push(() => leave(emitter, what, f)), listen(emitter, what, f, false));
  hear(name, (...args) => {
    const value = options?._first ? args[0] : args;
    if (waiting.length > 0) return waiting.shift().resolve({ value, done: false });
    if (events.push(value) > high && !isPaused) (isPaused = true), emitter.pause();
  });
  if (name !== "error" && !(emitter instanceof EventTarget)) hear("error", fail);
  for (const closer of options?.close ?? []) hear(closer, close);
  if (signal) {
    const abortListener = () => fail($$abortError(signal.reason));
    undo.push(() => signal.removeEventListener("abort", abortListener));
    signal.addEventListener("abort", abortListener, { once: true });
  }
  return {
    next() {
      if (events.length > 0) {
        const value = events.shift();
        if (isPaused && events.length < low) emitter.resume(), (isPaused = false);
        return Promise.resolve({ value, done: false });
      }
      if (failure) {
        const rejected = Promise.reject(failure);
        failure = null;
        return rejected;
      }
      return isOver ? close() : new Promise((resolve, reject) => waiting.push({ resolve, reject }));
    },
    return: close,
    throw(reason) {
      fail(reason);
    },
    [Symbol.asyncIterator]() {
      return this;
    },
  };
}

const EITHER = "an instance of EventEmitter or EventTarget", limits = new WeakMap();

export function getEventListeners(emitter, name) {
  if (emitter instanceof EventTarget) return $$heardBy(emitter, `${name}`);
  if (typeof emitter?.listeners !== "function") throw $$coded("TypeError", "ERR_INVALID_ARG_TYPE", "ERR_INVALID_ARG_TYPE: first argument must be of type EventEmitter");
  return emitter.listeners(name);
}

export function getMaxListeners(emitter) {
  if (emitter instanceof EventTarget) return limits.get(emitter) ?? defaultMaxListeners;
  if (typeof emitter?.getMaxListeners !== "function") $$mustBe("emitter", EITHER, emitter);
  return emitter._maxListeners ?? defaultMaxListeners;
}

export function setMaxListeners(n = defaultMaxListeners, ...targets) {
  mustBeCount(n, "setMaxListeners");
  if (targets.length === 0) defaultMaxListeners = n;
  for (const it of targets) {
    if (it instanceof EventTarget) limits.set(it, n);
    else if (typeof it?.setMaxListeners === "function") it.setMaxListeners(n);
    else $$mustBe("eventTargets", EITHER, it);
  }
}

export function listenerCount(emitter, name) {
  return emitter instanceof EventTarget ? $$heardBy(emitter, `${name}`).length : emitter.listenerCount(name);
}

export function addAbortListener(signal, listener) {
  if (signal.aborted) queueMicrotask(listener);
  else signal.addEventListener("abort", listener, { once: true });
  return { [Symbol.dispose]: () => signal.removeEventListener("abort", listener) };
}

Object.defineProperties(EventEmitter, {
  captureRejections: { get: () => proto[kCapture], set: is => void (proto[kCapture] = is), enumerable: true },
  defaultMaxListeners: { get: () => defaultMaxListeners, set: n => void (mustBeCount(n, "defaultMaxListeners"), (defaultMaxListeners = n)), enumerable: true },
});
Object.assign(EventEmitter, { once, on, getEventListeners, getMaxListeners, setMaxListeners, EventEmitter, usingDomains: false, captureRejectionSymbol, errorMonitor, addAbortListener, init: EventEmitter, listenerCount });

export { EventEmitter, captureRejectionSymbol, errorMonitor };
export default EventEmitter;

$$lacks(EventEmitter, "kMaxEventTargetListeners kMaxEventTargetListenersWarned EventEmitterAsyncResource");
