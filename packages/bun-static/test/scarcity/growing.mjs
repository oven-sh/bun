// A heap that takes long to mark grows to near the limit, while handles come and go.
const ring = [];
let chain;
async function growTo(share) {
  while (process.memoryUsage.rss() < share * process.env.BUN_STATIC_MEMORY_MB * 2 ** 20) {
    const base = chain;
    for (let k = 0; k < 1e4; k++) chain = { next: chain, base };
    for (let k = 0; k < 8; k++) ring[k] = new MessageEvent("message");
    await new Promise(resolve => setImmediate(resolve));
  }
  return process.cpuUsage().user;
}
const [first, all] = [await growTo(0.8), await growTo(0.98)];
console.log(ring.length === 8 && chain.next.base === chain.base, (all - first) / first);
