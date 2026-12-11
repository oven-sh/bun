import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { isMainThread, Worker, workerData } from "node:worker_threads";

class Latch {
  isOpen = false;
  open() {
    Atomics.store(this, "isOpen", true);
    Atomics.notify(this, "isOpen");
  }
  wait() {
    Atomics.wait(this, "isOpen", false);
  }
  asyncWait() {
    return Atomics.waitAsync(this, "isOpen", false).value;
  }
}

const error = new Error("from the thread");
const fail = () => {
  throw error;
};
const turn = () => new Promise(resolve => setImmediate(resolve));
const nameOf = value => (value === error ? "the error" : String(value));

function listen(then = () => {}) {
  process.on("unhandledRejection", reason => console.log("unhandledRejection", nameOf(reason)));
  process.on("uncaughtException", (thrown, origin) => {
    console.log(origin, nameOf(thrown), "on", Thread.current.id);
    then();
  });
}

function join(thread) {
  try {
    return thread.join();
  } catch (thrown) {
    console.log("join", nameOf(thrown));
  }
}

// Returns when it has failed, without a turn of this thread's event loop.
function failedThread(fn = fail) {
  const hasFailed = new Latch();
  const thread = new Thread(() => {
    setImmediate(() => hasFailed.open());
    return fn();
  });
  hasFailed.wait();
  return thread;
}

function startWorker(name) {
  new Worker(new URL("./failures-fixture.js", import.meta.url), { workerData: name })
    .on("error", thrown => console.log("worker error", thrown.message))
    .on("exit", code => console.log("worker exit", code));
}

const scenarios = {
  "no listener"() {
    new Thread(() => new Latch().wait());
    new Thread(fail);
  },
  "no listener, async"() {
    new Thread(() => turn().then(fail));
  },
  "listener and monitor"() {
    process.on("uncaughtExceptionMonitor", thrown => console.log("monitor", nameOf(thrown)));
    listen();
    new Thread(fail);
  },
  "capture callback"() {
    listen();
    process.setUncaughtExceptionCaptureCallback(thrown => console.log("captured", nameOf(thrown)));
    new Thread(fail);
  },
  "undefined"() {
    listen();
    new Thread(() => {
      throw undefined;
    });
  },
  "an object that only the listener gets"() {
    process.on("uncaughtException", thrown => console.log(thrown.items.join(), thrown.count));
    failedThread(() => {
      throw { items: [1, 2], count: 2 };
    });
    Bun.gc(true);
  },
  "joined in the same turn"() {
    listen();
    [failedThread(), failedThread()].forEach(join);
  },
  async "asyncJoin in a microtask"() {
    listen();
    const thread = failedThread();
    await 0;
    await thread.asyncJoin().catch(thrown => console.log("asyncJoin", nameOf(thrown)));
  },
  "joined too late"() {
    listen(() => join(thread));
    const thread = new Thread(fail);
  },
  "the thread is still running"() {
    const isReported = new Latch();
    listen(() => isReported.open());
    new Thread(() => {
      isReported.asyncWait();
      fail();
    });
  },
  "rejected at once"() {
    listen(() => join(thread));
    const thread = new Thread(async () => fail());
  },
  "rejected later"() {
    listen(() => thread.join().catch(thrown => console.log("join", nameOf(thrown))));
    const thread = new Thread(async () => {
      await turn();
      fail();
    });
  },
  "rejected by another thread"() {
    listen();
    const { promise, reject } = Promise.withResolvers();
    failedThread(() => promise);
    reject(error);
  },
  "rejected after a join"() {
    listen();
    const { promise, reject } = Promise.withResolvers();
    new Thread(() => promise).join();
    reject(error);
  },
  "the rejection has a handler"() {
    listen();
    const { promise, reject } = Promise.withResolvers();
    failedThread(() => promise);
    promise.catch(thrown => console.log("catch", nameOf(thrown)));
    reject(error);
  },
  async "its starter is busy while the main thread is not"() {
    listen();
    const hasFailed = new Latch();
    const mayJoin = new Latch();
    new Thread(() => {
      const thread = failedThread();
      hasFailed.open();
      mayJoin.wait();
      join(thread);
    });
    await hasFailed.asyncWait();
    await turn().then(turn);
    mayJoin.open();
  },
  "its starter joins too late"() {
    listen();
    new Thread(async () => {
      const thread = failedThread();
      await turn().then(turn);
      join(thread);
    }).join();
  },
  "its starter has ended"() {
    listen();
    const mayFail = new Latch();
    new Thread(() => void new Thread(() => (mayFail.wait(), fail()))).join();
    mayFail.open();
  },
  "starters end meanwhile"() {
    const seen = [];
    process.on("uncaughtException", thrown => seen.push(thrown));
    process.on("beforeExit", () => console.log(seen.length, new Set(seen).size));
    for (let i = 0; i < 100; i++) {
      new Thread(() => {
        new Thread(() => {
          throw i;
        });
      }).join();
    }
  },
  "another realm"() {
    listen();
    runInNewContext("new Thread(fail)", { fail });
  },
  "termination"() {
    listen();
    const isRunning = new Latch();
    new Thread(async () => (isRunning.open(), new Latch().wait()));
    isRunning.wait();
    process.exit(0);
  },
  "in a Worker"() {
    listen();
    startWorker("no listener");
  },

  async "hold() during asyncHold()"() {
    const lock = new Lock();
    const hold = () => {
      try {
        return lock.hold(() => "held");
      } catch (thrown) {
        return thrown.message;
      }
    };
    const pending = lock.asyncHold();
    console.log(hold());
    const release = await pending;
    console.log(hold());
    release();
    console.log(await lock.asyncHold(() => turn().then(hold)));
    console.log(hold());
  },

  async "a wait during the asyncHold() of another thread"() {
    const lock = new Lock();
    const condition = new Condition();
    const release = await lock.asyncHold();
    join(new Thread(() => (condition.asyncWait(lock), process.exit(1))));
    join(new Thread(() => condition.wait(lock)));
    release();
  },

  "mapped kilobytes"() {
    new Thread(() => Bun.gc(true)).join();
    console.log(/VmData:\s*(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1]);
  },
  "as many threads as can be mapped"() {
    new Thread(() => Bun.gc(true)).join();
    const mayEnd = new Latch();
    const threads = [];
    try {
      for (;;) threads.push(new Thread(() => (mayEnd.wait(), 1)));
    } catch (thrown) {
      console.log(thrown.name);
    }
    mayEnd.open();
    console.log(threads.length > 0 && threads.every(thread => thread.join() === 1), new Thread(() => 2).join());
  },
};

scenarios[isMainThread ? process.argv[2] : workerData]();
