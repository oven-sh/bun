import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, compileFixture, isASAN, isLinux, isMacOS, isWindows, tempDir } from "harness";
import { join } from "node:path";

type Options = {
  files?: Record<string, string>;
  env?: Record<string, string>;
  args?: string[];
  executable?: string;
  exitsWithLiveVM?: boolean;
  serial?: boolean;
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
const programs: {
  name: string;
  main: string;
  worker: string;
  expected: Result;
  exitsWithLiveVM?: boolean;
  serial?: boolean;
}[] = [];

function check(name: string, main: string, expected: Result, options?: Options) {
  (options?.serial ? test.serial : test.concurrent)(name, async () =>
    expect(await run(main, options)).toEqual(expected),
  );
  if (!options?.args && !options?.env)
    programs.push({
      name,
      main,
      worker: options?.files?.["worker.js"] ?? "",
      expected,
      exitsWithLiveVM: options?.exitsWithLiveVM,
      serial: options?.serial,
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
  test.concurrent.skipIf(isWindows)("delivers the output of a socket that it closes over unread input", async () => {
    const source = `
      const [port, sent, closed] = [0, 1, 2].map(() => Promise.withResolvers());
      const thread = new Thread(() => {
        const open = async socket => {
          socket.pause(), listener.stop(), socket.write("a");
          await sent.promise;
          // Loopback is asynchronous on macOS, and a paused socket cannot tell that its input has arrived.
          if (${isMacOS}) await Bun.sleep(100);
          const written = socket.write(Buffer.alloc(1 << 20));
          socket.close(), closed.resolve(written);
        };
        const listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { open, data() {} } });
        port.resolve(listener.port);
      });
      let received = -1;
      const data = (socket, { length }) => {
        if (!(received += length)) socket.pause(), socket.write("unread"), sent.resolve();
      };
      const close = async () => console.log(received === (await closed.promise));
      const peer = await Bun.connect({ hostname: "127.0.0.1", port: await port.promise, socket: { data, close } });
      await closed.promise;
      // Nothing shows that the thread waits for its peer. It would end within this time otherwise.
      await Promise.race([thread.asyncJoin(), Bun.sleep(100)]);
      peer.resume();`;
    expect(await run(source)).toEqual({ stdout: ["true"], stderr: "", exitCode: 0 });
  });

  prints(
    "a socket that has connected again hears of a reset",
    `const net = require("node:net");
     new Thread(async () => {
       const server = net.createServer(peer => peer.on("data", () => peer.resetAndDestroy()));
       await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
       const socket = new net.Socket().on("error", () => {});
       for (let i = 0; i < 3; i++) {
         socket.connect(server.address().port, "127.0.0.1", () => socket.write("x"));
         await new Promise(resolve => socket.once("close", resolve));
         console.log("closed");
       }
       server.close();
     });`,
    ["closed", "closed", "closed"],
  );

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
    `const token = crypto.randomUUID();
     let ticks = 0, outcome;
     for (let tries = 0; tries < 5; tries++) {
       const channel = new BroadcastChannel("name");
       const url = new Thread(() => {
         setInterval(() => ticks++, 1).unref();
         const listener = new BroadcastChannel("name");
         listener.onmessage = () => ticks++;
         listener.unref();
         const server = Bun.serve({ port: 0, fetch: () => new Response(null, { headers: { token } }) });
         server.unref();
         return server.url.href;
       }).join();
       ticks = 0;
       channel.postMessage(1);
       channel.close();
       outcome = await new Thread(async () => {
         await Bun.sleep(5);
         return fetch(url, { method: "HEAD" }).then(
           ({ status, headers }) => status + (headers.get("token") === token ? " with" : " without") + " our token",
           error => error.code ?? error,
         );
       }).asyncJoin();
       // Another process can take the closed port. Any other outcome could come from our server.
       if (ticks || outcome !== "200 without our token") break;
     }
     console.log(outcome, ticks);`,
    ["ECONNREFUSED 0"],
    // A concurrent test could take the port with something other than an HTTP server.
    { serial: true },
  );

  prints(
    "a transaction that it leaves open says why it fails",
    `const message = (type, body) => type + "\\0\\0\\0" + String.fromCharCode(body.length + 4) + body;
     using server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data(socket, data) {
       if (data[0] === 0) socket.write(message("R", "\\0\\0\\0\\0") + message("Z", "I"));
       else if (data.includes("BEGIN")) socket.write(message("C", "BEGIN\\0") + message("Z", "T"));
       else socket.end();
     } } });
     const url = "postgres://user@127.0.0.1:" + server.port + "/db?sslmode=disable";
     const joined = Promise.withResolvers();
     for (const callback of [() => joined.promise, transaction => transaction.unsafe("hang up")]) {
       const [failure] = await new Thread(() => [new Bun.SQL(url, { max: 1 }).begin(callback).catch(error => error)]).asyncJoin();
       const error = await failure;
       joined.resolve();
       console.log(error.code, error.message);
     }`,
    [
      "ERR_POSTGRES_CONNECTION_CLOSED Connection closed because its thread has ended. Await the transaction in the thread's function",
      "ERR_POSTGRES_CONNECTION_CLOSED Connection closed",
    ],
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
    "a Redis client that connects again from onclose is refused once",
    `using server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data(socket) { socket.write("+OK\\r\\n"); } } });
     const { port } = server, errors = [];
     await new Thread(() => {
       const client = new Bun.RedisClient("redis://127.0.0.1:" + port);
       client.onclose = () => errors.length < 5 && client.connect().catch(error => errors.push(error));
       return client.ping();
     }).asyncJoin();
     for (const { code } of errors) console.log(code);`,
    ["ERR_REDIS_CONNECTION_CLOSED"],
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
    "a deadline that another thread's continuation clears",
    `const { promise, resolve } = Promise.withResolvers();
     const deadline = setTimeout(() => console.log("late"), 1e6);
     new Thread(async () => {
       await promise;
       clearTimeout(deadline);
       console.log(Thread.current.id !== 0);
     });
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

  const logsExit = `${gate}
    const isReady = gate(), fail = () => { throw new Error("bo" + "om"); };
    process.on("exit", code => console.log("exit", code));`;
  const failed = (stdout: string[], exitCode = 1) => ({
    stdout,
    stderr: expect.stringContaining("error: boom"),
    exitCode,
  });

  for (const event of ["uncaughtException", "uncaughtExceptionMonitor", "beforeExit", "exit"]) {
    const isOfError = event.startsWith("uncaught");
    for (const [when, start] of Object.entries({
      "before any thread": "",
      "after a thread": "new Thread(() => {}).join();",
      ...(isOfError && { "beside threads": busyThreads }),
    })) {
      check(
        `a listener of ${event} throws ${when}`,
        `${start}
         process.on("${event}", () => { throw new Error("boom"); });
         if (${isOfError}) setTimeout(() => { throw 1; });`,
        failed([""], isOfError ? 7 : 1),
        { env },
      );
    }
  }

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
      `listeners run after a thread's error while the main thread ${state}`,
      `${logsExit} const thread = new Thread(() => (isReady.wait(), setTimeout(fail))); ${wait}`,
      failed(["exit 1"]),
      { env },
    );
  }

  for (const [cause, start, exitCode, seen = exitCode] of [
    ["a rejection", "void Promise.resolve().then(fail)", 1],
    ["a handler that throws", `process.on("uncaughtException", fail), setTimeout(fail)`, 7],
    [
      "a handler that exits",
      `process.on("uncaughtException", e => (console.error(e), process.exit(4))), setTimeout(fail)`,
      4,
    ],
    ["its own listener that exits", `process.on("exit", () => process.exit(3)), setTimeout(fail)`, 3, 1],
  ] as const) {
    check(
      `listeners run after a thread has ${cause}`,
      `${logsExit} new Thread(() => (${start}));`,
      failed([`exit ${seen}`], exitCode),
      { env },
    );
  }

  check(
    "a listener and the handler both throw",
    `${logsExit} process.on("uncaughtException", fail).on("exit", fail); new Thread(() => process.exit(5));`,
    failed(["exit 5"], 7),
    { env },
  );

  check(
    "a listener throws and the handler emits an error",
    `${logsExit}
     process.on("uncaughtException", error => process.emit("error", error)).on("exit", fail);
     new Thread(() => process.exit(5));`,
    failed(["exit 5"], 7),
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

  for (const [who, exit] of [
    ["the main thread", "exit()"],
    ["another thread", "new Thread(exit)"],
  ]) {
    for (const [cause, start, exitCode] of [
      ["a callback", "setTimeout(fail)", 1],
      ["a rejection", "void Promise.resolve().then(fail)", 1],
      ["a handler", `process.on("uncaughtException", fail), setTimeout(fail)`, 7],
    ] as const) {
      for (const [order, first] of [
        ["before", "failThread()"],
        ["during", `process.on("exit", failThread)`],
      ]) {
        // The message is never finished, so the exit does not wait for it.
        check(
          `a thread's error in ${cause} ${order} process.exit(0) of ${who} fails the process`,
          `${gate}
           const isPrinting = gate(), get = () => (isPrinting.open(), gate().wait());
           const fail = () => { throw Object.defineProperty(new Error(), "message", { get }); };
           const failThread = () => (new Thread(() => (${start})), isPrinting.wait(), console.log("failed"));
           const exit = () => (${first}, process.exit(0));
           new Thread(() => {}).join();
           ${exit};`,
          { stdout: ["failed"], stderr: expect.any(String), exitCode },
          { env },
        );
      }
    }
  }

  for (const [event, start] of [
    ["uncaughtException", "process.nextTick(fail)"],
    ["unhandledRejection", "Promise.resolve().then(fail)"],
  ]) {
    prints(
      `a thread's process.exit(0) while the main thread emits in a handler of ${event} does not hide its code`,
      `${logsExit}
       new Thread(() => (isReady.wait(), process.exit(0)));
       process.on("cleanup", () => (isReady.open(), gate().wait()));
       process.on("${event}", () => (process.emit("cleanup"), process.exit(1)));
       ${start};`,
      ["exit 0"],
      // Not compiled, where the exit that is under way wins.
      { env: { ...env }, exitCode: 1 },
    );
  }

  for (const [cause, start] of Object.entries({
    "a tick": "process.nextTick(fail)",
    "a microtask": "queueMicrotask(fail)",
    "a timer": "setTimeout(fail)",
    "a listener": `process.on("x", fail).emit("x")`,
    "reportError()": "try { fail(); } catch (error) { reportError(error); }",
  })) {
    check(
      `a thread's process.exit(0) while the main thread monitors the error of ${cause} fails the process`,
      `${logsExit}
       new Thread(() => (isReady.wait(), process.exit(0)));
       process.on("uncaughtExceptionMonitor", () => (isReady.open(), gate().wait()));
       ${start};`,
      failed(["exit 0"]),
      { env },
    );
  }

  check(
    "a timeout of node:vm in a listener of process does not hide an error",
    `${logsExit}
     let didSpin = false;
     process.on("uncaughtExceptionMonitor", () => { for (didSpin = true; ; ); }).on("x", fail);
     for (let timeout = 20; !didSpin; timeout *= 2)
       try { require("node:vm").runInThisContext("process.emit('x')", { timeout }); } catch {}`,
    failed(["exit 1"]),
    { env: { ...env } },
  );

  for (const [order, steps] of [
    ["before", "failToo(), process.exitCode = 0"],
    ["after", "process.exitCode = 0, failToo()"],
  ]) {
    check(
      `a failed thread's reset of the code covers another thread's error ${order} it`,
      `${logsExit}
       const error = Object.defineProperty(new Error(), "message", { get: () => (isReady.open(), gate().wait()) });
       const failToo = () => (new Thread(() => void setTimeout(() => { throw error; })), isReady.wait());
       process.on("exit", () => (${steps}));
       new Thread(() => void setTimeout(fail));`,
      failed(["exit 1"], 0),
      { env },
    );
  }

  for (const [who, reset, exitCode] of [
    ["its own listener can", "process.exitCode = 0", 0],
    ["another thread cannot", "new Thread(() => (process.exitCode = 0)).join()", 1],
  ] as const) {
    check(
      `${who} reset the code of a thread's error`,
      `${logsExit} process.on("exit", () => (${reset})); new Thread(() => void setTimeout(fail));`,
      failed(["exit 1"], exitCode),
      { env },
    );
  }

  check(
    "the main thread can reset the code of its error before a thread's process.exit(0)",
    `new Thread(() => {}).join();
     reportError(new Error("bo" + "om")), (process.exitCode = 0);
     new Thread(() => process.exit(0)).join();`,
    failed([""], 0),
    { env },
  );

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
  const exitsSlowly = `${logsExit}
    const isNext = gate();
    new Thread(() => process.on("exit", () => { isReady.open(), isNext.wait(); for (let i = 0; i < 100; i++) Bun.sleepSync(1); }).exit(5));`;

  prints(
    "a timeout of node:vm expires while a thread waits for its turn to exit",
    `${exitsSlowly}
     globalThis.exitNext = () => (isNext.open(), process.exit(0));
     new Thread(() => { for (isReady.wait(); ; ) try { require("node:vm").runInThisContext("exitNext()", { timeout: 20 }); } catch {} });`,
    ["exit 5"],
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
    "a thread that a listener joins can set the code",
    `process.on("exit", () => new Thread(() => (process.exitCode = 3)).join()); new Thread(() => process.exit(0));`,
    [""],
    { env, exitCode: 3 },
  );

  prints(
    "the exiting thread runs the listeners while the main thread stays in a Lock",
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

describe("uncaught errors", () => {
  fails(
    "the error of a request does not undo the exit code that a thread sets while it is printed",
    `const setCode = () => (new Thread(() => (process.exitCode = 7)).join(), "of the request");
     const error = Object.defineProperty(new Error(), "message", { get: setCode });
     const server = Bun.serve({ port: 0, development: false, fetch() { throw error; } });
     fetch(server.url).then(response => (console.log(response.status), process.exit()));`,
    ["500"],
    "of the request",
    7,
  );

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

describe("WebAssembly that waits for a promise which another thread settles", () => {
  // (func (export "g") (param i32) (result i32) (call $after (call $wait (local.get 0))))
  const suspend = `
    const wasm = new WebAssembly.Module(Buffer.from("0061736d0100000001060160017f017f020d0201650177000001650161000003020100070501016700020a0a0108002000100010010b", "hex"));
    const suspend = (promise, after) =>
      WebAssembly.promising(new WebAssembly.Instance(wasm, { e: { w: new WebAssembly.Suspending(() => promise), a: after } }).exports.g)(0);`;

  prints(
    "goes on in its own thread and async context",
    `${suspend}
     const storage = new (require("node:async_hooks").AsyncLocalStorage)();
     async function wait(how) {
       using keepAlive = setInterval(() => {}, 60_000);
       const { current } = Thread, deferred = Promise.withResolvers();
       const result = storage.run(40, suspend, deferred.promise, value => value + storage.getStore());
       new Thread(() => storage.run(0, deferred[how], 2)).join();
       Bun.gc(true);
       console.log(await result.catch(error => "caught " + error), Thread.current === current);
     }
     for (const how of ["resolve", "reject"]) {
       await wait(how);
       await new Thread(wait, how).asyncJoin();
     }`,
    ["42 true", "42 true", "caught 2 true", "caught 2 true"],
  );

  prints(
    "goes on after its thread has ended",
    `${suspend}
     const { promise, resolve } = Promise.withResolvers(), main = Thread.current;
     const results = [1, 2, 3].flatMap(i => new Thread(() => [suspend(promise, value => (Thread.current === main ? -1 : value + i))]).join());
     Bun.gc(true);
     resolve(10);
     console.log(...(await Promise.all(results)));`,
    ["11 12 13"],
  );
});

describe("Workers", () => {
  test.concurrent.skipIf(!isLinux).each([
    ["Worker", `new Thread(() => {}).join(); new Worker("./spawn.js");`],
    ["thread", `new Thread(() => require("./spawn.js")).join();`],
  ])("the child of a %s that has ended does not keep the main thread waiting", async (_, start) => {
    const { stdout, stderr, exitCode } = await run(`${start} await new Promise(() => {});`, {
      files: {
        "spawn.js": `const child = Bun.spawn(["sleep", "30"], { stdio: ["ignore", "ignore", "ignore"] });
                     child.unref(), console.log(child.pid);`,
      },
      env: {
        BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1",
        BUN_GARBAGE_COLLECTOR_LEVEL: "0",
        BUN_FEATURE_FLAG_NO_ORPHANS: "0",
      },
    });
    expect(stdout).toEqual([expect.stringMatching(/^[1-9]\d*$/)]);
    // Throws if the child has ended.
    process.kill(Number(stdout[0]));
    expect({ stderr, exitCode }).toEqual({
      stderr: expect.stringContaining("unsettled top-level await"),
      exitCode: 13,
    });
  });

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

  const terminateRepeatedly = `
    const { once } = require("node:events");
    (async () => {
      for (let i = 0; i < 8; i++) {
        const worker = new (require("node:worker_threads").Worker)("./worker.js");
        await once(worker, "message");
        await worker.terminate();
      }
      console.log("ended");
    })();`;
  const listsProperties = worker(`
    const state = { started: 0 };
    for (let i = 0; i < 8; i++)
      new Thread(() => {
        const objects = Array.from({ length: 100 }, () => ({ a: undefined }));
        Atomics.add(state, "started", 1), Atomics.notify(state, "started");
        for (;;) Bun.JSON5.stringify(objects);
      });
    for (let seen; (seen = Atomics.load(state, "started")) < 8; ) Atomics.wait(state, "started", seen);
    parentPort.postMessage(0);`);
  prints("terminate() while threads list the properties of an object", terminateRepeatedly, ["ended"], listsProperties);
  // LeakSanitizer does not see into libpas.
  if (isASAN)
    prints("terminate() frees a list of properties", terminateRepeatedly, ["ended"], {
      ...listsProperties,
      env: { Malloc: "1" },
    });

  for (const [name, source, code] of [
    [
      "terminate() while a thread is",
      `new Thread(emit, block); entered.wait(); parentPort.postMessage("terminate")`,
      1,
    ],
    ["process.exit() of a thread while the Worker is", "new Thread(() => (entered.wait(), exit())); emit(block)", 9],
    [
      "process.exit() of a thread while the Worker's on() is",
      `new Thread(() => (entered.wait(), exit())); process.on("newListener", block).on("x", exit); wentOn[0] = 1`,
      9,
    ],
    [
      "process.exit() of a thread while the Worker's reportError() is",
      `new Thread(() => (entered.wait(), exit())); process.on("uncaughtException", block); reportError(1); wentOn[0] = 1`,
      9,
    ],
    ["process.exit() of a thread that is", "new Thread(emit, exit)", 9],
  ]) {
    prints(
      `${name} in a listener of process`,
      `${parent} worker.on("exit", () => console.log(wentOn[0]));
       const wentOn = new Int8Array(new SharedArrayBuffer(1));
       worker.postMessage(wentOn);`,
      [`exit ${code}`, "0"],
      worker(`${gate}
              parentPort.once("message", wentOn => {
                const entered = gate(), block = () => (entered.open(), gate().wait()), exit = () => process.exit(9);
                const emit = listener => { for (process.on("x", listener); ; wentOn[0] = 1) process.emit("x"); };
                ${source};
              });`),
    );
  }

  const readsOutput = (stream: string) => `
    const worker = new (require("node:worker_threads").Worker)("./worker.js", { ${stream}: true });
    const output = require("node:stream/consumers").text(worker.${stream});
    worker.on("error", error => console.log("error", error.message));
    worker.on("exit", async code => console.log((await output) + "exit", code));`;

  for (const [stream, log] of [
    ["stdout", "console.log"],
    ["stderr", "console.error"],
  ]) {
    for (const [state, wait] of Object.entries({
      "is idle": "",
      "is in join()": "thread.join();",
      "spins": "for (;;);",
    })) {
      for (const [how, body, expected] of [
        ["exits", "process.exit(4)", ["a", "b", "listener 4", "exit 4"]],
        ["prints and exits", `${log}("c"), process.exit(4)`, ["a", "b", "c", "listener 4", "exit 4"]],
        ["fails", `setTimeout(() => { throw new Error("boom"); })`, ["error boom", "a", "b", "listener 1", "exit 1"]],
        ["rejects", `Promise.reject(new Error("boom"))`, ["error boom", "a", "b", "listener 1", "exit 1"]],
      ] as const) {
        prints(
          `the Worker's ${stream} is whole if a thread ${how} while it ${state}`,
          readsOutput(stream),
          [...expected],
          worker(`process.on("exit", code => ${log}("listener", code));
                  ${log}("a"), ${log}("b");
                  const thread = new Thread(() => void (${body}));
                  ${wait}`),
        );
      }
    }
  }

  prints(
    "a thread writes to the Worker's stdout after built-ins are replaced",
    readsOutput("stdout"),
    ["abc", "exit 0"],
    {
      ...worker(`const { stdout } = process, bytes = new Uint8Array([98, 99, 10]);
            const chunks = ["a", bytes.subarray(0, 1), new DataView(bytes.buffer, 1)];
            Buffer.from = ArrayBuffer.isView = globalThis.Uint8Array = function () { throw new Error("called"); };
            new Thread(() => chunks.forEach(chunk => stdout.write(chunk))).join();`),
      // Not compiled, where they are read-only.
      args: ["--useJSThreads", "main.js"],
    },
  );

  for (const [when, source] of Object.entries({
    "after end()": `console.log("a"), stdout.end(b), exit()`,
    "after a thread's write and end()": `new Thread(() => stdout.write(a)).join(), stdout.end(b), exit()`,
    "during uncork()": `const { _writableState: state } = stdout;
      stdout.cork(), stdout.write(a + b), Object.defineProperty(state, "writelen", { set: exit }), stdout.uncork(), exit()`,
    "after it is restricted with nothing buffered": `stdout.write(a + b), Thread.restrict(stdout), exit()`,
    "after a chunk's buffer is restricted": `const chunk = new TextEncoder().encode(b); stdout.write(a), stdout.write(chunk), Thread.restrict(chunk.buffer), exit()`,
    "and a chunk has getters": `const chunk = Buffer.from(b), get = () => { throw new Error("called"); };
      stdout.write(a), stdout.write(chunk);
      for (const key of ["length", "byteLength", "buffer", "valueOf"]) Object.defineProperty(chunk, key, { get });
      exit()`,
    "while it is corked": `console.log("a"), stdout.cork(), stdout.write(b), exit()`,
    "and the exit returns": `process.reallyExit = () => {}; console.log("a"), console.log("b"), exit()`,
    "after a chunk is detached": `const chunk = new Uint8Array(1); stdout.write(a), stdout.write(chunk), stdout.write(b), chunk.buffer.transfer(), exit()`,
    "in a write's callback": `stdout.write(a, () => (stdout.write(b), exit()))`,
    "before a write's callback": `stdout.write(a, () => parentPort.unref()), stdout.write(b), exit()`,
    "after a thread has emitted the event": `stdout.write(a), new Thread(() => process.emit("exit")).join(), stdout.write(b), exit()`,
  })) {
    prints(
      `the Worker's stdout is whole if a thread exits ${when}`,
      readsOutput("stdout"),
      ["a", "b", "exit 4"],
      worker(`const { stdout } = process, a = "a\\n", b = "b\\n", exit = () => new Thread(() => process.exit(4)).join();
              ${source};`),
    );
  }

  prints(
    "the Worker's stdout is whole if a thread exits with 20 MB of views buffered",
    readsOutput("stdout").replace("(await output)", `((await output) === String(Buffer.alloc(20e6, "abcdefg"))) + " "`),
    ["true exit 4"],
    worker(`const all = Buffer.alloc(20e6, "abcdefg");
            for (let i = 0; i < all.length; i += 1e6) process.stdout.write(all.subarray(i, i + 1e6));
            new Thread(() => process.exit(4)).join();`),
  );

  // Nothing tells that the rejection waits for the exit. The result is the same if the sleep is too short.
  prints(
    "a thread's rejection fails the Worker after another thread's exit has returned",
    parent,
    ["error boom", "exit 1"],
    worker(`${gate}
            const hasRejected = gate(), reject = () => (Promise.reject(new Error("boom")), hasRejected.open());
            process.reallyExit = () => (new Thread(reject), hasRejected.wait(), Bun.sleepSync(20));
            new Thread(() => process.exit(0));`),
  );

  prints(
    "a thread's exit does not go around a hook of the Worker's stdout",
    readsOutput("stdout"),
    ["hidden", "exit 4"],
    worker(`const { _writev } = process.stdout;
            process.stdout._writev = (_, done) => (parentPort.unref(), _writev([{ chunk: "hidden\\n" }], done));
            console.log("a"), console.log("b"), new Thread(() => process.exit(4)).join();`),
  );

  prints(
    "the Worker's stdout is whole if a thread prints during its exit",
    readsOutput("stdout"),
    ["a", "b", "exit 4"],
    worker(`process.on("exit", () => new Thread(() => console.log("b")).join()); console.log("a"), process.exit(4);`),
  );

  for (const method of ["write", "end"]) {
    prints(
      `the Worker's stdout is whole if it calls ${method}() during a thread's exit`,
      readsOutput("stdout"),
      ["a", "b", "exit 4"],
      worker(`${gate}
              const isExiting = gate(), hasPrinted = gate();
              process.on("exit", () => (isExiting.open(), hasPrinted.wait()));
              console.log("a"), new Thread(() => process.exit(4));
              isExiting.wait(), process.stdout.${method}("b\\n"), hasPrinted.open(), gate().wait();`),
    );
  }

  prints(
    "the Worker's stdout is whole and in order if a thread exits while it forwards the thread's lines",
    readsOutput("stdout"),
    [...Array.from({ length: 2000 }, (_, i) => String(i)), "exit 4"],
    worker(`new Thread(() => {
              for (let i = 0; i < 2000; i++) process.stdout.write(i + "\\n");
              process.exit(4);
            });`),
  );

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

  programs.forEach(({ name, expected, exitsWithLiveVM, serial }, index) => {
    (serial ? test.serial : test.concurrent)(name, async () => {
      expect(await run("", { executable, args: [], env: { PROGRAM: String(index) }, exitsWithLiveVM })).toEqual(
        expected,
      );
    });
  });
});

// The main thread may give up before the timeout fires. It must not exit as if the module had finished.
test.concurrent.each([
  ["ends the process", "", 1],
  ["ends a process that has other work", "setInterval(() => {}, 100_000);", 1],
  [
    "reaches a listener",
    `process.once("uncaughtException", error => (console.error(error), (process.exitCode = 7)));`,
    7,
  ],
])("an error of an entry point that is resumed while the main thread gives up on it %s", async (_, setup, code) => {
  const source = `
    // The main thread looks through these between its last look at other threads and giving up.
    const never = (globalThis.never = new Promise(() => {}));
    const plugins = [{ name: "waits", setup: () => never }];
    for (let i = 0, end = performance.now() + 700; i < 15_000 && performance.now() < end; i++)
      Bun.build({ entrypoints: ["./main.js"], plugins });
    const { promise, resolve } = Promise.withResolvers();
    await Bun.sleep(1);
    const due = new Thread(() => {
      AbortSignal.timeout(20).onabort = () => setTimeout(resolve, 20);
      return performance.now() + 20;
    }).join();
    await Bun.sleep(2);
    while (performance.now() < due - 0.1);
    await promise;
    ${setup}
    throw new Error("thrown " + "late");`;
  for (let round = 0; round < 2; round++) {
    const { stderr, exitCode } = await run(source, { exitsWithLiveVM: true });
    const gaveUp = /unsettled top-level await|never finished/.test(stderr);
    if (!gaveUp) expect(stderr).toContain("thrown late");
    expect(exitCode).toBeOneOf(gaveUp ? [13, code] : [code]);
  }
});

// On Windows an addon needs an import library.
describe.skipIf(isWindows || !["cc", "clang", "gcc"].some(name => Bun.which(name)))(
  "a ShadowRealm's process that a thread used first, in the next file of --isolate",
  () => {
    let addon: string;
    beforeAll(() => {
      using dir = tempDir("threads-host-addon", {
        "addon.c": `
          #include <node_api.h>
          static napi_ref kept;
          // Keeps the argument of its first call, and returns it from the later ones.
          static napi_value keep(napi_env env, napi_callback_info info) {
            size_t count = 1;
            napi_value value;
            napi_get_cb_info(env, info, &count, &value, 0, 0);
            if (kept) napi_get_reference_value(env, kept, &value);
            else napi_create_reference(env, value, 1, &kept);
            return value;
          }
          NAPI_MODULE_INIT() {
            napi_create_function(env, "keep", NAPI_AUTO_LENGTH, keep, 0, &exports);
            return exports;
          }`,
      });
      const flags = [`-I${join(import.meta.dir, "../../../../src/runtime/napi")}`];
      if (isMacOS) flags.push("-undefined", "dynamic_lookup");
      addon = compileFixture(join(String(dir), "addon.c"), { flags });
    });

    async function resultOf(body: string) {
      const file = `
        const addon = { exports: {} }, realm = new ShadowRealm();
        process.dlopen(addon, ${JSON.stringify(addon)});
        // A wait could run the thread on this VM.
        const state = { done: 0 };
        const thread = new Thread(() => { try { realm.evaluate("process.pid"); } finally { Atomics.store(state, "done", 1); } });
        while (!Atomics.load(state, "done"));
        thread.join();
        const first = addon.exports(realm);
        test("realm", () => {
          if (first !== realm) console.log(first.evaluate(${JSON.stringify(body)}));
        });`;
      const { stdout, stderr, exitCode } = await run("", {
        files: { "a.test.js": file, "b.test.js": file },
        args: ["test", "--useJSThreads", "--isolate"],
        // The second file's thread gets the VM of the first one's.
        env: { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" },
      });
      expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
      return stdout.at(-1);
    }

    test.concurrent.each(["SIGABRT", "message", "disconnect", "memoryPressure"])(
      "takes a listener for %s",
      async name => {
        const count = `listenerCount("${name}")`;
        const body = `[process.on("${name}", Object).${count}, process.off("${name}", Object).${count}].join()`;
        expect(await resultOf(body)).toBe("1,0");
      },
    );

    test.concurrent.each([`emit("exit")`, "exit(0)"])("calls its listener from %s", async call => {
      const body = `process.on("exit", () => console.log("called")).${call}; process.reallyExit(0)`;
      expect(await resultOf(body)).toBe("called");
    });
  },
);

describe.concurrent.skipIf(isWindows || !["cc", "clang", "gcc"].some(name => Bun.which(name)))(
  "an addon's cleanup at an exit",
  () => {
    let helpers: string, load: string;
    beforeAll(() => {
      const flags = [`-I${join(import.meta.dir, "../../../../src/runtime/napi")}`];
      if (isMacOS) flags.push("-undefined", "dynamic_lookup");
      helpers = `
        const path = ${JSON.stringify(compileFixture(join(import.meta.dir, "exit-addon-fixture.c"), { flags }))};
        const fs = require("fs"), { dlopen } = require("bun:ffi"), { parentPort } = require("worker_threads");
        const native = (name, ...args) => dlopen(path, { [name]: { args, returns: "int" } }).symbols[name];`;
      load = `${helpers} process.dlopen(globalThis.addon = { exports: {} }, path);`;
    });

    /** After `start()`, a Thread is in the native `call`. */
    const prelude = (call: string, buffer = "addon.exports") => `${load}
      const { promise, resolve } = Promise.withResolvers(), isStarted = native("is_started");
      const { port } = globalThis.server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
      server.unref();
      new Thread(async () => {
        await promise;
        for (const call = native("${call}", "ptr", "int"), buffer = ${buffer}; ; ) call(buffer, port);
      });
      function start() {
        for (resolve(); !isStarted(); ) Bun.sleepSync(1);
      }`;
    const all = ["hook", "async hook", "function", "wrap", "buffer", "instance data", "posted"];
    const cleanedUp = { stdout: all, stderr: "", exitCode: 0 };
    const withoutTeardown = { env: { BUN_DESTRUCT_VM_ON_EXIT: "0" }, exitsWithLiveVM: true };

    function inWorker(worker: string, options?: Options) {
      const main = `
        const worker = new (require("worker_threads").Worker)("./worker.js");
        worker.on("message", () => worker.terminate()).on("error", error => error === 0 || console.error(error));`;
      return run(main, { ...options, files: { "worker.js": worker } });
    }

    describe("waits for a call that has its buffer", () => {
      describe.each(["briefly", "until_closed"])("%s", call => {
        test.each(["parentPort.postMessage(0)", "process.exit()", "throw 0"])(
          "in a Worker that ends with %s",
          async end => {
            expect(await inWorker(`${prelude(call)} start(); ${end}`)).toEqual(cleanedUp);
          },
        );
      });

      test("after transfer()", async () => {
        expect(
          await inWorker(`${prelude("briefly", "addon.exports.buffer.transfer()")} start(); process.exit()`),
        ).toEqual(cleanedUp);
      });

      test.each(["0", "63", "64", "65"])("from a callback, after %s other buffers", async EARLIER_RESULTS => {
        const callback = `(globalThis.callback = new (require("bun:ffi").JSCallback)(isWanted => (isWanted ? addon.exports : (others[others.length] = Bun.mmap(path, { shared: false }))), { args: ["int"], returns: "ptr" })).ptr`;
        expect(
          await inWorker(`const others = []; ${prelude("with_result", callback)} start(); process.exit()`, {
            env: { EARLIER_RESULTS },
          }),
        ).toEqual(cleanedUp);
      });

      test("without closing its thread-safe functions early", async () => {
        expect(
          await inWorker(`${prelude("until_closed")} start(); process.exit()`, { env: { PRODUCES: "1" } }),
        ).toEqual(cleanedUp);
      });

      test("from another load of the library", async () => {
        const worker = `${prelude("until_closed")} process.dlopen(addon, path); start(); process.exit()`;
        expect(await inWorker(worker, { env: { FIRST_LOAD_IS_EMPTY: "1" } })).toEqual({
          ...cleanedUp,
          stdout: ["empty", ...all],
        });
      });

      test("but another library's does not", async () => {
        const main = `${prelude("until_closed")}
          fs.copyFileSync(path, "other.node");
          process.dlopen(globalThis.other = { exports: {} }, fs.realpathSync("other.node"));
          process.on("exit", start);`;
        expect(await run(main, withoutTeardown)).toEqual(cleanedUp);
      });

      test.each([
        ["briefly", withoutTeardown, all],
        ["until_closed", withoutTeardown, [""]],
        ["until_closed", { env: { BUN_DESTRUCT_VM_ON_EXIT: "1" } }, all],
      ])("%s on the main thread, with %j", async (call, options, stdout) => {
        expect(await run(`${prelude(call)} process.on("exit", start);`, options)).toEqual({ ...cleanedUp, stdout });
      });

      test("in the REPL, which ends while Threads run", async () => {
        const args = ["--useJSThreads", "repl", "-e", `require("./main.js"); throw 0`];
        expect(await run(`${prelude("briefly")} start();`, { args })).toMatchObject({ stdout: all, exitCode: 1 });
      });
    });

    describe("does not wait for anything else", () => {
      test.each([
        ["until_hook", "PRODUCES"],
        ["until_closed", "PRODUCES"],
        ["until_refused", "UNBOUNDED"],
        ["until_called", "UNBOUNDED"],
      ])("a call %s, with %s", async (call, variable) => {
        expect(
          await inWorker(`${prelude(call, "null")} start(); process.exit()`, { env: { [variable]: "1" } }),
        ).toEqual(cleanedUp);
      });

      test("a call that never returns, on the main thread", async () => {
        expect(await run(`${prelude("until_closed", "null")} process.on("exit", start);`, withoutTeardown)).toEqual(
          cleanedUp,
        );
      });

      test.each(["Buffer.alloc(1)", "addon.exports"])("a read into %s that a finalizer ends", async buffer => {
        const worker = `${load}
          const { promise, resolve } = Promise.withResolvers();
          new Thread(() => resolve(fs.read(native("end_of_pipe")(), ${buffer}, 0, 1, null, () => {})));
          promise.then(() => parentPort.postMessage(0));`;
        expect(await inWorker(worker)).toEqual(cleanedUp);
      });

      test("a finished write of its buffer whose callback has not run", async () => {
        const worker = `${prelude("until_hook", `(fs.writeFile("a", addon.exports, () => {}), null)`)}
          fs.writeFile("b", addon.exports, () => {});
          for (start(); !["a", "b"].every(name => fs.statSync(name, { throwIfNoEntry: false })?.size); ) Bun.sleepSync(1);
          process.exit();`;
        expect(await inWorker(worker, { env: { PRODUCES: "1" } })).toEqual(cleanedUp);
      });

      test("writes that are queued behind async work that a hook ends", async () => {
        const worker = `${prelude("until_appended", "null")}
          const queued = Promise.withResolvers();
          new Thread(() => queued.resolve(Array.from({ length: 20 }, () => fs.appendFile("appended", "a", () => {}))));
          queued.promise.then(() => (start(), process.exit()));`;
        const { stdout, ...rest } = await inWorker(worker, { env: { FILLS_POOL: "1" } });
        expect({ stdout: stdout.filter(line => line !== "posted"), ...rest }).toEqual({
          ...cleanedUp,
          stdout: all.slice(0, -1),
        });
      });

      test("a Worker and a response that a waiting Thread has open", async () => {
        using endless = Bun.serve({
          port: 0,
          fetch: () => new Response(new ReadableStream({ pull: stream => stream.enqueue(new Uint8Array(65536)) })),
        });
        const main = `${load}
          new Thread(async () => {
            new Worker("./worker.js").unref();
            globalThis.unread = await fetch("${endless.url}");
            await new Promise(() => {});
          });`;
        expect(await run(main, { ...withoutTeardown, files: { "worker.js": "setInterval(() => {}, 1000)" } })).toEqual(
          cleanedUp,
        );
      });
    });

    test("is left out by the main thread while a Thread keeps running", async () => {
      const main = `${load}
        const { promise, resolve } = Promise.withResolvers(), isStarted = native("is_started");
        const movable = new WebAssembly.Memory({ initial: 1 }).buffer;
        new Thread(async () => (await promise, native("until_hook", "ptr", "int")(new Uint8Array(movable), 0)));
        process.on("exit", () => { for (resolve(); !isStarted(); ) Bun.sleepSync(1); });`;
      const env = { ...withoutTeardown.env, BUN_JSC_useWasmFastMemory: "0" };
      expect(await run(main, { ...withoutTeardown, env })).toEqual({ ...cleanedUp, stdout: [""] });
    });

    describe.each([{}, { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" }])("with %j", env => {
      test.each([
        ["readSync()", `fs.readSync.bind(null, native("end_of_pipe")(), buffer, 0, 1)`],
        ["readvSync()", `fs.readvSync.bind(null, native("end_of_pipe")(), [buffer])`],
        ["a writeSync() that fails", `fs.writeSync.bind(null, native("full_pipe")(), "x")`],
        ["a Bun.write() that fails", `Bun.write.bind(null, Bun.file(native("full_pipe")()), "x")`],
        [
          "spawnSync()",
          `Bun.spawnSync.bind(null, ["head", "-c1"], { stdio: [native("end_of_pipe")(), "ignore", "ignore"] })`,
        ],
        [
          "a call through cc()",
          `cc({ source: "wait.c", symbols: { wait_for: { args: ["int"] } } }).symbols.wait_for.bind(null, native("end_of_pipe")())`,
        ],
      ])("is the end of a Thread that is blocked in %s", async (_, wait) => {
        const files = {
          "wait.c": "long read(int, void *, unsigned long); void wait_for(int fd) { read(fd, &fd, 1); }",
          "worker.js": `${load}
            const { cc } = require("bun:ffi"), buffer = addon.exports, state = { ready: 0 };
            new Thread(() => (Atomics.add(state, "ready", 1), Bun.sleepSync(1e6)));
            new Thread(() => {
              const wait = ${wait};
              Atomics.add(state, "ready", 1);
              try { wait(); } finally { buffer[0] = 1; }
            });
            do Bun.sleepSync(10); while (Atomics.load(state, "ready") < 2);
            process.exit();`,
        };
        const main = `${helpers}
          const firstByte = native("first_byte");
          new (require("worker_threads").Worker)("./worker.js").on("exit", () => console.log(firstByte()));`;
        // Only close() frees what cc() has made.
        const options = { files, env: { ...env, ...(wait.startsWith("cc(") && withoutLeakCheck) } };
        expect(await run(main, options)).toEqual({ ...cleanedUp, stdout: [...all, "0"] });
      });
    });

    describe("in a compiled program", () => {
      const waits = [
        `fs.readSync(end, buffer, 0, 1)`,
        `fs.writeSync(full, "x")`,
        `Bun.spawnSync(["head", "-c1"], { stdio: [end, "ignore", "ignore"] })`,
        `console.error("x")`,
        `console.clear()`,
        `untilHook(null, 0)`,
        `for (;;) briefly(buffer, 0)`,
      ];
      let dir: ReturnType<typeof tempDir>;
      let executable: string;

      beforeAll(async () => {
        dir = tempDir("threads-exit-compiled", {});
        executable = join(String(dir), "program");
        const worker = `${load}
          const buffer = addon.exports, state = { ready: 0 }, end = native("end_of_pipe")(), full = native("full_pipe")();
          const untilHook = native("until_hook", "ptr", "int"), briefly = native("briefly", "ptr", "int");
          if (process.env.FORCE_COLOR) native("stall_stderr")();
          const waits = [${waits.map(wait => `() => { Atomics.store(state, "ready", 1); try { ${wait}; } finally { buffer[0] = 1; } }`)}];
          new Thread(waits[Number(process.env.WAIT)]);
          do Bun.sleepSync(10); while (!Atomics.load(state, "ready"));
          process.exit();`;
        const main = `${helpers}
          const firstByte = native("first_byte"), restore = native("restore_stderr");
          new Worker("./worker.js").addEventListener("close", () => (restore(), console.log(String(firstByte()))));`;
        const args = ["compile", "main.js", "worker.js", "--outfile", executable];
        expect(await run(main, { files: { "worker.js": worker }, args })).toMatchObject({ exitCode: 0 });
      }, 120_000);

      afterAll(() => dir[Symbol.dispose]());

      test.each(waits)("is the end of a Thread in %s", async wait => {
        // Without colors, clear() writes nothing.
        const env = { WAIT: String(waits.indexOf(wait)), ...(wait.startsWith("console") && { FORCE_COLOR: "1" }) };
        expect(await run("", { executable, args: [], env })).toEqual({ ...cleanedUp, stdout: [...all, "0"] });
      });
    });

    test.each([
      ["a typed array", "new Int32Array(new SharedArrayBuffer(4)), key = 0"],
      ["a property", `{ key: 0 }, key = "key"`],
    ])("is the end of a Thread that has been notified on %s, but has not run yet", async (_, place) => {
      const worker = `${load}
        const HAS_HOOK_BEGUN = 1, buffer = addon.exports, state = { ready: 0 }, place = ${place};
        const { pbkdf2Sync } = require("crypto");
        new Thread(() => {
          Atomics.wait(place, key, 0);
          buffer[0] = buffer[HAS_HOOK_BEGUN];
        });
        new Thread(() => {
          do Bun.sleepSync(1); while (!Atomics.notify(place, key));
          Atomics.store(state, "ready", 1);
          for (;;) pbkdf2Sync("", "", 1e5, 64, "sha512");
        });
        while (!Atomics.load(state, "ready")) Bun.sleepSync(1);
        process.exit();`;
      const main = `${helpers}
        const firstByte = native("first_byte");
        new (require("worker_threads").Worker)("./worker.js").on("exit", () => console.log(firstByte()));`;
      const env = { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" };
      expect(await run(main, { files: { "worker.js": worker }, env })).toEqual({ ...cleanedUp, stdout: [...all, "0"] });
    });

    test("a Thread reads and writes its buffer before that", async () => {
      const main = `${load}
        console.log(await new Thread(async () => {
          const view = addon.exports.subarray(8, 16);
          view.write("abcdefgh");
          await fs.promises.writeFile("file", view);
          await using file = await fs.promises.open("file");
          fs.readSync(file.fd, view, 1, 1, 7);
          await file.read(view, 3, 1, 6);
          await file.readv([view.subarray(6)], 0);
          return String(view);
        }).asyncJoin());`;
      expect(await run(main)).toEqual({ ...cleanedUp, stdout: ["ahcgefab", ...all] });
    });

    test.skipIf(!isLinux)("a Thread uses its aligned buffer with O_DIRECT", async () => {
      const main = `${load}
        console.log(await new Thread(async () => {
          const { O_CREAT, O_DIRECT, O_RDWR } = fs.constants;
          // Not every file system has it.
          await using file = await fs.promises.open("file", O_CREAT | O_RDWR | O_DIRECT)
            .catch(error => (error.code === "EINVAL" ? fs.promises.open("file", "w+") : Promise.reject(error)));
          const odd = addon.exports.subarray(96, -1), from = odd.subarray(4000, 8096), to = addon.exports.subarray(8192);
          const results = [];
          for (const copy of [
            () => (fs.writeSync(file.fd, odd, 4000, 4096, 0), fs.readSync(file.fd, addon.exports, 8192, 4096, 0)),
            () => (fs.writevSync(file.fd, [from], 0), fs.readvSync(file.fd, [to], 0)),
            async () => (await file.write(odd, 4000, 4096, 0), file.read(addon.exports, 8192, 4096, 0)),
            async () => (await file.writev([from], 0), file.readv([to], 0)),
          ]) {
            crypto.getRandomValues(from);
            await copy();
            results.push(to.equals(from));
          }
          return String(results);
        }).asyncJoin());`;
      expect(await run(main)).toEqual({ ...cleanedUp, stdout: ["true,true,true,true", ...all] });
    });

    test("a zlib handle on a Thread reads and writes its buffer", async () => {
      const main = `${load}
        await new Thread(async () => {
          const zlib = require("zlib"), view = addon.exports.subarray(8), state = new Uint32Array(2);
          let done;
          function open(mode) {
            const handle = new (zlib.createGzip()._handle.constructor)(mode);
            handle.init(15, 9, 8, 0, state, () => done(), undefined);
            return (...args) => new Promise(resolve => ((done = resolve), handle.write(...args)));
          }
          const { DEFLATERAW, INFLATERAW, Z_FINISH, Z_NO_FLUSH } = zlib.constants;

          const long = Buffer.alloc(1 << 20, "a"), written = open(DEFLATERAW)(Z_FINISH, long, 0, long.length, view, 2, 8192);
          console.log(zlib.inflateRawSync(view.subarray(2)).equals(long));
          await written;

          const text = crypto.getRandomValues(Buffer.alloc(200)), stored = zlib.deflateRawSync(text, { level: 0 });
          const write = open(INFLATERAW), out = Buffer.alloc(200);
          stored.copy(view, 0, 0, 100);
          await write(Z_NO_FLUSH, view, 0, 100, out, 0, 50);
          const consumed = 100 - state[1];
          stored.copy(view);
          await write(Z_NO_FLUSH, view, consumed, stored.length - consumed, out, 50, 150);
          console.log(out.equals(text));

          console.log(await open(DEFLATERAW)(Z_FINISH, view, 0, 64, view, 63, 128).catch(error => error.code));
        }).asyncJoin();`;
      expect(await run(main)).toEqual({ ...cleanedUp, stdout: ["true", "true", "ERR_INVALID_ARG_VALUE", ...all] });
    });

    test("keeps a listener that an ended Thread has left from its buffer", async () => {
      // Whenever the hook begins, several come due while it waits for one.
      const main = `${load}
        const [HAS_HOOK_BEGUN, HOOK_WAITS] = [1, 2];
        function listener() {
          if (!addon.exports[HAS_HOOK_BEGUN]) return;
          console.log("too late");
          addon.exports[HOOK_WAITS] = 0;
        }
        addon.exports[HOOK_WAITS] = 1;
        await new Thread(() => {
          globalThis.signals = Array.from({ length: 200 }, (_, i) => AbortSignal.timeout(30 * ++i));
          for (const signal of signals) signal.onabort = listener;
        }).asyncJoin();`;
      expect(await run(main)).toEqual(cleanedUp);
    });

    test("may free the characters of its external strings", async () => {
      const main = `${load}
        const strings = [addon.exports.makeString()], count = native("count_finalized_strings");
        native("overwrite_characters")();
        console.log(await new Thread(() => strings.pop().toUpperCase()).asyncJoin());
        while (!count()) Bun.gc(true), await Bun.sleep(1);
        console.log(count());`;
      expect(await run(main)).toEqual({ ...cleanedUp, stdout: ["EXTERNAL", "1", ...all] });
    });
  },
);

test.concurrent(
  "a test environment's process that a thread used first works in the next file of --isolate",
  async () => {
    const file = `// @vitest-${"environment"} happy-dom
    const { evaluate } = document, state = { done: 0 };
    const thread = new Thread(() => { try { evaluate("process.pid"); } finally { Atomics.store(state, "done", 1); } });
    while (!Atomics.load(state, "done"));
    thread.join();
    test("emits", () => {
      expect(evaluate("process") === process).toBe(false);
      expect(evaluate("process").once("message", Object).emit("message")).toBe(true);
    });`;
    const result = await run("", {
      files: {
        "a.test.js": file,
        "b.test.js": file,
        "node_modules/happy-dom/package.json": `{ "name": "happy-dom", "version": "20.0.0" }`,
        "node_modules/happy-dom/index.js": `exports.Window = class {
        document = { evaluate: text => (0, eval)(text) };
        happyDOM = { abort() {} };
        addEventListener() {}
        removeEventListener() {}
        close() {}
      };`,
      },
      args: ["test", "--useJSThreads", "--isolate"],
      env: { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" },
    });
    expect(result).toMatchObject({ stderr: expect.stringContaining(" 2 pass\n 0 fail"), exitCode: 0 });
  },
);
