import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, bunRun, isWindows, tempDir } from "harness";
import { readdirSync } from "node:fs";
import { GCProfiler, isStringOneByteRepresentation, promiseHooks } from "node:v8";
import { createContext, runInContext } from "node:vm";

test("v8.getHeapStatistics follows the heap and its contexts", async () => {
  const script = `
    const stats = require("v8").getHeapStatistics;
    console.log(stats().used_heap_size > 0, stats().number_of_native_contexts);
    const contexts = Array.from({ length: 20 }, () => require("vm").createContext());
    Bun.gc(true);
    console.log(stats().used_heap_size === process.memoryUsage().heapUsed, stats().number_of_native_contexts);
    contexts.length = 0;
    Bun.gc(true);
    console.log(stats().number_of_native_contexts < 10);`;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: { ...bunEnv, NODE_OPTIONS: undefined } });
  expect(await proc.stdout.text()).toBe("true 1\ntrue 21\ntrue\n");
  expect(await proc.exited).toBe(0);
});

test("v8.getHeapStatistics keeps the peak memory of a worker that has exited", async () => {
  const script = `
    const size = 128 * 2 ** 20;
    const source = "globalThis.kept = new Uint8Array(new ArrayBuffer(" + size + ", { maxByteLength: 2 ** 28 })).fill(1);" +
      "require('worker_threads').parentPort.postMessage(process.memoryUsage.rss())";
    let high;
    new (require("worker_threads").Worker)(source, { eval: true })
      .on("message", rss => (high = rss))
      .on("exit", async () => {
        const deadline = Date.now() + 2000;
        while (process.memoryUsage.rss() > high - size / 2 && Date.now() < deadline) await Bun.sleep(5);
        console.log(require("v8").getHeapStatistics().total_physical_size > high - size / 4);
      });`;
  expect(await bunRun(["-e", script])).toSpawn("true");
});

test.concurrent.each([0, 4000])("each heap statistic has its own source, with a limit of %d MB", async limit => {
  const script = `
    const v8 = require("v8");
    globalThis.kept = new ArrayBuffer(2 ** 27);
    v8.getHeapStatistics();
    Bun.gc(true);
    const stats = v8.getHeapStatistics();
    const spaces = Object.fromEntries(v8.getHeapSpaceStatistics().map(space => [space.space_name, space]));
    console.log(JSON.stringify({ stats, spaces, peak: require("bun:jsc").memoryUsage().peak }));`;
  const flags = limit ? [`--max-old-space-size=${limit}`] : [];
  const result = await bunRun([...flags, "-e", script], { NODE_OPTIONS: undefined });
  expect(result).toSpawn();
  const { stats, spaces, peak } = JSON.parse(result.stdout);
  const { old_space: old, new_space: young } = spaces;
  expect(stats.number_of_native_contexts).toBe(1);
  expect(stats.total_physical_size / peak).toBeWithin(0.75, 1.25);
  expect(stats.external_memory).toBeWithin(2 ** 27, stats.total_allocated_bytes);
  if (limit) {
    expect(stats.heap_size_limit).toBe(limit * 2 ** 20);
    expect(old.space_used_size).toBeLessThan(2 ** 27);
    expect(old.space_size).toBe(old.space_used_size);
  } else {
    expect(young.space_size).toBe(0);
    expect(old.space_size).toBeGreaterThan(old.space_used_size);
  }
});

describe("v8.isStringOneByteRepresentation", () => {
  test("rejects non-string arguments", () => {
    for (const value of [undefined, null, false, 5n, 5, Symbol(), () => {}, {}]) {
      expect(() => isStringOneByteRepresentation(value as any)).toThrow(
        /The "content" argument must be of type string/,
      );
    }
  });

  test("reports storage width", () => {
    expect(isStringOneByteRepresentation("hello world!")).toBe(true);
    expect(isStringOneByteRepresentation("")).toBe(true);
    expect(isStringOneByteRepresentation("你好😀😃")).toBe(false);
  });
});

test("loading node:v8 does not call a replaced Function.prototype.bind", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const original = Function.prototype.bind;
       let calls = 0;
       Function.prototype.bind = function (...args) {
         calls++;
         return original.apply(this, args);
       };
       require("node:v8");
       Function.prototype.bind = original;
       console.log(calls);`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
});

describe("v8.GCProfiler", () => {
  test("class name", () => {
    expect(GCProfiler.name).toBe("GCProfiler");
  });

  test("start/stop records a forced collection", () => {
    const profiler = new GCProfiler();
    profiler.start();
    // Second start() on an active session is a no-op, not an error.
    profiler.start();
    Bun.gc(true);
    const report = profiler.stop();

    expect(report).not.toBeUndefined();
    expect(report!.version).toBeGreaterThan(0);
    expect(report!.startTime).toBeGreaterThanOrEqual(0);
    expect(report!.endTime).toBeGreaterThanOrEqual(report!.startTime);
    expect(Array.isArray(report!.statistics)).toBe(true);
    expect(report!.statistics.length).toBeGreaterThan(0);

    const entry = report!.statistics[0];
    expect(["Scavenge", "MarkSweepCompact"]).toContain(entry.gcType);
    expect(entry.cost).toBeGreaterThanOrEqual(0);

    const heapStatisticsKeys = [
      "externalMemory",
      "heapSizeLimit",
      "mallocedMemory",
      "peakMallocedMemory",
      "totalAvailableSize",
      "totalGlobalHandlesSize",
      "totalHeapSize",
      "totalHeapSizeExecutable",
      "totalPhysicalSize",
      "usedGlobalHandlesSize",
      "usedHeapSize",
    ];
    for (const key of heapStatisticsKeys) {
      expect(entry.beforeGC.heapStatistics[key]).toBeGreaterThanOrEqual(0);
      expect(entry.afterGC.heapStatistics[key]).toBeGreaterThanOrEqual(0);
    }

    const space = entry.afterGC.heapSpaceStatistics[0];
    expect(typeof space.spaceName).toBe("string");
    for (const key of ["spaceSize", "spaceUsedSize", "spaceAvailableSize", "physicalSpaceSize"]) {
      expect(space[key]).toBeGreaterThanOrEqual(0);
    }

    // stop() on an inactive profiler returns undefined rather than throwing.
    expect(profiler.stop()).toBeUndefined();
  });

  test("Symbol.dispose stops without returning a report", () => {
    const profiler = new GCProfiler();
    profiler.start();
    expect(profiler[Symbol.dispose]()).toBeUndefined();
    // Idempotent: a second dispose and a stop() after dispose both no-op.
    expect(profiler[Symbol.dispose]()).toBeUndefined();
    expect(profiler.stop()).toBeUndefined();
  });

  test("restart after stop", () => {
    const profiler = new GCProfiler();
    profiler.start();
    profiler.stop();
    profiler.start();
    Bun.gc(true);
    const report = profiler.stop();
    expect(report).not.toBeUndefined();
    expect(Array.isArray(report!.statistics)).toBe(true);
  });

  test("full collection does not report external memory growing", () => {
    const profiler = new GCProfiler();
    profiler.start();
    Bun.gc(true);
    const report = profiler.stop()!;
    const full = report.statistics.find(e => e.gcType === "MarkSweepCompact");
    expect(full).not.toBeUndefined();
    // JSC zeroes m_extraMemorySize before notifying observers of a full
    // collection, so a prologue sample would under-report and make external
    // memory appear to grow. The implementation reuses the epilogue value.
    expect(full!.beforeGC.heapStatistics.externalMemory).toBe(full!.afterGC.heapStatistics.externalMemory);
    expect(full!.beforeGC.heapStatistics.totalHeapSize).toBe(full!.afterGC.heapStatistics.totalHeapSize);
  });

  test("worker exiting with an open session does not crash", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          const { Worker } = require("node:worker_threads");
          const w = new Worker(
            'const { GCProfiler } = require("v8"); new GCProfiler().start();',
            { eval: true },
          );
          w.on("error", e => { console.error(e); process.exit(1); });
          w.on("exit", code => { console.log("worker exit " + code); });
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: "worker exit 0\n",
      stderr: "",
      exitCode: 0,
    });
  });
});

describe("--expose-gc", () => {
  async function run(...args: string[]) {
    await using process = Bun.spawn({ cmd: [bunExe(), ...args], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([
      process.stdout.text(),
      process.stderr.text(),
      process.exited,
    ]);
    return { stdout: stdout.trim(), stderr, exitCode };
  }

  test.concurrent("v8.setFlagsFromString() gives gc() to the contexts that node:vm makes afterwards", async () => {
    const script = `
      const v8 = require("node:v8"), vm = require("node:vm");
      const has = () => vm.runInNewContext("typeof gc");
      const before = vm.createContext({});
      const log = [has()];
      v8.setFlagsFromString("--expose-gc");
      log.push(has(), typeof globalThis.gc, vm.runInContext("typeof gc", before), vm.runInNewContext("gc")());
      v8.setFlagsFromString("--no-expose-gc");
      log.push(has());
      v8.setFlagsFromString("--expose_gc");
      log.push(has());
      v8.setFlagsFromString("--noexpose_gc");
      log.push(has());
      v8.setFlagsFromString("--stack-size=900 --expose-gc");
      log.push(has());
      console.log(JSON.stringify(log));
    `;
    const { stdout, stderr, exitCode } = await run("-e", script);
    expect(stderr).toBe("");
    // What Node prints.
    expect(JSON.parse(stdout)).toEqual([
      "undefined",
      "function",
      "undefined",
      "undefined",
      null,
      "undefined",
      "function",
      "undefined",
      "function",
    ]);
    expect(exitCode).toBe(0);
  });

  test.concurrent("on the command line gives gc() to the contexts of node:vm too", async () => {
    const { stdout, stderr, exitCode } = await run(
      "--expose-gc",
      "-p",
      `require("node:vm").runInNewContext("typeof gc")`,
    );
    expect(stderr).toBe("");
    expect(stdout).toBe("function");
    expect(exitCode).toBe(0);
  });
});

test("v8.promiseHooks sees the promises of code that was optimized before", async () => {
  const resolved = (value: number) => Promise.resolve(value);
  const awaits = async (value: number) => await value;
  const constructs = (value: number) => new Promise(resolve => resolve(value));
  for (let i = 0; i < 20_000; i++) {
    resolved(i);
    awaits(i);
    constructs(i);
  }
  await 0;

  const seen = new Set<unknown>();
  const stop = promiseHooks.onInit(promise => void seen.add(promise));
  const promises = [resolved(1), awaits(1), constructs(1)];
  stop();
  expect(promises.map(promise => seen.has(promise))).toEqual([true, true, true]);
});

describe.each(["the host", "a vm context"])("a v8.promiseHooks listener made in %s", place => {
  test.each([0, 1])("sees the promises of the host and of vm contexts beside %d other listeners", others => {
    const context = createContext({});
    const source = "seen => (promise, parent) => void seen.set(promise, parent)";
    const seen = new Map();
    const listener = (place === "the host" ? (0, eval)(source) : runInContext(source, context))(seen);
    const stops = [listener, ...Array(others).fill(() => {})].map(hook => promiseHooks.onInit(hook));
    try {
      const pair = "(parent => [parent, parent.then()])(Promise.resolve())";
      const pairs = [(0, eval)(pair), runInContext(pair, context), runInContext(pair, createContext({}))];
      expect(pairs.map(([parent, child]) => seen.get(child) === parent)).toEqual([true, true, true]);
    } finally {
      for (const stop of stops) stop();
    }
  });
});

test("the stack in the init hook of an await has the function that awaits", async () => {
  const source = "[Promise.resolve(), async function waits(promise) {\nawait promise;\nawait promise;\n}]";
  const [awaited, waits] = runInContext(source, createContext({}), "waits.js");
  const callers: unknown[] = [];
  const stop = promiseHooks.onInit((_, parent) => {
    if (parent === awaited) callers.push(new Error().stack!.split("\n")[2]?.replace(/:\d+\)$/, ")"));
  });
  try {
    await waits(awaited);
  } finally {
    stop();
  }
  expect(callers).toEqual(["    at waits (waits.js:2)", "    at waits (waits.js:3)"]);
});

test.each([1, 2])("Error.prepareStackTrace serves a context's error in an init listener, one of %d", listeners => {
  const context = createContext({});
  const [ContextError, read] = runInContext("Object.freeze(Error); [TypeError, error => error.stack]", context);
  const readInHelper = (error: Error) => error.stack;
  const { prepareStackTrace } = Error;
  const prepared: unknown[] = [];
  const others: unknown[] = [];
  const stops = [
    promiseHooks.onInit(() => {
      const error = new ContextError("text");
      prepared.push(error.stack, "seen" in error);
      others.push(new ContextError("object").stack, new ContextError("throws").stack);
      others.push(read(new ContextError()), readInHelper(new ContextError()));
    }),
  ];
  for (let i = 0; i < listeners; i++)
    stops.push(promiseHooks.onSettled(() => void others.push(new ContextError().stack)));
  if (listeners === 2) {
    stops.push(
      promiseHooks.onInit(runInContext("list => () => void list.push(new TypeError().stack)", context)(others)),
    );
  }
  try {
    Error.prepareStackTrace = (error, sites) => {
      if (Object.assign(error, { seen: true }).message === "object") return {};
      if (error.message === "throws") throw error;
      return `${error.constructor !== Error} ${prepareStackTrace!(error, sites).split("\n")[0]}`;
    };
    runInContext("Promise.resolve()", context);
    others.push(new ContextError().stack);
  } finally {
    Error.prepareStackTrace = prepareStackTrace;
    for (const stop of stops) stop();
  }
  expect(prepared).toEqual(["true TypeError: text", false]);
  expect(others).toEqual(Array(listeners === 2 ? 8 : 6).fill(expect.stringMatching(/^TypeError\b/)));
});

test("Error.captureStackTrace() keeps the frame of a function that awaits through a collection", async () => {
  const source = `
    async function inner() {
      await 1;
      const target = { get name() { for (let i = 0; i < 3; i++) Bun.gc(true); return "Error"; } };
      Error.captureStackTrace(target);
      return target.stack;
    }
    async function outer() {
      const stack = await inner();
      return stack;
    }
    outer().then(stack => console.log(stack.includes("at async outer")));`;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", source],
    env: { ...bunEnv, BUN_JSC_forceCodeBlockToJettisonDueToOldAge: "1", BUN_JSC_useZombieMode: "1" },
    stderr: "inherit",
  });
  expect(await proc.stdout.text()).toBe("true\n");
  expect(await proc.exited).toBe(0);
});

test("v8.promiseHooks does not see the promises of a ShadowRealm", () => {
  const realm = new ShadowRealm();
  const seen: unknown[] = [];
  const stop = promiseHooks.onInit(promise => void seen.push(promise));
  try {
    realm.evaluate("void Promise.resolve().then()");
  } finally {
    stop();
  }
  expect(seen).toEqual([]);
});

test.each(["exact", "extra parameter", "bound", "two"])(
  "v8.promiseHooks passes the same arguments to: %s",
  async kind => {
    const counts = new Set<string>();
    const make = (name: string) => {
      const note = (count: number) => void counts.add(`${name}:${count}`);
      function exact(_promise: unknown) {
        note(arguments.length);
      }
      function extra(_promise: unknown, _second: unknown, _third: unknown) {
        note(arguments.length);
      }
      return (kind === "bound" ? exact.bind(null) : kind === "extra parameter" ? extra : exact) as () => void;
    };
    const register = () =>
      promiseHooks.createHook({
        init: make("init"),
        before: make("before"),
        after: make("after"),
        settled: make("settled"),
      });
    const stops = kind === "two" ? [register(), register()] : [register()];
    try {
      for (let i = 0; i < 10; i++) await i;
    } finally {
      for (const stop of stops) stop();
    }
    expect([...counts].sort()).toEqual(["after:1", "before:1", "init:2", "settled:1"]);
  },
);

test("two v8.promiseHooks get the parent, and one anonymous frame of the module is below them", () => {
  const parent = Promise.resolve();
  const parents: unknown[] = [];
  const stacks: string[] = [];
  const register = () =>
    promiseHooks.createHook({
      init: (_promise, it) => void parents.push(it),
      settled: () => void stacks.push(new Error().stack!),
    });
  const stops = [register(), register()];
  parent.then();
  Promise.resolve();
  for (const stop of stops) stop();

  expect(parents.map(it => it === parent)).toEqual([true, true, false, false]);
  const frames = stacks.map(stack => stack.match(/\S+(?= \(internal:promise_hooks:)/g));
  expect(frames).toEqual([["<anonymous>"], ["<anonymous>"]]);
});

/** Prints the code of the error that ends the Worker, if any, and its exit code. */
const runInWorker = (source: string, resourceLimits?: object, env?: Record<string, string>) =>
  bunRun(
    [
      "-e",
      `new (require("worker_threads").Worker)(${JSON.stringify(source)}, ${JSON.stringify({ eval: true, resourceLimits })})
        .on("error", error => console.log(error.code))
        .on("exit", code => console.log(code));`,
    ],
    env,
  );

describe.concurrent("heap limit", () => {
  const leak = `const all = []; for (;;) all.push(new Array(1024).fill({}));`;
  const withoutCoreDump = isWindows ? [] : ["sh", "-c", 'ulimit -c 0; exec "$0" "$@"'];

  test("--max-old-space-size aborts the process", async () => {
    await using proc = Bun.spawn({
      cmd: [...withoutCoreDump, bunExe(), "--max-old-space-size=32", "-e", leak],
      env: bunEnv,
      stdout: "ignore",
      stderr: "pipe",
    });
    const [stderr] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect(stderr).toContain("JavaScript heap out of memory");
    expect(proc.signalCode ?? proc.exitCode).toBe(isWindows ? 134 : "SIGABRT");
  });

  test("long strings from buffers do not count", async () => {
    const script = `Array.from({ length: 30 }, () => Buffer.alloc(2 ** 21, "a").toString()).length + " " + v8.getHeapStatistics().heap_size_limit`;
    expect(await bunRun(["--max-old-space-size=32", "-p", script])).toSpawn(`30 ${32 * 2 ** 20}`);
  });

  test.each([
    ...["latin1", "ascii", "utf16le", "hex", "base64"].map(encoding => `buffer.toString("${encoding}")`),
    `new TextDecoder().decode(buffer)`,
  ])("long strings from %s and their parts do not count", async decode => {
    const script = `const buffer = Buffer.alloc(2 ** 22, "a");
          Array.from({ length: 20 }, (_, i) => ${decode}.slice(i % 2))
            .filter(string => string.charCodeAt(5)).length`;
    expect(await bunRun(["--max-old-space-size=16", "-p", script])).toSpawn("20");
  });

  test.each([
    ["in a loop", leak],
    [
      "of long strings",
      `const all = []; for (let i = 0; i < 100; i++) { all.push((i + "x").repeat(2 ** 20)); all[i].charCodeAt(5); }`,
    ],
    ["ahead of a loop", `const a = new Array(1e7).fill(0.5), b = new Array(1e6).fill(0.5); for (;;);`],
  ])("resourceLimits ends the worker alone: allocation %s", async (_, source) => {
    expect(await runInWorker(source, { maxOldGenerationSizeMb: 32 })).toMatchObject({
      stdout: "ERR_WORKER_OUT_OF_MEMORY\n1",
      exitCode: 0,
    });
  });

  test("resourceLimits ends the worker alone: allocation after long strings from buffers have died", async () => {
    const source = `
      let strings = Array.from({ length: 60 }, () => Buffer.alloc(5e6, "a").toString("latin1"));
      strings = undefined;
      Bun.gc(true);
      const all = []; for (let i = 0; i < 2e4; i++) all.push(new Array(1024).fill({}));`;
    // The end of a full collection finds the excess, and the loop can outrun a concurrent one.
    const env = { BUN_JSC_useConcurrentGC: "0" };
    expect(await runInWorker(source, { maxOldGenerationSizeMb: 32 }, env)).toMatchObject({
      stdout: "ERR_WORKER_OUT_OF_MEMORY\n1",
      exitCode: 0,
    });
  });

  test("the contents of buffers do not count after long strings from buffers have died", async () => {
    const source = `
      const v8 = require("v8");
      let strings = Array.from({ length: 40 }, () => Buffer.alloc(2 ** 23, "a").toString("latin1"));
      const buffers = Array.from({ length: 10 }, () => new Uint8Array(2 ** 23));
      strings = undefined;
      Bun.gc(true);
      setImmediate(() => console.log(buffers.length, v8.getHeapStatistics().used_heap_size < 2 ** 24));`;
    expect(await runInWorker(source, { maxOldGenerationSizeMb: 64 })).toSpawn("10 true\n0");
  });

  test.each([
    ["(func)", [4, 1, 2, 0, 11]],
    ["(func (loop))", [7, 1, 5, 0, 3, 64, 11, 11]],
  ])("--heapsnapshot-near-heap-limit with calls of %s in the loop", async (_, code) => {
    using dir = tempDir("heap-limit-wasm", {});
    await using proc = Bun.spawn({
      cmd: [
        ...withoutCoreDump,
        bunExe(),
        "--max-old-space-size=32",
        "--heapsnapshot-near-heap-limit=1",
        "-e",
        `const bytes = [0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 7, 5, 1, 1, 102, 0, 0, 10, ${code}];
         const { f } = new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array(bytes))).exports;
         const all = []; for (;;) { all.push(new Array(1024).fill(all)); f(); }`,
      ],
      cwd: String(dir),
      env: { ...bunEnv, BUN_JSC_useWasmIPInt: "0" },
      stdout: "ignore",
      stderr: "pipe",
    });
    const [stderr] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect(stderr).toContain("JavaScript heap out of memory");
    expect(readdirSync(String(dir)).filter(name => name.endsWith(".heapsnapshot"))).toHaveLength(1);
    expect(proc.signalCode ?? proc.exitCode).toBe(isWindows ? 134 : "SIGABRT");
  });
});

test.concurrent("a Worker ends while it samples allocations of node:vm code", async () => {
  expect(
    await runInWorker(`
      require("v8").startHeapProfile({ sampleInterval: 1 });
      require("vm").runInThisContext("Array.from({ length: 1e5 }, (_, i) => ({ i }))", { importModuleDynamically() {} });`),
  ).toSpawn("0");
});

test.concurrent("nothing runs behind a promise hook that ends its Worker", async () => {
  expect(
    await runInWorker(`
      require("v8").promiseHooks.onBefore(() => process.exit(7));
      Promise.resolve("handler\\n").then(require("fs").writeSync.bind(null, 1));`),
  ).toSpawn("7");
});

test.concurrent("a small Worker that reads its heap statistics does not outrun the collector", async () => {
  const source = `
    for (let round = 0, list; round < 100; round++) {
      for (let i = 0; i < 200; i++) list = new Array(128).fill(list);
      const { space_size } = require("v8").getHeapSpaceStatistics().find(it => it.space_name === "new_space");
      require("assert")(space_size < 8 * 2 ** 20);
    }`;
  expect(await runInWorker(source, { maxYoungGenerationSizeMb: 4 })).toSpawn("0");
});
