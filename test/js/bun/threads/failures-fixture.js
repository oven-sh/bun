import fs, { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";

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

function produce() {
  throw new RangeError("nothing to produce");
}

// Longer than it takes to warn of a failed thread.
const aWhile = 1200;
const pause = () => void Atomics.wait(new Latch(), "isOpen", false, aWhile);

function joinInOrder(first) {
  for (const thread of [new Thread(first), failedThread()]) join(thread);
}

function startWorker(name) {
  return new Worker(new URL("./failures-fixture.js", import.meta.url), { workerData: name })
    .on("error", thrown => console.log("worker error", thrown.message))
    .on("exit", code => console.log("worker exit", code));
}

// Carriers are terminated one after the other, so the later ones can see what has become of the first.
function exitWhileCallbacks(callback) {
  listen();
  const lock = new Lock();
  const start = run => {
    const isRunning = new Latch();
    const thread = new Thread(() => run(isRunning));
    isRunning.wait();
    return thread;
  };
  const first = start(isRunning =>
    lock.hold(() => {
      for (isRunning.open(); ;);
    }),
  );
  for (let i = 0; i < 24; i++) start(isRunning => void setImmediate(() => (isRunning.open(), callback(first, lock))));
  process.exit(42);
}

// The exit goes on once the test has seen the error.
function failDuringExit() {
  const isExiting = new Latch();
  process.on("exit", () => (isExiting.open(), fs.readSync(0, new Uint8Array(1))));
  return () => void setImmediate(() => (isExiting.wait(), fail()));
}

function stallWithFinalizers(afterCollection) {
  const hasStalled = new Latch();
  const stall = () => {
    if (hasStalled.isOpen) fs.writeSync(1, "a further finalizer\n");
    else for (hasStalled.open(); ;);
  };
  new Thread(() => {
    const registries = Array.from({ length: 3 }, () => new FinalizationRegistry(stall));
    setImmediate(function collect() {
      setImmediate(collect);
      for (const registry of registries) for (let i = 0; i < 10; i++) registry.register({}, i);
      Bun.gc(true);
      afterCollection(stall);
    });
  });
  hasStalled.wait();
  parentPort.postMessage("stalled");
}

const scenarios = {
  "the main thread waits on a Condition"() {
    listen();
    Error.prepareStackTrace = () => console.log("prepareStackTrace");
    join(failedThread());
    const lock = new Lock();
    new Thread(produce);
    lock.hold(() => new Condition().wait(lock));
  },
  "the main thread waits on a typed array"() {
    new Thread(async () => (await turn(), produce()));
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
  },
  "the main thread repeats a timed wait"() {
    new Thread(produce);
    for (;;) pause();
  },
  "the main thread joins a consumer"() {
    const consumer = new Thread(() => new Latch().wait());
    new Thread(produce);
    consumer.join();
  },
  "the main thread joins a starter that waits"() {
    new Thread(() => (new Thread(produce), new Latch().wait())).join();
  },
  async "a starter waits for the main thread's input"() {
    const hasInput = new Latch();
    new Thread(() => {
      const producer = new Thread(produce);
      hasInput.wait();
      join(producer);
    });
    await Bun.stdin.text();
    hasInput.open();
  },
  "an earlier thread computes": () =>
    joinInOrder(() => {
      for (const end = performance.now() + aWhile; performance.now() < end; );
    }),
  "an earlier thread is in a timed wait": () => joinInOrder(pause),
  "an earlier thread has a timer": () => joinInOrder(() => void setTimeout(() => {}, aWhile)),
  "an earlier thread is in a system call": () => joinInOrder(() => Bun.sleepSync(aWhile)),
  "the main thread is in a timed wait"() {
    const thread = failedThread();
    pause();
    join(thread);
  },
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

  "a thread waits where a termination is deferred"() {
    const hasEntered = new Latch();
    Object.defineProperty(fs, "WriteStream", {
      value: function () {
        hasEntered.open();
        for (const never = new Latch(); ;) Atomics.wait(never, "isOpen", false, 0.001);
      },
    });
    new Thread(() => process.stdout);
    hasEntered.wait();
    process.exit(42);
  },
  "callbacks join a thread": () => exitWhileCallbacks(first => first.join()),
  "callbacks await a thread": () => exitWhileCallbacks(first => void first.asyncJoin()),
  "callbacks wait for the lock of a thread": () => exitWhileCallbacks((_, lock) => lock.hold(fail)),
  "a thread fails while the main thread exits"() {
    new Thread(failDuringExit());
    process.exit(42);
  },
  async "a waitAsync() has yet to time out"() {
    await Promise.all(Array.from({ length: 4 }, () => new Thread(() => {}).asyncJoin()));
    Atomics.waitAsync({ value: 0 }, "value", 0, 1e6);
    process.exit(42);
  },
  "the main thread fails while a thread exits"() {
    failDuringExit()();
    new Thread(() => process.exit(42));
  },
  "in a finalizer": () => stallWithFinalizers(() => {}),
  "in a callback": () => stallWithFinalizers(stall => stall()),
  "terminate a Worker"() {
    const worker = startWorker(process.argv[3]).on("message", () => worker.terminate());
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
