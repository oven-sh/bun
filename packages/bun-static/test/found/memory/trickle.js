// default, open
import { check, staysSmall, zero } from "./common.js";

// The few strings that last are spread over all pages that the garbage has taken.
const kept = [];
staysSmall("a trickle of survivors among dead cycles", n => {
  for (let k = zero; k < 400; k++) {
    const ring = { text: "".padEnd(200, "x") + k, next: null };
    ring.next = ring;
    if (k === n % 100) kept.push(ring.next.text);
  }
});
check(
  "the survivors",
  kept.every((text, n) => text.endsWith("x" + (n % 100))),
);
console.log("done");
