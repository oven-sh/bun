// A server changes a file while its earlier reads wait for memory.

import * as fs from "node:fs";
import { appendFile, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";

const SIZE = 2e7;
const CHANGES = {
  append: () => appendFile("log", "a"),
  create: () => writeFile("new", "a"),
  descriptor: () => fs.write(log, "a", () => {}),
  replace: () => rename("one", "log"),
  pipe: () => writeFile("pipe", "a"),
  // The reads would see these.
  same: () => appendFile("all/first", "a"),
  hard: () => writeFile("hard", "a"),
  soft: () => unlink("all/first"),
  link: () => unlink("soft"),
  directory: () => rename("all", "other"),
  over: () => rename("one", "all/first"),
  truncate: () => fs.ftruncate(first, 1, () => {}),
  around: () => Bun.write("none/../all/first", Buffer.alloc(1e6)),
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
/** The CPU time of a long queue, while the loop is busy at first. */
async function timeOfQueue(atEnd) {
  const [before, calls] = [process.cpuUsage(), [readMany(24)]];
  for (let n = 0; n < 30_000; n++) calls.push(n % 1000 ? stat("one").then(() => {}) : readMany(1));
  (Bun.sleepSync(100), await Bun.sleep(30), calls.push(atEnd()), await Promise.all(calls));
  const { user, system } = process.cpuUsage(before);
  return user + system;
}
async function respond() {
  if (name === "long") {
    console.log((await timeOfQueue(CHANGES.append)) < 3 * (await timeOfQueue(() => {})));
    process.exit(0);
  }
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
