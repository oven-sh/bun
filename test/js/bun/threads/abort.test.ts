import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isCI, isDebug, isLinux, isWindows, tempDir } from "harness";
import { readdirSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import { names } from "./abort-fixture.js";

const fixture = join(import.meta.dir, "abort-fixture.js");
const limits = isDebug || isASAN ? { STEPS: "5", PATIENCE_MS: "60000" } : { STEPS: "20", PATIENCE_MS: "4000" };

async function run(cmd: string[], env = {}) {
  using dir = tempDir("threads-abort", {});
  await using proc = Bun.spawn({ cmd, cwd: String(dir), env: { ...bunEnv, ...limits, ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

const carriers = [
  ["one carrier", { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" }],
  ["eight carriers", { BUN_JSC_jsThreadCarriers: "8" }],
] as const;

function testCases(command: () => string[]) {
  describe.each(carriers)("%s", (_, env) => {
    test.concurrent.each(names)("%s", async name => {
      expect(await run([...command(), name], env)).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
    });
  });
}

describe("bun --useJSThreads", () => testCases(() => [bunExe(), "--useJSThreads", fixture]));

test.concurrent(
  "a collection that the aborting thread starts does not wait for the threads that it has told",
  async () => {
    // With this many listeners, it allocates blocks of handles on the slow path.
    const source = `
    const [controller, state] = [new AbortController(), { heard: 0 }];
    const onThread = fn => new Thread(fn).asyncJoin();
    const listen = signal => void (signal.onabort = () => Atomics.add(state, "heard", 1));
    const dependents = Array.from({ length: 100 }, () => AbortSignal.any([controller.signal]));
    const maker = onThread(() => {
      listen(controller.signal);
      state.hasBegun = true;
      while (!controller.signal.aborted) Bun.sleepSync(1);
      while (!Atomics.load(state, "heard")) new AbortController().signal;
    });
    while (!state.hasBegun) await Bun.sleep(1);
    for (let i = 0; i < 150; i++) await onThread(() => dependents.forEach(listen));
    await Promise.all([maker, onThread(() => controller.abort())]);
    process.on("exit", () => console.log(state.heard));`;
    const result = await run([bunExe(), "--useJSThreads", "-e", source], {
      BUN_JSC_jsThreadCarriers: "8",
      BUN_JSC_slowPathAllocsBetweenGCs: "4",
      BUN_JSC_useEdenCollectionsAtSlowPathAllocs: "1",
    });
    expect(result).toEqual({ stdout: "15001\n", stderr: "", exitCode: 0 });
  },
);

function compiled(entry: string) {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-abort-compiled", {});
    executable = join(String(dir), isWindows ? "abort.exe" : "abort");
    expect(await run([bunExe(), "compile", entry, "--outfile", executable])).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  return () => [executable];
}

describe("bun compile", () => testCases(compiled(fixture)));

function hasPidfds() {
  // Not reaped before the event loop runs again.
  Bun.spawn({ cmd: ["true"], stdio: ["ignore", "ignore", "ignore"] });
  return readdirSync("/proc/self/fd").some(fd => {
    try {
      return readlinkSync(`/proc/self/fd/${fd}`).includes("pidfd");
    } catch {}
  });
}

// A child can't catch a signal on Windows.
describe.skipIf(isWindows)("at an exit", () => {
  const fixture = join(import.meta.dir, "abort-at-exit-fixture.js");
  const cases = [
    ["TERM", "a listener of the signal that its Request was given exits"],
    ["TERM", "that listener is on the main thread"],
    ["TERM", "that listener throws"],
    ["TERM", "a listener of another Request on the same any() exits"],
    ["TERM", "its thread exits before it hears of the abort"],
    ["TERM", "an exit listener delivers the abort"],
    ["TERM", "an exit listener kills it"],
    ["TERM", "an exit listener checks that it is alive"],
    ["TERM", "an exit listener sends it another signal"],
    ["USR1", "it has a killSignal"],
    ["nothing", "its listener has been removed"],
    ["nothing", "a replaced kill() has spared it"],
    ["nothing", "another Thread exits"],
    ["nothing", "an exit listener starts it with an aborted signal"],
    ["nothing", "nothing is aborted"],
  ];

  function testChildren(command: () => string[], cases: string[][]) {
    describe.each(carriers)("%s", (_, env) => {
      test.concurrent.each(cases)("a child gets %s if %s", async (signal, name) => {
        const result = await run([...command(), name], { ...env, BUN_FEATURE_FLAG_NO_ORPHANS: undefined });
        const throws = name.endsWith("throws");
        expect({ ...result, stdout: result.stdout.trim().split("\n").sort() }).toEqual({
          stdout: [`Bun.spawn ${signal}`, `child_process ${signal}`],
          stderr: throws ? expect.stringContaining("error: fatal") : "",
          exitCode: throws ? 1 : 0,
        });
      });
    });
  }

  const lacksPidfds = isLinux && !isCI && !hasPidfds();

  describe.skipIf(lacksPidfds)("bun --useJSThreads", () =>
    testChildren(
      () => [bunExe(), "--useJSThreads", fixture],
      [
        ...cases,
        ["TERM", "that listener is in a Worker"],
        ["TERM", "the abort is delivered after the exit has killed it"],
      ],
    ),
  );

  describe.skipIf(lacksPidfds)("bun compile", () => testChildren(compiled(fixture), cases));

  test.concurrent.skipIf(!isLinux)("a child gets nothing on Linux without pidfds", async () => {
    const result = await run([bunExe(), "--useJSThreads", fixture, "its thread exits before it hears of the abort"], {
      BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1",
      BUN_FEATURE_FLAG_NO_ORPHANS: undefined,
    });
    expect({ ...result, stdout: result.stdout.trim().split("\n").sort() }).toEqual({
      stdout: ["Bun.spawn nothing", "child_process nothing"],
      stderr: "",
      exitCode: 0,
    });
  });
});
