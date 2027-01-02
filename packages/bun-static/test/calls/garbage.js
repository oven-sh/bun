// None of these makes an object for each step, so the collector has nothing to do.

const ROUNDS = 1e6;
const list = [1, 2, 3, 4, 5, 6].map(x => x * process.argv.length);
const long = new Array(2000).fill(process.argv.length);
const stack = [];
const sum = (a, b, c, d, e) => a + e;
function* delegate(source) {
  yield* source;
}
const cases = {
  forEach: n => list.forEach(x => x + n),
  find: n => list.find(x => x > n),
  reduce: n => list.reduce((total, x) => total + x * n, 0),
  // This one cannot be inlined.
  some: n => list.some((...args) => args[0] > n),
  spread: () => sum(...list),
  max: () => Math.max(...list) + Math.min.apply(null, list),
  push() {
    for (let left = stack.push(...list); left--;) stack.pop();
  },
  delegate(n) {
    if (n % long.length === 0) for (const item of delegate(long));
  },
};
for (const name of process.argv[2] ? [process.argv[2]] : Object.keys(cases))
  for (let n = 0; n < ROUNDS; n++) cases[name](n);
