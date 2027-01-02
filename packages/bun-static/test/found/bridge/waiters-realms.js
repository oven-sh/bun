// As waiters.js, where only joint collections take wrappers.
const vm = require("node:vm");
const { fullGC } = require("bun:jsc");
const pause = () => new Promise(resolve => setImmediate(resolve));
const shared = new Int32Array(new SharedArrayBuffer(4));
const context = vm.createContext({ shared, log: text => console.log(text) });
async function main() {
  for (const collect of [fullGC, () => Bun.gc(true)]) {
    await pause().then(() => void vm.runInContext("Atomics.waitAsync(shared, 0, 0).value.then(log), 0", context));
    for (let n = 0; n < 4; n++) (await pause(), collect());
    console.log(Atomics.notify(shared, 0));
  }
}
main();
