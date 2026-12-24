// Garbage outside the heap is collected, although little else is allocated.
const ballast = Array.from({ length: +process.argv[2] }, () => new Uint8Array(1e6));
const [recent, before] = [[], process.memoryUsage.rss()];
let most = 0;
for (const size of [2e4, 3e5, 2e7])
  for (let n = 0; n < 4e9 / size; n++) {
    recent[n % 3] = new Uint8Array(size).fill(1);
    if (n % 50 === 0) most = Math.max(most, process.memoryUsage.rss() - before);
  }
console.log(ballast.length + recent.length, most < 1e9);
