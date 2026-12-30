// Shared code finds its VM in another way on each system, and the engine leaves the JIT off if that fails. WebKit's CI only tests Linux.
import { describe, expect, test } from "bun:test";
import { bunExe, isASAN, isLinux, isWindows, libcPathForDlopen, tempDir } from "harness";
import { mkfifo } from "mkfifo";
import { dependsOnLoad } from "../../../../scripts/ci-retries";
import { countOf, noFreeCore } from "./backlog";
import { interpreted, run } from "./schedules";

const command = interpreted("jit-fixture.js");
const baseline = { BUN_JSC_useJSThreadsJIT: "1", BUN_JSC_useDFGJIT: "0", BUN_JSC_useConcurrentJIT: "0" };

test.concurrent.each(["the main thread", "a Thread"])("what %s has compiled is not compiled again", async first => {
  const env = { ...baseline, BUN_JSC_reportBaselineCompileTimes: "1" };
  const { stdout, stderr, exitCode } = await run([...command(), first], {}, env);
  expect({
    stdout,
    compiled: stderr.split("the others").map(part => part.match(/(?<=Optimized )jit\w+/g)?.sort() ?? []),
    // The full stop of a report is written separately, so another thread's report can come in between.
    stderr: stderr.replace(/^Optimized .*|^\.$/gm, "").trim(),
    exitCode,
  }).toEqual({
    stdout: JSON.stringify(Array(6).fill({ caught: 1000, fromHost: 4, overflows: 4 })) + "\n",
    compiled: [["jitRecurses", "jitThrows", "jitWorks"], []],
    stderr: "the others",
    exitCode: 0,
  });
});

// Code with a trace is not shared, but finds its VM in the same way.
test.concurrent("the main thread and a Thread run Baseline code", async () => {
  const source = `
    function hot() {}
    function work() {
      for (let i = 0; i < 100; i++) hot();
    }
    work();
    console.error("the Thread");
    new Thread(work).join();`;
  const env = { ...baseline, BUN_JSC_traceBaselineJITExecution: "1" };
  const { stderr, exitCode } = await run([bunExe(), "--useJSThreads", "-e", source], {}, env);
  const runs = stderr.split("the Thread").map(part => /^JIT .* op_ret .* hot#/m.test(part));
  expect({ runs, exitCode }).toEqual({ runs: [true, true], exitCode: 0 });
});

test.concurrent("Error.captureStackTrace() keeps the code of async callers while it waits", async () => {
  const source = `
    const error = new Error();
    const state = { step: 0 };
    const reach = step => (Atomics.store(state, "step", step), Atomics.notify(state, "step"));
    const waitFor = step => {
      for (let seen; (seen = Atomics.load(state, "step")) < step; ) Atomics.wait(state, "step", seen);
    };
    Error.prepareStackTrace = (_, sites) => {
      if (state.step) Bun.gc(true);
      else reach(1), waitFor(3);
      return sites.map(site => site.getFunctionName()).join();
    };
    const formatter = new Thread(() => error.stack);
    waitFor(1);

    let chain = async function inner() {
      await new Promise(setImmediate);
      reach(2);
      Error.captureStackTrace(error);
    };
    for (let i = 0; i < 8; i++) chain = new Function("next", "return async function f" + i + "() { await next(); }")(chain);
    const capturer = new Thread(chain);
    waitFor(2);
    for (let i = 0; i < 5; i++) Bun.gc(true);
    reach(3);
    formatter.join();
    await capturer.asyncJoin();
    console.log(error.stack);`;
  const env = { ...baseline, BUN_JSC_forceCodeBlockToJettisonDueToOldAge: "1" };
  expect(await run([bunExe(), "--useJSThreads", "-e", source], {}, env)).toMatchObject({
    stdout: "inner,f0,f1,f2,f3,f4,f5,f6,f7\n",
    stderr: "",
    exitCode: 0,
  });
});

// The replacement comes during the search, which does not poll.
const readsConstant = `
  export function read(state, text) {
    state.found = text.indexOf("b");
    return state.isReplaced ? constant : null;
  }`;
const importsConstant = `
  import * as namespace from "./constant.js";
  import { constant } from "./constant.js";
  ${readsConstant}`;
const hasConstantInContext = `
  import vm from "node:vm";
  const source = ${JSON.stringify(`export const constant = () => {}; ${readsConstant}`)};
  const record = new vm.SourceTextModule(source, { context: vm.createContext() });
  await record.link(() => {});
  await record.evaluate();
  const { namespace } = record, { constant, read } = namespace;`;

test.concurrent.each([
  ["mock.module()", importsConstant, `mock.module("./constant.js", () => ({ constant() {} }))`],
  ["spyOn()", importsConstant, `spyOn(namespace, "constant")`],
  ["spyOn() of a vm module", hasConstantInContext, `spyOn(namespace, "constant")`],
])("optimized code of a Thread sees a constant that %s has replaced", async (_, define, replace) => {
  using dir = tempDir("threads-jit-constant", {
    "constant.js": `export const constant = () => {};`,
    "main.js": `
      import { noInline, numberOfDFGCompiles } from "bun:jsc";
      import { mock, spyOn } from "bun:test";
      ${define}
      const original = constant, state = { calls: 0, found: 0, isReplaced: false };
      noInline(read);
      const reader = new Thread(() => {
        for (let i = 0; !numberOfDFGCompiles(read); i++) read({ calls: 0, found: 0, isReplaced: !(i & 1) }, "ab");
        for (const text = Buffer.alloc(1 << 26, "a").toString("latin1"); ; state.calls++) {
          const seen = read(state, text);
          if (seen) return seen !== original;
        }
      });
      while (Atomics.load(state, "calls") < 2);
      ${replace};
      state.isReplaced = true;
      console.log(reader.join());`,
  });
  const env = { BUN_JSC_useJSThreadsJIT: "1", BUN_JSC_useConcurrentJIT: "0" };
  const { stdout, stderr, exitCode } = await run([bunExe(), "--useJSThreads", `${dir}/main.js`], {}, env);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "true\n", stderr: "", exitCode: 0 });
});

test.concurrent.skipIf(isWindows)("mock.module() does not wait for a Thread that is reading a pipe", async () => {
  using dir = tempDir("threads-jit-mock", {
    "main.js": `
      import { mock } from "bun:test";
      import fs from "node:fs";
      const path = import.meta.dir + "/fifo";
      const reader = new Thread(() => {
        const form = new FormData();
        form.append("file", Bun.file(path));
        new Response(form);
        return "read";
      });
      // Returns once the Thread has opened the pipe, which it reads until it is closed.
      const fd = fs.openSync(path, "w");
      mock.module("never-loaded", () => ({}));
      fs.closeSync(fd);
      console.log(reader.join());`,
  });
  mkfifo(`${dir}/fifo`, 0o600);
  const env = { BUN_JSC_useJSThreadsJIT: "1" };
  const { stdout, stderr, exitCode } = await run([bunExe(), "--useJSThreads", `${dir}/main.js`], {}, env);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "read\n", stderr: "", exitCode: 0 });
});

test.concurrent("a Worker exits while code of its Thread is being compiled", async () => {
  using dir = tempDir("threads-jit-worker", {
    "worker.js": `
      import { numberOfDFGCompiles } from "bun:jsc";
      const factor = 3, body = Array(60).fill("x = x * factor + 1 | 0;").join("");
      const functions = Array.from({ length: 40 }, (_, n) => eval("x => {" + body + "return x + " + n + "}"));
      await new Thread(() => {
        for (let i = 0; !numberOfDFGCompiles(functions[0]); i++) for (const f of functions) f(i);
      }).asyncJoin();`,
    "main.js": `
      import { once } from "node:events";
      import { Worker } from "node:worker_threads";
      const exits = Array.from({ length: 4 }, () => once(new Worker(import.meta.dir + "/worker.js"), "exit"));
      console.log((await Promise.all(exits)).join());`,
  });
  const env = { BUN_JSC_useJSThreadsJIT: "1", BUN_JSC_validateDoesGC: "0" };
  const { stdout, stderr, exitCode } = await run([bunExe(), "--useJSThreads", `${dir}/main.js`], {}, env);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "0,0,0,0\n", stderr: "", exitCode: 0 });
});

// The limit does not apply to root. The leak check of ASAN needs a native thread.
test.concurrent.skipIf(!isLinux || isASAN || process.getuid!() === 0)(
  "code is optimized and Bun.gc() returns if no compiler thread can start",
  async () => {
    const source = `
    const { symbols } = require("bun:ffi").dlopen(${JSON.stringify(libcPathForDlopen())}, { setrlimit: { args: ["i32", "ptr"], returns: "i32" } });
    await new Thread(() => {}).asyncJoin();
    Bun.gc(true);
    const RLIMIT_NPROC = 6, result = symbols.setrlimit(RLIMIT_NPROC, new BigUint64Array([1n, 1n]));
    function hot() {}
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < 1e5; i++) hot();
      Bun.gc(true);
    }
    console.log(result, require("bun:jsc").numberOfDFGCompiles(hot));`;
    // Nothing may start a helper thread before the limit is set.
    const env = {
      BUN_JSC_useJSThreadsJIT: "1",
      BUN_JSC_useConcurrentJIT: "1",
      BUN_JSC_numberOfGCMarkers: "1",
      BUN_JSC_thresholdForJITAfterWarmUp: "100000",
    };
    const result = await run([bunExe(), "--useJSThreads", "-e", source], {}, env);
    // With assertions, each native thread that cannot start is logged.
    expect(result).toMatchObject({ stdout: "0 1\n", exitCode: 0 });
  },
);

// Most run one at a time: a Thread that gets no core for too long is taken for stuck.
describe("a queue of busy Threads", () => {
  /** Each defines `input()`, which waits for some. */
  const inputs = Object.entries({
    "HTTP": `const url = serve(), input = () => fetch(url);`,
    "UDP": `let got;
      const socket = await Bun.udpSocket({ hostname, socket: { data: () => got() } });
      const input = () => new Promise(resolve => ((got = resolve), socket.send("a", socket.port, hostname)));`,
    "IPC": `let got;
      const child = Bun.spawn([process.execPath, "-e", "process.on('message', () => process.send(0))"], { ipc: () => got(), stdout: "ignore", stderr: "ignore" });
      const input = () => new Promise(resolve => ((got = resolve), child.send(0)));
      await input();`,
    "stdin": `const reader = Bun.stdin.stream().getReader(), input = () => (require("fs").writeSync(2, "\\0"), reader.read());`,
  });
  /** `queue()` starts Threads that warm up for so many milliseconds. The program prints how many have started by then, or 4. */
  const startedDuringWarmUp = (time: number, source: string) =>
    countOf(
      `const cold = Array.from({ length: ${time} }, (_, i) => new Function("return -" + i)), batch = { started: 0 };
      cold.forEach(f => f());
      const queue = length => Array.from({ length }, () => new Thread(() => {
        if (Atomics.add(batch, "started", 1) === 3) return 4;
        for (let i = 0; i < cold.length && batch.started < 4; i++) {
          cold[i]();
          for (const end = performance.now() + 1; performance.now() < end; );
        }
        return batch.started;
      }).asyncJoin().then(exitWith));
      const firstStart = async () => { while (!Atomics.load(batch, "started")) await new Promise(setImmediate); };
      ${source}`,
      // A warm-up then lasts through a gap of 50 ms.
      { ...noFreeCore, BUN_JSC_jsThreadTimeSlice: "10000" },
    );

  test.each([
    ["without input", "queue(12);"],
    ["with an idle server", "serve(); queue(12);"],
    ["after a fetch()", "await fetch(serve()); queue(12);"],
    [
      "if it has been started over many turns",
      "for (let i = 0; i < 12; i++) queue(1), await new Promise(setImmediate);",
    ],
    ["if one timer has started all of it", "await Bun.sleep(1); queue(12);"],
  ])("runs on few VMs while they warm up, %s", async (_, source) => {
    expect(await startedDuringWarmUp(500, source), dependsOnLoad).toBeLessThanOrEqual(3);
  });

  test.each([...inputs, ["a timer's Thread", "const input = async () => (await Bun.sleep(1), new Thread(() => {}));"]])(
    "gets more VMs while they warm up, after input from %s",
    async (_, define) => {
      const source = `${define} queue(12); await firstStart(); for (;;) await input(), await Bun.sleep(20);`;
      expect(await startedDuringWarmUp(3000, source), dependsOnLoad).toBeGreaterThan(3);
    },
  );

  test("gets more VMs while they warm up, after a timer's Thread if another Thread has started it", async () => {
    const source = `new Thread(() => void queue(12)); await firstStart(); setTimeout(() => new Thread(() => {}), 200);`;
    expect(await startedDuringWarmUp(3000, source), dependsOnLoad).toBeGreaterThan(3);
  });

  test("gets more VMs while they warm up, if input has met an earlier queue", async () => {
    const source = `const url = serve();
      for (const first = start(100, 2); Bun.peek.status(first) === "pending"; ) await fetch(url);
      await start(1, 50);
      queue(12);`;
    expect(await startedDuringWarmUp(3000, source), dependsOnLoad).toBeGreaterThan(3);
  });

  test("does not keep a timer's Thread waiting until one of them ends", async () => {
    const source = `start(12, 250);
      while (Atomics.load(state, "started") < 2) await new Promise(setImmediate);
      await Bun.sleep(1);
      exitWith(await new Thread(() => Atomics.load(state, "running")).asyncJoin());`;
    expect(await countOf(source), dependsOnLoad).toBeGreaterThan(0);
  });

  test.concurrent("gets on while a timer replaces each that ends", async () => {
    const source = `let inFlight = 6, ended = 0;
      const next = () => start(1, 70).then(() => (inFlight--, ended++));
      Promise.all(Array.from({ length: inFlight }, next)).then(() => exitWith(ended));
      for (; ended < 30; await Bun.sleep(1)) for (; inFlight < 6; inFlight++) next();
      exitWith(ended);`;
    expect(await countOf(source, noFreeCore), dependsOnLoad).toBeLessThan(30);
  });

  // Of 80, a carrier takes some into its own queue.
  test.concurrent.each([30, 80])("of %d gets on while a timer keeps starting more", async count => {
    const source = `const first = start(${count}, 2);
      setInterval(() => start(4, 2), 1);
      exitWith((await first).length);`;
    expect(await countOf(source)).toBe(count);
  });

  test.concurrent("starts those that spin for each other while a timer keeps starting more", async () => {
    const source = `const gate = { missing: 6 };
      const spinners = Array.from({ length: gate.missing }, () => new Thread(() => {
        for (Atomics.sub(gate, "missing", 1); Atomics.load(gate, "missing"); );
      }).asyncJoin());
      start(100, 0);
      setInterval(() => start(4, 0), 1);
      exitWith((await Promise.all(spinners)).length);`;
    expect(await countOf(source, { ...noFreeCore, BUN_JSC_jsThreadsKeptApart: "0" })).toBe(6);
  });
});
