// A constant that only threads read is one object, also when several of them come to it at once.
// Env: BUN_JSC_useJSThreads=1
const record = { a: 1, b: [1, 2, 3], c: { d: "e" } };
const list = [1, 2, 3, 4, 5, 6, 7, 8];
const empty = {};
const pattern = /a+b/;
const set = new Set(["a", "b", "c"]);
const map = new Map();

// What a bundler writes around a CommonJS file. Threads that call it at once may each run the callback.
var __commonJS = (cb, mod) => () => (mod || cb((mod = { exports: {} }).exports, mod), mod.exports);
var require_counter = __commonJS(exports => {
  let count = 0;
  exports.next = () => ++count;
});

const THREADS = 4;
const gate = { arrived: 0 };
function together(step) {
  Atomics.add(gate, "arrived", 1);
  while (gate.arrived < THREADS * step);
}

function read() {
  const seen = [];
  together(1);
  seen.push(record);
  together(2);
  seen.push(list);
  together(3);
  seen.push(empty);
  together(4);
  seen.push(pattern);
  together(5);
  seen.push(set);
  together(6);
  seen.push(map);
  together(7);
  require_counter();
  return seen;
}

const [first, ...others] = Array.from({ length: THREADS }, () => new Thread(read)).map(thread => thread.join());
console.log(first.map((value, i) => others.every(seen => seen[i] === value)));
console.log(require_counter().next());
