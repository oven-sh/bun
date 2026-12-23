// Prints how much longer scopes take to fill if they are nested deeply, or if the outer one is changed afterwards.
const [name, other] = [113, 122].map(code => String.fromCharCode(code, 118 + process.argv.length, code));
function scopeIn(outer, key) {
  const scope = Object.create(outer);
  scope[key] = 1;
  return (globalThis.last = scope);
}
function timeOf(depth, change) {
  let best = Infinity;
  for (let round = 0; round < 5; round++) {
    const start = performance.now();
    for (let n = 0; n < 100_000; n += depth) {
      let scope = {};
      for (let level = 1; level < depth; level++) scope = scopeIn(scope, name);
      scopeIn(scope, other);
      change?.(scope);
    }
    best = Math.min(best, performance.now() - start);
  }
  return best;
}
const usual = timeOf(2);
const times = [timeOf(2000), timeOf(2, Object.freeze), timeOf(2, scope => Object.setPrototypeOf(scope, null))];
console.log(Math.max(...times) / usual);
