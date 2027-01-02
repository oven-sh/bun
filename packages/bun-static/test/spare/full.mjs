// Fills most of 200 MB, and then goes on in a way that needs no more. Prints the most megabytes that it has taken, and a sum.
import { readFileSync } from "node:fs";

let most = 0;
function measure() {
  most = Math.max(most, parseInt(readFileSync("/proc/self/status", "latin1").split("RssAnon:")[1]) / 1024);
}
// A thousand steps for each request.
async function repeat(times, step) {
  let n = 0;
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch() {
      for (const end = Math.min(n + 1000, times); n < end; n++) step(n);
      return (measure(), new Response("done"));
    },
  });
  while (n < times) await (await fetch(`http://127.0.0.1:${server.port}/`)).text();
  server.stop(true);
}
const text = (n, length) => `${1e9 + n}`.repeat(length / 10);
const tree = depth => (depth ? [tree(depth - 1), tree(depth - 1)] : null);
const count = node => (node ? 1 + count(node[0]) + count(node[1]) : 0);
const rows = [];
// The first ones are in the executable.
const cache = { young: new Map(), old: new Map() };

async function main(kind, size) {
  if (kind !== "generations") await repeat(6e5, n => rows.push(text(n, 230)));
  // Each page loses a few of its cells.
  if (kind === "holes") {
    await repeat(1.2e5, n => (rows[5 * n] = ""));
    await repeat(2.1e5, n => rows.push(text(n, 230)));
  }
  // What takes their place has another size.
  if (kind === "sizes") await repeat(3e5, n => (rows[2 * n] = text(n, 200)));
  if (kind === "generations")
    await repeat(4 * size - 1, n => {
      cache.young.set(n, tree(3));
      if (cache.young.size === size) [cache.old, cache.young] = [cache.young, new Map()];
    });
  console.log(most);
  let sum = rows.reduce((sum, row) => sum + row.length + (row.charCodeAt(9) | 0), 0);
  for (const root of cache.old.values()) sum += count(root);
  console.log(sum);
}
main(process.argv[2], +process.argv[3]);
