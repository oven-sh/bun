// Keeps records, some of which each letter needs, and waits until it has shrunk by 8 MB, or for so many seconds.
// Prints by how many megabytes its size changes at each step, and what it finds in the records.
import { readFileSync } from "node:fs";

const [mode, patience] = [process.argv[2], +process.argv[3]];
const size = () => +/RssAnon:\s*(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1] / 1024;
const wait = time => new Promise(resolve => setTimeout(resolve, time));
const recordOf = n => JSON.parse(JSON.stringify({ n, flags: [null, true, 0, [], n % 7], place: { x: 1, y: 2, z: 3 } }));
const groupsOf = length =>
  Array.from({ length }, (_, first) => ({ records: Array.from({ length: 100 }, (_, n) => recordOf(first + n)) }));
const [shown, history] = [groupsOf(mode === "keys" ? 400 : 1), groupsOf(1000)];
// Of these, each letter needs all, also those that are made after the last.
const labelOf = (_, n) => ({ place: { z: n, of: [] }, n, flags: [0, 0, 0, [], n] });
const addLabels = count => {
  while (count--) shown.push({ isLabel: true, records: Array.from({ length: 100 }, labelOf) });
};
addLabels(10);
const result = { sums: [] };
function read(groups) {
  let sum = 0;
  for (const { records } of groups)
    for (const { n, flags, place } of records) sum += n + flags[4] + flags[3].length + place.z;
  return sum;
}
function growthBy(work) {
  const before = size();
  work();
  return size() - before;
}
async function until(isDone, seconds) {
  for (; seconds > 0 && !isDone(); seconds--) await wait(1000);
}
// Whatever a rest gives back does not come again when the records are read.
async function leave() {
  Bun.gc(true);
  await wait(Math.min(patience, 5) * 1000);
  const before = process.memoryUsage().heapUsed;
  await until(() => process.memoryUsage().heapUsed < before - 8e6, patience);
  await wait(1000);
}
let onKey;
const ask = key => new Promise(resolve => ((onKey = resolve), console.log("press", key)));

if (mode === "keys") {
  process.stdin.setRawMode(true).on("data", ([key]) => onKey(growthBy(() => read(key === 13 ? history : shown))));
  for (let n = 0; n < 3; n++) Bun.gc(true);
  for (const key of ["enter", "enter", "a", "b", "c", "d", "enter"]) {
    await ask(key);
    await wait(key === "d" ? 1000 : 100);
  }
  addLabels(400);
  await leave();
  const before = size();
  result.byKey = await ask("e");
  await until(() => size() > before + 8, patience);
  await wait(1000);
  result.afterKey = size() - before;
  result.byReading = growthBy(() => result.sums.push(read(history), read(shown)));
} else {
  result.byReading = [];
  for (let n = 0; n < +mode; n++) {
    await leave();
    result.byReading.push(growthBy(() => result.sums.push(read(history))));
    for (let n = 0; n < 20; n++) result.sums.push(read(groupsOf(1)), await wait(1));
  }
}
console.log(JSON.stringify(result));
process.exit();
