// A server holds so many megabytes for one request, and then waits for at most so many seconds until that is given back.
import { readFileSync } from "node:fs";

const size = () => parseInt(readFileSync("/proc/self/status", "utf8").split("RssAnon:")[1]) >> 10;
// The first one is in the image.
let kept = [];
function grow() {
  const rows = [];
  for (let n = 0; n < 2e4; n++) rows.push({ name: "row" + n, rows });
  kept.push(rows);
}
async function answer() {
  while (size() < +process.argv[2]) grow();
  for (let n = 0; n < 10; n++) await Bun.sleep(20);
  return ((kept = []), new Response("ok"));
}
await fetch("http://127.0.0.1:" + Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => answer() }).port);
for (let n = 0; n < +process.argv[3] && size() > 100; n++) await Bun.sleep(1000);
console.log(size() > 100 ? "kept" : "freed");
process.exit();
