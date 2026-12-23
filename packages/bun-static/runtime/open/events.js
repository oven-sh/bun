// The settings of node:events, EventTarget and AbortController.

// node:events

/** In an array, since emitters.h reads it too. */
const listenerLimit = [10];
let capturesRejections = false;
const defaultLimit = () => numberOnly(listenerLimit[0]);
function applyOptions(emitter, options) {
  if (!__mentions.emitterOptions || !(capturesRejections || options?.captureRejections)) return;
  if (options?.captureRejections && options.captureRejections !== true) engine("new", EventEmitter, options);
  emitter[CAPTURE] = true;
  emitter.emit = emitCapturing;
}
const emitCapturing = function emit(type, ...args) {
  if (type === "error") return EventEmitter.prototype.emit.call(this, type, ...args);
  const listeners = listOfListeners(this._events?.[type]);
  const report = error => {
    const handler = this[EventEmitter.captureRejectionSymbol];
    typeof handler === "function" ? $call(handler, this, error, type, ...args) : this.emit("error", error);
  };
  for (const f of listeners) {
    const result = f.call(this, ...args);
    if (instanceOf(result, Promise)) result.then(undefined, error => process.nextTick(report, error));
  }
  return listeners.length > 0;
};
function monitorError(emitter, events, ...args) {
  for (const f of listOfListeners(events?.[EventEmitter.errorMonitor])) f.call(emitter, ...args);
}
function warnOfLeak(emitter, type, count, most) {
  const warning = engine("error", "MaxListenersExceededWarning", leakMessage(emitter, type, count, most));
  $any(process).emitWarning(Object.assign(warning, { emitter, type, count }));
}
if (__mentions.emitterOptions)
  addMembers("node:events", {
    get defaultMaxListeners() {
      return listenerLimit[0];
    },
    set defaultMaxListeners(n) {
      ($runtimeOnly(), typeof n === "number" && n >= 0 ? tellEngine : engine)(
        "set",
        EventEmitter,
        "defaultMaxListeners",
        n,
      );
      listenerLimit[0] = numberOnly(n);
    },
    get captureRejections() {
      return capturesRejections;
    },
    set captureRejections(value) {
      ($runtimeOnly(), typeof value === "boolean" ? tellEngine : engine)(
        "set",
        EventEmitter,
        "captureRejections",
        value,
      );
      capturesRejections = !!value;
    },
  });
EventEmitter.setMaxListeners = function setMaxListeners(n = listenerLimit[0], ...targets) {
  if (($runtimeOnly(), typeof n !== "number" || !(n >= 0))) return forward(setMaxListeners, undefined, n);
  if (!targets.length) (tellEngine("call", setMaxListeners, undefined, n), (listenerLimit[0] = n));
  for (const target of targets)
    if (isStaticTarget(target)) target.$$listenerLimit = n;
    else target instanceof EventEmitter ? target.setMaxListeners(n) : forward(setMaxListeners, undefined, n, target);
};

// The rest are static until the engine first sees them. It then gets their state, and their methods go there.

/** Also gives the engine's object what the program has added to the static one, which may lead back to it. */
function adoptReal(real, o, usual) {
  linkReal(o, real);
  const prototype = $prototypeOf(o);
  if (!isBuiltin(prototype) && prototype !== usual) Object.setPrototypeOf(real, prototype);
  for (const key of ownKeys(o)) Reflect.defineProperty(real, key, { __proto__: null, ...describe(o, key) });
  return real;
}
const isStaticTarget = o => $is(o, "object") && $hasOwn(o, "$$listeners") && !o.$$real;
function moveListeners(target, real, usual) {
  adoptReal(real, target, usual);
  if (target.$$listenerLimit !== undefined)
    forward(__module("node:events").setMaxListeners, undefined, target.$$listenerLimit, target);
  for (const { type, callback, capture, once, passive } of target.$$listeners)
    forward(EventTarget.prototype.addEventListener, target, type, callback, { capture, once, passive });
  // A dispatch that is under way goes on with this list.
  if (!target.$$isDispatching) target.$$listeners = [];
}
function makeRealTarget() {
  moveListeners(this, engine("new", EventTarget));
}
const capturesIn = options => !!($is(options, "object") ? options.capture : options);
/** The latest is mostly the first to go. */
function findListener(target, type, callback, capture) {
  const listeners = target.$$listeners;
  for (let n = listeners.length - 1; n >= 0; n--) {
    const entry = $at(listeners, n);
    if (entry.callback === callback && entry.type === type && entry.capture === capture) return entry;
  }
}
const listenersChanged = target => {};
const reportFromListener = error => void forward(reportError, undefined, error);
/** It belongs to the realm of the listener. */
function reporterBeside(listener) {
  "use shared";
  "use rare";
  const f = (0, error => reportFromListener(error));
  const blank = (f.$$boundTarget = engine("blankBeside", listener, false));
  return (changePrototype(f, inEngine("getPrototypeOf", blank)), f);
}
function removeEntry(target, entry) {
  "use shared";
  entry.isRemoved = true;
  entry.signal?.$$onAbort.delete(entry);
  if (target.$$listeners.at(-1) === entry) $pop(target.$$listeners);
  else if (target.$$listeners.includes(entry)) target.$$listeners.splice(target.$$listeners.indexOf(entry), 1);
  (listenersChanged(target), listenersChanged(entry.signal));
  target.$$onRemoval?.(entry);
  if (target.$$real)
    forward(EventTarget.prototype.removeEventListener, target, entry.type, entry.callback, entry.capture);
}
function callHandler(listener, event) {
  const { handleEvent } = listener;
  if (typeof handleEvent !== "function") throwTypeError("'handleEvent' property of event listener should be callable");
  return $call(handleEvent, listener, event);
}
function listenersFor(listeners, type, captures) {
  let found;
  for (let n = 0; n < listeners.length; n++) {
    const entry = listeners[n];
    if (entry.capture === captures && entry.type === type) found ? $push(found, entry) : (found = [entry]);
  }
  return found;
}
function dispatch(target, event) {
  "use shared";
  const state = event.$$event;
  // Only the global target has one. A listener cannot get it as its receiver.
  const face = target.$$face;
  state.target = state.currentTarget = face ?? target;
  const [listeners, wasDispatching] = [target.$$listeners, target.$$isDispatching];
  target.$$isDispatching = true;
  for (let phase = 0; phase < 2; phase++) {
    const found = listenersFor(listOnly(listeners), state.type, !phase);
    if (!found) continue;
    for (const entry of found) {
      const { callback } = entry;
      if (entry.isRemoved || (state.isStopped && !entry.resists)) continue;
      if (entry.once) removeEntry(target, entry);
      state.isPassive = entry.passive;
      // The call may revoke it.
      const wasForeign = isForeign(callback);
      try {
        const result =
          typeof callback === "function"
            ? $call(callback, face ? undefined : target, event)
            : callHandler(callback, event);
        const then = result?.then;
        if (typeof then === "function")
          $call(then, result, undefined, wasForeign ? reporterBeside(callback) : reportFromListener);
      } catch (error) {
        reportFromListener(error);
      }
    }
  }
  if (!(target.$$isDispatching = wasDispatching) && target.$$real) target.$$listeners = [];
  state.currentTarget = null;
  state.cancelBubble = state.isStopped = state.isPassive = false;
  return !state.defaultPrevented;
}
provideClass(
  "EventTarget",
  function () {
    if (($runtimeOnly(), !new.target)) return forward(EventTarget, undefined);
    this.$$listeners = [];
    this.$$makeReal = makeRealTarget;
  },
  {
    addEventListener(type, callback, options = undefined) {
      const signal = ($runtimeOnly(), options?.signal);
      if (
        !isStaticTarget(this) ||
        typeof type !== "string" ||
        !$is(callback, "object") ||
        !(signal === undefined || isStaticSignal(signal))
      )
        return $unsupported("these arguments");
      const entry = {
        type,
        callback,
        capture: capturesIn(options),
        once: !!options?.once,
        passive: !!options?.passive,
        signal,
        resists: !!options?.$kResistStopPropagation,
        isRemoved: false,
      };
      if (signal?.$$aborted || findListener(this, type, callback, entry.capture)) return;
      this.$$listeners.push(entry);
      if (signal) (signal.$$onAbort ??= new Map()).set(entry, this);
      (listenersChanged(this), listenersChanged(signal));
    },
    removeEventListener(type, callback, options = undefined) {
      const entry = this?.$$listeners && findListener(this, type, callback, capturesIn(options));
      if (entry) removeEntry(this, entry);
      else if (!isStaticTarget(this) || typeof type !== "string") return $unsupported("these arguments");
    },
    dispatchEvent(event) {
      if (isStaticTarget(this) && stateOfEvent(event)?.currentTarget === null)
        return ((event.$$event.isTrusted = false), dispatch(this, event));
      if (stateOfEvent(event)?.currentTarget)
        throw withCode(new Error(`The event "${event.type}" is already being dispatched`), "ERR_EVENT_RECURSION");
      if (stateOfEvent(event)) [event.$$event.target, event.$$event.isTrusted] = [null, false];
      return $unsupported("these arguments");
    },
  },
);

/** Undefined if the engine has the state. An event that a static target has had keeps it until the engine dispatches it. */
function stateOfEvent(event) {
  const state = $is(event, "object") && $hasOwn(event, "$$event") ? event.$$event : undefined;
  if (
    state &&
    (!event.$$real || state.currentTarget || (state.target && !inEngine("get", Event.prototype, "target", event)))
  )
    return state;
}
function makeRealEvent() {
  const { type, bubbles, cancelable, composed, detail, defaultPrevented, cancelBubble } = this.$$event;
  const real = engine("new", detail === undefined ? Event : CustomEvent, type, {
    bubbles,
    cancelable,
    composed,
    detail,
  });
  if (defaultPrevented) real.preventDefault();
  if (cancelBubble) real.stopPropagation();
  return adoptReal(real, this);
}
function isTrusted() {
  return !!this.$$event?.isTrusted;
}
function startEvent(event, type, options, detail) {
  "use shared";
  // prettier-ignore
  event.$$event = { type, bubbles: !!options?.bubbles, cancelable: !!options?.cancelable, composed: !!options?.composed, detail, timeStamp: 0,
    target: null, currentTarget: null, defaultPrevented: false, cancelBubble: false, isStopped: false, isPassive: false, isTrusted: false,
    subclass: undefined, members: undefined };
  event.$$makeReal = makeRealEvent;
  $c_dyn_put_accessor(objectOnly(event), "isTrusted", isTrusted, undefined, 0);
}
const eventConstructor = hasDetail =>
  function callee(...args) {
    const [type, options] = ($runtimeOnly(), args);
    if (!new.target) return forward(callee, undefined);
    if (typeof type !== "string" || !(options === undefined || $is(options, "object")))
      return engine("construct", new.target, callee, ...args);
    startEvent(this, type, options, hasDetail ? (options?.detail ?? null) : undefined);
  };
const cancel = state => void (state.defaultPrevented ||= state.cancelable && !state.isPassive);
provideClass("CustomEvent", eventConstructor(true), {
  get detail() {
    return (stateOfEvent(this) ?? $unsupported("this event")).detail;
  },
});
provideClass("Event", eventConstructor(false), {
  get eventPhase() {
    return (stateOfEvent(this) ?? $unsupported("this event")).currentTarget ? 2 : 0;
  },
  get cancelBubble() {
    return (stateOfEvent(this) ?? $unsupported("this event")).cancelBubble;
  },
  set cancelBubble(value) {
    (stateOfEvent(this) ?? $unsupported("this event")).cancelBubble ||= !!value;
  },
  get returnValue() {
    return !(stateOfEvent(this) ?? $unsupported("this event")).defaultPrevented;
  },
  set returnValue(value) {
    if (!value) cancel(stateOfEvent(this) ?? $unsupported("this event"));
  },
  composedPath() {
    const { currentTarget } = stateOfEvent(this) ?? $unsupported("this event");
    return currentTarget ? [currentTarget] : [];
  },
  stopPropagation() {
    (stateOfEvent(this) ?? $unsupported("this event")).cancelBubble = true;
  },
  stopImmediatePropagation() {
    const state = stateOfEvent(this) ?? $unsupported("this event");
    state.cancelBubble = state.isStopped = true;
  },
  preventDefault() {
    cancel(stateOfEvent(this) ?? $unsupported("this event"));
  },
});
for (const name of "type target srcElement currentTarget bubbles cancelable defaultPrevented composed timeStamp".split(
  " ",
)) {
  const key = name === "srcElement" ? "target" : name;
  addMembers("Event.prototype", {
    get [name]() {
      return (stateOfEvent(this) ?? $unsupported("this event"))[key];
    },
  });
}

const isStaticSignal = o => isStaticTarget(o) && $hasOwn(o, "$$aborted");
function controllerInEngine(signal) {
  if (signal.$$controller) return signal.$$controller;
  const controller = engine("new", AbortController);
  const real = linkReal(signal, controller.signal);
  signal.$$controller = controller;
  if (signal.$$aborted) controller.abort(signal.$$abortReason);
  if (signal.$$onAbort?.size) real.addEventListener("abort", () => real.aborted && removeDependents(signal), true);
  return (moveListeners(signal, real), controller);
}
function removeDependents(signal) {
  if (signal.$$onAbort) for (const [entry, target] of signal.$$onAbort) removeEntry(target, entry);
}
function announceAbort(signal) {
  removeDependents(signal);
  if (!signal.$$listeners.length) return;
  const event = new Event("abort");
  event.$$event.isTrusted = true;
  dispatch(signal, event);
}
function abortSignal(signal, reason) {
  if (signal.$$aborted) return;
  [signal.$$aborted, signal.$$abortReason] = [true, reason];
  announceAbort(signal);
}
function makeRealSignal() {
  controllerInEngine(this);
}
function makeRealController() {
  return adoptReal(controllerInEngine(this.$$signal), this);
}
function newSignal(aborted, reason) {
  "use shared";
  const signal = $create(AbortSignal.prototype);
  [signal.$$listeners, signal.$$makeReal, signal.$$aborted, signal.$$abortReason] = [
    [],
    makeRealSignal,
    aborted,
    reason,
  ];
  return signal;
}
/** The default is a DOMException, which only the engine has. */
const reasonOf = signal =>
  signal.$$aborted && signal.$$abortReason === undefined
    ? (signal.$$abortReason = forward(AbortSignal.abort, AbortSignal).reason)
    : signal.$$abortReason;
HOST["AbortSignal.abort"] = reason => newSignal(true, reason);
addUnlisted("AbortSignal.prototype", Symbol.toStringTag, "AbortSignal");
addMembers("AbortSignal.prototype", {
  get aborted() {
    return isStaticSignal(this) ? this.$$aborted : $unsupported("this signal");
  },
  get reason() {
    return isStaticSignal(this) ? reasonOf(this) : $unsupported("this signal");
  },
  throwIfAborted() {
    if (!isStaticSignal(this)) return $unsupported("this signal");
    if (this.$$aborted) throw reasonOf(this);
  },
});
provideClass(
  "AbortController",
  function () {
    if (($runtimeOnly(), !new.target)) return forward(AbortController, undefined);
    this.$$signal = newSignal(false, undefined);
    this.$$makeReal = makeRealController;
  },
  {
    get signal() {
      return this.$$signal ?? $unsupported("this controller");
    },
    abort(reason = undefined) {
      const signal = this.$$signal;
      if (!isStaticSignal(signal)) return $unsupported("this controller");
      abortSignal(signal, reason);
    },
  },
);
