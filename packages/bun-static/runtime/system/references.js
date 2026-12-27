// WeakRef and FinalizationRegistry. The collector has their targets in two lists, and they have the places: see static_tier/targets.h.

const { queueMicrotask, setTimeout } = globalThis;
const isWeakKey = x => $isObject(x) || (typeof x === "symbol" && Symbol.keyFor(x) === undefined);
/** The collector does not see symbols. So the target is an object that lives as long as the symbol does. */
let shadows;
function shadowOf(symbol) {
  let shadow = (shadows ??= new WeakMap()).get(symbol);
  if (!$isObject(shadow)) shadows.set(symbol, (shadow = { symbol }));
  return shadow;
}

/** The entries of so many registries keep their callbacks and values. Later registries do that themselves, and may die. */
const LASTING_REGISTRIES = 256;
/** By label: the callback of such a registry while it has entries without a token, and their number. The label of any other entry is 0. */
const labels = [{ cleanup: undefined, count: 0 }];
/** By place: the argument of the callback, or an Entry if the label is 0. Each row ends with their number, and goes once it is empty. */
const rows = [];
const ROW = 64;
let spareRow;
let entries = 0;
/** It calls nothing once it has changed anything, since the stack may be full. */
function add(target, label, value) {
  spareRow ??= newRow();
  const at = $sys.registerTarget(target, label);
  const n = (at / ROW) | 0;
  if (n >= rows.length || !rows[n]) ((rows[n] = spareRow), (spareRow = undefined));
  return ((rows[n][at % ROW] = value), rows[n][ROW]++, labels[label].count++, entries++, at);
}
function newRow() {
  const row = new Array(ROW + 1);
  for (let n = 0; n <= ROW; n++) row[n] = 0;
  return row;
}
function remove(at, label) {
  const n = (at / ROW) | 0;
  const row = rows[n];
  ((row[at % ROW] = 0), entries--);
  if (!--row[ROW]) ((spareRow = row), (rows[n] = undefined));
  if (!--labels[label].count) labels[label].cleanup = undefined;
}
/** For a registration with a token, or one in a registry that may die. Those of a token are linked behind its first. */
class Entry {
  at = -1;
  cleanup;
  held;
  standIn;
  previous;
  next;
}
/** The "standIn" of such a registry has its entries. While there are any, its "watch" has the registry's "calls" as a target. */
function forget(entry) {
  const { at, standIn, previous, next } = entry;
  if (at < 0) return false;
  (remove(at, 0), $sys.unregisterTarget(at), (entry.at = -1), (entry.cleanup = entry.held = undefined));
  if (previous && (previous.next = next)) next.previous = previous;
  if (!standIn) return true;
  if (entry === standIn.watch) for (const other of standIn.entries) forget(other);
  else {
    (standIn.entries.delete(entry), callsOf(standIn)?.held.delete(entry));
    if (!standIn.entries.size) forget(standIn.watch);
  }
  return true;
}
const callsOf = standIn => $sys.registeredTarget(standIn.watch.at);

function finalizeAll() {
  let left = $sys.goneTargets();
  try {
    // A callback may run the event loop.
    while (left-- > 0 && $sys.goneTargets()) finalize($sys.goneLabel(), $sys.takeGoneTarget());
  } finally {
    if (left > 0) $prelude.post(finalizeAll);
  }
}
function finalize(label, at) {
  const value = rows[(at / ROW) | 0]?.[at % ROW];
  if (!label) return value && finalizeEntry(value);
  const { cleanup } = labels[label];
  (remove(at, label), callBack(cleanup, value));
}
function finalizeEntry(entry) {
  const calls = entry.standIn && callsOf(entry.standIn);
  const { cleanup } = calls ?? entry;
  const held = calls ? calls.held.get(entry) : entry.held;
  if ((forget(entry), cleanup)) callBack(cleanup, held);
}
/** As in Bun, it is called on itself, and in no asynchronous context. */
const callBack = (cleanup, held) => ($sys.setContext(undefined), cleanup.call(cleanup, held));

/** With fewer entries, the callbacks wait for the next look, unless the program has come to rest. */
const MANY = 16;
let [limit, isScheduled, newEntries, growth] = [MANY, false, 0, 0];
const dueCallbacks = () => (entries >= limit ? $sys.goneTargets() : 0);
/** The fewest entries since the engine was last asked to collect, and since the heaps have last grown. */
let [survivors, leastEntries] = [0, 0];
/** How often in a row few targets went only then. */
let vainRequests = 0;
/** Up to this size of the heap, the callbacks are taken to free little. */
let vainSize = 0;
function collectAfterCallbacks() {
  const before = $prelude.heapSize();
  $prelude.collect();
  vainSize = $prelude.heapSize() < 0.75 * before ? 0 : 2 * before + (48 << 20);
}
function tidy() {
  $sys.endShowings();
  let gone = dueCallbacks();
  if (gone) noteGrowth();
  ((isScheduled = false), (limit = MANY));
  if (!gone && !growth) return;
  // A dead wrapper holds its target, and so does a handle.
  if (growth === NEEDS_REVIEW && entries - gone > survivors + 64) {
    const more = ($prelude.engine("collect"), $sys.goneTargets() - gone);
    [vainRequests, gone, survivors] = [more > 16 ? 0 : vainRequests + 1, gone + more, Infinity];
  }
  if (entries - gone < survivors) survivors = entries - gone;
  if (gone) $prelude.soon(finalizeAll);
  // The collector took what they let go of for live, and would let twice as much pile up each time.
  const mayFreeMuch = growth && ((growth === NEEDS_REVIEW && !vainRequests) || $prelude.heapSize() > vainSize);
  if (gone > (mayFreeMuch ? 16 : 10000 + $prelude.heapSize() / 1024)) $prelude.soon(collectAfterCallbacks);
  growth = 0;
}
function noteGrowth() {
  newEntries = 0;
  const news = entries >= 32 && $sys.registryNews(vainRequests < 2);
  // With less memory for each, they are not what makes the heaps grow.
  if (news && $prelude.heapSize() > 4096 * (entries - leastEntries))
    (schedule(), (growth = growth === NEEDS_REVIEW ? growth : news));
  if (news || entries < leastEntries) leastEntries = entries;
}
function schedule() {
  if (isScheduled) return;
  const context = $sys.context();
  ($sys.setContext(undefined), setTimeout(tidy, 1).unref(), $sys.setContext(context));
  isScheduled = true;
}
/** As in static_tier/targets.h, which keeps a target for the rest of the turn in which it is shown. */
const NEEDS_REVIEW = 1;
function beforeShowing(asksEngine) {
  const news = (schedule(), $sys.targetNews(asksEngine));
  if (news === NEEDS_REVIEW) ($prelude.engine("collect"), $sys.reviewTargets());
  else if (news) queueMicrotask(() => {});
}
/** For a program that neither rests nor registers more. A timer would keep a top level waiting. */
let nextLook = 0;
const { eachTurn, afterDemandedCollection } = $prelude.hooks;
$prelude.hooks.eachTurn = now => {
  eachTurn?.(now);
  if (entries && $sys.hasLooked()) nextLook = now;
  if (dueCallbacks()) schedule();
  if (now < nextLook) return;
  if (nextLook && entries) $prelude.soon(look);
  nextLook = now + 1000;
};
function look() {
  if ($sys.goneTargets()) $prelude.post(finalizeAll);
}
$prelude.hooks.afterDemandedCollection = () => (afterDemandedCollection?.(), look());
// After a task, "beforeExit" would come again, and its listener may be what collects.
$prelude.hooks.beforeCollection = () => ($sys.endShowings(), (limit = 0), entries && schedule());

/** Only a joint collection takes an object of the engine. */
let hasShownHost = false;
class WeakRef {
  /** The place of an object, or the complement of that of a symbol. */
  #at = 0;
  constructor(target) {
    if (!isWeakKey(target))
      throw new TypeError("First argument to WeakRef should be an object or a non-registered symbol");
    beforeShowing(false);
    this.#at =
      typeof target === "symbol" ? ~$sys.referWeakly(this, shadowOf(target)) : $sys.referWeakly(this, target) | 0;
  }
  deref() {
    beforeShowing(hasShownHost);
    const at = this.#at;
    const target = at < 0 ? $sys.showTarget(this, ~at)?.symbol : $sys.showTarget(this, at);
    return ((hasShownHost = $prelude.isHost(target)), target);
  }
  static {
    $prelude.hooks.weakTargetOf = o =>
      #at in o && [o.#at < 0 ? $sys.peekAtTarget(o, ~o.#at)?.symbol : $sys.peekAtTarget(o, o.#at)];
  }
}
class FinalizationRegistry {
  #cleanup;
  /** The first entry of each token. */
  #groups = new WeakMap();
  /** It is 0 if the registry may die. */
  #label;
  #calls;
  constructor(cleanup) {
    if (typeof cleanup !== "function")
      throw new TypeError("First argument to FinalizationRegistry should be a function");
    this.#cleanup = cleanup;
  }
  register(target, held, token = undefined) {
    if (!isWeakKey(target)) throw new TypeError("register requires an object or a non-registered symbol as the target");
    if (target === held)
      throw new TypeError(
        "register expects the target object and the holdings parameter are not the same. Otherwise, the target can never be collected",
      );
    if (token !== undefined && !isWeakKey(token))
      throw new TypeError("register requires an object or a non-registered symbol as the unregistration token");
    const cleanup = this.#cleanup;
    if (++newEntries >= 32) noteGrowth();
    if (dueCallbacks()) schedule();
    if (typeof target === "symbol") target = shadowOf(target);
    const label = (this.#label ??= labels.length > LASTING_REGISTRIES ? 0 : labels.length);
    if (label === labels.length) labels[label] = { cleanup: undefined, count: 0 };
    if (label && !token) (add(target, label, held), (labels[label].cleanup = cleanup));
    else this.#addEntry(target, held, token);
  }
  #addEntry(target, held, token) {
    const entry = new Entry();
    const first = token && this.#groups.get(token);
    if (token && !first) this.#groups.set(token, entry);
    if (this.#label) ((entry.cleanup = this.#cleanup), (entry.held = held));
    else {
      const calls = (this.#calls ??= {
        cleanup: this.#cleanup,
        held: new Map(),
        standIn: { watch: new Entry(), entries: new Set() },
      });
      const { standIn } = calls;
      entry.standIn = standIn.watch.standIn = standIn;
      if (standIn.watch.at < 0) standIn.watch.at = add(calls, 0, standIn.watch);
      (calls.held.set(entry, held), standIn.entries.add(entry));
    }
    entry.at = add(target, 0, entry);
    if (!first) return;
    if ((entry.next = first.next)) entry.next.previous = entry;
    ((entry.previous = first), (first.next = entry));
  }
  unregister(token) {
    if (!isWeakKey(token))
      throw new TypeError("unregister requires an object or a non-registered symbol as the unregistration token");
    let hadAny = false;
    for (let entry = this.#groups.get(token); entry; entry = entry.next) if (forget(entry)) hadAny = true;
    return (this.#groups.delete(token), hadAny);
  }
}
for (const C of [WeakRef, FinalizationRegistry])
  Object.defineProperty(C.prototype, Symbol.toStringTag, { value: C.name, configurable: true });
$provide("WeakRef", WeakRef);
$provide("FinalizationRegistry", FinalizationRegistry);
module.exports = { WeakRef };
