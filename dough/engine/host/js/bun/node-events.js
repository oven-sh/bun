// From Bun's src/js/node/events by tools/port-node.ts
"use strict";
const { $ERR_INVALID_ARG_TYPE, $ERR_UNHANDLED_ERROR, $isCallable, $isPromise, $makeAbortError, $natives, $newPromise, $rejectPromiseWithFirstResolvingFunctionCallCheck, $resolvePromiseWithFirstResolvingFunctionCallCheck } = require("internal/node-natives");
var {
  validateObject,
  validateInteger,
  validateAbortSignal,
  validateNumber,
  validateBoolean,
  validateFunction,
  validateString
} = require("internal/bun/validators"), { addAbortListener } = require("internal/bun/abort_listener"), { resistStopPropagation } = require("internal/bun/shared"), types = require("util/types"), inspect, SymbolFor = Symbol.for, ArrayPrototypeUnshift = Array.prototype.unshift, ReflectOwnKeys = Reflect.ownKeys, kCapture = Symbol("kCapture"), kShapeMode = Symbol("shapeMode"), kErrorMonitor = SymbolFor("events.errorMonitor"), kMaxEventTargetListeners = Symbol("events.maxEventTargetListeners"), kMaxEventTargetListenersWarned = Symbol("events.maxEventTargetListenersWarned"), kWatermarkData = SymbolFor("nodejs.watermarkData"), kRejection = SymbolFor("nodejs.rejection"), kFirstEventParam = SymbolFor("nodejs.kFirstEventParam"), captureRejectionSymbol = SymbolFor("nodejs.rejection"), FixedQueue, kEmptyObject = Object.freeze(Object.create(null)), defaultMaxListeners = 10;
function EventEmitter(opts) {
  if (this._events === void 0 || this._events === this.__proto__._events)
    this._events = Object.create(null), this._eventsCount = 0, this[kShapeMode] = !1;
  else
    this[kShapeMode] = !0;
  if (this._maxListeners ??= void 0, opts?.captureRejections)
    validateBoolean(opts.captureRejections, "options.captureRejections"), this[kCapture] = !!opts.captureRejections, this.emit = emitWithRejectionCapture;
  else {
    this[kCapture] = EventEmitterPrototype[kCapture];
    let capture = EventEmitterPrototype[kCapture];
    if (this[kCapture] = capture, capture)
      this.emit = emitWithRejectionCapture;
  }
}
Object.defineProperty(EventEmitter, "name", { value: "EventEmitter", configurable: !0 });
var EventEmitterPrototype = EventEmitter.prototype = {};
EventEmitterPrototype.setMaxListeners = function setMaxListeners(n) {
  return validateNumber(n, "setMaxListeners", 0), this._maxListeners = n, this;
};
Object.defineProperty(EventEmitterPrototype.setMaxListeners, "name", { value: "setMaxListeners" });
EventEmitterPrototype.constructor = EventEmitter;
EventEmitterPrototype.getMaxListeners = function getMaxListeners() {
  return _getMaxListeners(this);
};
Object.defineProperty(EventEmitterPrototype.getMaxListeners, "name", { value: "getMaxListeners" });
function emitError(emitter, args) {
  var { _events: events } = emitter;
  if (events !== void 0) {
    let errorMonitor = events[kErrorMonitor];
    if (errorMonitor !== void 0)
      applyHandlers(errorMonitor, emitter, args);
    let handlers = events.error;
    if (handlers !== void 0)
      return applyHandlers(handlers, emitter, args), !0;
  }
  let er;
  if (args.length > 0)
    er = args[0];
  if (Error.isError(er))
    throw er;
  let stringifiedEr;
  try {
    if (!inspect)
      inspect = require("internal/bun/util/inspect").inspect;
    stringifiedEr = inspect(er);
  } catch {
    stringifiedEr = er;
  }
  let err = $ERR_UNHANDLED_ERROR(stringifiedEr);
  throw err.context = er, err;
}
function applyHandlers(handlers, emitter, args) {
  if (typeof handlers === "function") {
    handlers.apply(emitter, args);
    return;
  }
  for (let i = 0, { length } = handlers;i < length; i++)
    handlers[i].apply(emitter, args);
}
function addCatch(emitter, promise, type, args) {
  promise.then(void 0, function(err) {
    process.nextTick(emitUnhandledRejectionOrErr, emitter, err, type, args);
  });
}
function emitUnhandledRejectionOrErr(emitter, err, type, args) {
  if (typeof emitter[kRejection] === "function")
    emitter[kRejection](err, type, ...args);
  else
    try {
      emitter[kCapture] = !1, emitter.emit("error", err);
    } finally {
      emitter[kCapture] = !0;
    }
}
var emitWithoutRejectionCapture = function emit(type, ...args) {
  if (type === "error")
    return emitError(this, args);
  var { _events: events } = this;
  if (events === void 0)
    return !1;
  var handler = events[type];
  if (handler === void 0)
    return !1;
  if (typeof handler === "function")
    return handler.apply(this, args), !0;
  for (let i = 0, { length } = handler;i < length; i++)
    handler[i].apply(this, args);
  return !0;
}, emitWithRejectionCapture = function emit(type, ...args) {
  if (type === "error")
    return emitError(this, args);
  var { _events: events } = this;
  if (events === void 0)
    return !1;
  var handler = events[type];
  if (handler === void 0)
    return !1;
  if (typeof handler === "function") {
    let result;
    switch (args.length) {
      case 0:
        result = handler.call(this);
        break;
      case 1:
        result = handler.call(this, args[0]);
        break;
      case 2:
        result = handler.call(this, args[0], args[1]);
        break;
      case 3:
        result = handler.call(this, args[0], args[1], args[2]);
        break;
      default:
        result = handler.apply(this, args);
        break;
    }
    if (result !== void 0 && $isPromise(result))
      addCatch(this, result, type, args);
    return !0;
  }
  for (let i = 0, { length } = handler;i < length; i++) {
    let listener = handler[i], result;
    switch (args.length) {
      case 0:
        result = listener.call(this);
        break;
      case 1:
        result = listener.call(this, args[0]);
        break;
      case 2:
        result = listener.call(this, args[0], args[1]);
        break;
      case 3:
        result = listener.call(this, args[0], args[1], args[2]);
        break;
      default:
        result = listener.apply(this, args);
        break;
    }
    if (result !== void 0 && $isPromise(result))
      addCatch(this, result, type, args);
  }
  return !0;
};
EventEmitterPrototype.emit = emitWithoutRejectionCapture;
function _addListener(target, type, fn, prepend) {
  checkListener(fn);
  var events = target._events;
  if (!events)
    events = target._events = Object.create(null), target._eventsCount = 0;
  else if (events.newListener !== void 0)
    target.emit("newListener", type, fn.listener ?? fn), events = target._events;
  var existing = events[type];
  if (existing === void 0) {
    events[type] = fn, target._eventsCount++;
    return;
  }
  var handlers;
  if (typeof existing === "function")
    handlers = events[type] = prepend ? [fn, existing] : [existing, fn];
  else
    handlers = events[type] = copyWithInserted(existing, fn, prepend);
  var m = _getMaxListeners(target);
  if (m > 0 && handlers.length > m && !handlers.warned)
    overflowWarning(target, type, handlers);
}
EventEmitterPrototype.addListener = function addListener(type, fn) {
  return _addListener(this, type, fn, !1), this;
};
EventEmitterPrototype.on = EventEmitterPrototype.addListener;
EventEmitterPrototype.prependListener = function prependListener(type, fn) {
  return _addListener(this, type, fn, !0), this;
};
var { toSpliced } = Array.prototype;
function copyWithInserted(list, fn, prepend) {
  let copy = toSpliced.call(list, prepend ? 0 : list.length, 0, fn);
  if (list.warned)
    copy.warned = !0;
  return copy;
}
function overflowWarning(emitter, type, handlers) {
  if (!inspect)
    inspect = require("internal/bun/util/inspect").inspect;
  handlers.warned = !0;
  let warn = Error(`Possible EventEmitter memory leak detected. ${handlers.length} ${String(type)} listeners added to ${inspect(emitter, { depth: -1 })}. MaxListeners is ${_getMaxListeners(emitter)}. Use emitter.setMaxListeners() to increase limit`);
  warn.name = "MaxListenersExceededWarning", warn.emitter = emitter, warn.type = type, warn.count = handlers.length, process.emitWarning(warn);
}
function _onceWrap(target, type, listener) {
  let fired = !1, wrapped = function onceWrapper() {
    if (!fired) {
      fired = !0;
      let t = target, l = listener;
      if (target = void 0, listener = void 0, t.removeListener(type, wrapped), arguments.length === 0)
        return l.call(t);
      return l.apply(t, arguments);
    }
  };
  return wrapped.listener = listener, wrapped;
}
EventEmitterPrototype.once = function once(type, fn) {
  return checkListener(fn), this.on(type, _onceWrap(this, type, fn)), this;
};
Object.defineProperty(EventEmitterPrototype.once, "name", { value: "once" });
EventEmitterPrototype.prependOnceListener = function prependOnceListener(type, fn) {
  return checkListener(fn), this.prependListener(type, _onceWrap(this, type, fn)), this;
};
EventEmitterPrototype.removeListener = function removeListener(type, listener) {
  checkListener(listener);
  let events = this._events;
  if (events === void 0)
    return this;
  let list = events[type];
  if (list === void 0)
    return this;
  if (typeof list === "function") {
    if (list !== listener && list.listener !== listener)
      return this;
    if (this._eventsCount--, this[kShapeMode])
      events[type] = void 0;
    else if (this._eventsCount === 0)
      this._events = Object.create(null);
    else
      delete events[type];
    if (events.removeListener !== void 0)
      this.emit("removeListener", type, list.listener ?? listener);
    return this;
  }
  let position = -1;
  for (let i = list.length - 1;i >= 0; i--)
    if (list[i] === listener || list[i].listener === listener) {
      position = i;
      break;
    }
  if (position < 0)
    return this;
  let copy = toSpliced.call(list, position, 1);
  if (list.warned)
    copy.warned = !0;
  if (events[type] = copy.length === 1 ? copy[0] : copy, events.removeListener !== void 0)
    this.emit("removeListener", type, listener.listener ?? listener);
  return this;
};
EventEmitterPrototype.off = EventEmitterPrototype.removeListener;
EventEmitterPrototype.removeAllListeners = function removeAllListeners(type) {
  let events = this._events;
  if (events === void 0)
    return this;
  if (events.removeListener === void 0) {
    if (arguments.length === 0)
      this._events = Object.create(null), this._eventsCount = 0;
    else if (events[type] !== void 0)
      if (--this._eventsCount === 0)
        this._events = Object.create(null);
      else
        delete events[type];
    return this[kShapeMode] = !1, this;
  }
  if (arguments.length === 0) {
    for (let key of ReflectOwnKeys(events)) {
      if (key === "removeListener")
        continue;
      this.removeAllListeners(key);
    }
    return this.removeAllListeners("removeListener"), this._events = Object.create(null), this._eventsCount = 0, this[kShapeMode] = !1, this;
  }
  let listeners = events[type];
  if (typeof listeners === "function")
    this.removeListener(type, listeners);
  else if (listeners !== void 0)
    for (let i = listeners.length - 1;i >= 0; i--)
      this.removeListener(type, listeners[i]);
  return this;
};
EventEmitterPrototype.listeners = function listeners(type) {
  var { _events: events } = this;
  if (!events)
    return [];
  var handlers = events[type];
  if (!handlers)
    return [];
  if (typeof handlers === "function")
    return [handlers.listener ?? handlers];
  return handlers.map((x) => x.listener ?? x);
};
EventEmitterPrototype.rawListeners = function rawListeners(type) {
  var { _events } = this;
  if (!_events)
    return [];
  var handlers = _events[type];
  if (!handlers)
    return [];
  if (typeof handlers === "function")
    return [handlers];
  return handlers.slice();
};
EventEmitterPrototype.listenerCount = function listenerCount(type, method) {
  var handlers = this._events?.[type];
  if (handlers === void 0)
    return 0;
  if (typeof handlers === "function") {
    if (method != null)
      return handlers === method || handlers.listener === method ? 1 : 0;
    return 1;
  }
  if (method != null) {
    var length = 0;
    for (let i = 0;i < handlers.length; i++) {
      let handler = handlers[i];
      if (handler === method || handler.listener === method)
        length++;
    }
    return length;
  }
  return handlers.length;
};
Object.defineProperty(EventEmitterPrototype.listenerCount, "name", { value: "listenerCount" });
EventEmitterPrototype.eventNames = function eventNames() {
  return this._eventsCount > 0 ? Reflect.ownKeys(this._events) : [];
};
EventEmitterPrototype[kCapture] = !1;
EventEmitterPrototype._eventsCount = 0;
async function once(emitter, type, options = kEmptyObject) {
  validateObject(options, "options");
  var signal = options?.signal;
  if (validateAbortSignal(signal, "options.signal"), signal?.aborted)
    throw $makeAbortError(void 0, { cause: signal?.reason });
  let promise = $newPromise(), errorListener = (err) => {
    if (emitter.removeListener(type, resolver), signal != null)
      eventTargetAgnosticRemoveListener(signal, "abort", abortListener);
    $rejectPromiseWithFirstResolvingFunctionCallCheck(promise, err);
  }, resolver = (...args) => {
    if (typeof emitter.removeListener === "function")
      emitter.removeListener("error", errorListener);
    if (signal != null)
      eventTargetAgnosticRemoveListener(signal, "abort", abortListener);
    $resolvePromiseWithFirstResolvingFunctionCallCheck(promise, args);
  }, opts = resistStopPropagation({ __proto__: null, once: !0 });
  if (eventTargetAgnosticAddListener(emitter, type, resolver, opts), type !== "error" && typeof emitter.once === "function")
    emitter.once("error", errorListener);
  function abortListener() {
    eventTargetAgnosticRemoveListener(emitter, type, resolver), eventTargetAgnosticRemoveListener(emitter, "error", errorListener), $rejectPromiseWithFirstResolvingFunctionCallCheck(promise, $makeAbortError(void 0, { cause: signal?.reason }));
  }
  if (signal != null)
    eventTargetAgnosticAddListener(signal, "abort", abortListener, opts);
  return promise;
}
Object.defineProperty(once, "name", { value: "once" });
var AsyncIteratorPrototype = Object.getPrototypeOf(Object.getPrototypeOf(async function* () {}).prototype);
function createIterResult(value, done) {
  return { value, done };
}
function on(emitter, event, options = kEmptyObject) {
  validateObject(options, "options");
  let signal = options.signal;
  if (validateAbortSignal(signal, "options.signal"), signal?.aborted)
    throw $makeAbortError(void 0, { cause: signal?.reason });
  let highWatermark = options.highWaterMark ?? options.highWatermark ?? Number.MAX_SAFE_INTEGER;
  validateInteger(highWatermark, "options.highWaterMark", 1);
  let lowWatermark = options.lowWaterMark ?? options.lowWatermark ?? 1;
  validateInteger(lowWatermark, "options.lowWaterMark", 1), FixedQueue ??= require("internal/bun/fixed_queue").FixedQueue;
  let unconsumedEvents = new FixedQueue, unconsumedPromises = new FixedQueue, paused = !1, error = null, finished = !1, size = 0, iterator = Object.setPrototypeOf({
    next() {
      if (size) {
        let value = unconsumedEvents.shift();
        if (size--, paused && size < lowWatermark)
          emitter.resume(), paused = !1;
        return Promise.resolve(createIterResult(value, !1));
      }
      if (error) {
        let p = Promise.reject(error);
        return error = null, p;
      }
      if (finished)
        return closeHandler();
      return new Promise(function(resolve, reject) {
        unconsumedPromises.push({ resolve, reject });
      });
    },
    return() {
      return closeHandler();
    },
    throw(err) {
      if (!err || !(err instanceof Error))
        throw $ERR_INVALID_ARG_TYPE("EventEmitter.AsyncIterator", "Error", err);
      errorHandler(err);
    },
    [Symbol.asyncIterator]() {
      return this;
    },
    [kWatermarkData]: {
      get size() {
        return size;
      },
      get low() {
        return lowWatermark;
      },
      get high() {
        return highWatermark;
      },
      get isPaused() {
        return paused;
      }
    }
  }, AsyncIteratorPrototype), { addEventListener, removeAll } = listenersController();
  if (addEventListener(emitter, event, options[kFirstEventParam] ? eventHandler : function(...args) {
    return eventHandler(args);
  }), event !== "error" && typeof emitter.on === "function")
    addEventListener(emitter, "error", errorHandler);
  let closeEvents = options?.close;
  if (closeEvents?.length)
    for (let i = 0;i < closeEvents.length; i++)
      addEventListener(emitter, closeEvents[i], closeHandler);
  let abortListenerDisposable = signal ? addAbortListener(signal, abortListener) : null;
  return iterator;
  function abortListener() {
    errorHandler($makeAbortError(void 0, { cause: signal?.reason }));
  }
  function eventHandler(value) {
    if (unconsumedPromises.isEmpty()) {
      if (size++, !paused && size > highWatermark)
        paused = !0, emitter.pause();
      unconsumedEvents.push(value);
    } else
      unconsumedPromises.shift().resolve(createIterResult(value, !1));
  }
  function errorHandler(err) {
    if (unconsumedPromises.isEmpty())
      error = err;
    else
      unconsumedPromises.shift().reject(err);
    closeHandler();
  }
  function closeHandler() {
    abortListenerDisposable?.[Symbol.dispose](), removeAll(), finished = !0, paused = !1;
    let doneResult = createIterResult(void 0, !0);
    while (!unconsumedPromises.isEmpty())
      unconsumedPromises.shift().resolve(doneResult);
    return Promise.resolve(doneResult);
  }
}
Object.defineProperty(on, "name", { value: "on" });
function listenersController() {
  let listeners = [];
  return {
    addEventListener(emitter, event, handler, flags) {
      eventTargetAgnosticAddListener(emitter, event, handler, flags), listeners.push([emitter, event, handler, flags]);
    },
    removeAll() {
      while (listeners.length > 0) {
        let [emitter, event, handler, flags] = listeners.pop();
        eventTargetAgnosticRemoveListener(emitter, event, handler, flags);
      }
    }
  };
}
var getEventListenersForEventTarget = $natives.jsFunctionNodeEventsGetEventListeners;
function getEventListeners(emitter, type) {
  if ($isCallable(emitter?.listeners))
    return emitter.listeners(type);
  return getEventListenersForEventTarget(emitter, type);
}
function setMaxListeners(n = defaultMaxListeners, ...eventTargets) {
  if (validateNumber(n, "setMaxListeners", 0), eventTargets.length === 0)
    defaultMaxListeners = n;
  else
    for (let i = 0;i < eventTargets.length; i++) {
      let target = eventTargets[i];
      if (types.isEventTarget(target))
        target[kMaxEventTargetListeners] = n, target[kMaxEventTargetListenersWarned] = !1;
      else if (typeof target.setMaxListeners === "function")
        target.setMaxListeners(n);
      else
        throw $ERR_INVALID_ARG_TYPE("eventTargets", ["EventEmitter", "EventTarget"], target);
    }
}
Object.defineProperty(setMaxListeners, "name", { value: "setMaxListeners" });
var jsEventTargetGetEventListenersCount = $natives.jsEventTargetGetEventListenersCount;
function listenerCount(emitter, type) {
  if ($isCallable(emitter.listenerCount))
    return emitter.listenerCount(type);
  let evt_count = jsEventTargetGetEventListenersCount(emitter, type);
  if (evt_count !== void 0)
    return evt_count;
  throw $ERR_INVALID_ARG_TYPE("emitter", ["EventEmitter", "EventTarget"], emitter);
}
Object.defineProperty(listenerCount, "name", { value: "listenerCount" });
function eventTargetAgnosticRemoveListener(emitter, name, listener, flags) {
  if (typeof emitter.removeListener === "function")
    emitter.removeListener(name, listener);
  else if (typeof emitter.removeEventListener === "function")
    emitter.removeEventListener(name, listener, flags);
  else
    throw $ERR_INVALID_ARG_TYPE("emitter", "EventEmitter", emitter);
}
function eventTargetAgnosticAddListener(emitter, name, listener, flags) {
  if (typeof emitter.on === "function")
    if (flags?.once)
      emitter.once(name, listener);
    else
      emitter.on(name, listener);
  else if (typeof emitter.addEventListener === "function")
    emitter.addEventListener(name, listener, flags);
  else
    throw $ERR_INVALID_ARG_TYPE("emitter", "EventEmitter", emitter);
}
function checkListener(listener) {
  validateFunction(listener, "listener");
}
function _getMaxListeners(emitter) {
  return emitter?._maxListeners ?? defaultMaxListeners;
}
var AsyncResource = null;
function getMaxListeners(emitterOrTarget) {
  if (typeof emitterOrTarget?.getMaxListeners === "function")
    return _getMaxListeners(emitterOrTarget);
  else if (types.isEventTarget(emitterOrTarget))
    return emitterOrTarget[kMaxEventTargetListeners] ??= defaultMaxListeners, emitterOrTarget[kMaxEventTargetListeners];
  throw $ERR_INVALID_ARG_TYPE("emitter", ["EventEmitter", "EventTarget"], emitterOrTarget);
}
Object.defineProperty(getMaxListeners, "name", { value: "getMaxListeners" });
var EventEmitterReferencingAsyncResource;
function lazyLoadAsyncResource() {
  if (!AsyncResource)
    AsyncResource = require("async_hooks").AsyncResource, EventEmitterReferencingAsyncResource = class EventEmitterReferencingAsyncResource extends AsyncResource {
      #eventEmitter;
      constructor(ee, type, options) {
        super(type, options);
        this.#eventEmitter = ee;
      }
      get eventEmitter() {
        return this.#eventEmitter;
      }
    };
}

class EventEmitterAsyncResource extends EventEmitter {
  #asyncResource;
  constructor(options) {
    lazyLoadAsyncResource();
    let name;
    if (typeof options === "string")
      name = options, options = void 0;
    else {
      if (new.target === EventEmitterAsyncResource)
        validateString(options?.name, "options.name");
      name = options?.name || new.target.name;
    }
    super(options);
    this.#asyncResource = new EventEmitterReferencingAsyncResource(this, name, options), delete this.emit;
  }
  get asyncId() {
    return this.#asyncResource.asyncId();
  }
  get triggerAsyncId() {
    return this.#asyncResource.triggerAsyncId();
  }
  get asyncResource() {
    return this.#asyncResource;
  }
  emit(event, ...args) {
    let asyncResource = this.#asyncResource, emit = this[kCapture] ? emitWithRejectionCapture : super.emit;
    return ArrayPrototypeUnshift.call(args, emit, this, event), asyncResource.runInAsyncScope.apply(asyncResource, args);
  }
  emitDestroy() {
    this.#asyncResource.emitDestroy();
  }
}
Object.defineProperties(EventEmitter, {
  captureRejections: {
    get() {
      return EventEmitterPrototype[kCapture];
    },
    set(value) {
      validateBoolean(value, "EventEmitter.captureRejections"), EventEmitterPrototype[kCapture] = value;
    },
    enumerable: !0
  },
  defaultMaxListeners: {
    enumerable: !0,
    get: () => defaultMaxListeners,
    set: (arg) => {
      validateNumber(arg, "defaultMaxListeners", 0), defaultMaxListeners = arg;
    }
  },
  kMaxEventTargetListeners: {
    value: kMaxEventTargetListeners,
    enumerable: !1,
    configurable: !1,
    writable: !1
  },
  kMaxEventTargetListenersWarned: {
    value: kMaxEventTargetListenersWarned,
    enumerable: !1,
    configurable: !1,
    writable: !1
  }
});
Object.assign(EventEmitter, {
  once,
  on,
  getEventListeners,
  getMaxListeners,
  setMaxListeners,
  EventEmitter,
  usingDomains: !1,
  captureRejectionSymbol,
  EventEmitterAsyncResource,
  errorMonitor: kErrorMonitor,
  addAbortListener,
  init: EventEmitter,
  listenerCount
});
binding.whenAskedFor(() => $natives.makeProcessInheritFrom(EventEmitter.prototype));
var in_default = EventEmitter;
module.exports = in_default;

// From src/js/node/events.ts:
// Reference: https://github.com/nodejs/node/blob/main/lib/events.js
//
// Copyright Joyent, Inc. and other Node contributors.
//
// Permission is hereby granted, free of charge, to any person obtaining a
// copy of this software and associated documentation files (the
// "Software"), to deal in the Software without restriction, including
// without limitation the rights to use, copy, modify, merge, publish,
// distribute, sublicense, and/or sell copies of the Software, and to permit
// persons to whom the Software is furnished to do so, subject to the
// following conditions:
//
// The above copyright notice and this permission notice shall be included
// in all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS
// OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
// MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN
// NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
// DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
// OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE
// USE OR OTHER DEALINGS IN THE SOFTWARE.
