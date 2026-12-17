// A require() that the build has resolved waits while a loader of the program has the file's module object on another thread.
// Env: BUN_JSC_useJSThreads=1
const { loadId } = require("./package/index.cjs");
const steps = new Int32Array(new SharedArrayBuffer(8));
const inLoader = 0;
const required = 1;

function signal(step) {
  Atomics.store(steps, step, 1);
  Atomics.notify(steps, step);
}

const load = require.extensions[".js"];
require.extensions[".cjs"] = (module, path) => {
  signal(inLoader);
  // Times out, unless the other thread fails to wait.
  Atomics.wait(steps, required, 0, 200);
  load(module, path);
};

const thread = new Thread(() => {
  Atomics.wait(steps, inLoader, 0);
  const id = loadId();
  signal(required);
  return id;
});
const name = process.argv[9] ?? "file";
const { id } = module.require(`./${name}.cjs`);
console.log(id, thread.join());
