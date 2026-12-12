// Env: BUN_JSC_useJSThreads=1
import * as namespace from "./an-export-is-initialized-while-a-loop-waits-on-its-namespace.js";
const word = new Int32Array(new SharedArrayBuffer(64));
function wait(exports) {
  Atomics.store(word, 0, 1);
  while (exports.late === undefined);
  return typeof exports.late;
}
const thread = new Thread(() => wait(namespace));
while (!Atomics.load(word, 0));
// The loop cannot tell that it has begun without synchronizing, which would make it read again.
Bun.sleepSync(20);
export var late = 5;
console.log(thread.join());
