// Calls that Bun has long made when the program goes on.

import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { copyFile, readFile, rename, rm, symlink, truncate, writeFile } from "node:fs/promises";

function times(count, call) {
  const calls = [];
  for (let n = 0; n < count; n++) calls.push(call(n));
  return Promise.all(calls);
}
function spin(time) {
  for (const start = performance.now(); performance.now() < start + time;);
}
/** The loop does not wait for the calls behind these. */
const crowd = () => times(200, n => writeFile("file" + n, "a"));
const codeOf = call =>
  call.then(
    () => "done",
    error => error.code,
  );
const startOf = path => (existsSync(path) ? readFileSync(path, "latin1").slice(0, 3) : "missing");
const countDone = codes => codes.filter(code => code === "done").length;
function readMany() {
  (mkdirSync("all"), writeFileSync("all/large", Buffer.alloc(1.5e6, "a")));
  return times(500, () => codeOf(readFile("all/large"))).then(countDone);
}
/** In ticks, of the loop's thread or of all. */
function timeOf(task) {
  const fields = readFileSync("/proc/" + task + "/stat", "latin1")
    .split(") ")[1]
    .split(" ");
  return +fields[11] + +fields[12];
}

async function main(name) {
  if (name === "failed") {
    (writeFileSync("lock", ""), crowd());
    const calls = [rm("a", { recursive: true }), truncate("b"), copyFile("d", "c"), symlink("a", "lock")].map(codeOf);
    calls.push(codeOf(Bun.write("deep/e", "old".repeat(1e5))));
    (spin(1000), unlinkSync("lock"), mkdirSync("deep", { recursive: true }));
    const paths = ["a", "b", "c", "d", "deep/e"];
    for (const path of paths) writeFileSync(path, path);
    return (await Promise.all(calls)).join() + " " + paths.map(startOf).join();
  }
  if (name === "rm") {
    writeFileSync("a", "a");
    const [removed, before] = [rm("a"), (spin(50), startOf("a"))];
    return (await removed, before + " " + startOf("a"));
  }
  if (name === "large") {
    (writeFileSync("large", Buffer.alloc(2e7, "a")), crowd());
    const [bytes, text, blob] = [readFile("large"), readFile("large", "utf8"), Bun.file("large").text()];
    (spin(1000), writeFileSync("large", "a"));
    return "" + ((await bytes).length + (await text).length + (await blob).length);
  }
  if (name === "behind") {
    const [reads, written] = [readMany(), writeFile("a", "old")];
    (spin(1000), writeFileSync("a", "new"), await written);
    return (await reads) + " " + startOf("a");
  }
  if (name === "one-thread") {
    // Of 16 threads, one gets free. It reads too slowly to be held back, as they all do on a busy machine.
    const others = [crowd(), times(16, n => writeFile(n ? "pipe" : "gate", "a"))];
    let count = 0;
    writeFileSync("large", Buffer.alloc(1.5e6, "abcdefg\u3042"));
    const reads = times(40, () => codeOf(readFile("large", "utf8")).then(() => void count++));
    const before = writeFile("a", "a").then(() => count);
    (spin(100), openSync("gate", "r+"));
    while (startOf("a") !== "a");
    const isEarly = (await before) < 20;
    (openSync("pipe", "r+"), await Promise.all(others), await reads);
    return isEarly + " " + count;
  }
  if (name === "unlinked" || name === "removed" || name === "renamed") {
    const reads = readMany();
    spin(500);
    if (name === "unlinked") unlinkSync("all/large");
    else if (name === "removed") rmSync(process.cwd() + "/./all/", { recursive: true });
    else await rename("all", "other");
    return "" + (await reads);
  }
  if (name === "rooms") {
    writeFileSync("large", Buffer.alloc(2e6, "a"));
    // These are ticks of 10 ms, and the first rounds also make the heap grow.
    for (let attempt = 0; attempt < 5; attempt++) {
      const [own, all] = [timeOf("thread-self"), timeOf("self")];
      while (timeOf("self") < all + 100)
        await times(100, n => (n & 1 ? codeOf(readFile("large")) : codeOf(readFile("large", "utf8"))));
      if (timeOf("thread-self") - own < (timeOf("self") - all) / 4) return "true";
    }
    return "false";
  }
  // Only three descriptors are left.
  const held = [];
  (writeFileSync("large", Buffer.alloc(2e6, "a")), await crowd());
  try {
    for (;;) held.push(openSync("large", "r"));
  } catch {}
  for (const fd of held.slice(-3)) closeSync(fd);
  return "" + countDone(await times(300, () => codeOf(readFile("large"))));
}
main(process.argv[2]).then(line => console.log(line));
