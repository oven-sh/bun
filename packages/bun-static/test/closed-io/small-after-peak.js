// A server with a few megabytes of data, whose heap has been large. It answers with the rounds, out of 100, that had a full collection.
const { fullGC, heapStats } = require("bun:jsc");
const held = [Array.from({ length: process.argv.length && 20000 }, (_, id) => ({ id, name: "n" + id, tags: [id] }))];
const [recent, markers] = [[], []];
let markerCount = 0;
function hasFullCollection() {
  // The one before has become old, so no other collection lets go of it.
  markers[0] = new FormData();
  for (let n = 0; n < 200; n++) recent[n % 4] = new Headers();
  fullGC();
  return markerCount >= (markerCount = heapStats().objectTypeCounts.FormData);
}
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  idleTimeout: 0,
  async fetch() {
    await new Promise(resolve => setTimeout(resolve, 20));
    held.push(Array.from({ length: 300 }, () => new Uint8Array(1 << 20)));
    (held.pop(), Bun.gc(true));
    let count = 0;
    for (let round = 0; round < 100; round++) if (hasFullCollection()) count++;
    return new Response(count + " " + held[0][count].name);
  },
});
console.log(server.url.href);
