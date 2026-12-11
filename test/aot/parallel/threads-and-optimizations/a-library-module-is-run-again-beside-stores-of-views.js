// A built-in module throws on one thread and is run again, while the main thread stores views in a variable of its own.
// Env: BUN_JSC_useJSThreads=1
const zeros = new Int32Array(8);
const ones = new Int32Array(8);
ones.fill(1);
var view = zeros;
function read(count) {
  if (!count) return 0;
  const at = count & 3;
  return read(count - 1) + view[at] + view[at + 1];
}

let started = false;
let done = false;
const loader = new Thread(() => {
  while (!started);
  const { binding } = process;
  let failures = 0;
  try {
    process.binding = null;
    for (const end = performance.now() + 600; !failures || performance.now() < end; ) {
      try {
        require("node:zlib");
      } catch {
        failures++;
      }
    }
  } finally {
    done = true;
    process.binding = binding;
  }
  return typeof require("node:zlib").gzipSync;
});

let wrong = 0;
started = true;
for (let turn = 0; !done; turn = (turn + 1) & 1) {
  view = turn ? ones : zeros;
  if (read(4) !== 8 * turn) wrong++;
}
console.log(loader.join(), wrong);
export {};
