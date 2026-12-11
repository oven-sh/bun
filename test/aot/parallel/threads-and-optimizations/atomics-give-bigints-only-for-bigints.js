// Atomics on an object that may be anything give a number for a number, and still give a BigInt for a BigInt.
// Env: BUN_JSC_useJSThreads=1
const names = ["a", "b", "c"];
const holders = [{ 0: 1 }, new Int32Array([1]), new BigInt64Array([1n]), { 0: 1n }, undefined];
const steps = [1, 1n, "1", { valueOf: () => 1n }];

function show(update) {
  try {
    const old = update();
    return `${typeof old} ${old} ${names[old]}`;
  } catch (error) {
    return error.name;
  }
}

new Thread(() => {
  for (const holder of holders) {
    console.log(show(() => Atomics.add(holder, 0, 1)));
    console.log(show(() => Atomics.sub(holder, 0, 1n)));
    console.log(show(() => Atomics.compareExchange(holder, 0, 7, 7)));
    console.log(show(() => Atomics.load(holder, 0)));
    for (const step of steps) console.log(show(() => Atomics.xor(holder, 0, step)));
  }
}).join();
