import { generateHeapSnapshotForDebugging, heapStats, profile } from "bun:jsc";
import assert from "node:assert";
import { Session } from "node:inspector/promises";
import { isMainThread, parentPort, Worker } from "node:worker_threads";

declare module "bun:jsc" {
  function generateHeapSnapshotForDebugging(): unknown;
}

const MB = 1024 * 1024;

function inParallel<T>(count: number, fn: (index: number) => T): T[] {
  return Array.from({ length: count }, (_, i) => new Thread(fn, i)).map(thread => thread.join());
}

function whileOthersAllocate<T>(fn: () => T): T {
  const state = { stop: false };
  const others = [0, 1].map(
    () =>
      new Thread(() => {
        let last: unknown;
        for (let i = 0; !Atomics.load(state, "stop"); i++) last = [new Headers({ i: `${i}` }), new URL(`a:${i}`)];
        return last;
      }),
  );
  try {
    return fn();
  } finally {
    Atomics.store(state, "stop", true);
    for (const thread of others) thread.join();
  }
}

// If `fn` and Bun.gc() wait for each other, each round takes three seconds.
async function whileAnotherCollects(rounds: number, fn: () => unknown) {
  async function time() {
    const start = performance.now();
    await fn();
    return performance.now() - start;
  }
  const limit = (await time()) + 2500;
  const state = { stop: false, collections: 0 };
  const thread = new Thread(() => {
    while (!Atomics.load(state, "stop")) {
      Atomics.add(state, "collections", 1);
      Bun.gc(true);
    }
  });
  try {
    for (let i = 0, slow = 0; i < rounds; i++) {
      for (const seen = Atomics.load(state, "collections"); Atomics.load(state, "collections") === seen;);
      const elapsed = await time();
      if (elapsed > limit) assert(++slow < 3, `Stalled for ${elapsed} ms`);
    }
  } finally {
    Atomics.store(state, "stop", true);
    thread.join();
  }
}

class Kept {}

const cases: Record<string, () => unknown> = {
  "statistics count the objects of every thread"() {
    const kept = inParallel(3, () => Array.from({ length: 1000 }, (_, i) => [new Date(i), new Array(500).fill(i)]));
    Bun.gc(true);
    // One more than before, so that one of them has a heap that has never been collected.
    const barrier = { arrived: 0 };
    const read = () => [heapStats(), process.memoryUsage()] as const;
    const results = inParallel(4, () => {
      Atomics.add(barrier, "arrived", 1);
      while (Atomics.load(barrier, "arrived") < 4) Atomics.wait(barrier, "arrived", barrier.arrived, 1);
      return read();
    });
    for (const [stats, usage] of [read(), ...results]) {
      assert(stats.objectTypeCounts.Date >= kept.flat().length);
      for (const size of [stats.heapSize, stats.heapCapacity, usage.heapUsed, usage.heapTotal]) assert(size > 11 * MB);
    }
  },

  async "statistics count the protected objects of every thread"() {
    const before = heapStats().protectedObjectCount;
    const state = { step: "new" };
    const thread = new Thread(() => {
      const timers = Array.from({ length: 500 }, () => setTimeout(() => {}, 1e6));
      Atomics.store(state, "step", "armed");
      while (Atomics.load(state, "step") !== "counted");
      for (const timer of timers) clearTimeout(timer);
    });
    while (Atomics.load(state, "step") !== "armed");
    const { protectedObjectCount, protectedObjectTypeCounts } = heapStats();
    Atomics.store(state, "step", "counted");
    await thread.asyncJoin();
    assert.equal(protectedObjectTypeCounts.Timeout, 500);
    assert(protectedObjectCount >= before + 500);
  },

  "heap snapshots have the objects of every thread"() {
    const kept = inParallel(3, () => Array.from({ length: 100 }, () => new Kept())).flat();
    const count = () => {
      const { snapshot, nodes, strings } = JSON.parse(Bun.generateHeapSnapshot("v8"));
      const { node_fields, node_types } = snapshot.meta;
      let result = 0;
      for (let i = 0; i < nodes.length; i += node_fields.length)
        if (node_types[0][nodes[i]] === "object" && strings[nodes[i + 1]] === "Kept") result++;
      return result;
    };
    whileOthersAllocate(() => {
      assert(new Thread(count).join() >= kept.length);
      assert(count() >= kept.length);
      assert(new Thread(() => Bun.generateHeapSnapshot()).join().nodeClassNames.includes("Kept"));
    });
  },

  "threads take heap snapshots for debugging at once"() {
    const barrier = { arrived: 0 };
    inParallel(3, () => {
      for (let round = 1; round <= 3; round++) {
        Atomics.add(barrier, "arrived", 1);
        while (Atomics.load(barrier, "arrived") < 3 * round);
        assert.equal((generateHeapSnapshotForDebugging() as any).type, "GCDebugging");
      }
    });
  },

  async "a thread that waits in its event loop frees its dead objects"() {
    const holder: unknown[] = [];
    const lock = new Lock();
    const release = await lock.asyncHold();
    const state = { filled: false };
    Bun.gc(true);
    const before = process.memoryUsage().heapTotal;
    const thread = new Thread(() => {
      for (let i = 0; i < 8000; i++) holder.push(new Array(500).fill(i));
      Atomics.store(state, "filled", true);
      Atomics.notify(state, "filled");
      return lock.asyncHold(() => {});
    });
    Atomics.wait(state, "filled", false);
    assert(process.memoryUsage().heapTotal > before + 24 * MB);
    // Twice, in case it was not asleep the first time.
    for (let round = 0; round < 2; round++) {
      const limit = process.memoryUsage().heapTotal - 10 * MB;
      holder.length -= 4000;
      Bun.gc(true);
      if (process.argv[3] === "keeps dead cells") Bun.gc(true);
      while (process.memoryUsage().heapTotal > limit) Bun.sleepSync(10);
      Bun.sleepSync(round ? 0 : 200);
    }
    release();
    await thread.asyncJoin();
  },

  async "threads collect while the main thread waits in its event loop"() {
    const thread = new Thread(async () => {
      const refs = Array.from({ length: 100 }, () => new WeakRef({}));
      await new Promise(setImmediate);
      Bun.gc(true);
      return refs.filter(ref => ref.deref()).length;
    });
    assert((await thread.asyncJoin()) < 10);
  },

  "an error keeps its stack when its function has been collected"() {
    const errors = inParallel(3, index =>
      Array.from(
        { length: 20 },
        (_, i) => new Function(`return function gone${index}_${i}() { return [new Error] }`)()()[0],
      ),
    );
    whileOthersAllocate(() => Bun.gc(true));
    errors.forEach((list, index) => list.forEach((error, i) => assert(error.stack.includes(`gone${index}_${i}`))));
  },

  async "the callbacks for one thread's heap run in collections that another conducts"() {
    // Nothing here asks for a collection.
    async function work(index: number) {
      let finalized = 0;
      const registry = new FinalizationRegistry(() => finalized++);
      const errors: Error[] = [];
      while (finalized < 20) {
        errors.push(new Function(`return function gone${index}() { return [new Error] }`)()()[0]);
        registry.register(AbortSignal.any([new AbortController().signal]), 0);
        const texts = Array.from({ length: 2000 }, (_, i) => JSON.parse(`{"text":"t${i & 63}","list":[${i}]}`).text);
        assert(texts.every((text, i) => text === `t${i & 63}`));
        await new Promise(resolve => setImmediate(resolve));
      }
      assert(errors.every(error => error.stack!.includes(`gone${index}`)));
      return registry;
    }
    await Promise.all([...[1, 2, 3].map(index => new Thread(work, index).asyncJoin()), work(0)]);
  },

  "the sampling profiler sees a function that another thread has made"() {
    const spin = new Thread(() => {
      return function spinHere() {
        let last: unknown;
        for (let i = 0; i < 50_000; i++) last = { i };
        return last;
      };
    }).join();
    const sample = () => {
      while (!profile(spin, 100).functions.includes("spinHere"));
    };
    whileOthersAllocate(() => {
      sample();
      new Thread(sample).join();
    });
  },

  async "a heap snapshot for debugging does not wait for another thread's Bun.gc() to give up"() {
    await whileAnotherCollects(10, () => assert.equal((generateHeapSnapshotForDebugging() as any).type, "GCDebugging"));
  },

  async "profilers do not wait for another thread's Bun.gc() to give up"() {
    function spin() {
      for (const end = performance.now() + 5; performance.now() < end;);
    }
    await whileAnotherCollects(20, () => profile(spin, 100));
    const session = new Session();
    session.connect();
    await session.post("Profiler.enable");
    await session.post("Profiler.setSamplingInterval", { interval: 100 });
    await whileAnotherCollects(20, async () => {
      await session.post("Profiler.start");
      spin();
      assert((await session.post("Profiler.stop")).profile.nodes.length);
    });
  },

  async "precise coverage has a script that only another thread has run"() {
    const session = new Session();
    session.connect();
    await session.post("Profiler.enable");
    await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
    const covered = new Thread(() => {
      const fn = require("node:vm").runInThisContext("(function covered() {})", { filename: "/covered.js" });
      fn();
      return fn;
    }).join();
    const { result } = await session.post("Profiler.takePreciseCoverage");
    assert(result.some(script => script.url.endsWith(`/${covered.name}.js`)));
  },

  async "Workers end while their threads collect"() {
    await Promise.all(
      [0, 1].map(async () => {
        const worker = new Worker(import.meta.filename);
        await new Promise((resolve, reject) => worker.once("message", resolve).once("error", reject));
        await worker.terminate();
      }),
    );
  },
};

if (isMainThread) {
  await cases[process.argv[2]]();
  console.log("ok");
} else {
  whileOthersAllocate(() => {
    const collector = new Thread(() => {
      for (;;) Bun.gc(true);
    });
    Bun.gc(true);
    parentPort!.postMessage("running");
    collector.join();
  });
}
