// Shared code finds its VM in another way on each system, and the engine leaves the JIT off if that fails. WebKit's CI only tests Linux.
import { expect, test } from "bun:test";
import { bunEnv, bunExe } from "harness";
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
  const env = {
    ...baseline,
    BUN_JSC_traceBaselineJITExecution: "1",
    // MacroAssembler::probeDebug() never frees the function that prints a line of the trace.
    ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "detect_leaks=0"].filter(Boolean).join(":"),
  };
  const { stderr, exitCode } = await run([bunExe(), "--useJSThreads", "-e", source], {}, env);
  const runs = stderr.split("the Thread").map(part => /^JIT .* op_ret .* hot#/m.test(part));
  expect({ runs, exitCode }).toEqual({ runs: [true, true], exitCode: 0 });
});
