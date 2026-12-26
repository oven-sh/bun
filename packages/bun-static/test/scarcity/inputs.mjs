// Like turns.mjs, but each request lists the steps of its turn.
import { readFileSync } from "node:fs";

const held = { input: [], result: [] };
function block(megabytes) {
  const made = { bytes: new Uint8Array(megabytes << 20).fill(1), self: null };
  return (made.self = made);
}
const steps = {
  make(name, count, megabytes) {
    for (let n = 0; n < +count; n++) held[name].push(block(+megabytes));
  },
  drop: name => held[name].forEach(made => (made.bytes = null)),
  collect: () => Bun.gc(true),
  linger() {
    for (const end = Date.now() + 250; Date.now() < end;);
  },
};
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch(request) {
    for (const step of new URL(request.url).pathname.slice(1).split("/")) {
      const [name, ...rest] = step.split(",");
      steps[name](...rest);
    }
    const size = /RssAnon:\s*(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1] >> 10;
    return Response.json({ size, held: Object.values(held).map(list => list[0]?.self.bytes?.[9]) });
  },
});
console.log(server.port);
