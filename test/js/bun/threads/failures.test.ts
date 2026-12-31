import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isLinux, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { hasHardenedMalloc } from "../../../aot/hardened-malloc";

async function spawnWith(env: object, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr, exitCode };
}

const spawn = (...cmd: string[]) => spawnWith({}, ...cmd);
const prints = (...lines: string[]) => ({ stdout: lines.join("\n"), stderr: "", exitCode: 0 });
const fixture = join(import.meta.dir, "failures-fixture.js");
const dir = tempDir("threads-failures", {});
const executable = join(String(dir), isWindows ? "program.exe" : "program");

beforeAll(async () => {
  expect(await spawn(bunExe(), "compile", fixture, "--outfile", executable)).toMatchObject({ exitCode: 0 });
}, 120_000);

afterAll(() => dir[Symbol.dispose]());

describe.concurrent.each([
  ["from source", [bunExe(), "--useJSThreads", fixture]],
  ["compiled", [executable]],
])("%s", (_, cmd) => {
  describe("the exception of a thread that nobody joins", () => {
    test.each([
      "no listener",
      "no listener, async",
      "awaited: nobody joins",
      "awaited: nobody joins, async",
      "awaited: nobody joins, nested",
      "awaited: drops asyncJoin()",
      "awaited: drops asyncJoin(), async",
      "awaited: drops asyncJoin().then()",
    ])("ends the process: %s", async name => {
      const { stdout, stderr, exitCode } = await spawn(...cmd, name);
      expect({ stdout, errors: stderr.match(/^error: .*/gm), exitCode }).toEqual({
        stdout: "",
        errors: ["error: from the thread"],
        exitCode: 1,
      });
    });

    const uncaught = "uncaughtException the error on 0";
    test.each(
      Object.entries({
        "listener and monitor": ["monitor the error", uncaught],
        "awaited: a listener hears it": [uncaught, "goes on"],
        "a Worker drops asyncJoin()": ["worker error from the thread", "worker exit 1"],
        "capture callback": ["captured the error"],
        "undefined": ["uncaughtException undefined on 0"],
        "an object that only the listener gets": ["1,2 2"],
        "joined in the same turn": ["join the error", "join the error"],
        "asyncJoin in a microtask": ["asyncJoin the error"],
        "joined too late": [uncaught, "join the error"],
        "the thread is still running": [uncaught],
        "rejected at once": [uncaught],
        "rejected later": [uncaught, "join the error"],
        "rejected by another thread": [uncaught],
        "rejected during a join": ["unhandledRejection the error"],
        "the rejection has a handler": ["catch the error"],
        "its starter is busy while the main thread is not": ["join the error"],
        "its starter joins too late": ["join the error", uncaught],
        "its starter has ended": [uncaught],
        "starters end meanwhile": ["100 100"],
        "another realm": [uncaught],
        "termination": [],
        "in a Worker": ["worker error from the thread", "worker exit 1"],
      }),
    )("%s", async (name, lines) => {
      expect(await spawn(...cmd, name)).toEqual(prints(...lines));
    });

    const ofBlockedReporter =
      /^warn: Thread \d+ has failed, and the thread that would report it is blocked:\r?\nRangeError: nothing to produce\s+at produce .*\r?\n( +at .*\r?\n)*$/;
    async function runUntilWarning(name: string, then: "kill" | "end input", warning = ofBlockedReporter) {
      await using proc = Bun.spawn({
        cmd: [...cmd, name],
        env: bunEnv,
        stdin: "pipe",
        stderr: "pipe",
        timeout: 25_000,
      });
      let stderr = "";
      for await (const chunk of proc.stderr) {
        stderr += Buffer.from(chunk);
        if (!warning.test(stderr)) continue;
        if (then === "kill") {
          proc.kill();
          // On Windows the warning comes in pieces, so the kill can cut a later frame short.
          break;
        }
        proc.stdin.end();
      }
      expect(stderr).toMatch(warning);
      return { stdout: (await proc.stdout.text()).trim(), exitCode: await proc.exited };
    }

    test.each([
      ["the main thread waits on a Condition", "join the error"],
      ["the main thread waits on a typed array", ""],
      ["the main thread repeats a timed wait", ""],
      ["the main thread joins a consumer", ""],
      ["the main thread joins a starter that waits", ""],
    ])(
      "is printed while %s",
      async (name, stdout) => expect(await runUntilWarning(name, "kill")).toMatchObject({ stdout }),
      30_000,
    );

    test("can still be caught after it has been printed", async () => {
      expect(await runUntilWarning("a starter waits for the main thread's input", "end input")).toEqual({
        stdout: "join RangeError: nothing to produce",
        exitCode: 0,
      });
    }, 30_000);

    const ofWaitingJoin =
      /^warn: Thread \d+ has failed, but a join waits for its timers, servers and other work:\r?\nRangeError: nothing to produce\s+at produce .*\r?\n( +at .*\r?\n)*$/;
    test.each(["it has a server", "it has an interval, and is joined after it has failed"])(
      "is printed if the thread does not end: %s",
      async name => expect(await runUntilWarning(name, "kill", ofWaitingJoin)).toMatchObject({ stdout: "" }),
      30_000,
    );

    test("still goes to the joiner if the thread ends after it has been printed", async () => {
      expect(await runUntilWarning("it waits for the main thread's input", "end input", ofWaitingJoin)).toEqual({
        stdout: "join the error\nRangeError: nothing to produce",
        exitCode: 0,
      });
    }, 30_000);

    test.each(["a join", "an early asyncJoin"])("does not repeat beforeExit after %s", async join => {
      const name = `a slow beforeExit listener after ${join}`;
      expect(await spawn(...cmd, name)).toEqual(prints("join the error", "beforeExit"));
    });

    test.each([
      "an earlier thread computes",
      "an earlier thread is in a timed wait",
      "an earlier thread has a timer",
      "an earlier thread is in a system call",
      "the main thread is in a timed wait",
    ])("is not printed before a join while %s", async name => {
      expect(await spawn(...cmd, name)).toEqual(prints("join the error"));
    });
  });

  describe.each(["a timer", "asyncJoin()", "a server"])("a thread that waits for %s", waitsFor => {
    test.each(["awaits", "calls nextTick()", "throws"])("goes on after a listener for rejections %s", async job => {
      expect(await spawn(...cmd, "a listener for rejections queues a job", job, waitsFor)).toEqual(prints("done"));
    });
  });

  describe("the rejection of a promise that join() returns", () => {
    const reported = "unhandledRejection on the joiner";
    const handledLate = [reported, "later", "rejectionHandled on the joiner"];
    test.each(
      Object.entries({
        "the main thread joins": handledLate,
        "a thread joins": handledLate,
        "a joiner returns it": handledLate,
        "the thread that rejected it is still in its turn": [reported],
        "joined and handled in time": ["catch the error"],
        "a Worker joins before its exit": ["worker error from the thread", "worker exit 1"],
        "a Worker joins in a timer": ["worker error from the thread", "worker exit 1"],
        "a Worker joins in a top-level await": ["worker error from the thread", "worker exit 1"],
        "two threads report at once": ["2000"],
        "two threads report what the main thread made": ["2000"],
      }),
    )("%s", async (name, lines) => {
      expect(await spawn(...cmd, name)).toEqual(prints(...lines));
    });

    test.each([
      ["awaited: joins", ""],
      // An executable only takes this flag when it is built.
      ...(cmd[0] === executable ? [] : ["strict", "throw"]).map(it => [
        "awaited: joins",
        `--unhandled-rejections=${it}`,
      ]),
      ["awaited: joins, and a listener throws", ""],
    ])("ends the process during a top-level await: %s %s", async (name, BUN_OPTIONS) => {
      const { stderr, exitCode } = await spawnWith({ BUN_OPTIONS }, ...cmd, name);
      expect({ errors: stderr.match(/^error: .*/gm), exitCode }).toEqual({
        errors: ["error: from the thread"],
        exitCode: 1,
      });
    });

    test("does not wait for later threads", async () => {
      const { stderr, exitCode } = await spawn(...cmd, "joined before another thread gets busy");
      expect({ errors: stderr.match(/^error: .*/gm), exitCode }).toEqual({
        errors: ["error: from the thread"],
        exitCode: 1,
      });
    });
  });

  test.each([
    "a thread waits where a termination is deferred",
    "callbacks join a thread",
    "callbacks await a thread",
    "callbacks wait for the lock of a thread",
    // Under ASAN, this looks for leaks too.
    "a waitAsync() has yet to time out",
  ])("process.exit() keeps its code while %s", async name => {
    for (const option of ["BUN_JSC_jsThreadCarriers", "BUN_JSC_jsThreadsKeptApart"]) {
      const env = { BUN_DESTRUCT_VM_ON_EXIT: "1", [option]: "32" };
      expect(await spawnWith(env, ...cmd, name)).toEqual({ stdout: "", stderr: "", exitCode: 42 });
    }
  });

  // The second exit takes over after 5 seconds, so the spawns of other tests must not hold up the reply.
  test.serial.each(["a thread fails while the main thread exits", "the main thread fails while a thread exits"])(
    "an exit that is under way keeps its code: %s",
    async name => {
      await using proc = Bun.spawn({ cmd: [...cmd, name], env: bunEnv, stdin: "pipe", stderr: "pipe" });
      const line = "error: from the thread";
      const stdout = proc.stdout.text();
      let stderr = "";
      for await (const chunk of proc.stderr) {
        const wasPrinted = stderr.includes(line);
        stderr += Buffer.from(chunk);
        if (wasPrinted || !stderr.includes(line)) continue;
        proc.stdin.write("x");
        await proc.stdin.end();
      }
      expect({ stdout: await stdout, errors: stderr.match(/^error: .*/gm), exitCode: await proc.exited }).toEqual({
        stdout: "",
        errors: [line],
        exitCode: 42,
      });
    },
  );

  // The second one fails while the first waits, and then no other may run inside of that.
  test.serial("the finalizers of a thread that waits for another to exit don't pile up", async () => {
    const env = { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" };
    const result = await spawnWith(env, ...cmd, "finalizers throw while the process exits");
    expect(result).toMatchObject({
      stdout: "2",
      stderr: expect.stringContaining("error: from the thread"),
      exitCode: 1,
    });
  });

  test.each(["in a finalizer", "in a callback"])(
    "a thread that is terminated %s runs no further finalizer",
    async name => {
      expect(await spawn(...cmd, "terminate a Worker", name)).toEqual(prints("worker exit 1"));
    },
  );

  test("hold() throws where it would wait for its own thread's asyncHold()", async () => {
    expect(await spawn(...cmd, "hold() during asyncHold()")).toEqual(
      prints("held", "Lock is not recursive", "Lock is not recursive", "held"),
    );
  });

  test("a Condition does not release the asyncHold() of another thread", async () => {
    const refusal = (name: string) =>
      `join TypeError: Condition.prototype.${name} requires the lock to be held by this thread`;
    expect(await spawn(...cmd, "a wait during the asyncHold() of another thread")).toEqual(
      prints(refusal("asyncWait"), refusal("wait")),
    );
  });

  test.skipIf(!isLinux || isASAN)("new Thread() throws when its memory cannot be mapped", async () => {
    const limit = Number((await spawn(...cmd, "mapped kilobytes")).stdout) + 400_000;
    const within = (limit: number) =>
      spawn("sh", "-c", `ulimit -d ${limit} && exec "$@"`, "sh", ...cmd, "as many threads as can be mapped");
    const recovers = prints("RangeError", "true 2");
    if (!hasHardenedMalloc) return expect(await within(limit)).toEqual(recovers);

    // That malloc leaves a sixteenth of the limit unused. This is nearly all the room, so the first thread may be refused.
    const refusal = expect.stringContaining("RangeError: Cannot start another thread");
    expect(await within(limit)).toBeOneOf([recovers, { stdout: "", stderr: refusal, exitCode: 1 }]);
    for (let more = 100_000; more <= 1_200_000; more += 100_000) expect(await within(limit + more)).toEqual(recovers);
  });
});

test.concurrent.each(["--hot", "--watch"])("under %s, timers go on after a rejection from join()", async flag => {
  const cmd = [bunExe(), flag, "--useJSThreads", fixture, "joins and goes on"];
  await using proc = Bun.spawn({ cmd, env: bunEnv, stderr: "ignore" });
  const { value } = await proc.stdout.getReader().read();
  expect(new TextDecoder().decode(value)).toContain("goes on");
});

test.concurrent(
  "process.exitCode of a thread outlasts an error of Bun.serve that the main thread is printing",
  async () => {
    const code = /* js */ `
    const turns = new Int32Array(new SharedArrayBuffer(8));
    const thread = new Thread(() => {
      while (!Atomics.load(turns, 0)) Atomics.wait(turns, 0, 0);
      process.exitCode = 3;
      Atomics.store(turns, 1, 1);
      Atomics.notify(turns, 1);
    });
    const server = Bun.serve({
      port: 0,
      development: false,
      fetch() {
        throw Object.defineProperty(new Error(), "message", {
          get() {
            Atomics.store(turns, 0, 1);
            Atomics.notify(turns, 0);
            while (!Atomics.load(turns, 1)) Atomics.wait(turns, 1, 0);
            return "from the handler";
          },
        });
      },
    });
    await (await fetch(server.url)).text();
    await thread.asyncJoin();
    await server.stop(true);
    process.exit();
  `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "--useJSThreads", "-e", code], env: bunEnv, stderr: "pipe" });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect(stderr).toContain("error: from the handler");
    expect(exitCode).toBe(3);
  },
);

describe.concurrent.each(["from source", "compiled"])("the error of a node:worker_threads Worker, %s", mode => {
  const fixture = join(import.meta.dir, "worker-errors-fixture.js");
  const executable = join(String(dir), "worker-errors.exe");
  const cmd = mode === "compiled" ? [executable] : [bunExe(), "--useJSThreads", fixture];
  if (mode === "compiled") {
    beforeAll(async () => {
      expect(await spawn(bunExe(), "compile", fixture, "--outfile", executable)).toMatchObject({ exitCode: 0 });
    }, 120_000);
  }

  test.each([
    "a thread that reports success",
    "a thread that fails too",
    "a Lock that is never released",
    "a thread that awaits what never comes",
  ])('comes first if an "exit" listener waits for %s', async name => {
    expect(await spawn(...cmd, name)).toEqual(prints("error first"));
  });

  test('comes before the "exit" listeners, which still run, if its threads have ended', async () => {
    expect(await spawn(...cmd, "no thread any more")).toEqual(prints("error first", "message from the listener"));
  });

  test.each(["the main thread", "a Thread"])(
    'comes after the "exit" listeners if it has started no thread, and its parent is %s',
    async parent => {
      expect(await spawn(...cmd, "no thread", parent)).toEqual(prints("message from the listener", "error first"));
    },
  );
});
