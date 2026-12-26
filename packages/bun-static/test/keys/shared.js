// Nothing changes once such objects come to share a shape.

function resultsOf(f) {
  return [...new Set(Array.from({ length: 5000 }, f))].join(" | ");
}

// An index that is too large for an integer key is still read first.
const index = String(2 ** 31 + process.argv.length);
function order() {
  const read = [];
  const o = {};
  for (const key of ["name", index]) Object.defineProperty(o, key, { enumerable: true, get: () => read.push(key) });
  return JSON.stringify({ ...o });
}
console.log(resultsOf(order));

// A symbol is read last.
const symbol = Symbol();
function last() {
  const o = { [symbol]: "before" };
  Object.defineProperty(o, "name " + index, { enumerable: true, get: () => (o[symbol] = "after") });
  return { ...o }[symbol];
}
console.log(resultsOf(last));

// What a deleted key leaves is no internal slot.
const prototype = Object.create(WeakMap.prototype);
function gap() {
  const o = Object.assign(Object.create(prototype), { first: 1, second: 2 });
  delete o.first;
  return Bun.inspect(o).includes("second");
}
console.log(resultsOf(gap));
