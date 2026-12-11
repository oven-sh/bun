// Each thread counts in a global of its own, while another moves the properties of the global object to more storage.
// Env: BUN_JSC_useJSThreads=1
globalThis.byName = 0;
globalThis.byProperty = { count: 0 };
const control = { stop: false, started: 0 };

function count(step, read) {
  let steps = 0;
  Atomics.add(control, "started", 1);
  for (; !control.stop; steps++) step();
  return steps - read();
}

const threads = [
  new Thread(
    count,
    () => byName++,
    () => byName,
  ),
  new Thread(
    count,
    () => (globalThis.byProperty = { count: globalThis.byProperty.count + 1 }),
    () => globalThis.byProperty.count,
  ),
];
while (control.started < threads.length);
for (let i = 0; i < 5000; i++) globalThis["added" + i] = i;
control.stop = true;
console.log("lost:", ...threads.map(thread => thread.join()));

const store = value => (byName = value);
for (let i = 0; i < 100; i++) store(i);
new Thread(() => Object.defineProperty(globalThis, "byName", { set: value => console.log("setter", value) })).join();
store(1);
