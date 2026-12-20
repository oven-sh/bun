// parts, sealed
import { check, large, peak, zero } from "./common.js";

// A suspended generator does not keep what it has yielded.
function* pieces(n) {
  yield Buffer.from(large(n));
  yield n;
}
function* outer(n) {
  yield* pieces(n);
}
const [generators, before] = [[], peak()];
for (let n = zero; n < 10000; n++) {
  generators.push(n & 1 ? pieces(n) : outer(n));
  check("the first", generators[n].next().value.length > 2e4);
}
check("the peak, " + (peak() - before), peak() - before < 60);
for (const [n, generator] of generators.entries()) check("the second", generator.next().value === n);
console.log("done");
