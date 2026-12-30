// The rest of AbortSignal, in a program that has the system library.
//
// A signal of "any" has its sources and asks them. They only have it while it has listeners, so a lasting source keeps no others.

const reportFromListener = error => void (isStopping() || report(error));
function newException(message, name) {
  "use shared";
  const error = objectOnly(new (SYSTEM_HOOKS.supply("DOMException").value)(message, name));
  return ($c_dyn_put(error, "stack", "", UNLISTED), error);
}
const reasonOf = signal =>
  signal.$$aborted && signal.$$abortReason === undefined
    ? (signal.$$abortReason = newException("The operation was aborted.", "AbortError"))
    : signal.$$abortReason;
let signalClock = 0;
const isStaticSignal = o =>
  isStaticTarget(o) && $hasOwn(o, "$$aborted") && (o.$$sources ? askSources(o) : o.$$deadline && askDeadline(o), true);
const isAbortedBefore = (a, b) => (a.$$abortedAfter - b.$$abortedAfter || a.$$abortedAt - b.$$abortedAt) < 0;
function askSources(signal) {
  "use shared";
  let first;
  for (const source of listOnly(signal.$$sources))
    if ((askDeadline(source), source.$$aborted && (!first || isAbortedBefore(source, first)))) first = source;
  if (!first) return;
  [signal.$$aborted, signal.$$abortReason] = [true, reasonOf(first)];
  first.$$followers?.push(signal);
  listenersChanged(signal);
  signal.$$sources = undefined;
}
function listenersChanged(target) {
  "use shared";
  if (target?.$$deadline) return awaitDeadline(target);
  if (finishCutMove && target?.$$keptSources && !target.$$sources && !target.$$onAbort.size)
    for (const source of listOnly(target.$$keptSources)) source.$$dependents.delete(target);
  if (!target?.$$sources) return void target?.$$watcher?.listenersChanged();
  if (target.$$real) return;
  const isWanted = !target.$$aborted && (target.$$listeners.length || target.$$onAbort?.size);
  if (isWanted && (askSources(target), target.$$aborted)) return;
  for (const source of listOnly(target.$$sources)) {
    isWanted ? (source.$$dependents ??= $any(new Set())).add(target) : source.$$dependents?.delete(target);
    if (source.$$deadline) awaitDeadline(source);
  }
}
/** As in Bun, a timeout of node:vm that falls due before the first listener of an abort ends that one. */
let isBeforeListeners = false;
function abortSignal(signal, reason, hasTimedOut) {
  "use shared";
  if (signal.$$aborted) return;
  if (signal.$$listeners.length || signal.$$isSource) ($needStack(), (isBeforeListeners = !hasTimedOut));
  (markAborted(signal, reason), announceAbort(signal));
  if (signal.$$isSource) announceDependents(signal);
  isBeforeListeners = false;
}
function markAborted(signal, reason) {
  [signal.$$aborted, signal.$$abortReason, signal.$$abortedAt] = [true, reason, ++signalClock];
  if (!signal.$$isSource) return;
  signal.$$abortedAfter = lastDeadline;
  // Any listener may add the first ones to a dependent, which then joins these.
  signal.$$followers = $any([]);
  if (signal.$$dependents?.size) for (const dependent of signal.$$dependents) dependent.$$real || askSources(dependent);
}
function announceDependents(source) {
  "use shared";
  const followers = listOnly(source.$$followers);
  for (let sorted = 0, last = 0; followers.length;) {
    if (followers.length > sorted && followers.length > 1) followers.sort((a, b) => b.$$madeAt - a.$$madeAt);
    const dependent = $pop(followers);
    if (((sorted = followers.length), dependent.$$madeAt < last)) continue;
    last = dependent.$$madeAt;
    finishCutMove && dependent.$$lacksAlgorithms ? runLackingAlgorithms(dependent) : announceAbort(dependent);
  }
  source.$$followers = undefined;
}
const isStopping = () => __mentions.vm && $c_host_is_stopping();
/**
 * What Bun's native code does at an abort is a listener with "$kFollows" here. It comes before the event, and does not hear of any other.
 * It is "natively" for one that runs no code of the program, and so need not wait for the end of a script that has timed out.
 */
function announceAbort(signal, some) {
  "use shared";
  finishCutMove?.(signal);
  const entries = listOnly(some ?? signal.$$listeners);
  let n = 0;
  while (n < entries.length && !$at(entries, n).follows) n++;
  if (n < entries.length) isBeforeListeners = false;
  if (n < entries.length)
    for (const entry of entries.slice(n))
      if (entry.follows && !entry.isRemoved && (entry.follows === "natively" || !isStopping()))
        (removeEntry(signal, entry), runFollower(entry.callback));
  removeDependents(signal);
  if (signal.$$real) isBeforeListeners = false;
  else if (!entries.length) return;
  if (!isBeforeListeners && isStopping()) announceLater(signal, signal.$$real ? some : entries.slice());
  else fireEvent(signal, new Event("abort"), some);
}
/** Dispatches a new event as a trusted one. */
const fireEvent = (target, event, some) => void ((event.$$event.isTrusted = true), dispatch(target, event, some));
/** Returns false if that is no signal, or an aborted one. */
function addAbortAlgorithm(signal, f) {
  "use shared";
  finishCutMove?.(signal);
  if (signal.$$algorithms?.has(f)) return true;
  const id = engine("addAbortAlgorithm", signal.$$real ?? signal, f);
  if (id) (signal.$$algorithms ??= $any(new Map())).set(f, id);
  return !!id;
}
function removeAbortAlgorithm(signal, f) {
  "use shared";
  finishCutMove?.(signal);
  const id = $is(signal, "object") && $hasOwn(signal, "$$algorithms") && signal.$$algorithms.get(f);
  if (id) (signal.$$algorithms.delete(f), engine("removeAbortAlgorithm", signal.$$real ?? signal, id));
  return !!id;
}
function runFollower(f) {
  try {
    f();
  } catch (error) {
    reportFromListener(error);
  }
}
const announceLater = (signal, entries) => SYSTEM.post(() => announceAbort(signal, entries));
/** After a timeout of node:vm, the remaining listeners of an abort are called in a task, and those of other events not at all. */
function waitsForScript(target, state, entry) {
  if (isBeforeListeners) return (isBeforeListeners = false);
  if (!$c_host_is_stopping()) return false;
  if (!state.isTrusted || !signalOnly(target)) return true;
  if (!state.remaining) announceLater(target, (state.remaining = []));
  return ($push(listOnly(state.remaining), entry), true);
}
function controllerInEngine(signal) {
  if (signal.$$real) return (realOf(signal), signal.$$controller);
  const sources = isStaticSignal(signal) && signal.$$sources;
  // Their listeners may lead back to it.
  if (sources && (listOnly(sources).forEach(source => realOf(source)), signal.$$real)) return;
  const controller = (signal.$$controller = sources ? undefined : engine("new", AbortController));
  const real = sources ? forward(AbortSignal.any, AbortSignal, sources) : controller.signal;
  return (moveListeners(signal, real, AbortSignal.prototype, 0, signal), controller);
}
/** It may be repeated. */
function moveStateOfSignal(signal, real) {
  listenersChanged(signal);
  if (signal.$$aborted) signal.$$controller.abort(reasonOf(signal));
  if (signal.$$isSource || signal.$$onAbort?.size)
    engine("addAbortAlgorithm", real, reason => noteAbortOfEngine(signal, reason));
  // A dependent has its turn behind the listeners of its source. This one stands for all that are static.
  if (signal.$$isSource)
    engine("addAbortAlgorithm", forward(AbortSignal.any, AbortSignal, [real]), finishAbortOfEngine);
}
/** Only at the end of its move, which an abort of one of them has to finish. */
function leaveSources(signal) {
  if (signal.$$controller) return;
  if (!finishCutMove || !signal.$$keptSources || !signal.$$onAbort.size)
    for (const source of listOnly(signal.$$sources)) source.$$dependents?.delete(signal);
  signal.$$sources = undefined;
}
const sourcesOfSignal = signal => signal.$$sources ?? signal.$$keptSources;
/** For a listener that has failed to move. A signal of "any" is aborted some time before its turn comes to remove it. */
function keepRemoval(entry, sources) {
  "use reserve";
  "use shared";
  "use rare";
  const { signal } = entry;
  if (signal.$$real ? signal.$$controller : !sources) return;
  (signal.$$onAbort.add(entry), listenersChanged(signal));
  if (!sources || !signal.$$real) return;
  // It has moved without the listener, so only its sources can tell it.
  signal.$$keptSources = sources;
  for (const source of listOnly(sources)) (source.$$dependents ??= $any(new Set())).add(signal);
}
/** The engine has marked those whose move was cut as aborted, and so takes no more algorithms for them. */
function noteCutDependents(source) {
  "use shared";
  "use rare";
  for (const signal of source.$$dependents)
    if (signal.$$real && !signal.$$lacksAlgorithms)
      ((signal.$$lacksAlgorithms = true), source.$$followers.push(signal));
}
/** The engine then calls the listeners. */
function runLackingAlgorithms(signal) {
  "use shared";
  "use rare";
  runFollower(() => finishMove(signal));
  for (const entry of signal.$$listeners.slice())
    if (entry.follows && !entry.isRemoved) (removeEntry(signal, entry), runFollower(entry.callback));
  removeDependents(signal);
}
/** Those whose listeners the engine is calling. */
const abortingSources = [];
function noteAbortOfEngine(signal, reason) {
  // A request that threw may have added this algorithm all the same.
  if (signal.$$aborted) return;
  markAborted(signal, reason);
  if (finishCutMove && signal.$$dependents?.size) noteCutDependents(signal);
  removeDependents(signal);
  if (signal.$$isSource) $push(abortingSources, signal);
}
const finishAbortOfEngine = () => void (abortingSources.length && announceDependents($pop(abortingSources)));
HOST["AbortSignal.any"] = function any(given) {
  const signals = ($runtimeOnly(), $is(given, "object") && given[Symbol.iterator] ? $any([]) : undefined);
  if (signals)
    for (const item of given)
      if (($push(listOnly(signals), item), !isStaticSignal(item) && !(item instanceof AbortSignal))) break;
  if (!signals?.every(isStaticSignal)) return forward(any, this, $is(given, "array") ? given : (signals ?? given));
  for (const source of signals) if (source.$$aborted) return newSignal(true, reasonOf(source));
  const [signal, sources] = [newSignal(false, undefined), $any([])];
  for (const each of signals)
    for (const source of each.$$sources ?? [each])
      if (!sources.includes(source)) ($push(listOnly(sources), source), (source.$$isSource = true));
  [signal.$$sources, signal.$$madeAt] = [sources, ++signalClock];
  return signal;
};
/** For each listener that stands for a property such as "onabort": the name of its class, and a function from a target to its value. */
const HANDLERS = new Map();
const handlerBehind = listener =>
  listener === callAbortHandler ? ["AbortSignal", signal => signal.$$abortHandler] : HANDLERS.get(listener);
function moveHandler(target, { type, callback }) {
  const found = target.$$hasMovedHandlers && handlerBehind(callback);
  if (found) inEngine("set", SYSTEM.original(found[0]).prototype, `on${type}`, found[1](target), target.$$real);
  return !!found;
}
const signalOnly = o => ($is(o, "object") && !$is(o, "host") && $hasOwn(o, "$$aborted") ? o : undefined);
const { addEventListener: listenToTarget, removeEventListener: stopListeningToTarget } = HOST["EventTarget.prototype"];
function callAbortHandler(event) {
  const result = typeof this.$$abortHandler === "function" ? $call(this.$$abortHandler, this, event) : undefined;
  return result === false ? event.preventDefault() : result;
}
addMembers("AbortSignal.prototype", {
  get onabort() {
    return isStaticSignal(this) ? (this.$$abortHandler ?? null) : $unsupported("this signal");
  },
  set onabort(f) {
    if (!isStaticSignal(this)) return $unsupported("this signal");
    this.$$abortHandler = $is(f, "object") ? f : null;
    $call($is(f, "object") ? listenToTarget : stopListeningToTarget, this, "abort", callAbortHandler);
  },
});

// Timeouts
//
// Most signals are dropped long before they are due. So the loop only has the time of each, and the signal asks whether that has passed.

/** A binary heap of times, less `lostTime`. One timer waits for the first. */
const deadlines = [];
let deadlineTimer;
/** The latest that has had its turn among the timers. */
let lastDeadline = -Infinity;
/** Lists of the signals that have to be told, by their deadline. */
const awaitedSignals = new Map();
function addDeadline(time) {
  "use shared";
  let at = deadlines.length;
  for ($push(deadlines, time); at > 0 && time < $at(deadlines, (at - 1) >> 1); at = (at - 1) >> 1)
    $put(deadlines, at, $at(deadlines, (at - 1) >> 1));
  $put(deadlines, at, time);
  if (!at) (deadlineTimer?.$$cancel(), startDeadlineTimer(time));
}
function dropFirstDeadline() {
  "use shared";
  const time = $pop(deadlines);
  if (!deadlines.length) return void (deadlineTimer = undefined);
  let at = 0;
  for (let child; (child = (2 * at + 1) | 0) < deadlines.length; at = child) {
    if (child + 1 < deadlines.length && $at(deadlines, child + 1) < $at(deadlines, child)) child++;
    if (time <= $at(deadlines, child)) break;
    $put(deadlines, at, $at(deadlines, child));
  }
  ($put(deadlines, at, time), startDeadlineTimer($at(deadlines, 0)));
}
function startDeadlineTimer(time) {
  "use shared";
  function run() {
    dropFirstDeadline();
    lastDeadline = $max(lastDeadline, time);
    const signal = awaitedSignals.get(time)?.[0];
    if (!signal) return;
    runReporting(() => {
      $c_dyn_enter(signal.$$timeoutContext);
      const reason = ((signal.$$timeoutContext = undefined), newTimeoutReason());
      signal.$$real ? controllerInEngine(signal).abort(reason) : abortSignal(signal, reason);
    });
    // Not sooner, since the engine may run code that asks the signal before it tells any listener.
    setAwaited(signal, false);
  }
  const timer = (deadlineTimer = new Timeout(run, 0, false));
  timer.$$due = time + lostTime;
  timer.$$timerContext = undefined;
  (timer.$$change(true, false), addToHeap(timer));
}
const newTimeoutReason = () => newException("The operation timed out.", "TimeoutError");
function askDeadline(signal) {
  "use shared";
  if (!signal.$$deadline || signal.$$deadline > lastDeadline || signal.$$aborted || signal.$$isAwaited) return;
  [signal.$$abortReason, signal.$$aborted, signal.$$timeoutContext] = [newTimeoutReason(), true, undefined];
  [signal.$$abortedAt, signal.$$abortedAfter] = [0, signal.$$deadline];
}
function awaitDeadline(signal) {
  "use shared";
  askDeadline(signal);
  const isWanted = signal.$$listeners.length || signal.$$onAbort?.size || signal.$$dependents?.size || signal.$$real;
  setAwaited(signal, !signal.$$aborted && !!isWanted);
}
function setAwaited(signal, isAwaited) {
  "use shared";
  if (signal.$$isAwaited === isAwaited) return;
  const time = numberOnly(signal.$$deadline);
  const signals = listOnly(awaitedSignals.get(time) ?? $any([]));
  if ((signal.$$isAwaited = isAwaited)) return void ($push(signals, signal), awaitedSignals.set(time, signals));
  const last = $pop(signals);
  for (let n = 0; n < signals.length; n++) if ($at(signals, n) === signal) $put(signals, n, last);
  if (!signals.length) awaitedSignals.delete(time);
}
HOST["AbortSignal.timeout"] = function timeout(delay) {
  if (($runtimeOnly(), typeof delay !== "number" || !(delay >= 0 && delay < 2 ** 31)) || graphOf($c_dyn_context()))
    return forward(timeout, this, delay);
  // A time stays until it is due, which may take days. The engine forgets that of a signal that is gone.
  if (deadlines.length > 2 ** 23) return forward(timeout, this, delay);
  const [signal, time] = [newSignal(false, undefined), dueIn($max(delay | 0, 1)) - lostTime];
  [signal.$$deadline, signal.$$timeoutContext, signal.$$isAwaited] = [time, $c_dyn_context(), false];
  return (addDeadline(time), signal);
};
/** In milliseconds, for what blocks the loop. It is 0 unless that is the signal of a timeout. */
SYSTEM.timeLeftOf = signal =>
  signalOnly(signal)?.$$deadline ? $max(numberOnly(signal.$$deadline) + lostTime - $c_sys_clock(1), 1) : 0;

// The classes of the web

/** The engine's class or prototype then arrives as the library's. */
SYSTEM.arrivesAs = (builtin, ours) => void (builtin.$$arrivesAs = ours);
const ourVersionOf = o => ($is(o, "object") && $hasOwn(o, "$$arrivesAs") ? o.$$arrivesAs : o);
const arrivedPositions = new Set();
/** The library may have yet to load its version of these, which cannot happen in the middle of a message. */
const newArrivals = [];
function builtinAt(position) {
  if (!arrivedPositions.has(position)) (arrivedPositions.add(position), $push(newArrivals, BUILTINS[position]));
  return ourVersionOf(BUILTINS[position]);
}
const hasNewArrivals = () => newArrivals.length > 0;
function loadArrivals() {
  "use reserve";
  "use shared";
  "use rare";
  while (newArrivals.length) {
    const o = $pop(newArrivals);
    try {
      for (const path in ORIGINALS) {
        const C = ORIGINALS[path];
        const prototype = typeof C === "function" && $c_dyn_own(objectOnly(C), "prototype");
        if (prototype && (C === o || prototype === o)) SYSTEM_HOOKS.supply(path);
      }
    } catch {
      // Its file is loading already, or the stack is full.
    }
  }
}
SYSTEM.canCross = o => $hasOwn(o, "$$makeReal");
const otherDecoder = (label, options) => engine("construct", TextDecoder, TextDecoder, label, options);
const { decode: firstDecode } = HOST["TextDecoder.prototype"];
SYSTEM.decode = (decoder, input, options) => $call(firstDecode, decoder, input, options);
// For "crossesAs" of a target and of an event. Both take the library's prototype, which the engine has its own version of.
SYSTEM.moveListeners = (target, real, prototype, count) => moveListeners(target, real, prototype, count | 0);
SYSTEM.realEvent = (event, C, members, prototype) => realEvent(event, C, members, prototype);
/** It is not finished after a cut: the other port then moves both to a new channel, and the listeners have to go there. */
SYSTEM.moveListenersOfPort = (port, real, prototype) => {
  try {
    moveListeners(port, real, prototype);
  } finally {
    if (finishCutMove) real.$$cutMove = undefined;
  }
};
SYSTEM.noteHandler = (listener, name, valueOf) => void HANDLERS.set(listener, [name, valueOf]);
/** Whether the engine's target has such properties of its own. */
SYSTEM.hasMovedHandlers = target => (finishCutMove?.(target), !!target.$$hasMovedHandlers);
/** For a subclass of the library's, which its "makeReal" stands for. */
SYSTEM.extendEvent = (event, makeReal, members) => {
  const state = event.$$event;
  [state.subclass, state.members] = [$any(makeReal), $any(members)];
  objectOnly(event).$$makeReal = makeReal;
};
SYSTEM.newEvent = (prototype, type) => {
  const event = $create(objectOnly(prototype));
  return (startEvent(event, textOnly(type), undefined, undefined), event);
};
SYSTEM.membersOfEvent = (o, makeReal) => {
  const state = $is(o, "object") && $hasOwn(o, "$$event") ? o.$$event : undefined;
  return state?.subclass === makeReal ? state.members : undefined;
};
/** The function gets the record of each listener that is removed. */
SYSTEM.watchRemovals = (target, f) => void (objectOnly(target).$$onRemoval = $any(f));
SYSTEM.showTargetAs = (target, face) => {
  objectOnly(target).$$face = $any(face);
  SYSTEM_HOOKS.numberListeners = () => target.$$listeners.forEach((entry, id) => (entry.id = id));
};
SYSTEM.lastListener = target => target.$$listeners.at(-1);
/** Undefined if it is being dispatched, or is the engine's. */
SYSTEM.typeOfIdleEvent = event => (stateOfEvent(event)?.currentTarget === null ? event.$$event.type : undefined);
SYSTEM.watchListeners = (target, watcher) => void (objectOnly(target).$$watcher = $any(watcher));
SYSTEM.removeListeners = target => {
  for (const entry of target.$$listeners.slice()) removeEntry(target, entry);
};
SYSTEM.fire = (target, event) => fireEvent(target, event);
SYSTEM.mayHaveListener = (target, type) => {
  if (!isStaticTarget(target)) return true;
  for (const entry of listOnly(target.$$listeners)) if (entry.type === type) return true;
  return false;
};
SYSTEM.listenersOf = (target, type) =>
  isStaticTarget(target)
    ? target.$$listeners
        .filter(entry => entry.type === type && !entry.follows)
        .map(entry => handlerBehind(entry.callback)?.[1](target) ?? entry.callback)
    : undefined;
