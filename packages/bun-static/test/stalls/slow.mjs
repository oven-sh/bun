// The program takes long with each of many files. Bun has read them all when something happens to them.

import { execFileSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  ftruncateSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { readFile, stat } from "node:fs/promises";

function spin(time) {
  for (const start = performance.now(); performance.now() < start + time;);
}

const [name, count, size] = [process.argv[2], +process.argv[3], +process.argv[4]];
(mkdirSync("all"), writeFileSync("all/file", Buffer.alloc(size, "a")));
(symlinkSync("all", "soft"), linkSync("all/file", "hard"));
const fd = openSync("all/file", "r+");

function change() {
  if (name === "child") execFileSync("mv", ["all", "other"]);
  else if (name === "soft") writeFileSync("soft/file", "new");
  else if (name === "hard") writeFileSync("hard", "new");
  else if (name === "descriptor") ftruncateSync(fd, 1);
  else if (name === "running") for (writeFileSync("go", ""); existsSync("all/file");) spin(1);
}

/** So many results take a second, and then comes the change. */
const before = +(process.argv[5] ?? 1000);
let [taken, whole] = [0, 0];
function take(text) {
  if (text.length === size) whole++;
  if (++taken < before) spin(1000 / before);
  else if (taken === before) change();
}
export async function readAll() {
  const reads = [];
  for (let n = 0; n < count; n++) reads.push(readFile("all/file", "utf8").then(take, () => {}));
  for (let n = +(process.argv[6] ?? 0); n; n--) stat(".");
  await Promise.all(reads);
  (closeSync(fd), console.log(whole));
  if (name === "memory")
    console.log(parseInt(readFileSync("/proc/self/status", "latin1").split("VmHWM:")[1]) < 400_000);
}
