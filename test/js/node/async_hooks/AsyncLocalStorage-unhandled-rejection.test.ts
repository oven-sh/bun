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
    process.on("warning", warning => seen.push("warning (" + warning.name + "): " + als.getStore()));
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
  const modes: [flags: string[], how: string, expected: string[], exitCode?: number][] = [
    [[], "listener", ["unhandledRejection: store"]],
    [["--unhandled-rejections=none"], "listener", ["unhandledRejection: store"]],
    [["--unhandled-rejections=warn"], "listener", ["unhandledRejection: store", ...warnings]],
    [["--unhandled-rejections=warn"], "no-listener", warnings],
    [["--unhandled-rejections=warn-with-error-code"], "listener", ["unhandledRejection: store"]],
    [["--unhandled-rejections=warn-with-error-code"], "no-listener", warnings, 1],
    [["--unhandled-rejections=strict"], "listener", [...asUncaughtException, "unhandledRejection: store"]],
    [["--unhandled-rejections=strict"], "no-listener", [...asUncaughtException, ...warnings]],
    [["--unhandled-rejections=throw"], "listener", ["unhandledRejection: store"]],
    [["--unhandled-rejections=throw"], "no-listener", asUncaughtException],
    [
      ["--unhandled-rejections=throw"],
      "capture-callback",
      ["uncaughtExceptionMonitor (unhandledRejection, rejected): store", "capture callback (rejected): store"],
    ],
    [[], "listener-throws", ["unhandledRejection: store", ...listenerThrew]],
    [["--unhandled-rejections=none"], "listener-throws", ["unhandledRejection: store", ...listenerThrew]],
    // node gives up on the warning when the listener throws. bun emits it, from the rejection's store.
    [["--unhandled-rejections=warn"], "listener-throws", ["unhandledRejection: store", ...listenerThrew, ...warnings]],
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
  test.each(modes)("%j, %s", async (flags, how, expected, expectedExitCode = 0) => {
    const { stdout, exitCode } = await run(everyHandler, ...flags, how);
    expect({ stdout, exitCode }).toEqual({ stdout: expected, exitCode: expectedExitCode });
  });

  test("in a module, across a top-level await", async () => {
    using dir = tempDir("als-unhandled-rejection-esm", {
      "main.mjs": `
        import { AsyncLocalStorage } from "node:async_hooks";
        const als = new AsyncLocalStorage();
        process.on("unhandledRejection", reason => console.log(reason.message + ": " + als.getStore()));
        als.run("first", () => void Promise.reject(new Error("before the first await")));
        await null;
        als.run("second", () => void Promise.reject(new Error("after an await")));
        await new Promise(resolve => setTimeout(resolve, 1));
        als.enterWith("third");
        Promise.reject(new Error("after a timer and enterWith()"));
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.mjs"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim().split("\n"), stderr, exitCode }).toEqual({
      stdout: ["before the first await: first", "after an await: second", "after a timer and enterWith(): third"],
      stderr: "",
      exitCode: 0,
    });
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

  // One promise per way of rejecting it, each rejected in a store of its own. node's listener reads that
  // store for every one of them.
  test("every way a promise is rejected", async () => {
    const { stdout, stderr, exitCode } = await run(`
      const { AsyncLocalStorage } = require("node:async_hooks");
      const { EventEmitter, once } = require("node:events");
      const fs = require("node:fs");
      const als = new AsyncLocalStorage();
      const missing = require("node:path").join(__dirname, "no such file");
      const shapes = {
        "Promise.reject()": error => void Promise.reject(error()),
        "reject() in an executor": error => void new Promise((_, reject) => reject(error())),
        "an executor that throws": error => void new Promise(() => { throw error(); }),
        "an async function that throws": error => void (async () => { throw error(); })(),
        "an async function that throws after an await": error => void (async () => { await null; throw error(); })(),
        "an async function that awaits a rejected promise": error => void (async () => { await Promise.reject(error()); })(),
        "an async function that awaits a rejecting async function": error => { const inner = async () => { await null; throw error(); }; (async () => await inner())(); },
        "an async generator that throws after an await": error => void (async function* () { await null; throw error(); })().next(),
        "yield* of a rejecting async generator": error => { async function* inner() { await null; throw error(); } (async function* () { yield* inner(); })().next(); },
        "for await of a rejecting async generator": error => void (async () => { for await (const _ of (async function* () { await null; throw error(); })()); })(),
        "Promise.try()": error => void Promise.try(() => { throw error(); }),
        "Promise.withResolvers(), rejected from a timer": error => { const { reject } = Promise.withResolvers(); setTimeout(() => reject(error()), 1); },
        "a catch() handler that throws": error => void Promise.reject(new Error("caught")).catch(() => { throw error(); }),
        "a then() handler that throws": error => void Promise.resolve().then(() => { throw error(); }),
        "finally() with a handler that returns, on a rejected promise": error => void Promise.reject(error()).finally(() => {}),
        "await Promise.all() in an async function": error => void (async () => { await Promise.all([Promise.reject(error())]); })(),
        "Promise.resolve() of a thenable that rejects": error => void Promise.resolve({ then(_, reject) { reject(error()); } }),
        "await of a thenable that rejects": error => void (async () => { await { then(_, reject) { reject(error()); } }; })(),
        "Array.fromAsync()": error => void Array.fromAsync((async function* () { await null; throw error(); })()),
        "queueMicrotask()": error => queueMicrotask(() => void Promise.reject(error())),
        "process.nextTick()": error => process.nextTick(() => void Promise.reject(error())),
        "setImmediate()": error => setImmediate(() => void Promise.reject(error())),
        "setTimeout()": error => setTimeout(() => void Promise.reject(error()), 1),
        "an EventEmitter listener": error => { const emitter = new EventEmitter(); emitter.on("x", () => void Promise.reject(error())); setTimeout(() => emitter.emit("x"), 1); },
        "an EventTarget listener": error => { const target = new EventTarget(); target.addEventListener("x", () => void Promise.reject(error())); setTimeout(() => target.dispatchEvent(new Event("x")), 1); },
        "an fs callback": error => fs.readFile(missing, () => void Promise.reject(error())),
        "read() of a web stream that errors": error => { const stream = new ReadableStream({ start(controller) { setTimeout(() => controller.error(error()), 1); } }); stream.getReader().read(); },
        "then() with a rejection handler that throws, on a rejected fs.promises.readFile()": error => void fs.promises.readFile(missing).then(() => {}, () => { throw error(); }),
      };
      // bun rejects these with no async context current, so there is none to keep: the listener reads
      // what is current when the queue of rejections is drained. The first group is settled by a job
      // of the engine, the last one by native code from the event loop.
      const notYet = {
        "then() with no rejection handler, on a rejected promise": error => void Promise.reject(error()).then(() => {}),
        "a then() handler that returns a rejected promise": error => void Promise.resolve().then(() => Promise.reject(error())),
        "a finally() handler that returns a rejected promise": error => void Promise.resolve().finally(() => Promise.reject(error())),
        "an async function that returns a rejected promise": error => void (async () => Promise.reject(error()))(),
        "an async function that returns a rejecting async function's promise": error => { const inner = async () => { await null; throw error(); }; (async () => inner())(); },
        "resolve() of a rejected promise": error => void new Promise(resolve => resolve(Promise.reject(error()))),
        "Promise.all()": error => void Promise.all([Promise.reject(error())]),
        "Promise.race()": error => void Promise.race([Promise.reject(error())]),
        "events.once(), on 'error'": error => { const emitter = new EventEmitter(); once(emitter, "x"); setTimeout(() => emitter.emit("error", error()), 1); },
        "fs.promises.readFile() with no handler": () => void fs.promises.readFile(missing),
      };
      const names = [...Object.keys(shapes), ...Object.keys(notYet)];
      const seen = {};
      process.on("unhandledRejection", reason => {
        seen[names.includes(reason.message) ? reason.message : "fs.promises.readFile() with no handler"] = String(als.getStore());
        if (Object.keys(seen).length < names.length) return;
        const readsItsStore = name => seen[name] === name;
        console.log(JSON.stringify({
          "not in its store": Object.keys(shapes).filter(name => !readsItsStore(name)),
          "in its store by now": Object.keys(notYet).filter(readsItsStore),
        }));
      });
      for (const name of names) als.run(name, () => (shapes[name] ?? notYet[name])(() => new Error(name)));
    `);
    // When an engine or runtime change moves a shape into its store, move it up to `shapes`.
    expect({ stdout: JSON.parse(stdout[0]), stderr, exitCode }).toEqual({
      stdout: { "not in its store": [], "in its store by now": [] },
      stderr: "",
      exitCode: 0,
    });
  });

  test("a second listener still runs in the store after the first one throws", async () => {
    const { stdout, exitCode } = await run(`
      const { AsyncLocalStorage } = require("node:async_hooks");
      const als = new AsyncLocalStorage();
      process.on("unhandledRejection", () => {
        console.log("first listener: " + als.getStore());
        throw new Error("thrown by the first listener");
      });
      process.on("unhandledRejection", () => console.log("second listener: " + als.getStore()));
      process.on("uncaughtException", error => console.log("uncaughtException (" + error.message + "): " + als.getStore()));
      als.run("store", () => void Promise.reject(new Error("rejected")));
      // What is current when the queue of rejections is drained, and so what the throw is reported in.
      als.enterWith("entered at the top level");
    `);
    // node does not call the second listener.
    expect({ stdout, exitCode }).toEqual({
      stdout: [
        "first listener: store",
        "uncaughtException (thrown by the first listener): entered at the top level",
        "second listener: store",
      ],
      exitCode: 0,
    });
  });

  // expect(fn).toThrow() reports the rejections `fn` left, from inside the listener that called it.
  test("a listener that makes the queue of rejections drain again", async () => {
    const { stdout, exitCode } = await run(`
      const { AsyncLocalStorage } = require("node:async_hooks");
      const { expect } = require("bun:test");
      const als = new AsyncLocalStorage();
      process.on("uncaughtException", error => console.log("uncaughtException (" + error.message + "): " + als.getStore()));
      process.on("unhandledRejection", reason => {
        console.log("listener for " + reason.message + ": " + als.getStore());
        if (reason.message === "outer") {
          expect(() => als.run("inner", () => void Promise.reject(new Error("inner")))).not.toThrow();
          console.log("back in the listener for outer: " + als.getStore());
        }
        throw new Error("thrown by the listener for " + reason.message);
      });
      setTimeout(() => als.run("outer", () => void Promise.reject(new Error("outer"))), 1);
    `);
    expect({ stdout, exitCode }).toEqual({
      stdout: [
        "listener for outer: outer",
        "listener for inner: inner",
        // Outside the inner rejection's context is the listener that was running.
        "uncaughtException (thrown by the listener for inner): outer",
        "back in the listener for outer: outer",
        "uncaughtException (thrown by the listener for outer): undefined",
      ],
      exitCode: 0,
    });
  });

  // With no handler at all, --unhandled-rejections=throw ends the process or the worker from inside the
  // rejection's context, as node does: an 'exit' listener called from there reads its store.
  test("--unhandled-rejections=throw with no handler: the 'exit' listener of a worker, and of a process past 'beforeExit'", async () => {
    const { stdout, exitCode } = await run(
      `
        const { AsyncLocalStorage } = require("node:async_hooks");
        const { Worker } = require("node:worker_threads");
        const fs = require("node:fs");
        const inWorker = () => {
          const { AsyncLocalStorage } = require("node:async_hooks");
          const als = new AsyncLocalStorage();
          process.on("exit", () => require("node:worker_threads").parentPort.postMessage("'exit' listener of the worker: " + als.getStore()));
          als.run("store of the worker", () => void Promise.reject(new Error("rejected in a worker")));
        };
        const worker = new Worker("(" + inWorker + ")()", { eval: true });
        worker.on("message", console.log);
        worker.on("error", error => console.log("'error' of the worker: " + error.message));
        const als = new AsyncLocalStorage();
        process.on("exit", () => fs.writeSync(1, "'exit' listener of the process: " + als.getStore() + "\\n"));
        process.once("beforeExit", () => als.run("store", () => void Promise.reject(new Error("rejected in 'beforeExit'"))));
      `,
      "--unhandled-rejections=throw",
    );
    expect({ stdout: stdout.toSorted(), exitCode }).toEqual({
      stdout: [
        "'error' of the worker: rejected in a worker",
        "'exit' listener of the process: store",
        "'exit' listener of the worker: store of the worker",
      ],
      exitCode: 1,
    });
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
