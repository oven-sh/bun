// ./addon-allocations/addon.cpp allocates in every way a native addon does and releases the blocks where addons do.
// It is built with the system's C++ compiler against the headers in src/runtime/napi, without node-gyp.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { rmSync } from "fs";
import {
  bunEnv,
  bunExe,
  isASAN,
  isDebug,
  isLinux,
  isMacOS,
  isWindows,
  strictSystemAllocatorEnv,
  tempDir,
} from "harness";
import { join, resolve } from "path";

const compiler = process.env.CXX || Bun.which("c++") || Bun.which("clang++") || Bun.which("g++");
const sources = join(import.meta.dir, "addon-allocations");

if (!isWindows && !compiler)
  console.error(
    "SKIPPED: test/napi/addon-allocations.test.ts: there is no C++ compiler: not in $CXX, no c++, clang++ or g++",
  );

// The addon uses POSIX threads and allocation functions.
describe.skipIf(isWindows || !compiler)("a native addon's allocations", () => {
  const folder = String(tempDir("addon-allocations", {}));
  afterAll(() => rmSync(folder, { recursive: true, force: true }));
  const addon = join(folder, "allocations.node");
  const weakStubs = join(folder, "weak-stubs.node");

  const exitLibrary = join(folder, "exit-instead-of-quick-exit.so");

  // exit() runs atexit handlers and static destructors. quick_exit() does not.
  const callsExit = isMacOS || isASAN;
  const variants: Record<string, { env: Record<string, string>; callsExit: boolean }> = {
    "the system allocator as it is": { env: { MallocDebugReport: "crash" }, callsExit },
    ...(isMacOS && { "the system allocator checking itself": { env: strictSystemAllocatorEnv, callsExit } }),
    ...(isLinux &&
      !callsExit && { "exit() in place of quick_exit()": { env: { LD_PRELOAD: exitLibrary }, callsExit: true } }),
  };

  async function run(script: string, args: string[], env: Record<string, string | undefined>) {
    await using child = Bun.spawn({
      cmd: [bunExe(), join(sources, script), ...args],
      env: { ...bunEnv, ...env },
      cwd: sources,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([child.stdout.text(), child.stderr.text(), child.exited]);
    return { stdout, stderr, exitCode, signalCode: child.signalCode };
  }

  // compiler-thread.js reads in its own stderr where the compiler threads are. `stderr` has the lines of the others.
  async function runBesideCompilerThreads(args: (string | number)[], env: Record<string, string | undefined>) {
    using logs = tempDir("addon-allocations-compiler-thread", {});
    const log = join(String(logs), "stderr");
    await using child = Bun.spawn({
      cmd: [bunExe(), join(sources, "compiler-thread.js"), ...args.map(String)],
      env: { ...bunEnv, ...env, COMPILER_LOG: log, BUN_JSC_logPhaseTimes: "1", BUN_JSC_reportFTLCompileTimes: "1" },
      cwd: sources,
      stdout: "pipe",
      stderr: Bun.file(log),
    });
    const [stdout, exitCode] = await Promise.all([child.stdout.text(), child.exited]);
    // The last tier writes its line in up to three pieces.
    const fromACompilerThread = /^(DFG\(Plan\) compiling |\[[^\]]+\] .* took: |Optimized | \(DFG: |\.$)/;
    const stderr = (await Bun.file(log).text()).split("\n").filter(line => line && !fromACompilerThread.test(line));
    return { stdout: stdout.replace(/^released by .*\n/gm, ""), stderr, exitCode, signalCode: child.signalCode };
  }

  async function compile(source: string, output: string) {
    await using compilation = Bun.spawn({
      cmd: [
        compiler!,
        "-std=c++17",
        "-O1",
        "-g",
        "-shared",
        "-fPIC",
        "-pthread",
        ...(isMacOS ? ["-undefined", "dynamic_lookup"] : []),
        "-I" + resolve(import.meta.dir, "../../src/runtime/napi"),
        join(sources, source),
        "-o",
        output,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    expect({ stderr: await compilation.stderr.text(), exitCode: await compilation.exited }).toEqual({
      stderr: expect.not.stringContaining("error"),
      exitCode: 0,
    });
  }

  beforeAll(async () => {
    await Promise.all([
      compile("addon.cpp", addon),
      compile("weak-stubs.cpp", weakStubs),
      ...(isLinux ? [compile("exit-instead-of-quick-exit.cpp", exitLibrary)] : []),
    ]);
  }, 120_000);

  const whenTheProcessEnds = ["released by an atexit handler", "released by a static destructor"];
  const whenTheEnvironmentEnds = [
    "released by an asynchronous cleanup hook",
    "released by an environment cleanup hook",
    "released by the finalizer of the instance data",
  ];
  // When a thread ends is not tied to when the process does.
  const whenAThreadEnds = ["released by a thread-local destructor"];

  // The addon of Dawn (the webgpu package) has such stubs. On macOS the loader looks in the runtime for a function to
  // put in their place only where the runtime's header has MH_WEAK_DEFINES.
  test("a Node-API function of the runtime takes the place of an addon's weak stub of it", async () => {
    const script = `console.log(require(${JSON.stringify(weakStubs)}).text);`;
    await using child = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([child.stdout.text(), child.stderr.text(), child.exited]);
    expect({ stdout, stderr, exitCode, signalCode: child.signalCode }).toEqual({
      stdout: "made by the runtime\n",
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  });

  describe.each(Object.keys(variants))("with %s", variant => {
    const { env, callsExit } = variants[variant];

    test.concurrent.each([
      { how: "the script returns", exitCode: 0, endsTheEnvironment: true },
      { how: "process.exit is called", exitCode: 7, endsTheEnvironment: false },
      { how: "an exception is not caught", exitCode: 1, endsTheEnvironment: false },
      { how: "a rejection is not handled", exitCode: 1, endsTheEnvironment: false },
      { how: "a worker returns", exitCode: 0, endsTheEnvironment: true },
      { how: "a worker calls process.exit", exitCode: 0, endsTheEnvironment: true },
      { how: "a busy worker is terminated", exitCode: 0, endsTheEnvironment: true },
      { how: "process.exit is called beside a busy worker", exitCode: 5, endsTheEnvironment: false },
    ])(
      "when $how, the process ends as it does without the addon",
      async ({ how, exitCode, endsTheEnvironment }) => {
        // Where the other threads are when the process ends differs from run to run.
        for (let repeat = 0; repeat < 3; repeat++) {
          const [without, withAddon] = await Promise.all([
            run("exit.js", [how], env),
            run("exit.js", [how], { ...env, ADDON: addon }),
          ]);
          expect(without).toMatchObject({ exitCode, signalCode: null });

          expect({ ...withAddon, stdout: withAddon.stdout.replace(/^released by .*\n/gm, "") }).toEqual(without);

          const released = new Set(withAddon.stdout.split("\n").filter(line => line.startsWith("released by ")));
          expect([...whenTheProcessEnds, ...whenTheEnvironmentEnds, ...whenAThreadEnds]).toEqual(
            expect.arrayContaining([...released]),
          );
          expect([...released]).toEqual(
            expect.arrayContaining([
              ...(callsExit ? whenTheProcessEnds : []),
              ...(endsTheEnvironment ? whenTheEnvironmentEnds : []),
            ]),
          );
        }
      },
      120_000,
    );

    test("finalizers release what the addon lent, and the addon reads what it wrote to the runtime's memory", async () => {
      const result = await run("ownership.js", [], { ...env, ADDON: addon });
      expect(result).toEqual({ stdout: expect.any(String), stderr: "", exitCode: 0, signalCode: null });
      // The collector scans the stack conservatively, so a few of the 620 values may stay.
      const report = JSON.parse(result.stdout.split("\n")[0]);
      expect(report.failures).toEqual([]);
      expect(report.blocksOnLoanAfterCollecting).toBeLessThan(10);
      expect(Number(/^finalizers that ran as the environment ended: (\d+)$/m.exec(result.stdout)?.[1])).toBeGreaterThan(
        0,
      );
    }, 120_000);

    test.concurrent("a message does not keep an external string", async () => {
      const result = await run("messages.js", [], { ...env, ADDON: addon });
      expect(result).toEqual({ stdout: expect.any(String), stderr: "", exitCode: 0, signalCode: null });
      const report = JSON.parse(result.stdout.split("\n")[0]);
      expect(report.intact).toBe(1000);
      expect(report.blocksOnLoan).toBeLessThan(10);
      // Copies take 100.
      expect(report.grownMiB).toBeLessThan(isASAN || isDebug ? 70 : 50);
    });

    test.concurrent.each([
      ...["workerData", "argv", "env", "message", "url", "error", "cleanup"],
      // The other thread names a property with a text that it has made itself.
      ...["nameOfMain", "nameOfWorker"],
    ])("another thread gets a copy of an external string: %s", async way => {
      const result = await run("threads.js", [way], { ...env, ADDON: addon });
      expect(result).toEqual({ stdout: expect.any(String), stderr: "", exitCode: 0, signalCode: null });
      const report = JSON.parse(result.stdout.replace(/^released by .*\n/gm, ""));
      expect(report.intact).toBe(20);
      expect(report.onLoan).toBeLessThan(10);
    });

    // The process has one symbol for a key of Symbol.for() and one string for the name of a property, for all
    // threads. Neither is made over the characters of an addon, also not where a part that is cut out of a lent string
    // names the property: a thread that makes the same name of a text of its own keeps none of the lender's blocks,
    // and each finalizer runs on the thread that lent.
    test.concurrent.each(["symbolOfMain", "symbolOfWorker", "partOfMain", "partOfWorker"])(
      "another thread that makes the same name keeps no external string: %s",
      async way => {
        const result = await run("shared-names.js", [way], { ...env, ADDON: addon });
        expect(result).toEqual({ stdout: expect.any(String), stderr: "", exitCode: 0, signalCode: null });
        const report = JSON.parse(result.stdout.replace(/^released by .*\n/gm, ""));
        expect(report.intact).toBe(20);
        expect(report.onLoan).toBeLessThan(10);
      },
    );

    // compiler-thread.js lends a string to a function that the last tier is compiling, and lets go of it. Which thread
    // lets go last depends on which is faster: the last tier of a fast build gets more to compile and more tries.
    const rounds = isASAN || isDebug ? 2 : 6;
    const reads = isDebug ? 200 : 1000;

    test.concurrent(
      "a compiler thread leaves the finalizer of an external string to the thread that lent it",
      async () => {
        const result = await runBesideCompilerThreads([rounds, reads], { ...env, ADDON: addon });
        expect(result).toEqual({
          stdout: JSON.stringify({ insideB3: rounds, onLoan: 0 }) + "\n",
          stderr: [],
          exitCode: 0,
          signalCode: null,
        });
      },
      120_000,
    );

    // The thread that lent is a Worker, which has ended when the compiler thread lets go: no thread is left that may
    // run the finalizer, and what it would read of the Worker is gone. AddressSanitizer sees the allocations of the
    // engine if Malloc is set.
    test.concurrent(
      "a compiler thread runs no finalizer of an external string when the thread that lent it has ended",
      async () => {
        const result = await runBesideCompilerThreads([rounds, reads, "worker"], {
          ...env,
          ADDON: addon,
          ...(isASAN && { Malloc: "1" }),
        });
        expect(result).toEqual({ stdout: expect.any(String), stderr: [], exitCode: 0, signalCode: null });
        const report = JSON.parse(result.stdout);
        expect(report.insideB3).toBe(rounds);
        // A block is back if its Worker was still ending when the compiler thread let go. After that it stays on loan.
        expect(report.onLoan).toBeLessThanOrEqual(rounds);
      },
      120_000,
    );

    test.concurrent("reading a message does not run the finalizer of an external string", async () => {
      const result = await run("names.js", [], { ...env, ADDON: addon });
      expect(result).toEqual({ stdout: expect.any(String), stderr: "", exitCode: 0, signalCode: null });
      expect(JSON.parse(result.stdout.split("\n")[0])).toEqual({ interrupted: 0, kept: 0 });
    });

    // What a lent string has named keeps the name, which is a string of the engine's own with characters of its own,
    // and not the lent string: that one goes back with a collection, while the mark, the measure, the listener or the
    // property is still there under its name.
    test.concurrent.each(["mark", "measure", "eventType", "property"])(
      "a name that is in use keeps no external string: %s",
      async way => {
        const result = await run("names-in-use.js", [way], { ...env, ADDON: addon });
        expect(result).toEqual({ stdout: expect.any(String), stderr: "", exitCode: 0, signalCode: null });
        const report = JSON.parse(result.stdout.split("\n")[0]);
        expect(report.inUse).toBe(20);
        expect(report.onLoan).toBeLessThan(10);
      },
    );

    // The runtime releases a lent string that it kept as a value. It keeps none as a name (names-in-use.js).
    test.concurrent.each([
      ...["headers", "searchParams", "formData", "cookieMap", "url", "urlAgain"],
      ...["searchParamsInOrder", "formDataInOrder"],
    ])("the finalizer of an external string can use what has released it: %s", async way => {
      const result = await run("reentry.js", [way], { ...env, ADDON: addon });
      expect(result).toEqual({ stdout: expect.any(String), stderr: "", exitCode: 0, signalCode: null });
      expect(result.stdout.split("\n")[0]).toBe("3");
    });

    test.concurrent("the caller gets what the finalizer of an external string throws", async () => {
      const result = await run("throws.js", [], { ...env, ADDON: addon });
      expect(result).toEqual({ stdout: expect.any(String), stderr: "", exitCode: 0, signalCode: null });
      expect(result.stdout.split("\n")[0]).toBe("none missed");
    });

    // AddressSanitizer sees the allocations of the engine if Malloc is set.
    test.skipIf(!isASAN)("the environment is there for the last finalizer of an external string", async () => {
      const result = await run("last-name.js", [], { ...env, ADDON: addon, Malloc: "1" });
      expect(result).toEqual({
        stdout: expect.stringMatching(/^exit 0 0$/m),
        stderr: "",
        exitCode: 0,
        signalCode: null,
      });
    });
  });
});
