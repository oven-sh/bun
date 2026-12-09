// BUN_JSC_useIteratorJoin=0 takes Iterator.prototype.join away. An array keeps its own method of that name.
// Env: BUN_JSC_useIteratorJoin=0
const iterator = [1, 2, 3].values();
try {
  console.log(typeof iterator.join, iterator.join("-"));
} catch (error) {
  console.log(error.constructor.name + ": " + error.message);
}
console.log("join" in iterator, Object.hasOwn(Iterator.prototype, "join"), iterator.join?.("-"));
console.log([1, 2, 3].join("-"), iterator.next().value);
