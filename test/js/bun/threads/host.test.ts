import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isLinux, isWindows, libcPathForDlopen, tempDir } from "harness";
import { join } from "node:path";

type Options = {
  files?: Record<string, string>;
  env?: Record<string, string>;
  args?: string[];
  executable?: string;
  exitsWithLiveVM?: boolean;
};

// LeakSanitizer takes what a live VM owns for leaked.
const withoutLeakCheck = { ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "detect_leaks=0"].filter(Boolean).join(":") };

async function run(
  source: string,
  { files, env, args = ["--useJSThreads", "main.js"], executable, exitsWithLiveVM }: Options = {},
) {
  using dir = tempDir("threads-host", { "main.js": source, ...files });
  await using proc = Bun.spawn({
    cmd: [executable ?? bunExe(), ...args],
    // The collector's timer would make up for a missing wakeup.
    env: { ...bunEnv, BUN_GC_TIMER_DISABLE: "1", ...env, ...(exitsWithLiveVM && withoutLeakCheck) },
    cwd: String(dir),
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim().split(/\r?\n/), stderr, exitCode };
}

type Result = Awaited<ReturnType<typeof run>>;

// Those that need no flag or variable of their own. They also run as parts of one compiled executable.
const programs: { name: string; main: string; worker: string; expected: Result; exitsWithLiveVM?: boolean }[] = [];

function check(name: string, main: string, expected: Result, options?: Options) {
  test.concurrent(name, async () => expect(await run(main, options)).toEqual(expected));
  if (!options?.args && !options?.env)
    programs.push({
      name,
      main,
      worker: options?.files?.["worker.js"] ?? "",
      expected,
      exitsWithLiveVM: options?.exitsWithLiveVM,
    });
}

function prints(name: string, source: string, stdout: string[], options?: Options & { exitCode?: number }) {
  check(name, source, { stdout, stderr: "", exitCode: options?.exitCode ?? 0 }, options);
}

function fails(name: string, source: string, stdout: string[], message: string, exitCode = 1) {
  check(name, source, { stdout, stderr: expect.stringContaining(message), exitCode });
}

const gate = `
  function gate() {
    const state = { open: 0 };
    return {
      open() { Atomics.store(state, "open", 1); Atomics.notify(state, "open"); },
      wait() { while (!Atomics.load(state, "open")) Atomics.wait(state, "open", 0); },
    };
  }`;

// Starts a thread in each state that a thread can be in, and returns when all are there.
const busyThreads = `${gate}
  for (const stay of [
    () => { for (;;); },
    () => { for (;;) globalThis.garbage = [{}]; },
    () => gate().wait(),
    () => setInterval(() => {}, 1e6),
    () => Bun.serve({ port: 0, fetch: () => new Response() }),
    async () => { for (;;) await null; },
    () => {},
  ]) {
    const started = gate();
    new Thread(() => { started.open(); stay(); });
    started.wait();
  }`;

describe("the flag", () => {
  const source = `console.log(typeof Thread, typeof Lock, typeof Condition, typeof ThreadLocal);`;
  const present = ["function function function function"];
  prints("off", source, ["undefined undefined undefined undefined"], { args: ["main.js"] });
  prints("bun run", source, present, { args: ["run", "--useJSThreads", "main.js"] });
  prints("bun -e", "", present, { args: ["--useJSThreads", "-e", source] });
  prints("BUN_OPTIONS", source, present, { args: ["main.js"], env: { BUN_OPTIONS: "--useJSThreads" } });
  prints("BUN_JSC_useJSThreads", source, present, { args: ["main.js"], env: { BUN_JSC_useJSThreads: "1" } });
  prints("fork() hands it on", `require("node:child_process").fork("child.js");`, present, {
    args: ["--useJSThreads", "main.js"],
    files: { "child.js": source },
  });
});

describe("the event loop of a thread", () => {
  prints(
    "runs while the main thread is blocked in join()",
    `new Thread(() => {
       setTimeout(() => { console.log("timeout"); setImmediate(() => console.log("immediate")); }, 1);
       queueMicrotask(() => console.log("microtask"));
       console.log("function");
     }).join();
     console.log("joined");`,
    ["function", "microtask", "timeout", "immediate", "joined"],
  );

  prints(
    "keeps the process alive",
    `process.on("beforeExit", () => console.log("beforeExit", Thread.current.id));
     process.on("exit", () => console.log("exit", Thread.current.id));
     new Thread(() => { new Thread(() => setTimeout(() => console.log("nested"), 20)); });`,
    ["nested", "beforeExit 0", "exit 0"],
  );

  prints(
    "can start in beforeExit",
    `process.once("beforeExit", () => new Thread(() => setTimeout(() => console.log("late"), 1)));`,
    ["late"],
  );

  prints(
    "what was unref'd ends with the thread",
    `let ticks = 0;
     const channel = new BroadcastChannel("name");
     const url = new Thread(() => {
       setInterval(() => ticks++, 1).unref();
       const listener = new BroadcastChannel("name");
       listener.onmessage = () => ticks++;
       listener.unref();
       const server = Bun.serve({ port: 0, fetch: () => new Response() });
       server.unref();
       return server.url.href;
     }).join();
     ticks = 0;
     channel.postMessage(1);
     channel.close();
     console.log(await new Thread(async () => {
       await Bun.sleep(5);
       return fetch(url).then(() => "open", () => "closed");
     }).asyncJoin(), ticks);`,
    ["closed 0"],
  );

  prints(
    "a client that connects again does not keep it alive",
    `using server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data(socket) { socket.write("+OK\\r\\n"); } } });
     const { hostname, port } = server;
     await new Thread(async function connect() {
       (await Bun.connect({ hostname, port, socket: { data() {}, close() { setTimeout(connect, 1); } } })).unref();
     }).asyncJoin();
     console.log(await new Thread(() => (globalThis.client = new Bun.RedisClient("redis://127.0.0.1:" + port)).ping()).asyncJoin());`,
    ["OK"],
  );

  prints(
    "does not hold up a collection while it sleeps",
    `${gate}
     const woken = gate(), state = { done: 0 };
     const thread = new Thread(async () => {
       await Bun.file("main.js").text();
       woken.open();
       await Atomics.waitAsync(state, "done", 0).value;
     });
     woken.wait();
     for (let i = 0; i < 3; i++) Bun.gc(true);
     Atomics.store(state, "done", 1);
     Atomics.notify(state, "done");
     thread.join();
     console.log("collected");`,
    ["collected"],
  );

  prints(
    "frees what it has allocated while it sleeps",
    `${gate}
     const { existsSync } = require("node:fs");
     const opened = gate();
     let databases, alive;
     new Thread(() => {
       databases = Array.from({ length: 20 }, (_, i) => new (require("bun:sqlite").Database)(i + ".db"));
       for (const database of databases) database.run("PRAGMA journal_mode = WAL; PRAGMA synchronous = OFF; CREATE TABLE t (x)");
       // The SQLite of macOS would keep the file.
       for (const database of databases) database.fileControl(require("bun:sqlite").constants.SQLITE_FCNTL_PERSIST_WAL, 0);
       alive = setInterval(() => {}, 1e6);
       setImmediate(opened.open);
     });
     opened.wait();
     console.log(existsSync("10.db-wal"));
     databases = null;
     while (existsSync("10.db-wal")) { Bun.gc(true); await Bun.sleep(20); }
     clearInterval(alive);`,
    ["true"],
  );

  prints(
    "drops the timeout of a wait that has been notified",
    `console.log(await new Thread(async () => {
       const array = new Int32Array(new SharedArrayBuffer(4)), results = new Set();
       for (let i = 0; i < 200; i++) {
         const { value } = Atomics.waitAsync(array, 0, 0, 1 + (i % 5));
         Atomics.notify(array, 0);
         results.add(await value);
       }
       await Bun.sleep(10);
       return [...results].join();
     }).asyncJoin());`,
    ["ok"],
  );

  prints(
    "finishes work that comes back after the thread has ended",
    `const { promise, resolve } = Promise.withResolvers();
     const [text] = new Thread(() => {
       const rewriter = new HTMLRewriter().on("a", { async element(a) { await promise; } });
       return [rewriter.transform(new Response("<a></a>")).text()];
     }).join();
     resolve();
     text.then(console.log);`,
    ["<a></a>"],
  );

  prints(
    "has the realm's clock and arguments",
    `const ask = () => JSON.stringify([performance.timeOrigin, process.argv, process.execArgv, Bun.main, Bun.argv]);
     const before = performance.now();
     const [there, now] = new Thread(() => [ask(), performance.now()]).join();
     console.log(there === ask(), before <= now && now <= performance.now());`,
    ["true true"],
  );

  prints(
    "has the realm's Bun.main",
    `Bun.main = "a";
     console.log(new Thread(() => (Bun.main += "b")).join(), Bun.main);`,
    ["ab ab"],
    { env: { BUN_DESTRUCT_VM_ON_EXIT: "1" } },
  );

  const evaluated = `new Thread(() => console.log(process._eval));`;
  prints("has the source of -e", "", [evaluated], { args: ["--useJSThreads", "-e", evaluated] });

  prints(
    "isMainThread tells a Worker from the main realm, whichever thread asks first",
    `console.log(...new Thread(() => [Bun.isMainThread, require("node:worker_threads").isMainThread, require("node:worker_threads").threadId]).join());`,
    ["true true 0"],
  );
});

describe("the timer of another thread", () => {
  for (const clear of [
    "clearTimeout(timer)",
    "clearInterval(timer)",
    "timer.close()",
    "timer[Symbol.dispose]()",
    "clearTimeout(+timer)",
    "clearTimeout(String(+timer))",
  ]) {
    prints(
      clear,
      `for (const delay of [1, 1e6]) {
         const timer = setTimeout(() => console.log("fired"), delay);
         console.log(new Thread(() => { Bun.sleepSync(2); ${clear}; return timer._destroyed; }).join(), timer._destroyed);
       }`,
      ["true true", "true true"],
    );
  }

  prints(
    "clearImmediate(immediate)",
    `const immediate = setImmediate(() => console.log("fired"));
     console.log(new Thread(() => { clearImmediate(immediate); return immediate._destroyed; }).join());`,
    ["true"],
  );

  for (const release of ["clearInterval(timer)", "clearInterval(id)", "timer.unref()"]) {
    prints(
      `${release} lets it end`,
      `${gate}
       const armed = gate();
       let timer, id;
       const thread = new Thread(() => { timer = setInterval(() => {}, 1e6); id = +timer; armed.open(); });
       armed.wait();
       console.log(timer.hasRef());
       ${release};
       console.log(timer.hasRef());
       thread.join();`,
      ["true", "false"],
    );
  }

  prints(
    "ref()",
    `const timer = setTimeout(() => console.log("fired", Thread.current.id), 30).unref();
     console.log(new Thread(() => timer.ref().hasRef()).join());`,
    ["true", "fired 0"],
  );

  prints(
    "refresh()",
    `let count = 0;
     const timer = setTimeout(() => {
       console.log("fired", Thread.current.id);
       if (++count < 2) setImmediate(() => new Thread(() => timer.refresh()).join());
     }, 1);`,
    ["fired 0", "fired 0"],
  );

  prints(
    "refresh() after its thread has ended",
    `new Thread(() => setTimeout(() => console.log("fired", Thread.current.id !== 0), 1)).join().refresh();`,
    ["fired true", "fired true"],
  );

  prints(
    "ids are not used twice",
    `const take = () => Array.from({ length: 1100 }, () => +setTimeout(() => {}, 1));
     const ids = [take(), ...[1, 2, 3].map(() => new Thread(take)).map(thread => thread.join()), take()];
     console.log(new Set(ids.flat()).size);`,
    ["5500"],
  );

  prints(
    "a deadline that is cleared after the continuation has moved",
    `const { promise, resolve } = Promise.withResolvers();
     (async () => {
       const deadline = setTimeout(() => console.log("late"), 1e6);
       await promise;
       clearTimeout(deadline);
       console.log(Thread.current.id !== 0);
     })();
     new Thread(resolve);`,
    ["true"],
  );

  prints(
    "races with its owner",
    `const timers = [], state = { stop: false };
     for (let i = 0; i < 16; i++) timers.push(setInterval(() => {}, 1));
     const threads = [0, 1, 2].map(() => new Thread(async () => {
       for (let i = 0; i < 2000; i++) {
         const timer = timers[i % 16];
         timer.unref().refresh().ref().hasRef();
         if (i % 7 === 0) clearInterval(+Atomics.exchange(timers, i % 16, setInterval(() => {}, 1)));
         if (i % 100 === 0) await Bun.sleep(0);
       }
       for (const timer of timers) clearInterval(timer);
     }));
     await Promise.all(threads.map(thread => thread.asyncJoin()));
     console.log(timers.every(timer => timer._destroyed));`,
    ["true"],
  );
});

describe.each([
  ["exit", undefined],
  ["exit that destroys the VM", { BUN_DESTRUCT_VM_ON_EXIT: "1" }],
])("%s", (_, env) => {
  const onExit = `process.on("exit", code => console.log("exit", code));`;

  prints("after threads have ended", `${onExit} new Thread(() => { process.exitCode = 4; });`, ["exit 4"], {
    env,
    exitCode: 4,
  });

  prints("process.exit() ends the threads", `${onExit} ${busyThreads} process.exit(3);`, ["exit 3"], {
    env,
    exitCode: 3,
  });

  for (const [state, wait] of Object.entries({
    "is idle": "",
    "is in join()": "thread.join();",
    "awaits": "await thread.asyncJoin();",
    "spins": "for (;;);",
    "spins in a timer": "setTimeout(() => { for (;;); });",
    "is in a system call": "Bun.sleepSync(1e6);",
  })) {
    prints(
      `process.exit() in a thread while the main thread ${state}`,
      `${onExit} ${busyThreads}
       const thread = new Thread(() => {
         Bun.sleepSync(10);
         try { process.exit(5); } finally { console.log("went on"); }
       });
       ${wait}`,
      ["exit 5"],
      { env, exitCode: 5, exitsWithLiveVM: state === "is in a system call" },
    );
  }

  prints(
    "process.exit() in every thread waits for the listeners",
    `process.on("exit", code => { Bun.sleepSync(20); console.log("exit", code); });
     for (let i = 0; i < 4; i++) new Thread(() => process.exit(6));
     Bun.sleepSync(10);
     process.exit(6);`,
    ["exit 6"],
    { env, exitCode: 6 },
  );

  prints(
    "does not lose what a running thread has written",
    `${gate}
     const written = gate();
     new Thread(() => { console.log("console"); process.stdout.write("stdout"); written.open(); for (;;); });
     written.wait();
     process.exit();`,
    ["console", "stdout"],
    { env },
  );

  prints(
    "an exit listener can join a thread",
    `process.on("exit", () => console.log(new Thread(() => "joined").join()));`,
    ["joined"],
    { env },
  );

  const serve = `Bun.serve({ port: 0, fetch: () => new Response() })`;
  const cleansUp = `${gate}
    const server = ${serve}, isReady = gate(), fail = () => { throw new Error("bo" + "om"); };
    const child = Bun.spawn([${JSON.stringify(bunExe())}, "-e", "await Bun.stdin.text()"], { stdin: "pipe" });
    process.on("exit", code => (child.kill(), server.stop(true), console.log("cleaned up", code)));`;
  const failed = (stdout: string[], exitCode = 1) => ({
    stdout,
    stderr: expect.stringContaining("error: boom"),
    exitCode,
  });

  for (const [state, wait] of Object.entries({
    "is idle": "isReady.open();",
    "is in join()": "isReady.open(), thread.join();",
    "spins": `try { for (isReady.open(); ; ); } finally { console.log("went on"); }`,
    "waits for a Condition": "const lock = new Lock(); lock.hold(() => (isReady.open(), new Condition().wait(lock)));",
    "waits on a typed array": "isReady.open(), Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);",
    "spins in microtasks": "for (isReady.open(); ; ) await null;",
    "calls process.exit()": "for (isReady.open(); !process._exiting; ) Bun.sleepSync(1); process.exit(0);",
  })) {
    check(
      `listeners clean up after a thread's error while the main thread ${state}`,
      `${cleansUp} const thread = new Thread(() => (isReady.wait(), setTimeout(fail))); ${wait}`,
      failed(["cleaned up 1"]),
      { env },
    );
  }

  for (const [cause, start, exitCode] of [
    ["a rejection", "void Promise.resolve().then(fail)", 1],
    ["a handler that throws", `process.on("uncaughtException", fail), setTimeout(fail)`, 7],
    [
      "a handler that exits",
      `process.on("uncaughtException", e => (console.error(e), process.exit(4))), setTimeout(fail)`,
      4,
    ],
    ["its own listener that exits", `process.on("exit", () => process.exit(3)), setTimeout(fail)`, 3],
  ] as const) {
    check(
      `listeners clean up after a thread has ${cause}`,
      `${cleansUp} new Thread(() => (${start}));`,
      failed([`cleaned up ${exitCode}`], exitCode),
      { env },
    );
  }

  prints(
    "an exiting thread runs its own listeners",
    `${cleansUp}
     new Thread(() => {
       const own = ${serve};
       process.once("exit", () => (own.stop(true), console.log("own"), process.exitCode++));
       process.exit(5);
     });`,
    ["own", "cleaned up 6"],
    { env, exitCode: 6 },
  );

  prints(
    "a listener on the main thread can wait for any thread but the exiting one",
    `${cleansUp}
     const lock = new Lock(), mayEnd = gate(), other = new Thread(() => (mayEnd.wait(), "joined"));
     process.on("exit", () => {
       try { thread.join(); } catch (error) { console.log(error.message); }
       try { lock.hold(() => {}); } catch (error) { console.log(error.message); }
       mayEnd.open(), console.log(other.join()), process.exit(9);
     });
     const thread = new Thread(() => (isReady.wait(), lock.hold(() => process.exit(5))));
     isReady.open();`,
    [
      "cleaned up 5",
      "The thread that is exiting cannot be joined",
      "Lock is held by the thread that is exiting",
      "joined",
    ],
    { env, exitCode: 9 },
  );

  // The thread's own listener waits for it, so it comes between the choice of the code and the main thread's turn.
  for (const [name, action, stderr] of [
    ["resets it", "process.exitCode = 0", ""],
    ["changes it", "process.exitCode = 1", ""],
    ...(isWindows
      ? []
      : [["calls execve()", `isReady.open(), process.execve("/bin/sh", ["sh", "-c", ":"], {})`, expect.any(String)]]),
    ["fails", "fail()", expect.stringContaining("error: boom")],
    [
      "adds a listener",
      `process.on("exit", process.listeners("exit")[0].bind()).off("exit", process.listeners("exit")[0])`,
      "",
    ],
  ]) {
    check(
      `a thread's exit keeps its code and cleans up if the main thread ${name}`,
      `${cleansUp}
       const isExiting = gate();
       setImmediate(() => {
         new Thread(() => (process.on("exit", () => (isExiting.open(), isReady.wait())), process.exit(5)));
         try { isExiting.wait(), ${action}; } finally { isReady.open(); }
       });`,
      { stdout: ["cleaned up 5"], stderr, exitCode: 5 },
      { env },
    );
  }

  // Nothing shows that the main thread is being asked to stop. That starts after 50 ms and goes on for a second.
  const spin = "for (const end = Date.now() + 200; Date.now() < end; );";
  for (const [name, hold, work] of [
    ["hold()", "lock.hold(", spin],
    ["a short hold()", "lock.hold(", "for (let i = 0; i < numbers.length; i++) numbers[i] += i;"],
    ["asyncHold()", "await lock.asyncHold(", spin],
    ["an asyncHold() that awaits", "await lock.asyncHold(async ", "await Bun.sleep(200);"],
  ]) {
    prints(
      `the main thread is not stopped inside of ${name}`,
      `${cleansUp}
       const lock = new Lock(), numbers = new Float64Array(10_000);
       let isWhole = true;
       process.on("exit", () => console.log(new Thread(() => lock.hold(() => isWhole)).join()));
       new Thread(() => (isReady.wait(), process.exit(5)));
       for (;;) ${hold}() => { isWhole = false, isReady.open(); ${work} isWhole = true; });`,
      ["cleaned up 5", "true"],
      { env, exitCode: 5 },
    );
  }

  prints(
    "an asyncHold() that has ended does not keep the main thread from cleaning up",
    `${cleansUp}
     const lock = new Lock(), condition = new Condition();
     const notify = () => new Thread(() => lock.hold(() => condition.notify()));
     (await lock.asyncHold())();
     await lock.asyncHold(fail).catch(() => {});
     await lock.asyncHold(() => (notify(), condition.wait(lock)));
     await lock.asyncHold(() => (notify(), condition.asyncWait(lock)));
     new Thread(await lock.asyncHold()).join();
     new Thread(() => process.exit(5));`,
    ["cleaned up 5"],
    { env, exitCode: 5 },
  );

  prints(
    "listeners run in front of a process.reallyExit() that the thread's own one installs",
    `${onExit}
     const { reallyExit } = process;
     const replace = () => (process.reallyExit = code => (console.log("replaced"), reallyExit(code)));
     new Thread(() => process.on("exit", replace).exit(5));`,
    ["exit 5", "replaced"],
    { env, exitCode: 5 },
  );

  for (const exit of ["process.exit()", "process.exit(0)"])
    check(
      `an error during another thread's ${exit} fails the process`,
      `${cleansUp}
     process.on("exit", () => { for (new Thread(() => void Promise.resolve().then(fail)); !process.exitCode; ) Bun.sleepSync(1); });
     new Thread(() => ${exit});`,
      failed(["cleaned up 0"]),
      { env },
    );

  check(
    "a listener and the handler both throw",
    `${cleansUp} process.on("uncaughtException", fail).on("exit", fail); new Thread(() => process.exit(5));`,
    failed(["cleaned up 5"], 7),
    { env },
  );

  check(
    "a listener throws and the handler emits an error",
    `${cleansUp}
     process.on("uncaughtException", error => process.emit("error", error)).on("exit", fail);
     new Thread(() => process.exit(5));`,
    failed(["cleaned up 5"], 7),
    { env },
  );

  for (const [order, source] of Object.entries({
    "long before": `report(); new Thread(() => process.exit(0)).join();`,
    before: `new Thread(() => (isReady.wait(), process.exit(0))); report(); isReady.open(); gate().wait();`,
    during: `new Thread(() => process.on("exit", () => (isExiting.open(), isReady.wait())).exit(0));
             isExiting.wait(); report(); isReady.open(); gate().wait();`,
  })) {
    check(
      `an error of the main thread ${order} a thread's process.exit(0) fails the process`,
      `${gate} const isReady = gate(), isExiting = gate(), report = () => reportError(new Error("bo" + "om")); ${source}`,
      failed([""]),
      { env },
    );
  }

  prints(
    "a rejection that a matcher takes does not fail a thread's process.exit(0)",
    `new Thread(() => {}).join();
     require("bun:test").expect(async () => { throw new Error("a"); }).toThrow();
     new Thread(() => process.exit(0));`,
    [""],
    { env: { ...env } },
  );

  const oneCarrier = { env: { ...env, BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" } };
  // The listener leaves the native thread to the other one for many turns.
  const exitsSlowly = `${cleansUp}
    const isNext = gate();
    new Thread(() => process.on("exit", () => { isReady.open(), isNext.wait(); for (let i = 0; i < 100; i++) Bun.sleepSync(1); }).exit(5));`;

  check(
    "a thread that has failed runs no callback while another one exits",
    `${exitsSlowly}
     const lock = new Lock(), isHeld = gate();
     new Thread(() => lock.hold(() => { isHeld.open(), isNext.wait(); for (let i = 0; i < 20; i++) Bun.sleepSync(1); }));
     new Thread(() => { isReady.wait(), isHeld.wait(), lock.asyncHold(() => console.log("went on")), Promise.resolve().then(fail), isNext.open(); });`,
    failed(["cleaned up 5"], 5),
    oneCarrier,
  );

  prints(
    "a timeout of node:vm expires while a thread waits for its turn to exit",
    `${exitsSlowly}
     globalThis.exitNext = () => (isNext.open(), process.exit(0));
     new Thread(() => { for (isReady.wait(); ; ) try { require("node:vm").runInThisContext("exitNext()", { timeout: 20 }); } catch {} });`,
    ["cleaned up 5"],
    { ...oneCarrier, exitCode: 5 },
  );

  for (const count of [1, 8]) {
    check(
      `the handler throws for ${count} of the threads that share a native thread`,
      `${gate}
       const state = { turns: 0, failures: 0 }, isReady = gate(), fail = () => { throw new Error("bo" + "om"); };
       process.on("uncaughtException", () => (Atomics.add(state, "failures", 1), fail()));
       process.on("exit", code => {
         for (const end = state.turns + 20; Atomics.load(state, "turns") < end || Atomics.load(state, "failures") < ${count}; ) Bun.sleepSync(1);
         console.log("exit", code);
       });
       for (let i = 0; i < 4; i++) new Thread(() => setTimeout(() => { for (; ; Bun.sleepSync(1)) if (Atomics.add(state, "turns", 1) === 20) isReady.open(); }));
       for (let i = 0; i < ${count}; i++) new Thread(() => (isReady.wait(), setTimeout(fail)));`,
      failed(["exit 7"], 7),
      oneCarrier,
    );
  }

  prints(
    "a listener requires the module that the exiting thread is in",
    `process.on("exit", () => console.log(require("./exits.cjs").a)); new Thread(() => require("./exits.cjs"));`,
    ["1"],
    { env: { ...env }, exitCode: 5, files: { "exits.cjs": "exports.a = 1; process.exit(5);" } },
  );

  prints(
    "the main thread is not stopped in a module that a thread waits for",
    `${gate}
     const isInModule = (globalThis.isInModule = gate());
     const waiter = new Thread(() => (isInModule.wait(), new Thread(() => process.exit(5)), require("./slow.cjs").a));
     process.on("exit", () => console.log(waiter.join()));
     require("./slow.cjs");`,
    ["1"],
    { env: { ...env }, exitCode: 5, files: { "slow.cjs": `isInModule.open(); ${spin} exports.a = 1;` } },
  );

  prints(
    "a thread that a listener joins can set the code",
    `process.on("exit", () => new Thread(() => (process.exitCode = 3)).join()); new Thread(() => process.exit(0));`,
    [""],
    { env, exitCode: 3 },
  );

  prints(
    "the exiting thread runs the listeners if the main thread stays in a Lock",
    `${gate}
     const isHeld = gate(), mayLeave = gate(), hasLeft = gate();
     process.on("exit", code => (mayLeave.open(), hasLeft.wait(), console.log(code, Thread.current.id !== 0)));
     new Thread(() => (isHeld.wait(), process.exit(5)));
     new Lock().hold(() => (isHeld.open(), mayLeave.wait()));
     hasLeft.open();`,
    ["5 true"],
    { env, exitCode: 5 },
  );

  prints(
    "listeners run in front of a replaced process.reallyExit()",
    `${onExit}
     const { reallyExit } = process;
     process.reallyExit = code => (console.log("replaced"), reallyExit(code));
     new Thread(() => process.exit(5));`,
    ["exit 5", "replaced"],
    { env, exitCode: 5 },
  );
});

test.concurrent.each([
  ["on the main thread", `process.on("exit", () => new Thread(() => process.exit(0)).join()); exit(5);`, 5],
  [
    "on the exiting thread",
    `const lock = new Lock(); process.on("exit", () => lock.hold(() => {})); lock.hold(() => exit(0).join());`,
    1,
  ],
  [
    "while a listening socket has the number of stdout",
    `process.on("exit", () => {
       require("node:fs").closeSync(1);
       const { fd } = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
       while (fd === 1 || ${isWindows}) Bun.sleepSync(1000);
     });
     exit(5);`,
    5,
  ],
])(
  "a thread's exit ends listeners that wait for good %s",
  async (_, source, exitCode) => {
    const result = await run(`const exit = code => new Thread(() => process.exit(code)); ${source}`, {
      exitsWithLiveVM: true,
    });
    expect(result).toEqual({
      stdout: [""],
      stderr: expect.stringContaining(`"exit" listeners did not finish in 10 seconds`),
      exitCode,
    });
  },
  60_000,
);

test.concurrent(
  "the time that a thread's exit waits for the reader of its output does not count",
  async () => {
    await using all = new AsyncDisposableStack();
    async function start(write: string, name: "stdout" | "stderr" = "stdout") {
      const other = name === "stdout" ? "stderr" : "stdout";
      const source = `
        const fs = require("node:fs"), bytes = Buffer.alloc(4_000_000, "a");
        process.on("exit", () => { process.${other}.write("!"); ${write} });
        new Thread(() => process.exit(0));`;
      const cmd = [bunExe(), "--useJSThreads", "-e", source];
      const proc = all.use(Bun.spawn({ cmd, env: { ...bunEnv, ...withoutLeakCheck }, stderr: "pipe", lazy: true }));
      const notes = proc[other].getReader();
      expect([write, Buffer.from((await notes.read()).value ?? []).toString()]).toEqual([write, "!"]);
      notes.releaseLock();
      return async (exitCode: number) => {
        const text = (await proc[name].text()).trim();
        const note = Buffer.concat(await Array.fromAsync(proc[other])).toString();
        expect([write, note]).toEqual([
          write,
          exitCode ? `error: "exit" listeners did not finish in 10 seconds\n` : "",
        ]);
        expect([write, text.replace(/a+/, ""), text.length, await proc.exited]).toEqual([
          write,
          "",
          4_000_000,
          exitCode,
        ]);
      };
    }
    // Its limit goes on once its output has been read.
    const readStuck = await start(`for (console.log(String(bytes)); ; ) Bun.sleepSync(1000);`);
    const readers = await Promise.all([
      start(`console.log(String(bytes))`),
      start(`console.error(String(bytes))`, "stderr"),
      start(`process.stdout.write(bytes), console.log("")`),
      start(`new Thread(() => console.log(String(bytes))).join()`),
      start(`new Thread(() => void process.stdout.write(bytes)).join()`),
      ...(isWindows
        ? []
        : [
            start(`new Thread(() => void Bun.stdout.writer().write(bytes)).join()`),
            start(`new Thread(() => void Bun.write(Bun.stdout, bytes)).join()`),
            start(`fs.writeSync(1, bytes)`),
            start(`Bun.spawnSync(["cat"], { stdin: bytes, stdout: "inherit" })`),
          ]),
    ]);
    // Its end shows that ten seconds have passed for the others.
    const readLast = await start(`for (fs.writeSync(1, bytes); ; ) Bun.sleepSync(1000);`);
    await Promise.all([readStuck(1), readLast(1)]);
    await Promise.all(readers.map(read => read(0)));
  },
  60_000,
);

// The allocator of ASAN aborts at such a limit.
test.concurrent.skipIf(!isLinux || isASAN)(
  "a thread exits with just enough memory for the stack of another",
  async () => {
    const result = await run(
      `${gate}
    const { setrlimit } = require("bun:ffi").dlopen(${JSON.stringify(libcPathForDlopen())}, { setrlimit: { args: ["int", "ptr"], returns: "int" } }).symbols;
    const { readFileSync, writeSync } = require("node:fs"), hasStarted = gate(), isLimited = gate(), RLIMIT_DATA = 2;
    process.on("exit", code => writeSync(1, "exit " + code));
    new Thread(() => (writeSync(1, ""), hasStarted.open(), isLimited.wait(), process.exit(5)));
    hasStarted.wait();
    const limit = (BigInt(readFileSync("/proc/self/status", "utf8").match(/VmData:\\s+(\\d+)/)[1]) + 1024n) * 1024n;
    if (setrlimit(RLIMIT_DATA, new BigUint64Array([limit, limit]))) throw new Error("no limit");
    isLimited.open();`,
      { env: { BUN_DESTRUCT_VM_ON_EXIT: "0" } },
    );
    // A build with assertions logs each helper thread that it cannot start.
    expect(result).toMatchObject({ stdout: ["exit 5"], exitCode: 5 });
  },
);

describe("uncaught errors", () => {
  const onExit = `process.on("exit", code => console.log("exit", code));`;

  fails(
    "in a task of a thread",
    `${onExit} new Thread(() => { setTimeout(() => { throw new Error("bo" + "om"); }); }).join(); console.log("went on");`,
    ["exit 1"],
    "error: boom",
  );

  fails(
    "a rejection in a thread",
    `${onExit} new Thread(() => { Promise.reject(new Error("bo" + "om")); }).join(); console.log("went on");`,
    ["exit 1"],
    "error: boom",
  );

  fails("on the main thread", `${onExit} ${busyThreads} throw new Error("bo" + "om");`, ["exit 1"], "error: boom");

  fails(
    "in a task of the main thread",
    `${onExit} ${busyThreads} setTimeout(() => { throw new Error("bo" + "om"); });`,
    ["exit 1"],
    "error: boom",
  );

  fails(
    "in the entry point after its await has moved to a thread",
    `${onExit}
     await new Promise(resolve => setImmediate(() => new Thread(() => { setInterval(() => {}, 1e6); setTimeout(resolve, 10); })));
     throw new Error("bo" + "om");`,
    ["exit 1"],
    "error: boom",
  );

  fails(
    "in an uncaughtException listener",
    `process.on("uncaughtException", () => { throw new Error("bo" + "om"); });
     new Thread(() => { setTimeout(() => { throw 1; }); }).join();`,
    [""],
    "error: boom",
    7,
  );

  prints(
    "go to the listeners of process, on the thread",
    `for (const event of ["uncaughtException", "unhandledRejection"])
       process.on(event, error => console.log(event, error, Thread.current.id !== 0));
     console.log(new Thread(() => {
       Promise.reject("rejected");
       setTimeout(() => { throw "thrown"; });
       return "returned";
     }).join());`,
    ["unhandledRejection rejected true", "uncaughtException thrown true", "returned"],
  );
});

describe("Workers", () => {
  const parent = `
    const worker = new (require("node:worker_threads").Worker)("./worker.js");
    worker.on("message", message => message === "terminate" ? worker.terminate() : console.log(message));
    worker.on("error", error => console.log("error", error.message));
    worker.on("exit", code => console.log("exit", code));`;
  const worker = (source: string) => ({
    files: { "worker.js": `const { parentPort } = require("node:worker_threads"); ${source}` },
  });

  prints(
    "a thread keeps its Worker alive",
    parent,
    ["false 1", "exit 0"],
    worker(`let seen;
            new Thread(() => setTimeout(() => (seen = Bun.isMainThread + " " + Thread.current.id), 10));
            process.once("beforeExit", () => parentPort.postMessage(seen));`),
  );

  prints("terminate()", parent, ["exit 1"], worker(`${busyThreads} parentPort.postMessage("terminate");`));

  prints(
    "terminate() during join()",
    parent,
    ["exit 1"],
    worker(`const thread = new Thread(() => { for (;;); }); parentPort.postMessage("terminate"); thread.join();`),
  );

  for (const [owner, start] of [
    ["the Worker", "listen()"],
    ["another thread", "new Thread(listen)"],
  ]) {
    prints(
      `terminate() while a thread is blocked on a socket of ${owner}`,
      parent,
      ["exit 1"],
      worker(`const state = { connected: 0 };
              function listen() {
                const open = () => { Atomics.store(state, "connected", 1); Atomics.notify(state, "connected"); };
                const { port } = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { open, data() {} } });
                const client = "Bun.connect({ hostname: '127.0.0.1', port: " + port + ", socket: { data() {} } })";
                new Thread(() => Bun.spawnSync([${JSON.stringify(bunExe())}, "-e", client]));
              }
              ${start};
              new Thread(() => Atomics.wait(state, "connected", 0)).asyncJoin().then(() => parentPort.postMessage("terminate"));`),
    );
  }

  prints(
    "process.exit() in a thread ends only the Worker",
    parent,
    ["exit 9"],
    worker(`${busyThreads} new Thread(() => process.exit(9)).join();`),
  );

  prints(
    "an uncaught error in a thread is the Worker's",
    parent,
    ["error boom", "exit 1"],
    worker(`new Thread(() => setTimeout(() => { throw new Error("boom"); })).join();`),
  );

  prints(
    "a thread can start one",
    `new Thread(() => { ${parent} }).join(); console.log("joined");`,
    ["3", "exit 0", "joined"],
    worker(`parentPort.postMessage(new Thread(() => 1 + 2).join());`),
  );

  prints(
    "an unref'd one ends with its thread",
    `new Thread(() => {
       const worker = new Worker("./worker.js");
       worker.onmessage = () => worker.unref();
     }).join();
     console.log("joined");`,
    ["joined"],
    worker(`postMessage(1); for (;;);`),
  );

  prints(
    "a thread of a Worker can post to the parent",
    `const worker = new Worker("./worker.js"); worker.onmessage = event => console.log(event.data);`,
    ["from a thread"],
    { files: { "worker.js": `new Thread(() => postMessage("from a thread"));` } },
  );
});

describe("bun test", () => {
  const passes = `test("joins", async () => expect(await new Thread(() => Bun.sleep(1).then(() => Array)).asyncJoin()).toBe(Array));`;
  const leaves = `test("leaves threads behind", () => { ${busyThreads} });`;

  test.concurrent.each([[[]], [["--isolate"]], [["--parallel=2"]]])("%j", async flags => {
    const files = { "a.test.js": passes + leaves, "b.test.js": passes + leaves, "c.test.js": passes };
    expect(await run("", { files, args: ["test", "--useJSThreads", ...flags] })).toMatchObject({
      stderr: expect.stringContaining(" 5 pass\n 0 fail"),
      exitCode: 0,
    });
  });

  test.concurrent("--isolate ends the threads of a file", async () => {
    const source = `test("has the port to itself", async () => {
      const port = (await Bun.file("port").exists()) ? await Bun.file("port").json() : 0;
      const state = { port: 0 };
      new Thread(() => {
        try { state.port = Bun.listen({ hostname: "127.0.0.1", port, exclusive: true, socket: { data() {} } }).port; }
        catch { state.port = -1; }
        Atomics.notify(state, "port");
        for (;;);
      });
      Atomics.wait(state, "port", 0);
      expect(state.port).toBeGreaterThan(0);
      await Bun.write("port", String(state.port));
    });`;
    const files = { "a.test.js": source, "b.test.js": source };
    expect(await run("", { files, args: ["test", "--useJSThreads", "--isolate"] })).toMatchObject({
      stderr: expect.stringContaining(" 2 pass\n 0 fail"),
      exitCode: 0,
    });
  });

  prints(
    "--isolate sends a thread's last message, and does not call back in the next file",
    `Bun.spawn([process.execPath, "test", "--useJSThreads", "--isolate", "./a.test.js", "./b.test.js"], {
       stdio: ["ignore", "ignore", "ignore"],
       ipc: message => console.log(message),
       onExit: (_, code) => (process.exitCode = code),
     });`,
    ["a", "b"],
    {
      args: ["main.js"],
      files: {
        "a.test.js": `test("sends when its server is stopped", async () => {
          const { promise, resolve: open } = Promise.withResolvers();
          const close = () => new Thread(() => process.send("a", () => process.exit(7))).join();
          const { port } = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { open, close, data() {} } });
          await Bun.connect({ hostname: "127.0.0.1", port, socket: { data() {} } });
          await promise;
        });`,
        "b.test.js": `test("sends", done => void process.send("b", done));`,
      },
    },
  );

  test.concurrent("an uncaught error in a thread fails the test", async () => {
    const files = {
      "a.test.js": `test("throws", () => new Thread(() => { setTimeout(() => { throw new Error("boom"); }); }).asyncJoin()); ${passes}`,
    };
    expect(await run("", { files, args: ["test", "--useJSThreads"] })).toMatchObject({
      stderr: expect.stringContaining(" 1 pass\n 1 fail"),
      exitCode: 1,
    });
  });
});

describe("bun compile", () => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-host-compiled", {});
    executable = join(String(dir), isWindows ? "host.exe" : "host");
    const combine = (part: "main" | "worker") =>
      `await [${programs.map(program => `async () => { ${program[part]} }`)}][Number(process.env.PROGRAM)]();`;
    const args = ["compile", "main.js", "worker.js", "--outfile", executable];
    const files = { "worker.js": combine("worker") };
    expect(await run(combine("main"), { files, args })).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  programs.forEach(({ name, expected, exitsWithLiveVM }, index) => {
    test.concurrent(name, async () => {
      expect(await run("", { executable, args: [], env: { PROGRAM: String(index) }, exitsWithLiveVM })).toEqual(
        expected,
      );
    });
  });
});
