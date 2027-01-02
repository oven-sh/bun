// parts, sealed
import { check, peak, zero } from "./common.js";

// One stale word in the frames of the allocator would keep every node.
function pass() {
  let head = { next: null };
  for (let n = zero, tail = head; n < 1e7; n++) {
    tail = tail.next = { next: null };
    if (n > 100) head = head.next;
  }
}
const before = peak();
pass();
check("the peak, " + (peak() - before), peak() - before < 40);
console.log("done");
