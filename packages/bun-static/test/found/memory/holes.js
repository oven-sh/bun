// default, open
import { check, zero } from "./common.js";

// The pages are above the limit for a search, and what they hold is below it. That must not start one at each sweep.
const [weak, recent, lines] = [new WeakMap(), [], []];
function time() {
  const start = performance.now();
  for (let n = zero; n < 1e6; n++) weak.set((recent[n % 40] = { n, other: null }), n);
  recent[0].other = recent[1];
  check("its entry", weak.has(recent[0].other));
  return performance.now() - start;
}
for (let n = zero; n < 2e4; n++) lines.push(`${n}`.padEnd(480));
const before = time();
for (let n = zero; n < 12e5; n++) lines.push(`${n}`.padEnd(480));
for (let n = zero; n < lines.length; n += 2) lines[n] = "";
const after = Math.min(time(), time());
check(`${after} ms after ${before}`, after < 10 * before + 100 && lines[1].length === 480);
console.log("done");
