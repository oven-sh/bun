// In each turn the holder of a Lock needs a Thread that is queued behind more waiters for that Lock than the pool has VMs.
const [holder, need, ...bystanders] = process.argv.slice(2);
const lock = new Lock();
const state = { bystanders: 0, turns: 0, isOver: 0 };

const count = key => (Atomics.add(state, key, 1), Atomics.notify(state, key));
function waitUntil(key, least) {
  for (let seen; (seen = Atomics.load(state, key)) < least;) Atomics.wait(state, key, seen);
}

const steps = {
  "computes"() {},
  // While Threads end, one that has not started takes ten times as long to be overdue.
  "forks"() {
    new Thread(() => {
      for (const end = performance.now() + 0.2; performance.now() < end;);
    }).join();
  },
};
for (const name of bystanders) {
  new Thread(() => {
    for (count("bystanders"); !Atomics.load(state, "isOver");) steps[name]();
  });
}
waitUntil("bystanders", bystanders.length);

const needs = {
  "joins": thread => thread.join(),
  "waits for": (_, turn) => waitUntil("turns", turn),
  "spins for"(_, turn) {
    while (Atomics.load(state, "turns") < turn);
  },
};

function takeTurns() {
  const times = [];
  for (let turn = 1; turn <= 7; turn++) {
    const start = performance.now();
    const waiters = lock.hold(() => {
      const length = Number(process.env.WTF_numberOfProcessorCores) + 4 * turn;
      const waiters = Array.from({ length }, () => new Thread(() => lock.hold(() => {})));
      needs[need](new Thread(count, "turns"), turn);
      return waiters;
    });
    times.push(performance.now() - start);
    for (const waiter of waiters) waiter.join();
    // The scheduler gets to see that nobody wants the Lock.
    Atomics.wait(state, "isOver", 0, 5);
  }
  return times.sort((a, b) => a - b)[3];
}

const medianTime = holder === "main" ? takeTurns() : await new Thread(takeTurns).asyncJoin();
Atomics.store(state, "isOver", 1);
console.log(JSON.stringify({ turns: state.turns, medianTime }));
