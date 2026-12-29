import { CFunction, JSCallback } from "bun:ffi";
import { noInline, numberOfDFGCompiles, profile } from "bun:jsc";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";

// The test turns concurrent compilation off and lowers the thresholds, so that these calls are enough for the last tier.
function optimize(func, ...args) {
  noInline(func);
  // A thread does not wait for another that is compiling the same function.
  const deadline = performance.now() + 30_000;
  let calls = 0;
  do {
    for (let i = 0; i < 2000; i++, calls++) func(...args);
  } while (!numberOfDFGCompiles(func) && performance.now() < deadline);
  const compiles = numberOfDFGCompiles(func);
  // It gives a million without the JIT.
  assert(compiles > 0 && compiles < 100, `${compiles} compilations of ${func}`);
  return calls;
}

async function onEachThread(func) {
  const threads = [1, 2].map(index => new Thread(() => func(index)).asyncJoin());
  await Promise.all([func(0), ...threads]);
}

const scenarios = {
  async "getters and methods still ask who owns an object"() {
    const listen = () => Bun.listen({ hostname: "127.0.0.1", port: 0, data: 1, socket: { data() {} } });
    using ofMain = listen();
    await new Thread(() => {
      using own = listen();
      for (const use of [
        listener => listener.data,
        listener => void (listener.data = 2),
        listener => listener.unref(),
      ]) {
        optimize(use, own);
        assert.throws(() => use(ofMain), ConcurrentAccessError);
      }
    }).asyncJoin();
    assert.equal(ofMain.data, 1);
  },

  async "getters, setters and methods still lock"() {
    const url = new URL("http://localhost/a");
    const params = new URLSearchParams();
    const paths = ["/a", "/" + Buffer.alloc(100, "b"), "/ccc"];
    const use = index => {
      url.pathname = paths[index];
      assert(paths.includes(url.pathname));
      params.append("a", "b");
    };
    const total = { calls: 0 };
    await onEachThread(index => {
      for (let i = 0; i < 5; i++) Atomics.add(total, "calls", optimize(use, index));
    });
    assert.equal(params.size, total.calls);
  },

  async "a getter is asked again in a loop"() {
    const spin = (signal, state) => {
      Atomics.store(state, "isSpinning", true);
      while (!signal.aborted);
    };
    const controller = new AbortController();
    const state = { isSpinning: false };
    const thread = new Thread(() => {
      optimize(spin, AbortSignal.abort(), { isSpinning: false });
      spin(controller.signal, state);
    });
    const poller = setInterval(() => state.isSpinning && controller.abort(), 1);
    await thread.asyncJoin().finally(() => clearInterval(poller));
  },

  async "each thread has its own context and the same clock"() {
    const storage = new AsyncLocalStorage();
    const clock = { last: 0.5 };
    const check = (index, thread) => {
      assert(storage.getStore() === index && Thread.current === thread);
      const last = Atomics.load(clock, "last");
      const now = performance.now();
      assert(now >= last);
      Atomics.store(clock, "last", now);
    };
    const enter = (index, thread) => storage.run(index, check, index, thread);
    await onEachThread(index => optimize(enter, index, Thread.current));
  },

  async "a native function calls back on its own thread"() {
    const signature = { args: ["i32"], returns: "i32" };
    const local = new ThreadLocal();
    const callback = new JSCallback(x => (x < 0 ? local.value.missing() : x + local.value), signature);
    const native = new CFunction({ ptr: callback.ptr, ...signature });
    const call = (x, expected) => assert.equal(native(x), expected);
    await onEachThread(index => {
      local.value = index;
      optimize(call, 10, 10 + index);
      assert.throws(() => call(-1), TypeError);
    });
  },

  async "the profiler names optimized functions that other threads run too"() {
    const state = { isDone: false };
    // It is in the heap of another thread, and so is its first code.
    const hot = new Thread(() => {
      const hot = function hot(turns) {
        let list = [];
        for (let i = 0; i < turns; i++) list = [i, list.length];
        return list;
      };
      optimize(hot, 10);
      return hot;
    }).join();
    const other = new Thread(() => {
      while (!Atomics.load(state, "isDone")) hot(1000);
    });
    try {
      optimize(hot, 10);
      const isOptimized = ({ frames: [top] }) => top?.name === "hot" && /DFG|FTL/.test(top.category);
      while (!profile(() => void hot(1e6), 100).stackTraces.traces.some(isOptimized));
    } finally {
      Atomics.store(state, "isDone", true);
    }
    await other.asyncJoin();
  },

  "a stack trace gives away no function behind hold() or next()"() {
    const found = new Set();
    Error.prepareStackTrace = (_, sites) => sites.forEach(site => found.add(site.getFunction()?.name));
    const run = new Function(
      "lock",
      "lock.hold(function callback() { (function* body() { new Error().stack; })().next(); })",
    );
    optimize(run, new Lock());
    const visible = new Set([undefined, "anonymous", "callback", "body", "hold", "next"]);
    assert.deepEqual([...found.difference(visible)], []);
  },
};

export const names = Object.keys(scenarios);

if (import.meta.main) {
  await scenarios[process.argv[2]]();
  console.log("done");
}
