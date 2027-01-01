// One route streams its body, and another parses it. Each answers with its result, and the most megabytes that the process has had.
const { readFileSync } = require("node:fs");
class Results {
  fromJSON = 0.5;
}
async function sizeOf(request) {
  let size = 0;
  for await (const chunk of request.body) size += chunk.length;
  return size;
}
const answer = result =>
  new Response(result + " " + parseInt(readFileSync("/proc/self/status", "utf8").split("VmHWM:")[1]) / 1024);
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  idleTimeout: 0,
  async fetch(request) {
    if (request.url.endsWith("stream")) return answer(await sizeOf(request));
    const results = new Results();
    const { x } = await request.json();
    results.fromJSON = x * x;
    return answer(JSON.stringify(results));
  },
});
console.log(server.url.href);
