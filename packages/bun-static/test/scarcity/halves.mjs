// Each request takes most of the memory in one cell, and drops it.
import { peak } from "./peak.mjs";

let cell;
const make = () => (cell = "a".repeat(1.5e8 * process.argv.length)).indexOf("b");
const routes = {
  "/peak": peak,
  "/size": () => process.memoryUsage.rss() >> 20,
  // Only a part is touched, so that it ends soon on any machine.
  "/quick": () => (cell = new Uint8Array(3e8).fill(1, 0, 1.5e8)).indexOf(1),
  "/slow"() {
    make();
    for (const end = Date.now() + 150; Date.now() < end;);
  },
  "/both": async () => (make(), await (cell = null), make()),
};
async function fetch(request) {
  const answer = await routes[new URL(request.url).pathname]();
  return ((cell = null), Response.json(answer ?? 0));
}
console.log(Bun.serve({ port: 0, hostname: "127.0.0.1", fetch }).port);
