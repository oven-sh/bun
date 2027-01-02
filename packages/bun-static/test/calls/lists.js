// A list of more than four arguments lasts until the callee has read it, and no longer than the call.

let wrong = 0;
globalThis.use = () => {};
// It makes its promise first. The loops put its first arguments in the registers where the caller may still have had the list.
async function late(a, b, c, d, e, f) {
  if (e !== 4 || f !== 5) wrong++;
  while (globalThis.never)
    while (use(a, b, c, d)) while (use(this, a, b)) (use(c, d, this), use(a, b, c, d), use(this, a, b));
}
function read() {
  for (const length of [9, 100]) {
    // With a hole, it is copied.
    const list = Object.assign([...Array(length).keys()], { length: length + 1 });
    for (let n = 0; n < 1e6; n += length) late.apply(null, list);
    for (let n = 0; n < 1e6; n += length) Reflect.apply(late, null, list);
  }
  return wrong === 0;
}

function newQueue() {
  const head = { n: 0, next: null };
  return { head, tail: head };
}
function pass(queue) {
  const list = [queue.head, 1, 2, 3, 4, 5];
  use(...list);
}
function turn(queue, count) {
  for (let n = 0; n < count; n++) {
    queue.tail = queue.tail.next = { n, next: null };
    queue.head = queue.head.next;
  }
}
function dropped() {
  const [before, queue] = [process.memoryUsage.rss(), newQueue()];
  pass(queue);
  turn(queue, 1e7);
  return process.memoryUsage.rss() - before < 150e6;
}

console.log({ read, dropped }[process.argv[2]]());
export {};
