// The time runs out while the engine waits or runs for static code, whose handlers must not see that.
const vm = require("node:vm");
const waits = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
const spins = vm.runInThisContext("() => { for (;;); }");
let isOver = false;
for (const [how, stall] of Object.entries({ waits, spins })) {
  const callers = {
    dispatches() {
      const target = new EventTarget();
      target.addEventListener("a", stall);
      target.dispatchEvent(new Event("a"));
    },
    aborts() {
      const controller = new AbortController();
      // If the time is up before its turn, it is called in a task, where nothing would end it.
      controller.signal.addEventListener("abort", () => isOver || stall());
      controller.abort();
    },
    catches(log) {
      try {
        stall();
      } catch {
        log.push("caught");
      }
    },
    finishes(log) {
      try {
        stall();
      } finally {
        log.push("finally");
      }
    },
    retries(log) {
      for (let n = 0; n < 1000; n++)
        try {
          stall();
        } catch {
          log[0] = n;
        }
    },
    executes: () => new Promise(stall).catch(() => {}),
    resolves: () => new Promise(resolve => stall(resolve())),
    tries: () => Promise.try(stall).catch(() => {}),
    adopts: () =>
      Promise.resolve({
        get then() {
          stall();
        },
      }).catch(() => {}),
    gathers: () => Promise.all({ [Symbol.iterator]: stall }).catch(() => {}),
    awaits: () => (async () => stall())().catch(() => {}),
    yields: () =>
      (async function* () {
        stall();
      })()
        .next()
        .catch(() => {}),
    closes(log) {
      for (const _ of { [Symbol.iterator]: () => ({ next: () => ({}), return: () => (log.push("return"), {}) }) })
        stall();
    },
  };
  for (const [name, caller] of Object.entries(callers)) {
    const log = [];
    try {
      vm.runInNewContext("f()", { f: () => (caller(log), log.push("after")) }, { timeout: 30 });
    } catch (error) {
      log.push(error.code);
    }
    console.log(how, name, log.join(), vm.runInNewContext("f()", { f: () => 1 }, { timeout: 60_000 }));
  }
}
isOver = true;
