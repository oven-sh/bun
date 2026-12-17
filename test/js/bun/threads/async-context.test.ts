import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows } from "harness";
import { join } from "node:path";

describe.concurrent.each([
  ["a VM for each Thread", {}],
  ["Threads that share a VM", { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" }],
])("the AsyncLocalStorage store of an event, with %s", (_, env) => {
  async function passes(name: string) {
    const cmd = [bunExe(), "--useJSThreads", join(import.meta.dir, "async-context-fixture.cjs"), name];
    await using proc = Bun.spawn({ cmd, env: { ...bunEnv, ...env }, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
  }

  test.each([
    "MessagePort",
    "BroadcastChannel",
    "AbortSignal.timeout()",
    "PerformanceObserver",
    "Worker",
    "unhandledRejection on a Thread leaves the main thread's store alone",
    "unhandledRejection of the main thread's promise that a Thread rejects",
    "unhandledRejection of a Thread's promise that another Thread rejects",
    "unhandledRejection keeps its store alive while its Thread waits",
  ])("%s", passes);

  test.skipIf(isWindows).each(["a signal's first listener, added on a Thread"])("%s", passes);
});
