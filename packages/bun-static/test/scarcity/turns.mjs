// A server whose long turn begins with its input in memory, and whose result outlives that turn.
import { readFileSync } from "node:fs";

let input, result;
function block(megabytes) {
  const made = { bytes: new Uint8Array(megabytes << 20).fill(1), self: null };
  return (made.self = made);
}
const steps = {
  start: () => ((input = []), (result = [])),
  read: () => input.push(block(10)),
  parse() {
    const end = Date.now() + 100;
    for (let n = 0; n < 35; n++) result.push(block(10));
    while (Date.now() < end);
    input = [];
  },
  answer: () => (result = []),
};
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch(request) {
    steps[new URL(request.url).pathname.slice(1)]();
    const size = /RssAnon:\s*(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1] >> 10;
    return Response.json({ size, held: [input[0]?.self.bytes[9], result[0]?.self.bytes[9]] });
  },
});
console.log(server.port);
