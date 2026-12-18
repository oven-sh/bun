// The rest of AbortSignal, in a program that has the system library.
//
// A signal of "any" has its sources and asks them. They only have it while it has listeners, so a lasting source keeps no others.

const reportFromListener = error => report(error, undefined, true);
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
const isStaticSignal = o => isStaticTarget(o) && $hasOwn(o, "$$aborted") && (o.$$sources && askSources(o), true);
function askSources(signal) {
  "use shared";
  let first;
  for (const source of listOnly(signal.$$sources))
    if (source.$$aborted && !(first?.$$abortedAt < source.$$abortedAt)) first = source;
  if (!first) return;
  [signal.$$aborted, signal.$$abortReason] = [true, reasonOf(first)];
  first.$$followers?.push(signal);
  listenersChanged(signal);
  signal.$$sources = undefined;
}
function listenersChanged(target) {
  "use shared";
  if (!target?.$$sources) return;
  const isWanted = !target.$$aborted && (target.$$listeners.length || target.$$onAbort?.size);
  if (isWanted && !target.$$real && (askSources(target), target.$$aborted)) return;
  for (const source of listOnly(target.$$sources))
    isWanted && !target.$$real
      ? (source.$$dependents ??= $any(new Set())).add(target)
      : source.$$dependents?.delete(target);
}
function abortSignal(signal, reason) {
  "use shared";
  if (signal.$$aborted) return;
  [signal.$$aborted, signal.$$abortReason, signal.$$abortedAt] = [true, reason, ++signalClock];
  if (!signal.$$isSource) return void (signal.$$real || announceAbort(signal));
  // Any listener may add the first ones to a dependent, which then joins these.
  const followers = (signal.$$followers = $any([]));
  if (signal.$$dependents?.size) for (const dependent of signal.$$dependents) askSources(dependent);
  if (!signal.$$real) announceAbort(signal);
  for (let sorted = 0, last = 0; followers.length;) {
    if (followers.length > sorted && followers.length > 1) followers.sort((a, b) => b.$$madeAt - a.$$madeAt);
    const dependent = $pop(listOnly(followers));
    if (((sorted = followers.length), dependent.$$madeAt < last)) continue;
    last = dependent.$$madeAt;
    dependent.$$real ? dependent.dispatchEvent(new Event("abort")) : announceAbort(dependent);
  }
  signal.$$followers = undefined;
}
function controllerInEngine(signal) {
  if (signal.$$controller) return signal.$$controller;
  const sources = isStaticSignal(signal) && signal.$$sources;
  const controller = sources ? undefined : engine("new", AbortController);
  const real = linkReal(signal, sources ? forward(AbortSignal.any, AbortSignal, sources) : controller.signal);
  signal.$$controller = controller;
  listenersChanged(signal);
  if (signal.$$aborted) controller.abort(signal.$$abortReason);
  if (signal.$$isSource) real.addEventListener("abort", () => real.aborted && abortSignal(signal, real.reason), true);
  if (signal.$$onAbort?.size) real.addEventListener("abort", () => real.aborted && removeDependents(signal), true);
  return (moveListeners(signal, real), controller);
}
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
HOST["AbortSignal.timeout"] = function timeout(delay) {
  if (($runtimeOnly(), typeof delay !== "number" || !(delay >= 0 && delay < 2 ** 31)))
    return forward(timeout, this, delay);
  const signal = newSignal(false, undefined);
  function expire() {
    $c_dyn_enter(undefined);
    const reason = newException("The operation timed out.", "TimeoutError");
    signal.$$real ? signal.$$controller.abort(reason) : abortSignal(signal, reason);
  }
  return (newTimer(expire, $max(delay | 0, 1), false).$$hold(false), signal);
};
const signalOnly = o => ($is(o, "object") && !$is(o, "host") && $hasOwn(o, "$$aborted") ? o : undefined);
function callAbortHandler(event) {
  const result = typeof this.$$abortHandler === "function" ? $call(this.$$abortHandler, this, event) : undefined;
  return result === false ? event.preventDefault() : result;
}
addMembers("AbortSignal.prototype", {
  get onabort() {
    return (signalOnly(this) ?? $unsupported("this signal")).$$abortHandler ?? null;
  },
  set onabort(f) {
    (signalOnly(this) ?? $unsupported("this signal")).$$abortHandler = $is(f, "object") ? f : null;
    $is(f, "object")
      ? this.addEventListener("abort", callAbortHandler)
      : this.removeEventListener("abort", callAbortHandler);
  },
});

// The classes of the web

/** The engine's class or prototype then arrives as the library's. */
SYSTEM.arrivesAs = (builtin, ours) => void (builtin.$$arrivesAs = ours);
function builtinAt(position) {
  const o = BUILTINS[position];
  return $is(o, "object") && $hasOwn(o, "$$arrivesAs") ? o.$$arrivesAs : o;
}
SYSTEM.canCross = o => $hasOwn(o, "$$makeReal");
SYSTEM.listenersOf = (target, type) =>
  isStaticTarget(target)
    ? target.$$listeners
        .filter(entry => entry.type === type)
        .map(entry => (entry.callback === callAbortHandler ? target.$$abortHandler : entry.callback))
    : undefined;
