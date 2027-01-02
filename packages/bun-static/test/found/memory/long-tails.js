// parts, sealed
import { check, peak, zero } from "./common.js";

// Together, the lists of each of these have 250 MB.
const ones = new Array(8000 + zero).fill(1);
const spreads = (sum, x, ...rest) => (x === undefined ? sum : spreads(sum + x, ...rest));
const applies = (sum, x, ...rest) => (x === undefined ? sum : applies.apply(null, [sum + x, ...rest]));
const reflects = (sum, x, ...rest) => (x === undefined ? sum : Reflect.apply(reflects, null, [sum + x, ...rest]));
const hands = (sum, x, ...rest) => (x === undefined ? sum : takes(sum + x, rest));
const takes = (sum, rest) => hands(sum, ...rest);
for (const f of [spreads, applies, reflects, hands]) check(f.name, f(0, ...ones) === ones.length);
// In a sealed program, this object may be in the frame.
let left = 3000;
const counts = o => (left-- ? counts({ sum: o.sum + 1 }, ...ones) : +o.sum);
check("an object in the list", counts({ sum: zero }) === 3000);

// The last call throws, or starts a deep ring with an object of its frame.
const ends = (last, x, ...rest) => (x === undefined ? last() : ends(last, ...rest));
try {
  ends(() => JSON.parse(""), ...ones);
  check("no error", false);
} catch (error) {
  check("the error", error instanceof SyntaxError);
}
const even = (o, n) => (n ? odd(o, n - 1) : o.value);
const odd = (o, n) => (n ? even(o, n - 1) : -1);
check("a ring", ends(() => 1 + even({ value: zero }, 1e7), ...ones) === 1);
check("the peak, " + peak(), peak() < 200);
console.log("done");
