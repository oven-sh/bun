// A server changes a file while its earlier reads wait for memory.

import * as fs from "node:fs";
import { appendFile, readFile, rename, unlink, writeFile } from "node:fs/promises";

const SIZE = 2e7;
const CHANGES = {
  append: () => appendFile("log", "a"),
  create: () => writeFile("new", "a"),
  descriptor: () => fs.write(log, "a", () => {}),
  replace: () => rename("one", "log"),
  // The reads would see these.
  same: () => appendFile("all/first", "a"),
  hard: () => writeFile("hard", "a"),
  soft: () => unlink("all/first"),
  link: () => unlink("soft"),
  directory: () => rename("all", "other"),
  over: () => rename("one", "all/first"),
  truncate: () => fs.ftruncate(first, 1, () => {}),
};
const [name, ending] = process.argv.slice(2);
fs.writeFileSync("file", Buffer.alloc(SIZE, "a"));
(fs.mkdirSync("all"), fs.writeFileSync("all/first", "first"), fs.writeFileSync("one", "a"));
(fs.symlinkSync("all", "soft"), fs.linkSync("all/first", "hard"));
const [log, first] = [fs.openSync("log", "a"), fs.openSync("all/first", "r+")];
// A small one would be read at once.
fs.ftruncateSync(first, SIZE);

const bytesRead = () => parseInt(fs.readFileSync("/proc/self/io", "latin1").slice("rchar:".length));
const sizeOf = path => fs.statSync(path, { throwIfNoEntry: false })?.size ?? 0;
const readMany = count => Promise.all(Array.from({ length: count }, () => readFile("file").then(() => {})));
async function respond() {
  const before = bytesRead();
  const reads = [readMany(4), readFile("soft/first").catch(() => ""), readMany(ending === "wait" ? 24 : 4)];
  CHANGES[name]();
  if (ending === "exit") process.exit(0);
  if (ending === "throw") return new Promise(() => process.nextTick(() => JSON.parse("")));
  if (ending === "wait") console.log((await Promise.all(reads))[1].length === SIZE);
  else {
    for (const start = performance.now(); !sizeOf("log") && !sizeOf("new") && performance.now() < start + 4000;);
    console.log(bytesRead() - before < 4 * SIZE);
  }
  process.exit(0);
}
readMany(16).then(() => fetch(Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: respond }).url));
