// Shared code finds its VM in another way on each system, and the engine leaves the JIT off if that fails. WebKit's CI only tests Linux.
import { expect, test } from "bun:test";
import { bunEnv, bunExe } from "harness";
import { dependsOnLoad } from "../../../../scripts/ci-retries";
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

// One at a time: a Thread that gets no core for too long is taken for stuck.
test.each([
  ["nothing", "", true],
  ["a server", `Bun.serve({ port: 0, fetch: () => new Response() }).unref();`, false],
  ["a UDP socket", `(await Bun.udpSocket({ hostname: "127.0.0.1" })).unref();`, false],
  [
    "a channel to a child",
    `await Bun.spawn([process.execPath, "--version"], { ipc() {}, stdout: "ignore" }).exited;`,
    false,
  ],
  ["its standard input", `Bun.stdin.stream().getReader().read();`, false],
])("whether busy Threads queue up in a process that has opened %s", async (_, open, queues) => {
  const source = `${open}
    const functions = Array.from({ length: 200 }, (_, i) => new Function("return " + i));
    const warmUp = () => functions.forEach(f => f());
    warmUp();
    await new Thread(warmUp).asyncJoin();
    const state = { running: 0 }, promises = [];
    for (; promises.length < 12; await new Promise(setImmediate)) {
      promises.push(new Thread(() => {
        warmUp();
        const count = Atomics.add(state, "running", 1) + 1;
        for (const end = performance.now() + 120; performance.now() < end; );
        Atomics.sub(state, "running", 1);
        return count;
      }).asyncJoin());
    }
    console.log((await Promise.all(promises)).sort((a, b) => a - b)[6]);
    process.exit();`;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--useJSThreads", "-e", source],
    env: { ...bunEnv, BUN_JSC_useJSThreadsJIT: "1", BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadsKeptApart: "512" },
    stdin: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: expect.stringMatching(/^\d+\n$/), stderr: "", exitCode: 0 });
  expect(Number(stdout), dependsOnLoad)[queues ? "toBeLessThanOrEqual" : "toBeGreaterThan"](3);
});
