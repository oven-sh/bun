// Prints how many times as long it takes to hide and show a key of a large object as of a small one.

function bestTime(count) {
  const o = {};
  for (let n = 0; n < count; n++) o[String.fromCharCode(64 + n)] = n;
  let best = Infinity;
  for (let round = 0; round < 30; round++) {
    const start = performance.now();
    for (let n = 0; n < 20_000; n++) Object.defineProperty(o, "A", { enumerable: !(n & 1) });
    best = Math.min(best, performance.now() - start);
  }
  return best;
}
console.log(bestTime(180) / bestTime(10));
