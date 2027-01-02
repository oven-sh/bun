// default, open, parts
import { check, peak, zero } from "./common.js";

// A finished generator does not keep what it has yielded last.
function* pieces(n) {
  yield new Float64Array(2500).fill(n);
}
function* outer(n) {
  yield* pieces(n);
}
const [generators, before] = [[], peak()];
for (let n = zero; n < 40000; n++) {
  generators.push(n & 1 ? pieces(n) : outer(n));
  for (const piece of generators[n]) {
    check("the piece", piece[1] === n);
    if (n & 2) break;
  }
}
check("the peak, " + (peak() - before), peak() - before < 100);
for (const generator of generators) check("the end", generator.next().done);
console.log("done");
