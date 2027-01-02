// What a program that makes weak references has in the place of weak.js. The collector knows their targets: see static_tier/targets.h.

let hasTargets = false;
/** Only a joint collection takes an object of the engine. */
let hasShownHost = false;
const [NEEDS_REVIEW, HAS_GONE_TARGETS] = [1, 2];
/** Between two callbacks. */
function attendToTargets(endsTurn) {
  "use shared";
  const news = $c_dyn_target_news(endsTurn, +hasShownHost);
  hasShownHost = false;
  if (news & NEEDS_REVIEW) reviewTargets(true);
  if (news) expectCallbacks();
}
/** As in loop.js. */
function finishTurn() {
  "use shared";
  do {
    while (ticks.length && !engineLeads) ((hasTicked = true), $shift(ticks)());
    if (engineLeads) return;
    isInJob = true;
    while (jobs.length && !engineLeads && !hasFirstTick()) runJob($shift(jobs));
    isInJob = false;
    if (engineLeads) return ($c_dyn_hand_over_turn(), runJobsEarly(loaderJobs));
    if (hasTargets && !jobs.length) attendToTargets(1);
  } while (ticks.length);
  if (failedStream) reportFailedWrite();
}
/** As in loop.js. A collection may have come since the last callback. */
const mayLoopWait = () =>
  !(hasTargets && (expectCallbacks(), expectsCallbacks)) && (awaitsEntry ? topLevels > 0 : isLoopActive());
function beforeServing(request) {
  if (!hasTargets) return;
  if (request === Op.CALL || request === Op.SETTLED || request === Op.TICK || request === Op.TIMER) attendToTargets(0);
}
function reviewTargets(isOfBoth) {
  "use shared";
  "use rare";
  $c_dyn_clear_targets();
  if (isOfBoth && engineLeads) engine("collect");
  $c_dyn_review_targets();
}
function collectTargets(collector, isFull) {
  $runtimeOnly();
  // Once the engine has code, its own collections take no wrappers.
  if (isFull && engineLeads) ($c_dyn_clear_targets(), engine("collect"));
  const size = engineLeads ? forward(collector, undefined, isFull) : 0;
  if (isFull || hasTargets) ($c_forget_everything(), reviewTargets(false), expectCallbacks());
  return size + 32768 * $c_dyn_used_pages();
}

/** An object that lives as long as a symbol or an object of the engine does. */
function shadowOf(o) {
  "use shared";
  let shadow = tokensLike(o).get(o);
  if (!shadow) tokensLike(o).set(o, (shadow = $any({ symbol: typeof o === "symbol" && o, uses: 0 })));
  return (shadow.uses++, shadow);
}
const tracedFor = o => (isTraced(o) ? o : shadowOf(o));

/** A pinned handle lives as long as its object does. */
const targetFor = o => ($is(o, "host") ? ((o.$$isPinned = true), o) : tracedFor(o));
const shownTarget = target => ((hasShownHost ||= $is(target, "host")), target);
class WeakRef {
  /** For the collector, this stands for the WeakRef, which would lose its layout. */
  #ticket;
  /** The place of an object, or -2 minus that of a symbol. */
  #at = -1;
  constructor(target) {
    $runtimeOnly();
    if (!canBeWeak(target)) throwTypeError(`First argument to WeakRef should be ${WEAKLY}`);
    hasTargets = true;
    const at = $c_dyn_refer_weakly((this.#ticket = $c_dyn_blank_handle()), targetFor(shownTarget($any(target))));
    this.#at = typeof target === "symbol" ? -2 - at : at;
  }
  deref() {
    const at = this.#at | 0;
    return at >= 0
      ? shownTarget($c_dyn_show_target(this.#ticket, at))
      : $c_dyn_show_target(this.#ticket, -2 - at)?.symbol;
  }
}

/** For each place, a callback or an entry, and then the argument. */
const registrations = [];
function registerTarget(target, callback, held) {
  "use shared";
  const at = $c_dyn_register_target(target);
  while (registrations.length < 2 * at + 2) $push(registrations, undefined);
  return ($put(registrations, 2 * at, callback), $put(registrations, 2 * at + 1, held), at);
}
function forgetPlace(at) {
  "use shared";
  ($c_dyn_unregister_target(at), $put(registrations, 2 * at, undefined), $put(registrations, 2 * at + 1, undefined));
}
/** It belongs to no asynchronous context. */
function inNextTurn(f) {
  "use shared";
  const restoreContext = contextOfTimer();
  try {
    (restoreContext && $c_host_enter(0), setImmediate(f));
  } finally {
    restoreContext?.();
  }
}
let expectsCallbacks = false;
function expectCallbacks() {
  "use shared";
  if (!expectsCallbacks && $c_dyn_gone_targets()) (inNextTurn(finalizeAll), (expectsCallbacks = true));
}
/** The collector counts what the callbacks will let go of, and would let more of that pile up each time. */
function reviewRegistries() {
  ($c_dyn_clear_targets(), $c_collect_all());
  // A dead wrapper holds its target, and so does a handle.
  if (engineLeads && $c_dyn_used_pages() > 2 * leastPages + 512)
    (engine("collect"), $c_collect_all(), (leastPages = Infinity));
  if ($c_dyn_gone_targets()) (expectCallbacks(), setImmediate(() => ($c_collect_all(), setWatchLimits())));
  else setWatchLimits();
}
let newRegistrations = 0;
function setWatchLimits() {
  [newRegistrations, idleLimit] = [0, 256 + 2 * $c_dyn_used_pages()];
  [leastPages, watchedPages] = [$min(leastPages, $c_dyn_used_pages()), 2 * $c_dyn_used_pages() + 256];
}
function finalizeAll() {
  try {
    for (let left = $c_dyn_gone_targets(), at; left-- > 0 && (at = $c_dyn_take_gone_target()) >= 0;) finalize(at);
  } finally {
    ((expectsCallbacks = false), expectCallbacks());
  }
}
function finalize(at) {
  "use shared";
  const [callback, held] = [registrations[2 * at], registrations[2 * at + 1]];
  if (!callback) return;
  forgetPlace(at);
  // As in Bun, it is called on itself.
  if (typeof callback === "function") return void $call(callback, callback, held);
  const { cleanup, entries } = callback.registry;
  const call = entries && callsOf(callback.registry)?.get(callback);
  forgetEntry(callback);
  const f = cleanup ?? call?.cleanup;
  if (f) $call(f, f, call ? call.held : held);
}
const callsOf = standIn => (standIn.at < 0 ? undefined : $c_dyn_registered_target(standIn.at | 0));
/** Only a registration with a token has an entry, or one in a registry that may die. */
function forgetEntry(entry) {
  "use shared";
  const { registry, token, at } = entry;
  if (at < 0) return;
  (forgetPlace(at | 0), (entry.at = -1));
  if (token) token.registered = withoutEntry(token.registered, entry);
  if (!registry.entries?.delete(entry)) return;
  callsOf(registry)?.delete(entry);
  if (!registry.entries.size && registry.at >= 0) (forgetPlace(registry.at | 0), (registry.at = -1));
}
function forgetRegistry(standIn) {
  standIn.at = -1;
  for (const entry of entriesIn(standIn.entries)) forgetEntry(entry);
}
/** It has the entries of a token. */
const watchOf = o => ($hasOwn(o, "$$watch") ? o.$$watch : (o.$$watch = $any({ registered: undefined })));
class FinalizationRegistry {
  #cleanup;
  #standIn;
  #calls;
  constructor(cleanup) {
    if (typeof cleanup !== "function") throwTypeError("First argument to FinalizationRegistry should be a function");
    this.#cleanup = cleanup;
  }
  register(target, held, given = undefined) {
    const cleanup = this.#cleanup;
    if (!canBeWeak(target)) throwTypeError(`register requires ${WEAKLY} as the target`);
    if (target === held)
      throwTypeError("register expects the target object and the holdings parameter are not the same");
    if (given !== undefined && !canBeWeak(given))
      throwTypeError(`register requires ${WEAKLY} as the unregistration token`);
    ($runtimeOnly(), (hasTargets = true), expectCallbacks());
    // Only a collection counts the pages, and the next one may be far off.
    if (++newRegistrations > idleLimit) ((idleLimit *= 2), $c_settle());
    if ($c_dyn_used_pages() > watchedPages) (inNextTurn(reviewRegistries), (watchedPages = Infinity));
    const registry = (this.#standIn ??= $any(
      lastingRegistries-- > 0
        ? { cleanup, entries: undefined, at: -1 }
        : { cleanup: undefined, entries: new Set(), at: -1 },
    ));
    const traced = targetFor($any(target));
    if (!given && registry.cleanup) return void registerTarget(traced, $any(cleanup), $any(held));
    const token = given && watchOf(tracedFor($any(given)));
    const entry = $any({ registry, token, at: -1, uses: given === target && typeof given === "symbol" ? 2 : 1 });
    if (token) token.registered = withEntry(token.registered, entry);
    if (registry.entries) {
      ((this.#calls ??= $any(new Map())).set(entry, { cleanup, held }), registry.entries.add(entry));
      if (registry.at < 0) registry.at = registerTarget(this.#calls, $any(forgetRegistry), registry);
    }
    entry.at = registerTarget(traced, entry, registry.cleanup && $any(held));
  }
  unregister(given) {
    if ((this.#cleanup, !canBeWeak(given))) throwTypeError(`unregister requires ${WEAKLY} as the unregistration token`);
    const token = isTraced(given) ? $any(given) : tokensLike(given).get($any(given));
    if (!token || !$hasOwn(token, "$$watch")) return false;
    let uses = 0;
    for (const entry of entriesIn(token.$$watch.registered))
      if (entry.registry === this.#standIn && entry.at >= 0) (forgetEntry(entry), (uses += entry.uses));
    // Such a weak key takes longer to die.
    if (!isTraced(given) && !(token.uses -= uses)) tokensLike(given).delete($any(given));
    return uses > 0;
  }
}
