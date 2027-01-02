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
  walk: item => [item].forEach((...all) => calls.grow(all[0])),
  deeper: (depth, f) => (depth ? calls.deeper(depth - 1, f) + 1 : f([1])),
};
function each(list, visit) {
  for (const item of list)
    try {
      visit(item);
    } catch {}
  return list.length;
}
function walkAfterLoop(list, queue, walk) {
  const first = queue.last;
  for (let n = 0; n < list.length; n++) first.name = list.join();
  return (walk(queue), 1);
}
function walkAfterCalls(list, queue, walk) {
  const first = queue.last;
  do first.name = list.join();
  while (calls.count(first) > list.length);
  return (walk(queue), 1);
}
function walkAfterInnerLoop(list, queue, walk) {
  do {
    const first = queue.last;
    do first.name = list.join();
    while (calls.count(first) > list.length);
    walk(queue);
  } while (list.length > 5);
}
function walkInLoop(list, queue, walk) {
  do {
    const first = queue.last;
    (list.join(), list.includes(first), walk(queue));
  } while (list.length > 5);
}
function walkInRareCode(list, queue, walk) {
  const first = queue.last;
  (list.join(), list.includes(first));
  if (queue.count) throw new Error(walk(queue));
}
const walking = f => list => each(list, () => [f][queue.count & 1](list, queue, calls.walk));
const cases = {
  closure: list => each(list, () => calls.grow(list)) + 1,
  laterClosure: list => calls.grow() + each(list, () => calls.count(list)),
  skippedClosure: list => (list.length > 1 && each(list, () => calls.count(list))) + calls.grow(),
  laterArguments: list => calls.grow() + calls.count(list, 1, 2, 3, 4, 5),
  skippedArguments: list => (list.length > 1 && calls.count(list, 1, 2, 3, 4, 5)) + calls.grow(),
  // Here, the runtime saves the register that has it.
  savedRegister: list => [walkAfterLoop][queue.count & 1](list, queue, calls.walk) + 1,
  savedAfterCalls: list => [walkAfterCalls][queue.count & 1](list, queue, calls.walk) + 1,
  savedAfterInnerLoop: walking(walkAfterInnerLoop),
  savedInLoop: walking(walkInLoop),
  savedInRareCode: walking(walkInRareCode),
};

const peak = () => parseInt(readFileSync("/proc/self/status", "utf8").split("VmHWM:")[1]) >> 10;
if (!process.argv[2]) console.log(Object.keys(cases).join());
else {
  const chosen = cases[process.argv[2]];
  for (queue.count of [0, 0, 4e6]) (calls.restart(), calls.smear(), calls.deeper(2, chosen));
  console.log(peak());
}
