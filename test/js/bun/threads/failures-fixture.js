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

const failLater = async () => fail(await turn());

function listenOnJoiner() {
  const { id } = Thread.current;
  for (const event of ["unhandledRejection", "rejectionHandled"])
    process.on(event, () => console.log(event, Thread.current.id === id ? "on the joiner" : "elsewhere"));
}

async function joinAndHandleLate(fn) {
  listenOnJoiner();
  const promise = new Thread(fn).join();
  await turn();
  await turn();
  console.log("later");
  promise.catch(() => {});
}

// The module awaits the result, as if for the work of the thread.
async function joinAndWait() {
  new Thread(failLater).join();
  for (let turns = 0; turns < 20; turns++) await Bun.sleep(1);
  process.exit(0);
}

async function startAndWait(start) {
  start();
  await Atomics.waitAsync({ isDone: false }, "isDone", false, 20_000).value;
  console.log("it has waited in vain");
}

function joinWhatAnotherThreadRejects(make) {
  const counts = { reports: 0, ready: 0 };
  process.on("unhandledRejection", () => Atomics.add(counts, "reports", 1));
  process.on("exit", () => console.log(counts.reports));
  const together = () => {
    for (Atomics.add(counts, "ready", 1); Atomics.load(counts, "ready") < 2;);
  };
  const [hasRejected, promises] = [new Latch(), []];
  new Thread(() => {
    for (const { promise, reject } of make()) (promises.push(promise), reject(error));
    hasRejected.open();
    together();
  });
  hasRejected.wait();
  setImmediate(() => {
    for (const promise of promises) new Thread(() => promise).join();
    together();
  });
}
const manyPromises = () => Array.from({ length: 2000 }, () => Promise.withResolvers());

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
  async "it has a server"() {
    await new Thread(async () => {
      Bun.serve({ port: 0, fetch: () => new Response() });
      await Bun.sleep(1);
      produce();
    }).asyncJoin();
  },
  "it has an interval, and is joined after it has failed"() {
    failedThread(() => (setInterval(() => {}, 10), produce())).join();
  },
  async "it waits for the main thread's input"() {
    const hasInput = new Latch();
    const hasBeenReported = Promise.withResolvers();
    process.on("uncaughtException", hasBeenReported.resolve);
    // None of these is warned of.
    const handled = Promise.withResolvers();
    failedThread(() => (hasInput.asyncWait(), handled.promise));
    handled.promise.catch(() => {});
    handled.reject(error);
    new Thread(() => (hasInput.asyncWait(), fail()));
    await hasBeenReported.promise;
    join(failedThread());

    const joined = new Thread(() => (hasInput.asyncWait(), produce())).asyncJoin();
    await Bun.stdin.text();
    hasInput.open();
    console.log(await joined.catch(String));
  },
  "a slow beforeExit listener after a join"() {
    join(failedThread());
    process.on("beforeExit", () => (console.log("beforeExit"), Bun.sleepSync(400)));
  },
  async "a slow beforeExit listener after an early asyncJoin"() {
    const isJoined = new Latch();
    const joined = new Thread(() => (isJoined.wait(), fail())).asyncJoin();
    isJoined.open();
    console.log("join", await joined.catch(nameOf));
    process.on("beforeExit", () => (console.log("beforeExit"), Bun.sleepSync(400)));
  },
  "an earlier thread computes": () =>
    joinInOrder(() => {
      for (const end = performance.now() + aWhile; performance.now() < end;);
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
  "rejected during a join"() {
    listen();
    const { promise, reject } = Promise.withResolvers();
    new Thread(() => (setImmediate(() => new Thread(reject, error)), promise)).join();
  },
  "a listener for rejections queues a job"() {
    const [job, waitsFor] = process.argv.slice(3);
    new Thread(() => {
      const mayEnd = new Latch();
      const timer = waitsFor === "a timer" && setTimeout(fail, 2 ** 30);
      const server = waitsFor === "a server" && Bun.serve({ port: 0, fetch: fail });
      if (waitsFor === "asyncJoin()") new Thread(() => mayEnd.wait()).asyncJoin();
      // Many times, because any wakeup of the loop also runs the job.
      let left = 100;
      function next() {
        if (left--) return void setImmediate(() => void Promise.reject(error));
        console.log("done");
        clearTimeout(timer);
        if (server) server.stop();
        mayEnd.open();
      }
      const awaits = async () => (await null, next());
      const listeners = { "awaits": awaits, "calls nextTick()": () => process.nextTick(next), "throws": fail };
      process.on("unhandledRejection", listeners[job]);
      if (job === "throws") process.on("uncaughtException", awaits);
      next();
    });
  },
  "the main thread joins": () => joinAndHandleLate(failLater),
  "a thread joins": () => new Thread(joinAndHandleLate, failLater),
  "a joiner returns it": () => joinAndHandleLate(() => new Thread(failLater).join()),
  "the thread that rejected it is still in its turn"() {
    const [hasRejected, mayGoOn] = [new Latch(), new Latch()];
    const joiner = new Thread(() => {
      listenOnJoiner();
      new Thread(() => {
        const { promise, reject } = Promise.withResolvers();
        new Thread(() => (reject(error), hasRejected.open(), mayGoOn.wait()));
        hasRejected.wait();
        return promise;
      }).join();
    });
    joiner.join();
    mayGoOn.open();
  },
  async "joined and handled in time"() {
    listenOnJoiner();
    await new Thread(failLater).join().catch(thrown => console.log("catch", nameOf(thrown)));
  },
  async "joined before another thread gets busy"() {
    new Thread(failLater).join();
    const hasStarted = new Latch();
    new Thread(() => {
      for (hasStarted.open(); ;);
    });
    hasStarted.wait();
    for (let turns = 0; turns < 20; turns++) await Bun.sleep(1);
    process.exit(2);
  },
  "awaited: joins": joinAndWait,
  "awaited: joins, and a listener throws"() {
    process.on("unhandledRejection", fail);
    return joinAndWait();
  },
  "awaited: nobody joins": () => startAndWait(() => new Thread(fail)),
  "awaited: nobody joins, async": () => startAndWait(() => new Thread(failLater)),
  "awaited: nobody joins, nested": () => startAndWait(() => new Thread(() => void new Thread(fail))),
  "awaited: drops asyncJoin()": () => startAndWait(() => new Thread(fail).asyncJoin()),
  "awaited: drops asyncJoin(), async": () => startAndWait(() => new Thread(failLater).asyncJoin()),
  "awaited: drops asyncJoin().then()": () =>
    startAndWait(() => new Thread(() => Promise.reject(new Error(error.message))).asyncJoin().then(() => {})),
  async "awaited: a listener hears it"() {
    await new Promise(resolve => (listen(resolve), new Thread(fail)));
    await turn();
    console.log("goes on");
  },
  "drops asyncJoin()": () => new Thread(failLater).asyncJoin(),
  "a Worker drops asyncJoin()": () => startWorker("drops asyncJoin()"),
  async "joins and goes on"() {
    new Thread(failLater).join();
    new Thread(() => (Atomics.wait({ isDone: false }, "isDone", false, 20_000), process.exit(2)));
    for (let turns = 0; turns < 20; turns++) await Bun.sleep(1);
    console.log("goes on");
    process.exit(0);
  },
  "joins in a timer": () => setTimeout(() => void new Thread(failLater).join()),
  "joins before its exit": () => process.once("beforeExit", () => void new Thread(failLater).join()),
  "a Worker joins before its exit": () => startWorker("joins before its exit"),
  "a Worker joins in a timer": () => startWorker("joins in a timer"),
  "a Worker joins in a top-level await": () => startWorker("awaited: joins"),
  "two threads report at once": () => joinWhatAnotherThreadRejects(manyPromises),
  "two threads report what the main thread made"(promises = manyPromises()) {
    joinWhatAnotherThreadRejects(() => promises);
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

  "finalizers throw while the process exits"() {
    const state = { calls: 0, turnsOfNeighbor: 0 };
    const isReady = new Latch();
    let objects;
    new Thread(() => {
      objects = Array.from({ length: 50 }, () => ({}));
      const registries = objects.map(object => {
        const registry = new FinalizationRegistry(() => (Atomics.add(state, "calls", 1), fail()));
        registry.register(object);
        return registry;
      });
      setTimeout(() => registries, 1e8);
      isReady.open();
    });
    isReady.wait();
    new Thread(() => {
      for (; ; Bun.sleepSync(1)) Atomics.add(state, "turnsOfNeighbor", 1);
    });
    while (!Atomics.load(state, "turnsOfNeighbor")) Bun.sleepSync(1);
    process.on("exit", () => {
      objects.fill();
      Bun.gc(true);
      while (!Atomics.load(state, "calls")) Bun.sleepSync(1);
      // The thread that has failed and its neighbor take turns on one native thread.
      for (const last = Atomics.load(state, "turnsOfNeighbor") + 50; Atomics.load(state, "turnsOfNeighbor") < last;)
        Bun.sleepSync(1);
      console.log(Atomics.load(state, "calls"));
    });
    process.exit(0);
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

const name = isMainThread ? process.argv[2] : workerData;
if (name.startsWith("awaited")) await scenarios[name]();
else scenarios[name]();
