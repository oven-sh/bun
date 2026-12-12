// Every core runs short Threads out of its own queue. Prints how long a child takes beside that, for each way to wait for it.
const [load, parent] = process.argv.slice(2);
const state = { isOver: 0 };

function spin() {
  for (const end = performance.now() + 0.2; performance.now() < end;);
}

function count(counter) {
  Atomics.add(counter, "value", 1);
  Atomics.notify(counter, "value");
}

function waitFor(counter, goal) {
  for (let value; (value = Atomics.load(counter, "value")) < goal;) Atomics.wait(counter, "value", value);
}

const loads = {
  "fork and join"() {
    while (!Atomics.load(state, "isOver")) new Thread(spin).join();
  },
  "start a successor": function link() {
    spin();
    if (!Atomics.load(state, "isOver")) new Thread(link);
  },
};

const ways = {
  wait(counter) {
    new Thread(count, counter);
    waitFor(counter, 1);
  },
  condition(counter) {
    const lock = new Lock();
    const condition = new Condition();
    lock.hold(() => {
      new Thread(() => lock.hold(() => (counter.value++, condition.notify())));
      while (!counter.value) condition.wait(lock);
    });
  },
  lock(counter) {
    const lock = new Lock();
    new Thread(() => lock.hold(() => (count(counter), waitFor(counter, 2))));
    waitFor(counter, 1);
    new Thread(count, counter);
    lock.hold(() => {});
  },
  // Not a promise that the child resolves: the parent would go on as the child.
  waitAsync(counter) {
    const { value } = Atomics.waitAsync(counter, "value", 0);
    new Thread(count, counter);
    return value;
  },
  asyncJoin: counter => new Thread(count, counter).asyncJoin(),
  join: counter => new Thread(count, counter).join(),
};

async function medianTimes() {
  const medians = {};
  for (const [name, way] of Object.entries(ways)) {
    const times = [];
    while (times.length < 7) {
      const start = performance.now();
      await way({ value: 0 });
      times.push(performance.now() - start);
    }
    medians[name] = times.sort((a, b) => a - b)[3];
  }
  return medians;
}

const busy = { value: 0 };
for (let i = 0; i < navigator.hardwareConcurrency; i++) new Thread(() => (count(busy), loads[load]()));
waitFor(busy, navigator.hardwareConcurrency);
console.log(JSON.stringify(await (parent === "main" ? medianTimes() : new Thread(medianTimes).asyncJoin())));
Atomics.store(state, "isOver", 1);
