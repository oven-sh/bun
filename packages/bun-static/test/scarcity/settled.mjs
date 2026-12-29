// Handles come and go right after a joint collection of a heap that takes long to mark.
const ring = [];
function replaceHandles() {
  for (let k = 0; k < 500; k++) ring[k % 8] = new MessageEvent("message");
}
const time = () => process.cpuUsage().user + process.cpuUsage().system;
replaceHandles();
let chain;
for (let n = 0; n < 4000; n++) {
  const base = chain;
  for (let k = 0; k < 1e4; k++) chain = { next: chain, base };
}
const start = time();
// The first request after so much growth brings it on.
ring[0] = new MessageEvent("message");
const collected = time();
replaceHandles();
console.log(ring.length === 8 && chain.next.base === chain.base, (time() - collected) / (collected - start));
