// BUN_JSC_useIteratorIncludes=0 takes Iterator.prototype.includes away. An array keeps its own method of that name.
// Env: BUN_JSC_useIteratorIncludes=0
const iterator = [1, 2, 3].values();
try {
  console.log(typeof iterator.includes, iterator.includes(2));
} catch (error) {
  console.log(error.constructor.name + ": " + error.message);
}
console.log("includes" in iterator, Object.hasOwn(Iterator.prototype, "includes"), iterator.includes?.(2));
console.log([1, 2, 3].includes(2), "abc".includes("b"), iterator.next().value);
