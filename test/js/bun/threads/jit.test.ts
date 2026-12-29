// Shared code finds its VM in another way on each system, and the engine leaves the JIT off if that fails. WebKit's CI only tests Linux.
import { expect, test } from "bun:test";
import { bunExe, tempDir } from "harness";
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

test.concurrent.each([
  ["mock.module()", `mock.module("./constant.js", () => ({ constant() {} }))`],
  ["spyOn()", `spyOn(namespace, "constant")`],
])("optimized code of a Thread sees a constant that %s has replaced", async (_, replace) => {
  using dir = tempDir("threads-jit-constant", {
    "constant.js": `export const constant = () => {};`,
    "main.js": `
      import { noInline, numberOfDFGCompiles } from "bun:jsc";
      import { mock, spyOn } from "bun:test";
      import * as namespace from "./constant.js";
      import { constant } from "./constant.js";
      const original = constant, state = { calls: 0, found: 0, isReplaced: false };
      // The replacement comes during the search, which does not poll.
      function read(state, text) {
        state.found = text.indexOf("b");
        return state.isReplaced ? constant : null;
      }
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
