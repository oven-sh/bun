// WeakRef and FinalizationRegistry. A target is the only key of a weak table, which the collector of cycles empties.

const { queueMicrotask, setTimeout } = globalThis;
const isWeakKey = x => $isObject(x) || (typeof x === "symbol" && Symbol.keyFor(x) === undefined);
const cellFor = target => new WeakSet().add(target);
const targetIn = cell => $prelude.firstKey(cell);

/** What has been registered. Nothing tells when a target goes, so they are looked at whenever their number has doubled, or the heaps have grown. */
const entries = new Set();
let [limit, isScheduled, newEntries, growth] = [16, false, 0, 0];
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
/** True only once. */
const hasGone = entry => !!entry.cell && (!targetIn(entry.cell) || isOrphan(entry)) && ((entry.cell = undefined), true);
/** The entries of so many registries keep their callbacks and values. Later registries do that themselves, and may die. */
let lastingRegistries = 256;
/** Such an entry holds a cell for the calls of its registry. */
const isOrphan = entry => !entry.cleanup && !targetIn(entry.held);
function tidy() {
  ($sys.endShowings(), (isScheduled = false), (limitInTurn = 0));
  if (entries.size < limit && !growth) return;
  let gone = queueCallbacks();
  // A dead wrapper holds its target, and so does a handle.
  if (growth === NEEDS_REVIEW && entries.size - gone > survivors + 64) {
    const more = ($prelude.engine("collect"), queueCallbacks());
    [vainRequests, gone, survivors] = [more > 16 ? 0 : vainRequests + 1, gone + more, Infinity];
  }
  if (entries.size - gone < survivors) survivors = entries.size - gone;
  // The collector took their entries for live, and would let twice as many pile up each time.
  const mayFreeMuch = growth && ((growth === NEEDS_REVIEW && !vainRequests) || $prelude.heapSize() > vainSize);
  if (gone > (mayFreeMuch ? 16 : 10000)) $prelude.soon(collectAfterCallbacks);
  [limit, growth] = [2 * entries.size + 16, 0];
}
function queueCallbacks() {
  let gone = 0;
  for (const entry of entries) if (hasGone(entry)) (gone++, $prelude.soon(finalize, entry));
  return gone;
}
function finalize(entry) {
  if (!entries.delete(entry)) return;
  limit -= 2;
  entry.group?.delete(entry);
  const calls = entry.cleanup ? undefined : targetIn(entry.held);
  const { cleanup, held } = calls?.get(entry) ?? entry;
  calls?.delete(entry);
  if (cleanup) callBack(cleanup, held);
}
/** As in Bun, it is called on itself, and in no asynchronous context. */
const callBack = (cleanup, held) => ($sys.setContext(undefined), cleanup.call(cleanup, held));
/** Callbacks and their arguments, which take far less memory than entries while a long turn lasts. */
let dueCalls = [];
let [madeCalls, limitInTurn] = [0, 0];
function shrinkEntries() {
  for (const entry of entries) {
    if (!entry.cell || !entry.cleanup || entry.group || targetIn(entry.cell)) continue;
    if (!dueCalls.length) $prelude.post(makeDueCalls);
    (dueCalls.push(entry.cleanup, entry.held), (entry.cell = undefined), entries.delete(entry));
  }
  limitInTurn = 4 * entries.size;
}
function makeDueCalls() {
  try {
    for (const end = dueCalls.length; madeCalls < end;) callBack(dueCalls[madeCalls++], dueCalls[madeCalls++]);
  } finally {
    if (2 * madeCalls >= dueCalls.length) [dueCalls, madeCalls] = [dueCalls.slice(madeCalls), 0];
    if (dueCalls.length) $prelude.post(makeDueCalls);
  }
}
function afterManyEntries() {
  newEntries = 0;
  const news = entries.size >= 32 && $sys.registryNews(vainRequests < 2);
  // With less memory for each, their number doubles soon enough.
  if (news && $prelude.heapSize() > 4096 * (entries.size - leastEntries))
    (schedule(), (growth = growth === NEEDS_REVIEW ? growth : news));
  if (news || entries.size < leastEntries) leastEntries = entries.size;
  if (entries.size > limit + limitInTurn + 65536) shrinkEntries();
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
  if (entries.size && $sys.hasLooked()) nextLook = now;
  if (now < nextLook) return;
  if (nextLook && entries.size) $prelude.soon(look);
  nextLook = now + 1000 + entries.size / 20;
};
function look() {
  for (const entry of entries) if (hasGone(entry)) (limit++, $prelude.post(finalize, entry));
}
$prelude.hooks.afterDemandedCollection = () => (afterDemandedCollection?.(), look());
// After a task, "beforeExit" would come again, and its listener may be what collects.
$prelude.hooks.beforeCollection = () => ($sys.endShowings(), (limit = 0), entries.size && schedule());

class WeakRef {
  /** For an object of the engine, it is a function that asks a WeakRef of the engine. */
  #cell;
  constructor(target) {
    if (!isWeakKey(target))
      throw new TypeError("First argument to WeakRef should be an object or a non-registered symbol");
    beforeShowing(false);
    if ($prelude.isHost(target)) this.#cell = $prelude.engine("weaken", target);
    else $sys.showTarget((this.#cell = cellFor(target)));
  }
  deref() {
    const cell = this.#cell;
    if (typeof cell === "function") return (beforeShowing(true), cell());
    return (beforeShowing(false), $sys.showTarget(cell));
  }
  static {
    $prelude.hooks.weakTargetOf = o => #cell in o && [typeof o.#cell === "function" ? o.#cell() : targetIn(o.#cell)];
  }
}
class FinalizationRegistry {
  #cleanup;
  #groups = new WeakMap();
  #calls;
  #cellOfCalls;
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
    if (++newEntries >= 32) afterManyEntries();
    // Nothing tells of a look until somebody has asked.
    else if (newEntries === 1) $sys.hasLooked() && (nextLook = 1);
    if (token && !this.#groups.has(token)) this.#groups.set(token, new Set());
    const entry = { cell: cellFor(target), held, cleanup: this.#cleanup, group: this.#groups.get(token) };
    if ((this.#calls ??= lastingRegistries-- <= 0 && new Map())) {
      this.#calls.set(entry, { cleanup: entry.cleanup, held });
      [entry.cleanup, entry.held] = [undefined, (this.#cellOfCalls ??= cellFor(this.#calls))];
    }
    entry.group?.add(entry);
    if (entries.add(entry).size >= limit) schedule();
  }
  unregister(token) {
    if (!isWeakKey(token))
      throw new TypeError("unregister requires an object or a non-registered symbol as the unregistration token");
    const group = this.#groups.get(token);
    for (const entry of group ?? []) (entries.delete(entry), this.#calls && this.#calls.delete(entry));
    return this.#groups.delete(token) && group.size > 0;
  }
}
for (const C of [WeakRef, FinalizationRegistry])
  Object.defineProperty(C.prototype, Symbol.toStringTag, { value: C.name, configurable: true });
$provide("WeakRef", WeakRef);
$provide("FinalizationRegistry", FinalizationRegistry);
module.exports = { WeakRef };
