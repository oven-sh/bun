// A server that joins a chunk of the engine over and over. It prints the megabytes that its heap has come to.
const { readFileSync } = require("node:fs");
const { serialize } = require("node:v8");
function work() {
  const chunk = serialize("a".repeat(50000));
  let [sum, megabytes] = [0, 0];
  for (let n = 0; n < 1000; n++) sum += Buffer.concat([chunk, chunk], 8)[7];
  const mappings = readFileSync("/proc/self/smaps", "latin1").matchAll(/^(\w+)-.*?^Anonymous: *(\d+)/gms);
  for (const [, start, kilobytes] of mappings) if (/^[4-9a-f].{7}$/.test(start)) megabytes += kilobytes / 1024;
  console.log(megabytes);
  return sum;
}
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  idleTimeout: 0,
  fetch: ({ method }) => new Response(method === "POST" ? "" + work() : ""),
});
async function main() {
  for (const method of ["GET", "POST"]) await fetch(server.url, { method });
  server.stop(true);
}
main();
