import assert from "node:assert";
import { getCallSites } from "node:util";
import { runInNewContext } from "node:vm";

const state = { step: 0 };
const go = step => (Atomics.store(state, "step", step), Atomics.notify(state, "step"));
// Atomics.wait() and join() would pass this thread's copies on.
function poll(isDone) {
  for (const deadline = performance.now() + 60_000; !isDone(); Bun.sleepSync(1))
    if (performance.now() > deadline) assert.fail("timed out");
}
const until = step => poll(() => Atomics.load(state, "step") >= step);
// Starts the Thread now. It calls `run` when the result is called.
function onAnotherThread(step, run) {
  const box = { outcome: null };
  new Thread(() => {
    until(step);
    try {
      Atomics.store(box, "outcome", { value: run() });
    } catch (error) {
      Atomics.store(box, "outcome", { error });
    }
  });
  return () => {
    (go(step), poll(() => Atomics.load(box, "outcome")));
    assert.ifError(box.outcome.error);
    return box.outcome.value;
  };
}
const start = run => new Thread(run).asyncJoin();

const original = Error.prepareStackTrace;
const toFrames = (_, frames) => frames;
// Async frames can come on top of the limit.
const toCount = (_, frames) => frames.filter(frame => !frame.isAsync()).length;
const nextTurn = () => new Promise(setImmediate);

function below(depth, run) {
  const result = depth ? below(depth - 1, run) : run();
  return result;
}

// Both what JavaScript reads and what an error gets.
function has(limit, hook = original) {
  assert.strictEqual(Error.stackTraceLimit, limit);
  assert.strictEqual(Error.prepareStackTrace, hook);
  const capture = target => (Error.captureStackTrace(target), target);
  for (const make of [() => new TypeError("a"), () => capture({})]) {
    const { stack } = below(30, make);
    assert.strictEqual(typeof stack, hook === toFrames ? "object" : hook === toCount ? "number" : "string");
    if (hook === original) assert.strictEqual(stack.match(/^ +at (?!async )/gm).length, limit);
    else assert.strictEqual(hook === toFrames ? toCount(null, stack) : stack, limit);
  }
}

function comesToHave(limit) {
  poll(() => below(30, () => new Error()).stack === limit);
  has(limit, toCount);
}

async function allHave(limit, hook) {
  has(limit, hook);
  await start(() => has(limit, hook));
}

function assign(limit, hook) {
  Error.stackTraceLimit = limit;
  Error.prepareStackTrace = hook;
}

function swap(limit, hook, meanwhile, set = assign) {
  const { stackTraceLimit, prepareStackTrace } = Error;
  set(limit, hook);
  meanwhile();
  has(limit, hook);
  set(stackTraceLimit, prepareStackTrace);
}

// The second saves while the first has replaced, and is the last to restore. Like depd, both use the same hook.
const first = set => swap(3, toFrames, () => (go(1), until(2)), set) ?? go(3);
const second = set => (until(1), has(10), swap(4, toFrames, () => (go(2), until(3)), set), has(10));

async function overlap(set) {
  state.step = 0;
  await Promise.all([start(() => first(set)), start(() => second(set))]);
  await allHave(10);
}

const cases = {
  "two Threads swap": overlap,

  async "the main thread swaps too"() {
    for (const [ofMain, ofThread] of [
      [first, second],
      [second, first],
    ]) {
      state.step = 0;
      const thread = start(ofThread);
      ofMain();
      await thread;
      await allHave(10);
    }
  },

  async "other ways to store"() {
    const both = set => (limit, hook) => (set("stackTraceLimit", limit), set("prepareStackTrace", hook));
    const alias = new Error().constructor;
    await overlap(both((key, value) => (alias[key] = value)));
    await overlap(both((key, value) => Reflect.set(Error, key, value)));
    await overlap(both((key, value) => Object.assign(Error, { [key]: value })));
    await overlap(both((key, value) => Object.defineProperty(Error, key, { value })));
    await overlap(
      both((key, value) =>
        Object.defineProperty(Error, key, { ...Object.getOwnPropertyDescriptor(Error, key), value }),
      ),
    );
  },

  async "nested swaps in a loop, on all threads"() {
    const repeat = limit => {
      for (let i = 0; i < 200; i++) {
        swap(limit, toFrames, () => swap(10, i % 2 ? toFrames : original, () => swap(2, toCount, () => {})));
        Error.stackTraceLimit += 6;
        Error.stackTraceLimit -= 6;
        has(10);
      }
    };
    const threads = [3, 4, 5].map(limit => start(() => repeat(limit)));
    repeat(6);
    await Promise.all(threads);
    await allHave(10);
  },

  async "what a Thread leaves is everybody's once it has been joined"() {
    new Thread(assign, 20, toCount).join();
    has(20, toCount);
    await start(() => (new Thread(assign, 21, toFrames).join(), has(21, toFrames)));
    assert.throws(() => new Thread(() => (assign(22, original), assert.fail())).join(), { code: "ERR_ASSERTION" });
    await allHave(22);
  },

  async "what is left is everybody's after each turn"() {
    const write = async () => {
      for (let i = 1; i <= 3; i++) (assign(20 + i, toCount), await nextTurn(), go(2 * i - 1), until(2 * i));
    };
    const read = async () => {
      for (let i = 1; i <= 3; i++) (until(2 * i - 1), has(20 + i, toCount), go(2 * i), await nextTurn());
    };
    await Promise.all([start(read), write()]);
    state.step = 0;
    await Promise.all([start(write), read()]);
  },

  async "a new Thread has what its starter has stored"() {
    assign(20, toCount);
    new Thread(() => (has(20, toCount), assign(21, toFrames), new Thread(has, 21, toFrames).join())).join();
    has(21, toFrames);
  },

  async "a restore does not undo what another thread has installed"() {
    for (const limit of [3, 10]) {
      for (let place = 0; place < 4; place++) {
        state.step = 0;
        assign(10, original);
        const at = here => here === place && (go(1), until(2));
        const thread = start(() => {
          const { stackTraceLimit, prepareStackTrace } = Error;
          (at(0), has(10));
          (assign(limit, toFrames), at(1), has(limit, toFrames));
          (assign(10, original), at(2), has(10));
          (assign(limit, toFrames), at(3), has(limit, toFrames));
          assign(new Float64Array([stackTraceLimit])[0], prepareStackTrace);
          has(10);
        });
        (until(1), assign(20, toCount), await nextTurn(), go(2));
        await thread;
        await allHave(20, toCount);
      }
    }
  },

  async "a wait that does not block does not pass a swap on"() {
    const array = new Int32Array(new SharedArrayBuffer(4));
    const finished = new Thread(() => {});
    finished.join();
    for (const wait of [
      () => Atomics.wait(array, 0, 1),
      () => Atomics.wait(array, 0, 0, 0),
      () => Atomics.wait({ a: 0 }, "a", 1),
      () => Atomics.wait({ a: 0 }, "a", 0, 0),
      () => finished.join(),
    ])
      await overlap((limit, hook) => (wait(), assign(limit, hook), wait()));
  },

  async "a restore after join() undoes what the Thread has left"() {
    for (const hasFinished of [false, true]) {
      state.step = 0;
      const thread = new Thread(() => (until(1), assign(3, toFrames)));
      const finish = onAnotherThread(1, () => thread.join());
      (has(10), assert.throws(() => assert.strictEqual(1, 2)));
      hasFinished ? finish() : go(1);
      (thread.join(), has(3, toFrames), assign(10, original));
      (finish(), await nextTurn(), await allHave(10));
    }
  },

  async "a thread that has swapped sees a later setting after a wait"() {
    const flag = { isSet: 0 };
    const thread = start(() => (swap(3, toFrames, () => {}), go(1), Atomics.wait(flag, "isSet", 0), has(20, toCount)));
    (until(1), assign(20, toCount), await nextTurn(), Atomics.store(flag, "isSet", 1), Atomics.notify(flag, "isSet"));
    await thread;
  },

  async "join() passes on a store that follows a read"() {
    assign(10, toFrames);
    const thread = new Thread(() => (comesToHave(15), assign(20, original)));
    Error.stackTraceLimit += 5;
    if (Error.prepareStackTrace === toFrames) Error.prepareStackTrace = toCount;
    (thread.join(), await allHave(20));
  },

  async "a wait that does not block catches up"() {
    const array = new Int32Array(new SharedArrayBuffer(4));
    for (const wait of [() => Atomics.wait(array, 0, 1), () => Atomics.wait({ a: 0 }, "a", 0, 0)]) {
      state.step = 0;
      const store = onAnotherThread(1, () => new Thread(assign, 3, toFrames).join());
      (has(10), (Error.stackTraceLimit = 20), store(), wait(), has(20, toFrames));
      (assign(10, original), await nextTurn(), await allHave(10));
    }
  },

  async "a thread pins the hook that it has read"() {
    const store = onAnotherThread(1, () => new Thread(assign, 10, toFrames).join());
    (has(10), store(), Object.defineProperty(Error, "prepareStackTrace", { value: original, writable: false }));
    await allHave(10);
  },

  async "a thread freezes what it has stored"() {
    const thread = start(() => (has(10), go(1), until(2), assign(10, original), void Object.freeze(Error)));
    (until(1), assign(20, toCount), await nextTurn(), go(2));
    (await thread, await allHave(10));
  },

  "a descriptor restores the hook"() {
    const descriptor = Object.getOwnPropertyDescriptor(Error, "prepareStackTrace");
    (Object.defineProperty(Error, "prepareStackTrace", { enumerable: true }), assign(10, toFrames));
    (Object.defineProperty(Error, "prepareStackTrace", descriptor), has(10));
    assign(10, toFrames);
    (Object.defineProperty(Error, "prepareStackTrace", { ...descriptor, enumerable: true }), has(10));
  },

  async "a thread that has only read them freezes the latest settings"() {
    const thread = start(() => (has(10), go(1), until(2), Object.freeze(Error), has(20, toCount)));
    (until(1), assign(20, toCount), await nextTurn(), go(2));
    (await thread, await allHave(20, toCount));
  },

  async "a wait passes a restore on"() {
    const [lock, condition, array] = [new Lock(), new Condition(), new Int32Array(new SharedArrayBuffer(4))];
    const flag = { isSet: 0 };
    const waits = [
      () => Atomics.wait(flag, "isSet", 0),
      () => Atomics.wait(array, 0, 0),
      () => Atomics.wait(flag, "isSet", 0, 1e6),
      () => Atomics.wait(array, 0, 0, 1e6),
      () =>
        lock.hold(() => {
          while (!flag.isSet) condition.wait(lock);
        }),
      reader => reader.join(),
    ];
    async function check(wait) {
      state.step = flag.isSet = array[0] = 0;
      assign(3, toCount);
      const reader = new Thread(() => {
        try {
          (until(1), comesToHave(10), new Thread(assign, 11, toCount).join());
        } finally {
          lock.hold(() => (Atomics.store(flag, "isSet", 1), condition.notify()));
          (Atomics.notify(flag, "isSet"), Atomics.store(array, 0, 1), Atomics.notify(array, 0));
        }
      });
      (await nextTurn(), assign(10, toCount), go(1), wait(reader), has(11, toCount));
      await reader.asyncJoin();
    }
    for (const wait of waits) (await check(wait), await start(() => check(wait)));
  },

  async "waiting for a Lock does not pass a swap on"() {
    const lock = new Lock();
    async function check() {
      state.step = 0;
      const holder = start(() =>
        lock.hold(() => {
          (go(1), until(2));
          for (let i = 0; i < 10; i++) (Atomics.wait(state, "step", 2, 1), has(10));
        }),
      );
      (until(1), assign(3, toFrames), go(2));
      lock.hold(() => has(3, toFrames));
      (assign(10, original), await holder);
    }
    (await check(), await start(check));
  },

  async "a store that is passed on after Error has been frozen has no effect"() {
    const thread = start(() => (assign(3, toFrames), go(1), until(2), has(20, toCount)));
    (until(1), assign(20, toCount), Object.freeze(Error), await nextTurn(), go(2));
    (await thread, await allHave(20, toCount));
  },

  async "a change of attributes loses no store"() {
    const hide = { stackTraceLimit: { enumerable: false }, prepareStackTrace: { enumerable: true } };
    const thread = start(() => (has(10), go(1), until(2), void Object.defineProperties(Error, hide)));
    (until(1), assign(24, toFrames), await nextTurn(), go(2), await thread, await allHave(24, toFrames));
    assert.deepStrictEqual(Object.keys(Error), ["prepareStackTrace"]);

    const seal = onAnotherThread(3, () => Object.seal(Error));
    (assign(25, toCount), seal(), await allHave(25, toCount));
    assert.ok(Object.isSealed(Error));
    (assign(10, original), await overlap());
  },

  async "a hook is kept alive"() {
    const install = text => void (Error.prepareStackTrace = () => text);
    const check = text => (Bun.gc(true), assert.strictEqual(new Error().stack, text));
    await start(() => (install("a"), check("a")));
    (check("a"), install("b"), check("b"));
    await start(() => check("b"));
    const hook = await start(() => (install("c"), new WeakRef(Error.prepareStackTrace)));
    (await nextTurn(), Bun.gc(true), assert.ok(hook.deref()), check("c"));
  },

  async "built-in modules do not pass a swap on"() {
    const thread = start(second);
    swap(3, toFrames, () => {
      assert.ok(getCallSites().length);
      assert.throws(() => assert.strictEqual(1, 2), { code: "ERR_ASSERTION" });
      process.getBuiltinModule("node:zlib");
      (go(1), until(2));
    });
    (go(3), await thread);
  },

  async "a limit that has been deleted or redefined is an ordinary property"() {
    for (let i = 0; i < 100; i++) assign(10, original);
    await start(() => delete Error.stackTraceLimit);
    assert.strictEqual("stackTraceLimit" in Error, false);
    assign(5, original);
    await allHave(5);
    await start(() => void Object.defineProperty(Error, "stackTraceLimit", { value: 6, writable: false }));
    await allHave(6);
  },

  async "another thread freezes Error"() {
    for (let i = 0; i < 100; i++) assign(10, original);
    await start(() => void Object.freeze(Error));
    assert.throws(() => assign(5, original), TypeError);
    await allHave(10);
  },

  async "a store to another receiver is not a setting"() {
    const store = (target, limit) => void (target.stackTraceLimit = limit);
    class Derived extends Error {
      static store(limit) {
        super.stackTraceLimit = limit;
      }
    }
    await start(() => {
      for (let i = 0; i < 100; i++) {
        store(Error, 10);
        for (const heir of [Object.create(Error), class extends Error {}]) {
          store(heir, 1);
          assert.ok(Object.hasOwn(heir, "stackTraceLimit"));
        }
        (Reflect.set(Error, "stackTraceLimit", 2, {}), Derived.store(2), has(10));
        (store(new Proxy(Error, {}), 3), has(3));
      }
    });
    await allHave(3);
  },

  "Atomics operations throw"() {
    for (const key of ["stackTraceLimit", "prepareStackTrace"]) {
      assert.throws(() => Atomics.load(Error, key), TypeError);
      assert.throws(() => Atomics.store(Error, key, 1), TypeError);
    }
    has(10);
  },

  async "a listener for unhandled rejections has a turn of its own"() {
    const look = onAnotherThread(1, () => has(23, toCount));
    await new Promise(resolve => {
      process.once("unhandledRejection", () => {
        assign(23, toCount);
        setImmediate(() => resolve(look()));
      });
      setTimeout(() => void Promise.reject(), 1);
    });
  },

  "there are copies for eight realms"() {
    const all = [Error, ...Array.from({ length: 11 }, () => runInNewContext("Error"))];
    const [eight, nine] = [1, 2].map(step =>
      onAnotherThread(step, () => all.filter(it => it.stackTraceLimit !== 10).length),
    );
    for (const it of all.slice(0, 7)) it.stackTraceLimit = 3;
    for (const it of all.slice(9)) assert.strictEqual(it.stackTraceLimit, 10);
    all[7].stackTraceLimit = 3;
    assert.strictEqual(eight(), 0);
    all[8].stackTraceLimit = 3;
    assert.strictEqual(nine(), 1);
  },

  async "each realm has its own limit"() {
    const Other = runInNewContext("Error");
    await start(() => void (Other.stackTraceLimit = 2));
    assert.strictEqual(below(30, () => new Other("a")).stack.split("\n").length, 3);
    Other.stackTraceLimit = 4;
    assert.strictEqual(new Thread(() => Other.stackTraceLimit).join(), 4);
    await allHave(10);
  },

  async "many realms in one turn"() {
    const thread = start(() => (until(1), has(10), go(2), until(3), others.map(it => it.stackTraceLimit)));
    const limits = Array.from({ length: 20 }, (_, i) => i);
    const others = limits.map(() => runInNewContext("Error", {}, { microtaskMode: "afterEvaluate" }));
    swap(3, toFrames, () => (others.forEach((it, i) => (it.stackTraceLimit = i)), go(1), until(2)));
    assert.deepStrictEqual(
      others.map(it => it.stackTraceLimit),
      limits,
    );
    (await nextTurn(), go(3));
    assert.deepStrictEqual(await thread, limits);
  },

  async "a turn without microtasks"() {
    const write = limit => void setTimeout(assign, 1, limit, toCount);
    const read = comesToHave;
    await Promise.all([start(() => read(20)), write(20)]);
    await Promise.all([
      start(() => read(22)),
      setTimeout(queueMicrotask, 1, () => process.nextTick(assign, 22, toCount)),
    ]);
    await Promise.all([start(() => (write(21), Atomics.waitAsync(state, "step", 0).value)), (read(21), go(1))]);
  },

  async "a Thread that is started during a swap does not keep the value"() {
    assign(3, toFrames);
    const thread = start(async () => {
      (has(3, toFrames), swap(4, toCount, () => (go(1), until(2))));
      (await nextTurn(), has(10));
    });
    (until(1), assign(10, original), await nextTurn(), go(2));
    (await thread, await allHave(10));
  },

  "a swap to the old value after the start of a Thread"() {
    assign(5, toCount);
    const look = onAnotherThread(1, () => has(5, toCount));
    (assign(10, original), has(10), look(), assign(5, toCount));
  },

  async "the turn that ends last wins"() {
    const store = onAnotherThread(1, () => new Thread(assign, 21, toCount).join());
    (assign(20, toFrames), store(), has(20, toFrames));
    (await nextTurn(), await allHave(20, toFrames));
  },

  async "the start of a Thread refreshes the copy"() {
    (has(10), new Thread(assign, 20, toCount), comesToHave(20));
    (assign(10, original), swap(3, toFrames, () => {}));
    await allHave(10);
  },

  async "servers on all threads swap for each request"() {
    async function serve() {
      using server = Bun.serve({
        port: 0,
        fetch: () => (swap(2, toFrames, () => Bun.sleepSync(1)), has(10), new Response("ok")),
      });
      for (let i = 0; i < 20; i++) assert.strictEqual(await (await fetch(server.url)).text(), "ok");
    }
    await Promise.all([start(serve), start(serve), start(serve), serve()]);
    await allHave(10);
  },
};

// Under a top-level await the event loop has more microtask checkpoints.
Promise.resolve(cases[process.argv[2]]()).then(() => console.log("ok"));
