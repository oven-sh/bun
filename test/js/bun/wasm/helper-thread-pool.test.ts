import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, expectRssDeltaBelow, isASAN, isDebug, tempDir } from "harness";
import { join } from "node:path";

// JavaScriptCore has one pool of threads for the garbage collector and the WebAssembly compilers.
describe.concurrent("the pool of helper threads", () => {
  // The pool may run one thread, and one long function keeps it busy.
  test("a synchronous compile of a WebAssembly module does not wait for the helper pool", async () => {
    // A call that a release build validates in 40 ns takes a debug build 2800 ns.
    const calls = isDebug ? 150_000 : isASAN ? 1_000_000 : 3_500_000;
    const source = `
      const leb = n => { const r = []; do r.push((n & 127) | (n > 127 ? 128 : 0)); while ((n >>>= 7)); return r; };
      const section = (id, payload) => [id, ...leb(payload.length), ...payload];
      // Every function takes an i32 and returns one. The last function is the export "f".
      const head = count => [0, 97, 115, 109, 1, 0, 0, 0, ...section(1, [1, 96, 1, 127, 1, 127]), ...section(3, [...leb(count), ...new Array(count).fill(0)]), ...section(7, [1, 1, 102, 0, ...leb(count - 1)])];
      const adds = k => [0, 32, 0, 65, k, 106, 11];
      function moduleOf(count, bodyOf) {
        const code = [];
        for (let i = 0; i < count; i++) {
          const body = bodyOf(i);
          code.push(...leb(body.length), ...body);
        }
        return Uint8Array.from([...head(count), 10, ...leb(leb(count).length + code.length), ...leb(count), ...code]);
      }
      // One function that calls itself many times in a row: work for one thread, and for long.
      function moduleOfOneLongFunction(calls) {
        const bodyLength = 3 + 2 * calls + 1;
        const start = [...head(1), 10, ...leb(1 + leb(bodyLength).length + bodyLength), 1, ...leb(bodyLength), 0, 32, 0];
        const bytes = new Uint8Array(start.length + 2 * calls + 1);
        bytes.set(start, 0);
        for (let i = 0; i < calls; i++) bytes[start.length + 2 * i] = 16;
        bytes[bytes.length - 1] = 11;
        return bytes;
      }
      const empty = Uint8Array.from([0, 97, 115, 109, 1, 0, 0, 0]);
      const small = moduleOf(3, adds);
      // More bytes of functions than one thread takes at a time: this one is given to the pool too.
      const large = moduleOf(1200, i => adds(i % 60));
      const long = moduleOfOneLongFunction(${calls});
      (async () => {
        const times = [];
        // Again where this thread did not run for as long as the long compile took.
        for (let attempt = 0; attempt < 5; attempt++) {
          const start = performance.now();
          const longCompile = WebAssembly.compile(long);
          new WebAssembly.Module(empty);
          const isValid = WebAssembly.validate(small);
          const answer = new WebAssembly.Instance(new WebAssembly.Module(large)).exports.f(5);
          const behindSynchronous = performance.now();
          await longCompile;
          const behindLong = performance.now();
          times.push([behindSynchronous - start, behindLong - behindSynchronous]);
          if (behindSynchronous - start < behindLong - behindSynchronous) {
            console.log(JSON.stringify({ isValid, answer, throughBeforeTheLongCompile: true }));
            return;
          }
        }
        console.log(JSON.stringify({ throughBeforeTheLongCompile: false, times }));
      })();
    `;
    using dir = tempDir("wasm-helper-pool-synchronous-compile", { "main.cjs": source });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.cjs"],
      env: { ...bunEnv, BUN_JSC_helperThreadPoolTargetCapacity: "1" },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr: stderr.trim() }).toEqual({
      stdout: JSON.stringify({ isValid: true, answer: 5 + (1199 % 60), throughBeforeTheLongCompile: true }),
      stderr: "",
    });
    expect(exitCode).toBe(0);
  });

  // 150 compiles of 1 MB each. Kept, they are 300 MB.
  test("a WebAssembly module that is rejected keeps nothing", async () => {
    const source = `
      const leb = n => { const r = []; do r.push((n & 127) | (n > 127 ? 128 : 0)); while ((n >>>= 7)); return r; };
      // A custom section of 1 MB with the name "x", and behind it a type section with a result type that is none.
      const megabyte = 1024 * 1024;
      const start = [0, 97, 115, 109, 1, 0, 0, 0, 0, ...leb(megabyte + 2), 1, 120];
      const types = [1, 6, 1, 96, 1, 127, 1, 64];
      const bytes = new Uint8Array(start.length + megabyte + types.length);
      bytes.set(start, 0);
      bytes.set(types, start.length + megabyte);
      async function rejectedCompiles(count) {
        for (let i = 0; i < count; i++) {
          const error = await WebAssembly.compile(bytes).then(() => undefined, error => error);
          if (!(error instanceof WebAssembly.CompileError)) throw new Error("compile " + i + " of a module that does not parse: " + error);
        }
      }
      await rejectedCompiles(10);
      Bun.gc(true);
      const before = process.memoryUsage.rss();
      await rejectedCompiles(150);
      Bun.gc(true);
      console.log(JSON.stringify({ deltaMiB: Math.round((process.memoryUsage.rss() - before) / megabyte) }));
    `;
    using dir = tempDir("wasm-helper-pool-rejected-module", { "main.mjs": source });
    await expectRssDeltaBelow([join(String(dir), "main.mjs")], { release: 100, debug: 100 });
  });

  // Only the sleeping worker can end its collection, so that collection's marking helpers have nothing to do.
  test.skipIf(!isDebug && !isASAN)("a sleeping worker's collection gives the pool's threads back", async () => {
    const source = `
      const { Worker, isMainThread, parentPort, workerData } = require("node:worker_threads");
      const sleeps = 0, wakes = 1;
      const pool = () => $vm.helperThreadPoolStatistics();
      if (isMainThread) {
        const leb = n => { const r = []; do r.push((n & 127) | (n > 127 ? 128 : 0)); while ((n >>>= 7)); return r; };
        // Many functions, so that the compile is work for several threads.
        function moduleOfManyFunctions(functions, operations) {
          const body = [0, 32, 0];
          for (let i = 0; i < operations; i++) body.push(65, ...leb(i % 60), 106);
          body.push(11);
          const entry = Uint8Array.from([...leb(body.length), ...body]);
          const count = leb(functions);
          const section = (id, payload) => [id, ...leb(payload.length), ...payload];
          const head = [0, 97, 115, 109, 1, 0, 0, 0, ...section(1, [1, 96, 1, 127, 1, 127]), ...section(3, [...count, ...new Array(functions).fill(0)]), 10, ...leb(count.length + functions * entry.length), ...count];
          const bytes = new Uint8Array(head.length + functions * entry.length);
          bytes.set(head, 0);
          for (let i = 0, at = head.length; i < functions; i++, at += entry.length) bytes.set(entry, at);
          return bytes;
        }
        // A test that is out of time does not end its child.
        function waitUntil(isTrue, what) {
          for (const start = performance.now(); !isTrue(); Bun.sleepSync(1)) {
            if (performance.now() - start > 10000) throw new Error("never: " + what + ". The pool: " + JSON.stringify(pool()));
          }
        }

        const state = new Int32Array(new SharedArrayBuffer(8));
        const worker = new Worker(__filename, { workerData: state });
        const wasUnderWay = new Promise((resolve, reject) => { worker.once("message", resolve); worker.once("error", reject); });
        // Enough in the main heap for its collections to last until helpers come.
        globalThis.live = Array.from({ length: 30000 }, (_, i) => ({ i, a: [i] }));
        let result;
        try {
          waitUntil(() => Atomics.load(state, sleeps) === 1, "the worker asks for a collection and sleeps");
          // No collection of the main heap is under way behind Bun.gc(true): the helpers that the pool has are the worker's.
          Bun.gc(true);
          waitUntil(() => !pool().GC.running && !pool().GC.demand, "the helpers of the worker's collection give their threads back");

          const tasks = pool().GC.tasks;
          for (let collections = 0; pool().GC.tasks === tasks && collections < 100; collections++) Bun.gc(true);
          const bytes = moduleOfManyFunctions(300, 1500);
          for (let compiles = 0; pool().Wasm.peakRunning < 2 && compiles < 100; compiles++) new WebAssembly.Module(bytes);
          result = { capacity: pool().capacity, helpersCame: pool().GC.tasks > tasks, threadsThatCompiled: Math.min(pool().Wasm.peakRunning, 2) };
        } finally {
          Atomics.store(state, wakes, 1);
          Atomics.notify(state, wakes);
        }
        wasUnderWay.then(async wasUnderWay => {
          await worker.terminate();
          console.log(JSON.stringify({ ...result, wasUnderWay }));
        });
      } else {
        const keep = [];
        const grow = () => keep.push(new Map(Array.from({ length: 20000 }, (_, i) => [i, { k: "v" + i, a: [i] }])));
        grow();
        // A full collection that is asked for here comes back under way where marking takes longer than the collector's
        // first turn. One that ends before this thread sleeps is tried again with more to mark.
        let time;
        for (;;) {
          time = $vm.totalGCTime();
          $vm.gcSweepAsynchronously();
          if ($vm.totalGCTime() === time) break;
          grow();
        }
        // Nothing is allocated from here to the sleep, so this thread does not look at its collection again before it.
        Atomics.store(workerData, sleeps, 1);
        Atomics.wait(workerData, wakes, 0);
        const wasUnderWay = $vm.totalGCTime() === time;
        parentPort.postMessage(wasUnderWay);
      }
    `;
    using dir = tempDir("wasm-helper-pool-sleeping-worker", { "main.cjs": source });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.cjs"],
      env: {
        ...bunEnv,
        BUN_JSC_useDollarVM: "1",
        BUN_JSC_helperThreadPoolTargetCapacity: "4",
        // The helpers of a collection are its markers but one.
        BUN_JSC_numberOfGCMarkers: "5",
        BUN_JSC_numberOfWasmCompilerThreads: "4",
      },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr: stderr.trim() }).toEqual({
      stdout: JSON.stringify({ capacity: 4, helpersCame: true, threadsThatCompiled: 2, wasUnderWay: true }),
      stderr: "",
    });
    expect(exitCode).toBe(0);
  });
});
