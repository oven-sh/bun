// What waits in a line: timeouts, jobs for threads and the writes to a full pipe.

import fs from "node:fs";
import { checkpoint, show, showLater } from "./common.js";

let seed = 1;
const random = n => (seed = (seed * 48271) % (2 ** 31 - 1)) % n;
// Most of them share a line.
const DELAYS = [1, 2, 32, 33, 63, 31e7 + 1];
const [entries, waiting] = [[], new Set()];
const { promise, resolve } = Promise.withResolvers();
let [starts, faults, changes] = [0, 0, 3000];
const begin = entry => ((entry.start = ++starts), waiting.add(entry));
function add() {
  const entry = { delay: DELAYS[random(DELAYS.length)] };
  const args = [entry, 2].slice(0, random(3));
  function run(...given) {
    faults += this !== entry.timer || given.length !== args.length || given[0] !== args[0] || !waiting.delete(entry);
    for (const other of waiting) faults += other.start < entry.start && other.delay <= entry.delay;
    for (let n = 0; n < 3; n++) change();
    if (waiting.values().every(({ delay }) => delay > 1e3)) resolve();
  }
  entry.timer = setTimeout(run, entry.delay, ...args);
  // That gives it another shape.
  if (!random(8)) entry.timer.entry = entry;
  (entries.push(entry), begin(entry));
}
function change() {
  if (changes-- <= 0) return;
  const [entry, kind] = [entries.at(-1 - random(random(2) ? 3 : 300)), random(5)];
  if (!entry?.timer || kind < 2) return add();
  if (kind === 2) return (clearTimeout(entry.timer), waiting.delete(entry), (entry.timer = undefined));
  (entry.timer.refresh(), begin(entry));
}
for (let n = 0; n < 1000; n++) change();
checkpoint();
await promise;
for (const { timer } of waiting) clearTimeout(timer);
show(() => faults);

// What inherits from a timer is none.
for (const use of [heir => heir.refresh(), heir => heir.unref(), heir => heir.close(), clearTimeout])
  await showLater(async () => {
    let count = 0;
    setTimeout(() => count++, 3);
    use(Object.create(setTimeout(() => count++, 3)));
    return (await new Promise(resolve => setTimeout(resolve, 3)), count);
  });

// None of them ends before the last has a thread.
Bun.spawnSync(["mkfifo", "fifo"]);
for (let round = 0; round < 50; round++) {
  const flags = [...Array(1 + (round % Math.min(Math.max(navigator.hardwareConcurrency - 1, 1), 8))).fill("r"), "w"];
  for (const handle of await Promise.all(flags.map(flag => fs.promises.open("fifo", flag)))) await handle.close();
}

await showLater(async () => {
  const child = Bun.spawn(["cat"], { stdin: "pipe" });
  const pieces = Array.from({ length: 3000 }, (_, n) => `${n}é`.repeat(n ? (n % 500 ? n % 9 : 2000) : 1e6));
  for (const piece of pieces) child.stdin.write(piece.length % 2 ? piece : Buffer.from(piece));
  const [text] = await Promise.all([child.stdout.text(), child.stdin.end()]);
  return text === pieces.join("");
});
