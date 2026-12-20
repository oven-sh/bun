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
$prelude.hooks.afterCollection = lookAtAll;
function lookAtSome() {
  for (const entry of young)
    if (entry.look() && ++entry.age === YOUTH) (young.delete(entry), old.add(entry), (oldBytes += entry.bytes));
  // An old owner takes too little of the heap to bring on the full collection that would find it.
  if (oldBytes > limit) return ($prelude.collectFully(), lookAtAll());
  if (credit < old.size) return;
  credit = 0;
  for (const entry of old) entry.look();
}

/**
 * Calls "resource.release()" some time after the owner has gone, perhaps in a later call of this function.
 * The resource must not refer to the owner, and its release must not run anything of the program's.
 */
function releaseWith(owner, resource, bytes) {
  const count = $sys.countNative(bytes);
  if ((credit++, count !== collections)) ((collections = count), lookAtSome());
  const entry = new Entry(owner, resource, bytes);
  return (young.add(entry), entry);
}

module.exports = { releaseWith };
