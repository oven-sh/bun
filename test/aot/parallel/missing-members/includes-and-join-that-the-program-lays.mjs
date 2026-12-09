// The two options take Iterator.prototype.includes and join away, and the program lays its own where the realm has none, as a polyfill does. The build sees the stores, so the names stay open.
// Env: BUN_JSC_useIteratorIncludes=0
// Env: BUN_JSC_useIteratorJoin=0
Iterator.prototype.includes ??= function (searched) {
  for (const element of this) if (element === searched) return "laid by the program: true";
  return "laid by the program: false";
};
Iterator.prototype.join ??= function (separator) {
  return "laid by the program: " + [...this].join(separator);
};
console.log([1, 2].values().includes(2), [1, 2].values().join("+"));
