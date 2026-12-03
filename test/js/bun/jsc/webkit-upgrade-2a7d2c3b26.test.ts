import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, expectRssDeltaBelow, isASAN, isDebug, isLinux, tempDir } from "harness";
import { join } from "node:path";

// Coverage for the WebKit 2a7d2c3b26 sync. Five cases pin a difference between the old and the new JavaScriptCore: the
// order of a store under a computed key to undefined or null, the order of a relational comparison with a symbol, the
// body function that the calls of a generator share, the size of an object whose class has accessors, and the one pool
// of threads that helps the collector and compiles. The others pin what had to stay the same in code that the sync
// rewrote and that Bun's fork changes, or that only Bun reaches: the state of each call of a generator, a program given
// with -e that starts no helper thread, a pool that does not count the VMs that run JavaScript, a synchronous compile of
// a WebAssembly module that does not wait for that pool, a rejected module that its queue does not keep, a worker that
// sleeps in the middle of a collection and does not keep its threads, typeof tests over Bun's kinds of function,
// for-of, positions behind every kind of line terminator, buffers with many views that Bun transfers, text with invalid
// UTF-8, a text of one character above Latin-1 in an array of atoms, deletes by index beside Bun's
// Reflect.deleteProperty(), and the text of a date. Upstream's own tests of what the sync changed in the engine alone
// are fixtures of test/js/bun/jsc-stress.

// What depends on the compiler runs in two children: one with the interpreter alone, one in which every tier of
// JavaScript compiles after a few calls, on the thread that asks.
const tiers = {
  interpreter: { BUN_JSC_useJIT: "0" },
  compilers: {
    BUN_JSC_useConcurrentJIT: "0",
    BUN_JSC_thresholdForJITAfterWarmUp: "10",
    BUN_JSC_thresholdForJITSoon: "10",
    BUN_JSC_thresholdForOptimizeAfterWarmUp: "50",
    BUN_JSC_thresholdForOptimizeSoon: "50",
    BUN_JSC_thresholdForFTLOptimizeAfterWarmUp: "300",
    BUN_JSC_thresholdForFTLOptimizeSoon: "300",
  },
};

async function runBody(body: string, env: Record<string, string>) {
  // new Function(): the body is sloppy code unless it says "use strict". It has no require of its own.
  const source = `console.log(JSON.stringify(new Function("require", ${JSON.stringify(body)})(require)));`;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", source],
    env: { ...bunEnv, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { result: stdout.trim() ? JSON.parse(stdout) : undefined, stderr, exitCode };
}

// `fewerTiers` turns off the tiers that the change under test did not touch: a debug build takes long to compile.
async function inEachTier(body: string, fewerTiers: Record<string, string> = {}) {
  const [interpreter, compilers] = await Promise.all([
    runBody(body, tiers.interpreter),
    runBody(body, { ...tiers.compilers, ...fewerTiers }),
  ]);
  return { interpreter, compilers };
}

function inBothTiers(result: unknown) {
  const run = { result, stderr: "", exitCode: 0 };
  return { interpreter: run, compilers: run };
}

describe.concurrent("WebKit 2a7d2c3b26 upgrade", () => {
  // PutValue asks whether the base is an object before it converts the key. The slow paths of put_by_val converted the
  // key first (b516585947), so the key's toString() ran, and its error won, before the TypeError.
  test("a store under a computed key to undefined or null throws before it converts the key", async () => {
    const body = `
      // Nothing here reads a stack trace, and a debug build takes long to make one.
      Error.stackTraceLimit = 0;
      const forms = {
        "store": (base, key) => { base[key] = 1; },
        "array pattern": (base, key) => { [base[key]] = [1]; },
        "object pattern": (base, key) => { ({ a: base[key] } = { a: 1 }); },
        "for of": (base, key) => { for (base[key] of [1]); },
        "for in": (base, key) => { for (base[key] in { a: 1 }); },
        // These asked for an object first before the sync too.
        "read": (base, key) => base[key],
        "compound": (base, key) => { base[key] += 1; },
        "update": (base, key) => { base[key]++; },
        "delete": (base, key) => delete base[key],
      };
      const out = {};
      for (const [name, run] of Object.entries(forms)) {
        const seen = new Set();
        for (let round = 0; round < 30; round++) {
          for (const base of [null, undefined]) {
            const log = [];
            const convertible = { toString() { log.push("key converted"); return "k"; } };
            const throwing = { [Symbol.toPrimitive]() { throw new RangeError("from the key"); } };
            for (const key of [convertible, throwing, "plain"]) {
              try { run(base, key); log.push("no error"); } catch (error) { log.push(error.name); }
            }
            seen.add(log.join());
          }
        }
        out[name] = [...seen];
      }
      // An object still gets its key converted once, and a primitive that is not undefined or null takes the store.
      const log = [];
      const key = { toString() { log.push("key converted"); return "k"; } };
      const object = {};
      object[key] = 1;
      (5)[key] = 2;
      "text"[key] = 3;
      return { out, object, log };
    `;
    const refused = ["TypeError,TypeError,TypeError"];
    expect(await inEachTier(body)).toEqual(
      inBothTiers({
        out: {
          "store": refused,
          "array pattern": refused,
          "object pattern": refused,
          "for of": refused,
          "for in": refused,
          "read": refused,
          "compound": refused,
          "update": refused,
          "delete": refused,
        },
        object: { k: 1 },
        log: ["key converted", "key converted", "key converted"],
      }),
    );
  });

  // IsLessThan converts both operands to primitives, then to numbers. jsLess() and jsLessEq() converted the left one
  // all the way first (6636f43d9c), so a symbol on the left threw before the right operand was converted.
  test("a relational comparison converts both operands before it refuses a symbol", async () => {
    const body = `
      Error.stackTraceLimit = 0;
      const operators = { "<": (a, b) => a < b, "<=": (a, b) => a <= b, ">": (a, b) => a > b, ">=": (a, b) => a >= b };
      const out = {};
      for (const [name, compare] of Object.entries(operators)) {
        const seen = new Set();
        for (let round = 0; round < 100; round++) {
          const log = [];
          const object = { valueOf() { log.push("valueOf"); return 1; } };
          const throwing = { [Symbol.toPrimitive]() { throw new RangeError("from the operand"); } };
          const becomesSymbol = { [Symbol.toPrimitive]() { log.push("toPrimitive"); return Symbol(); } };
          for (const [left, right] of [[Symbol(), object], [object, Symbol()], [Symbol(), throwing], [becomesSymbol, object]]) {
            try { compare(left, right); log.push("no error"); } catch (error) { log.push(error.name); }
          }
          seen.add(log.join());
        }
        out[name] = [...seen];
      }
      return out;
    `;
    const order = ["valueOf,TypeError,valueOf,TypeError,RangeError,toPrimitive,valueOf,TypeError"];
    expect(await inEachTier(body)).toEqual(inBothTiers({ "<": order, "<=": order, ">": order, ">=": order }));
  });

  // A call of a generator or async function made a new function for its body each time. The wrapper keeps one now, where
  // it has no environment of its own (22542a3def). The interpreter always asks the wrapper; a compiler may still make one.
  test("the calls of a generator share one body function", async () => {
    const counted = await runBody(
      `
        const { heapStats, fullGC } = require("bun:jsc");
        function* counter() { let n = 0; while (true) yield n++; }
        async function later() { await null; return 1; }
        const count = () => { fullGC(); return heapStats().objectTypeCounts.Function ?? 0; };
        const before = count();
        const live = [];
        for (let i = 0; i < 500; i++) {
          const made = counter();
          made.next();
          live.push(made, later());
        }
        const functions = count() - before;
        return { sharesBodies: functions < 100, live: live.length };
      `,
      tiers.interpreter,
    );
    expect(counted).toEqual({ result: { sharesBodies: true, live: 1000 }, stderr: "", exitCode: 0 });
  });

  // One body function for many calls, and still each call has its own locals, receiver, arguments and place in the body.
  test("each call of a generator or an async function keeps its own state", async () => {
    const body = `
      function* counter() { let n = 0; while (true) yield n++; }
      function* withParameter(start) { while (true) yield start++; }
      function* reads() { yield this.name; yield arguments.length; yield new.target === undefined; }
      const holder = { name: "holder", *method() { yield this.name; yield* super.toString.call(this) === "[object Object]" ? ["super"] : []; } };
      class Base { *names() { yield "base"; } }
      class Derived extends Base { *names() { yield* super.names(); yield "derived"; } }
      const arrow = async value => { await null; return value * 2; };
      async function sum(list) { let total = 0; for (const item of list) total += await item; return total; }
      async function* pairs(n) { for (let i = 0; i < n; i++) yield [i, await i]; }
      const out = { interleaved: [], parameters: [], receivers: [], methods: [], inherited: [] };
      for (let round = 0; round < 30; round++) {
        const a = counter(), b = counter();
        a.next(); a.next();
        out.interleaved = [a.next().value, b.next().value, a.next().value, b.next().value];
        const c = withParameter(10), d = withParameter(20);
        out.parameters = [c.next().value, d.next().value, c.next().value, d.next().value];
        const first = reads.call({ name: "first" }, 1, 2), second = reads.call({ name: "second" });
        out.receivers = [first.next().value, second.next().value, first.next().value, second.next().value, first.next().value];
        out.methods = [...holder.method()];
        out.inherited = [...new Derived().names()];
      }
      return (async () => {
        const doubled = await Promise.all(Array.from({ length: 50 }, (_, i) => arrow(i)));
        const sums = await Promise.all([sum([1, 2, 3]), sum([Promise.resolve(10), 20]), sum([])]);
        const collected = [];
        for await (const pair of pairs(3)) collected.push(pair);
        // A body function is not what a stack trace names.
        async function thrower() { await null; throw new Error("from the body"); }
        const stack = await thrower().catch(error => error.stack.split("\\n").slice(0, 2).map(line => line.trim().replace(/\\(.*$/, "").trim()));
        return { ...out, doubled: doubled.slice(0, 5).join() + "," + doubled.at(-1), sums, collected, stack };
      })();
    `;
    // The value of the body is a promise here: the child awaits it.
    const source = `(async () => console.log(JSON.stringify(await new Function(${JSON.stringify(body)})())))();`;
    const inTier = async (env: Record<string, string>) => {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", source],
        env: { ...bunEnv, ...env },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { result: stdout.trim() ? JSON.parse(stdout) : undefined, stderr, exitCode };
    };
    // The DFG decides whether a call takes the function that the wrapper keeps, and the FTL compiles what the DFG decided.
    const [interpreter, compilers] = await Promise.all([
      inTier(tiers.interpreter),
      inTier({ ...tiers.compilers, BUN_JSC_useFTLJIT: "0" }),
    ]);
    expect({ interpreter, compilers }).toEqual(
      inBothTiers({
        interleaved: [2, 0, 3, 1],
        parameters: [10, 20, 11, 21],
        receivers: ["first", "second", 2, 0, true],
        methods: ["holder", "super"],
        inherited: ["base", "derived"],
        doubled: "0,2,4,6,8,98",
        sums: [6, 30, 0],
        collected: [
          [0, 0],
          [1, 1],
          [2, 2],
        ],
        stack: ["Error: from the body", "at thrower"],
      }),
    );
  });

  // The inline capacity of the objects that a constructor makes counted every property of its prototype that is no
  // function, accessors too, though a store through an instance never shadows an accessor (0e47ccdf2c).
  test("accessors on a prototype take no room in the instances", async () => {
    const body = `
      const { estimateShallowMemoryUsageOf } = require("bun:jsc");
      class Plain { constructor(a, b) { this.a = a; this.b = b; } }
      class WithAccessors {
        constructor(a, b) { this.a = a; this.b = b; }
        get p() { return 1; } get q() { return 2; } get r() { return 3; } get s() { return 4; }
        get t() { return 5; } get u() { return 6; } set v(value) { this.a = value; } get w() { return 8; }
      }
      // A plain value on the prototype is still counted: an instance that stores under its name shadows it.
      function WithDefaults(a, b) { this.a = a; this.b = b; }
      for (const name of ["p", "q", "r", "s", "t", "u", "v", "w"]) WithDefaults.prototype[name] = 0;
      const sizeOfInstance = Class => {
        let instance;
        for (let i = 0; i < 300; i++) instance = new Class(1, 2);
        return estimateShallowMemoryUsageOf(instance);
      };
      const plain = sizeOfInstance(Plain), withAccessors = sizeOfInstance(WithAccessors), withDefaults = sizeOfInstance(WithDefaults);
      const instance = new WithAccessors(1, 2);
      instance.v = 7;
      let refused = "stored";
      try { (function () { "use strict"; instance.p = 9; })(); } catch (error) { refused = error.name; }
      return {
        accessorsTakeNoRoom: withAccessors === plain,
        defaultsTakeRoom: withDefaults > plain,
        keys: Object.keys(instance),
        values: [instance.a, instance.p, instance.w],
        refused,
      };
    `;
    expect(await inEachTier(body)).toEqual(
      inBothTiers({
        accessorsTakeNoRoom: true,
        defaultsTakeRoom: true,
        keys: ["a", "b"],
        values: [7, 1, 8],
        refused: "TypeError",
      }),
    );
  });

  // The marking helpers of the collector, the JIT compilers and the WebAssembly compilers had threads of their own in
  // Bun. Upstream removed those (6a719e0b40): all three run on one pool of threads. The names of the threads say so.
  // The work is done in the main thread and in workers, and the process ends when it is done.
  test("collections and compiles beside workers run on one pool of helper threads", async () => {
    const source = `
      const { Worker, isMainThread, parentPort } = require("node:worker_threads");
      const { readdirSync, readFileSync } = require("node:fs");
      function work(rounds) {
        let kept = [];
        let sum = 0;
        for (let round = 0; round < rounds; round++) {
          const made = [];
          for (let i = 0; i < 2000; i++) made.push({ i, text: "t" + i, list: [i, i + 0.5] });
          kept = made.filter(item => item.i % 64 === 0);
          for (const item of made) sum += item.list[1] - item.i;
          Bun.gc(round % 2 === 0);
        }
        const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 7, 1, 96, 2, 127, 127, 1, 127, 3, 2, 1, 0, 7, 7, 1, 3, 97, 100, 100, 0, 0, 10, 9, 1, 7, 0, 32, 0, 32, 1, 106, 11]);
        const add = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports.add;
        for (let i = 0; i < 20000; i++) sum += add(i, 1) - i - 1;
        return sum + kept.length;
      }
      function threadNames() {
        const names = new Set();
        for (const id of readdirSync("/proc/self/task")) {
          try { names.add(readFileSync("/proc/self/task/" + id + "/comm", "utf8").trim()); } catch {}
        }
        return names;
      }
      if (isMainThread) {
        const workers = [0, 1].map(() => new Worker(__filename));
        const answers = workers.map(worker => new Promise((resolve, reject) => { worker.once("message", resolve); worker.once("error", reject); }));
        const own = work(4);
        Promise.all(answers).then(async all => {
          const names = ${isLinux} ? threadNames() : new Set();
          await Promise.all(workers.map(worker => worker.terminate()));
          console.log(JSON.stringify({ answers: [own, ...all], pool: names.has("HelperThread"), ownThreads: names.has("HeapHelper") || names.has("JITWorker") }));
        });
      } else {
        parentPort.postMessage(work(4));
      }
    `;
    using dir = tempDir("webkit-upgrade-helper-threads", { "main.cjs": source });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.cjs"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const answer = 4 * 2000 * 0.5 + 32;
    expect({ stdout: stdout.trim(), stderr: stderr.trim() }).toEqual({
      stdout: JSON.stringify({ answers: [answer, answer, answer], pool: isLinux, ownThreads: false }),
      stderr: "",
    });
    expect(exitCode).toBe(0);
  });

  // `bun -e` compiles on the thread that runs the code and marks with the collector alone (JSCInitialize), so that a
  // short program starts no thread for either. With the pool that is still so: nothing asks it for a thread.
  test.skipIf(!isLinux)("a program given with -e starts no helper thread", async () => {
    const source = `
      const { readdirSync, readFileSync } = require("node:fs");
      const twice = i => i * 2 + (i % 3);
      let sum = 0;
      for (let i = 0; i < 300000; i++) sum += twice(i);
      const kept = [];
      for (let i = 0; i < 20000; i++) kept.push({ i });
      Bun.gc(true);
      const names = new Set();
      for (const id of readdirSync("/proc/self/task")) {
        try { names.add(readFileSync("/proc/self/task/" + id + "/comm", "utf8").trim()); } catch {}
      }
      console.log(JSON.stringify({ sum, kept: kept.length, helpers: [...names].filter(name => /Helper|JIT/.test(name)) }));
    `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", source], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr: stderr.trim() }).toEqual({
      stdout: JSON.stringify({ sum: 90000000000, kept: 20000, helpers: [] }),
      stderr: "",
    });
    expect(exitCode).toBe(0);
  });

  // Upstream's pool counts the VMs that have JavaScript on their stacks (a3610f18d8): each other one takes a thread
  // from what the pool may run. The count is one word that every thread writes at each entry into a VM and at each
  // exit, and an exit that changes what the pool may run takes the pool's lock. With workers that enter their VMs from
  // an event loop that is most exits (oven-sh/WebKit#1108 has the numbers). Bun had no such count, and its
  // JavaScriptCore has it compiled out. Three workers and the main thread are inside their VMs when the main thread
  // asks the pool. $vm is in a JavaScriptCore with assertions, which a debug build and an ASAN build link.
  test.skipIf(!isDebug && !isASAN)("the helper pool does not count the VMs that run JavaScript", async () => {
    const source = `
      const { Worker, isMainThread, workerData } = require("node:worker_threads");
      const spinning = 0, mayLeave = 1;
      if (isMainThread) {
        const state = new Int32Array(new SharedArrayBuffer(8));
        const workers = [0, 1, 2].map(() => new Worker(__filename, { workerData: state }));
        const exits = workers.map(worker => new Promise((resolve, reject) => { worker.once("exit", resolve); worker.once("error", reject); }));
        (async () => {
          while (Atomics.load(state, spinning) < workers.length) await new Promise(resolve => setImmediate(resolve));
          const { enteredVMs } = $vm.helperThreadPoolStatistics();
          Atomics.store(state, mayLeave, 1);
          await Promise.all(exits);
          console.log(JSON.stringify({ enteredVMs }));
        })();
      } else {
        Atomics.add(workerData, spinning, 1);
        while (!Atomics.load(workerData, mayLeave));
      }
    `;
    using dir = tempDir("webkit-upgrade-entered-vms", { "main.cjs": source });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.cjs"],
      env: { ...bunEnv, BUN_JSC_useDollarVM: "1" },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr: stderr.trim() }).toEqual({
      stdout: JSON.stringify({ enteredVMs: 0 }),
      stderr: "",
    });
    expect(exitCode).toBe(0);
  });

  // Upstream's synchronous compile of a module gives its plan to the pool and waits for a thread of it. The pool gives
  // the WebAssembly compilers one thread while marking helpers have the others, and a compile that was asked for
  // before can keep that one for seconds: new WebAssembly.Module() of an empty module then takes as long. Bun's
  // JavaScriptCore compiles on the thread that asks (oven-sh/WebKit#1119). Here the pool may run one thread, and one
  // function of many calls keeps it. The child reads two times: from the start of that long compile to the end of
  // three synchronous ones, and from there to the end of the long one. Where a synchronous compile waits for the pool,
  // the first time is the whole long compile and the second is nothing.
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
    using dir = tempDir("webkit-upgrade-synchronous-compile", { "main.cjs": source });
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

  // WebAssembly.compile() of a module that does not parse rejects where its plan is made. Upstream gives that plan to
  // the worklist too, and no thread of the pool comes for a queue without work: the plan stays there with its module.
  // 150 such compiles of a module of 1 MB kept 307 MB. In Bun's JavaScriptCore a plan without work does not go to the
  // worklist (oven-sh/WebKit#1119), and the same compiles keep 5 MB.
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
    using dir = tempDir("webkit-upgrade-rejected-module", { "main.mjs": source });
    await expectRssDeltaBelow([join(String(dir), "main.mjs")], { release: 100, debug: 100 });
  });

  // A thread that sleeps with a collection of its heap under way leaves the marking helpers of that collection with
  // nothing to do: only it can end the collection. Upstream's helpers keep their threads of the pool until then
  // (a3610f18d8), so a worker that sleeps in Atomics.wait() can leave every other heap without helpers and every
  // WebAssembly compile with one thread. In Bun's JavaScriptCore such helpers give their threads back
  // (oven-sh/WebKit#1119). Here the pool may run four threads, and the collection of the worker has four helpers. When
  // they are gone, a collection of the main heap has helpers and a module is compiled by more than one thread of the
  // pool. The worker reads the time of all its collections before and behind its sleep, which grows when one ends: its
  // collection was under way all that time.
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
        // Without the change the helpers never leave. A test that is out of time does not end its child, so the child
        // gives up by itself.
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
    using dir = tempDir("webkit-upgrade-sleeping-worker", { "main.cjs": source });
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

  // LLInt and Baseline answer typeof x === "object" and typeof x === "function" without a call now, from the type and
  // two flags of the cell (04ab78ad6a). The answers are those of typeof for every kind of value that Bun has.
  test("typeof tests of objects and functions answer as typeof does", async () => {
    const body = `
      const vm = require("node:vm");
      const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 7, 1, 96, 2, 127, 127, 1, 127, 3, 2, 1, 0, 7, 7, 1, 3, 97, 100, 100, 0, 0, 10, 9, 1, 7, 0, 32, 0, 32, 1, 106, 11]);
      const instance = new WebAssembly.Instance(new WebAssembly.Module(bytes));
      const revoked = Proxy.revocable(function () {}, {});
      revoked.revoke();
      class Class { static #p() {} static get p() { return Class.#p; } method() {} }
      const values = {
        "undefined": undefined, "null": null, "true": true, "zero": 0, "double": 1.5, "string": "a", "symbol": Symbol(), "bigint": 1n,
        "object": {}, "null prototype": Object.create(null), "array": [], "regexp": /a/, "date": new Date(0), "map": new Map(), "promise": Promise.resolve(),
        "typed array": new Uint8Array(1), "array buffer": new ArrayBuffer(1), "error": new Error("e"), "arguments": (function () { return arguments; })(),
        "proxy of object": new Proxy({}, {}), "proxy of function": new Proxy(function () {}, {}), "proxy of class": new Proxy(Class, {}), "revoked proxy of function": revoked.proxy,
        "function": function () {}, "arrow": () => {}, "async": async () => {}, "generator": function* () {}, "class": Class, "method": Class.prototype.method, "private method": Class.p,
        "bound": function () {}.bind(null), "bound native": Math.max.bind(null), "native": Math.max, "built-in written in JavaScript": Array.prototype.map, "constructor": Map,
        "function with a property": Object.assign(function () {}, { property: 1 }), "function without a prototype": Object.setPrototypeOf(function () {}, null),
        "getter": Object.getOwnPropertyDescriptor(Map.prototype, "size").get, "Function.prototype": Function.prototype,
        "function of another realm": vm.runInNewContext("(function () {})"), "object of another realm": vm.runInNewContext("({})"), "class of another realm": vm.runInNewContext("Map"),
        "WebAssembly function": instance.exports.add, "WebAssembly instance": instance, "WebAssembly.Module": WebAssembly.Module,
        "globalThis": globalThis, "Bun": Bun, "process": process, "console": console, "require": require,
        "Bun.file": Bun.file, "Bun.serve": Bun.serve, "Bun.file()": Bun.file("nothing"), "Buffer": Buffer, "a Buffer": Buffer.alloc(1),
        "fetch": fetch, "Response": Response, "a Response": new Response(""), "Headers": Headers, "URL": URL, "a URL": new URL("http://a/"),
        "setTimeout": setTimeout, "queueMicrotask": queueMicrotask, "structuredClone": structuredClone, "console.log": console.log, "process.nextTick": process.nextTick,
        "TextEncoder": TextEncoder, "a TextEncoder": new TextEncoder(), "crypto": crypto, "crypto.randomUUID": crypto.randomUUID, "performance.now": performance.now,
        "EventEmitter": require("node:events"), "an EventEmitter": new (require("node:events"))(), "fs.readFileSync": require("node:fs").readFileSync,
        "AbortSignal": AbortSignal, "an AbortSignal": AbortSignal.abort(), "Bun.CryptoHasher": Bun.CryptoHasher, "a Bun.CryptoHasher": new Bun.CryptoHasher("sha1"),
      };
      function isObject(v) { return typeof v === "object"; }
      function isFunction(v) { return typeof v === "function"; }
      function isNotObject(v) { return typeof v !== "object"; }
      function isNotFunction(v) { return typeof v != "function"; }
      function branches(v) { if (typeof v === "function") return "function"; if (typeof v === "object") return "object"; return "other"; }
      // typeof of a value that is only read here does not become one of the two tests.
      function named(v) { const name = typeof v; return name; }
      const wrong = [];
      const kinds = {};
      for (let round = 0; round < 20; round++) {
        for (const [name, value] of Object.entries(values)) {
          const kind = named(value);
          kinds[name] = kind;
          const answers = [isObject(value), isFunction(value), !isNotObject(value), !isNotFunction(value), branches(value)];
          const expected = [kind === "object", kind === "function", kind === "object", kind === "function", kind === "function" || kind === "object" ? kind : "other"];
          if (answers.join() !== expected.join()) wrong.push([round, name, kind, answers.join()]);
        }
      }
      const ofKind = kind => Object.keys(kinds).filter(name => kinds[name] === kind).length;
      return { wrong: wrong.slice(0, 5), functions: ofKind("function"), objects: ofKind("object"), others: ofKind("undefined") + ofKind("boolean") + ofKind("number") + ofKind("string") + ofKind("symbol") + ofKind("bigint") };
    `;
    expect(await inEachTier(body, { BUN_JSC_useDFGJIT: "0" })).toEqual(
      inBothTiers({ wrong: [], functions: 43, objects: 28, others: 7 }),
    );
  });

  // The DFG tests `done` in each arm of iterator_next: the fast arm for arrays, and the generic arm (14a359a9cd). A value
  // that is not a boolean decides by its truth, and a result that is no object is refused.
  test("for-of over arrays, collections and iterators that are written by hand", async () => {
    const body = `
      function total(iterable) { let sum = 0; for (const value of iterable) sum += value; return sum; }
      function firstOver(iterable, limit) { for (const value of iterable) if (value > limit) return value; return -1; }
      const byHand = (dones, log) => ({
        [Symbol.iterator]() {
          let index = 0;
          return {
            next() { const done = dones[index]; return { done, value: index++ }; },
            return() { log.push("return"); return {}; },
          };
        },
      });
      Error.stackTraceLimit = 0;
      const out = {};
      for (let round = 0; round < 25; round++) {
        const log = [];
        out.arrays = [total([1, 2, 3]), total([1.5, 2.5]), total([]), total(Array.from([1, , 3], value => value ?? 0)), total(new Uint8Array([250, 10]))];
        out.collections = [total(new Set([1, 2, 2, 3])), total(new Map([[1, "a"], [2, "b"]]).keys()), total("123".split("").map(Number)), total((function* () { yield 4; yield 5; })())];
        // Every value of done that is not a boolean.
        out.dones = [
          total(byHand([false, 0, "", null, undefined, NaN, true], log)),
          total(byHand([0, 1], log)),
          total(byHand([false, "done"], log)),
          total(byHand([false, false, {}], log)),
          total(byHand([0n, 1n], log)),
          total(byHand([-0, Symbol()], log)),
        ];
        out.early = [firstOver([1, 5, 9], 4), firstOver(byHand([false, false, false, false, true], log), 1), firstOver(new Set([1, 2]), 5)];
        out.returns = log.join();
        out.refused = [5, null, undefined, "text"].map(result => {
          try { total({ [Symbol.iterator]: () => ({ next: () => result }) }); return "no error"; } catch (error) { return error.name; }
        });
      }
      return out;
    `;
    expect(await inEachTier(body)).toEqual(
      inBothTiers({
        arrays: [6, 4, 0, 4, 260],
        collections: [6, 3, 6, 9],
        dones: [15, 0, 0, 1, 0, 0],
        early: [5, 2, -1],
        returns: "return",
        refused: ["TypeError", "TypeError", "TypeError", "TypeError"],
      }),
    );
  });

  // On ARM64 the table of where the lines of a source start is made from 64 bytes of text at a time (f2bcfa418d). A
  // line ends at LF, at CR, at CR LF as one, and in 16-bit text at U+2028 and U+2029, wherever in a block they are.
  test("an error says its line behind every kind of line terminator", () => {
    const terminators = { LF: "\n", CR: "\r", CRLF: "\r\n", LS: "\u2028", PS: "\u2029" };
    const lineOf = (source: string) => {
      try {
        (0, eval)(source);
      } catch (error) {
        return (error as Error & { line: number }).line;
      }
      return -1;
    };
    const wrong: unknown[] = [];
    for (const [name, terminator] of Object.entries(terminators)) {
      // A comment of each length puts the terminator before, on and behind the edge of a block of 64 and of 32.
      for (const wide of [false, true]) {
        for (const length of [0, 1, 29, 30, 31, 32, 33, 61, 62, 63, 64, 65, 66, 127, 128, 129]) {
          for (const lines of [1, 2, 3, 5]) {
            const comment = "//" + (wide ? "\u4e2d" : "") + Buffer.alloc(length, "c").toString();
            const source =
              Array.from({ length: lines }, () => comment + terminator).join("") + "throw new Error('here')";
            if (source.length >= 1000) continue;
            const line = lineOf(source);
            if (line !== lines + 1) wrong.push([name, wide, length, lines, line]);
          }
        }
      }
      // Many more line ends than a block has room for in its two first places, and more than the scan collects before it
      // hands them on (448). A text of 1024 characters or more has its lines from Bun's lexer and does not reach the scan.
      for (const count of [70, 300, 495, ...(terminator.length === 1 ? [990] : [])]) {
        const line = lineOf(Array.from({ length: count }, () => terminator).join("") + "throw new Error('here')");
        if (line !== count + 1) wrong.push([name, "run", count, line]);
      }
    }
    // Every kind in one text, and a CR LF that the edge of a block divides.
    const mixed =
      "//" + Buffer.alloc(61, "c").toString() + "\r\n" + "//c\r" + "//c\n" + "\u2028" + "//c\u2029" + "\r\n\r\n";
    expect({ wrong: wrong.slice(0, 5), mixed: lineOf(mixed + "throw new Error('here')") }).toEqual({
      wrong: [],
      mixed: 8,
    });
  });

  // An ArrayBuffer keeps the list of the views and wrappers that point to it, with room for four of them in the first
  // allocation now (c3d313527819). Each of them hears of a transfer, however many there are.
  test("a buffer with many views tells each of them that it is gone", () => {
    // A DataView of a detached buffer throws where a typed array says 0.
    const lengthOf = (view: ArrayBufferView) => {
      try {
        return view.byteLength;
      } catch (error) {
        return (error as Error).name;
      }
    };
    for (const count of [1, 2, 3, 4, 5, 6, 12, 40]) {
      const buffer = new ArrayBuffer(64);
      const kinds = [Uint8Array, DataView, Float64Array, Int16Array, Uint32Array, BigInt64Array, Uint8ClampedArray];
      const views = Array.from({ length: count }, (_, index) => new kinds[index % kinds.length](buffer));
      const moved = structuredClone(buffer, { transfer: [buffer] });
      expect({
        count,
        detached: buffer.detached,
        lengths: views.map(lengthOf),
        moved: moved.byteLength,
      }).toEqual({
        count,
        detached: true,
        lengths: views.map(view => (view instanceof DataView ? "TypeError" : 0)),
        moved: 64,
      });
    }
    const resizable = new ArrayBuffer(8, { maxByteLength: 64 });
    const tracking = Array.from({ length: 9 }, (_, index) => new (index % 2 ? Uint8Array : DataView)(resizable));
    resizable.resize(32);
    expect([...new Set(tracking.map(view => view.byteLength))]).toEqual([32]);
    const memory = new WebAssembly.Memory({ initial: 1, maximum: 4 });
    const before = memory.buffer;
    const onMemory = Array.from({ length: 7 }, () => new Uint8Array(before));
    memory.grow(1);
    expect({ old: [...new Set(onMemory.map(view => view.byteLength))], now: memory.buffer.byteLength }).toEqual({
      old: [0],
      now: 2 * 65536,
    });
  });

  // String::fromUTF8ReplacingInvalidSequences() tries the conversion of valid text first, and starts over with the one
  // that replaces when it meets an invalid sequence (5aa15e3cf65f). The values of a query string are decoded with it.
  // TextDecoder has its own decoder and says what the text is.
  test("a query string with invalid UTF-8 decodes as TextDecoder decodes the bytes", () => {
    const cjk = new TextEncoder().encode(Array.from({ length: 120 }, () => "\u4e2d\u6587").join(""));
    const cases: Record<string, number[]> = {
      "empty": [],
      "ASCII": [0x61, 0x62, 0x63],
      "valid and long": [...cjk],
      "valid, four bytes": [0xf0, 0x9f, 0x98, 0x80, 0x61],
      "invalid first": [0xff, 0xe4, 0xb8, 0xad],
      "invalid behind long valid text": [...cjk, 0xe4, 0xff, 0x41, ...cjk.slice(0, 30)],
      "cut off at the end": [...cjk, 0xe4, 0xb8],
      "cut off four bytes": [0x61, 0xf0, 0x9f, 0x98],
      "overlong": [0xc0, 0xaf, 0x61],
      "a surrogate": [0xed, 0xa0, 0x80, 0x62],
      "past U+10FFFF": [0xf4, 0x90, 0x80, 0x80],
      "continuation bytes alone": [0x80, 0xbf, 0x80],
      "Latin-1 bytes": Array.from({ length: 300 }, () => 0xe9),
    };
    const escaped = (bytes: number[]) => bytes.map(byte => "%" + byte.toString(16).padStart(2, "0")).join("");
    const differences: string[] = [];
    const replaced: Record<string, number> = {};
    for (const [name, bytes] of Object.entries(cases)) {
      const expected = new TextDecoder().decode(Uint8Array.from(bytes));
      const decoded = new URLSearchParams("key=" + escaped(bytes)).get("key");
      if (decoded !== expected) differences.push(name);
      replaced[name] = expected.split("\ufffd").length - 1;
    }
    expect({ differences, replaced }).toEqual({
      differences: [],
      replaced: {
        "empty": 0,
        "ASCII": 0,
        "valid and long": 0,
        "valid, four bytes": 0,
        "invalid first": 1,
        "invalid behind long valid text": 2,
        "cut off at the end": 1,
        "cut off four bytes": 1,
        "overlong": 2,
        "a surrogate": 3,
        "past U+10FFFF": 4,
        "continuation bytes alone": 3,
        "Latin-1 bytes": 300,
      },
    });
  });

  // An array literal of constant strings, and what split("") returns, hold atoms, and indexOf() compares the elements
  // of such an array by the string that they hold. Upstream answers one character above Latin-1 with a cell of a
  // cache, which holds a string of its own (c133054ab6), and two makers of such arrays took that cell: the element was
  // not found. The sync has the fix of WebKit/WebKit#82926.
  test("an array of atoms finds a text of one character above Latin-1", async () => {
    const body = `
      function find(flag, text) {
        // Compiled and never evaluated: nothing else turns the cells of these names into atoms.
        if (flag) { class A { \\u03C0() {} static \\u4E2D() {} } }
        return [["\\u03C0", "b", "c"].indexOf(text), ["a", "\\u4E2D"].includes(text), ["\\u03C0", "\\u4E2D"].lastIndexOf(text)];
      }
      const made = String.fromCharCode(0x3C0);
      let out;
      for (let round = 0; round < 200; round++)
        out = [find(false, "\\u03C0"), find(false, made), find(false, "\\u4E2D"), find(false, "\\u5B57")];
      // split("") where the cache has a cell for the character, and its string became an atom through another cell.
      const shared = String.fromCharCode(0x3B6);
      Reflect.has({}, new Error(shared).message);
      const pieces = "\\u03B6\\u03B7".split("");
      const literal = () => ["x", "\\u03B6"];
      let afterSplit;
      for (let round = 0; round < 200; round++)
        afterSplit = [pieces.indexOf("\\u03B6"), pieces.includes(shared), pieces.lastIndexOf("\\u03B7"), literal().indexOf(shared)];
      return { out, afterSplit };
    `;
    expect(await inEachTier(body)).toEqual(
      inBothTiers({
        out: [
          [0, false, 0],
          [0, false, 0],
          [-1, true, 1],
          [-1, false, -1],
        ],
        afterSplit: [0, true, 1, 1],
      }),
    );
  });

  // The inline cache of \`delete object[index]\` deletes an element of an array or a plain object itself (e1eeeb06cf).
  // Reflect.deleteProperty() is a native function in Bun and asks the object. Both answer alike, whatever the object.
  test("a delete by index answers as Reflect.deleteProperty() does", async () => {
    const body = `
      Error.stackTraceLimit = 0;
      const sloppy = new Function("object", "key", "return delete object[key];");
      const strict = new Function("object", "key", "'use strict'; try { return delete object[key]; } catch (error) { return error.name; }");
      const make = {
        "array": () => [0, 1, 2],
        "array of doubles": () => [0.5, 1.5, 2.5],
        "array of objects": () => [{}, {}, {}],
        "array with a hole": () => [0, , 2],
        "object": () => ({ 0: 0, 1: 1, 2: 2 }),
        "arguments": () => (function () { return arguments; })(0, 1, 2),
        "frozen array": () => Object.freeze([0, 1, 2]),
        "sealed object": () => Object.seal({ 0: 0, 1: 1 }),
        "typed array": () => new Uint8Array(3),
        "string object": () => new String("abc"),
      };
      const out = {};
      for (const [name, create] of Object.entries(make)) {
        const seen = new Set();
        for (let round = 0; round < 100; round++) {
          const a = create(), b = create(), c = create();
          seen.add([sloppy(a, 1), 1 in a, strict(b, 1), 1 in b, Reflect.deleteProperty(c, 1), 1 in c, sloppy(a, 7), Reflect.deleteProperty(c, 7)].join());
        }
        out[name] = [...seen];
      }
      return out;
    `;
    const deleted = ["true,false,true,false,true,false,true,true"];
    const refused = ["false,true,TypeError,true,false,true,true,true"];
    expect(await inEachTier(body, { BUN_JSC_useFTLJIT: "0" })).toEqual(
      inBothTiers({
        "array": deleted,
        "array of doubles": deleted,
        "array of objects": deleted,
        "array with a hole": deleted,
        "object": deleted,
        "arguments": deleted,
        "frozen array": refused,
        "sealed object": refused,
        "typed array": refused,
        "string object": refused,
      }),
    );
  });

  // Upstream writes the 24 or 27 characters of toISOString() into a buffer now (72997da120). Bun's fork already made
  // the text from the time value alone, and keeps its own code.
  test("toISOString() of dates at the edges", async () => {
    const body = `
      const times = [0, -1, 1e12, 8.64e15, -8.64e15, Date.UTC(-1, 0), -62167219200000, Date.UTC(9999, 11, 31, 23, 59, 59, 999), Date.UTC(10000, 0), 8.64e15 + 1, NaN];
      let out;
      for (let round = 0; round < 200; round++)
        out = times.map(time => { try { return new Date(time).toISOString(); } catch (error) { return error.name; } });
      return out;
    `;
    expect(await inEachTier(body, { BUN_JSC_useFTLJIT: "0" })).toEqual(
      inBothTiers([
        "1970-01-01T00:00:00.000Z",
        "1969-12-31T23:59:59.999Z",
        "2001-09-09T01:46:40.000Z",
        "+275760-09-13T00:00:00.000Z",
        "-271821-04-20T00:00:00.000Z",
        "-000001-01-01T00:00:00.000Z",
        "0000-01-01T00:00:00.000Z",
        "9999-12-31T23:59:59.999Z",
        "+010000-01-01T00:00:00.000Z",
        "RangeError",
        "RangeError",
      ]),
    );
  });
});
