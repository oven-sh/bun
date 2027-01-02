// A busy server whose heap has been large. It answers with the most objects that dead handles have kept in the engine.
const { fullGC, heapStats } = require("bun:jsc");
const { IncomingMessage } = require("node:http");
let list;
function fill(count) {
  list = [];
  for (let n = 0; n < count; n++) list.push({ name: "row number " + n, list, message: null });
}
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch() {
    await new Promise(resolve => setTimeout(resolve, 20));
    for (let n = 0; n < 8; n++) fill(1e6);
    (fill(5e5), Bun.gc(true));
    let most = 0;
    for (let n = 0; n < 2e5; n++) {
      list[0].message = new IncomingMessage();
      if (n % 5000 === 0) (fullGC(), (most = Math.max(most, heapStats().objectCount)));
    }
    return new Response(most + " " + list[0].message.complete);
  },
});
console.log(server.url.href);
