import { AsyncLocalStorage } from "async_hooks";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

// node keeps the async context a promise is rejected in with the rejection, and calls what handles
// it as unhandled in that context ('unhandledRejection', and what the --unhandled-rejections mode
// adds). Every expectation below that names no difference is node v26.3.0's output.
describe.concurrent("the handlers of an unhandled rejection run in the async context it was rejected in", () => {
  async function run(script: string, ...args: string[]) {
    const flags = args.filter(arg => arg.startsWith("--"));
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...flags, "-e", script, ...args.filter(arg => !arg.startsWith("--"))],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout: stdout.trim().split("\n"), stderr, exitCode };
  }

  test("the store of the run() that rejects it, not of the one that created it or of a later enterWith()", async () => {
    const { stdout, stderr, exitCode } = await run(`
      const { AsyncLocalStorage } = require("node:async_hooks");
      const als = new AsyncLocalStorage();
      const seen = {};
      process.on("unhandledRejection", reason => {
        seen[reason.message] = String(als.getStore());
        // What a listener enters ends with it: the next rejection's listener is not in it.
        als.enterWith("entered by the listener");
      });
      process.on("rejectionHandled", () => (seen.rejectionHandled = String(als.getStore())));
      process.on("exit", () => console.log(JSON.stringify(seen)));

      als.run("A", () => void Promise.reject(new Error("Promise.reject() in run()")));
      Promise.reject(new Error("no store"));
      als.run("B", async () => {
        await null;
        throw new Error("async function, after an await");
      });
      let reject;
      als.run("created", () => void new Promise((_, r) => (reject = r)));
      als.run("rejected", () => reject(new Error("created in one run(), rejected in another")));
      let late;
      als.run("C", () => (late = Promise.reject(new Error("handled late"))));
      setTimeout(() => {
        als.run("handler", () => late.catch(() => {}));
        als.enterWith("entered in a timer");
        Promise.reject(new Error("after enterWith() in a timer"));
      }, 1);
      // Entered after the rejections above: not what their listeners see.
      als.enterWith("entered at the top level");
    `);
    expect({ stdout: JSON.parse(stdout[0]), stderr, exitCode }).toEqual({
      stdout: {
        "Promise.reject() in run()": "A",
        "no store": "undefined",
        "async function, after an await": "B",
        "created in one run(), rejected in another": "rejected",
        "handled late": "C",
        "rejectionHandled": "undefined",
        "after enterWith() in a timer": "entered in a timer",
      },
      stderr: "",
      exitCode: 0,
    });
  });

  test("a promise rejected before the listener is added, and before the first AsyncLocalStorage is made", async () => {
    const { stdout, stderr, exitCode } = await run(`
      Promise.reject(new Error("rejected before any AsyncLocalStorage"));
      const { AsyncLocalStorage } = require("node:async_hooks");
      const als = new AsyncLocalStorage();
      als.run("store", () => void Promise.reject(new Error("rejected before the listener is added")));
      als.enterWith("entered at the top level");
      process.on("unhandledRejection", reason => console.log(reason.message + ": " + als.getStore()));
    `);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: ["rejected before any AsyncLocalStorage: undefined", "rejected before the listener is added: store"],
      stderr: "",
      exitCode: 0,
    });
  });

  test("what the listener schedules and rejects is in the store it runs in", async () => {
    const { stdout, stderr, exitCode } = await run(`
      const { AsyncLocalStorage } = require("node:async_hooks");
      const als = new AsyncLocalStorage();
      const seen = {};
      let first = true;
      process.on("unhandledRejection", reason => {
        seen[reason.message] = String(als.getStore());
        if (!first) return;
        first = false;
        process.nextTick(() => (seen["nextTick from the listener"] = String(als.getStore())));
        queueMicrotask(() => (seen["microtask from the listener"] = String(als.getStore())));
        setTimeout(() => {
          seen["timer from the listener"] = String(als.getStore());
          console.log(JSON.stringify(seen));
        }, 1);
        Promise.reject(new Error("rejected by the listener"));
        als.run("inner", () => void Promise.reject(new Error("rejected by the listener in run()")));
      });
      als.run("outer", () => void Promise.reject(new Error("rejected")));
    `);
    expect({ stdout: JSON.parse(stdout[0]), stderr, exitCode }).toEqual({
      stdout: {
        "rejected": "outer",
        "nextTick from the listener": "outer",
        "microtask from the listener": "outer",
        "timer from the listener": "outer",
        "rejected by the listener": "outer",
        "rejected by the listener in run()": "inner",
      },
      stderr: "",
      exitCode: 0,
    });
  });

  // argv: "no-listener" and "capture-callback" add no 'unhandledRejection' listener, "listener-throws" makes it throw.
  const everyHandler = `
    const { AsyncLocalStorage } = require("node:async_hooks");
    const als = new AsyncLocalStorage();
    const how = process.argv.at(-1);
    const seen = [];
    if (how !== "no-listener" && how !== "capture-callback")
      process.on("unhandledRejection", () => {
        seen.push("unhandledRejection: " + als.getStore());
        if (how === "listener-throws") throw new Error("thrown by the listener");
      });
    const ofUncaught = name => (error, origin) => seen.push(name + " (" + origin + ", " + error.message + "): " + als.getStore());
    process.on("uncaughtExceptionMonitor", ofUncaught("uncaughtExceptionMonitor"));
    if (how === "capture-callback") process.setUncaughtExceptionCaptureCallback(error => seen.push("capture callback (" + error.message + "): " + als.getStore()));
    else process.on("uncaughtException", ofUncaught("uncaughtException"));
    // node gives up on the warning when the listener throws, bun does not.
    if (how !== "listener-throws") process.on("warning", warning => seen.push("warning (" + warning.name + "): " + als.getStore()));
    process.on("exit", () => console.log(seen.join("\\n")));
    als.run("store", () => void Promise.reject(new Error("rejected")));
  `;
  // node restores the context before what the listener threw gets to these.
  const listenerThrew = [
    "uncaughtExceptionMonitor (uncaughtException, thrown by the listener): undefined",
    "uncaughtException (uncaughtException, thrown by the listener): undefined",
  ];
  const asUncaughtException = [
    "uncaughtExceptionMonitor (unhandledRejection, rejected): store",
    "uncaughtException (unhandledRejection, rejected): store",
  ];
  const warnings = [
    "warning (UnhandledPromiseRejectionWarning): store",
    "warning (UnhandledPromiseRejectionWarning): store",
  ];
  const modes: [flags: string[], how: string, expected: string[]][] = [
    [[], "listener", ["unhandledRejection: store"]],
    [["--unhandled-rejections=none"], "listener", ["unhandledRejection: store"]],
    [["--unhandled-rejections=warn"], "listener", ["unhandledRejection: store", ...warnings]],
    [["--unhandled-rejections=warn"], "no-listener", warnings],
    [["--unhandled-rejections=warn-with-error-code"], "listener", ["unhandledRejection: store"]],
    [["--unhandled-rejections=strict"], "listener", [...asUncaughtException, "unhandledRejection: store"]],
    [["--unhandled-rejections=throw"], "listener", ["unhandledRejection: store"]],
    [["--unhandled-rejections=throw"], "no-listener", asUncaughtException],
    [
      ["--unhandled-rejections=throw"],
      "capture-callback",
      ["uncaughtExceptionMonitor (unhandledRejection, rejected): store", "capture callback (rejected): store"],
    ],
    [[], "listener-throws", ["unhandledRejection: store", ...listenerThrew]],
    [["--unhandled-rejections=none"], "listener-throws", ["unhandledRejection: store", ...listenerThrew]],
    [["--unhandled-rejections=warn"], "listener-throws", ["unhandledRejection: store", ...listenerThrew]],
    [
      ["--unhandled-rejections=warn-with-error-code"],
      "listener-throws",
      ["unhandledRejection: store", ...listenerThrew],
    ],
    [
      ["--unhandled-rejections=strict"],
      "listener-throws",
      [...asUncaughtException, "unhandledRejection: store", ...listenerThrew],
    ],
    [["--unhandled-rejections=throw"], "listener-throws", ["unhandledRejection: store", ...listenerThrew]],
  ];
  test.each(modes)("%j, %s", async (flags, how, expected) => {
    const { stdout, exitCode } = await run(everyHandler, ...flags, how);
    expect({ stdout, exitCode }).toEqual({ stdout: expected, exitCode: 0 });
  });

  test("a promise rejected in a node:vm context, and in a worker", async () => {
    const { stdout, stderr, exitCode } = await run(`
      const { Worker } = require("node:worker_threads");
      const { AsyncLocalStorage } = require("node:async_hooks");
      const vm = require("node:vm");
      const als = new AsyncLocalStorage();
      process.on("unhandledRejection", reason => console.log(reason.message + ": " + als.getStore()));
      als.run("store", () => vm.runInContext('Promise.reject(new Error("rejected in a node:vm context")); 0', vm.createContext({})));
      const inWorker = () => {
        const { AsyncLocalStorage } = require("node:async_hooks");
        const als = new AsyncLocalStorage();
        process.on("unhandledRejection", reason => require("node:worker_threads").parentPort.postMessage(reason.message + ": " + als.getStore()));
        als.run("store of the worker", () => void Promise.reject(new Error("rejected in a worker")));
      };
      new Worker("(" + inWorker + ")()", { eval: true }).on("message", console.log);
    `);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: ["rejected in a node:vm context: store", "rejected in a worker: store of the worker"],
      stderr: "",
      exitCode: 0,
    });
  });

  // These are rejected by a job of the engine that runs with no async context, so there is none to keep.
  test.todo("a promise derived with then() or finally() from a rejected one", async () => {
    const { stdout } = await run(`
      const { AsyncLocalStorage } = require("node:async_hooks");
      const als = new AsyncLocalStorage();
      process.on("unhandledRejection", reason => console.log(reason.message + ": " + als.getStore()));
      als.run("A", () => void Promise.reject(new Error("then() with no rejection handler")).then(() => {}));
      als.run("B", () => void Promise.resolve().finally(() => Promise.reject(new Error("finally() returns a rejected promise"))));
    `);
    expect(stdout).toEqual(["then() with no rejection handler: A", "finally() returns a rejected promise: B"]);
  });

  test("bun test: the test after one that leaves an unhandled rejection is not in its store", async () => {
    using dir = tempDir("als-unhandled-rejection-bun-test", {
      "leak.test.js": `
        const { AsyncLocalStorage } = require("node:async_hooks");
        const { test } = require("bun:test");
        const als = new AsyncLocalStorage();
        test("rejects in a store", async () => {
          als.run("store of the first test", () => void Promise.reject(new Error("left unhandled")));
          await new Promise(resolve => setImmediate(resolve));
        });
        test("the next test", async () => {
          console.log("store in the next test: " + als.getStore());
          await null;
          console.log("after an await: " + als.getStore());
        });
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "leak.test.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toContain("left unhandled");
    expect({
      stdout: stdout.split("\n").filter(line => line.includes("store") || line.includes("await")),
      exitCode,
    }).toEqual({
      stdout: ["store in the next test: undefined", "after an await: undefined"],
      exitCode: 1,
    });
  });
});

// A rejection waits for the end of the turn with the async context it happened in. One that gets its
// handler meanwhile must not keep that context's stores any longer than it waits.
test("a rejection handled within its turn does not keep the store it was rejected in", async () => {
  const als = new AsyncLocalStorage<object>();
  const N = 1000;
  const refs: WeakRef<object>[] = [];
  const noop = () => {};
  for (let i = 0; i < N; i++) {
    const store = { payload: new Uint8Array(16 * 1024) };
    refs.push(new WeakRef(store));
    als.run(store, () => {
      const rejected = Promise.reject(new Error("handled one step late"));
      queueMicrotask(() => rejected.catch(noop));
    });
  }
  const alive = () => refs.filter(ref => ref.deref() !== undefined).length;
  for (let i = 0; i < 20 && alive() > N / 10; i++) {
    await new Promise(resolve => setTimeout(resolve, 10));
    Bun.gc(true);
  }
  expect(alive()).toBeLessThanOrEqual(N / 10);
});
