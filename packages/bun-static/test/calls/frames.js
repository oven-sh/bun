// A callback must not keep what it has captured once its walk is over.

const each = (...args) => args;
const many = (...args) => args.length;
/** Only the last node is needed. */
function grow(queue) {
  for (let n = 0; n < queue.size; n++) queue.last = queue.last.next = { next: null };
  if (queue.size) console.log(process.memoryUsage().heapUsed < 50e6);
}
const cases = {
  called(list, queue) {
    const first = queue.last;
    list.forEach((...args) => each(args, first));
    grow(queue);
  },
  inlined(list, queue) {
    const first = queue.last;
    list.some(x => x === first);
    grow(queue);
  },
  wide(list, queue, a, b, c, d) {
    const first = queue.last;
    list.forEach((...args) => each(args, a, b) + many(c, d, first));
    grow(queue);
  },
  throws(list, queue) {
    const first = queue.last;
    try {
      list.reduce((...args) => each(args, first).missing(), 0);
    } catch {}
    grow(queue);
  },
};
// The first call of a method takes another way.
const [name, kind] = process.argv.slice(2);
if (!name) console.log(Object.keys(cases).join());
else
  for (const list of [[], Object.assign([1], kind === "unusual" && { key: 1 })])
    cases[name](list, { last: { next: null }, size: list.length * 8e6 });
