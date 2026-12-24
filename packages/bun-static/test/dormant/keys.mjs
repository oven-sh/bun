// Uses the same cells before and after a wait, as a program does that draws its screen for each key.
import assert from "node:assert";
import { row, sleep } from "./resting.mjs";

process.stdin.resume();
const views = Array.from({ length: 30_000 }, (_, n) => ({ row: row(n), frame: null }));
function draw(number) {
  views.forEach((view, n) => {
    assert(view.row.id === n && (view.frame?.number ?? 0) === number - 1);
    view.frame = { number };
  });
}

const sleeping = sleep();
for (let n = 0; n < 3; n++) Bun.gc(true);
draw(1);
await sleeping;
draw(2);
console.log("done");
process.exit();
