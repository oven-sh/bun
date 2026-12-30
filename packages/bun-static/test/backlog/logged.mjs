// It logs each of many large reads, and does not wait for that. Prints how many lines are usually yet to be written.

import { statSync, writeFileSync } from "node:fs";
import { appendFile, readFile } from "node:fs/promises";

(writeFileSync("file", Buffer.alloc(5e6, "a")), writeFileSync("log", ""));
const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") });
await (await fetch("http://127.0.0.1:" + server.port)).text();

const missing = [];
async function work() {
  while (missing.length < 600) {
    if ((await readFile("file"))[0] !== 97) throw new Error("Wrong contents");
    missing.push(missing.length - statSync("log").size);
    appendFile("log", "\n");
  }
}
await Promise.all(Array.from({ length: 100 }, () => work()));
(console.log(missing.sort((a, b) => a - b)[missing.length >> 1]), server.stop(true));
