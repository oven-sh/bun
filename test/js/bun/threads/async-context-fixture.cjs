const assert = require("node:assert");
const { AsyncLocalStorage } = require("node:async_hooks");

const storage = new AsyncLocalStorage();
const store = () => storage.getStore();
const storeAt = (target, name) =>
  new Promise((resolve, reject) => {
    target.addEventListener(name, () => resolve(store()), { once: true });
    for (const failure of ["error", "messageerror"]) target.addEventListener(failure, reject);
  });
const storeAtProcess = name => new Promise(resolve => process.once(name, () => resolve(store())));

function gate() {
  const word = new Int32Array(new SharedArrayBuffer(4));
  return {
    open: () => void (Atomics.store(word, 0, 1), Atomics.notify(word, 0)),
    wait: () => void Atomics.wait(word, 0, 0),
    waitAsync: () => Atomics.waitAsync(word, 0, 0).value,
  };
}

async function keptAlive(promise) {
  const timer = setInterval(() => {}, 1000);
  try {
    return await promise;
  } finally {
    clearInterval(timer);
  }
}

// The main thread stays in a store of its own while the Thread makes the object.
const hasStoreOfThread = make => async () => {
  const made = gate();
  const thread = storage.run("main", () => {
    const thread = new Thread(() => {
      const seen = storage.run("thread", make);
      made.open();
      return keptAlive(seen);
    });
    made.wait();
    return thread;
  });
  assert.strictEqual(await thread.asyncJoin(), "thread");
};

const cases = {
  "MessagePort": hasStoreOfThread(() => {
    const { port1, port2 } = new MessageChannel();
    port1.start();
    port2.postMessage(1);
    return storeAt(port1, "message").finally(() => port1.close());
  }),

  "BroadcastChannel": hasStoreOfThread(() => {
    const [from, to] = [new BroadcastChannel("name"), new BroadcastChannel("name")];
    from.postMessage(1);
    return storeAt(to, "message").finally(() => (from.close(), to.close()));
  }),

  "AbortSignal.timeout()": hasStoreOfThread(() => storeAt(AbortSignal.timeout(1), "abort")),

  "PerformanceObserver": hasStoreOfThread(
    () =>
      new Promise(resolve => {
        new PerformanceObserver(() => resolve(store())).observe({ type: "mark" });
        performance.mark("name");
      }),
  ),

  "Worker": hasStoreOfThread(() => storeAt(new Worker("data:text/javascript,postMessage(1)"), "message")),

  async "unhandledRejection on a Thread leaves the main thread's store alone"() {
    const [isInListener, hasLooked] = [gate(), gate()];
    const seen = {};
    process.once("unhandledRejection", () => {
      seen.thread = store();
      isInListener.open();
      hasLooked.wait();
    });
    await storage.run("main", () => {
      const thread = new Thread(() => void storage.run("thread", () => Promise.reject(1)));
      isInListener.wait();
      seen.main = store();
      hasLooked.open();
      return thread.asyncJoin();
    });
    assert.deepStrictEqual(seen, { thread: "thread", main: "main" });
  },

  async "unhandledRejection of the main thread's promise that a Thread rejects"() {
    const seen = storeAtProcess("unhandledRejection");
    const { reject } = Promise.withResolvers();
    new Thread(() => storage.run("rejects", reject));
    assert.strictEqual(await seen, "rejects");
  },

  async "unhandledRejection of a Thread's promise that another Thread rejects"() {
    const seen = storeAtProcess("unhandledRejection");
    const isReported = gate();
    new Thread(() => {
      const { reject } = Promise.withResolvers();
      new Thread(() => storage.run("rejects", reject));
      return isReported.waitAsync();
    });
    assert.strictEqual(await seen.finally(isReported.open), "rejects");
  },

  // toThrow() holds earlier rejections back, and a Thread that waits gives its VM to another.
  async "unhandledRejection keeps its store alive while its Thread waits"() {
    const { expect } = Bun.jest(__filename);
    const [count, seen] = [200, []];
    const { promise, resolve } = Promise.withResolvers();
    process.on("unhandledRejection", () => seen.push(store()?.index) === 2 * count && resolve());
    const rejectFrom = first => {
      for (let index = first; index < first + count; index++) storage.run({ index }, () => void Promise.reject(1));
    };
    const waitForCollection = () => {
      const isDone = gate();
      new Thread(() => {
        Bun.gc(true);
        for (let i = 0; i < 20 * count; i++) storage.run({ index: -1 }, () => {});
        isDone.open();
      });
      isDone.wait();
    };
    new Thread(() => {
      rejectFrom(0);
      expect(waitForCollection).not.toThrow();
      rejectFrom(count);
      waitForCollection();
    });
    await promise;
    assert.deepStrictEqual(seen, [...Array(2 * count).keys()]);
  },

  async "a signal's first listener, added on a Thread"() {
    const { seen } = storage.run("main", () =>
      new Thread(() => ({ seen: storage.run("thread", storeAtProcess, "SIGUSR2") })).join(),
    );
    process.kill(process.pid, "SIGUSR2");
    assert.strictEqual(await keptAlive(seen), "thread");
  },
};

cases[process.argv[2]]().then(
  () => console.log("ok"),
  error => (console.error(error), process.exit(1)),
);
