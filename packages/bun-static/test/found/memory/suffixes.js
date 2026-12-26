// default, open
import { check, peak, zero } from "./common.js";

// Those that go on growing take no more than if they had been doubled at once. See prefixes.js.
const [prefix, piece, kept] = ["p".repeat(1950 + zero), "x".repeat(12 + zero), []];
for (let n = 0; n < 160000; n++) {
  let text = prefix;
  for (let k = 0; k < 48; k++) text += k ? piece : n;
  kept.push(text);
}
for (let n = 0; n < 160000; n += 9999) check("its text", kept[n] === [prefix, n, piece.repeat(47)].join(""));
check("the peak, " + peak(), peak() < 900);
console.log("done");
