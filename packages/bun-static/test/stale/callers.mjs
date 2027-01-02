// Runs a linked queue inside of a callback of the runtime. A node that shows through a hole in its frames keeps all later ones.
// Without arguments, it lists the callers.
import { readFileSync } from "node:fs";

const queue = { first: null, last: null };
let count = 0;
function add(times) {
  while (times--) {
    const node = { value: count, next: null };
    if (queue.last) queue.last.next = node;
    else queue.first = node;
    queue.last = node;
    if (count++ >= 1000) queue.first = queue.first.next;
  }
}
let left = 0;
function work() {
  add(left);
  return (left = 0);
}

const list = () => process.argv.slice(0, 2);
const text = () => "a" + process.argv.length;
const lazy = () => ({
  get a() {
    return work();
  },
});
const primitive = () => ({ valueOf: work, toString: work });
function* items() {
  yield [work(), 1];
}
const callers = {
  nothing: work,
  sort: () => list().sort(work),
  toSorted: () => list().toSorted(work),
  sortOfBytes: () => new Uint8Array(2).sort(work),
  map: () => list().map(work),
  reduce: () => list().reduce(work, 0),
  flatMap: () => list().flatMap(work),
  from: () => Array.from({ length: 1 }, work),
  forEach: () => new Set(list()).forEach(work),
  groupBy: () => Object.groupBy(list(), work),
  replace: () => text().replace(/a/, work),
  replaceAll: () => text().replaceAll(/(a)/g, work),
  replaceText: () => text().replace("a", work),
  reviver: () => JSON.parse(`["${text()}"]`, work),
  replacer: () => JSON.stringify(list(), work),
  toJSON: () => JSON.stringify([{ toJSON: work }]),
  getter: () => JSON.stringify(lazy()),
  assign: () => Object.assign({}, lazy()),
  copy: () => ({ ...lazy() }),
  merge: () => ({ b: 1, ...lazy() }),
  entries: () => Object.entries(lazy()),
  spread: () => [...items()],
  set: () => new Set(items()),
  fromEntries: () => Object.fromEntries(items()),
  join: () => [primitive(), 1].join(),
  max: () => Math.max(primitive(), 1),
  key: () => ({ [primitive()]: 1 }),
  byte: () => (new Uint8Array(1)[0] = primitive()),
  promise: () => new Promise(work),
};

const name = process.argv[2];
if (name) {
  add(2000);
  left = 4e6;
  callers[name]();
  console.log(queue.first.value);
  console.log(+/VmHWM:\s*(\d+)/.exec(readFileSync("/proc/self/status", "latin1"))[1] >> 10);
} else console.log(Object.keys(callers).join(" "));
