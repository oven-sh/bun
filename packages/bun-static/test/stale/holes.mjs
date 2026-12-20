// An earlier call leaves the first node of a queue all over the stack. Then the queue grows below a frame that has not written all of its words.
import { readFileSync } from "node:fs";

const queue = { last: null, count: 0 };
const calls = {
  grow() {
    for (let n = 0; n < queue.count; n++) queue.last = queue.last.next = { next: null };
    return 1;
  },
  restart: () => void (queue.last = { next: null }),
  // prettier-ignore
  smear(x = queue.last) {
    [Array.isArray, Number.isNaN][queue.count & 1](
      x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x,
      x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x,
      x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x,
      x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x,
    );
  },
  count: (...all) => all.length,
  deeper: (depth, f) => (depth ? calls.deeper(depth - 1, f) + 1 : f([1])),
};
function each(list, visit) {
  for (const item of list)
    try {
      visit(item);
    } catch {}
  return list.length;
}
const cases = {
  closure: list => each(list, () => calls.grow(list)) + 1,
  laterClosure: list => calls.grow() + each(list, () => calls.count(list)),
  skippedClosure: list => (list.length > 1 && each(list, () => calls.count(list))) + calls.grow(),
};

const peak = () => parseInt(readFileSync("/proc/self/status", "utf8").split("VmHWM:")[1]) >> 10;
if (!process.argv[2]) console.log(Object.keys(cases).join());
else {
  const chosen = cases[process.argv[2]];
  for (queue.count of [0, 0, 4e6]) (calls.restart(), calls.smear(), calls.deeper(2, chosen));
  console.log(peak());
}
