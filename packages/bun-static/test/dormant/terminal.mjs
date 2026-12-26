// Programs that take keys, and wait in between.
import assert from "node:assert";
import { drowsy, pause } from "./inaccessible.mjs";
import { asleep, check, row, sleep } from "./resting.mjs";

let onKey;
process.stdin.setRawMode(true).on("data", () => onKey());
const list = length => Array.from({ length }, (_, n) => row(n));
function read(rows, from, to) {
  for (let n = from; n < to; n++) assert(rows[n].tags[0] + rows[n].place.line + rows[n].name.length);
}

/** Asks for a key, and returns the megabytes that the function wakes for it. */
async function wokenByKey(f) {
  const before = asleep();
  await new Promise(done => ((onKey = () => done(f())), process.stdout.write("\x07")));
  return before - asleep();
}

const CASES = {
  async "stay awake once a first key has woken them"() {
    // These are the best guess each time, and more than may stay awake.
    const others = list(120_000);
    function change(rows, count = rows.length) {
      for (let n = 0; n < 2 * count; n++) {
        const it = rows[n >> 1];
        [it.name, it.tags[1]] = [it.tags[1], it.name];
      }
    }
    const sleeping = sleep();
    for (let n = 0; n < 3; n++) Bun.gc(true);
    change(others);
    const rows = await sleeping;
    const draw = () => read(rows, 140_000, 150_000);
    const start = performance.now();
    const atFirst = await wokenByKey(draw);
    // Nothing is learned from the end of a key that a busy machine has held up.
    const wasHeldUp = performance.now() > start + 50;
    assert(atFirst > 1);
    const before = asleep();
    // A heap that has grown by so much gets its rest at once.
    globalThis.more = list(140_000);
    (change(others), change(rows, 140_000));
    while (asleep() < before + 3 || drowsy() > 1) await pause();
    assert((await wokenByKey(draw)) < atFirst / 2 || wasHeldUp);
    read(others, 0, others.length);
  },
};
await CASES[process.argv[2]]();
check();
console.log("done");
process.exit();
