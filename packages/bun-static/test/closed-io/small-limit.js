// A server that makes nothing but garbage. It prints the megabytes that its heap has come to, and those of the rest.
const { readFileSync } = require("node:fs");
function megabytes() {
  const sums = { heap: 0, rest: 0 };
  const mappings = readFileSync("/proc/self/smaps", "latin1").matchAll(/^(\w+)-.*?^Anonymous: *(\d+)/gms);
  for (const [, start, kilobytes] of mappings)
    if (/^[4-9a-f].{7}$/.test(start)) sums.heap += kilobytes / 1024;
    else sums.rest += kilobytes / 1024;
  return sums;
}
let latest;
function work() {
  for (let id = 0; id < 30000; id++) {
    latest = { next: null, values: new Array(2000).fill(id) };
    latest.next = latest;
  }
  console.log(JSON.stringify(megabytes()));
  return latest.next.values[0];
}
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  idleTimeout: 0,
  fetch: ({ method }) => new Response(method === "POST" ? "" + work() : ""),
});
async function main() {
  // It only counts as a server from the turn after its first request.
  for (const method of ["GET", "POST"]) await fetch(server.url, { method });
  server.stop(true);
}
main();
