// Releases what is outside the heap once its owner has been collected. Unlike $prelude.whenUnused, this keeps up with a
// program that makes owners in a loop and never waits, and it mostly gets by with the collections that happen anyway.

/** Only after so many collections does an entry count as old. */
const YOUTH = 3;
const LEAST_LIMIT = 4 << 20;
/** As in facts.js. */
const HEAP_SIZE = 3;

class Entry {
  age = 0;
  constructor(owner, resource, bytes) {
    this.owners = new WeakSet().add(owner);
    this.resource = resource;
    this.bytes = bytes;
  }
  /** For a resource that has been released in another way. */
  cancel() {
    if (old.delete(this)) oldBytes -= this.bytes;
    else young.delete(this);
  }
  look() {
    if ($prelude.firstKey(this.owners)) return true;
    return (this.cancel(), this.resource.release(), false);
  }
}
const [young, old] = [new Set(), new Set()];
let [oldBytes, limit, collections, credit] = [0, LEAST_LIMIT, 0, 0];

function lookAtAll() {
  for (const entry of young) entry.look();
  for (const entry of old) entry.look();
  limit = oldBytes + Math.max(oldBytes, LEAST_LIMIT, $sys.processFact(HEAP_SIZE) / 4);
}
const { afterCollection } = $prelude.hooks;
$prelude.hooks.afterCollection = () => (afterCollection?.(), lookAtAll());
function lookAtSome() {
  for (const entry of young)
    if (entry.look() && ++entry.age === YOUTH) (young.delete(entry), old.add(entry), (oldBytes += entry.bytes));
  // An old owner takes too little of the heap to bring on the full collection that would find it.
  if (oldBytes > limit) return ($prelude.collectFully(), lookAtAll());
  if (credit < old.size) return;
  credit = 0;
  for (const entry of old) entry.look();
}

// A lock is in the way of others, so it cannot wait until the program needs memory. A timer would keep a top level waiting.
const [LEAST_PAUSE, LONGEST_PAUSE, BYTES_PER_MILLISECOND] = [1000, 64000, 5000];
let [pause, lastLook, nextLook, mayLock] = [LEAST_PAUSE, 0, 0, false];
function isAnyLocked() {
  for (const entries of [young, old]) for (const entry of entries) if (entry.resource.hasLock) return true;
  return false;
}
let paidAt = 0;
/** Even that takes long in a large heap. */
function lookAtYoung(now) {
  if (now < paidAt) return;
  const start = $prelude.clock(1);
  ($prelude.collectYoung(), lookAtAll());
  paidAt = start + 1000 * ($prelude.clock(1) - start - 5);
}
function lookAtLocks(now) {
  // The larger the heap, the more time has to pay for a full collection.
  if (now < lastLook + Math.max(pause, $sys.processFact(HEAP_SIZE) / BYTES_PER_MILLISECOND)) return lookAtYoung(now);
  lastLook = now;
  ($prelude.collectFully(), lookAtAll());
  pause = isAnyLocked() ? Math.min(2 * pause, LONGEST_PAUSE) : LEAST_PAUSE;
}
const { eachTurn } = $prelude.hooks;
$prelude.hooks.eachTurn = now => {
  eachTurn?.(now);
  if (mayLock) lookIfDue(now);
};
/** The loop of the engine knows nothing of "nextTurn". */
const onTickOfEngine = () => lookIfDue($prelude.clock(1));
function lookIfDue(now) {
  // A program that falls idle takes one more turn for this.
  $prelude.hooks.nextTurn = now < nextLook ? nextLook : 0;
  if (now < nextLook) return;
  nextLook = now + Math.max(pause, (young.size + old.size) / 20);
  if (isAnyLocked()) $prelude.soon(lookAtLocks, now);
  else pause = LEAST_PAUSE;
}

/**
 * Calls "resource.release()" some time after the owner has gone, perhaps in a later call of this function.
 * The resource must not refer to the owner, and its release must not run anything of the program's.
 * While "resource.hasLock" is true, time alone brings on collections.
 */
function releaseWith(owner, resource, bytes) {
  const count = $sys.countNative(bytes);
  if ((credit++, count !== collections)) ((collections = count), lookAtSome());
  if (!mayLock && (mayLock = "hasLock" in resource)) {
    nextLook = (lastLook = $prelude.clock(1)) + LEAST_PAUSE;
    $prelude.eachTickOfEngine(onTickOfEngine);
  }
  const entry = new Entry(owner, resource, bytes);
  return (young.add(entry), entry);
}

module.exports = { releaseWith, lookAtAll };
