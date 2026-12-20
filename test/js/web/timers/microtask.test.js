import { describe, expect, it } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

// https://github.com/oven-sh/bun/issues/9249
it("queueMicrotask.length is 1", () => {
  expect(queueMicrotask).toHaveLength(1);
});

it("queueMicrotask", async () => {
  // You can verify this test is correct by copy pasting this into a browser's console and checking it doesn't throw an error.
  var run = 0;

  await new Promise((resolve, reject) => {
    queueMicrotask(() => {
      if (run++ != 0) {
        reject(new Error("Microtask execution order is wrong: " + run));
      }
      queueMicrotask(() => {
        if (run++ != 3) {
          reject(new Error("Microtask execution order is wrong: " + run));
        }
      });
    });
    queueMicrotask(() => {
      if (run++ != 1) {
        reject(new Error("Microtask execution order is wrong: " + run));
      }
      queueMicrotask(() => {
        if (run++ != 4) {
          reject(new Error("Microtask execution order is wrong: " + run));
        }

        queueMicrotask(() => {
          if (run++ != 6) {
            reject(new Error("Microtask execution order is wrong: " + run));
          }
        });
      });
    });
    queueMicrotask(() => {
      if (run++ != 2) {
        reject(new Error("Microtask execution order is wrong: " + run));
      }
      queueMicrotask(() => {
        if (run++ != 5) {
          reject(new Error("Microtask execution order is wrong: " + run));
        }

        queueMicrotask(() => {
          if (run++ != 7) {
            reject(new Error("Microtask execution order is wrong: " + run));
          }
          resolve(true);
        });
      });
    });
  });

  {
    var passed = false;
    try {
      queueMicrotask(1234);
    } catch (exception) {
      passed = exception instanceof TypeError;
    }

    if (!passed) throw new Error("queueMicrotask should throw a TypeError if the argument is not a function");
  }

  {
    var passed = false;
    try {
      queueMicrotask();
    } catch (exception) {
      passed = exception instanceof TypeError;
    }

    if (!passed) throw new Error("queueMicrotask should throw a TypeError if the argument is empty");
  }
});

describe.concurrent("a native call that calls back does not run the queued jobs in the middle of a job", () => {
  const files = {
    "probe.js": `
      const server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
      let log;
      const sockets = await Promise.all(
        Array.from({ length: 3 }, () =>
          Bun.connect({ hostname: "127.0.0.1", port: server.port, socket: { data() {}, close: () => log.push("close") } }),
        ),
      );
      export function probe(where) {
        log = [];
        queueMicrotask(() => log.push("microtask"));
        process.nextTick(() => log.push("tick"));
        sockets.pop().terminate();
        console.log(where + ": " + log);
      }
    `,
    "jobs.test.js": `
      import { jest, test } from "bun:test";
      import { probe } from "./probe.js";
      test("tick", () => process.nextTick(probe, "tick"));
      test("microtask", async () => {
        await null;
        probe("microtask");
        await new Promise(setImmediate);
      });
      test("microtask, behind a test that an immediate ended", async () => {
        await null;
        probe("microtask");
      });
      test("fake timers", async () => {
        await null;
        const log = [];
        jest.useFakeTimers();
        setTimeout(() => queueMicrotask(() => log.push("microtask")), 1);
        setTimeout(() => log.push("timeout"), 2);
        jest.advanceTimersByTime(2);
        jest.useRealTimers();
        console.log("fake timers: " + log);
      });
    `,
    "immediate.js": `
      import { probe } from "./probe.js";
      process.once("uncaughtException", () => {});
      setImmediate(() => {
        queueMicrotask(() => {
          probe("microtask");
          process.exit(0);
        });
        throw new Error("from the immediate");
      });
    `,
  };

  it.each([
    [
      "that a test queued",
      ["test", "jobs.test.js"],
      ["tick: close", "microtask: close", "microtask: close", "fake timers: timeout"],
    ],
    ["that an immediate queued before it threw", ["immediate.js"], ["microtask: close"]],
  ])("%s", async (_, args, expected) => {
    using dir = tempDir("microtask-native-call", files);
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...args],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(
      stdout.split("\n").filter(line => line.includes(": ")),
      stderr,
    ).toEqual(expected);
    expect(exitCode).toBe(0);
  });
});
