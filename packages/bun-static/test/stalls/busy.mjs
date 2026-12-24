// How much of its files a busy server leaves to threads.

import { readFileSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";

const isSmall = process.argv[2] === "small";
const bytesOf = task => parseInt(readFileSync("/proc/" + task + "/io", "latin1").slice("rchar:".length));
function timeOf(task) {
  const fields = readFileSync("/proc/" + task + "/stat", "latin1")
    .split(") ")[1]
    .split(" ");
  return +fields[11] + +fields[12];
}
writeFileSync("file", Buffer.alloc(isSmall ? 8e3 : 8e6));
// Or the first read would have to note its time.
readFileSync("file");
const read = async () => void (await readFile("file"));
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: async () => (await Promise.all(Array.from({ length: 16 }, read)), new Response()),
});
for (let left = isSmall ? 300 : 40; left--;) await (await fetch(server.url)).text();
server.stop(true);
const shareOf = isSmall ? bytesOf : timeOf;
console.log("" + (shareOf("thread-self") < shareOf("self") * 0.3));
