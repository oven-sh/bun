// Weak references. A list has the targets, and now and then drops those that nothing else leads to.

const weakTargets = [];
const watches = [];
let [watchLimit, watchedPages] = [4096, 256];
/** Where an object is in those lists, what waits for its end, and what it is the token of. */
function watchOf(o) {
  "use shared";
  const watch = isTraced(o) ? $hasOwn(o, "$$watch") && o.$$watch : tokensLike(o).get(o);
  if (watch) return watch;
  const made = $any({ at: -1, ticket: $any({}), waiting: undefined, registered: undefined });
  isTraced(o) ? (o.$$watch = made) : tokensLike(o).set(o, made);
  return made;
}
/** Nothing tells of the end of a symbol or of an object of the engine. */
const isTraced = o => $is(o, "object") && !$is(o, "host");
let hostTokens, symbolTokens;
const tokensLike = o => (typeof o === "symbol" ? (symbolTokens ??= new WeakMap()) : (hostTokens ??= new WeakMap()));
function watchTarget(target) {
  "use shared";
  if (watches.length > idleLimit) dropIdleWatches();
  const watch = watchOf(target);
  if (watch.at < 0) ((watch.at = weakTargets.length), $push(watches, watch), $push(weakTargets, target));
  if (watches.length > watchLimit || $c_dyn_used_pages() > watchedPages) {
    watchLimit = watchedPages = Infinity;
    setImmediate(reviewTargets);
  }
  return watch;
}
let idleLimit = 256;
/** Nothing waits for such a one, and no WeakRef has its ticket, so this need not wait for the end of the job. */
function dropIdleWatches() {
  "use shared";
  let count = 0;
  $c_settle();
  for (let n = 0; n < watches.length; n++) {
    const watch = $at(watches, n);
    const isIdle = !watch.waiting && $c_has_one_owner(watch.ticket);
    watch.at = isIdle ? -1 : count;
    if (!isIdle) ($put(weakTargets, count, $at(weakTargets, n)), $put(watches, count++, watch));
  }
  ($truncate(watches, count), $truncate(weakTargets, count));
  // This is cheaper than a full collection, so it comes first while it helps.
  idleLimit = $min(2 * count + 256, 4 * count < 3 * watchLimit ? watchLimit - 1 : Infinity);
}
function dropTargets() {
  "use shared";
  if (watches.length) $c_dyn_drop_unheld(weakTargets);
  let [count, isFinalizing] = [0, false];
  for (const watch of watches) {
    const target = weakTargets[watch.at];
    watch.at = target === undefined ? -1 : count;
    if (target !== undefined) ($put(weakTargets, count, target), $put(watches, count++, watch));
    else if (watch.waiting)
      for (const entry of entriesIn(watch.waiting)) (setImmediate(finalize, entry), (isFinalizing = true));
  }
  ($truncate(watches, count), $truncate(weakTargets, count));
  setWatchLimits();
  // What the callbacks get is still there.
  if (isFinalizing) setImmediate(() => ($c_collect_all(), setWatchLimits()));
}
/** The fewest pages in use since the engine was last asked, and the factor at which to ask again. */
let [leastPages, patience] = [0, 2];
/** A dead wrapper holds its target. If many were left each time, the limits would keep rising. */
function reviewTargets() {
  const isDue = () => $c_dyn_used_pages() > patience * (leastPages = $min(leastPages, $c_dyn_used_pages())) + 512;
  if ((dropTargets(), !engineLeads || watches.length < 64 || !isDue())) return;
  const before = watches.length;
  (engine("collect"), dropTargets());
  [leastPages, patience] = [$c_dyn_used_pages(), watches.length < before - 16 ? 2 : 8];
}
function setWatchLimits() {
  [watchLimit, watchedPages] = [2 * watches.length + 64 * $c_dyn_used_pages(), 2 * $c_dyn_used_pages() + 256];
  idleLimit = $min(idleLimit, watchLimit - 1);
}
// A group of entries is undefined, the only one, or a set.
const entriesIn = group => (group instanceof Set ? [...group] : group ? [group] : []);
const withEntry = (group, entry) => (!group ? entry : (group instanceof Set ? group : new Set().add(group)).add(entry));
const withoutEntry = (group, entry) => (group instanceof Set && (group.delete(entry), group.size) ? group : undefined);
function forgetEntry(entry) {
  if (!entry.registry) return false;
  if (entry.token) entry.token.registered = withoutEntry(entry.token.registered, entry);
  if (entry.other && !entry.token.registered) tokensLike(entry.other).delete(entry.other);
  if (entry.watch) entry.watch.waiting = withoutEntry(entry.watch.waiting, entry);
  const { entries, end } = entry.registry;
  if (entries?.delete(entry)) (callsOf(entry.registry)?.delete(entry), entries.size || (end.watch.waiting = undefined));
  return ((entry.registry = undefined), true);
}
function finalize(entry) {
  const call = entry.cleanup ? entry : entry.registry && callsOf(entry.registry)?.get(entry);
  if (forgetEntry(entry) && call) $call(call.cleanup, undefined, call.held);
}
/** The entries of so many registries keep their callbacks and values. Later registries do that themselves, and may die. */
let lastingRegistries = 256;
/** What the entries of such a one have in its place. */
function standInFor(calls) {
  const [entries, watch] = [new Set(), watchTarget(calls)];
  const cleanup = all => entriesIn(all).forEach(forgetEntry);
  // This only waits while there are entries, so that "dropIdleWatches" can take the watch.
  const end = $any({ registry: LASTING, cleanup, held: entries, watch, token: undefined, other: false });
  return { entries, calls: new WeakRef(calls), end };
}
const LASTING = { entries: undefined, calls: undefined, end: undefined };
const canBeWeak = x => $is(x, "object") || (typeof x === "symbol" && Symbol.keyFor(x) === undefined);
const WEAKLY = "an object or a non-registered symbol";

/** So many objects of the engine are simply kept, which takes no requests. */
let lastingHosts = 256;
/** For the others, a link asks the engine. It keeps the answer until time or new links have paid for asking again. */
let [heldLinks, latestLink, newLinks] = [[], undefined, 0];
/** The most that were held since the last review, and how many take a collection. The delay is 0 while one is due. */
let [mostLinks, linkLimit, linkDelay] = [0, 0, 10];
function linkTo(target) {
  "use shared";
  if (latestLink?.target === target) return latestLink;
  if (16 * ++newLinks > heldLinks.length) releaseLinks(true);
  const link = { ask: engine("weaken", target), target };
  return (holdLink(link, target), (latestLink = link));
}
function holdLink(link, target) {
  "use shared";
  if (target === undefined) return ((linkLimit = $max(linkLimit - 2, 0)), (link.ask = undefined));
  $push(heldLinks, link);
  mostLinks = $max(mostLinks, heldLinks.length);
  if (mostLinks > 16 && linkDelay) (setTimeout(reviewLinks, linkDelay).unref(), (linkDelay = 0));
  return (link.target = target);
}
/** A target has to stay for the rest of a job that has seen it. The engine sees to that once it has been asked. */
function releaseLinks(isAmidJob) {
  "use shared";
  const links = heldLinks;
  [heldLinks, newLinks] = [[], 0];
  for (const link of links) (isAmidJob && $call(link.ask, undefined), (link.target = undefined));
}
/** If the program keeps looking at all of its references, no other collection would come while they are released. */
function reviewLinks() {
  const start = $c_sys_clock(1);
  releaseLinks(false);
  if (mostLinks > linkLimit + 256) (engine("collect"), (linkLimit = 2 * mostLinks));
  [mostLinks, linkDelay] = [0, 10 + $min(mostLinks / 100 + 10 * ($c_sys_clock(1) - start), 5000)];
}
class WeakRef {
  #watch;
  #kept;
  #link;
  constructor(target) {
    $runtimeOnly();
    if (!canBeWeak(target)) throwTypeError(`First argument to WeakRef should be ${WEAKLY}`);
    if ($is(target, "host") && lastingHosts-- <= 0) this.#link = linkTo($any(target));
    else this.#kept = isTraced(target) ? (this.#watch = watchTarget($any(target))).ticket : $any(target);
  }
  deref() {
    if (this.#watch) return this.#watch.at < 0 ? undefined : weakTargets[this.#watch.at];
    const link = this.#link;
    return link ? (link.target ?? (link.ask && holdLink(link, $call(link.ask, undefined)))) : this.#kept;
  }
}
const ownDeref = WeakRef.prototype.deref;
const callsOf = standIn => $call(ownDeref, standIn.calls);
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
    const entry = $any({
      registry: (this.#standIn ??=
        lastingRegistries-- > 0 ? { ...LASTING } : standInFor((this.#calls = $any(new Map())))),
      cleanup,
      held: isTraced(target) && held,
      watch: isTraced(target) && watchTarget($any(target)),
      token: given && watchOf($any(given)),
      other: !isTraced(given) && given,
    });
    if (this.#calls) {
      const { entries, end } = this.#standIn;
      if (entry.watch) (this.#calls.set(entry, { cleanup, held }), entries.add(entry), (end.watch.waiting = end));
      entry.cleanup = entry.held = undefined;
    }
    if (entry.watch) entry.watch.waiting = withEntry(entry.watch.waiting, entry);
    if (entry.token) entry.token.registered = withEntry(entry.token.registered, entry);
  }
  unregister(token) {
    if ((this.#cleanup, !canBeWeak(token))) throwTypeError(`unregister requires ${WEAKLY} as the unregistration token`);
    if (!isTraced(token) && !tokensLike(token).has($any(token))) return false;
    let isFound = false;
    for (const entry of entriesIn(watchOf($any(token)).registered))
      if (entry.registry === this.#standIn) isFound = forgetEntry(entry);
    return isFound;
  }
}
for (const C of [WeakRef, FinalizationRegistry])
  Object.defineProperty((globalThis[C.name] = C).prototype, Symbol.toStringTag, { value: C.name, configurable: true });
function collectTargets(collector, isFull) {
  $runtimeOnly();
  // Once the engine has code, its own collections take no wrappers.
  if (isFull && engineLeads) (releaseLinks(true), engine("collect"));
  const size = engineLeads ? forward(collector, undefined, isFull) : 0;
  if (isFull && !watches.length) $c_collect_all();
  return (dropTargets(), size + 32768 * $c_dyn_used_pages());
}
if (__mentions.weak) {
  HOST.Bun.gc = function gc(isFull) {
    return collectTargets(gc, isFull);
  };
  // The path of every module starts with "node:".
  provide("node:bun:jsc", {
    fullGC: function fullGC(_) {
      return collectTargets(fullGC, true);
    },
    gcAndSweep: function gcAndSweep(_) {
      return collectTargets(gcAndSweep, true);
    },
  });
}
