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
  for (const key of ownKeys(o)) {
    const d = describe(o, key);
    if (d.get !== isTrusted) Reflect.defineProperty(real, key, { __proto__: null, ...d });
  }
  return real;
}
const isStaticTarget = o => $is(o, "object") && $hasOwn(o, "$$listeners") && !o.$$real;
/**
 * The engine numbers the listeners of a target. "count" is how many it has had. "signal" is the target, if it is one.
 *
 * Any request may throw, as with a full heap. The next use of the target then goes on from "cut".
 * The engine's object cannot be dropped instead: what has moved meanwhile may have it, and so do the sources of a signal.
 */
function moveListeners(target, real, usual, count = 0, signal) {
  "use shared";
  // As a parameter, it would make inference copy this function again and again.
  const cut = finishCutMove && $hasOwn(real, "$$cutMove") ? real.$$cutMove : undefined;
  let hasState = !!cut?.hasState;
  let isAdopted = !!cut?.isAdopted;
  let entries = cut?.entries;
  let n = cut ? cut.n | 0 : 0;
  try {
    if (signal && !hasState) (linkReal(signal, real), moveStateOfSignal(signal, real), (hasState = true));
    if (!cut) (adoptReal(real, target, usual), moveLimit(target), (isAdopted = true));
    else if (!isAdopted) tryToMove(moveLimit, target);
    if (!entries) {
      // A dispatch that is under way keeps the old list.
      entries = target.$$listeners;
      [target.$$listeners, target.$$hasMovedHandlers] = [[], !!usual];
    }
    for (const list = listOnly(entries); n < list.length; n = (n + 1) | 0) {
      const entry = $at(list, n);
      if (entry.follows) addAbortAlgorithm(target, entry.callback) || target.$$listeners.push(entry);
      else if (moveHandler(target, entry) || moveEntry(target, entry)) entry.id = count++;
    }
    // Last, since with a heap that is still full they would all be left out.
    if (!isAdopted) adoptWhatCrosses(real, target, usual);
    if (signal) leaveSources(signal);
  } catch (error) {
    real.$$cutMove = { usual, count, signal, hasState, isAdopted, entries, n, isUnderWay: false };
    finishCutMove = finishMove;
    throw error;
  }
}
function moveLimit(target) {
  if (target.$$listenerLimit !== undefined)
    forward(__module("node:events").setMaxListeners, undefined, target.$$listenerLimit, target);
}
/** A property that fails again may never cross, as with a long list of targets. It must not fail every use. */
function adoptWhatCrosses(real, o, usual) {
  "use shared";
  "use rare";
  const prototype = $prototypeOf(o);
  // These come last, so that none is tried again.
  const doubtful = [];
  const adopt = (isSure, f) => void (isSure ? f() : $push(doubtful, f));
  if (!isBuiltin(prototype) && prototype !== usual)
    adopt(crossesAlone(prototype), () => Reflect.setPrototypeOf(real, prototype));
  for (const key of ownKeys(o)) {
    const d = { __proto__: null, ...describe(o, key) };
    const isSure = crossesAlone(d.value) && crossesAlone(d.get) && crossesAlone(d.set);
    // This keeps its place.
    if (!isSure) Reflect.defineProperty(real, key, { __proto__: null, configurable: true });
    adopt(isSure, () => Reflect.defineProperty(real, key, d));
  }
  for (let n = 0; n < doubtful.length; n++) tryToMove(doubtful[n]);
}
/** Nothing else goes with it, so it only fails for lack of room. */
const crossesAlone = x =>
  !$is(x, "object") ||
  $is(x, "host") ||
  !(isProxy(x) || $hasOwn(x, "$$makeReal") || $hasOwn(x, "$$boundTarget") || isCopiedKind(x));
function tryToMove(f, given) {
  "use shared";
  "use rare";
  try {
    f(given);
  } catch (error) {
    if (__mentions.vm && $c_host_is_stopping()) throw error;
  }
}
/** Only a cut sets it, so that a program without targets has none of this. */
let finishCutMove;
/** Also takes the controller of a signal. */
function finishMove(o) {
  "use shared";
  "use rare";
  if (!$is(o, "object")) return;
  const target = $hasOwn(o, "$$signal") ? o.$$signal : o;
  if (!$hasOwn(target, "$$listeners")) return;
  const real = target.$$real;
  if (!real || !$hasOwn(real, "$$cutMove")) return;
  const cut = real.$$cutMove;
  if (!cut || cut.isUnderWay) return;
  cut.isUnderWay = true;
  try {
    inGraphOf(target, () => moveListeners(target, real, cut.usual, cut.count | 0, cut.signal));
    real.$$cutMove = undefined;
  } finally {
    cut.isUnderWay = false;
  }
}
const leaveSources = signal => {};
/** Returns false if its signal has removed it since the move began. */
function moveEntry(target, entry) {
  const { type, callback, capture, once, passive, resists, signal } = entry;
  if (entry.isRemoved) return false;
  if (resists) return (engine("addResistingListener", target.$$real, type, callback, once), true);
  const options = { capture, once, passive, signal: undefined };
  // Otherwise it is about to remove the listener.
  if (
    signal &&
    !(isStaticSignal(signal) ? signal.$$aborted : inEngine("get", AbortSignal.prototype, "aborted", signal))
  )
    return (moveEntryWithSignal(target, entry, options), true);
  if (signal && !signal.$$onAbort.has(entry)) return false;
  return (forward(EventTarget.prototype.addEventListener, target.$$real, type, callback, options), true);
}
function moveEntryWithSignal(target, entry, options) {
  const { signal } = entry;
  const sources = sourcesOfSignal(signal);
  try {
    (signal.$$onAbort.delete(entry), listenersChanged(signal), (options.signal = realOf(signal)));
    forward(EventTarget.prototype.addEventListener, target.$$real, entry.type, entry.callback, options);
  } catch (error) {
    throw (keepRemoval(entry, sources), error);
  }
}
const sourcesOfSignal = signal => undefined;
const keepRemoval = (entry, sources) => {};
const moveHandler = (target, entry) => false;
const addAbortAlgorithm = (signal, f) => false;
const removeAbortAlgorithm = (signal, f) => false;
function makeRealTarget() {
  inGraphOf(this, target => moveListeners(target, engine("new", EventTarget)));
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
let hasListenerTimedOut = false;
const reportFromListener = error =>
  void ((__mentions.vm && (hasListenerTimedOut = $c_host_is_stopping())) || forward(reportError, undefined, error));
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
  // This does not finish its move, which could take along a signal in the middle of its abort.
  if (target.$$real)
    forward(EventTarget.prototype.removeEventListener, target.$$real, entry.type, entry.callback, entry.capture);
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
    if (entry.capture === captures && entry.type === type && entry.follows === undefined)
      found ? $push(found, entry) : (found = [entry]);
  }
  return found;
}
/** After a timeout of node:vm, the remaining listeners are not called, and those with "once" stay. */
const waitsForScript = (target, state, entry) => hasListenerTimedOut && $c_host_is_stopping();
/** The last comes first. With "slice", the list would become dynamic, and each dispatch slower. */
function entriesBehind(found, entry) {
  "use rare";
  const rest = $any([]);
  for (let n = found.length - 1; found[n] !== entry; n--) $push(listOnly(rest), found[n]);
  return rest;
}
/** The engine goes on with these listeners, and then with the phases that have not begun. */
function dispatchInEngine(event, entries, capturing, bubbling) {
  "use shared";
  "use rare";
  // The end of its move numbers the listeners.
  const target = realTarget(event.$$event.target);
  let [first, end] = [Infinity, 0];
  for (const { id } of entries) if (id !== undefined) [first, end] = [$min(first, +id), $max(end, id + 1)];
  const endOf = phase => (phase === Phase.UNDER_WAY ? end : phase);
  return engine("finishDispatch", target, realOf(event), first, endOf(capturing), endOf(bubbling));
}
const Phase = { TO_COME: -1, OVER: 0, UNDER_WAY: 1 };
/** Undefined for the face of the global one. */
const realTarget = target => (isProxy(target) ? undefined : realOf(target));
/**
 * A target that has crossed is far slower, but a stand-in costs more if most of its events cross, or if it has only a few.
 * So each stand-in, each event that gets one, and each listener that is left then, is a debt that dispatches pay off. With too much, the target crosses too.
 * A trusted event counts for more: the engine would have made it itself, with less memory.
 */
const Debt = { OF_LISTENER: 1, OF_EVENT: 4, OF_TRUSTED_EVENT: 256, OF_STAND_IN: 256, MOST_IN_A_ROW: 64 };
/** By their targets. Each has "debt" and "handOver". */
let standInsOfTargets;
let hasStandIns = false;
let debtOfStandIns = 0;
/** It falls with each dispatch to any target, so that the lookups end some time after the last crossing. */
let largestDebtOfTarget = 0;
function payForStandIns(target) {
  "use shared";
  if (debtOfStandIns) debtOfStandIns--;
  if (!largestDebtOfTarget) return;
  largestDebtOfTarget--;
  const standIn = standInsOfTargets.get(target);
  if (standIn?.debt) standIn.debt--;
}
function handOverTarget(target) {
  "use shared";
  "use rare";
  // An overflow halfway would lose its listeners.
  if (($needStack(), engine("isDeep"))) throw new RangeError("Maximum call stack size exceeded.");
  return realOf(target);
}
/** What the engine's version of an event has in place of its target: a function that it calls when it needs that. */
function standInForTarget(target, isTrusted) {
  "use shared";
  if (!isStaticTarget(target)) return;
  const debt = isTrusted ? Debt.OF_TRUSTED_EVENT : Debt.OF_EVENT;
  let standIn = standInsOfTargets?.get(target);
  if (!standIn) {
    const most = Debt.OF_STAND_IN * Debt.MOST_IN_A_ROW;
    if ((debtOfStandIns = $min(debtOfStandIns, most) + Debt.OF_STAND_IN) > most) return;
    standIn = { debt: 0, handOver: $any(() => handOverTarget(target)) };
    (standInsOfTargets ??= new WeakMap()).set(target, standIn);
    hasStandIns = true;
  }
  standIn.debt = $min(numberOnly(standIn.debt), largestDebtOfTarget) + debt;
  largestDebtOfTarget = $max(largestDebtOfTarget, debt * Debt.MOST_IN_A_ROW * 2);
  if (standIn.debt <= debt * Debt.MOST_IN_A_ROW) return standIn.handOver;
}
const Followed = { IS_STOPPED: 1, IS_CANCELED: 2, HAS_OTHER_TARGET: 4 };
/** Tells the engine how far the dispatch of an event has got that has crossed without its target. */
function followDispatch(event, isPassive) {
  "use shared";
  "use rare";
  const ask = () => engine("followDispatch", event.$$real, !!event.$$event.currentTarget, isPassive);
  return numberOnly(uninterrupted(ask, undefined));
}
/** Once an event has crossed, "isStopped" only means that it may be. */
function isStoppedFor(event, entry) {
  "use shared";
  if (!event.$$real) return !entry.resists;
  const standIn = standInsOfTargets?.get(event.$$event.target);
  if (standIn) standIn.debt += Debt.OF_LISTENER;
  return !!(followDispatch(event, entry.passive) & Followed.IS_STOPPED) && !entry.resists;
}
const hasGraphs = () => __mentions.moduleGraphs && engineLeads && $c_host_has_graphs();
// Only the system library knows about Bun.ModuleGraph.
const isInDisposedGraph = () => false;
function joinGraph(target) {}
function dispatchInGraph(target, event, some) {}
const inGraphOf = (target, f) => f(target);
/** To all of its listeners, unless some are given. */
function dispatch(target, event, some) {
  "use shared";
  const inOtherGraph = hasGraphs() ? dispatchInGraph(target, event) : undefined;
  if (inOtherGraph !== undefined) return !!inOtherGraph;
  const state = event.$$event;
  // Only the global target has one. A listener cannot get it as its receiver.
  const face = target.$$face;
  state.target = state.currentTarget = face ?? target;
  if (engineLeads && target.$$real) {
    const phases = some ? Phase.UNDER_WAY : Phase.TO_COME;
    return dispatchInEngine(event, some ?? [], phases, phases);
  }
  if (hasStandIns) payForStandIns(target);
  const listeners = some ?? target.$$listeners;
  for (let phase = 0; phase < 2; phase++) {
    const found = listenersFor(listOnly(listeners), state.type, !phase);
    if (!found) continue;
    for (const entry of found) {
      const { callback } = entry;
      if (entry.isRemoved || (state.isStopped && isStoppedFor(event, entry))) continue;
      if (__mentions.vm && waitsForScript(target, state, entry)) continue;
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
      state.isPassive = false;
      if (!engineLeads) continue;
      if ((face || target.$$real) && !(__mentions.vm && $c_host_is_stopping()))
        return phase
          ? dispatchInEngine(event, entriesBehind(found, entry), Phase.OVER, Phase.UNDER_WAY)
          : dispatchInEngine(event, entriesBehind(found, entry), Phase.UNDER_WAY, Phase.TO_COME);
      if (hasStandIns && event.$$real) state.isStopped = true;
    }
  }
  state.currentTarget = null;
  if (hasStandIns && event.$$real) return !(followDispatch(event, false) & Followed.IS_CANCELED);
  state.cancelBubble = state.isStopped = false;
  return !state.defaultPrevented;
}
provideClass(
  "EventTarget",
  function () {
    if (($runtimeOnly(), !new.target)) return forward(EventTarget, undefined);
    this.$$listeners = [];
    this.$$makeReal = makeRealTarget;
    if (hasGraphs()) joinGraph(this);
  },
  {
    addEventListener(type, callback, options = undefined) {
      const signal = ($runtimeOnly(), options?.signal);
      if (
        !isStaticTarget(this) ||
        typeof type !== "string" ||
        !$is(callback, "object") ||
        !(signal === undefined || isStaticSignal(signal))
      ) {
        if (options?.$kFollows && addAbortAlgorithm(this, callback)) return;
        if (options?.$kResistStopPropagation)
          return void engine("addResistingListener", this, type, callback, !!options.once);
        if (arguments.length < 2) return forward(EventTarget.prototype.addEventListener, this);
        return $unsupported("these arguments");
      }
      const entry = {
        type,
        callback,
        capture: capturesIn(options),
        once: !!options?.once,
        passive: !!options?.passive,
        signal,
        target: signal && this,
        resists: !!options?.$kResistStopPropagation,
        follows: options?.$kFollows,
        isRemoved: false,
        id: undefined,
      };
      if (signal?.$$aborted || findListener(this, type, callback, entry.capture)) return;
      this.$$listeners.push(entry);
      if (signal && (signal.$$onAbort ??= new Set()).add(entry).size > 64) dropLostTargets(signal);
      (listenersChanged(this), listenersChanged(signal));
    },
    removeEventListener(type, callback, options = undefined) {
      const entry = this?.$$listeners && findListener(this, type, callback, capturesIn(options));
      if (entry) removeEntry(this, entry);
      else if (arguments.length < 2) return forward(EventTarget.prototype.removeEventListener, this);
      else if (!isStaticTarget(this) || typeof type !== "string" || !(callback == null || $is(callback, "object")))
        return removeAbortAlgorithm(this, callback) ? undefined : $unsupported("these arguments");
    },
    dispatchEvent(event) {
      if (isStaticTarget(this) && stateOfEvent(event)?.currentTarget === null) {
        // What a listener throws is reported from here, and an overflow in that would end the process.
        $needStack();
        event.$$event.isTrusted = false;
        const goesOn = dispatch(this, event);
        if (__mentions.vm) stopIfAsked();
        return goesOn;
      }
      if (stateOfEvent(event)?.currentTarget)
        throw withCode(new Error(`The event "${event.type}" is already being dispatched`), "ERR_EVENT_RECURSION");
      if (stateOfEvent(event)) [event.$$event.target, event.$$event.isTrusted] = [null, false];
      return arguments.length ? $unsupported("these arguments") : forward(EventTarget.prototype.dispatchEvent, this);
    },
  },
);

/** Undefined if the engine has the state. */
const stateOfEvent = event =>
  $is(event, "object") && $hasOwn(event, "$$event") && !event.$$real ? event.$$event : undefined;
/** Of the state of an event that has crossed, the targets still hold as long as they have not. */
function stateOfCrossedEvent(event) {
  "use shared";
  "use rare";
  const state = $is(event, "object") && $hasOwn(event, "$$event") ? event.$$event : undefined;
  if (!state || !isStaticTarget(state.target)) return;
  if (state.currentTarget || !(followDispatch(event, false) & Followed.HAS_OTHER_TARGET)) return state;
  state.target = null;
}
function makeRealEvent() {
  const { detail } = this.$$event;
  return realEvent(this, detail === undefined ? Event : CustomEvent, { detail });
}
function realEvent(event, C, members, prototype) {
  const state = event.$$event;
  const { type, bubbles, cancelable, composed, target, isStopped, isPassive } = state;
  const real = engine("new", C, type, { __proto__: null, bubbles, cancelable, composed, ...members });
  adoptReal(real, event, prototype);
  if (state.defaultPrevented) forward(Event.prototype.preventDefault, real);
  if (target) {
    const given = standInForTarget(target, state.isTrusted) ?? realTarget(target);
    engine("adoptEvent", given, real, state.isTrusted, !!state.currentTarget, isPassive);
  }
  if (state.cancelBubble)
    forward(isStopped ? Event.prototype.stopImmediatePropagation : Event.prototype.stopPropagation, real);
  return real;
}
function isTrusted() {
  return !!(this.$$real ? this.$$real.isTrusted : this.$$event?.isTrusted);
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
    const { currentTarget } = stateOfEvent(this) ?? stateOfCrossedEvent(this) ?? $unsupported("this event");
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
for (const name of "type bubbles cancelable defaultPrevented composed timeStamp".split(" "))
  addMembers("Event.prototype", {
    get [name]() {
      return (stateOfEvent(this) ?? $unsupported("this event"))[name];
    },
  });
for (const name of ["target", "srcElement", "currentTarget"]) {
  const key = name === "srcElement" ? "target" : name;
  addMembers("Event.prototype", {
    get [name]() {
      return (stateOfEvent(this) ?? stateOfCrossedEvent(this) ?? $unsupported("this event"))[key];
    },
  });
}

const isStaticSignal = o => isStaticTarget(o) && $hasOwn(o, "$$aborted");
function controllerInEngine(signal) {
  if (signal.$$real) return (realOf(signal), signal.$$controller);
  const controller = (signal.$$controller = engine("new", AbortController));
  return (moveListeners(signal, controller.signal, undefined, 0, signal), controller);
}
/** It may be repeated. */
function moveStateOfSignal(signal, real) {
  if (signal.$$aborted) signal.$$controller.abort(signal.$$abortReason);
  if (signal.$$onAbort?.size) engine("addAbortAlgorithm", real, () => removeDependents(signal));
}
function removeDependents(signal) {
  if (signal.$$onAbort) for (const entry of signal.$$onAbort) removeEntry(entry.target, entry);
}
let [dependentLimit, dependentPages] = [4096, 1024];
/** A lasting signal must not keep the targets that it would remove listeners from. */
function dropLostTargets(signal) {
  "use shared";
  "use rare";
  const entries = signal.$$onAbort;
  if (entries.size < dependentLimit && $c_dyn_used_pages() < dependentPages) return;
  // Once the engine has the listeners, the target no longer leads to their entries.
  const loose = listOnly($any([]));
  for (const entry of entries) if (!entry.target.$$real) $push(loose, entry);
  for (const entry of loose) entries.delete(entry);
  $c_dyn_drop_unheld(loose);
  for (const entry of loose) if (entry) entries.add(entry);
  dependentLimit = 2 * entries.size + 64 * $c_dyn_used_pages() + 4096;
  dependentPages = 2 * $c_dyn_used_pages() + 1024;
}
function announceAbort(signal) {
  removeDependents(signal);
  if (!signal.$$listeners.length && !signal.$$real) return;
  const event = new Event("abort");
  event.$$event.isTrusted = true;
  dispatch(signal, event);
}
function abortSignal(signal, reason) {
  if (signal.$$aborted) return;
  // As in dispatchEvent.
  if (signal.$$listeners.length) $needStack();
  [signal.$$aborted, signal.$$abortReason] = [true, reason];
  announceAbort(signal);
}
function makeRealSignal() {
  inGraphOf(this, controllerInEngine);
}
function makeRealController() {
  return adoptReal(inGraphOf(this.$$signal, controllerInEngine), this);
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
  if (hasGraphs()) joinGraph(signal);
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
      if (__mentions.vm) stopIfAsked();
      abortSignal(signal, reason);
      if (__mentions.vm) stopIfAsked();
    },
  },
);
