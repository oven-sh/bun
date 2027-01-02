// Prints how many times as long "instanceof" takes once its memos have been pushed out.

import { pushOutMemos } from "./crowd.js";

const classes = [
  class {},
  class {
    static x = 1;
  },
];
const things = classes.map(C => new C());

function bestTime() {
  const C = classes[process.argv.length & 1];
  let best = Infinity;
  for (let round = 0; round < 30; round++) {
    const start = performance.now();
    let count = 0;
    for (let n = 0; n < 200_000; n++) if (things[n & 1] instanceof C) count++;
    best = Math.min(best, (performance.now() - start) / count);
  }
  return best;
}
const before = bestTime();
if (pushOutMemos()) console.log(bestTime() / before);
