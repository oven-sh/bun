import { readFileSync } from "node:fs";

// A node that stays keeps all that come after it.
const queue = { first: null, last: null };
function add(value) {
  const node = { value, next: null };
  if (queue.last) queue.last.next = node;
  else queue.first = node;
  queue.last = node;
  if (value >= 1000) queue.first = queue.first.next;
}
for (let n = 0, count = +process.argv[2]; n < count; n++) add(n);
console.log(queue.first.value);
console.log(+/VmHWM:\s*(\d+)/.exec(readFileSync("/proc/self/status", "latin1"))[1] >> 10);
