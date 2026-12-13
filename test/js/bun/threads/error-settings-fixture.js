import assert from "node:assert";
import { getCallSites } from "node:util";
import { runInNewContext } from "node:vm";

const state = { step: 0 };
const go = step => (Atomics.store(state, "step", step), Atomics.notify(state, "step"));
function until(step) {
  for (let now; (now = Atomics.load(state, "step")) < step;) Atomics.wait(state, "step", now);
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

  async "a Thread that join() runs does not see the swap of its joiner"() {
    await start(() => {
      const child = new Thread(() => (until(1), has(10)));
      swap(3, toFrames, () => (go(1), child.join()));
    });
    await allHave(10);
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
    const thread = new Thread(() => (until(1), has(23, toCount)));
    await new Promise(resolve => {
      process.once("unhandledRejection", () => {
        assign(23, toCount);
        setImmediate(() => (go(1), resolve(thread.join())));
      });
      setTimeout(() => void Promise.reject(), 1);
    });
  },

  "there are copies for eight realms"() {
    const all = [Error, ...Array.from({ length: 8 }, () => runInNewContext("Error"))];
    const [eight, nine] = [1, 2].map(
      step => new Thread(() => (until(step), all.filter(it => it.stackTraceLimit !== 10).length)),
    );
    for (const it of all.slice(0, 8)) it.stackTraceLimit = 3;
    (go(1), assert.strictEqual(eight.join(), 0));
    all[8].stackTraceLimit = 3;
    (go(2), assert.strictEqual(nine.join(), 1));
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
    const read = limit => {
      const deadline = performance.now() + 30_000;
      while (below(30, () => new Error()).stack !== limit && performance.now() < deadline)
        Atomics.wait(state, "step", 0, 1);
      has(limit, toCount);
    };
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
    const thread = new Thread(() => (until(1), has(5, toCount)));
    (assign(10, original), has(10), go(1), thread.join(), assign(5, toCount));
  },

  async "the turn that ends last wins"() {
    const thread = new Thread(() => (until(1), assign(21, toCount)));
    (assign(20, toFrames), go(1), thread.join(), has(20, toFrames));
    (await nextTurn(), await allHave(20, toFrames));
  },

  async "the start of a Thread refreshes the copy"() {
    (has(10), new Thread(assign, 20, toCount).join());
    (assign(10, original), swap(3, toFrames, () => {}));
    await allHave(10);
  },

  async "servers on all threads swap for each request"() {
    async function serve() {
      using server = Bun.serve({
        port: 0,
        fetch: () => (swap(2, toFrames, () => Atomics.wait(state, "step", 0, 1)), has(10), new Response("ok")),
      });
      for (let i = 0; i < 20; i++) assert.strictEqual(await (await fetch(server.url)).text(), "ok");
    }
    await Promise.all([start(serve), start(serve), start(serve), serve()]);
    await allHave(10);
  },
};

// Under a top-level await the event loop has more microtask checkpoints.
Promise.resolve(cases[process.argv[2]]()).then(() => console.log("ok"));
