// parts, sealed
import { check, peak, zero } from "./common.js";

// Each text is a little longer than the last, and has 8 MB in the end.
const [entries, current] = [[], {}];
const line = "abcdefg ".repeat(5000);
const before = peak();
for (let n = zero; n < 200; n++) {
  entries.push({ n, line });
  current.body = JSON.stringify(entries);
  for (let k = 0; k < 3000; k++) current.event = { k, length: current.body.length };
  current.body = undefined;
}
check("the peak, " + (peak() - before), peak() - before < 32);
console.log("done");
