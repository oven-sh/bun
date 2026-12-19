// Each value is given once, also to a loop or a pattern that does not know what it steps.
// Env: BUN_JSC_useJSThreads=1
const size = 30000;
const list = [];
const map = new Map();
for (let i = 0; i < size; i++) {
  list.push(1);
  map.set(i, 1);
}

class Holder {
  constructor(iterator) {
    this.iterator = iterator;
  }
  [Symbol.iterator]() {
    return this.iterator;
  }
}

function byLoop(iterable) {
  let total = 0;
  for (const value of iterable) total += value;
  return total;
}

function byPattern(iterable) {
  for (let total = 0; ;) {
    const [a = 0, b = 0, c = 0] = iterable;
    if (!a) return total;
    total += a + b + c;
  }
}

function race(take, iterable) {
  let isReady = false;
  let mayStart = false;
  const thread = new Thread(() => {
    isReady = true;
    while (!mayStart);
    return take(iterable);
  });
  while (!isReady);
  mayStart = true;
  console.log(take(iterable) + thread.join());
}

for (const take of [byLoop, byPattern]) {
  race(take, list.values());
  race(take, map.values());
  race(take, new Holder(list.values()));
  race(take, new Holder(map.values()));
}
