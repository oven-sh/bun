// default, open
import { check, peak, zero } from "./common.js";

// Each has a copy of the prefix, but once the heap is large, no room for another.
const [prefix, kept] = ["p".repeat(3200 + zero), []];
for (let n = 0; n < 200000; n++) {
  let text = prefix;
  for (let k = 0; k < 6; k++) text += "." + (n + k);
  kept.push(text);
}
for (let n = 0; n < 200000; n += 9999)
  check("its text", kept[n] === [prefix, n, n + 1, n + 2, n + 3, n + 4, n + 5].join("."));
check("the peak, " + peak(), peak() < 1350);
console.log("done");
