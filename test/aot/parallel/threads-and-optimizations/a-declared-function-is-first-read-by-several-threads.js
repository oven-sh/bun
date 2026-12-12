// A function that is declared in a function is one object, whichever thread reads its name first.
// Env: BUN_JSC_useJSThreads=1
function make(n) {
  function listener() {
    return n;
  }
  if (n >= 0) return () => listener;
}

const count = 20000;
const readers = Array.from({ length: count }, (_, i) => make(i));
const arrived = new Int32Array(new SharedArrayBuffer(4));
function readAll() {
  const seen = [];
  for (let i = 0; i < count; i++) {
    if (i % 200 === 0) {
      Atomics.add(arrived, 0, 1);
      while (Atomics.load(arrived, 0) < 2 * (i / 200 + 1));
    }
    seen.push(readers[i]());
  }
  return seen;
}

const thread = new Thread(readAll);
const mine = readAll();
const theirs = thread.join();
console.log(mine.filter((listener, i) => listener !== theirs[i]).length);
