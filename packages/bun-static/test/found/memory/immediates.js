// default, open, parts, sealed
import { check, peak, zero } from "./common.js";

// One that has run cannot run again, so it keeps nothing.
const kept = [];
function start(n) {
  const bytes = new Uint8Array(1e6 + zero).fill(1);
  kept.push(setImmediate(() => (n < 300 ? start(n + bytes[n]) : finish())));
}
function finish() {
  check("peak, " + peak(), peak() < 200 && !kept[zero].hasRef());
  console.log("done");
}
start(zero);
