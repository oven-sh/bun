// Compiled code remembers which require functions were made for their own file. No thread's may be forgotten.
// Env: BUN_JSC_useJSThreads=1
const { createRequire } = require("node:module");

const arrived = new Int32Array(new SharedArrayBuffer(8));
function meet(step) {
  Atomics.add(arrived, step, 1);
  while (Atomics.load(arrived, step) < 4);
}

function load(base) {
  meet(0);
  const made = createRequire(base ?? __filename);
  meet(1);
  return made("./file.cjs").id;
}

const threads = [1, 2, 3].map(() => new Thread(() => load(process.argv[9])));
console.log(load(process.argv[9]), ...threads.map(thread => thread.join()));
