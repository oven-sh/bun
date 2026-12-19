// A Thread works off jobs until the main thread has stopped it. Prints whether there were any left then.
const memory = new ArrayBuffer(4e6, { maxByteLength: 4e6 });
const other = new ArrayBuffer(8, { maxByteLength: 8 });
const data = new Uint8Array(memory);
const flags = new Int32Array(new SharedArrayBuffer(12));
const [begun, stopped, ended] = [0, 1, 2];
// xxHash32() neither polls nor allocates. So many take 20 seconds, or no time once `data` is empty.
const jobs = 3e4;
const thenable = {};

async function hashAfter(promise) {
  await promise;
  Bun.hash.xxHash32(data);
}

const drains = {
  async "a loop of awaits"(start) {
    while (!Atomics.load(flags, stopped)) await start;
  },
  "resumed functions"(start) {
    for (let i = 0; i < jobs; i++) hashAfter(start);
    return hashAfter(start);
  },
  "functions that resume each other"(last) {
    for (let i = 0; i < jobs; i++) last = hashAfter(last);
    return last;
  },
  "native handlers"(start) {
    for (let i = 0; i < jobs; i++) start.then(Bun.hash.xxHash32);
    return start;
  },
  "timers with native callbacks"() {
    setTimeout(Atomics.store, 1, flags, begun, 1);
    setTimeout(Atomics.notify, 1, flags, begun);
    for (let i = 0; i < jobs; i++) setTimeout(Bun.hash.xxHash32, 1, data);
    setTimeout(Atomics.store, 1, flags, ended, 1);
    // So that all are due in one turn of the event loop.
    Bun.sleepSync(2);
  },
  async "a thenable that resolves with itself"(start) {
    thenable.then = Promise.prototype.then.bind(Promise.resolve(thenable));
    await start;
    await thenable;
  },
};

const stops = {
  resize: () => other.resize(4),
  // Each gives up after three seconds.
  collection: () => Array.from({ length: 10 }, () => Bun.gc(true)),
  "resize behind a preemption"() {
    new Thread(() => {});
    // Nothing shows that the time slice is over. The result does not depend on that.
    Bun.sleepSync(50);
    other.resize(4);
  },
};

const [drain, stop] = process.argv.slice(2);
new Thread(() => {
  new Uint8Array(other)[0] = 1;
  if (drain.startsWith("timers")) return drains[drain]();
  // Bound, because other functions poll when they are entered.
  const start = Promise.resolve(data);
  start.then(Atomics.store.bind(null, flags, begun, 1));
  start.then(Atomics.notify.bind(null, flags, begun, 1));
  drains[drain](start).then(Atomics.store.bind(null, flags, ended, 1));
});
Atomics.wait(flags, begun, 0);
stops[stop]();
console.log(!Atomics.load(flags, ended));
Atomics.store(flags, stopped, 1);
thenable.then = undefined;
memory.resize(0);
