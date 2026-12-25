// WeakRef and FinalizationRegistry. A target is the only key of a weak table, which the collector of cycles empties.

const { setTimeout } = globalThis;
const isWeakKey = x => $isObject(x) || (typeof x === "symbol" && Symbol.keyFor(x) === undefined);
function cellFor(target, complaint) {
  if (!isWeakKey(target)) throw new TypeError(complaint);
  return $prelude.isHost(target) ? $prelude.engine("weaken", target) : new WeakSet().add(target);
}
const targetIn = cell => ($prelude.isHost(cell) ? cell() : $prelude.firstKey(cell));

/** A target stays at least until the end of the turn in which it was seen. */
const seen = new Set();
/** What has been registered. Nothing tells when a target goes, so they are looked at whenever their number has doubled. */
const entries = new Set();
let [limit, isScheduled] = [16, false];
/** True only once. */
const hasGone = entry => !!entry.cell && (!targetIn(entry.cell) || isOrphan(entry)) && ((entry.cell = undefined), true);
/** The entries of so many registries keep their callbacks and values. Later registries do that themselves, and may die. */
let lastingRegistries = 256;
/** Such an entry holds a cell for the calls of its registry. */
const isOrphan = entry => !entry.cleanup && !targetIn(entry.held);
function tidy() {
  (seen.clear(), (isScheduled = false));
  if (entries.size < limit) return;
  let gone = 0;
  for (const entry of entries) if (hasGone(entry)) (gone++, $prelude.soon(finalize, entry));
  // The collector took their entries for live, and would let twice as many pile up each time.
  if (gone > 10000) $prelude.soon($prelude.collect);
  limit = 2 * entries.size + 16;
}
function finalize(entry) {
  if (!entries.delete(entry)) return;
  limit -= 2;
  entry.group?.delete(entry);
  const calls = entry.cleanup ? undefined : targetIn(entry.held);
  const { cleanup, held } = calls?.get(entry) ?? entry;
  calls?.delete(entry);
  cleanup?.(held);
}
function schedule() {
  if (isScheduled) return;
  const context = $sys.context();
  ($sys.setContext(undefined), setTimeout(tidy, 1).unref(), $sys.setContext(context));
  isScheduled = true;
}
function keep(target) {
  if (target) (seen.add(target), schedule());
  return target;
}
/** For a program that neither rests nor registers more. A timer would keep a top level waiting. */
let nextLook = 0;
const { eachTurn, afterDemandedCollection } = $prelude.hooks;
$prelude.hooks.eachTurn = now => {
  eachTurn?.(now);
  if (now < nextLook) return;
  if (nextLook && entries.size) $prelude.soon(look);
  nextLook = now + 1000 + entries.size / 20;
};
function look() {
  for (const entry of entries) if (hasGone(entry)) (limit++, $prelude.post(finalize, entry));
}
$prelude.hooks.afterDemandedCollection = () => (afterDemandedCollection?.(), look());
// After a task, "beforeExit" would come again, and its listener may be what collects.
$prelude.hooks.beforeCollection = () => (seen.clear(), (limit = 0), entries.size && schedule());

class WeakRef {
  #cell;
  constructor(target) {
    this.#cell = cellFor(target, "First argument to WeakRef should be an object or a non-registered symbol");
    keep(target);
  }
  deref() {
    return keep(targetIn(this.#cell));
  }
  static {
    $prelude.hooks.weakTargetOf = o => #cell in o && [targetIn(o.#cell)];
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
    const cell = cellFor(target, "register requires an object or a non-registered symbol as the target");
    if (target === held)
      throw new TypeError(
        "register expects the target object and the holdings parameter are not the same. Otherwise, the target can never be collected",
      );
    if (token !== undefined && !isWeakKey(token))
      throw new TypeError("register requires an object or a non-registered symbol as the unregistration token");
    if (token && !this.#groups.has(token)) this.#groups.set(token, new Set());
    const entry = { cell, held, cleanup: this.#cleanup, group: this.#groups.get(token) };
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
