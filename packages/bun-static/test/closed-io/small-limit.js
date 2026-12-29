// Collections take much of the time of this server. It answers with the most megabytes that it has had.
const { readFileSync } = require("node:fs");
const megabytes = () => readFileSync("/proc/self/status", "latin1").match(/RssAnon:\s*(\d+)/)[1] / 1024;
let [latest, most] = [undefined, 0];
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch() {
    await new Promise(resolve => setTimeout(resolve, 20));
    for (let id = 0; id < 500000; id++) {
      latest = { next: null, values: new Array(2000).fill(id) };
      latest.next = latest;
      if (id % 1000 === 0) most = Math.max(most, megabytes());
    }
    return new Response(most + " " + latest.next.values[0]);
  },
});
console.log(server.url.href);
